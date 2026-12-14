//! RGL 解析 / 导出的 Python 原版 parity 验收（本机黄金基准）。
//!
//! 三组断言，全部对着 `tools/parity/golden.json`（由原版 `RplGenLog.parser()` / `.export()` 产出）：
//! 1. **类型序列**：300/300 与原版 `type` 完全一致；
//! 2. **逐字段**：每条的 section dict（`charactor_set` / `sound_set` / `ab_method` /
//!    `tx_method` / `content` / `object` / `value` …）与原版深度相等；
//! 3. **反向还原**：`echo_log::export_rgl()` 与原版 `export()` 逐字符一致。
//!
//! 失败时打印「第几条 / 哪个字段 / python 值 vs rust 值」，便于直接定位。
use moworkshop_kernel::echo_log::{export_rgl, RglSection};
use moworkshop_kernel::model::StatementKind;
use moworkshop_kernel::syntax::parse_rgl_with_diags;
use serde_json::Value;
use std::path::PathBuf;

/// 本机验收用的工程目录（黄金基准就是用它跑出来的）
const PROJECT: &str = "E:/网页小工具/摸工坊/projects/无限开拓地带-·-第三集";
const GOLDEN: &str = "E:/网页小工具/摸工坊/tools/parity/golden.json";

fn locate(abs: &str, rel: &str) -> PathBuf {
    let p = PathBuf::from(abs);
    if p.exists() {
        return p;
    }
    // 工程被整体搬动时的兜底：以 crate 目录为锚点往上找
    let alt = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(rel);
    assert!(
        alt.exists(),
        "找不到基准文件：{}（也没有 {}）",
        abs,
        alt.display()
    );
    alt
}

/// 递归 diff，产出 "path: python=.. rust=.." 形式的差异明细
fn diff(path: &str, py: &Value, rs: &Value, out: &mut Vec<String>) {
    match (py, rs) {
        (Value::Object(a), Value::Object(b)) => {
            let mut keys: Vec<String> = a.keys().cloned().collect();
            for k in b.keys() {
                if !keys.contains(k) {
                    keys.push(k.clone());
                }
            }
            for k in keys {
                let sub = if path.is_empty() {
                    k.clone()
                } else {
                    format!("{}.{}", path, k)
                };
                match (a.get(&k), b.get(&k)) {
                    (Some(x), Some(y)) => diff(&sub, x, y, out),
                    (Some(x), None) => out.push(format!("{}: python={} rust=<缺失>", sub, x)),
                    (None, Some(y)) => out.push(format!("{}: python=<缺失> rust={}", sub, y)),
                    (None, None) => {}
                }
            }
        }
        (Value::Array(a), Value::Array(b)) => {
            if a.len() != b.len() {
                out.push(format!(
                    "{}: 数组长度 python={} rust={}",
                    path,
                    a.len(),
                    b.len()
                ));
            }
            for i in 0..a.len().min(b.len()) {
                diff(&format!("{}[{}]", path, i), &a[i], &b[i], out);
            }
        }
        _ => {
            if py != rs {
                out.push(format!("{}: python={} rust={}", path, py, rs));
            }
        }
    }
}

/// 原版 type -> 编译期 IR 的 `type_name()`（两者必须指向同一行语义）
fn ir_type_name(section: &RglSection) -> &'static str {
    match section {
        RglSection::Blank => "blank",
        RglSection::Comment { .. } => "comment",
        RglSection::Dialog { .. } => "dialog",
        RglSection::Background { .. }
        | RglSection::Animation { .. }
        | RglSection::Bubble { .. } => "place",
        RglSection::Set { .. } => "set",
        RglSection::Move { .. } => "move",
        RglSection::Table { .. } => "table",
        RglSection::Music { .. } => "music",
        RglSection::Clear { .. } => "clear",
        RglSection::HitPoint { .. } => "hitpoint",
        RglSection::Dice { .. } => "dice",
        RglSection::Wait { .. } => "wait",
        RglSection::Exception { .. } => "comment",
    }
}

struct Fixture {
    stmts: Vec<moworkshop_kernel::model::Statement>,
    golden: Value,
}

