//! 在副本上改写路径。彩排重新打开刚生成的 zip；解析时完全不访问当前工程的素材目录。
use super::{
    asset_target, has_wildcard, kernel_build, media_links, resolve_wildcard_files, safe_name,
    urlencode, wildcard_match, App, ProjectDoc,
};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    fs::{self, File},
    io::{self, Write},
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use zip::{write::SimpleFileOptions as Options, CompressionMethod, ZipArchive, ZipWriter};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn stamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
}
fn file_like(s: &str) -> bool {
    let s = s.trim();
    !s.is_empty()
        && !s.starts_with('$')
        && !s.starts_with("@builtin/")
        && (s.contains(['/', '\\'])
            || Path::new(s).extension().is_some_and(|x| {
                matches!(
                    x.to_ascii_lowercase().to_str(),
                    Some(
                        "png"
                            | "jpg"
                            | "jpeg"
                            | "webp"
                            | "gif"
                            | "bmp"
                            | "svg"
                            | "mp3"
                            | "ogg"
                            | "wav"
                            | "m4a"
                            | "m4b"
                            | "flac"
                            | "aac"
                            | "aiff"
                            | "aif"
                            | "ttf"
                            | "otf"
                            | "ttc"
                            | "webm"
                            | "mp4"
                            | "mov"
                            | "mkv"
                            | "avi"
                            | "woff"
                            | "woff2"
                            | "apng"
                            | "avif"
                            | "opus"
                            | "wma"
                            | "m4v"
                            | "ogv"
                    )
                )
            }))
}
// 同一份依赖遍历用于收集和复核，含模板嵌套、立绘覆盖、台词直引配音。
fn dependencies(doc: &ProjectDoc) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut add = |s: &str| {
        let s = s.trim_matches(['\'', '"']);
        if file_like(s) {
            out.insert(s.to_owned());
        }
    };
    for link in media_links::collect(doc) {
        add(&link.value);
    }
    out
}
fn internal(src: &str) -> Option<String> {
    for (key, folder) in [("@texture/", "textures"), ("@video/", "videos")] {
        if let Some(name) = src.strip_prefix(key) {
            if !name.is_empty() && !name.contains(['/', '\\', ':']) && !name.starts_with('.') {
                return Some(format!("projects/.moworkshop/{folder}/{name}"));
            }
        }
    }
    None
}
fn portable_key(src: &str, i: usize) -> String {
    let path = Path::new(src);
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    let group = match ext.as_str() {
        "mp3" | "ogg" | "wav" | "m4a" | "m4b" | "flac" | "aac" | "opus" | "wma" | "aiff" | "aif" => "声音",
        "ttf" | "otf" | "ttc" | "woff" | "woff2" => "字体",
        "mp4" | "mkv" | "webm" | "mov" | "avi" | "ogv" | "m4v" => "视频",
        _ => "图片",
    };
    let stem =
        safe_name(&path.file_stem().unwrap_or_default().to_string_lossy()).replace("..", "-");
    format!(
        "media/{group}/{i:04}-{stem}.{}",
        ext.chars()
            .filter(char::is_ascii_alphanumeric)
            .take(12)
            .collect::<String>()
    )
}
fn remap(doc: &mut ProjectDoc, map: &HashMap<String, String>) {
    for link in media_links::collect(doc).into_iter().rev() {
        if let Some(new) = map.get(&link.value) {
            link.replace(doc, new.clone());
        }
    }
}
struct Temporary(PathBuf);
impl Drop for Temporary {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn unpack(root: &Path, zip: &Path) -> Result<usize> {
    let mut arch = ZipArchive::new(File::open(zip)?)?;
    let mut size = 0u64;
    for i in 0..arch.len() {
        let mut f = arch.by_index(i)?;
        let relative = f.enclosed_name().ok_or("压缩包路径不合法")?;
        if f.is_symlink()
            || relative
                .components()
                .any(|c| !matches!(c, Component::Normal(_)))
            || f.name().contains([':', '\\'])
        {
            return Err("工程包内出现非法路径".into());
        }
        let dest = root.join(relative);
        if f.is_dir() {
            fs::create_dir_all(&dest)?;
            continue;
        }
        fs::create_dir_all(dest.parent().ok_or("目录错误")?)?;
        let mut target = File::create_new(dest)?;
        size = size.checked_add(f.size()).ok_or("压缩包过大")?;
        if io::copy(&mut f, &mut target)? != f.size() {
            return Err("文件未完整解压".into());
        }
    }
    Ok(arch.len())
}
fn rehearse(zip: &Path, skipped: &[String]) -> Result<Value> {
    let folder = zip.parent().ok_or("缺少工程目录")?.join(format!(
        ".mw-check-{}-{}",
        std::process::id(),
        stamp()
    ));
    fs::create_dir(&folder)?;
    let temp = Temporary(folder);
    let count = unpack(&temp.0, zip)?;
    let project = temp.0.join("project");
    let copy: ProjectDoc = serde_json::from_slice(&fs::read(project.join("project.json"))?)?;
    let b = kernel_build(&copy);
    let mut missing = BTreeSet::from_iter(skipped.iter().cloned());
    let refs = dependencies(&copy);
    for src in &refs {
        if has_wildcard(src) {
            let pat_name = src.rsplit(['/', '\\']).next().unwrap_or(src);
            let ok = src
                .strip_prefix("@/media/")
                .and_then(|s| Path::new(s).parent())
                .map(|rel_dir| project.join("media").join(rel_dir))
                .is_some_and(|dir| {
                    dir.strip_prefix(&temp.0)
                        .is_ok_and(|r| r.components().all(|x| matches!(x, Component::Normal(_))))
                        && fs::read_dir(&dir).is_ok_and(|rd| {
                            rd.flatten().any(|e| {
                                e.metadata().is_ok_and(|m| m.is_file() && m.len() > 0)
                                    && wildcard_match(
                                        pat_name,
                                        &e.file_name().to_string_lossy(),
                                    )
                            })
                        })
                });
            if !ok {
                missing.insert(src.clone());
            }
            continue;
        }
        let file = internal(src).map(|p| temp.0.join(p)).or_else(|| {
            src.strip_prefix("@/media/")
                .map(|s| project.join("media").join(s))
        });
        let ok = file.is_some_and(|p| {
            p.strip_prefix(&temp.0)
                .is_ok_and(|rel| rel.components().all(|x| matches!(x, Component::Normal(_))))
                && p.metadata().is_ok_and(|m| m.is_file() && m.len() > 0)
        });
        if !ok {
            missing.insert(src.clone());
        }
    }
    let errors = b
        .diagnostics
        .errors
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>();
    fs::remove_dir_all(&temp.0)?;
    Ok(
        json!({"passed":missing.is_empty()&&errors.is_empty(),"missing":missing,"errors":errors,"entries":count,"references":refs.len(),"lines":copy.rgl.lines().count(),"cleaned":true}),
    )
}
pub(super) fn pack(app: &App, mut doc: ProjectDoc) -> Result<Value> {
    let name = format!("{}-打包.zip", safe_name(&doc.meta.name).replace("..", "-"));
    let path = app.projects.join(&name);
    let tmp = app.projects.join(format!(".pack-{}.partial", stamp()));
    let mut output = ZipWriter::new(File::create_new(&tmp)?);
    let mut skipped = vec![];
    let mut map = HashMap::new();
    let mut manifest = vec![];
    let storage = Options::default()
        .compression_method(CompressionMethod::Stored)
        .large_file(true);
    let text = Options::default().compression_method(CompressionMethod::Deflated);
    let result = (|| -> Result<()> {
        let mut owners = std::collections::BTreeMap::<String, BTreeSet<String>>::new();
        for link in media_links::collect(&doc) {
            if file_like(&link.value) {
                owners.entry(link.value).or_default().insert(link.name);
            }
        }
        for src in owners.keys().cloned() {
            if has_wildcard(&src) {
                let Ok(files) = resolve_wildcard_files(app, &src) else {
                    skipped.push(src);
                    continue;
                };
                if files.is_empty() {
                    skipped.push(src);
                    continue;
                }
                let seq_dir = format!("media/序列/{:04}", manifest.len() + 1);
                let pat_name = src.rsplit(['/', '\\']).next().unwrap_or(&src);
                map.insert(src.clone(), format!("@/{seq_dir}/{pat_name}"));
                let mut total_bytes = 0u64;
                for p in files {
                    let Ok(mut file) = File::open(&p) else {
                        continue;
                    };
                    if !file.metadata()?.is_file() || file.metadata()?.len() == 0 {
                        continue;
                    }
                    let fname = p
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_string();
                    let packed = format!("project/{seq_dir}/{fname}");
                    output.start_file(&packed, storage)?;
                    total_bytes += io::copy(&mut file, &mut output)?;
                }
                let names = owners
                    .get(&src)
                    .map(|v| v.iter().cloned().collect::<Vec<_>>())
                    .unwrap_or_default();
                manifest.push(json!({"name":names.join("、"),"packed":format!("project/{seq_dir}/{pat_name}"),"bytes":total_bytes}));
                continue;
            }
            let Ok(p) = asset_target(app, &src) else {
                skipped.push(src);
                continue;
            };
            let Ok(mut file) = File::open(&p) else {
                skipped.push(src);
                continue;
            };
            if !file.metadata()?.is_file() || file.metadata()?.len() == 0 {
                skipped.push(src);
                continue;
            }
            let packed = internal(&src).unwrap_or_else(|| {
                let key = portable_key(&src, manifest.len() + 1);
                map.insert(src.clone(), format!("@/{key}"));
                format!("project/{key}")
            });
            output.start_file(&packed, storage)?;
            let bytes = io::copy(&mut file, &mut output)?;
            let names = owners
                .get(&src)
                .map(|v| v.iter().cloned().collect::<Vec<_>>())
                .unwrap_or_default();
            manifest.push(json!({"name":names.join("、"),"packed":packed,"bytes":bytes}));
        }
        remap(&mut doc, &map);
        for (key,data) in [("project/project.json",serde_json::to_string_pretty(&doc)?),("project/script.rgl",doc.rgl.clone()),("project/media.txt",doc.media.clone()),("project/characters.tsv",doc.chars.clone()),
            ("project/README.txt",format!("解压后，将 project 文件夹改为一个未占用的工程名（例如 {}）放到摸工坊的 projects 里。有 projects/.moworkshop 素材时，请合并该文件夹到程序同名目录，不覆盖已有文件。随后用「打开工程」载入。",safe_name(&doc.meta.name))),
            ("media-index.json",serde_json::to_string_pretty(&json!({"project":doc.meta.name,"packed":manifest.len(),"media":manifest,"missing":skipped.len()}))?)] {
            output.start_file(key,text)?;output.write_all(data.as_bytes())?;
        }
        output.finish()?.sync_all()?;
        fs::rename(&tmp, &path)?;
        Ok(())
    })();
    if let Err(err) = result {
        let _ = fs::remove_file(tmp);
        return Err(err);
    }
    let report = rehearse(&path, &skipped).unwrap_or_else(
        |e| json!({"passed":false,"errors":[format!("未能完成解压彩排：{e}")],"missing":skipped}),
    );
    Ok(
        json!({"ok":true,"name":name,"path":path.to_string_lossy(),"bytes":fs::metadata(&path)?.len(),"files":manifest.len(),"skipped":skipped,"rehearsal":report,"downloadUrl":format!("/api/pack/download?name={}",urlencode(&name))}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip_offline() {
        let temp = std::env::temp_dir().join(format!("mw-pack-test-{}", stamp()));
        fs::create_dir(&temp).unwrap();
        let root = Temporary(temp);
        let mut doc = moworkshop_kernel::project::sample_doc();
        doc.rgl = "[KP]:离线彩排".into();
        doc.media
            .push_str("\n海报 = Animation(filepath='D:/offline/海报.png')\n");
        let app = App {
            frontend: root.0.clone(),
            projects: root.0.clone(),
            last: Default::default(),
            preview: Default::default(),
            current_root: std::sync::Mutex::new(Some(root.0.clone())),
            asset_roots: std::sync::Mutex::new(vec![root.0.clone()]),
            source_files: Default::default(),
            search_roots: vec![],
            rgpj: Default::default(),
            started: std::time::Instant::now(),
        };
        let before = pack(&app, doc.clone()).unwrap();
        assert_eq!(before["rehearsal"]["passed"], false);
        assert!(!before["rehearsal"]["missing"].as_array().unwrap().is_empty());
        fs::write(root.0.join("海报.png"), b"test-media").unwrap();
        doc.media = doc.media.replace("D:/offline/", "@/");
        let after = pack(&app, doc).unwrap();
        assert_eq!(after["rehearsal"]["passed"], true, "{after}");
        assert!(fs::read_dir(&root.0)
            .unwrap()
            .flatten()
            .all(|e| !e.file_name().to_string_lossy().starts_with(".mw-check")));

        // 通配符帧序列打包与彩排验证
        let mut seq_doc = moworkshop_kernel::project::sample_doc();
        seq_doc.rgl = "[KP]:通配符序列测试\n".into();
        seq_doc.media = "AnimSeq = Animation(filepath='@/sp_[0-9].png')\n".into();
        fs::write(root.0.join("sp_1.png"), b"f1").unwrap();
        fs::write(root.0.join("sp_2.png"), b"f2").unwrap();
        let seq_pack = pack(&app, seq_doc).unwrap();
        assert_eq!(seq_pack["rehearsal"]["passed"], true, "{seq_pack}");
    }
}
