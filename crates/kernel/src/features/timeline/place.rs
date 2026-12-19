//! 舞台放置能力：常驻立绘槽位分配与位置表达式（含相对名/网格/四则/运行时 move）求值。
use super::*;

impl<'a> Sweep<'a> {
    /// 常驻立绘槽位：同名替换沿用原槽位，否则取 0..7 中第一个空槽。
    /// 返回 None 表示已有 8 个常驻立绘同时在线。
    pub(super) fn next_persistent_sprite_slot(&self, replace_name: Option<&str>) -> Option<usize> {
        if let Some(name) = replace_name {
            if let Some(sp) = self
                .scene
                .sprites
                .iter()
                .find(|s| s.persistent && s.name == name)
            {
                return Some(sp.slot.min(MAX_PERSISTENT_SPRITES - 1));
            }
        }
        let used: std::collections::BTreeSet<usize> = self
            .scene
            .sprites
            .iter()
            .filter(|s| s.persistent)
            .map(|s| s.slot)
            .collect();
        (0..MAX_PERSISTENT_SPRITES).find(|i| !used.contains(i))
    }
}

/// 解析相对位置名字：$X右/right → (base, +dx, 0)，左/left → (base, -dx, 0)，
/// 上/up → (base, 0, -dy)，下/up → (base, 0, +dy)。无后缀则偏移为 0。
fn parse_relative_name(name: &str) -> (&str, f64, f64) {
    const STEP: f64 = 120.0; // 一个身位，回声工坊默认相对偏移
    let suffixes: [(&str, f64, f64); 8] = [
        ("右边", STEP, 0.0),
        ("左侧", -STEP, 0.0),
        ("左边", -STEP, 0.0),
        ("右侧", STEP, 0.0),
        ("上方", 0.0, -STEP),
        ("下方", 0.0, STEP),
        (".right", STEP, 0.0),
        (".left", -STEP, 0.0),
    ];
    for (suf, dx, dy) in suffixes {
        if let Some(base) = name.strip_suffix(suf) {
            if !base.is_empty() {
                return (base, dx, dy);
            }
        }
    }
    (name, 0.0, 0.0)
}

/// 把位置表达式求成绝对像素坐标（回声工坊语义：[x,y] 是绝对坐标，名字取其媒体定义的位置，
/// `Grid[r,c]` 解析 PosGrid 网格，Arithmetic 递归求值，优先采用 runtime `<move>` 后的坐标）。
pub(crate) fn resolve_pos_with_moved(
    project: &Project,
    e: &PosExpr,
    moved: &BTreeMap<String, (f64, f64)>,
) -> Option<(f64, f64)> {
    match e {
        PosExpr::Tuple(x, y) => Some((*x as f64, *y as f64)),
        PosExpr::Bracket(x, y) => Some((*x as f64, *y as f64)),
        PosExpr::Name(n) => {
            // 回声工坊的 $ 前缀表示"取该角色的当前位置"：先去掉 $ 再查媒体定义位置/runtime moved。
            let raw = n.trim_start_matches('$');
            let (base, dx, dy) = parse_relative_name(raw);
            moved
                .get(base)
                .copied()
                .or_else(|| {
                    project
                        .media
                        .iter()
                        .find(|m| m.name == base || m.name.trim_start_matches('$') == base)
                        .and_then(|m| motion::resolve_media_pos(project, m, Some(moved)))
                })
                .map(|(x, y)| (x + dx, y + dy))
        }
        PosExpr::Grid(name, r, c) => project
            .media
            .iter()
            .find(|m| m.name == *name && m.media_type == "PosGrid")
            .and_then(|g| motion::resolve_pos_grid(g, *r as i64, *c as i64)),
        PosExpr::Binary(a, op, b) => {
            let (ax, ay) = resolve_pos_with_moved(project, a, moved)?;
            let (bx, by) = resolve_pos_with_moved(project, b, moved)?;
            Some(match op {
                PosOp::Add => (ax + bx, ay + by),
                PosOp::Sub => (ax - bx, ay - by),
            })
        }
    }
}

#[allow(dead_code)]
pub(crate) fn resolve_pos(project: &Project, e: &PosExpr) -> Option<(f64, f64)> {
    resolve_pos_with_moved(project, e, &BTreeMap::new())
}
