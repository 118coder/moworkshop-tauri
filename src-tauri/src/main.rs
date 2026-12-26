//! 唯一的桌面宿主。服务与原生 WebView 在同一进程，关闭窗口即停止服务。
#![windows_subsystem = "windows"]

use std::{net::TcpListener, path::PathBuf};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

mod updater;
#[cfg(feature = "embedded-frontend")]
mod embedded;

use tauri_plugin_dialog::DialogExt;

/// 把原生筛选器字符串（`名称 (*.png;*.jpg)|*.png;*.jpg|所有文件 (*.*)|*.*`）解析成 rfd 所需的扩展名列表。
fn filter_groups(raw: &str) -> Vec<(String, Vec<String>)> {
    let parts: Vec<&str> = raw.split('|').collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < parts.len() {
        let name = parts[i].trim();
        let mut exts: Vec<String> = Vec::new();
        for pat in parts[i + 1].split(';') {
            let p = pat.trim();
            if p == "*.*" || p == "*" {
                exts.clear();
                exts.push("*".to_string());
                break;
            }
            if let Some(ext) = p.strip_prefix("*.") {
                let ext = ext.trim_start_matches('.');
                if !ext.is_empty() {
                    exts.push(ext.to_string());
                }
            }
        }
        if !name.is_empty() && !exts.is_empty() {
            out.push((name.to_string(), exts));
        }
        i += 2;
    }
    out
}

/// 弹出系统原生文件选择框（资源管理器），返回选中的绝对路径。
/// 运行在 Tauri 宿主进程内（rfd/IFileOpenDialog），毫秒级打开，不再每次启动 PowerShell。
/// `kind`: image | audio | font | any；`multiple`: 是否多选。
#[tauri::command]
async fn pick_files(
    app: tauri::AppHandle,
    kind: String,
    multiple: bool,
    title: Option<String>,
    filter: Option<String>,
    initial_dir: Option<String>,
    default_name: Option<String>,
) -> Vec<String> {
    // app.dialog().file() 本身就是 FileDialogBuilder，无需 begin()。
    // 官方推荐：在 #[tauri::command] async fn 里用 blocking_* 版本（运行于阻塞线程池）。
    let mut b = app.dialog().file();
    let fallback_title = match kind.as_str() {
        "image" => "选择图片",
        "audio" => "选择音频",
        "font" => "选择字体",
        _ => "选择文件",
    };
    b = b.set_title(
        title
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| fallback_title.to_string()),
    );
    let groups = filter
        .as_deref()
        .map(filter_groups)
        .unwrap_or_default();
    if !groups.is_empty() {
        for (name, exts) in &groups {
            let refs: Vec<&str> = exts.iter().map(String::as_str).collect();
            b = b.add_filter(name.clone(), &refs);
        }
    } else {
        b = match kind.as_str() {
            "image" => b.add_filter("图片", &["png", "jpg", "jpeg", "webp", "gif", "bmp"]),
            "audio" => b.add_filter(
                "音频",
                &[
                    "mp3", "wav", "flac", "ogg", "m4a", "m4b", "aac", "opus", "wma", "aiff", "aif",
                ],
            ),
            "font" => b.add_filter("字体", &["ttf", "otf", "ttc"]),
            _ => b,
        };
    }
    if let Some(raw) = initial_dir.filter(|s| !s.trim().is_empty()) {
        let cleaned = raw.trim().trim_matches('"');
        let p = PathBuf::from(cleaned);
        let target = if p.is_dir() {
            Some(p)
        } else if p.is_file() {
            p.parent().map(|pp| pp.to_path_buf())
        } else {
            p.parent().filter(|pp| pp.is_dir()).map(|pp| pp.to_path_buf())
        };
        if let Some(dir) = target {
            b = b.set_directory(dir);
        }
    }
    if let Some(name) = default_name.filter(|s| !s.trim().is_empty()) {
        b = b.set_file_name(name.trim());
    }
    let paths: Vec<PathBuf> = if kind == "dir" {
        b.blocking_pick_folder()
            .and_then(|p| p.into_path().ok()).into_iter().collect()
    } else if multiple {
        b.blocking_pick_files().unwrap_or_default()
            .into_iter().filter_map(|p| p.into_path().ok()).collect()
    } else {
        b.blocking_pick_file()
            .and_then(|p| p.into_path().ok()).into_iter().collect()
    };
    paths.into_iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

