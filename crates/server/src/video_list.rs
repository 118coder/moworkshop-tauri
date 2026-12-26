//! 工程目录可用视频列表与离线出片产物识别。
use super::{video_store, App};
use serde_json::Value;
use std::path::Path;


pub(crate) fn is_video_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "mp4" | "m4v" | "webm" | "mov" | "mkv"
    )
}

#[cfg(test)]
fn has_export_stamp(stem: &str) -> bool {
    let b = stem.as_bytes();
    let mut i = 0usize;
    while i + 16 <= b.len() {
        if b[i] == b'-'
            && b[i + 9] == b'-'
            && b[i + 1..i + 9].iter().all(|c| c.is_ascii_digit())
            && b[i + 10..i + 16].iter().all(|c| c.is_ascii_digit())
        {
            return true;
        }
        i += 1;
    }
    false
}

/// 离线出片生成的成片/黑白蒙版/Alpha/字幕，属于导出产物，不算用户素材，媒体视频页不再列出。
/// 兼容旧命名 `成片-<12位任务号>.mp4` / `黑白蒙版-<12位任务号>.mp4`，以及新命名
/// `项目名-剧本名-YYYYMMDD-HHMMSS(.alpha|-黑白蒙版)?.mp4`。
#[cfg(test)]
pub(crate) fn is_exported_video_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    let Some(stem) = lower.strip_suffix(".mp4") else {
        return false;
    };
    let stem = stem.strip_suffix(".alpha").unwrap_or(stem);
    let old = ["成片-", "黑白蒙版-"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|id| {
            id.len() == 12 && id.bytes().all(|b| b.is_ascii_hexdigit())
        })
    });
    old || has_export_stamp(stem)
}

/// 返回用户主动导入到 `.moworkshop/videos/` 的视频素材列表（`@video/...`）。
/// 不再自动递归扫描工程根目录，避免把导出的成片、黑白蒙版或目录里的大量无关视频挤爆素材库。
pub(crate) fn list_videos(app: &App, limit: usize) -> Vec<Value> {
    let mut out = video_store::list(app, limit);
    video_store::merge_meta(app, &mut out);
    out.sort_by(|a, b| {
        a.get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .cmp(b.get("name").and_then(|v| v.as_str()).unwrap_or(""))
    });
    out
}
