//! `.rgpj` 剧集维护：读取、顺序调整、删除与备份。
use serde::Serialize;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

/// 读取 `.rgpj` 文本为 JSON 值（供服务端合并用）。
pub fn parse_rgpj_value(text: &str) -> Result<Value, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    serde_json::from_str(text).map_err(|e| format!("不是合法的 .rgpj JSON：{}", e))
}

/// 剧集顺序：优先 `_moworkshop.episodeOrder`，其余按名字排序补在后面。
pub(super) fn ordered_episodes(root: &Value, log_map: &Map<String, Value>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(list) = root
        .pointer("/_moworkshop/episodeOrder")
        .and_then(Value::as_array)
    {
        for item in list {
            if let Some(name) = item.as_str() {
                if log_map.contains_key(name) && !out.iter().any(|x| x == name) {
                    out.push(name.to_string());
                }
            }
        }
    }
    let mut rest: Vec<String> = log_map
        .keys()
        .filter(|name| !out.iter().any(|x| x == *name))
        .cloned()
        .collect();
    rest.sort();
    out.extend(rest);
    out
}

pub(super) fn serialize_rgpj_value(value: &Value) -> Result<String, String> {
    let mut buf = Vec::new();
    let fmt = serde_json::ser::PrettyFormatter::with_indent(b"    ");
    let mut ser = serde_json::Serializer::with_formatter(&mut buf, fmt);
    value
        .serialize(&mut ser)
        .map_err(|e| e.to_string())?;
    String::from_utf8(buf).map_err(|e| e.to_string())
}

/// 调整 `.rgpj` 的剧集显示顺序，写入 `_moworkshop.episodeOrder`（不改动任何剧本内容）。
pub(super) fn reorder_episodes(
    text: &str,
    order: &[String],
) -> Result<(String, Vec<String>), String> {
    let mut root = parse_rgpj_value(text)?;
    let log_map = root
        .get("logfile")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| "这个 .rgpj 里没有 logfile（剧本）".to_string())?;
    if log_map.is_empty() {
        return Err("工程里没有可用的剧本".into());
    }
    let mut final_order: Vec<String> = Vec::new();
    for name in order {
        if log_map.contains_key(name) && !final_order.iter().any(|x| x == name) {
            final_order.push(name.clone());
        }
    }
    let mut rest: Vec<String> = log_map
        .keys()
        .filter(|name| !final_order.iter().any(|x| x == *name))
        .cloned()
        .collect();
    rest.sort();
    final_order.extend(rest);
    let obj = root
        .as_object_mut()
        .ok_or_else(|| "工程扩展无法解析，已停止保存".to_string())?;
    let workshop = obj
        .entry("_moworkshop")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or_else(|| "工程扩展无法解析，已停止保存".to_string())?;
    workshop.insert(
        "episodeOrder".into(),
        serde_json::json!(final_order.clone()),
    );
    Ok((serialize_rgpj_value(&root)?, final_order))
}

/// 从 `.rgpj` 删除一集（连同该集的摸工坊扩展记录），至少保留一集。
pub(super) fn delete_episode(
    text: &str,
    episode: &str,
) -> Result<(String, Vec<String>, bool), String> {
    let mut root = parse_rgpj_value(text)?;
    let log_map = root
        .get("logfile")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| "这个 .rgpj 里没有 logfile（剧本）".to_string())?;
    if !log_map.contains_key(episode) {
        let current = ordered_episodes(&root, &log_map);
        return Ok((text.to_string(), current, false));
    }
    if log_map.len() <= 1 {
        return Err("至少保留一个剧本".into());
    }
    let remaining = ordered_episodes(&root, &log_map)
        .into_iter()
        .filter(|name| name != episode)
        .collect::<Vec<_>>();
    if let Some(log) = root.get_mut("logfile").and_then(Value::as_object_mut) {
        log.remove(episode);
    }
    let mut clear_extension = false;
    if let Some(workshop) = root.get_mut("_moworkshop").and_then(Value::as_object_mut) {
        for key in ["conflictsByEpisode", "settingsByEpisode"] {
            if let Some(map) = workshop.get_mut(key).and_then(Value::as_object_mut) {
                map.remove(episode);
            }
        }
        let empty_conflicts = workshop
            .get("conflictsByEpisode")
            .and_then(Value::as_object)
            .is_some_and(|m| m.is_empty());
        if empty_conflicts {
            workshop.remove("conflictsByEpisode");
        }
        let empty_settings = workshop
            .get("settingsByEpisode")
            .and_then(Value::as_object)
            .is_some_and(|m| m.is_empty());
        if empty_settings {
            workshop.remove("settingsByEpisode");
        }
        if workshop.contains_key("episodeOrder") {
            workshop.insert(
                "episodeOrder".into(),
                serde_json::json!(remaining.clone()),
            );
        }
        clear_extension = workshop.is_empty();
    }
    if clear_extension {
        if let Some(obj) = root.as_object_mut() {
            obj.remove("_moworkshop");
        }
    }
    Ok((serialize_rgpj_value(&root)?, remaining, true))
}

/// 原版 `backup_file`：`<media_dir>/backup/<Name>.<时间戳>.rgpj`，最多保留 10 份。
pub fn backup_rgpj(src: &Path, name: &str, stamp: &str) -> std::io::Result<PathBuf> {
    let dir = src
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("backup");
    std::fs::create_dir_all(&dir)?;
    let safe = name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let dst = dir.join(format!("{}.{}.rgpj", safe, stamp));
    std::fs::copy(src, &dst)?;
    // 超出 10 份时删最旧的（按文件名升序，时间戳可排序）
    let mut list: Vec<PathBuf> = std::fs::read_dir(&dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.extension().map(|x| x == "rgpj").unwrap_or(false)
                && p.file_name()
                    .map(|f| f.to_string_lossy().starts_with(&format!("{}.", safe)))
                    .unwrap_or(false)
        })
        .collect();
    list.sort();
    while list.len() > 10 {
        let old = list.remove(0);
        let _ = std::fs::remove_file(old);
    }
    Ok(dst)
}
