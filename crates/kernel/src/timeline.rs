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
use crate::motion::{self, AlphaMode, CutMode, MotionMode, ScaleMode};
use crate::perf;
use regex::Regex;
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};
use std::sync::OnceLock;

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
#[path = "features/timeline/preview.rs"]
pub mod preview;
#[cfg(test)]
#[path = "features/timeline/tests.rs"]
mod tests;

pub(crate) use planning::{plan, stage_position};
pub(crate) use place::resolve_pos_with_moved;
use effects::apply_override;
pub(crate) use effects::{add_prop, apply_fx_body, apply_weather};

fn settings_default() -> BTreeMap<String, String> {
    let mut s = BTreeMap::new();
    // 逐项对齐回声 ScriptParser.dynamic 默认值：
    // am/bb/bg_method_default = replace=0，tx_method_default = all=0（全部立即显示）。
    for (k, v) in [
        ("bg_method_default", "replace=0"),
        ("bg_dur_default", "10"),
        ("am_method_default", "replace=0"),
        ("am_dur_default", "10"),
        ("bb_method_default", "replace=0"),
        ("bb_dur_default", "10"),
        ("tx_method_default", "all=0"),
        ("tx_dur_default", "5"),
        ("speech_speed", "220"),
        ("asterisk_pause", "20"),
        ("secondary_alpha", "60"),
        ("secondary_brightness", "100"),
        ("inline_method_apply", "both"),
        ("method_protocol", "none"),
        ("formula", "linear"),
    ] {
        s.insert(k.into(), v.into());
    }
    s
}

/// 解 `<method=N>` / `<method>` / `method=N`，返回 (方法名, 显式时长)。
fn parse_method_text(raw: &str) -> (String, Option<u64>) {
    let s = raw
        .trim()
        .trim_start_matches('<')
        .trim_end_matches('>')
        .trim();
    if s.is_empty() {
        return ("default".into(), None);
    }
    match s.split_once('=') {
        Some((name, dur)) => (
            name.trim().to_string(),
            dur.trim().parse::<u64>().ok(),
        ),
        None => (s.to_string(), None),
    }
}

fn kind_method_key(kind: &str) -> &'static str {
    match kind {
        "bg" => "bg_method_default",
        "bb" => "bb_method_default",
        _ => "am_method_default",
    }
}

fn kind_dur_key(kind: &str) -> &'static str {
    match kind {
        "bg" => "bg_dur_default",
        "bb" => "bb_dur_default",
        _ => "am_dur_default",
    }
}

fn method_dur_default(settings: &BTreeMap<String, String>, kind: &str) -> u64 {
    num_setting(settings, kind_dur_key(kind), 10.0).max(0.0) as u64
}

/// 当前生效的默认方法（未指定方法时的 replace=0，或 `<set:*_method_default>` 的值）。
fn default_method_and_dur(settings: &BTreeMap<String, String>, kind: &str) -> (String, u64) {
    let raw = settings
        .get(kind_method_key(kind))
        .map(String::as_str)
        .unwrap_or("replace=0");
    let (name, dur) = parse_method_text(raw);
    if name.is_empty() || name.eq_ignore_ascii_case("default") {
        return ("replace".into(), 0);
    }
    (name, dur.unwrap_or_else(|| method_dur_default(settings, kind)))
}

/// 解析本行最终生效的切换方法和时长（对齐 Echo：默认方法用默认字典时长；
/// 显式 `<方法>` 未写 `=N` 时使用 `*_dur_default`；行内 `<default>` 视为未指定）。
fn resolve_line_method(
    settings: &BTreeMap<String, String>,
    kind: &str,
    method: Option<&MethodSpec>,
) -> (String, u64) {
    let (def_name, def_dur) = default_method_and_dur(settings, kind);
    match method {
        None => (def_name, def_dur),
        Some(m) if m.method.trim().is_empty() || m.method.eq_ignore_ascii_case("default") => {
            (def_name, def_dur)
        }
        Some(m) => {
            let (inline_name, inline_dur) = parse_method_text(&m.method);
            let name = if inline_name.is_empty() || inline_name.eq_ignore_ascii_case("default") {
                def_name
            } else {
                inline_name
            };
            let dur = m
                .duration
                .or(inline_dur)
                .unwrap_or_else(|| method_dur_default(settings, kind));
            (name, dur)
        }
    }
}

fn num_setting(s: &BTreeMap<String, String>, key: &str, fallback: f64) -> f64 {
    s.get(key).and_then(|v| v.parse().ok()).unwrap_or(fallback)
}

