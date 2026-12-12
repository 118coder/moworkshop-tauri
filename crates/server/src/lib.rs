//! 摸工坊本地服务：纯标准库 HTTP。
//! 前端是独立静态站点，通过 JSON API 与内核通信（前后端分离，可直接换成 Tauri 壳）。
use moworkshop_kernel::{
    model::*, project as kproject, summary as kernel_summary, build as kernel_build,
    catalog as kernel_catalog, export as kexport, importer, media as kmedia, perf, render as krender, rgpj, syntax,
    boardcast as kboardcast,
};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use std::fs;

mod xlsx;
mod workshop;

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
    let _ = fs::create_dir_all(&projects);
    let app = Arc::new(App {
        frontend, projects, last: Mutex::new(None),
        asset_roots: Mutex::new(Vec::new()),
        current_root: Mutex::new(None),
        rgpj: Mutex::new(None),
        started: Instant::now(),
    });
    if let Some(p) = open {
        match import_and_register(&app, &p, None) {
            Ok(state) => println!("已载入回声工坊工程：{} · {}（{} 集）", p.display(), state.episode, state.episodes.len()),
            Err(e) => eprintln!("载入 .rgpj 失败，退回内置示例：{}", e),
        }
    }
    let listener = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(e) => { eprintln!("端口 {} 绑定失败：{}", port, e); std::process::exit(2); }
    };
    println!("摸工坊服务已启动");
    println!("  界面  http://127.0.0.1:{}", port);
    println!("  前端  {}", app.frontend.display());
    println!("  工程  {}", app.projects.display());
    for stream in listener.incoming() {
        match stream {
            Ok(s) => { let a = app.clone(); std::thread::spawn(move || { let _ = handle(s, a); }); }
            Err(e) => eprintln!("连接失败：{}", e),
        }
    }
}

fn import_and_register(app: &App, path: &Path, episode: Option<&str>) -> Result<RgpjState, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("读不到工程文件：{}", e))?;
    let imported = rgpj::import_rgpj(&text, &path.to_string_lossy(), episode)?;
    let mut roots = rgpj::asset_roots(Path::new(&imported.root));
    // 媒体里引用的绝对路径，把它们的父目录也纳入只读白名单（只针对本次打开的工程）
    if let Ok(media) = moworkshop_kernel::media::parse_media_def(&imported.doc.media) {
        for m in media {
            if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
                if Path::new(fp).is_absolute() {
                    if let Some(parent) = Path::new(fp).parent() { roots.push(parent.to_path_buf()); }
                }
            }
        }
    }
    if let Ok(mut guard) = app.asset_roots.lock() {
        for r in roots {
            let c = fs::canonicalize(&r).unwrap_or(r);
            if !guard.iter().any(|x| x == &c) { guard.push(c); }
        }
    }
    // 之后换过别的工程，`@/` 仍要指向最近打开的这个
    if let Ok(mut guard) = app.current_root.lock() {
        *guard = Some(fs::canonicalize(&imported.root).unwrap_or_else(|_| PathBuf::from(&imported.root)));
    }
    if let Ok(mut guard) = app.last.lock() { *guard = Some(imported.doc.clone()); }
    let state = RgpjState {
        source_path: imported.source_path.clone(),
        episode: imported.episode.clone(),
        episodes: imported.episodes.clone(),
    };
    if let Ok(mut guard) = app.rgpj.lock() { *guard = Some(state.clone()); }
    Ok(state)
}

fn handle(mut stream: TcpStream, app: Arc<App>) -> std::io::Result<()> {
    let mut buf = vec![0u8; 16384];
    let mut data = Vec::new();
    let n = stream.read(&mut buf)?;
    data.extend_from_slice(&buf[..n]);
    let header_end = find(&data, b"\r\n\r\n").unwrap_or(data.len());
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
            if k.eq_ignore_ascii_case("content-length") { content_len = v.trim().parse().unwrap_or(0); }
            // 视频播放器会带 Range 头分段取数据（拖进度条也靠它）
            if k.eq_ignore_ascii_case("range") { range = Some(v.trim().to_string()); }
        }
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
        return serve_asset_stream(&mut stream, &app, &raw_path, range.as_deref(), method == "HEAD");
    }

    let raw_body = if data.len() > header_end + 4 {
        data[header_end + 4..(header_end + 4 + content_len).min(data.len())].to_vec()
    } else { vec![] };

    let (status, mime, body) = if method == "OPTIONS" {
        (204, "text/plain", Vec::new())
    } else if method == "GET" || method == "HEAD" {
        route_get(&raw_path, &app)
    } else if method == "POST" {
        let v: Value = match serde_json::from_slice(&raw_body) {
            Ok(v) => v,
            Err(e) => return reply_json(&mut stream, 400, json!({ "ok": false, "error": { "code": "E_JSON", "message": format!("请求不是合法 JSON：{}", e) } })),
        };
        route_post(&raw_path, v, &app)
    } else {
        (405, "text/plain", b"method not allowed".to_vec())
    };

    let reason = match status { 200 => "OK", 204 => "No Content", 400 => "Bad Request", 404 => "Not Found", 500 => "Internal Server Error", _ => "OK" };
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
        if n == 0 { return None; }
        let start = len.saturating_sub(n);
        return if len == 0 { None } else { Some((start, len - 1)) };
    }
    let start: u64 = a.trim().parse().ok()?;
    if start >= len { return None; }
    let end = match b.trim().parse::<u64>() {
        Ok(e) => e.min(len - 1),
        Err(_) => len - 1,
    };
    if end < start { return None; }
    Some((start, end))
}

fn range_reply_head(status: u16, reason: &str, mime: &str, len: u64, content_range: String) -> String {
    format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nContent-Range: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type,Range\r\nAccess-Control-Expose-Headers: Content-Range,Accept-Ranges,Content-Length\r\nAccess-Control-Allow-Methods: GET,POST,OPTIONS\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, reason, mime, len, content_range
    )
}

