//! 目录参数规格辅助：合并宏参数/详细参数、合成动作表、主参数与目标支持判断。

use super::super::catalog::{EffectDef, ParamDef};

pub(super) const TIME_KEYS: &[&str] = &["dur", "frames", "at", "hold", "track"];

pub(super) fn fields(def: &EffectDef) -> Vec<&ParamDef> {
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
pub(super) enum Synthetic {
    Weather(&'static str),
    WeatherClear,
    PropShow,
    PropClear,
}

pub(super) fn synthetic(action: &str) -> Option<Synthetic> {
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

pub(super) fn time_param(def: &EffectDef) -> &'static str {
    if matches!(def.tag.as_str(), "title" | "transition") {
        "frames"
    } else {
        "dur"
    }
}

pub(super) fn primary(def: &EffectDef) -> Option<&ParamDef> {
    if def.timing == "instant" {
        return None;
    }
    fields(def).into_iter().find(|p| {
        !TIME_KEYS.contains(&p.key.as_str()) && matches!(p.kind.as_str(), "int" | "float")
    })
}

pub(super) fn supports_target(def: &EffectDef) -> bool {
    fields(def).iter().any(|p| p.key == "target") || def.id == "fx.shake"
}
