//! 一次预览只留一个已解析工程。局部更新有严格前置条件，不确定就重走原编译器。
//! 不从客户端接收解析树、帧数或片段；写盘、导出和无会话调用仍是普通 build。
use super::*;
use crate::{Build, echo_log, project, richtext, syntax};

pub struct Preview {
    doc: ProjectDoc,
    pub build: Build,
    parse_diag: Diagnostics,
    serial: bool,
    linear: bool,
}

pub enum Update {
    Same,
    // 本句及其延续到的空行、背景和等待（右开）。线性工程可按同一帧差平移后缀。
    Text { index: usize, shift: i64, end: usize },
    // 本段立绘/镜头参数，及其后连续继承相同镜头、调色和天气的区域（右开）。
    Appearance { index: usize, end: usize },
    // 完整重排后用上个时间轴做精确差分；不克隆整部剧。
    Replanned(Box<Timeline>),
}

fn clean(d: &Diagnostics) -> bool {
    d.errors.is_empty() && d.warnings.is_empty()
}

fn single_edit(old: &str, new: &str) -> Option<(usize, Statement)> {
    let a = echo_log::split_lines(old);
    let b = echo_log::split_lines(new);
    if a.len() != b.len() {
        return None;
    }
    let mut changes = a.iter().zip(&b).enumerate().filter(|(_, (x, y))| x != y);
    let (i, (_, raw)) = changes.next()?;
    if changes.next().is_some() {
        return None;
    }
    let mut diag = Diagnostics::default();
    let stmt = syntax::parse_script_line(raw, i + 1, &mut diag);
    clean(&diag).then_some((i, stmt))
}

impl Preview {
    pub fn new(doc: ProjectDoc) -> Self {
        let (project, parse_diag) = project::parse_doc(&doc);
        let mut diagnostics = parse_diag.clone();
        let timeline = compile(&project, &mut diagnostics);
        let mut p = Self {
            doc,
            build: Build { project, timeline, diagnostics },
            parse_diag,
            serial: false,
            linear: false,
        };
        p.check_dependencies();
        p
    }

    fn check_dependencies(&mut self) {
        let tl = &self.build.timeline;
        let script = &self.build.project.script;
        self.serial = tl.blocks.is_empty() && tl.sequences.is_empty()
            && tl.chat_windows.is_empty() && tl.stmts.len() == script.len()
            && tl.stmts.iter().all(|s| !s.fixed && (s.frames == 0 || s.advances));
        // 只有可证明没有其他时钟消费者时才允许直接平移后缀。只接受没有定时动作的
        // 顺排对白、章节、静态背景和等待；声音、角色动作、曲线、历史窗等仍走完整排期。
        self.linear = self.serial && clean(&self.build.diagnostics)
            && tl.cues.is_empty() && tl.audio.is_empty() && tl.segments.len() == script.len()
            && script.iter().enumerate().all(|(i, stmt)| {
                let s = &tl.segments[i];
                let simple = match &stmt.kind {
                    StatementKind::Dialog { inline_method: None, sounds, .. } =>
                        sounds.is_empty() && s.frames > 0 && s.dialogue.is_some(),
                    StatementKind::Blank | StatementKind::Comment { .. } | StatementKind::Wait { .. }
                    | StatementKind::Place { what: PlaceKind::Background, method: None, .. } => true,
                    _ => false,
                };
                simple && s.line == i + 1 && !s.hidden
                    && s.start == s.stmt_start && s.end == s.stmt_end
                    && s.start == tl.stmts[i].start && s.end == tl.stmts[i].end
                    && (i == 0 || tl.segments[i - 1].end == s.start)
                    && s.transition.frames == 0 && s.trans_start == 0
                    && s.am_cross.is_none() && s.bb_cross.is_none()
                    && s.scene.bubbles.iter().all(|b| !b.persistent && b.curve_path.is_none()
                        && b.chat_history.is_none() && (s.dialogue.is_none() || b.start_frame == s.start))
                    && s.scene.sprites.iter().all(|sp| !sp.persistent && sp.interactive.is_none()
                        && sp.sprite_meta.is_none() && sp.curve_path.is_none())
            });
    }

