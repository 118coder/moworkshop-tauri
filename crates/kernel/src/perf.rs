//! 演出效果：效果目录、剧本行的解析与生成、编译进时间轴。
//!
//! 这里是演出效果的唯一事实来源——有哪些效果、各自有哪些参数、默认值是多少、
//! 剧本里怎么写、编译后在时间轴上占多久，全都只在解决这个问题的地方定义一次。
//! 前端的演出台只读目录来画面板，舞台只按编译结果来画，不含任何效果逻辑。
//!
//! 剧本里的演出指令都是扩展行 `<标签>:种类,键=值,键=值`（分隔符 `,` 和 `|` 等价）：
//!
//! | 标签 | 例子 | 作用 |
//! |---|---|---|
//! | `<camera>` | `<camera>:push,amount=1.2,dur=30` | 镜头补间（推近 / 拉远 / 平移 / 聚焦 / 复位） |
//! | `<fx>` | `<fx>:film`、`<fx>:flash,color=#fff` | 持续滤镜、氛围、瞬时特效 |
//! | `<particle>` | `<particle>:sakura,amount=80,dur=300` | 粒子；`<particle>:stop` 停止 |
//! | `<curtain>` | `<curtain>:close,mode=bars,dur=24` | 幕布（合上 / 打开 / 合上再打开） |
//! | `<transition>` | `<transition>:iris,frames=24` | 下一次换背景用的转场（22 种） |
//! | `<act>` | `<act>:jump,target=角色,dur=24` | 立绘小动作和情绪符号 |
//! | `<video>` | `<video>:xxx.mp4,dur=150` | 视频（剧情暂停 / 背景 / 画中画） |
//! | `<title>` | `<title>:文字|90|anim=pop` | 标题和浮动文字 |
//! | `<compose>` | `<compose>:名称\|帧数\|图层 JSON` | 自带关键帧、素材引用和预设的独立场景 |
//! | `<at>` | `<at>:45,hold=90,track=2` | 下一句的开始时间 / 时长 / 轨道 |
//! | `<perf>` | `<perf>:start,name=雨夜` … `<perf>:end` | 演出段 |
//!
//! 最早的 `<camera>:push=1.12`、`<fx>:rain` 这种「键=值」写法继续有效。
use crate::error::{Diagnostics, EfError};
use crate::model::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::OnceLock;

// ============================================================================
// 目录的数据结构
// ============================================================================

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionDef {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParamDef {
    pub key: String,
    pub name: String,
    /// int / float / enum / color / text / target
    #[serde(rename = "type")]
    pub kind: String,
    pub min: f64,
    pub max: f64,
    pub step: f64,
    pub default: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<OptionDef>,
    pub doc: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectDef {
    pub id: String,
    pub group: String,
    pub tag: String,
    /// 剧本里值的头一段；空 = 没有种类词（如 `<title>:文字|90`）
    pub kind: String,
    pub name: String,
    pub doc: String,
    pub icon: String,
    /// instant 瞬时 / persist 一直生效 / timed 有时长
    pub timing: String,
    /// 不写 `dur=` 时的帧数
    pub default_dur: u32,
    /// 最常调的一两个参数（演出台默认露在外面）
    pub macro_params: Vec<ParamDef>,
    /// 详细参数
    pub params: Vec<ParamDef>,
    /// 组内再分类（转场用：基础 / 揭示 / 风格化）
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub cat: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupDef {
    pub id: String,
    pub name: String,
    pub doc: String,
}

// ============================================================================
// 目录
// ============================================================================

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
    params: Vec<ParamDef>,
) -> EffectDef {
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

const MODES: &[(&str, &str)] = &[
    ("full", "淡入淡出"),
    ("bars", "上下降下"),
    ("side", "左右合拢"),
    ("frame", "四周收拢"),
    ("eye", "眼帘"),
];

fn build() -> Vec<EffectDef> {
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
    d(
        &mut v,
        def(
            "fx.stop",
            "flash",
            "fx",
            "stop",
            "关闭滤镜",
            "只关掉点名的滤镜；写法：<fx>:stop,film,ca",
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
                    "下多久（帧）；0 = 一直下，直到 <particle>:stop",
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
            "停掉正在下的粒子；也可以只停某一种，如 <particle>:stop,sakura",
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
                    &[("0", "播一遍"), ("1", "一直循环到时长结束")],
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
            "铺满当背景，剧情照常继续，直到 <video>:stop 或换背景",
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
                    &[("0", "播一遍"), ("1", "一直循环")],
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
                    &[("0", "播一遍"), ("1", "一直循环到时长结束")],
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
            ]);
        }
    }
    v
}

/// 全部效果（只建一次）
pub fn catalog() -> &'static [EffectDef] {
    static C: OnceLock<Vec<EffectDef>> = OnceLock::new();
    C.get_or_init(build)
}

pub fn groups() -> Vec<GroupDef> {
    [
        ("lens", "画面滤镜", "一直生效的画面效果，直到关掉"),
        ("flash", "瞬时特效", "闪一下就过去的冲击效果"),
        ("mood", "氛围", "一键套用的组合画面"),
        ("camera", "镜头", "推、拉、摇、移和复位"),
        ("particle", "粒子天气", "雨、雪、花瓣、萤火，可以一直下"),
        ("curtain", "幕布", "黑场、眼帘、舞台幕"),
        ("transition", "转场", "下一次换背景时怎么换"),
        ("act", "立绘演出", "让立绘跳一下、抖一下"),
        ("text", "文字", "标题和浮动文字"),
        ("video", "视频", "整屏播放、背景视频、画中画"),
        ("flow", "时间与流程", "定时、轨道、演出段"),
    ]
    .iter()
    .map(|(id, name, doc)| GroupDef {
        id: id.to_string(),
        name: name.to_string(),
        doc: doc.to_string(),
    })
    .collect()
}

/// 给前端的整份目录（每个效果带上「按默认参数占多少帧、等不等」）
pub fn catalog_json() -> Value {
    let effects: Vec<Value> = catalog()
        .iter()
        .map(|e| {
            let mut v = serde_json::to_value(e).unwrap_or(Value::Null);
            if let Some((frames, advance)) = default_timing(&e.id) {
                v["frames"] = json!(frames);
                v["advance"] = json!(advance);
            }
            v
        })
        .collect();
    json!({ "groups": groups(), "effects": effects })
}

pub fn find(id: &str) -> Option<&'static EffectDef> {
    catalog().iter().find(|e| e.id == id)
}

/// 按剧本标签 + 种类词找目录项
pub fn find_kind(tag: &str, kind: &str) -> Option<&'static EffectDef> {
    catalog()
        .iter()
        .find(|e| e.tag == tag && !e.kind.is_empty() && e.kind == kind)
}

/// 视频目录项：整屏播放没有种类词（`<video>:a.mp4`）
fn find_video(mode: &str) -> Option<&'static EffectDef> {
    catalog().iter().find(|e| {
        e.tag == "video"
            && (if mode == "play" {
                e.kind.is_empty()
            } else {
                e.kind == mode
            })
    })
}

/// 这个扩展标签归不归演出目录管
pub fn is_perf_tag(name: &str) -> bool {
    matches!(
        name,
        "fx" | "camera"
            | "particle"
            | "curtain"
            | "transition"
            | "act"
            | "video"
            | "title"
            | "at"
            | "perf"
            | "interactive"
    )
}

/// 一条指令默认值补齐后的全部参数（宏参数 + 详细参数）
pub fn defaults(def: &EffectDef) -> BTreeMap<String, String> {
    def.macro_params
        .iter()
        .chain(def.params.iter())
        .filter(|p| !p.default.is_empty())
        .map(|p| (p.key.clone(), p.default.clone()))
        .collect()
}

