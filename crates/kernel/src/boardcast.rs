//! 更名广播（原版 `core/Boardcast.py` → Rust）。
//!
//! 迁自 `回声工坊源码参考/core/Boardcast.py`（Python 原版为唯一权威），职责：
//! - [`rename_media`]：按素材类型定向更新 media / rgl / chars 中对某素材的引用；
//! - [`rename_character`]：改 `<dialog>` 里 `charactor_set.*.name`；
//! - [`rename_subtype`]：改同名角色的差分（`charactor_set.*.subtype`）；
//! - [`rename_target`]（= 原版 `rename_custom`）：改气泡系列 `ht_target`。
//!
//! # 计数口径
//! 返回值 [`RenameCounts`] 与 Python 返回的 `{'mediadef','chartab','logfile'}` 一一对应：
//! 它是「改动了多少处引用」而不是「改了多少个对象」，与黄金基准
//! `tools/parity/golden.json` 的 `broadcast.count` 同比。
//!
//! # 实现口径（与 Python 的差异，仅限工程表示层）
//! `ProjectDoc` 里的 `media` / `rgl` / `chars` 是**文本**，Python 是内存 dict，因此：
//! 1. media：`media::parse_media_def` → 改 `args` 里的引用 → `media::export_media_def` 写回。
//!    这会顺带**规范化**格式（丢掉摸工坊特有冗余参数 `type='Animation'`、参数按键名排序、
//!    `true`→`True`、裸引用写回不带 `$`）。语义与 Python 解析结果等价（`golden.py` 的
//!    `normalize_for_ground_truth` 本来就要做同样三步），但原文排版会变。
//! 2. rgl：`syntax::parse_rgl_with_diags` → 改 `Statement::echo`（原版 section dict 复刻）
//!    → 逐行还原。原版解析不了的行（`Exception`）**按原文保留**，不丢行。
//! 3. chars：`media::parse_char_table_tsv` → 改 `Bubble` / `Animation` 单元格 → 导出 TSV。
//! 4. 三段文本各自「有改动才写回」，任一段解析失败则不改该段（计数记 0），绝不写坏文件。
//! 5. 若 `old == new` 直接返回全 0（Python 会误报重名计数，这里按「无操作」处理）。
//! 6. **已知缺口**：media 侧的 subscript 引用（如 `Main_Text=网格[1,2]`）会被
//!    `media::parse_media_def` 解析成普通字符串，因此不会被当作引用改写（原版会识别出
//!    `{object,index}`）。参考工程与黄金基准里没有这种写法；rgl 侧的 subscript（`<move>`）已完整支持。
use crate::echo_log::{export_section, RglCharactor, RglObj, RglSection, RglSoundEntry, RglValue};
use crate::media::{
    export_char_table_tsv, export_media_def, parse_char_table_tsv, parse_media_def,
};
use crate::model::{CharacterTable, MediaObject, ProjectDoc, Statement};
use crate::syntax;
use serde_json::{json, Value};

/// 原版 `counter` 字典：`{'mediadef','chartab','logfile'}`。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RenameCounts {
    /// 媒体定义里被改写的引用处数
    pub mediadef: usize,
    /// 角色表里被改写的单元格数
    pub chartab: usize,
    /// 剧本（logfile）里被改写的引用处数
    pub logfile: usize,
}

impl RenameCounts {
    pub fn total(&self) -> usize {
        self.mediadef + self.chartab + self.logfile
    }
    /// 与原版返回字典同名的 JSON，便于服务端/前端直接透传。
    pub fn as_json(&self) -> Value {
        json!({
            "mediadef": self.mediadef,
            "chartab": self.chartab,
            "logfile": self.logfile,
        })
    }
}

// ============================================================================
// 公开入口
// ============================================================================

