//! 剧本演出行解析：`Perf` 参数袋、`<fx>`/`<camera>`/`<video>`/`<title>` 等行拆解、
//! 原始帧数与时间性质分类，供时间轴排期与效果应用共用。
use super::catalog::{find_kind, param_default, EffectDef};
use std::collections::BTreeMap;

// ============================================================================
// 解析剧本行
// ============================================================================

/// 一行演出指令拆开后的样子
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Perf {
    /// 头一段：种类词，或旧写法里的键
    pub kind: String,
    pub params: BTreeMap<String, String>,
    /// true = 最早的「键=值」写法（`<camera>:push=1.12`）
    pub legacy: bool,
}

impl Perf {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.params.get(key).map(|s| s.as_str())
    }
    pub fn num(&self, key: &str, fallback: f64) -> f64 {
        self.params
            .get(key)
            .and_then(|v| v.trim().parse::<f64>().ok())
            .unwrap_or(fallback)
    }
    /// 显式写了就用写的，否则用目录里的默认值，再没有就用兜底值
    pub fn val(&self, def: Option<&'static EffectDef>, key: &str, fallback: f64) -> f64 {
        if let Some(v) = self
            .params
            .get(key)
            .and_then(|v| v.trim().parse::<f64>().ok())
        {
            return v;
        }
        param_default(def, key)
            .and_then(|d| d.parse::<f64>().ok())
            .unwrap_or(fallback)
    }
    pub fn text(&self, def: Option<&'static EffectDef>, key: &str) -> String {
        if let Some(v) = self.params.get(key) {
            return v.clone();
        }
        param_default(def, key).unwrap_or("").to_string()
    }
    pub fn has_dur(&self) -> bool {
        self.params.contains_key("dur")
    }
}

/// 把 `<标签>:种类,键=值|键=值` 拆开。第一个片段带 `=` 的算旧写法。
pub fn parse_body(body: &str) -> Perf {
    let body = body.trim();
    let mut perf = Perf::default();
    // 旧写法 `<camera>:pan=120,-80`：两个数用逗号连着，先单独拿出来，不然会被切成两段
    if let Some(rest) = body
        .strip_prefix("pan=")
        .or_else(|| body.strip_prefix("pan ="))
    {
        let toks: Vec<&str> = rest.split([',', '|']).map(str::trim).collect();
        let is_pair =
            toks.len() >= 2 && toks[0].parse::<f64>().is_ok() && toks[1].parse::<f64>().is_ok();
        if is_pair {
            perf.legacy = true;
            perf.kind = "pan".into();
            perf.params
                .insert("pan".into(), format!("{},{}", toks[0], toks[1]));
            for tok in &toks[2..] {
                if let Some((k, v)) = tok.split_once('=') {
                    perf.params.insert(k.trim().into(), v.trim().into());
                }
            }
            return perf;
        }
    }
    let mut it = body.split([',', '|']).map(str::trim);
    let first = it.next().unwrap_or("").to_string();
    if first.is_empty() {
        return perf;
    }
    match first.split_once('=') {
        Some((k, v)) => {
            perf.legacy = true;
            perf.kind = k.trim().into();
            perf.params.insert(perf.kind.clone(), v.trim().to_string());
        }
        None => perf.kind = first,
    }
    for tok in it {
        if tok.is_empty() {
            continue;
        }
        match tok.split_once('=') {
            Some((k, v)) => {
                perf.params.insert(k.trim().into(), v.trim().into());
            }
            None => {
                perf.params.insert(tok.to_string(), "1".into());
            }
        }
    }
    perf
}

const VIDEO_EXT: &[&str] = &["mp4", "webm", "mov", "mkv", "avi", "m4v", "ogv"];

pub(super) fn has_video_ext(s: &str) -> bool {
    let lower = s.trim().trim_matches('"').trim_matches('\'').to_lowercase();
    VIDEO_EXT
        .iter()
        .any(|e| lower.ends_with(&format!(".{}", e)))
}

pub(super) fn unquote(s: &str) -> &str {
    s.trim().trim_matches('"').trim_matches('\'')
}

