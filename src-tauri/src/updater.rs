//! 检查更新 / 下载 / 自替换 / 重启（桌面宿主专有）。
//!
//! 更新源：公开仓库 GitHub Releases（`update-manifest.json` 资产）。
//! 版本号：产品对外版本，形如 0.0.1；默认每次发布只 +0.0.1。
//!
//! 自替换策略（Windows 运行中的 exe 无法覆盖自己）：
//!   - 绿色版：下载 zip → 解压到 .update-next → 写 PowerShell 更新器 →
//!     更新器等主进程退出后替换 exe/frontend 并重启。
//!   - 安装包：下载 NSIS exe → 写更新器静默安装（/S）→ 退出 → 安装器替换后重启。
//! 全程不强制，是否下载由前端浮窗的用户决定。

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

const REPO: &str = "118coder/moworkshop-tauri";
const API_LATEST: &str = "https://api.github.com/repos/118coder/moworkshop-tauri/releases/latest";
const MANIFEST_ASSET: &str = "update-manifest.json";
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const UA: &str = "moworkshop-updater/1.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAsset {
    /// portable | installer
    pub kind: String,
    /// 资产下载直链
    pub url: String,
    /// sha256 十六进制（可选，缺失则跳过校验）
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
    /// 展示用文件名
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub assets: Vec<UpdateAsset>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub has_update: bool,
    pub notes: String,
    /// 当前运行形态：portable | installer
    pub install_kind: String,
    /// 是否有与当前形态匹配的更新资产
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_size: Option<u64>,
    pub error: Option<String>,
}

/// 比较点分数字版本：0.0.1 < 0.0.2。非数字段按字符串比较。
fn version_gt(a: &str, b: &str) -> bool {
    let pa: Vec<&str> = a.trim().trim_start_matches('v').split('.').collect();
    let pb: Vec<&str> = b.trim().trim_start_matches('v').split('.').collect();
    let n = pa.len().max(pb.len());
    for i in 0..n {
        let x = pa.get(i).copied().unwrap_or("0");
        let y = pb.get(i).copied().unwrap_or("0");
        match (x.parse::<u64>(), y.parse::<u64>()) {
            (Ok(x), Ok(y)) => { if x != y { return x > y; } }
            _ => { if x != y { return x > y; } }
        }
    }
    false
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent(UA)
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

/// 探测当前运行形态：exe 同目录就有 frontend/index.html => 绿色版。
pub fn detect_install_kind() -> String {
    let portable = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("frontend").join("index.html").is_file()))
        .unwrap_or(false);
    if portable { "portable".into() } else { "installer".into() }
}

/// 读取 GitHub Releases latest 的 update-manifest.json。
fn fetch_manifest() -> Result<UpdateManifest, String> {
    let c = client()?;
    // 1) latest release -> assets 列表
    let rel: serde_json::Value = c.get(API_LATEST)
        .header("Accept", "application/vnd.github+json")
        .send()
        .map_err(|e| format!("查询最新版本失败: {e}"))?
        .error_for_status()
        .map_err(|e| format!("查询最新版本 HTTP 错误: {e}"))?
        .json()
        .map_err(|e| format!("解析版本响应失败: {e}"))?;
    let assets = rel.get("assets").and_then(|a| a.as_array())
        .ok_or("最新版本没有资产列表")?;
    let entry = assets.iter().find(|a| {
        a.get("name").and_then(|n| n.as_str()) == Some(MANIFEST_ASSET)
    }).ok_or("最新版本缺少 update-manifest.json（可能尚未发布发行包）")?;
    let url = entry.get("browser_download_url").and_then(|u| u.as_str())
        .ok_or("清单资产缺少下载地址")?;
    // 2) 下载清单
    let manifest: UpdateManifest = c.get(url).send()
        .map_err(|e| format!("下载更新清单失败: {e}"))?
        .error_for_status()
        .map_err(|e| format!("下载更新清单 HTTP 错误: {e}"))?
        .json()
        .map_err(|e| format!("解析更新清单失败: {e}"))?;
    Ok(manifest)
}