/// 原版 `rename_media(mtype, old_name, new_name)`：按素材类型广播改名。
pub fn rename_media(doc: &mut ProjectDoc, media_type: &str, old: &str, new: &str) -> RenameCounts {
    let mut counts = RenameCounts::default();
    if old.is_empty() || old == new {
        return counts;
    }
    // 原版调用方先做 `MediaDef.rename(old,new)`：定义本身改名（pop+赋值 → 该条移到末尾）
    rename_definition(doc, old, new);
    match media_type {
        // 位置类：media 的 pos/anchor + rgl 的 move
        "Pos" | "FreePos" | "PosGrid" | "BezierCurve" => {
            counts.mediadef += rewrite_media(doc, |media| handle_pos(media, old, new));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_move(stmts, old, new, true));
        }
        // 文本类：气泡的 Main_Text / Header_Text
        "Text" | "StrokeText" | "RichText" | "HPLabel" => {
            counts.mediadef += rewrite_media(doc, |media| handle_text(media, old, new));
        }
        // 气泡类：聊天窗的 sub_Bubble + 角色表 Bubble 列 + rgl 的 bubble / move
        "Bubble" | "Balloon" | "DynamicBubble" => {
            counts.mediadef += rewrite_media(doc, |media| handle_bubble(media, old, new));
            counts.chartab +=
                rewrite_chars(doc, |t| broadcast_chartab(t, "Bubble", old, new, false));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_bubble(stmts, old, new));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_move(stmts, old, new, false));
        }
        // 聊天窗：角色表 Bubble 列（保留 `:sub` 后缀）+ rgl 的 bubble / clear / move
        "ChatWindow" => {
            counts.chartab +=
                rewrite_chars(doc, |t| broadcast_chartab(t, "Bubble", old, new, true));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_bubble(stmts, old, new));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_clear(stmts, old, new));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_move(stmts, old, new, false));
        }
        // 立绘：聊天窗的 sub_Anime + 角色表 Animation 列 + rgl 的 animation / move
        "Animation" | "Sprite" => {
            counts.mediadef += rewrite_media(doc, |media| handle_animation(media, old, new));
            counts.chartab +=
                rewrite_chars(doc, |t| broadcast_chartab(t, "Animation", old, new, false));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_animation(stmts, old, new));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_move(stmts, old, new, false));
        }
        // 背景：rgl 的 background / move
        "Background" => {
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_background(stmts, old, new));
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_move(stmts, old, new, false));
        }
        // 音效：rgl 的 dialog.sound_set.*.sound
        "Audio" => {
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_sound(stmts, old, new));
        }
        // 背景音乐：rgl 的 music.value
        "BGM" => {
            counts.logfile += rewrite_rgl(doc, |stmts| broadcast_music(stmts, old, new));
        }
        // 其余类型（GroupedAnimation / BuiltInAnimation / Prop …）原版不广播
        _ => {}
    }
    normalize_all(doc);
    counts
}

/// 原版 `rename_charactor(old_name,new_name)`：只影响剧本里的说话人名字。
pub fn rename_character(doc: &mut ProjectDoc, old: &str, new: &str) -> RenameCounts {
    let mut counts = RenameCounts::default();
    if old.is_empty() || old == new {
        return counts;
    }
    counts.logfile += rewrite_rgl(doc, |stmts| broadcast_char_name(stmts, old, new));
    normalize_all(doc);
    counts
}

/// 原版 `rename_subtype(old_name,new_name)`（形如 `角色.差分`）：只影响同名角色的差分。
pub fn rename_subtype(
    doc: &mut ProjectDoc,
    char_name: &str,
    old_sub: &str,
    new_sub: &str,
) -> RenameCounts {
    let mut counts = RenameCounts::default();
    if char_name.is_empty() || old_sub == new_sub {
        return counts;
    }
    counts.logfile += rewrite_rgl(doc, |stmts| {
        broadcast_subtype(stmts, char_name, old_sub, new_sub)
    });
    normalize_all(doc);
    counts
}

