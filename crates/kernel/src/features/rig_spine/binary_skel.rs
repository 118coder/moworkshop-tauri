//! Top-level Spine 3.4 / 3.5 / 3.6 binary .skel -> canonical 3.8 JSON decoder.

use super::binary_anim::read_animation;
use super::binary_att::read_skin;
use super::binary_reader::{BinReader, SkelNames, BLEND_MODES, POSITION_MODES, ROTATE_MODES, SPACING_MODES, TRANSFORM_MODES};
use super::json_norm::ensure_two_color_dark_slots;
use super::version::{minor_of, normalize_version};
use serde_json::{json, Map, Value};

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
