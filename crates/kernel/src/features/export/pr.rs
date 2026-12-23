//! Premiere Pro / FCP7 多轨 XML 导出：轨道分组、轨道顺序、文字素材清单与文件引用去重。
use super::*;

/// Premiere XML 可勾选导出的轨道分组 key（与前端 `data-exp-track` 对齐）。
pub const PREMIERE_TRACK_KEYS: [&str; 8] = [
    "bg", "am", "ams", "bb", "bb_tx", "bgm", "se", "voice",
];

/// Premiere XML 轨道选择：默认全选；`tracks` 只导出勾选的轨道分组。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PremiereTracks {
    pub bg: bool,
    pub am: bool,
    pub ams: bool,
    pub bb: bool,
    pub bb_tx: bool,
    pub bgm: bool,
    pub se: bool,
    pub voice: bool,
}

impl PremiereTracks {
    pub fn all() -> Self {
        Self {
            bg: true,
            am: true,
            ams: true,
            bb: true,
            bb_tx: true,
            bgm: true,
            se: true,
            voice: true,
        }
    }

    /// 从 `["bg", "am", ...]` 解析；未知 key 或空列表返回可展示给用户的错误。
    pub fn from_keys(keys: &[String]) -> Result<Self, String> {
        if keys.is_empty() {
            return Err("至少要选择一条要导出的轨道".into());
        }
        let mut sel = Self {
            bg: false,
            am: false,
            ams: false,
            bb: false,
            bb_tx: false,
            bgm: false,
            se: false,
            voice: false,
        };
        for key in keys {
            match key.trim().to_ascii_lowercase().as_str() {
                "bg" => sel.bg = true,
                "am" => sel.am = true,
                "ams" => sel.ams = true,
                "bb" => sel.bb = true,
                "bb_tx" => sel.bb_tx = true,
                "bgm" => sel.bgm = true,
                "se" => sel.se = true,
                "voice" => sel.voice = true,
                other => {
                    return Err(format!(
                        "不支持的轨道：{}（可用：{}）",
                        other,
                        PREMIERE_TRACK_KEYS.join(", ")
                    ))
                }
            }
        }
        Ok(sel)
    }
}

/// Premiere Pro / FCP7 多轨 `xmeml version="4"` 导出（对齐回声工坊 `trpg_generator_xml`）。
///
/// 导出结构：
/// - 视频轨：BG（背景）→ Am1..AmN / AmS（立绘+曲线关键帧）→ Bb / Bb_text / BbS / BbS_text（气泡底图与 Targeted 文字轨）；
/// - 音频轨：BGM / SE / Voice（Stereo 48kHz）；
/// - `force_split_clip` 为真时在每个剧本小节断点处切分背景/常驻剪辑，为假时合并连续相同条目；
/// - `tracks` 控制只发出哪些轨道分组；不勾选的分组不会生成轨道。
pub fn export_premiere_xml_with_options(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
) -> String {
    export_premiere_xml_with_tracks(
        project,
        timeline,
        root,
        force_split_clip,
        &PremiereTracks::all(),
    )
}

/// Premiere XML 气泡文字轨素材：每个文字片段对应一张透明 PNG。
/// XML 的 `<pathurl>` 先写入 `token` 占位（`mw-text://auto_TX_1.png`），前端保存工程时渲染真实 PNG
/// 并把占位替换成图片的 file URL，避免 Premiere 因 `<file>` 没有真实路径而把整条文字轨判为 Media offline。
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PremiereTextAsset {
    /// XML `<pathurl>` 里的占位地址，也是前端查找替换的键。
    pub token: String,
    /// 建议保存的 PNG 文件名（`auto_TX_N.png`，与 `token` 末段一致，放在 XML 同目录 `*_text/` 子目录）。
    pub file: String,
    /// PNG 像素宽（与 XML `<file>` 里的 width 一致）。
    pub width: u64,
    /// PNG 像素高（与 XML `<file>` 里的 height 一致）。
    pub height: u64,
    /// 气泡状态（camelCase，与前端 `seg.scene.bubbles[]` 同形），供前端 Canvas 按真实排版绘制文字。
    pub bubble: serde_json::Value,
}

/// 可选择轨道分组的 Premiere XML 导出。
pub fn export_premiere_xml_with_tracks(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
    tracks: &PremiereTracks,
) -> String {
    export_premiere_xml_with_tracks_and_assets(
        project,
        timeline,
        root,
        force_split_clip,
        tracks,
        None,
    )
    .0
}

/// 可选择轨道分组的 Premiere XML 导出，同时返回气泡文字轨的 PNG 素材清单。
/// `sequence_name` 省略时序列名取工程名；API 导出会传入 `[项目名-剧本名-时刻]` 与文件名一致。
pub fn export_premiere_xml_with_tracks_and_assets(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
    tracks: &PremiereTracks,
    sequence_name: Option<&str>,
) -> (String, Vec<PremiereTextAsset>) {
    let mut text_assets = Vec::new();
    let xml = premiere_xml_inner(
        project,
        timeline,
        root,
        force_split_clip,
        tracks,
        sequence_name,
        &mut text_assets,
    );
    (xml, text_assets)
}

