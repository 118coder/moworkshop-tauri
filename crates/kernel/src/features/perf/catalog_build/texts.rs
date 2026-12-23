//! 文字：标题与浮动文字。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 文字 ----
    const TEXT_ANIM: &[(&str, &str)] = &[
        ("fade", "淡入"),
        ("typewriter", "逐字打出"),
        ("pop", "弹出"),
        ("slide", "滑入"),
        ("shake", "抖动"),
        ("wave", "波动"),
        ("flash", "闪现"),
    ];
    const TEXT_STYLE: &[(&str, &str)] = &[
        ("plain", "无"),
        ("shadow", "投影"),
        ("stroke", "描边"),
        ("box", "底框"),
    ];
    let text = |id: &str,
                kind: &str,
                name: &str,
                doc: &str,
                default_dur: u32,
                size: i32,
                y: i32,
                anim: &str| {
        def(
            id,
            "text",
            "title",
            kind,
            name,
            doc,
            "timed",
            default_dur,
            vec![
                p("text", "文字", "text", 0.0, 0.0, 0.0, "", "要显示的文字"),
                p(
                    "frames",
                    "时长",
                    "int",
                    1.0,
                    3000.0,
                    1.0,
                    &default_dur.to_string(),
                    "显示多久（帧）",
                ),
                pe("anim", "出现方式", TEXT_ANIM, anim, "文字怎么出来"),
            ],
            vec![
                color("颜色", "#ffffff", "文字颜色"),
                p(
                    "size",
                    "字号",
                    "int",
                    16.0,
                    200.0,
                    2.0,
                    &size.to_string(),
                    "字有多大",
                ),
                p(
                    "x",
                    "横向位置",
                    "int",
                    0.0,
                    1920.0,
                    4.0,
                    "960",
                    "文字中心离左边多远",
                ),
                p(
                    "y",
                    "纵向位置",
                    "int",
                    0.0,
                    1080.0,
                    4.0,
                    &y.to_string(),
                    "文字中心离上边多远",
                ),
                pe(
                    "align",
                    "对齐",
                    &[("center", "居中"), ("left", "左对齐"), ("right", "右对齐")],
                    "center",
                    "多行文字怎么对齐",
                ),
                pe(
                    "style",
                    "描边底框",
                    TEXT_STYLE,
                    "stroke",
                    "给文字加投影、描边或底框",
                ),
            ],
        )
    };
    d(
        &mut v,
        text(
            "text.title",
            "",
            "标题",
            "居中的大字标题，章节名、时间地点都用它",
            90,
            72,
            460,
            "fade",
        ),
    );
    d(
        &mut v,
        text(
            "text.float",
            "",
            "浮动文字",
            "画面任意位置的小字，告示、旁注、音效字",
            60,
            40,
            300,
            "pop",
        ),
    );
    v
}