    pub fn update(&mut self, doc: ProjectDoc) -> Update {
        let same_inputs = self.doc.meta == doc.meta && self.doc.config == doc.config
            && self.doc.media == doc.media && self.doc.chars == doc.chars
            && self.doc.portraits == doc.portraits;
        let same_overrides = self.doc.overrides == doc.overrides;
        if same_inputs && self.doc.rgl == doc.rgl {
            if same_overrides {
                return Update::Same;
            }
            let change = self.patch_appearance(&doc.overrides);
            self.build.project.overrides.clone_from(&doc.overrides);
            if let Some(change) = change {
                self.doc = doc;
                return change;
            }
        } else if let Some((i, stmt)) = (same_inputs && clean(&self.parse_diag))
            .then(|| single_edit(&self.doc.rgl, &doc.rgl)).flatten()
        {
            let fast = if same_overrides { self.patch_text(i, &stmt) } else { None };
            self.build.project.script[i] = stmt;
            if let Some(change) = fast {
                self.doc = doc;
                return change;
            }
            self.build.project.overrides.clone_from(&doc.overrides);
        } else {
            (self.build.project, self.parse_diag) = project::parse_doc(&doc);
        }
        self.doc = doc;
        self.build.diagnostics = self.parse_diag.clone();
        let tl = compile(&self.build.project, &mut self.build.diagnostics);
        let old = std::mem::replace(&mut self.build.timeline, tl);
        self.check_dependencies();
        Update::Replanned(Box::new(old))
    }

    fn patch_appearance(&mut self, next: &Overrides) -> Option<Update> {
        let old = &self.doc.overrides;
        if !self.serial || old.global != next.global || old.line_conflicts != next.line_conflicts {
            return None;
        }
        // 只接受一个规范行号、只改外观。删掉整条覆盖也要比较其余字段，不能误吞时长/淡入。
        let mut changed = old.lines.keys().chain(next.lines.keys())
            .filter(|k| old.lines.get(*k) != next.lines.get(*k));
        let key = changed.next()?;
        let line = key.parse::<usize>().ok()?;
        if line == 0 || key != &line.to_string() || changed.any(|k| k != key) {
            return None;
        }
        let mut before = old.lines.get(key).cloned().unwrap_or_default();
        let after = next.lines.get(key).cloned().unwrap_or_default();
        let alpha = before.alpha != after.alpha;
        let look = before.camera != after.camera || before.fx != after.fx;
        before.alpha = after.alpha;
        before.volume = after.volume;
        before.camera.clone_from(&after.camera);
        before.fx.clone_from(&after.fx);
        if before != after || (!self.linear && (look || (alpha && after.alpha.is_none()))) {
            return None;
        }
        let StatementKind::Dialog { characters, .. } = &self.build.project.script.get(line - 1)?.kind else {
            return None;
        };
        let tl = &mut self.build.timeline;
        let index = tl.stmts.get(line - 1)?.slice;
        let s = tl.segments.get(index)?;
        let speakers = &s.dialogue.as_ref()?.speakers;
        if s.line != line || s.frames == 0 || s.start != s.stmt_start || s.end != s.stmt_end
            || speakers.len() != characters.len() || s.am_cross.is_some()
            || s.scene.sprites.iter().any(|sp| sp.interactive.is_some() || (!sp.persistent
                && characters.get(sp.slot).is_none_or(|cr| cr.name != sp.name)))
            || alpha && tl.segments.get(index + 1).is_some_and(|n| n.dialogue.is_none() || n.frames == 0
                || n.start != s.end || n.stmt_start != s.end || n.scene.sprites.iter().any(|sp| sp.interactive.is_some())) {
            return None;
        }
        // 线性工程不包含其他类型的镜头写入。遇到第二个镜头/效果覆盖时交给排期器，不猜继承边界。
        if look && next.lines.iter().any(|(k, ov)| (ov.camera.is_some() || !ov.fx.is_empty())
            && k.parse::<usize>().is_ok_and(|n| n > line)) {
            return None;
        }
        let (prefix, rest) = tl.segments.split_at_mut(index);
        let (s, suffix) = rest.split_first_mut()?;
        if alpha {
            let settings = settings_default();
            let opacity = |slot: usize| character_alpha(slot == 0, characters[slot].alpha, after.alpha, &settings);
            for (slot, speaker) in s.dialogue.as_mut()?.speakers.iter_mut().enumerate() {
                speaker.alpha = opacity(slot) as u32;
            }
            for sp in s.scene.sprites.iter_mut().filter(|sp| !sp.persistent) {
                sp.alpha = opacity(sp.slot);
            }
        }
        let mut end = index + 1;
        if look {
            let mut scene = Scene::default();
            if let Some(prev) = prefix.last() {
                inherit_look(&mut scene, &prev.scene);
            }
            apply_override(&mut scene, &after);
            // 一次性闪光、震屏和故障不向后继承。
            s.scene.flash = scene.flash;
            s.scene.flash_color = scene.flash_color.clone();
            s.scene.shake = scene.shake;
            s.scene.glitch = scene.glitch;
            inherit_look(&mut s.scene, &scene);
            for item in suffix {
                inherit_look(&mut item.scene, &scene);
                end += 1;
            }
        }
        Some(Update::Appearance { index, end })
    }

