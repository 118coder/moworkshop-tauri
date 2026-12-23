//! 摸工坊本地服务：纯标准库 HTTP。
//! 前端是独立静态站点，通过 JSON API 与内核通信（前后端分离，可直接换成 Tauri 壳）。
use moworkshop_kernel::{
    boardcast as kboardcast, build as kernel_build, catalog as kernel_catalog, export as kexport,
    importer, layout as klayout, media as kmedia, model::*, perf, project as kproject,
    render as krender, rgpj, summary as kernel_summary, syntax,
};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

mod asset_files;
mod audio_ops;
mod characters;
mod dialog;
mod dubbing;
mod emproject_v3;
mod explorer;
mod media_links;
mod movie;
mod relink;
mod smart;
mod video_store;
mod workshop;
mod xlsx;

// 判定偏好只影响本次读取的结果，不进入工程正文和 revision。
fn dice_prefs(args: &Value) -> Result<(&str, f64), String> {
    let mode = args
        .get("diceMode")
        .map_or(Some("COC"), Value::as_str)
        .filter(|m| matches!(*m, "COC" | "DND" | "ruleless"))
        .ok_or("diceMode 只能是 COC、DND 或 ruleless")?;
    let edge = args
        .get("diceThreshold")
        .map_or(Some(0.05), Value::as_f64)
        .filter(|n| (0.0..=0.5).contains(n))
        .ok_or("diceThreshold 须为 0 到 0.5 的小数")?;
    Ok((mode, edge))
}

fn replay_build(doc: &ProjectDoc, args: &Value) -> Result<moworkshop_kernel::Build, String> {
    let (mode, edge) = dice_prefs(args)?;
    let mut build = kernel_build(doc);
    apply_dice(&mut build, mode, edge);
    Ok(build)
}

fn apply_dice(build: &mut moworkshop_kernel::Build, mode: &str, edge: f64) {
    if mode != "COC" || edge != 0.05 {
        for seg in &mut build.timeline.segments {
            if let Some(d) = &mut seg.scene.dice {
                for roll in &mut d.items {
                    roll.judge(mode, edge);
                }
            }
        }
    }
}

mod preview;
mod package;
mod infra;
mod logging;

#[derive(Clone)]
struct RgpjState {
    source_path: String,
    episode: String,
    episodes: Vec<String>,
}

struct App {
    frontend: PathBuf,
    projects: PathBuf,
    last: Mutex<Option<ProjectDoc>>,
    preview: Mutex<Option<preview::Session>>,
    asset_roots: Mutex<Vec<PathBuf>>,
    // CLI 启动稿明确列出的外部文件，绝不把它的父目录加入可读范围。
    source_files: Mutex<std::collections::HashSet<PathBuf>>,
    search_roots: Vec<PathBuf>,
    /// 当前打开的工程所在目录：`@/` 和相对路径都按它算
    current_root: Mutex<Option<PathBuf>>,
    rgpj: Mutex<Option<RgpjState>>,
    started: Instant,
}

/// 启动本地服务（阻塞）。前端目录与工程目录由调用方决定，方便打包后换路径。
pub fn run(port: u16, frontend: PathBuf, projects: PathBuf) {
    run_with_open(port, frontend, projects, None);
}

/// 带初始工程启动。open 为 .rgpj 路径时，启动即载入真实工程。
pub fn run_with_open(port: u16, frontend: PathBuf, projects: PathBuf, open: Option<PathBuf>) {
    let listener = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("端口 {} 绑定失败：{}", port, e);
            std::process::exit(2);
        }
    };
    run_on(listener, frontend, projects, open);
}

/// 桌面端传进已绑定的端口。不要释放再抢占或为探活生成进程。
pub fn run_on(listener: TcpListener, frontend: PathBuf, projects: PathBuf, open: Option<PathBuf>) {
    let port = listener.local_addr().map(|a| a.port()).unwrap_or_default();
    let _ = fs::create_dir_all(&projects);
    let app = Arc::new(App {
        frontend,
        projects,
        last: Mutex::new(None),
        preview: Default::default(),
        asset_roots: Mutex::new(Vec::new()),
        source_files: Default::default(),
        search_roots: vec![],
        current_root: Mutex::new(None),
        rgpj: Mutex::new(None),
        started: Instant::now(),
    });
    logging::log_event(
        &app,
        "INFO",
        "server",
        format!(
            "服务启动 v{} · 端口 {} · 工程目录 {} · 前端 {}",
            APP_VERSION,
            port,
            app.projects.display(),
            app.frontend.display()
        ),
    );
    if let Some(p) = open {
        match import_and_register(&app, &p, None) {
            Ok(state) => println!(
                "已载入回声工坊工程：{} · {}（{} 集）",
                p.display(),
                state.episode,
                state.episodes.len()
            ),
            Err(e) => eprintln!("载入 .rgpj 失败，退回内置示例：{}", e),
        }
    }
    println!("摸工坊服务已启动");
    println!("  界面  http://127.0.0.1:{}", port);
    println!("  前端  {}", app.frontend.display());
    println!("  工程  {}", app.projects.display());
    for stream in listener.incoming() {
        match stream {
            Ok(s) => {
                let a = app.clone();
                std::thread::spawn(move || {
                    let _ = handle(s, a);
                });
            }
            Err(e) => eprintln!("连接失败：{}", e),
        }
    }
}

fn import_and_register(app: &App, path: &Path, episode: Option<&str>) -> Result<RgpjState, String> {
    let bytes = fs::read(path).map_err(|e| format!("读不到工程文件：{}", e))?;
    let text = String::from_utf8(bytes).map_err(|_| {
        "工程文件不是有效的 UTF-8 文本（回声工坊 .rgpj 应为 JSON 文本）".to_string()
    })?;
    let imported = rgpj::import_rgpj(&text, &path.to_string_lossy(), episode)?;
    if episode.is_some_and(|v| v != imported.episode) {
        return Err("剧集不存在，请重新读取剧集".into());
    }
    let mut roots = rgpj::asset_roots(Path::new(&imported.root));
    // 媒体与剧本/角色立绘里引用的绝对路径，把它们的父目录也纳入只读白名单（只针对本次打开的工程）
    let mut push_parent = |raw: &str| {
        let clean_p = clean_user_path(raw);
        let p = Path::new(&clean_p);
        if p.is_absolute() {
            if let Some(parent) = p.parent().filter(|d| d.parent().is_some()) {
                let buf = parent.to_path_buf();
                if !roots.contains(&buf) {
                    roots.push(buf);
                }
            }
        }
    };
    if let Ok(media) = moworkshop_kernel::media::parse_media_def(&imported.doc.media) {
        for m in media {
            if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
                push_parent(fp);
            }
        }
    }
    for link in media_links::collect(&imported.doc) {
        push_parent(&link.value);
    }
    if let Ok(mut guard) = app.asset_roots.lock() {
        for r in roots {
            let c = fs::canonicalize(&r).unwrap_or(r);
            if !guard.iter().any(|x| x == &c) {
                guard.push(c);
            }
        }
    }
    relink::register(app, &imported.doc);
    // 之后换过别的工程，`@/` 仍要指向最近打开的这个
    if let Ok(mut guard) = app.current_root.lock() {
        *guard = Some(
            fs::canonicalize(&imported.root).unwrap_or_else(|_| PathBuf::from(&imported.root)),
        );
    }
    if let Ok(mut guard) = app.last.lock() {
        *guard = Some(imported.doc.clone());
    }
    let state = RgpjState {
        source_path: imported.source_path.clone(),
        episode: imported.episode.clone(),
        episodes: imported.episodes.clone(),
    };
    if let Ok(mut guard) = app.rgpj.lock() {
        *guard = Some(state.clone());
    }
    Ok(state)
}

fn add_asset_root(app: &App, path: &Path) {
    if let Ok(mut guard) = app.asset_roots.lock() {
        let c = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        if !guard.iter().any(|x| x == &c) {
            guard.push(c);
        }
    }
}

/// 把媒体与引用里出现的绝对路径父目录加入本次工程可读白名单。
fn add_doc_asset_roots(app: &App, doc: &ProjectDoc) {
    let mut roots = Vec::new();
    let mut push_parent = |raw: &str| {
        let clean_p = clean_user_path(raw);
        let p = Path::new(&clean_p);
        if p.is_absolute() {
            if let Some(parent) = p.parent().filter(|d| d.parent().is_some()) {
                let buf = parent.to_path_buf();
                if !roots.contains(&buf) {
                    roots.push(buf);
                }
            }
        }
    };
    if let Ok(media) = moworkshop_kernel::media::parse_media_def(&doc.media) {
        for m in media {
            if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
                push_parent(fp);
            }
        }
    }
    for link in media_links::collect(doc) {
        push_parent(&link.value);
    }
    if let Ok(mut guard) = app.asset_roots.lock() {
        for r in roots {
            let c = fs::canonicalize(&r).unwrap_or(r);
            if !guard.iter().any(|x| x == &c) {
                guard.push(c);
            }
        }
    }
}

fn register_active_doc(app: &App, doc: &ProjectDoc, root: &Path) {
    relink::register(app, doc);
    let canon = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    if let Ok(mut guard) = app.current_root.lock() {
        *guard = Some(canon.clone());
    }
    add_asset_root(app, &canon);
    if let Ok(mut guard) = app.last.lock() {
        *guard = Some(doc.clone());
    }
    if let Ok(mut guard) = app.rgpj.lock() {
        *guard = None;
    }
}

fn project_kind_name(bytes: &[u8], filename: &str) -> &'static str {
    if emproject_v3::is_emproject_magic(bytes) {
        return "emprojects";
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        let t = text.trim_start_matches('\u{feff}').trim_start();
        if t.starts_with('{') {
            if let Ok(v) = serde_json::from_str::<Value>(t) {
                let looks_em = v.get("format").and_then(Value::as_str) == Some("emprojects");
                if looks_em {
                    return "emprojects";
                }
                if v.get("logfile").is_some() || v.get("config").is_some() {
                    return "rgpj";
                }
            }
        }
    }
    let lower = filename.to_ascii_lowercase();
    if lower.ends_with(".emprojects") {
        "emprojects"
    } else if lower.ends_with(".rgpj") {
        "rgpj"
    } else {
        "unknown"
    }
}

