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
    ffmpeg: PathBuf,
    edge: PathBuf,
    task: Arc<Task>,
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
    let png = a["format"] == "png";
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
    let mut dir = app.projects.clone();
    if !dir.is_absolute() {
        dir = std::env::current_dir().map_err(err)?.join(dir);
    }
    dir.push("成片");
    let id = nonce();
    let mut plan = json!({"ok":true,"phase":"预检","id":"","done":0,"terminal":true,"ready":missing.is_empty(),"missing":missing,"generated":false,"format":if png{"png"}else{"mp4"},"width":width,"height":height,"start":start,"end":end,"frames":end-start,"fps":fps,"seconds":(end-start)as f64/fps as f64,"audio":!png&&a["audio"]!=false,"srt":!png&&a["srt"]==true,"crf":a["crf"].as_u64().unwrap_or(18),"directory":dir,"path":"","subtitle":"","warnings":[],"message":""});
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
        sub = kexport::export_srt(&copy);
    }
    plan["id"] = json!(id);
    plan["terminal"] = json!(false);
    plan["phase"] = json!("准备画面");
    let task = Arc::new(Task {
        status: Mutex::new(plan.clone()),
        cancel: AtomicBool::new(false),
    });
    let view = Arc::new(App {
        frontend: front,
        projects: app.projects.clone(),
        last: Mutex::new(None),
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
    let payload=serde_json::to_vec(&json!({"doc":doc,"timeline":tl,"summary":kernel_summary(&b),"plan":plan,"biaSize":a["biaSize"],"heartGap":a["heartGap"]})).map_err(|e|e.to_string())?;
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
    let job = Job {
        app: view,
        payload,
        plan: plan.clone(),
        srt: sub,
        dir,
        ffmpeg: ffmpeg.unwrap_or_default(),
        edge: edge.unwrap(),
        task: task.clone(),
    };
    let work = move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| job.execute()))
            .unwrap_or_else(|_| Err("渲染进程异常退出".to_string()));
        let mut v = task.status.lock().unwrap();
        v["terminal"] = json!(true);
        match result {
            Ok((movie, srt, warn)) => {
                v["generated"] = json!(true);
                v["phase"] = json!("完成");
                v["path"] = json!(movie);
                v["subtitle"] = json!(srt);
                v["warnings"] = warn;
            }
            Err(e) => {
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
        for _ in 0..12 {
            if fs::remove_dir_all(&self.0).is_ok() {
                break;
            }
            thread::sleep(Duration::from_millis(100))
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
    fn encoder(&self, dir: &Path, audio: bool) -> Result<Process> {
        let mut cmd = krender::media_command(&self.ffmpeg);
        cmd.args(["-hide_banner", "-loglevel", "error", "-nostdin", "-n"]);
        if audio {
            cmd.arg("-i").arg(dir.join("silent.mp4")).args([
                "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "pipe:0", "-map", "0:v:0", "-map",
                "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
            ]);
        } else {
            cmd.args([
                "-f",
                "image2pipe",
                "-framerate",
                &self.plan["fps"].to_string(),
                "-vcodec",
                "mjpeg",
                "-i",
                "pipe:0",
                "-an",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-preset",
                "veryfast",
                "-threads",
                "4",
                "-crf",
                &self.plan["crf"].to_string(),
            ]);
        }
        let finished = audio || self.plan["audio"] == false;
        if finished {
            cmd.args(["-movflags", "+faststart"]);
        }
        cmd.arg(dir.join(if finished { "movie.mp4" } else { "silent.mp4" }))
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(fs::File::create(dir.join("encoder.log")).map_err(err)?);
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
    fn execute(&self) -> Result<(PathBuf, String, Value)> {
        let id = self.plan["id"].as_str().unwrap();
        let token = nonce();
        let png = self.plan["format"] == "png";
        let audio = self.plan["audio"] == true;
        let frames = self.plan["frames"].as_u64().unwrap();
        let fps = self.plan["fps"].as_u64().unwrap();
        fs::create_dir_all(&self.dir).map_err(err)?;
        let path = self.dir.join(format!(".tmp-{id}"));
        fs::create_dir(&path).map_err(err)?;
        let tmp = Scratch(path);
        let dir = &tmp.0;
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
                ])
                .arg(format!("--user-data-dir={}", dir.join("browser").display()))
                .arg(format!("http://{addr}/movie.html#{token}"))
                .env("TMP", dir)
                .env("TEMP", dir)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(err)?,
        );
        let mut proc = if png {
            None
        } else {
            Some(self.encoder(dir, false)?)
        };
        let (tx, rx) = mpsc::sync_channel::<Packet>(2);
        let mut n = 0;
        let mut pcm = 0u64;
        let mut mixing = false;
        let mut last = Instant::now();
        let mut serial = 0u64;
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
                let (app, key, send) = (app.clone(), secret.clone(), tx.clone());
                thread::spawn(move || {
                    let _ = receive(stream, app, &key, send);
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
                let _ = send_bytes(&mut socket, "application/json", &self.payload);
                continue;
            }
            if seq != serial {
                return Err("出片批次不连续".into());
            }
            last = Instant::now();
            match kind.as_str() {
                "/snapshot" if serial == 0 => {
                    if send_bytes(&mut socket, "application/json", &self.payload).is_ok() {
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
                "/mix" if n == frames && audio && !mixing => {
                    self.finish(&mut proc, dir)?;
                    proc = Some(self.encoder(dir, true)?);
                    mixing = true;
                    self.task.update("混合声音", n);
                }
                "/pcm" if mixing && bytes.len() % 8 == 0 => {
                    pcm += bytes.len() as u64 / 8;
                    write_pipe(&mut proc, &bytes, dir)?;
                }
                "/done" if n == frames && audio == mixing => {
                    if audio && pcm != (frames * 48000 + fps / 2) / fps {
                        return Err(format!("声音长度不一致，实际 {pcm} 个采样"));
                    }
                    if let Ok(Value::Array(list)) = serde_json::from_slice(&bytes) {
                        warnings = Value::Array(list);
                    }
                    self.finish(&mut proc, dir)?;
                    self.task.check()?;
                    let _ = send_bytes(&mut socket, "text/plain", b"ok");
                    break;
                }
                _ if kind.starts_with("/frames/") && !mixing => {
                    let count = kind[8..].parse::<u64>().map_err(|_| "帧批次格式错误")?;
                    if !(1..=16).contains(&count) || n + count > frames {
                        return Err("帧数异常".into());
                    }
                    if png {
                        if !bytes.starts_with(b"\x89PNG") {
                            return Err("不是有效 PNG".into());
                        }
                        fs::write(dir.join("movie.png"), bytes).map_err(err)?;
                    } else {
                        if !bytes.starts_with(&[255, 216]) || !bytes.ends_with(&[255, 217]) {
                            return Err("画面不完整".into());
                        }
                        write_pipe(&mut proc, &bytes, dir)?;
                    }
                    n += count;
                    self.task.update("绘制画面", n);
                }
                _ => return Err(format!("出片数据顺序错误：{kind}")),
            }
            serial += 1;
            let _ = send_bytes(&mut socket, "text/plain", b"ok");
        }
        drop(browser);
        self.task.check()?;
        let name = format!("{}-{}", if png { "单帧" } else { "成片" }, &id[..12]);
        let out = self
            .dir
            .join(format!("{name}.{}", if png { "png" } else { "mp4" }));
        let src = dir.join(if png { "movie.png" } else { "movie.mp4" });
        if fs::metadata(&src).map_err(err)?.len() == 0 {
            return Err("生成了空文件".into());
        }
        let mut subtitle = String::new();
        if self.plan["srt"] == true {
            let s = self.dir.join(format!("{name}.srt"));
            fs::write(dir.join("movie.srt"), &self.srt).map_err(err)?;
            fs::hard_link(dir.join("movie.srt"), &s).map_err(err)?;
            subtitle = s.to_string_lossy().into_owned();
        }
        if let Err(e) = fs::hard_link(src, &out) {
            if !subtitle.is_empty() {
                let _ = fs::remove_file(&subtitle);
            }
            return Err(format!("无法发布成片（请用支持硬链接的本机磁盘）：{e}"));
        }
        Ok((out, subtitle, warnings))
    }
}
fn codec_error(dir: &Path) -> String {
    format!(
        "FFmpeg 编码失败：{}",
        fs::read_to_string(dir.join("encoder.log"))
            .unwrap_or_default()
            .chars()
            .take(550)
            .collect::<String>()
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
fn send_bytes(s: &mut TcpStream, mime: &str, bytes: &[u8]) -> std::io::Result<()> {
    write!(s,"HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'self'; media-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",bytes.len())?;
    s.write_all(bytes)
}
fn receive(
    mut s: TcpStream,
    app: Arc<App>,
    secret: &str,
    send: mpsc::SyncSender<Packet>,
) -> std::io::Result<()> {
    // Windows 接受的连接会继承监听器的非阻塞选项，大图和视频不能半途丢掉剩余字节。
    s.set_nonblocking(false)?;
    s.set_read_timeout(Some(Duration::from_secs(130)))?;
    s.set_write_timeout(Some(Duration::from_secs(30)))?;
    let mut bytes = vec![];
    let mut buf = [0; 8192];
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
    let field = |name: &str| {
        header
            .lines()
            .filter_map(|l| l.split_once(':'))
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.trim())
            .unwrap_or("")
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
                    | "m4a"
                    | "webm"
                    | "mp4"
                    | "mov"
                    | "mkv"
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
        if uri == "/movie.html" || uri.starts_with("/js/") || uri.starts_with("/assets/") {
            let (status, mime, body) = route_get(uri, &app);
            if status == 200 {
                return send_bytes(&mut s, mime, &body);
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
    if len > 64 * 1024 * 1024 {
        return Ok(());
    }
    let mut body = bytes.split_off(split + 4);
    if body.len() > len {
        return Ok(());
    }
    let offset = body.len();
    body.resize(len, 0);
    s.read_exact(&mut body[offset..])?;
    let _ = send.send(Packet {
        serial,
        socket: s,
        kind: uri.into(),
        bytes: body,
    });
    Ok(())
}
