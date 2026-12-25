//! IR → 时间轴 + 场景。预览、时间轴、导出共用。
//!
//! 编译分两步：
//! 1. 排时间（`plan`）：给每条剧本指令定下起点、时长和轨道。普通指令一句接一句；
//!    粒子、背景视频、立绘小动作这类只叠在画面上，不占时间；演出段（`<perf>:start` … `end`）
//!    里的指令各有开始时间，可以同时进行。
//! 2. 扫描（`Sweep`）：按时间顺序执行指令，在每个时间边界切出一段画面（Segment），
//!    段内带「这一刻的完整画面」；有过程的效果（镜头补间、幕布、粒子……）记成演出事件（Cue）。
use crate::error::{Diagnostics, EfError};
use crate::layout;
use crate::model::*;
use crate::motion;
use crate::perf;
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

// 时间轴能力子模块：保持 `timeline.rs` 作为公共入口/控制器，
// 所有原 `crate::timeline::*` 公共路径与私有函数路径继续可用。
#[path = "features/timeline/plan.rs"]
mod planning;
#[path = "features/timeline/place.rs"]
mod place;
#[path = "features/timeline/bubbles.rs"]
mod bubbles;
#[path = "features/timeline/effects.rs"]
mod effects;
#[path = "features/timeline/dispatch.rs"]
mod dispatch;
#[path = "features/timeline/dialog.rs"]
mod dialog;
#[path = "features/timeline/params.rs"]
mod params;
#[path = "features/timeline/labels.rs"]
mod labels;
#[path = "features/timeline/audio.rs"]
mod audio;
#[path = "features/timeline/post.rs"]
mod post;
#[path = "features/timeline/preview.rs"]
pub mod preview;
#[cfg(test)]
#[path = "features/timeline/tests.rs"]
mod tests;

pub(crate) use planning::{apply_station_mark, plan, StageMark};
pub(crate) use place::resolve_pos_with_moved;
use effects::apply_override;
pub(crate) use effects::{add_prop, apply_fx_body, apply_weather};
pub(crate) use params::echo_label_regex;
use audio::{build_dialog_audio_events, consumes_bgm_queue, voice_asset_from_sounds};
use labels::{
    is_narration, label_of, parse_group_targets, persistent_bubble_limit_error,
    persistent_sprite_limit_error,
};
use params::{
    character_alpha, dialog_main_spans, dialog_method_specs, duration_text_len, dur_set_flag,
    num_setting, resolve_tx_effect, row_speed, setting_text, settings_default, stmt_frames,
    transition_for, w2w_effect_delay,
};
use post::{apply_cross_transitions, apply_placement_transitions, attach_cues};

impl DiceRoll {
    /// 回放脚本记录的出目，不重新掷骰。与原版 Dice 的两端显著区间一致。
    pub fn judge(&mut self, mode: &str, threshold: f64) {
        let Some(target) = self.target.filter(|_| mode != "ruleless") else {
            self.level = "无检定".into();
            self.success = false;
            return;
        };
        self.success = if mode == "DND" {
            self.roll >= target
        } else {
            self.roll <= target
        };
        let ratio = self.roll as f64 / self.faces.max(1) as f64;
        let extreme = ratio <= threshold || ratio > 1.0 - threshold;
        self.level = match (self.success, extreme) {
            (true, true) => "大成功",
            (true, false) => "成功",
            (false, true) => "大失败",
            (false, false) => "失败",
        }
        .into();
    }
}

#[path = "sequence.rs"]
mod sequence;

pub(crate) struct Plan {
    time_maps: BTreeMap<usize, String>,
    stmts: Vec<StmtTime>,
    blocks: Vec<Block>,
    max_track: u32,
    /// 被小眼睛停用的轨道号（mw-track 注释）
    muted_tracks: std::collections::BTreeSet<u32>,
    /// 语义站位：行号 -> 站位标记；mw-pos 注释（相对媒体库配置坐标/缩放）
    positions: std::collections::BTreeMap<u32, StageMark>,
    /// 自定义轨道（mw-track 注释里的 custom/name/layer/order）
    custom_tracks: Vec<CustomTrack>,
}

// ============================================================================
// 第二步：按时间顺序执行，切出画面
// ============================================================================

#[derive(Default)]
struct OneShots {
    flash: Option<usize>,
    shake: Option<usize>,
    glitch: Option<usize>,
    title: Option<usize>,
    sfx: Option<usize>,
}