/// 按扩展名给 MIME。音频和视频必须是正确的类型，浏览器的 <audio> / <video> 才肯播。
fn file_mime(path: &Path) -> String {
    match path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "png" => "image/png", "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp", "gif" => "image/gif", "svg" => "image/svg+xml",
        "woff2" => "font/woff2", "ico" => "image/x-icon",
        "wav" => "audio/wav", "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg", "m4a" => "audio/mp4",
        "flac" => "audio/flac", "aac" => "audio/aac",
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
fn serve_asset_stream(stream: &mut TcpStream, app: &App, raw_path: &str, range: Option<&str>, head_only: bool) -> std::io::Result<()> {
    let query = raw_path.split_once('?').map(|(_, q)| q).unwrap_or("");
    let raw = query.split('&').find_map(|kv| kv.strip_prefix("path=")).map(url_decode).unwrap_or_default();
    let target = match asset_target(app, &raw) {
        Ok(t) => t,
        Err((status, code, msg)) => {
            let body = serde_json::to_vec(&json!({ "ok": false, "error": { "code": code, "message": msg } })).unwrap_or_default();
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
            Some((s, e)) => (206u16, "Partial Content", Some(format!("bytes {}-{}/{}", s, e, len)), s, e - s + 1),
            None => {
                let _ = stream.write_all(range_reply_head(416, "Range Not Satisfiable", &mime, 0, format!("bytes */{}", len)).as_bytes());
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
    if head_only { return stream.flush(); }
    use std::io::{Seek, SeekFrom};
    if file.seek(SeekFrom::Start(start)).is_err() { return stream.flush(); }
    let mut limited = (&mut file).take(count);
    let mut chunk = vec![0u8; 262144];
    let mut left = count;
    while left > 0 {
        let want = chunk.len().min(left as usize);
        match limited.read(&mut chunk[..want]) {
            Ok(0) | Err(_) => break,
            Ok(k) => { stream.write_all(&chunk[..k])?; left -= k as u64; }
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

fn find(h: &[u8], n: &[u8]) -> Option<usize> { h.windows(n.len()).position(|w| w == n) }

fn json_ok(v: Value) -> (u16, &'static str, Vec<u8>) {
    (200, "application/json; charset=utf-8", serde_json::to_vec(&v).unwrap_or_default())
}
fn json_err(status: u16, code: &str, msg: impl Into<String>) -> (u16, &'static str, Vec<u8>) {
    let v = json!({ "ok": false, "error": { "code": code, "message": msg.into() } });
    (status, "application/json; charset=utf-8", serde_json::to_vec(&v).unwrap_or_default())
}

fn route_get(raw_path: &str, app: &App) -> (u16, &'static str, Vec<u8>) {
    let (path, query) = match raw_path.split_once('?') { Some((p, q)) => (p, q), None => (raw_path, "") };
    if path == "/api/health" {
        let secs = app.started.elapsed().as_secs();
        return json_ok(json!({ "ok": true, "app": APP_NAME, "version": APP_VERSION, "uptimeSec": secs }));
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
        let doc = app.last.lock().ok().and_then(|g| g.clone()).unwrap_or_else(kproject::sample_doc);
        let media = moworkshop_kernel::media::parse_media_def(&doc.media).unwrap_or_default();
        return json_ok(json!({ "ok": true, "count": media.len(), "media": media }));
    }
    if path == "/api/media/check" {
        // 官方 GUI_FileManager.check_project_media_exist 的服务端对应：
        // 逐个媒体检查 filepath / fontfile 是否真实存在，返回脱机清单。
        return json_ok(check_media_files(app));
    }
    if path == "/api/media/scan" {
        // 官方 RelocateFile.search_file_by_browse 的服务端对应：
        // 在用户选择的目录里递归按文件名匹配待重定位素材。
        let dir = query.split('&').find_map(|p| p.strip_prefix("dir=")).map(url_decode).unwrap_or_default();
        let names = query.split('&')
            .find_map(|p| p.strip_prefix("names="))
            .map(url_decode)
            .map(|s| s.split('|').filter(|x| !x.is_empty()).map(|x| x.to_string()).collect::<Vec<_>>())
            .unwrap_or_default();
        return json_ok(scan_media_dir(app, &dir, &names));
    }
    if path == "/api/media/export" {
        // Parity 验收用：把当前工程 media 文本「解析后再导出」，返回原版规则的规范文本。
        let doc = app.last.lock().ok().and_then(|g| g.clone()).unwrap_or_else(kproject::sample_doc);
        let (objs, _diag) = kmedia::parse_media_def_with_diags(&doc.media);
        let text = kmedia::export_media_def(&objs);
        return (200, "text/plain; charset=utf-8", text.into_bytes());
    }
    if path == "/api/pack/download" {
        // 下载已打包的工程 zip；name 为压缩包文件名（可带中文，已 URL 编码）
        let name = query.split('&')
            .find_map(|kv| kv.strip_prefix("name="))
            .map(url_decode)
            .unwrap_or_default();
        if name.is_empty() || name.contains("..") || name.contains('/') || name.contains('\\') {
            return json_err(400, "E_ARGS", "文件名不合法");
        }
        let f = app.projects.join(name);
        if !f.is_file() { return json_err(404, "E_NOT_FOUND", "压缩包不存在，请先执行打包"); }
        return serve_file(&f);
    }
    if path == "/api/bootstrap" {
        let doc = app.last.lock().ok().and_then(|g| g.clone()).unwrap_or_else(kproject::sample_doc);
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
        let raw = query.split('&').find_map(|p| p.strip_prefix("path=")).unwrap_or("");
        let decoded = url_decode(raw);
        return serve_asset(app, &decoded);
    }
    if path == "/api/episodes" {
        let state = app.rgpj.lock().ok().and_then(|g| g.clone());
        return json_ok(json!({ "ok": true, "episodes": state.as_ref().map(|s| s.episodes.clone()).unwrap_or_default(), "current": state.map(|s| s.episode) }));
    }
    if path == "/api/projects" {
        return json_ok(json!({ "ok": true, "projects": list_projects(&app.projects) }));
    }
    if path == "/api/project/load" {
        let name = query.split('&').find_map(|p| p.strip_prefix("name=")).unwrap_or("");
        let name = url_decode(name);
        return match load_project(&app.projects, &name) {
            Ok(doc) => json_ok(json!({ "ok": true, "doc": doc, "name": name })),
            Err(e) => json_err(404, "E_PROJECT_404", e),
        };
    }
    if path == "/api/catalog" { return json_ok(json!({ "ok": true, "catalog": kernel_catalog() })); }
    if path == "/api/perf/videos" {
        // 工程目录里现成的视频文件：演出台 / 专业模式选视频时列出来
        return json_ok(json!({ "ok": true, "videos": list_videos(app, 80) }));
    }
    if path == "/api/perf/catalog" {
        // 演出台用的整份效果目录（每个效果带「占多少帧、等不等」）+ 内置指令 + 用户存的预设 / 指令
        let cat = perf::catalog_json();
        return json_ok(json!({ "ok": true, "groups": cat["groups"], "effects": cat["effects"],
            "commands": perf::builtin_commands(), "items": load_presets(app) }));
    }
    if path == "/api/sample" { return json_ok(json!({ "ok": true, "doc": kproject::sample_doc() })); }
    if path == "/api/mcp/tools" { return json_ok(json!({ "ok": true, "tools": mcp_tools() })); }
    if path == "/" || path == "/index.html" {
        return serve_file(&app.frontend.join("index.html"));
    }
    let rel = path.trim_start_matches('/');
    let candidate = app.frontend.join(rel);
    match canonical(&candidate) {
        Some(p) if p.starts_with(canonical(&app.frontend).unwrap_or_else(|| app.frontend.clone())) => serve_file(&p),
        _ => (404, "text/plain; charset=utf-8", b"404 Not Found".to_vec()),
    }
}

fn route_post(raw_path: &str, req: Value, app: &App) -> (u16, &'static str, Vec<u8>) {
    let t0 = Instant::now();
    match raw_path.split('?').next().unwrap_or(raw_path) {
        "/api/compile" => {
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d,
                Err(e) => return json_err(400, "E_DOC", format!("工程文档结构不对：{}", e)),
            };
            let b = kernel_build(&doc);
            if let Ok(mut guard) = app.last.lock() { *guard = Some(doc.clone()); }
            json_ok(json!({
                "ok": true,
                "timeline": b.timeline,
                "summary": kernel_summary(&b),
                "diagnostics": b.diagnostics,
                "elapsedMs": t0.elapsed().as_secs_f64() * 1000.0,
            }))
        }
        "/api/export" => {
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d, Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            let format = req.get("format").and_then(|v| v.as_str()).unwrap_or("rgl");
            let compat = req.get("compat").and_then(|v| v.as_bool()).unwrap_or(false);
            // 三件套的「权威导出」：解析后再导出，保证导出=工程真实语义（与编译所见一致）。
            if format == "media" {
                let (objs, diag) = kmedia::parse_media_def_with_diags(&doc.media);
                let text = kmedia::export_media_def(&objs);
                return json_ok(json!({ "ok": true, "filename": format!("{}.媒体库.txt", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/plain; charset=utf-8", "bytes": text.len(), "diagnostics": diag }));
            }
            if format == "chars" {
                let text = match kmedia::parse_char_table_tsv(&doc.chars) {
                    Ok(t) => kmedia::export_char_table_tsv(&t),
                    Err(e) => return json_err(400, "E_CHARS", format!("角色表解析失败：{}", e)),
                };
                return json_ok(json!({ "ok": true, "filename": format!("{}.角色配置.tsv", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/tab-separated-values; charset=utf-8", "bytes": text.len() }));
            }
            if format == "rgl-echo" || format == "rgl-safe" {
                // 回声工坊剧本：回声工坊不认的行（演出扩展指令等）写成「# [摸工坊扩展] 原行」，
                // 回声工坊当普通注释，摸工坊重新导入时自动还原——来回不丢东西
                let b = kernel_build(&doc);
                let (_, diag) = syntax::parse_rgl_with_diags(&doc.rgl);
                let text = kexport::export_echo_safe_rgl(&b.project);
                let commented = text.lines().filter(|l| l.starts_with(kexport::ECHO_MARK)).count();
                return json_ok(json!({ "ok": true, "filename": format!("{}.rgl", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/plain; charset=utf-8", "bytes": text.len(), "diagnostics": diag,
                    "commented": commented }));
            }
            if format == "rgpj" {
                // 导出完整 .rgpj（不写盘，只回内容）；episode 缺省用当前集名
                let ep = req.get("episode").and_then(|v| v.as_str()).unwrap_or("剧本");
                let text = match rgpj::export_rgpj(&doc, None, ep) {
                    Ok(t) => t,
                    Err(e) => return json_err(422, "E_RGPJ_EXPORT", e),
                };
                return json_ok(json!({ "ok": true,
                    "filename": format!("{}.rgpj", safe_name(&doc.meta.name)),
                    "content": text, "mime": "application/json; charset=utf-8", "bytes": text.len() }));
            }
            let b = kernel_build(&doc);
            let (filename, content, mime) = match format {
                "rgl" => (format!("{}.rgl", safe_name(&b.project.meta.name)), kexport::export_rgl(&b.project, compat), "text/plain; charset=utf-8"),
                "srt" => (format!("{}.srt", safe_name(&b.project.meta.name)), kexport::export_srt(&b.timeline), "text/plain; charset=utf-8"),
                "csv" => (format!("{}-台词表.csv", safe_name(&b.project.meta.name)), kexport::export_transcript_csv(&b.timeline), "text/csv; charset=utf-8"),
                "json" => (format!("{}.mow.json", safe_name(&b.project.meta.name)), kexport::export_project_json(&doc, &b.project, &b.timeline).unwrap_or_default(), "application/json; charset=utf-8"),
                "manifest" => (format!("{}.manifest.json", safe_name(&b.project.meta.name)), kexport::export_manifest(&doc, &b.project, &b.timeline).unwrap_or_default(), "application/json; charset=utf-8"),
                "xml" | "premiere" => (format!("{}.xml", safe_name(&b.project.meta.name)), kexport::export_premiere_xml(&b.project, &b.timeline), "application/xml; charset=utf-8"),
                other => return json_err(400, "E_FORMAT", format!("不支持的导出格式：{}", other)),
            };
            let bytes = content.as_bytes().len();
            json_ok(json!({ "ok": true, "filename": filename, "content": content, "mime": mime, "bytes": bytes,
                "diagnostics": b.diagnostics, "stats": b.timeline.stats }))
        }
        "/api/frame-manifest" => {
            // 返回逐帧渲染清单（前端 Canvas 按它出帧）
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d, Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            let b = kernel_build(&doc);
            json_ok(json!({ "ok": true, "manifest": krender::frame_manifest(&b.timeline) }))
        }
        "/api/encode" => {
            // 把已渲染好的 PNG 序列用 ffmpeg 编码成 MP4（可混入音频）
            let output = req.get("output").and_then(|v| v.as_str()).unwrap_or("");
            let frame_dir = req.get("frameDir").and_then(|v| v.as_str()).unwrap_or("");
            if output.is_empty() || frame_dir.is_empty() {
                return json_err(400, "E_ARGS", "需要 output 与 frameDir 参数");
            }
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d, Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            let b = kernel_build(&doc);
            let spec = krender::ExportSpec {
                output: output.into(),
                ffmpeg: req.get("ffmpeg").and_then(|v| v.as_str()).unwrap_or("").into(),
                crf: req.get("crf").and_then(|v| v.as_u64()).unwrap_or(23) as u32,
                preset: req.get("preset").and_then(|v| v.as_str()).unwrap_or("medium").into(),
                transparent: req.get("transparent").and_then(|v| v.as_bool()).unwrap_or(false),
                audio_path: req.get("audioPath").and_then(|v| v.as_str()).map(|s| s.to_string()),
            };
            match krender::encode(&spec, &b.timeline, std::path::Path::new(frame_dir)) {
                Ok(_) => json_ok(json!({ "ok": true, "output": output, "elapsedMs": t0.elapsed().as_secs_f64() * 1000.0 })),
                Err(e) => json_err(500, "E_ENCODE", e.to_string()),
            }
        }
        "/api/video-to-mp4" => {
            // 接收前端 MediaRecorder 录制的 WebM(base64)，用 ffmpeg 转成 H.264 MP4 返回。
            // 前端无法直接写本地文件，故走 base64 通道；10 秒预览通常 < 10MB。
            use base64::Engine;
            let b64 = req.get("webm").and_then(|v| v.as_str()).unwrap_or("");
            if b64.is_empty() { return json_err(400, "E_ARGS", "缺少 webm 数据"); }
            let webm_bytes = match base64::engine::general_purpose::STANDARD.decode(b64) {
                Ok(b) if !b.is_empty() => b,
                _ => return json_err(400, "E_B64", "WebM 数据不是合法 base64"),
            };
            let Some(ffmpeg) = krender::find_ffmpeg() else {
                return json_err(500, "E_FFMPEG", "找不到 ffmpeg，无法转换为 MP4");
            };
            let tmp = std::env::temp_dir();
            let stem = format!("mw_export_{}_{}", std::process::id(), t0.elapsed().subsec_nanos());
            let in_path = tmp.join(format!("{}.webm", stem));
            let out_path = tmp.join(format!("{}.mp4", stem));
            if std::fs::write(&in_path, &webm_bytes).is_err() {
                return json_err(500, "E_IO", "写临时视频文件失败");
            }
            let output = Command::new(&ffmpeg)
                .args(["-y", "-i"])
                .arg(&in_path)
                .args(["-c:v", "libx264", "-crf", "23", "-preset", "veryfast",
                       "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k",
                       "-movflags", "+faststart"])
                .arg(&out_path)
                .output();
            let _ = std::fs::remove_file(&in_path);
            match output {
                Ok(o) if o.status.success() => {
                    match std::fs::read(&out_path) {
                        Ok(mp4) => {
                            let _ = std::fs::remove_file(&out_path);
                            use base64::Engine;
                            let encoded = base64::engine::general_purpose::STANDARD.encode(&mp4);
                            json_ok(json!({
                                "ok": true, "mp4": encoded, "mime": "video/mp4",
                                "bytes": mp4.len(), "elapsedMs": t0.elapsed().as_secs_f64() * 1000.0
                            }))
                        }
                        Err(e) => { let _ = std::fs::remove_file(&out_path); json_err(500, "E_IO", format!("读取 MP4 失败：{}", e)) }
                    }
                }
                Ok(o) => {
                    let _ = std::fs::remove_file(&out_path);
                    let err = String::from_utf8_lossy(&o.stderr);
                    json_err(500, "E_FFMPEG", format!("ffmpeg 转换失败：{}", err.chars().take(500).collect::<String>()))
                }
                Err(e) => json_err(500, "E_FFMPEG", format!("无法执行 ffmpeg：{}", e)),
            }
        }
        "/api/project/pack" => {
            // 把当前工程 + 它引用到的全部素材打包成一个 zip（按媒体类型分目录）
            use std::io::Write as IoWrite;
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d,
                Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            let b = kernel_build(&doc);
            let name = safe_name(&doc.meta.name);
            let pack_dir = app.projects.clone();
            let _ = fs::create_dir_all(&pack_dir);
            let zip_path = pack_dir.join(format!("{}-打包.zip", name));
            let media = moworkshop_kernel::media::parse_media_def(&doc.media).unwrap_or_default();

            let file = match fs::File::create(&zip_path) {
                Ok(f) => f,
                Err(e) => return json_err(500, "E_IO", format!("创建压缩包失败：{}", e)),
            };
            let mut zw = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);

            let mut manifest: Vec<Value> = Vec::new();
            let mut copied = 0usize;
            let mut skipped: Vec<String> = Vec::new();
            let mut used_names: std::collections::HashSet<String> = std::collections::HashSet::new();

            // 1) 工程本体
            let _ = zw.start_file("project/project.json", opts);
            let doc_json = serde_json::to_string_pretty(&doc).unwrap_or_default();
            let _ = zw.write_all(doc_json.as_bytes());
            let _ = zw.start_file("project/script.rgl", opts);
            let _ = zw.write_all(doc.rgl.as_bytes());
            let _ = zw.start_file("project/README.txt", opts);
            let readme = format!(
                "摸工坊工程打包\n工程名：{}\n剧本行数：{}\n素材数：{}\n\n目录说明：\n  project/  工程与剧本\n  media/<类型>/  按媒体类型归类的素材\n  media-index.json  素材名 → 包内路径\n",
                doc.meta.name, doc.rgl.lines().count(), media.len()
            );
            let _ = zw.write_all(readme.as_bytes());

            // 2) 素材：按类型分目录，重名自动加序号
            for m in &media {
                let Some(src) = m.s("filepath").or_else(|| m.s("image")) else { continue };
                let p = std::path::Path::new(src);
                if !p.is_file() { skipped.push(format!("{}（文件不存在）", src)); continue; }
                let type_dir = match m.media_type.as_str() {
                    "Background" => "背景",
                    "Animation" => "立绘",
                    "Bubble" => "气泡",
                    "Text" | "RichText" | "StrokeText" => "字体",
                    "Audio" => "音效",
                    "BGM" => "音乐",
                    "FreePos" => "位置",
                    _ => "其他",
                };
                let fname = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "unnamed".into());
                let mut rel = format!("media/{}/{}", type_dir, fname);
                let mut i = 2;
                while used_names.contains(&rel) {
                    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                    let ext = p.extension().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                    rel = if ext.is_empty() {
                        format!("media/{}/{}_{}", type_dir, stem, i)
                    } else {
                        format!("media/{}/{}_{}.{}", type_dir, stem, i, ext)
                    };
                    i += 1;
                }
                used_names.insert(rel.clone());
                let bytes = match fs::read(p) {
                    Ok(v) => v,
                    Err(e) => { skipped.push(format!("{}（读取失败：{}）", src, e)); continue; }
                };
                if zw.start_file(&rel, opts).is_ok() && zw.write_all(&bytes).is_ok() {
                    copied += 1;
                    manifest.push(json!({
                        "name": m.name, "type": m.media_type, "packed": rel, "source": src, "bytes": bytes.len()
                    }));
                } else {
                    skipped.push(format!("{}（写入压缩包失败）", src));
                }
            }

            // 3) 索引
            let _ = zw.start_file("media-index.json", opts);
            let man = serde_json::to_string_pretty(&json!({
                "project": doc.meta.name, "packed": copied, "skipped": skipped, "media": manifest
            })).unwrap_or_default();
            let _ = zw.write_all(man.as_bytes());
            if let Err(e) = zw.finish() { return json_err(500, "E_ZIP", format!("收尾失败：{}", e)); }

            let size = fs::metadata(&zip_path).map(|m| m.len()).unwrap_or(0);
            json_ok(json!({
                "ok": true,
                "name": format!("{}-打包.zip", name),
                "path": zip_path.to_string_lossy(),
                "bytes": size,
                "files": copied,
                "skipped": skipped,
                "downloadUrl": format!("/api/pack/download?name={}", urlencode(&format!("{}-打包.zip", name)))
            }))
        }
        "/api/workshop/list" => json_ok(workshop::list(&app.projects)),
        "/api/workshop/publish" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d, Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            let meta = req.get("meta").cloned().unwrap_or(json!({}));
            match workshop::publish(&app.projects, name, &doc, &meta) {
                Ok(v) => json_ok(v), Err(e) => json_err(400, "E_WORKSHOP", e),
            }
        }
        "/api/workshop/apply" => {
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            match workshop::apply(&app.projects, id) {
                Ok(v) => json_ok(v), Err(e) => json_err(404, "E_WORKSHOP", e),
            }
        }
        "/api/workshop/delete" => {
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            match workshop::remove(&app.projects, id) {
                Ok(v) => json_ok(v), Err(e) => json_err(400, "E_WORKSHOP", e),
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
                        let names = ct.as_ref().map(|c| c.rows.iter().map(|r| r.name.clone()).collect::<std::collections::BTreeSet<_>>()).unwrap_or_default();
                        json_ok(json!({ "ok": true, "chars": tsv, "charRows": names.len(), "charNames": names }))
                    }
                    Err(e) => json_err(400, "E_XLSX", e),
                };
            }
            if kind == "log" {
                let text = req.get("text").and_then(|v| v.as_str()).unwrap_or("");
                let fmt = req.get("format").and_then(|v| v.as_str()).unwrap_or("auto");
                let f = match fmt {
                    "qqexport" => importer::LogFormat::QQExport, "qqchannel" => importer::LogFormat::QQChannel,
                    "qqcopy" => importer::LogFormat::QQCopy, "sealdice" => importer::LogFormat::SealDiceRaw,
                    "plain" => importer::LogFormat::Plain, _ => importer::LogFormat::Auto,
                };
                return match importer::parse_log(text, f) {
                    Ok(lines) => {
                        let mut speakers: Vec<String> = lines.iter().map(|l| l.speaker.clone()).collect();
                        speakers.sort(); speakers.dedup();
                        json_ok(json!({ "ok": true, "lines": lines.len(), "speakers": speakers,
                            "rgl": importer::to_rgl(&lines), "chars": importer::to_char_table(&lines) }))
                    }
                    Err(e) => json_err(400, &e.code, e.message),
                };
            }
            let media = req.get("media").and_then(|v| v.as_str()).unwrap_or("");
            let chars = req.get("chars").and_then(|v| v.as_str()).unwrap_or("");
            // 「# [摸工坊扩展] xxx」是摸工坊导出时给回声工坊留的注释，这里自动还原成演出指令
            let (rgl, restored) = kexport::restore_rgl(req.get("rgl").and_then(|v| v.as_str()).unwrap_or(""));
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
            let ov: Overrides = serde_json::from_value(req.get("overrides").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            json_ok(json!({ "ok": true, "overrides": kproject::remap_overrides(old, new, &ov) }))
        }
        "/api/assistant" => {
            let msg = req.get("message").and_then(|v| v.as_str()).unwrap_or("");
            let doc: ProjectDoc = serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)).unwrap_or_default();
            let line = req.get("line").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            json_ok(assistant(msg, &doc, line))
        }
        "/api/rgpj/open" => {
            let path = req.get("path").and_then(|v| v.as_str()).map(PathBuf::from).or_else(|| {
                app.rgpj.lock().ok().and_then(|g| g.clone()).map(|s| PathBuf::from(s.source_path))
            });
            let Some(path) = path else { return json_err(400, "E_NO_PATH", "请提供 .rgpj 的完整路径"); };
            let ep = req.get("episode").and_then(|v| v.as_str());
            match import_and_register(app, &path, ep) {
                Ok(state) => {
                    let doc = app.last.lock().ok().and_then(|g| g.clone()).unwrap_or_default();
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
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d, Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            let state = app.rgpj.lock().ok().and_then(|g| g.clone());
            let src = req.get("path").and_then(|v| v.as_str()).map(|s| s.to_string())
                .or_else(|| state.as_ref().map(|s| s.source_path.clone()))
                .unwrap_or_default();
            if src.is_empty() {
                return json_err(400, "E_NO_RGPJ", "当前工程不是从 .rgpj 打开的，没有可写回的原文件路径");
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
            let episode = req.get("episode").and_then(|v| v.as_str()).map(|s| s.to_string())
                .or_else(|| state.as_ref().map(|s| s.episode.clone()))
                .unwrap_or_else(|| "剧本".to_string());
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
            let mut doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d, Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            let kind = req.get("kind").and_then(|v| v.as_str()).unwrap_or("media");
            let old = req.get("old").and_then(|v| v.as_str()).unwrap_or("");
            let new = req.get("new").and_then(|v| v.as_str()).unwrap_or("");
            let media_type = req.get("mediaType").and_then(|v| v.as_str()).unwrap_or("");
            let char_name = req.get("charName").and_then(|v| v.as_str()).unwrap_or("");
            if old.is_empty() { return json_err(400, "E_ARGS", "缺少 old（旧名字）"); }
            if new.is_empty() { return json_err(400, "E_ARGS", "缺少 new（新名字）"); }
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
                Ok(line) => json_ok(json!({ "ok": true, "line": line, "parsed": perf::parse_line(&line) })),
                Err(e) => json_err(400, "E_PERF_RENDER", e),
            }
        }
        "/api/perf/parse" => {
            // 剧本行 → 效果 + 参数（检查器用）；不是演出指令的行为 null
            let lines: Vec<String> = req.get("lines").and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .or_else(|| req.get("line").and_then(|v| v.as_str()).map(|s| vec![s.to_string()]))
                .unwrap_or_default();
            let items: Vec<Value> = lines.iter().map(|l| perf::parse_line(l).unwrap_or(Value::Null)).collect();
            json_ok(json!({ "ok": true, "items": items }))
        }
        "/api/perf/save" => {
            let mut item = req.get("item").cloned().unwrap_or(Value::Null);
            if !item.is_object() { return json_err(400, "E_ARGS", "缺少要保存的内容"); }
            let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if name.is_empty() { return json_err(400, "E_ARGS", "先给它起个名字"); }
            if let Some(s) = item.get("name").and_then(|v| v.as_str()).map(|s| s.to_string()) { item["name"] = Value::String(s.trim().to_string()); }
            let kind = item.get("kind").and_then(|v| v.as_str()).unwrap_or("preset").to_string();
            if kind == "command" {
                let n = item.get("lines").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
                if n == 0 { return json_err(400, "E_ARGS", "指令里至少要有一行剧本"); }
            } else if item.get("effectId").and_then(|v| v.as_str()).map(perf::find).is_none() {
                return json_err(400, "E_ARGS", "预设要对应效果目录里的一个效果");
            }
            let id = item.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string())
                .unwrap_or_else(|| format!("{}-{}", kind, std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_micros()).unwrap_or(0)));
            item["id"] = Value::String(id.clone());
            item["kind"] = Value::String(kind);
            if item.get("createdAt").is_none() { item["createdAt"] = json!(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)); }
            let mut items = load_presets(app);
            match items.iter_mut().find(|x| x.get("id").and_then(|v| v.as_str()) == Some(id.as_str())) {
                Some(slot) => { *slot = item.clone(); }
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
                Ok(()) => json_ok(json!({ "ok": true, "removed": before - items.len(), "items": items })),
                Err(e) => json_err(500, "E_IO", format!("删除失败：{}", e)),
            }
        }
        "/api/perf/probe" => {
            // 量一量视频多长（需要 ffprobe；没有就返回空，让界面按默认时长算）
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let fps = req.get("fps").and_then(|v| v.as_f64()).filter(|f| *f > 0.0).unwrap_or(30.0);
            let target = match asset_target(app, raw) { Ok(t) => t, Err((s, c, m)) => return json_err(s, c, m) };
            let probe = find_ffprobe();
            let seconds = probe.as_ref().and_then(|p| {
                Command::new(p).args(["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1"]).arg(&target).output().ok()
                    .filter(|o| o.status.success())
                    .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<f64>().ok())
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
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d, Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            match save_project(&app.projects, name, &doc) {
                Ok(path) => json_ok(json!({ "ok": true, "path": path, "name": safe_name(name) })),
                Err(e) => json_err(400, "E_PROJECT", e),
            }
        }
        "/api/project/delete" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let dir = app.projects.join(safe_name(name));
            if dir.exists() { let _ = fs::remove_dir_all(&dir); json_ok(json!({ "ok": true })) }
            else { json_err(404, "E_PROJECT_404", "工程不存在") }
        }
        "/api/fix" => {
            let doc: ProjectDoc = match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                Ok(d) => d, Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
            };
            let b = kernel_build(&doc);
            json_ok(json!({ "ok": b.diagnostics.errors.is_empty(), "summary": kernel_summary(&b), "diagnostics": b.diagnostics }))
        }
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
        .unwrap_or(0) + 8 * 3600;
    let days = secs.div_euclid(86400);
    let tod = secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    format!("{:04}{:02}{:02}-{:02}{:02}{:02}", y, m, d, tod / 3600, (tod % 3600) / 60, tod % 60)
}

/// Howard Hinnant 的 days→civil 算法（不引第三方日期库）
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as i64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn media_roots(app: &App) -> Vec<PathBuf> {
    app.asset_roots.lock().ok().map(|g| g.clone()).unwrap_or_default()
}

/// 按官方规则解析媒体路径：绝对路径原样；`@/x`、`./x`、`x` 都相对工程根。
fn resolve_media_path(raw: &str, roots: &[PathBuf]) -> PathBuf {
    let p = Path::new(raw);
    if p.is_absolute() { return p.to_path_buf(); }
    let base = roots.first().cloned()
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."));
    if let Some(rest) = raw.strip_prefix("@/") { return base.join(rest); }
    if let Some(rest) = raw.strip_prefix("./") { return base.join(rest); }
    base.join(raw)
}

/// 返回工程里所有脱机媒体。只有打开过真实工程（存在根目录）才检查，
/// 避免示例工程用相对路径时误报。
fn check_media_files(app: &App) -> Value {
    let roots = media_roots(app);
    let doc = app.last.lock().ok().and_then(|g| g.clone()).unwrap_or_else(kproject::sample_doc);
    let media = moworkshop_kernel::media::parse_media_def(&doc.media).unwrap_or_default();
    if roots.is_empty() {
        return json!({
            "ok": true, "checked": 0, "missing": [],
            "root": Value::Null, "skipped": "no-root"
        });
    }
    let mut missing = Vec::new();
    let mut checked = 0usize;
    for m in &media {
        let field = if m.args.contains_key("filepath") {
            "filepath"
        } else if m.args.contains_key("fontfile") {
            "fontfile"
        } else {
            continue;
        };
        let raw = m.s(field).unwrap_or("").trim();
        checked += 1;
        if raw.is_empty() || raw.eq_ignore_ascii_case("none")
            || raw.starts_with('$') || BUILTIN_MEDIA.contains(&raw) {
            continue;
        }
        let resolved = resolve_media_path(raw, &roots);
        if !resolved.is_file() {
            let file = resolved.file_name().and_then(|s| s.to_str()).unwrap_or(raw).to_string();
            missing.push(json!({
                "name": m.name,
                "path": raw.replace('\\', "/"),
                "file": file,
                "field": field,
                "resolved": resolved.to_string_lossy().replace('\\', "/")
            }));
        }
    }
    json!({
        "ok": true,
        "checked": checked,
        "missing": missing,
        "root": roots.first().map(|p| p.to_string_lossy().replace('\\', "/"))
    })
}

fn relativize_media(p: &Path, root: Option<&Path>) -> String {
    if let Some(r) = root {
        if let (Some(cp), Some(cr)) = (fs::canonicalize(p).ok(), fs::canonicalize(r).ok()) {
            if let Ok(rel) = cp.strip_prefix(&cr) {
                return format!("./{}", rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().replace('\\', "/")
}

/// 在指定目录里递归找与 names 同名的文件（Windows 下不区分大小写）。
/// 返回 { 小写文件名: { path, file } }，并把该目录加入只读根，方便随后预览。
fn scan_media_dir(app: &App, dir: &str, names: &[String]) -> Value {
    let dir = dir.trim();
    if dir.is_empty() {
        return json!({ "ok": false, "error": { "code": "E_DIR", "message": "请先选择要搜索的目录" } });
    }
    let base = PathBuf::from(dir);
    if !base.is_dir() {
        return json!({ "ok": false, "error": { "code": "E_DIR", "message": format!("目录不存在：{}", dir) } });
    }
    let wanted: std::collections::HashSet<String> =
        names.iter().map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).collect();
    if wanted.is_empty() {
        return json!({ "ok": true, "matches": {}, "found": 0, "scanned": 0 });
    }
    let root = media_roots(app).into_iter().next();
    let mut matches = serde_json::Map::new();
    let mut visited = 0usize;
    let mut stack = vec![base.clone()];
    while let Some(d) = stack.pop() {
        if visited > 60000 || matches.len() >= wanted.len() { break; }
        let rd = match fs::read_dir(&d) { Ok(r) => r, Err(_) => continue };
        for e in rd.flatten() {
            visited += 1;
            let p = e.path();
            let ft = match e.file_type() { Ok(t) => t, Err(_) => continue };
            if ft.is_dir() { stack.push(p); continue; }
            if !ft.is_file() { continue; }
            let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
            let key = fname.to_lowercase();
            if wanted.contains(&key) && !matches.contains_key(&key) {
                matches.insert(key, json!({
                    "path": relativize_media(&p, root.as_deref()),
                    "file": fname
                }));
                if matches.len() >= wanted.len() { break; }
            }
        }
    }
    if let Ok(canon) = fs::canonicalize(&base) {
        if let Ok(mut guard) = app.asset_roots.lock() {
            if !guard.iter().any(|x| x == &canon) { guard.push(canon); }
        }
    }
    json!({ "ok": true, "matches": matches, "found": matches.len(), "scanned": visited })
}

/// 把素材地址（`@/相对`、`./相对`、绝对路径、或工程目录下的相对路径）解成磁盘上的真实路径，
/// 并确认它在已打开工程的目录里。
fn asset_target(app: &App, raw: &str) -> Result<PathBuf, (u16, &'static str, String)> {
    let roots: Vec<PathBuf> = app.asset_roots.lock().ok().map(|g| g.clone()).unwrap_or_default();
    if roots.is_empty() { return Err((403, "E_NO_ROOT", "还没有打开过带素材的工程".into())); }
    // 相对路径按「最近打开的工程」算；没记录时退回第一个登记的目录
    let root = app.current_root.lock().ok().and_then(|g| g.clone()).unwrap_or_else(|| roots[0].clone());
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
    let canon = canonical(&target).ok_or_else(|| (404, "E_ASSET_404", format!("素材不存在：{}", target.display())))?;
    let allowed = roots.iter().any(|r| canon.starts_with(canonical(r).unwrap_or_else(|| r.clone())));
    if !allowed {
        return Err((403, "E_ASSET_DENIED", "这个路径不在已打开的工程目录里".into()));
    }
    Ok(canon)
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
            let mime: &'static str = match path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
                "html" => "text/html; charset=utf-8",
                "css" => "text/css; charset=utf-8",
                "js" | "mjs" => "application/javascript; charset=utf-8",
                "json" | "map" => "application/json; charset=utf-8",
                "png" => "image/png", "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp", "gif" => "image/gif", "svg" => "image/svg+xml",
                "woff2" => "font/woff2", "ico" => "image/x-icon",
                // 音频：浏览器 <audio> 需要正确 MIME，否则 octet-stream 会静默失败
                "wav" => "audio/wav", "mp3" => "audio/mpeg",
                "ogg" => "audio/ogg", "m4a" => "audio/mp4",
                "flac" => "audio/flac", "aac" => "audio/aac",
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

fn canonical(p: &Path) -> Option<PathBuf> { fs::canonicalize(p).ok() }

// ---- 演出台的预设 / 指令存储：工程目录下的 .moworkshop\presets.json（跨工程共用） ----

fn presets_path(app: &App) -> PathBuf { app.projects.join(".moworkshop").join("presets.json") }

fn load_presets(app: &App) -> Vec<Value> {
    let text = fs::read_to_string(presets_path(app)).unwrap_or_default();
    serde_json::from_str::<Value>(&text).ok()
        .and_then(|v| v.get("items").and_then(|i| i.as_array()).cloned())
        .unwrap_or_default()
}

fn save_presets(app: &App, items: &[Value]) -> Result<(), String> {
    let path = presets_path(app);
    if let Some(dir) = path.parent() { let _ = fs::create_dir_all(dir); }
    // 先写临时文件再改名：写一半断电也不会把存档写坏
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(&json!({ "version": 1, "items": items })).unwrap_or_default()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// ffprobe：环境变量 MW_FFPROBE > 与 ffmpeg 同目录 > PATH
fn find_ffprobe() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![];
    let explicit = std::env::var("MW_FFPROBE").unwrap_or_default();
    if !explicit.is_empty() { candidates.push(PathBuf::from(explicit)); }
    if let Some(ffmpeg) = krender::find_ffmpeg() {
        if ffmpeg != PathBuf::from("ffmpeg") {
            if let Some(dir) = ffmpeg.parent() {
                candidates.push(dir.join(if cfg!(windows) { "ffprobe.exe" } else { "ffprobe" }));
            }
        }
    }
    candidates.push(PathBuf::from("ffprobe"));
    candidates.into_iter().find(|p| {
        Command::new(p).arg("-version").output().map(|o| o.status.success()).unwrap_or(false)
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
                Value::Bool(b) => if *b { "1".into() } else { "0".into() },
                _ => continue,
            };
            out.insert(k.clone(), s);
        }
    }
    out
}

fn is_video_file(path: &Path) -> bool {
    matches!(path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase().as_str(), "mp4" | "m4v" | "webm" | "mov" | "mkv")
}

/// 工程目录里能直接用的视频文件（往下一两层找），给演出台和专业模式的「选视频」列出来。
/// 只认最近打开的工程目录；没有就返回空，让用户自己填路径。
fn list_videos(app: &App, limit: usize) -> Vec<Value> {
    let root = match app.current_root.lock().ok().and_then(|g| g.clone()) {
        Some(r) => r,
        None => return vec![],
    };
    let mut out: Vec<Value> = vec![];
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.clone(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        let entries = match fs::read_dir(&dir) { Ok(e) => e, Err(_) => continue };
        for entry in entries.flatten() {
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') { continue; }
            if p.is_dir() {
                if depth < 2 { stack.push((p, depth + 1)); }
            } else if is_video_file(&p) {
                let rel = p.strip_prefix(&root).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_else(|_| name.clone());
                let mb = entry.metadata().map(|m| m.len() as f64 / 1048576.0).unwrap_or(0.0);
                out.push(json!({ "path": format!("@/{}", rel), "name": name, "mb": (mb * 10.0).round() / 10.0 }));
                if out.len() >= limit { return out; }
            }
        }
    }
    out.sort_by(|a, b| a.get("name").and_then(|v| v.as_str()).unwrap_or("").cmp(b.get("name").and_then(|v| v.as_str()).unwrap_or("")));
    out
}

fn safe_name(name: &str) -> String {
    let cleaned: String = name.chars().map(|c| if c.is_alphanumeric() || "-_.·".contains(c) { c } else { '-' }).collect();
    let cleaned = cleaned.trim_matches('-').to_string();
    if cleaned.is_empty() { "未命名工程".into() } else { cleaned.chars().take(64).collect() }
}

/// URL 百分号编码（用于下载链接里的中文文件名）
fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(*b as char),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// URL 百分号解码由原有 `url_decode` 提供

fn list_projects(dir: &Path) -> Vec<Value> {
    let mut out = vec![];
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            if !e.path().is_dir() { continue; }
            let meta = fs::read_to_string(e.path().join("project.json")).ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok());
            let name = e.file_name().to_string_lossy().to_string();
            let updated = fs::metadata(e.path().join("project.json")).ok()
                .and_then(|m| m.modified().ok())
                .map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
                .unwrap_or(0);
            out.push(json!({
                "name": name,
                "title": meta.as_ref().and_then(|m| m.get("meta")).and_then(|m| m.get("name")).and_then(|v| v.as_str()).unwrap_or(&name),
                "updated": updated,
                "hasScript": e.path().join("script.rgl").exists(),
            }));
        }
    }
    out.sort_by(|a, b| b["updated"].as_u64().unwrap_or(0).cmp(&a["updated"].as_u64().unwrap_or(0)));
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
    let text = fs::read_to_string(folder.join("project.json")).map_err(|_| "工程不存在".to_string())?;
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
        if bytes[i] == b'+' { out.push(b' '); } else { out.push(bytes[i]); }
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
    let mut reply = String::new();
    let insert_after = |lines: &mut Vec<String>, at: usize, text: String| {
        let idx = at.min(lines.len());
        lines.insert(idx, text);
    };
    let target = if line > 0 { line } else { lines.len() };
    let mut changed = true;

    if has(&["修复", "检查", "问题", "错误", "诊断"]) {
        let b = kernel_build(doc);
        let mut items = vec![];
        for e in b.diagnostics.errors.iter().chain(b.diagnostics.warnings.iter()) {
            items.push(format!("第{}行 · {}", e.line.unwrap_or(0), e.message));
        }
        if items.is_empty() { reply = "我检查过了，现在没有语法或资源问题。要不要我帮你加一段天气或镜头？".into(); }
        else {
            reply = format!("找到 {} 处可以处理的点：\n{}", items.len(), items.iter().take(6).map(|s| format!("· {}", s)).collect::<Vec<_>>().join("\n"));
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
        } else { reply = "先选中一句台词，再说「删掉这句」。".into(); changed = false; }
    } else if has(&["导出", "出片"]) {
        reply = "点右上角「导出」即可。视频导出走渲染清单；演示版还能直接在浏览器里录一段 WebM。".into();
        changed = false;
    } else if has(&["mcp", "命令行", "cli"]) {
        reply = "命令行：moworkshop compile / export / serve / mcp。MCP 工具列表在顶栏「MCP」面板里，可直接试跑。".into();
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

fn mcp_tools() -> Vec<Value> {
    let tool = |name: &str, desc: &str, props: Value, required: Value| json!({
        "name": name, "description": desc,
        "inputSchema": { "type": "object", "properties": props, "required": required }
    });
    vec![
        tool("moworkshop_get_project", "读取当前工程（剧本、媒体定义、角色表、覆盖层）", json!({}), json!([])),
        tool("moworkshop_get_script", "只读取剧本原文", json!({}), json!([])),
        tool("moworkshop_compile", "编译工程，返回时间轴、章节、统计与诊断", json!({ "doc": { "type": "object", "description": "可选：完整工程；省略则用最近的工程" } }), json!([])),
        tool("moworkshop_validate", "校验剧本能否编译、是否存在缺失资源", json!({}), json!([])),
        tool("moworkshop_list_characters", "列出角色与可用差分", json!({}), json!([])),
        tool("moworkshop_list_media", "列出媒体对象（背景/气泡/立绘/音乐…）", json!({}), json!([])),
        tool("moworkshop_list_diagnostics", "列出当前所有问题与行号", json!({}), json!([])),
        tool("moworkshop_insert_line", "在指定行后插入一句 .rgl（台词、天气、镜头均可）", json!({ "afterLine": { "type": "integer" }, "text": { "type": "string" } }), json!(["text"])),
        tool("moworkshop_replace_line", "替换某一行的原文", json!({ "line": { "type": "integer" }, "text": { "type": "string" } }), json!(["line", "text"])),
        tool("moworkshop_delete_line", "删除某一行", json!({ "line": { "type": "integer" } }), json!(["line"])),
        tool("moworkshop_set_override", "给某行设置覆盖参数（时长/效果/气泡/透明度）", json!({ "line": { "type": "integer" }, "override": { "type": "object" } }), json!(["line", "override"])),
        tool("moworkshop_add_fx", "给某行叠加一个演出效果", json!({ "line": { "type": "integer" }, "kind": { "type": "string" }, "amount": { "type": "number" } }), json!(["line", "kind"])),
        tool("moworkshop_export", "导出 rgl / srt / csv / manifest / json", json!({ "format": { "type": "string" }, "compat": { "type": "boolean" } }), json!(["format"])),
        tool("moworkshop_save_project", "保存工程到本地 projects 目录", json!({ "name": { "type": "string" } }), json!(["name"])),
    ]
}

fn text_result(text: impl Into<String>) -> Value {
    json!({ "content": [{ "type": "text", "text": text.into() }] })
}

fn mcp_handle(req: Value, app: &App) -> Value {
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or(json!({}));
    let out: Result<Value, String> = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": { "tools": {}, "resources": {}, "prompts": {} },
            "serverInfo": { "name": "moworkshop", "version": APP_VERSION }
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": mcp_tools() })),
        "resources/list" => Ok(json!({ "resources": [
            { "uri": "moworkshop://script", "name": "剧本原文", "mimeType": "text/plain" },
            { "uri": "moworkshop://timeline", "name": "时间轴 JSON", "mimeType": "application/json" },
            { "uri": "moworkshop://diagnostics", "name": "诊断清单", "mimeType": "application/json" }
        ]})),
        "resources/read" => {
            let uri = params.get("uri").and_then(|v| v.as_str()).unwrap_or("");
            let doc = app.last.lock().ok().and_then(|g| g.clone()).unwrap_or_else(kproject::sample_doc);
            let b = kernel_build(&doc);
            let text = match uri {
                "moworkshop://script" => doc.rgl.clone(),
                "moworkshop://timeline" => serde_json::to_string_pretty(&b.timeline).unwrap_or_default(),
                "moworkshop://diagnostics" => serde_json::to_string_pretty(&b.diagnostics).unwrap_or_default(),
                _ => return json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32602, "message": "未知资源" } }),
            };
            Ok(json!({ "contents": [{ "uri": uri, "mimeType": "application/json", "text": text }] }))
        }
        "prompts/list" => Ok(json!({ "prompts": [
            { "name": "write_scene", "description": "写一场 3 分钟以内的悬疑戏，可直接落入 .rgl" },
            { "name": "fix_all", "description": "逐条解释并修复诊断" },
            { "name": "add_effects", "description": "给当前段落加镜头与天气，增强演出" }
        ]})),
        "tools/call" => mcp_call(&params, app),
        other => Err(format!("不支持的方法：{}", other)),
    };
    match out {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err(msg) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": msg } }),
    }
}

fn mcp_call(params: &Value, app: &App) -> Result<Value, String> {
    let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
    let args = params.get("arguments").cloned().unwrap_or(json!({}));
    let mut doc = app.last.lock().ok().and_then(|g| g.clone()).unwrap_or_else(kproject::sample_doc);
    let arg_line = |key: &str| args.get(key).and_then(|v| v.as_u64()).unwrap_or(0) as usize;

    match name {
        "moworkshop_get_project" => Ok(text_result(serde_json::to_string_pretty(&doc).unwrap_or_default())),
        "moworkshop_get_script" => Ok(text_result(doc.rgl.clone())),
        "moworkshop_compile" | "moworkshop_validate" => {
            if let Some(v) = args.get("doc") { if let Ok(d) = serde_json::from_value::<ProjectDoc>(v.clone()) { doc = d; } }
            let b = kernel_build(&doc);
            let ok = b.diagnostics.errors.is_empty();
            let payload = if name.ends_with("compile") {
                json!({ "ok": ok, "stats": b.timeline.stats, "chapters": b.timeline.chapters, "timeline": b.timeline, "diagnostics": b.diagnostics })
            } else {
                json!({ "ok": ok, "stats": b.timeline.stats, "chapters": b.timeline.chapters, "diagnostics": b.diagnostics })
            };
            Ok(text_result(serde_json::to_string_pretty(&payload).unwrap_or_default()))
        }
        "moworkshop_list_characters" => {
            let b = kernel_build(&doc);
            let mut names: Vec<String> = b.project.characters.rows.iter().map(|r| r.name.clone()).collect();
            names.sort(); names.dedup();
            let chars: Vec<Value> = names.iter().map(|n| json!({
                "name": n, "variants": b.project.characters.variants(n), "portraits": doc.portraits.get(n)
            })).collect();
            Ok(text_result(serde_json::to_string_pretty(&chars).unwrap_or_default()))
        }
        "moworkshop_list_media" => {
            let b = kernel_build(&doc);
            let list: Vec<Value> = b.project.media.iter().map(|m| json!({
                "name": m.name, "type": m.media_type, "args": m.args
            })).collect();
            Ok(text_result(serde_json::to_string_pretty(&list).unwrap_or_default()))
        }
        "moworkshop_list_diagnostics" => {
            let b = kernel_build(&doc);
            Ok(text_result(serde_json::to_string_pretty(&b.diagnostics).unwrap_or_default()))
        }
        "moworkshop_insert_line" => {
            let text = args.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let mut lines: Vec<String> = doc.rgl.lines().map(|s| s.to_string()).collect();
            let at = arg_line("afterLine").min(lines.len());
            lines.insert(at, text);
            doc.rgl = lines.join("\n");
            if let Ok(mut g) = app.last.lock() { *g = Some(doc.clone()); }
            Ok(text_result(format!("已插入到第 {} 行后。\n{}", at, compile_brief(&doc))))
        }
        "moworkshop_replace_line" => {
            let line = arg_line("line");
            let text = args.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let mut lines: Vec<String> = doc.rgl.lines().map(|s| s.to_string()).collect();
            if line == 0 || line > lines.len() { return Err("line 超出范围".into()); }
            lines[line - 1] = text;
            doc.rgl = lines.join("\n");
            if let Ok(mut g) = app.last.lock() { *g = Some(doc.clone()); }
            Ok(text_result(format!("已替换第 {} 行。\n{}", line, compile_brief(&doc))))
        }
        "moworkshop_delete_line" => {
            let line = arg_line("line");
            let mut lines: Vec<String> = doc.rgl.lines().map(|s| s.to_string()).collect();
            if line == 0 || line > lines.len() { return Err("line 超出范围".into()); }
            lines.remove(line - 1);
            doc.rgl = lines.join("\n");
            if let Ok(mut g) = app.last.lock() { *g = Some(doc.clone()); }
            Ok(text_result(format!("已删除第 {} 行。\n{}", line, compile_brief(&doc))))
        }
        "moworkshop_set_override" => {
            let line = arg_line("line");
            let ov = args.get("override").cloned().unwrap_or(json!({}));
            let parsed: LineOverride = serde_json::from_value(ov).map_err(|e| e.to_string())?;
            doc.overrides.lines.insert(line.to_string(), parsed);
            if let Ok(mut g) = app.last.lock() { *g = Some(doc.clone()); }
            Ok(text_result(format!("第 {} 行覆盖参数已更新。", line)))
        }
        "moworkshop_add_fx" => {
            let line = arg_line("line");
            let kind = args.get("kind").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let amount = args.get("amount").and_then(|v| v.as_f64()).unwrap_or(1.0);
            let e = doc.overrides.lines.entry(line.to_string()).or_default();
            e.fx.push(FxSpec { kind: kind.clone(), amount, color: None });
            if let Ok(mut g) = app.last.lock() { *g = Some(doc.clone()); }
            Ok(text_result(format!("第 {} 行叠加了效果 {}（{}）。", line, kind, amount)))
        }
        "moworkshop_export" => {
            let format = args.get("format").and_then(|v| v.as_str()).unwrap_or("rgl");
            let compat = args.get("compat").and_then(|v| v.as_bool()).unwrap_or(false);
            let b = kernel_build(&doc);
            let content = match format {
                "srt" => kexport::export_srt(&b.timeline),
                "csv" => kexport::export_transcript_csv(&b.timeline),
                "manifest" => kexport::export_manifest(&doc, &b.project, &b.timeline).unwrap_or_default(),
                "json" => kexport::export_project_json(&doc, &b.project, &b.timeline).unwrap_or_default(),
                "rgl-echo" => kexport::export_echo_safe_rgl(&b.project),
                _ => kexport::export_rgl(&b.project, compat),
            };
            Ok(text_result(content))
        }
        "moworkshop_save_project" => {
            let name = args.get("name").and_then(|v| v.as_str()).unwrap_or(&doc.meta.name);
            let path = save_project(&app.projects, name, &doc)?;
            Ok(text_result(format!("已保存：{}", path)))
        }
        other => Err(format!("未知工具：{}", other)),
    }
}

fn compile_brief(doc: &ProjectDoc) -> String {
    let b = kernel_build(doc);
    format!("现在 {} 行、{} 段、{} 秒；问题 {} 个。",
        b.timeline.stats.lines, b.timeline.stats.segments, b.timeline.stats.seconds.round(),
        b.diagnostics.errors.len() + b.diagnostics.warnings.len())
}
