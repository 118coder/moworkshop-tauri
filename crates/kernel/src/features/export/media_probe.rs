//! 媒体探测：图片尺寸与 WAV/Ogg/MP3 音频时长。
use super::*;

fn read_file_prefix(path: &std::path::Path, max: usize) -> Option<Vec<u8>> {
    use std::io::Read;
    let file = std::fs::File::open(path).ok()?;
    let mut limited = file.take(max as u64);
    let mut buf = Vec::new();
    limited.read_to_end(&mut buf).ok()?;
    Some(buf)
}

fn image_dims_from_bytes(b: &[u8]) -> Option<(f64, f64)> {
    if b.len() >= 24 && &b[0..8] == b"\x89PNG\r\n\x1a\n" && &b[12..16] == b"IHDR" {
        let w = u32::from_be_bytes([b[16], b[17], b[18], b[19]]);
        let h = u32::from_be_bytes([b[20], b[21], b[22], b[23]]);
        if w > 0 && h > 0 {
            return Some((f64::from(w), f64::from(h)));
        }
    }
    if b.len() >= 10
        && (&b[0..6] == b"GIF87a" || &b[0..6] == b"GIF89a")
    {
        let w = u16::from_le_bytes([b[6], b[7]]);
        let h = u16::from_le_bytes([b[8], b[9]]);
        if w > 0 && h > 0 {
            return Some((f64::from(w), f64::from(h)));
        }
    }
    if b.len() >= 26 && &b[0..2] == b"BM" {
        let dib = u32::from_le_bytes([b[14], b[15], b[16], b[17]]);
        if dib == 12 && b.len() >= 22 {
            let w = u16::from_le_bytes([b[18], b[19]]);
            let h = u16::from_le_bytes([b[20], b[21]]);
            if w > 0 && h > 0 {
                return Some((f64::from(w), f64::from(h)));
            }
        } else {
            let w = i32::from_le_bytes([b[18], b[19], b[20], b[21]]);
            let h = i32::from_le_bytes([b[22], b[23], b[24], b[25]]).unsigned_abs();
            if w > 0 && h > 0 {
                return Some((f64::from(w), f64::from(h)));
            }
        }
    }
    if b.len() >= 4 && b[0] == 0xFF && b[1] == 0xD8 {
        let mut i = 2usize;
        while i + 3 < b.len() {
            if b[i] != 0xFF {
                i += 1;
                continue;
            }
            while i < b.len() && b[i] == 0xFF {
                i += 1;
            }
            if i >= b.len() {
                break;
            }
            let marker = b[i];
            i += 1;
            if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
                continue;
            }
            if marker == 0xD9 || marker == 0xDA {
                break;
            }
            if i + 2 > b.len() {
                break;
            }
            let len = usize::from(u16::from_be_bytes([b[i], b[i + 1]]));
            if len < 2 {
                break;
            }
            let seg = i + 2;
            if (0xC0..=0xCF).contains(&marker)
                && marker != 0xC4
                && marker != 0xC8
                && marker != 0xCC
                && seg + 5 <= b.len()
            {
                let h = u16::from_be_bytes([b[seg + 1], b[seg + 2]]);
                let w = u16::from_be_bytes([b[seg + 3], b[seg + 4]]);
                if w > 0 && h > 0 {
                    return Some((f64::from(w), f64::from(h)));
                }
            }
            i += len;
        }
    }
    if b.len() >= 30 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        let chunk = &b[12..16];
        let payload = 20usize;
        match chunk {
            b"VP8X" if b.len() >= payload + 10 => {
                let w = 1 + (u32::from(b[payload + 4])
                    | (u32::from(b[payload + 5]) << 8)
                    | (u32::from(b[payload + 6]) << 16));
                let h = 1 + (u32::from(b[payload + 7])
                    | (u32::from(b[payload + 8]) << 8)
                    | (u32::from(b[payload + 9]) << 16));
                return Some((f64::from(w), f64::from(h)));
            }
            b"VP8 " if b.len() >= payload + 10
                && b[payload + 3] == 0x9D
                && b[payload + 4] == 0x01
                && b[payload + 5] == 0x2A =>
            {
                let w = u16::from_le_bytes([b[payload + 6], b[payload + 7]]) & 0x3FFF;
                let h = u16::from_le_bytes([b[payload + 8], b[payload + 9]]) & 0x3FFF;
                if w > 0 && h > 0 {
                    return Some((f64::from(w), f64::from(h)));
                }
            }
            b"VP8L" if b.len() >= payload + 5 && b[payload] == 0x2F => {
                let bits = u32::from_le_bytes([
                    b[payload + 1],
                    b[payload + 2],
                    b[payload + 3],
                    b[payload + 4],
                ]);
                let w = (bits & 0x3FFF) + 1;
                let h = ((bits >> 14) & 0x3FFF) + 1;
                return Some((f64::from(w), f64::from(h)));
            }
            _ => {}
        }
    }
    None
}

