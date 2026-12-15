//! 7 种缓动曲线，算法与回声工坊 Formulas.py 对齐。
//! 值域保证 [0,1]，dur=0 时不 panic（EchoForge 的加固点）。

pub fn is_formula(s: &str) -> bool {
    matches!(
        s,
        "linear" | "quadratic" | "quadraticR" | "sigmoid" | "right" | "left" | "sincurve"
    )
}

/// 输入进度 t∈[0,1]，输出缓动后的进度∈[0,1]
pub fn ease(name: &str, t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    match name {
        "linear" => t,
        "quadratic" => t * t,
        "quadraticR" => 1.0 - (1.0 - t) * (1.0 - t),
        "sigmoid" => {
            let k = 5.0;
            let v = 1.0 / (1.0 + (-k * (2.0 * t - 1.0)).exp());
            normalize_sigmoid(v)
        }
        "right" => {
            let k = 4.0;
            let q = k - 2.0 * k * (t.sqrt());
            let v = 1.0 / (1.0 + q.exp());
            normalize_sigmoid(v)
        }
        "left" => {
            let k = 4.0;
            let q = k - 2.0 * k * (1.0 - t).sqrt();
            let v = 1.0 / (1.0 + q.exp());
            1.0 - normalize_sigmoid(v)
        }
        "sincurve" => (-(std::f64::consts::PI / 2.0) + t * std::f64::consts::PI).sin() * 0.5 + 0.5,
        _ => t,
    }
}

fn normalize_sigmoid(x: f64) -> f64 {
    // 与 numpy normalized() 等价：按 0..1 区间归一化
    // 这里用解析式避免依赖整段序列：sigmoid(2K) 的端点
    const K: f64 = 5.0;
    let hi = 1.0 / (1.0 + (-K).exp());
    let lo = 1.0 / (1.0 + K.exp());
    ((x - lo) / (hi - lo)).clamp(0.0, 1.0)
}

/// 生成 dur 帧的插值序列（begin..end），dur=0 返回空 vec，dur=1 返回 [begin]
pub fn sequence(name: &str, begin: f64, end: f64, dur: usize) -> Vec<f64> {
    if dur == 0 {
        return vec![];
    }
    if dur == 1 {
        return vec![begin];
    }
    (0..dur)
        .map(|i| begin + (end - begin) * ease(name, i as f64 / (dur - 1) as f64))
        .collect()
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
}
