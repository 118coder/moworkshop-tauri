//! 导出：回声兼容剧本、字幕、工程 JSON、渲染清单、剪辑表。
use crate::error::{EfError, EfResult};
use crate::model::*;
use crate::syntax::{method_to_string, sound_to_string};

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub fn export_statement(s: &Statement, compat: bool) -> String {
    match &s.kind {
        StatementKind::Blank => String::new(),
        StatementKind::Comment { text, .. } => format!("#{}", text),
        StatementKind::Dialog {
            characters,
            inline_method,
            text,
            text_effect,
            sounds,
        } => {
            let chars = characters
                .iter()
                .map(|c| {
                    let mut out = c.name.clone();
                    if let Some(a) = c.alpha {
                        out.push_str(&format!("({})", a));
                    }
                    if let Some(sub) = &c.subtype {
                        out.push_str(&format!(".{}", sub));
                    }
                    out
                })
                .collect::<Vec<_>>()
                .join(",");
            let im = inline_method
                .as_ref()
                .map(method_to_string)
                .unwrap_or_default();
            let te = text_effect
                .as_ref()
                .map(method_to_string)
                .unwrap_or_default();
            let snd = sounds
                .iter()
                .map(sound_to_string)
                .collect::<Vec<_>>()
                .join("");
            format!("[{}]{}:{}{}{}", chars, im, text, te, snd)
        }
        StatementKind::Place {
            what,
            method,
            target,
            bubble,
        } => {
            let tag = match what {
                PlaceKind::Background => "background",
                PlaceKind::Animation => "animation",
                PlaceKind::Bubble => "bubble",
            };
            let m = method.as_ref().map(method_to_string).unwrap_or_default();
            let obj = if let Some(b) = bubble {
                let te = b
                    .text_effect
                    .as_ref()
                    .map(method_to_string)
                    .unwrap_or_default();
                format!("{}(\"{}\",\"{}\"{})", b.name, b.header, b.main, te)
            } else {
                target.clone()
            };
            format!("<{}>{}:{}", tag, m, obj)
        }
        StatementKind::Set { target, value } => {
            let v = if value.value_type == SettingValueType::Method {
                let m: MethodSpec =
                    serde_json::from_value(value.value.clone()).unwrap_or(MethodSpec {
                        method: "default".into(),
                        duration: None,
                    });
                method_to_string(&m)
            } else {
                value.as_text()
            };
            format!("<set:{}>:{}", target, v)
        }
        StatementKind::Move { target, expr } => format!("<move:{}>:{}", target, export_pos(expr)),
        StatementKind::Table { target, value } => format!("<table:{}>:{}", target, value),
        StatementKind::Music { target } => format!("<BGM>:{}", target),
        StatementKind::Clear { target } => format!("<clear>:{}", target),
        StatementKind::HitPoint {
            character,
            max,
            current,
            delta,
        } => format!("<hitpoint>:({},{},{},{})", character, max, current, delta),
        StatementKind::Dice { items } => {
            let parts = items
                .iter()
                .map(|d| {
                    format!(
                        "({},{},{},{})",
                        d.label,
                        d.faces,
                        d.difficulty
                            .map(|x| x.to_string())
                            .unwrap_or_else(|| "NA".into()),
                        d.points
                    )
                })
                .collect::<Vec<_>>()
                .join(",");
            format!("<dice>:{}", parts)
        }
        StatementKind::Wait { frames } => format!("<wait>:{}", frames),
        StatementKind::Extension { name, body } => {
            if compat {
                format!("# [摸工坊扩展] <{}>:{}", name, body)
            } else {
                format!("<{}>:{}", name, body)
            }
        }
    }
}

fn export_pos(e: &PosExpr) -> String {
    match e {
        PosExpr::Name(n) => n.clone(),
        PosExpr::Grid(n, r, c) => format!("{}[{},{}]", n, r, c),
        PosExpr::Tuple(x, y) => format!("({},{})", x, y),
        PosExpr::Bracket(x, y) => format!("[{},{}]", x, y),
        PosExpr::Binary(a, op, b) => format!(
            "{} {} {}",
            export_pos(a),
            if *op == PosOp::Add { "+" } else { "-" },
            export_pos(b)
        ),
    }
}

pub fn export_rgl(project: &Project, compat: bool) -> String {
    // 「兼容模式」现在就是回声工坊剧本：回声工坊不认的行全部写成带标记的注释，重新导入会自动还原
    if compat {
        return export_echo_safe_rgl(project);
    }
    let mut out = String::from("# 由摸工坊导出（含摸工坊扩展命令）\n");
    for s in &project.script {
        out.push_str(&export_statement(s, false));
        out.push('\n');
    }
    out
}

/// 回声工坊不认的行，导出时前面加这段标记写成注释；重新导入时按它自动还原。
pub const ECHO_MARK: &str = "# [摸工坊扩展] ";

/// 摸工坊导出时写在第一行的说明，重新导入时去掉它，行号才对得上。
const EXPORT_HEADER: &str = "# 由摸工坊导出（";
const LITERAL: &str = "# [摸工坊原注] ";

/// 文本导出直接处理作者的原始行，不从已展开的语法树反向拼写。
pub fn export_script_text(text: &str, echo: bool) -> String {
    let header = if echo {
        "回声工坊兼容：扩展行已注释"
    } else {
        "普通剧本"
    };
    let mut out = format!("{EXPORT_HEADER}{header}）\n");
    for (i, raw) in text.trim_start_matches('\u{feff}').split('\n').enumerate() {
        if i != 0 {
            out.push('\n');
        }
        let line = raw.trim_end_matches('\r');
        if line.trim_start().strip_prefix('#').is_some_and(|s| {
            s.trim_start().starts_with("[摸工坊扩展]") || s.trim_start().starts_with("[摸工坊原注]")
        }) {
            out.push_str(LITERAL);
        } else if echo
            && matches!(
                crate::echo_log::parse_line_section(line),
                crate::echo_log::RglSection::Exception { .. }
            )
        {
            out.push_str(ECHO_MARK);
        }
        out.push_str(raw);
    }
    out
}

