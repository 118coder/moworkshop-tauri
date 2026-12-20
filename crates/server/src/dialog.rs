//! 本机原生文件/目录选择框（STA Windows Forms Dialog，无第三方 GUI 依赖）。
//! 仅由受同源保护的 POST `/api/dialog/pick` 触发，绝不接收任意 shell 片段。

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

/// 把字符串单引号转义为 PowerShell 单引号字面量。
fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// 打开本机文件夹 / 打开文件 / 保存文件对话框。
/// `kind`: `"dir"` | `"open"` | `"save"`
pub fn pick(args: &Value) -> Result<Value, String> {
    let kind = args["kind"].as_str().unwrap_or("dir");
    let title = args["title"].as_str().unwrap_or(match kind {
        "open" => "选择文件",
        "save" => "另存为",
        _ => "选择文件夹",
    });
    let filter = args["filter"]
        .as_str()
        .filter(|s| s.contains('|'))
        .unwrap_or("所有文件 (*.*)|*.*");
    let initial_clean = args["initialDir"]
        .as_str()
        .map(crate::clean_user_path)
        .unwrap_or_default();
    let initial_buf = {
        let p = Path::new(&initial_clean);
        if initial_clean.is_empty() {
            None
        } else if p.is_dir() {
            Some(p.to_path_buf())
        } else if p.is_file() {
            p.parent().filter(|pp| pp.is_dir()).map(Path::to_path_buf)
        } else {
            p.parent().filter(|pp| pp.is_dir()).map(Path::to_path_buf)
        }
    };
    let initial = initial_buf
        .as_ref()
        .and_then(|p| p.to_str())
        .unwrap_or("");
    let default_name = args["defaultName"]
        .as_str()
        .map(crate::clean_user_path)
        .unwrap_or_default();

    #[cfg(not(windows))]
    {
        let _ = (kind, title, filter, initial, default_name);
        return Err("当前平台暂未实现原生系统弹窗".into());
    }

    #[cfg(windows)]
    {
        let mut script = String::from(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;\n\
             Add-Type -AssemblyName System.Windows.Forms;\n\
             [System.Windows.Forms.Application]::EnableVisualStyles();\n\
             $owner = New-Object System.Windows.Forms.Form;\n\
             $owner.TopMost = $true;\n\
             $picked = '';\n",
        );
        match kind {
            "open" | "files" => {
                script.push_str(&format!(
                    "$d = New-Object System.Windows.Forms.OpenFileDialog;\n\
                     $d.Title = {title};\n\
                     $d.Filter = {filter};\n\
                     $d.Multiselect = {multi};\n",
                    title = ps_quote(title),
                    filter = ps_quote(filter),
                    multi = if kind == "files" { "$true" } else { "$false" },
                ));
                if !initial.is_empty() {
                    script.push_str(&format!("$d.InitialDirectory = {};\n", ps_quote(initial)));
                }
                if !default_name.is_empty() {
                    script.push_str(&format!("$d.FileName = {};\n", ps_quote(&default_name)));
                }
                script.push_str(
                    "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {\n\
                       $picked = ($d.FileNames -join \"`n\")\n\
                     }\n",
                );
            }
            "save" => {
                script.push_str(&format!(
                    "$d = New-Object System.Windows.Forms.SaveFileDialog;\n\
                     $d.Title = {title};\n\
                     $d.Filter = {filter};\n",
                    title = ps_quote(title),
                    filter = ps_quote(filter),
                ));
                if !initial.is_empty() {
                    script.push_str(&format!("$d.InitialDirectory = {};\n", ps_quote(initial)));
                }
                if !default_name.is_empty() {
                    script.push_str(&format!("$d.FileName = {};\n", ps_quote(&default_name)));
                }
                script.push_str(
                    "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {\n\
                       $picked = $d.FileName\n\
                     }\n",
                );
            }
            _ => {
                script.push_str(&format!(
                    "$d = New-Object System.Windows.Forms.FolderBrowserDialog;\n\
                     $d.Description = {title};\n\
                     $d.UseDescriptionForTitle = $true;\n",
                    title = ps_quote(title),
                ));
                if !initial.is_empty() {
                    script.push_str(&format!("$d.SelectedPath = {};\n", ps_quote(initial)));
                }
                script.push_str(
                    "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {\n\
                       $picked = $d.SelectedPath\n\
                     }\n",
                );
            }
        }
        script.push_str(
            "$owner.Dispose();\n\
             if ($picked) {\n\
               [Console]::Out.Write([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($picked)))\n\
             }\n",
        );

        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use std::os::windows::process::CommandExt;
        let encoded = encode_utf16le_base64(&script);
        // 优先用绝对路径定位系统自带 Windows PowerShell，避免桌面版进程 PATH 被精简时找不到命令。
        let ps = std::env::var_os("SystemRoot")
            .map(|root| PathBuf::from(root).join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe"))
            .filter(|p| p.is_file())
            .unwrap_or_else(|| PathBuf::from("powershell.exe"));
        let out = Command::new(ps)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-STA",
                "-EncodedCommand",
                &encoded,
            ])
            .creation_flags(0x0800_0000)
            .output()
            .map_err(|e| format!("无法打开系统选择对话框：{e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "系统选择对话框执行失败".into()
            } else {
                err
            });
        }
        let b64 = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if b64.is_empty() {
            return Ok(json!({ "ok": true, "cancelled": true, "path": "", "paths": [] }));
        }
        let bytes = STANDARD
            .decode(b64.as_bytes())
            .map_err(|e| format!("系统选择框路径解码失败：{e}"))?;
        let raw = String::from_utf8(bytes)
            .map_err(|e| format!("系统选择框返回了无效 UTF-8 路径：{e}"))?;
        let paths: Vec<String> = raw
            .lines()
            .map(crate::clean_user_path)
            .filter(|l| !l.is_empty())
            .collect();
        let first = paths.first().cloned().unwrap_or_default();
        Ok(json!({
            "ok": true,
            "cancelled": paths.is_empty(),
            "path": first,
            "paths": paths,
        }))
    }
}

#[cfg(windows)]
fn encode_utf16le_base64(s: &str) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let mut bytes = Vec::with_capacity(s.len() * 2);
    for u in s.encode_utf16() {
        bytes.extend_from_slice(&u.to_le_bytes());
    }
    STANDARD.encode(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ps_quote_escapes_single_quotes() {
        assert_eq!(ps_quote("a'b\\c"), "'a''b\\c'");
        assert_eq!(
            encode_utf16le_base64("Write-Host 'hi'"),
            "VwByAGkAdABlAC0ASABvAHMAdAAgACcAaABpACcA"
        );
    }

    #[cfg(windows)]
    #[test]
    fn powershell_utf8_base64_preserves_chinese_path_with_spaces() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use std::os::windows::process::CommandExt;
        let expected = r"D:\跑团\朝夜之馆 2760367610\工程\朝夜之馆\朝夜之馆.rgpj";
        let script = format!(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;\n\
             $p = {};\n\
             [Console]::Out.Write([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($p)));",
            ps_quote(expected)
        );
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-EncodedCommand", &encode_utf16le_base64(&script)])
            .creation_flags(0x0800_0000)
            .output()
            .expect("powershell executes");
        assert!(out.status.success());
        let b64 = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let bytes = STANDARD.decode(b64.as_bytes()).expect("valid base64");
        let got = String::from_utf8(bytes).expect("valid utf8");
        assert_eq!(got, expected);
    }
}
