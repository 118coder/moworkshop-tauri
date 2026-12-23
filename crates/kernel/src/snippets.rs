//! TAE 文本联想引擎（迁自原版 `core/GUI_Snippets.py`）。
//!
//! 两块职责：
//! - [`context_of`]：按光标上下文（光标前 `upstream` / 光标后 `downstream`）判定该弹出哪类联想菜单，
//!   对应原版 `RGLSnippets.parse_up_down_stream`（GUI_Snippets.py:387-505，30 个分支）。
//! - 菜单数据：行命令 / 设置项 / 效果值域 / 富文本开关 / 字号 / 颜色，
//!   对应原版 `RGLSnippets.Snippets`（GUI_Snippets.py:24-360）与 `init_snippets_options`。
//!
//! ## 与 Python 的三处语义对齐注意事项
//! 1. 原版全部用 `re.fullmatch`（首尾锚定）。这里每个模式都写成 `^...\z`，
//!    绝不用 `is_match` 的「子串匹配」语义。
//! 2. Python 的 `\w` 默认 Unicode（含中日韩），Rust `regex` 的 `\w` 同样默认 Unicode，
//!    因此模式里的 `\w` 可原样照抄。唯一残余差异：Rust 的 `\w` 还含组合附加符（Mn）
//!    与 ZWNJ/ZWJ，Python 不含；正常剧本里的角色名/媒体名不会出现这类字符。
//! 3. 原版有几处对空 `downstream` 取 `[0]`（如 `'<background>'`、`'<animation>'` 后接空串）
//!    会抛 `IndexError`；这里返回 [`ContextKind::NoMenu`]（不 panic）。见各分支注释。
//!
//! 本文件为 TAE 联想引擎的唯一实现，请勿在其它文件重复同一逻辑。
//!
//! 模块拆分（公共路径仍为 `snippets::*`）：
//! - `kind`：`ContextKind` 与 `menu_key`；
//! - `patterns`：上下文判定用正则表；
//! - `context`：`context_of` 光标上下文判定；
//! - `menus`：`MenuItem` 与全部联想菜单数据。

#[path = "features/snippets/kind.rs"]
mod kind;
#[path = "features/snippets/patterns.rs"]
mod patterns;
#[path = "features/snippets/context.rs"]
mod context;
#[path = "features/snippets/menus.rs"]
mod menus;

pub use context::context_of;
pub use kind::ContextKind;
pub use menus::{
    color_menu, command_menu, dot_menu, fontsize_values, rich_menu, setting_menu, unrich_menu,
    value_menu, value_menu_items, MenuItem,
};