fn fixture() -> Fixture {
    let project = locate(PROJECT, "../../projects/无限开拓地带-·-第三集");
    let rgl_path = project.join("script.rgl");
    let text = std::fs::read_to_string(&rgl_path)
        .unwrap_or_else(|e| panic!("读不了 {}: {}", rgl_path.display(), e));
    let golden_text =
        std::fs::read_to_string(locate(GOLDEN, "../../tools/parity/golden.json")).unwrap();
    let golden: Value = serde_json::from_str(&golden_text).expect("golden.json 不是合法 JSON");
    let (stmts, _diag) = parse_rgl_with_diags(&text);
    Fixture { stmts, golden }
}

#[test]
fn rgl_type_sequence_matches_python() {
    let f = fixture();
    let struct_ = f.golden["rgl"]["struct"]
        .as_object()
        .expect("golden.rgl.struct 应为对象");
    let mut bad = vec![];

    if struct_.len() != f.stmts.len() {
        bad.push(format!(
            "条数：python={} rust={}",
            struct_.len(),
            f.stmts.len()
        ));
    }
    let mut matched = 0usize;
    for (i, stmt) in f.stmts.iter().enumerate() {
        let Some(py) = struct_.get(&i.to_string()) else {
            bad.push(format!(
                "第 {} 条：python 没有这一行（rust 多出 {})",
                i + 1,
                stmt.type_name()
            ));
            continue;
        };
        let py_type = py["type"].as_str().unwrap_or("<无 type>");
        let rust_type = stmt
            .echo
            .as_ref()
            .map(|s| s.type_name())
            .unwrap_or("<无 echo>");
        if py_type == rust_type {
            matched += 1;
        } else {
            bad.push(format!(
                "第 {} 条：type python={} rust={}（原文 {}）",
                i + 1,
                py_type,
                rust_type,
                stmt.raw
            ));
        }
    }
    println!("[parity] 类型序列 {}/{} 一致", matched, f.stmts.len());
    assert!(bad.is_empty(), "类型序列不一致：\n{}", bad.join("\n"));
    assert_eq!(matched, 300, "黄金基准应为 300 条");
}

#[test]
fn rgl_sections_match_python_field_by_field() {
    let f = fixture();
    let struct_ = f.golden["rgl"]["struct"]
        .as_object()
        .expect("golden.rgl.struct 应为对象");
    let mut problems: Vec<String> = vec![];
    let mut equal = 0usize;

    for (i, stmt) in f.stmts.iter().enumerate() {
        let Some(py) = struct_.get(&i.to_string()) else {
            continue;
        };
        let Some(section) = stmt.echo.as_ref() else {
            problems.push(format!("第 {} 条：rust 没有 echo section", i + 1));
            continue;
        };
        let rust = serde_json::to_value(section).expect("section 应可序列化");
        let mut d = vec![];
        diff("", py, &rust, &mut d);
        if d.is_empty() {
            equal += 1;
        } else {
            problems.push(format!(
                "第 {} 条（type={}，原文 {}）：\n    {}",
                i + 1,
                section.type_name(),
                stmt.raw,
                d.join("\n    ")
            ));
        }
    }

    println!(
        "[parity] section 逐字段 {}/{} 完全一致",
        equal,
        f.stmts.len()
    );
    if !problems.is_empty() {
        let shown = problems
            .iter()
            .take(40)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n");
        panic!(
            "section 有 {} 条不一致（仅显示前 {} 条）：\n{}",
            problems.len(),
            problems.len().min(40),
            shown
        );
    }
    assert_eq!(equal, 300);
}

