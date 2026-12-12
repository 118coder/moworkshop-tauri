//! TAE 文本联想引擎（迁自原版 `core/GUI_Snippets.py`）。
//!
//! 两块职责：
//! - [`context_of`]：按光标上下文（光标前 `upstream` / 光标后 `downstream`）判定该弹出哪类联想菜单，
//!   对应原版 `RGLSnippets.parse_up_down_stream`（GUI_Snippets.py:387-505，30 个分支）。
//! - 菜单数据：行命令 / 设置项 / 效果值域 / 富文本开关 / 字号 / 颜色，
//!   对应原版 `RGLSnippets.Snippets`（GUI_Snippets.py:24-360）与 `init_snippets_options`。
//!
//! ## 与 Python 的三处语义对齐注意事项
//! 1. 原版全部用 `re.fullmatch`（首尾锚定）。这里每个模式都写成 `^...\z`，
//!    绝不用 `is_match` 的「子串匹配」语义。
//! 2. Python 的 `\w` 默认 Unicode（含中日韩），Rust `regex` 的 `\w` 同样默认 Unicode，
//!    因此模式里的 `\w` 可原样照抄。唯一残余差异：Rust 的 `\w` 还含组合附加符（Mn）
//!    与 ZWNJ/ZWJ，Python 不含；正常剧本里的角色名/媒体名不会出现这类字符。
//! 3. 原版有几处对空 `downstream` 取 `[0]`（如 `'<background>'`、`'<animation>'` 后接空串）
//!    会抛 `IndexError`；这里返回 [`ContextKind::NoMenu`]（不 panic）。见各分支注释。
//!
//! 本文件为 TAE 联想引擎的唯一实现，请勿在其它文件重复同一逻辑。

use regex::Regex;
use std::sync::OnceLock;

macro_rules! static_re {
    ($name:ident, $pat:expr) => {
        fn $name() -> &'static Regex {
            static R: OnceLock<Regex> = OnceLock::new();
            R.get_or_init(|| Regex::new($pat).expect("invalid built-in regex"))
        }
    };
}

/// 光标上下文类型。名称与原版 `init_snippets_options(type_)` 的 `type_` 一一对应，
/// 需要携带参数的（角色名 / 是否补 `.` / 是否给星标）以字段形式保留。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ContextKind {
    /// 不该弹菜单（原版分支全落空，或取值域键未知）
    NoMenu,
    /// 行类型总菜单（空行）
    Command,
    /// `[` 内补角色名。`dot` 为真时（`<table:` 路径）补 `名字.`
    Charactor { dot: bool },
    /// `角色.` 后补差分名
    Subtype { name: String, dot: bool },
    /// `角色` 后补 `.`（差分）/`,`（下一个角色），按需给出
    Dot { comma: bool, dot: bool },
    /// `<wait>:` 与各种「时长」值域
    AmDur,
    /// 文字效果时长值域
    TxDur,
    /// 语音速度值域
    Speed,
    /// 动画曲线值域
    Formula,
    /// `inline_method_apply` 值域
    Inline,
    /// `method_protocol` 值域
    Protocol,
    /// 背景切换效果
    BgMet,
    /// 立绘 / 气泡切换效果
    AbMet,
    /// 文字效果修饰
    TxMet,
    /// `<background>:` 后补背景媒体
    Background,
    /// `<animation>:` 后补立绘媒体
    Animation,
    /// `<bubble>:` 后补气泡媒体
    Bubble,
    /// `<BGM>:` 后补音乐媒体
    Bgm,
    /// 台词末尾补音效；`asterisk` 为真表示还能插入 `{*}`
    Audio { asterisk: bool },
    /// 台词末尾，音效与文字效果二选一（组合菜单）
    AudioTxMet,
    /// 台词内富文本开关
    Rich,
    /// `[fg:` / `[bg:` 后补颜色
    Color,
    /// `[fs:` 后补字号
    Fontsize,
    /// `<clear>:` 后补聊天窗对象
    Chatwindow,
    /// `<set:>:` 的键名菜单
    Set,
    /// `<move:>:` 的可移动媒体菜单
    Move,
    /// 坐标表达式后的 `+` / `-`
    MoveOperator,
    /// 坐标表达式本身
    Posexp,
    /// `<table:角色.差分.>:` 的列名
    Columns,
}

