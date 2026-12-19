//! 媒体定义 `.txt` 与角色表 `.tsv` 的解析/导出。
use crate::error::{Diagnostics, EfError, EfResult};
use crate::model::*;
use regex::Regex;
use std::sync::OnceLock;

fn re_def() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^([^=\s]+)\s*=\s*([A-Za-z]+)\((.*)\)$").unwrap())
}

fn re_subscript_def() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"^([^=\s]+)\s*=\s*([^\[\s=]+)\[\s*(-?\d+)\s*,\s*(-?\d+)\s*\]$").unwrap()
    })
}

// 返回原文切片，重定位时可用同一套分词规则精确改写路径，不重排其他参数。
fn parts(s: &str, sep: char) -> Vec<&str> {
    let mut out = vec![];
    let mut depth = 0i32;
    let mut quote = None;
    let mut start = 0;
    for (i, ch) in s.char_indices() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            }
            continue;
        }
        match ch {
            '\'' | '"' => quote = Some(ch),
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            c if c == sep && depth == 0 => {
                out.push(s[start..i].trim());
                start = i + ch.len_utf8();
            }
            _ => (),
        }
    }
    if !s[start..].trim().is_empty() {
        out.push(s[start..].trim());
    }
    out
}
fn split_top_level(s: &str, sep: char) -> Vec<String> {
    parts(s, sep).into_iter().map(str::to_owned).collect()
}
fn keyword(part: &str) -> Option<(&str, &str)> {
    let (key, val) = part.split_once('=')?;
    let key = key.trim();
    (!key.is_empty() && key.chars().all(|ch| ch.is_alphanumeric() || ch == '_'))
        .then(|| (key, val.trim()))
}

/// 原版 `ScriptParser.type_keyword_position`：类型 → 位置参数对应的关键字。
/// 位置参数（`FreePos(120,760)` 里不带 `key=` 的项）按该顺序映射成正式参数名。
pub fn type_keyword_position(media_type: &str) -> &'static [&'static str] {
    match media_type {
        "Pos" => &["pos"],
        "FreePos" => &["pos"],
        "PosGrid" => &["pos", "end", "x_step", "y_step"],
        "BezierCurve" => &[
            "pos",
            "control_left",
            "control_right",
            "anchor",
            "frame_point",
            "speed_formula",
        ],
        "Text" => &["fontfile", "fontsize", "color", "line_limit", "label_color"],
        "StrokeText" => &[
            "fontfile",
            "fontsize",
            "color",
            "line_limit",
            "edge_color",
            "edge_width",
            "projection",
            "label_color",
        ],
        "RichText" => &[
            "fontfile",
            "fontsize",
            "color",
            "line_limit",
            "scale",
            "sub_key",
            "sub_icon",
            "label_color",
        ],
        "HPLabel" => &[
            "fontfile",
            "fontsize",
            "color",
            "marker",
            "fg_path",
            "bg_path",
            "align",
            "width",
            "repeat",
            "label_color",
        ],
        "Bubble" | "Balloon" => &[
            "filepath",
            "scale",
            "Main_Text",
            "Header_Text",
            "pos",
            "mt_pos",
            "mt_rotate",
            "ht_pos",
            "ht_rotate",
            "ht_target",
            "align",
            "vertical_align",
            "head_align",
            "line_distance",
            "line_num_est",
            "label_color",
        ],
        "DynamicBubble" => &[
            "filepath",
            "scale",
            "Main_Text",
            "Header_Text",
            "pos",
            "mt_pos",
            "mt_end",
            "ht_pos",
            "ht_target",
            "fill_mode",
            "fit_axis",
            "line_distance",
            "label_color",
        ],
        "ChatWindow" => &[
            "filepath",
            "scale",
            "sub_key",
            "sub_Bubble",
            "sub_Anime",
            "sub_align",
            "pos",
            "sub_pos",
            "sub_end",
            "am_left",
            "am_right",
            "sub_distance",
            "label_color",
        ],
        "Background" => &["filepath", "scale", "pos", "label_color"],
        "Animation" => &["filepath", "scale", "pos", "tick", "loop", "label_color"],
        "Sprite" => &[
            "filepath",
            "eyepath",
            "mouthpath",
            "scale",
            "pos",
            "tick",
            "blink_mean",
            "blink_std",
            "label_color",
        ],
        "Audio" => &["filepath", "volume", "label_color"],
        "BGM" => &["filepath", "volume", "loop", "label_color"],
        "GroupedAnimation" => &[
            "subanimation_list",
            "subanimation_current_pos",
            "subanimation_name",
            "label_color",
        ],
        "BuiltInAnimation" => &["filepath", "scale", "pos", "tick", "loop", "label_color"],
        _ => &[],
    }
}

