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
    if crate::syntax::sound_header(&s.raw).is_some() {
        return if compat { format!("{ECHO_MARK}{}", s.raw) } else { s.raw.clone() };
    }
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
            let raw = s.raw.trim_end();
            if raw.starts_with('<') {
                if compat {
                    format!("{ECHO_MARK}{raw}")
                } else {
                    raw.to_string()
                }
            } else if compat {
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

// 只在确有行级设置时写入独立注释。校验值用来发现行号漂移，不用于安全认证。
const LINE_META: &str = "# [摸工坊行演出 v1] ";
fn source_stamp(text: &str) -> String {
    let hash = text
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .bytes()
        .fold(14695981039346656037u64, |h, b| {
            (h ^ u64::from(b)).wrapping_mul(1099511628211)
        });
    format!("{hash:016x}")
}

pub fn export_doc_script(doc: &ProjectDoc, echo: bool) -> String {
    let text = export_script_text(&doc.rgl, echo);
    let ov = &doc.overrides;
    if ov.lines.is_empty() && ov.line_conflicts.is_empty() && ov.markers.is_empty() {
        return text;
    }
    let meta = serde_json::json!({"source":source_stamp(&doc.rgl),"lines":ov.lines,"lineConflicts":ov.line_conflicts,"markers":ov.markers});
    format!("{LINE_META}{meta}\n{text}")
}

pub fn restore_doc_script(text: &str) -> Result<(String, usize, Option<Overrides>), String> {
    let src = text.trim_start_matches('\u{feff}');
    if !src.starts_with("# [摸工坊行演出 v") {
        let (script, n) = restore_rgl(text);
        return Ok((script, n, None));
    }
    let err = "剧本行演出信息损坏、版本不支持或正文已变动。未应用修改。请用原稿重新导入，或备份后移除首行演出信息再导入纯正文。";
    let (meta, body) = src.split_once('\n').ok_or(err)?;
    let data: serde_json::Value =
        serde_json::from_str(meta.strip_prefix(LINE_META).ok_or(err)?).map_err(|_| err)?;
    if !body.starts_with(EXPORT_HEADER)
        || !data["lines"].is_object()
        || !data["lineConflicts"].is_array()
    {
        return Err(err.into());
    }
    let (mut script, n) = restore_rgl(body);
    // 命令行标准输出可能补一个换行。只有去掉它后校验完全一致才接受。
    if data["source"] != source_stamp(&script) && script.ends_with('\n') {
        script.pop();
    }
    if data["source"] != source_stamp(&script) {
        return Err(err.into());
    }
    let markers: Vec<TimelineMarker> = data
        .get("markers")
        .cloned()
        .filter(|v| !v.is_null())
        .map(serde_json::from_value)
        .transpose()
        .map_err(|_| err)?
        .unwrap_or_default();
    let ov: Overrides = serde_json::from_value(
        serde_json::json!({"lines":data["lines"],"lineConflicts":data["lineConflicts"],"markers":markers}),
    )
    .map_err(|_| err)?;
    let count = script.split('\n').count();
    let mut ids = std::collections::BTreeSet::new();
    for (line, value) in &ov.lines {
        let i = line.parse::<usize>().map_err(|_| err)?;
        if i == 0
            || i > count
            || i.to_string() != *line
            || value
                .id
                .as_ref()
                .is_some_and(|id| id.is_empty() || !ids.insert(id))
        {
            return Err(err.into());
        }
    }
    Ok((script, n, Some(ov)))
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
        if echo_ok(s) && crate::syntax::sound_header(&s.raw).is_none() {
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

fn percent_encode_path(norm: &str) -> String {
    let mut out = String::with_capacity(norm.len());
    for &b in norm.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn percent_decode_utf8(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Some(v) = std::str::from_utf8(&bytes[i + 1..i + 3])
                .ok()
                .and_then(|h| u8::from_str_radix(h, 16).ok())
            {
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

fn xml_unescape_basic(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn xml_file_display_name(filepath_url: &str, fallback: &str) -> String {
    filepath_url
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .map(|s| percent_decode_utf8(&xml_unescape_basic(s)))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.to_string())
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
                Some(r) if !r.is_empty() => {
                    format!("{}/{}", r.trim_end_matches(['/', '\\']), trimmed)
                }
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
        format!(
            "file://localhost/{}%3a{}",
            drive,
            percent_encode_path(&norm[2..])
        )
    } else if norm.starts_with('/') {
        format!("file://localhost{}", percent_encode_path(&norm))
    } else {
        format!("file://localhost/{}", percent_encode_path(&norm))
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
    let key = name.trim().trim_matches(['\'', '"']);
    project
        .media
        .iter()
        .find(|m| m.name == key || m.name == name)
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

fn media_lookup<'a>(project: &'a Project, name: &str) -> Option<&'a MediaObject> {
    let key = name
        .trim()
        .trim_matches(['\'', '"'])
        .trim_start_matches('$');
    if key.is_empty() {
        return None;
    }
    project
        .media
        .iter()
        .find(|m| m.name == key || m.name == name.trim())
}

fn media_lookup_for_path<'a>(project: &'a Project, raw: &str) -> Option<&'a MediaObject> {
    let key = raw.trim().trim_matches(['\'', '"']);
    if key.is_empty() {
        return None;
    }
    project.media.iter().find(|m| {
        m.s("filepath").is_some_and(|p| p.trim() == key)
            || m.s("image").is_some_and(|p| p.trim() == key)
    })
}

fn media_arg_dims(m: &MediaObject) -> Option<(f64, f64)> {
    fn valid(width: f64, height: f64) -> Option<(f64, f64)> {
        (width.is_finite()
            && height.is_finite()
            && width > 0.0
            && height > 0.0)
            .then_some((width, height))
    }
    fn pair(m: &MediaObject, w: &str, h: &str) -> Option<(f64, f64)> {
        valid(m.f(w)?, m.f(h)?)
    }
    pair(m, "pixel_width", "pixel_height")
        .or_else(|| pair(m, "image_width", "image_height"))
        .or_else(|| pair(m, "width", "height"))
        .or_else(|| pair(m, "w", "h"))
        .or_else(|| m.pair("size").and_then(|(w, h)| valid(w, h)))
}

fn media_bool(m: &MediaObject, key: &str, fallback: bool) -> bool {
    match m.args.get(key) {
        Some(serde_json::Value::Bool(b)) => *b,
        Some(serde_json::Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" | "on" => true,
            "false" | "0" | "no" | "off" => false,
            _ => fallback,
        },
        Some(serde_json::Value::Number(n)) => n.as_f64().map(|v| v != 0.0).unwrap_or(fallback),
        _ => fallback,
    }
}

fn pr_raw_path(root: Option<&str>, raw: &str) -> Option<std::path::PathBuf> {
    let trimmed = raw.trim().trim_matches(['\'', '"']);
    let lower = trimmed.to_ascii_lowercase();
    if trimmed.is_empty()
        || matches!(
            lower.as_str(),
            "na" | "none"
                | "black"
                | "white"
                | "empty"
                | "greenscreen"
                | "notetext"
        )
        || lower.starts_with("data:")
        || lower.starts_with("char:")
        || lower.starts_with("bg:")
        || lower.starts_with("sfx:")
        || lower.starts_with("music:")
        || lower.starts_with("voice:")
    {
        return None;
    }
    let resolved = if let Some(rest) = trimmed
        .strip_prefix("@/")
        .or_else(|| trimmed.strip_prefix("@\\"))
    {
        match root.filter(|r| !r.trim().is_empty()) {
            Some(r) => {
                let mut p = std::path::PathBuf::from(r);
                p.push(rest);
                p
            }
            None => std::path::PathBuf::from(rest),
        }
    } else if let Some(rest) = trimmed.strip_prefix("file://localhost/") {
        std::path::PathBuf::from(rest)
    } else {
        let p = std::path::Path::new(trimmed);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            match root.filter(|r| !r.trim().is_empty()) {
                Some(r) => {
                    let mut joined = std::path::PathBuf::from(r);
                    joined.push(trimmed);
                    joined
                }
                None => p.to_path_buf(),
            }
        }
    };
    Some(resolved)
}

fn read_file_prefix(path: &std::path::Path, max: usize) -> Option<Vec<u8>> {
    use std::io::Read;
    let file = std::fs::File::open(path).ok()?;
    let mut limited = file.take(max as u64);
    let mut buf = Vec::new();
    limited.read_to_end(&mut buf).ok()?;
    Some(buf)
}

fn image_dims_from_bytes(b: &[u8]) -> Option<(f64, f64)> {
    if b.len() >= 24 && &b[0..8] == b"\x89PNG\r\n\x1a\n" && &b[12..16] == b"IHDR" {
        let w = u32::from_be_bytes([b[16], b[17], b[18], b[19]]);
        let h = u32::from_be_bytes([b[20], b[21], b[22], b[23]]);
        if w > 0 && h > 0 {
            return Some((f64::from(w), f64::from(h)));
        }
    }
    if b.len() >= 10
        && (&b[0..6] == b"GIF87a" || &b[0..6] == b"GIF89a")
    {
        let w = u16::from_le_bytes([b[6], b[7]]);
        let h = u16::from_le_bytes([b[8], b[9]]);
        if w > 0 && h > 0 {
            return Some((f64::from(w), f64::from(h)));
        }
    }
    if b.len() >= 26 && &b[0..2] == b"BM" {
        let dib = u32::from_le_bytes([b[14], b[15], b[16], b[17]]);
        if dib == 12 && b.len() >= 22 {
            let w = u16::from_le_bytes([b[18], b[19]]);
            let h = u16::from_le_bytes([b[20], b[21]]);
            if w > 0 && h > 0 {
                return Some((f64::from(w), f64::from(h)));
            }
        } else {
            let w = i32::from_le_bytes([b[18], b[19], b[20], b[21]]);
            let h = i32::from_le_bytes([b[22], b[23], b[24], b[25]]).unsigned_abs();
            if w > 0 && h > 0 {
                return Some((f64::from(w), f64::from(h)));
            }
        }
    }
    if b.len() >= 4 && b[0] == 0xFF && b[1] == 0xD8 {
        let mut i = 2usize;
        while i + 3 < b.len() {
            if b[i] != 0xFF {
                i += 1;
                continue;
            }
            while i < b.len() && b[i] == 0xFF {
                i += 1;
            }
            if i >= b.len() {
                break;
            }
            let marker = b[i];
            i += 1;
            if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
                continue;
            }
            if marker == 0xD9 || marker == 0xDA {
                break;
            }
            if i + 2 > b.len() {
                break;
            }
            let len = usize::from(u16::from_be_bytes([b[i], b[i + 1]]));
            if len < 2 {
                break;
            }
            let seg = i + 2;
            if (0xC0..=0xCF).contains(&marker)
                && marker != 0xC4
                && marker != 0xC8
                && marker != 0xCC
                && seg + 5 <= b.len()
            {
                let h = u16::from_be_bytes([b[seg + 1], b[seg + 2]]);
                let w = u16::from_be_bytes([b[seg + 3], b[seg + 4]]);
                if w > 0 && h > 0 {
                    return Some((f64::from(w), f64::from(h)));
                }
            }
            i += len;
        }
    }
    if b.len() >= 30 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        let chunk = &b[12..16];
        let payload = 20usize;
        match chunk {
            b"VP8X" if b.len() >= payload + 10 => {
                let w = 1 + (u32::from(b[payload + 4])
                    | (u32::from(b[payload + 5]) << 8)
                    | (u32::from(b[payload + 6]) << 16));
                let h = 1 + (u32::from(b[payload + 7])
                    | (u32::from(b[payload + 8]) << 8)
                    | (u32::from(b[payload + 9]) << 16));
                return Some((f64::from(w), f64::from(h)));
            }
            b"VP8 " if b.len() >= payload + 10
                && b[payload + 3] == 0x9D
                && b[payload + 4] == 0x01
                && b[payload + 5] == 0x2A =>
            {
                let w = u16::from_le_bytes([b[payload + 6], b[payload + 7]]) & 0x3FFF;
                let h = u16::from_le_bytes([b[payload + 8], b[payload + 9]]) & 0x3FFF;
                if w > 0 && h > 0 {
                    return Some((f64::from(w), f64::from(h)));
                }
            }
            b"VP8L" if b.len() >= payload + 5 && b[payload] == 0x2F => {
                let bits = u32::from_le_bytes([
                    b[payload + 1],
                    b[payload + 2],
                    b[payload + 3],
                    b[payload + 4],
                ]);
                let w = (bits & 0x3FFF) + 1;
                let h = ((bits >> 14) & 0x3FFF) + 1;
                return Some((f64::from(w), f64::from(h)));
            }
            _ => {}
        }
    }
    None
}

fn image_dims_from_path(path: &std::path::Path) -> Option<(f64, f64)> {
    let bytes = read_file_prefix(path, 262_144)?;
    image_dims_from_bytes(&bytes)
}