/// 弹出系统原生「另存为」对话框，返回用户选中的绝对路径；取消返回 None。
#[tauri::command]
async fn pick_save_file(
    app: tauri::AppHandle,
    title: Option<String>,
    filter: Option<String>,
    initial_dir: Option<String>,
    default_name: Option<String>,
) -> Option<String> {
    let mut b = app.dialog().file();
    b = b.set_title(
        title
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "保存文件".to_string()),
    );
    let groups = filter
        .as_deref()
        .map(filter_groups)
        .unwrap_or_default();
    if !groups.is_empty() {
        for (name, exts) in &groups {
            let refs: Vec<&str> = exts.iter().map(String::as_str).collect();
            b = b.add_filter(name.clone(), &refs);
        }
    }
    if let Some(raw) = initial_dir.filter(|s| !s.trim().is_empty()) {
        let cleaned = raw.trim().trim_matches('"');
        let p = PathBuf::from(cleaned);
        let target = if p.is_dir() {
            Some(p)
        } else if p.is_file() {
            p.parent().map(|pp| pp.to_path_buf())
        } else {
            p.parent().filter(|pp| pp.is_dir()).map(|pp| pp.to_path_buf())
        };
        if let Some(dir) = target {
            b = b.set_directory(dir);
        }
    }
    if let Some(name) = default_name.filter(|s| !s.trim().is_empty()) {
        b = b.set_file_name(name.trim());
    }
    b.blocking_save_file()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

/// 检查是否有新版本（只读，不下载，放到阻塞线程池避免卡住桌面界面）。
#[tauri::command]
async fn update_check() -> updater::UpdateInfo {
    match tauri::async_runtime::spawn_blocking(updater::check).await {
        Ok(info) => info,
        Err(e) => updater::UpdateInfo {
            current: updater::current_version(),
            latest: String::new(),
            has_update: false,
            notes: String::new(),
            install_kind: updater::detect_install_kind(),
            available: false,
            asset_name: None,
            asset_size: None,
            error: Some(format!("检查更新任务异常: {e}")),
        },
    }
}

/// 下载当前版本更新并准备自替换；返回后前端应提示即将重启，由宿主退出触发更新器。
#[tauri::command]
async fn update_install() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(updater::install)
        .await
        .map_err(|e| format!("更新任务异常: {e}"))?
}

/// 退出应用（更新器脚本在进程退出后完成替换与重启）。
#[tauri::command]
async fn update_quit(app: tauri::AppHandle) { app.exit(0); }

/// 当前产品版本 / 运行形态。
#[tauri::command]
fn update_state() -> serde_json::Value {
    serde_json::json!({
        "version": updater::current_version(),
        "installKind": updater::detect_install_kind(),
    })
}

struct InstanceSlot {
    index: usize,
    _lock: Option<std::fs::File>,
}

#[cfg(windows)]
fn try_lock_exclusive(path: &std::path::Path) -> Option<std::fs::File> {
    use std::os::windows::fs::OpenOptionsExt;
    std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .open(path)
        .ok()
}

#[cfg(not(windows))]
fn try_lock_exclusive(path: &std::path::Path) -> Option<std::fs::File> {
    std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(path)
        .ok()
}

