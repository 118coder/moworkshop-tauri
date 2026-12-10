//! IR → 时间轴 + 场景。每一条剧本语句都会产出一个段（Segment），
//! 段内携带「执行完这句之后」的完整画面状态。预览、时间轴、导出共用。
use crate::error::{Diagnostics, EfError};
use crate::layout;
use crate::model::*;
use crate::motion::{self, AlphaMode, CutMode, MotionMode, ScaleMode};
use std::collections::BTreeMap;

fn settings_default() -> BTreeMap<String, String> {
    let mut s = BTreeMap::new();
    for (k, v) in [
        ("bg_method_default", "cross"),
        ("bg_dur_default", "30"),
        ("am_method_default", "cross"),
        ("bb_method_default", "cross"),
        ("tx_method_default", "all"),
        ("tx_dur_default", "5"),
        ("speech_speed", "220"),
        ("asterisk_pause", "12"),
        ("secondary_alpha", "58"),
        ("formula", "linear"),
    ] { s.insert(k.into(), v.into()); }
    s
}

fn num_setting(s: &BTreeMap<String, String>, key: &str, fallback: f64) -> f64 {
    s.get(key).and_then(|v| v.parse().ok()).unwrap_or(fallback)
}

fn alpha_name(a: &AlphaMode) -> &'static str {
    match a { AlphaMode::Replace => "replace", AlphaMode::Delay => "delay", AlphaMode::Cross => "cross", AlphaMode::Black => "black" }
}
fn motion_name(m: &MotionMode) -> &'static str {
    match m {
        MotionMode::Static => "static", MotionMode::Pass => "pass",
        MotionMode::Leap => "leap", MotionMode::Circular => "circular", MotionMode::Shake(_) => "shake",
    }
}
fn cut_name(c: &CutMode) -> &'static str {
    match c { CutMode::In => "in", CutMode::Out => "out", CutMode::Both => "both" }
}

fn transition_for(
    project: &Project,
    method: Option<&MethodSpec>,
    kind: &str,
    settings: &BTreeMap<String, String>,
) -> Transition {
    let clean_method = |s: &str| -> String {
        s.trim().trim_start_matches('<').trim_end_matches('>').split('=').next().unwrap_or("cross").trim().to_string()
    };
    let default_method = match kind {
        "bg" => clean_method(&settings.get("bg_method_default").cloned().unwrap_or_else(|| "cross".into())),
        "am" => clean_method(&settings.get("am_method_default").cloned().unwrap_or_else(|| "cross".into())),
        "bb" => clean_method(&settings.get("bb_method_default").cloned().unwrap_or_else(|| "cross".into())),
        _ => "cross".into(),
    };
    let name = method.map(|m| m.method.clone()).unwrap_or(default_method);
    if name == "replace" && method.is_none() {
        // 默认淡入淡出，让演示画面不生硬；显式 <replace> 仍然硬切
        let mut t = Transition::default();
        t.method = "cross".into();
        t.frames = 18;
        t.formula = settings.get("formula").cloned().unwrap_or_else(|| "linear".into());
        t.alpha_mode = "cross".into();
        t.motion = "static".into();
        t.scale = 0.3;
        t.cut = "both".into();
        return t;
    }
    let parsed = motion::parse_method_name(&name).unwrap_or_default();
    let frames = method.and_then(|m| m.duration).unwrap_or_else(|| {
        if name.contains("pass") || name.contains("leap") || name.contains("circular")
            || name.contains("cross") || name.contains("black") { 24 } else { 1 }
    });
    Transition {
        method: name,
        frames,
        formula: settings.get("formula").cloned().unwrap_or_else(|| "linear".into()),
        alpha_mode: alpha_name(&parsed.alpha).into(),
        motion: motion_name(&parsed.motion).into(),
        direction: parsed.direction,
        scale: motion::scale_value(&parsed.scale),
        cut: cut_name(&parsed.cut).into(),
    }
    .with_scale_px(&parsed.scale)
}

impl Transition {
    fn with_scale_px(mut self, s: &ScaleMode) -> Self {
        if let ScaleMode::Pixels(p) = s { self.scale = *p as f64; }
        self
    }
}

fn truncate(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= n { s.to_string() } else { format!("{}…", chars[..n].iter().collect::<String>()) }
}

fn is_narration(name: &str) -> bool { name == "KP" || name == "旁白" || name == "Narrator" }

