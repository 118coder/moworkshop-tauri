//! 幕布：黑场、眼帘与舞台幕的开合。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 幕布 ----
    let curtain = |kind: &str, name: &str, doc: &str, default_dur: u32, extra: Vec<ParamDef>| {
        let mut m = vec![
            pe(
                "mode",
                "方式",
                MODES,
                if kind == "blink" { "eye" } else { "full" },
                "幕布从哪个方向合过来",
            ),
            color("颜色", "#000000", "幕布的颜色"),
        ];
        m.push(dur(default_dur));
        if kind == "blink" {
            m.push(p("soft", "柔边（像素）", "float", 0.0, 200.0, 1.0, "0", "眼帘边缘的模糊过渡，0 = 自动"));
        }
        def(
            &format!("curtain.{}", kind),
            "curtain",
            "curtain",
            kind,
            name,
            doc,
            "timed",
            default_dur,
            m,
            extra,
        )
    };
    d(
        &mut v,
        curtain(
            "close",
            "幕布合上",
            "画面被遮住，一直停到幕布打开",
            24,
            vec![p(
                "size",
                "黑边",
                "int",
                0.0,
                400.0,
                2.0,
                "0",
                "以后打开时在边上留多少黑边",
            )],
        ),
    );
    d(
        &mut v,
        curtain("open", "幕布打开", "遮着的幕布拉开，画面回来", 24, vec![]),
    );
    d(
        &mut v,
        curtain(
            "closeopen",
            "合上再打开",
            "幕布合上、停一下、再打开——换场最常用",
            24,
            vec![p(
                "hold",
                "停留",
                "int",
                0.0,
                600.0,
                1.0,
                "12",
                "合着不动多久（帧）",
            )],
        ),
    );
    d(
        &mut v,
        curtain(
            "blink",
            "眨眼",
            "像眨眼一样闭一下再睁开，表示回神、切换意识",
            8,
            vec![p(
                "hold",
                "停留",
                "int",
                0.0,
                300.0,
                1.0,
                "6",
                "闭着不动多久（帧）",
            )],
        ),
    );
    v
}
