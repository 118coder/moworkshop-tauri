//! 音频与淡入能力：对白声音引用编译、BGM 队列消费、角色语音素材与单句淡入 cue。
use super::*;

/// 把一行对白的 `{...}` 声音引用编译成 Echo 语义的音频事件：
/// - 媒体库里的名字 → SE 列；`@`/文件路径 → Voice 列；
/// - 普通音效延迟 `min(delay, duration-1)`；
/// - 星标对白延迟 `int(asterisk_pause/2)`。
pub(super) fn build_dialog_audio_events(
    project: &Project,
    sounds: &[SoundRef],
    settings: &BTreeMap<String, String>,
    stmt_start: u64,
    frames: u64,
    line: usize,
) -> Vec<AudioEvent> {
    let pause_half = (num_setting(settings, "asterisk_pause", 20.0) / 2.0) as u64;
    let max_delay = frames.saturating_sub(1);
    let mut events = Vec::new();
    for s in sounds {
        let raw = s.name.trim();
        let clean = raw.trim_matches(['\'', '"']).trim();
        if clean.is_empty()
            || clean == "*"
            || clean == "{*}"
            || clean.eq_ignore_ascii_case("NA")
        {
            continue;
        }
        let is_media = project
            .media
            .iter()
            .any(|m| m.name == clean || m.name == raw);
        let lower = clean.to_ascii_lowercase();
        let looks_path = clean.starts_with('@')
            || clean.contains('/')
            || clean.contains('\\')
            || lower.ends_with(".wav")
            || lower.ends_with(".mp3")
            || lower.ends_with(".ogg")
            || lower.ends_with(".m4a")
            || lower.ends_with(".flac")
            || lower.ends_with(".aac")
            || lower.ends_with(".opus")
            || lower.ends_with(".wma")
            || lower.ends_with(".aiff")
            || lower.ends_with(".aif")
            || lower.ends_with(".m4b");
        let kind = if is_media {
            "se"
        } else if looks_path {
            "voice"
        } else {
            "se"
        };
        let raw_delay = if s.asterisk.is_some() {
            pause_half
        } else {
            s.delay.unwrap_or(0)
        };
        let delay = if frames > 0 {
            raw_delay.min(max_delay)
        } else {
            0
        };
        events.push(AudioEvent {
            name: s.name.clone(),
            kind: kind.into(),
            delay,
            frame: stmt_start + delay,
            voice: s.asterisk.is_some() || kind == "voice",
            asterisk: s.asterisk,
            line,
        });
    }
    events
}

/// 该语句是否是「占时间的画面段」，Echo 的 `BGM_queue` 会在这种小节开头弹出。
pub(super) fn consumes_bgm_queue(st: &StmtTime, stmt: &Statement) -> bool {
    if st.frames == 0 || !st.advances {
        return false;
    }
    if let StatementKind::Place { what, .. } = &stmt.kind {
        if matches!(what, PlaceKind::Animation | PlaceKind::Bubble) {
            return false;
        }
    }
    true
}

/// 从声音引用解析说话角色的语音素材；次要角色绝不能带语音，否则前端会让它张嘴说话。
pub(super) fn voice_asset_from_sounds(project: &Project, sounds: &[SoundRef]) -> String {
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

impl<'a> Sweep<'a> {
    /// 单句淡入：按语音/句尾锚点生成只作用于本句说话角色的时间轴 cue（`line.fade`）。
    pub(super) fn emit_line_fade_cues(
        &mut self,
        stmt: &Statement,
        ov: &LineOverride,
        frames: u64,
        stmt_start: u64,
    ) {
        let StatementKind::Dialog {
            characters, sounds, ..
        } = &stmt.kind
        else {
            return;
        };
        let Some(fade) = ov.fade.as_ref().filter(|f| f.frames > 0) else {
            return;
        };
        let line = stmt.line;
        let line_id = ov.id.as_deref();
        let voice_frames = sounds
            .iter()
            .filter_map(|s| s.asterisk)
            .filter(|t| t.is_finite() && *t > 0.0)
            .map(|t| (t * self.project.config.frame_rate.max(1) as f64).round() as u64)
            .max();
        let length = fade.frames.min(600);
        let offset = match fade.anchor.as_str() {
            "dialogue-end" => frames.saturating_sub(length),
            "voice-end" => voice_frames
                .unwrap_or(frames)
                .min(frames)
                .saturating_sub(length),
            _ => 0,
        };
        if fade.anchor == "voice-end" && voice_frames.is_none() {
            self.diag.warn(
                EfError::new("W_FADE_VOICE", "未找到语音时长，淡入暂时对齐句尾").at(line),
            );
        }
        let line_id = line_id
            .map(str::to_string)
            .unwrap_or_else(|| format!("line-{line}"));
        let keys = &fade.keys;
        let track = if (2..=601).contains(&keys.len())
            && keys[0].t == 0
            && keys
                .last()
                .is_some_and(|k| k.t == fade.frames.min(600) && k.o == 100)
            && keys.windows(2).all(|pair| pair[0].t < pair[1].t)
            && keys.iter().all(|k| {
                k.o <= 100
                    && matches!(
                        k.e.as_str(),
                        "匀速" | "平滑" | "加速" | "减速" | "保持" | "急停" | "弹跳"
                    )
            }) {
            serde_json::to_string(keys).ok()
        } else {
            None
        };
        let mut targets = std::collections::BTreeSet::new();
        for character in characters {
            if !targets.insert(character.name.clone()) {
                continue;
            }
            let mut params = BTreeMap::new();
            params.insert("lineId".into(), line_id.clone());
            if let Some(json) = &track {
                params.insert("opacityKeys".into(), json.clone());
            }
            params.insert(
                "anchor".into(),
                if fade.anchor.is_empty() {
                    "dialogue-start".into()
                } else {
                    fade.anchor.clone()
                },
            );
            self.cues.push(Cue {
                id: "line.fade".into(),
                line,
                start: stmt_start + offset,
                frames: length,
                kind: "alpha".into(),
                target: character.name.clone(),
                params,
                ..Default::default()
            });
        }
    }
}
