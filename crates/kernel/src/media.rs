//! 媒体定义 `.txt` 与角色表 `.tsv` 的解析/导出。
use crate::error::{Diagnostics, EfError, EfResult};
use crate::model::*;
use regex::Regex;
use std::sync::OnceLock;

fn re_def() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^([^=\s]+)\s*=\s*([A-Za-z]+)\((.*)\)$").unwrap())
}

fn split_top_level(s: &str, sep: char) -> Vec<String> {
    let mut out = vec![];
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    let mut cur = String::new();
    for ch in s.chars() {
        if let Some(q) = quote {
            cur.push(ch);
            if ch == q { quote = None; }
            continue;
        }
        match ch {
            '\'' | '"' => { quote = Some(ch); cur.push(ch); }
            '(' | '[' => { depth += 1; cur.push(ch); }
            ')' | ']' => { depth -= 1; cur.push(ch); }
            c if c == sep && depth == 0 => { out.push(cur.trim().to_string()); cur.clear(); }
            _ => cur.push(ch),
        }
    }
    if !cur.trim().is_empty() { out.push(cur.trim().to_string()); }
    out
}

/// 把值字符串转成 JSON Value，保留类型语义
fn parse_value(s: &str) -> serde_json::Value {
    let s = s.trim();
    if s.is_empty() { return serde_json::Value::Null; }
    if (s.starts_with('\'') && s.ends_with('\'')) || (s.starts_with('"') && s.ends_with('"')) {
        return serde_json::Value::String(s[1..s.len() - 1].to_string());
    }
    if s.starts_with('(') && s.ends_with(')') {
        let inner = &s[1..s.len() - 1];
        let arr: Vec<serde_json::Value> = split_top_level(inner, ',')
            .iter().map(|x| parse_value(x)).collect();
        return serde_json::Value::Array(arr);
    }
    if s.starts_with('[') && s.ends_with(']') {
        let inner = &s[1..s.len() - 1];
        let arr: Vec<serde_json::Value> = split_top_level(inner, ',')
            .iter().map(|x| parse_value(x)).collect();
        return serde_json::Value::Array(arr);
    }
    if s.ends_with("()") && s.contains("Text") {
        return serde_json::Value::Object(serde_json::Map::from_iter([("type".into(), serde_json::Value::String("Text".into()))]));
    }
    if let Ok(n) = s.parse::<i64>() { return serde_json::Value::Number(n.into()); }
    if let Ok(f) = s.parse::<f64>() {
        if let Some(n) = serde_json::Number::from_f64(f) { return serde_json::Value::Number(n); }
    }
    serde_json::Value::String(s.to_string())
}

fn value_to_string(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::Null => "None".into(),
        serde_json::Value::Bool(b) => b.to_string(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::String(s) => {
            if s == "Text()" { s.clone() }
            else if s.starts_with('$') || (s.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '@' || c == '/' || c == '.' || c == '-' || c == '\\' || c == ':') && !s.parse::<f64>().is_ok()) {
                // 变量名或路径：按原版风格加单引号（路径）
                if s.starts_with('.') || s.starts_with('@') || s.contains('/') || s.contains('\\') {
                    format!("'{}'", s)
                } else { s.clone() }
            } else { format!("'{}'", s) }
        }
        serde_json::Value::Array(a) => {
            let items: Vec<_> = a.iter().map(value_to_string).collect();
            if a.iter().all(|x| x.is_number()) {
                format!("({})", items.join(","))
            } else { format!("[{}]", items.join(",")) }
        }
        serde_json::Value::Object(o) => {
            if o.get("type").and_then(|x| x.as_str()) == Some("Text") { "Text()".into() }
            else { serde_json::to_string(o).unwrap_or_default() }
        }
    }
}

pub fn parse_media_def(text: &str) -> EfResult<Vec<MediaObject>> {
    let (objs, diag) = parse_media_def_with_diags(text);
    if let Some(e) = diag.errors.into_iter().next() { Err(e) } else { Ok(objs) }
}

