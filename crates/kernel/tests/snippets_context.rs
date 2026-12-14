//! TAE 联想引擎上下文矩阵验收：`snippets::context_of` 对上原版
//! `RGLSnippets.parse_up_down_stream`（`回声工坊源码参考/core/GUI_Snippets.py:387-505`）。
//!
//! 期望值全部由 `tools/parity/tae_probe.py` 跑原版源码得出
//! （该脚本 `ast` 抽出原版函数体、`exec` 后逐例回放，见该文件头注释）。
use moworkshop_kernel::snippets::{
    color_menu, command_menu, context_of, dot_menu, fontsize_values, rich_menu, setting_menu,
    unrich_menu, value_menu, value_menu_items, ContextKind,
};

fn k(up: &str, down: &str) -> ContextKind {
    context_of(up, down)
}

fn chr_(dot: bool) -> ContextKind {
    ContextKind::Charactor { dot }
}
fn sub(name: &str, dot: bool) -> ContextKind {
    ContextKind::Subtype {
        name: name.to_string(),
        dot,
    }
}

/// 32 例矩阵：空行 / 角色 / 差分 / 点逗号 / wait / 背景 / 立绘 / 气泡 / BGM /
/// 音效 3 态 / 文字效果 / 星标时长 / 富文本 / 颜色 / 字号 / clear / set 值域 11 态 /
/// move 3 态 / table 3 态 / 切换效果 4 态 / 未知键
#[test]
fn context_matrix_matches_python_original() {
    // (upstream, downstream, expected)
    let cases: Vec<(&str, &str, ContextKind)> = vec![
        // 1 空行开头 → 行类型总菜单
        ("", "", ContextKind::Command),
        // 2 `[` → 角色名
        ("[", "", chr_(false)),
        // 3 `[名字,` → 仍补角色名（原版 397 分支先于 405 命中）
        ("[爱丽丝,", "", chr_(false)),
        ("[爱丽丝,小明,", "", chr_(false)),
        // 4 `[名字,` 且下游是逗号 → 依旧角色名菜单（锚定顺序验证）
        ("[爱丽丝,", ",小明", chr_(false)),
        // 5 `[名字.` → 差分
        ("[爱丽丝.", "", sub("爱丽丝", false)),
        ("[爱丽丝(2).", "", sub("爱丽丝(2)", false)),
        // 6 `[名字` + 后续 → 点/逗号
        (
            "[爱丽丝",
            "：你好",
            ContextKind::Dot {
                comma: true,
                dot: true,
            },
        ),
        (
            "[爱丽丝.脸红",
            "，下一句",
            ContextKind::Dot {
                comma: true,
                dot: false,
            },
        ),
        (
            "[a,b,c",
            "x",
            ContextKind::Dot {
                comma: false,
                dot: true,
            },
        ),
        // 7 `<wait>:` → 时长值域
        ("<wait>:", "", ContextKind::AmDur),
        // 8 `<background>:` / 带效果 → 背景媒体
        ("<background>:", "", ContextKind::Background),
        ("<background><cross=20>:", "", ContextKind::Background),
        // 9 `<animation>:(角色,)*` → 立绘
        ("<animation>:爱丽丝,", "", ContextKind::Animation),
        // 10 `<bubble>:` → 气泡
        ("<bubble>:", "", ContextKind::Bubble),
        // 11 `<BGM>:` → 音乐
        ("<BGM>:", "", ContextKind::Bgm),
        // 12 台词末尾 3 态：普通 / 已有效果 / 已带星标
        ("[爱丽丝]:你好", "", ContextKind::AudioTxMet),
        (
            "[爱丽丝]:你好<cross=>",
            "",
            ContextKind::Audio { asterisk: true },
        ),
        (
            "[爱丽丝]:你好{轻音;*1.2}",
            "",
            ContextKind::Audio { asterisk: false },
        ),
        // 13 下游整段 `{...}` → 文字效果
        ("[爱丽丝]:你好", "{轻声}", ContextKind::TxMet),
        // 14 `...{名;` 且光标在 `}` 前 → 音效时长
        ("[爱丽丝]:你好{轻音;", "}", ContextKind::AmDur),
        // 15 富文本
        ("[爱丽丝]:你好[", "]", ContextKind::Rich),
        // 16 颜色 / 字号
        ("[爱丽丝]:你好[fg:", "]", ContextKind::Color),
        ("[爱丽丝]:你好[bg:", "]", ContextKind::Color),
        ("[爱丽丝]:你好[fs:", "]", ContextKind::Fontsize),
        // 17 `<clear>:`
        ("<clear>:", "", ContextKind::Chatwindow),
        // 18 `<set:` + `>:` → 键菜单
        ("<set:", ">:", ContextKind::Set),
        // 19 `<set:键>:` 的值域（11 态）
        ("<set:am_dur_default>:", "", ContextKind::AmDur),
        ("<set:asterisk_pause>:", "", ContextKind::AmDur),
        ("<set:am_method_default>:", "", ContextKind::AbMet),
        ("<set:bg_method_default>:", "", ContextKind::BgMet),
        ("<set:tx_dur_default>:", "", ContextKind::TxDur),
        ("<set:tx_method_default>:", "", ContextKind::TxMet),
        ("<set:formula>:", "", ContextKind::Formula),
        ("<set:inline_method_apply>:", "", ContextKind::Inline),
        ("<set:method_protocol>:", "", ContextKind::Protocol),
        ("<set:speech_speed>:", "", ContextKind::Speed),
        ("<set:nosuch_key>:", "", ContextKind::NoMenu),
        // 20 `<move:` 3 态
        ("<move:", ">:", ContextKind::Move),
        ("<move:bg>:(100,200)", "", ContextKind::MoveOperator),
        ("<move:bg>:", "", ContextKind::Posexp),
        // 原版 485 的模式要求整行以「表达式 + 运算符」收尾，故带第二段坐标时不弹（已与原版对拍）
        ("<move:bg>:(100,200)+(30,40)", "", ContextKind::NoMenu),
        ("<move:bg>:(100,200) + ", "", ContextKind::Posexp),
        // 21 `<table:` 3 态
        ("<table:", ">:", chr_(true)),
        ("<table:爱丽丝.", ">:", sub("爱丽丝", true)),
        ("<table:爱丽丝.害羞.", ">:", ContextKind::Columns),
        // 22 切换效果
        ("<background>", ":", ContextKind::BgMet),
        ("<animation>", ":", ContextKind::AbMet),
        ("<bubble>", ":", ContextKind::AbMet),
        ("[爱丽丝]", ":", ContextKind::AbMet),
        ("[爱丽丝]", ":NA", ContextKind::NoMenu),
        // 23 `<方法=` 后：w2w/l2l/all → 文字时长，其它 → 时长
        ("[爱丽丝]<cross=", ">", ContextKind::AmDur),
        ("[爱丽丝]<w2w=", ">", ContextKind::TxDur),
        ("[爱丽丝]<all=", ">", ContextKind::TxDur),
        // 24 落空
        ("[爱丽丝]:", "", ContextKind::NoMenu),
        ("普通正文", "", ContextKind::NoMenu),
    ];

    let mut fails = 0;
    for (up, down, want) in &cases {
        let got = k(up, down);
        if &got != want {
            fails += 1;
            println!("FAIL up={up:?} down={down:?} want={want:?} got={got:?}");
        }
    }
    assert!(cases.len() >= 28, "用例数不足：{}", cases.len());
    assert_eq!(fails, 0, "{} / {} 用例失败", fails, cases.len());
}

