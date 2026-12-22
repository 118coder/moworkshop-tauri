//! `.emprojects` v3 单文件便携容器与多级素材自愈引擎。
//!
//! 容器布局（零新增依赖，纯标准库 + flate2 + serde_json）：
//! - `0..8`   : 魔数 `EMPROJ3\n`
//! - `8..12`  : Flags (`u32 LE`): bit0 = gzip 正文, bit1 = 含 assetManifest
//! - `12..16` : 未压缩 JSON 头部长度 `H` (`u32 LE`, <= 16 MiB)
//! - `16..20` : 头部 IEEE CRC-32 (`u32 LE`)
//! - `20..24` : 压缩正文 IEEE CRC-32 (`u32 LE`)
//! - `24..32` : 解压后正文长度 `U` (`u64 LE`, <= 128 MiB，防 zip-bomb)
//! - `32..32+H` : 未压缩 UTF-8 JSON 头部（列表浏览仅读此段）
//! - `32+H..`   : Gzip(level 6) JSON 正文（project 共享区 / docs / assetManifest）
//!
//! 兼容读取：EMPROJ3（全校验）、EMPROJ2（无校验和）、v1 明文 JSON。
use super::{
    add_asset_root, canonical, characters, clean_user_path, has_wildcard,
    is_known_builtin_asset_path, media_links, App, ProjectBundle, ProjectDoc, BUILTIN_MEDIA,
};
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};

pub(super) const MAGIC_V3: &[u8] = b"EMPROJ3\n";
pub(super) const MAGIC_V2: &[u8] = b"EMPROJ2\n";
pub(super) const FLAG_GZIP: u32 = 1 << 0;
pub(super) const FLAG_MANIFEST: u32 = 1 << 1;
pub(super) const HEADER_PREFIX_V3: usize = 32;
pub(super) const HEADER_PREFIX_V2: usize = 12;
pub(super) const MAX_HEADER_BYTES: usize = 16 * 1024 * 1024;
pub(super) const MAX_UNCOMPRESSED_BYTES: usize = 128 * 1024 * 1024;
const MAX_V1_LIST_BYTES: u64 = 2 * 1024 * 1024;

const FINGERPRINT_WINDOW: u64 = 64 * 1024;
const MAX_AUTO_VISITS: usize = 8000;
const MAX_AUTO_DEPTH: usize = 4;
const MAX_PARENT_ASCENT: usize = 2;

const COMMON_ASSET_DIRS: &[&str] = &[
    "assets", "media", "素材", "背景", "立绘", "音频", "视频", "字体", "images", "audio", "video",
    "fonts", "bgm", "se", "pic", "cg",
];

const fn make_crc32_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut c = i as u32;
        let mut j = 0;
        while j < 8 {
            if (c & 1) != 0 {
                c = 0xEDB8_8320 ^ (c >> 1);
            } else {
                c >>= 1;
            }
            j += 1;
        }
        table[i] = c;
        i += 1;
    }
    table
}

const CRC32_TABLE: [u32; 256] = make_crc32_table();

/// IEEE 802.3 CRC-32（表驱动，无外部依赖）。
pub(super) fn crc32(bytes: &[u8]) -> u32 {
    let mut c = !0u32;
    for &b in bytes {
        c = CRC32_TABLE[((c ^ u32::from(b)) & 0xFF) as usize] ^ (c >> 8);
    }
    !c
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ContainerMeta {
    pub version: u32,
    pub flags: u32,
    pub has_manifest: bool,
    pub integrity: &'static str,
}

/// 便携素材清单条目：记录相对路径、文件名与 O(1) 三窗内容指纹。
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct AssetEntry {
    pub id: String,
    #[serde(default)]
    pub rel: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub orig: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(rename = "fastHash", default, skip_serializing_if = "Option::is_none")]
    pub fast_hash: Option<String>,
}

/// 打开/检视工程时返回的便携性与自愈诊断报告。
#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct PortabilityReport {
    pub version: u32,
    pub assets_total: usize,
    pub online: usize,
    pub auto_relinked: usize,
    pub relinked_by_name: usize,
    pub relinked_by_fingerprint: usize,
    pub missing: usize,
    pub integrity: &'static str,
}

impl PortabilityReport {
    pub(super) fn with_container(mut self, meta: &ContainerMeta) -> Self {
        self.version = meta.version;
        self.integrity = meta.integrity;
        self
    }

    pub(super) fn to_value(&self) -> Value {
        json!({
            "version": self.version,
            "assetsTotal": self.assets_total,
            "online": self.online,
            "autoRelinked": self.auto_relinked,
            "relinkedByName": self.relinked_by_name,
            "relinkedByFingerprint": self.relinked_by_fingerprint,
            "missing": self.missing,
            "integrity": self.integrity,
        })
    }
}

