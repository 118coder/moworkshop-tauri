//! 对白角色框、行内气泡与音效/文字效果剥离。
use super::*;

static_re!(re_char, r"^([\w\ ]+)(?:\((\d*)\))?(?:\.(\w+))?$");
static_re!(
    re_bubble_inline,
    r#"^([\w ]+)\(\s*"(.*?)"\s*,\s*"(.*?)"\s*,?\s*(<[\w=]+>)?\s*\)$"#
);

pub(super) fn parse_char_refs(s: &str) -> EfResult<Vec<CharacterRef>> {
    let mut out = vec![];
    for part in s.split(',') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        let caps = re_char()
            .captures(part)
            .ok_or_else(|| EfError::new("E_CHAR", format!("无法解析角色框内容: {}", part)))?;
        let name = caps.get(1).unwrap().as_str().trim().to_string();
        let alpha = caps.get(2).and_then(|m| {
            if m.as_str().is_empty() {
                None
            } else {
                m.as_str().parse().ok()
            }
        });
        let subtype = caps.get(3).map(|m| m.as_str().to_string());
        out.push(CharacterRef {
            name,
            subtype,
            alpha,
        });
    }
    if out.is_empty() {
        Err(EfError::new("E_CHAR", "空角色框"))
    } else if out.len() > MAX_DYNAMIC_CHARACTERS {
        // 原版回声工坊只有 Am1/Am2/Am3（超过 3 个报 2muchChara）；
        // 摸工坊把同屏角色扩展到最多 10 个（Am1…Am10），仍按角色槽位逐人绘制，
        // 不会把超出 3 人的角色偷换成常驻立绘。
        Err(EfError::new(
            "E_CHAR_MAX",
            format!(
                "一行最多 {} 个角色（支持 Am1–Am{} 槽位），收到 {} 个",
                MAX_DYNAMIC_CHARACTERS,
                MAX_DYNAMIC_CHARACTERS,
                out.len()
            ),
        ))
    } else {
        Ok(out)
    }
}

/// 从文本尾巴剥离所有 `{...}` 音效框。返回 (纯文本, 音效列表)。
pub(super) fn strip_sounds(text: &str) -> (String, Vec<SoundRef>) {
    let mut rest = text.to_string();
    let mut sounds = vec![];
    loop {
        let trimmed = rest.trim_end();
        if !trimmed.ends_with('}') {
            break;
        }
        let Some(open) = trimmed.rfind('{') else {
            break;
        };
        if let Ok(s) = parse_sound(&trimmed[open..]) {
            sounds.push(s);
            rest = trimmed[..open].to_string();
        } else {
            break;
        }
    }
    sounds.reverse();
    (rest.trim_end().to_string(), sounds)
}

/// 从文本尾巴剥离文本效果 `<...>`
pub(super) fn strip_text_effect(text: &str) -> (String, Option<MethodSpec>) {
    let trimmed = text.trim_end();
    if trimmed.ends_with('>') {
        if let Some(open) = trimmed.rfind('<') {
            if let Ok(Some(m)) = parse_method(&trimmed[open..]) {
                return (trimmed[..open].trim_end().to_string(), Some(m));
            }
        }
    }
    (text.to_string(), None)
}

pub(super) fn parse_inline_bubble(s: &str, diag: &mut Diagnostics, line: usize) -> Option<InlineBubble> {
    let s = s.trim();
    // 允许全角引号兼容
    // 只统一引号；不替换中文逗号（中文文本里逗号是正文内容，不能改）
    let normalized = s.replace(['“', '”'], "\"");
    let caps = re_bubble_inline().captures(&normalized)?;
    let te = caps
        .get(4)
        .and_then(|m| parse_method(m.as_str()).ok())
        .flatten();
    let _ = (diag, line);
    Some(InlineBubble {
        name: caps.get(1)?.as_str().trim().to_string(),
        header: caps.get(2)?.as_str().to_string(),
        main: caps.get(3)?.as_str().to_string(),
        text_effect: te,
    })
}