/// 原版 `MediaDef.value_parser`：数字 / 引号字符串 / 列表 / 实例 / 裸名引用 / 常量。
fn parse_value_with(
    s: &str,
    diag: &mut Diagnostics,
    line: usize,
    depth: u8,
) -> serde_json::Value {
    let s = s.trim();
    if s.is_empty() {
        return serde_json::Value::Null;
    }
    // 常量（原版只认首字母大写的 True/False/None）
    match s {
        "True" => return serde_json::Value::Bool(true),
        "False" => return serde_json::Value::Bool(false),
        "None" => return serde_json::Value::Null,
        _ => {}
    }
    if (s.starts_with('\'') && s.ends_with('\'')) || (s.starts_with('"') && s.ends_with('"')) {
        return serde_json::Value::String(s[1..s.len() - 1].to_string());
    }
    if (s.starts_with('(') && s.ends_with(')')) || (s.starts_with('[') && s.ends_with(']')) {
        let inner = &s[1..s.len() - 1];
        let arr: Vec<serde_json::Value> = split_top_level(inner, ',')
            .iter()
            .map(|x| parse_value_with(x, diag, line, depth + 1))
            .collect();
        return serde_json::Value::Array(arr);
    }
    // 嵌套实例化：Class(...)；原版 value_parser 第 4 条，支持 Pos/FreePos 与任意媒体类。
    if let Some((class, inner)) = instance_syntax(s) {
        if depth < 16 {
            return parse_instance(class, inner, diag, line, depth + 1);
        }
        return serde_json::Value::String(s.to_string());
    }
    if let Ok(n) = s.parse::<i64>() {
        return serde_json::Value::Number(n.into());
    }
    if let Ok(f) = s.parse::<f64>() {
        if let Some(n) = serde_json::Number::from_f64(f) {
            return serde_json::Value::Number(n);
        }
    }
    // 裸名 → 对象引用（原版 value_parser 第 7 条：`^\w*$` → `'$' + value`）
    let is_ident = !s.is_empty()
        && !s.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(true)
        && s.chars().all(|c| c.is_alphanumeric() || c == '_');
    if is_ident {
        return serde_json::Value::String(format!("${}", s));
    }
    serde_json::Value::String(s.to_string())
}

/// `Name(...)` 形式的嵌套实例化表达式；`Name` 必须是原版允许的标识符。
fn instance_syntax(s: &str) -> Option<(&str, &str)> {
    if !s.ends_with(')') {
        return None;
    }
    let open = s.find('(')?;
    let name = &s[..open];
    let mut chars = name.chars();
    let first = chars.next()?;
    if !(first.is_ascii_alphabetic() || first == '_')
        || !chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return None;
    }
    Some((name, &s[open + 1..s.len() - 1]))
}

/// 解析实参列表（位置参数按 `type_keyword_position` 映射，关键字参数保持书写顺序）。
fn parse_args_body(
    media_type: &str,
    body: &str,
    diag: &mut Diagnostics,
    line: usize,
    depth: u8,
) -> serde_json::Map<String, serde_json::Value> {
    let mut args = serde_json::Map::new();
    let is_pos_type = media_type == "Pos" || media_type == "FreePos";
    let keywords = type_keyword_position(media_type);
    let mut pos_items: Vec<serde_json::Value> = vec![];
    let mut positional = 0usize;
    let mut allow_positional = true;
    for part in split_top_level(body, ',') {
        if part.is_empty() {
            continue;
        }
        if let Some((key, val)) = keyword(&part) {
            allow_positional = false;
            args.insert(key.to_owned(), parse_value_with(val, diag, line, depth));
        } else if is_pos_type {
            // Pos/FreePos：原版走特殊分支，位置参数收进 pos 数组
            pos_items.push(parse_value_with(&part, diag, line, depth));
        } else {
            if !allow_positional {
                diag.warn(
                    EfError::new(
                        "W_MEDIA_POS_ORDER",
                        format!(
                            "媒体类型 {} 的位置参数不能出现在关键字参数之后（回声工坊会判 BadPosArg）",
                            media_type
                        ),
                    )
                    .at(line),
                );
            }
            // 其他类型：位置参数按 type_keyword_position 顺序映射成正式关键字
            let key = match keywords.get(positional) {
                Some(k) => (*k).to_string(),
                None => {
                    diag.warn(
                        EfError::new(
                            "W_MEDIA_ARG",
                            format!(
                                "媒体类型 {} 的位置参数过多（第 {} 个）",
                                media_type,
                                positional + 1
                            ),
                        )
                        .at(line),
                    );
                    format!("${}", positional)
                }
            };
            args.insert(key, parse_value_with(&part, diag, line, depth));
            positional += 1;
        }
    }
    if is_pos_type && (!pos_items.is_empty() || !args.contains_key("pos")) {
        args.insert("pos".into(), serde_json::Value::Array(pos_items));
    }
    args
}

