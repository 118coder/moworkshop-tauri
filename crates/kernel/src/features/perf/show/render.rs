//! 参数 → 统一动作行的生成：目录效果与合成动作（天气/道具）。

use super::super::catalog::find;
use super::spec::{fields, primary, supports_target, synthetic, time_param, Synthetic, TIME_KEYS};
use super::syntax::{decode_value, num_text, number, parse_tuple, quote_value, split_top};
use std::collections::BTreeMap;

fn render_synthetic_show(
    action: &str,
    kind: Synthetic,
    params: &BTreeMap<String, String>,
) -> Result<String, String> {
    match kind {
        Synthetic::WeatherClear | Synthetic::PropClear => Ok(format!("<fx:{}>:", action)),
        Synthetic::Weather(_) => {
            let raw = params
                .get("amount")
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("0.35");
            let v = number(raw, "强度")?;
            let text = num_text(&format!("{}", v));
            Ok(format!("<fx:{}>:amount=({},{})", action, text, text))
        }
        Synthetic::PropShow => {
            let name = params.get("name").map(|s| s.trim()).unwrap_or("");
            if name.is_empty() {
                return Err("道具动作要写 name=道具名".into());
            }
            let pos = params.get("pos").map(|s| s.trim()).filter(|s| !s.is_empty());
            match pos {
                None => Ok(format!("<fx:prop.show>:name={}", quote_value(name))),
                Some(raw) => {
                    let tuple = parse_tuple(raw).or_else(|| {
                        let vals = split_top(raw, &[',', '，']);
                        (vals.len() == 2).then_some(
                            vals.into_iter().map(|v| decode_value(&v)).collect(),
                        )
                    });
                    let tuple = tuple.ok_or_else(|| "道具位置要写 pos=(x,y)".to_string())?;
                    if tuple.len() != 2 {
                        return Err("道具位置要写 pos=(x,y)".into());
                    }
                    let x = number(&tuple[0], "横坐标")?;
                    let y = number(&tuple[1], "纵坐标")?;
                    Ok(format!(
                        "<fx:prop.show>:name={},pos=({},{})",
                        quote_value(name),
                        num_text(&format!("{}", x)),
                        num_text(&format!("{}", y))
                    ))
                }
            }
        }
    }
}

/// 参数 → 新的统一动作行（Demo 版唯一对外写法）。
pub fn render_show(id: &str, params: &BTreeMap<String, String>) -> Result<String, String> {
    if let Some(kind) = synthetic(id) {
        return render_synthetic_show(id, kind, params);
    }
    let def = find(id).ok_or_else(|| format!("效果目录里没有「{}」", id))?;
    let fields = fields(def);
    let prim = primary(def);
    let default_of = |k: &str| {
        fields
            .iter()
            .find(|p| p.key == k)
            .map(|p| p.default.as_str())
            .unwrap_or("")
    };
    let target = if supports_target(def) {
        params.get("target").map(|s| s.trim()).filter(|s| !s.is_empty())
    } else {
        None
    };
    if target.is_some() && !supports_target(def) {
        return Err(format!("「{}」不支持目标", def.name));
    }
    let mut parts: Vec<String> = vec![];
    if def.timing == "timed" {
        let start = params
            .get("at")
            .and_then(|s| s.trim().parse::<f64>().ok())
            .map(|v| v.max(0.0).round() as u64)
            .unwrap_or(0);
        let dur = params
            .get(time_param(def))
            .and_then(|s| s.trim().parse::<f64>().ok())
            .map(|v| v.max(0.0).round() as u64)
            .unwrap_or(def.default_dur as u64);
        parts.push(format!("time=({},{})", start, start + dur));
    }
    if let Some(p) = prim {
        let v0 = params
            .get(&p.key)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .or(Some(p.default.as_str()))
            .filter(|s| !s.is_empty());
        if let Some(v0) = v0 {
            let v1 = params
                .get(&format!("{}To", p.key))
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(v0);
            parts.push(format!("{}=({},{})", p.key, quote_value(v0), quote_value(v1)));
        }
    }
    if def.tag == "title" {
        let text = params.get("text").map(|s| s.trim()).unwrap_or("");
        if text.is_empty() {
            return Err("还没写文字".into());
        }
    }
    if def.tag == "video" && def.kind != "stop" {
        let src = params.get("src").map(|s| s.trim()).unwrap_or("");
        if src.is_empty() {
            return Err("还没选视频文件".into());
        }
    }
    if def.tag == "layer" {
        let src = params.get("src").map(|s| s.trim()).unwrap_or("");
        if src.is_empty() {
            return Err("还没选素材".into());
        }
    }
    if def.kind == "stop" || def.kind == "clear" {
        // 停止/清除类没有额外参数
    } else {
        for field in &fields {
            if Some(field.key.as_str()) == prim.map(|p| p.key.as_str())
                || TIME_KEYS.contains(&field.key.as_str())
                || field.key == "target"
            {
                continue;
            }
            let v0 = params.get(&field.key).map(|s| s.trim()).filter(|s| !s.is_empty());
            let to = params
                .get(&format!("{}To", field.key))
                .map(|s| s.trim())
                .filter(|s| !s.is_empty());
            let keep = def.tag == "title" && field.key == "anim";
            let Some(v0) = v0 else { continue };
            if to.is_none() && !keep && !default_of(&field.key).is_empty() && default_of(&field.key) == v0 {
                continue;
            }
            if matches!(field.kind.as_str(), "int" | "float")
                && to.is_some_and(|t| t != v0)
            {
                parts.push(format!(
                    "{}=({},{})",
                    field.key,
                    quote_value(v0),
                    quote_value(to.unwrap())
                ));
            } else {
                parts.push(format!("{}={}", field.key, quote_value(v0)));
            }
        }
    }
    Ok(format!(
        "<fx:{}{}>:{}",
        def.id,
        target.map(|t| format!("={}", t)).unwrap_or_default(),
        parts.join(",")
    ))
}
