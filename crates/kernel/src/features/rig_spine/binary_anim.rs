//! Animation timeline binary decoder for Spine 3.4-3.6 .skel.

use super::binary_reader::{BinReader, SkelNames, MAX_COUNT};
use serde_json::{json, Map, Value};

pub(super) fn read_animation(r: &mut BinReader<'_>, names: &SkelNames<'_>) -> Result<Value, String> {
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
