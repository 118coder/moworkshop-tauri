//! 离线成片：专用回环端口只给隔离的无头浏览器提供静态文件、素材和本次快照。
//! 帧与 PCM 分批写入编码器，无逐帧落盘，无全片 base64，输出只在全部成功时发布。
use super::*;
use std::collections::HashMap;
use std::{
    hash::{BuildHasher, Hasher},
    process::{Child, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, OnceLock,
    },
    thread,
    time::Duration,
};
type Result<T> = std::result::Result<T, String>;
fn err(e: std::io::Error) -> String {
    e.to_string()
}
fn clean_abs(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        p.to_path_buf()
    }
}

fn export_now_stamp() -> String {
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
        format!(
            "{:04}{:02}{:02}-{:02}{:02}{:02}",
            st.year, st.month, st.day, st.hour, st.minute, st.second
        )
    }
    #[cfg(not(windows))]
    {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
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
        format!(
            "{:04}{:02}{:02}-{:02}{:02}{:02}",
            y,
            m,
            d,
            rem / 3600,
            (rem % 3600) / 60,
            rem % 60
        )
    }
}

pub(crate) fn clean_export_part(raw: &str, fallback: &str) -> String {
    let mut out = String::new();
    for c in raw.trim().chars() {
        if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            out.push('-');
        } else {
            out.push(c);
        }
    }
    let trimmed = out
        .trim_matches(|c: char| c == '.' || c == ' ' || c == '-')
        .chars()
        .take(48)
        .collect::<String>();
    let trimmed = trimmed.trim_matches(|c: char| c == '.' || c == ' ' || c == '-');
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn clean_export_stamp(raw: Option<&str>) -> String {
    let s = raw.unwrap_or("").trim();
    let ok = !s.is_empty()
        && s.len() <= 32
        && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        s.to_string()
    } else {
        export_now_stamp()
    }
}

fn unique_export_dir(root: &Path, base: &str) -> PathBuf {
    for n in 0..1000u32 {
        let name = if n == 0 {
            base.to_string()
        } else {
            format!("{base}-{}", n + 1)
        };
        let p = root.join(name);
        if !p.exists() {
            return p;
        }
    }
    root.join(format!("{base}-{}", &nonce()[..8]))
}
fn nonce() -> String {
    #[cfg(windows)]
    if let Ok(id) = windows::core::GUID::new() {
        return format!("{:032x}", id.to_u128());
    }
    let one = || {
        std::collections::hash_map::RandomState::new()
            .build_hasher()
            .finish()
    };
    format!("{:016x}{:016x}", one(), one())
}
fn browser() -> Option<PathBuf> {
    let mut paths = vec![];
    if let Some(p) = std::env::var_os("MW_BROWSER") {
        paths.push(PathBuf::from(p));
    }
    for key in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
        if let Some(base) = std::env::var_os(key) {
            for exe in [
                "Microsoft/Edge/Application/msedge.exe",
                "Google/Chrome/Application/chrome.exe",
            ] {
                paths.push(PathBuf::from(&base).join(exe));
            }
        }
    }
    for exe in ["/usr/bin/chromium", "/usr/bin/google-chrome"] {
        paths.push(exe.into());
    }
    paths.into_iter().find(|p| p.is_absolute() && p.is_file())
}
struct Task {
    status: Mutex<Value>,
    cancel: AtomicBool,
}
impl Task {
    fn log(&self, line: impl Into<String>) {
        let mut v = self.status.lock().unwrap();
        let entry = line.into();
        if let Some(arr) = v["logs"].as_array_mut() {
            if arr.len() >= 200 {
                arr.remove(0);
            }
            arr.push(json!(entry));
        } else {
            v["logs"] = json!([entry]);
        }
    }
    fn update(&self, stage: &str, n: u64) {
        let mut v = self.status.lock().unwrap();
        v["phase"] = json!(stage);
        v["done"] = json!(n);
    }
    fn check(&self) -> Result<()> {
        if self.cancel.load(Ordering::Relaxed) {
            Err("已取消，未发布成片".into())
        } else {
            Ok(())
        }
    }
}
static JOBS: OnceLock<Mutex<HashMap<String, Arc<Task>>>> = OnceLock::new();
fn jobs() -> &'static Mutex<HashMap<String, Arc<Task>>> {
    JOBS.get_or_init(Default::default)
}
pub(super) fn status(id: &str, cancel: bool) -> Result<Value> {
    let task = jobs()
        .lock()
        .unwrap()
        .get(id)
        .cloned()
        .ok_or("任务不存在或已过期，请重新导出")?;
    if cancel {
        task.cancel.store(true, Ordering::Relaxed);
    }
    let v = task.status.lock().unwrap().clone();
    Ok(v)
}
struct Job {
    app: Arc<App>,
    payload: Vec<u8>,
    plan: Value,
    srt: String,
    dir: PathBuf,
    base_name: String,
    ffmpeg: PathBuf,
    edge: PathBuf,
    task: Arc<Task>,
}
#[derive(Clone, Copy)]
struct VkPreset {
    preset: &'static str,
    pix_fmt: &'static str,
    params: &'static str,
}
const X265_GENERAL: &str = "ctu=64:min-cu-size=16:ref=3:me=umh:subme=5:merange=48:weightb=1:bframes=11:b-adapt=2:aq-mode=4:aq-motion=1:qg-size=16:rd=3:rdoq-level=1:rect=1:fades=1:limit-sao=1:sao-non-deblock=1:open-gop=0";
const X265_ANIME: &str = "ctu=64:min-cu-size=16:ref=3:me=umh:subme=3:merange=48:weightb=1:bframes=16:b-adapt=2:keyint=480:min-keyint=3:aq-mode=1:aq-strength=0.9:qg-size=8:rd=3:rdoq-level=2:rskip=1:rect=1:amp=1:psy-rd=1.5:fades=1:limit-sao=1:sao-non-deblock=1:open-gop=0";
const X265_HIGH: &str = "ctu=64:min-cu-size=16:ref=3:me=star:subme=5:merange=48:weightb=1:bframes=14:b-adapt=2:keyint=480:min-keyint=3:aq-mode=4:aq-strength=0.9:qg-size=8:rd=3:rdoq-level=2:psy-rd=1.6:rskip=0:rect=1:amp=1:fades=1:limit-sao=1:sao-non-deblock=1:open-gop=0";

fn normalize_vk_preset(codec: &str, raw: &str) -> String {
    let allowed: &[&str] = if codec == "hevc" {
        &["general8", "general10", "anime10", "high8", "high10", "fast"]
    } else {
        &["general", "fast", "high"]
    };
    if allowed.contains(&raw) {
        raw.to_string()
    } else if codec == "hevc" {
        "general8".to_string()
    } else {
        "general".to_string()
    }
}

fn vk_hevc_preset(name: &str) -> VkPreset {
    match name {
        "general10" => VkPreset { preset: "slow", pix_fmt: "yuv420p10le", params: X265_GENERAL },
        "anime10" => VkPreset { preset: "slow", pix_fmt: "yuv420p10le", params: X265_ANIME },
        "high8" => VkPreset { preset: "slow", pix_fmt: "yuv420p", params: X265_HIGH },
        "high10" => VkPreset { preset: "slow", pix_fmt: "yuv420p10le", params: X265_HIGH },
        "fast" => VkPreset { preset: "faster", pix_fmt: "yuv420p", params: "" },
        _ => VkPreset { preset: "slow", pix_fmt: "yuv420p", params: X265_GENERAL },
    }
}

fn vk_h264_preset(name: &str) -> &'static str {
    match name {
        "fast" => "faster",
        "high" => "veryslow",
        _ => "slow",
    }
}

fn mf_quality(crf: u64) -> i64 {
    ((100.0 - (crf.min(51) as f64) * 1.4).round() as i64).clamp(30, 95)
}

fn want_10bit_hevc(is_vk: bool, want_hevc: bool, vk_preset: &str) -> bool {
    is_vk && want_hevc && matches!(vk_preset, "general10" | "anime10" | "high10")
}

fn encoder_pix_fmt(encoder: &str, ten_bit: bool) -> &'static str {
    if encoder.ends_with("_mf") {
        "nv12"
    } else if ten_bit && (encoder == "libx265" || encoder.contains("nvenc") || encoder.contains("qsv")) {
        if encoder == "libx265" {
            "yuv420p10le"
        } else {
            "p010le"
        }
    } else {
        "yuv420p"
    }
}

fn summarize_probe_err(raw: &str) -> String {
    let lines: Vec<&str> = raw
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let picked = lines
        .iter()
        .find(|l| {
            let s = l.to_ascii_lowercase();
            s.contains("driver does not support")
                || s.contains("minimum required")
                || s.contains("cannot load")
                || s.contains("no nvenc")
                || s.contains("not supported")
                || s.contains("no capable devices")
                || s.contains("error while opening encoder")
                || s.contains("unsupported")
        })
        .or_else(|| lines.last())
        .copied()
        .unwrap_or("探测失败");
    picked.chars().take(160).collect()
}

fn wait_child_with_timeout(child: &mut Child, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(st)) => return st.success(),
            Ok(None) => {
                if Instant::now() > deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return false;
                }
                thread::sleep(Duration::from_millis(50));
            }
            Err(_) => return false,
        }
    }
}

fn probe_stderr_path(tag: &str) -> PathBuf {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!("mw-probe-{tag}-{}-{seq}.log", std::process::id()))
}

/// 对单个硬件编码器做一次约 0.3 秒的试编码（使用 256×256 与实际编码参数），结果按 ffmpeg 路径与参数缓存。
/// 编码器列表有名字不代表驱动/显卡真的可用；捕获 stderr 摘要以便日志与导出面板给出真实原因。
struct GpuPick {
    encoder: Option<&'static str>,
    ten_bit: bool,
    legacy_nvenc: bool,
    fallback_note: String,
    reasons: Vec<String>,
}

fn is_fatal_nvenc_err(why: &str) -> bool {
    let s = why.to_ascii_lowercase();
    s.contains("driver does not support")
        || s.contains("minimum required")
        || s.contains("cannot load")
        || s.contains("no nvenc")
        || s.contains("no capable devices")
}

fn probe_encoder_detail(
    ffmpeg: &Path,
    id: &str,
    want_hevc: bool,
    ten_bit: bool,
    legacy_nvenc: bool,
) -> (bool, String) {
    static CACHE: OnceLock<Mutex<HashMap<String, (bool, String)>>> = OnceLock::new();
    let key = format!(
        "{}|{}|{}|{}|{}",
        ffmpeg.display(),
        id,
        want_hevc,
        ten_bit,
        legacy_nvenc
    );
    if let Some(v) = CACHE
        .get_or_init(Default::default)
        .lock()
        .ok()
        .and_then(|m| m.get(&key).cloned())
    {
        return v;
    }
    let log_path = probe_stderr_path(id);
    let err_stdio = fs::File::create(&log_path)
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null());
    let vk_preset = if ten_bit { "general10" } else { "" };
    let mut cmd = krender::media_command(ffmpeg);
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x256:d=0.04",
        "-frames:v",
        "1",
    ]);
    cmd.args(codec_args_compat(
        id,
        18,
        ten_bit,
        want_hevc,
        vk_preset,
        legacy_nvenc,
    ));
    cmd.args(["-f", "null", "-"]);
    let ok = match cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(err_stdio)
        .spawn()
    {
        Ok(mut child) => wait_child_with_timeout(&mut child, Duration::from_secs(8)),
        Err(e) => {
            let _ = fs::remove_file(&log_path);
            let res = (false, e.to_string());
            if let Ok(mut map) = CACHE.get_or_init(Default::default).lock() {
                map.insert(key, res.clone());
            }
            return res;
        }
    };
    let reason = if ok {
        String::new()
    } else {
        let raw = fs::read_to_string(&log_path).unwrap_or_default();
        summarize_probe_err(&raw)
    };
    let _ = fs::remove_file(&log_path);
    let res = (ok, reason);
    if let Ok(mut map) = CACHE.get_or_init(Default::default).lock() {
        map.insert(key, res.clone());
    }
    res
}