fn media_image_dims(
    project: &Project,
    root: Option<&str>,
    media: Option<&MediaObject>,
    raw_path: &str,
    fallback: (f64, f64),
) -> (f64, f64) {
    if let Some(path) = pr_raw_path(root, raw_path) {
        if let Some(dims) = image_dims_from_path(&path) {
            return dims;
        }
    }
    if let Some(m) = media {
        if let Some(dims) = media_arg_dims(m) {
            return dims;
        }
    }
    if let Some(m) = media_lookup_for_path(project, raw_path) {
        if let Some(dims) = media_arg_dims(m) {
            return dims;
        }
    }
    fallback
}

fn wav_duration_seconds(b: &[u8]) -> Option<f64> {
    if b.len() < 12 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return None;
    }
    let mut i = 12usize;
    let mut byte_rate = 0u32;
    let mut data_size: Option<u32> = None;
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let size = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]);
        let payload = i + 8;
        if id == b"fmt " && payload + 12 <= b.len() {
            let br = u32::from_le_bytes([
                b[payload + 8],
                b[payload + 9],
                b[payload + 10],
                b[payload + 11],
            ]);
            if br > 0 {
                byte_rate = br;
            }
        } else if id == b"data" {
            data_size = Some(size);
        }
        if byte_rate > 0 && data_size.is_some() {
            break;
        }
        let advance = 8usize
            .saturating_add(size as usize)
            .saturating_add((size as usize) & 1);
        if advance <= 8 {
            break;
        }
        i = i.saturating_add(advance);
    }
    let ds = data_size?;
    if byte_rate == 0 || ds == 0 || ds == u32::MAX {
        return None;
    }
    Some(f64::from(ds) / f64::from(byte_rate))
}

fn read_file_tail(path: &std::path::Path, max: usize) -> Option<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(max as u64);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = Vec::new();
    file.take(len - start).read_to_end(&mut buf).ok()?;
    Some(buf)
}

/// Ogg Vorbis 时长：首页识别头提供采样率，最后一页的 granule position 是总采样数。
fn ogg_duration_seconds(path: &std::path::Path) -> Option<f64> {
    let head = read_file_prefix(path, 65_536)?;
    let mut rate = 0u32;
    let mut i = 0usize;
    while i + 27 <= head.len() {
        if &head[i..i + 4] == b"OggS" {
            let nseg = usize::from(head[i + 26]);
            let payload = i + 27 + nseg;
            if payload + 16 <= head.len()
                && head[payload] == 1
                && &head[payload + 1..payload + 7] == b"vorbis"
            {
                rate = u32::from_le_bytes([
                    head[payload + 12],
                    head[payload + 13],
                    head[payload + 14],
                    head[payload + 15],
                ]);
                break;
            }
        }
        i += 1;
    }
    if rate == 0 {
        return None;
    }
    let tail = read_file_tail(path, 262_144)?;
    let mut best: Option<u64> = None;
    let mut j = 0usize;
    while j + 27 <= tail.len() {
        if &tail[j..j + 4] == b"OggS" && tail[j + 4] == 0 {
            let nseg = usize::from(tail[j + 26]);
            let header_len = 27 + nseg;
            if j + header_len <= tail.len() {
                let mut body = 0usize;
                for k in 0..nseg {
                    body += usize::from(tail[j + 27 + k]);
                }
                let granule = u64::from_le_bytes([
                    tail[j + 6],
                    tail[j + 7],
                    tail[j + 8],
                    tail[j + 9],
                    tail[j + 10],
                    tail[j + 11],
                    tail[j + 12],
                    tail[j + 13],
                ]);
                if granule != u64::MAX && granule > 0 {
                    best = Some(granule);
                }
                let next = j + header_len + body;
                if next > j {
                    j = next;
                    continue;
                }
            }
        }
        j += 1;
    }
    let samples = best?;
    Some(samples as f64 / f64::from(rate))
}

/// MP3 时长：优先 Xing/Info 帧数，否则按首帧码率估算 CBR 时长。
fn mp3_duration_seconds(path: &std::path::Path) -> Option<f64> {
    const BR1: [u32; 16] = [
        0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
    ];
    const BR2: [u32; 16] = [
        0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
    ];
    const SR1: [u32; 4] = [44_100, 48_000, 32_000, 0];
    const SR2: [u32; 4] = [22_050, 24_000, 16_000, 0];
    let file_len = std::fs::metadata(path).ok()?.len();
    let head = read_file_prefix(path, 65_536)?;
    let mut start = 0usize;
    if head.len() >= 10 && &head[0..3] == b"ID3" {
        let size = ((usize::from(head[6]) & 0x7f) << 21)
            | ((usize::from(head[7]) & 0x7f) << 14)
            | ((usize::from(head[8]) & 0x7f) << 7)
            | (usize::from(head[9]) & 0x7f);
        start = 10 + size + if head[5] & 0x10 != 0 { 10 } else { 0 };
    }
    let mut i = start;
    while i + 4 <= head.len() {
        let h = u32::from_be_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]);
        if (h & 0xFFE0_0000) == 0xFFE0_0000 {
            let ver = (h >> 19) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
            let layer = (h >> 17) & 3; // 1 = Layer III
            let br_idx = ((h >> 12) & 0xF) as usize;
            let sr_idx = ((h >> 10) & 3) as usize;
            let chan = (h >> 6) & 3;
            if ver == 1 || layer != 1 || br_idx == 0 || br_idx == 15 || sr_idx == 3 {
                i += 1;
                continue;
            }
            let mpeg1 = ver == 3;
            let br = if mpeg1 { BR1[br_idx] * 1000 } else { BR2[br_idx] * 1000 };
            let sr = if mpeg1 { SR1[sr_idx] } else { SR2[sr_idx] };
            if br == 0 || sr == 0 {
                return None;
            }
            let samples_per_frame = if mpeg1 { 1152.0 } else { 576.0 };
            let side = match (mpeg1, chan == 3) {
                (true, true) => 17,
                (true, false) => 32,
                (false, true) => 9,
                (false, false) => 17,
            };
            let x = i + 4 + side;
            if x + 12 <= head.len() && (&head[x..x + 4] == b"Xing" || &head[x..x + 4] == b"Info") {
                let flags = u32::from_be_bytes([
                    head[x + 4],
                    head[x + 5],
                    head[x + 6],
                    head[x + 7],
                ]);
                if flags & 1 != 0 {
                    let frames = f64::from(u32::from_be_bytes([
                        head[x + 8],
                        head[x + 9],
                        head[x + 10],
                        head[x + 11],
                    ]));
                    if frames > 0.0 {
                        return Some(frames * samples_per_frame / f64::from(sr));
                    }
                }
            }
            let audio_bytes = file_len.saturating_sub(i as u64) as f64;
            let secs = audio_bytes * 8.0 / f64::from(br);
            return (secs > 0.0 && secs < 86_400.0).then_some(secs);
        }
        i += 1;
    }
    None
}

fn audio_duration_frames(
    root: Option<&str>,
    raw_path: &str,
    fps: u64,
) -> Option<u64> {
    let path = pr_raw_path(root, raw_path)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let secs = match ext.as_str() {
        "ogg" | "oga" => ogg_duration_seconds(&path),
        "mp3" => mp3_duration_seconds(&path),
        _ => read_file_prefix(&path, 262_144).and_then(|b| wav_duration_seconds(&b)),
    }?;
    let frames = (secs * fps.max(1) as f64) as u64;
    (frames > 0).then_some(frames)
}

fn basename_of(raw: &str) -> String {
    raw.trim()
        .trim_matches(['\'', '"'])
        .rsplit(['/', '\\'])
        .find(|s| !s.is_empty())
        .unwrap_or("")
        .to_string()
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
    let fname = xml_file_display_name(filepath_url, name);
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
        fname = esc(&fname),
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
    let fname = xml_file_display_name(filepath_url, name);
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
        fname = esc(&fname),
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

#[derive(Clone, Copy)]
struct SpriteClipGeom {
    origin_w: f64,
    origin_h: f64,
    render_scale: f64,
    disp_w: f64,
    disp_h: f64,
    horiz: f64,
    vert: f64,
    natural: bool,
}

fn sprite_media_path(project: &Project, sp: &SpriteState) -> String {
    if !sp.portrait.is_empty() {
        resolve_media_file(project, &sp.portrait)
    } else {
        resolve_media_file(project, &sp.name)
    }
}

fn sprite_media<'a>(project: &'a Project, sp: &SpriteState) -> Option<&'a MediaObject> {
    let raw = sprite_media_path(project, sp);
    media_lookup(project, &sp.portrait)
        .or_else(|| media_lookup(project, &sp.name))
        .or_else(|| media_lookup_for_path(project, &raw))
}

/// 某条曲线在指定帧的坐标。Echo BezierCurve 在曲线前后分别取首/尾点。
fn curve_point_at(track: &CurveTrack, frame: u64) -> Option<(f64, f64)> {
    if track.points.is_empty() {
        return None;
    }
    let offset = frame.saturating_sub(track.start_frame) as usize;
    let idx = offset.min(track.points.len() - 1);
    let (x, y) = track.points[idx];
    Some((x as f64, y as f64))
}

fn sprite_clip_geom(
    project: &Project,
    root: Option<&str>,
    sp: &SpriteState,
    coord: (f64, f64),
    sw: f64,
    sh: f64,
) -> SpriteClipGeom {
    // Preview semantics (frame-layout/stage.js): natural = Echo left-top;
    // height = 1000px-normalized bottom-center (fit 之外的 anchor 字段不参与 origin 判定).
    let natural = sp.fit == "natural";
    let raw = sprite_media_path(project, sp);
    let media = sprite_media(project, sp);
    let fallback = if natural {
        (700.0, 1300.0)
    } else {
        (460.0, 1000.0)
    };
    let (origin_w, origin_h) = media_image_dims(project, root, media, &raw, fallback);
    let scale = if sp.scale.is_finite() && sp.scale > 1e-9 {
        sp.scale
    } else {
        1.0
    };
    let render_scale = if natural {
        scale
    } else {
        (1000.0 * scale / origin_h.max(1.0)).max(1e-6)
    };
    let disp_w = (origin_w * render_scale).max(1.0);
    let disp_h = (origin_h * render_scale).max(1.0);
    let (top_x, top_y) = if natural {
        (coord.0, coord.1)
    } else {
        (coord.0 - disp_w / 2.0, coord.1 - disp_h)
    };
    let (horiz, vert) = pr_center_arg(top_x, top_y, disp_w, disp_h, render_scale, sw, sh);
    SpriteClipGeom {
        origin_w,
        origin_h,
        render_scale,
        disp_w,
        disp_h,
        horiz,
        vert,
        natural,
    }
}

fn curve_keyframe_center(
    geom: &SpriteClipGeom,
    px: f64,
    py: f64,
    sw: f64,
    sh: f64,
) -> (f64, f64) {
    let (tl_x, tl_y) = if geom.natural {
        (px, py)
    } else {
        (px - geom.disp_w / 2.0, py - geom.disp_h)
    };
    pr_center_arg(
        tl_x,
        tl_y,
        geom.disp_w,
        geom.disp_h,
        geom.render_scale,
        sw,
        sh,
    )
}

fn sprite_keyframes(
    sp: &SpriteState,
    clip_start: u64,
    clip_end: u64,
    geom: &SpriteClipGeom,
    sw: f64,
    sh: f64,
) -> Vec<(u64, f64, f64)> {
    let Some(track) = &sp.curve_path else {
        return Vec::new();
    };
    if track.points.len() <= 1 {
        return Vec::new();
    }
    let curve_last = track.start_frame + (track.points.len() as u64 - 1);
    if clip_start > curve_last {
        return Vec::new();
    }
    let span = clip_end.saturating_sub(clip_start).max(1);
    let start_idx = clip_start.saturating_sub(track.start_frame) as usize;
    let end_idx = clip_end.saturating_sub(track.start_frame) as usize;
    let start_idx = start_idx.min(track.points.len() - 1);
    let end_idx = end_idx.min(track.points.len() - 1).max(start_idx);
    // Keep the sampled curve close to the source while bounding very long paths.
    let step = (track.points.len() / 256).max(1);
    let mut out = Vec::new();
    for idx in start_idx..=end_idx {
        if idx != start_idx && idx != end_idx && idx % step != 0 {
            continue;
        }
        let (px, py) = track.points[idx];
        let f = track.start_frame + idx as u64;
        let (h, v) = curve_keyframe_center(geom, px as f64, py as f64, sw, sh);
        out.push((90000 + (f.saturating_sub(clip_start)).min(span), h, v));
    }
    out
}

fn same_sprite_visual(a: &SpriteState, b: &SpriteState) -> bool {
    a.persistent == b.persistent
        && a.name == b.name
        && a.slot == b.slot
        && a.layer == b.layer
        && (a.x - b.x).abs() < 1e-6
        && (a.y - b.y).abs() < 1e-6
        && (a.scale - b.scale).abs() < 1e-6
        && a.fit == b.fit
        && (a.alpha - b.alpha).abs() < 1e-6
        && (a.brightness - b.brightness).abs() < 1e-6
        && a.primary == b.primary
        && a.portrait == b.portrait
        && a.expression == b.expression
        && a.anchor == b.anchor
        && a.mirror == b.mirror
        && a.curve_path == b.curve_path
        && a.layers == b.layers
}

