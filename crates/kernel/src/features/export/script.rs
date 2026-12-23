//! 剧本与回声兼容导出：语句拼写、扩展行注释/还原、行演出元数据往返。
use super::*;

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
pub(super) fn echo_ok(s: &Statement) -> bool {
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