fn pick_gpu_encoder_detail(ffmpeg: &Path, codec: &str, want_10bit: bool) -> GpuPick {
    let want_hevc = codec == "hevc";
    let mut reasons = Vec::new();
    let mut fallback_note = String::new();
    if want_hevc && want_10bit {
        for id in ["hevc_nvenc", "hevc_qsv"] {
            let (ok, why) = probe_encoder_detail(ffmpeg, id, true, true, false);
            if ok {
                return GpuPick {
                    encoder: Some(id),
                    ten_bit: true,
                    legacy_nvenc: false,
                    fallback_note,
                    reasons,
                };
            }
            if !why.is_empty() {
                reasons.push(format!("{id}(10bit): {why}"));
            }
        }
        fallback_note = "10-bit 硬件编码不可用，已切换 8-bit 硬件编码（如需 10-bit 可关闭 GPU 使用 libx265）".into();
    }
    // H.264 仅自动选择专用硬件编码器（NVENC → QSV → AMF）：
    // 实测 h264_mf 在笔记本独显上反而慢于多线程 libx264 且体积近 2 倍，故不自动选用；
    // HEVC 保留 hevc_mf（实测 >130fps，远快于 CPU libx265 的 8–10fps）。
    let list: &[&'static str] = if want_hevc {
        &["hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_mf"]
    } else {
        &["h264_nvenc", "h264_qsv", "h264_amf"]
    };
    for id in list {
        let (ok, why) = probe_encoder_detail(ffmpeg, id, want_hevc, false, false);
        if ok {
            let note = if !reasons.is_empty() {
                if !fallback_note.is_empty() {
                    fallback_note
                } else {
                    format!("已自动从不可用接口切换到 {id}")
                }
            } else {
                String::new()
            };
            return GpuPick {
                encoder: Some(*id),
                ten_bit: false,
                legacy_nvenc: false,
                fallback_note: note,
                reasons,
            };
        }
        // 老显卡（如 GTX 9xx/10xx 或早期驱动）可能不支持 -tune hq / -spatial-aq，
        // 仅在非驱动/设备级错误时回试精简 NVENC 参数。
        if id.contains("nvenc") && !is_fatal_nvenc_err(&why) {
            let (ok2, why2) = probe_encoder_detail(ffmpeg, id, want_hevc, false, true);
            if ok2 {
                return GpuPick {
                    encoder: Some(*id),
                    ten_bit: false,
                    legacy_nvenc: true,
                    fallback_note: format!("已为旧显卡/驱动启用 {id} 兼容参数"),
                    reasons,
                };
            }
            if !why2.is_empty() {
                reasons.push(format!("{id}(兼容): {why2}"));
            }
        } else if !why.is_empty() {
            reasons.push(format!("{id}: {why}"));
        }
    }
    GpuPick {
        encoder: None,
        ten_bit: false,
        legacy_nvenc: false,
        fallback_note: String::new(),
        reasons,
    }
}

#[cfg(test)]
fn pick_gpu_encoder(ffmpeg: &Path, codec: &str) -> Option<&'static str> {
    pick_gpu_encoder_detail(ffmpeg, codec, false).encoder
}

/// 验证同一张显卡驱动是否允许同时开启主画面 + 蒙版两路硬件编码会话。
fn probe_dual_gpu(
    ffmpeg: &Path,
    main_enc: &str,
    main_10bit: bool,
    main_legacy: bool,
    mask_enc: &str,
) -> bool {
    static CACHE: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    let key = format!(
        "{}|{main_enc}|{main_10bit}|{main_legacy}|{mask_enc}",
        ffmpeg.display()
    );
    if let Some(v) = CACHE
        .get_or_init(Default::default)
        .lock()
        .ok()
        .and_then(|m| m.get(&key).copied())
    {
        return v;
    }
    let want_hevc = main_enc.starts_with("hevc_");
    let main_fmt = encoder_pix_fmt(main_enc, main_10bit);
    let mask_fmt = encoder_pix_fmt(mask_enc, false);
    let filter = format!(
        "[0:v]split=2[a][b];[a]format={main_fmt}[va];[b]format={mask_fmt}[vb]"
    );
    let vk_preset = if main_10bit { "general10" } else { "" };
    let mut cmd = krender::media_command(ffmpeg);
    cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x256:d=0.08",
        "-filter_complex",
        &filter,
        "-map",
        "[va]",
        "-frames:v",
        "2",
    ]);
    cmd.args(codec_args_compat(
        main_enc,
        18,
        main_10bit,
        want_hevc,
        vk_preset,
        main_legacy,
    ));
    cmd.args(["-f", "null", "-", "-map", "[vb]", "-frames:v", "2"]);
    cmd.args(mask_gpu_codec_args(mask_enc, 12));
    cmd.args(["-f", "null", "-"]);
    let ok = match cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(mut child) => wait_child_with_timeout(&mut child, Duration::from_secs(10)),
        Err(_) => false,
    };
    if let Ok(mut map) = CACHE.get_or_init(Default::default).lock() {
        map.insert(key, ok);
    }
    ok
}

pub(super) fn probe_gpu_summary(ffmpeg: &Path) -> Value {
    let h264 = pick_gpu_encoder_detail(ffmpeg, "h264", false);
    let hevc = pick_gpu_encoder_detail(ffmpeg, "hevc", false);
    let dual_h264 = h264
        .encoder
        .is_some_and(|enc| probe_dual_gpu(ffmpeg, enc, false, h264.legacy_nvenc, enc));
    json!({
        "h264": h264.encoder.unwrap_or(""),
        "hevc": hevc.encoder.unwrap_or(""),
        "dualH264": dual_h264,
        "h264Legacy": h264.legacy_nvenc,
        "h264Note": h264.reasons.join("；"),
        "hevcNote": hevc.reasons.join("；"),
    })
}

