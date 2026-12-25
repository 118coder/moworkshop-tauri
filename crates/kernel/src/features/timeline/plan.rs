//! 时间轴排期能力：给每条剧本指令定起点、时长与轨道。
//!
//! 负责解析编辑器注释标记（轨道静音/语义站位）、语义站位坐标映射，
//! 以及普通指令串行与 `<perf>` 演出段并行的排时间规则。
use super::*;

/// 从注释里读摸工坊编辑器的轨道状态与站位标记。
/// 注释在 parse 阶段已被识别为 Comment，text 是去掉 `#` 后的内容。
/// - `# mw-track:2 mute=1 lock=0`
/// - `# mw-pos:3 dist=near pos=cright`
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(v) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 语义站位标记（`# mw-pos:<行>`）：`dist`/`pos` 是远近与左右档位，
/// `dx`/`dy`/`scale` 是相对媒体库基准坐标/缩放的微调覆写（可选）。
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct StageMark {
    pub dist: String,
    pub pos: String,
    pub dx: Option<f64>,
    pub dy: Option<f64>,
    pub scale: Option<f64>,
}

impl StageMark {
    pub fn is_empty(&self) -> bool {
        self.dist.is_empty()
            && self.pos.is_empty()
            && self.dx.is_none()
            && self.dy.is_none()
            && self.scale.is_none()
    }
}

type EditorMarks = (
    std::collections::BTreeSet<u32>,
    std::collections::BTreeMap<u32, StageMark>,
    Vec<crate::model::CustomTrack>,
);

fn read_editor_marks(project: &Project) -> EditorMarks {
    use std::collections::{BTreeMap, BTreeSet};
    let mut muted = BTreeSet::new();
    let mut positions = BTreeMap::new();
    let mut tracks: Vec<crate::model::CustomTrack> = Vec::new();
    for stmt in &project.script {
        let text = match &stmt.kind {
            StatementKind::Comment { text, .. } => text.as_str(),
            _ => continue,
        };
        let t = text.trim();
        if let Some(rest) = t.strip_prefix("mw-track:") {
            let n = rest
                .split(|c: char| !c.is_ascii_digit())
                .next()
                .unwrap_or("");
            if let Ok(track) = n.parse::<u32>() {
                let mut custom = false;
                let mut name = String::new();
                let mut layer = String::new();
                let mut order = 0i32;
                for kv in rest.split_whitespace() {
                    if kv == "mute=1" {
                        muted.insert(track);
                    } else if let Some(v) = kv.strip_prefix("custom=") {
                        custom = v == "1" || v.eq_ignore_ascii_case("true");
                    } else if let Some(v) = kv.strip_prefix("name=") {
                        name = percent_decode(v.trim_matches(','));
                    } else if let Some(v) = kv.strip_prefix("layer=") {
                        layer = v.trim_matches(',').to_string();
                    } else if let Some(v) = kv.strip_prefix("order=") {
                        order = v.trim_matches(',').parse().unwrap_or(0);
                    }
                }
                if custom || !layer.is_empty() {
                    tracks.push(crate::model::CustomTrack { track, name, layer, order });
                }
            }
        } else if let Some(rest) = t.strip_prefix("mw-pos:") {
            let n = rest
                .split(|c: char| !c.is_ascii_digit())
                .next()
                .unwrap_or("");
            if let Ok(line) = n.parse::<u32>() {
                let mut mark = StageMark::default();
                for kv in rest.split_whitespace() {
                    if let Some(v) = kv.strip_prefix("dist=") {
                        let v = v.trim_matches(',');
                        if v != "-" {
                            mark.dist = v.to_string();
                        }
                    } else if let Some(v) = kv.strip_prefix("pos=") {
                        let v = v.trim_matches(',');
                        if v != "-" {
                            mark.pos = v.to_string();
                        }
                    } else if let Some(v) = kv.strip_prefix("dx=") {
                        mark.dx = v.trim_matches(',').parse::<f64>().ok();
                    } else if let Some(v) = kv.strip_prefix("dy=") {
                        mark.dy = v.trim_matches(',').parse::<f64>().ok();
                    } else if let Some(v) = kv.strip_prefix("scale=") {
                        mark.scale = v.trim_matches(',').parse::<f64>().ok();
                    }
                }
                if !mark.is_empty() {
                    positions.insert(line, mark);
                }
            }
        }
    }
    tracks.sort_by(|a, b| a.order.cmp(&b.order).then(a.track.cmp(&b.track)));
    (muted, positions, tracks)
}

/// 站位网格的横向偏移（相对媒体库配置 x；1920 宽度的 ±5% / ±10%）。
pub(crate) const STATION_HEADROOM: f64 = 24.0;

