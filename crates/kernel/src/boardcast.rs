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

// 更名广播能力子模块：保持 `boardcast.rs` 作为公共入口/控制器，
// 所有原 `crate::boardcast::*` 公共路径继续可用。
#[path = "features/boardcast/audio.rs"]
mod audio;
#[path = "features/boardcast/beat.rs"]
mod beat;
#[path = "features/boardcast/chars.rs"]
mod chars;
#[path = "features/boardcast/media.rs"]
mod media;
#[path = "features/boardcast/normalize.rs"]
mod normalize;
#[path = "features/boardcast/rgl.rs"]
mod rgl;
#[path = "features/boardcast/validate.rs"]
mod validate;
#[cfg(test)]
#[path = "features/boardcast/tests.rs"]
mod tests;

use crate::model::ProjectDoc;
use chars::broadcast_chartab;
use media::{handle_animation, handle_bubble, handle_pos, handle_target, handle_text};
use normalize::{
    normalize_all, rename_definition, rewrite_chars, rewrite_media, rewrite_rgl, rewrite_rgl_audio,
};
use rgl::{
    broadcast_animation, broadcast_background, broadcast_bubble, broadcast_char_name,
    broadcast_clear, broadcast_move, broadcast_music, broadcast_subtype,
};
use serde_json::{json, Value};
use validate::{validate_media_rename, validate_media_rename_result};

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
