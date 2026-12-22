//! 把一条演出指令编译进场景状态：`Ctx`/`Open` 上下文、cue 构造、镜头/滤镜状态辅助、
//! `apply` 分发、循环段事件计算与视频路径解析。
//!
//! `<fx>` 与 `<camera>` 的细节分支分别在同级 `apply_fx.rs`、`apply_camera.rs`；
//! 本模块只做公共上下文、通用画面状态辅助和按标签分发。
use super::apply_camera::apply_camera;
use super::apply_fx::apply_fx;
use super::catalog::{defaults, find, find_kind, find_video, EffectDef};
use super::parse::{has_video_ext, parse_body, parse_title, parse_video, unquote};
use super::render::composition;
use crate::error::{Diagnostics, EfError};
use crate::model::*;
use std::collections::BTreeMap;

// ============================================================================
// 编译：把一条演出指令作用到画面上
// ============================================================================

/// 编译这一条指令时需要知道的上下文
pub struct Ctx<'a> {
    pub project: &'a Project,
    pub line: usize,
    /// 这条指令的起始帧
    pub start: u64,
    /// 这条指令的帧数
    pub frames: u64,
    /// 这条指令在演出段里从段头算的偏移；不在演出段里 = 0
    pub rel: u64,
    /// 所在演出段的长度（帧）；不在演出段里 = 0
    pub block_len: u64,
    /// 所在演出段是不是后台循环
    pub block_loop: bool,
}

/// 一条「一直生效、直到被停掉」的演出事件（粒子、背景视频）
#[derive(Debug, Clone)]
pub struct Open {
    pub idx: usize,
    pub family: &'static str,
    pub name: String,
}

pub(super) fn cue(
    ctx: &Ctx,
    def: Option<&'static EffectDef>,
    kind: &str,
    frames: u64,
    params: BTreeMap<String, String>,
) -> Cue {
    Cue {
        id: def.map(|d| d.id.clone()).unwrap_or_default(),
        line: ctx.line,
        start: ctx.start,
        frames,
        kind: kind.to_string(),
        params,
        ..Default::default()
    }
}

pub(super) fn set_lens(scene: &mut Scene, key: &str, amount: f64) -> bool {
    let l = &mut scene.lens;
    match key {
        "film" => l.film = amount,
        "ca" => l.ca = amount,
        "bloom" => l.bloom = amount,
        "blur" => l.blur = amount,
        "mono" => l.mono = amount,
        "invert" => l.invert = amount,
        "pixel" => l.pixel = amount,
        "speed" => l.speed = amount,
        "godray" => l.godray = amount,
        "bgblur" => l.bgblur = amount,
        "scan" => l.scan = amount,
        "mask" => l.mask = amount,
        "bars" => l.bars = amount,
        _ => return false,
    }
    true
}

pub(super) fn clear_lens(scene: &mut Scene) {
    scene.lens = LensState::default();
    scene.weather = WeatherState::default();
    scene.grade = "none".into();
    scene.vignette = 0.0;
    scene.dim = 0.0;
}

/// 氛围预设：一个名字 = 一整套滤镜
pub(super) fn apply_mood(scene: &mut Scene, kind: &str, k: f64) {
    let l = &mut scene.lens;
    let g = match kind {
        "memory" => {
            l.bloom = 0.55 * k;
            l.blur = 0.16 * k;
            scene.vignette = 0.5 * k;
            l.mono = 0.15 * k;
            "warm"
        }
        "dream" => {
            l.bloom = 0.8 * k;
            l.blur = 0.22 * k;
            scene.vignette = 0.35 * k;
            "pastel"
        }
        "tense" => {
            l.speed = 0.5 * k;
            scene.vignette = 0.8 * k;
            scene.dim = 0.12 * k;
            "cold"
        }
        "horror" => {
            l.film = 0.8 * k;
            scene.vignette = 0.95 * k;
            scene.dim = 0.3 * k;
            l.scan = 0.3 * k;
            "horror"
        }
        "retro" => {
            l.film = 1.0 * k;
            l.bars = 110.0 * k;
            l.scan = 0.25 * k;
            scene.vignette = 0.6 * k;
            "sepia"
        }
        "cyber" => {
            l.ca = 0.7 * k;
            l.scan = 0.4 * k;
            l.bloom = 0.5 * k;
            "cold"
        }
        _ => return,
    };
    scene.grade = g.into();
}

