//! 素材找回：只索引缺失的文件名。不按遍历顺序替用户选文件，不改磁盘。
use super::media_links::Link;
use super::*;
use std::collections::{BTreeMap, BTreeSet};
const MAX_VISITS: usize = 60000;
const MAX_HITS: usize = 10000;
const MAX_PER_NAME: usize = 128;

fn clean(p: &Path) -> String {
    let raw = p.to_string_lossy();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).replace('\\', "/")
}
fn local(s: &str) -> bool {
    !s.starts_with("//") && !s.starts_with(r"\\") && !s.contains(['\r', '\n', '\0'])
}
fn file_kind(path: &str) -> Option<&'static str> {
    match path.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "png" | "webp" | "jpg" | "jpeg" | "bmp" | "gif" | "avif" | "apng" => Some("image"),
        "wav" | "mp3" | "ogg" | "m4a" | "m4b" | "aac" | "flac" | "opus" | "wma" | "aiff" | "aif" => Some("audio"),
        "ttf" | "otf" | "ttc" | "woff" | "woff2" => Some("font"),
        "mp4" | "webm" | "mov" | "mkv" | "avi" | "m4v" | "ogv" => Some("video"),
        _ => None,
    }
}
fn usable(path: &str) -> bool {
    file_kind(path).is_some()
        && !path.contains(['\'', '"', '\n', '\r', '\t', '{', '}', ';', '*', '?'])
}
fn is_link(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        m.is_symlink()
    }
}
pub(super) fn directory(raw: &str) -> Result<PathBuf, String> {
    let p = Path::new(raw);
    if !local(raw) || !p.is_absolute() {
        return Err("请使用本机绝对目录，不支持网络路径".into());
    }
    let c = canonical(p)
        .filter(|f| f.is_dir())
        .ok_or_else(|| format!("目录不存在或不可访问：{raw}"))?;
    if c.parent().is_none()
        || !local(&clean(&c))
        || fs::symlink_metadata(p).map_or(true, |m| is_link(&m))
    {
        return Err("请选择具体素材目录，不要选整盘、链接或联接点".into());
    }
    Ok(c)
}
#[derive(Default)]
struct Index {
    scanned: usize,
    skipped: usize,
    truncated: bool,
    hits: BTreeMap<String, BTreeSet<String>>,
}
impl Index {
    fn complete(&self) -> bool {
        self.skipped == 0 && !self.truncated
    }
    fn scan(roots: &[PathBuf], wanted: &BTreeSet<String>) -> Self {
        let mut idx = Self::default();
        if wanted.is_empty() {
            return idx;
        }
        let mut dirs: BTreeSet<_> = roots.iter().cloned().collect();
        let mut seen = BTreeSet::new();
        let mut total = 0;
        'scan: while let Some(dir) = dirs.pop_first() {
            if !seen.insert(dir.clone()) {
                continue;
            }
            let Ok(entries) = fs::read_dir(&dir) else {
                idx.skipped += 1;
                continue;
            };
            for e in entries {
                if idx.scanned >= MAX_VISITS || total >= MAX_HITS {
                    idx.truncated = true;
                    break 'scan;
                }
                idx.scanned += 1;
                let Ok(e) = e else {
                    idx.skipped += 1;
                    continue;
                };
                let Ok(m) = e.metadata() else {
                    idx.skipped += 1;
                    continue;
                };
                if is_link(&m) {
                    idx.skipped += 1;
                    continue;
                }
                if m.is_dir() {
                    dirs.insert(e.path());
                    continue;
                }
                let key = e.file_name().to_string_lossy().to_lowercase();
                if !m.is_file() || !wanted.contains(&key) {
                    continue;
                }
                let Some(p) =
                    canonical(&e.path()).filter(|p| roots.iter().any(|r| p.starts_with(r)))
                else {
                    idx.skipped += 1;
                    continue;
                };
                let name = clean(&p);
                if !usable(&name) || p.to_str().is_none() {
                    idx.skipped += 1;
                    continue;
                }
                let group = idx.hits.entry(key).or_default();
                if group.len() >= MAX_PER_NAME {
                    idx.truncated = true;
                    continue;
                }
                if group.insert(name) {
                    total += 1
                }
            }
        }
        idx
    }
}
fn relative(p: &Path, root: Option<&Path>) -> String {
    root.and_then(|r| p.strip_prefix(r).ok())
        .map(|tail| format!("@/{}", clean(tail)))
        .unwrap_or_else(|| clean(p))
}
fn references(doc: &ProjectDoc, root: Option<&Path>) -> impl Iterator<Item = Link> {
    let bound = characters::bound_portraits(doc, root);
    media_links::collect(doc).into_iter().filter(move |l| {
        !l.portrait()
            .is_some_and(|(n, s)| bound.contains(&(n.into(), s.into())))
    })
}
pub(super) fn register(app: &App, doc: &ProjectDoc) {
    let mut files = app.source_files.lock().unwrap();
    for link in media_links::collect(doc) {
        let p = Path::new(&link.value);
        if p.is_absolute() && local(&link.value) && file_kind(&link.value).is_some() {
            if let Some(file) = canonical(p).filter(|p| p.is_file()) {
                files.insert(file);
            }
        }
    }
}
fn missing(app: &App, doc: &ProjectDoc) -> (usize, Vec<Link>, usize) {
    let mut checked = 0;
    let mut skipped = 0;
    let mut rows = vec![];
    for item in references(doc, current(app).as_deref()) {
        let path = item.value.as_str();
        if path.is_empty()
            || path.eq_ignore_ascii_case("none")
            || path.eq_ignore_ascii_case("na")
            || path.starts_with('$')
            || BUILTIN_MEDIA.iter().any(|b| b.eq_ignore_ascii_case(path))
            || crate::is_known_builtin_asset_path(path)
            || path.starts_with("@builtin/")
            || path.starts_with("data:")
            || path.starts_with("tone:")
        {
            continue;
        }
        if !local(path) || file_kind(path).is_none() {
            skipped += 1;
            continue;
        }
        if has_wildcard(path) {
            checked += 1;
            if resolve_wildcard_files(app, path).is_ok_and(|list| !list.is_empty()) {
                continue;
            }
            rows.push(item);
            continue;
        }
        checked += 1;
        if !asset_target(app, path).is_ok_and(|p| p.is_file()) {
            rows.push(item)
        }
    }
    (checked, rows, skipped)
}
fn basename(p: &str) -> &str {
    p.rsplit(['/', '\\']).next().unwrap_or(p)
}
fn current(app: &App) -> Option<PathBuf> {
    app.current_root
        .lock()
        .ok()?
        .as_ref()
        .and_then(|p| canonical(p))
}
fn print_root(root: Option<&Path>) -> String {
    root.map(clean).unwrap_or_default()
}