fn image_dims_from_path(path: &std::path::Path) -> Option<(f64, f64)> {
    let bytes = read_file_prefix(path, 262_144)?;
    image_dims_from_bytes(&bytes)
}

pub(super) fn media_image_dims(
    project: &Project,
    root: Option<&str>,
    media: Option<&MediaObject>,
    raw_path: &str,
    fallback: (f64, f64),
) -> (f64, f64) {
    if let Some(path) = pr_raw_path(root, raw_path) {
        if let Some(dims) = image_dims_from_path(&path) {
            return dims;
        }
    }
    if let Some(m) = media {
        if let Some(dims) = media_arg_dims(m) {
            return dims;
        }
    }
    if let Some(m) = media_lookup_for_path(project, raw_path) {
        if let Some(dims) = media_arg_dims(m) {
            return dims;
        }
    }
    fallback
}

fn wav_duration_seconds(b: &[u8]) -> Option<f64> {
    if b.len() < 12 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return None;
    }
    let mut i = 12usize;
    let mut byte_rate = 0u32;
    let mut data_size: Option<u32> = None;
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let size = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]);
        let payload = i + 8;
        if id == b"fmt " && payload + 12 <= b.len() {
            let br = u32::from_le_bytes([
                b[payload + 8],
                b[payload + 9],
                b[payload + 10],
                b[payload + 11],
            ]);
            if br > 0 {
                byte_rate = br;
            }
        } else if id == b"data" {
            data_size = Some(size);
        }
        if byte_rate > 0 && data_size.is_some() {
            break;
        }
        let advance = 8usize
            .saturating_add(size as usize)
            .saturating_add((size as usize) & 1);
        if advance <= 8 {
            break;
        }
        i = i.saturating_add(advance);
    }
    let ds = data_size?;
    if byte_rate == 0 || ds == 0 || ds == u32::MAX {
        return None;
    }
    Some(f64::from(ds) / f64::from(byte_rate))
}

fn read_file_tail(path: &std::path::Path, max: usize) -> Option<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(max as u64);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = Vec::new();
    file.take(len - start).read_to_end(&mut buf).ok()?;
    Some(buf)
}

/// Ogg Vorbis 时长：首页识别头提供采样率，最后一页的 granule position 是总采样数。
fn ogg_duration_seconds(path: &std::path::Path) -> Option<f64> {
    let head = read_file_prefix(path, 65_536)?;
    let mut rate = 0u32;
    let mut i = 0usize;
    while i + 27 <= head.len() {
        if &head[i..i + 4] == b"OggS" {
            let nseg = usize::from(head[i + 26]);
            let payload = i + 27 + nseg;
            if payload + 16 <= head.len()
                && head[payload] == 1
                && &head[payload + 1..payload + 7] == b"vorbis"
            {
                rate = u32::from_le_bytes([
                    head[payload + 12],
                    head[payload + 13],
                    head[payload + 14],
                    head[payload + 15],
                ]);
                break;
            }
        }
        i += 1;
    }
    if rate == 0 {
        return None;
    }
    let tail = read_file_tail(path, 262_144)?;
    let mut best: Option<u64> = None;
    let mut j = 0usize;
    while j + 27 <= tail.len() {
        if &tail[j..j + 4] == b"OggS" && tail[j + 4] == 0 {
            let nseg = usize::from(tail[j + 26]);
            let header_len = 27 + nseg;
            if j + header_len <= tail.len() {
                let mut body = 0usize;
                for k in 0..nseg {
                    body += usize::from(tail[j + 27 + k]);
                }
                let granule = u64::from_le_bytes([
                    tail[j + 6],
                    tail[j + 7],
                    tail[j + 8],
                    tail[j + 9],
                    tail[j + 10],
                    tail[j + 11],
                    tail[j + 12],
                    tail[j + 13],
                ]);
                if granule != u64::MAX && granule > 0 {
                    best = Some(granule);
                }
                let next = j + header_len + body;
                if next > j {
                    j = next;
                    continue;
                }
            }
        }
        j += 1;
    }
    let samples = best?;
    Some(samples as f64 / f64::from(rate))
}

