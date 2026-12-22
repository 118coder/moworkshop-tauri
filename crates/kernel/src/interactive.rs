//! 互动式对话演出系统（移植自 RMVA《又一对话框》YAWMP v5.1.0，并在摸工坊扩展为多人座位）。
//!
//! 负责统一管理五项互动能力：
//! 1. 【镜像翻转】按侧边（左/右）或角色独立水平镜像翻转。
//! 2. 【互动式对话】（Turn 模式）：从双人到十人，各自有固定座位，发言者在前排激活，其余退后待命。
//! 3. 【互动式对话-主角模式】（Host 模式）：主角常驻主侧，其他角色在对侧轮换客席。
//! 4. 【角色交替进场退场】：进场滑入淡入、退场滑出淡出、未发言方支持 dim / opacity / blur / exit 弱化并退后下沉。
//! 5. 【立绘中途切换】：台词内 `\S[差分或立绘名]` / `[switch:...]` 按可见字符进度推算切换帧并随同帧播放确定性生效。
//!
//! 开场规则（摸工坊扩展）：互动模式打开后并不是每句都排位。场上还没有互动座位上的角色时，
//! 只有「这一句之后场上有两个及以上有立绘的角色」才开场；与没有立绘的说话者同句
//! （如「[旁白,小明]」）或只有一个有立绘的角色时，立绘按普通模式站在预设位置。

use std::collections::BTreeMap;

use crate::error::EfError;
use crate::layout;
use crate::model::{InteractiveSpriteMeta, PortraitSwitch, Project, SpriteSlide, SpriteState};
use crate::perf::parse_body;
use crate::richtext::InlineSwitch;
use crate::Diagnostics;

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

    pub fn anchor_x(self, natural: bool) -> f64 {
        match (self, natural) {
            (Self::Left, false) => 460.0,
            (Self::Right, false) => 1460.0,
            (Self::Left, true) => 160.0,
            (Self::Right, true) => 1140.0,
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
            let (a, b) = if natural {
                (60.0, 1260.0)
            } else {
                (220.0, 1700.0)
            };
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
                let (a, b) = if natural {
                    (80.0, 1240.0)
                } else {
                    (260.0, 1660.0)
                };
                (mirror(lerp(a, b, seat, front), a, b), 0.0, 0.98)
            } else {
                let (a, b) = if natural {
                    (140.0, 1180.0)
                } else {
                    (340.0, 1580.0)
                };
                (mirror(lerp(a, b, seat - front, back), a, b), -85.0, 0.82)
            }
        }
        SeatLayout::Court => {
            let r0 = (n / 3).max(2);
            let r2 = (n / 3).max(1);
            let r1 = n.saturating_sub(r0 + r2);
            if seat < r0 {
                let (a, b) = if natural {
                    (70.0, 1250.0)
                } else {
                    (240.0, 1680.0)
                };
                (mirror(lerp(a, b, seat, r0), a, b), 0.0, 0.98)
            } else if seat < r0 + r1 {
                let (a, b) = if natural {
                    (130.0, 1190.0)
                } else {
                    (320.0, 1600.0)
                };
                (mirror(lerp(a, b, seat - r0, r1), a, b), -65.0, 0.86)
            } else {
                let (a, b) = if natural {
                    (190.0, 1130.0)
                } else {
                    (400.0, 1520.0)
                };
                (mirror(lerp(a, b, seat - r0 - r1, r2), a, b), -125.0, 0.74)
            }
        }
    }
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
        }
    }
}

#[derive(Debug, Clone)]
struct SlotOccupant {
    /// 座位号：交替模式从主侧一端数起，主角模式 0 是主侧、1 是对侧。
    seat: usize,
    /// 朝外的方向：左侧为负、右侧为正、中座为 0。弱化后退和滑入滑出都沿这个方向。
    sign: f64,
    sprite: SpriteState,
    active: bool,
    was_active: bool,
    enter_start: u64,
    enter_dur: u64,
    state_start: u64,
    state_dur: u64,
    exit_start: Option<u64>,
    exit_dur: u64,
    /// 最近一次发言的帧。满座时这个数最小的让位。
    last_spoke: u64,
    /// 保留入座时的原位置（首次进入互动/已在场/剧本显式摆放）：之后再开口也不吸到座位锚点。
    keep_pos: bool,
}

impl SlotOccupant {
    fn to_sprite(&self, cfg: &InteractiveConfig, mirrored: bool) -> SpriteState {
        let mut s = self.sprite.clone();
        s.mirror = mirrored;
        let exiting = self.exit_start.is_some();
        let role = if exiting {
            "exiting"
        } else if self.active {
            "active"
        } else {
            "inactive"
        };
        s.primary = self.active && !exiting;
        s.slot = self.seat;
        s.interactive = Some(InteractiveSpriteMeta {
            role: role.to_string(),
            side: side_of_sign(self.sign)
                .map(Side::as_str)
                .unwrap_or("center")
                .to_string(),
            weaken: cfg.weaken.as_str().to_string(),
            weaken_rate: cfg.rate,
            back_dx: self.sign * cfg.back,
            down_dy: cfg.down,
            enter_start: self.enter_start,
            enter_dur: self.enter_dur,
            enter_dx: self.sign * cfg.dist,
            state_start: self.state_start,
            state_dur: self.state_dur,
            was_active: self.was_active,
            exit_start: self.exit_start.unwrap_or(0),
            exit_dur: if exiting { self.exit_dur } else { 0 },
            exit_dx: self.sign * cfg.dist,
            seat_scale: if self.keep_pos {
                1.0
            } else {
                seat_coords(
                    cfg.seat_layout,
                    self.seat,
                    cfg.seats.clamp(2, MAX_INTERACTIVE_SEATS),
                    self.sprite.fit == "natural",
                    if cfg.seat_system == SeatSystem::Single {
                        Side::Left
                    } else {
                        cfg.major_side
                    },
                )
                .2
            },
            switches: s
                .interactive
                .as_ref()
                .map(|m| m.switches.clone())
                .unwrap_or_default(),
        });
        s
    }
}

/// 画面中心左侧朝左、右侧朝右、正中不横移。
fn sign_of(x: f64) -> f64 {
    if x < 960.0 {
        -1.0
    } else if x > 960.0 {
        1.0
    } else {
        0.0
    }
}

fn side_of_sign(sign: f64) -> Option<Side> {
    if sign < 0.0 {
        Some(Side::Left)
    } else if sign > 0.0 {
        Some(Side::Right)
    } else {
        None
    }
}

#[derive(Debug, Clone, Default)]
pub struct PortraitManager {
    pub cfg: InteractiveConfig,
    /// 场上座位。交替模式有 `seats` 个，主角模式固定两个。
    seats: Vec<Option<SlotOccupant>>,
    exiting: Vec<SlotOccupant>,
    /// 最近发言的座位。新角色优先坐离它最远的空位。
    last_active: Option<usize>,
    /// 还没开场时按普通模式站在场上的立绘；开场时据此判断谁已经在了。
    stage: Vec<SpriteState>,
    /// 座位对应的布局（模式、座位数、主侧、同场席位制、阵型）。布局变了才重新摆位，不动用户显式摆放的坐标。
    layout: Option<(InteractiveMode, usize, Side, SeatSystem, SeatLayout)>,
    /// 进入互动前普通模式里各角色的位置（name -> x, y），供首次入座时滑向座位。
    open_from: BTreeMap<String, (f64, f64)>,
    /// 关闭互动时座位上各角色的位置（name -> x, y），供回到普通模式时滑回原位。
    return_from: BTreeMap<String, (f64, f64)>,
    /// 刚从普通模式切到互动模式，等待下一次 sync_scene_sprites 捕获普通站位。
    opening: bool,
}

fn parse_bool_flag(s: &str) -> Option<bool> {
    match s.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "on" | "yes" | "是" | "开" | "开启" => Some(true),
        "0" | "false" | "off" | "no" | "否" | "关" | "关闭" => Some(false),
        _ => None,
    }
}

impl PortraitManager {
    pub fn apply_set(&mut self, key: &str, val: &str) -> bool {
        match key.trim() {
            "dialog_mode" | "interactive_mode" => {
                if let Some(m) = InteractiveMode::parse(val) {
                    self.cfg.mode = m;
                }
                true
            }
            "host_char" | "interactive_host" => {
                self.cfg.host = val.trim().to_string();
                true
            }
            "major_side" => {
                if let Some(s) = Side::parse(val) {
                    self.cfg.major_side = s;
                }
                true
            }
            "mirror_left" => {
                if let Some(b) = parse_bool_flag(val) {
                    self.cfg.mirror_left = b;
                }
                true
            }
            "mirror_right" => {
                if let Some(b) = parse_bool_flag(val) {
                    self.cfg.mirror_right = b;
                }
                true
            }
            "weaken_type" | "interactive_weaken" => {
                if let Some(w) = WeakenType::parse(val) {
                    self.cfg.weaken = w;
                }
                true
            }
            "weaken_rate" => {
                if let Ok(n) = val.trim().parse::<f64>() {
                    self.cfg.rate = n.clamp(0.0, 100.0);
                }
                true
            }
            "portrait_in" => {
                if let Ok(n) = val.trim().parse::<f64>() {
                    self.cfg.in_dur = n.max(0.0) as u64;
                }
                true
            }
            "portrait_out" => {
                if let Ok(n) = val.trim().parse::<f64>() {
                    self.cfg.out_dur = n.max(0.0) as u64;
                }
                true
            }
            "portrait_dist" => {
                if let Ok(n) = val.trim().parse::<f64>() {
                    self.cfg.dist = n.clamp(0.0, 400.0);
                }
                true
            }
            "seat_system" | "same_seat" | "interactive_seats" => {
                if let Some(s) = SeatSystem::parse(val) {
                    self.cfg.seat_system = s;
                }
                true
            }
            "seat_layout" | "layout" | "interactive_layout" => {
                if let Some(l) = SeatLayout::parse(val) {
                    self.cfg.seat_layout = l;
                }
                true
            }
            _ => false,
        }
    }

