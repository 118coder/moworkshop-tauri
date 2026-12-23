//! 互动指令与设置解析：`<set:*>` 开关、`<interactive:*>` 子命令、镜像查询。
use super::seats::side_of_sign;
use super::*;
use crate::error::EfError;
use crate::perf::parse_body;
use crate::Diagnostics;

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
            // 全局互动退场预设：与 <设置:默认立绘切换>: / am_method_default 同构，
            // 取 <方法=帧数>（如 <cross=15> / <fade=12> / <slide> / <replace>），未写帧数时沿用 out_dur。
            "interactive_exit_method_default" | "exit_method_default" => {
                let raw = val.trim().trim_start_matches('<').trim_end_matches('>').trim();
                self.cfg.exit_method_default = if raw.is_empty() || raw.eq_ignore_ascii_case("default") {
                    "slidefade".into()
                } else {
                    raw.to_string()
                };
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
        // 单独指定退场效果：exit=/exit_method=/exit_effect=（如 exit=fade,exit=cross=15,exit=slide）。
        // 留空、default、预设、全局 会清掉本次覆盖，自动回退到全局预设（<设置:默认互动退场>:）。
        if let Some(v) = ["exit", "exit_method", "exit_effect", "退场效果", "退场"]
            .iter()
            .find_map(|k| p.get(k))
            .map(str::trim)
        {
            let low = v.to_ascii_lowercase();
            if v.is_empty() || matches!(low.as_str(), "default" | "global" | "preset" | "预设" | "全局" | "默认") {
                self.cfg.exit_method_override = None;
            } else {
                self.cfg.exit_method_override = Some(v.to_string());
            }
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
}
