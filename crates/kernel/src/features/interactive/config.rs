//! 互动模式配置、语法枚举与座位几何。
//!
//! 包含 `InteractiveMode` / `Side` / `WeakenType` / `SeatSystem` / `SeatLayout` 的解析与取值、
//! 多人座位坐标 `seat_coords` 以及 `InteractiveConfig` 默认值。
use std::collections::BTreeMap;

/// 互动座位上限，与一句台词最多 10 个有立绘的角色保持一致。
pub const MAX_INTERACTIVE_SEATS: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SwitchTiming {
    pub line: usize,
    pub start: u64,
    pub dur_frames: u64,
    pub visible_len: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InteractiveMode {
    Normal,
    Turn,
    Host,
}

impl InteractiveMode {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "normal" | "off" | "none" | "0" | "false" | "关闭" | "普通" => Some(Self::Normal),
            "turn" | "on" | "1" | "true" | "interactive" | "互动" | "交替" => Some(Self::Turn),
            "host" | "protagonist" | "mc" | "主角" | "主持人" => Some(Self::Host),
            _ => None,
        }
    }
}

/// 多人交替子命令的座位数：`turn` 是双人，`turn3` … `turn10` 依次类推。不是这些写法返回 None。
pub fn parse_turn_seats(kind: &str) -> Option<usize> {
    let k = kind.trim().to_ascii_lowercase();
    if matches!(k.as_str(), "turn" | "on" | "interactive" | "互动" | "交替") {
        return Some(2);
    }
    k.strip_prefix("turn")?
        .parse::<usize>()
        .ok()
        .filter(|n| (2..=MAX_INTERACTIVE_SEATS).contains(n))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
}

impl Side {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "left" | "l" | "左" => Some(Self::Left),
            "right" | "r" | "右" => Some(Self::Right),
            _ => None,
        }
    }

    pub fn opposite(self) -> Self {
        match self {
            Self::Left => Self::Right,
            Self::Right => Self::Left,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Right => "right",
        }
    }

    pub fn dir_sign(self) -> f64 {
        match self {
            Self::Left => -1.0,
            Self::Right => 1.0,
        }
    }

    /// 互动座位统一使用底部中心锚点：无论素材是 height 还是 natural，座位中心坐标一致。
    /// natural 图片的可见区域归一化由前端按透明边界完成，因此不再保留 160/1140 的旧左上角锚点。
    pub fn anchor_x(self, _natural: bool) -> f64 {
        match self {
            Self::Left => 460.0,
            Self::Right => 1460.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WeakenType {
    Dim,
    Opacity,
    Blur,
    Exit,
    None,
}

impl WeakenType {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "dim" | "dark" | "变暗" => Some(Self::Dim),
            "opacity" | "alpha" | "fade" | "半透明" | "透明" => Some(Self::Opacity),
            "blur" | "模糊" => Some(Self::Blur),
            "exit" | "out" | "退场" => Some(Self::Exit),
            "none" | "keep" | "无" | "保持" => Some(Self::None),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Dim => "dim",
            Self::Opacity => "opacity",
            Self::Blur => "blur",
            Self::Exit => "exit",
            Self::None => "none",
        }
    }
}

/// 同场席位制：
/// - `Single`（同场单席制）＝老互动模式：左右两席，每句只把第一个有立绘的说话者排到座位上，沿用老规则。
/// - `Double`（同场双席制）＝多座位互动：N 座位、同句多个有立绘的说话者一起入座、开场规则。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SeatSystem {
    Single,
    Double,
}

impl SeatSystem {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "single" | "one" | "单席" | "单席制" | "同场单席制" | "old" | "老" => Some(Self::Single),
            "double" | "two" | "双席" | "双席制" | "同场双席制" | "new" | "新" => Some(Self::Double),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Single => "single",
            Self::Double => "double",
        }
    }
}

/// 多人站位阵型（默认 `Linear` 保持旧工程 100% 兼容）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SeatLayout {
    Linear,
    Arc,
    TwoRow,
    Court,
}