// CLI/MCP 只允许启动方授权的目录。网页交互的目录仅用于本次扫描，不登记为素材根。
pub(super) fn run(
    app: &App,
    doc: &mut ProjectDoc,
    a: &Value,
    desktop: bool,
) -> Result<Value, String> {
    let root = current(app);
    let allowed = app.search_roots.clone();
    let mut dirs = vec![];
    for item in a["directories"].as_array().into_iter().flatten() {
        let raw = item.as_str().ok_or("搜索目录须为字符串")?;
        let dir = if raw == "@/" {
            root.clone().ok_or("未指定工程根目录，请先打开工程")?
        } else {
            directory(raw)?
        };
        if dir.parent().is_none() {
            return Err("不能检索整盘，请选素材子目录".into());
        }
        if !desktop
            && !root
                .iter()
                .chain(allowed.iter())
                .any(|r| dir.starts_with(r))
        {
            return Err("目录不在启动工程内，请由启动方追加 --media-root 目录，再重试".into());
        }
        dirs.push(dir);
    }
    let (checked, items, unsupported) = missing(app, doc);
    let mut origins: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for i in &items {
        origins
            .entry(basename(&i.value).to_lowercase())
            .or_default()
            .insert(i.value.replace('\\', "/").to_lowercase());
    }
    let idx = Index::scan(&dirs, &origins.keys().cloned().collect());
    let mut rows = vec![];
    let mut unique = 0;
    let mut conflicts = 0;
    let mut choices = BTreeMap::new();
    for c in a["choices"].as_array().into_iter().flatten() {
        let id = c["id"].as_str().ok_or("请选择条目 id")?;
        if choices
            .insert(id, c["path"].as_str().ok_or("缺少新路径")?)
            .is_some()
        {
            return Err(format!("重复选择 {id}"));
        }
    }
    let apply = a["apply"] == true;
    if apply && (choices.is_empty() || a["ifRevision"].as_str().is_none()) {
        return Err("提交须传 choices 和预览返回的 ifRevision".into());
    }
    let mut changes = vec![];
    let mut edits = vec![];
    let mut files = vec![];
    let mut portraits = BTreeMap::new();
    for item in items {
        let file = basename(&item.value);
        let k = file.to_lowercase();
        let id = item.id();
        let hits = idx.hits.get(&k);
        let count = hits.map_or(0, |v| v.len());
        let status = if count == 0 {
            "missing"
        } else if count == 1 && idx.complete() && origins[&k].len() == 1 {
            unique += 1;
            "unique"
        } else {
            conflicts += 1;
            "choose"
        };
        let pick = choices.remove(id.as_str());
        rows.push(json!({"id":id,"line":item.line,"name":item.name,"file":file,"path":item.value,"field":item.field,"group":k,"status":status,"count":count}));
        let Some(raw) = pick else { continue };
        if !local(raw) || !usable(raw) || file_kind(raw) != file_kind(&item.value) {
            return Err(format!("{}：路径含保留符号或文件类型不符", item.name));
        }
        let target = if let Some(rel) = raw.strip_prefix("@/").or_else(|| raw.strip_prefix("./")) {
            let base = root.as_ref().ok_or("尚未打开本机工程，请使用绝对路径")?;
            let joined = base.join(rel);
            if Path::new(rel)
                .components()
                .any(|c| !matches!(c, std::path::Component::Normal(_)))
            {
                return Err("相对路径不能跳出工程".into());
            }
            joined
        } else {
            PathBuf::from(raw)
        };
        if !target.is_absolute() {
            return Err("请使用绝对路径或 @/ 相对路径".into());
        }
        let file = canonical(&target)
            .filter(|f| f.is_file())
            .ok_or_else(|| format!("{}：文件已移动或无法读取，请重新搜索", item.name))?;
        let absolute = clean(&file);
        if !usable(&absolute)
            || file_kind(&absolute) != file_kind(&item.value)
            || !local(&absolute)
            || file.to_str().is_none()
            || fs::symlink_metadata(&target).map_or(true, |m| is_link(&m))
        {
            return Err("路径无效或文件是链接".into());
        }
        if !desktop && !hits.is_some_and(|group| group.contains(&absolute)) {
            return Err(format!(
                "{}：不是本次扫描候选，请同时提交 directories 与 choices",
                item.name
            ));
        }
        if !desktop && !dirs.iter().any(|r| file.starts_with(r)) {
            return Err("候选不在允许的素材目录中".into());
        }
        let next = if desktop {
            relative(&file, root.as_deref())
        } else {
            absolute.clone()
        };
        if !apply && next == item.value && !desktop {
            return Err("所选路径没有变化".into());
        }
        if item.field == "filepath" {
            portraits.insert(
                item.name.to_string(),
                (item.value.to_string(), absolute.clone()),
            );
        }
        if !item.accepts(&next) {
            return Err(format!(
                "{}：视频或粒子指令的路径不能包含逗号、竖线或等号",
                item.name
            ));
        }
        changes.push(
            json!({"id":id,"before":item.value,"after":next,"name":item.name,"field":item.field}),
        );
        edits.push((item, next));
        files.push(file);
    }
    if !choices.is_empty() {
        return Err("条目不再缺失或编号无效，请重新检测".into());
    }
    let mut result = json!({"ok":true,"root":print_root(root.as_deref()),"authorized":allowed.iter().map(|p|clean(p)).collect::<Vec<_>>(),"checked":checked,"unsupported":unsupported,"missing":rows,"candidates":idx.hits,"unique":unique,"conflicts":conflicts,"scanned":idx.scanned,"skipped":idx.skipped,"truncated":idx.truncated,"complete":idx.complete(),"changes":changes,"applied":apply});
    if apply {
        if current(app) != root {
            return Err("版本冲突：工程目录已切换，请重新检测".into());
        }
        for (item, next) in edits.into_iter().rev() {
            item.replace(doc, next);
        }
        characters::relink_portraits(doc, &portraits, root.as_deref());
        if desktop {
            app.source_files
                .lock()
                .map_err(|_| "素材登记失败")?
                .extend(files);
            result["updated"] = json!({"media":doc.media,"rgl":doc.rgl,"portraits":doc.portraits,"overrides":doc.overrides})
        }
    }
    Ok(result)
}

