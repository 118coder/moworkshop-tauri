//! 演出效果目录数据表：参数构造辅助函数与全部 `EffectDef` 定义（单一事实来源）。
//!
//! 只在 `catalog.rs` 的 `catalog()` 首次访问时执行一次。
//! 数据表按职责拆在 `catalog_build/` 子模块中，`build()` 按原顺序汇总；新增效果/参数改对应子模块。
use super::catalog::{EffectDef, OptionDef, ParamDef};

#[path = "catalog_build/lenses.rs"]
mod lenses;
#[path = "catalog_build/moods.rs"]
mod moods;
#[path = "catalog_build/flashes.rs"]
mod flashes;
#[path = "catalog_build/cameras.rs"]
mod cameras;
#[path = "catalog_build/particles.rs"]
mod particles;
#[path = "catalog_build/curtains.rs"]
mod curtains;
#[path = "catalog_build/transitions.rs"]
mod transitions;
#[path = "catalog_build/acts.rs"]
mod acts;
#[path = "catalog_build/texts.rs"]
mod texts;
#[path = "catalog_build/videos.rs"]
mod videos;
#[path = "catalog_build/layers.rs"]
mod layers;
#[path = "catalog_build/audios.rs"]
mod audios;
#[path = "catalog_build/flows.rs"]
mod flows;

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
    v.extend(lenses::defs());
    v.extend(moods::defs());
    v.extend(flashes::defs());
    v.extend(cameras::defs());
    v.extend(particles::defs());
    v.extend(curtains::defs());
    v.extend(transitions::defs());
    v.extend(acts::defs());
    v.extend(texts::defs());
    v.extend(videos::defs());
    v.extend(layers::defs());
    v.extend(audios::defs());
    v.extend(flows::defs());
    videos::finalize(&mut v);
    v
}
