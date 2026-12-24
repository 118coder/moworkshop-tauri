//! Shared project rules. Native service and browser WASM compile this exact module.
//! Screen bounds and font metrics are supplied by the renderer. No DOM or filesystem here.
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
type R = Result<Value, String>;
const TYPES: &[&str] = &[
    "场景",
    "角色",
    "常驻立绘",
    "视频",
    "文字",
    "音效",
    "效果",
    "组合",
];
const CURVES: &[&str] = &["平滑", "匀速", "加速", "减速", "急停", "弹跳", "保持"];
const BLENDS: &[&str] = &["正常", "滤色", "叠加", "相加", "正片叠底"];
const DOC: &[&str] = &["版本", "schemaVersion", "docId", "帧率", "图层", "自由叠放", "剧情标记", "阵容", "controls", "regions"];
const LAYER: &[&str] = &[
    "所属组合",
    "编号",
    "名称",
    "类型",
    "素材",
    "原文件",
    "垂直偏移",
    "差分",
    "入点",
    "出点",
    "候场",
    "隐藏",
    "锁定",
    "镜像",
    "翻转轨道",
    "混合",
    "预设",
    "对象",
    "参数",
    "关键帧",
    "uid",
    "关键帧编号",
];
fn err(s: &str) -> String {
    s.into()
}
fn number(v: Option<&Value>, d: f64) -> f64 {
    let n = match v {
        None => d,
        Some(Value::Null) => 0.,
        Some(Value::Bool(b)) => {
            if *b {
                1.
            } else {
                0.
            }
        }
        Some(Value::String(s)) => {
            if s.trim().is_empty() {
                0.
            } else {
                s.trim().parse().unwrap_or(d)
            }
        }
        Some(v) => v.as_f64().unwrap_or(d),
    };
    if n.is_finite() {
        n
    } else {
        d
    }
}
fn n(v: &Value, k: &str, d: f64) -> f64 {
    number(v.get(k), d)
}
fn finite(v: Option<&Value>, d: f64, lo: f64, hi: f64) -> f64 {
    number(v, d).clamp(lo, hi)
}
fn text<'a>(v: &'a Value, k: &str, d: &'a str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or(d)
}
fn truth(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
fn safe_id(v: &Value) -> bool {
    v.as_f64()
        .is_some_and(|x| x.is_finite() && x.fract() == 0. && x > 0. && x <= 9_007_199_254_740_991.)
}
fn extra(v: &Value, known: &[&str]) -> Value {
    Value::Object(
        v.as_object()
            .map(|m| {
                m.iter()
                    .filter(|(k, _)| !known.contains(&k.as_str()))
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect()
            })
            .unwrap_or_default(),
    )
}
fn frame(v: Option<&Value>, len: f64) -> f64 {
    finite(v, 0., 0., len - 1.).round()
}
fn arr<'a>(v: &'a Value, k: &str) -> Result<&'a Vec<Value>, String> {
    v.get(k)
        .and_then(Value::as_array)
        .ok_or_else(|| format!("缺少数组字段 {k}"))
}
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}
pub const EASING_NAMES: &[&str] = &[
    "linear",
    "in",
    "out",
    "inout",
    "snap",
    "sine-in",
    "sine-out",
    "sine-inout",
    "cubic-in",
    "cubic-out",
    "cubic-inout",
    "quart-in",
    "quart-out",
    "quart-inout",
    "expo-in",
    "expo-out",
    "expo-inout",
    "bounce-in",
    "bounce-out",
    "bounce-inout",
];
fn bounce_out(p: f64) -> f64 {
    let (x, b) = if p < 1. / 2.75 {
        (p, 0.)
    } else if p < 2. / 2.75 {
        (p - 1.5 / 2.75, 0.75)
    } else if p < 2.5 / 2.75 {
        (p - 2.25 / 2.75, 0.9375)
    } else {
        (p - 2.625 / 2.75, 0.984375)
    };
    7.5625 * x * x + b
}
pub fn ease_named(name: &str, p: f64) -> f64 {
    let p = if p.is_finite() { p.clamp(0., 1.) } else { 0. };
    match name {
        "linear" => p,
        "in" => p * p,
        "out" => 1. - (1. - p).powi(2),
        "snap" => 1. - (1. - p).powi(4),
        "inout" => {
            if p < 0.5 {
                2. * p * p
            } else {
                1. - (-2. * p + 2.).powi(2) / 2.
            }
        }
        _ => {
            let Some((family, mode)) = name.rsplit_once('-') else {
                return ease_named("inout", p);
            };
            let enter = |x: f64| match family {
                "sine" => 1. - (x * std::f64::consts::PI / 2.).cos(),
                "cubic" => x.powi(3),
                "quart" => x.powi(4),
                "expo" => {
                    if x == 0. {
                        0.
                    } else {
                        2f64.powf(10. * (x - 1.))
                    }
                }
                "bounce" => 1. - bounce_out(1. - x),
                _ => x,
            };
            match mode {
                "in" => enter(p),
                "out" => 1. - enter(1. - p),
                "inout" => {
                    if p < 0.5 {
                        enter(p * 2.) / 2.
                    } else {
                        1. - enter((1. - p) * 2.) / 2.
                    }
                }
                _ => ease_named("inout", p),
            }
        }
    }
}
pub fn ease_index(index: usize, p: f64) -> f64 {
    ease_named(EASING_NAMES.get(index).copied().unwrap_or("inout"), p)
}
fn ease(name: &str, p: f64) -> f64 {
    ease_named(
        match name {
            "平滑" => "inout",
            "加速" => "in",
            "减速" => "out",
            "急停" => "snap",
            "弹跳" => "bounce-out",
            _ => "linear",
        },
        p,
    )
}

