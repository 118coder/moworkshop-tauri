//! 位置表达式解析：名字 / 名字[r,c] / (x,y)，可接一次 +- 运算。
use super::*;

static_re!(
    re_pos_atom,
    r"^([\w\ .$]+|[\w\ .$]+\[\s*-?\d+\s*,\s*-?\d+\s*\]|\[\s*-?\d+\s*,\s*-?\d+\s*\]|\(\s*-?\d+\s*,\s*-?\d+\s*\))$"
);

/// 解析位置表达式：名字 / 名字[r,c] / (x,y)，可接一次 +- 运算
pub fn parse_pos_expr(s: &str) -> EfResult<PosExpr> {
    let s = s.trim();
    // 找顶层 +/-（括号外）
    let mut depth = 0i32;
    let mut op_pos = None;
    for (i, ch) in s.char_indices() {
        match ch {
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            '+' | '-' if depth == 0 && i > 0 => {
                op_pos = Some((i, ch));
                break;
            }
            _ => {}
        }
    }
    if let Some((i, op)) = op_pos {
        let left = parse_pos_atom(&s[..i])?;
        let right = parse_pos_atom(&s[i + 1..])?;
        return Ok(PosExpr::Binary(
            Box::new(left),
            if op == '+' { PosOp::Add } else { PosOp::Sub },
            Box::new(right),
        ));
    }
    parse_pos_atom(s)
}

fn parse_pos_atom(s: &str) -> EfResult<PosExpr> {
    let s = s.trim();
    if !re_pos_atom().is_match(s) {
        return Err(EfError::new("E_POS", format!("无法解析位置表达式: {}", s)));
    }
    if let Some(inner) = s.strip_prefix('(').and_then(|x| x.strip_suffix(')')) {
        let nums: Vec<&str> = inner.split(',').map(|x| x.trim()).collect();
        let x = nums
            .first()
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "元组 x 非数字"))?;
        let y = nums
            .get(1)
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "元组 y 非数字"))?;
        return Ok(PosExpr::Tuple(x, y));
    }
    // 纯方括号 [x,y]：回声工坊里表示绝对坐标（可为负，例如把立绘移出画面）
    if s.starts_with('[') && s.ends_with(']') {
        let inner = &s[1..s.len() - 1];
        let nums: Vec<&str> = inner.split(',').map(|x| x.trim()).collect();
        let x = nums
            .first()
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "坐标 x 非数字"))?;
        let y = nums
            .get(1)
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "坐标 y 非数字"))?;
        return Ok(PosExpr::Bracket(x, y));
    }
    if let Some(bracket) = s.find('[') {
        let name = s[..bracket].trim().to_string();
        let inner = s[bracket + 1..].trim_end_matches(']').trim();
        let nums: Vec<&str> = inner.split(',').map(|x| x.trim()).collect();
        let r = nums
            .first()
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "下标行非数字"))?;
        let c = nums
            .get(1)
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| EfError::new("E_POS", "下标列非数字"))?;
        return Ok(PosExpr::Grid(name, r, c));
    }
    Ok(PosExpr::Name(s.to_string()))
}
