//! Pure-Rust Spine format detection, legacy JSON normalization (2.1 / 3.0–3.7 / 3.8.75 → 3.8),
//! binary `.skel` decoding (3.4 / 3.5 / 3.6 → 3.8 JSON), and TextureAtlas normalization (4.x → 3.x).
//!
//! Shared identically by `moworkshop-rules.wasm` (offline `index.html` / `movie.html`)
//! and `moworkshop-server` (`/api/rules` and raw binary `POST /api/rig/spine/decode-skel`).
//! Binary layouts follow the official EsotericSoftware/spine-runtimes 3.4.02, 3.5.51, and 3.6.53 specs.

use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

const TRANSFORM_MODES: &[&str] = &[
    "normal",
    "onlyTranslation",
    "noRotationOrReflection",
    "noScale",
    "noScaleOrReflection",
];
const BLEND_MODES: &[&str] = &["normal", "additive", "multiply", "screen"];
const POSITION_MODES: &[&str] = &["fixed", "percent"];
const SPACING_MODES: &[&str] = &["length", "fixed", "percent"];
const ROTATE_MODES: &[&str] = &["tangent", "chain", "chainScale"];
const ATTACHMENT_TYPES: &[&str] = &[
    "region",
    "boundingbox",
    "mesh",
    "linkedmesh",
    "path",
    "point",
    "clipping",
];

const MAX_COUNT: usize = 100_000;
const MAX_ITEMS: usize = 10_000;
const MAX_STR_LEN: usize = 1_048_576;
const MAX_B64_BYTES: usize = 32 * 1024 * 1024;

// ---------- Base64 helper (zero external crates) ----------

fn b64_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

/// Decodes standard Base64 (ignoring ASCII whitespace) with a strict byte limit.
pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut quad = [0u8; 4];
    let mut qlen = 0usize;
    let mut pad = 0usize;
    let mut out = Vec::with_capacity((input.len() / 4).saturating_mul(3));
    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            if pad >= 2 {
                return Err("Base64 填充无效".into());
            }
            quad[qlen] = 0;
            qlen += 1;
            pad += 1;
        } else {
            if pad > 0 {
                return Err("Base64 内容损坏".into());
            }
            quad[qlen] = b64_val(b).ok_or_else(|| "Base64 包含非法字符".to_string())?;
            qlen += 1;
        }
        if qlen == 4 {
            if pad > 2 {
                return Err("Base64 填充无效".into());
            }
            let n = ((quad[0] as u32) << 18)
                | ((quad[1] as u32) << 12)
                | ((quad[2] as u32) << 6)
                | (quad[3] as u32);
            out.push(((n >> 16) & 0xff) as u8);
            if pad < 2 {
                out.push(((n >> 8) & 0xff) as u8);
            }
            if pad < 1 {
                out.push((n & 0xff) as u8);
            }
            if out.len() > MAX_B64_BYTES {
                return Err("二进制数据超过 32 MB 上限".into());
            }
            qlen = 0;
            pad = 0;
        }
    }
    if qlen != 0 {
        return Err("Base64 长度不完整".into());
    }
    Ok(out)
}

// ---------- Version parsing & detection ----------

/// Parses `maj.min[.patch][suffix]` into `maj.min.patch[suffix]`.
pub fn normalize_version(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let bytes = s.as_bytes();
    let mut i = 0usize;
    let maj_start = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == maj_start || i >= bytes.len() || bytes[i] != b'.' {
        return None;
    }
    let maj = &s[maj_start..i];
    i += 1;
    let min_start = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == min_start {
        return None;
    }
    let min = &s[min_start..i];
    let patch = if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        let p_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == p_start {
            // Trailing dot without digits is invalid.
            return None;
        }
        &s[p_start..i]
    } else {
        "0"
    };
    let suffix = &s[i..];
    if !suffix
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'+' | b'_' | b'.'))
    {
        return None;
    }
    Some(format!("{maj}.{min}.{patch}{suffix}"))
}

pub fn minor_of(version: &str) -> String {
    let s = version.trim();
    let mut parts = s.split('.');
    match (parts.next(), parts.next()) {
        (Some(maj), Some(min))
            if !maj.is_empty()
                && !min.is_empty()
                && maj.bytes().all(|b| b.is_ascii_digit())
                && min.bytes().all(|b| b.is_ascii_digit()) =>
        {
            format!("{maj}.{min}")
        }
        _ => String::new(),
    }
}

pub fn is_legacy_minor(minor: &str) -> bool {
    let Some((maj_s, min_s)) = minor.split_once('.') else {
        return false;
    };
    let (Ok(maj), Ok(min)) = (maj_s.parse::<u32>(), min_s.parse::<u32>()) else {
        return false;
    };
    maj == 2 || (maj == 3 && min <= 6)
}

fn non_empty_str<'a>(v: Option<&'a Value>) -> Option<&'a str> {
    v.and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub fn infer_json_version(json: &Value) -> Option<String> {
    let obj = json.as_object()?;
    if let Some(raw) = non_empty_str(obj.get("skeleton").and_then(|s| s.get("spine"))) {
        if let Some(norm) = normalize_version(raw) {
            return Some(norm);
        }
    }
    // Heuristic fallback only when skeleton.spine is absent in legacy exports.
    let anims = obj.get("animations").and_then(Value::as_object);
    if let Some(anims) = anims {
        if anims.values().any(|a| {
            a.get("ffd").is_some()
                || a.get("bones")
                    .and_then(Value::as_object)
                    .is_some_and(|bm| {
                        bm.values()
                            .any(|b| b.get("flipX").is_some() || b.get("flipY").is_some())
                    })
        }) {
            return Some("2.1.27".into());
        }
    }
    if obj
        .get("bones")
        .and_then(Value::as_array)
        .is_some_and(|bones| {
            bones.iter().any(|b| {
                b.as_object().is_some_and(|m| {
                    m.contains_key("flipX")
                        || m.contains_key("flipY")
                        || m.contains_key("inheritScale")
                        || m.contains_key("inheritRotation")
                })
            })
        })
    {
        return Some("2.1.27".into());
    }
    if let Some(anims) = anims {
        if anims.values().any(|a| {
            a.get("slots")
                .and_then(Value::as_object)
                .is_some_and(|sm| {
                    sm.values().any(|s| {
                        s.get("rgba").is_some()
                            || s.get("rgba2").is_some()
                            || s.get("rgb").is_some()
                            || s.get("alpha").is_some()
                    })
                })
        }) {
            return Some("4.0.0".into());
        }
        if anims.values().any(|a| {
            a.get("bones")
                .and_then(Value::as_object)
                .is_some_and(|bm| {
                    bm.values().any(|b| {
                        b.get("rotate")
                            .and_then(Value::as_array)
                            .is_some_and(|keys| {
                                keys.iter().any(|k| {
                                    k.as_object().is_some_and(|m| {
                                        m.contains_key("value") && !m.contains_key("angle")
                                    })
                                })
                            })
                    })
                })
        }) {
            return Some("4.0.0".into());
        }
    }
    if obj.contains_key("physics")
        || anims.is_some_and(|am| am.values().any(|a| a.get("physics").is_some()))
    {
        return Some("4.2.0".into());
    }
    if anims.is_some_and(|am| am.values().any(|a| a.get("paths").is_some())) {
        return Some("3.7.0".into());
    }
    if obj.get("skins").is_some_and(Value::is_object) {
        return Some("3.7.0".into());
    }
    if obj
        .get("bones")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty())
        || obj
            .get("slots")
            .and_then(Value::as_array)
            .is_some_and(|a| !a.is_empty())
    {
        return Some("3.8.0".into());
    }
    None
}

fn read_header_varint_string(bytes: &[u8], mut at: usize) -> Option<(Option<String>, usize)> {
    let mut n: i32 = 0;
    let mut shift = 0u32;
    loop {
        if at >= bytes.len() || shift > 28 {
            return None;
        }
        let next = bytes[at];
        at += 1;
        n |= ((next & 0x7f) as i32) << shift;
        if (next & 0x80) == 0 {
            break;
        }
        shift += 7;
    }
    if n == 0 {
        return Some((None, at));
    }
    if !(0..=1024).contains(&n) {
        return None;
    }
    let len = (n - 1) as usize;
    let end = at.checked_add(len)?;
    if end > bytes.len() {
        return None;
    }
    let s = std::str::from_utf8(&bytes[at..end]).ok()?.to_string();
    Some((Some(s), end))
}

/// Detects Spine version from a binary `.skel` header without sniffing arbitrary payload bytes.
/// Binary 2.x/3.x stores length-prefixed hash + version at byte 0; 4.x stores 8 hash bytes then version at byte 8.
pub fn detect_version_bytes(bytes: &[u8]) -> Result<String, String> {
    let old_ver = read_header_varint_string(bytes, 0)
        .and_then(|(_, after_hash)| read_header_varint_string(bytes, after_hash))
        .and_then(|(s, _)| s);
    let new_ver = read_header_varint_string(bytes, 8).and_then(|(s, _)| s);
    for candidate in [new_ver, old_ver].into_iter().flatten() {
        if let Some(norm) = normalize_version(&candidate) {
            return Ok(norm);
        }
    }
    Err("无法从文件头识别 Spine 骨骼版本。文件可能未完整导出或采用了私有格式，请从原工程重新导出标准 JSON / SKEL".into())
}

// ---------- JSON normalization (2.1 / 3.0–3.7 / 3.8.75 → 3.8) ----------

fn json_num(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(0.0),
        Value::String(s) => s.trim().parse::<f64>().unwrap_or(0.0),
        Value::Bool(true) => 1.0,
        _ => 0.0,
    }
}

