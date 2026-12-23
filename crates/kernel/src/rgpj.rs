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

fn num(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str().and_then(|x| x.parse().ok()))
}

fn method_tag(v: &Value) -> String {
    let Some(obj) = v.as_object() else {
        return String::new();
    };
    let m = obj.get("method").map(s).unwrap_or_else(|| "default".into());
    if m.is_empty() || m == "default" {
        return String::new();
    }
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
            if o.contains_key("method") {
                method_tag(v)
            } else {
                String::new()
            }
        }
        _ => String::new(),
    }
}

// RGPJ 用数字字符串作键。按数字排序，避免第 10 项跑到第 2 项之前。
fn numbered(obj: &Map<String, Value>) -> Vec<&Value> {
    let mut items: Vec<_> = obj.iter().collect();
    items.sort_by_key(|(k, _)| k.parse::<usize>().unwrap_or(usize::MAX));
    items.into_iter().map(|(_, v)| v).collect()
}

fn position_literal(v: &Value) -> String {
    match v {
        // RGPJ 中引用名带 $，RGL 的 move 表达式则使用不带前缀的对象名。
        Value::String(name) => name.strip_prefix('$').unwrap_or(name).to_owned(),
        Value::Array(a) => format!("({})", a.iter().map(s).collect::<Vec<_>>().join(",")),
        Value::Object(o) if o.get("type").and_then(Value::as_str) == Some("subscript") => {
            let name = o.get("object").map(s).unwrap_or_default();
            let idx = o
                .get("index")
                .and_then(Value::as_array)
                .map(|a| a.iter().map(s).collect::<Vec<_>>().join(","))
                .unwrap_or_default();
            format!("{}[{}]", name.trim_start_matches('$'), idx)
        }
        _ => s(v),
    }
}

fn media_literal(v: &Value) -> Option<String> {
    match v {
        Value::Null => Some("None".to_string()),
        Value::Bool(b) => Some(if *b { "True".into() } else { "False".into() }),
        Value::Number(n) => Some(n.to_string()),
        Value::String(x) => {
            if x.starts_with('$') {
                Some(x.clone())
            } else {
                Some(format!("'{}'", x.replace('\'', "’")))
            }
        }
        Value::Array(a) => {
            let items: Vec<String> = a.iter().filter_map(media_literal).collect();
            if a.iter().all(|x| x.is_number()) {
                Some(format!("({})", items.join(",")))
            } else {
                Some(format!("[{}]", items.join(",")))
            }
        }
        Value::Object(o) if o.get("type").and_then(Value::as_str) == Some("subscript") => {
            Some(position_literal(v))
        }
        Value::Object(_) => None,
    }
}

