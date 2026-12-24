//! Standard Base64 decoder (zero external crates) for WASM JSON rig requests.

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