fn project_file_stem(filename: &str) -> String {
    let cleaned = clean_user_path(filename);
    Path::new(&cleaned)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn pick_bundle_episode(bundle: &ProjectBundle, want: Option<&str>) -> Result<String, String> {
    if let Some(w) = want.map(str::trim).filter(|s| !s.is_empty()) {
        if bundle.docs.contains_key(w) || bundle.episodes.iter().any(|e| e == w) {
            return Ok(w.to_string());
        }
        return Err(format!("剧集不存在：{w}"));
    }
    if !bundle.episode.trim().is_empty() {
        return Ok(bundle.episode.clone());
    }
    Ok(bundle
        .episodes
        .first()
        .cloned()
        .unwrap_or_else(|| "当前剧本".to_string()))
}

fn bundle_episode_list(bundle: &ProjectBundle, chosen: &str) -> (String, Vec<String>) {
    let ep = if chosen.trim().is_empty() {
        if !bundle.episode.trim().is_empty() {
            bundle.episode.clone()
        } else if let Some(first) = bundle.episodes.first() {
            first.clone()
        } else {
            "当前剧本".to_string()
        }
    } else {
        chosen.to_string()
    };
    let mut eps = if bundle.episodes.is_empty() {
        vec![ep.clone()]
    } else {
        bundle.episodes.clone()
    };
    if !eps.iter().any(|x| x == &ep) {
        eps.push(ep.clone());
    }
    (ep, eps)
}

/// 判断一份 `.emprojects` 是否是「从回声工坊工程导入」且尚未被用户在摸工坊里改写的副本。
/// 只刷新这类副本，绝不覆盖用户在摸工坊里真实编辑过的本地工程。
fn imported_echo_copy(bytes: &[u8]) -> bool {
    let Ok((text, _)) = emproject_v3::decode_container(bytes) else { return false; };
    let Ok(value) = serde_json::from_str::<Value>(&text) else { return false; };
    let meta = value.get("project").unwrap_or(&value).get("meta");
    let author = meta.and_then(|m| m.get("author")).and_then(Value::as_str).unwrap_or("");
    let describe = meta.and_then(|m| m.get("describe")).and_then(Value::as_str).unwrap_or("");
    author == "回声工坊工程" && describe.starts_with("从回声工坊工程导入")
}

/// 重新打开同名回声工程时刷新未改动的导入副本，避免旧副本（旧 scale/pos）遮蔽新读取的工程。
fn refresh_imported_local_copy(app: &App, hint: &str, bytes: &[u8]) -> bool {
    if !imported_echo_copy(bytes) { return false; }
    let cand = safe_name(hint);
    if cand.is_empty() || cand == "未命名工程" { return false; }
    let path = emproject_path(&app.projects, &cand);
    if !path.is_file() { return false; }
    let Ok(existing) = fs::read(&path) else { return false; };
    if existing == bytes || !imported_echo_copy(&existing) { return false; }
    write_emproject_atomic(&app.projects, &cand, bytes).is_ok()
}

fn write_local_project_bytes(
    app: &App,
    hint: &str,
    title: &str,
    bytes: &[u8],
) -> Result<String, String> {
    let stem = safe_name(hint);
    let raw = if hint.trim().is_empty() || stem == "未命名工程" {
        let t = safe_name(title);
        if t == "未命名工程" {
            "拖入工程".to_string()
        } else {
            t
        }
    } else {
        stem
    };
    for n in 0..100u32 {
        let cand = if n == 0 {
            raw.clone()
        } else {
            format!("{}-{}", raw, n + 1)
        };
        let path = emproject_path(&app.projects, &cand);
        if !path.exists() {
            write_emproject_atomic(&app.projects, &cand, bytes)?;
            return Ok(cand);
        }
        if let Ok(existing) = fs::read(&path) {
            if existing == bytes {
                return Ok(cand);
            }
            // 同名未改动的回声导入副本：用最新读取结果原地刷新，不再生成 -2 旧副本
            if n == 0 && refresh_imported_local_copy(app, &raw, bytes) {
                return Ok(cand);
            }
        }
    }
    Err("无法为工程创建本地副本：同名工程过多".into())
}

/// 把外部 `.emprojects` 复制到本机 projects 目录；有原目录时用 v3 多级自愈找回素材并保留便携清单。
fn save_bundle_copy(
    app: &App,
    hint: &str,
    title: &str,
    bytes: &[u8],
    base_dir: Option<&Path>,
) -> Result<(String, emproject_v3::PortabilityReport), String> {
    let mut out = bytes.to_vec();
    let (text, meta) = emproject_v3::decode_container(bytes)?;
    let mut bundle = parse_project_bundle(&text)?;
    let report = if let Some(base) = base_dir.filter(|p| !p.as_os_str().is_empty()) {
        add_asset_root(app, base);
        let prev_manifest = bundle.manifest.clone();
        let res = emproject_v3::auto_resolve_bundle(&mut bundle, &prev_manifest, Some(base), true);
        emproject_v3::register_resolved(app, &res);
        for d in bundle.docs.values() {
            add_doc_asset_roots(app, d);
        }
        add_doc_asset_roots(app, &bundle.doc);
        if !bundle.docs.is_empty() {
            let cur_ep = bundle.episode.clone();
            if let Some(d) = bundle.docs.get(&cur_ep) {
                bundle.doc = d.clone();
            }
            out = emproject_bundle_bytes_with_manifest(
                &bundle.doc,
                &bundle.episode,
                &bundle.episodes,
                &bundle.docs,
                Some(base),
                Some(&prev_manifest),
            )?;
        } else {
            out = emproject_bytes_with_manifest(&bundle.doc, Some(base), Some(&prev_manifest))?;
        }
        res.report.with_container(&meta)
    } else {
        let prev_manifest = bundle.manifest.clone();
        let res = emproject_v3::auto_resolve_bundle(&mut bundle, &prev_manifest, None, false);
        res.report.with_container(&meta)
    };
    let local_name = write_local_project_bytes(app, hint, title, &out)?;
    Ok((local_name, report))
}

fn build_bundle_response(
    name: &str,
    source_path: &Path,
    bundle: &ProjectBundle,
    kind: &str,
    portability: Option<&emproject_v3::PortabilityReport>,
) -> Value {
    let b = kernel_build(&bundle.doc);
    let mut obj = json!({
        "ok": true,
        "kind": kind,
        "doc": bundle.doc,
        "summary": kernel_summary(&b),
        "diagnostics": b.diagnostics,
        "name": name,
        "mediaSource": source_path.to_string_lossy(),
        "episode": bundle.episode,
        "episodes": bundle.episodes,
        "bundle": true,
        "sourcePath": source_path.to_string_lossy(),
    });
    if let Some(p) = portability {
        obj["version"] = json!(p.version);
        obj["portability"] = p.to_value();
    }
    obj
}

fn open_local_bundle_response(
    app: &App,
    local_name: &str,
    episode: Option<&str>,
    kind: &str,
    override_report: Option<emproject_v3::PortabilityReport>,
) -> Result<Value, String> {
    let (mut bundle, meta) = load_project_bundle_with_meta(&app.projects, local_name, episode)?;
    let (ep_out, eps_out) = bundle_episode_list(&bundle, &bundle.episode);
    bundle.episode = ep_out;
    bundle.episodes = eps_out;
    let (root, source) = project_source_path(&app.projects, local_name);
    let report = if let Some(r) = override_report {
        r
    } else {
        let manifest_copy = bundle.manifest.clone();
        let res = emproject_v3::auto_resolve_bundle(
            &mut bundle,
            &manifest_copy,
            Some(root.as_path()),
            true,
        );
        emproject_v3::register_resolved(app, &res);
        res.report.with_container(&meta)
    };
    for d in bundle.docs.values() {
        add_doc_asset_roots(app, d);
        relink::register(app, d);
    }
    add_doc_asset_roots(app, &bundle.doc);
    register_active_doc(app, &bundle.doc, &root);
    Ok(build_bundle_response(
        local_name,
        &source,
        &bundle,
        kind,
        Some(&report),
    ))
}

fn open_emproject_path(
    app: &App,
    path: &Path,
    episode: Option<&str>,
) -> Result<Value, String> {
    let bytes = fs::read(path).map_err(|e| format!("读不到工程文件：{e}"))?;
    let (text, _meta) = emproject_v3::decode_container(&bytes)?;
    let bundle = parse_project_bundle(&text)?;
    let _ = pick_bundle_episode(&bundle, episode)?;
    let stem = project_file_stem(&path.to_string_lossy());
    let title = bundle.doc.meta.name.clone();
    let proj_dir = canonical(&app.projects).unwrap_or_else(|| app.projects.clone());
    let direct = path.parent().and_then(canonical).as_deref() == Some(proj_dir.as_path())
        && canonical(&emproject_path(&app.projects, &stem)).as_deref() == canonical(path).as_deref();
    if direct {
        let local_name = safe_name(&stem);
        open_local_bundle_response(app, &local_name, episode, "emprojects", None)
    } else {
        let base_dir = path.parent().filter(|p| !p.as_os_str().is_empty());
        let (local_name, report) = save_bundle_copy(app, &stem, &title, &bytes, base_dir)?;
        open_local_bundle_response(app, &local_name, episode, "emprojects", Some(report))
    }
}

fn inspect_project_path(path: &Path, episode: Option<&str>) -> Result<Value, String> {
    let bytes = fs::read(path).map_err(|e| format!("读不到工程文件：{e}"))?;
    let kind = project_kind_name(&bytes, &path.to_string_lossy());
    match kind {
        "emprojects" => {
            let (text, meta) = emproject_v3::decode_container(&bytes)?;
            let mut bundle = parse_project_bundle(&text)?;
            let picked = pick_bundle_episode(&bundle, episode)?;
            let (ep, eps) = bundle_episode_list(&bundle, &picked);
            let manifest_copy = bundle.manifest.clone();
            let res = emproject_v3::auto_resolve_bundle(
                &mut bundle,
                &manifest_copy,
                path.parent().filter(|p| !p.as_os_str().is_empty()),
                false,
            );
            let report = res.report.with_container(&meta);
            Ok(json!({
                "ok": true, "kind": "emprojects", "title": bundle.doc.meta.name,
                "episodes": eps, "episode": ep,
                "version": report.version,
                "portability": report.to_value(),
                "sourcePath": path.to_string_lossy(),
            }))
        }
        "rgpj" => {
            let text = String::from_utf8(bytes)
                .map_err(|_| "工程文件不是有效的 UTF-8 文本（.rgpj 应为 JSON 文本）".to_string())?;
            let r = rgpj::import_rgpj(&text, &path.to_string_lossy(), episode)?;
            Ok(json!({
                "ok": true, "kind": "rgpj", "title": r.doc.meta.name,
                "episodes": r.episodes, "episode": r.episode, "sourcePath": r.source_path,
            }))
        }
        _ => Err("无法识别工程文件：只支持摸工坊 .emprojects 与回声工坊 .rgpj".into()),
    }
}

fn open_project_path(app: &App, path: &Path, episode: Option<&str>) -> Result<Value, String> {
    let bytes = fs::read(path).map_err(|e| format!("读不到工程文件：{e}"))?;
    let kind = project_kind_name(&bytes, &path.to_string_lossy());
    match kind {
        "emprojects" => open_emproject_path(app, path, episode),
        "rgpj" => {
            let state = import_and_register(app, path, episode)?;
            let doc = app
                .last
                .lock()
                .ok()
                .and_then(|g| g.clone())
                .unwrap_or_default();
            // 直接按路径打开 .rgpj 时同步刷新同名未改动的导入副本，避免项目列表里的旧副本遮住新 scale/pos
            if let Ok(text) = String::from_utf8(bytes.clone()) {
                let mut docs = std::collections::BTreeMap::new();
                for ep in &state.episodes {
                    if let Ok(r) = rgpj::import_rgpj(&text, &path.to_string_lossy(), Some(ep)) {
                        docs.insert(ep.clone(), r.doc);
                    }
                }
                if let Ok(local_bytes) = emproject_bundle_bytes(&doc, &state.episode, &state.episodes, &docs) {
                    let _ = refresh_imported_local_copy(app, &project_file_stem(&path.to_string_lossy()), &local_bytes);
                }
            }
            let b = kernel_build(&doc);
            Ok(json!({
                "ok": true, "kind": "rgpj", "doc": doc, "summary": kernel_summary(&b),
                "diagnostics": b.diagnostics, "episodes": state.episodes,
                "episode": state.episode, "sourcePath": state.source_path,
                "title": doc.meta.name,
            }))
        }
        _ => Err("无法识别工程文件：只支持摸工坊 .emprojects 与回声工坊 .rgpj".into()),
    }
}

/// 只读读取工程某一集（批量导出用），不切换 app.rgpj / app.last / app.current_root。
fn read_project_path(app: &App, path: &Path, episode: Option<&str>) -> Result<Value, String> {
    let bytes = fs::read(path).map_err(|e| format!("读不到工程文件：{e}"))?;
    let kind = project_kind_name(&bytes, &path.to_string_lossy());
    match kind {
        "emprojects" => {
            let (text, _meta) = emproject_v3::decode_container(&bytes)?;
            let mut bundle = parse_project_bundle(&text)?;
            let picked = pick_bundle_episode(&bundle, episode)?;
            if let Some(d) = bundle.docs.get(&picked).cloned() {
                bundle.doc = d;
            }
            let (ep, eps) = bundle_episode_list(&bundle, &picked);
            add_doc_asset_roots(app, &bundle.doc);
            relink::register(app, &bundle.doc);
            let b = kernel_build(&bundle.doc);
            Ok(json!({
                "ok": true, "kind": "emprojects", "doc": bundle.doc, "summary": kernel_summary(&b),
                "diagnostics": b.diagnostics, "episodes": eps,
                "episode": ep, "sourcePath": path.to_string_lossy(),
                "title": bundle.doc.meta.name,
            }))
        }
        "rgpj" => {
            let text = String::from_utf8(bytes)
                .map_err(|_| "工程文件不是有效的 UTF-8 文本（.rgpj 应为 JSON 文本）".to_string())?;
            let imported = rgpj::import_rgpj(&text, &path.to_string_lossy(), episode)?;
            if episode.is_some_and(|v| v != imported.episode) {
                return Err("剧集不存在，请重新读取剧集".into());
            }
            if let Some(root) = canonical(Path::new(&imported.root)) {
                if let Ok(mut roots) = app.asset_roots.lock() {
                    if !roots.contains(&root) {
                        roots.push(root);
                    }
                }
            }
            add_doc_asset_roots(app, &imported.doc);
            relink::register(app, &imported.doc);
            let b = kernel_build(&imported.doc);
            Ok(json!({
                "ok": true, "kind": "rgpj", "doc": imported.doc, "summary": kernel_summary(&b),
                "diagnostics": b.diagnostics, "episodes": imported.episodes,
                "episode": imported.episode, "sourcePath": imported.source_path,
                "title": imported.doc.meta.name,
            }))
        }
        _ => Err("无法识别工程文件：只支持摸工坊 .emprojects 与回声工坊 .rgpj".into()),
    }
}

/// 拖拽打开：直接把浏览器/WebView 读到的文件字节交给本机服务识别并载入。
fn open_project_bytes(
    app: &App,
    filename: &str,
    bytes: &[u8],
    episode: Option<&str>,
    inspect_only: bool,
) -> Result<Value, String> {
    let kind = project_kind_name(bytes, filename);
    if kind == "unknown" {
        return Err("无法识别工程文件：只支持摸工坊 .emprojects 与回声工坊 .rgpj".into());
    }
    let stem = project_file_stem(filename);
    if inspect_only {
        return match kind {
            "emprojects" => {
                let (text, meta) = emproject_v3::decode_container(bytes)?;
                let mut bundle = parse_project_bundle(&text)?;
                let picked = pick_bundle_episode(&bundle, episode)?;
                let (ep, eps) = bundle_episode_list(&bundle, &picked);
                let manifest_copy = bundle.manifest.clone();
                let res = emproject_v3::auto_resolve_bundle(&mut bundle, &manifest_copy, None, false);
                let report = res.report.with_container(&meta);
                Ok(json!({
                    "ok": true, "kind": "emprojects", "title": bundle.doc.meta.name,
                    "episodes": eps, "episode": ep, "filename": filename,
                    "version": report.version,
                    "portability": report.to_value(),
                }))
            }
            _ => {
                let text = String::from_utf8(bytes.to_vec())
                    .map_err(|_| "工程文件不是有效的 UTF-8 文本（.rgpj 应为 JSON 文本）".to_string())?;
                let r = rgpj::import_rgpj(&text, filename, episode)?;
                Ok(json!({
                    "ok": true, "kind": "rgpj", "title": r.doc.meta.name,
                    "episodes": r.episodes, "episode": r.episode, "filename": filename,
                }))
            }
        };
    }
    if kind == "emprojects" {
        let (text, _meta) = emproject_v3::decode_container(bytes)?;
        let bundle = parse_project_bundle(&text)?;
        let _ = pick_bundle_episode(&bundle, episode)?;
        let title = bundle.doc.meta.name.clone();
        let local_name = write_local_project_bytes(app, &stem, &title, bytes)?;
        return open_local_bundle_response(app, &local_name, episode, "emprojects", None);
    }
    let text = String::from_utf8(bytes.to_vec())
        .map_err(|_| "工程文件不是有效的 UTF-8 文本（.rgpj 应为 JSON 文本）".to_string())?;
    let imported = rgpj::import_rgpj(&text, filename, None)?;
    let episodes = imported.episodes.clone();
    let current_ep = if let Some(w) = episode.map(str::trim).filter(|s| !s.is_empty()) {
        if episodes.iter().any(|e| e == w) {
            w.to_string()
        } else {
            return Err(format!("剧集不存在：{w}"));
        }
    } else if !imported.episode.is_empty() {
        imported.episode.clone()
    } else {
        episodes.first().cloned().unwrap_or_else(|| "剧本".to_string())
    };
    let mut docs = std::collections::BTreeMap::new();
    for name in &episodes {
        let doc = rgpj::import_rgpj(&text, filename, Some(name))
            .map(|r| r.doc)
            .unwrap_or_else(|_| imported.doc.clone());
        docs.insert(name.clone(), doc);
    }
    let doc = docs.get(&current_ep).cloned().unwrap_or_else(|| imported.doc.clone());
    let out_eps: Vec<String> = if episodes.is_empty() {
        vec![current_ep.clone()]
    } else {
        episodes
    };
    let out_docs = if docs.is_empty() {
        std::collections::BTreeMap::from([(current_ep.clone(), doc.clone())])
    } else {
        docs
    };
    let bytes = emproject_bundle_bytes(&doc, &current_ep, &out_eps, &out_docs)?;
    let local_name = write_local_project_bytes(app, &stem, &doc.meta.name, &bytes)?;
    open_local_bundle_response(app, &local_name, Some(&current_ep), "rgpj", None)
}

fn handle(mut stream: TcpStream, app: Arc<App>) -> std::io::Result<()> {
    let mut buf = vec![0u8; 16384];
    let mut data = Vec::new();
    let n = stream.read(&mut buf)?;
    data.extend_from_slice(&buf[..n]);
    let header_end = loop {
        if let Some(end) = find(&data, b"\r\n\r\n") {
            break end;
        }
        if data.len() > 32768 {
            return Ok(());
        }
        let n = stream.read(&mut buf)?;
        if n == 0 {
            return Ok(());
        }
        data.extend_from_slice(&buf[..n]);
    };
    let head = String::from_utf8_lossy(&data[..header_end]).to_string();
    let mut lines = head.lines();
    let req = lines.next().unwrap_or("");
    let mut it = req.split_whitespace();
    let method = it.next().unwrap_or("GET").to_string();
    let raw_path = it.next().unwrap_or("/").to_string();
    let mut content_len = 0usize;
    let mut range: Option<String> = None;
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse().unwrap_or(0);
            }
            // 视频播放器会带 Range 头分段取数据（拖进度条也靠它）
            if k.eq_ignore_ascii_case("range") {
                range = Some(v.trim().to_string());
            }
        }
    }
    if method == "POST"
        && (raw_path.starts_with("/api/perf/upload-video?")
            || raw_path.starts_with("/api/perf/upload-texture?")
            || raw_path.starts_with("/api/media/upload?"))
    {
        return video_store::upload(
            &app,
            &mut stream,
            &head,
            &raw_path,
            content_len,
            &data[header_end + 4..],
        );
    }
    const MAX_HTTP_BODY: usize = 128 * 1024 * 1024;
    let Some(expected_len) = header_end
        .checked_add(4)
        .and_then(|n| content_len.min(MAX_HTTP_BODY).checked_add(n))
    else {
        return reply_json(
            &mut stream,
            400,
            json!({"ok":false,"error":{"code":"E_BODY","message":"invalid Content-Length"}}),
        );
    };
    if content_len > MAX_HTTP_BODY {
        return reply_json(
            &mut stream,
            413,
            json!({"ok":false,"error":{"code":"E_BODY_LIMIT","message":"request body too large"}}),
        );
    }
    while data.len() < expected_len {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(k) => data.extend_from_slice(&buf[..k]),
            Err(_) => break,
        }
    }

    // 素材一律流式发送：带 Range 头就只发那一段（视频拖进度条靠它），否则发整个文件。
    // 都直接从磁盘边读边发，长视频不会把内存撑爆。
    if (method == "GET" || method == "HEAD") && raw_path.starts_with("/api/asset") {
        return serve_asset_stream(
            &mut stream,
            &app,
            &raw_path,
            range.as_deref(),
            method == "HEAD",
        );
    }

    let raw_body = if data.len() > header_end + 4 {
        data[header_end + 4..(header_end + 4 + content_len).min(data.len())].to_vec()
    } else {
        vec![]
    };

    let app_port = stream.local_addr()?.port();
    let check_origin = || {
        let origin = head
            .lines()
            .filter_map(|line| line.split_once(':'))
            .find(|(key, _)| key.eq_ignore_ascii_case("Origin"))
            .map(|(_, v)| v.trim());
        let port = app_port;
        !origin.is_some_and(|o| {
            o != format!("http://127.0.0.1:{port}")
                && o != format!("http://localhost:{port}")
                && !matches!(
                    o,
                    "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost"
                )
        })
    };
    let (status, mime, body) = if method == "OPTIONS" {
        (204, "text/plain", Vec::new())
    } else if method == "GET" || method == "HEAD" {
        if matches!(
            raw_path.split('?').next(),
            Some("/api/media/scan" | "/api/media/check")
        ) && !check_origin()
        {
            return reply_json(
                &mut stream,
                403,
                json!({"ok":false,"error":{"code":"E_ORIGIN","message":"请从本机工作台发起操作"}}),
            );
        }
        route_get_logged(&raw_path, &app)
    } else if method == "POST" {
        let v: Value = match serde_json::from_slice(&raw_body) {
            Ok(v) => v,
            Err(e) => {
                return reply_json(
                    &mut stream,
                    400,
                    json!({ "ok": false, "error": { "code": "E_JSON", "message": format!("请求不是合法 JSON：{}", e) } }),
                )
            }
        };
        if (matches!(
            raw_path.split('?').next(),
            Some("/api/movie" | "/api/media/relink" | "/api/dialog/pick" | "/api/audio/convert" | "/api/ai/models" | "/api/ai/chat" | "/api/perf/rename-video" | "/api/perf/delete-video" | "/api/perf/video-key" | "/api/media/file-rename" | "/api/media/file-delete" | "/api/fs/list" | "/api/fs/preview")
        ) || (matches!(
            v["params"]["name"].as_str(),
            Some(
                "moworkshop_render"
                    | "moworkshop_relink_media"
                    | "moworkshop_smart_project"
                    | "moworkshop_project_library"
            )
        ) && raw_path.starts_with("/api/mcp")))
            && !check_origin()
        {
            return reply_json(
                &mut stream,
                403,
                json!({"ok":false,"error":{"code":"E_ORIGIN","message":"请从本机工作台发起操作"}}),
            );
        }
        route_post(&raw_path, v, &app)
    } else {
        (405, "text/plain", b"method not allowed".to_vec())
    };

    let reason = match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        404 => "Not Found",
        500 => "Internal Server Error",
        _ => "OK",
    };
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Methods: GET,POST,OPTIONS\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, reason, mime, body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(&body)?;
    stream.flush()
}

