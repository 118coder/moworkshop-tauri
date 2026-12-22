//! 音频 DSP、波形信封、`silence_slicer`、Beats 合成、FFmpeg 转换及纯 Rust 密码学与 HTTPS 客户端。
//! 零额外 Cargo 依赖，便于离线编译与全链路单元测试。

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use moworkshop_kernel::render as krender;
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

// =========================================================================
// 1. 纯 Rust SHA-1 / SHA-256 / HMAC / RFC3986（用于云端 TTS BYOK 签名）
// =========================================================================

pub fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.as_chunks::<64>().0 {
        let mut w = [0u32; 80];
        for (i, word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

pub fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for (i, word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }
    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

pub fn hmac_sha1(key: &[u8], data: &[u8]) -> [u8; 20] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..20].copy_from_slice(&sha1(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }
    let mut inner = Vec::with_capacity(64 + data.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(data);
    let inner_hash = sha1(&inner);
    let mut outer = Vec::with_capacity(64 + 20);
    outer.extend_from_slice(&opad);
    outer.extend_from_slice(&inner_hash);
    sha1(&outer)
}

pub fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&sha256(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }
    let mut inner = Vec::with_capacity(64 + data.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(data);
    let inner_hash = sha256(&inner);
    let mut outer = Vec::with_capacity(64 + 32);
    outer.extend_from_slice(&opad);
    outer.extend_from_slice(&inner_hash);
    sha256(&outer)
}

pub fn hex_lower(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

/// RFC 3986 URL 编码（用于阿里云 POP / HTTP Query）。
pub fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

pub fn iso8601_utc(unix_secs: u64) -> String {
    let secs = unix_secs as i64;
    let days = secs.div_euclid(86400);
    let tod = secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        y,
        m,
        d,
        tod / 3600,
        (tod % 3600) / 60,
        tod % 60
    )
}

pub fn ymd_utc(unix_secs: u64) -> String {
    let days = (unix_secs as i64).div_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

// =========================================================================
// 2. HTTPS 传输抽象 + Windows 原生 curl.exe 客户端（Secrets 走 stdin，绝不进命令行参数）
// =========================================================================

pub struct HttpResponse {
    pub status: u16,
    pub body: Vec<u8>,
}

pub trait HttpClient {
    fn request(
        &self,
        method: &str,
        url: &str,
        headers: &[(&str, &str)],
        body: Option<&[u8]>,
    ) -> Result<HttpResponse, String>;
}

pub struct CurlHttpClient;

impl HttpClient for CurlHttpClient {
    fn request(
        &self,
        method: &str,
        url: &str,
        headers: &[(&str, &str)],
        body: Option<&[u8]>,
    ) -> Result<HttpResponse, String> {
        curl_request_with_timeout(method, url, headers, body, 25)
    }
}

/// 发送 HTTP 请求并指定超时秒数。AI 接口（推理模型）耗时可能超过 TTS 的 25 秒。
pub fn curl_request_with_timeout(
    method: &str,
    url: &str,
    headers: &[(&str, &str)],
    body: Option<&[u8]>,
    timeout_secs: u32,
) -> Result<HttpResponse, String> {
        let mut config = format!(
            r#"url = "{}"
request = "{}"
silent
show-error
max-time = {}
write-out = "\n%{{http_code}}"
"#,
            escape_curl_str(url),
            escape_curl_str(method),
            timeout_secs.max(1)
        );
        for (k, v) in headers {
            config.push_str(&format!(
                "header = \"{}: {}\"\n",
                escape_curl_str(k),
                escape_curl_str(v)
            ));
        }
        struct TempClean(Option<PathBuf>);
        impl Drop for TempClean {
            fn drop(&mut self) {
                if let Some(p) = self.0.take() {
                    let _ = fs::remove_file(p);
                }
            }
        }
        let _guard = if let Some(data) = body {
            let tmp = std::env::temp_dir().join(format!(
                "mw_http_{}_{}.bin",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0)
            ));
            fs::write(&tmp, data).map_err(|e| format!("写入请求临时体失败：{e}"))?;
            config.push_str(&format!(
                "data-binary = \"@{}\"\n",
                escape_curl_str(&tmp.to_string_lossy().replace('\\', "/"))
            ));
            TempClean(Some(tmp))
        } else {
            TempClean(None)
        };

        let mut cmd = Command::new("curl.exe");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd
            .args(["-K", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("无法启动系统 curl.exe：{e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(config.as_bytes())
                .map_err(|e| format!("写入 curl 配置失败：{e}"))?;
        }
        let out = child
            .wait_with_output()
            .map_err(|e| format!("等待 HTTP 响应失败：{e}"))?;
        if !out.status.success() && out.stdout.is_empty() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "网络请求失败".into()
            } else {
                err
            });
        }
        let Some(pos) = out.stdout.iter().rposition(|&b| b == b'\n') else {
            return Err("无法解析 HTTP 状态码".into());
        };
        let status_str = std::str::from_utf8(&out.stdout[pos + 1..])
            .unwrap_or("0")
            .trim();
        let status: u16 = status_str.parse().unwrap_or(0);
        Ok(HttpResponse {
            status,
            body: out.stdout[..pos].to_vec(),
        })
}

fn escape_curl_str(s: &str) -> String {
    s.chars()
        .filter(|&c| c != '\0' && c != '\r' && c != '\n')
        .flat_map(|c| match c {
            '\\' => vec!['\\', '\\'],
            '"' => vec!['\\', '"'],
            _ => vec![c],
        })
        .collect()
}

// =========================================================================
// 3. 腾讯云 / 阿里云 / Azure 签名与 REST 合成实现（纯函数可单测）
// =========================================================================

pub fn build_tencent_tc3_request(
    secret_id: &str,
    secret_key: &str,
    payload: &Value,
    region: &str,
    unix_secs: u64,
) -> (Vec<(String, String)>, Vec<u8>) {
    let host = "tts.tencentcloudapi.com";
    let service = "tts";
    let body = serde_json::to_vec(payload).unwrap_or_default();
    let payload_hash = hex_lower(&sha256(&body));
    let canonical_headers = format!(
        "content-type:application/json; charset=utf-8\nhost:{}\n",
        host
    );
    let signed_headers = "content-type;host";
    let canonical_req = format!(
        "POST\n/\n\n{}\n{}\n{}",
        canonical_headers, signed_headers, payload_hash
    );
    let date = ymd_utc(unix_secs);
    let scope = format!("{}/{}/tc3_request", date, service);
    let string_to_sign = format!(
        "TC3-HMAC-SHA256\n{}\n{}\n{}",
        unix_secs,
        scope,
        hex_lower(&sha256(canonical_req.as_bytes()))
    );
    let k_date = hmac_sha256(format!("TC3{}", secret_key).as_bytes(), date.as_bytes());
    let k_service = hmac_sha256(&k_date, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"tc3_request");
    let sig = hex_lower(&hmac_sha256(&k_signing, string_to_sign.as_bytes()));
    let auth = format!(
        "TC3-HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
        secret_id, scope, signed_headers, sig
    );
    let headers = vec![
        ("Authorization".into(), auth),
        ("Content-Type".into(), "application/json; charset=utf-8".into()),
        ("Host".into(), host.into()),
        ("X-TC-Action".into(), "TextToVoice".into()),
        ("X-TC-Version".into(), "2019-08-23".into()),
        ("X-TC-Timestamp".into(), unix_secs.to_string()),
        (
            "X-TC-Region".into(),
            if region.is_empty() {
                "ap-guangzhou".into()
            } else {
                region.into()
            },
        ),
    ];
    (headers, body)
}

pub fn build_aliyun_create_token_url(
    akid: &str,
    aksecret: &str,
    unix_secs: u64,
    nonce: &str,
) -> String {
    let timestamp = iso8601_utc(unix_secs);
    let mut params = [
        ("AccessKeyId", akid),
        ("Action", "CreateToken"),
        ("Format", "JSON"),
        ("RegionId", "cn-shanghai"),
        ("SignatureMethod", "HMAC-SHA1"),
        ("SignatureNonce", nonce),
        ("SignatureVersion", "1.0"),
        ("Timestamp", timestamp.as_str()),
        ("Version", "2019-02-28"),
    ];
    params.sort_by(|a, b| a.0.cmp(b.0));
    let canonical_query: String = params
        .iter()
        .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
        .collect::<Vec<_>>()
        .join("&");
    let string_to_sign = format!("GET&%2F&{}", percent_encode(&canonical_query));
    let key = format!("{}&", aksecret);
    let sig = B64.encode(hmac_sha1(key.as_bytes(), string_to_sign.as_bytes()));
    format!(
        "https://nls-meta.cn-shanghai.aliyuncs.com/?Signature={}&{}",
        percent_encode(&sig),
        canonical_query
    )
}

pub fn build_azure_ssml(
    voice: &str,
    style: &str,
    degree: &str,
    role: &str,
    speech_rate_offset: i64,
    pitch_rate_offset: i64,
    text: &str,
) -> String {
    let lang = {
        let mut parts = voice.split('-');
        match (parts.next(), parts.next()) {
            (Some(a), Some(b)) => format!("{}-{}", a, b),
            _ => "zh-CN".to_string(),
        }
    };
    let rate_pct = speech_rate_offset / 5;
    let pitch_pct = pitch_rate_offset / 10;
    let esc = |s: &str| {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
            .replace('\'', "&apos;")
    };
    format!(
        "<speak version=\"1.0\" xmlns=\"http://www.w3.org/2001/10/synthesis\" xmlns:mstts=\"https://www.w3.org/2001/mstts\" xml:lang=\"{lang}\">\
<voice name=\"{voice}\">\
<mstts:express-as style=\"{style}\" styledegree=\"{degree}\" role=\"{role}\">\
<prosody pitch=\"{pitch_pct}%\" rate=\"{rate_pct}%\" volume=\"100\">{body}</prosody>\
</mstts:express-as>\
</voice>\
</speak>",
        lang = esc(&lang),
        voice = esc(voice),
        style = esc(style),
        degree = esc(degree),
        role = esc(role),
        pitch_pct = pitch_pct,
        rate_pct = rate_pct,
        body = esc(text),
    )
}

// =========================================================================
// 4. WAV 解码/编码、dBFS 波形信封与 silence_slicer 音量均衡
// =========================================================================

pub struct PcmAudio {
    pub sample_rate: u32,
    pub channels: u16,
    /// 按交织或单声道折算为单声道标准化 [-1.0, 1.0] 采样序列
    pub mono: Vec<f64>,
    /// 原始 16-bit 交织（如仅需写回 WAV 则重采样/切片使用）
    pub interleaved_i16: Vec<i16>,
}

pub fn parse_wav(bytes: &[u8]) -> Result<PcmAudio, String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("不是有效的 RIFF WAVE 音频".into());
    }
    let mut pos = 12usize;
    let mut audio_format = 1u16;
    let mut channels = 1u16;
    let mut sample_rate = 48000u32;
    let mut bits_per_sample = 16u16;
    let mut pcm_data: Option<&[u8]> = None;

    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size =
            u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]])
                as usize;
        pos += 8;
        let end = pos.saturating_add(size).min(bytes.len());
        if id == b"fmt " && end >= pos + 16 {
            audio_format = u16::from_le_bytes([bytes[pos], bytes[pos + 1]]);
            channels = u16::from_le_bytes([bytes[pos + 2], bytes[pos + 3]]).max(1);
            sample_rate = u32::from_le_bytes([
                bytes[pos + 4],
                bytes[pos + 5],
                bytes[pos + 6],
                bytes[pos + 7],
            ])
            .max(1);
            bits_per_sample = u16::from_le_bytes([bytes[pos + 14], bytes[pos + 15]]);
        } else if id == b"data" {
            pcm_data = Some(&bytes[pos..end]);
            break;
        }
        pos = end + (size & 1);
    }
    let data = pcm_data.ok_or("WAV 缺少 data 块")?;
    let mut interleaved_i16 = Vec::new();
    match (audio_format, bits_per_sample) {
        (1, 16) => {
            for ch in data.as_chunks::<2>().0 {
                interleaved_i16.push(i16::from_le_bytes([ch[0], ch[1]]));
            }
        }
        (3, 32) => {
            for ch in data.as_chunks::<4>().0 {
                let f = f32::from_le_bytes([ch[0], ch[1], ch[2], ch[3]]);
                let s = (f.clamp(-1.0, 1.0) * 32767.0).round() as i16;
                interleaved_i16.push(s);
            }
        }
        (1, 8) => {
            for &b in data {
                let s = ((b as i16) - 128) * 256;
                interleaved_i16.push(s);
            }
        }
        _ => {
            return Err(format!(
                "暂不支持的 WAV 编码 format={} bits={}",
                audio_format, bits_per_sample
            ));
        }
    }
    let ch = channels as usize;
    let mut mono = Vec::with_capacity(interleaved_i16.len() / ch.max(1));
    for frame in interleaved_i16.chunks(ch.max(1)) {
        let avg = frame.iter().map(|&s| s as f64 / 32768.0).sum::<f64>() / frame.len() as f64;
        mono.push(avg);
    }
    Ok(PcmAudio {
        sample_rate,
        channels,
        mono,
        interleaved_i16,
    })
}