/// 回声工坊认不认这一行（按原版 `RplGenLog.parser()` 的口径）
fn echo_ok(s: &Statement) -> bool {
    matches!(&s.echo, Some(section) if !matches!(section, crate::echo_log::RglSection::Exception { .. }))
}

/// 回声工坊剧本：回声工坊认得的行按原版规则导出；不认得的行（演出扩展指令等）
/// 写成「# [摸工坊扩展] 原行」——回声工坊当成普通注释，不会报错，摸工坊重新导入时自动还原。
pub fn export_echo_safe_rgl(project: &Project) -> String {
    let mut out = String::from(
        "# 由摸工坊导出（回声工坊兼容：摸工坊扩展指令已转为注释，重新导入时自动还原）\n",
    );
    for s in &project.script {
        if echo_ok(s) {
            out.push_str(
                &s.echo
                    .as_ref()
                    .and_then(crate::echo_log::export_section)
                    .unwrap_or_default(),
            );
        } else {
            out.push_str(ECHO_MARK);
            out.push_str(s.raw.trim_end());
        }
        out.push('\n');
    }
    out
}

/// 把带标记的注释还原成演出指令，并去掉摸工坊自己加的导出说明行。
/// 返回（还原后的剧本，还原了几行）。原样没有标记的文本进出不变。
pub fn restore_rgl(text: &str) -> (String, usize) {
    const MARK: &str = "[摸工坊扩展]";
    // 新版原文导出保留每一行原本的换行符；旧版注释继续按原来的方式清理。
    let own_text = matches!(
        text.lines()
            .next()
            .unwrap_or("")
            .trim_start_matches('\u{feff}'),
        "# 由摸工坊导出（普通剧本）" | "# 由摸工坊导出（回声工坊兼容：扩展行已注释）"
    );
    let unmark = |s: &str| {
        if own_text {
            s.to_owned()
        } else {
            s.trim_end_matches('\r').to_owned()
        }
    };
    let mut restored = 0usize;
    let out: Vec<String> = text
        .split('\n')
        .enumerate()
        .filter_map(|(i, line)| {
            let t = line.trim_start_matches('\u{feff}').trim_start();
            if i == 0
                && t.strip_prefix(EXPORT_HEADER).is_some_and(|s| {
                    s.starts_with("回声工坊兼容：")
                        || matches!(s.trim_end(), "普通剧本）" | "含摸工坊扩展命令）")
                })
            {
                return None;
            }
            if let Some(literal) = t.strip_prefix(LITERAL) {
                return Some(unmark(literal));
            }
            if let Some(rest) = t
                .strip_prefix('#')
                .map(|r| r.trim_start())
                .and_then(|r| r.strip_prefix(MARK))
            {
                restored += 1;
                return Some(unmark(rest.strip_prefix(' ').unwrap_or(rest)));
            }
            Some(line.to_string())
        })
        .collect();
    (out.join("\n"), restored)
}

fn stamp(frame: u64, fps: u32) -> String {
    let total_ms = (frame as f64 / fps.max(1) as f64 * 1000.0).round() as u64;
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
    let mut out = String::new();
    let mut idx = 1;
    for seg in &timeline.segments {
        let Some(d) = &seg.dialogue else { continue };
        if seg.frames == 0 {
            continue;
        }
        // 一句台词可能被同时进行的演出切成几段：只在它开始的那一段出一条字幕，时间按整句算
        if seg.stmt_start != seg.start {
            continue;
        }
        let plain = crate::richtext::plain_text(&d.text);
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
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            idx,
            stamp(seg.start, timeline.fps),
            stamp(end.max(seg.start + 1), timeline.fps),
            text
        ));
        idx += 1;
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
        let text = crate::richtext::plain_text(&d.text).replace('"', "\"\"");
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

pub fn export_project_json(
    doc: &ProjectDoc,
    project: &Project,
    timeline: &Timeline,
) -> EfResult<String> {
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
pub fn export_manifest(
    doc: &ProjectDoc,
    project: &Project,
    timeline: &Timeline,
) -> EfResult<String> {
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

fn esc_attr(s: &str) -> String {
    esc(s).replace('\'', "&apos;")
}

fn pr_pathurl(root: Option<&str>, raw: &str) -> String {
    let trimmed = raw.trim().trim_matches(['\'', '"']);
    if trimmed.is_empty() || trimmed == "NA" || trimmed == "None" || trimmed.starts_with("data:") {
        return String::new();
    }
    let resolved = if let Some(rest) = trimmed.strip_prefix("@/") {
        match root {
            Some(r) if !r.is_empty() => format!("{}/{}", r.trim_end_matches(['/', '\\']), rest),
            _ => rest.to_string(),
        }
    } else if let Some(rest) = trimmed.strip_prefix("@\\") {
        match root {
            Some(r) if !r.is_empty() => format!("{}/{}", r.trim_end_matches(['/', '\\']), rest),
            _ => rest.to_string(),
        }
    } else {
        let p = std::path::Path::new(trimmed);
        if p.is_absolute() {
            trimmed.to_string()
        } else {
            match root {
                Some(r) if !r.is_empty() => format!("{}/{}", r.trim_end_matches(['/', '\\']), trimmed),
                _ => trimmed.to_string(),
            }
        }
    };
    let mut norm = resolved.replace('\\', "/");
    while norm.contains("//") {
        norm = norm.replace("//", "/");
    }
    let bytes = norm.as_bytes();
    let url = if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        let drive = bytes[0] as char;
        format!("file://localhost/{}%3a{}", drive, &norm[2..])
    } else if norm.starts_with('/') {
        format!("file://localhost{}", norm)
    } else {
        format!("file://localhost/{}", norm)
    };
    esc_attr(&url)
}

fn pr_center_arg(
    pos_x: f64,
    pos_y: f64,
    obj_w: f64,
    obj_h: f64,
    scale: f64,
    screen_w: f64,
    screen_h: f64,
) -> (f64, f64) {
    let w = obj_w.max(1.0);
    let h = obj_h.max(1.0);
    let sc = if scale.abs() < 1e-4 { 1.0 } else { scale };
    let horiz = (pos_x + w / 2.0 - screen_w / 2.0) / w * sc;
    let vert = (pos_y + h / 2.0 - screen_h / 2.0) / h * sc;
    (horiz, vert)
}

fn media_label_color(project: &Project, name: &str, default_label: &str) -> String {
    project
        .media
        .iter()
        .find(|m| m.name == name)
        .and_then(|m| m.s("label_color"))
        .filter(|s| !s.is_empty())
        .unwrap_or(default_label)
        .to_string()
}

fn resolve_media_file(project: &Project, name: &str) -> String {
    let key = name.trim().trim_matches(['\'', '"']);
    if key.is_empty() || key == "NA" || key == "None" {
        return String::new();
    }
    if let Some(m) = project.media.iter().find(|m| m.name == key) {
        if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
            return fp.to_string();
        }
    }
    key.to_string()
}

