//! 瞬时特效：闪白、震屏、冲击波等一次性冲击效果与清除指令。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 瞬时特效 ----
    d(
        &mut v,
        boom(
            "flash",
            "闪白",
            "一瞬间铺满颜色再退去，表现冲击、雷光、回忆切入",
            24,
            vec![color("颜色", "#fff8ea", "闪出来的颜色")],
            vec![amt(0.9, "有多亮")],
        ),
    );
    d(
        &mut v,
        boom(
            "shake",
            "震屏",
            "整个画面抖几下，表现撞击、怒吼、地动",
            30,
            vec![p(
                "strength",
                "力度",
                "float",
                1.0,
                40.0,
                1.0,
                "14",
                "抖动的幅度（像素）",
            )],
            vec![pe(
                "dir",
                "方向",
                &[("xy", "乱抖"), ("x", "左右"), ("y", "上下")],
                "xy",
                "往哪个方向抖",
            )],
        ),
    );
    d(
        &mut v,
        boom(
            "glitch",
            "故障干扰",
            "画面撕裂、错位、跳动",
            30,
            vec![amt(0.8, "撕裂的程度")],
            vec![],
        ),
    );
    d(
        &mut v,
        boom(
            "shockwave",
            "冲击波",
            "从一点向外扩散的圆环",
            40,
            vec![
                target(),
                p(
                    "strength",
                    "力度",
                    "float",
                    0.2,
                    3.0,
                    0.1,
                    "1",
                    "圆环扩散得多猛",
                ),
            ],
            vec![p(
                "rings",
                "圈数",
                "int",
                1.0,
                6.0,
                1.0,
                "2",
                "同时扩散几圈",
            )],
        ),
    );
    d(
        &mut v,
        boom(
            "lightning",
            "闪电",
            "全屏白光连闪几下，配合打雷的音效",
            30,
            vec![
                p("count", "次数", "int", 1.0, 8.0, 1.0, "3", "闪几下"),
                color("颜色", "#ffffff", "闪电的颜色"),
            ],
            vec![],
        ),
    );
    d(
        &mut v,
        boom(
            "zoomblur",
            "急推模糊",
            "画面猛地向前一冲，表现震惊和发力",
            24,
            vec![p(
                "strength",
                "力度",
                "float",
                0.1,
                1.0,
                0.05,
                "0.6",
                "冲得多猛",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        boom(
            "heartbeat",
            "心跳",
            "画面随心跳一下一下地放大",
            60,
            vec![
                p("count", "次数", "int", 1.0, 8.0, 1.0, "3", "跳几下"),
                p(
                    "strength",
                    "力度",
                    "float",
                    0.01,
                    0.12,
                    0.005,
                    "0.04",
                    "每一下放大的幅度",
                ),
            ],
            vec![],
        ),
    );
    d(
        &mut v,
        boom(
            "slash",
            "斩击",
            "一道白色斩击线划过",
            20,
            vec![
                pe(
                    "dir",
                    "方向",
                    &[
                        ("ltr", "从右上到左下"),
                        ("rtl", "从左上到右下"),
                        ("h", "横斩"),
                        ("v", "竖斩"),
                    ],
                    "ltr",
                    "从哪个方向斩",
                ),
                p("count", "道数", "int", 1.0, 6.0, 1.0, "1", "同时斩几道"),
            ],
            vec![],
        ),
    );
    d(
        &mut v,
        boom(
            "impact",
            "打击",
            "击中瞬间的集中线爆闪",
            20,
            vec![p(
                "strength",
                "力度",
                "float",
                0.2,
                2.0,
                0.1,
                "1",
                "冲击有多强",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        boom(
            "noise",
            "雪花闪",
            "电视雪花噪点闪一下，表现信号中断",
            20,
            vec![p(
                "strength",
                "力度",
                "float",
                0.2,
                1.0,
                0.05,
                "0.8",
                "噪点有多密",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        boom(
            "rays",
            "集中线爆发",
            "背后炸开一圈集中线，立绘登场时用",
            30,
            vec![p(
                "strength",
                "力度",
                "float",
                0.2,
                2.0,
                0.1,
                "1",
                "线条有多密多亮",
            )],
            vec![pe(
                "dir",
                "方向",
                &[
                    ("radial", "集中线"),
                    ("up", "向上"),
                    ("left", "向左"),
                    ("right", "向右"),
                ],
                "radial",
                "线条从哪边来",
            )],
        ),
    );
    d(
        &mut v,
        boom(
            "rgb",
            "色彩抖动",
            "红蓝绿瞬间错开再合上",
            24,
            vec![p(
                "strength",
                "力度",
                "float",
                0.1,
                1.0,
                0.05,
                "0.6",
                "错开得有多远",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        def(
            "fx.clear",
            "flash",
            "fx",
            "clear",
            "清除画面效果",
            "关掉全部滤镜、氛围和天气（镜头和幕布不动）",
            "instant",
            0,
            vec![],
            vec![],
        ),
    );
    v
}