/// `<video>`：第一段是文件，后面才是参数。
/// `<video>:a.mp4,dur=90` 没有种类词，按整屏播放算；
/// 写了 `bg` / `insert` / `play` / `stop` 的，文件写在 `src=` 里或直接跟在后面。
pub(super) fn parse_video(body: &str) -> Perf {
    let mut perf = parse_body(body);
    match perf.kind.as_str() {
        "bg" | "insert" | "play" | "stop" => {
            if !perf.params.contains_key("src") {
                // 跟在种类词后面的裸文件名（被当成了「键=1」）挪到 src
                let file = perf
                    .params
                    .iter()
                    .find(|(k, v)| has_video_ext(k) && v.as_str() == "1")
                    .map(|(k, _)| k.clone());
                if let Some(f) = file {
                    perf.params.remove(&f);
                    perf.params.insert("src".into(), f);
                }
            }
        }
        _ => {
            let src = std::mem::take(&mut perf.kind);
            perf.legacy = false;
            // 显式 src= 已经解析进 params（parse_body 会把 src 当成 kind，需保留其值）；
            // 裸文件名才补进 src，不能覆盖用户写的 src。
            if !src.is_empty() {
                perf.params.entry("src".into()).or_insert(src);
            }
            // 旧式顺序参数：<video>:a.mp4,90 里的 90 是时长
            let bare = perf
                .params
                .iter()
                .find(|(k, v)| k.parse::<u64>().is_ok() && v.as_str() == "1")
                .map(|(k, _)| k.clone());
            if let Some(b) = bare {
                perf.params.remove(&b);
                perf.params.insert("dur".into(), b);
            }
        }
    }
    perf
}

/// `<title>:文字|90|anim=pop`：文字、帧数、参数依次用 `|` 隔开
pub(super) fn parse_title(body: &str) -> (Perf, Option<u64>) {
    let mut it = body.split('|');
    let text = it.next().unwrap_or("").trim().to_string();
    let mut perf = Perf {
        kind: String::new(),
        params: BTreeMap::new(),
        legacy: false,
    };
    perf.params.insert("text".into(), text);
    let mut frames: Option<u64> = None;
    for (i, seg) in it.enumerate() {
        let seg = seg.trim();
        if seg.is_empty() {
            continue;
        }
        if i == 0 && seg.parse::<u64>().is_ok() {
            frames = seg.parse::<u64>().ok();
            continue;
        }
        for tok in seg.split([',', '|']) {
            let tok = tok.trim();
            if tok.is_empty() {
                continue;
            }
            match tok.split_once('=') {
                Some((k, v)) => {
                    perf.params.insert(k.trim().into(), v.trim().into());
                }
                None => {
                    perf.params.insert(tok.to_string(), "1".into());
                }
            }
        }
    }
    (perf, frames)
}

/// 按标签用对应的规则拆一行
pub fn parse_any(name: &str, body: &str) -> Perf {
    match name {
        // 图层 JSON 不是常规逗号参数，不能让素材名里的 at= / track= 改写排程。
        "compose" => Perf::default(),
        "at" => {
            let a = super::mark::parse_at(body);
            let mut p = Perf::default();
            if let Some(v) = a.start {
                p.params.insert("at".into(), v.to_string());
            }
            if let Some(v) = a.hold {
                p.params.insert("hold".into(), v.to_string());
            }
            if let Some(v) = a.track {
                p.params.insert("track".into(), v.to_string());
            }
            p
        }
        "video" => parse_video(body),
        "title" => parse_title(body).0,
        _ => parse_body(body),
    }
}

fn frames_param(perf: &Perf) -> Option<u64> {
    perf.params
        .get("dur")
        .or_else(|| perf.params.get("frames"))
        .and_then(|v| v.trim().parse::<f64>().ok())
        .map(|n| n.max(0.0) as u64)
}