#[allow(clippy::too_many_arguments)]
fn xml_video_clip(
    clip_id: &str,
    file_id: &str,
    name: &str,
    filepath_url: &str,
    fps: u64,
    start: u64,
    end: u64,
    w: u64,
    h: u64,
    horiz: f64,
    vert: f64,
    scale_pct: f64,
    alpha_pct: f64,
    label: &str,
    keyframes: &[(u64, f64, f64)],
) -> String {
    let dur = end.saturating_sub(start).max(1);
    let fname = filepath_url
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(name);
    let mut kf_xml = String::new();
    for (when, kh, kv) in keyframes {
        kf_xml.push_str(&format!(
            "\n\t\t\t\t\t\t\t\t\t\t<keyframe>\n\t\t\t\t\t\t\t\t\t\t\t<when>{}</when>\n\t\t\t\t\t\t\t\t\t\t\t<value><horiz>{:.5}</horiz><vert>{:.5}</vert></value>\n\t\t\t\t\t\t\t\t\t\t</keyframe>",
            when, kh, kv
        ));
    }
    let path_tag = if filepath_url.is_empty() {
        String::new()
    } else {
        format!("\n\t\t\t\t\t\t\t\t<pathurl>{}</pathurl>", filepath_url)
    };
    let opacity_filter = if (alpha_pct - 100.0).abs() > 0.1 {
        format!(
            "\n\t\t\t\t\t\t\t<filter>\n\t\t\t\t\t\t\t\t<effect>\n\t\t\t\t\t\t\t\t\t<name>Opacity</name>\n\t\t\t\t\t\t\t\t\t<effectid>opacity</effectid>\n\t\t\t\t\t\t\t\t\t<effectcategory>motion</effectcategory>\n\t\t\t\t\t\t\t\t\t<effecttype>motion</effecttype>\n\t\t\t\t\t\t\t\t\t<mediatype>video</mediatype>\n\t\t\t\t\t\t\t\t\t<pproBypass>false</pproBypass>\n\t\t\t\t\t\t\t\t\t<parameter authoringApp=\"PremierePro\">\n\t\t\t\t\t\t\t\t\t\t<parameterid>opacity</parameterid>\n\t\t\t\t\t\t\t\t\t\t<name>Opacity</name>\n\t\t\t\t\t\t\t\t\t\t<valuemin>0</valuemin>\n\t\t\t\t\t\t\t\t\t\t<valuemax>100</valuemax>\n\t\t\t\t\t\t\t\t\t\t<value>{:.2}</value>\n\t\t\t\t\t\t\t\t\t</parameter>\n\t\t\t\t\t\t\t\t</effect>\n\t\t\t\t\t\t\t</filter>",
            alpha_pct.clamp(0.0, 100.0)
        )
    } else {
        String::new()
    };
    format!(
        "\t\t\t\t\t\t<clipitem id=\"{clip_id}\" frameBlend=\"FALSE\">\n\
\t\t\t\t\t\t\t<name>{clip_name}</name>\n\
\t\t\t\t\t\t\t<duration>1080000</duration>\n\
\t\t\t\t\t\t\t<enabled>TRUE</enabled>\n\
\t\t\t\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t\t\t\t<start>{start}</start>\n\
\t\t\t\t\t\t\t<end>{end}</end>\n\
\t\t\t\t\t\t\t<in>90000</in>\n\
\t\t\t\t\t\t\t<out>{out}</out>\n\
\t\t\t\t\t\t\t<pixelaspectratio>square</pixelaspectratio>\n\
\t\t\t\t\t\t\t<anamorphic>FALSE</anamorphic>\n\
\t\t\t\t\t\t\t<file id=\"{file_id}\">\n\
\t\t\t\t\t\t\t\t<name>{fname}</name>{path_tag}\n\
\t\t\t\t\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t\t\t\t\t<media><video><duration>18000</duration><samplecharacteristics><rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate><width>{w}</width><height>{h}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></video></media>\n\
\t\t\t\t\t\t\t</file>\n\
\t\t\t\t\t\t\t<filter>\n\
\t\t\t\t\t\t\t\t<effect>\n\
\t\t\t\t\t\t\t\t\t<name>Basic Motion</name>\n\
\t\t\t\t\t\t\t\t\t<effectid>basic</effectid>\n\
\t\t\t\t\t\t\t\t\t<effectcategory>motion</effectcategory>\n\
\t\t\t\t\t\t\t\t\t<effecttype>motion</effecttype>\n\
\t\t\t\t\t\t\t\t\t<mediatype>video</mediatype>\n\
\t\t\t\t\t\t\t\t\t<pproBypass>false</pproBypass>\n\
\t\t\t\t\t\t\t\t\t<parameter authoringApp=\"PremierePro\">\n\
\t\t\t\t\t\t\t\t\t\t<parameterid>center</parameterid>\n\
\t\t\t\t\t\t\t\t\t\t<name>Center</name>\n\
\t\t\t\t\t\t\t\t\t\t<value><horiz>{horiz:.5}</horiz><vert>{vert:.5}</vert></value>{kf_xml}\n\
\t\t\t\t\t\t\t\t\t</parameter>\n\
\t\t\t\t\t\t\t\t\t<parameter authoringApp=\"PremierePro\">\n\
\t\t\t\t\t\t\t\t\t\t<parameterid>scale</parameterid>\n\
\t\t\t\t\t\t\t\t\t\t<name>Scale</name>\n\
\t\t\t\t\t\t\t\t\t\t<valuemin>0</valuemin>\n\
\t\t\t\t\t\t\t\t\t\t<valuemax>1000</valuemax>\n\
\t\t\t\t\t\t\t\t\t\t<value>{scale_pct:.2}</value>\n\
\t\t\t\t\t\t\t\t\t</parameter>\n\
\t\t\t\t\t\t\t\t</effect>\n\
\t\t\t\t\t\t\t</filter>{opacity_filter}\n\
\t\t\t\t\t\t\t<labels><label2>{label}</label2></labels>\n\
\t\t\t\t\t\t</clipitem>",
        clip_id = esc_attr(clip_id),
        clip_name = esc(name),
        fps = fps,
        start = start,
        end = end,
        out = 90000 + dur,
        file_id = esc_attr(file_id),
        fname = esc(fname),
        path_tag = path_tag,
        w = w.max(1),
        h = h.max(1),
        horiz = horiz,
        vert = vert,
        kf_xml = kf_xml,
        scale_pct = scale_pct.clamp(0.0, 1000.0),
        opacity_filter = opacity_filter,
        label = esc(label),
    )
}