fn param_default(def: Option<&'static EffectDef>, key: &str) -> Option<&'static str> {
    def.and_then(|d| {
        d.macro_params
            .iter()
            .chain(d.params.iter())
            .find(|p| p.key == key)
    })
    .map(|p| p.default.as_str())
}

// ============================================================================
// 解析剧本行
// ============================================================================

/// 一行演出指令拆开后的样子
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Perf {
    /// 头一段：种类词，或旧写法里的键
    pub kind: String,
    pub params: BTreeMap<String, String>,
    /// true = 最早的「键=值」写法（`<camera>:push=1.12`）
    pub legacy: bool,
}

impl Perf {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.params.get(key).map(|s| s.as_str())
    }
    pub fn num(&self, key: &str, fallback: f64) -> f64 {
        self.params
            .get(key)
            .and_then(|v| v.trim().parse::<f64>().ok())
            .unwrap_or(fallback)
    }
    /// 显式写了就用写的，否则用目录里的默认值，再没有就用兜底值
    pub fn val(&self, def: Option<&'static EffectDef>, key: &str, fallback: f64) -> f64 {
        if let Some(v) = self
            .params
            .get(key)
            .and_then(|v| v.trim().parse::<f64>().ok())
        {
            return v;
        }
        param_default(def, key)
            .and_then(|d| d.parse::<f64>().ok())
            .unwrap_or(fallback)
    }
    pub fn text(&self, def: Option<&'static EffectDef>, key: &str) -> String {
        if let Some(v) = self.params.get(key) {
            return v.clone();
        }
        param_default(def, key).unwrap_or("").to_string()
    }
    pub fn has_dur(&self) -> bool {
        self.params.contains_key("dur")
    }
}

/// 把 `<标签>:种类,键=值|键=值` 拆开。第一个片段带 `=` 的算旧写法。
pub fn parse_body(body: &str) -> Perf {
    let body = body.trim();
    let mut perf = Perf::default();
    // 旧写法 `<camera>:pan=120,-80`：两个数用逗号连着，先单独拿出来，不然会被切成两段
    if let Some(rest) = body
        .strip_prefix("pan=")
        .or_else(|| body.strip_prefix("pan ="))
    {
        let toks: Vec<&str> = rest
            .split([',', '|'])
            .map(str::trim)
            .collect();
        let is_pair =
            toks.len() >= 2 && toks[0].parse::<f64>().is_ok() && toks[1].parse::<f64>().is_ok();
        if is_pair {
            perf.legacy = true;
            perf.kind = "pan".into();
            perf.params
                .insert("pan".into(), format!("{},{}", toks[0], toks[1]));
            for tok in &toks[2..] {
                if let Some((k, v)) = tok.split_once('=') {
                    perf.params.insert(k.trim().into(), v.trim().into());
                }
            }
            return perf;
        }
    }
    let mut it = body.split([',', '|']).map(str::trim);
    let first = it.next().unwrap_or("").to_string();
    if first.is_empty() {
        return perf;
    }
    match first.split_once('=') {
        Some((k, v)) => {
            perf.legacy = true;
            perf.kind = k.trim().into();
            perf.params.insert(perf.kind.clone(), v.trim().to_string());
        }
        None => perf.kind = first,
    }
    for tok in it {
        if tok.is_empty() {
            continue;
        }
        match tok.split_once('=') {
            Some((k, v)) => {
                perf.params.insert(k.trim().into(), v.trim().into());
            }
            None => {
                perf.params.insert(tok.to_string(), "1".into());
            }
        }
    }
    perf
}

const VIDEO_EXT: &[&str] = &["mp4", "webm", "mov", "mkv", "avi", "m4v", "ogv"];

fn has_video_ext(s: &str) -> bool {
    let lower = s.trim().trim_matches('"').trim_matches('\'').to_lowercase();
    VIDEO_EXT
        .iter()
        .any(|e| lower.ends_with(&format!(".{}", e)))
}

fn unquote(s: &str) -> &str {
    s.trim().trim_matches('"').trim_matches('\'')
}

/// `<video>`：第一段是文件，后面才是参数。
/// `<video>:a.mp4,dur=90` 没有种类词，按整屏播放算；
/// 写了 `bg` / `insert` / `play` / `stop` 的，文件写在 `src=` 里或直接跟在后面。
fn parse_video(body: &str) -> Perf {
    let mut perf = parse_body(body);
    match perf.kind.as_str() {
        "bg" | "insert" | "play" | "stop" => {
            if !perf.params.contains_key("src") {
                // 跟在种类词后面的裸文件名（被当成了「键=1」）挪到 src
                let file = perf
                    .params
                    .iter()
                    .find(|(k, v)| has_video_ext(k) && v.as_str() == "1")
                    .map(|(k, _)| k.clone());
                if let Some(f) = file {
                    perf.params.remove(&f);
                    perf.params.insert("src".into(), f);
                }
            }
        }
        _ => {
            let src = std::mem::take(&mut perf.kind);
            perf.legacy = false;
            perf.params.insert("src".into(), src);
            // 旧式顺序参数：<video>:a.mp4,90 里的 90 是时长
            let bare = perf
                .params
                .iter()
                .find(|(k, v)| k.parse::<u64>().is_ok() && v.as_str() == "1")
                .map(|(k, _)| k.clone());
            if let Some(b) = bare {
                perf.params.remove(&b);
                perf.params.insert("dur".into(), b);
            }
        }
    }
    perf
}

/// `<title>:文字|90|anim=pop`：文字、帧数、参数依次用 `|` 隔开
fn parse_title(body: &str) -> (Perf, Option<u64>) {
    let mut it = body.split('|');
    let text = it.next().unwrap_or("").trim().to_string();
    let mut perf = Perf {
        kind: String::new(),
        params: BTreeMap::new(),
        legacy: false,
    };
    perf.params.insert("text".into(), text);
    let mut frames: Option<u64> = None;
    for (i, seg) in it.enumerate() {
        let seg = seg.trim();
        if seg.is_empty() {
            continue;
        }
        if i == 0 && seg.parse::<u64>().is_ok() {
            frames = seg.parse::<u64>().ok();
            continue;
        }
        for tok in seg.split([',', '|']) {
            let tok = tok.trim();
            if tok.is_empty() {
                continue;
            }
            match tok.split_once('=') {
                Some((k, v)) => {
                    perf.params.insert(k.trim().into(), v.trim().into());
                }
                None => {
                    perf.params.insert(tok.to_string(), "1".into());
                }
            }
        }
    }
    (perf, frames)
}

/// 按标签用对应的规则拆一行
pub fn parse_any(name: &str, body: &str) -> Perf {
    match name {
        // 图层 JSON 不是常规逗号参数，不能让素材名里的 at= / track= 改写排程。
        "compose" => Perf::default(),
        "video" => parse_video(body),
        "title" => parse_title(body).0,
        _ => parse_body(body),
    }
}

fn frames_param(perf: &Perf) -> Option<u64> {
    perf.params
        .get("dur")
        .or_else(|| perf.params.get("frames"))
        .and_then(|v| v.trim().parse::<f64>().ok())
        .map(|n| n.max(0.0) as u64)
}

/// 一条演出指令自己的帧数（没算覆盖层）
pub fn raw_frames(name: &str, body: &str) -> u64 {
    match name {
        "compose" => body
            .split('|')
            .nth(1)
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(1)
            .clamp(1, 144000),
        "fx" => {
            let perf = parse_body(body);
            if let Some(n) = frames_param(&perf) {
                return n.max(if n == 0 { 0 } else { 1 });
            }
            if perf.legacy {
                return 45;
            }
            match find_kind("fx", &perf.kind) {
                Some(d) if d.timing == "persist" || d.timing == "instant" => 1,
                Some(d) => d.default_dur as u64,
                None => 45,
            }
        }
        "camera" => {
            let perf = parse_body(body);
            if let Some(n) = frames_param(&perf) {
                return n.max(1);
            }
            if perf.legacy {
                return 45;
            }
            match perf.kind.as_str() {
                "handheld" | "pulse" | "reset" => 1,
                _ => find_kind("camera", &perf.kind)
                    .map(|d| d.default_dur as u64)
                    .unwrap_or(1),
            }
        }
        "particle" => parse_body(body).num("dur", 0.0).max(0.0) as u64,
        "act" => {
            let perf = parse_body(body);
            if perf.has_dur() {
                perf.num("dur", 24.0).max(1.0) as u64
            } else {
                find_kind("act", &perf.kind)
                    .map(|d| d.default_dur as u64)
                    .unwrap_or(24)
            }
        }
        "transition" => 0,
        "curtain" => {
            let perf = parse_body(body);
            let d = perf.num("dur", 24.0).max(1.0) as u64;
            match perf.kind.as_str() {
                "closeopen" => 2 * d + perf.num("hold", 12.0).max(0.0) as u64,
                "blink" => 2 * d + perf.num("hold", 6.0).max(0.0) as u64,
                _ => d,
            }
        }
        "title" => {
            let (perf, frames) = parse_title(body);
            frames.or_else(|| frames_param(&perf)).unwrap_or(90)
        }
        "video" => {
            let perf = parse_video(body);
            if let Some(n) = frames_param(&perf) {
                return n;
            }
            match perf.kind.as_str() {
                "bg" => 0,
                "stop" => 1,
                _ => 150,
            }
        }
        "at" | "perf" => 0,
        "interactive" => 1,
        _ => 1,
    }
}

