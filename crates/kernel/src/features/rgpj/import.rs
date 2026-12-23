//! `.rgpj` JSON → 摸工坊工程文档：媒体定义、角色表、剧集选择与剧本行还原。
use super::apply_episode_settings;
use super::episodes::ordered_episodes;
use super::line::line_output;
use super::paths::resolve_path;
use super::values::{media_literal, s};
use crate::model::*;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;

pub struct RgpjProject {
    pub doc: ProjectDoc,
    pub episodes: Vec<String>,
    pub episode: String,
    pub source_path: String,
    pub root: String,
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
        let out = line_output(line, o, &mut warnings);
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
    apply_episode_settings(
        &root,
        &episode,
        &mut meta,
        &mut global,
        &mut markers,
        &mut portraits,
    )?;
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