fn same_background_visual(a: &BackgroundState, b: &BackgroundState) -> bool {
    a.name == b.name
        && a.key == b.key
        && a.pos.map(|(x, y)| (x.to_bits(), y.to_bits()))
            == b.pos.map(|(x, y)| (x.to_bits(), y.to_bits()))
        && (a.scale - b.scale).abs() < 1e-9
}

fn same_bubble_visual(a: &BubbleState, b: &BubbleState) -> bool {
    a.persistent == b.persistent
        && a.slot == b.slot
        && a.layer == b.layer
        && a.media == b.media
        && a.image == b.image
        && (a.image_scale - b.image_scale).abs() < 1e-6
        && (a.text_x - b.text_x).abs() < 1e-6
        && (a.text_y - b.text_y).abs() < 1e-6
        && (a.header_x - b.header_x).abs() < 1e-6
        && (a.header_y - b.header_y).abs() < 1e-6
        && (a.line_distance - b.line_distance).abs() < 1e-6
        && (a.header_font_size - b.header_font_size).abs() < 1e-6
        && a.header == b.header
        && a.text == b.text
        && a.headers == b.headers
        && (a.x - b.x).abs() < 1e-6
        && (a.y - b.y).abs() < 1e-6
        && (a.w - b.w).abs() < 1e-6
        && (a.h - b.h).abs() < 1e-6
        && (a.font_size - b.font_size).abs() < 1e-6
        && a.line_limit == b.line_limit
        && a.shape == b.shape
        && a.tail == b.tail
        && a.align == b.align
        && (a.alpha - b.alpha).abs() < 1e-6
        && a.color == b.color
        && a.text_color == b.text_color
        && a.name_plate == b.name_plate
        && a.caption == b.caption
        && a.chat_history == b.chat_history
        && a.is_dynamic == b.is_dynamic
        && a.mt_end == b.mt_end
        && a.fill_mode == b.fill_mode
        && a.fit_axis == b.fit_axis
        && a.curve_path == b.curve_path
        && a.vertical_align == b.vertical_align
        && (a.line_num_est - b.line_num_est).abs() < 1e-6
        && (a.text_rotate - b.text_rotate).abs() < 1e-6
}

