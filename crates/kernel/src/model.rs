//! 摸工坊内核数据模型。
//! 原则：剧本是唯一事实来源；一切可调参数都是「覆盖层」，不改原文。
//! 编译产物 Timeline 同时喂给预览与导出，保证所见即所得。
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const APP_NAME: &str = "摸工坊";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// 媒体文件里**允许出现**的类型白名单，严格取自原版 `Regexs.RE_mediadef`（19 类）。
///
/// 注意这里有**两套不同的名单**，不要混淆：
/// 1. `RE_mediadef`（本常量）—— 管「文件里能写什么」，是硬枚举；
///    含 `BuiltInAnimation`（基类可实例化），**不含** `HitPoint`/`Dice`/`Prop`。
/// 2. `Script.Media_type`（20 类）—— 管「运行时能实例化什么」，含 `HitPoint`/`Dice`，
///    但它们是 `execute()` 里按 `<hitpoint>`/`<dice>` 指令**动态生成**的媒体对象，
///    用户不能手写进媒体库。
///
/// 因此：凭空增加 `Prop` / `HitPoint` / `Dice` 到文件，原版解析一律 SyntaxsError。
pub const SUPPORTED_MEDIA_TYPES: &[&str] = &[
    "Pos",
    "FreePos",
    "PosGrid",
    "BezierCurve",
    "Text",
    "StrokeText",
    "RichText",
    "HPLabel",
    "Bubble",
    "Balloon",
    "DynamicBubble",
    "ChatWindow",
    "Animation",
    "Sprite",
    "GroupedAnimation",
    "BuiltInAnimation",
    "Background",
    "BGM",
    "Audio",
];

pub const FORMULAS: &[&str] = &[
    "linear",
    "quadratic",
    "quadraticR",
    "sigmoid",
    "right",
    "left",
    "sincurve",
];

// 图层/zorder 的纯领域规则已迁移到 `crate::domain::layers`；
// 这里显式重导出以保持 `moworkshop_kernel::model::*` 公共路径与既有调用方不变。
// 契约摘要（真值实现见 `domain/layers.rs`）：
// - `ECHO_DEFAULT_ZORDER: &[&str] = &["BG2", "BG1", "Am3", "Am2", "Am1", "AmS", "Bb", "BbS"]`
// - `MAX_DYNAMIC_CHARACTERS: usize = 10`、`MAX_PERSISTENT_SPRITES: usize = 8`、`MAX_PERSISTENT_BUBBLES: usize = 8`
// - `pub fn effective_zorder` 负责把旧 `AmS`/`BbS` 展开成 `AmS1`…`AmS8` / `BbS1`…`BbS8` 并补齐 `Am4`…`Am10`。
pub use crate::domain::layers::{
    dynamic_actor_layer, echo_default_zorder, effective_zorder, normalize_zorder,
    persistent_actor_layer, persistent_bubble_layer, ECHO_DEFAULT_ZORDER,
    MAX_DYNAMIC_CHARACTERS, MAX_PERSISTENT_BUBBLES, MAX_PERSISTENT_SPRITES,
};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub width: u32,
    pub height: u32,
    pub frame_rate: u32,
    #[serde(default = "echo_default_zorder")]
    pub zorder: Vec<String>,
}

impl Config {
    /// 归一后的工程配置（空/缺省的 `zorder` 补成回声默认）。
    pub fn normalized(&self) -> Self {
        Self {
            width: self.width.max(1),
            height: self.height.max(1),
            frame_rate: self.frame_rate.max(1),
            zorder: normalize_zorder(&self.zorder),
        }
    }
}