#[allow(clippy::too_many_arguments)]
fn xml_audio_clip(
    clip_id: &str,
    file_id: &str,
    name: &str,
    filepath_url: &str,
    fps: u64,
    start: u64,
    end: u64,
    label: &str,
) -> String {
    let dur = end.saturating_sub(start).max(1);
    let fname = filepath_url
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(name);
    let path_tag = if filepath_url.is_empty() {
        String::new()
    } else {
        format!("\n\t\t\t\t\t\t\t\t<pathurl>{}</pathurl>", filepath_url)
    };
    format!(
        "\t\t\t\t\t\t<clipitem id=\"{clip_id}\" premiereChannelType=\"Stereo\">\n\
\t\t\t\t\t\t\t<name>{clip_name}</name>\n\
\t\t\t\t\t\t\t<enabled>TRUE</enabled>\n\
\t\t\t\t\t\t\t<duration>{dur}</duration>\n\
\t\t\t\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t\t\t\t<start>{start}</start>\n\
\t\t\t\t\t\t\t<end>{end}</end>\n\
\t\t\t\t\t\t\t<in>0</in>\n\
\t\t\t\t\t\t\t<out>{dur}</out>\n\
\t\t\t\t\t\t\t<file id=\"{file_id}\">\n\
\t\t\t\t\t\t\t\t<name>{fname}</name>{path_tag}\n\
\t\t\t\t\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t\t\t\t\t<media><audio><duration>{dur}</duration><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio></media>\n\
\t\t\t\t\t\t\t</file>\n\
\t\t\t\t\t\t\t<labels><label2>{label}</label2></labels>\n\
\t\t\t\t\t\t</clipitem>",
        clip_id = esc_attr(clip_id),
        clip_name = esc(name),
        dur = dur,
        fps = fps,
        start = start,
        end = end,
        file_id = esc_attr(file_id),
        fname = esc(fname),
        path_tag = path_tag,
        label = esc(label),
    )
}

fn wrap_video_track(targeted: bool, clips: &[String]) -> String {
    format!(
        "\t\t\t\t\t<track TL.SQTrackShy=\"0\" TL.SQTrackExpandedHeight=\"25\" TL.SQTrackExpanded=\"0\" MZ.TrackTargeted=\"{}\">\n{}\n\t\t\t\t\t\t<enabled>TRUE</enabled>\n\t\t\t\t\t\t<locked>FALSE</locked>\n\t\t\t\t\t</track>",
        if targeted { "True" } else { "False" },
        clips.join("\n")
    )
}

fn wrap_audio_track(clips: &[String]) -> String {
    format!(
        "\t\t\t\t\t<track TL.SQTrackAudioKeyframeStyle=\"0\" TL.SQTrackAudioDisplayStyle=\"0\" TL.SQTrackShy=\"0\" TL.SQTrackCollapsedHeight=\"25\" TL.SQTrackExpanded=\"0\" MZ.TrackTargeted=\"1\" PannerCurrentValue=\"0.5\" PannerIsInverted=\"true\" PannerKeyframes=\"\" PannerStartKeyframe=\"-91445760000000000,0.5,0,0,0,0,0,0\" PannerName=\"Balance\" currentExplodedTrackIndex=\"0\" totalExplodedTrackCount=\"2\" premiereTrackType=\"Stereo\">\n{}\n\t\t\t\t\t\t<enabled>TRUE</enabled>\n\t\t\t\t\t\t<locked>FALSE</locked>\n\t\t\t\t\t\t<outputchannelindex>1</outputchannelindex>\n\t\t\t\t\t</track>",
        clips.join("\n")
    )
}

fn sprite_keyframes(
    sp: &SpriteState,
    clip_start: u64,
    clip_end: u64,
    obj_w: f64,
    obj_h: f64,
    sw: f64,
    sh: f64,
) -> Vec<(u64, f64, f64)> {
    let Some(track) = &sp.curve_path else {
        return Vec::new();
    };
    if track.points.len() <= 1 {
        return Vec::new();
    }
    let span = clip_end.saturating_sub(clip_start).max(1);
    let step = (track.points.len() / 8).max(1);
    let mut out = Vec::new();
    for (idx, (px, py)) in track.points.iter().enumerate() {
        if idx % step != 0 && idx + 1 != track.points.len() {
            continue;
        }
        let f = track.start_frame + idx as u64;
        if f < clip_start || f > clip_end {
            continue;
        }
        let tl_x = if sp.anchor == "bottom" {
            *px as f64 - obj_w / 2.0
        } else {
            *px as f64
        };
        let tl_y = if sp.anchor == "bottom" {
            *py as f64 - obj_h
        } else {
            *py as f64
        };
        let (h, v) = pr_center_arg(tl_x, tl_y, obj_w, obj_h, sp.scale, sw, sh);
        out.push((90000 + (f - clip_start).min(span), h, v));
    }
    out
}

