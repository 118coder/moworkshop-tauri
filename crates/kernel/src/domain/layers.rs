//! 图层/zorder 纯领域规则：回声工坊默认层序、动态/常驻槽位上限与解析。
//!
//! 本模块只依赖标准库，不引用 serde、HTTP 或渲染设施；内核编译、导出、
//! 服务端与前端共享同一份规则真值。公共路径由 `crate::model` 重导出保持稳定。

/// 回声工坊 `ProjConfig.py` 的默认图层顺序（从下到上）：
/// `BG2,BG1,Am3,Am2,Am1,AmS,Bb,BbS`。
/// 内核、服务、RGPJ 导入导出与前端共用这一份基准，不再各自维护。
pub const ECHO_DEFAULT_ZORDER: &[&str] = &[
    "BG2", "BG1", "Am3", "Am2", "Am1", "AmS", "Bb", "BbS",
];

/// 回声默认 `Zorder` 的独立副本。
pub fn echo_default_zorder() -> Vec<String> {
    ECHO_DEFAULT_ZORDER.iter().map(|s| (*s).to_string()).collect()
}

/// 一行对话最多同时出场的角色数：`Am1` … `Am10`。
pub const MAX_DYNAMIC_CHARACTERS: usize = 10;
/// 同时常驻的立绘 / 气泡上限：`AmS1` … `AmS8`、`BbS1` … `BbS8`。
pub const MAX_PERSISTENT_SPRITES: usize = 8;
pub const MAX_PERSISTENT_BUBBLES: usize = 8;

/// 动态立绘槽位：`Am1` … `Am10` -> Some(1..=10)。`AmS` 不属于动态立绘。
pub fn dynamic_actor_layer(layer: &str) -> Option<usize> {
    let n: usize = layer.strip_prefix("Am")?.parse().ok()?;
    (1..=MAX_DYNAMIC_CHARACTERS).contains(&n).then_some(n)
}

/// 常驻立绘槽位：`AmS`（兼容旧单槽，等同 `AmS1`）与 `AmS1` … `AmS8` -> Some(1..=8)。
pub fn persistent_actor_layer(layer: &str) -> Option<usize> {
    if layer == "AmS" {
        return Some(1);
    }
    let n: usize = layer.strip_prefix("AmS")?.parse().ok()?;
    (1..=MAX_PERSISTENT_SPRITES).contains(&n).then_some(n)
}

/// 常驻气泡槽位：`BbS`（兼容旧单槽，等同 `BbS1`）与 `BbS1` … `BbS8` -> Some(1..=8)。
pub fn persistent_bubble_layer(layer: &str) -> Option<usize> {
    if layer == "BbS" {
        return Some(1);
    }
    let n: usize = layer.strip_prefix("BbS")?.parse().ok()?;
    (1..=MAX_PERSISTENT_BUBBLES).contains(&n).then_some(n)
}

/// 清洗并归一 `zorder`：空白项丢弃，缺失/全空回退回声默认。
/// 显式写出的自定义顺序（包括「背景→气泡→立绘」）原样保留。
pub fn normalize_zorder(zorder: &[String]) -> Vec<String> {
    let cleaned: Vec<String> = zorder
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if cleaned.is_empty() {
        echo_default_zorder()
    } else {
        cleaned
    }
}

/// 实际参与绘制的图层顺序：在回声默认/自定义 zorder 上扩展新槽位。
///
/// - 只要 zorder 写入了任一动态立绘槽位（`Am1`…`Am10`），就把未显式写出的
///   `Am4`…`Am10` 补在第一个动态槽位之前（更靠下），让旧工程的默认 8 层顺序
///   无需手工修改也能画出第 4–10 个同屏角色；
/// - 旧的 `AmS` / `BbS` 分别展开成 `AmS1`…`AmS8`、`BbS1`…`BbS8`；若已经显式
///   写出带编号的 `AmS1`… / `BbS1`…，则 `AmS` / `BbS` 只作为第 1 槽别名。
///
/// 前端 `MW.EchoOrder.stagePhases` 与 Premiere XML 发轨共用同一规则。
pub fn effective_zorder(zorder: &[String]) -> Vec<String> {
    let base = normalize_zorder(zorder);
    let explicit_ams = base
        .iter()
        .any(|l| persistent_actor_layer(l).is_some() && l != "AmS");
    let explicit_bbs = base
        .iter()
        .any(|l| persistent_bubble_layer(l).is_some() && l != "BbS");
    let explicit_dynamic: std::collections::BTreeSet<usize> = base
        .iter()
        .filter_map(|l| dynamic_actor_layer(l))
        .collect();
    let any_dynamic = !explicit_dynamic.is_empty();
    let mut out: Vec<String> = Vec::new();
    let mut pushed_extra_dynamic = false;
    let push = |layer: &str, out: &mut Vec<String>| {
        if !out.iter().any(|x| x == layer) {
            out.push(layer.to_string());
        }
    };
    for layer in &base {
        if any_dynamic
            && !pushed_extra_dynamic
            && dynamic_actor_layer(layer).is_some()
        {
            for n in (4..=MAX_DYNAMIC_CHARACTERS).rev() {
                if !explicit_dynamic.contains(&n) {
                    push(&format!("Am{n}"), &mut out);
                }
            }
            pushed_extra_dynamic = true;
        }
        match layer.as_str() {
            "AmS" => {
                if explicit_ams {
                    push("AmS1", &mut out);
                } else {
                    for n in 1..=MAX_PERSISTENT_SPRITES {
                        push(&format!("AmS{n}"), &mut out);
                    }
                }
            }
            "BbS" => {
                if explicit_bbs {
                    push("BbS1", &mut out);
                } else {
                    for n in 1..=MAX_PERSISTENT_BUBBLES {
                        push(&format!("BbS{n}"), &mut out);
                    }
                }
            }
            _ => push(layer, &mut out),
        }
    }
    out
}
