//! 互动演出回归测试（从 `interactive.rs` 拆出）。
    use super::*;
    use crate::model::SpriteState;
    use crate::Diagnostics;

    fn mk_sprite(name: &str) -> SpriteState {
        SpriteState {
            name: name.into(),
            portrait: format!("{name}.png"),
            fit: "height".into(),
            scale: 1.0,
            alpha: 100.0,
            x: 960.0,
            y: 1080.0,
            anchor: "bottom".into(),
            ..Default::default()
        }
    }

    #[test]
    fn turn_mode_alternates_and_reuses_slots() {
        let mut pm = PortraitManager::default();
        assert_eq!(pm.cfg.seat_system, SeatSystem::Single, "默认同场单席制（老互动模式）");
        let mut diag = Diagnostics::default();
        pm.apply_directive("mode=turn,weaken=dim,back=40,down=25", 0, &mut diag, 1);

        let r1 = pm.build_turn_or_host_sprites(10, Some(mk_sprite("甲")), false, vec![]);
        assert_eq!(r1.len(), 1);
        assert_eq!(r1[0].x, 460.0);
        assert_eq!(r1[0].interactive.as_ref().unwrap().role, "active");
        assert_eq!(r1[0].interactive.as_ref().unwrap().enter_start, 10);

        // 乙说话 -> 进入右侧，甲弱化
        let r2 = pm.build_turn_or_host_sprites(70, Some(mk_sprite("乙")), false, vec![]);
        assert_eq!(r2.len(), 2);
        let a = r2.iter().find(|s| s.name == "甲").unwrap();
        let b = r2.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(a.interactive.as_ref().unwrap().role, "inactive");
        assert!(a.interactive.as_ref().unwrap().was_active);
        assert_eq!(b.interactive.as_ref().unwrap().role, "active");
        assert_eq!(b.x, 1460.0);

        // 甲再次说话 -> 仍在左侧原位激活（无重新进场）
        let r3 = pm.build_turn_or_host_sprites(130, Some(mk_sprite("甲")), false, vec![]);
        let a3 = r3.iter().find(|s| s.name == "甲").unwrap();
        assert_eq!(a3.x, 460.0);
        assert_eq!(a3.interactive.as_ref().unwrap().role, "active");
        assert!(!a3.interactive.as_ref().unwrap().was_active);
        assert_eq!(a3.interactive.as_ref().unwrap().state_start, 130);
    }

    #[test]
    fn host_mode_locks_host_side_and_swaps_guests() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("mode=host,host=主角,major=right", 0, &mut diag, 1);

        pm.build_turn_or_host_sprites(0, Some(mk_sprite("主角")), false, vec![]);
        let r2 = pm.build_turn_or_host_sprites(50, Some(mk_sprite("路人A")), false, vec![]);
        let host = r2.iter().find(|s| s.name == "主角").unwrap();
        let guest = r2.iter().find(|s| s.name == "路人A").unwrap();
        assert_eq!(host.x, 1460.0);
        assert_eq!(host.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(guest.x, 460.0);
        assert_eq!(guest.interactive.as_ref().unwrap().role, "active");

        // 路人B 替换 路人A -> 路人A 变成 exiting 滑出
        let r3 = pm.build_turn_or_host_sprites(100, Some(mk_sprite("路人B")), false, vec![]);
        let a_exit = r3.iter().find(|s| s.name == "路人A").unwrap();
        assert_eq!(a_exit.interactive.as_ref().unwrap().role, "exiting");
        assert_eq!(a_exit.interactive.as_ref().unwrap().exit_start, 100);
        assert!(r3.iter().any(|s| s.name == "主角"));
        assert!(r3.iter().any(|s| s.name == "路人B"));
    }

    #[test]
    fn mirror_flip_works_by_side_and_character() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("mirror,side=left,flip=1", 0, &mut diag, 1);
        pm.apply_directive("mirror,target=特殊角色,flip=1", 0, &mut diag, 2);
        assert!(pm.is_mirrored("甲", Some(Side::Left), 460.0));
        assert!(!pm.is_mirrored("乙", Some(Side::Right), 1460.0));
        assert!(pm.is_mirrored("特殊角色", Some(Side::Right), 1460.0));
    }
    #[test]
    fn named_subcommand_syntax_and_exit() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("host,host=甲,major=right", 0, &mut diag, 1);
        assert_eq!(pm.cfg.mode, InteractiveMode::Host);
        assert_eq!(pm.cfg.host, "甲");
        assert_eq!(pm.cfg.major_side, Side::Right);
        pm.apply_directive("turn,weaken=dim", 10, &mut diag, 2);
        assert_eq!(pm.cfg.mode, InteractiveMode::Turn);
        assert_eq!(pm.cfg.weaken, WeakenType::Dim);
        pm.apply_directive("off", 20, &mut diag, 3);
        assert_eq!(pm.cfg.mode, InteractiveMode::Normal);
        pm.apply_directive("clear", 30, &mut diag, 4);
        assert!(diag.errors.is_empty(), "errors={:?}", diag.errors);
    }

    fn sprite_at(name: &str, x: f64) -> SpriteState {
        let mut s = mk_sprite(name);
        s.x = x;
        s
    }

    fn sprite_expr(name: &str, x: f64, expr: &str) -> SpriteState {
        let mut s = sprite_at(name, x);
        s.expression = expr.into();
        s.portrait = format!("{name}_{expr}.png");
        s
    }

    #[test]
    fn double_single_portrait_opens_and_keeps_original_position() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn,weaken=dim", 0, &mut diag, 2);

        // [旁白,小明]：旁白无立绘被屏蔽；只有一个有立绘角色也能开场，且保留普通模式预设位置 1200（不吸到 460/1460）。
        let out = pm.arrange_dialog(10, vec![sprite_at("小明", 1200.0)], true, false, vec![]);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].x, 1200.0);
        let iv = out[0].interactive.as_ref().unwrap();
        assert_eq!(iv.role, "active");
        assert_eq!(iv.side, "right");
        assert_eq!(iv.enter_dur, 0, "保留原位置的角色不播入场滑入");

        // [小红] 首次出现：新角色按座位锚点去另一侧（460），小明退后待命但仍留在 1200。
        let out = pm.arrange_dialog(100, vec![sprite_at("小红", 700.0)], false, false, vec![]);
        assert_eq!(out.len(), 2);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.x, 460.0);
        assert!(hong.primary);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "active");
        assert_eq!(ming.x, 1200.0);
        let miv = ming.interactive.as_ref().unwrap();
        assert_eq!(miv.role, "inactive");
        assert_eq!(miv.state_dur, 15, "发言权交接的退后过渡");

        // 小明再次开口：仍在原位置 1200 激活，不被吸回锚点。
        let out = pm.arrange_dialog(170, vec![sprite_at("小明", 1200.0)], false, false, vec![]);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.x, 1200.0);
        assert_eq!(ming.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.x, 460.0);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");

        // 纯旁白句：无图说话者不参与，原来的座位/位置保持，只是全部退后待命。
        let out = pm.arrange_dialog(230, vec![], true, false, vec![]);
        assert_eq!(out.len(), 2);
        assert!(out.iter().all(|s| s.interactive.as_ref().unwrap().role == "inactive"));
        assert_eq!(out.iter().find(|s| s.name == "小明").unwrap().x, 1200.0);
    }

    #[test]
    fn double_mixed_line_ignores_narrator_and_seats_second_portrait() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn3,weaken=none", 0, &mut diag, 2);

        // [旁白,甲,乙]：旁白被屏蔽；甲保留原位 438 当第一席，乙按第二席锚点 1460 候场。
        let out = pm.arrange_dialog(
            10,
            vec![sprite_at("甲", 438.0), sprite_at("乙", 1500.0)],
            true,
            false,
            vec![],
        );
        assert_eq!(out.len(), 2);
        let jia = out.iter().find(|s| s.name == "甲").unwrap();
        let yi = out.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(jia.x, 438.0);
        assert!(jia.primary);
        assert_eq!(jia.interactive.as_ref().unwrap().role, "active");
        assert_eq!(jia.interactive.as_ref().unwrap().side, "left");
        assert_eq!(yi.x, 1460.0);
        assert!(!yi.primary);
        assert_eq!(yi.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(yi.interactive.as_ref().unwrap().side, "right");

        // 下一句 [旁白,乙]：乙在原席位激活，甲保留 438 退后待命。
        let out = pm.arrange_dialog(100, vec![sprite_at("乙", 1500.0)], true, false, vec![]);
        let jia2 = out.iter().find(|s| s.name == "甲").unwrap();
        let yi2 = out.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(yi2.x, 1460.0);
        assert!(yi2.primary);
        assert_eq!(jia2.x, 438.0);
        assert_eq!(jia2.interactive.as_ref().unwrap().role, "inactive");
    }

    #[test]
    fn double_keeps_last_expression_and_updates_seated_secondary_speaker() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn,weaken=dim", 0, &mut diag, 2);

        // 小红先以默认表情入座（保留原位 1500）。
        let out = pm.arrange_dialog(
            10,
            vec![sprite_expr("小红", 1500.0, "default")],
            false,
            false,
            vec![],
        );
        assert_eq!(out[0].expression, "default");
        assert_eq!(out[0].portrait, "小红_default.png");

        // [小明,小红.开心]：小明主发言；小红已在座（inactive）也要同步成 开心，位置仍在 1500。
        let out = pm.arrange_dialog(
            100,
            vec![
                sprite_expr("小明", 438.0, "default"),
                sprite_expr("小红", 1500.0, "开心"),
            ],
            false,
            false,
            vec![],
        );
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(hong.expression, "开心");
        assert_eq!(hong.portrait, "小红_开心.png");
        assert_eq!(hong.x, 1500.0, "同步表情不应移动座位");

        // [小明]：小红不在本句，继续保留上一次对话的 开心 表情。
        let out = pm.arrange_dialog(
            200,
            vec![sprite_expr("小明", 438.0, "default")],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(hong.expression, "开心");
        assert_eq!(hong.portrait, "小红_开心.png");
        assert_eq!(hong.x, 1500.0);

        // [小明,小红.生气]：下一次切表情同步成 生气。
        let out = pm.arrange_dialog(
            300,
            vec![
                sprite_expr("小明", 438.0, "default"),
                sprite_expr("小红", 1500.0, "生气"),
            ],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.expression, "生气");
        assert_eq!(hong.portrait, "小红_生气.png");
        assert_eq!(hong.x, 1500.0);

        // [小红]（不写表情）：回到立绘初始表情 default。
        let out = pm.arrange_dialog(
            400,
            vec![sprite_expr("小红", 1500.0, "default")],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.expression, "default");
        assert_eq!(hong.portrait, "小红_default.png");
        assert_eq!(hong.x, 1500.0);
    }

    #[test]
    fn single_updates_seated_opponent_expression_without_extra_seat() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn,on", 0, &mut diag, 1);

        // 单席制默认：小红先开口坐左席（开心）。
        let out = pm.arrange_dialog(
            10,
            vec![sprite_expr("小红", 1500.0, "开心")],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.x, 460.0);
        assert_eq!(hong.expression, "开心");

        // [小明,小红.生气]：只排主说话者小明到右席；已在座的小红同步成 生气，不新增座位。
        let out = pm.arrange_dialog(
            100,
            vec![
                sprite_expr("小明", 438.0, "default"),
                sprite_expr("小红", 1500.0, "生气"),
            ],
            false,
            false,
            vec![],
        );
        assert_eq!(out.len(), 2);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.x, 1460.0);
        assert_eq!(ming.interactive.as_ref().unwrap().role, "active");
        assert_eq!(hong.x, 460.0);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(hong.expression, "生气");
        assert_eq!(hong.portrait, "小红_生气.png");

        // [小明]：小红继续保留 生气。
        let out = pm.arrange_dialog(
            200,
            vec![sprite_expr("小明", 438.0, "default")],
            false,
            false,
            vec![],
        );
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(hong.expression, "生气");
        assert_eq!(hong.portrait, "小红_生气.png");
        assert_eq!(hong.x, 460.0);
    }

    #[test]
    fn three_seat_turn_spreads_then_replaces_the_quietest() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn3,weaken=none", 0, &mut diag, 2);
        assert_eq!(pm.cfg.seats, 3);
        let seat = |pm: &mut PortraitManager, frame: u64, name: &str| {
            let out = pm.build_turn_or_host_sprites(frame, Some(mk_sprite(name)), false, vec![]);
            let me = out.iter().find(|s| s.name == name).unwrap();
            (
                out.len(),
                me.x,
                me.interactive.as_ref().unwrap().side.clone(),
            )
        };
        // 先占两端，再补中间；主侧在左时 0 号座位就是最左
        assert_eq!(seat(&mut pm, 10, "甲"), (1, 460.0, "left".to_string()));
        assert_eq!(seat(&mut pm, 50, "乙"), (2, 1460.0, "right".to_string()));
        assert_eq!(seat(&mut pm, 90, "丙"), (3, 960.0, "center".to_string()));
        assert_eq!(seat(&mut pm, 130, "甲"), (3, 460.0, "left".to_string()));

        // 满座：乙最久没发言，丁顶替它的位置，乙滑出退场
        let out = pm.build_turn_or_host_sprites(170, Some(mk_sprite("丁")), false, vec![]);
        assert_eq!(out.len(), 4, "甲丙在座、乙退场中、丁发言");
        let ding = out.iter().find(|s| s.name == "丁").unwrap();
        let yi = out.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(ding.x, 1460.0);
        assert_eq!(yi.interactive.as_ref().unwrap().role, "exiting");
        // 中座只下沉、不横移
        let bing = out.iter().find(|s| s.name == "丙").unwrap();
        assert_eq!(bing.interactive.as_ref().unwrap().back_dx, 0.0);
    }

    #[test]
    fn turn_seats_parse_and_bounds() {
        assert_eq!(parse_turn_seats("turn"), Some(2));
        assert_eq!(parse_turn_seats("TURN4"), Some(4));
        assert_eq!(parse_turn_seats("turn10"), Some(10));
        assert_eq!(parse_turn_seats("turn1"), None);
        assert_eq!(parse_turn_seats("turn11"), None);
        assert_eq!(parse_turn_seats("host"), None);
        assert_eq!(parse_turn_seats("mirror"), None);
        // 写了不认识的子命令要给出提醒，不能悄悄当成已知指令
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("turn3,weaken=blur", 0, &mut diag, 1);
        assert!(diag.warnings.is_empty(), "warnings={:?}", diag.warnings);
        assert_eq!(pm.cfg.seats, 3);
        pm.apply_directive("turn5", 0, &mut diag, 2);
        assert_eq!(pm.cfg.seats, 5);
        // 再写双人：座位数跟着回到 2
        pm.apply_directive("turn", 0, &mut diag, 3);
        assert_eq!(pm.cfg.seats, 2);
    }

    #[test]
    fn new_friendly_syntax_and_seat_system_switch() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        assert_eq!(pm.cfg.seat_system, SeatSystem::Single);
        // 新语法：<interactive:turn>:on / off / settings
        pm.apply_directive("turn,off", 0, &mut diag, 1);
        assert_eq!(pm.cfg.mode, InteractiveMode::Normal);
        assert!(diag.warnings.is_empty(), "warnings={:?}", diag.warnings);
        pm.apply_directive("turn,on", 0, &mut diag, 2);
        assert_eq!(pm.cfg.mode, InteractiveMode::Turn);
        assert_eq!(pm.cfg.seats, 2);
        pm.apply_directive("turn:settings,weaken=blur,rate=80", 0, &mut diag, 3);
        assert_eq!(pm.cfg.mode, InteractiveMode::Turn);
        assert_eq!(pm.cfg.seats, 2);
        assert_eq!(pm.cfg.weaken, WeakenType::Blur);
        assert_eq!(pm.cfg.rate, 80.0);
        pm.apply_directive("turn3:settings,major=right", 0, &mut diag, 4);
        assert_eq!(pm.cfg.seats, 3);
        assert_eq!(pm.cfg.major_side, Side::Right);
        pm.apply_directive("host:settings,host=甲,major=left", 0, &mut diag, 5);
        assert_eq!(pm.cfg.mode, InteractiveMode::Host);
        assert_eq!(pm.cfg.host, "甲");
        assert_eq!(pm.cfg.major_side, Side::Left);
        pm.apply_directive("settings,double", 0, &mut diag, 6);
        assert_eq!(pm.cfg.seat_system, SeatSystem::Double);
        pm.apply_directive("settings,single", 0, &mut diag, 7);
        assert_eq!(pm.cfg.seat_system, SeatSystem::Single);
        pm.apply_directive("turn,off", 0, &mut diag, 8);
        assert_eq!(pm.cfg.mode, InteractiveMode::Normal);
        assert!(diag.warnings.is_empty(), "warnings={:?}", diag.warnings);
        // 不认识的设置值给出提醒
        pm.apply_directive("settings,nope", 0, &mut diag, 9);
        assert_eq!(diag.warnings.len(), 1);
    }

    #[test]
    fn single_seat_old_mode_engages_with_narration_and_character() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        // 默认同场单席制（老互动模式）：[旁白,小明] 只有小明有立绘，照老规矩进入左侧席位。
        pm.apply_directive("turn,on", 0, &mut diag, 1);
        let out = pm.arrange_dialog(10, vec![mk_sprite("小明")], true, false, vec![]);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].x, 460.0);
        assert_eq!(out[0].interactive.as_ref().unwrap().role, "active");
        // 下一句小红开口：新角色去另一侧，小明退后待命。
        let out = pm.arrange_dialog(70, vec![mk_sprite("小红")], false, false, vec![]);
        let ming = out.iter().find(|s| s.name == "小明").unwrap();
        let hong = out.iter().find(|s| s.name == "小红").unwrap();
        assert_eq!(ming.x, 460.0);
        assert_eq!(ming.interactive.as_ref().unwrap().role, "inactive");
        assert_eq!(hong.x, 1460.0);
        assert_eq!(hong.interactive.as_ref().unwrap().role, "active");
    }

    #[test]
    fn major_side_right_mirrors_the_seat_order() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("settings,double", 0, &mut diag, 1);
        pm.apply_directive("turn3,major=right", 0, &mut diag, 2);
        let first = pm.build_turn_or_host_sprites(0, Some(mk_sprite("甲")), false, vec![]);
        assert_eq!(first[0].x, 1460.0, "主侧在右时，0 号座位在最右");
        let both = pm.build_turn_or_host_sprites(30, Some(mk_sprite("乙")), false, vec![]);
        let yi = both.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!(yi.x, 460.0, "离主侧最远的空位是另一端");
    }

    #[test]
    fn open_and_close_slides_between_normal_positions_and_seats() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        // 普通模式里甲站在 x=120；打开互动后单席制左侧座位锚点是 460。
        let mut normal = vec![mk_sprite("甲")];
        normal[0].x = 120.0;
        pm.apply_directive("turn,on", 100, &mut diag, 1);
        pm.sync_scene_sprites(100, &mut normal);
        let mut speaker = mk_sprite("甲");
        speaker.x = 120.0;
        let out = pm.arrange_dialog(110, vec![speaker], false, false, vec![]);
        let a = out.iter().find(|s| s.name == "甲").unwrap();
        assert_eq!(a.x, 460.0);
        let slide = a.slide.as_ref().expect("进入互动应有滑动过渡");
        assert_eq!((slide.start, slide.dur), (110, 15));
        assert!((slide.dx - (120.0 - 460.0)).abs() < 0.01, "{slide:?}");
        assert_eq!(a.interactive.as_ref().unwrap().enter_dur, 0, "滑动过渡不应叠加画外滑入");
        assert!(diag.warnings.is_empty(), "warnings={:?}", diag.warnings);

        // 关闭互动：记录座位位置并清空座位；下一句普通对白滑回原来的 x=120。
        pm.apply_directive("turn,off", 200, &mut diag, 2);
        assert!(!pm.seats.iter().any(Option::is_some), "关闭后不应保留座位");
        let mut back = vec![mk_sprite("甲")];
        back[0].x = 120.0;
        pm.apply_normal_mode(210, &mut back, &[]);
        assert!(back[0].interactive.is_none(), "普通模式不应带互动元数据");
        let slide_back = back[0].slide.as_ref().expect("关闭互动应有回位滑动");
        assert_eq!((slide_back.start, slide_back.dur), (210, 15));
        assert!((slide_back.dx - (460.0 - 120.0)).abs() < 0.01, "{slide_back:?}");

        // 没打开过互动（没有普通站位可记录）时，关闭不会凭空产生滑动。
        let mut pm2 = PortraitManager::default();
        pm2.apply_directive("turn,on", 0, &mut diag, 3);
        let _ = pm2.arrange_dialog(10, vec![mk_sprite("乙")], false, false, vec![]);
        pm2.apply_directive("turn,off", 50, &mut diag, 4);
        assert!(pm2.seats.iter().all(Option::is_none));
    }

    #[test]
    fn seat_layouts_handle_three_to_ten_characters() {
        let (l0, y0, s0) = seat_coords(SeatLayout::Linear, 0, 2, false, Side::Left);
        let (l1, y1, s1) = seat_coords(SeatLayout::Linear, 1, 2, false, Side::Left);
        assert_eq!((l0, y0, s0), (460.0, 0.0, 1.0));
        assert_eq!((l1, y1, s1), (1460.0, 0.0, 1.0));

        let (a0, ay0, as0) = seat_coords(SeatLayout::Arc, 0, 5, false, Side::Left);
        let (a2, ay2, as2) = seat_coords(SeatLayout::Arc, 2, 5, false, Side::Left);
        let (a4, ay4, as4) = seat_coords(SeatLayout::Arc, 4, 5, false, Side::Left);
        assert!((a0 - 220.0).abs() < 1e-6 && (a4 - 1700.0).abs() < 1e-6);
        assert!((a2 - 960.0).abs() < 1e-6 && ay2 < ay0 && as2 < as0);
        assert!((ay0 - ay4).abs() < 1e-6 && (as0 - as4).abs() < 1e-6);

        let (f0, fy0, fs0) = seat_coords(SeatLayout::TwoRow, 0, 7, false, Side::Left);
        let (b0, by0, bs0) = seat_coords(SeatLayout::TwoRow, 4, 7, false, Side::Left);
        assert!(f0 < b0 && fy0 == 0.0 && by0 < 0.0 && bs0 < fs0);

        let mut ys = Vec::new();
        for i in 0..10 {
            let (x, y, s) = seat_coords(SeatLayout::Court, i, 10, false, Side::Left);
            assert!((200.0..=1720.0).contains(&x), "seat {i}: x={x}");
            assert!((0.70..=1.0).contains(&s), "seat {i}: s={s}");
            ys.push(y);
        }
        assert!(ys[0] == 0.0 && ys[4] == -65.0 && ys[9] == -125.0);
        assert_eq!(SeatLayout::parse("三阶"), Some(SeatLayout::Court));
        assert_eq!(SeatLayout::parse("two_row"), Some(SeatLayout::TwoRow));
    }

    #[test]
    fn natural_seats_use_bottom_center_anchor() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        pm.apply_directive("mode=turn", 0, &mut diag, 1);

        // natural 立绘入座：统一锚点到底部中心，并标记 interactive-bottom 供前端归一化。
        let mut sp = mk_sprite("甲");
        sp.fit = "natural".into();
        sp.x = 160.0;
        sp.y = 200.0;
        sp.anchor = "top-left".into();
        let out = pm.build_turn_or_host_sprites(10, Some(sp), false, vec![]);
        let a = out.iter().find(|s| s.name == "甲").unwrap();
        assert_eq!((a.x, a.y), (460.0, 1080.0));
        assert_eq!(a.anchor, "interactive-bottom");

        let mut sp2 = mk_sprite("乙");
        sp2.fit = "natural".into();
        sp2.x = 180.0;
        sp2.y = 100.0;
        sp2.anchor = "top-left".into();
        let out = pm.build_turn_or_host_sprites(50, Some(sp2), false, vec![]);
        let b = out.iter().find(|s| s.name == "乙").unwrap();
        assert_eq!((b.x, b.y), (1460.0, 1080.0));
        assert_eq!(b.anchor, "interactive-bottom");

        // 剧本显式摆放的位置继续按原样保留，不被自动归一化覆盖。
        let mut sp3 = mk_sprite("丙");
        sp3.fit = "natural".into();
        sp3.x = 321.0;
        sp3.y = 456.0;
        sp3.anchor = "top-left".into();
        let out = pm.build_turn_or_host_sprites(90, Some(sp3), true, vec![]);
        let c = out.iter().find(|s| s.name == "丙").unwrap();
        assert_eq!((c.x, c.y), (321.0, 456.0));
        assert_eq!(c.anchor, "top-left");
    }

    #[test]
    fn exit_preset_falls_back_to_global_and_supports_instant() {
        let mut pm = PortraitManager::default();
        let mut diag = Diagnostics::default();
        assert_eq!(pm.cfg.exit_method_default, "slidefade");
        let (motion, dur, travel) = pm.exit_spec();
        assert_eq!(motion, ExitMotion::SlideFade);
        assert_eq!(dur, 15);
        assert!((travel - 64.0).abs() < 1e-6);

        // 全局预设 <设置:默认互动退场>:<fade=12>（与默认立绘切换同一套方法语法）。
        assert!(pm.apply_set("interactive_exit_method_default", "<fade=12>"));
        let (motion, dur, travel) = pm.exit_spec();
        assert_eq!(motion, ExitMotion::Fade);
        assert_eq!(dur, 12);
        assert_eq!(travel, 0.0);

        // 单独指定退场效果覆盖全局；未写帧数时沿用 out_dur。
        pm.apply_directive("turn,exit=slide,out_dur=20", 0, &mut diag, 1);
        let (motion, dur, travel) = pm.exit_spec();
        assert_eq!(motion, ExitMotion::Slide);
        assert_eq!(dur, 20);
        assert!((travel - 64.0).abs() < 1e-6);

        // 清掉单独覆盖后自动回退到全局预设。
        pm.apply_directive("turn,exit=default", 0, &mut diag, 2);
        let (motion, dur, travel) = pm.exit_spec();
        assert_eq!(motion, ExitMotion::Fade);
        assert_eq!(dur, 12);
        assert_eq!(travel, 0.0);

        // 直接替换：退场当帧即消失，不产生退场精灵帧。
        assert!(pm.apply_set("interactive_exit_method_default", "<replace>"));
        pm.apply_directive("turn,exit=default", 0, &mut diag, 3);
        let (motion, dur, travel) = pm.exit_spec();
        assert_eq!(motion, ExitMotion::Instant);
        assert_eq!((dur, travel), (0, 0.0));
        let out = pm.build_turn_or_host_sprites(10, Some(mk_sprite("甲")), false, vec![]);
        assert_eq!(out.len(), 1);
        pm.exit_all(20);
        assert!(pm.collect_sprites().is_empty(), "直接替换不应产生退场帧");

        // <default> 重置回默认滑出淡出。
        assert!(pm.apply_set("interactive_exit_method_default", "<default>"));
        assert_eq!(pm.cfg.exit_method_default, "slidefade");
        assert!(diag.errors.is_empty(), "errors={:?}", diag.errors);
    }
