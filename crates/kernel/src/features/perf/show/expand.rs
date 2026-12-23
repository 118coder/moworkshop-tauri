//! 统一动作展开：把 `<fx:目录编号=目标>:参数` 校验并映射为目录参数，
//! 再借内部渲染得到 `(旧标签, 旧参数体)`。

use super::super::catalog::{find, EffectDef};
use super::super::render::render_internal_line;
use super::spec::{fields, supports_target, synthetic, time_param, Synthetic};
use super::syntax::{decode_value, is_time_key, number, num_text, parse_tuple, split_eq, split_top};
use std::collections::BTreeMap;

pub fn is_show_action(token: &str) -> bool {
    let t = token.trim();
    synthetic(t).is_some()
        || find(t).is_some_and(|d| !matches!(d.tag.as_str(), "at" | "perf"))
}

fn apply_time_tuple(
    def: &EffectDef,
    tuple: &[String],
    params: &mut BTreeMap<String, String>,
) -> Result<(), String> {
    if tuple.len() != 2 {
        return Err(format!(
            "「{}」的时间要写 time=(开始帧,结束帧)",
            def.name
        ));
    }
    let start = number(&tuple[0], "开始时间").map(|v| v.max(0.0).round() as u64)?;
    let end = number(&tuple[1], "结束时间").map(|v| v.max(0.0).round() as u64)?;
    if end < start {
        return Err(format!("「{}」的结束时间不能早于开始时间", def.name));
    }
    if start > 0 {
        params.insert("at".into(), start.to_string());
    }
    let dur = end.saturating_sub(start);
    if dur > 0 {
        params.insert(time_param(def).into(), dur.to_string());
    }
    Ok(())
}

fn apply_numeric_tuple(
    key: &str,
    name: &str,
    tuple: &[String],
    params: &mut BTreeMap<String, String>,
) -> Result<(), String> {
    if tuple.is_empty() || tuple.len() > 2 {
        return Err(format!("「{}」的范围要写 (起始值,结束值) 或 (值)", name));
    }
    let v0 = number(&tuple[0], name)?;
    params.insert(key.to_string(), num_text(&format!("{}", v0)));
    if tuple.len() == 2 {
        let v1 = number(&tuple[1], name)?;
        if (v1 - v0).abs() > f64::EPSILON {
            params.insert(format!("{}To", key), num_text(&format!("{}", v1)));
        }
    }
    Ok(())
}

fn expand_synthetic(
    action: &str,
    target: Option<&str>,
    tokens: &[String],
) -> Result<(String, String), String> {
    if target.is_some() {
        return Err(format!("「{}」不支持目标", action));
    }
    match synthetic(action).ok_or_else(|| format!("效果目录里没有动作「{}」", action))? {
        Synthetic::WeatherClear => {
            if !tokens.is_empty() {
                return Err("清除天气不接受参数".into());
            }
            Ok(("weather".into(), "clear".into()))
        }
        Synthetic::PropClear => {
            if !tokens.is_empty() {
                return Err("清除道具不接受参数".into());
            }
            Ok(("prop".into(), "clear".into()))
        }
        Synthetic::Weather(kind) => {
            if tokens.len() != 1 {
                return Err("天气动作只写 amount=(强度,强度)".into());
            }
            let (key, raw) = split_eq(&tokens[0])
                .ok_or_else(|| "天气参数要写成 amount=(强度,强度)".to_string())?;
            if key.trim() != "amount" {
                return Err(format!("天气动作没有参数「{}」", key.trim()));
            }
            let value = if let Some(tuple) = parse_tuple(raw) {
                if tuple.is_empty() || tuple.len() > 2 {
                    return Err("天气强度要写 (起始,结束) 或 (值)".into());
                }
                let v0 = number(&tuple[0], "强度")?;
                if tuple.len() == 2 {
                    let v1 = number(&tuple[1], "强度")?;
                    if (v1 - v0).abs() > f64::EPSILON {
                        return Err("天气强度暂不支持渐变，请写相同的两个值".into());
                    }
                }
                v0
            } else {
                number(raw, "强度")?
            };
            Ok(("weather".into(), format!("{}={}", kind, num_text(&format!("{}", value)))))
        }
        Synthetic::PropShow => {
            let mut name = String::new();
            let mut pos: Option<String> = None;
            for tok in tokens {
                let (key, raw) = split_eq(tok)
                    .ok_or_else(|| "道具参数要写成 name=名称 / pos=(x,y)".to_string())?;
                match key.trim() {
                    "name" => name = decode_value(raw),
                    "pos" => {
                        let tuple = parse_tuple(raw)
                            .ok_or_else(|| "道具位置要写 pos=(x,y)".to_string())?;
                        if tuple.len() != 2 {
                            return Err("道具位置要写 pos=(x,y)".into());
                        }
                        let x = number(&tuple[0], "横坐标")?;
                        let y = number(&tuple[1], "纵坐标")?;
                        pos = Some(format!("({},{})", num_text(&format!("{}", x)), num_text(&format!("{}", y))));
                    }
                    other => return Err(format!("道具动作没有参数「{}」", other)),
                }
            }
            if name.trim().is_empty() {
                return Err("道具动作要写 name=道具名".into());
            }
            let body = match pos {
                Some(p) => format!("{}@{}", name, p),
                None => name,
            };
            Ok(("prop".into(), body))
        }
    }
}