/// 检查更新（只读，不下载）。任何网络/解析失败都返回 has_update=false + error，
/// 让静默检查安静失败，不打扰用户。
pub fn check() -> UpdateInfo {
    let install_kind = detect_install_kind();
    let base = UpdateInfo {
        current: CURRENT_VERSION.into(),
        latest: String::new(),
        has_update: false,
        notes: String::new(),
        install_kind: install_kind.clone(),
        available: false,
        asset_name: None,
        asset_size: None,
        error: None,
    };
    match fetch_manifest() {
        Ok(m) => {
            let has = version_gt(&m.version, CURRENT_VERSION) && install_kind != "unknown";
            let asset = m.assets.iter().find(|a| a.kind == install_kind);
            UpdateInfo {
                latest: m.version.clone(),
                has_update: has,
                notes: m.notes,
                available: has && asset.is_some(),
                asset_name: asset.map(|a| if a.name.is_empty() { a.url.rsplit('/').next().unwrap_or("").into() } else { a.name.clone() }),
                asset_size: asset.map(|a| a.size),
                error: if has && asset.is_none() {
                    Some(format!("发现新版本 {}，但当前形态（{}）没有对应发行包", m.version, install_kind))
                } else { None },
                ..base
            }
        }
        Err(e) => UpdateInfo { error: Some(e), ..base },
    }
}

fn sha256_file(path: &Path) -> Result<String, String> {
    use sha2::Digest;
    let mut h = sha2::Sha256::new();
    let mut f = std::fs::File::open(path).map_err(|e| format!("打开文件失败: {e}"))?;
    std::io::copy(&mut f, &mut h).map_err(|e| format!("读取文件失败: {e}"))?;
    Ok(hex::encode(h.finalize()))
}

fn download(url: &str, dst: &Path, expect_sha: &str) -> Result<(), String> {
    let c = client()?;
    let resp = c.get(url).send()
        .map_err(|e| format!("下载失败: {e}"))?
        .error_for_status()
        .map_err(|e| format!("下载 HTTP 错误: {e}"))?;
    let mut file = std::fs::File::create(dst).map_err(|e| format!("创建下载文件失败: {e}"))?;
    let mut content = resp;
    std::io::copy(&mut content, &mut file).map_err(|e| format!("写入下载文件失败: {e}"))?;
    drop(file);
    if !expect_sha.trim().is_empty() {
        let got = sha256_file(dst)?;
        if !got.eq_ignore_ascii_case(expect_sha.trim()) {
            let _ = std::fs::remove_file(dst);
            return Err(format!("校验和不匹配：期望 {}，实际 {}", expect_sha, got));
        }
    }
    Ok(())
}