fn apply_weather(scene: &mut Scene, k: &str, v: &str) {
    let a = layout::wave_amount(v);
    match k {
        "rain" => scene.weather.rain = a,
        "snow" => scene.weather.snow = a,
        "fog" | "mist" => scene.weather.fog = a,
        "dust" | "ember" => scene.weather.dust = a,
        "clear" => { scene.weather = WeatherState::default(); scene.grade = "none".into(); }
        _ => {}
    }
}

fn apply_fx(scene: &mut Scene, kind: &str, amount: f64, color: Option<&str>) {
    match kind {
        "rain" | "snow" | "fog" | "dust" | "mist" | "ember" => {
            let v = if amount <= 0.0 { 0.0 } else { amount };
            apply_weather(scene, kind, &format!("{}", v));
        }
        "flash" => scene.flash = amount.max(0.15),
        "shake" => scene.shake = amount.max(1.0),
        "glitch" => scene.glitch = amount.max(0.2),
        "vignette" => scene.vignette = amount,
        "dim" | "letterbox" => scene.dim = amount,
        "grade" => scene.grade = color.map(|s| s.to_string()).unwrap_or_else(|| "cold".into()),
        _ => {}
    }
}

fn apply_fx_body(scene: &mut Scene, body: &str) {
    for (k, v) in layout::parse_kv(body) {
        let amount = layout::wave_amount(&v);
        apply_fx(scene, &k, amount, Some(v.as_str()));
        // grade 的值本身是色名，不当强度
        if k == "grade" { scene.grade = v.clone(); }
        if k == "clear" || v == "clear" || v == "none" {
            match k.as_str() {
                "rain" | "snow" | "fog" | "dust" => scene.weather = WeatherState::default(),
                "grade" => scene.grade = "none".into(),
                "vignette" => scene.vignette = 0.0,
                "dim" | "letterbox" => scene.dim = 0.0,
                _ => {}
            }
        }
    }
}

fn apply_camera(scene: &mut Scene, body: &str) {
    for (k, v) in layout::parse_kv(body) {
        let n = v.parse::<f64>().unwrap_or(1.0);
        match k.as_str() {
            "push" | "zoom" => scene.camera.push = if n >= 10.0 { 1.0 + n / 100.0 } else { n },
            "shake" => scene.camera.shake = n,
            "pan" => {
                if let Some((x, y)) = v.split_once(',') {
                    scene.camera.pan_x = x.trim().parse().unwrap_or(0.0);
                    scene.camera.pan_y = y.trim().parse().unwrap_or(0.0);
                }
            }
            "pan_x" | "x" => scene.camera.pan_x = n,
            "pan_y" | "y" => scene.camera.pan_y = n,
            "focus" => scene.camera.focus = n,
            "grade" => { scene.grade = v.clone(); scene.camera.grade = v; }
            "reset" | "clear" => {
                scene.camera = CameraState::default();
                scene.grade = "none".into();
            }
            _ => {}
        }
    }
}

fn add_prop(scene: &mut Scene, project: &Project, body: &str) {
    if body == "clear" || body == "清除" { scene.props.clear(); return; }
    let (name, coords) = match body.split_once('@') { Some((n, c)) => (n.trim(), Some(c)), None => (body.trim(), None) };
    if name.is_empty() { return; }
    let media = project.media.iter().find(|m| m.name == name && m.media_type == "Prop");
    let key = media.and_then(|m| m.s("filepath").or_else(|| m.s("image")).map(|s| s.to_string()))
        .unwrap_or_else(|| name.to_string());
    let mut p = PropState { name: name.to_string(), key, x: 960.0, y: 520.0, scale: 1.0, alpha: 100.0 };
    if let Some(m) = media {
        if let Some((x, y)) = m.pos() { p.x = x; p.y = y; }
        p.scale = m.f("scale").unwrap_or(1.0);
        p.alpha = m.f("alpha").unwrap_or(100.0);
    }
    if let Some(c) = coords {
        let clean = c.trim().trim_start_matches('(').trim_end_matches(')');
        let nums: Vec<&str> = clean.split(',').map(|s| s.trim()).collect();
        if let (Some(x), Some(y)) = (
            nums.first().and_then(|s| s.parse::<f64>().ok()),
            nums.get(1).and_then(|s| s.parse::<f64>().ok()),
        ) {
            p.x = x; p.y = y;
        }
    }
    scene.props.retain(|q| q.name != p.name);
    scene.props.push(p);
}

