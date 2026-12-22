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
    let v1 = r#"<compose>:name=测试,time=(0,12),data={"版本":1,"图层":[{"关键帧":[[0,960,540]]}]}"#;
    let v2 = r#"<compose>:name=测试,time=(0,12),data={"版本":2,"图层":[{"关键帧":[[0,960,540]],"翻转轨道":[[3,true,null],[6,null,true],[9,false,null]]}]}"#;
    fn body(line: &str) -> &str { line.strip_prefix("<compose>:").unwrap() }
    assert!(composition(body(v1)).is_some());
    assert!(composition(body(v2)).is_some());
    assert!(crate::rules::decode(v1).is_ok());
    assert!(composition(body(&v2.replace("\"版本\":2", "\"版本\":1"))).is_none());
    assert!(composition(body(&v2.replace("[3,true,null]", "[12,true,null]"))).is_none());
    assert!(composition(body(&v2.replace("[3,true,null]", "[3,null,null]"))).is_none());
    assert!(composition(body(&v2.replace("[3,true,null]", "[3,1,null]"))).is_none());
    assert!(composition(body(&v2.replace("\"版本\":2", "\"版本\":3"))).is_none());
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
    assert_eq!(line, "<fx:camera.push>:time=(0,45),amount=(1.35,1.35),ease=out");
    let perf = parse_body("push,amount=1.35,dur=45,ease=out");
    assert_eq!(perf.kind, "push");
    assert!(!perf.legacy);
    assert_eq!(perf.num("amount", 0.0), 1.35);
    assert_eq!(raw_frames("camera", "push,amount=1.35,dur=45,ease=out"), 45);
    // 等于默认值的参数不写进行剧本
    let line = render_line("fx.film", &params(&[("amount", "0.7")])).unwrap();
    assert_eq!(line, "<fx:fx.film>:amount=(0.7,0.7)");
}

#[test]
fn old_show_tags_are_rejected_but_internal_body_parser_works() {
    for old in [
        "<camera>:push,amount=1.2,dur=30",
        "<fx>:rain",
        "<particle>:sakura,dur=300",
        "<video>:bg,a.mp4",
        "<curtain>:close",
        "<title>:标题|90",
        "<transition>:iris,frames=30",
        "<weather>:rain=heavy",
        "<prop>:怀表",
    ] {
        assert!(parse_line(old).is_none(), "旧扩展行不应再被统一语法识别：{old}");
        assert!(crate::syntax::parse_rgl(old).is_err(), "旧扩展行语法应报错：{old}");
    }
    let perf = parse_body("push=1.12");
    assert!(perf.legacy);
    assert_eq!(perf.kind, "push");
    assert_eq!(raw_frames("camera", "push=1.12"), 45);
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
    // 显式 src= 不能被裸文件名分支覆盖；裸文件名仍补进 src。
    let v = parse_video("src=@/video/a.mp4,dur=30");
    assert_eq!(v.kind, "");
    assert_eq!(v.get("src"), Some("@/video/a.mp4"));
    assert_eq!(v.num("dur", 0.0), 30.0);
    let v = parse_video("a.mp4,src=b.mp4");
    assert_eq!(v.get("src"), Some("b.mp4"));
}

#[test]
fn video_play_catalog_has_superkey_and_in_fields() {
    let all = catalog();
    let play = all.iter().find(|e| e.id == "video.play").expect("缺少 video.play");
    let keys: Vec<&str> = play
        .macro_params
        .iter()
        .chain(play.params.iter())
        .map(|p| p.key.as_str())
        .collect();
    for k in [
        "src",
        "dur",
        "loop",
        "volume",
        "in",
        "rate",
        "key",
        "keycolor",
        "tolerance",
        "softness",
        "spill",
        "edge",
        "feather",
    ] {
        assert!(keys.contains(&k), "video.play 缺少参数 {k}: {keys:?}");
    }
    let in_field = play
        .macro_params
        .iter()
        .chain(play.params.iter())
        .find(|p| p.key == "in")
        .unwrap();
    assert_eq!(in_field.name, "素材入点（秒）");
}