/// 展开统一动作语法，返回内部 `(旧标签, 旧参数体)`。
pub fn expand_show(
    action: &str,
    target: Option<&str>,
    body: &str,
) -> Result<(String, String), String> {
    let tokens: Vec<String> = split_top(body, &[',', '，'])
        .into_iter()
        .filter(|t| !t.is_empty())
        .collect();
    let action = action.trim();
    if synthetic(action).is_some() {
        return expand_synthetic(action, target, &tokens);
    }
    let def = find(action)
        .filter(|d| !matches!(d.tag.as_str(), "at" | "perf"))
        .ok_or_else(|| format!("效果目录里没有动作「{}」", action))?;
    let mut params: BTreeMap<String, String> = BTreeMap::new();
    let mut time_seen = false;
    for tok in &tokens {
        let Some((key_raw, val_raw)) = split_eq(tok) else {
            return Err(format!(
                "「{}」的参数都要写成 键=值 或 键=(值1,值2)：{}",
                def.name, tok
            ));
        };
        let key = key_raw.trim();
        if key.is_empty() {
            return Err(format!("「{}」有空的参数名", def.name));
        }
        if is_time_key(key) {
            if def.timing != "timed" {
                return Err(format!("「{}」没有时间参数", def.name));
            }
            if time_seen {
                return Err(format!("「{}」时间重复", def.name));
            }
            let tuple = parse_tuple(val_raw)
                .ok_or_else(|| format!("「{}」时间要写 time=(开始,结束)", def.name))?;
            apply_time_tuple(def, &tuple, &mut params)?;
            time_seen = true;
            continue;
        }
        if key == "target" {
            if !supports_target(def) {
                return Err(format!("「{}」不支持目标参数", def.name));
            }
            params.insert("target".into(), decode_value(val_raw));
            continue;
        }
        let field = fields(def)
            .into_iter()
            .find(|p| p.key == key)
            .ok_or_else(|| format!("「{}」没有参数「{}」", def.name, key))?;
        if let Some(tuple) = parse_tuple(val_raw) {
            if !matches!(field.kind.as_str(), "int" | "float") {
                return Err(format!(
                    "「{}」的参数「{}」不能写 (起始,结束) 范围",
                    def.name, field.name
                ));
            }
            apply_numeric_tuple(&field.key, &field.name, &tuple, &mut params)?;
        } else {
            params.insert(field.key.clone(), decode_value(val_raw));
        }
    }
    if def.timing == "timed" && !time_seen {
        return Err(format!("「{}」缺少 time=(开始,结束)", def.name));
    }
    if let Some(scope) = target.map(str::trim).filter(|s| !s.is_empty()) {
        if !supports_target(def) {
            return Err(format!("「{}」不支持目标「{}」", def.name, scope));
        }
        params.insert("target".into(), scope.to_string());
    }
    let line = render_internal_line(&def.id, &params)?;
    let close = line
        .find('>')
        .ok_or_else(|| format!("渲染动作失败：{}", line))?;
    let head = &line[1..close];
    let rest = line[close + 1..]
        .strip_prefix(':')
        .unwrap_or(&line[close + 1..]);
    let (tag, _) = head.split_once(':').unwrap_or((head, ""));
    Ok((tag.trim().to_string(), rest.trim().to_string()))
}
