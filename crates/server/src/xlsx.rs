//! xlsx 角色表 → 回声工坊九列 TSV。
//! xlsx 本质是 zip+xml，这里用 server 已有的 zip crate 解压，手写最小 XML 扫描，不引入新依赖。
//! 列名做中英文别名映射，列顺序可变；缺列补 "NA"/0。

use std::io::Cursor;

/// 标准九列（与 kernel::media::CHAR_COLUMNS 一致）
const COLS: [&str; 9] = [
    "Name",
    "Subtype",
    "Animation",
    "Bubble",
    "Voice",
    "SpeechRate",
    "PitchRate",
    "Header",
    "HitPoint",
];

/// 每列可识别的表头别名（小写比较）
fn aliases(i: usize) -> &'static [&'static str] {
    match i {
        0 => &["name", "名字", "姓名", "角色名", "角色", "人物", "说话人"],
        1 => &["subtype", "差分", "类型", "变体", "表情", "sub type"],
        2 => &["animation", "立绘", "动画", "形象", "图片", "portrait"],
        3 => &["bubble", "气泡", "对话框", "气泡样式"],
        4 => &["voice", "语音", "配音", "声音", "音色"],
        5 => &["speechrate", "语速", "说话速度", "rate"],
        6 => &["pitchrate", "语调", "音调", "音高", "pitch"],
        7 => &["header", "头衔", "称呼", "标题", "前缀"],
        8 => &["hitpoint", "血量", "生命", "hp", "体力"],
        _ => &[],
    }
}

fn unescape(s: &str) -> String {
    // 数字字符引用先处理，再处理命名实体；&amp; 最后，避免二次解码
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            if let Some(rel) = s[i..].find(';') {
                let end = i + rel;
                let ent = &s[i + 1..end];
                let ch = match ent {
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    "amp" => Some('&'),
                    _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                        u32::from_str_radix(&ent[2..], 16)
                            .ok()
                            .and_then(char::from_u32)
                    }
                    _ if ent.starts_with('#') => {
                        ent[1..].parse::<u32>().ok().and_then(char::from_u32)
                    }
                    _ => None,
                };
                if let Some(c) = ch {
                    out.push(c);
                    i = end + 1;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// 抓取 tag 之间第一个片段，如 between(xml, "<v>", "</v>")
fn between<'a>(s: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let a = s.find(open)? + open.len();
    let b = s[a..].find(close)? + a;
    Some(&s[a..b])
}

/// 拼接一段 XML 里所有 <t> ... </t> 的文本（用于 sharedString 与 inlineStr）
fn texts_of(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(p) = rest.find("<t") {
        let after_open = &rest[p + 2..];
        let gt = match after_open.find('>') {
            Some(g) => g,
            None => break,
        };
        let body_start = p + 2 + gt + 1;
        let body = &rest[body_start..];
        let end = match body.find("</t>") {
            Some(e) => e,
            None => break,
        };
        out.push_str(&unescape(&body[..end]));
        rest = &body[end + 4..];
    }
    out
}

/// 列字母（A=0, B=1, ..., AA=26）转索引
fn col_index(ref_text: &str) -> Option<usize> {
    let letters: String = ref_text
        .chars()
        .take_while(|c| c.is_ascii_alphabetic())
        .collect();
    if letters.is_empty() {
        return None;
    }
    let mut n = 0usize;
    for c in letters.bytes() {
        n = n * 26 + (c.to_ascii_uppercase() - b'A') as usize + 1;
    }
    Some(n - 1)
}

/// 解析 sharedStrings.xml，返回所有共享字符串
fn parse_shared(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(p) = rest.find("<si") {
        let after = &rest[p + 3..];
        let close = match after.find("</si>") {
            Some(c) => c,
            None => break,
        };
        let item = &after[..close];
        out.push(texts_of(item));
        rest = &after[close + 5..];
    }
    out
}

/// 解析单个 <c> 单元格文本。head 是 `<c ...>` 开标签（含 t="s"），body 是标签内容。
fn cell_text(head: &str, body: &str, shared: &[String]) -> String {
    let is_shared = head.contains("t=\"s\"") || head.contains("t='s'");
    let is_inline = head.contains("inlineStr") || body.contains("<is>");
    if is_inline {
        return texts_of(body);
    }
    let v = between(body, "<v>", "</v>").unwrap_or("").trim();
    if is_shared {
        if let Ok(i) = v.parse::<usize>() {
            return shared.get(i).cloned().unwrap_or_default();
        }
    }
    unescape(v)
}

/// 解析 sheet xml 成二维表（行 → 列文本）
fn parse_sheet(xml: &str, shared: &[String]) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut rest = xml;
    while let Some(p) = rest.find("<row") {
        let after_open = &rest[p + 4..];
        let gt = match after_open.find('>') {
            Some(g) => g,
            None => break,
        };
        let row_start = p + 4 + gt + 1;
        let row_xml = &rest[row_start..];
        let row_end = match row_xml.find("</row>") {
            Some(e) => e,
            None => break,
        };
        let row_content = &row_xml[..row_end];

        let mut cells: Vec<(usize, String)> = Vec::new();
        let mut cs = row_content;
        let mut auto_col = 0usize;
        while let Some(cp) = cs.find("<c") {
            let c_after = &cs[cp + 2..];
            let c_gt = match c_after.find('>') {
                Some(g) => g,
                None => break,
            };
            // 自闭合 <c .../> 跳过
            let head = &c_after[..c_gt];
            let body_start = cp + 2 + c_gt + 1;
            let (cell_body, next) = if head.trim_end().ends_with('/') {
                ("", &cs[body_start..])
            } else if let Some(ce) = cs[body_start..].find("</c>") {
                (&cs[body_start..body_start + ce], &cs[body_start + ce + 4..])
            } else {
                ("", &cs[body_start..])
            };
            let col = between(head, "r=\"", "\"")
                .or_else(|| between(head, "r='", "'"))
                .and_then(col_index)
                .unwrap_or(auto_col);
            auto_col = col + 1;
            let text = cell_text(head, cell_body, shared);
            cells.push((col, text));
            cs = next;
        }
        let max_col = cells
            .iter()
            .map(|(c, _)| *c)
            .max()
            .map(|m| m + 1)
            .unwrap_or(0);
        let mut row = vec![String::new(); max_col];
        for (c, t) in cells {
            row[c] = t;
        }
        rows.push(row);
        rest = &row_xml[row_end + 6..];
    }
    rows
}

