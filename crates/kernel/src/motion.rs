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
use crate::model::{MediaObject, Project};
use std::collections::BTreeMap;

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
            "shake" => args.motion = MotionMode::Shake(1.0),
            _ => {
                if let Some(deg) = key.strip_prefix("DG") {
                    args.direction = deg
                        .parse::<f64>()
                        .map_err(|_| EfError::new("E_MOTION", format!("无效方向: {}", key)))?;
                } else if let Some(circle) = key.strip_prefix("shake") {
                    // Echo Motion.py: f = int(circle_digit)/10；空或非法为 1。
                    let f = if circle.is_empty() {
                        1.0
                    } else {
                        circle
                            .parse::<i64>()
                            .map(|v| v as f64 / 10.0)
                            .unwrap_or(1.0)
                    };
                    args.motion = MotionMode::Shake(f);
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

/// Echo `MotionMethod.dynamic(scale, duration, balance, cut, enable)`。
fn echo_dynamic(
    scale: f64,
    duration: usize,
    balance: f64,
    cut: i32,
    enable: bool,
    formula: &str,
) -> Vec<f64> {
    if enable {
        if f64::from(cut) == balance {
            ramp(formula, 0.0, scale, duration)
        } else {
            ramp(formula, scale, 0.0, duration)
        }
    } else {
        vec![scale * balance; duration]
    }
}

fn cut_flags(cut: &CutMode) -> (i32, i32) {
    match cut {
        CutMode::In => (1, 0),
        CutMode::Out => (0, 1),
        CutMode::Both => (1, 1),
    }
}

/// 透明度随机取帧。尾段先判定，保持原序列在短于两段过渡时裁剪入场的语义。
pub fn alpha_at(
    mode: &AlphaMode, cut: &CutMode, formula: &str, total: usize, dur: usize, frame: usize,
) -> f64 {
    if total == 0 || dur == 0 { return 1.0; }
    let frame = frame.min(total - 1);
    match mode {
        AlphaMode::Replace => 1.0,
        AlphaMode::Delay => if frame < dur { 0.0 } else { 1.0 },
        AlphaMode::Cross | AlphaMode::Black => {
            let out_start = total.saturating_sub(dur);
            if frame >= out_start {
                if *cut == CutMode::In { 1.0 } else {
                    formulas::sample(formula, 1.0, 0.0, dur, frame - out_start)
                }
            } else if frame < dur && *cut != CutMode::Out {
                formulas::sample(formula, 0.0, 1.0, dur, frame)
            } else { 1.0 }
        }
    }
}

pub fn alpha_sequence(
    m: &MotionArgs,
    formula: &str,
    total: usize,
    method_dur: usize,
    media_alpha: f64,
) -> Vec<f64> {
    (0..total).map(|i| media_alpha * alpha_at(&m.alpha, &m.cut, formula, total, method_dur, i)).collect()
}

fn shake_eff(scale: f64, duration: usize, f: f64, enable: bool) -> Vec<f64> {
    if !enable {
        return vec![0.0; duration];
    }
    let xs = formulas::sequence("linear", 0.0, 10.0, duration);
    xs.into_iter()
        .map(|x| scale * (-0.5 * x).exp() * (f * 2.0 * std::f64::consts::PI * x).sin())
        .collect()
}

/// 计算位移序列（相对偏移 dx,dy）。逐项对齐回声 MotionMethod.motion。
pub fn position_sequence(
    m: &MotionArgs,
    formula: &str,
    total: usize,
    method_dur: usize,
    screen_w: f64,
    screen_h: f64,
) -> Vec<(f64, f64)> {
    let mut out = vec![(0.0, 0.0); total];
    let md = method_dur;
    if matches!(m.motion, MotionMode::Static) {
        return out;
    }
    let theta = m.direction.to_radians();
    let scale_value = match &m.scale {
        ScaleMode::Named(n) => {
            let dic = match n.as_str() {
                "major" => 0.3,
                "minor" => 0.12,
                "entire" => 1.0,
                _ => 0.3,
            };
            ((theta.cos() * screen_h).powi(2) + (theta.sin() * screen_w).powi(2)).sqrt() * dic
        }
        ScaleMode::Pixels(p) => *p as f64,
    };
    let sx = scale_value * theta.sin();
    let sy = scale_value * theta.cos();
    let (cutin, cutout) = cut_flags(&m.cut);
    match &m.motion {
        MotionMode::Static => {}
        MotionMode::Pass | MotionMode::Leap => {
            let enter_sx = sx;
            let enter_sy = sy;
            let exit_sx = if matches!(m.motion, MotionMode::Pass) {
                -sx
            } else {
                sx
            };
            let exit_sy = if matches!(m.motion, MotionMode::Pass) {
                -sy
            } else {
                sy
            };
            let x_in = echo_dynamic(enter_sx, md, 0.0, 1, cutin != 0, formula);
            let y_in = echo_dynamic(enter_sy, md, 0.0, 1, cutin != 0, formula);
            let x_out = echo_dynamic(exit_sx, md, 0.0, 0, cutout != 0, formula);
            let y_out = echo_dynamic(exit_sy, md, 0.0, 0, cutout != 0, formula);
            let mut x = x_in;
            x.resize(total.saturating_sub(md), 0.0);
            x.extend(x_out);
            x.truncate(total);
            let mut y = y_in;
            y.resize(total.saturating_sub(md), 0.0);
            y.extend(y_out);
            y.truncate(total);
            for (i, pt) in out.iter_mut().enumerate() {
                *pt = (
                    x.get(i).copied().unwrap_or(0.0),
                    y.get(i).copied().unwrap_or(0.0),
                );
            }
        }
        MotionMode::Circular => {
            if md == 0 {
                return out;
            }
            let seq = formulas::sequence(formula, -theta, 2.0 * std::f64::consts::PI - theta, md);
            for (i, pt) in out.iter_mut().enumerate() {
                let a = seq[i % md];
                *pt = (a.sin() * scale_value, -a.cos() * scale_value);
            }
        }
        MotionMode::Shake(f) => {
            let x_in = shake_eff(sx, md, *f, cutin != 0);
            let y_in = shake_eff(sy, md, *f, cutin != 0);
            let x_out = shake_eff(sx, md, *f, cutout != 0);
            let y_out = shake_eff(sy, md, *f, cutout != 0);
            let mut x = x_in;
            x.resize(total.saturating_sub(md), 0.0);
            x.extend(x_out);
            x.truncate(total);
            let mut y = y_in;
            y.resize(total.saturating_sub(md), 0.0);
            y.extend(y_out);
            y.truncate(total);
            for (i, pt) in out.iter_mut().enumerate() {
                *pt = (
                    x.get(i).copied().unwrap_or(0.0),
                    y.get(i).copied().unwrap_or(0.0),
                );
            }
        }
    }
    out
}

/// Echo `MotionMethod.cross_check(last)`：两句对白的切换方法能否做交叉溶解。
/// 条件：前后 alpha 都是 `cross`、时长相等且 >0、本句切入有效、前句切出有效、
/// 前后都不是实验性的 `circular` 运动。
pub fn cross_check(this: &MotionArgs, last: Option<&MotionArgs>, this_dur: u64, last_dur: u64) -> bool {
    let Some(last) = last else { return false };
    if this.alpha != AlphaMode::Cross || last.alpha != AlphaMode::Cross {
        return false;
    }
    if this_dur != last_dur || this_dur == 0 {
        return false;
    }
    if !cut_in_enabled(&this.cut) || !cut_out_enabled(&last.cut) {
        return false;
    }
    if matches!(this.motion, MotionMode::Circular) || matches!(last.motion, MotionMode::Circular) {
        return false;
    }
    true
}

fn cut_in_enabled(cut: &CutMode) -> bool {
    !matches!(cut, CutMode::Out)
}

fn cut_out_enabled(cut: &CutMode) -> bool {
    !matches!(cut, CutMode::In)
}

/// Echo `MotionMethod.cross_mark(self_in, last_out)`：
/// 前半段 `last_out[i] -> self_in[i]`，后半段 `self_in[i] <- last_out[i]`。
/// 只保留 Echo 原版的 `" -> "` / `" <- "` 文本标记方向，长度为目标半宽的两倍。
pub fn cross_mark(self_in: &[String], last_out: &[String], dur: usize) -> Vec<String> {
    let mut out = Vec::with_capacity(dur * 2);
    for i in 0..dur {
        let old = last_out.get(i).map(String::as_str).unwrap_or("");
        let new = self_in.get(i).map(String::as_str).unwrap_or("");
        out.push(format!("{old} -> {new}"));
    }
    for i in dur..dur * 2 {
        let new = self_in.get(i).map(String::as_str).unwrap_or("");
        let old = last_out.get(i).map(String::as_str).unwrap_or("");
        out.push(format!("{new} <- {old}"));
    }
    out
}

/// Echo `MotionMethod.cross_alpha(last, self_alpha, last_alpha)` 的带标记字符串结果。
pub fn cross_alpha(
    this: &MotionArgs,
    last: &MotionArgs,
    formula_this: &str,
    formula_last: &str,
    this_alpha: f64,
    last_alpha: f64,
    dur: usize,
) -> Vec<String> {
    let n = dur * 2;
    // Echo: self.dynamic(1, method_dur*2, 1, 1, 1) -> formula(0, 1, 2*dur)
    let this_seq = formulas::sequence(formula_this, 0.0, 1.0, n);
    // Echo: last.dynamic(1, last.method_dur*2, 1, 0, 1) -> formula(1, 0, 2*dur)
    let last_seq = formulas::sequence(formula_last, 1.0, 0.0, n);
    let self_in: Vec<String> = this_seq
        .into_iter()
        .map(|v| format!("{}", v * this_alpha))
        .collect();
    let last_out: Vec<String> = last_seq
        .into_iter()
        .map(|v| format!("{}", v * last_alpha))
        .collect();
    let _ = (this, last);
    cross_mark(&self_in, &last_out, dur)
}

/// Echo `MotionMethod.cross_motion(last)` 的带标记字符串结果。
/// 本句 `motion(dur*4, dur*2)[:dur*2]` 与前句 `motion(last_dur*4, last_dur*2)[last_dur*2:]`。
pub fn cross_motion(
    this: &MotionArgs,
    last: &MotionArgs,
    formula_this: &str,
    formula_last: &str,
    dur: usize,
    screen_w: f64,
    screen_h: f64,
) -> Vec<String> {
    let half = dur * 2;
    let total = dur * 4;
    let fmt = |pt: (f64, f64)| {
        format!(
            "({},{})",
            pt.0.trunc() as i64,
            pt.1.trunc() as i64
        )
    };
    let this_pts = position_sequence(this, formula_this, total, half, screen_w, screen_h);
    let last_pts = position_sequence(last, formula_last, total, half, screen_w, screen_h);
    let self_in: Vec<String> = (0..half)
        .map(|i| fmt(this_pts.get(i).copied().unwrap_or((0.0, 0.0))))
        .collect();
    let last_out: Vec<String> = (0..half)
        .map(|i| fmt(last_pts.get(half + i).copied().unwrap_or((0.0, 0.0))))
        .collect();
    cross_mark(&self_in, &last_out, dur)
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
    let a = alpha_sequence(&m, formula, total, method_dur, 100.0);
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

/// 解析 `Name[r,c]` 下标引用。
pub fn parse_subscript(s: &str) -> Option<(&str, i64, i64)> {
    let s = s.trim();
    let lb = s.find('[')?;
    let rb = s.rfind(']')?;
    if rb <= lb {
        return None;
    }
    let name = s[..lb].trim().trim_start_matches('$');
    let inner = s[lb + 1..rb].trim();
    let (a, b) = inner.split_once(',')?;
    let r = a.trim().parse::<i64>().ok()?;
    let c = b.trim().parse::<i64>().ok()?;
    Some((name, r, c))
}

/// 按 `PosGrid.make_grid()` 计算 `[i, j]` 像素坐标：`mgrid[x1:x2:(x2-x1)/x_step, y1:y2:(y2-y1)/y_step].astype(int)`。
pub fn resolve_pos_grid(grid: &MediaObject, col_i: i64, row_j: i64) -> Option<(f64, f64)> {
    let (x1, y1) = grid.pair("pos")?;
    let (x2, y2) = grid.pair("end")?;
    let x_step = grid.f("x_step").unwrap_or(1.0).max(1.0);
    let y_step = grid.f("y_step").unwrap_or(1.0).max(1.0);
    let max_i = (x_step as i64).saturating_sub(1).max(0);
    let max_j = (y_step as i64).saturating_sub(1).max(0);
    let i = col_i.clamp(0, max_i) as f64;
    let j = row_j.clamp(0, max_j) as f64;
    let x = (x1 + i * (x2 - x1) / x_step) as i64 as f64;
    let y = (y1 + j * (y2 - y1) / y_step) as i64 as f64;
    Some((x, y))
}

/// 解析 MediaObject 或 JSON 值中的坐标（支持 `[x,y]`、`$Pos`、`PosGrid[i,j]`、已 `<move>` 的 `FreePos`、`BezierCurve` 起点）。
pub fn resolve_value_pos(
    project: &Project,
    val: &serde_json::Value,
    moved: Option<&BTreeMap<String, (f64, f64)>>,
) -> Option<(f64, f64)> {
    match val {
        serde_json::Value::Array(arr) => {
            Some((arr.first()?.as_f64()?, arr.get(1)?.as_f64()?))
        }
        serde_json::Value::String(s) => {
            if let Some((grid_name, r, c)) = parse_subscript(s) {
                let g = project
                    .media
                    .iter()
                    .find(|m| m.name == grid_name && m.media_type == "PosGrid")?;
                return resolve_pos_grid(g, r, c);
            }
            let raw_name = s.trim().trim_start_matches('$');
            if let Some(pt) = moved.and_then(|m| m.get(raw_name)) {
                return Some(*pt);
            }
            let target = project.media.iter().find(|m| m.name == raw_name)?;
            resolve_media_pos(project, target, moved)
        }
        _ => None,
    }
}

/// 解析媒体对象（`Pos`/`FreePos`/subscript/`BezierCurve`）的位置坐标。
pub fn resolve_media_pos(
    project: &Project,
    media: &MediaObject,
    moved: Option<&BTreeMap<String, (f64, f64)>>,
) -> Option<(f64, f64)> {
    if let Some(pt) = moved.and_then(|m| m.get(&media.name)) {
        return Some(*pt);
    }
    if media.s("type") == Some("subscript") {
        if let (Some(obj), Some(idx)) = (
            media.s("object"),
            media.args.get("index").and_then(|v| v.as_array()),
        ) {
            let target = obj.trim_start_matches('$');
            let r = idx.first()?.as_i64()?;
            let c = idx.get(1)?.as_i64()?;
            if let Some(g) = project
                .media
                .iter()
                .find(|m| m.name == target && m.media_type == "PosGrid")
            {
                return resolve_pos_grid(g, r, c);
            }
        }
    }
    if let Some(pos) = media.pos() {
        return Some(pos);
    }
    media
        .args
        .get("pos")
        .or_else(|| media.args.get("position"))
        .and_then(|v| resolve_value_pos(project, v, moved))
}

fn cubic_bezier_pt(
    p0: (f64, f64),
    p1: (f64, f64),
    p2: (f64, f64),
    p3: (f64, f64),
    t: f64,
) -> (i64, i64) {
    let t = t.clamp(0.0, 1.0);
    let u = 1.0 - t;
    let b0 = u * u * u;
    let b1 = 3.0 * t * u * u;
    let b2 = 3.0 * t * t * u;
    let b3 = t * t * t;
    let x = b0 * p0.0 + b1 * p1.0 + b2 * p2.0 + b3 * p3.0;
    let y = b0 * p0.1 + b1 * p1.1 + b2 * p2.1 + b3 * p3.1;
    (x as i64, y as i64)
}

/// 按 `FreePos.BezierCurve.make_curve()` 计算完整逐帧坐标点表（起点 + 每段按 `frame_point` 和 `speed_formula` 采样）。
pub fn evaluate_bezier_curve(
    project: &Project,
    curve: &MediaObject,
    moved: Option<&BTreeMap<String, (f64, f64)>>,
) -> Option<Vec<(i64, i64)>> {
    if curve.media_type != "BezierCurve" {
        return None;
    }
    let start = curve
        .args
        .get("pos")
        .or_else(|| curve.args.get("position"))
        .and_then(|v| resolve_value_pos(project, v, moved))?;
    let raw_anchors = curve.args.get("anchor")?.as_array()?;
    let wrapped_single;
    let anchors: &[serde_json::Value] =
        if raw_anchors.len() == 2 && raw_anchors[0].is_number() && raw_anchors[1].is_number() {
            wrapped_single = [serde_json::Value::Array(raw_anchors.clone())];
            &wrapped_single
        } else {
            raw_anchors.as_slice()
        };
    if anchors.is_empty() {
        return Some(vec![(start.0 as i64, start.1 as i64)]);
    }
    let ctrl_l = curve
        .args
        .get("control_left")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let ctrl_r = curve
        .args
        .get("control_right")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let frame_pts = curve
        .args
        .get("frame_point")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let single_fm = curve
        .args
        .get("speed_formula")
        .and_then(|v| v.as_str())
        .map(|s| vec![serde_json::Value::String(s.to_string())]);
    let speed_formulas = curve
        .args
        .get("speed_formula")
        .and_then(|v| v.as_array())
        .or(single_fm.as_ref())
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut all_dots = vec![(start.0 as i64, start.1 as i64)];
    let mut prev_anchor = start;
    let mut prev_fp: i64 = 0;

    for (i, a_val) in anchors.iter().enumerate() {
        let p0 = prev_anchor;
        let p3 = resolve_value_pos(project, a_val, moved)?;
        let fallback_fp = frame_pts
            .last()
            .and_then(|v| v.as_i64())
            .unwrap_or(30)
            .max(1);
        let fallback_fm = speed_formulas
            .last()
            .and_then(|v| v.as_str())
            .unwrap_or("linear");

        let (p1, p2, fp, formula) = match (
            ctrl_l
                .get(i)
                .and_then(|v| resolve_value_pos(project, v, moved)),
            ctrl_r
                .get(i)
                .and_then(|v| resolve_value_pos(project, v, moved)),
            frame_pts.get(i).and_then(|v| v.as_i64()),
            speed_formulas.get(i).and_then(|v| v.as_str()),
        ) {
            (Some(cl), Some(cr), Some(f), Some(fm)) => (
                (p0.0 + cl.0, p0.1 + cl.1),
                (p3.0 + cr.0, p3.1 + cr.1),
                f,
                fm,
            ),
            _ => (p0, p3, fallback_fp, fallback_fm),
        };
        let seg_len = if i == 0 { fp } else { fp - prev_fp }.max(1) as usize;
        let ts = formulas::sequence(formula, 0.0, 1.0, seg_len + 1);
        for &t in ts.iter().skip(1) {
            all_dots.push(cubic_bezier_pt(p0, p1, p2, p3, t));
        }
        prev_anchor = p3;
        prev_fp = fp;
    }
    Some(all_dots)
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
        assert_eq!(c.motion, MotionMode::Shake(1.0));

        let d = parse_method_name("replace_static_200").unwrap();
        assert_eq!(d.scale, ScaleMode::Pixels(200));
    }

    #[test]
    fn alpha_frame_edges_and_overlap() {
        let seq = |method: &str, formula, total, dur| {
            alpha_sequence(&parse_method_name(method).unwrap(), formula, total, dur, 80.0)
        };
        assert_eq!(seq("cross", "linear", 7, 3), [0.,40.,80.,80.,80.,40.,0.]);
        assert_eq!(seq("cross_in", "linear", 4, 3), [0.,80.,80.,80.]);
        assert_eq!(seq("black_out", "linear", 3, 5), [80.,60.,40.]);
        assert_eq!(seq("delay", "linear", 3, 2), [0.,0.,80.]);
        assert_eq!(seq("cross", "right", 3, 1), [80.,80.,0.]);
        assert_eq!(seq("cross", "quadratic", 3, 1), [0.,80.,80.]);
        assert_eq!(seq("black", "linear", 2, 0), [80.,80.]);
        assert!(seq("black", "linear", 0, 1).is_empty());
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
            let a = alpha_sequence(&m, "sincurve", 30, 5, 100.0);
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
    fn frames_match_echo_motion_semantics() {
        // black_leap_down_major, linear, total=20, method_dur=4：
        // down=180° 的位移在 y 轴（Echo D1=sinθ*scale, D2=cosθ*scale，y 分量 cosθ=-1）。
        // leap 从同侧进入/退出（±324），中段无抛物线跳跃；alpha 前后各 4 帧淡入淡出。
        let f = build_frames("black_leap_down_major", "linear", 20, 4, 1920.0, 1080.0).unwrap();
        assert_eq!(f.len(), 20);
        assert!((f[0].dy + 324.0).abs() < 1e-6, "entry dy={}", f[0].dy);
        assert!(f[0].dx.abs() < 1e-6, "down 方向不应有 x 位移");
        assert!((f[19].dy + 324.0).abs() < 1e-6, "exit dy={}", f[19].dy);
        assert_eq!(f[10].dy, 0.0, "leap 中段保持静止，不额外弹跳");
        assert!((f[0].alpha - 0.0).abs() < 1e-9);
        assert!((f[4].alpha - 100.0).abs() < 1e-9);
        assert!((f[19].alpha - 0.0).abs() < 1e-9);
    }

    #[test]
    fn pass_exits_opposite_side_and_circular_uses_formula() {
        // pass/up（θ=0）：x 分量 0，y 从 +324 进入 0，再从 0 退到 -324。
        let f = build_frames("cross_pass_up_major", "linear", 20, 4, 1920.0, 1080.0).unwrap();
        assert!((f[0].dy - 324.0).abs() < 1e-6, "pass entry dy={}", f[0].dy);
        assert!((f[19].dy + 324.0).abs() < 1e-6, "pass exit dy={}", f[19].dy);
        assert!(f[0].dx.abs() < 1e-6);
        // circular 每帧都在圆周上（半径=scale_value，直线公式首帧角度 -θ）。
        let c = build_frames("replace_circular_up_major", "linear", 12, 6, 1920.0, 1080.0).unwrap();
        assert!((c[0].dx.abs()) < 1e-6);
        assert!((c[0].dy + 324.0).abs() < 1e-6, "circular first dy={}", c[0].dy);
    }

    #[test]
    fn cross_methods_match_echo_motion_semantics() {
        let cross = parse_method_name("cross").unwrap();
        let cross_in = parse_method_name("cross_in").unwrap();
        let cross_out = parse_method_name("cross_out").unwrap();
        let black = parse_method_name("black").unwrap();
        let circular = parse_method_name("cross_circular").unwrap();
        assert!(cross_check(&cross, Some(&cross), 10, 10));
        assert!(!cross_check(&cross, None, 10, 10));
        assert!(!cross_check(&cross, Some(&cross), 10, 12));
        assert!(!cross_check(&cross, Some(&cross), 0, 0));
        // 本句需要 cutin（in/both），前句需要 cutout（out/both）
        assert!(!cross_check(&cross, Some(&cross_in), 10, 10));
        assert!(cross_check(&cross_in, Some(&cross), 10, 10));
        assert!(!cross_check(&cross_out, Some(&cross), 10, 10));
        assert!(cross_check(&cross, Some(&cross_out), 10, 10));
        assert!(!cross_check(&black, Some(&cross), 10, 10));
        assert!(!cross_check(&cross, Some(&black), 10, 10));
        assert!(!cross_check(&circular, Some(&cross), 10, 10));
        assert!(!cross_check(&cross, Some(&circular), 10, 10));

        let self_in = vec!["new0".to_string(), "new1".into(), "new2".into(), "new3".into()];
        let last_out = vec!["old0".to_string(), "old1".into(), "old2".into(), "old3".into()];
        assert_eq!(
            cross_mark(&self_in, &last_out, 2),
            vec![
                "old0 -> new0".to_string(),
                "old1 -> new1".into(),
                "new2 <- old2".into(),
                "new3 <- old3".into(),
            ]
        );

        let marks = cross_alpha(&cross, &cross, "linear", "linear", 100.0, 100.0, 2);
        assert_eq!(marks.len(), 4);
        assert!(marks[0].contains(" -> "));
        assert!(marks[1].contains(" -> "));
        assert!(marks[2].contains(" <- "));
        assert!(marks[3].contains(" <- "));
        let side = |s: &str, left: bool| -> f64 {
            s.split(if s.contains(" -> ") { " -> " } else { " <- " })
                .nth(if left { 0 } else { 1 })
                .unwrap()
                .trim()
                .parse()
                .unwrap()
        };
        // cross_mark(last_out, self_in)：左半行 0 是旧 alpha=100 -> 新 alpha=0
        let first = &marks[0];
        assert!((side(first, true) - 100.0).abs() < 1e-6, "{first}");
        assert!((side(first, false) - 0.0).abs() < 1e-6, "{first}");
        let last = marks.last().unwrap();
        assert!((side(last, true) - 100.0).abs() < 1e-6, "{last}");
        assert!((side(last, false) - 0.0).abs() < 1e-6, "{last}");

        let motion_marks = cross_motion(
            &parse_method_name("cross_pass_up_major").unwrap(),
            &parse_method_name("cross_pass_up_major").unwrap(),
            "linear",
            "linear",
            2,
            1920.0,
            1080.0,
        );
        assert_eq!(motion_marks.len(), 4);
        assert!(motion_marks[0].contains(" -> "));
        assert!(motion_marks[1].contains(" -> "));
        assert!(motion_marks[2].contains(" <- "));
        assert!(motion_marks[3].contains(" <- "));
        assert!(motion_marks.iter().all(|s| s.contains("(") && s.contains(",")));
    }

    #[test]
    fn pos_grid_and_bezier_curve_evaluate() {
        use crate::model::{
            CharacterTable, Config, Overrides, Project, ProjectMeta, ProjectSource,
        };
        let media = crate::media::parse_media_def(
            "G = PosGrid(pos=(100,200),end=(500,600),x_step=4,y_step=2)\n\
             C = BezierCurve(pos=(0,0),anchor=[(100,50)],control_left=[(20,0)],control_right=[(-20,0)],frame_point=[5],speed_formula='linear')\n\
             F = FreePos(pos=G[2,1])",
        )
        .unwrap();
        let p = Project {
            meta: ProjectMeta::default(),
            config: Config::default(),
            media: media.clone(),
            characters: CharacterTable::default(),
            script: vec![],
            source: ProjectSource::default(),
            overrides: Overrides::default(),
            portraits: std::collections::BTreeMap::new(),
        };
        assert_eq!(resolve_pos_grid(&media[0], 2, 1), Some((300.0, 400.0)));
        assert_eq!(resolve_media_pos(&p, &media[2], None), Some((300.0, 400.0)));
        let pts = evaluate_bezier_curve(&p, &media[1], None).unwrap();
        assert_eq!(pts.len(), 6);
        assert_eq!(pts.first(), Some(&(0, 0)));
        assert_eq!(pts.last(), Some(&(100, 50)));
    }
}
