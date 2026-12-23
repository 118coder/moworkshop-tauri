//! .rgl 剧本语法解析。语法基线见 docs/00-格式规范与兼容边界.md
use crate::error::{Diagnostics, EfError, EfResult};
use crate::model::*;
use regex::Regex;
use std::sync::OnceLock;

/// 每个正则模式只编译一次，返回 'static 引用
macro_rules! static_re {
    ($name:ident, $pat:expr) => {
        fn $name() -> &'static Regex {
            static R: OnceLock<Regex> = OnceLock::new();
            R.get_or_init(|| Regex::new($pat).expect("invalid built-in regex"))
        }
    };
}

// 语法解析能力子模块：保持 `syntax.rs` 作为公共入口，
// 所有原 `crate::syntax::*` 公共路径与私有函数路径继续可用。
// - `modifiers`：方法修饰符、音效框、设置值；
// - `dialogue`：角色框、行内气泡、音效与文字效果剥离；
// - `pos`：位置表达式；
// - `header`：声音标签与全局声音指令行头；
// - `line`：单行指令与对白分派；
// - `entry`：整份解析、单行桥接与语法糖展开。
#[path = "features/syntax/modifiers.rs"]
mod modifiers;
#[path = "features/syntax/dialogue.rs"]
mod dialogue;
#[path = "features/syntax/pos.rs"]
mod pos;
#[path = "features/syntax/header.rs"]
mod header;
#[path = "features/syntax/line.rs"]
mod line;
#[path = "features/syntax/entry.rs"]
mod entry;
#[cfg(test)]
#[path = "features/syntax/tests.rs"]
mod tests;

pub use entry::{expand_sugar, expand_sugar_line, parse_rgl, parse_rgl_with_diags};
pub use modifiers::{method_to_string, parse_method, parse_sound, sound_to_string};
pub use pos::parse_pos_expr;

pub(crate) use entry::parse_script_line;
pub(crate) use header::sound_header;

use dialogue::{parse_char_refs, parse_inline_bubble, strip_sounds, strip_text_effect};
use line::parse_line;
use modifiers::parse_setting_value;
