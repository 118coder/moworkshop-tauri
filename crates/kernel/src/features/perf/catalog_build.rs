//! 演出效果目录数据表：参数构造辅助函数与全部 `EffectDef` 定义（单一事实来源）。
//!
//! 只在 `catalog.rs` 的 `catalog()` 首次访问时执行一次；新增效果/参数只改这里。
use super::catalog::{EffectDef, OptionDef, ParamDef};

#[allow(clippy::too_many_arguments)]
fn p(
    key: &str,
    name: &str,
    kind: &str,
    min: f64,
    max: f64,
    step: f64,
    default: &str,
    doc: &str,
) -> ParamDef {
    ParamDef {
        key: key.into(),
        name: name.into(),
        kind: kind.into(),
        min,
        max,
        step,
        default: default.into(),
        options: vec![],
        doc: doc.into(),
    }
}

fn pe(key: &str, name: &str, options: &[(&str, &str)], default: &str, doc: &str) -> ParamDef {
    ParamDef {
        key: key.into(),
        name: name.into(),
        kind: "enum".into(),
        min: 0.0,
        max: 0.0,
        step: 0.0,
        default: default.into(),
        doc: doc.into(),
        options: options
            .iter()
            .map(|(v, l)| OptionDef {
                value: v.to_string(),
                label: l.to_string(),
            })
            .collect(),
    }
}

fn amt(default: f64, doc: &str) -> ParamDef {
    p(
        "amount",
        "强度",
        "float",
        0.0,
        1.0,
        0.05,
        &format!("{}", default),
        doc,
    )
}
fn dur(default: u32) -> ParamDef {
    p(
        "dur",
        "时长",
        "int",
        1.0,
        3000.0,
        1.0,
        &default.to_string(),
        "持续多少帧（30 帧 = 1 秒）",
    )
}
fn ease(default: &str) -> ParamDef {
    pe(
        "ease",
        "缓动",
        &[
            ("inout", "平滑"),
            ("out", "先快后慢"),
            ("in", "先慢后快"),
            ("linear", "匀速"),
            ("snap", "急停"),
            ("sine-in", "正弦 · 入"),
            ("sine-out", "正弦 · 出"),
            ("sine-inout", "正弦 · 入出"),
            ("cubic-in", "三次 · 入"),
            ("cubic-out", "三次 · 出"),
            ("cubic-inout", "三次 · 入出"),
            ("quart-in", "四次 · 入"),
            ("quart-out", "四次 · 出"),
            ("quart-inout", "四次 · 入出"),
            ("expo-in", "指数 · 入"),
            ("expo-out", "指数 · 出"),
            ("expo-inout", "指数 · 入出"),
            ("bounce-in", "弹跳 · 入"),
            ("bounce-out", "弹跳 · 出"),
            ("bounce-inout", "弹跳 · 入出"),
        ],
        default,
        "镜头移动的速度曲线",
    )
}
fn target() -> ParamDef {
    p(
        "target",
        "对象",
        "target",
        0.0,
        0.0,
        0.0,
        "",
        "作用的角色名；留空 = 当前说话的人",
    )
}
fn color(name: &str, default: &str, doc: &str) -> ParamDef {
    p("color", name, "color", 0.0, 0.0, 0.0, default, doc)
}

