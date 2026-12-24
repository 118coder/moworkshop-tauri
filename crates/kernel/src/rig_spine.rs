//! Spine format compatibility facade (version detection, legacy JSON, 3.4-3.6 .skel, 4.x atlas).
//!
//! Shared identically by `moworkshop-rules.wasm` (offline `index.html` / `movie.html`)
//! and `moworkshop-server` (`/api/rules` and raw binary `POST /api/rig/spine/decode-skel`).
//! Binary layouts follow the official EsotericSoftware/spine-runtimes 3.4.02, 3.5.51, and 3.6.53 specs.

#[path = "features/rig_spine/base64.rs"]
mod base64;
#[path = "features/rig_spine/version.rs"]
mod version;
#[path = "features/rig_spine/json_norm.rs"]
mod json_norm;
#[path = "features/rig_spine/binary_reader.rs"]
mod binary_reader;
#[path = "features/rig_spine/binary_att.rs"]
mod binary_att;
#[path = "features/rig_spine/binary_anim.rs"]
mod binary_anim;
#[path = "features/rig_spine/binary_skel.rs"]
mod binary_skel;
#[path = "features/rig_spine/atlas.rs"]
mod atlas;

#[cfg(test)]
#[path = "features/rig_spine/tests.rs"]
mod tests;

pub use self::atlas::{looks_like_atlas, normalize_atlas_for_3x, parse_atlas_pages};
pub use self::base64::decode_base64;
pub use self::binary_skel::decode_legacy_skel;
pub use self::json_norm::normalize_json;
pub use self::version::{detect_version_bytes, infer_json_version, is_legacy_minor, minor_of, normalize_version};