pub(super) struct ResolveResult {
    pub report: PortabilityReport,
    pub resolved_roots: Vec<PathBuf>,
    pub resolved_files: Vec<PathBuf>,
}

pub(super) fn is_emproject_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC_V3) || bytes.starts_with(MAGIC_V2)
}

/// 编码 EMPROJ3 容器。
pub(super) fn encode_v3(
    payload: &Value,
    header: &Value,
    has_manifest: bool,
) -> Result<Vec<u8>, String> {
    let h = serde_json::to_vec(header).map_err(|e| e.to_string())?;
    if h.len() > MAX_HEADER_BYTES {
        return Err("工程文件头部过大，无法写入".into());
    }
    let raw = serde_json::to_vec(payload).map_err(|e| e.to_string())?;
    if raw.len() > MAX_UNCOMPRESSED_BYTES {
        return Err("工程文件正文超出 128 MiB 上限".into());
    }
    let mut enc = GzEncoder::new(Vec::new(), Compression::new(6));
    enc.write_all(&raw).map_err(|e| e.to_string())?;
    let gz = enc.finish().map_err(|e| e.to_string())?;
    let flags = FLAG_GZIP | if has_manifest { FLAG_MANIFEST } else { 0 };
    let h_crc = crc32(&h);
    let p_crc = crc32(&gz);
    let raw_len = raw.len() as u64;

    let mut out = Vec::with_capacity(HEADER_PREFIX_V3 + h.len() + gz.len());
    out.extend_from_slice(MAGIC_V3);
    out.extend_from_slice(&flags.to_le_bytes());
    out.extend_from_slice(&(h.len() as u32).to_le_bytes());
    out.extend_from_slice(&h_crc.to_le_bytes());
    out.extend_from_slice(&p_crc.to_le_bytes());
    out.extend_from_slice(&raw_len.to_le_bytes());
    out.extend_from_slice(&h);
    out.extend_from_slice(&gz);
    Ok(out)
}

/// 解码 EMPROJ3 / EMPROJ2 / v1 明文容器；v3 严格校验头部/正文 CRC32 与解压上限。
pub(super) fn decode_container(bytes: &[u8]) -> Result<(String, ContainerMeta), String> {
    if bytes.starts_with(MAGIC_V3) {
        if bytes.len() < HEADER_PREFIX_V3 {
            return Err("工程文件损坏：v3 头部不完整".into());
        }
        let flags = u32::from_le_bytes(bytes[8..12].try_into().unwrap());
        let h_len = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
        let h_crc = u32::from_le_bytes(bytes[16..20].try_into().unwrap());
        let p_crc = u32::from_le_bytes(bytes[20..24].try_into().unwrap());
        let raw_len = u64::from_le_bytes(bytes[24..32].try_into().unwrap());
        if h_len > MAX_HEADER_BYTES || bytes.len() < HEADER_PREFIX_V3 + h_len {
            return Err("工程文件损坏：v3 头部长度无效".into());
        }
        let header_slice = &bytes[HEADER_PREFIX_V3..HEADER_PREFIX_V3 + h_len];
        if crc32(header_slice) != h_crc {
            return Err("工程文件损坏：头部校验和（CRC32）不匹配".into());
        }
        if raw_len > MAX_UNCOMPRESSED_BYTES as u64 {
            return Err("工程文件异常：声明的解压大小超过 128 MiB 上限".into());
        }
        let payload_slice = &bytes[HEADER_PREFIX_V3 + h_len..];
        if crc32(payload_slice) != p_crc {
            return Err("工程文件损坏：正文校验和（CRC32）不匹配".into());
        }
        let raw = if (flags & FLAG_GZIP) != 0 {
            let dec = GzDecoder::new(payload_slice);
            let mut buf = Vec::with_capacity(raw_len.min(4 * 1024 * 1024) as usize);
            dec.take(MAX_UNCOMPRESSED_BYTES as u64 + 1)
                .read_to_end(&mut buf)
                .map_err(|e| format!("工程文件解压失败：{e}"))?;
            if buf.len() > MAX_UNCOMPRESSED_BYTES {
                return Err("工程文件异常：解压后超过 128 MiB 上限".into());
            }
            if buf.len() as u64 != raw_len {
                return Err("工程文件损坏：正文解压长度与记录不一致".into());
            }
            buf
        } else {
            if payload_slice.len() > MAX_UNCOMPRESSED_BYTES {
                return Err("工程文件过大".into());
            }
            payload_slice.to_vec()
        };
        let text = String::from_utf8(raw).map_err(|e| format!("工程文件编码无效：{e}"))?;
        let meta = ContainerMeta {
            version: 3,
            flags,
            has_manifest: (flags & FLAG_MANIFEST) != 0,
            integrity: "crc32-ok",
        };
        return Ok((text, meta));
    }

    if bytes.starts_with(MAGIC_V2) {
        if bytes.len() < HEADER_PREFIX_V2 {
            return Err("工程文件损坏：头部不完整".into());
        }
        let n = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
        if n > MAX_HEADER_BYTES || bytes.len() < HEADER_PREFIX_V2 + n {
            return Err("工程文件损坏：头部长度无效".into());
        }
        let dec = GzDecoder::new(&bytes[HEADER_PREFIX_V2 + n..]);
        let mut raw = Vec::new();
        dec.take(MAX_UNCOMPRESSED_BYTES as u64 + 1)
            .read_to_end(&mut raw)
            .map_err(|e| format!("工程文件解压失败：{e}"))?;
        if raw.len() > MAX_UNCOMPRESSED_BYTES {
            return Err("工程文件解压后过大".into());
        }
        let text = String::from_utf8(raw).map_err(|e| format!("工程文件编码无效：{e}"))?;
        let meta = ContainerMeta {
            version: 2,
            flags: FLAG_GZIP,
            has_manifest: false,
            integrity: "legacy-no-checksum",
        };
        return Ok((text, meta));
    }

    if bytes.len() > MAX_UNCOMPRESSED_BYTES {
        return Err("工程文件过大".into());
    }
    let text = String::from_utf8(bytes.to_vec()).map_err(|e| format!("工程文件编码无效：{e}"))?;
    let meta = ContainerMeta {
        version: 1,
        flags: 0,
        has_manifest: false,
        integrity: "legacy-plain",
    };
    Ok((text, meta))
}

