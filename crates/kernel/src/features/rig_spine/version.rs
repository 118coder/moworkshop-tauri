//! Spine version string parsing, JSON heuristic inference, and binary header detection.

use serde_json::Value;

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
