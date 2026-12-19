//! 版面与资源解析：把媒体定义翻译成画布坐标。
//! 这里只算「几何与语义」，字形测量交给前端 Canvas（同一套换行规则）。
use crate::model::*;
use crate::motion;
use std::collections::BTreeMap;

/// 角色辨识色（暗色舞台下仍可区分）
pub const PALETTE: &[&str] = &[
    "#7FB3D5", "#D99A6C", "#A99BD8", "#82B49A", "#D98C9C", "#C9B46B",
];

pub fn color_for(name: &str) -> String {
    // 稳定哈希，保证同一角色在任何会话里颜色一致
    let mut h: u64 = 1469598103934665603;
    for b in name.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(1099511628211);
    }
    PALETTE[(h % PALETTE.len() as u64) as usize].to_string()
}

/// 气泡几何。Echo 的 Bubble 参数名不完全统一，这里做兼容读取。
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BubbleGeom {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub font_size: f64,
    /// 主文本自定义字体文件（Main_Text 的 fontfile）
    pub font: String,
    pub line_limit: usize,
    pub shape: String,
    pub tail: String,
    pub align: String,
    pub fill: String,
    pub text_color: String,
    #[serde(default)]
    pub text_style: serde_json::Value,
    pub name_plate: bool,
    pub caption: bool,
    pub effect: String,
    pub speed: f64,
    pub media: String,
    /// 回声工坊整图气泡
    pub image: String,
    pub image_scale: f64,
    pub text_x: f64,
    pub text_y: f64,
    pub header_x: f64,
    pub header_y: f64,
    pub line_distance: f64,
    pub header_font_size: f64,
    pub header_color: String,
    pub is_dynamic: bool,
    pub mt_end: Option<(f64, f64)>,
    pub fill_mode: String,
    pub fit_axis: String,
    pub headers: Vec<BubbleHeaderSlot>,
    pub main_hp_style: Option<HpLabelStyle>,
    pub glyphs: BTreeMap<String, String>,
    pub glyph_scale: f64,
    pub vertical_align: String,
    pub line_num_est: f64,
    #[serde(default)]
    pub text_rotate: f64,
    /// Main_Text 是否为 RichText（决定手动换行按 `[p]/[n]...` 还是 `^/#`）。
    #[serde(skip)]
    pub is_rich_text: bool,
}

/// ChatWindow 母窗的固定版面。消息本身仍由 `bubble_geom` 计算各自的子气泡样式。
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatWindowGeom {
    pub window: String,
    pub image: String,
    pub image_scale: f64,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub content_x: f64,
    pub content_y: f64,
    pub content_w: f64,
    pub content_h: f64,
    pub am_left: f64,
    pub am_right: f64,
    pub sub_distance: f64,
    pub sub_keys: Vec<String>,
    pub sub_bubbles: Vec<String>,
    pub sub_anime: Vec<String>,
    pub sub_align: Vec<String>,
}

pub fn default_bubble(tail: &str) -> BubbleGeom {
    match tail {
        "right" => BubbleGeom {
            x: 1010.0,
            y: 690.0,
            w: 810.0,
            h: 300.0,
            font_size: 34.0,
            font: String::new(),
            line_limit: 18,
            shape: "round".into(),
            tail: "right".into(),
            align: "left".into(),
            fill: "#F7F1E3".into(),
            text_color: "#221E1A".into(),
            text_style: serde_json::Value::Null,
            name_plate: true,
            caption: false,
            effect: "all".into(),
            speed: 220.0,
            media: String::new(),
            image: String::new(),
            image_scale: 1.0,
            text_x: 30.0,
            text_y: 24.0,
            header_x: 18.0,
            header_y: -36.0,
            line_distance: 1.2,
            header_font_size: 24.0,
            header_color: "#EDE7DA".into(),
            is_dynamic: false,
            mt_end: None,
            fill_mode: String::new(),
            fit_axis: String::new(),
            headers: Vec::new(),
            main_hp_style: None,
            glyphs: BTreeMap::new(),
            glyph_scale: 1.0,
            vertical_align: String::new(),
            line_num_est: 0.0,
            text_rotate: 0.0,
            is_rich_text: false,
        },
        "caption" => BubbleGeom {
            x: 250.0,
            y: 148.0,
            w: 1420.0,
            h: 226.0,
            font_size: 32.0,
            font: String::new(),
            line_limit: 32,
            shape: "caption".into(),
            tail: "none".into(),
            align: "left".into(),
            fill: "rgba(10,12,15,0.55)".into(),
            text_color: "#EDE7D9".into(),
            text_style: serde_json::Value::Null,
            name_plate: false,
            caption: true,
            effect: "all".into(),
            speed: 220.0,
            media: String::new(),
            image: String::new(),
            image_scale: 1.0,
            text_x: 30.0,
            text_y: 24.0,
            header_x: 18.0,
            header_y: -36.0,
            line_distance: 1.2,
            header_font_size: 24.0,
            header_color: "#EDE7DA".into(),
            is_dynamic: false,
            mt_end: None,
            fill_mode: String::new(),
            fit_axis: String::new(),
            headers: Vec::new(),
            main_hp_style: None,
            glyphs: BTreeMap::new(),
            glyph_scale: 1.0,
            vertical_align: String::new(),
            line_num_est: 0.0,
            text_rotate: 0.0,
            is_rich_text: false,
        },
        _ => BubbleGeom {
            x: 100.0,
            y: 690.0,
            w: 810.0,
            h: 300.0,
            font_size: 34.0,
            font: String::new(),
            line_limit: 18,
            shape: "round".into(),
            tail: "left".into(),
            align: "left".into(),
            fill: "#F7F1E3".into(),
            text_color: "#221E1A".into(),
            text_style: serde_json::Value::Null,
            name_plate: true,
            caption: false,
            effect: "all".into(),
            speed: 220.0,
            media: String::new(),
            image: String::new(),
            image_scale: 1.0,
            text_x: 30.0,
            text_y: 24.0,
            header_x: 18.0,
            header_y: -36.0,
            line_distance: 1.2,
            header_font_size: 24.0,
            header_color: "#EDE7DA".into(),
            is_dynamic: false,
            mt_end: None,
            fill_mode: String::new(),
            fit_axis: String::new(),
            headers: Vec::new(),
            main_hp_style: None,
            glyphs: BTreeMap::new(),
            glyph_scale: 1.0,
            vertical_align: String::new(),
            line_num_est: 0.0,
            text_rotate: 0.0,
            is_rich_text: false,
        },
    }
}

fn num_or(m: &MediaObject, keys: &[&str], fallback: f64) -> f64 {
    keys.iter().find_map(|k| m.f(k)).unwrap_or(fallback)
}

pub fn hp_label_style(m: &MediaObject) -> HpLabelStyle {
    // Echo Medias.py:513-537：HPLabel 默认黑字、heart.png / heart_shape.png、固定 line_limit=10。
    HpLabelStyle {
        fg_path: m
            .s("fg_path")
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("None"))
            .unwrap_or("./assets/heart.png")
            .to_string(),
        bg_path: m
            .s("bg_path")
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("None"))
            .unwrap_or("./assets/heart_shape.png")
            .to_string(),
        marker: m.s("marker").unwrap_or("A/B").to_string(),
        align: m.s("align").unwrap_or("left").to_string(),
        width: m.f("width").unwrap_or(0.0),
        repeat: m.f("repeat").unwrap_or(2.0),
        font_size: m.f("fontsize").or_else(|| m.f("font_size")).unwrap_or(40.0),
        color: media_color(m).unwrap_or_else(|| "#000000".into()),
    }
}

