//! 视频导出编排：把 Timeline 渲染为逐帧 PNG 后交给 ffmpeg 编码为 MP4。
//!
//! 分工：
//! - 前端 Canvas 负责像素渲染（预览 = 导出，消费同一份 Timeline）
//! - 本模块负责确定性帧清单 + ffmpeg 命令编排 + 音频混合
//! - ffmpeg 查找顺序：MW_FFMPEG > 程序内置（exe 同目录 / resources）> PATH > 常见 Windows 安装位置

use crate::error::{EfError, EfResult};
use crate::model::Timeline;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Windows 下 GUI 程序调用控制台编码器会短暂生成一个黑窗。只重定向输出还不够。
pub fn media_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd.stdin(std::process::Stdio::null());
    cmd
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ExportSpec {
    /// 输出 MP4 路径
    pub output: String,
    /// 指定 ffmpeg 路径；空则自动查找
    pub ffmpeg: String,
    /// H.264 质量（越小越好，18-28 常用）
    pub crf: u32,
    /// 编码预设
    pub preset: String,
    /// 透明背景输出 ProRes 4444 MOV
    pub transparent: bool,
    /// 外部音频文件（BGM/语音混音后的 wav）可选
    pub audio_path: Option<String>,
}

impl Default for ExportSpec {
    fn default() -> Self {
        Self {
            output: "output.mp4".into(),
            ffmpeg: String::new(),
            crf: 23,
            preset: "medium".into(),
            transparent: false,
            audio_path: None,
        }
    }
}

/// 找到可用的 ffmpeg：MW_FFMPEG 显式指定 > 程序内置（exe 同目录 / resources）> PATH > 本机常见安装位置
pub fn find_ffmpeg() -> Option<PathBuf> {
    static FOUND: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    if let Some(p) = FOUND.get() {
        return Some(p.clone());
    }
    let p = detect_ffmpeg()?;
    let _ = FOUND.set(p.clone());
    Some(p)
}

fn ffmpeg_name() -> &'static str {
    if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" }
}

fn ffmpeg_works(p: &Path) -> bool {
    media_command(p)
        .arg("-version")
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

/// 程序内置 ffmpeg 的候选位置：优先可执行文件同目录，其次常见随包资源目录。
/// 便携版把 ffmpeg.exe 放在 摸工坊.exe 同级；安装包由 Tauri resources 携带。
fn bundled_ffmpeg_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(exe) = std::env::current_exe() else {
        return out;
    };
    let Some(dir) = exe.parent() else {
        return out;
    };
    let name = ffmpeg_name();
    for rel in [
        PathBuf::new(),
        PathBuf::from("bin"),
        PathBuf::from("tools"),
        PathBuf::from("resources"),
    ] {
        out.push(dir.join(&rel).join(name));
    }
    if let Some(parent) = dir.parent() {
        for rel in [PathBuf::new(), PathBuf::from("resources")] {
            out.push(parent.join(&rel).join(name));
        }
    }
    out
}

fn detect_ffmpeg() -> Option<PathBuf> {
    let explicit = std::env::var("MW_FFMPEG").unwrap_or_default();
    if !explicit.is_empty() {
        let p = PathBuf::from(&explicit);
        if p.is_file() && ffmpeg_works(&p) {
            return Some(p);
        }
    }
    // 内置（随程序分发）的 ffmpeg 默认优先于系统 PATH 里的旧版本。
    for p in bundled_ffmpeg_candidates() {
        if p.is_file() && ffmpeg_works(&p) {
            return Some(p);
        }
    }
    if ffmpeg_works(Path::new("ffmpeg")) {
        return Some(PathBuf::from("ffmpeg"));
    }
    let common = [
        r"C:\Program Files\FFmpeg\bin\ffmpeg.exe",
        r"C:\Program Files\FFmpeg\ffmpeg.exe",
        r"C:\ffmpeg\bin\ffmpeg.exe",
        r"E:\ffmpeg\bin\ffmpeg.exe",
    ];
    for c in common {
        let p = PathBuf::from(c);
        if p.is_file() && ffmpeg_works(&p) {
            return Some(p);
        }
    }
    None
}

