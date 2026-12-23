//! RGPJ 结构转换：媒体表、角色表、剧本 → 原版 struct JSON。
use crate::echo_log::{RglDur, RglMethod, RglObj, RglSection, RglSoundEntry};
use crate::media::{parse_char_table_tsv, parse_media_def};
use crate::model::{LineOverride, Overrides};
use crate::syntax;
use serde_json::{Map, Value};

/// 媒体文本 → 原版 `MediaDef.struct`。
///
/// 键与行号一致：空行/注释用 `str(行号)`，媒体对象用对象名；值保持原版的字面量语义
/// （引用为 `"$名字"`、字符串为裸串、`True/False/None`、数值、数组）。
pub fn media_struct(text: &str) -> Result<Value, String> {
    let objs = parse_media_def(text).map_err(|e| e.to_string())?;
    // 注释/空行由下面的「按行扫描」负责（要保留原行号做键），这里只消费真正的媒体对象；
    // 否则游标会和注释条目错位，导致注释被当成媒体、末尾对象丢失。
    let mut it = objs
        .iter()
        .filter(|m| m.media_type != "comment" && m.media_type != "blank");
    let mut out = Map::new();
    for (i, raw) in text.trim_end_matches('\n').split('\n').enumerate() {
        let t = raw.trim();
        if t.is_empty() {
            out.insert(i.to_string(), serde_json::json!({ "type": "blank" }));
            continue;
        }
        if t.starts_with('#') {
            out.insert(
                i.to_string(),
                serde_json::json!({
                    "type": "comment",
                    "content": t.trim_start_matches('#'),
                }),
            );
            continue;
        }
        // 非空非注释行，按顺序消费解析结果
        let Some(m) = it.next() else { break };
        let mut o = Map::new();
        o.insert("type".into(), Value::String(m.media_type.clone()));
        for (k, v) in &m.args {
            o.insert(k.clone(), media_value_struct(v));
        }
        out.insert(m.name.clone(), Value::Object(o));
    }
    Ok(Value::Object(out))
}

/// 媒体参数值 → 原版 struct 值。主要处理 `名字[1,2]` 这种下标引用。
fn media_value_struct(v: &Value) -> Value {
    match v {
        Value::String(s) => {
            if let Some((base, idx)) = split_subscript(s) {
                if is_ident(base) {
                    let items: Vec<Value> = idx
                        .split(',')
                        .map(|x| serde_json::json!(x.trim().parse::<i64>().unwrap_or(0)))
                        .collect();
                    return serde_json::json!({
                        "type": "subscript",
                        "object": format!("${}", base),
                        "index": items,
                    });
                }
            }
            Value::String(s.clone())
        }
        Value::Array(a) => Value::Array(a.iter().map(media_value_struct).collect()),
        other => other.clone(),
    }
}

/// `名字[1,2]` → (`名字`, `1,2`)；只认末尾一对方括号。
fn split_subscript(s: &str) -> Option<(&str, &str)> {
    if !s.ends_with(']') {
        return None;
    }
    let open = s.rfind('[')?;
    let base = &s[..open];
    let idx = &s[open + 1..s.len() - 1];
    if base.is_empty() || idx.is_empty() {
        None
    } else {
        Some((base, idx))
    }
}

fn is_ident(s: &str) -> bool {
    !s.is_empty()
        && !s.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(true)
        && s.chars().all(|c| c.is_alphanumeric() || c == '_')
}

/// 角色表文本 → 原版 `CharTable.struct`（键为 `Name.Subtype`，语速/语调是整数）。
pub fn chars_struct(text: &str) -> Result<Value, String> {
    let table = parse_char_table_tsv(text).map_err(|e| e.to_string())?;
    const BASE: &[&str] = &[
        "Name",
        "Subtype",
        "Animation",
        "Bubble",
        "Voice",
        "SpeechRate",
        "PitchRate",
    ];
    let mut cols: Vec<String> = BASE.iter().map(|s| s.to_string()).collect();
    for c in &table.columns {
        if !BASE.contains(&c.as_str()) && !cols.iter().any(|x| x == c) {
            cols.push(c.clone());
        }
    }
    let mut out = Map::new();
    for r in &table.rows {
        let mut o = Map::new();
        for c in &cols {
            let key = c.as_str();
            let v = match key {
                "Name" => Value::String(r.name.clone()),
                "Subtype" => Value::String(r.subtype.clone()),
                "SpeechRate" | "PitchRate" => {
                    let raw = r.fields.get(key).map(|s| s.as_str()).unwrap_or("");
                    Value::Number(raw.trim().parse::<i64>().unwrap_or(0).into())
                }
                other => {
                    let raw = r.fields.get(other).map(|s| s.as_str()).unwrap_or("");
                    Value::String(if raw.is_empty() {
                        "NA".into()
                    } else {
                        raw.to_string()
                    })
                }
            };
            o.insert(key.to_string(), v);
        }
        out.insert(format!("{}.{}", r.name, r.subtype), Value::Object(o));
    }
    Ok(Value::Object(out))
}

/// 剧本文本 → 原版 `RplGenLog.struct`（键 `"0".."N-1"`）。
///
/// 回声工坊不认的行（摸工坊的演出扩展指令等）写成带标记的注释：原版能正常打开，
/// 摸工坊重新导入时按标记自动还原，来回不丢东西。
pub fn log_struct(text: &str) -> Result<Value, String> {
    log_struct_with_overrides(text, None)
}