/// PowerShell 字符串字面量（单引号，内部单引号翻倍）。
fn ps(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// 为 PowerShell 5.1 写入带 UTF-8 BOM 的脚本文本，防止中文路径按 ANSI/GBK 乱码。
fn write_ps1_utf8_bom(path: &Path, body: &str) -> Result<(), String> {
    let mut bytes = Vec::with_capacity(3 + body.len());
    bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    bytes.extend_from_slice(body.as_bytes());
    std::fs::write(path, bytes).map_err(|e| format!("写更新器脚本失败: {e}"))
}

/// 从下载 URL 中安全提取安装包文件名（去掉 ?query / #fragment 与路径前缀）。
fn safe_installer_name(url: &str) -> String {
    let clean = url.split(['?', '#']).next().unwrap_or("");
    let base = clean.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if base.is_empty()
        || base == "."
        || base == ".."
        || base.contains(':')
        || base.chars().any(|c| c.is_control() || matches!(c, '<' | '>' | '"' | '|' | '?' | '*'))
    {
        "update-installer.exe".into()
    } else {
        base.into()
    }
}

/// 生成绿色版更新器脚本：等主进程退出 → 备份 → 用 .update-next 覆盖 → 清理 → 重启。
fn write_portable_updater(exe: &Path, dir: &Path, next: &Path, pid: u32) -> Result<PathBuf, String> {
    let script = dir.join(".mw-update.ps1");
    let exe_s = ps(&exe.to_string_lossy());
    let dir_s = ps(&dir.to_string_lossy());
    let next_s = ps(&next.to_string_lossy());
    let backup_s = ps(&dir.join(".update-backup").to_string_lossy());
    let body = format!(r#"
$ErrorActionPreference = 'Stop'
$exe = {exe}
$dir = {dir}
$next = {next}
$backup = {backup}
$pidToWait = {pid}
# 等待主进程退出（最多 30 秒）
try {{ $p = Get-Process -Id $pidToWait -ErrorAction SilentlyContinue; if ($p) {{ $p.WaitForExit(30000) | Out-Null }} }} catch {{}}
Start-Sleep -Milliseconds 500
try {{
  # 备份当前 exe 与 frontend（仅保留一份，先清旧备份）
  if (Test-Path $backup) {{ Remove-Item -Recurse -Force $backup }}
  New-Item -ItemType Directory -Force -Path $backup | Out-Null
  if (Test-Path $exe) {{ Copy-Item -Force $exe (Join-Path $backup (Split-Path $exe -Leaf)) }}
  if (Test-Path (Join-Path $dir 'frontend')) {{ Copy-Item -Recurse -Force (Join-Path $dir 'frontend') (Join-Path $backup 'frontend') }}
  # 用新版本覆盖：先 exe（兼容中文与英文可执行文件名），再配套工具与 frontend
  $exeLeaf = Split-Path $exe -Leaf
  $candidates = @((Join-Path $next $exeLeaf), (Join-Path $next 'MoWorkshop-portable.exe'), (Join-Path $next 'moworkshop-app.exe'), (Join-Path $next '摸工坊.exe'))
  $newExe = $candidates | Where-Object {{ Test-Path $_ }} | Select-Object -First 1
  if ($newExe) {{ Copy-Item -Force $newExe $exe }}
  foreach ($tool in @('ffmpeg.exe', 'ffprobe.exe', 'FFMPEG-LICENSE.txt')) {{
    $srcTool = Join-Path $next $tool
    if (Test-Path $srcTool) {{ Copy-Item -Force $srcTool (Join-Path $dir $tool) }}
  }}
  if (Test-Path (Join-Path $next 'frontend')) {{
    Remove-Item -Recurse -Force (Join-Path $dir 'frontend') -ErrorAction SilentlyContinue
    Copy-Item -Recurse -Force (Join-Path $next 'frontend') (Join-Path $dir 'frontend')
  }}
  Remove-Item -Recurse -Force $next -ErrorAction SilentlyContinue
  Start-Process -FilePath $exe
}} catch {{
  # 失败则回滚
  if (Test-Path $backup) {{
    $oldExe = Join-Path $backup (Split-Path $exe -Leaf)
    if (Test-Path $oldExe) {{ Copy-Item -Force $oldExe $exe }}
    if (Test-Path (Join-Path $backup 'frontend')) {{
      Remove-Item -Recurse -Force (Join-Path $dir 'frontend') -ErrorAction SilentlyContinue
      Copy-Item -Recurse -Force (Join-Path $backup 'frontend') (Join-Path $dir 'frontend')
    }}
  }}
}}
"#, exe=exe_s, dir=dir_s, next=next_s, backup=backup_s, pid=pid);
    write_ps1_utf8_bom(&script, &body)?;
    Ok(script)
}

/// 生成安装包更新器脚本：等主进程退出 → 静默安装 → 重启。
fn write_installer_updater(exe: &Path, dir: &Path, installer: &Path, pid: u32) -> Result<PathBuf, String> {
    let script = dir.join(".mw-update.ps1");
    let installer_s = ps(&installer.to_string_lossy());
    let exe_s = ps(&exe.to_string_lossy());
    let body = format!(r#"
$ErrorActionPreference = 'Stop'
$installer = {installer}
$exe = {exe}
$pidToWait = {pid}
try {{ $p = Get-Process -Id $pidToWait -ErrorAction SilentlyContinue; if ($p) {{ $p.WaitForExit(30000) | Out-Null }} }} catch {{}}
Start-Sleep -Milliseconds 500
$ext = [System.IO.Path]::GetExtension($installer).ToLower()
if ($ext -eq '.msi') {{
  Start-Process msiexec.exe -ArgumentList @('/i', $installer, '/qn', '/norestart') -Wait
}} else {{
  Start-Process -FilePath $installer -ArgumentList '/S' -Wait
}}
# 安装器可能已重启应用；未重启时这里兜底（同时兼容中文与英文进程名）
Start-Sleep -Milliseconds 800
try {{
  $procName = [System.IO.Path]::GetFileNameWithoutExtension($exe)
  $running = Get-Process -ErrorAction SilentlyContinue | Where-Object {{ $_.ProcessName -eq $procName -or $_.ProcessName -eq 'MoWorkshop' -or $_.ProcessName -eq '摸工坊' }}
  if (-not $running) {{ Start-Process -FilePath $exe }}
}} catch {{}}
"#, installer=installer_s, exe=exe_s, pid=pid);
    write_ps1_utf8_bom(&script, &body)?;
    Ok(script)
}

fn spawn_updater(script: &Path) -> Result<(), String> {
    Command::new("powershell.exe")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(script)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("启动更新器失败: {e}"))
}

/// 下载并安装更新。成功后调用方应退出应用，更新器脚本会在进程退出后完成替换与重启。
/// 返回给前端的是"已准备就绪"的描述；真正替换发生在退出之后。
pub fn install() -> Result<String, String> {
    let manifest = fetch_manifest()?;
    if !version_gt(&manifest.version, CURRENT_VERSION) {
        return Err("已是最新版本".into());
    }
    let kind = detect_install_kind();
    let asset = manifest.assets.iter().find(|a| a.kind == kind)
        .ok_or_else(|| format!("当前形态（{}）没有对应发行包", kind))?;

    let exe = std::env::current_exe().map_err(|e| format!("定位当前程序失败: {e}"))?;
    let dir = exe.parent().ok_or("无法定位程序目录")?.to_path_buf();
    let tmp = dir.join(".update-download");
    let _ = std::fs::create_dir_all(&tmp);
    let pid = std::process::id();

    let script = if kind == "portable" {
        // 1) 下载 zip
        let zpath = tmp.join("update.zip");
        download(&asset.url, &zpath, &asset.sha256)?;
        // 2) 解压到 .update-next
        let next = dir.join(".update-next");
        if next.exists() { std::fs::remove_dir_all(&next).map_err(|e| format!("清理旧更新目录失败: {e}"))?; }
        std::fs::create_dir_all(&next).map_err(|e| format!("创建更新目录失败: {e}"))?;
        let file = std::fs::File::open(&zpath).map_err(|e| format!("打开更新包失败: {e}"))?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("解压更新包失败: {e}"))?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| format!("读取更新包条目失败: {e}"))?;
            // 用 zip crate 的 enclosed_name() 严防反斜杠、盘符前缀及 .. 目录穿越
            let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
                continue;
            };
            let out = next.join(&rel);
            if entry.is_dir() { std::fs::create_dir_all(&out).ok(); continue; }
            if let Some(p) = out.parent() { std::fs::create_dir_all(p).ok(); }
            let mut w = std::fs::File::create(&out).map_err(|e| format!("写更新文件失败: {e}"))?;
            std::io::copy(&mut entry, &mut w).map_err(|e| format!("解压文件失败: {e}"))?;
        }
        let _ = std::fs::remove_file(&zpath);
        write_portable_updater(&exe, &dir, &next, pid)?
    } else {
        // 安装包：下载 installer
        let fname = safe_installer_name(&asset.url);
        let ipath = tmp.join(fname);
        download(&asset.url, &ipath, &asset.sha256)?;
        write_installer_updater(&exe, &dir, &ipath, pid)?
    };

    spawn_updater(&script)?;
    Ok(format!("已下载 {}，程序即将退出以完成替换与重启", manifest.version))
}