/// 一次放置行（`<animation>` / `<bubble>`）的延迟生效记录。
/// 编译后处理据此计算 Echo `place_anime_execute` / `place_bubble_execute` 的常驻区间。
#[derive(Debug, Clone)]
struct PlacementEvent {
    /// "am" | "bb"
    kind: String,
    target: String,
    /// 常驻槽位；失败或 NA 为 usize::MAX
    slot: usize,
    transition: Transition,
    line: usize,
    anchor_start: u64,
    anchor_end: u64,
}

/// 索引只保存行号：<table> 改 fields，行序和 Name/Subtype 不变。重名时仍取第一行。
struct CharacterIndex<'a> {
    variants: BTreeMap<(&'a str, &'a str), usize>,
    first: BTreeMap<&'a str, usize>,
}

impl<'a> CharacterIndex<'a> {
    fn new(table: &'a CharacterTable) -> Self {
        let mut variants = BTreeMap::new();
        let mut first = BTreeMap::new();
        for (i, row) in table.rows.iter().enumerate() {
            variants.entry((row.name.as_str(), row.subtype.as_str())).or_insert(i);
            first.entry(row.name.as_str()).or_insert(i);
        }
        Self { variants, first }
    }

    fn find(&self, name: &str, sub: &str) -> Option<usize> {
        self.variants.get(&(name, sub))
            .or_else(|| self.variants.get(&(name, "default")))
            .or_else(|| self.first.get(name))
            .copied()
    }
}

struct Sweep<'a> {
    project: &'a Project,
    diag: &'a mut Diagnostics,
    plan: Plan,
    settings: BTreeMap<String, String>,
    /// 立绘/位置被 `<move>` 改过的坐标（含 FreePos），按媒体名持久保存
    moved: BTreeMap<String, (f64, f64)>,
    /// 被 `<move>` 指定或绑定了 `BezierCurve` 的媒体轨迹
    moved_curves: BTreeMap<String, CurveTrack>,
    /// 运行期可变角色表副本（`<table:Name.Col>` / `<table:Name.Subtype.Col>` 动态改写）
    runtime_chars: std::borrow::Cow<'a, CharacterTable>,
    char_index: CharacterIndex<'a>,
    media_index: BTreeMap<&'a str, &'a MediaObject>,
    bubble_cache: BTreeMap<(String, String, String), layout::BubbleGeom>,
    scene: Scene,
    segments: Vec<Segment>,
    cues: Vec<Cue>,
    /// 行号 -> (Am 切换, Bb 切换)：两句对白各自独立的切换方法真值
    dialog_transitions: BTreeMap<usize, (Transition, Transition)>,
    /// 行号 -> 该行触发的音频事件（SE / Voice / BGM）
    audio_by_line: BTreeMap<usize, Vec<AudioEvent>>,
    /// 全时间轴音频事件（按执行顺序记录，末尾按帧排序）
    global_audio: Vec<AudioEvent>,
    /// Echo `BGM_queue`：`<BGM>` 只入队，延后到下一个占时间的画面段开头生效
    bgm_queue: std::collections::VecDeque<String>,
    /// 放置行记录，编译后处理成常驻层 (AmS/BbS) 切换区间
    placements: Vec<PlacementEvent>,
    /// 一直生效、直到被停掉的演出事件（粒子、背景视频）
    open: Vec<perf::Open>,
    /// 后台循环里还没限定时长的演出事件
    loops: Vec<usize>,
    assets: Vec<String>,
    chapters: Vec<Chapter>,
    chapter: Option<String>,
    chapter_start: u64,
    chapter_line: usize,
    /// 已经切出的画面走到哪
    cursor: u64,
    /// 正在进行的指令（按开始时间排）
    active: Vec<usize>,
    /// 最近开始的一条指令（没有指令在进行时，画面仍算它的）
    last_started: Option<usize>,
    ends: BinaryHeap<Reverse<(u64, usize)>>,
    /// 一次性效果分别是哪条指令设的，那条指令结束时就收掉
    owners: OneShots,
    dice_stack: Vec<(usize, DiceState)>,
    hp_stack: Vec<(usize, String, HpState)>,
    /// 每个母窗独立保存的记录；键只到母窗名，不带子键。
    chat_histories: BTreeMap<String, Vec<ChatEntryState>>,
    /// 每次追加/清空生成一份不可变快照，画面段只记下标。
    chat_store: Vec<ChatWindowState>,
    // 短对白插入长句时，仅暂存被盖住的对白层，不回滚背景或常驻容器。
    suspended: Vec<(usize, DialogueInfo, Vec<SpriteState>, Vec<BubbleState>)>,
    last_dialogue: Option<(usize, DialogueInfo)>,
    /// `<transition>` 留给下一次换背景的转场
    pending_trans: Option<Transition>,
    /// 正在进行的转场：定义、开始帧、结束帧、出发画面是第几段
    cur_trans: Option<(Transition, u64, u64, Option<usize>)>,
    /// 这一条指令执行时产生的转场
    pending: Option<Transition>,
    /// 互动式对话 / 镜像 / 退场状态机
    interactive: crate::interactive::PortraitManager,
}

