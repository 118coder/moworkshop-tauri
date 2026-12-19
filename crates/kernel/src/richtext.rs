//! 富文本标记解析。对齐回声工坊 [b]/[i]/[u]/[x]/[fg:#hex]/[bg:#hex]/[fs:N]/[a] 标记。
//! 输出带样式的片段序列，前端可直接渲染 span；预览和导出共用同一份 token 流。

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StyleKind {
    Bold,
    Italic,
    Underline,
    Strike,
    Foreground,
    Background,
    FontSize,
    Reset,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StyleTag {
    pub kind: StyleKind,
    /// fg/bg 的颜色值 或 fs 的字号
    pub value: Option<String>,
    /// true = 结束标记 [/b]
    pub closing: bool,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct TextSpan {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub fg: Option<String>,
    pub bg: Option<String>,
    pub font_size: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

/// 解析一个标记字符串，如 `[fg:#ff9999]` / `[/b]` / `[fs:30]` / `[a]`
pub fn parse_tag(s: &str) -> Option<StyleTag> {
    if !s.starts_with('[') || !s.ends_with(']') {
        return None;
    }
    let inner = &s[1..s.len() - 1];
    if inner.is_empty() {
        return None;
    }
    let (closing, body) = if let Some(b) = inner.strip_prefix('/') {
        (true, b)
    } else {
        (false, inner)
    };
    let (name, value) = if let Some((n, v)) = body.split_once(':') {
        (n, Some(v.to_string()))
    } else {
        (body, None)
    };
    let kind = match name {
        "b" => StyleKind::Bold,
        "i" => StyleKind::Italic,
        "u" => StyleKind::Underline,
        "x" => StyleKind::Strike,
        "fg" => StyleKind::Foreground,
        "bg" => StyleKind::Background,
        "fs" => StyleKind::FontSize,
        "a" => StyleKind::Reset,
        _ => return None,
    };
    Some(StyleTag {
        kind,
        value,
        closing,
    })
}

/// 内联立绘中途切换（由 `\S[差分/立绘]` 或 `[switch:...]` 解析得到）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InlineSwitch {
    pub char_offset: usize,
    pub target: String,
}

/// 内联震动控制（由 `\D[...]` 震立绘、`\Z[...]` 震对话框解析得到）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InlineShake {
    pub char_offset: usize,
    pub is_box: bool,
    pub amp: f64,
    pub dur: u64,
}

/// 提取台词内嵌控制码（如 `\S[...]` / `\D[...]` / `\Z[...]` / `\W[...]` / `[switch:...]`）
/// 后保留样式标记 `[b]`/`[fg:#...]` 的纯洁文本。
#[derive(Debug, Clone, PartialEq, Default)]
pub struct InlineEvents {
    pub clean_raw: String,
    pub visible_len: usize,
    pub switches: Vec<InlineSwitch>,
    pub shakes: Vec<InlineShake>,
}

fn parse_shake_args(raw: &str) -> (f64, u64) {
    let nums: Vec<f64> = raw
        .split([',', ';', '，'])
        .filter_map(|p| p.trim().parse::<f64>().ok())
        .collect();
    // YAWMP 顺序为 [type, halfperiod, count, amp]；简写支持 [amp] 或 [amp, dur]
    match nums.as_slice() {
        [] => (10.0, 16),
        [amp] => (amp.abs().clamp(2.0, 60.0), 16),
        [amp, dur] => (amp.abs().clamp(2.0, 60.0), (*dur).clamp(4.0, 120.0) as u64),
        [_, hp, cnt, amp, ..] => (
            amp.abs().clamp(2.0, 60.0),
            (2.0 * hp.abs().max(1.0) * cnt.abs().max(1.0)).clamp(4.0, 180.0) as u64,
        ),
        _ => (10.0, 16),
    }
}

/// 抽取 YAWMP 控制转义符与 `[switch:...]`/`[切换:...]`，同时保留 `[b]` 等样式标记。
pub fn extract_inline_events(text: &str) -> InlineEvents {
    let chars: Vec<char> = text.chars().collect();
    let mut out = InlineEvents::default();
    let mut i = 0;
    while i < chars.len() {
        // 兼容 `\\S[...]` 或 `\S[...]`（含 D/Z/W/WS/NW）
        if chars[i] == '\\' && i + 1 < chars.len() {
            let mut j = i + 1;
            if j < chars.len() && chars[j] == '\\' {
                j += 1;
            }
            if j < chars.len() {
                let code = chars[j].to_ascii_uppercase();
                // \WS
                if code == 'W' && j + 1 < chars.len() && chars[j + 1].eq_ignore_ascii_case(&'S') {
                    i = j + 2;
                    continue;
                }
                // \NW[n]
                if code == 'N'
                    && j + 2 < chars.len()
                    && chars[j + 1].eq_ignore_ascii_case(&'W')
                    && chars[j + 2] == '['
                {
                    if let Some(rel_end) = chars[j + 3..].iter().position(|&c| c == ']') {
                        i = j + 3 + rel_end + 1;
                        continue;
                    }
                }
                // \S[...], \D[...], \Z[...], \W[...]
                if matches!(code, 'S' | 'D' | 'Z' | 'W')
                    && j + 1 < chars.len()
                    && chars[j + 1] == '['
                {
                    if let Some(rel_end) = chars[j + 2..].iter().position(|&c| c == ']') {
                        let arg: String = chars[j + 2..j + 2 + rel_end].iter().collect();
                        match code {
                            'S' => out.switches.push(InlineSwitch {
                                char_offset: out.visible_len,
                                target: arg.trim().to_string(),
                            }),
                            'D' | 'Z' => {
                                let (amp, dur) = parse_shake_args(&arg);
                                out.shakes.push(InlineShake {
                                    char_offset: out.visible_len,
                                    is_box: code == 'Z',
                                    amp,
                                    dur,
                                });
                            }
                            _ => {}
                        }
                        i = j + 2 + rel_end + 1;
                        continue;
                    }
                }
            }
        }
        // [switch:xxx] / [切换:xxx] 以及原生样式标签（样式标签不计入可见字符偏移）
        if chars[i] == '[' {
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == ']') {
                let raw_tag: String = chars[i..=i + 1 + rel_end].iter().collect();
                let inner = &raw_tag[1..raw_tag.len() - 1];
                if let Some((head, val)) = inner.split_once(':') {
                    let h = head.trim().to_ascii_lowercase();
                    if h == "switch" || h == "切换" {
                        out.switches.push(InlineSwitch {
                            char_offset: out.visible_len,
                            target: val.trim().to_string(),
                        });
                        i = i + 1 + rel_end + 1;
                        continue;
                    }
                }
                if parse_tag(&raw_tag).is_some() {
                    out.clean_raw.push_str(&raw_tag);
                    i = i + 1 + rel_end + 1;
                    continue;
                }
            }
        }
        out.clean_raw.push(chars[i]);
        out.visible_len += 1;
        i += 1;
    }
    out
}

