//! 导出：回声兼容剧本、字幕、工程 JSON、渲染清单、剪辑表。
//!
//! 本文件是导出能力门面；各格式实现拆分在 `features/export/` 下：
//! - `script.rs`：`.rgl` / 回声安全剧本导出与还原、行演出元数据往返；
//! - `subtitle.rs`：SRT 字幕与台词 CSV；
//! - `json.rs`：工程 JSON 与渲染清单；
//! - `pr.rs` / `pr_clip.rs` / `pr_geom.rs` / `pr_timeline.rs`：Premiere Pro / FCP7 多轨 XML；
//! - `media_probe.rs`：图片尺寸与音频时长探测；
//! - `common.rs`：XML 转义、路径编码与媒体查找公共 helper。
use crate::error::{EfError, EfResult};
use crate::model::*;
use crate::syntax::{method_to_string, sound_to_string};

#[path = "features/export/common.rs"]
mod common;
#[path = "features/export/script.rs"]
mod script;
#[path = "features/export/subtitle.rs"]
mod subtitle;
#[path = "features/export/json.rs"]
mod json;
#[path = "features/export/media_probe.rs"]
mod media_probe;
#[path = "features/export/pr_clip.rs"]
mod pr_clip;
#[path = "features/export/pr_geom.rs"]
mod pr_geom;
#[path = "features/export/pr_timeline.rs"]
mod pr_timeline;
#[path = "features/export/pr.rs"]
mod pr;

use common::*;
use media_probe::{audio_duration_frames, media_image_dims};
use pr_clip::*;
use pr_geom::*;
use pr_timeline::*;

#[cfg(test)]
use script::echo_ok;
#[cfg(test)]
use subtitle::stamp;

pub use script::{
    export_doc_script, export_echo_safe_rgl, export_rgl, export_script_text, export_statement,
    restore_doc_script, restore_rgl, ECHO_MARK,
};
pub use subtitle::{export_srt, export_transcript_csv};
pub use json::{export_manifest, export_project_json};
pub use pr::{
    export_premiere_xml, export_premiere_xml_with_options, export_premiere_xml_with_tracks,
    export_premiere_xml_with_tracks_and_assets, PremiereTextAsset, PremiereTracks,
    PREMIERE_TRACK_KEYS,
};

#[cfg(test)]
#[path = "features/export/tests.rs"]
mod tests;
