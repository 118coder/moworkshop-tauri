//! 时间轴内核回归测试（从 `timeline.rs` 拆出的能力测试集）。
//! 通过 `use super::*` 直接验证排期、对白、气泡、常驻槽位与回声对齐契约。
    use super::*;

    fn project_of(rgl: &str) -> Project {
        let mut p = Project {
            meta: ProjectMeta::default(),
            config: Config::default(),
            media: vec![],
            characters: CharacterTable::default(),
            script: crate::syntax::parse_rgl(rgl).unwrap(),
            source: ProjectSource::default(),
            overrides: Overrides::default(),
            portraits: BTreeMap::new(),
        };
        p.characters.rows.push(CharRow {
            name: "柳在宽".into(),
            subtype: "默认".into(),
            fields: [
                ("Animation".to_string(), "NA".to_string()),
                ("Bubble".to_string(), "NA".to_string()),
            ]
            .into_iter()
            .collect(),
        });
        p
    }

    fn build(rgl: &str) -> (Timeline, Vec<String>) {
        let p = project_of(rgl);
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        (tl, d.warnings.iter().map(|w| w.code.clone()).collect())
    }

    #[test]
    fn voice_end_follows_recording_length() {
        for seconds in [1, 3] {
            let mut p = project_of(&format!("[柳在宽]:测试{{'@/voice.wav';*{seconds}}}"));
            p.config.frame_rate = 30;
            p.overrides.lines.entry("1".into()).or_default().fade = Some(LineFadeSpec {
                frames: 9,
                anchor: "voice-end".into(),
                target: "speakers".into(),
                ..Default::default()
            });
            let tl = compile(&p, &mut Diagnostics::default());
            let cue = tl.cues.iter().find(|c| c.id == "line.fade").unwrap();
            assert_eq!(cue.start + cue.frames, seconds * 30);
        }
    }

    #[test]
    fn line_fade_compiles_to_speaker_scoped_timeline_cue() {
        let mut p = project_of("[柳在宽]:你好。\n[柳在宽]:下一句。");
        let line = p.overrides.lines.entry("1".into()).or_default();
        line.id = Some("line-stable-1".into());
        line.fade = Some(LineFadeSpec {
            frames: 9,
            anchor: "dialogue-start".into(),
            target: "speakers".into(),
            ..Default::default()
        });
        let tl = compile(&p, &mut Diagnostics::default());
        let (index, cue) = tl
            .cues
            .iter()
            .enumerate()
            .find(|(_, c)| c.id == "line.fade")
            .expect("单句淡入 cue");
        assert_eq!(
            (
                cue.line,
                cue.start,
                cue.frames,
                cue.kind.as_str(),
                cue.target.as_str()
            ),
            (1, 0, 9, "alpha", "柳在宽")
        );
        assert_eq!(
            cue.params.get("lineId").map(String::as_str),
            Some("line-stable-1")
        );
        assert!(tl
            .segments
            .iter()
            .any(|seg| seg.line == 1 && seg.cues.contains(&(index as u32))));
        assert!(!tl
            .segments
            .iter()
            .filter(|seg| seg.line == 2)
            .any(|seg| seg.cues.contains(&(index as u32))));
    }

    const CHAT_MEDIA: &str = "\
主文本 = Text(fontsize=30,line_limit=20)\n\
头文本 = Text(fontsize=20,line_limit=20)\n\
甲泡 = Bubble(filepath='a.png',Main_Text='$主文本',Header_Text='$头文本',pos=(0,0),mt_pos=(10,10),ht_pos=(10,10),ht_target='显示名')\n\
乙泡 = Bubble(filepath='b.png',Main_Text='$主文本',Header_Text='$头文本',pos=(0,0),mt_pos=(10,10),ht_pos=(10,10),ht_target='显示名')\n\
左窗 = ChatWindow(filepath='left.png',sub_key=['甲','乙'],sub_Bubble=['$甲泡','$乙泡'],sub_Anime=[None,None],sub_align=['left','right'],pos=(80,40),sub_pos=(20,80),sub_end=(420,520),am_left=0,am_right=420,sub_distance=12)\n\
右窗 = ChatWindow(filepath='right.png',sub_key=['甲'],sub_Bubble=['$甲泡'],sub_Anime=[None],sub_align=['left'],pos=(1020,40),sub_pos=(20,80),sub_end=(400,520),am_left=0,am_right=400,sub_distance=12)\n";

    fn chat_project(rgl: &str) -> Project {
        let mut p = project_of(rgl);
        p.media = crate::media::parse_media_def(CHAT_MEDIA).unwrap();
        p
    }

    fn chat_at(tl: &Timeline, line: usize) -> (&BubbleState, &ChatWindowState) {
        let seg = tl
            .segments
            .iter()
            .find(|s| s.line == line && s.scene.bubbles.iter().any(|b| b.chat_history.is_some()))
            .unwrap_or_else(|| panic!("第 {line} 行没有聊天窗"));
        let bubble = seg
            .scene
            .bubbles
            .iter()
            .find(|b| b.chat_history.is_some())
            .unwrap();
        let history = &tl.chat_windows[bubble.chat_history.unwrap()];
        (bubble, history)
    }

    fn chat_window_at<'a>(
        tl: &'a Timeline,
        line: usize,
        window: &str,
    ) -> (&'a BubbleState, &'a ChatWindowState) {
        let seg = tl
            .segments
            .iter()
            .find(|s| {
                s.line == line
                    && s.scene.bubbles.iter().any(|b| {
                        (b.media == window || b.media.starts_with(&format!("{window}:")))
                            && b.chat_history.is_some()
                    })
            })
            .unwrap_or_else(|| panic!("第 {line} 行没有聊天窗「{window}」"));
        let bubble = seg
            .scene
            .bubbles
            .iter()
            .find(|b| {
                (b.media == window || b.media.starts_with(&format!("{window}:")))
                    && b.chat_history.is_some()
            })
            .unwrap();
        let history = &tl.chat_windows[bubble.chat_history.unwrap()];
        (bubble, history)
    }

    #[test]
    fn chat_windows_replay_append_and_clear_independently() {
        let p = chat_project(
            "\
<bubble>:左窗(\"甲#主持\",\"第一句\")\n\
<bubble>:左窗(\"乙#乙角色\",\"第二句\")\n\
<bubble>:右窗(\"甲#主持\",\"右窗一句\")\n\
<clear>:左窗\n\
<bubble>:左窗\n\
<bubble>:右窗",
        );
        let tl = compile(&p, &mut Diagnostics::default());

        let (_, first) = chat_at(&tl, 1);
        assert_eq!(first.messages.len(), 1);
        assert_eq!(first.messages[0].bubble.text, "第一句");
        assert_eq!(first.messages[0].align, "left");

        let (_, second) = chat_at(&tl, 2);
        assert_eq!(
            second
                .messages
                .iter()
                .map(|m| m.bubble.text.as_str())
                .collect::<Vec<_>>(),
            ["第一句", "第二句"]
        );
        assert_eq!(second.messages[1].align, "right");

        let seg = tl.segments.iter().find(|s| s.line == 4).unwrap();
        let left = seg
            .scene
            .bubbles
            .iter()
            .find(|b| b.media == "左窗" || b.media.starts_with("左窗:"))
            .unwrap();
        assert_eq!(
            tl.chat_windows[left.chat_history.unwrap()].messages.len(),
            2,
            "clear 修改对象历史，但当前已放上的画面不立即消失"
        );

        let (_, cleared) = chat_window_at(&tl, 5, "左窗");
        assert!(cleared.messages.is_empty());
        let (_, right) = chat_window_at(&tl, 5, "右窗");
        assert_eq!(right.messages[0].bubble.text, "右窗一句");
    }

    #[test]
    fn dialog_appends_to_chat_window_with_header_target() {
        let mut p = chat_project("[柳在宽]:对白进入聊天窗");
        let row = &mut p.characters.rows[0];
        row.fields.insert("Bubble".into(), "左窗:乙".into());
        row.fields.insert("显示名".into(), "柳老板".into());
        let mut diag = Diagnostics::default();
        let tl = compile(&p, &mut diag);
        let (_, history) = chat_at(&tl, 1);
        assert_eq!(history.messages.len(), 1);
        assert_eq!(history.messages[0].key, "乙");
        assert_eq!(history.messages[0].bubble.header, "柳老板");
        assert_eq!(history.messages[0].bubble.text, "对白进入聊天窗");
        assert!(diag.errors.is_empty());
    }

    #[test]
    fn invalid_chat_subkey_is_reported_without_creating_a_window() {
        let mut p = chat_project("[柳在宽]:不应误加");
        p.characters.rows[0]
            .fields
            .insert("Bubble".into(), "左窗:不存在".into());
        let mut diag = Diagnostics::default();
        let tl = compile(&p, &mut diag);
        assert!(diag.warnings.iter().any(|w| w.code == "W_CHAT_KEY"));
        assert!(tl.segments.iter().all(|s| s
            .scene
            .bubbles
            .iter()
            .all(|b| b.chat_history.is_none())));
    }

    #[test]
    fn chat_history_keeps_only_records_that_fit_the_content_area() {
        let script = (1..=12)
            .map(|i| format!("<bubble>:左窗(\"甲#主持\",\"消息{i}\")"))
            .collect::<Vec<_>>()
            .join("\n");
        let p = chat_project(&script);
        let tl = compile(&p, &mut Diagnostics::default());
        let last = tl.chat_windows.last().unwrap();
        assert!(last.messages.len() < 12, "窗口应丢掉放不下的旧记录");
        assert!(!last.messages.is_empty());
        assert_eq!(last.messages.last().unwrap().bubble.text, "消息12");
        assert_ne!(last.messages.first().unwrap().bubble.text, "消息1");
        assert_eq!(
            tl.chat_windows[0].messages.len(),
            1,
            "早期快照仍是可独立跳帧的不可变历史"
        );
    }

    #[test]
    fn transparent_echo_bubble_chat_history_not_limited_by_stage_size() {
        // 回声透明底 DynamicBubble（filepath 缺省）的 w/h 是整屏 1920×1080，不能因此把聊天历史压成 1 条。
        let script = "<bubble>:窗(\"白#主持\",\"第一句\")\n<bubble>:窗(\"白#主持\",\"第二句\")";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "窗 = ChatWindow(sub_key=['白'],sub_Bubble=[$泡],pos=(0,0),sub_pos=(10,20),sub_end=(210,820))\n\
             泡 = DynamicBubble(pos=(0,0),mt_pos=(10,10),ht_pos=(10,10))",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert_eq!(tl.chat_windows.len(), 2);
        assert_eq!(tl.chat_windows[0].messages.len(), 1);
        assert_eq!(tl.chat_windows[1].messages.len(), 2);
        assert_eq!(tl.chat_windows[1].messages[1].bubble.shape, "none");
    }

    #[test]
    fn chapter_points_to_opening_mark_even_with_duplicate_titles() {
        let (tl, _) =
            build("#s 门口\n<wait>:10\n#s 门口\n<wait>:12\n#e\n<wait>:3\n#s 终章\n<wait>:8");
        let positions: Vec<_> = tl
            .chapters
            .iter()
            .map(|c| (c.line, c.start, c.end))
            .collect();
        assert_eq!(positions, [(1, 0, 10), (3, 10, 22), (7, 25, 33)]);
    }

    /// 某一行（1 起）的指令时间
    fn stmt(tl: &Timeline, line: usize) -> &StmtTime {
        &tl.stmts[line - 1]
    }

    #[test]
    fn echo_rate_is_not_characters_per_minute() {
        let mut p = project_of("[柳在宽]:还有几分钟？\n[柳在宽]:快。{NA;*3}");
        p.characters.rows[0].subtype = "default".into();
        p.characters.rows[0]
            .fields
            .insert("SpeechRate".into(), "25".into());
        let native = compile(&p, &mut Diagnostics::default());
        p.meta.author = "回声工坊工程".into();
        let echo = compile(&p, &mut Diagnostics::default());
        assert!(stmt(&native, 1).frames > stmt(&echo, 1).frames);
        assert_eq!(stmt(&native, 2).frames, stmt(&echo, 2).frames);
        assert_eq!(echo.segments[0].dialogue.as_ref().unwrap().speed, 220.0);
        assert_eq!(p.characters.rows[0].get("SpeechRate").unwrap(), "25");
        p.overrides.lines.entry("1".into()).or_default().text_speed = Some(180.0);
        let manual = compile(&p, &mut Diagnostics::default());
        assert_eq!(manual.segments[0].dialogue.as_ref().unwrap().speed, 180.0);
    }

    #[test]
    fn short_replay_overlay_restores_its_predecessor() {
        for (long, short) in [
            (
                "<dice>:(侦查(夜),100,45,17),(O'Neil,20,NA,1)",
                "<dice>:(插播,6,3,4)",
            ),
            ("<hitpoint>:(甲,12,11,7)", "<hitpoint>:(甲,12,7,10)"),
        ] {
            let mut p = project_of(&format!("{long}\n<at>:time=(5,5)\n{short}\n<wait>:2"));
            p.overrides.lines.entry("3".into()).or_default().duration = Some(12);
            let tl = compile(&p, &mut Diagnostics::default());
            let at = |t| &tl.segment_at(t).unwrap().scene;
            if long.starts_with("<dice>") {
                let dice = |t| at(t).dice.as_ref().unwrap();
                assert_eq!(dice(0).items.len(), 2);
                assert_eq!(
                    (
                        dice(4).items[0].roll,
                        dice(5).items[0].roll,
                        dice(17).start,
                        dice(17).end
                    ),
                    (17, 4, 0, 150)
                );
                assert!(at(150).dice.is_none());
            } else {
                assert_eq!(
                    (
                        at(4).hp["甲"].finish,
                        at(5).hp["甲"].finish,
                        at(17).hp["甲"].start
                    ),
                    (7, 10, 0)
                );
                assert!(at(120).hp.is_empty());
            }
        }
    }

    #[test]
    fn offscreen_role_is_not_a_missing_binding() {
        let mut p = project_of("[柳在宽]:门外有人。");
        for missing in [false, true] {
            if missing {
                p.characters.rows[0].fields.remove("Animation");
            }
            let mut d = Diagnostics::default();
            let tl = compile(&p, &mut d);
            assert!(tl.segments[0].scene.sprites.is_empty());
            assert_eq!(
                d.warnings.iter().any(|e| e.code == "W_PORTRAIT_404"),
                missing
            );
        }
    }

    #[test]
    fn replay_duration_and_scripted_rolls() {
        for fps in [24, 30, 60] {
            let mut p = project_of("<dice>:(侦查,100,45,17),(灵感,100,60,52),(空,6,NA,0)\n<hitpoint>:(甲,12,7,11)\n<wait>:2");
            p.config.frame_rate = fps;
            let mut d = Diagnostics::default();
            let tl = compile(&p, &mut d);
            assert!(d.errors.is_empty());
            let dice = tl.segments[0].scene.dice.as_ref().unwrap();
            assert_eq!(dice.end, 5 * fps as u64);
            assert_eq!(
                dice.items.iter().map(|r| r.roll).collect::<Vec<_>>(),
                [17, 52, 0]
            );
            assert_eq!(dice.items[2].level, "无检定");
            assert!(tl.segments[1].scene.dice.is_none());
            let hp = &tl.segments[1].scene.hp["甲"];
            assert_eq!(
                (hp.start, hp.end, hp.delta),
                (5 * fps as u64, 9 * fps as u64, 4)
            );
            assert!(tl.segments[2].scene.hp.is_empty());
        }
    }

    #[test]
    fn composed_scene_is_timed_and_self_contained() {
        let raw = r#"<compose>:name=战斗模板：对碰,time=(0,150),data={"版本":1,"帧率":30,"图层":[{"素材":"a|b,track=4","关键帧":[[0,900,540]]}]}"#;
        let (tl, warnings) = build(&format!("{}\n<wait>:20", raw));
        assert!(!warnings.iter().any(|s| s == "W_COMPOSE"));
        assert_eq!(stmt(&tl, 2).start, 150);
        assert_eq!(tl.cues[0].kind, "compose");
        assert_eq!(tl.cues[0].track, 0);
        assert_eq!(tl.cues[0].params["name"], "战斗模板：对碰");
        assert_eq!(tl.cues[0].frames, 150);
        let v2 = r#"<compose>:name=翻转,time=(0,12),data={"版本":2,"帧率":30,"图层":[{"编号":1,"类型":"文字","入点":0,"出点":12,"翻转轨道":[[3,true,null],[6,null,true]],"关键帧":[[0,960,540,100,0,100,"匀速"]]}]}"#;
        let (v2_tl, v2_warnings) = build(v2);
        assert!(!v2_warnings.iter().any(|s| s == "W_COMPOSE"));
        assert_eq!(
            v2_tl.cues[0].params["data"],
            crate::perf::composition(v2.strip_prefix("<compose>:").unwrap()).unwrap().2
        );
        let bad = crate::syntax::parse_rgl("<compose>:name=错,time=(0,20),data={}");
        assert!(bad.as_ref().is_err_and(|e| e.code == "E_COMPOSE"));
    }

    #[test]
    fn muted_track_marks_cues_but_keeps_time() {
        // 第 2 行是并行演出（<particle> 自动上轨道 1）；把轨道 1 停用
        let rgl = "# mw-track:1 mute=1 lock=0\n[KP]:第一句\n<fx:particle.rain_m>:time=(0,24)\n[KP]:第二句";
        let (tl, _) = build(rgl);
        let pc: Vec<_> = tl.cues.iter().filter(|c| c.kind == "particle").collect();
        assert!(!pc.is_empty(), "粒子事件应该存在（时间照常占着）");
        assert!(
            pc.iter().all(|c| c.muted),
            "轨道1停用时，粒子事件应标记为 muted"
        );
        assert!(stmt(&tl, 3).frames > 0, "静音轨的指令仍要占时间");
        // 对照组：不停用时 muted=false
        let (tl2, _) = build("[KP]:第一句\n<fx:particle.rain_m>:time=(0,24)\n[KP]:第二句");
        assert!(tl2
            .cues
            .iter()
            .filter(|c| c.kind == "particle")
            .all(|c| !c.muted));
    }

    #[test]
    fn assigned_track_reserves_its_slot() {
        let (tl, _) = build(
            "<at>:track=1
<fx:particle.snow_m>:time=(0,90)
<fx:video.insert>:time=(0,90),src=@video/test.mp4
[KP]:对白",
        );
        assert_eq!(tl.stmts[1].track, 1);
        assert_eq!(tl.stmts[2].track, 2);
    }

    #[test]
    fn pip_overlaps_dialogue_and_video_trim_reaches_cue() {
        let (tl, _) = build(
            "<at>:duration=21,track=3\n<fx:video.insert>:time=(0,120),src=@/demo.mp4\n[KP]:同时播放\n<fx:video.stop>:",
        );
        assert_eq!(stmt(&tl, 3).start, 0);
        assert_eq!(stmt(&tl, 4).frames, 1);
        assert_eq!((tl.cues[0].frames, tl.cues[0].track), (21, 3));
    }

    #[test]
    fn short_interruption_returns_to_original_dialog() {
        let mut p = project_of("<bubble>:地点(\"\",\"夜\")\n[柳在宽]:长句\n<at>:time=(5,5)\n[柳在宽]:插话");
        p.characters.rows[0]
            .fields
            .insert("Bubble".into(), "对白".into());
        p.overrides.lines.entry("2".into()).or_default().duration = Some(90);
        p.overrides.lines.entry("4".into()).or_default().duration = Some(12);
        let tl = compile(&p, &mut Diagnostics::default());
        let lines: Vec<_> = tl
            .segments
            .iter()
            .filter_map(|s| s.dialogue.as_ref().map(|d| d.text.as_str()))
            .collect();
        assert_eq!(lines, ["长句", "插话", "长句"]);
        for seg in tl.segments.iter().filter(|s| s.dialogue.is_some()) {
            assert_eq!(seg.scene.bubbles[0].text, "夜");
            assert_eq!(
                seg.scene.bubbles[1].text,
                seg.dialogue.as_ref().unwrap().text
            );
        }
    }

    #[test]
    fn independent_place_slots_and_speaker_order() {
        let mut p = project_of(
            r#"<bubble>:地点气泡("","下午-后山")
<animation>:常驻
<background>:外景
[柳在宽,乙]:合影
[乙]:换人
<bubble>:牌("","夜")
<animation>:另一位
[柳在宽]:继续
<bubble>:NA
<animation>:NA
[乙]:收尾"#,
        );
        let mut second = p.characters.rows[0].clone();
        second.name = "乙".into();
        p.characters.rows.push(second);
        for row in &mut p.characters.rows {
            row.fields.insert("Animation".into(), row.name.clone());
            row.fields.insert("Bubble".into(), "对白".into());
        }
        let tl = compile(&p, &mut Diagnostics::default());
        let at = |n| &tl.segments.iter().find(|s| s.line == n).unwrap().scene;
        assert_eq!(at(4).sprites.len(), 3);
        assert_eq!(
            at(4).sprites.iter().find(|s| s.primary).unwrap().name,
            "柳在宽"
        );
        assert_eq!(at(4).bubbles.len(), 2);
        assert_eq!(at(4).bubbles[1].header, "柳在宽");
        assert_eq!(at(5).sprites.len(), 2);
        assert_eq!(at(5).sprites[0].alpha, 100.);
        assert_eq!(at(5).bubbles[0].text, "下午-后山");
        // 多常驻槽位：地点气泡(BbS1)与牌(BbS2)并存，常驻立绘(AmS1)与另一位(AmS2)并存。
        assert_eq!(at(8).bubbles.len(), 3);
        assert_eq!(
            at(8).bubbles.iter().find(|b| b.layer == "BbS1").unwrap().text,
            "下午-后山"
        );
        assert_eq!(
            at(8).bubbles.iter().find(|b| b.layer == "BbS2").unwrap().text,
            "夜"
        );
        assert_eq!(at(8).sprites.iter().filter(|s| s.persistent).count(), 2);
        assert_eq!(
            at(8).sprites.iter().find(|s| s.layer == "AmS1").unwrap().name,
            "常驻"
        );
        assert_eq!(
            at(8).sprites.iter().find(|s| s.layer == "AmS2").unwrap().name,
            "另一位"
        );
        assert_eq!(at(11).bubbles.len(), 1);
        assert_eq!(at(11).sprites.len(), 1);
    }

    #[test]
    fn stage_position_moves_sprite() {
        let mut p = project_of("[柳在宽]:近·中右站这里\n# mw-pos:1 dist=near pos=cright");
        // 给角色绑定立绘媒体（媒体库配置坐标/高度/缩放作为站位基准）
        p.characters.rows[0]
            .fields
            .insert("Animation".into(), "liu".into());
        p.media.push(crate::model::MediaObject {
            name: "liu".into(),
            media_type: "Animation".into(),
            args: [
                ("filepath".to_string(), serde_json::json!("char:liu")),
                ("pos".to_string(), serde_json::json!([438, 1080])),
                ("height".to_string(), serde_json::json!(1010)),
                ("scale".to_string(), serde_json::json!(1.0)),
                ("anchor".to_string(), serde_json::json!("bottom")),
            ]
            .into_iter()
            .collect(),
        });
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg = tl.segments.iter().find(|s| s.line == 1).unwrap();
        let sp = seg
            .scene
            .sprites
            .iter()
            .find(|s| s.name == "柳在宽")
            .unwrap();
        assert!(
            (sp.x - 534.0).abs() < 1.0,
            "中右应在媒体基准 438 上偏移 +96（≈534），实际 {}",
            sp.x
        );
        assert_eq!(sp.fit, "height");
        assert!(sp.y - sp.scale * 1000.0 >= 23.9, "放大的立绘不能裁掉脸");
        assert_eq!(sp.portrait, "liu");
        assert!((sp.scale - 1.01 * 1.18).abs() < 0.001, "近景按媒体缩放 ×1.18，实际 {}", sp.scale);
    }

    #[test]
    fn stage_mark_is_relative_to_media_and_supports_explicit_tuning() {
        let mut p = project_of(
            "[柳在宽]:基准\n# mw-pos:1 dist=mid pos=center\n[柳在宽]:远左\n# mw-pos:3 dist=far pos=left\n[柳在宽]:微调\n# mw-pos:5 dist=mid pos=center dx=40 dy=-20 scale=0.9",
        );
        p.characters.rows[0]
            .fields
            .insert("Animation".into(), "liu".into());
        p.media.push(crate::model::MediaObject {
            name: "liu".into(),
            media_type: "Animation".into(),
            args: [
                ("filepath".to_string(), serde_json::json!("char:liu")),
                ("pos".to_string(), serde_json::json!([438, 1080])),
                ("height".to_string(), serde_json::json!(1010)),
                ("scale".to_string(), serde_json::json!(1.0)),
                ("anchor".to_string(), serde_json::json!("bottom")),
            ]
            .into_iter()
            .collect(),
        });
        let tl = compile(&p, &mut Diagnostics::default());
        let actor = |line| {
            &tl.segments
                .iter()
                .find(|s| s.line == line)
                .unwrap()
                .scene
                .sprites[0]
        };
        // 中·中 = 媒体库配置原样（不改坐标与缩放）
        assert!((actor(1).x - 438.0).abs() < 0.5, "基准 x 应保持 438，实际 {}", actor(1).x);
        assert!((actor(1).scale - 1.01).abs() < 0.001, "基准缩放应保持 1.01，实际 {}", actor(1).scale);
        // 远·左：x=-192，缩放 ×0.86，y 上移 40
        assert!((actor(3).x - 246.0).abs() < 0.5, "远左 x 应为 438-192=246，实际 {}", actor(3).x);
        assert!((actor(3).scale - 1.01 * 0.86).abs() < 0.001, "远层缩放应 ×0.86，实际 {}", actor(3).scale);
        assert!((actor(3).y - 1040.0).abs() < 0.5, "远层应上移 40，实际 {}", actor(3).y);
        // 显式 dx/dy/scale 覆盖档位推算，并原样写回位置
        assert!((actor(5).x - 478.0).abs() < 0.5, "显式 dx=40 应为 478，实际 {}", actor(5).x);
        assert!((actor(5).y - 1060.0).abs() < 0.5, "显式 dy=-20 应为 1060，实际 {}", actor(5).y);
        assert!((actor(5).scale - 0.909).abs() < 0.001, "显式 scale=0.9 应为 1.01×0.9，实际 {}", actor(5).scale);
    }

    #[test]
    fn explicit_height_preserves_scale_and_headroom_only_at_marked_line() {
        let mut p = project_of("[柳在宽]:普通\n[柳在宽]:近景\n# mw-pos:2 dist=near pos=center");
        p.characters.rows[0]
            .fields
            .insert("Animation".into(), "liu".into());
        p.media.push(crate::model::MediaObject {
            name: "liu".into(),
            media_type: "Animation".into(),
            args: [
                ("filepath".to_string(), serde_json::json!("portrait.png")),
                ("height".to_string(), serde_json::json!(1010)),
            ]
            .into_iter()
            .collect(),
        });
        let tl = compile(&p, &mut Diagnostics::default());
        let actor = |line| {
            &tl.segments
                .iter()
                .find(|s| s.line == line)
                .unwrap()
                .scene
                .sprites[0]
        };
        assert_eq!(actor(1).y, 1080.0);
        assert_eq!(actor(1).portrait, "portrait.png");
        assert!((actor(2).scale - 1.01 * 1.18).abs() < 0.001);
        assert!((actor(2).y - 1000.0 * actor(2).scale - 24.0).abs() < 0.01);
    }

    #[test]
    fn stage_mark_keeps_echo_natural_media_baseline() {
        // 回声 .rgpj 常见 Animation：没有 height，pos 是左上角、scale 0.75（natural 模式）。
        let mut p = project_of("[柳在宽]:原图模式\n# mw-pos:1 dist=near pos=cright");
        p.characters.rows[0]
            .fields
            .insert("Animation".into(), "liu".into());
        p.media.push(crate::model::MediaObject {
            name: "liu".into(),
            media_type: "Animation".into(),
            args: [
                ("filepath".to_string(), serde_json::json!("char:liu")),
                ("pos".to_string(), serde_json::json!([502, 187])),
                ("scale".to_string(), serde_json::json!(0.75)),
            ]
            .into_iter()
            .collect(),
        });
        let tl = compile(&p, &mut Diagnostics::default());
        let sp = &tl.segments.iter().find(|s| s.line == 1).unwrap().scene.sprites[0];
        assert_eq!(sp.fit, "natural", "原图模式不能被站位强行改成 height");
        assert!((sp.x - 598.0).abs() < 0.5, "左上角 x 在媒体基准 502 上 +96，实际 {}", sp.x);
        assert!((sp.y - 187.0).abs() < 0.5, "原图模式不改 y，实际 {}", sp.y);
        assert!((sp.scale - 0.75 * 1.18).abs() < 0.001, "按媒体 scale 0.75 × 1.18，实际 {}", sp.scale);
    }

    #[test]
    fn compile_minimal() {
        let mut p = project_of("#s 第一幕\n[KP]:你好\n<wait>:10\n[柳在宽.默认]:再见");
        p.characters.rows.push(CharRow {
            name: "柳在宽".into(),
            subtype: "默认".into(),
            fields: [
                ("Animation".to_string(), "NA".to_string()),
                ("Bubble".to_string(), "NA".to_string()),
            ]
            .into_iter()
            .collect(),
        });
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        validate(&tl).unwrap();
        assert!(tl.total_frames > 0);
        assert_eq!(tl.chapters.len(), 1);
        assert_eq!(tl.chapters[0].title, "第一幕");
    }

    #[test]
    fn plain_script_plays_exactly_like_before() {
        // 一句接一句：段首尾相接，每段的主显示行就是剧本那一行
        let (tl, _) = build("[KP]:第一句\n<wait>:10\n[KP]:第二句");
        validate(&tl).unwrap();
        let real: Vec<&Segment> = tl.segments.iter().filter(|s| s.frames > 0).collect();
        assert_eq!(
            real.iter().map(|s| s.line).collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
        assert_eq!(real[1].frames, 10);
        assert_eq!(real[1].start, real[0].end);
        assert_eq!(real[2].start, real[1].end);
        assert_eq!(tl.total_frames, real[2].end);
        // 隔着一行注释，画面按时间二分仍能找对
        let (tl, _) = build("[KP]:第一句\n# 一条注释\n[KP]:第二句");
        let first_end = tl.segments[0].end;
        assert_eq!(tl.segment_at(0).unwrap().line, 1);
        assert_eq!(tl.segment_at(first_end).unwrap().line, 3);
        assert!(tl.segment_at(first_end - 1).unwrap().line == 1);
        // 再查一次走的是缓存，不重算
        assert_eq!(tl.segment_at(first_end + 1).unwrap().line, 3);
    }

    #[test]
    fn overlay_effects_do_not_delay_the_story() {
        // 粒子、立绘小动作叠在后面的台词上，不占时间
        let (tl, _) =
            build("[KP]:第一句\n<fx:particle.sakura>:time=(0,0)\n<fx:act.jump>:time=(0,24),target=柳在宽\n[KP]:第二句");
        let a = stmt(&tl, 1).end;
        let b = stmt(&tl, 4);
        assert_eq!(b.start, a, "第二句应该紧跟着第一句");
        assert_eq!(stmt(&tl, 2).start, a);
        assert_eq!(stmt(&tl, 2).frames, 0, "没写时长的粒子不限时");
        assert_eq!(stmt(&tl, 3).frames, 24);
        assert_eq!(tl.cues.len(), 2);
        assert_eq!(tl.cues[0].kind, "particle");
        assert_eq!(tl.cues[0].id, "particle.sakura");
        assert_eq!(tl.cues[1].target, "柳在宽");
        // 粒子从写下它的那一刻开始：第一句还没有，第二句全程都有
        let real: Vec<&Segment> = tl.segments.iter().filter(|s| s.frames > 0).collect();
        assert!(!real[0].cues.contains(&0));
        assert!(
            real[1..].iter().all(|s| s.cues.contains(&0)),
            "每一段都列出了正在进行的演出事件"
        );
        assert!(stmt(&tl, 2).track >= 1, "叠加的指令不在主线上");
        assert_eq!(stmt(&tl, 4).track, 0);
        // <particle>:stop 把它截断
        let (tl, _) = build("<fx:particle.snow_m>:time=(0,0)\n[KP]:第一句\n<fx:particle.stop>:\n[KP]:第二句");
        let stop_at = stmt(&tl, 3).start;
        assert_eq!(tl.cues[0].start, 0);
        assert_eq!(tl.cues[0].frames, stop_at);
    }

    #[test]
    fn legacy_weather_no_longer_pauses_the_timeline() {
        let (tl, _) = build("[KP]:第一句\n<fx:weather.rain>:amount=(1,1)\n<fx:fx.vignette>:amount=(0.5,0.5)\n[KP]:第二句");
        assert_eq!(stmt(&tl, 4).start, stmt(&tl, 1).end);
        let seg = tl.segment_at(stmt(&tl, 4).start).unwrap();
        assert!(seg.scene.weather.rain > 0.0);
        assert!((seg.scene.vignette - 0.5).abs() < 1e-9);
    }

    #[test]
    fn camera_tween_is_a_cue_and_the_rest_state_is_the_destination() {
        let (tl, _) = build("<fx:camera.push>:time=(0,20),amount=(1.3,1.3),ease=out\n[KP]:第一句");
        assert_eq!(stmt(&tl, 1).frames, 20);
        assert_eq!(tl.cues.len(), 1);
        let c = &tl.cues[0];
        assert_eq!(c.kind, "camera");
        assert_eq!(c.frames, 20);
        assert_eq!(c.ease, "out");
        assert!((c.from["push"].parse::<f64>().unwrap() - 1.0).abs() < 1e-9);
        assert!((c.to["push"].parse::<f64>().unwrap() - 1.3).abs() < 1e-9);
        // 补间过程中画面已经按「推到位」存着，过程由演出事件负责
        let seg = tl.segment_at(5).unwrap();
        assert!((seg.scene.camera.push - 1.3).abs() < 1e-9);
        assert!(seg.cues.contains(&0));
// 旧扩展写法不再接受
        assert!(crate::syntax::parse_rgl("<camera>:push=12").is_err());
    }

    #[test]
    fn curtain_closes_and_opens() {
        let (tl, _) = build(
            "<fx:curtain.close>:time=(0,10),mode=bars\n[KP]:第一句\n<fx:curtain.open>:time=(0,8)\n[KP]:第二句",
        );
        assert_eq!(stmt(&tl, 1).frames, 10);
        let closed = tl.segment_at(stmt(&tl, 2).start).unwrap();
        assert!(closed.scene.curtain.closed);
        assert_eq!(closed.scene.curtain.mode, "bars");
        let open = tl.segment_at(stmt(&tl, 4).start).unwrap();
        assert!(!open.scene.curtain.closed);
        // 合上、停留、打开各是一条演出事件
        let (tl, _) = build("<fx:curtain.closeopen>:time=(0,10),hold=6");
        let kinds: Vec<&str> = tl
            .cues
            .iter()
            .map(|c| c.params["action"].as_str())
            .collect();
        assert_eq!(kinds, vec!["close", "hold", "open"]);
        assert_eq!(tl.cues[1].start, 10);
        assert_eq!(tl.cues[2].start, 16);
        assert_eq!(tl.total_frames, 26);

        // 眨眼与合上再打开都是往返幕布，播完后 scene.curtain.closed 必须为 false，不能黑屏
        let (tl_blink, _) = build("<fx:curtain.blink>:time=(0,8),hold=6\n[KP]:睁眼后");
        let after_blink = tl_blink.segment_at(stmt(&tl_blink, 2).start).unwrap();
        assert!(!after_blink.scene.curtain.closed, "眨眼结束后不能停留在黑屏");
        assert_eq!(tl_blink.cues.len(), 3);
        assert_eq!(tl_blink.cues[0].params["mode"], "eye");
        assert_eq!(tl_blink.cues[0].params["action"], "close");
        assert_eq!(tl_blink.cues[1].params["action"], "hold");
        assert_eq!(tl_blink.cues[2].params["action"], "open");
        assert_eq!(tl_blink.cues[2].start + tl_blink.cues[2].frames, 22);

        // 合上再打开也必须在结束后保持打开
        let (tl_co, _) = build("<fx:curtain.closeopen>:time=(0,10),hold=6\n[KP]:回来");
        assert!(!tl_co.segment_at(stmt(&tl_co, 2).start).unwrap().scene.curtain.closed);
        // 带黑边的 close 后再眨眼，不应丢掉既有 size
        let (tl_size, _) = build("<fx:curtain.close>:time=(0,10),mode=bars,size=60\n<fx:curtain.blink>:time=(0,8),hold=4\n[KP]:保留黑边");
        let seg_after = tl_size.segment_at(stmt(&tl_size, 3).start).unwrap();
        assert!(!seg_after.scene.curtain.closed);
        assert_eq!(seg_after.scene.curtain.size, 60.0);
    }

    #[test]
    fn transition_applies_to_the_next_background() {
        let (tl, _) = build("<fx:trans.iris>:time=(0,30)\n<background>:教室\n[KP]:第一句");
        let seg = tl.segment_at(0).unwrap();
        assert_eq!(seg.line, 2, "转场指令自己不占时间，第一段就是换背景");
        assert_eq!(seg.transition.effect, "iris");
        assert_eq!(seg.transition.frames, 30);
        assert_eq!(seg.frames, 30);
        assert_eq!(stmt(&tl, 1).frames, 0);
    }

    #[test]
    fn at_overlay_runs_during_the_previous_line() {
        let (tl, _) = build("[KP]:第一句\n<at>:time=(5,5)\n<fx:fx.shockwave>:time=(0,10)\n[KP]:第二句");
        assert_eq!(stmt(&tl, 3).start, 5);
        assert_eq!(stmt(&tl, 4).start, stmt(&tl, 1).end, "第二句不被冲击波拖慢");
        assert_eq!(tl.cues[0].start, 5);
        assert_eq!(tl.cues[0].frames, 10);
        // 冲击波进行到一半时画面被切开，但主显示行仍是第一句，文字进度按第一句的起点算
        let mid = tl.segment_at(8).unwrap();
        assert_eq!(mid.line, 1);
        assert_eq!(mid.stmt_start, 0);
        assert_eq!(mid.start, 5);
    }

    #[test]
    fn performance_block_plays_in_parallel() {
        let rgl = "<perf>:start,name=测试\n[KP]:第一句\n<at>:time=(10,10)\n<fx:camera.push>:time=(0,20),amount=(1.2,1.2)\n[KP]:第二句\n<perf>:end\n[KP]:之后";
        let (tl, warns) = build(rgl);
        assert!(
            !warns.iter().any(|w| w.starts_with("W_PERF")),
            "{:?}",
            warns
        );
        let d1 = stmt(&tl, 2);
        let cam = stmt(&tl, 4);
        let d2 = stmt(&tl, 5);
        let after = stmt(&tl, 7);
        assert_eq!(cam.start, 10);
        assert!(cam.fixed);
        assert_eq!(cam.frames, 20);
        // 第二句是「自动」：接在第一句后面，而不是接在镜头后面
        assert_eq!(d2.start, d1.end);
        assert!(!d2.fixed);
        // 段长 = 最晚结束的那条；主线从段尾继续
        let block = &tl.blocks[0];
        assert_eq!(block.name, "测试");
        assert_eq!(block.end, d1.end.max(d2.end).max(cam.start + cam.frames));
        assert_eq!(after.start, block.end);
        assert_eq!(after.track, 0);
        // 并行的镜头被分到另一条轨道
        assert!(cam.track != d2.track);
        assert!(tl.max_track >= 2);
        // 镜头补间的那一半画面仍是台词
        let mid = tl.segment_at(20).unwrap();
        assert_eq!(mid.line, 2);
        assert_eq!(mid.stmt_start, 0);
    }

    #[test]
    fn unclosed_and_stray_markers_are_reported() {
        let (_, warns) = build("<perf>:start,name=没结尾\n[KP]:第一句");
        assert!(warns.contains(&"W_PERF_OPEN".to_string()));
        let (_, warns) = build("<perf>:end");
        assert!(warns.contains(&"W_PERF_END".to_string()));
        let p = project_of("<perf>:start\n<perf>:start\n[KP]:一\n<perf>:end\n<perf>:end");
        let mut d = Diagnostics::default();
        let _ = compile(&p, &mut d);
        assert!(d.errors.iter().any(|e| e.code == "E_PERF_NESTED"));
    }

    #[test]
    fn background_loop_does_not_hold_the_story_and_stops_on_command() {
        let rgl = "<perf>:start,name=雪,loop=1\n<fx:particle.snow_m>:time=(0,0)\n<perf>:end\n[KP]:第一句\n<perf>:stop,name=雪\n[KP]:第二句";
        let (tl, _) = build(rgl);
        assert_eq!(stmt(&tl, 4).start, 0, "后台循环不占主线时间");
        assert!(tl.blocks[0].background);
        assert!(tl.cues[0].loop_frames > 0, "后台循环的演出事件带重播周期");
        let stop_at = stmt(&tl, 5).start;
        assert_eq!(tl.cues[0].end, stop_at, "停止后台演出后不再循环");
        // 换章也会停
        let (tl, _) = build("<perf>:start,name=雪,loop=1\n<fx:particle.snow_m>:time=(0,0)\n<perf>:end\n[KP]:第一句\n#s 第二章\n[KP]:第二句");
        let chapter_at = stmt(&tl, 5).start;
        assert_eq!(tl.cues[0].end, chapter_at);
    }

    #[test]
    fn video_as_background_keeps_the_story_going() {
        let (tl, _) = build("<fx:video.bg>:time=(0,0),src=@/video/op.mp4\n[KP]:第一句\n<fx:video.stop>:");
        assert_eq!(tl.cues[0].kind, "video");
        assert_eq!(tl.cues[0].params["mode"], "bg");
        assert_eq!(tl.cues[0].params["src"], "@/video/op.mp4");
        assert_eq!(stmt(&tl, 2).start, 0);
        let (tl, _) = build("<fx:video.play>:time=(0,120),src=op.mp4\n[KP]:第一句");
        assert_eq!(stmt(&tl, 1).frames, 120);
        assert_eq!(stmt(&tl, 2).start, 120, "整屏播放时剧情等它播完");
        assert_eq!(tl.cues[0].params["src"], "@/op.mp4");
    }

    #[test]
    fn one_shot_effects_end_with_their_own_line() {
        // 标题显示 30 帧；后面 10 帧处开始的冲击波不会把标题提前清掉
        let (tl, _) = build("<fx:text.title>:time=(0,30),text=标题\n<at>:time=(10,10)\n<fx:fx.shockwave>:time=(0,10)\n[KP]:第一句");
        let at_5 = tl.segment_at(5).unwrap();
        assert_eq!(at_5.scene.title.as_deref(), Some("标题"));
        let at_15 = tl.segment_at(15).unwrap();
        assert_eq!(
            at_15.scene.title.as_deref(),
            Some("标题"),
            "冲击波开始时标题还在"
        );
        let at_31 = tl.segment_at(31).unwrap();
        assert_eq!(at_31.scene.title, None, "标题自己的 30 帧走完才消失");
    }

    #[test]
    fn interactive_turn_host_mirror_and_mid_switch() {
        let mut p = project_of(
            "<interactive:turn>:weaken=dim,back=40,down=25,in_dur=12,out_dur=12,dist=50\n\
             <interactive:mirror>:side=left,flip=1\n\
             [甲.正常]:你好\\S[开心]\\D[1,4,2,10]世界！\n\
             [乙.正常]:我来接话。\n\
             [甲.正常]:我又回来说话了。\n\
             <interactive:host>:host=甲,major=right,weaken=blur\n\
             [乙.正常]:客席发言。\n\
             <interactive:clear>:",
        );
        // 用字符表造两个带立绘的角色甲、乙（含甲.开心）
        let chars_tsv = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
                         甲\tdefault\tAnimA\tNA\tNA\t0\t0\n\
                         甲\t正常\tAnimA\tNA\tNA\t0\t0\n\
                         甲\t开心\tAnimAHappy\tNA\tNA\t0\t0\n\
                         乙\tdefault\tAnimB\tNA\tNA\t0\t0\n\
                         乙\t正常\tAnimB\tNA\tNA\t0\t0";
        p.characters = crate::media::parse_char_table_tsv(chars_tsv).unwrap();
        p.media = crate::media::parse_media_def(
            "AnimA = Animation(filepath='@/a.png',pos=(0,0))\n\
             AnimAHappy = Animation(filepath='@/a_happy.png',pos=(0,0))\n\
             AnimB = Animation(filepath='@/b.png',pos=(0,0))",
        )
        .unwrap();

        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert!(d.errors.is_empty(), "errors={:?}", d.errors);

        // 第 3 行：甲在左侧，开启镜像，含中途切立绘（AnimAHappy）与抖动 cue，文本干净无控制码
        let st3 = stmt(&tl, 3);
        let seg3 = tl.segment_at(st3.start).unwrap();
        assert_eq!(seg3.dialogue.as_ref().unwrap().text, "你好世界！");
        let sp_a = seg3.scene.sprites.iter().find(|s| s.name == "甲").unwrap();
        assert!(sp_a.mirror, "左侧应镜像翻转");
        let meta_a = sp_a.interactive.as_ref().unwrap();
        assert_eq!(meta_a.side, "left");
        assert_eq!(meta_a.role, "active");
        assert_eq!(meta_a.switches.len(), 1);
        assert_eq!(meta_a.switches[0].subtype, "开心");
        assert_eq!(meta_a.switches[0].portrait, "@/a_happy.png");
        assert!(meta_a.switches[0].frame > st3.start && meta_a.switches[0].frame < st3.end);
        assert!(tl.assets.contains(&"@/a_happy.png".to_string()));
        assert!(tl
            .cues
            .iter()
            .any(|c| c.id == "act.shake" && c.target == "甲"));

        // 第 4 行：乙在右侧激活，甲弱化为 inactive
        let st4 = stmt(&tl, 4);
        let seg4 = tl.segment_at(st4.start).unwrap();
        let a4 = seg4.scene.sprites.iter().find(|s| s.name == "甲").unwrap();
        let b4 = seg4.scene.sprites.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(a4.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(a4.interactive.as_ref().unwrap().weaken, "dim");
        assert_eq!(b4.interactive.as_ref().unwrap().side, "right");
        assert_eq!(b4.interactive.as_ref().unwrap().role, "active");
        assert!(!b4.mirror);

        // 第 5 行：甲留在左侧重新激活
        let st5 = stmt(&tl, 5);
        let seg5 = tl.segment_at(st5.start).unwrap();
        let a5 = seg5.scene.sprites.iter().find(|s| s.name == "甲").unwrap();
        assert_eq!(a5.interactive.as_ref().unwrap().side, "left");
        assert_eq!(a5.interactive.as_ref().unwrap().role, "active");
        assert!(!a5.interactive.as_ref().unwrap().was_active);

        // 第 7 行：主机模式（甲在 major=right，乙在 opposite=left）
        let st7 = stmt(&tl, 7);
        let seg7 = tl.segment_at(st7.start).unwrap();
        let a7 = seg7.scene.sprites.iter().find(|s| s.name == "甲").unwrap();
        let b7 = seg7.scene.sprites.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(a7.interactive.as_ref().unwrap().side, "right");
        assert_eq!(a7.interactive.as_ref().unwrap().weaken, "blur");
        assert_eq!(b7.interactive.as_ref().unwrap().side, "left");

        // 回声兼容导出/导入无损还原
        let echo_rgl = crate::export::export_echo_safe_rgl(&p);
        assert!(echo_rgl.contains("# [摸工坊扩展] <interactive:turn>:weaken=dim"));
        let (restored, n) = crate::export::restore_rgl(&echo_rgl);
        assert!(n >= 4);
        assert!(restored.contains("<interactive:turn>:weaken=dim"));
    }

    #[test]
    fn interactive_double_single_portrait_starts_then_seats_three() {
        let mut p = project_of(
            "<interactive:settings>:double\n\
             <interactive:turn3>:on,weaken=none\n\
             [旁白,甲]:混合句\n\
             [甲]:独自一句\n\
             [甲,乙]:两人同句\n\
             [丙]:第三人开口",
        );
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             旁白\tdefault\tNA\tNA\tNA\t0\t0\n\
             甲\tdefault\tAnimA\tNA\tNA\t0\t0\n\
             乙\tdefault\tAnimB\tNA\tNA\t0\t0\n\
             丙\tdefault\tAnimC\tNA\tNA\t0\t0",
        )
        .unwrap();
        p.media = crate::media::parse_media_def(
            "AnimA = Animation(filepath='@/a.png',pos=(438,1080),height=1010,anchor='bottom')\n\
             AnimB = Animation(filepath='@/b.png',pos=(1500,1080),height=1010,anchor='bottom')\n\
             AnimC = Animation(filepath='@/c.png',pos=(1200,1080),height=1010,anchor='bottom')",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert!(d.errors.is_empty(), "errors={:?}", d.errors);

        let role = |line: usize, name: &str| {
            let seg = tl.segment_at(stmt(&tl, line).start).unwrap();
            let sp = seg
                .scene
                .sprites
                .iter()
                .find(|s| s.name == name)
                .expect(name);
            sp.interactive
                .as_ref()
                .map(|m| (m.role.clone(), m.side.clone()))
        };
        // [旁白,甲]：旁白无立绘被屏蔽；只有甲一个也开场，保留预设位置（x=438，左侧）。
        assert_eq!(role(3, "甲"), Some(("active".into(), "left".into())), "单个有立绘角色也能开场");
        assert_eq!(role(4, "甲"), Some(("active".into(), "left".into())), "第一席留在原位");
        // [甲,乙]：乙新加入按锚点去右侧候场，甲保留原席位。
        assert_eq!(role(5, "甲"), Some(("active".into(), "left".into())));
        assert_eq!(role(5, "乙"), Some(("inactive".into(), "right".into())), "第二位按座位锚点入座");
        // [丙]：第三人补中间的空位。
        assert_eq!(role(6, "丙"), Some(("active".into(), "center".into())));
        assert_eq!(role(6, "甲"), Some(("inactive".into(), "left".into())));
        assert_eq!(role(6, "乙"), Some(("inactive".into(), "right".into())));
        // 第一席保留普通模式预设位置 x=438（不吸到 460 锚点）。
        let seg3 = tl.segment_at(stmt(&tl, 3).start).unwrap();
        assert_eq!(
            seg3.scene.sprites.iter().find(|s| s.name == "甲").unwrap().x,
            438.0
        );
    }

    #[test]
    fn interactive_new_syntax_on_off_settings_and_default_single() {
        let mut p = project_of(
            "<interactive:turn>:on\n\
             [旁白,甲]:默认单席制下旁白加角色也能开场\n\
             [乙]:换人\n\
             <interactive:turn>:off\n\
             [甲]:关掉后回普通模式\n\
             <interactive:settings>:double\n\
             <interactive:turn:settings>:weaken=blur,major=right\n\
             [甲,乙]:双席制同句两人",
        );
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             旁白\tdefault\tNA\tNA\tNA\t0\t0\n\
             甲\tdefault\tAnimA\tNA\tNA\t0\t0\n\
             乙\tdefault\tAnimB\tNA\tNA\t0\t0",
        )
        .unwrap();
        p.media = crate::media::parse_media_def(
            "AnimA = Animation(filepath='@/a.png',pos=(438,1080),height=1010,anchor='bottom')\n\
             AnimB = Animation(filepath='@/b.png',pos=(1500,1080),height=1010,anchor='bottom')",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert!(d.errors.is_empty(), "errors={:?}", d.errors);
        let meta = |line: usize, name: &str| {
            let seg = tl.segment_at(stmt(&tl, line).start).unwrap();
            seg.scene
                .sprites
                .iter()
                .find(|s| s.name == name)
                .and_then(|s| s.interactive.as_ref())
                .map(|m| (m.role.clone(), m.side.clone(), m.weaken.clone()))
        };
        // 默认同场单席制：老互动模式，旁白没立绘被忽略，甲照常进左侧席位。
        assert_eq!(
            meta(2, "甲"),
            Some(("active".into(), "left".into(), "dim".into())),
            "默认单席制下 [旁白,甲] 也能开场"
        );
        assert_eq!(meta(3, "甲"), Some(("inactive".into(), "left".into(), "dim".into())));
        assert_eq!(meta(3, "乙"), Some(("active".into(), "right".into(), "dim".into())));
        // <interactive:turn>:off 关闭互动，回到普通模式。
        assert_eq!(meta(5, "甲"), None, "关掉互动后不再带互动座位");
        // 切到同场双席制后，同句两人一起入座：甲保留原位（438 左侧）为第一席；乙按锚点去右侧候场。
        let last = meta(8, "甲").expect("双席制同句两人应入座");
        assert_eq!(last, ("active".into(), "left".into(), "blur".into()));
        let yi = meta(8, "乙").expect("乙应在候场席位");
        assert_eq!(yi, ("inactive".into(), "right".into(), "blur".into()));
    }

    #[test]
    fn interactive_switch_slides_between_normal_and_seats() {
        let mut p = project_of(
            "[甲]:普通站位\n\
             <interactive:turn>:on\n\
             [甲]:进入互动\n\
             <interactive:turn>:off\n\
             [甲]:回到普通",
        );
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             甲\tdefault\tAnimA\tNA\tNA\t0\t0",
        )
        .unwrap();
        p.media = crate::media::parse_media_def(
            "AnimA = Animation(filepath='@/a.png',pos=(120,1080),height=1010,anchor='bottom')",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert!(d.errors.is_empty(), "errors={:?}", d.errors);
        let sprite = |line: usize| {
            let seg = tl.segment_at(stmt(&tl, line).start).unwrap();
            seg.scene
                .sprites
                .iter()
                .find(|s| s.name == "甲")
                .cloned()
                .unwrap()
        };
        let normal = sprite(1);
        assert!(normal.slide.is_none(), "普通句不应带滑动过渡");
        let opening = sprite(3);
        assert_eq!(opening.x, 460.0);
        let slide = opening.slide.as_ref().expect("进入互动应记录普通站位起点");
        assert_eq!((slide.start, slide.dur), (stmt(&tl, 3).start, 15));
        assert!((slide.dx - (120.0 - 460.0)).abs() < 0.01, "{slide:?}");
        assert_eq!(opening.interactive.as_ref().unwrap().enter_dur, 0);
        let closing = sprite(5);
        assert_eq!(closing.x, 120.0);
        assert!(closing.interactive.is_none(), "关闭互动后回到普通语义");
        let back = closing.slide.as_ref().expect("关闭互动应记录座位起点");
        assert_eq!((back.start, back.dur), (stmt(&tl, 5).start, 15));
        assert!((back.dx - (460.0 - 120.0)).abs() < 0.01, "{back:?}");
    }

    #[test]
    fn interactive_keeps_last_expression_and_switches_on_next_mention() {
        let mut p = project_of(
            "<interactive:settings>:double\n\
             <interactive:turn3>:on,weaken=none\n\
             [小红.开心]:先以开心入座\n\
             [小明,小红.生气]:同句里小红切到生气\n\
             [小明]:只有小明说话\n\
             [小明,小红]:小红不写表情回到 default",
        );
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             小红\tdefault\tAnimB\tNA\tNA\t0\t0\n\
             小红\t开心\tAnimB\tNA\tNA\t0\t0\n\
             小红\t生气\tAnimB\tNA\tNA\t0\t0\n\
             小明\tdefault\tAnimA\tNA\tNA\t0\t0",
        )
        .unwrap();
        p.media = crate::media::parse_media_def(
            "AnimA = Animation(filepath='@/a.png',pos=(438,1080),height=1010,anchor='bottom')\n\
             AnimB = Animation(filepath='@/b.png',pos=(1500,1080),height=1010,anchor='bottom')",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert!(d.errors.is_empty(), "errors={:?}", d.errors);
        let hong = |line: usize| {
            let seg = tl.segment_at(stmt(&tl, line).start).unwrap();
            let sp = seg
                .scene
                .sprites
                .iter()
                .find(|s| s.name == "小红")
                .expect("小红");
            (sp.expression.clone(), sp.x)
        };
        assert_eq!(hong(3), ("开心".into(), 1500.0), "第一次入座保留原位置与表情");
        assert_eq!(hong(4), ("生气".into(), 1500.0), "同句非主发言也要同步表情");
        assert_eq!(hong(5), ("生气".into(), 1500.0), "没提到小红时保留上次表情");
        assert_eq!(hong(6), ("default".into(), 1500.0), "下一次不写表情回到 default 初始立绘");
    }

    #[test]
    fn echo_media_and_runtime_directives_work_together() {
        let script = "<set:secondary_brightness>:65\n\
<set:inline_method_apply>:'bubble'\n\
<set:am_dur_default>:24\n\
<set:bb_dur_default>:12\n\
<move:FreeAnchor>:Grid[1,1]\n\
[KP,Side]<black=18>:测试[dice]和HP{'@/voice/kp.wav';*20}\n\
<table:Side.Animation>:'SideAlt'\n\
<move:SideAlt>:Curve1\n\
[Side]:换装并沿曲线移动\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "Grid = PosGrid(pos=(100,100),end=(500,500),x_step=2,y_step=2)\n\
             FreeAnchor = FreePos(pos=Grid[0,0])\n\
             Curve1 = BezierCurve(pos=FreeAnchor,anchor=[(900,300)],control_left=[(100,0)],control_right=[(-100,0)],frame_point=[8],speed_formula='linear')\n\
             KPSpr = Sprite(filepath='@/sp/kp.png',eyepath='@/sp/eye.png',mouthpath='@/sp/mouth.png',pos=(120,40),blink_mean=3.5,blink_std=1.2,tick=2)\n\
             SubLayer = Animation(filepath='@/sp/sub.png',pos=(30,10))\n\
             KPGrp = GroupedAnimation(subanimation_list=[KPSpr,SubLayer],subanimation_current_pos=[(0,0),(20,30)])\n\
             SideSpr = Animation(filepath='@/sp/side.png',pos=(1100,80))\n\
             SideAlt = Animation(filepath='@/sp/side_alt.png',pos=Curve1)\n\
             Rt = RichText(fontsize=36,color=(255,255,255,255),sub_key=['dice'],sub_icon=['@/icons/dice.png'],scale=1.25)\n\
             HpHead = HPLabel(fg_path='@/hp/fg.png',bg_path='@/hp/bg.png',marker='H',align='center',width=160,repeat=5,fontsize=24)\n\
             DynBb = DynamicBubble(filepath='@/bb/9.png',Main_Text=Rt,Header_Text=HpHead,pos=(80,700),mt_pos=(40,40),mt_end=(320,160),ht_pos=(20,10),fill_mode='collage',fit_axis='vertical')\n\
             BalloonBb = Balloon(filepath='@/bb/bal.png',Main_Text=Rt,Header_Text=[HpHead,None],ht_pos=[(15,8),(0,0)],ht_target=['HitPoint','Name'],head_align=['right','left'],pos=(80,700),mt_pos=(40,120))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHitPoint\n\
             KP\tdefault\tKPGrp\tDynBb\t\t0\t0\t8/10\n\
             Side\tdefault\tSideSpr\tBalloonBb\t\t0\t0\t5/10",
        )
        .unwrap();

        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg_first = tl.segments.iter().find(|s| s.line == 6).unwrap();
        let kp_sp = seg_first
            .scene
            .sprites
            .iter()
            .find(|s| s.name == "KP")
            .unwrap();
        let side_sp = seg_first
            .scene
            .sprites
            .iter()
            .find(|s| s.name == "Side")
            .unwrap();
        assert_eq!(kp_sp.layers.len(), 2, "GroupedAnimation 应展开 2 个子图层");
        assert!(
            kp_sp.sprite_meta.as_ref().is_none(),
            "GroupedAnimation 外层非 Sprite"
        );
        assert!(
            (side_sp.brightness - 65.0).abs() < 1e-6,
            "次要立绘应应用 secondary_brightness"
        );
        assert_eq!(seg_first.transition.method, "black");
        assert_eq!(seg_first.transition.frames, 18);

        let bb = &seg_first.scene.bubbles[0];
        assert!(bb.is_dynamic);
        assert_eq!(bb.fill_mode, "collage");
        assert_eq!(bb.fit_axis, "vertical");
        assert!(bb
            .spans
            .iter()
            .any(|s| s.icon.as_deref() == Some("@/icons/dice.png")));
        assert_eq!(bb.headers.len(), 1);
        assert_eq!(bb.headers[0].text, "KP");

        let seg_second = tl.segments.iter().find(|s| s.line == 9).unwrap();
        let alt_sp = seg_second
            .scene
            .sprites
            .iter()
            .find(|s| s.name == "Side")
            .unwrap();
        assert_eq!(
            alt_sp.portrait, "@/sp/side_alt.png",
            "<table:> 应在运行期改写 Animation"
        );
        assert!(
            (alt_sp.x - 300.0).abs() < 1e-6,
            "FreeAnchor 被 <move> 到 Grid[1,1]=(300,300)"
        );
        assert!(alt_sp
            .curve_path
            .as_ref()
            .is_some_and(|c| c.points.len() == 9));
        let bal = &seg_second.scene.bubbles[0];
        assert_eq!(bal.headers.len(), 1);
        assert_eq!(bal.headers[0].text, "5/10");
        assert!(bal.headers[0].hp_style.is_some());
    }

    #[test]
    fn sprite_meta_and_method_protocol_work() {
        let script = "<set:method_protocol>:'identical'\n\
<set:am_method_default>:<black=14>\n\
[KP]:第一句{'@/voice/a.wav';*20}\n\
[KP]:第二句\n\
[KP]:第三句\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "KPSpr = Sprite(filepath='@/sp/kp.png',eyepath='@/sp/eye.png',mouthpath='@/sp/mouth.png',pos=(100,40),blink_mean=3.5,blink_std=1.2,tick=2)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tKPSpr\tNA\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg1 = tl.segments.iter().find(|s| s.line == 3).unwrap();
        let sp1 = seg1.scene.sprites.iter().find(|s| s.name == "KP").unwrap();
        let sm = sp1.sprite_meta.as_ref().unwrap();
        assert_eq!(sm.eye, "@/sp/eye.png");
        assert_eq!(sm.mouth, "@/sp/mouth.png");
        assert_eq!(sm.voice_asset, "@/voice/a.wav");
        assert_eq!(seg1.transition.method, "black_in");
        assert_eq!(seg1.transition.frames, 14);

        let seg2 = tl.segments.iter().find(|s| s.line == 4).unwrap();
        assert_eq!(seg2.transition.frames, 0, "前后同一角色应切换为 replace=0");

        let seg3 = tl.segments.iter().find(|s| s.line == 5).unwrap();
        assert_eq!(seg3.transition.method, "black_out");
        assert_eq!(seg3.transition.frames, 14);
    }

    #[test]
    fn single_paren_animation_and_empty_bubble_work() {
        let script = "<animation>:(背景框2)\n[莫卡]:测试台词\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "背景框2 = Animation(filepath='@/背景框2.png',pos=(0,0),scale=1.0)\n\
             无框字幕 = Bubble(filepath='empty',pos=(0,0),mt_pos=(363,968),align='center')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             莫卡\tdefault\tNA\t无框字幕\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        assert!(d.warnings.is_empty(), "意外告警：{:?}", d.warnings);
        let seg = tl.segments.iter().find(|s| s.line == 2).unwrap();
        let bg_sp = seg
            .scene
            .sprites
            .iter()
            .find(|s| s.name == "背景框2")
            .unwrap();
        assert_eq!(bg_sp.portrait, "@/背景框2.png");
        let bub = &seg.scene.bubbles[0];
        assert!(bub.image.is_empty());
        assert_eq!(bub.shape, "none");
        assert!(bub.w > 1000.0 && bub.h > 100.0);
    }

    #[test]
    fn bubble_header_line_limit_and_vertical_align_preserved() {
        let script = "<bubble>:主界面(\"\", \"地点 · 休息室\")\n[冬海]:你好世界\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "地点文本 = Text(fontfile='@/f.ttf',fontsize=30,color=(236,193,146,255),line_limit=25)\n\
             头文本 = Text(fontfile='@/f.ttf',fontsize=45,color=(255,255,255,255),line_limit=5)\n\
             主富文本 = RichText(fontfile='@/f.ttf',fontsize=30,color=(255,255,255,255),line_limit=45)\n\
             主界面 = Bubble(filepath='@/ui.png',Main_Text=地点文本,Header_Text=None,pos=(0,0),mt_pos=(582,16),align='center',vertical_align='top',line_num_est=1,line_distance=1.4)\n\
             气泡 = Bubble(filepath='@/bb.png',Main_Text=主富文本,Header_Text=头文本,pos=(16,789),mt_pos=(293,107),ht_pos=(855,21),align='left',head_align='center',vertical_align='top',line_num_est=3)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             冬海\tdefault\tNA\t气泡\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg = tl.segments.iter().find(|s| s.line == 2).unwrap();
        let hud = seg
            .scene
            .bubbles
            .iter()
            .find(|b| b.media == "主界面")
            .unwrap();
        assert_eq!(hud.vertical_align, "top");
        assert!((hud.line_num_est - 1.0).abs() < 1e-6);
        assert_eq!(hud.line_limit, 25);
        let dlg = seg
            .scene
            .bubbles
            .iter()
            .find(|b| b.media == "气泡")
            .unwrap();
        assert_eq!(dlg.headers.len(), 1);
        assert_eq!(dlg.headers[0].line_limit, 5);
        assert_eq!(dlg.headers[0].align, "center");
        assert!((dlg.line_num_est - 3.0).abs() < 1e-6);
    }

    #[test]
    fn echo_media_semantics_snapshot_matches_echo_instance_rules() {
        // 与 tools/parity/echo_oracle.py 的 media 字段同构：Echo 自身实例化后的真实语义。
        let mut p = project_of("[旁白]:测试\n");
        p.media = crate::media::parse_media_def(
            "空泡 = Bubble(filepath='empty',scale=2,pos=(100,200),mt_pos=(10,20))\n\
             空背景 = Background(filepath='black')\n\
             空立绘 = Animation(filepath='empty',pos=(5,6))\n",
        )
        .unwrap();
        let mut sizes = BTreeMap::new();
        sizes.insert("真实立绘".to_string(), (456.0, 456.0));
        p.media.push(crate::model::MediaObject {
            name: "真实立绘".into(),
            media_type: "Animation".into(),
            args: serde_json::json!({"filepath": "@/a.png", "scale": 0.5, "pos": [10, 20]})
                .as_object()
                .unwrap()
                .clone(),
        });
        let snap = crate::layout::media_semantics_snapshot_with_sizes(&p, &sizes);

        let bubble = &snap["空泡"];
        assert_eq!(bubble["class"], "Bubble");
        assert_eq!(bubble["scale"], 1.0, "empty 气泡强制 scale=1.0");
        assert_eq!(bubble["size"], serde_json::json!([1920.0, 1080.0]));
        assert_eq!(
            bubble["get_pos"]["green"]["g0"]["scale"],
            serde_json::json!([2020.0, 1280.0])
        );
        assert_eq!(bubble["mt_pos"], serde_json::json!([10.0, 20.0]));

        let bg = &snap["空背景"];
        assert_eq!(bg["scale"], 1.0);
        assert_eq!(
            bg["get_pos"]["green"]["g0"]["pos"],
            serde_json::json!([0.0, 0.0])
        );

        // Animation(filepath='empty') 走 load_emtpy()，造 0×0 空图（不是舞台尺寸）。
        let anim_empty = &snap["空立绘"];
        assert_eq!(anim_empty["size"], serde_json::json!([0.0, 0.0]));

        // 真实图片：size = 原图 × scale（Echo MediaObj.zoom），g0 = pos + size。
        let anim = &snap["真实立绘"];
        assert_eq!(anim["size"], serde_json::json!([228.0, 228.0]));
        assert_eq!(
            anim["get_pos"]["green"]["g0"]["scale"],
            serde_json::json!([238.0, 248.0])
        );
    }

    #[test]
    fn echo_empty_bubble_and_background_semantics_match_source() {
        let script = "<background>:bg_pos\n[bubble]:empty_dlg(\"\", \"\")\n[莫卡]:测试台词\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "bg_pos = Background(filepath='@/bg.png',scale=0.76,pos=(0,-200))\n\
             透明背景 = Background(filepath='empty',scale=1.0,pos=(0,0))\n\
             透明气泡 = Bubble(filepath='empty',Main_Text=$正文,Header_Text=None,pos=(0,0),mt_pos=(120,860),align='left',vertical_align='top')\n\
             纯黑气泡 = Bubble(filepath='black',pos=(5,6))\n\
             放大空泡 = Bubble(filepath='empty',scale=2,pos=(0,0))\n\
             缺省气泡 = Bubble(pos=(1,2))\n\
             空串气泡 = Bubble(filepath='',pos=(3,4))\n\
             原生气泡 = Bubble(pos=(96,690),size=(820,318),font_size=34,line_limit=18,shape='round',tail='left',fill='#F6F0E2',text_color='#211D18',name_plate='true')\n\
             正文 = Text(fontfile='@/f.ttf',fontsize=40,color=(255,255,255,255),line_limit=20)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             莫卡\tdefault\tNA\t透明气泡\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        // 图片背景必须保留 pos/scale，供前端按回声规则左上角贴图。
        let seg_bg = tl.segments.iter().find(|s| s.line == 1).unwrap();
        let bg = seg_bg.scene.background.as_ref().unwrap();
        assert_eq!(bg.key, "@/bg.png");
        assert_eq!(bg.pos, Some((0.0, -200.0)));
        assert!((bg.scale - 0.76).abs() < 1e-6);
        assert!(tl.assets.contains(&"@/bg.png".to_string()));
        // empty Bubble = 全屏 1920×1080 全透明底，无框、无图像，文本按 mt_pos 落位。
        let seg = tl.segments.iter().find(|s| s.line == 3).unwrap();
        let bub = &seg.scene.bubbles[0];
        assert_eq!(bub.shape, "none");
        assert!(bub.image.is_empty());
        assert_eq!(bub.w, 1920.0);
        assert_eq!(bub.h, 1080.0);
        assert_eq!(bub.text_x, 120.0);
        assert_eq!(bub.text_y, 860.0);
        assert!((bub.line_distance - 1.5).abs() < 1e-6);
        // 回声 Bubble 的内置色键全部视为透明空底，不能注册成资产文件。
        let g_black = crate::layout::bubble_geom(&p, "纯黑气泡", "", "", "");
        assert_eq!(g_black.shape, "none");
        assert!(g_black.image.is_empty());
        // 回声 Bubble(filepath='empty',scale=2)：空图分支强制 scale=1.0，
        // 尺寸仍是舞台 1920×1080，绝不随 scale 放大（Medias.py:668）。
        let g_scaled_empty = crate::layout::bubble_geom(&p, "放大空泡", "", "", "");
        assert_eq!(g_scaled_empty.shape, "none");
        assert_eq!((g_scaled_empty.w, g_scaled_empty.h), (1920.0, 1080.0));
        // Bubble() 缺省 filepath 与 filepath='' 在回声语义中同样是空图透明底。
        let g_nofp = crate::layout::bubble_geom(&p, "缺省气泡", "", "", "");
        assert_eq!(g_nofp.shape, "none");
        assert!(g_nofp.image.is_empty());
        assert_eq!((g_nofp.w, g_nofp.h), (1920.0, 1080.0));
        let g_emptyfp = crate::layout::bubble_geom(&p, "空串气泡", "", "", "");
        assert_eq!(g_emptyfp.shape, "none");
        assert!(g_emptyfp.image.is_empty());
        // 旧原生工程气泡（带 size/shape/fill 等原生参数）保留原生框与默认行距，不被 Echo 默认值覆盖。
        let g_native = crate::layout::bubble_geom(&p, "原生气泡", "", "", "");
        assert_eq!(g_native.shape, "round");
        assert_eq!(g_native.w, 820.0);
        assert!((g_native.line_distance - 1.2).abs() < 1e-6);
        assert_eq!(crate::layout::background_key(&p, "透明背景"), "empty");
    }

    #[test]
    fn echo_bubble_blue_anchors_match_source_rules() {
        // 绑定 Echo Medias.py: Bubble.get_pos / Balloon.get_pos / DynamicBubble.get_pos。
        // F1 审计缺口：blue.b0/b1..bn 曾完全未进语义快照，这里固化三类锚点规则防回归。
        let mut p = project_of("[旁白]:测试\n");
        p.media = crate::media::parse_media_def(
            "主 = Text(fontsize=40,line_limit=12)\n\
             头1 = Text(fontsize=30,line_limit=8)\n\
             头2 = Text(fontsize=24,line_limit=6)\n\
             普 = Bubble(filepath='empty',Main_Text=$主,Header_Text=$头1,mt_pos=(11,22),ht_pos=(100,110),line_distance=1.8,line_num_est=5)\n\
             多 = Balloon(filepath='empty',Main_Text=$主,Header_Text=[$头1,$头2],mt_pos=(11,22),ht_pos=[(100,110),(200,210)],line_distance=1.8,line_num_est=5)\n\
             动 = DynamicBubble(filepath='empty',Main_Text=$主,Header_Text=$头1,mt_pos=(11,22),mt_end=(30,40),ht_pos=(100,110),line_distance=1.8,line_num_est=5)\n",
        )
        .unwrap();
        let snap = crate::layout::media_semantics_snapshot(&p);

        // Bubble: b0 = [11+12*40, 22+1.8*40*5] = [491,382]; b1 = [100+8*30,110+30*1.5]=[340,155]
        let b = &snap["普"]["get_pos"]["blue"];
        assert_eq!(b["b0"]["mt_end"], serde_json::json!([491.0, 382.0]));
        assert_eq!(b["b1"]["ht_end"], serde_json::json!([340.0, 155.0]));

        // Balloon: b0 + 两个头锚点；b2 = [200+6*24,210+24*1.5]=[344,246]
        let ba = &snap["多"]["get_pos"]["blue"];
        assert_eq!(ba["b0"]["mt_end"], serde_json::json!([491.0, 382.0]));
        assert_eq!(ba["b1"]["ht_end"], serde_json::json!([340.0, 155.0]));
        assert_eq!(ba["b2"]["ht_end"], serde_json::json!([344.0, 246.0]));

        // DynamicBubble: 无 b0（主文本锚点走 magenta.m0），只有 b1。
        let dy = &snap["动"]["get_pos"]["blue"];
        assert!(dy.get("b0").is_none(), "DynamicBubble 不得导出 b0");
        assert_eq!(dy["b1"]["ht_end"], serde_json::json!([340.0, 155.0]));
    }

    /// 回声工坊原生规则（core/ScriptParser.py:1706）：精灵立绘仅 char_set 首个角色、
    /// 且该行带星标语音时才由 audio 驱动口型；同屏次要角色口型常驻帧 0（闭嘴沉默）。
    /// 内核必须保证只有 primary 拿到 voice_asset，前端据此驱动嘴型。
    #[test]
    fn echo_only_first_sprite_speaks_when_two_characters() {
        let script = "[店长,莫卡]:两人同屏{'@/voice/lead.wav';*20}\n";
        let mut p = project_of(script);
        p.media = crate::media::parse_media_def(
            "店立 = Sprite(filepath='@/sp/lead.png',eyepath='@/sp/eye.png',mouthpath='@/sp/mouth.png',pos=(100,40))\n\
             莫立 = Sprite(filepath='@/sp/second.png',eyepath='@/sp/eye.png',mouthpath='@/sp/mouth.png',pos=(900,40))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             店长\tdefault\t店立\tNA\t\t0\t0\n\
             莫卡\tdefault\t莫立\tNA\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = compile(&p, &mut d);
        let seg = tl
            .segments
            .iter()
            .find(|s| s.line == 1 && s.kind == "dialog")
            .unwrap();
        let lead = seg.scene.sprites.iter().find(|s| s.name == "店长").unwrap();
        let second = seg.scene.sprites.iter().find(|s| s.name == "莫卡").unwrap();

        // 说话人列表保留两人（供陪衬立绘/高亮用），但只有第一个是 primary。
        let speakers: Vec<&str> = seg
            .dialogue
            .as_ref()
            .unwrap()
            .speakers
            .iter()
            .map(|s| s.name.as_str())
            .collect();
        assert_eq!(speakers, vec!["店长", "莫卡"]);
        assert!(lead.primary, "第一个角色必须是说话角色");
        assert!(!second.primary, "第二个角色必须是陪衬，不得说话");

        // 口型资源两人都有（都画立绘），但语音只给第一个角色。
        assert_eq!(lead.sprite_meta.as_ref().unwrap().mouth, "@/sp/mouth.png");
        assert_eq!(second.sprite_meta.as_ref().unwrap().mouth, "@/sp/mouth.png");
        assert_eq!(
            lead.sprite_meta.as_ref().unwrap().voice_asset,
            "@/voice/lead.wav",
            "说话角色应带语音以驱动口型"
        );
        assert_eq!(
            second.sprite_meta.as_ref().unwrap().voice_asset,
            "",
            "次要角色绝不能带语音，否则前端会让它张嘴说话"
        );
        assert_eq!(second.sprite_meta.as_ref().unwrap().voice_delay, 0);
    }

    #[test]
    fn persistent_location_bubble_keeps_media_pos() {
        // 常驻地点条坐标必须由媒体 pos 原样带出：前端据此绘制，任何按帧重排
        // 都会造成「位置乱飘 / 与编辑器设定不一致」。这里锁定内核真值不动。
        let mut p = project_of("[旁白]:测试\n");
        p.media = crate::media::parse_media_def(
            "地点字 = Text(fontfile='',fontsize=34,color=(255,255,255,255),line_limit=8)\n\
             地点框 = Bubble(filepath='@/地点框.png',Main_Text=$地点字,pos=(1557,44),scale=1.0)\n\
             对白 = Bubble(filepath='empty',Main_Text=$地点字,pos=(100,800))\n",
        )
        .unwrap();
        let geom = crate::layout::bubble_geom(&p, "地点框", "", "上午·北海道神宫", "");
        assert_eq!((geom.x, geom.y), (1557.0, 44.0), "常驻地点条坐标被内核改写");
        // 说话气泡与常驻气泡各有独立 pos，互不影响
        let dlg = crate::layout::bubble_geom(&p, "对白", "旁白", "测试", "");
        assert_eq!((dlg.x, dlg.y), (100.0, 800.0));
        assert_ne!((dlg.x, dlg.y), (geom.x, geom.y));
    }

    #[test]
    fn bubble_carries_custom_fontfile_from_text_media() {
        // 玩家在 Text 媒体填的 fontfile 必须带出到 bubble，前端才能用 FontFace 渲染自定义字体。
        let mut p = project_of("[旁白]:测试\n");
        p.media = crate::media::parse_media_def(
            "主字 = Text(fontfile='D:/f/main.otf',fontsize=40,color=(0,0,0,255),line_limit=20)\n\
             头字 = Text(fontfile='D:/f/head.otf',fontsize=30,color=(255,255,255,255),line_limit=8)\n\
             气泡 = Bubble(filepath='empty',Main_Text=$主字,Header_Text=$头字,pos=(100,200))\n",
        )
        .unwrap();
        let geom = crate::layout::bubble_geom(&p, "气泡", "旁白", "测试", "");
        assert_eq!(geom.font, "D:/f/main.otf", "主文本自定义字体未带出");
        assert_eq!(geom.headers.len(), 1);
        assert_eq!(
            geom.headers[0].font, "D:/f/head.otf",
            "头文本自定义字体未带出"
        );
    }

    #[test]
    fn echo_default_zorder_and_scene_layer_slots_match_echo() {
        let default: Vec<String> = ECHO_DEFAULT_ZORDER
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        assert_eq!(Config::default().zorder, default);
        let mut doc = crate::project::sample_doc();
        doc.config.zorder = vec![];
        let (project, diag) = crate::project::parse_doc(&doc);
        assert!(diag.errors.is_empty(), "{:?}", diag.errors);
        assert_eq!(project.config.zorder, default, "空 zorder 应回退回声默认");
        let mut custom = crate::project::sample_doc();
        custom.config.zorder = vec!["BG2".into(), "Bb".into()];
        assert_eq!(
            crate::project::parse_doc(&custom).0.config.zorder,
            vec!["BG2".to_string(), "Bb".to_string()],
            "显式自定义顺序原样保留"
        );

        let mut p = project_of(
            "[甲,乙,丙]:三人同屏\n\
             <bubble>:地点条(\"地点\",\"常驻\")\n\
             <animation>:常驻立绘\n\
             [甲]:下一句",
        );
        p.media = crate::media::parse_media_def(
            "正文 = Text(fontsize=32,line_limit=20)\n\
             AnimA = Animation(filepath='@/a.png',pos=(0,0))\n\
             AnimB = Animation(filepath='@/b.png',pos=(100,0))\n\
             AnimC = Animation(filepath='@/c.png',pos=(200,0))\n\
             常驻立绘 = Animation(filepath='@/s.png',pos=(300,0))\n\
             对话气泡 = Bubble(filepath='empty',Main_Text=$正文,pos=(10,20))\n\
             地点条 = Bubble(filepath='empty',Main_Text=$正文,pos=(30,40))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             甲\tdefault\tAnimA\t对话气泡\tNA\t0\t0\n\
             乙\tdefault\tAnimB\tNA\tNA\t0\t0\n\
             丙\tdefault\tAnimC\tNA\tNA\t0\t0",
        )
        .unwrap();
        let mut diag = Diagnostics::default();
        let tl = compile(&p, &mut diag);
        assert!(diag.errors.is_empty(), "{:?}", diag.errors);

        let first = tl
            .segments
            .iter()
            .find(|s| {
                s.frames > 0
                    && s.dialogue
                        .as_ref()
                        .is_some_and(|d| d.text == "三人同屏")
            })
            .expect("第一句对白");
        assert_eq!(
            first.scene.sprites.iter().find(|s| s.name == "甲").unwrap().layer,
            "Am1"
        );
        assert_eq!(
            first.scene.sprites.iter().find(|s| s.name == "乙").unwrap().layer,
            "Am2"
        );
        assert_eq!(
            first.scene.sprites.iter().find(|s| s.name == "丙").unwrap().layer,
            "Am3"
        );
        assert_eq!(
            first
                .scene
                .bubbles
                .iter()
                .find(|b| !b.persistent)
                .expect("对话气泡")
                .layer,
            "Bb"
        );

        let later = tl
            .segments
            .iter()
            .rev()
            .find(|s| {
                s.frames > 0
                    && s.dialogue
                        .as_ref()
                        .is_some_and(|d| d.text == "下一句")
            })
            .expect("第二句对白");
        assert_eq!(
            later.scene.sprites.iter().find(|s| s.name == "甲").unwrap().layer,
            "Am1"
        );
        assert_eq!(
            later
                .scene
                .sprites
                .iter()
                .find(|s| s.persistent)
                .expect("常驻立绘")
                .layer,
            "AmS1"
        );
        assert_eq!(
            later
                .scene
                .bubbles
                .iter()
                .find(|b| b.persistent)
                .expect("常驻气泡")
                .layer,
            "BbS1"
        );
    }

    #[test]
    fn ten_characters_and_eight_persistent_slots_extend_without_promoting() {
        // 有效 zorder：旧默认 8 层自动扩展出 Am4…Am10、AmS1…8、BbS1…8。
        let mut expected: Vec<String> = vec!["BG2", "BG1"]
            .into_iter()
            .map(String::from)
            .collect();
        for n in (4..=10).rev() {
            expected.push(format!("Am{n}"));
        }
        for l in ["Am3", "Am2", "Am1"] {
            expected.push(l.into());
        }
        for n in 1..=8 {
            expected.push(format!("AmS{n}"));
        }
        expected.push("Bb".into());
        for n in 1..=8 {
            expected.push(format!("BbS{n}"));
        }
        assert_eq!(effective_zorder(&Config::default().zorder), expected);
        assert_eq!(
            effective_zorder(&["BG2".into(), "AmS3".into(), "Am2".into(), "BbS2".into()]),
            vec![
                "BG2".to_string(),
                "AmS3".into(),
                "Am10".into(),
                "Am9".into(),
                "Am8".into(),
                "Am7".into(),
                "Am6".into(),
                "Am5".into(),
                "Am4".into(),
                "Am2".into(),
                "BbS2".into(),
            ]
        );

        let mut p = project_of(
            "[甲,乙,丙,丁,戊,己,庚,辛,壬,癸]:十人同屏\n\
             <animation>:S1\n<animation>:S2\n<animation>:S3\n<animation>:S4\n\
             <animation>:S5\n<animation>:S6\n<animation>:S7\n<animation>:S8\n\
             <animation>:S2\n\
             <bubble>:B1(\"\",\"\")\n<bubble>:B2(\"\",\"\")\n<bubble>:B3(\"\",\"\")\n<bubble>:B4(\"\",\"\")\n\
             <bubble>:B5(\"\",\"\")\n<bubble>:B6(\"\",\"\")\n<bubble>:B7(\"\",\"\")\n<bubble>:B8(\"\",\"\")\n\
             <bubble>:B3(\"\",\"\")\n[甲]:十人加常驻",
        );
        let names = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
        let mut media = String::new();
        let mut chars = String::from("Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n");
        for (i, name) in names.iter().enumerate() {
            media.push_str(&format!(
                "A{name} = Animation(filepath='@/{i}.png',pos=({},0))\n",
                i * 80
            ));
            chars.push_str(&format!("{name}\tdefault\tA{name}\tNA\tNA\t0\t0\n"));
        }
        for i in 1..=8 {
            media.push_str(&format!(
                "S{i} = Animation(filepath='@/s{i}.png',pos=({},0))\n",
                100 + i * 40
            ));
            media.push_str(&format!(
                "B{i} = Bubble(filepath='empty',pos=({},100))\n",
                100 + i * 40
            ));
        }
        p.media = crate::media::parse_media_def(&media).unwrap();
        p.characters = crate::media::parse_char_table_tsv(&chars).unwrap();
        let mut diag = Diagnostics::default();
        let tl = compile(&p, &mut diag);
        assert!(diag.errors.is_empty(), "{:?}", diag.errors);

        let ten = tl
            .segments
            .iter()
            .find(|s| {
                s.frames > 0
                    && s.dialogue
                        .as_ref()
                        .is_some_and(|d| d.text == "十人同屏")
            })
            .expect("十人同屏段");
        for (i, name) in names.iter().enumerate() {
            let sp = ten
                .scene
                .sprites
                .iter()
                .find(|s| s.name == *name)
                .unwrap_or_else(|| panic!("缺少角色 {name}"));
            assert!(!sp.persistent, "{name} 必须仍是普通角色，不能转常驻");
            assert_eq!(sp.slot, i);
            assert_eq!(sp.layer, format!("Am{}", i + 1));
        }

        let last = tl
            .segments
            .iter()
            .rev()
            .find(|s| {
                s.frames > 0
                    && s.dialogue
                        .as_ref()
                        .is_some_and(|d| d.text == "十人加常驻")
            })
            .expect("常驻段");
        let persistent: Vec<_> = last.scene.sprites.iter().filter(|s| s.persistent).collect();
        assert_eq!(persistent.len(), 8, "8 个常驻立绘同时在线");
        for i in 1..=8 {
            let sp = persistent
                .iter()
                .find(|s| s.name == format!("S{i}"))
                .unwrap_or_else(|| panic!("缺少常驻立绘 S{i}"));
            assert_eq!(sp.slot, i - 1);
            assert_eq!(sp.layer, format!("AmS{i}"), "S{i} 槽位错误");
        }
        // 重复放置 S2 保留原槽位，不抢占新槽。
        assert_eq!(persistent.iter().filter(|s| s.name == "S2").count(), 1);
        let pbs: Vec<_> = last.scene.bubbles.iter().filter(|b| b.persistent).collect();
        assert_eq!(pbs.len(), 8, "8 个常驻气泡同时在线");
        for i in 1..=8 {
            let b = pbs
                .iter()
                .find(|b| b.media == format!("B{i}"))
                .unwrap_or_else(|| panic!("缺少常驻气泡 B{i}"));
            assert_eq!(b.slot, i - 1);
            assert_eq!(b.layer, format!("BbS{i}"), "B{i} 槽位错误");
        }
        assert_eq!(pbs.iter().filter(|b| b.media == "B3").count(), 1);
    }

    #[test]
    fn replacing_group_persistent_animation_drops_removed_members() {
        let mut p = project_of(
            "<animation>:(众人合照,常驻立绘层)\n[旁白]:合照句\n<animation>:(常驻立绘层)\n[旁白]:单人句",
        );
        p.media = crate::media::parse_media_def(
            "众人合照 = Animation(filepath='@/group.png',pos=(0,0))\n\
             常驻立绘层 = Animation(filepath='@/single.png',pos=(100,0))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             旁白\tdefault\tNA\tNA\t\t0\t0",
        )
        .unwrap();
        let mut diag = Diagnostics::default();
        let tl = compile(&p, &mut diag);
        assert!(diag.errors.is_empty(), "{:?}", diag.errors);
        let first = tl
            .segments
            .iter()
            .find(|s| s.frames > 0 && s.dialogue.as_ref().is_some_and(|d| d.text == "合照句"))
            .expect("合照句");
        let group = first
            .scene
            .sprites
            .iter()
            .find(|s| s.persistent && s.layers.iter().any(|l| l.name == "众人合照"))
            .expect("合照句应有组合常驻立绘");
        assert!(group.layers.iter().any(|l| l.name == "常驻立绘层"));
        let second = tl
            .segments
            .iter()
            .find(|s| s.frames > 0 && s.dialogue.as_ref().is_some_and(|d| d.text == "单人句"))
            .expect("单人句");
        let persistent: Vec<_> = second.scene.sprites.iter().filter(|s| s.persistent).collect();
        assert_eq!(persistent.len(), 1, "同一立绘再次放置应替换旧组合：{persistent:?}");
        assert_eq!(persistent[0].name, "常驻立绘层");
        assert!(
            !second
                .scene
                .sprites
                .iter()
                .any(|s| s.name.contains("众人合照")
                    || s.layers.iter().any(|l| l.name == "众人合照")),
            "旧组合成员 众人合照 必须被清除"
        );
    }

    #[test]
    fn ninth_persistent_animation_and_bubble_are_rejected() {
        let mut p = project_of(
            "<animation>:S1\n<animation>:S2\n<animation>:S3\n<animation>:S4\n\
             <animation>:S5\n<animation>:S6\n<animation>:S7\n<animation>:S8\n\
             <animation>:S9\n\
             <bubble>:B1(\"\",\"\")\n<bubble>:B2(\"\",\"\")\n<bubble>:B3(\"\",\"\")\n<bubble>:B4(\"\",\"\")\n\
             <bubble>:B5(\"\",\"\")\n<bubble>:B6(\"\",\"\")\n<bubble>:B7(\"\",\"\")\n<bubble>:B8(\"\",\"\")\n\
             <bubble>:B9(\"\",\"\")\n[旁白]:超限",
        );
        let mut media = String::new();
        for i in 1..=9 {
            media.push_str(&format!(
                "S{i} = Animation(filepath='@/s{i}.png',pos=(0,0))\n\
                 B{i} = Bubble(filepath='empty',pos=(0,0))\n"
            ));
        }
        p.media = crate::media::parse_media_def(&media).unwrap();
        let mut diag = Diagnostics::default();
        let _ = compile(&p, &mut diag);
        assert!(
            diag.errors.iter().any(|e| e.code == "E_AMS_MAX"),
            "第 9 个常驻立绘应报 E_AMS_MAX：{:?}",
            diag.errors
        );
        assert!(
            diag.errors.iter().any(|e| e.code == "E_BBS_MAX"),
            "第 9 个常驻气泡应报 E_BBS_MAX：{:?}",
            diag.errors
        );
    }

    #[test]
    fn echo_timing_defaults_and_validation_match_source() {
        let base_chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
                          甲\tdefault\tNA\tNA\tNA\t0\t0\n\
                          乙\tdefault\tNA\tNA\tNA\t0\t0";
        let compile_rgl = |rgl: &str| {
            let mut p = project_of(rgl);
            p.characters = crate::media::parse_char_table_tsv(base_chars).unwrap();
            let mut d = Diagnostics::default();
            let tl = compile(&p, &mut d);
            assert!(d.errors.is_empty(), "{:?}", d.errors);
            tl
        };

        // 默认 30fps、语速 220、停顿 20：1 字台词 = 20 + floor(1/(220/60/30)) = 28 帧。
        let tl = compile_rgl("[甲]:早");
        let seg = tl.segments.iter().find(|s| s.frames > 0).unwrap();
        assert_eq!(seg.frames, 28);
        // 默认切换 replace=0（不产生转场），且初始背景是内置 black。
        assert_eq!(seg.transition.frames, 0);
        assert_eq!(seg.scene.background.as_ref().unwrap().key, "black");
        // 空格计入时长（Echo 只去掉富文本标签与 ^/#），且向下取整。
        let tl = compile_rgl("[甲]:a b");
        let seg = tl.segments.iter().find(|s| s.frames > 0).unwrap();
        assert_eq!(seg.frames, 44);
        // ^ 与 # 不计入时长；带双引号富文本标签被剥离。
        let tl = compile_rgl("[甲]:^ab#cd");
        assert_eq!(tl.segments.iter().find(|s| s.frames > 0).unwrap().frames, 52);
        let tl = compile_rgl("[甲]:[b]早[/b]");
        assert_eq!(tl.segments.iter().find(|s| s.frames > 0).unwrap().frames, 28);
        // 星标语音时长 = 20 + ceil(0.55*30) = 37。
        let tl = compile_rgl("[甲]:早{音;*0.55}");
        assert_eq!(tl.segments.iter().find(|s| s.frames > 0).unwrap().frames, 37);
        // 最短时长 2*method_dur+1：<black=30> 的短句至少 61 帧。
        let tl = compile_rgl("[甲]<black=30>:短");
        let seg = tl.segments.iter().find(|s| s.frames > 0).unwrap();
        assert_eq!(seg.frames, 61);
        assert_eq!(seg.transition.method, "black");
        assert_eq!(seg.transition.frames, 30);
        // 超范围透明度回退：首要角色 100，次要角色 secondary_alpha=60。
        let mut p = project_of("[甲(150),乙(150)]:测试");
        p.media = crate::media::parse_media_def("An = Animation()").unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             甲\tdefault\tAn\tNA\tNA\t0\t0\n\
             乙\tdefault\tAn\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&p, &mut Diagnostics::default());
        let seg = tl.segments.iter().find(|s| s.frames > 0).unwrap();
        assert_eq!(seg.scene.sprites.iter().find(|s| s.name == "甲").unwrap().alpha, 100.0);
        assert_eq!(seg.scene.sprites.iter().find(|s| s.name == "乙").unwrap().alpha, 60.0);
    }

    #[test]
    fn separate_am_and_bb_transitions_match_echo_methods() {
        let mut p = project_of(
            "<set:am_method_default>:<black=12>\n\
             <set:bb_method_default>:<cross=20>\n\
             [KP]:第一句",
        );
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&p, &mut Diagnostics::default());
        let seg = tl.segments.iter().find(|s| s.line == 3 && s.frames > 0).unwrap();
        assert_eq!(seg.am_transition.method, "black");
        assert_eq!(seg.am_transition.frames, 12);
        assert_eq!(seg.am_transition.alpha_mode, "black");
        assert_eq!(seg.am_transition.cut, "both");
        assert_eq!(seg.bb_transition.method, "cross");
        assert_eq!(seg.bb_transition.frames, 20);
        assert_eq!(seg.bb_transition.alpha_mode, "cross");
        // 兼容旧消费点：transition 仍取两者中时长较大的方法
        assert_eq!(seg.transition.method, "cross");
        assert_eq!(seg.transition.frames, 20);

        // 行内方法通过 inline_method_apply 只作用于立绘，气泡保持默认 replace=0
        let mut p = project_of(
            "<set:inline_method_apply>:'animation'\n\
             [KP]<black=8>:第一句",
        );
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&p, &mut Diagnostics::default());
        let seg = tl.segments.iter().find(|s| s.line == 2 && s.frames > 0).unwrap();
        assert_eq!(seg.am_transition.method, "black");
        assert_eq!(seg.am_transition.frames, 8);
        assert_eq!(seg.bb_transition.method, "replace");
        assert_eq!(seg.bb_transition.frames, 0);
        assert_eq!(seg.transition.method, "black");
        assert_eq!(seg.transition.frames, 8);
    }

    #[test]
    fn placement_transition_is_deferred_to_following_timed_span() {
        let mut p = project_of(
            "<animation><black=10>:An\n\
             [KP]:第一句",
        );
        p.media = crate::media::parse_media_def(
            "An = Animation(filepath='@/a.png',pos=(0,0))\n\
             Bb = Bubble(filepath='empty',pos=(0,0))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&p, &mut Diagnostics::default());
        let anchor = tl.segments.iter().find(|s| s.line == 1).unwrap();
        let dialog = tl.segments.iter().find(|s| s.line == 2 && s.frames > 0).unwrap();
        // 放置行本身 0 帧：不额外占帧，后续定时画面从同一帧开始并承接常驻状态。
        assert_eq!(anchor.frames, 0);
        assert_eq!(dialog.start, anchor.start);
        assert!(anchor.scene.sprites.iter().any(|s| s.persistent && s.name == "An"));
        assert!(anchor.placement_am.is_empty());
        assert_eq!(anchor.transition.frames, 0);
        // Echo place_anime_execute：切换方法作用于放置行之后、下一次放置之前的定时区间。
        assert_eq!(dialog.placement_am.len(), 1);
        let pt = &dialog.placement_am[0];
        assert_eq!(pt.target, "An");
        assert_eq!(pt.slot, 0);
        assert_eq!(pt.start, stmt(&tl, 2).start);
        assert_eq!(pt.end, tl.total_frames);
        assert_eq!(pt.transition.method, "black");
        assert_eq!(pt.transition.frames, 10);
        assert!(dialog.scene.sprites.iter().any(|s| s.persistent && s.name == "An"));

        // 气泡放置同理，BbS 层独立携带 placement_bb 区间
        let mut pb = project_of(
            "<bubble><cross=10>:Bb(\"\",\"文本\")\n\
             [KP]:第一句",
        );
        pb.media = crate::media::parse_media_def(
            "Bb = Bubble(filepath='empty',pos=(0,0))\n",
        )
        .unwrap();
        pb.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&pb, &mut Diagnostics::default());
        let anchor = tl.segments.iter().find(|s| s.line == 1).unwrap();
        let dialog = tl.segments.iter().find(|s| s.line == 2 && s.frames > 0).unwrap();
        assert_eq!(anchor.frames, 0);
        assert_eq!(dialog.start, anchor.start);
        assert!(anchor.placement_bb.is_empty());
        assert_eq!(dialog.placement_bb.len(), 1);
        let pt = &dialog.placement_bb[0];
        assert_eq!(pt.target, "Bb");
        assert_eq!(pt.slot, 0);
        assert_eq!(pt.transition.method, "cross");
        assert_eq!(pt.transition.frames, 10);
        assert_eq!(pt.start, stmt(&tl, 2).start);
        assert_eq!(pt.end, tl.total_frames);
        assert!(dialog.scene.bubbles.iter().any(|b| b.persistent));

        // 后续定时区间短于 2*dur+1 → 按 Echo PAmMetDrop/PBbMetDrop 丢弃并告警
        let mut short = project_of(
            "<animation><black=10>:An\n\
             <wait>:5",
        );
        short.media = crate::media::parse_media_def(
            "An = Animation(filepath='@/a.png',pos=(0,0))",
        )
        .unwrap();
        let mut diag = Diagnostics::default();
        let tl = compile(&short, &mut diag);
        assert!(diag.warnings.iter().any(|w| w.code == "W_PAM_MET_DROP"));
        assert!(tl
            .segments
            .iter()
            .all(|s| s.placement_am.is_empty()));

        // 连续两次放置之间没有定时画面：前一个放置区间为空被丢弃，最后一个生效
        let mut twice = project_of(
            "<animation><black=10>:An\n\
             <animation><cross=10>:An2\n\
             [KP]:第一句",
        );
        twice.media = crate::media::parse_media_def(
            "An = Animation(filepath='@/a.png',pos=(0,0))\n\
             An2 = Animation(filepath='@/b.png',pos=(10,0))",
        )
        .unwrap();
        twice.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&twice, &mut Diagnostics::default());
        let dialog = tl.segments.iter().find(|s| s.line == 3 && s.frames > 0).unwrap();
        assert_eq!(dialog.placement_am.len(), 1);
        assert_eq!(dialog.placement_am[0].target, "An2");
        assert_eq!(dialog.placement_am[0].transition.method, "cross");
    }

    #[test]
    fn bubble_placement_does_not_insert_anchor_frame_before_dialog() {
        // 复现「切背景 + 放置气泡后，第 1 帧只有背景和地点框、没有对话框」的闪烁：
        // 放置行必须 0 帧，后续对白从同一帧开始，且同帧同时带常驻地点框与对话框。
        let mut p = project_of(
            "<background>:神宫
             <bubble>:地点(\"\",\"上午·北海庭院\")
             [柳在宽]:在将要出庭院的门下……",
        );
        p.media = crate::media::parse_media_def(
            "神宫 = Background(filepath='@/bg.png',pos=(0,0))
             正文 = Text(fontsize=30,line_limit=20)
             地点 = Bubble(filepath='@/loc.png',Main_Text=正文,pos=(1557,44),mt_pos=(68,4))
             对白 = Bubble(filepath='@/dlg.png',Main_Text=正文,pos=(203,682),mt_pos=(115,102))",
        )
        .unwrap();
        p.characters.rows[0]
            .fields
            .insert("Bubble".into(), "对白".into());

        let mut diag = Diagnostics::default();
        let tl = compile(&p, &mut diag);
        assert!(diag.errors.is_empty(), "{:?}", diag.errors);
        let bg = stmt(&tl, 1);
        let place = stmt(&tl, 2);
        let dialog = stmt(&tl, 3);
        assert_eq!((bg.frames, place.frames), (0, 0));
        assert_eq!(bg.start, 0);
        assert_eq!(place.start, 0);
        assert_eq!(dialog.start, 0, "对白应与放置行同帧开始，不能多等 1 帧");
        assert_eq!(tl.total_frames, dialog.frames);
        assert!(tl
            .segments
            .iter()
            .filter(|s| s.line == 2)
            .all(|s| s.frames == 0));

        let first = tl.segment_at(0).unwrap();
        assert_eq!(first.line, 3);
        assert_eq!(first.kind, "dialog");
        assert_eq!(
            first.dialogue.as_ref().map(|d| d.text.as_str()),
            Some("在将要出庭院的门下……")
        );
        assert!(first
            .scene
            .bubbles
            .iter()
            .any(|b| b.persistent && b.text == "上午·北海庭院"));
        assert!(first
            .scene
            .bubbles
            .iter()
            .any(|b| !b.persistent && b.text == "在将要出庭院的门下……"));
    }

    #[test]
    fn trailing_placement_keeps_preview_anchor_only_at_end() {
        // 被后续台词接住的放置行 0 帧；末尾没有后续画面的放置行保留 1 帧预览锚点。
        let mut p = project_of(
            "<bubble>:地点(\"\",\"夜\")
             [柳在宽]:第一句
             <bubble>:NA",
        );
        p.media = crate::media::parse_media_def(
            "正文 = Text(fontsize=30,line_limit=20)
             地点 = Bubble(filepath='@/loc.png',Main_Text=正文,pos=(0,0))",
        )
        .unwrap();
        let tl = compile(&p, &mut Diagnostics::default());
        let place_head = stmt(&tl, 1);
        let dialog = stmt(&tl, 2);
        let place_tail = stmt(&tl, 3);
        assert_eq!(place_head.frames, 0);
        assert_eq!(dialog.start, 0, "开头放置行不能拖后第一句");
        assert_eq!(place_tail.frames, 1);
        assert_eq!(place_tail.start, dialog.end);
        assert_eq!(tl.total_frames, dialog.end + 1);
        let tail = tl.segment_at(place_tail.start).unwrap();
        assert_eq!(tail.line, 3);
        assert!(tail.scene.bubbles.is_empty(), "末尾 <bubble>:NA 仍可在预览中看到清空结果");
    }

    #[test]
    fn chat_window_only_script_keeps_selectable_anchor_frames() {
        // 只有聊天窗放置、没有任何台词的剧本仍要有可定位的画面（无头 frame 接口依赖）。
        let p = chat_project(
            "<bubble>:左窗(\"甲#主持\",\"第一句\")
             <bubble>:左窗(\"乙#乙角色\",\"第二句\")",
        );
        let tl = compile(&p, &mut Diagnostics::default());
        assert_eq!(tl.total_frames, 2);
        let first = tl.segment_at(0).unwrap();
        assert_eq!(first.line, 1);
        assert_eq!(
            first
                .scene
                .bubbles
                .iter()
                .find(|b| b.chat_history.is_some())
                .unwrap()
                .chat_history,
            Some(0)
        );
        let second = tl.segment_at(1).unwrap();
        assert_eq!(second.line, 2);
        assert_eq!(tl.chat_windows.len(), 2);
        assert_eq!(tl.chat_windows[1].messages.len(), 2);
    }

    #[test]
    fn cross_transitions_follow_echo_check_and_markers() {
        let mut p = project_of("[KP]<cross=10>:第一句\n[KP]<cross=10>:第二句");
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&p, &mut Diagnostics::default());
        let seg1 = tl.segments.iter().find(|s| s.line == 1 && s.frames > 0).unwrap();
        let seg2 = tl.segments.iter().find(|s| s.line == 2 && s.frames > 0).unwrap();
        assert_eq!(seg1.end, seg2.start);
        let center = seg2.start;
        for (seg, role, partner) in [
            (seg1, "from", seg2.index),
            (seg2, "to", seg1.index),
        ] {
            let am = seg.am_cross.as_ref().expect("Am cross");
            assert_eq!(am.role, role);
            assert_eq!(am.center, center);
            assert_eq!(am.frames, 10);
            assert_eq!(am.start, center - 10);
            assert_eq!(am.end, center + 10);
            assert_eq!(am.partner, partner);
            assert_eq!(am.transition.method, "cross");
            assert_eq!(am.marker_at(center - 1), "->");
            assert_eq!(am.marker_at(center), "<-");
            let bb = seg.bb_cross.as_ref().expect("Bb cross");
            assert_eq!(bb.role, role);
            assert_eq!(bb.center, center);
            assert_eq!(bb.frames, 10);
        }

        for script in [
            // 前句切入无切出（cut=in）不能交叉
            "[KP]<cross_in=10>:第一句\n[KP]<cross=10>:第二句",
            // 后句不是 cross alpha
            "[KP]<cross=10>:第一句\n[KP]<black=10>:第二句",
            // 时长不同
            "[KP]<cross=10>:第一句\n[KP]<cross=12>:第二句",
            // 中间夹了占时间的等待，不再相邻
            "[KP]<cross=10>:第一句\n<wait>:5\n[KP]<cross=10>:第二句",
        ] {
            let mut p = project_of(script);
            p.characters = crate::media::parse_char_table_tsv(
                "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
                 KP\tdefault\tNA\tNA\tNA\t0\t0",
            )
            .unwrap();
            let tl = compile(&p, &mut Diagnostics::default());
            assert!(
                tl.segments.iter().all(|s| s.am_cross.is_none() && s.bb_cross.is_none()),
                "不应交叉: {script}"
            );
        }
    }

    #[test]
    fn bgm_queue_defers_to_next_timed_sections() {
        let mut p = project_of(
            "<BGM>:A\n\
             <BGM>:B\n\
             <animation>:An\n\
             [KP]:第一句\n\
             [KP]:第二句\n\
             <BGM>:stop\n\
             <wait>:4\n\
             <BGM>:C",
        );
        p.media = crate::media::parse_media_def(
            "An = Animation(filepath='@/a.png',pos=(0,0))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&p, &mut Diagnostics::default());
        let anchor = tl.segments.iter().find(|s| s.line == 3).unwrap();
        let d1 = tl.segments.iter().find(|s| s.line == 4 && s.frames > 0).unwrap();
        let d2 = tl.segments.iter().find(|s| s.line == 5 && s.frames > 0).unwrap();
        let wait = tl.segments.iter().find(|s| s.line == 7 && s.frames > 0).unwrap();
        // 放置锚点不消费 BGM 队列；第一段定时画面拿到队列头部 A，下一段拿 B
        assert_eq!(anchor.scene.music, None);
        assert_eq!(d1.scene.music.as_deref(), Some("A"));
        assert_eq!(d2.scene.music.as_deref(), Some("B"));
        assert_eq!(wait.scene.music, None, "排队 stop 在下一个定时段停止");
        // 末尾的 <BGM>:C 之后没有定时画面，不生效
        assert!(tl.segments.iter().all(|s| s.scene.music.as_deref() != Some("C")));

        let bgm: Vec<&AudioEvent> = tl.audio.iter().filter(|e| e.kind == "bgm").collect();
        assert_eq!(
            bgm.iter().map(|e| (e.name.as_str(), e.frame)).collect::<Vec<_>>(),
            vec![
                ("A", d1.start),
                ("B", d2.start),
                ("stop", wait.start),
            ]
        );
        assert!(bgm.iter().all(|e| e.delay == 0 && !e.voice));
        assert!(d1.audio.iter().any(|e| e.kind == "bgm" && e.name == "A"));
    }

    #[test]
    fn audio_events_carry_echo_delay_and_voice_classification() {
        let mut p = project_of("[KP]:测试{音;5}{'@/voice/v.wav';*1.5}");
        p.media = crate::media::parse_media_def(
            "音 = Audio(filepath='@/se.wav')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&p, &mut Diagnostics::default());
        let seg = tl.segments.iter().find(|s| s.line == 1 && s.frames > 0).unwrap();
        // 星标 1.5s：20 + ceil(1.5*30) = 65 帧
        assert_eq!(seg.frames, 65);
        assert_eq!(seg.audio.len(), 2);
        let se = &seg.audio[0];
        assert_eq!(se.kind, "se");
        assert!(!se.voice);
        assert_eq!(se.delay, 5);
        assert_eq!(se.frame, seg.stmt_start + 5);
        assert_eq!(se.asterisk, None);
        let voice = &seg.audio[1];
        assert_eq!(voice.kind, "voice");
        assert!(voice.voice);
        assert_eq!(voice.asterisk, Some(1.5));
        // Echo：星标对白延迟 int(asterisk_pause/2)=10，而不是原文里的 0
        assert_eq!(voice.delay, 10);
        assert_eq!(voice.frame, seg.stmt_start + 10);
        assert_eq!(tl.audio.len(), 2);
        assert_eq!(tl.audio[0].frame, 5);
        assert_eq!(tl.audio[1].frame, 10);

        // 普通音效延迟超过小节长度时按 min(delay, duration-1) 截断
        let mut clamp = project_of("[KP]:测试{音;999}");
        clamp.media = crate::media::parse_media_def(
            "音 = Audio(filepath='@/se.wav')",
        )
        .unwrap();
        clamp.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tNA\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&clamp, &mut Diagnostics::default());
        let seg = tl.segments.iter().find(|s| s.line == 1 && s.frames > 0).unwrap();
        assert_eq!(seg.audio.len(), 1);
        assert_eq!(seg.audio[0].delay, seg.frames - 1);
        assert_eq!(seg.audio[0].frame, seg.stmt_start + seg.frames - 1);

        // Sprite 口型延迟与音频事件使用同一 asterisk_pause/2
        let mut spr = project_of("<set:asterisk_pause>:40\n[KP]:测试{'@/voice/v.wav';*1}");
        spr.media = crate::media::parse_media_def(
            "Spr = Sprite(filepath='@/sp/kp.png',eyepath='@/sp/eye.png',mouthpath='@/sp/mouth.png',pos=(0,0))",
        )
        .unwrap();
        spr.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tSpr\tNA\tNA\t0\t0",
        )
        .unwrap();
        let tl = compile(&spr, &mut Diagnostics::default());
        let seg = tl.segments.iter().find(|s| s.line == 2 && s.frames > 0).unwrap();
        let sp = seg.scene.sprites.iter().find(|s| s.name == "KP").unwrap();
        let meta = sp.sprite_meta.as_ref().unwrap();
        assert_eq!(meta.voice_delay, 20);
        let voice = seg.audio.iter().find(|e| e.voice).unwrap();
        assert_eq!(voice.delay, 20);
        assert_eq!(voice.asterisk, Some(1.0));
    }

    #[test]
    fn echo_hp_label_and_chat_defaults_match_source() {
        let mut p = project_of("[甲]:测试");
        p.media = crate::media::parse_media_def(
            "血 = HPLabel()\n\
             泡 = Bubble(filepath='empty',Main_Text=血,pos=(0,0))\n\
             正文 = Text(fontsize=40)\n\
             窗 = ChatWindow(sub_key=['白'],sub_Bubble=[$泡2],pos=(0,0),sub_pos=(10,20),sub_end=(210,820))\n\
             泡2 = DynamicBubble(pos=(0,0),mt_pos=(10,10),ht_pos=(10,10))",
        )
        .unwrap();
        let hp = crate::layout::hp_label_style(&p.media[0]);
        assert_eq!(hp.fg_path, "./assets/heart.png");
        assert_eq!(hp.bg_path, "./assets/heart_shape.png");
        assert_eq!(hp.color, "#000000");
        let g = crate::layout::bubble_geom(&p, "泡", "", "测", "");
        assert_eq!(g.line_limit, 10, "HPLabel 固定 line_limit=10");
        let cw = crate::layout::chat_window_geom(&p, "窗").unwrap();
        assert_eq!(cw.sub_distance, 50.0, "ChatWindow 默认 sub_distance=50");
    }

    #[test]
    fn explicit_hold_gives_background_and_music_a_timed_clip() {
        let src = [
            "<at>:duration=90",
            "<background>:bg_demo",
            "<at>:duration=90",
            "<BGM>:bgm_demo",
            "[柳在宽]:测试",
        ].join("\n");
        let (tl, _) = build(&src);
        let bg = tl.segments.iter().find(|s| s.line == 2).unwrap();
        assert_eq!(bg.frames, 90);
        let music = tl.segments.iter().find(|s| s.line == 4).unwrap();
        assert_eq!(music.frames, 90);
        assert!(tl.total_frames >= 180 + 2);
    }

    #[test]
    fn bgm_fade_effect_compiles_to_timed_audio_cue() {
        let (tl, warnings) = build("<BGM>:A
<fx:fx.bgm.fade>:time=(0,30),mode=in
[柳在宽]:你好。");
        assert!(warnings.is_empty(), "warnings: {warnings:?}");
        let cue = tl
            .cues
            .iter()
            .find(|c| c.id == "fx.bgm.fade")
            .expect("背景音乐淡入淡出 cue");
        assert_eq!(cue.kind, "fx");
        assert_eq!(cue.start, 0);
        assert_eq!(cue.frames, 30);
        assert_eq!(cue.params.get("mode").map(String::as_str), Some("in"));
        let bgm: Vec<&crate::model::AudioEvent> = tl
            .audio
            .iter()
            .filter(|e| e.kind == "bgm")
            .collect();
        assert_eq!(bgm.len(), 1);
        assert_eq!(bgm[0].name, "A");
        assert_eq!(bgm[0].frame, 0);
    }

    /// 演出台「结尾还原」写出的复位行：每一组都要把画面真正还原到加演出之前，并且复位本身不占剧情时间。
    #[test]
    fn restore_at_end_lines_return_the_picture_to_before() {
        // 镜头：推近结束那一刻复位，镜头回到默认，后面的台词不被复位推迟
        let (tl, _) = build("[KP]:第一句\n<fx:camera.push>:time=(0,20),amount=(1.3,1.3)\n<fx:camera.reset>:time=(20,21)\n[KP]:第二句");
        assert_eq!(stmt(&tl, 4).start, stmt(&tl, 2).end);
        assert!(!stmt(&tl, 3).advances, "复位镜头不占剧情时间");
        let seg = tl.segment_at(stmt(&tl, 4).start).unwrap();
        assert!(seg.scene.camera.push <= 1.0 + 1e-9, "推近结束后应复位：{}", seg.scene.camera.push);

        // 这一句之前镜头就已经推近 + 平移：写回原值，而不是一律复位
        let (tl, _) = build(concat!(
            "<fx:camera.push>:time=(0,10),amount=(1.1,1.1)\n",
            "<fx:camera.pan>:time=(0,0),x=(40,40),y=(0,0)\n",
            "[柳在宽]:第一句\n",
            "<fx:camera.push>:time=(0,20),amount=(1.3,1.3)\n",
            "<fx:camera.push>:time=(20,21),amount=(1.1,1.1)\n",
            "<fx:camera.pan>:time=(20,21),x=(40,40),y=(0,0)\n",
            "[柳在宽]:第二句\n"
        ));
        let seg = tl.segment_at(stmt(&tl, 7).start).unwrap();
        assert!((seg.scene.camera.push - 1.1).abs() < 1e-9, "推近应写回 1.1：{}", seg.scene.camera.push);
        assert!((seg.scene.camera.pan_x - 40.0).abs() < 1e-9, "平移应写回 40：{}", seg.scene.camera.pan_x);
        assert_eq!(stmt(&tl, 7).start, stmt(&tl, 4).end, "写回镜头的两行不占剧情时间");

        // 滤镜 / 聚光蒙层：一直生效的演出放在台词前面（这一句期间生效），复位行跟在台词后面，强度 / 半径写回之前的值
        let (tl, _) = build(concat!(
            "<fx:fx.blur>:amount=(0.2,0.2)\n",
            "<fx:fx.bars>:size=(120,120)\n",
            "<fx:fx.mask>:radius=(420,420)\n",
            "<fx:fx.grade>:grade=cold\n",
            "[柳在宽]:第零句\n",
            "<fx:fx.blur>:amount=(0.6,0.6)\n",
            "<fx:fx.mask>:radius=(300,300)\n",
            "[柳在宽]:第一句\n",
            "<fx:fx.blur>:amount=(0.2,0.2)\n",
            "<fx:fx.mask>:radius=(420,420)\n",
            "[柳在宽]:第二句\n"
        ));
        let mid = tl.segment_at(stmt(&tl, 8).start).unwrap();
        assert!((mid.scene.lens.blur - 0.6).abs() < 1e-9, "演出期间滤镜 0.6：{}", mid.scene.lens.blur);
        assert!((mid.scene.lens.mask_r - 300.0).abs() < 1e-9, "演出期间蒙层半径 300：{}", mid.scene.lens.mask_r);
        assert_eq!(stmt(&tl, 11).start, stmt(&tl, 8).end, "复位行不占剧情时间");
        let end = tl.segment_at(stmt(&tl, 11).start).unwrap();
        assert!((end.scene.lens.blur - 0.2).abs() < 1e-9, "滤镜应写回 0.2：{}", end.scene.lens.blur);
        assert!((end.scene.lens.mask_r - 420.0).abs() < 1e-9 && end.scene.lens.mask > 0.9, "蒙层应写回原半径");
        assert!((end.scene.lens.bars - 120.0).abs() < 1e-9, "没动过的滤镜不受影响");

        // 氛围 = 一整套滤镜：关掉（amount=0）会把模糊 / 泛光 / 暗角一并清零、色调仍留在这套氛围上，
        // 所以复位要先关氛围，再把演出前开着的滤镜逐项写回（压暗写回时除掉内核乘的 0.9）
        let (tl, _) = build(concat!(
            "<fx:fx.blur>:amount=(0.2,0.2)\n",
            "<fx:fx.bars>:size=(120,120)\n",
            "<fx:fx.vignette>:amount=(0.3,0.3)\n",
            "<fx:fx.dim>:amount=(0.5,0.5)\n",
            "<fx:fx.grade>:grade=cold\n",
            "[柳在宽]:第零句\n",
            "<fx:fx.memory>:amount=(1,1)\n",
            "[柳在宽]:第一句\n",
            "<fx:fx.memory>:amount=(0,0)\n",
            "<fx:fx.blur>:amount=(0.2,0.2)\n",
            "<fx:fx.bars>:size=(120,120)\n",
            "<fx:fx.vignette>:amount=(0.3,0.3)\n",
            "<fx:fx.dim>:amount=(0.5,0.5)\n",
            "<fx:fx.grade>:grade=cold\n",
            "[柳在宽]:第二句\n"
        ));
        let before = tl.segment_at(stmt(&tl, 6).start).unwrap();
        let mid = tl.segment_at(stmt(&tl, 8).start).unwrap();
        assert!((mid.scene.lens.blur - 0.16).abs() < 1e-9, "氛围期间模糊 0.16：{}", mid.scene.lens.blur);
        assert!((mid.scene.vignette - 0.5).abs() < 1e-9 && mid.scene.grade == "warm", "氛围期间暗角 0.5 + 暖色调");
        assert_eq!(stmt(&tl, 15).start, stmt(&tl, 8).end, "复位行不占剧情时间");
        let end = tl.segment_at(stmt(&tl, 15).start).unwrap();
        assert!((end.scene.lens.blur - 0.2).abs() < 1e-9, "只关氛围会把模糊清零，要写回 0.2：{}", end.scene.lens.blur);
        assert!((end.scene.lens.bloom - before.scene.lens.bloom).abs() < 1e-9 && end.scene.lens.mono.abs() < 1e-9, "氛围带的泛光 / 黑白应撤掉");
        assert!((end.scene.vignette - 0.3).abs() < 1e-9, "暗角应写回 0.3：{}", end.scene.vignette);
        assert!((end.scene.dim - 0.45).abs() < 1e-9, "压暗应写回 0.45：{}", end.scene.dim);
        assert!((end.scene.lens.bars - 120.0).abs() < 1e-9, "黑边不受影响");
        assert_eq!(end.scene.grade, "cold", "氛围顺手定色调，还原时写回之前的色调");

        // 半径写到 0 = 关掉聚光蒙层（蒙层没有 amount 参数）
        let (tl, _) = build("<fx:fx.mask>:radius=(420,420)\n[柳在宽]:第一句\n<fx:fx.mask>:radius=(0,0)\n[柳在宽]:第二句");
        let seg = tl.segment_at(stmt(&tl, 4).start).unwrap();
        assert!(seg.scene.lens.mask.abs() < 1e-9, "radius=0 应关掉蒙层：{}", seg.scene.lens.mask);

        // 手持晃动、粒子：这一句结束时停掉
        let (tl, _) = build("<fx:camera.handheld>:strength=(4,4)\n<fx:particle.sakura>:time=(0,0)\n[柳在宽]:第一句\n<fx:camera.handheld>:strength=(0,0)\n<fx:particle.stop>:\n[柳在宽]:第二句");
        let seg = tl.segment_at(stmt(&tl, 6).start).unwrap();
        assert!(seg.scene.camera.handheld.abs() < 1e-9);
        let stop_at = stmt(&tl, 5).start;
        assert_eq!(stmt(&tl, 6).start, stmt(&tl, 3).end, "停掉晃动 / 粒子不占剧情时间");
        assert!(tl.cues.iter().filter(|c| c.id == "particle.sakura").all(|c| c.start + c.frames == stop_at));

        // 幕布：合上之后接着打开，两句台词之间不被幕布挡住
        let (tl, _) = build("[柳在宽]:第一句\n<fx:curtain.close>:time=(0,10)\n<fx:curtain.open>:time=(0,12)\n[柳在宽]:第二句");
        assert_eq!(stmt(&tl, 4).start, stmt(&tl, 3).end);
    }

    #[test]
    fn background_transition_skips_zero_frame_statements_for_trans_from() {
        // 0 帧注释 / set / BGM 紧邻 <background> 之前时，prev_real 仍须指向前一段真实画面，避免闪帧或丢失出发画面。
        let (tl, _) = build(
            "<background>:white\n\
             [柳在宽]:第一句\n\
             # 一条 0 帧注释\n\
             <set:secondary_alpha>:70\n\
             <fx:trans.fadeblack>:time=(0,20)\n\
             <background>:black\n\
             [柳在宽]:第二句\n",
        );
        let first_real = tl.segments.iter().find(|s| s.line == 2 && s.frames > 0).unwrap();
        let bg_seg = tl.segments.iter().find(|s| s.line == 6 && s.frames > 0).unwrap();
        assert_eq!(bg_seg.transition.effect, "fadeblack");
        assert_eq!(bg_seg.trans_from, Some(first_real.index));
    }
