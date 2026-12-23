//! 对白执行能力：重建说话/陪衬立绘、生成气泡与逐字显示参数、写入本句淡入 cue、算出本句转场。
use super::*;

impl<'a> Sweep<'a> {
    /// 台词：重建立绘、生成气泡，算出这句的转场
    pub(super) fn exec_dialog(
        &mut self,
        i: usize,
        ov: &LineOverride,
        frames: u64,
    ) -> (Transition, Transition, DialogueInfo) {
        let stmt = &self.project.script[i];
        let line = stmt.line;
        let stmt_start = self.plan.stmts[i].start;
        let (characters, inline_method, text, text_effect, sounds) = match &stmt.kind {
            StatementKind::Dialog {
                characters,
                inline_method,
                text,
                text_effect,
                sounds,
            } => (characters, inline_method, text, text_effect, sounds),
            _ => unreachable!(),
        };
        self.emit_line_fade_cues(stmt, ov, frames, stmt_start);
        let inline_ev = crate::richtext::extract_inline_events(text);
        let clean_text = &inline_ev.clean_raw;
        let project = self.project;
        // Echo ScriptParser.py:1856-1883：SE/Voice 延迟与星标语音时机按帧写入时间轴。
        let audio_events = build_dialog_audio_events(project, sounds, &self.settings, stmt_start, frames, line);
        if !audio_events.is_empty() {
            self.global_audio.extend(audio_events.clone());
            self.audio_by_line
                .entry(line)
                .or_default()
                .extend(audio_events);
        }
        self.scene.bubbles.retain(|b| b.persistent);
        self.scene.sprites.retain(|s| s.persistent);
        let mut speakers: Vec<SpeakerInfo> = vec![];
        let mut built_sprites: Vec<SpriteState> = vec![];
        let mut built_explicit_pos = false;
        let (effect, effect_frames) = resolve_tx_effect(&self.settings, text_effect.as_ref(), frames);
        let spans = dialog_main_spans(clean_text);
        let voice_asset = voice_asset_from_sounds(project, sounds);
        let voice_delay = if voice_asset.is_empty() {
            0
        } else {
            (num_setting(&self.settings, "asterisk_pause", 20.0) / 2.0) as u64
        };
        let (am_method_spec, bb_method_spec) =
            dialog_method_specs(project, i, inline_method, &self.settings);

        // 语义站位（# mw-pos:行 dist= pos=）：把「远/中/近 × 左/中左/中/中右/右」映射到设计基准坐标。
        // 先取出来再进循环，避免同时借用 self.plan 与 self.scene。
        let stage_pos = self
            .plan
            .positions
            .get(&(line as u32))
            .map(|(d, p)| {
                if d.is_empty() && p.is_empty() {
                    None
                } else {
                    Some(stage_position(d, p))
                }
            })
            .unwrap_or(None);

        for (idx, cr) in characters.iter().enumerate() {
            let subtype = cr.subtype.clone().unwrap_or_else(|| "default".into());
            let row_id = self.char_index.find(&cr.name, &subtype);
            let row = row_id.map(|id| &self.runtime_chars.rows[id]);
            if row.is_none() {
                self.diag.error(
                    EfError::new(
                        "E_CHAR_404",
                        format!("角色表里找不到「{}」，本行按临时角色渲染", cr.name),
                    )
                    .at(line)
                    .hint("补一行角色，或把方括号里的名字改成已有角色"),
                );
            } else if cr.subtype.is_some() && row.map(|r| r.subtype != subtype).unwrap_or(false) {
                self.diag.warn(
                    EfError::new(
                        "W_CHAR_SUBTYPE",
                        format!("「{}」没有差分「{}」，已回退到默认差分", cr.name, subtype),
                    )
                    .at(line)
                    .hint("改成已有的差分，或在角色表里补一条"),
                );
            }
            let primary = idx == 0;
            let alpha = character_alpha(primary, cr.alpha, ov.alpha, &self.settings);
            let brightness = if primary {
                100.0
            } else {
                num_setting(&self.settings, "secondary_brightness", 100.0)
            };
            let color = layout::color_for(&cr.name);
            let (portrait, expr) = layout::portrait_for(project, &cr.name, &subtype);
            let binding = row
                .and_then(|r| r.get("Animation"))
                .map(str::trim)
                .filter(|v| !v.is_empty());
            let orig_binding = row_id.map(|id| &project.characters.rows[id])
                .and_then(|r| r.get("Animation"))
                .map(str::trim)
                .filter(|v| !v.is_empty());
            let anim_overridden = binding != orig_binding;
            let animation = binding.unwrap_or("NA");
            if animation != "NA" {
                let (mut geom, key) = layout::sprite_geom(project, animation, idx);
                let user_moved = if let Some((mx, my)) = self.moved.get(animation) {
                    geom.x = *mx;
                    geom.y = *my;
                    true
                } else {
                    false
                };
                // 站位格以脚底中心为落点。原图模式的坐标本来是左上角，不能直接套用脚底坐标。
                if let Some((sx, sy, sscale)) = stage_pos.filter(|_| primary) {
                    if geom.mode == "natural" {
                        geom.mode = "height".into();
                        geom.height = 1000.0;
                        geom.scale = 1.0;
                    }
                    geom.anchor = "bottom".into();
                    geom.scale *= sscale;
                    geom.x = sx;
                    // 放大时让画框裁掉腿而非头，保留 24 像素头顶余量。
                    geom.y = sy.max(geom.height * geom.scale + 24.0);
                }
                if idx == 0 && (user_moved || stage_pos.is_some()) {
                    built_explicit_pos = true;
                }
                if self.media_index.contains_key(animation) {
                    if !self.assets.contains(&key) && !key.is_empty() {
                        self.assets.push(key.clone());
                    }
                } else {
                    self.diag.warn(
                        EfError::new(
                            "W_MEDIA_404",
                            format!("找不到立绘媒体「{}」，先画占位剪影", animation),
                        )
                        .at(line)
                        .hint("在媒体定义里补 Animation，或把角色表的 Animation 改成 NA"),
                    );
                }
                let curve_path = self.moved_curves.get(animation).cloned().or_else(|| {
                    self.media_index.get(animation).copied()
                        .and_then(|m| {
                            layout::curve_for_media(project, m, stmt_start, Some(&self.moved))
                        })
                });
                let layers = layout::sprite_layers(project, animation, Some(&self.moved));
                for l in &layers {
                    if !l.portrait.is_empty() && !self.assets.contains(&l.portrait) {
                        self.assets.push(l.portrait.clone());
                    }
                }
                let sprite_meta = layout::sprite_anim_meta(
                    project,
                    animation,
                    if primary { &voice_asset } else { "" },
                    if primary { voice_delay } else { 0 },
                );
                if let Some(ref sm) = sprite_meta {
                    for p in [&sm.eye, &sm.mouth] {
                        if !p.is_empty() && !self.assets.contains(p) {
                            self.assets.push(p.clone());
                        }
                    }
                }
                let sp = SpriteState {
                    persistent: false,
                    name: cr.name.clone(),
                    slot: idx,
                    x: geom.x,
                    y: geom.y,
                    scale: if geom.mode == "natural" {
                        geom.scale
                    } else if geom.height > 0.0 {
                        geom.height * geom.scale / 1000.0
                    } else {
                        geom.scale
                    },
                    fit: geom.mode.clone(),
                    alpha,
                    brightness,
                    primary,
                    portrait: if !anim_overridden && !portrait.is_empty() {
                        portrait.clone()
                    } else {
                        key.clone()
                    },
                    expression: expr.clone(),
                    anchor: geom.anchor.clone(),
                    color: color.clone(),
                    sprite_meta,
                    curve_path,
                    layers,
                    ..Default::default()
                };
                if let Some(prev) = built_sprites.iter_mut().find(|s| s.name == sp.name) {
                    *prev = sp;
                } else {
                    built_sprites.push(sp);
                }
            } else if row.is_some()
                && binding.is_none()
                && !is_narration(&cr.name)
                && portrait.is_empty()
            {
                self.diag.warn(
                    EfError::new(
                        "W_PORTRAIT_404",
                        format!("「{}」没有填写立绘，画外音请设为 NA", cr.name),
                    )
                    .at(line)
                    .hint("到右侧检查器给它选一张立绘"),
                );
            }

            let bubble_name = (if primary { ov.bubble.clone() } else { None })
                .or_else(|| row.and_then(|r| r.get("Bubble")).map(|s| s.to_string()))
                .unwrap_or_else(|| "NA".to_string());
            if primary && bubble_name != "NA" {
                let speed = ov.text_speed.unwrap_or_else(|| {
                    row_speed(project, row, &self.settings)
                });
                if let Some((window, key)) = bubble_name
                    .split_once(':')
                    .filter(|(w, _)| layout::chat_window_geom(project, w).is_some())
                {
                    // 原版头文本来自子气泡的 ht_target 列，而不是角色名。
                    let target = layout::bubble_source(project, &bubble_name)
                        .and_then(|(m, _)| m.s("ht_target"))
                        .unwrap_or("Name");
                    let shown = row
                        .and_then(|r| r.get(target))
                        .filter(|v| !v.is_empty())
                        .unwrap_or(&cr.name)
                        .to_string();
                    if let Some(b) = self.append_chat(
                        window,
                        key,
                        &shown,
                        clean_text,
                        &effect,
                        effect_frames,
                        speed,
                        self.plan.stmts[i].start,
                        line,
                    ) {
                        self.put_chat_bubble(b);
                    }
                } else if layout::chat_window_geom(project, &bubble_name).is_some() {
                    self.diag.warn(
                        EfError::new(
                            "W_CHAT_SUBKEY",
                            format!("角色气泡「{}」只写了母窗，没有指定聊天窗子键", bubble_name),
                        )
                        .at(line)
                        .hint("改成「母窗:子键」，例如「胶片:白」"),
                    );
                    if let Some(b) = self.chat_bubble(
                        &bubble_name,
                        bubble_name.clone(),
                        self.plan.stmts[i].start,
                        cr.name.clone(),
                        effect.clone(),
                    ) {
                        self.put_chat_bubble(b);
                    }
                } else {
                    // 几何由媒体、头名、效果决定；文字、动态表头、移动和曲线仍逐句计算。
                    let key = (bubble_name.clone(), cr.name.clone(), effect.clone());
                    let geom = if let Some(geom) = self.bubble_cache.get(&key) {
                        geom.clone()
                    } else {
                        let geom = layout::bubble_geom(project, &bubble_name, &cr.name, text, &effect);
                        if self.bubble_cache.len() < 256 {
                            self.bubble_cache.insert(key, geom.clone());
                        }
                        geom
                    };
                    if layout::bubble_source(project, &bubble_name).is_none() {
                        self.diag.warn(
                            EfError::new(
                                "W_BUBBLE_404",
                                format!("找不到气泡媒体「{}」，已用内置样式", bubble_name),
                            )
                            .at(line)
                            .hint("在媒体定义里补 Bubble，或把角色表的 Bubble 改成 NA"),
                        );
                    }
                    let bubble_spans = crate::richtext::echo_spans(
                        clean_text,
                        geom.is_rich_text,
                        (!geom.glyphs.is_empty()).then_some(&geom.glyphs),
                    );
                    let headers = layout::resolve_bubble_headers(project, &geom, row, &cr.name);
                    let curve_path = self.moved_curves.get(&bubble_name).cloned().or_else(|| {
                        layout::bubble_source(project, &bubble_name).and_then(|(m, _)| {
                            layout::curve_for_media(project, m, stmt_start, Some(&self.moved))
                        })
                    });
                    let (bx, by) = self
                        .moved
                        .get(&bubble_name)
                        .copied()
                        .unwrap_or((geom.x, geom.y));
                    if !geom.image.is_empty() && !self.assets.contains(&geom.image) {
                        self.assets.push(geom.image.clone());
                    }
                    for gpath in geom.glyphs.values() {
                        if !gpath.is_empty() && !self.assets.contains(gpath) {
                            self.assets.push(gpath.clone());
                        }
                    }
                    if let Some(hp) = &geom.main_hp_style {
                        for p in [&hp.fg_path, &hp.bg_path] {
                            if !p.is_empty() && !self.assets.contains(p) {
                                self.assets.push(p.clone());
                            }
                        }
                    }
                    for h in &headers {
                        if let Some(hp) = &h.hp_style {
                            for p in [&hp.fg_path, &hp.bg_path] {
                                if !p.is_empty() && !self.assets.contains(p) {
                                    self.assets.push(p.clone());
                                }
                            }
                        }
                    }
                    self.scene.bubbles.push(BubbleState {
                        persistent: false,
                        slot: 0,
                        layer: String::new(),
                        start_frame: self.plan.stmts[i].start,
                        media: bubble_name.clone(),
                        header: cr.name.clone(),
                        text: clean_text.to_string(),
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
                        spans: bubble_spans,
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
                        effect: effect.clone(),
                        effect_frames,
                        effect_delay: w2w_effect_delay(&effect, &self.settings),
                        speed,
                        color: geom.fill,
                        text_color: geom.text_color,
                    text_style: geom.text_style,
                        name_plate: geom.name_plate && !is_narration(&cr.name),
                        caption: geom.caption || is_narration(&cr.name),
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
                }
            }

            speakers.push(SpeakerInfo {
                name: cr.name.clone(),
                subtype,
                alpha: alpha as u32,
                color,
                portrait,
                bubble: bubble_name,
            });
        }

        // 说话者气泡的台词速度写回（供前端逐字）
        for b in self.scene.bubbles.iter_mut().filter(|b| !b.persistent) {
            if let Some(sp) = speakers.iter().find(|s| s.name == b.header) {
                b.speed = ov.text_speed.unwrap_or_else(|| {
                    let row = self.char_index.find(&sp.name, &sp.subtype).map(|i| &self.runtime_chars.rows[i]);
                    row_speed(project, row, &self.settings)
                });
            }
        }

        let main_speaker_name = built_sprites
            .first()
            .map(|s| s.name.clone())
            .or_else(|| speakers.first().map(|s| s.name.clone()))
            .unwrap_or_default();
        let resolved_switches = if !inline_ev.switches.is_empty() && !main_speaker_name.is_empty() {
            crate::interactive::PortraitManager::resolve_switches(
                project,
                &main_speaker_name,
                &inline_ev.switches,
                crate::interactive::SwitchTiming {
                    line,
                    start: stmt_start,
                    dur_frames: frames,
                    visible_len: inline_ev.visible_len,
                },
                &mut self.assets,
                self.diag,
            )
        } else {
            vec![]
        };

        for sh in &inline_ev.shakes {
            let rel = if inline_ev.visible_len == 0 || frames <= 1 {
                0
            } else {
                ((sh.char_offset as u64).saturating_mul(frames)
                    / (inline_ev.visible_len as u64).max(1))
                .min(frames.saturating_sub(1))
            };
            let mut params = BTreeMap::new();
            params.insert("amp".into(), format!("{}", sh.amp));
            params.insert(
                "box".into(),
                if sh.is_box { "1".into() } else { "0".into() },
            );
            self.cues.push(Cue {
                id: "act.shake".into(),
                line,
                start: stmt_start + rel,
                frames: sh.dur,
                kind: "act".into(),
                target: if sh.is_box {
                    String::new()
                } else {
                    main_speaker_name.clone()
                },
                params,
                ..Default::default()
            });
        }

        if self.interactive.cfg.mode == crate::interactive::InteractiveMode::Normal {
            for sp in built_sprites {
                self.scene.sprites.push(sp);
            }
            self.interactive.apply_normal_mode(
                stmt_start,
                &mut self.scene.sprites,
                &resolved_switches,
            );
        } else {
            // 这一句里有人没有立绘（如「[旁白,小明]」）时，互动模式不在这一句开场，见 arrange_dialog。
            let mixed = characters
                .iter()
                .any(|cr| !built_sprites.iter().any(|s| s.name == cr.name));
            let arranged = self.interactive.arrange_dialog(
                stmt_start,
                built_sprites,
                mixed,
                built_explicit_pos,
                resolved_switches,
            );
            for sp in arranged {
                self.scene.sprites.push(sp);
            }
        }

        let speed = ov.text_speed.unwrap_or_else(|| {
            speakers
                .first()
                .map(|s| {
                    let row = self.char_index.find(&s.name, &s.subtype).map(|i| &self.runtime_chars.rows[i]);
                    row_speed(project, row, &self.settings)
                })
                .unwrap_or_else(|| num_setting(&self.settings, "speech_speed", 220.0))
        });
        for s in sounds {
            if !s.name.is_empty() {
                self.scene.sfx.push(s.name.clone());
            }
        }
        let dialogue_spans = self
            .scene
            .bubbles
            .iter()
            .rfind(|b| !b.persistent)
            .map(|b| b.spans.clone())
            .unwrap_or(spans);
        let dialogue = DialogueInfo {
            speakers,
            text: clean_text.to_string(),
            spans: dialogue_spans,
            speed,
            sound: sounds.iter().map(|s| s.name.clone()).collect(),
        };
        let am_transition = transition_for(project, am_method_spec.as_ref(), "am", &self.settings);
        let bb_transition = transition_for(project, bb_method_spec.as_ref(), "bb", &self.settings);
        (am_transition, bb_transition, dialogue)
    }
}
