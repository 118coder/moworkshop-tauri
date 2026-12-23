//! 光标上下文判定：把 `upstream` / `downstream` 映射成 [`ContextKind`]。

use super::kind::ContextKind;
use super::patterns::*;

/// 上下文判定：把光标前 `upstream` 与光标后 `downstream` 映射成 [`ContextKind`]。
///
/// 分支顺序与原版 `parse_up_down_stream` 完全一致（先命中的赢），
/// 注释里的行号对应 `回声工坊源码参考/core/GUI_Snippets.py`。
pub fn context_of(upstream: &str, downstream: &str) -> ContextKind {
    let up = upstream;
    let down = downstream;

    // 387-395 空行开头 → 行类型总菜单
    if up.is_empty() && down.is_empty() {
        return ContextKind::Command;
    }

    // 397 `[` 内补角色名（`[` 或 `[名字,` 收尾都算）
    if re_char_open().is_match(up) {
        return ContextKind::Charactor { dot: false };
    }

    // 400-403 `[名字.` → 差分
    if let Some(caps) = re_char_dot().captures(up) {
        let name = caps.get(2).map(|m| m.as_str()).unwrap_or("").to_string();
        return ContextKind::Subtype { name, dot: false };
    }

    // 405-417 `[名字` 后接非 `,`/`.` → 补 `.`(差分) 和 `,`(下一个角色)
    // 原版此处要求 `text_downstream != ''`，行尾时什么都不弹。
    if !down.is_empty() {
        if let Some(caps) = re_char_plain().captures(up) {
            let first = down.chars().next().unwrap_or('\0');
            if first != ',' && first != '.' {
                let comma = up.matches(',').count() < 2;
                let name = caps.get(2).map(|m| m.as_str()).unwrap_or("");
                let dot = !name.contains('.');
                return ContextKind::Dot { comma, dot };
            }
        }
    }

    // 419 `<wait>:` → 时长值域
    if up == "<wait>:" && down.is_empty() {
        return ContextKind::AmDur;
    }

    // 422-423 `<background>(<效果=>)?:` → 背景媒体
    if re_background_arg().is_match(up) && down.is_empty() {
        return ContextKind::Background;
    }

    // 424-425 `<animation>(<效果=>)?:(角色,)*` → 立绘媒体
    if re_animation_arg().is_match(up) {
        return ContextKind::Animation;
    }

    // 426-427 `<bubble>(<效果=>)?:` → 气泡媒体
    if re_bubble_arg().is_match(up) && down.is_empty() {
        return ContextKind::Bubble;
    }

    // 428-429 `<BGM>:` → 音乐媒体
    if re_bgm_arg().is_match(up) && down.is_empty() {
        return ContextKind::Bgm;
    }

    // 431-441 台词已有内容（光标在行尾）
    if re_text_content().is_match(up) && down.is_empty() {
        let last = up.chars().last().unwrap_or('\0');
        if last == '>' || last == '}' {
            // 已有切换效果/音效块：能否再插 `{*}`
            let asterisk = !re_has_asterisk().is_match(up);
            return ContextKind::Audio { asterisk };
        }
        return ContextKind::AudioTxMet;
    }

    // 442-443 上游台词已完整、下游整段是音效块 → 文字效果
    if re_text_content_noopt().is_match(up) && re_brace_block().is_match(down) {
        return ContextKind::TxMet;
    }

    // 444-445 `...{名;` 后光标在 `}` 前 → 音效时长（原版 TODO 近似处理）
    // 原版对空 down 取 [0] 会 IndexError；上面 431 分支已截住空 down，这里再兜一层。
    if re_text_asterisk().is_match(up) && down.starts_with('}') {
        return ContextKind::AmDur;
    }

    // 448-449 台词里 `[` 已开且下游以 `]` 开头 → 富文本开关
    if re_text_rich().is_match(up) && down.starts_with(']') {
        return ContextKind::Rich;
    }

    // 450-451 `[fg:` / `[bg:` → 颜色
    if (up.ends_with("[fg:") || up.ends_with("[bg:")) && down.starts_with(']') {
        return ContextKind::Color;
    }

    // 452-453 `[fs:` → 字号
    if up.ends_with("[fs:") && down.starts_with(']') {
        return ContextKind::Fontsize;
    }

    // 455-456 `<clear>:` → 聊天窗对象
    if up == "<clear>:" && down.is_empty() {
        return ContextKind::Chatwindow;
    }

    // 458-459 `<set:` + 下游 `>:` → 设置键菜单
    if up == "<set:" && down.starts_with(">:") {
        return ContextKind::Set;
    }

    // 460-479 `<set:键>:` 后 → 该键的值域
    if let Some(caps) = re_set_value().captures(up) {
        if down.is_empty() {
            let key = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            return match key {
                "am_dur_default"
                | "bb_dur_default"
                | "bg_dur_default"
                | "asterisk_pause"
                | "secondary_alpha"
                | "secondary_brightness" => ContextKind::AmDur,
                "am_method_default" | "bb_method_default" => ContextKind::AbMet,
                "bg_method_default" => ContextKind::BgMet,
                "tx_dur_default" => ContextKind::TxDur,
                "tx_method_default" => ContextKind::TxMet,
                "formula" => ContextKind::Formula,
                "inline_method_apply" => ContextKind::Inline,
                "method_protocol" => ContextKind::Protocol,
                "speech_speed" => ContextKind::Speed,
                // 未知键：原版一个分支都不进，不弹菜单
                _ => ContextKind::NoMenu,
            };
        }
    }

    // 481-482 `<move:` + 下游 `>:` → 可移动媒体
    if up == "<move:" && down.starts_with(">:") {
        return ContextKind::Move;
    }

    // 483-484 坐标表达式（不含 +/-）→ `+`/`-`
    if re_move_plain().is_match(up) && down.is_empty() {
        return ContextKind::MoveOperator;
    }

    // 485-486 坐标表达式（含 +/- 或空）→ 位置点/网格/坐标
    if re_move_expr().is_match(up) && down.is_empty() {
        return ContextKind::Posexp;
    }

    // 488-489 `<table:` → 角色名（后端补 `.`）
    if up == "<table:" && down.starts_with(">:") {
        return ContextKind::Charactor { dot: true };
    }

    // 490-492 `<table:角色.` → 差分（后端补 `.`）
    if let Some(caps) = re_table_char().captures(up) {
        if down.starts_with(">:") {
            let name = caps.get(1).map(|m| m.as_str()).unwrap_or("").to_string();
            return ContextKind::Subtype { name, dot: true };
        }
    }

    // 493-494 `<table:角色.差分.` → 自定义列
    if re_table_col().is_match(up) && down.starts_with(">:") {
        return ContextKind::Columns;
    }

    // 496-497 `<background>` + 下游 `:` → 背景切换效果
    // 原版对空 down 取 [0] 会 IndexError；这里用 starts_with 兜底为 NoMenu。
    if up == "<background>" && down.starts_with(':') {
        return ContextKind::BgMet;
    }

    // 498-499 `<animation>` / `<bubble>` / `[角色]` + 下游 `:<效果>` → 立绘/气泡切换效果
    if (up == "<animation>" || up == "<bubble>" || re_char_bracket().is_match(up))
        && down.starts_with(':')
        && down.strip_prefix(':').unwrap_or("") != "NA"
    {
        return ContextKind::AbMet;
    }

    // 500-505 `<效果=` 后（光标在 `>` 前）：w2w/l2l/all → 文字时长，其余 → 时长值域
    if down.starts_with('>') {
        if let Some(caps) = re_method_open().captures(up) {
            let method = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            return if method == "w2w" || method == "l2l" || method == "all" {
                ContextKind::TxDur
            } else {
                ContextKind::AmDur
            };
        }
    }

    // 501-505 全部落空
    ContextKind::NoMenu
}