/// 嵌套实例化：`Pos(100)` / `Text(fontsize=30)` -> 与 Echo `instance_parser` 同构的
/// `{"type": <Class>, ...}` 对象；`Pos`/`FreePos` 把位置参数收集为 `pos` 数组。
fn parse_instance(
    class: &str,
    inner: &str,
    diag: &mut Diagnostics,
    line: usize,
    depth: u8,
) -> serde_json::Value {
    if !SUPPORTED_MEDIA_TYPES.contains(&class) {
        diag.warn(
            EfError::new("W_MEDIA_TYPE", format!("未识别的媒体类型 {}", class)).at(line),
        );
    }
    let args = parse_args_body(class, inner, diag, line, depth);
    let mut obj = serde_json::Map::new();
    obj.insert(
        "type".into(),
        serde_json::Value::String(class.to_string()),
    );
    for (k, v) in args {
        obj.insert(k, v);
    }
    serde_json::Value::Object(obj)
}

/// 原版 `MediaDef.value_export`：引用去 `$`、布尔大写、字符串加引号、纯数值用圆括号。
fn value_to_string(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::Null => "None".into(),
        serde_json::Value::Bool(b) => {
            if *b {
                "True".into()
            } else {
                "False".into()
            }
        }
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::String(s) => {
            if s == "Text()" {
                s.clone()
            } else if let Some(rest) = s.strip_prefix('$') {
                // 引用：原版导出写裸名
                rest.to_string()
            } else {
                format!("'{}'", s)
            }
        }
        serde_json::Value::Array(a) => {
            let items: Vec<_> = a.iter().map(value_to_string).collect();
            if a.iter().all(|x| x.is_number()) {
                format!("({})", items.join(",")) // 纯数值：元组
            } else {
                format!("[{}]", items.join(",")) // 含非数值：列表
            }
        }
        serde_json::Value::Object(o) => {
            let kind = o.get("type").and_then(|x| x.as_str()).unwrap_or("");
            if kind == "subscript" {
                let name = o
                    .get("object")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .trim_start_matches('$');
                let idx = o
                    .get("index")
                    .and_then(|x| x.as_array())
                    .map(|a| a.iter().map(value_to_string).collect::<Vec<_>>().join(","))
                    .unwrap_or_default();
                return format!("{}[{}]", name, idx);
            }
            if kind == "Pos" || kind == "FreePos" {
                // 原版 instance_export：Pos(list_export(pos, is_tuple=True))
                let body = match o.get("pos") {
                    Some(serde_json::Value::Array(a)) => {
                        let items: Vec<_> = a.iter().map(value_to_string).collect();
                        if a.iter().all(|x| x.is_number()) {
                            format!("({})", items.join(","))
                        } else {
                            format!("[{}]", items.join(","))
                        }
                    }
                    Some(v) => value_to_string(v),
                    None => String::new(),
                };
                return format!("{}{}", kind, body);
            }
            let args = o
                .iter()
                .filter(|(k, _)| k.as_str() != "type")
                .map(|(k, v)| format!("{}={}", k, value_to_string(v)))
                .collect::<Vec<_>>()
                .join(",");
            format!("{}({})", kind, args)
        }
    }
}

fn collect_refs(v: &serde_json::Value, out: &mut std::collections::BTreeSet<String>) {
    match v {
        serde_json::Value::String(s) => {
            if let Some(rest) = s.strip_prefix('$') {
                if !rest.is_empty() {
                    out.insert(rest.to_string());
                }
            }
        }
        serde_json::Value::Array(a) => {
            for x in a {
                collect_refs(x, out);
            }
        }
        serde_json::Value::Object(o) => {
            for (k, x) in o {
                if k != "type" {
                    collect_refs(x, out);
                }
            }
        }
        _ => {}
    }
}

