//! 指令执行调度能力：按排期顺序执行单条指令（`execute` / `run`），改写舞台状态并记录演出事件。
use super::*;

impl<'a> Sweep<'a> {
    pub(super) fn execute(&mut self, i: usize) {
        let st = self.plan.stmts[i];
        let ov = self.ov(st.line);
        self.drain_ends(st.start);
        self.cut(st.start);
        if ov.hidden {
            let stmt = &self.project.script[i];
            self.segments.push(Segment {
                index: self.segments.len(),
                line: st.line,
                start: st.start,
                end: st.start,
                frames: 0,
                kind: stmt.type_name().into(),
                label: "（已隐藏）".into(),
                raw: stmt.raw.clone(),
                chapter: self.chapter.clone(),
                scene: self.scene.clone(),
                transition: Transition::default(),
                dialogue: None,
                note: ov.note.clone().unwrap_or_default(),
                hidden: true,
                stmt_start: st.start,
                stmt_end: st.start,
                track: st.track,
                block: st.block,
                ..Default::default()
            });
            return;
        }
        let before = self.oneshot_values();
        // Echo ScriptParser.py:1884/2017/2157/2455/2486：BGM_queue 在下一个占时间的
        // 画面段（对白/背景/等待/血量/骰子等）开头弹出；放置行锚点与纯叠加效果不消费。
        let mut bgm_event: Option<AudioEvent> = None;
        if consumes_bgm_queue(&st, &self.project.script[i]) {
            if let Some(next) = self.bgm_queue.pop_front() {
                let stopped = next.is_empty()
                    || next == "stop"
                    || next.eq_ignore_ascii_case("NA");
                self.scene.music = if stopped { None } else { Some(next.clone()) };
                bgm_event = Some(AudioEvent {
                    name: if stopped { "stop".into() } else { next },
                    kind: "bgm".into(),
                    delay: 0,
                    frame: st.start,
                    voice: false,
                    asterisk: None,
                    line: st.line,
                });
            }
        }
        self.run(i, &ov, st.start, st.frames);
        if let Some(ev) = bgm_event {
            self.global_audio.push(ev.clone());
            self.audio_by_line.entry(ev.line).or_default().push(ev);
        }
        if st.frames > 0 {
            self.adopt_oneshots(i, before);
            self.cur_trans = self.pending.take().filter(|t| t.frames > 0).map(|t| {
                let f = t.frames;
                (t, st.start, st.start + f, self.prev_real())
            });
            self.active.push(i);
            self.last_started = Some(i);
            self.ends.push(Reverse((st.start + st.frames, i)));
        } else {
            // 不占时间的指令留一条 0 帧的记录，界面才能按行号找到它
            let mut seg = Segment {
                index: self.segments.len(),
                start: st.start,
                end: st.start,
                frames: 0,
                scene: self.scene.clone(),
                chapter: self.chapter.clone(),
                ..Default::default()
            };
            self.describe(&mut seg, Some(i));
            self.segments.push(seg);
        }
    }

