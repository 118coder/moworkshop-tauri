//! HTTP 核心路由：编译/导出、媒体重定位、影片渲染、规则与打包等请求处理。
use super::super::super::*;
use std::time::Instant;

pub(crate) fn owns(path: &str) -> bool {
    matches!(path, "/api/media/relink" | "/api/movie" | "/api/rules" | "/api/compile" | "/api/export" | "/api/export/save" | "/api/frame-manifest" | "/api/encode" | "/api/video-to-mp4" | "/api/project/pack")
}

pub(crate) fn handle(
    path: &str,
    req: &Value,
    app: &App,
    t0: Instant,
) -> (u16, &'static str, Vec<u8>) {
    match path {
        "/api/media/relink" => {
            let result = (|| -> Result<Value, String> {
                let options = &req["options"];
                let schema = &mcp_tools()
                    .iter()
                    .find(|v| v["name"] == "moworkshop_relink_media")
                    .unwrap()["inputSchema"];
                mcp::check(options, schema, "options")?;
                let mut doc: ProjectDoc = serde_json::from_value(req["doc"].clone())
                    .map_err(|e| format!("需要当前工程：{e}"))?;
                let revision = mcp::revision(&doc);
                if options["ifRevision"]
                    .as_str()
                    .is_some_and(|s| s != revision)
                {
                    return Err("版本冲突：素材或剧本已修改，请重新检测".into());
                }
                if let Some(src) = req["source"].as_str().filter(|s| !s.is_empty()) {
                    let Some(parent) = Path::new(src).parent().and_then(canonical) else {
                        return Err("版本冲突：请先重开当前工程".into());
                    };
                    // 打开 .rgpj 后保存为 projects/.emprojects，切集读取会把 current_root 指到
                    // projects；原工程目录仍在已登记的素材根里，素材找回仍然可用。
                    if !media_roots(app).contains(&parent) {
                        return Err("版本冲突：请先重开当前工程".into());
                    }
                }
                let mut result = relink::run(app, &mut doc, options, true)?;
                result["revision"] = json!(mcp::revision(&doc));
                Ok(result)
            })();
            match result {
                Ok(v) => json_ok(v),
                Err(e) if e.starts_with("版本冲突") => json_err(409, "E_CONFLICT", e),
                Err(e) => json_err(400, "E_RELINK", e),
            }
        },
        "/api/movie" => {
            let result = (|| -> Result<Value, String> {
                match req["action"].as_str() {
                    Some("status" | "cancel") => {
                        movie::status(req["id"].as_str().unwrap_or(""), req["action"] == "cancel")
                    }
                    Some("start" | "plan") => {
                        let mut opts = req["options"].clone();
                        let schema = &mcp_tools()
                            .iter()
                            .find(|v| v["name"] == "moworkshop_render")
                            .unwrap()["inputSchema"];
                        mcp::check(&opts, schema, "options")?;
                        let doc: ProjectDoc = serde_json::from_value(opts["doc"].take())
                            .map_err(|e| format!("请提供工程：{e}"))?;
                        if let Some(source) = req["source"].as_str().filter(|s| !s.is_empty()) {
                            let parent = Path::new(source)
                                .parent()
                                .and_then(canonical)
                                .ok_or("工程所在目录不可用，请重新打开工程")?;
                            if !media_roots(app).contains(&parent) {
                                return Err("请先重新打开对应工程，再出片".into());
                            }
                            opts["_root"] = json!(parent);
                        }
                        opts["generate"] = json!(req["action"] == "start");
                        movie::render(app, &doc, &opts, true)
                    }
                    _ => Err("action 仅支持 plan / start / status / cancel".into()),
                }
            })();
            match result {
                Ok(job) => json_ok(json!({"ok":true,"job":job})),
                Err(msg) => json_err(400, "E_RENDER", msg),
            }
        },
        "/api/rules" => match moworkshop_kernel::rules::dispatch(req) {
            Ok(value) => json_ok(json!({"ok":true,"value":value})),
            Err(message) => json_err(400, "E_RULES", message),
        },
        "/api/compile" => preview::compile_response(req, app, t0),
        "/api/export" => {
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let format = req.get("format").and_then(|v| v.as_str()).unwrap_or("rgl");
            let compat = req.get("compat").and_then(|v| v.as_bool()).unwrap_or(false);
            // 三件套的「权威导出」：解析后再导出，保证导出=工程真实语义（与编译所见一致）。
            if format == "media" {
                let (objs, diag) = kmedia::parse_media_def_with_diags(&doc.media);
                let text = kmedia::export_media_def(&objs);
                return json_ok(
                    json!({ "ok": true, "filename": format!("{}.媒体库.txt", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/plain; charset=utf-8", "bytes": text.len(), "diagnostics": diag }),
                );
            }
            if format == "chars" {
                let text = match kmedia::parse_char_table_tsv(&doc.chars) {
                    Ok(t) => kmedia::export_char_table_tsv(&t),
                    Err(e) => return json_err(400, "E_CHARS", format!("角色表解析失败：{}", e)),
                };
                return json_ok(
                    json!({ "ok": true, "filename": format!("{}.角色配置.tsv", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/tab-separated-values; charset=utf-8", "bytes": text.len() }),
                );
            }
            if format == "rgl-echo" || format == "rgl-safe" {
                // 回声工坊剧本：回声工坊不认的行（演出扩展指令等）写成「# [摸工坊扩展] 原行」，
                // 回声工坊当普通注释，摸工坊重新导入时自动还原——来回不丢东西
                let (_, diag) = syntax::parse_rgl_with_diags(&doc.rgl);
                let text = kexport::export_doc_script(&doc, true);
                let commented = text
                    .lines()
                    .filter(|l| l.starts_with(kexport::ECHO_MARK))
                    .count();
                return json_ok(
                    json!({ "ok": true, "filename": format!("{}.回声.rgl", safe_name(&doc.meta.name)),
                    "content": text, "mime": "text/plain; charset=utf-8", "bytes": text.len(), "diagnostics": diag,
                    "commented": commented }),
                );
            }
            if format == "rgpj" {
                // 导出完整 .rgpj（不写盘，只回内容）；episode 缺省用当前集名
                let ep = req
                    .get("episode")
                    .and_then(|v| v.as_str())
                    .unwrap_or("剧本");
                let text = match rgpj::export_rgpj(&doc, None, ep) {
                    Ok(t) => t,
                    Err(e) => return json_err(422, "E_RGPJ_EXPORT", e),
                };
                return json_ok(json!({ "ok": true,
                    "filename": format!("{}.rgpj", safe_name(&doc.meta.name)),
                    "content": text, "mime": "application/json; charset=utf-8", "bytes": text.len() }));
            }
            let b = match replay_build(&doc, req) {
                Ok(b) => b,
                Err(e) => return json_err(400, "E_DICE_RULE", e),
            };
            let mut xml_text_assets: Vec<kexport::PremiereTextAsset> = Vec::new();
            let (filename, content, mime) = match format {
                "rgl" => (
                    format!("{}.rgl", safe_name(&b.project.meta.name)),
                    kexport::export_doc_script(&doc, compat),
                    "text/plain; charset=utf-8",
                ),
                "srt" => (
                    format!("{}.srt", safe_name(&b.project.meta.name)),
                    kexport::export_srt(&b.timeline),
                    "text/plain; charset=utf-8",
                ),
                "csv" => (
                    format!("{}-台词表.csv", safe_name(&b.project.meta.name)),
                    kexport::export_transcript_csv(&b.timeline),
                    "text/csv; charset=utf-8",
                ),
                "json" => (
                    format!("{}.mow.json", safe_name(&b.project.meta.name)),
                    kexport::export_project_json(&doc, &b.project, &b.timeline).unwrap_or_default(),
                    "application/json; charset=utf-8",
                ),
                "manifest" => (
                    format!("{}.manifest.json", safe_name(&b.project.meta.name)),
                    kexport::export_manifest(&doc, &b.project, &b.timeline).unwrap_or_default(),
                    "application/json; charset=utf-8",
                ),
                "xml" | "premiere" => {
                    let tracks = match req.get("tracks") {
                        None | Some(Value::Null) => kexport::PremiereTracks::all(),
                        Some(Value::Array(items)) => {
                            let mut keys = Vec::with_capacity(items.len());
                            for item in items {
                                match item.as_str() {
                                    Some(s) => keys.push(s.to_string()),
                                    None => {
                                        return json_err(
                                            400,
                                            "E_TRACKS",
                                            "tracks 只能包含轨道名".to_string(),
                                        )
                                    }
                                }
                            }
                            match kexport::PremiereTracks::from_keys(&keys) {
                                Ok(sel) => sel,
                                Err(e) => return json_err(400, "E_TRACKS", e),
                            }
                        }
                        Some(_) => {
                            return json_err(400, "E_TRACKS", "tracks 必须是轨道数组".to_string())
                        }
                    };
                    let req_root = req
                        .get("source")
                        .and_then(|v| v.as_str())
                        .map(clean_user_path)
                        .filter(|s| !s.is_empty())
                        .and_then(|s| Path::new(&s).parent().and_then(canonical))
                        .filter(|p| media_roots(app).contains(p))
                        .map(|p| p.to_string_lossy().into_owned());
                    let cur_root = app
                        .current_root
                        .lock()
                        .ok()
                        .and_then(|g| g.clone())
                        .map(|p| p.to_string_lossy().into_owned());
                    let xml_root = b
                        .project
                        .source
                        .root
                        .as_deref()
                        .filter(|s| !s.trim().is_empty())
                        .or(req_root.as_deref())
                        .or(cur_root.as_deref());
                    // PR 工程命名与出片一致：`[项目名-剧本名-YYYYMMDD-HHMMSS].xml`，序列名同文件名。
                    let stamp =
                        movie::clean_export_stamp(req.get("stamp").and_then(|v| v.as_str()));
                    let project_part = movie::clean_export_part(
                        req.get("projectName")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or(b.project.meta.name.as_str()),
                        "未命名工程",
                    );
                    let episode_part = movie::clean_export_part(
                        req.get("episodeName")
                            .and_then(|v| v.as_str())
                            .or_else(|| req.get("episode").and_then(|v| v.as_str()))
                            .unwrap_or(""),
                        "当前剧本",
                    );
                    let xml_stem = format!("{project_part}-{episode_part}-{stamp}");
                    let (xml, text_assets) = kexport::export_premiere_xml_with_tracks_and_assets(
                        &b.project,
                        &b.timeline,
                        xml_root,
                        req.get("forceSplitClip")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false),
                        &tracks,
                        Some(&xml_stem),
                    );
                    xml_text_assets = text_assets;
                    (
                        format!("{xml_stem}.xml"),
                        xml,
                        "application/xml; charset=utf-8",
                    )
                }
                other => return json_err(400, "E_FORMAT", format!("不支持的导出格式：{}", other)),
            };
            let bytes = content.len();
            let mut payload = json!({ "ok": true, "filename": filename, "content": content, "mime": mime, "bytes": bytes,
                "diagnostics": b.diagnostics, "stats": b.timeline.stats });
            if !xml_text_assets.is_empty() {
                // 气泡文字轨 PNG 清单：前端保存 XML 时先渲染并落盘这些图片，再替换 pathurl 占位。
                payload["textAssets"] = json!(xml_text_assets);
            }
            json_ok(payload)
        },
        "/api/export/save" => {
            use base64::Engine;
            let raw_bytes: Vec<u8> = if let Some(b64) = req.get("dataBase64").and_then(|v| v.as_str()) {
                match base64::engine::general_purpose::STANDARD.decode(b64) {
                    Ok(b) => b,
                    Err(_) => return json_err(400, "E_B64", "导出文件内容不是合法 base64"),
                }
            } else if let Some(content) = req.get("content").and_then(|v| v.as_str()) {
                content.as_bytes().to_vec()
            } else {
                return json_err(400, "E_ARGS", "缺少导出文件内容");
            };
            let explicit = req
                .get("path")
                .and_then(|v| v.as_str())
                .map(clean_user_path)
                .unwrap_or_default();
            let target: PathBuf = if !explicit.is_empty() {
                let p = PathBuf::from(&explicit);
                if !p.is_absolute() {
                    return json_err(400, "E_PATH", "保存路径必须是完整绝对路径");
                }
                if p.is_dir() {
                    return json_err(400, "E_PATH", "保存路径不能是文件夹");
                }
                p
            } else {
                let raw_name = req
                    .get("filename")
                    .and_then(|v| v.as_str())
                    .unwrap_or("export.txt")
                    .trim();
                let clean_name: String = raw_name
                    .chars()
                    .map(|c| {
                        if c.is_control()
                            || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
                        {
                            '-'
                        } else {
                            c
                        }
                    })
                    .collect::<String>()
                    .trim_matches(|c: char| c == '.' || c == ' ')
                    .to_string();
                let file_name = if clean_name.is_empty() {
                    "export.txt".to_string()
                } else {
                    clean_name
                };
                let out_dir_raw = req
                    .get("outDir")
                    .and_then(|v| v.as_str())
                    .map(clean_user_path)
                    .unwrap_or_default();
                let dir = if !out_dir_raw.is_empty() {
                    let p = PathBuf::from(&out_dir_raw);
                    if !p.is_absolute() {
                        return json_err(400, "E_PATH", "导出目录必须是完整绝对路径");
                    }
                    p
                } else {
                    app.current_root
                        .lock()
                        .ok()
                        .and_then(|g| g.clone())
                        .unwrap_or_else(|| app.projects.clone())
                };
                dir.join(file_name)
            };
            let Some(parent) = target.parent().filter(|p| !p.as_os_str().is_empty()) else {
                return json_err(400, "E_PATH", "保存路径缺少有效目录");
            };
            if let Err(e) = fs::create_dir_all(parent) {
                return json_err(500, "E_IO", format!("创建导出目录失败：{e}"));
            }
            let tmp_name = format!(
                ".{}.mwtmp-{}",
                target
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("export"),
                std::process::id()
            );
            let tmp_path = parent.join(tmp_name);
            if let Err(e) = fs::write(&tmp_path, &raw_bytes) {
                let _ = fs::remove_file(&tmp_path);
                return json_err(500, "E_IO", format!("写入导出文件失败：{e}"));
            }
            let rename_res = fs::rename(&tmp_path, &target).or_else(|_| {
                if target.exists() {
                    let _ = fs::remove_file(&target);
                }
                fs::rename(&tmp_path, &target)
            });
            if let Err(e) = rename_res {
                let _ = fs::remove_file(&tmp_path);
                return json_err(500, "E_IO", format!("保存导出文件失败：{e}"));
            }
            let bytes = raw_bytes.len();
            let path_str = target.to_string_lossy().into_owned();
            logging::log_event(
                app,
                "INFO",
                "export",
                format!("保存导出文件：{path_str}（{bytes} 字节）"),
            );
            json_ok(json!({ "ok": true, "path": path_str, "bytes": bytes }))
        },
        "/api/frame-manifest" => {
            // 返回逐帧渲染清单（前端 Canvas 按它出帧）
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let b = match replay_build(&doc, req) {
                Ok(b) => b,
                Err(e) => return json_err(400, "E_DICE_RULE", e),
            };
            json_ok(json!({ "ok": true, "manifest": krender::frame_manifest(&b.timeline) }))
        },
        "/api/encode" => {
            // 把已渲染好的 PNG 序列用 ffmpeg 编码成 MP4（可混入音频）
            let output = req.get("output").and_then(|v| v.as_str()).unwrap_or("");
            let frame_dir = req.get("frameDir").and_then(|v| v.as_str()).unwrap_or("");
            if output.is_empty() || frame_dir.is_empty() {
                return json_err(400, "E_ARGS", "需要 output 与 frameDir 参数");
            }
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", format!("{}", e)),
                };
            let b = kernel_build(&doc);
            let spec = krender::ExportSpec {
                output: output.into(),
                ffmpeg: req
                    .get("ffmpeg")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .into(),
                crf: req.get("crf").and_then(|v| v.as_u64()).unwrap_or(23) as u32,
                preset: req
                    .get("preset")
                    .and_then(|v| v.as_str())
                    .unwrap_or("medium")
                    .into(),
                transparent: req
                    .get("transparent")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
                audio_path: req
                    .get("audioPath")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
            };
            match krender::encode(&spec, &b.timeline, std::path::Path::new(frame_dir)) {
                Ok(_) => json_ok(
                    json!({ "ok": true, "output": output, "elapsedMs": t0.elapsed().as_secs_f64() * 1000.0 }),
                ),
                Err(e) => json_err(500, "E_ENCODE", e.to_string()),
            }
        },
        "/api/video-to-mp4" => {
            // 接收前端 MediaRecorder 录制的 WebM(base64)，用 ffmpeg 转成 H.264 MP4 返回。
            // 前端无法直接写本地文件，故走 base64 通道；10 秒预览通常 < 10MB。
            use base64::Engine;
            let b64 = req.get("webm").and_then(|v| v.as_str()).unwrap_or("");
            if b64.is_empty() {
                return json_err(400, "E_ARGS", "缺少 webm 数据");
            }
            let webm_bytes = match base64::engine::general_purpose::STANDARD.decode(b64) {
                Ok(b) if !b.is_empty() => b,
                _ => return json_err(400, "E_B64", "WebM 数据不是合法 base64"),
            };
            let Some(ffmpeg) = krender::find_ffmpeg() else {
                return json_err(500, "E_FFMPEG", "找不到 ffmpeg，无法转换为 MP4");
            };
            let tmp = std::env::temp_dir();
            let stem = format!(
                "mw_export_{}_{}",
                std::process::id(),
                t0.elapsed().subsec_nanos()
            );
            let in_path = tmp.join(format!("{}.webm", stem));
            let out_path = tmp.join(format!("{}.mp4", stem));
            if std::fs::write(&in_path, &webm_bytes).is_err() {
                return json_err(500, "E_IO", "写临时视频文件失败");
            }
            let output = krender::media_command(&ffmpeg)
                .args(["-y", "-i"])
                .arg(&in_path)
                .args([
                    "-c:v",
                    "libx264",
                    "-crf",
                    "23",
                    "-preset",
                    "veryfast",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "160k",
                    "-movflags",
                    "+faststart",
                ])
                .arg(&out_path)
                .output();
            let _ = std::fs::remove_file(&in_path);
            match output {
                Ok(o) if o.status.success() => match std::fs::read(&out_path) {
                    Ok(mp4) => {
                        let _ = std::fs::remove_file(&out_path);
                        use base64::Engine;
                        let encoded = base64::engine::general_purpose::STANDARD.encode(&mp4);
                        json_ok(json!({
                            "ok": true, "mp4": encoded, "mime": "video/mp4",
                            "bytes": mp4.len(), "elapsedMs": t0.elapsed().as_secs_f64() * 1000.0
                        }))
                    }
                    Err(e) => {
                        let _ = std::fs::remove_file(&out_path);
                        json_err(500, "E_IO", format!("读取 MP4 失败：{}", e))
                    }
                },
                Ok(o) => {
                    let _ = std::fs::remove_file(&out_path);
                    let err = String::from_utf8_lossy(&o.stderr);
                    json_err(
                        500,
                        "E_FFMPEG",
                        format!(
                            "ffmpeg 转换失败：{}",
                            err.chars().take(500).collect::<String>()
                        ),
                    )
                }
                Err(e) => json_err(500, "E_FFMPEG", format!("无法执行 ffmpeg：{}", e)),
            }
        },
        "/api/project/pack" => {
            let doc: ProjectDoc =
                match serde_json::from_value(req.get("doc").cloned().unwrap_or(Value::Null)) {
                    Ok(d) => d,
                    Err(e) => return json_err(400, "E_DOC", e.to_string()),
                };
            match package::pack(app, doc) {
                Ok(v) => json_ok(v),
                Err(e) => json_err(500, "E_PACK", format!("工程打包失败：{e}")),
            }
        },
        _ => json_err(404, "E_API_404", "未知接口"),
    }
}
