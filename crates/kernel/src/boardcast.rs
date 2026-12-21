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
use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;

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
        // 音效：rgl 的 dialog.sound_set.*.sound + 全局/预设/行内节奏音指令里的素材名
        "Audio" => {
            counts.logfile += rewrite_rgl_audio(doc, old, new);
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

/// 带前置校验与原子提交的更名：任何一项校验失败都不修改文档，并返回明确原因。
///
/// 校验内容：
/// 1. 新名字合法、不与其他素材定义重名、与内置节奏音不冲突；
/// 2. 旧素材定义存在且唯一、类型与请求一致；
/// 3. 三段文本可解析，含旧名但解析失败的行会被拒绝（无法确认引用归属）；
/// 4. 改写后重新解析无新增错误、行数不变、正文未被误改、旧引用无残留。
pub fn rename_media_checked(
    doc: &mut ProjectDoc,
    media_type: &str,
    old: &str,
    new: &str,
) -> Result<RenameCounts, String> {
    if old.is_empty() {
        return Err("缺少旧名字；未做任何修改".into());
    }
    if new.is_empty() {
        return Err("缺少新名字；未做任何修改".into());
    }
    if old == new {
        return Err("新名字和旧名字相同；未做任何修改".into());
    }
    validate_media_rename(doc, media_type, old, new)?;
    let before = doc.clone();
    let mut next = before.clone();
    let counts = rename_media(&mut next, media_type, old, new);
    validate_media_rename_result(&before, &next, media_type, old, new)?;
    *doc = next;
    Ok(counts)
}

const BUILTIN_BEATS: &[&str] = &[
    "关闭", "森林语", "泡泡语", "低声咕哝", "哒哒哒", "木鱼", "机械键盘", "像素跳音", "风铃",
    "电报码", "水滴",
];

fn validate_media_rename(
    doc: &ProjectDoc,
    media_type: &str,
    old: &str,
    new: &str,
) -> Result<(), String> {
    if new.trim() != new
        || new
            .chars()
            .any(|c| c.is_control() || matches!(c, '=' | '{' | '}' | '<' | '>'))
    {
        return Err(format!(
            "新名字「{new}」包含不能用于脚本引用的字符（等号、花括号、尖括号或换行）；未做任何修改"
        ));
    }
    let media = parse_media_def(&doc.media)
        .map_err(|e| format!("媒体定义无法解析（{e}），不能安全改名；未做任何修改"))?;
    let mut found = media
        .iter()
        .filter(|m| m.media_type != "comment" && m.name == old);
    let Some(def) = found.next() else {
        return Err(format!(
            "找不到名为「{old}」的素材定义，无法确认要改名的资源；未做任何修改"
        ));
    };
    if found.next().is_some() {
        return Err(format!(
            "有多个名为「{old}」的素材定义，无法确认改哪一个；未做任何修改"
        ));
    }
    let actual_type = def.media_type.as_str();
    if !media_type.is_empty() && actual_type != media_type {
        return Err(format!(
            "素材「{old}」的类型是 {actual_type}，不是 {media_type}；未做任何修改"
        ));
    }
    if media
        .iter()
        .any(|m| m.media_type != "comment" && m.name == new)
    {
        return Err(format!(
            "已经有叫「{new}」的素材了，改名会与现有资源冲突；未做任何修改"
        ));
    }
    if actual_type == "Audio" && (BUILTIN_BEATS.contains(&old) || BUILTIN_BEATS.contains(&new)) {
        let clash = if BUILTIN_BEATS.contains(&old) { old } else { new };
        return Err(format!(
            "「{clash}」与内置节奏音重名，无法确认剧本里引用的是素材还是内置音；未做任何修改"
        ));
    }
    if parse_char_table_tsv(&doc.chars).is_err() {
        return Err("角色表无法解析（格式可能损坏），不能安全同步引用；未做任何修改".into());
    }
    let (stmts, _diag) = syntax::parse_rgl_with_diags(&doc.rgl);
    let mut bad_lines = Vec::new();
    for st in &stmts {
        if matches!(st.echo, None | Some(RglSection::Exception { .. })) && st.raw.contains(old) {
            bad_lines.push(st.line.to_string());
        }
    }
    if !bad_lines.is_empty() {
        return Err(format!(
            "剧本第 {} 行无法解析，不能确认「{old}」在其中的引用是否属于该资源；未做任何修改",
            bad_lines.join("、")
        ));
    }
    Ok(())
}

fn validate_media_rename_result(
    before: &ProjectDoc,
    after: &ProjectDoc,
    media_type: &str,
    old: &str,
    new: &str,
) -> Result<(), String> {
    let media = parse_media_def(&after.media)
        .map_err(|e| format!("改名后的媒体定义无法解析（{e}），已中止；未做任何修改"))?;
    if media
        .iter()
        .any(|m| m.media_type != "comment" && m.name == old)
    {
        return Err(format!(
            "改名后仍存在旧名「{old}」的素材定义，已中止；未做任何修改"
        ));
    }
    if !media
        .iter()
        .any(|m| m.media_type != "comment" && m.name == new)
    {
        return Err(format!(
            "改名后没有找到新名「{new}」的素材定义，已中止；未做任何修改"
        ));
    }
    if parse_char_table_tsv(&after.chars).is_err() {
        return Err("改名后的角色表无法解析，已中止；未做任何修改".into());
    }
    let (before_stmts, before_diag) = syntax::parse_rgl_with_diags(&before.rgl);
    let (after_stmts, after_diag) = syntax::parse_rgl_with_diags(&after.rgl);
    if before_stmts.len() != after_stmts.len() {
        return Err("改名会改变剧本行数，无法保证引用安全，已中止；未做任何修改".into());
    }
    if after_diag.errors.len() > before_diag.errors.len() {
        return Err("改名会让剧本产生新的语法错误，已中止；未做任何修改".into());
    }
    if media_type == "Audio" {
        for (b, a) in before_stmts.iter().zip(after_stmts.iter()) {
            if let (
                Some(RglSection::Dialog { content: bc, .. }),
                Some(RglSection::Dialog { content: ac, .. }),
            ) = (&b.echo, &a.echo)
            {
                if bc != ac {
                    return Err("改名会影响剧本正文内容，已中止；未做任何修改".into());
                }
            }
        }
        if let Some(line) = first_remaining_audio_ref(&after.rgl, old) {
            return Err(format!(
                "剧本第 {line} 行仍有无法确认归属的「{old}」引用，已中止；未做任何修改"
            ));
        }
    }
    // 再跑一次同类型广播：仍有命中说明存在没被安全识别的旧引用，宁可中止也不半改。
    let mut probe = after.clone();
    let leftovers = rename_media(&mut probe, media_type, old, "__mw_rename_probe__");
    if leftovers.total() > 0 {
        return Err(format!(
            "仍有 {} 处对「{old}」的引用无法确认归属，已中止；未做任何修改",
            leftovers.total()
        ));
    }
    Ok(())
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
    doc.rgl = export_rgl_preserving(&stmts, None).0;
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
    let (text, extra) = export_rgl_preserving(&stmts, None);
    doc.rgl = text;
    n + extra
}

fn rewrite_rgl_audio(doc: &mut ProjectDoc, old: &str, new: &str) -> usize {
    let (mut stmts, _diag) = syntax::parse_rgl_with_diags(&doc.rgl);
    let n = broadcast_sound(&mut stmts, old, new);
    let (text, extra) = export_rgl_preserving(&stmts, Some((old, new)));
    doc.rgl = text;
    n + extra
}

/// 逐行还原 RGL：
/// - 解析不了的行按原文保留，保证不丢行；
/// - `<全局:…>` / `<音效预设:…>` 指令沿用原版规范化（导出为 `# <…>`）；
/// - 角色头里的 `<节奏音=…>` / `<音效魔术=…>` 标签不会在导出时丢失；
/// - Audio 改名时额外改写指令/角色头里的节奏音素材名，正文里的普通文字不动。
fn export_rgl_preserving(
    stmts: &[Statement],
    audio: Option<(&str, &str)>,
) -> (String, usize) {
    let mut out = Vec::with_capacity(stmts.len());
    let mut extra = 0usize;
    for st in stmts {
        let mut raw = st.raw.clone();
        if let Some((old, new)) = audio {
            let (next, n) = rewrite_audio_refs_in_line(&raw, old, new);
            if n > 0 {
                raw = next;
                extra += n;
            }
        }
        let line = match &st.echo {
            None | Some(RglSection::Exception { .. }) => raw,
            Some(section) => {
                let t = raw.trim_start();
                let was_sound_header = syntax::sound_header(&raw).is_some();
                if t.starts_with('<') && was_sound_header {
                    format!("# {}", raw.trim())
                } else if t.starts_with('[') && was_sound_header {
                    let mut exported = export_section(section).unwrap_or_default();
                    let tags = header_sound_tags(&raw);
                    if !tags.is_empty() {
                        if let Some(pos) = exported.find(']') {
                            exported.insert_str(pos + 1, &tags.join(""));
                        }
                    }
                    exported
                } else if matches!(section, RglSection::Comment { .. }) && raw != st.raw {
                    raw
                } else {
                    export_section(section).unwrap_or_default()
                }
            }
        };
        out.push(line);
    }
    (out.join("\n"), extra)
}

fn is_directive_line(t: &str) -> bool {
    let lower = t.to_ascii_lowercase();
    t.starts_with('<')
        && (t.starts_with("<全局")
            || lower.starts_with("<global")
            || t.starts_with("<音效预设")
            || lower.starts_with("<soundpreset"))
}

/// 改写一行里“确认属于音频资源引用”的节奏音素材名；普通正文/其他标签一律不碰。
fn rewrite_audio_refs_in_line(raw: &str, old: &str, new: &str) -> (String, usize) {
    let trimmed = raw.trim_start();
    if trimmed.is_empty() {
        return (raw.to_string(), 0);
    }
    let lead_len = raw.len() - trimmed.len();
    if let Some(after_hash) = trimmed.strip_prefix('#') {
        let rest = after_hash.trim_start();
        let off = lead_len + 1 + (after_hash.len() - rest.len());
        if is_directive_line(rest) {
            let (next, n) = rewrite_directive_line(rest, old, new);
            return if n > 0 {
                (format!("{}{}", &raw[..off], next), n)
            } else {
                (raw.to_string(), 0)
            };
        }
        if let Some(vs) = legacy_beat_value_start(rest) {
            let end = beat_token_end(rest, vs);
            let (repl, n) = rewrite_beat_token(&rest[vs..end], old, new);
            if n > 0 {
                return (
                    format!("{}{}{}{}", &raw[..off], &rest[..vs], repl, &rest[end..]),
                    n,
                );
            }
        }
        return (raw.to_string(), 0);
    }
    if is_directive_line(trimmed) {
        let (next, n) = rewrite_directive_line(trimmed, old, new);
        return if n > 0 {
            (format!("{}{}", &raw[..lead_len], next), n)
        } else {
            (raw.to_string(), 0)
        };
    }
    if trimmed.starts_with('[') {
        if let Some(colon) = header_colon_pos(trimmed) {
            let (prefix, n) = rewrite_beat_assignments(&trimmed[..colon], old, new);
            if n > 0 {
                return (
                    format!("{}{}{}", &raw[..lead_len], prefix, &trimmed[colon..]),
                    n,
                );
            }
        }
    }
    (raw.to_string(), 0)
}

fn rewrite_directive_line(t: &str, old: &str, new: &str) -> (String, usize) {
    let lower = t.to_ascii_lowercase();
    let preset = t.starts_with("<音效预设") || lower.starts_with("<soundpreset");
    if preset {
        // 预设名后面第一个等号起才是变声/节奏音参数，避免把预设名当成节奏音名。
        if let Some((idx, ch)) = t.char_indices().find(|(_, c)| *c == '=' || *c == '＝') {
            let eq = idx + ch.len_utf8();
            let (tail, n) = rewrite_beat_assignments(&t[eq..], old, new);
            if n > 0 {
                return (format!("{}{}", &t[..eq], tail), n);
            }
        }
        return (t.to_string(), 0);
    }
    rewrite_beat_assignments(t, old, new)
}

fn legacy_beat_value_start(t: &str) -> Option<usize> {
    let lower = t.to_ascii_lowercase();
    let klen = if t.starts_with("节奏音") {
        "节奏音".len()
    } else if lower.starts_with("beat") {
        4
    } else {
        return None;
    };
    let mut i = klen;
    while let Some(ch) = t[i..].chars().next() {
        if ch.is_whitespace() {
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    let ch = t[i..].chars().next()?;
    if ch != ':' && ch != '：' {
        return None;
    }
    i += ch.len_utf8();
    while let Some(ch) = t[i..].chars().next() {
        if ch.is_whitespace() {
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    Some(i)
}

fn header_colon_pos(t: &str) -> Option<usize> {
    let close = t.find(']')?;
    let start = close + 1;
    let mut in_angle = false;
    let mut prev = '\0';
    for (off, ch) in t[start..].char_indices() {
        let pos = start + off;
        if ch == '<' && !in_angle {
            in_angle = true;
        } else if ch == '>' && in_angle {
            in_angle = false;
        } else if !in_angle && (ch == ':' || ch == '：') && prev != '\\' {
            return Some(pos);
        }
        prev = ch;
    }
    None
}

fn header_sound_tags(raw: &str) -> Vec<String> {
    let t = raw.trim_start();
    if !t.starts_with('[') {
        return Vec::new();
    }
    let Some(close) = t.find(']') else {
        return Vec::new();
    };
    let mut i = close + 1;
    let mut out = Vec::new();
    while i < t.len() && t[i..].starts_with('<') {
        let Some(rel) = t[i + 1..].find('>') else {
            break;
        };
        let end = i + 1 + rel + 1;
        let tag = &t[i..end];
        if is_sound_tag(tag) {
            out.push(tag.to_string());
        }
        i = end;
    }
    out
}

fn is_sound_tag(tag: &str) -> bool {
    let inner = tag.trim_start_matches('<').trim_end_matches('>');
    let head = inner.split(['=', '＝']).next().unwrap_or("").trim();
    head == "音效魔术"
        || head == "节奏音"
        || head.eq_ignore_ascii_case("soundmagic")
        || head.eq_ignore_ascii_case("beat")
}

fn inside_quotes(text: &str, pos: usize) -> bool {
    let mut quote = None;
    let mut esc = false;
    for ch in text[..pos].chars() {
        if let Some(q) = quote {
            if esc {
                esc = false;
            } else if ch == '\\' {
                esc = true;
            } else if ch == q {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        }
    }
    quote.is_some()
}

fn rewrite_beat_assignments(text: &str, old: &str, new: &str) -> (String, usize) {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?:节奏音|\b(?i:beat)\b)\s*[=＝]\s*").expect("valid beat assignment regex")
    });
    let mut out = String::with_capacity(text.len());
    let mut last = 0usize;
    let mut count = 0usize;
    for m in re.find_iter(text) {
        if m.start() < last || inside_quotes(text, m.start()) {
            continue;
        }
        let tok_end = beat_token_end(text, m.end());
        out.push_str(&text[last..m.end()]);
        let (repl, n) = rewrite_beat_token(&text[m.end()..tok_end], old, new);
        out.push_str(&repl);
        count += n;
        last = tok_end;
    }
    out.push_str(&text[last..]);
    (out, count)
}

fn beat_token_end(text: &str, start: usize) -> usize {
    if start >= text.len() {
        return start;
    }
    let first = text[start..].chars().next().unwrap();
    if first == '"' || first == '\'' {
        let q = first;
        let mut i = start + q.len_utf8();
        let mut esc = false;
        while i < text.len() {
            let ch = text[i..].chars().next().unwrap();
            i += ch.len_utf8();
            if esc {
                esc = false;
                continue;
            }
            if ch == '\\' {
                esc = true;
                continue;
            }
            if ch == q {
                break;
            }
        }
        return i;
    }
    let rest = &text[start..];
    let lower = rest.to_ascii_lowercase();
    let plen = if rest.starts_with("随机打字音") {
        Some("随机打字音".len())
    } else if lower.starts_with("random") {
        Some(6)
    } else {
        None
    };
    if let Some(plen) = plen {
        let after = &rest[plen..];
        let ws = after.len() - after.trim_start().len();
        if let Some(open) = after[ws..].chars().next() {
            if open == '(' || open == '（' {
                let close = if open == '(' { ')' } else { '）' };
                let mut i = start + plen + ws + open.len_utf8();
                let mut depth = 1i32;
                let mut quote: Option<char> = None;
                let mut esc = false;
                while i < text.len() {
                    let ch = text[i..].chars().next().unwrap();
                    i += ch.len_utf8();
                    if let Some(q) = quote {
                        if esc {
                            esc = false;
                        } else if ch == '\\' {
                            esc = true;
                        } else if ch == q {
                            quote = None;
                        }
                        continue;
                    }
                    if ch == '"' || ch == '\'' {
                        quote = Some(ch);
                        continue;
                    }
                    if ch == open {
                        depth += 1;
                    } else if ch == close {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                }
                return i;
            }
        }
    }
    let mut i = start;
    while i < text.len() {
        let ch = text[i..].chars().next().unwrap();
        if ch.is_whitespace() || matches!(ch, '>' | '<' | ',' | '，' | '}' | ';') {
            break;
        }
        i += ch.len_utf8();
    }
    i
}

fn needs_quote_beat(name: &str) -> bool {
    name.chars().any(|c| {
        c.is_whitespace()
            || matches!(
                c,
                ',' | '，' | '"' | '\\' | '<' | '>' | '(' | ')' | '（' | '）'
            )
    })
}

fn quote_beat_with(q: Option<char>, name: &str) -> String {
    if let Some('\'') = q {
        format!("'{}'", name.replace('\\', "\\\\").replace('\'', "\\'"))
    } else if q.is_some() || needs_quote_beat(name) {
        serde_json::to_string(name)
            .unwrap_or_else(|_| format!("\"{}\"", name.replace('"', "\\\"")))
    } else {
        name.to_string()
    }
}

fn unquote_beat(trimmed: &str) -> (String, Option<char>) {
    let mut chars = trimmed.chars();
    let first = chars.next();
    if (first == Some('"') || first == Some('\'')) && trimmed.len() >= 2 {
        let q = first.unwrap();
        if trimmed.ends_with(q) {
            if q == '"' {
                if let Ok(s) = serde_json::from_str::<String>(trimmed) {
                    return (s, Some(q));
                }
            }
            let inner = &trimmed[q.len_utf8()..trimmed.len() - q.len_utf8()];
            let mut out = String::new();
            let mut it = inner.chars();
            while let Some(c) = it.next() {
                if c == '\\' {
                    match it.next() {
                        Some('\\') => out.push('\\'),
                        Some('\'') if q == '\'' => out.push('\''),
                        Some('"') if q == '"' => out.push('"'),
                        Some(other) => {
                            out.push('\\');
                            out.push(other);
                        }
                        None => out.push('\\'),
                    }
                } else {
                    out.push(c);
                }
            }
            return (out, Some(q));
        }
    }
    (trimmed.to_string(), None)
}

fn rewrite_single_pool_item(item: &str, old: &str, new: &str) -> (String, usize) {
    let lead_len = item.len() - item.trim_start().len();
    let trail_len = item.len() - item.trim_end().len();
    if lead_len + trail_len >= item.len() {
        return (item.to_string(), 0);
    }
    let core = &item[lead_len..item.len() - trail_len];
    let (name, q) = unquote_beat(core);
    if name != old {
        return (item.to_string(), 0);
    }
    let repl = quote_beat_with(q, new);
    (
        format!(
            "{}{}{}",
            &item[..lead_len],
            repl,
            &item[item.len() - trail_len..]
        ),
        1,
    )
}

fn rewrite_pool_items(inner: &str, old: &str, new: &str) -> (String, usize) {
    let mut out = String::with_capacity(inner.len());
    let mut start = 0usize;
    let mut count = 0usize;
    let mut quote: Option<char> = None;
    let mut esc = false;
    for (idx, ch) in inner.char_indices() {
        if let Some(q) = quote {
            if esc {
                esc = false;
            } else if ch == '\\' {
                esc = true;
            } else if ch == q {
                quote = None;
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            continue;
        }
        if ch == ',' || ch == '，' {
            let (repl, n) = rewrite_single_pool_item(&inner[start..idx], old, new);
            out.push_str(&repl);
            out.push(ch);
            count += n;
            start = idx + ch.len_utf8();
        }
    }
    let (repl, n) = rewrite_single_pool_item(&inner[start..], old, new);
    out.push_str(&repl);
    count += n;
    (out, count)
}

fn rewrite_beat_token(token: &str, old: &str, new: &str) -> (String, usize) {
    if token.is_empty() {
        return (token.to_string(), 0);
    }
    let lead_len = token.len() - token.trim_start().len();
    let trail_len = token.len() - token.trim_end().len();
    if lead_len + trail_len >= token.len() {
        return (token.to_string(), 0);
    }
    let core = &token[lead_len..token.len() - trail_len];
    let lead = &token[..lead_len];
    let trail = &token[token.len() - trail_len..];
    let lower = core.to_ascii_lowercase();
    let pool_prefix = if core.starts_with("随机打字音") {
        Some("随机打字音".len())
    } else if lower.starts_with("random") {
        Some(6)
    } else {
        None
    };
    if let Some(plen) = pool_prefix {
        let rest = &core[plen..];
        let ws = rest.len() - rest.trim_start().len();
        if let Some(open) = rest[ws..].chars().next() {
            if open == '(' || open == '（' {
                let close = if open == '(' { ')' } else { '）' };
                if core.ends_with(close) {
                    let open_idx = plen + ws + open.len_utf8();
                    let close_idx = core.len() - close.len_utf8();
                    if open_idx <= close_idx {
                        let inner = &core[open_idx..close_idx];
                        let (new_inner, count) = rewrite_pool_items(inner, old, new);
                        if count > 0 {
                            return (
                                format!(
                                    "{}{}{}{}{}",
                                    lead,
                                    &core[..open_idx],
                                    new_inner,
                                    &core[close_idx..],
                                    trail
                                ),
                                count,
                            );
                        }
                        return (token.to_string(), 0);
                    }
                }
            }
        }
    }
    let (name, q) = unquote_beat(core);
    if name == old {
        let repl = quote_beat_with(q, new);
        return (format!("{}{}{}", lead, repl, trail), 1);
    }
    (token.to_string(), 0)
}

fn first_remaining_audio_ref(text: &str, old: &str) -> Option<usize> {
    let (stmts, _) = syntax::parse_rgl_with_diags(text);
    for st in &stmts {
        if let Some(RglSection::Dialog { sound_set, .. }) = &st.echo {
            for (_, entry) in sound_set.iter() {
                match entry {
                    RglSoundEntry::Eff(e) if e.sound.as_str() == old => return Some(st.line),
                    RglSoundEntry::Asterisk(a) if a.sound.as_deref() == Some(old) => {
                        return Some(st.line)
                    }
                    _ => {}
                }
            }
        }
        let (_, n) = rewrite_audio_refs_in_line(&st.raw, old, "__mw_rename_probe__");
        if n > 0 {
            return Some(st.line);
        }
    }
    None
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

    #[test]
    fn audio_rename_checked_syncs_directives_and_keeps_plain_text() {
        let media = "下雨音效 = Audio(filepath='@/audio/rain.wav',volume=100)\n\
下雨音效2 = Audio(filepath='@/audio/rain2.wav',volume=100)\n";
        let chars = "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n";
        let rgl = "[旁白]:窗外下雨音效真好听，下雨音效2也不错。{下雨音效;5}{下雨音效2}\n\
<全局:节奏音=下雨音效 每几轮播放一次节奏音=2 从第几句开始=1 模式=叠加>\n\
<音效预设:夜雨=机器人 强度=80 节奏音=下雨音效 句数=3>\n\
[旁白]<节奏音=下雨音效>:正文里也提到了下雨音效\n\
# 节奏音:下雨音效 每几轮播放一次节奏音=3\n\
[旁白]:随机{下雨音效}\n";
        let mut d = doc(media, chars, rgl);
        let c = rename_media_checked(&mut d, "Audio", "下雨音效", "下雨2音效").unwrap();
        // 2 条对话音效 + 全局节奏音 + 音效预设 + 角色头节奏音 + 旧注释节奏音
        assert_eq!(c.logfile, 6, "counts={c:?}\nrgl={}", d.rgl);
        assert_eq!(c.mediadef, 0);
        assert!(d.media.contains("下雨2音效 = Audio(filepath='@/audio/rain.wav'"));
        assert!(d.media.contains("下雨音效2 = Audio(filepath='@/audio/rain2.wav'"));
        // 普通正文里的同名文字、前缀相同的其他资源都不能被改
        assert!(d.rgl.contains("窗外下雨音效真好听，下雨音效2也不错"), "{}", d.rgl);
        assert!(d.rgl.contains("{下雨音效2}"), "{}", d.rgl);
        assert!(d.rgl.contains("正文里也提到了下雨音效"), "{}", d.rgl);
        assert!(d.rgl.contains("{下雨2音效;5}"), "{}", d.rgl);
        assert!(d.rgl.contains("{下雨2音效}"), "{}", d.rgl);
        assert!(d.rgl.contains("节奏音=下雨2音效 每几轮"), "{}", d.rgl);
        assert!(d.rgl.contains("节奏音=下雨2音效 句数=3"), "{}", d.rgl);
        assert!(d.rgl.contains("[旁白]<节奏音=下雨2音效>:"), "{}", d.rgl);
        assert!(d.rgl.contains("节奏音:下雨2音效 每几轮"), "{}", d.rgl);
    }

    #[test]
    fn audio_rename_checked_handles_random_pool_and_rejects_unsafe_cases() {
        let media = "雨声 = Audio(filepath='@/a.wav',volume=100)\n雨声2 = Audio(filepath='@/b.wav',volume=100)\n";
        let chars = "Name\tSubtype\tAnimation\tBubble\n旁白\tdefault\tNA\tNA\n";
        let rgl = "<全局:节奏音=随机打字音(雨声,雨声2) 每几轮播放一次节奏音=2 模式=叠加>\n\
[旁白]:普通文本里的雨声和雨声2。\n";
        let mut d = doc(media, chars, rgl);
        let c = rename_media_checked(&mut d, "Audio", "雨声", "雨声新").unwrap();
        assert_eq!(c.logfile, 1, "rgl={}", d.rgl);
        assert!(d.rgl.contains("随机打字音(雨声新,雨声2)"), "{}", d.rgl);
        assert!(d.rgl.contains("普通文本里的雨声和雨声2"), "{}", d.rgl);

        // 新名与其他素材冲突：拒绝且不改动
        let mut d = doc(media, chars, rgl);
        let before = d.clone();
        let err = rename_media_checked(&mut d, "Audio", "雨声", "雨声2").unwrap_err();
        assert!(err.contains("已经有叫"), "{err}");
        assert_eq!(d, before);
        // 非法字符
        let err = rename_media_checked(&mut d, "Audio", "雨声", "坏=名").unwrap_err();
        assert!(err.contains("不能用于脚本引用"), "{err}");
        assert_eq!(d, before);
        // 找不到旧定义
        let err = rename_media_checked(&mut d, "Audio", "不存在", "新名").unwrap_err();
        assert!(err.contains("找不到"), "{err}");
        assert_eq!(d, before);
        // 与内置节奏音重名：引用归属有歧义，拒绝
        let media2 = "木鱼 = Audio(filepath='@/m.wav',volume=100)\n";
        let mut d = doc(media2, chars, "[旁白]:{木鱼}\n");
        let before = d.clone();
        let err = rename_media_checked(&mut d, "Audio", "木鱼", "木鱼2").unwrap_err();
        assert!(err.contains("内置节奏音"), "{err}");
        assert_eq!(d, before);
        // 含旧名但无法解析的行：无法确认引用归属，拒绝
        let mut d = doc(media, chars, "这一行解析不了 {雨声}\n");
        let before = d.clone();
        let err = rename_media_checked(&mut d, "Audio", "雨声", "雨声新").unwrap_err();
        assert!(err.contains("第 1 行"), "{err}");
        assert_eq!(d, before);
    }

    #[test]
    fn sound_header_tags_survive_other_renames() {
        let mut d = doc(
            "A_正常 = Animation(filepath='a.png')\n",
            "Name\tSubtype\tAnimation\tBubble\nA\tdefault\tA_正常\tNA\n",
            "[A]<节奏音=木鱼>:你好\n",
        );
        let c = rename_media(&mut d, "Animation", "A_正常", "A_喜");
        assert_eq!(c.chartab, 1);
        assert!(d.rgl.contains("<节奏音=木鱼>"), "{}", d.rgl);
        assert!(d.rgl.starts_with("[A]"), "{}", d.rgl);
    }
}