fn coc_level(roll: u64, target: Option<u64>) -> (&'static str, bool) {
    let Some(t) = target else { return ("无检定", true); };
    if roll <= t / 5 { ("极难成功", true) }
    else if roll <= t / 2 { ("困难成功", true) }
    else if roll <= t { ("成功", true) }
    else if roll == 100 || (roll >= 96 && t < 50) { ("大失败", false) }
    else { ("失败", false) }
}

fn apply_override(scene: &mut Scene, ov: &LineOverride) {
    for fx in &ov.fx { apply_fx(scene, &fx.kind, fx.amount, fx.color.as_deref()); }
    if let Some(c) = &ov.camera {
        if c.push > 0.0 { scene.camera.push = c.push; }
        if c.shake > 0.0 { scene.camera.shake = c.shake; }
        scene.camera.pan_x = c.pan_x; scene.camera.pan_y = c.pan_y;
        if c.focus > 0.0 { scene.camera.focus = c.focus; }
        if let Some(g) = &c.grade { if g != "none" { scene.grade = g.clone(); } }
    }
    if let Some(m) = &ov.music { scene.music = if m == "stop" || m.is_empty() { None } else { Some(m.clone()) }; }
}

/// 编译整份工程。诊断会被追加到传入的 Diagnostics。
pub fn compile(project: &Project, diag: &mut Diagnostics) -> Timeline {
    let fps = project.config.frame_rate.max(1);
    let mut settings = settings_default();
    // 立绘被 <move> 改过的坐标，按媒体（Animation）名持久保存，后续台词重建立绘时沿用
    let mut moved: BTreeMap<String, (f64, f64)> = BTreeMap::new();
    let g = &project.overrides.global;
    let mut scene = Scene { style: project.meta.look.clone(), ..Default::default() };
    let mut segments: Vec<Segment> = vec![];
    let mut cursor: u64 = 0;
    let mut chapters: Vec<Chapter> = vec![];
    let mut chapter: Option<String> = None;
    let mut chapter_start: u64 = 0;
    let mut assets: Vec<String> = vec![];

    for stmt in &project.script {
        let line_key = stmt.line.to_string();
        let ov = project.overrides.lines.get(&line_key).cloned().unwrap_or_default();
        let mut transition = Transition::default();

        // 一次性效果只在本段生效
        scene.flash = 0.0;
        scene.shake = 0.0;
        scene.glitch = 0.0;
        scene.title = None;
        scene.dice = None;
        scene.sfx.clear();

        if ov.hidden {
            segments.push(Segment {
                index: segments.len(), line: stmt.line, start: cursor, end: cursor, frames: 0,
                kind: stmt.type_name().into(), label: "（已隐藏）".into(), raw: stmt.raw.clone(),
                chapter: chapter.clone(), scene: scene.clone(), transition: Transition::default(),
                dialogue: None, note: ov.note.clone().unwrap_or_default(), hidden: true,
            });
            continue;
        }

        let mut dialogue: Option<DialogueInfo> = None;
        let mut duration: u64 = 0;

        match &stmt.kind {
            StatementKind::Blank => { duration = 0; }
            StatementKind::Comment { text, section } => {
                if let Some(SectionMark::Start) = section {
                    if let Some(prev) = chapter.take() {
                        chapters.push(Chapter { title: prev, start: chapter_start, end: cursor, line: stmt.line });
                    }
                    chapter = Some(text.trim_start_matches('s').trim().to_string());
                    chapter_start = cursor;
                } else if let Some(SectionMark::End) = section {
                    if let Some(prev) = chapter.take() {
                        chapters.push(Chapter { title: prev, start: chapter_start, end: cursor, line: stmt.line });
                    }
                }
                duration = 0;
            }
            StatementKind::Dialog { characters, inline_method, text, text_effect, sounds } => {
                scene.bubbles.clear();
                let mut speakers: Vec<SpeakerInfo> = vec![];
                let raw_effect = settings.get("tx_method_default").cloned().unwrap_or_else(|| "all".into());
                let raw_effect = raw_effect.trim().trim_start_matches('<').trim_end_matches('>');
                let (effect_name, effect_dur) = raw_effect.split_once('=').unwrap_or((raw_effect, ""));
                let effect = text_effect.as_ref().map(|m| m.method.clone()).unwrap_or_else(|| effect_name.to_string());
                let effect_frames = text_effect.as_ref().and_then(|m| m.duration)
                    .or_else(|| effect_dur.parse::<u64>().ok())
                    .unwrap_or_else(|| num_setting(&settings, "tx_dur_default", 5.0) as u64);
                let spans = crate::richtext::parse_rich(text);

                for (i, cr) in characters.iter().enumerate() {
                    let subtype = cr.subtype.clone().unwrap_or_else(|| "default".into());
                    let row = project.characters.get_char(&cr.name, cr.subtype.as_deref());
                    if row.is_none() {
                        diag.error(EfError::new("E_CHAR_404",
                            format!("角色表里找不到「{}」，本行按临时角色渲染", cr.name))
                            .at(stmt.line)
                            .hint("补一行角色，或把方括号里的名字改成已有角色"));
                    } else if cr.subtype.is_some() && row.map(|r| r.subtype != subtype).unwrap_or(false) {
                        diag.warn(EfError::new("W_CHAR_SUBTYPE",
                            format!("「{}」没有差分「{}」，已回退到默认差分", cr.name, subtype))
                            .at(stmt.line)
                            .hint("改成已有的差分，或在角色表里补一条"));
                    }
                    let last = i + 1 == characters.len();
                    let alpha = cr.alpha.map(|a| a as f64).or(ov.alpha.map(|a| a as f64))
                        .unwrap_or(if last { 100.0 } else { num_setting(&settings, "secondary_alpha", 58.0) });
                    let color = layout::color_for(&cr.name);
                    let (portrait, expr) = layout::portrait_for(project, &cr.name, &subtype);
                    let animation = row.and_then(|r| r.get("Animation")).unwrap_or("NA");
                    if animation != "NA" {
                        let (mut geom, key) = layout::sprite_geom(project, animation, i);
                        if let Some((mx, my)) = moved.get(animation) { geom.x = *mx; geom.y = *my; }
                        if project.media.iter().any(|m| m.name == animation) {
                            if !assets.contains(&key) && !key.is_empty() { assets.push(key.clone()); }
                        } else {
                            diag.warn(EfError::new("W_MEDIA_404",
                                format!("找不到立绘媒体「{}」，先画占位剪影", animation)).at(stmt.line)
                                .hint("在媒体定义里补 Animation，或把角色表的 Animation 改成 NA"));
                        }
                        let existing = scene.sprites.iter().position(|s| s.name == cr.name);
                        let sp = SpriteState {
                            name: cr.name.clone(), slot: existing.unwrap_or(i),
                            x: geom.x, y: geom.y,
                            scale: if geom.mode == "natural" { geom.scale } else if geom.height > 0.0 { geom.height * geom.scale / 1000.0 } else { geom.scale },
                            fit: geom.mode.clone(),
                            alpha, primary: last, portrait: portrait.clone(), expression: expr.clone(),
                            anchor: geom.anchor.clone(), color: color.clone(),
                        };
                        match existing {
                            Some(idx) => scene.sprites[idx] = sp,
                            None => scene.sprites.push(sp),
                        }
                    } else if !is_narration(&cr.name) && portrait.is_empty() {
                        diag.warn(EfError::new("W_PORTRAIT_404",
                            format!("「{}」还没有绑定立绘，舞台上是剪影", cr.name)).at(stmt.line)
                            .hint("到右侧检查器给它选一张立绘"));
                    }

                    let bubble_name = (if last { ov.bubble.clone() } else { None })
                        .or_else(|| row.and_then(|r| r.get("Bubble")).map(|s| s.to_string()))
                        .unwrap_or_else(|| "NA".to_string());
                    if bubble_name != "NA" {
                        let geom = layout::bubble_geom(project, &bubble_name, &cr.name, text, &effect);
                        if !project.media.iter().any(|m| m.name == bubble_name) {
                            diag.warn(EfError::new("W_BUBBLE_404",
                                format!("找不到气泡媒体「{}」，已用内置样式", bubble_name)).at(stmt.line)
                                .hint("在媒体定义里补 Bubble，或把角色表的 Bubble 改成 NA"));
                        }
                        scene.bubbles.push(BubbleState {
                            media: bubble_name.clone(), header: cr.name.clone(), text: text.clone(),
                            image: geom.image.clone(), image_scale: geom.image_scale,
                            text_x: geom.text_x, text_y: geom.text_y,
                            header_x: geom.header_x, header_y: geom.header_y,
                            line_distance: geom.line_distance,
                            header_font_size: geom.header_font_size, header_color: geom.header_color.clone(),
                            spans: spans.clone(), x: geom.x, y: geom.y, w: geom.w, h: geom.h,
                            font_size: geom.font_size, line_limit: geom.line_limit,
                            shape: geom.shape, tail: geom.tail, align: geom.align,
                            alpha: 100.0, effect: effect.clone(), effect_frames,
                            speed: ov.text_speed.unwrap_or_else(|| {
                                row.and_then(|r| r.get("SpeechRate")).and_then(|s| s.parse::<f64>().ok())
                                    .filter(|v| *v > 0.0)
                                    .unwrap_or_else(|| num_setting(&settings, "speech_speed", 220.0))
                            }),
                            color: geom.fill, text_color: geom.text_color,
                            name_plate: geom.name_plate && !is_narration(&cr.name),
                            caption: geom.caption || is_narration(&cr.name),
                        });
                    }

                    speakers.push(SpeakerInfo {
                        name: cr.name.clone(), subtype, alpha: alpha as u32, color,
                        portrait, bubble: bubble_name,
                    });
                }

                // 非说话者压暗
                for sp in scene.sprites.iter_mut() {
                    if !speakers.iter().any(|s| s.name == sp.name) { sp.alpha = num_setting(&settings, "secondary_alpha", 58.0); sp.primary = false; }
                }
                // 说话者气泡的台词速度写回（供前端逐字）
                for b in scene.bubbles.iter_mut() {
                    if let Some(sp) = speakers.iter().find(|s| s.name == b.header) { b.speed = ov.text_speed.unwrap_or(sp_speed(project, &sp.name, &sp.subtype, &settings)); }
                }

                let speed = ov.text_speed.unwrap_or_else(|| {
                    speakers.last().map(|s| sp_speed(project, &s.name, &s.subtype, &settings))
                        .unwrap_or_else(|| num_setting(&settings, "speech_speed", 220.0))
                });
                let plain = crate::richtext::plain_text(text);
                let chars = plain.chars().filter(|c| !c.is_whitespace()).count() as f64;
                let pause = num_setting(&settings, "asterisk_pause", 12.0);
                let star = sounds.iter().filter_map(|s| s.asterisk).fold(0.0f64, f64::max);
                let auto = if star > 0.0 {
                    (pause + star * fps as f64) as u64 + g.auto_hold
                } else {
                    (pause + (chars * 60.0 / speed.max(1.0) * fps as f64).ceil()) as u64 + g.auto_hold
                };
                duration = ov.duration.unwrap_or(((auto as f64) / g.speed_scale.max(0.2)).round() as u64).max(1);
                for s in sounds {
                    if !s.name.is_empty() { scene.sfx.push(s.name.clone()); }
                }
                dialogue = Some(DialogueInfo {
                    speakers, text: text.clone(), spans, speed,
                    sound: sounds.iter().map(|s| s.name.clone()).collect(),
                });
                transition = transition_for(project, inline_method.as_ref(), "am", &settings);
            }
            StatementKind::Place { what, method, target, bubble } => {
                match what {
                    PlaceKind::Background => {
                        if target == "NA" { scene.background = None; }
                        else {
                            let key = layout::background_key(project, target);
                            if !assets.contains(&key) && !key.is_empty() { assets.push(key.clone()); }
                            if !project.media.iter().any(|m| m.name == *target) {
                                diag.warn(EfError::new("W_MEDIA_404", format!("找不到背景「{}」，使用渐变占位", target))
                                    .at(stmt.line).hint("检查背景名，或在媒体定义里补 Background"));
                            }
                            scene.background = Some(BackgroundState {
                                name: target.clone(), key,
                                method: method.as_ref().map(|m| m.method.clone()).unwrap_or_else(|| "cross".into()),
                            });
                        }
                        transition = transition_for(project, method.as_ref(), "bg", &settings);
                        duration = ov.duration.unwrap_or(transition.frames.max(1));
                    }
                    PlaceKind::Animation => {
                        if target == "NA" { scene.sprites.clear(); }
                        else {
                            let media = project.media.iter().find(|m| m.name == *target);
                            let (mut geom, key) = layout::sprite_geom(project, target, scene.sprites.len());
                            if let Some((mx, my)) = moved.get(target) { geom.x = *mx; geom.y = *my; }
                            if !assets.contains(&key) && !key.is_empty() { assets.push(key.clone()); }
                            if media.is_none() {
                                diag.warn(EfError::new("W_MEDIA_404", format!("找不到立绘/物件「{}」，已用占位", target))
                                    .at(stmt.line).hint("补媒体定义，或换一个已存在的名字"));
                            }
                            let sp = SpriteState {
                                name: target.clone(), slot: scene.sprites.len(),
                                x: geom.x, y: geom.y,
                                scale: if geom.mode == "natural" { geom.scale } else if geom.height > 0.0 { geom.height * geom.scale / 1000.0 } else { 1.0 },
                                fit: geom.mode.clone(),
                                alpha: ov.alpha.map(|a| a as f64).unwrap_or(100.0), primary: false,
                                portrait: key, expression: "default".into(), anchor: geom.anchor,
                                color: layout::color_for(target),
                            };
                            scene.sprites.retain(|s| s.name != *target);
                            scene.sprites.push(sp);
                        }
                        transition = transition_for(project, method.as_ref(), "am", &settings);
                        duration = ov.duration.unwrap_or(transition.frames.max(1));
                    }
                    PlaceKind::Bubble => {
                        if target == "NA" { scene.bubbles.clear(); }
                        else {
                            let text = bubble.as_ref().map(|b| b.main.clone()).unwrap_or_default();
                            let header = bubble.as_ref().map(|b| b.header.clone()).unwrap_or_default();
                            let effect = bubble.as_ref().and_then(|b| b.text_effect.as_ref()).map(|m| m.method.clone())
                                .unwrap_or_else(|| "all".into());
                            let geom = layout::bubble_geom(project, &target, &header, &text, &effect);
                            scene.bubbles.push(BubbleState {
                                media: target.clone(), header, text: text.clone(),
                                image: geom.image.clone(), image_scale: geom.image_scale,
                                text_x: geom.text_x, text_y: geom.text_y,
                                header_x: geom.header_x, header_y: geom.header_y,
                                line_distance: geom.line_distance,
                                header_font_size: geom.header_font_size, header_color: geom.header_color.clone(),
                                spans: crate::richtext::parse_rich(&text),
                                x: geom.x, y: geom.y, w: geom.w, h: geom.h,
                                font_size: geom.font_size, line_limit: geom.line_limit,
                                shape: geom.shape, tail: geom.tail, align: geom.align,
                                alpha: 100.0, effect, effect_frames: 5, speed: 220.0,
                                color: geom.fill, text_color: geom.text_color,
                                name_plate: geom.name_plate, caption: geom.caption,
                            });
                        }
                        transition = transition_for(project, method.as_ref(), "bb", &settings);
                        duration = ov.duration.unwrap_or(transition.frames.max(1));
                    }
                }
            }
            StatementKind::Set { target, value } => {
                let v = if value.value_type == SettingValueType::Method {
                    let m: MethodSpec = serde_json::from_value(value.value.clone()).unwrap_or(MethodSpec { method: "default".into(), duration: None });
                    format!("<{}{}>", m.method, m.duration.map(|d| format!("={}", d)).unwrap_or_default())
                } else { value.as_text() };
                settings.insert(target.clone(), v);
                duration = ov.duration.unwrap_or(1);
            }
            StatementKind::Move { target, expr } => {
                if let Some((x, y)) = resolve_pos(project, expr) {
                    moved.insert(target.clone(), (x, y));
                    let (_, key) = layout::sprite_geom(project, target, 0);
                    for sp in scene.sprites.iter_mut() {
                        if sp.name == *target || (!key.is_empty() && sp.portrait == key) {
                            sp.x = x;
                            sp.y = y;
                        }
                    }
                }
                duration = ov.duration.unwrap_or(1);
            }
            StatementKind::Table { target, value } => {
                if target.ends_with(".Header") {
                    let name = target.trim_end_matches(".Header");
                    if let Some(b) = scene.bubbles.iter_mut().rev().find(|b| b.header == name || b.media == name) {
                        b.header = value.clone();
                    }
                }
                duration = ov.duration.unwrap_or(1);
            }
            StatementKind::Music { target } => {
                scene.music = if target == "stop" { None } else { Some(target.clone()) };
                if let Some(m) = &ov.music { scene.music = if m == "stop" { None } else { Some(m.clone()) }; }
                duration = ov.duration.unwrap_or(1);
            }
            StatementKind::Clear { target } => {
                if target == "聊天窗" { scene.bubbles.clear(); }
                else { scene.bubbles.retain(|b| b.media != *target); }
                duration = ov.duration.unwrap_or(1);
            }
            StatementKind::HitPoint { character, max, current, delta } => {
                scene.hp.insert(character.clone(), HpState { max: *max, current: *current, delta: *delta });
                duration = ov.duration.unwrap_or(120);
            }
            StatementKind::Dice { items } => {
                let rolls: Vec<DiceRoll> = items.iter().map(|d| {
                    let roll = layout::stable_roll(stmt.line, &d.label, d.faces);
                    let (level, success) = coc_level(roll, d.difficulty);
                    DiceRoll { label: d.label.clone(), faces: d.faces, target: d.difficulty, points: d.points, roll, level: level.into(), success }
                }).collect();
                scene.dice = Some(DiceState { items: rolls, rolled: false });
                duration = ov.duration.unwrap_or(150);
            }
            StatementKind::Wait { frames } => { duration = ov.duration.unwrap_or((*frames).max(1)); }
            StatementKind::Extension { name, body } => {
                match name.as_str() {
                    "fx" => apply_fx_body(&mut scene, body),
                    "camera" => apply_camera(&mut scene, body),
                    "weather" => for (k, v) in layout::parse_kv(body) { apply_weather(&mut scene, &k, &v); },
                    "prop" => add_prop(&mut scene, project, body),
                    "title" => { scene.title = Some(body.split('|').next().unwrap_or(body).trim().to_string()); }
                    _ => {}
                }
                duration = ov.duration.unwrap_or(match name.as_str() {
                    "fx" | "camera" => 45,
                    "title" => body.split('|').nth(1).and_then(|s| s.trim().parse().ok()).unwrap_or(90),
                    "weather" | "prop" => 1,
                    _ => 1,
                });
                transition = transition_for(project, None, "bg", &settings);
            }
        }

        apply_override(&mut scene, &ov);

        let label = match &stmt.kind {
            StatementKind::Dialog { characters, text, .. } => format!(
                "{}｜{}",
                characters.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join("/"),
                truncate(&crate::richtext::plain_text(text), 18)
            ),
            StatementKind::Place { what, target, .. } => format!("{}｜{}", match what {
                PlaceKind::Background => "背景", PlaceKind::Animation => "立绘", PlaceKind::Bubble => "气泡",
            }, target),
            StatementKind::Music { target } => format!("音乐｜{}", target),
            StatementKind::Dice { items } => format!("骰子｜{}", items.iter().map(|d| d.label.as_str()).collect::<Vec<_>>().join("、")),
            StatementKind::HitPoint { character, .. } => format!("血量｜{}", character),
            StatementKind::Wait { frames } => format!("等待｜{} 帧", frames),
            StatementKind::Clear { target } => format!("清除｜{}", target),
            StatementKind::Set { target, .. } => format!("设置｜{}", target),
            StatementKind::Move { target, .. } => format!("移动｜{}", target),
            StatementKind::Table { target, .. } => format!("表格｜{}", target),
            StatementKind::Extension { name, body } => format!("{}｜{}", match name.as_str() {
                "fx" => "特效", "camera" => "镜头", "weather" => "天气", "prop" => "道具", _ => "标题",
            }, truncate(body, 18)),
            StatementKind::Comment { text, .. } => format!("注释｜{}", truncate(text, 18)),
            StatementKind::Blank => "空行".into(),
        };

        let start = cursor;
        // 覆盖层里的持续时间优先
        if let Some(d) = ov.duration { duration = d.max(if duration == 0 { 0 } else { 1 }); }
        if matches!(stmt.kind, StatementKind::Blank | StatementKind::Comment { .. }) && ov.duration.is_none() { duration = 0; }
        let frames = duration;
        cursor += frames;

        segments.push(Segment {
            index: segments.len(), line: stmt.line, start, end: cursor, frames,
            kind: stmt.type_name().into(), label, raw: stmt.raw.clone(),
            chapter: chapter.clone(), scene: scene.clone(), transition,
            dialogue, note: ov.note.clone().unwrap_or_default(), hidden: ov.hidden,
        });
    }

    if let Some(prev) = chapter { chapters.push(Chapter { title: prev, start: chapter_start, end: cursor, line: project.script.len() }); }

    let stats = Stats {
        lines: project.script.len(),
        segments: segments.iter().filter(|s| s.frames > 0).count(),
        dialogue_count: segments.iter().filter(|s| s.kind == "dialog").count(),
        characters: project.characters.rows.iter().map(|r| r.name.clone()).collect::<std::collections::BTreeSet<_>>().len(),
        total_frames: cursor,
        seconds: cursor as f64 / fps as f64,
    };

    // 同一角色反复缺立绘只提醒一次，避免几百条重复
    let mut seen = std::collections::BTreeSet::new();
    diag.warnings.retain(|w| seen.insert(format!("{}|{}", w.code, w.message)));

    Timeline {
        width: project.config.width, height: project.config.height, fps,
        total_frames: cursor, segments, chapters, assets, stats,
    }
}