/// Premiere Pro / FCP7 多轨 `xmeml version="4"` 导出（对齐回声工坊 `trpg_generator_xml`）。
///
/// 导出结构：
/// - 视频轨：BG（背景）→ Am1..AmN / AmS（立绘+曲线关键帧）→ Bb / Bb_text / BbS / BbS_text（气泡底图与 Targeted 文字轨）；
/// - 音频轨：BGM / SE / Voice（Stereo 48kHz）；
/// - `force_split_clip` 为真时在每个剧本小节断点处切分背景/常驻剪辑，为假时合并连续相同条目。
pub fn export_premiere_xml_with_options(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
) -> String {
    let fps = u64::from(timeline.fps.max(1));
    let canvas_w = u64::from(timeline.width.max(1));
    let canvas_h = u64::from(timeline.height.max(1));
    let sw = canvas_w as f64;
    let sh = canvas_h as f64;
    let real_segs: Vec<&Segment> = timeline.segments.iter().filter(|s| s.frames > 0).collect();

    let mut file_ids: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    let mut next_file_id = 1usize;
    let mut file_id_for = |key: &str| -> String {
        if let Some(id) = file_ids.get(key) {
            return id.clone();
        }
        let id = format!("file_{}", next_file_id);
        next_file_id += 1;
        file_ids.insert(key.to_string(), id.clone());
        id
    };
    let mut clip_counter = 1usize;
    let mut next_clip_id = |prefix: &str| -> String {
        let id = format!("{}_{}", prefix, clip_counter);
        clip_counter += 1;
        id
    };

    let mut video_tracks: Vec<String> = Vec::new();
    let mut audio_tracks: Vec<String> = Vec::new();

    // 1. 背景轨 BG
    let mut bg_runs: Vec<(String, String, u64, u64)> = Vec::new();
    for seg in &real_segs {
        let Some(bg_state) = &seg.scene.background else {
            continue;
        };
        let bg = bg_state.name.clone();
        let bg_key = bg_state.key.clone();
        if bg.is_empty() || bg == "black" || bg == "NA" {
            continue;
        }
        if !force_split_clip {
            if let Some(last) = bg_runs.last_mut() {
                if last.0 == bg && last.1 == bg_key && last.3 == seg.start {
                    last.3 = seg.end;
                    continue;
                }
            }
        }
        bg_runs.push((bg, bg_key, seg.start, seg.end));
    }
    let mut bg_clips = Vec::new();
    for (bg, bg_key, start, end) in bg_runs {
        let raw_file = if !bg_key.is_empty() {
            resolve_media_file(project, &bg_key)
        } else {
            resolve_media_file(project, &bg)
        };
        let url = pr_pathurl(root, &raw_file);
        let fid = file_id_for(&format!("bg:{}:{}", bg, url));
        let cid = next_clip_id("BG_clip");
        let (h, v) = pr_center_arg(0.0, 0.0, sw, sh, 1.0, sw, sh);
        let label = media_label_color(project, &bg, "Forest");
        bg_clips.push(xml_video_clip(
            &cid, &fid, &bg, &url, fps, start, end, canvas_w, canvas_h, h, v,
            100.0, 100.0, &label, &[],
        ));
    }
    if !bg_clips.is_empty() {
        video_tracks.push(wrap_video_track(false, &bg_clips));
    }

    // 2. 角色立绘轨（动态槽位 Am1..N + 常驻 AmS）
    let max_dyn_sprites = real_segs
        .iter()
        .map(|s| s.scene.sprites.iter().filter(|sp| !sp.persistent).count())
        .max()
        .unwrap_or(0);
    for slot in 0..max_dyn_sprites {
        let mut runs: Vec<(SpriteState, u64, u64)> = Vec::new();
        for seg in &real_segs {
            let Some(sp) = seg.scene.sprites.iter().filter(|s| !s.persistent).nth(slot) else {
                continue;
            };
            if !force_split_clip {
                if let Some((prev, _, prev_end)) = runs.last_mut() {
                    if *prev_end == seg.start
                        && prev.name == sp.name
                        && prev.portrait == sp.portrait
                        && prev.curve_path.is_none()
                        && sp.curve_path.is_none()
                        && (prev.x - sp.x).abs() < 0.5
                        && (prev.y - sp.y).abs() < 0.5
                    {
                        *prev_end = seg.end;
                        continue;
                    }
                }
            }
            runs.push((sp.clone(), seg.start, seg.end));
        }
        let mut clips = Vec::new();
        for (sp, start, end) in runs {
            let raw_file = if !sp.portrait.is_empty() {
                resolve_media_file(project, &sp.portrait)
            } else {
                resolve_media_file(project, &sp.name)
            };
            let url = pr_pathurl(root, &raw_file);
            let fid = file_id_for(&format!("am:{}:{}", sp.portrait, url));
            let cid = next_clip_id("AM_clip");
            let obj_w = (sw * 0.45 * sp.scale.max(0.2)).round();
            let obj_h = (sh * 0.85 * sp.scale.max(0.2)).round();
            let tl_x = if sp.anchor == "bottom" {
                sp.x - obj_w / 2.0
            } else {
                sp.x
            };
            let tl_y = if sp.anchor == "bottom" {
                sp.y - obj_h
            } else {
                sp.y
            };
            let (h, v) = pr_center_arg(tl_x, tl_y, obj_w, obj_h, sp.scale, sw, sh);
            let kfs = sprite_keyframes(&sp, start, end, obj_w, obj_h, sw, sh);
            let label = media_label_color(project, &sp.name, "Lavender");
            let clip_name = if sp.expression.is_empty() || sp.expression == "default" {
                sp.name.clone()
            } else {
                format!("{}.{}", sp.name, sp.expression)
            };
            clips.push(xml_video_clip(
                &cid,
                &fid,
                &clip_name,
                &url,
                fps,
                start,
                end,
                obj_w.max(1.0) as u64,
                obj_h.max(1.0) as u64,
                h,
                v,
                sp.scale * 100.0,
                sp.alpha,
                &label,
                &kfs,
            ));
        }
        if !clips.is_empty() {
            video_tracks.push(wrap_video_track(false, &clips));
        }
    }

    // 常驻立绘 AmS
    let mut ams_clips = Vec::new();
    let mut ams_runs: Vec<(SpriteState, u64, u64)> = Vec::new();
    for seg in &real_segs {
        for sp in seg.scene.sprites.iter().filter(|s| s.persistent) {
            if !force_split_clip {
                if let Some((prev, _, prev_end)) = ams_runs.last_mut() {
                    if *prev_end == seg.start && prev.name == sp.name && prev.portrait == sp.portrait
                    {
                        *prev_end = seg.end;
                        continue;
                    }
                }
            }
            ams_runs.push((sp.clone(), seg.start, seg.end));
        }
    }
    for (sp, start, end) in ams_runs {
        let url = pr_pathurl(root, &resolve_media_file(project, &sp.portrait));
        let fid = file_id_for(&format!("ams:{}:{}", sp.name, url));
        let cid = next_clip_id("AMS_clip");
        let obj_w = (sw * 0.45 * sp.scale.max(0.2)).round();
        let obj_h = (sh * 0.85 * sp.scale.max(0.2)).round();
        let (h, v) = pr_center_arg(sp.x, sp.y, obj_w, obj_h, sp.scale, sw, sh);
        let kfs = sprite_keyframes(&sp, start, end, obj_w, obj_h, sw, sh);
        let label = media_label_color(project, &sp.name, "Mango");
        ams_clips.push(xml_video_clip(
            &cid,
            &fid,
            &sp.name,
            &url,
            fps,
            start,
            end,
            obj_w.max(1.0) as u64,
            obj_h.max(1.0) as u64,
            h,
            v,
            sp.scale * 100.0,
            sp.alpha,
            &label,
            &kfs,
        ));
    }
    if !ams_clips.is_empty() {
        video_tracks.push(wrap_video_track(false, &ams_clips));
    }

    // 3. 气泡底图轨 Bb 与目标文字轨 Bb_text (按回声工坊拆分成两轨)
    for is_persistent in [false, true] {
        let mut bb_runs: Vec<(BubbleState, u64, u64)> = Vec::new();
        for seg in &real_segs {
            for b in seg
                .scene
                .bubbles
                .iter()
                .filter(|b| b.persistent == is_persistent)
            {
                if !force_split_clip {
                    if let Some((prev, _, prev_end)) = bb_runs.last_mut() {
                        if *prev_end == seg.start
                            && prev.media == b.media
                            && prev.header == b.header
                            && prev.text == b.text
                        {
                            *prev_end = seg.end;
                            continue;
                        }
                    }
                }
                bb_runs.push((b.clone(), seg.start, seg.end));
            }
        }
        let mut bb_bg_clips = Vec::new();
        let mut bb_tx_clips = Vec::new();
        for (b, start, end) in bb_runs {
            let bw = if b.w > 0.0 { b.w } else { sw * 0.72 };
            let bh = if b.h > 0.0 { b.h } else { sh * 0.24 };
            let (bhz, bvt) = pr_center_arg(b.x, b.y, bw, bh, b.image_scale.max(1.0), sw, sh);
            if !b.image.is_empty() {
                let bb_url = pr_pathurl(root, &b.image);
                let fid = file_id_for(&format!("bb:{}:{}", b.media, bb_url));
                let cid = next_clip_id(if is_persistent { "BbS" } else { "Bb" });
                let label = media_label_color(project, &b.media, "Caribbean");
                bb_bg_clips.push(xml_video_clip(
                    &cid,
                    &fid,
                    &b.media,
                    &bb_url,
                    fps,
                    start,
                    end,
                    bw as u64,
                    bh as u64,
                    bhz,
                    bvt,
                    b.image_scale.max(1.0) * 100.0,
                    b.alpha,
                    &label,
                    &[],
                ));
            }
            let plain = crate::richtext::plain_text(&b.text);
            let tx_name = if b.header.is_empty() {
                plain.clone()
            } else {
                format!("[{}] {}", b.header, plain)
            };
            let tx_fid = file_id_for(&format!("tx:{}:{}:{}", b.media, b.header, plain));
            let tx_cid = next_clip_id(if is_persistent { "BbS_tx" } else { "Bb_tx" });
            let (thz, tvt) = pr_center_arg(
                b.x + b.text_x,
                b.y + b.text_y,
                bw,
                bh,
                1.0,
                sw,
                sh,
            );
            let label = media_label_color(project, &b.media, "Iris");
            bb_tx_clips.push(xml_video_clip(
                &tx_cid,
                &tx_fid,
                &tx_name,
                "",
                fps,
                start,
                end,
                bw as u64,
                bh as u64,
                thz,
                tvt,
                100.0,
                b.alpha,
                &label,
                &[],
            ));
        }
        if !bb_bg_clips.is_empty() {
            video_tracks.push(wrap_video_track(false, &bb_bg_clips));
        }
        if !bb_tx_clips.is_empty() {
            video_tracks.push(wrap_video_track(true, &bb_tx_clips));
        }
    }

    if video_tracks.is_empty() {
        let mut fallback = Vec::new();
        for (i, seg) in real_segs.iter().enumerate() {
            let cid = format!("clip{}", i);
            let fid = format!("file_seg_{}", i);
            fallback.push(xml_video_clip(
                &cid,
                &fid,
                &seg.label,
                "",
                fps,
                seg.start,
                seg.end,
                canvas_w,
                canvas_h,
                0.0,
                0.0,
                100.0,
                100.0,
                "Forest",
                &[],
            ));
        }
        video_tracks.push(wrap_video_track(false, &fallback));
    }

    // 4. 音频轨：BGM / SE / Voice
    let mut bgm_runs: Vec<(String, u64, u64)> = Vec::new();
    for seg in &real_segs {
        let Some(bgm) = seg.scene.music.clone() else {
            continue;
        };
        if bgm.is_empty() || bgm == "stop" || bgm == "NA" {
            continue;
        }
        if let Some(last) = bgm_runs.last_mut() {
            if last.0 == bgm && last.2 == seg.start {
                last.2 = seg.end;
                continue;
            }
        }
        bgm_runs.push((bgm, seg.start, seg.end));
    }
    let bgm_clips: Vec<String> = bgm_runs
        .into_iter()
        .map(|(bgm, start, end)| {
            let url = pr_pathurl(root, &resolve_media_file(project, &bgm));
            let fid = file_id_for(&format!("bgm:{}:{}", bgm, url));
            let cid = next_clip_id("BGM_clip");
            xml_audio_clip(&cid, &fid, &bgm, &url, fps, start, end, "Green")
        })
        .collect();
    if !bgm_clips.is_empty() {
        audio_tracks.push(wrap_audio_track(&bgm_clips));
    }

    let mut se_clips = Vec::new();
    let mut voice_clips = Vec::new();
    let mut seen_audio: std::collections::BTreeSet<(u64, String)> = std::collections::BTreeSet::new();
    for seg in &real_segs {
        if let Some(d) = &seg.dialogue {
            for snd in &d.sound {
                let key = (seg.stmt_start, snd.clone());
                if !seen_audio.insert(key) {
                    continue;
                }
                let raw = resolve_media_file(project, snd);
                let url = pr_pathurl(root, &raw);
                let is_voice = raw.contains("voice")
                    || raw.to_ascii_lowercase().ends_with(".wav")
                    || snd.starts_with('@')
                    || d.speakers.first().is_some_and(|_| snd.contains(&d.speakers[0].name));
                let end = seg.stmt_end.max(seg.end);
                if is_voice {
                    let fid = file_id_for(&format!("voice:{}:{}", snd, url));
                    let cid = next_clip_id("Voice_clip");
                    voice_clips.push(xml_audio_clip(
                        &cid,
                        &fid,
                        snd,
                        &url,
                        fps,
                        seg.stmt_start,
                        end,
                        "Violet",
                    ));
                } else {
                    let fid = file_id_for(&format!("se:{}:{}", snd, url));
                    let cid = next_clip_id("SE_clip");
                    se_clips.push(xml_audio_clip(
                        &cid,
                        &fid,
                        snd,
                        &url,
                        fps,
                        seg.stmt_start,
                        end,
                        "Yellow",
                    ));
                }
            }
        }
        for sfx in &seg.scene.sfx {
            let key = (seg.start, sfx.clone());
            if !seen_audio.insert(key) {
                continue;
            }
            let url = pr_pathurl(root, &resolve_media_file(project, sfx));
            let fid = file_id_for(&format!("se:{}:{}", sfx, url));
            let cid = next_clip_id("SE_clip");
            se_clips.push(xml_audio_clip(
                &cid, &fid, sfx, &url, fps, seg.start, seg.end, "Yellow",
            ));
        }
    }
    audio_tracks.push(wrap_audio_track(&se_clips));
    audio_tracks.push(wrap_audio_track(&voice_clips));

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE xmeml>\n\
<xmeml version=\"4\">\n\
\t<project>\n\
\t\t<name>trpg_generator_xml</name>\n\
\t\t<children>\n\
\t\t\t<sequence id=\"sequence0\">\n\
\t\t\t\t<duration>{dur}</duration>\n\
\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t<name>{seq}</name>\n\
\t\t\t\t<media>\n\
\t\t\t\t\t<video>\n\
\t\t\t\t\t\t<format><samplecharacteristics><rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate><width>{w}</width><height>{h}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance><colordepth>24</colordepth></samplecharacteristics></format>\n\
{vtracks}\n\
\t\t\t\t\t</video>\n\
\t\t\t\t\t<audio>\n\
\t\t\t\t\t\t<format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>\n\
{atracks}\n\
\t\t\t\t\t</audio>\n\
\t\t\t\t</media>\n\
\t\t\t</sequence>\n\
\t\t</children>\n\
\t</project>\n\
</xmeml>\n",
        dur = timeline.total_frames,
        fps = fps,
        seq = esc(&project.meta.name),
        w = timeline.width,
        h = timeline.height,
        vtracks = video_tracks.join("\n"),
        atracks = audio_tracks.join("\n"),
    )
}