pub fn import_rgpj(
    text: &str,
    source_path: &str,
    want_episode: Option<&str>,
) -> Result<RgpjProject, String> {
    // 去掉 BOM
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let root: Value =
        serde_json::from_str(text).map_err(|e| format!("不是合法的 .rgpj JSON：{}", e))?;
    let config = root.get("config").cloned().unwrap_or(Value::Null);
    let media_map = root
        .get("mediadef")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let char_map = root
        .get("chartab")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let log_map = root
        .get("logfile")
        .and_then(|v| v.as_object())
        .cloned()
        .ok_or_else(|| "这个 .rgpj 里没有 logfile（剧本）".to_string())?;

    let source = PathBuf::from(source_path);
    let proj_dir = source
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));

    // ---- 媒体定义 ----
    // 原样还原：注释来自 struct 里的 comment 条目，这里不再自己加头部/分组注释
    let mut media_lines: Vec<String> = vec![];
    let mut filepaths: BTreeMap<String, String> = BTreeMap::new();
    for (name, obj) in &media_map {
        let Some(o) = obj.as_object() else {
            continue;
        };
        let ty = o.get("type").map(s).unwrap_or_default();
        if ty.is_empty() {
            continue;
        }
        // 原版 struct 里的空行/注释条目：还原成空行与 # 注释，不能当成媒体定义写
        if ty == "blank" {
            media_lines.push(String::new());
            continue;
        }
        if ty == "comment" {
            media_lines.push(format!("#{}", o.get("content").map(s).unwrap_or_default()));
            continue;
        }
        // 不再写冗余的 `type='X'`：原版 instance_parser 不认这个键
        let mut parts: Vec<String> = vec![];
        for (k, v) in o {
            if k == "type" {
                continue;
            }
            // Pos/FreePos 的位置是**多个位置参数**，不是 `pos=(x,y)`：
            // 写成 `FreePos((x,y))` 会让原版解析成「一个数组参数」，再导出又套一层括号。
            if (ty == "Pos" || ty == "FreePos") && k == "pos" {
                if let Value::Array(a) = v {
                    let items: Vec<String> = a.iter().filter_map(media_literal).collect();
                    parts.push(items.join(","));
                    continue;
                }
            }
            if let Some(lit) = media_literal(v) {
                parts.push(format!("{}={}", k, lit));
            }
        }
        if ty == "GroupedAnimation" {
            if let Some(sub) = o.get("subanimation_list").and_then(|v| v.as_array()) {
                for item in sub {
                    let name_ref = s(item);
                    let clean_ref = name_ref.trim().trim_start_matches('$');
                    if !clean_ref.is_empty() && clean_ref != "None" {
                        filepaths
                            .entry(name.clone())
                            .or_insert_with(|| format!("@group:{}", clean_ref));
                        break;
                    }
                }
            }
        } else if let Some(fp) = o.get("filepath").and_then(|v| v.as_str()) {
            if !fp.is_empty() && fp != "None" {
                filepaths.insert(name.clone(), fp.to_string());
            }
        }
        media_lines.push(format!("{} = {}({})", name, ty, parts.join(",")));
    }
    let resolved_group_fps: BTreeMap<String, String> = filepaths
        .iter()
        .filter_map(|(k, v)| {
            let target = v.strip_prefix("@group:")?;
            filepaths
                .get(target)
                .filter(|p| !p.starts_with("@group:"))
                .map(|p| (k.clone(), p.clone()))
        })
        .collect();
    for (k, v) in resolved_group_fps {
        filepaths.insert(k, v);
    }

    // ---- 角色表 ----
    let mut columns: Vec<String> = vec!["Name".into(), "Subtype".into()];
    for obj in char_map.values() {
        if let Some(o) = obj.as_object() {
            for k in o.keys() {
                if !columns.contains(k) && k != "Name" && k != "Subtype" {
                    columns.push(k.clone());
                }
            }
        }
    }
    let mut tsv = String::new();
    tsv.push_str(&columns.join("\t"));
    tsv.push('\n');
    let mut portraits: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    for (_key, obj) in &char_map {
        let Some(o) = obj.as_object() else {
            continue;
        };
        let name = o.get("Name").map(s).unwrap_or_default();
        let subtype = o.get("Subtype").map(s).unwrap_or_else(|| "default".into());
        if name.is_empty() {
            continue;
        }
        let cells: Vec<String> = columns
            .iter()
            .map(|c| {
                o.get(c)
                    .map(|v| match v {
                        Value::String(x) => x.clone(),
                        Value::Null => "NA".into(),
                        other => other.to_string(),
                    })
                    .unwrap_or_default()
                    .replace('\t', " ")
            })
            .collect();
        tsv.push_str(&cells.join("\t"));
        tsv.push('\n');
        // 立绘：Animation 媒体 -> filepath
        if let Some(anim) = o.get("Animation").and_then(|v| v.as_str()) {
            if let Some(fp) = filepaths.get(anim) {
                if is_image(fp) {
                    let full = resolve_path(fp, &proj_dir);
                    portraits
                        .entry(name.clone())
                        .or_default()
                        .insert(subtype.clone(), full);
                }
            }
        }
    }
    let chartab_tsv = tsv;

    // ---- 剧集 ----
    let episodes = ordered_episodes(&root, &log_map);
    if episodes.is_empty() {
        return Err("工程里没有可用的剧本".into());
    }
    let episode = want_episode
        .filter(|e| episodes.iter().any(|x| x == *e))
        .map(|e| e.to_string())
        .or_else(|| {
            if episodes.iter().any(|e| e == "第三集") {
                Some("第三集".into())
            } else {
                None
            }
        })
        .or_else(|| episodes.first().cloned())
        .unwrap();

    let script_obj = log_map
        .get(&episode)
        .and_then(|v| v.as_object())
        .cloned()
        .ok_or_else(|| format!("找不到剧集「{}」", episode))?;
    let mut ordered: Vec<(usize, &Value)> = script_obj
        .iter()
        .filter_map(|(k, v)| k.parse::<usize>().ok().map(|n| (n, v)))
        .collect();
    ordered.sort_by_key(|(n, _)| *n);

    let mut rgl = String::new();
    let mut warnings: Vec<String> = vec![];
    let mut line_overrides = BTreeMap::new();
    // 分集暂存，避免把上一集的未决绑定带到当前集。损坏的扩展拒绝覆盖。
    let line_conflicts = root
        .get("_moworkshop")
        .and_then(|v| v.get("conflictsByEpisode"))
        .and_then(|v| v.get(&episode))
        .cloned()
        .map(serde_json::from_value::<Vec<LineIdentityConflict>>)
        .transpose()
        .map_err(|e| format!("剧集「{episode}」的待恢复对白数据损坏，请保留原工程：{e}"))?
        .unwrap_or_default();
    let mut output_line = 1;
    for (_, line) in ordered {
        let Some(o) = line.as_object() else {
            continue;
        };
        let ty = o.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let out = match ty {
            "blank" => String::new(),
            "comment" => format!("#{}", o.get("content").map(s).unwrap_or_default()),
            "set" => {
                let target = o.get("target").map(s).unwrap_or_default();
                let vt = o.get("value_type").and_then(|v| v.as_str()).unwrap_or("");
                let val = o.get("value").cloned().unwrap_or(Value::Null);
                let text = if vt == "method" {
                    method_tag(&val)
                } else {
                    set_value(&val)
                };
                format!(
                    "<set:{}>:{}",
                    target,
                    if text.is_empty() {
                        "default".into()
                    } else {
                        text
                    }
                )
            }
            "background" => format!(
                "<background>{}:{}",
                method_tag(o.get("bg_method").unwrap_or(&Value::Null)),
                o.get("object").map(s).unwrap_or_default()
            ),
            "animation" => {
                let obj = match &line["object"] {
                    Value::Null => "NA".to_owned(),
                    Value::Object(group) => format!(
                        "({})",
                        numbered(group)
                            .into_iter()
                            .map(s)
                            .collect::<Vec<_>>()
                            .join(",")
                    ),
                    value => s(value),
                };
                format!("<animation>{}:{}", method_tag(&line["am_method"]), obj)
            }
            "bubble" => {
                let b = o.get("object").cloned().unwrap_or(Value::Null);
                if let Some(bo) = b.as_object() {
                    let name = bo.get("bubble").map(s).unwrap_or_default();
                    let header = bo
                        .get("header_text")
                        .map(s)
                        .unwrap_or_default()
                        .replace('"', "”");
                    let main = bo
                        .get("main_text")
                        .map(s)
                        .unwrap_or_default()
                        .replace('"', "”");
                    let tx = method_tag(bo.get("tx_method").unwrap_or(&Value::Null));
                    format!(
                        "<bubble>{}:{}(\"{}\",\"{}\"{})",
                        method_tag(o.get("bb_method").unwrap_or(&Value::Null)),
                        name,
                        header,
                        main,
                        tx
                    )
                } else {
                    format!(
                        "<bubble>{}:{}",
                        method_tag(&line["bb_method"]),
                        if b.is_null() { "NA".into() } else { s(&b) }
                    )
                }
            }
            "music" => {
                let v = o
                    .get("value")
                    .or_else(|| o.get("object"))
                    .map(s)
                    .unwrap_or_default();
                format!("<BGM>:{}", v)
            }
            "wait" => format!("<wait>:{}", s(&line["time"])),
            "clear" => format!("<clear>:{}", s(&line["object"])),
            "table" => {
                let t = &line["target"];
                let key = if t.is_object() {
                    [&t["name"], &t["subtype"], &t["column"]]
                        .into_iter()
                        .map(s)
                        .filter(|x| !x.is_empty())
                        .collect::<Vec<_>>()
                        .join(".")
                } else {
                    s(t)
                };
                format!("<table:{}>:{}", key, s(&line["value"]))
            }
            "hitpoint" => format!(
                "<hitpoint>:({},{},{},{})",
                s(&line["content"]),
                s(&line["hp_max"]),
                s(&line["hp_begin"]),
                s(&line["hp_end"])
            ),
            "dice" => {
                let rolls = line["dice_set"]
                    .as_object()
                    .map(numbered)
                    .unwrap_or_default();
                let parts = rolls
                    .into_iter()
                    .map(|v| {
                        let check = if v["check"].is_null() {
                            "NA".to_string()
                        } else {
                            s(&v["check"])
                        };
                        format!(
                            "({},{},{},{})",
                            s(&v["content"]),
                            s(&v["dicemax"]),
                            check,
                            s(&v["face"])
                        )
                    })
                    .collect::<Vec<_>>();
                format!("<dice>:{}", parts.join(","))
            }
            "move" => {
                let target = o.get("target").map(s).unwrap_or_default();
                let v = o.get("value").cloned().unwrap_or(Value::Null);
                let pos = if let Some(vo) = v.as_object() {
                    let p1 = vo.get("pos1").map(position_literal).unwrap_or_default();
                    let op = vo.get("operator").map(s).unwrap_or_default();
                    let p2 = vo.get("pos2").map(position_literal).unwrap_or_default();
                    if p2.is_empty() {
                        p1
                    } else {
                        format!(
                            "{}{}{}",
                            p1,
                            if op.is_empty() { "+".into() } else { op },
                            p2
                        )
                    }
                } else {
                    s(&v)
                };
                format!("<move:{}>:{}", target, pos)
            }
            "dialog" => {
                let mut speakers = String::new();
                if let Some(cs) = o.get("charactor_set").and_then(|v| v.as_object()) {
                    let mut list: Vec<(usize, &Value)> = cs
                        .iter()
                        .filter_map(|(k, v)| k.parse::<usize>().ok().map(|n| (n, v)))
                        .collect();
                    list.sort_by_key(|(n, _)| *n);
                    let parts: Vec<String> = list
                        .iter()
                        .map(|(_, v)| {
                            let name = v.get("name").map(s).unwrap_or_default();
                            let sub = v.get("subtype").map(s).unwrap_or_default();
                            let alpha = v.get("alpha").and_then(|a| a.as_u64());
                            let mut t = name;
                            if let Some(a) = alpha {
                                t.push_str(&format!("({})", a));
                            }
                            if !sub.is_empty() && sub != "default" {
                                t.push_str(&format!(".{}", sub));
                            }
                            t
                        })
                        .filter(|x| !x.is_empty())
                        .collect();
                    speakers = parts.join(",");
                }
                if speakers.is_empty() {
                    speakers = "旁白".into();
                }
                let ab = method_tag(o.get("ab_method").unwrap_or(&Value::Null));
                let content = o
                    .get("content")
                    .map(s)
                    .unwrap_or_default()
                    .replace("\r", "")
                    .replace('\n', "^");
                let tx = method_tag(o.get("tx_method").unwrap_or(&Value::Null));
                let mut sounds = String::new();
                if let Some(ss) = o.get("sound_set").and_then(|v| v.as_object()) {
                    let mut list: Vec<(String, &Value)> =
                        ss.iter().map(|(k, v)| (k.clone(), v)).collect();
                    list.sort_by(|a, b| {
                        let na = a.0.parse::<u64>().ok();
                        let nb = b.0.parse::<u64>().ok();
                        match (na, nb) {
                            (Some(x), Some(y)) => x.cmp(&y),
                            _ => a.0.cmp(&b.0),
                        }
                    });
                    for (key, v) in list {
                        let snd = v.get("sound").map(s).unwrap_or_default();
                        if key == "{*}" {
                            if let Some(speech) = v.get("specified_speech").and_then(Value::as_str)
                            {
                                sounds.push_str(&format!("{{*{}}}", speech));
                            } else if snd.is_empty() {
                                sounds.push_str("{*}");
                            } else {
                                sounds.push_str(&format!("{{{};*}}", snd));
                            }
                            continue;
                        }
                        if snd.is_empty() {
                            continue;
                        }
                        if key == "*" {
                            let t = num(v.get("time").unwrap_or(&Value::Null)).unwrap_or(0.0);
                            sounds.push_str(&format!(
                                "{{{};*{}}}",
                                snd,
                                crate::echo_log::py_float(t)
                            ));
                        } else {
                            let delay = v
                                .get("delay")
                                .and_then(|x| x.as_u64())
                                .or_else(|| key.parse::<u64>().ok())
                                .unwrap_or(0);
                            if delay > 0 {
                                sounds.push_str(&format!("{{{};{}}}", snd, delay));
                            } else {
                                sounds.push_str(&format!("{{{}}}", snd));
                            }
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
        if let Some(extension) = o.get("_moworkshop") {
            if !extension.is_object() {
                return Err(format!("第 {output_line} 行扩展损坏，未覆盖原稿"));
            }
            let item: LineOverride = serde_json::from_value(extension.clone())
                .map_err(|e| format!("第 {output_line} 行覆盖数据损坏，请保留原工程：{e}"))?;
            if item != LineOverride::default() {
                line_overrides.insert(output_line.to_string(), item);
            }
        }
        output_line += 1 + out.matches('\n').count();
        rgl.push_str(&out);
        rgl.push('\n');
    }

    // 带「[摸工坊扩展]」标记的注释还原成演出指令
    let (rgl, restored) = crate::export::restore_rgl(&rgl);
    if restored > 0 {
        warnings.push(format!("已还原 {} 行摸工坊扩展指令", restored));
    }

    let name = config
        .get("Name")
        .map(s)
        .unwrap_or_else(|| "未命名工程".into());
    let mut meta = ProjectMeta {
        name: name.clone(),
        describe: format!(
            "从回声工坊工程导入 · {} 行 · {} 集",
            rgl.lines().count(),
            episodes.len()
        ),
        author: "回声工坊工程".into(),
        cover: config.get("Cover").map(s).unwrap_or_default(),
        licence: "沿用原工程".into(),
        look: "ink".into(),
    };
    let cfg = Config {
        width: config.get("Width").and_then(|v| v.as_u64()).unwrap_or(1920) as u32,
        height: config
            .get("Height")
            .and_then(|v| v.as_u64())
            .unwrap_or(1080) as u32,
        frame_rate: config
            .get("frame_rate")
            .and_then(|v| v.as_u64())
            .unwrap_or(30) as u32,
        zorder: {
            let raw: Vec<String> = config
                .get("Zorder")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().map(s).collect())
                .unwrap_or_default();
            normalize_zorder(&raw)
        },
    };
    let mut global = GlobalOverride::default();
    let mut markers: Vec<TimelineMarker> = Vec::new();
    if let Some(settings) = root.pointer("/_moworkshop/settingsByEpisode") {
        let entries = settings
            .as_object()
            .ok_or("分集演出设置损坏，请保留原工程")?;
        if let Some(entry) = entries.get(&episode) {
            let damaged = format!("剧集「{episode}」的演出设置版本不支持或数据损坏，请保留原工程");
            if entry["version"] != 1 || !entry["global"].is_object() {
                return Err(damaged);
            }
            if let Some(description) = entry.get("workspaceDescription").and_then(Value::as_str) {
                meta.describe = description.to_owned();
            }
            global =
                serde_json::from_value(entry["global"].clone()).map_err(|_| damaged.clone())?;
            if let Some(v) = entry.get("markers") {
                markers =
                    serde_json::from_value(v.clone()).map_err(|_| damaged.clone())?;
            }
            if let Some(v) = entry.get("portraits") {
                let saved: BTreeMap<String, BTreeMap<String, String>> =
                    serde_json::from_value(v.clone()).map_err(|_| damaged.clone())?;
                for (name, variants) in saved {
                    for (key, src) in variants {
                        portraits.entry(name.clone()).or_default().insert(key, src);
                    }
                }
            }
            if let Some(look) = entry["look"].as_str() {
                meta.look = look.to_owned();
            }
            if let Some(author) = entry["author"].as_str() {
                meta.author = author.to_owned();
            }
        }
    }
    let doc = ProjectDoc {
        meta,
        config: cfg,
        rgl,
        media: media_lines.join("\n"),
        chars: chartab_tsv,
        overrides: Overrides {
            lines: line_overrides,
            line_conflicts,
            global,
            markers,
        },
        portraits,
    };
    Ok(RgpjProject {
        doc,
        episodes,
        episode,
        source_path: source_path.to_string(),
        root: proj_dir.to_string_lossy().to_string(),
    })
}

fn is_image(p: &str) -> bool {
    let l = p.to_ascii_lowercase();
    l.ends_with(".png")
        || l.ends_with(".jpg")
        || l.ends_with(".jpeg")
        || l.ends_with(".webp")
        || l.ends_with(".gif")
        || l.ends_with(".bmp")
}

/// @/ 相对工程目录；绝对路径原样
pub fn resolve_path(p: &str, proj_dir: &Path) -> String {
    if let Some(rest) = p.strip_prefix("@/") {
        return proj_dir.join(rest).to_string_lossy().to_string();
    }
    if let Some(rest) = p.strip_prefix("./") {
        return proj_dir.join(rest).to_string_lossy().to_string();
    }
    p.to_string()
}

/// 给素材通道用：从媒体定义里收集允许访问的根目录（工程目录 + 常见素材父目录）
pub fn asset_roots(proj_dir: &Path) -> Vec<PathBuf> {
    let mut v = vec![proj_dir.to_path_buf()];
    if let Some(parent) = proj_dir.parent() {
        v.push(parent.to_path_buf());
    }
    v
}

pub fn empty_object() -> Map<String, Value> {
    Map::new()
}

// ============================================================================
// 导出：把工程写回 .rgpj（原版 RplGenProJect.dump_json 的等价实现）
// ============================================================================

use crate::echo_log::{RglDur, RglMethod, RglObj, RglSection, RglSoundEntry};
use crate::media::{parse_char_table_tsv, parse_media_def};
use crate::syntax;
use serde::Serialize;

/// 媒体文本 → 原版 `MediaDef.struct`。
///
/// 键与行号一致：空行/注释用 `str(行号)`，媒体对象用对象名；值保持原版的字面量语义
/// （引用为 `"$名字"`、字符串为裸串、`True/False/None`、数值、数组）。
pub fn media_struct(text: &str) -> Result<Value, String> {
    let objs = parse_media_def(text).map_err(|e| e.to_string())?;
    // 注释/空行由下面的「按行扫描」负责（要保留原行号做键），这里只消费真正的媒体对象；
    // 否则游标会和注释条目错位，导致注释被当成媒体、末尾对象丢失。
    let mut it = objs
        .iter()
        .filter(|m| m.media_type != "comment" && m.media_type != "blank");
    let mut out = Map::new();
    for (i, raw) in text.trim_end_matches('\n').split('\n').enumerate() {
        let t = raw.trim();
        if t.is_empty() {
            out.insert(i.to_string(), serde_json::json!({ "type": "blank" }));
            continue;
        }
        if t.starts_with('#') {
            out.insert(
                i.to_string(),
                serde_json::json!({
                    "type": "comment",
                    "content": t.trim_start_matches('#'),
                }),
            );
            continue;
        }
        // 非空非注释行，按顺序消费解析结果
        let Some(m) = it.next() else { break };
        let mut o = Map::new();
        o.insert("type".into(), Value::String(m.media_type.clone()));
        for (k, v) in &m.args {
            o.insert(k.clone(), media_value_struct(v));
        }
        out.insert(m.name.clone(), Value::Object(o));
    }
    Ok(Value::Object(out))
}

/// 媒体参数值 → 原版 struct 值。主要处理 `名字[1,2]` 这种下标引用。
fn media_value_struct(v: &Value) -> Value {
    match v {
        Value::String(s) => {
            if let Some((base, idx)) = split_subscript(s) {
                if is_ident(base) {
                    let items: Vec<Value> = idx
                        .split(',')
                        .map(|x| serde_json::json!(x.trim().parse::<i64>().unwrap_or(0)))
                        .collect();
                    return serde_json::json!({
                        "type": "subscript",
                        "object": format!("${}", base),
                        "index": items,
                    });
                }
            }
            Value::String(s.clone())
        }
        Value::Array(a) => Value::Array(a.iter().map(media_value_struct).collect()),
        other => other.clone(),
    }
}

/// `名字[1,2]` → (`名字`, `1,2`)；只认末尾一对方括号。
fn split_subscript(s: &str) -> Option<(&str, &str)> {
    if !s.ends_with(']') {
        return None;
    }
    let open = s.rfind('[')?;
    let base = &s[..open];
    let idx = &s[open + 1..s.len() - 1];
    if base.is_empty() || idx.is_empty() {
        None
    } else {
        Some((base, idx))
    }
}

fn is_ident(s: &str) -> bool {
    !s.is_empty()
        && !s.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(true)
        && s.chars().all(|c| c.is_alphanumeric() || c == '_')
}

/// 角色表文本 → 原版 `CharTable.struct`（键为 `Name.Subtype`，语速/语调是整数）。
pub fn chars_struct(text: &str) -> Result<Value, String> {
    let table = parse_char_table_tsv(text).map_err(|e| e.to_string())?;
    const BASE: &[&str] = &[
        "Name",
        "Subtype",
        "Animation",
        "Bubble",
        "Voice",
        "SpeechRate",
        "PitchRate",
    ];
    let mut cols: Vec<String> = BASE.iter().map(|s| s.to_string()).collect();
    for c in &table.columns {
        if !BASE.contains(&c.as_str()) && !cols.iter().any(|x| x == c) {
            cols.push(c.clone());
        }
    }
    let mut out = Map::new();
    for r in &table.rows {
        let mut o = Map::new();
        for c in &cols {
            let key = c.as_str();
            let v = match key {
                "Name" => Value::String(r.name.clone()),
                "Subtype" => Value::String(r.subtype.clone()),
                "SpeechRate" | "PitchRate" => {
                    let raw = r.fields.get(key).map(|s| s.as_str()).unwrap_or("");
                    Value::Number(raw.trim().parse::<i64>().unwrap_or(0).into())
                }
                other => {
                    let raw = r.fields.get(other).map(|s| s.as_str()).unwrap_or("");
                    Value::String(if raw.is_empty() {
                        "NA".into()
                    } else {
                        raw.to_string()
                    })
                }
            };
            o.insert(key.to_string(), v);
        }
        out.insert(format!("{}.{}", r.name, r.subtype), Value::Object(o));
    }
    Ok(Value::Object(out))
}

/// 剧本文本 → 原版 `RplGenLog.struct`（键 `"0".."N-1"`）。
///
/// 回声工坊不认的行（摸工坊的演出扩展指令等）写成带标记的注释：原版能正常打开，
/// 摸工坊重新导入时按标记自动还原，来回不丢东西。
pub fn log_struct(text: &str) -> Result<Value, String> {
    log_struct_with_overrides(text, None)
}

fn log_struct_with_overrides(text: &str, overrides: Option<&Overrides>) -> Result<Value, String> {
    let (stmts, _diag) = syntax::parse_rgl_with_diags(text);
    let src: Vec<&str> = text.split('\n').collect();
    let mut out = Map::new();
    for (i, st) in stmts.iter().enumerate() {
        // 回声格式的常规对白字段没有声音头，按可逆扩展保存整行。
        let recognized = syntax::sound_header(&st.raw).is_none()
            && matches!(st.echo.as_ref(), Some(section) if !matches!(section, RglSection::Exception { .. }));
        let v = if let Some(RglSection::Comment{content})=st.echo.as_ref().filter(|section| {
            matches!(section,RglSection::Comment{content} if content.trim_start().starts_with("[摸工坊扩展]") || content.trim_start().starts_with("[摸工坊原注]"))
        }) {
            serde_json::json!({"type":"comment","content":format!(" [摸工坊原注] #{}",content)})
        } else if recognized {
            section_struct(st.echo.as_ref().unwrap())?
        } else {
            // 按剧本原文（而不是解析后的写法）保存，还原时一字不差
            let raw = src.get(st.line.saturating_sub(1)).map(|l| l.trim_end_matches('\r')).unwrap_or("").trim();
            serde_json::json!({
                "type": "comment",
                "content": format!("{}{}", crate::export::ECHO_MARK.trim_start_matches('#'), raw),
            })
        };
        let mut v = v;
        if let (Some(overrides), Some(obj)) = (overrides, v.as_object_mut()) {
            if let Some(line) = overrides.lines.get(&st.line.to_string()) {
                if *line != LineOverride::default() {
                    obj.insert(
                        "_moworkshop".into(),
                        serde_json::to_value(line).map_err(|e| e.to_string())?,
                    );
                }
            }
        }
        out.insert(i.to_string(), v);
    }
    Ok(Value::Object(out))
}

fn section_struct(s: &RglSection) -> Result<Value, String> {
    let v = match s {
        RglSection::Blank => serde_json::json!({ "type": "blank" }),
        RglSection::Comment { content } => {
            serde_json::json!({ "type": "comment", "content": content })
        }
        RglSection::Dialog {
            charactor_set,
            ab_method,
            content,
            tx_method,
            sound_set,
        } => serde_json::json!({
            "type": "dialog",
            "charactor_set": pairs_map(charactor_set),
            "ab_method": method_json(ab_method),
            "content": content,
            "tx_method": method_json(tx_method),
            "sound_set": pairs_map_sound(sound_set),
        }),
        RglSection::Background { bg_method, object } => serde_json::json!({
            "type": "background",
            "bg_method": method_json(bg_method),
            "object": object,
        }),
        RglSection::Animation { am_method, object } => serde_json::json!({
            "type": "animation",
            "am_method": method_json(am_method),
            "object": obj_json(object),
        }),
        RglSection::Bubble { bb_method, object } => serde_json::json!({
            "type": "bubble",
            "bb_method": method_json(bb_method),
            "object": obj_json(object),
        }),
        RglSection::Set {
            target,
            value_type,
            value,
        } => serde_json::json!({
            "type": "set",
            "target": target,
            "value_type": value_type,
            "value": serde_json::to_value(value).unwrap_or(Value::Null),
        }),
        RglSection::Move { target, value } => serde_json::json!({
            "type": "move",
            "target": target,
            "value": serde_json::to_value(value).unwrap_or(Value::Null),
        }),
        RglSection::Table { target, value } => serde_json::json!({
            "type": "table",
            "target": serde_json::to_value(target).unwrap_or(Value::Null),
            "value": value,
        }),
        RglSection::Music { value } => serde_json::json!({ "type": "music", "value": value }),
        RglSection::Clear { object } => serde_json::json!({ "type": "clear", "object": object }),
        RglSection::HitPoint {
            content,
            hp_max,
            hp_begin,
            hp_end,
        } => serde_json::json!({
            "type": "hitpoint",
            "content": content,
            "hp_max": hp_max,
            "hp_begin": hp_begin,
            "hp_end": hp_end,
        }),
        RglSection::Dice { dice_set } => serde_json::json!({
            "type": "dice",
            "dice_set": pairs_map(dice_set),
        }),
        RglSection::Wait { time } => serde_json::json!({ "type": "wait", "time": time }),
        RglSection::Exception { info, content } => return Err(format!("{}（{}）", content, info)),
    };
    Ok(v)
}

fn method_json(m: &RglMethod) -> Value {
    serde_json::json!({
        "method": m.method,
        "method_dur": match m.method_dur { RglDur::Default => Value::String("default".into()), RglDur::Frames(n) => Value::Number(n.into()) },
    })
}

fn pairs_map<T: serde::Serialize>(pairs: &[(String, T)]) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs {
        m.insert(k.clone(), serde_json::to_value(v).unwrap_or(Value::Null));
    }
    Value::Object(m)
}

fn pairs_map_sound(pairs: &[(String, RglSoundEntry)]) -> Value {
    pairs_map(pairs)
}

fn obj_json(o: &RglObj) -> Value {
    match o {
        RglObj::Na(()) => Value::Null,
        RglObj::Named(s) => Value::String(s.clone()),
        RglObj::Group(pairs) => pairs_map(pairs),
        RglObj::Bubble(b) => serde_json::to_value(b).unwrap_or(Value::Null),
    }
}

/// 工程配置 → 原版 `Config.get_struct()`（只有这 6 项，缺一项原版会抛 ArgumentError）。
pub fn config_struct(doc: &ProjectDoc) -> Value {
    serde_json::json!({
        "Name": doc.meta.name,
        "Cover": doc.meta.cover,
        "Width": doc.config.width,
        "Height": doc.config.height,
        "frame_rate": doc.config.frame_rate,
        "Zorder": normalize_zorder(&doc.config.zorder),
    })
}

/// 把当前工程合并进原 `.rgpj`（`base`）并输出。
///
/// 只替换 `config / mediadef / chartab / logfile[episode]`，其它集与未知顶层字段原样保留，
/// 因此「只改本集」不会误删别的剧本。`base` 传 `None` 表示新建工程。
pub fn export_rgpj(
    doc: &ProjectDoc,
    base: Option<&Value>,
    episode: &str,
) -> Result<String, String> {
    let mut root: Map<String, Value> = match base {
        Some(Value::Object(m)) => m.clone(),
        _ => Map::new(),
    };
    root.insert("config".into(), config_struct(doc));
    root.insert("mediadef".into(), media_struct(&doc.media)?);
    root.insert("chartab".into(), chars_struct(&doc.chars)?);
    let mut log = match root.get("logfile") {
        Some(Value::Object(m)) => m.clone(),
        _ => Map::new(),
    };
    log.insert(
        episode.to_string(),
        log_struct_with_overrides(&doc.rgl, Some(&doc.overrides))?,
    );
    root.insert("logfile".into(), Value::Object(log));
    if !doc.overrides.line_conflicts.is_empty()
        || root
            .get("_moworkshop")
            .and_then(|v| v.get("conflictsByEpisode"))
            .is_some()
    {
        let workshop = root
            .entry("_moworkshop")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("工程扩展无法解析，已停止保存")?;
        let episodes = workshop
            .entry("conflictsByEpisode")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("分集暂存格式不正确，已停止保存")?;
        if doc.overrides.line_conflicts.is_empty() {
            episodes.remove(episode);
        } else {
            episodes.insert(
                episode.into(),
                serde_json::to_value(&doc.overrides.line_conflicts).map_err(|e| e.to_string())?,
            );
        }
        if episodes.is_empty() {
            workshop.remove("conflictsByEpisode");
        }
        if workshop.is_empty() {
            root.remove("_moworkshop");
        }
    }

    // 只给原生计时或显式改过设置的集写入扩展。普通回声工程继续从媒体表解析路径。
    let echo = doc
        .overrides
        .global
        .echo_timing
        .unwrap_or(doc.meta.author == "回声工坊工程");
    let has_workspace = doc.meta.describe.contains("\n[mw-edit-workspace-v1]\n");
    if !echo
        || has_workspace
        || doc.overrides.global != GlobalOverride::default()
        || doc.meta.look != "ink"
        || !doc.overrides.markers.is_empty()
        || root
            .get("_moworkshop")
            .and_then(|v| v.get("settingsByEpisode"))
            .and_then(|v| v.get(episode))
            .is_some()
    {
        let workshop = root
            .entry("_moworkshop")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("工程扩展无法解析，已停止保存")?;
        let episodes = workshop
            .entry("settingsByEpisode")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("分集设置错误，已停止保存")?;
        let settings = episodes
            .entry(episode)
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("本集设置损坏，已停止保存")?;
        if settings.get("version").is_some_and(|v| v != 1) {
            return Err("本集演出设置版本不受支持，已停止保存".into());
        }
        let mut global = doc.overrides.global.clone();
        global.echo_timing = Some(echo);
        settings.insert("version".into(), 1.into());
        settings.insert("global".into(), serde_json::json!(global));
        settings.insert("look".into(), doc.meta.look.clone().into());
        settings.insert("author".into(), doc.meta.author.clone().into());
        if has_workspace {
            settings.insert("workspaceDescription".into(), doc.meta.describe.clone().into());
        } else {
            settings.remove("workspaceDescription");
        }
        if doc.overrides.markers.is_empty() {
            settings.remove("markers");
        } else {
            settings.insert(
                "markers".into(),
                serde_json::to_value(&doc.overrides.markers).map_err(|e| e.to_string())?,
            );
        }
        if !echo {
            settings.insert("portraits".into(), serde_json::json!(doc.portraits));
        }
    }
    // 原版 dump_json 用 indent=4；这里也按 4 空格输出，便于和原版文件对 diff
    let mut buf = Vec::new();
    let fmt = serde_json::ser::PrettyFormatter::with_indent(b"    ");
    let mut ser = serde_json::Serializer::with_formatter(&mut buf, fmt);
    Value::Object(root)
        .serialize(&mut ser)
        .map_err(|e| e.to_string())?;
    String::from_utf8(buf).map_err(|e| e.to_string())
}

/// 读取 `.rgpj` 文本为 JSON 值（供服务端合并用）。
pub fn parse_rgpj_value(text: &str) -> Result<Value, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    serde_json::from_str(text).map_err(|e| format!("不是合法的 .rgpj JSON：{}", e))
}

/// 剧集顺序：优先 `_moworkshop.episodeOrder`，其余按名字排序补在后面。
fn ordered_episodes(root: &Value, log_map: &Map<String, Value>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(list) = root
        .pointer("/_moworkshop/episodeOrder")
        .and_then(Value::as_array)
    {
        for item in list {
            if let Some(name) = item.as_str() {
                if log_map.contains_key(name) && !out.iter().any(|x| x == name) {
                    out.push(name.to_string());
                }
            }
        }
    }
    let mut rest: Vec<String> = log_map
        .keys()
        .filter(|name| !out.iter().any(|x| x == *name))
        .cloned()
        .collect();
    rest.sort();
    out.extend(rest);
    out
}

fn serialize_rgpj_value(value: &Value) -> Result<String, String> {
    let mut buf = Vec::new();
    let fmt = serde_json::ser::PrettyFormatter::with_indent(b"    ");
    let mut ser = serde_json::Serializer::with_formatter(&mut buf, fmt);
    value
        .serialize(&mut ser)
        .map_err(|e| e.to_string())?;
    String::from_utf8(buf).map_err(|e| e.to_string())
}

/// 调整 `.rgpj` 的剧集显示顺序，写入 `_moworkshop.episodeOrder`（不改动任何剧本内容）。
pub fn reorder_episodes(
    text: &str,
    order: &[String],
) -> Result<(String, Vec<String>), String> {
    let mut root = parse_rgpj_value(text)?;
    let log_map = root
        .get("logfile")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| "这个 .rgpj 里没有 logfile（剧本）".to_string())?;
    if log_map.is_empty() {
        return Err("工程里没有可用的剧本".into());
    }
    let mut final_order: Vec<String> = Vec::new();
    for name in order {
        if log_map.contains_key(name) && !final_order.iter().any(|x| x == name) {
            final_order.push(name.clone());
        }
    }
    let mut rest: Vec<String> = log_map
        .keys()
        .filter(|name| !final_order.iter().any(|x| x == *name))
        .cloned()
        .collect();
    rest.sort();
    final_order.extend(rest);
    let obj = root
        .as_object_mut()
        .ok_or_else(|| "工程扩展无法解析，已停止保存".to_string())?;
    let workshop = obj
        .entry("_moworkshop")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or_else(|| "工程扩展无法解析，已停止保存".to_string())?;
    workshop.insert(
        "episodeOrder".into(),
        serde_json::json!(final_order.clone()),
    );
    Ok((serialize_rgpj_value(&root)?, final_order))
}