pub(super) fn check(app: &App) -> Value {
    let Some(mut doc) = app.last.lock().ok().and_then(|g| g.clone()) else {
        return json!({"ok":true,"checked":0,"missing":[],"skipped":"no-doc"});
    };
    run(app, &mut doc, &json!({}), false)
        .unwrap_or_else(|e| json!({"ok":false,"error":{"code":"E_RELINK","message":e}}))
}
pub(super) fn legacy_scan(app: &App, dir: &str, names: &[String]) -> Value {
    let base = match directory(dir) {
        Ok(dir) => dir,
        Err(e) => return json!({"ok":false,"error":{"code":"E_DIR","message":e}}),
    };
    let wanted = names
        .iter()
        .filter(|n| file_kind(n).is_some())
        .map(|n| n.to_lowercase())
        .collect();
    let idx = Index::scan(&[base], &wanted);
    let root = current(app);
    let mut matches = serde_json::Map::new();
    for (key, set) in &idx.hits {
        if set.len() == 1 && idx.complete() {
            let file = set.first().unwrap();
            let p = Path::new(file);
            matches.insert(key.clone(),json!({"file":basename(file),"path":relative(&canonical(p).unwrap_or_else(||p.to_owned()),root.as_deref())}));
        }
    }
    json!({"ok":true,"matches":matches,"found":matches.len(),"scanned":idx.scanned,"candidates":idx.hits,"complete":idx.complete(),"skipped":idx.skipped,"truncated":idx.truncated})
}

