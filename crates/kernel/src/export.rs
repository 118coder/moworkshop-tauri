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

/// Premiere/FCP7 导入用的基础 XML（每个段一条视频剪辑占位，音轨两条）
pub fn export_premiere_xml(project: &Project, timeline: &Timeline) -> String {
    let mut out = String::new();
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE xmeml>\n");
    out.push_str(&format!(
        "<xmeml version=\"4\"><sequence><name>{}</name><duration>{}</duration>",
        esc(&project.meta.name),
        timeline.total_frames
    ));
    out.push_str(&format!("<rate><timebase>{}</timebase><ntsc>FALSE</ntsc></rate><width>{}</width><height>{}</height>", timeline.fps, timeline.width, timeline.height));
    out.push_str("<media><video>\n");
    for (i, seg) in timeline.segments.iter().enumerate() {
        if seg.frames == 0 {
            continue;
        }
        out.push_str(&format!(
            "<clipitem id=\"clip{}\"><name>{}</name><duration>{}</duration><start>{}</start><end>{}</end><in>0</in><out>{}</out></clipitem>\n",
            i, esc(&seg.label), seg.frames, seg.start, seg.end, seg.frames.saturating_sub(1)
        ));
    }
    out.push_str("</video></media></sequence></xmeml>\n");
    out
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
}
