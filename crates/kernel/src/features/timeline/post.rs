//! 编译后处理能力：cue 挂段、对白交叉溶解与放置层延迟切换。
use super::*;

pub(super) fn is_placement_anchor_segment(seg: &Segment) -> bool {
    if seg.kind != "place" {
        return false;
    }
    let raw = seg.raw.trim_start().to_ascii_lowercase();
    raw.starts_with("<animation") || raw.starts_with("<bubble")
}

/// 把演出事件挂到与它时间有交集的段上（前端每帧只查当前段的这一小张表）
pub(super) fn attach_cues(segments: &mut [Segment], cues: &[Cue], total: u64, real: &[u32]) {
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

pub(super) fn transition_motion_args(tr: &Transition) -> Option<motion::MotionArgs> {
    if tr.method.trim().is_empty() {
        return None;
    }
    motion::parse_method_name(&tr.method).ok()
}

/// 后处理：相邻两句对白若都使用可匹配的 `cross` 方法（Echo `cross_check`），
/// 在句子边界前后各 `frames` 帧写入 `CrossTransition`（前半 `->`、后半 `<-`）。
pub(super) fn apply_cross_transitions(segments: &mut [Segment], total: u64, real: &[u32]) {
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
pub(super) fn apply_placement_transitions(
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