pub fn encode_wav_pcm16(sample_rate: u32, channels: u16, samples: &[i16]) -> Vec<u8> {
    let ch = channels.max(1);
    let data_bytes = (samples.len() * 2) as u32;
    let byte_rate = sample_rate * u32::from(ch) * 2;
    let block_align = ch * 2;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&ch.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

/// 读取本地音频文件并解成 PCM（WAV 直接零进程读取，其余格式自动调 FFmpeg 解码成单声道 16k PCM）。
pub fn decode_audio_file(path: &Path) -> Result<PcmAudio, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext == "wav" {
        if let Ok(bytes) = fs::read(path) {
            if let Ok(pcm) = parse_wav(&bytes) {
                return Ok(pcm);
            }
        }
    }
    let ffmpeg = krender::find_ffmpeg().ok_or("解码非 WAV 音频需要 FFmpeg")?;
    let out = krender::media_command(&ffmpeg)
        .args(["-v", "error", "-i"])
        .arg(path)
        .args(["-f", "wav", "-acodec", "pcm_s16le", "-ac", "1", "-ar", "16000", "-"])
        .output()
        .map_err(|e| format!("调用 FFmpeg 解码音频失败：{e}"))?;
    if !out.status.success() || out.stdout.len() < 44 {
        let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if msg.is_empty() {
            "FFmpeg 无法解码音频".into()
        } else {
            msg
        });
    }
    parse_wav(&out.stdout)
}

