//! 座位几何与状态维护：座位占用者、座位切换、进出场与精灵收集。
use super::*;
use crate::model::{InteractiveSpriteMeta, SpriteState};

impl SlotOccupant {
    pub(super) fn to_sprite(&self, cfg: &InteractiveConfig, mirrored: bool) -> SpriteState {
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
            // 退场精灵把动画类型编码在 weaken 的 exit:<mode> 中，前端按模式决定滑出/淡出/两者。
            weaken: if exiting {
                format!("exit:{}", self.exit_motion.as_str())
            } else {
                cfg.weaken.as_str().to_string()
            },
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
            exit_dx: match self.exit_motion {
                ExitMotion::Instant | ExitMotion::Fade => 0.0,
                ExitMotion::Slide | ExitMotion::SlideFade => self.sign * cfg.dist,
            },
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
pub(super) fn sign_of(x: f64) -> f64 {
    if x < 960.0 {
        -1.0
    } else if x > 960.0 {
        1.0
    } else {
        0.0
    }
}

pub(super) fn side_of_sign(sign: f64) -> Option<Side> {
    if sign < 0.0 {
        Some(Side::Left)
    } else if sign > 0.0 {
        Some(Side::Right)
    } else {
        None
    }
}

impl PortraitManager {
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
    pub(super) fn reshape(&mut self, frame: u64) {
        let n = self.seat_count();
        while self.seats.len() > n {
            if let Some(mut occ) = self.seats.pop().flatten() {
                occ.active = false;
                occ.was_active = false;
                self.start_exit(&mut occ, frame);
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
                occ.sprite.y = 1080.0 + y_off;
                occ.sprite.anchor = if natural {
                    "interactive-bottom".into()
                } else {
                    "bottom".into()
                };
            }
        }
    }

    /// 离 sp 当前 x 最近的空座位（按当前布局的座位锚点算）；没有空位返回 None。
    pub(super) fn nearest_free_seat(&self, x: f64, natural: bool) -> Option<usize> {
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
    pub(super) fn preserved_seat(&mut self, sp: &SpriteState) -> usize {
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

    /// 当前生效的退场预设：单独指定的覆盖优先，否则回退全局预设；未写帧数时用 out_dur。
    pub(super) fn exit_spec(&self) -> (ExitMotion, u64, f64) {
        let raw = self
            .cfg
            .exit_method_override
            .as_deref()
            .unwrap_or(self.cfg.exit_method_default.as_str());
        resolve_exit_spec(raw, self.cfg.out_dur, self.cfg.dist)
    }

    fn start_exit(&self, occ: &mut SlotOccupant, frame: u64) {
        let (motion, dur, _) = self.exit_spec();
        occ.exit_start = Some(frame);
        occ.exit_motion = motion;
        occ.exit_dur = if motion == ExitMotion::Instant {
            0
        } else {
            dur.max(1)
        };
    }

    /// 座位锚点：委托给 `seat_coords`（默认 `Linear` 保持 460/1460；natural 统一走底部中心归一化）。
    pub(super) fn anchor_x(&self, seat: usize, n: usize, natural: bool) -> f64 {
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
    pub(super) fn seat_sign(&self, seat: usize, n: usize) -> f64 {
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

    pub(super) fn occupant_at(&self, name: &str) -> Option<usize> {
        self.seats
            .iter()
            .position(|o| o.as_ref().is_some_and(|o| o.sprite.name == name))
    }

    /// 说话者的座位：已在场就坐原位；否则挑离最近发言者最远的空位；满座时最久没发言者让位。
    pub(super) fn target_seat(&mut self, name: &str) -> usize {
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
    pub(super) fn pick_free_seat(&self) -> Option<usize> {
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
    pub(super) fn place(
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
            sp.y = 1080.0 + y_off;
            sp.anchor = if natural {
                "interactive-bottom".into()
            } else {
                "bottom".into()
            };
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
            exit_motion: ExitMotion::SlideFade,
        });
    }

    /// 把已经在场/保留原位置的角色放进座位：不吸到锚点、不播入场滑入、不做弱化过渡。
    pub(super) fn place_kept(&mut self, seat: usize, sp: SpriteState, active: bool, frame: u64) {
        self.place(seat, sp, active, true, true, frame);
        if let Some(occ) = self.seats[seat].as_mut() {
            occ.state_dur = 0;
            occ.was_active = active;
            occ.keep_pos = true;
        }
    }

    /// 切到主角模式或调整 major 方位时，若主角已在对侧座位上，和对侧的人对调回主侧。
    pub(super) fn align_host_slot(&mut self) {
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
    pub(super) fn occupant_visual_pos(&self, occ: &SlotOccupant, frame: u64) -> (f64, f64) {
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

    pub(super) fn collect_sprites(&self) -> Vec<SpriteState> {
        let mut out = Vec::new();
        for occ in &self.exiting {
            // 直接替换：不产生退场帧。
            if occ.exit_start.is_some() && occ.exit_dur == 0 {
                continue;
            }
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

    /// 按方位清场：只清对应一侧的座位，中座不受影响；不指定方位则全部清空。
    pub(super) fn exit_side(&mut self, side: Option<Side>, frame: u64) {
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

    pub(super) fn exit_seat(&mut self, seat: usize, frame: u64) {
        if let Some(mut occ) = self.seats.get_mut(seat).and_then(Option::take) {
            occ.active = false;
            occ.was_active = false;
            self.start_exit(&mut occ, frame);
            self.exiting.push(occ);
        }
    }

    pub(super) fn exit_character(&mut self, name: &str, frame: u64) {
        let hits: Vec<usize> = (0..self.seats.len())
            .filter(|i| self.seats[*i].as_ref().is_some_and(|o| o.sprite.name == name))
            .collect();
        for i in hits {
            self.exit_seat(i, frame);
        }
    }

    pub(super) fn exit_all(&mut self, frame: u64) {
        self.exit_side(None, frame);
    }

    pub(super) fn deactivate_seat(&mut self, seat: usize, frame: u64) {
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
}
