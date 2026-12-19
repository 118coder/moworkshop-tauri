//! 7 种缓动曲线，算法与回声工坊 Formulas.py 对齐。
//! 值域保证 [0,1]，dur=0 时不 panic（EchoForge 的加固点）。

pub const NAMES: &[&str] = &["linear", "quadratic", "quadraticR", "sigmoid", "right", "left", "sincurve"];

pub fn is_formula(s: &str) -> bool {
    NAMES.contains(&s)
}

pub fn by_index(index: usize) -> &'static str {
    NAMES.get(index).copied().unwrap_or("linear")
}

/// 输入进度 t∈[0,1]，输出缓动后的进度∈[0,1]
pub fn ease(name: &str, t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    match name {
        "linear" => t,
        "quadratic" => t * t,
        "quadraticR" => 1.0 - (1.0 - t) * (1.0 - t),
        "sigmoid" => normalized_sigmoid_k(5.0 * (2.0 * t - 1.0), 5.0),
        "right" => {
            // Echo Formulas.right: normalized(sigmoid(quadratic(K,-K,dur)))，K=4。
            // quadratic(K,-K,t) = K - 2K*t^2；取负号后进入 sigmoid。
            let k = 4.0;
            normalized_sigmoid(2.0 * k * t * t - k)
        }
        "left" => {
            // Echo Formulas.left: normalized(sigmoid(quadraticR(K,-K,dur)))，K=4。
            // quadraticR(K,-K,t) = K - 2K*(1-(1-t)^2) = K*(4t-2t^2-1)。
            let k = 4.0;
            normalized_sigmoid(k * (4.0 * t - 2.0 * t * t - 1.0))
        }
        "sincurve" => (-(std::f64::consts::PI / 2.0) + t * std::f64::consts::PI).sin() * 0.5 + 0.5,
        _ => t,
    }
}

/// Echo `normalized(1/(1+exp(...)))` 的解析形式：sigmoid 的端点为 sigmoid(-K)/sigmoid(K)。
/// `logit` 是进入 sigmoid 前的自变量；K 仅用于端点归一（对 right/left 同样是 4）。
fn normalized_sigmoid(logit: f64) -> f64 {
    normalized_sigmoid_k(logit, 4.0)
}

fn normalized_sigmoid_k(logit: f64, k: f64) -> f64 {
    let x = 1.0 / (1.0 + (-logit).exp());
    let hi = 1.0 / (1.0 + (-k).exp());
    let lo = 1.0 / (1.0 + k.exp());
    ((x - lo) / (hi - lo)).clamp(0.0, 1.0)
}

/// 只取指定帧，拖动、回放、出片不必构建整条序列。空过渡视为已完成。
pub fn sample(name: &str, begin: f64, end: f64, dur: usize, index: usize) -> f64 {
    match dur {
        0 => end,
        // Echo 的 normalized 在单帧序列上取终点，其他公式取起点。
        1 if matches!(name, "sigmoid" | "right" | "left" | "sincurve") => end,
        1 => begin,
        _ => begin + (end - begin) * ease(name, index.min(dur - 1) as f64 / (dur - 1) as f64),
    }
}

pub fn sequence(name: &str, begin: f64, end: f64, dur: usize) -> Vec<f64> {
    (0..dur).map(|i| sample(name, begin, end, dur, i)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_formulas_bounded() {
        for f in [
            "linear",
            "quadratic",
            "quadraticR",
            "sigmoid",
            "right",
            "left",
            "sincurve",
        ] {
            for d in [0usize, 1, 2, 30] {
                for v in sequence(f, 0.0, 100.0, d) {
                    assert!((-1e-9..=100.0 + 1e-9).contains(&v), "{} {}", f, v);
                }
            }
        }
    }
    #[test]
    fn endpoints() {
        assert!((ease("linear", 0.0) - 0.0).abs() < 1e-9);
        assert!((ease("linear", 1.0) - 1.0).abs() < 1e-9);
        assert!((ease("sincurve", 0.0) - 0.0).abs() < 1e-9);
        assert!((ease("sincurve", 1.0) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn right_left_match_echo_formulas() {
        // 值由 Echo Formulas.py（numpy）按同等区间生成。
        let cases = [
            ("right", 0.25, 0.01174864809197058),
            ("right", 0.5, 0.1049935854035065),
            ("right", 0.75, 0.6270288669461341),
            ("left", 0.25, 0.37297113305386587),
            ("left", 0.5, 0.8950064145964933),
            ("left", 0.75, 0.9882513519080294),
        ];
        for (name, t, want) in cases {
            let got = ease(name, t);
            assert!((got - want).abs() < 1e-9, "{name} t={t}: {got} != {want}");
        }
    }
}
