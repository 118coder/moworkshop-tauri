//! Attachment and skin binary decoders for Spine 3.4-3.6 .skel.

use super::binary_reader::{BinReader, ATTACHMENT_TYPES, MAX_COUNT};
use serde_json::{json, Map, Value};

pub(super) fn read_attachment(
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

pub(super) fn read_skin(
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