impl<'a> Sweep<'a> {
    fn ov(&self, line: usize) -> LineOverride {
        self.project
            .overrides
            .lines
            .get(&line.to_string())
            .cloned()
            .unwrap_or_default()
    }

    /// 这一刻该显示哪条指令：正在说的台词优先，其次最近开始的指令
    fn pick(&self) -> Option<usize> {
        let is_dialog =
            |i: usize| matches!(self.project.script[i].kind, StatementKind::Dialog { .. });
        self.active
            .iter()
            .rev()
            .find(|i| is_dialog(**i))
            .or_else(|| self.active.last())
            .copied()
            .or(self.last_started)
    }

    fn describe(&self, seg: &mut Segment, p: Option<usize>) {
        let i = match p {
            Some(i) => i,
            None => return,
        };
        let stmt = &self.project.script[i];
        let st = &self.plan.stmts[i];
        let ov = self.ov(stmt.line);
        seg.line = stmt.line;
        seg.raw = stmt.raw.clone();
        seg.kind = stmt.type_name().into();
        seg.label = label_of(stmt);
        seg.note = ov.note.clone().unwrap_or_default();
        seg.stmt_start = st.start;
        seg.stmt_end = st.end;
        seg.track = st.track;
        seg.block = st.block;
        if self.active.contains(&i) && matches!(stmt.kind, StatementKind::Dialog { .. }) {
            if let Some((di, d)) = &self.last_dialogue {
                if *di == i {
                    seg.dialogue = Some(d.clone());
                }
            }
        }
        if let Some((am, bb)) = self.dialog_transitions.get(&stmt.line) {
            seg.am_transition = am.clone();
            seg.bb_transition = bb.clone();
        }
        if let Some(events) = self.audio_by_line.get(&stmt.line) {
            seg.audio = events.clone();
        }
    }

    /// 紧挨在当前时刻之前、占时间的最后一段是第几段（转场的「出发画面」）
    /// 跳过紧邻的 0 帧注释 / set / BGM 等指令段，避免误判为没有前一段而导致闪帧。
    fn prev_real(&self) -> Option<usize> {
        self.segments
            .iter()
            .rev()
            .find(|s| s.frames > 0 && s.end == self.cursor)
            .map(|s| s.index)
    }

    /// 把画面切到 `until`：之前的那一段到此为止，带上此刻的画面
    fn cut(&mut self, until: u64) {
        if until <= self.cursor {
            return;
        }
        let idx = self.segments.len();
        let (transition, trans_start, trans_from) = match &self.cur_trans {
            Some((t, s, e, from)) if *s <= self.cursor && self.cursor < *e => {
                let mut t = t.clone();
                t.frames = e - s;
                (t, *s, from.filter(|f| f + 1 != idx))
            }
            _ => (Transition::default(), 0, None),
        };
        let mut seg = Segment {
            index: idx,
            start: self.cursor,
            end: until,
            frames: until - self.cursor,
            scene: self.scene.clone(),
            transition,
            trans_start,
            trans_from,
            chapter: self.chapter.clone(),
            ..Default::default()
        };
        let p = self.pick();
        self.describe(&mut seg, p);
        self.segments.push(seg);
        self.cursor = until;
    }
    /// 一条指令结束：收掉它带来的一次性效果；气泡平时留着，只有别的台词已经在同时说才让位
    fn finish(&mut self, i: usize) {
        self.active.retain(|x| *x != i);
        if let Some(n) = self.dice_stack.iter().position(|(owner, _)| *owner == i) {
            self.dice_stack.remove(n);
            self.scene.dice = self.dice_stack.last().map(|(_, v)| v.clone());
        }
        if let Some(n) = self.hp_stack.iter().position(|(owner, ..)| *owner == i) {
            let (_, name, _) = self.hp_stack.remove(n);
            self.scene.hp.remove(&name);
            if let Some((_, _, v)) = self.hp_stack.iter().rev().find(|(_, k, _)| *k == name) {
                self.scene.hp.insert(name, v.clone());
            }
        }
        for slot in 0..5 {
            if self.owner(slot) == Some(i) {
                self.clear_oneshot(slot);
                self.set_owner(slot, None);
            }
        }
        self.suspended.retain(|(owner, ..)| *owner != i);
        if self
            .last_dialogue
            .as_ref()
            .is_some_and(|(owner, _)| *owner == i)
        {
            self.last_dialogue = None;
            if let Some((owner, dialogue, actors, bubbles)) = self.suspended.pop() {
                self.scene.sprites.retain(|s| s.persistent);
                self.scene.bubbles.retain(|b| b.persistent);
                self.scene.sprites.extend(actors);
                self.scene.bubbles.extend(bubbles);
                self.last_dialogue = Some((owner, dialogue));
            }
        }
    }

