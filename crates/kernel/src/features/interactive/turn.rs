//! 发言编排：单席制、多席位交替与主角模式的入座、切换和同句立绘更新。
use super::seats::sign_of;
use super::*;
use crate::model::{InteractiveSpriteMeta, PortraitSwitch, SpriteState};

impl PortraitManager {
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
                sp.y = 1080.0;
                sp.anchor = if natural {
                    "interactive-bottom".into()
                } else {
                    "bottom".into()
                };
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
                    sp.y = 1080.0;
                    sp.anchor = if natural {
                        "interactive-bottom".into()
                    } else {
                        "bottom".into()
                    };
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
            next.y = 1080.0;
            next.anchor = if natural {
                "interactive-bottom".into()
            } else {
                "bottom".into()
            };
        }
        if let Some(occ) = self.seats[seat].as_mut() {
            occ.sprite = next;
            occ.sign = sign;
            occ.keep_pos = keep;
            occ.seat = seat;
        }
    }
}