impl SeatLayout {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "linear" | "row" | "flat" | "线性" | "单排" | "默认" => Some(Self::Linear),
            "arc" | "curve" | "u" | "弧形" | "半弧" | "三角" => Some(Self::Arc),
            "two_row" | "tworow" | "double_row" | "stagger" | "双排" | "双排交错" => {
                Some(Self::TwoRow)
            }
            "court" | "tier" | "semi" | "三阶" | "三排" | "议事庭" | "扇形" => Some(Self::Court),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Linear => "linear",
            Self::Arc => "arc",
            Self::TwoRow => "two_row",
            Self::Court => "court",
        }
    }
}

/// 纯函数：计算第 `seat` 个座位（共 `n` 个）在 1920×1080 舞台上的 `(x, y_offset, scale)`。
pub fn seat_coords(
    layout: SeatLayout,
    seat: usize,
    n: usize,
    natural: bool,
    major: Side,
) -> (f64, f64, f64) {
    let mirror = |x: f64, a: f64, b: f64| if major == Side::Left { x } else { a + b - x };
    let lerp = |a: f64, b: f64, i: usize, count: usize| {
        let t = if count <= 1 {
            0.5
        } else {
            i as f64 / (count - 1) as f64
        };
        a + (b - a) * t
    };
    let _ = natural;
    let effective = match layout {
        SeatLayout::Court if n <= 4 => SeatLayout::Arc,
        SeatLayout::TwoRow if n <= 3 => SeatLayout::Arc,
        other => other,
    };
    match effective {
        SeatLayout::Linear => {
            let (a, b) = (Side::Left.anchor_x(natural), Side::Right.anchor_x(natural));
            let t = if n <= 1 {
                0.0
            } else {
                seat as f64 / (n - 1) as f64
            };
            (mirror(a + (b - a) * t, a, b), 0.0, 1.0)
        }
        SeatLayout::Arc => {
            if n <= 2 {
                let (a, b) = (Side::Left.anchor_x(natural), Side::Right.anchor_x(natural));
                let t = if n <= 1 {
                    0.0
                } else {
                    seat as f64 / (n - 1) as f64
                };
                return (mirror(a + (b - a) * t, a, b), 0.0, 1.0);
            }
            let (a, b) = (220.0, 1700.0);
            let t = seat as f64 / (n - 1) as f64;
            let u = 2.0 * t - 1.0;
            let depth = (1.0 - u * u).max(0.0);
            let x = mirror(a + (b - a) * t, a, b);
            (x, -34.0 * depth, (1.0 - 0.08 * depth).max(0.72))
        }
        SeatLayout::TwoRow => {
            let front = n.div_ceil(2);
            let back = n - front;
            if seat < front {
                let (a, b) = (260.0, 1660.0);
                (mirror(lerp(a, b, seat, front), a, b), 0.0, 0.98)
            } else {
                let (a, b) = (340.0, 1580.0);
                (mirror(lerp(a, b, seat - front, back), a, b), -85.0, 0.82)
            }
        }
        SeatLayout::Court => {
            let r0 = (n / 3).max(2);
            let r2 = (n / 3).max(1);
            let r1 = n.saturating_sub(r0 + r2);
            if seat < r0 {
                let (a, b) = (240.0, 1680.0);
                (mirror(lerp(a, b, seat, r0), a, b), 0.0, 0.98)
            } else if seat < r0 + r1 {
                let (a, b) = (320.0, 1600.0);
                (mirror(lerp(a, b, seat - r0, r1), a, b), -65.0, 0.86)
            } else {
                let (a, b) = (400.0, 1520.0);
                (mirror(lerp(a, b, seat - r0 - r1, r2), a, b), -125.0, 0.74)
            }
        }
    }
}

