//! `<at>` 排期指令与 `<perf>` 演出段起止/停止标记的解析。
use super::parse::{parse_body, Perf};

// ============================================================================
// <at> 与 <perf> 标记
// ============================================================================

/// `<at>:45,hold=90,track=2`：给下一句指令的排时间信息
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AtDirective {
    /// 开始时间：演出段里从段头算，段外从上一条占时间的指令开头算
    pub start: Option<u64>,
    pub hold: Option<u64>,
    pub track: Option<u32>,
}

pub fn parse_at(body: &str) -> AtDirective {
    let perf = parse_body(body);
    // `<at>:45,hold=90`：头一段就是开始时间；`<at>:at=45,hold=90` / `<at>:hold=90`：头一段是键=值
    let start = if perf.legacy {
        perf.get("at")
            .and_then(|v| v.trim().parse::<f64>().ok())
            .map(|n| n.max(0.0) as u64)
    } else if perf.kind.is_empty() {
        None
    } else {
        perf.kind
            .trim()
            .parse::<f64>()
            .ok()
            .map(|n| n.max(0.0) as u64)
    };
    let int = |k: &str| {
        perf.params
            .get(k)
            .and_then(|v| v.trim().parse::<f64>().ok())
    };
    AtDirective {
        start,
        hold: int("hold").map(|n| n.max(1.0) as u64),
        track: int("track").map(|n| n.max(0.0) as u32),
    }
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