#[test]
fn dialog_speakers_and_text_match_python() {
    let f = fixture();
    let struct_ = f.golden["rgl"]["struct"].as_object().unwrap();
    let mut dialog_lines = 0usize;
    let mut bad: Vec<String> = vec![];

    for (i, stmt) in f.stmts.iter().enumerate() {
        let Some(py) = struct_.get(&i.to_string()) else {
            continue;
        };
        if py["type"] != "dialog" {
            continue;
        }
        dialog_lines += 1;
        // ---- 解析层：echo / IR 都应给出与原版一样的说话人 ----
        let section = stmt.echo.as_ref().expect("应有 echo");
        let (chars, text) = match section {
            RglSection::Dialog {
                charactor_set,
                content,
                ..
            } => (
                charactor_set
                    .iter()
                    .map(|(k, c)| {
                        format!(
                            "{}|{}|{}",
                            k,
                            c.name,
                            c.alpha
                                .map(|a| a.to_string())
                                .unwrap_or_else(|| "None".into())
                        ) + &format!("|{}", c.subtype)
                    })
                    .collect::<Vec<_>>(),
                content.clone(),
            ),
            other => {
                bad.push(format!(
                    "第 {} 条：rust section 不是 dialog（{:?}）",
                    i + 1,
                    other.type_name()
                ));
                continue;
            }
        };
        let py_chars = py["charactor_set"]
            .as_object()
            .map(|m| {
                m.iter()
                    .map(|(k, v)| {
                        format!(
                            "{}|{}|{}|{}",
                            k,
                            v["name"].as_str().unwrap_or(""),
                            json_or_null(&v["alpha"]),
                            v["subtype"].as_str().unwrap_or("")
                        )
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        if py_chars != chars {
            bad.push(format!(
                "第 {} 条：说话人 python={:?} rust={:?}",
                i + 1,
                py_chars,
                chars
            ));
        }
        if py["content"].as_str().unwrap_or("") != text {
            bad.push(format!(
                "第 {} 条：正文 python={:?} rust={:?}",
                i + 1,
                py["content"].as_str().unwrap_or(""),
                text
            ));
        }
        // ---- IR 层：同一条对话在 `StatementKind` 里也应一致 ----
        match &stmt.kind {
            StatementKind::Dialog {
                characters,
                text: ir_text,
                ..
            } => {
                let ir: Vec<String> = characters
                    .iter()
                    .enumerate()
                    .map(|(k, c)| {
                        format!(
                            "{}|{}|{}|{}",
                            k,
                            c.name,
                            c.alpha
                                .map(|a| a.to_string())
                                .unwrap_or_else(|| "None".into()),
                            c.subtype.clone().unwrap_or_else(|| "default".into())
                        )
                    })
                    .collect();
                if ir != py_chars {
                    bad.push(format!(
                        "第 {} 条：IR 说话人 python={:?} rust={:?}",
                        i + 1,
                        py_chars,
                        ir
                    ));
                }
                if ir_text != py["content"].as_str().unwrap_or("") {
                    bad.push(format!(
                        "第 {} 条：IR 正文 python={:?} rust={:?}",
                        i + 1,
                        py["content"].as_str().unwrap_or(""),
                        ir_text
                    ));
                }
            }
            other => bad.push(format!(
                "第 {} 条：IR 不是 dialog，而是 {}",
                i + 1,
                other_type(other)
            )),
        }
    }

    println!(
        "[parity] dialog 行 {} 条的说话人/正文均已比对",
        dialog_lines
    );
    assert!(
        dialog_lines >= 224,
        "黄金基准里应有 224 条对话，实际 {}",
        dialog_lines
    );
    assert!(
        bad.is_empty(),
        "对话不一致：\n{}",
        bad.iter().take(40).cloned().collect::<Vec<_>>().join("\n")
    );
}

/// JSON 值 -> 可比对字符串（缺省 / null 统一成 "None"）
fn json_or_null(v: &Value) -> String {
    match v {
        Value::Null => "None".to_string(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn other_type(k: &StatementKind) -> &'static str {
    match k {
        StatementKind::Blank => "blank",
        StatementKind::Comment { .. } => "comment",
        StatementKind::Dialog { .. } => "dialog",
        StatementKind::Place { .. } => "place",
        StatementKind::Set { .. } => "set",
        StatementKind::Move { .. } => "move",
        StatementKind::Table { .. } => "table",
        StatementKind::Music { .. } => "music",
        StatementKind::Clear { .. } => "clear",
        StatementKind::HitPoint { .. } => "hitpoint",
        StatementKind::Dice { .. } => "dice",
        StatementKind::Wait { .. } => "wait",
        StatementKind::Extension { .. } => "extension",
    }
}

#[test]
fn ir_type_matches_python_type() {
    let f = fixture();
    let struct_ = f.golden["rgl"]["struct"].as_object().unwrap();
    let mut bad = vec![];
    for (i, stmt) in f.stmts.iter().enumerate() {
        let Some(py) = struct_.get(&i.to_string()) else {
            continue;
        };
        let Some(section) = stmt.echo.as_ref() else {
            continue;
        };
        let expect = ir_type_name(section);
        let got = stmt.type_name();
        if expect != got {
            bad.push(format!(
                "第 {} 条（python type={}）：IR 期望 {} 实际 {}，原文 {}",
                i + 1,
                py["type"].as_str().unwrap_or(""),
                expect,
                got,
                stmt.raw
            ));
        }
    }
    println!(
        "[parity] IR 类型与 python 类型映射一致 {}/300",
        300 - bad.len()
    );
    assert!(
        bad.is_empty(),
        "IR 与 python 类型不一致：\n{}",
        bad.join("\n")
    );
}

#[test]
fn export_matches_python_export() {
    let f = fixture();
    let expected = f.golden["rgl"]["export"]
        .as_str()
        .expect("golden 缺 rgl.export");
    let got = export_rgl(&f.stmts);
    if got != expected {
        let a: Vec<&str> = expected.split('\n').collect();
        let b: Vec<&str> = got.split('\n').collect();
        let mut diffs = vec![];
        for i in 0..a.len().max(b.len()) {
            let (x, y) = (
                a.get(i).copied().unwrap_or("<缺行>"),
                b.get(i).copied().unwrap_or("<缺行>"),
            );
            if x != y {
                diffs.push(format!(
                    "第 {} 行：\n  python: {}\n  rust  : {}",
                    i + 1,
                    x,
                    y
                ));
            }
        }
        panic!(
            "export 与原版不一致（{} 行差异，仅显示前 20）：\n{}",
            diffs.len(),
            diffs
                .iter()
                .take(20)
                .cloned()
                .collect::<Vec<_>>()
                .join("\n")
        );
    }
    println!(
        "[parity] export 与原版逐字符一致（{} 行）",
        expected.split('\n').count()
    );
}

#[test]
fn no_unparsed_lines() {
    let f = fixture();
    let bad: Vec<String> = f
        .stmts
        .iter()
        .filter_map(|s| match &s.echo {
            Some(RglSection::Exception { info, content }) => {
                Some(format!("第 {} 行：{}（{}）", s.line, content, info))
            }
            None => Some(format!("第 {} 行：没有 echo", s.line)),
            _ => None,
        })
        .collect();
    assert!(
        bad.is_empty(),
        "有原版无法解析的行（本基准不应出现）：\n{}",
        bad.join("\n")
    );
}

#[test]
fn roundtrip_and_asterisk_match_python() {
    let f = fixture();
    // 原版 golden 记录 roundtrip_equal=true / asterisk=0
    assert_eq!(
        f.golden["rgl"]["roundtrip_equal"],
        Value::Bool(true),
        "黄金基准的往返一致性应为 true"
    );

    let sections: Vec<RglSection> = f.stmts.iter().filter_map(|s| s.echo.clone()).collect();
    let expect_asterisk = f.golden["rgl"]["asterisk"].as_u64().unwrap_or(0) as usize;
    let got_asterisk = moworkshop_kernel::echo_log::asterisk_counter(&sections);
    println!(
        "[parity] asterisk_counter python={} rust={}",
        expect_asterisk, got_asterisk
    );
    assert_eq!(
        got_asterisk, expect_asterisk,
        "星标计数（待合成语音的行数）不一致"
    );

    // 导出 -> 再解析 -> section 必须与原 section 等价（原版 roundtrip_equal）
    let exported = export_rgl(&f.stmts);
    let (again, _diag) = parse_rgl_with_diags(&exported);
    assert_eq!(again.len(), f.stmts.len(), "往返后行数不一致");
    let mut bad = vec![];
    for (i, (a, b)) in f.stmts.iter().zip(again.iter()).enumerate() {
        let (Some(x), Some(y)) = (a.echo.as_ref(), b.echo.as_ref()) else {
            bad.push(format!("第 {} 条：缺少 echo", i + 1));
            continue;
        };
        let (jx, jy) = (
            serde_json::to_value(x).unwrap(),
            serde_json::to_value(y).unwrap(),
        );
        let mut d = vec![];
        diff("", &jx, &jy, &mut d);
        if !d.is_empty() {
            bad.push(format!("第 {} 条：{}", i + 1, d.join("; ")));
        }
    }
    println!(
        "[parity] 往返解析 {}/{} 条等价",
        f.stmts.len() - bad.len(),
        f.stmts.len()
    );
    assert!(
        bad.is_empty(),
        "往返后结构不等价：\n{}",
        bad.iter().take(20).cloned().collect::<Vec<_>>().join("\n")
    );
}