fn sp_speed(project: &Project, name: &str, subtype: &str, settings: &BTreeMap<String, String>) -> f64 {
    project.characters.get_char(name, Some(subtype))
        .and_then(|r| r.get("SpeechRate")).and_then(|s| s.parse::<f64>().ok())
        .filter(|v| *v > 0.0)
        .unwrap_or_else(|| num_setting(settings, "speech_speed", 220.0))
}

impl Scene {
    /// 预留给导出器读取设置快照（当前设置已在段内解析完毕）
    pub fn is_ready(&self) -> bool { true }
}

pub fn validate(tl: &Timeline) -> Result<(), EfError> {
    if tl.segments.is_empty() { return Err(EfError::new("E_TIMELINE_EMPTY", "时间轴为空，剧本里还没有可播放的语句")); }
    let mut prev = 0u64;
    for s in &tl.segments {
        if s.start != prev { return Err(EfError::new("E_TIMELINE_GAP", format!("第{}行起点不连续", s.line))); }
        if s.end < s.start { return Err(EfError::new("E_TIMELINE_RANGE", format!("第{}行区间非法", s.line))); }
        prev = s.end;
    }
    Ok(())
}

/// 解析相对位置名字：$X右/right → (base, +dx, 0)，左/left → (base, -dx, 0)，
/// 上/up → (base, 0, -dy)，下/down → (base, 0, +dy)。无后缀则偏移为 0。
fn parse_relative_name(name: &str) -> (&str, f64, f64) {
    const STEP: f64 = 120.0; // 一个身位，回声工坊默认相对偏移
    let suffixes: [(&str, f64, f64); 8] = [
        ("右边", STEP, 0.0), ("左侧", -STEP, 0.0), ("左边", -STEP, 0.0),
        ("右侧", STEP, 0.0), ("上方", 0.0, -STEP), ("下方", 0.0, STEP),
        (".right", STEP, 0.0), (".left", -STEP, 0.0),
    ];
    for (suf, dx, dy) in suffixes {
        if let Some(base) = name.strip_suffix(suf) {
            if !base.is_empty() { return (base, dx, dy); }
        }
    }
    (name, 0.0, 0.0)
}