/// 把富文本字符串切成带样式的片段序列。
/// 支持嵌套与结束标记；`[a]` 清除全部样式，并自动剥离 `\S[...]` 等中途控制码。
pub fn parse_rich(text: &str) -> Vec<TextSpan> {
    parse_rich_with_glyphs(text, None)
}

/// 在 RichText 模式下同时解析 `[iconKey]` 内联图文替换（只替换 glyphs 表里登记过的键；未登记的原样保留为文本）。
pub fn parse_rich_with_glyphs(
    text: &str,
    glyphs: Option<&std::collections::BTreeMap<String, String>>,
) -> Vec<TextSpan> {
    let clean = extract_inline_events(text).clean_raw;
    let mut spans: Vec<TextSpan> = vec![];
    let mut cur = TextSpan::default();
    let mut buf = String::new();
    let chars: Vec<char> = clean.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '[' {
            // 找最近的 ]
            if let Some(rel) = (i + 1..chars.len()).find(|&j| chars[j] == ']') {
                let tag_str: String = chars[i..=rel].iter().collect();
                if let Some(tag) = parse_tag(&tag_str) {
                    if !buf.is_empty() {
                        cur.text = std::mem::take(&mut buf);
                        spans.push(cur.clone());
                    }
                    apply_tag(&mut cur, &tag);
                    i = rel + 1;
                    continue;
                }
                let inner = &tag_str[1..tag_str.len() - 1];
                // Echo RichText.draw：手动换行标签 [p]/[n]/[r]/[#] 与 [^] 不依赖图标表。
                match inner {
                    "^" => {
                        i = rel + 1;
                        continue;
                    }
                    "p" | "n" | "r" | "#" => {
                        buf.push('\n');
                        i = rel + 1;
                        continue;
                    }
                    _ => {}
                }
                if let Some(map) = glyphs {
                    // 只有明确登记过的图标键才替换为图标；未登记的 `[xxx]` 是原文，
                    // 不能吞成空白占位（AVG/剧本里的方括号文本必须正常展示）。
                    if !inner.is_empty()
                        && inner.chars().all(|c| c.is_alphanumeric() || c == '_')
                        && map.contains_key(inner)
                    {
                        if !buf.is_empty() {
                            cur.text = std::mem::take(&mut buf);
                            spans.push(cur.clone());
                        }
                        let mut icon_span = cur.clone();
                        icon_span.text = "\u{3000}".into();
                        icon_span.icon = map.get(inner).cloned();
                        spans.push(icon_span);
                        i = rel + 1;
                        continue;
                    }
                }
            }
        }
        buf.push(chars[i]);
        i += 1;
    }
    if !buf.is_empty() {
        cur.text = buf;
        spans.push(cur);
    }
    if spans.is_empty() {
        spans.push(TextSpan::default());
    }
    spans
}