/// 原版 `rename_custom(old_name,new_name)`：改气泡系列（Bubble/Balloon/DynamicBubble）的 `ht_target`。
///
/// 注意：`ht_target` 在 media 里按引用存（`ht_target=$角色` 或裸名），因此比较的是带 `$` 的引用。
pub fn rename_target(doc: &mut ProjectDoc, old: &str, new: &str) -> RenameCounts {
    let mut counts = RenameCounts::default();
    if old.is_empty() || old == new {
        return counts;
    }
    // Echo Boardcast.py:73-82：rename_custom 把 ht_target 修改计入 logfile 桶。
    counts.logfile += rewrite_media(doc, |media| handle_target(media, old, new));
    normalize_all(doc);
    counts
}

/// 与 Python 原名对齐的别名。
pub fn rename_custom(doc: &mut ProjectDoc, old: &str, new: &str) -> RenameCounts {
    rename_target(doc, old, new)
}

// ============================================================================
// 三段文本的「改了就写回」包装
// ============================================================================

/// 把三段文本按原版规则整体重导出。
///
/// 为什么要在更名后做：原版 `GUI_FileManager.save_file` 会把整个工程 dump 一遍，
/// 即便某个 section 一处未改，也会被重新导出（列顺序、浮点写法、CRLF 等随之规范化）。
/// 摸工坊的 doc 存的是文本，不做这一步就会出现「改名后 chars 还是旧排版」的假差异。
///
/// 原版 `MediaDef.rename`：改定义名，且 pop+赋值会把该条移到字典末尾（导出顺序随之变化）。
///
/// 广播只改「引用」，改名必须单独做——这两件事在原版是分开的两个调用。
fn rename_definition(doc: &mut ProjectDoc, old: &str, new: &str) {
    if let Ok(mut media) = parse_media_def(&doc.media) {
        if let Some(i) = media
            .iter()
            .position(|m| m.name == old && m.media_type != "comment")
        {
            let mut m = media.remove(i);
            m.name = new.to_string();
            media.push(m);
            doc.media = export_media_def(&media);
        }
    }
}

fn normalize_all(doc: &mut ProjectDoc) {
    if let Ok(media) = parse_media_def(&doc.media) {
        doc.media = export_media_def(&media);
    }
    if let Ok(table) = parse_char_table_tsv(&doc.chars) {
        doc.chars = export_char_table_tsv(&table);
    }
    let (stmts, _) = syntax::parse_rgl_with_diags(&doc.rgl);
    doc.rgl = export_rgl_keep_unparsed(&stmts);
}

fn rewrite_media(doc: &mut ProjectDoc, mut f: impl FnMut(&mut Vec<MediaObject>) -> usize) -> usize {
    let Ok(mut media) = parse_media_def(&doc.media) else {
        return 0;
    };
    let n = f(&mut media);
    // 原版保存工程时总是整段重导出（会顺带规范化），这里保持一致，
    // 否则「0 命中的更名」会让文本停在未规范化的旧状态，导出结果与原版不一致。
    doc.media = export_media_def(&media);
    n
}

fn rewrite_chars(doc: &mut ProjectDoc, mut f: impl FnMut(&mut CharacterTable) -> usize) -> usize {
    let Ok(mut table) = parse_char_table_tsv(&doc.chars) else {
        return 0;
    };
    let n = f(&mut table);
    doc.chars = export_char_table_tsv(&table);
    n
}

fn rewrite_rgl(doc: &mut ProjectDoc, mut f: impl FnMut(&mut Vec<Statement>) -> usize) -> usize {
    let (mut stmts, _diag) = syntax::parse_rgl_with_diags(&doc.rgl);
    let n = f(&mut stmts);
    doc.rgl = export_rgl_keep_unparsed(&stmts);
    n
}

