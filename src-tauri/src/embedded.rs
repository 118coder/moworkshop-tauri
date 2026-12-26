//! 单文件版：把 `frontend/` 编进 EXE，首次运行时释放到本地缓存目录。
//! 服务端仍按普通磁盘目录读取前端，因此静态资源、内置素材与离线导出都无需改动。

use std::{fs, path::{Path, PathBuf}};

include!(concat!(env!("OUT_DIR"), "/embedded_frontend.rs"));

/// 确保缓存中有一份与内嵌内容一致的前端；返回该目录。
pub fn ensure_frontend(cache_root: &Path) -> Result<PathBuf, String> {
    let target = cache_root.join(format!("frontend-{}", HASH));
    let marker = target.join(".embedded-ok");
    if marker.is_file() && target.join("index.html").is_file() {
        return Ok(target);
    }
    let tmp = cache_root.join(format!("frontend-{}-tmp-{}", HASH, std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    for (rel, bytes) in ENTRIES {
        let dest = tmp.join(rel);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建内嵌前端目录失败：{e}"))?;
        }
        fs::write(&dest, bytes).map_err(|e| format!("释放内嵌前端文件失败 {rel}：{e}"))?;
    }
    fs::write(&tmp.join(".embedded-ok"), HASH)
        .map_err(|e| format!("写入内嵌前端标记失败：{e}"))?;
    let _ = fs::remove_dir_all(&target);
    fs::rename(&tmp, &target).map_err(|e| format!("切换内嵌前端缓存失败：{e}"))?;
    Ok(target)
}
