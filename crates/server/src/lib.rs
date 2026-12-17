//! 摸工坊本地服务：纯标准库 HTTP。
//! 前端是独立静态站点，通过 JSON API 与内核通信（前后端分离，可直接换成 Tauri 壳）。
use moworkshop_kernel::{
    boardcast as kboardcast, build as kernel_build, catalog as kernel_catalog, export as kexport,
    importer, layout as klayout, media as kmedia, model::*, perf, project as kproject, render as krender, rgpj,
    summary as kernel_summary, syntax,
};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

mod audio_ops;
mod characters;
mod dialog;
mod dubbing;
mod media_links;
mod movie;
mod relink;
mod smart;
mod video_store;
mod workshop;
mod xlsx;

// 判定偏好只影响本次读取的结果，不进入工程正文和 revision。
fn replay_build(doc: &ProjectDoc, args: &Value) -> Result<moworkshop_kernel::Build, String> {
    let mode = args
        .get("diceMode")
        .map_or(Some("COC"), Value::as_str)
        .filter(|m| matches!(*m, "COC" | "DND" | "ruleless"))
        .ok_or("diceMode 只能是 COC、DND 或 ruleless")?;
    let edge = args
        .get("diceThreshold")
        .map_or(Some(0.05), Value::as_f64)
        .filter(|n| (0.0..=0.5).contains(n))
        .ok_or("diceThreshold 须为 0 到 0.5 的小数")?;
    let mut build = kernel_build(doc);
    if mode != "COC" || edge != 0.05 {
        for seg in &mut build.timeline.segments {
            if let Some(d) = &mut seg.scene.dice {
                for roll in &mut d.items {
                    roll.judge(mode, edge);
                }
            }
        }
    }
    Ok(build)
}

mod package;

#[derive(Clone)]
struct RgpjState {
    source_path: String,
    episode: String,
    episodes: Vec<String>,
}

struct App {
    frontend: PathBuf,
    projects: PathBuf,
    last: Mutex<Option<ProjectDoc>>,
    asset_roots: Mutex<Vec<PathBuf>>,
    // CLI 启动稿明确列出的外部文件，绝不把它的父目录加入可读范围。
    source_files: Mutex<std::collections::HashSet<PathBuf>>,
    search_roots: Vec<PathBuf>,
    /// 当前打开的工程所在目录：`@/` 和相对路径都按它算
    current_root: Mutex<Option<PathBuf>>,
    rgpj: Mutex<Option<RgpjState>>,
    started: Instant,
}

/// 启动本地服务（阻塞）。前端目录与工程目录由调用方决定，方便打包后换路径。
pub fn run(port: u16, frontend: PathBuf, projects: PathBuf) {
    run_with_open(port, frontend, projects, None);
}

/// 带初始工程启动。open 为 .rgpj 路径时，启动即载入真实工程。
pub fn run_with_open(port: u16, frontend: PathBuf, projects: PathBuf, open: Option<PathBuf>) {
    let listener = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("端口 {} 绑定失败：{}", port, e);
            std::process::exit(2);
        }
    };
    run_on(listener, frontend, projects, open);
}

/// 桌面端传进已绑定的端口。不要释放再抢占或为探活生成进程。
pub fn run_on(listener: TcpListener, frontend: PathBuf, projects: PathBuf, open: Option<PathBuf>) {
    let port = listener.local_addr().map(|a| a.port()).unwrap_or_default();
    let _ = fs::create_dir_all(&projects);
    let app = Arc::new(App {
        frontend,
        projects,
        last: Mutex::new(None),
        asset_roots: Mutex::new(Vec::new()),
        source_files: Default::default(),
        search_roots: vec![],
        current_root: Mutex::new(None),
        rgpj: Mutex::new(None),
        started: Instant::now(),
    });
    if let Some(p) = open {
        match import_and_register(&app, &p, None) {
            Ok(state) => println!(
                "已载入回声工坊工程：{} · {}（{} 集）",
                p.display(),
                state.episode,
                state.episodes.len()
            ),
            Err(e) => eprintln!("载入 .rgpj 失败，退回内置示例：{}", e),
        }
    }
    println!("摸工坊服务已启动");
    println!("  界面  http://127.0.0.1:{}", port);
    println!("  前端  {}", app.frontend.display());
    println!("  工程  {}", app.projects.display());
    for stream in listener.incoming() {
        match stream {
            Ok(s) => {
                let a = app.clone();
                std::thread::spawn(move || {
                    let _ = handle(s, a);
                });
            }
            Err(e) => eprintln!("连接失败：{}", e),
        }
    }
}

fn import_and_register(app: &App, path: &Path, episode: Option<&str>) -> Result<RgpjState, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("读不到工程文件：{}", e))?;
    let imported = rgpj::import_rgpj(&text, &path.to_string_lossy(), episode)?;
    if episode.is_some_and(|v| v != imported.episode) {
        return Err("剧集不存在，请重新读取剧集".into());
    }
    let mut roots = rgpj::asset_roots(Path::new(&imported.root));
    // 媒体与剧本/角色立绘里引用的绝对路径，把它们的父目录也纳入只读白名单（只针对本次打开的工程）
    let mut push_parent = |raw: &str| {
        let clean_p = clean_user_path(raw);
        let p = Path::new(&clean_p);
        if p.is_absolute() {
            if let Some(parent) = p.parent().filter(|d| d.parent().is_some()) {
                let buf = parent.to_path_buf();
                if !roots.contains(&buf) {
                    roots.push(buf);
                }
            }
        }
    };
    if let Ok(media) = moworkshop_kernel::media::parse_media_def(&imported.doc.media) {
        for m in media {
            if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
                push_parent(fp);
            }
        }
    }
    for link in media_links::collect(&imported.doc) {
        push_parent(&link.value);
    }
    if let Ok(mut guard) = app.asset_roots.lock() {
        for r in roots {
            let c = fs::canonicalize(&r).unwrap_or(r);
            if !guard.iter().any(|x| x == &c) {
                guard.push(c);
            }
        }
    }
    relink::register(app, &imported.doc);
    // 之后换过别的工程，`@/` 仍要指向最近打开的这个
    if let Ok(mut guard) = app.current_root.lock() {
        *guard = Some(
            fs::canonicalize(&imported.root).unwrap_or_else(|_| PathBuf::from(&imported.root)),
        );
    }
    if let Ok(mut guard) = app.last.lock() {
        *guard = Some(imported.doc.clone());
    }
    let state = RgpjState {
        source_path: imported.source_path.clone(),
        episode: imported.episode.clone(),
        episodes: imported.episodes.clone(),
    };
    if let Ok(mut guard) = app.rgpj.lock() {
        *guard = Some(state.clone());
    }
    Ok(state)
}

fn handle(mut stream: TcpStream, app: Arc<App>) -> std::io::Result<()> {
    let mut buf = vec![0u8; 16384];
    let mut data = Vec::new();
    let n = stream.read(&mut buf)?;
    data.extend_from_slice(&buf[..n]);
    let header_end = loop {
        if let Some(end) = find(&data, b"\r\n\r\n") {
            break end;
        }
        if data.len() > 32768 {
            return Ok(());
        }
        let n = stream.read(&mut buf)?;
        if n == 0 {
            return Ok(());
        }
        data.extend_from_slice(&buf[..n]);
    };
    let head = String::from_utf8_lossy(&data[..header_end]).to_string();
    let mut lines = head.lines();
    let req = lines.next().unwrap_or("");
    let mut it = req.split_whitespace();
    let method = it.next().unwrap_or("GET").to_string();
    let raw_path = it.next().unwrap_or("/").to_string();
    let mut content_len = 0usize;
    let mut range: Option<String> = None;
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse().unwrap_or(0);
            }
            // 视频播放器会带 Range 头分段取数据（拖进度条也靠它）
            if k.eq_ignore_ascii_case("range") {
                range = Some(v.trim().to_string());
            }
        }
    }
    if method == "POST"
        && (raw_path.starts_with("/api/perf/upload-video?")
            || raw_path.starts_with("/api/perf/upload-texture?")
            || raw_path.starts_with("/api/media/upload?"))
    {
        return video_store::upload(
            &app,
            &mut stream,
            &head,
            &raw_path,
            content_len,
            &data[header_end + 4..],
        );
    }
    while data.len() < header_end + 4 + content_len {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(k) => data.extend_from_slice(&buf[..k]),
            Err(_) => break,
        }
    }

    // 素材一律流式发送：带 Range 头就只发那一段（视频拖进度条靠它），否则发整个文件。
    // 都直接从磁盘边读边发，长视频不会把内存撑爆。
    if (method == "GET" || method == "HEAD") && raw_path.starts_with("/api/asset") {
        return serve_asset_stream(
            &mut stream,
            &app,
            &raw_path,
            range.as_deref(),
            method == "HEAD",
        );
    }

    let raw_body = if data.len() > header_end + 4 {
        data[header_end + 4..(header_end + 4 + content_len).min(data.len())].to_vec()
    } else {
        vec![]
    };

    let app_port = stream.local_addr()?.port();
    let check_origin = || {
        let origin = head
            .lines()
            .filter_map(|line| line.split_once(':'))
            .find(|(key, _)| key.eq_ignore_ascii_case("Origin"))
            .map(|(_, v)| v.trim());
        let port = app_port;
        !origin.is_some_and(|o| {
            o != format!("http://127.0.0.1:{port}")
                && o != format!("http://localhost:{port}")
                && !matches!(
                    o,
                    "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost"
                )
        })
    };
    let (status, mime, body) = if method == "OPTIONS" {
        (204, "text/plain", Vec::new())
    } else if method == "GET" || method == "HEAD" {
        if matches!(
            raw_path.split('?').next(),
            Some("/api/media/scan" | "/api/media/check")
        ) && !check_origin()
        {
            return reply_json(
                &mut stream,
                403,
                json!({"ok":false,"error":{"code":"E_ORIGIN","message":"请从本机工作台发起操作"}}),
            );
        }
        route_get(&raw_path, &app)
    } else if method == "POST" {
        let v: Value = match serde_json::from_slice(&raw_body) {
            Ok(v) => v,
            Err(e) => {
                return reply_json(
                    &mut stream,
                    400,
                    json!({ "ok": false, "error": { "code": "E_JSON", "message": format!("请求不是合法 JSON：{}", e) } }),
                )
            }
        };
        if (matches!(
            raw_path.split('?').next(),
            Some("/api/movie" | "/api/media/relink" | "/api/dialog/pick" | "/api/audio/convert")
        ) || (matches!(
            v["params"]["name"].as_str(),
            Some(
                "moworkshop_render"
                    | "moworkshop_relink_media"
                    | "moworkshop_smart_project"
                    | "moworkshop_project_library"
            )
        ) && raw_path.starts_with("/api/mcp")))
            && !check_origin()
        {
            return reply_json(
                &mut stream,
                403,
                json!({"ok":false,"error":{"code":"E_ORIGIN","message":"请从本机工作台发起操作"}}),
            );
        }
        route_post(&raw_path, v, &app)
    } else {
        (405, "text/plain", b"method not allowed".to_vec())
    };

    let reason = match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        404 => "Not Found",
        500 => "Internal Server Error",
        _ => "OK",
    };
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Methods: GET,POST,OPTIONS\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, reason, mime, body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(&body)?;
    stream.flush()
}

