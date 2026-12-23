//! 从回声剧本中只读提取带引号声音标记的路径信息。
use super::regexes::{re_dialogue, re_sound_dialogue, re_sound_file};

/// 只读原版对白结尾的带引号声音标记。正文、指定发言和同名媒体引用不参与路径替换。
pub fn sound_paths(text: &str) -> Vec<crate::media::MediaPath<'_>> {
    // 引用必须借用原文，不能从去掉音效头的临时字符串计算路径位置。
    let mut paths = vec![];
    for (i, raw) in text.trim_start_matches('\u{feff}').lines().enumerate() {
        let line = raw.trim();
        let Some(cap) = re_dialogue().captures(line).or_else(|| {
            crate::syntax::sound_header(line)?;
            re_sound_dialogue().captures(line)
        }) else {
            continue;
        };
        let Some(tail) = cap.get(5) else { continue };
        for c in re_sound_file().captures_iter(tail.as_str()) {
            let value = c.get(1).or_else(|| c.get(2)).unwrap().as_str();
            let start = value.as_ptr() as usize - text.as_ptr() as usize;
            paths.push(crate::media::MediaPath {
                line: i + 1,
                name: cap.get(1).unwrap().as_str(),
                field: "sound",
                value,
                span: start..start + value.len(),
            });
        }
    }
    paths
}
