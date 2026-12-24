//! 摸工坊内核：剧本语法 → 场景编译 → 时间轴 → 导出。
//! 前端（浏览器）与服务端（HTTP）共享同一份编译产物，避免预览与出片不一致。
pub mod boardcast;
pub mod domain;
pub mod echo_log;
pub mod error;
pub mod export;
pub mod formulas;
pub mod importer;
pub mod interactive;
pub mod layout;
pub mod media;
pub mod model;
pub mod motion;
pub mod perf;
pub mod project;
pub mod render;
pub mod rgpj;
pub mod richtext;
pub mod rig_live2d;
pub mod rig_spine;
pub mod rules;
pub mod smart;
pub mod snippets;
pub mod syntax;
pub mod timeline;

pub use error::{Diagnostics, EfError, EfResult};
pub use model::*;

use serde_json::{json, Value};

pub struct Build {
    pub project: Project,
    pub timeline: Timeline,
    pub diagnostics: Diagnostics,
}

pub fn build(doc: &ProjectDoc) -> Build {
    let (project, timeline, diagnostics) = project::compile_doc(doc);
    Build {
        project,
        timeline,
        diagnostics,
    }
}

/// 给前端的工程摘要（不含完整时间轴，减小包体）
pub fn summary(b: &Build) -> Value {
    let tl = &b.timeline;
    let mut media_by_type: std::collections::BTreeMap<String, Vec<String>> = Default::default();
    for m in &b.project.media {
        media_by_type
            .entry(m.media_type.clone())
            .or_default()
            .push(m.name.clone());
    }
    let characters: Vec<Value> = b
        .project
        .characters
        .rows
        .iter()
        .map(|r| {
            json!({
                "name": r.name, "subtype": r.subtype,
                "animation": r.get("Animation").unwrap_or("NA"),
                "bubble": r.get("Bubble").unwrap_or("NA"),
                "speechRate": r.get("SpeechRate").and_then(|s| s.parse::<f64>().ok()),
                "color": layout::color_for(&r.name),
                "portraits": b.project.portraits.get(&r.name),
            })
        })
        .collect();
    let mut media_assets = serde_json::Map::new();
    for m in &b.project.media {
        let mut resolved = m
            .s("filepath")
            .or_else(|| m.s("image"))
            .filter(|fp| {
                !fp.is_empty()
                    && !matches!(
                        fp.to_ascii_lowercase().as_str(),
                        "none" | "na" | "empty" | "black" | "white" | "greenscreen" | "notetext"
                    )
            })
            .map(str::to_string);
        if resolved.is_none() && m.media_type == "GroupedAnimation" {
            if let Some(arr) = m.args.get("subanimation_list").and_then(|v| v.as_array()) {
                for item in arr {
                    let cname = item.as_str().unwrap_or("").trim().trim_start_matches('$');
                    if let Some(sub) = b.project.media.iter().find(|x| x.name == cname) {
                        if let Some(sfp) = sub.s("filepath").or_else(|| sub.s("image")) {
                            if !sfp.is_empty()
                                && !sfp.eq_ignore_ascii_case("none")
                                && !sfp.eq_ignore_ascii_case("empty")
                            {
                                resolved = Some(sfp.to_string());
                                break;
                            }
                        }
                    }
                }
            }
        }
        if let Some(fp) = resolved {
            media_assets.insert(m.name.clone(), Value::String(fp));
        }
    }
    json!({
        "meta": b.project.meta,
        "config": b.project.config,
        "stats": tl.stats,
        "chapters": tl.chapters,
        "assets": tl.assets,
        "mediaByType": media_by_type,
        "mediaAssets": media_assets,
        "characters": characters,
        "diagnostics": b.diagnostics,
        "look": b.project.meta.look,
    })
}