/// 解析 `Range: bytes=a-b` / `bytes=a-` / `bytes=-n`，返回文件内的 [起, 止]（含两端）。
/// 超出文件长度返回 None（应回 416）。
fn parse_range(spec: &str, len: u64) -> Option<(u64, u64)> {
    let spec = spec.strip_prefix("bytes=")?.trim();
    let (a, b) = spec.split_once('-')?;
    if a.is_empty() {
        // 最后 n 个字节
        let n: u64 = b.trim().parse().ok()?;
        if n == 0 {
            return None;
        }
        let start = len.saturating_sub(n);
        return if len == 0 {
            None
        } else {
            Some((start, len - 1))
        };
    }
    let start: u64 = a.trim().parse().ok()?;
    if start >= len {
        return None;
    }
    let end = match b.trim().parse::<u64>() {
        Ok(e) => e.min(len - 1),
        Err(_) => len - 1,
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn range_reply_head(
    status: u16,
    reason: &str,
    mime: &str,
    len: u64,
    content_range: String,
) -> String {
    format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nContent-Range: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type,Range\r\nAccess-Control-Expose-Headers: Content-Range,Accept-Ranges,Content-Length\r\nAccess-Control-Allow-Methods: GET,POST,OPTIONS\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, reason, mime, len, content_range
    )
}

/// 按扩展名给 MIME。音频和视频必须是正确的类型，浏览器的 <audio> / <video> 才肯播。
fn file_mime(path: &Path) -> String {
    match path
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
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "ogv" => "video/ogg",
        "avi" => "video/x-msvideo",
        _ => "application/octet-stream",
    }
    .to_string()
}