pub(super) fn cam_map(c: &CameraState) -> BTreeMap<String, String> {
    // push = 0 表示「默认倍率」，对前端来说就是 1 倍
    [
        ("push", if c.push > 0.01 { c.push } else { 1.0 }),
        ("panX", c.pan_x),
        ("panY", c.pan_y),
        ("rot", c.rot),
    ]
    .iter()
    .map(|(k, v)| (k.to_string(), format!("{}", v)))
    .collect()
}

/// 平移不能把画面推出画布：镜头放大 p 倍时，最多只能挪画布的 (1 - 1/p)
pub(super) fn clamp_pan(c: &mut CameraState, w: f64, h: f64) {
    let p = c.push.max(0.05);
    let mx = (w / 2.0) * (1.0 - 1.0 / p).abs();
    let my = (h / 2.0) * (1.0 - 1.0 / p).abs();
    c.pan_x = c.pan_x.clamp(-mx, mx);
    c.pan_y = c.pan_y.clamp(-my, my);
}

/// 镜头对准某个角色：让它的脸落在画面正中
pub(super) fn pan_to(scene: &Scene, name: &str, push: f64, w: f64, h: f64) -> Option<(f64, f64)> {
    let sp = scene
        .sprites
        .iter()
        .rev()
        .find(|s| s.name == name || s.portrait == name)?;
    let (tx, ty) = if sp.fit == "natural" {
        (sp.x, sp.y + h * 0.12)
    } else {
        (sp.x, sp.y - h * 0.12)
    };
    Some((-push * (tx - w / 2.0), -push * (ty - h / 2.0)))
}

pub(super) fn resolve_video(project: &Project, src: &str) -> String {
    let s = unquote(src);
    if s.is_empty() {
        return String::new();
    }
    if let Some(m) = project.media.iter().find(|m| m.name == s) {
        if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
            if !fp.is_empty() && fp != "None" {
                return fp.replace('\\', "/");
            }
        }
    }
    let s = s.replace('\\', "/");
    let absolute = s.len() >= 3 && s.as_bytes()[1] == b':'
        || s.starts_with('/')
        || s.starts_with("@/")
        || s.starts_with("@video/")
        || s.starts_with("@builtin/")
        || s.starts_with("http://")
        || s.starts_with("https://");
    if absolute || !has_video_ext(&s) {
        return s;
    }
    // 相对路径：按工程目录（`@/`）理解，和服务端的素材通道一致
    let s = s.trim_start_matches("./");
    format!("@/{}", s)
}

/// 自定义轨道素材解析：素材名 -> 文件路径；相对路径按工程目录（`@/`）理解。
pub(super) fn resolve_asset(project: &Project, src: &str) -> String {
    let s = unquote(src);
    if s.is_empty() {
        return String::new();
    }
    if let Some(m) = project.media.iter().find(|m| m.name == s) {
        if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
            if !fp.is_empty() && fp != "None" {
                return fp.replace('\\', "/");
            }
        }
    }
    let s = s.replace('\\', "/");
    let absolute = s.len() >= 3 && s.as_bytes()[1] == b':'
        || s.starts_with('/')
        || s.starts_with("@/")
        || s.starts_with("@video/")
        || s.starts_with("@builtin/")
        || s.starts_with("http://")
        || s.starts_with("https://");
    if absolute {
        return s;
    }
    let s = s.trim_start_matches("./");
    format!("@/{}", s)
}

