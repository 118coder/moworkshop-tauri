//! 旧命令名的兼容入口。只调用同级的内嵌桌面宿主；不启动外部浏览器或巡检进程。
#![windows_subsystem = "windows"]
fn main() {
    let Ok(this) = std::env::current_exe() else {
        return;
    };
    for name in ["moworkshop-app.exe", "摸工坊.exe"] {
        let p = this.with_file_name(name);
        if p.is_file()
            && !p
                .to_string_lossy()
                .eq_ignore_ascii_case(&this.to_string_lossy())
        {
            let mut cmd = std::process::Command::new(&p);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            if cmd.args(std::env::args_os().skip(1)).spawn().is_ok() {
                return;
            }
        }
    }
    let msg = "请将 Tauri 版 moworkshop-app.exe 放在同一目录，或直接启动新版摸工坊。";
    eprintln!("{msg}");
    #[cfg(windows)]
    unsafe {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(hwnd: usize, text: *const u16, title: *const u16, flags: u32) -> i32;
        }
        MessageBoxW(
            0,
            format!("{msg}\0")
                .encode_utf16()
                .collect::<Vec<_>>()
                .as_ptr(),
            std::ptr::null(),
            0x30,
        );
    }
}
