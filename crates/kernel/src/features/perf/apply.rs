//! 把一条演出指令编译进场景状态：`Ctx`/`Open` 上下文、cue 构造、镜头/滤镜状态辅助、
//! `apply` 分发、循环段事件计算与视频路径解析。
//!
//! `<fx>` 与 `<camera>` 的细节分支分别在同级 `apply_fx.rs`、`apply_camera.rs`；
//! 本模块只做公共上下文、通用画面状态辅助和按标签分发。
//! 上下文类型/`cue` 在 `apply/context.rs`，画面状态辅助在 `apply/state.rs`，
//! 路径解析在 `apply/paths.rs`；本文件保留分发入口与公共路径。
use super::apply_camera::apply_camera;
use super::apply_fx::apply_fx;
use super::catalog::{defaults, find, find_kind, find_video};
use super::parse::{parse_body, parse_title, parse_video};
use super::render::composition;
use crate::error::{Diagnostics, EfError};
use crate::model::*;
use std::collections::BTreeMap;

#[path = "apply/context.rs"]
mod context;
#[path = "apply/state.rs"]
mod state;
#[path = "apply/paths.rs"]
mod paths;

pub use context::{Ctx, Open};
pub(super) use context::cue;
pub(super) use paths::{resolve_asset, resolve_video};
pub(super) use state::{apply_mood, cam_map, clamp_pan, clear_lens, pan_to, set_lens};

// ============================================================================
// 编译：把一条演出指令作用到画面上
// ============================================================================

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