/// 前端下拉框、效果面板、引导文案所需的静态目录。
pub fn catalog() -> Value {
    json!({
        "app": { "name": APP_NAME, "version": APP_VERSION, "compat": "回声工坊 .rgl / MediaDef / CharTable" },
        "looks": [
            { "id": "ink", "name": "墨线漫画", "desc": "黑白线稿 + 冷蓝跳色，像印刷在纸上的分镜", "accent": "#7FB3D5" },
            { "id": "noir", "name": "午夜电影", "desc": "青黑冷调、宽银幕黑边、颗粒感", "accent": "#E3B35B" },
            { "id": "dawn", "name": "晨光水彩", "desc": "暖白纸感、柔光、低饱和水彩", "accent": "#C97B4A" },
            { "id": "neon", "name": "霓虹夜雨", "desc": "洋红与青绿的反光、湿地面、扫描线", "accent": "#E2559A" },
            { "id": "paper", "name": "裁纸拼贴", "desc": "撕边纸片、胶带、手写标注", "accent": "#B08968" },
            { "id": "mono", "name": "极简字幕", "desc": "纯净画面 + 大字号字幕，适合信息流", "accent": "#8FD1C4" }
        ],
        "methods": {
            "alpha": ["replace", "cross", "black", "delay"],
            "motion": ["static", "pass", "leap", "circular", "shake"],
            "direction": ["up", "down", "left", "right", "DG45", "DG135"],
            "scale": ["major", "minor", "entire", "200", "400"],
            "cut": ["in", "out", "both"],
            "formula": ["linear", "quadratic", "quadraticR", "sigmoid", "right", "left", "sincurve"]
        },
        "methodPresets": [
            { "id": "cross_static", "name": "淡化", "token": "cross" },
            { "id": "black_pass_up", "name": "黑场推上", "token": "black_pass_up_major" },
            { "id": "cross_leap_down", "name": "跃入", "token": "cross_leap_down_major" },
            { "id": "cross_pass_right", "name": "右侧滑入", "token": "cross_pass_right_minor" },
            { "id": "shake", "name": "震屏", "token": "shake8" },
            { "id": "hard", "name": "硬切", "token": "replace" }
        ],
        "fx": [
            { "kind": "rain", "name": "雨", "category": "天气", "range": [0, 1.6] },
            { "kind": "snow", "name": "雪", "category": "天气", "range": [0, 1.6] },
            { "kind": "fog", "name": "雾", "category": "天气", "range": [0, 1.6] },
            { "kind": "dust", "name": "浮尘", "category": "天气", "range": [0, 1.6] },
            { "kind": "shake", "name": "震屏", "category": "镜头", "range": [0, 24] },
            { "kind": "flash", "name": "闪白", "category": "光效", "range": [0, 1] },
            { "kind": "dim", "name": "压暗", "category": "光效", "range": [0, 0.9] },
            { "kind": "vignette", "name": "暗角", "category": "光效", "range": [0, 1] },
            { "kind": "glitch", "name": "故障", "category": "风格", "range": [0, 1] },
            { "kind": "grade", "name": "调色", "category": "风格", "values": ["cold", "warm", "noir", "bleach", "sepia", "none"] }
        ],
        "presets": [
            { "id": "suspense", "name": "悬疑开场", "desc": "冷调 + 轻雾 + 暗角", "fx": [["grade", 1, "cold"], ["fog", 0.35, null], ["vignette", 0.4, null]], "camera": { "push": 1.06 } },
            { "id": "storm", "name": "暴雨危机", "desc": "大雨 + 震屏 + 冷调", "fx": [["rain", 1.2, null], ["shake", 8, null], ["grade", 1, "cold"]], "camera": { "shake": 4 } },
            { "id": "memory", "name": "回忆闪回", "desc": "泛黄 + 柔光 + 轻微故障", "fx": [["grade", 1, "sepia"], ["flash", 0.25, null], ["glitch", 0.2, null]], "camera": { "push": 1.12 } },
            { "id": "calm", "name": "静场", "desc": "浮尘 + 极轻镜头推近", "fx": [["dust", 0.4, null], ["vignette", 0.3, null]], "camera": { "push": 1.03 } }
        ],
        "capabilities": [
            { "group": "基础", "items": ["背景切换", "立绘入场/退场", "气泡", "富文本", "逐字显示", "音效", "BGM", "等待", "骰子", "血量"] },
            { "group": "比回声工坊多", "items": ["实时镜头推拉", "震屏", "粒子天气（雨/雪/雾/尘）", "调色", "闪白/故障/扫描线", "字幕烧录", "音频淡入淡出", "时间轴自由裁剪", "AI 指令", "MCP 工具"] }
        ],
        "shortcuts": [
            ["Space", "播放 / 暂停"], ["← →", "前后一帧"], ["Shift+← →", "前后一秒"],
            ["Ctrl+Z / Ctrl+Shift+Z", "撤销 / 重做"], ["Ctrl+S", "保存工程"], ["Ctrl+E", "导出"],
            ["Ctrl+K", "命令面板"], ["1 / 2 / 3 / 4", "普通 / 专业 / AVG / 演出台"], ["F", "专注舞台"]
        ]
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_builds_cleanly() {
        let doc = project::sample_doc();
        let b = build(&doc);
        assert!(b.timeline.total_frames > 0);
        assert!(!b.timeline.segments.is_empty());
        assert!(
            b.diagnostics.errors.is_empty() && b.diagnostics.warnings.is_empty(),
            "{:?}",
            b.diagnostics
        );
        assert!(b.timeline.segments.iter().any(|s| s
            .scene
            .props
            .iter()
            .any(|p| p.key == "prop:watch")));
        let practice = build(&project::troubleshooting_doc()).diagnostics;
        for code in ["E_CHAR_404", "W_CHAR_SUBTYPE", "W_MEDIA_404"] {
            assert!(
                practice
                    .errors
                    .iter()
                    .chain(&practice.warnings)
                    .any(|e| e.code == code),
                "{practice:?}"
            );
        }
        let compat = export::export_rgl(&b.project, true);
        let again = syntax::parse_rgl(&compat).unwrap();
        assert!(again.len() >= b.project.script.len());
    }

    #[test]
    fn overrides_remap_by_content() {
        let old = "[A]:一\n[B]:二\n[C]:三";
        let new = "[X]:零\n[A]:一\n[B]:二\n[C]:三";
        let mut ov = Overrides::default();
        ov.lines.insert(
            "2".into(),
            LineOverride {
                duration: Some(42),
                ..Default::default()
            },
        );
        let mapped = project::remap_overrides(old, new, &ov);
        assert_eq!(mapped.lines.get("3").unwrap().duration, Some(42));
    }
}