/// 从 `.rgpj` 删除一集（连同该集的摸工坊扩展记录），至少保留一集。
pub fn delete_episode(
    text: &str,
    episode: &str,
) -> Result<(String, Vec<String>, bool), String> {
    let mut root = parse_rgpj_value(text)?;
    let log_map = root
        .get("logfile")
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| "这个 .rgpj 里没有 logfile（剧本）".to_string())?;
    if !log_map.contains_key(episode) {
        let current = ordered_episodes(&root, &log_map);
        return Ok((text.to_string(), current, false));
    }
    if log_map.len() <= 1 {
        return Err("至少保留一个剧本".into());
    }
    let remaining = ordered_episodes(&root, &log_map)
        .into_iter()
        .filter(|name| name != episode)
        .collect::<Vec<_>>();
    if let Some(log) = root.get_mut("logfile").and_then(Value::as_object_mut) {
        log.remove(episode);
    }
    let mut clear_extension = false;
    if let Some(workshop) = root.get_mut("_moworkshop").and_then(Value::as_object_mut) {
        for key in ["conflictsByEpisode", "settingsByEpisode"] {
            if let Some(map) = workshop.get_mut(key).and_then(Value::as_object_mut) {
                map.remove(episode);
            }
        }
        let empty_conflicts = workshop
            .get("conflictsByEpisode")
            .and_then(Value::as_object)
            .is_some_and(|m| m.is_empty());
        if empty_conflicts {
            workshop.remove("conflictsByEpisode");
        }
        let empty_settings = workshop
            .get("settingsByEpisode")
            .and_then(Value::as_object)
            .is_some_and(|m| m.is_empty());
        if empty_settings {
            workshop.remove("settingsByEpisode");
        }
        if workshop.contains_key("episodeOrder") {
            workshop.insert(
                "episodeOrder".into(),
                serde_json::json!(remaining.clone()),
            );
        }
        clear_extension = workshop.is_empty();
    }
    if clear_extension {
        if let Some(obj) = root.as_object_mut() {
            obj.remove("_moworkshop");
        }
    }
    Ok((serialize_rgpj_value(&root)?, remaining, true))
}

/// 原版 `backup_file`：`<media_dir>/backup/<Name>.<时间戳>.rgpj`，最多保留 10 份。
pub fn backup_rgpj(src: &Path, name: &str, stamp: &str) -> std::io::Result<PathBuf> {
    let dir = src
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("backup");
    std::fs::create_dir_all(&dir)?;
    let safe = name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let dst = dir.join(format!("{}.{}.rgpj", safe, stamp));
    std::fs::copy(src, &dst)?;
    // 超出 10 份时删最旧的（按文件名升序，时间戳可排序）
    let mut list: Vec<PathBuf> = std::fs::read_dir(&dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.extension().map(|x| x == "rgpj").unwrap_or(false)
                && p.file_name()
                    .map(|f| f.to_string_lossy().starts_with(&format!("{}.", safe)))
                    .unwrap_or(false)
        })
        .collect();
    list.sort();
    while list.len() > 10 {
        let old = list.remove(0);
        let _ = std::fs::remove_file(old);
    }
    Ok(dst)
}

#[cfg(test)]
mod export_tests {
    use super::*;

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
}
