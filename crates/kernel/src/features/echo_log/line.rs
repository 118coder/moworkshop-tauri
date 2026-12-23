//! 行级解析入口：按原版 `parser()` 分支顺序分发，并负责行切分与星标计数。
use super::sections::{
    dialog_section, dice_section, hitpoint_section, move_section, place_section, py_int,
    set_section, table_section,
};
use super::types::RglSection;

/// 单行 -> section（严格按原版 `parser()` 的分支顺序）
fn section_of(line: &str) -> Result<RglSection, String> {
    if line.is_empty() {
        return Ok(RglSection::Blank);
    }
    let first = line.chars().next().unwrap();
    if first == '#' {
        return Ok(RglSection::Comment {
            content: line[1..].to_string(),
        });
    }
    if first == '[' && line.contains(']') {
        return dialog_section(line);
    }
    if line.starts_with("<background>")
        || line.starts_with("<animation>")
        || line.starts_with("<bubble>")
    {
        return place_section(line);
    }
    if line.starts_with("<set:") && line.contains(">:") {
        return set_section(line);
    }
    if line.starts_with("<move:") && line.contains(">:") {
        return move_section(line);
    }
    if line.starts_with("<table:") && line.contains(">:") {
        return table_section(line);
    }
    if line.starts_with("<BGM>:") || line.starts_with("<bgm>:") {
        return Ok(RglSection::Music {
            value: line[6..].to_string(),
        });
    }
    if let Some(object) = line.strip_prefix("<clear>:") {
        return Ok(RglSection::Clear {
            object: object.to_string(),
        });
    }
    if line.starts_with("<hitpoint>:") {
        return hitpoint_section(line);
    }
    if line.starts_with("<dice>:") {
        return dice_section(line);
    }
    if let Some(rest) = line.strip_prefix("<wait>:") {
        let time = py_int(rest).ok_or_else(|| format!("InvWaitArg: {}", rest))?;
        return Ok(RglSection::Wait {
            time: time.max(0) as u64,
        });
    }
    Err(format!("UnrecLine: {}", line))
}

/// 单行解析；失败时按原版 `allowed_exception=True` 的语义产出 `Exception`。
pub fn parse_line_section(line: &str) -> RglSection {
    match section_of(line) {
        Ok(s) => s,
        Err(info) => RglSection::Exception {
            info,
            content: line.to_string(),
        },
    }
}

/// 整份剧本解析（原版：`script.rstrip('\n').split('\n')`，逐行保持行号稳定）。
pub fn parse_sections(text: &str) -> Vec<RglSection> {
    split_lines(text)
        .into_iter()
        .map(parse_line_section)
        .collect()
}

/// 原版的行切分（只去掉行尾的 `\n`，不 trim 行内空白，保留空行与 CR）。
pub fn split_lines(text: &str) -> Vec<&str> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let body = text.trim_end_matches('\n');
    if body.is_empty() {
        vec![""]
    } else {
        body.split('\n').collect()
    }
}

/// 原版 `asterisk_counter`：需要语音合成的行数（含 `{*}` 的对话行）。
pub fn asterisk_counter(sections: &[RglSection]) -> usize {
    sections
        .iter()
        .filter(|s| match s {
            RglSection::Dialog { sound_set, .. } => sound_set.iter().any(|(k, _)| k == "{*}"),
            _ => false,
        })
        .count()
}
