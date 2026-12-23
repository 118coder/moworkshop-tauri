//! 工程 JSON 与渲染清单导出。
use super::*;

pub fn export_project_json(
    doc: &ProjectDoc,
    project: &Project,
    timeline: &Timeline,
) -> EfResult<String> {
    let obj = serde_json::json!({
        "format": "moworkshop-project",
        "version": 3,
        "doc": doc,
        "parsed": {
            "meta": project.meta,
            "config": project.config,
            "media": project.media,
            "characters": project.characters,
            "overrides": project.overrides,
            "portraits": project.portraits,
        },
        "timeline": timeline,
        "generatedBy": format!("{} {}", APP_NAME, APP_VERSION),
    });
    serde_json::to_string_pretty(&obj).map_err(|e| EfError::new("E_JSON", e.to_string()))
}

/// 渲染清单：给外部导出器（ffmpeg / 自研渲染器）的完整描述。
pub fn export_manifest(
    doc: &ProjectDoc,
    project: &Project,
    timeline: &Timeline,
) -> EfResult<String> {
    let obj = serde_json::json!({
        "format": "moworkshop-render-manifest",
        "version": 1,
        "project": {
            "name": project.meta.name,
            "author": project.meta.author,
            "look": project.meta.look,
        },
        "canvas": { "width": timeline.width, "height": timeline.height, "fps": timeline.fps, "totalFrames": timeline.total_frames },
        "audio": { "bgmVolume": doc.overrides.global.bgm_volume, "masterVolume": doc.overrides.global.master_volume },
        "segments": timeline.segments,
        "assets": timeline.assets,
        "ffmpeg": {
            "video": "ffmpeg -framerate {fps} -i frames/%06d.png -c:v libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart out.mp4",
            "alpha": "ffmpeg -framerate {fps} -i frames/%06d.png -c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le out.mov",
        },
    });
    serde_json::to_string_pretty(&obj).map_err(|e| EfError::new("E_JSON", e.to_string()))
}
