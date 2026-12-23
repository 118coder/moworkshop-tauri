//! 时间轴参数与计时能力：设置默认值、切换方法/文字效果解析、对白计时与台词参数。
use super::*;
use crate::motion::{AlphaMode, CutMode, MotionMode, ScaleMode};
use regex::Regex;
use std::sync::OnceLock;

pub(super) fn settings_default() -> BTreeMap<String, String> {
    let mut s = BTreeMap::new();
    // 逐项对齐回声 ScriptParser.dynamic 默认值：
    // am/bb/bg_method_default = replace=0，tx_method_default = all=0（全部立即显示）。
    for (k, v) in [
        ("bg_method_default", "replace=0"),
        ("bg_dur_default", "10"),
        ("am_method_default", "replace=0"),
        ("am_dur_default", "10"),
        ("bb_method_default", "replace=0"),
        ("bb_dur_default", "10"),
        ("tx_method_default", "all=0"),
        ("tx_dur_default", "5"),
        ("speech_speed", "220"),
        ("asterisk_pause", "20"),
        ("secondary_alpha", "60"),
        ("secondary_brightness", "100"),
        ("inline_method_apply", "both"),
        ("method_protocol", "none"),
        ("formula", "linear"),
        ("interactive_exit_method_default", "slidefade"),
    ] {
        s.insert(k.into(), v.into());
    }
    s
}

/// 解 `<method=N>` / `<method>` / `method=N`，返回 (方法名, 显式时长)。
pub(super) fn parse_method_text(raw: &str) -> (String, Option<u64>) {
    let s = raw
        .trim()
        .trim_start_matches('<')
        .trim_end_matches('>')
        .trim();
    if s.is_empty() {
        return ("default".into(), None);
    }
    match s.split_once('=') {
        Some((name, dur)) => (
            name.trim().to_string(),
            dur.trim().parse::<u64>().ok(),
        ),
        None => (s.to_string(), None),
    }
}

pub(super) fn kind_method_key(kind: &str) -> &'static str {
    match kind {
        "bg" => "bg_method_default",
        "bb" => "bb_method_default",
        _ => "am_method_default",
    }
}

pub(super) fn kind_dur_key(kind: &str) -> &'static str {
    match kind {
        "bg" => "bg_dur_default",
        "bb" => "bb_dur_default",
        _ => "am_dur_default",
    }
}

pub(super) fn method_dur_default(settings: &BTreeMap<String, String>, kind: &str) -> u64 {
    num_setting(settings, kind_dur_key(kind), 10.0).max(0.0) as u64
}

/// 当前生效的默认方法（未指定方法时的 replace=0，或 `<set:*_method_default>` 的值）。
pub(super) fn default_method_and_dur(settings: &BTreeMap<String, String>, kind: &str) -> (String, u64) {
    let raw = settings
        .get(kind_method_key(kind))
        .map(String::as_str)
        .unwrap_or("replace=0");
    let (name, dur) = parse_method_text(raw);
    if name.is_empty() || name.eq_ignore_ascii_case("default") {
        return ("replace".into(), 0);
    }
    (name, dur.unwrap_or_else(|| method_dur_default(settings, kind)))
}

/// 解析本行最终生效的切换方法和时长（对齐 Echo：默认方法用默认字典时长；
/// 显式 `<方法>` 未写 `=N` 时使用 `*_dur_default`；行内 `<default>` 视为未指定）。
pub(super) fn resolve_line_method(
    settings: &BTreeMap<String, String>,
    kind: &str,
    method: Option<&MethodSpec>,
) -> (String, u64) {
    let (def_name, def_dur) = default_method_and_dur(settings, kind);
    match method {
        None => (def_name, def_dur),
        Some(m) if m.method.trim().is_empty() || m.method.eq_ignore_ascii_case("default") => {
            (def_name, def_dur)
        }
        Some(m) => {
            let (inline_name, inline_dur) = parse_method_text(&m.method);
            let name = if inline_name.is_empty() || inline_name.eq_ignore_ascii_case("default") {
                def_name
            } else {
                inline_name
            };
            let dur = m
                .duration
                .or(inline_dur)
                .unwrap_or_else(|| method_dur_default(settings, kind));
            (name, dur)
        }
    }
}