/// 视频「超级键」（Ultra Key v2）参数：色度抠像、溢色抑制、边缘收缩/羽化 + 选中视频循环播放。
fn video_superkey_params() -> Vec<ParamDef> {
    vec![
        pe(
            "key",
            "超级键",
            &[
                ("none", "不抠像"),
                ("green", "绿幕"),
                ("blue", "蓝幕"),
                ("custom", "自定义颜色"),
            ],
            "none",
            "超级键：去除视频里的纯色幕布背景",
        ),
        p(
            "keycolor",
            "抠像颜色",
            "text",
            0.0,
            0.0,
            0.0,
            "#00b140",
            "自定义超级键颜色，支持 #RRGGBB 或 rgb(r,g,b)",
        ),
        p(
            "tolerance",
            "抠像容差",
            "int",
            0.0,
            100.0,
            1.0,
            "35",
            "越大，越宽范围的颜色会被抠除",
        ),
        p(
            "softness",
            "抠像柔边",
            "int",
            0.0,
            100.0,
            1.0,
            "12",
            "边缘半透明过渡的柔和程度",
        ),
        p(
            "spill",
            "溢色抑制",
            "int",
            0.0,
            100.0,
            1.0,
            "40",
            "压低边缘残留的幕布颜色",
        ),
        p(
            "edge",
            "边缘收缩",
            "int",
            -100.0,
            100.0,
            1.0,
            "0",
            "正值收缩边缘去除绿边，负值扩边保留发丝",
        ),
        p(
            "feather",
            "边缘羽化",
            "int",
            0.0,
            100.0,
            1.0,
            "0",
            "边缘柔和过渡，0 为关闭",
        ),
    ]
}

#[allow(clippy::too_many_arguments)]
fn def(
    id: &str,
    group: &str,
    tag: &str,
    kind: &str,
    name: &str,
    doc: &str,
    timing: &str,
    default_dur: u32,
    macro_params: Vec<ParamDef>,
    mut params: Vec<ParamDef>,
) -> EffectDef {
    if tag == "video" && kind != "stop" && !id.ends_with(".stop") {
        params.extend(video_superkey_params());
    }
    EffectDef {
        id: id.into(),
        group: group.into(),
        tag: tag.into(),
        kind: kind.into(),
        name: name.into(),
        doc: doc.into(),
        icon: if kind.is_empty() {
            id.rsplit('.').next().unwrap_or(id).into()
        } else {
            kind.into()
        },
        timing: timing.into(),
        default_dur,
        macro_params,
        params,
        cat: String::new(),
    }
}

/// 一条持续滤镜的目录项（强度 + 各自的详细参数）
fn lens(kind: &str, name: &str, doc: &str, default: f64, extra: Vec<ParamDef>) -> EffectDef {
    def(
        &format!("fx.{}", kind),
        "lens",
        "fx",
        kind,
        name,
        doc,
        "persist",
        0,
        vec![amt(default, "0 关，越大越明显")],
        extra,
    )
}

/// 一条瞬时特效的目录项
fn boom(
    kind: &str,
    name: &str,
    doc: &str,
    default_dur: u32,
    macros: Vec<ParamDef>,
    extra: Vec<ParamDef>,
) -> EffectDef {
    let mut m = macros;
    m.push(dur(default_dur));
    def(
        &format!("fx.{}", kind),
        "flash",
        "fx",
        kind,
        name,
        doc,
        "timed",
        default_dur,
        m,
        extra,
    )
}

fn mood(kind: &str, name: &str, doc: &str) -> EffectDef {
    def(
        &format!("fx.{}", kind),
        "mood",
        "fx",
        kind,
        name,
        doc,
        "persist",
        0,
        vec![amt(1.0, "整套氛围的整体强度")],
        vec![],
    )
}

pub(super) const MODES: &[(&str, &str)] = &[
    ("full", "淡入淡出"),
    ("bars", "上下降下"),
    ("side", "左右合拢"),
    ("frame", "四周收拢"),
    ("eye", "眼帘"),
];