/// 素材请求：带 Range 就只发那一段（视频拖进度条用，206），不带就整个文件发完（200）。
/// 两种都直接从磁盘边读边发，不把整个文件读进内存——长视频才不会把内存撑爆。
fn serve_asset_stream(
    stream: &mut TcpStream,
    app: &App,
    raw_path: &str,
    range: Option<&str>,
    head_only: bool,
) -> std::io::Result<()> {
    let query = raw_path.split_once('?').map(|(_, q)| q).unwrap_or("");
    let raw = query
        .split('&')
        .find_map(|kv| kv.strip_prefix("path="))
        .map(url_decode)
        .unwrap_or_default();
    let target = match asset_target(app, &raw) {
        Ok(t) => t,
        Err((status, code, msg)) => {
            let body = serde_json::to_vec(
                &json!({ "ok": false, "error": { "code": code, "message": msg } }),
            )
            .unwrap_or_default();
            let _ = stream.write_all(format!(
                "HTTP/1.1 {} Error\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                status, body.len()
            ).as_bytes());
            let _ = stream.write_all(&body);
            return stream.flush();
        }
    };
    let mut file = match fs::File::open(&target) {
        Ok(f) => f,
        Err(_) => {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 13\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n404 Not Found");
            return stream.flush();
        }
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mime = file_mime(&target);
    let (status, reason, content_range, start, count) = match range {
        Some(spec) => match parse_range(spec, len) {
            Some((s, e)) => (
                206u16,
                "Partial Content",
                Some(format!("bytes {}-{}/{}", s, e, len)),
                s,
                e - s + 1,
            ),
            None => {
                let _ = stream.write_all(
                    range_reply_head(
                        416,
                        "Range Not Satisfiable",
                        &mime,
                        0,
                        format!("bytes */{}", len),
                    )
                    .as_bytes(),
                );
                return stream.flush();
            }
        },
        None => (200u16, "OK", None, 0u64, len),
    };
    let content_range = content_range.unwrap_or_default();
    let head = if status == 206 {
        range_reply_head(status, reason, &mime, count, content_range)
    } else {
        format!(
            "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Range,Accept-Ranges,Content-Length\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
            status, reason, mime, count
        )
    };
    stream.write_all(head.as_bytes())?;
    if head_only {
        return stream.flush();
    }
    use std::io::{Seek, SeekFrom};
    if file.seek(SeekFrom::Start(start)).is_err() {
        return stream.flush();
    }
    let mut limited = (&mut file).take(count);
    let mut chunk = vec![0u8; 262144];
    let mut left = count;
    while left > 0 {
        let want = chunk.len().min(left as usize);
        match limited.read(&mut chunk[..want]) {
            Ok(0) | Err(_) => break,
            Ok(k) => {
                stream.write_all(&chunk[..k])?;
                left -= k as u64;
            }
        }
    }
    stream.flush()
}

fn reply_json(stream: &mut TcpStream, status: u16, v: Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(&v).unwrap_or_default();
    let head = format!(
        "HTTP/1.1 {} OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(&body)?;
    stream.flush()
}

fn find(h: &[u8], n: &[u8]) -> Option<usize> {
    h.windows(n.len()).position(|w| w == n)
}

fn json_ok(v: Value) -> (u16, &'static str, Vec<u8>) {
    (
        200,
        "application/json; charset=utf-8",
        serde_json::to_vec(&v).unwrap_or_default(),
    )
}
fn json_err(status: u16, code: &str, msg: impl Into<String>) -> (u16, &'static str, Vec<u8>) {
    let v = json!({ "ok": false, "error": { "code": code, "message": msg.into() } });
    (
        status,
        "application/json; charset=utf-8",
        serde_json::to_vec(&v).unwrap_or_default(),
    )
}

fn route_get(raw_path: &str, app: &App) -> (u16, &'static str, Vec<u8>) {
    let (path, query) = match raw_path.split_once('?') {
        Some((p, q)) => (p, q),
        None => (raw_path, ""),
    };
    if path == "/api/health" {
        let secs = app.started.elapsed().as_secs();
        return json_ok(
            json!({ "ok": true, "app": APP_NAME, "version": APP_VERSION, "uptimeSec": secs }),
        );
    }
    if path == "/api/ffmpeg" {
        let found = krender::find_ffmpeg();
        return json_ok(json!({
            "ok": true,
            "available": found.is_some(),
            "path": found.map(|p| p.to_string_lossy().to_string()).unwrap_or_default()
        }));
    }
    if path == "/api/media" {
        // 回声工坊风格素材编辑器用：返回全部媒体对象（含类型与参数）
        let doc = app
            .last
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(kproject::sample_doc);
        let media = moworkshop_kernel::media::parse_media_def(&doc.media).unwrap_or_default();
        return json_ok(json!({ "ok": true, "count": media.len(), "media": media }));
    }
    if path == "/api/media/check" {
        // 官方 GUI_FileManager.check_project_media_exist 的服务端对应：
        // 逐个媒体检查 filepath / fontfile 是否真实存在，返回脱机清单。
        return json_ok(relink::check(app));
    }
    if path == "/api/media/scan" {
        // 官方 RelocateFile.search_file_by_browse 的服务端对应：
        // 在用户选择的目录里递归按文件名匹配待重定位素材。
        let dir = query
            .split('&')
            .find_map(|p| p.strip_prefix("dir="))
            .map(url_decode)
            .unwrap_or_default();
        let names = query
            .split('&')
            .find_map(|p| p.strip_prefix("names="))
            .map(url_decode)
            .map(|s| {
                s.split('|')
                    .filter(|x| !x.is_empty())
                    .map(|x| x.to_string())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        return json_ok(relink::legacy_scan(app, &dir, &names));
    }
    if path == "/api/media/export" {
        // Parity 验收用：把当前工程 media 文本「解析后再导出」，返回原版规则的规范文本。
        let doc = app
            .last
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(kproject::sample_doc);
        let (objs, _diag) = kmedia::parse_media_def_with_diags(&doc.media);
        let text = kmedia::export_media_def(&objs);
        return (200, "text/plain; charset=utf-8", text.into_bytes());
    }
    if path == "/api/pack/download" {
        // 下载已打包的工程 zip；name 为压缩包文件名（可带中文，已 URL 编码）
        let name = query
            .split('&')
            .find_map(|kv| kv.strip_prefix("name="))
            .map(url_decode)
            .unwrap_or_default();
        if name.is_empty() || name.contains("..") || name.contains('/') || name.contains('\\') {
            return json_err(400, "E_ARGS", "文件名不合法");
        }
        let f = app.projects.join(name);
        if !f.is_file() {
            return json_err(404, "E_NOT_FOUND", "压缩包不存在，请先执行打包");
        }
        return serve_file(&f);
    }
    if path == "/api/bootstrap" {
        let doc = app
            .last
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(kproject::sample_doc);
        let b = kernel_build(&doc);
        let projects = list_projects(&app.projects);
        let state = app.rgpj.lock().ok().and_then(|g| g.clone());
        return json_ok(json!({
            "ok": true,
            "doc": doc,
            "catalog": kernel_catalog(),
            "diagnostics": b.diagnostics,
            "summary": kernel_summary(&b),
            "server": { "app": APP_NAME, "version": APP_VERSION, "api": 3, "projectsDir": app.projects.to_string_lossy() },
            "projects": projects,
            "source": state.as_ref().map(|s| json!({
                "kind": "rgpj", "path": s.source_path, "episode": s.episode, "episodes": s.episodes
            })),
            "episodes": state.map(|s| s.episodes).unwrap_or_default(),
        }));
    }
    if path == "/api/asset" {
        let raw = query
            .split('&')
            .find_map(|p| p.strip_prefix("path="))
            .unwrap_or("");
        let decoded = url_decode(raw);
        return serve_asset(app, &decoded);
    }
    if path == "/api/episodes" {
        let state = app.rgpj.lock().ok().and_then(|g| g.clone());
        return json_ok(
            json!({ "ok": true, "episodes": state.as_ref().map(|s| s.episodes.clone()).unwrap_or_default(), "current": state.map(|s| s.episode) }),
        );
    }
    if path == "/api/projects" {
        return match smart::files(&app.projects) {
            Ok(files) => json_ok(
                json!({ "ok": true, "projects": list_projects(&app.projects),"rgpj":files }),
            ),
            Err(e) => json_err(400, "E_LIBRARY", e),
        };
    }
    if path == "/api/project/load" {
        let name = query
            .split('&')
            .find_map(|p| p.strip_prefix("name="))
            .unwrap_or("");
        let name = url_decode(name);
        return match load_project(&app.projects, &name) {
            Ok(doc) => {
                let root = app.projects.join(safe_name(&name));
                if let Some(root) = canonical(&root) {
                    relink::register(app, &doc);
                    if let Ok(mut cur) = app.current_root.lock() {
                        *cur = Some(root.clone());
                    }
                    if let Ok(mut roots) = app.asset_roots.lock() {
                        if !roots.contains(&root) {
                            roots.push(root);
                        }
                    }
                }
                json_ok(
                    json!({ "ok": true, "doc": doc, "name": name, "mediaSource": root.join("project.json") }),
                )
            }
            Err(e) => json_err(404, "E_PROJECT_404", e),
        };
    }
    if path == "/api/catalog" {
        return json_ok(json!({ "ok": true, "catalog": kernel_catalog() }));
    }
    if path == "/api/perf/videos" {
        // 工程目录里现成的视频文件：演出台 / 专业模式选视频时列出来
        return json_ok(json!({ "ok": true, "videos": list_videos(app, 80) }));
    }
    if path == "/api/perf/catalog" {
        // 演出台用的整份效果目录（每个效果带「占多少帧、等不等」）+ 内置指令 + 用户存的预设 / 指令
        let cat = perf::catalog_json();
        return json_ok(
            json!({ "ok": true, "groups": cat["groups"], "effects": cat["effects"],
            "commands": perf::builtin_commands(), "items": load_presets(app) }),
        );
    }
    if path == "/api/sample" {
        return json_ok(json!({ "ok": true, "doc": kproject::sample_doc() }));
    }
    if path == "/api/mcp/tools" {
        return json_ok(json!({ "ok": true, "tools": mcp_tools() }));
    }
    if path == "/" || path == "/index.html" {
        return serve_file(&app.frontend.join("index.html"));
    }
    let rel = path.trim_start_matches('/');
    let candidate = app.frontend.join(rel);
    match canonical(&candidate) {
        Some(p)
            if p.starts_with(canonical(&app.frontend).unwrap_or_else(|| app.frontend.clone())) =>
        {
            serve_file(&p)
        }
        _ => (404, "text/plain; charset=utf-8", b"404 Not Found".to_vec()),
    }
}

fn route_post(raw_path: &str, req: Value, app: &App) -> (u16, &'static str, Vec<u8>) {
    let t0 = Instant::now();
    match raw_path.split('?').next().unwrap_or(raw_path) {
        "/api/media/relink" => {
            let result = (|| -> Result<Value, String> {
                let options = &req["options"];
                let schema = &mcp_tools()
                    .iter()
                    .find(|v| v["name"] == "moworkshop_relink_media")
                    .unwrap()["inputSchema"];
                mcp::check(options, schema, "options")?;
                let mut doc: ProjectDoc = serde_json::from_value(req["doc"].clone())
                    .map_err(|e| format!("需要当前工程：{e}"))?;
                let revision = mcp::revision(&doc);
                if options["ifRevision"]
                    .as_str()
                    .is_some_and(|s| s != revision)
                {
                    return Err("版本冲突：素材或剧本已修改，请重新检测".into());
                }
                let root = app.current_root.lock().unwrap().clone();
                if let Some(src) = req["source"].as_str().filter(|s| !s.is_empty()) {
                    if Path::new(src).parent().and_then(canonical) != root {
                        return Err("版本冲突：请先重开当前工程".into());
                    }
                }
                let mut result = relink::run(app, &mut doc, options, true)?;
                result["revision"] = json!(mcp::revision(&doc));
                Ok(result)
            })();
            match result {
                Ok(v) => json_ok(v),
                Err(e) if e.starts_with("版本冲突") => json_err(409, "E_CONFLICT", e),
                Err(e) => json_err(400, "E_RELINK", e),
            }
        }
        "/api/movie" => {
            let result = (|| -> Result<Value, String> {
                match req["action"].as_str() {
                    Some("status" | "cancel") => {
                        movie::status(req["id"].as_str().unwrap_or(""), req["action"] == "cancel")
                    }
                    Some("start" | "plan") => {
                        let mut opts = req["options"].clone();
                        let schema = &mcp_tools()
                            .iter()
                            .find(|v| v["name"] == "moworkshop_render")
                            .unwrap()["inputSchema"];
                        mcp::check(&opts, schema, "options")?;
                        let doc: ProjectDoc = serde_json::from_value(opts["doc"].take())
                            .map_err(|e| format!("请提供工程：{e}"))?;
                        if let Some(source) = req["source"].as_str().filter(|s| !s.is_empty()) {
                            let parent = Path::new(source)
                                .parent()
                                .and_then(canonical)
                                .ok_or("工程所在目录不可用，请重新打开工程")?;
                            if !media_roots(app).contains(&parent) {
                                return Err("请先重新打开对应工程，再出片".into());
                            }
                            opts["_root"] = json!(parent);
                        }
                        opts["generate"] = json!(req["action"] == "start");
                        movie::render(app, &doc, &opts, true)
                    }
                    _ => Err("action 仅支持 plan / start / status / cancel".into()),
                }
            })();
            match result {
                Ok(job) => json_ok(json!({"ok":true,"job":job})),
                Err(msg) => json_err(400, "E_RENDER", msg),
            }
        }
        "/api/compile" => {
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("工程文档结构不对：{}", e)),
                };
            let b = match replay_build(&doc, &req) {
                Ok(b) => b,
                Err(e) => return json_err(400, "E_DICE_RULE", e),
            };
            if let Ok(mut guard) = app.last.lock() {
                *guard = Some(doc.clone());
            }
            json_ok(json!({
                "ok": true,
                "timeline": b.timeline,
                "summary": kernel_summary(&b),
                "diagnostics": b.diagnostics,
                "elapsedMs": t0.elapsed().as_secs_f64() * 1000.0,
            }))
        }
        "/api/export" => {
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let format = req.get("format").and_then(|v| v.as_str()).unwrap_or("rgl");
            let compat = req.get("compat").and_then(|v| v.as_bool()).unwrap_or(false);
            // 三件套的「权威导出」：解析后再导出，保证导出=工程真实语义（与编译所见一致）。
            if format == "media" {
                let (objs, diag) = kmedia::parse_media_def_with_diags(&doc.media);
                let text = kmedia::export_media_def(&objs);
                return json_ok(
                    json!({ "ok": true, "filename": format!("{}.媒体库.txt", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/plain; charset=utf-8", "bytes": text.len(), "diagnostics": diag }),
                );
            }
            if format == "chars" {
                let text = match kmedia::parse_char_table_tsv(&doc.chars) {
                    Ok(t) => kmedia::export_char_table_tsv(&t),
                    Err(e) => return json_err(400, "E_CHARS", format!("角色表解析失败：{}", e)),
                };
                return json_ok(
                    json!({ "ok": true, "filename": format!("{}.角色配置.tsv", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/tab-separated-values; charset=utf-8", "bytes": text.len() }),
                );
            }
            if format == "rgl-echo" || format == "rgl-safe" {
                // 回声工坊剧本：回声工坊不认的行（演出扩展指令等）写成「# [摸工坊扩展] 原行」，
                // 回声工坊当普通注释，摸工坊重新导入时自动还原——来回不丢东西
                let (_, diag) = syntax::parse_rgl_with_diags(&doc.rgl);
                let text = kexport::export_script_text(&doc.rgl, true);
                let commented = text
                    .lines()
                    .filter(|l| l.starts_with(kexport::ECHO_MARK))
                    .count();
                return json_ok(
                    json!({ "ok": true, "filename": format!("{}.回声.rgl", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/plain; charset=utf-8", "bytes": text.len(), "diagnostics": diag,
                    "commented": commented }),
                );
            }
            if format == "rgpj" {
                // 导出完整 .rgpj（不写盘，只回内容）；episode 缺省用当前集名
                let ep = req
                    .get("episode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("剧本");
                let text = match rgpj::export_rgpj(&doc, None, ep) {
                    Ok(t) => t,
                    Err(e) => return json_err(422, "E_RGPJ_EXPORT", e),
                };
                return json_ok(json!({ "ok": true,
                    "filename": format!("{}.rgpj", safe_name(&doc.meta.name)),
                    "content": text, "mime": "application/json; charset=utf-8", "bytes": text.len() }));
            }
            let b = match replay_build(&doc, &req) {
                Ok(b) => b,
                Err(e) => return json_err(400, "E_DICE_RULE", e),
            };
            let (filename, content, mime) = match format {
                "rgl" => (
                    format!("{}.rgl", safe_name(&b.project.meta.name)),
                    kexport::export_script_text(&doc.rgl, compat),
                    "text/plain; charset=utf-8",
                ),
                "srt" => (
                    format!("{}.srt", safe_name(&b.project.meta.name)),
                    kexport::export_srt(&b.timeline),
                    "text/plain; charset=utf-8",
                ),
                "csv" => (
                    format!("{}-台词表.csv", safe_name(&b.project.meta.name)),
                    kexport::export_transcript_csv(&b.timeline),
                    "text/csv; charset=utf-8",
                ),
                "json" => (
                    format!("{}.mow.json", safe_name(&b.project.meta.name)),
                    kexport::export_project_json(&doc, &b.project, &b.timeline).unwrap_or_default(),
                    "application/json; charset=utf-8",
                ),
                "manifest" => (
                    format!("{}.manifest.json", safe_name(&b.project.meta.name)),
                    kexport::export_manifest(&doc, &b.project, &b.timeline).unwrap_or_default(),
                    "application/json; charset=utf-8",
                ),
                "xml" | "premiere" => (
                    format!("{}.xml", safe_name(&b.project.meta.name)),
                    kexport::export_premiere_xml_with_options(
                        &b.project,
                        &b.timeline,
                        b.project.source.root.as_deref(),
                        req.get("forceSplitClip").and_then(|v| v.as_bool()).unwrap_or(false),
                    ),
                    "application/xml; charset=utf-8",
                ),
                other => return json_err(400, "E_FORMAT", format!("不支持的导出格式：{}", other)),
            };
            let bytes = content.len();
            json_ok(
                json!({ "ok": true, "filename": filename, "content": content, "mime": mime, "bytes": bytes,
                "diagnostics": b.diagnostics, "stats": b.timeline.stats }),
            )
        }
        "/api/frame-manifest" => {
            // 返回逐帧渲染清单（前端 Canvas 按它出帧）
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let b = match replay_build(&doc, &req) {
                Ok(b) => b,
                Err(e) => return json_err(400, "E_DICE_RULE", e),
            };
            json_ok(json!({ "ok": true, "manifest": krender::frame_manifest(&b.timeline) }))
        }
        "/api/encode" => {
            // 把已渲染好的 PNG 序列用 ffmpeg 编码成 MP4（可混入音频）
            let output = req.get("output").and_then(|v| v.as_str()).unwrap_or("");
            let frame_dir = req.get("frameDir").and_then(|v| v.as_str()).unwrap_or("");
            if output.is_empty() || frame_dir.is_empty() {
                return json_err(400, "E_ARGS", "需要 output 与 frameDir 参数");
            }
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let b = kernel_build(&doc);
            let spec = krender::ExportSpec {
                output: output.into(),
                ffmpeg: req
                    .get("ffmpeg")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .into(),
                crf: req.get("crf").and_then(|v| v.as_u64()).unwrap_or(23) as u32,
                preset: req
                    .get("preset")
                    .and_then(|v| v.as_str())
                    .unwrap_or("medium")
                    .into(),
                transparent: req
                    .get("transparent")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
                audio_path: req
                    .get("audioPath")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
            };
            match krender::encode(&spec, &b.timeline, std::path::Path::new(frame_dir)) {
                Ok(_) => json_ok(
                    json!({ "ok": true, "output": output, "elapsedMs": t0.elapsed().as_secs_f64() * 1000.0 }),
                ),
                Err(e) => json_err(500, "E_ENCODE", e.to_string()),
            }
        }
        "/api/video-to-mp4" => {
            // 接收前端 MediaRecorder 录制的 WebM(base64)，用 ffmpeg 转成 H.264 MP4 返回。
            // 前端无法直接写本地文件，故走 base64 通道；10 秒预览通常 < 10MB。
            use base64::Engine;
            let b64 = req.get("webm").and_then(|v| v.as_str()).unwrap_or("");
            if b64.is_empty() {
                return json_err(400, "E_ARGS", "缺少 webm 数据");
            }
            let webm_bytes = match base64::engine::general_purpose::STANDARD.decode(b64) {
                Ok(b) if !b.is_empty() => b,
                _ => return json_err(400, "E_B64", "WebM 数据不是合法 base64"),
            };
            let Some(ffmpeg) = krender::find_ffmpeg() else {
                return json_err(500, "E_FFMPEG", "找不到 ffmpeg，无法转换为 MP4");
            };
            let tmp = std::env::temp_dir();
            let stem = format!(
                "mw_export_{}_{}",
                std::process::id(),
                t0.elapsed().subsec_nanos()
            );
            let in_path = tmp.join(format!("{}.webm", stem));
            let out_path = tmp.join(format!("{}.mp4", stem));
            if std::fs::write(&in_path, &webm_bytes).is_err() {
                return json_err(500, "E_IO", "写临时视频文件失败");
            }
            let output = krender::media_command(&ffmpeg)
                .args(["-y", "-i"])
                .arg(&in_path)
                .args([
                    "-c:v",
                    "libx264",
                    "-crf",
                    "23",
                    "-preset",
                    "veryfast",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "160k",
                    "-movflags",
                    "+faststart",
                ])
                .arg(&out_path)
                .output();
            let _ = std::fs::remove_file(&in_path);
            match output {
                Ok(o) if o.status.success() => match std::fs::read(&out_path) {
                    Ok(mp4) => {
                        let _ = std::fs::remove_file(&out_path);
                        use base64::Engine;
                        let encoded = base64::engine::general_purpose::STANDARD.encode(&mp4);
                        json_ok(json!({
                            "ok": true, "mp4": encoded, "mime": "video/mp4",
                            "bytes": mp4.len(), "elapsedMs": t0.elapsed().as_secs_f64() * 1000.0
                        }))
                    }
                    Err(e) => {
                        let _ = std::fs::remove_file(&out_path);
                        json_err(500, "E_IO", format!("读取 MP4 失败：{}", e))
                    }
                },
                Ok(o) => {
                    let _ = std::fs::remove_file(&out_path);
                    let err = String::from_utf8_lossy(&o.stderr);
                    json_err(
                        500,
                        "E_FFMPEG",
                        format!(
                            "ffmpeg 转换失败：{}",
                            err.chars().take(500).collect::<String>()
                        ),
                    )
                }
                Err(e) => json_err(500, "E_FFMPEG", format!("无法执行 ffmpeg：{}", e)),
            }
        }
        "/api/project/pack" => {
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", e.to_string()),
                };
            match package::pack(app, doc) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(500, "E_PACK", format!("工程打包失败：{e}")),
            }
        }
        "/api/workshop/list" => {
            let extra = req
                .get("workshopPath")
                .and_then(|v| v.as_str())
                .map(clean_user_path)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from);
            json_ok(workshop::list_with_extra(&app.projects, extra.as_deref()))
        }
        "/api/workshop/publish" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let meta = req.get("meta").cloned().unwrap_or(json!({}));
            match workshop::publish(&app.projects, name, &doc, &meta) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_WORKSHOP", e),
            }
        }
        "/api/workshop/apply" => {
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let extra = req
                .get("workshopPath")
                .and_then(|v| v.as_str())
                .map(clean_user_path)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from);
            match workshop::apply_with_extra(&app.projects, id, extra.as_deref()) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(404, "E_WORKSHOP", e),
            }
        }
        "/api/workshop/delete" => {
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            match workshop::remove(&app.projects, id) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_WORKSHOP", e),
            }
        }
        "/api/import" => {
            let kind = req.get("kind").and_then(|v| v.as_str()).unwrap_or("echo");
            if kind == "xlsx" {
                use base64::Engine;
                let b64 = req.get("data").and_then(|v| v.as_str()).unwrap_or("");
                let bytes = match base64::engine::general_purpose::STANDARD.decode(b64) {
                    Ok(b) => b,
                    Err(_) => return json_err(400, "E_B64", "xlsx 数据不是合法 base64"),
                };
                return match xlsx::xlsx_to_char_tsv(&bytes) {
                    Ok(tsv) => {
                        let ct = moworkshop_kernel::media::parse_char_table_tsv(&tsv);
                        let names = ct
                            .as_ref()
                            .map(|c| {
                                c.rows
                                    .iter()
                                    .map(|r| r.name.clone())
                                    .collect::<std::collections::BTreeSet<_>>()
                            })
                            .unwrap_or_default();
                        json_ok(
                            json!({ "ok": true, "chars": tsv, "charRows": names.len(), "charNames": names }),
                        )
                    }
                    Err(e) => json_err(400, "E_XLSX", e),
                };
            }
            if kind == "log" {
                let text = req.get("text").and_then(|v| v.as_str()).unwrap_or("");
                let fmt = req.get("format").and_then(|v| v.as_str()).unwrap_or("auto");
                let Some(f) = importer::LogFormat::from_key(fmt) else {
                    return json_err(400, "E_IMPORT", "无法识别日志格式");
                };
                return match importer::parse_story(text, f) {
                    Ok(story) => {
                        let lines = story.lines;
                        let mut speakers: Vec<String> =
                            lines.iter().map(|l| l.speaker.clone()).collect();
                        speakers.sort();
                        speakers.dedup();
                        json_ok(
                            json!({ "ok": true, "format":story.format.key(), "warnings":story.warnings,"lines": lines.len(), "speakers": speakers,
                            "rgl": importer::to_rgl(&lines), "chars": importer::to_char_table(&lines) }),
                        )
                    }
                    Err(e) => json_err(400, &e.code, e.message),
                };
            }
            let media = req.get("media").and_then(|v| v.as_str()).unwrap_or("");
            let chars = req.get("chars").and_then(|v| v.as_str()).unwrap_or("");
            // 「# [摸工坊扩展] xxx」是摸工坊导出时给回声工坊留的注释，这里自动还原成演出指令
            let (rgl, restored) =
                kexport::restore_rgl(req.get("rgl").and_then(|v| v.as_str()).unwrap_or(""));
            let (m, dm) = moworkshop_kernel::media::parse_media_def_with_diags(media);
            let ct = moworkshop_kernel::media::parse_char_table_tsv(chars);
            let (st, ds) = syntax::parse_rgl_with_diags(&rgl);
            let mut errors = dm.errors.clone();
            errors.extend(ds.errors.clone());
            json_ok(json!({ "ok": true,
                "restored": restored,
                "mediaCount": m.len(),
                "mediaTypes": m.iter().map(|x| x.media_type.clone()).collect::<std::collections::BTreeSet<_>>(),
                "charRows": ct.as_ref().map(|c| c.rows.len()).unwrap_or(0),
                "charNames": ct.as_ref().map(|c| c.rows.iter().map(|r| r.name.clone()).collect::<std::collections::BTreeSet<_>>()).unwrap_or_default(),
                "scriptLines": st.len(),
                "warnings": dm.warnings.iter().chain(ds.warnings.iter()).collect::<Vec<_>>(),
                "errors": errors,
                "media": media, "chars": chars, "rgl": rgl,
            }))
        }
        "/api/remap" => {
            let old = req.get("oldRgl").and_then(|v| v.as_str()).unwrap_or("");
            let new = req.get("newRgl").and_then(|v| v.as_str()).unwrap_or("");
            let ov: Overrides =
                serde_json::from_value(req.get("overrides").cloned().unwrap_or(Value::Null))
                    .unwrap_or_default();
            json_ok(json!({ "ok": true, "overrides": kproject::remap_overrides(old, new, &ov) }))
        }
        "/api/assistant" => {
            let msg = req.get("message").and_then(|v| v.as_str()).unwrap_or("");
            let doc: ProjectDoc =
                serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null))
                    .unwrap_or_default();
            let line = req.get("line").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            json_ok(assistant(msg, &doc, line))
        }
        "/api/rgpj/open" => {
            let path = match req.get("path").and_then(|v| v.as_str()) {
                Some(raw) => match resolve_rgpj_path(raw) {
                    Ok(Some(p)) => p,
                    Ok(None) => return json_err(400, "E_NO_PATH", "请提供 .rgpj 的完整路径"),
                    Err(e) => return json_err(400, "E_RGPJ", e),
                },
                None => match app
                    .rgpj
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .map(|s| PathBuf::from(s.source_path))
                {
                    Some(p) => p,
                    None => return json_err(400, "E_NO_PATH", "请提供 .rgpj 的完整路径"),
                },
            };
            let ep = req.get("episode").and_then(|v| v.as_str());
            if req["inspectOnly"] == true {
                return match fs::read_to_string(&path)
                    .map_err(|e| e.to_string())
                    .and_then(|s| rgpj::import_rgpj(&s, &path.to_string_lossy(), ep))
                {
                    Ok(r) => json_ok(
                        json!({"ok":true,"episodes":r.episodes,"episode":r.episode,"sourcePath":r.source_path}),
                    ),
                    Err(e) => json_err(400, "E_RGPJ", e),
                };
            }
            match import_and_register(app, &path, ep) {
                Ok(state) => {
                    let doc = app
                        .last
                        .lock()
                        .ok()
                        .and_then(|g| g.clone())
                        .unwrap_or_default();
                    let b = kernel_build(&doc);
                    json_ok(json!({
                        "ok": true, "doc": doc, "summary": kernel_summary(&b), "diagnostics": b.diagnostics,
                        "episodes": state.episodes, "episode": state.episode, "sourcePath": state.source_path,
                    }))
                }
                Err(e) => json_err(400, "E_RGPJ", e),
            }
        }
        "/api/rgpj/save" => {
            // 写回 .rgpj（原版 RplGenProJect.dump_json + backup_file 的等价实现）。
            // 只替换本集的 logfile 与全局 config/mediadef/chartab，其它集原样保留。
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let state = app.rgpj.lock().ok().and_then(|g| g.clone());
            let src = req
                .get("path")
                .and_then(|v| v.as_str())
                .map(clean_user_path)
                .filter(|s| !s.is_empty())
                .or_else(|| state.as_ref().map(|s| s.source_path.clone()))
                .unwrap_or_default();
            if src.is_empty() {
                return json_err(
                    400,
                    "E_NO_RGPJ",
                    "当前工程不是从 .rgpj 打开的，没有可写回的原文件路径",
                );
            }
            let path = PathBuf::from(&src);
            if !path.is_file() {
                return json_err(404, "E_RGPJ_404", format!("原 .rgpj 不存在：{}", src));
            }
            let base_text = match fs::read_to_string(&path) {
                Ok(t) => t,
                Err(e) => return json_err(500, "E_IO", format!("读原工程失败：{}", e)),
            };
            let base = match rgpj::parse_rgpj_value(&base_text) {
                Ok(v) => v,
                Err(e) => return json_err(400, "E_RGPJ", e),
            };
            let episode = req
                .get("episode")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| state.as_ref().map(|s| s.episode.clone()))
                .unwrap_or_else(|| "剧本".to_string());
            if req["createOnly"] == true && base["logfile"].get(&episode).is_some() {
                return json_err(
                    409,
                    "E_EPISODE_EXISTS",
                    "磁盘里已经有同名剧集，请重新打开或改名，不会覆盖已有内容",
                );
            }
            let text = match rgpj::export_rgpj(&doc, Some(&base), &episode) {
                Ok(t) => t,
                Err(e) => return json_err(422, "E_RGPJ_EXPORT", e),
            };
            // 先备份再覆盖（原版顺序），备份失败直接中止，绝不冒险写坏原文件
            let stamp = local_stamp();
            let backup = match rgpj::backup_rgpj(&path, &doc.meta.name, &stamp) {
                Ok(p) => p,
                Err(e) => return json_err(500, "E_BACKUP", format!("备份失败，已中止写回：{}", e)),
            };
            let tmp = path.with_extension("rgpj.tmp");
            if let Err(e) = fs::write(&tmp, text.as_bytes()) {
                let _ = fs::remove_file(&tmp);
                return json_err(500, "E_IO", format!("写临时文件失败：{}", e));
            }
            if let Err(e) = fs::rename(&tmp, &path) {
                let _ = fs::remove_file(&tmp);
                return json_err(500, "E_IO", format!("替换原工程失败：{}", e));
            }
            json_ok(json!({
                "ok": true,
                "path": path.to_string_lossy(),
                "backup": backup.to_string_lossy(),
                "episode": episode,
                "bytes": text.len(),
                "episodes": state.map(|s| s.episodes).unwrap_or_default(),
            }))
        }
        "/api/rename" => {
            // 更名广播（原版 Boardcast.py）：Rust 内核是唯一实现，前端不再本地做字符串替换。
            // kind = media / character / subtype / target；返回规范化后的三段文本与计数。
            let mut doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let kind = req.get("kind").and_then(|v| v.as_str()).unwrap_or("media");
            let old = req.get("old").and_then(|v| v.as_str()).unwrap_or("");
            let new = req.get("new").and_then(|v| v.as_str()).unwrap_or("");
            let media_type = req.get("mediaType").and_then(|v| v.as_str()).unwrap_or("");
            let char_name = req.get("charName").and_then(|v| v.as_str()).unwrap_or("");
            if old.is_empty() {
                return json_err(400, "E_ARGS", "缺少 old（旧名字）");
            }
            if new.is_empty() {
                return json_err(400, "E_ARGS", "缺少 new（新名字）");
            }
            let counts = match kind {
                "media" => kboardcast::rename_media(&mut doc, media_type, old, new),
                "character" => kboardcast::rename_character(&mut doc, old, new),
                "subtype" => kboardcast::rename_subtype(&mut doc, char_name, old, new),
                "target" => kboardcast::rename_target(&mut doc, old, new),
                other => return json_err(400, "E_KIND", format!("不支持的更名类型：{}", other)),
            };
            json_ok(json!({
                "ok": true,
                "counts": counts.as_json(),
                "total": counts.total(),
                "media": doc.media,
                "chars": doc.chars,
                "rgl": doc.rgl,
            }))
        }
        "/api/perf/render" => {
            // 效果 + 参数 → 一行剧本（演出台点「插入」时用；生成规则只在内核里有一份）
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let params = perf_params(req.get("params"));
            match perf::render_line(id, &params) {
                Ok(line) => {
                    json_ok(json!({ "ok": true, "line": line, "parsed": perf::parse_line(&line) }))
                }
                Err(e) => json_err(400, "E_PERF_RENDER", e),
            }
        }
        "/api/perf/parse" => {
            // 剧本行 → 效果 + 参数（检查器用）；不是演出指令的行为 null
            let lines: Vec<String> = req
                .get("lines")
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .or_else(|| {
                    req.get("line")
                        .and_then(|v| v.as_str())
                        .map(|s| vec![s.to_string()])
                })
                .unwrap_or_default();
            let items: Vec<Value> = lines
                .iter()
                .map(|l| perf::parse_line(l).unwrap_or(Value::Null))
                .collect();
            json_ok(json!({ "ok": true, "items": items }))
        }
        "/api/perf/save" => {
            let mut item = req.get("item").cloned().unwrap_or(Value::Null);
            if !item.is_object() {
                return json_err(400, "E_ARGS", "缺少要保存的内容");
            }
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if name.is_empty() {
                return json_err(400, "E_ARGS", "先给它起个名字");
            }
            if let Some(s) = item
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
            {
                item["name"] = Value::String(s.trim().to_string());
            }
            let kind = item
                .get("kind")
                .and_then(|v| v.as_str())
                .unwrap_or("preset")
                .to_string();
            if kind == "template" {
                let body = item
                    .get("line")
                    .and_then(Value::as_str)
                    .and_then(|s| s.strip_prefix("<compose>:"));
                if body.and_then(perf::composition).is_none() {
                    return json_err(400, "E_ARGS", "模板数据不完整");
                }
            } else if kind == "command" {
                let n = item
                    .get("lines")
                    .and_then(|v| v.as_array())
                    .map(|a| a.len())
                    .unwrap_or(0);
                if n == 0 {
                    return json_err(400, "E_ARGS", "指令里至少要有一行剧本");
                }
            } else if item
                .get("effectId")
                .and_then(|v| v.as_str())
                .map(perf::find)
                .is_none()
            {
                return json_err(400, "E_ARGS", "预设要对应效果目录里的一个效果");
            }
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| {
                    format!(
                        "{}-{}",
                        kind,
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_micros())
                            .unwrap_or(0)
                    )
                });
            item["id"] = Value::String(id.clone());
            item["kind"] = Value::String(kind);
            if item.get("createdAt").is_none() {
                item["createdAt"] = json!(std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0));
            }
            let mut items = load_presets(app);
            match items
                .iter_mut()
                .find(|x| x.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
            {
                Some(slot) => {
                    *slot = item.clone();
                }
                None => items.push(item.clone()),
            }
            match save_presets(app, &items) {
                Ok(()) => json_ok(json!({ "ok": true, "id": id, "items": items })),
                Err(e) => json_err(500, "E_IO", format!("保存失败：{}", e)),
            }
        }
        "/api/perf/delete" => {
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let mut items = load_presets(app);
            let before = items.len();
            items.retain(|x| x.get("id").and_then(|v| v.as_str()) != Some(id));
            match save_presets(app, &items) {
                Ok(()) => {
                    json_ok(json!({ "ok": true, "removed": before - items.len(), "items": items }))
                }
                Err(e) => json_err(500, "E_IO", format!("删除失败：{}", e)),
            }
        }
        "/api/perf/probe" => {
            // 量一量视频多长（需要 ffprobe；没有就返回空，让界面按默认时长算）
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let fps = req
                .get("fps")
                .and_then(|v| v.as_f64())
                .filter(|f| *f > 0.0)
                .unwrap_or(30.0);
            let target = match asset_target(app, raw) {
                Ok(t) => t,
                Err((s, c, m)) => return json_err(s, c, m),
            };
            let probe = find_ffprobe();
            let seconds = probe.as_ref().and_then(|p| {
                krender::media_command(p)
                    .args([
                        "-v",
                        "error",
                        "-show_entries",
                        "format=duration",
                        "-of",
                        "default=nw=1:nk=1",
                    ])
                    .arg(&target)
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .and_then(|o| {
                        String::from_utf8_lossy(&o.stdout)
                            .trim()
                            .parse::<f64>()
                            .ok()
                    })
                    .filter(|s| *s > 0.0 && s.is_finite())
            });
            json_ok(json!({ "ok": true, "available": probe.is_some(),
                "seconds": seconds, "frames": seconds.map(|s| (s * fps).round() as u64) }))
        }
        "/api/snippets" => {
            // TAE 联想引擎（原版 GUI_Snippets.py）：before/after = 光标前/后的文本。
            // 返回命中的上下文类型与对应菜单；菜单选择仍由前端按上下文渲染。
            let before = req.get("before").and_then(|v| v.as_str()).unwrap_or("");
            let after = req.get("after").and_then(|v| v.as_str()).unwrap_or("");
            let kind = moworkshop_kernel::snippets::context_of(before, after);
            let key = kind.menu_key();
            let menu = match key {
                "command" => moworkshop_kernel::snippets::command_menu(),
                "set" => moworkshop_kernel::snippets::setting_menu(),
                "rich" => moworkshop_kernel::snippets::rich_menu(),
                "unrich" => moworkshop_kernel::snippets::unrich_menu(),
                "dot" => moworkshop_kernel::snippets::dot_menu(),
                "color" => moworkshop_kernel::snippets::color_menu(),
                "" => vec![],
                _ => moworkshop_kernel::snippets::value_menu_items(key),
            };
            json_ok(json!({ "ok": true, "context": key, "menu": menu }))
        }
        "/api/project/save" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            // 另存只调整副本的文件引用，不切换内存稿的根目录，也不改写导入的剧本。
            let doc = if let Some(src) = req["mediaSource"].as_str().filter(|p| !p.is_empty()) {
                let Some(root) = Path::new(src).parent().and_then(canonical) else {
                    return json_err(409, "E_CONFLICT", "素材来源已失效，请重新打开工程");
                };
                if app
                    .current_root
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .as_ref()
                    != Some(&root)
                {
                    return json_err(409, "E_CONFLICT", "工程来源已变化，请重新打开后再保存");
                }
                if canonical(&app.projects.join(safe_name(name))).as_ref() != Some(&root) {
                    let copy = match relink::linked_copy(app, &doc) {
                        Ok(v) => v,
                        Err(e) => return json_err(400, "E_RELINK", e),
                    };
                    if app
                        .current_root
                        .lock()
                        .ok()
                        .and_then(|g| g.clone())
                        .as_ref()
                        != Some(&root)
                    {
                        return json_err(409, "E_CONFLICT", "另存期间切换了工程，请重试");
                    }
                    copy
                } else {
                    doc
                }
            } else {
                doc
            };
            match save_project(&app.projects, name, &doc) {
                Ok(path) => json_ok(json!({ "ok": true, "path": path, "name": safe_name(name) })),
                Err(e) => json_err(400, "E_PROJECT", e),
            }
        }
        "/api/project/delete" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let dir = app.projects.join(safe_name(name));
            if dir.exists() {
                let _ = fs::remove_dir_all(&dir);
                json_ok(json!({ "ok": true }))
            } else {
                json_err(404, "E_PROJECT_404", "工程不存在")
            }
        }
        "/api/fix" => {
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let b = kernel_build(&doc);
            json_ok(
                json!({ "ok": b.diagnostics.errors.is_empty(), "summary": kernel_summary(&b), "diagnostics": b.diagnostics }),
            )
        }
        "/api/audio/envelope" => {
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let fps = req.get("fps").and_then(|v| v.as_u64()).unwrap_or(30).max(1) as f64;
            let tick = req.get("tick").and_then(|v| v.as_u64()).unwrap_or(1).max(1) as f64;
            match asset_target(app, raw) {
                Ok(canon) => match audio_ops::decode_audio_file(&canon) {
                    Ok(pcm) => {
                        let env = audio_ops::dbfs_envelope(&pcm, (fps / tick).max(1.0));
                        let duration = pcm.mono.len() as f64 / pcm.sample_rate.max(1) as f64;
                        json_ok(json!({ "ok": true, "envelope": env, "duration": duration, "fps": fps, "tick": tick }))
                    }
                    Err(e) => json_err(400, "E_AUDIO_DECODE", e),
                },
                Err((status, code, msg)) => json_err(status, code, msg),
            }
        }
        "/api/audio/probe" => {
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            match asset_target(app, raw) {
                Ok(canon) => match audio_ops::probe_audio_json(&canon) {
                    Ok(v) => json_ok(v),
                    Err(e) => json_err(400, "E_AUDIO_PROBE", e),
                },
                Err((status, code, msg)) => json_err(status, code, msg),
            }
        }
        "/api/audio/convert" => {
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let fmt = req.get("format").and_then(|v| v.as_str()).unwrap_or("wav");
            match asset_target(app, raw) {
                Ok(canon) => match audio_ops::convert_audio_file(&canon, fmt) {
                    Ok((dst, duration)) => {
                        if let Some(c) = canonical(&dst) {
                            if let Ok(mut sf) = app.source_files.lock() {
                                sf.insert(c);
                            }
                        }
                        let root_opt = app.current_root.lock().ok().and_then(|g| g.clone());
                        let rel = root_opt
                            .as_ref()
                            .and_then(|r| dst.strip_prefix(r).ok())
                            .map(|p| format!("@/{}", p.to_string_lossy().replace('\\', "/")))
                            .unwrap_or_else(|| dst.to_string_lossy().replace('\\', "/"));
                        json_ok(json!({
                            "ok": true,
                            "path": dst.to_string_lossy().replace('\\', "/"),
                            "relativePath": rel,
                            "duration": duration,
                            "format": fmt,
                        }))
                    }
                    Err(e) => json_err(400, "E_AUDIO_CONVERT", e),
                },
                Err((status, code, msg)) => json_err(status, code, msg),
            }
        }
        "/api/asset/frames" => {
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            if has_wildcard(raw) {
                match resolve_wildcard_files(app, raw) {
                    Ok(files) => {
                        let raw_paths: Vec<String> = files
                            .iter()
                            .map(|p| p.to_string_lossy().replace('\\', "/"))
                            .collect();
                        json_ok(json!({ "ok": true, "frames": raw_paths, "count": raw_paths.len() }))
                    }
                    Err(e) => json_err(400, "E_GLOB", e),
                }
            } else {
                match asset_target(app, raw) {
                    Ok(canon) => {
                        let p = canon.to_string_lossy().replace('\\', "/");
                        json_ok(json!({ "ok": true, "frames": [p], "count": 1 }))
                    }
                    Err((status, code, msg)) => json_err(status, code, msg),
                }
            }
        }
        "/api/dialog/pick" => match dialog::pick(&req) {
            Ok(v) => json_ok(v),
            Err(e) => json_err(500, "E_DIALOG", e),
        },
        "/api/mcp" => json_ok(mcp_handle(req, app)),
        _ => json_err(404, "E_API_404", "未知接口"),
    }
}

