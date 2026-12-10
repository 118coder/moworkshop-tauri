//! 摸工坊 Tauri 2 桌面应用。
//!
//! 架构（方案 B）：Tauri 只做 WebView2 原生窗口壳；在同一个进程里启动
//! moworkshop-server 的本地 HTTP 服务，窗口加载 http://127.0.0.1:<port>。
//! 这样前端零改动即可复用全部 API（工程导入 / 编译 / MCP / AI / 导出）。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::Manager;

const DEFAULT_RGJ: &str = "D:/跑团/无限开拓地带/工程/无限开拓地带 .rgpj";

fn first_existing(cands: &[PathBuf]) -> Option<PathBuf> {
    cands.iter().find(|p| p.exists()).cloned()
}

/// 找到前端目录：安装包内是从 bundle 资源释放的 resource_dir/frontend；
/// 开发时是工程根 frontend。
fn find_frontend(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut cands = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        cands.push(res.join("frontend"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            cands.push(dir.join("frontend"));
            cands.push(dir.join("../frontend"));
        }
    }
    cands.push(PathBuf::from("frontend"));
    first_existing(&cands)
}

/// 工程保存目录：优先 exe 同级（E 盘绿色版），不可写再回退应用数据目录。
fn find_projects(app: &tauri::AppHandle) -> PathBuf {
    let mut cands = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            cands.push(dir.join("../projects"));
            cands.push(dir.join("projects"));
        }
    }
    if let Some(p) = first_existing(&cands) {
        return p;
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p = dir.join("../projects");
            if std::fs::create_dir_all(&p).is_ok() {
                return p;
            }
        }
    }
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("projects")
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let handle = app.handle().clone();

            let frontend = find_frontend(&handle)
                .unwrap_or_else(|| PathBuf::from("frontend"));
            let projects = find_projects(&handle);
            let _ = std::fs::create_dir_all(&projects);

            let mut open: Option<PathBuf> = None;
            // 允许命令行 --open <path> 指定工程
            let args: Vec<String> = std::env::args().collect();
            for (i, a) in args.iter().enumerate() {
                if a == "--open" {
                    if let Some(p) = args.get(i + 1) {
                        open = Some(PathBuf::from(p));
                    }
                }
            }
            if open.is_none() && Path::new(DEFAULT_RGJ).exists() {
                open = Some(PathBuf::from(DEFAULT_RGJ));
            }

            // 先占一个随机空闲端口，随后交给 server 绑定
            let port = TcpListener::bind(("127.0.0.1", 0))
                .and_then(|l| l.local_addr())
                .map(|a| a.port())
                .unwrap_or(18787);

            std::thread::spawn(move || {
                moworkshop_server::run_with_open(port, frontend, projects, open);
            });

            // 等服务就绪（最多 12 秒）
            let addr: std::net::SocketAddr = format!("127.0.0.1:{}", port).parse().unwrap();
            let deadline = Instant::now() + Duration::from_secs(12);
            while Instant::now() < deadline {
                if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(80));
            }

            // 让主窗口加载本地服务（前端从 HTTP 走，API 相对路径即可）
            if let Some(win) = app.get_webview_window("main") {
                // 运行时设回中文标题（打包配置用英文以避开 WiX code page 限制）
                let _ = win.set_title("摸工坊 · MoWorkshop");
                let url = tauri::Url::parse(&format!(
                    "http://127.0.0.1:{}/?desktop=1&tauri=1",
                    port
                ))?;
                win.navigate(url)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![app_info])
        .run(tauri::generate_context!())
        .expect("摸工坊启动失败");
}

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({
        "app": "摸工坊",
        "engine": "tauri-2",
        "version": "0.4.0"
    })
}