fn alpha_name(a: &AlphaMode) -> &'static str {
    match a {
        AlphaMode::Replace => "replace",
        AlphaMode::Delay => "delay",
        AlphaMode::Cross => "cross",
        AlphaMode::Black => "black",
    }
}
fn motion_name(m: &MotionMode) -> &'static str {
    match m {
        MotionMode::Static => "static",
        MotionMode::Pass => "pass",
        MotionMode::Leap => "leap",
        MotionMode::Circular => "circular",
        MotionMode::Shake(_) => "shake",
    }
}
fn cut_name(c: &CutMode) -> &'static str {
    match c {
        CutMode::In => "in",
        CutMode::Out => "out",
        CutMode::Both => "both",
    }
}

fn transition_for(
    _project: &Project,
    method: Option<&MethodSpec>,
    kind: &str,
    settings: &BTreeMap<String, String>,
) -> Transition {
    let (name, frames) = resolve_line_method(settings, kind, method);
    let parsed = motion::parse_method_name(&name).unwrap_or_default();
    Transition {
        method: name,
        frames,
        formula: settings
            .get("formula")
            .cloned()
            .unwrap_or_else(|| "linear".into()),
        alpha_mode: alpha_name(&parsed.alpha).into(),
        motion: motion_name(&parsed.motion).into(),
        direction: parsed.direction,
        scale: motion::scale_value(&parsed.scale),
        cut: cut_name(&parsed.cut).into(),
        ..Default::default()
    }
    .with_scale_px(&parsed.scale)
}

/// 把一行对白的 `{...}` 声音引用编译成 Echo 语义的音频事件：
/// - 媒体库里的名字 → SE 列；`@`/文件路径 → Voice 列；
/// - 普通音效延迟 `min(delay, duration-1)`；
/// - 星标对白延迟 `int(asterisk_pause/2)`。
fn build_dialog_audio_events(
    project: &Project,
    sounds: &[SoundRef],
    settings: &BTreeMap<String, String>,
    stmt_start: u64,
    frames: u64,
    line: usize,
) -> Vec<AudioEvent> {
    let pause_half = (num_setting(settings, "asterisk_pause", 20.0) / 2.0) as u64;
    let max_delay = frames.saturating_sub(1);
    let mut events = Vec::new();
    for s in sounds {
        let raw = s.name.trim();
        let clean = raw.trim_matches(['\'', '"']).trim();
        if clean.is_empty()
            || clean == "*"
            || clean == "{*}"
            || clean.eq_ignore_ascii_case("NA")
        {
            continue;
        }
        let is_media = project
            .media
            .iter()
            .any(|m| m.name == clean || m.name == raw);
        let lower = clean.to_ascii_lowercase();
        let looks_path = clean.starts_with('@')
            || clean.contains('/')
            || clean.contains('\\')
            || lower.ends_with(".wav")
            || lower.ends_with(".mp3")
            || lower.ends_with(".ogg")
            || lower.ends_with(".m4a")
            || lower.ends_with(".flac")
            || lower.ends_with(".aac")
            || lower.ends_with(".opus")
            || lower.ends_with(".wma")
            || lower.ends_with(".aiff")
            || lower.ends_with(".aif")
            || lower.ends_with(".m4b");
        let kind = if is_media {
            "se"
        } else if looks_path {
            "voice"
        } else {
            "se"
        };
        let raw_delay = if s.asterisk.is_some() {
            pause_half
        } else {
            s.delay.unwrap_or(0)
        };
        let delay = if frames > 0 {
            raw_delay.min(max_delay)
        } else {
            0
        };
        events.push(AudioEvent {
            name: s.name.clone(),
            kind: kind.into(),
            delay,
            frame: stmt_start + delay,
            voice: s.asterisk.is_some() || kind == "voice",
            asterisk: s.asterisk,
            line,
        });
    }
    events
}

/// 该语句是否是「占时间的画面段」，Echo 的 `BGM_queue` 会在这种小节开头弹出。
fn consumes_bgm_queue(st: &StmtTime, stmt: &Statement) -> bool {
    if st.frames == 0 || !st.advances {
        return false;
    }
    if let StatementKind::Place { what, .. } = &stmt.kind {
        if matches!(what, PlaceKind::Animation | PlaceKind::Bubble) {
            return false;
        }
    }
    true
}

fn is_placement_anchor_segment(seg: &Segment) -> bool {
    if seg.kind != "place" {
        return false;
    }
    let raw = seg.raw.trim_start().to_ascii_lowercase();
    raw.starts_with("<animation") || raw.starts_with("<bubble")
}

impl Transition {
    fn with_scale_px(mut self, s: &ScaleMode) -> Self {
        if let ScaleMode::Pixels(p) = s {
            self.scale = *p as f64;
        }
        self
    }
}

