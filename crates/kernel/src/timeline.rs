//! IR → 时间轴 + 场景。预览、时间轴、导出共用。
//!
//! 编译分两步：
//! 1. 排时间（`plan`）：给每条剧本指令定下起点、时长和轨道。普通指令一句接一句；
//!    粒子、背景视频、立绘小动作这类只叠在画面上，不占时间；演出段（`<perf>:start` … `end`）
//!    里的指令各有开始时间，可以同时进行。
//! 2. 扫描（`Sweep`）：按时间顺序执行指令，在每个时间边界切出一段画面（Segment），
//!    段内带「这一刻的完整画面」；有过程的效果（镜头补间、幕布、粒子……）记成演出事件（Cue）。
use crate::error::{Diagnostics, EfError};
use crate::layout;
use crate::model::*;
use crate::motion::{self, AlphaMode, CutMode, MotionMode, ScaleMode};
use crate::perf;
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

fn settings_default() -> BTreeMap<String, String> {
    let mut s = BTreeMap::new();
    for (k, v) in [
        ("bg_method_default", "cross"),
        ("bg_dur_default", "30"),
        ("am_method_default", "cross"),
        ("am_dur_default", "10"),
        ("bb_method_default", "cross"),
        ("bb_dur_default", "10"),
        ("tx_method_default", "all"),
        ("tx_dur_default", "5"),
        ("speech_speed", "220"),
        ("asterisk_pause", "12"),
        ("secondary_alpha", "58"),
        ("secondary_brightness", "100"),
        ("inline_method_apply", "both"),
        ("method_protocol", "none"),
        ("formula", "linear"),
    ] {
        s.insert(k.into(), v.into());
    }
    s
}

fn num_setting(s: &BTreeMap<String, String>, key: &str, fallback: f64) -> f64 {
    s.get(key).and_then(|v| v.parse().ok()).unwrap_or(fallback)
}

fn alpha_name(a: &AlphaMode) -> &'static str {
    match a {
        AlphaMode::Replace => "replace",
        AlphaMode::Delay => "delay",
        AlphaMode::Cross => "cross",
        AlphaMode::Black => "black",
    }
}
fn motion_name(m: &MotionMode) -> &'static str {
    match m {
        MotionMode::Static => "static",
        MotionMode::Pass => "pass",
        MotionMode::Leap => "leap",
        MotionMode::Circular => "circular",
        MotionMode::Shake(_) => "shake",
    }
}
fn cut_name(c: &CutMode) -> &'static str {
    match c {
        CutMode::In => "in",
        CutMode::Out => "out",
        CutMode::Both => "both",
    }
}

fn transition_for(
    _project: &Project,
    method: Option<&MethodSpec>,
    kind: &str,
    settings: &BTreeMap<String, String>,
) -> Transition {
    let clean_method = |s: &str| -> String {
        s.trim()
            .trim_start_matches('<')
            .trim_end_matches('>')
            .split('=')
            .next()
            .unwrap_or("cross")
            .trim()
            .to_string()
    };
    let default_method = match kind {
        "bg" => clean_method(
            &settings
                .get("bg_method_default")
                .cloned()
                .unwrap_or_else(|| "cross".into()),
        ),
        "am" => clean_method(
            &settings
                .get("am_method_default")
                .cloned()
                .unwrap_or_else(|| "cross".into()),
        ),
        "bb" => clean_method(
            &settings
                .get("bb_method_default")
                .cloned()
                .unwrap_or_else(|| "cross".into()),
        ),
        _ => "cross".into(),
    };
    let name = method.map(|m| m.method.clone()).unwrap_or(default_method);
    if name == "replace" && method.is_none() {
        // 默认淡入淡出，让演示画面不生硬；显式 <replace> 仍然硬切
        return Transition {
            method: "cross".into(),
            frames: 18,
            formula: settings
                .get("formula")
                .cloned()
                .unwrap_or_else(|| "linear".into()),
            alpha_mode: "cross".into(),
            motion: "static".into(),
            scale: 0.3,
            cut: "both".into(),
            ..Default::default()
        };
    }
    let parsed = motion::parse_method_name(&name).unwrap_or_default();
    let dur_key = match kind {
        "bg" => "_set_bg_dur",
        "am" => "_set_am_dur",
        "bb" => "_set_bb_dur",
        _ => "",
    };
    let dur_val_key = match kind {
        "bg" => "bg_dur_default",
        "am" => "am_dur_default",
        "bb" => "bb_dur_default",
        _ => "",
    };
    let explicit_default_dur = settings
        .get(dur_key)
        .filter(|v| v.as_str() == "1")
        .and_then(|_| settings.get(dur_val_key))
        .and_then(|v| v.parse::<u64>().ok());
    let default_method_dur = match kind {
        "bg" => settings.get("bg_method_default"),
        "am" => settings.get("am_method_default"),
        "bb" => settings.get("bb_method_default"),
        _ => None,
    }
    .and_then(|raw| raw.trim().trim_start_matches('<').trim_end_matches('>').split_once('='))
    .and_then(|(_, d)| d.trim().parse::<u64>().ok());
    let frames = method
        .and_then(|m| m.duration)
        .or_else(|| if method.is_none() { default_method_dur } else { None })
        .or_else(|| {
            if name != "replace" {
                explicit_default_dur
            } else {
                None
            }
        })
        .unwrap_or_else(|| {
            if name.contains("pass")
                || name.contains("leap")
                || name.contains("circular")
                || name.contains("cross")
                || name.contains("black")
            {
                24
            } else {
                1
            }
        });
    Transition {
        method: name,
        frames,
        formula: settings
            .get("formula")
            .cloned()
            .unwrap_or_else(|| "linear".into()),
        alpha_mode: alpha_name(&parsed.alpha).into(),
        motion: motion_name(&parsed.motion).into(),
        direction: parsed.direction,
        scale: motion::scale_value(&parsed.scale),
        cut: cut_name(&parsed.cut).into(),
        ..Default::default()
    }
    .with_scale_px(&parsed.scale)
}

impl Transition {
    fn with_scale_px(mut self, s: &ScaleMode) -> Self {
        if let ScaleMode::Pixels(p) = s {
            self.scale = *p as f64;
        }
        self
    }
}

fn truncate(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= n {
        s.to_string()
    } else {
        format!("{}…", chars[..n].iter().collect::<String>())
    }
}

fn is_narration(name: &str) -> bool {
    name == "KP" || name == "旁白" || name == "Narrator"
}

pub(crate) fn apply_weather(scene: &mut Scene, k: &str, v: &str) {
    let a = layout::wave_amount(v);
    match k {
        "rain" => scene.weather.rain = a,
        "snow" => scene.weather.snow = a,
        "fog" | "mist" => scene.weather.fog = a,
        "dust" | "ember" => scene.weather.dust = a,
        "clear" => {
            scene.weather = WeatherState::default();
            scene.grade = "none".into();
        }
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
        "grade" => {
            scene.grade = color
                .map(|s| s.to_string())
                .unwrap_or_else(|| "cold".into())
        }
        _ => {}
    }
}

/// 最早的 `<fx>:键=值` 写法（rain / flash / vignette / grade……）
pub(crate) fn apply_fx_body(scene: &mut Scene, body: &str) {
    for (k, v) in layout::parse_kv(body) {
        let amount = layout::wave_amount(&v);
        apply_fx(scene, &k, amount, Some(v.as_str()));
        // grade 的值本身是色名，不当强度
        if k == "grade" {
            scene.grade = v.clone();
        }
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

pub(crate) fn add_prop(scene: &mut Scene, project: &Project, body: &str) {
    if body == "clear" || body == "清除" {
        scene.props.clear();
        return;
    }
    let (name, coords) = match body.split_once('@') {
        Some((n, c)) => (n.trim(), Some(c)),
        None => (body.trim(), None),
    };
    if name.is_empty() {
        return;
    }
    let media = project
        .media
        .iter()
        .find(|m| m.name == name && matches!(m.media_type.as_str(), "Prop" | "Animation"));
    let key = media
        .and_then(|m| {
            m.s("filepath")
                .or_else(|| m.s("image"))
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| name.to_string());
    let mut p = PropState {
        name: name.to_string(),
        key,
        x: 960.0,
        y: 520.0,
        scale: 1.0,
        alpha: 100.0,
    };
    if let Some(m) = media {
        if let Some((x, y)) = m.pos() {
            p.x = x;
            p.y = y;
        }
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
            p.x = x;
            p.y = y;
        }
    }
    scene.props.retain(|q| q.name != p.name);
    scene.props.push(p);
}

impl DiceRoll {
    /// 回放脚本记录的出目，不重新掷骰。与原版 Dice 的两端显著区间一致。
    pub fn judge(&mut self, mode: &str, threshold: f64) {
        let Some(target) = self.target.filter(|_| mode != "ruleless") else {
            self.level = "无检定".into();
            self.success = false;
            return;
        };
        self.success = if mode == "DND" {
            self.roll >= target
        } else {
            self.roll <= target
        };
        let ratio = self.roll as f64 / self.faces.max(1) as f64;
        let extreme = ratio <= threshold || ratio > 1.0 - threshold;
        self.level = match (self.success, extreme) {
            (true, true) => "大成功",
            (true, false) => "成功",
            (false, true) => "大失败",
            (false, false) => "失败",
        }
        .into();
    }
}

fn apply_override(scene: &mut Scene, ov: &LineOverride) {
    for fx in &ov.fx {
        apply_fx(scene, &fx.kind, fx.amount, fx.color.as_deref());
    }
    if let Some(c) = &ov.camera {
        if c.push > 0.0 {
            scene.camera.push = c.push;
        }
        if c.shake > 0.0 {
            scene.camera.shake = c.shake;
        }
        scene.camera.pan_x = c.pan_x;
        scene.camera.pan_y = c.pan_y;
        if c.focus > 0.0 {
            scene.camera.focus = c.focus;
        }
        if let Some(g) = &c.grade {
            if g != "none" {
                scene.grade = g.clone();
            }
        }
    }
    if let Some(m) = &ov.music {
        scene.music = if m == "stop" || m.is_empty() {
            None
        } else {
            Some(m.clone())
        };
    }
}

/// `<set:目标>:值` 存进设置表时的文本（方法写成 `<方法=帧数>`）
fn setting_text(value: &SettingValue) -> String {
    if value.value_type == SettingValueType::Method {
        let m: MethodSpec = serde_json::from_value(value.value.clone()).unwrap_or(MethodSpec {
            method: "default".into(),
            duration: None,
        });
        format!(
            "<{}{}>",
            m.method,
            m.duration.map(|d| format!("={}", d)).unwrap_or_default()
        )
    } else {
        let raw = value.as_text();
        raw.trim().trim_matches(['\'', '"']).to_string()
    }
}

fn dur_set_flag(target: &str) -> Option<&'static str> {
    match target {
        "bg_dur_default" => Some("_set_bg_dur"),
        "am_dur_default" => Some("_set_am_dur"),
        "bb_dur_default" => Some("_set_bb_dur"),
        _ => None,
    }
}

fn check_protocol_neighbor(project: &Project, idx: usize, forward: bool, protocol: &str) -> bool {
    let target_idx = if forward {
        idx.checked_add(1)
    } else {
        idx.checked_sub(1)
    };
    let Some(other_idx) = target_idx else {
        return false;
    };
    let (Some(cur), Some(other)) = (project.script.get(idx), project.script.get(other_idx)) else {
        return false;
    };
    let (
        StatementKind::Dialog {
            characters: cur_chars,
            ..
        },
        StatementKind::Dialog {
            characters: other_chars,
            ..
        },
    ) = (&cur.kind, &other.kind)
    else {
        return false;
    };
    let (Some(a), Some(b)) = (cur_chars.first(), other_chars.first()) else {
        return false;
    };
    let a_sub = a.subtype.as_deref().unwrap_or("default");
    let b_sub = b.subtype.as_deref().unwrap_or("default");
    let mut flag = 0u8;
    if a.name == b.name {
        flag += 2;
    }
    if a_sub == b_sub {
        flag += 1;
        if a_sub == "default" && a.name != b.name {
            flag = 0;
        }
    }
    match protocol {
        "subtype" => matches!(flag, 1 | 3),
        "charactor" => matches!(flag, 2 | 3),
        "identical" => flag == 3,
        _ => false,
    }
}

fn protocol_method_override(
    project: &Project,
    stmt_idx: usize,
    kind: &str,
    settings: &BTreeMap<String, String>,
) -> Option<MethodSpec> {
    let protocol = settings
        .get("method_protocol")
        .map(String::as_str)
        .unwrap_or("none");
    if !matches!(protocol, "charactor" | "subtype" | "identical") {
        return None;
    }
    let mut flag = 0u8;
    if check_protocol_neighbor(project, stmt_idx, false, protocol) {
        flag += 2;
    }
    if check_protocol_neighbor(project, stmt_idx, true, protocol) {
        flag += 1;
    }
    let default_key = match kind {
        "bb" => "bb_method_default",
        _ => "am_method_default",
    };
    let raw_def = settings
        .get(default_key)
        .map(String::as_str)
        .unwrap_or("cross")
        .trim()
        .trim_start_matches('<')
        .trim_end_matches('>');
    let (base_name, base_dur) = match raw_def.split_once('=') {
        Some((m, d)) => (m.trim(), d.trim().parse::<u64>().ok()),
        None => (raw_def, None),
    };
    match flag {
        3 => Some(MethodSpec {
            method: "replace".into(),
            duration: Some(0),
        }),
        2 => Some(MethodSpec {
            method: format!("{}_out", base_name),
            duration: base_dur,
        }),
        1 => Some(MethodSpec {
            method: format!("{}_in", base_name),
            duration: base_dur,
        }),
        _ => None,
    }
}

fn parse_group_targets(raw: &str) -> Option<Vec<String>> {
    let t = raw.trim();
    let inner = t.strip_prefix('(')?.strip_suffix(')')?;
    let list: Vec<String> = inner
        .split(',')
        .map(|s| s.trim().trim_matches(['\'', '"']).to_string())
        .filter(|s| !s.is_empty())
        .collect();
    (!list.is_empty()).then_some(list)
}

fn voice_asset_from_sounds(project: &Project, sounds: &[SoundRef]) -> String {
    for s in sounds {
        if s.asterisk.is_none() {
            continue;
        }
        let raw = s.name.trim().trim_matches(['\'', '"']);
        if raw.is_empty() || raw.eq_ignore_ascii_case("NA") || raw.starts_with('*') {
            continue;
        }
        if let Some(m) = project
            .media
            .iter()
            .find(|m| m.name == raw && m.media_type == "Audio")
        {
            if let Some(fp) = m.s("filepath") {
                return fp.to_string();
            }
        }
        return raw.to_string();
    }
    String::new()
}

fn sp_speed_from(
    project: &Project,
    chars: &CharacterTable,
    name: &str,
    subtype: &str,
    settings: &BTreeMap<String, String>,
) -> f64 {
    // 回声表中的 SpeechRate 是 TTS 偏移量，不能当作每分钟字数。
    // 使用和前端一致的导入标记，不改写角色表，手工帧数及原声时长仍优先。
    if project.meta.author == "回声工坊工程" {
        return num_setting(settings, "speech_speed", 220.0);
    }
    chars
        .get_char(name, Some(subtype))
        .and_then(|r| r.get("SpeechRate"))
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| *v > 0.0)
        .unwrap_or_else(|| num_setting(settings, "speech_speed", 220.0))
}

fn sp_speed(
    project: &Project,
    name: &str,
    subtype: &str,
    settings: &BTreeMap<String, String>,
) -> f64 {
    sp_speed_from(project, &project.characters, name, subtype, settings)
}

