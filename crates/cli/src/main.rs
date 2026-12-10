//! 摸工坊命令行：编译、校验、导出、启动服务、MCP 桥。
//! 所有逻辑都走内核，和界面完全同源，便于脚本与 AI 直接调用。
use moworkshop_kernel::{build, catalog, export, importer, model::*, project as kproject, summary};
use serde_json::Value;
use std::io::{BufRead, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::exit;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() { help(); return; }
    let cmd = args[0].as_str();
    let rest = &args[1..];
    let flag = |name: &str| rest.iter().position(|a| a == name).and_then(|i| rest.get(i + 1)).cloned();
    let has = |name: &str| rest.iter().any(|a| a == name);
    let pos: Vec<&String> = rest.iter().filter(|a| !a.starts_with("--")).collect();

    match cmd {
        "serve" => {
            let port: u16 = flag("--port").and_then(|s| s.parse().ok()).unwrap_or(8787);
            let root = pos.first().map(|s| PathBuf::from(s.as_str()))
                .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
            let frontend = flag("--frontend").map(PathBuf::from).unwrap_or_else(|| root.join("frontend"));
            let projects = flag("--projects").map(PathBuf::from).unwrap_or_else(|| root.join("projects"));
            let open = flag("--open").map(PathBuf::from);
            moworkshop_server::run_with_open(port, frontend, projects, open);
        }
        "validate" => {
            let Some(p) = pos.first() else { eprintln!("用法：moworkshop validate <工程目录|project.json>"); exit(2); };
            let doc = load(Path::new(p.as_str())).unwrap_or_else(|e| { eprintln!("{}", e); exit(2); });
            let b = build(&doc);
            println!("{} · {} 行 / {} 段 / {:.1} 秒", b.project.meta.name, b.timeline.stats.lines, b.timeline.stats.segments, b.timeline.stats.seconds);
            for e in b.diagnostics.errors.iter() { println!("  [错误] 第{}行 {}", e.line.unwrap_or(0), e.message); }
            for w in b.diagnostics.warnings.iter() { println!("  [提醒] 第{}行 {}", w.line.unwrap_or(0), w.message); }
            if b.diagnostics.errors.is_empty() { println!("校验通过。"); }
            else { println!("有错误，需要修。"); exit(1); }
        }
        "compile" => {
            let Some(p) = pos.first() else { eprintln!("用法：moworkshop compile <工程> [--out timeline.json]"); exit(2); };
            let doc = load(Path::new(p.as_str())).unwrap_or_else(|e| { eprintln!("{}", e); exit(2); });
            let b = build(&doc);
            let json = serde_json::to_string_pretty(&serde_json::json!({
                "summary": summary(&b), "timeline": b.timeline, "diagnostics": b.diagnostics
            })).unwrap();
            match flag("--out") {
                Some(out) => { std::fs::write(&out, &json).unwrap(); println!("已写入 {}", out); }
                None => println!("{}", json),
            }
        }
        "export" => {
            let Some(p) = pos.first() else { eprintln!("用法：moworkshop export <工程> --format rgl|srt|csv|manifest|json|xml [--out 文件]"); exit(2); };
            let doc = load(Path::new(p.as_str())).unwrap_or_else(|e| { eprintln!("{}", e); exit(2); });
            let b = build(&doc);
            let fmt = flag("--format").unwrap_or_else(|| "rgl".into());
            let compat = has("--compat");
            let content = match fmt.as_str() {
                "rgl" => export::export_rgl(&b.project, compat),
                "srt" => export::export_srt(&b.timeline),
                "csv" => export::export_transcript_csv(&b.timeline),
                "manifest" => export::export_manifest(&doc, &b.project, &b.timeline).unwrap(),
                "json" => export::export_project_json(&doc, &b.project, &b.timeline).unwrap(),
                "xml" => export::export_premiere_xml(&b.project, &b.timeline),
                other => { eprintln!("不支持的格式：{}", other); exit(2); }
            };
            match flag("--out") {
                Some(out) => { std::fs::write(&out, content.as_bytes()).unwrap(); println!("已写入 {}", out); }
                None => print!("{}", content),
            }
        }
        "new" => {
            let Some(name) = pos.first() else { eprintln!("用法：moworkshop new <工程名> [--dir 父目录]"); exit(2); };
            let parent = flag("--dir").map(PathBuf::from).unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
            let dir = parent.join(safe(name));
            std::fs::create_dir_all(&dir).unwrap();
            let mut doc = kproject::sample_doc();
            doc.meta.name = name.to_string();
            std::fs::write(dir.join("script.rgl"), &doc.rgl).unwrap();
            std::fs::write(dir.join("media.txt"), &doc.media).unwrap();
            std::fs::write(dir.join("characters.tsv"), &doc.chars).unwrap();
            std::fs::write(dir.join("project.json"), serde_json::to_vec_pretty(&doc).unwrap()).unwrap();
            println!("已创建 {}", dir.display());
        }
        "import-log" => {
            let Some(file) = pos.first() else { eprintln!("用法：moworkshop import-log <日志.txt> [--out script.rgl]"); exit(2); };
            let text = std::fs::read_to_string(file.as_str()).unwrap_or_else(|e| { eprintln!("{}", e); exit(2); });
            match importer::parse_log(&text, importer::LogFormat::Auto) {
                Ok(lines) => {
                    let rgl = importer::to_rgl(&lines);
                    match flag("--out") { Some(out) => { std::fs::write(out, &rgl).unwrap(); } None => print!("{}", rgl) }
                }
                Err(e) => { eprintln!("导入失败：{}", e); exit(1); }
            }
        }
        "catalog" => println!("{}", serde_json::to_string_pretty(&catalog()).unwrap()),
        "mcp" => mcp_proxy(flag("--url").unwrap_or_else(|| "http://127.0.0.1:8787".into())),
        "help" | "--help" | "-h" => help(),
        other => { eprintln!("未知命令：{}", other); help(); exit(2); }
    }
}

