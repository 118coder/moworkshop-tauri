//! 演出效果单元测试：目录一致性、解析往返、排期与旧写法兼容。

use super::*;
use crate::error::Diagnostics;
use crate::model::*;
use std::collections::BTreeMap;

use super::apply::resolve_video;
use super::catalog_build::MODES;
use super::parse::{parse_title, parse_video};

fn params(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

#[test]
fn composition_versions_and_discrete_flip_track() {
    let v1 = r#"测试|12|{"版本":1,"图层":[{"关键帧":[[0,960,540]]}]}"#;
    let v2 = r#"测试|12|{"版本":2,"图层":[{"关键帧":[[0,960,540]],"翻转轨道":[[3,true,null],[6,null,true],[9,false,null]]}]}"#;
    assert!(composition(v1).is_some());
    assert!(composition(v2).is_some());
    assert!(composition(&v2.replace("\"版本\":2", "\"版本\":1")).is_none());
    assert!(composition(&v2.replace("[3,true,null]", "[12,true,null]")).is_none());
    assert!(composition(&v2.replace("[3,true,null]", "[3,null,null]")).is_none());
    assert!(composition(&v2.replace("[3,true,null]", "[3,1,null]")).is_none());
    assert!(composition(&v2.replace("\"版本\":2", "\"版本\":3")).is_none());
}

#[test]
fn catalog_is_consistent() {
    let all = catalog();
    assert!(all.len() >= 100, "效果目录太少了：{}", all.len());
    let mut ids = std::collections::BTreeSet::new();
    for e in all {
        assert!(ids.insert(e.id.clone()), "目录编号重复：{}", e.id);
        assert!(
            groups().iter().any(|g| g.id == e.group),
            "{} 的分组不存在",
            e.id
        );
        assert!(
            e.timing == "instant" || e.timing == "persist" || e.timing == "timed",
            "{} 的 timing 不合法",
            e.id
        );
        let keys: Vec<&str> = e
            .macro_params
            .iter()
            .chain(e.params.iter())
            .map(|p| p.key.as_str())
            .collect();
        let mut uniq = std::collections::BTreeSet::new();
        for k in &keys {
            assert!(uniq.insert(*k), "{} 的参数名重复：{}", e.id, k);
        }
    }
    // 转场正好 22 种：基础 7 / 揭示 8 / 风格化 7
    let trans: Vec<&EffectDef> = all.iter().filter(|e| e.group == "transition").collect();
    assert_eq!(trans.len(), 22);
    assert_eq!(trans.iter().filter(|e| e.cat == "基础").count(), 7);
    assert_eq!(trans.iter().filter(|e| e.cat == "揭示").count(), 8);
    assert_eq!(trans.iter().filter(|e| e.cat == "风格化").count(), 7);
    // 幕布五种方式齐全
    for m in ["full", "bars", "side", "frame", "eye"] {
        assert!(MODES.iter().any(|(v, _)| *v == m), "缺少幕布方式 {}", m);
    }
}

#[test]
fn render_then_parse_round_trips() {
    let line = render_line(
        "camera.push",
        &params(&[("amount", "1.35"), ("dur", "45"), ("ease", "out")]),
    )
    .unwrap();
    assert_eq!(line, "<camera>:push,amount=1.35,dur=45,ease=out");
    let perf = parse_body("push,amount=1.35,dur=45,ease=out");
    assert_eq!(perf.kind, "push");
    assert!(!perf.legacy);
    assert_eq!(perf.num("amount", 0.0), 1.35);
    assert_eq!(raw_frames("camera", "push,amount=1.35,dur=45,ease=out"), 45);
    // 等于默认值的参数不写进行剧本
    let line = render_line("fx.film", &params(&[("amount", "0.7")])).unwrap();
    assert_eq!(line, "<fx>:film");
}

#[test]
fn legacy_lines_still_parse() {
    let perf = parse_body("push=1.12");
    assert!(perf.legacy);
    assert_eq!(perf.kind, "push");
    assert_eq!(raw_frames("camera", "push=1.12"), 45);
    // 曾经是死写法的 pan=120,-80
    let perf = parse_body("pan=120,-80");
    assert_eq!(perf.kind, "pan");
    assert_eq!(perf.get("pan"), Some("120,-80"));
    assert_eq!(raw_frames("fx", "rain"), 45);
    assert_eq!(raw_frames("fx", "vignette=0.5"), 45);
    assert_eq!(class("fx", "rain"), Class::Persist);
    assert_eq!(class("fx", "flash"), Class::Timed);
    assert_eq!(class("particle", "sakura,dur=300"), Class::Overlay);
    assert_eq!(class("video", "bg,a.mp4"), Class::Overlay);
    assert_eq!(class("video", "a.mp4,dur=90"), Class::Timed);
    assert_eq!(class("curtain", "close"), Class::Timed);
}

#[test]
fn title_and_video_forms() {
    let (perf, frames) = parse_title("雨夜|90|anim=typewriter,color=#fff");
    assert_eq!(perf.get("text"), Some("雨夜"));
    assert_eq!(frames, Some(90));
    assert_eq!(perf.get("anim"), Some("typewriter"));
    assert_eq!(raw_frames("title", "雨夜|45"), 45);
    assert_eq!(raw_frames("title", "雨夜"), 90);
    let v = parse_video("op.mp4,dur=90");
    assert_eq!(v.get("src"), Some("op.mp4"));
    assert_eq!(v.num("dur", 0.0), 90.0);
    let v = parse_video("bg,@/video/op.mp4");
    assert_eq!(v.kind, "bg");
    assert_eq!(v.get("src"), Some("@/video/op.mp4"));
    let v = parse_video("stop");
    assert_eq!(v.kind, "stop");
}

#[test]
fn at_and_perf_marks() {
    let at = parse_at("45,hold=90,track=2");
    assert_eq!(
        at,
        AtDirective {
            start: Some(45),
            hold: Some(90),
            track: Some(2)
        }
    );
    assert_eq!(
        parse_at("hold=30"),
        AtDirective {
            start: None,
            hold: Some(30),
            track: None
        }
    );
    assert_eq!(
        parse_at("at=60,track=3"),
        AtDirective {
            start: Some(60),
            hold: None,
            track: Some(3)
        }
    );
    assert_eq!(parse_at(""), AtDirective::default());
    assert!(matches!(
        parse_perf_mark("start,name=雨夜,loop=1"),
        Some(PerfMark::Start {
            background: true,
            ..
        })
    ));
    assert!(matches!(parse_perf_mark("end"), Some(PerfMark::End)));
    assert!(matches!(
        parse_perf_mark("stop,name=雨夜"),
        Some(PerfMark::Stop { .. })
    ));
    assert!(parse_perf_mark("pause").is_none());
}

#[test]
fn parse_line_maps_to_catalog() {
    let v = parse_line("<act>:jump,target=柳在宽,dur=30").unwrap();
    assert_eq!(v["id"], "act.jump");
    assert_eq!(v["params"]["target"], "柳在宽");
    assert_eq!(v["params"]["strength"], "1");
    let v = parse_line("<transition>:iris,frames=30").unwrap();
    assert_eq!(v["id"], "trans.iris");
    assert_eq!(v["params"]["frames"], "30");
    assert!(parse_line("[KP]:你好").is_none());
    assert!(parse_line("<wait>:10").is_none());
}

fn empty_project() -> Project {
    Project {
        meta: ProjectMeta::default(),
        config: Config::default(),
        media: vec![],
        characters: CharacterTable::default(),
        script: vec![],
        source: ProjectSource::default(),
        overrides: Overrides::default(),
        portraits: BTreeMap::new(),
    }
}

#[test]
fn relative_video_paths_resolve_under_project_root() {
    let project = empty_project();
    assert_eq!(resolve_video(&project, "video/op.mp4"), "@/video/op.mp4");
    assert_eq!(resolve_video(&project, "@/video/op.mp4"), "@/video/op.mp4");
    assert_eq!(
        resolve_video(&project, "D:/media/op.mp4"),
        "D:/media/op.mp4"
    );
    assert_eq!(
        resolve_video(&project, "\"video/op.mp4\""),
        "@/video/op.mp4"
    );
}

#[test]
fn built_in_video_uses_the_same_key_as_template_layers() {
    let project = empty_project();
    assert_eq!(
        resolve_video(&project, "@builtin/impact.webm"),
        "@builtin/impact.webm"
    );
    assert_eq!(
        resolve_video(&project, "@video/user.webm"),
        "@video/user.webm"
    );
    assert_eq!(resolve_video(&project, "@/impact.webm"), "@/impact.webm");
}

#[test]
fn builtin_commands_are_valid_lines() {
    let cmds = builtin_commands();
    let arr = cmds.as_array().unwrap();
    assert!(arr.len() >= 10);
    for c in arr {
        for l in c["lines"].as_array().unwrap() {
            let line = l.as_str().unwrap();
            let (head, body) = line.split_once(':').unwrap();
            let tag = head.trim().trim_start_matches('<').trim_end_matches('>');
            assert!(
                is_perf_tag(tag) || tag == "background",
                "内置指令里有不认识的行：{}",
                line
            );
            if is_perf_tag(tag) {
                let perf = parse_any(tag, body);
                // 写了种类词的，种类必须在目录里
                if ["video", "curtain", "transition", "particle", "act"].contains(&tag)
                    && !perf.params.contains_key("src")
                {
                    assert!(
                        find_kind(tag, &perf.kind).is_some(),
                        "内置指令里有目录外的种类：{}",
                        line
                    );
                }
            }
        }
    }
}

#[test]
fn every_catalog_effect_renders_and_parses_back() {
    for e in catalog() {
        let mut params = defaults(e);
        if e.tag == "title" {
            params.insert("text".into(), "测试".into());
        }
        if e.tag == "video" {
            params.insert("src".into(), "op.mp4".into());
        }
        if e.id == "fx.mask" {
            params.remove("target");
        }
        if e.id == "flow.at" {
            params.insert("at".into(), "30".into());
        }
        let line = render_line(&e.id, &params)
            .unwrap_or_else(|err| panic!("{} 生成失败：{}", e.id, err));
        let (head, _body) = line.split_once(':').unwrap();
        let tag = head.trim().trim_start_matches('<').trim_end_matches('>');
        assert_eq!(tag, e.tag, "{} 的标签不对：{}", e.id, line);
        let parsed = parse_line(&line)
            .unwrap_or_else(|| panic!("{} 生成的行解析不回来：{}", e.id, line));
        assert_eq!(parsed["id"], e.id, "{} 生成的行对不上目录：{}", e.id, line);
    }
}

#[test]
fn legacy_values_survive_the_new_parser() {
    let project = empty_project();
    let mut scene = Scene::default();
    let ctx = Ctx {
        project: &project,
        line: 3,
        start: 100,
        frames: 45,
        rel: 0,
        block_len: 0,
        block_loop: false,
    };
    let mut cues = vec![];
    let mut open = vec![];
    let mut diag = Diagnostics::default();
    apply(
        "fx",
        "flash=0.5",
        &ctx,
        &mut scene,
        &mut open,
        &mut cues,
        &mut diag,
    );
    assert!((scene.flash - 0.5).abs() < 1e-9);
    apply(
        "fx",
        "vignette=0.3",
        &ctx,
        &mut scene,
        &mut open,
        &mut cues,
        &mut diag,
    );
    assert!((scene.vignette - 0.3).abs() < 1e-9);
    apply(
        "fx",
        "grade=cold",
        &ctx,
        &mut scene,
        &mut open,
        &mut cues,
        &mut diag,
    );
    assert_eq!(scene.grade, "cold");
    // 旧写法的镜头不补间：立刻到位，也不产生演出事件
    apply(
        "camera", "push=12", &ctx, &mut scene, &mut open, &mut cues, &mut diag,
    );
    assert!((scene.camera.push - 1.12).abs() < 1e-9);
    assert!(cues.is_empty());
    // 新写法的镜头补间：画面先落到终点，过程交给演出事件
    let before = cues.len();
    apply(
        "camera",
        "push,amount=1.3,dur=30,ease=out",
        &ctx,
        &mut scene,
        &mut open,
        &mut cues,
        &mut diag,
    );
    assert_eq!(cues.len(), before + 1);
    assert!((scene.camera.push - 1.3).abs() < 1e-9);
    assert!((cues[before].to["push"].parse::<f64>().unwrap() - 1.3).abs() < 1e-9);
    assert!((cues[before].from["push"].parse::<f64>().unwrap() - 1.12).abs() < 1e-9);
    assert_eq!(cues[before].frames, 30);
    assert_eq!(cues[before].ease, "out");
}

#[test]
fn line_timing_tells_whether_the_story_waits() {
    // 叠在剧情上的：写不写时长都不用等（写了时长只是决定它自己播多久）
    assert_eq!(line_timing("<particle>:rain_m"), Some((0, false)));
    assert_eq!(line_timing("<particle>:rain_m,dur=60"), Some((60, false)));
    assert_eq!(line_timing("<act>:hit"), Some((30, false)));
    // 一直生效的画面效果：默认不等
    assert_eq!(line_timing("<fx>:film"), Some((1, false)));
    assert_eq!(line_timing("<fx>:film,dur=60"), Some((60, true)));
    // 瞬时特效、幕布、镜头补间：后面的指令要等它
    assert_eq!(line_timing("<fx>:flash"), Some((24, true)));
    assert_eq!(line_timing("<fx>:clear"), Some((1, true)));
    assert_eq!(
        line_timing("<camera>:push,amount=1.2,dur=30"),
        Some((30, true))
    );
    assert_eq!(line_timing("<video>:bg,clip.mp4"), Some((0, false)));
    assert_eq!(line_timing("<video>:clip.mp4,dur=60"), Some((60, true)));
    // 不是演出指令
    assert_eq!(line_timing("[柳在宽]:今晚的雨"), None);
    assert_eq!(line_timing("# 注释"), None);
    // 解析一行时也带着这两个数
    let p = parse_line("<fx>:flash").unwrap();
    assert_eq!(
        (p["frames"].as_u64(), p["advance"].as_bool()),
        (Some(24), Some(true))
    );
    // 目录里每个效果都有（连还没选视频的也有：按占位值量）
    let all = catalog_json();
    for e in all["effects"].as_array().unwrap() {
        assert!(!e["frames"].is_null(), "{} 没给出占时", e["id"]);
    }
}

#[test]
fn fx_scoped_target_only_affects_background_flag() {
    let line = "<fx:shake=background>:strength=16,dur=24";
    let p = parse_line(line).unwrap();
    assert_eq!(p["tag"], "fx");
    assert_eq!(p["kind"], "shake");
    assert_eq!(p["params"]["target"], "background");
    assert_eq!(p["params"]["strength"], "16");
    assert_eq!(p["frames"], 24);
    assert_eq!(line_timing(line), Some((24, true)));

    let project = empty_project();
    let ctx = Ctx {
        project: &project,
        line: 1,
        start: 0,
        frames: 24,
        rel: 0,
        block_len: 0,
        block_loop: false,
    };
    let mut scene = Scene::default();
    let mut cues = vec![];
    let mut open = vec![];
    let mut diag = Diagnostics::default();
    apply(
        "fx",
        "shake,target=background,strength=16,dur=24",
        &ctx,
        &mut scene,
        &mut open,
        &mut cues,
        &mut diag,
    );
    assert!((scene.shake - 16.0).abs() < 1e-9);
    assert_eq!(
        scene.fx_params.get("target").map(String::as_str),
        Some("background")
    );
    let mut scene2 = Scene::default();
    apply(
        "fx",
        "shake,strength=16,dur=24",
        &ctx,
        &mut scene2,
        &mut open,
        &mut cues,
        &mut diag,
    );
    assert_eq!(scene2.fx_params.get("target"), None);

    let stmts = crate::syntax::parse_rgl(line).unwrap();
    match &stmts[0].kind {
        StatementKind::Extension { name, body } => {
            assert_eq!(name, "fx");
            assert_eq!(body, "shake,target=background,strength=16,dur=24");
        }
        other => panic!("不是扩展指令：{other:?}"),
    }
}
