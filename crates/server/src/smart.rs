//! 输出限定在启动时选择的工程目录。与编辑器快照相互独立。
use super::*;
use std::hash::{Hash, Hasher};
fn check_name(name: &str) -> Result<(), String> {
    let device = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    let reserved = matches!(
        device.as_str(),
        "CON" | "AUX" | "PRN" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|s| {
        device
            .strip_prefix(s)
            .is_some_and(|tail| tail.chars().count() == 1 && "0123456789¹²³".contains(tail))
    });
    if reserved
        || name.is_empty()
        || name != name.trim()
        || name.ends_with('.')
        || name.starts_with('.')
        || name.contains(['<', '>', ':', '"', '/', '\\', '|', '?', '*'])
        || name.chars().any(char::is_control)
    {
        return Err("请填写合法的工程名，不含路径、保留名、首尾点或空格".into());
    }
    Ok(())
}
fn publish(dst: &Path, data: &[u8], id: &str) -> Result<(), String> {
    let dir = dst.parent().ok_or("工程目录不可用")?;
    fs::create_dir_all(dir).map_err(|e| format!("无法创建工程目录：{e}"))?;
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let tmp = dir.join(format!(
        ".draft-{id}-{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    let mut file = fs::File::create_new(&tmp).map_err(|e| format!("无法创建临时工程：{e}"))?;
    let write = file.write_all(data).and_then(|_| file.sync_all());
    drop(file);
    // 同卷硬链接原子发布，目标已存在时即使两个实例同时提交也不会覆盖。
    let result = write.and_then(|_| fs::hard_link(&tmp, dst));
    let cleanup = fs::remove_file(&tmp);
    if let Err(e) = cleanup {
        return Err(format!(
            "请检查工程与临时文件 {}，临时文件清理失败：{e}",
            tmp.display()
        ));
    }
    result.map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            "同名工程已存在，请换个名字".to_string()
        } else {
            format!("无法发布工程，请检查目录写权限并使用支持硬链接的磁盘：{e}")
        }
    })
}
pub(super) fn run(app: &App, args: &Value) -> Result<Value, String> {
    let name = args["name"].as_str().ok_or("缺少工程名")?;
    check_name(name)?;
    let dst = std::path::absolute(app.projects.join(format!("{name}.rgpj")))
        .map_err(|e| e.to_string())?;
    let (root, mut out) = moworkshop_kernel::smart::plan(args)?;
    let bytes = serde_json::to_vec(&root).map_err(|e| e.to_string())?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    dst.hash(&mut h);
    bytes.hash(&mut h);
    for k in [
        "text",
        "format",
        "template",
        "perEpisode",
        "rgint",
        "assetDir",
        "keepSource",
        "cover",
        "includeExample",
    ] {
        args[k].to_string().hash(&mut h)
    }
    let id = format!("{:016x}", h.finish());
    let write = args["generate"] == true;
    if write && args["planId"] != id {
        return Err(
            "版本冲突：请先不带 generate 预览，原参数不变，带返回的 planId 和 generate:true 再提交"
                .into(),
        );
    }
    let exists = dst
        .try_exists()
        .map_err(|e| format!("无法检查目标文件：{e}"))?;
    if write {
        if exists {
            return Err("同名工程已存在，请换个名字".into());
        }
        publish(&dst, &bytes, &id)?;
    }
    out["ok"] = json!(true);
    out["target"] = json!(dst);
    out["exists"] = json!(exists);
    out["generated"] = json!(write);
    out["path"] = if write { json!(dst) } else { json!("") };
    out["planId"] = json!(id);
    Ok(out)
}

/// 只枚举工程库顶层普通文件。读剧集时不登记路径或改变服务快照。
pub(super) fn files(dir: &Path) -> Result<Vec<Value>, String> {
    let folder = std::path::absolute(dir).map_err(|e| e.to_string())?;
    let disk = match fs::read_dir(&folder) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(format!("无法列出工程库：{e}")),
    };
    let mut found = vec![];
    for entry in disk {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !path
            .extension()
            .is_some_and(|v| v.eq_ignore_ascii_case("rgpj"))
            || !entry.file_type().is_ok_and(|t| t.is_file())
        {
            continue;
        }
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        let updated = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|t| t.as_secs())
            .unwrap_or_default();
        found.push(json!({"file":entry.file_name().to_string_lossy(),"path":path,"updated":updated,"bytes":meta.len()}));
    }
    found.sort_by(|a, b| {
        b["updated"]
            .as_u64()
            .cmp(&a["updated"].as_u64())
            .then_with(|| a["file"].as_str().cmp(&b["file"].as_str()))
    });
    Ok(found)
}
pub(super) fn library(app: &App, args: &Value) -> Result<Value, String> {
    let mut items = files(&app.projects)?;
    let mut out = json!({"ok":true,"items":[],"total":items.len(),"next":0,"episode":"","episodes":[],"doc":{}});
    if let Some(key) = args["file"].as_str() {
        let item = items
            .iter()
            .find(|p| p["file"] == key)
            .ok_or("找不到该文件，请先空参数列出工程库并传入完整 file 字段")?;
        let path = item["path"].as_str().ok_or("工程路径不可用")?;
        let ep = args["episode"].as_str();
        let text = fs::read_to_string(path).map_err(|e| format!("读不到工程：{e}"))?;
        let r = rgpj::import_rgpj(&text, path, ep)?;
        if ep.is_some_and(|v| v != r.episode) {
            return Err("剧集不存在，请先不传 episode 查询剧集名".into());
        }
        out["items"] = json!([item]);
        out["episodes"] = json!(r.episodes);
        out["episode"] = json!(r.episode);
        if args["readDoc"] == true {
            out["doc"] = json!(r.doc)
        }
    } else {
        if args.get("episode").is_some() || args["readDoc"] == true {
            return Err("请指定要读的 file 文件名".into());
        }
        let start = args["offset"].as_u64().unwrap_or_default() as usize;
        let end = (start + args["limit"].as_u64().unwrap_or(40) as usize).min(items.len());
        if start > items.len() {
            return Err("工程分页起点越界".into());
        }
        if end < items.len() {
            out["next"] = json!(end)
        }
        out["items"] = Value::Array(items.drain(start..end).collect());
    }
    Ok(out)
}
