//! 工程目录可用视频列表与离线出片产物识别。
use super::{video_store, App};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};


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

/// 工程目录里能直接用的视频文件（往下一两层找），给演出台和专业模式的「选视频」列出来。
/// 只认最近打开的工程目录；没有就返回空，让用户自己填路径。
/// 导出的 `成片/` 目录与自动生成的成片/黑白蒙版文件不列入，只保留用户自己录入/导入的视频。
pub(crate) fn list_videos(app: &App, limit: usize) -> Vec<Value> {
    let mut out = video_store::list(app, limit);
    video_store::merge_meta(app, &mut out);
    if out.len() >= limit {
        return out;
    }
    let root = match app.current_root.lock().ok().and_then(|g| g.clone()) {
        Some(r) => r,
        None => return out,
    };
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.clone(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            if p.is_dir() {
                if name == "成片" {
                    continue;
                }
                if depth < 2 {
                    stack.push((p, depth + 1));
                }
            } else if is_video_file(&p) && !is_exported_video_name(&name) {
                let rel = p
                    .strip_prefix(&root)
                    .map(|r| r.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_else(|_| name.clone());
                let mb = entry
                    .metadata()
                    .map(|m| m.len() as f64 / 1048576.0)
                    .unwrap_or(0.0);
                out.push(json!({ "path": format!("@/{}", rel), "name": name, "mb": (mb * 10.0).round() / 10.0 }));
                if out.len() >= limit {
                    return out;
                }
            }
        }
    }
    out.sort_by(|a, b| {
        a.get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .cmp(b.get("name").and_then(|v| v.as_str()).unwrap_or(""))
    });
    video_store::merge_meta(app, &mut out);
    out
}