/// MP3 时长：优先 Xing/Info 帧数，否则按首帧码率估算 CBR 时长。
fn mp3_duration_seconds(path: &std::path::Path) -> Option<f64> {
    const BR1: [u32; 16] = [
        0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
    ];
    const BR2: [u32; 16] = [
        0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
    ];
    const SR1: [u32; 4] = [44_100, 48_000, 32_000, 0];
    const SR2: [u32; 4] = [22_050, 24_000, 16_000, 0];
    let file_len = std::fs::metadata(path).ok()?.len();
    let head = read_file_prefix(path, 65_536)?;
    let mut start = 0usize;
    if head.len() >= 10 && &head[0..3] == b"ID3" {
        let size = ((usize::from(head[6]) & 0x7f) << 21)
            | ((usize::from(head[7]) & 0x7f) << 14)
            | ((usize::from(head[8]) & 0x7f) << 7)
            | (usize::from(head[9]) & 0x7f);
        start = 10 + size + if head[5] & 0x10 != 0 { 10 } else { 0 };
    }
    let mut i = start;
    while i + 4 <= head.len() {
        let h = u32::from_be_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]);
        if (h & 0xFFE0_0000) == 0xFFE0_0000 {
            let ver = (h >> 19) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
            let layer = (h >> 17) & 3; // 1 = Layer III
            let br_idx = ((h >> 12) & 0xF) as usize;
            let sr_idx = ((h >> 10) & 3) as usize;
            let chan = (h >> 6) & 3;
            if ver == 1 || layer != 1 || br_idx == 0 || br_idx == 15 || sr_idx == 3 {
                i += 1;
                continue;
            }
            let mpeg1 = ver == 3;
            let br = if mpeg1 { BR1[br_idx] * 1000 } else { BR2[br_idx] * 1000 };
            let sr = if mpeg1 { SR1[sr_idx] } else { SR2[sr_idx] };
            if br == 0 || sr == 0 {
                return None;
            }
            let samples_per_frame = if mpeg1 { 1152.0 } else { 576.0 };
            let side = match (mpeg1, chan == 3) {
                (true, true) => 17,
                (true, false) => 32,
                (false, true) => 9,
                (false, false) => 17,
            };
            let x = i + 4 + side;
            if x + 12 <= head.len() && (&head[x..x + 4] == b"Xing" || &head[x..x + 4] == b"Info") {
                let flags = u32::from_be_bytes([
                    head[x + 4],
                    head[x + 5],
                    head[x + 6],
                    head[x + 7],
                ]);
                if flags & 1 != 0 {
                    let frames = f64::from(u32::from_be_bytes([
                        head[x + 8],
                        head[x + 9],
                        head[x + 10],
                        head[x + 11],
                    ]));
                    if frames > 0.0 {
                        return Some(frames * samples_per_frame / f64::from(sr));
                    }
                }
            }
            let audio_bytes = file_len.saturating_sub(i as u64) as f64;
            let secs = audio_bytes * 8.0 / f64::from(br);
            return (secs > 0.0 && secs < 86_400.0).then_some(secs);
        }
        i += 1;
    }
    None
}

pub(super) fn audio_duration_frames(
    root: Option<&str>,
    raw_path: &str,
    fps: u64,
) -> Option<u64> {
    let path = pr_raw_path(root, raw_path)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let secs = match ext.as_str() {
        "ogg" | "oga" => ogg_duration_seconds(&path),
        "mp3" => mp3_duration_seconds(&path),
        _ => read_file_prefix(&path, 262_144).and_then(|b| wav_duration_seconds(&b)),
    }?;
    let frames = (secs * fps.max(1) as f64) as u64;
    (frames > 0).then_some(frames)
}
