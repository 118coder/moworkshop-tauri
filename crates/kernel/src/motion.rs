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
    let base = 1.0; // 归一化 alpha 上限（原 255/255）
    match m.alpha {
        AlphaMode::Replace => {
            out.fill(100.0);
        }
        AlphaMode::Delay => {
            out[..md.min(total)].fill(0.0);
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
                for (i, pt) in out.iter_mut().enumerate() {
                    let t = i as f64 / total.max(1) as f64;
                    pt.1 -= (std::f64::consts::PI * t).sin() * screen_h * scale;
                }
            }
            if m.motion == MotionMode::Circular {
                for (i, pt) in out.iter_mut().enumerate() {
                    let t = i as f64 / total.max(1) as f64 * std::f64::consts::PI * 2.0;
                    pt.0 += t.cos() * screen_w * scale * 0.1;
                    pt.1 += t.sin() * screen_h * scale * 0.1;
                }
            }
        }
        MotionMode::Shake(amp) => {
            for (i, pt) in out.iter_mut().enumerate() {
                let t = i as f64;
                *pt = ((t * 1.7).sin() * amp, (t * 2.3).cos() * amp);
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
