//! 导出公共辅助：XML 转义、路径 URL 编码、媒体名解析与原始路径还原。
use super::*;

pub(super) fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub(super) fn esc_attr(s: &str) -> String {
    esc(s).replace('\'', "&apos;")
}

pub(super) fn percent_encode_path(norm: &str) -> String {
    let mut out = String::with_capacity(norm.len());
    for &b in norm.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub(super) fn percent_decode_utf8(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Some(v) = std::str::from_utf8(&bytes[i + 1..i + 3])
                .ok()
                .and_then(|h| u8::from_str_radix(h, 16).ok())
            {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub(super) fn xml_unescape_basic(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

pub(super) fn xml_file_display_name(filepath_url: &str, fallback: &str) -> String {
    filepath_url
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .map(|s| percent_decode_utf8(&xml_unescape_basic(s)))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

pub(super) fn pr_pathurl(root: Option<&str>, raw: &str) -> String {
    let trimmed = raw.trim().trim_matches(['\'', '"']);
    if trimmed.is_empty() || trimmed == "NA" || trimmed == "None" || trimmed.starts_with("data:") {
        return String::new();
    }
    let resolved = if let Some(rest) = trimmed.strip_prefix("@/") {
        match root {
            Some(r) if !r.is_empty() => format!("{}/{}", r.trim_end_matches(['/', '\\']), rest),
            _ => rest.to_string(),
        }
    } else if let Some(rest) = trimmed.strip_prefix("@\\") {
        match root {
            Some(r) if !r.is_empty() => format!("{}/{}", r.trim_end_matches(['/', '\\']), rest),
            _ => rest.to_string(),
        }
    } else {
        let p = std::path::Path::new(trimmed);
        if p.is_absolute() {
            trimmed.to_string()
        } else {
            match root {
                Some(r) if !r.is_empty() => {
                    format!("{}/{}", r.trim_end_matches(['/', '\\']), trimmed)
                }
                _ => trimmed.to_string(),
            }
        }
    };
    let mut norm = resolved.replace('\\', "/");
    while norm.contains("//") {
        norm = norm.replace("//", "/");
    }
    let bytes = norm.as_bytes();
    let url = if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        let drive = bytes[0] as char;
        format!(
            "file://localhost/{}%3a{}",
            drive,
            percent_encode_path(&norm[2..])
        )
    } else if norm.starts_with('/') {
        format!("file://localhost{}", percent_encode_path(&norm))
    } else {
        format!("file://localhost/{}", percent_encode_path(&norm))
    };
    esc_attr(&url)
}

pub(super) fn pr_center_arg(
    pos_x: f64,
    pos_y: f64,
    obj_w: f64,
    obj_h: f64,
    scale: f64,
    screen_w: f64,
    screen_h: f64,
) -> (f64, f64) {
    let w = obj_w.max(1.0);
    let h = obj_h.max(1.0);
    let sc = if scale.abs() < 1e-4 { 1.0 } else { scale };
    let horiz = (pos_x + w / 2.0 - screen_w / 2.0) / w * sc;
    let vert = (pos_y + h / 2.0 - screen_h / 2.0) / h * sc;
    (horiz, vert)
}

pub(super) fn media_label_color(project: &Project, name: &str, default_label: &str) -> String {
    let key = name.trim().trim_matches(['\'', '"']);
    project
        .media
        .iter()
        .find(|m| m.name == key || m.name == name)
        .and_then(|m| m.s("label_color"))
        .filter(|s| !s.is_empty())
        .unwrap_or(default_label)
        .to_string()
}

pub(super) fn resolve_media_file(project: &Project, name: &str) -> String {
    let key = name.trim().trim_matches(['\'', '"']);
    if key.is_empty() || key == "NA" || key == "None" {
        return String::new();
    }
    if let Some(m) = project.media.iter().find(|m| m.name == key) {
        if let Some(fp) = m.s("filepath").or_else(|| m.s("image")) {
            return fp.to_string();
        }
    }
    key.to_string()
}

pub(super) fn media_lookup<'a>(project: &'a Project, name: &str) -> Option<&'a MediaObject> {
    let key = name
        .trim()
        .trim_matches(['\'', '"'])
        .trim_start_matches('$');
    if key.is_empty() {
        return None;
    }
    project
        .media
        .iter()
        .find(|m| m.name == key || m.name == name.trim())
}

pub(super) fn media_lookup_for_path<'a>(project: &'a Project, raw: &str) -> Option<&'a MediaObject> {
    let key = raw.trim().trim_matches(['\'', '"']);
    if key.is_empty() {
        return None;
    }
    project.media.iter().find(|m| {
        m.s("filepath").is_some_and(|p| p.trim() == key)
            || m.s("image").is_some_and(|p| p.trim() == key)
    })
}

