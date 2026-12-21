//! `<fx>` 分支的编译辅助：持续滤镜/氛围/瞬时特效与旧写法滤镜（rain/grade/...）。
use super::apply::{apply_mood, clear_lens, cue, pan_to, set_lens, Ctx};
use super::catalog::{defaults, find_kind};
use super::parse::parse_body;
use crate::error::Diagnostics;
use crate::model::*;
use std::collections::BTreeMap;

pub(super) fn apply_fx(
    body: &str,
    ctx: &Ctx,
    scene: &mut Scene,
    cues: &mut Vec<Cue>,
    diag: &mut Diagnostics,
    unknown: impl Fn(&mut Diagnostics),
) -> Option<Transition> {
    let perf = parse_body(body);
    let def = find_kind("fx", &perf.kind);
    let kind = perf.kind.as_str();
    let off = matches!(perf.get("amount"), Some(v) if v == "0" || v.eq_ignore_ascii_case("off") || v == "none" || v == "clear");
    // 旧写法的数值挂在「键=值」的那个键上（<fx>:flash=0.8），新写法才认 amount / strength
    let strength = |key: &str, fallback: f64| {
        if perf.legacy {
            perf.num(kind, fallback)
        } else {
            perf.val(def, key, fallback)
        }
    };
    if kind == "clear" {
        clear_lens(scene);
        return None;
    }
    if kind == "stop" {
        for k in perf.params.keys() {
            set_lens(scene, k, 0.0);
        }
        if perf.params.contains_key("grade") {
            scene.grade = "none".into();
        }
        return None;
    }
    if let Some(d) = def {
        if d.timing == "persist" {
            let amount = strength("amount", 1.0).clamp(0.0, 1.0);
            match kind {
                "bars" => {
                    scene.lens.bars = perf.val(def, "size", 120.0).max(0.0);
                }
                "mask" => {
                    // 半径写到 0 也有「关掉」的意思：演出台「结尾还原」靠它撤掉聚光蒙层（蒙层没有 amount 参数）
                    let radius = perf.val(def, "radius", 420.0);
                    scene.lens.mask = if off || radius <= 0.0 { 0.0 } else { amount.max(0.4) };
                    scene.lens.mask_target = perf.text(def, "target").trim().to_string();
                    scene.lens.mask_r = radius;
                    scene.lens.mask_soft = perf.val(def, "soft", 240.0);
                    let (w, h) = (
                        ctx.project.config.width as f64,
                        ctx.project.config.height as f64,
                    );
                    let (mx, my) = pan_to(scene, &scene.lens.mask_target, 1.0, w, h)
                        .map(|(x, y)| (w / 2.0 - x, h / 2.0 - y))
                        .unwrap_or((w / 2.0, h / 2.0));
                    scene.lens.mask_x = if perf.params.contains_key("x") {
                        perf.num("x", mx)
                    } else {
                        mx
                    };
                    scene.lens.mask_y = if perf.params.contains_key("y") {
                        perf.num("y", my)
                    } else {
                        my
                    };
                }
                "speed" => {
                    scene.lens.speed = amount;
                    scene.lens.speed_dir = perf.text(def, "dir");
                }
                "vignette" => scene.vignette = amount,
                "dim" => scene.dim = amount * 0.9,
                "grade" => {
                    scene.grade = perf
                        .get("grade")
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| d.macro_params[0].default.clone());
                }
                other => {
                    if d.group == "mood" {
                        apply_mood(scene, other, amount);
                    } else if !set_lens(scene, other, amount) {
                        unknown(diag);
                    }
                    // 各自的详细参数原样存进 params，前端按名字取
                    for (k, v) in &perf.params {
                        if k != "amount" && k != "dur" {
                            scene.lens_params.insert(k.clone(), v.clone());
                        }
                    }
                }
            }
            return None;
        }
        if d.timing == "timed" {
            let mut params = defaults(d);
            for (k, v) in &perf.params {
                params.insert(k.clone(), v.clone());
            }
            let frames = if perf.has_dur() {
                perf.num("dur", d.default_dur as f64) as u64
            } else {
                d.default_dur as u64
            };
            // 方向、次数等附加参数也带给前端，供震屏、闪电用
            let mut extra: BTreeMap<String, String> = params
                .iter()
                .filter(|(k, _)| !matches!(k.as_str(), "amount" | "strength" | "color" | "dur"))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            match kind {
                // 这三个沿用最早的画面状态，前端已经有现成画法
                "flash" => {
                    scene.flash = strength("amount", 0.9).max(0.15);
                    scene.flash_color = perf.text(Some(d), "color");
                    scene.fx_params = extra;
                }
                "shake" => {
                    let scope = perf.get("target").unwrap_or("").trim().to_ascii_lowercase();
                    let background_only = matches!(scope.as_str(), "background" | "bg" | "背景");
                    extra.remove("target");
                    if background_only {
                        extra.insert("target".into(), "background".into());
                    }
                    scene.shake = strength("strength", 14.0).max(1.0);
                    scene.fx_params = extra;
                }
                "glitch" => {
                    scene.glitch = strength("amount", 0.8).max(0.2);
                    scene.fx_params = extra;
                }
                _ => cues.push(cue(ctx, Some(d), "fx", frames, params)),
            }
            return None;
        }
    }
    // 最早的 <fx>:rain / vignette=0.5 / grade=cold 写法
    // 不在这张名单里的（如 <fx>:message、<fx>:hide_dialogue）既没有新目录条目、也不是旧写法：
    // 只有「不报错但什么也不发生」的假控件最坑，这里明确报出来
    const LEGACY_FX: &[&str] = &[
        "rain",
        "snow",
        "fog",
        "dust",
        "mist",
        "ember",
        "flash",
        "shake",
        "glitch",
        "vignette",
        "dim",
        "letterbox",
        "grade",
        "clear",
    ];
    if crate::layout::parse_kv(body)
        .iter()
        .any(|(k, _)| LEGACY_FX.contains(&k.as_str()))
    {
        crate::timeline::apply_fx_body(scene, body);
    } else {
        unknown(diag);
    }
    None
}
