//! 导入模块回归测试（从 `importer.rs` 拆出）。
use super::*;

#[test]
fn qq_export() {
    let log = "2023-06-20 15:50:30 冒险者(12345)\n我推开了门\n里面很黑\n2023-06-20 15:51:02 法师<admin>\n点火！";
    let lines = parse_log(log, LogFormat::Auto).unwrap();
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].speaker, "冒险者");
    assert_eq!(lines[0].text, "我推开了门\n里面很黑");
    assert_eq!(lines[1].speaker, "法师");
}

#[test]
fn seal_dice_raw() {
    let log =
        "KP(999) 2023/05/31 00:23:52\n骰子结果 1d100=45\n冒险者(123) 2023/05/31 00:24:10\n好险";
    let lines = parse_log(log, LogFormat::Auto).unwrap();
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].speaker, "KP");
    assert_eq!(lines[0].text, "骰子结果 1d100=45");
}

#[test]
fn export_rgl_and_table() {
    let log = "2023-06-20 15:50:30 冒险者(123)\n你好\n2023-06-20 15:51:00 KP(999)\n欢迎";
    let lines = parse_log(log, LogFormat::Auto).unwrap();
    let rgl = to_rgl(&lines);
    assert!(rgl.contains("[冒险者]:你好"));
    assert!(rgl.contains("[KP]:欢迎"));
    let tsv = to_char_table(&lines);
    assert!(tsv.contains("冒险者\tdefault"));
}

#[test]
fn emojis_are_removed_like_echo_story_importer() {
    assert_eq!(remove_emojis("😀你好👍🏽！❤️"), "你好！");
    assert_eq!(remove_emojis("👨‍👩‍👧家庭"), "家庭");
    let log = "2023-06-20 15:50:30 冒险者😀(123)\n我推开了门🚪\n2023-06-20 15:51:00 法师(456)\n好的👌";
    let lines = parse_log(log, LogFormat::Auto).unwrap();
    assert_eq!(lines[0].speaker, "冒险者");
    assert_eq!(lines[0].text, "我推开了门");
    assert_eq!(lines[1].text, "好的");
}

#[test]
fn rendered_log_id_is_name_group_and_parenthesized_id_is_ignored() {
    // Echo StoryImporter Rendered: ID = \"$3\" = name；括号内旧 id 不参与身份归并。
    let log = "2023/06/20 15:50:30 <甲(1)>:一\n<甲(2)>:二\n2023/06/20 15:50:31 <乙>:三";
    let lines = parse_log(log, LogFormat::Rendered).unwrap();
    assert_eq!(lines.len(), 3);
    assert_eq!(lines[0].speaker, "甲");
    assert_eq!(lines[1].speaker, "甲", "同名的 (1)/(2) 应并为同一角色");
    assert_eq!(lines[2].speaker, "乙");
    // Rendered 的多行续行（add 分支）归属上一位发言者。
    let log = "2023/06/20 15:50:30 <甲(1)>:一\n续行";
    let lines = parse_log(log, LogFormat::Rendered).unwrap();
    assert_eq!(lines[0].text, "一\n续行");
}

#[test]
fn rgloid_names_drop_subtype_and_parenthetical_and_keep_order() {
    let log = "# 说明\n<background>:黑\n[甲.笑,乙]<cross=12>:一\n[甲.哭]:二\n[丙(60).害怕]:三\n[乙]:四";
    let lines = parse_log(log, LogFormat::RGLoid).unwrap();
    assert_eq!(
        lines.iter().map(|l| l.speaker.as_str()).collect::<Vec<_>>(),
        vec!["甲", "甲", "丙", "乙"]
    );
    let tsv = to_char_table(&lines);
    let rows: Vec<&str> = tsv.lines().skip(1).collect();
    // Echo get_charactor_ID 按出现次数降序（甲 2 次在前），同频按首次出现。
    assert_eq!(rows.len(), 3);
    assert!(rows[0].starts_with("甲\tdefault"));
}

#[test]
fn multiline_speech_uses_hash_cleanup_and_clean_speech_matches_echo() {
    assert_eq!(clean_speech(""), " ");
    assert_eq!(clean_speech("第一行\n第二行\n"), "第一行#第二行");
    assert_eq!(clean_speech("引号\"和\\反斜杠"), "引号和反斜杠");
    let lines = parse_log(
        "2023-06-20 15:50:30 甲(1)\n第一行\n第二行\n\"引号\"\\",
        LogFormat::QQExport,
    )
    .unwrap();
    assert_eq!(lines[0].text, "第一行\n第二行\n\"引号\"\\");
    let rgl = to_rgl(&lines);
    // 换行 -> #；""、\ 移除；其他控制符按安全规则转全角。
    assert!(rgl.contains("[甲]:第一行#第二行#引号"), "{}", rgl);
    assert!(!rgl.contains('\\'));
    // 角色表 SpeechRate/PitchRate 对齐 Echo NewProject 的默认 0。
    let tsv = to_char_table(&lines);
    assert!(tsv.contains("甲\tdefault\tNA\tNA\tNA\t0\t0"), "{}", tsv);
}