fn validate_pos_grid(m: &MediaObject, diag: &mut Diagnostics, line: usize) {
    let pos = m.args.get("pos").and_then(echo_pair);
    let end = m.args.get("end").and_then(echo_pair);
    let mut problems = vec![];
    match (pos, end) {
        (None, _) => problems.push("pos 必须是坐标对".to_string()),
        (_, None) => problems.push("end 必须是坐标对".to_string()),
        (Some((x1, y1)), Some((x2, y2))) if x1 >= x2 || y1 >= y2 => {
            problems.push("需满足 pos.x < end.x 且 pos.y < end.y".to_string())
        }
        _ => {}
    }
    for key in ["x_step", "y_step"] {
        match m.f(key) {
            Some(v) if v.is_finite() && v > 0.0 => {}
            Some(v) => problems.push(format!("{}={} 必须大于 0", key, v)),
            None => problems.push(format!("缺少 {}", key)),
        }
    }
    if !problems.is_empty() {
        diag.warn(
            EfError::new(
                "W_POSGRID",
                format!("PosGrid「{}」参数不符合回声工坊规范：{}", m.name, problems.join("；")),
            )
            .at(line),
        );
    }
}

fn echo_pair(v: &serde_json::Value) -> Option<(f64, f64)> {
    let a = v.as_array()?;
    match (a.first().and_then(|x| x.as_f64()), a.get(1).and_then(|x| x.as_f64())) {
        (Some(x), Some(y)) => Some((x, y)),
        (Some(x), None) => Some((x, x)),
        _ => None,
    }
}

pub fn parse_media_def(text: &str) -> EfResult<Vec<MediaObject>> {
    let (objs, diag) = parse_media_def_with_diags(text);
    if let Some(e) = diag.errors.into_iter().next() {
        Err(e)
    } else {
        Ok(objs)
    }
}

fn push_media_def(
    out: &mut Vec<MediaObject>,
    lines: &mut Vec<usize>,
    obj: MediaObject,
    diag: &mut Diagnostics,
    line_no: usize,
) {
    if obj.media_type != "comment" {
        if let Some(i) = out
            .iter()
            .position(|m| m.name == obj.name && m.media_type != "comment")
        {
            diag.warn(
                EfError::new(
                    "W_MEDIA_DUP",
                    format!(
                        "媒体「{}」重复定义，按回声工坊语义后者覆盖前者",
                        obj.name
                    ),
                )
                .at(line_no),
            );
            out[i] = obj;
            lines[i] = line_no;
            return;
        }
    }
    out.push(obj);
    lines.push(line_no);
}

