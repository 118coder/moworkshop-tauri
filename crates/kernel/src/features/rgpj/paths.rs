//! 素材路径辅助：相对工程目录解析与允许访问的根目录。
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

/// @/ 相对工程目录；绝对路径原样
pub fn resolve_path(p: &str, proj_dir: &Path) -> String {
    if let Some(rest) = p.strip_prefix("@/") {
        return proj_dir.join(rest).to_string_lossy().to_string();
    }
    if let Some(rest) = p.strip_prefix("./") {
        return proj_dir.join(rest).to_string_lossy().to_string();
    }
    p.to_string()
}

/// 给素材通道用：从媒体定义里收集允许访问的根目录（工程目录 + 常见素材父目录）
pub fn asset_roots(proj_dir: &Path) -> Vec<PathBuf> {
    let mut v = vec![proj_dir.to_path_buf()];
    if let Some(parent) = proj_dir.parent() {
        v.push(parent.to_path_buf());
    }
    v
}

pub fn empty_object() -> Map<String, Value> {
    Map::new()
}
