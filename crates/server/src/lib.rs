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
mod asset_serve;
mod assistant_ops;
mod http_transport;
mod perf_support;
mod project_open;
mod project_store;
mod video_list;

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

pub(crate) use asset_serve::*;
pub(crate) use assistant_ops::*;
pub(crate) use http_transport::*;
pub(crate) use perf_support::*;
pub(crate) use project_open::*;
pub(crate) use project_store::*;
pub(crate) use video_list::*;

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

fn canonical(p: &Path) -> Option<PathBuf> {
    fs::canonicalize(p).ok()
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
        assert!(!paths.contains(&"@/用户放入.mp4"), "{paths:?}");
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
