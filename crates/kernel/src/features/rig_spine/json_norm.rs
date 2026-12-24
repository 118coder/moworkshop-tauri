//! Legacy Spine JSON normalizer (2.1 / 3.0-3.7 / 3.8.75 -> canonical 3.8 JSON).

use super::version::{infer_json_version, is_legacy_minor, minor_of, normalize_version};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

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
pub(super) fn ensure_two_color_dark_slots(doc: &mut Map<String, Value>) {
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
