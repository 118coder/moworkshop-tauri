//! 回声工坊 `RplGenLog` 的逐字段复刻（唯一权威：`回声工坊源码参考/core/ScriptParser.py` 750–2540 行）。
//!
//! 本模块解决两件事：
//! 1. **结构保真**：`RglSection` 与原版 `parser()` 产出的 section dict 一一对应——
//!    字段名、取值类型（`method_dur` 的 `'default'` / 帧数、`alpha` 的 `int|null`、
//!    `sound_set` 的 `'0'..`/`'*'`/`'{*}'` 键）都与原版完全相同，可直接与 `golden.json` 的
//!    `rgl.struct` 逐条比对。
//! 2. **反向还原**：`export_rgl()` 复刻原版 `export()`，逐字符一致（引号、空格、`<method=>`、
//!    `{音效;延迟}`、`[角色(透明度).差分]:`）。
//!
//! 与原版**已知**的差异（都不影响本工程基准；逐条如实列出）：
//! - `Class(...)` 形式的媒体实例化（原版 `instance_parser`）未迁移，遇到即按原版「解析失败」处理；
//! - `<table:X>` 只有 1 段时原版会产出残缺 target 并在 export 时 KeyError，这里在解析期判失败；
//! - 浮点数导出用 Rust 最短往返表示，与原版 `str(float)` 在科学计数法区间（|x|<1e-4）可能不同；
//! - `Exception.info` 是简短错误码（如 `2muchChara`），原版是带 ANSI 颜色的本地化提示（含行号）；
//!   `type` / `content` 与原版一致；
//! - 摸工坊语法糖（`@say` / `@bg` / `@wait` / `@bgm`）按展开后的行解析，原版会报 `UnrecLine`；
//! - `charactor_parser` 单行角色上限按摸工坊扩展放宽到 10（原版 3）。
use crate::model::{Statement, MAX_DYNAMIC_CHARACTERS};
use regex::Regex;
use serde::ser::{SerializeMap, SerializeSeq};
use serde::{Serialize, Serializer};
use std::sync::OnceLock;

macro_rules! static_re {
    ($name:ident, $pat:expr) => {
        fn $name() -> &'static Regex {
            static R: OnceLock<Regex> = OnceLock::new();
            R.get_or_init(|| Regex::new($pat).expect("invalid built-in regex"))
        }
    };
}

// ---- 与原版 Regexs.py 一一对应（\w 在 Python3 与 Rust regex 中都是 Unicode 单词字符）----
static_re!(
    re_dialogue,
    r"^\[([ \w.;(),]+)\](<[\w=\d]+>)?:(.+?)(<[\w=\d]+>)?(\{.+?\})?$"
);
static_re!(
    re_placeobj,
    r"^<(background|animation|bubble)>(<[\w=]+>)?:(.+)$"
);
static_re!(
    re_bubble,
    r#"(\w+)\("([^"]*)","([^"]*)",?(<(\w+)=?(\d+)?>)?\)"#
);
static_re!(re_setting, r"^<(set|move|table):([\w .]+)>:(.+)$");
static_re!(re_characor, r"([\w ]+)(\(\d*\))?(\.\w+)?");
static_re!(re_modify, r"<(\w+)(=\d+)?>");
static_re!(re_sound_simple, r"\{[^*]+?\}");
static_re!(re_asterisk, r"\{([^{}]*?;)?\*([\w .,，。：？！“”]*)?\}");
static_re!(
    re_pos_exp,
    r"^(\w+|\w+\[[\d, ]+\]|\([\d, -]+\))( *(\+|\-) *(\w+|\w+\[[\d, ]+\]|\([\d, -]+\)))?$"
);
static_re!(re_hitpoint, r"<hitpoint>:\((.+?),(\d+),(\d+),(\d+)\)");
static_re!(re_dice, r"\((.+?),(\d+),(\d+|NA),(\d+)\)");
static_re!(re_value_num, r"^-?[\d.]+(e-?\d+)?$");
static_re!(re_value_str, r#"^(".+"|'.+')$"#);
static_re!(re_value_list, r"^\[.+\]|\(.+\)$");
static_re!(re_value_instance, r"^[a-zA-Z_]\w*\(.*\)$");
static_re!(re_value_subscript, r"^(\w+)\[([\d, ]+)\]$");
static_re!(re_value_ident, r"^\w*$");
static_re!(
    re_list_split,
    r"(\w+\(\)|\[[-\w,. ]+\]|\([-\d,. ]+\)|\w+\[[\d,]+\]|[^,()]+)"
);

// ============================================================================
// 有序字典：原版 section dict 的键序（`0`,`1`,… 与 `*`,`{*}` 的插入顺序）决定导出结果，
// 而 serde_json 的 Map 默认按 key 排序，所以统一用 `Vec<(String, T)>` 保存。
// ============================================================================
pub type RglMap<T> = Vec<(String, T)>;

fn map_ser<S: Serializer, T: Serialize>(m: &RglMap<T>, s: S) -> Result<S::Ok, S::Error> {
    let mut mp = s.serialize_map(Some(m.len()))?;
    for (k, v) in m {
        mp.serialize_entry(k, v)?;
    }
    mp.end()
}

// ============================================================================
// 基础结构
// ============================================================================

/// 原版 `method_dur`：字符串 `'default'` 或帧数（整数）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RglDur {
    Default,
    Frames(u64),
}

impl Serialize for RglDur {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            RglDur::Default => s.serialize_str("default"),
            RglDur::Frames(n) => s.serialize_u64(*n),
        }
    }
}

/// 原版 `method_parser` 的返回值：`{'method':..., 'method_dur':...}`。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RglMethod {
    pub method: String,
    pub method_dur: RglDur,
}

impl RglMethod {
    pub fn is_default(&self) -> bool {
        self.method == "default"
    }
    /// 原版 `method_export`
    pub fn export(&self) -> String {
        if self.method == "default" {
            return String::new();
        }
        match self.method_dur {
            RglDur::Default => format!("<{}>", self.method),
            RglDur::Frames(n) => format!("<{}={}>", self.method, n),
        }
    }
}

