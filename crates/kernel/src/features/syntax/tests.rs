//! 剧本语法解析回归测试（从 `syntax.rs` 拆出的语法/指令/位置表达式测试集）。
//! 通过 `use super::*` 直接验证解析入口、标签与位置表达式的原有行为。
use super::*;

#[test]
fn sound_headers_keep_dialogue_and_line_numbers() {
    let text = "<音效预设:夜巡=机器人 强度=80>\n<全局:音效魔术=夜巡>\n[小明]<音效魔术=牛头人><cross=3><节奏音=木鱼>:你好<w2w=2>{'@/试音.wav';*2}\n[小青]\\:照常\n[甲]：正文<音效魔术=机器人>在此";
    let stmts = parse_rgl(text).unwrap();
    assert_eq!(stmts.len(), 5);
    assert_eq!(stmts[2].line, 3);
    assert_eq!(stmts[2].raw, text.lines().nth(2).unwrap());
    let plain = parse_rgl("[小明]<cross=3>:你好<w2w=2>{'@/试音.wav';*2}").unwrap();
    assert_eq!(stmts[2].kind, plain[0].kind);
    assert_eq!(stmts[2].echo, plain[0].echo);
    assert_eq!(stmts[3].kind, parse_rgl("[小青]:照常").unwrap()[0].kind);
    let sound = &crate::echo_log::sound_paths(text)[0];
    assert_eq!(&text[sound.span.clone()], "@/试音.wav");
    assert!(matches!(&stmts[4].kind, StatementKind::Dialog {text, ..} if text == "正文<音效魔术=机器人>在此"));
    let log = crate::rgpj::log_struct(text).unwrap();
    assert!(log["2"]["content"].as_str().unwrap().contains(&stmts[2].raw));
}

#[test]
fn english_sound_headers_keep_dialogue_and_line_numbers() {
    let text = "<soundpreset:nightwatch=机器人 mix=80>\n<global:soundmagic=nightwatch>\n[小明]<soundmagic=机器人><cross=3><beat=森林语 every=3 mode=replace>:你好<w2w=2>{'@/试音.wav';*2}\n[小青]\\:照常\n[甲]:正文<beat=森林语>在此";
    let stmts = parse_rgl(text).unwrap();
    assert_eq!(stmts.len(), 5);
    assert_eq!(stmts[2].line, 3);
    let plain = parse_rgl("[小明]<cross=3>:你好<w2w=2>{'@/试音.wav';*2}").unwrap();
    assert_eq!(stmts[2].kind, plain[0].kind);
    assert_eq!(stmts[2].echo, plain[0].echo);
    assert_eq!(stmts[3].kind, parse_rgl("[小青]:照常").unwrap()[0].kind);
    assert!(matches!(&stmts[4].kind, StatementKind::Dialog {text, ..} if text == "正文<beat=森林语>在此"));
}

#[test]
fn parse_basic_dialog() {
    let s = "[KP]<black=30>:你好<w2w=2>{音效;5}";
    let k = parse_line(s, &mut Diagnostics::default(), 1).unwrap();
    match k {
        StatementKind::Dialog {
            characters,
            inline_method,
            text,
            text_effect,
            sounds,
        } => {
            assert_eq!(characters[0].name, "KP");
            assert_eq!(inline_method.unwrap().method, "black");
            assert_eq!(text, "你好");
            assert_eq!(text_effect.unwrap().method, "w2w");
            assert_eq!(sounds[0].delay, Some(5));
        }
        _ => panic!("应为对话行"),
    }
}

#[test]
fn parse_multi_char_and_subtype() {
    let s = "[张安翔(60).害怕,KP(30)]:测试";
    let k = parse_line(s, &mut Diagnostics::default(), 1).unwrap();
    match k {
        StatementKind::Dialog { characters, .. } => {
            assert_eq!(characters.len(), 2);
            assert_eq!(characters[0].subtype.as_deref(), Some("害怕"));
            assert_eq!(characters[0].alpha, Some(60));
            assert_eq!(characters[1].name, "KP");
        }
        _ => panic!("应为对话行"),
    }
}

#[test]
fn parse_pos_expressions() {
    match parse_pos_expr("KP立绘位置 - (100,100)").unwrap() {
        PosExpr::Binary(_, PosOp::Sub, _) => {}
        _ => panic!("应为二元表达式"),
    }
    match parse_pos_expr("位置网格[7,3]").unwrap() {
        PosExpr::Grid(n, r, c) => {
            assert_eq!(n, "位置网格");
            assert_eq!((r, c), (7, 3));
        }
        _ => panic!("应为下标表达式"),
    }
}