/// Echo Text/RichText 默认 line_limit=20；HPLabel 构造器固定 line_limit=10。
fn text_line_limit(t: &MediaObject, default: usize) -> usize {
    if t.media_type == "HPLabel" {
        10
    } else {
        t.i("line_limit")
            .filter(|v| *v >= 0)
            .map(|v| v as usize)
            .unwrap_or(default)
    }
}

pub fn richtext_glyphs(m: &MediaObject) -> (BTreeMap<String, String>, f64) {
    let mut map = BTreeMap::new();
    let keys = string_list(m, "sub_key");
    let icons = string_list(m, "sub_icon");
    for (idx, k) in keys.into_iter().enumerate() {
        if k.is_empty() {
            continue;
        }
        let icon = icons.get(idx).cloned().unwrap_or_default();
        map.insert(k, icon);
    }
    (map, m.f("scale").unwrap_or(1.0).max(0.05))
}

fn value_pair(v: &serde_json::Value) -> Option<(f64, f64)> {
    let a = v.as_array()?;
    Some((a.first()?.as_f64()?, a.get(1)?.as_f64()?))
}

pub fn curve_for_media(
    project: &Project,
    media: &MediaObject,
    start_frame: u64,
    moved: Option<&BTreeMap<String, (f64, f64)>>,
) -> Option<CurveTrack> {
    let name = media.s("pos")?.trim_start_matches('$');
    let curve = project
        .media
        .iter()
        .find(|m| m.name == name && m.media_type == "BezierCurve")?;
    let points = motion::evaluate_bezier_curve(project, curve, moved)?;
    Some(CurveTrack {
        start_frame,
        points,
    })
}

pub fn sprite_layers(
    project: &Project,
    media_name: &str,
    moved: Option<&BTreeMap<String, (f64, f64)>>,
) -> Vec<SpriteLayer> {
    let Some(m) = project
        .media
        .iter()
        .find(|m| m.name == media_name && m.media_type == "GroupedAnimation")
    else {
        return Vec::new();
    };
    let sub_names = string_list(m, "subanimation_list");
    let sub_poses = m
        .args
        .get("subanimation_current_pos")
        .and_then(|v| v.as_array());
    let mut out = Vec::with_capacity(sub_names.len());
    for (idx, name) in sub_names.iter().enumerate() {
        if name.is_empty() || name == "None" {
            continue;
        }
        let Some(sub_m) = project.media.iter().find(|x| x.name == *name) else {
            continue;
        };
        if sub_m.media_type == "GroupedAnimation" {
            for mut nested in sprite_layers(project, name, moved) {
                if let Some(ov_pos) = sub_poses
                    .and_then(|arr| arr.get(idx))
                    .and_then(|v| motion::resolve_value_pos(project, v, moved))
                {
                    nested.x += ov_pos.0;
                    nested.y += ov_pos.1;
                }
                out.push(nested);
            }
            continue;
        }
        let (mut geom, key) = sprite_geom(project, name, 0);
        if let Some((px, py)) = sub_poses
            .and_then(|arr| arr.get(idx))
            .and_then(|v| motion::resolve_value_pos(project, v, moved))
        {
            geom.x = px;
            geom.y = py;
        } else if let Some(mm) = moved.and_then(|mp| mp.get(name)) {
            geom.x = mm.0;
            geom.y = mm.1;
        }
        out.push(SpriteLayer {
            name: name.clone(),
            portrait: key,
            x: geom.x,
            y: geom.y,
            scale: if geom.mode == "natural" {
                geom.scale
            } else if geom.height > 0.0 {
                geom.height * geom.scale / 1000.0
            } else {
                geom.scale
            },
            fit: geom.mode,
        });
    }
    out
}

/// 气泡 Header_Text 引用的文本媒体名（Bubble 单头 / Balloon 多头）。
fn bubble_header_refs(project: &Project, geom: &BubbleGeom) -> Vec<Option<String>> {
    let Some((m, _)) = bubble_source(project, &geom.media) else {
        return Vec::new();
    };
    let pick = |s: &str| {
        let s = s.trim_start_matches('$');
        (!s.is_empty() && s != "None").then(|| s.to_string())
    };
    if m.media_type == "Balloon"
        || m.args
            .get("Header_Text")
            .is_some_and(|v| v.is_array())
    {
        string_list(m, "Header_Text")
            .into_iter()
            .map(|s| pick(&s))
            .collect()
    } else {
        m.s("Header_Text")
            .map(pick)
            .into_iter()
            .collect()
    }
}

fn header_is_rich(project: &Project, geom: &BubbleGeom, idx: usize) -> bool {
    bubble_header_refs(project, geom)
        .get(idx)
        .and_then(|r| r.as_deref())
        .and_then(|name| text_media(project, name))
        .is_some_and(|t| t.media_type == "RichText")
}

/// 头文本手动换行：普通 Text 按 Echo `Text.draw` 的 `^`/`#` 语义转成换行；
/// RichText 保持 `[p]/[n]/[r]/[#]` 标签由富文本解析器处理。
fn normalize_header_text(text: &str, is_rich: bool) -> String {
    if is_rich || (!text.contains('#') && !text.starts_with('^')) {
        return text.to_string();
    }
    text.strip_prefix('^').unwrap_or(text).replace('#', "\n")
}

/// 按 CharRow 解析单个或 Balloon 多列表 Header 槽位（`<table:...>` 修改字符表后由 runtime 调用）。
pub fn resolve_bubble_headers(
    project: &Project,
    geom: &BubbleGeom,
    row: Option<&CharRow>,
    fallback_header: &str,
) -> Vec<BubbleHeaderSlot> {
    if geom.headers.is_empty() {
        return Vec::new();
    }
    let parts: Vec<&str> = if fallback_header.contains('|') {
        fallback_header.split('|').collect()
    } else {
        vec![]
    };
    let rich_flags: Vec<bool> = (0..geom.headers.len())
        .map(|i| header_is_rich(project, geom, i))
        .collect();
    geom.headers
        .iter()
        .enumerate()
        .map(|(i, slot)| {
            let mut s = slot.clone();
            let text = if let Some(explicit) = parts.get(i) {
                (*explicit).to_string()
            } else if !slot.target.is_empty() {
                if let Some(r) = row {
                    r.get(&slot.target)
                        .filter(|v| !v.is_empty() && *v != "NA")
                        .map(str::to_string)
                        .unwrap_or_else(|| {
                            if i == 0 && parts.is_empty() {
                                fallback_header.to_string()
                            } else {
                                String::new()
                            }
                        })
                } else if i == 0 {
                    fallback_header.to_string()
                } else {
                    String::new()
                }
            } else if i == 0 {
                fallback_header.to_string()
            } else {
                String::new()
            };
            let is_rich = rich_flags.get(i).copied().unwrap_or(false);
            s.text = normalize_header_text(&text, is_rich);
            s
        })
        .collect()
}

