use std::{env, fs, io::Write, path::{Path, PathBuf}};

fn main() {
    tauri_build::build();
    println!("cargo:rerun-if-changed=../frontend");
    println!("cargo:rerun-if-changed=resources");
    let out = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let dest = out.join("embedded_frontend.rs");
    let tools_dest = out.join("embedded_tools.rs");
    if env::var_os("CARGO_FEATURE_EMBEDDED_FRONTEND").is_none() {
        fs::write(
            &dest,
            "pub const ENTRIES: &[(&str, &[u8])] = &[];\npub const HASH: &str = \"\";\n",
        )
        .expect("写入空内嵌前端清单失败");
        fs::write(
            &tools_dest,
            "pub const TOOLS: &[(&str, &[u8], usize)] = &[];\npub const TOOLS_HASH: &str = \"\";\n",
        )
        .expect("写入空内嵌工具清单失败");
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

    // 单文件版必须自带 FFmpeg/ffprobe：否则玩家无法离线出片、转码或读取媒体信息。
    // zlib 压缩后编入 EXE，首次启动释放到本机缓存；缺失直接报错，避免产出功能残缺的包。
    let resources = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
    let tool_dir = out.join("embedded_tools");
    fs::create_dir_all(&tool_dir).expect("创建内嵌工具暂存目录失败");
    let mut thash: u64 = 0xcbf29ce484222325;
    let mut tools = String::from("pub const TOOLS: &[(&str, &[u8], usize)] = &[\n");
    for name in ["ffmpeg.exe", "ffprobe.exe", "FFMPEG-LICENSE.txt"] {
        let src = resources.join(name);
        assert!(
            src.is_file(),
            "单文件版缺少内置运行时工具 {}，请先运行 python -B tools/fetch_ffmpeg.py --dest src-tauri/resources",
            src.display()
        );
        let raw = fs::read(&src).expect("读取内置工具失败");
        let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(6));
        enc.write_all(&raw).expect("压缩内置工具失败");
        let zipped = enc.finish().expect("完成内置工具压缩失败");
        let zpath = tool_dir.join(format!("{}.zlib", name));
        fs::write(&zpath, &zipped).expect("写入压缩内置工具失败");
        for b in name.as_bytes().iter().chain(raw.iter()) {
            thash = (thash ^ *b as u64).wrapping_mul(0x100000001b3);
        }
        tools.push_str(&format!(
            "    ({:?}, include_bytes!({:?}), {}),\n",
            name,
            zpath.to_string_lossy().as_ref(),
            raw.len()
        ));
    }
    tools.push_str("];\n");
    tools.push_str(&format!("pub const TOOLS_HASH: &str = \"{:016x}\";\n", thash));
    fs::write(&tools_dest, tools).expect("写入内嵌工具清单失败");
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