pub(super) fn build() -> Vec<EffectDef> {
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

    // ---- 镜头 ----
    let cam = |kind: &str,
               name: &str,
               doc: &str,
               default_dur: u32,
               macros: Vec<ParamDef>,
               extra: Vec<ParamDef>| {
        let mut m = macros;
        m.push(dur(default_dur));
        m.push(ease("inout"));
        def(
            &format!("camera.{}", kind),
            "camera",
            "camera",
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
        cam(
            "push",
            "推近",
            "镜头慢慢压上去，突出情绪",
            30,
            vec![p(
                "amount",
                "倍率",
                "float",
                1.0,
                3.0,
                0.01,
                "1.2",
                "推到原来的几倍",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "zoomout",
            "拉远",
            "镜头往后退，交代环境或收尾",
            60,
            vec![p(
                "amount",
                "倍率",
                "float",
                0.3,
                1.0,
                0.01,
                "0.88",
                "退到原来的几倍",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "quick",
            "急推特写",
            "一瞬推到角色脸前，表现震惊",
            8,
            vec![p(
                "amount",
                "倍率",
                "float",
                1.0,
                3.0,
                0.01,
                "1.45",
                "推到原来的几倍",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "slow",
            "缓慢推近",
            "很慢很慢地推近，适合深情和独白",
            90,
            vec![p(
                "amount",
                "倍率",
                "float",
                1.0,
                2.0,
                0.01,
                "1.12",
                "推到原来的几倍",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "pan",
            "平移",
            "镜头移到画面的某个位置",
            30,
            vec![
                p(
                    "x",
                    "横向",
                    "int",
                    -960.0,
                    960.0,
                    4.0,
                    "0",
                    "画面往右移多少像素（负数往左）",
                ),
                p(
                    "y",
                    "纵向",
                    "int",
                    -540.0,
                    540.0,
                    4.0,
                    "0",
                    "画面往下移多少像素（负数往上）",
                ),
            ],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "panby",
            "相对平移",
            "在现在的位置上再挪一段",
            30,
            vec![
                p(
                    "dx",
                    "横向",
                    "int",
                    -960.0,
                    960.0,
                    4.0,
                    "120",
                    "往右挪多少像素（负数往左）",
                ),
                p(
                    "dy",
                    "纵向",
                    "int",
                    -540.0,
                    540.0,
                    4.0,
                    "0",
                    "往下挪多少像素（负数往上）",
                ),
            ],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "drift",
            "缓慢横移",
            "镜头缓缓横着走，像旁观者的视线",
            120,
            vec![p(
                "dx",
                "横向",
                "int",
                -960.0,
                960.0,
                4.0,
                "160",
                "横着走多少像素",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "focus",
            "聚焦角色",
            "镜头推到某个角色身上",
            30,
            vec![
                target(),
                p(
                    "amount",
                    "倍率",
                    "float",
                    1.0,
                    3.0,
                    0.01,
                    "1.35",
                    "推到原来的几倍",
                ),
            ],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "rot",
            "镜头倾斜",
            "画面歪过一个角度，表现不安和眩晕",
            20,
            vec![p(
                "angle",
                "角度",
                "float",
                -45.0,
                45.0,
                0.5,
                "-6",
                "歪多少度（正数顺时针）",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        cam(
            "shake",
            "镜头震动",
            "镜头抖一下，比震屏的震屏更轻更短",
            20,
            vec![p(
                "strength",
                "力度",
                "float",
                1.0,
                40.0,
                1.0,
                "10",
                "抖动的幅度（像素）",
            )],
            vec![],
        ),
    );
    d(
        &mut v,
        def(
            "camera.handheld",
            "camera",
            "camera",
            "handheld",
            "手持晃动",
            "镜头一直轻轻地晃，像手持摄影",
            "persist",
            0,
            vec![p(
                "strength",
                "力度",
                "float",
                0.0,
                20.0,
                0.5,
                "4",
                "晃动的幅度（像素），0 = 关",
            )],
            vec![p(
                "period",
                "周期",
                "int",
                20.0,
                300.0,
                5.0,
                "90",
                "晃一个来回要多少帧",
            )],
        ),
    );
    d(
        &mut v,
        def(
            "camera.pulse",
            "camera",
            "camera",
            "pulse",
            "呼吸缩放",
            "镜头随呼吸一下一下地微微放大缩小",
            "persist",
            0,
            vec![p(
                "strength",
                "力度",
                "float",
                0.0,
                0.06,
                0.002,
                "0.012",
                "每次放大的幅度，0 = 关",
            )],
            vec![p(
                "period",
                "周期",
                "int",
                20.0,
                300.0,
                5.0,
                "60",
                "一次呼吸要多少帧",
            )],
        ),
    );
    d(
        &mut v,
        cam(
            "reset",
            "复位镜头",
            "镜头回到最初的位置",
            20,
            vec![],
            vec![],
        ),
    );

    // ---- 粒子 ----
    let part = |kind: &str, name: &str, doc: &str, amount: u32, size: f64, speed: f64| {
        def(
            &format!("particle.{}", kind),
            "particle",
            "particle",
            kind,
            name,
            doc,
            "timed",
            0,
            vec![p(
                "amount",
                "数量",
                "int",
                5.0,
                800.0,
                5.0,
                &amount.to_string(),
                "同时有多少颗粒子",
            )],
            vec![
                p(
                    "dur",
                    "时长",
                    "int",
                    0.0,
                    30000.0,
                    1.0,
                    "0",
                    "下多久（帧）；0 = 一直下，直到 <fx:particle.stop>:",
                ),
                p(
                    "size",
                    "大小",
                    "float",
                    0.2,
                    6.0,
                    0.1,
                    &format!("{}", size),
                    "每颗粒子有多大",
                ),
                p(
                    "speed",
                    "速度",
                    "float",
                    0.1,
                    6.0,
                    0.1,
                    &format!("{}", speed),
                    "下落 / 飘动的快慢",
                ),
                p(
                    "wind",
                    "风",
                    "float",
                    -5.0,
                    5.0,
                    0.1,
                    "0.4",
                    "横向漂移：正数往右，负数往左",
                ),
                pe(
                    "layer",
                    "图层",
                    &[("front", "立绘前面"), ("back", "立绘后面")],
                    "front",
                    "画在立绘的前面还是后面",
                ),
                pe(
                    "area",
                    "范围",
                    &[
                        ("full", "整个画面"),
                        ("top", "上半屏"),
                        ("bottom", "下半屏"),
                        ("center", "中间"),
                    ],
                    "full",
                    "粒子出现在画面的哪一块",
                ),
                p(
                    "fade",
                    "淡入帧数",
                    "int",
                    0.0,
                    300.0,
                    1.0,
                    "0",
                    "从透明到完全显示",
                ),
                pe(
                    "follow",
                    "镜头",
                    &[("auto", "按图层"), ("1", "跟随镜头"), ("0", "固定屏幕")],
                    "auto",
                    "跟随镜头一起平移、缩放和旋转",
                ),
                p(
                    "tex",
                    "贴图",
                    "text",
                    0.0,
                    0.0,
                    0.0,
                    "",
                    "自定义贴图的路径或素材名；留空用内置形状",
                ),
            ],
        )
    };
    d(&mut v, part("rain_s", "小雨", "细细的雨丝", 90, 0.7, 1.0));
    d(&mut v, part("rain_m", "中雨", "明显的雨线", 180, 1.0, 1.2));
    d(
        &mut v,
        part("rain_l", "暴雨", "密集的暴雨，压得住大场面", 360, 1.3, 1.6),
    );
    d(&mut v, part("snow_s", "小雪", "零星飘雪", 50, 0.8, 0.4));
    d(
        &mut v,
        part("snow_m", "中雪", "纷纷扬扬的雪", 110, 1.1, 0.5),
    );
    d(&mut v, part("snow_l", "大雪", "鹅毛大雪", 220, 1.6, 0.7));
    d(
        &mut v,
        part("sakura", "樱花", "粉色的樱花瓣打着旋飘落", 60, 1.0, 0.5),
    );
    d(
        &mut v,
        part("petal", "花瓣", "通用的花瓣，颜色随画面主题", 50, 1.1, 0.5),
    );
    d(&mut v, part("leaf", "落叶", "秋天的黄叶", 36, 1.2, 0.8));
    d(
        &mut v,
        part("firefly", "萤火虫", "夜里一明一暗的萤火", 40, 0.8, 0.3),
    );
    d(
        &mut v,
        part(
            "sparkle",
            "星光",
            "闪烁的星屑，表现开心和魔法",
            60,
            0.7,
            0.3,
        ),
    );
    d(
        &mut v,
        part("magic", "魔法粒子", "向上飘散的彩色光点", 70, 0.8, 0.6),
    );
    d(
        &mut v,
        part("ember", "火星", "火场和爆炸后往上飘的火星", 50, 0.7, 0.9),
    );
    d(
        &mut v,
        part("ash", "灰烬", "战后飘落的灰色灰烬", 70, 0.8, 0.4),
    );
    d(
        &mut v,
        part("dust", "浮尘", "光束里慢慢浮动的细尘", 45, 0.5, 0.15),
    );
    d(
        &mut v,
        part("smoke", "烟雾", "底部涌上来的烟", 14, 3.0, 0.3),
    );
    d(
        &mut v,
        part("bubble", "气泡", "水里或梦幻场景的气泡", 36, 1.0, 0.5),
    );
    d(
        &mut v,
        part("star", "星星", "夜空中闪烁的星星", 50, 0.9, 0.1),
    );
    d(
        &mut v,
        part("light", "光点", "柔和的光斑缓缓飘过", 30, 1.4, 0.2),
    );
    d(
        &mut v,
        def(
            "particle.stop",
            "particle",
            "particle",
            "stop",
            "停止粒子",
            "停掉正在下的粒子；写法：<fx:particle.stop>:",
            "instant",
            0,
            vec![],
            vec![],
        ),
    );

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

    // ---- 转场（22 种：基础 7 / 揭示 8 / 风格化 7） ----
    const TRANS: &[(&str, &str, &str, &str, &str)] = &[
        ("dissolve", "叠化", "基础", "两个画面交叉淡入淡出", ""),
        (
            "fadeblack",
            "黑场",
            "基础",
            "先淡到黑，再从黑里淡出",
            "#000000",
        ),
        (
            "fadewhite",
            "白场",
            "基础",
            "先淡到白，再从白里淡出，表现时间和意识的跳跃",
            "#ffffff",
        ),
        (
            "wipe",
            "划像",
            "基础",
            "新画面像被一块板子推出来",
            "#000000",
        ),
        ("push", "推移", "基础", "新画面把旧画面整个推走", "#000000"),
        (
            "slide",
            "滑动",
            "基础",
            "新画面从一边滑进来盖住旧画面",
            "#000000",
        ),
        ("zoom", "缩放", "基础", "新画面从中间放大铺满", "#000000"),
        (
            "blinds",
            "百叶窗",
            "揭示",
            "一条一条像百叶窗那样翻出来",
            "#000000",
        ),
        ("checker", "棋盘", "揭示", "一格一格交错地冒出来", "#000000"),
        ("iris", "圆形", "揭示", "从一个圆撑开到整个画面", "#000000"),
        ("clock", "时钟", "揭示", "像钟表指针扫过一圈", "#000000"),
        (
            "blocks",
            "随机方块",
            "揭示",
            "方块随机地一块块填满",
            "#000000",
        ),
        (
            "noise",
            "溶解颗粒",
            "揭示",
            "带噪点的溶解，比叠化更有颗粒感",
            "#000000",
        ),
        ("bands", "条纹", "揭示", "横向条纹依次展开", "#000000"),
        ("rings", "波纹", "揭示", "一圈圈水波纹荡开", "#000000"),
        ("glitch", "故障", "风格化", "撕裂错位着换过去", "#000000"),
        (
            "flicker",
            "闪烁",
            "风格化",
            "像老电影闪烁几下才换稳",
            "#000000",
        ),
        ("shake", "抖动", "风格化", "画面抖一下换过去", "#000000"),
        ("pixel", "马赛克", "风格化", "先糊成马赛克再清楚", "#000000"),
        (
            "ripple",
            "水波",
            "风格化",
            "像隔着水面晃着换过去",
            "#000000",
        ),
        ("blur", "模糊", "风格化", "先虚化再对新画面对焦", "#000000"),
        ("ca", "色差", "风格化", "红蓝错开着换过去", "#000000"),
    ];
    for (kind, name, cat, doc, col) in TRANS {
        let mut e = def(
            &format!("trans.{}", kind),
            "transition",
            "transition",
            kind,
            name,
            doc,
            "timed",
            24,
            vec![
                p(
                    "frames",
                    "时长",
                    "int",
                    1.0,
                    300.0,
                    1.0,
                    "24",
                    "转场用多少帧",
                ),
                pe(
                    "dir",
                    "方向",
                    &[
                        ("left", "向左"),
                        ("right", "向右"),
                        ("up", "向上"),
                        ("down", "向下"),
                    ],
                    "right",
                    "从哪个方向转",
                ),
            ],
            vec![color("底色", col, "黑场、白场和推移用的颜色")],
        );
        e.cat = cat.to_string();
        v.push(e);
    }

    // ---- 立绘演出 ----
    let act = |kind: &str, name: &str, doc: &str, default_dur: u32, extra: Vec<ParamDef>| {
        def(
            &format!("act.{}", kind),
            "act",
            "act",
            kind,
            name,
            doc,
            "timed",
            default_dur,
            vec![
                target(),
                p("strength", "力度", "float", 0.2, 3.0, 0.1, "1", "动作幅度"),
                dur(default_dur),
            ],
            extra,
        )
    };
    d(
        &mut v,
        act("jump", "跳动", "立绘蹦一下，表现开心和惊讶", 24, vec![]),
    );
    d(
        &mut v,
        act(
            "sway",
            "左右摇摆",
            "立绘左右摇一摇，表现得意或犹豫",
            36,
            vec![],
        ),
    );
    d(
        &mut v,
        act(
            "tremble",
            "颤抖",
            "立绘细细发抖，表现害怕和愤怒",
            48,
            vec![],
        ),
    );
    d(
        &mut v,
        act("hit", "受击", "立绘被撞得往后一顿再弹回来", 30, vec![]),
    );
    d(
        &mut v,
        act("nod", "点头", "立绘轻轻点两下头，表示同意", 30, vec![]),
    );
    d(
        &mut v,
        act("tilt", "歪头", "立绘歪一下头，表示疑惑", 36, vec![]),
    );
    d(
        &mut v,
        act("lean", "前倾", "立绘往前凑近，表示认真和压迫", 36, vec![]),
    );
    d(
        &mut v,
        act(
            "pop",
            "弹一下",
            "立绘猛地放大一点再回来，表示被点名、被吓到",
            20,
            vec![],
        ),
    );
    d(
        &mut v,
        act("zoom", "急推强调", "立绘一下子凑到镜头前", 14, vec![]),
    );
    d(
        &mut v,
        act(
            "flash",
            "立绘闪白",
            "立绘浑身闪一下白光，表示觉醒、变身",
            24,
            vec![],
        ),
    );
    d(
        &mut v,
        act(
            "emo",
            "情绪符号",
            "头顶冒出一个符号",
            60,
            vec![pe(
                "emo",
                "符号",
                &[
                    ("sweat", "汗滴"),
                    ("anger", "怒气"),
                    ("heart", "爱心"),
                    ("surprise", "惊叹"),
                    ("question", "问号"),
                    ("exclaim", "感叹号"),
                    ("zzz", "瞌睡"),
                ],
                "sweat",
                "冒哪个符号",
            )],
        ),
    );
    d(
        &mut v,
        act(
            "mirror",
            "镜像翻转",
            "水平翻转立绘朝向（适合对话双方对视）",
            1,
            vec![pe(
                "flip",
                "状态",
                &[("toggle", "切换"), ("1", "开启镜像"), ("0", "恢复正向")],
                "toggle",
                "开启、关闭或切换水平翻转",
            )],
        ),
    );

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

    // ---- 视频 ----
    let vsrc = p(
        "src",
        "视频文件",
        "text",
        0.0,
        0.0,
        0.0,
        "",
        "视频的路径或素材名；相对路径按工程目录算，如 video/op.mp4 或 @/video/op.mp4",
    );
    d(
        &mut v,
        def(
            "video.play",
            "video",
            "video",
            "",
            "播放视频",
            "整屏播放，播完剧情才继续",
            "timed",
            150,
            vec![vsrc.clone(), dur(150)],
            vec![
                pe(
                    "loop",
                    "循环",
                    &[("0", "不循环（播一遍）"), ("1", "从头循环"), ("2", "倒退循环（播完倒放再正放）")],
                    "0",
                    "时长没走完视频就播完了怎么办",
                ),
                p(
                    "volume",
                    "音量",
                    "int",
                    0.0,
                    100.0,
                    5.0,
                    "80",
                    "视频自带声音的音量，0 = 静音",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "video.bg",
            "video",
            "video",
            "bg",
            "背景视频",
            "铺满当背景，剧情照常继续，直到 <fx:video.stop>: 或换背景",
            "timed",
            0,
            vec![
                vsrc.clone(),
                p(
                    "dur",
                    "时长",
                    "int",
                    0.0,
                    30000.0,
                    1.0,
                    "0",
                    "放多久（帧）；0 = 一直放",
                ),
            ],
            vec![
                pe(
                    "loop",
                    "循环",
                    &[("0", "不循环（播一遍）"), ("1", "从头循环"), ("2", "倒退循环（播完倒放再正放）")],
                    "1",
                    "播完了怎么办",
                ),
                p(
                    "volume",
                    "音量",
                    "int",
                    0.0,
                    100.0,
                    5.0,
                    "0",
                    "视频自带声音的音量，0 = 静音",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "video.insert",
            "video",
            "video",
            "insert",
            "画中画",
            "在画面里开一个小窗播视频，手机、电视、回忆画面都用它",
            "timed",
            150,
            vec![vsrc.clone(), dur(150)],
            vec![
                p(
                    "x",
                    "横向位置",
                    "int",
                    0.0,
                    1920.0,
                    4.0,
                    "1430",
                    "小窗中心离左边多远",
                ),
                p(
                    "y",
                    "纵向位置",
                    "int",
                    0.0,
                    1080.0,
                    4.0,
                    "330",
                    "小窗中心离上边多远",
                ),
                p(
                    "scale",
                    "大小",
                    "float",
                    0.05,
                    2.0,
                    0.05,
                    "0.4",
                    "小窗是原视频的几倍",
                ),
                pe(
                    "layer",
                    "图层",
                    &[("front", "立绘前面"), ("back", "立绘后面")],
                    "front",
                    "画在立绘的前面还是后面",
                ),
                pe(
                    "loop",
                    "循环",
                    &[("0", "不循环（播一遍）"), ("1", "从头循环"), ("2", "倒退循环（播完倒放再正放）")],
                    "0",
                    "时长没走完视频就播完了怎么办",
                ),
                p(
                    "volume",
                    "音量",
                    "int",
                    0.0,
                    100.0,
                    5.0,
                    "0",
                    "视频自带声音的音量，0 = 静音",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "video.stop",
            "video",
            "video",
            "stop",
            "停止视频",
            "停掉正在放的背景视频和画中画",
            "instant",
            0,
            vec![],
            vec![],
        ),
    );

    // ---- 自定义轨道：图层图片 / 图层声音 ----
    d(
        &mut v,
        def(
            "layer.image",
            "layer",
            "layer",
            "image",
            "图层图片",
            "在自定义轨道上按时长显示一张图片，可放在背景上方 / 立绘下方等层级",
            "timed",
            90,
            vec![
                p(
                    "src",
                    "图片",
                    "text",
                    0.0,
                    0.0,
                    0.0,
                    "",
                    "图片路径或素材名",
                ),
                dur(90),
            ],
            vec![
                p("x", "横向位置", "int", 0.0, 1920.0, 4.0, "960", "图片中心离左边多远"),
                p("y", "纵向位置", "int", 0.0, 1080.0, 4.0, "540", "图片中心离上边多远"),
                p("scale", "大小", "float", 0.05, 8.0, 0.05, "1", "图片缩放倍数"),
                p("alpha", "不透明度", "int", 0.0, 100.0, 1.0, "100", "100 = 完全不透明"),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "layer.audio",
            "layer",
            "layer",
            "audio",
            "图层声音",
            "在自定义轨道上按时长播放一段音频",
            "timed",
            90,
            vec![
                p(
                    "src",
                    "音频",
                    "text",
                    0.0,
                    0.0,
                    0.0,
                    "",
                    "音频路径或素材名",
                ),
                dur(90),
            ],
            vec![
                p("volume", "音量", "int", 0.0, 100.0, 5.0, "100", "音量百分比"),
                pe(
                    "loop",
                    "循环",
                    &[("0", "不循环"), ("1", "从头循环"), ("2", "倒退循环")],
                    "0",
                    "播完了怎么办",
                ),
                p("in", "素材入点（秒）", "float", 0.0, 36000.0, 0.1, "0", "从素材的哪一秒开始"),
                p("rate", "播放速度", "float", 0.25, 4.0, 0.05, "1", "播放速度倍数"),
            ],
        ),
    );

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

    // ---- 时间与流程 ----
    d(
        &mut v,
        def(
            "flow.at",
            "flow",
            "at",
            "",
            "定时",
            "给下一句指定开始时间、时长和轨道：演出段里从段头算，段外从上一句的开头算",
            "instant",
            0,
            vec![p(
                "at",
                "开始时间",
                "int",
                0.0,
                300000.0,
                1.0,
                "",
                "多少帧之后开始（30 帧 = 1 秒）；不填 = 接在上一句后面",
            )],
            vec![
                p(
                    "hold",
                    "时长",
                    "int",
                    1.0,
                    30000.0,
                    1.0,
                    "",
                    "这一句持续多少帧；不填 = 自动",
                ),
                p(
                    "track",
                    "轨道",
                    "int",
                    0.0,
                    64.0,
                    1.0,
                    "",
                    "放到第几条轨道；0 = 主线",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "flow.perf_start",
            "flow",
            "perf",
            "start",
            "演出段",
            "从这里到「演出结束」之间的指令排在同一条时间轴上，各有人头的开始时间，一起播",
            "instant",
            0,
            vec![p(
                "name",
                "名称",
                "text",
                0.0,
                0.0,
                0.0,
                "",
                "给这段起个名字，方便在时间轴上认出来",
            )],
            vec![
                pe(
                    "loop",
                    "后台循环",
                    &[("0", "关"), ("1", "开")],
                    "0",
                    "开了之后主线不等它，它在后台一轮轮重播，直到 <perf>:stop",
                ),
                pe(
                    "click",
                    "结束后",
                    &[("auto", "自动继续"), ("wait", "等待点击")],
                    "auto",
                    "整段播完后是直接继续，还是等玩家点一下",
                ),
                pe(
                    "mustwatch",
                    "强制必看",
                    &[("0", "否"), ("1", "是")],
                    "0",
                    "已读的玩家也不能快进跳过",
                ),
            ],
        ),
    );
    d(
        &mut v,
        def(
            "flow.perf_end",
            "flow",
            "perf",
            "end",
            "演出结束",
            "演出段的结束标记，和「演出段」成对出现",
            "instant",
            0,
            vec![],
            vec![],
        ),
    );
    d(
        &mut v,
        def(
            "flow.perf_stop",
            "flow",
            "perf",
            "stop",
            "停止后台演出",
            "停掉后台循环的演出段；不写名字 = 全部停",
            "instant",
            0,
            vec![p(
                "name",
                "演出段",
                "text",
                0.0,
                0.0,
                0.0,
                "",
                "要停哪一段；留空 = 全部后台演出",
            )],
            vec![],
        ),
    );
    for e in &mut v {
        if e.tag == "video" && e.kind != "stop" {
            for param in e.macro_params.iter_mut().chain(e.params.iter_mut()) {
                if param.key == "dur" {
                    param.max = 2_160_000.0;
                }
            }
            e.params.extend([
                p(
                    "in",
                    "素材入点（秒）",
                    "float",
                    0.0,
                    36000.0,
                    0.1,
                    "0",
                    "从素材的哪一秒开始",
                ),
                p(
                    "rate",
                    "播放速度",
                    "float",
                    0.25,
                    4.0,
                    0.05,
                    "1",
                    "不改变时间轴片段长度",
                ),
                pe(
                    "mute",
                    "静音",
                    &[("0", "保留声音"), ("1", "始终静音")],
                    "0",
                    "勾选后拖入时间轴始终静音",
                ),
            ]);
        }
    }
    v
}
