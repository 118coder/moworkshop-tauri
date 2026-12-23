//! 打开/导入/检视工程文件（`.emprojects` / `.rgpj`）、登记素材根与生成打开响应。
use super::{
    canonical, clean_user_path, emproject_bundle_bytes, emproject_bundle_bytes_with_manifest,
    emproject_bytes_with_manifest, emproject_path, emproject_v3, kernel_build, kernel_summary,
    load_project_bundle_with_meta, media_links, parse_project_bundle, project_source_path, relink,
    rgpj, safe_name, write_emproject_atomic, App, ProjectBundle, ProjectDoc, RgpjState,
};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};


pub(crate) fn import_and_register(app: &App, path: &Path, episode: Option<&str>) -> Result<RgpjState, String> {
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

pub(crate) fn add_asset_root(app: &App, path: &Path) {
    if let Ok(mut guard) = app.asset_roots.lock() {
        let c = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        if !guard.iter().any(|x| x == &c) {
            guard.push(c);
        }
    }
}

/// 把媒体与引用里出现的绝对路径父目录加入本次工程可读白名单。
pub(crate) fn add_doc_asset_roots(app: &App, doc: &ProjectDoc) {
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

pub(crate) fn register_active_doc(app: &App, doc: &ProjectDoc, root: &Path) {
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

pub(crate) fn project_kind_name(bytes: &[u8], filename: &str) -> &'static str {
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

pub(crate) fn project_file_stem(filename: &str) -> String {
    let cleaned = clean_user_path(filename);
    Path::new(&cleaned)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

pub(crate) fn pick_bundle_episode(bundle: &ProjectBundle, want: Option<&str>) -> Result<String, String> {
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

pub(crate) fn bundle_episode_list(bundle: &ProjectBundle, chosen: &str) -> (String, Vec<String>) {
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
pub(crate) fn imported_echo_copy(bytes: &[u8]) -> bool {
    let Ok((text, _)) = emproject_v3::decode_container(bytes) else { return false; };
    let Ok(value) = serde_json::from_str::<Value>(&text) else { return false; };
    let meta = value.get("project").unwrap_or(&value).get("meta");
    let author = meta.and_then(|m| m.get("author")).and_then(Value::as_str).unwrap_or("");
    let describe = meta.and_then(|m| m.get("describe")).and_then(Value::as_str).unwrap_or("");
    author == "回声工坊工程" && describe.starts_with("从回声工坊工程导入")
}

/// 重新打开同名回声工程时刷新未改动的导入副本，避免旧副本（旧 scale/pos）遮蔽新读取的工程。
pub(crate) fn refresh_imported_local_copy(app: &App, hint: &str, bytes: &[u8]) -> bool {
    if !imported_echo_copy(bytes) { return false; }
    let cand = safe_name(hint);
    if cand.is_empty() || cand == "未命名工程" { return false; }
    let path = emproject_path(&app.projects, &cand);
    if !path.is_file() { return false; }
    let Ok(existing) = fs::read(&path) else { return false; };
    if existing == bytes || !imported_echo_copy(&existing) { return false; }
    write_emproject_atomic(&app.projects, &cand, bytes).is_ok()
}

pub(crate) fn write_local_project_bytes(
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
pub(crate) fn save_bundle_copy(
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

pub(crate) fn build_bundle_response(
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

pub(crate) fn open_local_bundle_response(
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

pub(crate) fn open_emproject_path(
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

pub(crate) fn inspect_project_path(path: &Path, episode: Option<&str>) -> Result<Value, String> {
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

pub(crate) fn open_project_path(app: &App, path: &Path, episode: Option<&str>) -> Result<Value, String> {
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
pub(crate) fn read_project_path(app: &App, path: &Path, episode: Option<&str>) -> Result<Value, String> {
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
pub(crate) fn open_project_bytes(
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