/// 互动模式退场动画类型：与 `<设置:默认互动退场>:`（interactive_exit_method_default）的方法词对齐。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExitMotion {
    /// 直接替换：不播出场，立即消失。
    Instant,
    /// 原地淡出。
    Fade,
    /// 向舞台外侧滑出（叠加淡出）。
    Slide,
    /// 当前默认行为：向舞台外侧滑出并淡出。
    SlideFade,
}

impl ExitMotion {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Instant => "instant",
            Self::Fade => "fade",
            Self::Slide => "slide",
            Self::SlideFade => "slidefade",
        }
    }
}

/// 解析互动退场预设文本（`<fade=12>` / `cross=15` / `slide` / `replace` / `default`），
/// 返回 (动画类型, 帧数, 滑出距离)。未写 `=帧数` 时沿用互动设置的 `out_dur`。
pub fn resolve_exit_spec(raw: &str, out_dur: u64, dist: f64) -> (ExitMotion, u64, f64) {
    let text = raw.trim().trim_start_matches('<').trim_end_matches('>').trim();
    let (name, dur) = match text.split_once('=') {
        Some((a, b)) => (a.trim().to_ascii_lowercase(), b.trim().parse::<u64>().ok()),
        None => (text.to_ascii_lowercase(), None),
    };
    let motion = if name.is_empty() || name == "default" || name == "slidefade" || name == "slide_fade" {
        ExitMotion::SlideFade
    } else if name.contains("replace") || name == "instant" {
        ExitMotion::Instant
    } else if matches!(name.as_str(), "fade" | "cross" | "black" | "white") {
        ExitMotion::Fade
    } else if matches!(name.as_str(), "slide" | "push" | "cover") {
        ExitMotion::Slide
    } else if name.contains("fade") || name.contains("cross") {
        ExitMotion::Fade
    } else {
        ExitMotion::SlideFade
    };
    let frames = match motion {
        ExitMotion::Instant => 0,
        _ => dur.unwrap_or(out_dur),
    };
    let travel = match motion {
        ExitMotion::Instant | ExitMotion::Fade => 0.0,
        ExitMotion::Slide | ExitMotion::SlideFade => dist,
    };
    (motion, frames, travel)
}

#[derive(Debug, Clone)]
pub struct InteractiveConfig {
    pub mode: InteractiveMode,
    pub host: String,
    pub major_side: Side,
    pub mirror_left: bool,
    pub mirror_right: bool,
    pub mirror_chars: BTreeMap<String, bool>,
    pub weaken: WeakenType,
    pub rate: f64,
    pub dur: u64,
    pub back: f64,
    pub down: f64,
    pub in_dur: u64,
    pub out_dur: u64,
    pub dist: f64,
    /// 交替模式的座位数：2 是双人，3 及以上是多人交替。主角模式固定两座（主侧 + 对侧）。
    pub seats: usize,
    /// 同场单席制（老互动模式，默认）/ 同场双席制（多座位新互动模式）。
    pub seat_system: SeatSystem,
    /// 站位阵型：linear（默认）/ arc / two_row / court。
    pub seat_layout: SeatLayout,
    /// 全局互动退场预设（对应 `<设置:默认互动退场>:` / `interactive_exit_method_default`）。
    pub exit_method_default: String,
    /// 单独为某段互动指定的退场预设；空时自动回退到 `exit_method_default`。
    pub exit_method_override: Option<String>,
}

impl Default for InteractiveConfig {
    fn default() -> Self {
        Self {
            mode: InteractiveMode::Normal,
            host: String::new(),
            major_side: Side::Left,
            mirror_left: false,
            mirror_right: false,
            mirror_chars: BTreeMap::new(),
            weaken: WeakenType::Dim,
            rate: 65.0,
            dur: 15,
            back: 45.0,
            down: 30.0,
            in_dur: 15,
            out_dur: 15,
            dist: 64.0,
            seats: 2,
            seat_system: SeatSystem::Single,
            seat_layout: SeatLayout::Linear,
            exit_method_default: "slidefade".into(),
            exit_method_override: None,
        }
    }
}
