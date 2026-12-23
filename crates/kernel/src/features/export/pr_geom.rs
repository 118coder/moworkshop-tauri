//! Premiere XML 几何与状态比较：立绘几何/关键帧、气泡尺寸与视觉等价判断。
use super::*;

#[derive(Clone, Copy)]
pub(super) struct SpriteClipGeom {
    pub(super) origin_w: f64,
    pub(super) origin_h: f64,
    pub(super) render_scale: f64,
    pub(super) disp_w: f64,
    pub(super) disp_h: f64,
    pub(super) horiz: f64,
    pub(super) vert: f64,
    pub(super) natural: bool,
}

pub(super) fn sprite_media_path(project: &Project, sp: &SpriteState) -> String {
    if !sp.portrait.is_empty() {
        resolve_media_file(project, &sp.portrait)
    } else {
        resolve_media_file(project, &sp.name)
    }
}

fn sprite_media<'a>(project: &'a Project, sp: &SpriteState) -> Option<&'a MediaObject> {
    let raw = sprite_media_path(project, sp);
    media_lookup(project, &sp.portrait)
        .or_else(|| media_lookup(project, &sp.name))
        .or_else(|| media_lookup_for_path(project, &raw))
}

/// 某条曲线在指定帧的坐标。Echo BezierCurve 在曲线前后分别取首/尾点。
pub(super) fn curve_point_at(track: &CurveTrack, frame: u64) -> Option<(f64, f64)> {
    if track.points.is_empty() {
        return None;
    }
    let offset = frame.saturating_sub(track.start_frame) as usize;
    let idx = offset.min(track.points.len() - 1);
    let (x, y) = track.points[idx];
    Some((x as f64, y as f64))
}

pub(super) fn sprite_clip_geom(
    project: &Project,
    root: Option<&str>,
    sp: &SpriteState,
    coord: (f64, f64),
    sw: f64,
    sh: f64,
) -> SpriteClipGeom {
    // Preview semantics (frame-layout/stage.js): natural = Echo left-top;
    // height = 1000px-normalized bottom-center (fit 之外的 anchor 字段不参与 origin 判定).
    let natural = sp.fit == "natural";
    let raw = sprite_media_path(project, sp);
    let media = sprite_media(project, sp);
    let fallback = if natural {
        (700.0, 1300.0)
    } else {
        (460.0, 1000.0)
    };
    let (origin_w, origin_h) = media_image_dims(project, root, media, &raw, fallback);
    let scale = if sp.scale.is_finite() && sp.scale > 1e-9 {
        sp.scale
    } else {
        1.0
    };
    let render_scale = if natural {
        scale
    } else {
        (1000.0 * scale / origin_h.max(1.0)).max(1e-6)
    };
    let disp_w = (origin_w * render_scale).max(1.0);
    let disp_h = (origin_h * render_scale).max(1.0);
    let (top_x, top_y) = if natural {
        (coord.0, coord.1)
    } else {
        (coord.0 - disp_w / 2.0, coord.1 - disp_h)
    };
    let (horiz, vert) = pr_center_arg(top_x, top_y, disp_w, disp_h, render_scale, sw, sh);
    SpriteClipGeom {
        origin_w,
        origin_h,
        render_scale,
        disp_w,
        disp_h,
        horiz,
        vert,
        natural,
    }
}

fn curve_keyframe_center(
    geom: &SpriteClipGeom,
    px: f64,
    py: f64,
    sw: f64,
    sh: f64,
) -> (f64, f64) {
    let (tl_x, tl_y) = if geom.natural {
        (px, py)
    } else {
        (px - geom.disp_w / 2.0, py - geom.disp_h)
    };
    pr_center_arg(
        tl_x,
        tl_y,
        geom.disp_w,
        geom.disp_h,
        geom.render_scale,
        sw,
        sh,
    )
}

