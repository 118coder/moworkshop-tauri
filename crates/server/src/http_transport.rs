//! HTTP 连接处理、Range 分片流式发送与 JSON 响应辅助。
use super::{asset_target, route_get_logged, route_post, url_decode, video_store, App};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::sync::Arc;


pub(crate) fn handle(mut stream: TcpStream, app: Arc<App>) -> std::io::Result<()> {
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(15)));
    let mut leftover = Vec::<u8>::new();
    let mut buf = vec![0u8; 16384];
    for _req_idx in 0..64 {
        let keep_alive = match handle_one(&mut stream, &app, &mut leftover, &mut buf) {
            Ok(k) => k,
            Err(e) => return Err(e),
        };
        if !keep_alive {
            break;
        }
    }
    Ok(())
}

fn handle_one(
    stream: &mut TcpStream,
    app: &App,
    leftover: &mut Vec<u8>,
    buf: &mut [u8],
) -> std::io::Result<bool> {
    let mut data = std::mem::take(leftover);
    if data.is_empty() {
        let n = match stream.read(buf) {
            Ok(0) => return Ok(false),
            Ok(n) => n,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock
                        | std::io::ErrorKind::TimedOut
                        | std::io::ErrorKind::ConnectionReset
                        | std::io::ErrorKind::ConnectionAborted
                ) =>
            {
                return Ok(false);
            }
            Err(e) => return Err(e),
        };
        data.extend_from_slice(&buf[..n]);
    }
    let header_end = loop {
        if let Some(end) = find(&data, b"\r\n\r\n") {
            break end;
        }
        if data.len() > 32768 {
            return Ok(false);
        }
        let n = stream.read(buf)?;
        if n == 0 {
            return Ok(false);
        }
        data.extend_from_slice(&buf[..n]);
    };
    let head = String::from_utf8_lossy(&data[..header_end]).to_string();
    let mut lines = head.lines();
    let req = lines.next().unwrap_or("");
    let mut it = req.split_whitespace();
    let method = it.next().unwrap_or("GET").to_string();
    let raw_path = it.next().unwrap_or("/").to_string();
    let version = it.next().unwrap_or("HTTP/1.1");
    let mut content_len = 0usize;
    let mut range: Option<String> = None;
    let mut conn_hdr = "";
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse().unwrap_or(0);
            }
            // 视频播放器会带 Range 头分段取数据（拖进度条也靠它）
            if k.eq_ignore_ascii_case("range") {
                range = Some(v.trim().to_string());
            }
            if k.eq_ignore_ascii_case("connection") {
                conn_hdr = v.trim();
            }
        }
    }
    let want_keep = if conn_hdr.eq_ignore_ascii_case("close") {
        false
    } else if conn_hdr.eq_ignore_ascii_case("keep-alive") {
        true
    } else {
        version == "HTTP/1.1"
    };
    if method == "POST"
        && (raw_path.starts_with("/api/perf/upload-video?")
            || raw_path.starts_with("/api/perf/upload-texture?")
            || raw_path.starts_with("/api/media/upload?"))
    {
        let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(120)));
        video_store::upload(
            app,
            stream,
            &head,
            &raw_path,
            content_len,
            &data[header_end + 4..],
        )?;
        return Ok(false);
    }
    const MAX_HTTP_BODY: usize = 128 * 1024 * 1024;
    let Some(expected_len) = header_end
        .checked_add(4)
        .and_then(|n| content_len.min(MAX_HTTP_BODY).checked_add(n))
    else {
        reply_json(
            stream,
            400,
            json!({"ok":false,"error":{"code":"E_BODY","message":"invalid Content-Length"}}),
        )?;
        return Ok(false);
    };
    if content_len > MAX_HTTP_BODY {
        reply_json(
            stream,
            413,
            json!({"ok":false,"error":{"code":"E_BODY_LIMIT","message":"request body too large"}}),
        )?;
        return Ok(false);
    }
    while data.len() < expected_len {
        match stream.read(buf) {
            Ok(0) => break,
            Ok(k) => data.extend_from_slice(&buf[..k]),
            Err(_) => break,
        }
    }
    if data.len() > expected_len {
        *leftover = data[expected_len..].to_vec();
    }

    // 素材一律流式发送：带 Range 头就只发那一段（视频拖进度条靠它），否则发整个文件。
    // 都直接从磁盘边读边发，长视频不会把内存撑爆。
    if (method == "GET" || method == "HEAD") && raw_path.starts_with("/api/asset") {
        serve_asset_stream(stream, app, &raw_path, range.as_deref(), method == "HEAD")?;
        return Ok(false);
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
            reply_json(
                stream,
                403,
                json!({"ok":false,"error":{"code":"E_ORIGIN","message":"请从本机工作台发起操作"}}),
            )?;
            return Ok(false);
        }
        route_get_logged(&raw_path, app)
    } else if method == "POST" {
        if raw_path.split('?').next() == Some("/api/rig/spine/decode-skel") {
            if !check_origin() {
                reply_json(
                    stream,
                    403,
                    json!({"ok":false,"error":{"code":"E_ORIGIN","message":"请从本机工作台发起操作"}}),
                )?;
                return Ok(false);
            }
            if raw_body.len() > 32 * 1024 * 1024 {
                reply_json(
                    stream,
                    413,
                    json!({"ok":false,"error":{"code":"E_SKEL_LIMIT","message":"二进制骨骼文件超过 32 MB"}}),
                )?;
                return Ok(false);
            }
            let version = raw_path
                .split_once('?')
                .map(|(_, q)| q)
                .and_then(|q| q.split('&').find_map(|kv| kv.strip_prefix("version=")))
                .map(url_decode)
                .unwrap_or_default();
            return match moworkshop_kernel::rig_spine::decode_legacy_skel(&raw_body, &version) {
                Ok(value) => {
                    reply_json(stream, 200, json!({"ok":true,"value":value}))?;
                    Ok(false)
                }
                Err(message) => {
                    reply_json(
                        stream,
                        400,
                        json!({"ok":false,"error":{"code":"E_SKEL","message":message}}),
                    )?;
                    Ok(false)
                }
            };
        }
        let v: Value = match serde_json::from_slice(&raw_body) {
            Ok(v) => v,
            Err(e) => {
                reply_json(
                    stream,
                    400,
                    json!({ "ok": false, "error": { "code": "E_JSON", "message": format!("请求不是合法 JSON：{}", e) } }),
                )?;
                return Ok(false);
            }
        };
        if (matches!(
            raw_path.split('?').next(),
            Some("/api/movie" | "/api/media/relink" | "/api/dialog/pick" | "/api/audio/convert" | "/api/ai/models" | "/api/ai/chat" | "/api/perf/rename-video" | "/api/perf/delete-video" | "/api/perf/video-key" | "/api/media/file-rename" | "/api/media/file-delete" | "/api/fs/list" | "/api/fs/preview")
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
            reply_json(
                stream,
                403,
                json!({"ok":false,"error":{"code":"E_ORIGIN","message":"请从本机工作台发起操作"}}),
            )?;
            return Ok(false);
        }
        route_post(&raw_path, v, app)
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
    let conn_out = if want_keep { "keep-alive" } else { "close" };
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Methods: GET,POST,OPTIONS\r\nCache-Control: no-store\r\nConnection: {}\r\n\r\n",
        status, reason, mime, body.len(), conn_out
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(&body)?;
    stream.flush()?;
    Ok(want_keep)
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
        "m4a" | "m4b" => "audio/mp4",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        "opus" => "audio/ogg",
        "wma" => "audio/x-ms-wma",
        "aiff" | "aif" => "audio/aiff",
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
pub(crate) fn serve_asset_stream(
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

pub(crate) fn reply_json(stream: &mut TcpStream, status: u16, v: Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(&v).unwrap_or_default();
    let head = format!(
        "HTTP/1.1 {} OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(&body)?;
    stream.flush()
}

pub(crate) fn find(h: &[u8], n: &[u8]) -> Option<usize> {
    h.windows(n.len()).position(|w| w == n)
}

pub(crate) fn json_ok(v: Value) -> (u16, &'static str, Vec<u8>) {
    (
        200,
        "application/json; charset=utf-8",
        serde_json::to_vec(&v).unwrap_or_default(),
    )
}
pub(crate) fn json_err(status: u16, code: &str, msg: impl Into<String>) -> (u16, &'static str, Vec<u8>) {
    let v = json!({ "ok": false, "error": { "code": code, "message": msg.into() } });
    (
        status,
        "application/json; charset=utf-8",
        serde_json::to_vec(&v).unwrap_or_default(),
    )
}

pub(crate) fn api_error_detail(body: &[u8]) -> String {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| {
            let err = &v["error"];
            let code = err["code"].as_str().unwrap_or("");
            let msg = err["message"]
                .as_str()
                .or_else(|| v["message"].as_str())
                .unwrap_or("");
            if code.is_empty() && msg.is_empty() {
                None
            } else {
                Some(format!(" · {code}: {msg}"))
            }
        })
        .unwrap_or_default()
        .chars()
        .take(600)
        .collect()
}
