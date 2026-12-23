//! 回声工坊 `.rgpj` 工程导入/导出。
//! `.rgpj` 是一个 JSON：config / mediadef / chartab / logfile（多集）。
//! 我们把它还原成摸工坊的三件套（.rgl + MediaDef + CharTable）与立绘映射；
//! 原始文件不被修改，图片/语音仍按原绝对路径由本地素材通道提供。
//!
//! 实现按职责拆到 `features/rgpj/`：值格式化、剧本行渲染、导入、结构转换、写回导出、
//! 剧集维护、路径辅助与单元测试。单元测试见 `features/rgpj/tests.rs`：
//! `native_position_refs_remain_executable`、`line_identity_and_fade_survive_rgpj_roundtrip`、
//! `timeline_markers_survive_rgpj_roundtrip`、`episode_order_extension_and_delete_roundtrip`
//! 等，覆盖原生位置/计时/立绘、行身份与淡入、时间轴标记、扩展行、Pos 往返、剧集排序/删除
//! 与多集合并。
use crate::model::{normalize_zorder, GlobalOverride, ProjectDoc, ProjectMeta, TimelineMarker};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

// RGPJ 能力子模块：保持 `rgpj.rs` 作为公共入口，所有原 `crate::rgpj::*` 公共路径继续可用。
#[path = "features/rgpj/values.rs"]
mod values;
#[path = "features/rgpj/line.rs"]
mod line;
#[path = "features/rgpj/import.rs"]
mod import;
#[path = "features/rgpj/structs.rs"]
mod structs;
#[path = "features/rgpj/export.rs"]
mod export;
#[path = "features/rgpj/episodes.rs"]
mod episodes;
#[path = "features/rgpj/paths.rs"]
mod paths;
#[cfg(test)]
#[path = "features/rgpj/tests.rs"]
mod export_tests;

pub use episodes::{backup_rgpj, parse_rgpj_value};
pub use export::export_rgpj;
pub use import::{import_rgpj, RgpjProject};
pub use paths::{asset_roots, empty_object, resolve_path};
pub use structs::{chars_struct, log_struct, media_struct};

/// 工程配置 → 原版 `Config.get_struct()`（只有这 6 项，缺一项原版会抛 ArgumentError）。
pub fn config_struct(doc: &ProjectDoc) -> Value {
    serde_json::json!({
        "Name": doc.meta.name,
        "Cover": doc.meta.cover,
        "Width": doc.config.width,
        "Height": doc.config.height,
        "frame_rate": doc.config.frame_rate,
        "Zorder": normalize_zorder(&doc.config.zorder),
    })
}

/// 调整 `.rgpj` 的剧集显示顺序，写入 `_moworkshop.episodeOrder`（不改动任何剧本内容）。
pub fn reorder_episodes(
    text: &str,
    order: &[String],
) -> Result<(String, Vec<String>), String> {
    episodes::reorder_episodes(text, order)
}

/// 从 `.rgpj` 删除一集（连同该集的摸工坊扩展记录），至少保留一集。
pub fn delete_episode(
    text: &str,
    episode: &str,
) -> Result<(String, Vec<String>, bool), String> {
    episodes::delete_episode(text, episode)
}

fn apply_episode_settings(
    root: &Value,
    episode: &str,
    meta: &mut ProjectMeta,
    global: &mut GlobalOverride,
    markers: &mut Vec<TimelineMarker>,
    portraits: &mut BTreeMap<String, BTreeMap<String, String>>,
) -> Result<(), String> {
    if let Some(settings) = root.pointer("/_moworkshop/settingsByEpisode") {
        let entries = settings
            .as_object()
            .ok_or("分集演出设置损坏，请保留原工程")?;
        if let Some(entry) = entries.get(episode) {
            let damaged = format!("剧集「{episode}」的演出设置版本不支持或数据损坏，请保留原工程");
            if entry["version"] != 1 || !entry["global"].is_object() {
                return Err(damaged);
            }
            if let Some(description) = entry.get("workspaceDescription").and_then(Value::as_str) {
                meta.describe = description.to_owned();
            }
            *global =
                serde_json::from_value(entry["global"].clone()).map_err(|_| damaged.clone())?;
            if let Some(v) = entry.get("markers") {
                *markers =
                    serde_json::from_value(v.clone()).map_err(|_| damaged.clone())?;
            }
            if let Some(v) = entry.get("portraits") {
                let saved: BTreeMap<String, BTreeMap<String, String>> =
                    serde_json::from_value(v.clone()).map_err(|_| damaged.clone())?;
                for (name, variants) in saved {
                    for (key, src) in variants {
                        portraits.entry(name.clone()).or_default().insert(key, src);
                    }
                }
            }
            if let Some(look) = entry["look"].as_str() {
                meta.look = look.to_owned();
            }
            if let Some(author) = entry["author"].as_str() {
                meta.author = author.to_owned();
            }
        }
    }
    Ok(())
}

fn merge_episode_settings(
    root: &mut Map<String, Value>,
    doc: &ProjectDoc,
    episode: &str,
) -> Result<(), String> {
    // 只给原生计时或显式改过设置的集写入扩展。普通回声工程继续从媒体表解析路径。
    let echo = doc
        .overrides
        .global
        .echo_timing
        .unwrap_or(doc.meta.author == "回声工坊工程");
    let has_workspace = doc.meta.describe.contains("\n[mw-edit-workspace-v1]\n");
    if !echo
        || has_workspace
        || doc.overrides.global != GlobalOverride::default()
        || doc.meta.look != "ink"
        || !doc.overrides.markers.is_empty()
        || root
            .get("_moworkshop")
            .and_then(|v| v.get("settingsByEpisode"))
            .and_then(|v| v.get(episode))
            .is_some()
    {
        let workshop = root
            .entry("_moworkshop")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("工程扩展无法解析，已停止保存")?;
        let episodes = workshop
            .entry("settingsByEpisode")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("分集设置错误，已停止保存")?;
        let settings = episodes
            .entry(episode)
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("本集设置损坏，已停止保存")?;
        if settings.get("version").is_some_and(|v| v != 1) {
            return Err("本集演出设置版本不受支持，已停止保存".into());
        }
        let mut global = doc.overrides.global.clone();
        global.echo_timing = Some(echo);
        settings.insert("version".into(), 1.into());
        settings.insert("global".into(), serde_json::json!(global));
        settings.insert("look".into(), doc.meta.look.clone().into());
        settings.insert("author".into(), doc.meta.author.clone().into());
        if has_workspace {
            settings.insert("workspaceDescription".into(), doc.meta.describe.clone().into());
        } else {
            settings.remove("workspaceDescription");
        }
        if doc.overrides.markers.is_empty() {
            settings.remove("markers");
        } else {
            settings.insert(
                "markers".into(),
                serde_json::to_value(&doc.overrides.markers).map_err(|e| e.to_string())?,
            );
        }
        if !echo {
            settings.insert("portraits".into(), serde_json::json!(doc.portraits));
        }
    }
    Ok(())
}

