//! 声音：背景音乐淡入淡出。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 声音：背景音乐淡入淡出 ----
    d(
        &mut v,
        def(
            "fx.bgm.fade",
            "audio",
            "fx",
            "bgm.fade",
            "背景音乐淡入淡出",
            "让正在播放的背景音乐在指定时间内淡入、淡出，或先淡入再淡出",
            "timed",
            30,
            vec![pe(
                "mode",
                "方式",
                &[("in", "淡入"), ("out", "淡出"), ("inout", "淡入淡出")],
                "in",
                "淡入从无声到正常音量，淡出从正常音量到无声，淡入淡出先淡入再淡出",
            ), dur(30)],
            vec![],
        ),
    );
    v
}