#[test]
fn at_and_perf_marks() {
    let at = parse_at("time=(45,135),track=2");
    assert_eq!(
        at,
        AtDirective {
            start: Some(45),
            hold: Some(90),
            track: Some(2)
        }
    );
    assert_eq!(
        parse_at("duration=30"),
        AtDirective {
            start: None,
            hold: Some(30),
            track: None
        }
    );
    assert_eq!(
        parse_at_checked("time=(60,60),track=3").unwrap(),
        AtDirective {
            start: Some(60),
            hold: None,
            track: Some(3)
        }
    );
    assert!(parse_at_checked("").is_err());
    assert!(parse_at_checked("45,hold=90").is_err());
    assert!(parse_at_checked("at=60").is_err());
    assert!(parse_at_checked("hold=30").is_err());
    // 命名时间元组：时间=(开始,结束) → start + hold
    assert_eq!(
        parse_at("time=(30,70),track=3"),
        AtDirective {
            start: Some(30),
            hold: Some(40),
            track: Some(3)
        }
    );
    let stmts = crate::syntax::parse_rgl("<at>:time=(30,70),track=3").unwrap();
    match &stmts[0].kind {
        StatementKind::Extension { name, body } => {
            assert_eq!(name, "at");
            assert_eq!(body, "time=(30,70),track=3");
        }
        other => panic!("不是定时扩展：{other:?}"),
    }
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
    let v = parse_line("<fx:act.jump>:time=(0,30),target=柳在宽").unwrap();
    assert_eq!(v["id"], "act.jump");
    assert_eq!(v["params"]["target"], "柳在宽");
    assert_eq!(v["params"]["strength"], "1");
    let v = parse_line("<fx:trans.iris>:time=(0,30)").unwrap();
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
            assert!(!line.contains("<fx>:"), "内置指令仍含旧写法：{line}");
            assert!(
                crate::syntax::parse_rgl(line).is_ok(),
                "内置指令无法解析：{line}"
            );
            if line.starts_with("<fx:") || line.starts_with("<at>:") || line.starts_with("<compose>:") || line.starts_with("<perf>:") {
                assert!(parse_line(line).is_some(), "内置指令无法按演出行解析：{line}");
            }
        }
    }
}

#[test]
fn builtin_presets_and_templates_are_valid() {
    let items = builtin_items();
    let arr = items.as_array().expect("内置预设/模板必须是数组");
    assert!(arr.len() >= 12, "内置预设/模板太少：{}", arr.len());
    let mut ids = std::collections::BTreeSet::new();
    let mut presets = 0;
    let mut templates = 0;
    for item in arr {
        let id = item["id"].as_str().unwrap_or("");
        assert!(!id.is_empty() && ids.insert(id.to_string()), "内置条目 id 重复/为空：{id}");
        assert_eq!(item["builtIn"], true, "{id} 缺少 builtIn");
        assert!(!item["name"].as_str().unwrap_or("").is_empty(), "{id} 缺少名称");
        match item["kind"].as_str().unwrap_or("") {
            "preset" => {
                presets += 1;
                let effect_id = item["effectId"].as_str().expect("预设缺少 effectId");
                find(effect_id).unwrap_or_else(|| panic!("{id} 引用了不存在的效果：{effect_id}"));
                let mut params = BTreeMap::new();
                if let Some(obj) = item["params"].as_object() {
                    for (k, v) in obj {
                        let val = v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string());
                        params.insert(k.clone(), val);
                    }
                }
                let line = render_line(effect_id, &params)
                    .unwrap_or_else(|e| panic!("{id} 预设参数无法生成行：{e}"));
                assert_eq!(item["line"].as_str().unwrap_or(""), line, "{id} 的 line 与参数不一致");
                assert!(parse_line(&line).is_some(), "{id} 生成的行无法解析：{line}");
            }
            "template" => {
                templates += 1;
                let line = item["line"].as_str().expect("模板缺少 line");
                let body = line.strip_prefix("<compose>:").unwrap_or_else(|| panic!("{id} 模板不是 compose 行"));
                assert!(composition(body).is_some(), "{id} 模板无法通过 composition 校验");
                assert!(crate::rules::decode(line).is_ok(), "{id} 模板无法通过 rules::decode：{:?}", crate::rules::decode(line).err());
            }
            other => panic!("{id} 未知内置条目类型：{other}"),
        }
    }
    assert!(presets >= 6 && templates >= 3, "内置预设/模板数量不足：presets={presets}, templates={templates}");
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
        if e.tag == "layer" {
            params.insert("src".into(), "clip.png".into());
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
        let want_tag = match e.tag.as_str() { "at" => "at", "perf" => "perf", _ => "fx" };
        assert_eq!(tag, want_tag, "{} 的标签不对：{}", e.id, line);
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
    assert_eq!(line_timing("<fx:particle.rain_m>:time=(0,0)"), Some((0, false)));
    assert_eq!(line_timing("<fx:particle.rain_m>:time=(0,60)"), Some((60, false)));
    assert_eq!(line_timing("<fx:act.hit>:time=(0,30)"), Some((30, false)));
    assert_eq!(line_timing("<fx:fx.film>:amount=(0.7,0.7)"), Some((1, false)));
    assert_eq!(line_timing("<fx:fx.flash>:time=(0,24)"), Some((24, true)));
    assert_eq!(line_timing("<fx:fx.clear>:"), Some((1, true)));
    assert_eq!(line_timing("<fx:camera.push>:time=(0,30),amount=(1.2,1.2)"), Some((30, true)));
    assert_eq!(line_timing("<fx:video.bg>:time=(0,0),src=clip.mp4"), Some((0, false)));
    assert_eq!(line_timing("<fx:video.play>:time=(0,60),src=clip.mp4"), Some((60, true)));
    assert_eq!(line_timing("[柳在宽]:今晚的雨"), None);
    assert_eq!(line_timing("# 注释"), None);
    let p = parse_line("<fx:fx.flash>:time=(0,24)").unwrap();
    assert_eq!((p["frames"].as_u64(), p["advance"].as_bool()), (Some(24), Some(true)));
    let all = catalog_json();
    for e in all["effects"].as_array().unwrap() {
        assert!(!e["frames"].is_null(), "{} 没给出占时", e["id"]);
    }
}

