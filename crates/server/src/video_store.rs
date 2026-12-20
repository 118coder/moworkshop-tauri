//! 本地素材库。剧本只保存相对素材键，视频从请求流直接写入磁盘。
use super::{is_video_file, reply_json, url_decode, App};
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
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
