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
use crate::model::{InteractiveSpriteMeta, PortraitSwitch, Project, SpriteState};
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
    /// 座位对应的布局（模式、座位数、主侧）。布局变了才重新摆位，不动用户显式摆放的坐标。
    layout: Option<(InteractiveMode, usize, Side)>,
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
        let kind = p.kind.trim().to_ascii_lowercase();

        // 若写法是 <interactive>:mode=turn,... 则 p.legacy=true，kind="mode" 且参数已在 params 里
        if let Some(m) = p.get("mode").and_then(InteractiveMode::parse) {
            if self.cfg.mode != InteractiveMode::Normal && m == InteractiveMode::Normal {
                self.exit_all(frame);
            }
            self.cfg.mode = m;
        } else if !p.legacy {
            if let Some(m) = InteractiveMode::parse(&kind) {
                if self.cfg.mode != InteractiveMode::Normal && m == InteractiveMode::Normal {
                    self.exit_all(frame);
                }
                self.cfg.mode = m;
            }
        }
        // <interactive:turn3> … <interactive:turn10>：多人交替，座位数写在子命令里；单写 turn 仍是双人。
        if !p.legacy {
            if let Some(seats) = parse_turn_seats(&kind) {
                self.cfg.mode = InteractiveMode::Turn;
                self.cfg.seats = seats;
            }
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
        if let Some(b) = p.get("mirror_left").and_then(parse_bool_flag) {
            self.cfg.mirror_left = b;
        }
        if let Some(b) = p.get("mirror_right").and_then(parse_bool_flag) {
            self.cfg.mirror_right = b;
        }
        // 布局（模式 / 座位数 / 主侧）变了才重新摆位；主角模式再把主角挪回主侧。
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
                    && InteractiveMode::parse(&kind).is_none()
                    && parse_turn_seats(&kind).is_none()
                    && !kind.is_empty()
                    && p.get("mode").is_none()
                {
                    diag.warn(
                        EfError::new(
                            "W_INTERACTIVE",
                            format!("未知互动对话指令「{}」，支持 turn / turn3…turn10 / host / off / mirror / clear", kind),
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

    /// 当前模式的座位数：主角模式固定两座，其余按设置（双人到十人）。
    fn seat_count(&self) -> usize {
        if self.cfg.mode == InteractiveMode::Host {
            2
        } else {
            self.cfg.seats.clamp(2, MAX_INTERACTIVE_SEATS)
        }
    }

    /// 按当前布局补齐或收减座位。只有布局（模式、座位数、主侧）变了才给在座者重新摆位，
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
        let key = (self.cfg.mode, n, self.cfg.major_side);
        if self.layout != Some(key) {
            self.reseat_all();
            self.layout = Some(key);
        }
    }

    /// 给在座者按座位号重新定位：座位号、朝向和锚点保持一致。
    fn reseat_all(&mut self) {
        let n = self.seats.len();
        for i in 0..n {
            let natural = self.seats[i]
                .as_ref()
                .is_some_and(|o| o.sprite.fit == "natural");
            let Some(x) = self.seats[i]
                .as_ref()
                .map(|_| self.anchor_x(i, n, natural))
            else {
                continue;
            };
            let sign = self.seat_sign(i, n);
            let Some(occ) = self.seats[i].as_mut() else {
                continue;
            };
            occ.seat = i;
            occ.sign = sign;
            occ.sprite.x = x;
            if !natural {
                occ.sprite.y = 1080.0;
                occ.sprite.anchor = "bottom".into();
            }
        }
    }

    /// 座位锚点：从主侧一端均匀铺到另一侧。双人就是原来的 460 / 1460（原图模式 160 / 1140）。
    fn anchor_x(&self, seat: usize, n: usize, natural: bool) -> f64 {
        let (a, b) = (
            Side::Left.anchor_x(natural),
            Side::Right.anchor_x(natural),
        );
        let t = if n <= 1 { 0.0 } else { seat as f64 / (n - 1) as f64 };
        let x = a + (b - a) * t;
        if self.cfg.major_side == Side::Left {
            x
        } else {
            a + b - x
        }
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
        let t = if self.cfg.major_side == Side::Left {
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
            sp.x = self.anchor_x(seat, self.seats.len(), natural);
            if !natural {
                sp.y = 1080.0;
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
        });
    }

    /// 切到主角模式或调整 major 方位时，若主角已在对侧座位上，和对侧的人对调回主侧。
    fn align_host_slot(&mut self) {
        if self.cfg.host.is_empty() || self.seats.len() < 2 {
            return;
        }
        let host_is_guest = self.seats[1]
            .as_ref()
            .is_some_and(|s| s.sprite.name == self.cfg.host);
        if host_is_guest {
            self.seats.swap(0, 1);
            self.reseat_all();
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

    /// 把这一句的说话者安置到座位上。不判断该不该开场（由 arrange_dialog 负责），已有调用和测试沿用。
    pub fn build_turn_or_host_sprites(
        &mut self,
        frame: u64,
        speaker_sprite: Option<SpriteState>,
        has_explicit_pos: bool,
        switches: Vec<PortraitSwitch>,
    ) -> Vec<SpriteState> {
        self.prune_exited(frame);
        self.reshape(frame);
        self.seat_speaker(frame, speaker_sprite, has_explicit_pos, switches)
    }

    /// 互动模式下一句台词的立绘编排，返回要放进画面的立绘。
    ///
    /// 还没开场（场上没有互动座位上的角色）时：
    /// - 与没有立绘的说话者同句（如「[旁白,小明]」）→ 不调用互动排位，立绘按普通模式站在预设位置；
    /// - 这一句之后场上有两个及以上有立绘的角色（同句两人，或新角色登场时场上已站着另一位）→ 就地开场；
    /// - 其余情况同样按普通模式原位显示。
    ///
    /// 已开场后沿用座位逻辑；场上原有的其他角色和同句里其余有立绘的说话者，有空位就入座候场。
    pub fn arrange_dialog(
        &mut self,
        frame: u64,
        sprites: Vec<SpriteState>,
        mixed: bool,
        has_explicit_pos: bool,
        switches: Vec<PortraitSwitch>,
    ) -> Vec<SpriteState> {
        self.prune_exited(frame);
        self.reshape(frame);
        let names: Vec<String> = sprites.iter().map(|s| s.name.clone()).collect();
        let carried: Vec<SpriteState> = self
            .stage
            .iter()
            .filter(|s| !names.contains(&s.name))
            .cloned()
            .collect();
        let engaging = !self.seats.iter().any(Option::is_some);
        if engaging {
            let together = names.len() >= 2 || !carried.is_empty();
            if mixed || names.is_empty() || !together {
                // 不开场：按普通模式原位显示，并记住场上都有谁。
                self.stage = sprites.clone();
                let mut out = sprites;
                self.apply_normal_mode(frame, &mut out, &switches);
                return out;
            }
        }
        self.stage.clear();
        let mut rest = sprites.into_iter();
        let first = rest.next();
        if engaging && !carried.is_empty() {
            // 开场时场上已经有人的，先让他们入座：第一个人靠主侧，其余挑离他最远的空位。
            // 之后开口的人会去另一侧，原来站在主侧的人不会因为换人说话就被挪走。
            self.last_active = Some(0);
            for (k, sp) in carried.iter().cloned().enumerate() {
                if self.occupant_at(&sp.name).is_some() {
                    continue;
                }
                let seat = self
                    .host_seat_for(&sp.name)
                    .or_else(|| if k == 0 { Some(0) } else { self.pick_free_seat() });
                if let Some(i) = seat.filter(|i| self.seats[*i].is_none()) {
                    self.place(i, sp, false, false, true, frame);
                }
            }
            self.seat_speaker(frame, first, has_explicit_pos, switches);
            for sp in rest {
                if self.occupant_at(&sp.name).is_some() {
                    continue;
                }
                let seat = self.host_seat_for(&sp.name).or_else(|| self.pick_free_seat());
                if let Some(i) = seat.filter(|i| self.seats[*i].is_none()) {
                    self.place(i, sp, false, false, false, frame);
                }
            }
            return self.collect_sprites();
        }
        self.seat_speaker(frame, first, has_explicit_pos, switches);
        // 场上原有的其他角色（本来就在，不重播入场）和同句里其余有立绘的说话者（新入场），有空位就入座候场。
        let extras = carried
            .iter()
            .cloned()
            .map(|sp| (sp, true))
            .chain(rest.map(|sp| (sp, false)));
        for (sp, settling) in extras {
            if self.occupant_at(&sp.name).is_some() {
                continue;
            }
            // 主角模式只有两个位：主角回主侧，其余都算来客；交替模式挑离说话者最远的空位。
            let seat = self.host_seat_for(&sp.name).or_else(|| self.pick_free_seat());
            if let Some(i) = seat.filter(|i| self.seats[*i].is_none()) {
                self.place(i, sp, false, false, settling, frame);
            }
        }
        self.collect_sprites()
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
        if let Some(mut sp) = speaker {
            if let Some(meta) = sp.interactive.as_mut() {
                meta.switches = switches.clone();
            } else if !switches.is_empty() {
                sp.interactive = Some(InteractiveSpriteMeta {
                    switches: switches.clone(),
                    ..Default::default()
                });
            }

            let name = sp.name.clone();
            let target = self.target_seat(&name);
            // 其他座位退后待命（弱化方式是「退场」时直接滑出）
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
            let sign = if has_explicit_pos {
                sign_of(sp.x)
            } else {
                self.seat_sign(target, self.seats.len())
            };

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
                // 原先这个座位如果是别的角色，平滑滑出退场；清空同角色正在退场的残影
                self.exiting.retain(|s| s.sprite.name != name);
                self.exit_seat(target, frame);
                self.place(target, sp, true, has_explicit_pos, false, frame);
            }
            self.last_active = Some(target);
        } else {
            // 这一句没有带立绘的说话者（纯旁白）：当前场上的立绘保持但全部柔和退后待命
            for i in 0..self.seats.len() {
                self.deactivate_seat(i, frame);
            }
        }
        self.collect_sprites()
    }

    pub fn apply_normal_mode(&mut self, frame: u64, sprites: &mut Vec<SpriteState>, switches: &[PortraitSwitch]) {
        self.prune_exited(frame);
        let mut attached = false;
        for sp in sprites.iter_mut() {
            if !sp.persistent {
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

#[test]
    fn mixed_line_waits_until_two_portraits_are_on_stage() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn,weaken=dim", 0, &mut diag, 1);

        // [旁白,小明]：与没有立绘的旁白同句 → 不调用互动排位，小明留在预设位置
        let out = pm.arrange_dialog(10, vec![sprite_at("小明", 1200.0)], true, false, vec![]);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].x, 1200.0);
        assert!(out[0].interactive.is_none());

        // [小明,小红]：两个人同时出现 → 直接开场，说话者在主侧前排，另一位在对侧候场
        let out = pm.arrange_dialog(
            100,
            vec![sprite_at("小明", 1200.0), sprite_at("小红", 700.0)],
            false,
            false,
            vec![],
        );
        assert_eq!(out.len(), 2);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.x, 460.0);
        assert!(ming.primary);
        assert_eq!(ming.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.x, 1460.0);
        assert!(!hong.primary);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");
    }

    #[test]
    fn new_speaker_engages_with_someone_already_on_stage() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn,weaken=dim", 0, &mut diag, 1);
        // 只有一个有立绘的角色：照常站在预设位置，不开场
        let out = pm.arrange_dialog(10, vec![sprite_at("小明", 1200.0)], false, false, vec![]);
        assert!(out[0].interactive.is_none());

        // 小红第一次开口：场上已经有小明 → 两人就位。
        // 小明本来就在主侧，留在原方位退后待命；小红去另一侧前排。
        let out = pm.arrange_dialog(100, vec![sprite_at("小红", 700.0)], false, false, vec![]);
        assert_eq!(out.len(), 2);
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        assert!(hong.primary);
        assert_eq!(hong.x, 1460.0);
        assert_eq!(ming.x, 460.0);
        let iv = ming.interactive.as_ref().unwrap();
        assert_eq!(iv.role, "inactive");
        assert_eq!(iv.enter_dur, 0, "本来就在场上的人不重播入场");
        assert_eq!(iv.state_dur, 15, "补一段从前排退后待命的过渡");
    }

    #[test]
    fn mixed_line_stays_normal_even_with_someone_on_stage() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn", 0, &mut diag, 1);
        pm.arrange_dialog(10, vec![sprite_at("小明", 1200.0)], false, false, vec![]);
        // [旁白,小红]：虽然小明在场，但这一句有无立绘的说话者 → 仍按普通模式
        let out = pm.arrange_dialog(100, vec![sprite_at("小红", 700.0)], true, false, vec![]);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].name, "小红");
        assert_eq!(out[0].x, 700.0);
        assert!(out[0].interactive.is_none());
    }

    #[test]
    fn three_seat_turn_spreads_then_replaces_the_quietest() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn3,weaken=none", 0, &mut diag, 1);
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
    fn major_side_right_mirrors_the_seat_order() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn3,major=right", 0, &mut diag, 1);
        let first = pm.build_turn_or_host_sprites(0, Some(mk_sprite("甲")), false, vec![]);
        assert_eq!(first[0].x, 1460.0, "主侧在右时，0 号座位在最右");
        let both = pm.build_turn_or_host_sprites(30, Some(mk_sprite("乙")), false, vec![]);
        let yi = both.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(yi.x, 460.0, "离主侧最远的空位是另一端");
    }

}
