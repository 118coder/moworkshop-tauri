//! 互动式对话演出系统（移植自 RMVA《又一对话框》YAWMP v5.1.0）。
//!
//! 负责统一管理五项互动能力：
//! 1. 【镜像翻转】按侧边（左/右）或角色独立水平镜像翻转。
//! 2. 【互动式对话】（Turn 模式）：双立绘在左右槽位交替发言与激活。
//! 3. 【互动式对话-主角模式】（Host 模式）：主角常驻主侧，其他角色在对侧轮换客席。
//! 4. 【角色交替进场退场】：进场滑入淡入、退场滑出淡出、未发言方支持 dim / opacity / blur / exit 弱化并退后下沉。
//! 5. 【立绘中途切换】：台词内 `\S[差分或立绘名]` / `[switch:...]` 按可见字符进度推算切换帧并随同帧播放确定性生效。

use std::collections::BTreeMap;

use crate::error::EfError;
use crate::layout;
use crate::model::{InteractiveSpriteMeta, PortraitSwitch, Project, SpriteState};
use crate::perf::parse_body;
use crate::richtext::InlineSwitch;
use crate::Diagnostics;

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
        }
    }
}

#[derive(Debug, Clone)]
struct SlotOccupant {
    side: Side,
    sprite: SpriteState,
    active: bool,
    was_active: bool,
    enter_start: u64,
    enter_dur: u64,
    state_start: u64,
    state_dur: u64,
    exit_start: Option<u64>,
    exit_dur: u64,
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
        let sign = self.side.dir_sign();
        s.primary = self.active && !exiting;
        s.slot = if self.side == Side::Left { 0 } else { 1 };
        s.interactive = Some(InteractiveSpriteMeta {
            role: role.to_string(),
            side: self.side.as_str().to_string(),
            weaken: cfg.weaken.as_str().to_string(),
            weaken_rate: cfg.rate,
            back_dx: sign * cfg.back,
            down_dy: cfg.down,
            enter_start: self.enter_start,
            enter_dur: self.enter_dur,
            enter_dx: sign * cfg.dist,
            state_start: self.state_start,
            state_dur: self.state_dur,
            was_active: self.was_active,
            exit_start: self.exit_start.unwrap_or(0),
            exit_dur: if exiting { self.exit_dur } else { 0 },
            exit_dx: sign * cfg.dist,
            switches: s
                .interactive
                .as_ref()
                .map(|m| m.switches.clone())
                .unwrap_or_default(),
        });
        s
    }
}