fn apply_tag(span: &mut TextSpan, tag: &StyleTag) {
    let on = !tag.closing;
    match tag.kind {
        StyleKind::Bold => span.bold = on,
        StyleKind::Italic => span.italic = on,
        StyleKind::Underline => span.underline = on,
        StyleKind::Strike => span.strike = on,
        StyleKind::Foreground => {
            if on {
                span.fg = tag.value.clone();
            } else {
                span.fg = None;
            }
        }
        StyleKind::Background => {
            if on {
                span.bg = tag.value.clone();
            } else {
                span.bg = None;
            }
        }
        StyleKind::FontSize => {
            if on {
                span.font_size = tag.value.as_deref().and_then(|v| v.parse().ok());
            } else {
                span.font_size = None;
            }
        }
        StyleKind::Reset => {
            *span = TextSpan {
                text: span.text.clone(),
                ..Default::default()
            };
        }
    }
}

/// 气泡文本切片（对齐 Echo Text/RichText 手动换行规则）：
/// - 普通 Text：开头 `^` 表示手动换行模式并去掉该字符，`#` 是换行符；
/// - RichText：只识别 `[p]/[n]/[r]/[#]/[^]` 标签。
pub fn echo_spans(
    text: &str,
    is_rich: bool,
    glyphs: Option<&std::collections::BTreeMap<String, String>>,
) -> Vec<TextSpan> {
    if is_rich {
        return parse_rich_with_glyphs(text, glyphs);
    }
    let stripped = text.strip_prefix('^').unwrap_or(text);
    let normalized = stripped.replace('#', "\n");
    parse_rich_with_glyphs(&normalized, None)
}

const ECHO_AVOID_START: &[char] = &[',', '.', '?', '!', '，', '。', '？', '！', '、'];
const ECHO_AVOID_END: &[char] = &['<', '(', '[', '《', '（', '【', '“'];

