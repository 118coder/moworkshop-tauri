//! 版面与资源解析：把媒体定义翻译成画布坐标。
//! 这里只算「几何与语义」，字形测量交给前端 Canvas（同一套换行规则）。
use crate::model::*;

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
    pub line_limit: usize,
    pub shape: String,
    pub tail: String,
    pub align: String,
    pub fill: String,
    pub text_color: String,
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
            line_limit: 18,
            shape: "round".into(),
            tail: "right".into(),
            align: "left".into(),
            fill: "#F7F1E3".into(),
            text_color: "#221E1A".into(),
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
        },
        "caption" => BubbleGeom {
            x: 250.0,
            y: 148.0,
            w: 1420.0,
            h: 226.0,
            font_size: 32.0,
            line_limit: 32,
            shape: "caption".into(),
            tail: "none".into(),
            align: "left".into(),
            fill: "rgba(10,12,15,0.55)".into(),
            text_color: "#EDE7D9".into(),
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
        },
        _ => BubbleGeom {
            x: 100.0,
            y: 690.0,
            w: 810.0,
            h: 300.0,
            font_size: 34.0,
            line_limit: 18,
            shape: "round".into(),
            tail: "left".into(),
            align: "left".into(),
            fill: "#F7F1E3".into(),
            text_color: "#221E1A".into(),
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
        },
    }
}

fn num_or(m: &MediaObject, keys: &[&str], fallback: f64) -> f64 {
    keys.iter().find_map(|k| m.f(k)).unwrap_or(fallback)
}

// 角色表里的“聊天窗:子键”不是普通的媒体名。保留原名用于写回，
// 只在计算几何时取对应子气泡和聊天窗的内容区原点。
fn media_pos(project: &Project, media: &MediaObject) -> Option<(f64, f64)> {
    media.pos().or_else(|| {
        let name = media.s("pos")?.trim_start_matches('$');
        project
            .media
            .iter()
            .find(|m| m.name == name && matches!(m.media_type.as_str(), "Pos" | "FreePos"))?
            .pos()
    })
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
    let w = if image.is_empty() {
        sub_end_x.max(1.0)
    } else {
        sub_end_x.max(1.0)
    };
    let h = if image.is_empty() {
        sub_end_y.max(1.0)
    } else {
        sub_end_y.max(1.0)
    };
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
        sub_distance: window.f("sub_distance").unwrap_or(0.0),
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
    if let Some((x, y)) = origin.or_else(|| media_pos(project, m)) {
        g.x = x;
        g.y = y;
    }
    if let Some(img) = m.s("filepath").or_else(|| m.s("image")) {
        if img != "None" && !img.is_empty() {
            g.image = img.to_string();
            g.image_scale = m.f("scale").unwrap_or(1.0);
            g.shape = "image".into();
            g.name_plate = false;
            g.caption = false;
            g.w = 0.0;
            g.h = 0.0;
        }
    }
    if let Some((x, y)) = m.pair("mt_pos") {
        g.text_x = x;
        g.text_y = y;
    }
    if let Some((x, y)) = m.pair("ht_pos") {
        g.header_x = x;
        g.header_y = y;
    }
    g.line_distance = m.f("line_distance").unwrap_or(1.2);
    if let Some(s) = m.s("align") {
        g.align = s.to_string();
    }
    if let Some(t) = m.s("Main_Text").and_then(|n| text_media(project, n)) {
        g.font_size = t
            .f("fontsize")
            .or_else(|| t.f("font_size"))
            .unwrap_or(g.font_size);
        g.line_limit = t.i("line_limit").unwrap_or(g.line_limit as i64) as usize;
        if let Some(c) = media_color(t) {
            g.text_color = c;
        }
    }
    if let Some(t) = m.s("Header_Text").and_then(|n| text_media(project, n)) {
        g.header_font_size = t.f("fontsize").unwrap_or(g.header_font_size);
        if let Some(c) = media_color(t) {
            g.header_color = c;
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
    g.effect = effect.to_string();
    let _ = text;
    g
}

fn text_media<'a>(project: &'a Project, name: &str) -> Option<&'a MediaObject> {
    let n = name.trim_start_matches('$');
    project.media.iter().find(|m| {
        m.name == n
            && (m.media_type == "Text"
                || m.media_type == "RichText"
                || m.media_type == "StrokeText")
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
    (g, key)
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