/// Premiere/FCP7 导入用 XML（默认非强制切分）。
pub fn export_premiere_xml(project: &Project, timeline: &Timeline) -> String {
    export_premiere_xml_with_options(project, timeline, project.source.root.as_deref(), false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::Diagnostics;
    use std::collections::BTreeMap;

    fn project_of(rgl: &str) -> Project {
        Project {
            meta: ProjectMeta::default(),
            config: Config::default(),
            media: vec![],
            characters: CharacterTable::default(),
            script: crate::syntax::parse_rgl(rgl).unwrap(),
            source: ProjectSource::default(),
            overrides: Overrides::default(),
            portraits: BTreeMap::new(),
        }
    }

    #[test]
    fn echo_export_comments_every_line_echo_does_not_know() {
        let src = "[KP]:你好\n<camera>:push,amount=1.2,dur=30\n<particle>:sakura,dur=0\n@say KP: 你好\n<wait>:10\n这行谁都不认";
        let p = project_of(src);
        let out = export_echo_safe_rgl(&p);
        let lines: Vec<&str> = out.lines().collect();
        assert!(lines[0].starts_with("# 由摸工坊导出"));
        assert_eq!(lines[1], "[KP]:你好", "回声工坊认得的行原样保留");
        assert_eq!(lines[2], "# [摸工坊扩展] <camera>:push,amount=1.2,dur=30");
        assert_eq!(lines[3], "# [摸工坊扩展] <particle>:sakura,dur=0");
        // 语法糖展开成回声工坊认得的标准写法，不再丢功能
        assert_eq!(lines[4], "[KP]:你好", "语法糖展开成回声工坊认得的标准写法");
        assert_eq!(lines[5], "<wait>:10");
        assert_eq!(lines[6], "# [摸工坊扩展] 这行谁都不认");
        // 导出的每一行回声工坊都认得（不再是 Exception）
        let (stmts, _) = crate::syntax::parse_rgl_with_diags(&out);
        assert!(stmts.iter().all(echo_ok), "导出里还有回声工坊不认的行");
    }

    #[test]
    fn editor_text_survives_multiple_round_trips() {
        let src = "#s 秋\n[KP]:出发\n  <video>:bg,@video/file.mp4\n# [摸工坊扩展] 作者的话\n# 由摸工坊导出（备注）\n<at>:0,track=2\n\n";
        for echo in [true, false] {
            let exported = export_script_text(src, echo);
            let (back, count) = restore_rgl(&exported);
            assert_eq!(back, src);
            assert_eq!(count, if echo { 2 } else { 0 });
            assert_eq!(restore_rgl(&export_script_text(&back, echo)).0, src);
        }
    }

    #[test]
    fn template_and_mixed_windows_line_endings_round_trip() {
        let src = "#s 冬夜\r\n<compose>:对碰|150|{\"版本\":1,\"图层\":[]}\r\n[KP]:落幕\n# [摸工坊原注] 测试\r\n#e\r\n";
        for echo in [true, false] {
            let out = export_script_text(src, echo);
            assert_eq!(out.contains("# [摸工坊扩展] <compose>"), echo);
            assert_eq!(restore_rgl(&out).0, src);
        }
    }

    #[test]
    fn restore_brings_the_original_lines_back() {
        let marked = "# 由摸工坊导出（回声工坊兼容：……）\n[KP]:你好\n# [摸工坊扩展] <camera>:push,amount=1.2,dur=30\n# 普通注释\n  # [摸工坊扩展]<fx>:rain\r\n";
        let (back, n) = restore_rgl(marked);
        assert_eq!(n, 2);
        assert_eq!(
            back,
            "[KP]:你好\n<camera>:push,amount=1.2,dur=30\n# 普通注释\n<fx>:rain\n"
        );
        // 没有标记的文本进出不变
        let plain = "[KP]:一\n# 注释\n<wait>:5\n";
        assert_eq!(restore_rgl(plain), (plain.to_string(), 0));
    }

    #[test]
    fn echo_export_round_trips_losslessly() {
        let src = "#s 第一章\n[KP]:第一句\n<camera>:push,amount=1.2,dur=30\n<at>:10\n<fx>:shockwave,dur=12\n<particle>:sakura,dur=0\n<curtain>:closeopen,mode=eye\n<transition>:iris,frames=30\n<video>:bg,@/video/op.mp4\n<perf>:start,name=雨夜\n[柳在宽]:一起走\n<perf>:end\n[KP]:第二句\n";
        let p = project_of(src);
        let (back, n) = restore_rgl(&export_echo_safe_rgl(&p));
        assert_eq!(n, 9);
        assert_eq!(back, src, "回声工坊剧本重新导入后应与原剧本一字不差");
        // 「兼容模式」的 rgl 导出就是回声工坊剧本
        assert_eq!(export_rgl(&p, true), export_echo_safe_rgl(&p));
        // 普通剧本导出保留全部扩展指令，不加注释
        let native = export_rgl(&p, false);
        assert!(native.contains("<particle>:sakura,dur=0"));
        assert!(!native.contains("[摸工坊扩展]"));
    }

    #[test]
    fn srt_lists_each_line_once_even_when_effects_overlap_it() {
        let p = project_of("[KP]:第一句\n<at>:10\n<fx>:shockwave,dur=20\n[KP]:第二句\n");
        let mut d = Diagnostics::default();
        let tl = crate::timeline::compile(&p, &mut d);
        let srt = export_srt(&tl);
        assert_eq!(
            srt.matches("-->").count(),
            2,
            "两句台词只出两条字幕：\n{}",
            srt
        );
        assert_eq!(export_transcript_csv(&tl).lines().count(), 3);
        let first = tl
            .segments
            .iter()
            .find(|seg| seg.dialogue.is_some())
            .unwrap();
        assert!(srt.contains(&format!("--> {}\n第一句", stamp(first.stmt_end, tl.fps))));
    }

    #[test]
    fn premiere_xml_multi_track_and_force_split() {
        let mut p = project_of("#s 第一章\n<background>:BG_Street\n[KP]:第一句{'@/voice/v1.wav';*20}\n[KP]:第二句\n");
        p.source.root = Some("C:\\Workshop\\Proj".into());
        p.media = crate::media::parse_media_def(
            "BG_Street = Background(filepath='@/bg/street.png',pos=(0,0))\n\
             CurvePath = BezierCurve(pos=(100,200),anchor=[(700,400)],control_left=[(50,-40)],control_right=[(-50,-40)],frame_point=[10],speed_formula='linear')\n\
             SprA = Sprite(filepath='@/sp/a.png',pos=CurvePath)\n\
             BbMain = DynamicBubble(filepath='@/bb/dyn.png',pos=(100,800),mt_pos=(50,50),mt_end=(250,150),fill_mode='collage',fit_axis='vertical')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tSprA\tBbMain\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = crate::timeline::compile(&p, &mut d);
        let merged = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);
        assert!(merged.contains("<xmeml version=\"4\">"));
        assert!(merged.contains("<name>trpg_generator_xml</name>"));
        assert!(merged.contains("file://localhost/C%3a/Workshop/Proj/bg/street.png"));
        assert!(merged.contains("MZ.TrackTargeted=\"True\""));
        assert!(merged.contains("<effectid>basic</effectid>"));
        assert!(merged.contains("<keyframe>"));
        assert!(merged.contains("Voice_clip"));

        let split = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), true);
        assert!(split.matches("BG_clip_").count() >= merged.matches("BG_clip_").count());
        assert!(split.matches("Bb_").count() > 2);
    }
}