fn pose(l: &Value, t: f64) -> R {
    let keys = arr(l, "keys")?;
    if keys.is_empty() {
        return Err(err("图层缺少关键帧"));
    }
    let i = keys.partition_point(|k| n(k, "t", 0.) <= t);
    let a = &keys[i.saturating_sub(1)];
    let b = keys.get(i);
    if b.is_none() || t <= n(a, "t", 0.) || a["e"] == "保持" {
        let mut k = a.clone();
        if let Some(map) = k.as_object_mut() {
            // 稳定编号 kid 只属于原始关键帧；插值姿势带出去会被编辑器误当成新关键帧编号。
            map.remove("kid");
        }
        k["t"] = json!(t);
        return Ok(k);
    }
    let b = b.unwrap();
    let e = text(a, "e", "平滑");
    let p = ease(e, (t - n(a, "t", 0.)) / (n(b, "t", 0.) - n(a, "t", 0.)));
    let mut out = json!({"t":t,"e":e});
    for key in ["x", "y", "s", "r", "o"] {
        let start = n(a, key, 0.);
        out[key] = json!(start + (n(b, key, 0.) - start) * p);
    }
    if let Some(v) = a["v"].as_object() {
        let mut m = Map::new();
        for (k, start) in v {
            let start = number(Some(start), 0.);
            m.insert(k.clone(), json!(start + (n(&b["v"], k, start) - start) * p));
        }
        out["v"] = Value::Object(m);
    }
    Ok(out)
}
fn flip(l: &Value, t: f64) -> Value {
    let mut x = truth(&l["flip"]);
    let mut y = false;
    if let Some(keys) = l["flipKeys"].as_array() {
        for k in keys {
            if n(k, "t", 0.) > t {
                break;
            }
            if !k["x"].is_null() {
                x = truth(&k["x"]);
            }
            if !k["y"].is_null() {
                y = truth(&k["y"]);
            }
        }
    }
    json!({"x":x,"y":y})
}
fn set_key(l: &mut Value, k: Value) -> Result<(), String> {
    let keys = l["keys"]
        .as_array_mut()
        .ok_or_else(|| err("图层缺少关键帧"))?;
    let t = n(&k, "t", 0.);
    let i = keys.partition_point(|v| n(v, "t", 0.) < t);
    if i < keys.len() && n(&keys[i], "t", 0.) == t {
        keys[i] = k;
    } else {
        if keys.len() >= 4096 {
            return Err(err("最多 4096 个关键帧"));
        }
        keys.insert(i, k);
    }
    Ok(())
}
fn set_flip(l: &mut Value, t: f64, x: Value, y: Value) -> Result<(), String> {
    if !l["flipKeys"].is_array() {
        l["flipKeys"] = json!([]);
    }
    let keys = l["flipKeys"].as_array_mut().unwrap();
    let i = keys.partition_point(|k| n(k, "t", 0.) < t);
    if i < keys.len() && n(&keys[i], "t", 0.) == t {
        if !x.is_null() {
            keys[i]["x"] = x;
        }
        if !y.is_null() {
            keys[i]["y"] = y;
        }
    } else {
        if keys.len() >= 4096 {
            return Err(err("最多 4096 个翻转关键帧"));
        }
        keys.insert(i, json!({"t":t,"x":x,"y":y}));
    }
    Ok(())
}
fn trim_flip(l: &mut Value, a: f64, b: f64) -> Result<(), String> {
    let Some(keys) = l["flipKeys"].as_array() else {
        return Ok(());
    };
    if keys.is_empty() {
        return Ok(());
    }
    let state = flip(l, a);
    let before = keys.iter().any(|k| n(k, "t", 0.) < a);
    l["flipKeys"] = Value::Array(
        keys.iter()
            .filter(|k| n(k, "t", 0.) >= a && n(k, "t", 0.) < b)
            .cloned()
            .collect(),
    );
    if before {
        let current = l["flipKeys"]
            .as_array()
            .unwrap()
            .iter()
            .find(|k| n(k, "t", 0.) == a);
        let x = current
            .and_then(|k| k.get("x"))
            .filter(|v| !v.is_null())
            .unwrap_or(&state["x"])
            .clone();
        let y = current
            .and_then(|k| k.get("y"))
            .filter(|v| !v.is_null())
            .unwrap_or(&state["y"])
            .clone();
        set_flip(l, a, x, y)?;
    }
    Ok(())
}
fn groups(layers: &[Value]) -> Result<(), String> {
    let mut ids = BTreeMap::new();
    for l in layers {
        if !safe_id(&l["id"]) || ids.insert(number(Some(&l["id"]), 0.) as i64, l).is_some() {
            return Err(err("模板图层编号无效或重复"));
        }
    }
    for layer in layers {
        let mut l = layer;
        let mut depth = usize::from(l["type"] == "组合");
        loop {
            let p = &l["parent"];
            if p.is_null() || p.as_i64() == Some(0) {
                break;
            }
            if !safe_id(p) {
                return Err(err("所属组合编号无效"));
            }
            depth += 1;
            if depth > 6 {
                return Err(err("组合不能循环引用或嵌套超过六层"));
            }
            l = ids
                .get(&(number(Some(p), 0.) as i64))
                .ok_or_else(|| err("找不到所属组合"))?;
            if l["type"] != "组合" {
                return Err(err("找不到所属组合"));
            }
        }
    }
    Ok(())
}
fn compose_split(text: &str, seps: &[char]) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut quote = '\0';
    let mut depth = 0_i32;
    let mut escaped = false;
    for ch in text.chars() {
        if escaped { cur.push(ch); escaped = false; continue; }
        if quote != '\0' {
            if ch == '\\' && quote == '"' { escaped = true; }
            else if ch == quote { quote = '\0'; }
            cur.push(ch); continue;
        }
        if ch == '"' || ch == '\'' { quote = ch; cur.push(ch); continue; }
        match ch { '(' | '（' | '[' | '【' | '{' => depth += 1, ')' | '）' | ']' | '】' | '}' => depth -= 1, _ => {} }
        if depth == 0 && seps.contains(&ch) { out.push(cur.trim().to_string()); cur.clear(); }
        else { cur.push(ch); }
    }
    if !cur.trim().is_empty() { out.push(cur.trim().to_string()); }
    out
}
fn compose_eq(token: &str) -> Option<(&str, &str)> {
    let mut quote = '\0';
    let mut depth = 0_i32;
    let mut escaped = false;
    for (i, ch) in token.char_indices() {
        if escaped { escaped = false; continue; }
        if quote != '\0' {
            if ch == '\\' && quote == '"' { escaped = true; }
            else if ch == quote { quote = '\0'; }
            continue;
        }
        if ch == '"' || ch == '\'' { quote = ch; continue; }
        match ch { '(' | '（' | '[' | '【' | '{' => depth += 1, ')' | '）' | ']' | '】' | '}' => depth -= 1, '=' | '＝' if depth == 0 => return Some((token[..i].trim(), token[i + ch.len_utf8()..].trim())), _ => {} }
    }
    None
}
fn compose_value(raw: &str) -> String {
    let t = raw.trim();
    if t.len() >= 2 && t.starts_with('"') && t.ends_with('"') {
        if let Ok(s) = serde_json::from_str::<String>(t) { return s; }
        return t[1..t.len() - 1].to_string();
    }
    if t.len() >= 2 && t.starts_with('\'') && t.ends_with('\'') { return t[1..t.len() - 1].to_string(); }
    t.to_string()
}
fn compose_quote(s: &str) -> String {
    if s.is_empty() || s.contains([',', '，', '"', '\'', '=', '（', '(', ')', '）', '<', '>']) || s.trim() != s {
        serde_json::to_string(s).unwrap_or_else(|_| s.to_string())
    } else {
        s.to_string()
    }
}
fn compose_parts(body: &str) -> Option<(String, u64, String)> {
    let mut name: Option<String> = None;
    let mut len: Option<u64> = None;
    let mut data: Option<String> = None;
    for tok in compose_split(body.trim(), &[',', '，']) {
        if tok.is_empty() { continue; }
        let (key, raw) = compose_eq(&tok)?;
        match key {
            "name" => name = Some(compose_value(raw)),
            "time" => {
                let t = raw.trim();
                let inner = t.strip_prefix('(').or_else(|| t.strip_prefix('（'))?
                    .strip_suffix(')').or_else(|| t.strip_suffix('）'))?;
                let vals = compose_split(inner, &[',', '，']);
                if vals.len() != 2 { return None; }
                let start = vals[0].trim().parse::<u64>().ok()?;
                let end = vals[1].trim().parse::<u64>().ok()?;
                if start != 0 || end == 0 || end > 144000 { return None; }
                len = Some(end);
            }
            "data" => data = Some(raw.trim().to_string()),
            _ => return None,
        }
    }
    Some((name?, len?, data?))
}

