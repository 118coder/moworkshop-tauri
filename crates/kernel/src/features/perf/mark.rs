//! `<at>` 排期指令与 `<perf>` 演出段起止/停止标记的解析。
use super::parse::{parse_body, Perf};

// ============================================================================
// <at> 与 <perf> 标记
// ============================================================================

/// `<at>:time=(30,70),track=1`：给下一句指令的排时间信息（新语法）。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AtDirective {
    /// 开始时间：演出段里从段头算，段外从上一条占时间的指令开头算
    pub start: Option<u64>,
    pub hold: Option<u64>,
    pub track: Option<u32>,
}

/// 解析新定时语法：`time=(开始,结束)` / `duration=时长` / `track=轨道`。
/// 不再接受旧 `45,hold=90,track=2` 或 `at=` 写法。
pub fn parse_at_checked(body: &str) -> Result<AtDirective, String> {
    let tokens = super::show::split_top(body.trim(), &[',', '，']);
    let mut out = AtDirective::default();
    let mut any = false;
    for tok in tokens {
        let tok = tok.trim();
        if tok.is_empty() {
            continue;
        }
        any = true;
        let (key, raw) = super::show::split_eq(tok)
            .ok_or_else(|| "定时参数要写成 键=值，例如 time=(0,30),track=1".to_string())?;
        match key.trim() {
            "time" => {
                let tuple = super::show::parse_tuple(raw)
                    .ok_or_else(|| "定时的时间要写 time=(开始帧,结束帧)".to_string())?;
                if tuple.len() != 2 {
                    return Err("定时的时间要写 time=(开始帧,结束帧)".into());
                }
                let start = tuple[0]
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|v| v.is_finite() && *v >= 0.0)
                    .map(|v| v.round() as u64)
                    .ok_or_else(|| "定时的开始时间不是数字".to_string())?;
                let end = tuple[1]
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|v| v.is_finite() && *v >= 0.0)
                    .map(|v| v.round() as u64)
                    .ok_or_else(|| "定时的结束时间不是数字".to_string())?;
                if end < start {
                    return Err("定时的结束时间不能早于开始时间".into());
                }
                out.start = Some(start);
                out.hold = (end > start).then_some(end - start);
            }
            "duration" => {
                let v = raw
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|v| v.is_finite())
                    .ok_or_else(|| "定时时长不是数字".to_string())?;
                out.hold = Some((v.max(1.0)).round() as u64);
            }
            "track" => {
                let v = raw
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|v| v.is_finite())
                    .ok_or_else(|| "定时轨道不是数字".to_string())?;
                out.track = Some(v.max(0.0).round() as u32);
            }
            other => return Err(format!("定时没有参数「{}」", other)),
        }
    }
    if !any {
        return Err("定时至少要写 time=(开始,结束)、duration 或 track 中的一项".into());
    }
    Ok(out)
}

pub fn parse_at(body: &str) -> AtDirective {
    parse_at_checked(body).unwrap_or_default()
}

/// 演出指令自己身上写的排时间信息（`at=` / `hold=` / `track=`）。
/// 幕布的 `hold` 是「合着不动多久」，不是整句的时长，不算在内。
pub fn inline_at(name: &str, perf: &Perf) -> AtDirective {
    if name == "at" || name == "perf" {
        return AtDirective::default();
    }
    let int = |k: &str| {
        perf.params
            .get(k)
            .and_then(|v| v.trim().parse::<f64>().ok())
    };
    AtDirective {
        start: int("at").map(|n| n.max(0.0) as u64),
        hold: if name == "curtain" {
            None
        } else {
            int("hold").map(|n| n.max(1.0) as u64)
        },
        track: int("track").map(|n| n.max(0.0) as u32),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum PerfMark {
    Start {
        name: String,
        background: bool,
        wait_click: bool,
        must_watch: bool,
    },
    End,
    Stop {
        name: String,
    },
}

pub fn parse_perf_mark(body: &str) -> Option<PerfMark> {
    let perf = parse_body(body);
    let flag = |k: &str| {
        matches!(perf.get(k), Some("1") | Some("true") | Some("yes"))
            || matches!(perf.get(k), Some(v) if v == "wait" || v == "on")
    };
    match perf.kind.as_str() {
        "start" | "begin" => Some(PerfMark::Start {
            name: perf.get("name").unwrap_or("").trim().to_string(),
            background: flag("loop") || flag("bg"),
            wait_click: flag("click"),
            must_watch: flag("mustwatch"),
        }),
        "end" => Some(PerfMark::End),
        "stop" => Some(PerfMark::Stop {
            name: perf.get("name").unwrap_or("").trim().to_string(),
        }),
        _ => None,
    }
}