fn premiere_xml_inner(
    project: &Project,
    timeline: &Timeline,
    root: Option<&str>,
    force_split_clip: bool,
    tracks: &PremiereTracks,
    sequence_name: Option<&str>,
    text_assets: &mut Vec<PremiereTextAsset>,
) -> String {
    let fps = u64::from(timeline.fps.max(1));
    let canvas_w = u64::from(timeline.width.max(1));
    let canvas_h = u64::from(timeline.height.max(1));
    let sw = canvas_w as f64;
    let sh = canvas_h as f64;
    let real_segs: Vec<&Segment> = timeline.segments.iter().filter(|s| s.frames > 0).collect();

    let mut file_ids: std::collections::BTreeMap<String, String> =
        std::collections::BTreeMap::new();
    let mut next_file_id = 1usize;
    let mut file_id_for = |key: &str| -> String {
        if let Some(id) = file_ids.get(key) {
            return id.clone();
        }
        let id = format!("file_{}", next_file_id);
        next_file_id += 1;
        file_ids.insert(key.to_string(), id.clone());
        id
    };
    let mut clip_counter = 1usize;
    let mut next_clip_id = |prefix: &str| -> String {
        let id = format!("{}_{}", prefix, clip_counter);
        clip_counter += 1;
        id
    };
    // 文字轨 PNG 占位：同一个 file id 只登记一个 token（共享图片）；token 末段即建议文件名。
    let mut text_tokens: std::collections::BTreeMap<String, String> =
        std::collections::BTreeMap::new();
    let mut next_text_asset = 1usize;

    let mut video_tracks: Vec<String> = Vec::new();
    // 视频轨按回声工坊 `config.zorder` 顺序发出（先收集各层，再统一按 zorder 排）。
    let mut bg_track: Option<String> = None;
    let mut am_tracks: Vec<Option<String>> = Vec::new();
    let mut ams_tracks: Vec<Option<String>> = Vec::new();
    let mut bb_tracks: Vec<String> = Vec::new();
    let mut bbs_tracks: Vec<Vec<String>> = Vec::new();
    let mut audio_tracks: Vec<String> = Vec::new();

    let breakpoints = timeline_breakpoints(timeline, &real_segs);

    if tracks.bg {
    // 1. 背景轨 BG
    // Echo OutputType.parse_timeline_anime：BG 只在换背景时断开；force_split_clip
    // 打开后才会在每个小节断点额外切开（常驻层同理）。
    let mut bg_samples: Vec<(u64, u64, Option<BackgroundState>)> = Vec::new();
    for seg in &real_segs {
        for (ps, pe) in segment_pieces(seg, &breakpoints, force_split_clip) {
            let bg_state = seg.scene.background.as_ref().filter(|bg| {
                !bg.name.is_empty() && bg.name != "black" && bg.name != "NA"
            });
            bg_samples.push((ps, pe, bg_state.cloned()));
        }
    }
    let bg_runs = collect_runs(
        &bg_samples,
        &breakpoints,
        force_split_clip,
        same_background_visual,
    );
    let mut bg_clips = Vec::new();
    for (bg_state, start, end) in bg_runs {
        let bg = bg_state.name.clone();
        let bg_key = bg_state.key.clone();
        let media = media_lookup(project, &bg);
        let raw_file = media
            .and_then(|m| m.s("filepath").or_else(|| m.s("image")))
            .map(str::to_string)
            .unwrap_or_else(|| {
                if !bg_key.is_empty() {
                    resolve_media_file(project, &bg_key)
                } else {
                    resolve_media_file(project, &bg)
                }
            });
        let url = pr_pathurl(root, &raw_file);
        let fid = file_id_for(&format!("bg:{}:{}", bg, url));
        let cid = next_clip_id("BG_clip");
        let (origin_w, origin_h) =
            media_image_dims(project, root, media, &raw_file, (sw, sh));
        let scale = if bg_state.scale.is_finite() && bg_state.scale > 0.0 {
            bg_state.scale
        } else {
            1.0
        };
        let pos = bg_state.pos.unwrap_or((0.0, 0.0));
        let disp_w = (origin_w * scale).max(1.0);
        let disp_h = (origin_h * scale).max(1.0);
        let (h, v) = pr_center_arg(pos.0, pos.1, disp_w, disp_h, scale, sw, sh);
        let label = media_label_color(project, &bg, "Forest");
        bg_clips.push(xml_video_clip(
            &cid,
            &fid,
            &bg,
            &url,
            fps,
            start,
            end,
            origin_w.round().max(1.0) as u64,
            origin_h.round().max(1.0) as u64,
            h,
            v,
            scale * 100.0,
            100.0,
            &label,
            &[],
        ));
    }
    if !bg_clips.is_empty() {
        bg_track = Some(wrap_video_track(false, &bg_clips));
    }
    }

    if tracks.am {
    // 2. 角色立绘轨（动态槽位 Am1..N + 常驻 AmS）
    // slot 是内核写入的回声槽位下标（0 -> Am1），不能用 Vec 枚举顺序，互动模式可能重排。
    let max_dyn_sprites = real_segs
        .iter()
        .map(|s| {
            s.scene
                .sprites
                .iter()
                .filter(|sp| !sp.persistent)
                .map(|sp| sp.slot + 1)
                .max()
                .unwrap_or(0)
        })
        .max()
        .unwrap_or(0);
    for slot in 0..max_dyn_sprites {
        let mut samples: Vec<(u64, u64, Option<SpriteState>)> = Vec::new();
        for seg in &real_segs {
            for (ps, pe) in segment_pieces(seg, &breakpoints, true) {
                let sp = seg
                    .scene
                    .sprites
                    .iter()
                    .find(|s| !s.persistent && s.slot == slot)
                    .cloned();
                samples.push((ps, pe, sp));
            }
        }
        // Echo 非 S 立绘层（Am1…）总是在每个小节断点切成新 clip，与 force_split_clip 无关。
        let runs = collect_runs(&samples, &breakpoints, true, same_sprite_visual);
        let mut clips = Vec::new();
        for (sp, start, end) in runs {
            let raw_file = sprite_media_path(project, &sp);
            let url = pr_pathurl(root, &raw_file);
            let fid = file_id_for(&format!("am:{}:{}", sp.portrait, url));
            let cid = next_clip_id("AM_clip");
            let base_coord = sp
                .curve_path
                .as_ref()
                .and_then(|track| curve_point_at(track, start))
                .unwrap_or((sp.x, sp.y));
            let geom = sprite_clip_geom(project, root, &sp, base_coord, sw, sh);
            let kfs = sprite_keyframes(&sp, start, end, &geom, sw, sh);
            let label = media_label_color(project, &sp.name, "Lavender");
            let clip_name = if sp.expression.is_empty() || sp.expression == "default" {
                sp.name.clone()
            } else {
                format!("{}.{}", sp.name, sp.expression)
            };
            clips.push(xml_video_clip(
                &cid,
                &fid,
                &clip_name,
                &url,
                fps,
                start,
                end,
                geom.origin_w.round().max(1.0) as u64,
                geom.origin_h.round().max(1.0) as u64,
                geom.horiz,
                geom.vert,
                geom.render_scale * 100.0,
                sp.alpha,
                &label,
                &kfs,
            ));
        }
        am_tracks.push(if clips.is_empty() {
            None
        } else {
            Some(wrap_video_track(false, &clips))
        });
    }
    }

    if tracks.ams {
    // 常驻立绘 AmS1…AmS8：每个常驻槽位独立成轨（同一槽位连续同名片段可合并）。
    let max_ams_slots = real_segs
        .iter()
        .flat_map(|seg| {
            seg.scene
                .sprites
                .iter()
                .filter(|s| s.persistent)
                .map(|s| s.slot + 1)
        })
        .max()
        .unwrap_or(0)
        .min(MAX_PERSISTENT_SPRITES);
    for slot in 0..max_ams_slots {
        let mut samples: Vec<(u64, u64, Option<SpriteState>)> = Vec::new();
        for seg in &real_segs {
            for (ps, pe) in segment_pieces(seg, &breakpoints, force_split_clip) {
                let sp = seg
                    .scene
                    .sprites
                    .iter()
                    .find(|s| s.persistent && s.slot == slot)
                    .cloned();
                samples.push((ps, pe, sp));
            }
        }
        let ams_runs = collect_runs(
            &samples,
            &breakpoints,
            force_split_clip,
            same_sprite_visual,
        );
        let mut ams_clips = Vec::new();
        for (sp, start, end) in ams_runs {
            let raw_file = sprite_media_path(project, &sp);
            let url = pr_pathurl(root, &raw_file);
            let fid = file_id_for(&format!("ams:{}:{}", sp.name, url));
            let cid = next_clip_id(&format!("AmS{}_clip", slot + 1));
            let base_coord = sp
                .curve_path
                .as_ref()
                .and_then(|track| curve_point_at(track, start))
                .unwrap_or((sp.x, sp.y));
            let geom = sprite_clip_geom(project, root, &sp, base_coord, sw, sh);
            let kfs = sprite_keyframes(&sp, start, end, &geom, sw, sh);
            let label = media_label_color(project, &sp.name, "Mango");
            ams_clips.push(xml_video_clip(
                &cid,
                &fid,
                &sp.name,
                &url,
                fps,
                start,
                end,
                geom.origin_w.round().max(1.0) as u64,
                geom.origin_h.round().max(1.0) as u64,
                geom.horiz,
                geom.vert,
                geom.render_scale * 100.0,
                sp.alpha,
                &label,
                &kfs,
            ));
        }
        ams_tracks.push(if ams_clips.is_empty() {
            None
        } else {
            Some(wrap_video_track(false, &ams_clips))
        });
    }
    }

    if tracks.bb || tracks.bb_tx {
    // 3. 气泡底图轨 Bb/BbS 与目标文字轨 Bb_text/BbS_tx
    // 动态气泡合成一组；常驻气泡按 BbS1…BbS8 每槽位各自独立成组。
    let max_bbs_slots = real_segs
        .iter()
        .flat_map(|seg| {
            seg.scene
                .bubbles
                .iter()
                .filter(|b| b.persistent)
                .map(|b| b.slot + 1)
        })
        .max()
        .unwrap_or(0)
        .min(MAX_PERSISTENT_BUBBLES);
    let mut bb_groups: Vec<(bool, usize)> = vec![(false, 0)];
    for slot in 0..max_bbs_slots {
        bb_groups.push((true, slot));
    }
    for (is_persistent, slot) in bb_groups {
        let split_at_bp = if is_persistent {
            force_split_clip
        } else {
            true
        };
        let mut pieces: Vec<(u64, u64, Vec<BubbleState>)> = Vec::new();
        for seg in &real_segs {
            for (ps, pe) in segment_pieces(seg, &breakpoints, split_at_bp) {
                let states = seg
                    .scene
                    .bubbles
                    .iter()
                    .filter(|b| b.persistent == is_persistent && (!is_persistent || b.slot == slot))
                    .cloned()
                    .collect::<Vec<_>>();
                pieces.push((ps, pe, states));
            }
        }
        let max_states = pieces.iter().map(|(_, _, v)| v.len()).max().unwrap_or(0);
        let mut bb_runs: Vec<(BubbleState, u64, u64)> = Vec::new();
        for i in 0..max_states {
            let samples: Vec<(u64, u64, Option<BubbleState>)> = pieces
                .iter()
                .map(|(ps, pe, states)| (*ps, *pe, states.get(i).cloned()))
                .collect();
            bb_runs.extend(collect_runs(
                &samples,
                &breakpoints,
                split_at_bp,
                same_bubble_visual,
            ));
        }
        bb_runs.sort_by_key(|(_, start, _)| *start);
        let mut bb_bg_clips = Vec::new();
        let mut bb_tx_clips = Vec::new();
        let prefix = if is_persistent {
            format!("BbS{}", slot + 1)
        } else {
            "Bb".to_string()
        };
        for (b, start, end) in bb_runs {
            let has_image = !b.image.is_empty();
            let (origin_w, origin_h) = bubble_origin_dims(project, root, &b, sw, sh);
            let dynamic_nine = b.is_dynamic;
            let image_scale = if has_image && b.image_scale.is_finite() && b.image_scale > 1e-9 {
                b.image_scale
            } else {
                1.0
            };
            let (clip_w, clip_h, disp_scale, center_scale, file_w, file_h) = if dynamic_nine {
                // Echo DynamicBubble.export: the bubble is rendered at the nine-slice
                // target size (already scaled image pixels) and exported at 100%.
                let img_w = if has_image {
                    (origin_w * image_scale).floor().max(1.0)
                } else {
                    origin_w.max(1.0)
                };
                let img_h = if has_image {
                    (origin_h * image_scale).floor().max(1.0)
                } else {
                    origin_h.max(1.0)
                };
                let (tw, th) = dynamic_bubble_target_dims(&b, img_w, img_h);
                (tw, th, 1.0, 1.0, tw, th)
            } else {
                let disp_w = (origin_w * image_scale).max(1.0);
                let disp_h = (origin_h * image_scale).max(1.0);
                (
                    disp_w,
                    disp_h,
                    image_scale,
                    image_scale,
                    origin_w.max(1.0),
                    origin_h.max(1.0),
                )
            };
            let (bhz, bvt) =
                pr_center_arg(b.x, b.y, clip_w, clip_h, center_scale, sw, sh);
            if tracks.bb && has_image {
                let bb_url = pr_pathurl(root, &b.image);
                let fid = if dynamic_nine {
                    file_id_for(&format!(
                        "bbdyn:{}:{}:{}x{}",
                        b.media,
                        bb_url,
                        clip_w.round() as u64,
                        clip_h.round() as u64
                    ))
                } else {
                    file_id_for(&format!("bb:{}:{}", b.media, bb_url))
                };
                let cid = next_clip_id(&format!("{prefix}_clip"));
                let label = media_label_color(project, &b.media, "Caribbean");
                bb_bg_clips.push(xml_video_clip(
                    &cid,
                    &fid,
                    &b.media,
                    &bb_url,
                    fps,
                    start,
                    end,
                    file_w.round().max(1.0) as u64,
                    file_h.round().max(1.0) as u64,
                    bhz,
                    bvt,
                    disp_scale * 100.0,
                    b.alpha,
                    &label,
                    &[],
                ));
            }
            if tracks.bb_tx {
            let plain = crate::richtext::plain_text(&b.text);
            let tx_name = if b.header.is_empty() {
                plain.clone()
            } else {
                format!("[{}] {}", b.header, plain)
            };
            let tx_fid = file_id_for(&format!(
                "tx:{}:{}:{}:{}x{}",
                b.media,
                b.header,
                plain,
                file_w.round() as u64,
                file_h.round() as u64
            ));
            // 文字轨不是磁盘素材：先在 XML 里写占位 URL，保存时由前端渲染 PNG 并替换为真实路径，
            // 否则 Premiere 导入后整条气泡文字轨会显示 Media offline。
            let tx_url = match text_tokens.get(&tx_fid) {
                Some(token) => token.clone(),
                None => {
                    let file = format!("auto_TX_{}.png", next_text_asset);
                    next_text_asset += 1;
                    let token = format!("mw-text://{}", file);
                    text_tokens.insert(tx_fid.clone(), token.clone());
                    text_assets.push(PremiereTextAsset {
                        token: token.clone(),
                        file,
                        width: file_w.round().max(1.0) as u64,
                        height: file_h.round().max(1.0) as u64,
                        bubble: serde_json::to_value(&b).unwrap_or(serde_json::Value::Null),
                    });
                    token
                }
            };
            let tx_cid = next_clip_id(&format!("{prefix}_tx"));
            let label = media_label_color(project, &b.media, "Iris");
            bb_tx_clips.push(xml_video_clip(
                &tx_cid,
                &tx_fid,
                &tx_name,
                &tx_url,
                fps,
                start,
                end,
                file_w.round().max(1.0) as u64,
                file_h.round().max(1.0) as u64,
                bhz,
                bvt,
                100.0,
                b.alpha,
                &label,
                &[],
            ));
            }
        }
        let mut tracks = Vec::new();
        if !bb_bg_clips.is_empty() {
            tracks.push(wrap_video_track(false, &bb_bg_clips));
        }
        if !bb_tx_clips.is_empty() {
            tracks.push(wrap_video_track(true, &bb_tx_clips));
        }
        if is_persistent {
            bbs_tracks.push(tracks);
        } else {
            bb_tracks = tracks;
        }
    }
    }

    // 按扩展后的图层顺序从下到上发出视频轨；zorder 里没写的层不导出（同 Echo ExportXML）。
    // effective_zorder 会补出 Am4…Am10 与 AmS1…8 / BbS1…8，旧默认顺序也能完整出轨。
    let mut bg_emitted = false;
    let mut bb_emitted = false;
    let mut am_emitted = vec![false; am_tracks.len()];
    let mut ams_emitted = vec![false; ams_tracks.len()];
    let mut bbs_emitted = vec![false; bbs_tracks.len()];
    for layer in effective_zorder(&project.config.zorder) {
        match layer.as_str() {
            "BG1" | "BG2" => {
                if !bg_emitted {
                    if let Some(track) = bg_track.take() {
                        video_tracks.push(track);
                    }
                    bg_emitted = true;
                }
            }
            "Bb" => {
                if !bb_emitted {
                    video_tracks.append(&mut bb_tracks);
                    bb_emitted = true;
                }
            }
            "BbS" => {
                for slot in 0..bbs_tracks.len() {
                    if !bbs_emitted[slot] {
                        video_tracks.append(&mut bbs_tracks[slot]);
                        bbs_emitted[slot] = true;
                    }
                }
            }
            "AmS" => {
                for slot in 0..ams_tracks.len() {
                    if !ams_emitted[slot] {
                        if let Some(track) = ams_tracks[slot].take() {
                            video_tracks.push(track);
                        }
                        ams_emitted[slot] = true;
                    }
                }
            }
            other if persistent_bubble_layer(other).is_some() => {
                let n = persistent_bubble_layer(other).unwrap();
                if n >= 1 && n <= bbs_tracks.len() {
                    let idx = n - 1;
                    if !bbs_emitted[idx] {
                        video_tracks.append(&mut bbs_tracks[idx]);
                        bbs_emitted[idx] = true;
                    }
                }
            }
            other if persistent_actor_layer(other).is_some() => {
                let n = persistent_actor_layer(other).unwrap();
                if n >= 1 && n <= ams_tracks.len() {
                    let idx = n - 1;
                    if !ams_emitted[idx] {
                        if let Some(track) = ams_tracks[idx].take() {
                            video_tracks.push(track);
                        }
                        ams_emitted[idx] = true;
                    }
                }
            }
            other if dynamic_actor_layer(other).is_some() => {
                let n = dynamic_actor_layer(other).unwrap();
                if n >= 1 && n <= am_tracks.len() {
                    let idx = n - 1;
                    if !am_emitted[idx] {
                        if let Some(track) = am_tracks[idx].take() {
                            video_tracks.push(track);
                        }
                        am_emitted[idx] = true;
                    }
                }
            }
            _ => {}
        }
    }

    let all_video_selected = tracks.bg && tracks.am && tracks.ams && tracks.bb && tracks.bb_tx;
    if video_tracks.is_empty() && all_video_selected {
        let mut fallback = Vec::new();
        for (i, seg) in real_segs.iter().enumerate() {
            let cid = format!("clip{}", i);
            let fid = format!("file_seg_{}", i);
            fallback.push(xml_video_clip(
                &cid,
                &fid,
                &seg.label,
                "",
                fps,
                seg.start,
                seg.end,
                canvas_w,
                canvas_h,
                0.0,
                0.0,
                100.0,
                100.0,
                "Forest",
                &[],
            ));
        }
        video_tracks.push(wrap_video_track(false, &fallback));
    }

    // 4. 音频轨：BGM / SE / Voice
    // 内核 `Timeline.audio` 是 Echo 音频列（媒体名→SE、路径→Voice、星标 delay、
    // BGM_queue 延后生效）的真值；旧编译产物没有该字段时回退到场景/剧本解析。
    let audio_events = timeline_audio_events(timeline, &real_segs);
    if tracks.bgm {
    let bgm_runs: Vec<(String, u64, u64)> = if audio_events
        .iter()
        .any(|e| e.kind.eq_ignore_ascii_case("bgm"))
    {
        bgm_runs_from_events(&audio_events, timeline.total_frames)
    } else {
        // Echo parse_timeline_audio 不会在小节断点处切分音效；同一音乐连续播放时合并。
        let mut runs: Vec<(String, u64, u64)> = Vec::new();
        for seg in &real_segs {
            let Some(bgm) = seg.scene.music.clone() else {
                continue;
            };
            if bgm.is_empty() || bgm == "stop" || bgm == "NA" {
                continue;
            }
            if let Some(last) = runs.last_mut() {
                if last.0 == bgm && last.2 == seg.start {
                    last.2 = seg.end;
                    continue;
                }
            }
            runs.push((bgm, seg.start, seg.end));
        }
        runs
    };
    let mut bgm_clips = Vec::new();
    for (bgm, start, end) in bgm_runs {
        let trimmed = bgm.trim().trim_matches(['\'', '"']);
        let media = media_lookup(project, &bgm);
        let raw_file = resolve_media_file(project, &bgm);
        let lower = trimmed.to_ascii_lowercase();
        if raw_file.is_empty() || matches!(lower.as_str(), "na" | "none" | "stop") {
            continue;
        }
        let url = pr_pathurl(root, &raw_file);
        let fid = file_id_for(&format!("bgm:{}:{}", bgm, url));
        let looped = media.map(|m| media_bool(m, "loop", true)).unwrap_or(true);
        let span = end.saturating_sub(start).max(1);
        let audio_frames = audio_duration_frames(root, &raw_file, fps);
        let clip_name = {
            let base = basename_of(&raw_file);
            if base.is_empty() {
                trimmed.to_string()
            } else {
                base
            }
        };
        let label = media_label_color(project, trimmed, "Green");
        if looped {
            if let Some(real) = audio_frames.filter(|n| *n > 0) {
                // 循环 BGM 按真实文件时长拆成连续片段：单个 clip 的 out 超过媒体实际时长时，
                // Premiere 会把超出的片段判为待定/脱机（就是时间轴上那截斜纹），所以不能拉满整段。
                let mut t = start;
                while t < end {
                    let seg_end = t.saturating_add(real).min(end);
                    let cid = next_clip_id("BGM_clip");
                    bgm_clips.push(xml_audio_clip(
                        &cid, &fid, &clip_name, &url, fps, t, seg_end, &label,
                    ));
                    if seg_end <= t {
                        break;
                    }
                    t = seg_end;
                }
            } else {
                let cid = next_clip_id("BGM_clip");
                bgm_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
            }
        } else {
            let dur = audio_frames.map(|n| n.min(span)).unwrap_or(span).max(1);
            let cid = next_clip_id("BGM_clip");
            bgm_clips.push(xml_audio_clip(
                &cid,
                &fid,
                &clip_name,
                &url,
                fps,
                start,
                start + dur,
                &label,
            ));
        }
    }
    if !bgm_clips.is_empty() {
        audio_tracks.push(wrap_audio_track(&bgm_clips));
    }
    }

    let mut se_clips = Vec::new();
    let mut voice_clips = Vec::new();
    let has_sfx_events = audio_events
        .iter()
        .any(|e| e.kind.eq_ignore_ascii_case("se") || e.kind.eq_ignore_ascii_case("voice"));
    if has_sfx_events {
        let mut seen_audio: std::collections::BTreeSet<(u64, String, bool)> =
            std::collections::BTreeSet::new();
        for ev in audio_events.iter().filter(|e| {
            e.kind.eq_ignore_ascii_case("se") || e.kind.eq_ignore_ascii_case("voice")
        }) {
            let raw_ref = ev.name.trim();
            if raw_ref.is_empty() {
                continue;
            }
            let trimmed = raw_ref.trim_matches(['\'', '"']);
            let lower = trimmed.to_ascii_lowercase();
            if trimmed.is_empty()
                || trimmed == "*"
                || trimmed == "{*}"
                || matches!(lower.as_str(), "na" | "none" | "stop")
            {
                continue;
            }
            let named_media = project
                .media
                .iter()
                .find(|m| m.name == raw_ref)
                .or_else(|| media_lookup(project, trimmed));
            let raw_file = match named_media
                .and_then(|m| m.s("filepath").or_else(|| m.s("image")))
            {
                Some(fp) => fp.trim().to_string(),
                None => trimmed.to_string(),
            };
            let file_lower = raw_file.to_ascii_lowercase();
            if raw_file.is_empty()
                || matches!(file_lower.as_str(), "na" | "none" | "stop")
            {
                continue;
            }
            let url = pr_pathurl(root, &raw_file);
            // `kind` 是 Echo 时间轴列（se/voice），`voice` 标记星标语音（供 TTS/口型），
            // 星标媒体名仍按 Echo 落在 SE 列，因此轨道以 kind 为准。
            let is_voice = if ev.kind.eq_ignore_ascii_case("voice") {
                true
            } else if ev.kind.eq_ignore_ascii_case("se") {
                false
            } else {
                ev.voice
            };
            let start = ev.frame;
            if !seen_audio.insert((start, raw_ref.to_string(), is_voice)) {
                continue;
            }
            let fallback_dur = timeline
                .stmts
                .iter()
                .find(|st| st.line == ev.line)
                .map(|st| st.end.saturating_sub(st.start).max(1))
                .or_else(|| {
                    real_segs
                        .iter()
                        .find(|s| s.line == ev.line)
                        .map(|s| {
                            s.stmt_end
                                .max(s.end)
                                .saturating_sub(s.stmt_start)
                                .max(1)
                        })
                })
                .unwrap_or(1);
            let dur = audio_duration_frames(root, &raw_file, fps)
                .unwrap_or(fallback_dur)
                .max(1);
            let end = start + dur;
            let clip_name = {
                let base = basename_of(&raw_file);
                if base.is_empty() {
                    trimmed.to_string()
                } else {
                    base
                }
            };
            let lookup_name = named_media
                .map(|m| m.name.as_str())
                .unwrap_or(trimmed);
            if is_voice {
                if tracks.voice {
                let fid = file_id_for(&format!("voice:{}:{}", raw_ref, url));
                let cid = next_clip_id("Voice_clip");
                let label = media_label_color(project, lookup_name, "Violet");
                voice_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
                }
            } else if tracks.se {
                let fid = file_id_for(&format!("se:{}:{}", raw_ref, url));
                let cid = next_clip_id("SE_clip");
                let label = media_label_color(project, lookup_name, "Yellow");
                se_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
            }
        }
    } else {
    let mut seen_dialogue: std::collections::BTreeSet<(usize, u64)> =
        std::collections::BTreeSet::new();
    let mut seen_audio: std::collections::BTreeSet<(u64, String, bool)> =
        std::collections::BTreeSet::new();
    for seg in &real_segs {
        let Some(d) = &seg.dialogue else {
            continue;
        };
        if !seen_dialogue.insert((seg.line, seg.stmt_start)) {
            continue;
        }
        let sounds: Vec<SoundRef> = match statement_for_line(project, seg.line).map(|st| &st.kind) {
            Some(StatementKind::Dialog { sounds, .. }) => sounds.clone(),
            _ => d
                .sound
                .iter()
                .map(|name| SoundRef {
                    name: name.clone(),
                    delay: None,
                    asterisk: None,
                })
                .collect(),
        };
        let stmt_len = seg
            .stmt_end
            .max(seg.end)
            .saturating_sub(seg.stmt_start)
            .max(1);
        let pause = asterisk_pause_for_line(project, seg.line);
        for snd in sounds {
            let raw_ref = snd.name.trim().to_string();
            if raw_ref.is_empty() {
                continue;
            }
            let trimmed = raw_ref.trim_matches(['\'', '"']);
            let lower = trimmed.to_ascii_lowercase();
            if trimmed.is_empty() || matches!(lower.as_str(), "na" | "none" | "stop") {
                continue;
            }
            // Echo: 脚本里写媒体名 -> SE 轨（用定义的媒体文件）；写引号路径 -> Voice 轨。
            let named_media = project
                .media
                .iter()
                .find(|m| m.name == raw_ref)
                .or_else(|| project.media.iter().find(|m| m.name == trimmed));
            let named = named_media.is_some();
            let raw_file = match named_media {
                Some(m) => m
                    .s("filepath")
                    .or_else(|| m.s("image"))
                    .unwrap_or("")
                    .trim()
                    .to_string(),
                None => trimmed.to_string(),
            };
            let file_lower = raw_file.to_ascii_lowercase();
            if raw_file.is_empty()
                || matches!(file_lower.as_str(), "na" | "none" | "stop")
            {
                continue;
            }
            let url = pr_pathurl(root, &raw_file);
            let quoted = raw_ref.starts_with('\'') || raw_ref.starts_with('"');
            let exists = pr_raw_path(root, &raw_file).is_some_and(|p| p.is_file());
            let path_like = quoted
                || trimmed.starts_with('@')
                || trimmed.contains('/')
                || trimmed.contains('\\')
                || trimmed.contains('.')
                || exists;
            let is_voice = !named && path_like;
            let offset = if snd.asterisk.is_some() {
                (pause / 2.0).max(0.0) as u64
            } else {
                snd.delay.unwrap_or(0).min(stmt_len.saturating_sub(1))
            };
            let start = seg.stmt_start + offset;
            if !seen_audio.insert((start, raw_ref.clone(), is_voice)) {
                continue;
            }
            let dur = audio_duration_frames(root, &raw_file, fps)
                .unwrap_or(stmt_len)
                .max(1);
            let end = start + dur;
            let clip_name = {
                let base = basename_of(&raw_file);
                if base.is_empty() {
                    trimmed.to_string()
                } else {
                    base
                }
            };
            let lookup_name = named_media
                .map(|m| m.name.as_str())
                .unwrap_or(trimmed);
            if is_voice {
                if tracks.voice {
                let fid = file_id_for(&format!("voice:{}:{}", raw_ref, url));
                let cid = next_clip_id("Voice_clip");
                let label = media_label_color(project, lookup_name, "Violet");
                voice_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
                }
            } else if tracks.se {
                let fid = file_id_for(&format!("se:{}:{}", raw_ref, url));
                let cid = next_clip_id("SE_clip");
                let label = media_label_color(project, lookup_name, "Yellow");
                se_clips.push(xml_audio_clip(
                    &cid, &fid, &clip_name, &url, fps, start, end, &label,
                ));
            }
        }
    }
    }
    if tracks.se {
        audio_tracks.push(wrap_audio_track(&se_clips));
    }
    if tracks.voice {
        audio_tracks.push(wrap_audio_track(&voice_clips));
    }

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE xmeml>\n\
<xmeml version=\"4\">\n\
\t<project>\n\
\t\t<name>trpg_generator_xml</name>\n\
\t\t<children>\n\
\t\t\t<sequence id=\"sequence0\">\n\
\t\t\t\t<duration>{dur}</duration>\n\
\t\t\t\t<rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate>\n\
\t\t\t\t<name>{seq}</name>\n\
\t\t\t\t<media>\n\
\t\t\t\t\t<video>\n\
\t\t\t\t\t\t<format><samplecharacteristics><rate><timebase>{fps}</timebase><ntsc>FALSE</ntsc></rate><width>{w}</width><height>{h}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance><colordepth>24</colordepth></samplecharacteristics></format>\n\
{vtracks}\n\
\t\t\t\t\t</video>\n\
\t\t\t\t\t<audio>\n\
\t\t\t\t\t\t<format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>\n\
{atracks}\n\
\t\t\t\t\t</audio>\n\
\t\t\t\t</media>\n\
\t\t\t</sequence>\n\
\t\t</children>\n\
\t</project>\n\
</xmeml>\n",
        dur = timeline.total_frames,
        fps = fps,
        seq = esc(
            sequence_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&project.meta.name)
        ),
        w = timeline.width,
        h = timeline.height,
        vtracks = video_tracks.join("\n"),
        atracks = audio_tracks.join("\n"),
    )
    .pipe_dedup_xml_files()
}

