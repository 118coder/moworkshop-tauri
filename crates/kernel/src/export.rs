//! 导出：回声兼容剧本、字幕、工程 JSON、渲染清单、剪辑表。
use crate::error::{EfError, EfResult};
use crate::model::*;
use crate::syntax::{method_to_string, sound_to_string};

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

pub fn export_statement(s: &Statement, compat: bool) -> String {
    match &s.kind {
        StatementKind::Blank => String::new(),
        StatementKind::Comment { text, .. } => format!("#{}", text),
        StatementKind::Dialog { characters, inline_method, text, text_effect, sounds } => {
            let chars = characters.iter().map(|c| {
                let mut out = c.name.clone();
                if let Some(a) = c.alpha { out.push_str(&format!("({})", a)); }
                if let Some(sub) = &c.subtype { out.push_str(&format!(".{}", sub)); }
                out
            }).collect::<Vec<_>>().join(",");
            let im = inline_method.as_ref().map(method_to_string).unwrap_or_default();
            let te = text_effect.as_ref().map(method_to_string).unwrap_or_default();
            let snd = sounds.iter().map(sound_to_string).collect::<Vec<_>>().join("");
            format!("[{}]{}:{}{}{}", chars, im, text, te, snd)
        }
        StatementKind::Place { what, method, target, bubble } => {
            let tag = match what { PlaceKind::Background => "background", PlaceKind::Animation => "animation", PlaceKind::Bubble => "bubble" };
            let m = method.as_ref().map(method_to_string).unwrap_or_default();
            let obj = if let Some(b) = bubble {
                let te = b.text_effect.as_ref().map(method_to_string).unwrap_or_default();
                format!("{}(\"{}\",\"{}\"{})", b.name, b.header, b.main, te)
            } else { target.clone() };
            format!("<{}>{}:{}", tag, m, obj)
        }
        StatementKind::Set { target, value } => {
            let v = if value.value_type == SettingValueType::Method {
                let m: MethodSpec = serde_json::from_value(value.value.clone()).unwrap_or(MethodSpec { method: "default".into(), duration: None });
                method_to_string(&m)
            } else { value.as_text() };
            format!("<set:{}>:{}", target, v)
        }
        StatementKind::Move { target, expr } => format!("<move:{}>:{}", target, export_pos(expr)),
        StatementKind::Table { target, value } => format!("<table:{}>:{}", target, value),
        StatementKind::Music { target } => format!("<BGM>:{}", target),
        StatementKind::Clear { target } => format!("<clear>:{}", target),
        StatementKind::HitPoint { character, max, current, delta } =>
            format!("<hitpoint>:({},{},{},{})", character, max, current, delta),
        StatementKind::Dice { items } => {
            let parts = items.iter().map(|d| format!("({},{},{},{})", d.label, d.faces,
                d.difficulty.map(|x| x.to_string()).unwrap_or_else(|| "NA".into()), d.points)).collect::<Vec<_>>().join(",");
            format!("<dice>:{}", parts)
        }
        StatementKind::Wait { frames } => format!("<wait>:{}", frames),
        StatementKind::Extension { name, body } => {
            if compat { format!("# [摸工坊扩展] <{}>:{}", name, body) }
            else { format!("<{}>:{}", name, body) }
        }
    }
}

fn export_pos(e: &PosExpr) -> String {
    match e {
        PosExpr::Name(n) => n.clone(),
        PosExpr::Grid(n, r, c) => format!("{}[{},{}]", n, r, c),
        PosExpr::Tuple(x, y) => format!("({},{})", x, y),
        PosExpr::Bracket(x, y) => format!("[{},{}]", x, y),
        PosExpr::Binary(a, op, b) => format!("{} {} {}", export_pos(a), if *op == PosOp::Add { "+" } else { "-" }, export_pos(b)),
    }
}

pub fn export_rgl(project: &Project, compat: bool) -> String {
    let mut out = String::new();
    if compat {
        out.push_str("# 由摸工坊导出（回声工坊兼容模式：扩展命令已转为注释）\n");
    } else {
        out.push_str("# 由摸工坊导出（含摸工坊扩展命令）\n");
    }
    for s in &project.script {
        out.push_str(&export_statement(s, compat));
        out.push('\n');
    }
    out
}