pub(super) fn sprite_keyframes(
    sp: &SpriteState,
    clip_start: u64,
    clip_end: u64,
    geom: &SpriteClipGeom,
    sw: f64,
    sh: f64,
) -> Vec<(u64, f64, f64)> {
    let Some(track) = &sp.curve_path else {
        return Vec::new();
    };
    if track.points.len() <= 1 {
        return Vec::new();
    }
    let curve_last = track.start_frame + (track.points.len() as u64 - 1);
    if clip_start > curve_last {
        return Vec::new();
    }
    let span = clip_end.saturating_sub(clip_start).max(1);
    let start_idx = clip_start.saturating_sub(track.start_frame) as usize;
    let end_idx = clip_end.saturating_sub(track.start_frame) as usize;
    let start_idx = start_idx.min(track.points.len() - 1);
    let end_idx = end_idx.min(track.points.len() - 1).max(start_idx);
    // Keep the sampled curve close to the source while bounding very long paths.
    let step = (track.points.len() / 256).max(1);
    let mut out = Vec::new();
    for idx in start_idx..=end_idx {
        if idx != start_idx && idx != end_idx && idx % step != 0 {
            continue;
        }
        let (px, py) = track.points[idx];
        let f = track.start_frame + idx as u64;
        let (h, v) = curve_keyframe_center(geom, px as f64, py as f64, sw, sh);
        out.push((90000 + (f.saturating_sub(clip_start)).min(span), h, v));
    }
    out
}

pub(super) fn same_sprite_visual(a: &SpriteState, b: &SpriteState) -> bool {
    a.persistent == b.persistent
        && a.name == b.name
        && a.slot == b.slot
        && a.layer == b.layer
        && (a.x - b.x).abs() < 1e-6
        && (a.y - b.y).abs() < 1e-6
        && (a.scale - b.scale).abs() < 1e-6
        && a.fit == b.fit
        && (a.alpha - b.alpha).abs() < 1e-6
        && (a.brightness - b.brightness).abs() < 1e-6
        && a.primary == b.primary
        && a.portrait == b.portrait
        && a.expression == b.expression
        && a.anchor == b.anchor
        && a.mirror == b.mirror
        && a.curve_path == b.curve_path
        && a.layers == b.layers
}

pub(super) fn same_background_visual(a: &BackgroundState, b: &BackgroundState) -> bool {
    a.name == b.name
        && a.key == b.key
        && a.pos.map(|(x, y)| (x.to_bits(), y.to_bits()))
            == b.pos.map(|(x, y)| (x.to_bits(), y.to_bits()))
        && (a.scale - b.scale).abs() < 1e-9
}

pub(super) fn same_bubble_visual(a: &BubbleState, b: &BubbleState) -> bool {
    a.persistent == b.persistent
        && a.slot == b.slot
        && a.layer == b.layer
        && a.media == b.media
        && a.image == b.image
        && (a.image_scale - b.image_scale).abs() < 1e-6
        && (a.text_x - b.text_x).abs() < 1e-6
        && (a.text_y - b.text_y).abs() < 1e-6
        && (a.header_x - b.header_x).abs() < 1e-6
        && (a.header_y - b.header_y).abs() < 1e-6
        && (a.line_distance - b.line_distance).abs() < 1e-6
        && (a.header_font_size - b.header_font_size).abs() < 1e-6
        && a.header == b.header
        && a.text == b.text
        && a.headers == b.headers
        && (a.x - b.x).abs() < 1e-6
        && (a.y - b.y).abs() < 1e-6
        && (a.w - b.w).abs() < 1e-6
        && (a.h - b.h).abs() < 1e-6
        && (a.font_size - b.font_size).abs() < 1e-6
        && a.line_limit == b.line_limit
        && a.shape == b.shape
        && a.tail == b.tail
        && a.align == b.align
        && (a.alpha - b.alpha).abs() < 1e-6
        && a.color == b.color
        && a.text_color == b.text_color
        && a.name_plate == b.name_plate
        && a.caption == b.caption
        && a.chat_history == b.chat_history
        && a.is_dynamic == b.is_dynamic
        && a.mt_end == b.mt_end
        && a.fill_mode == b.fill_mode
        && a.fit_axis == b.fit_axis
        && a.curve_path == b.curve_path
        && a.vertical_align == b.vertical_align
        && (a.line_num_est - b.line_num_est).abs() < 1e-6
        && (a.text_rotate - b.text_rotate).abs() < 1e-6
}

