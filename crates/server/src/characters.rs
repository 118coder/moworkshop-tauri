//! 角色表使用物理行号（表头为 1），保留原换行、空行及未选中的自定义列。
use super::{json, kmedia, ProjectDoc, Value};
use std::collections::BTreeSet;

struct Table<'a> {
    rows: Vec<&'a str>,
    head: Vec<&'a str>,
    name: usize,
    subtype: Option<usize>,
}
impl<'a> Table<'a> {
    fn read(text: &'a str) -> Result<Self, String> {
        let rows: Vec<_> = text.split_inclusive('\n').collect();
        let head: Vec<_> = rows
            .first()
            .ok_or("角色表为空，请先导入角色表")?
            .trim_start_matches('\u{feff}')
            .split('\t')
            .map(str::trim)
            .collect();
        if head.iter().any(|s| s.is_empty())
            || head.iter().collect::<BTreeSet<_>>().len() != head.len()
        {
            return Err("角色表有空白或重复列名，请先修正表头".into());
        }
        Ok(Self {
            name: head
                .iter()
                .position(|s| *s == "Name")
                .ok_or("角色表缺少 Name 列")?,
            subtype: head.iter().position(|s| *s == "Subtype"),
            head,
            rows,
        })
    }
    fn row(&self, n: usize) -> Option<(Vec<&'a str>, &'a str, &'a str)> {
        if n < 2 {
            return None;
        }
        let cells: Vec<_> = self
            .rows
            .get(n - 1)?
            .trim_end_matches(['\r', '\n'])
            .split('\t')
            .collect();
        let name = cells.get(self.name)?.trim();
        if name.is_empty() || cells.len() < 2 {
            return None;
        }
        let sub = self
            .subtype
            .and_then(|i| cells.get(i))
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("default");
        Some((cells, name, sub))
    }
}
pub(super) fn list(doc: &ProjectDoc, args: &Value) -> Result<Value, String> {
    let table = Table::read(&doc.chars)?;
    let query = args["query"].as_str().unwrap_or("").trim().to_lowercase();
    let from = args["row"].as_u64().unwrap_or(2) as usize;
    let limit = args["limit"].as_u64().unwrap_or(100) as usize;
    let mut items = vec![];
    let mut next = 0;
    for i in from..=table.rows.len() {
        let Some((cells, name, sub)) = table.row(i) else {
            continue;
        };
        if !query.is_empty() && !table.rows[i - 1].to_lowercase().contains(&query) {
            continue;
        }
        if items.len() == limit {
            next = i;
            break;
        }
        let values: serde_json::Map<_, _> = table
            .head
            .iter()
            .enumerate()
            .map(|(j, h)| (h.to_string(), json!(cells.get(j).unwrap_or(&""))))
            .collect();
        items.push(json!({"row":i,"name":name,"subtype":sub,"values":values}));
    }
    let editable: Vec<_> = table
        .head
        .iter()
        .filter(|h| !matches!(**h, "Name" | "Subtype"))
        .collect();
    Ok(json!({"items":items,"editable":editable,"nextRow":next,"totalRows":table.rows.len()}))
}
fn portrait(doc: &ProjectDoc, field: &str, value: &str) -> Result<Option<String>, String> {
    if value == "NA" || !matches!(field, "Animation" | "Bubble") {
        return Ok(None);
    }
    let (media, _) = kmedia::parse_media_def_with_diags(&doc.media);
    let m = media
        .iter()
        .find(|m| m.name == value)
        .ok_or_else(|| format!("素材 {value} 不存在，请先 list_media"))?;
    match (field, m.media_type.as_str()) {
        ("Animation", "Animation" | "Sprite" | "GroupedAnimation" | "BuiltInAnimation") => m
            .s("filepath")
            .filter(|p| !p.is_empty())
            .map(|p| Some(p.into()))
            .ok_or_else(|| "此立绘没有单张图片路径，请先配置映射".into()),
        ("Bubble", "Bubble" | "Balloon" | "DynamicBubble" | "ChatWindow") => Ok(None),
        _ => Err(format!("素材 {value} 的类型与 {field} 不匹配")),
    }
}
pub(super) fn edit(doc: &mut ProjectDoc, args: &Value) -> Result<Value, String> {
    let apply = args["apply"] == true;
    if apply && args.get("ifRevision").is_none() {
        return Err("批改必须携带 character_rows 返回的 ifRevision（revision 值）".into());
    }
    let table = Table::read(&doc.chars)?;
    let field = args["field"].as_str().unwrap_or("");
    if matches!(field, "Name" | "Subtype") {
        return Err("不能批改角色名或差分名，请使用角色更名功能以同步剧本引用".into());
    }
    let col = table
        .head
        .iter()
        .position(|h| *h == field)
        .ok_or("属性不存在，请先查看 character_rows 的 editable")?;
    let value = args["value"].as_str().unwrap_or("").trim();
    if value.is_empty() || value.contains(['\t', '\r', '\n', '\0']) {
        return Err("新值不能为空或含制表符、换行".into());
    }
    if matches!(field, "SpeechRate" | "PitchRate")
        && !value
            .parse::<i32>()
            .is_ok_and(|v| (-500..=500).contains(&v))
    {
        return Err("语速和音调须为 -500 至 500 的整数".into());
    }
    let path = portrait(doc, field, value)?;
    let mut changes = vec![];
    let mut seen = BTreeSet::new();
    let mut replacements = vec![];
    let mut maps = doc.portraits.clone();
    for index in args["rows"].as_array().ok_or("请选择差分行")? {
        let n = index.as_u64().unwrap_or(0) as usize;
        if !seen.insert(n) {
            return Err(format!("重复选择第 {n} 行"));
        }
        let (mut cells, name, sub) = table
            .row(n)
            .ok_or_else(|| format!("角色表第 {n} 行越界或没有差分，请重新读取 character_rows"))?;
        let old = cells.get(col).copied().unwrap_or("");
        changes.push(json!({"row":n,"name":name,"subtype":sub,"before":old,"after":value}));
        if field == "Animation" {
            let entry = maps.entry(name.to_string()).or_default();
            if let Some(ref p) = path {
                entry.insert(sub.to_string(), p.clone());
            } else {
                entry.remove(sub);
            }
        }
        if cells.len() <= col {
            cells.resize(col + 1, "");
        }
        cells[col] = value;
        let raw = table.rows[n - 1];
        let suffix = &raw[raw.trim_end_matches(['\r', '\n']).len()..];
        replacements.push((n - 1, cells.join("\t") + suffix));
    }
    if apply {
        let mut rows = table.rows;
        for (n, line) in &replacements {
            rows[*n] = line;
        }
        doc.chars = rows.concat();
        doc.portraits = maps;
    }
    Ok(json!({"changes":changes,"field":field,"applied":apply}))
}

