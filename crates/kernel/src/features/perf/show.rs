//! 统一「特效动作」语法（Demo 版唯一规范）：
//! `<fx:目录编号=目标>:time=(开始,结束),amount=(起始,结束),color=#fff8ea`
//!
//! 这里把新语法展开成内部 `(标签, 参数体)` 供原时间轴使用；旧标签、旧裸元组不再接受。
//! 具体实现按职责拆在 `show/` 子模块中：底层文本切分、目录参数规格、动作展开与行生成；
//! 本文件保留公共入口与对外（同 feature 内）共享的切分/解码辅助。
#[path = "show/syntax.rs"]
mod syntax;
#[path = "show/spec.rs"]
mod spec;
#[path = "show/expand.rs"]
mod expand;
#[path = "show/render.rs"]
mod render;

pub(super) use syntax::{decode_value, parse_tuple, split_eq, split_top};
pub use expand::{expand_show, is_show_action};
pub use render::render_show;

/// 如果这一行是统一动作语法，返回展开后的旧指令行；不是则返回 `None`。
pub fn expand_show_line(text: &str) -> Option<Result<String, String>> {
    let t = text.trim();
    if !t.starts_with("<fx:") {
        return None;
    }
    let close = t.find('>')?;
    let head = &t[1..close];
    let rest = t[close + 1..].strip_prefix(':')?;
    let (tag, arg) = head.split_once(':')?;
    if tag.trim() != "fx" {
        return None;
    }
    let (action, target) = match arg.split_once(['=', '＝']) {
        Some((a, scope)) => (a.trim(), Some(scope.trim())),
        None => (arg.trim(), None),
    };
    if !is_show_action(action) {
        return None;
    }
    Some(expand_show(action, target, rest).map(|(name, body)| format!("<{}>:{}", name, body)))
}
