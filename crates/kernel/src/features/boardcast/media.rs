//! media 侧广播（对应原版 `_boardcast_mediadef` 与各 `_handle_*`）。
use crate::model::MediaObject;
use serde_json::Value;

fn dollar(name: &str) -> String {
    format!("${}", name)
}

/// 原版 `_boardcast_mediadef` 的单值分支：
/// 情况1 直接是引用、情况2 是 subscript（带 `object`）、情况3 是 list 的一部分。
fn rename_value(v: &mut Value, old_ref: &str, new_ref: &str) -> usize {
    match v {
        Value::String(s) if s.as_str() == old_ref => {
            *s = new_ref.to_string();
            1
        }
        Value::Object(map) => match map.get_mut("object") {
            Some(Value::String(s)) if s.as_str() == old_ref => {
                *s = new_ref.to_string();
                1
            }
            _ => 0,
        },
        Value::Array(items) => {
            let mut n = 0;
            for item in items.iter_mut() {
                if let Value::String(s) = item {
                    if s.as_str() == old_ref {
                        *s = new_ref.to_string();
                        n += 1;
                    }
                }
            }
            n
        }
        _ => 0,
    }
}

fn broadcast_mediadef(
    media: &mut [MediaObject],
    types: &[&str],
    arg: &str,
    old: &str,
    new: &str,
) -> usize {
    let old_ref = dollar(old);
    let new_ref = dollar(new);
    let mut n = 0;
    for m in media.iter_mut() {
        if !types.contains(&m.media_type.as_str()) {
            continue;
        }
        if let Some(v) = m.args.get_mut(arg) {
            n += rename_value(v, &old_ref, &new_ref);
        }
    }
    n
}

const BUBBLE_TYPES: &[&str] = &["Bubble", "Balloon", "DynamicBubble"];
const POS_TYPES: &[&str] = &[
    "BezierCurve",
    "Animation",
    "Sprite",
    "Bubble",
    "Balloon",
    "DynamicBubble",
    "ChatWindow",
    "Background",
];

pub(super) fn handle_pos(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, POS_TYPES, "pos", old, new)
        + broadcast_mediadef(media, &["BezierCurve"], "anchor", old, new)
}

pub(super) fn handle_text(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, BUBBLE_TYPES, "Main_Text", old, new)
        + broadcast_mediadef(media, BUBBLE_TYPES, "Header_Text", old, new)
}

pub(super) fn handle_bubble(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, &["ChatWindow"], "sub_Bubble", old, new)
}

pub(super) fn handle_animation(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, &["ChatWindow"], "sub_Anime", old, new)
}

pub(super) fn handle_target(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, BUBBLE_TYPES, "ht_target", old, new)
}