/// 角色表决定绑定关系。手动指定的另一张立绘不随媒体更名被覆盖。
pub(super) fn relink_portraits(
    doc: &mut ProjectDoc,
    edits: &std::collections::BTreeMap<String, (String, String)>,
    root: Option<&std::path::Path>,
) {
    let Ok(table) = Table::read(&doc.chars) else {
        return;
    };
    let Some(col) = table.head.iter().position(|k| *k == "Animation") else {
        return;
    };
    for n in 2..=table.rows.len() {
        let Some((cells, name, sub)) = table.row(n) else {
            continue;
        };
        let Some((old, new)) = cells.get(col).and_then(|v| edits.get(v.trim())) else {
            continue;
        };
        let map = doc.portraits.entry(name.to_owned()).or_default();
        if let Some(prev) = map.get(sub).filter(|s| !s.is_empty()) {
            if !same_portrait(prev, old, root) {
                continue;
            }
        }
        map.insert(sub.to_string(), new.clone());
    }
}

fn same_portrait(prev: &str, old: &str, root: Option<&std::path::Path>) -> bool {
    let normalize = |s: &str| {
        s.replace('\\', "/")
            .trim_start_matches("//?/")
            .to_lowercase()
    };
    let relative = old
        .strip_prefix("@/")
        .or_else(|| old.strip_prefix("./"))
        .unwrap_or(old);
    normalize(prev) == normalize(old)
        || root.is_some_and(|r| normalize(&r.join(relative).to_string_lossy()) == normalize(prev))
}
/// 自动生成的角色映射随媒体更新，不能再作为另一条脱机素材让用户选第二次。
pub(super) fn bound_portraits(
    doc: &ProjectDoc,
    root: Option<&std::path::Path>,
) -> BTreeSet<(String, String)> {
    let mut out = BTreeSet::new();
    let Ok(t) = Table::read(&doc.chars) else {
        return out;
    };
    let Some(col) = t.head.iter().position(|k| *k == "Animation") else {
        return out;
    };
    let media: std::collections::BTreeMap<_, _> = kmedia::media_paths(&doc.media)
        .into_iter()
        .filter(|x| x.field == "filepath")
        .map(|x| (x.name, x.value))
        .collect();
    for n in 2..=t.rows.len() {
        let Some((cells, name, sub)) = t.row(n) else {
            continue;
        };
        let Some(prev) = doc.portraits.get(name).and_then(|v| v.get(sub)) else {
            continue;
        };
        if cells
            .get(col)
            .and_then(|x| media.get(x.trim()))
            .is_some_and(|old| same_portrait(prev, old, root))
        {
            out.insert((name.into(), sub.into()));
        }
    }
    out
}
