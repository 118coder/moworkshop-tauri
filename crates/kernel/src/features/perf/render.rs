//! 演出行的生成与反向解析：`render_line`、`parse_line`、占时计算、`<compose>` 校验，
//! 以及目录 JSON 的默认占时量算。
use super::catalog::{defaults, find, find_kind, find_video, is_perf_tag, ParamDef};
use super::parse::{class, parse_any, raw_frames, Class, Perf};
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// 演出模板新语法：`name=夜雨,time=(0,120),data={...}`。
pub fn composition(body: &str) -> Option<(String, u64, String)> {
    let tokens = super::show::split_top(body.trim(), &[',', '，']);
    let mut name: Option<String> = None;
    let mut frames: Option<u64> = None;
    let mut data: Option<String> = None;
    for tok in tokens {
        if tok.is_empty() {
            continue;
        }
        let (key, raw) = super::show::split_eq(&tok)?;
        match key.trim() {
            "name" => name = Some(super::show::decode_value(raw)),
            "time" => {
                let tuple = super::show::parse_tuple(raw)?;
                if tuple.len() != 2 {
                    return None;
                }
                let start = tuple[0].trim().parse::<u64>().ok()?;
                let end = tuple[1].trim().parse::<u64>().ok()?;
                if start != 0 || end == 0 || end > 144000 {
                    return None;
                }
                frames = Some(end);
            }
            "data" => data = Some(raw.trim().to_string()),
            _ => return None,
        }
    }
    let name = name?;
    let frames = frames?;
    let data = data?;
    if name.is_empty() || !(1..=144000).contains(&frames) || data.len() > 2_000_000 {
        return None;
    }
    crate::rules::decode(&format!("<compose>:{}", body.trim())).ok()?;
    Some((name, frames, data))
}

// ============================================================================
// 生成剧本行（演出台用）
// ============================================================================

/// 效果 + 参数 → 一行剧本。和默认值相同的参数不写进行剧本，结果稳定（按键名排序）。
pub(super) fn render_internal_line(id: &str, params: &BTreeMap<String, String>) -> Result<String, String> {
    let def = find(id).ok_or_else(|| format!("效果目录里没有「{}」", id))?;
    let fields: Vec<&ParamDef> = def.macro_params.iter().chain(def.params.iter()).collect();
    let default_of = |k: &str| {
        fields
            .iter()
            .find(|p| p.key == k)
            .map(|p| p.default.as_str())
            .unwrap_or("")
    };
    let extra = |skip: &[&str]| -> Vec<String> {
        let mut out: Vec<String> = vec![];
        for (k, v) in params {
            let v = v.trim();
            if v.is_empty() || skip.contains(&k.as_str()) {
                continue;
            }
            let base = k.strip_suffix("To").unwrap_or(k);
            let known = fields.iter().any(|p| p.key == *k)
                || fields.iter().any(|p| p.key == base)
                || matches!(k.as_str(), "at" | "hold" | "track")
                || (def.id == "fx.shake" && k == "target");
            if !known {
                continue;
            }
            // 标题和浮动文字靠「出现方式」区分，这一项就算等于默认值也写上
            let keep = def.tag == "title" && k == "anim";
            if !keep && !default_of(k).is_empty() && default_of(k) == v {
                continue;
            }
            out.push(format!("{}={}", k, v));
        }
        out
    };
    let line = match def.tag.as_str() {
        "title" => {
            let text = params.get("text").map(|s| s.trim()).unwrap_or("");
            if text.is_empty() {
                return Err("还没写文字".into());
            }
            if text.contains('|') {
                return Err("文字里不能有竖线「|」".into());
            }
            let frames = params
                .get("frames")
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(default_of("frames"));
            let mut out = format!("<title>:{}|{}", text, frames);
            let ex = extra(&["text", "frames"]);
            if !ex.is_empty() {
                out.push('|');
                out.push_str(&ex.join(","));
            }
            out
        }
        "video" => {
            if def.kind == "stop" {
                return Ok("<video>:stop".into());
            }
            let src = params.get("src").map(|s| s.trim()).unwrap_or("");
            if src.is_empty() {
                return Err("还没选视频文件".into());
            }
            let mut parts: Vec<String> = vec![];
            if !def.kind.is_empty() {
                parts.push(def.kind.clone());
            }
            parts.push(if src.contains(',') {
                format!("\"{}\"", src)
            } else {
                src.to_string()
            });
            parts.extend(extra(&["src"]));
            format!("<video>:{}", parts.join(","))
        }
        "at" => {
            let mut parts: Vec<String> = vec![];
            if let Some(a) = params.get("at").map(|s| s.trim()).filter(|s| !s.is_empty()) {
                parts.push(a.to_string());
            }
            parts.extend(extra(&["at"]));
            if parts.is_empty() {
                return Err("定时指令至少要写开始时间、时长或轨道中的一项".into());
            }
            format!("<at>:{}", parts.join(","))
        }
        _ => {
            let mut parts: Vec<String> = vec![];
            if !def.kind.is_empty() {
                parts.push(def.kind.clone());
            }
            parts.extend(extra(&[]));
            format!("<{}>:{}", def.tag, parts.join(","))
        }
    };
    Ok(line)
}

