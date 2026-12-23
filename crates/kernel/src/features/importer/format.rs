//! 导入格式类型与行头识别规则。
use regex::Regex;
use std::sync::LazyLock;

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
 (QQCopy,r"^(?:【.{0,10}】)?(?P<n>.+?)\s+(?P<t>(?:\d{4}/\d{1,2}/\d{1,2}\s+)?\d{1,2}:\d{1,2}:\d{1,2})$"),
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
pub(super) fn header(line: &str, fmt: LogFormat) -> Option<(LogFormat, regex::Captures<'_>)> {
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
