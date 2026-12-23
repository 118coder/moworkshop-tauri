//! 氛围：一键套用的组合画面预设。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 氛围（一键套用的组合画面） ----
    d(
        &mut v,
        mood("memory", "回忆", "泛黄柔光，边缘压暗，像隔着时间看过去"),
    );
    d(
        &mut v,
        mood("dream", "梦境", "过曝的柔光和轻雾，颜色淡淡的"),
    );
    d(&mut v, mood("tense", "紧张", "冷调、强暗角，带一点集中线"));
    d(&mut v, mood("horror", "恐怖", "脏旧胶片、重暗角、扫描线"));
    d(
        &mut v,
        mood("retro", "复古胶片", "颗粒划痕、泛黄、宽银幕黑边"),
    );
    d(
        &mut v,
        mood("cyber", "霓虹信号", "色差、扫描线和冷艳的高光"),
    );
    v
}
