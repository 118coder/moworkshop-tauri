//! 日志和对白稿只提取文本，不执行粘贴进来的声音、标签或效果。
use crate::error::{EfError, EfResult};
use regex::Regex;
use std::{
    collections::{BTreeSet, HashMap},
    sync::LazyLock,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum LogFormat {
    Auto,
    QQExport,
    QQChannel,
    QQCopy,
    SealDiceRaw,
    RGLoid,
    FVTT,
    Rendered,
    Dialogue,
    Plain,
}
use LogFormat::*;
// 顺序很重要：海豹骰的时间头也是 QQ 复制的合法时间头。
static HEADERS: LazyLock<Vec<(LogFormat, Regex)>> = LazyLock::new(|| {
    [
 (QQExport,r"^(?P<t>\d{4}-\d{1,2}-\d{1,2}\s+\d{1,2}:\d{1,2}:\d{1,2})\s+(?P<n>.*?)(?P<id>\([^)]+\)|<[^>]+>)$"),
 (SealDiceRaw,r"^(?P<n>.*?)(?P<id>\([^)]+\))\s+(?P<t>\d{4}/\d{1,2}/\d{1,2}\s+\d{1,2}:\d{1,2}:\d{1,2})$"),
 (QQChannel,r"^(?P<n>.+?)\s+(?P<t>\d{4}-\d{1,2}-\d{1,2}\s+\d{1,2}:\d{1,2}:\d{1,2})$"),
 (FVTT,r"^\[(?P<t>\d+/\d+/\d+,\s+\d+:\d+:\d+ [AP]M)\]\s+(?P<n>.+)$"),
 (RGLoid,r"^\[(?P<n>[^\[\],]+)(?:,[^\]]+)?\](?:<[^>]+>)?:(?P<s>.+?)(?:<[\w=]+>)?(?:\{.+\})?$"),
 (Rendered,r"^(?P<t>(?:\d{4}/\d{2}/\d{2}\s+)?(?:\d{1,2}:\d{2}:\d{2}\s+)?)<(?P<n>[^<>]+?)(?P<id>\([^)]+\))?>[:：]?(?P<s>.*)$"),
 (QQCopy,r"^(?:【.{0,12}】)?(?P<n>.+?)\s+(?P<t>(?:\d{4}/\d{1,2}/\d{1,2}\s+)?\d{1,2}:\d{1,2}:\d{1,2})$"),
 (Dialogue,r"^(?P<n>[\p{L}_][\p{L}\p{N}_·. -]{0,39})[:：]\s*(?P<s>.*)$"),
].into_iter().map(|(f,r)|(f,Regex::new(r).unwrap())).collect()
});
impl LogFormat {
    pub fn key(self) -> &'static str {
        match self {
            Auto => "auto",
            QQExport => "qqexport",
            QQChannel => "qqchannel",
            QQCopy => "qqcopy",
            SealDiceRaw => "sealdice",
            RGLoid => "rgloid",
            FVTT => "fvtt",
            Rendered => "rendered",
            Dialogue => "dialogue",
            Plain => "plain",
        }
    }
    pub fn from_key(key: &str) -> Option<Self> {
        [
            Auto,
            QQExport,
            QQChannel,
            QQCopy,
            SealDiceRaw,
            RGLoid,
            FVTT,
            Rendered,
            Dialogue,
            Plain,
        ]
        .into_iter()
        .find(|f| f.key() == key)
    }
}
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ChatLine {
    pub speaker: String,
    pub text: String,
    pub time: Option<String>,
}
pub struct Story {
    pub format: LogFormat,
    pub lines: Vec<ChatLine>,
    pub warnings: Vec<String>,
}
fn header(line: &str, fmt: LogFormat) -> Option<(LogFormat, regex::Captures<'_>)> {
    for (f, r) in HEADERS.iter() {
        if fmt != Auto && fmt != *f {
            continue;
        }
        if let Some(c) = r.captures(line) {
            if *f == Dialogue
                && (c["s"].starts_with("//")
                    || matches!(&c["n"], "时间" | "日期" | "地点" | "网址" | "记录时间"))
            {
                continue;
            }
            if fmt == Auto
                && *f == Rendered
                && line.starts_with('<')
                && matches!(
                    &c["n"],
                    "background"
                        | "animation"
                        | "bubble"
                        | "BGM"
                        | "wait"
                        | "dice"
                        | "move"
                        | "camera"
                        | "fx"
                        | "weather"
                        | "video"
                        | "title"
                )
            {
                continue;
            }
            return Some((*f, c));
        }
    }
    None
}
pub fn parse_story(text: &str, fmt: LogFormat) -> EfResult<Story> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let err = |s: &str| EfError::new("E_IMPORT", s);
    if text.len() > 4 * 1024 * 1024 || text.contains('\0') {
        return Err(err("请使用不超过 4 MiB 的 UTF-8 文本，不含空字节"));
    }
    let fmt = if fmt == Auto {
        text.lines()
            .find_map(|s| header(s.trim(), Auto).map(|v| v.0))
            .unwrap_or(Plain)
    } else {
        fmt
    };
    let mut ids: HashMap<String, (String, String)> = HashMap::new();
    let mut used = BTreeSet::new();
    let mut warnings = vec![];
    let mut lines: Vec<ChatLine> = vec![];
    let mut heads = 0;
    let mut skipped = 0;
    let mut renamed = 0;
    let mut aliases = 0;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if lines.len() >= 50000 {
            return Err(err("发言超过 50000 条，请分批导入"));
        }
        if let Some((_, c)) = header(line, fmt) {
            heads += 1;
            let raw_name = c["n"].trim();
            let name = if fmt == RGLoid {
                raw_name.split(['.', '(']).next().unwrap().trim()
            } else {
                raw_name
            };
            let id = if let Some(v) = c.name("id") {
                format!("id:{}", &v.as_str()[1..v.as_str().len() - 1])
            } else {
                format!("n:{name}")
            };
            let (speaker, original) = ids.entry(id).or_insert_with(|| {
                let clean: String = name
                    .chars()
                    .map(|c| if c.is_alphanumeric() { c } else { '_' })
                    .take(40)
                    .collect();
                let base = match clean.trim_matches('_') {
                    "" => "未署名",
                    v => v,
                };
                let mut unique = base.to_string();
                let mut n = 1;
                while !used.insert(unique.clone()) {
                    n += 1;
                    unique = format!("{base}_{n}")
                }
                if unique != name {
                    renamed += 1
                }
                (unique, name.to_string())
            });
            if original != name {
                aliases += 1
            }
            if used.len() > 512 {
                return Err(err("角色超过 512 名，请检查格式或分批导入"));
            }
            lines.push(ChatLine {
                speaker: speaker.clone(),
                text: c.name("s").map_or("", |s| s.as_str().trim()).into(),
                time: c
                    .name("t")
                    .map(|t| t.as_str().trim().to_string())
                    .filter(|s| !s.is_empty()),
            });
        } else if fmt == RGLoid {
            skipped += 1
        } else if fmt == Plain
            || lines.is_empty()
            || (fmt == Dialogue
                && !lines.last().unwrap().text.is_empty()
                && !raw.starts_with(char::is_whitespace))
        {
            used.insert("旁白".into());
            ids.entry("n:旁白".into())
                .or_insert_with(|| ("旁白".into(), "旁白".into()));
            if used.len() > 512 {
                return Err(err("角色超过 512 名，请检查格式或分批导入"));
            }
            lines.push(ChatLine {
                speaker: "旁白".into(),
                text: line.into(),
                time: None,
            });
        } else if let Some(last) = lines.last_mut() {
            if !last.text.is_empty() {
                last.text.push('\n')
            }
            last.text.push_str(line)
        }
    }
    if fmt != Plain && heads == 0 {
        return Err(err("未找到对应格式的发言头，请换用自动识别或逐行旁白"));
    }
    let before = lines.len();
    lines.retain(|v| !v.text.is_empty());
    if lines.is_empty() {
        return Err(err("没有可用正文，请输入发言内容"));
    }
    if before != lines.len() {
        warnings.push(format!("略过 {} 条无正文发言", before - lines.len()))
    }
    if renamed > 0 {
        warnings.push(format!("已为 {renamed} 个重名或特殊名字生成唯一角色名"))
    }
    if aliases > 0 {
        warnings.push(format!("{aliases} 条改名发言沿用同一账号首次出现的名字"))
    }
    if fmt == RGLoid {
        warnings.push(format!(
            "仅提取主说话人与对白，省略差分、声音及 {skipped} 行非对白；完整剧本请用三件套导入"
        ))
    }
    if lines
        .iter()
        .any(|l| literal(&l.text) != l.text.replace('\n', "^"))
    {
        warnings.push("为避免误执行指令，正文中的剧本符号已转为全角或空格".into())
    }
    Ok(Story {
        format: fmt,
        lines,
        warnings,
    })
}
pub fn parse_log(text: &str, fmt: LogFormat) -> EfResult<Vec<ChatLine>> {
    Ok(parse_story(text, fmt)?.lines)
}
pub fn literal(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '\n' => '^',
            '^' => '＾',
            '#' => '＃',
            '[' => '［',
            ']' => '］',
            '<' => '＜',
            '>' => '＞',
            '{' => '｛',
            '}' => '｝',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect()
}
/// 生成回声工坊 .rgl 剧本（对话行）
pub fn to_rgl(lines: &[ChatLine]) -> String {
    let mut out = String::from("# 由 EchoForge 从聊天日志导入\n");
    for l in lines {
        let speaker = l
            .speaker
            .replace(']', "")
            .replace('[', "")
            .replace(',', "，");
        // 多行内容用 ^ 作为行内换行标记
        let text = literal(&l.text);
        if text.is_empty() {
            continue;
        }
        out.push_str(&format!("[{}]:{}\n", speaker, text));
    }
    out
}

/// 生成配套角色表（每个说话人一行，立绘/气泡留空待用户填）
pub fn to_char_table(lines: &[ChatLine]) -> String {
    let mut out = String::from(
        "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHeader\tHitPoint\n",
    );
    let mut seen = std::collections::BTreeSet::new();
    for l in lines {
        if seen.insert(l.speaker.clone()) {
            out.push_str(&format!(
                "{}\tdefault\tNA\tNA\tNA\tNA\tNA\tInit\tInit\n",
                l.speaker.replace('\t', " ")
            ));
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
        let log =
            "KP(999) 2023/05/31 00:23:52\n骰子结果 1d100=45\n冒险者(123) 2023/05/31 00:24:10\n好险";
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