fn stamp(frame: u64, fps: u32) -> String {
    let total_ms = (frame as f64 / fps.max(1) as f64 * 1000.0).round() as u64;
    let ms = total_ms % 1000;
    let s = total_ms / 1000;
    format!("{:02}:{:02}:{:02},{:03}", s / 3600, (s / 60) % 60, s % 60, ms)
}

pub fn export_srt(timeline: &Timeline) -> String {
    let mut out = String::new();
    let mut idx = 1;
    for seg in &timeline.segments {
        let Some(d) = &seg.dialogue else { continue };
        if seg.frames == 0 { continue; }
        let plain = crate::richtext::plain_text(&d.text);
        let text = if plain.trim().is_empty() { format!("（{}）", d.speakers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>().join("、")) } else { plain };
        out.push_str(&format!("{}\n{} --> {}\n{}\n\n", idx, stamp(seg.start, timeline.fps), stamp(seg.end.saturating_sub(1).max(seg.start), timeline.fps), text));
        idx += 1;
    }
    out
}

pub fn export_transcript_csv(timeline: &Timeline) -> String {
    let mut out = String::from("起始帧,结束帧,时间码,说话人,台词\n");
    for seg in &timeline.segments {
        let Some(d) = &seg.dialogue else { continue };
        let text = crate::richtext::plain_text(&d.text).replace('"', "\"\"");
        out.push_str(&format!("{},{},{},\"{}\",\"{}\"\n", seg.start, seg.end, stamp(seg.start, timeline.fps),
            d.speakers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>().join("、"), text));
    }
    out
}

pub fn export_project_json(doc: &ProjectDoc, project: &Project, timeline: &Timeline) -> EfResult<String> {
    let obj = serde_json::json!({
        "format": "moworkshop-project",
        "version": 3,
        "doc": doc,
        "parsed": {
            "meta": project.meta,
            "config": project.config,
            "media": project.media,
            "characters": project.characters,
            "overrides": project.overrides,
            "portraits": project.portraits,
        },
        "timeline": timeline,
        "generatedBy": format!("{} {}", APP_NAME, APP_VERSION),
    });
    serde_json::to_string_pretty(&obj).map_err(|e| EfError::new("E_JSON", e.to_string()))
}

/// 渲染清单：给外部导出器（ffmpeg / 自研渲染器）的完整描述。
pub fn export_manifest(doc: &ProjectDoc, project: &Project, timeline: &Timeline) -> EfResult<String> {
    let obj = serde_json::json!({
        "format": "moworkshop-render-manifest",
        "version": 1,
        "project": {
            "name": project.meta.name,
            "author": project.meta.author,
            "look": project.meta.look,
        },
        "canvas": { "width": timeline.width, "height": timeline.height, "fps": timeline.fps, "totalFrames": timeline.total_frames },
        "audio": { "bgmVolume": doc.overrides.global.bgm_volume, "masterVolume": doc.overrides.global.master_volume },
        "segments": timeline.segments,
        "assets": timeline.assets,
        "ffmpeg": {
            "video": "ffmpeg -framerate {fps} -i frames/%06d.png -c:v libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart out.mp4",
            "alpha": "ffmpeg -framerate {fps} -i frames/%06d.png -c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le out.mov",
        },
    });
    serde_json::to_string_pretty(&obj).map_err(|e| EfError::new("E_JSON", e.to_string()))
}

/// Premiere/FCP7 导入用的基础 XML（每个段一条视频剪辑占位，音轨两条）
pub fn export_premiere_xml(project: &Project, timeline: &Timeline) -> String {
    let mut out = String::new();
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE xmeml>\n");
    out.push_str(&format!("<xmeml version=\"4\"><sequence><name>{}</name><duration>{}</duration>", esc(&project.meta.name), timeline.total_frames));
    out.push_str(&format!("<rate><timebase>{}</timebase><ntsc>FALSE</ntsc></rate><width>{}</width><height>{}</height>", timeline.fps, timeline.width, timeline.height));
    out.push_str("<media><video>\n");
    for (i, seg) in timeline.segments.iter().enumerate() {
        if seg.frames == 0 { continue; }
        out.push_str(&format!(
            "<clipitem id=\"clip{}\"><name>{}</name><duration>{}</duration><start>{}</start><end>{}</end><in>0</in><out>{}</out></clipitem>\n",
            i, esc(&seg.label), seg.frames, seg.start, seg.end, seg.frames.saturating_sub(1)
        ));
    }
    out.push_str("</video></media></sequence></xmeml>\n");
    out
}