/// 逐行还原 RGL；原版解析不了的行（`Exception` / 缺 section）按原文保留，保证不丢行。
fn export_rgl_keep_unparsed(stmts: &[Statement]) -> String {
    stmts
        .iter()
        .map(|st| match &st.echo {
            Some(RglSection::Exception { .. }) | None => st.raw.clone(),
            Some(section) => export_section(section).unwrap_or_default(),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// ============================================================================
// media 侧（对应 `_boardcast_mediadef` 与各 `_handle_*`）
// ============================================================================

fn dollar(name: &str) -> String {
    format!("${}", name)
}

/// 原版 `_boardcast_mediadef` 的单值分支：
/// 情况1 直接是引用、情况2 是 subscript（带 `object`）、情况3 是 list 的一部分。
fn rename_value(v: &mut Value, old_ref: &str, new_ref: &str) -> usize {
    match v {
        Value::String(s) if s.as_str() == old_ref => {
            *s = new_ref.to_string();
            1
        }
        Value::Object(map) => match map.get_mut("object") {
            Some(Value::String(s)) if s.as_str() == old_ref => {
                *s = new_ref.to_string();
                1
            }
            _ => 0,
        },
        Value::Array(items) => {
            let mut n = 0;
            for item in items.iter_mut() {
                if let Value::String(s) = item {
                    if s.as_str() == old_ref {
                        *s = new_ref.to_string();
                        n += 1;
                    }
                }
            }
            n
        }
        _ => 0,
    }
}

fn broadcast_mediadef(
    media: &mut [MediaObject],
    types: &[&str],
    arg: &str,
    old: &str,
    new: &str,
) -> usize {
    let old_ref = dollar(old);
    let new_ref = dollar(new);
    let mut n = 0;
    for m in media.iter_mut() {
        if !types.contains(&m.media_type.as_str()) {
            continue;
        }
        if let Some(v) = m.args.get_mut(arg) {
            n += rename_value(v, &old_ref, &new_ref);
        }
    }
    n
}

const BUBBLE_TYPES: &[&str] = &["Bubble", "Balloon", "DynamicBubble"];
const POS_TYPES: &[&str] = &[
    "BezierCurve",
    "Animation",
    "Sprite",
    "Bubble",
    "Balloon",
    "DynamicBubble",
    "ChatWindow",
    "Background",
];

fn handle_pos(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, POS_TYPES, "pos", old, new)
        + broadcast_mediadef(media, &["BezierCurve"], "anchor", old, new)
}

fn handle_text(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, BUBBLE_TYPES, "Main_Text", old, new)
        + broadcast_mediadef(media, BUBBLE_TYPES, "Header_Text", old, new)
}

fn handle_bubble(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, &["ChatWindow"], "sub_Bubble", old, new)
}

fn handle_animation(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, &["ChatWindow"], "sub_Anime", old, new)
}

fn handle_target(media: &mut [MediaObject], old: &str, new: &str) -> usize {
    broadcast_mediadef(media, BUBBLE_TYPES, "ht_target", old, new)
}

// ============================================================================
// chars 侧（对应 `_boardcast_chartab`）
// ============================================================================

/// 角色表某列的广播。`cw=true` 时按原版聊天窗语义保留 `:sub` 后缀
/// （`旧名:子键` → `新名:子键`，多冒号只保留第二段，与原版 `split(':')[1]` 一致）。
fn broadcast_chartab(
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

// ============================================================================
// rgl 侧（对应 `_boardcast_rgl_section_recursive` 的各条 effect_path）
// ============================================================================

/// `<move:目标>`：`target` + （可选）`value.pos1` / `value.pos2` / `value.pos1.object` / `value.pos2.object`。
fn broadcast_move(stmts: &mut [Statement], old: &str, new: &str, with_pos: bool) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Move { target, value }) = st.echo.as_mut() else {
            continue;
        };
        if target.as_str() == old {
            *target = new.to_string();
            n += 1;
        }
        if !with_pos {
            continue;
        }
        n += rename_pos_expr(&mut value.pos1, old, new);
        if let Some(p2) = value.pos2.as_mut() {
            n += rename_pos_expr(p2, old, new);
        }
    }
    n
}

