//! 一个序列头到下一个序列头之间仍是普通剧本，行号始终指回原稿。
use super::{plan, Diagnostics, EfError, Plan, Project, SequenceClip, Statement, StatementKind};
use serde::Deserialize;
use std::collections::BTreeSet;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Spec {
    id: String,
    name: String,
    mode: String,
    #[serde(default)]
    track: u32,
    start: Option<u64>,
    frames: Option<u64>,
    fps: Option<u32>,
    #[serde(default)]
    markers: Vec<(String, u64, u64)>,
}
fn header(s: &Statement) -> Option<&str> {
    if let StatementKind::Comment { text, .. } = &s.kind {
        text.trim().strip_prefix("mw-sequence:")
    } else {
        None
    }
}
fn map(points: &[(u64, u64)], t: u64) -> u64 {
    let i = points
        .partition_point(|p| p.0 < t)
        .clamp(1, points.len() - 1);
    let (a, b) = points[i - 1];
    let (c, d) = points[i];
    b + (((t.min(c) - a) as u128 * (d - b) as u128 + (c - a) as u128 / 2) / (c - a) as u128) as u64
}

pub(super) fn arrange(
    p: &Project,
    diag: &mut Diagnostics,
) -> Result<Option<(Plan, Vec<SequenceClip>)>, EfError> {
    let mut cuts: Vec<_> = p
        .script
        .iter()
        .enumerate()
        .filter_map(|(i, s)| header(s).map(|_| i))
        .collect();
    if cuts.is_empty() {
        return Ok(None);
    }
    if cuts.len() > 256 {
        return Err(EfError::new("E_SEQUENCE", "单个作品最多 256 条序列"));
    }
    let mut out = plan(p, &p.script[..cuts[0]], diag);
    let mut cursor = out.stmts.iter().map(|s| s.end).max().unwrap_or_default();
    let fps = p.config.frame_rate.max(1);
    let mut clips: Vec<SequenceClip> = vec![];
    let mut ids = BTreeSet::new();
    cuts.push(p.script.len());
    for pair in cuts.windows(2) {
        let (i, j) = (pair[0], pair[1]);
        let line = p.script[i].line;
        let err = |msg: &str| EfError::new("E_SEQUENCE", msg).at(line);
        let spec: Spec = serde_json::from_str(header(&p.script[i]).unwrap())
            .map_err(|_| err("序列设置无法读取，请检查名称、编号与整数帧"))?;
        if spec.name.trim().is_empty()
            || spec.id.is_empty()
            || !ids.insert(spec.id.clone())
            || spec.track > 64
        {
            return Err(err("序列缺少名称、编号重复或轨道超出 0 到 64"));
        }
        let source_fps = spec.fps.unwrap_or(fps);
        if !(1..=240).contains(&source_fps) {
            return Err(err("序列帧率须在 1 到 240 之间"));
        }
        let mut local = if source_fps == fps {
            plan(p, &p.script[i..j], diag)
        } else {
            let mut source = p.clone();
            source.config.frame_rate = source_fps;
            plan(&source, &p.script[i..j], diag)
        };
        let n = local.stmts.iter().map(|s| s.end).max().unwrap_or_default();
        if n == 0 || n > 21600000 {
            return Err(err("序列没有可播放内容或长度超过限制"));
        }
        let start = spec.start.unwrap_or(cursor);
        let frames = match spec.mode.as_str() {
            "natural" => (n * fps as u64 + source_fps as u64 / 2) / source_fps as u64,
            "fit" | "markers" => spec.frames.ok_or_else(|| err("请填写目标帧数"))?,
            _ => return Err(err("未知序列同步方式")),
        };
        if start > 21600000 || !(1..=21600000).contains(&frames) {
            return Err(err("序列起点或时长超出限制"));
        }
        if let Some(other) = clips.iter().find(|c| {
            c.track == spec.track && start < c.start + c.frames && c.start < start + frames
        }) {
            return Err(err(&format!(
                "同一轨道与「{}」重叠，请调整起点或改用其他轨道",
                other.name
            )));
        }
        let mut points = vec![(0, 0)];
        let mut names = BTreeSet::new();
        if spec.mode == "markers" && spec.markers.is_empty() {
            return Err(err("标记对齐需要至少一个中间标记"));
        }
        for (name, x, y) in &spec.markers {
            if name.trim().is_empty()
                || !names.insert(name.trim())
                || *x >= n
                || *y >= frames
                || *x <= points.last().unwrap().0
                || *y <= points.last().unwrap().1
            {
                return Err(err("标记须具名且唯一，源帧和目标帧均须在片段内递增"));
            }
            if spec.mode == "markers" {
                points.push((*x, *y));
            }
        }
        points.push((n, frames));
        for w in points.windows(2) {
            let a = (w[1].0 - w[0].0) * fps as u64;
            let b = (w[1].1 - w[0].1) * source_fps as u64;
            if a > 8 * b || b > 8 * a {
                return Err(err("分段速度超出 1/8 到 8 倍，请调整时长或标记"));
            }
        }
        let at = |t| start + map(&points, t);
        let offset = out.blocks.len() as u32;
        for st in &mut local.stmts {
            let old = st.frames;
            let source_start = st.start;
            if old > 0
                && spec.mode == "markers"
                && matches!(&p.script[st.line-1].kind,StatementKind::Extension{name,..} if name=="compose")
            {
                let mut knots = vec![(0, 0)];
                for &(x, y) in &points {
                    if x > source_start && x < st.end {
                        let dest = (start + y).saturating_sub(at(source_start));
                        if dest <= knots.last().unwrap().0 || dest >= at(st.end) - at(source_start)
                        {
                            return Err(err("标记压缩后重叠，请延长目标时间"));
                        }
                        knots.push((dest, x - source_start));
                    }
                }
                if knots.len() > 1 {
                    knots.push((at(st.end) - at(source_start), old));
                    out.time_maps
                        .insert(st.line, serde_json::to_string(&knots).unwrap());
                }
            }
            st.start = at(st.start);
            st.end = at(st.end);
            st.frames = st.end - st.start;
            if old > 0 && st.frames == 0 {
                return Err(err("压缩后有片段不足一帧，请增加目标时长"));
            }
            if let Some(b) = &mut st.block {
                *b += offset;
            }
            if st.track == 0 {
                st.track = spec.track;
            }
            out.max_track = out.max_track.max(st.track);
            if old > 0
                && old != st.frames
                && matches!(&p.script[st.line-1].kind,StatementKind::Dialog{sounds,..} if !sounds.is_empty())
            {
                diag.warn(
                    EfError::new(
                        "W_SEQUENCE_AUDIO",
                        "对白时长改变，原声保持自然速度，请检查截断和尾音",
                    )
                    .at(st.line),
                );
            }
        }
        for b in &mut local.blocks {
            b.start = at(b.start);
            b.end = at(b.end);
            b.period = (b.end - b.start).max(1);
        }
        out.blocks.extend(local.blocks);
        out.stmts.extend(local.stmts);
        cursor = cursor.max(start + frames);
        clips.push(SequenceClip {
            id: spec.id,
            name: spec.name,
            first_line: line,
            last_line: p.script[j - 1].line,
            start,
            frames,
            source_frames: n,
            source_fps,
            track: spec.track,
            mode: spec.mode,
            markers: spec.markers,
        });
    }
    Ok(Some((out, clips)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GlobalClip {
    id: String,
    kind: String,
    start: u64,
    frames: u64,
    value: String,
    #[serde(default)]
    fade_in: u64,
    #[serde(default)]
    fade_out: u64,
    volume: Option<u64>,
    #[serde(default)]
    trim: u64,
}

pub(super) fn global_cues(p: &Project, diag: &mut Diagnostics) -> Vec<super::Cue> {
    use std::collections::BTreeMap;
    let mut ids = BTreeSet::new();
    let mut cues = vec![];
    for s in &p.script {
        let StatementKind::Comment { text, .. } = &s.kind else {
            continue;
        };
        let Some(body) = text.trim().strip_prefix("mw-global:") else {
            continue;
        };
        let invalid = || {
            EfError::new(
                "E_GLOBAL",
                "作品轨道的时长、编号、音量、素材或淡入淡出无效，请检查总剪辑台",
            )
            .at(s.line)
        };
        let Ok(g) = serde_json::from_str::<GlobalClip>(body) else {
            diag.error(invalid());
            continue;
        };
        if g.id.is_empty()
            || !ids.insert(g.id)
            || g.value.trim().is_empty()
            || g.value.len() > 8192
            || g.start > 21600000
            || !(1..=21600000).contains(&g.frames)
            || g.trim > 21600000
            || g.volume.unwrap_or(80) > 100
            || g.fade_in.saturating_add(g.fade_out) > g.frames
            || !matches!(g.kind.as_str(), "music" | "video" | "subtitle" | "marker")
        {
            diag.error(invalid());
            continue;
        }
        let mut params = BTreeMap::new();
        if matches!(g.kind.as_str(), "music" | "video") {
            let src = g.value.trim().replace('\\', "/");
            if src.starts_with("//")
                || ["http:", "https:", "data:", "blob:", "file:"]
                    .iter()
                    .any(|prefix| src.to_lowercase().starts_with(prefix))
            {
                diag.error(invalid());
                continue;
            }
            params.insert("src".into(), src);
            params.insert(
                "in".into(),
                (g.trim as f64 / p.config.frame_rate.max(1) as f64).to_string(),
            );
            params.insert("mode".into(), "play".into());
            params.insert(
                "loop".into(),
                if g.kind == "music" { "1" } else { "0" }.into(),
            );
            params.insert("volume".into(), g.volume.unwrap_or(80).to_string());
            params.insert("fadeIn".into(), g.fade_in.to_string());
            params.insert("fadeOut".into(), g.fade_out.to_string());
        } else {
            params.insert("text".into(), g.value);
        }
        cues.push(super::Cue {
            id: format!("global.{}", g.kind),
            kind: g.kind,
            line: s.line,
            start: g.start,
            frames: g.frames,
            params,
            ..Default::default()
        });
    }
    cues
}

#[cfg(test)]
mod tests {
    #[test]
    fn three_modes_and_invalid_markers() {
        let script = r#"# mw-sequence:{"name":"开头","id":"intro","mode":"natural","fps":15}
<wait>:30
# mw-sequence:{"name":"第二幕","id":"middle","mode":"fit","frames":90}
<wait>:20
<wait>:40
# mw-sequence:{"name":"场外","id":"side","mode":"markers","frames":100,"track":2,"start":10,"markers":[["登场",20,30],["转身",40,80]]}
<wait>:20
<wait>:20
<wait>:20"#;
        let mut doc = crate::project::sample_doc();
        doc.config.frame_rate = 30;
        doc.rgl = script.into();
        doc.overrides.lines.clear();
        let (_, tl, d) = crate::project::compile_doc(&doc);
        assert!(d.errors.is_empty(), "{:?}", d.errors);
        assert_eq!(tl.sequences.len(), 3);
        assert_eq!(tl.total_frames, 150);
        assert_eq!((tl.stmts[3].start, tl.stmts[3].end), (60, 90));
        assert_eq!(
            (tl.stmts[7].start, tl.stmts[7].end, tl.stmts[7].track),
            (40, 90, 2)
        );
        for bad in [
            script.replace("40,80", "40,29"),
            script.replace("40,80", "20,80"),
            script.replace("side", "intro"),
            script.replace(r#""track":2"#, r#""track":0"#),
        ] {
            doc.rgl = bad;
            let (_, tl, d) = crate::project::compile_doc(&doc);
            assert!(tl.sequences.is_empty() && d.errors.iter().any(|e| e.code == "E_SEQUENCE"));
        }
    }
}