    pub fn apply_directive(
        &mut self,
        body: &str,
        frame: u64,
        diag: &mut Diagnostics,
        line: usize,
    ) {
        let p = parse_body(body);
        let raw_kind = p.kind.trim();
        let (base_raw, action_raw) = match raw_kind.split_once(':') {
            Some((a, b)) => (a.trim(), Some(b.trim())),
            None => (raw_kind, None),
        };
        let kind = base_raw.to_ascii_lowercase();
        let action = action_raw.unwrap_or("").trim().to_ascii_lowercase();

        // <interactive:settings>:single / double（显示为 <互动:设置>:同场单席制 / 同场双席制）：
        // 只切换同场席位制，不改变当前互动模式；默认同场单席制（老互动模式）。
        if !p.legacy && matches!(kind.as_str(), "settings" | "设置" | "set") {
            let token = ["same", "seat_system", "seat", "value"]
                .iter()
                .find_map(|k| p.get(k))
                .map(str::to_string)
                .or_else(|| {
                    p.params
                        .keys()
                        .find(|k| SeatSystem::parse(k).is_some())
                        .cloned()
                })
                .or_else(|| {
                    if SeatSystem::parse(&action).is_some() {
                        Some(action.clone())
                    } else {
                        None
                    }
                });
            match token.as_deref().and_then(SeatSystem::parse) {
                Some(system) => {
                    if self.cfg.seat_system != system {
                        self.cfg.seat_system = system;
                        self.reshape(frame);
                    }
                }
                None => diag.warn(
                    EfError::new(
                        "W_INTERACTIVE",
                        "互动设置需要写 同场单席制 或 同场双席制（single / double）",
                    )
                    .at(line),
                ),
            }
            return;
        }

        // 新语法：<interactive:turn>:on / :off / <interactive:turn:settings>:参数。
        // 旧写法 <interactive>:mode=... 已移除，只接受子命令写法。
        let old_mode = self.cfg.mode;
        let mut mode_cmd: Option<InteractiveMode> = p.get("mode").and_then(InteractiveMode::parse);
        let mut set_seats: Option<usize> = None;
        if !p.legacy {
            if let Some(seats) = parse_turn_seats(&kind) {
                mode_cmd = Some(InteractiveMode::Turn);
                set_seats = Some(seats);
            } else if let Some(m) = InteractiveMode::parse(&kind) {
                mode_cmd = Some(m);
            }
            let off = action == "off"
                || action == "关"
                || p.get("off").is_some()
                || p.get("关").is_some();
            if off {
                mode_cmd = Some(InteractiveMode::Normal);
            }
        }
        if let Some(m) = mode_cmd {
            self.cfg.mode = m;
        }
        if let Some(seats) = set_seats {
            self.cfg.seats = seats;
        }

        if let Some(h) = p.get("host").map(str::trim).filter(|s| !s.is_empty()) {
            self.cfg.host = h.to_string();
            if p.get("mode").is_none() && (kind == "host" || self.cfg.mode == InteractiveMode::Normal)
            {
                self.cfg.mode = InteractiveMode::Host;
            }
        }
        if let Some(m) = p.get("major").and_then(Side::parse) {
            self.cfg.major_side = m;
        }
        if let Some(w) = p.get("weaken").and_then(WeakenType::parse) {
            self.cfg.weaken = w;
        }
        if let Some(v) = p.get("rate").and_then(|s| s.parse::<f64>().ok()) {
            self.cfg.rate = v.clamp(0.0, 100.0);
        }
        if let Some(v) = p.get("dur").and_then(|s| s.parse::<f64>().ok()) {
            self.cfg.dur = v.max(0.0) as u64;
        }
        if let Some(v) = p.get("back").and_then(|s| s.parse::<f64>().ok()) {
            self.cfg.back = v.clamp(0.0, 300.0);
        }
        if let Some(v) = p.get("down").and_then(|s| s.parse::<f64>().ok()) {
            self.cfg.down = v.clamp(0.0, 300.0);
        }
        if let Some(v) = p.get("in_dur").and_then(|s| s.parse::<f64>().ok()) {
            self.cfg.in_dur = v.max(0.0) as u64;
        }
        if let Some(v) = p.get("out_dur").and_then(|s| s.parse::<f64>().ok()) {
            self.cfg.out_dur = v.max(0.0) as u64;
        }
        if let Some(v) = p.get("dist").and_then(|s| s.parse::<f64>().ok()) {
            self.cfg.dist = v.clamp(0.0, 400.0);
        }
        if let Some(l) = p.get("layout").and_then(SeatLayout::parse) {
            self.cfg.seat_layout = l;
        }
        if let Some(b) = p.get("mirror_left").and_then(parse_bool_flag) {
            self.cfg.mirror_left = b;
        }
        if let Some(b) = p.get("mirror_right").and_then(parse_bool_flag) {
            self.cfg.mirror_right = b;
        }
        // 普通模式 <-> 互动模式切换：记录切换前后的站位，下一步用滑动过渡而不是硬切。
        let new_mode = self.cfg.mode;
        if old_mode != new_mode {
            if old_mode == InteractiveMode::Normal {
                self.opening = true;
                self.open_from.clear();
                self.return_from.clear();
            } else if new_mode == InteractiveMode::Normal {
                self.begin_return(frame);
            }
        }
        // 布局（模式 / 座位数 / 主侧 / 同场席位制）变了才重新摆位；主角模式再把主角挪回主侧。
        self.reshape(frame);
        if self.cfg.mode == InteractiveMode::Host {
            self.align_host_slot();
        }

        // 动作命令：mirror / clear / exit
        match kind.as_str() {
            "mirror" | "flip" | "镜像" | "翻转" => {
                let target = p.get("target").map(str::trim).filter(|s| !s.is_empty());
                let side_str = p.get("side").map(str::trim).filter(|s| !s.is_empty());
                let flip_val = p.get("flip").map(str::trim).unwrap_or("toggle");
                let apply_flip = |cur: bool| -> bool {
                    if flip_val.eq_ignore_ascii_case("toggle") || flip_val == "切换" {
                        !cur
                    } else {
                        parse_bool_flag(flip_val).unwrap_or(true)
                    }
                };
                if let Some(name) = target {
                    let cur = self.is_mirrored(name, None, 960.0);
                    self.cfg.mirror_chars.insert(name.to_string(), apply_flip(cur));
                } else if let Some(ss) = side_str {
                    match ss.to_ascii_lowercase().as_str() {
                        "both" | "all" | "双侧" | "全部" => {
                            self.cfg.mirror_left = apply_flip(self.cfg.mirror_left);
                            self.cfg.mirror_right = apply_flip(self.cfg.mirror_right);
                        }
                        _ => match Side::parse(ss) {
                            Some(Side::Left) => {
                                self.cfg.mirror_left = apply_flip(self.cfg.mirror_left)
                            }
                            Some(Side::Right) => {
                                self.cfg.mirror_right = apply_flip(self.cfg.mirror_right)
                            }
                            None => diag.warn(
                                EfError::new(
                                    "W_INTERACTIVE",
                                    format!("mirror 未知方位「{}」，应为 left / right / both", ss),
                                )
                                .at(line),
                            ),
                        },
                    }
                } else {
                    self.cfg.mirror_left = apply_flip(self.cfg.mirror_left);
                }
            }
            "clear" | "exit" | "退场" | "清空" => {
                let target = p.get("target").map(str::trim).filter(|s| !s.is_empty());
                let side = p.get("side").and_then(Side::parse);
                if let Some(name) = target {
                    self.exit_character(name, frame);
                } else if let Some(s) = side {
                    self.exit_side(Some(s), frame);
                } else {
                    self.exit_all(frame);
                }
            }
            _ => {
                if !p.legacy
                    && action != "settings"
                    && InteractiveMode::parse(&kind).is_none()
                    && parse_turn_seats(&kind).is_none()
                    && !kind.is_empty()
                    && p.get("mode").is_none()
                {
                    diag.warn(
                        EfError::new(
                            "W_INTERACTIVE",
                            format!("未知互动对话指令「{}」，支持 turn / turn3…turn10 / host / off / mirror / clear / settings", kind),
                        )
                        .at(line),
                    );
                }
            }
        }
    }

    pub fn is_mirrored(&self, char_name: &str, side: Option<Side>, scene_x: f64) -> bool {
        if let Some(&v) = self.cfg.mirror_chars.get(char_name) {
            return v;
        }
        let seated = self
            .seats
            .iter()
            .flatten()
            .find(|s| s.sprite.name == char_name)
            .and_then(|s| side_of_sign(s.sign));
        let resolved_side = side
            .or(seated)
            .or(if scene_x < 960.0 {
                Some(Side::Left)
            } else {
                Some(Side::Right)
            });
        match resolved_side {
            Some(Side::Left) => self.cfg.mirror_left,
            Some(Side::Right) => self.cfg.mirror_right,
            None => false,
        }
    }

    /// 当前模式的座位数：单席制（老互动模式）和主角模式固定两座，双席制其余按设置（双人到十人）。
    fn seat_count(&self) -> usize {
        if self.cfg.seat_system == SeatSystem::Single || self.cfg.mode == InteractiveMode::Host {
            2
        } else {
            self.cfg.seats.clamp(2, MAX_INTERACTIVE_SEATS)
        }
    }

