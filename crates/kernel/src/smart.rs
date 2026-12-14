//! 智能建项：只生成数据，调用方负责限定保存位置和独占写入。
use crate::{
    importer::{self, LogFormat},
    project, rgpj,
};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, path::Path};
type Object = Map<String, Value>;
fn builtin(style: &str) -> Result<Value, String> {
    let doc = project::sample_doc();
    let bg = match style {
        "study" => "bg_study",
        "street" => "bg_street",
        "caption" => "bg_void",
        _ => return Err("模板不存在".into()),
    };
    let mut media = rgpj::media_struct(&doc.media)?;
    media.as_object_mut().unwrap().retain(|k, _| {
        k == bg
            || k == "bubble_caption"
            || (style != "caption"
                && matches!(k.as_str(), "liu" | "cui" | "bubble_left" | "bubble_right"))
    });
    for key in ["liu", "cui"] {
        if media.get(key).is_some() {
            media[key]["filepath"] = json!(format!("char:{key}-normal"));
        }
    }
    let caption = json!({"Animation":"NA","Bubble":"bubble_caption"});
    let slots = if style == "caption" {
        json!({"0":caption})
    } else {
        json!({"0":{"Animation":"liu","Bubble":"bubble_left"},"1":{"Animation":"cui","Bubble":"bubble_right"}})
    };
    let mut config = rgpj::config_struct(&doc);
    config["Cover"] = json!("");
    Ok(
        json!({"config":config,"media":{"static":media},"charactor":{"static":{"旁白":caption},"dynamic":slots,"header":"Header","custom":["Header"]},"preset":rgpj::log_struct(&format!("<background>:{bg}"))?}),
    )
}
fn template(args: &Value, warnings: &mut Vec<String>) -> Result<Value, String> {
    let style = args["template"].as_str().unwrap_or("study");
    if style != "rgint" {
        if args.get("rgint").is_some() || args.get("assetDir").is_some() {
            return Err("外部模板须同时选择 template=rgint".into());
        }
        return builtin(style);
    }
    let source = args["rgint"]
        .as_str()
        .filter(|s| s.len() <= 512 * 1024)
        .ok_or("请提供不超过 512 KiB 的 main.rgint 文本")?;
    let mut t: Value = serde_json::from_str(source.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("模板 JSON 无效：{e}"))?;
    let dir = args["assetDir"]
        .as_str()
        .unwrap_or("")
        .trim()
        .trim_matches('"')
        .replace('\\', "/");
    for (key, lo, hi) in [
        ("Width", 1, 8192),
        ("Height", 1, 8192),
        ("frame_rate", 1, 240),
    ] {
        if !t["config"][key]
            .as_u64()
            .is_some_and(|v| (lo..=hi).contains(&v))
        {
            return Err(format!("请检查模板 config.{key}，范围 {lo}–{hi}"));
        }
    }
    if !t["media"]["static"].is_object() {
        return Err("模板缺少 media.static".into());
    }
    for m in t["media"]["static"].as_object_mut().unwrap().values_mut() {
        for k in ["filepath", "fontfile", "image"] {
            if let Some(s) = m[k].as_str().and_then(|s| s.strip_prefix("@/")) {
                if !Path::new(&dir).is_absolute()
                    || dir.starts_with("//")
                    || dir.chars().any(char::is_control)
                    || s.contains(['\\', ':'])
                    || s.split('/').any(|p| matches!(p, ".." | "." | ""))
                {
                    return Err("请填 main.rgint 所在本机绝对目录，模板资源不可跨出该目录".into());
                }
                m[k] = json!(format!("{}/{s}", dir.trim_end_matches('/')));
            }
        }
    }
    warnings.push(
        "外部模板按路径链接，不复制素材、不检查字体或图片是否存在。请仅使用可信模板并遵守原许可。"
            .into(),
    );
    Ok(t)
}
fn characters(t: &Value, names: &[&str]) -> Result<Value, String> {
    let def = &t["charactor"];
    let slots = def["dynamic"]
        .as_object()
        .filter(|x| !x.is_empty())
        .ok_or("模板缺少 charactor.dynamic 动态角色")?;
    let fixed = def["static"]
        .as_object()
        .ok_or("模板缺少 charactor.static 固定角色")?;
    let custom = def["custom"]
        .as_array()
        .ok_or("请检查模板 charactor.custom 自定义列")?;
    let def_size = def.to_string().len();
    let mut rows = Object::new();
    let mut i = 0;
    for name in fixed
        .keys()
        .map(String::as_str)
        .chain(names.iter().copied())
    {
        let key = format!("{name}.default");
        if rows.contains_key(&key) {
            continue;
        }
        if name.is_empty()
            || name
                .chars()
                .any(|c| !c.is_alphanumeric() && c != '_' && c != ' ')
        {
            return Err(format!("模板固定角色名无效：{name}"));
        }
        let slot = if let Some(s) = fixed.get(name) {
            s
        } else {
            let s = &def["dynamic"][(i % slots.len()).to_string()];
            i += 1;
            s
        };
        let mut row =
            json!({"Name":name,"Subtype":"default","Voice":"NA","SpeechRate":0,"PitchRate":0});
        for k in ["Animation", "Bubble"] {
            row[k] = json!(slot[k]
                .as_str()
                .ok_or_else(|| format!("请检查角色 {name} 的 {k} 或动态角色编号"))?)
        }
        for k in custom
            .iter()
            .chain(std::iter::once(&def["header"]))
            .filter(|x| !x.is_null())
        {
            let k = k
                .as_str()
                .filter(|s| !s.is_empty() && !s.contains(['\t', '\n', '\r']))
                .ok_or("模板自定义列名无效")?;
            if matches!(
                k,
                "Name" | "Subtype" | "Animation" | "Bubble" | "Voice" | "SpeechRate" | "PitchRate"
            ) {
                continue;
            }
            row[k] = slot.get(k).cloned().unwrap_or_else(|| {
                if def["header"] == k {
                    json!(name)
                } else {
                    json!("Init")
                }
            });
        }
        rows.insert(key, row);
        if rows.len() > 1024 || rows.len() * def_size > 64 * 1024 * 1024 {
            return Err("角色模板过大，请简化固定角色和列".into());
        }
    }
    Ok(Value::Object(rows))
}
fn numbered(obj: &Value) -> Result<Object, String> {
    let mut out = Object::new();
    if obj.is_null() {
        return Ok(out);
    }
    let set = obj.as_object().ok_or("模板剧本应按 0、1、2 编号")?;
    for i in 0..set.len() {
        let k = i.to_string();
        let v = set
            .get(&k)
            .filter(|v| v["type"].is_string())
            .ok_or("模板剧本编号不连续或缺失类型")?;
        out.insert(k, v.clone());
    }
    Ok(out)
}
fn brief(s: &str) -> String {
    let mut it = s.chars();
    let mut out: String = it.by_ref().take(90).collect();
    if it.next().is_some() {
        out.push('…')
    }
    out
}
/// 每集都从序列化的结构读回并实际编译；不为每集反复复制整部长稿。
pub fn plan(args: &Value) -> Result<(Value, Value), String> {
    let input = args["text"].as_str().ok_or("缺少原文")?;
    let name = args["name"].as_str().ok_or("缺少工程名")?;
    let fmt =
        LogFormat::from_key(args["format"].as_str().unwrap_or("auto")).ok_or("日志格式不存在")?;
    let story = importer::parse_story(input, fmt).map_err(|e| e.to_string())?;
    let mut warnings = story.warnings;
    let size = match args["perEpisode"].as_u64().unwrap_or(200) {
        0 => story.lines.len(),
        n => n as usize,
    };
    let count = story.lines.len().div_ceil(size);
    if count > 500 {
        return Err("最多 500 集，请调大每集发言数".into());
    }
    let mut t = template(args, &mut warnings)?;
    let mut names = vec![];
    let mut counts = HashMap::new();
    for l in &story.lines {
        let n = counts.entry(l.speaker.as_str()).or_insert(0);
        if *n == 0 {
            names.push(l.speaker.as_str())
        }
        *n += 1;
    }
    let rows = characters(&t, &names)?;
    let mut speakers = vec![];
    for n in names {
        let row = &rows[format!("{n}.default")];
        speakers.push(
            json!({"name":n,"count":counts[n],"animation":row["Animation"],"bubble":row["Bubble"]}),
        )
    }
    t["config"]["Name"] = json!(name);
    t["config"]["Cover"] = json!(args["cover"].as_str().unwrap_or(""));
    let mut root =
        json!({"config":t["config"],"mediadef":t["media"]["static"],"chartab":rows,"logfile":{}});
    let preset = numbered(&t["preset"])?;
    if (root.to_string().len() + t["preset"].to_string().len()) * count > 64 * 1024 * 1024 {
        return Err("分集过多或模板过大，请调大每集发言数".into());
    }
    let mut logs = Object::new();
    let mut episodes = vec![];
    let mut diag_count = 0;
    for (i, group) in story.lines.chunks(size).enumerate() {
        let ep = format!("第{:03}集", i + 1);
        let mut log = preset.clone();
        let mut body = vec![];
        for l in group {
            let text = importer::literal(&l.text);
            if text.chars().count() > 8192 {
                return Err(format!(
                    "{ep} 中 {} 的单条发言超过 8192 字，请拆行",
                    l.speaker
                ));
            }
            body.push(format!("[{}]:{}", l.speaker, text));
        }
        let parsed = rgpj::log_struct(&body.join("\n"))?;
        for (j, l) in group.iter().enumerate() {
            let item = &parsed[j.to_string()];
            if item["type"] != "dialog"
                || item["charactor_set"]["0"]["name"] != l.speaker
                || item["content"] != importer::literal(&l.text)
            {
                return Err(format!(
                    "第 {} 条发言无法无损保存，请检查正文",
                    i * size + j + 1
                ));
            }
            log.insert(log.len().to_string(), item.clone());
        }
        root["logfile"][&ep] = Value::Object(log);
        let doc = rgpj::import_rgpj(&root.to_string(), "draft.rgpj", Some(&ep))?.doc;
        if !doc.rgl.trim_end_matches('\n').ends_with(&body.join("\n")) {
            return Err(format!("{ep} 读回对白不一致，未写入"));
        }
        let (_, tl, diag) = project::compile_doc(&doc);
        if let Some(e) = diag.errors.first() {
            return Err(format!("{ep} 编译失败：{e}"));
        }
        diag_count += diag.warnings.len();
        episodes.push(json!({"name":ep,"start":i*size+1,"end":i*size+group.len(),"frames":tl.total_frames,"first":brief(&body[0]),"last":brief(body.last().unwrap())}));
        logs.insert(
            ep.clone(),
            root["logfile"]
                .as_object_mut()
                .unwrap()
                .remove(&ep)
                .unwrap(),
        );
    }
    if diag_count > 0 {
        warnings.push(format!("编译共 {diag_count} 条提醒，打开各集查看诊断"))
    }
    if !t["example"].is_null() && args["includeExample"] == true {
        logs.insert("示例剧本".into(), Value::Object(numbered(&t["example"])?));
        warnings.push("已附带模板示例，单独存放，不计入导入集数和编译检查".into())
    }
    root["logfile"] = Value::Object(logs);
    if args["keepSource"] == true {
        root["moworkshopSource"] = json!({"text":input,"format":story.format.key()});
        warnings.push("已附原文，分享工程可能公开账号与时间".into())
    }
    let summary = json!({"name":name,"format":story.format.key(),"lines":story.lines.len(),"speakers":speakers,"episodes":episodes,"warnings":warnings});
    Ok((root, summary))
}
