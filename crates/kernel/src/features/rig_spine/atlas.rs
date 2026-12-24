//! Spine TextureAtlas sniffing, page/PMA parsing, and 4.x -> 3.x normalization.

use serde_json::{json, Value};
use std::collections::BTreeSet;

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