/// 解析 `Range: bytes=a-b` / `bytes=a-` / `bytes=-n`，返回文件内的 [起, 止]（含两端）。
/// 超出文件长度返回 None（应回 416）。
fn parse_range(spec: &str, len: u64) -> Option<(u64, u64)> {
    let spec = spec.strip_prefix("bytes=")?.trim();
    let (a, b) = spec.split_once('-')?;
    if a.is_empty() {
        // 最后 n 个字节
        let n: u64 = b.trim().parse().ok()?;
        if n == 0 {
            return None;
        }
        let start = len.saturating_sub(n);
        return if len == 0 {
            None
        } else {
            Some((start, len - 1))
        };
    }
    let start: u64 = a.trim().parse().ok()?;
    if start >= len {
        return None;
    }
    let end = match b.trim().parse::<u64>() {
        Ok(e) => e.min(len - 1),
        Err(_) => len - 1,
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn range_reply_head(
    status: u16,
    reason: &str,
    mime: &str,
    len: u64,
    content_range: String,
) -> String {
    format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nContent-Range: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type,Range\r\nAccess-Control-Expose-Headers: Content-Range,Accept-Ranges,Content-Length\r\nAccess-Control-Allow-Methods: GET,POST,OPTIONS\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, reason, mime, len, content_range
    )
}

/// 按扩展名给 MIME。音频和视频必须是正确的类型，浏览器的 <audio> / <video> 才肯播。
fn file_mime(path: &Path) -> String {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "woff2" => "font/woff2",
        "ico" => "image/x-icon",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "m4a" | "m4b" => "audio/mp4",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        "opus" => "audio/ogg",
        "wma" => "audio/x-ms-wma",
        "aiff" | "aif" => "audio/aiff",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "ogv" => "video/ogg",
        "avi" => "video/x-msvideo",
        _ => "application/octet-stream",
    }
    .to_string()
}

/// 素材请求：带 Range 就只发那一段（视频拖进度条用，206），不带就整个文件发完（200）。
/// 两种都直接从磁盘边读边发，不把整个文件读进内存——长视频才不会把内存撑爆。
fn serve_asset_stream(
    stream: &mut TcpStream,
    app: &App,
    raw_path: &str,
    range: Option<&str>,
    head_only: bool,
) -> std::io::Result<()> {
    let query = raw_path.split_once('?').map(|(_, q)| q).unwrap_or("");
    let raw = query
        .split('&')
        .find_map(|kv| kv.strip_prefix("path="))
        .map(url_decode)
        .unwrap_or_default();
    let target = match asset_target(app, &raw) {
        Ok(t) => t,
        Err((status, code, msg)) => {
            let body = serde_json::to_vec(
                &json!({ "ok": false, "error": { "code": code, "message": msg } }),
            )
            .unwrap_or_default();
            let _ = stream.write_all(format!(
                "HTTP/1.1 {} Error\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                status, body.len()
            ).as_bytes());
            let _ = stream.write_all(&body);
            return stream.flush();
        }
    };
    let mut file = match fs::File::open(&target) {
        Ok(f) => f,
        Err(_) => {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 13\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n404 Not Found");
            return stream.flush();
        }
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mime = file_mime(&target);
    let (status, reason, content_range, start, count) = match range {
        Some(spec) => match parse_range(spec, len) {
            Some((s, e)) => (
                206u16,
                "Partial Content",
                Some(format!("bytes {}-{}/{}", s, e, len)),
                s,
                e - s + 1,
            ),
            None => {
                let _ = stream.write_all(
                    range_reply_head(
                        416,
                        "Range Not Satisfiable",
                        &mime,
                        0,
                        format!("bytes */{}", len),
                    )
                    .as_bytes(),
                );
                return stream.flush();
            }
        },
        None => (200u16, "OK", None, 0u64, len),
    };
    let content_range = content_range.unwrap_or_default();
    let head = if status == 206 {
        range_reply_head(status, reason, &mime, count, content_range)
    } else {
        format!(
            "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Range,Accept-Ranges,Content-Length\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
            status, reason, mime, count
        )
    };
    stream.write_all(head.as_bytes())?;
    if head_only {
        return stream.flush();
    }
    use std::io::{Seek, SeekFrom};
    if file.seek(SeekFrom::Start(start)).is_err() {
        return stream.flush();
    }
    let mut limited = (&mut file).take(count);
    let mut chunk = vec![0u8; 262144];
    let mut left = count;
    while left > 0 {
        let want = chunk.len().min(left as usize);
        match limited.read(&mut chunk[..want]) {
            Ok(0) | Err(_) => break,
            Ok(k) => {
                stream.write_all(&chunk[..k])?;
                left -= k as u64;
            }
        }
    }
    stream.flush()
}

fn reply_json(stream: &mut TcpStream, status: u16, v: Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(&v).unwrap_or_default();
    let head = format!(
        "HTTP/1.1 {} OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(&body)?;
    stream.flush()
}

fn find(h: &[u8], n: &[u8]) -> Option<usize> {
    h.windows(n.len()).position(|w| w == n)
}

fn json_ok(v: Value) -> (u16, &'static str, Vec<u8>) {
    (
        200,
        "application/json; charset=utf-8",
        serde_json::to_vec(&v).unwrap_or_default(),
    )
}
fn json_err(status: u16, code: &str, msg: impl Into<String>) -> (u16, &'static str, Vec<u8>) {
    let v = json!({ "ok": false, "error": { "code": code, "message": msg.into() } });
    (
        status,
        "application/json; charset=utf-8",
        serde_json::to_vec(&v).unwrap_or_default(),
    )
}

fn api_error_detail(body: &[u8]) -> String {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| {
            let err = &v["error"];
            let code = err["code"].as_str().unwrap_or("");
            let msg = err["message"]
                .as_str()
                .or_else(|| v["message"].as_str())
                .unwrap_or("");
            if code.is_empty() && msg.is_empty() {
                None
            } else {
                Some(format!(" · {code}: {msg}"))
            }
        })
        .unwrap_or_default()
        .chars()
        .take(600)
        .collect()
}

fn route_get(raw_path: &str, app: &App) -> (u16, &'static str, Vec<u8>) {
    infra::http::get::route_get(raw_path, app)
}

fn route_get_logged(raw_path: &str, app: &App) -> (u16, &'static str, Vec<u8>) {
    let t0 = Instant::now();
    let res = route_get(raw_path, app);
    let path = raw_path.split('?').next().unwrap_or(raw_path);
    if path.starts_with("/api/") && !path.starts_with("/api/asset") && res.0 >= 400 {
        logging::log_event(
            app,
            if res.0 >= 500 { "ERROR" } else { "WARN" },
            "api",
            format!(
                "GET {} -> HTTP {}（{}ms）{}",
                path,
                res.0,
                t0.elapsed().as_millis(),
                api_error_detail(&res.2)
            ),
        );
    }
    res
}

fn route_post(raw_path: &str, req: Value, app: &App) -> (u16, &'static str, Vec<u8>) {
    let t0 = Instant::now();
    let path = raw_path.split('?').next().unwrap_or(raw_path);
    let res = if infra::http::routes_core::owns(path) {
        infra::http::routes_core::handle(path, &req, app, t0)
    } else if infra::http::routes_workshop::owns(path) {
        infra::http::routes_workshop::handle(path, &req, app)
    } else if infra::http::routes_perf::owns(path) {
        infra::http::routes_perf::handle(path, &req, app)
    } else if infra::http::routes_ai::owns(path) {
        infra::http::routes_ai::handle(path, &req, app)
    } else if infra::http::routes_logs::owns(path) {
        infra::http::routes_logs::handle(path, &req, app)
    } else {
        json_err(404, "E_API_404", "未知接口")
    };
    let ms = t0.elapsed().as_millis();
    if res.0 >= 400 {
        logging::log_event(
            app,
            if res.0 >= 500 { "ERROR" } else { "WARN" },
            "api",
            format!(
                "POST {} -> HTTP {}（{}ms）{}",
                path,
                res.0,
                ms,
                api_error_detail(&res.2)
            ),
        );
    } else if ms >= 5000 && !path.starts_with("/api/logs") {
        logging::log_event(
            app,
            "WARN",
            "api",
            format!("POST {} 耗时 {}ms", path, ms),
        );
    }
    res
}

/// 官方 MediaObj.cmap 里的内置色名，不是磁盘文件，检查时视为可用。
const BUILTIN_MEDIA: &[&str] = &["black", "white", "greenscreen", "notetext", "empty"];

/// 本地时间戳 `YYYYMMDD-HHMMSS`（UTC+8，与原版 `readable_timestamp` 同形）。
fn local_stamp() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
        + 8 * 3600;
    let days = secs.div_euclid(86400);
    let tod = secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        y,
        m,
        d,
        tod / 3600,
        (tod % 3600) / 60,
        tod % 60
    )
}

/// Howard Hinnant 的 days→civil 算法（不引第三方日期库）
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn media_roots(app: &App) -> Vec<PathBuf> {
    app.asset_roots
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default()
}

/// 清理用户输入或剪贴板复制的本机路径（去除空白、零宽/方向控制符及外层单双引号/中文弯引号）。
pub(crate) fn clean_user_path(raw: &str) -> String {
    fn trim_hidden(s: &str) -> &str {
        s.trim().trim_matches(|c: char| {
            c.is_whitespace()
                || matches!(
                    c,
                    '\u{feff}'
                        | '\u{200b}'
                        | '\u{200c}'
                        | '\u{200d}'
                        | '\u{200e}'
                        | '\u{200f}'
                        | '\u{202a}'..='\u{202e}'
                )
        })
    }
    let mut cur = trim_hidden(raw);
    loop {
        let next = cur
            .strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .or_else(|| cur.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
            .or_else(|| cur.strip_prefix('“').and_then(|s| s.strip_suffix('”')))
            .or_else(|| cur.strip_prefix('‘').and_then(|s| s.strip_suffix('’')));
        match next {
            Some(inner) => cur = trim_hidden(inner),
            None => break,
        }
    }
    cur.trim_matches(|c| matches!(c, '"' | '“' | '”'))
        .trim()
        .to_string()
}

/// 解析用户传入的工程文件路径（`.rgpj` 或 `.emprojects`）；指向文件夹时自动定位其中唯一的工程文件。
fn resolve_rgpj_path(raw: &str) -> Result<Option<PathBuf>, String> {
    let cleaned = clean_user_path(raw);
    if cleaned.is_empty() {
        return Ok(None);
    }
    let path = PathBuf::from(&cleaned);
    if path.is_dir() {
        let mut found = Vec::new();
        if let Ok(rd) = fs::read_dir(&path) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.is_file()
                    && p.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                        e.eq_ignore_ascii_case("rgpj") || e.eq_ignore_ascii_case("emprojects")
                    })
                {
                    found.push(p);
                }
            }
        }
        found.sort();
        return match found.len() {
            1 => Ok(found.into_iter().next()),
            0 => Err(format!(
                "文件夹里未找到 .rgpj 或 .emprojects 工程文件：{}",
                path.display()
            )),
            n => Err(format!(
                "该文件夹里有 {n} 个工程文件（.rgpj / .emprojects），请选择具体的工程文件"
            )),
        };
    }
    Ok(Some(path))
}