/// Echo `Pos`/`FreePos` 构造器用 `int()` 截断坐标（向零取整），单参数时 `x=y`。
fn echo_coord_pair(v: &serde_json::Value) -> Option<(f64, f64)> {
    let a = v.as_array()?;
    let x = a.first()?.as_f64()?.trunc();
    let y = a.get(1).and_then(|v| v.as_f64()).unwrap_or(x).trunc();
    Some((x, y))
}

/// 对齐 Echo `PosGrid.make_grid()` / `__getitem__` 的网格求值：
/// - 校验 `pos < end` 且步数 > 0（原版构造器抛异常）；
/// - `np.mgrid` 每轴点数 = `ceil(step)`（允许小数步数），坐标 `astype(int)` 向零截断；
/// - 负下标按 numpy 语义回绕，越界高下标夹到末项（摸工坊保留容错，原版抛 IndexError）。
pub fn resolve_pos_grid_echo(grid: &MediaObject, col_i: i64, row_j: i64) -> Option<(f64, f64)> {
    if grid.media_type != "PosGrid" {
        return None;
    }
    let pos = grid.args.get("pos").and_then(echo_coord_pair)?;
    let end = grid.args.get("end").and_then(echo_coord_pair)?;
    if pos.0 >= end.0 || pos.1 >= end.1 {
        return None;
    }
    let x_step = grid.f("x_step").unwrap_or(1.0);
    let y_step = grid.f("y_step").unwrap_or(1.0);
    if !x_step.is_finite() || !y_step.is_finite() || x_step <= 0.0 || y_step <= 0.0 {
        return None;
    }
    let nx = (x_step.ceil() as i64).max(1);
    let ny = (y_step.ceil() as i64).max(1);
    let wrap = |k: i64, n: i64| -> i64 {
        let k = if k < 0 { k + n } else { k };
        k.clamp(0, n - 1)
    };
    let i = wrap(col_i, nx) as f64;
    let j = wrap(row_j, ny) as f64;
    let x = (pos.0 + i * (end.0 - pos.0) / x_step) as i64 as f64;
    let y = (pos.1 + j * (end.1 - pos.1) / y_step) as i64 as f64;
    Some((x, y))
}

fn resolve_grid_ref_echo(project: &Project, raw: &str) -> Option<(f64, f64)> {
    let s = raw.trim().trim_start_matches('$');
    let lb = s.find('[')?;
    let rb = s.rfind(']')?;
    if rb <= lb {
        return None;
    }
    let name = s[..lb].trim();
    let inner = &s[lb + 1..rb];
    let (a, b) = inner.split_once(',')?;
    let i = a.trim().parse::<i64>().ok()?;
    let j = b.trim().parse::<i64>().ok()?;
    let grid = project
        .media
        .iter()
        .find(|m| m.name == name && m.media_type == "PosGrid")?;
    resolve_pos_grid_echo(grid, i, j)
}

fn resolve_pos_value_echo(
    project: &Project,
    val: &serde_json::Value,
    depth: u8,
) -> Option<(f64, f64)> {
    if depth > 8 {
        return None;
    }
    match val {
        serde_json::Value::Array(_) => echo_coord_pair(val),
        serde_json::Value::Object(o) => {
            let kind = o.get("type")?.as_str()?;
            if kind == "Pos" || kind == "FreePos" {
                return resolve_pos_value_echo(project, o.get("pos")?, depth + 1);
            }
            if kind == "subscript" {
                let name = o.get("object")?.as_str()?.trim_start_matches('$');
                let idx = o.get("index")?.as_array()?;
                let i = idx.first()?.as_i64()?;
                let j = idx.get(1)?.as_i64()?;
                let grid = project
                    .media
                    .iter()
                    .find(|m| m.name == name && m.media_type == "PosGrid")?;
                return resolve_pos_grid_echo(grid, i, j);
            }
            None
        }
        serde_json::Value::String(s) => {
            if let Some(pt) = resolve_grid_ref_echo(project, s) {
                return Some(pt);
            }
            let name = s.trim().trim_start_matches('$');
            let m = project.media.iter().find(|m| m.name == name)?;
            let raw = m.args.get("pos").or_else(|| m.args.get("position"))?;
            resolve_pos_value_echo(project, raw, depth + 1)
        }
        _ => None,
    }
}

// 角色表里的“聊天窗:子键”不是普通的媒体名。保留原名用于写回，
// 只在计算几何时取对应子气泡和聊天窗的内容区原点。
fn media_pos(project: &Project, media: &MediaObject) -> Option<(f64, f64)> {
    if media.s("type") == Some("subscript") {
        let name = media.s("object")?.trim_start_matches('$');
        let idx = media.args.get("index")?.as_array()?;
        let i = idx.first()?.as_i64()?;
        let j = idx.get(1)?.as_i64()?;
        let grid = project
            .media
            .iter()
            .find(|m| m.name == name && m.media_type == "PosGrid")?;
        return resolve_pos_grid_echo(grid, i, j);
    }
    let raw = media.args.get("pos").or_else(|| media.args.get("position"));
    if let Some(raw) = raw {
        // PosGrid 下标优先走 Echo 回绕/小数步数规则；嵌套 Pos() 对象也要能解析。
        if let Some(s) = raw.as_str() {
            if let Some(pt) = resolve_grid_ref_echo(project, s) {
                return Some(pt);
            }
        }
        if raw.is_object() {
            if let Some(pt) = resolve_pos_value_echo(project, raw, 0) {
                return Some(pt);
            }
        }
    }
    if let Some((x, y)) = motion::resolve_media_pos(project, media, None) {
        return Some((x.trunc(), y.trunc()));
    }
    let raw = raw?;
    resolve_pos_value_echo(project, raw, 0)
}
pub fn bubble_source<'a>(
    project: &'a Project,
    key: &str,
) -> Option<(&'a MediaObject, Option<(f64, f64)>)> {
    if let Some(m) = project.media.iter().find(|m| m.name == key) {
        return Some((m, None));
    }
    let (name, sub) = key.split_once(':')?;
    let window = project
        .media
        .iter()
        .find(|m| m.name == name && m.media_type == "ChatWindow")?;
    let idx = window
        .args
        .get("sub_key")?
        .as_array()?
        .iter()
        .position(|x| x.as_str() == Some(sub))?;
    let target = window
        .args
        .get("sub_Bubble")?
        .get(idx)?
        .as_str()?
        .trim_start_matches('$');
    let bubble = project.media.iter().find(|m| {
        m.name == target
            && matches!(
                m.media_type.as_str(),
                "Bubble" | "Balloon" | "DynamicBubble"
            )
    })?;
    let (x, y) = media_pos(project, window).unwrap_or_default();
    let (dx, dy) = window.pair("sub_pos").unwrap_or_default();
    Some((bubble, Some((x + dx, y + dy))))
}

fn string_list(m: &MediaObject, key: &str) -> Vec<String> {
    m.args
        .get(key)
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .map(|v| match v {
                    serde_json::Value::String(s) => s.trim_start_matches('$').to_string(),
                    serde_json::Value::Null => String::new(),
                    other => other
                        .to_string()
                        .trim_matches('"')
                        .trim_start_matches('$')
                        .to_string(),
                })
                .collect()
        })
        .unwrap_or_default()
}

