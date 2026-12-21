//! 诊断日志 HTTP 路由：前端运行日志汇总、读取本地服务日志、导出诊断日志文件。
use super::super::super::*;

pub(crate) fn owns(path: &str) -> bool {
    matches!(
        path,
        "/api/logs/client" | "/api/logs/read" | "/api/logs/export"
    )
}

pub(crate) fn handle(path: &str, req: &Value, app: &App) -> (u16, &'static str, Vec<u8>) {
    match path {
        "/api/logs/client" => {
            let entries = req
                .get("entries")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut count = 0usize;
            for entry in entries.iter().take(200) {
                if let Some(text) = entry.as_str() {
                    if text.trim().is_empty() {
                        continue;
                    }
                    logging::log_event(app, "INFO", "ui", text);
                    count += 1;
                    continue;
                }
                let level = match entry.get("level").and_then(Value::as_str).unwrap_or("info") {
                    "error" => "ERROR",
                    "warn" => "WARN",
                    "debug" => "DEBUG",
                    _ => "INFO",
                };
                let cat = entry
                    .get("cat")
                    .or_else(|| entry.get("category"))
                    .and_then(Value::as_str)
                    .unwrap_or("ui");
                let msg = entry.get("msg").and_then(Value::as_str).unwrap_or("");
                let detail = entry
                    .get("detail")
                    .filter(|v| !v.is_null())
                    .map(|v| {
                        v.as_str()
                            .map(str::to_string)
                            .unwrap_or_else(|| v.to_string())
                            .chars()
                            .take(1200)
                            .collect::<String>()
                    })
                    .unwrap_or_default();
                let client_ts = entry
                    .get("ts")
                    .and_then(Value::as_str)
                    .map(|s| format!(" @{s}"))
                    .unwrap_or_default();
                let combined = if detail.is_empty() {
                    format!("{msg}{client_ts}")
                } else {
                    format!("{msg} | {detail}{client_ts}")
                };
                if combined.trim().is_empty() {
                    continue;
                }
                logging::log_event(app, level, &format!("ui:{cat}"), combined);
                count += 1;
            }
            json_ok(json!({ "ok": true, "count": count }))
        }
        "/api/logs/read" => {
            let tail = req
                .get("tail")
                .and_then(Value::as_u64)
                .unwrap_or(800)
                .clamp(20, 3000) as usize;
            let (file, lines, text) = logging::read_recent(app, tail);
            json_ok(json!({
                "ok": true,
                "dir": logging::logs_dir(app).to_string_lossy(),
                "file": file.to_string_lossy(),
                "count": lines.len(),
                "lines": lines,
                "text": text,
            }))
        }
        "/api/logs/export" => {
            let ui_text = req
                .get("uiText")
                .and_then(Value::as_str)
                .unwrap_or("");
            if ui_text.len() > 4 * 1024 * 1024 {
                return json_err(400, "E_LOG_SIZE", "前端日志过大，无法导出");
            }
            let meta = req.get("meta").cloned().unwrap_or(json!({}));
            match logging::export_diagnostic(app, ui_text, &meta) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(500, "E_LOG_EXPORT", e),
            }
        }
        _ => json_err(404, "E_API_404", "未知接口"),
    }
}