/// 对齐 Echo `Text.draw()` 的纯文本分行：
/// - 手动换行：文本含 `#` 或开头为 `^` 时，去掉开头 `^` 后按 `#` 拆分，不再按 `line_limit` 折行；
/// - 自动折行：按字符数（Python `len`）每 `line_limit` 个字符一行，并复刻
///   `SymbolAvoidStart`（行首标点挪回上一行）与 `SymbolAvoidEnd`（行尾开括号挪到下一行）；
/// - `line_limit == 0` 时按不折行处理（原版会死循环，这里做安全兜底）。
pub fn echo_text_lines(text: &str, line_limit: usize) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }
    if text.contains('#') || text.starts_with('^') {
        let body = text.strip_prefix('^').unwrap_or(text);
        return body.split('#').map(str::to_string).collect();
    }
    let chars: Vec<char> = text.chars().collect();
    if line_limit == 0 || chars.len() <= line_limit {
        return vec![text.to_string()];
    }
    let mut lines: Vec<String> = Vec::new();
    let mut rest = chars;
    while !rest.is_empty() {
        if ECHO_AVOID_START.contains(&rest[0]) {
            if let Some(last) = lines.last_mut() {
                last.push(rest[0]);
                rest.remove(0);
                if rest.is_empty() {
                    break;
                }
            }
        }
        let take = line_limit.min(rest.len());
        let mut this_line: Vec<char> = rest[..take].to_vec();
        if this_line.is_empty() {
            break;
        }
        let mut advance = take;
        if this_line.len() > 1 && ECHO_AVOID_END.contains(this_line.last().unwrap()) {
            this_line.pop();
            advance = this_line.len();
        }
        lines.push(this_line.into_iter().collect());
        rest.drain(..advance);
    }
    lines
}

fn same_span_style(a: &TextSpan, b: &TextSpan) -> bool {
    a.bold == b.bold
        && a.italic == b.italic
        && a.underline == b.underline
        && a.strike == b.strike
        && a.fg == b.fg
        && a.bg == b.bg
        && a.font_size == b.font_size
}

fn push_span(line: &mut Vec<TextSpan>, span: TextSpan) {
    if let Some(last) = line.last_mut() {
        if last.icon.is_none() && span.icon.is_none() && same_span_style(last, &span) {
            last.text.push_str(&span.text);
            return;
        }
    }
    line.push(span);
}

/// 对齐 Echo `RichText.draw()` 的富文本分行（保留样式与图标片段）：
/// - `[p]/[n]/[r]/[#]`（解析为换行）进入手动换行模式，不按字符数折行；
/// - 其余情况按字符数每 `line_limit` 个单元换行，图标占 1 个单元；
/// - 样式标签跨行延续；返回每行的 `TextSpan` 序列。
pub fn echo_rich_lines(
    text: &str,
    glyphs: Option<&std::collections::BTreeMap<String, String>>,
    line_limit: usize,
) -> Vec<Vec<TextSpan>> {
    let spans = parse_rich_with_glyphs(text, glyphs);
    let manual = ["[p]", "[n]", "[r]", "[#]"].iter().any(|t| text.contains(t));
    let mut lines: Vec<Vec<TextSpan>> = Vec::new();
    let mut line: Vec<TextSpan> = Vec::new();
    let mut count = 0usize;
    let wrap = |count: usize| !manual && line_limit > 0 && count >= line_limit;
    for sp in spans {
        if sp.icon.is_some() {
            if wrap(count) {
                lines.push(std::mem::take(&mut line));
                count = 0;
            }
            push_span(&mut line, sp);
            count += 1;
            if wrap(count) {
                lines.push(std::mem::take(&mut line));
                count = 0;
            }
            continue;
        }
        for ch in sp.text.chars() {
            if ch == '\n' {
                lines.push(std::mem::take(&mut line));
                count = 0;
                continue;
            }
            if wrap(count) {
                lines.push(std::mem::take(&mut line));
                count = 0;
            }
            let mut cell = sp.clone();
            cell.text = ch.to_string();
            push_span(&mut line, cell);
            count += 1;
            if wrap(count) {
                lines.push(std::mem::take(&mut line));
                count = 0;
            }
        }
    }
    if !line.is_empty() || count > 0 {
        lines.push(line);
    }
    lines
}