trait DedupXmlFiles {
    fn pipe_dedup_xml_files(self) -> String;
}

impl DedupXmlFiles for String {
    fn pipe_dedup_xml_files(self) -> String {
        dedup_xml_file_refs(&self)
    }
}

/// FCP7 / Premiere Pro `xmeml v4` 要求同一 `file id` 只在首次出现时写完整 `<file>...</file>` 定义，
/// 后续复用必须写 `<file id="..."/>` 引用，否则 Premiere 可能将整条序列判为无效或素材脱机。
fn dedup_xml_file_refs(xml: &str) -> String {
    let mut seen = std::collections::BTreeSet::new();
    let mut out = String::with_capacity(xml.len());
    let mut rest = xml;
    const OPEN: &str = "<file id=\"";
    const CLOSE: &str = "</file>";
    while let Some(pos) = rest.find(OPEN) {
        out.push_str(&rest[..pos]);
        let after_open = &rest[pos + OPEN.len()..];
        let Some(id_end) = after_open.find('"') else {
            out.push_str(&rest[pos..]);
            return out;
        };
        let id = &after_open[..id_end];
        let after_id = &after_open[id_end + 1..];
        if let Some(after_self) = after_id.strip_prefix("/>") {
            out.push_str(OPEN);
            out.push_str(id);
            out.push_str("\"/>");
            rest = after_self;
            continue;
        }
        let Some(close_pos) = after_id.find(CLOSE) else {
            out.push_str(&rest[pos..]);
            return out;
        };
        let block_end = pos + OPEN.len() + id_end + 1 + close_pos + CLOSE.len();
        if seen.insert(id.to_string()) {
            out.push_str(&rest[pos..block_end]);
        } else {
            out.push_str(OPEN);
            out.push_str(id);
            out.push_str("\"/>");
        }
        rest = &rest[block_end..];
    }
    out.push_str(rest);
    out
}

/// Premiere/FCP7 导入用 XML（默认非强制切分）。
pub fn export_premiere_xml(project: &Project, timeline: &Timeline) -> String {
    export_premiere_xml_with_options(project, timeline, project.source.root.as_deref(), false)
}