impl ContextKind {
    /// 原版 `init_snippets_options` 里的 `type_` 字符串（供 UI 层选菜单用）。
    pub fn menu_key(&self) -> &'static str {
        match self {
            ContextKind::NoMenu => "",
            ContextKind::Command => "command",
            ContextKind::Charactor { .. } => "charactor",
            ContextKind::Subtype { .. } => "subtype",
            ContextKind::Dot { .. } => "dot",
            ContextKind::AmDur => "am_dur",
            ContextKind::TxDur => "tx_dur",
            ContextKind::Speed => "speed",
            ContextKind::Formula => "formula",
            ContextKind::Inline => "inline",
            ContextKind::Protocol => "protocol",
            ContextKind::BgMet => "bg_met",
            ContextKind::AbMet => "ab_met",
            ContextKind::TxMet => "tx_met",
            ContextKind::Background => "background",
            ContextKind::Animation => "animation",
            ContextKind::Bubble => "bubble",
            ContextKind::Bgm => "bgm",
            ContextKind::Audio { .. } => "audio",
            ContextKind::AudioTxMet => "audio|tx_met",
            ContextKind::Rich => "rich",
            ContextKind::Color => "color",
            ContextKind::Fontsize => "fontsize",
            ContextKind::Chatwindow => "chatwindow",
            ContextKind::Set => "set",
            ContextKind::Move => "move",
            ContextKind::MoveOperator => "operator",
            ContextKind::Posexp => "posexp",
            ContextKind::Columns => "columns",
        }
    }
}

/* ======================= 正则（逐条照抄原版模式） ======================= */