/// 一条指令在时间轴上的性质（排时间用）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    /// 只改一下画面状态，占 1 帧
    Instant,
    /// 一直生效的滤镜 / 手持晃动：默认不占时间
    Persist,
    /// 占时间：后面的指令等它播完
    Timed,
    /// 叠在别的指令上：粒子、立绘小动作、背景视频，从不占时间
    Overlay,
}

pub fn class(name: &str, body: &str) -> Class {
    match name {
        "particle" | "act" => Class::Overlay,
        "curtain" | "compose" => Class::Timed,
        "video" => {
            let perf = parse_video(body);
            if perf.kind == "stop" {
                Class::Instant
            } else if matches!(perf.kind.as_str(), "bg" | "insert") {
                Class::Overlay
            } else {
                Class::Timed
            }
        }
        "fx" | "camera" => {
            let perf = parse_any(name, body);
            if perf.kind == "clear"
                || perf.kind == "stop"
                || (name == "camera" && perf.kind == "reset" && !perf.legacy)
            {
                return Class::Instant;
            }
            match find_kind(name, &perf.kind).map(|d| d.timing.as_str()) {
                Some("persist") => Class::Persist,
                Some("instant") => Class::Instant,
                Some(_) => Class::Timed,
                // 最早的键=值天气 / 滤镜（rain、vignette、grade…）目录里没有，也算持续型
                None if is_legacy_persist(name, &perf.kind) => Class::Persist,
                None => Class::Timed,
            }
        }
        "at" | "perf" => Class::Instant,
        "interactive" => Class::Persist,
        _ => Class::Instant,
    }
}

fn is_legacy_persist(name: &str, kind: &str) -> bool {
    match name {
        "fx" => matches!(
            kind,
            "rain"
                | "snow"
                | "fog"
                | "dust"
                | "mist"
                | "ember"
                | "vignette"
                | "dim"
                | "letterbox"
                | "grade"
        ),
        "camera" => matches!(kind, "grade"),
        _ => false,
    }
}

// ============================================================================
// <at> 与 <perf> 标记
// ============================================================================

/// `<at>:45,hold=90,track=2`：给下一句指令的排时间信息
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AtDirective {
    /// 开始时间：演出段里从段头算，段外从上一条占时间的指令开头算
    pub start: Option<u64>,
    pub hold: Option<u64>,
    pub track: Option<u32>,
}

pub fn parse_at(body: &str) -> AtDirective {
    let perf = parse_body(body);
    // `<at>:45,hold=90`：头一段就是开始时间；`<at>:at=45,hold=90` / `<at>:hold=90`：头一段是键=值
    let start = if perf.legacy {
        perf.get("at")
            .and_then(|v| v.trim().parse::<f64>().ok())
            .map(|n| n.max(0.0) as u64)
    } else if perf.kind.is_empty() {
        None
    } else {
        perf.kind
            .trim()
            .parse::<f64>()
            .ok()
            .map(|n| n.max(0.0) as u64)
    };
    let int = |k: &str| {
        perf.params
            .get(k)
            .and_then(|v| v.trim().parse::<f64>().ok())
    };
    AtDirective {
        start,
        hold: int("hold").map(|n| n.max(1.0) as u64),
        track: int("track").map(|n| n.max(0.0) as u32),
    }
}

