//! chars 侧广播（对应原版 `_boardcast_chartab`）。
use crate::model::CharacterTable;

/// 角色表某列的广播。`cw=true` 时按原版聊天窗语义保留 `:sub` 后缀
/// （`旧名:子键` → `新名:子键`，多冒号只保留第二段，与原版 `split(':')[1]` 一致）。
pub(super) fn broadcast_chartab(
    table: &mut CharacterTable,
    arg: &str,
    old: &str,
    new: &str,
    cw: bool,
) -> usize {
    let mut n = 0;
    for row in table.rows.iter_mut() {
        let Some(cell) = row.fields.get_mut(arg) else {
            continue;
        };
        if cell.as_str() == old {
            *cell = new.to_string();
            n += 1;
            continue;
        }
        if !cw {
            continue;
        }
        let parts: Vec<String> = cell.split(':').map(|s| s.to_string()).collect();
        if parts.first().map(|s| s.as_str()) != Some(old) {
            continue;
        }
        if let Some(sub) = parts.get(1) {
            *cell = format!("{}:{}", new, sub);
            n += 1;
        }
    }
    n
}