/// 解析聊天窗母窗、内容区和各子键。只接受已定义的 ChatWindow；普通 Bubble 不走这里。
pub fn chat_window_geom(project: &Project, name: &str) -> Option<ChatWindowGeom> {
    let name = name.split_once(':').map(|(n, _)| n).unwrap_or(name);
    let window = project
        .media
        .iter()
        .find(|m| m.name == name && m.media_type == "ChatWindow")?;
    let (x, y) = media_pos(project, window).unwrap_or_default();
    let (sub_x, sub_y) = window.pair("sub_pos").unwrap_or((0.0, 0.0));
    let (sub_end_x, sub_end_y) = window.pair("sub_end").unwrap_or((0.0, 0.0));
    let image = window
        .s("filepath")
        .or_else(|| window.s("image"))
        .filter(|p| *p != "None" && !p.is_empty())
        .unwrap_or_default()
        .to_string();
    let w = sub_end_x.max(1.0);
    let h = sub_end_y.max(1.0);
    Some(ChatWindowGeom {
        window: window.name.clone(),
        image,
        image_scale: window.f("scale").unwrap_or(1.0),
        x,
        y,
        w,
        h,
        content_x: x + sub_x,
        content_y: y + sub_y,
        content_w: (sub_end_x - sub_x).max(1.0),
        content_h: (sub_end_y - sub_y).max(1.0),
        am_left: window.f("am_left").unwrap_or(0.0),
        am_right: window.f("am_right").unwrap_or(w),
        sub_distance: window.f("sub_distance").unwrap_or(50.0),
        sub_keys: string_list(window, "sub_key"),
        sub_bubbles: string_list(window, "sub_Bubble"),
        sub_anime: string_list(window, "sub_Anime"),
        sub_align: string_list(window, "sub_align"),
    })
}

/// `键#显示名` 是回声聊天窗放消息时的头文本格式。
pub fn split_chat_header(header: &str) -> (String, String) {
    match header.split_once('#') {
        Some((key, shown)) => (key.trim().to_string(), shown.to_string()),
        None => (String::new(), header.to_string()),
    }
}

/// 计算一条聊天消息的子气泡样式、对齐和同侧头像。
/// 子键无效、子气泡媒体不存在或类型不对时返回 None，由编译器给出诊断并退回普通气泡。
pub fn chat_message_geom(
    project: &Project,
    window_name: &str,
    key: &str,
    header: &str,
    text: &str,
    effect: &str,
) -> Option<(BubbleGeom, String, String)> {
    let cw = chat_window_geom(project, window_name)?;
    let idx = cw.sub_keys.iter().position(|k| k == key)?;
    let bubble_name = cw.sub_bubbles.get(idx).filter(|s| !s.is_empty())?;
    let bubble = project.media.iter().find(|m| {
        m.name == *bubble_name
            && matches!(
                m.media_type.as_str(),
                "Bubble" | "Balloon" | "DynamicBubble"
            )
    })?;
    let geom = bubble_geom(project, &bubble.name, header, text, effect);
    // 消息在内容区里的 x/y 由前端根据真实文字和图片高度从底部排版；
    // 这里保留子气泡自身的内容偏移和样式。
    let align = cw
        .sub_align
        .get(idx)
        .filter(|s| s.as_str() == "right")
        .map(|_| "right".to_string())
        .unwrap_or_else(|| "left".into());
    let animation = cw
        .sub_anime
        .get(idx)
        .filter(|name| !name.is_empty() && name.as_str() != "None")
        .and_then(|name| project.media.iter().find(|m| m.name == *name))
        .and_then(|m| m.s("filepath").or_else(|| m.s("image")))
        .map(|p| p.strip_prefix("char:").unwrap_or(p).to_string())
        .unwrap_or_default();
    Some((geom, align, animation))
}