fn truncate(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= n {
        s.to_string()
    } else {
        format!("{}…", chars[..n].iter().collect::<String>())
    }
}

fn is_narration(name: &str) -> bool {
    name == "KP" || name == "旁白" || name == "Narrator"
}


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

/// `<set:目标>:值` 存进设置表时的文本（方法写成 `<方法=帧数>`）
fn setting_text(value: &SettingValue) -> String {
    if value.value_type == SettingValueType::Method {
        let m: MethodSpec = serde_json::from_value(value.value.clone()).unwrap_or(MethodSpec {
            method: "default".into(),
            duration: None,
        });
        format!(
            "<{}{}>",
            m.method,
            m.duration.map(|d| format!("={}", d)).unwrap_or_default()
        )
    } else {
        let raw = value.as_text();
        raw.trim().trim_matches(['\'', '"']).to_string()
    }
}

fn dur_set_flag(target: &str) -> Option<&'static str> {
    match target {
        "bg_dur_default" => Some("_set_bg_dur"),
        "am_dur_default" => Some("_set_am_dur"),
        "bb_dur_default" => Some("_set_bb_dur"),
        _ => None,
    }
}

fn check_protocol_neighbor(project: &Project, idx: usize, forward: bool, protocol: &str) -> bool {
    let target_idx = if forward {
        idx.checked_add(1)
    } else {
        idx.checked_sub(1)
    };
    let Some(other_idx) = target_idx else {
        return false;
    };
    let (Some(cur), Some(other)) = (project.script.get(idx), project.script.get(other_idx)) else {
        return false;
    };
    let (
        StatementKind::Dialog {
            characters: cur_chars,
            ..
        },
        StatementKind::Dialog {
            characters: other_chars,
            ..
        },
    ) = (&cur.kind, &other.kind)
    else {
        return false;
    };
    let (Some(a), Some(b)) = (cur_chars.first(), other_chars.first()) else {
        return false;
    };
    let a_sub = a.subtype.as_deref().unwrap_or("default");
    let b_sub = b.subtype.as_deref().unwrap_or("default");
    let mut flag = 0u8;
    if a.name == b.name {
        flag += 2;
    }
    if a_sub == b_sub {
        flag += 1;
        if a_sub == "default" && a.name != b.name {
            flag = 0;
        }
    }
    match protocol {
        "subtype" => matches!(flag, 1 | 3),
        "charactor" => matches!(flag, 2 | 3),
        "identical" => flag == 3,
        _ => false,
    }
}

fn protocol_method_override(
    project: &Project,
    stmt_idx: usize,
    kind: &str,
    settings: &BTreeMap<String, String>,
) -> Option<MethodSpec> {
    let protocol = settings
        .get("method_protocol")
        .map(String::as_str)
        .unwrap_or("none");
    if !matches!(protocol, "charactor" | "subtype" | "identical") {
        return None;
    }
    let mut flag = 0u8;
    if check_protocol_neighbor(project, stmt_idx, false, protocol) {
        flag += 2;
    }
    if check_protocol_neighbor(project, stmt_idx, true, protocol) {
        flag += 1;
    }
    let (base_name, base_dur) = default_method_and_dur(settings, kind);
    match flag {
        3 => Some(MethodSpec {
            method: "replace".into(),
            duration: Some(0),
        }),
        2 => Some(MethodSpec {
            method: format!("{}_out", base_name),
            duration: Some(base_dur),
        }),
        1 => Some(MethodSpec {
            method: format!("{}_in", base_name),
            duration: Some(base_dur),
        }),
        _ => None,
    }
}

fn parse_group_targets(raw: &str) -> Option<Vec<String>> {
    let t = raw.trim();
    let inner = t.strip_prefix('(')?.strip_suffix(')')?;
    let list: Vec<String> = inner
        .split(',')
        .map(|s| s.trim().trim_matches(['\'', '"']).to_string())
        .filter(|s| !s.is_empty())
        .collect();
    (!list.is_empty()).then_some(list)
}

/// 从声音引用解析说话角色的语音素材；次要角色绝不能带语音，否则前端会让它张嘴说话。
fn voice_asset_from_sounds(project: &Project, sounds: &[SoundRef]) -> String {
    for s in sounds {
        if s.asterisk.is_none() {
            continue;
        }
        let raw = s.name.trim().trim_matches(['\'', '"']);
        if raw.is_empty() || raw.eq_ignore_ascii_case("NA") || raw.starts_with('*') {
            continue;
        }
        if let Some(m) = project
            .media
            .iter()
            .find(|m| m.name == raw && m.media_type == "Audio")
        {
            if let Some(fp) = m.s("filepath") {
                return fp.to_string();
            }
        }
        return raw.to_string();
    }
    String::new()
}

