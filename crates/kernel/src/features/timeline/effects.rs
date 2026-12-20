//! 现场效果能力：天气/滤镜/道具/镜头的场景写入，以及一次性效果归属与收尾。
use super::*;

pub(crate) fn apply_weather(scene: &mut Scene, k: &str, v: &str) {
    let a = layout::wave_amount(v);
    match k {
        "rain" => scene.weather.rain = a,
        "snow" => scene.weather.snow = a,
        "fog" | "mist" => scene.weather.fog = a,
        "dust" | "ember" => scene.weather.dust = a,
        "clear" => {
            scene.weather = WeatherState::default();
            scene.grade = "none".into();
        }
        _ => {}
    }
}

fn valid_color(raw: &str) -> Option<&str> {
    let t = raw.trim();
    if t.is_empty() {
        return None;
    }
    if let Some(hex) = t.strip_prefix('#') {
        return (matches!(hex.len(), 3 | 4 | 6 | 8)
            && hex.chars().all(|c| c.is_ascii_hexdigit()))
        .then_some(t);
    }
    if let Some(p) = t.find('(') {
        let name = t[..p].trim().to_ascii_lowercase();
        return (matches!(name.as_str(), "rgb" | "rgba" | "hsl" | "hsla") && t.ends_with(')'))
            .then_some(t);
    }
    t.chars().all(|c| c.is_ascii_alphabetic()).then_some(t)
}

fn apply_fx(scene: &mut Scene, kind: &str, amount: f64, color: Option<&str>) {
    match kind {
        "rain" | "snow" | "fog" | "dust" | "mist" | "ember" => {
            let v = if amount <= 0.0 { 0.0 } else { amount };
            apply_weather(scene, kind, &format!("{}", v));
        }
        "flash" => {
            scene.flash = amount.max(0.15);
            // 覆盖层和旧写法的闪白以前只写了亮度，颜色参数被丢掉了；这里统一落到 flash_color。
            scene.flash_color = color
                .and_then(valid_color)
                .unwrap_or("#fff8ea")
                .to_string();
        }
        "shake" => scene.shake = amount.max(1.0),
        "glitch" => scene.glitch = amount.max(0.2),
        "vignette" => scene.vignette = amount,
        "dim" | "letterbox" => scene.dim = amount,
        "grade" => {
            scene.grade = color
                .map(|s| s.to_string())
                .unwrap_or_else(|| "cold".into())
        }
        _ => {}
    }
}


/// 最早的 `<fx>:键=值` 写法（rain / flash / vignette / grade……）
pub(crate) fn apply_fx_body(scene: &mut Scene, body: &str) {
    let pairs = layout::parse_kv(body);
    // 旧写法 `<fx>:flash,color=#ff0000` 的 color 是独立键；先找出来，再挂到同一条 flash 上。
    let flash_color: Option<String> = pairs
        .iter()
        .find(|(k, _)| k == "color" || k == "颜色")
        .and_then(|(_, v)| valid_color(v))
        .map(str::to_string);
    for (k, v) in pairs {
        let amount = layout::wave_amount(&v);
        let color = if k == "flash" {
            flash_color.as_deref().or(Some(v.as_str()))
        } else {
            Some(v.as_str())
        };
        apply_fx(scene, &k, amount, color);
        // grade 的值本身是色名，不当强度
        if k == "grade" {
            scene.grade = v.clone();
        }
        if k == "clear" || v == "clear" || v == "none" {
            match k.as_str() {
                "rain" | "snow" | "fog" | "dust" => scene.weather = WeatherState::default(),
                "grade" => scene.grade = "none".into(),
                "vignette" => scene.vignette = 0.0,
                "dim" | "letterbox" => scene.dim = 0.0,
                _ => {}
            }
        }
    }
}

