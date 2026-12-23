//! `.rgpj` 单元测试：原生位置/计时/立绘、行身份与淡入、扩展行、Pos 往返、剧集排序/删除与多集合并。

    use super::*;
    use crate::model::*;
    use serde_json::Value;
    use std::path::PathBuf;

    const PROJ: &str = "../../private-fixtures/echo";

    fn doc_from(files: &str) -> ProjectDoc {
        let d = PathBuf::from(files);
        if !d.exists() {
            return ProjectDoc::default();
        }
        ProjectDoc {
            media: std::fs::read_to_string(d.join("media.txt")).unwrap(),
            chars: std::fs::read_to_string(d.join("characters.tsv")).unwrap(),
            rgl: std::fs::read_to_string(d.join("script.rgl")).unwrap(),
            ..ProjectDoc::default()
        }
    }

    #[test]
    fn native_position_refs_remain_executable() {
        let mut doc = crate::project::sample_doc();
        doc.rgl = "<move:liu>:右边\n<move:cui>:网格[1,2]+(-10,25)\n<move:liu>:右边-左边".to_owned();
        let original = log_struct(&doc.rgl).unwrap();
        assert_eq!(original["0"]["value"]["pos1"], "$右边");
        assert_eq!(original["1"]["value"]["pos1"]["object"], "$网格");
        assert_eq!(original["2"]["value"]["pos2"], "$左边");
        let text = export_rgpj(&doc, None, "位置").unwrap();
        let back = import_rgpj(&text, "位置.rgpj", None).unwrap();
        assert_eq!(back.doc.rgl.trim_end(), doc.rgl);
        assert_eq!(log_struct(&back.doc.rgl).unwrap(), original);
    }

    #[test]
    fn workspace_stays_with_its_episode() {
        let mut doc = crate::project::sample_doc();
        doc.rgl = "[柳在宽]:开场".into();
        doc.meta.describe = "说明\n[mw-edit-workspace-v1]\n{\"version\":1}".into();
        let text = export_rgpj(&doc, None, "开场").unwrap();
        let back = import_rgpj(&text, "copy.rgpj", Some("开场")).unwrap().doc;
        assert_eq!(back.meta.describe, doc.meta.describe);
    }

    #[test]
    fn native_timing_and_portraits_survive_rgpj_roundtrip() {
        let mut doc = crate::project::sample_doc();
        doc.rgl = "[柳在宽.default]:信上说，门廊里会亮三次灯。\n[崔允.思考]:刚才是第二次。".into();
        doc.overrides.global.auto_hold = 13;
        let before = crate::project::compile_doc(&doc).1.total_frames;
        let text = export_rgpj(&doc, None, "开场").unwrap();
        let back = import_rgpj(&text, "copy.rgpj", Some("开场")).unwrap().doc;
        assert_eq!(back.portraits, doc.portraits);
        assert_eq!(back.overrides.global.auto_hold, 13);
        assert_eq!(back.overrides.global.echo_timing, Some(false));
        assert_eq!(crate::project::compile_doc(&back).1.total_frames, before);
        let mut invalid = parse_rgpj_value(&text).unwrap();
        invalid["_moworkshop"]["settingsByEpisode"]["开场"]["version"] = 7.into();
        assert!(import_rgpj(&invalid.to_string(), "bad.rgpj", None).is_err());
    }

    #[test]
    fn timeline_markers_survive_rgpj_roundtrip() {
        let mut doc = crate::project::sample_doc();
        doc.rgl = "[柳在宽]:你好。\n[崔允.冷淡]:再见。".into();
        doc.overrides.markers = vec![
            TimelineMarker {
                id: "mk-1".into(),
                frame: 42,
                name: "高潮".into(),
                color: "#e06c75".into(),
            },
            TimelineMarker {
                id: "mk-2".into(),
                frame: 180,
                name: "收尾".into(),
                color: "#61afef".into(),
            },
        ];
        let exported = export_rgpj(&doc, None, "开场").unwrap();
        let value = parse_rgpj_value(&exported).unwrap();
        assert_eq!(
            value["_moworkshop"]["settingsByEpisode"]["开场"]["markers"][0]["name"],
            "高潮"
        );
        let back = import_rgpj(&exported, "markers.rgpj", Some("开场")).unwrap();
        assert_eq!(back.doc.overrides.markers, doc.overrides.markers);
        let plain = export_rgpj(&crate::project::sample_doc(), None, "开场").unwrap();
        assert!(!plain.contains("\"markers\""));
    }

    #[test]
    fn line_identity_and_fade_survive_rgpj_roundtrip() {
        let mut doc = crate::project::sample_doc();
        doc.rgl = "[柳在宽]:你好。".into();
        doc.overrides.lines.insert(
            "1".into(),
            LineOverride {
                id: Some("line-stable-1".into()),
                fade: Some(LineFadeSpec {
                    keys: vec![
                        OpacityKey {
                            t: 0,
                            o: 10,
                            e: "平滑".into(),
                        },
                        OpacityKey {
                            t: 9,
                            o: 100,
                            e: "匀速".into(),
                        },
                    ],
                    frames: 9,
                    anchor: "dialogue-start".into(),
                    target: "speakers".into(),
                }),
                ..Default::default()
            },
        );
        doc.overrides.line_conflicts.push(LineIdentityConflict {
            id: "line-conflict-1".into(),
            source_line: 2,
            raw: "[柳在宽]:重复".into(),
            override_data: LineOverride {
                id: Some("line-conflict-1".into()),
                fade: Some(LineFadeSpec {
                    frames: 6,
                    anchor: "dialogue-start".into(),
                    target: "speakers".into(),
                    ..Default::default()
                }),
                ..Default::default()
            },
        });
        let exported = export_rgpj(&doc, None, "e").unwrap();
        let value = parse_rgpj_value(&exported).unwrap();
        assert_eq!(
            value["logfile"]["e"]["0"]["_moworkshop"]["id"],
            "line-stable-1"
        );
        assert_eq!(
            value["_moworkshop"]["conflictsByEpisode"]["e"][0]["id"],
            "line-conflict-1"
        );
        let back = import_rgpj(&exported, "e.rgpj", Some("e")).unwrap();
        let line = back.doc.overrides.lines.get("1").expect("恢复行覆盖");
        assert_eq!(line.id.as_deref(), Some("line-stable-1"));
        assert_eq!(line.fade, doc.overrides.lines["1"].fade);
        assert_eq!(
            line.fade
                .as_ref()
                .map(|f| (f.frames, f.anchor.as_str(), f.target.as_str())),
            Some((9, "dialogue-start", "speakers"))
        );
        assert_eq!(back.doc.rgl.trim_end(), doc.rgl);
        assert_eq!(
            back.doc.overrides.line_conflicts,
            doc.overrides.line_conflicts
        );
        let other = crate::project::sample_doc();
        let both = export_rgpj(&other, Some(&value), "other").unwrap();
        assert!(import_rgpj(&both, "copy.rgpj", Some("other"))
            .unwrap()
            .doc
            .overrides
            .line_conflicts
            .is_empty());
        assert_eq!(
            import_rgpj(&both, "copy.rgpj", Some("e"))
                .unwrap()
                .doc
                .overrides
                .line_conflicts,
            doc.overrides.line_conflicts
        );
        let mut broken = parse_rgpj_value(&both).unwrap();
        broken["_moworkshop"]["conflictsByEpisode"]["e"] = serde_json::json!("bad");
        assert!(import_rgpj(&broken.to_string(), "broken.rgpj", Some("e")).is_err());
    }

    #[test]
    fn native_replay_sections_and_placeholders_roundtrip() {
        let mut doc = crate::project::sample_doc();
        doc.rgl = [
            "<dice>:(侦查,100,45,17),(方向,6,NA,0)",
            "<hitpoint>:(甲,12,11,7)",
            "<wait>:30",
            "<clear>:聊天",
            "<table:甲.身份>:医生",
            "<table:甲.笑.身份>:乘客",
            "<animation>:(liu,cui)",
            "<animation>:NA",
            "<bubble>:NA",
            "<move:liu>:(80,120)",
            "[甲]:早{*}",
            "[甲]:早{*早上好}",
            "[甲]:早{音效;*}",
            "# [摸工坊扩展] 真实注释",
            "# [摸工坊原注] 另一条",
            "<hitpoint>:(甲,10,9,-2)",
            "<fx:weather.snow>:amount=(1,1)",
        ]
        .join("\n");
        let before = log_struct(&doc.rgl).unwrap();
        for (i, kind) in [
            "dice",
            "hitpoint",
            "wait",
            "clear",
            "table",
            "table",
            "animation",
            "animation",
            "bubble",
            "move",
            "dialog",
            "dialog",
            "dialog",
        ]
        .iter()
        .enumerate()
        {
            assert_eq!(before[i.to_string()]["type"], *kind, "{i}: {before}");
        }
        let text = export_rgpj(&doc, None, "短片").unwrap();
        let back = import_rgpj(&text, "短片.rgpj", None).unwrap();
        assert_eq!(back.doc.rgl.trim_end(), doc.rgl);
        assert_eq!(log_struct(&back.doc.rgl).unwrap(), before);
    }

    #[test]
    fn structs_match_python_shape() {
        let doc = doc_from(PROJ);
        if doc.rgl.is_empty() {
            return; // 样例工程不在本机时跳过（CI 上不跑这一组）
        }
        let media = media_struct(&doc.media).unwrap();
        assert!(media.get("主文本").is_some(), "媒体对象应以名字为键");
        assert!(media
            .as_object()
            .unwrap()
            .values()
            .any(|v| v.get("type").and_then(|t| t.as_str()) == Some("comment")));
        let chars = chars_struct(&doc.chars).unwrap();
        let row = chars.get("NPC.default").expect("角色表键为 Name.Subtype");
        assert!(
            row.get("PitchRate").unwrap().is_number(),
            "语速/语调必须是数字"
        );
        let log = log_struct(&doc.rgl).unwrap();
        assert_eq!(
            log.as_object().unwrap().len(),
            300,
            "每行一个 section，键为 0..299"
        );
        assert_eq!(log["0"]["type"], "comment");
    }

    #[test]
    fn extension_lines_become_marked_comments_and_come_back() {
        let mut doc = doc_from(PROJ);
        if doc.rgl.is_empty() {
            return;
        }
        let before = doc.rgl.lines().count();
        let mut rgl = String::from(doc.rgl.trim_end_matches('\n'));
        rgl.push_str("\n<fx:weather.snow>:amount=(1,1)\n<fx:particle.sakura>:time=(0,0)\n<perf>:start,name=雨夜\n");
        doc.rgl = rgl;
        let log = log_struct(&doc.rgl).unwrap();
        let n = log.as_object().unwrap().len();
        assert_eq!(
            n,
            before + 3,
            "每行一个 section，回声工坊不认的行也不再被拒绝"
        );
        assert_eq!(log[(n - 3).to_string()]["type"], "comment");
        assert_eq!(
            log[(n - 3).to_string()]["content"],
            " [摸工坊扩展] <fx:weather.snow>:amount=(1,1)"
        );
        assert_eq!(
            log[(n - 1).to_string()]["content"],
            " [摸工坊扩展] <perf>:start,name=雨夜"
        );
        // 写成 .rgpj 再读回来：三行演出指令原样还原，行数不变
        let text = export_rgpj(&doc, None, "e").unwrap();
        let back = import_rgpj(&text, "C:/tmp/t.rgpj", Some("e")).unwrap();
        let tail: Vec<&str> = back.doc.rgl.lines().rev().take(3).collect::<Vec<_>>();
        assert_eq!(
            tail,
            vec![
                "<perf>:start,name=雨夜",
                "<fx:particle.sakura>:time=(0,0)",
                "<fx:weather.snow>:amount=(1,1)"
            ]
        );
        assert_eq!(back.doc.rgl.lines().count(), doc.rgl.lines().count());
    }

    #[test]
    fn pos_roundtrip_from_struct() {
        // 原版 struct 里 Pos/FreePos 的 pos 是数组；导入必须写成 FreePos(988,121)，
        // 不能写成 FreePos((988,121))（后者原版会报语法错误，且每次读写多套一层括号）
        let text = r#"{
            "config": {"Name":"t","Cover":"","Width":1920,"Height":1080,"frame_rate":30,"Zorder":["BG1"]},
            "mediadef": {"0": {"type":"FreePos","pos":[988,121]}},
            "chartab": {"A.default":{"Name":"A","Subtype":"default","Animation":"NA","Bubble":"NA","Voice":"NA","SpeechRate":0,"PitchRate":0}},
            "logfile": {"e": {"0": {"type":"blank"}}}
        }"#;
        let p = import_rgpj(text, "C:/tmp/t.rgpj", None).unwrap();
        assert!(p.doc.media.contains("FreePos(988,121)"), "{}", p.doc.media);
        let objs = crate::media::parse_media_def(&p.doc.media).unwrap();
        let again = crate::media::export_media_def(&objs);
        assert!(
            again.contains("FreePos(988,121)"),
            "再导出不能加括号：{}",
            again
        );
    }

    #[test]
    fn episode_order_extension_and_delete_roundtrip() {
        let text = r#"{"config":{},"mediadef":{},"chartab":{},"logfile":{"乙":{"0":{"type":"blank"}},"甲":{"0":{"type":"blank"}},"丙":{"0":{"type":"blank"}}}}"#;
        let (reordered, order) = reorder_episodes(
            text,
            &["丙".into(), "甲".into(), "乙".into(), "不存在".into()],
        )
        .unwrap();
        assert_eq!(order, vec!["丙", "甲", "乙"]);
        let imported = import_rgpj(&reordered, "x.rgpj", None).unwrap();
        assert_eq!(imported.episodes, vec!["丙", "甲", "乙"]);
        let (deleted, left, removed) = delete_episode(&reordered, "甲").unwrap();
        assert!(removed);
        assert_eq!(left, vec!["丙", "乙"]);
        let imported = import_rgpj(&deleted, "x.rgpj", None).unwrap();
        assert_eq!(imported.episodes, vec!["丙", "乙"]);
        assert!(!delete_episode(text, "不存在").unwrap().2);
        let one = r#"{"config":{},"mediadef":{},"chartab":{},"logfile":{"甲":{"0":{"type":"blank"}}}}"#;
        assert!(delete_episode(one, "甲").is_err());
    }

    #[test]
    fn export_merges_other_episodes() {
        let doc = doc_from(PROJ);
        if doc.rgl.is_empty() {
            return;
        }
        let base = serde_json::json!({ "logfile": { "其他集": { "0": { "type": "blank" } } }, "extra": 1 });
        let text = export_rgpj(&doc, Some(&base), "第三集").unwrap();
        let v: Value = serde_json::from_str(&text).unwrap();
        assert!(v["logfile"].get("其他集").is_some(), "别的集必须原样保留");
        assert!(v["logfile"].get("第三集").is_some());
        assert_eq!(v["extra"], 1);
        assert_eq!(v["config"]["Name"], doc.meta.name);
        assert!(text.contains("\n    \"config\""), "缩进应为 4 空格");
    }
