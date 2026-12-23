//! 节奏音/音效参数与素材名 token 的解析、引用与改写辅助。
use regex::Regex;
use std::sync::OnceLock;

pub(super) fn header_sound_tags(raw: &str) -> Vec<String> {
    let t = raw.trim_start();
    if !t.starts_with('[') {
        return Vec::new();
    }
    let Some(close) = t.find(']') else {
        return Vec::new();
    };
    let mut i = close + 1;
    let mut out = Vec::new();
    while i < t.len() && t[i..].starts_with('<') {
        let Some(rel) = t[i + 1..].find('>') else {
            break;
        };
        let end = i + 1 + rel + 1;
        let tag = &t[i..end];
        if is_sound_tag(tag) {
            out.push(tag.to_string());
        }
        i = end;
    }
    out
}

fn is_sound_tag(tag: &str) -> bool {
    let inner = tag.trim_start_matches('<').trim_end_matches('>');
    let head = inner.split(['=', '＝']).next().unwrap_or("").trim();
    head == "音效魔术"
        || head == "节奏音"
        || head.eq_ignore_ascii_case("soundmagic")
        || head.eq_ignore_ascii_case("beat")
}

fn inside_quotes(text: &str, pos: usize) -> bool {
    let mut quote = None;
    let mut esc = false;
    for ch in text[..pos].chars() {
        if let Some(q) = quote {
            if esc {
                esc = false;
            } else if ch == '\\' {
                esc = true;
            } else if ch == q {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        }
    }
    quote.is_some()
}

pub(super) fn rewrite_beat_assignments(text: &str, old: &str, new: &str) -> (String, usize) {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?:节奏音|\b(?i:beat)\b)\s*[=＝]\s*").expect("valid beat assignment regex")
    });
    let mut out = String::with_capacity(text.len());
    let mut last = 0usize;
    let mut count = 0usize;
    for m in re.find_iter(text) {
        if m.start() < last || inside_quotes(text, m.start()) {
            continue;
        }
        let tok_end = beat_token_end(text, m.end());
        out.push_str(&text[last..m.end()]);
        let (repl, n) = rewrite_beat_token(&text[m.end()..tok_end], old, new);
        out.push_str(&repl);
        count += n;
        last = tok_end;
    }
    out.push_str(&text[last..]);
    (out, count)
}