/// 官方 MediaObj.cmap 里的内置色名，不是磁盘文件，检查时视为可用。
const BUILTIN_MEDIA: &[&str] = &["black", "white", "greenscreen", "notetext", "empty"];

/// 本地时间戳 `YYYYMMDD-HHMMSS`（UTC+8，与原版 `readable_timestamp` 同形）。
fn local_stamp() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
        + 8 * 3600;
    let days = secs.div_euclid(86400);
    let tod = secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        y,
        m,
        d,
        tod / 3600,
        (tod % 3600) / 60,
        tod % 60
    )
}

/// Howard Hinnant 的 days→civil 算法（不引第三方日期库）
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn media_roots(app: &App) -> Vec<PathBuf> {
    app.asset_roots
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default()
}

/// 清理用户输入或剪贴板复制的本机路径（去除空白、零宽/方向控制符及外层单双引号/中文弯引号）。
pub(crate) fn clean_user_path(raw: &str) -> String {
    fn trim_hidden(s: &str) -> &str {
        s.trim().trim_matches(|c: char| {
            c.is_whitespace()
                || matches!(
                    c,
                    '\u{feff}' | '\u{200b}' | '\u{200c}' | '\u{200d}' | '\u{200e}' | '\u{200f}'
                        | '\u{202a}'..='\u{202e}'
                )
        })
    }
    let mut cur = trim_hidden(raw);
    loop {
        let next = cur
            .strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .or_else(|| cur.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
            .or_else(|| cur.strip_prefix('“').and_then(|s| s.strip_suffix('”')))
            .or_else(|| cur.strip_prefix('‘').and_then(|s| s.strip_suffix('’')));
        match next {
            Some(inner) => cur = trim_hidden(inner),
            None => break,
        }
    }
    cur.trim_matches(|c| matches!(c, '"' | '“' | '”'))
        .trim()
        .to_string()
}

/// 解析用户传入的 `.rgpj` 路径；若指向包含唯一 `.rgpj` 的文件夹则自动定位该工程文件。
fn resolve_rgpj_path(raw: &str) -> Result<Option<PathBuf>, String> {
    let cleaned = clean_user_path(raw);
    if cleaned.is_empty() {
        return Ok(None);
    }
    let path = PathBuf::from(&cleaned);
    if path.is_dir() {
        let mut found = Vec::new();
        if let Ok(rd) = fs::read_dir(&path) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case("rgpj"))
                {
                    found.push(p);
                }
            }
        }
        return match found.len() {
            1 => Ok(found.into_iter().next()),
            0 => Err(format!("文件夹里未找到 .rgpj 工程文件：{}", path.display())),
            n => Err(format!(
                "该文件夹里有 {n} 个 .rgpj 文件，请选择具体的 .rgpj 工程文件"
            )),
        };
    }
    Ok(Some(path))
}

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
    for candidate in [assets_dir.join("echo").join(rel_path), assets_dir.join(rel_path)] {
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
fn asset_target(app: &App, raw: &str) -> Result<PathBuf, (u16, &'static str, String)> {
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
    // 相对路径按「最近打开的工程」算；没记录时退回第一个登记的目录
    let root = app
        .current_root
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| roots[0].clone());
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
    let canon_dir = canonical(&dir_path).ok_or_else(|| format!("目录不存在：{}", dir_path.display()))?;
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

fn serve_asset(app: &App, raw: &str) -> (u16, &'static str, Vec<u8>) {
    match asset_target(app, raw) {
        Ok(canon) => serve_file(&canon),
        Err((status, code, msg)) => json_err(status, code, msg),
    }
}

fn serve_file(path: &Path) -> (u16, &'static str, Vec<u8>) {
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
                "m4a" => "audio/mp4",
                "flac" => "audio/flac",
                "aac" => "audio/aac",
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

fn canonical(p: &Path) -> Option<PathBuf> {
    fs::canonicalize(p).ok()
}

// ---- 演出台的预设 / 指令存储：工程目录下的 .moworkshop\presets.json（跨工程共用） ----

fn presets_path(app: &App) -> PathBuf {
    app.projects.join(".moworkshop").join("presets.json")
}

fn builtin_presets() -> Vec<Value> {
    vec![
        json!({
            "id": "interactive-duo-scene-20261217",
            "kind": "template",
            "name": "互动双人对话·左右轮换",
            "description": "双角色左右槽位，可自由换人、调位置和动作。配合互动指令模板使用。",
            "line": r#"<compose>:互动双人对话·左右轮换|150|{"版本":1,"帧率":30,"图层":[{"编号":1,"名称":"互动场景背景","类型":"场景","素材":"bg:hall","入点":0,"出点":150,"关键帧":[[0,960,540,100,0,100,"保持"]]},{"编号":2,"名称":"互动左侧角色槽","类型":"角色","素材":"liu-normal","入点":0,"出点":150,"关键帧":[[0,460,600,84,0,100,"保持"]]},{"编号":3,"名称":"互动右侧角色槽","类型":"角色","素材":"cui-normal","入点":0,"出点":150,"关键帧":[[0,1460,600,84,0,100,"保持"]]}]}"#,
            "builtin": true
        }),
        json!({
            "id": "interactive-duo-turn-20261217",
            "kind": "command",
            "name": "互动双人·交替发言",
            "description": "双人左右轮流发言；未发言角色压暗并后退。可修改弱化方式、退后距离和下沉距离。",
            "lines": ["<interactive>:mode=turn,weaken=dim,back=45,down=30"],
            "builtin": true
        }),
        json!({
            "id": "interactive-duo-host-20261217",
            "kind": "command",
            "name": "互动双人·主角固定",
            "description": "主角固定在主侧，其他角色轮换客席。请把 host=主角改成角色表里的真实名字；major 可选 left/right。",
            "lines": ["<interactive>:mode=host,host=主角,major=left,weaken=dim"],
            "builtin": true
        }),
        json!({
            "id": "interactive-duo-mirror-20261217",
            "kind": "command",
            "name": "互动双人·左侧镜像",
            "description": "翻转左侧立绘朝向；可将 side 改成 right 或 both。",
            "lines": ["<interactive>:mirror,side=left,flip=1"],
            "builtin": true
        }),
        json!({
            "id": "interactive-duo-clear-20261217",
            "kind": "command",
            "name": "互动双人·退出并清场",
            "description": "结束互动状态，让互动立绘退场。",
            "lines": ["<interactive>:clear"],
            "builtin": true
        }),
    ]
}

fn load_presets(app: &App) -> Vec<Value> {
    let text = fs::read_to_string(presets_path(app)).unwrap_or_default();
    let stored = serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| v.get("items").and_then(|i| i.as_array()).cloned())
        .unwrap_or_default();
    let mut items = builtin_presets();
    for mut item in stored {
        let id = item.get("id").and_then(Value::as_str);
        if let Some(existing) = items.iter_mut().find(|x| x.get("id").and_then(Value::as_str) == id) {
            item["builtin"] = Value::Bool(true);
            *existing = item;
        } else {
            items.push(item);
        }
    }
    items
}

fn save_presets(app: &App, items: &[Value]) -> Result<(), String> {
    let path = presets_path(app);
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    // 先写临时文件再改名：写一半断电也不会把存档写坏
    let tmp = path.with_extension("json.tmp");
    fs::write(
        &tmp,
        serde_json::to_vec_pretty(&json!({ "version": 1, "items": items })).unwrap_or_default(),
    )
    .map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// ffprobe：环境变量 MW_FFPROBE > 与 ffmpeg 同目录 > PATH
fn find_ffprobe() -> Option<PathBuf> {
    static FOUND: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    if let Some(p) = FOUND.get() {
        return Some(p.clone());
    }
    let p = detect_ffprobe()?;
    let _ = FOUND.set(p.clone());
    Some(p)
}

fn detect_ffprobe() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![];
    let explicit = std::env::var("MW_FFPROBE").unwrap_or_default();
    if !explicit.is_empty() {
        candidates.push(PathBuf::from(explicit));
    }
    if let Some(ffmpeg) = krender::find_ffmpeg() {
        if ffmpeg != Path::new("ffmpeg") {
            if let Some(dir) = ffmpeg.parent() {
                candidates.push(dir.join(if cfg!(windows) {
                    "ffprobe.exe"
                } else {
                    "ffprobe"
                }));
            }
        }
    }
    candidates.push(PathBuf::from("ffprobe"));
    candidates.into_iter().find(|p| {
        krender::media_command(p)
            .arg("-version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    })
}

/// 演出参数统一成文字：界面传来的可能是数字（300）也可能是文字（"300"），都按文字处理。
fn perf_params(value: Option<&Value>) -> std::collections::BTreeMap<String, String> {
    let mut out = std::collections::BTreeMap::new();
    if let Some(map) = value.and_then(|v| v.as_object()) {
        for (k, v) in map {
            let s = match v {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                Value::Bool(b) => {
                    if *b {
                        "1".into()
                    } else {
                        "0".into()
                    }
                }
                _ => continue,
            };
            out.insert(k.clone(), s);
        }
    }
    out
}

fn is_video_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "mp4" | "m4v" | "webm" | "mov" | "mkv"
    )
}

/// 工程目录里能直接用的视频文件（往下一两层找），给演出台和专业模式的「选视频」列出来。
/// 只认最近打开的工程目录；没有就返回空，让用户自己填路径。
fn list_videos(app: &App, limit: usize) -> Vec<Value> {
    let mut out = video_store::list(app, limit);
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
                if depth < 2 {
                    stack.push((p, depth + 1));
                }
            } else if is_video_file(&p) {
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
    out
}

fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || "-_.·".contains(c) {
                c
            } else {
                '-'
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches('-').to_string();
    if cleaned.trim_matches('.').is_empty() {
        "未命名工程".into()
    } else {
        cleaned.chars().take(64).collect()
    }
}

/// URL 百分号编码（用于下载链接里的中文文件名）
fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

// URL 百分号解码由原有 `url_decode` 提供

fn list_projects(dir: &Path) -> Vec<Value> {
    let mut out = vec![];
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            if !e.path().is_dir() || e.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let meta = fs::read_to_string(e.path().join("project.json"))
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok());
            let name = e.file_name().to_string_lossy().to_string();
            let updated = fs::metadata(e.path().join("project.json"))
                .ok()
                .and_then(|m| m.modified().ok())
                .map(|t| {
                    t.duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_secs())
                        .unwrap_or(0)
                })
                .unwrap_or(0);
            out.push(json!({
                "name": name,
                "title": meta.as_ref().and_then(|m| m.get("meta")).and_then(|m| m.get("name")).and_then(|v| v.as_str()).unwrap_or(&name),
                "updated": updated,
                "hasScript": e.path().join("script.rgl").exists(),
            }));
        }
    }
    out.sort_by(|a, b| {
        b["updated"]
            .as_u64()
            .unwrap_or(0)
            .cmp(&a["updated"].as_u64().unwrap_or(0))
    });
    out
}