/// 原版对空 `downstream` 取 `[0]` 的两处会抛 `IndexError`
/// （`GUI_Snippets.py:496` `'<background>'`、`:498` `'<animation>'`/`'<bubble>'`）。
/// Rust 侧不 panic，退化为「不弹菜单」，此差异在此显式固定。
#[test]
fn python_indexerror_cases_do_not_panic() {
    assert_eq!(k("<background>", ""), ContextKind::NoMenu);
    assert_eq!(k("<animation>", ""), ContextKind::NoMenu);
    assert_eq!(k("<bubble>", ""), ContextKind::NoMenu);
}

#[test]
fn menu_key_matches_python_type_names() {
    assert_eq!(ContextKind::AudioTxMet.menu_key(), "audio|tx_met");
    assert_eq!(ContextKind::MoveOperator.menu_key(), "operator");
    assert_eq!(chr_(true).menu_key(), "charactor");
    assert_eq!(ContextKind::NoMenu.menu_key(), "");
}

#[test]
fn command_menu_data() {
    let m = command_menu();
    assert_eq!(m.len(), 13);
    assert_eq!(m[0].label_zh, "对话行");
    assert_eq!(m[0].label_en, "[dialog]");
    assert_eq!(m[0].template, "[]:");
    assert_eq!(m[1].template, "<wait>:");
    assert!(m[1].sep_after, "wait 之后应有分隔线");
    assert!(!m[0].sep_after);
    assert_eq!(m.iter().filter(|i| i.sep_after).count(), 4);
    assert_eq!(m[11].template, "<dice>:(描述,100,50,75),(描述,100,50,25)");
    assert_eq!(m[12].template, "# ");
    let en_hitpoint = m[10].label_en;
    assert_eq!(en_hitpoint, "<hitpoint>");
}