    /// 单席制（老互动模式）的座位固定为左/右两席，不随主侧翻转；双席制按主侧朝向排座。
    fn effective_major(&self) -> Side {
        if self.cfg.seat_system == SeatSystem::Single {
            Side::Left
        } else {
            self.cfg.major_side
        }
    }

    /// 按当前布局补齐或收减座位。只有布局（模式、座位数、主侧、同场席位制）变了才给在座者重新摆位，
    /// 不然剧本用 <move> 显式摆放过的坐标会被每条互动指令冲掉。
    fn reshape(&mut self, frame: u64) {
        let n = self.seat_count();
        while self.seats.len() > n {
            if let Some(mut occ) = self.seats.pop().flatten() {
                occ.active = false;
                occ.was_active = false;
                occ.exit_start = Some(frame);
                occ.exit_dur = self.cfg.out_dur.max(1);
                self.exiting.push(occ);
            }
        }
        self.seats.resize(n, None);
        let key = (
            self.cfg.mode,
            n,
            self.effective_major(),
            self.cfg.seat_system,
            self.cfg.seat_layout,
        );
        if self.layout != Some(key) {
            self.reseat_all();
            self.layout = Some(key);
        }
    }

    /// 给在座者按座位号重新定位：座位号、朝向和锚点保持一致。
    fn reseat_all(&mut self) {
        let n = self.seats.len();
        for i in 0..n {
            let Some((keep, natural)) = self.seats[i]
                .as_ref()
                .map(|o| (o.keep_pos, o.sprite.fit == "natural"))
            else {
                continue;
            };
            if keep {
                // 已经在场/原位置入座的角色不跟着座位重排；只更新座位号，保持位置和朝向。
                if let Some(occ) = self.seats[i].as_mut() {
                    occ.seat = i;
                }
                continue;
            }
            let (x, y_off, _) = seat_coords(
                self.cfg.seat_layout,
                i,
                n,
                natural,
                self.effective_major(),
            );
            let sign = self.seat_sign(i, n);
            if let Some(occ) = self.seats[i].as_mut() {
                occ.seat = i;
                occ.sign = sign;
                occ.sprite.x = x;
                if !natural {
                    occ.sprite.y = 1080.0 + y_off;
                    occ.sprite.anchor = "bottom".into();
                }
            }
        }
    }

    /// 离 sp 当前 x 最近的空座位（按当前布局的座位锚点算）；没有空位返回 None。
    fn nearest_free_seat(&self, x: f64, natural: bool) -> Option<usize> {
        let n = self.seats.len();
        (0..n)
            .filter(|i| self.seats[*i].is_none())
            .min_by(|a, b| {
                let da = (self.anchor_x(*a, n, natural) - x).abs();
                let db = (self.anchor_x(*b, n, natural) - x).abs();
                da.partial_cmp(&db)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then(a.cmp(b))
            })
    }

    /// 首次进入互动时给第一位有立绘的角色选座位：双席制按当前预设位置最近的锚点，
    /// 主角模式仍按主角主侧/来客对侧的固定逻辑（位置本身保留，不拉锚点）。
    fn preserved_seat(&mut self, sp: &SpriteState) -> usize {
        if self.cfg.mode == InteractiveMode::Host {
            if self.cfg.host.is_empty() {
                self.cfg.host = sp.name.clone();
            }
            return if sp.name == self.cfg.host { 0 } else { 1 };
        }
        match self.nearest_free_seat(sp.x, sp.fit == "natural") {
            Some(i) => i,
            None => self.target_seat(&sp.name),
        }
    }

    /// 座位锚点：委托给 `seat_coords`（默认 `Linear` 保持原有 460/1460 与原图 160/1140 行为）。
    fn anchor_x(&self, seat: usize, n: usize, natural: bool) -> f64 {
        seat_coords(
            self.cfg.seat_layout,
            seat,
            n,
            natural,
            self.effective_major(),
        )
        .0
    }

    /// 座位朝向：按座位序号相对中线判断，不看绝对坐标。
    /// 原图模式的中座锚点并不落在画面正中，按坐标会把中座错判成某一侧。
    /// 主侧在左时 0 号座位在最左；主侧在右时整体镜像。奇数座的正中那一格不横移。
    fn seat_sign(&self, seat: usize, n: usize) -> f64 {
        let t = if n <= 1 {
            0.5
        } else {
            seat as f64 / (n - 1) as f64
        };
        let t = if self.effective_major() == Side::Left {
            t
        } else {
            1.0 - t
        };
        if (t - 0.5).abs() < 1e-9 {
            0.0
        } else if t < 0.5 {
            -1.0
        } else {
            1.0
        }
    }

    fn occupant_at(&self, name: &str) -> Option<usize> {
        self.seats
            .iter()
            .position(|o| o.as_ref().is_some_and(|o| o.sprite.name == name))
    }

    /// 说话者的座位：已在场就坐原位；否则挑离最近发言者最远的空位；满座时最久没发言者让位。
    fn target_seat(&mut self, name: &str) -> usize {
        if let Some(i) = self.occupant_at(name) {
            return i;
        }
        if self.cfg.mode == InteractiveMode::Host {
            if self.cfg.host.is_empty() {
                self.cfg.host = name.to_string();
            }
            return if name == self.cfg.host { 0 } else { 1 };
        }
        match self.pick_free_seat() {
            Some(i) => i,
            None => (0..self.seats.len())
                .min_by_key(|i| self.seats[*i].as_ref().map_or(u64::MAX, |o| o.last_spoke))
                .unwrap_or(0),
        }
    }

    /// 离最近发言者最远的空位；没有发言记录时取最靠主侧的那个。
    fn pick_free_seat(&self) -> Option<usize> {
        let free: Vec<usize> = self
            .seats
            .iter()
            .enumerate()
            .filter(|(_, o)| o.is_none())
            .map(|(i, _)| i)
            .collect();
        match self.last_active {
            Some(last) => free.into_iter().max_by_key(|i| i.abs_diff(last)),
            None => free.first().copied(),
        }
    }

    /// 把立绘放到座位上。`fixed` 表示坐标已经定好（剧本给过，或调用方已按锚点摆好），不再改写位置。
    /// `settling` 表示这个人本来就在场上：不重播入场，只补一段「从前排退后待命」的过渡。
    fn place(
        &mut self,
        seat: usize,
        mut sp: SpriteState,
        active: bool,
        fixed: bool,
        settling: bool,
        frame: u64,
    ) {
        if !fixed {
            let natural = sp.fit == "natural";
            let (x, y_off, _) = seat_coords(
                self.cfg.seat_layout,
                seat,
                self.seats.len(),
                natural,
                self.effective_major(),
            );
            sp.x = x;
            if !natural {
                sp.y = 1080.0 + y_off;
                sp.anchor = "bottom".into();
            }
        }
        let enter_dur = if settling { 0 } else { self.cfg.in_dur };
        let state_dur = if settling { self.cfg.dur } else { 0 };
        let sign = if fixed {
            sign_of(sp.x)
        } else {
            self.seat_sign(seat, self.seats.len())
        };
        self.seats[seat] = Some(SlotOccupant {
            seat,
            sign,
            sprite: sp,
            active,
            was_active: active || settling,
            enter_start: frame,
            enter_dur,
            state_start: frame,
            state_dur,
            exit_start: None,
            exit_dur: 0,
            last_spoke: if active { frame } else { 0 },
            keep_pos: fixed,
        });
    }

    /// 把已经在场/保留原位置的角色放进座位：不吸到锚点、不播入场滑入、不做弱化过渡。
    fn place_kept(&mut self, seat: usize, sp: SpriteState, active: bool, frame: u64) {
        self.place(seat, sp, active, true, true, frame);
        if let Some(occ) = self.seats[seat].as_mut() {
            occ.state_dur = 0;
            occ.was_active = active;
            occ.keep_pos = true;
        }
    }

    /// 切到主角模式或调整 major 方位时，若主角已在对侧座位上，和对侧的人对调回主侧。
    fn align_host_slot(&mut self) {
        if self.cfg.host.is_empty() || self.seats.len() < 2 {
            return;
        }
        // 双席制 0 号座位就是主侧；单席制固定左/右两席，主角按 major 方向占左或右。
        let host_seat = if self.cfg.seat_system == SeatSystem::Single
            && self.cfg.major_side == Side::Right
        {
            1
        } else {
            0
        };
        let guest_seat = 1 - host_seat;
        let host_is_guest = self.seats[guest_seat]
            .as_ref()
            .is_some_and(|s| s.sprite.name == self.cfg.host);
        if host_is_guest {
            self.seats.swap(host_seat, guest_seat);
            self.reseat_all();
        }
    }

    fn ease_out(k: f64) -> f64 {
        let k = k.clamp(0.0, 1.0);
        1.0 - (1.0 - k).powi(3)
    }

    /// 座位上角色在当前帧的可见位置（含入场滑入/未发言后退下沉偏移），用于关闭互动时原地出发滑回。
    fn occupant_visual_pos(&self, occ: &SlotOccupant, frame: u64) -> (f64, f64) {
        let mut dx = 0.0;
        let mut dy = 0.0;
        if occ.enter_dur > 0 {
            let k = frame.saturating_sub(occ.enter_start) as f64 / occ.enter_dur as f64;
            dx += (1.0 - Self::ease_out(k)) * occ.sign * self.cfg.dist;
        }
        let state_p = if occ.state_dur > 0 {
            Self::ease_out(frame.saturating_sub(occ.state_start) as f64 / occ.state_dur as f64)
        } else {
            1.0
        };
        let target = if occ.active { 1.0 } else { 0.0 };
        let from = if occ.was_active { 1.0 } else { 0.0 };
        let activeness = from + (target - from) * state_p;
        let deact = (1.0 - activeness).clamp(0.0, 1.0);
        dx += deact * occ.sign * self.cfg.back;
        dy += deact * self.cfg.down;
        (occ.sprite.x + dx, occ.sprite.y + dy)
    }

