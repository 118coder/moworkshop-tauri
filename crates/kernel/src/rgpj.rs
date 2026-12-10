//! 回声工坊 `.rgpj` 工程导入。
//! `.rgpj` 是一个 JSON：config / mediadef / chartab / logfile（多集）。
//! 我们把它还原成摸工坊的三件套（.rgl + MediaDef + CharTable）与立绘映射；
//! 原始文件不被修改，图片/语音仍按原绝对路径由本地素材通道提供。
use crate::model::*;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub struct RgpjProject {
    pub doc: ProjectDoc,
    pub episodes: Vec<String>,
    pub episode: String,
    pub source_path: String,
    pub root: String,
}

fn s(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn num(v: &Value) -> Option<f64> { v.as_f64().or_else(|| v.as_str().and_then(|x| x.parse().ok())) }

fn method_tag(v: &Value) -> String {
    let Some(obj) = v.as_object() else { return String::new(); };
    let m = obj.get("method").map(s).unwrap_or_else(|| "default".into());
    if m.is_empty() || m == "default" { return String::new(); }
    let dur = obj.get("method_dur").cloned().unwrap_or(Value::Null);
    let ds = match dur {
        Value::Number(n) => n.as_u64().map(|x| format!("={}", x)).unwrap_or_default(),
        Value::String(x) if !x.is_empty() && x != "default" => format!("={}", x),
        _ => String::new(),
    };
    format!("<{}{}>", m, ds)
}

fn set_value(v: &Value) -> String {
    match v {
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::String(x) => x.clone(),
        Value::Object(o) => {
            if o.contains_key("method") { method_tag(v) } else { String::new() }
        }
        _ => String::new(),
    }
}

fn media_literal(v: &Value) -> Option<String> {
    match v {
        Value::Null => None,
        Value::Bool(b) => Some(b.to_string()),
        Value::Number(n) => Some(n.to_string()),
        Value::String(x) => {
            if x.starts_with('$') { Some(x.clone()) }
            else { Some(format!("'{}'", x.replace('\'', "’"))) }
        }
        Value::Array(a) => {
            let items: Vec<String> = a.iter().filter_map(media_literal).collect();
            if a.iter().all(|x| x.is_number()) { Some(format!("({})", items.join(","))) }
            else { Some(format!("[{}]", items.join(","))) }
        }
        Value::Object(_) => None,
    }
}

pub fn import_rgpj(text: &str, source_path: &str, want_episode: Option<&str>) -> Result<RgpjProject, String> {
    // 去掉 BOM
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let root: Value = serde_json::from_str(text).map_err(|e| format!("不是合法的 .rgpj JSON：{}", e))?;
    let config = root.get("config").cloned().unwrap_or(Value::Null);
    let media_map = root.get("mediadef").and_then(|v| v.as_object()).cloned().unwrap_or_default();
    let char_map = root.get("chartab").and_then(|v| v.as_object()).cloned().unwrap_or_default();
    let log_map = root.get("logfile").and_then(|v| v.as_object()).cloned()
        .ok_or_else(|| "这个 .rgpj 里没有 logfile（剧本）".to_string())?;

    let source = PathBuf::from(source_path);
    let proj_dir = source.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));

    // ---- 媒体定义 ----
    let mut media_lines: Vec<String> = vec!["# 由回声工坊 .rgpj 导入（参数保持原样）".into()];
    let mut last_type = String::new();
    let mut filepaths: BTreeMap<String, String> = BTreeMap::new();
    for (name, obj) in &media_map {
        let Some(o) = obj.as_object() else { continue; };
        let ty = o.get("type").map(s).unwrap_or_default();
        if ty.is_empty() { continue; }
        if ty != last_type { media_lines.push(format!("# {}", ty)); last_type = ty.clone(); }
        let mut parts = vec![format!("type='{}'", ty)];
        for (k, v) in o {
            if k == "type" { continue; }
            if let Some(lit) = media_literal(v) { parts.push(format!("{}={}", k, lit)); }
        }
        if let Some(fp) = o.get("filepath").and_then(|v| v.as_str()) {
            if !fp.is_empty() && fp != "None" { filepaths.insert(name.clone(), fp.to_string()); }
        }
        media_lines.push(format!("{} = {}({})", name, ty, parts.join(",")));
    }

    // ---- 角色表 ----
    let mut columns: Vec<String> = vec!["Name".into(), "Subtype".into()];
    for obj in char_map.values() {
        if let Some(o) = obj.as_object() {
            for k in o.keys() {
                if !columns.contains(k) && k != "Name" && k != "Subtype" { columns.push(k.clone()); }
            }
        }
    }
    let mut tsv = String::new();
    tsv.push_str(&columns.join("\t"));
    tsv.push('\n');
    let mut portraits: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    for (_key, obj) in &char_map {
        let Some(o) = obj.as_object() else { continue; };
        let name = o.get("Name").map(s).unwrap_or_default();
        let subtype = o.get("Subtype").map(s).unwrap_or_else(|| "default".into());
        if name.is_empty() { continue; }
        let cells: Vec<String> = columns.iter().map(|c| {
            o.get(c).map(|v| match v {
                Value::String(x) => x.clone(),
                Value::Null => "NA".into(),
                other => other.to_string(),
            }).unwrap_or_default().replace('\t', " ")
        }).collect();
        tsv.push_str(&cells.join("\t"));
        tsv.push('\n');
        // 立绘：Animation 媒体 -> filepath
        if let Some(anim) = o.get("Animation").and_then(|v| v.as_str()) {
            if let Some(fp) = filepaths.get(anim) {
                if is_image(fp) {
                    let full = resolve_path(fp, &proj_dir);
                    portraits.entry(name.clone()).or_default().insert(subtype.clone(), full);
                }
            }
        }
    }
    let chartab_tsv = tsv;

    // ---- 剧集 ----
    let mut episodes: Vec<String> = log_map.keys().cloned().collect();
    episodes.sort();
    if episodes.is_empty() { return Err("工程里没有可用的剧本".into()); }
    let episode = want_episode
        .filter(|e| episodes.iter().any(|x| x == *e))
        .map(|e| e.to_string())
        .or_else(|| if episodes.iter().any(|e| e == "第三集") { Some("第三集".into()) } else { None })
        .or_else(|| episodes.first().cloned())
        .unwrap();

    let script_obj = log_map.get(&episode).and_then(|v| v.as_object()).cloned()
        .ok_or_else(|| format!("找不到剧集「{}」", episode))?;
    let mut ordered: Vec<(usize, &Value)> = script_obj.iter()
        .filter_map(|(k, v)| k.parse::<usize>().ok().map(|n| (n, v)))
        .collect();
    ordered.sort_by_key(|(n, _)| *n);

    let mut rgl = String::new();
    rgl.push_str(&format!("# 由摸工坊从 .rgpj 导入：{} · {}\n", config.get("Name").map(s).unwrap_or_default().trim(), episode));
    let mut warnings: Vec<String> = vec![];
    for (_, line) in ordered {
        let Some(o) = line.as_object() else { continue; };
        let ty = o.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let out = match ty {
            "blank" => String::new(),
            "comment" => format!("#{}", o.get("content").map(s).unwrap_or_default()),
            "set" => {
                let target = o.get("target").map(s).unwrap_or_default();
                let vt = o.get("value_type").and_then(|v| v.as_str()).unwrap_or("");
                let val = o.get("value").cloned().unwrap_or(Value::Null);
                let text = if vt == "method" { method_tag(&val) } else { set_value(&val) };
                format!("<set:{}>:{}", target, if text.is_empty() { "default".into() } else { text })
            }
            "background" => format!("<background>{}:{}", method_tag(o.get("bg_method").unwrap_or(&Value::Null)),
                o.get("object").map(s).unwrap_or_default()),
            "animation" => format!("<animation>{}:{}", method_tag(o.get("am_method").unwrap_or(&Value::Null)),
                o.get("object").map(s).unwrap_or_default()),
            "bubble" => {
                let b = o.get("object").cloned().unwrap_or(Value::Null);
                if let Some(bo) = b.as_object() {
                    let name = bo.get("bubble").map(s).unwrap_or_default();
                    let header = bo.get("header_text").map(s).unwrap_or_default().replace('"', "”");
                    let main = bo.get("main_text").map(s).unwrap_or_default().replace('"', "”");
                    let tx = method_tag(bo.get("tx_method").unwrap_or(&Value::Null));
                    format!("<bubble>{}:{}(\"{}\",\"{}\"{})", method_tag(o.get("bb_method").unwrap_or(&Value::Null)), name, header, main, tx)
                } else {
                    format!("<bubble>{}:{}", method_tag(o.get("bb_method").unwrap_or(&Value::Null)), s(&b))
                }
            }
            "music" => {
                let v = o.get("value").or_else(|| o.get("object")).map(s).unwrap_or_default();
                format!("<BGM>:{}", v)
            }
            "move" => {
                let target = o.get("target").map(s).unwrap_or_default();
                let v = o.get("value").cloned().unwrap_or(Value::Null);
                let pos = if let Some(vo) = v.as_object() {
                    let p1 = vo.get("pos1").map(s).unwrap_or_default();
                    let op = vo.get("operator").map(s).unwrap_or_default();
                    let p2 = vo.get("pos2").map(s).unwrap_or_default();
                    if p2.is_empty() { p1 } else { format!("{} {} {}", p1, if op.is_empty() { "+".into() } else { op }, p2) }
                } else { s(&v) };
                format!("<move:{}>:{}", target, pos)
            }
            "dialog" => {
                let mut speakers = String::new();
                if let Some(cs) = o.get("charactor_set").and_then(|v| v.as_object()) {
                    let mut list: Vec<(usize, &Value)> = cs.iter().filter_map(|(k, v)| k.parse::<usize>().ok().map(|n| (n, v))).collect();
                    list.sort_by_key(|(n, _)| *n);
                    let parts: Vec<String> = list.iter().map(|(_, v)| {
                        let name = v.get("name").map(s).unwrap_or_default();
                        let sub = v.get("subtype").map(s).unwrap_or_default();
                        let alpha = v.get("alpha").and_then(|a| a.as_u64());
                        let mut t = name;
                        if let Some(a) = alpha { t.push_str(&format!("({})", a)); }
                        if !sub.is_empty() && sub != "default" { t.push_str(&format!(".{}", sub)); }
                        t
                    }).filter(|x| !x.is_empty()).collect();
                    speakers = parts.join(",");
                }
                if speakers.is_empty() { speakers = "旁白".into(); }
                let ab = method_tag(o.get("ab_method").unwrap_or(&Value::Null));
                let content = o.get("content").map(s).unwrap_or_default().replace("\r", "").replace('\n', "^");
                let tx = method_tag(o.get("tx_method").unwrap_or(&Value::Null));
                let mut sounds = String::new();
                if let Some(ss) = o.get("sound_set").and_then(|v| v.as_object()) {
                    let mut list: Vec<(String, &Value)> = ss.iter().map(|(k, v)| (k.clone(), v)).collect();
                    list.sort_by(|a, b| {
                        let na = a.0.parse::<u64>().ok();
                        let nb = b.0.parse::<u64>().ok();
                        match (na, nb) { (Some(x), Some(y)) => x.cmp(&y), _ => a.0.cmp(&b.0) }
                    });
                    for (key, v) in list {
                        let snd = v.get("sound").map(s).unwrap_or_default();
                        if snd.is_empty() { continue; }
                        let snd = snd.trim_matches('\'').to_string();
                        if key == "*" {
                            let t = num(v.get("time").unwrap_or(&Value::Null)).unwrap_or(0.0);
                            sounds.push_str(&format!("{{{};*{}}}", snd, trim_float(t)));
                        } else {
                            let delay = v.get("delay").and_then(|x| x.as_u64())
                                .or_else(|| key.parse::<u64>().ok()).unwrap_or(0);
                            if delay > 0 { sounds.push_str(&format!("{{{};{}}}", snd, delay)); }
                            else { sounds.push_str(&format!("{{{}}}", snd)); }
                        }
                    }
                }
                format!("[{}]{}:{}{}{}", speakers, ab, content, tx, sounds)
            }
            other => {
                warnings.push(format!("未识别的行类型「{}」，已按注释保留", other));
                format!("# [未识别] {}", line.to_string().replace('\n', " "))
            }
        };
        rgl.push_str(&out);
        rgl.push('\n');
    }

    let name = config.get("Name").map(s).unwrap_or_else(|| "未命名工程".into());
    let meta = ProjectMeta {
        name: format!("{} · {}", name.trim(), episode),
        describe: format!("从回声工坊工程导入 · {} 行 · {} 集", rgl.lines().count(), episodes.len()),
        author: "回声工坊工程".into(),
        cover: String::new(),
        licence: "沿用原工程".into(),
        look: "ink".into(),
    };
    let cfg = Config {
        width: config.get("Width").and_then(|v| v.as_u64()).unwrap_or(1920) as u32,
        height: config.get("Height").and_then(|v| v.as_u64()).unwrap_or(1080) as u32,
        frame_rate: config.get("frame_rate").and_then(|v| v.as_u64()).unwrap_or(30) as u32,
        zorder: config.get("Zorder").and_then(|v| v.as_array())
            .map(|a| a.iter().map(s).collect()).unwrap_or_default(),
    };
    let doc = ProjectDoc {
        meta, config: cfg, rgl,
        media: media_lines.join("\n"),
        chars: chartab_tsv,
        overrides: Overrides::default(),
        portraits,
    };
    Ok(RgpjProject {
        doc, episodes, episode,
        source_path: source_path.to_string(),
        root: proj_dir.to_string_lossy().to_string(),
    })
}

fn trim_float(f: f64) -> String {
    if (f - f.round()).abs() < 0.0001 { format!("{}", f.round() as i64) }
    else { format!("{:.2}", f) }
}

fn is_image(p: &str) -> bool {
    let l = p.to_lowercase();
    l.ends_with(".png") || l.ends_with(".jpg") || l.ends_with(".jpeg") || l.ends_with(".webp")
}

/// @/ 相对工程目录；绝对路径原样
pub fn resolve_path(p: &str, proj_dir: &Path) -> String {
    if let Some(rest) = p.strip_prefix("@/") {
        return proj_dir.join(rest).to_string_lossy().to_string();
    }
    if p.starts_with("./") {
        return proj_dir.join(&p[2..]).to_string_lossy().to_string();
    }
    p.to_string()
}

/// 给素材通道用：从媒体定义里收集允许访问的根目录（工程目录 + 常见素材父目录）
pub fn asset_roots(proj_dir: &Path) -> Vec<PathBuf> {
    let mut v = vec![proj_dir.to_path_buf()];
    if let Some(parent) = proj_dir.parent() { v.push(parent.to_path_buf()); }
    v
}

pub fn empty_object() -> Map<String, Value> { Map::new() }