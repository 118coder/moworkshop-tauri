//! 创意工坊：预设模板包的浏览 / 发布 / 套用 / 删除。
//! 复刻回声工坊「扫描模板包 + meta 展示 + 一键套用」的交互，
//! 模板格式用摸工坊原生 ProjectDoc（保证套用正确），放在 projects/.moworkshop/templates/。
//! meta 同时兼容回声工坊 main.rgint 的字段（name/cover/describe/author/licence）。

use moworkshop_kernel::model::ProjectDoc;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

fn templates_dir(projects: &Path) -> PathBuf {
    projects.join(".moworkshop").join("templates")
}

fn safe_name(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect::<String>()
        .trim()
        .to_string()
}

/// 内建模板（用 sample_doc 派生几种常见剧本骨架）
pub fn builtin(projects: &Path) -> Vec<Value> {
    let _ = projects;
    vec![
        json!({
            "id": "builtin:blank", "builtin": true,
            "meta": { "name": "空白剧本", "author": "摸工坊", "describe": "只有幕/章节标记的空骨架，从零开始写", "cover": "", "licence": "自由使用" }
        }),
        json!({
            "id": "builtin:gal", "builtin": true,
            "meta": { "name": "雪夜旧宅 · 对白起步", "author": "摸工坊", "describe": "含角色、立绘、气泡的典型 AVG 对白结构", "cover": "", "licence": "自由使用" }
        }),
        json!({
            "id": "builtin:diagnostics", "builtin": true,
            "meta": { "name": "雪夜旧宅 · 排错练习", "author": "摸工坊", "describe": "故意保留三处问题：用问题清单补角色、差分和立绘。" }
        }),
    ]
}

/// 读取一个模板目录的 meta（从 template.json 的 meta 字段）
fn read_meta(dir: &Path) -> Option<Value> {
    let v: Value =
        serde_json::from_str(&fs::read_to_string(dir.join("template.json")).ok()?).ok()?;
    let meta = v.get("meta").cloned().unwrap_or(json!({}));
    Some(meta)
}

fn scan_templates_dir(
    dir: &Path,
    prefix: &str,
    items: &mut Vec<Value>,
) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for e in rd.flatten() {
        if !e.path().is_dir() {
            continue;
        }
        let dir_path = e.path();
        let folder = e.file_name().to_string_lossy().to_string();
        let meta = read_meta(&dir_path).or_else(|| {
            let rgint_raw = fs::read_to_string(dir_path.join("main.rgint")).ok()?;
            let v: Value = serde_json::from_str(&rgint_raw).ok()?;
            v.get("meta").cloned()
        });
        let Some(meta) = meta else {
            continue;
        };
        let name = meta
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(&folder);
        items.push(json!({
            "id": format!("{}:{}", prefix, folder),
            "builtin": false,
            "meta": {
                "name": name,
                "author": meta.get("author").and_then(|v| v.as_str()).unwrap_or(""),
                "describe": meta.get("describe").and_then(|v| v.as_str()).unwrap_or(""),
                "cover": meta.get("cover").and_then(|v| v.as_str()).unwrap_or(""),
                "licence": meta.get("licence").and_then(|v| v.as_str()).unwrap_or("")
            }
        }));
    }
}

/// 列出所有模板：内建 + 用户发布 + 可选扩展工坊目录（`workshop_path`）
pub fn list_with_extra(projects: &Path, extra_dir: Option<&Path>) -> Value {
    let mut items = builtin(projects);
    scan_templates_dir(&templates_dir(projects), "user", &mut items);
    if let Some(extra) = extra_dir.filter(|p| p.is_dir()) {
        scan_templates_dir(extra, "ext", &mut items);
    }
    json!({ "ok": true, "templates": items })
}

/// 列出所有模板：内建 + 用户发布
#[allow(dead_code)]
pub fn list(projects: &Path) -> Value {
    list_with_extra(projects, None)
}

/// 发布当前工程为模板
pub fn publish(
    projects: &Path,
    name: &str,
    doc: &ProjectDoc,
    meta: &Value,
) -> Result<Value, String> {
    let safe = safe_name(name);
    if safe.is_empty() {
        return Err("模板名不能为空".to_string());
    }
    let dir = templates_dir(projects).join(&safe);
    fs::create_dir_all(&dir).map_err(|e| format!("创建模板目录失败：{}", e))?;
    let mut full = meta.clone();
    if full
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .is_empty()
    {
        full["name"] = json!(safe);
    }
    let payload = json!({ "meta": full, "doc": doc });
    let text = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    fs::write(dir.join("template.json"), text).map_err(|e| format!("写入模板失败：{}", e))?;
    Ok(json!({ "ok": true, "name": safe, "id": format!("user:{}", safe) }))
}

