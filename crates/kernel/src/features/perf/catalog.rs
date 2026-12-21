//! 演出效果目录：目录项类型（`EffectDef`/`ParamDef`/`GroupDef`）、查询与默认值 API、
//! 前端目录 JSON 以及演出台内置指令集。
//!
//! 这是 feature 层的公共目录门面：目录数据表在 `catalog_build.rs` 只定义一次，
//! 解析/渲染/编译/HTTP/MCP 都通过本模块按 id 或 tag+kind 查询，不各自维护清单。
use super::catalog_build::build;
use super::render::default_timing;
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
        ("layer", "自定义轨道", "自定义轨道上放的图片和声音"),
        ("audio", "声音", "背景音乐的淡入与淡出"),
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
pub(super) fn find_video(mode: &str) -> Option<&'static EffectDef> {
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
            | "layer"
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

pub(super) fn param_default(def: Option<&'static EffectDef>, key: &str) -> Option<&'static str> {
    def.and_then(|d| {
        d.macro_params
            .iter()
            .chain(d.params.iter())
            .find(|p| p.key == key)
    })
    .map(|p| p.default.as_str())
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
                "<fx:curtain.close>:time=(0,20),mode=full",
                "<background>:背景名",
                "<fx:curtain.open>:time=(0,24),mode=full"
            ]
        ),
        c(
            "cmd.blink",
            "转场",
            "眨眼回神",
            "闭眼再睁开，表示切换意识或回忆结束",
            &["<fx:curtain.blink>:time=(0,8)"]
        ),
        c(
            "cmd.iris",
            "转场",
            "圆形展开",
            "下一张背景从一个圆撑开",
            &["<fx:trans.iris>:time=(0,30)"]
        ),
        c(
            "cmd.storm",
            "氛围",
            "暴雨危机",
            "暴雨 + 冷调 + 轻微手持晃动",
            &[
                "<fx:particle.rain_l>:time=(0,0)",
                "<fx:fx.grade>:grade=cold",
                "<fx:camera.handheld>:strength=(3,3)"
            ]
        ),
        c(
            "cmd.night",
            "氛围",
            "萤火夏夜",
            "萤火虫 + 柔光",
            &["<fx:particle.firefly>:time=(0,0)", "<fx:fx.bloom>:amount=(0.5,0.5)"]
        ),
        c(
            "cmd.sakura",
            "氛围",
            "樱花飘落",
            "樱花 + 缓慢横移",
            &["<fx:particle.sakura>:time=(0,0)", "<fx:camera.drift>:time=(0,180),dx=(120,120)"]
        ),
        c(
            "cmd.shock",
            "强调",
            "震惊",
            "急推特写 + 闪白 + 震屏",
            &[
                "<fx:camera.quick>:time=(0,8),amount=(1.4,1.4)",
                "<fx:fx.flash>:time=(0,12),amount=(0.7,0.7)",
                "<fx:fx.shake>:time=(0,24),strength=(16,16)"
            ]
        ),
        c(
            "cmd.hit",
            "强调",
            "受击",
            "立绘受击 + 震屏 + 冲击波",
            &[
                "<fx:act.hit>:time=(0,30)",
                "<fx:fx.shake>:time=(0,20),strength=(20,20)",
                "<fx:fx.shockwave>:time=(0,36)"
            ]
        ),
        c(
            "cmd.flash",
            "强调",
            "回忆切入",
            "闪白 + 回忆氛围，用在回忆开始的地方",
            &["<fx:fx.flash>:time=(0,16),amount=(1,1)", "<fx:fx.memory>:amount=(1,1)"]
        ),
        c(
            "cmd.enter",
            "强调",
            "登场",
            "集中线爆发 + 立绘弹一下",
            &["<fx:fx.rays>:time=(0,30)", "<fx:act.pop>:time=(0,20)"]
        ),
        c(
            "cmd.spot",
            "镜头",
            "聚光独白",
            "镜头推近 + 聚光蒙层",
            &[
                "<fx:camera.push>:time=(0,45),amount=(1.2,1.2)",
                "<fx:fx.mask>:",
                "<fx:fx.dim>:amount=(0.3,0.3)"
            ]
        ),
        c(
            "cmd.cinema",
            "镜头",
            "电影感",
            "宽银幕黑边 + 轻微暗角",
            &["<fx:fx.bars>:size=(120,120)", "<fx:fx.vignette>:amount=(0.4,0.4)"]
        ),
        c(
            "cmd.reset",
            "收尾",
            "全部复位",
            "镜头、滤镜、天气、幕布一起回到初始",
            &[
                "<fx:camera.reset>:time=(0,0)",
                "<fx:fx.clear>:",
                "<fx:curtain.open>:time=(0,24)",
                "<fx:particle.stop>:",
                "<fx:video.stop>:"
            ]
        ),
    ])
}
