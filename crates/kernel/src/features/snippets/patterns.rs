//! 上下文判定用正则（逐条照抄原版模式）。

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

// `^\[([\w \.\(\),]+,)*`  —— `[` 后跟若干「名字,」
static_re!(re_char_open, r"^\[([\w .,()]+,)*\z");
// `^\[([\w \.\(\),]+,)*([\w ]+(\(\d+\))?)\.`  —— 差分：`[名字.`
static_re!(re_char_dot, r"^\[([\w .,()]+,)*([\w ]+(\(\d+\))?)\.\z");
// `^\[([\w \.\(\),]+,){0,2}([\w \.\(\)]+)`
static_re!(re_char_plain, r"^\[([\w .,()]+,){0,2}([\w .()]+)\z");
// `<background>(<\w+(=\d+)?>)?:`
static_re!(re_background_arg, r"^<background>(<\w+(=\d+)?>)?:\z");
// `<animation>(<\w+(=\d+)?>)?:\(?(\w+,)*`
static_re!(
    re_animation_arg,
    r"^<animation>(<\w+(=\d+)?>)?:\(?(\w+,)*\z"
);
// `<bubble>(<\w+(=\d+)?>)?:`
static_re!(re_bubble_arg, r"^<bubble>(<\w+(=\d+)?>)?:\z");
// `<(BGM|bgm)>:`
static_re!(re_bgm_arg, r"^<(BGM|bgm)>:\z");
// `^\[[\w \.\,\(\)]+\](<\w+(=\d+)?>)?:[^\\"]+`  —— 台词（可带切换效果）已有内容
static_re!(
    re_text_content,
    r#"^\[[\w .,()]+\](<\w+(=\d+)?>)?:[^\\"]+\z"#
);
// `^\[[\w \.\,\(\)]+\](<\w+(=\d+)>)?:[^\\"]+`  —— 注意此处原版没有 `?`（与上一条不同）
static_re!(
    re_text_content_noopt,
    r#"^\[[\w .,()]+\](<\w+(=\d+)>)?:[^\\"]+\z"#
);
// `\{.+\}`  —— 下游整段是音效块
static_re!(re_brace_block, r"^\{.+\}\z");
// `^\[[\w \.\,\(\)]+\](<\w+(=\d+)?>)?:[^\\"]+\{\w+;`  —— 星标音效长度待补
static_re!(
    re_text_asterisk,
    r#"^\[[\w .,()]+\](<\w+(=\d+)?>)?:[^\\"]+\{\w+;\z"#
);
// `^\[[\w \.\,\(\)]+\](<\w+(=\d+)?>)?:[^\\"]*\[`  —— 台词的富文本方括号已开
static_re!(
    re_text_rich,
    r#"^\[[\w .,()]+\](<\w+(=\d+)?>)?:[^\\"]*\[\z"#
);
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