/// 原版 `charactor_set[str(k)]`：`{'name','subtype','alpha'}`，`subtype` 缺省为 `'default'`。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RglCharactor {
    pub name: String,
    pub subtype: String,
    pub alpha: Option<i64>,
}

/// 普通音效 `{音效;延迟}`。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RglSoundEff {
    pub sound: String,
    pub delay: u64,
}

/// 星标音频：`{'sound','time'[, 'specified_speech']}`。键名 `'*'`（合规）或 `'{*}'`（待合成）。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RglAsterisk {
    pub sound: Option<String>,
    pub time: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub specified_speech: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum RglSoundEntry {
    Eff(RglSoundEff),
    Asterisk(RglAsterisk),
}

/// 气泡表达式 `Bubble("header","main",<w2w=1>)`。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RglBubble {
    pub bubble: String,
    pub header_text: String,
    pub main_text: String,
    pub tx_method: RglMethod,
}

/// 原版里「多态」的 `object` 字段：
/// `<background>`/`<clear>` 是纯字符串；`<animation>`/`<bubble>` 可能是 `None`、字符串、
/// 分组字典（`(A,B)`）或气泡表达式。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum RglObj {
    /// `object = None`（源文本写 `NA` / `None`）
    Na(()),
    Named(String),
    Group(#[serde(serialize_with = "map_ser")] RglMap<RglValue>),
    Bubble(RglBubble),
}

/// 原版 `MediaDef.value_parser` 的产物（用于 `<move:...>` 的位置表达式与分组）。
#[derive(Debug, Clone, PartialEq)]
pub enum RglValue {
    Null,
    Bool(bool),
    Int(i64),
    Float(f64),
    Str(String),
    List(Vec<RglValue>),
    Map(RglMap<RglValue>),
}

impl Serialize for RglValue {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            RglValue::Null => s.serialize_unit(),
            RglValue::Bool(b) => s.serialize_bool(*b),
            RglValue::Int(i) => s.serialize_i64(*i),
            RglValue::Float(f) => s.serialize_f64(*f),
            RglValue::Str(x) => s.serialize_str(x),
            RglValue::List(v) => {
                let mut sq = s.serialize_seq(Some(v.len()))?;
                for x in v {
                    sq.serialize_element(x)?;
                }
                sq.end()
            }
            RglValue::Map(m) => map_ser(m, s),
        }
    }
}

impl RglValue {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            RglValue::Str(s) => Some(s),
            _ => None,
        }
    }
}

/// 原版 `<move:...>` 的 `value`：`{'pos1','operator','pos2'}`。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RglPosValue {
    pub pos1: RglValue,
    pub operator: Option<String>,
    pub pos2: Option<RglValue>,
}

/// 原版 `<set:...>` 的 `value`：数字 / 字符串 / method 字典。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum RglSetValue {
    Method(RglMethod),
    Int(i64),
    Str(String),
}

/// 原版 `<table:...>` 的 `target`：`{'name','subtype','column'}`。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RglTableTarget {
    pub name: String,
    pub subtype: Option<String>,
    pub column: String,
}

/// 原版 `<dice>` 的单个骰子项：`{'content','dicemax','face','check'}`。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RglDice {
    pub content: String,
    pub dicemax: i64,
    pub face: i64,
    pub check: Option<i64>,
}

// ============================================================================
// section
// ============================================================================

/// 与原版 `RplGenLog.parser()` 的 section dict 完全同构。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RglSection {
    Blank,
    Comment {
        content: String,
    },
    Dialog {
        #[serde(serialize_with = "map_ser")]
        charactor_set: RglMap<RglCharactor>,
        ab_method: RglMethod,
        content: String,
        tx_method: RglMethod,
        #[serde(serialize_with = "map_ser")]
        sound_set: RglMap<RglSoundEntry>,
    },
    Background {
        bg_method: RglMethod,
        object: String,
    },
    Animation {
        am_method: RglMethod,
        object: RglObj,
    },
    Bubble {
        bb_method: RglMethod,
        object: RglObj,
    },
    Set {
        target: String,
        value_type: String,
        value: RglSetValue,
    },
    Move {
        target: String,
        value: RglPosValue,
    },
    Table {
        target: RglTableTarget,
        value: String,
    },
    Music {
        value: String,
    },
    Clear {
        object: String,
    },
    #[serde(rename = "hitpoint")]
    HitPoint {
        content: String,
        hp_max: i64,
        hp_begin: i64,
        hp_end: i64,
    },
    Dice {
        #[serde(serialize_with = "map_ser")]
        dice_set: RglMap<RglDice>,
    },
    Wait {
        time: u64,
    },
    /// 原版 `allowed_exception=True` 时的兜底 section
    Exception {
        info: String,
        content: String,
    },
}

impl RglSection {
    /// 原版 `type` 字符串。
    pub fn type_name(&self) -> &'static str {
        match self {
            RglSection::Blank => "blank",
            RglSection::Comment { .. } => "comment",
            RglSection::Dialog { .. } => "dialog",
            RglSection::Background { .. } => "background",
            RglSection::Animation { .. } => "animation",
            RglSection::Bubble { .. } => "bubble",
            RglSection::Set { .. } => "set",
            RglSection::Move { .. } => "move",
            RglSection::Table { .. } => "table",
            RglSection::Music { .. } => "music",
            RglSection::Clear { .. } => "clear",
            RglSection::HitPoint { .. } => "hitpoint",
            RglSection::Dice { .. } => "dice",
            RglSection::Wait { .. } => "wait",
            RglSection::Exception { .. } => "exception",
        }
    }
}

// ============================================================================
// 解析：RGL -> section
// ============================================================================

fn g<'a>(c: &regex::Captures<'a>, i: usize) -> &'a str {
    c.get(i).map(|m| m.as_str()).unwrap_or("")
}

