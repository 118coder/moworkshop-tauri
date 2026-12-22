//! HTTP 工坊/工程路由：工坊作品、导入、RGPJ 打开保存、重命名与助手。
use super::super::super::*;

pub(crate) fn owns(path: &str) -> bool {
    matches!(path, "/api/workshop/list" | "/api/workshop/publish" | "/api/workshop/apply" | "/api/workshop/delete" | "/api/import" | "/api/remap" | "/api/assistant" | "/api/rgpj/open" | "/api/rgpj/save" | "/api/rgpj/episodes" | "/api/project/open-bytes" | "/api/rename")
}

pub(crate) fn handle(
    path: &str,
    req: &Value,
    app: &App,
) -> (u16, &'static str, Vec<u8>) {
    match path {
        "/api/workshop/list" => {
            let extra = req
                .get("workshopPath")
                .and_then(|v| v.as_str())
                .map(clean_user_path)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from);
            json_ok(workshop::list_with_extra(&app.projects, extra.as_deref()))
        },
        "/api/workshop/publish" => {
            let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let meta = req.get("meta").cloned().unwrap_or(json!({}));
            match workshop::publish(&app.projects, name, &doc, &meta) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_WORKSHOP", e),
            }
        },
        "/api/workshop/apply" => {
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            let extra = req
                .get("workshopPath")
                .and_then(|v| v.as_str())
                .map(clean_user_path)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from);
            match workshop::apply_with_extra(&app.projects, id, extra.as_deref()) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(404, "E_WORKSHOP", e),
            }
        },
        "/api/workshop/delete" => {
            let id = req.get("id").and_then(|v| v.as_str()).unwrap_or("");
            match workshop::remove(&app.projects, id) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_WORKSHOP", e),
            }
        },
        "/api/import" => {
            let kind = req.get("kind").and_then(|v| v.as_str()).unwrap_or("echo");
            if kind == "xlsx" {
                use base64::Engine;
                let b64 = req.get("data").and_then(|v| v.as_str()).unwrap_or("");
                let bytes = match base64::engine::general_purpose::STANDARD.decode(b64) {
                    Ok(b) => b,
                    Err(_) => return json_err(400, "E_B64", "xlsx 数据不是合法 base64"),
                };
                return match xlsx::xlsx_to_char_tsv(&bytes) {
                    Ok(tsv) => {
                        let ct = moworkshop_kernel::media::parse_char_table_tsv(&tsv);
                        let names = ct
                            .as_ref()
                            .map(|c| {
                                c.rows
                                    .iter()
                                    .map(|r| r.name.clone())
                                    .collect::<std::collections::BTreeSet<_>>()
                            })
                            .unwrap_or_default();
                        json_ok(
                            json!({ "ok": true, "chars": tsv, "charRows": names.len(), "charNames": names }),
                        )
                    }
                    Err(e) => json_err(400, "E_XLSX", e),
                };
            }
            if kind == "log" {
                let text = req.get("text").and_then(|v| v.as_str()).unwrap_or("");
                let fmt = req.get("format").and_then(|v| v.as_str()).unwrap_or("auto");
                let Some(f) = importer::LogFormat::from_key(fmt) else {
                    return json_err(400, "E_IMPORT", "无法识别日志格式");
                };
                return match importer::parse_story(text, f) {
                    Ok(story) => {
                        let lines = story.lines;
                        let mut speakers: Vec<String> =
                            lines.iter().map(|l| l.speaker.clone()).collect();
                        speakers.sort();
                        speakers.dedup();
                        json_ok(
                            json!({ "ok": true, "format":story.format.key(), "warnings":story.warnings,"lines": lines.len(), "speakers": speakers,
                            "rgl": importer::to_rgl(&lines), "chars": importer::to_char_table(&lines) }),
                        )
                    }
                    Err(e) => json_err(400, &e.code, e.message),
                };
            }
            let media = req.get("media").and_then(|v| v.as_str()).unwrap_or("");
            let chars = req.get("chars").and_then(|v| v.as_str()).unwrap_or("");
            // 「# [摸工坊扩展] xxx」是摸工坊导出时给回声工坊留的注释，这里自动还原成演出指令
            let (rgl, restored, line_settings) = match kexport::restore_doc_script(
                req.get("rgl").and_then(|v| v.as_str()).unwrap_or(""),
            ) {
                Ok(data) => data,
                Err(e) => return json_err(422, "E_LINE_METADATA", e),
            };
            let (m, dm) = moworkshop_kernel::media::parse_media_def_with_diags(media);
            let ct = moworkshop_kernel::media::parse_char_table_tsv(chars);
            let (st, ds) = syntax::parse_rgl_with_diags(&rgl);
            let mut errors = dm.errors.clone();
            errors.extend(ds.errors.clone());
            json_ok(json!({ "ok": true,
                "restored": restored, "lineSettings":line_settings,
                "mediaCount": m.len(),
                "mediaTypes": m.iter().map(|x| x.media_type.clone()).collect::<std::collections::BTreeSet<_>>(),
                "charRows": ct.as_ref().map(|c| c.rows.len()).unwrap_or(0),
                "charNames": ct.as_ref().map(|c| c.rows.iter().map(|r| r.name.clone()).collect::<std::collections::BTreeSet<_>>()).unwrap_or_default(),
                "scriptLines": st.len(),
                "warnings": dm.warnings.iter().chain(ds.warnings.iter()).collect::<Vec<_>>(),
                "errors": errors,
                "media": media, "chars": chars, "rgl": rgl,
            }))
        },
        "/api/remap" => {
            let old = req.get("oldRgl").and_then(|v| v.as_str()).unwrap_or("");
            let new = req.get("newRgl").and_then(|v| v.as_str()).unwrap_or("");
            let ov: Overrides =
                serde_json::from_value(req.get("overrides").cloned().unwrap_or(Value::Null))
                    .unwrap_or_default();
            json_ok(json!({ "ok": true, "overrides": kproject::remap_overrides(old, new, &ov) }))
        },
        "/api/assistant" => {
            let msg = req.get("message").and_then(|v| v.as_str()).unwrap_or("");
            let doc: ProjectDoc =
                serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null))
                    .unwrap_or_default();
            let line = req.get("line").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            json_ok(assistant(msg, &doc, line))
        },
        "/api/rgpj/open" => {
            let path = match req.get("path").and_then(|v| v.as_str()) {
                Some(raw) => match resolve_rgpj_path(raw) {
                    Ok(Some(p)) => p,
                    Ok(None) => {
                        return json_err(400, "E_NO_PATH", "请提供工程文件路径（.emprojects / .rgpj）")
                    }
                    Err(e) => return json_err(400, "E_RGPJ", e),
                },
                None => match app
                    .rgpj
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .map(|s| PathBuf::from(s.source_path))
                {
                    Some(p) => p,
                    None => {
                        return json_err(400, "E_NO_PATH", "请提供工程文件路径（.emprojects / .rgpj）")
                    }
                },
            };
            let ep = req
                .get("episode")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if req["inspectOnly"] == true {
                return match inspect_project_path(&path, ep) {
                    Ok(v) => json_ok(v),
                    Err(e) => json_err(400, "E_RGPJ", e),
                };
            }
            if req["readOnly"] == true {
                return match read_project_path(app, &path, ep) {
                    Ok(v) => json_ok(v),
                    Err(e) => json_err(400, "E_RGPJ", e),
                };
            }
            match open_project_path(app, &path, ep) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_RGPJ", e),
            }
        },
        "/api/project/open-bytes" => {
            use base64::Engine;
            let filename = req
                .get("filename")
                .and_then(|v| v.as_str())
                .unwrap_or("工程");
            let b64 = req.get("data").and_then(|v| v.as_str()).unwrap_or("");
            if b64.is_empty() {
                return json_err(400, "E_ARGS", "缺少工程文件内容");
            }
            if b64.len() > 256 * 1024 * 1024 {
                return json_err(400, "E_SIZE", "工程文件过大，无法直接拖入打开");
            }
            let bytes = match base64::engine::general_purpose::STANDARD.decode(b64) {
                Ok(b) => b,
                Err(_) => return json_err(400, "E_B64", "工程文件数据不是合法 base64"),
            };
            let episode = req
                .get("episode")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let inspect_only = req["inspectOnly"] == true;
            match open_project_bytes(app, filename, &bytes, episode, inspect_only) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(400, "E_PROJECT", e),
            }
        },
        "/api/rgpj/save" => {
            // 写回 .rgpj（原版 RplGenProJect.dump_json + backup_file 的等价实现）。
            // 只替换本集的 logfile 与全局 config/mediadef/chartab，其它集原样保留。
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let state = app.rgpj.lock().ok().and_then(|g| g.clone());
            let src = req
                .get("path")
                .and_then(|v| v.as_str())
                .map(clean_user_path)
                .filter(|s| !s.is_empty())
                .or_else(|| state.as_ref().map(|s| s.source_path.clone()))
                .unwrap_or_default();
            if src.is_empty() {
                return json_err(
                    400,
                    "E_NO_RGPJ",
                    "当前工程不是从 .rgpj 打开的，没有可写回的原文件路径",
                );
            }
            let path = PathBuf::from(&src);
            if !path.is_file() {
                return json_err(404, "E_RGPJ_404", format!("原 .rgpj 不存在：{}", src));
            }
            let base_text = match fs::read_to_string(&path) {
                Ok(t) => t,
                Err(e) => return json_err(500, "E_IO", format!("读原工程失败：{}", e)),
            };
            let base = match rgpj::parse_rgpj_value(&base_text) {
                Ok(v) => v,
                Err(e) => return json_err(400, "E_RGPJ", e),
            };
            let episode = req
                .get("episode")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| state.as_ref().map(|s| s.episode.clone()))
                .unwrap_or_else(|| "剧本".to_string());
            if req["createOnly"] == true && base["logfile"].get(&episode).is_some() {
                return json_err(
                    409,
                    "E_EPISODE_EXISTS",
                    "磁盘里已经有同名剧集，请重新打开或改名，不会覆盖已有内容",
                );
            }
            let text = match rgpj::export_rgpj(&doc, Some(&base), &episode) {
                Ok(t) => t,
                Err(e) => return json_err(422, "E_RGPJ_EXPORT", e),
            };
            // 先备份再覆盖（原版顺序），备份失败直接中止，绝不冒险写坏原文件
            let stamp = local_stamp();
            let backup = match rgpj::backup_rgpj(&path, &doc.meta.name, &stamp) {
                Ok(p) => p,
                Err(e) => return json_err(500, "E_BACKUP", format!("备份失败，已中止写回：{}", e)),
            };
            let tmp = path.with_extension("rgpj.tmp");
            if let Err(e) = fs::write(&tmp, text.as_bytes()) {
                let _ = fs::remove_file(&tmp);
                return json_err(500, "E_IO", format!("写临时文件失败：{}", e));
            }
            if let Err(e) = fs::rename(&tmp, &path) {
                let _ = fs::remove_file(&tmp);
                return json_err(500, "E_IO", format!("替换原工程失败：{}", e));
            }
            json_ok(json!({
                "ok": true,
                "path": path.to_string_lossy(),
                "backup": backup.to_string_lossy(),
                "episode": episode,
                "bytes": text.len(),
                "episodes": state.map(|s| s.episodes).unwrap_or_default(),
            }))
        },
        "/api/rgpj/episodes" => {
            // 剧本文件列表：调整显示顺序 / 删除整集；改原 .rgpj 前先备份，写入临时文件后原子替换。
            let action = req.get("action").and_then(|v| v.as_str()).unwrap_or("");
            if !matches!(action, "reorder" | "delete") {
                return json_err(400, "E_ARGS", "action 仅支持 reorder / delete");
            }
            let state = app.rgpj.lock().ok().and_then(|g| g.clone());
            let src = req
                .get("path")
                .and_then(|v| v.as_str())
                .map(clean_user_path)
                .filter(|s| !s.is_empty())
                .or_else(|| state.as_ref().map(|s| s.source_path.clone()))
                .unwrap_or_default();
            if src.is_empty() {
                return json_err(400, "E_NO_RGPJ", "当前工程不是从 .rgpj 打开的，没有可修改的剧本文件");
            }
            let path = PathBuf::from(&src);
            if !path.is_file() {
                return json_err(404, "E_RGPJ_404", format!("原 .rgpj 不存在：{}", src));
            }
            let base_text = match fs::read_to_string(&path) {
                Ok(t) => t,
                Err(e) => return json_err(500, "E_IO", format!("读原工程失败：{}", e)),
            };
            let requested_episode = req
                .get("episode")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let (text, episodes, removed) = match action {
                "reorder" => {
                    let order: Vec<String> = req
                        .get("order")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|v| v.as_str().map(str::to_string))
                                .collect()
                        })
                        .unwrap_or_default();
                    if order.is_empty() {
                        return json_err(400, "E_ARGS", "缺少 order 剧集顺序");
                    }
                    match rgpj::reorder_episodes(&base_text, &order) {
                        Ok((text, episodes)) => (text, episodes, false),
                        Err(e) => return json_err(400, "E_RGPJ", e),
                    }
                }
                _ => {
                    if requested_episode.is_empty() {
                        return json_err(400, "E_ARGS", "缺少 episode 剧集名");
                    }
                    match rgpj::delete_episode(&base_text, &requested_episode) {
                        Ok((text, episodes, removed)) => (text, episodes, removed),
                        Err(e) => {
                            let code = if e.contains("至少保留") {
                                "E_EPISODE"
                            } else {
                                "E_RGPJ"
                            };
                            return json_err(400, code, e);
                        }
                    }
                }
            };
            let changed = text != base_text;
            let mut backup = String::new();
            if changed {
                let name = rgpj::parse_rgpj_value(&base_text)
                    .ok()
                    .and_then(|v| {
                        v.pointer("/config/Name")
                            .and_then(|x| x.as_str())
                            .map(str::to_string)
                    })
                    .unwrap_or_else(|| {
                        path.file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or("工程")
                            .to_string()
                    });
                let stamp = local_stamp();
                let backup_path = match rgpj::backup_rgpj(&path, &name, &stamp) {
                    Ok(p) => p,
                    Err(e) => {
                        return json_err(
                            500,
                            "E_BACKUP",
                            format!("备份失败，已中止修改：{}", e),
                        )
                    }
                };
                let tmp = path.with_extension("rgpj.tmp");
                if let Err(e) = fs::write(&tmp, text.as_bytes()) {
                    let _ = fs::remove_file(&tmp);
                    return json_err(500, "E_IO", format!("写临时文件失败：{}", e));
                }
                if let Err(e) = fs::rename(&tmp, &path) {
                    let _ = fs::remove_file(&tmp);
                    return json_err(500, "E_IO", format!("替换原工程失败：{}", e));
                }
                backup = backup_path.to_string_lossy().to_string();
                let explicit_path = req
                    .get("path")
                    .and_then(|v| v.as_str())
                    .map(clean_user_path)
                    .filter(|s| !s.is_empty());
                if let Ok(mut guard) = app.rgpj.lock() {
                    if let Some(st) = guard.as_mut() {
                        let same_file = explicit_path
                            .as_deref()
                            .is_none_or(|p| p.eq_ignore_ascii_case(&st.source_path) || canonical(Path::new(p)) == canonical(Path::new(&st.source_path)));
                        if same_file {
                            st.episodes = episodes.clone();
                            if action == "delete"
                                && st.episode == requested_episode
                                && !episodes.contains(&st.episode)
                            {
                                st.episode = episodes.first().cloned().unwrap_or_default();
                            }
                        }
                    }
                }
            }
            json_ok(json!({
                "ok": true,
                "path": path.to_string_lossy(),
                "backup": backup,
                "episodes": episodes,
                "changed": changed,
                "removed": removed,
                "episode": requested_episode,
            }))
        },
        "/api/rename" => {
            // 更名广播（原版 Boardcast.py）：Rust 内核是唯一实现，前端不再本地做字符串替换。
            // kind = media / character / subtype / target；返回规范化后的三段文本与计数。
            let mut doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let kind = req.get("kind").and_then(|v| v.as_str()).unwrap_or("media");
            let old = req.get("old").and_then(|v| v.as_str()).unwrap_or("");
            let new = req.get("new").and_then(|v| v.as_str()).unwrap_or("");
            let media_type = req.get("mediaType").and_then(|v| v.as_str()).unwrap_or("");
            let char_name = req.get("charName").and_then(|v| v.as_str()).unwrap_or("");
            if old.is_empty() {
                return json_err(400, "E_ARGS", "缺少 old（旧名字）");
            }
            if new.is_empty() {
                return json_err(400, "E_ARGS", "缺少 new（新名字）");
            }
            let counts = match kind {
                "media" => match kboardcast::rename_media_checked(&mut doc, media_type, old, new) {
                    Ok(counts) => counts,
                    Err(e) => return json_err(400, "E_RENAME", e),
                },
                "character" => kboardcast::rename_character(&mut doc, old, new),
                "subtype" => {
                    if old.eq_ignore_ascii_case("default") || new.eq_ignore_ascii_case("default") {
                        return json_err(400, "E_DEFAULT_SUBTYPE", "default 是初始立绘，不能重命名或占用");
                    }
                    kboardcast::rename_subtype(&mut doc, char_name, old, new)
                }
                "target" => kboardcast::rename_target(&mut doc, old, new),
                other => return json_err(400, "E_KIND", format!("不支持的更名类型：{}", other)),
            };
            json_ok(json!({
                "ok": true,
                "counts": counts.as_json(),
                "total": counts.total(),
                "media": doc.media,
                "chars": doc.chars,
                "rgl": doc.rgl,
            }))
        },
        _ => json_err(404, "E_API_404", "未知接口"),
    }
}
