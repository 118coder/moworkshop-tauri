//! 联想菜单数据：行命令 / 设置项 / 值域 / 富文本 / 角色标点 / 颜色 / 字号。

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
    pub const fn new(
        label_zh: &'static str,
        label_en: &'static str,
        template: &'static str,
    ) -> Self {
        MenuItem {
            label_zh,
            label_en,
            template,
            sep_after: false,
        }
    }
    /// 此项之后加分隔线（原版紧随其后的 `"sepN": 'sep'`）
    pub const fn sep(self) -> Self {
        MenuItem {
            sep_after: true,
            ..self
        }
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
        MenuItem::new(
            "默认切换效果-立绘",
            "am_method_default",
            "am_method_default",
        ),
        MenuItem::new(
            "默认切换效果-气泡",
            "bb_method_default",
            "bb_method_default",
        ),
        MenuItem::new(
            "默认切换效果-背景",
            "bg_method_default",
            "bg_method_default",
        ),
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
        "ab_met" => &[
            "直接替换",
            "交叉溶解",
            "淡入淡出",
            "左进右出",
            "上进上出",
            "震动*",
        ],
        _ => return Vec::new(),
    };
    let en_names: &[&str] = match kind {
        "formula" => &[
            "linear",
            "quadratic",
            "quadraticR",
            "sigmoid",
            "right",
            "left",
            "sincurve",
        ],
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
    vec!["10", "20", "30", "40", "50", "60", "70", "80", "90", "100"]
}
