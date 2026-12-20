//! 命令行只管文件与传输；工具、参数与快照由 server::Headless 提供。
use moworkshop_kernel::{catalog, export, importer, model::ProjectDoc, project, rgpj};
use moworkshop_server::Headless;
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
};
fn main() {
    if let Err(e) = execute() {
        let meta = serde_json::from_str::<Value>(&e)
            .ok()
            .filter(|v| v.get("code").is_some() && v["message"].is_string());
        eprintln!(
            "{}",
            json!({"ok":false,"error":meta.unwrap_or(Value::String(e))})
        );
        std::process::exit(2)
    }
}
fn execute() -> Result<(), String> {
    let mut it = std::env::args().skip(1);
    let cmd = it.next().unwrap_or_else(|| "help".into());
    let mut pos = vec![];
    let mut roots = vec![];
    let mut flags = std::collections::BTreeMap::new();
    while let Some(k) = it.next() {
        match k.as_str() {
            "--json" | "--compat" | "--help" => {
                flags.insert(k, String::new());
            }
            "--port" | "--open" | "--frontend" | "--projects" | "--episode" | "--url"
            | "--media-root" | "--copy" | "--project" | "--args" | "--format" | "--dir"
            | "--template-file" | "--out" | "--tracks" => {
                let v = it
                    .next()
                    .filter(|v| !v.starts_with("--"))
                    .ok_or_else(|| format!("{k} 缺少参数"))?;
                if k == "--media-root" {
                    roots.push(v)
                } else {
                    flags.insert(k, v);
                }
            }
            _ if k.starts_with("--") => return Err(format!("未知参数 {k}")),
            _ => pos.push(k),
        }
    }
    if flags.contains_key("--help") || matches!(cmd.as_str(), "help" | "--help" | "-h") {
        println!("摸工坊 · 无窗口工作流\n  tools | call <工具名> [--args JSON或@文件] | state | mcp [--url http://127.0.0.1:8787]\n  以上可加 --project 工程 [--episode 集名] [--projects 副本目录]；不指定工程时使用示例\n  validate | compile | export <工程> [--episode 集名] [--json] [--out 文件]\n  export --format rgl|rgl-echo|xml|json|csv|manifest|srt [--compat] [--tracks bg,am,ams,bb,bb_tx,bgm,se,voice]\n  render <工程> [--episode 集名] [--projects 输出根目录] [--args JSON或@文件] 默认预检，传 generate:true 生成成片\n  relink <工程> [--media-root 素材目录，可重复] [--args JSON或@文件] [--copy 新副本名]\n  默认只查缺失；传 directories 搜索。提交需 choices、apply:true、ifRevision、--copy；绝不改原件。\n  示例：render 工程.rgpj --args '{{\"generate\":true,\"format\":\"mp4\",\"srt\":true}}'，PNG 用 format:png 和 start。\n  smart <UTF-8 稿件> --projects 目录 --args '{{\"name\":\"试映\",\"perEpisode\":200}}' [--template-file main.rgint]\n  先预览；再以相同参数加 planId 和 generate:true 新建多集 RGPJ，不覆盖。详见 tools 中的 smart_project。\n  call project_library --projects 目录：查 .rgpj；按 file 查剧集，传 readDoc:true 读指定 episode，不切稿。\n  episodes <工程.rgpj> | catalog | new <名称> [--dir 目录] | import-log <文件>\n  serve [目录] [--frontend 前端] [--projects 工程目录] [--open 工程] [--port 8787]\n  工程支持 .rgpj、.emprojects、.rgl、project.json 或工程目录。先 tools 读参数；mcp 默认本机 stdio；仅实际渲染时临时开启独立回环端口。\n  call character_rows 查角色表行号与版本；call batch_characters 默认预览，提交需 apply:true 和 ifRevision。\n  call voices 列出本机音源；call voice_plan 查待配音行；call synthesize 默认预检，generate:true 才生成 WAV。\n  单次 call 不保留内存编辑；多步编辑用 mcp，同一会话显式 save_project 新建副本。");
        return Ok(());
    }
    let flag = |k: &str| flags.get(k).map(String::as_str);
    let first = || {
        pos.first()
            .map(String::as_str)
            .ok_or("缺少参数，运行 --help")
    };
    let emit = |s: String| -> Result<(), String> {
        if let Some(path) = flag("--out") {
            fs::write(path, s).map_err(|e| e.to_string())
        } else {
            println!("{s}");
            Ok(())
        }
    };
    let path = flag("--project").or_else(|| {
        if matches!(
            cmd.as_str(),
            "validate" | "compile" | "export" | "state" | "render" | "relink"
        ) {
            pos.first().map(String::as_str)
        } else {
            None
        }
    });
    let projects = PathBuf::from(flag("--projects").unwrap_or("projects"));
    let episode = flag("--episode");
    if cmd == "serve" {
        let root = PathBuf::from(first().unwrap_or("."));
        let port = flag("--port")
            .unwrap_or("8787")
            .parse::<u16>()
            .map_err(|_| "端口不合法")?;
        moworkshop_server::run_with_open(
            port,
            flag("--frontend")
                .map(PathBuf::from)
                .unwrap_or(root.join("frontend")),
            if flag("--projects").is_some() {
                projects
            } else {
                root.join("projects")
            },
            flag("--open").map(PathBuf::from),
        );
        return Ok(());
    }
    if cmd == "new" {
        let name = first()?;
        let mut doc = project::sample_doc();
        doc.meta.name = name.into();
        let h = Headless::new(flag("--dir").unwrap_or(".").into(), Some(doc));
        return emit(call(&h, "save_project", json!({"name":name}))?.to_string());
    }
    if cmd == "catalog" {
        return emit(catalog().to_string());
    }
    if cmd == "episodes" {
        let p = first()?;
        let v = rgpj::import_rgpj(&read(p)?, p, None)?;
        return emit(json!({"episodes":v.episodes,"default":v.episode}).to_string());
    }
    if cmd == "import-log" {
        let lines = importer::parse_log(&read(first()?)?, importer::LogFormat::Auto)
            .map_err(|e| e.to_string())?;
        return emit(importer::to_rgl(&lines));
    }
    if matches!(
        cmd.as_str(),
        "validate" | "compile" | "export" | "render" | "relink"
    ) && path.is_none()
    {
        return Err("请指定工程文件".into());
    }
    let h = Headless::new(
        projects,
        path.map(|s| load(Path::new(s), episode)).transpose()?,
    )
    .with_paths(flag("--frontend").map(PathBuf::from), path.map(Path::new))
    .with_media_roots(roots)?;
    match cmd.as_str() {
        "mcp" => {
            let remote = flag("--url")
                .map(|s| parse_url(s).ok_or("URL 不合法"))
                .transpose()?;
            if remote.is_some() && path.is_some() {
                return Err("--url 使用服务快照，不能同时指定 --project".into());
            }
            for row in std::io::stdin().lock().lines() {
                let row = row.map_err(|e| e.to_string())?;
                if row.trim().is_empty() {
                    continue;
                }
                let reply = match serde_json::from_str::<Value>(&row) {
                    Err(e) => {
                        json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":e.to_string()}})
                    }
                    Ok(req) => {
                        if let Some((host, port, url)) = &remote {
                            post_json(host,*port,url,&req).unwrap_or_else(|e|json!({"jsonrpc":"2.0","id":req["id"],"error":{"code":-32000,"message":e}}))
                        } else {
                            h.request(req)
                        }
                    }
                };
                if !reply.is_null() {
                    println!("{reply}");
                    std::io::stdout().flush().map_err(|e| e.to_string())?
                }
            }
            Ok(())
        }
        "tools" => emit(
            h.request(json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}))["result"].to_string(),
        ),
        "call" | "render" | "relink" | "smart" => {
            let arg = flag("--args").unwrap_or("{}");
            let raw = if let Some(file) = arg.strip_prefix('@') {
                read(file)?
            } else {
                arg.to_owned()
            };
            let mut args: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
                .map_err(|e| e.to_string())?;
            if cmd == "smart" {
                if !args.is_object() || args.get("text").is_some() {
                    return Err("smart --args 应为 JSON 对象，text 从稿件读取".into());
                }
                let input = Path::new(first()?);
                if !input.is_file()
                    || input.metadata().map_err(|e| e.to_string())?.len() > 4 * 1024 * 1024
                {
                    return Err("请指定不超过 4 MiB 的 UTF-8 稿件".into());
                }
                args["text"] = json!(read(input)?);
                if args.get("name").is_none() {
                    args["name"] = json!(input
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("新工程"))
                }
                if let Some(file) = flag("--template-file") {
                    let path = std::path::absolute(file).map_err(|e| e.to_string())?;
                    if !path.is_file()
                        || path.metadata().map_err(|e| e.to_string())?.len() > 512 * 1024
                    {
                        return Err("请指定不超过 512 KiB 的模板文件".into());
                    }
                    args["template"] = json!("rgint");
                    args["rgint"] = json!(read(&path)?);
                    args["assetDir"] = json!(path.parent());
                }
            }
            let tool = match cmd.as_str() {
                "render" => "render",
                "smart" => "smart_project",
                "relink" => "relink_media",
                _ => first()?,
            };
            let save = cmd == "relink" && args["apply"] == true;
            if save && flag("--copy").is_none() {
                return Err("提交时请指定 --copy 新副本名；原工程不会被覆盖".into());
            }
            let mut result = call(&h, tool, args)?;
            if save {
                let copy = call(
                    &h,
                    "save_project",
                    json!({"name":flag("--copy"),"linkMedia":true,"ifRevision":result["revision"]}),
                )?;
                result["copy"] = copy["path"].clone();
            }
            emit(result.to_string())
        }
        "state" | "validate" | "compile" => {
            let data = call(&h, &cmd, json!({}))?;
            if cmd == "validate" && flag("--json").is_none() {
                let stats = &data["stats"];
                let mut lines = vec![format!(
                    "{} 行 / {} 段 / {:.1} 秒",
                    stats["lines"],
                    stats["segments"],
                    stats["seconds"].as_f64().unwrap_or(0.)
                )];
                for (group, label) in [("errors", "错误"), ("warnings", "提醒")] {
                    for issue in data["diagnostics"][group].as_array().into_iter().flatten() {
                        lines.push(format!(
                            "[{label}] 第{}行 {}",
                            issue["line"],
                            issue["message"].as_str().unwrap_or("")
                        ));
                    }
                }
                lines.push(
                    if data["ok"] == true {
                        "校验通过。"
                    } else {
                        "校验失败。"
                    }
                    .into(),
                );
                emit(lines.join("\n"))?;
            } else {
                emit(data.to_string())?;
            }
            if cmd == "validate" && data["ok"] == false {
                std::process::exit(1)
            }
            Ok(())
        }
        "export" => {
            let mut args =
                json!({"format":flag("--format").unwrap_or("rgl"),"compat":flag("--compat").is_some()});
            if let Some(tracks) = flag("--tracks") {
                let list: Vec<String> = tracks
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                args["tracks"] = json!(list);
            }
            let data = call(&h, "export", args)?;
            emit(if flag("--json").is_some() {
                data.to_string()
            } else {
                data["content"].as_str().unwrap_or_default().to_string()
            })
        }
        _ => Err(format!("未知命令 {cmd}，请运行 --help")),
    }
}
fn call(h: &Headless, key: &str, args: Value) -> Result<Value, String> {
    let name = format!("moworkshop_{}", key.trim_start_matches("moworkshop_"));
    let r=h.request(json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}}));
    if let Some(e) = r.get("error") {
        return Err(e.to_string());
    }
    if r["result"]["isError"] == true {
        return Err(r["result"]["_meta"].to_string());
    }
    Ok(r["result"]["structuredContent"].clone())
}
fn read(path: impl AsRef<Path>) -> Result<String, String> {
    fs::read_to_string(path.as_ref()).map_err(|e| format!("{}: {e}", path.as_ref().display()))
}
fn load(path: &Path, episode: Option<&str>) -> Result<ProjectDoc, String> {
    if path.is_dir() {
        let meta = path.join("project.json");
        if meta.exists() {
            return load(&meta, episode);
        }
        return load(&path.join("script.rgl"), episode);
    }
    let ext = path
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or_default()
        .to_lowercase();
    if ext == "emprojects" {
        let bytes = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
        return moworkshop_server::load_project_doc_bytes(&bytes, episode);
    }
    let s = read(path)?;
    match ext.as_str()
    {
        "rgpj" => {
            let absolute = std::path::absolute(path).map_err(|e| e.to_string())?;
            let r = rgpj::import_rgpj(&s, &absolute.to_string_lossy(), episode)?;
            if episode.is_some_and(|e| e != r.episode) {
                return Err("剧集不存在，请先执行 episodes".into());
            }
            Ok(r.doc)
        }
        "rgl" => {
            let sibling = |a: &str, b: &str| {
                read(path.with_file_name(a))
                    .or_else(|_| read(path.with_file_name(b)))
                    .unwrap_or_default()
            };
            let (rgl, _, settings) = export::restore_doc_script(&s)?;
            Ok(ProjectDoc {
                rgl,
                overrides: settings.unwrap_or_default(),
                chars: sibling("characters.tsv", "CharTable.tsv"),
                media: sibling("media.txt", "MediaDef.txt"),
                ..Default::default()
            })
        }
        _ => {
            let v: Value = serde_json::from_str(s.trim_start_matches('\u{feff}'))
                .map_err(|e| e.to_string())?;
            let raw = v.get("doc").unwrap_or(&v);
            if !raw["rgl"].is_string() {
                return Err("工程缺少 rgl 字段".into());
            }
            serde_json::from_value(raw.clone()).map_err(|e| e.to_string())
        }
    }
}