/// 从字节切片读取未压缩头部（v3 校验 CRC32，v2 直接解析 JSON）。
#[allow(dead_code)]
pub(super) fn read_header_bytes(bytes: &[u8]) -> Option<Value> {
    if bytes.starts_with(MAGIC_V3) {
        if bytes.len() < HEADER_PREFIX_V3 {
            return None;
        }
        let h_len = u32::from_le_bytes(bytes[12..16].try_into().ok()?) as usize;
        let h_crc = u32::from_le_bytes(bytes[16..20].try_into().ok()?);
        if h_len > MAX_HEADER_BYTES || bytes.len() < HEADER_PREFIX_V3 + h_len {
            return None;
        }
        let h = &bytes[HEADER_PREFIX_V3..HEADER_PREFIX_V3 + h_len];
        if crc32(h) != h_crc {
            return None;
        }
        return serde_json::from_slice(h).ok();
    }
    if bytes.starts_with(MAGIC_V2) {
        if bytes.len() < HEADER_PREFIX_V2 {
            return None;
        }
        let n = u32::from_le_bytes(bytes[8..12].try_into().ok()?) as usize;
        if n > MAX_HEADER_BYTES || bytes.len() < HEADER_PREFIX_V2 + n {
            return None;
        }
        return serde_json::from_slice(&bytes[HEADER_PREFIX_V2..HEADER_PREFIX_V2 + n]).ok();
    }
    None
}

/// 有界头部读取：列出工程时仅读取 `32 + H`（v3）或 `12 + H`（v2）字节，避免读入整份大文件。
pub(super) fn read_header_file(path: &Path) -> Option<Value> {
    let mut file = File::open(path).ok()?;
    let mut prefix = Vec::with_capacity(HEADER_PREFIX_V3);
    (&mut file)
        .take(HEADER_PREFIX_V3 as u64)
        .read_to_end(&mut prefix)
        .ok()?;
    let file_len = file.metadata().ok()?.len();
    if prefix.starts_with(MAGIC_V3) {
        if prefix.len() < HEADER_PREFIX_V3 {
            return None;
        }
        let h_len = u32::from_le_bytes(prefix[12..16].try_into().ok()?) as usize;
        let h_crc = u32::from_le_bytes(prefix[16..20].try_into().ok()?);
        if h_len > MAX_HEADER_BYTES || (HEADER_PREFIX_V3 as u64).saturating_add(h_len as u64) > file_len {
            return None;
        }
        let mut h = vec![0u8; h_len];
        file.read_exact(&mut h).ok()?;
        if crc32(&h) != h_crc {
            return None;
        }
        return serde_json::from_slice(&h).ok();
    }
    if prefix.starts_with(MAGIC_V2) {
        if prefix.len() < HEADER_PREFIX_V2 {
            return None;
        }
        let n = u32::from_le_bytes(prefix[8..12].try_into().ok()?) as usize;
        if n > MAX_HEADER_BYTES || (HEADER_PREFIX_V2 as u64).saturating_add(n as u64) > file_len {
            return None;
        }
        file.seek(SeekFrom::Start(HEADER_PREFIX_V2 as u64)).ok()?;
        let mut h = vec![0u8; n];
        file.read_exact(&mut h).ok()?;
        return serde_json::from_slice(&h).ok();
    }
    None
}