/// 为每个并发桌面实例分配独立锁与 WebView2 数据目录（允许真正多开，互不抢锁）。
/// 首个实例复用 `.webview` 以保留既有设置/缓存；第 2+ 实例使用 `.webview-slots/instance-N`。
fn acquire_instance_slot(data: &std::path::Path, smoke: bool) -> (InstanceSlot, PathBuf) {
    if smoke {
        let slots = data.join(".webview-selfcheck");
        let _ = std::fs::create_dir_all(&slots);
        let dir = slots.join(format!("pid-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        for n in 1..=32 {
            let lock_path = slots.join(format!("slot-{n}.lock"));
            if let Some(f) = try_lock_exclusive(&lock_path) {
                return (
                    InstanceSlot { index: n, _lock: Some(f) },
                    dir,
                );
            }
        }
        return (InstanceSlot { index: 1, _lock: None }, dir);
    }
    let slots = data.join(".webview-slots");
    let _ = std::fs::create_dir_all(&slots);
    for n in 1..=64 {
        let lock_path = slots.join(format!("slot-{n}.lock"));
        if let Some(f) = try_lock_exclusive(&lock_path) {
            let dir = if n == 1 {
                data.join(".webview")
            } else {
                slots.join(format!("instance-{n}"))
            };
            let _ = std::fs::create_dir_all(&dir);
            return (InstanceSlot { index: n, _lock: Some(f) }, dir);
        }
    }
    let fallback = slots.join(format!("pid-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&fallback);
    (InstanceSlot { index: 1, _lock: None }, fallback)
}

fn main() {
    let smoke = std::env::args().any(|a| a == "--self-check");
    let smoke_out = std::env::args_os()
        .skip_while(|a| a != "--self-check-out")
        .nth(1)
        .map(PathBuf::from);
    // 已移除单实例插件限制，支持程序多开；tauri-plugin-single-instance 暂留 Cargo.toml 以保持 --locked 锁文件兼容。
    let result = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![update_check, update_install, update_quit, update_state, pick_files, pick_save_file])
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let exe = std::env::current_exe()?;
            let dir = exe.parent().ok_or("无法定位程序目录")?;
            let resource = app.path().resource_dir()?;
            // 单文件版把工程与内嵌前端缓存都放在本机应用数据目录，exe 旁边不产生任何附属文件夹。
            let mut data = {
                #[cfg(feature = "embedded-frontend")]
                { app.path().app_local_data_dir()? }
                #[cfg(not(feature = "embedded-frontend"))]
                { dir.to_owned() }
            };
            #[cfg(feature = "embedded-frontend")]
            let cache = data.join("cache");
            #[cfg(feature = "embedded-frontend")]
            let frontend = embedded::ensure_frontend(&cache)?;
            // 单文件版自带 ffmpeg/ffprobe：首次启动解压到缓存，无需玩家安装或配置 PATH。
            #[cfg(feature = "embedded-frontend")]
            let tools = embedded::ensure_tools(&cache)?;
            #[cfg(not(feature = "embedded-frontend"))]
            let frontend = [dir.join("frontend"), resource.join("frontend"), resource.join("_up_/frontend"),
                dir.join("../frontend"), PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../frontend")]
                .into_iter().find(|p| p.join("index.html").is_file()).ok_or("找不到 frontend/index.html")?;
            // 随包内置的 FFmpeg：单文件版在缓存目录，便携版在 exe 同级，安装包在 Tauri resources。
            // 在启动服务线程前写入环境变量，服务端与内核的所有 ffmpeg/ffprobe 调用都会优先用它。
            let mut tool_dirs = vec![
                dir.to_path_buf(),
                dir.join("resources"),
                resource.clone(),
                resource.join("resources"),
                resource.join("_up_/resources"),
                resource.join("_up_"),
            ];
            #[cfg(feature = "embedded-frontend")]
            tool_dirs.insert(0, tools);
            for (env_name, file_name) in [("MW_FFMPEG", "ffmpeg.exe"), ("MW_FFPROBE", "ffprobe.exe")] {
                if std::env::var_os(env_name).is_none() {
                    if let Some(p) = tool_dirs.iter().map(|d| d.join(file_name)).find(|p| p.is_file()) {
                        std::env::set_var(env_name, p);
                    }
                }
            }
            if std::fs::create_dir_all(data.join("projects")).is_err()
                || std::fs::create_dir_all(data.join(".webview")).is_err() {
                data = app.path().app_local_data_dir()?;
            }
            let (slot, webview_dir) = acquire_instance_slot(&data, smoke);
            let slot_index = slot.index;
            // 仅首个运行中的实例清理旧更新临时目录，避免多开时误删另一实例正在下载的更新包。
            if slot_index == 1 && !smoke {
                updater::cleanup();
            }
            app.manage(std::sync::Mutex::new(slot));
            let projects = data.join("projects");
            std::fs::create_dir_all(&projects)?;
            let open = std::env::args_os().skip_while(|a| a != "--open").nth(1).map(PathBuf::from);
            // 首个实例优先绑定固定端口 18786（保留同源 localStorage）；后续多开实例自动分配独立空闲端口。
            let listener = TcpListener::bind(("127.0.0.1", 18786))
                .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))?;
            let port = listener.local_addr()?.port();
            std::thread::spawn(move || moworkshop_server::run_on(listener, frontend, projects, open));
            let url = tauri::Url::parse(&format!("http://127.0.0.1:{port}/?desktop=1&tauri=1"))?;
            let title = if slot_index == 1 {
                "摸工坊".to_string()
            } else {
                format!("摸工坊 · 实例 {slot_index}")
            };
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title(title).inner_size(1480.0, 880.0).min_inner_size(900.0, 560.0)
                .decorations(false).shadow(true).resizable(true).center().visible(!smoke).focused(!smoke)
                .data_directory(webview_dir)
                .disable_drag_drop_handler() // 使用网页的拖入预告与 HTML5 文件队列
                .on_navigation(move |url| url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(port))
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            if smoke {
                // 只在专用自检进程执行，不显示窗口、不编辑或保存项目。
                let path = smoke_out.clone().unwrap_or_else(|| data.join("window-check.txt"));
                builder = builder.on_document_title_changed(|window, value| { if value == "MW_UI_READY" { let _=window.set_title(&value); } }).on_page_load(move |w, event| {
                    if event.event() == tauri::webview::PageLoadEvent::Finished {
                        let w = w.clone(); let path = path.clone();
                        std::thread::spawn(move || {
                            let _ = w.eval("{const check=setInterval(()=>{if(window.MW && MW.Rules?.ready && (MW.S?.tl || MW.Home?.active) && MW.Composer && MW.Atelier && document.querySelector('canvas')){clearInterval(check);document.title='MW_UI_READY'}},100)}");
                            for _ in 0..200 {
                                std::thread::sleep(std::time::Duration::from_millis(150));
                                if w.title().unwrap_or_default() == "MW_UI_READY" { break; }
                            }
                            let ffmpeg = std::env::var("MW_FFMPEG").unwrap_or_default();
                            let ffprobe = std::env::var("MW_FFPROBE").unwrap_or_default();
                            let _ = std::fs::write(path, format!(
                                "{} | windows={} | port={port} | ffmpeg={ffmpeg} | ffprobe={ffprobe}",
                                w.title().unwrap_or_default(),
                                w.app_handle().webview_windows().len()
                            ));
                            w.app_handle().exit(0);
                        });
                    }
                });
            }
            let window = builder.build()?;
            if !smoke {
                if let Some(monitor) = window.current_monitor()? {
                    let s = monitor.size().to_logical::<f64>(monitor.scale_factor());
                    if s.width < 1500.0 || s.height < 960.0 { let _ = window.maximize(); }
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(e) = result {
        if let Ok(exe) = std::env::current_exe() {
            let _ = std::fs::write(
                exe.with_file_name("启动异常.txt"),
                format!("摸工坊无法启动：{e}"),
            );
        }
    }
}

