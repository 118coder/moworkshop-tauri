//! 画面滤镜：持续生效的镜头感滤镜与聚光/暗角/色调等蒙层。

use super::*;

pub(super) fn defs() -> Vec<EffectDef> {
    let mut v: Vec<EffectDef> = vec![];
    let d = |v: &mut Vec<EffectDef>, x: EffectDef| v.push(x);

    // ---- 画面滤镜（一直生效，直到关掉） ----
    d(
        &mut v,
        lens(
            "film",
            "老电影",
            "颗粒、划痕和轻微闪动，像旧胶片放映",
            0.7,
            vec![
                p(
                    "grain",
                    "颗粒",
                    "float",
                    0.0,
                    1.0,
                    0.05,
                    "0.6",
                    "胶片颗粒的多少",
                ),
                p(
                    "scratch",
                    "划痕",
                    "float",
                    0.0,
                    1.0,
                    0.05,
                    "0.4",
                    "竖向划痕的多少",
                ),
                p(
                    "flicker",
                    "闪动",
                    "float",
                    0.0,
                    1.0,
                    0.05,
                    "0.3",
                    "亮度忽明忽暗的幅度",
                ),
            ],
        ),
    );
    d(
        &mut v,
        lens(
            "ca",
            "色差",
            "画面边缘红蓝错位，像受干扰的信号",
            1.0,
            vec![],
        ),
    );
    d(
        &mut v,
        lens(
            "bloom",
            "柔光泛光",
            "亮的地方发光发软，适合梦幻和圣光",
            0.8,
            vec![p(
                "threshold",
                "门槛",
                "float",
                0.2,
                1.0,
                0.05,
                "0.7",
                "多亮的部位才发光",
            )],
        ),
    );
    d(
        &mut v,
        lens(
            "blur",
            "柔焦模糊",
            "整幅画面发虚，常用于回忆和梦境",
            0.4,
            vec![],
        ),
    );
    d(&mut v, lens("mono", "黑白", "去掉全部颜色", 1.0, vec![]));
    d(
        &mut v,
        lens(
            "invert",
            "反色",
            "颜色全部反过来，表现冲击或异界",
            1.0,
            vec![],
        ),
    );
    d(
        &mut v,
        lens("pixel", "马赛克", "画面变成一块块方块", 0.5, vec![]),
    );
    d(
        &mut v,
        def(
            "fx.bars",
            "lens",
            "fx",
            "bars",
            "电影黑边",
            "画面上下加上黑边，变成宽银幕",
            "persist",
            0,
            vec![p(
                "size",
                "黑边高度",
                "int",
                0.0,
                400.0,
                2.0,
                "120",
                "上下各留多少像素的黑边（1920×1080 画面）",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        lens(
            "speed",
            "速度线",
            "集中线，紧张、冲刺、下决心的时候用",
            0.6,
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
        def(
            "fx.mask",
            "lens",
            "fx",
            "mask",
            "聚光蒙层",
            "只照亮一个角色，其余部分压黑",
            "persist",
            0,
            vec![
                target(),
                p(
                    "radius",
                    "光圈大小",
                    "int",
                    120.0,
                    1200.0,
                    10.0,
                    "420",
                    "照亮范围的半径（像素）",
                ),
            ],
            vec![p(
                "soft",
                "边缘柔度",
                "int",
                20.0,
                600.0,
                10.0,
                "240",
                "光圈边缘渐变的宽度",
            )],
        ),
    );
    d(
        &mut v,
        lens(
            "godray",
            "光束",
            "斜射下来的丁达尔光",
            0.6,
            vec![p(
                "angle",
                "角度",
                "float",
                -80.0,
                80.0,
                1.0,
                "28",
                "光束斜着射下来的角度",
            )],
        ),
    );
    d(
        &mut v,
        lens(
            "bgblur",
            "背景虚化",
            "背景模糊，把注意力交给立绘",
            0.8,
            vec![],
        ),
    );
    d(
        &mut v,
        lens("scan", "扫描线", "老电视的横纹和轻微滚动", 0.5, vec![]),
    );
    d(
        &mut v,
        def(
            "fx.vignette",
            "lens",
            "fx",
            "vignette",
            "暗角",
            "四角压暗，把视线收到中间",
            "persist",
            0,
            vec![amt(0.6, "四角有多暗")],
            vec![],
        ),
    );
    d(
        &mut v,
        def(
            "fx.dim",
            "lens",
            "fx",
            "dim",
            "压暗",
            "整幅画面蒙一层暗",
            "persist",
            0,
            vec![amt(0.4, "压得多暗")],
            vec![],
        ),
    );
    d(
        &mut v,
        def(
            "fx.grade",
            "lens",
            "fx",
            "grade",
            "色调",
            "给整幅画面换一种颜色倾向",
            "persist",
            0,
            vec![pe(
                "grade",
                "色调",
                &[
                    ("warm", "暖"),
                    ("cold", "冷"),
                    ("noir", "黑色电影"),
                    ("bleach", "漂白"),
                    ("sepia", "泛黄"),
                    ("night", "夜晚"),
                    ("sunset", "黄昏"),
                    ("pastel", "柔和"),
                    ("vivid", "鲜艳"),
                    ("horror", "阴森"),
                    ("none", "不调色"),
                ],
                "warm",
                "换哪一种色调",
            )],
            vec![],
        ),
    );
    v
}
