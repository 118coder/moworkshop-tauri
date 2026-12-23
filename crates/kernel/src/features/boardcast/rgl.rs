//! rgl 侧广播（对应原版 `_boardcast_rgl_section_recursive` 的各条 effect_path）。
use crate::echo_log::{RglCharactor, RglObj, RglSection, RglSoundEntry, RglValue};
use crate::model::Statement;

/// `<move:目标>`：`target` + （可选）`value.pos1` / `value.pos2` / `value.pos1.object` / `value.pos2.object`。
pub(super) fn broadcast_move(
    stmts: &mut [Statement],
    old: &str,
    new: &str,
    with_pos: bool,
) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Move { target, value }) = st.echo.as_mut() else {
            continue;
        };
        if target.as_str() == old {
            *target = new.to_string();
            n += 1;
        }
        if !with_pos {
            continue;
        }
        n += rename_pos_expr(&mut value.pos1, old, new);
        if let Some(p2) = value.pos2.as_mut() {
            n += rename_pos_expr(p2, old, new);
        }
    }
    n
}

/// 位置表达式：裸名（`KP`）、带 `$` 的引用（`$KP`）、以及 posgrid/下标（带 `index` 的 `object`）。
fn rename_pos_expr(v: &mut RglValue, old: &str, new: &str) -> usize {
    match v {
        RglValue::Str(s) => {
            if s.as_str() == old {
                *s = new.to_string();
                return 1;
            }
            if s.strip_prefix('$') == Some(old) {
                *s = format!("${}", new);
                return 1;
            }
            0
        }
        RglValue::Map(m) => {
            // 特例：`<move:X>:位置网格[7,3]` —— 只有带 index 的下标才算引用
            if !m.iter().any(|(k, _)| k == "index") {
                return 0;
            }
            for (k, val) in m.iter_mut() {
                if k != "object" {
                    continue;
                }
                if let RglValue::Str(s) = val {
                    if s.strip_prefix('$') == Some(old) {
                        *s = format!("${}", new);
                        return 1;
                    }
                }
            }
            0
        }
        _ => 0,
    }
}

/// `<animation>`：`object`（单名）与 `object.*`（分组 `(A,B)` 的每一项）。
pub(super) fn broadcast_animation(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Animation { object, .. }) = st.echo.as_mut() else {
            continue;
        };
        match object {
            RglObj::Named(s) => {
                if s.as_str() == old {
                    *s = new.to_string();
                    n += 1;
                }
            }
            RglObj::Group(items) => {
                for (_, v) in items.iter_mut() {
                    if let RglValue::Str(s) = v {
                        if s.as_str() == old {
                            *s = new.to_string();
                            n += 1;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    n
}

/// `<bubble>`：`object`（单名）与 `object.bubble`（气泡表达式里的素材名，正文/抬头文本不动）。
pub(super) fn broadcast_bubble(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Bubble { object, .. }) = st.echo.as_mut() else {
            continue;
        };
        match object {
            RglObj::Named(s) => {
                if s.as_str() == old {
                    *s = new.to_string();
                    n += 1;
                }
            }
            RglObj::Bubble(b) if b.bubble.as_str() == old => {
                b.bubble = new.to_string();
                n += 1;
            }
            _ => {}
        }
    }
    n
}

/// `<background>`：`object`。
pub(super) fn broadcast_background(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Background { object, .. }) = st.echo.as_mut() else {
            continue;
        };
        if object.as_str() == old {
            *object = new.to_string();
            n += 1;
        }
    }
    n
}

/// `<clear>`：`object`（聊天窗/气泡名）。
pub(super) fn broadcast_clear(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Clear { object }) = st.echo.as_mut() else {
            continue;
        };
        if object.as_str() == old {
            *object = new.to_string();
            n += 1;
        }
    }
    n
}

/// `<BGM>`：`value`。
pub(super) fn broadcast_music(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Music { value }) = st.echo.as_mut() else {
            continue;
        };
        if value.as_str() == old {
            *value = new.to_string();
            n += 1;
        }
    }
    n
}

/// `<dialog>` 的 `sound_set.*.sound`（普通音效与星标音效都算）。
pub(super) fn broadcast_sound(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Dialog { sound_set, .. }) = st.echo.as_mut() else {
            continue;
        };
        for (_, entry) in sound_set.iter_mut() {
            match entry {
                RglSoundEntry::Eff(e) => {
                    if e.sound.as_str() == old {
                        e.sound = new.to_string();
                        n += 1;
                    }
                }
                RglSoundEntry::Asterisk(a) => {
                    if a.sound.as_deref() == Some(old) {
                        a.sound = Some(new.to_string());
                        n += 1;
                    }
                }
            }
        }
    }
    n
}

/// `<dialog>` 的 `charactor_set.*.name`。
pub(super) fn broadcast_char_name(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Dialog { charactor_set, .. }) = st.echo.as_mut() else {
            continue;
        };
        for (_, c) in charactor_set.iter_mut() {
            if c.name.as_str() == old {
                c.name = new.to_string();
                n += 1;
            }
        }
    }
    n
}

/// 同名角色的差分：`charactor_set.*.subtype`（对应原版 `_boardcast_dialog_subtype`）。
pub(super) fn broadcast_subtype(
    stmts: &mut [Statement],
    char_name: &str,
    old_sub: &str,
    new_sub: &str,
) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Dialog { charactor_set, .. }) = st.echo.as_mut() else {
            continue;
        };
        for (_, RglCharactor { name, subtype, .. }) in charactor_set.iter_mut() {
            if name.as_str() != char_name {
                continue;
            }
            if subtype.as_str() == old_sub {
                *subtype = new_sub.to_string();
                n += 1;
            }
        }
    }
    n
}
