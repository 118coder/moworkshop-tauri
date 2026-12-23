//! 视频与自定义轨道素材的路径解析：素材名 → 文件路径。

use super::super::parse::{has_video_ext, unquote};
use crate::model::Project;

pub(crate) fn resolve_video(project: &Project, src: &str) -> String {
    let s = unquote(src);
    if s.is_empty() {
        return String::new();
    }
    if let Some(m) = project.media.iter().find(|m| m.name == s) {
        if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
            if !fp.is_empty() && fp != "None" {
                return fp.replace('\\', "/");
            }
        }
    }
    let s = s.replace('\\', "/");
    let absolute = s.len() >= 3 && s.as_bytes()[1] == b':'
        || s.starts_with('/')
        || s.starts_with("@/")
        || s.starts_with("@video/")
        || s.starts_with("@builtin/")
        || s.starts_with("http://")
        || s.starts_with("https://");
    if absolute || !has_video_ext(&s) {
        return s;
    }
    // 相对路径：按工程目录（`@/`）理解，和服务端的素材通道一致
    let s = s.trim_start_matches("./");
    format!("@/{}", s)
}

/// 自定义轨道素材解析：素材名 -> 文件路径；相对路径按工程目录（`@/`）理解。
pub(crate) fn resolve_asset(project: &Project, src: &str) -> String {
    let s = unquote(src);
    if s.is_empty() {
        return String::new();
    }
    if let Some(m) = project.media.iter().find(|m| m.name == s) {
        if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
            if !fp.is_empty() && fp != "None" {
                return fp.replace('\\', "/");
            }
        }
    }
    let s = s.replace('\\', "/");
    let absolute = s.len() >= 3 && s.as_bytes()[1] == b':'
        || s.starts_with('/')
        || s.starts_with("@/")
        || s.starts_with("@video/")
        || s.starts_with("@builtin/")
        || s.starts_with("http://")
        || s.starts_with("https://");
    if absolute {
        return s;
    }
    let s = s.trim_start_matches("./");
    format!("@/{}", s)
}