/// 为列表页兜底读取小型旧版 v1 明文 JSON（限制在 2 MiB 内）。
pub(super) fn read_v1_list_text(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_V1_LIST_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    if is_emproject_magic(&bytes) {
        return None;
    }
    std::str::from_utf8(&bytes)
        .ok()
        .map(|t| t.trim_start_matches('\u{feff}').to_string())
}

fn clean_posix(p: &Path) -> String {
    let raw = p.to_string_lossy();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).replace('\\', "/")
}

fn is_local_path_str(s: &str) -> bool {
    !s.starts_with("//") && !s.starts_with(r"\\") && !s.contains(['\r', '\n', '\0'])
}

fn is_link_meta(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        m.is_symlink()
    }
}

fn file_kind(path: &str) -> Option<&'static str> {
    match path.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "png" | "webp" | "jpg" | "jpeg" | "bmp" | "gif" | "avif" | "apng" => Some("image"),
        "wav" | "mp3" | "ogg" | "m4a" | "m4b" | "aac" | "flac" | "opus" | "wma" | "aiff"
        | "aif" => Some("audio"),
        "ttf" | "otf" | "ttc" | "woff" | "woff2" => Some("font"),
        "mp4" | "webm" | "mov" | "mkv" | "avi" | "m4v" | "ogv" => Some("video"),
        _ => None,
    }
}

fn usable_path(path: &str) -> bool {
    file_kind(path).is_some()
        && !path.contains(['\'', '"', '\n', '\r', '\t', '{', '}', ';', '*', '?'])
}

fn basename_of(raw: &str) -> String {
    raw.rsplit(['/', '\\']).next().unwrap_or(raw).to_string()
}

fn is_manifest_candidate(raw: &str) -> Option<&'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("na")
        || trimmed.starts_with('$')
        || BUILTIN_MEDIA.iter().any(|b| b.eq_ignore_ascii_case(trimmed))
        || is_known_builtin_asset_path(trimmed)
        || trimmed.starts_with("@builtin/")
        || trimmed.starts_with("@texture/")
        || trimmed.starts_with("data:")
        || trimmed.starts_with("tone:")
        || has_wildcard(trimmed)
        || !is_local_path_str(trimmed)
    {
        return None;
    }
    file_kind(trimmed)
}

fn fnv1a_update(mut h: u64, bytes: &[u8]) -> u64 {
    for &b in bytes {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01B3);
    }
    h
}

/// O(1) 三窗部分内容指纹：文件大小 + 首/中/尾各 64 KiB 的 FNV-1a-64 摘要。
/// 对数 GB 视频也只需读取 <= 192 KiB（通常 < 1 ms）。
pub(super) fn fast_fingerprint(path: &Path) -> Option<(u64, String)> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || is_link_meta(&meta) {
        return None;
    }
    let size = meta.len();
    let mut file = File::open(path).ok()?;
    let mut h = 0xCBF2_9CE4_8422_2325u64;
    h = fnv1a_update(h, &size.to_le_bytes());

    let mut buf = vec![0u8; FINGERPRINT_WINDOW as usize];
    if size <= FINGERPRINT_WINDOW * 3 {
        h = fnv1a_update(h, &[0u8]);
        loop {
            let n = file.read(&mut buf).ok()?;
            if n == 0 {
                break;
            }
            h = fnv1a_update(h, &buf[..n]);
        }
    } else {
        let offsets = [
            (1u8, 0u64),
            (2u8, (size / 2).saturating_sub(FINGERPRINT_WINDOW / 2)),
            (3u8, size.saturating_sub(FINGERPRINT_WINDOW)),
        ];
        for (tag, off) in offsets {
            file.seek(SeekFrom::Start(off)).ok()?;
            let mut left = FINGERPRINT_WINDOW as usize;
            h = fnv1a_update(h, &[tag]);
            while left > 0 {
                let to_read = left.min(buf.len());
                let n = file.read(&mut buf[..to_read]).ok()?;
                if n == 0 {
                    break;
                }
                h = fnv1a_update(h, &buf[..n]);
                left -= n;
            }
        }
    }
    Some((size, format!("{h:016x}")))
}

/// 计算可移植 POSIX 相对路径（允许最多向上 2 层 `..`；拒绝跨盘符与绝对结果）。
fn compute_portable_rel(target: &Path, base: &Path) -> Option<String> {
    let target_c = canonical(target).unwrap_or_else(|| target.to_path_buf());
    let base_c = canonical(base).unwrap_or_else(|| base.to_path_buf());
    let t_comps: Vec<Component<'_>> = target_c.components().collect();
    let b_comps: Vec<Component<'_>> = base_c.components().collect();
    let mut common = 0usize;
    while common < t_comps.len() && common < b_comps.len() {
        let eq = if cfg!(windows) {
            t_comps[common]
                .as_os_str()
                .to_string_lossy()
                .eq_ignore_ascii_case(&b_comps[common].as_os_str().to_string_lossy())
        } else {
            t_comps[common] == b_comps[common]
        };
        if !eq {
            break;
        }
        common += 1;
    }
    if common == 0 {
        return None;
    }
    let up = b_comps.len().saturating_sub(common);
    if up > MAX_PARENT_ASCENT {
        return None;
    }
    let mut parts = Vec::with_capacity(up + t_comps.len() - common);
    for _ in 0..up {
        parts.push("..".to_string());
    }
    for c in &t_comps[common..] {
        match c {
            Component::Normal(s) => parts.push(s.to_string_lossy().to_string()),
            _ => return None,
        }
    }
    if parts.is_empty() {
        return None;
    }
    let rel = parts.join("/");
    if rel.contains([':', '\r', '\n', '\0']) {
        return None;
    }
    Some(rel)
}