pub(super) fn log_struct_with_overrides(text: &str, overrides: Option<&Overrides>) -> Result<Value, String> {
    let (stmts, _diag) = syntax::parse_rgl_with_diags(text);
    let src: Vec<&str> = text.split('\n').collect();
    let mut out = Map::new();
    for (i, st) in stmts.iter().enumerate() {
        // 回声格式的常规对白字段没有声音头，按可逆扩展保存整行。
        let recognized = syntax::sound_header(&st.raw).is_none()
            && matches!(st.echo.as_ref(), Some(section) if !matches!(section, RglSection::Exception { .. }));
        let v = if let Some(RglSection::Comment{content})=st.echo.as_ref().filter(|section| {
            matches!(section,RglSection::Comment{content} if content.trim_start().starts_with("[摸工坊扩展]") || content.trim_start().starts_with("[摸工坊原注]"))
        }) {
            serde_json::json!({"type":"comment","content":format!(" [摸工坊原注] #{}",content)})
        } else if recognized {
            section_struct(st.echo.as_ref().unwrap())?
        } else {
            // 按剧本原文（而不是解析后的写法）保存，还原时一字不差
            let raw = src.get(st.line.saturating_sub(1)).map(|l| l.trim_end_matches('\r')).unwrap_or("").trim();
            serde_json::json!({
                "type": "comment",
                "content": format!("{}{}", crate::export::ECHO_MARK.trim_start_matches('#'), raw),
            })
        };
        let mut v = v;
        if let (Some(overrides), Some(obj)) = (overrides, v.as_object_mut()) {
            if let Some(line) = overrides.lines.get(&st.line.to_string()) {
                if *line != LineOverride::default() {
                    obj.insert(
                        "_moworkshop".into(),
                        serde_json::to_value(line).map_err(|e| e.to_string())?,
                    );
                }
            }
        }
        out.insert(i.to_string(), v);
    }
    Ok(Value::Object(out))
}

fn section_struct(s: &RglSection) -> Result<Value, String> {
    let v = match s {
        RglSection::Blank => serde_json::json!({ "type": "blank" }),
        RglSection::Comment { content } => {
            serde_json::json!({ "type": "comment", "content": content })
        }
        RglSection::Dialog {
            charactor_set,
            ab_method,
            content,
            tx_method,
            sound_set,
        } => serde_json::json!({
            "type": "dialog",
            "charactor_set": pairs_map(charactor_set),
            "ab_method": method_json(ab_method),
            "content": content,
            "tx_method": method_json(tx_method),
            "sound_set": pairs_map_sound(sound_set),
        }),
        RglSection::Background { bg_method, object } => serde_json::json!({
            "type": "background",
            "bg_method": method_json(bg_method),
            "object": object,
        }),
        RglSection::Animation { am_method, object } => serde_json::json!({
            "type": "animation",
            "am_method": method_json(am_method),
            "object": obj_json(object),
        }),
        RglSection::Bubble { bb_method, object } => serde_json::json!({
            "type": "bubble",
            "bb_method": method_json(bb_method),
            "object": obj_json(object),
        }),
        RglSection::Set {
            target,
            value_type,
            value,
        } => serde_json::json!({
            "type": "set",
            "target": target,
            "value_type": value_type,
            "value": serde_json::to_value(value).unwrap_or(Value::Null),
        }),
        RglSection::Move { target, value } => serde_json::json!({
            "type": "move",
            "target": target,
            "value": serde_json::to_value(value).unwrap_or(Value::Null),
        }),
        RglSection::Table { target, value } => serde_json::json!({
            "type": "table",
            "target": serde_json::to_value(target).unwrap_or(Value::Null),
            "value": value,
        }),
        RglSection::Music { value } => serde_json::json!({ "type": "music", "value": value }),
        RglSection::Clear { object } => serde_json::json!({ "type": "clear", "object": object }),
        RglSection::HitPoint {
            content,
            hp_max,
            hp_begin,
            hp_end,
        } => serde_json::json!({
            "type": "hitpoint",
            "content": content,
            "hp_max": hp_max,
            "hp_begin": hp_begin,
            "hp_end": hp_end,
        }),
        RglSection::Dice { dice_set } => serde_json::json!({
            "type": "dice",
            "dice_set": pairs_map(dice_set),
        }),
        RglSection::Wait { time } => serde_json::json!({ "type": "wait", "time": time }),
        RglSection::Exception { info, content } => return Err(format!("{}（{}）", content, info)),
    };
    Ok(v)
}

fn method_json(m: &RglMethod) -> Value {
    serde_json::json!({
        "method": m.method,
        "method_dur": match m.method_dur { RglDur::Default => Value::String("default".into()), RglDur::Frames(n) => Value::Number(n.into()) },
    })
}

fn pairs_map<T: serde::Serialize>(pairs: &[(String, T)]) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs {
        m.insert(k.clone(), serde_json::to_value(v).unwrap_or(Value::Null));
    }
    Value::Object(m)
}

fn pairs_map_sound(pairs: &[(String, RglSoundEntry)]) -> Value {
    pairs_map(pairs)
}

fn obj_json(o: &RglObj) -> Value {
    match o {
        RglObj::Na(()) => Value::Null,
        RglObj::Named(s) => Value::String(s.clone()),
        RglObj::Group(pairs) => pairs_map(pairs),
        RglObj::Bubble(b) => serde_json::to_value(b).unwrap_or(Value::Null),
    }
}
