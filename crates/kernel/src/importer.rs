//! 聊天日志 → .rgl 剧本导入器（原版 StoryImporter 等价功能）。
//! 支持：QQ导出、QQ频道、QQ复制、海豹骰原始日志、通用"名字 时间 + 内容"格式。
use crate::error::{EfError, EfResult};
use regex::Regex;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum LogFormat { Auto, QQExport, QQChannel, QQCopy, SealDiceRaw, Plain }

fn re_qq_export() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^(\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{1,2}:\d{1,2})\s+(.*?)(\([^)]+\)|<[^>]+>)$").unwrap())
}
fn re_qq_channel() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^(.+?)\s+(\d{4}-\d{1,2}-\d{1,2})\s+(\d{1,2}:\d{1,2}:\d{1,2})$").unwrap())
}
fn re_qq_copy() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^(?:【.{0,10}】)?(.+?)\s+(?:\d{4}/\d{1,2}/\d{1,2}\s+)?(\d{1,2}:\d{1,2}:\d{1,2})$").unwrap())
}
fn re_seal() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^(.*?)(\(.+\))\s+\d{4}/\d{2}/\d{2}\s+\d{2}:\d{2}:\d{2}$").unwrap())
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ChatLine {
    pub speaker: String,
    pub text: String,
    pub time: Option<String>,
}

/// 自动识别并解析日志文本
pub fn parse_log(text: &str, format: LogFormat) -> EfResult<Vec<ChatLine>> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut out: Vec<ChatLine> = vec![];
    let mut current: Option<ChatLine> = None;

    for raw in text.lines() {
        let line = raw.trim_end_matches('\r');
        if line.trim().is_empty() { continue; }

        // 尝试各种"新说话人"格式
        let mut found: Option<ChatLine> = None;
        if format == LogFormat::Auto || format == LogFormat::QQExport {
            if let Some(c) = re_qq_export().captures(line) {
                found = Some(ChatLine { speaker: c.get(2).unwrap().as_str().trim().to_string(), text: String::new(), time: Some(c.get(1).unwrap().as_str().to_string()) });
            }
        }
        if found.is_none() && (format == LogFormat::Auto || format == LogFormat::SealDiceRaw) {
            if let Some(c) = re_seal().captures(line) {
                found = Some(ChatLine { speaker: c.get(1).unwrap().as_str().trim().to_string(), text: String::new(), time: None });
            }
        }
        if found.is_none() && (format == LogFormat::Auto || format == LogFormat::QQChannel) {
            if let Some(c) = re_qq_channel().captures(line) {
                let name = c.get(1).unwrap().as_str().trim();
                found = Some(ChatLine { speaker: name.to_string(), text: String::new(), time: Some(format!("{} {}", c.get(2).unwrap().as_str(), c.get(3).unwrap().as_str())) });
            }
        }
        if found.is_none() && (format == LogFormat::Auto || format == LogFormat::QQCopy) {
            if let Some(c) = re_qq_copy().captures(line) {
                found = Some(ChatLine { speaker: c.get(1).unwrap().as_str().trim().to_string(), text: String::new(), time: c.get(2).map(|m| m.as_str().to_string()) });
            }
        }

        if let Some(nl) = found {
            if let Some(prev) = current.take() { out.push(prev); }
            current = Some(nl);
        } else if let Some(ref mut c) = current {
            if !c.text.is_empty() { c.text.push('\n'); }
            c.text.push_str(line.trim());
        } else {
            // 还没有说话人：把首行当作无主文本，用"旁白"兜底
            current = Some(ChatLine { speaker: "旁白".into(), text: line.trim().to_string(), time: None });
        }
    }
    if let Some(last) = current { out.push(last); }
    if out.is_empty() { return Err(EfError::new("E_IMPORT", "日志中没有可识别的发言")); }
    Ok(out)
}

/// 生成回声工坊 .rgl 剧本（对话行）
pub fn to_rgl(lines: &[ChatLine]) -> String {
    let mut out = String::from("# 由 EchoForge 从聊天日志导入\n");
    for l in lines {
        let speaker = l.speaker.replace(']', "").replace('[', "").replace(',', "，");
        // 多行内容用 ^ 作为行内换行标记
        let text = l.text.replace('\n', "^");
        if text.is_empty() { continue; }
        out.push_str(&format!("[{}]:{}\n", speaker, text));
    }
    out
}

/// 生成配套角色表（每个说话人一行，立绘/气泡留空待用户填）
pub fn to_char_table(lines: &[ChatLine]) -> String {
    let mut out = String::from("Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHeader\tHitPoint\n");
    let mut seen = std::collections::BTreeSet::new();
    for l in lines {
        if seen.insert(l.speaker.clone()) {
            out.push_str(&format!("{}\tdefault\tNA\tNA\tNA\tNA\tNA\tInit\tInit\n",
                l.speaker.replace('\t', " ")));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qq_export() {
        let log = "2023-06-20 15:50:30 冒险者(12345)\n我推开了门\n里面很黑\n2023-06-20 15:51:02 法师<admin>\n点火！";
        let lines = parse_log(log, LogFormat::Auto).unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].speaker, "冒险者");
        assert_eq!(lines[0].text, "我推开了门\n里面很黑");
        assert_eq!(lines[1].speaker, "法师");
    }

    #[test]
    fn seal_dice_raw() {
        let log = "KP(999) 2023/05/31 00:23:52\n骰子结果 1d100=45\n冒险者(123) 2023/05/31 00:24:10\n好险";
        let lines = parse_log(log, LogFormat::Auto).unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].speaker, "KP");
        assert_eq!(lines[0].text, "骰子结果 1d100=45");
    }

    #[test]
    fn export_rgl_and_table() {
        let log = "2023-06-20 15:50:30 冒险者(123)\n你好\n2023-06-20 15:51:00 KP(999)\n欢迎";
        let lines = parse_log(log, LogFormat::Auto).unwrap();
        let rgl = to_rgl(&lines);
        assert!(rgl.contains("[冒险者]:你好"));
        assert!(rgl.contains("[KP]:欢迎"));
        let tsv = to_char_table(&lines);
        assert!(tsv.contains("冒险者\tdefault"));
    }
}
