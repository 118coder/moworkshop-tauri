//! 字幕与台词表导出：SRT 时间码和 CSV。
use super::*;

pub(super) fn stamp(frame: u64, fps: u32) -> String {
    // Echo OutputType.py:1304-1315：int((frame/fps % 1) * 1000)，截断毫秒。
    let total_ms = ((frame as f64 / fps.max(1) as f64) * 1000.0) as u64;
    let ms = total_ms % 1000;
    let s = total_ms / 1000;
    format!(
        "{:02}:{:02}:{:02},{:03}",
        s / 3600,
        (s / 60) % 60,
        s % 60,
        ms
    )
}

pub fn export_srt(timeline: &Timeline) -> String {
    let mut rows: Vec<(u64, u64, String)> = vec![];
    for seg in &timeline.segments {
        let Some(d) = &seg.dialogue else { continue };
        if seg.frames == 0 {
            continue;
        }
        // 一句台词可能被同时进行的演出切成几段：只在它开始的那一段出一条字幕，时间按整句算
        if seg.stmt_start != seg.start {
            continue;
        }
        let plain = crate::richtext::echo_plain_text(&d.text);
        let text = if plain.trim().is_empty() {
            format!(
                "（{}）",
                d.speakers
                    .iter()
                    .map(|s| s.name.as_str())
                    .collect::<Vec<_>>()
                    .join("、")
            )
        } else {
            plain
        };
        let end = seg.stmt_end.max(seg.end);
        rows.push((seg.start, end.max(seg.start + 1), text));
    }
    for cue in timeline
        .cues
        .iter()
        .filter(|c| c.id == "global.subtitle" && !c.muted)
    {
        if let Some(text) = cue.params.get("text") {
            rows.push((cue.start, cue.start + cue.frames, text.clone()));
        }
    }
    rows.sort_by_key(|row| row.0);
    let mut out = String::new();
    for (i, (start, end, text)) in rows.iter().enumerate() {
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            i + 1,
            stamp(*start, timeline.fps),
            stamp(*end, timeline.fps),
            text
        ));
    }
    out
}

pub fn export_transcript_csv(timeline: &Timeline) -> String {
    let mut out = String::from("起始帧,结束帧,时间码,说话人,台词\n");
    for seg in &timeline.segments {
        let Some(d) = &seg.dialogue else { continue };
        if seg.frames == 0 || seg.stmt_start != seg.start {
            continue;
        }
        let text = crate::richtext::echo_plain_text(&d.text).replace('"', "\"\"");
        out.push_str(&format!(
            "{},{},{},\"{}\",\"{}\"\n",
            seg.start,
            seg.stmt_end.max(seg.end),
            stamp(seg.start, timeline.fps),
            d.speakers
                .iter()
                .map(|s| s.name.as_str())
                .collect::<Vec<_>>()
                .join("、"),
            text
        ));
    }
    out
}