/// 对齐回声工坊 `Audio.dBFS(framerate // tick)`：按时间片计算 dBFS 包络（底限 `-100.0`）。
pub fn dbfs_envelope(pcm: &PcmAudio, chunks_per_sec: f64) -> Vec<f64> {
    if pcm.mono.is_empty() {
        return Vec::new();
    }
    let cps = chunks_per_sec.max(1.0);
    let step = (pcm.sample_rate as f64 / cps).round().max(1.0) as usize;
    let mut env = Vec::with_capacity(pcm.mono.len().div_ceil(step));
    for chunk in pcm.mono.chunks(step) {
        let mean_sq = chunk.iter().map(|&s| s * s).sum::<f64>() / chunk.len() as f64;
        let rms = mean_sq.sqrt();
        let db = if rms <= 1e-6 {
            -100.0
        } else {
            (20.0 * rms.log10()).max(-100.0)
        };
        env.push(db);
    }
    env
}

/// 对齐回声工坊 `TTSengines.py:145-180` `silence_slicer` + `volume_balance`：
/// 按 0.1s 窗、`abs.mean() > 20` 裁去首尾静音并应用 `gain_db` 增益。
pub fn slice_and_balance_wav(
    wav_bytes: &[u8],
    gain_db: f64,
    trim_silence: bool,
) -> Result<Vec<u8>, String> {
    let pcm = parse_wav(wav_bytes)?;
    let ch = pcm.channels.max(1) as usize;
    let frame_count = pcm.interleaved_i16.len() / ch;
    if frame_count == 0 {
        return Ok(wav_bytes.to_vec());
    }
    let (start_frame, end_frame) = if trim_silence {
        let win = (pcm.sample_rate / 10).max(1) as usize;
        let n_win = frame_count / win + 1;
        let mut first_true: Option<usize> = None;
        let mut last_true = 0usize;
        for wi in 0..n_win {
            let f0 = wi * win;
            let f1 = ((wi + 1) * win).min(frame_count);
            if f0 >= f1 {
                continue;
            }
            let slice = &pcm.interleaved_i16[f0 * ch..f1 * ch];
            let mean_abs =
                slice.iter().map(|&s| (s as i32).abs() as f64).sum::<f64>() / slice.len() as f64;
            if mean_abs > 20.0 {
                if first_true.is_none() {
                    first_true = Some(wi);
                }
                last_true = wi;
            }
        }
        match first_true {
            Some(first) => ((first * win).min(frame_count), ((last_true + 1) * win).min(frame_count)),
            None => (0, frame_count),
        }
    } else {
        (0, frame_count)
    };
    let factor = if gain_db.abs() < 1e-6 {
        1.0
    } else {
        10f64.powf(gain_db / 20.0)
    };
    let s0 = start_frame * ch;
    let s1 = (end_frame * ch).max(s0).min(pcm.interleaved_i16.len());
    let out_samples: Vec<i16> = if s0 == 0 && s1 == pcm.interleaved_i16.len() && (factor - 1.0).abs() < 1e-6 {
        pcm.interleaved_i16
    } else {
        pcm.interleaved_i16[s0..s1]
            .iter()
            .map(|&s| (s as f64 * factor).round().clamp(-32768.0, 32767.0) as i16)
            .collect()
    };
    Ok(encode_wav_pcm16(pcm.sample_rate, pcm.channels, &out_samples))
}