fn parse_url(url: &str) -> Option<(String, u16, String)> {
    let u = url.trim_end_matches('/');
    let rest = u.strip_prefix("http://")?;
    let (hostport, path) = match rest.split_once('/') {
        Some((h, p)) => (h, format!("/{}", p)),
        None => (rest, "/api/mcp".into()),
    };
    let (host, port) = match hostport.split_once(':') {
        Some((h, p)) => (h.to_string(), p.parse().ok()?),
        None => (hostport.to_string(), 80),
    };
    let path = if path == "/" {
        "/api/mcp".into()
    } else if path.ends_with("/api/mcp") {
        path
    } else {
        format!("{}/api/mcp", path)
    };
    Some((host, port, path))
}

fn post_json(host: &str, port: u16, path: &str, body: &Value) -> Result<Value, String> {
    let mut s = TcpStream::connect((host, port)).map_err(|e| e.to_string())?;
    let payload = serde_json::to_vec(body).map_err(|e| e.to_string())?;
    let req = format!(
        "POST {} HTTP/1.1\r\nHost: {}:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        path, host, port, payload.len()
    );
    s.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    s.write_all(&payload).map_err(|e| e.to_string())?;
    s.flush().ok();
    let mut raw = Vec::new();
    s.read_to_end(&mut raw).map_err(|e| e.to_string())?;
    let split = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or("空响应")?;
    serde_json::from_slice(&raw[split + 4..]).map_err(|e| format!("响应不是 JSON：{}", e))
}
