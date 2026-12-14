#![windows_subsystem = "windows"]
use std::path::PathBuf;
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let get = |name: &str| {
        args.iter()
            .position(|a| a == name)
            .and_then(|i| args.get(i + 1))
            .cloned()
    };
    let port: u16 = get("--port").and_then(|s| s.parse().ok()).unwrap_or(8787);
    let mut root = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    if args.len() == 1 {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(p) = exe.parent() {
                if p.join("frontend").is_dir() {
                    root = p.to_owned();
                }
            }
        }
    }
    let frontend = get("--frontend")
        .map(PathBuf::from)
        .unwrap_or_else(|| root.join("frontend"));
    let projects = get("--projects")
        .map(PathBuf::from)
        .unwrap_or_else(|| root.join("projects"));
    let open = get("--open").map(PathBuf::from);
    #[cfg(windows)]
    if args.len() == 1 {
        // 用户主动双击网页服务时提供一个明确的停止入口，不替用户打开浏览器。
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(hwnd: usize, text: *const u16, title: *const u16, flags: u32) -> i32;
        }
        let listener = std::net::TcpListener::bind(("127.0.0.1", port));
        let text = match listener {
            Ok(l) => {
                std::thread::spawn(move || moworkshop_server::run_on(l, frontend, projects, open));
                format!("网页服务已就绪。\n在浏览器中输入 http://127.0.0.1:{port}\n\n点击「确定」停止服务。请先保存工程。\0")
            }
            Err(_) => format!("端口 {port} 已在使用，没有重复启动。\0"),
        };
        unsafe {
            MessageBoxW(
                0,
                text.encode_utf16().collect::<Vec<_>>().as_ptr(),
                "摸工坊 · 网页服务\0"
                    .encode_utf16()
                    .collect::<Vec<_>>()
                    .as_ptr(),
                0x40,
            );
        }
        return;
    }
    moworkshop_server::run_with_open(port, frontend, projects, open);
}
