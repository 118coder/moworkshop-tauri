//! 素材白名单解析与静态素材文件服务：`/api/asset`、打包下载与前端静态文件共用。
use super::{canonical, clean_user_path, dubbing, json_err, video_store, App};
use std::fs;
use std::path::{Path, PathBuf};


/// 官方 MediaObj.cmap 里的内置色名，不是磁盘文件，检查时视为可用。
pub(crate) const BUILTIN_MEDIA: &[&str] = &["black", "white", "greenscreen", "notetext", "empty"];

/// 回声工坊随软件自带的内置 `./assets/...` 资源白名单（含大字体默认值与音频节拍）。
pub(crate) fn is_known_builtin_asset_path(raw: &str) -> bool {
    let norm = clean_user_path(raw).replace('\\', "/").to_ascii_lowercase();
    let rel = norm.strip_prefix("./").unwrap_or(&norm);
    matches!(
        rel,
        "assets/icon.png"
            | "assets/heart.png"
            | "assets/heart_shape.png"
            | "assets/cover.jpg"
            | "assets/se_dice.wav"
            | "assets/se_duck.ogg"
            | "assets/se_duck.wav"
            | "assets/se_toast.wav"
            | "assets/beats/da.wav"
            | "assets/beats/dang.wav"
            | "assets/beats/ka.wav"
            | "assets/beats/zi.wav"
            | "assets/sourcehansanscn-regular.otf"
            | "assets/sourcehanserifsc-heavy.otf"
            | "assets/sarasa-mono-sc-regular.ttf"
    )
}

/// 当工程目录里没有自备 `./assets/<rel>` 时，回落到摸工坊内置回声资产目录。
fn echo_builtin_asset(frontend: &Path, raw: &str) -> Option<PathBuf> {
    let norm = clean_user_path(raw).replace('\\', "/");
    let rel = norm
        .strip_prefix("./assets/")
        .or_else(|| norm.strip_prefix("assets/"))?;
    let rel_path = Path::new(rel);
    if rel.is_empty()
        || rel_path
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return None;
    }
    let assets_dir = canonical(&frontend.join("assets"))?;
    for candidate in [
        assets_dir.join("echo").join(rel_path),
        assets_dir.join(rel_path),
    ] {
        if let Some(canon) = canonical(&candidate) {
            if canon.is_file() && canon.starts_with(&assets_dir) {
                return Some(canon);
            }
        }
    }
    None
}

/// 把素材地址（`@/相对`、`./相对`、绝对路径、或工程目录下的相对路径）解成磁盘上的真实路径，
/// 并确认它在已打开工程的目录里。
pub(crate) fn asset_target(app: &App, raw: &str) -> Result<PathBuf, (u16, &'static str, String)> {
    asset_target_with(app, None, raw)
}

