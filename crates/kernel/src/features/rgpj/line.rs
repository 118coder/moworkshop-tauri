//! RGPJ 剧本行 → RGL 剧本文本行。
use super::values::{method_tag, num, numbered, position_literal, s, set_value};
use serde_json::{Map, Value};

pub(super) fn line_output(
    line: &Value,
    o: &Map<String, Value>,
    warnings: &mut Vec<String>,
) -> String {
    let ty = o.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let out = match ty {
        "blank" => String::new(),
        "comment" => format!("#{}", o.get("content").map(s).unwrap_or_default()),
        "set" => {
            let target = o.get("target").map(s).unwrap_or_default();
            let vt = o.get("value_type").and_then(|v| v.as_str()).unwrap_or("");
            let val = o.get("value").cloned().unwrap_or(Value::Null);
            let text = if vt == "method" {
                method_tag(&val)
            } else {
                set_value(&val)
            };
            format!(
                "<set:{}>:{}",
                target,
                if text.is_empty() {
                    "default".into()
                } else {
                    text
                }
            )
        }
        "background" => format!(
            "<background>{}:{}",
            method_tag(o.get("bg_method").unwrap_or(&Value::Null)),
            o.get("object").map(s).unwrap_or_default()
        ),
        "animation" => {
            let obj = match &line["object"] {
                Value::Null => "NA".to_owned(),
                Value::Object(group) => format!(
                    "({})",
                    numbered(group)
                        .into_iter()
                        .map(s)
                        .collect::<Vec<_>>()
                        .join(",")
                ),
                value => s(value),
            };
            format!("<animation>{}:{}", method_tag(&line["am_method"]), obj)
        }
        "bubble" => {
            let b = o.get("object").cloned().unwrap_or(Value::Null);
            if let Some(bo) = b.as_object() {
                let name = bo.get("bubble").map(s).unwrap_or_default();
                let header = bo
                    .get("header_text")
                    .map(s)
                    .unwrap_or_default()
                    .replace('"', "”");
                let main = bo
                    .get("main_text")
                    .map(s)
                    .unwrap_or_default()
                    .replace('"', "”");
                let tx = method_tag(bo.get("tx_method").unwrap_or(&Value::Null));
                format!(
                    "<bubble>{}:{}(\"{}\",\"{}\"{})",
                    method_tag(o.get("bb_method").unwrap_or(&Value::Null)),
                    name,
                    header,
                    main,
                    tx
                )
            } else {
                format!(
                    "<bubble>{}:{}",
                    method_tag(&line["bb_method"]),
                    if b.is_null() { "NA".into() } else { s(&b) }
                )
            }
        }
        "music" => {
            let v = o
                .get("value")
                .or_else(|| o.get("object"))
                .map(s)
                .unwrap_or_default();
            format!("<BGM>:{}", v)
        }
        "wait" => format!("<wait>:{}", s(&line["time"])),
        "clear" => format!("<clear>:{}", s(&line["object"])),
        "table" => {
            let t = &line["target"];
            let key = if t.is_object() {
                [&t["name"], &t["subtype"], &t["column"]]
                    .into_iter()
                    .map(s)
                    .filter(|x| !x.is_empty())
                    .collect::<Vec<_>>()
                    .join(".")
            } else {
                s(t)
            };
            format!("<table:{}>:{}", key, s(&line["value"]))
        }
        "hitpoint" => format!(
            "<hitpoint>:({},{},{},{})",
            s(&line["content"]),
            s(&line["hp_max"]),
            s(&line["hp_begin"]),
            s(&line["hp_end"])
        ),
        "dice" => {
            let rolls = line["dice_set"]
                .as_object()
                .map(numbered)
                .unwrap_or_default();
            let parts = rolls
                .into_iter()
                .map(|v| {
                    let check = if v["check"].is_null() {
                        "NA".to_string()
                    } else {
                        s(&v["check"])
                    };
                    format!(
                        "({},{},{},{})",
                        s(&v["content"]),
                        s(&v["dicemax"]),
                        check,
                        s(&v["face"])
                    )
                })
                .collect::<Vec<_>>();
            format!("<dice>:{}", parts.join(","))
        }
        "move" => {
            let target = o.get("target").map(s).unwrap_or_default();
            let v = o.get("value").cloned().unwrap_or(Value::Null);
            let pos = if let Some(vo) = v.as_object() {
                let p1 = vo.get("pos1").map(position_literal).unwrap_or_default();
                let op = vo.get("operator").map(s).unwrap_or_default();
                let p2 = vo.get("pos2").map(position_literal).unwrap_or_default();
                if p2.is_empty() {
                    p1
                } else {
                    format!(
                        "{}{}{}",
                        p1,
                        if op.is_empty() { "+".into() } else { op },
                        p2
                    )
                }
            } else {
                s(&v)
            };
            format!("<move:{}>:{}", target, pos)
        }
        "dialog" => {
            let mut speakers = String::new();
            if let Some(cs) = o.get("charactor_set").and_then(|v| v.as_object()) {
                let mut list: Vec<(usize, &Value)> = cs
                    .iter()
                    .filter_map(|(k, v)| k.parse::<usize>().ok().map(|n| (n, v)))
                    .collect();
                list.sort_by_key(|(n, _)| *n);
                let parts: Vec<String> = list
                    .iter()
                    .map(|(_, v)| {
                        let name = v.get("name").map(s).unwrap_or_default();
                        let sub = v.get("subtype").map(s).unwrap_or_default();
                        let alpha = v.get("alpha").and_then(|a| a.as_u64());
                        let mut t = name;
                        if let Some(a) = alpha {
                            t.push_str(&format!("({})", a));
                        }
                        if !sub.is_empty() && sub != "default" {
                            t.push_str(&format!(".{}", sub));
                        }
                        t
                    })
                    .filter(|x| !x.is_empty())
                    .collect();
                speakers = parts.join(",");
            }
            if speakers.is_empty() {
                speakers = "旁白".into();
            }
            let ab = method_tag(o.get("ab_method").unwrap_or(&Value::Null));
            let content = o
                .get("content")
                .map(s)
                .unwrap_or_default()
                .replace("\r", "")
                .replace('\n', "^");
            let tx = method_tag(o.get("tx_method").unwrap_or(&Value::Null));
            let mut sounds = String::new();
            if let Some(ss) = o.get("sound_set").and_then(|v| v.as_object()) {
                let mut list: Vec<(String, &Value)> =
                    ss.iter().map(|(k, v)| (k.clone(), v)).collect();
                list.sort_by(|a, b| {
                    let na = a.0.parse::<u64>().ok();
                    let nb = b.0.parse::<u64>().ok();
                    match (na, nb) {
                        (Some(x), Some(y)) => x.cmp(&y),
                        _ => a.0.cmp(&b.0),
                    }
                });
                for (key, v) in list {
                    let snd = v.get("sound").map(s).unwrap_or_default();
                    if key == "{*}" {
                        if let Some(speech) = v.get("specified_speech").and_then(Value::as_str)
                        {
                            sounds.push_str(&format!("{{*{}}}", speech));
                        } else if snd.is_empty() {
                            sounds.push_str("{*}");
                        } else {
                            sounds.push_str(&format!("{{{};*}}", snd));
                        }
                        continue;
                    }
                    if snd.is_empty() {
                        continue;
                    }
                    if key == "*" {
                        let t = num(v.get("time").unwrap_or(&Value::Null)).unwrap_or(0.0);
                        sounds.push_str(&format!(
                            "{{{};*{}}}",
                            snd,
                            crate::echo_log::py_float(t)
                        ));
                    } else {
                        let delay = v
                            .get("delay")
                            .and_then(|x| x.as_u64())
                            .or_else(|| key.parse::<u64>().ok())
                            .unwrap_or(0);
                        if delay > 0 {
                            sounds.push_str(&format!("{{{};{}}}", snd, delay));
                        } else {
                            sounds.push_str(&format!("{{{}}}", snd));
                        }
                    }
                }
            }
            format!("[{}]{}:{}{}{}", speakers, ab, content, tx, sounds)
        }
        other => {
            warnings.push(format!("未识别的行类型「{}」，已按注释保留", other));
            format!("# [未识别] {}", line.to_string().replace('\n', " "))
        }
    };
    out
}