/// 一条指令自己的帧数（不含「隐藏」）。排时间和执行都只认这里，避免两处算得不一样。
fn stmt_frames(
    project: &Project,
    stmt: &Statement,
    ov: &LineOverride,
    settings: &BTreeMap<String, String>,
    hold: Option<u64>,
    in_block: bool,
) -> u64 {
    let g = &project.overrides.global;
    let base = match &stmt.kind {
        StatementKind::Blank | StatementKind::Comment { .. } => 0,
        // 演出段里不用「等待」卡时间，改用开始时间
        StatementKind::Wait { .. } if in_block => 0,
        StatementKind::Dialog {
            characters,
            text,
            sounds,
            ..
        } => {
            let fps = project.config.frame_rate.max(1) as f64;
            let speed = ov.text_speed.unwrap_or_else(|| {
                characters
                    .first()
                    .map(|c| {
                        sp_speed(
                            project,
                            &c.name,
                            c.subtype.as_deref().unwrap_or("default"),
                            settings,
                        )
                    })
                    .unwrap_or_else(|| num_setting(settings, "speech_speed", 220.0))
            });
            let chars = crate::richtext::plain_text(text)
                .chars()
                .filter(|c| !c.is_whitespace())
                .count() as f64;
            let pause = num_setting(settings, "asterisk_pause", 12.0);
            let star = sounds
                .iter()
                .filter_map(|s| s.asterisk)
                .fold(0.0f64, f64::max);
            let auto = if star > 0.0 {
                (pause + star * fps) as u64 + g.auto_hold
            } else {
                (pause + (chars * 60.0 / speed.max(1.0) * fps).ceil()) as u64 + g.auto_hold
            };
            (auto as f64 / g.speed_scale.max(0.2)).round() as u64
        }
        StatementKind::Place { what, method, .. } => {
            let kind = match what {
                PlaceKind::Background => "bg",
                PlaceKind::Animation => "am",
                PlaceKind::Bubble => "bb",
            };
            transition_for(project, method.as_ref(), kind, settings)
                .frames
                .max(1)
        }
        StatementKind::Set { .. }
        | StatementKind::Move { .. }
        | StatementKind::Table { .. }
        | StatementKind::Music { .. }
        | StatementKind::Clear { .. } => 1,
        StatementKind::HitPoint { .. } => 4 * u64::from(project.config.frame_rate.max(1)),
        StatementKind::Dice { .. } => 5 * u64::from(project.config.frame_rate.max(1)),
        StatementKind::Wait { frames } => (*frames).max(1),
        StatementKind::Extension { name, body } => {
            // 一直生效的滤镜、手持晃动不用占时间，除非明确写了 dur
            let f = perf::raw_frames(name, body);
            if perf::class(name, body) == perf::Class::Persist
                && !perf::parse_any(name, body).has_dur()
            {
                1
            } else {
                f
            }
        }
    };
    hold.or(ov.duration)
        .map(|d| if base == 0 { 0 } else { d.max(1) })
        .unwrap_or(base)
}

// ============================================================================
// 第一步：排时间
// ============================================================================

struct Plan {
    stmts: Vec<StmtTime>,
    blocks: Vec<Block>,
    max_track: u32,
    /// 被小眼睛停用的轨道号（mw-track 注释）
    muted_tracks: std::collections::BTreeSet<u32>,
    /// 语义站位：行号 -> (距离, 位置)；mw-pos 注释
    positions: std::collections::BTreeMap<u32, (String, String)>,
}

/// 从注释里读摸工坊编辑器的轨道状态与站位标记。
/// 注释在 parse 阶段已被识别为 Comment，text 是去掉 `#` 后的内容。
/// - `# mw-track:2 mute=1 lock=0`
/// - `# mw-pos:3 dist=near pos=cright`
fn read_editor_marks(
    project: &Project,
) -> (
    std::collections::BTreeSet<u32>,
    std::collections::BTreeMap<u32, (String, String)>,
) {
    use std::collections::{BTreeMap, BTreeSet};
    let mut muted = BTreeSet::new();
    let mut positions = BTreeMap::new();
    for stmt in &project.script {
        let text = match &stmt.kind {
            StatementKind::Comment { text, .. } => text.as_str(),
            _ => continue,
        };
        let t = text.trim();
        if let Some(rest) = t.strip_prefix("mw-track:") {
            let n = rest
                .split(|c: char| !c.is_ascii_digit())
                .next()
                .unwrap_or("");
            if let Ok(track) = n.parse::<u32>() {
                if rest.split_whitespace().any(|kv| kv == "mute=1") {
                    muted.insert(track);
                }
            }
        } else if let Some(rest) = t.strip_prefix("mw-pos:") {
            let n = rest
                .split(|c: char| !c.is_ascii_digit())
                .next()
                .unwrap_or("");
            if let Ok(line) = n.parse::<u32>() {
                let mut dist = String::new();
                let mut pos = String::new();
                for kv in rest.split_whitespace() {
                    if let Some(v) = kv.strip_prefix("dist=") {
                        dist = v.trim_matches(',').to_string();
                    }
                    if let Some(v) = kv.strip_prefix("pos=") {
                        pos = v.trim_matches(',').to_string();
                    }
                }
                if !dist.is_empty() && dist != "-" || !pos.is_empty() && pos != "-" {
                    positions.insert(line, (dist, pos));
                }
            }
        }
    }
    (muted, positions)
}

/// 语义站位 -> 1920×1080 设计基准的画面坐标 (x, y) 与高度倍率。
/// 距离（远/中/近）缩放立绘，位置（左/中左/中/中右/右）横向排布。
fn stage_position(dist: &str, pos: &str) -> (f64, f64, f64) {
    let x = match pos {
        "left" => 360.0,
        "cleft" => 680.0,
        "center" => 960.0,
        "cright" => 1240.0,
        "right" => 1560.0,
        _ => 960.0,
    };
    let (y, scale) = match dist {
        "far" => (980.0, 0.72),
        "mid" => (1040.0, 1.0),
        "near" => (1080.0, 1.38),
        _ => (1080.0, 1.0),
    };
    (x, y, scale)
}

fn ext_of(stmt: &Statement) -> Option<(&str, &str)> {
    match &stmt.kind {
        StatementKind::Extension { name, body } => Some((name.as_str(), body.as_str())),
        _ => None,
    }
}

/// 给每条指令定起点、时长和轨道。
///
/// - 普通指令一句接一句（和最早的版本完全一样）。
/// - 粒子、立绘小动作、背景视频：叠在后面的指令上，不占时间。
/// - `<at>:N`：下一句从「上一条占时间的指令」开头算 N 帧后开始，也不占时间。
/// - 演出段（`<perf>:start` … `<perf>:end`）：段内指令从段头算时间，`<at>:N` 是固定的开始时间，
///   没写就自动接在上一条占时间的指令后面；整段播完主线才继续（后台循环段除外）。
fn plan(project: &Project, diag: &mut Diagnostics) -> Plan {
    let mut settings = settings_default();
    let n = project.script.len();
    let mut blocks: Vec<Block> = vec![];
    let mut max_track = 0u32;
    let (muted_tracks, positions) = read_editor_marks(project);

    let mut cursor: u64 = 0; // 主线走到哪
    let mut anchor: u64 = 0; // 上一条占时间指令的起点（段外 `<at>` 的基准）
    let mut last_start: u64 = 0; // 上一条占画面的指令的起点（注释、<at> 这些不占时间的行挂在它附近）
    let mut pending_at: Option<perf::AtDirective> = None;
    // 当前演出段
    let mut blk: Option<usize> = None;
    let mut blk_len: u64 = 0; // 段内最晚的结束时刻（相对段头）
    let mut blk_cursor: u64 = 0; // 段内「自动」的指令接在哪里
    let mut lanes: Vec<u64> = vec![]; // 每条轨道上一条指令的结束时刻，给并行的指令自动分道
    let mut pending_tr: Option<u64> = None; // <transition> 留给下一次换背景的转场时长

    let mut stmts: Vec<StmtTime> = Vec::with_capacity(n);
    for stmt in &project.script {
        let ov = project
            .overrides
            .lines
            .get(&stmt.line.to_string())
            .cloned()
            .unwrap_or_default();
        let ext = ext_of(stmt);
        let mut st = StmtTime {
            line: stmt.line,
            block: blk.map(|b| b as u32),
            ..Default::default()
        };

        // 演出段标记：只管排时间，自己不占时间
        if let Some(("perf", body)) = ext {
            if let Some(mark) = perf::parse_perf_mark(body) {
                st.start = cursor.max(last_start);
                st.end = st.start;
                match mark {
                    perf::PerfMark::Start {
                        name,
                        background,
                        wait_click,
                        must_watch,
                    } => {
                        if blk.is_some() {
                            diag.error(
                                EfError::new(
                                    "E_PERF_NESTED",
                                    "演出段不能嵌套：上一段还没结束，又开了新的一段",
                                )
                                .at(stmt.line)
                                .hint("先在这之前加一行 <perf>:end，或删掉多余的开始标记"),
                            );
                        } else {
                            blocks.push(Block {
                                name,
                                start: cursor,
                                end: cursor,
                                first_line: stmt.line,
                                last_line: stmt.line,
                                stmts: 0,
                                background,
                                period: 0,
                                wait_click,
                                must_watch,
                                tracks: 0,
                            });
                            blk = Some(blocks.len() - 1);
                            blk_len = 0;
                            blk_cursor = 0;
                            lanes.clear();
                        }
                    }
                    perf::PerfMark::End => {
                        if let Some(b) = blk.take() {
                            blocks[b].end = blocks[b].start + blk_len;
                            blocks[b].period = blk_len.max(1);
                            blocks[b].last_line = stmt.line;
                            st.start = blocks[b].end;
                            st.end = st.start;
                            if !blocks[b].background {
                                cursor = blocks[b].end;
                                anchor = blocks[b].start;
                            }
                        } else {
                            diag.warn(
                                EfError::new(
                                    "W_PERF_END",
                                    "这个「演出结束」前面没有对应的演出段开头",
                                )
                                .at(stmt.line)
                                .hint("删掉这一行，或在它前面加 <perf>:start"),
                            );
                        }
                    }
                    perf::PerfMark::Stop { .. } => {}
                }
                stmts.push(st);
                continue;
            }
        }
        // <at>：记下给下一句的排时间信息；连写几行时后写的算数
        if let Some(("at", body)) = ext {
            let a = perf::parse_at(body);
            let p = pending_at.get_or_insert_with(perf::AtDirective::default);
            if a.start.is_some() {
                p.start = a.start;
            }
            if a.hold.is_some() {
                p.hold = a.hold;
            }
            if a.track.is_some() {
                p.track = a.track;
            }
            st.start = cursor.max(last_start);
            st.end = st.start;
            stmts.push(st);
            continue;
        }
        // 空行和注释不占时间，也不吃掉前面留给下一句的 <at>
        if matches!(
            stmt.kind,
            StatementKind::Blank | StatementKind::Comment { .. }
        ) {
            st.start = cursor.max(last_start);
            st.end = st.start;
            stmts.push(st);
            continue;
        }

        let mut at = pending_at.take().unwrap_or_default();
        if let Some((name, body)) = ext {
            let a = perf::inline_at(name, &perf::parse_any(name, body));
            if a.start.is_some() {
                at.start = a.start;
            }
            if a.hold.is_some() {
                at.hold = a.hold;
            }
            if a.track.is_some() {
                at.track = a.track;
            }
        }
        if !at.track.is_some_and(|t| muted_tracks.contains(&t)) {
            if let StatementKind::Set { target, value } = &stmt.kind {
                if let Some(flag) = dur_set_flag(target) {
                    settings.insert(flag.into(), "1".into());
                }
                settings.insert(target.clone(), setting_text(value));
            }
        }

        let in_block = blk.is_some();
        let mut frames = if ov.hidden {
            0
        } else {
            stmt_frames(project, stmt, &ov, &settings, at.hold, in_block)
        };
        // 换背景的那一句按 <transition> 指定的转场时长来（手动时长仍然优先）
        if let StatementKind::Place {
            what: PlaceKind::Background,
            ..
        } = &stmt.kind
        {
            if let Some(f) = pending_tr.take() {
                if frames > 0 {
                    frames = at.hold.or(ov.duration).unwrap_or(f.max(1));
                }
            }
        }
        if let Some(("transition", body)) = ext {
            if !at.track.is_some_and(|t| muted_tracks.contains(&t)) {
                pending_tr = Some(perf::parse_any("transition", body).num("frames", 24.0) as u64);
            }
        }
        let frames = frames;
        let class = ext.map(|(name, body)| perf::class(name, body));
        let explicit_dur = ov.duration.is_some()
            || at.hold.is_some()
            || ext
                .map(|(name, body)| perf::parse_any(name, body).has_dur())
                .unwrap_or(false);
        // 演出段里哪些指令会让后面的指令等它：台词、换背景、幕布、有过程的镜头
        let blocking = match &stmt.kind {
            StatementKind::Dialog { .. }
            | StatementKind::Place { .. }
            | StatementKind::HitPoint { .. }
            | StatementKind::Dice { .. } => true,
            StatementKind::Extension { name, .. } => match class {
                Some(perf::Class::Timed) => {
                    matches!(name.as_str(), "curtain" | "camera" | "compose")
                }
                _ => false,
            },
            _ => false,
        };
        let (start, advances) = if let Some(b) = blk {
            let base = blocks[b].start;
            (
                base + at.start.unwrap_or(blk_cursor),
                blocking && frames > 0,
            )
        } else {
            match at.start {
                Some(off) => (anchor + off, false),
                None => (
                    cursor,
                    match class {
                        Some(perf::Class::Overlay) => false,
                        Some(perf::Class::Persist) => explicit_dur,
                        _ => frames > 0,
                    },
                ),
            }
        };
        // 轨道：主线是 0；并行的指令放到第一条空着的轨道上（也可以用 track= 指定）
        let track = match at.track {
            Some(t) => {
                let t = t.min(64);
                if t > 0 {
                    let slot = t as usize - 1;
                    if lanes.len() <= slot {
                        lanes.resize(slot + 1, 0);
                    }
                    lanes[slot] = lanes[slot].max(start + frames);
                }
                t
            }
            None if advances && !in_block => 0,
            None => {
                let slot = match lanes.iter().position(|e| *e <= start) {
                    Some(s) => s,
                    None => {
                        lanes.push(start);
                        lanes.len() - 1
                    }
                };
                lanes[slot] = start + frames;
                slot as u32 + 1
            }
        };

        if let Some(b) = blk {
            let base = blocks[b].start;
            if advances {
                blk_cursor = blk_cursor.max(start - base + frames);
            }
            if frames > 0 {
                blk_len = blk_len.max(start - base + frames);
            }
            blocks[b].stmts += 1;
            blocks[b].tracks = blocks[b].tracks.max(track);
            if blocks[b].background && blocking {
                diag.warn(
                    EfError::new(
                        "W_PERF_LOOP_STATE",
                        "后台循环的演出段里，台词、换背景、幕布和镜头只播一轮",
                    )
                    .at(stmt.line)
                    .hint("后台循环只放粒子、视频、浮动文字这类不改变剧情画面的指令"),
                );
            }
        } else if advances {
            cursor = start + frames;
            anchor = start;
        }
        max_track = max_track.max(track);
        st.start = start;
        st.end = start + frames;
        st.frames = frames;
        st.track = track;
        st.fixed = at.start.is_some();
        st.advances = advances;
        last_start = start;
        stmts.push(st);
    }

    // 不占时间的行（注释、<at>、演出段标记）在时间轴上不晚于它的下一条指令：
    // 注释贴着它下面那句，<at> 贴着它管的那句
    let mut cap = u64::MAX;
    for st in stmts.iter_mut().rev() {
        if st.frames == 0 {
            st.start = st.start.min(cap);
            st.end = st.start;
        } else {
            cap = st.start;
        }
    }

    if let Some(b) = blk {
        diag.warn(
            EfError::new(
                "W_PERF_OPEN",
                format!("演出段「{}」缺少结束标记", blocks[b].name),
            )
            .at(blocks[b].first_line)
            .hint("在这一段的最后加一行 <perf>:end"),
        );
        blocks[b].end = blocks[b].start + blk_len;
        blocks[b].period = blk_len.max(1);
    }
    Plan {
        stmts,
        blocks,
        max_track,
        muted_tracks,
        positions,
    }
}