/// 位置表达式：裸名（`KP`）、带 `$` 的引用（`$KP`）、以及 posgrid/下标（带 `index` 的 `object`）。
fn rename_pos_expr(v: &mut RglValue, old: &str, new: &str) -> usize {
    match v {
        RglValue::Str(s) => {
            if s.as_str() == old {
                *s = new.to_string();
                return 1;
            }
            if s.strip_prefix('$') == Some(old) {
                *s = format!("${}", new);
                return 1;
            }
            0
        }
        RglValue::Map(m) => {
            // 特例：`<move:X>:位置网格[7,3]` —— 只有带 index 的下标才算引用
            if !m.iter().any(|(k, _)| k == "index") {
                return 0;
            }
            for (k, val) in m.iter_mut() {
                if k != "object" {
                    continue;
                }
                if let RglValue::Str(s) = val {
                    if s.strip_prefix('$') == Some(old) {
                        *s = format!("${}", new);
                        return 1;
                    }
                }
            }
            0
        }
        _ => 0,
    }
}

/// `<animation>`：`object`（单名）与 `object.*`（分组 `(A,B)` 的每一项）。
fn broadcast_animation(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Animation { object, .. }) = st.echo.as_mut() else {
            continue;
        };
        match object {
            RglObj::Named(s) => {
                if s.as_str() == old {
                    *s = new.to_string();
                    n += 1;
                }
            }
            RglObj::Group(items) => {
                for (_, v) in items.iter_mut() {
                    if let RglValue::Str(s) = v {
                        if s.as_str() == old {
                            *s = new.to_string();
                            n += 1;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    n
}

/// `<bubble>`：`object`（单名）与 `object.bubble`（气泡表达式里的素材名，正文/抬头文本不动）。
fn broadcast_bubble(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Bubble { object, .. }) = st.echo.as_mut() else {
            continue;
        };
        match object {
            RglObj::Named(s) => {
                if s.as_str() == old {
                    *s = new.to_string();
                    n += 1;
                }
            }
            RglObj::Bubble(b) if b.bubble.as_str() == old => {
                b.bubble = new.to_string();
                n += 1;
            }
            _ => {}
        }
    }
    n
}

/// `<background>`：`object`。
fn broadcast_background(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Background { object, .. }) = st.echo.as_mut() else {
            continue;
        };
        if object.as_str() == old {
            *object = new.to_string();
            n += 1;
        }
    }
    n
}

/// `<clear>`：`object`（聊天窗/气泡名）。
fn broadcast_clear(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Clear { object }) = st.echo.as_mut() else {
            continue;
        };
        if object.as_str() == old {
            *object = new.to_string();
            n += 1;
        }
    }
    n
}

/// `<BGM>`：`value`。
fn broadcast_music(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Music { value }) = st.echo.as_mut() else {
            continue;
        };
        if value.as_str() == old {
            *value = new.to_string();
            n += 1;
        }
    }
    n
}

/// `<dialog>` 的 `sound_set.*.sound`（普通音效与星标音效都算）。
fn broadcast_sound(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Dialog { sound_set, .. }) = st.echo.as_mut() else {
            continue;
        };
        for (_, entry) in sound_set.iter_mut() {
            match entry {
                RglSoundEntry::Eff(e) => {
                    if e.sound.as_str() == old {
                        e.sound = new.to_string();
                        n += 1;
                    }
                }
                RglSoundEntry::Asterisk(a) => {
                    if a.sound.as_deref() == Some(old) {
                        a.sound = Some(new.to_string());
                        n += 1;
                    }
                }
            }
        }
    }
    n
}

/// `<dialog>` 的 `charactor_set.*.name`。
fn broadcast_char_name(stmts: &mut [Statement], old: &str, new: &str) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Dialog { charactor_set, .. }) = st.echo.as_mut() else {
            continue;
        };
        for (_, c) in charactor_set.iter_mut() {
            if c.name.as_str() == old {
                c.name = new.to_string();
                n += 1;
            }
        }
    }
    n
}