fn row_speed(
    project: &Project,
    row: Option<&CharRow>,
    settings: &BTreeMap<String, String>,
) -> f64 {
    // 回声表中的 SpeechRate 是 TTS 偏移量，不能当作每分钟字数。
    // 使用和前端一致的导入标记，不改写角色表，手工帧数及原声时长仍优先。
    if project
        .overrides
        .global
        .echo_timing
        .unwrap_or(project.meta.author == "回声工坊工程")
    {
        return num_setting(settings, "speech_speed", 220.0);
    }
    row.and_then(|r| r.get("SpeechRate"))
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| *v > 0.0)
        .unwrap_or_else(|| num_setting(settings, "speech_speed", 220.0))
}

fn sp_speed(
    project: &Project,
    name: &str,
    subtype: &str,
    settings: &BTreeMap<String, String>,
) -> f64 {
    row_speed(project, project.characters.get_char(name, Some(subtype)), settings)
}

/// 一条指令自己的帧数（不含「隐藏」）。排时间和执行都只认这里，避免两处算得不一样。
/// Echo `Regexs.RE_label`（富文本/手动换行标签）。
pub(crate) fn echo_label_regex() -> &'static Regex {
    static RE_LABEL: OnceLock<Regex> = OnceLock::new();
    RE_LABEL.get_or_init(|| {
        Regex::new(r"\[/?[\w^#]{1,}(?::[\w#]+)?\]").expect("invalid echo label regex")
    })
}

/// 回声 ScriptParser.py:1595-1601 的台词计时字符数：
/// `RE_label.sub('', content).replace('^','').replace('#','')` 后按 len 计数（空格计入）。
fn duration_text_len(text: &str) -> usize {
    echo_label_regex()
        .replace_all(text, "")
        .chars()
        .filter(|c| *c != '^' && *c != '#')
        .count()
}

/// 台词行最终用于 Am / Bb 的切换方法（与 Echo 一样先应用 method_protocol，
/// 再按 inline_method_apply 决定行内方法覆盖哪一侧）。
fn dialog_method_specs(
    project: &Project,
    stmt_idx: usize,
    inline_method: &Option<MethodSpec>,
    settings: &BTreeMap<String, String>,
) -> (Option<MethodSpec>, Option<MethodSpec>) {
    let inline = inline_method
        .as_ref()
        .filter(|m| !m.method.trim().is_empty() && !m.method.eq_ignore_ascii_case("default"))
        .cloned();
    let inline_apply = settings
        .get("inline_method_apply")
        .map(String::as_str)
        .unwrap_or("both");
    let am_proto = protocol_method_override(project, stmt_idx, "am", settings);
    let bb_proto = protocol_method_override(project, stmt_idx, "bb", settings);
    let am = if matches!(inline_apply, "animation" | "both") {
        inline.clone().or(am_proto)
    } else {
        am_proto
    };
    let bb = if matches!(inline_apply, "bubble" | "both") {
        inline.or(bb_proto)
    } else {
        bb_proto
    };
    (am, bb)
}

fn tx_method_default(settings: &BTreeMap<String, String>) -> (String, u64) {
    let raw = settings
        .get("tx_method_default")
        .map(String::as_str)
        .unwrap_or("all=0");
    let (name, dur) = parse_method_text(raw);
    let name = if name.is_empty() || name.eq_ignore_ascii_case("default") {
        "all".to_string()
    } else {
        name
    };
    let dur = dur.unwrap_or_else(|| {
        num_setting(settings, "tx_dur_default", 5.0).max(0.0) as u64
    });
    (name, dur)
}

/// 解析台词/放置气泡的文字显示效果，对齐 Echo `tx_method_execute`：
/// 默认 tx_method_default（all=0）；行内 `<w2w>` 未写时长时用 tx_dur_default；
/// 小节短于效果时长时 Echo 直接显示全部文字（TxMetDrop）。
fn resolve_tx_effect(
    settings: &BTreeMap<String, String>,
    text_effect: Option<&MethodSpec>,
    frames: u64,
) -> (String, u64) {
    let (name, dur) = match text_effect {
        Some(m)
            if !m.method.trim().is_empty() && !m.method.eq_ignore_ascii_case("default") =>
        {
            let (n, inline_dur) = parse_method_text(&m.method);
            let n = if n.is_empty() || n.eq_ignore_ascii_case("default") {
                tx_method_default(settings).0
            } else {
                n
            };
            let d = m.duration.or(inline_dur).unwrap_or_else(|| {
                num_setting(settings, "tx_dur_default", 5.0).max(0.0) as u64
            });
            (n, d)
        }
        _ => tx_method_default(settings),
    };
    if frames > 0 && dur > frames {
        ("all".into(), 0)
    } else {
        (name, dur)
    }
}