/// 生成内置节奏音单拍 48kHz 单声道 PCM（对应 `./assets/beats/{da,dang,ka,zi}.wav`）。
pub fn synthesize_beat_unit(kind: &str) -> Vec<i16> {
    let rate = 48000usize;
    let (dur_ms, f0, f1, noise_mix) = match kind {
        "dududu" | "dang" => (72, 660.0f64, 520.0f64, 0.04),
        "kakaka" | "ka" => (36, 1400.0f64, 620.0f64, 0.35),
        "zizizi" | "zi" => (46, 2200.0f64, 1850.0f64, 0.55),
        _ => (48, 880.0f64, 420.0f64, 0.12), // dadada / da
    };
    let n = rate * dur_ms / 1000;
    let mut out = Vec::with_capacity(n);
    let mut rng = 0x9E37_79B9_7F4A_7C15u64;
    let mut phase = 0.0f64;
    for i in 0..n {
        let t = i as f64 / n as f64;
        let freq = f0 + (f1 - f0) * t;
        phase += 2.0 * std::f64::consts::PI * freq / rate as f64;
        rng = rng.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let white = ((rng >> 33) as f64 / (u32::MAX as f64 / 2.0)) - 1.0;
        let attack = (i as f64 / (rate as f64 * 0.002)).min(1.0);
        let decay = (-t * 6.5).exp();
        let val = ((phase.sin() * (1.0 - noise_mix) + white * noise_mix) * attack * decay * 14000.0)
            .round()
            .clamp(-32768.0, 32767.0) as i16;
        out.push(val);
    }
    out
}