pub(crate) fn add_prop(scene: &mut Scene, project: &Project, body: &str) {
    if body == "clear" || body == "清除" {
        scene.props.clear();
        return;
    }
    let (name, coords) = match body.split_once('@') {
        Some((n, c)) => (n.trim(), Some(c)),
        None => (body.trim(), None),
    };
    if name.is_empty() {
        return;
    }
    let media = project
        .media
        .iter()
        .find(|m| m.name == name && matches!(m.media_type.as_str(), "Prop" | "Animation"));
    let key = media
        .and_then(|m| {
            m.s("filepath")
                .or_else(|| m.s("image"))
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| name.to_string());
    let mut p = PropState {
        name: name.to_string(),
        key,
        x: 960.0,
        y: 520.0,
        scale: 1.0,
        alpha: 100.0,
    };
    if let Some(m) = media {
        if let Some((x, y)) = m.pos() {
            p.x = x;
            p.y = y;
        }
        p.scale = m.f("scale").unwrap_or(1.0);
        p.alpha = m.f("alpha").unwrap_or(100.0);
    }
    if let Some(c) = coords {
        let clean = c.trim().trim_start_matches('(').trim_end_matches(')');
        let nums: Vec<&str> = clean.split(',').map(|s| s.trim()).collect();
        if let (Some(x), Some(y)) = (
            nums.first().and_then(|s| s.parse::<f64>().ok()),
            nums.get(1).and_then(|s| s.parse::<f64>().ok()),
        ) {
            p.x = x;
            p.y = y;
        }
    }
    scene.props.retain(|q| q.name != p.name);
    scene.props.push(p);
}


pub(super) fn apply_override(scene: &mut Scene, ov: &LineOverride) {
    for fx in &ov.fx {
        apply_fx(scene, &fx.kind, fx.amount, fx.color.as_deref());
    }
    if let Some(c) = &ov.camera {
        if c.push > 0.0 {
            scene.camera.push = c.push;
        }
        if c.shake > 0.0 {
            scene.camera.shake = c.shake;
        }
        scene.camera.pan_x = c.pan_x;
        scene.camera.pan_y = c.pan_y;
        if c.focus > 0.0 {
            scene.camera.focus = c.focus;
        }
        if let Some(g) = &c.grade {
            if g != "none" {
                scene.grade = g.clone();
            }
        }
    }
    if let Some(m) = &ov.music {
        scene.music = if m == "stop" || m.is_empty() {
            None
        } else {
            Some(m.clone())
        };
    }
}

impl<'a> Sweep<'a> {
    pub(super) fn clear_oneshot(&mut self, slot: usize) {
        match slot {
            0 => self.scene.flash = 0.0,
            1 => self.scene.shake = 0.0,
            2 => self.scene.glitch = 0.0,
            3 => self.scene.title = None,
            _ => self.scene.sfx.clear(),
        }
    }

    pub(super) fn owner(&self, slot: usize) -> Option<usize> {
        match slot {
            0 => self.owners.flash,
            1 => self.owners.shake,
            2 => self.owners.glitch,
            3 => self.owners.title,
            _ => self.owners.sfx,
        }
    }
    pub(super) fn set_owner(&mut self, slot: usize, i: Option<usize>) {
        match slot {
            0 => self.owners.flash = i,
            1 => self.owners.shake = i,
            2 => self.owners.glitch = i,
            3 => self.owners.title = i,
            _ => self.owners.sfx = i,
        }
    }

    /// 一次性效果从这一刻起算这条指令的：那条指令结束时收掉
    pub(super) fn adopt_oneshots(&mut self, i: usize, before: [f64; 5]) {
        let now = self.oneshot_values();
        for k in 0..5 {
            if now[k] > 0.0 && (self.owner(k).is_none() || now[k] != before[k]) {
                self.set_owner(k, Some(i));
            }
        }
    }

    pub(super) fn oneshot_values(&self) -> [f64; 5] {
        let s = &self.scene;
        [
            s.flash,
            s.shake,
            s.glitch,
            s.title.is_some() as u8 as f64,
            s.sfx.len() as f64,
        ]
    }
}