pub fn bubble_geom(
    project: &Project,
    media_name: &str,
    header: &str,
    text: &str,
    effect: &str,
) -> BubbleGeom {
    let Some((m, origin)) = bubble_source(project, media_name) else {
        // 找不到气泡定义：按旁白/普通自动挑一个，让预览仍然可用
        let tail = if header.is_empty() || header == "KP" || header == "旁白" {
            "caption"
        } else {
            "left"
        };
        let mut g = default_bubble(tail);
        g.media = media_name.to_string();
        g.effect = effect.to_string();
        return g;
    };
    let tail = m.s("tail").or_else(|| m.s("tail_side")).unwrap_or_else(|| {
        if header.is_empty() || header == "KP" || header == "旁白" {
            "caption"
        } else {
            "left"
        }
    });
    let mut g = default_bubble(tail);
    g.media = media_name.to_string();
    let echo_type = matches!(
        m.media_type.as_str(),
        "Bubble" | "Balloon" | "DynamicBubble"
    );
    let has_fp_key = m.args.contains_key("filepath") || m.args.contains_key("image");
    // 旧原生工程气泡（带 size/shape/fill 等原生参数）沿用摸工坊原生框与行距；
    // 回声风格气泡（Echo 导出，仅带 pos/Main_Text/Header_Text/align/line_distance 等）才套 Echo 默认值。
    let native_style = [
        "size",
        "width",
        "height",
        "shape",
        "tail",
        "tail_side",
        "fill",
        "name_plate",
        "caption",
        "font_size",
        "fontsize",
        "line_limit",
    ]
    .iter()
    .any(|k| m.args.contains_key(*k));
    // 回声工坊气泡默认值（Medias.py: Bubble/Balloon 构造参数）：
    // pos=(0,0)、mt_pos/ht_pos=(0,0)、align=left、vertical_align=top、line_distance=1.5、line_num_est=4，
    // Main_Text 默认 Text(fontsize=40,line_limit=20,color=black)。
    if echo_type && !native_style {
        g.x = 0.0;
        g.y = 0.0;
        g.text_x = 0.0;
        g.text_y = 0.0;
        g.header_x = 0.0;
        g.header_y = 0.0;
        g.align = "left".into();
        g.vertical_align = "top".into();
        g.line_distance = 1.5;
        g.line_num_est = 4.0;
        g.font_size = 40.0;
        g.line_limit = 20;
        g.text_color = "#000000".into();
        g.header_font_size = 40.0;
        g.header_color = "#000000".into();
        // Echo Bubble 没有 name_plate 概念：只有 Header_Text 存在时才画头文本。
        g.name_plate = false;
        g.caption = false;
    }
    if let Some((x, y)) = origin.or_else(|| media_pos(project, m)) {
        g.x = x;
        g.y = y;
    }
    let mut no_bubble_image = false;
    let raw_fp = m.s("filepath").or_else(|| m.s("image"));
    // 回声 MediaObj.__init__：filepath 缺省 / None -> 空图；但对摸工坊旧原生气泡（无 filepath 且带 size/shape/fill 等原生参数）保留原生绘制框。
    if raw_fp.is_none() && echo_type && (has_fp_key || !native_style) {
        no_bubble_image = true;
        g.image = String::new();
        g.shape = "none".into();
        g.name_plate = false;
        g.caption = false;
    }
    if let Some(img) = raw_fp {
        // 回声 MediaObj.__init__：filepath 为 None / '' / 'None' / cmap 内置色键时均为空图。
        // Bubble 对 empty/black/white/greenscreen/notetext 一律使用 1920×1080 全透明底，
        // 只保留文本绘制（与 Background 的纯色填充不同）。
        if matches!(
            img.trim().to_ascii_lowercase().as_str(),
            "" | "empty" | "black" | "white" | "greenscreen" | "notetext" | "none" | "na"
        ) {
            no_bubble_image = true;
            g.image = String::new();
            g.shape = "none".into();
            g.name_plate = false;
            g.caption = false;
        } else if !img.eq_ignore_ascii_case("none") && !img.is_empty() {
            g.image = img.to_string();
            g.image_scale = m.f("scale").unwrap_or(1.0);
            g.shape = "image".into();
            g.name_plate = false;
            g.caption = false;
            g.w = 0.0;
            g.h = 0.0;
        }
    }
    g.text_rotate = m.f("mt_rotate").unwrap_or(0.0);
    if let Some((x, y)) = m.pair("mt_pos") {
        g.text_x = x;
        g.text_y = y;
    }
    if m.media_type == "DynamicBubble" {
        g.is_dynamic = true;
        g.mt_end = m.pair("mt_end");
        g.fill_mode = m.s("fill_mode").unwrap_or("stretch").to_string();
        g.fit_axis = m.s("fit_axis").unwrap_or("free").to_string();
    }
    if let Some((x, y)) = m.pair("ht_pos") {
        g.header_x = x;
        g.header_y = y;
    }
    if let Some(ld) = m.f("line_distance") {
        g.line_distance = ld;
    }
    if let Some(s) = m.s("vertical_align") {
        g.vertical_align = s.to_string();
    }
    if let Some(n) = m.f("line_num_est") {
        g.line_num_est = n.max(0.0);
    }
    if let Some(s) = m.s("align") {
        g.align = s.to_string();
    }
    if let Some(t) = m.s("Main_Text").and_then(|n| text_media(project, n)) {
        g.is_rich_text = t.media_type == "RichText";
        g.text_style = crate::rules::text_style(&t.media_type, &serde_json::json!(t.args));
        g.font_size = t
            .f("fontsize")
            .or_else(|| t.f("font_size"))
            .unwrap_or(g.font_size);
        // 主文本自定义字体（回声工坊 Text.fontfile）
        if let Some(ff) = t.s("fontfile").or_else(|| t.s("font_file")) {
            if !ff.is_empty() && !ff.eq_ignore_ascii_case("None") {
                g.font = ff.to_string();
            }
        }
        g.line_limit = text_line_limit(t, 20);
        if let Some(c) = media_color(t) {
            g.text_color = c;
        }
        if t.media_type == "HPLabel" {
            g.main_hp_style = Some(hp_label_style(t));
        } else if t.media_type == "RichText" {
            let (glyphs, gs) = richtext_glyphs(t);
            g.glyphs = glyphs;
            g.glyph_scale = gs;
        }
    }
    if let Some(t) = m.s("Header_Text").and_then(|n| text_media(project, n)) {
        g.header_font_size = num_or(t, &["fontsize", "font_size"], g.header_font_size);
        let h_font = t
            .s("fontfile")
            .or_else(|| t.s("font_file"))
            .filter(|ff| !ff.is_empty() && !ff.eq_ignore_ascii_case("None"))
            .unwrap_or("")
            .to_string();
        let h_limit = text_line_limit(t, 20);
        if let Some(c) = media_color(t) {
            g.header_color = c;
        }
        let ht_hp = (t.media_type == "HPLabel").then(|| hp_label_style(t));
        let align = m.s("head_align").unwrap_or("left").to_string();
        let target = m.s("ht_target").unwrap_or("Name").to_string();
        let rot = m.f("ht_rotate").unwrap_or(0.0);
        g.headers = vec![BubbleHeaderSlot {
            text: String::new(),
            x: g.header_x,
            y: g.header_y,
            rotate: rot,
            align,
            font_size: g.header_font_size,
            line_limit: h_limit,
            color: g.header_color.clone(),
            target,
            font: h_font.clone(),
            hp_style: ht_hp,
            text_style: crate::rules::text_style(&t.media_type, &serde_json::json!(t.args)),
        }];
    } else if m.media_type == "Balloon" || m.args.get("Header_Text").is_some_and(|v| v.is_array()) {
        let header_refs = string_list(m, "Header_Text");
        let ht_poses = m
            .args
            .get("ht_pos")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let ht_rotates = m
            .args
            .get("ht_rotate")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let ht_targets = string_list(m, "ht_target");
        let head_aligns = string_list(m, "head_align");
        for (i, href) in header_refs.iter().enumerate() {
            if href.is_empty() || href == "None" {
                continue;
            }
            let tm = text_media(project, href);
            let (hx, hy) = ht_poses.get(i).and_then(value_pair).unwrap_or((0.0, 0.0));
            let rot = ht_rotates.get(i).and_then(|v| v.as_f64()).unwrap_or(0.0);
            let target = ht_targets
                .get(i)
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| "Name".into());
            let align = head_aligns
                .get(i)
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| "left".into());
            let fsize = tm
                .and_then(|t| t.f("fontsize").or_else(|| t.f("font_size")))
                .unwrap_or(g.header_font_size);
            let h_limit = tm.map(|t| text_line_limit(t, 20)).unwrap_or(20);
            let color = tm
                .and_then(media_color)
                .unwrap_or_else(|| g.header_color.clone());
            let hp_style = tm.and_then(|t| (t.media_type == "HPLabel").then(|| hp_label_style(t)));
            let h_font = tm
                .and_then(|t| t.s("fontfile").or_else(|| t.s("font_file")))
                .filter(|ff| !ff.is_empty() && !ff.eq_ignore_ascii_case("None"))
                .unwrap_or("")
                .to_string();
            if i == 0 {
                g.header_x = hx;
                g.header_y = hy;
                g.header_font_size = fsize;
                g.header_color = color.clone();
            }
            g.headers.push(BubbleHeaderSlot {
                text: String::new(),
                x: hx,
                y: hy,
                rotate: rot,
                align,
                font_size: fsize,
                line_limit: h_limit,
                color,
                target,
                font: h_font,
                hp_style,
                text_style: tm
                    .map(|t| crate::rules::text_style(&t.media_type, &serde_json::json!(t.args)))
                    .unwrap_or_default(),
            });
        }
    }
    if let Some((w, h)) = m.pair("size") {
        g.w = w;
        g.h = h;
    }
    g.w = num_or(m, &["width", "w"], g.w);
    g.h = num_or(m, &["height", "h"], g.h);
    g.font_size = num_or(m, &["font_size", "fontsize", "fs"], g.font_size);
    g.line_limit = m
        .i("line_limit")
        .or_else(|| m.i("lineLimit"))
        .unwrap_or(g.line_limit as i64) as usize;
    if let Some(s) = m.s("shape") {
        g.shape = s.to_string();
    }
    if let Some(s) = m.s("fill").or_else(|| m.s("color")) {
        g.fill = s.to_string();
    }
    if let Some(s) = m.s("text_color").or_else(|| m.s("fg")) {
        g.text_color = s.to_string();
    }
    if g.image.is_empty() {
        g.name_plate = m
            .args
            .get("name_plate")
            .map(|v| v.as_bool().unwrap_or(v.as_str() != Some("false")))
            .unwrap_or(g.name_plate);
        g.caption = m
            .args
            .get("caption")
            .map(|v| v.as_bool().unwrap_or(v.as_str() == Some("true")))
            .unwrap_or(g.caption);
    }
    if no_bubble_image && m.pair("size").is_none() && m.f("width").or(m.f("w")).is_none() {
        // 回声 Bubble(filepath='empty' 等内置色键)：media = Surface(1920×1080, SRCALPHA) 全透明，
        // scale 固定 1.0，size = 舞台尺寸；文本仍按 mt_pos/ht_pos 与 line_limit 落位。
        let stage_w = project.config.width.max(1) as f64;
        let stage_h = project.config.height.max(1) as f64;
        g.w = stage_w;
        g.h = stage_h;
    }
    g.effect = effect.to_string();
    let _ = text;
    g
}