/// `charactor_parser`：`[角色1,角色2.差分]` 的内部内容 -> 有序字典。
/// 摸工坊把同屏上限从原版 3 人放宽到 10 人（Am1…Am10），超过仍报 `2muchChara`。
fn charactor_parser(cr: &str) -> Result<RglMap<RglCharactor>, String> {
    let all: Vec<regex::Captures> = re_characor().captures_iter(cr).collect();
    if all.len() > MAX_DYNAMIC_CHARACTERS {
        return Err("2muchChara".to_string());
    }
    let mut out = Vec::new();
    for (k, c) in all.iter().take(MAX_DYNAMIC_CHARACTERS).enumerate() {
        let name = g(c, 1).to_string();
        let alpha_raw = g(c, 2);
        let sub_raw = if g(c, 3).is_empty() {
            None
        } else {
            Some(g(c, 3).to_string())
        };
        let alpha = if alpha_raw.is_empty() {
            None
        } else {
            // 去掉首尾括号
            let inner = &alpha_raw[1..alpha_raw.len() - 1];
            Some(
                inner
                    .parse::<i64>()
                    .map_err(|_| format!("alpha 非数字: {}", alpha_raw))?,
            )
        };
        let subtype = match sub_raw {
            None => "default".to_string(),
            Some(s) => s[1..].to_string(), // 去除首字符 '.'
        };
        out.push((
            k.to_string(),
            RglCharactor {
                name,
                subtype,
                alpha,
            },
        ));
    }
    Ok(out)
}

/// 原版 `method_parser`：`''` -> default/default；`<m>`/`<m=30>` -> 具体值
fn method_parser(method: &str) -> Result<RglMethod, String> {
    if method.is_empty() {
        return Ok(RglMethod {
            method: "default".to_string(),
            method_dur: RglDur::Default,
        });
    }
    let c = re_modify()
        .captures(method)
        .ok_or_else(|| format!("无法解析效果: {}", method))?;
    let name = g(&c, 1).to_string();
    let dur_raw = g(&c, 2);
    let method_dur = if dur_raw.is_empty() {
        RglDur::Default
    } else {
        RglDur::Frames(
            dur_raw[1..]
                .parse::<u64>()
                .map_err(|_| format!("效果时长非数字: {}", dur_raw))?,
        )
    };
    Ok(RglMethod {
        method: name,
        method_dur,
    })
}

/// 原版 `sound_parser`：`{音效;30}` / `{音效;*50}` / `{*语音}` / `{音效;*}`
fn sound_parser(sound: &str) -> Result<RglMap<RglSoundEntry>, String> {
    let mut out: RglMap<RglSoundEntry> = Vec::new();
    if sound.is_empty() {
        return Ok(out);
    }
    // 星标列表
    let ast: Vec<regex::Captures> = re_asterisk().captures_iter(sound).collect();
    if ast.len() > 1 {
        return Err("2muchAster".to_string());
    }
    if let Some(c) = ast.first() {
        let head = g(c, 1); // `音效;` 或 ``（Rust 的 0 号组是整个匹配，对应原版 1 号组）
        let tail = g(c, 2); // `50` / `abc` / ``
        let snd = if head.is_empty() {
            None
        } else {
            Some(head[..head.len() - 1].to_string())
        };
        let mut time = None;
        let mut specified_speech = None;
        if !tail.is_empty() {
            match tail.parse::<f64>() {
                Ok(t) => time = Some(t),
                Err(_) => {
                    if snd.is_none() {
                        // 指定发言内容：{*abc}
                        specified_speech = Some(tail.to_string());
                    }
                }
            }
        }
        let entry = RglAsterisk {
            sound: snd,
            time,
            specified_speech,
        };
        let key = if entry.sound.is_none() || entry.time.is_none() {
            "{*}"
        } else {
            "*"
        };
        out.push((key.to_string(), RglSoundEntry::Asterisk(entry)));
    }
    // 普通音效（不含 '*' 的框）
    for (k, c) in re_sound_simple().captures_iter(sound).enumerate() {
        let whole = g(&c, 0);
        let inner = &whole[1..whole.len() - 1];
        let entry = if inner.contains(';') {
            let parts: Vec<&str> = inner.split(';').collect();
            if parts.len() != 2 {
                return Err(format!("音效框分号过多: {}", whole));
            }
            RglSoundEff {
                sound: parts[0].to_string(),
                delay: parts[1].trim().parse::<u64>().unwrap_or(0),
            }
        } else {
            RglSoundEff {
                sound: inner.to_string(),
                delay: 0,
            }
        };
        out.push((k.to_string(), RglSoundEntry::Eff(entry)));
    }
    Ok(out)
}

/// 原版 `bubble_parser`：`Bubble("header","main",<w2w=1>)`
fn bubble_parser(exp: &str) -> Result<RglBubble, String> {
    let c = re_bubble()
        .captures(exp)
        .ok_or_else(|| format!("气泡表达式无法解析: {}", exp))?;
    Ok(RglBubble {
        bubble: g(&c, 1).to_string(),
        header_text: g(&c, 2).to_string(),
        main_text: g(&c, 3).to_string(),
        tx_method: method_parser(g(&c, 4))?,
    })
}

/// 原版 `MediaDef.value_parser`（数值/字符串/列表/下标/常量/名字）
fn value_parser(value: &str) -> Result<RglValue, String> {
    if re_value_num().is_match(value) {
        if value.contains('.') {
            return value
                .parse::<f64>()
                .map(RglValue::Float)
                .map_err(|_| format!("InvExp: {}", value));
        }
        return value
            .parse::<i64>()
            .map(RglValue::Int)
            .map_err(|_| format!("InvExp: {}", value));
    }
    if re_value_str().is_match(value) {
        return Ok(RglValue::Str(value[1..value.len() - 1].to_string()));
    }
    if re_value_list().is_match(value) {
        return list_parser(&value[1..value.len() - 1]);
    }
    if re_value_instance().is_match(value) {
        // 原版会走 instance_parser；本模块未迁移，按解析失败处理（见模块文档）。
        return Err(format!("未支持的实例化表达式: {}", value));
    }
    if re_value_subscript().is_match(value) {
        let c = re_value_subscript().captures(value).unwrap();
        let name = c.get(1).map(|m| m.as_str()).unwrap_or("");
        let idx = c.get(2).map(|m| m.as_str()).unwrap_or("");
        return subscript(name, idx);
    }
    match value {
        "False" => return Ok(RglValue::Bool(false)),
        "True" => return Ok(RglValue::Bool(true)),
        "None" => return Ok(RglValue::Null),
        _ => {}
    }
    if re_value_ident().is_match(value)
        && !value.is_empty()
        && !value.chars().next().unwrap().is_ascii_digit()
    {
        return Ok(RglValue::Str(format!("${}", value)));
    }
    Err(format!("InvExp: {}", value))
}