/// 计算多枚本地文件的最长公共祖先目录（绝不返回盘符根目录）。
fn common_ancestor_dir(files: &[PathBuf]) -> Option<PathBuf> {
    let dirs: Vec<Vec<Component<'_>>> = files
        .iter()
        .filter_map(|f| f.parent().map(|p| p.components().collect()))
        .collect();
    if dirs.is_empty() {
        return None;
    }
    let first = &dirs[0];
    let mut common = first.len();
    for d in &dirs[1..] {
        let mut i = 0usize;
        while i < common && i < d.len() {
            let eq = if cfg!(windows) {
                first[i]
                    .as_os_str()
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&d[i].as_os_str().to_string_lossy())
            } else {
                first[i] == d[i]
            };
            if !eq {
                break;
            }
            i += 1;
        }
        common = i;
    }
    if common == 0 {
        return None;
    }
    let mut out = PathBuf::new();
    for c in &first[..common] {
        out.push(c.as_os_str());
    }
    out.parent()?;
    Some(out)
}

fn tail_rel_hint(raw: &str) -> String {
    let clean = clean_user_path(raw).replace('\\', "/");
    let parts: Vec<&str> = clean
        .split('/')
        .filter(|s| !s.is_empty() && !s.ends_with(':') && *s != ".")
        .collect();
    if parts.len() >= 2 {
        format!("{}/{}", parts[parts.len() - 2], parts[parts.len() - 1])
    } else if let Some(last) = parts.last() {
        (*last).to_string()
    } else {
        String::new()
    }
}

fn safe_rel_join(base: &Path, rel: &str) -> Option<PathBuf> {
    let normalized = rel.trim().replace('\\', "/");
    if normalized.is_empty()
        || normalized.starts_with('/')
        || normalized.contains([':', '\r', '\n', '\0'])
    {
        return None;
    }
    let mut up = 0usize;
    let mut cur = base.to_path_buf();
    for seg in normalized.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                up += 1;
                if up > MAX_PARENT_ASCENT {
                    return None;
                }
                cur = cur.parent()?.to_path_buf();
            }
            other => cur.push(other),
        }
    }
    let allowed_root = {
        let mut r = canonical(base).unwrap_or_else(|| base.to_path_buf());
        for _ in 0..up {
            r = r.parent()?.to_path_buf();
        }
        r
    };
    let meta = fs::symlink_metadata(&cur).ok()?;
    if !meta.is_file() || is_link_meta(&meta) {
        return None;
    }
    let canon = canonical(&cur)?;
    if !canon.starts_with(&allowed_root) || !canon.is_file() {
        return None;
    }
    Some(canon)
}

fn resolve_direct_existing(raw: &str, base_dir: Option<&Path>) -> Option<PathBuf> {
    let cleaned = clean_user_path(raw);
    if cleaned.is_empty() || !is_local_path_str(&cleaned) {
        return None;
    }
    if let Some(tail) = cleaned.strip_prefix("@/") {
        return base_dir.and_then(|b| safe_rel_join(b, tail));
    }
    let p = Path::new(&cleaned);
    if p.is_absolute() {
        let meta = fs::symlink_metadata(p).ok()?;
        if !meta.is_file() || is_link_meta(&meta) {
            return None;
        }
        return canonical(p).filter(|c| c.is_file());
    }
    None
}

fn collect_unique_refs<'a>(docs: impl IntoIterator<Item = &'a ProjectDoc>) -> BTreeMap<String, &'static str> {
    let mut refs = BTreeMap::new();
    for doc in docs {
        for link in media_links::collect(doc) {
            if let Some(kind) = is_manifest_candidate(&link.value) {
                refs.entry(link.value).or_insert(kind);
            }
        }
    }
    refs
}