/// 与 `asset_target` 相同，但允许调用方指定相对路径的基准目录（例如保存到本机 `.emprojects`
/// 后继续按原 `.rgpj` 目录重链素材）。
pub(crate) fn asset_target_with(
    app: &App,
    forced_root: Option<&Path>,
    raw: &str,
) -> Result<PathBuf, (u16, &'static str, String)> {
    let cleaned = clean_user_path(raw);
    let raw = cleaned.as_str();
    // Saved takes have absolute RGL-compatible paths. Only expose files from this application's voice bank.
    let path = Path::new(raw);
    if path.is_absolute()
        && path.extension().is_some_and(|s| s == "wav")
        && path
            .file_name()
            .is_some_and(|s| s.to_string_lossy().starts_with("mw-"))
    {
        if let (Some(target), Some(root)) = (canonical(path), canonical(&dubbing::directory(app))) {
            if target.parent() == Some(root.as_path()) {
                return Ok(target);
            }
        }
    }
    if path.is_absolute() && video_store::is_import(path) {
        if let (Some(file), Some(root)) = (canonical(path), canonical(&video_store::media_dir(app)))
        {
            if file.parent() == Some(root.as_path()) && file.is_file() {
                return Ok(file);
            }
        }
    }
    if let Some(name) = raw.strip_prefix("@texture/") {
        return video_store::resolve_file(app, name, true).ok_or((
            404,
            "E_TEXTURE",
            "贴图不在素材库中".into(),
        ));
    }
    if let Some(name) = raw.strip_prefix("@video/") {
        return video_store::resolve(app, name).ok_or((
            404,
            "E_VIDEO",
            "导入的视频不在素材库中".into(),
        ));
    }
    let roots: Vec<PathBuf> = app
        .asset_roots
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default();
    if roots.is_empty() {
        if path.is_absolute() {
            if let Some(file) = canonical(path)
                .filter(|p| app.source_files.lock().is_ok_and(|files| files.contains(p)))
            {
                return Ok(file);
            }
        }
        if let Some(builtin) = echo_builtin_asset(&app.frontend, raw) {
            return Ok(builtin);
        }
        return Err((403, "E_NO_ROOT", "还没有打开过带素材的工程".into()));
    }
    // 相对路径按调用方指定的基准算；没指定就按「最近打开的工程」，再退回第一个登记的目录
    let root = match forced_root {
        Some(r) => r.to_path_buf(),
        None => app
            .current_root
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(|| roots[0].clone()),
    };
    let p = raw.replace('\\', "/");
    let absolute = p.starts_with('/') || (p.len() >= 3 && p.as_bytes()[1] == b':');
    let target = if let Some(rest) = p.strip_prefix("@/") {
        root.join(rest)
    } else if let Some(rest) = p.strip_prefix("./") {
        root.join(rest)
    } else if absolute {
        PathBuf::from(p)
    } else {
        // 光写文件名的按工程目录算
        root.join(&p)
    };
    let check_allowed = |canon: &PathBuf| {
        app.source_files
            .lock()
            .is_ok_and(|files| files.contains(canon))
            || roots
                .iter()
                .any(|r| canon.starts_with(canonical(r).unwrap_or_else(|| r.clone())))
    };
    match canonical(&target) {
        Some(canon) if check_allowed(&canon) => Ok(canon),
        Some(_) => {
            if let Some(builtin) = echo_builtin_asset(&app.frontend, raw) {
                Ok(builtin)
            } else {
                Err((
                    403,
                    "E_ASSET_DENIED",
                    "这个路径不在已打开的工程目录里".into(),
                ))
            }
        }
        None => {
            if let Some(builtin) = echo_builtin_asset(&app.frontend, raw) {
                Ok(builtin)
            } else {
                Err((
                    404,
                    "E_ASSET_404",
                    format!("素材不存在：{}", target.display()),
                ))
            }
        }
    }
}

pub(crate) fn has_wildcard(s: &str) -> bool {
    let fname = s.rsplit(['/', '\\']).next().unwrap_or(s);
    fname.contains('*') || fname.contains('?') || (fname.contains('[') && fname.contains(']'))
}

pub(crate) fn wildcard_match(pattern: &str, candidate: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let c: Vec<char> = candidate.chars().collect();
    fn go(p: &[char], c: &[char]) -> bool {
        if p.is_empty() {
            return c.is_empty();
        }
        match p[0] {
            '*' => (0..=c.len()).any(|k| go(&p[1..], &c[k..])),
            '?' => !c.is_empty() && go(&p[1..], &c[1..]),
            '[' => {
                if c.is_empty() {
                    return false;
                }
                if let Some(end) = p[1..].iter().position(|&ch| ch == ']') {
                    let cls = &p[1..1 + end];
                    let ch = c[0];
                    let (neg, body) = if cls.first() == Some(&'!') || cls.first() == Some(&'^') {
                        (true, &cls[1..])
                    } else {
                        (false, cls)
                    };
                    let mut hit = false;
                    let mut i = 0;
                    while i < body.len() {
                        if i + 2 < body.len() && body[i + 1] == '-' {
                            if ch >= body[i] && ch <= body[i + 2] {
                                hit = true;
                            }
                            i += 3;
                        } else {
                            if ch == body[i] {
                                hit = true;
                            }
                            i += 1;
                        }
                    }
                    let ok = if neg { !hit } else { hit };
                    ok && go(&p[2 + end..], &c[1..])
                } else {
                    c[0] == '[' && go(&p[1..], &c[1..])
                }
            }
            lit => !c.is_empty() && c[0].eq_ignore_ascii_case(&lit) && go(&p[1..], &c[1..]),
        }
    }
    go(&p, &c)
}

fn nat_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let mut ai = a.chars().peekable();
    let mut bi = b.chars().peekable();
    while let (Some(&ac), Some(&bc)) = (ai.peek(), bi.peek()) {
        if ac.is_ascii_digit() && bc.is_ascii_digit() {
            let mut an = String::new();
            while let Some(&d) = ai.peek() {
                if d.is_ascii_digit() {
                    an.push(ai.next().unwrap());
                } else {
                    break;
                }
            }
            let mut bn = String::new();
            while let Some(&d) = bi.peek() {
                if d.is_ascii_digit() {
                    bn.push(bi.next().unwrap());
                } else {
                    break;
                }
            }
            let av: u64 = an.parse().unwrap_or(0);
            let bv: u64 = bn.parse().unwrap_or(0);
            match av.cmp(&bv).then_with(|| an.len().cmp(&bn.len())) {
                std::cmp::Ordering::Equal => continue,
                ord => return ord,
            }
        }
        let ac = ai.next().unwrap().to_ascii_lowercase();
        let bc = bi.next().unwrap().to_ascii_lowercase();
        match ac.cmp(&bc) {
            std::cmp::Ordering::Equal => continue,
            ord => return ord,
        }
    }
    a.len().cmp(&b.len())
}

