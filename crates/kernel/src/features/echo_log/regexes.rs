//! 回声工坊 `RplGenLog` 解析用正则（与原版 `Regexs.py` 一一对应）。
//!
//! `\w` 在 Python3 与 Rust regex 中都是 Unicode 单词字符。
use regex::Regex;
use std::sync::OnceLock;

macro_rules! static_re {
    ($name:ident, $pat:expr) => {
        pub(super) fn $name() -> &'static Regex {
            static R: OnceLock<Regex> = OnceLock::new();
            R.get_or_init(|| Regex::new($pat).expect("invalid built-in regex"))
        }
    };
}

// ---- 与原版 Regexs.py 一一对应 ----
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

// ---- 只读提取声音路径用（原为 sound_paths 内的局部正则）----
static_re!(
    re_sound_file,
    r#"\{\s*(?:'([^'{};]+)'|"([^"{};]+)")\s*(?:;[^{}]*)?\}"#
);
static_re!(
    re_sound_dialogue,
    r"^\[([ \w.;(),]+)\]((?:<[^<>]+>)*)\\?[:：](.+?)(<[\w=\d]+>)?(\{.+?\})?$"
);