/// 演出指令自己身上写的排时间信息（`at=` / `hold=` / `track=`）。
/// 幕布的 `hold` 是「合着不动多久」，不是整句的时长，不算在内。
pub fn inline_at(name: &str, perf: &Perf) -> AtDirective {
    if name == "at" || name == "perf" {
        return AtDirective::default();
    }
    let int = |k: &str| {
        perf.params
            .get(k)
            .and_then(|v| v.trim().parse::<f64>().ok())
    };
    AtDirective {
        start: int("at").map(|n| n.max(0.0) as u64),
        hold: if name == "curtain" {
            None
        } else {
            int("hold").map(|n| n.max(1.0) as u64)
        },
        track: int("track").map(|n| n.max(0.0) as u32),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum PerfMark {
    Start {
        name: String,
        background: bool,
        wait_click: bool,
        must_watch: bool,
    },
    End,
    Stop {
        name: String,
    },
}

pub fn parse_perf_mark(body: &str) -> Option<PerfMark> {
    let perf = parse_body(body);
    let flag = |k: &str| {
        matches!(perf.get(k), Some("1") | Some("true") | Some("yes"))
            || matches!(perf.get(k), Some(v) if v == "wait" || v == "on")
    };
    match perf.kind.as_str() {
        "start" | "begin" => Some(PerfMark::Start {
            name: perf.get("name").unwrap_or("").trim().to_string(),
            background: flag("loop") || flag("bg"),
            wait_click: flag("click"),
            must_watch: flag("mustwatch"),
        }),
        "end" => Some(PerfMark::End),
        "stop" => Some(PerfMark::Stop {
            name: perf.get("name").unwrap_or("").trim().to_string(),
        }),
        _ => None,
    }
}

// ============================================================================
// 编译：把一条演出指令作用到画面上
// ============================================================================

/// 编译这一条指令时需要知道的上下文
pub struct Ctx<'a> {
    pub project: &'a Project,
    pub line: usize,
    /// 这条指令的起始帧
    pub start: u64,
    /// 这条指令的帧数
    pub frames: u64,
    /// 这条指令在演出段里从段头算的偏移；不在演出段里 = 0
    pub rel: u64,
    /// 所在演出段的长度（帧）；不在演出段里 = 0
    pub block_len: u64,
    /// 所在演出段是不是后台循环
    pub block_loop: bool,
}

/// 一条「一直生效、直到被停掉」的演出事件（粒子、背景视频）
#[derive(Debug, Clone)]
pub struct Open {
    pub idx: usize,
    pub family: &'static str,
    pub name: String,
}

fn cue(
    ctx: &Ctx,
    def: Option<&'static EffectDef>,
    kind: &str,
    frames: u64,
    params: BTreeMap<String, String>,
) -> Cue {
    Cue {
        id: def.map(|d| d.id.clone()).unwrap_or_default(),
        line: ctx.line,
        start: ctx.start,
        frames,
        kind: kind.to_string(),
        params,
        ..Default::default()
    }
}

fn set_lens(scene: &mut Scene, key: &str, amount: f64) -> bool {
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

fn clear_lens(scene: &mut Scene) {
    scene.lens = LensState::default();
    scene.weather = WeatherState::default();
    scene.grade = "none".into();
    scene.vignette = 0.0;
    scene.dim = 0.0;
}

/// 氛围预设：一个名字 = 一整套滤镜
fn apply_mood(scene: &mut Scene, kind: &str, k: f64) {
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

fn cam_map(c: &CameraState) -> BTreeMap<String, String> {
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
fn clamp_pan(c: &mut CameraState, w: f64, h: f64) {
    let p = c.push.max(0.05);
    let mx = (w / 2.0) * (1.0 - 1.0 / p).abs();
    let my = (h / 2.0) * (1.0 - 1.0 / p).abs();
    c.pan_x = c.pan_x.clamp(-mx, mx);
    c.pan_y = c.pan_y.clamp(-my, my);
}

/// 镜头对准某个角色：让它的脸落在画面正中
fn pan_to(scene: &Scene, name: &str, push: f64, w: f64, h: f64) -> Option<(f64, f64)> {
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

fn resolve_video(project: &Project, src: &str) -> String {
    let s = unquote(src);
    if s.is_empty() {
        return String::new();
    }
    if let Some(m) = project.media.iter().find(|m| m.name == s) {
        if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
            if !fp.is_empty() && fp != "None" {
                return fp.replace('\\', "/");
            }
        }
    }
    let s = s.replace('\\', "/");
    let absolute = s.len() >= 3 && s.as_bytes()[1] == b':'
        || s.starts_with('/')
        || s.starts_with("@/")
        || s.starts_with("@video/")
        || s.starts_with("@builtin/")
        || s.starts_with("http://")
        || s.starts_with("https://");
    if absolute || !has_video_ext(&s) {
        return s;
    }
    // 相对路径：按工程目录（`@/`）理解，和服务端的素材通道一致
    let s = s.trim_start_matches("./");
    format!("@/{}", s)
}

/// 无外部模板库依赖：一行即一个实例。路径与文字可包含竖线。
pub fn composition(body: &str) -> Option<(&str, u64, &str)> {
    let mut parts = body.splitn(3, '|');
    let title = parts.next()?.trim();
    let frames = parts.next()?.parse::<u64>().ok()?;
    let data = parts.next()?;
    if title.is_empty() || !(1..=144000).contains(&frames) || data.len() > 2_000_000 {
        return None;
    }
    let payload = serde_json::from_str::<Value>(data).ok()?;
    let layers = payload["图层"].as_array()?;
    if payload["版本"] != 1
        || layers.len() > 256
        || layers.iter().any(|l| {
            l["关键帧"]
                .as_array()
                .is_none_or(|keys| keys.is_empty() || keys.len() > 4096)
        })
    {
        return None;
    }
    Some((title, frames, data))
}

/// 把一条演出扩展行作用到画面上。返回「待用的转场」（`<transition>` 行才有）。
pub fn apply(
    name: &str,
    body: &str,
    ctx: &Ctx,
    scene: &mut Scene,
    open: &mut Vec<Open>,
    cues: &mut Vec<Cue>,
    diag: &mut Diagnostics,
) -> Option<Transition> {
    let unknown = |diag: &mut Diagnostics| {
        diag.warn(
            EfError::new(
                "W_PERF_UNKNOWN",
                format!("不认识的演出指令「<{}>:{}」，这一行没有效果", name, body),
            )
            .at(ctx.line)
            .hint("在演出台的效果目录里挑一个，或对照 perf.rs 开头的写法说明"),
        );
    };
    match name {
        "compose" => {
            if let Some((title, frames, data)) = composition(body) {
                let params = BTreeMap::from([
                    ("name".into(), title.into()),
                    ("data".into(), data.into()),
                    ("frames".into(), frames.to_string()),
                ]);
                let mut event = cue(ctx, None, "compose", ctx.frames, params);
                event.id = "compose.scene".into();
                event.loop_frames = loop_of(ctx);
                cues.push(event);
            } else {
                diag.warn(
                    EfError::new("W_COMPOSE", "演出模板格式不完整，请在演出台重新应用模板")
                        .at(ctx.line),
                );
            }
            None
        }
        "fx" => apply_fx(body, ctx, scene, cues, diag, unknown),
        "camera" => apply_camera(body, ctx, scene, cues, diag, unknown),
        "particle" => {
            let perf = parse_body(body);
            if perf.kind == "stop" {
                let names: Vec<String> = perf.params.keys().cloned().collect();
                open.retain(|o| {
                    if o.family != "particle" {
                        return true;
                    }
                    if names.is_empty() || names.contains(&o.name) {
                        cues[o.idx].frames = ctx.start.saturating_sub(cues[o.idx].start).max(1);
                        false
                    } else {
                        true
                    }
                });
                return None;
            }
            let def = match find_kind("particle", &perf.kind) {
                Some(d) => d,
                None => {
                    unknown(diag);
                    return None;
                }
            };
            let frames = ctx.frames;
            let mut params = defaults(def);
            params.insert("preset".into(), perf.kind.clone());
            for (k, v) in &perf.params {
                params.insert(k.clone(), v.clone());
            }
            let idx = cues.len();
            cues.push(Cue {
                id: def.id.clone(),
                line: ctx.line,
                start: ctx.start,
                frames,
                kind: "particle".into(),
                params,
                loop_frames: loop_of(ctx),
                ..Default::default()
            });
            if frames == 0 {
                open.push(Open {
                    idx,
                    family: "particle",
                    name: perf.kind.clone(),
                });
            }
            None
        }
        "curtain" => {
            let perf = parse_body(body);
            let def = find_kind("curtain", &perf.kind);
            let action = perf.kind.clone();
            if def.is_none() {
                unknown(diag);
                return None;
            }
            let mode = if perf.get("mode").is_some() {
                perf.text(def, "mode")
            } else if !scene.curtain.mode.is_empty() {
                scene.curtain.mode.clone()
            } else {
                perf.text(def, "mode")
            };
            let color = {
                let c = perf.text(def, "color");
                if c.is_empty() {
                    "#000000".into()
                } else {
                    c
                }
            };
            let d = perf.val(def, "dur", 24.0).max(1.0) as u64;
            let hold = perf.val(def, "hold", 12.0).max(0.0) as u64;
            let size = perf.val(def, "size", 0.0).max(0.0);
            scene.curtain = CurtainState {
                closed: action != "open",
                mode: mode.clone(),
                color: color.clone(),
                size,
            };
            let mut push = |a: &str, at: u64, frames: u64| {
                let mut params = BTreeMap::new();
                params.insert("action".into(), a.to_string());
                params.insert("mode".into(), mode.clone());
                params.insert("color".into(), color.clone());
                params.insert("soft".into(), format!("{}", perf.val(def, "soft", 0.0)));
                cues.push(Cue {
                    id: def.unwrap().id.clone(),
                    line: ctx.line,
                    start: ctx.start + at,
                    frames,
                    kind: "curtain".into(),
                    params,
                    ease: "inout".into(),
                    loop_frames: loop_of(ctx),
                    ..Default::default()
                });
            };
            match action.as_str() {
                "close" => push("close", 0, d),
                "open" => push("open", 0, d),
                "closeopen" | "blink" => {
                    push("close", 0, d);
                    push("hold", d, hold);
                    push("open", d + hold, d);
                }
                _ => {}
            }
            None
        }
        "transition" => {
            let perf = parse_body(body);
            let def = match find_kind("transition", &perf.kind) {
                Some(d) => d,
                None => {
                    unknown(diag);
                    return None;
                }
            };
            let c = perf.text(Some(def), "color");
            let t = Transition {
                method: format!("mw:{}", perf.kind),
                frames: perf.val(Some(def), "frames", 24.0).max(1.0) as u64,
                effect: perf.kind.clone(),
                dir: perf.text(Some(def), "dir"),
                color: if c.is_empty() { "#000000".into() } else { c },
                alpha_mode: "cross".into(),
                ..Default::default()
            };
            Some(t)
        }
        "act" => {
            let perf = parse_body(body);
            let def = match find_kind("act", &perf.kind) {
                Some(d) => d,
                None => {
                    unknown(diag);
                    return None;
                }
            };
            let mut params = defaults(def);
            params.insert("preset".into(), perf.kind.clone());
            for (k, v) in &perf.params {
                params.insert(k.clone(), v.clone());
            }
            let frames = ctx.frames.max(1);
            let target = perf.text(Some(def), "target").trim().to_string();
            if !target.is_empty() && !scene.sprites.iter().any(|s| s.name == target) {
                diag.warn(
                    EfError::new(
                        "W_PERF_TARGET",
                        format!("舞台上现在没有「{}」，这个动作没有地方落", target),
                    )
                    .at(ctx.line)
                    .hint("先让这个角色出场，或把对象留空（= 当前说话的人）"),
                );
            }
            cues.push(Cue {
                id: def.id.clone(),
                line: ctx.line,
                start: ctx.start,
                frames,
                kind: "act".into(),
                target,
                params,
                loop_frames: loop_of(ctx),
                ..Default::default()
            });
            None
        }
        "video" => {
            let perf = parse_video(body);
            if perf.kind == "stop" {
                open.retain(|o| {
                    if o.family != "video" {
                        return true;
                    }
                    cues[o.idx].frames = ctx.start.saturating_sub(cues[o.idx].start).max(1);
                    false
                });
                return None;
            }
            let src = perf.text(None, "src");
            let mode = if perf.kind.is_empty() {
                "play".to_string()
            } else {
                perf.kind.clone()
            };
            let def = find_video(&mode);
            if src.is_empty() {
                unknown(diag);
                return None;
            }
            let key = resolve_video(ctx.project, &src);
            let mut params = def.map(defaults).unwrap_or_default();
            for (k, v) in &perf.params {
                params.insert(k.clone(), v.clone());
            }
            params.insert("src".into(), key.clone());
            params.insert("mode".into(), mode.clone());
            let frames = ctx.frames;
            let idx = cues.len();
            cues.push(Cue {
                id: def
                    .map(|d| d.id.clone())
                    .unwrap_or_else(|| "video.play".into()),
                line: ctx.line,
                start: ctx.start,
                frames,
                kind: "video".into(),
                params,
                loop_frames: loop_of(ctx),
                ..Default::default()
            });
            if frames == 0 {
                open.push(Open {
                    idx,
                    family: "video",
                    name: key,
                });
            }
            None
        }
        "title" => {
            let (perf, _) = parse_title(body);
            let text = perf.get("text").unwrap_or("").trim().to_string();
            scene.title = if text.is_empty() { None } else { Some(text) };
            let styled = perf.params.keys().any(|k| k != "text" && k != "frames");
            let def = find("text.title");
            scene.title_fx = TitleFx {
                styled,
                anim: perf.text(def, "anim"),
                color: perf.text(def, "color"),
                size: perf.val(def, "size", 72.0),
                x: perf.val(def, "x", 960.0),
                y: perf.val(def, "y", 460.0),
                align: perf.text(def, "align"),
                style: perf.text(def, "style"),
            };
            None
        }
        "weather" => {
            for (k, v) in crate::layout::parse_kv(body) {
                crate::timeline::apply_weather(scene, &k, &v);
            }
            None
        }
        "prop" => {
            crate::timeline::add_prop(scene, ctx.project, body);
            None
        }
        _ => None,
    }
}

/// 后台循环段里的演出事件每隔一轮重播一次；普通演出段不循环
fn loop_of(ctx: &Ctx) -> u64 {
    if ctx.block_loop && ctx.block_len > 0 {
        ctx.block_len
    } else {
        0
    }
}

fn apply_fx(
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
                    scene.lens.mask = if off { 0.0 } else { amount.max(0.4) };
                    scene.lens.mask_target = perf.text(def, "target").trim().to_string();
                    scene.lens.mask_r = perf.val(def, "radius", 420.0);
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
            let extra: BTreeMap<String, String> = params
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

fn apply_camera(
    body: &str,
    ctx: &Ctx,
    scene: &mut Scene,
    cues: &mut Vec<Cue>,
    diag: &mut Diagnostics,
    unknown: impl Fn(&mut Diagnostics),
) -> Option<Transition> {
    const LEGACY: &[&str] = &[
        "push", "zoom", "shake", "pan", "pan_x", "pan_y", "x", "y", "focus", "grade", "reset",
        "clear",
    ];
    let perf = parse_body(body);
    let def = find_kind("camera", &perf.kind);
    let kind = perf.kind.as_str();
    let (w, h) = (
        ctx.project.config.width.max(1) as f64,
        ctx.project.config.height.max(1) as f64,
    );
    let from = scene.camera.clone();
    // 手持晃动、呼吸缩放是持续的镜头状态，不是补间
    match kind {
        "handheld" if !perf.legacy => {
            scene.camera.handheld = perf.val(def, "strength", 4.0).max(0.0);
            scene.camera.handheld_period = perf.val(def, "period", 90.0).max(5.0);
            return None;
        }
        "pulse" if !perf.legacy => {
            scene.camera.pulse = perf.val(def, "strength", 0.012).max(0.0);
            scene.camera.pulse_period = perf.val(def, "period", 60.0).max(5.0);
            return None;
        }
        _ => {}
    }
    // 新写法的「镜头震动」是一次的，沿用会自己衰减的 scene.shake
    if kind == "shake" && !perf.legacy {
        scene.shake = perf.val(def, "strength", 10.0).max(1.0);
        scene.fx_params = [("dir", perf.text(def, "dir"))]
            .iter()
            .map(|(k, v)| (k.to_string(), v.clone()))
            .collect();
        return None;
    }
    let mut to = from.clone();
    let mut reset = false;
    match kind {
        "push" | "zoom" | "quick" | "slow" | "zoomout" | "out" | "pull" | "wide" => {
            // 旧写法 push=12 表示推近 12%
            let n = if perf.legacy {
                perf.num(kind, 1.2)
            } else {
                perf.val(def, "amount", 1.2)
            };
            to.push = if perf.legacy && n >= 10.0 {
                1.0 + n / 100.0
            } else {
                n
            };
            to.push = to.push.max(0.2);
        }
        "pan" => {
            if let Some(v) = perf.get("pan") {
                let (x, y) = v.split_once(',').unwrap_or((v, "0"));
                to.pan_x = x.trim().parse().unwrap_or(0.0);
                to.pan_y = y.trim().parse().unwrap_or(0.0);
            } else {
                to.pan_x = perf.val(def, "x", 0.0);
                to.pan_y = perf.val(def, "y", 0.0);
            }
        }
        "pan_x" | "x" => to.pan_x = perf.num(kind, 0.0),
        "pan_y" | "y" => to.pan_y = perf.num(kind, 0.0),
        "panby" | "drift" => {
            to.pan_x = from.pan_x + perf.val(def, "dx", 0.0);
            to.pan_y = from.pan_y + perf.val(def, "dy", 0.0);
        }
        "focus" => {
            let name = perf.text(def, "target").trim().to_string();
            if name.is_empty() && perf.legacy {
                to.focus = perf.num("focus", 1.0);
            } else {
                to.push = perf.val(def, "amount", 1.35).max(0.2);
                match pan_to(scene, &name, to.push, w, h) {
                    Some((x, y)) => {
                        to.pan_x = x;
                        to.pan_y = y;
                    }
                    None if !name.is_empty() => diag.warn(
                        EfError::new(
                            "W_PERF_TARGET",
                            format!("舞台上现在没有「{}」，镜头推到了画面中间", name),
                        )
                        .at(ctx.line)
                        .hint("先让这个角色出场，或把对象留空"),
                    ),
                    None => {}
                }
            }
        }
        "rot" | "tilt" => to.rot = perf.val(def, "angle", 0.0),
        "shake" => to.shake = perf.num("shake", 10.0),
        "grade" => {
            let g = perf.get("grade").unwrap_or("none").to_string();
            to.grade = g.clone();
            scene.grade = g;
        }
        "reset" | "clear" => {
            to = CameraState::default();
            reset = true;
        }
        _ => {}
    }
    if reset {
        scene.grade = "none".into();
    }
    if def.is_none() && !LEGACY.contains(&kind) {
        unknown(diag);
    }
    // 补间时长：写了 dur 就按 dur；旧写法不补间；新写法的复位是立刻的，其余用目录里的默认时长
    let tween = if perf.has_dur() {
        perf.num("dur", 0.0) as u64
    } else if perf.legacy || kind == "reset" {
        0
    } else {
        def.map(|d| d.default_dur as u64).unwrap_or(0)
    };
    let tween = tween.min(ctx.frames.max(1));
    if !perf.legacy && kind != "reset" {
        clamp_pan(&mut to, w, h);
    }
    scene.camera = to.clone();
    if tween > 0 {
        cues.push(Cue {
            id: def
                .map(|d| d.id.clone())
                .unwrap_or_else(|| "camera.push".into()),
            line: ctx.line,
            start: ctx.start,
            frames: tween,
            kind: "camera".into(),
            target: String::new(),
            params: BTreeMap::new(),
            from: cam_map(&from),
            to: cam_map(&to),
            ease: perf.get("ease").unwrap_or("inout").to_string(),
            loop_frames: 0,
            end: 0,
            track: 0,
            muted: false,
        });
    }
    None
}

// ============================================================================
// 生成剧本行（演出台用）
// ============================================================================

/// 效果 + 参数 → 一行剧本。和默认值相同的参数不写进行剧本，结果稳定（按键名排序）。
pub fn render_line(id: &str, params: &BTreeMap<String, String>) -> Result<String, String> {
    let def = find(id).ok_or_else(|| format!("效果目录里没有「{}」", id))?;
    let fields: Vec<&ParamDef> = def.macro_params.iter().chain(def.params.iter()).collect();
    let default_of = |k: &str| {
        fields
            .iter()
            .find(|p| p.key == k)
            .map(|p| p.default.as_str())
            .unwrap_or("")
    };
    let extra = |skip: &[&str]| -> Vec<String> {
        let mut out: Vec<String> = vec![];
        for (k, v) in params {
            let v = v.trim();
            if v.is_empty() || skip.contains(&k.as_str()) {
                continue;
            }
            let known =
                fields.iter().any(|p| p.key == *k) || matches!(k.as_str(), "at" | "hold" | "track");
            if !known {
                continue;
            }
            // 标题和浮动文字靠「出现方式」区分，这一项就算等于默认值也写上
            let keep = def.tag == "title" && k == "anim";
            if !keep && !default_of(k).is_empty() && default_of(k) == v {
                continue;
            }
            out.push(format!("{}={}", k, v));
        }
        out
    };
    let line = match def.tag.as_str() {
        "title" => {
            let text = params.get("text").map(|s| s.trim()).unwrap_or("");
            if text.is_empty() {
                return Err("还没写文字".into());
            }
            if text.contains('|') {
                return Err("文字里不能有竖线「|」".into());
            }
            let frames = params
                .get("frames")
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(default_of("frames"));
            let mut out = format!("<title>:{}|{}", text, frames);
            let ex = extra(&["text", "frames"]);
            if !ex.is_empty() {
                out.push('|');
                out.push_str(&ex.join(","));
            }
            out
        }
        "video" => {
            if def.kind == "stop" {
                return Ok("<video>:stop".into());
            }
            let src = params.get("src").map(|s| s.trim()).unwrap_or("");
            if src.is_empty() {
                return Err("还没选视频文件".into());
            }
            let mut parts: Vec<String> = vec![];
            if !def.kind.is_empty() {
                parts.push(def.kind.clone());
            }
            parts.push(if src.contains(',') {
                format!("\"{}\"", src)
            } else {
                src.to_string()
            });
            parts.extend(extra(&["src"]));
            format!("<video>:{}", parts.join(","))
        }
        "at" => {
            let mut parts: Vec<String> = vec![];
            if let Some(a) = params.get("at").map(|s| s.trim()).filter(|s| !s.is_empty()) {
                parts.push(a.to_string());
            }
            parts.extend(extra(&["at"]));
            if parts.is_empty() {
                return Err("定时指令至少要写开始时间、时长或轨道中的一项".into());
            }
            format!("<at>:{}", parts.join(","))
        }
        _ => {
            let mut parts: Vec<String> = vec![];
            if !def.kind.is_empty() {
                parts.push(def.kind.clone());
            }
            parts.extend(extra(&[]));
            format!("<{}>:{}", def.tag, parts.join(","))
        }
    };
    Ok(line)
}

/// 一行剧本 → 效果 + 参数（检查器用）。不是演出指令就返回 None。
pub fn parse_line(text: &str) -> Option<Value> {
    let t = text.trim();
    let (head, body) = t.split_once(':')?;
    let tag = head.trim().trim_start_matches('<').trim_end_matches('>');
    if !is_perf_tag(tag) {
        return None;
    }
    let perf = parse_any(tag, body);
    let def = match tag {
        // 标题和浮动文字都写成 <title>：弹出来的是浮动文字，其余按标题
        "title" => Some(
            find(if perf.get("anim") == Some("pop") {
                "text.float"
            } else {
                "text.title"
            })
            .unwrap(),
        ),
        "video" => find_video(if perf.kind.is_empty() {
            "play"
        } else {
            &perf.kind
        }),
        "at" => find("flow.at"),
        "perf" => match perf.kind.as_str() {
            "start" => find("flow.perf_start"),
            "end" => find("flow.perf_end"),
            "stop" => find("flow.perf_stop"),
            _ => None,
        },
        _ => find_kind(tag, &perf.kind),
    };
    let mut params = def.map(defaults).unwrap_or_default();
    for (k, v) in &perf.params {
        params.insert(k.clone(), v.clone());
    }
    if tag == "title" {
        if let Some(f) = t
            .split('|')
            .nth(1)
            .and_then(|s| s.trim().parse::<u64>().ok())
        {
            params.insert("frames".into(), f.to_string());
        }
    }
    let (frames, advance) = line_timing_parts(tag, body, &perf);
    Some(json!({
        "tag": tag, "kind": perf.kind, "legacy": perf.legacy,
        "id": def.map(|d| d.id.clone()), "name": def.map(|d| d.name.clone()),
        "params": params,
        // 占多少帧剧情时间、后面的指令要不要等它（演出台据此决定这行插在台词之前还是之后）
        "frames": frames, "advance": advance,
    }))
}

/// 一行演出指令占多少帧剧情时间、要不要让后面的指令等它。和 timeline::plan() 排时间用同一条规则。
/// 返回 None 表示这不是演出指令。
pub fn line_timing(text: &str) -> Option<(u64, bool)> {
    let t = text.trim();
    let (head, body) = t.split_once(':')?;
    let tag = head.trim().trim_start_matches('<').trim_end_matches('>');
    if !is_perf_tag(tag) {
        return None;
    }
    Some(line_timing_parts(tag, body, &parse_any(tag, body)))
}

fn line_timing_parts(tag: &str, body: &str, perf: &Perf) -> (u64, bool) {
    let cls = class(tag, body);
    let frames = if cls == Class::Persist && !perf.has_dur() {
        1
    } else {
        raw_frames(tag, body)
    };
    let advance = match cls {
        Class::Overlay => false,
        Class::Persist => perf.has_dur(),
        _ => frames > 0,
    };
    (frames, advance)
}

/// 目录里每个效果按默认参数写出来时占多少帧、等不等（没有默认写法的——比如还没选视频——就不给）
fn default_timing(id: &str) -> Option<(u64, bool)> {
    let mut empty: BTreeMap<String, String> = BTreeMap::new();
    let def = find(id)?;
    // 这些效果不填内容就写不出一行：先拿一个占位值把时长规则量出来
    let placeholder = match def.tag.as_str() {
        "title" => Some(("text", "占位")),
        "video" => Some(("src", "clip.mp4")),
        "at" => Some(("at", "0")),
        _ => None,
    };
    if let Some((k, v)) = placeholder {
        empty.insert(k.to_string(), v.to_string());
    }
    line_timing(&render_line(id, &empty).ok()?)
}

/// 演出台「指令」页的内置指令（成套的现成写法）
pub fn builtin_commands() -> Value {
    let c = |id: &str, cat: &str, name: &str, doc: &str, lines: &[&str]| {
        json!({
            "id": id, "category": cat, "name": name, "doc": doc, "lines": lines, "builtIn": true,
        })
    };
    json!([
        c(
            "cmd.cut",
            "转场",
            "黑场换景",
            "幕布合上 → 换背景 → 幕布打开",
            &[
                "<curtain>:close,mode=full,dur=20",
                "<background>:背景名",
                "<curtain>:open,mode=full,dur=24"
            ]
        ),
        c(
            "cmd.blink",
            "转场",
            "眨眼回神",
            "闭眼再睁开，表示切换意识或回忆结束",
            &["<curtain>:blink"]
        ),
        c(
            "cmd.iris",
            "转场",
            "圆形展开",
            "下一张背景从一个圆撑开",
            &["<transition>:iris,frames=30"]
        ),
        c(
            "cmd.storm",
            "氛围",
            "暴雨危机",
            "暴雨 + 冷调 + 轻微手持晃动",
            &[
                "<particle>:rain_l,dur=0",
                "<fx>:grade,grade=cold",
                "<camera>:handheld,strength=3"
            ]
        ),
        c(
            "cmd.night",
            "氛围",
            "萤火夏夜",
            "萤火虫 + 柔光",
            &["<particle>:firefly,dur=0", "<fx>:bloom,amount=0.5"]
        ),
        c(
            "cmd.sakura",
            "氛围",
            "樱花飘落",
            "樱花 + 缓慢横移",
            &["<particle>:sakura,dur=0", "<camera>:drift,dx=120,dur=180"]
        ),
        c(
            "cmd.shock",
            "强调",
            "震惊",
            "急推特写 + 闪白 + 震屏",
            &[
                "<camera>:quick,amount=1.4",
                "<fx>:flash,amount=0.7,dur=12",
                "<fx>:shake,strength=16,dur=24"
            ]
        ),
        c(
            "cmd.hit",
            "强调",
            "受击",
            "立绘受击 + 震屏 + 冲击波",
            &[
                "<act>:hit",
                "<fx>:shake,strength=20,dur=20",
                "<fx>:shockwave,dur=36"
            ]
        ),
        c(
            "cmd.flash",
            "强调",
            "回忆切入",
            "闪白 + 回忆氛围，用在回忆开始的地方",
            &["<fx>:flash,amount=1,dur=16", "<fx>:memory"]
        ),
        c(
            "cmd.enter",
            "强调",
            "登场",
            "集中线爆发 + 立绘弹一下",
            &["<fx>:rays,dur=30", "<act>:pop"]
        ),
        c(
            "cmd.spot",
            "镜头",
            "聚光独白",
            "镜头推近 + 聚光蒙层",
            &[
                "<camera>:push,amount=1.2,dur=45",
                "<fx>:mask,amount=1,target=",
                "<fx>:dim,amount=0.3"
            ]
        ),
        c(
            "cmd.cinema",
            "镜头",
            "电影感",
            "宽银幕黑边 + 轻微暗角",
            &["<fx>:bars,size=120", "<fx>:vignette,amount=0.4"]
        ),
        c(
            "cmd.reset",
            "收尾",
            "全部复位",
            "镜头、滤镜、天气、幕布一起回到初始",
            &[
                "<camera>:reset",
                "<fx>:clear",
                "<curtain>:open",
                "<particle>:stop",
                "<video>:stop"
            ]
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn catalog_is_consistent() {
        let all = catalog();
        assert!(all.len() >= 100, "效果目录太少了：{}", all.len());
        let mut ids = std::collections::BTreeSet::new();
        for e in all {
            assert!(ids.insert(e.id.clone()), "目录编号重复：{}", e.id);
            assert!(
                groups().iter().any(|g| g.id == e.group),
                "{} 的分组不存在",
                e.id
            );
            assert!(
                e.timing == "instant" || e.timing == "persist" || e.timing == "timed",
                "{} 的 timing 不合法",
                e.id
            );
            let keys: Vec<&str> = e
                .macro_params
                .iter()
                .chain(e.params.iter())
                .map(|p| p.key.as_str())
                .collect();
            let mut uniq = std::collections::BTreeSet::new();
            for k in &keys {
                assert!(uniq.insert(*k), "{} 的参数名重复：{}", e.id, k);
            }
        }
        // 转场正好 22 种：基础 7 / 揭示 8 / 风格化 7
        let trans: Vec<&EffectDef> = all.iter().filter(|e| e.group == "transition").collect();
        assert_eq!(trans.len(), 22);
        assert_eq!(trans.iter().filter(|e| e.cat == "基础").count(), 7);
        assert_eq!(trans.iter().filter(|e| e.cat == "揭示").count(), 8);
        assert_eq!(trans.iter().filter(|e| e.cat == "风格化").count(), 7);
        // 幕布五种方式齐全
        for m in ["full", "bars", "side", "frame", "eye"] {
            assert!(MODES.iter().any(|(v, _)| *v == m), "缺少幕布方式 {}", m);
        }
    }

    #[test]
    fn render_then_parse_round_trips() {
        let line = render_line(
            "camera.push",
            &params(&[("amount", "1.35"), ("dur", "45"), ("ease", "out")]),
        )
        .unwrap();
        assert_eq!(line, "<camera>:push,amount=1.35,dur=45,ease=out");
        let perf = parse_body("push,amount=1.35,dur=45,ease=out");
        assert_eq!(perf.kind, "push");
        assert!(!perf.legacy);
        assert_eq!(perf.num("amount", 0.0), 1.35);
        assert_eq!(raw_frames("camera", "push,amount=1.35,dur=45,ease=out"), 45);
        // 等于默认值的参数不写进行剧本
        let line = render_line("fx.film", &params(&[("amount", "0.7")])).unwrap();
        assert_eq!(line, "<fx>:film");
    }

    #[test]
    fn legacy_lines_still_parse() {
        let perf = parse_body("push=1.12");
        assert!(perf.legacy);
        assert_eq!(perf.kind, "push");
        assert_eq!(raw_frames("camera", "push=1.12"), 45);
        // 曾经是死写法的 pan=120,-80
        let perf = parse_body("pan=120,-80");
        assert_eq!(perf.kind, "pan");
        assert_eq!(perf.get("pan"), Some("120,-80"));
        assert_eq!(raw_frames("fx", "rain"), 45);
        assert_eq!(raw_frames("fx", "vignette=0.5"), 45);
        assert_eq!(class("fx", "rain"), Class::Persist);
        assert_eq!(class("fx", "flash"), Class::Timed);
        assert_eq!(class("particle", "sakura,dur=300"), Class::Overlay);
        assert_eq!(class("video", "bg,a.mp4"), Class::Overlay);
        assert_eq!(class("video", "a.mp4,dur=90"), Class::Timed);
        assert_eq!(class("curtain", "close"), Class::Timed);
    }

    #[test]
    fn title_and_video_forms() {
        let (perf, frames) = parse_title("雨夜|90|anim=typewriter,color=#fff");
        assert_eq!(perf.get("text"), Some("雨夜"));
        assert_eq!(frames, Some(90));
        assert_eq!(perf.get("anim"), Some("typewriter"));
        assert_eq!(raw_frames("title", "雨夜|45"), 45);
        assert_eq!(raw_frames("title", "雨夜"), 90);
        let v = parse_video("op.mp4,dur=90");
        assert_eq!(v.get("src"), Some("op.mp4"));
        assert_eq!(v.num("dur", 0.0), 90.0);
        let v = parse_video("bg,@/video/op.mp4");
        assert_eq!(v.kind, "bg");
        assert_eq!(v.get("src"), Some("@/video/op.mp4"));
        let v = parse_video("stop");
        assert_eq!(v.kind, "stop");
    }

    #[test]
    fn at_and_perf_marks() {
        let at = parse_at("45,hold=90,track=2");
        assert_eq!(
            at,
            AtDirective {
                start: Some(45),
                hold: Some(90),
                track: Some(2)
            }
        );
        assert_eq!(
            parse_at("hold=30"),
            AtDirective {
                start: None,
                hold: Some(30),
                track: None
            }
        );
        assert_eq!(
            parse_at("at=60,track=3"),
            AtDirective {
                start: Some(60),
                hold: None,
                track: Some(3)
            }
        );
        assert_eq!(parse_at(""), AtDirective::default());
        assert!(matches!(
            parse_perf_mark("start,name=雨夜,loop=1"),
            Some(PerfMark::Start {
                background: true,
                ..
            })
        ));
        assert!(matches!(parse_perf_mark("end"), Some(PerfMark::End)));
        assert!(matches!(
            parse_perf_mark("stop,name=雨夜"),
            Some(PerfMark::Stop { .. })
        ));
        assert!(parse_perf_mark("pause").is_none());
    }

    #[test]
    fn parse_line_maps_to_catalog() {
        let v = parse_line("<act>:jump,target=柳在宽,dur=30").unwrap();
        assert_eq!(v["id"], "act.jump");
        assert_eq!(v["params"]["target"], "柳在宽");
        assert_eq!(v["params"]["strength"], "1");
        let v = parse_line("<transition>:iris,frames=30").unwrap();
        assert_eq!(v["id"], "trans.iris");
        assert_eq!(v["params"]["frames"], "30");
        assert!(parse_line("[KP]:你好").is_none());
        assert!(parse_line("<wait>:10").is_none());
    }

    fn empty_project() -> Project {
        Project {
            meta: ProjectMeta::default(),
            config: Config::default(),
            media: vec![],
            characters: CharacterTable::default(),
            script: vec![],
            source: ProjectSource::default(),
            overrides: Overrides::default(),
            portraits: BTreeMap::new(),
        }
    }

    #[test]
    fn relative_video_paths_resolve_under_project_root() {
        let project = empty_project();
        assert_eq!(resolve_video(&project, "video/op.mp4"), "@/video/op.mp4");
        assert_eq!(resolve_video(&project, "@/video/op.mp4"), "@/video/op.mp4");
        assert_eq!(
            resolve_video(&project, "D:/media/op.mp4"),
            "D:/media/op.mp4"
        );
        assert_eq!(
            resolve_video(&project, "\"video/op.mp4\""),
            "@/video/op.mp4"
        );
    }

    #[test]
    fn built_in_video_uses_the_same_key_as_template_layers() {
        let project = empty_project();
        assert_eq!(
            resolve_video(&project, "@builtin/impact.webm"),
            "@builtin/impact.webm"
        );
        assert_eq!(
            resolve_video(&project, "@video/user.webm"),
            "@video/user.webm"
        );
        assert_eq!(resolve_video(&project, "@/impact.webm"), "@/impact.webm");
    }

    #[test]
    fn builtin_commands_are_valid_lines() {
        let cmds = builtin_commands();
        let arr = cmds.as_array().unwrap();
        assert!(arr.len() >= 10);
        for c in arr {
            for l in c["lines"].as_array().unwrap() {
                let line = l.as_str().unwrap();
                let (head, body) = line.split_once(':').unwrap();
                let tag = head.trim().trim_start_matches('<').trim_end_matches('>');
                assert!(
                    is_perf_tag(tag) || tag == "background",
                    "内置指令里有不认识的行：{}",
                    line
                );
                if is_perf_tag(tag) {
                    let perf = parse_any(tag, body);
                    // 写了种类词的，种类必须在目录里
                    if ["video", "curtain", "transition", "particle", "act"].contains(&tag)
                        && !perf.params.contains_key("src")
                    {
                        assert!(
                            find_kind(tag, &perf.kind).is_some(),
                            "内置指令里有目录外的种类：{}",
                            line
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn every_catalog_effect_renders_and_parses_back() {
        for e in catalog() {
            let mut params = defaults(e);
            if e.tag == "title" {
                params.insert("text".into(), "测试".into());
            }
            if e.tag == "video" {
                params.insert("src".into(), "op.mp4".into());
            }
            if e.id == "fx.mask" {
                params.remove("target");
            }
            if e.id == "flow.at" {
                params.insert("at".into(), "30".into());
            }
            let line = render_line(&e.id, &params)
                .unwrap_or_else(|err| panic!("{} 生成失败：{}", e.id, err));
            let (head, _body) = line.split_once(':').unwrap();
            let tag = head.trim().trim_start_matches('<').trim_end_matches('>');
            assert_eq!(tag, e.tag, "{} 的标签不对：{}", e.id, line);
            let parsed = parse_line(&line)
                .unwrap_or_else(|| panic!("{} 生成的行解析不回来：{}", e.id, line));
            assert_eq!(parsed["id"], e.id, "{} 生成的行对不上目录：{}", e.id, line);
        }
    }

    #[test]
    fn legacy_values_survive_the_new_parser() {
        let project = empty_project();
        let mut scene = Scene::default();
        let ctx = Ctx {
            project: &project,
            line: 3,
            start: 100,
            frames: 45,
            rel: 0,
            block_len: 0,
            block_loop: false,
        };
        let mut cues = vec![];
        let mut open = vec![];
        let mut diag = Diagnostics::default();
        apply(
            "fx",
            "flash=0.5",
            &ctx,
            &mut scene,
            &mut open,
            &mut cues,
            &mut diag,
        );
        assert!((scene.flash - 0.5).abs() < 1e-9);
        apply(
            "fx",
            "vignette=0.3",
            &ctx,
            &mut scene,
            &mut open,
            &mut cues,
            &mut diag,
        );
        assert!((scene.vignette - 0.3).abs() < 1e-9);
        apply(
            "fx",
            "grade=cold",
            &ctx,
            &mut scene,
            &mut open,
            &mut cues,
            &mut diag,
        );
        assert_eq!(scene.grade, "cold");
        // 旧写法的镜头不补间：立刻到位，也不产生演出事件
        apply(
            "camera", "push=12", &ctx, &mut scene, &mut open, &mut cues, &mut diag,
        );
        assert!((scene.camera.push - 1.12).abs() < 1e-9);
        assert!(cues.is_empty());
        // 新写法的镜头补间：画面先落到终点，过程交给演出事件
        let before = cues.len();
        apply(
            "camera",
            "push,amount=1.3,dur=30,ease=out",
            &ctx,
            &mut scene,
            &mut open,
            &mut cues,
            &mut diag,
        );
        assert_eq!(cues.len(), before + 1);
        assert!((scene.camera.push - 1.3).abs() < 1e-9);
        assert!((cues[before].to["push"].parse::<f64>().unwrap() - 1.3).abs() < 1e-9);
        assert!((cues[before].from["push"].parse::<f64>().unwrap() - 1.12).abs() < 1e-9);
        assert_eq!(cues[before].frames, 30);
        assert_eq!(cues[before].ease, "out");
    }

    #[test]
    fn line_timing_tells_whether_the_story_waits() {
        // 叠在剧情上的：写不写时长都不用等（写了时长只是决定它自己播多久）
        assert_eq!(line_timing("<particle>:rain_m"), Some((0, false)));
        assert_eq!(line_timing("<particle>:rain_m,dur=60"), Some((60, false)));
        assert_eq!(line_timing("<act>:hit"), Some((30, false)));
        // 一直生效的画面效果：默认不等
        assert_eq!(line_timing("<fx>:film"), Some((1, false)));
        assert_eq!(line_timing("<fx>:film,dur=60"), Some((60, true)));
        // 瞬时特效、幕布、镜头补间：后面的指令要等它
        assert_eq!(line_timing("<fx>:flash"), Some((24, true)));
        assert_eq!(line_timing("<fx>:clear"), Some((1, true)));
        assert_eq!(
            line_timing("<camera>:push,amount=1.2,dur=30"),
            Some((30, true))
        );
        assert_eq!(line_timing("<video>:bg,clip.mp4"), Some((0, false)));
        assert_eq!(line_timing("<video>:clip.mp4,dur=60"), Some((60, true)));
        // 不是演出指令
        assert_eq!(line_timing("[柳在宽]:今晚的雨"), None);
        assert_eq!(line_timing("# 注释"), None);
        // 解析一行时也带着这两个数
        let p = parse_line("<fx>:flash").unwrap();
        assert_eq!(
            (p["frames"].as_u64(), p["advance"].as_bool()),
            (Some(24), Some(true))
        );
        // 目录里每个效果都有（连还没选视频的也有：按占位值量）
        let all = catalog_json();
        for e in all["effects"].as_array().unwrap() {
            assert!(!e["frames"].is_null(), "{} 没给出占时", e["id"]);
        }
    }
}
