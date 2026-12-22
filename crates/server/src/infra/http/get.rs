//! HTTP GET 路由：健康检查、启动数据、工程/素材/媒体读取与前端静态文件服务。
use super::super::super::*;

pub(crate) fn route_get(raw_path: &str, app: &App) -> (u16, &'static str, Vec<u8>) {
    let (path, query) = match raw_path.split_once('?') {
        Some((p, q)) => (p, q),
        None => (raw_path, ""),
    };
    if path == "/api/health" {
        let secs = app.started.elapsed().as_secs();
        return json_ok(
            json!({ "ok": true, "app": APP_NAME, "version": APP_VERSION, "uptimeSec": secs }),
        );
    }
    if path == "/api/ffmpeg" {
        let found = krender::find_ffmpeg();
        let probe = query.split('&').any(|p| p == "probe=1" || p == "probe=true");
        let gpu = if probe {
            found.as_deref().map(movie::probe_gpu_summary)
        } else {
            None
        };
        let mut payload = json!({
            "ok": true,
            "available": found.is_some(),
            "path": found.map(|p| p.to_string_lossy().to_string()).unwrap_or_default()
        });
        if let Some(info) = gpu {
            payload["gpu"] = info;
        }
        return json_ok(payload);
    }
    if path == "/api/media" {
        // 回声工坊风格素材编辑器用：返回全部媒体对象（含类型与参数）
        let doc = app
            .last
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(kproject::sample_doc);
        let media = moworkshop_kernel::media::parse_media_def(&doc.media).unwrap_or_default();
        return json_ok(json!({ "ok": true, "count": media.len(), "media": media }));
    }
    if path == "/api/media/check" {
        // 官方 GUI_FileManager.check_project_media_exist 的服务端对应：
        // 逐个媒体检查 filepath / fontfile 是否真实存在，返回脱机清单。
        return json_ok(relink::check(app));
    }
    if path == "/api/media/scan" {
        // 官方 RelocateFile.search_file_by_browse 的服务端对应：
        // 在用户选择的目录里递归按文件名匹配待重定位素材。
        let dir = query
            .split('&')
            .find_map(|p| p.strip_prefix("dir="))
            .map(url_decode)
            .unwrap_or_default();
        let names = query
            .split('&')
            .find_map(|p| p.strip_prefix("names="))
            .map(url_decode)
            .map(|s| {
                s.split('|')
                    .filter(|x| !x.is_empty())
                    .map(|x| x.to_string())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        return json_ok(relink::legacy_scan(app, &dir, &names));
    }
    if path == "/api/media/export" {
        // Parity 验收用：把当前工程 media 文本「解析后再导出」，返回原版规则的规范文本。
        let doc = app
            .last
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(kproject::sample_doc);
        let (objs, _diag) = kmedia::parse_media_def_with_diags(&doc.media);
        let text = kmedia::export_media_def(&objs);
        return (200, "text/plain; charset=utf-8", text.into_bytes());
    }
    if path == "/api/pack/download" {
        // 下载已打包的工程 zip；name 为压缩包文件名（可带中文，已 URL 编码）
        let name = query
            .split('&')
            .find_map(|kv| kv.strip_prefix("name="))
            .map(url_decode)
            .unwrap_or_default();
        if name.is_empty() || name.contains("..") || name.contains('/') || name.contains('\\') {
            return json_err(400, "E_ARGS", "文件名不合法");
        }
        let f = app.projects.join(name);
        if !f.is_file() {
            return json_err(404, "E_NOT_FOUND", "压缩包不存在，请先执行打包");
        }
        return serve_file(&f);
    }
    if path == "/api/bootstrap" {
        let doc = app
            .last
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(kproject::sample_doc);
        let b = kernel_build(&doc);
        let projects = list_projects(&app.projects);
        let state = app.rgpj.lock().ok().and_then(|g| g.clone());
        return json_ok(json!({
            "ok": true,
            "doc": doc,
            "catalog": kernel_catalog(),
            "diagnostics": b.diagnostics,
            "summary": kernel_summary(&b),
            "server": { "app": APP_NAME, "version": APP_VERSION, "api": 3, "soundHeaders": true, "projectsDir": app.projects.to_string_lossy() },
            "projects": projects,
            "source": state.as_ref().map(|s| json!({
                "kind": "rgpj", "path": s.source_path, "episode": s.episode, "episodes": s.episodes
            })),
            "episodes": state.map(|s| s.episodes).unwrap_or_default(),
        }));
    }
    if path == "/api/asset" {
        let raw = query
            .split('&')
            .find_map(|p| p.strip_prefix("path="))
            .unwrap_or("");
        let decoded = url_decode(raw);
        return serve_asset(app, &decoded);
    }
    if path == "/api/episodes" {
        let state = app.rgpj.lock().ok().and_then(|g| g.clone());
        return json_ok(
            json!({ "ok": true, "episodes": state.as_ref().map(|s| s.episodes.clone()).unwrap_or_default(), "current": state.map(|s| s.episode) }),
        );
    }
    if path == "/api/projects" {
        return match smart::files(&app.projects) {
            Ok(files) => json_ok(
                json!({ "ok": true, "projects": list_projects(&app.projects),"rgpj":files }),
            ),
            Err(e) => json_err(400, "E_LIBRARY", e),
        };
    }
    if path == "/api/project/load" {
        let name = query
            .split('&')
            .find_map(|p| p.strip_prefix("name="))
            .unwrap_or("");
        let name = url_decode(name);
        let wanted_episode = query
            .split('&')
            .find_map(|p| p.strip_prefix("episode="))
            .map(url_decode)
            .filter(|s| !s.is_empty());
        let read_only = query.split('&').any(|p| p == "readOnly=1" || p == "readOnly=true");
        return match load_project_bundle(&app.projects, &name, wanted_episode.as_deref()) {
            Ok(bundle) => {
                let doc = bundle.doc.clone();
                let (root, source) = project_source_path(&app.projects, &name);
                if let Some(root) = canonical(&root) {
                    relink::register(app, &doc);
                    for d in bundle.docs.values() {
                        relink::register(app, d);
                    }
                    if !read_only {
                        if let Ok(mut cur) = app.current_root.lock() {
                            *cur = Some(root.clone());
                        }
                    }
                    if let Ok(mut roots) = app.asset_roots.lock() {
                        if !roots.contains(&root) {
                            roots.push(root);
                        }
                    }
                }
                json_ok(json!({
                    "ok": true, "doc": doc, "name": name, "mediaSource": source,
                    "episode": bundle.episode, "episodes": bundle.episodes,
                    "bundle": !bundle.docs.is_empty(),
                }))
            }
            Err(e) => json_err(404, "E_PROJECT_404", e),
        };
    }
    if path == "/api/catalog" {
        return json_ok(json!({ "ok": true, "catalog": kernel_catalog() }));
    }
    if path == "/api/perf/videos" {
        // 工程目录里现成的视频文件：演出台 / 专业模式选视频时列出来
        return json_ok(json!({ "ok": true, "videos": list_videos(app, 80) }));
    }
    if path == "/api/perf/catalog" {
        // 演出台用的整份效果目录（每个效果带「占多少帧、等不等」）+ 内置指令 + 内置/用户预设与模板
        let cat = perf::catalog_json();
        return json_ok(
            json!({ "ok": true, "groups": cat["groups"], "effects": cat["effects"],
            "commands": perf::builtin_commands(), "items": catalog_items(app) }),
        );
    }
    if path == "/api/sample" {
        return json_ok(json!({ "ok": true, "doc": kproject::sample_doc() }));
    }
    if path == "/api/mcp/tools" {
        return json_ok(json!({ "ok": true, "tools": mcp_tools() }));
    }
    if path == "/" || path == "/index.html" {
        return serve_file(&app.frontend.join("index.html"));
    }
    let rel = path.trim_start_matches('/');
    let candidate = app.frontend.join(rel);
    match canonical(&candidate) {
        Some(p)
            if p.starts_with(canonical(&app.frontend).unwrap_or_else(|| app.frontend.clone())) =>
        {
            serve_file(&p)
        }
        _ => (404, "text/plain; charset=utf-8", b"404 Not Found".to_vec()),
    }
}