fn convert_curve_obj(obj: &mut Map<String, Value>) {
    let Some(curve) = obj.get("curve").cloned() else {
        return;
    };
    match curve {
        Value::Array(arr) => {
            if arr.len() >= 4 {
                obj.insert("curve".into(), json!(json_num(&arr[0])));
                obj.insert("c2".into(), json!(json_num(&arr[1])));
                obj.insert("c3".into(), json!(json_num(&arr[2])));
                obj.insert("c4".into(), json!(json_num(&arr[3])));
            } else {
                obj.remove("curve");
            }
        }
        Value::Null => {
            obj.remove("curve");
        }
        Value::String(ref s) if s == "linear" => {
            obj.remove("curve");
        }
        _ => {}
    }
}

fn convert_curve_list(val: Option<&mut Value>) {
    let Some(Value::Array(list)) = val else {
        return;
    };
    for item in list {
        if let Some(obj) = item.as_object_mut() {
            convert_curve_obj(obj);
        }
    }
}

fn inherit_to_transform(bone: &mut Map<String, Value>) {
    if bone.contains_key("transform") {
        return;
    }
    let ir = bone
        .get("inheritRotation")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let is_ = bone
        .get("inheritScale")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    if ir && is_ {
        return;
    }
    let mode = match (ir, is_) {
        (false, false) => "onlyTranslation",
        (false, true) => "noRotationOrReflection",
        (true, false) => "noScale",
        (true, true) => unreachable!(),
    };
    bone.insert("transform".into(), Value::String(mode.into()));
}

fn normalize_attachments(attachments: &mut Map<String, Value>) {
    for slot_val in attachments.values_mut() {
        let Some(slot_map) = slot_val.as_object_mut() else {
            continue;
        };
        for att_val in slot_map.values_mut() {
            let Some(att) = att_val.as_object_mut() else {
                continue;
            };
            let ty = att.get("type").and_then(Value::as_str).unwrap_or("");
            if ty == "skinnedmesh" {
                att.insert("type".into(), Value::String("mesh".into()));
            } else if ty == "linkedmesh" && att.contains_key("inheritDeform") && !att.contains_key("deform") {
                let d = att
                    .remove("inheritDeform")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                att.insert("deform".into(), Value::Bool(d));
            }
        }
    }
}

/// Ensures any slot targeted by a `twoColor` timeline has a setup `dark` color,
/// avoiding null-dereference crashes in `spine-webgl.js` 3.8 `TwoColorTimeline.apply`.
fn ensure_two_color_dark_slots(doc: &mut Map<String, Value>) {
    let mut needs_dark = BTreeSet::new();
    if let Some(anims) = doc.get("animations").and_then(Value::as_object) {
        for anim in anims.values() {
            let Some(slots) = anim.get("slots").and_then(Value::as_object) else {
                continue;
            };
            for (slot_name, tl) in slots {
                if tl
                    .get("twoColor")
                    .and_then(Value::as_array)
                    .is_some_and(|a| !a.is_empty())
                {
                    needs_dark.insert(slot_name.clone());
                }
            }
        }
    }
    if needs_dark.is_empty() {
        return;
    }
    if let Some(slots) = doc.get_mut("slots").and_then(Value::as_array_mut) {
        for slot in slots {
            let Some(s) = slot.as_object_mut() else {
                continue;
            };
            let Some(name) = s.get("name").and_then(Value::as_str) else {
                continue;
            };
            if needs_dark.contains(name)
                && matches!(s.get("dark").and_then(Value::as_str), None | Some(""))
            {
                s.insert("dark".into(), Value::String("000000".into()));
            }
        }
    }
}

fn convert_flip_timelines(bone_map: &mut Map<String, Value>) {
    let has_flip = bone_map.contains_key("flipX") || bone_map.contains_key("flipY");
    if !has_flip {
        return;
    }
    let flip_x = bone_map.remove("flipX");
    let flip_y = bone_map.remove("flipY");
    if bone_map.contains_key("scale") {
        return;
    }
    let mut times: BTreeMap<u64, (f64, f64, f64)> = BTreeMap::new();
    if let Some(Value::Array(list)) = flip_x {
        for f in list {
            let t = f.get("time").map(json_num).unwrap_or(0.0);
            let k = if t == 0.0 { 0.0f64.to_bits() } else { t.to_bits() };
            let entry = times.entry(k).or_insert((t, 1.0, 1.0));
            entry.1 = if f.get("x").and_then(Value::as_bool).unwrap_or(false) {
                -1.0
            } else {
                1.0
            };
        }
    }
    if let Some(Value::Array(list)) = flip_y {
        for f in list {
            let t = f.get("time").map(json_num).unwrap_or(0.0);
            let k = if t == 0.0 { 0.0f64.to_bits() } else { t.to_bits() };
            let entry = times.entry(k).or_insert((t, 1.0, 1.0));
            entry.2 = if f.get("y").and_then(Value::as_bool).unwrap_or(false) {
                -1.0
            } else {
                1.0
            };
        }
    }
    if times.is_empty() {
        return;
    }
    let mut rows: Vec<(f64, f64, f64)> = times.into_values().collect();
    rows.sort_by(|a, b| a.0.total_cmp(&b.0));
    let scale_keys: Vec<Value> = rows
        .into_iter()
        .map(|(t, x, y)| json!({ "time": t, "x": x, "y": y }))
        .collect();
    bone_map.insert("scale".into(), Value::Array(scale_keys));
}

