//! 本地素材库。剧本只保存相对素材键，视频从请求流直接写入磁盘。
use super::{is_video_file, reply_json, url_decode, App};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Read, Write},
    net::TcpStream,
    path::{Component, Path, PathBuf},
};

fn dir(app: &App, texture: bool) -> PathBuf {
    app.projects
        .join(".moworkshop")
        .join(if texture { "textures" } else { "videos" })
}

pub(super) fn resolve(app: &App, name: &str) -> Option<PathBuf> {
    resolve_file(app, name, false)
}
pub(super) fn resolve_file(app: &App, name: &str, texture: bool) -> Option<PathBuf> {
    if name.contains(['/', '\\', ':'])
        || !(if texture {
            name.ends_with(".png")
        } else {
            is_video_file(Path::new(name))
        })
    {
        return None;
    }
    let root = fs::canonicalize(dir(app, texture)).ok()?;
    let file = fs::canonicalize(root.join(name)).ok()?;
    (file.parent() == Some(root.as_path()) && file.is_file()).then_some(file)
}

pub(super) fn list(app: &App, limit: usize) -> Vec<Value> {
    let Ok(files) = fs::read_dir(dir(app, false)) else {
        return vec![];
    };
    files.flatten().filter_map(|f| {
        let name = f.file_name().into_string().ok()?;
        let path = resolve(app, &name)?;
        Some(json!({"path":format!("@video/{name}"), "name":name, "mb": (path.metadata().ok()?.len() as f64 / 104857.6).round()/10.0}))
    }).take(limit).collect()
}

