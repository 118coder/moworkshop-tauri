//! 回声工坊各类型 section 的逐行解析（放置、set/move/table、对白、骰子、血量）。
use super::fields::{
    bubble_parser, charactor_parser, g, method_parser, sound_parser, value_parser,
};
use super::regexes::{re_dice, re_dialogue, re_hitpoint, re_placeobj, re_pos_exp, re_setting};
use super::types::{
    RglDice, RglMap, RglObj, RglPosValue, RglSection, RglSetValue, RglTableTarget, RglValue,
};

/// 原版 `<background>` / `<animation>` / `<bubble>` 分支
pub(super) fn place_section(line: &str) -> Result<RglSection, String> {
    let c = re_placeobj()
        .captures(line)
        .ok_or_else(|| format!("UnableParse: {}", line))?;
    let obj_type = g(&c, 1).to_string();
    let method = method_parser(g(&c, 2))?;
    let objc = g(&c, 3).to_string();
    match obj_type.as_str() {
        "background" => Ok(RglSection::Background {
            bg_method: method,
            object: objc,
        }),
        "animation" => {
            let object = if objc == "NA" || objc == "None" {
                RglObj::Na(())
            } else if objc.starts_with('(') && objc.ends_with(')') {
                let mut set: RglMap<RglValue> = Vec::new();
                for (k, am) in objc[1..objc.len() - 1].split(',').enumerate() {
                    set.push((k.to_string(), RglValue::Str(am.to_string())));
                }
                RglObj::Group(set)
            } else {
                RglObj::Named(objc)
            };
            Ok(RglSection::Animation {
                am_method: method,
                object,
            })
        }
        "bubble" => {
            let object = if objc == "NA" || objc == "None" {
                RglObj::Na(())
            } else if !objc.contains('(') && !objc.ends_with(')') {
                RglObj::Named(objc)
            } else {
                RglObj::Bubble(bubble_parser(&objc)?)
            };
            Ok(RglSection::Bubble {
                bb_method: method,
                object,
            })
        }
        other => Err(format!("未知放置类型: {}", other)),
    }
}

/// 原版 `int(...)`：允许首尾空白与正负号
pub(super) fn py_int(s: &str) -> Option<i64> {
    s.trim().parse::<i64>().ok()
}

pub(super) fn set_section(line: &str) -> Result<RglSection, String> {
    let c = re_setting()
        .captures(line)
        .ok_or_else(|| format!("UnableParse: {}", line))?;
    let target = g(&c, 2).to_string();
    let args = g(&c, 3);
    let digit_targets = [
        "am_dur_default",
        "bb_dur_default",
        "bg_dur_default",
        "tx_dur_default",
        "speech_speed",
        "asterisk_pause",
        "secondary_alpha",
        "secondary_brightness",
    ];
    let method_targets = [
        "am_method_default",
        "bb_method_default",
        "bg_method_default",
        "tx_method_default",
    ];
    if digit_targets.contains(&target.as_str()) {
        let value = match py_int(args) {
            Some(n) => RglSetValue::Int(n),
            None => RglSetValue::Str(args.to_string()),
        };
        return Ok(RglSection::Set {
            target,
            value_type: "digit".to_string(),
            value,
        });
    }
    if method_targets.contains(&target.as_str()) {
        return Ok(RglSection::Set {
            target,
            value_type: "method".to_string(),
            value: RglSetValue::Method(method_parser(args)?),
        });
    }
    if target == "formula" {
        let ok = crate::model::FORMULAS.contains(&args) || args.starts_with("lambda");
        if !ok {
            return Err(format!("UnspFormula: {}", args));
        }
        return Ok(RglSection::Set {
            target,
            value_type: "function".to_string(),
            value: RglSetValue::Str(args.to_string()),
        });
    }
    if target == "inline_method_apply" {
        return Ok(RglSection::Set {
            target,
            value_type: "enumerate".to_string(),
            value: RglSetValue::Str(args.to_string()),
        });
    }
    if target == "method_protocol" {
        return Ok(RglSection::Set {
            target,
            value_type: "protocol".to_string(),
            value: RglSetValue::Str(args.to_string()),
        });
    }
    Err(format!("UnsuppSet: {}", target))
}