pub fn parse_media_def_with_diags(text: &str) -> (Vec<MediaObject>, Diagnostics) {
    let mut out = vec![];
    let mut obj_lines: Vec<usize> = vec![];
    let mut diag = Diagnostics::default();
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    for (idx, line) in text.lines().enumerate() {
        let line_no = idx + 1;
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        // 注释行：原版 MediaDef.struct 保留 `type='comment'` 条目以维持行序
        if t.starts_with('#') {
            push_media_def(
                &mut out,
                &mut obj_lines,
                MediaObject {
                    name: t.to_string(),
                    media_type: "comment".to_string(),
                    args: serde_json::Map::new(),
                },
                &mut diag,
                line_no,
            );
            continue;
        }
        match re_def().captures(t) {
            Some(c) => {
                let name = c.get(1).unwrap().as_str().to_string();
                let media_type = c.get(2).unwrap().as_str().to_string();
                if !SUPPORTED_MEDIA_TYPES.contains(&media_type.as_str()) {
                    diag.warn(
                        EfError::new("W_MEDIA_TYPE", format!("未识别的媒体类型 {}", media_type))
                            .at(line_no),
                    );
                }
                let body = c.get(3).unwrap().as_str();
                let args = parse_args_body(&media_type, body, &mut diag, line_no, 0);
                // 回声工坊语义：scale<=0 非法（MediaObj.zoom 抛 InvScale）。
                // 摸工坊为兼容旧工程在渲染层静默兜底到 0.05，这里补一条告警提示用户，
                // 使「识别非法 scale」这一 Echo 语义在诊断层可见，同时不阻断旧工程。
                if let Some(sc) = args.get("scale").and_then(|v| v.as_f64()) {
                    if sc <= 0.0 {
                        diag.warn(EfError::new(
                            "W_ECHO_SCALE",
                            format!("媒体 {} 的 scale={} 不符合回声工坊规范（须 > 0）；预览将按最小倍率处理", name, sc),
                        ).at(line_no));
                    }
                }
                push_media_def(
                    &mut out,
                    &mut obj_lines,
                    MediaObject {
                        name,
                        media_type,
                        args,
                    },
                    &mut diag,
                    line_no,
                );
            }
            None => {
                if let Some(sc) = re_subscript_def().captures(t) {
                    let name = sc[1].to_string();
                    let target = sc[2].trim_start_matches('$').to_string();
                    if let (Ok(r), Ok(c)) = (sc[3].parse::<i64>(), sc[4].parse::<i64>()) {
                        let mut args = serde_json::Map::new();
                        args.insert("type".into(), serde_json::Value::String("subscript".into()));
                        args.insert("object".into(), serde_json::Value::String(format!("${target}")));
                        args.insert("index".into(), serde_json::json!([r, c]));
                        push_media_def(
                            &mut out,
                            &mut obj_lines,
                            MediaObject {
                                name,
                                media_type: "Pos".into(),
                                args,
                            },
                            &mut diag,
                            line_no,
                        );
                        continue;
                    }
                }
                diag.error(
                    EfError::new("E_MEDIA_DEF", format!("无法解析媒体定义: {}", t)).at(line_no),
                );
            }
        }
    }
    // 语义校验：PosGrid 参数合法性、未定义的媒体引用（回声工坊执行期报 UndefName）。
    let names: std::collections::BTreeSet<&str> = out
        .iter()
        .filter(|m| m.media_type != "comment")
        .map(|m| m.name.as_str())
        .collect();
    for (i, m) in out.iter().enumerate() {
        let line_no = obj_lines.get(i).copied().unwrap_or(1);
        if m.media_type == "PosGrid" {
            validate_pos_grid(m, &mut diag, line_no);
        }
        let mut refs = std::collections::BTreeSet::new();
        for v in m.args.values() {
            collect_refs(v, &mut refs);
        }
        for r in refs {
            if !names.contains(r.as_str()) {
                diag.warn(
                    EfError::new(
                        "W_MEDIA_UNDEF",
                        format!("媒体「{}」引用了未定义的媒体「{}」", m.name, r),
                    )
                    .at(line_no)
                    .hint("检查媒体名拼写，或补上对应媒体定义"),
                );
            }
        }
    }
    (out, diag)
}

pub fn export_media_def(media: &[MediaObject]) -> String {
    // 与原版 MediaDef.export 逐行对齐：空行→空行；注释→原样；其余→定义行。
    // 原版不写 `# 类型` 分组注释，因此这里也不写（否则 round-trip 会多出注释条目）。
    let mut lines = vec![];
    for m in media {
        if m.media_type == "comment" {
            lines.push(m.name.clone());
            continue;
        }
        if m.name.is_empty() && m.media_type == "blank" {
            lines.push(String::new());
            continue;
        }
        if m.s("type") == Some("subscript") {
            if let (Some(obj), Some(idx)) = (m.s("object"), m.args.get("index").and_then(|v| v.as_array())) {
                if let (Some(r), Some(c)) = (idx.first().and_then(|x| x.as_i64()), idx.get(1).and_then(|x| x.as_i64())) {
                    lines.push(format!("{} = {}[{},{}]", m.name, obj.trim_start_matches('$'), r, c));
                    continue;
                }
            }
        }
        let body = if m.media_type == "Pos" || m.media_type == "FreePos" {
            // 原版：Pos/FreePos 只输出位置参数，形如 FreePos(988,121)
            match m.args.get("pos") {
                Some(serde_json::Value::Array(a)) => {
                    a.iter().map(value_to_string).collect::<Vec<_>>().join(",")
                }
                Some(v) => value_to_string(v),
                None => String::new(),
            }
        } else {
            // 原版：跳过 type 键与位置参数占位键，其余按 key=value 输出
            m.args
                .iter()
                .filter(|(k, _)| k.as_str() != "type" && !k.starts_with('$'))
                .map(|(k, v)| format!("{}={}", k, value_to_string(v)))
                .collect::<Vec<_>>()
                .join(",")
        };
        lines.push(format!("{} = {}({})", m.name, m.media_type, body));
    }
    // 原版 MediaDef.export 是 '\n'.join(...)，**不带**结尾换行
    lines.join("\n")
}

