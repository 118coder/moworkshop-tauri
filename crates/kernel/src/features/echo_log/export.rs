//! 回声工坊反向还原：section -> RGL 文本（逐字符复刻原版 `export()`）。
use super::types::{
    RglCharactor, RglDice, RglMap, RglObj, RglPosValue, RglSection, RglSetValue, RglSoundEntry,
    RglValue,
};
use crate::model::Statement;

/// 原版 `value_export`
pub fn export_value(v: &RglValue) -> String {
    match v {
        RglValue::Int(i) => i.to_string(),
        RglValue::Float(f) => py_float(*f),
        RglValue::Bool(b) => if *b { "True" } else { "False" }.to_string(),
        RglValue::Null => "None".to_string(),
        RglValue::Str(s) => match s.strip_prefix('$') {
            Some(rest) => rest.to_string(),
            None => format!("'{}'", s),
        },
        RglValue::List(items) => {
            let numeric = items
                .iter()
                .all(|x| matches!(x, RglValue::Int(_) | RglValue::Float(_)));
            let body = items.iter().map(export_value).collect::<Vec<_>>().join(",");
            if numeric {
                format!("({})", body)
            } else {
                format!("[{}]", body)
            }
        }
        RglValue::Map(m) => {
            if let Some(RglValue::Str(kind)) = m.first().map(|(_, v)| v) {
                if kind == "subscript" {
                    let name = m
                        .iter()
                        .find(|(k, _)| k == "object")
                        .and_then(|(_, v)| v.as_str())
                        .unwrap_or("");
                    let idx = m
                        .iter()
                        .find(|(k, _)| k == "index")
                        .map(|(_, v)| v.clone())
                        .unwrap_or(RglValue::List(vec![]));
                    let body = match &idx {
                        RglValue::List(items) => {
                            items.iter().map(export_value).collect::<Vec<_>>().join(",")
                        }
                        other => export_value(other),
                    };
                    return format!("{}[{}]", name.strip_prefix('$').unwrap_or(name), body);
                }
            }
            let args = m
                .iter()
                .map(|(k, v)| format!("{}={}", k, export_value(v)))
                .collect::<Vec<_>>()
                .join(",");
            format!(
                "{}({})",
                m.first().and_then(|(_, v)| v.as_str()).unwrap_or(""),
                args
            )
        }
    }
}

/// 原版 `str(float)` 的最短表示（整数值带 `.0`）
pub fn py_float(f: f64) -> String {
    if f.is_finite() && f.fract() == 0.0 && f.abs() < 1e16 {
        format!("{:.1}", f)
    } else {
        format!("{}", f)
    }
}

/// 原版 `charactor_set` -> `名字(透明度).差分`
fn export_charactor(c: &RglCharactor) -> String {
    let mut out = c.name.clone();
    if let Some(a) = c.alpha {
        out.push_str(&format!("({})", a));
    }
    if c.subtype != "default" {
        out.push('.');
        out.push_str(&c.subtype);
    }
    out
}

/// 原版 `sound_export`
fn export_sound_set(set: &RglMap<RglSoundEntry>) -> String {
    let mut out = String::new();
    for (key, entry) in set {
        match (key.as_str(), entry) {
            (_, RglSoundEntry::Asterisk(a)) if key == "*" => {
                out.push('{');
                out.push_str(a.sound.as_deref().unwrap_or(""));
                out.push_str(";*");
                out.push_str(&py_float(a.time.unwrap_or(0.0)));
                out.push('}');
            }
            (_, RglSoundEntry::Asterisk(a)) if key == "{*}" => {
                if let Some(sp) = &a.specified_speech {
                    out.push_str(&format!("{{*{}}}", sp));
                } else if let Some(s) = &a.sound {
                    out.push_str(&format!("{{{};*}}", s));
                } else {
                    out.push_str("{*}");
                }
            }
            (_, RglSoundEntry::Eff(e)) => {
                if e.delay != 0 {
                    out.push_str(&format!("{{{};{}}}", e.sound, e.delay));
                } else {
                    out.push_str(&format!("{{{}}}", e.sound));
                }
            }
            _ => {}
        }
    }
    out
}

/// 原版 `bubble_export`
fn export_obj(obj: &RglObj) -> String {
    match obj {
        RglObj::Na(()) => "NA".to_string(),
        RglObj::Named(s) => s.clone(),
        // 原版 `anime_export` 直接拼接原始对象名（不加引号）
        RglObj::Group(g) => format!(
            "({})",
            g.iter()
                .map(|(_, v)| match v.as_str() {
                    Some(s) => s.to_string(),
                    None => export_value(v),
                })
                .collect::<Vec<_>>()
                .join(",")
        ),
        RglObj::Bubble(b) => format!(
            "{}(\"{}\",\"{}\"{})",
            b.bubble,
            b.header_text,
            b.main_text,
            b.tx_method.export()
        ),
    }
}