/// 从工程所有剧集构建便携素材清单（可传入 `prev_manifest` 保留离线素材的相对路径与指纹）。
pub(super) fn build_asset_manifest<'a>(
    docs: impl IntoIterator<Item = &'a ProjectDoc>,
    base_dir: Option<&Path>,
    prev_manifest: Option<&[AssetEntry]>,
) -> Vec<AssetEntry> {
    let refs = collect_unique_refs(docs);
    if refs.is_empty() {
        return vec![];
    }

    let mut prev_by_key: BTreeMap<String, &AssetEntry> = BTreeMap::new();
    if let Some(prev) = prev_manifest {
        for e in prev {
            if !e.orig.is_empty() {
                prev_by_key.insert(e.orig.clone(), e);
            }
            if !e.id.is_empty() {
                prev_by_key.insert(e.id.clone(), e);
            }
            if !e.rel.is_empty() {
                prev_by_key.insert(e.rel.clone(), e);
            }
        }
    }

    let mut resolved_map: BTreeMap<String, PathBuf> = BTreeMap::new();
    let mut existing_files: Vec<PathBuf> = Vec::new();
    for raw in refs.keys() {
        let hit = resolve_direct_existing(raw, base_dir).or_else(|| {
            let b = base_dir?;
            if Path::new(raw).is_absolute() {
                prev_by_key
                    .get(raw.as_str())
                    .and_then(|e| safe_rel_join(b, &e.rel))
            } else {
                safe_rel_join(b, raw)
            }
        });
        if let Some(p) = hit {
            existing_files.push(p.clone());
            resolved_map.insert(raw.clone(), p);
        }
    }

    let anchor_owned = if let Some(b) = base_dir {
        Some(canonical(b).unwrap_or_else(|| b.to_path_buf()))
    } else {
        common_ancestor_dir(&existing_files)
    };
    let anchor = anchor_owned.as_deref();

    let mut out = Vec::with_capacity(refs.len());
    for (raw, kind) in refs {
        let prev = prev_by_key.get(raw.as_str()).copied();
        let name = basename_of(&raw);
        let mut rel = String::new();
        let mut size = prev.and_then(|e| e.size);
        let mut fast_hash = prev.and_then(|e| e.fast_hash.clone());

        if let Some(file) = resolved_map.get(&raw) {
            if let Some(a) = anchor {
                if let Some(r) = compute_portable_rel(file, a) {
                    rel = r;
                }
            }
            if rel.is_empty() {
                if let Some(r) = prev.map(|e| e.rel.as_str()).filter(|s| !s.is_empty()) {
                    rel = r.to_string();
                } else {
                    rel = tail_rel_hint(&clean_posix(file));
                }
            }
            if let Some((sz, fh)) = fast_fingerprint(file) {
                size = Some(sz);
                fast_hash = Some(fh);
            }
        } else if let Some(r) = prev.map(|e| e.rel.as_str()).filter(|s| !s.is_empty()) {
            rel = r.to_string();
        } else if !Path::new(&raw).is_absolute() && !raw.starts_with("@/") {
            rel = raw.replace('\\', "/");
        } else {
            rel = tail_rel_hint(&raw);
        }

        let id = if !rel.is_empty() {
            rel.clone()
        } else {
            clean_user_path(&raw).replace('\\', "/")
        };
        out.push(AssetEntry {
            id,
            rel,
            name,
            orig: raw,
            kind: kind.to_string(),
            size,
            fast_hash,
        });
    }
    out
}

pub(super) fn parse_manifest(value: &Value) -> Vec<AssetEntry> {
    value
        .get("assetManifest")
        .and_then(|v| serde_json::from_value::<Vec<AssetEntry>>(v.clone()).ok())
        .unwrap_or_default()
}

/// 有界本地素材索引：仅在存在未直接命中的素材时才按需构建。
struct LocalIndex {
    by_name: BTreeMap<String, Vec<PathBuf>>,
    by_size: BTreeMap<u64, Vec<PathBuf>>,
}

