//! 剧本解析入口：语法糖展开、整份 .rgl 解析与单行解析桥接。
use super::*;

/// 把 EchoForge 新增的低门槛语法糖展开成回声工坊标准语法。
/// 只做行首展开，不碰正文；因此既有剧本完全不受影响。
pub fn expand_sugar(text: &str) -> String {
    text.lines()
        .map(expand_sugar_line)
        .collect::<Vec<_>>()
        .join("\n")
}

/// 单行的语法糖展开（`expand_sugar` 的行级实现）。
pub fn expand_sugar_line(line: &str) -> String {
    let t = line.trim_start();
    if let Some(rest) = t.strip_prefix("@say ") {
        // @say 角色: 文本  ->  [角色]:文本
        if let Some((who, what)) = rest.split_once(':') {
            format!("[{}]:{}", who.trim(), what.trim_start())
        } else {
            line.to_string()
        }
    } else if let Some(rest) = t.strip_prefix("@bg ") {
        format!("<background>:{}", rest.trim())
    } else if let Some(rest) = t.strip_prefix("@wait ") {
        format!("<wait>:{}", rest.trim())
    } else if let Some(rest) = t.strip_prefix("@bgm ") {
        format!("<BGM>:{}", rest.trim())
    } else {
        line.to_string()
    }
}

/// 解析整份 .rgl。非致命错误进 diagnostics，尽量继续解析后续行。
///
/// 每行同时产出两份视图：
/// - `Statement::echo`：原版 `RplGenLog.parser()` 的 section dict（逐字段保真，见 `echo_log`）；
/// - `Statement::kind`：编译期 IR，供 `timeline` 消费（取值更宽松，便于诊断与渲染）。
pub fn parse_rgl_with_diags(text: &str) -> (Vec<Statement>, Diagnostics) {
    let mut out = vec![];
    let mut diag = Diagnostics::default();
    // 清除 UTF-8 BOM；行切分与原版一致（只去掉行尾 \n，空行保留）
    let lines = crate::echo_log::split_lines(text);
    for (idx, raw_line) in lines.into_iter().enumerate() {
        out.push(parse_script_line(raw_line, idx + 1, &mut diag));
    }
    (out, diag)
}

/// 全量与预览共用同一个行解析器，保留绝对行号、原版 section 和语法糖。
pub(crate) fn parse_script_line(raw_line: &str, line_no: usize, diag: &mut Diagnostics) -> Statement {
    let expanded = expand_sugar_line(raw_line);
    let raw = expanded.trim_end_matches('\r').to_string();
    // 原版视角：不 trim 行内空白
    let visual = sound_header(&expanded);
    let view = visual.as_deref().unwrap_or(&expanded);
    let echo = crate::echo_log::parse_line_section(view);
    let t = view.trim();
    let kind = match parse_line(t, diag, line_no) {
        Ok(k) => k,
        Err(e) => {
            diag.error(e.at(line_no));
            // 出错的行保留为注释，保证行号不漂移（重要：结构键用绝对行号）
            StatementKind::Comment {
                text: raw.clone(),
                section: None,
            }
        }
    };
    Statement {
        line: line_no,
        raw,
        kind,
        echo: Some(echo),
    }
}

pub fn parse_rgl(text: &str) -> EfResult<Vec<Statement>> {
    let (stmts, diag) = parse_rgl_with_diags(text);
    if let Some(e) = diag.errors.into_iter().next() {
        Err(e)
    } else {
        Ok(stmts)
    }
}
