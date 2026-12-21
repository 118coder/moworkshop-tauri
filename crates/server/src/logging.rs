//! 本地诊断日志：前端运行日志汇总、服务端运行日志落盘、一键导出诊断日志。
use super::*;
use std::io::Write;
use std::sync::Mutex;

static LOG_LOCK: Mutex<()> = Mutex::new(());

struct LocalNow {
    date: String,
    timestamp: String,
    stamp: String,
}

fn local_now() -> LocalNow {
    #[cfg(windows)]
    {
        #[allow(dead_code)]
        #[repr(C)]
        struct SystemTime {
            year: u16,
            month: u16,
            day_of_week: u16,
            day: u16,
            hour: u16,
            minute: u16,
            second: u16,
            milliseconds: u16,
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GetLocalTime(lp_system_time: *mut SystemTime);
        }
        let mut st = SystemTime {
            year: 0,
            month: 0,
            day_of_week: 0,
            day: 0,
            hour: 0,
            minute: 0,
            second: 0,
            milliseconds: 0,
        };
        unsafe {
            GetLocalTime(&mut st);
        }
        LocalNow {
            date: format!("{:04}{:02}{:02}", st.year, st.month, st.day),
            timestamp: format!(
                "{:04}-{:02}-{:02} {:02}:{:02}:{:02}.{:03}",
                st.year, st.month, st.day, st.hour, st.minute, st.second, st.milliseconds
            ),
            stamp: format!(
                "{:04}{:02}{:02}-{:02}{:02}{:02}",
                st.year, st.month, st.day, st.hour, st.minute, st.second
            ),
        }
    }
    #[cfg(not(windows))]
    {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        let secs = now.as_secs();
        let millis = now.subsec_millis();
        let days = (secs / 86400) as i64;
        let rem = secs % 86400;
        let z = days + 719468;
        let era = if z >= 0 { z } else { z - 146096 } / 146097;
        let doe = (z - era * 146097) as u64;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        let y = yoe as i64 + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let y = y + if m <= 2 { 1 } else { 0 };
        let hour = rem / 3600;
        let minute = (rem % 3600) / 60;
        let second = rem % 60;
        LocalNow {
            date: format!("{y:04}{m:02}{d:02}"),
            timestamp: format!(
                "{y:04}-{m:02}-{d:02} {hour:02}:{minute:02}:{second:02}.{millis:03}"
            ),
            stamp: format!("{y:04}{m:02}{d:02}-{hour:02}{minute:02}{second:02}"),
        }
    }
}

fn one_line(raw: &str, max_chars: usize) -> String {
    let text = raw
        .replace('\r', "")
        .replace('\n', " | ")
        .replace('\t', " ");
    text.chars().take(max_chars).collect()
}

pub(crate) fn logs_dir(app: &App) -> PathBuf {
    app.projects.join(".moworkshop").join("logs")
}

fn log_file(dir: &Path, date: &str) -> PathBuf {
    dir.join(format!("runtime-{date}.log"))
}

pub(crate) fn log_event(app: &App, level: &str, category: &str, message: impl AsRef<str>) {
    let Ok(_guard) = LOG_LOCK.lock() else {
        return;
    };
    let now = local_now();
    let dir = logs_dir(app);
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = log_file(&dir, &now.date);
    if fs::metadata(&path).is_ok_and(|m| m.len() > 8 * 1024 * 1024) {
        let old = dir.join(format!("runtime-{}.1.log", now.date));
        let _ = fs::remove_file(&old);
        let _ = fs::rename(&path, &old);
    }
    let line = format!(
        "[{}] [{}] [{}] {}\n",
        now.timestamp,
        level.to_ascii_uppercase(),
        one_line(category, 48),
        one_line(message.as_ref(), 4000)
    );
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = file.write_all(line.as_bytes());
        let _ = file.flush();
    }
}

fn newest_runtime_file(dir: &Path) -> Option<PathBuf> {
    let mut files: Vec<(String, PathBuf)> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let path = entry.path();
            (name.starts_with("runtime-") && name.ends_with(".log")).then_some((name, path))
        })
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files.into_iter().next().map(|(_, p)| p)
}

pub(crate) fn read_recent(app: &App, tail: usize) -> (PathBuf, Vec<String>, String) {
    let dir = logs_dir(app);
    let today = log_file(&dir, &local_now().date);
    let file = if today.is_file() {
        today
    } else {
        newest_runtime_file(&dir).unwrap_or(today)
    };
    let text = fs::read_to_string(&file).unwrap_or_default();
    let all: Vec<String> = text.lines().map(str::to_string).collect();
    let start = all.len().saturating_sub(tail);
    let lines: Vec<String> = all[start..].to_vec();
    let text = lines.join("\n");
    (file, lines, text)
}

pub(crate) fn export_diagnostic(
    app: &App,
    ui_text: &str,
    meta: &Value,
) -> Result<Value, String> {
    let now = local_now();
    let dir = logs_dir(app);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建日志目录：{e}"))?;
    let (_, server_lines, server_text) = read_recent(app, 5000);
    let ui_clean = one_line_multiline(ui_text, 800_000);
    let server_clean = server_text.chars().take(800_000).collect::<String>();
    let meta_text = serde_json::to_string_pretty(meta).unwrap_or_else(|_| "{}".to_string());
    let filename = format!("诊断日志-{}.log", now.stamp);
    let path = dir.join(&filename);
    let platform = format!("{} {}", std::env::consts::OS, std::env::consts::ARCH);
    let content = format!(
        "摸工坊诊断日志\n导出时间：{}\n版本：{}\n运行环境：{}\n\n===== 前端信息 =====\n{}\n\n===== 前端运行日志 =====\n{}\n\n===== 本地服务日志 =====\n{}\n",
        now.timestamp,
        APP_VERSION,
        platform,
        meta_text,
        ui_clean,
        server_clean
    );
    fs::write(&path, &content).map_err(|e| format!("写入诊断日志失败：{e}"))?;
    log_event(
        app,
        "INFO",
        "logs",
        format!("诊断日志已导出：{}（服务端 {} 行）", path.display(), server_lines.len()),
    );
    Ok(json!({
        "ok": true,
        "path": path.to_string_lossy(),
        "filename": filename,
        "content": content,
    }))
}

fn one_line_multiline(raw: &str, max_chars: usize) -> String {
    raw.replace('\r', "")
        .chars()
        .take(max_chars)
        .collect::<String>()
}