// ============================================================================
// 第二步：按时间顺序执行，切出画面
// ============================================================================

#[derive(Default)]
struct OneShots {
    flash: Option<usize>,
    shake: Option<usize>,
    glitch: Option<usize>,
    title: Option<usize>,
    sfx: Option<usize>,
}

struct Sweep<'a> {
    project: &'a Project,
    diag: &'a mut Diagnostics,
    plan: Plan,
    settings: BTreeMap<String, String>,
    /// 立绘/位置被 `<move>` 改过的坐标（含 FreePos），按媒体名持久保存
    moved: BTreeMap<String, (f64, f64)>,
    /// 被 `<move>` 指定或绑定了 `BezierCurve` 的媒体轨迹
    moved_curves: BTreeMap<String, CurveTrack>,
    /// 运行期可变角色表副本（`<table:Name.Col>` / `<table:Name.Subtype.Col>` 动态改写）
    runtime_chars: CharacterTable,
    scene: Scene,
    segments: Vec<Segment>,
    cues: Vec<Cue>,
    /// 一直生效、直到被停掉的演出事件（粒子、背景视频）
    open: Vec<perf::Open>,
    /// 后台循环里还没限定时长的演出事件
    loops: Vec<usize>,
    assets: Vec<String>,
    chapters: Vec<Chapter>,
    chapter: Option<String>,
    chapter_start: u64,
    chapter_line: usize,
    /// 已经切出的画面走到哪
    cursor: u64,
    /// 正在进行的指令（按开始时间排）
    active: Vec<usize>,
    /// 最近开始的一条指令（没有指令在进行时，画面仍算它的）
    last_started: Option<usize>,
    ends: BinaryHeap<Reverse<(u64, usize)>>,
    /// 一次性效果分别是哪条指令设的，那条指令结束时就收掉
    owners: OneShots,
    dice_stack: Vec<(usize, DiceState)>,
    hp_stack: Vec<(usize, String, HpState)>,
    /// 每个母窗独立保存的记录；键只到母窗名，不带子键。
    chat_histories: BTreeMap<String, Vec<ChatEntryState>>,
    /// 每次追加/清空生成一份不可变快照，画面段只记下标。
    chat_store: Vec<ChatWindowState>,
    // 短对白插入长句时，仅暂存被盖住的对白层，不回滚背景或常驻容器。
    suspended: Vec<(usize, DialogueInfo, Vec<SpriteState>, Vec<BubbleState>)>,
    last_dialogue: Option<(usize, DialogueInfo)>,
    /// `<transition>` 留给下一次换背景的转场
    pending_trans: Option<Transition>,
    /// 正在进行的转场：定义、开始帧、结束帧、出发画面是第几段
    cur_trans: Option<(Transition, u64, u64, Option<usize>)>,
    /// 这一条指令执行时产生的转场
    pending: Option<Transition>,
    /// 互动式对话 / 镜像 / 退场状态机
    interactive: crate::interactive::PortraitManager,
}

impl<'a> Sweep<'a> {
    fn ov(&self, line: usize) -> LineOverride {
        self.project
            .overrides
            .lines
            .get(&line.to_string())
            .cloned()
            .unwrap_or_default()
    }

    fn chat_snapshot(&mut self, window: &str) -> Option<usize> {
        let geom = layout::chat_window_geom(self.project, window)?;
        let messages = self
            .chat_histories
            .get(&geom.window)
            .cloned()
            .unwrap_or_default();
        let idx = self.chat_store.len();
        self.chat_store.push(ChatWindowState {
            window: geom.window,
            image: geom.image,
            image_scale: geom.image_scale,
            x: geom.x,
            y: geom.y,
            w: geom.w,
            h: geom.h,
            content_x: geom.content_x,
            content_y: geom.content_y,
            content_w: geom.content_w,
            content_h: geom.content_h,
            am_left: geom.am_left,
            am_right: geom.am_right,
            sub_distance: geom.sub_distance,
            messages,
        });
        Some(idx)
    }

    fn chat_bubble(
        &mut self,
        window: &str,
        media: String,
        start: u64,
        header: String,
        effect: String,
    ) -> Option<BubbleState> {
        let geom = layout::chat_window_geom(self.project, window)?;
        let history = self.chat_snapshot(window)?;
        Some(BubbleState {
            persistent: false,
            start_frame: start,
            media,
            image: geom.image,
            image_scale: geom.image_scale,
            text_x: 0.0,
            text_y: 0.0,
            header_x: 0.0,
            header_y: 0.0,
            line_distance: 1.2,
            header_font_size: 24.0,
            header_color: "#EDE7DA".into(),
            header,
            text: String::new(),
            spans: vec![],
            x: geom.x,
            y: geom.y,
            w: geom.w,
            h: geom.h,
            font_size: 30.0,
            line_limit: 0,
            shape: "chat".into(),
            tail: "none".into(),
            align: "left".into(),
            alpha: 100.0,
            effect,
            effect_frames: 0,
            speed: 220.0,
            color: String::new(),
            text_color: "#221E1A".into(),
            name_plate: false,
            caption: false,
            chat_history: Some(history),
            ..Default::default()
        })
    }

    /// 往指定窗口追加消息并返回当前窗口画面。历史按内容区高度裁掉最早记录。
    #[allow(clippy::too_many_arguments)]
    fn append_chat(
        &mut self,
        window: &str,
        key: &str,
        header: &str,
        text: &str,
        effect: &str,
        effect_frames: u64,
        speed: f64,
        start: u64,
        line: usize,
    ) -> Option<BubbleState> {
        let cw = layout::chat_window_geom(self.project, window)?;
        let Some((geom, align, animation)) =
            layout::chat_message_geom(self.project, window, key, header, text, effect)
        else {
            self.diag.warn(
                EfError::new(
                    "W_CHAT_KEY",
                    format!(
                        "聊天窗「{}」没有子键「{}」或子气泡不可用，本条消息未追加",
                        cw.window, key
                    ),
                )
                .at(line)
                .hint("检查 sub_key / sub_Bubble，或把角色表 Bubble 改成已有子键"),
            );
            return None;
        };
        let spans = crate::richtext::parse_rich_with_glyphs(
            text,
            (!geom.glyphs.is_empty()).then_some(&geom.glyphs),
        );
        let headers = layout::resolve_bubble_headers(self.project, &geom, None, header);
        let transparent_bubble = geom.shape == "none";
        let message = BubbleState {
            persistent: false,
            start_frame: start,
            media: geom.media.clone(),
            image: geom.image.clone(),
            image_scale: geom.image_scale,
            text_x: geom.text_x,
            text_y: geom.text_y,
            header_x: geom.header_x,
            header_y: geom.header_y,
            line_distance: geom.line_distance,
            header_font_size: geom.header_font_size,
            header_color: geom.header_color.clone(),
            header: header.to_string(),
            text: text.to_string(),
            spans,
            x: cw.content_x,
            y: cw.content_y,
            w: geom.w,
            h: geom.h,
            font_size: geom.font_size,
            line_limit: geom.line_limit,
            shape: geom.shape,
            tail: geom.tail,
            align: geom.align,
            alpha: 100.0,
            effect: effect.to_string(),
            effect_frames,
            speed,
            color: geom.fill,
            text_color: geom.text_color,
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
            curve_path: None,
            vertical_align: geom.vertical_align,
            line_num_est: geom.line_num_est,
        };
        let est_h = (geom.font_size * geom.line_distance.max(1.2) * 1.25).max(48.0);
        // 回声透明底气泡（filepath=None/'empty' 等）的 w/h 是整屏舞台 1920×1080，并不代表单条消息高度；
        // 聊天窗历史容量按文字实际高度估算，否则整屏高度会把历史压缩成只剩 1 条。
        let min_h = if transparent_bubble {
            est_h
        } else if geom.h > 0.0 {
            geom.h
        } else {
            est_h
        };
        let capacity = ((cw.content_h + cw.sub_distance) / (min_h + cw.sub_distance).max(1.0))
            .ceil()
            .max(1.0) as usize;
        let history = self.chat_histories.entry(cw.window.clone()).or_default();
        history.push(ChatEntryState {
            key: key.to_string(),
            align,
            animation,
            bubble: message,
        });
        if history.len() > capacity {
            let drop = history.len() - capacity;
            history.drain(0..drop);
        }
        self.chat_bubble(
            &cw.window,
            format!("{}:{}", cw.window, key),
            start,
            header.to_string(),
            effect.to_string(),
        )
    }

    fn put_chat_bubble(&mut self, bubble: BubbleState) {
        let window = bubble
            .chat_history
            .and_then(|id| self.chat_store.get(id))
            .map(|s| s.window.clone());
        self.scene.bubbles.retain(|b| {
            if let (Some(w), Some(id)) = (window.as_ref(), b.chat_history) {
                self.chat_store.get(id).is_none_or(|old| old.window != *w)
            } else {
                b.media != bubble.media
            }
        });
        self.scene.bubbles.push(bubble);
    }

    /// 这一刻该显示哪条指令：正在说的台词优先，其次最近开始的指令
    fn pick(&self) -> Option<usize> {
        let is_dialog =
            |i: usize| matches!(self.project.script[i].kind, StatementKind::Dialog { .. });
        self.active
            .iter()
            .rev()
            .find(|i| is_dialog(**i))
            .or_else(|| self.active.last())
            .copied()
            .or(self.last_started)
    }

    fn describe(&self, seg: &mut Segment, p: Option<usize>) {
        let i = match p {
            Some(i) => i,
            None => return,
        };
        let stmt = &self.project.script[i];
        let st = &self.plan.stmts[i];
        let ov = self.ov(stmt.line);
        seg.line = stmt.line;
        seg.raw = stmt.raw.clone();
        seg.kind = stmt.type_name().into();
        seg.label = label_of(stmt);
        seg.note = ov.note.clone().unwrap_or_default();
        seg.stmt_start = st.start;
        seg.stmt_end = st.end;
        seg.track = st.track;
        seg.block = st.block;
        if self.active.contains(&i) && matches!(stmt.kind, StatementKind::Dialog { .. }) {
            if let Some((di, d)) = &self.last_dialogue {
                if *di == i {
                    seg.dialogue = Some(d.clone());
                }
            }
        }
    }

    /// 紧挨在当前时刻之前、占时间的最后一段是第几段（转场的「出发画面」）
    fn prev_real(&self) -> Option<usize> {
        match self.segments.last() {
            Some(s) if s.frames > 0 && s.end == self.cursor => Some(s.index),
            _ => None,
        }
    }

    /// 把画面切到 `until`：之前的那一段到此为止，带上此刻的画面
    fn cut(&mut self, until: u64) {
        if until <= self.cursor {
            return;
        }
        let idx = self.segments.len();
        let (transition, trans_start, trans_from) = match &self.cur_trans {
            Some((t, s, e, from)) if *s <= self.cursor && self.cursor < *e => {
                let mut t = t.clone();
                t.frames = e - s;
                (t, *s, from.filter(|f| f + 1 != idx))
            }
            _ => (Transition::default(), 0, None),
        };
        let mut seg = Segment {
            index: idx,
            start: self.cursor,
            end: until,
            frames: until - self.cursor,
            scene: self.scene.clone(),
            transition,
            trans_start,
            trans_from,
            chapter: self.chapter.clone(),
            ..Default::default()
        };
        let p = self.pick();
        self.describe(&mut seg, p);
        self.segments.push(seg);
        self.cursor = until;
    }

    fn clear_oneshot(&mut self, slot: usize) {
        match slot {
            0 => self.scene.flash = 0.0,
            1 => self.scene.shake = 0.0,
            2 => self.scene.glitch = 0.0,
            3 => self.scene.title = None,
            _ => self.scene.sfx.clear(),
        }
    }

    fn owner(&self, slot: usize) -> Option<usize> {
        match slot {
            0 => self.owners.flash,
            1 => self.owners.shake,
            2 => self.owners.glitch,
            3 => self.owners.title,
            _ => self.owners.sfx,
        }
    }
    fn set_owner(&mut self, slot: usize, i: Option<usize>) {
        match slot {
            0 => self.owners.flash = i,
            1 => self.owners.shake = i,
            2 => self.owners.glitch = i,
            3 => self.owners.title = i,
            _ => self.owners.sfx = i,
        }
    }

    /// 一次性效果从这一刻起算这条指令的：那条指令结束时收掉
    fn adopt_oneshots(&mut self, i: usize, before: [f64; 5]) {
        let now = self.oneshot_values();
        for k in 0..5 {
            if now[k] > 0.0 && (self.owner(k).is_none() || now[k] != before[k]) {
                self.set_owner(k, Some(i));
            }
        }
    }

    fn oneshot_values(&self) -> [f64; 5] {
        let s = &self.scene;
        [
            s.flash,
            s.shake,
            s.glitch,
            s.title.is_some() as u8 as f64,
            s.sfx.len() as f64,
        ]
    }

    /// 一条指令结束：收掉它带来的一次性效果；气泡平时留着，只有别的台词已经在同时说才让位
    fn finish(&mut self, i: usize) {
        self.active.retain(|x| *x != i);
        if let Some(n) = self.dice_stack.iter().position(|(owner, _)| *owner == i) {
            self.dice_stack.remove(n);
            self.scene.dice = self.dice_stack.last().map(|(_, v)| v.clone());
        }
        if let Some(n) = self.hp_stack.iter().position(|(owner, ..)| *owner == i) {
            let (_, name, _) = self.hp_stack.remove(n);
            self.scene.hp.remove(&name);
            if let Some((_, _, v)) = self.hp_stack.iter().rev().find(|(_, k, _)| *k == name) {
                self.scene.hp.insert(name, v.clone());
            }
        }
        for slot in 0..5 {
            if self.owner(slot) == Some(i) {
                self.clear_oneshot(slot);
                self.set_owner(slot, None);
            }
        }
        self.suspended.retain(|(owner, ..)| *owner != i);
        if self
            .last_dialogue
            .as_ref()
            .is_some_and(|(owner, _)| *owner == i)
        {
            self.last_dialogue = None;
            if let Some((owner, dialogue, actors, bubbles)) = self.suspended.pop() {
                self.scene.sprites.retain(|s| s.persistent);
                self.scene.bubbles.retain(|b| b.persistent);
                self.scene.sprites.extend(actors);
                self.scene.bubbles.extend(bubbles);
                self.last_dialogue = Some((owner, dialogue));
            }
        }
    }

    fn drain_ends(&mut self, until: u64) {
        while let Some(Reverse((e, i))) = self.ends.peek().copied() {
            if e > until {
                break;
            }
            self.ends.pop();
            self.cut(e);
            self.finish(i);
        }
    }

    /// 停掉后台循环的演出段（换章时全部停；`<perf>:stop` 可以只停一段）
    fn stop_loops(&mut self, at: u64, name: Option<&str>) {
        let mut keep: Vec<usize> = vec![];
        for &ci in &self.loops {
            let bname = self
                .plan
                .stmts
                .get(self.cues[ci].line.saturating_sub(1))
                .and_then(|st| st.block)
                .and_then(|b| self.plan.blocks.get(b as usize))
                .map(|b| b.name.clone())
                .unwrap_or_default();
            let hit = name.map(|n| n.is_empty() || n == bname).unwrap_or(true);
            if hit && at > self.cues[ci].start {
                // 只限定它一共播到哪：frames 是每轮自己的时长，不动
                self.cues[ci].end = at - self.cues[ci].start;
            } else {
                keep.push(ci);
            }
        }
        self.loops = keep;
    }