/// 回声工坊随软件自带的内置 `./assets/...` 资源白名单（含大字体默认值与音频节拍）。
pub(crate) fn is_known_builtin_asset_path(raw: &str) -> bool {
    let norm = clean_user_path(raw).replace('\\', "/").to_ascii_lowercase();
    let rel = norm.strip_prefix("./").unwrap_or(&norm);
    matches!(
        rel,
        "assets/icon.png"
            | "assets/heart.png"
            | "assets/heart_shape.png"
            | "assets/cover.jpg"
            | "assets/se_dice.wav"
            | "assets/se_duck.ogg"
            | "assets/se_duck.wav"
            | "assets/se_toast.wav"
            | "assets/beats/da.wav"
            | "assets/beats/dang.wav"
            | "assets/beats/ka.wav"
            | "assets/beats/zi.wav"
            | "assets/sourcehansanscn-regular.otf"
            | "assets/sourcehanserifsc-heavy.otf"
            | "assets/sarasa-mono-sc-regular.ttf"
    )
}

/// 当工程目录里没有自备 `./assets/<rel>` 时，回落到摸工坊内置回声资产目录。
fn echo_builtin_asset(frontend: &Path, raw: &str) -> Option<PathBuf> {
    let norm = clean_user_path(raw).replace('\\', "/");
    let rel = norm
        .strip_prefix("./assets/")
        .or_else(|| norm.strip_prefix("assets/"))?;
    let rel_path = Path::new(rel);
    if rel.is_empty()
        || rel_path
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return None;
    }
    let assets_dir = canonical(&frontend.join("assets"))?;
    for candidate in [
        assets_dir.join("echo").join(rel_path),
        assets_dir.join(rel_path),
    ] {
        if let Some(canon) = canonical(&candidate) {
            if canon.is_file() && canon.starts_with(&assets_dir) {
                return Some(canon);
            }
        }
    }
    None
}

/// 把素材地址（`@/相对`、`./相对`、绝对路径、或工程目录下的相对路径）解成磁盘上的真实路径，
/// 并确认它在已打开工程的目录里。
fn asset_target(app: &App, raw: &str) -> Result<PathBuf, (u16, &'static str, String)> {
    asset_target_with(app, None, raw)
}

/// 与 `asset_target` 相同，但允许调用方指定相对路径的基准目录（例如保存到本机 `.emprojects`
/// 后继续按原 `.rgpj` 目录重链素材）。
pub(crate) fn asset_target_with(
    app: &App,
    forced_root: Option<&Path>,
    raw: &str,
) -> Result<PathBuf, (u16, &'static str, String)> {
    let cleaned = clean_user_path(raw);
    let raw = cleaned.as_str();
    // Saved takes have absolute RGL-compatible paths. Only expose files from this application's voice bank.
    let path = Path::new(raw);
    if path.is_absolute()
        && path.extension().is_some_and(|s| s == "wav")
        && path
            .file_name()
            .is_some_and(|s| s.to_string_lossy().starts_with("mw-"))
    {
        if let (Some(target), Some(root)) = (canonical(path), canonical(&dubbing::directory(app))) {
            if target.parent() == Some(root.as_path()) {
                return Ok(target);
            }
        }
    }
    if path.is_absolute() && video_store::is_import(path) {
        if let (Some(file), Some(root)) = (canonical(path), canonical(&video_store::media_dir(app)))
        {
            if file.parent() == Some(root.as_path()) && file.is_file() {
                return Ok(file);
            }
        }
    }
    if let Some(name) = raw.strip_prefix("@texture/") {
        return video_store::resolve_file(app, name, true).ok_or((
            404,
            "E_TEXTURE",
            "贴图不在素材库中".into(),
        ));
    }
    if let Some(name) = raw.strip_prefix("@video/") {
        return video_store::resolve(app, name).ok_or((
            404,
            "E_VIDEO",
            "导入的视频不在素材库中".into(),
        ));
    }
    let roots: Vec<PathBuf> = app
        .asset_roots
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default();
    if roots.is_empty() {
        if path.is_absolute() {
            if let Some(file) = canonical(path)
                .filter(|p| app.source_files.lock().is_ok_and(|files| files.contains(p)))
            {
                return Ok(file);
            }
        }
        if let Some(builtin) = echo_builtin_asset(&app.frontend, raw) {
            return Ok(builtin);
        }
        return Err((403, "E_NO_ROOT", "还没有打开过带素材的工程".into()));
    }
    // 相对路径按调用方指定的基准算；没指定就按「最近打开的工程」，再退回第一个登记的目录
    let root = match forced_root {
        Some(r) => r.to_path_buf(),
        None => app
            .current_root
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(|| roots[0].clone()),
    };
    let p = raw.replace('\\', "/");
    let absolute = p.starts_with('/') || (p.len() >= 3 && p.as_bytes()[1] == b':');
    let target = if let Some(rest) = p.strip_prefix("@/") {
        root.join(rest)
    } else if let Some(rest) = p.strip_prefix("./") {
        root.join(rest)
    } else if absolute {
        PathBuf::from(p)
    } else {
        // 光写文件名的按工程目录算
        root.join(&p)
    };
    let check_allowed = |canon: &PathBuf| {
        app.source_files
            .lock()
            .is_ok_and(|files| files.contains(canon))
            || roots
                .iter()
                .any(|r| canon.starts_with(canonical(r).unwrap_or_else(|| r.clone())))
    };
    match canonical(&target) {
        Some(canon) if check_allowed(&canon) => Ok(canon),
        Some(_) => {
            if let Some(builtin) = echo_builtin_asset(&app.frontend, raw) {
                Ok(builtin)
            } else {
                Err((
                    403,
                    "E_ASSET_DENIED",
                    "这个路径不在已打开的工程目录里".into(),
                ))
            }
        }
        None => {
            if let Some(builtin) = echo_builtin_asset(&app.frontend, raw) {
                Ok(builtin)
            } else {
                Err((
                    404,
                    "E_ASSET_404",
                    format!("素材不存在：{}", target.display()),
                ))
            }
        }
    }
}

pub(crate) fn has_wildcard(s: &str) -> bool {
    let fname = s.rsplit(['/', '\\']).next().unwrap_or(s);
    fname.contains('*') || fname.contains('?') || (fname.contains('[') && fname.contains(']'))
}

pub(crate) fn wildcard_match(pattern: &str, candidate: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let c: Vec<char> = candidate.chars().collect();
    fn go(p: &[char], c: &[char]) -> bool {
        if p.is_empty() {
            return c.is_empty();
        }
        match p[0] {
            '*' => (0..=c.len()).any(|k| go(&p[1..], &c[k..])),
            '?' => !c.is_empty() && go(&p[1..], &c[1..]),
            '[' => {
                if c.is_empty() {
                    return false;
                }
                if let Some(end) = p[1..].iter().position(|&ch| ch == ']') {
                    let cls = &p[1..1 + end];
                    let ch = c[0];
                    let (neg, body) = if cls.first() == Some(&'!') || cls.first() == Some(&'^') {
                        (true, &cls[1..])
                    } else {
                        (false, cls)
                    };
                    let mut hit = false;
                    let mut i = 0;
                    while i < body.len() {
                        if i + 2 < body.len() && body[i + 1] == '-' {
                            if ch >= body[i] && ch <= body[i + 2] {
                                hit = true;
                            }
                            i += 3;
                        } else {
                            if ch == body[i] {
                                hit = true;
                            }
                            i += 1;
                        }
                    }
                    let ok = if neg { !hit } else { hit };
                    ok && go(&p[2 + end..], &c[1..])
                } else {
                    c[0] == '[' && go(&p[1..], &c[1..])
                }
            }
            lit => !c.is_empty() && c[0].eq_ignore_ascii_case(&lit) && go(&p[1..], &c[1..]),
        }
    }
    go(&p, &c)
}

fn nat_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let mut ai = a.chars().peekable();
    let mut bi = b.chars().peekable();
    while let (Some(&ac), Some(&bc)) = (ai.peek(), bi.peek()) {
        if ac.is_ascii_digit() && bc.is_ascii_digit() {
            let mut an = String::new();
            while let Some(&d) = ai.peek() {
                if d.is_ascii_digit() {
                    an.push(ai.next().unwrap());
                } else {
                    break;
                }
            }
            let mut bn = String::new();
            while let Some(&d) = bi.peek() {
                if d.is_ascii_digit() {
                    bn.push(bi.next().unwrap());
                } else {
                    break;
                }
            }
            let av: u64 = an.parse().unwrap_or(0);
            let bv: u64 = bn.parse().unwrap_or(0);
            match av.cmp(&bv).then_with(|| an.len().cmp(&bn.len())) {
                std::cmp::Ordering::Equal => continue,
                ord => return ord,
            }
        }
        let ac = ai.next().unwrap().to_ascii_lowercase();
        let bc = bi.next().unwrap().to_ascii_lowercase();
        match ac.cmp(&bc) {
            std::cmp::Ordering::Equal => continue,
            ord => return ord,
        }
    }
    a.len().cmp(&b.len())
}

pub(crate) fn resolve_wildcard_files(app: &App, raw: &str) -> Result<Vec<PathBuf>, String> {
    let norm = clean_user_path(raw).replace('\\', "/");
    let (dir_raw, pat) = norm
        .rsplit_once('/')
        .map(|(d, f)| (if d.is_empty() { "/" } else { d }, f))
        .unwrap_or((".", norm.as_str()));
    let roots: Vec<PathBuf> = app
        .asset_roots
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default();
    if roots.is_empty() {
        return Err("还没有打开带素材目录的工程".into());
    }
    let root = app
        .current_root
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| roots[0].clone());
    let abs_dir = dir_raw.starts_with('/') || (dir_raw.len() >= 2 && dir_raw.as_bytes()[1] == b':');
    let dir_path = if let Some(rest) = dir_raw.strip_prefix("@/") {
        root.join(rest)
    } else if dir_raw == "@" {
        root.clone()
    } else if let Some(rest) = dir_raw.strip_prefix("./") {
        root.join(rest)
    } else if dir_raw == "." {
        root.clone()
    } else if abs_dir {
        PathBuf::from(dir_raw)
    } else {
        root.join(dir_raw)
    };
    let canon_dir =
        canonical(&dir_path).ok_or_else(|| format!("目录不存在：{}", dir_path.display()))?;
    let allowed = roots
        .iter()
        .any(|r| canon_dir.starts_with(canonical(r).unwrap_or_else(|| r.clone())));
    if !allowed {
        return Err("目录不在已打开的工程权限内".into());
    }
    let mut matched = Vec::new();
    let rd = fs::read_dir(&canon_dir).map_err(|e| format!("读取目录失败：{e}"))?;
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if wildcard_match(pat, &name) {
            if let Some(c) = canonical(&p) {
                matched.push(c);
            }
        }
    }
    matched.sort_by(|a, b| {
        nat_cmp(
            &a.file_name().unwrap_or_default().to_string_lossy(),
            &b.file_name().unwrap_or_default().to_string_lossy(),
        )
    });
    if let Ok(mut sf) = app.source_files.lock() {
        sf.extend(matched.iter().cloned());
    }
    Ok(matched)
}

fn serve_asset(app: &App, raw: &str) -> (u16, &'static str, Vec<u8>) {
    match asset_target(app, raw) {
        Ok(canon) => serve_file(&canon),
        Err((status, code, msg)) => json_err(status, code, msg),
    }
}

fn serve_file(path: &Path) -> (u16, &'static str, Vec<u8>) {
    match fs::read(path) {
        Ok(bytes) => {
            let mime: &'static str = match path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str()
            {
                "html" => "text/html; charset=utf-8",
                "css" => "text/css; charset=utf-8",
                "js" | "mjs" => "application/javascript; charset=utf-8",
                "json" | "map" => "application/json; charset=utf-8",
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                "svg" => "image/svg+xml",
                "woff2" => "font/woff2",
                "ico" => "image/x-icon",
                // 音频：浏览器 <audio> 需要正确 MIME，否则 octet-stream 会静默失败
                "wav" => "audio/wav",
                "mp3" => "audio/mpeg",
                "ogg" => "audio/ogg",
                "m4a" | "m4b" => "audio/mp4",
                "flac" => "audio/flac",
                "aac" => "audio/aac",
                "opus" => "audio/ogg",
                "wma" => "audio/x-ms-wma",
                "aiff" | "aif" => "audio/aiff",
                // 视频
                "mp4" | "m4v" => "video/mp4",
                "webm" => "video/webm",
                "mov" => "video/quicktime",
                "mkv" => "video/x-matroska",
                "ogv" => "video/ogg",
                "avi" => "video/x-msvideo",
                _ => "application/octet-stream",
            };
            (200, mime, bytes)
        }
        Err(_) => (404, "text/plain; charset=utf-8", b"404 Not Found".to_vec()),
    }
}

fn canonical(p: &Path) -> Option<PathBuf> {
    fs::canonicalize(p).ok()
}

// ---- 演出台的预设 / 指令存储：工程目录下的 .moworkshop\presets.json（跨工程共用） ----

fn presets_path(app: &App) -> PathBuf {
    app.projects.join(".moworkshop").join("presets.json")
}

fn load_presets(app: &App) -> Vec<Value> {
    let text = fs::read_to_string(presets_path(app)).unwrap_or_default();
    serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| v.get("items").and_then(|i| i.as_array()).cloned())
        .unwrap_or_default()
}