/// 原版 `move_export`
fn export_pos_value(v: &RglPosValue) -> String {
    match &v.operator {
        None => export_value(&v.pos1),
        Some(op) => {
            let pos2 = v.pos2.as_ref().map(export_value).unwrap_or_default();
            format!("{}{}{}", export_value(&v.pos1), op, pos2)
        }
    }
}

/// 原版 `dice_export`
fn export_dice_set(set: &RglMap<RglDice>) -> String {
    set.iter()
        .map(|(_, d)| {
            let check = d
                .check
                .map(|c| c.to_string())
                .unwrap_or_else(|| "NA".to_string());
            format!("({},{},{},{})", d.content, d.dicemax, check, d.face)
        })
        .collect::<Vec<_>>()
        .join(",")
}

/// 单个 section -> 一行 RGL。`None` 表示原版会直接跳过该行（`continue`）。
pub fn export_section(s: &RglSection) -> Option<String> {
    Some(match s {
        RglSection::Blank => String::new(),
        RglSection::Comment { content } => format!("#{}", content),
        RglSection::Dialog {
            charactor_set,
            ab_method,
            content,
            tx_method,
            sound_set,
        } => {
            let cr = charactor_set
                .iter()
                .map(|(_, c)| export_charactor(c))
                .collect::<Vec<_>>()
                .join(",");
            format!(
                "[{}]{}:{}{}{}",
                cr,
                ab_method.export(),
                content,
                tx_method.export(),
                export_sound_set(sound_set)
            )
        }
        RglSection::Background { bg_method, object } => {
            format!("<background>{}:{}", bg_method.export(), object)
        }
        RglSection::Animation { am_method, object } => {
            format!("<animation>{}:{}", am_method.export(), export_obj(object))
        }
        RglSection::Bubble { bb_method, object } => {
            format!("<bubble>{}:{}", bb_method.export(), export_obj(object))
        }
        RglSection::Set {
            target,
            value_type,
            value,
        } => {
            let v = match value_type.as_str() {
                "digit" => match value {
                    RglSetValue::Int(n) => n.to_string(),
                    RglSetValue::Str(s) => s.clone(),
                    RglSetValue::Method(m) => m.export(),
                },
                "function" | "enumerate" | "protocol" => match value {
                    RglSetValue::Str(s) => s.clone(),
                    RglSetValue::Int(n) => n.to_string(),
                    RglSetValue::Method(m) => m.export(),
                },
                "method" => match value {
                    RglSetValue::Method(m) => m.export(),
                    RglSetValue::Int(n) => n.to_string(),
                    RglSetValue::Str(s) => s.clone(),
                },
                // 原版：未知 value_type 直接 continue
                _ => return None,
            };
            format!("<set:{}>:{}", target, v)
        }
        RglSection::Move { target, value } => {
            format!("<move:{}>:{}", target, export_pos_value(value))
        }
        RglSection::Table { target, value } => match &target.subtype {
            None => format!("<table:{}.{}>:{}", target.name, target.column, value),
            Some(sub) => format!(
                "<table:{}.{}.{}>:{}",
                target.name, sub, target.column, value
            ),
        },
        // 原版固定导出小写 tag
        RglSection::Music { value } => format!("<bgm>:{}", value),
        RglSection::Clear { object } => format!("<clear>:{}", object),
        RglSection::HitPoint {
            content,
            hp_max,
            hp_begin,
            hp_end,
        } => {
            format!(
                "<hitpoint>:({},{},{},{})",
                content, hp_max, hp_begin, hp_end
            )
        }
        RglSection::Dice { dice_set } => format!("<dice>:{}", export_dice_set(dice_set)),
        RglSection::Wait { time } => format!("<wait>:{}", time),
        // 原版 export(allowed_exception=False) 对异常行输出空串
        RglSection::Exception { .. } => String::new(),
    })
}

/// 把已解析的剧本还原成 RGL 文本（等价原版 `RplGenLog.export()`，逐字符一致）。
///
/// - 有 `echo` section 的行走原版复刻逻辑；
/// - 手工构造（没有 `echo`）的 `Statement` 退回 `export::export_statement` 的兼容写法。
pub fn export_rgl(statements: &[Statement]) -> String {
    statements
        .iter()
        .map(|st| match &st.echo {
            Some(section) => export_section(section).unwrap_or_default(),
            None => crate::export::export_statement(st, false),
        })
        .collect::<Vec<_>>()
        .join("\n")
}
