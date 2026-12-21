//! 素材库文件的改名 / 删除（专业素材库右键）。
//!
//! 只动「本应用管理得到」的文件：上传进素材库的（`projects/.moworkshop/media`）和当前工程目录里的。
//! 引用的是别处的外部文件时一律拒绝——那种只在素材库解除引用，不碰磁盘上的原件。
//! 视频不在这里：它们有自己的库（`/api/perf/rename-video`、`/api/perf/delete-video`）。
use super::*;

const EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "gif", "bmp", "mp3", "wav", "flac", "ogg", "m4a", "m4b", "aac",
    "opus", "wma", "aiff", "aif", "otf", "ttf",
];

fn is_asset_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .is_some_and(|e| EXTENSIONS.contains(&e.as_str()))
}

/// 去掉 Windows 上 `canonicalize` 给的 `\\?\` 前缀（盘符路径才去，UNC 还原成 `\\服务器\共享`）。
/// 这种“原样路径”不认 8.3 短文件名（如 `RUNNER~1`，改名会报找不到文件），也不能原样写进素材定义；
/// 路径很长（超过 240 字符）时保留前缀，免得撞上传统路径长度上限。
fn plain(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy().to_string();
        let rest = if let Some(r) = s.strip_prefix(r"\\?\UNC\") {
            Some(format!(r"\\{}", r))
        } else {
            s.strip_prefix(r"\\?\")
                .filter(|r| r.as_bytes().get(1) == Some(&b':') && r.chars().count() <= 240)
                .map(str::to_string)
        };
        if let Some(r) = rest {
            return PathBuf::from(r);
        }
    }
    p
}

/// 解析素材路径并确认它归本应用管：返回 (文件, 它所在的受管目录)。
/// `@/xxx` 按当前工程目录算；绝对路径必须落在素材库目录或工程目录之内。
pub(super) fn managed(app: &App, raw: &str) -> Result<(PathBuf, PathBuf), String> {
    let raw = raw.trim();
    let (file, root) = if let Some(rel) = raw.strip_prefix("@/") {
        if rel.is_empty()
            || Path::new(rel).components().any(|c| {
                matches!(
                    c,
                    std::path::Component::ParentDir
                        | std::path::Component::RootDir
                        | std::path::Component::Prefix(_)
                )
            })
        {
            return Err("素材路径不合法".into());
        }
        let root = app
            .current_root
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .ok_or("当前没有打开工程目录")?;
        let root = plain(canonical(&root).ok_or("工程目录不可用")?);
        let file = plain(canonical(&root.join(rel)).ok_or("找不到这个素材文件")?);
        (file, root)
    } else {
        if !Path::new(raw).is_absolute() {
            return Err("只支持改工程内或素材库里的文件".into());
        }
        let file = plain(canonical(Path::new(raw)).ok_or("找不到这个素材文件")?);
        let media = canonical(&video_store::media_dir(app)).map(plain);
        let project = app
            .current_root
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .and_then(|r| canonical(&r))
            .map(plain);
        match media
            .filter(|m| file.starts_with(m))
            .or_else(|| project.filter(|p| file.starts_with(p)))
        {
            Some(root) => (file, root),
            None => {
                return Err(
                    "这个素材引用的是工程外的文件，不会改动磁盘上的原件".into(),
                )
            }
        }
    };
    if !file.starts_with(&root) || !file.is_file() || !is_asset_file(&file) {
        return Err("找不到这个素材文件".into());
    }
    Ok((file, root))
}