fn text_media<'a>(project: &'a Project, name: &str) -> Option<&'a MediaObject> {
    let n = name.trim_start_matches('$');
    project.media.iter().find(|m| {
        m.name == n
            && matches!(
                m.media_type.as_str(),
                "Text" | "RichText" | "StrokeText" | "HPLabel"
            )
    })
}

fn media_color(m: &MediaObject) -> Option<String> {
    if let Some(arr) = m.args.get("color").and_then(|v| v.as_array()) {
        let r = arr.first()?.as_i64()?;
        let g = arr.get(1)?.as_i64()?;
        let b = arr.get(2)?.as_i64()?;
        let a = arr.get(3).and_then(|v| v.as_i64()).unwrap_or(255) as f64 / 255.0;
        return Some(format!("rgba({},{},{},{:.2})", r, g, b, a));
    }
    m.s("color").map(|s| s.to_string())
}

/// 立绘位置：底部锚点 + 目标高度。Echo 用左上角坐标，这里用“脚下中心点”，
/// 更符合平面舞台的构图习惯；导出到 Echo 时由适配层换算。
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpriteGeom {
    pub x: f64,
    pub y: f64,
    pub height: f64,
    pub scale: f64,
    pub anchor: String,
    /// natural = 原图像素 × scale；height = 1000 高度归一化
    pub mode: String,
}

pub fn sprite_geom(project: &Project, media_name: &str, slot: usize) -> (SpriteGeom, String) {
    let fallback_x = if slot == 0 { 470.0 } else { 1470.0 };
    let fallback = SpriteGeom {
        x: fallback_x,
        y: 1080.0,
        height: 1000.0,
        scale: 1.0,
        anchor: "bottom".into(),
        mode: "height".into(),
    };
    let Some(m) = project.media.iter().find(|m| m.name == media_name) else {
        return (fallback, String::new());
    };
    let mut g = fallback;
    if let Some((x, y)) = media_pos(project, m) {
        g.x = x;
        g.y = y;
    }
    g.scale = num_or(m, &["scale"], 1.0);
    g.mode = if m.args.get("height").is_some() {
        "height".into()
    } else {
        "natural".into()
    };
    g.height = num_or(m, &["height", "size"], g.height);
    if let Some(a) = m.s("anchor") {
        g.anchor = a.to_string();
    }
    let key = m
        .s("filepath")
        .or_else(|| m.s("image"))
        .map(|s| s.strip_prefix("char:").unwrap_or(s).to_string())
        .unwrap_or_default();
    if m.media_type == "GroupedAnimation" {
        g.x = 0.0;
        g.y = 0.0;
        g.mode = "natural".into();
        g.scale = 1.0;
    }
    (g, key)
}

/// 若媒体是 `Sprite`，导出眨眼/口型音量同步元数据。
pub fn sprite_anim_meta(
    project: &Project,
    media_name: &str,
    voice_asset: &str,
    voice_delay: u64,
) -> Option<SpriteAnimMeta> {
    let m = project
        .media
        .iter()
        .find(|m| m.name == media_name && m.media_type == "Sprite")?;
    Some(SpriteAnimMeta {
        eye: m
            .s("eyepath")
            .or_else(|| m.s("eyedict"))
            .filter(|s| !s.is_empty() && *s != "None")
            .unwrap_or("")
            .to_string(),
        mouth: m
            .s("mouthpath")
            .or_else(|| m.s("mouthdict"))
            .filter(|s| !s.is_empty() && *s != "None")
            .unwrap_or("")
            .to_string(),
        // Echo Sprite.py 直接使用 tick/blink_mean/blink_std，不做范围夹紧。
        tick: m.i("tick").unwrap_or(1).max(0) as u32,
        blink_mean: m.f("blink_mean").unwrap_or(4.0),
        blink_std: m.f("blink_std").unwrap_or(1.0),
        voice_asset: voice_asset.to_string(),
        voice_delay,
    })
}

/// 角色 -> 立绘资源键。优先角色表差分，再退默认，再退前缀。
pub fn portrait_for(project: &Project, name: &str, subtype: &str) -> (String, String) {
    let map = project.portraits.get(name);
    let pick = |k: &str| {
        map.and_then(|m| m.get(k))
            .cloned()
            .filter(|s| !s.is_empty())
    };
    let key = pick(subtype)
        .or_else(|| pick("default"))
        .or_else(|| map.and_then(|m| m.values().next().cloned()))
        .unwrap_or_default();
    (key, subtype.to_string())
}

/// 背景资源键
pub fn background_key(project: &Project, name: &str) -> String {
    if let Some(m) = project.media.iter().find(|m| m.name == name) {
        if let Some(p) = m.s("filepath").or_else(|| m.s("image")) {
            return p.strip_prefix("bg:").unwrap_or(p).to_string();
        }
        if let Some(p) = m.s("key") {
            return p.to_string();
        }
    }
    name.to_string()
}

/// 扩展命令的 key=value 解析，支持逗号与竖线分隔，值可省略（视为 1）
pub fn parse_kv(body: &str) -> Vec<(String, String)> {
    body.split([',', '|'])
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .map(|p| match p.split_once('=') {
            Some((k, v)) => (k.trim().to_string(), v.trim().to_string()),
            None => (p.trim().to_string(), "1".to_string()),
        })
        .collect()
}

pub fn wave_amount(v: &str) -> f64 {
    match v {
        "off" | "none" | "clear" | "0" => 0.0,
        "light" => 0.35,
        "heavy" => 1.0,
        "max" => 1.6,
        other => other.parse::<f64>().unwrap_or(1.0),
    }
}

/// 回声工坊媒体实例语义快照（外部 oracle 对齐用）。
///
/// 与 tools/parity/echo_oracle.py 导出的 media 字段同构：
/// 每个媒体给出 class / filepath / scale / size / origin_size / pos / line_distance / get_pos。
/// 这是厘米级复刻的核心锚点：Echo 自身执行媒体定义后实例化的真实语义，
/// 与摸工坊内核按 Echo 规则算出的语义在这里逐字段对齐。
///
/// 说明：
/// - 内置色键（empty/black/white/greenscreen/notetext/none）与缺省 filepath，
///   Echo 统一造 1920×1080 全透明/纯色 Surface 且强制 scale=1.0；必须精确对齐。
/// - 图片类的 origin_size / size 需要解码像素，内核不解码，导出 null 由差分白名单忽略。
/// - get_pos.g0.scale = pos + size（Echo MediaObj.get_pos 语义），仅当 size 可得时给出。
const ECHO_COLOR_KEYS: &[&str] = &[
    "empty",
    "black",
    "white",
    "greenscreen",
    "notetext",
    "none",
    "na",
];

