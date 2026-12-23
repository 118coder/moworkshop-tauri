//! 声音标签与全局声音指令的行头提取（排版/回声兼容共用）。
use super::*;

// 声音标签仅在角色头中有意义。正文、文字效果、星标及媒体路径原样保留。
// 声音计划读原稿。这里只抽取排版所需的行，不能把音效当成视觉 method。
pub(crate) fn sound_header(line: &str) -> Option<String> {
    static_re!(directive, r"^<(?:全局\s*[:：]\s*(?:音效魔术|节奏音)\s*[=＝]|音效预设\s*[:：]|(?i:global)\s*[:：]\s*(?i:soundmagic|beat)\s*[=＝]|(?i:soundpreset)\s*[:：])[^<>]+>$");
    static_re!(head, r"^(\[[^\]]+\])((?:<[^<>]+>)*)\\?[:：]");
    static_re!(sound, r"<(?:音效魔术|节奏音|(?i:soundmagic)|(?i:beat))\s*[=＝][^<>]+>");
    let t = line.trim();
    if t.starts_with('<') && directive().is_match(t) {
        return Some(format!("# {t}"));
    }
    let lower = t.to_ascii_lowercase();
    if !t.starts_with('[')
        || !t.contains("音效魔术")
            && !t.contains("节奏音")
            && !lower.contains("soundmagic")
            && !lower.contains("soundpreset")
            && !lower.contains("beat")
            && !t.contains('：')
            && !t.contains("\\:")
    {
        return None;
    }
    let caps = head().captures(t)?;
    let tags = sound().replace_all(&caps[2], "");
    let end = caps.get(0)?.end();
    if tags.len() == caps[2].len() && t[..end].ends_with(':') && !t[..end].ends_with("\\:") {
        return None;
    }
    Some(format!("{}{}:{}", &caps[1], tags, &t[end..]))
}