    fn drain_ends(&mut self, until: u64) {
        while let Some(Reverse((e, i))) = self.ends.peek().copied() {
            if e > until {
                break;
            }
            self.ends.pop();
            self.cut(e);
            self.finish(i);
        }
    }

    /// 停掉后台循环的演出段（换章时全部停；`<perf>:stop` 可以只停一段）
    fn stop_loops(&mut self, at: u64, name: Option<&str>) {
        let mut keep: Vec<usize> = vec![];
        for &ci in &self.loops {
            let bname = self
                .plan
                .stmts
                .get(self.cues[ci].line.saturating_sub(1))
                .and_then(|st| st.block)
                .and_then(|b| self.plan.blocks.get(b as usize))
                .map(|b| b.name.clone())
                .unwrap_or_default();
            let hit = name.map(|n| n.is_empty() || n == bname).unwrap_or(true);
            if hit && at > self.cues[ci].start {
                // 只限定它一共播到哪：frames 是每轮自己的时长，不动
                self.cues[ci].end = at - self.cues[ci].start;
            } else {
                keep.push(ci);
            }
        }
        self.loops = keep;
    }
}

/// 编译整份工程。诊断会被追加到传入的 Diagnostics。
pub fn compile(project: &Project, diag: &mut Diagnostics) -> Timeline {
    let fps = project.config.frame_rate.max(1);
    let (plan, sequences) = match sequence::arrange(project, diag) {
        Ok(Some(result)) => result,
        Ok(None) => (plan(project, &project.script, diag), vec![]),
        Err(e) => {
            diag.error(e);
            (plan(project, &project.script, diag), vec![])
        }
    };
    let globals = sequence::global_cues(project, diag);
    let total: u64 = plan
        .stmts
        .iter()
        .map(|s| s.end)
        .chain(
            globals
                .iter()
                .filter(|c| c.kind != "marker")
                .map(|c| c.start + c.frames),
        )
        .max()
        .unwrap_or(0);
    let max_track = plan.max_track;

    let mut sw = Sweep {
        project,
        diag,
        plan,
        settings: settings_default(),
        moved: BTreeMap::new(),
        moved_curves: BTreeMap::new(),
        runtime_chars: std::borrow::Cow::Borrowed(&project.characters),
        char_index: CharacterIndex::new(&project.characters),
        media_index: project.media.iter().rev().map(|m| (m.name.as_str(), m)).collect(),
        bubble_cache: BTreeMap::new(),
        scene: Scene {
            // Echo ScriptParser.py:1521：未写 <background> 时初始背景是内置 black。
            background: Some(BackgroundState {
                name: "black".into(),
                key: "black".into(),
                method: "replace".into(),
                pos: None,
                scale: 1.0,
            }),
            style: project.meta.look.clone(),
            ..Default::default()
        },
        segments: vec![],
        cues: vec![],
        dialog_transitions: BTreeMap::new(),
        audio_by_line: BTreeMap::new(),
        global_audio: vec![],
        bgm_queue: std::collections::VecDeque::new(),
        placements: vec![],
        open: vec![],
        loops: vec![],
        assets: vec![],
        chapters: vec![],
        chapter: None,
        chapter_start: 0,
        chapter_line: 0,
        cursor: 0,
        active: vec![],
        last_started: None,
        ends: BinaryHeap::new(),
        owners: OneShots::default(),
        dice_stack: vec![],
        hp_stack: vec![],
        chat_histories: BTreeMap::new(),
        chat_store: vec![],
        suspended: vec![],
        last_dialogue: None,
        pending_trans: None,
        cur_trans: None,
        pending: None,
        interactive: crate::interactive::PortraitManager::default(),
    };

    // 按时间顺序执行；同一时刻按剧本顺序
    let mut order: Vec<usize> = (0..project.script.len()).collect();
    order.sort_by_key(|&i| (sw.plan.stmts[i].start, i));
    for &i in &order {
        sw.execute(i);
    }
    sw.drain_ends(u64::MAX);
    sw.cut(total);

    // 每条指令开始的那一刻落在第几段里（界面按行定位画面用）
    let real: Vec<u32> = sw
        .segments
        .iter()
        .enumerate()
        .filter(|(_, s)| s.frames > 0)
        .map(|(i, _)| i as u32)
        .collect();
    for st in &mut sw.plan.stmts {
        let k = real.partition_point(|&s| sw.segments[s as usize].start < st.start);
        st.slice = real
            .get(k)
            .or(real.last())
            .map(|&s| s as usize)
            .unwrap_or(0);
    }
    if let Some(prev) = sw.chapter.take() {
        sw.chapters.push(Chapter {
            title: prev,
            start: sw.chapter_start,
            end: total,
            line: sw.chapter_line,
        });
    }
    // 没被停掉的粒子 / 背景视频一直放到时间轴结束（frames = 0 即「不限」）
    let mut cues = std::mem::take(&mut sw.cues);
    cues.extend(globals);
    cues.sort_by_key(|c| c.start);
    attach_cues(&mut sw.segments, &cues, total, &real);

    // 对白 Am/Bb 交叉溶解、放置层延迟切换
    apply_cross_transitions(&mut sw.segments, total, &real);
    let placements = std::mem::take(&mut sw.placements);
    apply_placement_transitions(&mut sw.segments, &placements, &real, total, sw.diag);
    let mut audio = std::mem::take(&mut sw.global_audio);
    audio.sort_by_key(|e| (e.frame, e.line));

    let dialogue_count = sw
        .segments
        .iter()
        .filter(|s| s.kind == "dialog" && s.frames > 0 && s.stmt_start == s.start)
        .count();
    let stats = Stats {
        lines: project.script.len(),
        segments: real.len(),
        dialogue_count,
        characters: project
            .characters
            .rows
            .iter()
            .map(|r| r.name.clone())
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        total_frames: total,
        seconds: total as f64 / fps as f64,
    };

    // 同一条提醒只留一次，避免几百行重复
    let mut seen = std::collections::BTreeSet::new();
    sw.diag
        .warnings
        .retain(|w| seen.insert(format!("{}|{}", w.code, w.message)));

    assign_scene_layers(&mut sw.segments);

    Timeline {
        width: project.config.width,
        height: project.config.height,
        fps,
        total_frames: total,
        segments: sw.segments,
        chapters: sw.chapters,
        assets: sw.assets,
        stats,
        cues,
        sequences,
        stmts: sw.plan.stmts,
        blocks: sw.plan.blocks,
        chat_windows: sw.chat_store,
        audio,
        max_track,
        custom_tracks: sw.plan.custom_tracks,
        ..Default::default()
    }
}

