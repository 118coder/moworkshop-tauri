use std::{env, fs, path::{Path, PathBuf}};

fn main() {
    tauri_build::build();
    println!("cargo:rerun-if-changed=../frontend");
    let out = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let dest = out.join("embedded_frontend.rs");
    if env::var_os("CARGO_FEATURE_EMBEDDED_FRONTEND").is_none() {
        fs::write(
            &dest,
            "pub const ENTRIES: &[(&str, &[u8])] = &[];\npub const HASH: &str = \"\";\n",
        )
        .expect("写入空内嵌前端清单失败");
        return;
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../frontend");
    let mut files: Vec<(String, PathBuf)> = Vec::new();
    collect(&root, &root, &mut files);
    files.sort_by(|a, b| a.0.cmp(&b.0));
    let mut hash: u64 = 0xcbf29ce484222325;
    let mut total: usize = 0;
    let mut body = String::from("pub const ENTRIES: &[(&str, &[u8])] = &[\n");
    for (rel, path) in &files {
        let bytes = fs::read(path).expect("读取前端资源失败");
        total += bytes.len();
        for b in rel.as_bytes().iter().chain(bytes.iter()) {
            hash = (hash ^ *b as u64).wrapping_mul(0x100000001b3);
        }
        body.push_str(&format!(
            "    ({:?}, include_bytes!({:?})),\n",
            rel,
            path.to_string_lossy().as_ref()
        ));
    }
    body.push_str("];\n");
    body.push_str(&format!(
        "pub const HASH: &str = \"{:016x}-{:x}\";\n",
        hash, total
    ));
    fs::write(&dest, body).expect("写入内嵌前端清单失败");
}

fn collect(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    for entry in fs::read_dir(dir).expect("遍历前端目录失败") {
        let entry = entry.expect("读取前端目录项失败");
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(".webview") {
            continue;
        }
        if path.is_dir() {
            collect(root, &path, out);
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .expect("前端路径越界")
                .to_string_lossy()
                .replace('\\', "/");
            out.push((rel, path));
        }
    }
}