/// 按回声工坊 `Beats_engine.start()`：以 48kHz 生成按字叠加的节拍 WAV（`SE-媒体` 或 `dadada/dududu/kakaka/zizizi`）。
pub fn synthesize_beats_wav(text: &str, unit_48k_mono: &[i16], char_sec: f64) -> Vec<u8> {
    let rate = 48000usize;
    let char_count = text.chars().count();
    let base_frames = ((char_count as f64) * char_sec.max(0.0) * rate as f64 + 48.0).ceil() as usize;
    let mut total_frames = base_frames.max(rate / 20);
    if char_sec > 0.0 && !unit_48k_mono.is_empty() {
        for (idx, ch) in text.chars().enumerate() {
            if ch.is_alphanumeric() {
                let pos = ((idx as f64) * char_sec * rate as f64).round() as usize;
                total_frames = total_frames.max(pos + unit_48k_mono.len());
            }
        }
    }
    let mut mix = vec![0i32; total_frames];
    if char_sec > 0.0 && !unit_48k_mono.is_empty() {
        for (idx, ch) in text.chars().enumerate() {
            if !ch.is_alphanumeric() {
                continue;
            }
            let pos = ((idx as f64) * char_sec * rate as f64).round() as usize;
            for (k, &s) in unit_48k_mono.iter().enumerate() {
                if pos + k < mix.len() {
                    mix[pos + k] += i32::from(s);
                }
            }
        }
    }
    let pcm16: Vec<i16> = mix
        .into_iter()
        .map(|v| v.clamp(-32768, 32767) as i16)
        .collect();
    encode_wav_pcm16(rate as u32, 1, &pcm16)
}