/// 内置预设/模板 + 用户保存的预设/指令/模板；同 id 时用户版本覆盖内置（便于将来升级或改参数）。
fn catalog_items(app: &App) -> Vec<Value> {
    let user = load_presets(app);
    let user_ids: std::collections::HashSet<&str> = user
        .iter()
        .filter_map(|x| x.get("id").and_then(Value::as_str))
        .collect();
    let mut out: Vec<Value> = perf::builtin_items()
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter(|x| {
                    x.get("id")
                        .and_then(Value::as_str)
                        .is_some_and(|id| !user_ids.contains(id))
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    out.extend(user);
    out
}

fn builtin_item_exists(id: &str) -> bool {
    perf::builtin_items()
        .as_array()
        .is_some_and(|arr| arr.iter().any(|x| x.get("id").and_then(Value::as_str) == Some(id)))
}

fn save_presets(app: &App, items: &[Value]) -> Result<(), String> {
    let path = presets_path(app);
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    // 先写临时文件再改名：写一半断电也不会把存档写坏
    let tmp = path.with_extension("json.tmp");
    fs::write(
        &tmp,
        serde_json::to_vec_pretty(&json!({ "version": 1, "items": items })).unwrap_or_default(),
    )
    .map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// ffprobe：环境变量 MW_FFPROBE > 与 ffmpeg 同目录 > PATH
fn find_ffprobe() -> Option<PathBuf> {
    static FOUND: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    if let Some(p) = FOUND.get() {
        return Some(p.clone());
    }
    let p = detect_ffprobe()?;
    let _ = FOUND.set(p.clone());
    Some(p)
}

fn detect_ffprobe() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![];
    let explicit = std::env::var("MW_FFPROBE").unwrap_or_default();
    if !explicit.is_empty() {
        candidates.push(PathBuf::from(explicit));
    }
    if let Some(ffmpeg) = krender::find_ffmpeg() {
        if ffmpeg != Path::new("ffmpeg") {
            if let Some(dir) = ffmpeg.parent() {
                candidates.push(dir.join(if cfg!(windows) {
                    "ffprobe.exe"
                } else {
                    "ffprobe"
                }));
            }
        }
    }
    candidates.push(PathBuf::from("ffprobe"));
    candidates.into_iter().find(|p| {
        krender::media_command(p)
            .arg("-version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    })
}

/// 演出参数统一成文字：界面传来的可能是数字（300）也可能是文字（"300"），都按文字处理。
fn perf_params(value: Option<&Value>) -> std::collections::BTreeMap<String, String> {
    let mut out = std::collections::BTreeMap::new();
    if let Some(map) = value.and_then(|v| v.as_object()) {
        for (k, v) in map {
            let s = match v {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                Value::Bool(b) => {
                    if *b {
                        "1".into()
                    } else {
                        "0".into()
                    }
                }
                _ => continue,
            };
            out.insert(k.clone(), s);
        }
    }
    out
}

fn is_video_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "mp4" | "m4v" | "webm" | "mov" | "mkv"
    )
}

fn has_export_stamp(stem: &str) -> bool {
    let b = stem.as_bytes();
    let mut i = 0usize;
    while i + 16 <= b.len() {
        if b[i] == b'-'
            && b[i + 9] == b'-'
            && b[i + 1..i + 9].iter().all(|c| c.is_ascii_digit())
            && b[i + 10..i + 16].iter().all(|c| c.is_ascii_digit())
        {
            return true;
        }
        i += 1;
    }
    false
}

/// 离线出片生成的成片/黑白蒙版/Alpha/字幕，属于导出产物，不算用户素材，媒体视频页不再列出。
/// 兼容旧命名 `成片-<12位任务号>.mp4` / `黑白蒙版-<12位任务号>.mp4`，以及新命名
/// `项目名-剧本名-YYYYMMDD-HHMMSS(.alpha|-黑白蒙版)?.mp4`。
fn is_exported_video_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    let Some(stem) = lower.strip_suffix(".mp4") else {
        return false;
    };
    let stem = stem.strip_suffix(".alpha").unwrap_or(stem);
    let old = ["成片-", "黑白蒙版-"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|id| {
            id.len() == 12 && id.bytes().all(|b| b.is_ascii_hexdigit())
        })
    });
    old || has_export_stamp(stem)
}

/// 工程目录里能直接用的视频文件（往下一两层找），给演出台和专业模式的「选视频」列出来。
/// 只认最近打开的工程目录；没有就返回空，让用户自己填路径。
/// 导出的 `成片/` 目录与自动生成的成片/黑白蒙版文件不列入，只保留用户自己录入/导入的视频。
fn list_videos(app: &App, limit: usize) -> Vec<Value> {
    let mut out = video_store::list(app, limit);
    video_store::merge_meta(app, &mut out);
    if out.len() >= limit {
        return out;
    }
    let root = match app.current_root.lock().ok().and_then(|g| g.clone()) {
        Some(r) => r,
        None => return out,
    };
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.clone(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            if p.is_dir() {
                if name == "成片" {
                    continue;
                }
                if depth < 2 {
                    stack.push((p, depth + 1));
                }
            } else if is_video_file(&p) && !is_exported_video_name(&name) {
                let rel = p
                    .strip_prefix(&root)
                    .map(|r| r.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_else(|_| name.clone());
                let mb = entry
                    .metadata()
                    .map(|m| m.len() as f64 / 1048576.0)
                    .unwrap_or(0.0);
                out.push(json!({ "path": format!("@/{}", rel), "name": name, "mb": (mb * 10.0).round() / 10.0 }));
                if out.len() >= limit {
                    return out;
                }
            }
        }
    }
    out.sort_by(|a, b| {
        a.get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .cmp(b.get("name").and_then(|v| v.as_str()).unwrap_or(""))
    });
    video_store::merge_meta(app, &mut out);
    out
}

fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || "-_.·".contains(c) {
                c
            } else {
                '-'
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches('-').to_string();
    if cleaned.trim_matches('.').is_empty() {
        "未命名工程".into()
    } else {
        cleaned.chars().take(64).collect()
    }
}

/// URL 百分号编码（用于下载链接里的中文文件名）
fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

// URL 百分号解码由原有 `url_decode` 提供

const EMPROJECT_EXT: &str = "emprojects";

/// 单个工程文件：`projects/<safe_name>.emprojects`。
/// 旧版本按文件夹保存（`projects/<name>/project.json` 等），读取/列表仍兼容。
fn emproject_path(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{}.{}", safe_name(name), EMPROJECT_EXT))
}

/// 工程来源：返回 `(相对素材根目录, 当前工程文件路径)`。
/// 新单文件位于 projects 根目录；旧文件夹以它自己的目录为根。
fn project_source_path(dir: &Path, name: &str) -> (PathBuf, PathBuf) {
    let file = emproject_path(dir, name);
    if file.is_file() {
        (dir.to_path_buf(), file)
    } else {
        let root = dir.join(safe_name(name));
        let legacy = root.join("project.json");
        (root, legacy)
    }
}

fn normalize_project_doc(mut doc: ProjectDoc) -> ProjectDoc {
    doc.config.zorder = normalize_zorder(&doc.config.zorder);
    doc
}

#[allow(dead_code)]
const EMPROJECT_MAGIC: &[u8] = emproject_v3::MAGIC_V3;

/// v2/v3 文件共享区：整个工程的项目信息、画布配置、媒体表、角色表与立绘映射只在这里存一份。
fn emproject_shared(doc: &ProjectDoc) -> Value {
    json!({
        "meta": doc.meta,
        "config": doc.config,
        "media": doc.media,
        "chars": doc.chars,
        "portraits": doc.portraits,
    })
}

/// `.emprojects` v3 容器：魔数 + Flags + 长度/CRC32/解压上限 + 未压缩头 + gzip 正文。
fn encode_emproject_container(
    payload: &Value,
    header: &Value,
    has_manifest: bool,
) -> Result<Vec<u8>, String> {
    emproject_v3::encode_v3(payload, header, has_manifest)
}

fn decode_emproject_container(bytes: &[u8]) -> Result<String, String> {
    emproject_v3::decode_container(bytes).map(|(text, _)| text)
}

#[allow(dead_code)]
fn emproject_header(bytes: &[u8]) -> Option<Value> {
    emproject_v3::read_header_bytes(bytes)
}

fn emproject_bytes_with_manifest(
    doc: &ProjectDoc,
    base_dir: Option<&Path>,
    prev_manifest: Option<&[emproject_v3::AssetEntry]>,
) -> Result<Vec<u8>, String> {
    let normalized = normalize_project_doc(doc.clone());
    let manifest = emproject_v3::build_asset_manifest(
        std::iter::once(&normalized),
        base_dir,
        prev_manifest,
    );
    let has_manifest = !manifest.is_empty();
    let payload = json!({
        "format": "emprojects",
        "version": 3,
        "encoding": "gzip",
        "episode": "",
        "episodes": [],
        "project": emproject_shared(&normalized),
        "doc": { "rgl": normalized.rgl, "overrides": normalized.overrides },
        "assetManifest": manifest,
    });
    let header = json!({
        "format": "emprojects",
        "version": 3,
        "encoding": "gzip",
        "title": normalized.meta.name,
        "episode": "",
        "episodes": [],
        "episodeCount": 0,
        "hasScript": !normalized.rgl.trim().is_empty(),
        "assetCount": manifest.len(),
        "portable": true,
    });
    encode_emproject_container(&payload, &header, has_manifest)
}

fn emproject_bytes(doc: &ProjectDoc) -> Result<Vec<u8>, String> {
    emproject_bytes_with_manifest(doc, None, None)
}

/// 完整多集工程封套：project 为全工程共享区，docs 每集只保存 rgl / overrides，manifest 记录便携素材清单。
#[derive(Default)]
struct ProjectBundle {
    doc: ProjectDoc,
    episode: String,
    episodes: Vec<String>,
    docs: std::collections::BTreeMap<String, ProjectDoc>,
    manifest: Vec<emproject_v3::AssetEntry>,
}

fn v2_episode_doc(shared: &ProjectDoc, item: &Value) -> ProjectDoc {
    let mut doc = shared.clone();
    if let Some(rgl) = item.get("rgl").and_then(Value::as_str) {
        doc.rgl = rgl.to_string();
    }
    if let Some(ov) = item.get("overrides") {
        if let Ok(v) = serde_json::from_value(ov.clone()) {
            doc.overrides = v;
        }
    }
    normalize_project_doc(doc)
}

fn parse_project_bundle(text: &str) -> Result<ProjectBundle, String> {
    let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("工程文件损坏：{}", e))?;
    let version = value.get("version").and_then(Value::as_u64).unwrap_or(1);
    let mut docs = std::collections::BTreeMap::new();
    let (doc, episode, raw_order) = if version >= 2 && value.get("project").is_some() {
        let shared: ProjectDoc = serde_json::from_value(
            value.get("project").cloned().unwrap_or(Value::Null),
        )
        .map_err(|e| format!("工程文件损坏：{}", e))?;
        let shared = normalize_project_doc(shared);
        if let Some(map) = value.get("docs").and_then(Value::as_object) {
            for (name, item) in map {
                if item.is_object() {
                    docs.insert(name.clone(), v2_episode_doc(&shared, item));
                }
            }
        }
        let fallback = value
            .get("doc")
            .filter(|v| v.is_object())
            .map(|item| v2_episode_doc(&shared, item))
            .unwrap_or(shared);
        let ep = value
            .get("episode")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let order: Vec<String> = value
            .get("episodes")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        (fallback, ep, order)
    } else {
        let raw = value.get("doc").unwrap_or(&value);
        let doc = normalize_project_doc(
            serde_json::from_value(raw.clone()).map_err(|e| format!("工程文件损坏：{}", e))?,
        );
        if let Some(map) = value.get("docs").and_then(Value::as_object) {
            for (name, item) in map {
                if let Ok(d) = serde_json::from_value::<ProjectDoc>(item.clone()) {
                    docs.insert(name.clone(), normalize_project_doc(d));
                }
            }
        }
        let raw_order: Vec<String> = value
            .get("episodes")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let episode = value
            .get("episode")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        (doc, episode, raw_order)
    };
    let mut episode = episode;
    if !episode.is_empty() {
        docs.entry(episode.clone()).or_insert_with(|| doc.clone());
    }
    let mut episodes = Vec::new();
    let keys: Vec<String> = docs.keys().cloned().collect();
    for name in raw_order.into_iter().chain(keys) {
        if docs.contains_key(&name) && !episodes.iter().any(|x| x == &name) {
            episodes.push(name);
        }
    }
    if episode.is_empty() && !episodes.is_empty() {
        episode = episodes[0].clone();
    }
    let current = if !episode.is_empty() {
        docs.get(&episode).cloned().unwrap_or(doc)
    } else {
        doc
    };
    let manifest = emproject_v3::parse_manifest(&value);
    Ok(ProjectBundle {
        doc: current,
        episode,
        episodes,
        docs,
        manifest,
    })
}

fn emproject_bundle_bytes_with_manifest(
    doc: &ProjectDoc,
    episode: &str,
    episodes: &[String],
    docs: &std::collections::BTreeMap<String, ProjectDoc>,
    base_dir: Option<&Path>,
    prev_manifest: Option<&[emproject_v3::AssetEntry]>,
) -> Result<Vec<u8>, String> {
    let normalized = normalize_project_doc(doc.clone());
    let current_ep = if episode.trim().is_empty() {
        "剧本".to_string()
    } else {
        episode.trim().to_string()
    };
    let mut all_docs = docs.clone();
    all_docs.insert(current_ep.clone(), normalized.clone());
    let mut order: Vec<String> = Vec::new();
    for name in episodes
        .iter()
        .map(String::as_str)
        .chain(std::iter::once(current_ep.as_str()))
    {
        if !name.is_empty()
            && all_docs.contains_key(name)
            && !order.iter().any(|x| x == name)
        {
            order.push(name.to_string());
        }
    }
    for name in all_docs.keys() {
        if !order.iter().any(|x| x == name) {
            order.push(name.clone());
        }
    }
    let mut ep_docs = serde_json::Map::new();
    let mut normalized_docs: Vec<ProjectDoc> = Vec::with_capacity(order.len());
    let mut has_script = false;
    for name in &order {
        if let Some(d) = all_docs.get(name) {
            let d = normalize_project_doc(d.clone());
            if !d.rgl.trim().is_empty() {
                has_script = true;
            }
            ep_docs.insert(
                name.clone(),
                json!({ "rgl": d.rgl, "overrides": d.overrides }),
            );
            normalized_docs.push(d);
        }
    }
    let manifest = emproject_v3::build_asset_manifest(
        normalized_docs.iter(),
        base_dir,
        prev_manifest,
    );
    let has_manifest = !manifest.is_empty();
    let payload = json!({
        "format": "emprojects",
        "version": 3,
        "encoding": "gzip",
        "episode": current_ep,
        "episodes": order,
        "project": emproject_shared(&normalized),
        "docs": Value::Object(ep_docs),
        "assetManifest": manifest,
    });
    let header = json!({
        "format": "emprojects",
        "version": 3,
        "encoding": "gzip",
        "title": normalized.meta.name,
        "episode": current_ep,
        "episodes": order,
        "episodeCount": order.len(),
        "hasScript": has_script,
        "assetCount": manifest.len(),
        "portable": true,
    });
    encode_emproject_container(&payload, &header, has_manifest)
}

fn emproject_bundle_bytes(
    doc: &ProjectDoc,
    episode: &str,
    episodes: &[String],
    docs: &std::collections::BTreeMap<String, ProjectDoc>,
) -> Result<Vec<u8>, String> {
    emproject_bundle_bytes_with_manifest(doc, episode, episodes, docs, None, None)
}

fn parse_project_text(text: &str) -> Result<ProjectDoc, String> {
    parse_project_bundle(text).map(|b| b.doc)
}