// ---------------- 角色表 ----------------

pub const CHAR_COLUMNS: &[&str] = &[
    "Name",
    "Subtype",
    "Animation",
    "Bubble",
    "Voice",
    "SpeechRate",
    "PitchRate",
    "Header",
    "HitPoint",
];

pub fn parse_char_table_tsv(text: &str) -> EfResult<CharacterTable> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let header = lines
        .next()
        .ok_or_else(|| EfError::new("E_CHAR_TABLE", "角色表为空"))?;
    let columns: Vec<String> = header.split('\t').map(|s| s.trim().to_string()).collect();
    let mut rows = vec![];
    for (i, line) in lines.enumerate() {
        let cells: Vec<&str> = line.split('\t').collect();
        if cells.len() < 2 {
            return Err(
                EfError::new("E_CHAR_TABLE", format!("角色表第{}列数不足", i + 2)).at(i + 2),
            );
        }
        let name = cells[0].trim().to_string();
        let subtype = cells
            .get(1)
            .copied()
            .unwrap_or("default")
            .trim()
            .to_string();
        let mut fields = std::collections::BTreeMap::new();
        for (j, col) in columns.iter().enumerate() {
            fields.insert(
                col.clone(),
                cells.get(j).copied().unwrap_or("").trim().to_string(),
            );
        }
        rows.push(CharRow {
            name,
            subtype,
            fields,
        });
    }
    Ok(CharacterTable {
        columns,
        rows,
        custom: vec![],
        header: "Name".into(),
    })
}