pub(super) fn num_setting(s: &BTreeMap<String, String>, key: &str, fallback: f64) -> f64 {
    s.get(key).and_then(|v| v.parse().ok()).unwrap_or(fallback)
}

pub(super) fn alpha_name(a: &AlphaMode) -> &'static str {
    match a {
        AlphaMode::Replace => "replace",
        AlphaMode::Delay => "delay",
        AlphaMode::Cross => "cross",
        AlphaMode::Black => "black",
    }
}
pub(super) fn motion_name(m: &MotionMode) -> &'static str {
    match m {
        MotionMode::Static => "static",
        MotionMode::Pass => "pass",
        MotionMode::Leap => "leap",
        MotionMode::Circular => "circular",
        MotionMode::Shake(_) => "shake",
    }
}
pub(super) fn cut_name(c: &CutMode) -> &'static str {
    match c {
        CutMode::In => "in",
        CutMode::Out => "out",
        CutMode::Both => "both",
    }
}

pub(super) fn transition_for(
    _project: &Project,
    method: Option<&MethodSpec>,
    kind: &str,
    settings: &BTreeMap<String, String>,
) -> Transition {
    let (name, frames) = resolve_line_method(settings, kind, method);
    let parsed = motion::parse_method_name(&name).unwrap_or_default();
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
    pub(super) fn with_scale_px(mut self, s: &ScaleMode) -> Self {
        if let ScaleMode::Pixels(p) = s {
            self.scale = *p as f64;
        }
        self
    }
}

/// `<set:目标>:值` 存进设置表时的文本（方法写成 `<方法=帧数>`）
pub(super) fn setting_text(value: &SettingValue) -> String {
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

pub(super) fn dur_set_flag(target: &str) -> Option<&'static str> {
    match target {
        "bg_dur_default" => Some("_set_bg_dur"),
        "am_dur_default" => Some("_set_am_dur"),
        "bb_dur_default" => Some("_set_bb_dur"),
        _ => None,
    }
}

pub(super) fn check_protocol_neighbor(project: &Project, idx: usize, forward: bool, protocol: &str) -> bool {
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

pub(super) fn protocol_method_override(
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
    let (base_name, base_dur) = default_method_and_dur(settings, kind);
    match flag {
        3 => Some(MethodSpec {
            method: "replace".into(),
            duration: Some(0),
        }),
        2 => Some(MethodSpec {
            method: format!("{}_out", base_name),
            duration: Some(base_dur),
        }),
        1 => Some(MethodSpec {
            method: format!("{}_in", base_name),
            duration: Some(base_dur),
        }),
        _ => None,
    }
}

pub(super) fn row_speed(
    project: &Project,
    row: Option<&CharRow>,
    settings: &BTreeMap<String, String>,
) -> f64 {
    // 回声表中的 SpeechRate 是 TTS 偏移量，不能当作每分钟字数。
    // 使用和前端一致的导入标记，不改写角色表，手工帧数及原声时长仍优先。
    if project
        .overrides
        .global
        .echo_timing
        .unwrap_or(project.meta.author == "回声工坊工程")
    {
        return num_setting(settings, "speech_speed", 220.0);
    }
    row.and_then(|r| r.get("SpeechRate"))
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| *v > 0.0)
        .unwrap_or_else(|| num_setting(settings, "speech_speed", 220.0))
}

pub(super) fn sp_speed(
    project: &Project,
    name: &str,
    subtype: &str,
    settings: &BTreeMap<String, String>,
) -> f64 {
    row_speed(project, project.characters.get_char(name, Some(subtype)), settings)
}

/// 一条指令自己的帧数（不含「隐藏」）。排时间和执行都只认这里，避免两处算得不一样。
/// Echo `Regexs.RE_label`（富文本/手动换行标签）。
pub(crate) fn echo_label_regex() -> &'static Regex {
    static RE_LABEL: OnceLock<Regex> = OnceLock::new();
    RE_LABEL.get_or_init(|| {
        Regex::new(r"\[/?[\w^#]{1,}(?::[\w#]+)?\]").expect("invalid echo label regex")
    })
}