/// 把一条演出扩展行作用到画面上。返回「待用的转场」（`<transition>` 行才有）。
pub fn apply(
    name: &str,
    body: &str,
    ctx: &Ctx,
    scene: &mut Scene,
    open: &mut Vec<Open>,
    cues: &mut Vec<Cue>,
    diag: &mut Diagnostics,
) -> Option<Transition> {
    let unknown = |diag: &mut Diagnostics| {
        diag.warn(
            EfError::new(
                "W_PERF_UNKNOWN",
                format!("不认识的演出指令「<{}>:{}」，这一行没有效果", name, body),
            )
            .at(ctx.line)
            .hint("在演出台的效果目录里挑一个，或对照 perf.rs 开头的写法说明"),
        );
    };
    match name {
        "compose" => {
            if let Some((title, frames, data)) = composition(body) {
                let params = BTreeMap::from([
                    ("name".into(), title),
                    ("data".into(), data),
                    ("frames".into(), frames.to_string()),
                ]);
                let mut event = cue(ctx, None, "compose", ctx.frames, params);
                event.id = "compose.scene".into();
                event.loop_frames = loop_of(ctx);
                cues.push(event);
            } else {
                diag.warn(
                    EfError::new(
                        "W_COMPOSE",
                        "演出模板格式不完整、版本不支持、组合引用或翻转轨道无效，请检查模板后重试",
                    )
                    .at(ctx.line),
                );
            }
            None
        }
        "fx" => apply_fx(body, ctx, scene, cues, diag, unknown),
        "camera" => apply_camera(body, ctx, scene, cues, diag, unknown),
        "particle" => {
            let perf = parse_body(body);
            if perf.kind == "stop" {
                let names: Vec<String> = perf.params.keys().cloned().collect();
                open.retain(|o| {
                    if o.family != "particle" {
                        return true;
                    }
                    if names.is_empty() || names.contains(&o.name) {
                        cues[o.idx].frames = ctx.start.saturating_sub(cues[o.idx].start).max(1);
                        false
                    } else {
                        true
                    }
                });
                return None;
            }
            let def = match find_kind("particle", &perf.kind) {
                Some(d) => d,
                None => {
                    unknown(diag);
                    return None;
                }
            };
            let frames = ctx.frames;
            let mut params = defaults(def);
            params.insert("preset".into(), perf.kind.clone());
            for (k, v) in &perf.params {
                params.insert(k.clone(), v.clone());
            }
            let idx = cues.len();
            cues.push(Cue {
                id: def.id.clone(),
                line: ctx.line,
                start: ctx.start,
                frames,
                kind: "particle".into(),
                params,
                loop_frames: loop_of(ctx),
                ..Default::default()
            });
            if frames == 0 {
                open.push(Open {
                    idx,
                    family: "particle",
                    name: perf.kind.clone(),
                });
            }
            None
        }
        "curtain" => {
            let perf = parse_body(body);
            let def = find_kind("curtain", &perf.kind);
            let action = perf.kind.clone();
            if def.is_none() {
                unknown(diag);
                return None;
            }
            let mode = if perf.get("mode").is_some() {
                perf.text(def, "mode")
            } else if !scene.curtain.mode.is_empty() {
                scene.curtain.mode.clone()
            } else {
                perf.text(def, "mode")
            };
            let color = {
                let c = perf.text(def, "color");
                if c.is_empty() {
                    "#000000".into()
                } else {
                    c
                }
            };
            let d = perf.val(def, "dur", 24.0).max(1.0) as u64;
            let hold = perf.val(def, "hold", 12.0).max(0.0) as u64;
            let size = perf.val(def, "size", 0.0).max(0.0);
            if matches!(action.as_str(), "closeopen" | "blink") {
                // 往返幕布（眨眼 / 合上再打开）结束时画面必定恢复打开，不能把 scene.curtain.closed
                // 留在 true，否则 open cue 结束后的下一帧会回退成全屏黑屏；同时保留先前黑边/模式设置。
                scene.curtain.closed = false;
            } else {
                scene.curtain = CurtainState {
                    closed: action == "close",
                    mode: mode.clone(),
                    color: color.clone(),
                    size,
                };
            }
            let mut push = |a: &str, at: u64, frames: u64| {
                let mut params = BTreeMap::new();
                params.insert("action".into(), a.to_string());
                params.insert("mode".into(), mode.clone());
                params.insert("color".into(), color.clone());
                params.insert("soft".into(), format!("{}", perf.val(def, "soft", 0.0)));
                cues.push(Cue {
                    id: def.unwrap().id.clone(),
                    line: ctx.line,
                    start: ctx.start + at,
                    frames,
                    kind: "curtain".into(),
                    params,
                    ease: "inout".into(),
                    loop_frames: loop_of(ctx),
                    ..Default::default()
                });
            };
            match action.as_str() {
                "close" => push("close", 0, d),
                "open" => push("open", 0, d),
                "closeopen" | "blink" => {
                    push("close", 0, d);
                    push("hold", d, hold);
                    push("open", d + hold, d);
                }
                _ => {}
            }
            None
        }
        "transition" => {
            let perf = parse_body(body);
            let def = match find_kind("transition", &perf.kind) {
                Some(d) => d,
                None => {
                    unknown(diag);
                    return None;
                }
            };
            let c = perf.text(Some(def), "color");
            let t = Transition {
                method: format!("mw:{}", perf.kind),
                frames: perf.val(Some(def), "frames", 24.0).max(1.0) as u64,
                effect: perf.kind.clone(),
                dir: perf.text(Some(def), "dir"),
                color: if c.is_empty() { "#000000".into() } else { c },
                alpha_mode: "cross".into(),
                ..Default::default()
            };
            Some(t)
        }
        "act" => {
            let perf = parse_body(body);
            let def = match find_kind("act", &perf.kind) {
                Some(d) => d,
                None => {
                    unknown(diag);
                    return None;
                }
            };
            let mut params = defaults(def);
            params.insert("preset".into(), perf.kind.clone());
            for (k, v) in &perf.params {
                params.insert(k.clone(), v.clone());
            }
            let frames = ctx.frames.max(1);
            let target = perf.text(Some(def), "target").trim().to_string();
            if !target.is_empty() && !scene.sprites.iter().any(|s| s.name == target) {
                diag.warn(
                    EfError::new(
                        "W_PERF_TARGET",
                        format!("舞台上现在没有「{}」，这个动作没有地方落", target),
                    )
                    .at(ctx.line)
                    .hint("先让这个角色出场，或把对象留空（= 当前说话的人）"),
                );
            }
            cues.push(Cue {
                id: def.id.clone(),
                line: ctx.line,
                start: ctx.start,
                frames,
                kind: "act".into(),
                target,
                params,
                loop_frames: loop_of(ctx),
                ..Default::default()
            });
            None
        }
        "video" => {
            let perf = parse_video(body);
            if perf.kind == "stop" {
                open.retain(|o| {
                    if o.family != "video" {
                        return true;
                    }
                    cues[o.idx].frames = ctx.start.saturating_sub(cues[o.idx].start).max(1);
                    false
                });
                return None;
            }
            let src = perf.text(None, "src");
            let mode = if perf.kind.is_empty() {
                "play".to_string()
            } else {
                perf.kind.clone()
            };
            let def = find_video(&mode);
            if src.is_empty() {
                unknown(diag);
                return None;
            }
            let key = resolve_video(ctx.project, &src);
            let mut params = def.map(defaults).unwrap_or_default();
            for (k, v) in &perf.params {
                params.insert(k.clone(), v.clone());
            }
            params.insert("src".into(), key.clone());
            params.insert("mode".into(), mode.clone());
            let frames = ctx.frames;
            let idx = cues.len();
            cues.push(Cue {
                id: def
                    .map(|d| d.id.clone())
                    .unwrap_or_else(|| "video.play".into()),
                line: ctx.line,
                start: ctx.start,
                frames,
                kind: "video".into(),
                params,
                loop_frames: loop_of(ctx),
                ..Default::default()
            });
            if frames == 0 {
                open.push(Open {
                    idx,
                    family: "video",
                    name: key,
                });
            }
            None
        }
        "title" => {
            let (perf, _) = parse_title(body);
            let text = perf.get("text").unwrap_or("").trim().to_string();
            scene.title = if text.is_empty() { None } else { Some(text) };
            let styled = perf.params.keys().any(|k| k != "text" && k != "frames");
            let def = find("text.title");
            scene.title_fx = TitleFx {
                styled,
                anim: perf.text(def, "anim"),
                color: perf.text(def, "color"),
                size: perf.val(def, "size", 72.0),
                x: perf.val(def, "x", 960.0),
                y: perf.val(def, "y", 460.0),
                align: perf.text(def, "align"),
                style: perf.text(def, "style"),
            };
            None
        }
        "weather" => {
            for (k, v) in crate::layout::parse_kv(body) {
                crate::timeline::apply_weather(scene, &k, &v);
            }
            None
        }
        "prop" => {
            crate::timeline::add_prop(scene, ctx.project, body);
            None
        }
        "layer" => {
            let perf = parse_body(body);
            let def = find_kind("layer", &perf.kind);
            let Some(def) = def else {
                unknown(diag);
                return None;
            };
            let src = perf.text(Some(def), "src");
            if src.trim().is_empty() {
                unknown(diag);
                return None;
            }
            let key = resolve_asset(ctx.project, &src);
            let mut params = defaults(def);
            for (k, v) in &perf.params {
                params.insert(k.clone(), v.clone());
            }
            params.insert("src".into(), key);
            let kind = if def.kind == "audio" { "audio" } else { "image" };
            cues.push(Cue {
                id: def.id.clone(),
                line: ctx.line,
                start: ctx.start,
                frames: ctx.frames,
                kind: kind.into(),
                params,
                loop_frames: loop_of(ctx),
                ..Default::default()
            });
            None
        }
        _ => None,
    }
}

/// 后台循环段里的演出事件每隔一轮重播一次；普通演出段不循环
fn loop_of(ctx: &Ctx) -> u64 {
    if ctx.block_loop && ctx.block_len > 0 {
        ctx.block_len
    } else {
        0
    }
}
