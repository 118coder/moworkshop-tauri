//! 三段文本的改了就写回包装与规范化辅助。
use super::audio::rewrite_audio_refs_in_line;
use super::beat::header_sound_tags;
use super::rgl::broadcast_sound;
use crate::echo_log::{export_section, RglSection};
use crate::media::{export_char_table_tsv, export_media_def, parse_char_table_tsv, parse_media_def};
use crate::model::{CharacterTable, MediaObject, ProjectDoc, Statement};
use crate::syntax;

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
pub(super) fn rename_definition(doc: &mut ProjectDoc, old: &str, new: &str) {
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

pub(super) fn normalize_all(doc: &mut ProjectDoc) {
    if let Ok(media) = parse_media_def(&doc.media) {
        doc.media = export_media_def(&media);
    }
    if let Ok(table) = parse_char_table_tsv(&doc.chars) {
        doc.chars = export_char_table_tsv(&table);
    }
    let (stmts, _) = syntax::parse_rgl_with_diags(&doc.rgl);
    doc.rgl = export_rgl_preserving(&stmts, None).0;
}

pub(super) fn rewrite_media(
    doc: &mut ProjectDoc,
    mut f: impl FnMut(&mut Vec<MediaObject>) -> usize,
) -> usize {
    let Ok(mut media) = parse_media_def(&doc.media) else {
        return 0;
    };
    let n = f(&mut media);
    // 原版保存工程时总是整段重导出（会顺带规范化），这里保持一致，
    // 否则「0 命中的更名」会让文本停在未规范化的旧状态，导出结果与原版不一致。
    doc.media = export_media_def(&media);
    n
}

pub(super) fn rewrite_chars(
    doc: &mut ProjectDoc,
    mut f: impl FnMut(&mut CharacterTable) -> usize,
) -> usize {
    let Ok(mut table) = parse_char_table_tsv(&doc.chars) else {
        return 0;
    };
    let n = f(&mut table);
    doc.chars = export_char_table_tsv(&table);
    n
}

pub(super) fn rewrite_rgl(
    doc: &mut ProjectDoc,
    mut f: impl FnMut(&mut Vec<Statement>) -> usize,
) -> usize {
    let (mut stmts, _diag) = syntax::parse_rgl_with_diags(&doc.rgl);
    let n = f(&mut stmts);
    let (text, extra) = export_rgl_preserving(&stmts, None);
    doc.rgl = text;
    n + extra
}

pub(super) fn rewrite_rgl_audio(doc: &mut ProjectDoc, old: &str, new: &str) -> usize {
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