pub(super) fn beat_token_end(text: &str, start: usize) -> usize {
    if start >= text.len() {
        return start;
    }
    let first = text[start..].chars().next().unwrap();
    if first == '"' || first == '\'' {
        let q = first;
        let mut i = start + q.len_utf8();
        let mut esc = false;
        while i < text.len() {
            let ch = text[i..].chars().next().unwrap();
            i += ch.len_utf8();
            if esc {
                esc = false;
                continue;
            }
            if ch == '\\' {
                esc = true;
                continue;
            }
            if ch == q {
                break;
            }
        }
        return i;
    }
    let rest = &text[start..];
    let lower = rest.to_ascii_lowercase();
    let plen = if rest.starts_with("随机打字音") {
        Some("随机打字音".len())
    } else if lower.starts_with("random") {
        Some(6)
    } else {
        None
    };
    if let Some(plen) = plen {
        let after = &rest[plen..];
        let ws = after.len() - after.trim_start().len();
        if let Some(open) = after[ws..].chars().next() {
            if open == '(' || open == '（' {
                let close = if open == '(' { ')' } else { '）' };
                let mut i = start + plen + ws + open.len_utf8();
                let mut depth = 1i32;
                let mut quote: Option<char> = None;
                let mut esc = false;
                while i < text.len() {
                    let ch = text[i..].chars().next().unwrap();
                    i += ch.len_utf8();
                    if let Some(q) = quote {
                        if esc {
                            esc = false;
                        } else if ch == '\\' {
                            esc = true;
                        } else if ch == q {
                            quote = None;
                        }
                        continue;
                    }
                    if ch == '"' || ch == '\'' {
                        quote = Some(ch);
                        continue;
                    }
                    if ch == open {
                        depth += 1;
                    } else if ch == close {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                }
                return i;
            }
        }
    }
    let mut i = start;
    while i < text.len() {
        let ch = text[i..].chars().next().unwrap();
        if ch.is_whitespace() || matches!(ch, '>' | '<' | ',' | '，' | '}' | ';') {
            break;
        }
        i += ch.len_utf8();
    }
    i
}

fn needs_quote_beat(name: &str) -> bool {
    name.chars().any(|c| {
        c.is_whitespace()
            || matches!(
                c,
                ',' | '，' | '"' | '\\' | '<' | '>' | '(' | ')' | '（' | '）'
            )
    })
}

fn quote_beat_with(q: Option<char>, name: &str) -> String {
    if let Some('\'') = q {
        format!("'{}'", name.replace('\\', "\\\\").replace('\'', "\\'"))
    } else if q.is_some() || needs_quote_beat(name) {
        serde_json::to_string(name)
            .unwrap_or_else(|_| format!("\"{}\"", name.replace('"', "\\\"")))
    } else {
        name.to_string()
    }
}

fn unquote_beat(trimmed: &str) -> (String, Option<char>) {
    let mut chars = trimmed.chars();
    let first = chars.next();
    if (first == Some('"') || first == Some('\'')) && trimmed.len() >= 2 {
        let q = first.unwrap();
        if trimmed.ends_with(q) {
            if q == '"' {
                if let Ok(s) = serde_json::from_str::<String>(trimmed) {
                    return (s, Some(q));
                }
            }
            let inner = &trimmed[q.len_utf8()..trimmed.len() - q.len_utf8()];
            let mut out = String::new();
            let mut it = inner.chars();
            while let Some(c) = it.next() {
                if c == '\\' {
                    match it.next() {
                        Some('\\') => out.push('\\'),
                        Some('\'') if q == '\'' => out.push('\''),
                        Some('"') if q == '"' => out.push('"'),
                        Some(other) => {
                            out.push('\\');
                            out.push(other);
                        }
                        None => out.push('\\'),
                    }
                } else {
                    out.push(c);
                }
            }
            return (out, Some(q));
        }
    }
    (trimmed.to_string(), None)
}

fn rewrite_single_pool_item(item: &str, old: &str, new: &str) -> (String, usize) {
    let lead_len = item.len() - item.trim_start().len();
    let trail_len = item.len() - item.trim_end().len();
    if lead_len + trail_len >= item.len() {
        return (item.to_string(), 0);
    }
    let core = &item[lead_len..item.len() - trail_len];
    let (name, q) = unquote_beat(core);
    if name != old {
        return (item.to_string(), 0);
    }
    let repl = quote_beat_with(q, new);
    (
        format!(
            "{}{}{}",
            &item[..lead_len],
            repl,
            &item[item.len() - trail_len..]
        ),
        1,
    )
}

fn rewrite_pool_items(inner: &str, old: &str, new: &str) -> (String, usize) {
    let mut out = String::with_capacity(inner.len());
    let mut start = 0usize;
    let mut count = 0usize;
    let mut quote: Option<char> = None;
    let mut esc = false;
    for (idx, ch) in inner.char_indices() {
        if let Some(q) = quote {
            if esc {
                esc = false;
            } else if ch == '\\' {
                esc = true;
            } else if ch == q {
                quote = None;
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            continue;
        }
        if ch == ',' || ch == '，' {
            let (repl, n) = rewrite_single_pool_item(&inner[start..idx], old, new);
            out.push_str(&repl);
            out.push(ch);
            count += n;
            start = idx + ch.len_utf8();
        }
    }
    let (repl, n) = rewrite_single_pool_item(&inner[start..], old, new);
    out.push_str(&repl);
    count += n;
    (out, count)
}

pub(super) fn rewrite_beat_token(token: &str, old: &str, new: &str) -> (String, usize) {
    if token.is_empty() {
        return (token.to_string(), 0);
    }
    let lead_len = token.len() - token.trim_start().len();
    let trail_len = token.len() - token.trim_end().len();
    if lead_len + trail_len >= token.len() {
        return (token.to_string(), 0);
    }
    let core = &token[lead_len..token.len() - trail_len];
    let lead = &token[..lead_len];
    let trail = &token[token.len() - trail_len..];
    let lower = core.to_ascii_lowercase();
    let pool_prefix = if core.starts_with("随机打字音") {
        Some("随机打字音".len())
    } else if lower.starts_with("random") {
        Some(6)
    } else {
        None
    };
    if let Some(plen) = pool_prefix {
        let rest = &core[plen..];
        let ws = rest.len() - rest.trim_start().len();
        if let Some(open) = rest[ws..].chars().next() {
            if open == '(' || open == '（' {
                let close = if open == '(' { ')' } else { '）' };
                if core.ends_with(close) {
                    let open_idx = plen + ws + open.len_utf8();
                    let close_idx = core.len() - close.len_utf8();
                    if open_idx <= close_idx {
                        let inner = &core[open_idx..close_idx];
                        let (new_inner, count) = rewrite_pool_items(inner, old, new);
                        if count > 0 {
                            return (
                                format!(
                                    "{}{}{}{}{}",
                                    lead,
                                    &core[..open_idx],
                                    new_inner,
                                    &core[close_idx..],
                                    trail
                                ),
                                count,
                            );
                        }
                        return (token.to_string(), 0);
                    }
                }
            }
        }
    }
    let (name, q) = unquote_beat(core);
    if name == old {
        let repl = quote_beat_with(q, new);
        return (format!("{}{}{}", lead, repl, trail), 1);
    }
    (token.to_string(), 0)
}