pub fn decode(line: &str) -> R {
    if line.len() > 2_000_000 {
        return Err(err("演出模板行不完整或过大"));
    }
    let body = line
        .trim()
        .strip_prefix("<compose>:")
        .ok_or_else(|| err("演出模板行不完整或过大"))?;
    let (name, len, raw) = compose_parts(body).ok_or_else(|| err("演出模板行不完整或过大"))?;
    let data: Value = serde_json::from_str(&raw).map_err(|e| format!("模板 JSON 无效 {e}"))?;
    let layers = data["图层"]
        .as_array()
        .ok_or_else(|| err("不支持的模板版本、时长或图层数"))?;
    let version = match n(&data, "版本", 0.) {
        v if v == 1. || v == 2. => v as u64,
        _ => 0,
    };
    if name.is_empty()
        || !(1..=144000).contains(&len)
        || !matches!(version, 1 | 2)
        || layers.len() > 256
    {
        return Err(err("不支持的模板版本、时长或图层数"));
    }
    let len = len as f64;
    let mut ids = BTreeSet::new();
    let mut out = vec![];
    for (index, o) in layers.iter().enumerate() {
        // Old kernel accepted sparse v1 layers. Give those explicit, deterministic defaults.
        let typ = text(o, "类型", "场景");
        let id = o.get("编号").cloned().unwrap_or(json!(index + 1));
        let id_num = number(Some(&id), 0.) as i64;
        let uid = o
            .get("uid")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("layer-{id_num}"));
        let key_ids = o
            .get("关键帧编号")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let keys = o["关键帧"]
            .as_array()
            .ok_or_else(|| err("模板图层或关键帧不完整"))?;
        if !TYPES.contains(&typ)
            || !safe_id(&id)
            || !ids.insert(number(Some(&id), 0.) as i64)
            || keys.is_empty()
            || keys.len() > 4096
            || keys.iter().any(|k| !k.is_array())
        {
            return Err(err("模板图层或关键帧不完整"));
        }
        let a = frame(o.get("入点"), len);
        let b = finite(o.get("出点"), len, a + 1., len).round();
        if version == 1 && (typ == "组合" || o.get("所属组合").is_some()) {
            return Err(err("第 1 版模板不能包含组合"));
        }
        if version == 1 && o.get("翻转轨道").is_some() {
            return Err(err("第 1 版模板不能包含翻转轨道"));
        }
        let mut fl = json!({"flipKeys":[]});
        if let Some(track) = o.get("翻转轨道") {
            let ks = track.as_array().ok_or_else(|| err("翻转轨道数据无效"))?;
            if ks.len() > 4096 {
                return Err(err("翻转轨道数据无效"));
            }
            for k in ks {
                let row = k.as_array().ok_or_else(|| err("翻转轨道数据无效"))?;
                if row.len() != 3
                    || !k[0]
                        .as_f64()
                        .is_some_and(|t| t.fract() == 0. && t >= a && t < b)
                    || !(k[1].is_boolean() || k[1].is_null())
                    || !(k[2].is_boolean() || k[2].is_null())
                    || (k[1].is_null() && k[2].is_null())
                {
                    return Err(err("翻转轨道数据无效"));
                }
                set_flip(&mut fl, number(Some(&k[0]), 0.), k[1].clone(), k[2].clone())?;
            }
        }
        let mut p = Map::new();
        if let Some(params) = o["参数"].as_object() {
            for (k, v) in params {
                let mut chars = k.chars();
                if chars.next().is_some_and(|c| c.is_ascii_lowercase())
                    && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
                    && (v.is_number() || v.is_string())
                {
                    p.insert(
                        k.clone(),
                        json!(if let Some(s) = v.as_str() {
                            s.to_owned()
                        } else {
                            v.to_string()
                        }),
                    );
                }
            }
        }
        let mut ks = vec![];
        let mut by_time = BTreeMap::new();
        for row in keys {
            by_time.insert(frame(row.get(0), len).clamp(a, b - 1.) as i64, row);
        }
        for (ki, row) in keys.iter().enumerate() {
            let t = frame(row.get(0), len).clamp(a, b - 1.);
            let e = row
                .get(6)
                .and_then(Value::as_str)
                .filter(|e| CURVES.contains(e))
                .unwrap_or("平滑");
            let kid = key_ids
                .get(ki)
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("key-{id_num}-{}-{ki}", t as i64));
            let mut k = json!({"t":t,"kid":kid,"x":finite(row.get(1),960.,-9999.,9999.),"y":finite(row.get(2),540.,-9999.,9999.),"s":finite(row.get(3),100.,0.,1000.),"r":finite(row.get(4),0.,-3600.,3600.),"o":finite(row.get(5),100.,0.,100.),"e":e});
            let original = by_time[&(t as i64)];
            if original.as_array().unwrap().len() > 8 {
                k["extraTail"] = json!(&original.as_array().unwrap()[8..]);
            }
            if let Some(values) = original[7].as_object() {
                for (name, val) in values {
                    let field = if p.contains_key(name) && val.is_number() {
                        "v"
                    } else {
                        "extraValues"
                    };
                    if !k[field].is_object() {
                        k[field] = json!({});
                    }
                    k[field][name] = if field == "v" {
                        json!(number(Some(val), 0.).clamp(-100000., 100000.))
                    } else {
                        val.clone()
                    };
                }
            }
            ks.push(k);
        }
        ks.sort_by(|a, b| n(a, "t", 0.).total_cmp(&n(b, "t", 0.)));
        let names: Vec<&str> = p.keys().map(String::as_str).collect();
        let mut l = json!({"extra":extra(o,LAYER),"extraParams":extra(&o["参数"],&names),"id":id,"uid":uid,"parent":o.get("所属组合").unwrap_or(&json!(0)),"type":typ,"name":text(o,"名称",typ),"src":text(o,"素材",""),"fx":text(o,"预设",""),"target":n(o,"对象",0.),"off":truth(&o["候场"]),"hidden":truth(&o["隐藏"]),"lock":truth(&o["锁定"]),"flip":truth(&o["镜像"]),"flipKeys":fl["flipKeys"],"sourceName":text(o,"原文件","").rsplit(['\\','/']).next().unwrap_or("").chars().take(255).collect::<String>(),"dy":finite(o.get("垂直偏移"),0.,-2000.,2000.),"blend":if BLENDS.contains(&text(o,"混合","")){text(o,"混合","")}else{"正常"},"a":a,"b":b,"p":p,"keys":ks});
        if let Some(v) = o["差分"].as_array() {
            l["variants"]=json!(v.iter().take(64).filter(|v|v.is_array()&&v[0].as_str().is_some_and(|s|!s.is_empty())).map(|v|json!({"src":v[0],"name":v[1].as_str().unwrap_or("").chars().take(256).collect::<String>()})).collect::<Vec<_>>());
        }
        out.push(l);
    }
    groups(&out)?;
    let mut doc = json!({"extra":extra(&data,DOC),"version":2,"schemaVersion":2,"docId":text(&data,"docId",""),"name":name,"n":len,"fps":finite(data.get("帧率"),30.,1.,240.),"layers":out});
    if data["自由叠放"] == true {
        doc["avoid"] = json!(false);
    }
    if let Some(v) = data["controls"].as_array() {
        doc["controls"] = json!(v.iter().take(64).cloned().collect::<Vec<_>>());
    }
    if let Some(v) = data["regions"].as_array() {
        doc["regions"] = json!(v.iter().take(64).cloned().collect::<Vec<_>>());
    }
    if let Some(v) = data["阵容"].as_array() {
        let mut lineups = vec![];
        for x in v.iter().take(60) {
            if text(x, "名称", "").is_empty() || !x["成员"].is_array() {
                continue;
            }
            let mut seen = BTreeSet::new();
            let members: Vec<_> = x["成员"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|i| {
                    safe_id(i)
                        && number(Some(i), 0.) <= 1e9
                        && seen.insert(number(Some(i), 0.) as i64)
                })
                .take(256)
                .cloned()
                .collect();
            lineups.push(json!({"name":text(x,"名称","").chars().take(36).collect::<String>(),"ids":members}));
        }
        doc["lineups"] = json!(lineups);
    }
    if let Some(v) = data["剧情标记"].as_array() {
        let mut markers:Vec<_>=v.iter().take(300).filter(|x|x.is_array()&&x[1].as_str().is_some_and(|s|!s.is_empty())).map(|x|json!({"t":frame(x.get(0),len),"name":x[1].as_str().unwrap().chars().take(36).collect::<String>()})).collect();
        markers.sort_by(|a, b| n(a, "t", 0.).total_cmp(&n(b, "t", 0.)));
        doc["markers"] = json!(markers);
    }
    Ok(doc)
}
fn obj(v: &Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}
fn encode(doc: &Value) -> R {
    let layers = arr(doc, "layers")?;
    groups(layers)?;
    // 新版编辑器写出统一升级到 schemaVersion 2（v1 仍可读取）；旧字段继续兼容。
    let version = 2;
    let mut data = obj(&doc["extra"]);
    data.insert("版本".into(), json!(version));
    data.insert("schemaVersion".into(), json!(2));
    if let Some(id) = doc["docId"].as_str().filter(|s| !s.is_empty()) {
        data.insert("docId".into(), json!(id));
    }
    data.insert("帧率".into(), doc["fps"].clone());
    let mut out = vec![];
    for l in layers {
        let mut o = obj(&l["extra"]);
        if let Some(uid) = l["uid"].as_str().filter(|s| !s.is_empty()) {
            o.insert("uid".into(), json!(uid));
        }
        for (dst, src) in [
            ("编号", "id"),
            ("所属组合", "parent"),
            ("名称", "name"),
            ("类型", "type"),
            ("素材", "src"),
            ("原文件", "sourceName"),
            ("垂直偏移", "dy"),
        ] {
            if ["编号", "名称", "类型"].contains(&dst) || truth(&l[src]) {
                o.insert(dst.into(), l[src].clone());
            }
        }
        if let Some(v) = l["variants"].as_array().filter(|v| !v.is_empty()) {
            o.insert(
                "差分".into(),
                json!(v
                    .iter()
                    .map(|v| json!([v["src"], v["name"]]))
                    .collect::<Vec<_>>()),
            );
        }
        for (dst, src) in [
            ("入点", "a"),
            ("出点", "b"),
            ("候场", "off"),
            ("隐藏", "hidden"),
            ("锁定", "lock"),
            ("镜像", "flip"),
        ] {
            if dst == "入点" || dst == "出点" || truth(&l[src]) {
                o.insert(dst.into(), l[src].clone());
            }
        }
        if let Some(v) = l["flipKeys"].as_array().filter(|v| !v.is_empty()) {
            o.insert(
                "翻转轨道".into(),
                json!(v
                    .iter()
                    .map(|k| json!([k["t"], k["x"], k["y"]]))
                    .collect::<Vec<_>>()),
            );
        }
        if l["blend"] != "正常" {
            o.insert("混合".into(), l["blend"].clone());
        }
        for (dst, src) in [("预设", "fx"), ("对象", "target")] {
            if truth(&l[src]) {
                o.insert(dst.into(), l[src].clone());
            }
        }
        let mut params = obj(&l["extraParams"]);
        params.extend(obj(&l["p"]));
        if !params.is_empty() {
            o.insert("参数".into(), json!(params));
        }
        let mut keys = vec![];
        let mut key_ids = vec![];
        for k in arr(l, "keys")? {
            if let Some(kid) = k["kid"].as_str().filter(|s| !s.is_empty()) {
                key_ids.push(json!(kid));
            } else {
                key_ids.push(Value::Null);
            }
            let mut row = vec![
                k["t"].clone(),
                k["x"].clone(),
                k["y"].clone(),
                k["s"].clone(),
                k["r"].clone(),
                k["o"].clone(),
                k["e"].clone(),
            ];
            if k.get("v").is_some()
                || k.get("extraValues").is_some()
                || k["extraTail"].as_array().is_some_and(|a| !a.is_empty())
            {
                let mut values = obj(&k["extraValues"]);
                values.extend(obj(&k["v"]));
                row.push(json!(values));
                if let Some(tail) = k["extraTail"].as_array() {
                    row.extend(tail.iter().cloned());
                }
            }
            keys.push(json!(row));
        }
        if key_ids.iter().any(|v| v.is_string()) {
            o.insert("关键帧编号".into(), json!(key_ids));
        }
        o.insert("关键帧".into(), json!(keys));
        out.push(json!(o));
    }
    data.insert("图层".into(), json!(out));
    if doc["avoid"] == false {
        data.insert("自由叠放".into(), json!(true));
    }
    if let Some(v) = doc["controls"].as_array().filter(|v| !v.is_empty()) {
        data.insert("controls".into(), json!(v.iter().take(64).cloned().collect::<Vec<_>>()));
    }
    if let Some(v) = doc["regions"].as_array().filter(|v| !v.is_empty()) {
        data.insert("regions".into(), json!(v.iter().take(64).cloned().collect::<Vec<_>>()));
    }
    if let Some(v) = doc["markers"].as_array().filter(|v| !v.is_empty()) {
        data.insert(
            "剧情标记".into(),
            json!(v
                .iter()
                .map(|m| json!([m["t"], m["name"]]))
                .collect::<Vec<_>>()),
        );
    }
    if let Some(v) = doc["lineups"].as_array().filter(|v| !v.is_empty()) {
        data.insert(
            "阵容".into(),
            json!(v
                .iter()
                .map(|m| json!({"名称":m["name"],"成员":m["ids"]}))
                .collect::<Vec<_>>()),
        );
    }
    let name = text(doc, "name", "").replace(['|', '\n', '\r'], "·");
    let line = format!(
        "<compose>:name={},time=(0,{}),data={}",
        compose_quote(&name),
        n(doc, "n", 0.) as u64,
        Value::Object(data)
    );
    decode(&line)?;
    Ok(json!(line))
}
fn map_time(t: f64, old: f64, len: f64, a: f64, b: f64, mode: &str) -> f64 {
    if mode == "all" {
        return frame(Some(&json!(t * (len - 1.) / (old - 1.).max(1.))), len);
    }
    let delta = len - old;
    if t < a {
        t
    } else if t >= b {
        t + delta
    } else if mode == "stretch" {
        js_round(a + (t - a) * (b - a + delta) / (b - a))
    } else if mode == "wait" && t > a {
        t + delta
    } else {
        t
    }
}
fn retime(doc: &Value, len: f64, a: f64, b: f64, mode: &str) -> R {
    let old = n(doc, "n", 0.);
    let delta = len - old;
    let span = b - a;
    if !len.is_finite() || len.fract() != 0. || !(1. ..=144000.).contains(&len) || old < 1. {
        return Err(err("场景时长无效"));
    }
    if mode != "all" {
        if ![a, b].iter().all(|x| x.is_finite() && x.fract() == 0.)
            || a < 0.
            || b > old
            || span <= 0.
            || span + delta < 1.
        {
            return Err(err("请选择两个先后不同的标记，并为中段至少保留一帧"));
        }
        if !["stretch", "wait", "loop"].contains(&mode) {
            return Err(err("未知的变速方式"));
        }
        if mode != "stretch" && delta <= 0. {
            return Err(err("等待和循环只适用于延长场景"));
        }
        if mode == "loop" && delta % span != 0. {
            return Err(format!("请按 {span} 帧的整倍数延长，避免截断循环"));
        }
    }
    let map = |t| map_time(t, old, len, a, b, mode);
    let mut result = doc.clone();
    for l in result["layers"]
        .as_array_mut()
        .ok_or_else(|| err("缺少图层"))?
    {
        if mode == "all" {
            let start = frame(Some(&json!(n(l, "a", 0.) * len / old)), len);
            let end = js_round(n(l, "b", old) * len / old).clamp(start + 1., len);
            l["a"] = json!(start);
            l["b"] = json!(end);
            let flips = l["flipKeys"].as_array().cloned().unwrap_or_default();
            l["flipKeys"] = json!([]);
            for mut k in flips {
                k["t"] = json!(map(n(&k, "t", 0.)).clamp(start, end - 1.));
                set_flip(l, n(&k, "t", 0.), k["x"].clone(), k["y"].clone())?;
            }
            let keys = arr(l, "keys")?.clone();
            l["keys"] = json!([]);
            for mut k in keys {
                k["t"] = json!(map(n(&k, "t", 0.)).clamp(start, end - 1.));
                set_key(l, k)?;
            }
            continue;
        }
        let start0 = n(l, "a", 0.);
        let end0 = n(l, "b", old);
        let intersects = start0 < b && end0 > a;
        let spans = start0 <= a && end0 >= b;
        let name = text(l, "name", "");
        if intersects && ["音效", "视频"].contains(&text(l, "type", "")) {
            return Err(format!("{name} 保持原速，请将区间移出媒体片段"));
        }
        if mode == "loop" && intersects && !spans {
            return Err(format!("{name} 未覆盖完整循环，请先调整图层入点和出点"));
        }
        let start = map(start0);
        let end = map(end0);
        if end <= start {
            return Err(format!("{name} 压缩后不足一帧"));
        }
        let keys = arr(l, "keys")?.clone();
        let flips = l["flipKeys"].as_array().cloned().unwrap_or_default();
        let mut extra = vec![];
        let mut states = vec![];
        if mode == "stretch" {
            for t in [a, b] {
                if start0 <= t && end0 > t {
                    let mut k = pose(l, t)?;
                    k["t"] = json!(map(t));
                    extra.push(k);
                }
            }
        }
        if mode == "wait" && start0 <= a && end0 > a {
            let k = pose(l, a)?;
            let mut first = k.clone();
            first["e"] = json!("保持");
            extra.push(first);
            let mut last = k;
            last["t"] = json!(a + delta);
            extra.push(last);
        }
        if mode == "loop" && spans {
            let copies = (delta / span) as usize;
            let inner: Vec<_> = keys
                .iter()
                .filter(|k| n(k, "t", 0.) > a && n(k, "t", 0.) < b - 1.)
                .cloned()
                .collect();
            let changes: Vec<_> = flips
                .iter()
                .filter(|k| n(k, "t", 0.) > a && n(k, "t", 0.) < b)
                .cloned()
                .collect();
            if (inner.len() + span.min(2.) as usize) * (copies + 1) > 4096
                || (changes.len() + 1) * (copies + 1) > 4096
            {
                return Err(err("循环后关键帧超过 4096 点，请减少次数"));
            }
            let first = pose(l, a)?;
            let last = pose(l, b - 1.)?;
            let state = flip(l, a);
            for i in 0..=copies {
                let shift = i as f64 * span;
                let mut k = first.clone();
                k["t"] = json!(a + shift);
                extra.push(k);
                for mut k in inner.clone() {
                    k["t"] = json!(n(&k, "t", 0.) + shift);
                    extra.push(k);
                }
                let mut k = last.clone();
                k["t"] = json!(b - 1. + shift);
                extra.push(k);
                if !flips.is_empty() {
                    let mut s = state.clone();
                    s["t"] = json!(a + shift);
                    states.push(s);
                    for mut k in changes.clone() {
                        k["t"] = json!(n(&k, "t", 0.) + shift);
                        states.push(k);
                    }
                }
            }
            if end0 > b {
                let mut k = pose(l, b)?;
                k["t"] = json!(b + delta);
                extra.push(k);
                if !flips.is_empty() {
                    let mut s = flip(l, b);
                    s["t"] = json!(b + delta);
                    states.push(s);
                }
            }
        }
        let remap = |list: Vec<Value>, added: Vec<Value>| -> Result<Vec<Value>, String> {
            let mut out = BTreeMap::new();
            for mut k in list {
                let t = map(n(&k, "t", 0.));
                if out.contains_key(&(t as i64)) || t >= end {
                    return Err(format!("{name} 有关键帧重合，请增加时长"));
                }
                k["t"] = json!(t);
                out.insert(t as i64, k);
            }
            for k in added {
                let t = n(&k, "t", 0.);
                if t >= start && t < end {
                    out.insert(t as i64, k);
                }
            }
            if out.len() > 4096 {
                return Err(err("关键帧超过 4096 点"));
            }
            Ok(out.into_values().collect())
        };
        let new_keys = remap(keys, extra)?;
        let new_flips = remap(flips, states)?;
        l["keys"] = json!(new_keys);
        l["flipKeys"] = json!(new_flips);
        l["a"] = json!(start);
        l["b"] = json!(end);
    }
    if let Some(markers) = result["markers"].as_array_mut() {
        for m in markers {
            m["t"] = json!(map(n(m, "t", 0.)));
        }
    }
    result["n"] = json!(len);
    Ok(result)
}
fn coordinates(op: &str, r: &Value) -> R {
    let w = n(r, "w", 1920.);
    let h = n(r, "h", 1080.);
    match op {
        "fit" => {
            if w <= 0. || h <= 0. {
                return Err(err("工程画布尺寸必须大于零"));
            }
            let scale = (n(r, "width", 0.) / w).min(n(r, "height", 0.) / h).max(0.)
                * n(r, "zoom", 1.).max(0.);
            Ok(json!({"width":w*scale,"height":h*scale,"scale":scale}))
        }
        "fromClient" => {
            let rect = &r["rect"];
            let rw = n(rect, "width", 0.);
            let rh = n(rect, "height", 0.);
            if rw <= 0. || rh <= 0. {
                return Ok(Value::Null);
            }
            Ok(json!([
                (n(r, "x", 0.) - n(rect, "left", 0.)) * w / rw,
                (n(r, "y", 0.) - n(rect, "top", 0.)) * h / rh
            ]))
        }
        "localPoint" => {
            let p = arr(r, "point")?;
            Ok(json!(p
                .iter()
                .enumerate()
                .map(|(i, v)| number(Some(v), 0.) - number(r["origin"].get(i), 0.))
                .collect::<Vec<_>>()))
        }
        "fixedBubble" => {
            let b = &r["bubble"];
            Ok(json!(
                truth(&b["persistent"])
                    || truth(&b["image"])
                    || b["shape"] == "image"
                    || b["shape"] == "none"
                    || !b["chatHistory"].is_null()
            ))
        }
        "textOrigin" => Ok(json!({"x":n(&r["bubble"],"textX",0.),"y":n(&r["bubble"],"textY",0.)})),
        _ => Err(err("未知坐标操作")),
    }
}
/// Resolve text appearance once for material previews and compiled scene geometry.
pub fn text_style(typ: &str, args: &Value) -> Value {
    fn color(v: &Value, fallback: &str) -> String {
        if let Some(a) = v.as_array() {
            if a.len() >= 3 {
                return format!(
                    "rgba({},{},{},{})",
                    number(a.first(), 0.).clamp(0., 255.).round() as u8,
                    number(a.get(1), 0.).clamp(0., 255.).round() as u8,
                    number(a.get(2), 0.).clamp(0., 255.).round() as u8,
                    number(a.get(3), 255.).clamp(0., 255.) / 255.
                );
            }
        }
        v.as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback)
            .to_string()
    }
    let has_edge = typ == "StrokeText" || args.get("edge_width").is_some();
    let width = if has_edge {
        finite(args.get("edge_width"), 1., 0., 128.)
    } else {
        0.
    };
    let projection = text(args, "projection", "C");
    let delta = |p: &str, w: f64| -> (f64, f64) {
        let dx = if p.contains('E') { w } else if p.contains('W') { -w } else { 0. };
        let dy = if p.contains('S') { w } else if p.contains('N') { -w } else { 0. };
        (dx, dy)
    };
    let (dx, dy) = delta(projection, width);
    // 混合选项：多重描边（从外到内）、投影、外发光、混合模式与不透明度
    let mut strokes: Vec<Value> = Vec::new();
    if let Some(list) = args.get("fx_strokes").and_then(|v| v.as_array()) {
        for item in list {
            let Some(a) = item.as_array() else { continue };
            let w = number(a.get(1), 1.).clamp(0., 128.);
            let p = a.get(2).and_then(|x| x.as_str()).unwrap_or("C");
            let (sdx, sdy) = delta(p, w);
            strokes.push(json!({
                "color": color(a.first().unwrap_or(&Value::Null), "rgba(0,0,0,1)"),
                "width": w,
                "dx": sdx,
                "dy": sdy,
                "opacity": number(a.get(3), 100.).clamp(0., 100.),
            }));
        }
    }
    if strokes.is_empty() && width > 0. {
        strokes.push(json!({
            "color": color(&args["edge_color"], "rgba(255,255,255,1)"),
            "width": width,
            "dx": dx,
            "dy": dy,
            "opacity": 100.,
        }));
    }
    let shadow = args.get("fx_shadow").and_then(|v| v.as_array()).and_then(|a| {
        (a.len() >= 4).then(|| {
            json!({
                "color": color(a.first().unwrap_or(&Value::Null), "rgba(0,0,0,0.55)"),
                "dx": number(a.get(1), 4.),
                "dy": number(a.get(2), 4.),
                "blur": number(a.get(3), 6.).clamp(0., 128.),
                "opacity": number(a.get(4), 100.).clamp(0., 100.),
            })
        })
    });
    let glow = args.get("fx_glow").and_then(|v| v.as_array()).and_then(|a| {
        (a.len() >= 2).then(|| {
            json!({
                "color": color(a.first().unwrap_or(&Value::Null), "rgba(255,255,255,0.8)"),
                "size": number(a.get(1), 8.).clamp(0., 128.),
                "opacity": number(a.get(2), 100.).clamp(0., 100.),
            })
        })
    });
    let blend = match text(args, "fx_blend", "normal").trim().to_ascii_lowercase().as_str() {
        "multiply" => "multiply",
        "screen" => "screen",
        "overlay" => "overlay",
        "darken" => "darken",
        "lighten" => "lighten",
        "color-dodge" => "color-dodge",
        "color-burn" => "color-burn",
        "soft-light" => "soft-light",
        "hard-light" => "hard-light",
        "difference" => "difference",
        "exclusion" => "exclusion",
        "hue" => "hue",
        "saturation" => "saturation",
        "color" => "color",
        "luminosity" => "luminosity",
        "lighter" | "add" => "lighter",
        _ => "source-over",
    };
    let opacity = finite(args.get("fx_opacity"), 100., 0., 100.);
    json!({"color":color(&args["color"],"rgba(0,0,0,1)"),"strokeColor":color(&args["edge_color"],"rgba(255,255,255,1)"),"strokeWidth":width,"dx":dx,"dy":dy,"projection":projection,"font":text(args,"fontfile",text(args,"font_file","")),"strokes":strokes,"shadow":shadow,"glow":glow,"blend":blend,"opacity":opacity})
}
fn rich_text(raw: &str, glyphs: &Value) -> Value {
    let clean = crate::richtext::extract_inline_events(raw).clean_raw;
    let map: Option<BTreeMap<String, String>> = serde_json::from_value(glyphs.clone()).ok();
    json!(crate::richtext::parse_rich_with_glyphs(&clean, map.as_ref()).into_iter().map(|s|json!({"text":s.text,"bold":s.bold,"italic":s.italic,"underline":s.underline,"strike":s.strike,"fg":s.fg,"bg":s.bg,"fs":s.font_size,"icon":s.icon})).collect::<Vec<_>>())
}
pub fn revision() -> String {
    let mut hash = 14695981039346656037u64;
    for bytes in [
        include_str!("rules.rs"),
        include_str!("richtext.rs"),
        include_str!("layout.rs"),
        include_str!("model.rs"),
        include_str!("media.rs"),
        include_str!("motion.rs"),
        include_str!("formulas.rs"),
        include_str!("rig_spine.rs"),
        include_str!("features/rig_spine/base64.rs"),
        include_str!("features/rig_spine/version.rs"),
        include_str!("features/rig_spine/json_norm.rs"),
        include_str!("features/rig_spine/binary_reader.rs"),
        include_str!("features/rig_spine/binary_att.rs"),
        include_str!("features/rig_spine/binary_anim.rs"),
        include_str!("features/rig_spine/binary_skel.rs"),
        include_str!("features/rig_spine/atlas.rs"),
        include_str!("rig_live2d.rs"),
    ] {
        for byte in bytes.as_bytes().iter().filter(|&&byte|byte != 13) {
            hash ^= *byte as u64;
            hash = hash.wrapping_mul(1099511628211);
        }
    }
    format!("{hash:016x}")
}
// 同一份索引表用于浏览器数值快路和原生规则接口，未知项保持 replace/both。
use crate::motion::{AlphaMode, CutMode};
const ALPHA: &[(&str, AlphaMode)] = &[("replace", AlphaMode::Replace), ("delay", AlphaMode::Delay), ("cross", AlphaMode::Cross), ("black", AlphaMode::Black)];
const CUT: &[(&str, CutMode)] = &[("both", CutMode::Both), ("in", CutMode::In), ("out", CutMode::Out)];

