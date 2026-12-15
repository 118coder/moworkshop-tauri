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

/// 在 RichText 模式下同时解析 `[iconKey]` 内联图文替换（未映射时占位 `\u{3000}`）。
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
                if let Some(map) = glyphs {
                    let inner = &tag_str[1..tag_str.len() - 1];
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
                        _ if !inner.is_empty()
                            && inner.chars().all(|c| c.is_alphanumeric() || c == '_') =>
                        {
                            if !buf.is_empty() {
                                cur.text = std::mem::take(&mut buf);
                                spans.push(cur.clone());
                            }
                            let mut icon_span = cur.clone();
                            icon_span.text = "\u{3000}".into();
                            icon_span.icon = Some(map.get(inner).cloned().unwrap_or_default());
                            spans.push(icon_span);
                            i = rel + 1;
                            continue;
                        }
                        _ => {}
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
}