pub fn export_char_table_tsv(t: &CharacterTable) -> String {
    // 原版 `CharTable.export()`：先固定 table_col 顺序，再接自定义列（按表里出现顺序），
    // 再经 pandas `to_csv(sep='\t', index=False)` 落盘 —— Windows 上是 CRLF。
    const TABLE_COL: &[&str] = &[
        "Name",
        "Subtype",
        "Animation",
        "Bubble",
        "Voice",
        "SpeechRate",
        "PitchRate",
    ];
    let mut cols: Vec<String> = TABLE_COL.iter().map(|s| s.to_string()).collect();
    for c in &t.columns {
        if !TABLE_COL.contains(&c.as_str()) && !cols.iter().any(|x| x == c) {
            cols.push(c.clone());
        }
    }
    // 缺列写 NA（原版 pandas fillna('NA')）
    let cell = |r: &CharRow, c: &str| -> String {
        match r.fields.get(c) {
            Some(v) if !v.is_empty() => v.clone(),
            _ => "NA".to_string(),
        }
    };
    let mut lines = vec![cols.join("\t")];
    for r in &t.rows {
        let cells: Vec<String> = cols
            .iter()
            .map(|c| match c.as_str() {
                "Name" => r.name.clone(),
                "Subtype" => r.subtype.clone(),
                other => cell(r, other),
            })
            .collect();
        lines.push(cells.join("\t"));
    }
    let nl = if cfg!(windows) { "\r\n" } else { "\n" };
    lines.join(nl) + nl
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn echo_invalid_scale_is_warned_not_silently_ignored() {
        // 回声工坊 MediaObj.zoom 对 scale<=0 抛 InvScale；摸工坊在诊断层复刻「识别非法」语义。
        let text = "正常 = Background(filepath='black',scale=1)\n\
                    非法零 = Background(filepath='black',scale=0)\n\
                    非法负 = Animation(filepath='@/a.png',scale=-0.5)\n";
        let (objs, diag) = parse_media_def_with_diags(text);
        assert_eq!(objs.len(), 3);
        let codes: Vec<String> = diag.warnings.iter().map(|w| w.code.clone()).collect();
        assert_eq!(codes.iter().filter(|c| c.as_str() == "W_ECHO_SCALE").count(), 2,
                   "scale=0 和 scale=-0.5 都应有 Echo 非法倍率告警: {:?}", codes);
    }

    #[test]
    fn parse_sample_media() {
        let text = "位置 = FreePos(0,480)\n背景1 = Background(filepath='@/media/bg1.jpg',pos=(0,0))\n气泡左 = Bubble(Main_Text=气泡主文本,pos=(70,700))";
        let objs = parse_media_def(text).unwrap();
        assert_eq!(objs.len(), 3);
        assert_eq!(objs[0].media_type, "FreePos");
        assert_eq!(
            objs[1].args.get("filepath").unwrap().as_str(),
            Some("@/media/bg1.jpg")
        );
    }

    #[test]
    fn media_roundtrip() {
        let text = "位置 = FreePos(0,480)\n背景1 = Background(filepath='./media/bg1.jpg',pos=(0,0),scale=1.0,label_color='Iris')";
        let objs = parse_media_def(text).unwrap();
        let out = export_media_def(&objs);
        let objs2 = parse_media_def(&out).unwrap();
        assert_eq!(objs, objs2);
    }

    #[test]
    fn char_table() {
        let tsv = "Name\tSubtype\tAnimation\tBubble\nKP\tdefault\t果汁\t气泡右\n张安翔\tdefault\t张安翔\t气泡左\n";
        let t = parse_char_table_tsv(tsv).unwrap();
        assert_eq!(t.rows.len(), 2);
        assert_eq!(
            t.get_char("KP", None).unwrap().get("Animation"),
            Some("果汁")
        );
        assert!(export_char_table_tsv(&t).starts_with("Name\tSubtype"));
    }

    #[test]
    fn duplicate_media_definition_overwrites_previous_like_echo_dict() {
        let text = "主 = Text(fontsize=20)\n\
                    副 = Animation(filepath='a.png')\n\
                    主 = Text(fontsize=40)\n";
        let (objs, diag) = parse_media_def_with_diags(text);
        assert_eq!(objs.len(), 2, "重复名按 Echo dict 覆盖而不是保留两份");
        assert_eq!(objs[0].name, "主");
        assert_eq!(objs[0].f("fontsize"), Some(40.0), "后定义覆盖前定义");
        assert_eq!(objs[1].name, "副", "覆盖保留首次出现的位置");
        assert!(diag.warnings.iter().any(|w| w.code == "W_MEDIA_DUP"));
    }

    #[test]
    fn nested_media_instances_parse_and_export_like_echo() {
        let text = "主 = Text(fontsize=30)\n\
                    泡 = Bubble(Main_Text=Text(fontsize=42,color=(1,2,3,255)),pos=Pos(100),Header_Text=None)\n";
        let (objs, diag) = parse_media_def_with_diags(text);
        assert!(
            !diag.errors.iter().any(|e| e.code == "E_MEDIA_DEF"),
            "{:?}",
            diag.errors
        );
        let bubble = &objs[1];
        let main = bubble.args.get("Main_Text").unwrap();
        assert_eq!(main["type"], "Text");
        assert_eq!(main["fontsize"], 42);
        assert_eq!(main["color"], serde_json::json!([1, 2, 3, 255]));
        let pos = bubble.args.get("pos").unwrap();
        assert_eq!(pos["type"], "Pos");
        assert_eq!(pos["pos"], serde_json::json!([100]));
        let out = export_media_def(&objs);
        assert!(
            out.contains("Main_Text=Text(fontsize=42,color=(1,2,3,255))"),
            "{}",
            out
        );
        assert!(out.contains("pos=Pos(100)"), "{}", out);
        assert_eq!(parse_media_def(&out).unwrap(), objs, "嵌套实例导出可往返");
        // 关键字参数之后再出现位置参数要告警（Echo BadPosArg）。
        let (_, diag) = parse_media_def_with_diags("泡 = Bubble(filepath='empty',100)\n");
        assert!(diag.warnings.iter().any(|w| w.code == "W_MEDIA_POS_ORDER"));
    }

    #[test]
    fn undefined_media_reference_is_reported() {
        let text = "泡 = Bubble(filepath='empty',Main_Text=不存在的文本,pos=(0,0))\n\
                    好 = Animation(filepath='a.png',pos=(1,2))\n";
        let (objs, diag) = parse_media_def_with_diags(text);
        assert_eq!(objs.len(), 2);
        let missing: Vec<_> = diag
            .warnings
            .iter()
            .filter(|w| w.code == "W_MEDIA_UNDEF")
            .collect();
        assert_eq!(missing.len(), 1, "{:?}", diag.warnings);
        assert!(missing[0].message.contains("不存在的文本"));
        // 已定义或前/后向引用都不告警。
        let ok = "泡 = Bubble(filepath='empty',Main_Text=主,pos=位置)\n\
                  位置 = Pos(10,20)\n\
                  主 = Text(fontsize=20)\n";
        let (_, diag) = parse_media_def_with_diags(ok);
        assert!(!diag.warnings.iter().any(|w| w.code == "W_MEDIA_UNDEF"));
    }

    #[test]
    fn pos_single_arg_and_posgrid_validation_diagnostics() {
        let text = "点 = Pos(100)\n\
                    格 = PosGrid(pos=(100,100),end=(300,300),x_step=2,y_step=2)\n\
                    坏格 = PosGrid(pos=(300,300),end=(100,100),x_step=0,y_step=-1)\n\
                    缺格 = PosGrid(pos=(1,2),end=(3,4))\n";
        let (objs, diag) = parse_media_def_with_diags(text);
        assert_eq!(objs[0].args.get("pos").unwrap(), &serde_json::json!([100]));
        let grid_warnings: Vec<_> = diag
            .warnings
            .iter()
            .filter(|w| w.code == "W_POSGRID")
            .collect();
        assert_eq!(grid_warnings.len(), 2, "{:?}", diag.warnings);
        assert_eq!(export_media_def(&objs[0..1]), "点 = Pos(100)");
    }
}