fn save_project(dir: &Path, name: &str, doc: &ProjectDoc) -> Result<String, String> {
    let folder = dir.join(safe_name(name));
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    fs::write(folder.join("script.rgl"), &doc.rgl).map_err(|e| e.to_string())?;
    fs::write(folder.join("media.txt"), &doc.media).map_err(|e| e.to_string())?;
    fs::write(folder.join("characters.tsv"), &doc.chars).map_err(|e| e.to_string())?;
    let v = serde_json::to_vec_pretty(doc).map_err(|e| e.to_string())?;
    fs::write(folder.join("project.json"), v).map_err(|e| e.to_string())?;
    Ok(folder.to_string_lossy().to_string())
}

fn load_project(dir: &Path, name: &str) -> Result<ProjectDoc, String> {
    let folder = dir.join(safe_name(name));
    let text =
        fs::read_to_string(folder.join("project.json")).map_err(|_| "工程不存在".to_string())?;
    serde_json::from_str(&text).map_err(|e| format!("工程文件损坏：{}", e))
}

fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        if bytes[i] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[i]);
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------------- 助手（规则式，可离线） ----------------

fn assistant(msg: &str, doc: &ProjectDoc, line: usize) -> Value {
    let mut lines: Vec<String> = doc.rgl.lines().map(|s| s.to_string()).collect();
    let low = msg.to_lowercase();
    let has = |keys: &[&str]| keys.iter().any(|k| low.contains(k));
    let mut actions: Vec<String> = vec![];
    let reply: String;
    let insert_after = |lines: &mut Vec<String>, at: usize, text: String| {
        let idx = at.min(lines.len());
        lines.insert(idx, text);
    };
    let target = if line > 0 { line } else { lines.len() };
    let mut changed = true;

    if has(&["修复", "检查", "问题", "错误", "诊断"]) {
        let b = kernel_build(doc);
        let mut items = vec![];
        for e in b
            .diagnostics
            .errors
            .iter()
            .chain(b.diagnostics.warnings.iter())
        {
            items.push(format!("第{}行 · {}", e.line.unwrap_or(0), e.message));
        }
        if items.is_empty() {
            reply = "我检查过了，现在没有语法或资源问题。要不要我帮你加一段天气或镜头？".into();
        } else {
            reply = format!(
                "找到 {} 处可以处理的点：\n{}",
                items.len(),
                items
                    .iter()
                    .take(6)
                    .map(|s| format!("· {}", s))
                    .collect::<Vec<_>>()
                    .join("\n")
            );
            actions.push("点右上角「问题」可以逐条一键修复；也可以让我直接改。".into());
        }
        changed = false;
    } else if has(&["雨", "rain"]) {
        insert_after(&mut lines, target, "<weather>:rain=heavy".into());
        insert_after(&mut lines, target + 1, "<fx>:vignette=0.45".into());
        reply = "已加上暴雨和暗角。想更狠可以再加震屏。".into();
        actions.push("插入 <weather>:rain=heavy".into());
        actions.push("插入 <fx>:vignette=0.45".into());
    } else if has(&["雪", "snow"]) {
        insert_after(&mut lines, target, "<weather>:snow=light".into());
        reply = "加了一层小雪。雪夜适合配冷调，再加 <fx>:grade=cold 会更干净。".into();
        actions.push("插入 <weather>:snow=light".into());
    } else if has(&["雾", "fog"]) {
        insert_after(&mut lines, target, "<weather>:fog=light".into());
        reply = "加了一层薄雾，远景会开始发灰。".into();
        actions.push("插入 <weather>:fog=light".into());
    } else if has(&["推近", "推镜头", "拉近", "zoom", "镜头"]) {
        insert_after(&mut lines, target, "<camera>:push=1.15".into());
        reply = "镜头缓慢推近 1.15 倍，适合压情绪。恢复用 <camera>:reset。".into();
        actions.push("插入 <camera>:push=1.15".into());
    } else if has(&["震", "shake"]) {
        insert_after(&mut lines, target, "<camera>:shake=6".into());
        reply = "加了持续震屏。一次性冲击更适合用 <fx>:shake=12。".into();
        actions.push("插入 <camera>:shake=6".into());
    } else if has(&["暗角", "vignette"]) {
        insert_after(&mut lines, target, "<fx>:vignette=0.5".into());
        reply = "加了暗角，视线会自然收到画面中心。".into();
        actions.push("插入 <fx>:vignette=0.5".into());
    } else if has(&["闪白", "闪", "flash"]) {
        insert_after(&mut lines, target, "<fx>:flash=0.6".into());
        reply = "加了一次闪白。配合音效会更像雷击。".into();
        actions.push("插入 <fx>:flash=0.6".into());
    } else if has(&["快", "加速"]) {
        insert_after(&mut lines, 0, "<set:speech_speed>:260".into());
        reply = "把全片语速提到 260 字/分钟。单个角色可以在检查器里单独调。".into();
        actions.push("插入 <set:speech_speed>:260".into());
    } else if has(&["慢", "减速"]) {
        insert_after(&mut lines, 0, "<set:speech_speed>:180".into());
        reply = "把全片语速降到 180 字/分钟，停顿感会更强。".into();
        actions.push("插入 <set:speech_speed>:180".into());
    } else if has(&["标题", "章节"]) {
        insert_after(&mut lines, target, "#s 新章节".into());
        insert_after(&mut lines, target + 1, "<title>:新章节|90".into());
        reply = "在当前位置开了新章节并放了一张标题卡（90 帧）。".into();
        actions.push("插入章节标题".into());
    } else if has(&["旁白", "加一句", "写一句"]) {
        insert_after(&mut lines, target, "[KP]:（在这里写你的旁白）".into());
        reply = "插了一句旁白。选中它可以直接改文字。".into();
        actions.push("插入旁白".into());
    } else if has(&["删", "删除"]) {
        if target > 0 && target <= lines.len() {
            lines.remove(target - 1);
            reply = format!("删掉了第 {} 行。可以用 Ctrl+Z 撤销。", target);
            actions.push(format!("删除第 {} 行", target));
        } else {
            reply = "先选中一句台词，再说「删掉这句」。".into();
            changed = false;
        }
    } else if has(&["导出", "出片"]) {
        reply = "点右上角「导出」→「视频」。选整集、当前段或指定帧，MP4 可另存同名字幕；单张画面选 PNG。离线出片不会自动朗读，请先绑定配音。".into();
        changed = false;
    } else if has(&["mcp", "命令行", "cli"]) {
        reply = "命令行：moworkshop state / compile / export / render / serve / mcp。MCP 工具列表在顶栏「MCP」面板里，可直接试跑。".into();
        changed = false;
    } else if has(&["特效", "效果", "演出"]) {
        reply = "可用的现场特效：雨、雪、雾、浮尘、震屏、闪白、暗角、压暗、故障、调色；镜头支持推近、横移、持续震屏。右侧「加效果」可叠在任何一句上。".into();
        changed = false;
    } else {
        reply = "我可以帮你：加天气（雨/雪/雾）、推镜头、震屏、加暗角/闪白、改语速、插入旁白或章节、检查并修复问题。比如直接说「这里加暴雨」。".into();
        changed = false;
    }

    let new_rgl = lines.join("\n");
    let mut new_doc = doc.clone();
    new_doc.rgl = new_rgl.clone();
    let b = kernel_build(&new_doc);
    let really_changed = new_rgl != doc.rgl;
    json!({
        "ok": true,
        "reply": reply,
        "actions": actions,
        "changed": really_changed && changed,
        "patch": if really_changed && changed { json!({ "rgl": new_rgl }) } else { Value::Null },
        "preview": {
            "lines": b.timeline.stats.lines,
            "frames": b.timeline.total_frames,
            "diagnostics": b.diagnostics.errors.len() + b.diagnostics.warnings.len()
        },
        "suggestions": ["这里加暴雨", "镜头推近", "把语速改慢", "检查有没有问题", "开一个新章节"]
    })
}

