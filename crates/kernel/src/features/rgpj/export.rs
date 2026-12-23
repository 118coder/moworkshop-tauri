//! 把工程写回 `.rgpj`：输出原版 JSON 结构，保留其它剧集与未知字段。
use super::config_struct;
use super::episodes::serialize_rgpj_value;
use super::merge_episode_settings;
use super::structs::{chars_struct, log_struct_with_overrides, media_struct};
use crate::model::ProjectDoc;
use serde_json::{Map, Value};

/// 把当前工程合并进原 `.rgpj`（`base`）并输出。
///
/// 只替换 `config / mediadef / chartab / logfile[episode]`，其它集与未知顶层字段原样保留，
/// 因此「只改本集」不会误删别的剧本。`base` 传 `None` 表示新建工程。
pub fn export_rgpj(
    doc: &ProjectDoc,
    base: Option<&Value>,
    episode: &str,
) -> Result<String, String> {
    let mut root: Map<String, Value> = match base {
        Some(Value::Object(m)) => m.clone(),
        _ => Map::new(),
    };
    root.insert("config".into(), config_struct(doc));
    root.insert("mediadef".into(), media_struct(&doc.media)?);
    root.insert("chartab".into(), chars_struct(&doc.chars)?);
    let mut log = match root.get("logfile") {
        Some(Value::Object(m)) => m.clone(),
        _ => Map::new(),
    };
    log.insert(
        episode.to_string(),
        log_struct_with_overrides(&doc.rgl, Some(&doc.overrides))?,
    );
    root.insert("logfile".into(), Value::Object(log));
    if !doc.overrides.line_conflicts.is_empty()
        || root
            .get("_moworkshop")
            .and_then(|v| v.get("conflictsByEpisode"))
            .is_some()
    {
        let workshop = root
            .entry("_moworkshop")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("工程扩展无法解析，已停止保存")?;
        let episodes = workshop
            .entry("conflictsByEpisode")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("分集暂存格式不正确，已停止保存")?;
        if doc.overrides.line_conflicts.is_empty() {
            episodes.remove(episode);
        } else {
            episodes.insert(
                episode.into(),
                serde_json::to_value(&doc.overrides.line_conflicts).map_err(|e| e.to_string())?,
            );
        }
        if episodes.is_empty() {
            workshop.remove("conflictsByEpisode");
        }
        if workshop.is_empty() {
            root.remove("_moworkshop");
        }
    }

    merge_episode_settings(&mut root, doc, episode)?;

    // 原版 dump_json 用 indent=4；这里也按 4 空格输出，便于和原版文件对 diff
    serialize_rgpj_value(&Value::Object(root))
}