/// 生成 ffmpeg 命令行：PNG 序列 → MP4（可选混入音频）
pub fn build_encode_command(
    spec: &ExportSpec,
    tl: &Timeline,
    frame_dir: &Path,
) -> EfResult<Vec<String>> {
    let ffmpeg = if spec.ffmpeg.is_empty() {
        find_ffmpeg()
            .map(|p| p.to_string_lossy().to_string())
            .ok_or_else(|| {
                EfError::new(
                    "E_FFMPEG",
                    "找不到 ffmpeg。请安装 FFmpeg 或设置 MW_FFMPEG 环境变量。",
                )
            })?
    } else {
        spec.ffmpeg.clone()
    };

    let mut args = vec![
        ffmpeg,
        "-y".into(),
        "-framerate".into(),
        tl.fps.max(1).to_string(),
        "-start_number".into(),
        "1".into(),
        "-i".into(),
        frame_dir
            .join("frame_%06d.png")
            .to_string_lossy()
            .to_string(),
    ];
    // 音频：若有外部混音 wav，作为第二输入并入
    if let Some(audio) = spec.audio_path.as_ref().filter(|s| !s.is_empty()) {
        args.push("-i".into());
        args.push(audio.clone());
        args.push("-c:a".into());
        args.push("aac".into());
        args.push("-b:a".into());
        args.push("160k".into());
        args.push("-shortest".into());
    }
    if spec.transparent {
        args.push("-c:v".into());
        args.push("prores_ks".into());
        args.push("-profile:v".into());
        args.push("4444".into());
        args.push("-pix_fmt".into());
        args.push("yuva444p10le".into());
    } else {
        args.push("-c:v".into());
        args.push("libx264".into());
        args.push("-crf".into());
        args.push(spec.crf.to_string());
        args.push("-preset".into());
        args.push(spec.preset.clone());
        args.push("-pix_fmt".into());
        args.push("yuv420p".into());
        args.push("-movflags".into());
        args.push("+faststart".into());
    }
    args.push(spec.output.clone());
    Ok(args)
}

/// 执行编码（帧文件须由前端渲染好）
pub fn encode(spec: &ExportSpec, tl: &Timeline, frame_dir: &Path) -> EfResult<()> {
    if !frame_dir.exists() {
        return Err(EfError::new(
            "E_RENDER",
            format!("帧目录不存在：{}", frame_dir.display()),
        ));
    }
    let args = build_encode_command(spec, tl, frame_dir)?;
    let program = args.first().cloned().unwrap_or_else(|| "ffmpeg".into());
    let output = media_command(&program)
        .args(&args[1..])
        .output()
        .map_err(|e| EfError::new("E_FFMPEG", format!("无法执行 ffmpeg：{}", e)))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(EfError::new(
            "E_FFMPEG",
            format!(
                "ffmpeg 编码失败：{}",
                stderr.chars().take(600).collect::<String>()
            ),
        ));
    }
    Ok(())
}

/// 逐帧渲染清单：前端 Canvas 按它渲染并保存 frame_%06d.png
pub fn frame_manifest(tl: &Timeline) -> serde_json::Value {
    serde_json::json!({
        "width": tl.width,
        "height": tl.height,
        "fps": tl.fps,
        "total_frames": tl.total_frames,
        "segments": tl.segments.iter().map(|s| serde_json::json!({
            "line": s.line,
            "dice": s.scene.dice,
            "hp": s.scene.hp,
            "from": s.start,
            "to": s.end,
            "frames": s.frames,
            "dialogue": s.dialogue.as_ref().map(|d| serde_json::json!({
                "speakers": d.speakers,
                "text": d.text,
            })),
        })).collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn find_ffmpeg_graceful() {
        let _ = find_ffmpeg(); // 有则返回，无也不 panic
    }

    #[test]
    fn bundled_ffmpeg_candidates_prefer_exe_directory() {
        let c = bundled_ffmpeg_candidates();
        assert!(!c.is_empty(), "应从当前 exe 目录推导内置 ffmpeg 候选路径");
        assert!(c.iter().all(|p| p.is_absolute()));
        let name = ffmpeg_name();
        let exe_dir = std::env::current_exe().unwrap();
        let exe_dir = exe_dir.parent().unwrap();
        assert_eq!(c[0], exe_dir.join(name));
        assert!(c.contains(&exe_dir.join("resources").join(name)));
    }

    #[test]
    fn build_command_basic() {
        let tl = Timeline {
            width: 1920,
            height: 1080,
            fps: 30,
            total_frames: 300,
            ..Default::default()
        };
        // 显式给 ffmpeg 路径：本测试只验证参数拼装，不应依赖 CI 机器上是否装了 ffmpeg
        let spec = ExportSpec {
            ffmpeg: "ffmpeg-stub".into(),
            ..Default::default()
        };
        let args = build_encode_command(&spec, &tl, Path::new("D:/frames")).unwrap();
        assert_eq!(args[0], "ffmpeg-stub");
        assert!(args.iter().any(|a| a == "-framerate"));
        assert!(args.iter().any(|a| a == "30"));
        assert!(args.iter().any(|a| a == "libx264"));
        assert!(args.iter().any(|a| a.ends_with("frame_%06d.png")));
    }
}
