//! 更名广播的验收：真实工程 + `tools/parity/golden.json` + Python 原版实测口径。
//!
//! 三组断言：
//! 1. **黄金基准**：`golden.broadcast`（原版 `rename_media('Animation', 第一个 Animation, +'__P')`）
//!    的 `{mediadef, chartab, logfile}` 与 Rust 完全一致；
//! 2. **黄金基准未覆盖的用例**：`golden.py` 只跑了一个（且引用数为 0 的）Animation，
//!    这里用同一套 Python 原版（`core/ScriptParser` + `core/Boardcast`）对同一工程实测得到的
//!    计数作为基准，覆盖 Bubble / Text / Audio / 角色 / 差分 / ht_target 等分支；
//! 3. **改写自洽**：改名后 media / chars / rgl 三段文本仍能被本 crate 解析回等价结构，
//!    且旧名不再出现在被同步的位置上。
use moworkshop_kernel::boardcast::{
    rename_character, rename_media, rename_subtype, rename_target, RenameCounts,
};
use moworkshop_kernel::media::{parse_char_table_tsv, parse_media_def};
use moworkshop_kernel::model::ProjectDoc;
use moworkshop_kernel::syntax::parse_rgl_with_diags;
use serde_json::Value;
use std::path::PathBuf;

const PROJECT: &str = "E:/网页小工具/摸工坊/projects/无限开拓地带-·-第三集";
const GOLDEN: &str = "E:/网页小工具/摸工坊/tools/parity/golden.json";

fn locate(abs: &str, rel: &str) -> PathBuf {
    let p = PathBuf::from(abs);
    if p.exists() {
        return p;
    }
    let alt = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(rel);
    assert!(
        alt.exists(),
        "找不到基准文件：{}（也没有 {}）",
        abs,
        alt.display()
    );
    alt
}