    /// 执行一条指令：改画面、记演出事件。注释里的章节标记、演出段标记也会走到这里。
    fn run(&mut self, i: usize, ov: &LineOverride, start: u64, frames: u64) {
        let stmt = &self.project.script[i];
        let line = stmt.line;
        let st = self.plan.stmts[i];
        if self.plan.muted_tracks.contains(&st.track)
            && !matches!(stmt.kind, StatementKind::Extension { .. })
        {
            return;
        }
        self.pending = None;
        match &stmt.kind {
            StatementKind::Blank => {}
            StatementKind::Comment { text, section } => {
                if let Some(SectionMark::Start) = section {
                    let title = text.trim_start_matches('s').trim().to_string();
                    if let Some(prev) = self.chapter.take() {
                        self.chapters.push(Chapter {
                            title: prev,
                            start: self.chapter_start,
                            end: start,
                            line: self.chapter_line,
                        });
                    }
                    self.chapter = Some(title);
                    self.chapter_start = start;
                    self.chapter_line = line;
                    self.stop_loops(start, None);
                } else if let Some(SectionMark::End) = section {
                    if let Some(prev) = self.chapter.take() {
                        self.chapters.push(Chapter {
                            title: prev,
                            start: self.chapter_start,
                            end: start,
                            line: self.chapter_line,
                        });
                    }
                }
            }
            StatementKind::Dialog { .. } => {
                if let Some((owner, prev)) = self.last_dialogue.take() {
                    if self.active.contains(&owner) {
                        self.suspended.push((
                            owner,
                            prev,
                            self.scene
                                .sprites
                                .iter()
                                .filter(|s| !s.persistent)
                                .cloned()
                                .collect(),
                            self.scene
                                .bubbles
                                .iter()
                                .filter(|b| !b.persistent)
                                .cloned()
                                .collect(),
                        ));
                    }
                }
                let (am_transition, bb_transition, dialogue) =
                    self.exec_dialog(i, ov, frames);
                let line = self.project.script[i].line;
                self.dialog_transitions
                    .insert(line, (am_transition.clone(), bb_transition.clone()));
                self.last_dialogue = Some((i, dialogue));
                let chosen = if bb_transition.frames > am_transition.frames {
                    bb_transition
                } else {
                    am_transition
                };
                self.pending = Some(chosen);
            }
            StatementKind::Place {
                what,
                method,
                target,
                bubble,
            } => {
                match what {
                    PlaceKind::Background => {
                        if target == "NA" {
                            self.scene.background = None;
                        } else {
                            let key = layout::background_key(self.project, target);
                            let builtin_bg = matches!(
                                key.to_ascii_lowercase().as_str(),
                                "empty"
                                    | "black"
                                    | "white"
                                    | "greenscreen"
                                    | "notetext"
                                    | "none"
                                    | "na"
                            );
                            if !builtin_bg && !self.assets.contains(&key) && !key.is_empty() {
                                self.assets.push(key.clone());
                            }
                            if !self.media_index.contains_key(target.as_str()) {
                                self.diag.warn(
                                    EfError::new(
                                        "W_MEDIA_404",
                                        format!("找不到背景「{}」，使用渐变占位", target),
                                    )
                                    .at(line)
                                    .hint("检查背景名，或在媒体定义里补 Background"),
                                );
                            }
                            let bg_media = self.media_index.get(target.as_str()).copied();
                            let bg_pos = bg_media.and_then(|m| {
                                motion::resolve_media_pos(self.project, m, Some(&self.moved))
                            });
                            let bg_scale = bg_media
                                .and_then(|m| m.f("scale"))
                                .map(|s| if s > 0.0 { s } else { 1.0 })
                                .unwrap_or(1.0);
                            self.scene.background = Some(BackgroundState {
                                name: target.clone(),
                                key,
                                method: method
                                    .as_ref()
                                    .map(|m| m.method.clone())
                                    .unwrap_or_else(|| "cross".into()),
                                pos: bg_pos,
                                scale: bg_scale,
                            });
                        }
                        self.pending = self.pending_trans.take().or_else(|| {
                            Some(transition_for(
                                self.project,
                                method.as_ref(),
                                "bg",
                                &self.settings,
                            ))
                        });
                    }
                    PlaceKind::Animation => {
                        // 常驻立绘各自占 AmS1…AmS8；同名放置替换原槽，其余槽位保留，
                        // 因此最多 8 个常驻立绘可同时在线。NA 清空全部常驻立绘。
                        // Echo 语义：同一立绘再次放置（含组合 `(A,B)` 后再放 `(B)`）时，
                        // 旧组合中不再出现的成员必须消失，而不能作为残留常驻层留在舞台上。
                        let mut placed_slot: Option<usize> = None;
                        let parsed_group = parse_group_targets(target);
                        let members: Vec<String> = match &parsed_group {
                            Some(group) => group.clone(),
                            None => vec![target.clone()],
                        };
                        let mut reused_slot: Option<usize> = None;
                        if target == "NA" {
                            self.scene.sprites.retain(|s| !s.persistent);
                        } else {
                            self.scene.sprites.retain(|s| {
                                if !s.persistent {
                                    return true;
                                }
                                let same_name = s.name == *target
                                    || members.contains(&s.name);
                                let is_group = s.name.starts_with('(') || s.layers.len() > 1;
                                let overlaps_group = is_group
                                    && s.layers
                                        .iter()
                                        .any(|l| members.contains(&l.name));
                                if same_name || overlaps_group {
                                    if reused_slot.is_none() {
                                        reused_slot = Some(s.slot);
                                    }
                                    false
                                } else {
                                    true
                                }
                            });
                        }
                        if target != "NA" {
                            match parsed_group {
                                Some(group) if group.len() > 1 => {
                                    let slot = reused_slot
                                        .or_else(|| self.next_persistent_sprite_slot(Some(target)));
                                    if slot.is_none() {
                                        self.diag.error(persistent_sprite_limit_error(line, target));
                                    }
                                    let mut layers = Vec::with_capacity(group.len());
                                    let mut first_key = String::new();
                                    for gname in &group {
                                        let (mut ggeom, gkey) = layout::sprite_geom(
                                            self.project,
                                            gname,
                                            slot.unwrap_or(0),
                                        );
                                        if let Some((mx, my)) = self.moved.get(gname) {
                                            ggeom.x = *mx;
                                            ggeom.y = *my;
                                        }
                                        if first_key.is_empty() && !gkey.is_empty() {
                                            first_key = gkey.clone();
                                        }
                                        if !self.assets.contains(&gkey) && !gkey.is_empty() {
                                            self.assets.push(gkey.clone());
                                        }
                                        layers.push(SpriteLayer {
                                            name: gname.clone(),
                                            portrait: gkey,
                                            x: ggeom.x,
                                            y: ggeom.y,
                                            scale: if ggeom.mode == "natural" {
                                                ggeom.scale
                                            } else if ggeom.height > 0.0 {
                                                ggeom.height * ggeom.scale / 1000.0
                                            } else {
                                                1.0
                                            },
                                            fit: ggeom.mode,
                                        });
                                    }
                                    if let Some(slot) = slot {
                                        let sp = SpriteState {
                                            persistent: true,
                                            name: target.clone(),
                                            slot,
                                            x: 0.0,
                                            y: 0.0,
                                            scale: 1.0,
                                            fit: "natural".into(),
                                            alpha: ov.alpha.map(|a| a as f64).unwrap_or(100.0),
                                            brightness: 100.0,
                                            primary: false,
                                            portrait: first_key,
                                            expression: "default".into(),
                                            anchor: "top-left".into(),
                                            color: layout::color_for(target),
                                            layers,
                                            ..Default::default()
                                        };
                                        self.scene
                                            .sprites
                                            .retain(|s| !(s.persistent && s.name == *target));
                                        self.scene.sprites.push(sp);
                                        placed_slot = Some(slot);
                                    }
                                }
                                parsed => {
                                    let unwrapped = parsed.and_then(|mut v| v.pop());
                                    let single = unwrapped.as_ref().unwrap_or(target);
                                    let slot = reused_slot
                                        .or_else(|| self.next_persistent_sprite_slot(Some(single)));
                                    if slot.is_none() {
                                        self.diag.error(persistent_sprite_limit_error(line, single));
                                    }
                                    let media =
                                        self.media_index.get(single.as_str()).copied();
                                    let (mut geom, key) = layout::sprite_geom(
                                        self.project,
                                        single,
                                        slot.unwrap_or(0),
                                    );
                                    if let Some((mx, my)) = self.moved.get(single) {
                                        geom.x = *mx;
                                        geom.y = *my;
                                    }
                                    if !self.assets.contains(&key) && !key.is_empty() {
                                        self.assets.push(key.clone());
                                    }
                                    if media.is_none() {
                                        self.diag.warn(
                                            EfError::new(
                                                "W_MEDIA_404",
                                                format!("找不到立绘/物件「{}」，已用占位", single),
                                            )
                                            .at(line)
                                            .hint("补媒体定义，或换一个已存在的名字"),
                                        );
                                    }
                                    let curve_path =
                                        self.moved_curves.get(single).cloned().or_else(|| {
                                            media.and_then(|m| {
                                                layout::curve_for_media(
                                                    self.project,
                                                    m,
                                                    start,
                                                    Some(&self.moved),
                                                )
                                            })
                                        });
                                    let layers = layout::sprite_layers(
                                        self.project,
                                        single,
                                        Some(&self.moved),
                                    );
                                    for l in &layers {
                                        if !l.portrait.is_empty()
                                            && !self.assets.contains(&l.portrait)
                                        {
                                            self.assets.push(l.portrait.clone());
                                        }
                                    }
                                    let sprite_meta =
                                        layout::sprite_anim_meta(self.project, single, "", 0);
                                    if let Some(ref sm) = sprite_meta {
                                        for p in [&sm.eye, &sm.mouth] {
                                            if !p.is_empty() && !self.assets.contains(p) {
                                                self.assets.push(p.clone());
                                            }
                                        }
                                    }
                                    if let Some(slot) = slot {
                                        let sp = SpriteState {
                                            persistent: true,
                                            name: single.clone(),
                                            slot,
                                            layer: String::new(),
                                            x: geom.x,
                                            y: geom.y,
                                            scale: if geom.mode == "natural" {
                                                geom.scale
                                            } else if geom.height > 0.0 {
                                                geom.height * geom.scale / 1000.0
                                            } else {
                                                1.0
                                            },
                                            fit: geom.mode.clone(),
                                            alpha: ov.alpha.map(|a| a as f64).unwrap_or(100.0),
                                            brightness: 100.0,
                                            primary: false,
                                            portrait: key,
                                            expression: "default".into(),
                                            anchor: geom.anchor,
                                            color: layout::color_for(single),
                                            mirror: false,
                                            interactive: None,
                                            slide: None,
                                            sprite_meta,
                                            curve_path,
                                            layers,
                                        };
                                        self.scene
                                            .sprites
                                            .retain(|s| !(s.persistent && s.name == *single));
                                        self.scene.sprites.push(sp);
                                        placed_slot = Some(slot);
                                    }
                                }
                            }
                        }
                        // Echo：放置行的切换方法不作用在放置行自身，而作用于后续常驻区间（编译后处理）。
                        let placement_transition =
                            transition_for(self.project, method.as_ref(), "am", &self.settings);
                        self.placements.push(PlacementEvent {
                            kind: "am".into(),
                            target: target.clone(),
                            slot: placed_slot.unwrap_or(usize::MAX),
                            transition: if target == "NA" {
                                Transition::default()
                            } else {
                                placement_transition
                            },
                            line,
                            anchor_start: start,
                            anchor_end: start + frames,
                        });
                    }
                    PlaceKind::Bubble => {
                        // 常驻气泡各自占 BbS1…BbS8；同名/同聊天窗放置替换原槽，
                        // 其它常驻气泡保留，因此最多 8 个常驻气泡可同时在线。
                        // NA 清空全部常驻气泡。
                        let mut placed_slot: Option<usize> = None;
                        if target == "NA" {
                            self.scene.bubbles.retain(|b| !b.persistent);
                        }
                        if target != "NA" {
                            let text = bubble.as_ref().map(|b| b.main.clone()).unwrap_or_default();
                            let raw_header = bubble
                                .as_ref()
                                .map(|b| b.header.clone())
                                .unwrap_or_default();
                            // 常驻气泡的显示时长由后续画面决定，放置行本身不占帧；
                            // 不在这里按放置行长度丢弃文字效果。
                            let (effect, effect_frames) = resolve_tx_effect(
                                &self.settings,
                                bubble.as_ref().and_then(|b| b.text_effect.as_ref()),
                                u64::MAX,
                            );
                            let effect_delay = w2w_effect_delay(&effect, &self.settings);
                            if let Some(cw) = layout::chat_window_geom(self.project, target) {
                                let mut shown = String::new();
                                let mut chat = if bubble.is_some() {
                                    let (key, header) = layout::split_chat_header(&raw_header);
                                    shown = header.clone();
                                    if key.is_empty() {
                                        self.diag.error(
                                            EfError::new(
                                                "E_CHAT_KEY",
                                                format!(
                                                    "聊天窗「{}」的放置参数缺少「子键#头文本」",
                                                    cw.window
                                                ),
                                            )
                                            .at(line)
                                            .hint("例如：<bubble>:胶片(\"白#主持人\",\"正文\")"),
                                        );
                                        None
                                    } else {
                                        self.append_chat(
                                            &cw.window,
                                            &key,
                                            &header,
                                            &text,
                                            &effect,
                                            effect_frames,
                                            220.0,
                                            start,
                                            line,
                                        )
                                    }
                                } else {
                                    self.chat_bubble(
                                        &cw.window,
                                        cw.window.clone(),
                                        start,
                                        String::new(),
                                        "all".into(),
                                    )
                                };
                                if let Some(b) = chat.as_mut() {
                                    if let Some(slot) =
                                        self.next_persistent_bubble_slot(None, Some(&cw.window))
                                    {
                                        b.persistent = true;
                                        b.slot = slot;
                                        b.header = shown;
                                        self.put_chat_bubble(b.clone());
                                        placed_slot = Some(slot);
                                    } else {
                                        self.diag.error(persistent_bubble_limit_error(line, target));
                                    }
                                }
                            } else {
                                let geom = layout::bubble_geom(
                                    self.project,
                                    target,
                                    &raw_header,
                                    &text,
                                    &effect,
                                );
                                let spans = crate::richtext::echo_spans(
                                    &text,
                                    geom.is_rich_text,
                                    (!geom.glyphs.is_empty()).then_some(&geom.glyphs),
                                );
                                let headers = layout::resolve_bubble_headers(
                                    self.project,
                                    &geom,
                                    None,
                                    &raw_header,
                                );
                                let curve_path =
                                    self.moved_curves.get(target).cloned().or_else(|| {
                                        self.project
                                            .media
                                            .iter()
                                            .find(|m| m.name == *target)
                                            .and_then(|m| {
                                                layout::curve_for_media(
                                                    self.project,
                                                    m,
                                                    start,
                                                    Some(&self.moved),
                                                )
                                            })
                                    });
                                let (bx, by) =
                                    self.moved.get(target).copied().unwrap_or((geom.x, geom.y));
                                let slot = self.next_persistent_bubble_slot(Some(target), None);
                                if slot.is_none() {
                                    self.diag.error(persistent_bubble_limit_error(line, target));
                                }
                                if let Some(slot) = slot {
                                self.scene.bubbles.retain(|b| {
                                    !(b.persistent && b.media == *target && b.chat_history.is_none())
                                });
                                self.scene.bubbles.push(BubbleState {
                                    persistent: true,
                                    slot,
                                    layer: String::new(),
                                    start_frame: start,
                                    media: target.clone(),
                                    header: raw_header,
                                    text: text.clone(),
                                    image: geom.image.clone(),
                                    font: geom.font.clone(),
                                    image_scale: geom.image_scale,
                                    text_x: geom.text_x,
                                    text_y: geom.text_y,
                                    header_x: geom.header_x,
                                    header_y: geom.header_y,
                                    line_distance: geom.line_distance,
                                    header_font_size: geom.header_font_size,
                                    header_color: geom.header_color.clone(),
                                    spans,
                                    x: bx,
                                    y: by,
                                    w: geom.w,
                                    h: geom.h,
                                    font_size: geom.font_size,
                                    line_limit: geom.line_limit,
                                    shape: geom.shape,
                                    tail: geom.tail,
                                    align: geom.align,
                                    alpha: 100.0,
                                    effect,
                                    effect_frames,
                                    effect_delay,
                                    speed: 220.0,
                                    color: geom.fill,
                                    text_color: geom.text_color,
                    text_style: geom.text_style,
                                    name_plate: geom.name_plate,
                                    caption: geom.caption,
                                    chat_history: None,
                                    is_dynamic: geom.is_dynamic,
                                    mt_end: geom.mt_end,
                                    fill_mode: geom.fill_mode,
                                    fit_axis: geom.fit_axis,
                                    headers,
                                    main_hp_style: geom.main_hp_style,
                                    glyphs: geom.glyphs,
                                    glyph_scale: geom.glyph_scale,
                                    curve_path,
                                    vertical_align: geom.vertical_align,
                                    line_num_est: geom.line_num_est,
                                    text_rotate: geom.text_rotate,
                                    is_rich_text: geom.is_rich_text,
                                });
                                placed_slot = Some(slot);
                                }
                            }
                        }
                        // Echo：气泡放置的切换方法同样延后到后续常驻区间。
                        let placement_transition =
                            transition_for(self.project, method.as_ref(), "bb", &self.settings);
                        self.placements.push(PlacementEvent {
                            kind: "bb".into(),
                            target: target.clone(),
                            slot: placed_slot.unwrap_or(usize::MAX),
                            transition: if target == "NA" {
                                Transition::default()
                            } else {
                                placement_transition
                            },
                            line,
                            anchor_start: start,
                            anchor_end: start + frames,
                        });
                    }
                }
            }
            StatementKind::Set { target, value } => {
                if target.eq_ignore_ascii_case("BGM") {
                    self.diag.warn(
                        EfError::new("W_SET_BGM", "回声工坊不支持 <set:BGM>，请改用 <BGM>:音乐名")
                            .at(line),
                    );
                } else {
                    let text_val = setting_text(value);
                    self.interactive.apply_set(target, &text_val);
                    if let Some(flag) = dur_set_flag(target) {
                        self.settings.insert(flag.into(), "1".into());
                    }
                    self.settings.insert(target.clone(), text_val);
                }
            }
            StatementKind::Move { target, expr } => {
                if let PosExpr::Name(raw) = expr {
                    let cname = raw.trim_start_matches('$');
                    if let Some(curve) = self
                        .project
                        .media
                        .iter()
                        .find(|m| m.name == cname && m.media_type == "BezierCurve")
                    {
                        if let Some(points) =
                            motion::evaluate_bezier_curve(self.project, curve, Some(&self.moved))
                        {
                            if let Some(&(fx, fy)) = points.first() {
                                self.moved.insert(target.clone(), (fx as f64, fy as f64));
                            }
                            let track = CurveTrack {
                                start_frame: start,
                                points,
                            };
                            self.moved_curves.insert(target.clone(), track.clone());
                            for sp in self.scene.sprites.iter_mut() {
                                if sp.name == *target {
                                    sp.curve_path = Some(track.clone());
                                }
                            }
                            for b in self.scene.bubbles.iter_mut() {
                                if b.media == *target {
                                    b.curve_path = Some(track.clone());
                                }
                            }
                        }
                    }
                }
                if let Some((x, y)) = resolve_pos_with_moved(self.project, expr, &self.moved) {
                    let is_curve = matches!(expr, PosExpr::Name(raw) if self.project.media.iter().any(|m| m.name == raw.trim_start_matches('$') && m.media_type == "BezierCurve"));
                    self.moved.insert(target.clone(), (x, y));
                    if !is_curve {
                        self.moved_curves.remove(target);
                    }
                    let (_, key) = layout::sprite_geom(self.project, target, 0);
                    for sp in self.scene.sprites.iter_mut() {
                        if sp.name == *target || (!key.is_empty() && sp.portrait == key) {
                            sp.x = x;
                            sp.y = y;
                            if !is_curve {
                                sp.curve_path = None;
                            }
                        }
                    }
                    for b in self.scene.bubbles.iter_mut() {
                        if b.media == *target {
                            b.x = x;
                            b.y = y;
                            if !is_curve {
                                b.curve_path = None;
                            }
                        }
                    }
                } else {
                    self.diag.warn(
                        EfError::new(
                            "W_MOVE_POS",
                            format!("无法解析 <move:{target}> 的位置表达式"),
                        )
                        .at(line),
                    );
                }
            }
            StatementKind::Table { target, value } => {
                let parts: Vec<&str> = target.split('.').collect();
                let (name, subtype, col) = match parts.as_slice() {
                    [n, c] => (*n, None, *c),
                    [n, s, c] => (*n, Some(*s), *c),
                    _ => {
                        self.diag.warn(
                            EfError::new(
                                "W_TABLE_TARGET",
                                format!("无法解析表格目标 <table:{target}>"),
                            )
                            .at(line),
                        );
                        return;
                    }
                };
                let clean_val = value.trim().trim_matches(['\'', '"']).to_string();
                let mut matched = false;
                for row in &mut self.runtime_chars.to_mut().rows {
                    if row.name == name && subtype.is_none_or(|sub| row.subtype == sub) {
                        row.fields.insert(col.to_string(), clean_val.clone());
                        matched = true;
                    }
                }
                if !matched {
                    self.diag.warn(
                        EfError::new(
                            "W_TABLE_CHAR",
                            format!("角色表里找不到 <table:{target}> 对应的角色或差分"),
                        )
                        .at(line),
                    );
                }
                if col == "Header" {
                    for b in self.scene.bubbles.iter_mut().rev() {
                        if b.header == name || b.media == name {
                            b.header = clean_val.clone();
                            if let Some(first) = b.headers.first_mut() {
                                first.text = clean_val.clone();
                            }
                            break;
                        }
                    }
                }
            }
            StatementKind::Music { target } => {
                // Echo ScriptParser.py:2290：<BGM> 只入 BGM_queue，
                // 到下一个占时间的画面段开头才真正切换（stop 同样入队）。
                let queued = ov.music.clone().unwrap_or_else(|| target.clone());
                self.bgm_queue.push_back(queued);
            }
            StatementKind::Clear { target } => {
                if let Some(cw) = layout::chat_window_geom(self.project, target) {
                    // 原版 clear 只清对象里的历史；当前已放到画布上的快照要等下一次
                    // 裸放置或对白才会换成空历史。两个母窗彼此独立。
                    self.chat_histories.remove(&cw.window);
                } else {
                    self.scene.bubbles.retain(|b| b.media != *target);
                }
            }
            StatementKind::HitPoint {
                character,
                max,
                current,
                delta,
            } => {
                // 原版第四项是结束值。兼容旧稿的负数相对扣减，不改导出的原文。
                let finish = if *delta < 0 {
                    current.saturating_add(*delta)
                } else {
                    *delta
                };
                if *max <= 0 || finish < 0 || *max < finish.max(*current) || *current == finish {
                    self.diag.error(
                        EfError::new("E_HITPOINT", "血量起点和终点应在 0 到上限之间且不能相同")
                            .at(line),
                    );
                    return;
                }
                let hp = HpState {
                    max: *max,
                    current: *current,
                    begin: *current,
                    finish,
                    delta: finish - current,
                    start,
                    end: start + frames,
                };
                self.hp_stack.push((i, character.clone(), hp.clone()));
                self.scene.hp.insert(character.clone(), hp);
            }
            StatementKind::Dice { items } => {
                if items.len() > 4 {
                    self.diag.warn(
                        EfError::new(
                            "W_DICE_LIMIT",
                            "同屏最多显示四项，额外检定仍保留在剧本和时间轴",
                        )
                        .at(line),
                    );
                }
                let mut rolls = Vec::new();
                for d in items {
                    if d.faces == 0
                        || d.points > d.faces
                        || d.difficulty.is_some_and(|n| n > d.faces)
                    {
                        self.diag.error(
                            EfError::new(
                                "E_DICE",
                                format!("{}：面数须大于 0，目标与出目不能超过面数", d.label),
                            )
                            .at(line),
                        );
                        continue;
                    }
                    let mut roll = DiceRoll {
                        label: d.label.clone(),
                        faces: d.faces,
                        target: d.difficulty,
                        points: d.points,
                        roll: d.points,
                        ..Default::default()
                    };
                    roll.judge("COC", 0.05);
                    rolls.push(roll);
                }
                if !rolls.is_empty() {
                    let state = DiceState {
                        items: rolls,
                        rolled: true,
                        start,
                        end: start + frames,
                    };
                    self.dice_stack.push((i, state.clone()));
                    self.scene.dice = Some(state);
                }
            }
            StatementKind::Wait { .. } => {}
            StatementKind::Extension { name, body } => {
                let b = st
                    .block
                    .map(|b| b as usize)
                    .filter(|b| *b < self.plan.blocks.len());
                let (blk_len, blk_loop) = match b {
                    Some(b) => (
                        if self.plan.blocks[b].background {
                            self.plan.blocks[b].period
                        } else {
                            0
                        },
                        self.plan.blocks[b].background,
                    ),
                    None => (0, false),
                };
                let base = b.map(|b| self.plan.blocks[b].start).unwrap_or(start);
                if name == "at" {
                    // 排时间时已经用过，这里不留任何东西
                } else if name == "perf" {
                    if let Some(perf::PerfMark::Stop { name: target }) = perf::parse_perf_mark(body)
                    {
                        self.stop_loops(start, Some(&target));
                    }
                } else if name == "interactive" {
                    let muted = self.plan.muted_tracks.contains(&st.track);
                    if !muted {
                        self.interactive
                            .apply_directive(body, start, self.diag, line);
                        self.interactive
                            .sync_scene_sprites(start, &mut self.scene.sprites);
                    }
                } else {
                    let track = st.track;
                    let muted = self.plan.muted_tracks.contains(&track);
                    if !muted
                        && name == "act"
                        && body.trim_start().to_ascii_lowercase().starts_with("mirror")
                    {
                        self.interactive
                            .apply_directive(body, start, self.diag, line);
                        self.interactive
                            .sync_scene_sprites(start, &mut self.scene.sprites);
                    }
                    // 小眼睛：静音轨的事件照常排进时间轴（时间占着），但画面/声音副作用要回退。
                    // 只有确实静音时才快照 scene，避免每条指令都整表克隆。
                    let before_scene = if muted {
                        Some(self.scene.clone())
                    } else {
                        None
                    };
                    let ctx = perf::Ctx {
                        project: self.project,
                        line,
                        start,
                        frames,
                        rel: start - base,
                        block_len: blk_len,
                        block_loop: blk_loop,
                    };
                    let before = self.cues.len();
                    // 停用的「停止视频/粒子」不能截断其他轨道的事件。
                    let t = if muted {
                        perf::apply(
                            name,
                            body,
                            &ctx,
                            &mut self.scene,
                            &mut Vec::new(),
                            &mut self.cues,
                            &mut *self.diag,
                        )
                    } else {
                        perf::apply(
                            name,
                            body,
                            &ctx,
                            &mut self.scene,
                            &mut self.open,
                            &mut self.cues,
                            &mut *self.diag,
                        )
                    };
                    for k in before..self.cues.len() {
                        if let Some(map) = self.plan.time_maps.get(&line) {
                            self.cues[k].params.insert("timeMap".into(), map.clone());
                        }
                        self.cues[k].track = track;
                        self.cues[k].muted = muted;
                        if self.cues[k].loop_frames > 0 && self.cues[k].frames == 0 {
                            self.loops.push(k);
                        }
                    }
                    if let Some(scene) = before_scene {
                        self.scene = scene;
                        return;
                    }
                    if name == "transition" {
                        // 转场留给下一次换背景，不作用在自己这一行
                        self.pending_trans = t;
                    } else {
                        self.pending = t
                            .or_else(|| self.pending_trans.take())
                            .or_else(|| Some(transition_for(self.project, None, "bg", &self.settings)));
                    }
                }
            }
        }
        apply_override(&mut self.scene, ov);
    }

}