/// 回声 ScriptParser.py:1595-1601 的台词计时字符数：
/// `RE_label.sub('', content).replace('^','').replace('#','')` 后按 len 计数（空格计入）。
pub(super) fn duration_text_len(text: &str) -> usize {
    echo_label_regex()
        .replace_all(text, "")
        .chars()
        .filter(|c| *c != '^' && *c != '#')
        .count()
}

/// 台词行最终用于 Am / Bb 的切换方法（与 Echo 一样先应用 method_protocol，
/// 再按 inline_method_apply 决定行内方法覆盖哪一侧）。
pub(super) fn dialog_method_specs(
    project: &Project,
    stmt_idx: usize,
    inline_method: &Option<MethodSpec>,
    settings: &BTreeMap<String, String>,
) -> (Option<MethodSpec>, Option<MethodSpec>) {
    let inline = inline_method
        .as_ref()
        .filter(|m| !m.method.trim().is_empty() && !m.method.eq_ignore_ascii_case("default"))
        .cloned();
    let inline_apply = settings
        .get("inline_method_apply")
        .map(String::as_str)
        .unwrap_or("both");
    let am_proto = protocol_method_override(project, stmt_idx, "am", settings);
    let bb_proto = protocol_method_override(project, stmt_idx, "bb", settings);
    let am = if matches!(inline_apply, "animation" | "both") {
        inline.clone().or(am_proto)
    } else {
        am_proto
    };
    let bb = if matches!(inline_apply, "bubble" | "both") {
        inline.or(bb_proto)
    } else {
        bb_proto
    };
    (am, bb)
}

pub(super) fn tx_method_default(settings: &BTreeMap<String, String>) -> (String, u64) {
    let raw = settings
        .get("tx_method_default")
        .map(String::as_str)
        .unwrap_or("all=0");
    let (name, dur) = parse_method_text(raw);
    let name = if name.is_empty() || name.eq_ignore_ascii_case("default") {
        "all".to_string()
    } else {
        name
    };
    let dur = dur.unwrap_or_else(|| {
        num_setting(settings, "tx_dur_default", 5.0).max(0.0) as u64
    });
    (name, dur)
}

/// 解析台词/放置气泡的文字显示效果，对齐 Echo `tx_method_execute`：
/// 默认 tx_method_default（all=0）；行内 `<w2w>` 未写时长时用 tx_dur_default；
/// 小节短于效果时长时 Echo 直接显示全部文字（TxMetDrop）。
pub(super) fn resolve_tx_effect(
    settings: &BTreeMap<String, String>,
    text_effect: Option<&MethodSpec>,
    frames: u64,
) -> (String, u64) {
    let (name, dur) = match text_effect {
        Some(m)
            if !m.method.trim().is_empty() && !m.method.eq_ignore_ascii_case("default") =>
        {
            let (n, inline_dur) = parse_method_text(&m.method);
            let n = if n.is_empty() || n.eq_ignore_ascii_case("default") {
                tx_method_default(settings).0
            } else {
                n
            };
            let d = m.duration.or(inline_dur).unwrap_or_else(|| {
                num_setting(settings, "tx_dur_default", 5.0).max(0.0) as u64
            });
            (n, d)
        }
        _ => tx_method_default(settings),
    };
    if frames > 0 && dur > frames {
        ("all".into(), 0)
    } else {
        (name, dur)
    }
}