// ---------------- MCP ----------------

mod mcp;
pub use mcp::Headless;
use mcp::{mcp_handle, mcp_tools};

#[cfg(test)]
mod path_tests {
    use super::*;

    #[test]
    fn bundled_interactive_duo_presets_are_usable() {
        let items = builtin_presets();
        assert_eq!(items.len(), 5);
        assert_eq!(items.iter().filter(|i| i["kind"] == "template").count(), 1);
        assert_eq!(items.iter().filter(|i| i["kind"] == "command").count(), 4);
        assert!(items.iter().all(|i| i["builtin"] == true));

        let template = items.iter().find(|i| i["kind"] == "template").unwrap();
        let line = template["line"].as_str().unwrap();
        let body = line.strip_prefix("<compose>:").unwrap();
        assert!(perf::composition(body).is_some(), "invalid bundled scene template");

        for command in items.iter().filter(|i| i["kind"] == "command") {
            let line = command["lines"][0].as_str().unwrap();
            assert!(!perf::parse_line(line).is_null(), "invalid bundled command: {line}");
        }
    }
    #[test]
    fn clean_user_path_strips_quotes_spaces_and_bidi_marks() {
        assert_eq!(
            clean_user_path(r#" "D:\跑团\朝夜之馆 2760367610\工程\朝夜之馆\朝夜之馆.rgpj" "#),
            r"D:\跑团\朝夜之馆 2760367610\工程\朝夜之馆\朝夜之馆.rgpj"
        );
        assert_eq!(
            clean_user_path("\u{202a}“D:\\跑团\\朝夜之馆 2760367610\\工程.rgpj”\u{feff}"),
            r"D:\跑团\朝夜之馆 2760367610\工程.rgpj"
        );
        assert_eq!(
            clean_user_path("  'D:/a b/c.rgpj'  "),
            "D:/a b/c.rgpj"
        );
    }

    #[test]
    fn rgpj_open_endpoint_accepts_quoted_chinese_path_with_spaces() {
        let base = std::env::temp_dir().join(format!("mw-rgpj-test-{}", std::process::id()));
        let dir = base.join("跑团").join("朝夜之馆 2760367610").join("工程").join("朝夜之馆");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("朝夜之馆.rgpj");
        let sample_rgpj = json!({
            "config": {"Name": "朝夜之馆", "Width": 1920, "Height": 1080, "frame_rate": 30},
            "media": {"static": {}},
            "charactor": {"static": {}, "dynamic": {}},
            "logfile": {"第一集": {"0": {"type": "wait", "time": 1.0}}}
        });
        fs::write(&file, serde_json::to_string(&sample_rgpj).unwrap()).unwrap();

        let app = Arc::new(App {
            frontend: base.clone(),
            projects: base.clone(),
            last: Mutex::new(None),
            asset_roots: Mutex::new(Vec::new()),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(None),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });
        let quoted = format!("\"{}\"", file.display());
        let (_st, _ct, body) = route_post("/api/rgpj/open", json!({"path": quoted, "inspectOnly": true}), &app);
        let res: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(res["ok"], true, "{res}");
        assert_eq!(res["episode"], "第一集");

        // 目录路径也能自动解析其中唯一 .rgpj
        let (_st2, _ct2, body2) = route_post("/api/rgpj/open", json!({"path": format!("\"{}\"", dir.display()), "inspectOnly": true}), &app);
        let res2: Value = serde_json::from_slice(&body2).unwrap();
        assert_eq!(res2["ok"], true, "{res2}");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn builtin_echo_assets_resolve_and_are_not_missing_in_relink() {
        let base = std::env::temp_dir().join(format!("mw-builtin-asset-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let frontend = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../frontend");
        let mut doc = kproject::sample_doc();
        doc.media = "主富文本 = RichText(sub_icon=['./assets/icon.png'])\n血条 = HPLabel(fg_path='./assets/heart.png',bg_path='./assets/heart_shape.png')".into();
        let app = Arc::new(App {
            frontend,
            projects: base.clone(),
            last: Mutex::new(Some(doc.clone())),
            asset_roots: Mutex::new(vec![base.clone()]),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(Some(base.clone())),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });
        let resolved = asset_target(&app, "./assets/icon.png").expect("内置 ./assets/icon.png 应能解析");
        assert!(resolved.is_file());
        let chk = relink::check(&app);
        assert_eq!(chk["missing"].as_array().map(|a| a.len()), Some(0), "不应把内置图标判成缺失：{chk}");
        let _ = fs::remove_dir_all(&base);
    }
}