// `^\[([\w \.\(\),]+,)*`  —— `[` 后跟若干「名字,」
static_re!(re_char_open, r"^\[([\w .,()]+,)*\z");
// `^\[([\w \.\(\),]+,)*([\w ]+(\(\d+\))?)\.`  —— 差分：`[名字.`
static_re!(re_char_dot, r"^\[([\w .,()]+,)*([\w ]+(\(\d+\))?)\.\z");
// `^\[([\w \.\(\),]+,){0,2}([\w \.\(\)]+)`
static_re!(re_char_plain, r"^\[([\w .,()]+,){0,2}([\w .()]+)\z");
// `<background>(<\w+(=\d+)?>)?:`
static_re!(re_background_arg, r"^<background>(<\w+(=\d+)?>)?:\z");
// `<animation>(<\w+(=\d+)?>)?:\(?(\w+,)*`
static_re!(re_animation_arg, r"^<animation>(<\w+(=\d+)?>)?:\(?(\w+,)*\z");
// `<bubble>(<\w+(=\d+)?>)?:`
static_re!(re_bubble_arg, r"^<bubble>(<\w+(=\d+)?>)?:\z");
// `<(BGM|bgm)>:`
static_re!(re_bgm_arg, r"^<(BGM|bgm)>:\z");
// `^\[[\w \.\,\(\)]+\](<\w+(=\d+)?>)?:[^\\"]+`  —— 台词（可带切换效果）已有内容
static_re!(re_text_content, r#"^\[[\w .,()]+\](<\w+(=\d+)?>)?:[^\\"]+\z"#);
// `^\[[\w \.\,\(\)]+\](<\w+(=\d+)>)?:[^\\"]+`  —— 注意此处原版没有 `?`（与上一条不同）
static_re!(re_text_content_noopt, r#"^\[[\w .,()]+\](<\w+(=\d+)>)?:[^\\"]+\z"#);
// `\{.+\}`  —— 下游整段是音效块
static_re!(re_brace_block, r"^\{.+\}\z");
// `^\[[\w \.\,\(\)]+\](<\w+(=\d+)?>)?:[^\\"]+\{\w+;`  —— 星标音效长度待补
static_re!(re_text_asterisk, r#"^\[[\w .,()]+\](<\w+(=\d+)?>)?:[^\\"]+\{\w+;\z"#);
// `^\[[\w \.\,\(\)]+\](<\w+(=\d+)?>)?:[^\\"]*\[`  —— 台词的富文本方括号已开
static_re!(re_text_rich, r#"^\[[\w .,()]+\](<\w+(=\d+)?>)?:[^\\"]*\[\z"#);
// `\{.*?\*.*?\}`  —— 上游是否已经写过星标
static_re!(re_has_asterisk, r"\{.*?\*.*?\}");
// `^<set:(\w+)>:`
static_re!(re_set_value, r"^<set:(\w+)>:\z");
// `^<move:(\w+)>:([^\+\-]+?)`
static_re!(re_move_plain, r"^<move:(\w+)>:([^+\-]+)\z");
// `^<move:(\w+)>:((.+) *(\+|\-) *)?`
static_re!(re_move_expr, r"^<move:(\w+)>:((.+) *(\+|\-) *)?\z");
// `<table:([\w ]+)\.`
static_re!(re_table_char, r"^<table:([\w ]+)\.\z");
// `<table:([\w ]+)\.(\w+)\.`
static_re!(re_table_col, r"^<table:([\w ]+)\.(\w+)\.\z");
// `^\[[\w \.\,\(\)]+\]`  —— 完整角色栏
static_re!(re_char_bracket, r"^\[[\w .,()]+\]\z");
// `(.+)<(\w+)=`
static_re!(re_method_open, r"^(.+)<(\w+)=\z");

/// 上下文判定：把光标前 `upstream` 与光标后 `downstream` 映射成 [`ContextKind`]。
///
/// 分支顺序与原版 `parse_up_down_stream` 完全一致（先命中的赢），
/// 注释里的行号对应 `回声工坊源码参考/core/GUI_Snippets.py`。
pub fn context_of(upstream: &str, downstream: &str) -> ContextKind {
    let up = upstream;
    let down = downstream;

    // 387-395 空行开头 → 行类型总菜单
    if up.is_empty() && down.is_empty() {
        return ContextKind::Command;
    }

    // 397 `[` 内补角色名（`[` 或 `[名字,` 收尾都算）
    if re_char_open().is_match(up) {
        return ContextKind::Charactor { dot: false };
    }

    // 400-403 `[名字.` → 差分
    if let Some(caps) = re_char_dot().captures(up) {
        let name = caps.get(2).map(|m| m.as_str()).unwrap_or("").to_string();
        return ContextKind::Subtype { name, dot: false };
    }

    // 405-417 `[名字` 后接非 `,`/`.` → 补 `.`(差分) 和 `,`(下一个角色)
    // 原版此处要求 `text_downstream != ''`，行尾时什么都不弹。
    if !down.is_empty() {
        if let Some(caps) = re_char_plain().captures(up) {
            let first = down.chars().next().unwrap_or('\0');
            if first != ',' && first != '.' {
                let comma = up.matches(',').count() < 2;
                let name = caps.get(2).map(|m| m.as_str()).unwrap_or("");
                let dot = !name.contains('.');
                return ContextKind::Dot { comma, dot };
            }
        }
    }

    // 419 `<wait>:` → 时长值域
    if up == "<wait>:" && down.is_empty() {
        return ContextKind::AmDur;
    }

    // 422-423 `<background>(<效果=>)?:` → 背景媒体
    if re_background_arg().is_match(up) && down.is_empty() {
        return ContextKind::Background;
    }

    // 424-425 `<animation>(<效果=>)?:(角色,)*` → 立绘媒体
    if re_animation_arg().is_match(up) {
        return ContextKind::Animation;
    }

    // 426-427 `<bubble>(<效果=>)?:` → 气泡媒体
    if re_bubble_arg().is_match(up) && down.is_empty() {
        return ContextKind::Bubble;
    }

    // 428-429 `<BGM>:` → 音乐媒体
    if re_bgm_arg().is_match(up) && down.is_empty() {
        return ContextKind::Bgm;
    }

    // 431-441 台词已有内容（光标在行尾）
    if re_text_content().is_match(up) && down.is_empty() {
        let last = up.chars().last().unwrap_or('\0');
        if last == '>' || last == '}' {
            // 已有切换效果/音效块：能否再插 `{*}`
            let asterisk = !re_has_asterisk().is_match(up);
            return ContextKind::Audio { asterisk };
        }
        return ContextKind::AudioTxMet;
    }

    // 442-443 上游台词已完整、下游整段是音效块 → 文字效果
    if re_text_content_noopt().is_match(up) && re_brace_block().is_match(down) {
        return ContextKind::TxMet;
    }

    // 444-445 `...{名;` 后光标在 `}` 前 → 音效时长（原版 TODO 近似处理）
    // 原版对空 down 取 [0] 会 IndexError；上面 431 分支已截住空 down，这里再兜一层。
    if re_text_asterisk().is_match(up) && down.starts_with('}') {
        return ContextKind::AmDur;
    }

    // 448-449 台词里 `[` 已开且下游以 `]` 开头 → 富文本开关
    if re_text_rich().is_match(up) && down.starts_with(']') {
        return ContextKind::Rich;
    }

    // 450-451 `[fg:` / `[bg:` → 颜色
    if (up.ends_with("[fg:") || up.ends_with("[bg:")) && down.starts_with(']') {
        return ContextKind::Color;
    }

    // 452-453 `[fs:` → 字号
    if up.ends_with("[fs:") && down.starts_with(']') {
        return ContextKind::Fontsize;
    }

    // 455-456 `<clear>:` → 聊天窗对象
    if up == "<clear>:" && down.is_empty() {
        return ContextKind::Chatwindow;
    }

    // 458-459 `<set:` + 下游 `>:` → 设置键菜单
    if up == "<set:" && down.starts_with(">:") {
        return ContextKind::Set;
    }

    // 460-479 `<set:键>:` 后 → 该键的值域
    if let Some(caps) = re_set_value().captures(up) {
        if down.is_empty() {
            let key = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            return match key {
                "am_dur_default" | "bb_dur_default" | "bg_dur_default" | "asterisk_pause"
                | "secondary_alpha" | "secondary_brightness" => ContextKind::AmDur,
                "am_method_default" | "bb_method_default" => ContextKind::AbMet,
                "bg_method_default" => ContextKind::BgMet,
                "tx_dur_default" => ContextKind::TxDur,
                "tx_method_default" => ContextKind::TxMet,
                "formula" => ContextKind::Formula,
                "inline_method_apply" => ContextKind::Inline,
                "method_protocol" => ContextKind::Protocol,
                "speech_speed" => ContextKind::Speed,
                // 未知键：原版一个分支都不进，不弹菜单
                _ => ContextKind::NoMenu,
            };
        }
    }

    // 481-482 `<move:` + 下游 `>:` → 可移动媒体
    if up == "<move:" && down.starts_with(">:") {
        return ContextKind::Move;
    }

    // 483-484 坐标表达式（不含 +/-）→ `+`/`-`
    if re_move_plain().is_match(up) && down.is_empty() {
        return ContextKind::MoveOperator;
    }

    // 485-486 坐标表达式（含 +/- 或空）→ 位置点/网格/坐标
    if re_move_expr().is_match(up) && down.is_empty() {
        return ContextKind::Posexp;
    }

    // 488-489 `<table:` → 角色名（后端补 `.`）
    if up == "<table:" && down.starts_with(">:") {
        return ContextKind::Charactor { dot: true };
    }

    // 490-492 `<table:角色.` → 差分（后端补 `.`）
    if let Some(caps) = re_table_char().captures(up) {
        if down.starts_with(">:") {
            let name = caps.get(1).map(|m| m.as_str()).unwrap_or("").to_string();
            return ContextKind::Subtype { name, dot: true };
        }
    }

    // 493-494 `<table:角色.差分.` → 自定义列
    if re_table_col().is_match(up) && down.starts_with(">:") {
        return ContextKind::Columns;
    }

    // 496-497 `<background>` + 下游 `:` → 背景切换效果
    // 原版对空 down 取 [0] 会 IndexError；这里用 starts_with 兜底为 NoMenu。
    if up == "<background>" && down.starts_with(':') {
        return ContextKind::BgMet;
    }

    // 498-499 `<animation>` / `<bubble>` / `[角色]` + 下游 `:<效果>` → 立绘/气泡切换效果
    if (up == "<animation>" || up == "<bubble>" || re_char_bracket().is_match(up))
        && down.starts_with(':')
        && down.strip_prefix(':').unwrap_or("") != "NA"
    {
        return ContextKind::AbMet;
    }

    // 500-505 `<效果=` 后（光标在 `>` 前）：w2w/l2l/all → 文字时长，其余 → 时长值域
    if down.starts_with('>') {
        if let Some(caps) = re_method_open().captures(up) {
            let method = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            return if method == "w2w" || method == "l2l" || method == "all" {
                ContextKind::TxDur
            } else {
                ContextKind::AmDur
            };
        }
    }

    // 501-505 全部落空
    ContextKind::NoMenu
}

/* ======================= 菜单数据 ======================= */

/// 一条固定的菜单项（对应原版 `Snippets` 字典里的 `[label, snippet, cpos]`）。
///
/// 原版用 `"sepN": 'sep'` 这种伪条目插入分隔线，这里折算成「上一项之后加分隔线」。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuItem {
    /// 中文标签
    pub label_zh: &'static str,
    /// 英文标签
    pub label_en: &'static str,
    /// 插入模板（原版字典的第 2 个元素）
    pub template: &'static str,
    /// 此项之后是否画分隔线
    pub sep_after: bool,
}

impl MenuItem {
    pub const fn new(label_zh: &'static str, label_en: &'static str, template: &'static str) -> Self {
        MenuItem { label_zh, label_en, template, sep_after: false }
    }
    /// 此项之后加分隔线（原版紧随其后的 `"sepN": 'sep'`）
    pub const fn sep(self) -> Self {
        MenuItem { sep_after: true, ..self }
    }
}

/// 行类型总菜单（原版 `Snippets['zh'|'en']['command']`，13 项 + 4 条分隔线）。
pub fn command_menu() -> Vec<MenuItem> {
    vec![
        MenuItem::new("对话行", "[dialog]", "[]:"),
        MenuItem::new("停顿", "<wait>", "<wait>:").sep(),
        MenuItem::new("切换背景", "<background>", "<background>:"),
        MenuItem::new("常驻立绘", "<animation>", "<animation>:()"),
        MenuItem::new("常驻气泡", "<bubble>", "<bubble>:"),
        MenuItem::new("背景音乐", "<BGM>", "<BGM>:").sep(),
        MenuItem::new("设置", "<set:__>", "<set:>:"),
        MenuItem::new("修改角色表", "<table:__>", "<table:>:"),
        MenuItem::new("移动媒体", "<move:__>", "<move:>:"),
        MenuItem::new("清空聊天窗", "<clear>", "<clear>:").sep(),
        MenuItem::new("血量动画", "<hitpoint>", "<hitpoint>:(描述,10,10,5)"),
        MenuItem::new(
            "骰子动画",
            "<dice>",
            "<dice>:(描述,100,50,75),(描述,100,50,25)",
        )
        .sep(),
        MenuItem::new("注释", "# comment", "# "),
    ]
}

/// `<set:>:` 的键菜单（原版 `Snippets[*]['set']`，15 项 + 4 条分隔线）。
pub fn setting_menu() -> Vec<MenuItem> {
    vec![
        MenuItem::new("默认切换效果-立绘", "am_method_default", "am_method_default"),
        MenuItem::new("默认切换效果-气泡", "bb_method_default", "bb_method_default"),
        MenuItem::new("默认切换效果-背景", "bg_method_default", "bg_method_default"),
        MenuItem::new("默认文字效果", "tx_method_default", "tx_method_default").sep(),
        MenuItem::new("无语音句子的播放速度", "speech_speed", "speech_speed"),
        MenuItem::new("句子的间隔时间", "asterisk_pause", "asterisk_pause"),
        MenuItem::new(
            "对话行中效果的作用对象",
            "inline_method_apply",
            "inline_method_apply",
        ),
        MenuItem::new(
            "停用默认切换效果的条件",
            "method_protocol",
            "method_protocol",
        )
        .sep(),
        MenuItem::new(
            "非发言角色的立绘透明度",
            "secondary_alpha",
            "secondary_alpha",
        ),
        MenuItem::new(
            "非发言角色的立绘亮度",
            "secondary_brightness",
            "secondary_brightness",
        )
        .sep(),
        MenuItem::new("默认切换时间-立绘", "am_dur_default", "am_dur_default"),
        MenuItem::new("默认切换时间-气泡", "bb_dur_default", "bb_dur_default"),
        MenuItem::new("默认切换时间-背景", "bg_dur_default", "bg_dur_default"),
        MenuItem::new("默认文字效果时间", "tx_dur_default", "tx_dur_default").sep(),
        MenuItem::new("动画曲线", "formula", "formula"),
    ]
}

/// 固定值域菜单的**模板**列（原版字典第 2 个元素），按 `init_snippets_options` 的 `type_` 取。
///
/// 支持的 `kind`：`am_dur` / `tx_dur` / `speed` / `formula` / `inline` / `protocol` /
/// `tx_met` / `bg_met` / `ab_met`。`ab_met` 的原版额外「（自定义）」项不在其中（无固定模板）。
pub fn value_menu(kind: &str) -> Vec<&'static str> {
    match kind {
        "am_dur" => vec!["0", "10", "20", "30", "60", "100"],
        "tx_dur" => vec!["1", "2", "3", "10", "30"],
        "speed" => vec!["220", "300", "600", "900", "1800"],
        "formula" => vec![
            "linear",
            "quadratic",
            "quadraticR",
            "sigmoid",
            "right",
            "left",
            "sincurve",
        ],
        "inline" => vec!["both", "animation", "bubble", "none"],
        "protocol" => vec!["identical", "charactor", "subtype", "none"],
        "tx_met" => vec!["<all=>", "<w2w=>", "<l2l=>", "<run=>"],
        "bg_met" => vec![
            "<replace=>",
            "<delay=>",
            "<cross=>",
            "<black=>",
            "<white=>",
            "<push=>",
            "<cover=>",
        ],
        "ab_met" => vec![
            "<replace=>",
            "<cross=>",
            "<black=>",
            "<black_pass_left_minor=>",
            "<black_leap_down_minor=>",
            "<shake_in_minor=45>",
        ],
        _ => Vec::new(),
    }
}

/// 与 [`value_menu`] 同序的双语菜单项（中文标签取自原版 `'zh'` 字典）。
pub fn value_menu_items(kind: &str) -> Vec<MenuItem> {
    let labels_zh: &[&str] = match kind {
        "am_dur" | "tx_dur" | "speed" => return plain_items(value_menu(kind)),
        "formula" => &["线性", "二次", "反二次", "正S形", "右S形", "左S形", "正弦"],
        "inline" => &["全部", "立绘", "气泡", "禁用"],
        "protocol" => &["完全一致", "同一角色", "同一差分名", "禁用"],
        "tx_met" => &["全部", "逐字", "逐行", "滚动"],
        "bg_met" => &[
            "直接替换",
            "延迟替换",
            "交叉溶解",
            "黑场",
            "白场",
            "推入",
            "覆盖",
        ],
        "ab_met" => &["直接替换", "交叉溶解", "淡入淡出", "左进右出", "上进上出", "震动*"],
        _ => return Vec::new(),
    };
    let en_names: &[&str] = match kind {
        "formula" => &["linear", "quadratic", "quadraticR", "sigmoid", "right", "left", "sincurve"],
        "inline" => &["both", "animation", "bubble", "none"],
        "protocol" => &["identical", "charactor", "subtype", "none"],
        "tx_met" => &["<all=_>", "<w2w=_>", "<l2l=_>", "<run=_>"],
        "bg_met" => &[
            "<replace=_>",
            "<delay=_>",
            "<cross=_>",
            "<black=_>",
            "<white=_>",
            "<push=_>",
            "<cover=_>",
        ],
        "ab_met" => &[
            "<replace=_>",
            "<cross=_>",
            "<black=_>",
            "<pass=_>",
            "<leap=_>",
            "<shake=_>",
        ],
        _ => &[],
    };
    let tmpl = value_menu(kind);
    tmpl.iter()
        .enumerate()
        .map(|(i, t)| {
            MenuItem::new(
                labels_zh.get(i).copied().unwrap_or(t),
                en_names.get(i).copied().unwrap_or(t),
                t,
            )
        })
        .collect()
}

fn plain_items(templates: Vec<&'static str>) -> Vec<MenuItem> {
    templates
        .into_iter()
        .map(|t| MenuItem::new(t, t, t))
        .collect()
}

/// 台词内「启用效果」富文本菜单（原版 `rich`，8 项 + 2 条分隔线）。
pub fn rich_menu() -> Vec<MenuItem> {
    vec![
        MenuItem::new("加粗", "bold", "b"),
        MenuItem::new("斜体", "italic", "i"),
        MenuItem::new("下划线", "underline", "u"),
        MenuItem::new("删除线", "strickout", "x").sep(),
        MenuItem::new("字体颜色", "foreground", "fg:"),
        MenuItem::new("底纹颜色", "background", "bg:"),
        MenuItem::new("字号", "fontsize", "fs:").sep(),
        // 中文版换行模板是 `#`，英文版是 `n`
        MenuItem::new("换行", "breakline", "#"),
    ]
}

/// 台词内「取消效果」富文本菜单（原版 `unrich`，7 项 + 1 条分隔线）。
pub fn unrich_menu() -> Vec<MenuItem> {
    vec![
        MenuItem::new("加粗", "bold", "/b"),
        MenuItem::new("斜体", "italic", "/i"),
        MenuItem::new("下划线", "underline", "/u"),
        MenuItem::new("删除线", "strickout", "/x").sep(),
        MenuItem::new("字体颜色", "foreground", "/fg"),
        MenuItem::new("底纹颜色", "background", "/bg"),
        MenuItem::new("字号", "fontsize", "/fs"),
    ]
}

/// 角色名后的 `.`(差分) / `,`(下一个角色) 补全项（原版 `dot`）。
pub fn dot_menu() -> Vec<MenuItem> {
    vec![
        MenuItem::new(".(差分)", ".(subtype)", "."),
        MenuItem::new(",(下一个)", ",(next)", ","),
    ]
}

/// `[fg:` / `[bg:` 的颜色菜单：黑、白 + 分隔线 + 取色器（取色器无固定模板）。
pub fn color_menu() -> Vec<MenuItem> {
    vec![
        MenuItem::new("黑", "Black", "#000000"),
        MenuItem::new("白", "White", "#ffffff").sep(),
        MenuItem::new("（选择颜色）", "(Choose Color)", ""),
    ]
}

/// `[fs:` 的字号取值：10..=100 步长 10（原版 `range(10,101,10)`）。
pub fn fontsize_values() -> Vec<&'static str> {
    vec![
        "10", "20", "30", "40", "50", "60", "70", "80", "90", "100",
    ]
}
