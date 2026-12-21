//! 统一「特效动作」语法（Demo 版唯一规范）：
//! `<fx:目录编号=目标>:time=(开始,结束),amount=(起始,结束),color=#fff8ea`
//!
//! 这里把新语法展开成内部 `(标签, 参数体)` 供原时间轴使用；旧标签、旧裸元组不再接受。
use super::catalog::{find, EffectDef, ParamDef};
use super::render::render_internal_line;
use std::collections::BTreeMap;

const TIME_KEYS: &[&str] = &["dur", "frames", "at", "hold", "track"];

fn fields(def: &EffectDef) -> Vec<&ParamDef> {
    let mut out = vec![];
    let mut seen = std::collections::BTreeSet::new();
    for p in def.macro_params.iter().chain(def.params.iter()) {
        if p.key.is_empty() || !seen.insert(p.key.clone()) {
            continue;
        }
        out.push(p);
    }
    out
}

#[derive(Clone, Copy)]
enum Synthetic {
    Weather(&'static str),
    WeatherClear,
    PropShow,
    PropClear,
}

fn synthetic(action: &str) -> Option<Synthetic> {
    Some(match action.trim() {
        "weather.rain" => Synthetic::Weather("rain"),
        "weather.snow" => Synthetic::Weather("snow"),
        "weather.fog" => Synthetic::Weather("fog"),
        "weather.mist" => Synthetic::Weather("mist"),
        "weather.dust" => Synthetic::Weather("dust"),
        "weather.ember" => Synthetic::Weather("ember"),
        "weather.clear" => Synthetic::WeatherClear,
        "prop.show" => Synthetic::PropShow,
        "prop.clear" => Synthetic::PropClear,
        _ => return None,
    })
}

pub fn is_show_action(token: &str) -> bool {
    let t = token.trim();
    synthetic(t).is_some()
        || find(t).is_some_and(|d| !matches!(d.tag.as_str(), "at" | "perf"))
}

fn time_param(def: &EffectDef) -> &'static str {
    if matches!(def.tag.as_str(), "title" | "transition") {
        "frames"
    } else {
        "dur"
    }
}

fn primary(def: &EffectDef) -> Option<&ParamDef> {
    if def.timing == "instant" {
        return None;
    }
    fields(def).into_iter().find(|p| {
        !TIME_KEYS.contains(&p.key.as_str()) && matches!(p.kind.as_str(), "int" | "float")
    })
}

fn supports_target(def: &EffectDef) -> bool {
    fields(def).iter().any(|p| p.key == "target") || def.id == "fx.shake"
}

pub(super) fn split_top(text: &str, seps: &[char]) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut quote = '\0';
    let mut depth = 0_i32;
    let mut escaped = false;
    for ch in text.chars() {
        if escaped {
            cur.push(ch);
            escaped = false;
            continue;
        }
        if quote != '\0' {
            if ch == '\\' && quote == '"' {
                escaped = true;
            } else if ch == quote {
                quote = '\0';
            }
            cur.push(ch);
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = ch;
            cur.push(ch);
            continue;
        }
        match ch {
            '(' | '（' | '[' | '【' | '{' => depth += 1,
            ')' | '）' | ']' | '】' | '}' => depth -= 1,
            _ => {}
        }
        if depth == 0 && seps.contains(&ch) {
            out.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(ch);
        }
    }
    if !cur.trim().is_empty() || text.trim_end().ends_with(seps) {
        out.push(cur.trim().to_string());
    }
    out
}

pub(super) fn split_eq(token: &str) -> Option<(&str, &str)> {
    let mut quote = '\0';
    let mut depth = 0_i32;
    let mut escaped = false;
    for (i, ch) in token.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if quote != '\0' {
            if ch == '\\' && quote == '"' {
                escaped = true;
            } else if ch == quote {
                quote = '\0';
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = ch;
            continue;
        }
        match ch {
            '(' | '（' | '[' | '【' | '{' => depth += 1,
            ')' | '）' | ']' | '】' | '}' => depth -= 1,
            '=' | '＝' if depth == 0 => {
                return Some((token[..i].trim(), token[i + ch.len_utf8()..].trim()));
            }
            _ => {}
        }
    }
    None
}

pub(super) fn decode_value(raw: &str) -> String {
    let t = raw.trim();
    if t.len() >= 2 && t.starts_with('"') && t.ends_with('"') {
        if let Ok(s) = serde_json::from_str::<String>(t) {
            return s;
        }
        return t[1..t.len() - 1].to_string();
    }
    if t.len() >= 2 && t.starts_with('\'') && t.ends_with('\'') {
        return t[1..t.len() - 1].to_string();
    }
    t.to_string()
}

pub(super) fn parse_tuple(token: &str) -> Option<Vec<String>> {
    let t = token.trim();
    if !(t.starts_with('(') || t.starts_with('（')) || !(t.ends_with(')') || t.ends_with('）')) {
        return None;
    }
    let inner = &t[t.chars().next()?.len_utf8()..t.len() - t.chars().last()?.len_utf8()];
    Some(
        split_top(inner, &[',', '，'])
            .into_iter()
            .map(|v| decode_value(&v))
            .collect(),
    )
}

fn number(raw: &str, what: &str) -> Result<f64, String> {
    raw.trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("{what}不是数字：{}", raw.trim()))
}

fn num_text(raw: &str) -> String {
    let t = raw.trim();
    if let Ok(v) = t.parse::<f64>() {
        if v.fract() == 0.0 && t.parse::<i64>().is_ok() {
            return format!("{}", v as i64);
        }
        return format!("{}", v);
    }
    t.to_string()
}

fn quote_value(s: &str) -> String {
    if s.is_empty()
        || s.contains([',', '，', '"', '\'', '=', '（', '(', ')', '）', '<', '>'])
        || s.trim() != s
    {
        serde_json::to_string(s).unwrap_or_else(|_| s.to_string())
    } else {
        s.to_string()
    }
}

fn is_time_key(key: &str) -> bool {
    matches!(key.trim(), "time" | "时间")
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

/// 如果这一行是统一动作语法，返回展开后的旧指令行；不是则返回 `None`。
pub fn expand_show_line(text: &str) -> Option<Result<String, String>> {
    let t = text.trim();
    if !t.starts_with("<fx:") {
        return None;
    }
    let close = t.find('>')?;
    let head = &t[1..close];
    let rest = t[close + 1..].strip_prefix(':')?;
    let (tag, arg) = head.split_once(':')?;
    if tag.trim() != "fx" {
        return None;
    }
    let (action, target) = match arg.split_once(['=', '＝']) {
        Some((a, scope)) => (a.trim(), Some(scope.trim())),
        None => (arg.trim(), None),
    };
    if !is_show_action(action) {
        return None;
    }
    Some(expand_show(action, target, rest).map(|(name, body)| format!("<{}>:{}", name, body)))
}