/// 另存到新目录时，保留旧工程中本来就在线的相对资源。默认保存行为不变。
pub(super) fn linked_copy(app: &App, doc: &ProjectDoc) -> Result<ProjectDoc, String> {
    let root = current(app);
    linked_copy_at(app, doc, root.as_deref())
}

/// 按指定基准目录把相对资源重链成绝对路径；不修改 `app.current_root`（可安全并发）。
pub(super) fn linked_copy_at(
    app: &App,
    doc: &ProjectDoc,
    root: Option<&Path>,
) -> Result<ProjectDoc, String> {
    let mut copy = doc.clone();
    let mut mapped = BTreeMap::new();
    let links: Vec<_> = references(doc, root).collect();
    for entry in links.into_iter().rev() {
        let raw = entry.value.as_str();
        if Path::new(raw).is_absolute()
            || file_kind(raw).is_none()
            || !local(raw)
            || raw.starts_with(['@', '$']) && !raw.starts_with("@/")
        {
            continue;
        }
        let Ok(path) = asset_target_with(app, root, raw) else {
            continue;
        };
        if !path.is_file() {
            continue;
        }
        let target = clean(&path);
        if !usable(&target) || !entry.accepts(&target) {
            return Err(format!("副本无法安全表示路径：{target}，请先整理素材目录"));
        }
        if entry.field == "filepath" {
            mapped.insert(entry.name.to_string(), (raw.to_string(), target.clone()));
        }
        entry.replace(&mut copy, target);
    }
    characters::relink_portraits(&mut copy, &mapped, root);
    Ok(copy)
}
