//! 回声工坊字段级解析：角色、效果、音效、气泡与位置值表达式。
use super::types::{
    RglAsterisk, RglBubble, RglCharactor, RglDur, RglMap, RglMethod, RglSoundEff, RglSoundEntry,
    RglValue,
};
use super::regexes::{
    re_asterisk, re_bubble, re_characor, re_list_split, re_modify, re_sound_simple,
    re_value_ident, re_value_instance, re_value_list, re_value_num, re_value_str,
    re_value_subscript,
};
use crate::model::MAX_DYNAMIC_CHARACTERS;

pub(super) fn g<'a>(c: &regex::Captures<'a>, i: usize) -> &'a str {
    c.get(i).map(|m| m.as_str()).unwrap_or("")
}

/// `charactor_parser`：`[角色1,角色2.差分]` 的内部内容 -> 有序字典。
/// 摸工坊把同屏上限从原版 3 人放宽到 10 人（Am1…Am10），超过仍报 `2muchChara`。
pub(super) fn charactor_parser(cr: &str) -> Result<RglMap<RglCharactor>, String> {
    let all: Vec<regex::Captures> = re_characor().captures_iter(cr).collect();
    if all.len() > MAX_DYNAMIC_CHARACTERS {
        return Err("2muchChara".to_string());
    }
    let mut out = Vec::new();
    for (k, c) in all.iter().take(MAX_DYNAMIC_CHARACTERS).enumerate() {
        let name = g(c, 1).to_string();
        let alpha_raw = g(c, 2);
        let sub_raw = if g(c, 3).is_empty() {
            None
        } else {
            Some(g(c, 3).to_string())
        };
        let alpha = if alpha_raw.is_empty() {
            None
        } else {
            // 去掉首尾括号
            let inner = &alpha_raw[1..alpha_raw.len() - 1];
            Some(
                inner
                    .parse::<i64>()
                    .map_err(|_| format!("alpha 非数字: {}", alpha_raw))?,
            )
        };
        let subtype = match sub_raw {
            None => "default".to_string(),
            Some(s) => s[1..].to_string(), // 去除首字符 '.'
        };
        out.push((
            k.to_string(),
            RglCharactor {
                name,
                subtype,
                alpha,
            },
        ));
    }
    Ok(out)
}

/// 原版 `method_parser`：`''` -> default/default；`<m>`/`<m=30>` -> 具体值
pub(super) fn method_parser(method: &str) -> Result<RglMethod, String> {
    if method.is_empty() {
        return Ok(RglMethod {
            method: "default".to_string(),
            method_dur: RglDur::Default,
        });
    }
    let c = re_modify()
        .captures(method)
        .ok_or_else(|| format!("无法解析效果: {}", method))?;
    let name = g(&c, 1).to_string();
    let dur_raw = g(&c, 2);
    let method_dur = if dur_raw.is_empty() {
        RglDur::Default
    } else {
        RglDur::Frames(
            dur_raw[1..]
                .parse::<u64>()
                .map_err(|_| format!("效果时长非数字: {}", dur_raw))?,
        )
    };
    Ok(RglMethod {
        method: name,
        method_dur,
    })
}

