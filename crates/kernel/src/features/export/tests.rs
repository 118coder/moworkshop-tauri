//! 导出模块回归测试（从 `export.rs` 移出的原有测试集）。

    use super::*;
    use crate::error::Diagnostics;
    use std::collections::BTreeMap;

    fn project_of(rgl: &str) -> Project {
        Project {
            meta: ProjectMeta::default(),
            config: Config::default(),
            media: vec![],
            characters: CharacterTable::default(),
            script: crate::syntax::parse_rgl(rgl).unwrap(),
            source: ProjectSource::default(),
            overrides: Overrides::default(),
            portraits: BTreeMap::new(),
        }
    }

    #[test]
    fn echo_export_comments_every_line_echo_does_not_know() {
        let src = "[KP]:你好\n<fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n<fx:particle.sakura>:time=(0,0)\n@say KP: 你好\n<wait>:10\n这行谁都不认";
        let p = project_of(src);
        let out = export_echo_safe_rgl(&p);
        let lines: Vec<&str> = out.lines().collect();
        assert!(lines[0].starts_with("# 由摸工坊导出"));
        assert_eq!(lines[1], "[KP]:你好", "回声工坊认得的行原样保留");
        assert_eq!(lines[2], "# [摸工坊扩展] <fx:camera.push>:time=(0,30),amount=(1.2,1.2)");
        assert_eq!(lines[3], "# [摸工坊扩展] <fx:particle.sakura>:time=(0,0)");
        // 语法糖展开成回声工坊认得的标准写法，不再丢功能
        assert_eq!(lines[4], "[KP]:你好", "语法糖展开成回声工坊认得的标准写法");
        assert_eq!(lines[5], "<wait>:10");
        assert_eq!(lines[6], "# [摸工坊扩展] 这行谁都不认");
        // 导出的每一行回声工坊都认得（不再是 Exception）
        let (stmts, _) = crate::syntax::parse_rgl_with_diags(&out);
        assert!(stmts.iter().all(echo_ok), "导出里还有回声工坊不认的行");
    }

    #[test]
    fn script_line_settings_roundtrip_and_drift_guard() {
        let mut doc = crate::project::sample_doc();
        doc.rgl =
            "[KP]:出发\r\n<fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n# [摸工坊行演出 v1] 作者原注".into();
        doc.overrides.lines.clear();
        doc.overrides.lines.insert(
            "1".into(),
            LineOverride {
                id: Some("stable".into()),
                fade: Some(LineFadeSpec {
                    frames: 9,
                    ..Default::default()
                }),
                ..Default::default()
            },
        );
        doc.overrides.markers = vec![TimelineMarker {
            id: "mk-1".into(),
            frame: 42,
            name: "开场".into(),
            color: "#e8b55b".into(),
        }];
        for echo in [true, false] {
            let text = export_doc_script(&doc, echo);
            let (back, n, ov) = restore_doc_script(&text).unwrap();
            assert_eq!(back, doc.rgl);
            assert_eq!(restore_doc_script(&format!("{text}\n")).unwrap().0, doc.rgl);
            assert_eq!(n, usize::from(echo));
            let restored = ov.unwrap();
            assert_eq!(restored.lines, doc.overrides.lines);
            assert_eq!(restored.markers, doc.overrides.markers);
            assert!(restore_doc_script(&text.replace("出发", "另一句")).is_err());
            assert!(restore_doc_script(&text.replacen("v1]", "v3]", 1)).is_err());
        }
    }

    #[test]
    fn editor_text_survives_multiple_round_trips() {
        let src = "#s 秋\n[KP]:出发\n  <fx:video.bg>:time=(0,0),src=@video/file.mp4\n# [摸工坊扩展] 作者的话\n# 由摸工坊导出（备注）\n<at>:time=(0,0),track=2\n\n";
        for echo in [true, false] {
            let exported = export_script_text(src, echo);
            let (back, count) = restore_rgl(&exported);
            assert_eq!(back, src);
            assert_eq!(count, if echo { 2 } else { 0 });
            assert_eq!(restore_rgl(&export_script_text(&back, echo)).0, src);
        }
    }

    #[test]
    fn template_and_mixed_windows_line_endings_round_trip() {
        let src = "#s 冬夜\r\n<compose>:name=对碰,time=(0,150),data={\"版本\":1,\"图层\":[]}\r\n[KP]:落幕\n# [摸工坊原注] 测试\r\n#e\r\n";
        for echo in [true, false] {
            let out = export_script_text(src, echo);
            assert_eq!(out.contains("# [摸工坊扩展] <compose>"), echo);
            assert_eq!(restore_rgl(&out).0, src);
        }
    }

    #[test]
    fn restore_brings_the_original_lines_back() {
        let marked = "# 由摸工坊导出（回声工坊兼容：……）\n[KP]:你好\n# [摸工坊扩展] <fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n# 普通注释\n  # [摸工坊扩展]<fx:weather.snow>:amount=(1,1)\r\n";
        let (back, n) = restore_rgl(marked);
        assert_eq!(n, 2);
        assert_eq!(
            back,
            "[KP]:你好\n<fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n# 普通注释\n<fx:weather.snow>:amount=(1,1)\n"
        );
        // 没有标记的文本进出不变
        let plain = "[KP]:一\n# 注释\n<wait>:5\n";
        assert_eq!(restore_rgl(plain), (plain.to_string(), 0));
    }

    #[test]
    fn echo_export_round_trips_losslessly() {
        let src = "#s 第一章\n[KP]:第一句\n<fx:camera.push>:time=(0,30),amount=(1.2,1.2)\n<at>:time=(10,10)\n<fx:fx.shockwave>:time=(0,12)\n<fx:particle.sakura>:time=(0,0)\n<fx:curtain.closeopen>:time=(0,24),mode=eye\n<fx:trans.iris>:time=(0,30)\n<fx:video.bg>:time=(0,0),src=@/video/op.mp4\n<perf>:start,name=雨夜\n[柳在宽]:一起走\n<perf>:end\n[KP]:第二句\n";
        let p = project_of(src);
        let (back, n) = restore_rgl(&export_echo_safe_rgl(&p));
        assert_eq!(n, 9);
        assert_eq!(back, src, "回声工坊剧本重新导入后应与原剧本一字不差");
        // 「兼容模式」的 rgl 导出就是回声工坊剧本
        assert_eq!(export_rgl(&p, true), export_echo_safe_rgl(&p));
        // 普通剧本导出保留全部扩展指令，不加注释
        let native = export_rgl(&p, false);
        assert!(native.contains("<fx:particle.sakura>:time=(0,0)"));
        assert!(!native.contains("[摸工坊扩展]"));
    }

    #[test]
    fn srt_lists_each_line_once_even_when_effects_overlap_it() {
        let p = project_of("[KP]:第一句\n<at>:time=(10,10)\n<fx:fx.shockwave>:time=(0,20)\n[KP]:第二句\n");
        let mut d = Diagnostics::default();
        let tl = crate::timeline::compile(&p, &mut d);
        let srt = export_srt(&tl);
        assert_eq!(
            srt.matches("-->").count(),
            2,
            "两句台词只出两条字幕：\n{}",
            srt
        );
        assert_eq!(export_transcript_csv(&tl).lines().count(), 3);
        let first = tl
            .segments
            .iter()
            .find(|seg| seg.dialogue.is_some())
            .unwrap();
        assert!(srt.contains(&format!("--> {}\n第一句", stamp(first.stmt_end, tl.fps))));
    }

    #[test]
    fn premiere_xml_multi_track_and_force_split() {
        let mut p = project_of(
            "#s 第一章\n<background>:BG_Street\n[KP]:第一句{'@/voice/v1.wav';*20}\n[KP]:第二句\n",
        );
        p.source.root = Some("C:\\Workshop\\Proj".into());
        p.media = crate::media::parse_media_def(
            "BG_Street = Background(filepath='@/bg/street.png',pos=(0,0))\n\
             CurvePath = BezierCurve(pos=(100,200),anchor=[(700,400)],control_left=[(50,-40)],control_right=[(-50,-40)],frame_point=[10],speed_formula='linear')\n\
             SprA = Sprite(filepath='@/sp/a.png',pos=CurvePath)\n\
             BbMain = DynamicBubble(filepath='@/bb/dyn.png',pos=(100,800),mt_pos=(50,50),mt_end=(250,150),fill_mode='collage',fit_axis='vertical')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             KP\tdefault\tSprA\tBbMain\t\t0\t0",
        )
        .unwrap();
        let mut d = Diagnostics::default();
        let tl = crate::timeline::compile(&p, &mut d);
        let merged = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);
        assert!(merged.contains("<xmeml version=\"4\">"));
        assert!(merged.contains("<name>trpg_generator_xml</name>"));
        assert!(merged.contains("file://localhost/C%3a/Workshop/Proj/bg/street.png"));
        assert!(merged.contains("MZ.TrackTargeted=\"True\""));
        assert!(merged.contains("<effectid>basic</effectid>"));
        assert!(merged.contains("<keyframe>"));
        assert!(merged.contains("Voice_clip"));

        let split = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), true);
        assert!(split.matches("BG_clip_").count() >= merged.matches("BG_clip_").count());
        assert!(split.matches("Bb_").count() > 2);

        // 轨道的先后顺序跟随回声工坊 config.zorder：气泡在下时气泡轨应先于立绘轨。
        let mut behind = p.clone();
        behind.config.zorder = vec![
            "BG2".into(),
            "BG1".into(),
            "Bb".into(),
            "BbS".into(),
            "Am1".into(),
            "Am2".into(),
            "Am3".into(),
            "AmS".into(),
        ];
        let reordered = export_premiere_xml_with_options(&behind, &tl, None, false);
        let bb = reordered.find("Bb_tx_").expect("气泡文字轨");
        let am = reordered.find("AM_clip_").expect("立绘轨");
        assert!(bb < am, "气泡轨应排在立绘轨之前");
    }

    #[test]
    fn premiere_xml_emits_ten_characters_and_eight_persistent_tracks() {
        let names = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
        let mut rgl = String::new();
        for i in 1..=8 {
            rgl.push_str(&format!("<animation>:S{i}\n"));
        }
        for i in 1..=8 {
            rgl.push_str(&format!("<bubble>:B{i}(\"\",\"\")\n"));
        }
        rgl.push_str(&format!("[{}]:十人同屏\n", names.join(",")));
        let mut p = project_of(&rgl);
        let mut media = String::new();
        let mut chars =
            String::from("Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n");
        for (i, name) in names.iter().enumerate() {
            media.push_str(&format!(
                "A{name} = Animation(filepath='@/a{i}.png',pos=({},0))\n",
                i * 100
            ));
            chars.push_str(&format!("{name}\tdefault\tA{name}\tNA\tNA\t0\t0\n"));
        }
        for i in 1..=8 {
            media.push_str(&format!(
                "S{i} = Animation(filepath='@/s{i}.png',pos=({},0))\n\
                 B{i} = Bubble(filepath='@/b{i}.png',pos=({},100))",
                i * 50,
                i * 20
            ));
            if i < 8 {
                media.push('\n');
            }
        }
        p.media = crate::media::parse_media_def(&media).unwrap();
        p.characters = crate::media::parse_char_table_tsv(&chars).unwrap();
        let mut d = Diagnostics::default();
        let tl = crate::timeline::compile(&p, &mut d);
        assert!(d.errors.is_empty(), "{:?}", d.errors);
        let xml = export_premiere_xml_with_options(&p, &tl, None, false);
        let video_tracks = xml.matches("<track TL.SQTrackShy=\"0\"").count();
        assert_eq!(
            video_tracks, 34,
            "10 条 Am 轨 + 8 条 AmS 轨 + 8 个 BbS 槽位各底图/文字 2 轨"
        );
        for needle in [
            "AmS1_clip_",
            "AmS8_clip_",
            "BbS1_clip_",
            "BbS8_clip_",
        ] {
            assert!(xml.contains(needle), "缺少扩展轨片段：{needle}");
        }
        // 默认 zorder 里 Am10 在 Am1 之前发出（从下到上）。
        let deepest = xml.find("<name>癸</name>").expect("第 10 个角色片段");
        let top = xml.find("<name>甲</name>").expect("第 1 个角色片段");
        assert!(deepest < top, "默认 zorder 下 Am10 应先于 Am1 发出");
        let ams1 = xml.find("AmS1_clip_").unwrap();
        let ams8 = xml.find("AmS8_clip_").unwrap();
        assert!(ams1 < ams8, "AmS1…AmS8 按槽位顺序发轨");
    }

    fn clip_block<'a>(xml: &'a str, needle: &str) -> &'a str {
        xml.split("<clipitem ")
            .skip(1)
            .find_map(|part| {
                let block = part.split("</clipitem>").next().unwrap_or(part);
                block.contains(needle).then_some(block)
            })
            .unwrap_or_else(|| panic!("找不到包含 {needle} 的 clipitem"))
    }

    fn temp_media_root(tag: &str) -> std::path::PathBuf {
        let mut dir = std::env::temp_dir();
        dir.push(format!("mw-export-{}-{}", std::process::id(), tag));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn png_header(w: u32, h: u32) -> Vec<u8> {
        let mut v = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        v.extend_from_slice(&13u32.to_be_bytes());
        v.extend_from_slice(b"IHDR");
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0]);
        v
    }

    fn wav_header(seconds: f64) -> Vec<u8> {
        let rate = 48_000u32;
        let channels = 2u16;
        let bits = 16u16;
        let byte_rate = rate * u32::from(channels) * u32::from(bits / 8);
        let data_len = (byte_rate as f64 * seconds) as u32;
        let mut v = Vec::new();
        v.extend_from_slice(b"RIFF");
        v.extend_from_slice(&(36 + data_len).to_le_bytes());
        v.extend_from_slice(b"WAVE");
        v.extend_from_slice(b"fmt ");
        v.extend_from_slice(&16u32.to_le_bytes());
        v.extend_from_slice(&1u16.to_le_bytes());
        v.extend_from_slice(&channels.to_le_bytes());
        v.extend_from_slice(&rate.to_le_bytes());
        v.extend_from_slice(&byte_rate.to_le_bytes());
        v.extend_from_slice(&(channels * bits / 8).to_le_bytes());
        v.extend_from_slice(&bits.to_le_bytes());
        v.extend_from_slice(b"data");
        v.extend_from_slice(&data_len.to_le_bytes());
        v
    }

    #[test]
    fn premiere_xml_uses_background_position_scale_and_dimensions() {
        let root = temp_media_root("bg");
        std::fs::write(root.join("bg.png"), png_header(800, 600)).unwrap();
        let mut p = project_of("<background>:BG\n<wait>:10\n");
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "BG = Background(filepath='@/bg.png',pos=(120,40),scale=0.5,label_color='Lavender')",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);
        assert_eq!(xml.matches("BG_clip_").count(), 1);
        let block = clip_block(&xml, "<name>BG</name>");
        assert!(block.contains("<width>800</width><height>600</height>"), "{block}");
        assert!(block.contains("<value>50.00</value>"), "{block}");
        assert!(
            block.contains("<horiz>-0.80000</horiz><vert>-0.58333</vert>"),
            "背景中心应按 pos/scale/原图尺寸换算：{block}"
        );
    }

    #[test]
    fn premiere_xml_sprite_geometry_anchor_and_curve_keyframes() {
        let root = temp_media_root("sprite");
        std::fs::write(root.join("a.png"), png_header(1000, 800)).unwrap();
        std::fs::write(root.join("b.png"), png_header(500, 1000)).unwrap();
        let mut p = project_of("<animation>:Persp\n[A]:站姿\n[B]:移动\n");
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "Persp = Animation(filepath='@/a.png',pos=(100,50),scale=0.5,label_color='Lavender')\n\
             AAnim = Animation(filepath='@/b.png',pos=(960,1080),height=1000,scale=1.0,anchor='bottom')\n\
             Curve = BezierCurve(pos=(0,0),anchor=[(100,0)],control_left=[(0,0)],control_right=[(0,0)],frame_point=[2],speed_formula='linear')\n\
             BAnim = Animation(filepath='@/a.png',pos=$Curve,scale=0.5)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tAAnim\tNA\t\t0\t0\n\
             B\tdefault\tBAnim\tNA\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);

        // natural（回声语义）：原图像素 × scale，左上角定位；anchor 字段默认 bottom 不应改变 origin。
        let persp = clip_block(&xml, "<name>Persp</name>");
        assert!(persp.contains("<width>1000</width><height>800</height>"), "{persp}");
        assert!(persp.contains("<value>50.00</value>"), "{persp}");
        assert!(
            persp.contains("<horiz>-0.61000</horiz><vert>-0.36250</vert>"),
            "natural 立绘应按左上角定位：{persp}"
        );

        // height（摸工坊内置素材语义）：1000px 高归一化，底部中心锚点。
        let actor = clip_block(&xml, "<name>A</name>");
        assert!(actor.contains("<width>500</width><height>1000</height>"), "{actor}");
        assert!(actor.contains("<value>100.00</value>"), "{actor}");
        assert!(
            actor.contains("<horiz>0.00000</horiz><vert>0.04000</vert>"),
            "bottom-center 锚点应按实际显示尺寸换算：{actor}"
        );

        // BezierCurve：按实际原图/缩放换算每个关键帧坐标，并保留曲线关键帧。
        let mover = clip_block(&xml, "<name>B</name>");
        assert!(mover.matches("<keyframe>").count() >= 2, "{mover}");
        assert!(
            mover.contains("<horiz>-0.71000</horiz><vert>-0.42500</vert>"),
            "曲线首帧应按左上角/原图尺寸换算：{mover}"
        );
        assert!(
            mover.contains("<horiz>-0.61000</horiz><vert>-0.42500</vert>"),
            "曲线末帧应保留并正确换算：{mover}"
        );
    }

    #[test]
    fn premiere_xml_bubble_and_dynamic_bubble_dimensions_and_text_position() {
        let root = temp_media_root("bubble");
        std::fs::write(root.join("bb.png"), png_header(800, 400)).unwrap();
        std::fs::write(root.join("norm.png"), png_header(600, 200)).unwrap();
        let mut p = project_of("[K]:你好#世界\n[N]:静态\n");
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "Txt = Text(fontsize=40,line_limit=20)\n\
             Dyn = DynamicBubble(filepath='@/bb.png',Main_Text=Txt,pos=(100,600),mt_pos=(50,50),mt_end=(250,150),fit_axis='vertical',fill_mode='stretch',line_distance=1.5)\n\
             Norm = Bubble(filepath='@/norm.png',Main_Text=Txt,pos=(20,700),mt_pos=(10,10),scale=0.5)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             K\tdefault\tNA\tDyn\t\t0\t0\n\
             N\tdefault\tNA\tNorm\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);

        // DynamicBubble：fit_axis=vertical 固定宽度=原图宽度，纵向按文本撑开；
        // base 与 text clip 尺寸/中心一致（Echo ExportXML 语义），scale=100。
        let dyn_base = clip_block(&xml, "<name>Dyn</name>");
        assert!(dyn_base.contains("<width>800</width><height>410</height>"), "{dyn_base}");
        assert!(dyn_base.contains("<value>100.00</value>"), "{dyn_base}");
        assert!(
            dyn_base.contains("<horiz>-0.57500</horiz><vert>0.64634</vert>"),
            "{dyn_base}"
        );
        let dyn_text = clip_block(&xml, "你好#世界");
        assert!(dyn_text.contains("<width>800</width><height>410</height>"), "{dyn_text}");
        assert!(dyn_text.contains("<value>100.00</value>"), "{dyn_text}");
        assert!(
            dyn_text.contains("<horiz>-0.57500</horiz><vert>0.64634</vert>"),
            "文字层应与气泡同尺寸/同中心：{dyn_text}"
        );

        // 普通图片气泡：文件尺寸为原图，scale=50%，中心按显示尺寸与原图尺寸换算。
        let norm = clip_block(&xml, "<name>Norm</name>");
        assert!(norm.contains("<width>600</width><height>200</height>"), "{norm}");
        assert!(norm.contains("<value>50.00</value>"), "{norm}");
        assert!(
            norm.contains("<horiz>-1.31667</horiz><vert>1.05000</vert>"),
            "{norm}"
        );
        let norm_tx = clip_block(&xml, "[N] 静态");
        assert!(norm_tx.contains("<width>600</width><height>200</height>"), "{norm_tx}");
        assert!(norm_tx.contains("<value>100.00</value>"), "{norm_tx}");
        assert!(
            norm_tx.contains("<horiz>-1.31667</horiz><vert>1.05000</vert>"),
            "{norm_tx}"
        );
    }

    #[test]
    fn premiere_xml_bubble_text_assets_emit_png_placeholders_and_sequence_name() {
        let mut p = project_of("[K]:你好\n[K]:你好\n");
        p.meta.name = "札幌".into();
        p.media = crate::media::parse_media_def(
            "Txt = Text(fontsize=40,line_limit=20)\n\
             B = Bubble(Main_Text=Txt,pos=(20,700),size=(600,200))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             K\tdefault\tNA\tB\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let (xml, assets) = export_premiere_xml_with_tracks_and_assets(
            &p,
            &tl,
            None,
            false,
            &PremiereTracks::all(),
            Some("札幌-第一期-20261222-182239"),
        );
        assert!(xml.contains("<name>札幌-第一期-20261222-182239</name>"));
        assert!(xml.contains("<pathurl>mw-text://auto_TX_1.png</pathurl>"), "{xml}");
        assert!(!xml.contains("<pathurl></pathurl>"), "文字轨不能留空 pathurl");
        // 同文本同尺寸的两个片段复用同一张 PNG。
        assert_eq!(assets.len(), 1, "{assets:?}");
        let asset = &assets[0];
        assert_eq!(asset.token, "mw-text://auto_TX_1.png");
        assert_eq!(asset.file, "auto_TX_1.png");
        assert!(asset.width > 0 && asset.height > 0);
        assert_eq!(asset.bubble["text"], "你好");
        assert_eq!(asset.bubble["fontSize"], 40.0);
        // 旧的同签名入口仍返回同一份 XML（兼容 CLI/MCP 调用）。
        let plain = export_premiere_xml_with_tracks(
            &p,
            &tl,
            None,
            false,
            &PremiereTracks::all(),
        );
        assert_eq!(plain, xml.replace("札幌-第一期-20261222-182239", "札幌"));
    }

    #[test]
    fn premiere_xml_splits_like_echo_at_breakpoints() {
        let mut p = project_of(
            "<background>:BG\n<animation>:Pers\n<bubble>:PB(\"\",\"常驻\")\n[A]:同一句\n[A]:同一句\n",
        );
        p.media = crate::media::parse_media_def(
            "BG = Background(filepath='@/bg.png',pos=(0,0),scale=1.0)\n\
             Pers = Animation(filepath='@/pers.png',pos=(200,100),scale=0.5)\n\
             AAnim = Animation(filepath='@/a.png',pos=(400,100),scale=0.5)\n\
             PB = Bubble(filepath='@/pb.png',pos=(1450,40),mt_pos=(10,10))\n\
             Bub = Bubble(filepath='@/bb.png',pos=(0,700),mt_pos=(10,10))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tAAnim\tBub\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let merged = export_premiere_xml_with_options(&p, &tl, None, false);
        let split = export_premiere_xml_with_options(&p, &tl, None, true);

        // 非 force：BG/AmS/BbS 跨小节合并；动态 Am/Bb 在每个小节断点切开。
        assert_eq!(merged.matches("BG_clip_").count(), 1);
        assert_eq!(merged.matches("AmS1_clip_").count(), 1);
        assert_eq!(merged.matches("BbS1_clip_").count(), 1);
        assert_eq!(merged.matches("AM_clip_").count(), 2);
        assert_eq!(merged.matches("Bb_clip_").count(), 2);
        assert_eq!(merged.matches("Bb_tx_").count(), 2);

        // force_split_clip：BG/AmS/BbS 在每个小节断点强制切开；动态层数量不变。
        // 放置行本身 0 帧，不产生额外小节断点，只有 2 句台词两个小节。
        assert_eq!(split.matches("BG_clip_").count(), 2);
        assert_eq!(split.matches("AmS1_clip_").count(), 2);
        assert_eq!(split.matches("BbS1_clip_").count(), 2);
        assert_eq!(split.matches("AM_clip_").count(), 2);
        assert_eq!(split.matches("Bb_clip_").count(), 2);
        assert_eq!(split.matches("Bb_tx_").count(), 2);
    }

    #[test]
    fn premiere_xml_audio_offsets_durations_and_named_media_classification() {
        let root = temp_media_root("audio");
        std::fs::write(root.join("v1.wav"), wav_header(1.0)).unwrap();
        std::fs::write(root.join("se1.wav"), wav_header(1.0)).unwrap();
        std::fs::write(root.join("bgm.wav"), wav_header(1.0)).unwrap();
        let mut p = project_of(
            "<BGM>:BGM1\n\
             [A]:这是一句足够长的台词用来测试音频偏移和时长{'@/v1.wav';5}{SE1}\n\
             [A]:第二句星标语音{'@/v1.wav';*20}\n\
             <BGM>:stop\n",
        );
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "SE1 = Audio(filepath='@/se1.wav',label_color='Yellow')\n\
             BGM1 = BGM(filepath='@/bgm.wav',loop=False,label_color='Green')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tNA\tNA\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);
        let dialogs: Vec<&Segment> = tl
            .segments
            .iter()
            .filter(|s| s.kind == "dialog" && s.frames > 0 && s.stmt_start == s.start)
            .collect();
        let s2 = dialogs[1].stmt_start;

        // 命名媒体 -> SE；1 秒 WAV 在 30fps 下为 30 帧，忽略小节 span。
        let se = clip_block(&xml, "<name>se1.wav</name>");
        assert!(se.contains("SE_clip_"), "{se}");
        assert!(se.contains("<start>0</start>"), "{se}");
        assert!(se.contains("<end>30</end>"), "{se}");
        assert!(se.contains("<duration>30</duration>"), "{se}");

        // 引号路径 -> Voice；{;5} 偏移 5 帧，音频长度 30 帧。
        let voice = clip_block(&xml, "<name>v1.wav</name>");
        assert!(voice.contains("Voice_clip_"), "{voice}");
        assert!(voice.contains("<start>5</start>"), "{voice}");
        assert!(voice.contains("<end>35</end>"), "{voice}");
        assert!(voice.contains("<in>0</in>"), "{voice}");
        assert!(voice.contains("<out>30</out>"), "{voice}");

        // 星标语音在 asterisk_pause/2（默认 20/2=10）帧开始。
        assert_eq!(xml.matches("Voice_clip_").count(), 2);
        assert!(
            xml.contains(&format!("<start>{}</start>", s2 + 10)),
            "星标语音应从 asterisk_pause/2 开始\n{xml}"
        );
        assert!(
            xml.contains(&format!("<end>{}</end>", s2 + 40)),
            "星标语音长度应为音频实际长度\n{xml}"
        );

        // BGM loop=false 时按音频实际长度截断（1s=30 帧）。
        let bgm = clip_block(&xml, "<name>bgm.wav</name>");
        assert!(bgm.contains("BGM_clip_"), "{bgm}");
        assert!(bgm.contains("<start>0</start>"), "{bgm}");
        assert!(bgm.contains("<end>30</end>"), "{bgm}");
        assert!(bgm.contains("<duration>30</duration>"), "{bgm}");
    }

    #[test]
    fn audio_duration_reads_ogg_vorbis_granule_and_sample_rate() {
        let root = temp_media_root("ogg-duration");
        // 合成最小 Ogg Vorbis：首页识别头（采样率 44100）+ 末页 granule=88200（2 秒）。
        let mut ogg = Vec::new();
        ogg.extend_from_slice(b"OggS");
        ogg.extend_from_slice(&[0, 2]); // version=0, BOS
        ogg.extend_from_slice(&0u64.to_le_bytes()); // granule
        ogg.extend_from_slice(&1u32.to_le_bytes()); // serial
        ogg.extend_from_slice(&0u32.to_le_bytes()); // seq
        ogg.extend_from_slice(&0u32.to_le_bytes()); // crc
        ogg.push(1); // page_segments
        ogg.push(30); // lacing
        let mut ident = vec![0u8; 30];
        ident[0] = 1;
        ident[1..7].copy_from_slice(b"vorbis");
        ident[11] = 2; // channels
        ident[12..16].copy_from_slice(&44_100u32.to_le_bytes());
        ogg.extend_from_slice(&ident);
        ogg.extend_from_slice(b"OggS");
        ogg.extend_from_slice(&[0, 4]); // version=0, EOS
        ogg.extend_from_slice(&88_200u64.to_le_bytes());
        ogg.extend_from_slice(&1u32.to_le_bytes());
        ogg.extend_from_slice(&1u32.to_le_bytes());
        ogg.extend_from_slice(&0u32.to_le_bytes());
        ogg.push(1);
        ogg.push(4);
        ogg.extend_from_slice(&[0u8; 4]);
        std::fs::write(root.join("bgm.ogg"), &ogg).unwrap();
        assert_eq!(
            audio_duration_frames(Some(&root.to_string_lossy()), "@/bgm.ogg", 30),
            Some(60),
            "2 秒 Vorbis @30fps 应为 60 帧"
        );
    }

    #[test]
    fn premiere_xml_audio_consumes_timeline_events_for_deferred_bgm_and_star_se() {
        let root = temp_media_root("audio-events");
        std::fs::write(root.join("v1.wav"), wav_header(1.0)).unwrap();
        std::fs::write(root.join("se1.wav"), wav_header(1.0)).unwrap();
        std::fs::write(root.join("bgm.wav"), wav_header(1.0)).unwrap();
        let mut p = project_of(
            "[A]:开场{'@/v1.wav';3}\n\
             <BGM>:M\n\
             [A]:第二句{SE1;*1}\n",
        );
        p.source.root = Some(root.to_string_lossy().to_string());
        p.media = crate::media::parse_media_def(
            "SE1 = Audio(filepath='@/se1.wav')\n\
             M = BGM(filepath='@/bgm.wav',loop=True)",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tNA\tNA\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let d2 = tl
            .segments
            .iter()
            .find(|s| s.line == 3 && s.frames > 0 && s.stmt_start == s.start)
            .unwrap();
        let bgm_event = tl
            .audio
            .iter()
            .find(|e| e.kind == "bgm")
            .expect("延迟 BGM 事件");
        assert_eq!(bgm_event.frame, d2.stmt_start);
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);

        // BGM 在下一个占时间小节才开始（Echo BGM_queue），而不是在 <BGM> 行所在的上一段。
        // loop=True 的 1 秒 WAV 按真实时长拆成连续片段，最后一段正好收在序列结尾。
        let bgm_blocks: Vec<&str> = xml
            .split("<clipitem ")
            .skip(1)
            .filter_map(|part| {
                let block = part.split("</clipitem>").next().unwrap_or(part);
                (block.contains("<name>bgm.wav</name>") && block.contains("BGM_clip_"))
                    .then_some(block)
            })
            .collect();
        assert!(bgm_blocks.len() >= 2, "循环 BGM 应拆成多段：{bgm_blocks:?}");
        let mut cursor = d2.stmt_start;
        for (i, bgm) in bgm_blocks.iter().enumerate() {
            let start_txt = format!("<start>{cursor}</start>");
            assert!(bgm.contains(&start_txt), "BGM 片段应首尾相接：{bgm}");
            let end = cursor + 30;
            let expect_end = if i + 1 == bgm_blocks.len() {
                tl.total_frames
            } else {
                end
            };
            assert!(bgm.contains(&format!("<end>{expect_end}</end>")), "{bgm}");
            assert!(
                bgm.contains(&format!("<duration>{}</duration>", expect_end - cursor)),
                "{bgm}"
            );
            cursor = expect_end;
        }
        assert_eq!(cursor, tl.total_frames);

        // 星标媒体名：AudioEvent.kind=se、voice=true；Echo 仍放在 SE 轨。
        let se = clip_block(&xml, "<name>se1.wav</name>");
        assert!(se.contains("SE_clip_"), "{se}");
        assert!(se.contains(&format!("<start>{}</start>", d2.stmt_start + 10)), "{se}");
        assert!(se.contains("<duration>30</duration>"), "{se}");

        // 普通引号路径 delay=3 走 Voice 轨。
        let voice = clip_block(&xml, "<name>v1.wav</name>");
        assert!(voice.contains("Voice_clip_"), "{voice}");
        assert!(voice.contains("<start>3</start>"), "{voice}");
    }

    #[test]
    fn premiere_xml_track_selection_filters_groups() {
        let mut p = project_of(
            "<background>:BG_Street\n\
             <animation>:Persp\n\
             <bubble>:PB(\"\",\"常驻\")\n\
             <BGM>:M\n\
             [A]:第一句{'@/voice/v1.wav';*20}{SE1}\n",
        );
        p.source.root = Some("C:\\Workshop\\Proj".into());
        p.media = crate::media::parse_media_def(
            "BG_Street = Background(filepath='@/bg/street.png',pos=(0,0))\n\
             Persp = Animation(filepath='@/sp/p.png',pos=(100,100))\n\
             AAnim = Animation(filepath='@/sp/a.png',pos=(300,100))\n\
             PB = Bubble(filepath='@/bb/pb.png',pos=(1450,40),mt_pos=(10,10))\n\
             Bub = DynamicBubble(filepath='@/bb/dyn.png',pos=(100,800),mt_pos=(50,50),mt_end=(250,150))\n\
             M = BGM(filepath='@/bgm.mp3',loop=True)\n\
             SE1 = Audio(filepath='@/se.wav')",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tAAnim\tBub\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());

        let by_keys = |keys: &[&str]| {
            let owned: Vec<String> = keys.iter().map(|s| s.to_string()).collect();
            let sel = PremiereTracks::from_keys(&owned).unwrap();
            export_premiere_xml_with_tracks(&p, &tl, p.source.root.as_deref(), false, &sel)
        };
        let all = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), false);
        let same = by_keys(&["bg", "am", "ams", "bb", "bb_tx", "bgm", "se", "voice"]);
        assert_eq!(all, same, "全选轨道必须与历史默认导出完全一致");

        let bg_only = by_keys(&["bg"]);
        assert!(bg_only.contains("BG_clip_"));
        for needle in ["AM_clip_", "AmS", "Bb", "BGM_clip_", "SE_clip_", "Voice_clip_"] {
            assert!(!bg_only.contains(needle), "只选背景时不应出现 {needle}");
        }
        assert_eq!(bg_only.matches("<track TL.SQTrackShy=\"0\"").count(), 1);
        assert_eq!(bg_only.matches("<track TL.SQTrackAudio").count(), 0);

        let sprites = by_keys(&["am"]);
        assert!(sprites.contains("AM_clip_"));
        assert!(!sprites.contains("BG_clip_"));
        assert!(!sprites.contains("Bb"));
        assert_eq!(sprites.matches("<track TL.SQTrackShy=\"0\"").count(), 1);
        assert_eq!(sprites.matches("<track TL.SQTrackAudio").count(), 0);

        let bubble_text = by_keys(&["bb_tx"]);
        assert!(bubble_text.contains("Bb_tx_"));
        assert!(bubble_text.contains("BbS1_tx_"));
        assert!(!bubble_text.contains("Bb_clip_"));
        assert!(!bubble_text.contains("BG_clip_"));

        let audio = by_keys(&["bgm", "se", "voice"]);
        assert!(audio.contains("BGM_clip_"));
        assert!(audio.contains("SE_clip_"));
        assert!(audio.contains("Voice_clip_"));
        assert_eq!(
            audio.matches("<track TL.SQTrackShy=\"0\"").count(),
            0,
            "只选音频时不应回退生成视频轨"
        );
        assert_eq!(audio.matches("<track TL.SQTrackAudio").count(), 3);

        let bgm_only = by_keys(&["bgm"]);
        assert!(bgm_only.contains("BGM_clip_"));
        assert_eq!(bgm_only.matches("<track TL.SQTrackAudio").count(), 1);
        assert!(!bgm_only.contains("SE_clip_") && !bgm_only.contains("Voice_clip_"));

        assert!(PremiereTracks::from_keys(&[]).is_err());
        assert!(PremiereTracks::from_keys(&["unknown".into()]).is_err());
        let partial = PremiereTracks::from_keys(&["BG".into(), " am ".into()]).unwrap();
        assert!(partial.bg && partial.am && !partial.ams && !partial.bgm);
    }

    #[test]
    fn premiere_xml_encodes_unicode_spaces_and_dedups_file_refs() {
        let mut p = project_of(
            "<background>:BG\n\
             [A]:第一句\n\
             <background>:BG2\n\
             [A]:中间一句\n\
             <background>:BG\n\
             [A]:第二句\n",
        );
        p.source.root = Some("D:\\测试 工程\\札幌".into());
        p.media = crate::media::parse_media_def(
            "BG = Background(filepath='@/背景 图/旅馆 大厅&休息区.jpg',pos=(0,0))\n\
             BG2 = Background(filepath='@/背景 图/走廊#1.png',pos=(0,0))\n\
             AAnim = Animation(filepath='@/立绘/崔 允.png',pos=(100,100))",
        )
        .unwrap();
        p.characters = crate::media::parse_char_table_tsv(
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n\
             A\tdefault\tAAnim\tNA\t\t0\t0",
        )
        .unwrap();
        let tl = crate::timeline::compile(&p, &mut Diagnostics::default());
        let xml = export_premiere_xml_with_options(&p, &tl, p.source.root.as_deref(), true);
        let pathurls: Vec<&str> = xml
            .split("<pathurl>")
            .skip(1)
            .filter_map(|s| s.split("</pathurl>").next())
            .collect();
        assert!(!pathurls.is_empty(), "expected pathurl tags");
        assert!(pathurls.iter().all(|u| !u.contains(' ') && u.is_ascii()), "all pathurl values must be ASCII percent-encoded: {pathurls:?}");
        assert!(pathurls.iter().any(|u| u.contains("file://localhost/D%3a/") && u.contains("%20") && u.contains("%26")), "missing encoded spaces/ampersand: {pathurls:?}");
        assert!(pathurls.iter().any(|u| u.contains("%231.png")), "# must be percent-encoded: {pathurls:?}");
        assert!(xml.contains("<name>旅馆 大厅&amp;休息区.jpg</name>"), "display name must be decoded and escaped exactly once");
        assert!(!xml.contains("&amp;amp;"), "must not double-escape XML entities");
        // BG 出现两次，file_1 只能有一个完整定义，第二次必须是自闭合引用 <file id="file_1"/>
        let full_defs = xml.matches("<file id=\"file_1\">").count();
        let refs = xml.matches("<file id=\"file_1\"/>").count();
        assert_eq!(full_defs, 1, "file_1 must be defined exactly once");
        assert!(refs >= 1, "subsequent reuse of file_1 must emit self-closing reference");
    }