pub(super) fn bubble_origin_dims(
    project: &Project,
    root: Option<&str>,
    b: &BubbleState,
    sw: f64,
    sh: f64,
) -> (f64, f64) {
    let media = media_lookup(project, &b.media)
        .or_else(|| media_lookup_for_path(project, &b.image));
    if !b.image.is_empty() {
        let fallback = if b.w > 0.0 && b.h > 0.0 {
            (b.w, b.h)
        } else {
            (sw, sh)
        };
        media_image_dims(project, root, media, &b.image, fallback)
    } else if b.w > 0.0 && b.h > 0.0 {
        (b.w, b.h)
    } else {
        (sw, sh)
    }
}

fn bubble_text_lines(text: &str, line_limit: usize) -> Vec<String> {
    let plain = crate::richtext::plain_text(text);
    let mut text = plain.as_str();
    if let Some(rest) = text.strip_prefix('^') {
        text = rest;
    }
    if text.contains('#') {
        return text.split('#').map(str::to_string).collect();
    }
    if line_limit > 0 {
        let chars: Vec<char> = text.chars().collect();
        if chars.len() > line_limit {
            return chars
                .chunks(line_limit)
                .map(|chunk| chunk.iter().collect())
                .collect();
        }
    }
    vec![text.to_string()]
}

pub(super) fn statement_for_line(project: &Project, line: usize) -> Option<&Statement> {
    project.script.iter().find(|s| s.line == line)
}

pub(super) fn asterisk_pause_for_line(project: &Project, line: usize) -> f64 {
    let mut pause = 20.0f64;
    for st in &project.script {
        if st.line > line {
            break;
        }
        if let StatementKind::Set { target, value } = &st.kind {
            if target.trim().eq_ignore_ascii_case("asterisk_pause") {
                if let Ok(v) = value
                    .as_text()
                    .trim()
                    .trim_matches(['\'', '"'])
                    .parse::<f64>()
                {
                    if v.is_finite() && v >= 0.0 {
                        pause = v;
                    }
                }
            }
        }
    }
    pause
}

pub(super) fn dynamic_bubble_target_dims(b: &BubbleState, img_w: f64, img_h: f64) -> (f64, f64) {
    let w = img_w.max(1.0);
    let h = img_h.max(1.0);
    let x1 = b.text_x.clamp(0.0, (w - 1.0).max(0.0));
    let y1 = b.text_y.clamp(0.0, (h - 1.0).max(0.0));
    let (raw_x2, raw_y2) = b
        .mt_end
        .unwrap_or((w.min(200.0), h.min(200.0)));
    let x2 = raw_x2.max(x1 + 1.0).min(w);
    let y2 = raw_y2.max(y1 + 1.0).min(h);
    let center_w = (x2 - x1).max(1.0);
    let center_h = (y2 - y1).max(1.0);
    let right_w = (w - x2).max(0.0);
    let bottom_h = (h - y2).max(0.0);

    let fs = if b.font_size.is_finite() && b.font_size > 0.0 {
        b.font_size
    } else {
        40.0
    };
    let line_distance = if b.line_distance.is_finite() && b.line_distance > 0.0 {
        b.line_distance
    } else {
        1.5
    };
    let lines = bubble_text_lines(&b.text, b.line_limit);
    let line_count = lines.len().max(1) as f64;
    // Echo renders text with pygame fonts; the kernel has no font metrics, so use a
    // deterministic CJK-ish estimate (full-width glyph = font size, ASCII = 0.55em).
    let line_height = fs * 1.25;
    let mut xlim = lines
        .iter()
        .map(|line| {
            line.chars()
                .map(|ch| if ch.is_ascii() { fs * 0.55 } else { fs })
                .sum::<f64>()
        })
        .fold(0.0f64, f64::max);
    let mut ylim = (line_count - 1.0) * fs * line_distance + line_height;
    match b.fit_axis.as_str() {
        // Echo DynamicBubble maps fit_axis=vertical to horizontal=0 (fixed width),
        // fit_axis=horizontal to vertical=0 (fixed height).
        "vertical" => xlim = center_w,
        "horizontal" => ylim = center_h,
        _ => {}
    }
    let width = (xlim + x1 + right_w).max(1.0).floor();
    let height = (ylim + y1 + bottom_h).max(1.0).floor();
    (width, height)
}