#[derive(Debug, Clone, Default)]
pub struct PortraitManager {
    pub cfg: InteractiveConfig,
    left: Option<SlotOccupant>,
    right: Option<SlotOccupant>,
    exiting: Vec<SlotOccupant>,
    last_active: Option<Side>,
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
                    self.exit_side(s, frame);
                } else {
                    self.exit_all(frame);
                }
            }
            _ => {
                if !p.legacy
                    && InteractiveMode::parse(&kind).is_none()
                    && !kind.is_empty()
                    && p.get("mode").is_none()
                {
                    diag.warn(
                        EfError::new(
                            "W_INTERACTIVE",
                            format!("未知互动对话指令「{}」，支持 mode=turn|host|normal / mirror / clear", kind),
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
        let resolved_side = side.or_else(|| {
            if self.left.as_ref().is_some_and(|s| s.sprite.name == char_name) {
                Some(Side::Left)
            } else if self.right.as_ref().is_some_and(|s| s.sprite.name == char_name) {
                Some(Side::Right)
            } else if scene_x < 960.0 {
                Some(Side::Left)
            } else {
                Some(Side::Right)
            }
        });
        match resolved_side {
            Some(Side::Left) => self.cfg.mirror_left,
            Some(Side::Right) => self.cfg.mirror_right,
            None => false,
        }
    }

    fn slot(&self, side: Side) -> Option<&SlotOccupant> {
        match side {
            Side::Left => self.left.as_ref(),
            Side::Right => self.right.as_ref(),
        }
    }

    fn slot_mut(&mut self, side: Side) -> &mut Option<SlotOccupant> {
        match side {
            Side::Left => &mut self.left,
            Side::Right => &mut self.right,
        }
    }

    /// 切到主角模式或调整 major 方位时，若主角已在对侧槽位上，自动迁移/对调到主侧
    fn align_host_slot(&mut self) {
        if self.cfg.host.is_empty() {
            return;
        }
        let maj = self.cfg.major_side;
        let opp = maj.opposite();
        if self
            .slot(opp)
            .as_ref()
            .is_some_and(|s| s.sprite.name == self.cfg.host)
        {
            let mut host_occ = self.slot_mut(opp).take();
            let mut other_occ = self.slot_mut(maj).take();
            if let Some(ref mut h) = host_occ {
                h.side = maj;
                h.sprite.x = maj.anchor_x(h.sprite.fit == "natural");
            }
            if let Some(ref mut o) = other_occ {
                o.side = opp;
                o.sprite.x = opp.anchor_x(o.sprite.fit == "natural");
            }
            *self.slot_mut(maj) = host_occ;
            *self.slot_mut(opp) = other_occ;
        }
    }

    fn collect_sprites(&self) -> Vec<SpriteState> {
        let mut out = Vec::new();
        for occ in &self.exiting {
            let m = self.is_mirrored(&occ.sprite.name, Some(occ.side), occ.sprite.x);
            out.push(occ.to_sprite(&self.cfg, m));
        }
        if let Some(occ) = &self.left {
            let m = self.is_mirrored(&occ.sprite.name, Some(Side::Left), occ.sprite.x);
            out.push(occ.to_sprite(&self.cfg, m));
        }
        if let Some(occ) = &self.right {
            let m = self.is_mirrored(&occ.sprite.name, Some(Side::Right), occ.sprite.x);
            out.push(occ.to_sprite(&self.cfg, m));
        }
        out.sort_by_key(|s| s.primary);
        out
    }

    /// 让 <interactive> 指令（如 clear / mirror）在非对话行上也能立刻刷新 scene.sprites
    pub fn sync_scene_sprites(&mut self, frame: u64, sprites: &mut Vec<SpriteState>) {
        self.prune_exited(frame);
        let has_slots =
            self.left.is_some() || self.right.is_some() || !self.exiting.is_empty();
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

    fn exit_side(&mut self, side: Side, frame: u64) {
        if let Some(mut occ) = self.slot_mut(side).take() {
            occ.active = false;
            occ.was_active = false;
            occ.exit_start = Some(frame);
            occ.exit_dur = self.cfg.out_dur.max(1);
            self.exiting.push(occ);
        }
    }

    fn exit_character(&mut self, name: &str, frame: u64) {
        if self.left.as_ref().is_some_and(|s| s.sprite.name == name) {
            self.exit_side(Side::Left, frame);
        }
        if self.right.as_ref().is_some_and(|s| s.sprite.name == name) {
            self.exit_side(Side::Right, frame);
        }
    }

    fn exit_all(&mut self, frame: u64) {
        self.exit_side(Side::Left, frame);
        self.exit_side(Side::Right, frame);
    }

    fn deactivate_side(&mut self, side: Side, frame: u64) {
        if self.cfg.weaken == WeakenType::Exit {
            self.exit_side(side, frame);
            return;
        }
        let dur = self.cfg.dur;
        if let Some(occ) = self.slot_mut(side).as_mut() {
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
        });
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

    pub fn build_turn_or_host_sprites(
        &mut self,
        frame: u64,
        speaker_sprite: Option<SpriteState>,
        has_explicit_pos: bool,
        switches: Vec<PortraitSwitch>,
    ) -> Vec<SpriteState> {
        self.prune_exited(frame);

        if let Some(mut sp) = speaker_sprite {
            if let Some(meta) = sp.interactive.as_mut() {
                meta.switches = switches.clone();
            } else if !switches.is_empty() {
                sp.interactive = Some(InteractiveSpriteMeta {
                    switches: switches.clone(),
                    ..Default::default()
                });
            }

            let name = sp.name.clone();
            let target_side = match self.cfg.mode {
                InteractiveMode::Normal => self.cfg.major_side,
                InteractiveMode::Turn => {
                    if self.left.as_ref().is_some_and(|s| s.sprite.name == name) {
                        Side::Left
                    } else if self.right.as_ref().is_some_and(|s| s.sprite.name == name) {
                        Side::Right
                    } else if let Some(prev) = self.last_active {
                        prev.opposite()
                    } else {
                        self.cfg.major_side
                    }
                }
                InteractiveMode::Host => {
                    if self.cfg.host.is_empty() {
                        self.cfg.host = name.clone();
                    }
                    if name == self.cfg.host {
                        self.cfg.major_side
                    } else {
                        self.cfg.major_side.opposite()
                    }
                }
            };

            let other_side = target_side.opposite();
            self.deactivate_side(other_side, frame);

            if !has_explicit_pos {
                let natural = sp.fit == "natural";
                sp.x = target_side.anchor_x(natural);
                if !natural {
                    sp.y = 1080.0;
                    sp.anchor = "bottom".into();
                }
            }

            let dur = self.cfg.dur;
            let in_dur = self.cfg.in_dur;
            let same_on_slot = self
                .slot(target_side)
                .as_ref()
                .is_some_and(|s| s.sprite.name == name);

            if same_on_slot {
                if let Some(occ) = self.slot_mut(target_side).as_mut() {
                    let was_active = occ.active;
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
                }
            } else {
                // 原先这一侧如果是别的角色，平滑滑出退场；清空同角色正在退场的残影
                self.exiting.retain(|s| s.sprite.name != name);
                self.exit_side(target_side, frame);
                *self.slot_mut(target_side) = Some(SlotOccupant {
                    side: target_side,
                    sprite: sp,
                    active: true,
                    was_active: true,
                    enter_start: frame,
                    enter_dur: in_dur,
                    state_start: frame,
                    state_dur: 0,
                    exit_start: None,
                    exit_dur: 0,
                });
            }
            self.last_active = Some(target_side);
        } else {
            // 纯旁白：当前场上的立绘保持但全部柔和退后待命
            self.deactivate_side(Side::Left, frame);
            self.deactivate_side(Side::Right, frame);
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
                let m = self.is_mirrored(&occ.sprite.name, Some(occ.side), occ.sprite.x);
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

}