/// 回给前端的路径写法与传进来的一致：`@/` 开头的仍给相对写法，其余给绝对路径
fn path_text(file: &Path, root: &Path, raw: &str) -> String {
    if raw.starts_with("@/") {
        return format!(
            "@/{}",
            file.strip_prefix(root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default()
        );
    }
    file.to_string_lossy().replace('\\', "/")
}

/// 文件名里的非法字符换成下划线（Windows 不认的字符、控制字符，以及会搅乱媒体定义的等号）
fn clean_name(raw: &str) -> String {
    let mut out: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '=')
            {
                '_'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    while out.ends_with([' ', '.']) {
        out.pop();
    }
    out
}

pub(super) fn rename(app: &App, raw: &str, new_name: &str) -> Result<Value, String> {
    let raw = raw.trim();
    let (file, root) = managed(app, raw)?;
    let old = file
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();
    let ext = Path::new(&old)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let cleaned = clean_name(new_name);
    if cleaned.is_empty() {
        return Err("名称不能为空".into());
    }
    // 新名字已经带了同样的扩展名就不再补一个
    let typed = Path::new(&cleaned)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let final_name = if !typed.is_empty() && typed == ext {
        cleaned
    } else {
        format!("{cleaned}.{ext}")
    };
    if final_name.eq_ignore_ascii_case(&old) {
        return Ok(json!({ "ok": true, "unchanged": true, "path": raw, "name": old }));
    }
    let target = file.with_file_name(&final_name);
    if target.exists() {
        return Err(format!("已经有同名文件：{final_name}"));
    }
    fs::rename(&file, &target).map_err(|e| format!("重命名文件失败：{e}"))?;
    Ok(json!({
        "ok": true, "unchanged": false,
        "path": path_text(&target, &root, raw), "name": final_name, "oldPath": raw
    }))
}

pub(super) fn delete(app: &App, raw: &str) -> Result<Value, String> {
    let raw = raw.trim();
    let (file, _) = managed(app, raw)?;
    fs::remove_file(&file).map_err(|e| format!("删除文件失败：{e}"))?;
    Ok(json!({ "ok": true, "path": raw }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app_at(base: &Path, project_root: Option<PathBuf>) -> App {
        App {
            frontend: base.to_path_buf(),
            projects: base.to_path_buf(),
            last: Mutex::new(None),
            preview: Default::default(),
            asset_roots: Mutex::new(Vec::new()),
            source_files: Mutex::new(std::collections::HashSet::new()),
            search_roots: Vec::new(),
            current_root: Mutex::new(project_root),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        }
    }

    /// 临时目录里搭一个素材库：projects/.moworkshop/media 里放上传的文件，工程目录里放工程自带的文件。
    /// 每个用例一个独立子目录：测试并行跑，共用同一个目录会互相删掉对方刚建的文件。
    fn fixture() -> (PathBuf, App, PathBuf, PathBuf, PathBuf) {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let seq = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let base = std::env::temp_dir().join(format!("mw-asset-files-{}-{seq}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let media = base.join(".moworkshop").join("media");
        let project = base.join("工程").join("第一集");
        let outside = base.join("外面的共享素材");
        for dir in [&media, &project, &outside] {
            fs::create_dir_all(dir).unwrap();
        }
        let uploaded = media.join("翻页声-1a2b3c.mp3");
        let own = project.join("背景 旧名.png");
        let shared = outside.join("共用背景.png");
        fs::write(&uploaded, b"ID3").unwrap();
        fs::write(&own, b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(&shared, b"\x89PNG\r\n\x1a\n").unwrap();
        let app = app_at(&base, Some(project.clone()));
        (base, app, uploaded, own, shared)
    }

    #[cfg(windows)]
    #[test]
    fn plain_drops_the_verbatim_prefix_unless_the_path_is_long() {
        assert_eq!(plain(PathBuf::from(r"\\?\C:\a\b.png")), PathBuf::from(r"C:\a\b.png"));
        assert_eq!(plain(PathBuf::from(r"\\?\UNC\sv\share\a.png")), PathBuf::from(r"\\sv\share\a.png"));
        let long = format!(r"\\?\C:\{}", "x".repeat(300));
        assert_eq!(plain(PathBuf::from(&long)), PathBuf::from(&long));
        assert_eq!(plain(PathBuf::from(r"C:\already\plain")), PathBuf::from(r"C:\already\plain"));
    }

    #[test]
    fn rename_keeps_extension_and_reports_paths_the_way_they_came() {
        let (base, app, uploaded, own, _) = fixture();
        // 绝对路径进、绝对路径出；文件名里的冒号 / 问号换成下划线；没写扩展名自动补上
        let r = rename(&app, &uploaded.to_string_lossy(), "翻页声:下雨?").unwrap();
        assert_eq!(r["ok"], true);
        assert_eq!(r["name"], "翻页声_下雨_.mp3");
        let renamed = media(&base).join("翻页声_下雨_.mp3");
        assert!(renamed.is_file() && !uploaded.exists());
        assert!(r["path"].as_str().unwrap().replace('\\', "/").ends_with(".moworkshop/media/翻页声_下雨_.mp3"));
        // 自己带了同名扩展名就不再补
        let r = rename(&app, r["path"].as_str().unwrap(), "翻页声_下雨_.mp3").unwrap();
        assert_eq!(r["unchanged"], true);
        // 工程内文件按 @/ 相对写法进出
        let r = rename(&app, "@/背景 旧名.png", "背景 新名.png").unwrap();
        assert_eq!(r["path"], "@/背景 新名.png");
        assert!(own.with_file_name("背景 新名.png").is_file());
        // 同目录已有同名文件：拒绝，原文件不动
        fs::write(own.with_file_name("已有.png"), b"x").unwrap();
        let err = rename(&app, "@/背景 新名.png", "已有").unwrap_err();
        assert!(err.contains("同名"), "{err}");
        assert!(own.with_file_name("背景 新名.png").is_file());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn outside_files_and_odd_paths_are_refused() {
        let (base, app, _uploaded, own, shared) = fixture();
        // 工程外的共享素材：不碰
        let err = rename(&app, &shared.to_string_lossy(), "随便").unwrap_err();
        assert!(err.contains("工程外"), "{err}");
        assert!(shared.is_file());
        let err = delete(&app, &shared.to_string_lossy()).unwrap_err();
        assert!(err.contains("工程外"), "{err}");
        assert!(shared.is_file());
        // 相对路径不能爬出工程目录；不是素材的扩展名不收；空名字不收
        assert!(rename(&app, "@/../外面的共享素材/共用背景.png", "x").is_err());
        assert!(rename(&app, "@/背景 旧名.png", "   ").is_err());
        fs::write(own.with_file_name("剧本.txt"), b"x").unwrap();
        assert!(delete(&app, "@/剧本.txt").is_err());
        assert!(rename(&app, "背景 旧名.png", "x").unwrap_err().contains("只支持"));
        // 没打开工程时 @/ 无从解析
        *app.current_root.lock().unwrap() = None;
        assert!(rename(&app, "@/背景 旧名.png", "x").is_err());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn delete_removes_only_the_requested_file() {
        let (base, app, uploaded, own, shared) = fixture();
        let r = delete(&app, &uploaded.to_string_lossy()).unwrap();
        assert_eq!(r["ok"], true);
        assert!(!uploaded.exists());
        delete(&app, "@/背景 旧名.png").unwrap();
        assert!(!own.exists());
        assert!(shared.is_file(), "工程外文件不受影响");
        // 已经删掉的再删一次：明确报找不到，而不是悄悄成功
        assert!(delete(&app, &uploaded.to_string_lossy()).is_err());
        let _ = fs::remove_dir_all(&base);
    }

    fn media(base: &Path) -> PathBuf {
        base.join(".moworkshop").join("media")
    }
}
