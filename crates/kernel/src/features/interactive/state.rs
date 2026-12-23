//! 互动状态应用：场景精灵同步、开关/回位滑动与普通模式处理。
use super::seats::side_of_sign;
use super::*;
use crate::model::{InteractiveSpriteMeta, PortraitSwitch, SpriteSlide, SpriteState};

impl PortraitManager {
    /// 关闭互动模式：记下座位上角色当前所在位置，清空座位；下一次普通对白据此从座位滑回普通站位。
    pub(super) fn begin_return(&mut self, frame: u64) {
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
    pub(super) fn apply_open_slide(&mut self, frame: u64, sprites: &mut [SpriteState]) {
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
            if occ.exit_start.is_some() && occ.exit_dur == 0 {
                continue;
            }
            if !sprites.iter().any(|s| s.name == occ.sprite.name) {
                let m = self.is_mirrored(&occ.sprite.name, side_of_sign(occ.sign), occ.sprite.x);
                sprites.push(occ.to_sprite(&self.cfg, m));
            }
        }
    }
}