#[test]
fn parse_all_line_types() {
    let text = r#"#s 测试
<set:bg_method_default>:<cross=30>
<background>:black
[BGM]:stop
<wait>:100
<dice>:(试验,100,30,21)
<hitpoint>:(张安翔,10,10,7)
<table:张安翔.Header>:标题
<move:KP立绘位置>:位置网格[7,3]
<clear>:聊天窗
<animation>:NA
<background><push=30>:背景2
<animation><black_pass_up_major=30>:(张安翔,果汁)
#e"#;
    let (stmts, diag) = parse_rgl_with_diags(text);
    assert!(diag.errors.is_empty(), "{:?}", diag.errors);
    let types: Vec<_> = stmts.iter().map(|s| s.type_name()).collect();
    assert!(types.contains(&"set"));
    assert!(types.contains(&"wait"));
    assert!(types.contains(&"dice"));
    assert!(types.contains(&"hitpoint"));
    assert!(types.contains(&"move"));
    assert_eq!(stmts.len(), 14);
}

#[test]
fn sugar_expands_to_compatible() {
    let s = "@say KP:你好\n@bg 背景1\n@wait 60\n@bgm stop";
    let stmts = parse_rgl(s).unwrap();
    assert_eq!(stmts.len(), 4);
    match &stmts[0].kind {
        StatementKind::Dialog {
            characters, text, ..
        } => {
            assert_eq!(characters[0].name, "KP");
            assert_eq!(text, "你好");
        }
        _ => panic!("语法糖未展开为对话行"),
    }
    assert_eq!(stmts[1].type_name(), "place");
    assert_eq!(stmts[2].type_name(), "wait");
    assert_eq!(stmts[3].type_name(), "music");
}

#[test]
fn line_numbers_stay_absolute() {
    let text = "# 注释\n\n[KP]:你好\n";
    let stmts = parse_rgl(text).unwrap();
    assert_eq!(
        stmts.iter().map(|s| s.line).collect::<Vec<_>>(),
        vec![1, 2, 3]
    );
}

#[test]
fn up_to_ten_characters_are_accepted_and_eleven_rejected() {
    let (stmts, diag) = parse_rgl_with_diags("[甲,乙,丙,丁,戊,己,庚,辛,壬,癸]:十人同屏");
    assert!(
        !diag.errors.iter().any(|e| e.code == "E_CHAR_MAX"),
        "10 个角色应被接受：{:?}",
        diag.errors
    );
    match &stmts[0].kind {
        StatementKind::Dialog { characters, .. } => assert_eq!(characters.len(), 10),
        other => panic!("应为对话语句：{other:?}"),
    }
    let (_, diag) = parse_rgl_with_diags("[甲,乙,丙,丁,戊,己,庚,辛,壬,癸,子]:超员");
    assert!(
        diag.errors.iter().any(|e| e.code == "E_CHAR_MAX"),
        "超过 10 个角色应报 E_CHAR_MAX：{:?}",
        diag.errors
    );
}
#[test]
fn interactive_named_subcommand_syntax() {
    for (line, want) in [
        ("<interactive:turn>:weaken=dim", "turn,weaken=dim"),
        ("<interactive:turn>:on", "turn,on"),
        ("<interactive:turn>:off", "turn,off"),
        ("<interactive:turn:settings>:major=left,weaken=dim", "turn:settings,major=left,weaken=dim"),
        ("<interactive:host:settings>:host=甲,major=right", "host:settings,host=甲,major=right"),
        ("<interactive:settings>:single", "settings,single"),
        ("<interactive:settings>:double", "settings,double"),
        ("<interactive:host>:host=甲,major=left", "host,host=甲,major=left"),
        ("<interactive:mirror>:side=left,flip=1", "mirror,side=left,flip=1"),
        ("<interactive:clear>:", "clear"),
        ("<interactive:off>:", "off"),
    ] {
        let stmt = parse_script_line(line, 1, &mut Diagnostics::default());
        match stmt.kind {
            StatementKind::Extension { name, body } => {
                assert_eq!(name, "interactive");
                assert_eq!(body, want, "{line}");
            }
            other => panic!("{line} 应为 interactive 扩展，实际 {other:?}"),
        }
    }
    // 旧的无子命令写法已移除
    assert!(crate::syntax::parse_rgl("<interactive>:mode=host,host=甲").is_err());
}