pub(super) fn stmt_frames(
    project: &Project,
    stmt_idx: usize,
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
            inline_method,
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
            let chars = duration_text_len(text) as f64;
            let pause = num_setting(settings, "asterisk_pause", 20.0);
            let star = sounds
                .iter()
                .filter_map(|s| s.asterisk)
                .fold(0.0f64, f64::max);
            let speech = if star > 0.0 {
                (star * fps).ceil() as u64
            } else {
                let denom = speed.max(1.0) / 60.0 / fps;
                if denom > 0.0 {
                    (chars / denom).trunc() as u64
                } else {
                    0
                }
            };
            let text_dur = (pause + speech as f64) as u64 + g.auto_hold;
            // Echo ScriptParser.py:1660-1662：对话段最短时长为 2*max(am_dur,bb_dur)+1。
            let (am_spec, bb_spec) =
                dialog_method_specs(project, stmt_idx, inline_method, settings);
            let am_dur = resolve_line_method(settings, "am", am_spec.as_ref()).1;
            let bb_dur = resolve_line_method(settings, "bb", bb_spec.as_ref()).1;
            let min_dur = 2 * am_dur.max(bb_dur) + 1;
            let frames = text_dur.max(min_dur);
            (frames as f64 / g.speed_scale.max(0.2)).round() as u64
        }
        // Echo ScriptParser.py:2030-2167 / 2493-2495：<animation>/<bubble> 放置行本身不占帧，
        // 由后续小节持续显示；不能留锚点帧，否则会在切背景/放气泡处多闪 1 帧并拖后后续台词。
        // <background> 占 method_dur 帧（默认 replace=0 即 0 帧）。
        StatementKind::Place { what, method, .. } => match what {
            PlaceKind::Background => {
                transition_for(project, method.as_ref(), "bg", settings).frames
            }
            PlaceKind::Animation | PlaceKind::Bubble => 0,
        },
        // Echo ScriptParser.py:2169-2317/2493-2495：这些控制行从不占帧。
        StatementKind::Set { .. }
        | StatementKind::Move { .. }
        | StatementKind::Table { .. }
        | StatementKind::Music { .. }
        | StatementKind::Clear { .. } => 0,
        StatementKind::HitPoint { .. } => 4 * u64::from(project.config.frame_rate.max(1)),
        StatementKind::Dice { .. } => 5 * u64::from(project.config.frame_rate.max(1)),
        StatementKind::Wait { frames } => *frames,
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
    let explicit = hold.or(ov.duration);
    // 背景切换 / 音乐默认持续到下一次切换（0 帧）；但时间轴拖入或裁剪给出显式 hold/duration 时，
    // 允许它们作为固定时长的片段占位（其它 0 帧控制行仍保持 0，避免改变既有 Echo 计时语义）。
    let allow_zero_hold = matches!(
        &stmt.kind,
        StatementKind::Place { what: PlaceKind::Background | PlaceKind::Animation | PlaceKind::Bubble, .. }
            | StatementKind::Music { .. }
    );
    explicit
        .map(|d| if base == 0 { if allow_zero_hold { d.max(1) } else { 0 } } else { d.max(1) })
        .unwrap_or(base)
}

/// 对话主文本的富文本 spans（纯文本 + 内联事件清洗后的统一入口）。
pub(super) fn dialog_main_spans(clean_text: &str) -> Vec<crate::richtext::TextSpan> {
    crate::richtext::echo_spans(clean_text, false, None)
}

/// 逐字显示前的等待帧数规则：`effect_delay: if effect.starts_with("w2w") { asterisk_pause / 2 } else { 0 }`。
pub(super) fn w2w_effect_delay(effect: &str, settings: &BTreeMap<String, String>) -> u64 {
    if effect.starts_with("w2w") {
        (num_setting(settings, "asterisk_pause", 20.0) / 2.0) as u64
    } else {
        0
    }
}

/// Echo ScriptParser.py:1726-1739：只有 0..=100 的显式透明度生效，
/// 其余（缺省或越界）首要角色回退 100，次要角色回退 secondary_alpha（即 `num_setting(&settings, "secondary_alpha", 60.0)`）。
pub(super) fn character_alpha(
    primary: bool,
    explicit: Option<u32>,
    override_alpha: Option<u32>,
    settings: &BTreeMap<String, String>,
) -> f64 {
    match explicit {
        Some(a) if a <= 100 => a as f64,
        _ => override_alpha.map(|a| a as f64).unwrap_or(if primary {
            100.0
        } else {
            num_setting(settings, "secondary_alpha", 60.0)
        }),
    }
}
