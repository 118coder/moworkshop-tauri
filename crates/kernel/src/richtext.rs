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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextSpan {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub fg: Option<String>,
    pub bg: Option<String>,
    pub font_size: Option<u32>,
}

impl Default for TextSpan {
    fn default() -> Self {
        Self {
            text: String::new(),
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            fg: None,
            bg: None,
            font_size: None,
        }
    }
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

/// 把富文本字符串切成带样式的片段序列。
/// 支持嵌套与结束标记；`[a]` 清除全部样式。
pub fn parse_rich(text: &str) -> Vec<TextSpan> {
    let mut spans: Vec<TextSpan> = vec![];
    let mut cur = TextSpan::default();
    let mut buf = String::new();
    let chars: Vec<char> = text.chars().collect();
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

/// 去掉所有标记，得到纯文本（用于时长估算与导出兼容）
pub fn plain_text(text: &str) -> String {
    parse_rich(text).into_iter().map(|s| s.text).collect()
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
}