fn stmt_frames(
    project: &Project,
    stmt_idx: usize,
    stmt: &Statement,
    ov: &LineOverride,
    settings: &BTreeMap<String, String>,
    hold: Option<u64>,
    in_block: bool,
) -> u64 {
    let g = &project.overrides.global;
    let base = match &stmt.kind {
        StatementKind::Blank | StatementKind::Comment { .. } => 0,
        // 演出段里不用「等待」卡时间，改用开始时间
        StatementKind::Wait { .. } if in_block => 0,
        StatementKind::Dialog {
            characters,
            inline_method,
            text,
            sounds,
            ..
        } => {
            let fps = project.config.frame_rate.max(1) as f64;
            let speed = ov.text_speed.unwrap_or_else(|| {
                characters
                    .first()
                    .map(|c| {
                        sp_speed(
                            project,
                            &c.name,
                            c.subtype.as_deref().unwrap_or("default"),
                            settings,
                        )
                    })
                    .unwrap_or_else(|| num_setting(settings, "speech_speed", 220.0))
            });
            let chars = duration_text_len(text) as f64;
            let pause = num_setting(settings, "asterisk_pause", 20.0);
            let star = sounds
                .iter()
                .filter_map(|s| s.asterisk)
                .fold(0.0f64, f64::max);
            let speech = if star > 0.0 {
                (star * fps).ceil() as u64
            } else {
                let denom = speed.max(1.0) / 60.0 / fps;
                if denom > 0.0 {
                    (chars / denom).trunc() as u64
                } else {
                    0
                }
            };
            let text_dur = (pause + speech as f64) as u64 + g.auto_hold;
            // Echo ScriptParser.py:1660-1662：对话段最短时长为 2*max(am_dur,bb_dur)+1。
            let (am_spec, bb_spec) =
                dialog_method_specs(project, stmt_idx, inline_method, settings);
            let am_dur = resolve_line_method(settings, "am", am_spec.as_ref()).1;
            let bb_dur = resolve_line_method(settings, "bb", bb_spec.as_ref()).1;
            let min_dur = 2 * am_dur.max(bb_dur) + 1;
            let frames = text_dur.max(min_dur);
            (frames as f64 / g.speed_scale.max(0.2)).round() as u64
        }
        // Echo ScriptParser.py:2030-2167 / 2493-2495：<animation>/<bubble> 放置行本身不占帧，
        // 由后续小节持续显示；不能留锚点帧，否则会在切背景/放气泡处多闪 1 帧并拖后后续台词。
        // <background> 占 method_dur 帧（默认 replace=0 即 0 帧）。
        StatementKind::Place { what, method, .. } => match what {
            PlaceKind::Background => {
                transition_for(project, method.as_ref(), "bg", settings).frames
            }
            PlaceKind::Animation | PlaceKind::Bubble => 0,
        },
        // Echo ScriptParser.py:2169-2317/2493-2495：这些控制行从不占帧。
        StatementKind::Set { .. }
        | StatementKind::Move { .. }
        | StatementKind::Table { .. }
        | StatementKind::Music { .. }
        | StatementKind::Clear { .. } => 0,
        StatementKind::HitPoint { .. } => 4 * u64::from(project.config.frame_rate.max(1)),
        StatementKind::Dice { .. } => 5 * u64::from(project.config.frame_rate.max(1)),
        StatementKind::Wait { frames } => *frames,
        StatementKind::Extension { name, body } => {
            // 一直生效的滤镜、手持晃动不用占时间，除非明确写了 dur
            let f = perf::raw_frames(name, body);
            if perf::class(name, body) == perf::Class::Persist
                && !perf::parse_any(name, body).has_dur()
            {
                1
            } else {
                f
            }
        }
    };
    let explicit = hold.or(ov.duration);
    // 背景切换 / 音乐默认持续到下一次切换（0 帧）；但时间轴拖入或裁剪给出显式 hold/duration 时，
    // 允许它们作为固定时长的片段占位（其它 0 帧控制行仍保持 0，避免改变既有 Echo 计时语义）。
    let allow_zero_hold = matches!(
        &stmt.kind,
        StatementKind::Place { what: PlaceKind::Background | PlaceKind::Animation | PlaceKind::Bubble, .. }
            | StatementKind::Music { .. }
    );
    explicit
        .map(|d| if base == 0 { if allow_zero_hold { d.max(1) } else { 0 } } else { d.max(1) })
        .unwrap_or(base)
}

// ============================================================================
// 第一步：排时间
// ============================================================================