fn subscript(name: &str, idx: &str) -> Result<RglValue, String> {
    Ok(RglValue::Map(vec![
        ("type".to_string(), RglValue::Str("subscript".to_string())),
        ("object".to_string(), RglValue::Str(format!("${}", name))),
        ("index".to_string(), list_parser(idx)?),
    ]))
}

fn list_parser(s: &str) -> Result<RglValue, String> {
    let s = s.replace(' ', "");
    let mut out = Vec::new();
    for c in re_list_split().captures_iter(&s) {
        out.push(value_parser(g(&c, 0))?);
    }
    Ok(RglValue::List(out))
}

/// 原版 `value_export`
pub fn export_value(v: &RglValue) -> String {
    match v {
        RglValue::Int(i) => i.to_string(),
        RglValue::Float(f) => py_float(*f),
        RglValue::Bool(b) => if *b { "True" } else { "False" }.to_string(),
        RglValue::Null => "None".to_string(),
        RglValue::Str(s) => match s.strip_prefix('$') {
            Some(rest) => rest.to_string(),
            None => format!("'{}'", s),
        },
        RglValue::List(items) => {
            let numeric = items
                .iter()
                .all(|x| matches!(x, RglValue::Int(_) | RglValue::Float(_)));
            let body = items.iter().map(export_value).collect::<Vec<_>>().join(",");
            if numeric {
                format!("({})", body)
            } else {
                format!("[{}]", body)
            }
        }
        RglValue::Map(m) => {
            if let Some(RglValue::Str(kind)) = m.first().map(|(_, v)| v) {
                if kind == "subscript" {
                    let name = m
                        .iter()
                        .find(|(k, _)| k == "object")
                        .and_then(|(_, v)| v.as_str())
                        .unwrap_or("");
                    let idx = m
                        .iter()
                        .find(|(k, _)| k == "index")
                        .map(|(_, v)| v.clone())
                        .unwrap_or(RglValue::List(vec![]));
                    let body = match &idx {
                        RglValue::List(items) => {
                            items.iter().map(export_value).collect::<Vec<_>>().join(",")
                        }
                        other => export_value(other),
                    };
                    return format!("{}[{}]", name.strip_prefix('$').unwrap_or(name), body);
                }
            }
            let args = m
                .iter()
                .map(|(k, v)| format!("{}={}", k, export_value(v)))
                .collect::<Vec<_>>()
                .join(",");
            format!(
                "{}({})",
                m.first().and_then(|(_, v)| v.as_str()).unwrap_or(""),
                args
            )
        }
    }
}

/// 原版 `str(float)` 的最短表示（整数值带 `.0`）
pub fn py_float(f: f64) -> String {
    if f.is_finite() && f.fract() == 0.0 && f.abs() < 1e16 {
        format!("{:.1}", f)
    } else {
        format!("{}", f)
    }
}

/// 原版 `<background>` / `<animation>` / `<bubble>` 分支
fn place_section(line: &str) -> Result<RglSection, String> {
    let c = re_placeobj()
        .captures(line)
        .ok_or_else(|| format!("UnableParse: {}", line))?;
    let obj_type = g(&c, 1).to_string();
    let method = method_parser(g(&c, 2))?;
    let objc = g(&c, 3).to_string();
    match obj_type.as_str() {
        "background" => Ok(RglSection::Background {
            bg_method: method,
            object: objc,
        }),
        "animation" => {
            let object = if objc == "NA" || objc == "None" {
                RglObj::Na(())
            } else if objc.starts_with('(') && objc.ends_with(')') {
                let mut set: RglMap<RglValue> = Vec::new();
                for (k, am) in objc[1..objc.len() - 1].split(',').enumerate() {
                    set.push((k.to_string(), RglValue::Str(am.to_string())));
                }
                RglObj::Group(set)
            } else {
                RglObj::Named(objc)
            };
            Ok(RglSection::Animation {
                am_method: method,
                object,
            })
        }
        "bubble" => {
            let object = if objc == "NA" || objc == "None" {
                RglObj::Na(())
            } else if !objc.contains('(') && !objc.ends_with(')') {
                RglObj::Named(objc)
            } else {
                RglObj::Bubble(bubble_parser(&objc)?)
            };
            Ok(RglSection::Bubble {
                bb_method: method,
                object,
            })
        }
        other => Err(format!("未知放置类型: {}", other)),
    }
}

/// 原版 `int(...)`：允许首尾空白与正负号
fn py_int(s: &str) -> Option<i64> {
    s.trim().parse::<i64>().ok()
}

fn set_section(line: &str) -> Result<RglSection, String> {
    let c = re_setting()
        .captures(line)
        .ok_or_else(|| format!("UnableParse: {}", line))?;
    let target = g(&c, 2).to_string();
    let args = g(&c, 3);
    let digit_targets = [
        "am_dur_default",
        "bb_dur_default",
        "bg_dur_default",
        "tx_dur_default",
        "speech_speed",
        "asterisk_pause",
        "secondary_alpha",
        "secondary_brightness",
    ];
    let method_targets = [
        "am_method_default",
        "bb_method_default",
        "bg_method_default",
        "tx_method_default",
    ];
    if digit_targets.contains(&target.as_str()) {
        let value = match py_int(args) {
            Some(n) => RglSetValue::Int(n),
            None => RglSetValue::Str(args.to_string()),
        };
        return Ok(RglSection::Set {
            target,
            value_type: "digit".to_string(),
            value,
        });
    }
    if method_targets.contains(&target.as_str()) {
        return Ok(RglSection::Set {
            target,
            value_type: "method".to_string(),
            value: RglSetValue::Method(method_parser(args)?),
        });
    }
    if target == "formula" {
        let ok = crate::model::FORMULAS.contains(&args) || args.starts_with("lambda");
        if !ok {
            return Err(format!("UnspFormula: {}", args));
        }
        return Ok(RglSection::Set {
            target,
            value_type: "function".to_string(),
            value: RglSetValue::Str(args.to_string()),
        });
    }
    if target == "inline_method_apply" {
        return Ok(RglSection::Set {
            target,
            value_type: "enumerate".to_string(),
            value: RglSetValue::Str(args.to_string()),
        });
    }
    if target == "method_protocol" {
        return Ok(RglSection::Set {
            target,
            value_type: "protocol".to_string(),
            value: RglSetValue::Str(args.to_string()),
        });
    }
    Err(format!("UnsuppSet: {}", target))
}

