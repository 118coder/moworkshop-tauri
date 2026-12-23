//! 回声工坊 `RplGenLog` 解析/还原单元测试。

use super::*;

fn sec(line: &str) -> RglSection {
    parse_line_section(line)
}

#[test]
fn dialog_matches_python_shape() {
    let s = sec(r#"[张安翔(60).害怕,KP]:“你好”<w2w=2>{音效;5}"#);
    match s {
        RglSection::Dialog {
            charactor_set,
            ab_method,
            content,
            tx_method,
            sound_set,
        } => {
            assert_eq!(charactor_set[0].1.name, "张安翔");
            assert_eq!(charactor_set[0].1.subtype, "害怕");
            assert_eq!(charactor_set[0].1.alpha, Some(60));
            assert_eq!(charactor_set[1].1.subtype, "default");
            assert_eq!(charactor_set[1].1.alpha, None);
            assert_eq!(
                ab_method,
                RglMethod {
                    method: "default".into(),
                    method_dur: RglDur::Default
                }
            );
            assert_eq!(content, "“你好”");
            assert_eq!(
                tx_method,
                RglMethod {
                    method: "w2w".into(),
                    method_dur: RglDur::Frames(2)
                }
            );
            assert_eq!(sound_set.len(), 1);
            match &sound_set[0].1 {
                RglSoundEntry::Eff(e) => {
                    assert_eq!(e.sound, "音效");
                    assert_eq!(e.delay, 5);
                }
                _ => panic!("应为普通音效"),
            }
            assert_eq!(
                export_section(&sec(r#"[张安翔(60).害怕,KP]:“你好”<w2w=2>{音效;5}"#)).unwrap(),
                r#"[张安翔(60).害怕,KP]:“你好”<w2w=2>{音效;5}"#
            );
        }
        other => panic!("应为 dialog: {:?}", other),
    }
}

#[test]
fn asterisk_and_plain_sound_keep_order() {
    let s = sec(r#"[骰子]:「检定」<all=0>{NA;*0.7}{桌上掷骰子的声音}"#);
    match s {
        RglSection::Dialog { sound_set, .. } => {
            assert_eq!(
                sound_set
                    .iter()
                    .map(|(k, _)| k.as_str())
                    .collect::<Vec<_>>(),
                vec!["*", "0"]
            );
            match &sound_set[0].1 {
                RglSoundEntry::Asterisk(a) => {
                    assert_eq!(a.sound.as_deref(), Some("NA"));
                    assert_eq!(a.time, Some(0.7));
                }
                _ => panic!("应为星标音频"),
            }
        }
        other => panic!("{:?}", other),
    }
    // 原版 str(0.7) == '0.7'，整数值补 .0
    assert_eq!(py_float(0.7), "0.7");
    assert_eq!(py_float(5.0), "5.0");
}

#[test]
fn tts_marks() {
    // 原版语义：整个正文就是一个音效框时，`(.+?)` 至少吞 1 个字符，框会被吞进 content
    match sec("[A]:{*}") {
        RglSection::Dialog {
            content, sound_set, ..
        } => {
            assert_eq!(content, "{*}");
            assert!(sound_set.is_empty());
        }
        other => panic!("{:?}", other),
    }
    match sec("[A]:你好{*}") {
        RglSection::Dialog { sound_set, .. } => {
            assert_eq!(sound_set.len(), 1);
            assert_eq!(sound_set[0].0, "{*}");
            match &sound_set[0].1 {
                RglSoundEntry::Asterisk(a) => {
                    assert_eq!(a.sound, None);
                    assert_eq!(a.time, None);
                    assert_eq!(a.specified_speech, None);
                }
                _ => panic!("应为星标"),
            }
            assert_eq!(export_section(&sec("[A]:你好{*}")).unwrap(), "[A]:你好{*}");
        }
        other => panic!("{:?}", other),
    }
    // {*指定发言}
    match sec("[A]:你好{*abc}") {
        RglSection::Dialog { sound_set, .. } => match &sound_set[0].1 {
            RglSoundEntry::Asterisk(a) => {
                assert_eq!(a.specified_speech.as_deref(), Some("abc"))
            }
            _ => panic!("应为星标"),
        },
        other => panic!("{:?}", other),
    }
    // {音效;*}：待合成
    match sec("[A]:你好{音效;*}") {
        RglSection::Dialog { sound_set, .. } => {
            assert_eq!(sound_set[0].0, "{*}");
            assert_eq!(
                export_section(&sec("[A]:你好{音效;*}")).unwrap(),
                "[A]:你好{音效;*}"
            );
        }
        other => panic!("{:?}", other),
    }
}

#[test]
fn place_and_set_sections() {
    assert_eq!(
        sec("<background><cross=30>:机场_外部"),
        RglSection::Background {
            bg_method: RglMethod {
                method: "cross".into(),
                method_dur: RglDur::Frames(30)
            },
            object: "机场_外部".to_string(),
        }
    );
    match sec(r#"<bubble>:地点气泡("","清晨·机场外")"#) {
        RglSection::Bubble {
            object: RglObj::Bubble(b),
            ..
        } => {
            assert_eq!(b.bubble, "地点气泡");
            assert_eq!(b.main_text, "清晨·机场外");
        }
        other => panic!("{:?}", other),
    }
    match sec("<set:tx_method_default>:<w2w=2>") {
        RglSection::Set {
            value_type, value, ..
        } => {
            assert_eq!(value_type, "method");
            assert!(matches!(value, RglSetValue::Method(_)));
        }
        other => panic!("{:?}", other),
    }
    assert_eq!(sec("<wait>:100"), RglSection::Wait { time: 100 });
    assert!(matches!(
        sec("<dice>:(试验,100,30,21)"),
        RglSection::Dice { .. }
    ));
    assert!(matches!(
        sec("<hitpoint>:(张安翔,10,10,7)"),
        RglSection::HitPoint { .. }
    ));
    assert_eq!(
        export_section(&sec("<BGM>:stop")).unwrap(),
        "<bgm>:stop",
        "原版导出固定小写 tag"
    );
}

#[test]
fn animation_group_and_move_regressions() {
    // 立绘分组：解析成有序 {"0","1"}，导出时不加引号（原版 anime_export）
    let line = "<animation><black_pass_up_major=30>:(张安翔,果汁)";
    let s = sec(line);
    match &s {
        RglSection::Animation {
            object: RglObj::Group(g),
            ..
        } => {
            assert_eq!(g[0].1.as_str(), Some("张安翔"));
            assert_eq!(g[1].1.as_str(), Some("果汁"));
        }
        other => panic!("{:?}", other),
    }
    assert_eq!(export_section(&s).unwrap(), line);

    // 位置表达式：绝对坐标
    let mv = sec("<move:FreePos_A>:(100,100)");
    match &mv {
        RglSection::Move { value, .. } => {
            assert_eq!(export_value(&value.pos1), "(100,100)");
            assert!(value.operator.is_none());
        }
        other => panic!("{:?}", other),
    }
    assert_eq!(export_section(&mv).unwrap(), "<move:FreePos_A>:(100,100)");

    // 位置表达式：下标
    let mv = sec("<move:X>:位置网格[7,3]");
    match &mv {
        RglSection::Move { value, .. } => match &value.pos1 {
            RglValue::Map(m) => {
                assert_eq!(
                    m.iter().find(|(k, _)| k == "object").unwrap().1.as_str(),
                    Some("$位置网格")
                );
            }
            other => panic!("{:?}", other),
        },
        other => panic!("{:?}", other),
    }
    assert_eq!(export_section(&mv).unwrap(), "<move:X>:位置网格[7,3]");

    // 加减运算
    assert_eq!(
        export_section(&sec("<move:X>:KP + (10,20)")).unwrap(),
        "<move:X>:KP+(10,20)"
    );
}

#[test]
fn table_dice_hitpoint_wait() {
    assert_eq!(
        export_section(&sec("<table:张安翔.害怕.Header>:标题")).unwrap(),
        "<table:张安翔.害怕.Header>:标题"
    );
    assert_eq!(
        export_section(&sec("<dice>:(A,100,NA,21),(B,20,5,3)")).unwrap(),
        "<dice>:(A,100,NA,21),(B,20,5,3)"
    );
    assert_eq!(
        export_section(&sec("<hitpoint>:(张安翔,10,3,7)")).unwrap(),
        "<hitpoint>:(张安翔,10,3,7)"
    );
    assert_eq!(export_section(&sec("<wait>: 60")).unwrap(), "<wait>:60");
    assert_eq!(
        export_section(&sec("<clear>:聊天窗")).unwrap(),
        "<clear>:聊天窗"
    );
}

#[test]
fn blank_and_comment() {
    assert_eq!(sec(""), RglSection::Blank);
    assert_eq!(
        sec("# 说明"),
        RglSection::Comment {
            content: " 说明".to_string()
        }
    );
    assert!(matches!(sec("乱写的行"), RglSection::Exception { .. }));
}
