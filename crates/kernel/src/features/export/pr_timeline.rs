//! Premiere XML 时间轴辅助：断点、片段切分、连续状态合并与音频事件。
use super::*;

pub(super) fn segment_pieces(
    seg: &Segment,
    breakpoints: &std::collections::BTreeSet<u64>,
    split_at_breakpoints: bool,
) -> Vec<(u64, u64)> {
    if seg.end <= seg.start {
        return Vec::new();
    }
    if !split_at_breakpoints {
        return vec![(seg.start, seg.end)];
    }
    let mut pieces = Vec::new();
    let mut cur = seg.start;
    for &bp in breakpoints.range((
        std::ops::Bound::Excluded(seg.start),
        std::ops::Bound::Excluded(seg.end),
    )) {
        if bp > cur {
            pieces.push((cur, bp));
            cur = bp;
        }
    }
    if cur < seg.end {
        pieces.push((cur, seg.end));
    }
    pieces
}

pub(super) fn collect_runs<T: Clone>(
    samples: &[(u64, u64, Option<T>)],
    breakpoints: &std::collections::BTreeSet<u64>,
    split_at_breakpoints: bool,
    same: impl Fn(&T, &T) -> bool,
) -> Vec<(T, u64, u64)> {
    let mut runs: Vec<(T, u64, u64)> = Vec::new();
    let mut current: Option<(T, u64, u64)> = None;
    for (start, end, sample) in samples {
        if *end <= *start {
            continue;
        }
        let Some(state) = sample else {
            if let Some(run) = current.take() {
                runs.push(run);
            }
            continue;
        };
        let split_here = split_at_breakpoints && breakpoints.contains(start);
        if let Some((prev, _run_start, run_end)) = current.as_mut() {
            if *run_end == *start && !split_here && same(prev, state) {
                *run_end = *end;
                continue;
            }
            let done = current.take().unwrap();
            runs.push(done);
        }
        current = Some((state.clone(), *start, *end));
    }
    if let Some(run) = current.take() {
        runs.push(run);
    }
    runs
}

pub(super) fn timeline_breakpoints(
    timeline: &Timeline,
    real_segs: &[&Segment],
) -> std::collections::BTreeSet<u64> {
    let mut bps = std::collections::BTreeSet::new();
    if timeline.stmts.is_empty() {
        for seg in real_segs {
            if seg.start < timeline.total_frames {
                bps.insert(seg.start);
            }
        }
    } else {
        for st in &timeline.stmts {
            if st.start < timeline.total_frames {
                bps.insert(st.start);
            }
        }
        for seg in real_segs {
            if seg.stmt_start == seg.start && seg.start < timeline.total_frames {
                bps.insert(seg.start);
            }
            // Echo cross dissolve：交叉中心是旧/新 clip 的分界（Am/Bb 的 item 在中点切换）。
            for cross in [seg.am_cross.as_ref(), seg.bb_cross.as_ref()]
                .into_iter()
                .flatten()
            {
                if cross.center < timeline.total_frames {
                    bps.insert(cross.center);
                }
            }
        }
    }
    bps
}

/// 内核编译产出的音频事件真值；旧数据结构没有 `Timeline.audio` 时回退到各段 `audio`。
pub(super) fn timeline_audio_events(timeline: &Timeline, real_segs: &[&Segment]) -> Vec<AudioEvent> {
    let mut events = if !timeline.audio.is_empty() {
        timeline.audio.clone()
    } else {
        let mut seen = std::collections::BTreeSet::new();
        let mut out = Vec::new();
        for seg in real_segs {
            for ev in &seg.audio {
                let key = (ev.frame, ev.line, ev.name.clone(), ev.kind.clone());
                if seen.insert(key) {
                    out.push(ev.clone());
                }
            }
        }
        out
    };
    for ev in &mut events {
        if ev.frame == 0 && ev.delay > 0 {
            if let Some(st) = timeline.stmts.iter().find(|st| st.line == ev.line) {
                ev.frame = st.start.saturating_add(ev.delay);
            } else {
                ev.frame = ev.delay;
            }
        }
    }
    events.sort_by_key(|e| (e.frame, e.line));
    events
}

pub(super) fn bgm_runs_from_events(events: &[AudioEvent], total_frames: u64) -> Vec<(String, u64, u64)> {
    let mut bgm: Vec<&AudioEvent> = events
        .iter()
        .filter(|e| e.kind.eq_ignore_ascii_case("bgm"))
        .collect();
    bgm.sort_by_key(|e| e.frame);
    let mut runs: Vec<(String, u64, u64)> = Vec::new();
    let mut active: Option<(String, u64)> = None;
    for ev in bgm {
        let raw_name = ev.name.trim();
        let stopped = raw_name.is_empty()
            || raw_name == "stop"
            || raw_name.eq_ignore_ascii_case("NA");
        let boundary = if total_frames > 0 {
            ev.frame.min(total_frames)
        } else {
            ev.frame
        };
        if let Some((cur_name, start)) = active.clone() {
            if !stopped && cur_name == raw_name {
                continue;
            }
            if boundary > start {
                runs.push((cur_name, start, boundary));
            }
            active = if stopped {
                None
            } else {
                Some((raw_name.to_string(), boundary))
            };
        } else if !stopped {
            active = Some((raw_name.to_string(), boundary));
        }
    }
    if let Some((name, start)) = active {
        let end = if total_frames > start {
            total_frames
        } else if total_frames == 0 {
            start.saturating_add(1)
        } else {
            start
        };
        if end > start {
            runs.push((name, start, end));
        }
    }
    runs
}