fn move_section(line: &str) -> Result<RglSection, String> {
    let c = re_setting()
        .captures(line)
        .ok_or_else(|| format!("UnableParse: {}", line))?;
    let target = g(&c, 2).to_string();
    let args = g(&c, 3);
    let e = re_pos_exp()
        .captures(args)
        .ok_or_else(|| format!("UnableParse: {}", args))?;
    let pos1 = value_parser(g(&e, 1))?;
    let (operator, pos2) = if g(&e, 2).is_empty() {
        (None, None)
    } else {
        (Some(g(&e, 3).to_string()), Some(value_parser(g(&e, 4))?))
    };
    Ok(RglSection::Move {
        target,
        value: RglPosValue {
            pos1,
            operator,
            pos2,
        },
    })
}

fn table_section(line: &str) -> Result<RglSection, String> {
    let c = re_setting()
        .captures(line)
        .ok_or_else(|| format!("UnableParse: {}", line))?;
    let target = g(&c, 2).to_string();
    let args = g(&c, 3).to_string();
    let parts: Vec<&str> = target.split('.').collect();
    let t = match parts.len() {
        2 => RglTableTarget {
            name: parts[0].to_string(),
            subtype: None,
            column: parts[1].to_string(),
        },
        3 => RglTableTarget {
            name: parts[0].to_string(),
            subtype: Some(parts[1].to_string()),
            column: parts[2].to_string(),
        },
        _ => return Err(format!("UnsuppSet: {}", target)),
    };
    Ok(RglSection::Table {
        target: t,
        value: args,
    })
}

fn dialog_section(line: &str) -> Result<RglSection, String> {
    let c = re_dialogue()
        .captures(line)
        .ok_or_else(|| format!("UnableDial: {}", line))?;
    Ok(RglSection::Dialog {
        charactor_set: charactor_parser(g(&c, 1))?,
        ab_method: method_parser(g(&c, 2))?,
        content: g(&c, 3).to_string(),
        tx_method: method_parser(g(&c, 4))?,
        sound_set: sound_parser(g(&c, 5))?,
    })
}

fn dice_section(line: &str) -> Result<RglSection, String> {
    let body = &line[7..];
    let args: Vec<regex::Captures> = re_dice().captures_iter(body).collect();
    if args.is_empty() {
        return Err("NoDice".to_string());
    }
    let mut set: RglMap<RglDice> = Vec::new();
    for (k, c) in args.iter().enumerate() {
        let check_raw = g(c, 3);
        let check = if check_raw == "NA" {
            None
        } else {
            Some(
                check_raw
                    .parse::<i64>()
                    .map_err(|_| format!("ParErrDice: {}", check_raw))?,
            )
        };
        set.push((
            k.to_string(),
            RglDice {
                content: g(c, 1).to_string(),
                dicemax: g(c, 2)
                    .parse::<i64>()
                    .map_err(|_| "ParErrDice".to_string())?,
                face: g(c, 4)
                    .parse::<i64>()
                    .map_err(|_| "ParErrDice".to_string())?,
                check,
            },
        ));
    }
    Ok(RglSection::Dice { dice_set: set })
}

fn hitpoint_section(line: &str) -> Result<RglSection, String> {
    let c = re_hitpoint()
        .captures(line)
        .ok_or_else(|| format!("ParErrHit: {}", line))?;
    Ok(RglSection::HitPoint {
        content: g(&c, 1).to_string(),
        hp_max: g(&c, 2)
            .parse::<i64>()
            .map_err(|_| "ParErrHit".to_string())?,
        hp_begin: g(&c, 3)
            .parse::<i64>()
            .map_err(|_| "ParErrHit".to_string())?,
        hp_end: g(&c, 4)
            .parse::<i64>()
            .map_err(|_| "ParErrHit".to_string())?,
    })
}

/// 单行 -> section（严格按原版 `parser()` 的分支顺序）
fn section_of(line: &str) -> Result<RglSection, String> {
    if line.is_empty() {
        return Ok(RglSection::Blank);
    }
    let first = line.chars().next().unwrap();
    if first == '#' {
        return Ok(RglSection::Comment {
            content: line[1..].to_string(),
        });
    }
    if first == '[' && line.contains(']') {
        return dialog_section(line);
    }
    if line.starts_with("<background>")
        || line.starts_with("<animation>")
        || line.starts_with("<bubble>")
    {
        return place_section(line);
    }
    if line.starts_with("<set:") && line.contains(">:") {
        return set_section(line);
    }
    if line.starts_with("<move:") && line.contains(">:") {
        return move_section(line);
    }
    if line.starts_with("<table:") && line.contains(">:") {
        return table_section(line);
    }
    if line.starts_with("<BGM>:") || line.starts_with("<bgm>:") {
        return Ok(RglSection::Music {
            value: line[6..].to_string(),
        });
    }
    if let Some(object) = line.strip_prefix("<clear>:") {
        return Ok(RglSection::Clear {
            object: object.to_string(),
        });
    }
    if line.starts_with("<hitpoint>:") {
        return hitpoint_section(line);
    }
    if line.starts_with("<dice>:") {
        return dice_section(line);
    }
    if let Some(rest) = line.strip_prefix("<wait>:") {
        let time = py_int(rest).ok_or_else(|| format!("InvWaitArg: {}", rest))?;
        return Ok(RglSection::Wait {
            time: time.max(0) as u64,
        });
    }
    Err(format!("UnrecLine: {}", line))
}