/// 原版 `sound_parser`：`{音效;30}` / `{音效;*50}` / `{*语音}` / `{音效;*}`
pub(super) fn sound_parser(sound: &str) -> Result<RglMap<RglSoundEntry>, String> {
    let mut out: RglMap<RglSoundEntry> = Vec::new();
    if sound.is_empty() {
        return Ok(out);
    }
    // 星标列表
    let ast: Vec<regex::Captures> = re_asterisk().captures_iter(sound).collect();
    if ast.len() > 1 {
        return Err("2muchAster".to_string());
    }
    if let Some(c) = ast.first() {
        let head = g(c, 1); // `音效;` 或 ``（Rust 的 0 号组是整个匹配，对应原版 1 号组）
        let tail = g(c, 2); // `50` / `abc` / ``
        let snd = if head.is_empty() {
            None
        } else {
            Some(head[..head.len() - 1].to_string())
        };
        let mut time = None;
        let mut specified_speech = None;
        if !tail.is_empty() {
            match tail.parse::<f64>() {
                Ok(t) => time = Some(t),
                Err(_) => {
                    if snd.is_none() {
                        // 指定发言内容：{*abc}
                        specified_speech = Some(tail.to_string());
                    }
                }
            }
        }
        let entry = RglAsterisk {
            sound: snd,
            time,
            specified_speech,
        };
        let key = if entry.sound.is_none() || entry.time.is_none() {
            "{*}"
        } else {
            "*"
        };
        out.push((key.to_string(), RglSoundEntry::Asterisk(entry)));
    }
    // 普通音效（不含 '*' 的框）
    for (k, c) in re_sound_simple().captures_iter(sound).enumerate() {
        let whole = g(&c, 0);
        let inner = &whole[1..whole.len() - 1];
        let entry = if inner.contains(';') {
            let parts: Vec<&str> = inner.split(';').collect();
            if parts.len() != 2 {
                return Err(format!("音效框分号过多: {}", whole));
            }
            RglSoundEff {
                sound: parts[0].to_string(),
                delay: parts[1].trim().parse::<u64>().unwrap_or(0),
            }
        } else {
            RglSoundEff {
                sound: inner.to_string(),
                delay: 0,
            }
        };
        out.push((k.to_string(), RglSoundEntry::Eff(entry)));
    }
    Ok(out)
}

/// 原版 `bubble_parser`：`Bubble("header","main",<w2w=1>)`
pub(super) fn bubble_parser(exp: &str) -> Result<RglBubble, String> {
    let c = re_bubble()
        .captures(exp)
        .ok_or_else(|| format!("气泡表达式无法解析: {}", exp))?;
    Ok(RglBubble {
        bubble: g(&c, 1).to_string(),
        header_text: g(&c, 2).to_string(),
        main_text: g(&c, 3).to_string(),
        tx_method: method_parser(g(&c, 4))?,
    })
}

/// 原版 `MediaDef.value_parser`（数值/字符串/列表/下标/常量/名字）
pub(super) fn value_parser(value: &str) -> Result<RglValue, String> {
    if re_value_num().is_match(value) {
        if value.contains('.') {
            return value
                .parse::<f64>()
                .map(RglValue::Float)
                .map_err(|_| format!("InvExp: {}", value));
        }
        return value
            .parse::<i64>()
            .map(RglValue::Int)
            .map_err(|_| format!("InvExp: {}", value));
    }
    if re_value_str().is_match(value) {
        return Ok(RglValue::Str(value[1..value.len() - 1].to_string()));
    }
    if re_value_list().is_match(value) {
        return list_parser(&value[1..value.len() - 1]);
    }
    if re_value_instance().is_match(value) {
        // 原版会走 instance_parser；本模块未迁移，按解析失败处理（见模块文档）。
        return Err(format!("未支持的实例化表达式: {}", value));
    }
    if re_value_subscript().is_match(value) {
        let c = re_value_subscript().captures(value).unwrap();
        let name = c.get(1).map(|m| m.as_str()).unwrap_or("");
        let idx = c.get(2).map(|m| m.as_str()).unwrap_or("");
        return subscript(name, idx);
    }
    match value {
        "False" => return Ok(RglValue::Bool(false)),
        "True" => return Ok(RglValue::Bool(true)),
        "None" => return Ok(RglValue::Null),
        _ => {}
    }
    if re_value_ident().is_match(value)
        && !value.is_empty()
        && !value.chars().next().unwrap().is_ascii_digit()
    {
        return Ok(RglValue::Str(format!("${}", value)));
    }
    Err(format!("InvExp: {}", value))
}

fn subscript(name: &str, idx: &str) -> Result<RglValue, String> {
    Ok(RglValue::Map(vec![
        ("type".to_string(), RglValue::Str("subscript".to_string())),
        ("object".to_string(), RglValue::Str(format!("${}", name))),
        ("index".to_string(), list_parser(idx)?),
    ]))
}

fn list_parser(s: &str) -> Result<RglValue, String> {
    let s = s.replace(' ', "");
    let mut out = Vec::new();
    for c in re_list_split().captures_iter(&s) {
        out.push(value_parser(g(&c, 0))?);
    }
    Ok(RglValue::List(out))
}