#[test]
fn fx_scoped_target_only_affects_background_flag() {
    let line = "<fx:fx.shake=background>:time=(0,24),strength=(16,16)";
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
            assert!(body.contains("shake") && body.contains("target=background") && body.contains("strength=16") && body.contains("dur=24"), "body={body}");
        }
        other => panic!("不是扩展指令：{other:?}"),
    }
}


#[test]
fn unified_show_syntax_expands_to_legacy_actions() {
    // 命名元组：时间=(开始,结束)、强度=(起始,结束)，其余参数直接 键=值
    let line = "<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=x";
    let p = parse_line(line).unwrap();
    assert_eq!(p["tag"], "fx");
    assert_eq!(p["kind"], "shake");
    assert_eq!(p["params"]["strength"], "16");
    assert_eq!(p["params"]["dur"], "24");
    assert_eq!(p["params"]["dir"], "x");
    assert_eq!(p["params"]["target"], "background");
    assert_eq!(p["frames"], 24);
    assert_eq!(line_timing(line), Some((24, true)));

    let stmts = crate::syntax::parse_rgl(line).unwrap();
    match &stmts[0].kind {
        StatementKind::Extension { name, body } => {
            assert_eq!(name, "fx");
            assert!(body.contains("shake") && body.contains("target=background") && body.contains("strength=16"));
        }
        other => panic!("不是扩展指令：{other:?}"),
    }
    let project = empty_project();
    let ctx = Ctx { project: &project, line: 1, start: 0, frames: 24, rel: 0, block_len: 0, block_loop: false };
    let mut scene = Scene::default();
    let mut cues = vec![];
    let mut open = vec![];
    let mut diag = Diagnostics::default();
    apply("fx", "shake,target=background,dir=x,dur=24,strength=16", &ctx, &mut scene, &mut open, &mut cues, &mut diag);
    assert!((scene.shake - 16.0).abs() < 1e-9);
    assert_eq!(scene.fx_params.get("target").map(String::as_str), Some("background"));

    // 闪白颜色代码 + 命名范围
    let flash = parse_line("<fx:fx.flash>:time=(0,18),amount=(0.8,0.8),color=#ff0000").unwrap();
    assert_eq!(flash["id"], "fx.flash");
    assert_eq!(flash["params"]["amount"], "0.8");
    assert_eq!(flash["params"]["dur"], "18");
    assert_eq!(flash["params"]["color"], "#ff0000");

    // 位置参数按目录顺序补齐：标题文字
    let title = parse_line("<fx:text.title>:time=(0,90),size=(72,72),text=你好").unwrap();
    assert_eq!(title["id"], "text.title");
    assert_eq!(title["params"]["text"], "你好");
    assert_eq!(title["params"]["frames"], "90");
    assert_eq!(title["params"]["size"], "72");
    assert_eq!(line_timing("<fx:text.title>:time=(0,90),size=(72,72),text=你好"), Some((90, true)));

    // 镜头和粒子也共用同一条语法，时间元组映射到 dur；主值终值写入 amountTo
    let cam = parse_line("<fx:camera.push>:time=(0,45),amount=(1.3,1.3),ease=inout").unwrap();
    assert_eq!(cam["id"], "camera.push");
    assert_eq!(cam["params"]["dur"], "45");
    assert_eq!(line_timing("<fx:camera.push>:time=(0,45),amount=(1.3,1.3),ease=inout"), Some((45, true)));
    let snow = parse_line("<fx:particle.snow_m>:time=(0,120),amount=(80,40)").unwrap();
    assert_eq!(snow["id"], "particle.snow_m");
    assert_eq!(snow["params"]["amount"], "80");
    assert_eq!(snow["params"]["amountTo"], "40");
    assert_eq!(snow["params"]["dur"], "120");
    assert_eq!(line_timing("<fx:particle.snow_m>:time=(0,120),amount=(80,40)"), Some((120, false)));

// 旧裸元组语法不再接受
    assert!(parse_line("<fx:fx.flash>:(0,18),(0.8,0.8),color=#ff0000").is_none());
    assert!(crate::syntax::parse_rgl("<fx:fx.flash>:(0,18),(0.8,0.8),color=#ff0000").is_err());
    assert!(parse_line("<fx:fx.flash>:time=(0,18),amount=(0.8,0.8),color=#ff0000").is_some());
    

    // 未知动作 / 不支持的目标 / 结束早于开始都报错
    assert!(crate::syntax::parse_rgl("<fx:fx.not_here>:time=(0,10),amount=(1,1)").is_err());
    assert!(crate::syntax::parse_rgl("<fx:fx.flash=background>:time=(0,10),amount=(1,1)").is_err());
    assert!(crate::syntax::parse_rgl("<fx:fx.shake>:time=(30,10),strength=(1,1)").is_err());
    assert!(parse_line("<fx:fx.flash=background>:time=(0,10),amount=(1,1)").is_none());
    assert!(parse_line("<fx:fx.shake>:time=(30,10),strength=(1,1)").is_none());
}