    /// 关闭互动模式：记下座位上角色当前所在位置，清空座位；下一次普通对白据此从座位滑回普通站位。
    fn begin_return(&mut self, frame: u64) {
        self.return_from.clear();
        for occ in self.seats.iter().flatten() {
            self.return_from
                .insert(occ.sprite.name.clone(), self.occupant_visual_pos(occ, frame));
        }
        self.seats.clear();
        self.exiting.clear();
        self.stage.clear();
        self.last_active = None;
        self.open_from.clear();
        self.opening = false;
    }

    /// 首次进入互动时，把刚在普通模式里看到的立绘位置接到座位上：滑过去，而不是原地硬切。
    fn apply_open_slide(&mut self, frame: u64, sprites: &mut [SpriteState]) {
        if self.open_from.is_empty() {
            return;
        }
        let dur = self.cfg.in_dur;
        let mut used = false;
        for sp in sprites.iter_mut() {
            if sp.interactive.is_none() {
                continue;
            }
            used = true;
            let Some(&(sx, sy)) = self.open_from.get(&sp.name) else {
                continue;
            };
            let dx = sx - sp.x;
            let dy = sy - sp.y;
            if dur > 0 && (dx.abs() > 0.01 || dy.abs() > 0.01) {
                sp.slide = Some(SpriteSlide {
                    start: frame,
                    dur,
                    dx,
                    dy,
                });
                // 已有普通模式的可见立绘：只做位置滑动，不再叠默认的从画外滑入/淡入。
                if let Some(meta) = sp.interactive.as_mut() {
                    meta.enter_dur = 0;
                    meta.enter_dx = 0.0;
                }
            }
        }
        if used {
            self.open_from.clear();
        }
    }

    fn collect_sprites(&self) -> Vec<SpriteState> {
        let mut out = Vec::new();
        for occ in &self.exiting {
            let m = self.is_mirrored(&occ.sprite.name, side_of_sign(occ.sign), occ.sprite.x);
            out.push(occ.to_sprite(&self.cfg, m));
        }
        for occ in self.seats.iter().flatten() {
            let m = self.is_mirrored(&occ.sprite.name, side_of_sign(occ.sign), occ.sprite.x);
            out.push(occ.to_sprite(&self.cfg, m));
        }
        out.sort_by_key(|s| s.primary);
        out
    }

    /// 让 <interactive> 指令（如 clear / mirror）在非对话行上也能立刻刷新 scene.sprites
    pub fn sync_scene_sprites(&mut self, frame: u64, sprites: &mut Vec<SpriteState>) {
        if self.opening {
            self.open_from.clear();
            for sp in sprites.iter().filter(|s| !s.persistent && s.alpha > 0.0) {
                self.open_from
                    .entry(sp.name.clone())
                    .or_insert((sp.x, sp.y));
            }
            self.opening = false;
        }
        self.prune_exited(frame);
        self.reshape(frame);
        let has_slots = self.seats.iter().any(Option::is_some) || !self.exiting.is_empty();
        if self.cfg.mode != InteractiveMode::Normal || has_slots {
            sprites.retain(|s| s.persistent);
            sprites.extend(self.collect_sprites());
        } else {
            for sp in sprites.iter_mut() {
                if !sp.persistent || self.cfg.mirror_chars.contains_key(&sp.name) {
                    sp.mirror = self.is_mirrored(&sp.name, None, sp.x);
                }
            }
        }
    }

    /// 按方位清场：只清对应一侧的座位，中座不受影响；不指定方位则全部清空。
    fn exit_side(&mut self, side: Option<Side>, frame: u64) {
        let hits: Vec<usize> = (0..self.seats.len())
            .filter(|i| match side {
                Some(s) => self.seats[*i]
                    .as_ref()
                    .is_some_and(|o| side_of_sign(o.sign) == Some(s)),
                None => true,
            })
            .collect();
        for i in hits {
            self.exit_seat(i, frame);
        }
        if side.is_none() {
            self.stage.clear();
        }
    }

    fn exit_seat(&mut self, seat: usize, frame: u64) {
        if let Some(mut occ) = self.seats.get_mut(seat).and_then(Option::take) {
            occ.active = false;
            occ.was_active = false;
            occ.exit_start = Some(frame);
            occ.exit_dur = self.cfg.out_dur.max(1);
            self.exiting.push(occ);
        }
    }

    fn exit_character(&mut self, name: &str, frame: u64) {
        let hits: Vec<usize> = (0..self.seats.len())
            .filter(|i| self.seats[*i].as_ref().is_some_and(|o| o.sprite.name == name))
            .collect();
        for i in hits {
            self.exit_seat(i, frame);
        }
    }

    fn exit_all(&mut self, frame: u64) {
        self.exit_side(None, frame);
    }

    fn deactivate_seat(&mut self, seat: usize, frame: u64) {
        if self.cfg.weaken == WeakenType::Exit {
            self.exit_seat(seat, frame);
            return;
        }
        let dur = self.cfg.dur;
        if let Some(occ) = self.seats[seat].as_mut() {
            if occ.active {
                occ.was_active = true;
                occ.active = false;
                occ.state_start = frame;
                occ.state_dur = dur;
            }
        }
    }

    pub fn prune_exited(&mut self, frame: u64) {
        self.exiting.retain(|s| {
            let end = s.exit_start.unwrap_or(0) + s.exit_dur;
            frame < end
        })
    }