/// 把位置表达式求成绝对像素坐标（回声工坊语义：[x,y] 是绝对坐标，名字取其媒体定义的位置）。
fn resolve_pos(project: &Project, e: &PosExpr) -> Option<(f64, f64)> {
    match e {
        PosExpr::Tuple(x, y) => Some((*x as f64, *y as f64)),
        PosExpr::Bracket(x, y) => Some((*x as f64, *y as f64)),
        PosExpr::Name(n) => {
            // 回声工坊的 $ 前缀表示"取该角色的当前位置"：先去掉 $ 再查媒体定义位置。
            // 常见形式：$符识 / $符识.right / $符识右边；方位后缀按偏移处理。
            let raw = n.trim_start_matches('$');
            let (base, dx, dy) = parse_relative_name(raw);
            project.media.iter()
                .find(|m| m.name == base || m.name.trim_start_matches('$') == base)
                .and_then(|m| m.pos())
                .map(|(x, y)| (x + dx, y + dy))
        },
        PosExpr::Grid(..) => None,
        PosExpr::Binary(a, op, b) => {
            let (ax, ay) = resolve_pos(project, a)?;
            let (bx, by) = resolve_pos(project, b)?;
            Some(match op {
                PosOp::Add => (ax + bx, ay + by),
                PosOp::Sub => (ax - bx, ay - by),
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compile_minimal() {
        let mut p = Project {
            meta: ProjectMeta::default(), config: Config::default(),
            media: vec![], characters: CharacterTable::default(),
            script: crate::syntax::parse_rgl("#s 第一幕\n[KP]:你好\n<wait>:10\n[柳在宽.默认]:再见").unwrap(),
            source: ProjectSource::default(), overrides: Overrides::default(),
            portraits: BTreeMap::new(),
        };
        p.characters.rows.push(CharRow {
            name: "柳在宽".into(), subtype: "默认".into(),
            fields: [("Animation".to_string(), "NA".to_string()), ("Bubble".to_string(), "NA".to_string())].into_iter().collect(),
        });
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        validate(&tl).unwrap();
        assert!(tl.total_frames > 0);
        assert_eq!(tl.chapters.len(), 1);
        assert_eq!(tl.chapters[0].title, "第一幕");
    }
}