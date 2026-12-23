//! 公共画面状态辅助：镜头滤镜、氛围预设、镜头参数映射/夹取/对准。

use crate::model::*;
use std::collections::BTreeMap;

pub(crate) fn set_lens(scene: &mut Scene, key: &str, amount: f64) -> bool {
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

pub(crate) fn clear_lens(scene: &mut Scene) {
    scene.lens = LensState::default();
    scene.weather = WeatherState::default();
    scene.grade = "none".into();
    scene.vignette = 0.0;
    scene.dim = 0.0;
}

/// 氛围预设：一个名字 = 一整套滤镜
pub(crate) fn apply_mood(scene: &mut Scene, kind: &str, k: f64) {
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

pub(crate) fn cam_map(c: &CameraState) -> BTreeMap<String, String> {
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
pub(crate) fn clamp_pan(c: &mut CameraState, w: f64, h: f64) {
    let p = c.push.max(0.05);
    let mx = (w / 2.0) * (1.0 - 1.0 / p).abs();
    let my = (h / 2.0) * (1.0 - 1.0 / p).abs();
    c.pan_x = c.pan_x.clamp(-mx, mx);
    c.pan_y = c.pan_y.clamp(-my, my);
}

/// 镜头对准某个角色：让它的脸落在画面正中
pub(crate) fn pan_to(scene: &Scene, name: &str, push: f64, w: f64, h: f64) -> Option<(f64, f64)> {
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
