//! Bounds-checked binary reader and shared enum/limit constants for Spine 3.4-3.6 .skel.

use serde_json::{json, Map, Value};

pub(super) const TRANSFORM_MODES: &[&str] = &[
    "normal",
    "onlyTranslation",
    "noRotationOrReflection",
    "noScale",
    "noScaleOrReflection",
];
pub(super) const BLEND_MODES: &[&str] = &["normal", "additive", "multiply", "screen"];
pub(super) const POSITION_MODES: &[&str] = &["fixed", "percent"];
pub(super) const SPACING_MODES: &[&str] = &["length", "fixed", "percent"];
pub(super) const ROTATE_MODES: &[&str] = &["tangent", "chain", "chainScale"];
pub(super) const ATTACHMENT_TYPES: &[&str] = &[
    "region",
    "boundingbox",
    "mesh",
    "linkedmesh",
    "path",
    "point",
    "clipping",
];

pub(super) const MAX_COUNT: usize = 100_000;
pub(super) const MAX_ITEMS: usize = 10_000;
pub(super) const MAX_STR_LEN: usize = 1_048_576;

// ---------- Binary reader for Spine 3.4 / 3.5 / 3.6 (.skel) ----------

pub(super) struct BinReader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> BinReader<'a> {
    pub(super) fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, at: 0 }
    }
    pub(super) fn need(&self, n: usize) -> Result<(), String> {
        self.at
            .checked_add(n)
            .filter(|&end| end <= self.bytes.len())
            .map(|_| ())
            .ok_or_else(|| "骨骼二进制数据意外截断".to_string())
    }
    pub(super) fn read_u8(&mut self) -> Result<u8, String> {
        self.need(1)?;
        let b = self.bytes[self.at];
        self.at += 1;
        Ok(b)
    }
    pub(super) fn read_i8(&mut self) -> Result<i8, String> {
        Ok(self.read_u8()? as i8)
    }
    pub(super) fn read_bool(&mut self) -> Result<bool, String> {
        Ok(self.read_u8()? != 0)
    }
    pub(super) fn read_u16(&mut self) -> Result<u16, String> {
        self.need(2)?;
        let arr = [self.bytes[self.at], self.bytes[self.at + 1]];
        self.at += 2;
        Ok(u16::from_be_bytes(arr))
    }
    pub(super) fn read_i32(&mut self) -> Result<i32, String> {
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
    pub(super) fn read_u32(&mut self) -> Result<u32, String> {
        Ok(self.read_i32()? as u32)
    }
    pub(super) fn read_f32(&mut self) -> Result<f64, String> {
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
    pub(super) fn read_int(&mut self, optimize_positive: bool) -> Result<i32, String> {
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
    pub(super) fn read_index(&mut self, len: usize, label: &str) -> Result<usize, String> {
        let idx = self.read_int(true)?;
        if idx < 0 || (idx as usize) >= len {
            return Err(format!("{label}索引无效 ({idx})"));
        }
        Ok(idx as usize)
    }
    pub(super) fn read_count(&mut self, label: &str) -> Result<usize, String> {
        let n = self.read_int(true)?;
        if n < 0 || (n as usize) > MAX_ITEMS {
            return Err(format!("{label}数量无效 ({n})"));
        }
        Ok(n as usize)
    }
    pub(super) fn read_string(&mut self) -> Result<Option<String>, String> {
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
    pub(super) fn read_rgba_hex(&mut self) -> Result<String, String> {
        Ok(format!("{:08x}", self.read_u32()?))
    }
    pub(super) fn read_rgb_hex(&mut self) -> Result<String, String> {
        Ok(format!("{:06x}", self.read_u32()? & 0xff_ffff))
    }
    pub(super) fn read_curve(&mut self, frame: &mut Map<String, Value>) -> Result<(), String> {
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
    pub(super) fn read_short_array(&mut self) -> Result<Vec<Value>, String> {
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
    pub(super) fn read_vertices(&mut self, vertex_count: usize) -> Result<Vec<Value>, String> {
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

pub(super) struct SkelNames<'a> {
    pub(super) bones: &'a [String],
    pub(super) slots: &'a [String],
    pub(super) ik: &'a [String],
    pub(super) transform: &'a [String],
    pub(super) path: &'a [String],
    pub(super) skins: &'a [String],
    pub(super) events: &'a [String],
}
