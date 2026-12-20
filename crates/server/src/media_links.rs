//! 文件引用索引。定位到原字符串而非重排整个模板或对剧本做全局替换。
use super::{kmedia, ProjectDoc};
use moworkshop_kernel::echo_log;
use serde_json::value::RawValue;
use std::{collections::BTreeMap, ops::Range};

enum Place {
    Media(Range<usize>),
    Script(Range<usize>),
    Json(Range<usize>),
    Portrait(String, String),
    Override(String),
}
pub(super) struct Link {
    pub line: usize,
    pub name: String,
    pub field: String,
    pub value: String,
    place: Place,
}
impl Link {
    pub fn id(&self) -> String {
        let offset = match &self.place {
            Place::Media(r) | Place::Script(r) | Place::Json(r) => r.start.to_string(),
            Place::Portrait(n, s) => serde_json::to_string(&(n, s)).unwrap(),
            Place::Override(k) => k.clone(),
        };
        format!("{}:{}:{offset}", self.line, self.field)
    }
    // 单独指令使用分隔符；模板 JSON 和带引号的媒体字段允许逗号、等号。
    pub fn accepts(&self, path: &str) -> bool {
        !matches!(self.field.as_str(), "video" | "texture") || !path.contains([',', '|', '='])
    }
    pub fn replace(self, doc: &mut ProjectDoc, path: String) {
        match self.place {
            Place::Media(r) => {
                let quoted = matches!(
                    doc.media.as_bytes().get(r.start.wrapping_sub(1)),
                    Some(b'\'' | b'"')
                );
                doc.media
                    .replace_range(r, &if quoted { path } else { format!("'{path}'") });
            }
            Place::Script(r) => doc.rgl.replace_range(r, &path),
            Place::Json(r) => doc
                .rgl
                .replace_range(r, &serde_json::to_string(&path).unwrap()),
            Place::Portrait(n, s) => {
                doc.portraits.entry(n).or_default().insert(s, path);
            }
            Place::Override(k) => doc.overrides.lines.entry(k).or_default().music = Some(path),
        }
    }
}
fn span(text: &str, s: &str) -> Range<usize> {
    let start = s.as_ptr() as usize - text.as_ptr() as usize;
    start..start + s.len()
}
type Object<'a> = BTreeMap<String, &'a RawValue>;
/// 按顶层逗号切参数，忽略引号和括号里的分隔符；返回的都是原字符串的切片。
fn top_tokens(s: &str) -> Vec<&str> {
    let mut out = vec![];
    let mut start = 0usize;
    let mut quote = '\0';
    let mut depth = 0i32;
    for (i, ch) in s.char_indices() {
        if quote != '\0' {
            if ch == quote {
                quote = '\0';
            }
            continue;
        }
        match ch {
            '"' | '\'' => quote = ch,
            '(' | '（' | '[' | '【' | '{' => depth += 1,
            ')' | '）' | ']' | '】' | '}' => depth -= 1,
            ',' | '，' if depth == 0 => {
                out.push(s[start..i].trim());
                start = i + ch.len_utf8();
            }
            _ => {}
        }
    }
    out.push(s[start..].trim());
    out.into_iter().filter(|t| !t.is_empty()).collect()
}
fn top_eq(token: &str) -> Option<(&str, &str)> {
    let mut quote = '\0';
    let mut depth = 0i32;
    for (i, ch) in token.char_indices() {
        if quote != '\0' {
            if ch == quote {
                quote = '\0';
            }
            continue;
        }
        match ch {
            '"' | '\'' => quote = ch,
            '(' | '（' | '[' | '【' | '{' => depth += 1,
            ')' | '）' | ']' | '】' | '}' => depth -= 1,
            '=' | '＝' if depth == 0 => {
                return Some((token[..i].trim(), token[i + ch.len_utf8()..].trim()));
            }
            _ => {}
        }
    }
    None
}
fn layers(text: &str, data: &str, line: usize, out: &mut Vec<Link>) {
    let Ok(root) = serde_json::from_str::<Object>(data) else {
        return;
    };
    let Some(layers) = root
        .get("图层")
        .and_then(|v| serde_json::from_str::<Vec<Object>>(v.get()).ok())
    else {
        return;
    };
    for (i, l) in layers.iter().enumerate() {
        let string = |k: &str| {
            l.get(k)
                .and_then(|v| serde_json::from_str::<String>(v.get()).ok())
        };
        let name = string("名称").unwrap_or_else(|| format!("图层 {}", i + 1));
        let mut add = |field: &str, v: &&RawValue| {
            let raw = v.get();
            if let Ok(value) = serde_json::from_str::<String>(raw) {
                out.push(Link {
                    line,
                    name: name.clone(),
                    field: field.into(),
                    value,
                    place: Place::Json(span(text, raw)),
                })
            }
        };
        if string("类型").as_deref() != Some("文字") {
            if let Some(v) = l.get("素材") {
                add("layer", v)
            }
            if let Some(rows) = l
                .get("差分")
                .and_then(|v| serde_json::from_str::<Vec<Vec<&RawValue>>>(v.get()).ok())
            {
                for row in rows {
                    if let Some(v) = row.first() {
                        add("variant", v)
                    }
                }
            }
        }
        if let Some(p) = l
            .get("参数")
            .and_then(|v| serde_json::from_str::<Object>(v.get()).ok())
        {
            if let Some(v) = p.get("tex") {
                add("layer_tex", v)
            }
        }
    }
}
fn commands(text: &str, out: &mut Vec<Link>) {
    for (i, s) in text.trim_start_matches('\u{feff}').lines().enumerate() {
        let line = i + 1;
        let mut s = s.trim();
        if let Some(rest) = s.strip_prefix("<at>:") {
            let Some(pos) = rest.find('<') else { continue };
            s = &rest[pos..]
        }
        let mut add = |field: &str, name: &str, v: &str| {
            let value = v.trim().trim_matches(['\'', '"']);
            if value.contains(['.', '/', '\\']) {
                out.push(Link {
                    line,
                    name: name.into(),
                    field: field.into(),
                    value: value.into(),
                    place: Place::Script(span(text, value)),
                })
            }
        };
        if let Some(b) = s.strip_prefix("<compose>:") {
            let data = top_tokens(b).into_iter().find_map(|tok| {
                top_eq(tok)
                    .filter(|(k, v)| *k == "data" && v.starts_with('{'))
                    .map(|(_, v)| v)
            });
            if let Some(data) = data {
                layers(text, data, line, out);
            }
        } else if let Some(v) = ["<bgm>:", "<BGM>:", "<music>:", "@bgm "]
            .iter()
            .find_map(|k| s.strip_prefix(k))
        {
            add("bgm", "背景音乐", v)
        } else if let Some(rest) = s.strip_prefix("<fx:") {
            let Some(close) = rest.find(">:") else { continue };
            let head = &rest[..close];
            let body = &rest[close + 2..];
            let action = head.split_once(['=', '＝']).map_or(head, |(a, _)| a).trim();
            let want = if action.starts_with("video.") && action != "video.stop" {
                Some(("video", "src", "视频片段"))
            } else if action.starts_with("particle.") {
                Some(("texture", "tex", "粒子贴图"))
            } else {
                None
            };
            if let Some((field, key, name)) = want {
                for tok in top_tokens(body) {
                    if let Some((k, v)) = top_eq(tok) {
                        if k == key {
                            add(field, name, v);
                        }
                    }
                }
            }
        }
    }
}
// 在每份源文本内按字节偏移排序，提交时倒序编辑，所有坐标始终对应初始快照。
pub(super) fn collect(doc: &ProjectDoc) -> Vec<Link> {
    let mut out = vec![];
    for m in kmedia::media_paths(&doc.media) {
        out.push(Link {
            line: m.line,
            name: m.name.into(),
            field: m.field.into(),
            value: m.value.into(),
            place: Place::Media(m.span),
        })
    }
    let start = out.len();
    for m in echo_log::sound_paths(&doc.rgl) {
        out.push(Link {
            line: m.line,
            name: m.name.into(),
            field: m.field.into(),
            value: m.value.into(),
            place: Place::Script(m.span),
        })
    }
    commands(&doc.rgl, &mut out);
    out[start..].sort_by_key(|l| match &l.place {
        Place::Script(r) | Place::Json(r) => r.start,
        _ => unreachable!(),
    });
    for (k, row) in &doc.overrides.lines {
        if let Some(v) = &row.music {
            if v.contains(['.', '/', '\\']) {
                out.push(Link {
                    line: k.parse().unwrap_or(0),
                    name: "背景音乐".into(),
                    field: "music_override".into(),
                    value: v.clone(),
                    place: Place::Override(k.clone()),
                })
            }
        }
    }
    for (n, row) in &doc.portraits {
        for (s, v) in row {
            if v.contains(['.', '/', '\\']) {
                out.push(Link {
                    line: 0,
                    name: format!("{n} · {s}"),
                    field: "portrait".into(),
                    value: v.clone(),
                    place: Place::Portrait(n.clone(), s.clone()),
                })
            }
        }
    }
    out
}
impl Link {
    pub fn portrait(&self) -> Option<(&str, &str)> {
        if let Place::Portrait(n, s) = &self.place {
            Some((n, s))
        } else {
            None
        }
    }
}