pub fn echo_alpha(mode: usize, cut: usize, formula: usize, total: usize, dur: usize, frame: usize) -> f64 {
    crate::motion::alpha_at(
        &ALPHA.get(mode).unwrap_or(&ALPHA[0]).1,
        &CUT.get(cut).unwrap_or(&CUT[0]).1,
        crate::formulas::by_index(formula), total, dur, frame,
    )
}

/// Versioned JSON protocol, deliberately identical for the service and WASM.
pub fn dispatch(r: &Value) -> R {
    let op = text(r, "op", "");
    match op {
        "catalog" => Ok(
            json!({"abi":1,"batchSamples":true,"echoFormulas":crate::formulas::NAMES,"alphaModes":ALPHA.iter().map(|x| x.0).collect::<Vec<_>>(),"cuts":CUT.iter().map(|x| x.0).collect::<Vec<_>>(),"revision":revision(),"easings":EASING_NAMES,"types":TYPES,"curves":{"平滑":"inout","匀速":"linear","加速":"in","减速":"out","急停":"snap","弹跳":"bounce-out","保持":"hold"},"blends":{"正常":"source-over","滤色":"screen","叠加":"overlay","相加":"lighter","正片叠底":"multiply"}}),
        ),
        "echoSample" => Ok(json!(crate::formulas::sample(
            text(r, "formula", "linear"), n(r,"begin",0.), n(r,"end",1.),
            n(r,"dur",0.) as usize, n(r,"frame",0.) as usize,
        ))),
        "echoAlpha" => Ok(json!(echo_alpha(
            ALPHA.iter().position(|x| x.0 == text(r,"mode","replace")).unwrap_or(0),
            CUT.iter().position(|x| x.0 == text(r,"cut","both")).unwrap_or(0),
            crate::formulas::NAMES.iter().position(|&x| x == text(r,"formula","linear")).unwrap_or(0),
            n(r,"total",0.) as usize, n(r,"dur",0.) as usize, n(r,"frame",0.) as usize,
        ))),
        "finite" => {
            let lo = n(r, "lo", -1e12);
            let hi = n(r, "hi", 1e12);
            if lo > hi {
                return Err(err("数值范围无效"));
            }
            Ok(json!(finite(r.get("value"), n(r, "d", 0.), lo, hi)))
        }
        // 编辑器仅提交媒体定义，不构造临时剧本。使用编译器本身解析引用、位置、字体和默认值。
        "bubbleGeometry" => {
            let name = text(r, "name", "");
            let doc = crate::model::ProjectDoc {
                media: text(r, "media", "").to_owned(),
                config: serde_json::from_value(r["config"].clone()).unwrap_or_default(),
                ..Default::default()
            };
            let (project, _) = crate::project::parse_doc(&doc);
            if crate::layout::bubble_source(&project, name).is_none() {
                return Ok(Value::Null);
            }
            Ok(json!(crate::layout::bubble_geom(&project, name, "", "", "all")))
        }
        "textStyle" => Ok(text_style(text(r, "type", "Text"), &r["args"])),
        "richText" => Ok(rich_text(text(r, "text", ""), &r["glyphs"])),
        "decode" => decode(text(r, "line", "")),
        "encode" => encode(&r["doc"]),
        "ease" => Ok(json!(ease_named(text(r, "name", "inout"), n(r, "p", 0.)))),
        "pose" => pose(&r["layer"], n(r, "t", 0.)),
        // 浏览器只传可见层当前区间。整批复用原插值和翻转，不在 JS 重写公式。
        "sampleLayers" => {
            let layers = arr(r, "layers")?;
            if layers.len() > 256 {
                return Err(err("图层过多"));
            }
            let t = n(r, "t", 0.);
            let mut samples = Vec::with_capacity(layers.len());
            for layer in layers {
                samples.push(Value::Array(vec![pose(layer, t)?, flip(layer, t)]));
            }
            Ok(Value::Array(samples))
        }
        "flipState" => Ok(flip(&r["layer"], n(r, "t", 0.))),
        "frame" => {
            let len = n(r, "n", 1.);
            if !(1. ..=144000.).contains(&len) || len.fract() != 0. {
                return Err(err("场景时长无效"));
            }
            Ok(json!(frame(r.get("value"), len)))
        }
        "validateGroups" => {
            groups(arr(r, "layers")?)?;
            Ok(Value::Null)
        }
        "setKey" => {
            let mut l = r["layer"].clone();
            set_key(&mut l, r["key"].clone())?;
            Ok(l)
        }
        "setFlipKey" => {
            let mut l = r["layer"].clone();
            set_flip(&mut l, n(r, "t", 0.), r["x"].clone(), r["y"].clone())?;
            Ok(l)
        }
        "trimFlipKeys" => {
            let mut l = r["layer"].clone();
            trim_flip(&mut l, n(r, "a", 0.), n(r, "b", 0.))?;
            Ok(l)
        }
        "retime" | "retimeRegion" => retime(
            &r["doc"],
            n(r, "n", 1.),
            n(r, "a", 0.),
            n(r, "b", 0.),
            if op == "retime" {
                "all"
            } else {
                text(r, "mode", "stretch")
            },
        ),
        "retimeTime" => Ok(json!(map_time(
            n(r, "t", 0.),
            n(r, "old", 1.),
            n(r, "n", 1.),
            n(r, "a", 0.),
            n(r, "b", 0.),
            text(r, "mode", "stretch")
        ))),
        "fit" | "fromClient" | "localPoint" | "fixedBubble" | "textOrigin" => coordinates(op, r),
        "rig.spine.detect" => {
            if let Some(json) = r.get("json").filter(|v| !v.is_null()) {
                let raw = json
                    .get("skeleton")
                    .and_then(|s| s.get("spine"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let ver = crate::rig_spine::normalize_version(raw)
                    .or_else(|| crate::rig_spine::infer_json_version(json))
                    .ok_or_else(|| err("JSON 中缺少有效的 skeleton.spine 版本，请使用 Spine 导出数据"))?;
                Ok(json!(ver))
            } else if let Some(b64) = r.get("bytesB64").and_then(Value::as_str) {
                let bytes = crate::rig_spine::decode_base64(b64)?;
                Ok(json!(crate::rig_spine::detect_version_bytes(&bytes)?))
            } else if let Some(arr_v) = r.get("bytes").and_then(Value::as_array) {
                let bytes: Vec<u8> = arr_v
                    .iter()
                    .take(1024)
                    .filter_map(|v| v.as_u64().map(|x| x as u8))
                    .collect();
                Ok(json!(crate::rig_spine::detect_version_bytes(&bytes)?))
            } else {
                Err(err("缺少骨骼数据"))
            }
        }
        "rig.spine.normalizeJson" => {
            let ver = r.get("version").and_then(Value::as_str);
            crate::rig_spine::normalize_json(&r["json"], ver)
        }
        "rig.spine.decodeSkel" => {
            let b64 = text(r, "bytesB64", "");
            let bytes = crate::rig_spine::decode_base64(b64)?;
            crate::rig_spine::decode_legacy_skel(&bytes, text(r, "version", ""))
        }
        "rig.spine.looksLikeAtlas" => Ok(json!(crate::rig_spine::looks_like_atlas(text(r, "text", "")))),
        "rig.spine.parseAtlasPages" => crate::rig_spine::parse_atlas_pages(text(r, "text", "")),
        "rig.spine.normalizeAtlas" => Ok(json!(crate::rig_spine::normalize_atlas_for_3x(text(r, "text", "")))),
        "rig.live2d.inspectMoc3" => {
            let header = if let Some(b64) = r.get("headerB64").and_then(Value::as_str) {
                crate::rig_spine::decode_base64(b64)?
            } else if let Some(arr_v) = r.get("header").and_then(Value::as_array) {
                arr_v
                    .iter()
                    .take(64)
                    .filter_map(|v| v.as_u64().map(|x| x as u8))
                    .collect()
            } else {
                return Err(err("缺少 MOC3 文件头"));
            };
            let total = r
                .get("byteLength")
                .and_then(Value::as_u64)
                .map(|x| x as usize)
                .unwrap_or(header.len());
            crate::rig_live2d::inspect_moc3(&header, total)
        }
        "rig.live2d.inspectModel3" => crate::rig_live2d::inspect_model3(&r["model3"]),
        _ => Err(err("不支持的内核规则操作")),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn geometry_zero_and_negative() {
        assert_eq!(
            dispatch(&json!({"op":"localPoint","point":[428,212],"origin":[300,180]})).unwrap(),
            json!([128., 32.])
        );
        assert_eq!(
            dispatch(&json!({"op":"textOrigin","bubble":{"textX":-32,"textY":0}})).unwrap(),
            json!({"x":-32.,"y":0.})
        );
        assert!(
            dispatch(&json!({"op":"fromClient","rect":{"width":0,"height":0}}))
                .unwrap()
                .is_null()
        );
    }
    #[test]
    fn interpolation_and_discrete_flip() {
        let l = json!({"keys":[{"t":0,"x":0,"y":0,"s":100,"r":0,"o":100,"e":"匀速"},{"t":10,"x":100,"y":20,"s":100,"r":0,"o":0,"e":"保持"}],"flipKeys":[{"t":5,"x":true,"y":null}]});
        assert_eq!(pose(&l, 5.).unwrap()["x"], 50.);
        assert_eq!(flip(&l, 4.)["x"], false);
        assert_eq!(flip(&l, 5.)["x"], true);
        let samples = dispatch(&json!({"op":"sampleLayers", "layers":[l,l], "t":5.})).unwrap();
        assert_eq!(samples[0], json!([pose(&l,5.).unwrap(),flip(&l,5.)]));
        assert_eq!(samples[0], samples[1]);
    }
    #[test]
    fn rejects_group_cycles() {
        assert!(groups(&[
            json!({"id":1,"type":"组合","parent":2}),
            json!({"id":2,"type":"组合","parent":1})
        ])
        .is_err());
    }
    #[test]
    fn schema_v2_stable_ids_controls_and_regions_roundtrip() {
        let line = r#"<compose>:name=新版,time=(0,30),data={"版本":1,"帧率":30,"docId":"doc-test","controls":[{"id":"c1","name":"强度","value":12}],"regions":[{"id":"r1","kind":"stretch","start":0,"end":10}],"图层":[{"编号":1,"类型":"角色","uid":"layer-uuid","关键帧":[[0,1,2,100,0,100,"匀速"]],"关键帧编号":["key-uuid"]}]}"#;
        let d = decode(line).unwrap();
        assert_eq!(d["docId"], "doc-test");
        assert_eq!(d["schemaVersion"], 2);
        assert_eq!(d["layers"][0]["uid"], "layer-uuid");
        assert_eq!(d["layers"][0]["keys"][0]["kid"], "key-uuid");
        assert_eq!(d["controls"][0]["name"], "强度");
        assert_eq!(d["regions"][0]["kind"], "stretch");
        let encoded = encode(&d).unwrap();
        let data: Value = serde_json::from_str(encoded.as_str().unwrap().split_once(",data=").unwrap().1).unwrap();
        assert_eq!(data["版本"], 2);
        assert_eq!(data["schemaVersion"], 2);
        assert_eq!(data["docId"], "doc-test");
        assert_eq!(data["图层"][0]["uid"], "layer-uuid");
        assert_eq!(data["图层"][0]["关键帧编号"], json!(["key-uuid"]));
        assert_eq!(data["controls"][0]["name"], "强度");
        assert_eq!(data["regions"][0]["kind"], "stretch");
        assert_eq!(decode(encoded.as_str().unwrap()).unwrap(), d);

        let v1 = r#"<compose>:name=旧版,time=(0,12),data={"版本":1,"帧率":30,"图层":[{"编号":3,"类型":"文字","关键帧":[[0,1,2,100,0,100,"匀速"]]}]}"#;
        let old = decode(v1).unwrap();
        assert_eq!(old["schemaVersion"], 2);
        assert_eq!(old["layers"][0]["uid"], "layer-3");
        assert_eq!(old["layers"][0]["keys"][0]["kid"], "key-3-0-0");
    }
    #[test]
    fn unknown_fields_roundtrip() {
        let line = r#"<compose>:name=兼容,time=(0,12),data={"版本":2,"扩展":{"x":1},"图层":[{"编号":1,"类型":"文字","扩展":7,"参数":{"future":[1]},"关键帧":[[0,1,2,100,0,100,"匀速",{"future":[2]},"tail"]]}]}"#;
        let d = decode(line).unwrap();
        let encoded = encode(&d).unwrap();
        let again = decode(encoded.as_str().unwrap()).unwrap();
        assert_eq!(d, again);
    }
}