/// 一条演出指令自己的帧数（没算覆盖层）
pub fn raw_frames(name: &str, body: &str) -> u64 {
    match name {
        "compose" => super::render::composition(body)
            .map(|(_, frames, _)| frames)
            .unwrap_or(1)
            .clamp(1, 144000),
        "fx" => {
            let perf = parse_body(body);
            if let Some(n) = frames_param(&perf) {
                return n.max(if n == 0 { 0 } else { 1 });
            }
            if perf.legacy {
                return 45;
            }
            match find_kind("fx", &perf.kind) {
                Some(d) if d.timing == "persist" || d.timing == "instant" => 1,
                Some(d) => d.default_dur as u64,
                None => 45,
            }
        }
        "camera" => {
            let perf = parse_body(body);
            if let Some(n) = frames_param(&perf) {
                return n.max(1);
            }
            if perf.legacy {
                return 45;
            }
            match perf.kind.as_str() {
                "handheld" | "pulse" | "reset" => 1,
                _ => find_kind("camera", &perf.kind)
                    .map(|d| d.default_dur as u64)
                    .unwrap_or(1),
            }
        }
        "particle" => parse_body(body).num("dur", 0.0).max(0.0) as u64,
        "act" => {
            let perf = parse_body(body);
            if perf.has_dur() {
                perf.num("dur", 24.0).max(1.0) as u64
            } else {
                find_kind("act", &perf.kind)
                    .map(|d| d.default_dur as u64)
                    .unwrap_or(24)
            }
        }
        "transition" => 0,
        "curtain" => {
            let perf = parse_body(body);
            let d = perf.num("dur", 24.0).max(1.0) as u64;
            match perf.kind.as_str() {
                "closeopen" => 2 * d + perf.num("hold", 12.0).max(0.0) as u64,
                "blink" => 2 * d + perf.num("hold", 6.0).max(0.0) as u64,
                _ => d,
            }
        }
        "title" => {
            let (perf, frames) = parse_title(body);
            frames.or_else(|| frames_param(&perf)).unwrap_or(90)
        }
        "video" => {
            let perf = parse_video(body);
            if let Some(n) = frames_param(&perf) {
                return n;
            }
            match perf.kind.as_str() {
                "bg" => 0,
                "stop" => 1,
                _ => 150,
            }
        }
        "layer" => {
            let perf = parse_body(body);
            if let Some(n) = frames_param(&perf) {
                return n;
            }
            match perf.kind.as_str() {
                "video" => 150,
                _ => 90,
            }
        }
        "at" | "perf" => 0,
        "interactive" => 1,
        _ => 1,
    }
}

/// 一条指令在时间轴上的性质（排时间用）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    /// 只改一下画面状态，占 1 帧
    Instant,
    /// 一直生效的滤镜 / 手持晃动：默认不占时间
    Persist,
    /// 占时间：后面的指令等它播完
    Timed,
    /// 叠在别的指令上：粒子、立绘小动作、背景视频，从不占时间
    Overlay,
}

pub fn class(name: &str, body: &str) -> Class {
    match name {
        "particle" | "act" | "layer" => Class::Overlay,
        "curtain" | "compose" => Class::Timed,
        "video" => {
            let perf = parse_video(body);
            if perf.kind == "stop" {
                Class::Instant
            } else if matches!(perf.kind.as_str(), "bg" | "insert") {
                Class::Overlay
            } else {
                Class::Timed
            }
        }
        "fx" | "camera" => {
            let perf = parse_any(name, body);
            if perf.kind == "clear"
                || perf.kind == "stop"
                || (name == "camera" && perf.kind == "reset" && !perf.legacy)
            {
                return Class::Instant;
            }
            match find_kind(name, &perf.kind).map(|d| d.timing.as_str()) {
                Some("persist") => Class::Persist,
                Some("instant") => Class::Instant,
                Some(_) => Class::Timed,
                // 最早的键=值天气 / 滤镜（rain、vignette、grade…）目录里没有，也算持续型
                None if is_legacy_persist(name, &perf.kind) => Class::Persist,
                None => Class::Timed,
            }
        }
        "at" | "perf" | "weather" => Class::Persist,
        "interactive" => Class::Persist,
        _ => Class::Instant,
    }
}

fn is_legacy_persist(name: &str, kind: &str) -> bool {
    match name {
        "fx" => matches!(
            kind,
            "rain"
                | "snow"
                | "fog"
                | "dust"
                | "mist"
                | "ember"
                | "vignette"
                | "dim"
                | "letterbox"
                | "grade"
        ),
        "camera" => matches!(kind, "grade"),
        _ => false,
    }
}
