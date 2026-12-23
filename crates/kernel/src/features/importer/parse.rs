//! 聊天日志与对白稿解析。
use super::clean::{clean_speech, remove_emojis, speech_to_rgl};
use super::format::{header, ChatLine, LogFormat, Story};
use crate::error::{EfError, EfResult};
use std::collections::{BTreeSet, HashMap};
use super::format::LogFormat::*;

pub fn parse_story(text: &str, fmt: LogFormat) -> EfResult<Story> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let err = |s: &str| EfError::new("E_IMPORT", s);
    if text.len() > 4 * 1024 * 1024 || text.contains('\0') {
        return Err(err("请使用不超过 4 MiB 的 UTF-8 文本，不含空字节"));
    }
    // Echo StoryImporter.load：先 remove_emojis 再按行解析。
    let cleaned = remove_emojis(text);
    let text = cleaned.as_str();
    let fmt = if fmt == Auto {
        text.lines()
            .find_map(|s| header(s.trim(), Auto).map(|v| v.0))
            .unwrap_or(Plain)
    } else {
        fmt
    };
    let mut ids: HashMap<String, (String, String)> = HashMap::new();
    let mut used = BTreeSet::new();
    let mut warnings = vec![];
    let mut lines: Vec<ChatLine> = vec![];
    let mut heads = 0;
    let mut skipped = 0;
    let mut renamed = 0;
    let mut aliases = 0;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if lines.len() >= 50000 {
            return Err(err("发言超过 50000 条，请分批导入"));
        }
        if let Some((_, c)) = header(line, fmt) {
            heads += 1;
            let raw_name = c["n"].trim();
            let name = if fmt == RGLoid {
                raw_name
                    .split(['.', '(', '（'])
                    .next()
                    .unwrap()
                    .trim()
            } else {
                raw_name
            };
            // Echo StoryImporter.parse_struct：Rendered 的 ID 与 name 都是 `$3`（姓名，
            // 不是括号里的旧 id）；括号内 id 仅被正则吞掉，不参与身份归并。
            let id = if fmt == Rendered {
                format!("n:{name}")
            } else if let Some(v) = c.name("id") {
                format!("id:{}", &v.as_str()[1..v.as_str().len() - 1])
            } else {
                format!("n:{name}")
            };
            let (speaker, original) = ids.entry(id).or_insert_with(|| {
                let clean: String = name
                    .chars()
                    .map(|c| if c.is_alphanumeric() { c } else { '_' })
                    .take(40)
                    .collect();
                let base = match clean.trim_matches('_') {
                    "" => "未署名",
                    v => v,
                };
                let mut unique = base.to_string();
                let mut n = 1;
                while !used.insert(unique.clone()) {
                    n += 1;
                    unique = format!("{base}_{n}")
                }
                if unique != name {
                    renamed += 1
                }
                (unique, name.to_string())
            });
            if original != name {
                aliases += 1
            }
            if used.len() > 512 {
                return Err(err("角色超过 512 名，请检查格式或分批导入"));
            }
            lines.push(ChatLine {
                speaker: speaker.clone(),
                text: c.name("s").map_or("", |s| s.as_str().trim()).into(),
                time: c
                    .name("t")
                    .map(|t| t.as_str().trim().to_string())
                    .filter(|s| !s.is_empty()),
            });
        } else if fmt == RGLoid {
            skipped += 1
        } else if fmt == Plain
            || lines.is_empty()
            || (fmt == Dialogue
                && !lines.last().unwrap().text.is_empty()
                && !raw.starts_with(char::is_whitespace))
        {
            used.insert("旁白".into());
            ids.entry("n:旁白".into())
                .or_insert_with(|| ("旁白".into(), "旁白".into()));
            if used.len() > 512 {
                return Err(err("角色超过 512 名，请检查格式或分批导入"));
            }
            lines.push(ChatLine {
                speaker: "旁白".into(),
                text: line.into(),
                time: None,
            });
        } else if let Some(last) = lines.last_mut() {
            if !last.text.is_empty() {
                last.text.push('\n')
            }
            last.text.push_str(line)
        }
    }
    if fmt != Plain && heads == 0 {
        return Err(err("未找到对应格式的发言头，请换用自动识别或逐行旁白"));
    }
    let before = lines.len();
    lines.retain(|v| !v.text.is_empty());
    if lines.is_empty() {
        return Err(err("没有可用正文，请输入发言内容"));
    }
    if before != lines.len() {
        warnings.push(format!("略过 {} 条无正文发言", before - lines.len()))
    }
    if renamed > 0 {
        warnings.push(format!("已为 {renamed} 个重名或特殊名字生成唯一角色名"))
    }
    if aliases > 0 {
        warnings.push(format!("{aliases} 条改名发言沿用同一账号首次出现的名字"))
    }
    if fmt == RGLoid {
        warnings.push(format!(
            "仅提取主说话人与对白，省略差分、声音及 {skipped} 行非对白；完整剧本请用三件套导入"
        ))
    }
    if lines
        .iter()
        .any(|l| speech_to_rgl(&l.text) != clean_speech(&l.text))
    {
        warnings.push("为避免误执行指令，正文中的剧本符号已转为全角或空格".into())
    }
    Ok(Story {
        format: fmt,
        lines,
        warnings,
    })
}
pub fn parse_log(text: &str, fmt: LogFormat) -> EfResult<Vec<ChatLine>> {
    Ok(parse_story(text, fmt)?.lines)
}