pub(super) fn media_dir(app: &App) -> PathBuf {
    app.projects.join(".moworkshop").join("media")
}
pub(super) fn is_import(p: &Path) -> bool {
    matches!(
        p.extension()
            .and_then(|x| x.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "mp3"
            | "ogg"
            | "wav"
            | "flac"
            | "m4a"
            | "m4b"
            | "aac"
            | "opus"
            | "wma"
            | "aiff"
            | "aif"
            | "otf"
            | "ttf"
    )
}
fn media_signature(ext: &str, sig: &[u8; 12]) -> bool {
    match ext {
        "png" => sig.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => sig.starts_with(&[255, 216, 255]),
        "webp" => sig.starts_with(b"RIFF") && &sig[8..] == b"WEBP",
        "gif" => sig.starts_with(b"GIF87a") || sig.starts_with(b"GIF89a"),
        "wav" => sig.starts_with(b"RIFF") && &sig[8..] == b"WAVE",
        "ogg" | "opus" => sig.starts_with(b"OggS"),
        "flac" => sig.starts_with(b"fLaC"),
        "mp3" => sig.starts_with(b"ID3") || (sig[0] == 255 && sig[1] & 224 == 224),
        "aac" => sig.starts_with(b"ID3") || (sig[0] == 255 && sig[1] & 0xF6 == 0xF0) || &sig[4..8] == b"ftyp",
        "m4a" | "m4b" => &sig[4..8] == b"ftyp",
        "wma" => sig.starts_with(&[0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11, 0xA6, 0xD9, 0x00, 0xAA]),
        "aiff" | "aif" => sig.starts_with(b"FORM") && (&sig[8..12] == b"AIFF" || &sig[8..12] == b"AIFC"),
        "otf" | "ttf" => sig.starts_with(b"OTTO") || sig.starts_with(&[0, 1, 0, 0]),
        _ => false,
    }
}

pub(super) fn upload(
    app: &App,
    stream: &mut TcpStream,
    head: &str,
    url: &str,
    len: usize,
    first: &[u8],
) -> io::Result<()> {
    let header = |key: &str| {
        head.lines()
            .filter_map(|l| l.split_once(':'))
            .find(|(k, _)| k.eq_ignore_ascii_case(key))
            .map(|(_, v)| v.trim())
    };
    let origin = format!("http://127.0.0.1:{}", stream.local_addr()?.port());
    let local = origin.replace("127.0.0.1", "localhost");
    let same_origin = header("Origin").is_some_and(|v| v == origin || v == local);
    let fail = |s: &mut TcpStream, status, msg: &str| {
        reply_json(s, status, json!({"ok":false,"error":{"message":msg}}))
    };
    if !same_origin || header("X-MW-Video") != Some("1") {
        return fail(stream, 403, "请在摸工坊窗口内添加素材");
    }
    let media = url.starts_with("/api/media/upload?");
    let texture = url.starts_with("/api/perf/upload-texture?");
    let raw = url_decode(url.split_once("?name=").map(|(_, v)| v).unwrap_or(""));
    let path = Path::new(&raw);
    if media {
        if !is_import(path) || !(12..=268435456).contains(&len) {
            return fail(stream, 400, "请选择 256 MB 以内的图片、音频或字体");
        }
    } else if texture {
        if !raw.to_ascii_lowercase().ends_with(".png") || !(33..=4194304).contains(&len) {
            return fail(stream, 400, "需要 4 MB 以内的 PNG 贴图");
        }
    } else if !is_video_file(path) || len < 12 || len as u64 > 8_589_934_592 {
        return fail(stream, 400, "需要 8 GB 以内的视频文件");
    }
    let stem: String = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .chars()
        .filter(|c| c.is_alphanumeric() || "-_".contains(*c))
        .take(48)
        .collect();
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let name = format!("{stem}-{stamp:x}.{ext}");
    let root = if media {
        media_dir(app)
    } else {
        dir(app, texture)
    };
    let output = if media {
        let file = std::path::absolute(root.join(&name))?;
        let Some(file) = file.to_str() else {
            return fail(stream, 400, "素材目录需要 UTF-8 路径");
        };
        if file.contains(['\'', '\n', '\r', '{', '}', ';']) {
            return fail(stream, 400, "目录含有剧本保留字符");
        }
        file.replace('\\', "/")
    } else {
        format!("@{}/{name}", if texture { "texture" } else { "video" })
    };
    let temp = root.join(format!("{name}.part"));
    let result = (|| -> io::Result<()> {
        let mut input = first.chain(&mut *stream).take(len as u64);
        let mut sig = [0; 12];
        input.read_exact(&mut sig)?;
        let valid = if media {
            media_signature(&ext, &sig)
        } else {
            match ext.as_str() {
                "png" => texture && sig.starts_with(b"\x89PNG\r\n\x1a\n"),
                "webm" | "mkv" => sig.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]),
                _ => matches!(&sig[4..8], b"ftyp" | b"moov" | b"mdat" | b"wide"),
            }
        };
        if !valid {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "素材文件头与格式不符",
            ));
        }
        fs::create_dir_all(&root)?;
        let mut file = fs::File::create_new(&temp)?;
        file.write_all(&sig)?;
        io::copy(&mut input, &mut file)?;
        if input.limit() != 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        file.flush()?;
        drop(file);
        fs::rename(&temp, root.join(&name))
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&temp);
        return fail(stream, 400, &format!("素材导入失败：{e}"));
    }
    reply_json(stream, 200, json!({"ok":true,"path":output}))
}


// ============================================================================
// 视频资产设置：改名与「超级键」持久化（存到 projects/.moworkshop/video_meta.json）
// ============================================================================

fn meta_file(app: &App) -> PathBuf {
    app.projects.join(".moworkshop").join("video_meta.json")
}

pub(super) fn read_meta(app: &App) -> BTreeMap<String, Value> {
    fs::read_to_string(meta_file(app))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .map(|m| m.into_iter().collect())
        .unwrap_or_default()
}

fn write_meta(app: &App, meta: &BTreeMap<String, Value>) -> io::Result<()> {
    let root = app.projects.join(".moworkshop");
    fs::create_dir_all(&root)?;
    let obj: serde_json::Map<String, Value> =
        meta.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    let tmp = root.join("video_meta.json.part");
    fs::write(&tmp, serde_json::to_vec_pretty(&Value::Object(obj))?)?;
    fs::rename(&tmp, meta_file(app))
}