    fn patch_text(&mut self, i: usize, stmt: &Statement) -> Option<Update> {
        if !self.serial {
            return None;
        }
        let p = &self.build.project;
        let mut allowed = p.script[i].kind.clone();
        let StatementKind::Dialog { text: prev, .. } = &mut allowed else { return None };
        let StatementKind::Dialog { text, text_effect, .. } = &stmt.kind else { return None };
        let original = richtext::extract_inline_events(prev);
        let next = richtext::extract_inline_events(text);
        if !original.shakes.is_empty() || !next.shakes.is_empty()
            || !original.switches.is_empty() || !next.switches.is_empty() {
            return None;
        }
        let timing_changed = duration_text_len(prev) != duration_text_len(text);
        prev.clone_from(text);
        if allowed != stmt.kind {
            return None;
        }
        let tl = &mut self.build.timeline;
        let index = tl.stmts[i].slice;
        let s = tl.segments.get(index)?;
        // 线性工程的等待/注释等沿用上一句气泡，但开口时刻仍归原句。逐段核实持有者；
        // 更复杂的工程只允许紧邻另一句时改字，不猜测隐藏行、并行段或聊天窗的持有期。
        let mut end = index + 1;
        if self.linear {
            while let Some(next) = tl.segments.get(end).filter(|n| n.dialogue.is_none()) {
                if next.scene.bubbles != s.scene.bubbles {
                    return None;
                }
                end += 1;
            }
        }
        if s.line != stmt.line || s.frames == 0 || s.start != s.stmt_start || s.end != s.stmt_end
            || s.dialogue.as_ref()?.text != original.clean_raw
            || tl.segments.get(end).is_some_and(|n| n.kind != "dialog" || n.frames == 0
                || n.dialogue.is_none() || n.start != tl.segments[end - 1].end || n.stmt_start != n.start)
            || s.scene.bubbles.iter().any(|b| !b.persistent && (b.chat_history.is_some()
                || b.start_frame != s.start || b.text != original.clean_raw)) {
            return None;
        }
        let mut shift = 0;
        if timing_changed {
            let ov = p.overrides.lines.get(&stmt.line.to_string()).cloned().unwrap_or_default();
            if !self.linear || tl.total_frames > (1 << 52) {
                return None;
            }
            let settings = settings_default();
            let frames = stmt_frames(p, i, stmt, &ov, &settings, None, false);
            // 缩短到比逐字效果还短时，原规则会改用立即显示，不能保留旧的效果参数。
            let (effect, duration) = resolve_tx_effect(&settings, text_effect.as_ref(), frames);
            if frames == 0 || frames > (1 << 52) || s.scene.bubbles.iter()
                .any(|b| b.effect != effect || b.effect_frames != duration) {
                return None;
            }
            shift = frames as i64 - s.frames as i64;
            if shift != 0 {
                retime(tl, i, frames, shift);
            }
        }
        let s = &mut tl.segments[index];
        s.raw.clone_from(&stmt.raw);
        s.label = label_of(stmt);
        let mut spans = dialog_main_spans(&next.clean_raw);
        for b in s.scene.bubbles.iter_mut().filter(|b| !b.persistent) {
            let g = layout::bubble_geom(p, &b.media, &b.header, text, &b.effect);
            b.text.clone_from(&next.clean_raw);
            b.spans = richtext::echo_spans(&b.text, g.is_rich_text,
                (!b.glyphs.is_empty()).then_some(&b.glyphs));
            spans.clone_from(&b.spans);
        }
        if let Some(d) = s.dialogue.as_mut() {
            d.text = next.clean_raw;
            d.spans = spans;
        }
        let (current, held) = tl.segments[index..end].split_first_mut()?;
        for next in held {
            next.scene.bubbles.clone_from(&current.scene.bubbles);
        }
        Some(Update::Text { index, shift, end })
    }
}