/// 单行解析；失败时按原版 `allowed_exception=True` 的语义产出 `Exception`。
pub fn parse_line_section(line: &str) -> RglSection {
    match section_of(line) {
        Ok(s) => s,
        Err(info) => RglSection::Exception {
            info,
            content: line.to_string(),
        },
    }
}

/// 整份剧本解析（原版：`script.rstrip('\n').split('\n')`，逐行保持行号稳定）。
pub fn parse_sections(text: &str) -> Vec<RglSection> {
    split_lines(text)
        .into_iter()
        .map(parse_line_section)
        .collect()
}

/// 原版的行切分（只去掉行尾的 `\n`，不 trim 行内空白，保留空行与 CR）。
pub fn split_lines(text: &str) -> Vec<&str> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let body = text.trim_end_matches('\n');
    if body.is_empty() {
        vec![""]
    } else {
        body.split('\n').collect()
    }
}

/// 原版 `asterisk_counter`：需要语音合成的行数（含 `{*}` 的对话行）。
pub fn asterisk_counter(sections: &[RglSection]) -> usize {
    sections
        .iter()
        .filter(|s| match s {
            RglSection::Dialog { sound_set, .. } => sound_set.iter().any(|(k, _)| k == "{*}"),
            _ => false,
        })
        .count()
}

// ============================================================================
// 反向还原：section -> RGL（原版 `RglGenLog.export()`）
// ============================================================================

/// 原版 `charactor_set` -> `名字(透明度).差分`
fn export_charactor(c: &RglCharactor) -> String {
    let mut out = c.name.clone();
    if let Some(a) = c.alpha {
        out.push_str(&format!("({})", a));
    }
    if c.subtype != "default" {
        out.push('.');
        out.push_str(&c.subtype);
    }
    out
}

/// 原版 `sound_export`
fn export_sound_set(set: &RglMap<RglSoundEntry>) -> String {
    let mut out = String::new();
    for (key, entry) in set {
        match (key.as_str(), entry) {
            (_, RglSoundEntry::Asterisk(a)) if key == "*" => {
                out.push('{');
                out.push_str(a.sound.as_deref().unwrap_or(""));
                out.push_str(";*");
                out.push_str(&py_float(a.time.unwrap_or(0.0)));
                out.push('}');
            }
            (_, RglSoundEntry::Asterisk(a)) if key == "{*}" => {
                if let Some(sp) = &a.specified_speech {
                    out.push_str(&format!("{{*{}}}", sp));
                } else if let Some(s) = &a.sound {
                    out.push_str(&format!("{{{};*}}", s));
                } else {
                    out.push_str("{*}");
                }
            }
            (_, RglSoundEntry::Eff(e)) => {
                if e.delay != 0 {
                    out.push_str(&format!("{{{};{}}}", e.sound, e.delay));
                } else {
                    out.push_str(&format!("{{{}}}", e.sound));
                }
            }
            _ => {}
        }
    }
    out
}

/// 原版 `bubble_export`
fn export_obj(obj: &RglObj) -> String {
    match obj {
        RglObj::Na(()) => "NA".to_string(),
        RglObj::Named(s) => s.clone(),
        // 原版 `anime_export` 直接拼接原始对象名（不加引号）
        RglObj::Group(g) => format!(
            "({})",
            g.iter()
                .map(|(_, v)| match v.as_str() {
                    Some(s) => s.to_string(),
                    None => export_value(v),
                })
                .collect::<Vec<_>>()
                .join(",")
        ),
        RglObj::Bubble(b) => format!(
            "{}(\"{}\",\"{}\"{})",
            b.bubble,
            b.header_text,
            b.main_text,
            b.tx_method.export()
        ),
    }
}

/// 原版 `move_export`
fn export_pos_value(v: &RglPosValue) -> String {
    match &v.operator {
        None => export_value(&v.pos1),
        Some(op) => {
            let pos2 = v.pos2.as_ref().map(export_value).unwrap_or_default();
            format!("{}{}{}", export_value(&v.pos1), op, pos2)
        }
    }
}

/// 原版 `dice_export`
fn export_dice_set(set: &RglMap<RglDice>) -> String {
    set.iter()
        .map(|(_, d)| {
            let check = d
                .check
                .map(|c| c.to_string())
                .unwrap_or_else(|| "NA".to_string());
            format!("({},{},{},{})", d.content, d.dicemax, check, d.face)
        })
        .collect::<Vec<_>>()
        .join(",")
}

/// 单个 section -> 一行 RGL。`None` 表示原版会直接跳过该行（`continue`）。
pub fn export_section(s: &RglSection) -> Option<String> {
    Some(match s {
        RglSection::Blank => String::new(),
        RglSection::Comment { content } => format!("#{}", content),
        RglSection::Dialog {
            charactor_set,
            ab_method,
            content,
            tx_method,
            sound_set,
        } => {
            let cr = charactor_set
                .iter()
                .map(|(_, c)| export_charactor(c))
                .collect::<Vec<_>>()
                .join(",");
            format!(
                "[{}]{}:{}{}{}",
                cr,
                ab_method.export(),
                content,
                tx_method.export(),
                export_sound_set(sound_set)
            )
        }
        RglSection::Background { bg_method, object } => {
            format!("<background>{}:{}", bg_method.export(), object)
        }
        RglSection::Animation { am_method, object } => {
            format!("<animation>{}:{}", am_method.export(), export_obj(object))
        }
        RglSection::Bubble { bb_method, object } => {
            format!("<bubble>{}:{}", bb_method.export(), export_obj(object))
        }
        RglSection::Set {
            target,
            value_type,
            value,
        } => {
            let v = match value_type.as_str() {
                "digit" => match value {
                    RglSetValue::Int(n) => n.to_string(),
                    RglSetValue::Str(s) => s.clone(),
                    RglSetValue::Method(m) => m.export(),
                },
                "function" | "enumerate" | "protocol" => match value {
                    RglSetValue::Str(s) => s.clone(),
                    RglSetValue::Int(n) => n.to_string(),
                    RglSetValue::Method(m) => m.export(),
                },
                "method" => match value {
                    RglSetValue::Method(m) => m.export(),
                    RglSetValue::Int(n) => n.to_string(),
                    RglSetValue::Str(s) => s.clone(),
                },
                // 原版：未知 value_type 直接 continue
                _ => return None,
            };
            format!("<set:{}>:{}", target, v)
        }
        RglSection::Move { target, value } => {
            format!("<move:{}>:{}", target, export_pos_value(value))
        }
        RglSection::Table { target, value } => match &target.subtype {
            None => format!("<table:{}.{}>:{}", target.name, target.column, value),
            Some(sub) => format!(
                "<table:{}.{}.{}>:{}",
                target.name, sub, target.column, value
            ),
        },
        // 原版固定导出小写 tag
        RglSection::Music { value } => format!("<bgm>:{}", value),
        RglSection::Clear { object } => format!("<clear>:{}", object),
        RglSection::HitPoint {
            content,
            hp_max,
            hp_begin,
            hp_end,
        } => {
            format!(
                "<hitpoint>:({},{},{},{})",
                content, hp_max, hp_begin, hp_end
            )
        }
        RglSection::Dice { dice_set } => format!("<dice>:{}", export_dice_set(dice_set)),
        RglSection::Wait { time } => format!("<wait>:{}", time),
        // 原版 export(allowed_exception=False) 对异常行输出空串
        RglSection::Exception { .. } => String::new(),
    })
}