/// 给每个画面段里的立绘/气泡写入回声工坊图层槽位。
///
/// - 对话立绘按 `charactor_set` 下标对应 `Am1` … `Am10`（`slot` = 下标）；
/// - `<animation>` 放置的常驻立绘对应 `AmS1` … `AmS8`；
/// - 对话气泡对应 `Bb`，`<bubble>` 放置的常驻气泡对应 `BbS1` … `BbS8`。
///
/// 这样普通 / 专业 / AVG / 演出台 / 缩略图 / 离线出片都直接消费内核真值，
/// 按 `config.zorder` 逐槽位叠放，不再由前端猜测整组顺序。
pub fn assign_scene_layers(segments: &mut [Segment]) {
    for seg in segments.iter_mut() {
        for sp in &mut seg.scene.sprites {
            sp.layer = if sp.persistent {
                format!("AmS{}", sp.slot + 1)
            } else {
                format!("Am{}", sp.slot + 1)
            };
        }
        for b in &mut seg.scene.bubbles {
            b.layer = if b.persistent {
                format!("BbS{}", b.slot + 1)
            } else {
                "Bb".to_string()
            };
        }
    }
}

pub fn validate(tl: &Timeline) -> Result<(), EfError> {
    if tl.segments.is_empty() {
        return Err(EfError::new(
            "E_TIMELINE_EMPTY",
            "时间轴为空，剧本里还没有可播放的语句",
        ));
    }
    let mut prev = 0u64;
    for s in &tl.segments {
        if s.start != prev {
            return Err(EfError::new(
                "E_TIMELINE_GAP",
                format!("第{}行起点不连续", s.line),
            ));
        }
        if s.end < s.start {
            return Err(EfError::new(
                "E_TIMELINE_RANGE",
                format!("第{}行区间非法", s.line),
            ));
        }
        prev = s.end;
    }
    Ok(())
}
