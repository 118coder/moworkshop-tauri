//! 内置素材资源管理器：本地目录浏览与图片/音频预览。
//!
//! 只读接口，由同源保护的 `POST /api/fs/list`、`POST /api/fs/preview` 触发。
//! 前端打开素材选择器时直接走这里，无需每次启动 PowerShell / 系统文件框。

use crate::App;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_ENTRIES: usize = 3000;
const MAX_IMAGE_PREVIEW: u64 = 24 * 1024 * 1024;
const MAX_AUDIO_PREVIEW: u64 = 16 * 1024 * 1024;

fn display_path(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s
    }
}

fn home_dir() -> Option<PathBuf> {
    for key in ["USERPROFILE", "HOME"] {
        if let Some(v) = std::env::var_os(key) {
            let p = PathBuf::from(v);
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    std::env::current_dir().ok()
}

fn one_drive_dirs() -> Vec<PathBuf> {
    let mut out = Vec::new();
    for key in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
        if let Some(v) = std::env::var_os(key) {
            let p = PathBuf::from(v);
            if p.is_dir() {
                out.push(p);
            }
        }
    }
    out
}

fn user_known_dir(home: &Path, names: &[&str]) -> Option<PathBuf> {
    for base in std::iter::once(home.to_path_buf()).chain(one_drive_dirs()) {
        for name in names {
            let p = base.join(name);
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    None
}

fn desktop_dir(home: &Path) -> Option<PathBuf> {
    user_known_dir(home, &["Desktop", "桌面"])
}

fn default_dir(kind: &str) -> Option<PathBuf> {
    let home = home_dir()?;
    let desktop = desktop_dir(&home);
    let picked = match kind {
        "image" => user_known_dir(&home, &["Pictures", "图片"]).or(desktop.clone()),
        "audio" => user_known_dir(&home, &["Music", "音乐"]).or(desktop.clone()),
        "font" => user_known_dir(&home, &["Downloads", "下载"])
            .or_else(|| user_known_dir(&home, &["Documents", "文档"]))
            .or(desktop.clone()),
        _ => desktop.clone(),
    };
    picked.or(desktop).or(Some(home))
}

/// 规范化并校验目录；若传入的是文件路径则取其父目录（与原生选择框的 initialDir 行为一致）。
fn clean_dir(raw: &str, kind: &str) -> Result<PathBuf, String> {
    let cleaned = crate::clean_user_path(raw);
    if cleaned.is_empty() {
        let dir = default_dir(kind).ok_or_else(|| "找不到可用目录".to_string())?;
        let canon = fs::canonicalize(&dir).unwrap_or(dir);
        return Ok(PathBuf::from(display_path(&canon)));
    }
    let input = PathBuf::from(&cleaned);
    let abs = if input.is_absolute() {
        input
    } else {
        std::env::current_dir()
            .map_err(|e| format!("无法确定当前目录：{e}"))?
            .join(input)
    };
    let canon = fs::canonicalize(&abs).map_err(|_| format!("找不到文件夹：{cleaned}"))?;
    if canon.is_dir() {
        return Ok(PathBuf::from(display_path(&canon)));
    }
    if canon.is_file() {
        if let Some(parent) = canon.parent() {
            if parent.is_dir() {
                return Ok(PathBuf::from(display_path(parent)));
            }
        }
    }
    Err(format!("不是文件夹：{cleaned}"))
}

fn quick_roots(media_dir: Option<&Path>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let mut push = |id: &str, label: &str, path: PathBuf, icon: &str| {
        if !path.is_dir() {
            return;
        }
        let key = path.to_string_lossy().to_lowercase();
        if seen.iter().any(|x| x == &key) {
            return;
        }
        seen.push(key);
        out.push(json!({
            "id": id,
            "label": label,
            "path": display_path(&path),
            "icon": icon,
        }));
    };
    if let Some(home) = home_dir() {
        push("home", "主目录", home.clone(), "user");
        if let Some(p) = desktop_dir(&home) {
            push("desktop", "桌面", p, "monitor");
        }
        if let Some(p) = user_known_dir(&home, &["Downloads", "下载"]) {
            push("downloads", "下载", p, "download");
        }
        if let Some(p) = user_known_dir(&home, &["Pictures", "图片"]) {
            push("pictures", "图片", p, "image");
        }
        if let Some(p) = user_known_dir(&home, &["Music", "音乐"]) {
            push("music", "音乐", p, "music");
        }
        if let Some(p) = user_known_dir(&home, &["Documents", "文档"]) {
            push("documents", "文档", p, "note");
        }
        if let Some(p) = user_known_dir(&home, &["Videos", "视频"]) {
            push("videos", "视频", p, "film");
        }
    }
    if let Some(m) = media_dir {
        push("media", "素材库", m.to_path_buf(), "folder");
    }
    out
}

#[cfg(windows)]
fn drives() -> Vec<Value> {
    let mut out = Vec::new();
    for c in b'C'..=b'Z' {
        let letter = c as char;
        let path = format!("{letter}:\\");
        if Path::new(&path).is_dir() {
            out.push(json!({
                "id": format!("drive-{letter}"),
                "label": format!("{letter} 盘"),
                "path": path,
                "icon": "monitor",
            }));
        }
    }
    out
}

#[cfg(not(windows))]
fn drives() -> Vec<Value> {
    vec![json!({ "id": "root", "label": "根目录", "path": "/", "icon": "monitor" })]
}

#[cfg(windows)]
fn is_hidden(_path: &Path, _name: &str, meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    let attrs = meta.file_attributes();
    attrs & 0x2 != 0 || attrs & 0x4 != 0
}

#[cfg(not(windows))]
fn is_hidden(_path: &Path, name: &str, _meta: &fs::Metadata) -> bool {
    name.starts_with('.')
}

fn list_inner(args: &Value, media_dir: Option<&Path>) -> Result<Value, String> {
    let kind = args["kind"].as_str().unwrap_or("any");
    let dir = clean_dir(args["dir"].as_str().unwrap_or(""), kind)?;
    let show_hidden = args["showHidden"].as_bool().unwrap_or(false);
    let rd = fs::read_dir(&dir).map_err(|e| format!("无法读取文件夹：{e}"))?;
    let mut entries: Vec<Value> = Vec::new();
    let mut truncated = false;
    for ent in rd.flatten() {
        if entries.len() >= MAX_ENTRIES {
            truncated = true;
            break;
        }
        let name = ent.file_name().to_string_lossy().to_string();
        if name.is_empty() {
            continue;
        }
        let path = ent.path();
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        let is_dir = meta.is_dir();
        if !show_hidden && is_hidden(&path, &name, &meta) {
            continue;
        }
        let ext = if is_dir {
            String::new()
        } else {
            path.extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
        };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        entries.push(json!({
            "name": name,
            "path": display_path(&path),
            "dir": is_dir,
            "ext": ext,
            "size": if is_dir { 0 } else { meta.len() },
            "mtime": mtime,
        }));
    }
    entries.sort_by(|a, b| {
        let ad = a["dir"].as_bool().unwrap_or(false);
        let bd = b["dir"].as_bool().unwrap_or(false);
        bd.cmp(&ad).then_with(|| {
            a["name"]
                .as_str()
                .unwrap_or("")
                .to_lowercase()
                .cmp(&b["name"].as_str().unwrap_or("").to_lowercase())
        })
    });
    let parent = dir.parent().map(display_path);
    Ok(json!({
        "ok": true,
        "dir": display_path(&dir),
        "parent": parent,
        "kind": kind,
        "entries": entries,
        "roots": quick_roots(media_dir),
        "drives": drives(),
        "truncated": truncated,
    }))
}

pub(crate) fn list(args: &Value, app: &App) -> Result<Value, String> {
    let media = crate::video_store::media_dir(app);
    list_inner(args, Some(&media))
}

fn mime_for_ext(ext: &str) -> Option<(&'static str, &'static str)> {
    // (类别, MIME)
    match ext {
        "png" => Some(("image", "image/png")),
        "jpg" | "jpeg" => Some(("image", "image/jpeg")),
        "webp" => Some(("image", "image/webp")),
        "gif" => Some(("image", "image/gif")),
        "bmp" => Some(("image", "image/bmp")),
        "mp3" => Some(("audio", "audio/mpeg")),
        "wav" => Some(("audio", "audio/wav")),
        "flac" => Some(("audio", "audio/flac")),
        "ogg" | "opus" => Some(("audio", "audio/ogg")),
        "m4a" | "m4b" => Some(("audio", "audio/mp4")),
        "aac" => Some(("audio", "audio/aac")),
        "wma" => Some(("audio", "audio/x-ms-wma")),
        "aiff" | "aif" => Some(("audio", "audio/aiff")),
        _ => None,
    }
}

pub(crate) fn preview(args: &Value) -> Result<Value, String> {
    let cleaned = crate::clean_user_path(args["path"].as_str().unwrap_or(""));
    if cleaned.is_empty() {
        return Err("缺少文件路径".into());
    }
    let input = PathBuf::from(&cleaned);
    let abs = if input.is_absolute() {
        input
    } else {
        std::env::current_dir()
            .map_err(|e| format!("无法确定当前目录：{e}"))?
            .join(input)
    };
    let canon = fs::canonicalize(&abs).map_err(|_| format!("找不到文件：{cleaned}"))?;
    if !canon.is_file() {
        return Err("不是文件".into());
    }
    let meta = fs::metadata(&canon).map_err(|e| format!("无法读取文件信息：{e}"))?;
    let ext = canon
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let name = canon
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let Some((kind, mime)) = mime_for_ext(&ext) else {
        return Ok(json!({
            "ok": true,
            "kind": "file",
            "path": display_path(&canon),
            "name": name,
            "ext": ext,
            "size": meta.len(),
            "mime": "",
        }));
    };
    let limit = if kind == "image" {
        MAX_IMAGE_PREVIEW
    } else {
        MAX_AUDIO_PREVIEW
    };
    if meta.len() > limit {
        return Err(format!(
            "{}较大（{:.1} MB），已跳过内置预览",
            if kind == "image" { "图片" } else { "音频" },
            meta.len() as f64 / 1048576.0
        ));
    }
    let bytes = fs::read(&canon).map_err(|e| format!("无法读取文件：{e}"))?;
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let data = STANDARD.encode(&bytes);
    Ok(json!({
        "ok": true,
        "kind": kind,
        "path": display_path(&canon),
        "name": name,
        "ext": ext,
        "size": meta.len(),
        "mime": mime,
        "dataUrl": format!("data:{mime};base64,{data}"),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "mw-explorer-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn list_sorts_dirs_first_and_reports_files() {
        let root = temp("list");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("b.txt"), b"hello").unwrap();
        fs::write(root.join("a.png"), b"\x89PNG\r\n\x1a\nxx").unwrap();
        let got = list_inner(
            &json!({ "dir": root.to_string_lossy(), "kind": "any" }),
            None,
        )
        .unwrap();
        let entries = got["entries"].as_array().unwrap();
        assert_eq!(entries[0]["name"], "sub");
        assert_eq!(entries[0]["dir"], true);
        assert_eq!(entries[1]["name"], "a.png");
        assert_eq!(entries[1]["ext"], "png");
        assert_eq!(entries[1]["size"], 10);
        assert_eq!(entries[2]["name"], "b.txt");
        assert_eq!(got["kind"], "any");
        assert!(got["roots"].is_array() && got["drives"].is_array());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn list_accepts_file_path_as_initial_dir_parent() {
        let root = temp("file-dir");
        let file = root.join("song.wav");
        fs::write(&file, b"RIFFxxxxWAVE").unwrap();
        let got = list_inner(
            &json!({ "dir": file.to_string_lossy(), "kind": "audio" }),
            None,
        )
        .unwrap();
        let expect = display_path(&fs::canonicalize(&root).unwrap());
        assert_eq!(got["dir"], expect);
        assert_eq!(got["entries"].as_array().unwrap().len(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn list_rejects_missing_dir() {
        let missing = std::env::temp_dir().join("mw-explorer-does-not-exist-xyz");
        let err = list_inner(&json!({ "dir": missing.to_string_lossy() }), None).unwrap_err();
        assert!(err.contains("找不到文件夹"), "{err}");
    }

    #[test]
    fn preview_returns_data_url_for_image_and_audio() {
        let root = temp("preview");
        let png = root.join("pic.png");
        fs::write(&png, b"\x89PNG\r\n\x1a\nDATA").unwrap();
        let v = preview(&json!({ "path": png.to_string_lossy() })).unwrap();
        assert_eq!(v["kind"], "image");
        assert_eq!(v["mime"], "image/png");
        assert!(v["dataUrl"].as_str().unwrap().starts_with("data:image/png;base64,"));
        let wav = root.join("tone.wav");
        fs::write(&wav, b"RIFF\x00\x00\x00\x00WAVEfmt ").unwrap();
        let a = preview(&json!({ "path": wav.to_string_lossy() })).unwrap();
        assert_eq!(a["kind"], "audio");
        assert!(a["dataUrl"].as_str().unwrap().starts_with("data:audio/wav;base64,"));
        let txt = root.join("readme.txt");
        fs::write(&txt, b"text").unwrap();
        let t = preview(&json!({ "path": txt.to_string_lossy() })).unwrap();
        assert_eq!(t["kind"], "file");
        assert!(t.get("dataUrl").is_none());
        let _ = fs::remove_dir_all(&root);
    }
}
