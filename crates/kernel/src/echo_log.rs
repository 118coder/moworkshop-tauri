//! 回声工坊 `RplGenLog` 的逐字段复刻（唯一权威：`回声工坊源码参考/core/ScriptParser.py` 750–2540 行）。
//!
//! 本模块解决两件事：
//! 1. **结构保真**：`RglSection` 与原版 `parser()` 产出的 section dict 一一对应——
//!    字段名、取值类型（`method_dur` 的 `'default'` / 帧数、`alpha` 的 `int|null`、
//!    `sound_set` 的 `'0'..`/`'*'`/`'{*}'` 键）都与原版完全相同，可直接与 `golden.json` 的
//!    `rgl.struct` 逐条比对。
//! 2. **反向还原**：`export_rgl()` 复刻原版 `export()`，逐字符一致（引号、空格、`<method=>`、
//!    `{音效;延迟}`、`[角色(透明度).差分]:`）。
//!
//! 与原版**已知**的差异（都不影响本工程基准；逐条如实列出）：
//! - `Class(...)` 形式的媒体实例化（原版 `instance_parser`）未迁移，遇到即按原版「解析失败」处理；
//! - `<table:X>` 只有 1 段时原版会产出残缺 target 并在 export 时 KeyError，这里在解析期判失败；
//! - 浮点数导出用 Rust 最短往返表示，与原版 `str(float)` 在科学计数法区间（|x|<1e-4）可能不同；
//! - `Exception.info` 是简短错误码（如 `2muchChara`），原版是带 ANSI 颜色的本地化提示（含行号）；
//!   `type` / `content` 与原版一致；
//! - 摸工坊语法糖（`@say` / `@bg` / `@wait` / `@bgm`）按展开后的行解析，原版会报 `UnrecLine`；
//! - `charactor_parser` 单行角色上限按摸工坊扩展放宽到 10（原版 3）。

// 回声日志能力子模块：保持 `echo_log.rs` 作为公共入口，
// 所有原 `crate::echo_log::*` 公共路径继续可用。
#[path = "features/echo_log/types.rs"]
mod types;
#[path = "features/echo_log/regexes.rs"]
mod regexes;
#[path = "features/echo_log/fields.rs"]
mod fields;
#[path = "features/echo_log/sections.rs"]
mod sections;
#[path = "features/echo_log/line.rs"]
mod line;
#[path = "features/echo_log/export.rs"]
mod export;
#[path = "features/echo_log/paths.rs"]
mod paths;

#[cfg(test)]
#[path = "features/echo_log/tests.rs"]
mod tests;

pub use export::{export_rgl, export_section, export_value, py_float};
pub use line::{asterisk_counter, parse_line_section, parse_sections, split_lines};
pub use paths::sound_paths;
pub use types::{
    RglAsterisk, RglBubble, RglCharactor, RglDice, RglDur, RglMap, RglMethod, RglObj, RglPosValue,
    RglSection, RglSetValue, RglSoundEff, RglSoundEntry, RglTableTarget, RglValue,
};
