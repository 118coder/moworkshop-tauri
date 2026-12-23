//! Audio 更名时的指令/角色头节奏音引用扫描与改写。
use super::beat::{beat_token_end, rewrite_beat_assignments, rewrite_beat_token};
use crate::echo_log::{RglSection, RglSoundEntry};
use crate::syntax;

fn is_directive_line(t: &str) -> bool {
    let lower = t.to_ascii_lowercase();
    t.starts_with('<')
        && (t.starts_with("<全局")
            || lower.starts_with("<global")
            || t.starts_with("<音效预设")
            || lower.starts_with("<soundpreset"))
}

/// 改写一行里“确认属于音频资源引用”的节奏音素材名；普通正文/其他标签一律不碰。
pub(super) fn rewrite_audio_refs_in_line(raw: &str, old: &str, new: &str) -> (String, usize) {
    let trimmed = raw.trim_start();
    if trimmed.is_empty() {
        return (raw.to_string(), 0);
    }
    let lead_len = raw.len() - trimmed.len();
    if let Some(after_hash) = trimmed.strip_prefix('#') {
        let rest = after_hash.trim_start();
        let off = lead_len + 1 + (after_hash.len() - rest.len());
        if is_directive_line(rest) {
            let (next, n) = rewrite_directive_line(rest, old, new);
            return if n > 0 {
                (format!("{}{}", &raw[..off], next), n)
            } else {
                (raw.to_string(), 0)
            };
        }
        if let Some(vs) = legacy_beat_value_start(rest) {
            let end = beat_token_end(rest, vs);
            let (repl, n) = rewrite_beat_token(&rest[vs..end], old, new);
            if n > 0 {
                return (
                    format!("{}{}{}{}", &raw[..off], &rest[..vs], repl, &rest[end..]),
                    n,
                );
            }
        }
        return (raw.to_string(), 0);
    }
    if is_directive_line(trimmed) {
        let (next, n) = rewrite_directive_line(trimmed, old, new);
        return if n > 0 {
            (format!("{}{}", &raw[..lead_len], next), n)
        } else {
            (raw.to_string(), 0)
        };
    }
    if trimmed.starts_with('[') {
        if let Some(colon) = header_colon_pos(trimmed) {
            let (prefix, n) = rewrite_beat_assignments(&trimmed[..colon], old, new);
            if n > 0 {
                return (
                    format!("{}{}{}", &raw[..lead_len], prefix, &trimmed[colon..]),
                    n,
                );
            }
        }
    }
    (raw.to_string(), 0)
}

fn rewrite_directive_line(t: &str, old: &str, new: &str) -> (String, usize) {
    let lower = t.to_ascii_lowercase();
    let preset = t.starts_with("<音效预设") || lower.starts_with("<soundpreset");
    if preset {
        // 预设名后面第一个等号起才是变声/节奏音参数，避免把预设名当成节奏音名。
        if let Some((idx, ch)) = t.char_indices().find(|(_, c)| *c == '=' || *c == '＝') {
            let eq = idx + ch.len_utf8();
            let (tail, n) = rewrite_beat_assignments(&t[eq..], old, new);
            if n > 0 {
                return (format!("{}{}", &t[..eq], tail), n);
            }
        }
        return (t.to_string(), 0);
    }
    rewrite_beat_assignments(t, old, new)
}

fn legacy_beat_value_start(t: &str) -> Option<usize> {
    let lower = t.to_ascii_lowercase();
    let klen = if t.starts_with("节奏音") {
        "节奏音".len()
    } else if lower.starts_with("beat") {
        4
    } else {
        return None;
    };
    let mut i = klen;
    while let Some(ch) = t[i..].chars().next() {
        if ch.is_whitespace() {
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    let ch = t[i..].chars().next()?;
    if ch != ':' && ch != '：' {
        return None;
    }
    i += ch.len_utf8();
    while let Some(ch) = t[i..].chars().next() {
        if ch.is_whitespace() {
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    Some(i)
}

fn header_colon_pos(t: &str) -> Option<usize> {
    let close = t.find(']')?;
    let start = close + 1;
    let mut in_angle = false;
    let mut prev = '\0';
    for (off, ch) in t[start..].char_indices() {
        let pos = start + off;
        if ch == '<' && !in_angle {
            in_angle = true;
        } else if ch == '>' && in_angle {
            in_angle = false;
        } else if !in_angle && (ch == ':' || ch == '：') && prev != '\\' {
            return Some(pos);
        }
        prev = ch;
    }
    None
}

pub(super) fn first_remaining_audio_ref(text: &str, old: &str) -> Option<usize> {
    let (stmts, _) = syntax::parse_rgl_with_diags(text);
    for st in &stmts {
        if let Some(RglSection::Dialog { sound_set, .. }) = &st.echo {
            for (_, entry) in sound_set.iter() {
                match entry {
                    RglSoundEntry::Eff(e) if e.sound.as_str() == old => return Some(st.line),
                    RglSoundEntry::Asterisk(a) if a.sound.as_deref() == Some(old) => {
                        return Some(st.line)
                    }
                    _ => {}
                }
            }
        }
        let (_, n) = rewrite_audio_refs_in_line(&st.raw, old, "__mw_rename_probe__");
        if n > 0 {
            return Some(st.line);
        }
    }
    None
}