/// 效果 + 参数 → 统一新语法行（Demo 版唯一对外写法）。
pub fn render_line(id: &str, params: &BTreeMap<String, String>) -> Result<String, String> {
    let def = find(id).ok_or_else(|| format!("效果目录里没有「{}」", id))?;
    match def.tag.as_str() {
        "at" => render_at_line(params),
        "perf" => render_internal_line(id, params),
        _ => super::show::render_show(id, params),
    }
}

fn render_at_line(params: &BTreeMap<String, String>) -> Result<String, String> {
    let num = |k: &str| {
        params
            .get(k)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .and_then(|s| s.parse::<f64>().ok())
    };
    let start = num("at").map(|v| v.max(0.0).round() as u64);
    let hold = num("hold").map(|v| v.max(1.0).round() as u64);
    let track = num("track").map(|v| v.max(0.0).round() as u64);
    let mut parts: Vec<String> = vec![];
    if let Some(s) = start {
        parts.push(format!("time=({},{})", s, s + hold.unwrap_or(0)));
    } else if let Some(h) = hold {
        parts.push(format!("duration={}", h));
    }
    if let Some(t) = track {
        parts.push(format!("track={}", t));
    }
    if parts.is_empty() {
        return Err("定时指令至少要写时间、时长或轨道中的一项".into());
    }
    Ok(format!("<at>:{}", parts.join(",")))
}

/// 一行剧本 → 效果 + 参数（检查器用）。不是演出指令就返回 None。
fn split_perf_line(text: &str) -> Option<(String, String)> {
    let original = text.trim();
    let expanded;
    let from_show = crate::perf::expand_show_line(original).is_some();
    let t = if let Some(res) = crate::perf::expand_show_line(original) {
        expanded = res.ok()?;
        expanded.trim()
    } else {
        if original.starts_with("<fx:") || original.starts_with("<fx>:")
            || ["camera", "particle", "curtain", "transition", "act", "title", "video", "layer", "weather", "prop"]
                .iter()
                .any(|tag| original.starts_with(&format!("<{}>:", tag)))
        {
            return None;
        }
        original
    };
    let _ = from_show;
    if !t.starts_with('<') {
        return None;
    }
    let close = t.find('>')?;
    let head = &t[1..close];
    let body = t[close + 1..].strip_prefix(':')?;
    if let Some((tag, arg)) = head.split_once(':') {
        if tag.trim() == "fx" {
            let (kind, scope) = arg
                .split_once('=')
                .map(|(k, s)| (k.trim(), Some(s.trim())))
                .unwrap_or((arg.trim(), None));
            let mut combined = kind.to_string();
            if let Some(s) = scope.filter(|s| !s.is_empty()) {
                combined.push_str(",target=");
                combined.push_str(s);
            }
            let rest = body.trim();
            if !rest.is_empty() {
                combined.push(',');
                combined.push_str(rest);
            }
            return Some(("fx".to_string(), combined));
        }
    }
    let tag = head.trim().to_string();
    Some((tag, body.to_string()))
}