fn help() {
    println!("摸工坊 moworkshop {}", APP_VERSION);
    println!("  serve    [目录] [--port 8787] [--frontend 前端目录] [--projects 工程目录] [--open 工程.rgpj]");
    println!("  validate <工程目录|project.json>");
    println!("  compile  <工程> [--out timeline.json]");
    println!("  export   <工程> --format rgl|srt|csv|manifest|json|xml [--compat] [--out 文件]");
    println!("  import-log <日志.txt> [--out script.rgl]");
    println!("  new      <工程名> [--dir 父目录]");
    println!("  mcp      [--url http://127.0.0.1:8787]   （stdio 转发到本地服务的 MCP 端点）");
    println!("  catalog  打印效果/风格/能力目录");
}

fn safe(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_alphanumeric() || "-_.·".contains(c) { c } else { '-' }).collect();
    let s = s.trim_matches('-').to_string();
    if s.is_empty() { "未命名工程".into() } else { s }
}

fn load(path: &Path) -> Result<ProjectDoc, String> {
    if path.is_dir() {
        if let Ok(text) = std::fs::read_to_string(path.join("project.json")) {
            if let Ok(doc) = serde_json::from_str::<ProjectDoc>(&text) { return Ok(doc); }
            if let Ok(v) = serde_json::from_str::<Value>(&text) {
                if let Ok(doc) = serde_json::from_value::<ProjectDoc>(v.get("doc").cloned().unwrap_or(Value::Null)) { return Ok(doc); }
            }
        }
        let doc = ProjectDoc {
            rgl: std::fs::read_to_string(path.join("script.rgl")).unwrap_or_default(),
            media: std::fs::read_to_string(path.join("media.txt"))
                .or_else(|_| std::fs::read_to_string(path.join("MediaDef.txt"))).unwrap_or_default(),
            chars: std::fs::read_to_string(path.join("characters.tsv"))
                .or_else(|_| std::fs::read_to_string(path.join("CharTable.tsv"))).unwrap_or_default(),
            ..Default::default()
        };
        if doc.rgl.trim().is_empty() { return Err(format!("{} 里没有找到剧本文本", path.display())); }
        return Ok(doc);
    }
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    if let Ok(doc) = serde_json::from_str::<ProjectDoc>(&text) { return Ok(doc); }
    let v: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    serde_json::from_value(v.get("doc").cloned().unwrap_or(v)).map_err(|e| e.to_string())
}

fn mcp_proxy(url: String) {
    let (host, port, path) = parse_url(&url).unwrap_or_else(|| { eprintln!("URL 不合法：{}", url); exit(2); });
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() { continue; }
        let body: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                let _ = writeln!(out, "{}", serde_json::json!({ "jsonrpc": "2.0", "id": Value::Null, "error": { "code": -32700, "message": e.to_string() } }));
                let _ = out.flush();
                continue;
            }
        };
        match post_json(&host, port, &path, &body) {
            Ok(resp) => { let _ = writeln!(out, "{}", serde_json::to_string(&resp).unwrap_or_default()); }
            Err(e) => {
                let id = body.get("id").cloned().unwrap_or(Value::Null);
                let _ = writeln!(out, "{}", serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": e } }));
            }
        }
        let _ = out.flush();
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
    let path = if path == "/" { "/api/mcp".into() }
        else if path.ends_with("/api/mcp") { path }
        else { format!("{}/api/mcp", path) };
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
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or("空响应")?;
    serde_json::from_slice(&raw[split + 4..]).map_err(|e| format!("响应不是 JSON：{}", e))
}