/// 把已解析的剧本还原成 RGL 文本（等价原版 `RplGenLog.export()`，逐字符一致）。
///
/// - 有 `echo` section 的行走原版复刻逻辑；
/// - 手工构造（没有 `echo`）的 `Statement` 退回 `export::export_statement` 的兼容写法。
pub fn export_rgl(statements: &[Statement]) -> String {
    statements
        .iter()
        .map(|st| match &st.echo {
            Some(section) => export_section(section).unwrap_or_default(),
            None => crate::export::export_statement(st, false),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// 只读原版对白结尾的带引号声音标记。正文、指定发言和同名媒体引用不参与路径替换。
pub fn sound_paths(text: &str) -> Vec<crate::media::MediaPath<'_>> {
    static_re!(
        sound_file,
        r#"\{\s*(?:'([^'{};]+)'|"([^"{};]+)")\s*(?:;[^{}]*)?\}"#
    );
    // 引用必须借用原文，不能从去掉音效头的临时字符串计算路径位置。
    static_re!(sound_dialogue, r"^\[([ \w.;(),]+)\]((?:<[^<>]+>)*)\\?[:：](.+?)(<[\w=\d]+>)?(\{.+?\})?$");
    let mut paths = vec![];
    for (i, raw) in text.trim_start_matches('\u{feff}').lines().enumerate() {
        let line = raw.trim();
        let Some(cap) = re_dialogue().captures(line).or_else(|| {
            crate::syntax::sound_header(line)?;
            sound_dialogue().captures(line)
        }) else {
            continue;
        };
        let Some(tail) = cap.get(5) else { continue };
        for c in sound_file().captures_iter(tail.as_str()) {
            let value = c.get(1).or_else(|| c.get(2)).unwrap().as_str();
            let start = value.as_ptr() as usize - text.as_ptr() as usize;
            paths.push(crate::media::MediaPath {
                line: i + 1,
                name: cap.get(1).unwrap().as_str(),
                field: "sound",
                value,
                span: start..start + value.len(),
            });
        }
    }
    paths
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sec(line: &str) -> RglSection {
        parse_line_section(line)
    }

    #[test]
    fn dialog_matches_python_shape() {
        let s = sec(r#"[张安翔(60).害怕,KP]:“你好”<w2w=2>{音效;5}"#);
        match s {
            RglSection::Dialog {
                charactor_set,
                ab_method,
                content,
                tx_method,
                sound_set,
            } => {
                assert_eq!(charactor_set[0].1.name, "张安翔");
                assert_eq!(charactor_set[0].1.subtype, "害怕");
                assert_eq!(charactor_set[0].1.alpha, Some(60));
                assert_eq!(charactor_set[1].1.subtype, "default");
                assert_eq!(charactor_set[1].1.alpha, None);
                assert_eq!(
                    ab_method,
                    RglMethod {
                        method: "default".into(),
                        method_dur: RglDur::Default
                    }
                );
                assert_eq!(content, "“你好”");
                assert_eq!(
                    tx_method,
                    RglMethod {
                        method: "w2w".into(),
                        method_dur: RglDur::Frames(2)
                    }
                );
                assert_eq!(sound_set.len(), 1);
                match &sound_set[0].1 {
                    RglSoundEntry::Eff(e) => {
                        assert_eq!(e.sound, "音效");
                        assert_eq!(e.delay, 5);
                    }
                    _ => panic!("应为普通音效"),
                }
                assert_eq!(
                    export_section(&sec(r#"[张安翔(60).害怕,KP]:“你好”<w2w=2>{音效;5}"#)).unwrap(),
                    r#"[张安翔(60).害怕,KP]:“你好”<w2w=2>{音效;5}"#
                );
            }
            other => panic!("应为 dialog: {:?}", other),
        }
    }

    #[test]
    fn asterisk_and_plain_sound_keep_order() {
        let s = sec(r#"[骰子]:「检定」<all=0>{NA;*0.7}{桌上掷骰子的声音}"#);
        match s {
            RglSection::Dialog { sound_set, .. } => {
                assert_eq!(
                    sound_set
                        .iter()
                        .map(|(k, _)| k.as_str())
                        .collect::<Vec<_>>(),
                    vec!["*", "0"]
                );
                match &sound_set[0].1 {
                    RglSoundEntry::Asterisk(a) => {
                        assert_eq!(a.sound.as_deref(), Some("NA"));
                        assert_eq!(a.time, Some(0.7));
                    }
                    _ => panic!("应为星标音频"),
                }
            }
            other => panic!("{:?}", other),
        }
        // 原版 str(0.7) == '0.7'，整数值补 .0
        assert_eq!(py_float(0.7), "0.7");
        assert_eq!(py_float(5.0), "5.0");
    }

    #[test]
    fn tts_marks() {
        // 原版语义：整个正文就是一个音效框时，`(.+?)` 至少吞 1 个字符，框会被吞进 content
        match sec("[A]:{*}") {
            RglSection::Dialog {
                content, sound_set, ..
            } => {
                assert_eq!(content, "{*}");
                assert!(sound_set.is_empty());
            }
            other => panic!("{:?}", other),
        }
        match sec("[A]:你好{*}") {
            RglSection::Dialog { sound_set, .. } => {
                assert_eq!(sound_set.len(), 1);
                assert_eq!(sound_set[0].0, "{*}");
                match &sound_set[0].1 {
                    RglSoundEntry::Asterisk(a) => {
                        assert_eq!(a.sound, None);
                        assert_eq!(a.time, None);
                        assert_eq!(a.specified_speech, None);
                    }
                    _ => panic!("应为星标"),
                }
                assert_eq!(export_section(&sec("[A]:你好{*}")).unwrap(), "[A]:你好{*}");
            }
            other => panic!("{:?}", other),
        }
        // {*指定发言}
        match sec("[A]:你好{*abc}") {
            RglSection::Dialog { sound_set, .. } => match &sound_set[0].1 {
                RglSoundEntry::Asterisk(a) => {
                    assert_eq!(a.specified_speech.as_deref(), Some("abc"))
                }
                _ => panic!("应为星标"),
            },
            other => panic!("{:?}", other),
        }
        // {音效;*}：待合成
        match sec("[A]:你好{音效;*}") {
            RglSection::Dialog { sound_set, .. } => {
                assert_eq!(sound_set[0].0, "{*}");
                assert_eq!(
                    export_section(&sec("[A]:你好{音效;*}")).unwrap(),
                    "[A]:你好{音效;*}"
                );
            }
            other => panic!("{:?}", other),
        }
    }

    #[test]
    fn place_and_set_sections() {
        assert_eq!(
            sec("<background><cross=30>:机场_外部"),
            RglSection::Background {
                bg_method: RglMethod {
                    method: "cross".into(),
                    method_dur: RglDur::Frames(30)
                },
                object: "机场_外部".to_string(),
            }
        );
        match sec(r#"<bubble>:地点气泡("","清晨·机场外")"#) {
            RglSection::Bubble {
                object: RglObj::Bubble(b),
                ..
            } => {
                assert_eq!(b.bubble, "地点气泡");
                assert_eq!(b.main_text, "清晨·机场外");
            }
            other => panic!("{:?}", other),
        }
        match sec("<set:tx_method_default>:<w2w=2>") {
            RglSection::Set {
                value_type, value, ..
            } => {
                assert_eq!(value_type, "method");
                assert!(matches!(value, RglSetValue::Method(_)));
            }
            other => panic!("{:?}", other),
        }
        assert_eq!(sec("<wait>:100"), RglSection::Wait { time: 100 });
        assert!(matches!(
            sec("<dice>:(试验,100,30,21)"),
            RglSection::Dice { .. }
        ));
        assert!(matches!(
            sec("<hitpoint>:(张安翔,10,10,7)"),
            RglSection::HitPoint { .. }
        ));
        assert_eq!(
            export_section(&sec("<BGM>:stop")).unwrap(),
            "<bgm>:stop",
            "原版导出固定小写 tag"
        );
    }

    #[test]
    fn animation_group_and_move_regressions() {
        // 立绘分组：解析成有序 {"0","1"}，导出时不加引号（原版 anime_export）
        let line = "<animation><black_pass_up_major=30>:(张安翔,果汁)";
        let s = sec(line);
        match &s {
            RglSection::Animation {
                object: RglObj::Group(g),
                ..
            } => {
                assert_eq!(g[0].1.as_str(), Some("张安翔"));
                assert_eq!(g[1].1.as_str(), Some("果汁"));
            }
            other => panic!("{:?}", other),
        }
        assert_eq!(export_section(&s).unwrap(), line);

        // 位置表达式：绝对坐标
        let mv = sec("<move:FreePos_A>:(100,100)");
        match &mv {
            RglSection::Move { value, .. } => {
                assert_eq!(export_value(&value.pos1), "(100,100)");
                assert!(value.operator.is_none());
            }
            other => panic!("{:?}", other),
        }
        assert_eq!(export_section(&mv).unwrap(), "<move:FreePos_A>:(100,100)");

        // 位置表达式：下标
        let mv = sec("<move:X>:位置网格[7,3]");
        match &mv {
            RglSection::Move { value, .. } => match &value.pos1 {
                RglValue::Map(m) => {
                    assert_eq!(
                        m.iter().find(|(k, _)| k == "object").unwrap().1.as_str(),
                        Some("$位置网格")
                    );
                }
                other => panic!("{:?}", other),
            },
            other => panic!("{:?}", other),
        }
        assert_eq!(export_section(&mv).unwrap(), "<move:X>:位置网格[7,3]");

        // 加减运算
        assert_eq!(
            export_section(&sec("<move:X>:KP + (10,20)")).unwrap(),
            "<move:X>:KP+(10,20)"
        );
    }

    #[test]
    fn table_dice_hitpoint_wait() {
        assert_eq!(
            export_section(&sec("<table:张安翔.害怕.Header>:标题")).unwrap(),
            "<table:张安翔.害怕.Header>:标题"
        );
        assert_eq!(
            export_section(&sec("<dice>:(A,100,NA,21),(B,20,5,3)")).unwrap(),
            "<dice>:(A,100,NA,21),(B,20,5,3)"
        );
        assert_eq!(
            export_section(&sec("<hitpoint>:(张安翔,10,3,7)")).unwrap(),
            "<hitpoint>:(张安翔,10,3,7)"
        );
        assert_eq!(export_section(&sec("<wait>: 60")).unwrap(), "<wait>:60");
        assert_eq!(
            export_section(&sec("<clear>:聊天窗")).unwrap(),
            "<clear>:聊天窗"
        );
    }

    #[test]
    fn blank_and_comment() {
        assert_eq!(sec(""), RglSection::Blank);
        assert_eq!(
            sec("# 说明"),
            RglSection::Comment {
                content: " 说明".to_string()
            }
        );
        assert!(matches!(sec("乱写的行"), RglSection::Exception { .. }));
    }
}