pub(crate) fn resolve_wildcard_files(app: &App, raw: &str) -> Result<Vec<PathBuf>, String> {
    let norm = clean_user_path(raw).replace('\\', "/");
    let (dir_raw, pat) = norm
        .rsplit_once('/')
        .map(|(d, f)| (if d.is_empty() { "/" } else { d }, f))
        .unwrap_or((".", norm.as_str()));
    let roots: Vec<PathBuf> = app
        .asset_roots
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default();
    if roots.is_empty() {
        return Err("还没有打开带素材目录的工程".into());
    }
    let root = app
        .current_root
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| roots[0].clone());
    let abs_dir = dir_raw.starts_with('/') || (dir_raw.len() >= 2 && dir_raw.as_bytes()[1] == b':');
    let dir_path = if let Some(rest) = dir_raw.strip_prefix("@/") {
        root.join(rest)
    } else if dir_raw == "@" {
        root.clone()
    } else if let Some(rest) = dir_raw.strip_prefix("./") {
        root.join(rest)
    } else if dir_raw == "." {
        root.clone()
    } else if abs_dir {
        PathBuf::from(dir_raw)
    } else {
        root.join(dir_raw)
    };
    let canon_dir =
        canonical(&dir_path).ok_or_else(|| format!("目录不存在：{}", dir_path.display()))?;
    let allowed = roots
        .iter()
        .any(|r| canon_dir.starts_with(canonical(r).unwrap_or_else(|| r.clone())));
    if !allowed {
        return Err("目录不在已打开的工程权限内".into());
    }
    let mut matched = Vec::new();
    let rd = fs::read_dir(&canon_dir).map_err(|e| format!("读取目录失败：{e}"))?;
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if wildcard_match(pat, &name) {
            if let Some(c) = canonical(&p) {
                matched.push(c);
            }
        }
    }
    matched.sort_by(|a, b| {
        nat_cmp(
            &a.file_name().unwrap_or_default().to_string_lossy(),
            &b.file_name().unwrap_or_default().to_string_lossy(),
        )
    });
    if let Ok(mut sf) = app.source_files.lock() {
        sf.extend(matched.iter().cloned());
    }
    Ok(matched)
}

pub(crate) fn serve_asset(app: &App, raw: &str) -> (u16, &'static str, Vec<u8>) {
    match asset_target(app, raw) {
        Ok(canon) => serve_file(&canon),
        Err((status, code, msg)) => json_err(status, code, msg),
    }
}

pub(crate) fn serve_file(path: &Path) -> (u16, &'static str, Vec<u8>) {
    match fs::read(path) {
        Ok(bytes) => {
            let mime: &'static str = match path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str()
            {
                "html" => "text/html; charset=utf-8",
                "css" => "text/css; charset=utf-8",
                "js" | "mjs" => "application/javascript; charset=utf-8",
                "json" | "map" => "application/json; charset=utf-8",
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                "svg" => "image/svg+xml",
                "woff2" => "font/woff2",
                "ico" => "image/x-icon",
                // 音频：浏览器 <audio> 需要正确 MIME，否则 octet-stream 会静默失败
                "wav" => "audio/wav",
                "mp3" => "audio/mpeg",
                "ogg" => "audio/ogg",
                "m4a" | "m4b" => "audio/mp4",
                "flac" => "audio/flac",
                "aac" => "audio/aac",
                "opus" => "audio/ogg",
                "wma" => "audio/x-ms-wma",
                "aiff" | "aif" => "audio/aiff",
                // 视频
                "mp4" | "m4v" => "video/mp4",
                "webm" => "video/webm",
                "mov" => "video/quicktime",
                "mkv" => "video/x-matroska",
                "ogv" => "video/ogg",
                "avi" => "video/x-msvideo",
                _ => "application/octet-stream",
            };
            (200, mime, bytes)
        }
        Err(_) => (404, "text/plain; charset=utf-8", b"404 Not Found".to_vec()),
    }
}