    fn execute(&mut self, i: usize) {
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
        self.run(i, &ov, st.start, st.frames);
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
        let settings = self.settings.clone();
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
                let (transition, dialogue) = self.exec_dialog(i, ov, frames);
                self.last_dialogue = Some((i, dialogue));
                self.pending = Some(transition);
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
                                "empty" | "black" | "white" | "greenscreen" | "notetext" | "none" | "na"
                            );
                            if !builtin_bg && !self.assets.contains(&key) && !key.is_empty() {
                                self.assets.push(key.clone());
                            }
                            if !self.project.media.iter().any(|m| m.name == *target) {
                                self.diag.warn(
                                    EfError::new(
                                        "W_MEDIA_404",
                                        format!("找不到背景「{}」，使用渐变占位", target),
                                    )
                                    .at(line)
                                    .hint("检查背景名，或在媒体定义里补 Background"),
                                );
                            }
                            let bg_media = self.project.media.iter().find(|m| m.name == *target);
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
                                &settings,
                            ))
                        });
                    }
                    PlaceKind::Animation => {
                        // AmS / BbS 各自一个独立槽位，替换和关闭不影响当句人物。
                        self.scene.sprites.retain(|s| !s.persistent);
                        if target != "NA" {
                            match parse_group_targets(target) {
                                Some(group) if group.len() > 1 => {
                                    let mut layers = Vec::with_capacity(group.len());
                                    let mut first_key = String::new();
                                    for gname in &group {
                                        let (mut ggeom, gkey) = layout::sprite_geom(
                                            self.project,
                                            gname,
                                            self.scene.sprites.len(),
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
                                    let sp = SpriteState {
                                        persistent: true,
                                        name: target.clone(),
                                        slot: self.scene.sprites.len(),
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
                                    self.scene.sprites.retain(|s| s.name != *target);
                                    self.scene.sprites.push(sp);
                                }
                                parsed => {
                                    let unwrapped = parsed.and_then(|mut v| v.pop());
                                    let single = unwrapped.as_ref().unwrap_or(target);
                                    let media = self.project.media.iter().find(|m| m.name == *single);
                                    let (mut geom, key) = layout::sprite_geom(
                                        self.project,
                                        single,
                                        self.scene.sprites.len(),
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
                                    let curve_path = self.moved_curves.get(single).cloned().or_else(|| {
                                        media.and_then(|m| {
                                            layout::curve_for_media(
                                                self.project,
                                                m,
                                                start,
                                                Some(&self.moved),
                                            )
                                        })
                                    });
                                    let layers =
                                        layout::sprite_layers(self.project, single, Some(&self.moved));
                                    for l in &layers {
                                        if !l.portrait.is_empty() && !self.assets.contains(&l.portrait) {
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
                                    let sp = SpriteState {
                                        persistent: true,
                                        name: single.clone(),
                                        slot: self.scene.sprites.len(),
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
                                        sprite_meta,
                                        curve_path,
                                        layers,
                                    };
                                    self.scene.sprites.retain(|s| s.name != *single);
                                    self.scene.sprites.push(sp);
                                }
                            }
                        }
                        self.pending = Some(transition_for(
                            self.project,
                            method.as_ref(),
                            "am",
                            &settings,
                        ));
                    }
                    PlaceKind::Bubble => {
                        let chat_place = target != "NA"
                            && layout::chat_window_geom(self.project, target).is_some();
                        if chat_place {
                            // 普通气泡仍保持“一个放置槽”；聊天窗是容器，允许不同母窗并存，
                            // 同一母窗只保留最新快照。
                            self.scene
                                .bubbles
                                .retain(|b| !b.persistent || b.chat_history.is_some());
                        } else {
                            self.scene.bubbles.retain(|b| !b.persistent);
                        }
                        if target != "NA" {
                            let text = bubble.as_ref().map(|b| b.main.clone()).unwrap_or_default();
                            let raw_header = bubble
                                .as_ref()
                                .map(|b| b.header.clone())
                                .unwrap_or_default();
                            let effect = bubble
                                .as_ref()
                                .and_then(|b| b.text_effect.as_ref())
                                .map(|m| m.method.clone())
                                .unwrap_or_else(|| "all".into());
                            let effect_frames = bubble
                                .as_ref()
                                .and_then(|b| b.text_effect.as_ref()?.duration)
                                .unwrap_or(5);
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
                                    b.persistent = true;
                                    b.header = shown;
                                    self.put_chat_bubble(b.clone());
                                }
                            } else {
                                let geom = layout::bubble_geom(
                                    self.project,
                                    target,
                                    &raw_header,
                                    &text,
                                    &effect,
                                );
                                let spans = crate::richtext::parse_rich_with_glyphs(
                                    &text,
                                    (!geom.glyphs.is_empty()).then_some(&geom.glyphs),
                                );
                                let headers = layout::resolve_bubble_headers(
                                    self.project,
                                    &geom,
                                    None,
                                    &raw_header,
                                );
                                let curve_path = self.moved_curves.get(target).cloned().or_else(|| {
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
                                let (bx, by) = self
                                    .moved
                                    .get(target)
                                    .copied()
                                    .unwrap_or((geom.x, geom.y));
                                self.scene.bubbles.push(BubbleState {
                                    persistent: true,
                                    start_frame: start,
                                    media: target.clone(),
                                    header: raw_header,
                                    text: text.clone(),
                                    image: geom.image.clone(),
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
                                    speed: 220.0,
                                    color: geom.fill,
                                    text_color: geom.text_color,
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
                                });
                            }
                        }
                        self.pending = Some(transition_for(
                            self.project,
                            method.as_ref(),
                            "bb",
                            &settings,
                        ));
                    }
                }
            }
            StatementKind::Set { target, value } => {
                if target.eq_ignore_ascii_case("BGM") {
                    self.diag.warn(
                        EfError::new(
                            "W_SET_BGM",
                            "回声工坊不支持 <set:BGM>，请改用 <BGM>:音乐名",
                        )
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
                    self.moved.insert(target.clone(), (x, y));
                    let (_, key) = layout::sprite_geom(self.project, target, 0);
                    for sp in self.scene.sprites.iter_mut() {
                        if sp.name == *target || (!key.is_empty() && sp.portrait == key) {
                            sp.x = x;
                            sp.y = y;
                            if !matches!(expr, PosExpr::Name(raw) if self.project.media.iter().any(|m| m.name == raw.trim_start_matches('$') && m.media_type == "BezierCurve"))
                            {
                                sp.curve_path = None;
                            }
                        }
                    }
                    for b in self.scene.bubbles.iter_mut() {
                        if b.media == *target {
                            b.x = x;
                            b.y = y;
                        }
                    }
                } else {
                    self.diag.warn(
                        EfError::new("W_MOVE_POS", format!("无法解析 <move:{target}> 的位置表达式"))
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
                for row in &mut self.runtime_chars.rows {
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
                self.scene.music = if target == "stop" {
                    None
                } else {
                    Some(target.clone())
                };
                if let Some(m) = &ov.music {
                    self.scene.music = if m == "stop" { None } else { Some(m.clone()) };
                }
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
                            .or_else(|| Some(transition_for(self.project, None, "bg", &settings)));
                    }
                }
            }
        }
        apply_override(&mut self.scene, ov);
    }

    /// 台词：重建立绘、生成气泡，算出这句的转场
    fn exec_dialog(
        &mut self,
        i: usize,
        ov: &LineOverride,
        frames: u64,
    ) -> (Transition, DialogueInfo) {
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
        let inline_ev = crate::richtext::extract_inline_events(text);
        let clean_text = &inline_ev.clean_raw;
        let settings = self.settings.clone();
        let project = self.project;
        self.scene.bubbles.retain(|b| b.persistent);
        self.scene.sprites.retain(|s| s.persistent);
        let mut speakers: Vec<SpeakerInfo> = vec![];
        let mut built_sprites: Vec<SpriteState> = vec![];
        let mut built_explicit_pos = false;
        let raw_effect = settings
            .get("tx_method_default")
            .cloned()
            .unwrap_or_else(|| "all".into());
        let raw_effect = raw_effect
            .trim()
            .trim_start_matches('<')
            .trim_end_matches('>');
        let (effect_name, effect_dur) = raw_effect.split_once('=').unwrap_or((raw_effect, ""));
        let effect = text_effect
            .as_ref()
            .map(|m| m.method.clone())
            .unwrap_or_else(|| effect_name.to_string());
        let effect_frames = text_effect
            .as_ref()
            .and_then(|m| m.duration)
            .or_else(|| effect_dur.parse::<u64>().ok())
            .unwrap_or_else(|| num_setting(&settings, "tx_dur_default", 5.0) as u64);
        let spans = crate::richtext::parse_rich(clean_text);
        let runtime_chars = self.runtime_chars.clone();
        let voice_asset = voice_asset_from_sounds(project, sounds);
        let voice_delay = if voice_asset.is_empty() {
            0
        } else {
            (num_setting(&settings, "asterisk_pause", 12.0) / 2.0) as u64
        };
        let inline_apply = settings
            .get("inline_method_apply")
            .map(String::as_str)
            .unwrap_or("both");
        let am_proto = protocol_method_override(project, i, "am", &settings);
        let bb_proto = protocol_method_override(project, i, "bb", &settings);
        let am_method_spec: Option<MethodSpec> = if matches!(inline_apply, "animation" | "both") {
            inline_method.clone().or(am_proto)
        } else {
            am_proto
        };
        let bb_method_spec: Option<MethodSpec> = if matches!(inline_apply, "bubble" | "both") {
            inline_method.clone().or(bb_proto)
        } else {
            bb_proto
        };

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
            let row = runtime_chars.get_char(&cr.name, cr.subtype.as_deref());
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
            let alpha = cr
                .alpha
                .map(|a| a as f64)
                .or(ov.alpha.map(|a| a as f64))
                .unwrap_or(if primary {
                    100.0
                } else {
                    num_setting(&settings, "secondary_alpha", 58.0)
                });
            let brightness = if primary {
                100.0
            } else {
                num_setting(&settings, "secondary_brightness", 100.0)
            };
            let color = layout::color_for(&cr.name);
            let (portrait, expr) = layout::portrait_for(project, &cr.name, &subtype);
            let binding = row
                .and_then(|r| r.get("Animation"))
                .map(str::trim)
                .filter(|v| !v.is_empty());
            let orig_binding = project
                .characters
                .get_char(&cr.name, cr.subtype.as_deref())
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
                if project.media.iter().any(|m| m.name == animation) {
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
                    project
                        .media
                        .iter()
                        .find(|m| m.name == animation)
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
                let speed = ov
                    .text_speed
                    .unwrap_or_else(|| sp_speed_from(project, &runtime_chars, &cr.name, &subtype, &settings));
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
                    let geom = layout::bubble_geom(project, &bubble_name, &cr.name, text, &effect);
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
                    let bubble_spans = crate::richtext::parse_rich_with_glyphs(
                        clean_text,
                        (!geom.glyphs.is_empty()).then_some(&geom.glyphs),
                    );
                    let headers =
                        layout::resolve_bubble_headers(project, &geom, row, &cr.name);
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
                        start_frame: self.plan.stmts[i].start,
                        media: bubble_name.clone(),
                        header: cr.name.clone(),
                        text: clean_text.to_string(),
                        image: geom.image.clone(),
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
                        speed,
                        color: geom.fill,
                        text_color: geom.text_color,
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
                b.speed = ov.text_speed.unwrap_or(sp_speed_from(
                    project,
                    &runtime_chars,
                    &sp.name,
                    &sp.subtype,
                    &settings,
                ));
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
            params.insert("box".into(), if sh.is_box { "1".into() } else { "0".into() });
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
            let speaker_sprite = built_sprites.into_iter().next();
            let slot_sprites = self.interactive.build_turn_or_host_sprites(
                stmt_start,
                speaker_sprite,
                built_explicit_pos,
                resolved_switches,
            );
            for sp in slot_sprites {
                self.scene.sprites.push(sp);
            }
        }

        let speed = ov.text_speed.unwrap_or_else(|| {
            speakers
                .first()
                .map(|s| sp_speed_from(project, &runtime_chars, &s.name, &s.subtype, &settings))
                .unwrap_or_else(|| num_setting(&settings, "speech_speed", 220.0))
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
        let (chosen_method, chosen_kind) = if inline_apply == "bubble" && am_method_spec.is_none() {
            (bb_method_spec.as_ref(), "bb")
        } else {
            (am_method_spec.as_ref().or(bb_method_spec.as_ref()), "am")
        };
        (
            transition_for(project, chosen_method, chosen_kind, &settings),
            dialogue,
        )
    }
}

fn label_of(stmt: &Statement) -> String {
    match &stmt.kind {
        StatementKind::Dialog {
            characters, text, ..
        } => format!(
            "{}｜{}",
            characters
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>()
                .join("/"),
            truncate(&crate::richtext::plain_text(text), 18)
        ),
        StatementKind::Place { what, target, .. } => format!(
            "{}｜{}",
            match what {
                PlaceKind::Background => "背景",
                PlaceKind::Animation => "立绘",
                PlaceKind::Bubble => "气泡",
            },
            target
        ),
        StatementKind::Music { target } => format!("音乐｜{}", target),
        StatementKind::Dice { items } => format!(
            "骰子｜{}",
            items
                .iter()
                .map(|d| d.label.as_str())
                .collect::<Vec<_>>()
                .join("、")
        ),
        StatementKind::HitPoint { character, .. } => format!("血量｜{}", character),
        StatementKind::Wait { frames } => format!("等待｜{} 帧", frames),
        StatementKind::Clear { target } => format!("清除｜{}", target),
        StatementKind::Set { target, .. } => format!("设置｜{}", target),
        StatementKind::Move { target, .. } => format!("移动｜{}", target),
        StatementKind::Table { target, .. } => format!("表格｜{}", target),
        StatementKind::Extension { name, body } => {
            if name == "compose" {
                return format!(
                    "演出模板｜{}",
                    truncate(body.split('|').next().unwrap_or(""), 32)
                );
            }
            let tag = match name.as_str() {
                "fx" => "特效",
                "camera" => "镜头",
                "weather" => "天气",
                "prop" => "道具",
                "title" => "标题",
                "particle" => "粒子",
                "curtain" => "幕布",
                "transition" => "转场",
                "act" => "立绘",
                "video" => "视频",
                "at" => "定时",
                "perf" => "演出段",
                "interactive" => "互动",
                _ => "扩展",
            };
            // 能对上效果目录的，用目录里的中文名
            let what = perf::parse_line(&stmt.raw)
                .and_then(|v| v["name"].as_str().map(|s| s.to_string()))
                .unwrap_or_else(|| truncate(body, 18));
            format!("{}｜{}", tag, what)
        }
        StatementKind::Comment { text, .. } => format!("注释｜{}", truncate(text, 18)),
        StatementKind::Blank => "空行".into(),
    }
}

/// 把演出事件挂到与它时间有交集的段上（前端每帧只查当前段的这一小张表）
fn attach_cues(segments: &mut [Segment], cues: &[Cue], total: u64, real: &[u32]) {
    for (ci, cue) in cues.iter().enumerate() {
        let end = if cue.frames > 0 {
            cue.start + cue.frames
        } else {
            total
        };
        if end <= cue.start || real.is_empty() {
            continue;
        }
        let first = real.partition_point(|&s| segments[s as usize].end <= cue.start);
        for &s in &real[first..] {
            let seg = &mut segments[s as usize];
            if seg.start >= end {
                break;
            }
            seg.cues.push(ci as u32);
        }
    }
}

/// 编译整份工程。诊断会被追加到传入的 Diagnostics。
pub fn compile(project: &Project, diag: &mut Diagnostics) -> Timeline {
    let fps = project.config.frame_rate.max(1);
    let plan = plan(project, diag);
    let total: u64 = plan.stmts.iter().map(|s| s.end).max().unwrap_or(0);
    let max_track = plan.max_track;

    let mut sw = Sweep {
        project,
        diag,
        plan,
        settings: settings_default(),
        moved: BTreeMap::new(),
        moved_curves: BTreeMap::new(),
        runtime_chars: project.characters.clone(),
        scene: Scene {
            style: project.meta.look.clone(),
            ..Default::default()
        },
        segments: vec![],
        cues: vec![],
        open: vec![],
        loops: vec![],
        assets: vec![],
        chapters: vec![],
        chapter: None,
        chapter_start: 0,
        chapter_line: 0,
        cursor: 0,
        active: vec![],
        last_started: None,
        ends: BinaryHeap::new(),
        owners: OneShots::default(),
        dice_stack: vec![],
        hp_stack: vec![],
        chat_histories: BTreeMap::new(),
        chat_store: vec![],
        suspended: vec![],
        last_dialogue: None,
        pending_trans: None,
        cur_trans: None,
        pending: None,
        interactive: crate::interactive::PortraitManager::default(),
    };

    // 按时间顺序执行；同一时刻按剧本顺序
    let mut order: Vec<usize> = (0..project.script.len()).collect();
    order.sort_by_key(|&i| (sw.plan.stmts[i].start, i));
    for &i in &order {
        sw.execute(i);
    }
    sw.drain_ends(u64::MAX);
    sw.cut(total);

    // 每条指令开始的那一刻落在第几段里（界面按行定位画面用）
    let real: Vec<u32> = sw
        .segments
        .iter()
        .enumerate()
        .filter(|(_, s)| s.frames > 0)
        .map(|(i, _)| i as u32)
        .collect();
    for st in &mut sw.plan.stmts {
        let k = real.partition_point(|&s| sw.segments[s as usize].start < st.start);
        st.slice = real
            .get(k)
            .or(real.last())
            .map(|&s| s as usize)
            .unwrap_or(0);
    }
    if let Some(prev) = sw.chapter.take() {
        sw.chapters.push(Chapter {
            title: prev,
            start: sw.chapter_start,
            end: total,
            line: sw.chapter_line,
        });
    }
    // 没被停掉的粒子 / 背景视频一直放到时间轴结束（frames = 0 即「不限」）
    let mut cues = std::mem::take(&mut sw.cues);
    cues.sort_by_key(|c| c.start);
    attach_cues(&mut sw.segments, &cues, total, &real);

    let dialogue_count = sw
        .segments
        .iter()
        .filter(|s| s.kind == "dialog" && s.frames > 0 && s.stmt_start == s.start)
        .count();
    let stats = Stats {
        lines: project.script.len(),
        segments: real.len(),
        dialogue_count,
        characters: project
            .characters
            .rows
            .iter()
            .map(|r| r.name.clone())
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        total_frames: total,
        seconds: total as f64 / fps as f64,
    };

    // 同一条提醒只留一次，避免几百行重复
    let mut seen = std::collections::BTreeSet::new();
    sw.diag
        .warnings
        .retain(|w| seen.insert(format!("{}|{}", w.code, w.message)));

    Timeline {
        width: project.config.width,
        height: project.config.height,
        fps,
        total_frames: total,
        segments: sw.segments,
        chapters: sw.chapters,
        assets: sw.assets,
        stats,
        cues,
        stmts: sw.plan.stmts,
        blocks: sw.plan.blocks,
        chat_windows: sw.chat_store,
        max_track,
        ..Default::default()
    }
}

pub fn validate(tl: &Timeline) -> Result<(), EfError> {
    if tl.segments.is_empty() {
        return Err(EfError::new(
            "E_TIMELINE_EMPTY",
            "时间轴为空，剧本里还没有可播放的语句",
        ));
    }
    let mut prev = 0u64;
    for s in &tl.segments {
        if s.start != prev {
            return Err(EfError::new(
                "E_TIMELINE_GAP",
                format!("第{}行起点不连续", s.line),
            ));
        }
        if s.end < s.start {
            return Err(EfError::new(
                "E_TIMELINE_RANGE",
                format!("第{}行区间非法", s.line),
            ));
        }
        prev = s.end;
    }
    Ok(())
}

/// 解析相对位置名字：$X右/right → (base, +dx, 0)，左/left → (base, -dx, 0)，
/// 上/up → (base, 0, -dy)，下/up → (base, 0, +dy)。无后缀则偏移为 0。
fn parse_relative_name(name: &str) -> (&str, f64, f64) {
    const STEP: f64 = 120.0; // 一个身位，回声工坊默认相对偏移
    let suffixes: [(&str, f64, f64); 8] = [
        ("右边", STEP, 0.0),
        ("左侧", -STEP, 0.0),
        ("左边", -STEP, 0.0),
        ("右侧", STEP, 0.0),
        ("上方", 0.0, -STEP),
        ("下方", 0.0, STEP),
        (".right", STEP, 0.0),
        (".left", -STEP, 0.0),
    ];
    for (suf, dx, dy) in suffixes {
        if let Some(base) = name.strip_suffix(suf) {
            if !base.is_empty() {
                return (base, dx, dy);
            }
        }
    }
    (name, 0.0, 0.0)
}

/// 把位置表达式求成绝对像素坐标（回声工坊语义：[x,y] 是绝对坐标，名字取其媒体定义的位置，
/// `Grid[r,c]` 解析 PosGrid 网格，Arithmetic 递归求值，优先采用 runtime `<move>` 后的坐标）。
fn resolve_pos_with_moved(
    project: &Project,
    e: &PosExpr,
    moved: &BTreeMap<String, (f64, f64)>,
) -> Option<(f64, f64)> {
    match e {
        PosExpr::Tuple(x, y) => Some((*x as f64, *y as f64)),
        PosExpr::Bracket(x, y) => Some((*x as f64, *y as f64)),
        PosExpr::Name(n) => {
            // 回声工坊的 $ 前缀表示"取该角色的当前位置"：先去掉 $ 再查媒体定义位置/runtime moved。
            let raw = n.trim_start_matches('$');
            let (base, dx, dy) = parse_relative_name(raw);
            moved
                .get(base)
                .copied()
                .or_else(|| {
                    project
                        .media
                        .iter()
                        .find(|m| m.name == base || m.name.trim_start_matches('$') == base)
                        .and_then(|m| motion::resolve_media_pos(project, m, Some(moved)))
                })
                .map(|(x, y)| (x + dx, y + dy))
        }
        PosExpr::Grid(name, r, c) => project
            .media
            .iter()
            .find(|m| m.name == *name && m.media_type == "PosGrid")
            .and_then(|g| motion::resolve_pos_grid(g, *r as i64, *c as i64)),
        PosExpr::Binary(a, op, b) => {
            let (ax, ay) = resolve_pos_with_moved(project, a, moved)?;
            let (bx, by) = resolve_pos_with_moved(project, b, moved)?;
            Some(match op {
                PosOp::Add => (ax + bx, ay + by),
                PosOp::Sub => (ax - bx, ay - by),
            })
        }
    }
}

#[allow(dead_code)]
fn resolve_pos(project: &Project, e: &PosExpr) -> Option<(f64, f64)> {
    resolve_pos_with_moved(project, e, &BTreeMap::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project_of(rgl: &str) -> Project {
        let mut p = Project {
            meta: ProjectMeta::default(),
            config: Config::default(),
            media: vec![],
            characters: CharacterTable::default(),
            script: crate::syntax::parse_rgl(rgl).unwrap(),
            source: ProjectSource::default(),
            overrides: Overrides::default(),
            portraits: BTreeMap::new(),
        };
        p.characters.rows.push(CharRow {
            name: "柳在宽".into(),
            subtype: "默认".into(),
            fields: [
                ("Animation".to_string(), "NA".to_string()),
                ("Bubble".to_string(), "NA".to_string()),
            ]
            .into_iter()
            .collect(),
        });
        p
    }

    fn build(rgl: &str) -> (Timeline, Vec<String>) {
        let p = project_of(rgl);
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        (tl, d.warnings.iter().map(|w| w.code.clone()).collect())
    }

    const CHAT_MEDIA: &str = "\
主文本 = Text(fontsize=30,line_limit=20)\n\
头文本 = Text(fontsize=20,line_limit=20)\n\
甲泡 = Bubble(filepath='a.png',Main_Text='$主文本',Header_Text='$头文本',pos=(0,0),mt_pos=(10,10),ht_pos=(10,10),ht_target='显示名')\n\
乙泡 = Bubble(filepath='b.png',Main_Text='$主文本',Header_Text='$头文本',pos=(0,0),mt_pos=(10,10),ht_pos=(10,10),ht_target='显示名')\n\
左窗 = ChatWindow(filepath='left.png',sub_key=['甲','乙'],sub_Bubble=['$甲泡','$乙泡'],sub_Anime=[None,None],sub_align=['left','right'],pos=(80,40),sub_pos=(20,80),sub_end=(420,520),am_left=0,am_right=420,sub_distance=12)\n\
右窗 = ChatWindow(filepath='right.png',sub_key=['甲'],sub_Bubble=['$甲泡'],sub_Anime=[None],sub_align=['left'],pos=(1020,40),sub_pos=(20,80),sub_end=(400,520),am_left=0,am_right=400,sub_distance=12)\n";

    fn chat_project(rgl: &str) -> Project {
        let mut p = project_of(rgl);
        p.media = crate::media::parse_media_def(CHAT_MEDIA).unwrap();
        p
    }

    fn chat_at(tl: &Timeline, line: usize) -> (&BubbleState, &ChatWindowState) {
        let seg = tl
            .segments
            .iter()
            .find(|s| s.line == line && s.scene.bubbles.iter().any(|b| b.chat_history.is_some()))
            .unwrap_or_else(|| panic!("第 {line} 行没有聊天窗"));
        let bubble = seg
            .scene
            .bubbles
            .iter()
            .find(|b| b.chat_history.is_some())
            .unwrap();
        let history = &tl.chat_windows[bubble.chat_history.unwrap()];
        (bubble, history)
    }

    fn chat_window_at<'a>(
        tl: &'a Timeline,
        line: usize,
        window: &str,
    ) -> (&'a BubbleState, &'a ChatWindowState) {
        let seg = tl
            .segments
            .iter()
            .find(|s| {
                s.line == line
                    && s.scene.bubbles.iter().any(|b| {
                        (b.media == window || b.media.starts_with(&format!("{window}:")))
                            && b.chat_history.is_some()
                    })
            })
            .unwrap_or_else(|| panic!("第 {line} 行没有聊天窗「{window}」"));
        let bubble = seg
            .scene
            .bubbles
            .iter()
            .find(|b| {
                (b.media == window || b.media.starts_with(&format!("{window}:")))
                    && b.chat_history.is_some()
            })
            .unwrap();
        let history = &tl.chat_windows[bubble.chat_history.unwrap()];
        (bubble, history)
    }

    #[test]
    fn chat_windows_replay_append_and_clear_independently() {
        let p = chat_project(
            "\
<bubble>:左窗(\"甲#主持\",\"第一句\")\n\
<bubble>:左窗(\"乙#乙角色\",\"第二句\")\n\
<bubble>:右窗(\"甲#主持\",\"右窗一句\")\n\
<clear>:左窗\n\
<bubble>:左窗\n\
<bubble>:右窗",
        );
        let tl = compile(&p, &mut Diagnostics::default());

        let (_, first) = chat_at(&tl, 1);
        assert_eq!(first.messages.len(), 1);
        assert_eq!(first.messages[0].bubble.text, "第一句");
        assert_eq!(first.messages[0].align, "left");

        let (_, second) = chat_at(&tl, 2);
        assert_eq!(
            second
                .messages
                .iter()
                .map(|m| m.bubble.text.as_str())
                .collect::<Vec<_>>(),
            ["第一句", "第二句"]
        );
        assert_eq!(second.messages[1].align, "right");

        let seg = tl.segments.iter().find(|s| s.line == 4).unwrap();
        let left = seg
            .scene
            .bubbles
            .iter()
            .find(|b| b.media == "左窗" || b.media.starts_with("左窗:"))
            .unwrap();
        assert_eq!(
            tl.chat_windows[left.chat_history.unwrap()].messages.len(),
            2,
            "clear 修改对象历史，但当前已放上的画面不立即消失"
        );

        let (_, cleared) = chat_window_at(&tl, 5, "左窗");
        assert!(cleared.messages.is_empty());
        let (_, right) = chat_window_at(&tl, 5, "右窗");
        assert_eq!(right.messages[0].bubble.text, "右窗一句");
    }

    #[test]
    fn dialog_appends_to_chat_window_with_header_target() {
        let mut p = chat_project("[柳在宽]:对白进入聊天窗");
        let row = &mut p.characters.rows[0];
        row.fields.insert("Bubble".into(), "左窗:乙".into());
        row.fields.insert("显示名".into(), "柳老板".into());
        let mut diag = Diagnostics::default();
        let tl = compile(&p, &mut diag);
        let (_, history) = chat_at(&tl, 1);
        assert_eq!(history.messages.len(), 1);
        assert_eq!(history.messages[0].key, "乙");
        assert_eq!(history.messages[0].bubble.header, "柳老板");
        assert_eq!(history.messages[0].bubble.text, "对白进入聊天窗");
        assert!(diag.errors.is_empty());
    }

    #[test]
    fn invalid_chat_subkey_is_reported_without_creating_a_window() {
        let mut p = chat_project("[柳在宽]:不应误加");
        p.characters.rows[0]
            .fields
            .insert("Bubble".into(), "左窗:不存在".into());
        let mut diag = Diagnostics::default();
        let tl = compile(&p, &mut diag);
        assert!(diag.warnings.iter().any(|w| w.code == "W_CHAT_KEY"));
        assert!(tl.segments.iter().all(|s| s
            .scene
            .bubbles
            .iter()
            .all(|b| b.chat_history.is_none())));
    }

    #[test]
    fn chat_history_keeps_only_records_that_fit_the_content_area() {
        let script = (1..=12)
            .map(|i| format!("<bubble>:左窗(\"甲#主持\",\"消息{i}\")"))
            .collect::<Vec<_>>()
            .join("\n");
        let p = chat_project(&script);
        let tl = compile(&p, &mut Diagnostics::default());
        let last = tl.chat_windows.last().unwrap();
        assert!(last.messages.len() < 12, "窗口应丢掉放不下的旧记录");
        assert!(!last.messages.is_empty());
        assert_eq!(last.messages.last().unwrap().bubble.text, "消息12");
        assert_ne!(last.messages.first().unwrap().bubble.text, "消息1");
        assert_eq!(
            tl.chat_windows[0].messages.len(),
            1,
            "早期快照仍是可独立跳帧的不可变历史"
        );
    }

    #[test]
    fn transparent_echo_bubble_chat_history_not_limited_by_stage_size() {
        // 回声透明底 DynamicBubble（filepath 缺省）的 w/h 是整屏 1920×1080，不能因此把聊天历史压成 1 条。
        let script = "<bubble>:窗(\"白#主持\",\"第一句\")\n<bubble>:窗(\"白#主持\",\"第二句\")";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "窗 = ChatWindow(sub_key=['白'],sub_Bubble=[$泡],pos=(0,0),sub_pos=(10,20),sub_end=(210,820))\n\
             泡 = DynamicBubble(pos=(0,0),mt_pos=(10,10),ht_pos=(10,10))",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert_eq!(tl.chat_windows.len(), 2);
        assert_eq!(tl.chat_windows[0].messages.len(), 1);
        assert_eq!(tl.chat_windows[1].messages.len(), 2);
        assert_eq!(tl.chat_windows[1].messages[1].bubble.shape, "none");
    }

    #[test]
    fn chapter_points_to_opening_mark_even_with_duplicate_titles() {
        let (tl, _) =
            build("#s 门口\n<wait>:10\n#s 门口\n<wait>:12\n#e\n<wait>:3\n#s 终章\n<wait>:8");
        let positions: Vec<_> = tl
            .chapters
            .iter()
            .map(|c| (c.line, c.start, c.end))
            .collect();
        assert_eq!(positions, [(1, 0, 10), (3, 10, 22), (7, 25, 33)]);
    }

    /// 某一行（1 起）的指令时间
    fn stmt(tl: &Timeline, line: usize) -> &StmtTime {
        &tl.stmts[line - 1]
    }

    #[test]
    fn echo_rate_is_not_characters_per_minute() {
        let mut p = project_of("[柳在宽]:还有几分钟？\n[柳在宽]:快。{NA;*3}");
        p.characters.rows[0].subtype = "default".into();
        p.characters.rows[0]
            .fields
            .insert("SpeechRate".into(), "25".into());
        let native = compile(&p, &mut Diagnostics::default());
        p.meta.author = "回声工坊工程".into();
        let echo = compile(&p, &mut Diagnostics::default());
        assert!(stmt(&native, 1).frames > stmt(&echo, 1).frames);
        assert_eq!(stmt(&native, 2).frames, stmt(&echo, 2).frames);
        assert_eq!(echo.segments[0].dialogue.as_ref().unwrap().speed, 220.0);
        assert_eq!(p.characters.rows[0].get("SpeechRate").unwrap(), "25");
        p.overrides.lines.entry("1".into()).or_default().text_speed = Some(180.0);
        let manual = compile(&p, &mut Diagnostics::default());
        assert_eq!(manual.segments[0].dialogue.as_ref().unwrap().speed, 180.0);
    }

    #[test]
    fn short_replay_overlay_restores_its_predecessor() {
        for (long, short) in [
            (
                "<dice>:(侦查(夜),100,45,17),(O'Neil,20,NA,1)",
                "<dice>:(插播,6,3,4)",
            ),
            ("<hitpoint>:(甲,12,11,7)", "<hitpoint>:(甲,12,7,10)"),
        ] {
            let mut p = project_of(&format!("{long}\n<at>:5\n{short}\n<wait>:2"));
            p.overrides.lines.entry("3".into()).or_default().duration = Some(12);
            let tl = compile(&p, &mut Diagnostics::default());
            let at = |t| &tl.segment_at(t).unwrap().scene;
            if long.starts_with("<dice>") {
                let dice = |t| at(t).dice.as_ref().unwrap();
                assert_eq!(dice(0).items.len(), 2);
                assert_eq!(
                    (
                        dice(4).items[0].roll,
                        dice(5).items[0].roll,
                        dice(17).start,
                        dice(17).end
                    ),
                    (17, 4, 0, 150)
                );
                assert!(at(150).dice.is_none());
            } else {
                assert_eq!(
                    (
                        at(4).hp["甲"].finish,
                        at(5).hp["甲"].finish,
                        at(17).hp["甲"].start
                    ),
                    (7, 10, 0)
                );
                assert!(at(120).hp.is_empty());
            }
        }
    }

    #[test]
    fn offscreen_role_is_not_a_missing_binding() {
        let mut p = project_of("[柳在宽]:门外有人。");
        for missing in [false, true] {
            if missing {
                p.characters.rows[0].fields.remove("Animation");
            }
            let mut d = Diagnostics::default();
            let tl = compile(&p, &mut d);
            assert!(tl.segments[0].scene.sprites.is_empty());
            assert_eq!(
                d.warnings.iter().any(|e| e.code == "W_PORTRAIT_404"),
                missing
            );
        }
    }

    #[test]
    fn replay_duration_and_scripted_rolls() {
        for fps in [24, 30, 60] {
            let mut p = project_of("<dice>:(侦查,100,45,17),(灵感,100,60,52),(空,6,NA,0)\n<hitpoint>:(甲,12,7,11)\n<wait>:2");
            p.config.frame_rate = fps;
            let mut d = Diagnostics::default();
            let tl = compile(&p, &mut d);
            assert!(d.errors.is_empty());
            let dice = tl.segments[0].scene.dice.as_ref().unwrap();
            assert_eq!(dice.end, 5 * fps as u64);
            assert_eq!(
                dice.items.iter().map(|r| r.roll).collect::<Vec<_>>(),
                [17, 52, 0]
            );
            assert_eq!(dice.items[2].level, "无检定");
            assert!(tl.segments[1].scene.dice.is_none());
            let hp = &tl.segments[1].scene.hp["甲"];
            assert_eq!(
                (hp.start, hp.end, hp.delta),
                (5 * fps as u64, 9 * fps as u64, 4)
            );
            assert!(tl.segments[2].scene.hp.is_empty());
        }
    }

    #[test]
    fn composed_scene_is_timed_and_self_contained() {
        let raw = r#"<compose>:战斗模板：对碰|150|{"版本":1,"帧率":30,"图层":[{"素材":"a|b,track=4","关键帧":[[0,900,540]]}]}"#;
        let (tl, warnings) = build(&format!("{}\n<wait>:20", raw));
        assert!(!warnings.iter().any(|s| s == "W_COMPOSE"));
        assert_eq!(stmt(&tl, 2).start, 150);
        assert_eq!(tl.cues[0].kind, "compose");
        assert_eq!(tl.cues[0].track, 0);
        assert_eq!(tl.cues[0].params["name"], "战斗模板：对碰");
        assert_eq!(tl.cues[0].frames, 150);
        let (bad, warnings) = build("<compose>:错|20|{}");
        assert!(bad.cues.is_empty() && warnings.iter().any(|s| s == "W_COMPOSE"));
    }

    #[test]
    fn muted_track_marks_cues_but_keeps_time() {
        // 第 2 行是并行演出（<particle> 自动上轨道 1）；把轨道 1 停用
        let rgl = "# mw-track:1 mute=1 lock=0\n[KP]:第一句\n<particle>:rain_m,dur=24\n[KP]:第二句";
        let (tl, _) = build(rgl);
        let pc: Vec<_> = tl.cues.iter().filter(|c| c.kind == "particle").collect();
        assert!(!pc.is_empty(), "粒子事件应该存在（时间照常占着）");
        assert!(
            pc.iter().all(|c| c.muted),
            "轨道1停用时，粒子事件应标记为 muted"
        );
        assert!(stmt(&tl, 3).frames > 0, "静音轨的指令仍要占时间");
        // 对照组：不停用时 muted=false
        let (tl2, _) = build("[KP]:第一句\n<particle>:rain_m,dur=24\n[KP]:第二句");
        assert!(tl2
            .cues
            .iter()
            .filter(|c| c.kind == "particle")
            .all(|c| !c.muted));
    }

    #[test]
    fn assigned_track_reserves_its_slot() {
        let (tl, _) = build(
            "<particle>:snow_m,dur=90,track=1\n<video>:insert,@video/test.mp4,dur=90\n[KP]:对白",
        );
        assert_eq!(tl.stmts[0].track, 1);
        assert_eq!(tl.stmts[1].track, 2);
    }

    #[test]
    fn pip_overlaps_dialogue_and_video_trim_reaches_cue() {
        let (tl, _) = build(
            "<at>:hold=21,track=3\n<video>:insert,@/demo.mp4,dur=120\n[KP]:同时播放\n<video>:stop",
        );
        assert_eq!(stmt(&tl, 3).start, 0);
        assert_eq!(stmt(&tl, 4).frames, 1);
        assert_eq!((tl.cues[0].frames, tl.cues[0].track), (21, 3));
    }

    #[test]
    fn short_interruption_returns_to_original_dialog() {
        let mut p = project_of("<bubble>:地点(\"\",\"夜\")\n[柳在宽]:长句\n<at>:5\n[柳在宽]:插话");
        p.characters.rows[0]
            .fields
            .insert("Bubble".into(), "对白".into());
        p.overrides.lines.entry("2".into()).or_default().duration = Some(90);
        p.overrides.lines.entry("4".into()).or_default().duration = Some(12);
        let tl = compile(&p, &mut Diagnostics::default());
        let lines: Vec<_> = tl
            .segments
            .iter()
            .filter_map(|s| s.dialogue.as_ref().map(|d| d.text.as_str()))
            .collect();
        assert_eq!(lines, ["长句", "插话", "长句"]);
        for seg in tl.segments.iter().filter(|s| s.dialogue.is_some()) {
            assert_eq!(seg.scene.bubbles[0].text, "夜");
            assert_eq!(
                seg.scene.bubbles[1].text,
                seg.dialogue.as_ref().unwrap().text
            );
        }
    }

    #[test]
    fn independent_place_slots_and_speaker_order() {
        let mut p = project_of(
            r#"<bubble>:地点气泡("","下午-后山")
<animation>:常驻
<background>:外景
[柳在宽,乙]:合影
[乙]:换人
<bubble>:牌("","夜")
<animation>:另一位
[柳在宽]:继续
<bubble>:NA
<animation>:NA
[乙]:收尾"#,
        );
        let mut second = p.characters.rows[0].clone();
        second.name = "乙".into();
        p.characters.rows.push(second);
        for row in &mut p.characters.rows {
            row.fields.insert("Animation".into(), row.name.clone());
            row.fields.insert("Bubble".into(), "对白".into());
        }
        let tl = compile(&p, &mut Diagnostics::default());
        let at = |n| &tl.segments.iter().find(|s| s.line == n).unwrap().scene;
        assert_eq!(at(4).sprites.len(), 3);
        assert_eq!(
            at(4).sprites.iter().find(|s| s.primary).unwrap().name,
            "柳在宽"
        );
        assert_eq!(at(4).bubbles.len(), 2);
        assert_eq!(at(4).bubbles[1].header, "柳在宽");
        assert_eq!(at(5).sprites.len(), 2);
        assert_eq!(at(5).sprites[0].alpha, 100.);
        assert_eq!(at(5).bubbles[0].text, "下午-后山");
        assert_eq!(at(8).bubbles.len(), 2);
        assert_eq!(at(8).bubbles[0].text, "夜");
        assert_eq!(at(8).sprites[0].name, "另一位");
        assert_eq!(at(11).bubbles.len(), 1);
        assert_eq!(at(11).sprites.len(), 1);
    }

    #[test]
    fn stage_position_moves_sprite() {
        let mut p = project_of("[柳在宽]:近·中右站这里\n# mw-pos:1 dist=near pos=cright");
        // 给角色绑定立绘媒体，站位改写才有对象
        p.characters.rows[0]
            .fields
            .insert("Animation".into(), "liu".into());
        p.media.push(crate::model::MediaObject {
            name: "liu".into(),
            media_type: "Animation".into(),
            args: [("filepath".to_string(), serde_json::json!("char:liu"))]
                .into_iter()
                .collect(),
        });
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg = tl.segments.iter().find(|s| s.line == 1).unwrap();
        let sp = seg
            .scene
            .sprites
            .iter()
            .find(|s| s.name == "柳在宽")
            .unwrap();
        assert!(
            (sp.x - 1240.0).abs() < 1.0,
            "中右应落在 x≈1240，实际 {}",
            sp.x
        );
        assert_eq!(sp.fit, "height");
        assert!(sp.y - sp.scale * 1000.0 >= 23.9, "放大的立绘不能裁掉脸");
        assert_eq!(sp.portrait, "liu");
        assert!(sp.scale > 1.0, "近景应放大立绘，实际 {}", sp.scale);
    }

    #[test]
    fn explicit_height_preserves_scale_and_headroom_only_at_marked_line() {
        let mut p = project_of("[柳在宽]:普通\n[柳在宽]:近景\n# mw-pos:2 dist=near pos=center");
        p.characters.rows[0]
            .fields
            .insert("Animation".into(), "liu".into());
        p.media.push(crate::model::MediaObject {
            name: "liu".into(),
            media_type: "Animation".into(),
            args: [
                ("filepath".to_string(), serde_json::json!("portrait.png")),
                ("height".to_string(), serde_json::json!(1010)),
            ]
            .into_iter()
            .collect(),
        });
        let tl = compile(&p, &mut Diagnostics::default());
        let actor = |line| {
            &tl.segments
                .iter()
                .find(|s| s.line == line)
                .unwrap()
                .scene
                .sprites[0]
        };
        assert_eq!(actor(1).y, 1080.0);
        assert_eq!(actor(1).portrait, "portrait.png");
        assert!((actor(2).scale - 1.01 * 1.38).abs() < 0.001);
        assert!((actor(2).y - 1000.0 * actor(2).scale - 24.0).abs() < 0.01);
    }

    #[test]
    fn compile_minimal() {
        let mut p = project_of("#s 第一幕\n[KP]:你好\n<wait>:10\n[柳在宽.默认]:再见");
        p.characters.rows.push(CharRow {
            name: "柳在宽".into(),
            subtype: "默认".into(),
            fields: [
                ("Animation".to_string(), "NA".to_string()),
                ("Bubble".to_string(), "NA".to_string()),
            ]
            .into_iter()
            .collect(),
        });
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        validate(&tl).unwrap();
        assert!(tl.total_frames > 0);
        assert_eq!(tl.chapters.len(), 1);
        assert_eq!(tl.chapters[0].title, "第一幕");
    }

    #[test]
    fn plain_script_plays_exactly_like_before() {
        // 一句接一句：段首尾相接，每段的主显示行就是剧本那一行
        let (tl, _) = build("[KP]:第一句\n<wait>:10\n[KP]:第二句");
        validate(&tl).unwrap();
        let real: Vec<&Segment> = tl.segments.iter().filter(|s| s.frames > 0).collect();
        assert_eq!(
            real.iter().map(|s| s.line).collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
        assert_eq!(real[1].frames, 10);
        assert_eq!(real[1].start, real[0].end);
        assert_eq!(real[2].start, real[1].end);
        assert_eq!(tl.total_frames, real[2].end);
        // 隔着一行注释，画面按时间二分仍能找对
        let (tl, _) = build("[KP]:第一句\n# 一条注释\n[KP]:第二句");
        let first_end = tl.segments[0].end;
        assert_eq!(tl.segment_at(0).unwrap().line, 1);
        assert_eq!(tl.segment_at(first_end).unwrap().line, 3);
        assert!(tl.segment_at(first_end - 1).unwrap().line == 1);
        // 再查一次走的是缓存，不重算
        assert_eq!(tl.segment_at(first_end + 1).unwrap().line, 3);
    }

    #[test]
    fn overlay_effects_do_not_delay_the_story() {
        // 粒子、立绘小动作叠在后面的台词上，不占时间
        let (tl, _) =
            build("[KP]:第一句\n<particle>:sakura\n<act>:jump,target=柳在宽\n[KP]:第二句");
        let a = stmt(&tl, 1).end;
        let b = stmt(&tl, 4);
        assert_eq!(b.start, a, "第二句应该紧跟着第一句");
        assert_eq!(stmt(&tl, 2).start, a);
        assert_eq!(stmt(&tl, 2).frames, 0, "没写时长的粒子不限时");
        assert_eq!(stmt(&tl, 3).frames, 24);
        assert_eq!(tl.cues.len(), 2);
        assert_eq!(tl.cues[0].kind, "particle");
        assert_eq!(tl.cues[0].id, "particle.sakura");
        assert_eq!(tl.cues[1].target, "柳在宽");
        // 粒子从写下它的那一刻开始：第一句还没有，第二句全程都有
        let real: Vec<&Segment> = tl.segments.iter().filter(|s| s.frames > 0).collect();
        assert!(!real[0].cues.contains(&0));
        assert!(
            real[1..].iter().all(|s| s.cues.contains(&0)),
            "每一段都列出了正在进行的演出事件"
        );
        assert!(stmt(&tl, 2).track >= 1, "叠加的指令不在主线上");
        assert_eq!(stmt(&tl, 4).track, 0);
        // <particle>:stop 把它截断
        let (tl, _) = build("<particle>:snow_m\n[KP]:第一句\n<particle>:stop\n[KP]:第二句");
        let stop_at = stmt(&tl, 3).start;
        assert_eq!(tl.cues[0].start, 0);
        assert_eq!(tl.cues[0].frames, stop_at);
    }

    #[test]
    fn legacy_weather_no_longer_pauses_the_timeline() {
        let (tl, _) = build("[KP]:第一句\n<fx>:rain\n<fx>:vignette=0.5\n[KP]:第二句");
        assert_eq!(stmt(&tl, 4).start, stmt(&tl, 1).end);
        let seg = tl.segment_at(stmt(&tl, 4).start).unwrap();
        assert!(seg.scene.weather.rain > 0.0);
        assert!((seg.scene.vignette - 0.5).abs() < 1e-9);
    }

    #[test]
    fn camera_tween_is_a_cue_and_the_rest_state_is_the_destination() {
        let (tl, _) = build("<camera>:push,amount=1.3,dur=20,ease=out\n[KP]:第一句");
        assert_eq!(stmt(&tl, 1).frames, 20);
        assert_eq!(tl.cues.len(), 1);
        let c = &tl.cues[0];
        assert_eq!(c.kind, "camera");
        assert_eq!(c.frames, 20);
        assert_eq!(c.ease, "out");
        assert!((c.from["push"].parse::<f64>().unwrap() - 1.0).abs() < 1e-9);
        assert!((c.to["push"].parse::<f64>().unwrap() - 1.3).abs() < 1e-9);
        // 补间过程中画面已经按「推到位」存着，过程由演出事件负责
        let seg = tl.segment_at(5).unwrap();
        assert!((seg.scene.camera.push - 1.3).abs() < 1e-9);
        assert!(seg.cues.contains(&0));
        // 旧写法立刻到位，不产生演出事件，时长不变
        let (tl, _) = build("<camera>:push=12\n[KP]:第一句");
        assert!(tl.cues.is_empty());
        assert_eq!(stmt(&tl, 1).frames, 45);
        assert!((tl.segment_at(0).unwrap().scene.camera.push - 1.12).abs() < 1e-9);
    }

    #[test]
    fn curtain_closes_and_opens() {
        let (tl, _) = build(
            "<curtain>:close,mode=bars,dur=10\n[KP]:第一句\n<curtain>:open,dur=8\n[KP]:第二句",
        );
        assert_eq!(stmt(&tl, 1).frames, 10);
        let closed = tl.segment_at(stmt(&tl, 2).start).unwrap();
        assert!(closed.scene.curtain.closed);
        assert_eq!(closed.scene.curtain.mode, "bars");
        let open = tl.segment_at(stmt(&tl, 4).start).unwrap();
        assert!(!open.scene.curtain.closed);
        // 合上、停留、打开各是一条演出事件
        let (tl, _) = build("<curtain>:closeopen,dur=10,hold=6");
        let kinds: Vec<&str> = tl
            .cues
            .iter()
            .map(|c| c.params["action"].as_str())
            .collect();
        assert_eq!(kinds, vec!["close", "hold", "open"]);
        assert_eq!(tl.cues[1].start, 10);
        assert_eq!(tl.cues[2].start, 16);
        assert_eq!(tl.total_frames, 26);
    }

    #[test]
    fn transition_applies_to_the_next_background() {
        let (tl, _) = build("<transition>:iris,frames=30\n<background>:教室\n[KP]:第一句");
        let seg = tl.segment_at(0).unwrap();
        assert_eq!(seg.line, 2, "转场指令自己不占时间，第一段就是换背景");
        assert_eq!(seg.transition.effect, "iris");
        assert_eq!(seg.transition.frames, 30);
        assert_eq!(seg.frames, 30);
        assert_eq!(stmt(&tl, 1).frames, 0);
    }

    #[test]
    fn at_overlay_runs_during_the_previous_line() {
        let (tl, _) = build("[KP]:第一句\n<at>:5\n<fx>:shockwave,dur=10\n[KP]:第二句");
        assert_eq!(stmt(&tl, 3).start, 5);
        assert_eq!(stmt(&tl, 4).start, stmt(&tl, 1).end, "第二句不被冲击波拖慢");
        assert_eq!(tl.cues[0].start, 5);
        assert_eq!(tl.cues[0].frames, 10);
        // 冲击波进行到一半时画面被切开，但主显示行仍是第一句，文字进度按第一句的起点算
        let mid = tl.segment_at(8).unwrap();
        assert_eq!(mid.line, 1);
        assert_eq!(mid.stmt_start, 0);
        assert_eq!(mid.start, 5);
    }

    #[test]
    fn performance_block_plays_in_parallel() {
        let rgl = "<perf>:start,name=测试\n[KP]:第一句\n<at>:10\n<camera>:push,amount=1.2,dur=20\n[KP]:第二句\n<perf>:end\n[KP]:之后";
        let (tl, warns) = build(rgl);
        assert!(
            !warns.iter().any(|w| w.starts_with("W_PERF")),
            "{:?}",
            warns
        );
        let d1 = stmt(&tl, 2);
        let cam = stmt(&tl, 4);
        let d2 = stmt(&tl, 5);
        let after = stmt(&tl, 7);
        assert_eq!(cam.start, 10);
        assert!(cam.fixed);
        assert_eq!(cam.frames, 20);
        // 第二句是「自动」：接在第一句后面，而不是接在镜头后面
        assert_eq!(d2.start, d1.end);
        assert!(!d2.fixed);
        // 段长 = 最晚结束的那条；主线从段尾继续
        let block = &tl.blocks[0];
        assert_eq!(block.name, "测试");
        assert_eq!(block.end, d1.end.max(d2.end).max(cam.start + cam.frames));
        assert_eq!(after.start, block.end);
        assert_eq!(after.track, 0);
        // 并行的镜头被分到另一条轨道
        assert!(cam.track != d2.track);
        assert!(tl.max_track >= 2);
        // 镜头补间的那一半画面仍是台词
        let mid = tl.segment_at(20).unwrap();
        assert_eq!(mid.line, 2);
        assert_eq!(mid.stmt_start, 0);
    }

    #[test]
    fn unclosed_and_stray_markers_are_reported() {
        let (_, warns) = build("<perf>:start,name=没结尾\n[KP]:第一句");
        assert!(warns.contains(&"W_PERF_OPEN".to_string()));
        let (_, warns) = build("<perf>:end");
        assert!(warns.contains(&"W_PERF_END".to_string()));
        let p = project_of("<perf>:start\n<perf>:start\n[KP]:一\n<perf>:end\n<perf>:end");
        let mut d = Diagnostics::default();
        let _ = compile(&p, &mut d);
        assert!(d.errors.iter().any(|e| e.code == "E_PERF_NESTED"));
    }

    #[test]
    fn background_loop_does_not_hold_the_story_and_stops_on_command() {
        let rgl = "<perf>:start,name=雪,loop=1\n<particle>:snow_m\n<perf>:end\n[KP]:第一句\n<perf>:stop,name=雪\n[KP]:第二句";
        let (tl, _) = build(rgl);
        assert_eq!(stmt(&tl, 4).start, 0, "后台循环不占主线时间");
        assert!(tl.blocks[0].background);
        assert!(tl.cues[0].loop_frames > 0, "后台循环的演出事件带重播周期");
        let stop_at = stmt(&tl, 5).start;
        assert_eq!(tl.cues[0].end, stop_at, "停止后台演出后不再循环");
        // 换章也会停
        let (tl, _) = build("<perf>:start,name=雪,loop=1\n<particle>:snow_m\n<perf>:end\n[KP]:第一句\n#s 第二章\n[KP]:第二句");
        let chapter_at = stmt(&tl, 5).start;
        assert_eq!(tl.cues[0].end, chapter_at);
    }

    #[test]
    fn video_as_background_keeps_the_story_going() {
        let (tl, _) = build("<video>:bg,@/video/op.mp4\n[KP]:第一句\n<video>:stop");
        assert_eq!(tl.cues[0].kind, "video");
        assert_eq!(tl.cues[0].params["mode"], "bg");
        assert_eq!(tl.cues[0].params["src"], "@/video/op.mp4");
        assert_eq!(stmt(&tl, 2).start, 0);
        let (tl, _) = build("<video>:op.mp4,dur=120\n[KP]:第一句");
        assert_eq!(stmt(&tl, 1).frames, 120);
        assert_eq!(stmt(&tl, 2).start, 120, "整屏播放时剧情等它播完");
        assert_eq!(tl.cues[0].params["src"], "@/op.mp4");
    }

    #[test]
    fn one_shot_effects_end_with_their_own_line() {
        // 标题显示 30 帧；后面 10 帧处开始的冲击波不会把标题提前清掉
        let (tl, _) = build("<title>:标题|30\n<at>:10\n<fx>:shockwave,dur=10\n[KP]:第一句");
        let at_5 = tl.segment_at(5).unwrap();
        assert_eq!(at_5.scene.title.as_deref(), Some("标题"));
        let at_15 = tl.segment_at(15).unwrap();
        assert_eq!(
            at_15.scene.title.as_deref(),
            Some("标题"),
            "冲击波开始时标题还在"
        );
        let at_31 = tl.segment_at(31).unwrap();
        assert_eq!(at_31.scene.title, None, "标题自己的 30 帧走完才消失");
    }

    #[test]
    fn interactive_turn_host_mirror_and_mid_switch() {
        let mut p = project_of(
            "<interactive>:mode=turn,weaken=dim,back=40,down=25,in_dur=12,out_dur=12,dist=50\n\
             <interactive>:mirror,side=left,flip=1\n\
             [甲.正常]:你好\\S[开心]\\D[1,4,2,10]世界！\n\
             [乙.正常]:我来接话。\n\
             [甲.正常]:我又回来说话了。\n\
             <interactive>:mode=host,host=甲,major=right,weaken=blur\n\
             [乙.正常]:客席发言。\n\
             <interactive>:clear",
        );
        // 用字符表造两个带立绘的角色甲、乙（含甲.开心）
        let chars_tsv = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
                         甲\tdefault\tAnimA\tNA\tNA\t0\t0\n\
                         甲\t正常\tAnimA\tNA\tNA\t0\t0\n\
                         甲\t开心\tAnimAHappy\tNA\tNA\t0\t0\n\
                         乙\tdefault\tAnimB\tNA\tNA\t0\t0\n\
                         乙\t正常\tAnimB\tNA\tNA\t0\t0";
        p.characters = crate::media::parse_char_table_tsv(chars_tsv).unwrap();
        p.media = crate::media::parse_media_def(
            "AnimA = Animation(filepath='@/a.png',pos=(0,0))\n\
             AnimAHappy = Animation(filepath='@/a_happy.png',pos=(0,0))\n\
             AnimB = Animation(filepath='@/b.png',pos=(0,0))",
        )
        .unwrap();

        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert!(d.errors.is_empty(), "errors={:?}", d.errors);

        // 第 3 行：甲在左侧，开启镜像，含中途切立绘（AnimAHappy）与抖动 cue，文本干净无控制码
        let st3 = stmt(&tl, 3);
        let seg3 = tl.segment_at(st3.start).unwrap();
        assert_eq!(
            seg3.dialogue.as_ref().unwrap().text,
            "你好世界！"
        );
        let sp_a = seg3.scene.sprites.iter().find(|s| s.name == "甲").unwrap();
        assert!(sp_a.mirror, "左侧应镜像翻转");
        let meta_a = sp_a.interactive.as_ref().unwrap();
        assert_eq!(meta_a.side, "left");
        assert_eq!(meta_a.role, "active");
        assert_eq!(meta_a.switches.len(), 1);
        assert_eq!(meta_a.switches[0].subtype, "开心");
        assert_eq!(meta_a.switches[0].portrait, "@/a_happy.png");
        assert!(meta_a.switches[0].frame > st3.start && meta_a.switches[0].frame < st3.end);
        assert!(tl.assets.contains(&"@/a_happy.png".to_string()));
        assert!(tl.cues.iter().any(|c| c.id == "act.shake" && c.target == "甲"));

        // 第 4 行：乙在右侧激活，甲弱化为 inactive
        let st4 = stmt(&tl, 4);
        let seg4 = tl.segment_at(st4.start).unwrap();
        let a4 = seg4.scene.sprites.iter().find(|s| s.name == "甲").unwrap();
        let b4 = seg4.scene.sprites.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(a4.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(a4.interactive.as_ref().unwrap().weaken, "dim");
        assert_eq!(b4.interactive.as_ref().unwrap().side, "right");
        assert_eq!(b4.interactive.as_ref().unwrap().role, "active");
        assert!(!b4.mirror);

        // 第 5 行：甲留在左侧重新激活
        let st5 = stmt(&tl, 5);
        let seg5 = tl.segment_at(st5.start).unwrap();
        let a5 = seg5.scene.sprites.iter().find(|s| s.name == "甲").unwrap();
        assert_eq!(a5.interactive.as_ref().unwrap().side, "left");
        assert_eq!(a5.interactive.as_ref().unwrap().role, "active");
        assert!(!a5.interactive.as_ref().unwrap().was_active);

        // 第 7 行：主机模式（甲在 major=right，乙在 opposite=left）
        let st7 = stmt(&tl, 7);
        let seg7 = tl.segment_at(st7.start).unwrap();
        let a7 = seg7.scene.sprites.iter().find(|s| s.name == "甲").unwrap();
        let b7 = seg7.scene.sprites.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(a7.interactive.as_ref().unwrap().side, "right");
        assert_eq!(a7.interactive.as_ref().unwrap().weaken, "blur");
        assert_eq!(b7.interactive.as_ref().unwrap().side, "left");

        // 回声兼容导出/导入无损还原
        let echo_rgl = crate::export::export_echo_safe_rgl(&p);
        assert!(echo_rgl.contains("# [摸工坊扩展] <interactive>:mode=turn"));
        let (restored, n) = crate::export::restore_rgl(&echo_rgl);
        assert!(n >= 4);
        assert!(restored.contains("<interactive>:mode=turn"));
    }

    #[test]
    fn echo_media_and_runtime_directives_work_together() {
        let script = "<set:secondary_brightness>:65\n\
<set:inline_method_apply>:'bubble'\n\
<set:am_dur_default>:24\n\
<set:bb_dur_default>:12\n\
<move:FreeAnchor>:Grid[1,1]\n\
[KP,Side]<black=18>:测试[dice]和HP{'@/voice/kp.wav';*20}\n\
<table:Side.Animation>:'SideAlt'\n\
<move:SideAlt>:Curve1\n\
[Side]:换装并沿曲线移动\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "Grid = PosGrid(pos=(100,100),end=(500,500),x_step=2,y_step=2)\n\
             FreeAnchor = FreePos(pos=Grid[0,0])\n\
             Curve1 = BezierCurve(pos=FreeAnchor,anchor=[(900,300)],control_left=[(100,0)],control_right=[(-100,0)],frame_point=[8],speed_formula='linear')\n\
             KPSpr = Sprite(filepath='@/sp/kp.png',eyepath='@/sp/eye.png',mouthpath='@/sp/mouth.png',pos=(120,40),blink_mean=3.5,blink_std=1.2,tick=2)\n\
             SubLayer = Animation(filepath='@/sp/sub.png',pos=(30,10))\n\
             KPGrp = GroupedAnimation(subanimation_list=[KPSpr,SubLayer],subanimation_current_pos=[(0,0),(20,30)])\n\
             SideSpr = Animation(filepath='@/sp/side.png',pos=(1100,80))\n\
             SideAlt = Animation(filepath='@/sp/side_alt.png',pos=Curve1)\n\
             Rt = RichText(fontsize=36,color=(255,255,255,255),sub_key=['dice'],sub_icon=['@/icons/dice.png'],scale=1.25)\n\
             HpHead = HPLabel(fg_path='@/hp/fg.png',bg_path='@/hp/bg.png',marker='H',align='center',width=160,repeat=5,fontsize=24)\n\
             DynBb = DynamicBubble(filepath='@/bb/9.png',Main_Text=Rt,Header_Text=HpHead,pos=(80,700),mt_pos=(40,40),mt_end=(320,160),ht_pos=(20,10),fill_mode='collage',fit_axis='vertical')\n\
             BalloonBb = Balloon(filepath='@/bb/bal.png',Main_Text=Rt,Header_Text=[HpHead,None],ht_pos=[(15,8),(0,0)],ht_target=['HitPoint','Name'],head_align=['right','left'],pos=(80,700),mt_pos=(40,120))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHitPoint\n\
             KP\tdefault\tKPGrp\tDynBb\t\t0\t0\t8/10\n\
             Side\tdefault\tSideSpr\tBalloonBb\t\t0\t0\t5/10",
        )
        .unwrap();

        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg_first = tl.segments.iter().find(|s| s.line == 6).unwrap();
        let kp_sp = seg_first.scene.sprites.iter().find(|s| s.name == "KP").unwrap();
        let side_sp = seg_first.scene.sprites.iter().find(|s| s.name == "Side").unwrap();
        assert_eq!(kp_sp.layers.len(), 2, "GroupedAnimation 应展开 2 个子图层");
        assert!(kp_sp.sprite_meta.as_ref().is_none(), "GroupedAnimation 外层非 Sprite");
        assert!((side_sp.brightness - 65.0).abs() < 1e-6, "次要立绘应应用 secondary_brightness");
        assert_eq!(seg_first.transition.method, "black");
        assert_eq!(seg_first.transition.frames, 18);

        let bb = &seg_first.scene.bubbles[0];
        assert!(bb.is_dynamic);
        assert_eq!(bb.fill_mode, "collage");
        assert_eq!(bb.fit_axis, "vertical");
        assert!(bb.spans.iter().any(|s| s.icon.as_deref() == Some("@/icons/dice.png")));
        assert_eq!(bb.headers.len(), 1);
        assert_eq!(bb.headers[0].text, "KP");

        let seg_second = tl.segments.iter().find(|s| s.line == 9).unwrap();
        let alt_sp = seg_second.scene.sprites.iter().find(|s| s.name == "Side").unwrap();
        assert_eq!(alt_sp.portrait, "@/sp/side_alt.png", "<table:> 应在运行期改写 Animation");
        assert!((alt_sp.x - 300.0).abs() < 1e-6, "FreeAnchor 被 <move> 到 Grid[1,1]=(300,300)");
        assert!(alt_sp.curve_path.as_ref().is_some_and(|c| c.points.len() == 9));
        let bal = &seg_second.scene.bubbles[0];
        assert_eq!(bal.headers.len(), 1);
        assert_eq!(bal.headers[0].text, "5/10");
        assert!(bal.headers[0].hp_style.is_some());
    }

    #[test]
    fn sprite_meta_and_method_protocol_work() {
        let script = "<set:method_protocol>:'identical'\n\
<set:am_method_default>:<black=14>\n\
[KP]:第一句{'@/voice/a.wav';*20}\n\
[KP]:第二句\n\
[KP]:第三句\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "KPSpr = Sprite(filepath='@/sp/kp.png',eyepath='@/sp/eye.png',mouthpath='@/sp/mouth.png',pos=(100,40),blink_mean=3.5,blink_std=1.2,tick=2)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tKPSpr\tNA\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg1 = tl.segments.iter().find(|s| s.line == 3).unwrap();
        let sp1 = seg1.scene.sprites.iter().find(|s| s.name == "KP").unwrap();
        let sm = sp1.sprite_meta.as_ref().unwrap();
        assert_eq!(sm.eye, "@/sp/eye.png");
        assert_eq!(sm.mouth, "@/sp/mouth.png");
        assert_eq!(sm.voice_asset, "@/voice/a.wav");
        assert_eq!(seg1.transition.method, "black_in");
        assert_eq!(seg1.transition.frames, 14);

        let seg2 = tl.segments.iter().find(|s| s.line == 4).unwrap();
        assert_eq!(seg2.transition.frames, 0, "前后同一角色应切换为 replace=0");

        let seg3 = tl.segments.iter().find(|s| s.line == 5).unwrap();
        assert_eq!(seg3.transition.method, "black_out");
        assert_eq!(seg3.transition.frames, 14);
    }

    #[test]
    fn single_paren_animation_and_empty_bubble_work() {
        let script = "<animation>:(背景框2)\n[莫卡]:测试台词\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "背景框2 = Animation(filepath='@/背景框2.png',pos=(0,0),scale=1.0)\n\
             无框字幕 = Bubble(filepath='empty',pos=(0,0),mt_pos=(363,968),align='center')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             莫卡\tdefault\tNA\t无框字幕\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert!(d.warnings.is_empty(), "意外告警：{:?}", d.warnings);
        let seg = tl.segments.iter().find(|s| s.line == 2).unwrap();
        let bg_sp = seg.scene.sprites.iter().find(|s| s.name == "背景框2").unwrap();
        assert_eq!(bg_sp.portrait, "@/背景框2.png");
        let bub = &seg.scene.bubbles[0];
        assert!(bub.image.is_empty());
        assert_eq!(bub.shape, "none");
        assert!(bub.w > 1000.0 && bub.h > 100.0);
    }

    #[test]
    fn bubble_header_line_limit_and_vertical_align_preserved() {
        let script = "<bubble>:主界面(\"\", \"地点 · 休息室\")\n[冬海]:你好世界\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "地点文本 = Text(fontfile='@/f.ttf',fontsize=30,color=(236,193,146,255),line_limit=25)\n\
             头文本 = Text(fontfile='@/f.ttf',fontsize=45,color=(255,255,255,255),line_limit=5)\n\
             主富文本 = RichText(fontfile='@/f.ttf',fontsize=30,color=(255,255,255,255),line_limit=45)\n\
             主界面 = Bubble(filepath='@/ui.png',Main_Text=地点文本,Header_Text=None,pos=(0,0),mt_pos=(582,16),align='center',vertical_align='top',line_num_est=1,line_distance=1.4)\n\
             气泡 = Bubble(filepath='@/bb.png',Main_Text=主富文本,Header_Text=头文本,pos=(16,789),mt_pos=(293,107),ht_pos=(855,21),align='left',head_align='center',vertical_align='top',line_num_est=3)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             冬海\tdefault\tNA\t气泡\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg = tl.segments.iter().find(|s| s.line == 2).unwrap();
        let hud = seg.scene.bubbles.iter().find(|b| b.media == "主界面").unwrap();
        assert_eq!(hud.vertical_align, "top");
        assert!((hud.line_num_est - 1.0).abs() < 1e-6);
        assert_eq!(hud.line_limit, 25);
        let dlg = seg.scene.bubbles.iter().find(|b| b.media == "气泡").unwrap();
        assert_eq!(dlg.headers.len(), 1);
        assert_eq!(dlg.headers[0].line_limit, 5);
        assert_eq!(dlg.headers[0].align, "center");
        assert!((dlg.line_num_est - 3.0).abs() < 1e-6);
    }

    #[test]
    fn echo_media_semantics_snapshot_matches_echo_instance_rules() {
        // 与 tools/parity/echo_oracle.py 的 media 字段同构：Echo 自身实例化后的真实语义。
        let mut p = project_of("[旁白]:测试\n");
        p.media = crate::media::parse_media_def(
            "空泡 = Bubble(filepath='empty',scale=2,pos=(100,200),mt_pos=(10,20))\n\
             空背景 = Background(filepath='black')\n\
             空立绘 = Animation(filepath='empty',pos=(5,6))\n",
        )
        .unwrap();
        let mut sizes = BTreeMap::new();
        sizes.insert("真实立绘".to_string(), (456.0, 456.0));
        p.media.push(crate::model::MediaObject {
            name: "真实立绘".into(),
            media_type: "Animation".into(),
            args: serde_json::json!({"filepath": "@/a.png", "scale": 0.5, "pos": [10, 20]})
                .as_object()
                .unwrap()
                .clone(),
        });
        let snap = crate::layout::media_semantics_snapshot_with_sizes(&p, &sizes);

        let bubble = &snap["空泡"];
        assert_eq!(bubble["class"], "Bubble");
        assert_eq!(bubble["scale"], 1.0, "empty 气泡强制 scale=1.0");
        assert_eq!(bubble["size"], serde_json::json!([1920.0, 1080.0]));
        assert_eq!(bubble["get_pos"]["green"]["g0"]["scale"], serde_json::json!([2020.0, 1280.0]));
        assert_eq!(bubble["mt_pos"], serde_json::json!([10.0, 20.0]));

        let bg = &snap["空背景"];
        assert_eq!(bg["scale"], 1.0);
        assert_eq!(bg["get_pos"]["green"]["g0"]["pos"], serde_json::json!([0.0, 0.0]));

        // Animation(filepath='empty') 走 load_emtpy()，造 0×0 空图（不是舞台尺寸）。
        let anim_empty = &snap["空立绘"];
        assert_eq!(anim_empty["size"], serde_json::json!([0.0, 0.0]));

        // 真实图片：size = 原图 × scale（Echo MediaObj.zoom），g0 = pos + size。
        let anim = &snap["真实立绘"];
        assert_eq!(anim["size"], serde_json::json!([228.0, 228.0]));
        assert_eq!(anim["get_pos"]["green"]["g0"]["scale"], serde_json::json!([238.0, 248.0]));
    }

    #[test]
    fn echo_empty_bubble_and_background_semantics_match_source() {
        let script = "<background>:bg_pos\n[bubble]:empty_dlg(\"\", \"\")\n[莫卡]:测试台词\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "bg_pos = Background(filepath='@/bg.png',scale=0.76,pos=(0,-200))\n\
             透明背景 = Background(filepath='empty',scale=1.0,pos=(0,0))\n\
             透明气泡 = Bubble(filepath='empty',Main_Text=$正文,Header_Text=None,pos=(0,0),mt_pos=(120,860),align='left',vertical_align='top')\n\
             纯黑气泡 = Bubble(filepath='black',pos=(5,6))\n\
             放大空泡 = Bubble(filepath='empty',scale=2,pos=(0,0))\n\
             缺省气泡 = Bubble(pos=(1,2))\n\
             空串气泡 = Bubble(filepath='',pos=(3,4))\n\
             原生气泡 = Bubble(pos=(96,690),size=(820,318),font_size=34,line_limit=18,shape='round',tail='left',fill='#F6F0E2',text_color='#211D18',name_plate='true')\n\
             正文 = Text(fontfile='@/f.ttf',fontsize=40,color=(255,255,255,255),line_limit=20)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             莫卡\tdefault\tNA\t透明气泡\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        // 图片背景必须保留 pos/scale，供前端按回声规则左上角贴图。
        let seg_bg = tl.segments.iter().find(|s| s.line == 1).unwrap();
        let bg = seg_bg.scene.background.as_ref().unwrap();
        assert_eq!(bg.key, "@/bg.png");
        assert_eq!(bg.pos, Some((0.0, -200.0)));
        assert!((bg.scale - 0.76).abs() < 1e-6);
        assert!(tl.assets.contains(&"@/bg.png".to_string()));
        // empty Bubble = 全屏 1920×1080 全透明底，无框、无图像，文本按 mt_pos 落位。
        let seg = tl.segments.iter().find(|s| s.line == 3).unwrap();
        let bub = &seg.scene.bubbles[0];
        assert_eq!(bub.shape, "none");
        assert!(bub.image.is_empty());
        assert_eq!(bub.w, 1920.0);
        assert_eq!(bub.h, 1080.0);
        assert_eq!(bub.text_x, 120.0);
        assert_eq!(bub.text_y, 860.0);
        assert!((bub.line_distance - 1.5).abs() < 1e-6);
        // 回声 Bubble 的内置色键全部视为透明空底，不能注册成资产文件。
        let g_black = crate::layout::bubble_geom(&p, "纯黑气泡", "", "", "");
        assert_eq!(g_black.shape, "none");
        assert!(g_black.image.is_empty());
        // 回声 Bubble(filepath='empty',scale=2)：空图分支强制 scale=1.0，
        // 尺寸仍是舞台 1920×1080，绝不随 scale 放大（Medias.py:668）。
        let g_scaled_empty = crate::layout::bubble_geom(&p, "放大空泡", "", "", "");
        assert_eq!(g_scaled_empty.shape, "none");
        assert_eq!((g_scaled_empty.w, g_scaled_empty.h), (1920.0, 1080.0));
        // Bubble() 缺省 filepath 与 filepath='' 在回声语义中同样是空图透明底。
        let g_nofp = crate::layout::bubble_geom(&p, "缺省气泡", "", "", "");
        assert_eq!(g_nofp.shape, "none");
        assert!(g_nofp.image.is_empty());
        assert_eq!((g_nofp.w, g_nofp.h), (1920.0, 1080.0));
        let g_emptyfp = crate::layout::bubble_geom(&p, "空串气泡", "", "", "");
        assert_eq!(g_emptyfp.shape, "none");
        assert!(g_emptyfp.image.is_empty());
        // 旧原生工程气泡（带 size/shape/fill 等原生参数）保留原生框与默认行距，不被 Echo 默认值覆盖。
        let g_native = crate::layout::bubble_geom(&p, "原生气泡", "", "", "");
        assert_eq!(g_native.shape, "round");
        assert_eq!(g_native.w, 820.0);
        assert!((g_native.line_distance - 1.2).abs() < 1e-6);
        assert_eq!(crate::layout::background_key(&p, "透明背景"), "empty");
    }

    #[test]
    fn echo_bubble_blue_anchors_match_source_rules() {
        // 绑定 Echo Medias.py: Bubble.get_pos / Balloon.get_pos / DynamicBubble.get_pos。
        // F1 审计缺口：blue.b0/b1..bn 曾完全未进语义快照，这里固化三类锚点规则防回归。
        let mut p = project_of("[旁白]:测试\n");
        p.media = crate::media::parse_media_def(
            "主 = Text(fontsize=40,line_limit=12)\n\
             头1 = Text(fontsize=30,line_limit=8)\n\
             头2 = Text(fontsize=24,line_limit=6)\n\
             普 = Bubble(filepath='empty',Main_Text=$主,Header_Text=$头1,mt_pos=(11,22),ht_pos=(100,110),line_distance=1.8,line_num_est=5)\n\
             多 = Balloon(filepath='empty',Main_Text=$主,Header_Text=[$头1,$头2],mt_pos=(11,22),ht_pos=[(100,110),(200,210)],line_distance=1.8,line_num_est=5)\n\
             动 = DynamicBubble(filepath='empty',Main_Text=$主,Header_Text=$头1,mt_pos=(11,22),mt_end=(30,40),ht_pos=(100,110),line_distance=1.8,line_num_est=5)\n",
        )
        .unwrap();
        let snap = crate::layout::media_semantics_snapshot(&p);

        // Bubble: b0 = [11+12*40, 22+1.8*40*5] = [491,382]; b1 = [100+8*30,110+30*1.5]=[340,155]
        let b = &snap["普"]["get_pos"]["blue"];
        assert_eq!(b["b0"]["mt_end"], serde_json::json!([491.0, 382.0]));
        assert_eq!(b["b1"]["ht_end"], serde_json::json!([340.0, 155.0]));

        // Balloon: b0 + 两个头锚点；b2 = [200+6*24,210+24*1.5]=[344,246]
        let ba = &snap["多"]["get_pos"]["blue"];
        assert_eq!(ba["b0"]["mt_end"], serde_json::json!([491.0, 382.0]));
        assert_eq!(ba["b1"]["ht_end"], serde_json::json!([340.0, 155.0]));
        assert_eq!(ba["b2"]["ht_end"], serde_json::json!([344.0, 246.0]));

        // DynamicBubble: 无 b0（主文本锚点走 magenta.m0），只有 b1。
        let dy = &snap["动"]["get_pos"]["blue"];
        assert!(dy.get("b0").is_none(), "DynamicBubble 不得导出 b0");
        assert_eq!(dy["b1"]["ht_end"], serde_json::json!([340.0, 155.0]));
    }
}