/// 读取 `.emprojects` v2 压缩容器（或旧 v1 明文），返回指定剧集合并共享区后的完整文档。
/// 供 CLI / MCP 等窗口外入口复用，避免它们按 UTF-8 直接读压缩文件。
pub fn load_project_doc_bytes(bytes: &[u8], episode: Option<&str>) -> Result<ProjectDoc, String> {
    let text = decode_emproject_container(bytes)?;
    let mut bundle = parse_project_bundle(&text)?;
    if let Some(want) = episode.filter(|s| !s.trim().is_empty()) {
        if let Some(doc) = bundle.docs.get(want).cloned() {
            bundle.doc = doc;
            bundle.episode = want.to_string();
        } else if !bundle.docs.is_empty() {
            return Err(format!("剧集不存在：{want}"));
        }
    }
    Ok(bundle.doc)
}

fn project_title(raw: &Value, fallback: &str) -> String {
    let doc = raw.get("doc").unwrap_or(raw);
    doc.get("meta")
        .and_then(|m| m.get("name"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(fallback)
        .to_string()
}

fn list_projects(dir: &Path) -> Vec<Value> {
    let mut out = vec![];
    let mut seen = std::collections::BTreeSet::new();
    let mut legacy = vec![];
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let file_name = e.file_name().to_string_lossy().to_string();
            if file_name.starts_with('.') {
                continue;
            }
            let path = e.path();
            let kind = e.file_type().ok();
            let is_file = kind.is_some_and(|t| t.is_file());
            let is_dir = kind.is_some_and(|t| t.is_dir());
            if is_file
                && path
                    .extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case(EMPROJECT_EXT))
            {
                let Some(stem) = path.file_stem().map(|s| s.to_string_lossy().to_string())
                else {
                    continue;
                };
                if stem.is_empty() || stem.starts_with('.') {
                    continue;
                }
                // 有界头部读取：仅读 v3/v2 头部字节，不解压、不读取多 MB 正文。
                let head = emproject_v3::read_header_file(&path);
                let (title, has_script, version, asset_count, portable) = if let Some(h) = head {
                    let title = h
                        .get("title")
                        .and_then(Value::as_str)
                        .filter(|v| !v.trim().is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| stem.clone());
                    let has = h.get("hasScript").and_then(Value::as_bool).unwrap_or(false);
                    let ver = h.get("version").and_then(Value::as_u64).unwrap_or(2);
                    let ac = h.get("assetCount").and_then(Value::as_u64).unwrap_or(0);
                    let port = h.get("portable").and_then(Value::as_bool).unwrap_or(false);
                    (title, has, ver, ac, port)
                } else {
                    // 旧 v1 纯文本 .emprojects：有界读取小型明文文件（<= 2 MiB）。
                    let text = emproject_v3::read_v1_list_text(&path);
                    let doc = text.as_deref().and_then(|t| parse_project_text(t).ok());
                    let meta: Option<Value> =
                        text.as_deref().and_then(|t| serde_json::from_str(t).ok());
                    let title = meta
                        .as_ref()
                        .map(|v| project_title(v, &stem))
                        .unwrap_or_else(|| stem.clone());
                    let has = doc.as_ref().is_some_and(|d| !d.rgl.trim().is_empty());
                    (title, has, 1, 0, false)
                };
                let updated = e
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .map(|t| {
                        t.duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_secs())
                            .unwrap_or(0)
                    })
                    .unwrap_or(0);
                seen.insert(stem.to_lowercase());
                out.push(json!({
                    "name": stem,
                    "title": title,
                    "updated": updated,
                    "hasScript": has_script,
                    "format": "emprojects",
                    "version": version,
                    "assetCount": asset_count,
                    "portable": portable,
                    "file": format!("{}.{}", stem, EMPROJECT_EXT),
                }));
            } else if is_dir {
                legacy.push((file_name, path));
            }
        }
    }
    for (name, folder) in legacy {
        if seen.contains(&name.to_lowercase()) {
            continue;
        }
        let meta = fs::read_to_string(folder.join("project.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok());
        let updated = fs::metadata(folder.join("project.json"))
            .ok()
            .and_then(|m| m.modified().ok())
            .map(|t| {
                t.duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0)
            })
            .unwrap_or(0);
        out.push(json!({
            "name": name,
            "title": meta.as_ref().map(|v| project_title(v, &name)).unwrap_or_else(|| name.clone()),
            "updated": updated,
            "hasScript": folder.join("script.rgl").exists(),
            "format": "legacy",
            "file": name,
        }));
    }
    out.sort_by(|a, b| {
        b["updated"]
            .as_u64()
            .unwrap_or(0)
            .cmp(&a["updated"].as_u64().unwrap_or(0))
    });
    out
}

fn write_emproject_atomic(dir: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = emproject_path(dir, name);
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let tmp = dir.join(format!(
        ".emproject-{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    if let Err(e) = fs::write(&tmp, bytes) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    if let Err(e) = fs::rename(&tmp, &path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(path.to_string_lossy().to_string())
}

fn save_project(dir: &Path, name: &str, doc: &ProjectDoc) -> Result<String, String> {
    let existing_manifest = emproject_path(dir, name)
        .is_file()
        .then(|| fs::read(emproject_path(dir, name)).ok())
        .flatten()
        .and_then(|b| decode_emproject_container(&b).ok())
        .and_then(|t| parse_project_bundle(&t).ok())
        .map(|b| b.manifest);
    let bytes = emproject_bytes_with_manifest(doc, None, existing_manifest.as_deref())?;
    write_emproject_atomic(dir, name, &bytes)
}

#[allow(clippy::too_many_arguments)]
fn save_project_bundle_with_manifest(
    dir: &Path,
    name: &str,
    doc: &ProjectDoc,
    episode: &str,
    episodes: &[String],
    docs: &std::collections::BTreeMap<String, ProjectDoc>,
    base_dir: Option<&Path>,
    prev_manifest: Option<&[emproject_v3::AssetEntry]>,
) -> Result<String, String> {
    let bytes = emproject_bundle_bytes_with_manifest(
        doc,
        episode,
        episodes,
        docs,
        base_dir,
        prev_manifest,
    )?;
    write_emproject_atomic(dir, name, &bytes)
}

#[allow(dead_code)]
fn save_project_bundle(
    dir: &Path,
    name: &str,
    doc: &ProjectDoc,
    episode: &str,
    episodes: &[String],
    docs: &std::collections::BTreeMap<String, ProjectDoc>,
) -> Result<String, String> {
    let existing_manifest = emproject_path(dir, name)
        .is_file()
        .then(|| fs::read(emproject_path(dir, name)).ok())
        .flatten()
        .and_then(|b| decode_emproject_container(&b).ok())
        .and_then(|t| parse_project_bundle(&t).ok())
        .map(|b| b.manifest);
    save_project_bundle_with_manifest(
        dir,
        name,
        doc,
        episode,
        episodes,
        docs,
        None,
        existing_manifest.as_deref(),
    )
}

/// MCP/新建副本：只新建 `.emprojects`，同名文件已存在时拒绝，不覆盖。
fn create_project(dir: &Path, name: &str, doc: &ProjectDoc) -> Result<String, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = emproject_path(dir, name);
    let bytes = emproject_bytes(doc)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                "无法新建副本，请换名：同名工程已存在".to_string()
            } else {
                format!("无法新建副本，请换名：{e}")
            }
        })?;
    if let Err(e) = file.write_all(&bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(format!("无法新建副本，请换名：{e}"));
    }
    Ok(path.to_string_lossy().to_string())
}

fn load_project_bundle_with_meta(
    dir: &Path,
    name: &str,
    episode: Option<&str>,
) -> Result<(ProjectBundle, emproject_v3::ContainerMeta), String> {
    let file = emproject_path(dir, name);
    let bytes = if file.is_file() {
        fs::read(&file).map_err(|_| "工程不存在".to_string())?
    } else {
        let folder = dir.join(safe_name(name));
        fs::read(folder.join("project.json")).map_err(|_| "工程不存在".to_string())?
    };
    let (text, meta) = emproject_v3::decode_container(&bytes)?;
    let mut bundle = parse_project_bundle(&text)?;
    if let Some(want) = episode.filter(|s| !s.trim().is_empty()) {
        if let Some(doc) = bundle.docs.get(want).cloned() {
            bundle.doc = doc;
            bundle.episode = want.to_string();
        } else if !bundle.docs.is_empty() {
            return Err(format!("剧集不存在：{want}"));
        }
    }
    Ok((bundle, meta))
}

fn load_project_bundle(
    dir: &Path,
    name: &str,
    episode: Option<&str>,
) -> Result<ProjectBundle, String> {
    load_project_bundle_with_meta(dir, name, episode).map(|(b, _)| b)
}

#[allow(dead_code)]
fn load_project(dir: &Path, name: &str) -> Result<ProjectDoc, String> {
    load_project_bundle(dir, name, None).map(|b| b.doc)
}

/// 对完整多集 `.emprojects` 调整剧本顺序或删除整集（保留至少一集）。
fn update_project_bundle_episodes(
    dir: &Path,
    name: &str,
    action: &str,
    episode: &str,
    order: &[String],
) -> Result<(ProjectBundle, bool), String> {
    let bytes_opt = {
        let file = emproject_path(dir, name);
        if file.is_file() {
            Some(fs::read(&file).map_err(|e| e.to_string())?)
        } else {
            None
        }
    };
    let Some(bytes) = bytes_opt else {
        return Err("本地工程不存在或不是完整多集工程".into());
    };
    let text = decode_emproject_container(&bytes)?;
    let mut bundle = parse_project_bundle(&text)?;
    if bundle.docs.len() <= 1 && bundle.episodes.len() <= 1 {
        return Err("当前工程只有一集，没有可调整的剧本列表".into());
    }
    match action {
        "reorder" => {
            let mut next_order = Vec::new();
            for e in order {
                if bundle.docs.contains_key(e) && !next_order.contains(e) {
                    next_order.push(e.clone());
                }
            }
            bundle.episodes = next_order;
            for key in bundle.docs.keys() {
                if !bundle.episodes.contains(key) {
                    bundle.episodes.push(key.clone());
                }
            }
            Ok((bundle, true))
        }
        "delete" => {
            if !bundle.docs.contains_key(episode) {
                return Ok((bundle, false));
            }
            if bundle.docs.len() <= 1 {
                return Err("至少保留一个剧本".into());
            }
            bundle.docs.remove(episode);
            bundle.episodes.retain(|e| e != episode);
            if bundle.episode == episode {
                bundle.episode = bundle.episodes.first().cloned().unwrap_or_default();
                if let Some(doc) = bundle.docs.get(&bundle.episode) {
                    bundle.doc = doc.clone();
                }
            }
            Ok((bundle, true))
        }
        _ => Err("action 仅支持 reorder / delete".into()),
    }
}

fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        if bytes[i] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[i]);
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------------- 助手（规则式，可离线） ----------------

fn assistant(msg: &str, doc: &ProjectDoc, line: usize) -> Value {
    let mut lines: Vec<String> = doc.rgl.lines().map(|s| s.to_string()).collect();
    let low = msg.to_lowercase();
    let has = |keys: &[&str]| keys.iter().any(|k| low.contains(k));
    let mut actions: Vec<String> = vec![];
    let reply: String;
    let insert_after = |lines: &mut Vec<String>, at: usize, text: String| {
        let idx = at.min(lines.len());
        lines.insert(idx, text);
    };
    let target = if line > 0 { line } else { lines.len() };
    let mut changed = true;

    if has(&["修复", "检查", "问题", "错误", "诊断"]) {
        let b = kernel_build(doc);
        let mut items = vec![];
        for e in b
            .diagnostics
            .errors
            .iter()
            .chain(b.diagnostics.warnings.iter())
        {
            items.push(format!("第{}行 · {}", e.line.unwrap_or(0), e.message));
        }
        if items.is_empty() {
            reply = "我检查过了，现在没有语法或资源问题。要不要我帮你加一段天气或镜头？".into();
        } else {
            reply = format!(
                "找到 {} 处可以处理的点：\n{}",
                items.len(),
                items
                    .iter()
                    .take(6)
                    .map(|s| format!("· {}", s))
                    .collect::<Vec<_>>()
                    .join("\n")
            );
            actions.push("点右上角「问题」可以逐条一键修复；也可以让我直接改。".into());
        }
        changed = false;
    } else if has(&["雨", "rain"]) {
        insert_after(&mut lines, target, "<fx:weather.rain>:amount=(1,1)".into());
        insert_after(&mut lines, target + 1, "<fx:fx.vignette>:amount=(0.45,0.45)".into());
        reply = "已加上暴雨和暗角。想更狠可以再加震屏。".into();
        actions.push("插入 <fx:weather.rain>:amount=(1,1)".into());
        actions.push("插入 <fx:fx.vignette>:amount=(0.45,0.45)".into());
    } else if has(&["雪", "snow"]) {
        insert_after(&mut lines, target, "<fx:weather.snow>:amount=(0.35,0.35)".into());
        reply = "加了一层小雪。雪夜适合配冷调，再加 <fx:fx.grade>:grade=cold 会更干净。".into();
        actions.push("插入 <fx:weather.snow>:amount=(0.35,0.35)".into());
    } else if has(&["雾", "fog"]) {
        insert_after(&mut lines, target, "<fx:weather.fog>:amount=(0.35,0.35)".into());
        reply = "加了一层薄雾，远景会开始发灰。".into();
        actions.push("插入 <fx:weather.fog>:amount=(0.35,0.35)".into());
    } else if has(&["推近", "推镜头", "拉近", "zoom", "镜头"]) {
        insert_after(&mut lines, target, "<fx:camera.push>:time=(0,30),amount=(1.15,1.15)".into());
        reply = "镜头缓慢推近 1.15 倍，适合压情绪。恢复用 <fx:camera.reset>:time=(0,20)。".into();
        actions.push("插入 <fx:camera.push>:time=(0,30),amount=(1.15,1.15)".into());
    } else if has(&["震", "shake"]) {
        insert_after(&mut lines, target, "<fx:camera.shake>:time=(0,20),strength=(6,6)".into());
        reply = "加了持续震屏。一次性冲击更适合用 <fx:fx.shake>:time=(0,24),strength=(12,12)。".into();
        actions.push("插入 <fx:camera.shake>:time=(0,20),strength=(6,6)".into());
    } else if has(&["暗角", "vignette"]) {
        insert_after(&mut lines, target, "<fx:fx.vignette>:amount=(0.5,0.5)".into());
        reply = "加了暗角，视线会自然收到画面中心。".into();
        actions.push("插入 <fx:fx.vignette>:amount=(0.5,0.5)".into());
    } else if has(&["闪白", "闪", "flash"]) {
        insert_after(&mut lines, target, "<fx:fx.flash>:time=(0,24),amount=(0.6,0.6)".into());
        reply = "加了一次闪白。配合音效会更像雷击。".into();
        actions.push("插入 <fx:fx.flash>:time=(0,24),amount=(0.6,0.6)".into());
    } else if has(&["快", "加速"]) {
        insert_after(&mut lines, 0, "<set:speech_speed>:260".into());
        reply = "把全片语速提到 260 字/分钟。单个角色可以在检查器里单独调。".into();
        actions.push("插入 <set:speech_speed>:260".into());
    } else if has(&["慢", "减速"]) {
        insert_after(&mut lines, 0, "<set:speech_speed>:180".into());
        reply = "把全片语速降到 180 字/分钟，停顿感会更强。".into();
        actions.push("插入 <set:speech_speed>:180".into());
    } else if has(&["标题", "章节"]) {
        insert_after(&mut lines, target, "#s 新章节".into());
        insert_after(&mut lines, target + 1, "<fx:text.title>:time=(0,90),text=新章节".into());
        reply = "在当前位置开了新章节并放了一张标题卡（90 帧）。".into();
        actions.push("插入章节标题".into());
    } else if has(&["旁白", "加一句", "写一句"]) {
        insert_after(&mut lines, target, "[KP]:（在这里写你的旁白）".into());
        reply = "插了一句旁白。选中它可以直接改文字。".into();
        actions.push("插入旁白".into());
    } else if has(&["删", "删除"]) {
        if target > 0 && target <= lines.len() {
            lines.remove(target - 1);
            reply = format!("删掉了第 {} 行。可以用 Ctrl+Z 撤销。", target);
            actions.push(format!("删除第 {} 行", target));
        } else {
            reply = "先选中一句台词，再说「删掉这句」。".into();
            changed = false;
        }
    } else if has(&["导出", "出片"]) {
        reply = "点右上角「导出」→「视频」。选整集、当前段或指定帧，MP4 可另存同名字幕；单张画面选 PNG。离线出片不会自动朗读，请先绑定配音。".into();
        changed = false;
    } else if has(&["mcp", "命令行", "cli"]) {
        reply = "命令行：moworkshop state / compile / export / render / serve / mcp。MCP 工具列表在顶栏「MCP」面板里，可直接试跑。".into();
        changed = false;
    } else if has(&["特效", "效果", "演出"]) {
        reply = "可用的现场特效：雨、雪、雾、浮尘、震屏、闪白、暗角、压暗、故障、调色；镜头支持推近、横移、持续震屏。右侧「加效果」可叠在任何一句上。".into();
        changed = false;
    } else {
        reply = "我可以帮你：加天气（雨/雪/雾）、推镜头、震屏、加暗角/闪白、改语速、插入旁白或章节、检查并修复问题。比如直接说「这里加暴雨」。".into();
        changed = false;
    }

    let new_rgl = lines.join("\n");
    let mut new_doc = doc.clone();
    new_doc.rgl = new_rgl.clone();
    let b = kernel_build(&new_doc);
    let really_changed = new_rgl != doc.rgl;
    json!({
        "ok": true,
        "reply": reply,
        "actions": actions,
        "changed": really_changed && changed,
        "patch": if really_changed && changed { json!({ "rgl": new_rgl }) } else { Value::Null },
        "preview": {
            "lines": b.timeline.stats.lines,
            "frames": b.timeline.total_frames,
            "diagnostics": b.diagnostics.errors.len() + b.diagnostics.warnings.len()
        },
        "suggestions": ["这里加暴雨", "镜头推近", "把语速改慢", "检查有没有问题", "开一个新章节"]
    })
}

