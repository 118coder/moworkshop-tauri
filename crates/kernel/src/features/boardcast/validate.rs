//! 带前置校验与原子提交的更名辅助：校验旧/新素材定义、角色表与剧本安全性。
use super::audio::first_remaining_audio_ref;
use super::rename_media;
use crate::echo_log::RglSection;
use crate::media::{parse_char_table_tsv, parse_media_def};
use crate::model::ProjectDoc;
use crate::syntax;

const BUILTIN_BEATS: &[&str] = &[
    "关闭", "森林语", "泡泡语", "低声咕哝", "哒哒哒", "木鱼", "机械键盘", "像素跳音", "风铃",
    "电报码", "水滴",
];

pub(super) fn validate_media_rename(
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

pub(super) fn validate_media_rename_result(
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
