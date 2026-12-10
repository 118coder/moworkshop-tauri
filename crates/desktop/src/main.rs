//! 摸工坊桌面版启动器。
//!
//! 本 exe 会在进程内启动 Rust 内核 HTTP 服务，然后用系统 Edge 的「应用窗口」
//! （WebView2/Chromium 内核，无地址栏、无标签页）打开前端。双击即可使用，
//! 关闭窗口后随进程退出。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

const DEFAULT_RGJ: &str = "D:/跑团/无限开拓地带/工程/无限开拓地带 .rgpj";

fn first_existing(cands: &[PathBuf]) -> Option<PathBuf> {
    cands.iter().find(|p| p.exists()).cloned()
}

fn find_edge() -> Option<PathBuf> {
    let mut cands = vec![
        PathBuf::from(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        PathBuf::from(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    ];
    if let Ok(pf) = std::env::var("ProgramFiles(x86)") {
        cands.push(PathBuf::from(pf).join(r"Microsoft\Edge\Application\msedge.exe"));
    }
    if let Ok(pf) = std::env::var("ProgramFiles") {
        cands.push(PathBuf::from(pf).join(r"Microsoft\Edge\Application\msedge.exe"));
    }
    first_existing(&cands)
}

fn main() {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."));

    let mut fe_cands = vec![
        exe_dir.join("../frontend"),
        exe_dir.join("frontend"),
        std::env::current_dir().unwrap_or_default().join("frontend"),
    ];
    if let Some(manifest) = option_env!("CARGO_MANIFEST_DIR") {
        fe_cands.push(PathBuf::from(manifest).join("../../frontend"));
    }
    let Some(frontend) = first_existing(&fe_cands) else {
        show_error("找不到前端目录（frontend）。请把本 exe 放在工程 bin 目录下运行。");
        return;
    };

    let projects = first_existing(&[
        exe_dir.join("../projects"),
        exe_dir.join("projects"),
        std::env::current_dir().unwrap_or_default().join("projects"),
    ])
    .unwrap_or_else(|| exe_dir.join("../projects"));

    let mut args = std::env::args().skip(1);
    let mut open: Option<PathBuf> = None;
    while let Some(a) = args.next() {
        if a == "--open" {
            open = args.next().map(PathBuf::from);
        }
    }
    if open.is_none() && Path::new(DEFAULT_RGJ).exists() {
        open = Some(PathBuf::from(DEFAULT_RGJ));
    }

    let port = TcpListener::bind(("127.0.0.1", 0))
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(18787);

    let fe = frontend.clone();
    let pr = projects.clone();
    std::thread::spawn(move || {
        moworkshop_server::run_with_open(port, fe, pr, open);
    });

    let deadline = Instant::now() + Duration::from_secs(12);
    while Instant::now() < deadline {
        if TcpStream::connect_timeout(
            &format!("127.0.0.1:{}", port).parse().unwrap(),
            Duration::from_millis(200),
        )
        .is_ok()
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(80));
    }

    let url = format!("http://127.0.0.1:{}/?desktop=1", port);
    let Some(edge) = find_edge() else {
        show_error("没有找到 Microsoft Edge。请安装 Edge（Windows 10/11 自带）。");
        return;
    };

    // WebView 用户数据放在工程盘，避免占 C 盘
    let profile = exe_dir.join("../.webview-profile");
    let _ = std::fs::create_dir_all(&profile);

    let child = Command::new(edge)
        .arg(format!("--app={}", url))
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg("--window-size=1520,940")
        .arg("--no-first-run")
        .arg("--no-default-browser-check")
        .arg("--disable-extensions")
        .arg("--disable-background-mode")
        .arg("--disable-features=msEdgeSidebarV2,msHubApps")
        .spawn();

    let mut child = match child {
        Ok(c) => c,
        Err(e) => {
            show_error(&format!("启动桌面窗口失败：{}", e));
            return;
        }
    };
    let _ = child.wait(); // 启动进程可能交接给浏览器主进程后退出

    // 等窗口真正出现，并在窗口消失后退出本进程（顺带结束内核线程）
    let start = Instant::now();
    let mut seen = false;
    loop {
        let alive = app_window_alive(port);
        if alive {
            seen = true;
        } else if seen || start.elapsed() >= Duration::from_secs(25) {
            break;
        }
        std::thread::sleep(Duration::from_millis(1200));
    }
}

/// 通过窗口标题里的 `MoWorkshop` 判断桌面窗口是否还活着。
fn app_window_alive(_port: u16) -> bool {
    let out = Command::new("tasklist")
        .args([
            "/V",
            "/FO",
            "CSV",
            "/FI",
            "IMAGENAME eq msedge.exe",
        ])
        .output();
    match out {
        Ok(o) => String::from_utf8_lossy(&o.stdout).contains("MoWorkshop"),
        Err(_) => true, // 查询失败时保守地认为还活着，避免误关
    }
}

fn show_error(msg: &str) {
    // release 版没有控制台，用系统消息框兜底
    let _ = Command::new("mshta")
        .arg(format!(
            "javascript:alert('摸工坊启动失败\\n\\n{}');close()",
            msg.replace('\'', "\\'")
        ))
        .status();
    eprintln!("{}", msg);
}