fn segment_pieces(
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

fn collect_runs<T: Clone>(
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

fn timeline_breakpoints(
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
fn timeline_audio_events(timeline: &Timeline, real_segs: &[&Segment]) -> Vec<AudioEvent> {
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

fn bgm_runs_from_events(events: &[AudioEvent], total_frames: u64) -> Vec<(String, u64, u64)> {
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

fn bubble_origin_dims(
    project: &Project,
    root: Option<&str>,
    b: &BubbleState,
    sw: f64,
    sh: f64,
) -> (f64, f64) {
    let media = media_lookup(project, &b.media)
        .or_else(|| media_lookup_for_path(project, &b.image));
    if !b.image.is_empty() {
        let fallback = if b.w > 0.0 && b.h > 0.0 {
            (b.w, b.h)
        } else {
            (sw, sh)
        };
        media_image_dims(project, root, media, &b.image, fallback)
    } else if b.w > 0.0 && b.h > 0.0 {
        (b.w, b.h)
    } else {
        (sw, sh)
    }
}

fn bubble_text_lines(text: &str, line_limit: usize) -> Vec<String> {
    let plain = crate::richtext::plain_text(text);
    let mut text = plain.as_str();
    if let Some(rest) = text.strip_prefix('^') {
        text = rest;
    }
    if text.contains('#') {
        return text.split('#').map(str::to_string).collect();
    }
    if line_limit > 0 {
        let chars: Vec<char> = text.chars().collect();
        if chars.len() > line_limit {
            return chars
                .chunks(line_limit)
                .map(|chunk| chunk.iter().collect())
                .collect();
        }
    }
    vec![text.to_string()]
}

fn statement_for_line(project: &Project, line: usize) -> Option<&Statement> {
    project.script.iter().find(|s| s.line == line)
}

fn asterisk_pause_for_line(project: &Project, line: usize) -> f64 {
    let mut pause = 20.0f64;
    for st in &project.script {
        if st.line > line {
            break;
        }
        if let StatementKind::Set { target, value } = &st.kind {
            if target.trim().eq_ignore_ascii_case("asterisk_pause") {
                if let Ok(v) = value
                    .as_text()
                    .trim()
                    .trim_matches(['\'', '"'])
                    .parse::<f64>()
                {
                    if v.is_finite() && v >= 0.0 {
                        pause = v;
                    }
                }
            }
        }
    }
    pause
}

fn dynamic_bubble_target_dims(b: &BubbleState, img_w: f64, img_h: f64) -> (f64, f64) {
    let w = img_w.max(1.0);
    let h = img_h.max(1.0);
    let x1 = b.text_x.clamp(0.0, (w - 1.0).max(0.0));
    let y1 = b.text_y.clamp(0.0, (h - 1.0).max(0.0));
    let (raw_x2, raw_y2) = b
        .mt_end
        .unwrap_or((w.min(200.0), h.min(200.0)));
    let x2 = raw_x2.max(x1 + 1.0).min(w);
    let y2 = raw_y2.max(y1 + 1.0).min(h);
    let center_w = (x2 - x1).max(1.0);
    let center_h = (y2 - y1).max(1.0);
    let right_w = (w - x2).max(0.0);
    let bottom_h = (h - y2).max(0.0);

    let fs = if b.font_size.is_finite() && b.font_size > 0.0 {
        b.font_size
    } else {
        40.0
    };
    let line_distance = if b.line_distance.is_finite() && b.line_distance > 0.0 {
        b.line_distance
    } else {
        1.5
    };
    let lines = bubble_text_lines(&b.text, b.line_limit);
    let line_count = lines.len().max(1) as f64;
    // Echo renders text with pygame fonts; the kernel has no font metrics, so use a
    // deterministic CJK-ish estimate (full-width glyph = font size, ASCII = 0.55em).
    let line_height = fs * 1.25;
    let mut xlim = lines
        .iter()
        .map(|line| {
            line.chars()
                .map(|ch| if ch.is_ascii() { fs * 0.55 } else { fs })
                .sum::<f64>()
        })
        .fold(0.0f64, f64::max);
    let mut ylim = (line_count - 1.0) * fs * line_distance + line_height;
    match b.fit_axis.as_str() {
        // Echo DynamicBubble maps fit_axis=vertical to horizontal=0 (fixed width),
        // fit_axis=horizontal to vertical=0 (fixed height).
        "vertical" => xlim = center_w,
        "horizontal" => ylim = center_h,
        _ => {}
    }
    let width = (xlim + x1 + right_w).max(1.0).floor();
    let height = (ylim + y1 + bottom_h).max(1.0).floor();
    (width, height)
}

/// Premiere XML 可勾选导出的轨道分组 key（与前端 `data-exp-track` 对齐）。
pub const PREMIERE_TRACK_KEYS: [&str; 8] = [
    "bg", "am", "ams", "bb", "bb_tx", "bgm", "se", "voice",
];

/// Premiere XML 轨道选择：默认全选；`tracks` 只导出勾选的轨道分组。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PremiereTracks {
    pub bg: bool,
    pub am: bool,
    pub ams: bool,
    pub bb: bool,
    pub bb_tx: bool,
    pub bgm: bool,
    pub se: bool,
    pub voice: bool,
}

impl PremiereTracks {
    pub fn all() -> Self {
        Self {
            bg: true,
            am: true,
            ams: true,
            bb: true,
            bb_tx: true,
            bgm: true,
            se: true,
            voice: true,
        }
    }

    /// 从 `["bg", "am", ...]` 解析；未知 key 或空列表返回可展示给用户的错误。
    pub fn from_keys(keys: &[String]) -> Result<Self, String> {
        if keys.is_empty() {
            return Err("至少要选择一条要导出的轨道".into());
        }
        let mut sel = Self {
            bg: false,
            am: false,
            ams: false,
            bb: false,
            bb_tx: false,
            bgm: false,
            se: false,
            voice: false,
        };
        for key in keys {
            match key.trim().to_ascii_lowercase().as_str() {
                "bg" => sel.bg = true,
                "am" => sel.am = true,
                "ams" => sel.ams = true,
                "bb" => sel.bb = true,
                "bb_tx" => sel.bb_tx = true,
                "bgm" => sel.bgm = true,
                "se" => sel.se = true,
                "voice" => sel.voice = true,
                other => {
                    return Err(format!(
                        "不支持的轨道：{}（可用：{}）",
                        other,
                        PREMIERE_TRACK_KEYS.join(", ")
                    ))
                }
            }
        }
        Ok(sel)
    }
}

/// Premiere Pro / FCP7 多轨 `xmeml version="4"` 导出（对齐回声工坊 `trpg_generator_xml`）。
///
/// 导出结构：
/// - 视频轨：BG（背景）→ Am1..AmN / AmS（立绘+曲线关键帧）→ Bb / Bb_text / BbS / BbS_text（气泡底图与 Targeted 文字轨）；
/// - 音频轨：BGM / SE / Voice（Stereo 48kHz）；
/// - `force_split_clip` 为真时在每个剧本小节断点处切分背景/常驻剪辑，为假时合并连续相同条目；
/// - `tracks` 控制只发出哪些轨道分组；不勾选的分组不会生成轨道。
pub fn export_premiere_xml_with_options(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
) -> String {
    export_premiere_xml_with_tracks(
        project,
        timeline,
        root,
        force_split_clip,
        &PremiereTracks::all(),
    )
}

/// Premiere XML 气泡文字轨素材：每个文字片段对应一张透明 PNG。
/// XML 的 `<pathurl>` 先写入 `token` 占位（`mw-text://auto_TX_1.png`），前端保存工程时渲染真实 PNG
/// 并把占位替换成图片的 file URL，避免 Premiere 因 `<file>` 没有真实路径而把整条文字轨判为 Media offline。
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PremiereTextAsset {
    /// XML `<pathurl>` 里的占位地址，也是前端查找替换的键。
    pub token: String,
    /// 建议保存的 PNG 文件名（`auto_TX_N.png`，与 `token` 末段一致，放在 XML 同目录 `*_text/` 子目录）。
    pub file: String,
    /// PNG 像素宽（与 XML `<file>` 里的 width 一致）。
    pub width: u64,
    /// PNG 像素高（与 XML `<file>` 里的 height 一致）。
    pub height: u64,
    /// 气泡状态（camelCase，与前端 `seg.scene.bubbles[]` 同形），供前端 Canvas 按真实排版绘制文字。
    pub bubble: serde_json::Value,
}

/// 可选择轨道分组的 Premiere XML 导出。
pub fn export_premiere_xml_with_tracks(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
    tracks: &PremiereTracks,
) -> String {
    export_premiere_xml_with_tracks_and_assets(
        project,
        timeline,
        root,
        force_split_clip,
        tracks,
        None,
    )
    .0
}

/// 可选择轨道分组的 Premiere XML 导出，同时返回气泡文字轨的 PNG 素材清单。
/// `sequence_name` 省略时序列名取工程名；API 导出会传入 `[项目名-剧本名-时刻]` 与文件名一致。
pub fn export_premiere_xml_with_tracks_and_assets(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
    tracks: &PremiereTracks,
    sequence_name: Option<&str>,
) -> (String, Vec<PremiereTextAsset>) {
    let mut text_assets = Vec::new();
    let xml = premiere_xml_inner(
        project,
        timeline,
        root,
        force_split_clip,
        tracks,
        sequence_name,
        &mut text_assets,
    );
    (xml, text_assets)
}

fn premiere_xml_inner(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
    tracks: &PremiereTracks,
    sequence_name: Option<&str>,
    text_assets: &mut Vec<PremiereTextAsset>,
) -> String {
    let fps = u64::from(timeline.fps.max(1));
    let canvas_w = u64::from(timeline.width.max(1));
    let canvas_h = u64::from(timeline.height.max(1));
    let sw = canvas_w as f64;
    let sh = canvas_h as f64;
    let real_segs: Vec<&Segment> = timeline.segments.iter().filter(|s| s.frames > 0).collect();

    let mut file_ids: std::collections::BTreeMap<String, String> =
        std::collections::BTreeMap::new();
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
    // 文字轨 PNG 占位：同一个 file id 只登记一个 token（共享图片）；token 末段即建议文件名。
    let mut text_tokens: std::collections::BTreeMap<String, String> =
        std::collections::BTreeMap::new();
    let mut next_text_asset = 1usize;

    let mut video_tracks: Vec<String> = Vec::new();
    // 视频轨按回声工坊 `config.zorder` 顺序发出（先收集各层，再统一按 zorder 排）。
    let mut bg_track: Option<String> = None;
    let mut am_tracks: Vec<Option<String>> = Vec::new();
    let mut ams_tracks: Vec<Option<String>> = Vec::new();
    let mut bb_tracks: Vec<String> = Vec::new();
    let mut bbs_tracks: Vec<Vec<String>> = Vec::new();
    let mut audio_tracks: Vec<String> = Vec::new();

    let breakpoints = timeline_breakpoints(timeline, &real_segs);

    if tracks.bg {
    // 1. 背景轨 BG
    // Echo OutputType.parse_timeline_anime：BG 只在换背景时断开；force_split_clip
    // 打开后才会在每个小节断点额外切开（常驻层同理）。
    let mut bg_samples: Vec<(u64, u64, Option<BackgroundState>)> = Vec::new();
    for seg in &real_segs {
        for (ps, pe) in segment_pieces(seg, &breakpoints, force_split_clip) {
            let bg_state = seg.scene.background.as_ref().filter(|bg| {
                !bg.name.is_empty() && bg.name != "black" && bg.name != "NA"
            });
            bg_samples.push((ps, pe, bg_state.cloned()));
        }
    }
    let bg_runs = collect_runs(
        &bg_samples,
        &breakpoints,
        force_split_clip,
        same_background_visual,
    );
    let mut bg_clips = Vec::new();
    for (bg_state, start, end) in bg_runs {
        let bg = bg_state.name.clone();
        let bg_key = bg_state.key.clone();
        let media = media_lookup(project, &bg);
        let raw_file = media
            .and_then(|m| m.s("filepath").or_else(|| m.s("image")))
            .map(str::to_string)
            .unwrap_or_else(|| {
                if !bg_key.is_empty() {
                    resolve_media_file(project, &bg_key)
                } else {
                    resolve_media_file(project, &bg)
                }
            });
        let url = pr_pathurl(root, &raw_file);
        let fid = file_id_for(&format!("bg:{}:{}", bg, url));
        let cid = next_clip_id("BG_clip");
        let (origin_w, origin_h) =
            media_image_dims(project, root, media, &raw_file, (sw, sh));
        let scale = if bg_state.scale.is_finite() && bg_state.scale > 0.0 {
            bg_state.scale
        } else {
            1.0
        };
        let pos = bg_state.pos.unwrap_or((0.0, 0.0));
        let disp_w = (origin_w * scale).max(1.0);
        let disp_h = (origin_h * scale).max(1.0);
        let (h, v) = pr_center_arg(pos.0, pos.1, disp_w, disp_h, scale, sw, sh);
        let label = media_label_color(project, &bg, "Forest");
        bg_clips.push(xml_video_clip(
            &cid,
            &fid,
            &bg,
            &url,
            fps,
            start,
            end,
            origin_w.round().max(1.0) as u64,
            origin_h.round().max(1.0) as u64,
            h,
            v,
            scale * 100.0,
            100.0,
            &label,
            &[],
        ));
    }
    if !bg_clips.is_empty() {
        bg_track = Some(wrap_video_track(false, &bg_clips));
    }
    }

    if tracks.am {
    // 2. 角色立绘轨（动态槽位 Am1..N + 常驻 AmS）
    // slot 是内核写入的回声槽位下标（0 -> Am1），不能用 Vec 枚举顺序，互动模式可能重排。
    let max_dyn_sprites = real_segs
        .iter()
        .map(|s| {
            s.scene
                .sprites
                .iter()
                .filter(|sp| !sp.persistent)
                .map(|sp| sp.slot + 1)
                .max()
                .unwrap_or(0)
        })
        .max()
        .unwrap_or(0);
    for slot in 0..max_dyn_sprites {
        let mut samples: Vec<(u64, u64, Option<SpriteState>)> = Vec::new();
        for seg in &real_segs {
            for (ps, pe) in segment_pieces(seg, &breakpoints, true) {
                let sp = seg
                    .scene
                    .sprites
                    .iter()
                    .find(|s| !s.persistent && s.slot == slot)
                    .cloned();
                samples.push((ps, pe, sp));
            }
        }
        // Echo 非 S 立绘层（Am1…）总是在每个小节断点切成新 clip，与 force_split_clip 无关。
        let runs = collect_runs(&samples, &breakpoints, true, same_sprite_visual);
        let mut clips = Vec::new();
        for (sp, start, end) in runs {
            let raw_file = sprite_media_path(project, &sp);
            let url = pr_pathurl(root, &raw_file);
            let fid = file_id_for(&format!("am:{}:{}", sp.portrait, url));
            let cid = next_clip_id("AM_clip");
            let base_coord = sp
                .curve_path
                .as_ref()
                .and_then(|track| curve_point_at(track, start))
                .unwrap_or((sp.x, sp.y));
            let geom = sprite_clip_geom(project, root, &sp, base_coord, sw, sh);
            let kfs = sprite_keyframes(&sp, start, end, &geom, sw, sh);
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
                geom.origin_w.round().max(1.0) as u64,
                geom.origin_h.round().max(1.0) as u64,
                geom.horiz,
                geom.vert,
                geom.render_scale * 100.0,
                sp.alpha,
                &label,
                &kfs,
            ));
        }
        am_tracks.push(if clips.is_empty() {
            None
        } else {
            Some(wrap_video_track(false, &clips))
        });
    }
    }

    if tracks.ams {
    // 常驻立绘 AmS1…AmS8：每个常驻槽位独立成轨（同一槽位连续同名片段可合并）。
    let max_ams_slots = real_segs
        .iter()
        .flat_map(|seg| {
            seg.scene
                .sprites
                .iter()
                .filter(|s| s.persistent)
                .map(|s| s.slot + 1)
        })
        .max()
        .unwrap_or(0)
        .min(MAX_PERSISTENT_SPRITES);
    for slot in 0..max_ams_slots {
        let mut samples: Vec<(u64, u64, Option<SpriteState>)> = Vec::new();
        for seg in &real_segs {
            for (ps, pe) in segment_pieces(seg, &breakpoints, force_split_clip) {
                let sp = seg
                    .scene
                    .sprites
                    .iter()
                    .find(|s| s.persistent && s.slot == slot)
                    .cloned();
                samples.push((ps, pe, sp));
            }
        }
        let ams_runs = collect_runs(
            &samples,
            &breakpoints,
            force_split_clip,
            same_sprite_visual,
        );
        let mut ams_clips = Vec::new();
        for (sp, start, end) in ams_runs {
            let raw_file = sprite_media_path(project, &sp);
            let url = pr_pathurl(root, &raw_file);
            let fid = file_id_for(&format!("ams:{}:{}", sp.name, url));
            let cid = next_clip_id(&format!("AmS{}_clip", slot + 1));
            let base_coord = sp
                .curve_path
                .as_ref()
                .and_then(|track| curve_point_at(track, start))
                .unwrap_or((sp.x, sp.y));
            let geom = sprite_clip_geom(project, root, &sp, base_coord, sw, sh);
            let kfs = sprite_keyframes(&sp, start, end, &geom, sw, sh);
            let label = media_label_color(project, &sp.name, "Mango");
            ams_clips.push(xml_video_clip(
                &cid,
                &fid,
                &sp.name,
                &url,
                fps,
                start,
                end,
                geom.origin_w.round().max(1.0) as u64,
                geom.origin_h.round().max(1.0) as u64,
                geom.horiz,
                geom.vert,
                geom.render_scale * 100.0,
                sp.alpha,
                &label,
                &kfs,
            ));
        }
        ams_tracks.push(if ams_clips.is_empty() {
            None
        } else {
            Some(wrap_video_track(false, &ams_clips))
        });
    }
    }

    if tracks.bb || tracks.bb_tx {
    // 3. 气泡底图轨 Bb/BbS 与目标文字轨 Bb_text/BbS_tx
    // 动态气泡合成一组；常驻气泡按 BbS1…BbS8 每槽位各自独立成组。
    let max_bbs_slots = real_segs
        .iter()
        .flat_map(|seg| {
            seg.scene
                .bubbles
                .iter()
                .filter(|b| b.persistent)
                .map(|b| b.slot + 1)
        })
        .max()
        .unwrap_or(0)
        .min(MAX_PERSISTENT_BUBBLES);
    let mut bb_groups: Vec<(bool, usize)> = vec![(false, 0)];
    for slot in 0..max_bbs_slots {
        bb_groups.push((true, slot));
    }
    for (is_persistent, slot) in bb_groups {
        let split_at_bp = if is_persistent {
            force_split_clip
        } else {
            true
        };
        let mut pieces: Vec<(u64, u64, Vec<BubbleState>)> = Vec::new();
        for seg in &real_segs {
            for (ps, pe) in segment_pieces(seg, &breakpoints, split_at_bp) {
                let states = seg
                    .scene
                    .bubbles
                    .iter()
                    .filter(|b| b.persistent == is_persistent && (!is_persistent || b.slot == slot))
                    .cloned()
                    .collect::<Vec<_>>();
                pieces.push((ps, pe, states));
            }
        }
        let max_states = pieces.iter().map(|(_, _, v)| v.len()).max().unwrap_or(0);
        let mut bb_runs: Vec<(BubbleState, u64, u64)> = Vec::new();
        for i in 0..max_states {
            let samples: Vec<(u64, u64, Option<BubbleState>)> = pieces
                .iter()
                .map(|(ps, pe, states)| (*ps, *pe, states.get(i).cloned()))
                .collect();
            bb_runs.extend(collect_runs(
                &samples,
                &breakpoints,
                split_at_bp,
                same_bubble_visual,
            ));
        }
        bb_runs.sort_by_key(|(_, start, _)| *start);
        let mut bb_bg_clips = Vec::new();
        let mut bb_tx_clips = Vec::new();
        let prefix = if is_persistent {
            format!("BbS{}", slot + 1)
        } else {
            "Bb".to_string()
        };
        for (b, start, end) in bb_runs {
            let has_image = !b.image.is_empty();
            let (origin_w, origin_h) = bubble_origin_dims(project, root, &b, sw, sh);
            let dynamic_nine = b.is_dynamic;
            let image_scale = if has_image && b.image_scale.is_finite() && b.image_scale > 1e-9 {
                b.image_scale
            } else {
                1.0
            };
            let (clip_w, clip_h, disp_scale, center_scale, file_w, file_h) = if dynamic_nine {
                // Echo DynamicBubble.export: the bubble is rendered at the nine-slice
                // target size (already scaled image pixels) and exported at 100%.
                let img_w = if has_image {
                    (origin_w * image_scale).floor().max(1.0)
                } else {
                    origin_w.max(1.0)
                };
                let img_h = if has_image {
                    (origin_h * image_scale).floor().max(1.0)
                } else {
                    origin_h.max(1.0)
                };
                let (tw, th) = dynamic_bubble_target_dims(&b, img_w, img_h);
                (tw, th, 1.0, 1.0, tw, th)
            } else {
                let disp_w = (origin_w * image_scale).max(1.0);
                let disp_h = (origin_h * image_scale).max(1.0);
                (
                    disp_w,
                    disp_h,
                    image_scale,
                    image_scale,
                    origin_w.max(1.0),
                    origin_h.max(1.0),
                )
            };
            let (bhz, bvt) =
                pr_center_arg(b.x, b.y, clip_w, clip_h, center_scale, sw, sh);
            if tracks.bb && has_image {
                let bb_url = pr_pathurl(root, &b.image);
                let fid = if dynamic_nine {
                    file_id_for(&format!(
                        "bbdyn:{}:{}:{}x{}",
                        b.media,
                        bb_url,
                        clip_w.round() as u64,
                        clip_h.round() as u64
                    ))
                } else {
                    file_id_for(&format!("bb:{}:{}", b.media, bb_url))
                };
                let cid = next_clip_id(&format!("{prefix}_clip"));
                let label = media_label_color(project, &b.media, "Caribbean");
                bb_bg_clips.push(xml_video_clip(
                    &cid,
                    &fid,
                    &b.media,
                    &bb_url,
                    fps,
                    start,
                    end,
                    file_w.round().max(1.0) as u64,
                    file_h.round().max(1.0) as u64,
                    bhz,
                    bvt,
                    disp_scale * 100.0,
                    b.alpha,
                    &label,
                    &[],
                ));
            }
            if tracks.bb_tx {
            let plain = crate::richtext::plain_text(&b.text);
            let tx_name = if b.header.is_empty() {
                plain.clone()
            } else {
                format!("[{}] {}", b.header, plain)
            };
            let tx_fid = file_id_for(&format!(
                "tx:{}:{}:{}:{}x{}",
                b.media,
                b.header,
                plain,
                file_w.round() as u64,
                file_h.round() as u64
            ));
            // 文字轨不是磁盘素材：先在 XML 里写占位 URL，保存时由前端渲染 PNG 并替换为真实路径，
            // 否则 Premiere 导入后整条气泡文字轨会显示 Media offline。
            let tx_url = match text_tokens.get(&tx_fid) {
                Some(token) => token.clone(),
                None => {
                    let file = format!("auto_TX_{}.png", next_text_asset);
                    next_text_asset += 1;
                    let token = format!("mw-text://{}", file);
                    text_tokens.insert(tx_fid.clone(), token.clone());
                    text_assets.push(PremiereTextAsset {
                        token: token.clone(),
                        file,
                        width: file_w.round().max(1.0) as u64,
                        height: file_h.round().max(1.0) as u64,
                        bubble: serde_json::to_value(&b).unwrap_or(serde_json::Value::Null),
                    });
                    token
                }
            };
            let tx_cid = next_clip_id(&format!("{prefix}_tx"));
            let label = media_label_color(project, &b.media, "Iris");
            bb_tx_clips.push(xml_video_clip(
                &tx_cid,
                &tx_fid,
                &tx_name,
                &tx_url,
                fps,
                start,
                end,
                file_w.round().max(1.0) as u64,
                file_h.round().max(1.0) as u64,
                bhz,
                bvt,
                100.0,
                b.alpha,
                &label,
                &[],
            ));
            }
        }
        let mut tracks = Vec::new();
        if !bb_bg_clips.is_empty() {
            tracks.push(wrap_video_track(false, &bb_bg_clips));
        }
        if !bb_tx_clips.is_empty() {
            tracks.push(wrap_video_track(true, &bb_tx_clips));
        }
        if is_persistent {
            bbs_tracks.push(tracks);
        } else {
            bb_tracks = tracks;
        }
    }
    }

    // 按扩展后的图层顺序从下到上发出视频轨；zorder 里没写的层不导出（同 Echo ExportXML）。
    // effective_zorder 会补出 Am4…Am10 与 AmS1…8 / BbS1…8，旧默认顺序也能完整出轨。
    let mut bg_emitted = false;
    let mut bb_emitted = false;
    let mut am_emitted = vec![false; am_tracks.len()];
    let mut ams_emitted = vec![false; ams_tracks.len()];
    let mut bbs_emitted = vec![false; bbs_tracks.len()];
    for layer in effective_zorder(&project.config.zorder) {
        match layer.as_str() {
            "BG1" | "BG2" => {
                if !bg_emitted {
                    if let Some(track) = bg_track.take() {
                        video_tracks.push(track);
                    }
                    bg_emitted = true;
                }
            }
            "Bb" => {
                if !bb_emitted {
                    video_tracks.append(&mut bb_tracks);
                    bb_emitted = true;
                }
            }
            "BbS" => {
                for slot in 0..bbs_tracks.len() {
                    if !bbs_emitted[slot] {
                        video_tracks.append(&mut bbs_tracks[slot]);
                        bbs_emitted[slot] = true;
                    }
                }
            }
            "AmS" => {
                for slot in 0..ams_tracks.len() {
                    if !ams_emitted[slot] {
                        if let Some(track) = ams_tracks[slot].take() {
                            video_tracks.push(track);
                        }
                        ams_emitted[slot] = true;
                    }
                }
            }
            other if persistent_bubble_layer(other).is_some() => {
                let n = persistent_bubble_layer(other).unwrap();
                if n >= 1 && n <= bbs_tracks.len() {
                    let idx = n - 1;
                    if !bbs_emitted[idx] {
                        video_tracks.append(&mut bbs_tracks[idx]);
                        bbs_emitted[idx] = true;
                    }
                }
            }
            other if persistent_actor_layer(other).is_some() => {
                let n = persistent_actor_layer(other).unwrap();
                if n >= 1 && n <= ams_tracks.len() {
                    let idx = n - 1;
                    if !ams_emitted[idx] {
                        if let Some(track) = ams_tracks[idx].take() {
                            video_tracks.push(track);
                        }
                        ams_emitted[idx] = true;
                    }
                }
            }
            other if dynamic_actor_layer(other).is_some() => {
                let n = dynamic_actor_layer(other).unwrap();
                if n >= 1 && n <= am_tracks.len() {
                    let idx = n - 1;
                    if !am_emitted[idx] {
                        if let Some(track) = am_tracks[idx].take() {
                            video_tracks.push(track);
                        }
                        am_emitted[idx] = true;
                    }
                }
            }
            _ => {}
        }
    }

    let all_video_selected = tracks.bg && tracks.am && tracks.ams && tracks.bb && tracks.bb_tx;
    if video_tracks.is_empty() && all_video_selected {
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
    // 内核 `Timeline.audio` 是 Echo 音频列（媒体名→SE、路径→Voice、星标 delay、
    // BGM_queue 延后生效）的真值；旧编译产物没有该字段时回退到场景/剧本解析。
    let audio_events = timeline_audio_events(timeline, &real_segs);
    if tracks.bgm {
    let bgm_runs: Vec<(String, u64, u64)> = if audio_events
        .iter()
        .any(|e| e.kind.eq_ignore_ascii_case("bgm"))
    {
        bgm_runs_from_events(&audio_events, timeline.total_frames)
    } else {
        // Echo parse_timeline_audio 不会在小节断点处切分音效；同一音乐连续播放时合并。
        let mut runs: Vec<(String, u64, u64)> = Vec::new();
        for seg in &real_segs {
            let Some(bgm) = seg.scene.music.clone() else {
                continue;
            };
            if bgm.is_empty() || bgm == "stop" || bgm == "NA" {
                continue;
            }
            if let Some(last) = runs.last_mut() {
                if last.0 == bgm && last.2 == seg.start {
                    last.2 = seg.end;
                    continue;
                }
            }
            runs.push((bgm, seg.start, seg.end));
        }
        runs
    };
    let mut bgm_clips = Vec::new();
    for (bgm, start, end) in bgm_runs {
        let trimmed = bgm.trim().trim_matches(['\'', '"']);
        let media = media_lookup(project, &bgm);
        let raw_file = resolve_media_file(project, &bgm);
        let lower = trimmed.to_ascii_lowercase();
        if raw_file.is_empty() || matches!(lower.as_str(), "na" | "none" | "stop") {
            continue;
        }
        let url = pr_pathurl(root, &raw_file);
        let fid = file_id_for(&format!("bgm:{}:{}", bgm, url));
        let looped = media.map(|m| media_bool(m, "loop", true)).unwrap_or(true);
        let span = end.saturating_sub(start).max(1);
        let audio_frames = audio_duration_frames(root, &raw_file, fps);
        let clip_name = {
            let base = basename_of(&raw_file);
            if base.is_empty() {
                trimmed.to_string()
            } else {
                base
            }
        };
        let label = media_label_color(project, trimmed, "Green");
        if looped {
            if let Some(real) = audio_frames.filter(|n| *n > 0) {
                // 循环 BGM 按真实文件时长拆成连续片段：单个 clip 的 out 超过媒体实际时长时，
                // Premiere 会把超出的片段判为待定/脱机（就是时间轴上那截斜纹），所以不能拉满整段。
                let mut t = start;
                while t < end {
                    let seg_end = t.saturating_add(real).min(end);
                    let cid = next_clip_id("BGM_clip");
                    bgm_clips.push(xml_audio_clip(
                        &cid, &fid, &clip_name, &url, fps, t, seg_end, &label,
                    ));
                    if seg_end <= t {
                        break;
                    }
                    t = seg_end;
                }
            } else {
                let cid = next_clip_id("BGM_clip");
                bgm_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
            }
        } else {
            let dur = audio_frames.map(|n| n.min(span)).unwrap_or(span).max(1);
            let cid = next_clip_id("BGM_clip");
            bgm_clips.push(xml_audio_clip(
                &cid,
                &fid,
                &clip_name,
                &url,
                fps,
                start,
                start + dur,
                &label,
            ));
        }
    }
    if !bgm_clips.is_empty() {
        audio_tracks.push(wrap_audio_track(&bgm_clips));
    }
    }

    let mut se_clips = Vec::new();
    let mut voice_clips = Vec::new();
    let has_sfx_events = audio_events
        .iter()
        .any(|e| e.kind.eq_ignore_ascii_case("se") || e.kind.eq_ignore_ascii_case("voice"));
    if has_sfx_events {
        let mut seen_audio: std::collections::BTreeSet<(u64, String, bool)> =
            std::collections::BTreeSet::new();
        for ev in audio_events.iter().filter(|e| {
            e.kind.eq_ignore_ascii_case("se") || e.kind.eq_ignore_ascii_case("voice")
        }) {
            let raw_ref = ev.name.trim();
            if raw_ref.is_empty() {
                continue;
            }
            let trimmed = raw_ref.trim_matches(['\'', '"']);
            let lower = trimmed.to_ascii_lowercase();
            if trimmed.is_empty()
                || trimmed == "*"
                || trimmed == "{*}"
                || matches!(lower.as_str(), "na" | "none" | "stop")
            {
                continue;
            }
            let named_media = project
                .media
                .iter()
                .find(|m| m.name == raw_ref)
                .or_else(|| media_lookup(project, trimmed));
            let raw_file = match named_media
                .and_then(|m| m.s("filepath").or_else(|| m.s("image")))
            {
                Some(fp) => fp.trim().to_string(),
                None => trimmed.to_string(),
            };
            let file_lower = raw_file.to_ascii_lowercase();
            if raw_file.is_empty()
                || matches!(file_lower.as_str(), "na" | "none" | "stop")
            {
                continue;
            }
            let url = pr_pathurl(root, &raw_file);
            // `kind` 是 Echo 时间轴列（se/voice），`voice` 标记星标语音（供 TTS/口型），
            // 星标媒体名仍按 Echo 落在 SE 列，因此轨道以 kind 为准。
            let is_voice = if ev.kind.eq_ignore_ascii_case("voice") {
                true
            } else if ev.kind.eq_ignore_ascii_case("se") {
                false
            } else {
                ev.voice
            };
            let start = ev.frame;
            if !seen_audio.insert((start, raw_ref.to_string(), is_voice)) {
                continue;
            }
            let fallback_dur = timeline
                .stmts
                .iter()
                .find(|st| st.line == ev.line)
                .map(|st| st.end.saturating_sub(st.start).max(1))
                .or_else(|| {
                    real_segs
                        .iter()
                        .find(|s| s.line == ev.line)
                        .map(|s| {
                            s.stmt_end
                                .max(s.end)
                                .saturating_sub(s.stmt_start)
                                .max(1)
                        })
                })
                .unwrap_or(1);
            let dur = audio_duration_frames(root, &raw_file, fps)
                .unwrap_or(fallback_dur)
                .max(1);
            let end = start + dur;
            let clip_name = {
                let base = basename_of(&raw_file);
                if base.is_empty() {
                    trimmed.to_string()
                } else {
                    base
                }
            };
            let lookup_name = named_media
                .map(|m| m.name.as_str())
                .unwrap_or(trimmed);
            if is_voice {
                if tracks.voice {
                let fid = file_id_for(&format!("voice:{}:{}", raw_ref, url));
                let cid = next_clip_id("Voice_clip");
                let label = media_label_color(project, lookup_name, "Violet");
                voice_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
                }
            } else if tracks.se {
                let fid = file_id_for(&format!("se:{}:{}", raw_ref, url));
                let cid = next_clip_id("SE_clip");
                let label = media_label_color(project, lookup_name, "Yellow");
                se_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
            }
        }
    } else {
    let mut seen_dialogue: std::collections::BTreeSet<(usize, u64)> =
        std::collections::BTreeSet::new();
    let mut seen_audio: std::collections::BTreeSet<(u64, String, bool)> =
        std::collections::BTreeSet::new();
    for seg in &real_segs {
        let Some(d) = &seg.dialogue else {
            continue;
        };
        if !seen_dialogue.insert((seg.line, seg.stmt_start)) {
            continue;
        }
        let sounds: Vec<SoundRef> = match statement_for_line(project, seg.line).map(|st| &st.kind) {
            Some(StatementKind::Dialog { sounds, .. }) => sounds.clone(),
            _ => d
                .sound
                .iter()
                .map(|name| SoundRef {
                    name: name.clone(),
                    delay: None,
                    asterisk: None,
                })
                .collect(),
        };
        let stmt_len = seg
            .stmt_end
            .max(seg.end)
            .saturating_sub(seg.stmt_start)
            .max(1);
        let pause = asterisk_pause_for_line(project, seg.line);
        for snd in sounds {
            let raw_ref = snd.name.trim().to_string();
            if raw_ref.is_empty() {
                continue;
            }
            let trimmed = raw_ref.trim_matches(['\'', '"']);
            let lower = trimmed.to_ascii_lowercase();
            if trimmed.is_empty() || matches!(lower.as_str(), "na" | "none" | "stop") {
                continue;
            }
            // Echo: 脚本里写媒体名 -> SE 轨（用定义的媒体文件）；写引号路径 -> Voice 轨。
            let named_media = project
                .media
                .iter()
                .find(|m| m.name == raw_ref)
                .or_else(|| project.media.iter().find(|m| m.name == trimmed));
            let named = named_media.is_some();
            let raw_file = match named_media {
                Some(m) => m
                    .s("filepath")
                    .or_else(|| m.s("image"))
                    .unwrap_or("")
                    .trim()
                    .to_string(),
                None => trimmed.to_string(),
            };
            let file_lower = raw_file.to_ascii_lowercase();
            if raw_file.is_empty()
                || matches!(file_lower.as_str(), "na" | "none" | "stop")
            {
                continue;
            }
            let url = pr_pathurl(root, &raw_file);
            let quoted = raw_ref.starts_with('\'') || raw_ref.starts_with('"');
            let exists = pr_raw_path(root, &raw_file).is_some_and(|p| p.is_file());
            let path_like = quoted
                || trimmed.starts_with('@')
                || trimmed.contains('/')
                || trimmed.contains('\\')
                || trimmed.contains('.')
                || exists;
            let is_voice = !named && path_like;
            let offset = if snd.asterisk.is_some() {
                (pause / 2.0).max(0.0) as u64
            } else {
                snd.delay.unwrap_or(0).min(stmt_len.saturating_sub(1))
            };
            let start = seg.stmt_start + offset;
            if !seen_audio.insert((start, raw_ref.clone(), is_voice)) {
                continue;
            }
            let dur = audio_duration_frames(root, &raw_file, fps)
                .unwrap_or(stmt_len)
                .max(1);
            let end = start + dur;
            let clip_name = {
                let base = basename_of(&raw_file);
                if base.is_empty() {
                    trimmed.to_string()
                } else {
                    base
                }
            };
            let lookup_name = named_media
                .map(|m| m.name.as_str())
                .unwrap_or(trimmed);
            if is_voice {
                if tracks.voice {
                let fid = file_id_for(&format!("voice:{}:{}", raw_ref, url));
                let cid = next_clip_id("Voice_clip");
                let label = media_label_color(project, lookup_name, "Violet");
                voice_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
                }
            } else if tracks.se {
                let fid = file_id_for(&format!("se:{}:{}", raw_ref, url));
                let cid = next_clip_id("SE_clip");
                let label = media_label_color(project, lookup_name, "Yellow");
                se_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
            }
        }
    }
    }
    if tracks.se {
        audio_tracks.push(wrap_audio_track(&se_clips));
    }
    if tracks.voice {
        audio_tracks.push(wrap_audio_track(&voice_clips));
    }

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
        seq = esc(
            sequence_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&project.meta.name)
        ),
        w = timeline.width,
        h = timeline.height,
        vtracks = video_tracks.join("\n"),
        atracks = audio_tracks.join("\n"),
    )
    .pipe_dedup_xml_files()
}

trait DedupXmlFiles {
    fn pipe_dedup_xml_files(self) -> String;
}

impl DedupXmlFiles for String {
    fn pipe_dedup_xml_files(self) -> String {
        dedup_xml_file_refs(&self)
    }
}

/// FCP7 / Premiere Pro `xmeml v4` 要求同一 `file id` 只在首次出现时写完整 `<file>...</file>` 定义，
/// 后续复用必须写 `<file id="..."/>` 引用，否则 Premiere 可能将整条序列判为无效或素材脱机。
fn dedup_xml_file_refs(xml: &str) -> String {
    let mut seen = std::collections::BTreeSet::new();
    let mut out = String::with_capacity(xml.len());
    let mut rest = xml;
    const OPEN: &str = "<file id=\"";
    const CLOSE: &str = "</file>";
    while let Some(pos) = rest.find(OPEN) {
        out.push_str(&rest[..pos]);
        let after_open = &rest[pos + OPEN.len()..];
        let Some(id_end) = after_open.find('"') else {
            out.push_str(&rest[pos..]);
            return out;
        };
        let id = &after_open[..id_end];
        let after_id = &after_open[id_end + 1..];
        if let Some(after_self) = after_id.strip_prefix("/>") {
            out.push_str(OPEN);
            out.push_str(id);
            out.push_str("\"/>");
            rest = after_self;
            continue;
        }
        let Some(close_pos) = after_id.find(CLOSE) else {
            out.push_str(&rest[pos..]);
            return out;
        };
        let block_end = pos + OPEN.len() + id_end + 1 + close_pos + CLOSE.len();
        if seen.insert(id.to_string()) {
            out.push_str(&rest[pos..block_end]);
        } else {
            out.push_str(OPEN);
            out.push_str(id);
            out.push_str("\"/>");
        }
        rest = &rest[block_end..];
    }
    out.push_str(rest);
    out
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
        let src = "[KP]:你好\n<fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n<fx:particle.sakura>:time=(0,0)\n@say KP: 你好\n<wait>:10\n这行谁都不认";
        let p = project_of(src);
        let out = export_echo_safe_rgl(&p);
        let lines: Vec<&str> = out.lines().collect();
        assert!(lines[0].starts_with("# 由摸工坊导出"));
        assert_eq!(lines[1], "[KP]:你好", "回声工坊认得的行原样保留");
        assert_eq!(lines[2], "# [摸工坊扩展] <fx:camera.push>:time=(0,30),amount=(1.2,1.2)");
        assert_eq!(lines[3], "# [摸工坊扩展] <fx:particle.sakura>:time=(0,0)");
        // 语法糖展开成回声工坊认得的标准写法，不再丢功能
        assert_eq!(lines[4], "[KP]:你好", "语法糖展开成回声工坊认得的标准写法");
        assert_eq!(lines[5], "<wait>:10");
        assert_eq!(lines[6], "# [摸工坊扩展] 这行谁都不认");
        // 导出的每一行回声工坊都认得（不再是 Exception）
        let (stmts, _) = crate::syntax::parse_rgl_with_diags(&out);
        assert!(stmts.iter().all(echo_ok), "导出里还有回声工坊不认的行");
    }

    #[test]
    fn script_line_settings_roundtrip_and_drift_guard() {
        let mut doc = crate::project::sample_doc();
        doc.rgl =
            "[KP]:出发\r\n<fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n# [摸工坊行演出 v1] 作者原注".into();
        doc.overrides.lines.clear();
        doc.overrides.lines.insert(
            "1".into(),
            LineOverride {
                id: Some("stable".into()),
                fade: Some(LineFadeSpec {
                    frames: 9,
                    ..Default::default()
                }),
                ..Default::default()
            },
        );
        doc.overrides.markers = vec![TimelineMarker {
            id: "mk-1".into(),
            frame: 42,
            name: "开场".into(),
            color: "#e8b55b".into(),
        }];
        for echo in [true, false] {
            let text = export_doc_script(&doc, echo);
            let (back, n, ov) = restore_doc_script(&text).unwrap();
            assert_eq!(back, doc.rgl);
            assert_eq!(restore_doc_script(&format!("{text}\n")).unwrap().0, doc.rgl);
            assert_eq!(n, usize::from(echo));
            let restored = ov.unwrap();
            assert_eq!(restored.lines, doc.overrides.lines);
            assert_eq!(restored.markers, doc.overrides.markers);
            assert!(restore_doc_script(&text.replace("出发", "另一句")).is_err());
            assert!(restore_doc_script(&text.replacen("v1]", "v3]", 1)).is_err());
        }
    }

    #[test]
    fn editor_text_survives_multiple_round_trips() {
        let src = "#s 秋\n[KP]:出发\n  <fx:video.bg>:time=(0,0),src=@video/file.mp4\n# [摸工坊扩展] 作者的话\n# 由摸工坊导出（备注）\n<at>:time=(0,0),track=2\n\n";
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
        let src = "#s 冬夜\r\n<compose>:name=对碰,time=(0,150),data={\"版本\":1,\"图层\":[]}\r\n[KP]:落幕\n# [摸工坊原注] 测试\r\n#e\r\n";
        for echo in [true, false] {
            let out = export_script_text(src, echo);
            assert_eq!(out.contains("# [摸工坊扩展] <compose>"), echo);
            assert_eq!(restore_rgl(&out).0, src);
        }
    }

    #[test]
    fn restore_brings_the_original_lines_back() {
        let marked = "# 由摸工坊导出（回声工坊兼容：……）\n[KP]:你好\n# [摸工坊扩展] <fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n# 普通注释\n  # [摸工坊扩展]<fx:weather.snow>:amount=(1,1)\r\n";
        let (back, n) = restore_rgl(marked);
        assert_eq!(n, 2);
        assert_eq!(
            back,
            "[KP]:你好\n<fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n# 普通注释\n<fx:weather.snow>:amount=(1,1)\n"
        );
        // 没有标记的文本进出不变
        let plain = "[KP]:一\n# 注释\n<wait>:5\n";
        assert_eq!(restore_rgl(plain), (plain.to_string(), 0));
    }

    #[test]
    fn echo_export_round_trips_losslessly() {
        let src = "#s 第一章\n[KP]:第一句\n<fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n<at>:time=(10,10)\n<fx:fx.shockwave>:time=(0,12)\n<fx:particle.sakura>:time=(0,0)\n<fx:curtain.closeopen>:time=(0,24),mode=eye\n<fx:trans.iris>:time=(0,30)\n<fx:video.bg>:time=(0,0),src=@/video/op.mp4\n<perf>:start,name=雨夜\n[柳在宽]:一起走\n<perf>:end\n[KP]:第二句\n";
        let p = project_of(src);
        let (back, n) = restore_rgl(&export_echo_safe_rgl(&p));
        assert_eq!(n, 9);
        assert_eq!(back, src, "回声工坊剧本重新导入后应与原剧本一字不差");
        // 「兼容模式」的 rgl 导出就是回声工坊剧本
        assert_eq!(export_rgl(&p, true), export_echo_safe_rgl(&p));
        // 普通剧本导出保留全部扩展指令，不加注释
        let native = export_rgl(&p, false);
        assert!(native.contains("<fx:particle.sakura>:time=(0,0)"));
        assert!(!native.contains("[摸工坊扩展]"));
    }

    #[test]
    fn srt_lists_each_line_once_even_when_effects_overlap_it() {
        let p = project_of("[KP]:第一句\n<at>:time=(10,10)\n<fx:fx.shockwave>:time=(0,20)\n[KP]:第二句\n");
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
        let mut p = project_of(
            "#s 第一章\n<background>:BG_Street\n[KP]:第一句{'@/voice/v1.wav';*20}\n[KP]:第二句\n",
        );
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

        // 轨道的先后顺序跟随回声工坊 config.zorder：气泡在下时气泡轨应先于立绘轨。
        let mut behind = p.clone();
        behind.config.zorder = vec![
            "BG2".into(),
            "BG1".into(),
            "Bb".into(),
            "BbS".into(),
            "Am1".into(),
            "Am2".into(),
            "Am3".into(),
            "AmS".into(),
        ];
        let reordered = export_premiere_xml_with_options(&behind, &tl, None, false);
        let bb = reordered.find("Bb_tx_").expect("气泡文字轨");
        let am = reordered.find("AM_clip_").expect("立绘轨");
        assert!(bb < am, "气泡轨应排在立绘轨之前");
    }

    #[test]
    fn premiere_xml_emits_ten_characters_and_eight_persistent_tracks() {
        let names = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
        let mut rgl = String::new();
        for i in 1..=8 {
            rgl.push_str(&format!("<animation>:S{i}\n"));
        }
        for i in 1..=8 {
            rgl.push_str(&format!("<bubble>:B{i}(\"\",\"\")\n"));
        }
        rgl.push_str(&format!("[{}]:十人同屏\n", names.join(",")));
        let mut p = project_of(&rgl);
        let mut media = String::new();
        let mut chars =
            String::from("Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n");
        for (i, name) in names.iter().enumerate() {
            media.push_str(&format!(
                "A{name} = Animation(filepath='@/a{i}.png',pos=({},0))\n",
                i * 100
            ));
            chars.push_str(&format!("{name}\tdefault\tA{name}\tNA\tNA\t0\t0\n"));
        }
        for i in 1..=8 {
            media.push_str(&format!(
                "S{i} = Animation(filepath='@/s{i}.png',pos=({},0))\n\
                 B{i} = Bubble(filepath='@/b{i}.png',pos=({},100))",
                i * 50,
                i * 20
            ));
            if i < 8 {
                media.push('\n');
            }
        }
        p.media = crate::media::parse_media_def(&media).unwrap();
        p.characters = crate::media::parse_char_table_tsv(&chars).unwrap();
        let mut d = Diagnostics::default();
        let tl = crate::timeline::compile(&p, &mut d);
        assert!(d.errors.is_empty(), "{:?}", d.errors);
        let xml = export_premiere_xml_with_options(&p, &tl, None, false);
        let video_tracks = xml.matches("<track TL.SQTrackShy=\"0\"").count();
        assert_eq!(
            video_tracks, 34,
            "10 条 Am 轨 + 8 条 AmS 轨 + 8 个 BbS 槽位各底图/文字 2 轨"
        );
        for needle in [
            "AmS1_clip_",
            "AmS8_clip_",
            "BbS1_clip_",
            "BbS8_clip_",
        ] {
            assert!(xml.contains(needle), "缺少扩展轨片段：{needle}");
        }
        // 默认 zorder 里 Am10 在 Am1 之前发出（从下到上）。
        let deepest = xml.find("<name>癸</name>").expect("第 10 个角色片段");
        let top = xml.find("<name>甲</name>").expect("第 1 个角色片段");
        assert!(deepest < top, "默认 zorder 下 Am10 应先于 Am1 发出");
        let ams1 = xml.find("AmS1_clip_").unwrap();
        let ams8 = xml.find("AmS8_clip_").unwrap();
        assert!(ams1 < ams8, "AmS1…AmS8 按槽位顺序发轨");
    }

    fn clip_block<'a>(xml: &'a str, needle: &str) -> &'a str {
        xml.split("<clipitem ")
            .skip(1)
            .find_map(|part| {
                let block = part.split("</clipitem>").next().unwrap_or(part);
                block.contains(needle).then_some(block)
            })
            .unwrap_or_else(|| panic!("找不到包含 {needle} 的 clipitem"))
    }

    fn temp_media_root(tag: &str) -> std::path::PathBuf {
        let mut dir = std::env::temp_dir();
        dir.push(format!("mw-export-{}-{}", std::process::id(), tag));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn png_header(w: u32, h: u32) -> Vec<u8> {
        let mut v = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        v.extend_from_slice(&13u32.to_be_bytes());
        v.extend_from_slice(b"IHDR");
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0]);
        v
    }

    fn wav_header(seconds: f64) -> Vec<u8> {
        let rate = 48_000u32;
        let channels = 2u16;
        let bits = 16u16;
        let byte_rate = rate * u32::from(channels) * u32::from(bits / 8);
        let data_len = (byte_rate as f64 * seconds) as u32;
        let mut v = Vec::new();
        v.extend_from_slice(b"RIFF");
        v.extend_from_slice(&(36 + data_len).to_le_bytes());
        v.extend_from_slice(b"WAVE");
        v.extend_from_slice(b"fmt ");
        v.extend_from_slice(&16u32.to_le_bytes());
        v.extend_from_slice(&1u16.to_le_bytes());
        v.extend_from_slice(&channels.to_le_bytes());
        v.extend_from_slice(&rate.to_le_bytes());
        v.extend_from_slice(&byte_rate.to_le_bytes());
        v.extend_from_slice(&(channels * bits / 8).to_le_bytes());
        v.extend_from_slice(&bits.to_le_bytes());
        v.extend_from_slice(b"data");
        v.extend_from_slice(&data_len.to_le_bytes());
        v
    }

    #[test]
    fn premiere_xml_uses_background_position_scale_and_dimensions() {
        let root = temp_media_root("bg");
        std::fs::write(root.join("bg.png"), png_header(800, 600)).unwrap();
        let mut p = project_of("<background>:BG\n<wait>:10\n");
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "BG = Background(filepath='@/bg.png',pos=(120,40),scale=0.5,label_color='Lavender')",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);
        assert_eq!(xml.matches("BG_clip_").count(), 1);
        let block = clip_block(&xml, "<name>BG</name>");
        assert!(block.contains("<width>800</width><height>600</height>"), "{block}");
        assert!(block.contains("<value>50.00</value>"), "{block}");
        assert!(
            block.contains("<horiz>-0.80000</horiz><vert>-0.58333</vert>"),
            "背景中心应按 pos/scale/原图尺寸换算：{block}"
        );
    }

    #[test]
    fn premiere_xml_sprite_geometry_anchor_and_curve_keyframes() {
        let root = temp_media_root("sprite");
        std::fs::write(root.join("a.png"), png_header(1000, 800)).unwrap();
        std::fs::write(root.join("b.png"), png_header(500, 1000)).unwrap();
        let mut p = project_of("<animation>:Persp\n[A]:站姿\n[B]:移动\n");
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "Persp = Animation(filepath='@/a.png',pos=(100,50),scale=0.5,label_color='Lavender')\n\
             AAnim = Animation(filepath='@/b.png',pos=(960,1080),height=1000,scale=1.0,anchor='bottom')\n\
             Curve = BezierCurve(pos=(0,0),anchor=[(100,0)],control_left=[(0,0)],control_right=[(0,0)],frame_point=[2],speed_formula='linear')\n\
             BAnim = Animation(filepath='@/a.png',pos=$Curve,scale=0.5)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tAAnim\tNA\t\t0\t0\n\
             B\tdefault\tBAnim\tNA\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);

        // natural（回声语义）：原图像素 × scale，左上角定位；anchor 字段默认 bottom 不应改变 origin。
        let persp = clip_block(&xml, "<name>Persp</name>");
        assert!(persp.contains("<width>1000</width><height>800</height>"), "{persp}");
        assert!(persp.contains("<value>50.00</value>"), "{persp}");
        assert!(
            persp.contains("<horiz>-0.61000</horiz><vert>-0.36250</vert>"),
            "natural 立绘应按左上角定位：{persp}"
        );

        // height（摸工坊内置素材语义）：1000px 高归一化，底部中心锚点。
        let actor = clip_block(&xml, "<name>A</name>");
        assert!(actor.contains("<width>500</width><height>1000</height>"), "{actor}");
        assert!(actor.contains("<value>100.00</value>"), "{actor}");
        assert!(
            actor.contains("<horiz>0.00000</horiz><vert>0.04000</vert>"),
            "bottom-center 锚点应按实际显示尺寸换算：{actor}"
        );

        // BezierCurve：按实际原图/缩放换算每个关键帧坐标，并保留曲线关键帧。
        let mover = clip_block(&xml, "<name>B</name>");
        assert!(mover.matches("<keyframe>").count() >= 2, "{mover}");
        assert!(
            mover.contains("<horiz>-0.71000</horiz><vert>-0.42500</vert>"),
            "曲线首帧应按左上角/原图尺寸换算：{mover}"
        );
        assert!(
            mover.contains("<horiz>-0.61000</horiz><vert>-0.42500</vert>"),
            "曲线末帧应保留并正确换算：{mover}"
        );
    }

    #[test]
    fn premiere_xml_bubble_and_dynamic_bubble_dimensions_and_text_position() {
        let root = temp_media_root("bubble");
        std::fs::write(root.join("bb.png"), png_header(800, 400)).unwrap();
        std::fs::write(root.join("norm.png"), png_header(600, 200)).unwrap();
        let mut p = project_of("[K]:你好#世界\n[N]:静态\n");
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "Txt = Text(fontsize=40,line_limit=20)\n\
             Dyn = DynamicBubble(filepath='@/bb.png',Main_Text=Txt,pos=(100,600),mt_pos=(50,50),mt_end=(250,150),fit_axis='vertical',fill_mode='stretch',line_distance=1.5)\n\
             Norm = Bubble(filepath='@/norm.png',Main_Text=Txt,pos=(20,700),mt_pos=(10,10),scale=0.5)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             K\tdefault\tNA\tDyn\t\t0\t0\n\
             N\tdefault\tNA\tNorm\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);

        // DynamicBubble：fit_axis=vertical 固定宽度=原图宽度，纵向按文本撑开；
        // base 与 text clip 尺寸/中心一致（Echo ExportXML 语义），scale=100。
        let dyn_base = clip_block(&xml, "<name>Dyn</name>");
        assert!(dyn_base.contains("<width>800</width><height>410</height>"), "{dyn_base}");
        assert!(dyn_base.contains("<value>100.00</value>"), "{dyn_base}");
        assert!(
            dyn_base.contains("<horiz>-0.57500</horiz><vert>0.64634</vert>"),
            "{dyn_base}"
        );
        let dyn_text = clip_block(&xml, "你好#世界");
        assert!(dyn_text.contains("<width>800</width><height>410</height>"), "{dyn_text}");
        assert!(dyn_text.contains("<value>100.00</value>"), "{dyn_text}");
        assert!(
            dyn_text.contains("<horiz>-0.57500</horiz><vert>0.64634</vert>"),
            "文字层应与气泡同尺寸/同中心：{dyn_text}"
        );

        // 普通图片气泡：文件尺寸为原图，scale=50%，中心按显示尺寸与原图尺寸换算。
        let norm = clip_block(&xml, "<name>Norm</name>");
        assert!(norm.contains("<width>600</width><height>200</height>"), "{norm}");
        assert!(norm.contains("<value>50.00</value>"), "{norm}");
        assert!(
            norm.contains("<horiz>-1.31667</horiz><vert>1.05000</vert>"),
            "{norm}"
        );
        let norm_tx = clip_block(&xml, "[N] 静态");
        assert!(norm_tx.contains("<width>600</width><height>200</height>"), "{norm_tx}");
        assert!(norm_tx.contains("<value>100.00</value>"), "{norm_tx}");
        assert!(
            norm_tx.contains("<horiz>-1.31667</horiz><vert>1.05000</vert>"),
            "{norm_tx}"
        );
    }

    #[test]
    fn premiere_xml_bubble_text_assets_emit_png_placeholders_and_sequence_name() {
        let mut p = project_of("[K]:你好\n[K]:你好\n");
        p.meta.name = "札幌".into();
        p.media = crate::media::parse_media_def(
            "Txt = Text(fontsize=40,line_limit=20)\n\
             B = Bubble(Main_Text=Txt,pos=(20,700),size=(600,200))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             K\tdefault\tNA\tB\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let (xml, assets) = export_premiere_xml_with_tracks_and_assets(
            &p,
            &tl,
            None,
            false,
            &PremiereTracks::all(),
            Some("札幌-第一期-20261222-182239"),
        );
        assert!(xml.contains("<name>札幌-第一期-20261222-182239</name>"));
        assert!(xml.contains("<pathurl>mw-text://auto_TX_1.png</pathurl>"), "{xml}");
        assert!(!xml.contains("<pathurl></pathurl>"), "文字轨不能留空 pathurl");
        // 同文本同尺寸的两个片段复用同一张 PNG。
        assert_eq!(assets.len(), 1, "{assets:?}");
        let asset = &assets[0];
        assert_eq!(asset.token, "mw-text://auto_TX_1.png");
        assert_eq!(asset.file, "auto_TX_1.png");
        assert!(asset.width > 0 && asset.height > 0);
        assert_eq!(asset.bubble["text"], "你好");
        assert_eq!(asset.bubble["fontSize"], 40.0);
        // 旧的同签名入口仍返回同一份 XML（兼容 CLI/MCP 调用）。
        let plain = export_premiere_xml_with_tracks(
            &p,
            &tl,
            None,
            false,
            &PremiereTracks::all(),
        );
        assert_eq!(plain, xml.replace("札幌-第一期-20261222-182239", "札幌"));
    }

    #[test]
    fn premiere_xml_splits_like_echo_at_breakpoints() {
        let mut p = project_of(
            "<background>:BG\n<animation>:Pers\n<bubble>:PB(\"\",\"常驻\")\n[A]:同一句\n[A]:同一句\n",
        );
        p.media = crate::media::parse_media_def(
            "BG = Background(filepath='@/bg.png',pos=(0,0),scale=1.0)\n\
             Pers = Animation(filepath='@/pers.png',pos=(200,100),scale=0.5)\n\
             AAnim = Animation(filepath='@/a.png',pos=(400,100),scale=0.5)\n\
             PB = Bubble(filepath='@/pb.png',pos=(1450,40),mt_pos=(10,10))\n\
             Bub = Bubble(filepath='@/bb.png',pos=(0,700),mt_pos=(10,10))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tAAnim\tBub\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let merged = export_premiere_xml_with_options(&p, &tl, None, false);
        let split = export_premiere_xml_with_options(&p, &tl, None, true);

        // 非 force：BG/AmS/BbS 跨小节合并；动态 Am/Bb 在每个小节断点切开。
        assert_eq!(merged.matches("BG_clip_").count(), 1);
        assert_eq!(merged.matches("AmS1_clip_").count(), 1);
        assert_eq!(merged.matches("BbS1_clip_").count(), 1);
        assert_eq!(merged.matches("AM_clip_").count(), 2);
        assert_eq!(merged.matches("Bb_clip_").count(), 2);
        assert_eq!(merged.matches("Bb_tx_").count(), 2);

        // force_split_clip：BG/AmS/BbS 在每个小节断点强制切开；动态层数量不变。
        // 放置行本身 0 帧，不产生额外小节断点，只有 2 句台词两个小节。
        assert_eq!(split.matches("BG_clip_").count(), 2);
        assert_eq!(split.matches("AmS1_clip_").count(), 2);
        assert_eq!(split.matches("BbS1_clip_").count(), 2);
        assert_eq!(split.matches("AM_clip_").count(), 2);
        assert_eq!(split.matches("Bb_clip_").count(), 2);
        assert_eq!(split.matches("Bb_tx_").count(), 2);
    }

    #[test]
    fn premiere_xml_audio_offsets_durations_and_named_media_classification() {
        let root = temp_media_root("audio");
        std::fs::write(root.join("v1.wav"), wav_header(1.0)).unwrap();
        std::fs::write(root.join("se1.wav"), wav_header(1.0)).unwrap();
        std::fs::write(root.join("bgm.wav"), wav_header(1.0)).unwrap();
        let mut p = project_of(
            "<BGM>:BGM1\n\
             [A]:这是一句足够长的台词用来测试音频偏移和时长{'@/v1.wav';5}{SE1}\n\
             [A]:第二句星标语音{'@/v1.wav';*20}\n\
             <BGM>:stop\n",
        );
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "SE1 = Audio(filepath='@/se1.wav',label_color='Yellow')\n\
             BGM1 = BGM(filepath='@/bgm.wav',loop=False,label_color='Green')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tNA\tNA\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);
        let dialogs: Vec<&Segment> = tl
            .segments
            .iter()
            .filter(|s| s.kind == "dialog" && s.frames > 0 && s.stmt_start == s.start)
            .collect();
        let s2 = dialogs[1].stmt_start;

        // 命名媒体 -> SE；1 秒 WAV 在 30fps 下为 30 帧，忽略小节 span。
        let se = clip_block(&xml, "<name>se1.wav</name>");
        assert!(se.contains("SE_clip_"), "{se}");
        assert!(se.contains("<start>0</start>"), "{se}");
        assert!(se.contains("<end>30</end>"), "{se}");
        assert!(se.contains("<duration>30</duration>"), "{se}");

        // 引号路径 -> Voice；{;5} 偏移 5 帧，音频长度 30 帧。
        let voice = clip_block(&xml, "<name>v1.wav</name>");
        assert!(voice.contains("Voice_clip_"), "{voice}");
        assert!(voice.contains("<start>5</start>"), "{voice}");
        assert!(voice.contains("<end>35</end>"), "{voice}");
        assert!(voice.contains("<in>0</in>"), "{voice}");
        assert!(voice.contains("<out>30</out>"), "{voice}");

        // 星标语音在 asterisk_pause/2（默认 20/2=10）帧开始。
        assert_eq!(xml.matches("Voice_clip_").count(), 2);
        assert!(
            xml.contains(&format!("<start>{}</start>", s2 + 10)),
            "星标语音应从 asterisk_pause/2 开始\n{xml}"
        );
        assert!(
            xml.contains(&format!("<end>{}</end>", s2 + 40)),
            "星标语音长度应为音频实际长度\n{xml}"
        );

        // BGM loop=false 时按音频实际长度截断（1s=30 帧）。
        let bgm = clip_block(&xml, "<name>bgm.wav</name>");
        assert!(bgm.contains("BGM_clip_"), "{bgm}");
        assert!(bgm.contains("<start>0</start>"), "{bgm}");
        assert!(bgm.contains("<end>30</end>"), "{bgm}");
        assert!(bgm.contains("<duration>30</duration>"), "{bgm}");
    }

    #[test]
    fn audio_duration_reads_ogg_vorbis_granule_and_sample_rate() {
        let root = temp_media_root("ogg-duration");
        // 合成最小 Ogg Vorbis：首页识别头（采样率 44100）+ 末页 granule=88200（2 秒）。
        let mut ogg = Vec::new();
        ogg.extend_from_slice(b"OggS");
        ogg.extend_from_slice(&[0, 2]); // version=0, BOS
        ogg.extend_from_slice(&0u64.to_le_bytes()); // granule
        ogg.extend_from_slice(&1u32.to_le_bytes()); // serial
        ogg.extend_from_slice(&0u32.to_le_bytes()); // seq
        ogg.extend_from_slice(&0u32.to_le_bytes()); // crc
        ogg.push(1); // page_segments
        ogg.push(30); // lacing
        let mut ident = vec![0u8; 30];
        ident[0] = 1;
        ident[1..7].copy_from_slice(b"vorbis");
        ident[11] = 2; // channels
        ident[12..16].copy_from_slice(&44_100u32.to_le_bytes());
        ogg.extend_from_slice(&ident);
        ogg.extend_from_slice(b"OggS");
        ogg.extend_from_slice(&[0, 4]); // version=0, EOS
        ogg.extend_from_slice(&88_200u64.to_le_bytes());
        ogg.extend_from_slice(&1u32.to_le_bytes());
        ogg.extend_from_slice(&1u32.to_le_bytes());
        ogg.extend_from_slice(&0u32.to_le_bytes());
        ogg.push(1);
        ogg.push(4);
        ogg.extend_from_slice(&[0u8; 4]);
        std::fs::write(root.join("bgm.ogg"), &ogg).unwrap();
        assert_eq!(
            audio_duration_frames(Some(&root.to_string_lossy()), "@/bgm.ogg", 30),
            Some(60),
            "2 秒 Vorbis @30fps 应为 60 帧"
        );
    }

    #[test]
    fn premiere_xml_audio_consumes_timeline_events_for_deferred_bgm_and_star_se() {
        let root = temp_media_root("audio-events");
        std::fs::write(root.join("v1.wav"), wav_header(1.0)).unwrap();
        std::fs::write(root.join("se1.wav"), wav_header(1.0)).unwrap();
        std::fs::write(root.join("bgm.wav"), wav_header(1.0)).unwrap();
        let mut p = project_of(
            "[A]:开场{'@/v1.wav';3}\n\
             <BGM>:M\n\
             [A]:第二句{SE1;*1}\n",
        );
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "SE1 = Audio(filepath='@/se1.wav')\n\
             M = BGM(filepath='@/bgm.wav',loop=True)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tNA\tNA\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let d2 = tl
            .segments
            .iter()
            .find(|s| s.line == 3 && s.frames > 0 && s.stmt_start == s.start)
            .unwrap();
        let bgm_event = tl
            .audio
            .iter()
            .find(|e| e.kind == "bgm")
            .expect("延迟 BGM 事件");
        assert_eq!(bgm_event.frame, d2.stmt_start);
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);

        // BGM 在下一个占时间小节才开始（Echo BGM_queue），而不是在 <BGM> 行所在的上一段。
        // loop=True 的 1 秒 WAV 按真实时长拆成连续片段，最后一段正好收在序列结尾。
        let bgm_blocks: Vec<&str> = xml
            .split("<clipitem ")
            .skip(1)
            .filter_map(|part| {
                let block = part.split("</clipitem>").next().unwrap_or(part);
                (block.contains("<name>bgm.wav</name>") && block.contains("BGM_clip_"))
                    .then_some(block)
            })
            .collect();
        assert!(bgm_blocks.len() >= 2, "循环 BGM 应拆成多段：{bgm_blocks:?}");
        let mut cursor = d2.stmt_start;
        for (i, bgm) in bgm_blocks.iter().enumerate() {
            let start_txt = format!("<start>{cursor}</start>");
            assert!(bgm.contains(&start_txt), "BGM 片段应首尾相接：{bgm}");
            let end = cursor + 30;
            let expect_end = if i + 1 == bgm_blocks.len() {
                tl.total_frames
            } else {
                end
            };
            assert!(bgm.contains(&format!("<end>{expect_end}</end>")), "{bgm}");
            assert!(
                bgm.contains(&format!("<duration>{}</duration>", expect_end - cursor)),
                "{bgm}"
            );
            cursor = expect_end;
        }
        assert_eq!(cursor, tl.total_frames);

        // 星标媒体名：AudioEvent.kind=se、voice=true；Echo 仍放在 SE 轨。
        let se = clip_block(&xml, "<name>se1.wav</name>");
        assert!(se.contains("SE_clip_"), "{se}");
        assert!(se.contains(&format!("<start>{}</start>", d2.stmt_start + 10)), "{se}");
        assert!(se.contains("<duration>30</duration>"), "{se}");

        // 普通引号路径 delay=3 走 Voice 轨。
        let voice = clip_block(&xml, "<name>v1.wav</name>");
        assert!(voice.contains("Voice_clip_"), "{voice}");
        assert!(voice.contains("<start>3</start>"), "{voice}");
    }

    #[test]
    fn premiere_xml_track_selection_filters_groups() {
        let mut p = project_of(
            "<background>:BG_Street\n\
             <animation>:Persp\n\
             <bubble>:PB(\"\",\"常驻\")\n\
             <BGM>:M\n\
             [A]:第一句{'@/voice/v1.wav';*20}{SE1}\n",
        );
        p.source.root = Some("C:\\Workshop\\Proj".into());
        p.media = crate::media::parse_media_def(
            "BG_Street = Background(filepath='@/bg/street.png',pos=(0,0))\n\
             Persp = Animation(filepath='@/sp/p.png',pos=(100,100))\n\
             AAnim = Animation(filepath='@/sp/a.png',pos=(300,100))\n\
             PB = Bubble(filepath='@/bb/pb.png',pos=(1450,40),mt_pos=(10,10))\n\
             Bub = DynamicBubble(filepath='@/bb/dyn.png',pos=(100,800),mt_pos=(50,50),mt_end=(250,150))\n\
             M = BGM(filepath='@/bgm.mp3',loop=True)\n\
             SE1 = Audio(filepath='@/se.wav')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tAAnim\tBub\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());

        let by_keys = |keys: &[&str]| {
            let owned: Vec<String> = keys.iter().map(|s| s.to_string()).collect();
            let sel = PremiereTracks::from_keys(&owned).unwrap();
            export_premiere_xml_with_tracks(&p, &tl, p.source.root.as_deref(), false, &sel)
        };
        let all = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);
        let same = by_keys(&["bg", "am", "ams", "bb", "bb_tx", "bgm", "se", "voice"]);
        assert_eq!(all, same, "全选轨道必须与历史默认导出完全一致");

        let bg_only = by_keys(&["bg"]);
        assert!(bg_only.contains("BG_clip_"));
        for needle in ["AM_clip_", "AmS", "Bb", "BGM_clip_", "SE_clip_", "Voice_clip_"] {
            assert!(!bg_only.contains(needle), "只选背景时不应出现 {needle}");
        }
        assert_eq!(bg_only.matches("<track TL.SQTrackShy=\"0\"").count(), 1);
        assert_eq!(bg_only.matches("<track TL.SQTrackAudio").count(), 0);

        let sprites = by_keys(&["am"]);
        assert!(sprites.contains("AM_clip_"));
        assert!(!sprites.contains("BG_clip_"));
        assert!(!sprites.contains("Bb"));
        assert_eq!(sprites.matches("<track TL.SQTrackShy=\"0\"").count(), 1);
        assert_eq!(sprites.matches("<track TL.SQTrackAudio").count(), 0);

        let bubble_text = by_keys(&["bb_tx"]);
        assert!(bubble_text.contains("Bb_tx_"));
        assert!(bubble_text.contains("BbS1_tx_"));
        assert!(!bubble_text.contains("Bb_clip_"));
        assert!(!bubble_text.contains("BG_clip_"));

        let audio = by_keys(&["bgm", "se", "voice"]);
        assert!(audio.contains("BGM_clip_"));
        assert!(audio.contains("SE_clip_"));
        assert!(audio.contains("Voice_clip_"));
        assert_eq!(
            audio.matches("<track TL.SQTrackShy=\"0\"").count(),
            0,
            "只选音频时不应回退生成视频轨"
        );
        assert_eq!(audio.matches("<track TL.SQTrackAudio").count(), 3);

        let bgm_only = by_keys(&["bgm"]);
        assert!(bgm_only.contains("BGM_clip_"));
        assert_eq!(bgm_only.matches("<track TL.SQTrackAudio").count(), 1);
        assert!(!bgm_only.contains("SE_clip_") && !bgm_only.contains("Voice_clip_"));

        assert!(PremiereTracks::from_keys(&[]).is_err());
        assert!(PremiereTracks::from_keys(&["unknown".into()]).is_err());
        let partial = PremiereTracks::from_keys(&["BG".into(), " am ".into()]).unwrap();
        assert!(partial.bg && partial.am && !partial.ams && !partial.bgm);
    }

    #[test]
    fn premiere_xml_encodes_unicode_spaces_and_dedups_file_refs() {
        let mut p = project_of(
            "<background>:BG\n\
             [A]:第一句\n\
             <background>:BG2\n\
             [A]:中间一句\n\
             <background>:BG\n\
             [A]:第二句\n",
        );
        p.source.root = Some("D:\\测试 工程\\札幌".into());
        p.media = crate::media::parse_media_def(
            "BG = Background(filepath='@/背景 图/旅馆 大厅&休息区.jpg',pos=(0,0))\n\
             BG2 = Background(filepath='@/背景 图/走廊#1.png',pos=(0,0))\n\
             AAnim = Animation(filepath='@/立绘/崔 允.png',pos=(100,100))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tAAnim\tNA\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), true);
        let pathurls: Vec<&str> = xml
            .split("<pathurl>")
            .skip(1)
            .filter_map(|s| s.split("</pathurl>").next())
            .collect();
        assert!(!pathurls.is_empty(), "expected pathurl tags");
        assert!(pathurls.iter().all(|u| !u.contains(' ') && u.is_ascii()), "all pathurl values must be ASCII percent-encoded: {pathurls:?}");
        assert!(pathurls.iter().any(|u| u.contains("file://localhost/D%3a/") && u.contains("%20") && u.contains("%26")), "missing encoded spaces/ampersand: {pathurls:?}");
        assert!(pathurls.iter().any(|u| u.contains("%231.png")), "# must be percent-encoded: {pathurls:?}");
        assert!(xml.contains("<name>旅馆 大厅&amp;休息区.jpg</name>"), "display name must be decoded and escaped exactly once");
        assert!(!xml.contains("&amp;amp;"), "must not double-escape XML entities");
        // BG 出现两次，file_1 只能有一个完整定义，第二次必须是自闭合引用 <file id="file_1"/>
        let full_defs = xml.matches("<file id=\"file_1\">").count();
        let refs = xml.matches("<file id=\"file_1\"/>").count();
        assert_eq!(full_defs, 1, "file_1 must be defined exactly once");
        assert!(refs >= 1, "subsequent reuse of file_1 must emit self-closing reference");
    }
}
