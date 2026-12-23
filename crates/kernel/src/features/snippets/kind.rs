//! 光标上下文类型与 `menu_key` 映射。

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