pub fn parse_line(text: &str) -> Option<Value> {
    let t = text.trim();
    let (tag, body) = split_perf_line(t)?;
    if !is_perf_tag(&tag) {
        return None;
    }
    if tag == "at" {
        let a = crate::perf::parse_at_checked(&body).ok()?;
        let mut params: BTreeMap<String, String> = BTreeMap::new();
        if let Some(v) = a.start { params.insert("at".into(), v.to_string()); }
        if let Some(v) = a.hold { params.insert("hold".into(), v.to_string()); }
        if let Some(v) = a.track { params.insert("track".into(), v.to_string()); }
        return Some(json!({
            "tag": tag, "kind": "", "legacy": false,
            "id": "flow.at", "name": "定时", "params": params,
            "frames": 0, "advance": false,
        }));
    }
    let perf = parse_any(&tag, &body);
    let def = match tag.as_str() {
        // 标题和浮动文字都写成 <title>：弹出来的是浮动文字，其余按标题
        "title" => Some(
            find(if perf.get("anim") == Some("pop") {
                "text.float"
            } else {
                "text.title"
            })
            .unwrap(),
        ),
        "video" => find_video(if perf.kind.is_empty() {
            "play"
        } else {
            &perf.kind
        }),
        "at" => find("flow.at"),
        "perf" => match perf.kind.as_str() {
            "start" => find("flow.perf_start"),
            "end" => find("flow.perf_end"),
            "stop" => find("flow.perf_stop"),
            _ => None,
        },
        _ => find_kind(&tag, &perf.kind),
    };
    let mut params = def.map(defaults).unwrap_or_default();
    for (k, v) in &perf.params {
        params.insert(k.clone(), v.clone());
    }
    if tag == "title" {
        if let Some(f) = t
            .split('|')
            .nth(1)
            .and_then(|s| s.trim().parse::<u64>().ok())
        {
            params.insert("frames".into(), f.to_string());
        }
    }
    let (frames, advance) = line_timing_parts(&tag, &body, &perf);
    Some(json!({
        "tag": tag, "kind": perf.kind, "legacy": perf.legacy,
        "id": def.map(|d| d.id.clone()), "name": def.map(|d| d.name.clone()),
        "params": params,
        // 占多少帧剧情时间、后面的指令要不要等它（演出台据此决定这行插在台词之前还是之后）
        "frames": frames, "advance": advance,
    }))
}

/// 一行演出指令占多少帧剧情时间、要不要让后面的指令等它。和 timeline::plan() 排时间用同一条规则。
/// 返回 None 表示这不是演出指令。
pub fn line_timing(text: &str) -> Option<(u64, bool)> {
    let (tag, body) = split_perf_line(text)?;
    if !is_perf_tag(&tag) {
        return None;
    }
    if tag == "at" && crate::perf::parse_at_checked(&body).is_err() {
        return None;
    }
    Some(line_timing_parts(&tag, &body, &parse_any(&tag, &body)))
}

fn line_timing_parts(tag: &str, body: &str, perf: &Perf) -> (u64, bool) {
    let cls = class(tag, body);
    let frames = if cls == Class::Persist && !perf.has_dur() {
        1
    } else {
        raw_frames(tag, body)
    };
    let advance = match cls {
        Class::Overlay => false,
        Class::Persist => perf.has_dur(),
        _ => frames > 0,
    };
    (frames, advance)
}

/// 目录里每个效果按默认参数写出来时占多少帧、等不等（没有默认写法的——比如还没选视频——就不给）
pub(super) fn default_timing(id: &str) -> Option<(u64, bool)> {
    let mut empty: BTreeMap<String, String> = BTreeMap::new();
    let def = find(id)?;
    // 这些效果不填内容就写不出一行：先拿一个占位值把时长规则量出来
    let placeholder = match def.tag.as_str() {
        "title" => Some(("text", "占位")),
        "video" => Some(("src", "clip.mp4")),
        "layer" => Some(("src", "clip.png")),
        "at" => Some(("at", "0")),
        _ => None,
    };
    if let Some((k, v)) = placeholder {
        empty.insert(k.to_string(), v.to_string());
    }
    line_timing(&render_line(id, &empty).ok()?)
}