pub(crate) fn station_dx(pos: &str) -> f64 {
    match pos {
        "left" => -192.0,
        "cleft" => -96.0,
        "center" => 0.0,
        "cright" => 96.0,
        "right" => 192.0,
        _ => 0.0,
    }
}

/// 远近层级相对媒体库基准缩放的倍率，以及相对基准 y 的上下偏移。
pub(crate) fn station_dist(dist: &str) -> (f64, f64) {
    match dist {
        "far" => (0.86, -40.0),
        "mid" => (1.0, 0.0),
        "near" => (1.18, 0.0),
        _ => (1.0, 0.0),
    }
}

/// 把站位标记应用到媒体库算出的基础几何上：坐标、缩放都以媒体库配置为基准。
pub(crate) fn apply_station_mark(geom: &mut crate::layout::SpriteGeom, mark: &StageMark) {
    let (dist_scale, dist_dy) = station_dist(&mark.dist);
    let factor = mark.scale.unwrap_or(dist_scale);
    let dx = mark.dx.unwrap_or_else(|| station_dx(&mark.pos));
    let explicit_dy = mark.dy;
    let dy = explicit_dy.unwrap_or(dist_dy);
    let base_x = geom.x;
    let base_y = geom.y;
    geom.scale = (geom.scale * factor).max(0.01);
    geom.x = base_x + dx;
    geom.y = base_y + dy;
    // 放大时让画框裁掉腿而非头，保留头顶余量；显式 dy 或自然模式不强制改坐标。
    if geom.mode != "natural"
        && geom.anchor == "bottom"
        && explicit_dy.is_none()
        && factor > 1.0
    {
        geom.y = geom.y.max(geom.height * geom.scale + STATION_HEADROOM);
    }
}

fn ext_of(stmt: &Statement) -> Option<(&str, &str)> {
    match &stmt.kind {
        StatementKind::Extension { name, body } => Some((name.as_str(), body.as_str())),
        _ => None,
    }
}

/// 给每条指令定起点、时长和轨道。
///
/// - 普通指令一句接一句（和最早的版本完全一样）。
/// - 粒子、立绘小动作、背景视频：叠在后面的指令上，不占时间。
/// - `<at>:time=(偏移,结束)` / `<at>:duration=N`：下一句从「上一条占时间的指令」开头算 N 帧后开始，也不占时间。
/// - 演出段（`<perf>:start` … `<perf>:end`）：段内指令从段头算时间，`<at>:time=(开始,结束)` 是固定的开始时间，
///   没写就自动接在上一条占时间的指令后面；整段播完主线才继续（后台循环段除外）。
pub(crate) fn plan(project: &Project, script: &[Statement], diag: &mut Diagnostics) -> Plan {
    // 先按「放置行 0 帧」跑一遍，找出真正的最后一条推进时间线的指令。
    // 只有末尾没有后续画面承接的 <animation>/<bubble> 放置行保留 1 帧界面预览锚点
    // （例如 <bubble>:NA 收尾、只有聊天窗的剧本）；会被后续台词接住的放置行严格 0 帧。
    let err_len = diag.errors.len();
    let warn_len = diag.warnings.len();
    let probe = plan_pass(project, script, diag, &std::collections::BTreeSet::new());
    let last_adv = probe.stmts.iter().rposition(|s| s.advances);
    let suffix_start = last_adv.map(|i| i + 1).unwrap_or(0);
    let mut trailing_anchors = std::collections::BTreeSet::new();
    for (i, stmt) in script.iter().enumerate().skip(suffix_start) {
        if !matches!(
            stmt.kind,
            StatementKind::Place {
                what: PlaceKind::Animation | PlaceKind::Bubble,
                ..
            }
        ) {
            continue;
        }
        let hidden = project
            .overrides
            .lines
            .get(&stmt.line.to_string())
            .is_some_and(|o| o.hidden);
        if !hidden {
            trailing_anchors.insert(i);
        }
    }
    if trailing_anchors.is_empty() {
        return probe;
    }
    diag.errors.truncate(err_len);
    diag.warnings.truncate(warn_len);
    plan_pass(project, script, diag, &trailing_anchors)
}