#[test]
fn setting_menu_data() {
    let m = setting_menu();
    assert_eq!(m.len(), 15);
    assert_eq!(m.iter().filter(|i| i.sep_after).count(), 4);
    // 设置项的模板就是键名本身（与原版字典一致）
    assert!(m.iter().all(|i| i.template == i.label_en));
    assert_eq!(m[0].label_zh, "默认切换效果-立绘");
    assert_eq!(m[0].template, "am_method_default");
    assert_eq!(m.last().unwrap().template, "formula");
}

#[test]
fn value_menu_data() {
    assert_eq!(
        value_menu("am_dur"),
        vec!["0", "10", "20", "30", "60", "100"]
    );
    assert_eq!(value_menu("tx_dur"), vec!["1", "2", "3", "10", "30"]);
    assert_eq!(
        value_menu("speed"),
        vec!["220", "300", "600", "900", "1800"]
    );
    assert_eq!(value_menu("formula").len(), 7);
    assert_eq!(
        value_menu("inline"),
        vec!["both", "animation", "bubble", "none"]
    );
    assert_eq!(
        value_menu("protocol"),
        vec!["identical", "charactor", "subtype", "none"]
    );
    assert_eq!(
        value_menu("tx_met"),
        vec!["<all=>", "<w2w=>", "<l2l=>", "<run=>"]
    );
    assert_eq!(value_menu("bg_met").len(), 7);
    assert_eq!(value_menu("ab_met").len(), 6);
    assert!(value_menu("unknown").is_empty());
    // 双语标签：中文名 + 英文名 + 模板
    let f = value_menu_items("formula");
    assert_eq!(f[0].label_zh, "线性");
    assert_eq!(f[0].label_en, "linear");
    assert_eq!(f[0].template, "linear");
    assert_eq!(f[2].label_zh, "反二次");
    let a = value_menu_items("ab_met");
    assert_eq!(a[5].template, "<shake_in_minor=45>");
    assert_eq!(a[5].label_en, "<shake=_>");
    // 纯数值类：中英标签都等于模板
    assert_eq!(value_menu_items("speed")[2].label_zh, "600");
}

#[test]
fn rich_and_misc_menus() {
    let r = rich_menu();
    assert_eq!(r.len(), 8);
    assert_eq!(r.iter().filter(|i| i.sep_after).count(), 2);
    assert_eq!(r[0].template, "b");
    assert_eq!(r[7].label_zh, "换行");
    let u = unrich_menu();
    assert_eq!(u.len(), 7);
    assert_eq!(u[3].template, "/x");
    assert!(u[3].sep_after);
    assert_eq!(u[6].template, "/fs");
    assert!(!u[6].sep_after);
    let d = dot_menu();
    assert_eq!(d[0].template, ".");
    assert_eq!(d[0].label_zh, ".(差分)");
    assert_eq!(d[1].template, ",");
    assert_eq!(color_menu()[0].template, "#000000");
    assert_eq!(color_menu()[1].template, "#ffffff");
    assert!(color_menu()[1].sep_after);
    assert_eq!(color_menu()[2].label_zh, "（选择颜色）");
    assert_eq!(
        fontsize_values(),
        vec!["10", "20", "30", "40", "50", "60", "70", "80", "90", "100"]
    );
}