impl LocalIndex {
    fn scan(base_dir: &Path) -> Self {
        let mut idx = Self {
            by_name: BTreeMap::new(),
            by_size: BTreeMap::new(),
        };
        let mut seeds: Vec<(PathBuf, usize)> = vec![(base_dir.to_path_buf(), 0)];
        // 允许同级常见命名素材目录（如 project/demo.emprojects 与 assets/ 同级），避免误扫整盘。
        if let Some(parent) = base_dir.parent().filter(|p| p.parent().is_some()) {
            if let Ok(rd) = fs::read_dir(parent) {
                for entry in rd.flatten() {
                    let fname = entry.file_name().to_string_lossy().to_lowercase();
                    if COMMON_ASSET_DIRS.iter().any(|d| d.to_lowercase() == fname) {
                        if let Ok(meta) = entry.metadata() {
                            if meta.is_dir() && !is_link_meta(&meta) {
                                seeds.push((entry.path(), 1));
                            }
                        }
                    }
                }
            }
        }

        let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
        let mut visited_dirs: BTreeSet<PathBuf> = BTreeSet::new();
        for (p, depth) in seeds {
            if let Some(c) = canonical(&p) {
                if visited_dirs.insert(c.clone()) {
                    queue.push_back((c, depth));
                }
            }
        }

        let mut visited = 0usize;
        'bfs: while let Some((dir, depth)) = queue.pop_front() {
            let Ok(rd) = fs::read_dir(&dir) else {
                continue;
            };
            let mut subdirs: Vec<(bool, PathBuf)> = Vec::new();
            for entry in rd.flatten() {
                if visited >= MAX_AUTO_VISITS {
                    break 'bfs;
                }
                visited += 1;
                let fname_os = entry.file_name();
                let fname = fname_os.to_string_lossy();
                if fname.starts_with('.') {
                    continue;
                }
                let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                    continue;
                };
                if is_link_meta(&meta) {
                    continue;
                }
                if meta.is_dir() {
                    let lower = fname.to_lowercase();
                    if matches!(lower.as_str(), "node_modules" | "target" | "__pycache__") {
                        continue;
                    }
                    if depth < MAX_AUTO_DEPTH {
                        let priority = COMMON_ASSET_DIRS.iter().any(|d| d.to_lowercase() == lower);
                        subdirs.push((priority, entry.path()));
                    }
                    continue;
                }
                if !meta.is_file() {
                    continue;
                }
                let path_str = fname.to_string();
                if file_kind(&path_str).is_none() {
                    continue;
                }
                let Some(canon) = canonical(&entry.path()).filter(|p| p.is_file()) else {
                    continue;
                };
                idx.by_name
                    .entry(fname.to_lowercase())
                    .or_default()
                    .push(canon.clone());
                idx.by_size.entry(meta.len()).or_default().push(canon);
            }
            // 常见素材文件夹优先压入队首，加速命中。
            subdirs.sort_by_key(|(prio, _)| !*prio);
            for (_, sub) in subdirs {
                if let Some(c) = canonical(&sub) {
                    if visited_dirs.insert(c.clone()) {
                        queue.push_back((c, depth + 1));
                    }
                }
            }
        }
        idx
    }

    fn find_by_fingerprint(&self, size: u64, fast_hash: &str) -> Option<PathBuf> {
        let cands = self.by_size.get(&size)?;
        let mut matched: Option<PathBuf> = None;
        for c in cands {
            if let Some((sz, fh)) = fast_fingerprint(c) {
                if sz == size && fh.eq_ignore_ascii_case(fast_hash) {
                    if matched.is_some() {
                        return None; // 多重命中时绝不盲猜
                    }
                    matched = Some(c.clone());
                }
            }
        }
        matched
    }
}

fn manifest_lookup(manifest: &[AssetEntry]) -> BTreeMap<String, &AssetEntry> {
    let mut map = BTreeMap::new();
    for e in manifest {
        if !e.orig.is_empty() {
            map.insert(e.orig.clone(), e);
        }
        if !e.rel.is_empty() {
            map.entry(e.rel.clone()).or_insert(e);
        }
        if !e.id.is_empty() {
            map.entry(e.id.clone()).or_insert(e);
        }
    }
    map
}

fn rewrite_doc_links(
    doc: &mut ProjectDoc,
    resolved: &BTreeMap<String, PathBuf>,
    base_dir: Option<&Path>,
) {
    let mut mapped = BTreeMap::new();
    let links = media_links::collect(doc);
    for entry in links.into_iter().rev() {
        let Some(target_path) = resolved.get(&entry.value) else {
            continue;
        };
        let target = clean_posix(target_path);
        if target == entry.value || !usable_path(&target) || !entry.accepts(&target) {
            continue;
        }
        if entry.field == "filepath" {
            mapped.insert(entry.name.clone(), (entry.value.clone(), target.clone()));
        }
        entry.replace(doc, target);
    }
    if !mapped.is_empty() {
        characters::relink_portraits(doc, &mapped, base_dir);
    }
}

