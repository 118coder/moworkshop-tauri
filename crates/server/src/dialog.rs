//! 本机原生文件/目录选择框（STA Windows Forms Dialog，无第三方 GUI 依赖）。
//! 仅由受同源保护的 POST `/api/dialog/pick` 触发，绝不接收任意 shell 片段。

use serde_json::{json, Value};
use std::path::Path;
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
    let initial = args["initialDir"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && Path::new(s).exists())
        .unwrap_or("");
    let default_name = args["defaultName"].as_str().unwrap_or("");

    #[cfg(not(windows))]
    {
        let _ = (kind, title, filter, initial, default_name);
        return Err("当前平台暂未实现原生系统弹窗".into());
    }

    #[cfg(windows)]
    {
        let mut script = String::from(
            "Add-Type -AssemblyName System.Windows.Forms;\n\
             [System.Windows.Forms.Application]::EnableVisualStyles();\n\
             $owner = New-Object System.Windows.Forms.Form;\n\
             $owner.TopMost = $true;\n",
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
                    script.push_str(&format!("$d.FileName = {};\n", ps_quote(default_name)));
                }
                script.push_str(
                    "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {\n\
                       [Console]::Out.Write(($d.FileNames -join \"`n\"))\n\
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
                    script.push_str(&format!("$d.FileName = {};\n", ps_quote(default_name)));
                }
                script.push_str(
                    "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {\n\
                       [Console]::Out.Write($d.FileName)\n\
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
                       [Console]::Out.Write($d.SelectedPath)\n\
                     }\n",
                );
            }
        }
        script.push_str("$owner.Dispose();\n");

        use std::os::windows::process::CommandExt;
        let encoded = encode_utf16le_base64(&script);
        let out = Command::new("powershell.exe")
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
        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if raw.is_empty() {
            return Ok(json!({ "ok": true, "cancelled": true, "path": "", "paths": [] }));
        }
        let paths: Vec<String> = raw
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        let first = paths.first().cloned().unwrap_or_default();
        Ok(json!({
            "ok": true,
            "cancelled": false,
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
}
