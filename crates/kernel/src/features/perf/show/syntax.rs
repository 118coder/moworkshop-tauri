//! 统一动作语法的底层文本工具：顶层切分、键值拆分、引号解码、元组与数值文本处理。

pub(crate) fn split_top(text: &str, seps: &[char]) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut quote = '\0';
    let mut depth = 0_i32;
    let mut escaped = false;
    for ch in text.chars() {
        if escaped {
            cur.push(ch);
            escaped = false;
            continue;
        }
        if quote != '\0' {
            if ch == '\\' && quote == '"' {
                escaped = true;
            } else if ch == quote {
                quote = '\0';
            }
            cur.push(ch);
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = ch;
            cur.push(ch);
            continue;
        }
        match ch {
            '(' | '（' | '[' | '【' | '{' => depth += 1,
            ')' | '）' | ']' | '】' | '}' => depth -= 1,
            _ => {}
        }
        if depth == 0 && seps.contains(&ch) {
            out.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(ch);
        }
    }
    if !cur.trim().is_empty() || text.trim_end().ends_with(seps) {
        out.push(cur.trim().to_string());
    }
    out
}

pub(crate) fn split_eq(token: &str) -> Option<(&str, &str)> {
    let mut quote = '\0';
    let mut depth = 0_i32;
    let mut escaped = false;
    for (i, ch) in token.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if quote != '\0' {
            if ch == '\\' && quote == '"' {
                escaped = true;
            } else if ch == quote {
                quote = '\0';
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = ch;
            continue;
        }
        match ch {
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

pub(crate) fn decode_value(raw: &str) -> String {
    let t = raw.trim();
    if t.len() >= 2 && t.starts_with('"') && t.ends_with('"') {
        if let Ok(s) = serde_json::from_str::<String>(t) {
            return s;
        }
        return t[1..t.len() - 1].to_string();
    }
    if t.len() >= 2 && t.starts_with('\'') && t.ends_with('\'') {
        return t[1..t.len() - 1].to_string();
    }
    t.to_string()
}

pub(crate) fn parse_tuple(token: &str) -> Option<Vec<String>> {
    let t = token.trim();
    if !(t.starts_with('(') || t.starts_with('（')) || !(t.ends_with(')') || t.ends_with('）')) {
        return None;
    }
    let inner = &t[t.chars().next()?.len_utf8()..t.len() - t.chars().last()?.len_utf8()];
    Some(
        split_top(inner, &[',', '，'])
            .into_iter()
            .map(|v| decode_value(&v))
            .collect(),
    )
}

pub(super) fn number(raw: &str, what: &str) -> Result<f64, String> {
    raw.trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("{what}不是数字：{}", raw.trim()))
}

pub(super) fn num_text(raw: &str) -> String {
    let t = raw.trim();
    if let Ok(v) = t.parse::<f64>() {
        if v.fract() == 0.0 && t.parse::<i64>().is_ok() {
            return format!("{}", v as i64);
        }
        return format!("{}", v);
    }
    t.to_string()
}

pub(super) fn quote_value(s: &str) -> String {
    if s.is_empty()
        || s.contains([',', '，', '"', '\'', '=', '（', '(', ')', '）', '<', '>'])
        || s.trim() != s
    {
        serde_json::to_string(s).unwrap_or_else(|_| s.to_string())
    } else {
        s.to_string()
    }
}

pub(super) fn is_time_key(key: &str) -> bool {
    matches!(key.trim(), "time" | "时间")
}