// ---------------- MCP ----------------

mod mcp;
pub use mcp::Headless;
use mcp::{mcp_handle, mcp_tools};

#[cfg(test)]
mod path_tests {
    use super::*;

    #[test]
    fn clean_user_path_strips_quotes_spaces_and_bidi_marks() {
        assert_eq!(
            clean_user_path(r#" "D:\预览样例\剧场 2030\工程\剧场\剧场.rgpj" "#),
            r"D:\预览样例\剧场 2030\工程\剧场\剧场.rgpj"
        );
        assert_eq!(
            clean_user_path("\u{202a}“D:\\预览样例\\剧场 2030\\工程.rgpj”\u{feff}"),
            r"D:\预览样例\剧场 2030\工程.rgpj"
        );
        assert_eq!(clean_user_path("  'D:/a b/c.rgpj'  "), "D:/a b/c.rgpj");
    }

    #[test]
    fn rgpj_open_endpoint_accepts_quoted_chinese_path_with_spaces() {
        let base = std::env::temp_dir().join(format!("mw-rgpj-test-{}", std::process::id()));
        let dir = base
            .join("跑团")
            .join("朝夜之馆 2760367610")
            .join("工程")
            .join("朝夜之馆");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("朝夜之馆.rgpj");
        let sample_rgpj = json!({
            "config": {"Name": "朝夜之馆", "Width": 1920, "Height": 1080, "frame_rate": 30},
            "media": {"static": {}},
            "charactor": {"static": {}, "dynamic": {}},
            "logfile": {"第一集": {"0": {"type": "wait", "time": 1.0}}}
        });
        fs::write(&file, serde_json::to_string(&sample_rgpj).unwrap()).unwrap();

        let app = Arc::new(App {
            frontend: base.clone(),
            projects: base.clone(),
            last: Mutex::new(None),
            preview: Default::default(),
            asset_roots: Mutex::new(Vec::new()),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(None),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });
        let quoted = format!("\"{}\"", file.display());
        let (_st, _ct, body) = route_post(
            "/api/rgpj/open",
            json!({"path": quoted, "inspectOnly": true}),
            &app,
        );
        let res: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(res["ok"], true, "{res}");
        assert_eq!(res["episode"], "第一集");

        // 目录路径也能自动解析其中唯一 .rgpj
        let (_st2, _ct2, body2) = route_post(
            "/api/rgpj/open",
            json!({"path": format!("\"{}\"", dir.display()), "inspectOnly": true}),
            &app,
        );
        let res2: Value = serde_json::from_slice(&body2).unwrap();
        assert_eq!(res2["ok"], true, "{res2}");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn echo_import_copy_refreshes_scale_instead_of_leaving_stale_duplicate() {
        let base = std::env::temp_dir().join(format!("mw-echo-scale-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let make_bytes = |scale: f64| {
            let text = json!({
                "config": {"Name": "缩放工程", "Width": 1920, "Height": 1080, "frame_rate": 30},
                "mediadef": {"立绘": {"type": "Animation", "filepath": "a.png", "scale": scale, "pos": [502, 187]}},
                "chartab": {},
                "logfile": {"第一集": {"0": {"type": "wait", "time": 1.0}}}
            }).to_string();
            let imported = rgpj::import_rgpj(&text, "缩放工程.rgpj", None).unwrap();
            let mut docs = std::collections::BTreeMap::new();
            docs.insert(imported.episode.clone(), imported.doc.clone());
            emproject_bundle_bytes(&imported.doc, &imported.episode, &imported.episodes, &docs).unwrap()
        };
        let stale = make_bytes(1.0);
        let fresh = make_bytes(0.75);
        assert!(imported_echo_copy(&stale) && imported_echo_copy(&fresh));
        let app = Arc::new(App {
            frontend: base.clone(),
            projects: base.clone(),
            last: Mutex::new(None),
            preview: Default::default(),
            asset_roots: Mutex::new(Vec::new()),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(None),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });
        let first = write_local_project_bytes(&app, "缩放工程", "缩放工程", &stale).unwrap();
        assert_eq!(first, "缩放工程");
        let second = write_local_project_bytes(&app, "缩放工程", "缩放工程", &fresh).unwrap();
        assert_eq!(second, "缩放工程", "未改动的回声导入副本应原地刷新，不能生成 -2");
        let saved = fs::read(emproject_path(&base, "缩放工程")).unwrap();
        assert_eq!(saved, fresh, "刷新后应保留 .rgpj 的真实 scale=0.75");
        // 用户改写的副本不能被覆盖
        fs::write(emproject_path(&base, "缩放工程"), b"not-an-imported-copy").unwrap();
        let third = write_local_project_bytes(&app, "缩放工程", "缩放工程", &fresh).unwrap();
        assert_eq!(third, "缩放工程-2");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn builtin_echo_assets_resolve_and_are_not_missing_in_relink() {
        let base = std::env::temp_dir().join(format!("mw-builtin-asset-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let frontend = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../frontend");
        let mut doc = kproject::sample_doc();
        doc.media = "主富文本 = RichText(sub_icon=['./assets/icon.png'])\n血条 = HPLabel(fg_path='./assets/heart.png',bg_path='./assets/heart_shape.png')".into();
        let app = Arc::new(App {
            frontend,
            projects: base.clone(),
            last: Mutex::new(Some(doc.clone())),
            preview: Default::default(),
            asset_roots: Mutex::new(vec![base.clone()]),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(Some(base.clone())),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });
        let resolved =
            asset_target(&app, "./assets/icon.png").expect("内置 ./assets/icon.png 应能解析");
        assert!(resolved.is_file());
        let chk = relink::check(&app);
        assert_eq!(
            chk["missing"].as_array().map(|a| a.len()),
            Some(0),
            "不应把内置图标判成缺失：{chk}"
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn emprojects_save_load_list_delete_and_legacy_fallback() {
        let base = std::env::temp_dir().join(format!("mw-emprojects-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let projects = base.join("projects");
        fs::create_dir_all(&projects).unwrap();
        let mut doc = kproject::sample_doc();
        doc.meta.name = "单文件工程".into();
        doc.rgl = "[KP]:单文件测试\n".into();

        let saved = save_project(&projects, "单文件工程", &doc).unwrap();
        let file = PathBuf::from(&saved);
        assert_eq!(file.file_name().unwrap().to_string_lossy(), "单文件工程.emprojects");
        assert!(file.is_file());
        assert!(!projects.join("单文件工程").exists());
        let raw_bytes = fs::read(&file).unwrap();
        assert!(raw_bytes.starts_with(EMPROJECT_MAGIC), "新工程应是压缩且带校验的 v3 容器");
        assert!(emproject_header(&raw_bytes).is_some(), "v3 头部应可不解压读取");
        assert_eq!(emproject_header(&raw_bytes).unwrap()["version"], 3);
        let plain_json = serde_json::to_string(&json!({"format":"emprojects","version":3,"project":emproject_shared(&doc),"doc":{"rgl":doc.rgl,"overrides":doc.overrides}})).unwrap();
        assert!(raw_bytes.len() < plain_json.len(), "压缩后应小于明文 JSON");
        let envelope: Value =
            serde_json::from_str(&decode_emproject_container(&raw_bytes).unwrap()).unwrap();
        assert_eq!(envelope["format"], "emprojects");
        assert_eq!(envelope["version"], 3);
        assert_eq!(envelope["encoding"], "gzip");
        assert_eq!(envelope["project"]["meta"]["name"], "单文件工程");
        assert_eq!(envelope["doc"]["rgl"], "[KP]:单文件测试\n");
        assert_eq!(load_project(&projects, "单文件工程").unwrap().rgl, doc.rgl);

        // 旧版明文 v1 工程仍可直接读取。
        let old_v1 = projects.join("旧版明文.emprojects");
        fs::write(
            &old_v1,
            serde_json::to_vec_pretty(&json!({"format":"emprojects","version":1,"doc":doc})).unwrap(),
        )
        .unwrap();
        assert_eq!(load_project(&projects, "旧版明文").unwrap().rgl, doc.rgl);
        let old_row = list_projects(&projects)
            .into_iter()
            .find(|v| v["name"] == "旧版明文")
            .expect("应列出旧版明文 .emprojects");
        assert_eq!(old_row["title"], "单文件工程");
        assert_eq!(old_row["hasScript"], true);

        let listed = list_projects(&projects);
        let row = listed
            .iter()
            .find(|v| v["name"] == "单文件工程")
            .expect("应列出 .emprojects");
        assert_eq!(row["format"], "emprojects");
        assert_eq!(row["file"], "单文件工程.emprojects");
        assert_eq!(row["title"], "单文件工程");
        assert_eq!(row["hasScript"], true);

        // 同名覆盖保存仍只用单个文件；MCP/新建副本不能覆盖已有文件。
        doc.rgl = "[KP]:覆盖保存\n".into();
        save_project(&projects, "单文件工程", &doc).unwrap();
        assert_eq!(load_project(&projects, "单文件工程").unwrap().rgl, doc.rgl);
        assert!(create_project(&projects, "新建副本", &doc).is_ok());
        let dup = create_project(&projects, "新建副本", &doc).unwrap_err();
        assert!(dup.contains("无法新建副本"), "{dup}");
        assert_eq!(load_project(&projects, "新建副本").unwrap().rgl, doc.rgl);

        // 旧版文件夹工程仍可列出和打开；同名时优先单文件，删除会同时清掉旧目录。
        let legacy = projects.join("旧版目录");
        fs::create_dir_all(&legacy).unwrap();
        fs::write(
            legacy.join("project.json"),
            serde_json::to_vec_pretty(&doc).unwrap(),
        )
        .unwrap();
        fs::write(legacy.join("script.rgl"), &doc.rgl).unwrap();
        let legacy_row = list_projects(&projects)
            .into_iter()
            .find(|v| v["name"] == "旧版目录")
            .expect("应列出旧版文件夹工程");
        assert_eq!(legacy_row["format"], "legacy");
        assert_eq!(load_project(&projects, "旧版目录").unwrap().rgl, doc.rgl);

        let same = projects.join("单文件工程");
        fs::create_dir_all(&same).unwrap();
        fs::write(same.join("project.json"), b"{}").unwrap();
        assert_eq!(
            list_projects(&projects)
                .iter()
                .filter(|v| v["name"] == "单文件工程")
                .count(),
            1,
            "同名文件和旧文件夹只应列出一项"
        );
        let app = Arc::new(App {
            frontend: base.clone(),
            projects: projects.clone(),
            last: Mutex::new(None),
            preview: Default::default(),
            asset_roots: Mutex::new(Vec::new()),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(None),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });
        let (status, _ct, body) = route_post(
            "/api/project/delete",
            json!({"name": "单文件工程"}),
            &app,
        );
        assert_eq!(status, 200, "{}", String::from_utf8_lossy(&body));
        assert!(!file.exists());
        assert!(!same.exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn emproject_v3_crc32_corruption_v2_compat_and_zip_bomb_guard() {
        assert_eq!(emproject_v3::crc32(b"123456789"), 0xCBF4_3926);

        let doc = kproject::sample_doc();
        let mut bytes = emproject_bytes(&doc).unwrap();
        assert!(bytes.starts_with(emproject_v3::MAGIC_V3));

        // 破坏头部 1 bit 必须报错
        let mut bad_hdr = bytes.clone();
        bad_hdr[emproject_v3::HEADER_PREFIX_V3] ^= 0x01;
        assert!(emproject_v3::decode_container(&bad_hdr)
            .unwrap_err()
            .contains("头部校验和"));
        assert!(emproject_v3::read_header_bytes(&bad_hdr).is_none());

        // 破坏正文 1 bit 必须报错，但头部仍可独立读取
        let last = bytes.len() - 1;
        let mut bad_body = bytes.clone();
        bad_body[last] ^= 0x01;
        assert!(emproject_v3::decode_container(&bad_body)
            .unwrap_err()
            .contains("正文校验和"));
        assert!(emproject_v3::read_header_bytes(&bad_body).is_some());

        // 伪造超大解压大小 U (> 128 MiB) 必须拒绝
        let huge = (emproject_v3::MAX_UNCOMPRESSED_BYTES as u64) + 1;
        bytes[24..32].copy_from_slice(&huge.to_le_bytes());
        assert!(emproject_v3::decode_container(&bytes)
            .unwrap_err()
            .contains("128 MiB"));

        // 手工构造旧版 EMPROJ2 容器，验证无损向后兼容与有界头部读取
        let base = std::env::temp_dir().join(format!("mw-emproj-v2compat-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let v2_header = serde_json::to_vec(&json!({
            "format": "emprojects", "version": 2, "encoding": "gzip",
            "title": "旧版V2工程", "hasScript": true
        }))
        .unwrap();
        let v2_payload = serde_json::to_vec(&json!({
            "format": "emprojects", "version": 2, "encoding": "gzip",
            "project": emproject_shared(&doc),
            "doc": { "rgl": "[KP]:来自V2\n", "overrides": doc.overrides }
        }))
        .unwrap();
        let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::new(6));
        enc.write_all(&v2_payload).unwrap();
        let gz = enc.finish().unwrap();
        let mut v2_bytes = Vec::new();
        v2_bytes.extend_from_slice(emproject_v3::MAGIC_V2);
        v2_bytes.extend_from_slice(&(v2_header.len() as u32).to_le_bytes());
        v2_bytes.extend_from_slice(&v2_header);
        v2_bytes.extend_from_slice(&gz);
        let v2_file = base.join("legacy_v2.emprojects");
        fs::write(&v2_file, &v2_bytes).unwrap();
        let (decoded, meta) = emproject_v3::decode_container(&v2_bytes).unwrap();
        assert_eq!(meta.version, 2);
        assert_eq!(meta.integrity, "legacy-no-checksum");
        assert!(decoded.contains("来自V2"));
        assert_eq!(
            emproject_v3::read_header_file(&v2_file).unwrap()["title"],
            "旧版V2工程"
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn emproject_v3_portable_auto_relink_across_tiers_and_fingerprint() {
        let base = std::env::temp_dir().join(format!("mw-emproj-v3-relink-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let src_dir = base.join("machine_a");
        let dst_dir = base.join("usb_stick");
        let projects = base.join("local_projects");
        fs::create_dir_all(src_dir.join("assets/bg")).unwrap();
        fs::create_dir_all(src_dir.join("assets/bgm")).unwrap();
        fs::create_dir_all(src_dir.join("assets/char")).unwrap();
        fs::create_dir_all(&projects).unwrap();

        let bg_bytes = b"PNG-MOCK-BG-UNIQUE-CONTENT-ALPHA-0001".to_vec();
        let bgm_bytes = b"MP3-MOCK-BGM-UNIQUE-CONTENT-BETA-0002".to_vec();
        let char_bytes = b"PNG-MOCK-CHAR-UNIQUE-CONTENT-GAMMA-0003".to_vec();
        let src_bg = src_dir.join("assets/bg/hall.png");
        let src_bgm = src_dir.join("assets/bgm/theme.mp3");
        let src_char = src_dir.join("assets/char/hero.png");
        fs::write(&src_bg, &bg_bytes).unwrap();
        fs::write(&src_bgm, &bgm_bytes).unwrap();
        fs::write(&src_char, &char_bytes).unwrap();

        let mut doc = kproject::sample_doc();
        doc.meta.name = "便携工程".into();
        doc.media = format!(
            "大厅背景 = Background(filepath='{}')\n主角立绘 = Animation(filepath='{}')\n",
            src_bg.to_string_lossy().replace('\\', "/"),
            src_char.to_string_lossy().replace('\\', "/")
        );
        doc.rgl = format!(
            "<BGM>:'{}'\n[KP]:欢迎回来\n",
            src_bgm.to_string_lossy().replace('\\', "/")
        );

        let v3_bytes = emproject_bytes_with_manifest(&doc, Some(&src_dir), None).unwrap();
        let src_proj = src_dir.join("便携工程.emprojects");
        fs::write(&src_proj, &v3_bytes).unwrap();

        // 模拟用户把工程带到另一台电脑/U 盘，并删掉原目录（绝对路径全部失效）
        fs::create_dir_all(dst_dir.join("assets/bg")).unwrap();
        fs::create_dir_all(dst_dir.join("renamed_audio")).unwrap();
        fs::create_dir_all(dst_dir.join("renamed_char")).unwrap();
        fs::write(dst_dir.join("assets/bg/hall.png"), &bg_bytes).unwrap(); // Tier 1: 相对路径
        fs::write(dst_dir.join("renamed_audio/theme.mp3"), &bgm_bytes).unwrap(); // Tier 2: 改目录名，同名唯一
        fs::write(dst_dir.join("renamed_char/hero_final_v2.png"), &char_bytes).unwrap(); // Tier 3: 改名 + 改目录
        let dst_proj = dst_dir.join("便携工程.emprojects");
        fs::write(&dst_proj, &v3_bytes).unwrap();
        fs::remove_dir_all(&src_dir).unwrap();

        let app = Arc::new(App {
            frontend: base.clone(),
            projects: projects.clone(),
            last: Mutex::new(None),
            preview: Default::default(),
            asset_roots: Mutex::new(Vec::new()),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(None),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });

        let res = open_emproject_path(&app, &dst_proj, None).unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(res["version"], 3);
        assert_eq!(res["portability"]["integrity"], "crc32-ok");
        assert_eq!(res["portability"]["assetsTotal"], 3, "{res}");
        assert_eq!(res["portability"]["online"], 3, "{res}");
        assert_eq!(res["portability"]["autoRelinked"], 3, "{res}");
        assert_eq!(res["portability"]["relinkedByName"], 1, "{res}");
        assert_eq!(res["portability"]["relinkedByFingerprint"], 1, "{res}");
        assert_eq!(res["portability"]["missing"], 0, "{res}");

        let opened_media = res["doc"]["media"].as_str().unwrap();
        let opened_rgl = res["doc"]["rgl"].as_str().unwrap();
        assert!(opened_media.contains("hall.png"), "{opened_media}");
        assert!(opened_media.contains("hero_final_v2.png"), "{opened_media}");
        assert!(opened_rgl.contains("renamed_audio/theme.mp3"), "{opened_rgl}");
        assert!(!opened_media.contains("machine_a"), "{opened_media}");
        assert!(!opened_rgl.contains("machine_a"), "{opened_rgl}");

        // 绝不改写用户 U 盘上的原 .emprojects
        assert_eq!(fs::read(&dst_proj).unwrap(), v3_bytes);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn emproject_v3_disambiguates_duplicate_basename_and_large_fingerprint() {
        let base = std::env::temp_dir().join(format!("mw-emproj-v3-dup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let src = base.join("src");
        let dst = base.join("dst");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(dst.join("folder_a")).unwrap();
        fs::create_dir_all(dst.join("folder_b")).unwrap();

        // > 256 KiB 文件确保触发三窗采样指纹路径，且改动中间字节会改变指纹
        let mut real_data = vec![0x42u8; 300 * 1024];
        real_data[150 * 1024] = 0x77;
        let mut decoy_data = vec![0x42u8; 300 * 1024];
        decoy_data[150 * 1024] = 0x99;
        let orig = src.join("bg.png");
        fs::write(&orig, &real_data).unwrap();
        let fp_real = emproject_v3::fast_fingerprint(&orig).unwrap();

        let decoy_file = dst.join("folder_a/bg.png");
        let target_file = dst.join("folder_b/bg.png");
        fs::write(&decoy_file, &decoy_data).unwrap();
        fs::write(&target_file, &real_data).unwrap();
        assert_ne!(
            fp_real.1,
            emproject_v3::fast_fingerprint(&decoy_file).unwrap().1
        );

        let mut doc = kproject::sample_doc();
        doc.media = format!(
            "背景 = Background(filepath='{}')\n",
            orig.to_string_lossy().replace('\\', "/")
        );
        let manifest = emproject_v3::build_asset_manifest(std::iter::once(&doc), Some(&src), None);
        fs::remove_dir_all(&src).unwrap();

        let mut bundle = ProjectBundle {
            doc,
            episode: String::new(),
            episodes: vec![],
            docs: std::collections::BTreeMap::new(),
            manifest: manifest.clone(),
        };
        let res = emproject_v3::auto_resolve_bundle(&mut bundle, &manifest, Some(&dst), true);
        assert_eq!(res.report.online, 1);
        assert_eq!(res.report.relinked_by_fingerprint, 1);
        assert!(bundle.doc.media.contains("folder_b/bg.png"), "{}", bundle.doc.media);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn video_list_hides_export_outputs_and_delete_removes_file_and_meta() {
        let base = std::env::temp_dir().join(format!("mw-video-list-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let projects = base.join("projects");
        fs::create_dir_all(projects.join(".moworkshop").join("videos")).unwrap();
        fs::create_dir_all(projects.join("成片")).unwrap();
        fs::write(projects.join(".moworkshop/videos/用户导入.mp4"), b"imported").unwrap();
        fs::write(projects.join("用户放入.mp4"), b"user").unwrap();
        fs::write(projects.join("成片/黑白蒙版-7ac2aef92b78.mp4"), b"export").unwrap();
        fs::write(projects.join("成片/成片-7ac2aef92b78.mp4"), b"export").unwrap();
        fs::write(projects.join("成片/成片-7ac2aef92b78.alpha.mp4"), b"export").unwrap();
        fs::write(projects.join("成片-0123456789ab.mp4"), b"export").unwrap();
        fs::write(projects.join("黑白蒙版-0123456789ab.mp4"), b"export").unwrap();
        fs::write(projects.join("黑白蒙版-0123456789ab.alpha.mp4"), b"export").unwrap();
        let app = Arc::new(App {
            frontend: base.clone(),
            projects: projects.clone(),
            last: Mutex::new(None),
            preview: Default::default(),
            asset_roots: Mutex::new(Vec::new()),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(Some(projects.clone())),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });
        let rows = list_videos(&app, 80);
        let paths: Vec<&str> = rows.iter().filter_map(|v| v["path"].as_str()).collect();
        assert!(paths.contains(&"@video/用户导入.mp4"), "{paths:?}");
        assert!(paths.contains(&"@/用户放入.mp4"), "{paths:?}");
        assert!(!paths.iter().any(|p| p.contains("成片") || p.contains("黑白蒙版")), "{paths:?}");
        assert!(is_exported_video_name("成片-7ac2aef92b78.mp4"));
        assert!(is_exported_video_name("黑白蒙版-7ac2aef92b78.alpha.mp4"));
        assert!(!is_exported_video_name("我的成片-7ac2aef92b78.mp4"));
        assert!(!is_exported_video_name("成片-7ac2.mp4"));

        fs::write(
            projects.join(".moworkshop/video_meta.json"),
            serde_json::to_vec(&json!({"@video/用户导入.mp4": {"key": "green"}})).unwrap(),
        )
        .unwrap();
        let (status, _, body) = route_post(
            "/api/perf/delete-video",
            json!({"path": "@video/用户导入.mp4"}),
            &app,
        );
        assert_eq!(status, 200, "{}", String::from_utf8_lossy(&body));
        assert!(!projects.join(".moworkshop/videos/用户导入.mp4").exists());
        let meta: Value = serde_json::from_str(
            &fs::read_to_string(projects.join(".moworkshop/video_meta.json")).unwrap(),
        )
        .unwrap();
        assert!(meta.get("@video/用户导入.mp4").is_none(), "{meta}");
        let (status2, _, _) = route_post(
            "/api/perf/delete-video",
            json!({"path": "@/用户放入.mp4"}),
            &app,
        );
        assert_eq!(status2, 200);
        assert!(!projects.join("用户放入.mp4").exists());
        let (status3, _, _) = route_post(
            "/api/perf/delete-video",
            json!({"path": "@/../escape.mp4"}),
            &app,
        );
        assert_eq!(status3, 400);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn perf_catalog_merges_builtin_items_and_user_overrides() {
        let base = std::env::temp_dir().join(format!("mw-builtin-perf-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let projects = base.join("projects");
        fs::create_dir_all(projects.join(".moworkshop")).unwrap();
        let builtins = perf::builtin_items();
        let arr = builtins.as_array().expect("内置预设/模板必须是数组");
        assert!(arr.len() >= 50, "内置预设/模板数量不足：{}", arr.len());
        let first_id = arr[0]["id"].as_str().unwrap().to_string();
        let other_id = arr[1]["id"].as_str().unwrap().to_string();
        fs::write(
            projects.join(".moworkshop/presets.json"),
            serde_json::to_vec(&json!({
                "version": 1,
                "items": [
                    {"id": first_id, "kind": "preset", "name": "用户覆盖", "effectId": "fx.mono", "params": {"amount": "0.5"}, "line": "<fx:fx.mono>:amount=(0.5,0.5)"},
                    {"id": "preset-user-1", "kind": "preset", "name": "我的预设", "effectId": "fx.mono", "params": {"amount": "1"}, "line": "<fx:fx.mono>:amount=(1,1)"}
                ]
            }))
            .unwrap(),
        )
        .unwrap();
        let app = Arc::new(App {
            frontend: base.clone(),
            projects: projects.clone(),
            last: Mutex::new(None),
            preview: Default::default(),
            asset_roots: Mutex::new(Vec::new()),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(None),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        });
        let items = catalog_items(&app);
        let ids: Vec<&str> = items.iter().filter_map(|x| x["id"].as_str()).collect();
        assert_eq!(ids.iter().filter(|x| **x == first_id).count(), 1, "用户覆盖必须只保留一项：{ids:?}");
        let over = items.iter().find(|x| x["id"] == first_id.as_str()).unwrap();
        assert_eq!(over["name"], "用户覆盖");
        assert!(over.get("builtIn").is_none(), "用户覆盖不应标记为内置：{over}");
        assert!(ids.contains(&"preset-user-1"));
        assert_eq!(ids.iter().filter(|x| **x == other_id).count(), 1);
        // 无法直接删除内置条目
        let (status, _, body) = route_post("/api/perf/delete", json!({"id": other_id}), &app);
        let res: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(status, 400, "{res}");
        assert_eq!(res["error"]["code"], "E_BUILTIN", "{res}");
        // 删除用户覆盖后内置版本回归
        let (status2, _, body2) = route_post("/api/perf/delete", json!({"id": first_id}), &app);
        let res2: Value = serde_json::from_slice(&body2).unwrap();
        assert_eq!(status2, 200, "{res2}");
        let restored = res2["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["id"] == first_id.as_str())
            .unwrap();
        assert_eq!(restored["builtIn"], true, "{restored}");
        // /api/perf/catalog 输出合并后条目（含内置 + 用户）
        let (st, _, cat_body) = route_get("/api/perf/catalog", &app);
        let cat: Value = serde_json::from_slice(&cat_body).unwrap();
        assert_eq!(st, 200, "{cat}");
        assert_eq!(
            cat["items"].as_array().unwrap().len(),
            arr.len() + 1,
            "catalog items 应合并内置与用户条目"
        );
        let _ = fs::remove_dir_all(&base);
    }
}