fn echo_is_color_key(m: &MediaObject) -> bool {
    let fp = m
        .s("filepath")
        .or_else(|| m.s("image"))
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    fp.is_empty() || ECHO_COLOR_KEYS.contains(&fp.as_str())
}

/// 是否像 Echo 那样造整屏 Surface（空图/内置色键，且媒体类是底图类）。
/// 注意：Animation/Sprite 的 filepath='empty' 走 load_emtpy()，造 0×0 空图，不属于整屏 Surface。
fn echo_stage_surface(m: &MediaObject) -> bool {
    matches!(
        m.media_type.as_str(),
        "Bubble" | "Balloon" | "DynamicBubble" | "ChatWindow" | "Background"
    ) && echo_is_color_key(m)
}

/// filepath 是空图/色键（含 Animation/Sprite 的 empty → 0×0）。
fn echo_empty_file(m: &MediaObject) -> bool {
    echo_is_color_key(m)
}

/// 哪些媒体类参与几何语义快照比对。其余类（Text/Pos/Bezier/Audio/HPLabel/RichText…）
/// 的 size/scale 是类特有语义（如 Text.size=字号），与图片几何无关，统一跳过避免伪差异。
fn echo_geometry_media(m: &MediaObject) -> bool {
    matches!(
        m.media_type.as_str(),
        "Bubble"
            | "Balloon"
            | "DynamicBubble"
            | "ChatWindow"
            | "Background"
            | "Animation"
            | "Sprite"
    )
}

pub fn media_semantics_snapshot(project: &Project) -> BTreeMap<String, serde_json::Value> {
    media_semantics_snapshot_with_sizes(project, &BTreeMap::new())
}