pub(super) fn move_section(line: &str) -> Result<RglSection, String> {
    let c = re_setting()
        .captures(line)
        .ok_or_else(|| format!("UnableParse: {}", line))?;
    let target = g(&c, 2).to_string();
    let args = g(&c, 3);
    let e = re_pos_exp()
        .captures(args)
        .ok_or_else(|| format!("UnableParse: {}", args))?;
    let pos1 = value_parser(g(&e, 1))?;
    let (operator, pos2) = if g(&e, 2).is_empty() {
        (None, None)
    } else {
        (Some(g(&e, 3).to_string()), Some(value_parser(g(&e, 4))?))
    };
    Ok(RglSection::Move {
        target,
        value: RglPosValue {
            pos1,
            operator,
            pos2,
        },
    })
}

pub(super) fn table_section(line: &str) -> Result<RglSection, String> {
    let c = re_setting()
        .captures(line)
        .ok_or_else(|| format!("UnableParse: {}", line))?;
    let target = g(&c, 2).to_string();
    let args = g(&c, 3).to_string();
    let parts: Vec<&str> = target.split('.').collect();
    let t = match parts.len() {
        2 => RglTableTarget {
            name: parts[0].to_string(),
            subtype: None,
            column: parts[1].to_string(),
        },
        3 => RglTableTarget {
            name: parts[0].to_string(),
            subtype: Some(parts[1].to_string()),
            column: parts[2].to_string(),
        },
        _ => return Err(format!("UnsuppSet: {}", target)),
    };
    Ok(RglSection::Table {
        target: t,
        value: args,
    })
}

pub(super) fn dialog_section(line: &str) -> Result<RglSection, String> {
    let c = re_dialogue()
        .captures(line)
        .ok_or_else(|| format!("UnableDial: {}", line))?;
    Ok(RglSection::Dialog {
        charactor_set: charactor_parser(g(&c, 1))?,
        ab_method: method_parser(g(&c, 2))?,
        content: g(&c, 3).to_string(),
        tx_method: method_parser(g(&c, 4))?,
        sound_set: sound_parser(g(&c, 5))?,
    })
}

pub(super) fn dice_section(line: &str) -> Result<RglSection, String> {
    let body = &line[7..];
    let args: Vec<regex::Captures> = re_dice().captures_iter(body).collect();
    if args.is_empty() {
        return Err("NoDice".to_string());
    }
    let mut set: RglMap<RglDice> = Vec::new();
    for (k, c) in args.iter().enumerate() {
        let check_raw = g(c, 3);
        let check = if check_raw == "NA" {
            None
        } else {
            Some(
                check_raw
                    .parse::<i64>()
                    .map_err(|_| format!("ParErrDice: {}", check_raw))?,
            )
        };
        set.push((
            k.to_string(),
            RglDice {
                content: g(c, 1).to_string(),
                dicemax: g(c, 2)
                    .parse::<i64>()
                    .map_err(|_| "ParErrDice".to_string())?,
                face: g(c, 4)
                    .parse::<i64>()
                    .map_err(|_| "ParErrDice".to_string())?,
                check,
            },
        ));
    }
    Ok(RglSection::Dice { dice_set: set })
}

pub(super) fn hitpoint_section(line: &str) -> Result<RglSection, String> {
    let c = re_hitpoint()
        .captures(line)
        .ok_or_else(|| format!("ParErrHit: {}", line))?;
    Ok(RglSection::HitPoint {
        content: g(&c, 1).to_string(),
        hp_max: g(&c, 2)
            .parse::<i64>()
            .map_err(|_| "ParErrHit".to_string())?,
        hp_begin: g(&c, 3)
            .parse::<i64>()
            .map_err(|_| "ParErrHit".to_string())?,
        hp_end: g(&c, 4)
            .parse::<i64>()
            .map_err(|_| "ParErrHit".to_string())?,
    })
}