fn project_doc() -> ProjectDoc {
    let dir = locate(PROJECT, "../../projects/无限开拓地带-·-第三集");
    let read = |name: &str| {
        let p = dir.join(name);
        std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("读不了 {}: {}", p.display(), e))
    };
    ProjectDoc {
        media: read("media.txt"),
        chars: read("characters.tsv"),
        rgl: read("script.rgl"),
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

/// 三段文本改完仍可解析（不返回 Err），且行数/对象数不塌陷
fn assert_still_parseable(doc: &ProjectDoc, ctx: &str) {
    let media =
        parse_media_def(&doc.media).unwrap_or_else(|e| panic!("{}：media 改完解析失败 {}", ctx, e));
    assert!(!media.is_empty(), "{}：media 变成空的", ctx);
    let chars = parse_char_table_tsv(&doc.chars)
        .unwrap_or_else(|e| panic!("{}：chars 改完解析失败 {}", ctx, e));
    assert!(!chars.rows.is_empty(), "{}：角色表变成空的", ctx);
    let (stmts, _diag) = parse_rgl_with_diags(&doc.rgl);
    assert_eq!(
        stmts.len(),
        300,
        "{}：剧本行数必须仍是 300（行漂移会导致覆盖层错位）",
        ctx
    );
}

#[test]
fn golden_broadcast_matches_python() {
    // golden.broadcast.cases = 每种素材类型挑一个真实素材，用 Python 原版 BoardcastHandler
    // 改名后导出的三段文本；这里逐用例对拍「计数 + media/chars/rgl 全文」。
    let golden: Value = serde_json::from_str(
        &std::fs::read_to_string(locate(GOLDEN, "../../tools/parity/golden.json")).unwrap(),
    )
    .expect("golden.json 不是合法 JSON");
    let g = &golden["broadcast"];
    assert_eq!(
        g["ok"],
        Value::Bool(true),
        "黄金基准的 broadcast 本身应成功：{}",
        g
    );
    let cases = g["cases"].as_array().expect("golden.broadcast.cases");
    assert!(!cases.is_empty(), "黄金基准没有更名用例");

    let mut checked = 0usize;
    for c in cases {
        if c.get("error").is_some() {
            continue;
        }
        let ty = c["type"].as_str().expect("case.type");
        let from = c["from"].as_str().expect("case.from");
        let to = c["to"].as_str().expect("case.to");
        let expect = counts(
            c["count"]["mediadef"].as_u64().unwrap_or(0) as usize,
            c["count"]["chartab"].as_u64().unwrap_or(0) as usize,
            c["count"]["logfile"].as_u64().unwrap_or(0) as usize,
        );
        let mut doc = project_doc();
        let got = rename_media(&mut doc, ty, from, to);
        println!(
            "[parity] {}|{}->{} python={:?} rust={:?}",
            ty, from, to, expect, got
        );
        assert_eq!(got, expect, "{} 改名 {} 的计数与原版不一致", ty, from);
        assert_eq!(
            doc.media,
            c["media"].as_str().unwrap_or_default(),
            "{}|{} media 文本与原版导出不一致",
            ty,
            from
        );
        assert_eq!(
            doc.chars,
            c["chars"].as_str().unwrap_or_default(),
            "{}|{} chars 文本与原版导出不一致",
            ty,
            from
        );
        assert_eq!(
            doc.rgl,
            c["log"].as_str().unwrap_or_default(),
            "{}|{} rgl 文本与原版导出不一致",
            ty,
            from
        );
        assert_still_parseable(&doc, ty);
        checked += 1;
    }
    assert!(checked >= 5, "至少要对拍 5 个类型，实际 {}", checked);
}

#[test]
fn counts_match_python_original_on_real_project() {
    // 基准值：用 Python 原版（core/ScriptParser 的 MediaDef/CharTable/RplGenLog +
    // core/Boardcast 的 BoardcastHandler）在同一工程上实测得到，口径与 golden 的
    // broadcast.count 完全相同（{mediadef, chartab, logfile} 三计数）。
    let cases: [(&str, &str, RenameCounts); 11] = [
        ("Animation", "史耐尔_开心", counts(0, 1, 0)),
        ("Animation", "奥莉娅_正常", counts(0, 2, 0)), // default + 蓝发少女 两行
        ("Animation", "暗角", counts(0, 0, 0)),
        ("Bubble", "对话框", counts(0, 46, 0)),
        ("Bubble", "怪物专用对话框", counts(0, 8, 0)),
        ("Bubble", "地点气泡", counts(0, 0, 9)), // rgl 里 9 条 <bubble> 引用
        ("Text", "主文本", counts(2, 0, 0)),     // 对话框 + 怪物专用对话框的 Main_Text
        ("Text", "地点专用", counts(1, 0, 0)),
        ("Audio", "桌上掷骰子的声音", counts(0, 0, 10)),
        ("BGM", "紅の修羅神", counts(0, 0, 0)),
        ("FreePos", "符识右边", counts(0, 0, 0)),
    ];
    for (mtype, name, expect) in cases {
        let mut doc = project_doc();
        let got = rename_media(&mut doc, mtype, name, &format!("{}__P", name));
        println!(
            "[parity] {}|{}：python={:?} rust={:?}",
            mtype, name, expect, got
        );
        assert_eq!(got, expect, "{} 改名 {} 的计数与原版不一致", mtype, name);
        assert_still_parseable(&doc, mtype);
        if got.total() > 0 {
            assert!(
                doc.media.contains(&format!("{}__P", name)) || got.mediadef == 0,
                "{}：media 里应出现新名",
                mtype
            );
            assert!(
                doc.rgl != project_doc().rgl || got.logfile == 0,
                "{}：剧本应被改写（logfile>0）",
                mtype
            );
            assert!(
                doc.chars != project_doc().chars || got.chartab == 0,
                "{}：角色表应被改写（chartab>0）",
                mtype
            );
        }
    }
}

#[test]
fn character_subtype_target_match_python_original() {
    // 同上：Python 原版实测值
    let mut doc = project_doc();
    assert_eq!(
        rename_character(&mut doc, "史耐尔", "史耐尔X"),
        counts(0, 0, 46)
    );
    assert!(doc.rgl.contains("[史耐尔X"), "对话里的说话人应同步");
    assert!(
        !doc.rgl.contains("[史耐尔,") && !doc.rgl.contains("[史耐尔]"),
        "旧名不应残留在说话人位置"
    );
    assert_still_parseable(&doc, "rename_character");

    let mut doc = project_doc();
    assert_eq!(
        rename_character(&mut doc, "萨琪", "萨琪X"),
        counts(0, 0, 12)
    );
    assert_still_parseable(&doc, "rename_character 萨琪");

    // 该工程没有用 `萨琪.思考` 作说话人差分 → 0；ht_target 是字面量 'Name'（无 $）→ 0
    let mut doc = project_doc();
    assert_eq!(
        rename_subtype(&mut doc, "萨琪", "思考", "思索"),
        counts(0, 0, 0)
    );
    let mut doc = project_doc();
    assert_eq!(rename_target(&mut doc, "Name", "NameX"), counts(0, 0, 0));
}

#[test]
fn renamed_text_matches_python_structurally() {
    // 改名后重新解析，被改的那一处应等于原版同样改名后的结构：
    // Animation「史耐尔_开心」→「史耐尔_喜」：媒体不变、角色表 Animation 列变、剧本不动
    let mut doc = project_doc();
    rename_media(&mut doc, "Animation", "史耐尔_开心", "史耐尔_喜");
    let table = parse_char_table_tsv(&doc.chars).unwrap();
    let row = table
        .rows
        .iter()
        .find(|r| r.name == "史耐尔" && r.subtype == "开心")
        .unwrap();
    assert_eq!(row.get("Animation"), Some("史耐尔_喜"));
    let others: Vec<_> = table.rows.iter().filter(|r| r.name == "史耐尔").collect();
    assert!(others
        .iter()
        .all(|r| r.get("Animation") != Some("史耐尔_喜") || r.subtype == "开心"));

    // Text「主文本」→ 两个气泡的 Main_Text 指向新名
    let mut doc = project_doc();
    rename_media(&mut doc, "Text", "主文本", "主文本2");
    let media = parse_media_def(&doc.media).unwrap();
    let bubbles: Vec<_> = media.iter().filter(|m| m.media_type == "Bubble").collect();
    let hits = bubbles
        .iter()
        .filter(|m| m.s("Main_Text") == Some("$主文本2"))
        .count();
    assert_eq!(
        hits, 2,
        "对话框与怪物专用对话框的 Main_Text 都应指向 $主文本2"
    );
    assert!(bubbles.iter().all(|m| m.s("Main_Text") != Some("$主文本")));
}

/// 改名后语义层面的同步：旧引用一处不剩、新引用数量与原版计数一致。
#[test]
fn semantic_sync_after_rename() {
    use moworkshop_kernel::echo_log::{RglObj, RglSection, RglSoundEntry};

    // Audio：10 条音效引用全部换名
    let mut doc = project_doc();
    let c = rename_media(&mut doc, "Audio", "桌上掷骰子的声音", "掷骰");
    assert_eq!(c.logfile, 10);
    let (stmts, _) = parse_rgl_with_diags(&doc.rgl);
    let (mut old_left, mut new_hit) = (0usize, 0usize);
    for st in &stmts {
        let Some(RglSection::Dialog { sound_set, .. }) = st.echo.as_ref() else {
            continue;
        };
        for (_, e) in sound_set {
            let snd = match e {
                RglSoundEntry::Eff(x) => Some(x.sound.as_str()),
                RglSoundEntry::Asterisk(x) => x.sound.as_deref(),
            };
            if snd == Some("桌上掷骰子的声音") {
                old_left += 1;
            }
            if snd == Some("掷骰") {
                new_hit += 1;
            }
        }
    }
    assert_eq!(old_left, 0, "旧音效名不应残留");
    assert_eq!(new_hit, 10, "新音效名应出现 10 处");

    // 角色：46 处说话人全部换名，旧名一处不剩
    let mut doc = project_doc();
    let c = rename_character(&mut doc, "史耐尔", "史耐尔X");
    assert_eq!(c.logfile, 46);
    let (stmts, _) = parse_rgl_with_diags(&doc.rgl);
    let (mut old_left, mut new_hit) = (0usize, 0usize);
    for st in &stmts {
        let Some(RglSection::Dialog { charactor_set, .. }) = st.echo.as_ref() else {
            continue;
        };
        for (_, ch) in charactor_set {
            if ch.name == "史耐尔" {
                old_left += 1;
            }
            if ch.name == "史耐尔X" {
                new_hit += 1;
            }
        }
    }
    assert_eq!(old_left, 0, "旧角色名不应残留在说话人位置");
    assert_eq!(new_hit, 46);

    // Animation：角色表 Animation 列（奥莉娅_正常 有 2 行）全部换名
    let mut doc = project_doc();
    let c = rename_media(&mut doc, "Animation", "奥莉娅_正常", "奥莉娅_常态");
    assert_eq!(c, counts(0, 2, 0));
    let table = parse_char_table_tsv(&doc.chars).unwrap();
    let hit = table
        .rows
        .iter()
        .filter(|r| r.get("Animation") == Some("奥莉娅_常态"))
        .count();
    assert_eq!(hit, 2);
    assert!(table
        .rows
        .iter()
        .all(|r| r.get("Animation") != Some("奥莉娅_正常")));

    // Bubble 表达式里的素材名换名，正文/抬头文本不动
    let mut doc = project_doc();
    rename_media(&mut doc, "Bubble", "地点气泡", "地点气泡2");
    let (stmts, _) = parse_rgl_with_diags(&doc.rgl);
    let (mut bubble_hit, mut text_kept) = (0usize, 0usize);
    for st in &stmts {
        let Some(RglSection::Bubble { object, .. }) = st.echo.as_ref() else {
            continue;
        };
        if let RglObj::Bubble(b) = object {
            if b.bubble == "地点气泡2" {
                bubble_hit += 1;
            }
            if !b.main_text.is_empty() {
                text_kept += 1;
            }
        }
    }
    assert_eq!(bubble_hit, 9, "9 条气泡表达式应指向新名");
    assert!(text_kept >= 9, "气泡正文不应被改动");
}