#[test]
fn bgm_fade_catalog_and_show_syntax() {
    let def = crate::perf::find("fx.bgm.fade").expect("缺少背景音乐淡入淡出");
    assert_eq!(def.name, "背景音乐淡入淡出");
    assert_eq!(def.group, "audio");
    assert_eq!(def.timing, "timed");
    assert_eq!(def.default_dur, 30);
    let line = crate::perf::render_line("fx.bgm.fade", &crate::perf::defaults(def)).unwrap();
    assert_eq!(line, "<fx:fx.bgm.fade>:time=(0,30)");
    let parsed = parse_line(&line).expect("默认 BGM 淡入淡出行应能解析");
    assert_eq!(parsed["id"], "fx.bgm.fade");
    assert_eq!(parsed["params"]["dur"], "30");
    let out = parse_line("<fx:fx.bgm.fade>:time=(10,40),mode=out").expect("淡出行");
    assert_eq!(out["id"], "fx.bgm.fade");
    assert_eq!(out["params"]["at"], "10");
    assert_eq!(out["params"]["dur"], "30");
    assert_eq!(out["params"]["mode"], "out");
    let expanded = crate::perf::expand_show_line("<fx:fx.bgm.fade>:time=(0,30),mode=in")
        .expect("是统一动作行")
        .expect("应展开成功");
    assert_eq!(expanded, "<fx>:bgm.fade");
}