/// 对话主文本的富文本 spans（纯文本 + 内联事件清洗后的统一入口）。
fn dialog_main_spans(clean_text: &str) -> Vec<crate::richtext::TextSpan> {
    crate::richtext::echo_spans(clean_text, false, None)
}

/// 逐字显示前的等待帧数规则：`effect_delay: if effect.starts_with("w2w") { asterisk_pause / 2 } else { 0 }`。
fn w2w_effect_delay(effect: &str, settings: &BTreeMap<String, String>) -> u64 {
    if effect.starts_with("w2w") {
        (num_setting(settings, "asterisk_pause", 20.0) / 2.0) as u64
    } else {
        0
    }
}

/// Echo ScriptParser.py:1726-1739：只有 0..=100 的显式透明度生效，
/// 其余（缺省或越界）首要角色回退 100，次要角色回退 secondary_alpha（即 `num_setting(&settings, "secondary_alpha", 60.0)`）。
fn character_alpha(
    primary: bool,
    explicit: Option<u32>,
    override_alpha: Option<u32>,
    settings: &BTreeMap<String, String>,
) -> f64 {
    match explicit {
        Some(a) if a <= 100 => a as f64,
        _ => override_alpha.map(|a| a as f64).unwrap_or(if primary {
            100.0
        } else {
            num_setting(settings, "secondary_alpha", 60.0)
        }),
    }
}

/// 常驻立绘超过 8 个槽位（AmS1–AmS8）时的统一诊断。
fn persistent_sprite_limit_error(line: usize, target: &str) -> EfError {
    EfError::new(
        "E_AMS_MAX",
        format!(
            "常驻立绘最多 {} 个同时在线（AmS1–AmS{}），无法再放置「{}」",
            MAX_PERSISTENT_SPRITES, MAX_PERSISTENT_SPRITES, target
        ),
    )
    .at(line)
}

