//! RGPJ JSON 值 → RGL 字面量与标识的格式化辅助。
use serde_json::{Map, Value};

pub(super) fn s(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

pub(super) fn num(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str().and_then(|x| x.parse().ok()))
}

pub(super) fn method_tag(v: &Value) -> String {
    let Some(obj) = v.as_object() else {
        return String::new();
    };
    let m = obj.get("method").map(s).unwrap_or_else(|| "default".into());
    if m.is_empty() || m == "default" {
        return String::new();
    }
    let dur = obj.get("method_dur").cloned().unwrap_or(Value::Null);
    let ds = match dur {
        Value::Number(n) => n.as_u64().map(|x| format!("={}", x)).unwrap_or_default(),
        Value::String(x) if !x.is_empty() && x != "default" => format!("={}", x),
        _ => String::new(),
    };
    format!("<{}{}>", m, ds)
}

pub(super) fn set_value(v: &Value) -> String {
    match v {
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::String(x) => x.clone(),
        Value::Object(o) => {
            if o.contains_key("method") {
                method_tag(v)
            } else {
                String::new()
            }
        }
        _ => String::new(),
    }
}

// RGPJ 用数字字符串作键。按数字排序，避免第 10 项跑到第 2 项之前。
pub(super) fn numbered(obj: &Map<String, Value>) -> Vec<&Value> {
    let mut items: Vec<_> = obj.iter().collect();
    items.sort_by_key(|(k, _)| k.parse::<usize>().unwrap_or(usize::MAX));
    items.into_iter().map(|(_, v)| v).collect()
}

pub(super) fn position_literal(v: &Value) -> String {
    match v {
        // RGPJ 中引用名带 $，RGL 的 move 表达式则使用不带前缀的对象名。
        Value::String(name) => name.strip_prefix('$').unwrap_or(name).to_owned(),
        Value::Array(a) => format!("({})", a.iter().map(s).collect::<Vec<_>>().join(",")),
        Value::Object(o) if o.get("type").and_then(Value::as_str) == Some("subscript") => {
            let name = o.get("object").map(s).unwrap_or_default();
            let idx = o
                .get("index")
                .and_then(Value::as_array)
                .map(|a| a.iter().map(s).collect::<Vec<_>>().join(","))
                .unwrap_or_default();
            format!("{}[{}]", name.trim_start_matches('$'), idx)
        }
        _ => s(v),
    }
}

pub(super) fn media_literal(v: &Value) -> Option<String> {
    match v {
        Value::Null => Some("None".to_string()),
        Value::Bool(b) => Some(if *b { "True".into() } else { "False".into() }),
        Value::Number(n) => Some(n.to_string()),
        Value::String(x) => {
            if x.starts_with('$') {
                Some(x.clone())
            } else {
                Some(format!("'{}'", x.replace('\'', "’")))
            }
        }
        Value::Array(a) => {
            let items: Vec<String> = a.iter().filter_map(media_literal).collect();
            if a.iter().all(|x| x.is_number()) {
                Some(format!("({})", items.join(",")))
            } else {
                Some(format!("[{}]", items.join(",")))
            }
        }
        Value::Object(o) if o.get("type").and_then(Value::as_str) == Some("subscript") => {
            Some(position_literal(v))
        }
        Value::Object(_) => None,
    }
}