/// 原始媒体表里的单个可替换路径（不含引号）。字节范围只适用于本次快照。
#[derive(Debug)]
pub struct MediaPath<'a> {
    pub line: usize,
    pub name: &'a str,
    pub field: &'a str,
    pub value: &'a str,
    pub span: std::ops::Range<usize>,
}

pub fn media_paths(text: &str) -> Vec<MediaPath<'_>> {
    let mut paths = vec![];
    for (index, row) in text.trim_start_matches('\u{feff}').lines().enumerate() {
        let Some(cap) = re_def().captures(row.trim()) else {
            continue;
        };
        let name = cap.get(1).unwrap().as_str();
        if name.starts_with('#') {
            continue;
        }
        let fields = type_keyword_position(&cap[2]);
        let mut pos = 0;
        for arg in parts(cap.get(3).unwrap().as_str(), ',')
            .into_iter()
            .filter(|p| !p.is_empty())
        {
            let (field, raw) = keyword(arg).unwrap_or_else(|| {
                pos += 1;
                (fields.get(pos - 1).copied().unwrap_or(""), arg)
            });
            if !matches!(
                field,
                "filepath"
                    | "image"
                    | "fontfile"
                    | "eyepath"
                    | "mouthpath"
                    | "fg_path"
                    | "bg_path"
                    | "sub_icon"
                    | "eye_path"
                    | "mouth_path"
                    | "font_file"
            ) {
                continue;
            }
            let cells = if field == "sub_icon"
                && ((raw.starts_with('[') && raw.ends_with(']'))
                    || (raw.starts_with('(') && raw.ends_with(')')))
            {
                parts(&raw[1..raw.len() - 1], ',')
            } else {
                vec![raw]
            };
            for cell in cells {
                let value = match cell.as_bytes() {
                    [q @ (b'\'' | b'"'), .., end] if q == end => &cell[1..cell.len() - 1],
                    _ if cell.contains(['/', '\\', '.'])
                        && !cell.contains(['\'', '"', '(', ')']) =>
                    {
                        cell
                    }
                    _ => continue,
                };
                let start = value.as_ptr() as usize - text.as_ptr() as usize;
                paths.push(MediaPath {
                    line: index + 1,
                    name,
                    field,
                    value,
                    span: start..start + value.len(),
                });
            }
        }
    }
    paths
}

#[test]
fn relink_uses_original_spans() {
    let t = "\u{feff}# 背景 = Background('忽略.png')\r\n人 = Sprite( 'a=b,1.png', \"眼.webp\", mouthpath='嘴.png')\n字 = RichText(sub_icon=['a.png','b.png'])";
    let paths = media_paths(t);
    assert_eq!(
        paths.iter().map(|p| &t[p.span.clone()]).collect::<Vec<_>>(),
        ["a=b,1.png", "眼.webp", "嘴.png", "a.png", "b.png"]
    );
    assert_eq!(
        parse_media_def(t).unwrap()[1].s("filepath"),
        Some("a=b,1.png")
    );
    assert_eq!(paths[1].field, "eyepath");
}