/// 找 workbook 里第一张 sheet 的目标路径；找不到默认 xl/worksheets/sheet1.xml
fn first_sheet_path(archive: &mut zip::ZipArchive<Cursor<Vec<u8>>>) -> String {
    if let Ok(mut f) = archive.by_name("xl/workbook.xml") {
        use std::io::Read;
        let mut s = String::new();
        let _ = f.read_to_string(&mut s);
        // <sheet ... r:id="rId1" .../>，再查 rels；这里直接找 sheet1.xml（绝大多数单表工作簿）
        if s.contains("<sheet ") && !s.contains("sheet2.xml") {
            return "xl/worksheets/sheet1.xml".to_string();
        }
    }
    "xl/worksheets/sheet1.xml".to_string()
}

fn read_entry(archive: &mut zip::ZipArchive<Cursor<Vec<u8>>>, name: &str) -> Option<String> {
    use std::io::Read;
    let mut f = archive.by_name(name).ok()?;
    let mut s = String::new();
    f.read_to_string(&mut s).ok()?;
    Some(s)
}

/// 主入口：xlsx 字节 → 九列 TSV 字符串
pub fn xlsx_to_char_tsv(bytes: &[u8]) -> Result<String, String> {
    let cur = Cursor::new(bytes.to_vec());
    let mut archive =
        zip::ZipArchive::new(cur).map_err(|e| format!("不是有效的 xlsx（zip 损坏）：{}", e))?;

    let shared = read_entry(&mut archive, "xl/sharedStrings.xml")
        .map(|s| parse_shared(&s))
        .unwrap_or_default();

    let sheet_path = first_sheet_path(&mut archive);
    let sheet = read_entry(&mut archive, &sheet_path)
        .or_else(|| read_entry(&mut archive, "xl/worksheets/sheet1.xml"))
        .ok_or_else(|| "找不到工作表 sheet1.xml".to_string())?;
    let rows = parse_sheet(&sheet, &shared);
    if rows.is_empty() {
        return Err("角色表是空的".to_string());
    }

    // 定位表头行：某行中命中的别名列数 >= 2
    let mut header_idx = None;
    let mut best = 0usize;
    for (ri, row) in rows.iter().enumerate() {
        let mut hit = 0;
        for cell in row {
            let key = cell.trim().to_lowercase();
            if COLS
                .iter()
                .enumerate()
                .any(|(i, _)| aliases(i).iter().any(|a| *a == key))
            {
                hit += 1;
            }
        }
        if hit > best {
            best = hit;
            header_idx = Some(ri);
        }
    }

    let (header, data_rows) = if best >= 2 {
        let hi = header_idx.unwrap();
        (
            Some(&rows[hi]),
            rows.iter().skip(hi + 1).cloned().collect::<Vec<_>>(),
        )
    } else {
        (None, rows.clone())
    };

    // 列映射：标准列 i ← 源列索引
    let mut map: Vec<Option<usize>> = vec![None; 9];
    if let Some(h) = header {
        for (src, cell) in h.iter().enumerate() {
            let key = cell.trim().to_lowercase();
            for (i, cell_slot) in map.iter_mut().enumerate() {
                if aliases(i).iter().any(|a| *a == key) {
                    *cell_slot = Some(src);
                }
            }
        }
    } else {
        // 无表头：按顺序对位（标准九列）
        for (i, cell_slot) in map.iter_mut().enumerate() {
            *cell_slot = Some(i);
        }
    }
    // Name 列必须有
    if map[0].is_none() {
        return Err("找不到「名字/Name」列".to_string());
    }

    // 输出 TSV
    let mut out = String::new();
    out.push_str(&COLS.join("\t"));
    out.push('\n');
    for row in data_rows {
        let mut vals = Vec::with_capacity(9);
        for (i, col) in map.iter().enumerate() {
            let v = col.and_then(|c| row.get(c)).cloned().unwrap_or_default();
            let v = v.trim().replace(['\t', '\n'], " ");
            let v = if v.is_empty() {
                if i == 5 || i == 6 {
                    "0".to_string()
                } else {
                    "NA".to_string()
                }
            } else {
                v
            };
            vals.push(v);
        }
        // 跳过完全空行或名字为空的行
        if vals[0].is_empty() || vals[0] == "NA" {
            continue;
        }
        out.push_str(&vals.join("\t"));
        out.push('\n');
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn make_xlsx(shared: &[&str], sheet: &str) -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(Cursor::new(&mut buf));
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            let ss = format!(
                "<?xml version=\"1.0\"?><sst>{}</sst>",
                shared
                    .iter()
                    .map(|s| format!("<si><t>{}</t></si>", s))
                    .collect::<String>()
            );
            zw.start_file("xl/sharedStrings.xml", opts).unwrap();
            zw.write_all(ss.as_bytes()).unwrap();
            zw.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
            zw.write_all(sheet.as_bytes()).unwrap();
            zw.finish().unwrap();
        }
        buf
    }

    #[test]
    fn parses_standard_char_table() {
        // 表头 + 两行，中文表头，语音/语速
        let sheet = "<?xml version=\"1.0\"?><worksheet><sheetData>\
            <row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"B1\" t=\"s\"><v>1</v></c><c r=\"F1\" t=\"s\"><v>2</v></c></row>\
            <row r=\"2\"><c r=\"A2\" t=\"s\"><v>3</v></c><c r=\"B2\" t=\"s\"><v>4</v></c><c r=\"F2\"><v>210</v></c></row>\
            <row r=\"3\"><c r=\"A3\" t=\"s\"><v>5</v></c><c r=\"B3\" t=\"s\"><v>4</v></c><c r=\"F3\"><v>195</v></c></row>\
            </sheetData></worksheet>";
        let bytes = make_xlsx(
            &["名字", "差分", "语速", "柳在宽", "default", "崔允"],
            sheet,
        );
        let tsv = xlsx_to_char_tsv(&bytes).unwrap();
        let lines: Vec<&str> = tsv.lines().collect();
        assert_eq!(
            lines[0],
            "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHeader\tHitPoint"
        );
        assert_eq!(lines.len(), 3, "表头 + 2 行");
        let r1: Vec<&str> = lines[1].split('\t').collect();
        assert_eq!(r1[0], "柳在宽");
        assert_eq!(r1[1], "default");
        assert_eq!(r1[5], "210");
        assert_eq!(r1[2], "NA"); // 缺列补 NA
        assert_eq!(r1[6], "0"); // 缺列补 0
        let r2: Vec<&str> = lines[2].split('\t').collect();
        assert_eq!(r2[0], "崔允");
    }

    #[test]
    fn rejects_non_zip() {
        assert!(xlsx_to_char_tsv(b"not a zip").is_err());
    }
}
