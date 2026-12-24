//! Pure-Rust Live2D Cubism metadata inspection (`.moc3` header validation & `.model3.json` extraction).
//!
//! Shared identically by `moworkshop-rules.wasm` (offline `index.html` / `movie.html`)
//! and `moworkshop-server` (`/api/rules`). WebGL rendering runs in the browser via MIT-licensed PurismCore.

use serde_json::{json, Value};

const MOC_LABELS: &[&str] = &[
    "Unknown",
    "Cubism 3.0",
    "Cubism 3.3",
    "Cubism 4.0",
    "Cubism 4.2",
    "Cubism 5.0",
    "Cubism 5.3",
];
const MIN_MOC3_BYTES: usize = 64;

fn normal_rel_path(raw: &str) -> String {
    let mut parts = Vec::new();
    let normalized = raw.replace('\\', "/");
    for seg in normalized.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            let _ = parts.pop();
        } else {
            parts.push(seg);
        }
    }
    parts.join("/")
}

/// Validates a `.moc3` header slice (magic `MOC3`, minimum length 64 bytes, version `1..=6`).
pub fn inspect_moc3(header: &[u8], total_len: usize) -> Result<Value, String> {
    if total_len < MIN_MOC3_BYTES || header.len() < 5 {
        return Err("MOC3 文件过短或已损坏".into());
    }
    if &header[0..4] != b"MOC3" {
        return Err("文件头不是有效的 Live2D MOC3 格式".into());
    }
    let version_code = header[4];
    if !(1..=6).contains(&version_code) {
        return Err(format!(
            "不支持的 Live2D MOC3 版本号（{version_code}），当前支持 Cubism 3.0–5.3"
        ));
    }
    Ok(json!({
        "valid": true,
        "versionCode": version_code,
        "version": MOC_LABELS[version_code as usize],
        "byteLength": total_len,
    }))
}

/// Validates and normalizes `.model3.json` file references and EyeBlink/LipSync parameter IDs.
pub fn inspect_model3(model3: &Value) -> Result<Value, String> {
    let obj = model3
        .as_object()
        .ok_or_else(|| "model3.json 根节点必须是对象".to_string())?;
    let refs = obj
        .get("FileReferences")
        .and_then(Value::as_object)
        .ok_or_else(|| "model3.json 缺少 FileReferences".to_string())?;
    let moc = refs
        .get("Moc")
        .and_then(Value::as_str)
        .map(normal_rel_path)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "model3.json 中缺少 FileReferences.Moc".to_string())?;

    let textures: Vec<String> = refs
        .get("Textures")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(normal_rel_path)
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let mut motions = Vec::new();
    if let Some(groups) = refs.get("Motions").and_then(Value::as_object) {
        for (group, list_val) in groups {
            let Some(list) = list_val.as_array() else {
                continue;
            };
            for (idx, item) in list.iter().enumerate() {
                if let Some(file) = item
                    .get("File")
                    .and_then(Value::as_str)
                    .map(normal_rel_path)
                    .filter(|s| !s.is_empty())
                {
                    let label = if group.is_empty() { "Motion" } else { group.as_str() };
                    motions.push(json!({
                        "group": group,
                        "name": format!("{label}_{}", idx + 1),
                        "file": file,
                    }));
                }
            }
        }
    }

    let mut expressions = Vec::new();
    if let Some(list) = refs.get("Expressions").and_then(Value::as_array) {
        for item in list {
            if let Some(file) = item
                .get("File")
                .and_then(Value::as_str)
                .map(normal_rel_path)
                .filter(|s| !s.is_empty())
            {
                let name = item
                    .get("Name")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| {
                        let base = file.rsplit('/').next().unwrap_or(&file);
                        base.strip_suffix(".exp3.json")
                            .or_else(|| base.strip_suffix(".EXP3.JSON"))
                            .unwrap_or(base)
                            .to_string()
                    });
                expressions.push(json!({ "name": name, "file": file }));
            }
        }
    }

    let opt_ref = |key: &str| {
        refs.get(key)
            .and_then(Value::as_str)
            .map(normal_rel_path)
            .filter(|s| !s.is_empty())
    };

    let mut eye_blink_ids = Vec::new();
    let mut lip_sync_ids = Vec::new();
    if let Some(groups) = obj.get("Groups").and_then(Value::as_array) {
        for g in groups {
            if g.get("Target").and_then(Value::as_str) != Some("Parameter") {
                continue;
            }
            let ids: Vec<String> = g
                .get("Ids")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            match g.get("Name").and_then(Value::as_str) {
                Some("EyeBlink") => eye_blink_ids.extend(ids),
                Some("LipSync") => lip_sync_ids.extend(ids),
                _ => {}
            }
        }
    }

    Ok(json!({
        "moc": moc,
        "textures": textures,
        "motions": motions,
        "expressions": expressions,
        "physics": opt_ref("Physics"),
        "pose": opt_ref("Pose"),
        "displayInfo": opt_ref("DisplayInfo"),
        "eyeBlinkIds": eye_blink_ids,
        "lipSyncIds": lip_sync_ids,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moc3_header_validation_covers_cubism_3_to_53() {
        for (code, label) in [(1u8, "Cubism 3.0"), (4, "Cubism 4.2"), (6, "Cubism 5.3")] {
            let mut hdr = vec![0u8; 64];
            hdr[0..4].copy_from_slice(b"MOC3");
            hdr[4] = code;
            let info = inspect_moc3(&hdr, 1024).unwrap();
            assert_eq!(info["version"], label);
            assert_eq!(info["versionCode"], code);
        }
        assert!(inspect_moc3(b"NOPE\x04\x00", 1024).is_err());
        assert!(inspect_moc3(b"MOC3\x04", 32).is_err());
        assert!(inspect_moc3(b"MOC3\x09\x00", 128).is_err());
    }

    #[test]
    fn model3_extracts_normalized_refs_and_groups() {
        let m3 = json!({
            "Version": 3,
            "FileReferences": {
                "Moc": "./hero.moc3",
                "Textures": ["tex\\00.png", "./tex/01.webp"],
                "Motions": { "Idle": [{ "File": "motions\\idle.motion3.json" }] },
                "Expressions": [{ "Name": "Smile", "File": "exp/smile.exp3.json" }, { "File": "exp/angry.exp3.json" }],
                "Physics": "./hero.physics3.json"
            },
            "Groups": [
                { "Target": "Parameter", "Name": "EyeBlink", "Ids": ["ParamEyeLOpen", "ParamEyeROpen"] },
                { "Target": "Parameter", "Name": "LipSync", "Ids": ["ParamMouthOpenY"] }
            ]
        });
        let info = inspect_model3(&m3).unwrap();
        assert_eq!(info["moc"], "hero.moc3");
        assert_eq!(info["textures"], json!(["tex/00.png", "tex/01.webp"]));
        assert_eq!(info["motions"][0]["name"], "Idle_1");
        assert_eq!(info["expressions"][1]["name"], "angry");
        assert_eq!(info["physics"], "hero.physics3.json");
        assert_eq!(info["eyeBlinkIds"], json!(["ParamEyeLOpen", "ParamEyeROpen"]));
        assert_eq!(info["lipSyncIds"], json!(["ParamMouthOpenY"]));
        assert!(inspect_model3(&json!({})).is_err());
    }
}