/// 与 media_semantics_snapshot 相同，但对图片类接受外部传入的客观像素尺寸
/// （key=媒体名，value=(原图宽, 原图高)）。尺寸读取是纯事实，缩放/几何规则仍由本函数
/// 按回声工坊语义计算，供 parity oracle 做真正的外部语义差分。
pub fn media_semantics_snapshot_with_sizes(
    project: &Project,
    image_sizes: &BTreeMap<String, (f64, f64)>,
) -> BTreeMap<String, serde_json::Value> {
    use serde_json::json;
    let mut out = BTreeMap::new();
    let (stage_w, stage_h) = (project.config.width as f64, project.config.height as f64);
    for m in &project.media {
        if m.media_type == "comment" {
            continue;
        }
        // 非几何类（Text/Pos/Bezier/Audio/HPLabel/RichText…）的 size/scale 是类特有语义
        // （如 Text.size=字号、Pos 无 scale），与图片/底图几何无关；语义快照只记 class，
        // 避免把不同含义的字段强行对齐产生伪差异。
        if !echo_geometry_media(m) {
            out.insert(m.name.clone(), json!({"class": m.media_type}));
            continue;
        }
        let is_surface = echo_stage_surface(m);
        let is_empty = echo_empty_file(m);
        // Echo 媒体类构造默认 pos=(0,0)（Medias.py），不是 None。
        let mut pos = media_pos(project, m);
        if pos.is_none() {
            pos = Some((0.0, 0.0));
        }
        let pos_json = pos.map(|(x, y)| json!([x, y]));

        let scale = if is_empty {
            1.0 // Echo 空图分支（含 Animation.load_emtpy）强制 scale=1.0
        } else {
            m.f("scale").unwrap_or(1.0).max(0.05)
        };
        // size / origin_size：
        // - 整屏 Surface（Bubble/Background/... 空图）：投影尺寸 1920×1080
        // - Animation/Sprite 空图：load_emtpy() 造 0×0
        // - 真实图片：size = 原图 × scale（Echo MediaObj.zoom）
        let (size, origin_size): (Option<[f64; 2]>, Option<[f64; 2]>) = if is_surface {
            (Some([stage_w, stage_h]), Some([stage_w, stage_h]))
        } else if is_empty {
            (Some([0.0, 0.0]), Some([0.0, 0.0]))
        } else if let Some(&(ow, oh)) = image_sizes.get(&m.name) {
            (
                Some([(ow * scale).floor(), (oh * scale).floor()]),
                Some([ow, oh]),
            )
        } else {
            (None, None)
        };

        let mut info = json!({
            "class": m.media_type,
            "scale": scale,
            "pos": pos_json,
        });
        if let Some(sz) = size {
            info["size"] = json!([sz[0], sz[1]]);
            info["origin_size"] = json!([origin_size.unwrap()[0], origin_size.unwrap()[1]]);
        } else {
            info["size"] = json!(null);
            info["origin_size"] = json!(null);
        }
        // get_pos：Echo g0 = pos + size（绿点右下角）；blue.b0/b1.. 为文本锚点。
        let mut gp = json!({});
        if let (Some((px, py)), Some(sz)) = (pos, size) {
            gp["green"] = json!({"g0": {"pos": [px, py], "scale": [px + sz[0], py + sz[1]]}});
        }
        // 气泡蓝锚点，严格对齐 Medias.py 三类 get_pos：
        // - Bubble: b0 = Main_Text 矩形（默认 Text(40,20)、mt_pos=(0,0)，总有）；b1 = 单个 Header_Text 矩形。
        // - Balloon: b0 + b1..bn（Header_Text 为列表，每个真实 Text 头一个）。
        // - DynamicBubble: 无 b0（主文本锚点走 magenta.m0）；仅 b1 = 单个 Header_Text 矩形。
        // b0: mt_pos → [mt_pos.x + line_limit*fs, mt_pos.y + line_distance*fs*line_num_est]
        // bN: ht_pos[i] → [ht_pos[i].x + line_limit*fs, ht_pos[i].y + fs*1.5]；ht_pos 缺省 (0,0)。
        if matches!(
            m.media_type.as_str(),
            "Bubble" | "Balloon" | "DynamicBubble"
        ) {
            let mut blue = serde_json::Map::new();
            if m.media_type != "DynamicBubble" {
                let mt = m
                    .args
                    .get("mt_pos")
                    .and_then(value_pair)
                    .unwrap_or((0.0, 0.0));
                let (fs, ll) = m
                    .s("Main_Text")
                    .and_then(|r| text_media(project, r))
                    .map(|t| {
                        (
                            t.f("fontsize").or_else(|| t.f("font_size")).unwrap_or(40.0),
                            text_line_limit(t, 20) as f64,
                        )
                    })
                    .unwrap_or((40.0, 20.0));
                let ld = m.f("line_distance").unwrap_or(1.5);
                let lne = m.f("line_num_est").unwrap_or(4.0);
                blue.insert(
                    "b0".into(),
                    json!({
                        "mt_pos": [mt.0, mt.1],
                        "mt_end": [mt.0 + ll * fs, mt.1 + ld * fs * lne],
                    }),
                );
            }
            // Header 锚点：Balloon 取列表，Bubble/DynamicBubble 取单个引用。
            let refs: Vec<String> = if m.media_type == "Balloon" {
                string_list(m, "Header_Text")
            } else {
                m.s("Header_Text").into_iter().map(String::from).collect()
            };
            let hts: Vec<(f64, f64)> = if m.media_type == "Balloon" {
                m.args
                    .get("ht_pos")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .map(|x| value_pair(x).unwrap_or((0.0, 0.0)))
                            .collect()
                    })
                    .unwrap_or_default()
            } else {
                vec![m
                    .args
                    .get("ht_pos")
                    .and_then(value_pair)
                    .unwrap_or((0.0, 0.0))]
            };
            for (i, &(hx, hy)) in hts.iter().enumerate() {
                if let Some(href) = refs.get(i) {
                    if let Some(t) = text_media(project, href) {
                        let fs = t.f("fontsize").or_else(|| t.f("font_size")).unwrap_or(40.0);
                        let ll = text_line_limit(t, 20) as f64;
                        blue.insert(
                            format!("b{}", i + 1),
                            json!({
                                "ht_pos": [hx, hy],
                                "ht_end": [hx + ll * fs, hy + fs * 1.5],
                            }),
                        );
                    }
                }
            }
            if !blue.is_empty() {
                gp["blue"] = json!(blue);
            }
        }
        info["get_pos"] = gp;
        // 气泡排版语义：line_distance / mt_pos（Balloon 的 ht_pos 是列表，此处只取单值气泡）。
        if matches!(m.media_type.as_str(), "Bubble" | "DynamicBubble") {
            info["line_distance"] = json!(m.f("line_distance").unwrap_or(1.5));
            for key in ["mt_pos", "ht_pos"] {
                let v = m.args.get(key).and_then(value_pair).unwrap_or((0.0, 0.0));
                info[key] = json!([v.0, v.1]);
            }
        }
        out.insert(m.name.clone(), info);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project_with(media: &str, chars: &str) -> Project {
        let doc = ProjectDoc {
            meta: ProjectMeta::default(),
            config: Config::default(),
            rgl: String::new(),
            media: media.into(),
            chars: chars.into(),
            overrides: Overrides::default(),
            portraits: BTreeMap::new(),
        };
        crate::project::parse_doc(&doc).0
    }

    #[test]
    fn pos_single_arg_and_int_truncation_match_echo() {
        let media = "点 = Pos(100)\n\
                     浮点 = Pos(100.9,-20.8)\n\
                     泡 = Bubble(filepath='empty',pos=点)\n\
                     泡2 = Bubble(filepath='empty',pos=Pos(50))\n\
                     泡3 = Bubble(filepath='empty',pos=(12.9,7.2))\n";
        let (objs, diag) = crate::media::parse_media_def_with_diags(media);
        assert!(!diag.errors.iter().any(|e| e.code == "E_MEDIA_DEF"));
        assert_eq!(objs[0].args["pos"], serde_json::json!([100]));
        let p = project_with(media, "");
        assert_eq!(media_pos(&p, &objs[0]), Some((100.0, 100.0)));
        assert_eq!(media_pos(&p, &objs[1]), Some((100.0, -20.0)));
        let g = bubble_geom(&p, "泡", "", "", "");
        assert_eq!((g.x, g.y), (100.0, 100.0));
        let g2 = bubble_geom(&p, "泡2", "", "", "");
        assert_eq!((g2.x, g2.y), (50.0, 50.0));
        let g3 = bubble_geom(&p, "泡3", "", "", "");
        assert_eq!((g3.x, g3.y), (12.0, 7.0));
        let snap = media_semantics_snapshot(&p);
        assert_eq!(snap["泡"]["pos"], serde_json::json!([100.0, 100.0]));
    }

    #[test]
    fn pos_grid_validation_rounding_and_index_wrap() {
        let media = "格 = PosGrid(pos=(100,100),end=(300,300),x_step=2,y_step=2)\n\
                     格小数 = PosGrid(pos=(100,200),end=(500,600),x_step=2.5,y_step=2)\n\
                     格非法 = PosGrid(pos=(300,300),end=(100,100),x_step=2,y_step=2)\n\
                     引用 = FreePos(pos=格[-1,1])\n";
        let (objs, diag) = crate::media::parse_media_def_with_diags(media);
        assert!(
            diag.warnings.iter().any(|w| w.code == "W_POSGRID"),
            "非法 PosGrid 应产生诊断：{:?}",
            diag.warnings
        );
        let p = project_with(media, "");
        assert_eq!(resolve_pos_grid_echo(&objs[0], 1, 1), Some((200.0, 200.0)));
        assert_eq!(resolve_pos_grid_echo(&objs[0], -1, 1), Some((200.0, 200.0)));
        assert_eq!(resolve_pos_grid_echo(&objs[0], 99, 99), Some((200.0, 200.0)));
        assert_eq!(resolve_pos_grid_echo(&objs[1], 2, 1), Some((420.0, 400.0)));
        assert_eq!(resolve_pos_grid_echo(&objs[2], 0, 0), None);
        assert_eq!(media_pos(&p, &objs[3]), Some((200.0, 200.0)));
    }

    #[test]
    fn bubble_header_manual_breaks_follow_text_kind() {
        let media = "头字 = Text(fontsize=30,line_limit=20)\n\
                     富头 = RichText(fontsize=30,line_limit=20)\n\
                     主字 = Text(fontsize=40,line_limit=20)\n\
                     泡 = Bubble(filepath='empty',Main_Text=主字,Header_Text=头字,pos=(1,2))\n\
                     富泡 = Bubble(filepath='empty',Main_Text=主字,Header_Text=富头,pos=(3,4))\n";
        let p = project_with(media, "");
        let plain = bubble_geom(&p, "泡", "", "", "");
        let headers = resolve_bubble_headers(&p, &plain, None, "^甲#称号");
        assert_eq!(headers[0].text, "甲\n称号");
        let rich = bubble_geom(&p, "富泡", "", "", "");
        let headers = resolve_bubble_headers(&p, &rich, None, "甲[p]称号");
        assert_eq!(headers[0].text, "甲[p]称号", "RichText 头文本保留标签");
    }

    #[test]
    fn echo_bubble_and_text_defaults_match_source() {
        let media = "主 = Text(fontsize=40)\n\
                     泡 = Bubble(filepath='empty',Main_Text=主,pos=(0,0))";
        let p = project_with(media, "");
        let g = bubble_geom(&p, "泡", "", "", "");
        assert_eq!((g.x, g.y), (0.0, 0.0));
        assert_eq!((g.text_x, g.text_y), (0.0, 0.0));
        assert_eq!((g.header_x, g.header_y), (0.0, 0.0));
        assert_eq!(g.line_limit, 20);
        assert!((g.line_distance - 1.5).abs() < 1e-9);
        assert_eq!(g.line_num_est, 4.0);
        assert_eq!(g.font_size, 40.0);
        assert_eq!(g.text_color, "#000000");
        assert_eq!(g.header_font_size, 40.0);
        assert_eq!(g.header_color, "#000000");
        assert!(!g.name_plate && !g.caption);
    }
}
