//! HTTP 演出/音频/工程路由：演出台、音频处理、素材帧、对白与 MCP。
use super::super::super::*;

pub(crate) fn owns(path: &str) -> bool {
    matches!(path, "/api/perf/render" | "/api/perf/parse" | "/api/perf/save" | "/api/perf/delete" | "/api/perf/probe" | "/api/perf/rename-video" | "/api/perf/delete-video" | "/api/perf/video-key" | "/api/media/file-rename" | "/api/media/file-delete" | "/api/snippets" | "/api/project/save" | "/api/project/delete" | "/api/project/episodes" | "/api/fix" | "/api/audio/envelope" | "/api/audio/probe" | "/api/audio/convert" | "/api/asset/frames" | "/api/dialog/pick" | "/api/fs/list" | "/api/fs/preview" | "/api/mcp")
}

pub(crate) fn handle(
    path: &str,
    req: &Value,
    app: &App,
) -> (u16, &'static str, Vec<u8>) {
    match path {
        "/api/perf/render" => {
            // 效果 + 参数 → 一行剧本（演出台点「插入」时用；生成规则只在内核里有一份）
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let params = perf_params(req.get("params"));
            match perf::render_line(id, &params) {
                Ok(line) => {
                    json_ok(json!({ "ok": true, "line": line, "parsed": perf::parse_line(&line) }))
                }
                Err(e) => json_err(400, "E_PERF_RENDER", e),
            }
        },
        "/api/perf/parse" => {
            // 剧本行 → 效果 + 参数（检查器用）；不是演出指令的行为 null
            let lines: Vec<String> = req
                .get("lines")
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .or_else(|| {
                    req.get("line")
                        .and_then(|v| v.as_str())
                        .map(|s| vec![s.to_string()])
                })
                .unwrap_or_default();
            let items: Vec<Value> = lines
                .iter()
                .map(|l| perf::parse_line(l).unwrap_or(Value::Null))
                .collect();
            json_ok(json!({ "ok": true, "items": items }))
        },
        "/api/perf/save" => {
            let mut item = req.get("item").cloned().unwrap_or(Value::Null);
            if !item.is_object() {
                return json_err(400, "E_ARGS", "缺少要保存的内容");
            }
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if name.is_empty() {
                return json_err(400, "E_ARGS", "先给它起个名字");
            }
            if let Some(s) = item
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
            {
                item["name"] = Value::String(s.trim().to_string());
            }
            let kind = item
                .get("kind")
                .and_then(|v| v.as_str())
                .unwrap_or("preset")
                .to_string();
            if kind == "template" {
                let body = item
                    .get("line")
                    .and_then(Value::as_str)
                    .and_then(|s| s.strip_prefix("<compose>:"));
                if body.and_then(perf::composition).is_none() {
                    return json_err(400, "E_ARGS", "模板数据不完整");
                }
            } else if kind == "command" {
                let n = item
                    .get("lines")
                    .and_then(|v| v.as_array())
                    .map(|a| a.len())
                    .unwrap_or(0);
                if n == 0 {
                    return json_err(400, "E_ARGS", "指令里至少要有一行剧本");
                }
            } else if item
                .get("effectId")
                .and_then(|v| v.as_str())
                .map(perf::find)
                .is_none()
            {
                return json_err(400, "E_ARGS", "预设要对应效果目录里的一个效果");
            }
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| {
                    format!(
                        "{}-{}",
                        kind,
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_micros())
                            .unwrap_or(0)
                    )
                });
            item["id"] = Value::String(id.clone());
            item["kind"] = Value::String(kind);
            if item.get("createdAt").is_none() {
                item["createdAt"] = json!(std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0));
            }
            let mut items = load_presets(app);
            match items
                .iter_mut()
                .find(|x| x.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
            {
                Some(slot) => {
                    *slot = item.clone();
                }
                None => items.push(item.clone()),
            }
            match save_presets(app, &items) {
                Ok(()) => json_ok(json!({ "ok": true, "id": id, "items": catalog_items(app) })),
                Err(e) => json_err(500, "E_IO", format!("保存失败：{}", e)),
            }
        },
        "/api/perf/delete" => {
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let mut items = load_presets(app);
            if !items
                .iter()
                .any(|x| x.get("id").and_then(|v| v.as_str()) == Some(id))
                && builtin_item_exists(id)
            {
                return json_err(400, "E_BUILTIN", "内置预设/模板不能删除");
            }
            let before = items.len();
            items.retain(|x| x.get("id").and_then(|v| v.as_str()) != Some(id));
            match save_presets(app, &items) {
                Ok(()) => {
                    json_ok(json!({ "ok": true, "removed": before - items.len(), "items": catalog_items(app) }))
                }
                Err(e) => json_err(500, "E_IO", format!("删除失败：{}", e)),
            }
        },
        "/api/perf/rename-video" => {
            let path = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let name = req.get("newName").and_then(|v| v.as_str()).unwrap_or("");
            match video_store::rename(app, path, name) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_VIDEO_RENAME", e),
            }
        },
        "/api/perf/delete-video" => {
            let path = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            match video_store::delete(app, path) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_VIDEO_DELETE", e),
            }
        },
        "/api/perf/video-key" => match video_store::set_key(app, req) {
            Ok(v) => json_ok(v),
            Err(e) => json_err(400, "E_VIDEO_KEY", e),
        },
        // 专业素材库右键「重命名 / 删除」：只改工程内和上传库里的文件，外部原件不动
        "/api/media/file-rename" => {
            let path = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let name = req.get("newName").and_then(|v| v.as_str()).unwrap_or("");
            match asset_files::rename(app, path, name) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_ASSET_RENAME", e),
            }
        },
        "/api/media/file-delete" => {
            let path = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            match asset_files::delete(app, path) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_ASSET_DELETE", e),
            }
        },
        "/api/perf/probe" => {
            // 量一量视频多长（需要 ffprobe；没有就返回空，让界面按默认时长算）
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let fps = req
                .get("fps")
                .and_then(|v| v.as_f64())
                .filter(|f| *f > 0.0)
                .unwrap_or(30.0);
            let target = match asset_target(app, raw) {
                Ok(t) => t,
                Err((s, c, m)) => return json_err(s, c, m),
            };
            let probe = find_ffprobe();
            let seconds = probe.as_ref().and_then(|p| {
                krender::media_command(p)
                    .args([
                        "-v",
                        "error",
                        "-show_entries",
                        "format=duration",
                        "-of",
                        "default=nw=1:nk=1",
                    ])
                    .arg(&target)
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .and_then(|o| {
                        String::from_utf8_lossy(&o.stdout)
                            .trim()
                            .parse::<f64>()
                            .ok()
                    })
                    .filter(|s| *s > 0.0 && s.is_finite())
            });
            json_ok(json!({ "ok": true, "available": probe.is_some(),
                "seconds": seconds, "frames": seconds.map(|s| (s * fps).round() as u64) }))
        },
        "/api/snippets" => {
            // TAE 联想引擎（原版 GUI_Snippets.py）：before/after = 光标前/后的文本。
            // 返回命中的上下文类型与对应菜单；菜单选择仍由前端按上下文渲染。
            let before = req.get("before").and_then(|v| v.as_str()).unwrap_or("");
            let after = req.get("after").and_then(|v| v.as_str()).unwrap_or("");
            let kind = moworkshop_kernel::snippets::context_of(before, after);
            let key = kind.menu_key();
            let menu = match key {
                "command" => moworkshop_kernel::snippets::command_menu(),
                "set" => moworkshop_kernel::snippets::setting_menu(),
                "rich" => moworkshop_kernel::snippets::rich_menu(),
                "unrich" => moworkshop_kernel::snippets::unrich_menu(),
                "dot" => moworkshop_kernel::snippets::dot_menu(),
                "color" => moworkshop_kernel::snippets::color_menu(),
                "" => vec![],
                _ => moworkshop_kernel::snippets::value_menu_items(key),
            };
            json_ok(json!({ "ok": true, "context": key, "menu": menu }))
        },
        "/api/project/save" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let req_episode = req
                .get("episode")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let req_episodes: Vec<String> = req
                .get("episodes")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            let origin_path = req
                .get("originPath")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            // 原 .rgpj 所在目录：相对素材仍以它为基准重链，不依赖当前 current_root。
            let origin_root = (!origin_path.is_empty())
                .then(|| Path::new(&origin_path).parent())
                .flatten()
                .and_then(canonical);
            let projects_root = canonical(&app.projects);
            // 另存只调整副本的文件引用，不切换内存稿的根目录，也不改写导入的剧本。
            let doc = if let Some(src) = req["mediaSource"].as_str().filter(|p| !p.is_empty()) {
                let Some(root) = Path::new(src).parent().and_then(canonical) else {
                    return json_err(409, "E_CONFLICT", "素材来源已失效，请重新打开工程");
                };
                let before_root = app.current_root.lock().ok().and_then(|g| g.clone());
                let from_origin = origin_root.as_ref() == Some(&root);
                let in_projects = projects_root.as_ref() == Some(&root);
                // 打开 .rgpj 保存后，工程落到 projects/ 下的完整 .emprojects；切集读取会把
                // current_root 指向 projects。此时继续按原 .rgpj 作为素材来源保存是合法的，
                // 只要它仍是本次请求的 originPath（原稿被移动/删除后目录也仍可作为重链基准）。
                if before_root.as_ref() != Some(&root) && !from_origin && !in_projects {
                    return json_err(409, "E_CONFLICT", "工程来源已变化，请重新打开后再保存");
                }
                // 来自旧文件夹或 .rgpj 的相对素材一律转绝对路径；本机 projects 内单文件工程保持原样。
                let relink_root = origin_root
                    .clone()
                    .or_else(|| (!in_projects).then(|| root.clone()));
                if let Some(base) = relink_root {
                    let copy = match relink::linked_copy_at(app, &doc, Some(&base)) {
                        Ok(v) => v,
                        Err(e) => return json_err(400, "E_RELINK", e),
                    };
                    let after_root = app.current_root.lock().ok().and_then(|g| g.clone());
                    if after_root != before_root {
                        return json_err(409, "E_CONFLICT", "另存期间切换了工程，请重试");
                    }
                    copy
                } else {
                    doc
                }
            } else {
                doc
            };
            let file_path = emproject_path(&app.projects, name);
            let existing = file_path
                .is_file()
                .then(|| fs::read(&file_path).ok())
                .flatten()
                .and_then(|b| decode_emproject_container(&b).ok())
                .and_then(|t| parse_project_bundle(&t).ok());
            let bundle_mode = !req_episode.is_empty()
                || req.get("episodes").is_some()
                || !origin_path.is_empty()
                || existing.as_ref().is_some_and(|b| !b.docs.is_empty());
            if bundle_mode {
                let current_ep = if req_episode.is_empty() {
                    existing
                        .as_ref()
                        .map(|b| b.episode.clone())
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "剧本".to_string())
                } else {
                    req_episode.clone()
                };
                let mut docs = existing.as_ref().map(|b| b.docs.clone()).unwrap_or_default();
                let mut origin_eps: Vec<String> = Vec::new();
                // 仅在首次由 .rgpj 转换为 .emprojects 时回填原工程剧集；
                // 已存在的工程包以包内剧集为准，防止已删除剧集在自动保存时复活、顺序被覆盖。
                if existing.is_none() && !origin_path.is_empty() && Path::new(&origin_path).is_file() {
                    if let Ok(text) = fs::read_to_string(&origin_path) {
                        if let Ok(all) = rgpj::import_rgpj(&text, &origin_path, None) {
                            origin_eps = all.episodes.clone();
                            for ep_name in &origin_eps {
                                if docs.contains_key(ep_name) {
                                    continue;
                                }
                                if let Ok(imp) =
                                    rgpj::import_rgpj(&text, &origin_path, Some(ep_name))
                                {
                                    let converted = match origin_root.as_deref() {
                                        Some(base) => {
                                            relink::linked_copy_at(app, &imp.doc, Some(base))
                                        }
                                        None => relink::linked_copy(app, &imp.doc),
                                    }
                                    .unwrap_or(imp.doc);
                                    docs.insert(ep_name.clone(), converted);
                                }
                            }
                        }
                    }
                }
                docs.insert(current_ep.clone(), doc.clone());
                let mut order: Vec<String> = Vec::new();
                for ep_name in req_episodes
                    .iter()
                    .chain(existing.as_ref().map(|b| b.episodes.iter()).into_iter().flatten())
                    .chain(origin_eps.iter())
                {
                    if docs.contains_key(ep_name) && !order.iter().any(|x| x == ep_name) {
                        order.push(ep_name.clone());
                    }
                }
                for ep_name in docs.keys() {
                    if !order.iter().any(|x| x == ep_name) {
                        order.push(ep_name.clone());
                    }
                }
                return match save_project_bundle_with_manifest(
                    &app.projects,
                    name,
                    &doc,
                    &current_ep,
                    &order,
                    &docs,
                    origin_root.as_deref(),
                    existing.as_ref().map(|b| b.manifest.as_slice()),
                ) {
                    Ok(path) => {
                        for d in docs.values() {
                            relink::register(app, d);
                        }
                        json_ok(json!({
                            "ok": true, "path": path, "name": safe_name(name),
                            "episode": current_ep, "episodes": order, "bundle": true,
                        }))
                    }
                    Err(e) => json_err(400, "E_PROJECT", e),
                };
            }
            match save_project(&app.projects, name, &doc) {
                Ok(path) => json_ok(json!({ "ok": true, "path": path, "name": safe_name(name) })),
                Err(e) => json_err(400, "E_PROJECT", e),
            }
        },
        "/api/project/episodes" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
            if name.is_empty() {
                return json_err(400, "E_ARGS", "缺少工程名");
            }
            let action = req.get("action").and_then(|v| v.as_str()).unwrap_or("");
            if !matches!(action, "reorder" | "delete") {
                return json_err(400, "E_ARGS", "action 仅支持 reorder / delete");
            }
            let episode = req.get("episode").and_then(|v| v.as_str()).unwrap_or("");
            let order: Vec<String> = req
                .get("order")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            match update_project_bundle_episodes(&app.projects, name, action, episode, &order) {
                Ok((bundle, changed)) => {
                    if changed {
                        if let Err(e) = save_project_bundle_with_manifest(
                            &app.projects,
                            name,
                            &bundle.doc,
                            &bundle.episode,
                            &bundle.episodes,
                            &bundle.docs,
                            None,
                            Some(&bundle.manifest),
                        ) {
                            return json_err(400, "E_PROJECT", e);
                        }
                    }
                    json_ok(json!({
                        "ok": true, "name": safe_name(name),
                        "episodes": bundle.episodes, "changed": changed,
                        "removed": action == "delete" && changed,
                        "episode": bundle.episode,
                    }))
                }
                Err(e) => {
                    let (status, code) = if e.contains("至少保留") {
                        (400, "E_EPISODE")
                    } else if e.contains("不存在") {
                        (404, "E_PROJECT_404")
                    } else {
                        (400, "E_PROJECT")
                    };
                    json_err(status, code, e)
                }
            }
        },
        "/api/project/delete" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let file = emproject_path(&app.projects, name);
            let folder = app.projects.join(safe_name(name));
            let mut removed = false;
            if file.is_file() {
                if let Err(e) = fs::remove_file(&file) {
                    return json_err(500, "E_IO", format!("删除工程失败：{e}"));
                }
                removed = true;
            }
            if folder.is_dir() {
                if let Err(e) = fs::remove_dir_all(&folder) {
                    return json_err(500, "E_IO", format!("删除旧版工程目录失败：{e}"));
                }
                removed = true;
            }
            if removed {
                json_ok(json!({ "ok": true }))
            } else {
                json_err(404, "E_PROJECT_404", "工程不存在")
            }
        },
        "/api/fix" => {
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let b = kernel_build(&doc);
            json_ok(
                json!({ "ok": b.diagnostics.errors.is_empty(), "summary": kernel_summary(&b), "diagnostics": b.diagnostics }),
            )
        },
        "/api/audio/envelope" => {
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let fps = req.get("fps").and_then(|v| v.as_u64()).unwrap_or(30).max(1) as f64;
            let tick = req.get("tick").and_then(|v| v.as_u64()).unwrap_or(1).max(1) as f64;
            match asset_target(app, raw) {
                Ok(canon) => match audio_ops::decode_audio_file(&canon) {
                    Ok(pcm) => {
                        let env = audio_ops::dbfs_envelope(&pcm, (fps / tick).max(1.0));
                        let duration = pcm.mono.len() as f64 / pcm.sample_rate.max(1) as f64;
                        json_ok(
                            json!({ "ok": true, "envelope": env, "duration": duration, "fps": fps, "tick": tick }),
                        )
                    }
                    Err(e) => json_err(400, "E_AUDIO_DECODE", e),
                },
                Err((status, code, msg)) => json_err(status, code, msg),
            }
        },
        "/api/audio/probe" => {
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            match asset_target(app, raw) {
                Ok(canon) => match audio_ops::probe_audio_json(&canon) {
                    Ok(v) => json_ok(v),
                    Err(e) => json_err(400, "E_AUDIO_PROBE", e),
                },
                Err((status, code, msg)) => json_err(status, code, msg),
            }
        },
        "/api/audio/convert" => {
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let fmt = req.get("format").and_then(|v| v.as_str()).unwrap_or("wav");
            match asset_target(app, raw) {
                Ok(canon) => match audio_ops::convert_audio_file(&canon, fmt) {
                    Ok((dst, duration)) => {
                        if let Some(c) = canonical(&dst) {
                            if let Ok(mut sf) = app.source_files.lock() {
                                sf.insert(c);
                            }
                        }
                        let root_opt = app.current_root.lock().ok().and_then(|g| g.clone());
                        let rel = root_opt
                            .as_ref()
                            .and_then(|r| dst.strip_prefix(r).ok())
                            .map(|p| format!("@/{}", p.to_string_lossy().replace('\\', "/")))
                            .unwrap_or_else(|| dst.to_string_lossy().replace('\\', "/"));
                        json_ok(json!({
                            "ok": true,
                            "path": dst.to_string_lossy().replace('\\', "/"),
                            "relativePath": rel,
                            "duration": duration,
                            "format": fmt,
                        }))
                    }
                    Err(e) => json_err(400, "E_AUDIO_CONVERT", e),
                },
                Err((status, code, msg)) => json_err(status, code, msg),
            }
        },
        "/api/asset/frames" => {
            let raw = req.get("path").and_then(|v| v.as_str()).unwrap_or("");
            if has_wildcard(raw) {
                match resolve_wildcard_files(app, raw) {
                    Ok(files) => {
                        let raw_paths: Vec<String> = files
                            .iter()
                            .map(|p| p.to_string_lossy().replace('\\', "/"))
                            .collect();
                        json_ok(
                            json!({ "ok": true, "frames": raw_paths, "count": raw_paths.len() }),
                        )
                    }
                    Err(e) => json_err(400, "E_GLOB", e),
                }
            } else {
                match asset_target(app, raw) {
                    Ok(canon) => {
                        let p = canon.to_string_lossy().replace('\\', "/");
                        json_ok(json!({ "ok": true, "frames": [p], "count": 1 }))
                    }
                    Err((status, code, msg)) => json_err(status, code, msg),
                }
            }
        },
        "/api/dialog/pick" => match dialog::pick(req) {
            Ok(v) => json_ok(v),
            Err(e) => json_err(500, "E_DIALOG", e),
        },
        "/api/fs/list" => match explorer::list(req, app) {
            Ok(v) => json_ok(v),
            Err(e) => json_err(400, "E_FS", e),
        },
        "/api/fs/preview" => match explorer::preview(req) {
            Ok(v) => json_ok(v),
            Err(e) => json_err(400, "E_FS", e),
        },
        "/api/mcp" => json_ok(mcp_handle(req.clone(), app)),
        _ => json_err(404, "E_API_404", "未知接口"),
    }
}