/// 4 级自动素材自愈：
/// - Tier 0: 原路径在线
/// - Tier 1: `base_dir` + 便携相对路径 `rel`
/// - Tier 2: 有界本地目录 BFS 同名唯一匹配
/// - Tier 3: `(size, fastHash)` 内容指纹唯一匹配（自动找回重命名/换目录文件）
///
/// 当 `rewrite_docs == true` 时把解析出的本机路径写入内存 `bundle`（用于本机副本），
/// 绝不会直接修改用户磁盘上的原 `.emprojects`。
pub(super) fn auto_resolve_bundle(
    bundle: &mut ProjectBundle,
    manifest: &[AssetEntry],
    base_dir: Option<&Path>,
    rewrite_docs: bool,
) -> ResolveResult {
    let m_map = manifest_lookup(manifest);
    let mut unique_refs: BTreeSet<String> = BTreeSet::new();
    for doc in std::iter::once(&bundle.doc).chain(bundle.docs.values()) {
        for link in media_links::collect(doc) {
            if is_manifest_candidate(&link.value).is_some() {
                unique_refs.insert(link.value);
            }
        }
    }

    let mut resolved: BTreeMap<String, PathBuf> = BTreeMap::new();
    let mut resolved_roots: Vec<PathBuf> = Vec::new();
    let mut resolved_files: Vec<PathBuf> = Vec::new();
    let mut report = PortabilityReport {
        assets_total: unique_refs.len(),
        ..Default::default()
    };

    let mut unresolved: Vec<String> = Vec::new();
    for raw in &unique_refs {
        // Tier 0: 原路径直接存在
        if let Some(p) = resolve_direct_existing(raw, base_dir) {
            report.online += 1;
            resolved_files.push(p.clone());
            if let Some(parent) = p.parent().filter(|d| d.parent().is_some()) {
                resolved_roots.push(parent.to_path_buf());
            }
            resolved.insert(raw.clone(), p);
            continue;
        }
        // Tier 1: base_dir + 便携相对路径
        if let Some(base) = base_dir {
            let rel_cand = m_map
                .get(raw.as_str())
                .map(|e| e.rel.as_str())
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    (!Path::new(raw).is_absolute() && !raw.starts_with("@/")).then_some(raw.as_str())
                });
            if let Some(rel) = rel_cand {
                if let Some(p) = safe_rel_join(base, rel) {
                    report.online += 1;
                    report.auto_relinked += 1;
                    resolved_files.push(p.clone());
                    if let Some(parent) = p.parent().filter(|d| d.parent().is_some()) {
                        resolved_roots.push(parent.to_path_buf());
                    }
                    resolved.insert(raw.clone(), p);
                    continue;
                }
            }
        }
        unresolved.push(raw.clone());
    }

    if !unresolved.is_empty() {
        if let Some(base) = base_dir {
            let idx = LocalIndex::scan(base);
            for raw in unresolved {
                let entry = m_map.get(raw.as_str()).copied();
                let name_key = entry
                    .map(|e| e.name.as_str())
                    .filter(|s| !s.is_empty())
                    .map(str::to_lowercase)
                    .unwrap_or_else(|| basename_of(&raw).to_lowercase());

                // Tier 2: 同名唯一命中
                let mut hit: Option<(PathBuf, bool)> = None;
                if let Some(cands) = idx.by_name.get(&name_key) {
                    if cands.len() == 1 {
                        hit = Some((cands[0].clone(), false));
                    } else if let Some((sz, fh)) = entry
                        .and_then(|e| Some((e.size?, e.fast_hash.as_deref()?)))
                    {
                        // 同名多文件时用指纹消歧
                        let mut matched: Option<PathBuf> = None;
                        for c in cands {
                            if let Some((csz, cfh)) = fast_fingerprint(c) {
                                if csz == sz && cfh.eq_ignore_ascii_case(fh) {
                                    if matched.is_some() {
                                        matched = None;
                                        break;
                                    }
                                    matched = Some(c.clone());
                                }
                            }
                        }
                        if let Some(p) = matched {
                            hit = Some((p, true));
                        }
                    }
                }

                // Tier 3: (size, fastHash) 内容指纹唯一命中（应对重命名 + 挪目录）
                if hit.is_none() {
                    if let Some((sz, fh)) = entry
                        .and_then(|e| Some((e.size?, e.fast_hash.as_deref()?)))
                    {
                        if let Some(p) = idx.find_by_fingerprint(sz, fh) {
                            hit = Some((p, true));
                        }
                    }
                }

                if let Some((p, by_fp)) = hit {
                    report.online += 1;
                    report.auto_relinked += 1;
                    if by_fp {
                        report.relinked_by_fingerprint += 1;
                    } else {
                        report.relinked_by_name += 1;
                    }
                    resolved_files.push(p.clone());
                    if let Some(parent) = p.parent().filter(|d| d.parent().is_some()) {
                        resolved_roots.push(parent.to_path_buf());
                    }
                    resolved.insert(raw, p);
                } else {
                    report.missing += 1;
                }
            }
        } else {
            report.missing += unresolved.len();
        }
    }

    if rewrite_docs && !resolved.is_empty() {
        rewrite_doc_links(&mut bundle.doc, &resolved, base_dir);
        for d in bundle.docs.values_mut() {
            rewrite_doc_links(d, &resolved, base_dir);
        }
    }

    resolved_roots.sort();
    resolved_roots.dedup();
    ResolveResult {
        report,
        resolved_roots,
        resolved_files,
    }
}

/// 将自愈命中的素材文件与父目录登记到运行期可读白名单。
pub(super) fn register_resolved(app: &App, res: &ResolveResult) {
    for root in &res.resolved_roots {
        add_asset_root(app, root);
    }
    if let Ok(mut files) = app.source_files.lock() {
        for f in &res.resolved_files {
            files.insert(f.clone());
        }
    }
}