pub fn normalize_json(raw: &Value, explicit_version: Option<&str>) -> Result<Value, String> {
    let mut root = raw
        .as_object()
        .cloned()
        .ok_or_else(|| "骨骼 JSON 根节点必须是对象".to_string())?;
    let version = explicit_version
        .and_then(normalize_version)
        .or_else(|| infer_json_version(raw))
        .unwrap_or_default();
    let minor = minor_of(&version);
    let legacy = is_legacy_minor(&minor);
    let mut converted = false;

    let raw_spine = root
        .get("skeleton")
        .and_then(|s| s.get("spine"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let skeleton = root
        .entry("skeleton".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    if !skeleton.is_object() {
        *skeleton = Value::Object(Map::new());
    }
    if let Some(skel_obj) = skeleton.as_object_mut() {
        if legacy || minor == "3.7" || version == "3.8.75" {
            skel_obj.insert("spine".into(), Value::String("3.8.99".into()));
            converted = true;
        } else if minor == "3.8" && raw_spine.as_deref() != Some(version.as_str()) {
            skel_obj.insert("spine".into(), Value::String(version.clone()));
        }
    }

    if let Some(Value::Array(bones)) = root.get_mut("bones") {
        for bone in bones {
            let Some(b) = bone.as_object_mut() else {
                continue;
            };
            if let Some(fx) = b.remove("flipX") {
                if fx.as_bool().unwrap_or(false) {
                    let sx = b.get("scaleX").map(json_num).unwrap_or(1.0);
                    b.insert("scaleX".into(), json!(-sx));
                    converted = true;
                }
            }
            if let Some(fy) = b.remove("flipY") {
                if fy.as_bool().unwrap_or(false) {
                    let sy = b.get("scaleY").map(json_num).unwrap_or(1.0);
                    b.insert("scaleY".into(), json!(-sy));
                    converted = true;
                }
            }
            if b.contains_key("inheritRotation") || b.contains_key("inheritScale") {
                inherit_to_transform(b);
                b.remove("inheritRotation");
                b.remove("inheritScale");
                converted = true;
            }
        }
    }

    if let Some(Value::Array(slots)) = root.get_mut("slots") {
        for slot in slots {
            let Some(s) = slot.as_object_mut() else {
                continue;
            };
            if matches!(s.get("dark"), Some(Value::Null))
                || s.get("dark").and_then(Value::as_str) == Some("")
            {
                s.remove("dark");
            }
        }
    }

    if let Some(skins_val) = root.get("skins").cloned() {
        if let Value::Object(skins_map) = skins_val {
            let arr: Vec<Value> = skins_map
                .into_iter()
                .map(|(name, attachments)| json!({ "name": name, "attachments": attachments }))
                .collect();
            root.insert("skins".into(), Value::Array(arr));
            converted = true;
        }
    }
    if let Some(Value::Array(skins)) = root.get_mut("skins") {
        for skin in skins {
            if let Some(atts) = skin.get_mut("attachments").and_then(Value::as_object_mut) {
                normalize_attachments(atts);
            }
        }
    }

    if let Some(Value::Object(anims)) = root.get_mut("animations") {
        for anim_val in anims.values_mut() {
            let Some(anim) = anim_val.as_object_mut() else {
                continue;
            };
            if !anim.contains_key("path") {
                if let Some(v) = anim.remove("paths") {
                    anim.insert("path".into(), v);
                    converted = true;
                }
            }
            if !anim.contains_key("drawOrder") {
                if let Some(v) = anim.remove("draworder") {
                    anim.insert("drawOrder".into(), v);
                    converted = true;
                }
            }
            if !anim.contains_key("deform") {
                if let Some(v) = anim.remove("ffd") {
                    anim.insert("deform".into(), v);
                    converted = true;
                }
            }
            if let Some(Value::Object(slots)) = anim.get_mut("slots") {
                for slot_map in slots.values_mut() {
                    let Some(sm) = slot_map.as_object_mut() else {
                        continue;
                    };
                    convert_curve_list(sm.get_mut("color"));
                    convert_curve_list(sm.get_mut("twoColor"));
                    if let Some(Value::Array(tc)) = sm.get_mut("twoColor") {
                        for frame in tc {
                            if let Some(dark) = frame
                                .get("dark")
                                .and_then(Value::as_str)
                                .filter(|d| d.len() == 8)
                            {
                                let rgb = dark[..6].to_string();
                                if let Some(fo) = frame.as_object_mut() {
                                    fo.insert("dark".into(), Value::String(rgb));
                                }
                            }
                        }
                    }
                }
            }
            if let Some(Value::Object(bones)) = anim.get_mut("bones") {
                for bone_map in bones.values_mut() {
                    let Some(bm) = bone_map.as_object_mut() else {
                        continue;
                    };
                    for key in ["rotate", "translate", "scale", "shear"] {
                        convert_curve_list(bm.get_mut(key));
                    }
                    if bm.contains_key("flipX") || bm.contains_key("flipY") {
                        convert_flip_timelines(bm);
                        converted = true;
                    }
                }
            }
            if let Some(Value::Object(ik)) = anim.get_mut("ik") {
                for list in ik.values_mut() {
                    convert_curve_list(Some(list));
                }
            }
            if let Some(Value::Object(tc)) = anim.get_mut("transform") {
                for list in tc.values_mut() {
                    convert_curve_list(Some(list));
                }
            }
            if let Some(Value::Object(pm)) = anim.get_mut("path") {
                for p_val in pm.values_mut() {
                    if let Some(p_map) = p_val.as_object_mut() {
                        for list in p_map.values_mut() {
                            convert_curve_list(Some(list));
                        }
                    }
                }
            }
            if let Some(Value::Object(dm)) = anim.get_mut("deform") {
                for s_val in dm.values_mut() {
                    if let Some(s_map) = s_val.as_object_mut() {
                        for slot_val in s_map.values_mut() {
                            if let Some(slot_map) = slot_val.as_object_mut() {
                                for list in slot_map.values_mut() {
                                    convert_curve_list(Some(list));
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    ensure_two_color_dark_slots(&mut root);
    let note = if legacy {
        format!("已自动兼容转换 Spine {version} → 3.8")
    } else if minor == "3.7" {
        "已兼容 Spine 3.7 曲线与路径字段".to_string()
    } else if version == "3.8.75" {
        "已兼容修复 Spine 3.8.75 导出".to_string()
    } else {
        String::new()
    };
    Ok(json!({
        "json": Value::Object(root),
        "converted": converted,
        "version": version,
        "note": note,
    }))
}

// ---------- Binary reader for Spine 3.4 / 3.5 / 3.6 (.skel) ----------

struct BinReader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> BinReader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, at: 0 }
    }
    fn need(&self, n: usize) -> Result<(), String> {
        self.at
            .checked_add(n)
            .filter(|&end| end <= self.bytes.len())
            .map(|_| ())
            .ok_or_else(|| "骨骼二进制数据意外截断".to_string())
    }
    fn read_u8(&mut self) -> Result<u8, String> {
        self.need(1)?;
        let b = self.bytes[self.at];
        self.at += 1;
        Ok(b)
    }
    fn read_i8(&mut self) -> Result<i8, String> {
        Ok(self.read_u8()? as i8)
    }
    fn read_bool(&mut self) -> Result<bool, String> {
        Ok(self.read_u8()? != 0)
    }
    fn read_u16(&mut self) -> Result<u16, String> {
        self.need(2)?;
        let arr = [self.bytes[self.at], self.bytes[self.at + 1]];
        self.at += 2;
        Ok(u16::from_be_bytes(arr))
    }
    fn read_i32(&mut self) -> Result<i32, String> {
        self.need(4)?;
        let arr = [
            self.bytes[self.at],
            self.bytes[self.at + 1],
            self.bytes[self.at + 2],
            self.bytes[self.at + 3],
        ];
        self.at += 4;
        Ok(i32::from_be_bytes(arr))
    }
    fn read_u32(&mut self) -> Result<u32, String> {
        Ok(self.read_i32()? as u32)
    }
    fn read_f32(&mut self) -> Result<f64, String> {
        self.need(4)?;
        let arr = [
            self.bytes[self.at],
            self.bytes[self.at + 1],
            self.bytes[self.at + 2],
            self.bytes[self.at + 3],
        ];
        self.at += 4;
        let v = f32::from_be_bytes(arr) as f64;
        if !v.is_finite() {
            return Err("骨骼二进制包含无效浮点数".into());
        }
        Ok(v)
    }
    fn read_int(&mut self, optimize_positive: bool) -> Result<i32, String> {
        let b = self.read_u8()?;
        let mut r = (b & 0x7f) as u32;
        if (b & 0x80) != 0 {
            let b = self.read_u8()?;
            r |= ((b & 0x7f) as u32) << 7;
            if (b & 0x80) != 0 {
                let b = self.read_u8()?;
                r |= ((b & 0x7f) as u32) << 14;
                if (b & 0x80) != 0 {
                    let b = self.read_u8()?;
                    r |= ((b & 0x7f) as u32) << 21;
                    if (b & 0x80) != 0 {
                        let b = self.read_u8()?;
                        r |= ((b & 0x7f) as u32) << 28;
                    }
                }
            }
        }
        if optimize_positive {
            Ok(r as i32)
        } else {
            Ok(((r >> 1) as i32) ^ 0i32.wrapping_sub((r & 1) as i32))
        }
    }
    fn read_index(&mut self, len: usize, label: &str) -> Result<usize, String> {
        let idx = self.read_int(true)?;
        if idx < 0 || (idx as usize) >= len {
            return Err(format!("{label}索引无效 ({idx})"));
        }
        Ok(idx as usize)
    }
    fn read_count(&mut self, label: &str) -> Result<usize, String> {
        let n = self.read_int(true)?;
        if n < 0 || (n as usize) > MAX_ITEMS {
            return Err(format!("{label}数量无效 ({n})"));
        }
        Ok(n as usize)
    }
    fn read_string(&mut self) -> Result<Option<String>, String> {
        let n = self.read_int(true)?;
        if n == 0 {
            return Ok(None);
        }
        if n == 1 {
            return Ok(Some(String::new()));
        }
        if n < 0 {
            return Err("骨骼字符串长度无效".into());
        }
        let len = (n - 1) as usize;
        if len > MAX_STR_LEN {
            return Err("骨骼字符串长度无效".into());
        }
        self.need(len)?;
        let s = std::str::from_utf8(&self.bytes[self.at..self.at + len])
            .map_err(|_| "骨骼字符串不是合法 UTF-8".to_string())?
            .to_string();
        self.at += len;
        Ok(Some(s))
    }
    fn read_rgba_hex(&mut self) -> Result<String, String> {
        Ok(format!("{:08x}", self.read_u32()?))
    }
    fn read_rgb_hex(&mut self) -> Result<String, String> {
        Ok(format!("{:06x}", self.read_u32()? & 0xff_ffff))
    }
    fn read_curve(&mut self, frame: &mut Map<String, Value>) -> Result<(), String> {
        let ty = self.read_u8()?;
        if ty == 1 {
            frame.insert("curve".into(), Value::String("stepped".into()));
        } else if ty == 2 {
            frame.insert("curve".into(), json!(self.read_f32()?));
            frame.insert("c2".into(), json!(self.read_f32()?));
            frame.insert("c3".into(), json!(self.read_f32()?));
            frame.insert("c4".into(), json!(self.read_f32()?));
        }
        Ok(())
    }
    fn read_short_array(&mut self) -> Result<Vec<Value>, String> {
        let n = self.read_int(true)?;
        if n < 0 || (n as usize) > MAX_COUNT * 3 {
            return Err("索引数组长度无效".into());
        }
        let mut out = Vec::with_capacity(n as usize);
        for _ in 0..(n as usize) {
            out.push(json!(self.read_u16()?));
        }
        Ok(out)
    }
    fn read_vertices(&mut self, vertex_count: usize) -> Result<Vec<Value>, String> {
        if vertex_count > MAX_COUNT {
            return Err("顶点数量无效".into());
        }
        let weighted = self.read_bool()?;
        if !weighted {
            let mut arr = Vec::with_capacity(vertex_count * 2);
            for _ in 0..(vertex_count * 2) {
                arr.push(json!(self.read_f32()?));
            }
            return Ok(arr);
        }
        let mut arr = Vec::new();
        for _ in 0..vertex_count {
            let bone_count = self.read_int(true)?;
            if !(0..=64).contains(&bone_count) {
                return Err("顶点权重骨骼数量无效".into());
            }
            arr.push(json!(bone_count));
            for _ in 0..(bone_count as usize) {
                arr.push(json!(self.read_int(true)?));
                arr.push(json!(self.read_f32()?));
                arr.push(json!(self.read_f32()?));
                arr.push(json!(self.read_f32()?));
            }
        }
        Ok(arr)
    }
}

fn read_attachment(
    r: &mut BinReader<'_>,
    att_name: &str,
    slot_names: &[String],
    nonessential: bool,
) -> Result<Value, String> {
    let name = r
        .read_string()?
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| att_name.to_string());
    let type_idx = r.read_u8()? as usize;
    let ty = *ATTACHMENT_TYPES
        .get(type_idx)
        .ok_or_else(|| format!("未知附件类型 {type_idx}"))?;
    match ty {
        "region" => {
            let p = r.read_string()?;
            let rot = r.read_f32()?;
            let x = r.read_f32()?;
            let y = r.read_f32()?;
            let sx = r.read_f32()?;
            let sy = r.read_f32()?;
            let w = r.read_f32()?;
            let h = r.read_f32()?;
            let col = r.read_rgba_hex()?;
            let mut obj = Map::new();
            obj.insert("rotation".into(), json!(rot));
            obj.insert("x".into(), json!(x));
            obj.insert("y".into(), json!(y));
            obj.insert("scaleX".into(), json!(sx));
            obj.insert("scaleY".into(), json!(sy));
            obj.insert("width".into(), json!(w));
            obj.insert("height".into(), json!(h));
            if let Some(path) = p.filter(|s| !s.is_empty() && s != att_name) {
                obj.insert("path".into(), Value::String(path));
            }
            if name != att_name {
                obj.insert("name".into(), Value::String(name));
            }
            if col != "ffffffff" {
                obj.insert("color".into(), Value::String(col));
            }
            Ok(Value::Object(obj))
        }
        "boundingbox" => {
            let vc_raw = r.read_int(true)?;
            if vc_raw < 0 || (vc_raw as usize) > MAX_COUNT {
                return Err("顶点数量无效".into());
            }
            let vc = vc_raw as usize;
            let verts = r.read_vertices(vc)?;
            if nonessential {
                let _ = r.read_u32()?;
            }
            Ok(json!({ "type": "boundingbox", "vertexCount": vc, "vertices": verts }))
        }
        "mesh" => {
            let p = r.read_string()?;
            let col = r.read_rgba_hex()?;
            let vc_raw = r.read_int(true)?;
            if vc_raw < 0 || (vc_raw as usize) > MAX_COUNT {
                return Err("网格顶点数无效".into());
            }
            let vc = vc_raw as usize;
            let mut uvs = Vec::with_capacity(vc * 2);
            for _ in 0..(vc * 2) {
                uvs.push(json!(r.read_f32()?));
            }
            let triangles = r.read_short_array()?;
            let verts = r.read_vertices(vc)?;
            let hull = r.read_int(true)?;
            let mut obj = Map::new();
            obj.insert("type".into(), Value::String("mesh".into()));
            obj.insert("uvs".into(), Value::Array(uvs));
            obj.insert("triangles".into(), Value::Array(triangles));
            obj.insert("vertices".into(), Value::Array(verts));
            obj.insert("hull".into(), json!(hull));
            if let Some(path) = p.filter(|s| !s.is_empty() && s != att_name) {
                obj.insert("path".into(), Value::String(path));
            }
            if name != att_name {
                obj.insert("name".into(), Value::String(name));
            }
            if col != "ffffffff" {
                obj.insert("color".into(), Value::String(col));
            }
            if nonessential {
                obj.insert("edges".into(), Value::Array(r.read_short_array()?));
                obj.insert("width".into(), json!(r.read_f32()?));
                obj.insert("height".into(), json!(r.read_f32()?));
            }
            Ok(Value::Object(obj))
        }
        "linkedmesh" => {
            let p = r.read_string()?;
            let col = r.read_rgba_hex()?;
            let skin_name = r.read_string()?;
            let parent = r.read_string()?;
            let inherit_deform = r.read_bool()?;
            let mut obj = Map::new();
            obj.insert("type".into(), Value::String("linkedmesh".into()));
            if let Some(par) = parent {
                obj.insert("parent".into(), Value::String(par));
            }
            obj.insert("deform".into(), Value::Bool(inherit_deform));
            if let Some(sn) = skin_name.filter(|s| !s.is_empty()) {
                obj.insert("skin".into(), Value::String(sn));
            }
            if let Some(path) = p.filter(|s| !s.is_empty() && s != att_name) {
                obj.insert("path".into(), Value::String(path));
            }
            if name != att_name {
                obj.insert("name".into(), Value::String(name));
            }
            if col != "ffffffff" {
                obj.insert("color".into(), Value::String(col));
            }
            if nonessential {
                obj.insert("width".into(), json!(r.read_f32()?));
                obj.insert("height".into(), json!(r.read_f32()?));
            }
            Ok(Value::Object(obj))
        }
        "path" => {
            let closed = r.read_bool()?;
            let constant_speed = r.read_bool()?;
            let vc_raw = r.read_int(true)?;
            if vc_raw < 0 || (vc_raw as usize) > MAX_COUNT {
                return Err("顶点数量无效".into());
            }
            let vc = vc_raw as usize;
            let verts = r.read_vertices(vc)?;
            let mut lengths = Vec::with_capacity(vc / 3);
            for _ in 0..(vc / 3) {
                lengths.push(json!(r.read_f32()?));
            }
            if nonessential {
                let _ = r.read_u32()?;
            }
            Ok(json!({
                "type": "path",
                "closed": closed,
                "constantSpeed": constant_speed,
                "vertexCount": vc,
                "vertices": verts,
                "lengths": lengths,
            }))
        }
        "point" => {
            let rot = r.read_f32()?;
            let x = r.read_f32()?;
            let y = r.read_f32()?;
            if nonessential {
                let _ = r.read_u32()?;
            }
            Ok(json!({ "type": "point", "rotation": rot, "x": x, "y": y }))
        }
        "clipping" => {
            let end_idx = r.read_index(slot_names.len(), "裁剪终点图层")?;
            let vc_raw = r.read_int(true)?;
            if vc_raw < 0 || (vc_raw as usize) > MAX_COUNT {
                return Err("顶点数量无效".into());
            }
            let vc = vc_raw as usize;
            let verts = r.read_vertices(vc)?;
            if nonessential {
                let _ = r.read_u32()?;
            }
            Ok(json!({
                "type": "clipping",
                "end": slot_names[end_idx],
                "vertexCount": vc,
                "vertices": verts,
            }))
        }
        _ => Err(format!("不支持的附件类型 {ty}")),
    }
}

fn read_skin(
    r: &mut BinReader<'_>,
    skin_name: &str,
    slot_names: &[String],
    nonessential: bool,
) -> Result<Option<(String, Value)>, String> {
    let sc = r.read_count("皮肤图层")?;
    if sc == 0 {
        return Ok(None);
    }
    let mut attachments = Map::new();
    for _ in 0..sc {
        let slot_idx = r.read_index(slot_names.len(), "皮肤图层")?;
        let slot_name = &slot_names[slot_idx];
        let an = r.read_count("附件")?;
        let entry = attachments
            .entry(slot_name.clone())
            .or_insert_with(|| Value::Object(Map::new()));
        let slot_atts = entry.as_object_mut().expect("object");
        for _ in 0..an {
            let att_name = r.read_string()?.unwrap_or_default();
            let att = read_attachment(r, &att_name, slot_names, nonessential)?;
            slot_atts.insert(att_name, att);
        }
    }
    Ok(Some((
        skin_name.to_string(),
        json!({ "name": skin_name, "attachments": Value::Object(attachments) }),
    )))
}

struct SkelNames<'a> {
    bones: &'a [String],
    slots: &'a [String],
    ik: &'a [String],
    transform: &'a [String],
    path: &'a [String],
    skins: &'a [String],
    events: &'a [String],
}

fn read_animation(r: &mut BinReader<'_>, names: &SkelNames<'_>) -> Result<Value, String> {
    let mut anim = Map::new();

    // Slot timelines
    let st_count = r.read_count("图层时间轴")?;
    if st_count > 0 {
        let mut slot_tls = Map::new();
        for _ in 0..st_count {
            let slot_name = names.slots[r.read_index(names.slots.len(), "图层时间轴")?].clone();
            let tn = r.read_count("图层时间轴轨道")?;
            let mut slot_tl = Map::new();
            for _ in 0..tn {
                let tt = r.read_u8()?;
                let fc = r.read_count("关键帧")?;
                match tt {
                    0 => {
                        let mut arr = Vec::with_capacity(fc);
                        for _ in 0..fc {
                            let time = r.read_f32()?;
                            let name = r.read_string()?;
                            arr.push(json!({ "time": time, "name": name }));
                        }
                        slot_tl.insert("attachment".into(), Value::Array(arr));
                    }
                    1 => {
                        let mut arr = Vec::with_capacity(fc);
                        for k in 0..fc {
                            let mut f = Map::new();
                            f.insert("time".into(), json!(r.read_f32()?));
                            f.insert("color".into(), Value::String(r.read_rgba_hex()?));
                            if k + 1 < fc {
                                r.read_curve(&mut f)?;
                            }
                            arr.push(Value::Object(f));
                        }
                        slot_tl.insert("color".into(), Value::Array(arr));
                    }
                    2 => {
                        let mut arr = Vec::with_capacity(fc);
                        for k in 0..fc {
                            let mut f = Map::new();
                            f.insert("time".into(), json!(r.read_f32()?));
                            f.insert("light".into(), Value::String(r.read_rgba_hex()?));
                            f.insert("dark".into(), Value::String(r.read_rgb_hex()?));
                            if k + 1 < fc {
                                r.read_curve(&mut f)?;
                            }
                            arr.push(Value::Object(f));
                        }
                        slot_tl.insert("twoColor".into(), Value::Array(arr));
                    }
                    _ => return Err(format!("未知图层时间轴类型 {tt}")),
                }
            }
            slot_tls.insert(slot_name, Value::Object(slot_tl));
        }
        anim.insert("slots".into(), Value::Object(slot_tls));
    }

    // Bone timelines
    let bt_count = r.read_count("骨骼时间轴")?;
    if bt_count > 0 {
        let mut bone_tls = Map::new();
        for _ in 0..bt_count {
            let bone_name = names.bones[r.read_index(names.bones.len(), "骨骼时间轴")?].clone();
            let tn = r.read_count("骨骼时间轴轨道")?;
            let mut bone_tl = Map::new();
            for _ in 0..tn {
                let tt = r.read_u8()?;
                let fc = r.read_count("关键帧")?;
                match tt {
                    0 => {
                        let mut arr = Vec::with_capacity(fc);
                        for k in 0..fc {
                            let mut f = Map::new();
                            f.insert("time".into(), json!(r.read_f32()?));
                            f.insert("angle".into(), json!(r.read_f32()?));
                            if k + 1 < fc {
                                r.read_curve(&mut f)?;
                            }
                            arr.push(Value::Object(f));
                        }
                        bone_tl.insert("rotate".into(), Value::Array(arr));
                    }
                    1..=3 => {
                        let key = match tt {
                            1 => "translate",
                            2 => "scale",
                            _ => "shear",
                        };
                        let mut arr = Vec::with_capacity(fc);
                        for k in 0..fc {
                            let mut f = Map::new();
                            f.insert("time".into(), json!(r.read_f32()?));
                            f.insert("x".into(), json!(r.read_f32()?));
                            f.insert("y".into(), json!(r.read_f32()?));
                            if k + 1 < fc {
                                r.read_curve(&mut f)?;
                            }
                            arr.push(Value::Object(f));
                        }
                        bone_tl.insert(key.into(), Value::Array(arr));
                    }
                    _ => return Err(format!("未知骨骼时间轴类型 {tt}")),
                }
            }
            bone_tls.insert(bone_name, Value::Object(bone_tl));
        }
        anim.insert("bones".into(), Value::Object(bone_tls));
    }

    // IK constraint timelines
    let ikt_count = r.read_count("IK 时间轴")?;
    if ikt_count > 0 {
        let mut ik_tls = Map::new();
        for _ in 0..ikt_count {
            let name = names.ik[r.read_index(names.ik.len(), "IK 时间轴")?].clone();
            let fc = r.read_count("关键帧")?;
            let mut arr = Vec::with_capacity(fc);
            for k in 0..fc {
                let mut f = Map::new();
                f.insert("time".into(), json!(r.read_f32()?));
                f.insert("mix".into(), json!(r.read_f32()?));
                f.insert("bendPositive".into(), Value::Bool(r.read_i8()? >= 0));
                if k + 1 < fc {
                    r.read_curve(&mut f)?;
                }
                arr.push(Value::Object(f));
            }
            ik_tls.insert(name, Value::Array(arr));
        }
        anim.insert("ik".into(), Value::Object(ik_tls));
    }

    // Transform constraint timelines
    let tct_count = r.read_count("变换约束时间轴")?;
    if tct_count > 0 {
        let mut tc_tls = Map::new();
        for _ in 0..tct_count {
            let name = names.transform[r.read_index(names.transform.len(), "变换约束时间轴")?].clone();
            let fc = r.read_count("关键帧")?;
            let mut arr = Vec::with_capacity(fc);
            for k in 0..fc {
                let mut f = Map::new();
                f.insert("time".into(), json!(r.read_f32()?));
                f.insert("rotateMix".into(), json!(r.read_f32()?));
                f.insert("translateMix".into(), json!(r.read_f32()?));
                f.insert("scaleMix".into(), json!(r.read_f32()?));
                f.insert("shearMix".into(), json!(r.read_f32()?));
                if k + 1 < fc {
                    r.read_curve(&mut f)?;
                }
                arr.push(Value::Object(f));
            }
            tc_tls.insert(name, Value::Array(arr));
        }
        anim.insert("transform".into(), Value::Object(tc_tls));
    }

    // Path constraint timelines
    let pct_count = r.read_count("路径约束时间轴")?;
    if pct_count > 0 {
        let mut pc_tls = Map::new();
        for _ in 0..pct_count {
            let name = names.path[r.read_index(names.path.len(), "路径约束时间轴")?].clone();
            let tn = r.read_count("路径约束轨道")?;
            let mut p_tl = Map::new();
            for _ in 0..tn {
                let tt = r.read_u8()?;
                let fc = r.read_count("关键帧")?;
                match tt {
                    0 | 1 => {
                        let key = if tt == 0 { "position" } else { "spacing" };
                        let mut arr = Vec::with_capacity(fc);
                        for k in 0..fc {
                            let mut f = Map::new();
                            f.insert("time".into(), json!(r.read_f32()?));
                            f.insert(key.into(), json!(r.read_f32()?));
                            if k + 1 < fc {
                                r.read_curve(&mut f)?;
                            }
                            arr.push(Value::Object(f));
                        }
                        p_tl.insert(key.into(), Value::Array(arr));
                    }
                    2 => {
                        let mut arr = Vec::with_capacity(fc);
                        for k in 0..fc {
                            let mut f = Map::new();
                            f.insert("time".into(), json!(r.read_f32()?));
                            f.insert("rotateMix".into(), json!(r.read_f32()?));
                            f.insert("translateMix".into(), json!(r.read_f32()?));
                            if k + 1 < fc {
                                r.read_curve(&mut f)?;
                            }
                            arr.push(Value::Object(f));
                        }
                        p_tl.insert("mix".into(), Value::Array(arr));
                    }
                    _ => return Err(format!("未知路径时间轴类型 {tt}")),
                }
            }
            pc_tls.insert(name, Value::Object(p_tl));
        }
        anim.insert("path".into(), Value::Object(pc_tls));
    }

    // Deform timelines
    let d_skin_count = r.read_count("变形皮肤时间轴")?;
    if d_skin_count > 0 {
        let mut deform = Map::new();
        for _ in 0..d_skin_count {
            let skin_name = names.skins[r.read_index(names.skins.len(), "变形皮肤")?].clone();
            let d_slot_entry = deform
                .entry(skin_name)
                .or_insert_with(|| Value::Object(Map::new()));
            let d_slot_map = d_slot_entry.as_object_mut().expect("object");
            let ds_count = r.read_count("变形图层")?;
            for _ in 0..ds_count {
                let slot_name = names.slots[r.read_index(names.slots.len(), "变形图层")?].clone();
                let d_att_entry = d_slot_map
                    .entry(slot_name)
                    .or_insert_with(|| Value::Object(Map::new()));
                let d_att_map = d_att_entry.as_object_mut().expect("object");
                let da_count = r.read_count("变形附件")?;
                for _ in 0..da_count {
                    let att_name = r.read_string()?.unwrap_or_default();
                    let fc = r.read_count("变形关键帧")?;
                    let mut arr = Vec::with_capacity(fc);
                    for fi in 0..fc {
                        let mut f = Map::new();
                        f.insert("time".into(), json!(r.read_f32()?));
                        let end_raw = r.read_int(true)?;
                        if end_raw < 0 || (end_raw as usize) > MAX_COUNT * 4 {
                            return Err("变形顶点长度无效".into());
                        }
                        if end_raw > 0 {
                            let start = r.read_int(true)?;
                            let mut verts = Vec::with_capacity(end_raw as usize);
                            for _ in 0..(end_raw as usize) {
                                verts.push(json!(r.read_f32()?));
                            }
                            if start != 0 {
                                f.insert("offset".into(), json!(start));
                            }
                            f.insert("vertices".into(), Value::Array(verts));
                        }
                        if fi + 1 < fc {
                            r.read_curve(&mut f)?;
                        }
                        arr.push(Value::Object(f));
                    }
                    d_att_map.insert(att_name, Value::Array(arr));
                }
            }
        }
        anim.insert("deform".into(), Value::Object(deform));
    }

    // Draw order timeline
    let do_count = r.read_count("渲染顺序关键帧")?;
    if do_count > 0 {
        let mut arr = Vec::with_capacity(do_count);
        for _ in 0..do_count {
            let mut f = Map::new();
            f.insert("time".into(), json!(r.read_f32()?));
            let oc = r.read_count("渲染顺序偏移")?;
            if oc > 0 {
                let mut offsets = Vec::with_capacity(oc);
                for _ in 0..oc {
                    let slot = names.slots[r.read_index(names.slots.len(), "渲染顺序图层")?].clone();
                    let offset = r.read_int(true)?;
                    offsets.push(json!({ "slot": slot, "offset": offset }));
                }
                f.insert("offsets".into(), Value::Array(offsets));
            }
            arr.push(Value::Object(f));
        }
        anim.insert("drawOrder".into(), Value::Array(arr));
    }

    // Event timeline
    let ev_tl_count = r.read_count("事件关键帧")?;
    if ev_tl_count > 0 {
        let mut arr = Vec::with_capacity(ev_tl_count);
        for _ in 0..ev_tl_count {
            let time = r.read_f32()?;
            let name = names.events[r.read_index(names.events.len(), "事件")?].clone();
            let int_v = r.read_int(false)?;
            let float_v = r.read_f32()?;
            let mut f = Map::new();
            f.insert("time".into(), json!(time));
            f.insert("name".into(), Value::String(name));
            f.insert("int".into(), json!(int_v));
            f.insert("float".into(), json!(float_v));
            if r.read_bool()? {
                f.insert(
                    "string".into(),
                    Value::String(r.read_string()?.unwrap_or_default()),
                );
            }
            arr.push(Value::Object(f));
        }
        anim.insert("events".into(), Value::Array(arr));
    }

    Ok(Value::Object(anim))
}

/// Decodes a Spine 3.4 / 3.5 / 3.6 binary `.skel` into canonical 3.8 JSON.
pub fn decode_legacy_skel(bytes: &[u8], version: &str) -> Result<Value, String> {
    let v = normalize_version(version)
        .ok_or_else(|| format!("无法识别的 Spine 版本：{version}"))?;
    let minor = minor_of(&v);
    let Some((maj_s, min_s)) = minor.split_once('.') else {
        return Err(format!("无法识别的 Spine 版本：{version}"));
    };
    let (Ok(maj), Ok(min)) = (maj_s.parse::<u32>(), min_s.parse::<u32>()) else {
        return Err(format!("无法识别的 Spine 版本：{version}"));
    };
    if maj != 3 || min > 6 {
        return Err(format!(
            "二进制兼容解码当前支持 Spine 3.4 / 3.5 / 3.6（检测到 {version}）"
        ));
    }
    let is_35 = min >= 5;
    let is_36 = min >= 6;
    let mut r = BinReader::new(bytes);

    let hash = r.read_string()?.filter(|s| !s.is_empty());
    let ver = r.read_string()?.filter(|s| !s.is_empty()).unwrap_or(v);
    let width = r.read_f32()?;
    let height = r.read_f32()?;
    let nonessential = r.read_bool()?;
    let mut skel = Map::new();
    skel.insert("spine".into(), Value::String("3.8.99".into()));
    skel.insert("width".into(), json!(width));
    skel.insert("height".into(), json!(height));
    if let Some(h) = hash {
        skel.insert("hash".into(), Value::String(h));
    }
    if nonessential {
        if is_35 {
            skel.insert("fps".into(), json!(r.read_f32()?));
        }
        if let Some(images) = r.read_string()?.filter(|s| !s.is_empty()) {
            skel.insert("images".into(), Value::String(images));
        }
    }

    // Bones
    let bone_count = r.read_count("骨骼")?;
    let mut bones = Vec::with_capacity(bone_count);
    let mut bone_names: Vec<String> = Vec::with_capacity(bone_count);
    for i in 0..bone_count {
        let name = r.read_string()?.unwrap_or_default();
        let parent = if i == 0 {
            None
        } else {
            Some(bone_names[r.read_index(bone_names.len(), "父骨骼")?].clone())
        };
        let mut b = Map::new();
        b.insert("name".into(), Value::String(name.clone()));
        if let Some(p) = parent {
            b.insert("parent".into(), Value::String(p));
        }
        b.insert("rotation".into(), json!(r.read_f32()?));
        b.insert("x".into(), json!(r.read_f32()?));
        b.insert("y".into(), json!(r.read_f32()?));
        b.insert("scaleX".into(), json!(r.read_f32()?));
        b.insert("scaleY".into(), json!(r.read_f32()?));
        b.insert("shearX".into(), json!(r.read_f32()?));
        b.insert("shearY".into(), json!(r.read_f32()?));
        b.insert("length".into(), json!(r.read_f32()?));
        if is_35 {
            let tm = r.read_int(true)?;
            if tm > 0 {
                if let Some(&mode) = TRANSFORM_MODES.get(tm as usize) {
                    b.insert("transform".into(), Value::String(mode.into()));
                }
            }
        } else {
            let ir = r.read_bool()?;
            let is_ = r.read_bool()?;
            match (ir, is_) {
                (false, false) => {
                    b.insert("transform".into(), Value::String("onlyTranslation".into()));
                }
                (false, true) => {
                    b.insert(
                        "transform".into(),
                        Value::String("noRotationOrReflection".into()),
                    );
                }
                (true, false) => {
                    b.insert("transform".into(), Value::String("noScale".into()));
                }
                (true, true) => {}
            }
        }
        if nonessential {
            let _ = r.read_u32()?;
        }
        bone_names.push(name);
        bones.push(Value::Object(b));
    }

    // Slots
    let slot_count = r.read_count("图层")?;
    let mut slots = Vec::with_capacity(slot_count);
    let mut slot_names = Vec::with_capacity(slot_count);
    for _ in 0..slot_count {
        let name = r.read_string()?.unwrap_or_default();
        let bone_idx = r.read_index(bone_names.len(), "图层骨骼")?;
        let mut s = Map::new();
        s.insert("name".into(), Value::String(name.clone()));
        s.insert("bone".into(), Value::String(bone_names[bone_idx].clone()));
        let color = r.read_rgba_hex()?;
        if color != "ffffffff" {
            s.insert("color".into(), Value::String(color));
        }
        if is_36 {
            let dark = r.read_i32()?;
            if dark != -1 {
                s.insert(
                    "dark".into(),
                    Value::String(format!("{:06x}", (dark as u32) & 0xff_ffff)),
                );
            }
        }
        if let Some(att) = r.read_string()? {
            s.insert("attachment".into(), Value::String(att));
        }
        let blend_idx = r.read_int(true)?;
        if blend_idx > 0 {
            if let Some(&bm) = BLEND_MODES.get(blend_idx as usize) {
                s.insert("blend".into(), Value::String(bm.into()));
            }
        }
        slot_names.push(name);
        slots.push(Value::Object(s));
    }

    // IK constraints
    let ik_count = r.read_count("IK 约束")?;
    let mut ik = Vec::with_capacity(ik_count);
    let mut ik_names = Vec::with_capacity(ik_count);
    for _ in 0..ik_count {
        let name = r.read_string()?.unwrap_or_default();
        let mut item = Map::new();
        item.insert("name".into(), Value::String(name.clone()));
        if is_35 {
            item.insert("order".into(), json!(r.read_int(true)?));
        }
        let bn = r.read_count("IK 骨骼")?;
        let mut list = Vec::with_capacity(bn);
        for _ in 0..bn {
            let bi = r.read_index(bone_names.len(), "IK 骨骼")?;
            list.push(Value::String(bone_names[bi].clone()));
        }
        item.insert("bones".into(), Value::Array(list));
        let ti = r.read_index(bone_names.len(), "IK 目标骨骼")?;
        item.insert("target".into(), Value::String(bone_names[ti].clone()));
        item.insert("mix".into(), json!(r.read_f32()?));
        item.insert("bendPositive".into(), Value::Bool(r.read_i8()? >= 0));
        ik_names.push(name);
        ik.push(Value::Object(item));
    }

    // Transform constraints
    let tc_count = r.read_count("变换约束")?;
    let mut transform = Vec::with_capacity(tc_count);
    let mut tc_names = Vec::with_capacity(tc_count);
    for _ in 0..tc_count {
        let name = r.read_string()?.unwrap_or_default();
        let mut item = Map::new();
        item.insert("name".into(), Value::String(name.clone()));
        if is_35 {
            item.insert("order".into(), json!(r.read_int(true)?));
        }
        let bn = r.read_count("变换骨骼")?;
        let mut list = Vec::with_capacity(bn);
        for _ in 0..bn {
            let bi = r.read_index(bone_names.len(), "变换骨骼")?;
            list.push(Value::String(bone_names[bi].clone()));
        }
        item.insert("bones".into(), Value::Array(list));
        let ti = r.read_index(bone_names.len(), "变换目标骨骼")?;
        item.insert("target".into(), Value::String(bone_names[ti].clone()));
        if is_36 {
            item.insert("local".into(), Value::Bool(r.read_bool()?));
            item.insert("relative".into(), Value::Bool(r.read_bool()?));
        }
        item.insert("rotation".into(), json!(r.read_f32()?));
        item.insert("x".into(), json!(r.read_f32()?));
        item.insert("y".into(), json!(r.read_f32()?));
        item.insert("scaleX".into(), json!(r.read_f32()?));
        item.insert("scaleY".into(), json!(r.read_f32()?));
        item.insert("shearY".into(), json!(r.read_f32()?));
        item.insert("rotateMix".into(), json!(r.read_f32()?));
        item.insert("translateMix".into(), json!(r.read_f32()?));
        item.insert("scaleMix".into(), json!(r.read_f32()?));
        item.insert("shearMix".into(), json!(r.read_f32()?));
        tc_names.push(name);
        transform.push(Value::Object(item));
    }

    // Path constraints
    let pc_count = r.read_count("路径约束")?;
    let mut path = Vec::with_capacity(pc_count);
    let mut pc_names = Vec::with_capacity(pc_count);
    for _ in 0..pc_count {
        let name = r.read_string()?.unwrap_or_default();
        let mut item = Map::new();
        item.insert("name".into(), Value::String(name.clone()));
        if is_35 {
            item.insert("order".into(), json!(r.read_int(true)?));
        }
        let bn = r.read_count("路径骨骼")?;
        let mut list = Vec::with_capacity(bn);
        for _ in 0..bn {
            let bi = r.read_index(bone_names.len(), "路径骨骼")?;
            list.push(Value::String(bone_names[bi].clone()));
        }
        item.insert("bones".into(), Value::Array(list));
        let si = r.read_index(slot_names.len(), "路径目标图层")?;
        item.insert("target".into(), Value::String(slot_names[si].clone()));
        let pm = r.read_int(true)?;
        let sm = r.read_int(true)?;
        let rm = r.read_int(true)?;
        item.insert(
            "positionMode".into(),
            Value::String(
                (*POSITION_MODES.get(pm as usize).unwrap_or(&"percent")).into(),
            ),
        );
        item.insert(
            "spacingMode".into(),
            Value::String((*SPACING_MODES.get(sm as usize).unwrap_or(&"length")).into()),
        );
        item.insert(
            "rotateMode".into(),
            Value::String((*ROTATE_MODES.get(rm as usize).unwrap_or(&"tangent")).into()),
        );
        item.insert("rotation".into(), json!(r.read_f32()?));
        item.insert("position".into(), json!(r.read_f32()?));
        item.insert("spacing".into(), json!(r.read_f32()?));
        item.insert("rotateMix".into(), json!(r.read_f32()?));
        item.insert("translateMix".into(), json!(r.read_f32()?));
        pc_names.push(name);
        path.push(Value::Object(item));
    }

    // Skins (defaultSkin pushed ONLY when non-empty to preserve DeformTimeline skin indices)
    let mut skins = Vec::new();
    let mut skin_names = Vec::new();
    if let Some((sn, sv)) = read_skin(&mut r, "default", &slot_names, nonessential)? {
        skin_names.push(sn);
        skins.push(sv);
    }
    let other_skins = r.read_count("皮肤")?;
    for _ in 0..other_skins {
        let s_name = r.read_string()?.unwrap_or_default();
        let sv = read_skin(&mut r, &s_name, &slot_names, nonessential)?
            .map(|(_, v)| v)
            .unwrap_or_else(|| json!({ "name": s_name, "attachments": {} }));
        skin_names.push(s_name);
        skins.push(sv);
    }

    // Events
    let ev_count = r.read_count("事件")?;
    let mut events = Map::new();
    let mut event_names = Vec::with_capacity(ev_count);
    for _ in 0..ev_count {
        let name = r.read_string()?.unwrap_or_default();
        let ev = json!({
            "int": r.read_int(false)?,
            "float": r.read_f32()?,
            "string": r.read_string()?.unwrap_or_default(),
        });
        event_names.push(name.clone());
        events.insert(name, ev);
    }

    // Animations
    let names = SkelNames {
        bones: &bone_names,
        slots: &slot_names,
        ik: &ik_names,
        transform: &tc_names,
        path: &pc_names,
        skins: &skin_names,
        events: &event_names,
    };
    let anim_count = r.read_count("动画")?;
    let mut animations = Map::new();
    for _ in 0..anim_count {
        let anim_name = r.read_string()?.unwrap_or_default();
        let anim = read_animation(&mut r, &names)?;
        animations.insert(anim_name, anim);
    }

    let mut out = Map::new();
    out.insert("skeleton".into(), Value::Object(skel));
    out.insert("bones".into(), Value::Array(bones));
    out.insert("slots".into(), Value::Array(slots));
    out.insert("skins".into(), Value::Array(skins));
    out.insert("animations".into(), Value::Object(animations));
    if !ik.is_empty() {
        out.insert("ik".into(), Value::Array(ik));
    }
    if !transform.is_empty() {
        out.insert("transform".into(), Value::Array(transform));
    }
    if !path.is_empty() {
        out.insert("path".into(), Value::Array(path));
    }
    if ev_count > 0 {
        out.insert("events".into(), Value::Object(events));
    }
    ensure_two_color_dark_slots(&mut out);

    Ok(json!({
        "json": Value::Object(out),
        "converted": true,
        "version": ver,
        "note": format!("已解码转换 Spine {ver} 二进制 → 3.8"),
    }))
}

// ---------- Atlas detection, page parsing & 4.x → 3.x normalization ----------

fn is_image_name(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".webp")
}

/// Sniffs plain `.txt` files to detect Spine TextureAtlas content.
pub fn looks_like_atlas(text: &str) -> bool {
    let lines: Vec<&str> = text
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(24)
        .collect();
    if lines.len() < 3 {
        return false;
    }
    let has_image = lines.iter().any(|l| is_image_name(l) && !l.contains(':'));
    let has_header = lines.iter().any(|l| {
        l.split_once(':').is_some_and(|(k, _)| {
            matches!(
                k.trim().to_ascii_lowercase().as_str(),
                "size" | "format" | "filter" | "repeat" | "bounds" | "xy" | "orig" | "offsets" | "rotate"
            )
        })
    });
    has_image && has_header
}

/// Parses atlas pages (1–64 unique pages) and extracts page-level `pma` metadata.
/// Mirrors `zipzi-spine`'s note that unmarked 3.x atlases need caller-controlled alpha fallback.
pub fn parse_atlas_pages(text: &str) -> Result<Value, String> {
    let clean = text.trim_start_matches('\u{feff}').replace("\r\r\n", "\n");
    let mut pages: Vec<(String, bool, bool)> = Vec::new();
    let mut in_page = false;
    for raw in clean.lines() {
        let line = raw.trim();
        if line.is_empty() {
            in_page = false;
            continue;
        }
        if !in_page {
            if line.contains(':') {
                continue;
            }
            pages.push((line.replace('\\', "/"), false, false));
            in_page = true;
        } else if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("pma") {
                if let Some(last) = pages.last_mut() {
                    last.1 = v.trim().eq_ignore_ascii_case("true");
                    last.2 = true;
                }
            }
        }
    }
    if pages.is_empty() || pages.len() > 64 {
        return Err("请选择含 1–64 张贴图的图集".into());
    }
    let mut seen = BTreeSet::new();
    let mut out = Vec::with_capacity(pages.len());
    for (name, pma, has_pma) in pages {
        if !seen.insert(name.clone()) {
            return Err("图集页重名".into());
        }
        out.push(json!({ "name": name, "pma": pma, "hasPmaFlag": has_pma }));
    }
    Ok(Value::Array(out))
}

struct AtlasRegion {
    name: String,
    rotate: String,
    xy: String,
    size: String,
    orig: String,
    offset: String,
    index: String,
}

impl AtlasRegion {
    fn new(name: String) -> Self {
        Self {
            name,
            rotate: "false".into(),
            xy: "0, 0".into(),
            size: String::new(),
            orig: String::new(),
            offset: "0, 0".into(),
            index: "-1".into(),
        }
    }
}

struct AtlasPage {
    name: String,
    size: String,
    format: String,
    filter: String,
    repeat: String,
    regions: Vec<AtlasRegion>,
}

/// Converts Spine 4.x atlas syntax (`bounds`, `offsets`, `pma`, `scale`) into 3.x TextureAtlas syntax.
pub fn normalize_atlas_for_3x(text: &str) -> String {
    let clean = text.trim_start_matches('\u{feff}').replace("\r\r\n", "\n");
    let mut pages: Vec<AtlasPage> = Vec::new();
    let mut in_page = false;
    let mut cur_region: Option<AtlasRegion> = None;

    let flush_region = |pages: &mut Vec<AtlasPage>, reg: &mut Option<AtlasRegion>| {
        if let (Some(p), Some(r)) = (pages.last_mut(), reg.take()) {
            p.regions.push(r);
        }
    };

    for raw in clean.lines() {
        let line = raw.trim();
        if line.is_empty() {
            flush_region(&mut pages, &mut cur_region);
            in_page = false;
            continue;
        }
        if !in_page {
            if line.contains(':') {
                continue;
            }
            pages.push(AtlasPage {
                name: line.replace('\\', "/"),
                size: String::new(),
                format: "RGBA8888".into(),
                filter: "Linear,Linear".into(),
                repeat: "none".into(),
                regions: Vec::new(),
            });
            in_page = true;
            continue;
        }
        let Some((k_raw, v_raw)) = line.split_once(':') else {
            flush_region(&mut pages, &mut cur_region);
            cur_region = Some(AtlasRegion::new(line.to_string()));
            continue;
        };
        let k = k_raw.trim().to_ascii_lowercase();
        let val = v_raw.trim();
        if let Some(reg) = cur_region.as_mut() {
            match k.as_str() {
                "rotate" => reg.rotate = val.to_string(),
                "bounds" => {
                    let parts: Vec<&str> = val.split(',').map(str::trim).collect();
                    if parts.len() == 4 {
                        reg.xy = format!("{}, {}", parts[0], parts[1]);
                        reg.size = format!("{}, {}", parts[2], parts[3]);
                    }
                }
                "offsets" => {
                    let parts: Vec<&str> = val.split(',').map(str::trim).collect();
                    if parts.len() == 4 {
                        reg.offset = format!("{}, {}", parts[0], parts[1]);
                        reg.orig = format!("{}, {}", parts[2], parts[3]);
                    }
                }
                "xy" => reg.xy = val.to_string(),
                "size" => reg.size = val.to_string(),
                "orig" => reg.orig = val.to_string(),
                "offset" => reg.offset = val.to_string(),
                "index" => reg.index = val.to_string(),
                _ => {}
            }
        } else if let Some(page) = pages.last_mut() {
            match k.as_str() {
                "size" => page.size = val.to_string(),
                "format" => page.format = val.to_string(),
                "filter" => page.filter = val.to_string(),
                "repeat" => page.repeat = val.to_string(),
                // Strip pma / scale for legacy 3.x TextureAtlas; caller tracks alpha separately.
                _ => {}
            }
        }
    }
    flush_region(&mut pages, &mut cur_region);

    let mut out = Vec::new();
    for p in pages {
        out.push(p.name);
        if !p.size.is_empty() {
            out.push(format!("size: {}", p.size));
        }
        out.push(format!("format: {}", p.format));
        out.push(format!("filter: {}", p.filter));
        out.push(format!("repeat: {}", p.repeat));
        for reg in p.regions {
            let sz = if reg.size.is_empty() {
                if p.size.is_empty() {
                    "0, 0"
                } else {
                    &p.size
                }
            } else {
                &reg.size
            };
            let orig = if reg.orig.is_empty() { sz } else { &reg.orig };
            out.push(reg.name);
            out.push(format!("  rotate: {}", reg.rotate));
            out.push(format!("  xy: {}", reg.xy));
            out.push(format!("  size: {sz}"));
            out.push(format!("  orig: {orig}"));
            out.push(format!("  offset: {}", reg.offset));
            out.push(format!("  index: {}", reg.index));
        }
        out.push(String::new());
    }
    out.join("\n").trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put_varint(out: &mut Vec<u8>, val: i32, opt_pos: bool) {
        let mut v = if opt_pos {
            val as u32
        } else {
            ((val << 1) ^ (val >> 31)) as u32
        };
        loop {
            let mut b = (v & 0x7f) as u8;
            v >>= 7;
            if v != 0 {
                b |= 0x80;
            }
            out.push(b);
            if v == 0 {
                break;
            }
        }
    }

    fn put_str(out: &mut Vec<u8>, s: Option<&str>) {
        match s {
            None => put_varint(out, 0, true),
            Some("") => put_varint(out, 1, true),
            Some(text) => {
                put_varint(out, (text.len() + 1) as i32, true);
                out.extend_from_slice(text.as_bytes());
            }
        }
    }

    fn build_skel(ver: &str) -> Vec<u8> {
        let min: u32 = ver.split('.').nth(1).unwrap().parse().unwrap();
        let is_35 = min >= 5;
        let is_36 = min >= 6;
        let mut out = Vec::new();
        put_str(&mut out, Some("hash1234"));
        put_str(&mut out, Some(ver));
        out.extend_from_slice(&64.0f32.to_be_bytes());
        out.extend_from_slice(&96.0f32.to_be_bytes());
        out.push(1); // nonessential
        if is_35 {
            out.extend_from_slice(&30.0f32.to_be_bytes());
        }
        put_str(&mut out, Some("./images/"));
        // 1 bone
        put_varint(&mut out, 1, true);
        put_str(&mut out, Some("root"));
        for v in [0.0f32, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 0.0] {
            out.extend_from_slice(&v.to_be_bytes());
        }
        if is_35 {
            put_varint(&mut out, 0, true);
        } else {
            out.push(1);
            out.push(1);
        }
        out.extend_from_slice(&0x9b9b_9bffu32.to_be_bytes());
        // 1 slot
        put_varint(&mut out, 1, true);
        put_str(&mut out, Some("躯干"));
        put_varint(&mut out, 0, true);
        out.extend_from_slice(&0xffff_ffffu32.to_be_bytes());
        if is_36 {
            out.extend_from_slice(&(-1i32).to_be_bytes());
        }
        put_str(&mut out, Some("figure"));
        put_varint(&mut out, 0, true);
        // 0 ik / transform / path
        put_varint(&mut out, 0, true);
        put_varint(&mut out, 0, true);
        put_varint(&mut out, 0, true);
        // default skin
        put_varint(&mut out, 1, true);
        put_varint(&mut out, 0, true);
        put_varint(&mut out, if is_36 { 2 } else { 1 }, true);
        put_str(&mut out, Some("figure"));
        put_str(&mut out, None);
        out.push(0); // region
        put_str(&mut out, None);
        for v in [0.0f32, 0.0, 0.0, 1.0, 1.0, 64.0, 96.0] {
            out.extend_from_slice(&v.to_be_bytes());
        }
        out.extend_from_slice(&0xffff_ffffu32.to_be_bytes());
        if is_36 {
            put_str(&mut out, Some("pt"));
            put_str(&mut out, None);
            out.push(5); // point
            for v in [0.0f32, 10.0, 20.0] {
                out.extend_from_slice(&v.to_be_bytes());
            }
            out.extend_from_slice(&0x00ff_00ffu32.to_be_bytes());
        }
        put_varint(&mut out, 0, true); // extra skins
        // 1 event
        put_varint(&mut out, 1, true);
        put_str(&mut out, Some("step"));
        put_varint(&mut out, -3, false);
        out.extend_from_slice(&0.5f32.to_be_bytes());
        put_str(&mut out, Some("ok"));
        // 1 animation
        put_varint(&mut out, 1, true);
        put_str(&mut out, Some("idle"));
        put_varint(&mut out, 1, true);
        put_varint(&mut out, 0, true);
        put_varint(&mut out, if is_36 { 2 } else { 1 }, true);
        out.push(1);
        put_varint(&mut out, 2, true);
        out.extend_from_slice(&0.0f32.to_be_bytes());
        out.extend_from_slice(&0xffff_ffffu32.to_be_bytes());
        out.push(2);
        for v in [0.25f32, 0.0, 0.75, 1.0, 1.0] {
            out.extend_from_slice(&v.to_be_bytes());
        }
        out.extend_from_slice(&0xffcc_88ffu32.to_be_bytes());
        if is_36 {
            out.push(2);
            put_varint(&mut out, 1, true);
            out.extend_from_slice(&0.0f32.to_be_bytes());
            out.extend_from_slice(&0xffff_ffffu32.to_be_bytes());
            out.extend_from_slice(&0x0011_2233u32.to_be_bytes());
        }
        // bone timeline
        put_varint(&mut out, 1, true);
        put_varint(&mut out, 0, true);
        put_varint(&mut out, 1, true);
        out.push(0);
        put_varint(&mut out, 2, true);
        out.extend_from_slice(&0.0f32.to_be_bytes());
        out.extend_from_slice(&0.0f32.to_be_bytes());
        out.push(1);
        out.extend_from_slice(&1.0f32.to_be_bytes());
        out.extend_from_slice(&25.0f32.to_be_bytes());
        // 0 ik/tc/pc/deform
        for _ in 0..4 {
            put_varint(&mut out, 0, true);
        }
        // draw order + event
        put_varint(&mut out, 1, true);
        out.extend_from_slice(&0.0f32.to_be_bytes());
        put_varint(&mut out, 0, true);
        put_varint(&mut out, 1, true);
        out.extend_from_slice(&0.5f32.to_be_bytes());
        put_varint(&mut out, 0, true);
        put_varint(&mut out, 7, false);
        out.extend_from_slice(&1.25f32.to_be_bytes());
        out.push(1);
        put_str(&mut out, Some("go"));
        out
    }

    #[test]
    fn detect_version_4x_3x_and_reject_payload() {
        let mut h4 = vec![0u8; 16];
        h4[0] = b'{';
        h4[8] = 7;
        h4[9..15].copy_from_slice(b"4.2.22");
        assert_eq!(detect_version_bytes(&h4).unwrap(), "4.2.22");

        let s36 = build_skel("3.6.53");
        assert_eq!(detect_version_bytes(&s36).unwrap(), "3.6.53");

        let mut wrong = vec![0u8; 96];
        wrong[20..30].copy_from_slice(b"fake4.2.22");
        assert!(detect_version_bytes(&wrong).is_err());
    }

    #[test]
    fn normalize_legacy_json_21_and_36_and_3875() {
        let j21 = json!({
            "bones": [{ "name": "root", "flipX": true }, { "name": "arm", "parent": "root", "inheritRotation": false, "inheritScale": false }],
            "slots": [{ "name": "body", "bone": "arm", "attachment": "fig" }],
            "skins": { "default": { "body": { "fig": { "type": "skinnedmesh" } } } },
            "animations": { "idle": { "bones": { "root": { "rotate": [{ "time": 0, "angle": 0, "curve": [0.25, 0, 0.75, 1] }] }, "arm": { "flipX": [{ "time": 0.5, "x": true }] } }, "ffd": {} } }
        });
        let r21 = normalize_json(&j21, None).unwrap();
        assert_eq!(r21["converted"], true);
        assert_eq!(r21["version"], "2.1.27");
        assert_eq!(r21["json"]["skeleton"]["spine"], "3.8.99");
        assert_eq!(r21["json"]["bones"][0]["scaleX"], -1.0);
        assert_eq!(r21["json"]["bones"][1]["transform"], "onlyTranslation");
        assert_eq!(r21["json"]["skins"][0]["attachments"]["body"]["fig"]["type"], "mesh");
        assert_eq!(r21["json"]["animations"]["idle"]["bones"]["root"]["rotate"][0]["c4"], 1.0);
        assert_eq!(r21["json"]["animations"]["idle"]["bones"]["arm"]["scale"][0]["x"], -1.0);
        assert!(r21["json"]["animations"]["idle"].get("deform").is_some());

        let j3875 = json!({ "skeleton": { "spine": "3.8.75" }, "bones": [{ "name": "root" }], "slots": [{ "name": "b", "bone": "root" }], "animations": { "a": { "slots": { "b": { "twoColor": [{ "time": 0, "light": "ffffffff", "dark": "112233ff" }] } } } } });
        let r3875 = normalize_json(&j3875, None).unwrap();
        assert_eq!(r3875["converted"], true);
        assert_eq!(r3875["json"]["slots"][0]["dark"], "000000");
        assert_eq!(
            r3875["json"]["animations"]["a"]["slots"]["b"]["twoColor"][0]["dark"],
            "112233"
        );
    }

    #[test]
    fn decode_skel_34_35_36_and_reject_truncated() {
        for ver in ["3.4.02", "3.5.51", "3.6.53"] {
            let bytes = build_skel(ver);
            let res = decode_legacy_skel(&bytes, ver).unwrap();
            assert_eq!(res["version"], ver);
            assert_eq!(res["converted"], true);
            assert_eq!(res["json"]["events"]["step"]["int"], -3);
            assert_eq!(res["json"]["animations"]["idle"]["events"][0]["int"], 7);
            assert_eq!(
                res["json"]["animations"]["idle"]["bones"]["root"]["rotate"][0]["curve"],
                "stepped"
            );
            if ver == "3.6.53" {
                assert_eq!(res["json"]["slots"][0]["dark"], "000000");
                assert_eq!(
                    res["json"]["skins"][0]["attachments"]["躯干"]["pt"]["type"],
                    "point"
                );
            }
        }
        let trunc = &build_skel("3.6.53")[..12];
        assert!(decode_legacy_skel(trunc, "3.6.53").is_err());
        assert!(decode_legacy_skel(&build_skel("3.6.53"), "4.1.0").is_err());
    }

    #[test]
    fn atlas_detection_pages_and_4x_normalization() {
        let a4 = "\u{feff}tex\\body.png\nsize: 64,96\npma: true\nscale: 1\nfilter: Linear,Linear\nfigure\n  bounds: 1,2,64,96\n  offsets: 3,4,70,100\n  rotate: 90\n";
        assert!(looks_like_atlas(a4));
        assert!(!looks_like_atlas("hello world\nnot an atlas\nline three"));
        let pages = parse_atlas_pages(a4).unwrap();
        assert_eq!(pages[0]["name"], "tex/body.png");
        assert_eq!(pages[0]["pma"], true);
        assert_eq!(pages[0]["hasPmaFlag"], true);
        let norm = normalize_atlas_for_3x(a4);
        assert!(norm.contains("xy: 1, 2"));
        assert!(norm.contains("size: 64, 96"));
        assert!(norm.contains("offset: 3, 4"));
        assert!(norm.contains("orig: 70, 100"));
        assert!(norm.contains("rotate: 90"));
        assert!(!norm.contains("pma:"));
        assert!(parse_atlas_pages("a.png\nsize: 1,1\n\na.png\nsize: 1,1\n").is_err());
    }

    #[test]
    fn base64_roundtrip_and_errors() {
        assert_eq!(decode_base64("SEVMTE8=").unwrap(), b"HELLO");
        assert_eq!(decode_base64("Zm9v\n YmFy").unwrap(), b"foobar");
        assert!(decode_base64("ABC").is_err());
        assert!(decode_base64("@@@=").is_err());
    }
}