// 只投影 apply_override 中跨对白持久化的画面参数，浏览器按同一字段集合展开。
fn inherit_look(target: &mut Scene, from: &Scene) {
    target.camera.clone_from(&from.camera);
    target.weather.clone_from(&from.weather);
    target.grade.clone_from(&from.grade);
    target.dim = from.dim;
    target.vignette = from.vignette;
    // 闪白颜色随场景继承；增量预览的后缀段落必须与完整重编译一致。
    target.flash_color.clone_from(&from.flash_color);
}

/// 必须先通过 linear 依赖检查。对应浏览器的后缀展开；不改变帧率或插值。
fn retime(tl: &mut Timeline, i: usize, frames: u64, shift: i64) {
    let s = &mut tl.segments[i];
    let pivot = s.start;
    let moved = |t: u64| if t > pivot { t.wrapping_add_signed(shift) } else { t };
    s.frames = frames;
    s.end = s.start + frames;
    s.stmt_end = s.end;
    tl.stmts[i].frames = frames;
    tl.stmts[i].end = s.end;
    for (s, st) in tl.segments.iter_mut().zip(&mut tl.stmts).skip(i + 1) {
        s.start = s.start.wrapping_add_signed(shift);
        s.end = s.start + s.frames;
        s.stmt_start = s.start;
        s.stmt_end = s.end;
        st.start = s.start;
        st.end = s.end;
        for bubble in &mut s.scene.bubbles {
            bubble.start_frame = moved(bubble.start_frame);
        }
    }
    for c in &mut tl.chapters {
        c.start = moved(c.start);
        c.end = moved(c.end);
    }
    tl.total_frames = tl.total_frames.wrapping_add_signed(shift);
    tl.stats.total_frames = tl.total_frames;
    tl.stats.seconds = tl.total_frames as f64 / tl.fps as f64;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn verify(p: &mut Preview, doc: ProjectDoc) -> Update {
        let full = crate::build(&doc);
        let change = p.update(doc);
        assert_eq!(p.build.project, full.project);
        assert_eq!(p.build.timeline, full.timeline);
        assert_eq!(p.build.diagnostics.errors, full.diagnostics.errors);
        assert_eq!(p.build.diagnostics.warnings, full.diagnostics.warnings);
        assert_eq!(crate::summary(&p.build), crate::summary(&full));
        change
    }

    #[test]
    fn repeated_edits_match_full_build() {
        let mut d = project::sample_doc();
        d.rgl = "[KP]:序幕\n[柳在宽]:雪夜\n[KP]:归途".into();
        let mut p = Preview::new(d.clone());
        assert!(matches!(verify(&mut p, d.clone()), Update::Same));
        for t in ["薄暮", "薄暮微凉", "雪", "[b]雪[/b]", "薄暮", "风起"] {
            d.rgl = format!("[KP]:序幕\n[柳在宽]:{t}\n[KP]:归途");
            let u = verify(&mut p, d.clone());
            assert!(matches!(u, Update::Text { index: 1, .. }));
        }
        for r in ["[KP]:晴天\n<wait>:60", "[KP]:雨天\n<wait>:60", "[KP]:雨天\n# 提示\n[KP]:好",
                  "[KP]:晴天\n# 提示\n[KP]:好", "[KP]:起风[shake:3,5]\n[KP]:好", "[未登记]:断句",
                  "[KP]:好了\n[KP]:归来", "[KP]:好了\n[KP]:回来", "[KP]:结束\r\n[KP]:回来\r\n"] {
            d.rgl = r.into();
            verify(&mut p, d.clone());
        }
        d.overrides.lines.entry("1".into()).or_default().duration = Some(18);
        verify(&mut p, d.clone());
        d.config.frame_rate = 24;
        verify(&mut p, d);
    }

    #[test]
    fn chapter_wait_and_background_keep_their_own_clocks() {
        let mut d = project::sample_doc();
        let script = |v: &str| format!("#s 开场\n<background>:bg_street\n[柳在宽]:{v}<w2w=4>\n<wait>:12\n\n# 备注\n#e\n#s 次幕\n<background>:bg_hall\n[KP]:稍后\n<wait>:7\n[崔允]:到了\n#e");
        d.rgl = script("低语");
        let mut p = Preview::new(d.clone());
        for t in ["夜里有人低语", "窗户", "听", "[b]听[/b]", "再次推开门"] {
            d.rgl = script(t);
            assert!(matches!(verify(&mut p, d.clone()), Update::Text { index: 2, end: 9, .. }));
        }
        d.overrides.lines.entry("3".into()).or_default().camera = Some(CameraSpec { push: 1.4, ..Default::default() });
        assert!(matches!(verify(&mut p, d.clone()), Update::Appearance { index: 2, end: 13 }));
        d.rgl = script("好").replace("<w2w=4>", "<w2w=90>");
        verify(&mut p, d.clone());
        d.rgl = d.rgl.replace('好', "这是会越过逐字显现时长的长对白，不能沿用原先效果");
        assert!(matches!(verify(&mut p, d), Update::Replanned(_)));
    }

    #[test]
    fn sliders_follow_full_alpha_and_inheritance_rules() {
        let mut d = project::sample_doc();
        d.rgl = "[KP]:晨光\n[柳在宽,崔允(55)]:到达\n[崔允]:傍晚".into();
        let mut p = Preview::new(d.clone());
        for alpha in [Some(70), Some(0), Some(100), None] {
            d.overrides.lines.entry("2".into()).or_default().alpha = alpha;
            assert!(matches!(verify(&mut p, d.clone()), Update::Appearance { index: 1, end: 2 }));
        }
        for push in [1.35, 1.1, 1.] {
            let o = d.overrides.lines.get_mut("2").unwrap();
            o.camera = Some(CameraSpec { push, shake: 2., pan_y: 15., ..Default::default() });
            o.fx = ["rain", "vignette", "flash", "shake", "dim", "glitch"].into_iter()
                .map(|kind| FxSpec { kind: kind.into(), amount: push / 2., color: None }).collect();
            assert!(matches!(verify(&mut p, d.clone()), Update::Appearance { index: 1, end: 3 }));
        }
        d.overrides.lines.entry("1".into()).or_default().camera = Some(CameraSpec { push: 1.2, ..Default::default() });
        verify(&mut p, d.clone());
        d.overrides.lines.remove("2");
        verify(&mut p, d.clone());
        d.rgl = "<background>:bg_street\n[柳在宽]:第一句\n[KP]:第二句".into();
        verify(&mut p, d.clone());
        d.overrides.lines.entry("2".into()).or_default().alpha = Some(22);
        verify(&mut p, d.clone());
        d.rgl = "<background>:bg_street\n[柳在宽]:第一句\n<wait>:60".into();
        verify(&mut p, d.clone());
        d.overrides.lines.get_mut("2").unwrap().alpha = Some(73);
        assert!(matches!(verify(&mut p, d), Update::Replanned(_)));
    }

    #[test]
    fn lookup_and_writes_keep_original_row_semantics() {
        let mut d = project::sample_doc();
        d.rgl = "[柳在宽]:之前\n<table:柳在宽.Animation>:NA\n[柳在宽]:之后".into();
        let b = crate::build(&d);
        let mut table = b.project.characters.clone();
        table.rows.push(table.rows[0].clone());
        let idx = CharacterIndex::new(&table);
        for r in &table.rows {
            for sub in [&*r.subtype, "default", "缺省"] {
                let row = idx.find(&r.name, sub).map(|i| &table.rows[i]);
                assert_eq!(row, table.get_char(&r.name, Some(sub)));
            }
        }
        assert!(!b.timeline.segments[0].scene.sprites.is_empty());
        assert!(b.timeline.segments.last().unwrap().scene.sprites.is_empty());
    }
}
