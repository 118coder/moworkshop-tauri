//! 生成 `.rgl` 对白与角色表。
use super::clean::speech_to_rgl;
use super::format::ChatLine;
use std::collections::HashMap;

/// 生成回声工坊 .rgl 剧本（对话行）
pub fn to_rgl(lines: &[ChatLine]) -> String {
    let mut out = String::from("# 由 EchoForge 从聊天日志导入\n");
    for l in lines {
        let speaker = l
            .speaker
            .replace([']', '['], "")
            .replace(',', "，");
        // 多行内容用 Echo 的 `#` 手动换行标记（clear_speech 语义）。
        if l.text.is_empty() {
            continue;
        }
        let text = speech_to_rgl(&l.text);
        out.push_str(&format!("[{}]:{}\n", speaker, text));
    }
    out
}

/// 生成配套角色表（每个说话人一行，立绘/气泡留空待用户填）
/// 顺序对齐 Echo StoryImporter：按发言条数降序，同频保持首次出现顺序。
pub fn to_char_table(lines: &[ChatLine]) -> String {
    let mut out = String::from(
        "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHeader\tHitPoint\n",
    );
    let mut order: Vec<(String, usize)> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for l in lines {
        let speaker = l.speaker.replace('\t', " ");
        if let Some(&i) = index.get(&speaker) {
            order[i].1 += 1;
        } else {
            index.insert(speaker.clone(), order.len());
            order.push((speaker, 1));
        }
    }
    order.sort_by_key(|entry| std::cmp::Reverse(entry.1));
    for (speaker, _) in order {
        out.push_str(&format!(
            "{}\tdefault\tNA\tNA\tNA\t0\t0\tInit\tInit\n",
            speaker
        ));
    }
    out
}
