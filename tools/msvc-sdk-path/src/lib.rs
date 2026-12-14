//! 仅供本机缺 CRT 头文件时用 cargo --config 选择。由开发环境明确提供 SDK 根路径。
//! embed-resource 在注册表找不到工具时只使用 windows_sdk_root（Lib/版本）。
use std::{env, ffi::OsString, path::PathBuf};
pub struct VsFindResult { pub windows_sdk_root: Option<OsString> }
impl VsFindResult {
    pub fn search() -> Option<Self> {
        let sdk = PathBuf::from(env::var_os("WindowsSdkDir")?);
        let version = env::var_os("WindowsSDKVersion")?;
        let libs = sdk.join("Lib").join(&version);
        if !libs.join("um/x64/kernel32.lib").is_file() || !sdk.join("bin").join(version).join("x64/rc.exe").is_file() { return None; }
        Some(Self { windows_sdk_root: Some(libs.into_os_string()) })
    }
}