/// 给 /api/perf/videos 的列表补上每个视频保存的超级键参数。
pub(super) fn merge_meta(app: &App, list: &mut [Value]) {
    let meta = read_meta(app);
    if meta.is_empty() {
        return;
    }
    for item in list.iter_mut() {
        let Some(path) = item.get("path").and_then(Value::as_str) else {
            continue;
        };
        let Some(sk) = meta.get(path) else {
            continue;
        };
        item["superkey"] = sk.clone();
        item["mute"] = serde_json::json!(sk.get("mute").and_then(Value::as_bool).unwrap_or(false));
        item["loop"] = serde_json::json!(sk.get("loop").and_then(Value::as_str).unwrap_or("none"));
    }
}

fn root_video(app: &App, path: &str) -> Result<(PathBuf, PathBuf), String> {
    let rel = path
        .strip_prefix("@/")
        .ok_or_else(|| "只支持工程内视频（@video/ 或 @/ 开头）".to_string())?;
    if rel.is_empty()
        || Path::new(rel)
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
    {
        return Err("视频路径不合法".into());
    }
    let root = app
        .current_root
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .ok_or_else(|| "当前没有打开工程目录".to_string())?;
    let root = fs::canonicalize(root).map_err(|_| "工程目录不可用".to_string())?;
    let file = fs::canonicalize(root.join(rel)).map_err(|_| "找不到这个视频".to_string())?;
    if !file.starts_with(&root) || !file.is_file() || !is_video_file(&file) {
        return Err("找不到这个视频".into());
    }
    Ok((root, file))
}

fn video_file(app: &App, path: &str) -> Option<PathBuf> {
    if let Some(name) = path.strip_prefix("@video/") {
        resolve(app, name)
    } else if path.starts_with("@/") {
        root_video(app, path).ok().map(|(_, f)| f)
    } else {
        None
    }
}

fn clean_video_name(raw: &str) -> String {
    let mut out: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    while out.ends_with([' ', '.']) {
        out.pop();
    }
    out
}

pub(super) fn rename(app: &App, old_path: &str, new_name: &str) -> Result<Value, String> {
    let cleaned = clean_video_name(new_name);
    if cleaned.is_empty() {
        return Err("视频名称不能为空".into());
    }
    let (old_file, root) = if let Some(name) = old_path.strip_prefix("@video/") {
        let file = resolve(app, name).ok_or_else(|| "找不到要改名的视频".to_string())?;
        (file, None)
    } else {
        let (root, file) = root_video(app, old_path)?;
        (file, Some(root))
    };
    let old_name = old_file
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("video.mp4")
        .to_string();
    let old_ext = Path::new(&old_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp4")
        .to_ascii_lowercase();
    let typed_path = Path::new(&cleaned);
    let typed_ext = typed_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let final_name = if matches!(typed_ext.as_str(), "mp4" | "m4v" | "webm" | "mov" | "mkv") {
        cleaned
    } else if typed_ext.is_empty() {
        format!("{cleaned}.{old_ext}")
    } else {
        return Err("只能改成视频文件名（mp4 / m4v / webm / mov / mkv）".into());
    };
    if final_name.eq_ignore_ascii_case(&old_name) {
        return Ok(serde_json::json!({
            "ok": true, "unchanged": true, "path": old_path, "name": old_name
        }));
    }
    let new_file = old_file.with_file_name(&final_name);
    if new_file.exists() {
        return Err(format!("已经有同名视频：{final_name}"));
    }
    fs::rename(&old_file, &new_file).map_err(|e| format!("重命名视频失败：{e}"))?;
    let new_path = if let Some(root) = root {
        let rel = new_file
            .strip_prefix(&root)
            .map_err(|_| "重命名后路径异常".to_string())?;
        format!("@/{}", rel.to_string_lossy().replace('\\', "/"))
    } else {
        format!("@video/{final_name}")
    };
    let mut meta = read_meta(app);
    if let Some(v) = meta.remove(old_path) {
        meta.insert(new_path.clone(), v);
        let _ = write_meta(app, &meta);
    }
    Ok(serde_json::json!({
        "ok": true, "unchanged": false, "path": new_path, "name": final_name, "oldPath": old_path
    }))
}

/// 删除素材库里的视频（@video/ 导入库，或工程目录内 @/ 视频），并清掉它的超级键记录。
pub(super) fn delete(app: &App, raw_path: &str) -> Result<Value, String> {
    let path = raw_path.trim();
    let file = if let Some(name) = path.strip_prefix("@video/") {
        resolve(app, name).ok_or_else(|| "找不到要删除的视频".to_string())?
    } else if path.starts_with("@/") {
        root_video(app, path)?.1
    } else {
        return Err("只支持删除工程内视频（@video/ 或 @/ 开头）".into());
    };
    fs::remove_file(&file).map_err(|e| format!("删除视频失败：{e}"))?;
    let mut meta = read_meta(app);
    if meta.remove(path).is_some() {
        let _ = write_meta(app, &meta);
    }
    Ok(json!({ "ok": true, "path": path }))
}

fn normalize_hex(raw: &str) -> String {
    let s = raw.trim().to_ascii_lowercase();
    let hex = s.strip_prefix('#').unwrap_or("");
    if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return format!("#{hex}");
    }
    if hex.len() == 3 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        let expanded: String = hex.chars().flat_map(|c| [c, c]).collect();
        return format!("#{expanded}");
    }
    "#00b140".into()
}