/// 清理更新器遗留的临时目录（下次启动时调用，避免占盘）。
pub fn cleanup() {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for name in [".update-download", ".update-next", ".mw-update.ps1"] {
                let p = dir.join(name);
                if p.is_dir() { let _ = std::fs::remove_dir_all(&p); }
                else if p.is_file() { let _ = std::fs::remove_file(&p); }
            }
        }
    }
}

/// 供前端读取当前产品版本。
pub fn current_version() -> String { CURRENT_VERSION.into() }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_installer_name_strips_query_and_paths() {
        assert_eq!(
            safe_installer_name("https://example.com/dl/MoWorkshop_0.0.2_setup.exe?token=abc#v2"),
            "MoWorkshop_0.0.2_setup.exe"
        );
        assert_eq!(safe_installer_name("https://example.com/dl/.."), "update-installer.exe");
        assert_eq!(safe_installer_name("C:\\evil\\a:b.exe"), "update-installer.exe");
    }

    #[test]
    fn ps1_writer_adds_utf8_bom_for_chinese_paths() {
        let dir = std::env::temp_dir().join(format!("mw-upd-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let p = dir.join("test.ps1");
        write_ps1_utf8_bom(&p, "$x = '摸工坊'").unwrap();
        let bytes = std::fs::read(&p).unwrap();
        assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
        assert_eq!(std::str::from_utf8(&bytes[3..]).unwrap(), "$x = '摸工坊'");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn version_gt_handles_numeric_demo_versions() {
        assert!(version_gt("0.2.0", "0.0.1"));
        assert!(version_gt("0.2.1", "0.2.0"));
        assert!(version_gt("v0.10.0", "0.2.9"));
        assert!(version_gt("1.0.0", "0.99.99"));
        assert!(!version_gt("0.2.0", "0.2.0"));
        assert!(!version_gt("0.2.0", "0.2.1"));
        assert!(!version_gt("0.0.1", "0.2.0"));
    }

    #[test]
    fn portable_updater_script_contains_backup_rollback_and_tools() {
        let dir = std::env::temp_dir().join(format!("mw-upd-portable-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let exe = dir.join("摸工坊.exe");
        let next = dir.join(".update-next");
        let script = write_portable_updater(&exe, &dir, &next, 4242).unwrap();
        let bytes = std::fs::read(&script).unwrap();
        assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
        let body = std::str::from_utf8(&bytes[3..]).unwrap();
        assert!(body.contains(".update-backup"));
        assert!(body.contains("catch {"));
        assert!(body.contains("ffmpeg.exe"));
        assert!(body.contains("摸工坊.exe"));
        assert!(body.contains("WaitForExit(30000)"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn installer_updater_script_handles_nsis_and_msi() {
        let dir = std::env::temp_dir().join(format!("mw-upd-inst-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let exe = dir.join("摸工坊.exe");
        let installer = dir.join("MoWorkshop_0.2.1_x64-setup.exe");
        let script = write_installer_updater(&exe, &dir, &installer, 99).unwrap();
        let bytes = std::fs::read(&script).unwrap();
        let body = std::str::from_utf8(&bytes[3..]).unwrap();
        assert!(body.contains("'/S'"));
        assert!(body.contains("msiexec.exe"));
        assert!(body.contains("'/qn'"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