pub(super) fn media_arg_dims(m: &MediaObject) -> Option<(f64, f64)> {
    fn valid(width: f64, height: f64) -> Option<(f64, f64)> {
        (width.is_finite()
            && height.is_finite()
            && width > 0.0
            && height > 0.0)
            .then_some((width, height))
    }
    fn pair(m: &MediaObject, w: &str, h: &str) -> Option<(f64, f64)> {
        valid(m.f(w)?, m.f(h)?)
    }
    pair(m, "pixel_width", "pixel_height")
        .or_else(|| pair(m, "image_width", "image_height"))
        .or_else(|| pair(m, "width", "height"))
        .or_else(|| pair(m, "w", "h"))
        .or_else(|| m.pair("size").and_then(|(w, h)| valid(w, h)))
}

pub(super) fn media_bool(m: &MediaObject, key: &str, fallback: bool) -> bool {
    match m.args.get(key) {
        Some(serde_json::Value::Bool(b)) => *b,
        Some(serde_json::Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" | "on" => true,
            "false" | "0" | "no" | "off" => false,
            _ => fallback,
        },
        Some(serde_json::Value::Number(n)) => n.as_f64().map(|v| v != 0.0).unwrap_or(fallback),
        _ => fallback,
    }
}

pub(super) fn pr_raw_path(root: Option<&str>, raw: &str) -> Option<std::path::PathBuf> {
    let trimmed = raw.trim().trim_matches(['\'', '"']);
    let lower = trimmed.to_ascii_lowercase();
    if trimmed.is_empty()
        || matches!(
            lower.as_str(),
            "na" | "none"
                | "black"
                | "white"
                | "empty"
                | "greenscreen"
                | "notetext"
        )
        || lower.starts_with("data:")
        || lower.starts_with("char:")
        || lower.starts_with("bg:")
        || lower.starts_with("sfx:")
        || lower.starts_with("music:")
        || lower.starts_with("voice:")
    {
        return None;
    }
    let resolved = if let Some(rest) = trimmed
        .strip_prefix("@/")
        .or_else(|| trimmed.strip_prefix("@\\"))
    {
        match root.filter(|r| !r.trim().is_empty()) {
            Some(r) => {
                let mut p = std::path::PathBuf::from(r);
                p.push(rest);
                p
            }
            None => std::path::PathBuf::from(rest),
        }
    } else if let Some(rest) = trimmed.strip_prefix("file://localhost/") {
        std::path::PathBuf::from(rest)
    } else {
        let p = std::path::Path::new(trimmed);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            match root.filter(|r| !r.trim().is_empty()) {
                Some(r) => {
                    let mut joined = std::path::PathBuf::from(r);
                    joined.push(trimmed);
                    joined
                }
                None => p.to_path_buf(),
            }
        }
    };
    Some(resolved)
}

pub(super) fn basename_of(raw: &str) -> String {
    raw.trim()
        .trim_matches(['\'', '"'])
        .rsplit(['/', '\\'])
        .find(|s| !s.is_empty())
        .unwrap_or("")
        .to_string()
}