impl Default for Config {
    fn default() -> Self {
        Self {
            width: 1920,
            height: 1080,
            frame_rate: 30,
            zorder: echo_default_zorder(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectMeta {
    pub name: String,
    pub describe: String,
    pub author: String,
    pub cover: String,
    pub licence: String,
    /// 视觉风格包 id：ink / noir / dawn / neon / paper / mono
    pub look: String,
}

impl Default for ProjectMeta {
    fn default() -> Self {
        Self {
            name: "未命名工程".into(),
            describe: String::new(),
            author: String::new(),
            cover: String::new(),
            licence: "CC BY-NC-SA".into(),
            look: "ink".into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaObject {
    pub name: String,
    #[serde(rename = "type")]
    pub media_type: String,
    /// 参数名 -> JSON 值。保留原语法的字面量类型与**写入顺序**
    /// （serde_json 已开 preserve_order，底层 IndexMap）。
    pub args: serde_json::Map<String, serde_json::Value>,
}

impl MediaObject {
    pub fn s(&self, key: &str) -> Option<&str> {
        self.args.get(key).and_then(|v| v.as_str())
    }
    pub fn i(&self, key: &str) -> Option<i64> {
        self.args.get(key).and_then(|v| v.as_i64())
    }
    pub fn f(&self, key: &str) -> Option<f64> {
        self.args.get(key).and_then(|v| v.as_f64())
    }
    pub fn pair(&self, key: &str) -> Option<(f64, f64)> {
        let a = self.args.get(key)?.as_array()?;
        Some((a.first()?.as_f64()?, a.get(1)?.as_f64()?))
    }
    /// Position = pos 或 position，兼容两种写法
    pub fn pos(&self) -> Option<(f64, f64)> {
        self.pair("pos").or_else(|| self.pair("position"))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharRow {
    pub name: String,
    pub subtype: String,
    pub fields: BTreeMap<String, String>,
}

impl CharRow {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.fields.get(key).map(|s| s.as_str())
    }
    pub fn key(&self) -> String {
        format!("{}.{}", self.name, self.subtype)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterTable {
    pub columns: Vec<String>,
    pub rows: Vec<CharRow>,
    pub custom: Vec<String>,
    pub header: String,
}

impl Default for CharacterTable {
    fn default() -> Self {
        Self {
            columns: [
                "Name",
                "Subtype",
                "Animation",
                "Bubble",
                "Voice",
                "SpeechRate",
                "PitchRate",
                "Header",
                "HitPoint",
            ]
            .into_iter()
            .map(String::from)
            .collect(),
            rows: vec![],
            custom: vec![],
            header: "Name".into(),
        }
    }
}

impl CharacterTable {
    pub fn get_char(&self, name: &str, subtype: Option<&str>) -> Option<&CharRow> {
        let sub = subtype.unwrap_or("default");
        self.rows
            .iter()
            .find(|r| r.name == name && r.subtype == sub)
            .or_else(|| {
                self.rows
                    .iter()
                    .find(|r| r.name == name && r.subtype == "default")
            })
            .or_else(|| self.rows.iter().find(|r| r.name == name))
    }
    /// 该角色所有可用差分
    pub fn variants(&self, name: &str) -> Vec<String> {
        self.rows
            .iter()
            .filter(|r| r.name == name)
            .map(|r| r.subtype.clone())
            .collect()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MethodSpec {
    pub method: String,
    pub duration: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterRef {
    pub name: String,
    pub subtype: Option<String>,
    pub alpha: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundRef {
    pub name: String,
    pub delay: Option<u64>,
    pub asterisk: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiceItem {
    pub label: String,
    pub faces: u64,
    pub difficulty: Option<u64>,
    pub points: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PosExpr {
    Name(String),
    Grid(String, usize, usize),
    Tuple(i64, i64),
    /// 回声工坊的绝对坐标写法 [x,y]（可为负）
    Bracket(i64, i64),
    Binary(Box<PosExpr>, PosOp, Box<PosExpr>),
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum PosOp {
    Add,
    Sub,
}

impl PosExpr {
    pub fn eval<F>(&self, resolve: &F) -> Option<(i64, i64)>
    where
        F: Fn(&str, Option<(usize, usize)>) -> Option<(i64, i64)>,
    {
        match self {
            PosExpr::Tuple(x, y) => Some((*x, *y)),
            PosExpr::Bracket(x, y) => Some((*x, *y)),
            PosExpr::Name(n) => resolve(n, None),
            PosExpr::Grid(n, r, c) => resolve(n, Some((*r, *c))),
            PosExpr::Binary(a, op, b) => {
                let (ax, ay) = a.eval(resolve)?;
                let (bx, by) = b.eval(resolve)?;
                match op {
                    PosOp::Add => Some((ax + bx, ay + by)),
                    PosOp::Sub => Some((ax - bx, ay - by)),
                }
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingValue {
    pub value_type: SettingValueType,
    pub value: serde_json::Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SettingValueType {
    Method,
    Digit,
    Float,
    Function,
    Text,
}

impl SettingValue {
    pub fn method(m: MethodSpec) -> Self {
        Self {
            value_type: SettingValueType::Method,
            value: serde_json::to_value(m).unwrap_or_default(),
        }
    }
    pub fn text(t: impl Into<String>) -> Self {
        Self {
            value_type: SettingValueType::Text,
            value: serde_json::Value::String(t.into()),
        }
    }
    pub fn as_text(&self) -> String {
        match &self.value {
            serde_json::Value::String(s) => s.clone(),
            other => other.to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaceKind {
    Background,
    Animation,
    Bubble,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InlineBubble {
    pub name: String,
    pub header: String,
    pub main: String,
    pub text_effect: Option<MethodSpec>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SectionMark {
    Start,
    End,
    Ref,
    Plain,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum StatementKind {
    Blank,
    Comment {
        text: String,
        section: Option<SectionMark>,
    },
    Dialog {
        characters: Vec<CharacterRef>,
        inline_method: Option<MethodSpec>,
        text: String,
        text_effect: Option<MethodSpec>,
        sounds: Vec<SoundRef>,
    },
    Place {
        what: PlaceKind,
        method: Option<MethodSpec>,
        target: String,
        bubble: Option<InlineBubble>,
    },
    Set {
        target: String,
        value: SettingValue,
    },
    Move {
        target: String,
        expr: PosExpr,
    },
    Table {
        target: String,
        value: String,
    },
    Music {
        target: String,
    },
    Clear {
        target: String,
    },
    HitPoint {
        character: String,
        max: i64,
        current: i64,
        delta: i64,
    },
    Dice {
        items: Vec<DiceItem>,
    },
    Wait {
        frames: u64,
    },
    /// 摸工坊统一特效动作解析后展开出的内部扩展标签（fx / camera / particle / video 等），
    /// 以及 at / perf / compose / interactive；对外脚本只写统一新语法。
    Extension {
        name: String,
        body: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Statement {
    pub line: usize,
    pub raw: String,
    pub kind: StatementKind,
    /// 回声工坊原版 `RplGenLog.parser()` 的 section dict（逐字段保真）。
    /// 由解析器写入，用于与 Python 原版 parity 以及 `echo_log::export_rgl` 的逐字符还原；
    /// 反序列化时忽略（剧本原文才是事实来源，重新解析即可得到）。
    #[serde(default, skip_deserializing)]
    pub echo: Option<crate::echo_log::RglSection>,
}

impl Statement {
    pub fn type_name(&self) -> &'static str {
        match &self.kind {
            StatementKind::Blank => "blank",
            StatementKind::Comment { .. } => "comment",
            StatementKind::Dialog { .. } => "dialog",
            StatementKind::Place { .. } => "place",
            StatementKind::Set { .. } => "set",
            StatementKind::Move { .. } => "move",
            StatementKind::Table { .. } => "table",
            StatementKind::Music { .. } => "music",
            StatementKind::Clear { .. } => "clear",
            StatementKind::HitPoint { .. } => "hitpoint",
            StatementKind::Dice { .. } => "dice",
            StatementKind::Wait { .. } => "wait",
            StatementKind::Extension { .. } => "extension",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSource {
    pub rgl: Option<String>,
    pub media: Option<String>,
    pub chars: Option<String>,
    pub template: Option<String>,
    pub root: Option<String>,
}

// ---------------- 覆盖层（界面可调，不污染剧本） ----------------

/// 时间轴打标：只用于快速跳转到指定帧，不影响剧本编译和画面。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TimelineMarker {
    pub id: String,
    pub frame: u64,
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Overrides {
    pub global: GlobalOverride,
    /// 以源文件行号为键；界面编辑时同步迁移。
    pub lines: BTreeMap<String, LineOverride>,
    /// 无法自动判定重复对白身份时暂存的覆盖数据，防止错绑。
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub line_conflicts: Vec<LineIdentityConflict>,
    /// 时间轴标记（帧位置 + 名称 + 颜色），随工程保存。
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub markers: Vec<TimelineMarker>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GlobalOverride {
    /// 原生工程使用每分钟字数。未记录时保持旧工程的作者标记规则。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub echo_timing: Option<bool>,
    pub master_volume: f64,
    pub bgm_volume: f64,
    pub speed_scale: f64,
    pub auto_hold: u64,
    pub subtitles: bool,
    pub safe_area: bool,
}

impl Default for GlobalOverride {
    fn default() -> Self {
        Self {
            echo_timing: None,
            master_volume: 0.8,
            bgm_volume: 0.55,
            speed_scale: 1.0,
            // 回声工坊没有额外句末停留；默认 0 保持时间轴逐帧对齐。
            auto_hold: 0,
            subtitles: false,
            safe_area: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LineOverride {
    /// Stable line identity, migrated together with this line override.
    pub id: Option<String>,
    /// Single-line fade, anchored to dialogue start and scoped to speakers.
    pub fade: Option<LineFadeSpec>,
    pub duration: Option<u64>,
    pub method: Option<String>,
    pub method_frames: Option<u64>,
    pub bubble: Option<String>,
    pub alpha: Option<u32>,
    pub text_speed: Option<f64>,
    pub note: Option<String>,
    pub hidden: bool,
    pub fx: Vec<FxSpec>,
    pub camera: Option<CameraSpec>,
    pub music: Option<String>,
    pub volume: Option<f64>,
    /// 专业模式：脱离轨道的水平偏移（帧），0 = 未脱离
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct OpacityKey {
    pub t: u64,
    pub o: u8,
    pub e: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LineFadeSpec {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub keys: Vec<OpacityKey>,
    pub frames: u64,
    pub anchor: String,
    pub target: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LineIdentityConflict {
    pub id: String,
    pub source_line: usize,
    pub raw: String,
    pub override_data: LineOverride,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FxSpec {
    pub kind: String,
    #[serde(default = "one")]
    pub amount: f64,
    pub color: Option<String>,
}

fn one() -> f64 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CameraSpec {
    pub push: f64,
    pub shake: f64,
    pub pan_x: f64,
    pub pan_y: f64,
    pub focus: f64,
    pub grade: Option<String>,
}

/// 前端提交的完整文档（剧本 + 配套表 + 覆盖层）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectDoc {
    pub meta: ProjectMeta,
    pub config: Config,
    pub rgl: String,
    pub media: String,
    pub chars: String,
    pub overrides: Overrides,
    /// 角色 -> 差分 -> 立绘资源键（如 liu-normal）
    pub portraits: BTreeMap<String, BTreeMap<String, String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub meta: ProjectMeta,
    pub config: Config,
    pub media: Vec<MediaObject>,
    pub characters: CharacterTable,
    pub script: Vec<Statement>,
    pub source: ProjectSource,
    pub overrides: Overrides,
    pub portraits: BTreeMap<String, BTreeMap<String, String>>,
}

// ---------------- 场景（编译后的画面状态） ----------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Scene {
    pub background: Option<BackgroundState>,
    pub sprites: Vec<SpriteState>,
    pub bubbles: Vec<BubbleState>,
    pub props: Vec<PropState>,
    pub music: Option<String>,
    pub sfx: Vec<String>,
    pub camera: CameraState,
    pub weather: WeatherState,
    pub grade: String,
    pub flash: f64,
    /// 一次性震屏强度（像素），按段衰减
    pub shake: f64,
    pub glitch: f64,
    pub dim: f64,
    pub vignette: f64,
    pub hp: BTreeMap<String, HpState>,
    pub dice: Option<DiceState>,
    pub title: Option<String>,
    pub style: String,
    /// 闪光的颜色（`#rrggbb`）；空 = 默认的暖白
    pub flash_color: String,
    /// 持续生效的画面滤镜（老电影、色差、泛光……），0 = 关
    pub lens: LensState,
    /// 幕布的静止状态；合上 / 打开的动画过程见时间轴的 cues
    pub curtain: CurtainState,
    /// 标题文字的样式（动画、颜色、字号、位置）
    pub title_fx: TitleFx,
    /// 滤镜各自的详细参数（颗粒、划痕、光圈……），前端按名字取
    pub lens_params: BTreeMap<String, String>,
    /// 瞬时特效的附加参数（震屏方向、闪电次数……）
    pub fx_params: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LensState {
    pub film: f64,
    pub ca: f64,
    pub bloom: f64,
    pub blur: f64,
    pub mono: f64,
    pub invert: f64,
    pub pixel: f64,
    /// 上下黑边的高度（像素）
    pub bars: f64,
    pub speed: f64,
    /// 速度线方向： radial 集中线 / up / left / right
    pub speed_dir: String,
    pub godray: f64,
    pub bgblur: f64,
    pub scan: f64,
    pub mask: f64,
    pub mask_x: f64,
    pub mask_y: f64,
    pub mask_r: f64,
    pub mask_soft: f64,
    /// 聚光蒙层跟着哪个角色（空 = 用 mask_x / mask_y）
    pub mask_target: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CurtainState {
    pub closed: bool,
    /// full 淡入淡出 / bars 上下降下 / side 左右合拢 / frame 四周收拢 / eye 眼帘
    pub mode: String,
    pub color: String,
    /// 打开后留在画面边上的黑边（像素）
    pub size: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TitleFx {
    /// 带样式 = true；false 时沿用最早的居中大标题
    pub styled: bool,
    /// fade / typewriter / pop / slide / shake / wave / flash
    pub anim: String,
    pub color: String,
    pub size: f64,
    pub x: f64,
    pub y: f64,
    pub align: String,
    /// plain / shadow / stroke / box
    pub style: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BackgroundState {
    pub name: String,
    /// 资源键：bg:street / image:xxx / 空
    pub key: String,
    pub method: String,
    /// 背景图在舞台上的左上角坐标（回声 Background.pos）
    #[serde(default)]
    pub pos: Option<(f64, f64)>,
    /// 背景图缩放（回声 Background.scale，纯色/透明底固定为 1）
    #[serde(default = "default_scale_one")]
    pub scale: f64,
}

fn default_scale_one() -> f64 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PortraitSwitch {
    pub frame: u64,
    pub subtype: String,
    pub portrait: String,
}

fn default_seat_scale() -> f64 {
    1.0
}

fn is_default_seat_scale(v: &f64) -> bool {
    (*v - 1.0).abs() < 1e-6
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct InteractiveSpriteMeta {
    pub role: String,
    pub side: String,
    pub weaken: String,
    pub weaken_rate: f64,
    pub back_dx: f64,
    pub down_dy: f64,
    pub enter_start: u64,
    pub enter_dur: u64,
    pub enter_dx: f64,
    pub state_start: u64,
    pub state_dur: u64,
    pub was_active: bool,
    pub exit_start: u64,
    pub exit_dur: u64,
    pub exit_dx: f64,
    #[serde(default = "default_seat_scale", skip_serializing_if = "is_default_seat_scale")]
    pub seat_scale: f64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub switches: Vec<PortraitSwitch>,
}

impl Default for InteractiveSpriteMeta {
    fn default() -> Self {
        Self {
            role: String::new(),
            side: String::new(),
            weaken: String::new(),
            weaken_rate: 0.0,
            back_dx: 0.0,
            down_dy: 0.0,
            enter_start: 0,
            enter_dur: 0,
            enter_dx: 0.0,
            state_start: 0,
            state_dur: 0,
            was_active: false,
            exit_start: 0,
            exit_dur: 0,
            exit_dx: 0.0,
            seat_scale: 1.0,
            switches: Vec::new(),
        }
    }
}

/// 立绘位置过渡：从 `(x + dx, y + dy)` 用 `dur` 帧缓动滑到本段 `(x, y)`。
/// 用于互动模式开启/关闭时在普通站位与座位之间滑动，不改变普通/互动段的语义。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SpriteSlide {
    pub start: u64,
    pub dur: u64,
    pub dx: f64,
    pub dy: f64,
}

fn default_bright() -> f64 {
    100.0
}
fn is_default_bright(v: &f64) -> bool {
    (*v - 100.0).abs() < 1e-6
}
fn default_one_f64() -> f64 {
    1.0
}
fn is_default_one_f64(v: &f64) -> bool {
    (*v - 1.0).abs() < 1e-6
}
fn is_zero_usize(v: &usize) -> bool {
    *v == 0
}
fn is_zero_f64(v: &f64) -> bool {
    v.abs() < 1e-9
}

/// Sprite 精灵立绘的眨眼与口型音量同步元数据。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SpriteAnimMeta {
    pub eye: String,
    pub mouth: String,
    pub tick: u32,
    pub blink_mean: f64,
    pub blink_std: f64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub voice_asset: String,
    #[serde(default)]
    pub voice_delay: u64,
}

/// 贝塞尔曲线按帧预采样轨迹点。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CurveTrack {
    pub start_frame: u64,
    pub points: Vec<(i64, i64)>,
}

/// GroupedAnimation 或多立绘并置的子图层定义（按写入顺序从下往上叠画）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SpriteLayer {
    pub name: String,
    pub portrait: String,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub fit: String,
}

/// HPLabel 贴图样式参数（用于气泡主文本 / 头文本中的 `d1/d2` 图文血条）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HpLabelStyle {
    pub fg_path: String,
    pub bg_path: String,
    pub marker: String,
    pub align: String,
    pub width: f64,
    pub repeat: f64,
    pub font_size: f64,
    pub color: String,
}

/// Balloon 多头文本或普通气泡的单槽位头文本配置。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BubbleHeaderSlot {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub rotate: f64,
    pub align: String,
    pub font_size: f64,
    #[serde(default, skip_serializing_if = "is_zero_usize")]
    pub line_limit: usize,
    pub color: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub target: String,
    /// 头文本自定义字体文件（来自 Header_Text 的 fontfile）
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub font: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hp_style: Option<HpLabelStyle>,
    #[serde(default)]
    pub text_style: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SpriteState {
    pub persistent: bool,
    pub name: String,
    pub slot: usize,
    /// 图层槽位：对话立绘 `Am1`…`Am10`，`<animation>` 常驻立绘 `AmS1`…`AmS8`。
    /// 内核编译时统一写入，前端按 `config.zorder` 逐槽位叠放，不再按整组猜顺序。
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub layer: String,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    /// natural = 原图像素 × scale，左上角定位（回声工坊语义）
    /// height = 按 1000 高度归一化，底部中心定位（摸工坊内置素材语义）
    pub fit: String,
    pub alpha: f64,
    /// 百分比亮度（100 = 原图；由 `<set:secondary_brightness>` 控制次要立绘暗度）
    #[serde(default = "default_bright", skip_serializing_if = "is_default_bright")]
    pub brightness: f64,
    pub primary: bool,
    pub portrait: String,
    pub expression: String,
    pub anchor: String,
    pub color: String,
    #[serde(default)]
    pub mirror: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interactive: Option<InteractiveSpriteMeta>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slide: Option<SpriteSlide>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sprite_meta: Option<SpriteAnimMeta>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curve_path: Option<CurveTrack>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layers: Vec<SpriteLayer>,
}

impl Default for SpriteState {
    fn default() -> Self {
        Self {
            persistent: false,
            name: String::new(),
            slot: 0,
            layer: String::new(),
            x: 0.0,
            y: 0.0,
            scale: 1.0,
            fit: String::new(),
            alpha: 0.0,
            brightness: 100.0,
            primary: false,
            portrait: String::new(),
            expression: String::new(),
            anchor: String::new(),
            color: String::new(),
            mirror: false,
            interactive: None,
            slide: None,
            sprite_meta: None,
            curve_path: None,
            layers: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BubbleState {
    pub persistent: bool,
    /// 常驻气泡槽位下标（0 -> `BbS1` … 7 -> `BbS8`）；对话气泡恒为 0。
    #[serde(default)]
    pub slot: usize,
    /// 图层槽位：对话气泡 `Bb`，`<bubble>` 常驻气泡 `BbS1`…`BbS8`。
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub layer: String,
    pub start_frame: u64,
    pub media: String,
    /// 气泡底图绝对路径（回声工坊的整图对话窗）。空 = 用程序绘制。
    pub image: String,
    pub image_scale: f64,
    pub text_x: f64,
    pub text_y: f64,
    pub header_x: f64,
    pub header_y: f64,
    pub line_distance: f64,
    pub header_font_size: f64,
    pub header_color: String,
    pub header: String,
    pub text: String,
    pub spans: Vec<crate::richtext::TextSpan>,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub font_size: f64,
    pub line_limit: usize,
    pub shape: String,
    pub tail: String,
    pub align: String,
    pub alpha: f64,
    pub effect: String,
    /// 逐字间隔（帧）
    pub effect_frames: u64,
    /// w2w 逐字显示前的等待帧数（Echo：asterisk_pause/2）
    #[serde(default)]
    pub effect_delay: u64,
    pub speed: f64,
    pub color: String,
    pub text_color: String,
    pub name_plate: bool,
    /// 是否为旁白字幕条
    pub caption: bool,
    /// 聊天窗历史快照下标。历史本体放在 timeline.chat_windows，
    /// 每个画面段只带这个编号，避免逐段复制整段聊天。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat_history: Option<usize>,
    /// DynamicBubble 九宫格拉伸/平铺参数
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_dynamic: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mt_end: Option<(f64, f64)>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub fill_mode: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub fit_axis: String,
    /// Balloon 多头文本配置列表
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub headers: Vec<BubbleHeaderSlot>,
    /// Main_Text 为 HPLabel 时的图文血条配置
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub main_hp_style: Option<HpLabelStyle>,
    /// RichText 图文替换字典（key -> path）及缩放倍率
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub glyphs: BTreeMap<String, String>,
    #[serde(
        default = "default_one_f64",
        skip_serializing_if = "is_default_one_f64"
    )]
    pub glyph_scale: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curve_path: Option<CurveTrack>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub vertical_align: String,
    #[serde(default, skip_serializing_if = "is_zero_f64")]
    pub line_num_est: f64,
    #[serde(default, skip_serializing_if = "is_zero_f64")]
    pub text_rotate: f64,
    /// 主文本自定义字体文件（来自 Main_Text 的 fontfile）
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub font: String,
    /// 主文本为 RichText（回声自动换行只按单行字数截断，不做纯文本的标点避头尾）
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_rich_text: bool,
    #[serde(default)]
    pub text_style: serde_json::Value,
}

impl Default for BubbleState {
    fn default() -> Self {
        Self {
            text_style: serde_json::Value::Null,
            font: String::new(),
            is_rich_text: false,
            persistent: false,
            slot: 0,
            layer: String::new(),
            start_frame: 0,
            media: String::new(),
            image: String::new(),
            image_scale: 1.0,
            text_x: 0.0,
            text_y: 0.0,
            header_x: 0.0,
            header_y: 0.0,
            line_distance: 1.2,
            header_font_size: 24.0,
            header_color: String::new(),
            header: String::new(),
            text: String::new(),
            spans: Vec::new(),
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            font_size: 34.0,
            line_limit: 0,
            shape: String::new(),
            tail: String::new(),
            align: String::new(),
            alpha: 100.0,
            effect: String::new(),
            effect_frames: 0,
            effect_delay: 0,
            speed: 220.0,
            color: String::new(),
            text_color: String::new(),
            name_plate: false,
            caption: false,
            chat_history: None,
            is_dynamic: false,
            mt_end: None,
            fill_mode: String::new(),
            fit_axis: String::new(),
            headers: Vec::new(),
            main_hp_style: None,
            glyphs: BTreeMap::new(),
            glyph_scale: 1.0,
            curve_path: None,
            vertical_align: String::new(),
            line_num_est: 0.0,
            text_rotate: 0.0,
        }
    }
}

/// 聊天窗中的一条消息。子气泡仍复用 BubbleState 的完整几何与文本字段。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ChatEntryState {
    /// 子气泡键，例如“白”“红”。它不参与显示，只用于校验和清空。
    pub key: String,
    /// left / right
    pub align: String,
    /// 与这条消息同侧的小头像（Animation 的图片键），空 = 无头像。
    pub animation: String,
    pub bubble: BubbleState,
}

/// 某一帧可见的一份聊天窗历史。编译器只在追加或清空时生成新快照，
/// 画面段仅保存下标，所以连续播放和直接跳帧都能复用同一份可复现状态。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ChatWindowState {
    pub window: String,
    /// 母窗底图绝对路径。空 = 画内置聊天窗底框。
    pub image: String,
    pub image_scale: f64,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// 子气泡内容区（绝对坐标）。
    pub content_x: f64,
    pub content_y: f64,
    pub content_w: f64,
    pub content_h: f64,
    pub am_left: f64,
    pub am_right: f64,
    pub sub_distance: f64,
    /// 旧消息在前、新消息在后。
    pub messages: Vec<ChatEntryState>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PropState {
    pub name: String,
    pub key: String,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub alpha: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CameraState {
    pub push: f64,
    pub shake: f64,
    pub pan_x: f64,
    pub pan_y: f64,
    pub focus: f64,
    pub grade: String,
    /// 镜头倾斜角度（度），正 = 顺时针
    pub rot: f64,
    /// 手持晃动的幅度（像素），0 = 关
    pub handheld: f64,
    pub handheld_period: f64,
    /// 呼吸缩放的幅度（比例），0 = 关
    pub pulse: f64,
    pub pulse_period: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WeatherState {
    pub rain: f64,
    pub snow: f64,
    pub fog: f64,
    pub dust: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HpState {
    pub start: u64,
    pub end: u64,
    pub begin: i64,
    pub finish: i64,
    pub max: i64,
    pub current: i64,
    pub delta: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DiceState {
    pub start: u64,
    pub end: u64,
    pub items: Vec<DiceRoll>,
    pub rolled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DiceRoll {
    pub label: String,
    pub faces: u64,
    pub target: Option<u64>,
    pub points: u64,
    pub roll: u64,
    pub level: String,
    pub success: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Transition {
    pub method: String,
    pub frames: u64,
    pub formula: String,
    pub alpha_mode: String,
    pub motion: String,
    pub direction: f64,
    pub scale: f64,
    pub cut: String,
    /// 摸工坊扩展转场的种类（22 种之一）；空 = 沿用 method 的叠化
    pub effect: String,
    /// 扩展转场的方向： left / right / up / down
    pub dir: String,
    /// 扩展转场用的颜色（黑场 / 白场 / 推移的底色）
    pub color: String,
}

/// 演出事件：在时间轴上某一刻发生、持续若干帧的效果（镜头补间、粒子、幕布、视频……）。
/// 前端只按「此刻有哪些事件在进行、走到百分之几」来画，不含任何效果逻辑。
impl Transition {
    /// 是否为未设置的默认转场（新建字段缺省/旧 JSON 回退用）。
    pub fn is_unset(&self) -> bool {
        self.method.is_empty()
            && self.frames == 0
            && self.formula.is_empty()
            && self.alpha_mode.is_empty()
            && self.motion.is_empty()
            && self.direction == 0.0
            && self.scale == 0.0
            && self.cut.is_empty()
            && self.effect.is_empty()
            && self.dir.is_empty()
            && self.color.is_empty()
    }
}

/// Echo `place_anime_execute` / `place_bubble_execute`：放置行不占时间，
/// 切换方法作用于「放置之后、下一次同层放置之前」的整个常驻区间。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PlacementTransition {
    /// 放置行声明的切换方法（AmS / BbS 层各自独立）
    pub transition: Transition,
    /// 常驻区间起始绝对帧（放置锚点之后第一个占时间的画面段）
    pub start: u64,
    /// 常驻区间结束绝对帧（下一次同层放置或时间轴终点）
    pub end: u64,
    /// 放置目标名（NA 不产生区间）
    pub target: String,
    /// 常驻槽位下标（与 Scene.sprites/bubbles 的 slot 对应）
    pub slot: usize,
}

/// Echo `MotionMethod.cross_check/cross_mark`：相邻两句对白同为 `cross` 且时长/切入切出匹配时，
/// 交叉溶解覆盖 [center-frames, center+frames)：
/// 前半段旧 -> 新（`"old -> new"`），后半段新 <- 旧（`"new <- old"`）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CrossTransition {
    /// `"from"` = 旧画面一侧；`"to"` = 新画面一侧
    pub role: String,
    /// 新段起点（交叉中心帧）
    pub center: u64,
    pub start: u64,
    pub end: u64,
    /// 交叉半宽（Echo method_dur）
    pub frames: u64,
    /// 另一侧画面段在 `Timeline.segments` 中的下标
    pub partner: usize,
    /// 新段的切换方法（Echo cross_mark 使用本小节 method）
    pub transition: Transition,
}

impl CrossTransition {
    /// 该帧在 Echo 时间轴里使用的交叉标记：前半 `->`，后半 `<-`。
    pub fn marker_at(&self, frame: u64) -> &'static str {
        if frame < self.center {
            "->"
        } else {
            "<-"
        }
    }
}

/// 时间轴音频事件（SE / Voice / BGM）。
/// 对齐 Echo ScriptParser 音频列：普通音效延迟 `min(delay, duration-1)`，
/// 星标语音延迟 `int(asterisk_pause/2)`；媒体名归 SE，路径/`@` 归 Voice。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AudioEvent {
    pub name: String,
    /// Echo 音频列：`se` / `voice` / `bgm`
    pub kind: String,
    /// 相对所属剧本行起点的帧偏移（BGM 恒为 0）
    pub delay: u64,
    /// 绝对时间轴帧号
    pub frame: u64,
    /// 是否作为语音/星标对白（驱动 TTS 抑制、口型同步和导出语音轨）
    pub voice: bool,
    /// 星标时长（秒），仅 `{...;*N}` 形式有值
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asterisk: Option<f64>,
    /// 所属剧本行号（1 起）
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Cue {
    /// 效果目录里的编号，如 camera.push
    pub id: String,
    pub line: usize,
    pub start: u64,
    /// 持续帧数
    pub frames: u64,
    /// camera / curtain / particle / act / fx / video
    pub kind: String,
    /// 作用的角色名（空 = 不指定）
    pub target: String,
    pub params: BTreeMap<String, String>,
    /// 补间类事件的起点状态
    pub from: BTreeMap<String, String>,
    /// 补间类事件的终点状态
    pub to: BTreeMap<String, String>,
    pub ease: String,
    /// 大于 0 = 后台循环：每隔这么多帧从头再播一轮
    pub loop_frames: u64,
    /// 后台循环的演出一共跨多少帧（被「停止后台演出」或换章截止时写入）；0 = 不限
    pub end: u64,
    /// 这条事件所在的轨道（0 = 主线）
    pub track: u32,
    /// 轨道被小眼睛停用：时间照常占着，但画面/声音不生效
    pub muted: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DialogueInfo {
    pub speakers: Vec<SpeakerInfo>,
    pub text: String,
    pub spans: Vec<crate::richtext::TextSpan>,
    pub speed: f64,
    pub sound: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SpeakerInfo {
    pub name: String,
    pub subtype: String,
    pub alpha: u32,
    pub color: String,
    pub portrait: String,
    pub bubble: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Segment {
    pub index: usize,
    pub line: usize,
    pub start: u64,
    pub end: u64,
    pub frames: u64,
    pub kind: String,
    pub label: String,
    pub raw: String,
    pub chapter: Option<String>,
    pub scene: Scene,
    pub transition: Transition,
    pub dialogue: Option<DialogueInfo>,
    pub note: String,
    pub hidden: bool,
    /// 本段主显示的那条指令自己的起点（段被别的指令切开后，它不一定等于 start）
    pub stmt_start: u64,
    /// 那条指令自己的终点
    pub stmt_end: u64,
    /// 转场从哪一帧开始；0 = 没有转场
    pub trans_start: u64,
    /// 转场的「出发画面」是第几段；None = 前一段
    pub trans_from: Option<usize>,
    /// 本段对白立绘（Am1…Am10）的独立切换方法；旧数据缺省时回退 `transition`
    #[serde(default, skip_serializing_if = "Transition::is_unset")]
    pub am_transition: Transition,
    /// 本段对白气泡（Bb）的独立切换方法；旧数据缺省时回退 `transition`
    #[serde(default, skip_serializing_if = "Transition::is_unset")]
    pub bb_transition: Transition,
    /// 常驻立绘（AmS1…AmS8）的放置切换区间（多槽位可并存）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub placement_am: Vec<PlacementTransition>,
    /// 常驻气泡（BbS1…BbS8）的放置切换区间（多槽位可并存）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub placement_bb: Vec<PlacementTransition>,
    /// Am 层交叉溶解标记（`->` / `<-`）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub am_cross: Option<CrossTransition>,
    /// Bb 层交叉溶解标记（`->` / `<-`）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bb_cross: Option<CrossTransition>,
    /// 本段触发的音频事件（SE / Voice / BGM 时机真值）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub audio: Vec<AudioEvent>,
    /// 这条指令所在的轨道号（0 = 主线）
    pub track: u32,
    /// 所属演出段的序号
    pub block: Option<u32>,
    /// 与本段时间有交集的演出事件（timeline.cues 的下标）
    pub cues: Vec<u32>,
}

/// 一条剧本指令在时间轴上的位置。指令之间允许重叠（演出段、粒子、背景视频）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct StmtTime {
    pub line: usize,
    pub start: u64,
    pub end: u64,
    /// 0 = 不占时间（空行、注释、被隐藏）
    pub frames: u64,
    pub track: u32,
    pub block: Option<u32>,
    /// 开始时间是不是在剧本里写死的（否 = 自动接在上一条后面）
    pub fixed: bool,
    /// 这条指令开始的那一刻落在第几段里
    pub slice: usize,
    /// 这条指令会不会把后面的时间往后推
    pub advances: bool,
}

/// 演出段：一对 `<perf>:start` / `<perf>:end` 之间的指令排在同一条时间轴上。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Block {
    pub name: String,
    pub start: u64,
    pub end: u64,
    pub first_line: usize,
    pub last_line: usize,
    pub stmts: usize,
    /// 后台循环：主线不等它
    pub background: bool,
    /// 后台循环在不去停的情况下重播的周期（帧）
    pub period: u64,
    /// 播完后等玩家点击才继续
    pub wait_click: bool,
    /// 已读也不能快进
    pub must_watch: bool,
    pub tracks: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Chapter {
    pub title: String,
    pub start: u64,
    pub end: u64,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Stats {
    pub lines: usize,
    pub segments: usize,
    pub dialogue_count: usize,
    pub characters: usize,
    pub total_frames: u64,
    pub seconds: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SequenceClip {
    pub id: String,
    pub name: String,
    pub first_line: usize,
    pub last_line: usize,
    pub start: u64,
    pub frames: u64,
    pub source_frames: u64,
    pub source_fps: u32,
    pub track: u32,
    pub mode: String,
    pub markers: Vec<(String, u64, u64)>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Timeline {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sequences: Vec<SequenceClip>,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub total_frames: u64,
    pub segments: Vec<Segment>,
    pub chapters: Vec<Chapter>,
    pub assets: Vec<String>,
    pub stats: Stats,
    /// 全部演出事件，按开始帧排好
    pub cues: Vec<Cue>,
    /// 每条剧本指令的起止时间（与 script 逐行对应，含空行注释）
    pub stmts: Vec<StmtTime>,
    pub blocks: Vec<Block>,
    /// 聊天窗的历史快照池。segment.scene.bubbles[].chatHistory 指向这里。
    pub chat_windows: Vec<ChatWindowState>,
    /// 用到的最大轨道号
    pub max_track: u32,
    /// 全时间轴音频事件（按帧排序；与各段 `audio` 同源，方便导出/预览逐帧消费）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub audio: Vec<AudioEvent>,
    /// 自定义轨道定义（来自剧本 `# mw-track:N ... custom=1` 注释）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub custom_tracks: Vec<CustomTrack>,
    /// 占时间的段在 segments 里的下标（不下发；反序列化后第一次查询时重算）
    #[serde(skip)]
    pub real: std::sync::OnceLock<Vec<u32>>,
}

/// 自定义轨道：用户自己加的时间轴图层轨，可放在背景上方 / 立绘下方等层级。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomTrack {
    /// 轨道号（1..=64），和 `<at>:track=N` 对应
    pub track: u32,
    /// 显示名称
    pub name: String,
    /// 层级位置：below-bg / above-bg / below-sprite / above-sprite / above-bubble / top
    pub layer: String,
    /// 同层级内的先后顺序
    pub order: i32,
}

impl Timeline {
    pub fn segment_at(&self, frame: u64) -> Option<&Segment> {
        if self.segments.is_empty() {
            return None;
        }
        // 「占时间的段」下标表只算一次；之后每帧查询都是二分，不再整表扫描（长工程才不卡）
        let real = self.real.get_or_init(|| {
            self.segments
                .iter()
                .enumerate()
                .filter(|(_, s)| s.frames > 0)
                .map(|(i, _)| i as u32)
                .collect()
        });
        if real.is_empty() {
            return None;
        }
        let frame = frame.min(self.total_frames.saturating_sub(1));
        let segs = &self.segments;
        let mut lo = 0usize;
        let mut hi = real.len();
        while lo < hi {
            let mid = (lo + hi) / 2;
            if segs[real[mid] as usize].start > frame {
                hi = mid;
            } else {
                lo = mid + 1;
            }
        }
        if lo == 0 {
            return Some(&segs[real[0] as usize]);
        }
        let idx = real[(lo - 1).min(real.len() - 1)] as usize;
        let seg = &segs[idx];
        if frame <= seg.end {
            Some(seg)
        } else {
            None
        }
    }
    pub fn index_at(&self, frame: u64) -> Option<usize> {
        self.segment_at(frame).map(|s| s.index)
    }
}