fn plan_pass(
    project: &Project,
    script: &[Statement],
    diag: &mut Diagnostics,
    trailing_anchors: &std::collections::BTreeSet<usize>,
) -> Plan {
    let mut settings = settings_default();
    let n = script.len();
    let mut blocks: Vec<Block> = vec![];
    let mut max_track = 0u32;
    let (muted_tracks, positions, custom_tracks) = read_editor_marks(project);

    let mut cursor: u64 = 0; // 主线走到哪
    let mut anchor: u64 = 0; // 上一条占时间指令的起点（段外 `<at>` 的基准）
    let mut last_start: u64 = 0; // 上一条占画面的指令的起点（注释、<at> 这些不占时间的行挂在它附近）
    let mut pending_at: Option<perf::AtDirective> = None;
    // 当前演出段
    let mut blk: Option<usize> = None;
    let mut blk_len: u64 = 0; // 段内最晚的结束时刻（相对段头）
    let mut blk_cursor: u64 = 0; // 段内「自动」的指令接在哪里
    let mut lanes: Vec<u64> = vec![]; // 每条轨道上一条指令的结束时刻，给并行的指令自动分道
    let mut pending_tr: Option<u64> = None; // 转场（内部 <transition>）留给下一次换背景的转场时长

    let mut stmts: Vec<StmtTime> = Vec::with_capacity(n);
    for (stmt_idx, stmt) in script.iter().enumerate() {
        let ov = project
            .overrides
            .lines
            .get(&stmt.line.to_string())
            .cloned()
            .unwrap_or_default();
        let ext = ext_of(stmt);
        let mut st = StmtTime {
            line: stmt.line,
            block: blk.map(|b| b as u32),
            ..Default::default()
        };

        // 演出段标记：只管排时间，自己不占时间
        if let Some(("perf", body)) = ext {
            if let Some(mark) = perf::parse_perf_mark(body) {
                st.start = cursor.max(last_start);
                st.end = st.start;
                match mark {
                    perf::PerfMark::Start {
                        name,
                        background,
                        wait_click,
                        must_watch,
                    } => {
                        if blk.is_some() {
                            diag.error(
                                EfError::new(
                                    "E_PERF_NESTED",
                                    "演出段不能嵌套：上一段还没结束，又开了新的一段",
                                )
                                .at(stmt.line)
                                .hint("先在这之前加一行 <perf>:end，或删掉多余的开始标记"),
                            );
                        } else {
                            blocks.push(Block {
                                name,
                                start: cursor,
                                end: cursor,
                                first_line: stmt.line,
                                last_line: stmt.line,
                                stmts: 0,
                                background,
                                period: 0,
                                wait_click,
                                must_watch,
                                tracks: 0,
                            });
                            blk = Some(blocks.len() - 1);
                            blk_len = 0;
                            blk_cursor = 0;
                            lanes.clear();
                        }
                    }
                    perf::PerfMark::End => {
                        if let Some(b) = blk.take() {
                            blocks[b].end = blocks[b].start + blk_len;
                            blocks[b].period = blk_len.max(1);
                            blocks[b].last_line = stmt.line;
                            st.start = blocks[b].end;
                            st.end = st.start;
                            if !blocks[b].background {
                                cursor = blocks[b].end;
                                anchor = blocks[b].start;
                            }
                        } else {
                            diag.warn(
                                EfError::new(
                                    "W_PERF_END",
                                    "这个「演出结束」前面没有对应的演出段开头",
                                )
                                .at(stmt.line)
                                .hint("删掉这一行，或在它前面加 <perf>:start"),
                            );
                        }
                    }
                    perf::PerfMark::Stop { .. } => {}
                }
                stmts.push(st);
                continue;
            }
        }
        // <at>：记下给下一句的排时间信息；连写几行时后写的算数
        if let Some(("at", body)) = ext {
            let a = perf::parse_at(body);
            let p = pending_at.get_or_insert_with(perf::AtDirective::default);
            if a.start.is_some() {
                p.start = a.start;
            }
            if a.hold.is_some() {
                p.hold = a.hold;
            }
            if a.track.is_some() {
                p.track = a.track;
            }
            st.start = cursor.max(last_start);
            st.end = st.start;
            stmts.push(st);
            continue;
        }
        // 空行和注释不占时间，也不吃掉前面留给下一句的 <at>
        if matches!(
            stmt.kind,
            StatementKind::Blank | StatementKind::Comment { .. }
        ) {
            st.start = cursor.max(last_start);
            st.end = st.start;
            stmts.push(st);
            continue;
        }

        let mut at = pending_at.take().unwrap_or_default();
        if let Some((name, body)) = ext {
            let a = perf::inline_at(name, &perf::parse_any(name, body));
            if a.start.is_some() {
                at.start = a.start;
            }
            if a.hold.is_some() {
                at.hold = a.hold;
            }
            if a.track.is_some() {
                at.track = a.track;
            }
        }
        if !at.track.is_some_and(|t| muted_tracks.contains(&t)) {
            if let StatementKind::Set { target, value } = &stmt.kind {
                if let Some(flag) = dur_set_flag(target) {
                    settings.insert(flag.into(), "1".into());
                }
                settings.insert(target.clone(), setting_text(value));
            }
        }

        let in_block = blk.is_some();
        let mut frames = if ov.hidden {
            0
        } else {
            stmt_frames(project, stmt_idx, stmt, &ov, &settings, at.hold, in_block)
        };
        // 换背景的那一句按转场指令指定的时长来（手动时长仍然优先）
        if let StatementKind::Place {
            what: PlaceKind::Background,
            ..
        } = &stmt.kind
        {
            if let Some(f) = pending_tr.take() {
                frames = at.hold.or(ov.duration).unwrap_or(f.max(1));
            }
        }
        if let Some(("transition", body)) = ext {
            if !at.track.is_some_and(|t| muted_tracks.contains(&t)) {
                pending_tr = Some(perf::parse_any("transition", body).num("frames", 24.0) as u64);
            }
        }
        if trailing_anchors.contains(&stmt_idx) && frames == 0 && !ov.hidden {
            frames = 1;
        }
        let class = ext.map(|(name, body)| perf::class(name, body));
        let explicit_dur = ov.duration.is_some()
            || at.hold.is_some()
            || ext
                .map(|(name, body)| perf::parse_any(name, body).has_dur())
                .unwrap_or(false);
        // 演出段里哪些指令会让后面的指令等它：台词、换背景、幕布、有过程的镜头
        let blocking = match &stmt.kind {
            StatementKind::Dialog { .. }
            | StatementKind::Place { .. }
            | StatementKind::HitPoint { .. }
            | StatementKind::Dice { .. } => true,
            StatementKind::Extension { name, .. } => match class {
                Some(perf::Class::Timed) => {
                    matches!(name.as_str(), "curtain" | "camera" | "compose")
                }
                _ => false,
            },
            _ => false,
        };
        let (start, advances) = if let Some(b) = blk {
            let base = blocks[b].start;
            (
                base + at.start.unwrap_or(blk_cursor),
                blocking && frames > 0,
            )
        } else {
            match at.start {
                Some(off) => (anchor + off, false),
                None => (
                    cursor,
                    match class {
                        Some(perf::Class::Overlay) => false,
                        Some(perf::Class::Persist) => explicit_dur,
                        _ => frames > 0,
                    },
                ),
            }
        };
        // 轨道：主线是 0；并行的指令放到第一条空着的轨道上（也可以用 track= 指定）
        let track = match at.track {
            Some(t) => {
                let t = t.min(64);
                if t > 0 {
                    let slot = t as usize - 1;
                    if lanes.len() <= slot {
                        lanes.resize(slot + 1, 0);
                    }
                    lanes[slot] = lanes[slot].max(start + frames);
                }
                t
            }
            None if advances && !in_block => 0,
            None => {
                let slot = match lanes.iter().position(|e| *e <= start) {
                    Some(s) => s,
                    None => {
                        lanes.push(start);
                        lanes.len() - 1
                    }
                };
                lanes[slot] = start + frames;
                slot as u32 + 1
            }
        };

        if let Some(b) = blk {
            let base = blocks[b].start;
            if advances {
                blk_cursor = blk_cursor.max(start - base + frames);
            }
            if frames > 0 {
                blk_len = blk_len.max(start - base + frames);
            }
            blocks[b].stmts += 1;
            blocks[b].tracks = blocks[b].tracks.max(track);
            if blocks[b].background && blocking {
                diag.warn(
                    EfError::new(
                        "W_PERF_LOOP_STATE",
                        "后台循环的演出段里，台词、换背景、幕布和镜头只播一轮",
                    )
                    .at(stmt.line)
                    .hint("后台循环只放粒子、视频、浮动文字这类不改变剧情画面的指令"),
                );
            }
        } else if advances {
            cursor = start + frames;
            anchor = start;
        }
        max_track = max_track.max(track);
        st.start = start;
        st.end = start + frames;
        st.frames = frames;
        st.track = track;
        st.fixed = at.start.is_some();
        st.advances = advances;
        last_start = start;
        stmts.push(st);
    }

    // 不占时间的行（注释、<at>、演出段标记）在时间轴上不晚于它的下一条指令：
    // 注释贴着它下面那句，<at> 贴着它管的那句
    let mut cap = u64::MAX;
    for st in stmts.iter_mut().rev() {
        if st.frames == 0 {
            st.start = st.start.min(cap);
            st.end = st.start;
        } else {
            cap = st.start;
        }
    }

    if let Some(b) = blk {
        diag.warn(
            EfError::new(
                "W_PERF_OPEN",
                format!("演出段「{}」缺少结束标记", blocks[b].name),
            )
            .at(blocks[b].first_line)
            .hint("在这一段的最后加一行 <perf>:end"),
        );
        blocks[b].end = blocks[b].start + blk_len;
        blocks[b].period = blk_len.max(1);
    }
    Plan {
        time_maps: BTreeMap::new(),
        stmts,
        blocks,
        max_track,
        muted_tracks,
        positions,
        custom_tracks,
    }
}