/// 去掉所有标记，得到纯文本（用于时长估算与导出兼容）
pub fn plain_text(text: &str) -> String {
    parse_rich(text).into_iter().map(|s| s.text).collect()
}

/// Echo SRT/字幕文本清洗：`RE_label.sub('', text).replace('^','').replace('#','')`。
pub fn echo_plain_text(text: &str) -> String {
    let re = crate::timeline::echo_label_regex();
    let stripped = re.replace_all(text, "");
    stripped.replace(['^', '#'], "")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_simple_tags() {
        let spans = parse_rich("普通[b]粗体[/b]结尾");
        assert_eq!(spans.len(), 3);
        assert!(!spans[0].bold);
        assert!(spans[1].bold);
        assert_eq!(spans[1].text, "粗体");
        assert!(!spans[2].bold);
    }

    #[test]
    fn parse_color_and_size() {
        let spans = parse_rich("[fg:#ff9999]红字[/fg][fs:30]大字");
        assert_eq!(spans[0].fg.as_deref(), Some("#ff9999"));
        assert_eq!(spans[1].font_size, Some(30));
    }

    #[test]
    fn reset_clears_all() {
        let spans = parse_rich("[b][i]样式[a]普通");
        assert!(spans[0].bold && spans[0].italic);
        assert!(!spans[1].bold && !spans[1].italic);
    }

    #[test]
    fn plain_text_strips_tags() {
        assert_eq!(plain_text("[b]你好[/b]世界"), "你好世界");
        // 真实示例里的用法
        let s = "[i]本项目[u]是[/a][b]回声工坊[/b]的[fg:#ff9999]基本示例视频[/fg]";
        assert_eq!(plain_text(s), "本项目是回声工坊的基本示例视频");
    }

    #[test]
    fn extract_inline_controls_keeps_styles_and_offsets() {
        let ev = extract_inline_events("[b]你好[/b]\\S[开心]\\D[1,4,2,12]世界[switch:惊讶]！\\W[10]");
        assert_eq!(ev.clean_raw, "[b]你好[/b]世界！");
        assert_eq!(ev.visible_len, 5);
        assert_eq!(plain_text(&ev.clean_raw), "你好世界！");
        assert_eq!(ev.switches.len(), 2);
        assert_eq!(ev.switches[0].char_offset, 2);
        assert_eq!(ev.switches[0].target, "开心");
        assert_eq!(ev.switches[1].char_offset, 4);
        assert_eq!(ev.switches[1].target, "惊讶");
        assert_eq!(ev.shakes.len(), 1);
        assert_eq!(ev.shakes[0].char_offset, 2);
        assert!((ev.shakes[0].amp - 12.0).abs() < 1e-6);
        assert_eq!(ev.shakes[0].dur, 16);
    }

    #[test]
    fn glyph_substitution_converts_icon_keys() {
        use std::collections::BTreeMap;
        let mut glyphs = BTreeMap::new();
        glyphs.insert("heart".to_string(), "@/icons/heart.png".to_string());
        glyphs.insert("star".to_string(), "@/icons/star.png".to_string());
        let spans = parse_rich_with_glyphs("HP[heart]+1[star][b]Go[/b]", Some(&glyphs));
        let icons: Vec<_> = spans
            .iter()
            .filter_map(|s| s.icon.as_deref().map(|i| (s.text.as_str(), i)))
            .collect();
        assert_eq!(
            icons,
            vec![
                ("\u{3000}", "@/icons/heart.png"),
                ("\u{3000}", "@/icons/star.png"),
            ]
        );
        assert!(spans.iter().any(|s| s.bold && s.text == "Go"));
    }

    #[test]
    fn unknown_square_bracket_text_is_not_swallowed_by_glyph_map() {
        use std::collections::BTreeMap;
        let mut glyphs = BTreeMap::new();
        glyphs.insert("heart".to_string(), "@/icons/heart.png".to_string());
        let plain: String = parse_rich_with_glyphs("正文 [xxx,xxx] 与 [unknown] 保留", Some(&glyphs))
            .into_iter()
            .map(|s| s.text)
            .collect();
        assert_eq!(plain, "正文 [xxx,xxx] 与 [unknown] 保留");
        let mixed: String = parse_rich_with_glyphs("前[heart]后[unknown]尾", Some(&glyphs))
            .into_iter()
            .map(|s| s.text)
            .collect();
        assert_eq!(mixed, "前\u{3000}后[unknown]尾");
    }

    #[test]
    fn echo_spans_manual_line_breaks() {
        let plain: String = echo_spans("^第一行#第二行", false, None)
            .into_iter()
            .map(|s| s.text)
            .collect();
        assert_eq!(plain, "第一行\n第二行");
        // RichText：方括号手动换行标签不依赖图标表。
        let rich: String = echo_spans("甲[p]乙[#]丙", true, None)
            .into_iter()
            .map(|s| s.text)
            .collect();
        assert_eq!(rich, "甲\n乙\n丙");
    }

    #[test]
    fn echo_text_lines_matches_echo_manual_and_kinsoku_rules() {
        assert!(echo_text_lines("", 5).is_empty());
        assert_eq!(echo_text_lines("abc", 5), vec!["abc"]);
        assert_eq!(echo_text_lines("abcdef", 5), vec!["abcde", "f"]);
        // 手动换行优先，且不再按 line_limit 自动折行。
        assert_eq!(echo_text_lines("^abcdef#gh", 2), vec!["abcdef", "gh"]);
        assert_eq!(echo_text_lines("ab#cd", 1), vec!["ab", "cd"]);
        // Echo SymbolAvoidStart：行首标点挪回上一行。
        assert_eq!(echo_text_lines("abcd，ef", 4), vec!["abcd，", "ef"]);
        assert_eq!(echo_text_lines("12345!67", 5), vec!["12345!", "67"]);
        // Echo SymbolAvoidEnd：行尾开括号挪到下一行（本行少一个字）。
        assert_eq!(echo_text_lines("abc（def", 4), vec!["abc", "（def"]);
        assert_eq!(echo_text_lines("12a[345", 4), vec!["12a", "[345"]);
        // Echo 对 line_limit=0 会死循环，这里安全地按不折行处理。
        assert_eq!(echo_text_lines("abcdef", 0), vec!["abcdef"]);
    }

    #[test]
    fn echo_rich_lines_wraps_by_char_count_and_keeps_styles() {
        let lines = echo_rich_lines("abcdef", None, 4);
        let text: Vec<String> = lines
            .iter()
            .map(|l| l.iter().map(|s| s.text.as_str()).collect())
            .collect();
        assert_eq!(text, vec!["abcd", "ef"]);

        // 手动换行标签：不按 limit 自动折行。
        let lines = echo_rich_lines("甲乙[p]丙丁[#]戊", None, 2);
        let text: Vec<String> = lines
            .iter()
            .map(|l| l.iter().map(|s| s.text.as_str()).collect())
            .collect();
        assert_eq!(text, vec!["甲乙", "丙丁", "戊"]);

        // 样式跨行延续；图标按 1 个字符单元计。
        use std::collections::BTreeMap;
        let mut glyphs = BTreeMap::new();
        glyphs.insert("heart".to_string(), "@/heart.png".to_string());
        let lines = echo_rich_lines("[b]abcd[/b][heart]x", Some(&glyphs), 3);
        assert!(lines[0].iter().all(|s| s.icon.is_none()));
        assert_eq!(
            lines[0]
                .iter()
                .map(|s| s.text.as_str())
                .collect::<String>(),
            "abc"
        );
        assert!(lines[0][0].bold);
        assert_eq!(lines.len(), 2);
        let second: String = lines[1].iter().map(|s| s.text.as_str()).collect();
        assert_eq!(second, "d\u{3000}x");
        assert!(lines[1][0].bold);
        assert_eq!(lines[1][1].icon.as_deref(), Some("@/heart.png"));
        assert!(!lines[1][2].bold);
    }
}
