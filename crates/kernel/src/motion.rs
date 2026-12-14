//! 演出效果解析器与逐帧计算器。
//! 严格对齐回声工坊 Motion.py 的关键字组合语义：
//!   alpha    : replace / delay / cross / black
//!   motion   : static / pass / leap / circular / shake*
//!   direction: up(0) down(180) left(90) right(270) / DG<角度>
//!   scale    : major(0.3) minor(0.12) entire(1.0) / 任意整数像素
//!   cut      : in / out / both
//! 输出的 alpha/position 序列可直接驱动前端 Canvas 补间渲染。
use crate::error::{EfError, EfResult};
use crate::formulas;

#[derive(Debug, Clone, PartialEq)]
pub enum AlphaMode {
    Replace,
    Delay,
    Cross,
    Black,
}
#[derive(Debug, Clone, PartialEq)]
pub enum MotionMode {
    Static,
    Pass,
    Leap,
    Circular,
    Shake(f64),
}
#[derive(Debug, Clone, PartialEq)]
pub enum ScaleMode {
    Named(String),
    Pixels(i64),
}
#[derive(Debug, Clone, PartialEq)]
pub enum CutMode {
    In,
    Out,
    Both,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MotionArgs {
    pub alpha: AlphaMode,
    pub motion: MotionMode,
    pub direction: f64,
    pub scale: ScaleMode,
    pub cut: CutMode,
    pub raw: String,
}

impl Default for MotionArgs {
    fn default() -> Self {
        Self {
            alpha: AlphaMode::Replace,
            motion: MotionMode::Static,
            direction: 0.0,
            scale: ScaleMode::Named("major".into()),
            cut: CutMode::Both,
            raw: String::new(),
        }
    }
}

/// 解析方法名，例如 `black_leap_down_major`、`cross_pass_right_minor_in`、`DG45_shake10`
pub fn parse_method_name(name: &str) -> EfResult<MotionArgs> {
    let mut args = MotionArgs {
        raw: name.to_string(),
        ..Default::default()
    };
    for key in name.split('_') {
        match key {
            "black" => args.alpha = AlphaMode::Black,
            "cross" => args.alpha = AlphaMode::Cross,
            "replace" => args.alpha = AlphaMode::Replace,
            "delay" => args.alpha = AlphaMode::Delay,
            "pass" => args.motion = MotionMode::Pass,
            "leap" => args.motion = MotionMode::Leap,
            "static" => args.motion = MotionMode::Static,
            "circular" => args.motion = MotionMode::Circular,
            "up" => args.direction = 0.0,
            "down" => args.direction = 180.0,
            "left" => args.direction = 90.0,
            "right" => args.direction = 270.0,
            "major" | "minor" | "entire" => args.scale = ScaleMode::Named(key.into()),
            "in" => args.cut = CutMode::In,
            "out" => args.cut = CutMode::Out,
            "both" => args.cut = CutMode::Both,
            _ => {
                if let Some(deg) = key.strip_prefix("DG") {
                    args.direction = deg
                        .parse::<f64>()
                        .map_err(|_| EfError::new("E_MOTION", format!("无效方向: {}", key)))?;
                } else if let Some(amp) = key.strip_prefix("shake") {
                    args.motion = MotionMode::Shake(amp.parse::<f64>().unwrap_or(10.0));
                } else if let Ok(n) = key.parse::<i64>() {
                    args.scale = ScaleMode::Pixels(n);
                } else {
                    return Err(EfError::new("E_MOTION", format!("未知演出关键字: {}", key)));
                }
            }
        }
    }
    Ok(args)
}

pub fn scale_value(s: &ScaleMode) -> f64 {
    match s {
        ScaleMode::Named(n) => match n.as_str() {
            "major" => 0.3,
            "minor" => 0.12,
            "entire" => 1.0,
            _ => 0.3,
        },
        ScaleMode::Pixels(p) => *p as f64,
    }
}

/// 缓动后的 [0,1] 序列。dur=0 返回空。
pub fn ramp(formula: &str, from: f64, to: f64, dur: usize) -> Vec<f64> {
    formulas::sequence(formula, from, to, dur)
}

/// 计算 alpha 序列（0..100）。对齐 MotionMethod.alpha + dynamic()
pub fn alpha_sequence(m: &MotionArgs, formula: &str, total: usize, method_dur: usize) -> Vec<f64> {
    if total == 0 {
        return vec![];
    }
    let md = method_dur.min(total / 2);
    let (cutin, cutout) = match m.cut {
        CutMode::In => (1, 0),
        CutMode::Out => (0, 1),
        CutMode::Both => (1, 1),
    };
    let mut out = vec![100.0; total];
    let base = 255.0 / 255.0; // 归一化到 1
    match m.alpha {
        AlphaMode::Replace => {
            for x in &mut out {
                *x = 100.0;
            }
        }
        AlphaMode::Delay => {
            for i in 0..md.min(total) {
                out[i] = 0.0;
            }
        }
        AlphaMode::Cross | AlphaMode::Black => {
            // 前段淡入：0 -> 100（cutin 控制有无）
            if cutin == 1 {
                let r = ramp(formula, 0.0, base, md);
                for (i, v) in r.iter().enumerate().take(md.min(total)) {
                    out[i] = v * 100.0;
                }
            }
            // 后段淡出：100 -> 0（cutout 控制有无）
            if cutout == 1 && total > md {
                let start = total - md;
                let r = ramp(formula, base, 0.0, md);
                for (i, v) in r.iter().enumerate() {
                    if start + i < total {
                        out[start + i] = v * 100.0;
                    }
                }
            }
        }
    }
    out
}

/// 计算位移序列（相对偏移 dx,dy）。对齐 MotionMethod.position()
pub fn position_sequence(
    m: &MotionArgs,
    formula: &str,
    total: usize,
    method_dur: usize,
    screen_w: f64,
    screen_h: f64,
) -> Vec<(f64, f64)> {
    let mut out = vec![(0.0, 0.0); total];
    let md = method_dur.min(total / 2).max(1);
    let scale = scale_value(&m.scale);
    let rad = m.direction.to_radians();
    let (dx, dy) = (rad.cos(), rad.sin());
    let travel_x = screen_w * scale * dx;
    let travel_y = screen_h * scale * dy;
    match &m.motion {
        MotionMode::Static => {}
        MotionMode::Pass | MotionMode::Leap | MotionMode::Circular => {
            // 入场：从屏幕外移动到 0；出场：从 0 移动到屏幕外
            let (cutin, cutout) = match m.cut {
                CutMode::In => (true, false),
                CutMode::Out => (false, true),
                CutMode::Both => (true, true),
            };
            if cutin {
                let r = ramp(formula, 1.0, 0.0, md);
                for (i, v) in r.iter().enumerate().take(md.min(total)) {
                    out[i] = (travel_x * v, travel_y * v);
                }
            }
            if cutout && total > md {
                let start = total - md;
                let r = ramp(formula, 0.0, 1.0, md);
                for (i, v) in r.iter().enumerate() {
                    if start + i < total {
                        out[start + i] = (travel_x * v, travel_y * v);
                    }
                }
            }
            if m.motion == MotionMode::Leap {
                // leap：中段有抛物线跳跃
                for i in 0..total {
                    let t = i as f64 / total.max(1) as f64;
                    out[i].1 -= (std::f64::consts::PI * t).sin() * screen_h * scale;
                }
            }
            if m.motion == MotionMode::Circular {
                for i in 0..total {
                    let t = i as f64 / total.max(1) as f64 * std::f64::consts::PI * 2.0;
                    out[i].0 += t.cos() * screen_w * scale * 0.1;
                    out[i].1 += t.sin() * screen_h * scale * 0.1;
                }
            }
        }
        MotionMode::Shake(amp) => {
            for i in 0..total {
                let t = i as f64;
                out[i] = ((t * 1.7).sin() * amp, (t * 2.3).cos() * amp);
            }
        }
    }
    out
}

/// 一次性算出某段动画的全部逐帧数据（前端可直接消费）
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct MotionFrame {
    pub frame: usize,
    pub alpha: f64,
    pub dx: f64,
    pub dy: f64,
}

pub fn build_frames(
    name: &str,
    formula: &str,
    total: usize,
    method_dur: usize,
    w: f64,
    h: f64,
) -> EfResult<Vec<MotionFrame>> {
    let m = parse_method_name(name)?;
    let a = alpha_sequence(&m, formula, total, method_dur);
    let p = position_sequence(&m, formula, total, method_dur, w, h);
    Ok((0..total)
        .map(|i| MotionFrame {
            frame: i,
            alpha: a.get(i).copied().unwrap_or(100.0),
            dx: p.get(i).map(|x| x.0).unwrap_or(0.0),
            dy: p.get(i).map(|x| x.1).unwrap_or(0.0),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_keyword_combos() {
        let a = parse_method_name("black_leap_down_major").unwrap();
        assert_eq!(a.alpha, AlphaMode::Black);
        assert_eq!(a.motion, MotionMode::Leap);
        assert_eq!(a.direction, 180.0);
        assert_eq!(scale_value(&a.scale), 0.3);

        let b = parse_method_name("cross_pass_right_minor_in").unwrap();
        assert_eq!(b.alpha, AlphaMode::Cross);
        assert_eq!(b.direction, 270.0);
        assert_eq!(b.cut, CutMode::In);

        let c = parse_method_name("DG45_shake10").unwrap();
        assert_eq!(c.direction, 45.0);
        assert_eq!(c.motion, MotionMode::Shake(10.0));

        let d = parse_method_name("replace_static_200").unwrap();
        assert_eq!(d.scale, ScaleMode::Pixels(200));
    }

    #[test]
    fn alpha_sequence_bounded() {
        for name in [
            "replace",
            "cross",
            "black",
            "delay",
            "black_pass_up",
            "cross_leap_down_major",
        ] {
            let m = parse_method_name(name).unwrap();
            let a = alpha_sequence(&m, "sincurve", 30, 5);
            assert_eq!(a.len(), 30);
            assert!(
                a.iter().all(|v| *v >= -0.01 && *v <= 100.01),
                "{} {:?}",
                name,
                a
            );
        }
    }

    #[test]
    fn frames_complete() {
        let f = build_frames("black_leap_down_major", "linear", 20, 4, 1920.0, 1080.0).unwrap();
        assert_eq!(f.len(), 20);
        assert!(f.iter().all(|x| x.alpha >= 0.0 && x.alpha <= 100.0));
        // leap 中段应有负 dy（跳跃）
        assert!(f.iter().any(|x| x.dy < 0.0), "leap 未产生跳跃位移");
    }
}
