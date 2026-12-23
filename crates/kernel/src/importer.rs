//! 日志和对白稿只提取文本，不执行粘贴进来的声音、标签或效果。
//!
//! 本文件是导入能力门面；各职责实现拆分在 `features/importer/` 下：
//! - `format.rs`：`LogFormat` / `ChatLine` / `Story` 类型、行头正则与格式识别；
//! - `clean.rs`：emoji 去除、发言清洗与安全字面量转换；
//! - `parse.rs`：聊天记录/对白稿解析与角色归并；
//! - `render.rs`：生成 `.rgl` 对白与角色表 TSV；
//! - `tests.rs`：原 `importer::tests` 下的回归测试。

#[path = "features/importer/format.rs"]
mod format;
#[path = "features/importer/clean.rs"]
mod clean;
#[path = "features/importer/parse.rs"]
mod parse;
#[path = "features/importer/render.rs"]
mod render;
#[cfg(test)]
#[path = "features/importer/tests.rs"]
mod tests;

pub use clean::{clean_speech, literal, remove_emojis};
pub use format::{ChatLine, LogFormat, Story};
pub use parse::{parse_log, parse_story};
pub use render::{to_char_table, to_rgl};