    pub fn resolve_switches(
        project: &Project,
        char_name: &str,
        raw_switches: &[InlineSwitch],
        timing: SwitchTiming,
        assets: &mut Vec<String>,
        diag: &mut Diagnostics,
    ) -> Vec<PortraitSwitch> {
        let mut out = Vec::with_capacity(raw_switches.len());
        for sw in raw_switches {
            if sw.target.is_empty() {
                continue;
            }
            let rel = if timing.visible_len == 0 || timing.dur_frames <= 1 {
                0
            } else {
                ((sw.char_offset as u64).saturating_mul(timing.dur_frames)
                    / (timing.visible_len as u64).max(1))
                .min(timing.dur_frames.saturating_sub(1))
            };
            let trigger_frame = timing.start + rel;

            // 1. 先按本角色的差分查找（如 \S[开心]）：优先查 portraits 差分映射（适配多差分共享一个 Animation 的工程），
            //    再退回到角色行自身的 Animation 媒体绑定
            let (mut portrait, mut found) = (String::new(), false);
            if let Some(p) = project
                .portraits
                .get(char_name)
                .and_then(|m| m.get(&sw.target))
                .filter(|s| !s.is_empty())
            {
                portrait = p.clone();
                found = true;
            } else if let Some(row) = project
                .characters
                .get_char(char_name, Some(&sw.target))
                .filter(|r| r.subtype == sw.target)
            {
                if let Some(anim) = row
                    .get("Animation")
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != "NA")
                {
                    let (_, key) = layout::sprite_geom(project, anim, 0);
                    if !key.is_empty() {
                        portrait = key;
                        found = true;
                    }
                }
                if !found {
                    let (p, _) = layout::portrait_for(project, char_name, &sw.target);
                    if !p.is_empty() {
                        portrait = p;
                        found = true;
                    }
                }
            }
            // 2. 再查独立媒体 Animation / Sprite 名
            if !found && project.media.iter().any(|m| m.name == sw.target) {
                let (_, key) = layout::sprite_geom(project, &sw.target, 0);
                if !key.is_empty() {
                    portrait = key;
                    found = true;
                }
            }
            // 3. 兜底查同名角色默认差分
            if !found {
                let (p, _) = layout::portrait_for(project, &sw.target, "default");
                if !p.is_empty() {
                    portrait = p;
                    found = true;
                }
            }
            if found {
                if !assets.contains(&portrait) {
                    assets.push(portrait.clone());
                }
                out.push(PortraitSwitch {
                    frame: trigger_frame,
                    subtype: sw.target.clone(),
                    portrait,
                });
            } else {
                diag.warn(
                    EfError::new(
                        "W_SWITCH_404",
                        format!("中途切换找不到「{}」的差分或立绘「{}」", char_name, sw.target),
                    )
                    .at(timing.line)
                    .hint("写已有的差分名（如 \\S[开心]）或媒体库里的立绘名"),
                );
            }
        }
        out
    }

    fn attach_switches(sp: &mut SpriteState, switches: &[PortraitSwitch]) {
        if let Some(meta) = sp.interactive.as_mut() {
            meta.switches = switches.to_vec();
        } else if !switches.is_empty() {
            sp.interactive = Some(InteractiveSpriteMeta {
                switches: switches.to_vec(),
                ..Default::default()
            });
        }
    }

    /// 把这一句的说话者安置到座位上。不判断该不该开场（由 arrange_dialog 负责），已有调用和测试沿用。
    /// 单席制（老互动模式）走老的两席规则；双席制走多座位规则。
    pub fn build_turn_or_host_sprites(
        &mut self,
        frame: u64,
        speaker_sprite: Option<SpriteState>,
        has_explicit_pos: bool,
        switches: Vec<PortraitSwitch>,
    ) -> Vec<SpriteState> {
        self.prune_exited(frame);
        self.reshape(frame);
        if self.cfg.seat_system == SeatSystem::Single {
            self.arrange_single_at(frame, speaker_sprite, has_explicit_pos, switches)
        } else {
            self.seat_speaker(frame, speaker_sprite, has_explicit_pos, switches)
        }
    }

    /// 同场单席制（老互动模式）的一句编排：固定左/右两席，本句只把第一个有立绘的说话者排入座位；
    /// 已在左/右席的人留在原席，新角色去上一次发言的对侧，首次开口去主侧（主角模式主角去主侧）。
    fn arrange_single_at(
        &mut self,
        frame: u64,
        speaker: Option<SpriteState>,
        has_explicit_pos: bool,
        switches: Vec<PortraitSwitch>,
    ) -> Vec<SpriteState> {
        if let Some(mut sp) = speaker {
            Self::attach_switches(&mut sp, &switches);
            let name = sp.name.clone();
            let major_seat = if self.cfg.major_side == Side::Left { 0 } else { 1 };
            let target = if self.cfg.mode == InteractiveMode::Host {
                if self.cfg.host.is_empty() {
                    self.cfg.host = name.clone();
                }
                if name == self.cfg.host {
                    major_seat
                } else {
                    1 - major_seat
                }
            } else if let Some(i) = self.occupant_at(&name) {
                i
            } else if let Some(prev) = self.last_active {
                if prev == 0 { 1 } else { 0 }
            } else {
                major_seat
            };
            // 另一侧退后待命（弱化方式是「退场」时滑出）；老互动模式本句只动另一侧。
            for i in 0..self.seats.len() {
                if i != target {
                    self.deactivate_seat(i, frame);
                }
            }
            let natural = sp.fit == "natural";
            if !has_explicit_pos {
                sp.x = self.anchor_x(target, self.seats.len(), natural);
                if !natural {
                    sp.y = 1080.0;
                    sp.anchor = "bottom".into();
                }
            }
            let sign = self.seat_sign(target, self.seats.len());
            if self.seats[target]
                .as_ref()
                .is_some_and(|s| s.sprite.name == name)
            {
                let dur = self.cfg.dur;
                if let Some(occ) = self.seats[target].as_mut() {
                    let was_active = occ.active;
                    occ.sign = sign;
                    occ.sprite = sp;
                    occ.was_active = was_active;
                    occ.active = true;
                    if !was_active {
                        occ.state_start = frame;
                        occ.state_dur = dur;
                    } else {
                        occ.state_dur = 0;
                    }
                    occ.exit_start = None;
                    occ.last_spoke = frame;
                }
            } else {
                self.exiting.retain(|s| s.sprite.name != name);
                self.exit_seat(target, frame);
                self.place(target, sp, true, has_explicit_pos, false, frame);
                if let Some(occ) = self.seats[target].as_mut() {
                    occ.sign = sign;
                }
            }
            self.last_active = Some(target);
        } else {
            for i in 0..self.seats.len() {
                self.deactivate_seat(i, frame);
            }
        }
        self.collect_sprites()
    }

    /// 互动模式下一句台词的立绘编排，返回要放进画面的立绘。
    ///
    /// 还没开场（场上没有互动座位上的角色）时：
    /// - 没有立绘的说话者（旁白等）直接屏蔽：不占座位、也不阻断开场；只有同样没有立绘的角色时保持普通模式；
    /// - 这一句之后场上有两个及以上有立绘的角色（同句两人，或新角色登场时场上已站着另一位）→ 就地开场，
    ///   即使这一句还带着旁白也不影响；
    /// - 其余情况（只有一个有立绘的角色）按普通模式原位显示。
    ///
    /// 已开场后沿用座位逻辑；场上原有的其他角色和同句里其余有立绘的说话者，有空位就入座候场。
    pub fn arrange_dialog(
        &mut self,
        frame: u64,
        sprites: Vec<SpriteState>,
        _mixed: bool,
        has_explicit_pos: bool,
        switches: Vec<PortraitSwitch>,
    ) -> Vec<SpriteState> {
        self.prune_exited(frame);
        self.reshape(frame);
        if self.cfg.seat_system == SeatSystem::Single {
            // 同场单席制（老互动模式，默认）：老规则只把本句第一个有立绘的说话者排进左右两席，
            // 与没有立绘的旁白同句也照常开场；同句其余已入座角色只同步表情/差分，不新增座位。
            self.stage.clear();
            let mut it = sprites.into_iter();
            let first = it.next();
            self.arrange_single_at(frame, first, has_explicit_pos, switches);
            for sp in it {
                self.refresh_occupant_expression(sp);
            }
            let mut out = self.collect_sprites();
            self.apply_open_slide(frame, &mut out);
            return out;
        }
        let names: Vec<String> = sprites.iter().map(|s| s.name.clone()).collect();
        let carried: Vec<SpriteState> = self
            .stage
            .iter()
            .filter(|s| !names.contains(&s.name))
            .cloned()
            .collect();
        let engaging = !self.seats.iter().any(Option::is_some);
        if engaging {
            // 屏蔽没有立绘的说话者后，本句一个带立绘的角色都没有：仍按普通模式，不算开场。
            if sprites.is_empty() {
                self.stage = sprites.clone();
                let mut out = sprites;
                self.apply_normal_mode(frame, &mut out, &switches);
                return out;
            }
            self.stage.clear();
            // 已经在场上的角色保留当前位置入座候场，不整体重排。
            for sp in carried.iter().cloned() {
                if self.occupant_at(&sp.name).is_some() {
                    continue;
                }
                let natural = sp.fit == "natural";
                let seat = self
                    .host_seat_for(&sp.name)
                    .or_else(|| self.nearest_free_seat(sp.x, natural));
                if let Some(i) = seat.filter(|i| self.seats[*i].is_none()) {
                    self.place_kept(i, sp, false, frame);
                }
            }
            let mut rest = sprites.into_iter();
            if let Some(sp) = rest.next() {
                // 一个角色也能开场：本句第一位有立绘角色保留普通模式的预设位置，作为第一席。
                let seat = self.preserved_seat(&sp);
                self.seat_speaker_at(
                    frame,
                    Some(sp),
                    has_explicit_pos,
                    switches,
                    true,
                    Some(seat),
                );
            }
            // 同句其余有立绘角色：新加入的按座位锚点入座候场；已经有座位的同步表情/差分。
            for sp in rest {
                if self.occupant_at(&sp.name).is_some() {
                    self.refresh_occupant_expression(sp);
                    continue;
                }
                let seat = self.host_seat_for(&sp.name).or_else(|| self.pick_free_seat());
                if let Some(i) = seat.filter(|i| self.seats[*i].is_none()) {
                    self.place(i, sp, false, false, false, frame);
                }
            }
            let mut out = self.collect_sprites();
            self.apply_open_slide(frame, &mut out);
            return out;
        }
        self.stage.clear();
        let mut rest = sprites.into_iter();
        let first = rest.next();
        self.seat_speaker(frame, first, has_explicit_pos, switches);
        // 场上原有的其他角色（本来就在，保留位置）有空位就入座候场；同句其余有立绘说话者：新加入的按锚点入座，已有的同步表情。
        for sp in carried.iter().cloned() {
            if self.occupant_at(&sp.name).is_some() {
                continue;
            }
            let natural = sp.fit == "natural";
            let seat = self
                .host_seat_for(&sp.name)
                .or_else(|| self.nearest_free_seat(sp.x, natural));
            if let Some(i) = seat.filter(|i| self.seats[*i].is_none()) {
                self.place_kept(i, sp, false, frame);
            }
        }
        for sp in rest {
            if self.occupant_at(&sp.name).is_some() {
                self.refresh_occupant_expression(sp);
                continue;
            }
            // 主角模式只有两个位：主角回主侧，其余都算来客；交替模式挑离说话者最远的空位。
            let seat = self.host_seat_for(&sp.name).or_else(|| self.pick_free_seat());
            if let Some(i) = seat.filter(|i| self.seats[*i].is_none()) {
                self.place(i, sp, false, false, false, frame);
            }
        }
        let mut out = self.collect_sprites();
        self.apply_open_slide(frame, &mut out);
        out
    }

    /// 主角模式的固定座位：主角 0、来客 1。交替模式不限定，由调用方挑空位。
    fn host_seat_for(&self, name: &str) -> Option<usize> {
        if self.cfg.mode == InteractiveMode::Host {
            Some(if name == self.cfg.host { 0 } else { 1 })
        } else {
            None
        }
    }

    fn seat_speaker(
        &mut self,
        frame: u64,
        speaker: Option<SpriteState>,
        has_explicit_pos: bool,
        switches: Vec<PortraitSwitch>,
    ) -> Vec<SpriteState> {
        self.seat_speaker_at(frame, speaker, has_explicit_pos, switches, false, None)
    }

    fn seat_speaker_at(
        &mut self,
        frame: u64,
        speaker: Option<SpriteState>,
        has_explicit_pos: bool,
        switches: Vec<PortraitSwitch>,
        preserve_pos: bool,
        seat_override: Option<usize>,
    ) -> Vec<SpriteState> {
        if let Some(mut sp) = speaker {
            Self::attach_switches(&mut sp, &switches);

            let name = sp.name.clone();
            let target = seat_override
                .filter(|i| *i < self.seats.len())
                .unwrap_or_else(|| self.target_seat(&name));
            // 其他座位退后待命（弱化方式是「退场」时直接滑出）
            for i in 0..self.seats.len() {
                if i != target {
                    self.deactivate_seat(i, frame);
                }
            }
            let same_name = self.seats[target]
                .as_ref()
                .filter(|s| s.sprite.name == name)
                .map(|s| (s.keep_pos, s.sign, s.sprite.x, s.sprite.y, s.sprite.anchor.clone()));
            let keep_existing = same_name.as_ref().is_some_and(|(keep, ..)| *keep);
            let keep = preserve_pos || keep_existing;
            let natural = sp.fit == "natural";
            if !has_explicit_pos {
                if keep_existing && !preserve_pos {
                    // 原来就保留原位置的角色再次开口：位置保持不动，只更新立绘/差分。
                    if let Some((_, _, x, y, anchor)) = same_name.as_ref() {
                        sp.x = *x;
                        sp.y = *y;
                        sp.anchor = anchor.clone();
                    }
                } else if !keep {
                    sp.x = self.anchor_x(target, self.seats.len(), natural);
                    if !natural {
                        sp.y = 1080.0;
                        sp.anchor = "bottom".into();
                    }
                }
            }
            let sign = if has_explicit_pos || preserve_pos {
                let s = sign_of(sp.x);
                if s != 0.0 {
                    s
                } else {
                    self.seat_sign(target, self.seats.len())
                }
            } else if keep_existing {
                same_name
                    .as_ref()
                    .map(|(_, s, ..)| *s)
                    .unwrap_or_else(|| self.seat_sign(target, self.seats.len()))
            } else {
                self.seat_sign(target, self.seats.len())
            };

            if same_name.is_some() {
                let dur = self.cfg.dur;
                if let Some(occ) = self.seats[target].as_mut() {
                    let was_active = occ.active;
                    occ.sign = sign;
                    occ.sprite = sp;
                    occ.keep_pos = occ.keep_pos || preserve_pos || has_explicit_pos;
                    occ.was_active = was_active;
                    occ.active = true;
                    if !was_active {
                        occ.state_start = frame;
                        occ.state_dur = dur;
                    } else {
                        occ.state_dur = 0;
                    }
                    occ.exit_start = None;
                    occ.last_spoke = frame;
                }
            } else {
                // 原先这个座位如果是别的角色，平滑滑出退场；清空同角色正在退场的残影
                self.exiting.retain(|s| s.sprite.name != name);
                self.exit_seat(target, frame);
                self.place(
                    target,
                    sp,
                    true,
                    has_explicit_pos || preserve_pos,
                    false,
                    frame,
                );
                if let Some(occ) = self.seats[target].as_mut() {
                    occ.sign = sign;
                    if preserve_pos {
                        // 首次开场保留原位置：不滑入、不先退后再回来，直接作为第一席高亮。
                        occ.keep_pos = true;
                        occ.enter_dur = 0;
                        occ.state_dur = 0;
                        occ.was_active = true;
                        occ.last_spoke = frame;
                    } else if has_explicit_pos {
                        occ.keep_pos = true;
                    }
                }
            }
            self.last_active = Some(target);
        } else {
            // 这一句没有带立绘的说话者（纯旁白）：当前场上的立绘保持位置但全部柔和退后待命
            for i in 0..self.seats.len() {
                self.deactivate_seat(i, frame);
            }
        }
        self.collect_sprites()
    }

    /// 同句里非主发言、但已经坐在座位上的角色：只同步这一句写的表情/立绘差分，
    /// 保持座位位置、朝向和发言权；没写表情时 built sprite 已经回退为 default 初始立绘。
    fn refresh_occupant_expression(&mut self, sp: SpriteState) {
        let Some(seat) = self.occupant_at(&sp.name) else {
            return;
        };
        let Some((active, keep, sign, old_x, old_y, old_anchor)) = self.seats[seat]
            .as_ref()
            .map(|o| (o.active, o.keep_pos, o.sign, o.sprite.x, o.sprite.y, o.sprite.anchor.clone()))
        else {
            return;
        };
        if active {
            return;
        }
        let mut next = sp;
        let natural = next.fit == "natural";
        if keep {
            next.x = old_x;
            next.y = old_y;
            next.anchor = old_anchor;
        } else {
            next.x = self.anchor_x(seat, self.seats.len(), natural);
            if !natural {
                next.y = 1080.0;
                next.anchor = "bottom".into();
            }
        }
        if let Some(occ) = self.seats[seat].as_mut() {
            occ.sprite = next;
            occ.sign = sign;
            occ.keep_pos = keep;
            occ.seat = seat;
        }
    }

    pub fn apply_normal_mode(&mut self, frame: u64, sprites: &mut Vec<SpriteState>, switches: &[PortraitSwitch]) {
        self.prune_exited(frame);
        let return_dur = self.cfg.out_dur;
        let mut returned = false;
        let mut attached = false;
        for sp in sprites.iter_mut() {
            if !sp.persistent {
                if let Some(&(fx, fy)) = self.return_from.get(&sp.name) {
                    returned = true;
                    let dx = fx - sp.x;
                    let dy = fy - sp.y;
                    if return_dur > 0 && (dx.abs() > 0.01 || dy.abs() > 0.01) {
                        sp.slide = Some(SpriteSlide {
                            start: frame,
                            dur: return_dur,
                            dx,
                            dy,
                        });
                    }
                }
                sp.mirror = self.is_mirrored(&sp.name, None, sp.x);
                if sp.primary && !switches.is_empty() && !attached {
                    sp.interactive = Some(InteractiveSpriteMeta {
                        role: "active".into(),
                        side: if sp.x < 960.0 { "left".into() } else { "right".into() },
                        weaken: "none".into(),
                        switches: switches.to_vec(),
                        ..Default::default()
                    });
                    attached = true;
                }
            } else if self.cfg.mirror_chars.contains_key(&sp.name) {
                sp.mirror = self.is_mirrored(&sp.name, None, sp.x);
            }
        }
        if returned {
            self.return_from.clear();
        }
        // 若刚切回 normal 模式，仍在退场动画中的互动立绘补完最后一程退场帧
        for occ in &self.exiting {
            if !sprites.iter().any(|s| s.name == occ.sprite.name) {
                let m = self.is_mirrored(&occ.sprite.name, side_of_sign(occ.sign), occ.sprite.x);
                sprites.push(occ.to_sprite(&self.cfg, m));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_sprite(name: &str) -> SpriteState {
        SpriteState {
            name: name.into(),
            portrait: format!("{name}.png"),
            fit: "height".into(),
            scale: 1.0,
            alpha: 100.0,
            x: 960.0,
            y: 1080.0,
            anchor: "bottom".into(),
            ..Default::default()
        }
    }

    #[test]
    fn turn_mode_alternates_and_reuses_slots() {
        let mut pm = PortraitManager::default();
        assert_eq!(pm.cfg.seat_system, SeatSystem::Single, "默认同场单席制（老互动模式）");
        let mut diag = Diagnostics::default();
        pm.apply_directive("mode=turn,weaken=dim,back=40,down=25", 0, &mut diag, 1);

        let r1 = pm.build_turn_or_host_sprites(10, Some(mk_sprite("甲")), false, vec![]);
        assert_eq!(r1.len(), 1);
        assert_eq!(r1[0].x, 460.0);
        assert_eq!(r1[0].interactive.as_ref().unwrap().role, "active");
        assert_eq!(r1[0].interactive.as_ref().unwrap().enter_start, 10);

        // 乙说话 -> 进入右侧，甲弱化
        let r2 = pm.build_turn_or_host_sprites(70, Some(mk_sprite("乙")), false, vec![]);
        assert_eq!(r2.len(), 2);
        let a = r2.iter().find(|s| s.name == "甲").unwrap();
        let b = r2.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(a.interactive.as_ref().unwrap().role, "inactive");
        assert!(a.interactive.as_ref().unwrap().was_active);
        assert_eq!(b.interactive.as_ref().unwrap().role, "active");
        assert_eq!(b.x, 1460.0);

        // 甲再次说话 -> 仍在左侧原位激活（无重新进场）
        let r3 = pm.build_turn_or_host_sprites(130, Some(mk_sprite("甲")), false, vec![]);
        let a3 = r3.iter().find(|s| s.name == "甲").unwrap();
        assert_eq!(a3.x, 460.0);
        assert_eq!(a3.interactive.as_ref().unwrap().role, "active");
        assert!(!a3.interactive.as_ref().unwrap().was_active);
        assert_eq!(a3.interactive.as_ref().unwrap().state_start, 130);
    }

    #[test]
    fn host_mode_locks_host_side_and_swaps_guests() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("mode=host,host=主角,major=right", 0, &mut diag, 1);

        pm.build_turn_or_host_sprites(0, Some(mk_sprite("主角")), false, vec![]);
        let r2 = pm.build_turn_or_host_sprites(50, Some(mk_sprite("路人A")), false, vec![]);
        let host = r2.iter().find(|s| s.name == "主角").unwrap();
        let guest = r2.iter().find(|s| s.name == "路人A").unwrap();
        assert_eq!(host.x, 1460.0);
        assert_eq!(host.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(guest.x, 460.0);
        assert_eq!(guest.interactive.as_ref().unwrap().role, "active");

        // 路人B 替换 路人A -> 路人A 变成 exiting 滑出
        let r3 = pm.build_turn_or_host_sprites(100, Some(mk_sprite("路人B")), false, vec![]);
        let a_exit = r3.iter().find(|s| s.name == "路人A").unwrap();
        assert_eq!(a_exit.interactive.as_ref().unwrap().role, "exiting");
        assert_eq!(a_exit.interactive.as_ref().unwrap().exit_start, 100);
        assert!(r3.iter().any(|s| s.name == "主角"));
        assert!(r3.iter().any(|s| s.name == "路人B"));
    }

    #[test]
    fn mirror_flip_works_by_side_and_character() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("mirror,side=left,flip=1", 0, &mut diag, 1);
        pm.apply_directive("mirror,target=特殊角色,flip=1", 0, &mut diag, 2);
        assert!(pm.is_mirrored("甲", Some(Side::Left), 460.0));
        assert!(!pm.is_mirrored("乙", Some(Side::Right), 1460.0));
        assert!(pm.is_mirrored("特殊角色", Some(Side::Right), 1460.0));
    }
    #[test]
    fn named_subcommand_syntax_and_exit() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("host,host=甲,major=right", 0, &mut diag, 1);
        assert_eq!(pm.cfg.mode, InteractiveMode::Host);
        assert_eq!(pm.cfg.host, "甲");
        assert_eq!(pm.cfg.major_side, Side::Right);
        pm.apply_directive("turn,weaken=dim", 10, &mut diag, 2);
        assert_eq!(pm.cfg.mode, InteractiveMode::Turn);
        assert_eq!(pm.cfg.weaken, WeakenType::Dim);
        pm.apply_directive("off", 20, &mut diag, 3);
        assert_eq!(pm.cfg.mode, InteractiveMode::Normal);
        pm.apply_directive("clear", 30, &mut diag, 4);
        assert!(diag.errors.is_empty(), "errors={:?}", diag.errors);
    }

    fn sprite_at(name: &str, x: f64) -> SpriteState {
        let mut s = mk_sprite(name);
        s.x = x;
        s
    }

    fn sprite_expr(name: &str, x: f64, expr: &str) -> SpriteState {
        let mut s = sprite_at(name, x);
        s.expression = expr.into();
        s.portrait = format!("{name}_{expr}.png");
        s
    }

    #[test]
    fn double_single_portrait_opens_and_keeps_original_position() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn,weaken=dim", 0, &mut diag, 2);

        // [旁白,小明]：旁白无立绘被屏蔽；只有一个有立绘角色也能开场，且保留普通模式预设位置 1200（不吸到 460/1460）。
        let out = pm.arrange_dialog(10, vec![sprite_at("小明", 1200.0)], true, false, vec![]);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].x, 1200.0);
        let iv = out[0].interactive.as_ref().unwrap();
        assert_eq!(iv.role, "active");
        assert_eq!(iv.side, "right");
        assert_eq!(iv.enter_dur, 0, "保留原位置的角色不播入场滑入");

        // [小红] 首次出现：新角色按座位锚点去另一侧（460），小明退后待命但仍留在 1200。
        let out = pm.arrange_dialog(100, vec![sprite_at("小红", 700.0)], false, false, vec![]);
        assert_eq!(out.len(), 2);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.x, 460.0);
        assert!(hong.primary);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "active");
        assert_eq!(ming.x, 1200.0);
        let miv = ming.interactive.as_ref().unwrap();
        assert_eq!(miv.role, "inactive");
        assert_eq!(miv.state_dur, 15, "发言权交接的退后过渡");

        // 小明再次开口：仍在原位置 1200 激活，不被吸回锚点。
        let out = pm.arrange_dialog(170, vec![sprite_at("小明", 1200.0)], false, false, vec![]);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.x, 1200.0);
        assert_eq!(ming.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.x, 460.0);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");

        // 纯旁白句：无图说话者不参与，原来的座位/位置保持，只是全部退后待命。
        let out = pm.arrange_dialog(230, vec![], true, false, vec![]);
        assert_eq!(out.len(), 2);
        assert!(out.iter().all(|s| s.interactive.as_ref().unwrap().role == "inactive"));
        assert_eq!(out.iter().find(|s| s.name == "小明").unwrap().x, 1200.0);
    }

    #[test]
    fn double_mixed_line_ignores_narrator_and_seats_second_portrait() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn3,weaken=none", 0, &mut diag, 2);

        // [旁白,甲,乙]：旁白被屏蔽；甲保留原位 438 当第一席，乙按第二席锚点 1460 候场。
        let out = pm.arrange_dialog(
            10,
            vec![sprite_at("甲", 438.0), sprite_at("乙", 1500.0)],
            true,
            false,
            vec![],
        );
        assert_eq!(out.len(), 2);
        let jia = out.iter().find(|s| s.name == "甲").unwrap();
        let yi = out.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(jia.x, 438.0);
        assert!(jia.primary);
        assert_eq!(jia.interactive.as_ref().unwrap().role, "active");
        assert_eq!(jia.interactive.as_ref().unwrap().side, "left");
        assert_eq!(yi.x, 1460.0);
        assert!(!yi.primary);
        assert_eq!(yi.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(yi.interactive.as_ref().unwrap().side, "right");

        // 下一句 [旁白,乙]：乙在原席位激活，甲保留 438 退后待命。
        let out = pm.arrange_dialog(100, vec![sprite_at("乙", 1500.0)], true, false, vec![]);
        let jia2 = out.iter().find(|s| s.name == "甲").unwrap();
        let yi2 = out.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(yi2.x, 1460.0);
        assert!(yi2.primary);
        assert_eq!(jia2.x, 438.0);
        assert_eq!(jia2.interactive.as_ref().unwrap().role, "inactive");
    }

    #[test]
    fn double_keeps_last_expression_and_updates_seated_secondary_speaker() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn,weaken=dim", 0, &mut diag, 2);

        // 小红先以默认表情入座（保留原位 1500）。
        let out = pm.arrange_dialog(
            10,
            vec![sprite_expr("小红", 1500.0, "default")],
            false,
            false,
            vec![],
        );
        assert_eq!(out[0].expression, "default");
        assert_eq!(out[0].portrait, "小红_default.png");

        // [小明,小红.开心]：小明主发言；小红已在座（inactive）也要同步成 开心，位置仍在 1500。
        let out = pm.arrange_dialog(
            100,
            vec![
                sprite_expr("小明", 438.0, "default"),
                sprite_expr("小红", 1500.0, "开心"),
            ],
            false,
            false,
            vec![],
        );
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(hong.expression, "开心");
        assert_eq!(hong.portrait, "小红_开心.png");
        assert_eq!(hong.x, 1500.0, "同步表情不应移动座位");

        // [小明]：小红不在本句，继续保留上一次对话的 开心 表情。
        let out = pm.arrange_dialog(
            200,
            vec![sprite_expr("小明", 438.0, "default")],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(hong.expression, "开心");
        assert_eq!(hong.portrait, "小红_开心.png");
        assert_eq!(hong.x, 1500.0);

        // [小明,小红.生气]：下一次切表情同步成 生气。
        let out = pm.arrange_dialog(
            300,
            vec![
                sprite_expr("小明", 438.0, "default"),
                sprite_expr("小红", 1500.0, "生气"),
            ],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.expression, "生气");
        assert_eq!(hong.portrait, "小红_生气.png");
        assert_eq!(hong.x, 1500.0);

        // [小红]（不写表情）：回到立绘初始表情 default。
        let out = pm.arrange_dialog(
            400,
            vec![sprite_expr("小红", 1500.0, "default")],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.expression, "default");
        assert_eq!(hong.portrait, "小红_default.png");
        assert_eq!(hong.x, 1500.0);
    }

    #[test]
    fn single_updates_seated_opponent_expression_without_extra_seat() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn,on", 0, &mut diag, 1);

        // 单席制默认：小红先开口坐左席（开心）。
        let out = pm.arrange_dialog(
            10,
            vec![sprite_expr("小红", 1500.0, "开心")],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.x, 460.0);
        assert_eq!(hong.expression, "开心");

        // [小明,小红.生气]：只排主说话者小明到右席；已在座的小红同步成 生气，不新增座位。
        let out = pm.arrange_dialog(
            100,
            vec![
                sprite_expr("小明", 438.0, "default"),
                sprite_expr("小红", 1500.0, "生气"),
            ],
            false,
            false,
            vec![],
        );
        assert_eq!(out.len(), 2);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.x, 1460.0);
        assert_eq!(ming.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.x, 460.0);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(hong.expression, "生气");
        assert_eq!(hong.portrait, "小红_生气.png");

        // [小明]：小红继续保留 生气。
        let out = pm.arrange_dialog(
            200,
            vec![sprite_expr("小明", 438.0, "default")],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.expression, "生气");
        assert_eq!(hong.portrait, "小红_生气.png");
        assert_eq!(hong.x, 460.0);
    }

    #[test]
    fn three_seat_turn_spreads_then_replaces_the_quietest() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn3,weaken=none", 0, &mut diag, 2);
        assert_eq!(pm.cfg.seats, 3);
        let seat = |pm: &mut PortraitManager, frame: u64, name: &str| {
            let out = pm.build_turn_or_host_sprites(frame, Some(mk_sprite(name)), false, vec![]);
            let me = out.iter().find(|s| s.name == name).unwrap();
            (
                out.len(),
                me.x,
                me.interactive.as_ref().unwrap().side.clone(),
            )
        };
        // 先占两端，再补中间；主侧在左时 0 号座位就是最左
        assert_eq!(seat(&mut pm, 10, "甲"), (1, 460.0, "left".to_string()));
        assert_eq!(seat(&mut pm, 50, "乙"), (2, 1460.0, "right".to_string()));
        assert_eq!(seat(&mut pm, 90, "丙"), (3, 960.0, "center".to_string()));
        assert_eq!(seat(&mut pm, 130, "甲"), (3, 460.0, "left".to_string()));

        // 满座：乙最久没发言，丁顶替它的位置，乙滑出退场
        let out = pm.build_turn_or_host_sprites(170, Some(mk_sprite("丁")), false, vec![]);
        assert_eq!(out.len(), 4, "甲丙在座、乙退场中、丁发言");
        let ding = out.iter().find(|s| s.name == "丁").unwrap();
        let yi = out.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(ding.x, 1460.0);
        assert_eq!(yi.interactive.as_ref().unwrap().role, "exiting");
        // 中座只下沉、不横移
        let bing = out.iter().find(|s| s.name == "丙").unwrap();
        assert_eq!(bing.interactive.as_ref().unwrap().back_dx, 0.0);
    }

    #[test]
    fn turn_seats_parse_and_bounds() {
        assert_eq!(parse_turn_seats("turn"), Some(2));
        assert_eq!(parse_turn_seats("TURN4"), Some(4));
        assert_eq!(parse_turn_seats("turn10"), Some(10));
        assert_eq!(parse_turn_seats("turn1"), None);
        assert_eq!(parse_turn_seats("turn11"), None);
        assert_eq!(parse_turn_seats("host"), None);
        assert_eq!(parse_turn_seats("mirror"), None);
        // 写了不认识的子命令要给出提醒，不能悄悄当成已知指令
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn3,weaken=blur", 0, &mut diag, 1);
        assert!(diag.warnings.is_empty(), "warnings={:?}", diag.warnings);
        assert_eq!(pm.cfg.seats, 3);
        pm.apply_directive("turn5", 0, &mut diag, 2);
        assert_eq!(pm.cfg.seats, 5);
        // 再写双人：座位数跟着回到 2
        pm.apply_directive("turn", 0, &mut diag, 3);
        assert_eq!(pm.cfg.seats, 2);
    }

    #[test]
    fn new_friendly_syntax_and_seat_system_switch() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        assert_eq!(pm.cfg.seat_system, SeatSystem::Single);
        // 新语法：<interactive:turn>:on / off / settings
        pm.apply_directive("turn,off", 0, &mut diag, 1);
        assert_eq!(pm.cfg.mode, InteractiveMode::Normal);
        assert!(diag.warnings.is_empty(), "warnings={:?}", diag.warnings);
        pm.apply_directive("turn,on", 0, &mut diag, 2);
        assert_eq!(pm.cfg.mode, InteractiveMode::Turn);
        assert_eq!(pm.cfg.seats, 2);
        pm.apply_directive("turn:settings,weaken=blur,rate=80", 0, &mut diag, 3);
        assert_eq!(pm.cfg.mode, InteractiveMode::Turn);
        assert_eq!(pm.cfg.seats, 2);
        assert_eq!(pm.cfg.weaken, WeakenType::Blur);
        assert_eq!(pm.cfg.rate, 80.0);
        pm.apply_directive("turn3:settings,major=right", 0, &mut diag, 4);
        assert_eq!(pm.cfg.seats, 3);
        assert_eq!(pm.cfg.major_side, Side::Right);
        pm.apply_directive("host:settings,host=甲,major=left", 0, &mut diag, 5);
        assert_eq!(pm.cfg.mode, InteractiveMode::Host);
        assert_eq!(pm.cfg.host, "甲");
        assert_eq!(pm.cfg.major_side, Side::Left);
        pm.apply_directive("settings,double", 0, &mut diag, 6);
        assert_eq!(pm.cfg.seat_system, SeatSystem::Double);
        pm.apply_directive("settings,single", 0, &mut diag, 7);
        assert_eq!(pm.cfg.seat_system, SeatSystem::Single);
        pm.apply_directive("turn,off", 0, &mut diag, 8);
        assert_eq!(pm.cfg.mode, InteractiveMode::Normal);
        assert!(diag.warnings.is_empty(), "warnings={:?}", diag.warnings);
        // 不认识的设置值给出提醒
        pm.apply_directive("settings,nope", 0, &mut diag, 9);
        assert_eq!(diag.warnings.len(), 1);
    }

    #[test]
    fn single_seat_old_mode_engages_with_narration_and_character() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        // 默认同场单席制（老互动模式）：[旁白,小明] 只有小明有立绘，照老规矩进入左侧席位。
        pm.apply_directive("turn,on", 0, &mut diag, 1);
        let out = pm.arrange_dialog(10, vec![mk_sprite("小明")], true, false, vec![]);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].x, 460.0);
        assert_eq!(out[0].interactive.as_ref().unwrap().role, "active");
        // 下一句小红开口：新角色去另一侧，小明退后待命。
        let out = pm.arrange_dialog(70, vec![mk_sprite("小红")], false, false, vec![]);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.x, 460.0);
        assert_eq!(ming.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(hong.x, 1460.0);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "active");
    }

    #[test]
    fn major_side_right_mirrors_the_seat_order() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn3,major=right", 0, &mut diag, 2);
        let first = pm.build_turn_or_host_sprites(0, Some(mk_sprite("甲")), false, vec![]);
        assert_eq!(first[0].x, 1460.0, "主侧在右时，0 号座位在最右");
        let both = pm.build_turn_or_host_sprites(30, Some(mk_sprite("乙")), false, vec![]);
        let yi = both.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(yi.x, 460.0, "离主侧最远的空位是另一端");
    }

    #[test]
    fn open_and_close_slides_between_normal_positions_and_seats() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        // 普通模式里甲站在 x=120；打开互动后单席制左侧座位锚点是 460。
        let mut normal = vec![mk_sprite("甲")];
        normal[0].x = 120.0;
        pm.apply_directive("turn,on", 100, &mut diag, 1);
        pm.sync_scene_sprites(100, &mut normal);
        let mut speaker = mk_sprite("甲");
        speaker.x = 120.0;
        let out = pm.arrange_dialog(110, vec![speaker], false, false, vec![]);
        let a = out.iter().find(|s| s.name == "甲").unwrap();
        assert_eq!(a.x, 460.0);
        let slide = a.slide.as_ref().expect("进入互动应有滑动过渡");
        assert_eq!((slide.start, slide.dur), (110, 15));
        assert!((slide.dx - (120.0 - 460.0)).abs() < 0.01, "{slide:?}");
        assert_eq!(a.interactive.as_ref().unwrap().enter_dur, 0, "滑动过渡不应叠加画外滑入");
        assert!(diag.warnings.is_empty(), "warnings={:?}", diag.warnings);

        // 关闭互动：记录座位位置并清空座位；下一句普通对白滑回原来的 x=120。
        pm.apply_directive("turn,off", 200, &mut diag, 2);
        assert!(!pm.seats.iter().any(Option::is_some), "关闭后不应保留座位");
        let mut back = vec![mk_sprite("甲")];
        back[0].x = 120.0;
        pm.apply_normal_mode(210, &mut back, &[]);
        assert!(back[0].interactive.is_none(), "普通模式不应带互动元数据");
        let slide_back = back[0].slide.as_ref().expect("关闭互动应有回位滑动");
        assert_eq!((slide_back.start, slide_back.dur), (210, 15));
        assert!((slide_back.dx - (460.0 - 120.0)).abs() < 0.01, "{slide_back:?}");

        // 没打开过互动（没有普通站位可记录）时，关闭不会凭空产生滑动。
        let mut pm2 = PortraitManager::default();
        pm2.apply_directive("turn,on", 0, &mut diag, 3);
        let _ = pm2.arrange_dialog(10, vec![mk_sprite("乙")], false, false, vec![]);
        pm2.apply_directive("turn,off", 50, &mut diag, 4);
        assert!(pm2.seats.iter().all(Option::is_none));
    }

    #[test]
    fn seat_layouts_handle_three_to_ten_characters() {
        let (l0, y0, s0) = seat_coords(SeatLayout::Linear, 0, 2, false, Side::Left);
        let (l1, y1, s1) = seat_coords(SeatLayout::Linear, 1, 2, false, Side::Left);
        assert_eq!((l0, y0, s0), (460.0, 0.0, 1.0));
        assert_eq!((l1, y1, s1), (1460.0, 0.0, 1.0));

        let (a0, ay0, as0) = seat_coords(SeatLayout::Arc, 0, 5, false, Side::Left);
        let (a2, ay2, as2) = seat_coords(SeatLayout::Arc, 2, 5, false, Side::Left);
        let (a4, ay4, as4) = seat_coords(SeatLayout::Arc, 4, 5, false, Side::Left);
        assert!((a0 - 220.0).abs() < 1e-6 && (a4 - 1700.0).abs() < 1e-6);
        assert!((a2 - 960.0).abs() < 1e-6 && ay2 < ay0 && as2 < as0);
        assert!((ay0 - ay4).abs() < 1e-6 && (as0 - as4).abs() < 1e-6);

        let (f0, fy0, fs0) = seat_coords(SeatLayout::TwoRow, 0, 7, false, Side::Left);
        let (b0, by0, bs0) = seat_coords(SeatLayout::TwoRow, 4, 7, false, Side::Left);
        assert!(f0 < b0 && fy0 == 0.0 && by0 < 0.0 && bs0 < fs0);

        let mut ys = Vec::new();
        for i in 0..10 {
            let (x, y, s) = seat_coords(SeatLayout::Court, i, 10, false, Side::Left);
            assert!((200.0..=1720.0).contains(&x), "seat {i}: x={x}");
            assert!((0.70..=1.0).contains(&s), "seat {i}: s={s}");
            ys.push(y);
        }
        assert!(ys[0] == 0.0 && ys[4] == -65.0 && ys[9] == -125.0);
        assert_eq!(SeatLayout::parse("三阶"), Some(SeatLayout::Court));
        assert_eq!(SeatLayout::parse("two_row"), Some(SeatLayout::TwoRow));
    }
}