pub fn parse_media_def_with_diags(text: &str) -> (Vec<MediaObject>, Diagnostics) {
    let mut out = vec![];
    let mut diag = Diagnostics::default();
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    for (idx, line) in text.lines().enumerate() {
        let line_no = idx + 1;
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') { continue; }
        match re_def().captures(t) {
            Some(c) => {
                let name = c.get(1).unwrap().as_str().to_string();
                let media_type = c.get(2).unwrap().as_str().to_string();
                if !SUPPORTED_MEDIA_TYPES.contains(&media_type.as_str()) {
                    diag.warn(EfError::new("W_MEDIA_TYPE", format!("未识别的媒体类型 {}", media_type)).at(line_no));
                }
                let body = c.get(3).unwrap().as_str();
                let mut args = std::collections::BTreeMap::new();
                let mut positional = 0usize;
                for part in split_top_level(body, ',') {
                    if part.is_empty() { continue; }
                    if let Some(eq) = part.find('=') {
                        let key = part[..eq].trim().to_string();
                        let val = part[eq + 1..].trim();
                        args.insert(key, parse_value(val));
                    } else {
                        // 回声工坊允许位置参数（如 FreePos(120,760)），按 $0/$1 保留，不当作错误
                        args.insert(format!("${}", positional), parse_value(&part));
                        positional += 1;
                    }
                }
                out.push(MediaObject { name, media_type, args });
            }
            None => diag.error(EfError::new("E_MEDIA_DEF", format!("无法解析媒体定义: {}", t)).at(line_no)),
        }
    }
    (out, diag)
}

pub fn export_media_def(media: &[MediaObject]) -> String {
    // 保持原始顺序，确保「导出→再解析」得到完全相同的对象序列（往返一致性）
    let mut lines = vec![];
    let mut last_type: Option<&str> = None;
    for m in media {
        if last_type != Some(m.media_type.as_str()) {
            lines.push(format!("# {}", m.media_type));
            last_type = Some(m.media_type.as_str());
        }
        let args = m.args.iter().map(|(k, v)| format!("{}={}", k, value_to_string(v))).collect::<Vec<_>>().join(",");
        lines.push(format!("{} = {}({})", m.name, m.media_type, args));
    }
    lines.join("\n") + "\n"
}

// ---------------- 角色表 ----------------

pub const CHAR_COLUMNS: &[&str] = &["Name", "Subtype", "Animation", "Bubble", "Voice", "SpeechRate", "PitchRate", "Header", "HitPoint"];

pub fn parse_char_table_tsv(text: &str) -> EfResult<CharacterTable> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let header = lines.next().ok_or_else(|| EfError::new("E_CHAR_TABLE", "角色表为空"))?;
    let columns: Vec<String> = header.split('\t').map(|s| s.trim().to_string()).collect();
    let mut rows = vec![];
    for (i, line) in lines.enumerate() {
        let cells: Vec<&str> = line.split('\t').collect();
        if cells.len() < 2 {
            return Err(EfError::new("E_CHAR_TABLE", format!("角色表第{}列数不足", i + 2)).at(i + 2));
        }
        let name = cells[0].trim().to_string();
        let subtype = cells.get(1).copied().unwrap_or("default").trim().to_string();
        let mut fields = std::collections::BTreeMap::new();
        for (j, col) in columns.iter().enumerate() {
            fields.insert(col.clone(), cells.get(j).copied().unwrap_or("").trim().to_string());
        }
        rows.push(CharRow { name, subtype, fields });
    }
    Ok(CharacterTable { columns, rows, custom: vec![], header: "Name".into() })
}

pub fn export_char_table_tsv(t: &CharacterTable) -> String {
    let mut lines = vec![t.columns.join("\t")];
    for r in &t.rows {
        let cells: Vec<String> = t.columns.iter().map(|c| r.fields.get(c).cloned().unwrap_or_default()).collect();
        lines.push(cells.join("\t"));
    }
    lines.join("\n") + "\n"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_sample_media() {
        let text = "位置 = FreePos(0,480)\n背景1 = Background(filepath='@/media/bg1.jpg',pos=(0,0))\n气泡左 = Bubble(Main_Text=气泡主文本,pos=(70,700))";
        let objs = parse_media_def(text).unwrap();
        assert_eq!(objs.len(), 3);
        assert_eq!(objs[0].media_type, "FreePos");
        assert_eq!(objs[1].args.get("filepath").unwrap().as_str(), Some("@/media/bg1.jpg"));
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
        assert_eq!(t.get_char("KP", None).unwrap().get("Animation"), Some("果汁"));
        assert!(export_char_table_tsv(&t).starts_with("Name\tSubtype"));
    }
}
