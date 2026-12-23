//! 方法修饰符、音效框与设置值的原子解析与字符串化。
use super::*;

static_re!(re_modify, r"^<(\w+)(?:=(\d+))?>$");
static_re!(re_sound, r"^\{([^{}]*)\}$");
static_re!(re_float, r"^-?\d+(?:\.\d+)?$");

/// 解析 `<method>` 或 `<method=30>`。兼容 `default` 写法。
pub fn parse_method(s: &str) -> EfResult<Option<MethodSpec>> {
    let s = s.trim();
    if s.is_empty() {
        return Ok(None);
    }
    let caps = re_modify()
        .captures(s)
        .ok_or_else(|| EfError::new("E_METHOD", format!("无法解析效果修饰符: {}", s)))?;
    let method = caps.get(1).unwrap().as_str().to_string();
    let duration = caps.get(2).and_then(|m| m.as_str().parse::<u64>().ok());
    Ok(Some(MethodSpec { method, duration }))
}

/// 解析 `{音效}` / `{音效;30}` / `{音效;*5}`
pub fn parse_sound(s: &str) -> EfResult<SoundRef> {
    let caps = re_sound()
        .captures(s.trim())
        .ok_or_else(|| EfError::new("E_SOUND", format!("无法解析音效框: {}", s)))?;
    let inner = caps.get(1).unwrap().as_str();
    let parts: Vec<&str> = inner.split(';').collect();
    let name = parts.first().copied().unwrap_or("").trim().to_string();
    let tail = parts.get(1).map(|s| s.trim()).unwrap_or("");
    let mut delay = None;
    let mut asterisk = None;
    if let Some(rest) = tail.strip_prefix('*') {
        asterisk = rest.parse::<f64>().ok();
        if asterisk.is_none() {
            return Err(EfError::new(
                "E_SOUND",
                format!("星标音频间隔不是数字: {}", tail),
            ));
        }
    } else if !tail.is_empty() {
        delay = tail.parse::<u64>().ok();
        if delay.is_none() {
            return Err(EfError::new(
                "E_SOUND",
                format!("音效延迟不是帧数: {}", tail),
            ));
        }
    }
    Ok(SoundRef {
        name,
        delay,
        asterisk,
    })
}

pub fn sound_to_string(s: &SoundRef) -> String {
    let tail = if let Some(a) = s.asterisk {
        format!(
            ";*{}",
            if a.fract() == 0.0 {
                format!("{}", a as u64)
            } else {
                format!("{}", a)
            }
        )
    } else if let Some(d) = s.delay {
        format!(";{}", d)
    } else {
        String::new()
    };
    format!("{{{}{}}}", s.name, tail)
}

pub fn method_to_string(m: &MethodSpec) -> String {
    match m.duration {
        Some(d) => format!("<{}={}>", m.method, d),
        None => format!("<{}>", m.method),
    }
}

pub(super) fn parse_setting_value(target: &str, raw: &str) -> EfResult<SettingValue> {
    use crate::model::SettingValueType as T;
    let v = raw.trim();
    if v.starts_with('<') && v.ends_with('>') {
        return Ok(SettingValue::method(parse_method(v)?.unwrap_or(
            MethodSpec {
                method: "default".into(),
                duration: None,
            },
        )));
    }
    if crate::formulas::is_formula(v) {
        return Ok(SettingValue {
            value_type: T::Function,
            value: serde_json::Value::String(v.to_string()),
        });
    }
    if let Ok(n) = v.parse::<i64>() {
        return Ok(SettingValue {
            value_type: T::Digit,
            value: serde_json::Value::Number(n.into()),
        });
    }
    if re_float().is_match(v) {
        if let Ok(f) = v.parse::<f64>() {
            if let Some(num) = serde_json::Number::from_f64(f) {
                return Ok(SettingValue {
                    value_type: T::Float,
                    value: serde_json::Value::Number(num),
                });
            }
        }
    }
    let _ = target;
    Ok(SettingValue::text(v))
}