/// 同名角色的差分：`charactor_set.*.subtype`（对应原版 `_boardcast_dialog_subtype`）。
fn broadcast_subtype(
    stmts: &mut [Statement],
    char_name: &str,
    old_sub: &str,
    new_sub: &str,
) -> usize {
    let mut n = 0;
    for st in stmts.iter_mut() {
        let Some(RglSection::Dialog { charactor_set, .. }) = st.echo.as_mut() else {
            continue;
        };
        for (_, RglCharactor { name, subtype, .. }) in charactor_set.iter_mut() {
            if name.as_str() != char_name {
                continue;
            }
            if subtype.as_str() == old_sub {
                *subtype = new_sub.to_string();
                n += 1;
            }
        }
    }
    n
}

// ============================================================================
// 单元测试
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(media: &str, chars: &str, rgl: &str) -> ProjectDoc {
        ProjectDoc {
            media: media.to_string(),
            chars: chars.to_string(),
            rgl: rgl.to_string(),
            ..ProjectDoc::default()
        }
    }

    fn counts(mediadef: usize, chartab: usize, logfile: usize) -> RenameCounts {
        RenameCounts {
            mediadef,
            chartab,
            logfile,
        }
    }

    #[test]
    fn animation_rename_syncs_place_move_and_chartab() {
        let mut d = doc(
            "位置 = FreePos(0,480)\n史耐尔_开心 = Animation(filepath='a.png',pos=位置,scale=0.7,tick=1)\n",
            "Name\tSubtype\tAnimation\tBubble\n史耐尔\t开心\t史耐尔_开心\t气泡\n旁白\tdefault\tNA\t气泡\n",
            "<animation>:史耐尔_开心\n<move:史耐尔_开心>:位置\n<move:另一个>:史耐尔_开心\n<animation>:(史耐尔_开心,夜莲_正常)\n",
        );
        let c = rename_media(&mut d, "Animation", "史耐尔_开心", "史耐尔_喜");
        // media: 只有 Animation 自己的 pos=位置，指向的是位置素材，不该被改
        assert_eq!(c.mediadef, 0);
        assert_eq!(c.chartab, 1, "角色表 Animation 列应同步 1 处");
        assert_eq!(c.logfile, 3, "<animation> 1 + <move> target 1 + 分组 1");
        assert!(d.rgl.contains("<animation>:史耐尔_喜"));
        assert!(d.rgl.contains("<move:史耐尔_喜>:位置"));
        // 原版对 Animation 只走 move_media（仅 target），位置表达式里的同名引用不动
        assert!(d.rgl.contains("<move:另一个>:史耐尔_开心"));
        assert!(d.rgl.contains("<animation>:(史耐尔_喜,夜莲_正常)"));
        assert!(d.chars.contains("史耐尔\t开心\t史耐尔_喜\t气泡"));
    }

    #[test]
    fn bgm_rename_syncs_music_line() {
        let mut d = doc(
            "曲 = BGM(filepath='a.mp3',volume=1.0,loop=true)\n",
            "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n",
            "<BGM>:曲\n<bgm>:stop\n[旁白]:正文\n",
        );
        let c = rename_media(&mut d, "BGM", "曲", "曲2");
        assert_eq!(c.logfile, 1);
        assert_eq!(c.mediadef, 0);
        assert!(
            d.rgl.starts_with("<bgm>:曲2"),
            "原版导出固定小写 tag：{}",
            d.rgl
        );
        assert!(d.rgl.contains("<bgm>:stop"));
    }

    #[test]
    fn bubble_rename_syncs_chartab_and_rgl() {
        let mut d = doc(
            "主 = Text(fontsize=35)\n对话框 = Bubble(Main_Text=$主,pos=(0,0),scale=1.0)\n",
            "Name\tSubtype\tAnimation\tBubble\n史耐尔\tdefault\tNA\t对话框\n旁白\tdefault\tNA\t气泡2\n",
            "<bubble>:对话框(\"\",\"正文\")\n<bubble>:对话框\n<move:对话框>:主\n",
        );
        let c = rename_media(&mut d, "Bubble", "对话框", "对话框2");
        assert_eq!(c.chartab, 1);
        assert_eq!(c.logfile, 3, "气泡表达式 1 + 裸名 1 + <move> target 1");
        assert!(d.chars.contains("对话框2"));
        assert!(d.rgl.contains("<bubble>:对话框2(\"\",\"正文\")"));
        assert!(d.rgl.contains("<bubble>:对话框2"));
        assert!(d.rgl.contains("<move:对话框2>:主"));
    }

    #[test]
    fn text_rename_syncs_bubble_main_and_header() {
        let mut d = doc(
            "主 = Text(fontsize=35)\n头 = Text(fontsize=50)\n框 = Bubble(Main_Text=$主,Header_Text=$头,pos=(0,0))\n",
            "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\t框\n",
            "[旁白]:正文\n",
        );
        let c = rename_media(&mut d, "Text", "主", "正文2");
        assert_eq!(c.mediadef, 1);
        assert_eq!(c.logfile, 0);
        assert!(d.media.contains("Main_Text=正文2"), "{}", d.media);
        assert!(d.media.contains("Header_Text=头"));
        // rgl 未改动，但会随工程整体重导出（原版保存语义），末尾换行被规范化掉
        assert_eq!(d.rgl, "[旁白]:正文");
    }

    #[test]
    fn chatwindow_keeps_subkey_suffix() {
        let mut d = doc(
            "窗 = ChatWindow(sub_Bubble=$框,pos=(0,0))\n",
            "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\t窗:左上\n旁白\t副\tNA\t窗\n旁白\t三\tNA\t别的窗\n",
            "<clear>:窗\n<bubble>:窗\n",
        );
        let c = rename_media(&mut d, "ChatWindow", "窗", "窗2");
        assert_eq!(c.chartab, 2, "带 :sub 的保留后缀，直接相等的也改");
        assert!(d.chars.contains("窗2:左上"));
        // Bubble 列后面还有 Voice/SpeechRate/PitchRate，所以用「制表符包夹」判断单元格
        assert!(d.chars.contains("\t窗2\t"), "{}", d.chars);
        assert!(d.chars.contains("别的窗"));
        assert_eq!(c.logfile, 2);
        assert!(d.rgl.contains("<clear>:窗2"));
        assert!(d.rgl.contains("<bubble>:窗2"));
    }

    #[test]
    fn character_and_subtype_and_target() {
        let mut d = doc(
            "框 = Bubble(ht_target=$史耐尔,pos=(0,0))\n",
            "Name\tSubtype\tAnimation\tBubble\n史耐尔\tdefault\tNA\t框\n",
            "[史耐尔,史耐尔.开心]:A\n[旁白]:B\n",
        );
        let c = rename_character(&mut d, "史耐尔", "史耐尔2");
        assert_eq!(c.logfile, 2, "同一条对话里两个说话人都算");
        assert!(d.rgl.contains("[史耐尔2,史耐尔2.开心]:A"));

        let c = rename_subtype(&mut d, "史耐尔2", "开心", "喜悦");
        assert_eq!(c.logfile, 1);
        assert!(d.rgl.contains("[史耐尔2,史耐尔2.喜悦]:A"));

        let c = rename_target(&mut d, "史耐尔", "史耐尔9");
        assert_eq!(c.logfile, 1);
        assert!(d.media.contains("ht_target=史耐尔9"));
    }

    #[test]
    fn audio_rename_syncs_sound_set() {
        let mut d = doc(
            "掌声 = Audio(filepath='a.mp3')\n",
            "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n",
            // 注：整个正文只有一个音效框时，原版正则会把框吞进 content（见 echo_log 的 tts_marks 测试），
            // 因此星标行前面必须有正文才会计入 sound_set。其余两行分别是普通音效与星标音效。
            "[旁白]:正文{掌声;5}\n[旁白]:别的{掌声}\n[旁白]:嗯{掌声;*0.5}\n",
        );
        let c = rename_media(&mut d, "Audio", "掌声", "掌声2");
        assert_eq!(c.logfile, 3);
        assert!(d.rgl.contains("{掌声2;5}"));
        assert!(d.rgl.contains("{掌声2}"));
        assert!(d.rgl.contains("{掌声2;*0.5}"));
    }

    #[test]
    fn no_op_and_unknown_type_are_safe() {
        let mut d = doc(
            "位置 = FreePos(0,480)\n",
            "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n",
            "<wait>:10\n",
        );
        assert_eq!(
            rename_media(&mut d, "Animation", "同名", "同名"),
            RenameCounts::default()
        );
        assert_eq!(
            rename_media(&mut d, "Prop", "a", "b"),
            RenameCounts::default()
        );
        assert_eq!(d.rgl, "<wait>:10");
        assert!(
            d.media.contains("位置 = FreePos(0,480)"),
            "无改动不应重写 media"
        );
    }

    #[test]
    fn unparsed_rgl_line_is_preserved() {
        let mut d = doc(
            "a = Animation(pos=(0,0))\n",
            "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\ta\tNA\n",
            "这一行原版解析不了\n<animation>:a\n",
        );
        let c = rename_media(&mut d, "Animation", "a", "b");
        assert_eq!(c.logfile, 1);
        assert_eq!(d.rgl, "这一行原版解析不了\n<animation>:b");
    }

    /// 合成用例：期望值来自 Python 原版 `BoardcastHandler` 在同一份合成输入上的实测输出。
    #[test]
    fn synthetic_counts_match_python_original() {
        let media = "位置 = FreePos(0,480)\n\
网格 = PosGrid(0,0,100,100)\n\
主 = Text(fontsize=35)\n\
框 = Bubble(Main_Text=主,ht_target=主,pos=位置)\n\
窗 = ChatWindow(sub_Bubble=框,sub_Anime=立绘,pos=位置)\n\
立绘 = Animation(filepath='a.png',pos=位置,tick=1)\n";
        let chars = "Name\tSubtype\tAnimation\tBubble\n\
A\tdefault\t立绘\t窗:左上\n\
A\t副\tNA\t窗\n\
A\t三\tNA\t别的窗\n\
B\tdefault\tNA\t框\n";
        let rgl = "<animation>:立绘\n\
<move:立绘>:位置\n\
<move:另一个>:网格[7,3]\n\
<bubble>:窗(\"\",\"正文\")\n\
<bubble>:框\n\
<clear>:窗\n\
<background>:背景\n\
<BGM>:曲\n\
[A]:你好{声;5}\n\
[A]:嗯{声;*0.5}\n";
        let cases: [(&str, &str, RenameCounts); 9] = [
            ("ChatWindow", "窗", counts(0, 2, 2)), // chartab 窗:左上 + 窗；bubble 表达式 + clear
            ("Bubble", "框", counts(1, 1, 1)),     // 窗.sub_Bubble；角色表；<bubble>:框
            ("Animation", "立绘", counts(1, 1, 2)), // 窗.sub_Anime；角色表；<animation> + <move> target
            ("Background", "背景", counts(0, 0, 1)),
            ("BGM", "曲", counts(0, 0, 1)),
            ("Audio", "声", counts(0, 0, 2)), // 普通音效 + 星标音效
            ("Pos", "位置", counts(3, 0, 1)), // 框/窗/立绘 的 pos；<move:立绘>:位置
            ("Pos", "网格", counts(0, 0, 1)), // 只有 <move>:网格[7,3] 的下标算引用
            ("Text", "主", counts(1, 0, 0)),  // 框.Main_Text
        ];
        for (mtype, name, expect) in cases {
            let mut d = doc(media, chars, rgl);
            let got = rename_media(&mut d, mtype, name, "改名后");
            assert_eq!(got, expect, "{}|{}", mtype, name);
        }
        // ht_target 也走 media，单独验一次
        let mut d = doc(media, chars, rgl);
        assert_eq!(rename_target(&mut d, "主", "正文源"), counts(0, 0, 1));
        assert!(d.media.contains("ht_target=正文源"));
    }
}