/// 读取模板内容（支持 `workshop_path` 下的扩展 `.rgint` 或 `template.json` 模板目录）
pub fn apply_with_extra(
    projects: &Path,
    id: &str,
    extra_dir: Option<&Path>,
) -> Result<Value, String> {
    if let Some(safe) = id.strip_prefix("ext:") {
        let base = extra_dir.ok_or_else(|| "未设置工坊目录 workshop_path".to_string())?;
        if safe.contains(['/', '\\', ':', '.']) {
            return Err("非法模板名称".into());
        }
        let tpl_dir = base.join(safe);
        let tpl_json = tpl_dir.join("template.json");
        if tpl_json.is_file() {
            let v: Value = serde_json::from_str(
                &fs::read_to_string(&tpl_json).map_err(|_| "模板不存在".to_string())?,
            )
            .map_err(|_| "模板内容损坏".to_string())?;
            let doc = v.get("doc").ok_or_else(|| "模板缺少工程内容".to_string())?;
            return Ok(json!({ "ok": true, "doc": doc }));
        }
        let rgint_path = tpl_dir.join("main.rgint");
        let rgint_raw =
            fs::read_to_string(&rgint_path).map_err(|_| "找不到扩展模板的 main.rgint".to_string())?;
        let args = json!({
            "name": safe,
            "text": "KP：新故事开始了。\n",
            "template": "rgint",
            "rgint": rgint_raw,
            "assetDir": tpl_dir.to_string_lossy(),
        });
        let (root_val, _) = moworkshop_kernel::smart::plan(&args)?;
        let ep_raw = serde_json::to_string(&root_val).map_err(|e| e.to_string())?;
        let res = moworkshop_kernel::rgpj::import_rgpj(
            &ep_raw,
            &rgint_path.to_string_lossy(),
            None,
        )?;
        return Ok(json!({ "ok": true, "doc": res.doc }));
    }
    if let Some(safe) = id.strip_prefix("user:") {
        let path = templates_dir(projects).join(safe).join("template.json");
        let v: Value =
            serde_json::from_str(&fs::read_to_string(&path).map_err(|_| "模板不存在".to_string())?)
                .map_err(|_| "模板内容损坏".to_string())?;
        let doc = v.get("doc").ok_or_else(|| "模板缺少工程内容".to_string())?;
        return Ok(json!({ "ok": true, "doc": doc }));
    }
    if id == "builtin:diagnostics" {
        return Ok(json!({"ok":true,"doc":moworkshop_kernel::project::troubleshooting_doc()}));
    }
    if id == "builtin:blank" {
        let mut doc = moworkshop_kernel::project::sample_doc();
        doc.rgl = "#s 第一幕\n\n[KP]:故事从这里开始。\n".to_string();
        doc.meta.name = "空白剧本".to_string();
        return Ok(json!({ "ok": true, "doc": doc }));
    }
    if id == "builtin:gal" {
        let doc = moworkshop_kernel::project::sample_doc();
        return Ok(json!({ "ok": true, "doc": doc }));
    }
    Err("未知的模板".to_string())
}

/// 读取模板内容（doc 给前端套用）
#[allow(dead_code)]
pub fn apply(projects: &Path, id: &str) -> Result<Value, String> {
    apply_with_extra(projects, id, None)
}

/// 删除用户模板
pub fn remove(projects: &Path, id: &str) -> Result<Value, String> {
    let safe = id
        .strip_prefix("user:")
        .ok_or_else(|| "内建模板不能删除".to_string())?;
    let dir = templates_dir(projects).join(safe);
    if !dir.exists() {
        return Err("模板不存在".to_string());
    }
    fs::remove_dir_all(&dir).map_err(|e| format!("删除失败：{}", e))?;
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    fn tmp() -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "mw-ws-test-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::create_dir_all(&p);
        p
    }

    #[test]
    fn publish_list_apply_remove() {
        let root = tmp();
        let doc = moworkshop_kernel::project::sample_doc();
        let meta = json!({ "name": "我的模板", "author": "我", "describe": "测试", "cover": "", "licence": "自由" });
        let r = publish(&root, "我的模板", &doc, &meta).unwrap();
        assert_eq!(r["id"], "user:我的模板");
        let list_v = list(&root);
        let arr = list_v["templates"].as_array().unwrap();
        assert!(arr.len() >= 4); // 3 内建 + 1 用户
        assert!(arr.iter().any(|x| x["meta"]["name"] == "我的模板"));
        let applied = apply(&root, "user:我的模板").unwrap();
        assert_eq!(applied["doc"]["meta"]["name"], doc.meta.name);
        remove(&root, "user:我的模板").unwrap();
        assert!(apply(&root, "user:我的模板").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn builtin_apply_works() {
        let root = tmp();
        assert_eq!(apply(&root, "builtin:blank").unwrap()["ok"], true);
        assert!(apply(&root, "builtin:gal").unwrap()["doc"]["rgl"].is_string());
        for name in ["builtin:gal", "builtin:blank", "builtin:diagnostics"] {
            let doc = serde_json::from_value(apply(&root, name).unwrap()["doc"].clone()).unwrap();
            let diag = moworkshop_kernel::build(&doc).diagnostics;
            assert_eq!(
                diag.has_errors(),
                name == "builtin:diagnostics",
                "{name}: {diag:?}"
            );
        }
        assert!(apply(&root, "nope").is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