/// 灰度蒙版/Alpha 通道软编码参数：低 CRF 的 libx264（不限线程数，跑满 CPU 核心），抑制半透明轮廓 DCT 振铃。
fn mask_codec_args(crf: u64) -> Vec<String> {
    let mask_crf = crf.min(12);
    vec![
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "fast".into(),
        "-crf".into(),
        mask_crf.to_string(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-color_range".into(),
        "tv".into(),
    ]
}

/// 灰度蒙版/Alpha 通道 GPU 硬件编码参数：使用低 QP/高画质 + tv 色域范围，兼顾速度与边缘锐利度。
fn mask_gpu_codec_args(encoder: &str, crf: u64) -> Vec<String> {
    let mask_crf = crf.min(12);
    let mut a: Vec<String> = vec!["-c:v".into(), encoder.into()];
    if encoder.contains("nvenc") {
        a.extend([
            "-preset".into(),
            "p4".into(),
            "-rc".into(),
            "vbr".into(),
            "-cq".into(),
            mask_crf.to_string(),
            "-b:v".into(),
            "0".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
        ]);
    } else if encoder.contains("qsv") {
        a.extend([
            "-preset".into(),
            "medium".into(),
            "-global_quality".into(),
            mask_crf.to_string(),
            "-pix_fmt".into(),
            "yuv420p".into(),
        ]);
    } else if encoder.contains("amf") {
        a.extend([
            "-rc".into(),
            "cqp".into(),
            "-qp_i".into(),
            mask_crf.to_string(),
            "-qp_p".into(),
            mask_crf.to_string(),
            "-qp_b".into(),
            mask_crf.saturating_add(2).min(51).to_string(),
            "-pix_fmt".into(),
            "yuv420p".into(),
        ]);
    } else if encoder.ends_with("_mf") {
        a.extend([
            "-hw_encoding".into(),
            "1".into(),
            "-scenario".into(),
            "archive".into(),
            "-rate_control".into(),
            "quality".into(),
            "-quality".into(),
            mf_quality(mask_crf).to_string(),
            "-pix_fmt".into(),
            "nv12".into(),
        ]);
    } else {
        return mask_codec_args(crf);
    }
    a.extend(["-color_range".into(), "tv".into()]);
    a
}

fn publish_file(src: &Path, dst: &Path) -> std::io::Result<()> {
    match fs::hard_link(src, dst) {
        Ok(()) => Ok(()),
        Err(_) => {
            fs::copy(src, dst)?;
            Ok(())
        }
    }
}

fn codec_args_compat(
    encoder: &str,
    crf: u64,
    is_vk: bool,
    want_hevc: bool,
    vk_preset: &str,
    legacy_nvenc: bool,
) -> Vec<String> {
    let mut a: Vec<String> = vec!["-c:v".into(), encoder.into()];
    if encoder == "libx265" {
        let p = vk_hevc_preset(vk_preset);
        a.extend([
            "-preset".into(),
            p.preset.into(),
            "-pix_fmt".into(),
            p.pix_fmt.into(),
            "-crf".into(),
            crf.to_string(),
        ]);
        if !p.params.is_empty() {
            a.extend(["-x265-params".into(), p.params.into()]);
        }
        a.extend(["-tag:v".into(), "hvc1".into()]);
    } else if encoder == "libx264" {
        if is_vk {
            a.extend(["-preset".into(), vk_h264_preset(vk_preset).into()]);
        } else {
            // 不再硬锁 -threads 4，让 libx264 自动跑满全部 CPU 核心（16 线程实测提速 >2x）。
            a.extend(["-preset".into(), "veryfast".into()]);
        }
        a.extend(["-crf".into(), crf.to_string(), "-pix_fmt".into(), "yuv420p".into()]);
    } else if encoder.contains("nvenc") {
        let preset = if legacy_nvenc {
            "p4"
        } else {
            match (is_vk, vk_preset) {
                (true, "fast") => "p3",
                (true, "high" | "high8" | "high10") => "p6",
                _ => "p5",
            }
        };
        let ten_bit = !legacy_nvenc && want_10bit_hevc(is_vk, want_hevc, vk_preset);
        a.extend([
            "-preset".into(),
            preset.into(),
            "-rc".into(),
            "vbr".into(),
            "-cq".into(),
            crf.to_string(),
            "-b:v".into(),
            "0".into(),
            "-pix_fmt".into(),
            if ten_bit { "p010le" } else { "yuv420p" }.into(),
        ]);
        if !legacy_nvenc {
            a.extend(["-tune".into(), "hq".into(), "-spatial-aq".into(), "1".into()]);
        }
        if ten_bit {
            a.extend(["-profile:v".into(), "main10".into()]);
        }
        if want_hevc {
            a.extend(["-tag:v".into(), "hvc1".into()]);
        }
    } else if encoder.contains("qsv") {
        let preset = match (is_vk, vk_preset) {
            (true, "fast") => "veryfast",
            (true, "high" | "high8" | "high10") => "slow",
            _ => "medium",
        };
        let ten_bit = want_10bit_hevc(is_vk, want_hevc, vk_preset);
        a.extend([
            "-preset".into(),
            preset.into(),
            "-global_quality".into(),
            crf.to_string(),
            "-pix_fmt".into(),
            if ten_bit { "p010le" } else { "yuv420p" }.into(),
        ]);
        if want_hevc {
            a.extend(["-tag:v".into(), "hvc1".into()]);
        }
    } else if encoder.contains("amf") {
        a.extend([
            "-rc".into(),
            "cqp".into(),
            "-qp_i".into(),
            crf.to_string(),
            "-qp_p".into(),
            crf.to_string(),
            "-qp_b".into(),
            crf.saturating_add(2).min(51).to_string(),
            "-pix_fmt".into(),
            "yuv420p".into(),
        ]);
        if want_hevc {
            a.extend(["-tag:v".into(), "hvc1".into()]);
        }
    } else if encoder.ends_with("_mf") {
        let q = mf_quality(crf);
        a.extend([
            "-hw_encoding".into(),
            "1".into(),
            "-scenario".into(),
            "archive".into(),
            "-rate_control".into(),
            "quality".into(),
            "-quality".into(),
            q.to_string(),
            "-pix_fmt".into(),
            "nv12".into(),
        ]);
        if want_hevc {
            a.extend(["-tag:v".into(), "hvc1".into()]);
        }
    } else {
        a.extend(["-crf".into(), crf.to_string()]);
    }
    a
}

pub(super) fn render(app: &App, doc: &ProjectDoc, a: &Value, background: bool) -> Result<Value> {
    let b = replay_build(doc, a)?;
    let tl = &b.timeline;
    if !b.diagnostics.errors.is_empty() {
        return Err(format!(
            "请先修复剧本错误：{}",
            serde_json::to_string(&b.diagnostics.errors[0]).unwrap_or_default()
        ));
    }
    let start = a["start"].as_u64().unwrap_or(0);
    let fmt = a["format"].as_str().unwrap_or("mp4");
    let png = fmt == "png";
    let mov = fmt == "mov";
    let matte = fmt == "matte";
    let audio_only = fmt == "audio";
    let alphaexp = fmt == "mp4" && a["alphaexp"] == true;
    let hwaccels = a["hwaccels"] == true;
    let renderer = match a["renderer"].as_str().unwrap_or("echo") {
        "voukoder" => "voukoder",
        _ => "echo",
    };
    let vk_codec = match a["vkCodec"].as_str().unwrap_or("h264") {
        "hevc" => "hevc",
        _ => "h264",
    };
    let vk_preset = normalize_vk_preset(vk_codec, a["vkPreset"].as_str().unwrap_or(""));
    let audio_format = match a["audioFormat"].as_str().unwrap_or("mp3") {
        "wav" => "wav",
        _ => "mp3",
    };
    let end = a["end"].as_u64().unwrap_or(if png {
        start.saturating_add(1)
    } else {
        tl.total_frames
    });
    if end > tl.total_frames || start >= end || png && end - start != 1 {
        return Err(format!(
            "帧区间越界：0 ≤ start < end ≤ {}；PNG 仅一帧",
            tl.total_frames
        ));
    }
    let fps = tl.fps;
    if !(1..=120).contains(&fps) {
        return Err("帧率应为 1–120".into());
    }
    let width = a["width"].as_u64().unwrap_or(tl.width as u64);
    if !(160..=3840).contains(&width) {
        return Err("输出宽度须为 160–3840 像素".into());
    }
    let height = (width * tl.height as u64 / tl.width.max(1) as u64 + 1) & !1;
    if !width.is_multiple_of(2) || !(90..=3840).contains(&height) {
        return Err("请使用 160–3840 的偶数宽度，高度必须在 90–3840 之间".into());
    }
    let edge = browser();
    let ffmpeg = if png { None } else { krender::find_ffmpeg() };
    let mut missing = vec![];
    if edge.is_none() {
        missing.push("找不到 Edge 或 Chrome，可设置 MW_BROWSER");
    }
    if !png && ffmpeg.is_none() {
        missing.push("找不到 FFmpeg，可设置 MW_FFMPEG");
    }
    let front = if app.frontend.as_os_str().is_empty() {
        std::env::current_exe()
            .map_err(err)?
            .with_file_name("frontend")
    } else {
        app.frontend.clone()
    };
    if !front.join("movie.html").is_file() {
        missing.push("缺少 frontend/movie.html，请使用完整便携包或 --frontend");
    }
    let out_raw = a["outDir"]
        .as_str()
        .map(crate::clean_user_path)
        .unwrap_or_default();
    let dir = if !out_raw.is_empty() {
        let p = PathBuf::from(&out_raw);
        if !p.is_absolute() {
            return Err("导出路径必须是完整绝对路径（例如 D:\\导出）".into());
        }
        if p.exists() && !p.is_dir() {
            return Err(format!("导出路径不是文件夹：{out_raw}"));
        }
        p
    } else {
        // 默认：当前工程所在目录（工程项目本目录）；未打开工程时为工程库目录。
        let base = a["_root"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                app.current_root
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
            })
            .unwrap_or_else(|| app.projects.clone());
        let base = if base.is_absolute() {
            base
        } else {
            std::env::current_dir().map_err(err)?.join(base)
        };
        if base.is_file() {
            base.parent().map(Path::to_path_buf).unwrap_or(base)
        } else {
            base
        }
    };
    let project = clean_export_part(
        a["projectName"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(doc.meta.name.as_str()),
        "未命名工程",
    );
    let episode = clean_export_part(
        a["episodeName"]
            .as_str()
            .or_else(|| a["episode"].as_str())
            .unwrap_or(""),
        "当前剧本",
    );
    let stamp = clean_export_stamp(a["stamp"].as_str());
    let base_name = format!("{project}-{episode}-{stamp}");
    let root = clean_abs(&std::path::absolute(&dir).map_err(err)?);
    let dir = unique_export_dir(&root, &base_name);
    let id = nonce();
    let use_audio = if audio_only {
        true
    } else {
        !png && a["audio"] != false
    };
    // 蒙版/透明导出图层开关：组级键 + 逐槽位键（am1..am10 / ams1..ams8 / bbs1..bbs8）。
    // 界面会显式发送 layers；缺省时蒙版/透明格式也默认关闭背景，避免整张背景蒙版盖住画面。
    let mut layer_keys: Vec<String> = ["bg", "am", "ams", "bb", "bbs", "subtitle", "fx"]
        .iter()
        .map(|k| (*k).to_string())
        .collect();
    for i in 1..=10 {
        layer_keys.push(format!("am{i}"));
    }
    for i in 1..=8 {
        layer_keys.push(format!("ams{i}"));
        layer_keys.push(format!("bbs{i}"));
    }
    let mut layer_map: serde_json::Map<String, Value> = layer_keys
        .iter()
        .map(|k| (k.clone(), json!(true)))
        .collect();
    if mov || alphaexp || matte {
        layer_map.insert("bg".to_string(), json!(false));
        match &a["layers"] {
            Value::Object(obj) => {
                for key in &layer_keys {
                    if let Some(v) = obj.get(key).and_then(|v| v.as_bool()) {
                        layer_map.insert(key.clone(), json!(v));
                    }
                }
            }
            Value::Array(arr) => {
                for key in &layer_keys {
                    layer_map.insert(key.clone(), json!(false));
                }
                for v in arr {
                    if let Some(k) = v.as_str() {
                        if layer_keys.iter().any(|x| x == k) {
                            layer_map.insert(k.to_string(), json!(true));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    let layers = Value::Object(layer_map);
    let h264_pipe = ((fmt == "mp4" && !alphaexp) || fmt == "matte")
        && (renderer == "echo"
            || (renderer == "voukoder" && vk_codec == "h264" && vk_preset != "high"));
    // Voukoder + H.264 常规/快速直走高速 WebCodecs；Voukoder + HEVC 勾选 GPU 时改用高质 JPEG 喂硬件编码器（避免 1080p PNG 软压缩饿死 NVENC）；
    // 仅在显式无损/归档（high*）或关闭 GPU 的 Voukoder 路径以及透明/MOV/PNG 格式下保留无损 PNG 流。
    let vk_lossless_png = renderer == "voukoder"
        && (!hwaccels || matches!(vk_preset.as_str(), "high" | "high8" | "high10"));
    let main_png = mov || alphaexp || (vk_lossless_png && (fmt == "mp4" || matte));
    let mut plan = json!({
        "ok": true,
        "phase": "预检",
        "id": "",
        "done": 0,
        "terminal": true,
        "ready": missing.is_empty(),
        "missing": missing,
        "generated": false,
        "format": fmt,
        "alpha": mov || alphaexp || matte || png,
        "matte": matte,
        "alphaexp": alphaexp,
        "layers": layers,
        "renderer": renderer,
        "vkCodec": vk_codec,
        "vkPreset": vk_preset,
        "hwaccels": hwaccels,
        "audioOnly": audio_only,
        "audioFormat": audio_format,
        "width": width,
        "height": height,
        "start": start,
        "end": end,
        "frames": end - start,
        "fps": fps,
        "seconds": (end - start) as f64 / fps as f64,
        "audio": use_audio,
        "srt": !png && !audio_only && a["srt"] == true,
        "crf": a["crf"].as_u64().unwrap_or(18),
        "directory": dir,
        "baseName": base_name,
        "path": "",
        "alphaPath": "",
        "colorPath": "",
        "subtitle": "",
        "warnings": [],
        "logs": [],
        "message": "",
    });
    plan["dup"] = json!(!png && !audio_only);
    plan["rawMatte"] = json!(matte);
    plan["mainPng"] = json!(main_png);
    plan["h264Pipe"] = json!(h264_pipe);
    if a["generate"] != true {
        return Ok(plan);
    }
    if !missing.is_empty() {
        return Err(missing.join("；"));
    }
    let mut sub = String::new();
    if plan["srt"] == true {
        let mut copy = tl.clone();
        copy.segments.retain_mut(|s| {
            if s.stmt_start != s.start
                || s.dialogue.is_none()
                || s.stmt_end.max(s.end) <= start
                || s.start >= end
            {
                return false;
            }
            s.stmt_end = s.stmt_end.max(s.end).min(end) - start;
            s.start = s.start.saturating_sub(start);
            s.stmt_start = s.start;
            s.end = s.stmt_end;
            s.frames = s.end - s.start;
            true
        });
        copy.cues.retain_mut(|c| {
            if c.id != "global.subtitle" || c.start >= end || c.start + c.frames <= start {
                return false;
            }
            let until = (c.start + c.frames).min(end) - start;
            c.start = c.start.saturating_sub(start);
            c.frames = until - c.start;
            true
        });
        sub = kexport::export_srt(&copy);
    }
    plan["id"] = json!(id);
    plan["terminal"] = json!(false);
    plan["phase"] = json!("准备画面");
    plan["logs"] = json!([format!(
        "\x1b[36m[VideoBegin]\x1b[0m format={} {}x{} @ {}fps frames={}",
        fmt,
        width,
        height,
        fps,
        end - start
    )]);
    let task = Arc::new(Task {
        status: Mutex::new(plan.clone()),
        cancel: AtomicBool::new(false),
    });
    let view = Arc::new(App {
        frontend: front,
        projects: app.projects.clone(),
        last: Mutex::new(None),
        preview: Default::default(),
        asset_roots: Mutex::new(media_roots(app)),
        source_files: Mutex::new(app.source_files.lock().unwrap().clone()),
        search_roots: vec![],
        current_root: Mutex::new(
            a["_root"]
                .as_str()
                .map(PathBuf::from)
                .or_else(|| app.current_root.lock().unwrap().clone()),
        ),
        rgpj: Mutex::new(None),
        started: Instant::now(),
    });
    let payload = serde_json::to_vec(&json!({
        "doc": doc,
        "timeline": tl,
        "summary": kernel_summary(&b),
        "rulesRevision": moworkshop_kernel::rules::revision(),
        "plan": plan,
        "biaSize": a["biaSize"],
        "heartGap": a["heartGap"],
        "biaFont": a["biaFont"],
        "heartPic": a["heartPic"],
        "heartShape": a["heartShape"],
    }))
    .map_err(|e| e.to_string())?;
    {
        let mut all = jobs().lock().unwrap();
        if all
            .values()
            .any(|j| j.status.lock().unwrap()["terminal"] != true)
        {
            return Err("已有出片任务运行中，请完成或取消后重试".into());
        }
        if all.len() >= 32 {
            all.clear();
        }
        all.insert(id.clone(), task.clone());
    }
    logging::log_event(
        app,
        "INFO",
        "export",
        format!(
            "出片开始：{} · format={} · {}×{} · {} 帧 · 目录 {}",
            base_name,
            fmt,
            width,
            height,
            end - start,
            dir.display()
        ),
    );
    let job = Job {
        app: view,
        payload,
        plan: plan.clone(),
        srt: sub,
        dir,
        base_name,
        ffmpeg: ffmpeg.unwrap_or_default(),
        edge: edge.unwrap(),
        task: task.clone(),
    };
    let work = move || {
        let started = Instant::now();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| job.execute()))
            .unwrap_or_else(|_| Err("渲染进程异常退出".to_string()));
        let mut v = task.status.lock().unwrap();
        v["terminal"] = json!(true);
        match result {
            Ok((movie, alpha_out, srt, warn, color_out)) => {
                logging::log_event(
                    &job.app,
                    "INFO",
                    "export",
                    format!(
                        "出片完成：{} · {}（{} ms）",
                        job.base_name,
                        movie.display(),
                        started.elapsed().as_millis()
                    ),
                );
                v["generated"] = json!(true);
                v["phase"] = json!("完成");
                v["path"] = json!(movie);
                v["alphaPath"] = json!(alpha_out);
                v["colorPath"] = json!(color_out);
                v["subtitle"] = json!(srt);
                v["warnings"] = warn;
            }
            Err(e) => {
                logging::log_event(
                    &job.app,
                    "ERROR",
                    "export",
                    format!(
                        "出片失败：{} · {}（{} ms）",
                        job.base_name,
                        e,
                        started.elapsed().as_millis()
                    ),
                );
                v["ok"] = json!(false);
                v["phase"] = json!(if task.cancel.load(Ordering::Relaxed) {
                    "已取消"
                } else {
                    "失败"
                });
                v["message"] = json!(e);
            }
        }
        v.clone()
    };
    if background {
        thread::spawn(work);
        Ok(plan)
    } else {
        let v = work();
        if v["generated"] == true {
            Ok(v)
        } else {
            Err(v["message"].as_str().unwrap_or("渲染失败").to_owned())
        }
    }
}
// 临时目录只由本任务创建；无论浏览器解码失败、取消或编码错误都不留下半成品。
struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        // Windows 上浏览器的子进程可能晚几秒才释放临时配置目录。
        for attempt in 0..=32 {
            match fs::remove_dir_all(&self.0) {
                Ok(()) => return,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound && !self.0.exists() => return,
                Err(e) if attempt == 32 => {
                    eprintln!("清理出片临时目录失败 {}：{e}", self.0.display());
                    return;
                }
                Err(_) => thread::sleep(Duration::from_millis(50 + 25 * attempt.min(10))),
            }
        }
    }
}
struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
impl Job {
    fn encoder(&self, dir: &Path, audio: bool, matte_target: bool) -> Result<Process> {
        let fmt = self.plan["format"].as_str().unwrap_or("mp4");
        let mov = fmt == "mov";
        let matte = fmt == "matte";
        let audio_only = fmt == "audio";
        let alphaexp = fmt == "mp4" && self.plan["alphaexp"] == true;
        let crf = self.plan["crf"].as_u64().unwrap_or(18);
        let hw_requested = self.plan["hwaccels"] == true;
        let renderer = self.plan["renderer"].as_str().unwrap_or("echo");
        let vk_codec = self.plan["vkCodec"].as_str().unwrap_or("h264");
        let vk_preset = self.plan["vkPreset"].as_str().unwrap_or("");
        let is_vk_main = !matte_target
            && renderer == "voukoder"
            && !mov
            && !audio_only
            && (fmt == "mp4" || fmt == "matte");
        let want_hevc = is_vk_main && vk_codec == "hevc";
        let want_10bit = want_10bit_hevc(is_vk_main, want_hevc, vk_preset);
        let software = if want_hevc { "libx265" } else { "libx264" };
        let gpu_pick = if !audio && !matte_target && hw_requested && !mov && !audio_only {
            Some(pick_gpu_encoder_detail(
                &self.ffmpeg,
                if want_hevc { "hevc" } else { "h264" },
                want_10bit,
            ))
        } else {
            None
        };
        let gpu = gpu_pick.as_ref().and_then(|p| p.encoder);
        let use_gpu = gpu.is_some();
        let main_legacy_nvenc = gpu_pick.as_ref().is_some_and(|p| p.legacy_nvenc);
        let v_codec = gpu.unwrap_or(software);
        let main_is_10bit = if use_gpu {
            gpu_pick.as_ref().is_some_and(|p| p.ten_bit)
        } else {
            want_10bit
        };
        let main_vk_preset = if use_gpu && !main_is_10bit && want_10bit {
            match vk_preset {
                "high10" => "high8",
                "general10" | "anime10" => "general8",
                other => other,
            }
        } else {
            vk_preset
        };
        // 黑白蒙版与 Alpha 通道均支持 GPU 硬件编码：探测通过双路并发会话则走显卡，受限时仅蒙版回退 libx264。
        let mut matte_single_gpu_available = false;
        let mask_gpu: Option<&'static str> = if !audio && hw_requested && !mov && !audio_only && (matte_target || alphaexp) {
            let candidate = pick_gpu_encoder_detail(&self.ffmpeg, "h264", false).encoder;
            if let Some(m_enc) = candidate {
                let main_ref = if matte_target {
                    let main_codec = if renderer == "voukoder" && vk_codec == "hevc" {
                        "hevc"
                    } else {
                        "h264"
                    };
                    let main_10 = renderer == "voukoder"
                        && vk_codec == "hevc"
                        && matches!(vk_preset, "general10" | "anime10" | "high10");
                    let p = pick_gpu_encoder_detail(&self.ffmpeg, main_codec, main_10);
                    p.encoder.map(|enc| (enc, p.ten_bit, p.legacy_nvenc))
                } else {
                    gpu.map(|enc| (enc, main_is_10bit, main_legacy_nvenc))
                };
                match main_ref {
                    Some((main_enc, m10, m_leg)) => {
                        matte_single_gpu_available = true;
                        probe_dual_gpu(&self.ffmpeg, main_enc, m10, m_leg, m_enc).then_some(m_enc)
                    }
                    None => Some(m_enc),
                }
            } else {
                None
            }
        } else {
            None
        };
        if !audio && !audio_only && !mov {
            let target = if matte_target {
                "黑白蒙版".to_string()
            } else if is_vk_main {
                if want_hevc {
                    format!("Voukoder 渲染 · HEVC 预设 {vk_preset}")
                } else {
                    format!("Voukoder 渲染 · H.264 预设 {vk_preset}")
                }
            } else {
                "回声工坊原生算法".to_string()
            };
            let codec_note = if matte_target {
                if let Some(m_enc) = mask_gpu {
                    format!("GPU 硬件编码 {m_enc}（高质量灰度蒙版，tv 色域）")
                } else if hw_requested && matte_single_gpu_available {
                    format!(
                        "libx264（双路 GPU 会话不可用，蒙版自动回退软编码 CRF {}）",
                        crf.min(12)
                    )
                } else if hw_requested {
                    format!(
                        "libx264（硬件不可用，自动回退软编码 CRF {}）",
                        crf.min(12)
                    )
                } else {
                    format!("libx264（高质量灰度蒙版 CRF {}）", crf.min(12))
                }
            } else if use_gpu {
                let extra = gpu_pick
                    .as_ref()
                    .map(|p| p.fallback_note.as_str())
                    .filter(|s| !s.is_empty())
                    .map(|s| format!("；{s}"))
                    .unwrap_or_default();
                if alphaexp {
                    if let Some(m_enc) = mask_gpu {
                        format!("主画面 GPU 硬件编码 {v_codec} + Alpha 蒙版 GPU 硬件编码 {m_enc}{extra}")
                    } else {
                        format!("主画面 GPU 硬件编码 {v_codec} + Alpha 蒙版 libx264（双路会话受限回退 CRF {}）{extra}", crf.min(12))
                    }
                } else {
                    format!("GPU 硬件编码 {v_codec}{extra}")
                }
            } else if hw_requested {
                let why = gpu_pick
                    .as_ref()
                    .filter(|p| !p.reasons.is_empty())
                    .map(|p| format!("：{}", p.reasons.join("；")))
                    .unwrap_or_default();
                format!("{v_codec}（硬件不可用，自动回退软编码{why}）")
            } else if alphaexp {
                format!("{v_codec} + Alpha 蒙版 libx264（CRF {}）", crf.min(12))
            } else {
                v_codec.to_string()
            };
            self.task
                .log(format!("\x1b[36m[Encoder]\x1b[0m {target} · {codec_note}"));
        }
        let mut cmd = krender::media_command(&self.ffmpeg);
        cmd.args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y"]);
        if audio_only {
            let afmt = self.plan["audioFormat"].as_str().unwrap_or("mp3");
            cmd.args(["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "pipe:0"]);
            if afmt == "wav" {
                cmd.args(["-c:a", "pcm_s16le"]).arg(dir.join("movie.wav"));
            } else {
                cmd.args(["-c:a", "libmp3lame", "-b:a", "256k"])
                    .arg(dir.join("movie.mp3"));
            }
        } else if audio {
            let (silent_name, out_name) = if matte_target {
                ("matte-silent.mp4", "matte.mp4")
            } else if mov {
                ("silent.mov", "movie.mov")
            } else {
                ("silent.mp4", "movie.mp4")
            };
            let silent = dir.join(silent_name);
            cmd.arg("-i").arg(silent).args([
                "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "pipe:0", "-map", "0:v:0", "-map",
                "1:a:0", "-c:v", "copy",
            ]);
            if mov {
                cmd.args(["-c:a", "pcm_s16le"]).arg(dir.join(out_name));
            } else {
                cmd.args(["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"])
                    .arg(dir.join(out_name));
            }
        } else if mov {
            cmd.args([
                "-f",
                "image2pipe",
                "-framerate",
                &self.plan["fps"].to_string(),
                "-vcodec",
                "png",
                "-i",
                "pipe:0",
                "-an",
                "-c:v",
                "prores_ks",
                "-profile:v",
                "4444",
                "-pix_fmt",
                "yuva444p10le",
            ])
            .arg(dir.join(if self.plan["audio"] == false {
                "movie.mov"
            } else {
                "silent.mov"
            }));
        } else if matte && matte_target {
            // 黑白蒙版：新版前端直接送 1 字节/像素无损 rawvideo gray（跳过 PNG 编解码，NVENC 实测 ~200fps）；
            // 旧调用方未设置 rawMatte 时继续兼容黑底白剪影 PNG 管道。
            if self.plan["rawMatte"] == true {
                let w = self.plan["width"].as_u64().unwrap_or(1920);
                let h = self.plan["height"].as_u64().unwrap_or(1080);
                cmd.args([
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "gray",
                    "-s",
                    &format!("{w}x{h}"),
                    "-r",
                    &self.plan["fps"].to_string(),
                    "-i",
                    "pipe:0",
                    "-an",
                ]);
            } else {
                cmd.args([
                    "-f",
                    "image2pipe",
                    "-framerate",
                    &self.plan["fps"].to_string(),
                    "-vcodec",
                    "png",
                    "-i",
                    "pipe:0",
                    "-an",
                ]);
            }
            if let Some(m_enc) = mask_gpu {
                cmd.args(mask_gpu_codec_args(m_enc, crf));
            } else {
                cmd.args(mask_codec_args(crf));
            }
            let finished = self.plan["audio"] == false;
            if finished {
                cmd.args(["-movflags", "+faststart"]);
            }
            cmd.arg(dir.join(if finished {
                "matte.mp4"
            } else {
                "matte-silent.mp4"
            }));
        } else if alphaexp {
            // 先统一转 format=rgba 再 split，防止全不透明/RGB24 PNG 帧导致 alphaextract 报 Requested planes not available。
            // 支持回声原生与 Voukoder 渲染；勾选 GPU 且双路可用时主画面与 Alpha 蒙版均走硬件编码。
            let rgb_fmt = encoder_pix_fmt(v_codec, main_is_10bit);
            let mask_fmt = mask_gpu
                .map(|m| encoder_pix_fmt(m, false))
                .unwrap_or("yuv420p");
            let filter = format!(
                "[0:v]format=rgba,split=2[rgb][a];[rgb]format={rgb_fmt}[vrgb];[a]alphaextract,format={mask_fmt}[va]"
            );
            cmd.args([
                "-f",
                "image2pipe",
                "-framerate",
                &self.plan["fps"].to_string(),
                "-vcodec",
                "png",
                "-i",
                "pipe:0",
                "-filter_complex",
                &filter,
                "-map",
                "[vrgb]",
                "-an",
            ]);
            cmd.args(codec_args_compat(
                v_codec,
                crf,
                is_vk_main,
                want_hevc,
                main_vk_preset,
                main_legacy_nvenc,
            ));
            let finished = self.plan["audio"] == false;
            if finished {
                cmd.args(["-movflags", "+faststart"]);
            }
            cmd.arg(dir.join(if finished { "movie.mp4" } else { "silent.mp4" }))
                .args(["-map", "[va]", "-an"]);
            if let Some(m_enc) = mask_gpu {
                cmd.args(mask_gpu_codec_args(m_enc, crf));
            } else {
                cmd.args(mask_codec_args(crf));
            }
            cmd.args(["-movflags", "+faststart"])
                .arg(dir.join("alpha.mp4"));
        } else {
            // 常规 MP4 或黑白蒙版的原视频流：按 plan.mainPng 决定 PNG 还是 MJPEG（与前端严格同源）。
            let input_codec = if self.plan["mainPng"] == true { "png" } else { "mjpeg" };
            cmd.args([
                "-f",
                "image2pipe",
                "-framerate",
                &self.plan["fps"].to_string(),
                "-vcodec",
                input_codec,
                "-i",
                "pipe:0",
                "-an",
            ]);
            cmd.args(codec_args_compat(
                v_codec,
                crf,
                is_vk_main,
                want_hevc,
                main_vk_preset,
                main_legacy_nvenc,
            ));
            let finished = self.plan["audio"] == false;
            if finished {
                cmd.args(["-movflags", "+faststart"]);
            }
            cmd.arg(dir.join(if finished { "movie.mp4" } else { "silent.mp4" }));
        }
        let log_file = if matte && matte_target {
            "matte-encoder.log"
        } else {
            "encoder.log"
        };
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(fs::File::create(dir.join(log_file)).map_err(err)?);
        Ok(Process(cmd.spawn().map_err(err)?))
    }
    /// WebCodecs 零重编码通道：接收浏览器直出的 Annex-B H.264 码流，仅做 MP4 封装（-c:v copy）。
    fn h264_copy_encoder(&self, dir: &Path, matte_target: bool) -> Result<Process> {
        let matte = self.plan["format"].as_str() == Some("matte");
        let finished = self.plan["audio"] == false;
        let out_name = if matte && matte_target {
            if finished {
                "matte.mp4"
            } else {
                "matte-silent.mp4"
            }
        } else if finished {
            "movie.mp4"
        } else {
            "silent.mp4"
        };
        let log_file = if matte && matte_target {
            "matte-encoder.log"
        } else {
            "encoder.log"
        };
        let mut cmd = krender::media_command(&self.ffmpeg);
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-fflags",
            "+genpts",
            "-r",
            &self.plan["fps"].to_string(),
            "-f",
            "h264",
            "-i",
            "pipe:0",
            "-an",
            "-c:v",
            "copy",
        ]);
        if finished {
            cmd.args(["-movflags", "+faststart"]);
        }
        cmd.arg(dir.join(out_name))
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(fs::File::create(dir.join(log_file)).map_err(err)?);
        Ok(Process(cmd.spawn().map_err(err)?))
    }
    fn finish(&self, proc: &mut Option<Process>, dir: &Path) -> Result<()> {
        if let Some(mut p) = proc.take() {
            drop(p.0.stdin.take());
            let now = Instant::now();
            loop {
                self.task.check()?;
                if let Some(exit) = p.0.try_wait().map_err(err)? {
                    if exit.success() {
                        break;
                    }
                    return Err(codec_error(dir));
                }
                if now.elapsed().as_secs() > 300 {
                    return Err("编码器收尾超时".into());
                }
                thread::sleep(Duration::from_millis(50));
            }
        }
        Ok(())
    }
    fn probe_media_duration(&self, path: &Path) -> Option<f64> {
        let probe_name = if cfg!(windows) {
            "ffprobe.exe"
        } else {
            "ffprobe"
        };
        let cand = self.ffmpeg.with_file_name(probe_name);
        let exe = if cand.is_file() {
            cand
        } else {
            PathBuf::from(probe_name)
        };
        let out = krender::media_command(&exe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
            ])
            .arg(path)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let s = String::from_utf8_lossy(&out.stdout);
        let d = s.trim().parse::<f64>().ok()?;
        (d.is_finite() && d > 0.0).then_some(d)
    }
    /// 把时间轴上用到的视频按导出帧率预抽取成 JPEG 帧序列（放在本次任务的临时目录里）。
    /// 非循环素材仅按导出区间实际用到的 [offset, offset+span] 裁剪抽取，避免长素材全量落盘拖慢启动。
    fn prepare_video_frames(&self, dir: &Path) -> (Value, HashMap<String, PathBuf>) {
        let mut map = serde_json::Map::new();
        let mut dirs: HashMap<String, PathBuf> = HashMap::new();
        let Ok(payload) = serde_json::from_slice::<Value>(&self.payload) else {
            return (Value::Object(map), dirs);
        };
        let fps = self.plan["fps"].as_u64().unwrap_or(30).max(1);
        let start = self.plan["start"].as_u64().unwrap_or(0);
        let end = self.plan["end"].as_u64().unwrap_or(start);
        let total = payload["timeline"]["totalFrames"].as_u64().unwrap_or(0);
        struct SrcWin {
            min_from: f64,
            max_end: f64,
            any_loop: bool,
        }
        let mut srcs: Vec<String> = Vec::new();
        let mut wins: HashMap<String, SrcWin> = HashMap::new();
        if let Some(cues) = payload["timeline"]["cues"].as_array() {
            for c in cues {
                if c["kind"].as_str() != Some("video") || c["muted"].as_bool() == Some(true) {
                    continue;
                }
                let Some(src) = c["params"]["src"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                let cs = c["start"].as_u64().unwrap_or(0);
                let cf = c["frames"].as_u64().unwrap_or(0);
                let ce = if cf > 0 {
                    cs.saturating_add(cf)
                } else {
                    total.max(cs + 1)
                };
                if ce <= start || cs >= end {
                    continue;
                }
                let p = &c["params"];
                let from = p["from"].as_f64().unwrap_or(0.0).max(0.0);
                let rate = p["rate"].as_f64().unwrap_or(1.0).max(0.01);
                let loop_on = matches!(p["loop"].as_bool(), Some(true))
                    || matches!(p["loop"].as_str(), Some("loop" | "pingpong" | "1" | "true"))
                    || matches!(p["loopMode"].as_str(), Some("loop" | "pingpong"));
                let vis_s = cs.max(start);
                let vis_e = ce.min(end);
                let s0 = from + (vis_s.saturating_sub(cs) as f64) * rate / (fps as f64);
                let s1 = from + (vis_e.saturating_sub(cs) as f64) * rate / (fps as f64);
                if let Some(w) = wins.get_mut(src) {
                    w.min_from = w.min_from.min(s0);
                    w.max_end = w.max_end.max(s1);
                    w.any_loop |= loop_on;
                } else {
                    srcs.push(src.to_string());
                    wins.insert(
                        src.to_string(),
                        SrcWin {
                            min_from: s0,
                            max_end: s1,
                            any_loop: loop_on,
                        },
                    );
                }
            }
        }
        let mut children = Vec::new();
        for (i, src) in srcs.into_iter().enumerate() {
            let Ok(path) = asset_target(&self.app, &src) else {
                continue;
            };
            if !path.is_file() {
                continue;
            }
            let id = format!("v{}", i + 1);
            let folder = dir.join(format!("vf-{id}"));
            if fs::create_dir_all(&folder).is_err() {
                continue;
            }
            let win = wins.get(&src);
            let source_dur = self.probe_media_duration(&path);
            let mut offset = 0.0f64;
            let mut span_opt: Option<f64> = None;
            let mut max_frames = 36000u64;
            if let Some(w) = win {
                if !w.any_loop {
                    let lead = (w.min_from - 0.5).max(0.0);
                    let tail = w.max_end + 0.5;
                    let full_d = source_dur.unwrap_or(tail + 10.0);
                    if lead > 0.5 || tail + 1.0 < full_d {
                        offset = lead;
                        let span = (tail - offset).max(0.5).min((full_d - offset).max(0.5));
                        span_opt = Some(span);
                        max_frames = ((span * fps as f64).ceil() as u64 + 60).clamp(1, 36000);
                    }
                }
            }
            let mut cmd = krender::media_command(&self.ffmpeg);
            cmd.args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y"]);
            if offset > 0.0 {
                cmd.args(["-accurate_seek", "-ss", &format!("{offset:.3}")]);
            }
            cmd.arg("-i").arg(&path);
            if let Some(span) = span_opt {
                cmd.args(["-t", &format!("{span:.3}")]);
            }
            cmd.args([
                "-an",
                "-vf",
                &format!("fps={fps}"),
                "-q:v",
                "2",
                "-start_number",
                "0",
                "-frames:v",
                &max_frames.to_string(),
            ])
            .arg(folder.join("%05d.jpg"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
            if let Ok(child) = cmd.spawn() {
                children.push((src, id, folder, offset, source_dur, child));
            }
        }
        for (src, id, folder, offset, source_dur, mut child) in children {
            let _ = child.wait();
            let count = fs::read_dir(&folder)
                .map(|rd| {
                    rd.flatten()
                        .filter(|e| {
                            e.path().extension().and_then(|x| x.to_str()) == Some("jpg")
                        })
                        .count()
                })
                .unwrap_or(0);
            if count == 0 {
                let _ = fs::remove_dir_all(&folder);
                continue;
            }
            self.task.log(format!(
                "\x1b[36m[VideoCache]\x1b[0m {src} → {count} 帧（按导出区间裁剪，起始 {offset:.2}s）"
            ));
            let mut meta = json!({"id": id, "fps": fps, "count": count, "offset": offset});
            if let Some(d) = source_dur {
                meta["sourceDur"] = json!(d);
            }
            map.insert(src, meta);
            dirs.insert(id, folder);
        }
        (Value::Object(map), dirs)
    }
    fn execute(&self) -> Result<(PathBuf, String, String, Value, String)> {
        let id = self.plan["id"].as_str().unwrap();
        let token = nonce();
        let fmt = self.plan["format"].as_str().unwrap_or("mp4");
        let png = fmt == "png";
        let mov = fmt == "mov";
        let matte = fmt == "matte";
        let audio_only = fmt == "audio";
        let raw_matte = matte && self.plan["rawMatte"] == true;
        let h264_pipe = self.plan["h264Pipe"] == true && !png && !audio_only;
        let matte_frame_bytes = self.plan["width"].as_u64().unwrap_or(0)
            * self.plan["height"].as_u64().unwrap_or(0);
        let alphaexp = fmt == "mp4" && self.plan["alphaexp"] == true;
        let voukoder = self.plan["renderer"].as_str() == Some("voukoder");
        let is_png_stream = if let Some(b) = self.plan["mainPng"].as_bool() {
            b
        } else {
            mov || alphaexp || (voukoder && (fmt == "mp4" || matte))
        };
        let audio_ext = self.plan["audioFormat"].as_str().unwrap_or("mp3");
        let audio = self.plan["audio"] == true;
        let frames = self.plan["frames"].as_u64().unwrap();
        let fps = self.plan["fps"].as_u64().unwrap();
        // 临时工作区放在导出根目录；真正成功发布时才创建「项目名-剧本名-时间」子文件夹。
        let work_root = self
            .dir
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| self.dir.clone());
        fs::create_dir_all(&work_root).map_err(err)?;
        let path = work_root.join(format!(".tmp-{id}"));
        fs::create_dir(&path).map_err(err)?;
        let tmp = Scratch(path);
        let dir = &tmp.0;
        // 视频素材按帧号预抽取成 JPEG，出片页不再逐帧 seek `<video>`。
        let (video_frames, vframe_dirs) = if audio_only || frames <= 1 {
            (Value::Object(Default::default()), HashMap::new())
        } else {
            self.prepare_video_frames(dir)
        };
        let payload_bytes = {
            let mut pv: Value =
                serde_json::from_slice(&self.payload).unwrap_or_else(|_| json!({}));
            pv["videoFrames"] = video_frames;
            serde_json::to_vec(&pv).unwrap_or_else(|_| self.payload.clone())
        };
        let vframe_dirs = Arc::new(vframe_dirs);
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(err)?;
        let addr = listener.local_addr().map_err(err)?;
        listener.set_nonblocking(true).map_err(err)?;
        let mut browser = Process(
            krender::media_command(&self.edge)
                .args([
                    "--headless=new",
                    "--no-first-run",
                    "--no-default-browser-check",
                    "--disable-background-networking",
                    "--disable-sync",
                    "--disable-extensions",
                    "--disable-component-update",
                    "--disable-background-timer-throttling",
                    "--disable-renderer-backgrounding",
                    "--mute-audio",
                    "--disable-features=msEdgeFirstRunExperience,msImportOnLaunch",
                    // 父进程若带着兼容层（如 __COMPAT_LAYER），Edge 会先启动一个引导进程再带着
                    // --edge-skip-compat-layer-relaunch 重新拉起真正的无头进程，引导进程立刻以 0 退出。
                    // 直接跳过兼容层重启并清掉继承的兼容层环境变量，避免误判「浏览器提前退出」。
                    "--edge-skip-compat-layer-relaunch",
                ])
                .arg(format!("--user-data-dir={}", dir.join("browser").display()))
                .arg(format!("http://{addr}/movie.html#{token}"))
                .env_remove("__COMPAT_LAYER")
                .env("TMP", dir)
                .env("TEMP", dir)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(err)?,
        );
        let mut proc = if png || audio_only || h264_pipe {
            None
        } else {
            Some(self.encoder(dir, false, false)?)
        };
        // 黑白蒙版导出同时编码原视频与蒙版两条流；启用 h264Pipe 时延迟至浏览器握手后按实际通道拉起。
        let mut mproc = if matte && !h264_pipe {
            Some(self.encoder(dir, false, true)?)
        } else {
            None
        };
        let (tx, rx) = mpsc::sync_channel::<Packet>(2);
        let mut n = 0;
        let mut n_matte = 0u64;
        let mut pcm = 0u64;
        let mut mixing = false;
        let mut h264_mode = false;
        let mut last = Instant::now();
        let mut serial = 0u64;
        let mut last_frame: Vec<u8> = Vec::new();
        let mut last_matte: Vec<u8> = Vec::new();
        let progress_step = fps.max(1) * 2;
        let app = self.app.clone();
        let secret = Arc::new(token);
        let mut warnings = json!([]);
        loop {
            self.task.check()?;
            if last.elapsed().as_secs() > 120 {
                return Err(format!("无头浏览器等待超时，最后完成 {n} 帧"));
            }
            if let Some(code) = browser.0.try_wait().map_err(err)? {
                return Err(format!("浏览器提前退出：{code}"));
            }
            while Arc::strong_count(&secret) < 25 {
                let Ok((stream, _)) = listener.accept() else {
                    break;
                };
                let (app, key, send, vf) = (
                    app.clone(),
                    secret.clone(),
                    tx.clone(),
                    vframe_dirs.clone(),
                );
                thread::spawn(move || {
                    let _ = receive(stream, app, &key, vf, send);
                });
            }
            let Ok(Packet {
                mut socket,
                serial: seq,
                kind,
                bytes,
            }) = rx.recv_timeout(Duration::from_millis(2))
            else {
                continue;
            };
            // 上一批已写管道、但浏览器未收到确认时，只补回执，不能多写一帧。
            if seq < serial && seq + 1 == serial && seq > 0 {
                let _ = send_bytes(&mut socket, "text/plain", b"ok");
                continue;
            }
            if seq == 0 && serial == 1 && kind == "/snapshot" {
                let _ = send_bytes(&mut socket, "application/json", &payload_bytes);
                continue;
            }
            if seq != serial {
                return Err("出片批次不连续".into());
            }
            last = Instant::now();
            match kind.as_str() {
                "/snapshot" if serial == 0 => {
                    if send_bytes(&mut socket, "application/json", &payload_bytes).is_ok() {
                        serial = 1;
                    }
                    continue;
                }
                "/failed" => {
                    return Err(format!(
                        "第 {} 帧附近：{}",
                        self.plan["start"].as_u64().unwrap() + n,
                        String::from_utf8_lossy(&bytes)
                            .chars()
                            .take(420)
                            .collect::<String>()
                    ))
                }
                "/mix" if (n == frames || audio_only)
                    && (!matte || n_matte == frames)
                    && audio
                    && !mixing =>
                {
                    self.finish(&mut proc, dir)?;
                    if matte {
                        self.finish(&mut mproc, dir)?;
                    }
                    // 长片编码收尾可能超过 120s，重置无头浏览器等待计时避免误报超时。
                    last = Instant::now();
                    proc = Some(self.encoder(dir, true, false)?);
                    if matte {
                        mproc = Some(self.encoder(dir, true, true)?);
                    }
                    mixing = true;
                    n = frames;
                    self.task.update("混合声音", n);
                    self.task
                        .log("\x1b[32m[AudioMix]\x1b[0m 开始混录 48kHz 音频轨");
                }
                "/pcm" if mixing && bytes.len() % 8 == 0 => {
                    pcm += bytes.len() as u64 / 8;
                    write_pipe(&mut proc, &bytes, dir)?;
                    if matte {
                        write_pipe(&mut mproc, &bytes, dir)?;
                    }
                }
                "/done" if n == frames
                    && (!matte || n_matte == frames)
                    && audio == mixing =>
                {
                    if audio && pcm != (frames * 48000 + fps / 2) / fps {
                        return Err(format!("声音长度不一致，实际 {pcm} 个采样"));
                    }
                    if let Ok(Value::Array(list)) = serde_json::from_slice(&bytes) {
                        warnings = Value::Array(list);
                    }
                    self.finish(&mut proc, dir)?;
                    if matte {
                        self.finish(&mut mproc, dir)?;
                    }
                    self.task.check()?;
                    self.task.log("\x1b[32m[Done]\x1b[0m 编码封包完成");
                    let _ = send_bytes(&mut socket, "text/plain", b"ok");
                    break;
                }
                "/mode/h264" if h264_pipe && !mixing && !h264_mode && n == 0 && n_matte == 0 => {
                    h264_mode = true;
                    let hw_label = if String::from_utf8_lossy(&bytes).contains("hw") {
                        "WebCodecs 硬件 H.264"
                    } else {
                        "WebCodecs 高速 H.264"
                    };
                    self.task.log(format!(
                        "\x1b[36m[Encoder]\x1b[0m {hw_label} → FFmpeg 零重编码直封装 (-c:v copy)"
                    ));
                    proc = Some(self.h264_copy_encoder(dir, false)?);
                    if matte {
                        self.task.log(format!(
                            "\x1b[36m[Encoder]\x1b[0m 黑白蒙版 · {hw_label}（零重编码直封装，-c:v copy）"
                        ));
                        mproc = Some(self.h264_copy_encoder(dir, true)?);
                    }
                }
                _ if kind.starts_with("/h264/") && h264_mode && !mixing => {
                    let count = kind[6..].parse::<u64>().map_err(|_| "H.264 批次格式错误")?;
                    if !(1..=120).contains(&count) || n + count > frames || bytes.is_empty() {
                        return Err("H.264 帧数异常".into());
                    }
                    write_pipe(&mut proc, &bytes, dir)?;
                    let prev_n = n;
                    n += count;
                    self.task.update("绘制画面", n);
                    if n == frames || n / progress_step > prev_n / progress_step {
                        self.task.log(format!(
                            "\x1b[33m[Progress]\x1b[0m {}/{} 帧 ({:.0}%)",
                            n,
                            frames,
                            (n as f64 / frames.max(1) as f64) * 100.0
                        ));
                    }
                }
                _ if kind.starts_with("/mh264/") && h264_mode && matte && !mixing => {
                    let count = kind[7..].parse::<u64>().map_err(|_| "H.264 蒙版批次格式错误")?;
                    if !(1..=120).contains(&count) || n_matte + count > frames || bytes.is_empty() {
                        return Err("H.264 蒙版帧数异常".into());
                    }
                    write_pipe(&mut mproc, &bytes, dir)?;
                    n_matte += count;
                }
                _ if kind.starts_with("/frames/") && !mixing && !audio_only && !h264_mode => {
                    if !png && proc.is_none() {
                        proc = Some(self.encoder(dir, false, false)?);
                        if matte && mproc.is_none() {
                            mproc = Some(self.encoder(dir, false, true)?);
                        }
                    }
                    let count = kind[8..].parse::<u64>().map_err(|_| "帧批次格式错误")?;
                    if !(1..=16).contains(&count) || n + count > frames {
                        return Err("帧数异常".into());
                    }
                    if png {
                        if !bytes.starts_with(b"\x89PNG") {
                            return Err("不是有效 PNG".into());
                        }
                        fs::write(dir.join("movie.png"), &bytes).map_err(err)?;
                    } else if is_png_stream {
                        if !bytes.starts_with(b"\x89PNG") {
                            return Err("画面帧不是有效 PNG".into());
                        }
                        write_pipe(&mut proc, &bytes, dir)?;
                    } else {
                        if !bytes.starts_with(&[255, 216]) || !bytes.ends_with(&[255, 217]) {
                            return Err("画面不完整".into());
                        }
                        write_pipe(&mut proc, &bytes, dir)?;
                    }
                    if !png && count == 1 {
                        last_frame.clear();
                        last_frame.extend_from_slice(&bytes);
                    }
                    let prev_n = n;
                    n += count;
                    self.task.update("绘制画面", n);
                    if n == frames || n / progress_step > prev_n / progress_step {
                        self.task.log(format!(
                            "\x1b[33m[Progress]\x1b[0m {}/{} 帧 ({:.0}%)",
                            n,
                            frames,
                            (n as f64 / frames.max(1) as f64) * 100.0
                        ));
                    }
                }
                _ if kind.starts_with("/matte/") && matte && !mixing && !h264_mode => {
                    let count = kind[7..].parse::<u64>().map_err(|_| "蒙版批次格式错误")?;
                    if !(1..=16).contains(&count) || n_matte + count > frames {
                        return Err("蒙版帧数异常".into());
                    }
                    if raw_matte {
                        if matte_frame_bytes == 0
                            || bytes.len() as u64 != matte_frame_bytes.saturating_mul(count)
                        {
                            return Err("蒙版原始帧尺寸不匹配".into());
                        }
                    } else if !bytes.starts_with(b"\x89PNG") {
                        return Err("蒙版帧不是有效 PNG".into());
                    }
                    write_pipe(&mut mproc, &bytes, dir)?;
                    if count == 1 {
                        last_matte.clear();
                        last_matte.extend_from_slice(&bytes);
                    }
                    n_matte += count;
                }
                _ if kind.starts_with("/dup/") && !mixing && !audio_only && !png => {
                    let count = kind[5..].parse::<u64>().map_err(|_| "重复帧格式错误")?;
                    if !(1..=120).contains(&count)
                        || n + count > frames
                        || last_frame.is_empty()
                        || (matte && (n_matte + count > frames || last_matte.is_empty()))
                    {
                        return Err("重复帧数量或缓存异常".into());
                    }
                    for _ in 0..count {
                        write_pipe(&mut proc, &last_frame, dir)?;
                        if matte {
                            write_pipe(&mut mproc, &last_matte, dir)?;
                        }
                    }
                    let prev_n = n;
                    n += count;
                    if matte {
                        n_matte += count;
                    }
                    self.task.update("绘制画面", n);
                    if n == frames || n / progress_step > prev_n / progress_step {
                        self.task.log(format!(
                            "\x1b[33m[Progress]\x1b[0m {}/{} 帧 ({:.0}%)",
                            n,
                            frames,
                            (n as f64 / frames.max(1) as f64) * 100.0
                        ));
                    }
                }
                _ => return Err(format!("出片数据顺序错误：{kind}")),
            }
            serial += 1;
            let _ = send_bytes(&mut socket, "text/plain", b"ok");
        }
        drop(browser);
        self.task.check()?;
        let base = self.base_name.as_str();
        let name = if matte {
            format!("{base}-黑白蒙版")
        } else {
            base.to_string()
        };
        let ext = match fmt {
            "png" => "png",
            "mov" => "mov",
            "audio" => audio_ext,
            _ => "mp4",
        };
        let out = self.dir.join(format!("{name}.{ext}"));
        let src = dir.join(if matte {
            "matte.mp4".to_string()
        } else {
            format!("movie.{ext}")
        });
        if fs::metadata(&src).map_err(err)?.len() == 0 {
            return Err("生成了空文件".into());
        }
        fs::create_dir_all(&self.dir).map_err(err)?;
        let mut subtitle = String::new();
        let fail_cleanup = |subtitle: &str, color_out: &str, alpha_out: &str| {
            if !subtitle.is_empty() {
                let _ = fs::remove_file(subtitle);
            }
            if !alpha_out.is_empty() {
                let _ = fs::remove_file(alpha_out);
            }
            if !color_out.is_empty() {
                let _ = fs::remove_file(color_out);
            }
            let _ = fs::remove_dir(&self.dir);
        };
        if self.plan["srt"] == true {
            let s = self.dir.join(format!("{base}.srt"));
            if let Err(e) = fs::write(dir.join("movie.srt"), &self.srt)
                .and_then(|_| publish_file(&dir.join("movie.srt"), &s))
            {
                fail_cleanup(&s.to_string_lossy(), "", "");
                return Err(format!("无法发布字幕：{e}"));
            }
            subtitle = s.to_string_lossy().into_owned();
        }
        let mut color_out = String::new();
        if matte {
            let color_src = dir.join("movie.mp4");
            if fs::metadata(&color_src).map(|m| m.len()).unwrap_or(0) == 0 {
                fail_cleanup(&subtitle, "", "");
                return Err("生成了空的原视频文件".into());
            }
            let color_dst = self.dir.join(format!("{base}.mp4"));
            if let Err(e) = publish_file(&color_src, &color_dst) {
                fail_cleanup(&subtitle, "", "");
                return Err(format!("无法发布原视频：{e}"));
            }
            color_out = color_dst.to_string_lossy().into_owned();
        }
        let mut alpha_out = String::new();
        if alphaexp {
            let alpha_src = dir.join("alpha.mp4");
            if fs::metadata(&alpha_src).map(|m| m.len()).unwrap_or(0) == 0 {
                fail_cleanup(&subtitle, &color_out, "");
                return Err("未能生成有效的 Alpha 蒙版文件 (.alpha.mp4)".into());
            }
            let alpha_dst = self.dir.join(format!("{base}.alpha.mp4"));
            if let Err(e) = publish_file(&alpha_src, &alpha_dst) {
                fail_cleanup(&subtitle, &color_out, "");
                return Err(format!("无法发布 Alpha 蒙版文件：{e}"));
            }
            alpha_out = alpha_dst.to_string_lossy().into_owned();
        }
        if let Err(e) = publish_file(&src, &out) {
            fail_cleanup(&subtitle, &color_out, &alpha_out);
            return Err(format!("无法发布成片：{e}"));
        }
        Ok((out, alpha_out, subtitle, warnings, color_out))
    }
}
fn codec_error(dir: &Path) -> String {
    let main_log = fs::read_to_string(dir.join("encoder.log")).unwrap_or_default();
    let matte_log = fs::read_to_string(dir.join("matte-encoder.log")).unwrap_or_default();
    let mut detail = main_log.trim().to_string();
    if !matte_log.trim().is_empty() {
        if !detail.is_empty() {
            detail.push_str(" | 蒙版: ");
        } else {
            detail.push_str("蒙版: ");
        }
        detail.push_str(matte_log.trim());
    }
    format!(
        "FFmpeg 编码失败：{}",
        detail.chars().take(550).collect::<String>()
    )
}
fn write_pipe(p: &mut Option<Process>, bytes: &[u8], dir: &Path) -> Result<()> {
    p.as_mut()
        .and_then(|v| v.0.stdin.as_mut())
        .ok_or("编码器不可用")?
        .write_all(bytes)
        .map_err(|_| codec_error(dir))
}
struct Packet {
    serial: u64,
    socket: TcpStream,
    kind: String,
    bytes: Vec<u8>,
}
fn send_bytes_conn(
    s: &mut TcpStream,
    mime: &str,
    bytes: &[u8],
    keep_alive: bool,
) -> std::io::Result<()> {
    let conn = if keep_alive { "keep-alive" } else { "close" };
    write!(s,"HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; media-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'\r\nContent-Length: {}\r\nConnection: {conn}\r\n\r\n",bytes.len())?;
    s.write_all(bytes)
}
fn send_bytes(s: &mut TcpStream, mime: &str, bytes: &[u8]) -> std::io::Result<()> {
    send_bytes_conn(s, mime, bytes, false)
}
fn receive(
    mut s: TcpStream,
    app: Arc<App>,
    secret: &str,
    vframes: Arc<HashMap<String, PathBuf>>,
    send: mpsc::SyncSender<Packet>,
) -> std::io::Result<()> {
    // Windows 接受的连接会继承监听器的非阻塞选项，大图和视频不能半途丢掉剩余字节。
    s.set_nonblocking(false)?;
    let _ = s.set_nodelay(true);
    s.set_read_timeout(Some(Duration::from_secs(130)))?;
    s.set_write_timeout(Some(Duration::from_secs(30)))?;
    let mut leftover = Vec::<u8>::new();
    let mut buf = [0; 8192];
    for _req_idx in 0..64 {
        let mut bytes = std::mem::take(&mut leftover);
        if bytes.is_empty() {
            let n = match s.read(&mut buf) {
                Ok(0) => return Ok(()),
                Ok(n) => n,
                Err(_) => return Ok(()),
            };
            bytes.extend_from_slice(&buf[..n]);
        }
        let split = loop {
            if let Some(i) = find(&bytes, b"\r\n\r\n") {
                break i;
            }
            let n = s.read(&mut buf)?;
            if n == 0 || bytes.len() > 32768 {
                return Ok(());
            }
            bytes.extend_from_slice(&buf[..n]);
        };
        let header = String::from_utf8_lossy(&bytes[..split]).to_string();
        let mut words = header.lines().next().unwrap_or("").split_whitespace();
        let method = words.next().unwrap_or("");
        let uri = words.next().unwrap_or("");
        let version = words.next().unwrap_or("HTTP/1.1");
        let field = |name: &str| {
            header
                .lines()
                .filter_map(|l| l.split_once(':'))
                .find(|(k, _)| k.eq_ignore_ascii_case(name))
                .map(|(_, v)| v.trim())
                .unwrap_or("")
        };
        let conn_hdr = field("Connection");
        let want_keep = if conn_hdr.eq_ignore_ascii_case("close") {
            false
        } else if conn_hdr.eq_ignore_ascii_case("keep-alive") {
            true
        } else {
            version == "HTTP/1.1"
        };
        if field("Host") != s.local_addr()?.to_string() {
            return Ok(());
        }
        if method == "GET" || method == "HEAD" {
            if uri.starts_with(&format!("/api/asset?key={secret}&path=")) {
                let raw = url_decode(uri.split_once("&path=").unwrap().1);
                let ext = Path::new(&raw)
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if !matches!(
                    ext.as_str(),
                    "jpg"
                        | "jpeg"
                        | "png"
                        | "webp"
                        | "gif"
                        | "bmp"
                        | "wav"
                        | "ogg"
                        | "mp3"
                        | "flac"
                        | "aac"
                        | "opus"
                        | "wma"
                        | "aiff"
                        | "aif"
                        | "m4b"
                        | "m4a"
                        | "webm"
                        | "mp4"
                        | "mov"
                        | "mkv"
                        | "ttf" | "otf" | "ttc" | "woff" | "woff2"
                ) {
                    return Ok(());
                }
                return serve_asset_stream(
                    &mut s,
                    &app,
                    uri,
                    Some(field("Range")).filter(|x| !x.is_empty()),
                    method == "HEAD",
                );
            }
            let vprefix = format!("/vframe/{secret}/");
            if let Some(rest) = uri.strip_prefix(&vprefix) {
                let mut parts = rest.split('/');
                let (vid, file) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
                if parts.next().is_none()
                    && (1..=8).contains(&vid.len())
                    && vid.chars().all(|c| c.is_ascii_alphanumeric())
                {
                    if let Some(idx) = file
                        .strip_suffix(".jpg")
                        .and_then(|s| s.parse::<u32>().ok())
                    {
                        if let Some(folder) = vframes.get(vid) {
                            if let Ok(data) = fs::read(folder.join(format!("{idx:05}.jpg"))) {
                                send_bytes_conn(&mut s, "image/jpeg", &data, want_keep)?;
                                if want_keep {
                                    continue;
                                }
                                return Ok(());
                            }
                        }
                    }
                }
                return write!(
                    s,
                    "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
            }
            if uri == "/movie.html"
                || uri == "/skins/echo/fonts.css"
                || uri == "/skins/echo/fonts/SourceHanSansCN-Regular.otf"
                || uri.starts_with("/js/") || uri.starts_with("/assets/") {
                let (status, mime, body) = route_get(uri, &app);
                if status == 200 {
                    send_bytes_conn(&mut s, mime, &body, want_keep)?;
                    if want_keep {
                        continue;
                    }
                    return Ok(());
                }
            }
            return write!(
                s,
                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
        }
        if method != "POST" || field("X-Movie") != secret {
            return Ok(());
        }
        let Ok(serial) = field("X-Sequence").parse::<u64>() else {
            return Ok(());
        };
        let Ok(len) = field("Content-Length").parse::<usize>() else {
            return Ok(());
        };
        // 两个只读查询不消费帧包序号。
        let lookup = matches!(uri, "/api/asset/frames" | "/api/audio/envelope");
        if len > 64 * 1024 * 1024 || (lookup && len > 16384) {
            return Ok(());
        }
        let mut body = bytes.split_off(split + 4);
        if body.len() > len {
            leftover = body.split_off(len);
        } else {
            let offset = body.len();
            body.resize(len, 0);
            s.read_exact(&mut body[offset..])?;
        }
        if lookup {
            let Ok(req) = serde_json::from_slice(&body) else { return Ok(()); };
            let (_, mime, data) = route_post(uri, req, &app);
            send_bytes_conn(&mut s, mime, &data, want_keep)?;
            if want_keep {
                continue;
            }
            return Ok(());
        }
        let _ = send.send(Packet {
            serial,
            socket: s,
            kind: uri.into(),
            bytes: body,
        });
        return Ok(());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny_rgba_png(w: u32, h: u32) -> Vec<u8> {
        // 借助 ffmpeg 生成一张带透明通道的 tiny PNG，便于离线单测编码管道
        let Some(ffmpeg) = krender::find_ffmpeg() else {
            return Vec::new();
        };
        let out = krender::media_command(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                &format!("color=c=0x0088FF@0.5:s={w}x{h}:d=0.04,format=rgba"),
                "-frames:v",
                "1",
                "-f",
                "image2",
                "-vcodec",
                "png",
                "-",
            ])
            .output()
            .unwrap();
        out.stdout
    }

    #[test]
    fn ffmpeg_encodes_prores_mov_alpha_mp4_and_audio_mix() {
        let Some(ffmpeg) = krender::find_ffmpeg() else {
            return;
        };
        let png = tiny_rgba_png(64, 64);
        assert!(png.starts_with(b"\x89PNG"));
        let root = std::env::temp_dir().join(format!("mw-movie-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();

        let mk_job = |fmt: &str, extra: Value| -> Job {
            let mut plan = json!({
                "format": fmt,
                "fps": 10,
                "width": extra.get("width").cloned().unwrap_or(json!(64)),
                "height": extra.get("height").cloned().unwrap_or(json!(64)),
                "crf": 23,
                "audio": false,
                "alphaexp": extra.get("alphaexp").cloned().unwrap_or(json!(false)),
                "rawMatte": extra.get("rawMatte").cloned().unwrap_or(json!(false)),
                "hwaccels": extra.get("hwaccels").cloned().unwrap_or(json!(false)),
                "renderer": extra.get("renderer").cloned().unwrap_or(json!("echo")),
                "vkCodec": extra.get("vkCodec").cloned().unwrap_or(json!("h264")),
                "vkPreset": extra.get("vkPreset").cloned().unwrap_or(json!("")),
                "audioFormat": extra.get("audioFormat").cloned().unwrap_or(json!("mp3")),
            });
            let _ = &mut plan;
            let app = Arc::new(App {
                frontend: root.clone(),
                projects: root.clone(),
                last: Default::default(),
                preview: Default::default(),
                current_root: Default::default(),
                asset_roots: Default::default(),
                source_files: Default::default(),
                search_roots: vec![],
                rgpj: Default::default(),
                started: Instant::now(),
            });
            Job {
                app,
                payload: vec![],
                plan: plan.clone(),
                srt: String::new(),
                dir: root.clone(),
                base_name: "测试工程-测试剧本-20260101-000000".into(),
                ffmpeg: ffmpeg.clone(),
                edge: PathBuf::from("msedge.exe"),
                task: Arc::new(Task {
                    status: Mutex::new(plan),
                    cancel: AtomicBool::new(false),
                }),
            }
        };

        // 1. Alpha ProRes 4444 .mov
        let dir_mov = root.join("mov");
        fs::create_dir_all(&dir_mov).unwrap();
        let jm = mk_job("mov", json!({}));
        let mut pm = Some(jm.encoder(&dir_mov, false, false).unwrap());
        write_pipe(&mut pm, &png, &dir_mov).unwrap();
        write_pipe(&mut pm, &png, &dir_mov).unwrap();
        jm.finish(&mut pm, &dir_mov).unwrap();
        assert!(fs::metadata(dir_mov.join("movie.mov")).unwrap().len() > 100);

        // 2. alphaexp 并行 .alpha.mp4 + movie.mp4
        let dir_alp = root.join("alp");
        fs::create_dir_all(&dir_alp).unwrap();
        let ja = mk_job("mp4", json!({ "alphaexp": true }));
        let mut pa = Some(ja.encoder(&dir_alp, false, false).unwrap());
        write_pipe(&mut pa, &png, &dir_alp).unwrap();
        write_pipe(&mut pa, &png, &dir_alp).unwrap();
        ja.finish(&mut pa, &dir_alp).unwrap();
        assert!(fs::metadata(dir_alp.join("movie.mp4")).unwrap().len() > 100);
        assert!(fs::metadata(dir_alp.join("alpha.mp4")).unwrap().len() > 100);

        // 2b. alphaexp 面对无 Alpha 平面的不透明 PNG 也不应崩溃
        let opaque_png = {
            let out = krender::media_command(&ffmpeg)
                .args([
                    "-hide_banner", "-loglevel", "error",
                    "-f", "lavfi", "-i", "color=c=0x112233:s=64x64:d=0.04",
                    "-frames:v", "1", "-f", "image2", "-vcodec", "png", "-",
                ])
                .output()
                .unwrap();
            out.stdout
        };
        let dir_op = root.join("alp_opaque");
        fs::create_dir_all(&dir_op).unwrap();
        let jo = mk_job("mp4", json!({ "alphaexp": true }));
        let mut po = Some(jo.encoder(&dir_op, false, false).unwrap());
        write_pipe(&mut po, &opaque_png, &dir_op).unwrap();
        write_pipe(&mut po, &opaque_png, &dir_op).unwrap();
        jo.finish(&mut po, &dir_op).unwrap();
        assert!(fs::metadata(dir_op.join("movie.mp4")).unwrap().len() > 100);
        assert!(fs::metadata(dir_op.join("alpha.mp4")).unwrap().len() > 100);

        // 2c. GPU 探测（256x256 + 实际编码参数，含 MediaFoundation 硬件回退）不崩溃；
        //     若本机 GPU 可用则 alphaexp、matte（黑白蒙版）与 voukoder+alphaexp 均成功。
        if let Some(gpu_id) = pick_gpu_encoder(&ffmpeg, "h264") {
            let dir_gpu = root.join("alp_gpu");
            fs::create_dir_all(&dir_gpu).unwrap();
            let hd_png = tiny_rgba_png(256, 256);
            let jg = mk_job("mp4", json!({ "alphaexp": true, "hwaccels": true }));
            let mut pg = Some(jg.encoder(&dir_gpu, false, false).unwrap());
            write_pipe(&mut pg, &hd_png, &dir_gpu).unwrap();
            write_pipe(&mut pg, &hd_png, &dir_gpu).unwrap();
            jg.finish(&mut pg, &dir_gpu).unwrap();
            assert!(fs::metadata(dir_gpu.join("movie.mp4")).unwrap().len() > 100, "gpu={gpu_id}");
            assert!(fs::metadata(dir_gpu.join("alpha.mp4")).unwrap().len() > 100, "gpu={gpu_id}");

            let dir_matte_gpu = root.join("matte_gpu");
            fs::create_dir_all(&dir_matte_gpu).unwrap();
            let jmg = mk_job("matte", json!({ "hwaccels": true }));
            let mut pmg = Some(jmg.encoder(&dir_matte_gpu, false, true).unwrap());
            write_pipe(&mut pmg, &hd_png, &dir_matte_gpu).unwrap();
            write_pipe(&mut pmg, &hd_png, &dir_matte_gpu).unwrap();
            jmg.finish(&mut pmg, &dir_matte_gpu).unwrap();
            assert!(fs::metadata(dir_matte_gpu.join("matte.mp4")).unwrap().len() > 100, "gpu={gpu_id}");

            let dir_vk_alp = root.join("vk_alp_gpu");
            fs::create_dir_all(&dir_vk_alp).unwrap();
            let jva = mk_job("mp4", json!({ "alphaexp": true, "hwaccels": true, "renderer": "voukoder", "vkCodec": "h264", "vkPreset": "fast" }));
            let mut pva = Some(jva.encoder(&dir_vk_alp, false, false).unwrap());
            write_pipe(&mut pva, &hd_png, &dir_vk_alp).unwrap();
            write_pipe(&mut pva, &hd_png, &dir_vk_alp).unwrap();
            jva.finish(&mut pva, &dir_vk_alp).unwrap();
            assert!(fs::metadata(dir_vk_alp.join("movie.mp4")).unwrap().len() > 100, "gpu={gpu_id}");
            assert!(fs::metadata(dir_vk_alp.join("alpha.mp4")).unwrap().len() > 100, "gpu={gpu_id}");
        }

        // 2d. Voukoder + alphaexp（软编码路径）同样可用
        let dir_vk_sw = root.join("vk_alp_sw");
        fs::create_dir_all(&dir_vk_sw).unwrap();
        let jvs = mk_job("mp4", json!({ "alphaexp": true, "renderer": "voukoder", "vkCodec": "h264", "vkPreset": "fast" }));
        let mut pvs = Some(jvs.encoder(&dir_vk_sw, false, false).unwrap());
        write_pipe(&mut pvs, &png, &dir_vk_sw).unwrap();
        write_pipe(&mut pvs, &png, &dir_vk_sw).unwrap();
        jvs.finish(&mut pvs, &dir_vk_sw).unwrap();
        assert!(fs::metadata(dir_vk_sw.join("movie.mp4")).unwrap().len() > 100);
        assert!(fs::metadata(dir_vk_sw.join("alpha.mp4")).unwrap().len() > 100);

        // 2e. 黑白蒙版 rawvideo gray 管道单测（无 PNG 编解码开销）
        let dir_raw_m = root.join("matte_raw");
        fs::create_dir_all(&dir_raw_m).unwrap();
        let jrm = mk_job("matte", json!({ "rawMatte": true }));
        let mut prm = Some(jrm.encoder(&dir_raw_m, false, true).unwrap());
        let gray_frame = vec![200u8; 64 * 64];
        write_pipe(&mut prm, &gray_frame, &dir_raw_m).unwrap();
        write_pipe(&mut prm, &gray_frame, &dir_raw_m).unwrap();
        jrm.finish(&mut prm, &dir_raw_m).unwrap();
        assert!(fs::metadata(dir_raw_m.join("matte.mp4")).unwrap().len() > 100);

        // 3. 独立音轨 MP3
        let dir_au = root.join("au");
        fs::create_dir_all(&dir_au).unwrap();
        let jau = mk_job("audio", json!({ "audioFormat": "mp3" }));
        let mut pau = Some(jau.encoder(&dir_au, true, false).unwrap());
        let pcm = vec![0u8; 4800 * 8];
        write_pipe(&mut pau, &pcm, &dir_au).unwrap();
        jau.finish(&mut pau, &dir_au).unwrap();
        assert!(fs::metadata(dir_au.join("movie.mp3")).unwrap().len() > 100);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn mf_quality_is_monotonic_and_clamped() {
        assert_eq!(mf_quality(0), 95);
        assert!(mf_quality(12) > mf_quality(18));
        assert!(mf_quality(18) > mf_quality(24));
        assert_eq!(mf_quality(51), 30);
    }

    #[test]
    fn codec_args_legacy_nvenc_and_libx264_auto_threads() {
        let std_nv = codec_args_compat("h264_nvenc", 18, false, false, "", false);
        assert!(std_nv.contains(&"-tune".to_string()) && std_nv.contains(&"-spatial-aq".to_string()));
        let leg_nv = codec_args_compat("h264_nvenc", 18, false, false, "", true);
        assert!(!leg_nv.contains(&"-tune".to_string()) && !leg_nv.contains(&"-spatial-aq".to_string()));
        assert!(leg_nv.contains(&"p4".to_string()));
        let x264 = codec_args_compat("libx264", 18, false, false, "", false);
        assert!(!x264.contains(&"-threads".to_string()));
        let mask = mask_codec_args(18);
        assert!(!mask.contains(&"-threads".to_string()));
    }

    #[test]
    fn codec_error_includes_matte_encoder_log() {
        let dir = std::env::temp_dir().join(format!("mw-codec-err-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        fs::write(dir.join("encoder.log"), "main err").unwrap();
        fs::write(dir.join("matte-encoder.log"), "matte err").unwrap();
        let msg = codec_error(&dir);
        assert!(msg.contains("main err") && msg.contains("matte err"), "got: {msg}");
        let _ = fs::remove_dir_all(&dir);
    }
}