pub(super) fn set_key(app: &App, req: &Value) -> Result<Value, String> {
    let path = req.get("path").and_then(Value::as_str).unwrap_or("").trim();
    if video_file(app, path).is_none() {
        return Err("找不到这个视频".into());
    }
    let sk = req.get("superkey").unwrap_or(req);
    let mut meta = read_meta(app);
    let existing = meta.get(path).cloned().unwrap_or(Value::Null);
    let existing = existing.as_object();
    let field = |name: &str| sk.get(name).or_else(|| req.get(name)).or_else(|| existing.and_then(|m| m.get(name)));
    let key = match field("key")
        .and_then(Value::as_str)
        .unwrap_or("none")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "green" => "green",
        "blue" => "blue",
        "custom" => "custom",
        _ => "none",
    };
    let keycolor = normalize_hex(field("keycolor").and_then(Value::as_str).unwrap_or("#00b140"));
    let int_of = |name: &str, default: i64| -> i64 {
        let v = field(name);
        let parsed = v
            .and_then(|x| x.as_i64().or_else(|| x.as_str().and_then(|s| s.trim().parse::<i64>().ok())))
            .unwrap_or(default);
        parsed.clamp(0, 100)
    };
    let signed_of = |name: &str, default: i64| -> i64 {
        let v = field(name);
        let parsed = v
            .and_then(|x| x.as_i64().or_else(|| x.as_str().and_then(|s| s.trim().parse::<i64>().ok())))
            .unwrap_or(default);
        parsed.clamp(-100, 100)
    };
    let mute = field("mute")
        .and_then(|v| v.as_bool().or_else(|| v.as_str().map(|s| s == "1" || s == "true")))
        .unwrap_or(false);
    let loop_mode = match field("loop").and_then(Value::as_str).unwrap_or("none").trim() {
        "loop" | "1" => "loop",
        "pingpong" | "2" => "pingpong",
        _ => "none",
    };
    let value = serde_json::json!({
        "key": key,
        "keycolor": keycolor,
        "tolerance": int_of("tolerance", 35),
        "softness": int_of("softness", 12),
        "spill": int_of("spill", 40),
        "edge": signed_of("edge", 0),
        "feather": int_of("feather", 0),
        "mute": mute,
        "loop": loop_mode,
    });
    meta.insert(path.to_string(), value.clone());
    write_meta(app, &meta).map_err(|e| format!("保存视频设置失败：{e}"))?;
    Ok(serde_json::json!({"ok": true, "path": path, "superkey": value}))
}
