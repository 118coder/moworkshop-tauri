//! 回声工坊 `RplGenLog` 的数据模型与 serde 序列化（对齐原版 section dict）。
use serde::ser::{SerializeMap, SerializeSeq};
use serde::{Serialize, Serializer};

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
