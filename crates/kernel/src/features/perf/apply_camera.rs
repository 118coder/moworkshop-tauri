//! `<camera>` 分支的编译辅助：推拉摇移、聚焦、手持/呼吸、震屏与复位补间。
use super::apply::{cam_map, clamp_pan, pan_to, Ctx};
use super::catalog::find_kind;
use super::parse::parse_body;
use crate::error::{Diagnostics, EfError};
use crate::model::*;
use std::collections::BTreeMap;

pub(super) fn apply_camera(
    body: &str,
    ctx: &Ctx,
    scene: &mut Scene,
    cues: &mut Vec<Cue>,
    diag: &mut Diagnostics,
    unknown: impl Fn(&mut Diagnostics),
) -> Option<Transition> {
    const LEGACY: &[&str] = &[
        "push", "zoom", "shake", "pan", "pan_x", "pan_y", "x", "y", "focus", "grade", "reset",
        "clear",
    ];
    let perf = parse_body(body);
    let def = find_kind("camera", &perf.kind);
    let kind = perf.kind.as_str();
    let (w, h) = (
        ctx.project.config.width.max(1) as f64,
        ctx.project.config.height.max(1) as f64,
    );
    let from = scene.camera.clone();
    // 手持晃动、呼吸缩放是持续的镜头状态，不是补间
    match kind {
        "handheld" if !perf.legacy => {
            scene.camera.handheld = perf.val(def, "strength", 4.0).max(0.0);
            scene.camera.handheld_period = perf.val(def, "period", 90.0).max(5.0);
            return None;
        }
        "pulse" if !perf.legacy => {
            scene.camera.pulse = perf.val(def, "strength", 0.012).max(0.0);
            scene.camera.pulse_period = perf.val(def, "period", 60.0).max(5.0);
            return None;
        }
        _ => {}
    }
    // 新写法的「镜头震动」是一次的，沿用会自己衰减的 scene.shake
    if kind == "shake" && !perf.legacy {
        scene.shake = perf.val(def, "strength", 10.0).max(1.0);
        scene.fx_params = [("dir", perf.text(def, "dir"))]
            .iter()
            .map(|(k, v)| (k.to_string(), v.clone()))
            .collect();
        return None;
    }
    let mut to = from.clone();
    let mut reset = false;
    match kind {
        "push" | "zoom" | "quick" | "slow" | "zoomout" | "out" | "pull" | "wide" => {
            // 旧写法 push=12 表示推近 12%
            let n = if perf.legacy {
                perf.num(kind, 1.2)
            } else {
                perf.val(def, "amount", 1.2)
            };
            to.push = if perf.legacy && n >= 10.0 {
                1.0 + n / 100.0
            } else {
                n
            };
            to.push = to.push.max(0.2);
        }
        "pan" => {
            if let Some(v) = perf.get("pan") {
                let (x, y) = v.split_once(',').unwrap_or((v, "0"));
                to.pan_x = x.trim().parse().unwrap_or(0.0);
                to.pan_y = y.trim().parse().unwrap_or(0.0);
            } else {
                to.pan_x = perf.val(def, "x", 0.0);
                to.pan_y = perf.val(def, "y", 0.0);
            }
        }
        "pan_x" | "x" => to.pan_x = perf.num(kind, 0.0),
        "pan_y" | "y" => to.pan_y = perf.num(kind, 0.0),
        "panby" | "drift" => {
            to.pan_x = from.pan_x + perf.val(def, "dx", 0.0);
            to.pan_y = from.pan_y + perf.val(def, "dy", 0.0);
        }
        "focus" => {
            let name = perf.text(def, "target").trim().to_string();
            if name.is_empty() && perf.legacy {
                to.focus = perf.num("focus", 1.0);
            } else {
                to.push = perf.val(def, "amount", 1.35).max(0.2);
                match pan_to(scene, &name, to.push, w, h) {
                    Some((x, y)) => {
                        to.pan_x = x;
                        to.pan_y = y;
                    }
                    None if !name.is_empty() => diag.warn(
                        EfError::new(
                            "W_PERF_TARGET",
                            format!("舞台上现在没有「{}」，镜头推到了画面中间", name),
                        )
                        .at(ctx.line)
                        .hint("先让这个角色出场，或把对象留空"),
                    ),
                    None => {}
                }
            }
        }
        "rot" | "tilt" => to.rot = perf.val(def, "angle", 0.0),
        "shake" => to.shake = perf.num("shake", 10.0),
        "grade" => {
            let g = perf.get("grade").unwrap_or("none").to_string();
            to.grade = g.clone();
            scene.grade = g;
        }
        "reset" | "clear" => {
            to = CameraState::default();
            reset = true;
        }
        _ => {}
    }
    if reset {
        scene.grade = "none".into();
    }
    if def.is_none() && !LEGACY.contains(&kind) {
        unknown(diag);
    }
    // 补间时长：写了 dur 就按 dur；旧写法不补间；新写法的复位是立刻的，其余用目录里的默认时长
    let tween = if perf.has_dur() {
        perf.num("dur", 0.0) as u64
    } else if perf.legacy || kind == "reset" {
        0
    } else {
        def.map(|d| d.default_dur as u64).unwrap_or(0)
    };
    let tween = tween.min(ctx.frames.max(1));
    if !perf.legacy && kind != "reset" {
        clamp_pan(&mut to, w, h);
    }
    scene.camera = to.clone();
    if tween > 0 {
        cues.push(Cue {
            id: def
                .map(|d| d.id.clone())
                .unwrap_or_else(|| "camera.push".into()),
            line: ctx.line,
            start: ctx.start,
            frames: tween,
            kind: "camera".into(),
            target: String::new(),
            params: BTreeMap::new(),
            from: cam_map(&from),
            to: cam_map(&to),
            ease: perf.get("ease").unwrap_or("inout").to_string(),
            loop_frames: 0,
            end: 0,
            track: 0,
            muted: false,
        });
    }
    None
}