/// 常驻气泡超过 8 个槽位（BbS1–BbS8）时的统一诊断。
fn persistent_bubble_limit_error(line: usize, target: &str) -> EfError {
    EfError::new(
        "E_BBS_MAX",
        format!(
            "常驻气泡最多 {} 个同时在线（BbS1–BbS{}），无法再放置「{}」",
            MAX_PERSISTENT_BUBBLES, MAX_PERSISTENT_BUBBLES, target
        ),
    )
    .at(line)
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
    /// 语义站位：行号 -> (距离, 位置)；mw-pos 注释
    positions: std::collections::BTreeMap<u32, (String, String)>,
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


impl<'a> Sweep<'a> {
    /// 单句淡入：按语音/句尾锚点生成只作用于本句说话角色的时间轴 cue（`line.fade`）。
    fn emit_line_fade_cues(
        &mut self,
        stmt: &Statement,
        ov: &LineOverride,
        frames: u64,
        stmt_start: u64,
    ) {
        let StatementKind::Dialog {
            characters, sounds, ..
        } = &stmt.kind
        else {
            return;
        };
        let Some(fade) = ov.fade.as_ref().filter(|f| f.frames > 0) else {
            return;
        };
        let line = stmt.line;
        let line_id = ov.id.as_deref();
        let voice_frames = sounds
            .iter()
            .filter_map(|s| s.asterisk)
            .filter(|t| t.is_finite() && *t > 0.0)
            .map(|t| (t * self.project.config.frame_rate.max(1) as f64).round() as u64)
            .max();
        let length = fade.frames.min(600);
        let offset = match fade.anchor.as_str() {
            "dialogue-end" => frames.saturating_sub(length),
            "voice-end" => voice_frames
                .unwrap_or(frames)
                .min(frames)
                .saturating_sub(length),
            _ => 0,
        };
        if fade.anchor == "voice-end" && voice_frames.is_none() {
            self.diag.warn(
                EfError::new("W_FADE_VOICE", "未找到语音时长，淡入暂时对齐句尾").at(line),
            );
        }
        let line_id = line_id
            .map(str::to_string)
            .unwrap_or_else(|| format!("line-{line}"));
        let keys = &fade.keys;
        let track = if (2..=601).contains(&keys.len())
            && keys[0].t == 0
            && keys
                .last()
                .is_some_and(|k| k.t == fade.frames.min(600) && k.o == 100)
            && keys.windows(2).all(|pair| pair[0].t < pair[1].t)
            && keys.iter().all(|k| {
                k.o <= 100
                    && matches!(
                        k.e.as_str(),
                        "匀速" | "平滑" | "加速" | "减速" | "保持" | "急停" | "弹跳"
                    )
            }) {
            serde_json::to_string(keys).ok()
        } else {
            None
        };
        let mut targets = std::collections::BTreeSet::new();
        for character in characters {
            if !targets.insert(character.name.clone()) {
                continue;
            }
            let mut params = BTreeMap::new();
            params.insert("lineId".into(), line_id.clone());
            if let Some(json) = &track {
                params.insert("opacityKeys".into(), json.clone());
            }
            params.insert(
                "anchor".into(),
                if fade.anchor.is_empty() {
                    "dialogue-start".into()
                } else {
                    fade.anchor.clone()
                },
            );
            self.cues.push(Cue {
                id: "line.fade".into(),
                line,
                start: stmt_start + offset,
                frames: length,
                kind: "alpha".into(),
                target: character.name.clone(),
                params,
                ..Default::default()
            });
        }
    }
}

fn label_of(stmt: &Statement) -> String {
    match &stmt.kind {
        StatementKind::Dialog {
            characters, text, ..
        } => format!(
            "{}｜{}",
            characters
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>()
                .join("/"),
            truncate(&crate::richtext::plain_text(text), 18)
        ),
        StatementKind::Place { what, target, .. } => format!(
            "{}｜{}",
            match what {
                PlaceKind::Background => "背景",
                PlaceKind::Animation => "立绘",
                PlaceKind::Bubble => "气泡",
            },
            target
        ),
        StatementKind::Music { target } => format!("音乐｜{}", target),
        StatementKind::Dice { items } => format!(
            "骰子｜{}",
            items
                .iter()
                .map(|d| d.label.as_str())
                .collect::<Vec<_>>()
                .join("、")
        ),
        StatementKind::HitPoint { character, .. } => format!("血量｜{}", character),
        StatementKind::Wait { frames } => format!("等待｜{} 帧", frames),
        StatementKind::Clear { target } => format!("清除｜{}", target),
        StatementKind::Set { target, .. } => format!("设置｜{}", target),
        StatementKind::Move { target, .. } => format!("移动｜{}", target),
        StatementKind::Table { target, .. } => format!("表格｜{}", target),
        StatementKind::Extension { name, body } => {
            if name == "compose" {
                return format!(
                    "演出模板｜{}",
                    truncate(body.split('|').next().unwrap_or(""), 32)
                );
            }
            let tag = match name.as_str() {
                "fx" => "特效",
                "camera" => "镜头",
                "weather" => "天气",
                "prop" => "道具",
                "title" => "标题",
                "particle" => "粒子",
                "curtain" => "幕布",
                "transition" => "转场",
                "act" => "立绘",
                "video" => "视频",
                "at" => "定时",
                "perf" => "演出段",
                "interactive" => "互动",
                _ => "扩展",
            };
            // 能对上效果目录的，用目录里的中文名
            let what = perf::parse_line(&stmt.raw)
                .and_then(|v| v["name"].as_str().map(|s| s.to_string()))
                .unwrap_or_else(|| truncate(body, 18));
            format!("{}｜{}", tag, what)
        }
        StatementKind::Comment { text, .. } => format!("注释｜{}", truncate(text, 18)),
        StatementKind::Blank => "空行".into(),
    }
}

/// 把演出事件挂到与它时间有交集的段上（前端每帧只查当前段的这一小张表）
fn attach_cues(segments: &mut [Segment], cues: &[Cue], total: u64, real: &[u32]) {
    for (ci, cue) in cues.iter().enumerate() {
        let end = if cue.frames > 0 {
            cue.start + cue.frames
        } else {
            total
        };
        if end <= cue.start || real.is_empty() {
            continue;
        }
        let first = real.partition_point(|&s| segments[s as usize].end <= cue.start);
        for &s in &real[first..] {
            let seg = &mut segments[s as usize];
            if seg.start >= end {
                break;
            }
            seg.cues.push(ci as u32);
        }
    }
}

fn transition_motion_args(tr: &Transition) -> Option<motion::MotionArgs> {
    if tr.method.trim().is_empty() {
        return None;
    }
    motion::parse_method_name(&tr.method).ok()
}

/// 后处理：相邻两句对白若都使用可匹配的 `cross` 方法（Echo `cross_check`），
/// 在句子边界前后各 `frames` 帧写入 `CrossTransition`（前半 `->`、后半 `<-`）。
fn apply_cross_transitions(segments: &mut [Segment], total: u64, real: &[u32]) {
    for pair in real.windows(2) {
        let prev_i = pair[0] as usize;
        let cur_i = pair[1] as usize;
        let prev = &segments[prev_i];
        let cur = &segments[cur_i];
        if prev.kind != "dialog" || cur.kind != "dialog" {
            continue;
        }
        if prev.stmt_start == cur.stmt_start {
            continue;
        }
        if prev.stmt_end != cur.start || cur.start != cur.stmt_start {
            continue;
        }
        let center = cur.start;
        let prev_stmt_start = prev.stmt_start;
        let cur_stmt_start = cur.stmt_start;
        let cur_stmt_end = cur.stmt_end;
        let prev_am = prev.am_transition.clone();
        let prev_bb = prev.bb_transition.clone();
        let cur_am = cur.am_transition.clone();
        let cur_bb = cur.bb_transition.clone();

        for is_am in [true, false] {
            let (last_tr, this_tr) = if is_am {
                (&prev_am, &cur_am)
            } else {
                (&prev_bb, &cur_bb)
            };
            if last_tr.frames == 0 || this_tr.frames == 0 {
                continue;
            }
            let (Some(last_args), Some(this_args)) = (
                transition_motion_args(last_tr),
                transition_motion_args(this_tr),
            ) else {
                continue;
            };
            if !motion::cross_check(&this_args, Some(&last_args), this_tr.frames, last_tr.frames)
            {
                continue;
            }
            let dur = this_tr.frames;
            if center < dur {
                continue;
            }
            let start = center - dur;
            let end = center + dur;
            if end > total || start < prev_stmt_start || end > cur_stmt_end {
                continue;
            }
            let base = CrossTransition {
                role: String::new(),
                center,
                start,
                end,
                frames: dur,
                partner: 0,
                transition: this_tr.clone(),
            };
            // 正帧段互不交叠；只看转场覆盖的小窗口，不再为每句遍历两遍整部剧。
            let first = real.partition_point(|&i| segments[i as usize].end <= start);
            for &j in &real[first..] {
                let seg = &mut segments[j as usize];
                if seg.start >= end {
                    break;
                }
                let from = seg.start < center;
                let expected = if from { prev_stmt_start } else { cur_stmt_start };
                if seg.kind != "dialog" || seg.stmt_start != expected {
                    continue;
                }
                let mut cm = base.clone();
                cm.role = if from { "from" } else { "to" }.into();
                cm.partner = if from { cur_i } else { prev_i };
                if is_am {
                    seg.am_cross = Some(cm);
                } else {
                    seg.bb_cross = Some(cm);
                }
            }
        }
    }
}

/// 后处理：把放置行（AmS/BbS）的切换方法延后到「放置之后、下一次同层放置之前」
/// 的整个常驻区间；区间过短则按 Echo 丢弃并告警。
fn apply_placement_transitions(
    segments: &mut [Segment],
    events: &[PlacementEvent],
    real: &[u32],
    total: u64,
    diag: &mut Diagnostics,
) {
    for kind in ["am", "bb"] {
        let mut list: Vec<&PlacementEvent> = events.iter().filter(|e| e.kind == kind).collect();
        list.sort_by_key(|e| (e.anchor_start, e.line));
        for (idx, ev) in list.iter().enumerate() {
            let span_end = list
                .get(idx + 1)
                .map(|next| next.anchor_start)
                .unwrap_or(total)
                .min(total);
            if ev.target == "NA" || ev.slot == usize::MAX {
                continue;
            }
            let first = real.partition_point(|&i| segments[i as usize].start < ev.anchor_end);
            let Some(&idx) = real[first..].iter().find(|&&i| {
                !is_placement_anchor_segment(&segments[i as usize])
            }) else {
                continue;
            };
            let span_start = segments[idx as usize].start;
            if span_start >= span_end {
                continue;
            }
            let dur = ev.transition.frames;
            if dur == 0 {
                continue;
            }
            if span_end.saturating_sub(span_start) < 2u64.saturating_mul(dur).saturating_add(1) {
                let (code, msg) = if kind == "am" {
                    (
                        "W_PAM_MET_DROP",
                        "放置立绘的切换效果因后续持续时长过短而丢弃".to_string(),
                    )
                } else {
                    (
                        "W_PBB_MET_DROP",
                        "放置气泡的切换效果因后续持续时长过短而丢弃".to_string(),
                    )
                };
                diag.warn(EfError::new(code, msg).at(ev.line));
                continue;
            }
            let pt = PlacementTransition {
                transition: ev.transition.clone(),
                start: span_start,
                end: span_end,
                target: ev.target.clone(),
                slot: ev.slot,
            };
            for &i in &real[first..] {
                let seg = &mut segments[i as usize];
                if seg.start >= span_end {
                    break;
                }
                if seg.end <= span_start {
                    continue;
                }
                let list = if kind == "am" {
                    &mut seg.placement_am
                } else {
                    &mut seg.placement_bb
                };
                if !list
                    .iter()
                    .any(|x| x.slot == pt.slot && x.start == pt.start && x.target == pt.target)
                {
                    list.push(pt.clone());
                }
            }
        }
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