pub fn resample_mono_48k(pcm: &PcmAudio) -> Vec<i16> {
    if pcm.mono.is_empty() {
        return Vec::new();
    }
    if pcm.sample_rate == 48000 {
        return pcm
            .mono
            .iter()
            .map(|&v| (v * 32767.0).round().clamp(-32768.0, 32767.0) as i16)
            .collect();
    }
    let ratio = pcm.sample_rate as f64 / 48000.0;
    let out_len = ((pcm.mono.len() as f64) / ratio).ceil().max(1.0) as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let src = (i as f64) * ratio;
        let i0 = (src.floor() as usize).min(pcm.mono.len() - 1);
        let i1 = (i0 + 1).min(pcm.mono.len() - 1);
        let frac = src - i0 as f64;
        let sample = pcm.mono[i0] * (1.0 - frac) + pcm.mono[i1] * frac;
        out.push((sample * 32767.0).round().clamp(-32768.0, 32767.0) as i16);
    }
    out
}

/// FFmpeg 音频转码（供 `auto_convert` 将 mp3/m4a/flac 等转换为 wav 或 ogg）。
pub fn convert_audio_file(src: &Path, dst_format: &str) -> Result<(PathBuf, f64), String> {
    let ext = match dst_format.to_ascii_lowercase().as_str() {
        "ogg" => "ogg",
        _ => "wav",
    };
    let dst = src.with_extension(ext);
    let ffmpeg = krender::find_ffmpeg().ok_or("音频转换需要安装 FFmpeg")?;
    let mut cmd = krender::media_command(&ffmpeg);
    cmd.args(["-y", "-v", "error", "-i"]).arg(src);
    if ext == "ogg" {
        cmd.args(["-c:a", "libvorbis", "-q:a", "5"]);
    } else {
        cmd.args(["-acodec", "pcm_s16le", "-ar", "48000"]);
    }
    let out = cmd
        .arg(&dst)
        .output()
        .map_err(|e| format!("运行 FFmpeg 转码失败：{e}"))?;
    if !out.status.success() {
        return Err(format!(
            "FFmpeg 转码失败：{}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let dur = probe_audio_duration(&dst).unwrap_or(0.0);
    Ok((dst, dur))
}

pub fn probe_audio_duration(path: &Path) -> Result<f64, String> {
    let pcm = decode_audio_file(path)?;
    if pcm.sample_rate == 0 {
        return Ok(0.0);
    }
    Ok(((pcm.mono.len() as f64 / pcm.sample_rate as f64) * 100.0).round() / 100.0)
}

pub fn probe_audio_json(path: &Path) -> Result<Value, String> {
    let pcm = decode_audio_file(path)?;
    let duration = ((pcm.mono.len() as f64 / pcm.sample_rate.max(1) as f64) * 100.0).round() / 100.0;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    Ok(json!({
        "ok": true,
        "duration": duration,
        "sampleRate": pcm.sample_rate,
        "channels": pcm.channels,
        "format": ext,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha1_sha256_and_hmac_match_rfc_vectors() {
        assert_eq!(
            hex_lower(&sha1(b"abc")),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
        assert_eq!(
            hex_lower(&sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        // RFC 4231 Test Case 2 (Jefe / what do ya want for nothing?)
        assert_eq!(
            hex_lower(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        // RFC 2202 Test Case 2
        assert_eq!(
            hex_lower(&hmac_sha1(b"Jefe", b"what do ya want for nothing?")),
            "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79"
        );
    }

    #[test]
    fn tencent_and_aliyun_signers_produce_valid_headers_and_urls() {
        let (headers, body) = build_tencent_tc3_request(
            "AKIDtest",
            "SecretTest",
            &json!({"Text": "你好", "VoiceType": 101001}),
            "ap-guangzhou",
            1700000000,
        );
        assert!(!body.is_empty());
        let auth = headers
            .iter()
            .find(|(k, _)| k == "Authorization")
            .unwrap()
            .1
            .clone();
        assert!(auth.starts_with("TC3-HMAC-SHA256 Credential=AKIDtest/2023-11-14/tts/tc3_request, SignedHeaders=content-type;host, Signature="));

        let url = build_aliyun_create_token_url("ak", "sk", 1700000000, "nonce123");
        assert!(url.starts_with("https://nls-meta.cn-shanghai.aliyuncs.com/?Signature="));
        assert!(url.contains("Action=CreateToken"));
        assert!(url.contains("Timestamp=2023-11-14T22%3A13%3A20Z"));
    }

    #[test]
    fn silence_slicer_dbfs_and_beats_work_offline() {
        // 首尾各 0.2s 静音 + 中间 0.2s 非静音 1kHz 信号（16kHz）
        let rate = 16000u32;
        let mut samples = vec![0i16; 3200];
        for i in 0..3200 {
            let s = ((i as f64 * 0.4).sin() * 6000.0) as i16;
            samples.push(s);
        }
        samples.extend(vec![0i16; 3200]);
        let wav = encode_wav_pcm16(rate, 1, &samples);
        let sliced = slice_and_balance_wav(&wav, 6.0, true).unwrap();
        let sliced_pcm = parse_wav(&sliced).unwrap();
        assert!(sliced_pcm.mono.len() <= 4800, "首尾静音应被裁剪");
        let peak = sliced_pcm
            .interleaved_i16
            .iter()
            .map(|&s| i32::from(s).abs())
            .max()
            .unwrap();
        assert!(peak > 10000, "+6dB 增益应放大波峰: peak={peak}");

        let env = dbfs_envelope(&sliced_pcm, 10.0);
        assert!(!env.is_empty());
        assert!(env.iter().any(|&v| v > -30.0));

        let unit = synthesize_beat_unit("dadada");
        let beats = synthesize_beats_wav("你好12", &unit, 0.1);
        let bpcm = parse_wav(&beats).unwrap();
        assert_eq!(bpcm.sample_rate, 48000);
        assert!(bpcm.mono.len() >= 14400);
    }

    #[test]
    fn escape_curl_str_strips_control_newlines_and_escapes_quotes() {
        assert_eq!(
            escape_curl_str("a\"b\\c\r\nX-Inject: 1\0"),
            "a\\\"b\\\\cX-Inject: 1"
        );
    }
}
