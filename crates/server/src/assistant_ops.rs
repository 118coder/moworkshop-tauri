//! 规则式离线助手：按关键词在剧本里插入演出指令或解释功能。
use super::{kernel_build, ProjectDoc};
use serde_json::{json, Value};


// ---------------- 助手（规则式，可离线） ----------------

pub(crate) fn assistant(msg: &str, doc: &ProjectDoc, line: usize) -> Value {
    let mut lines: Vec<String> = doc.rgl.lines().map(|s| s.to_string()).collect();
    let low = msg.to_lowercase();
    let has = |keys: &[&str]| keys.iter().any(|k| low.contains(k));
    let mut actions: Vec<String> = vec![];
    let reply: String;
    let insert_after = |lines: &mut Vec<String>, at: usize, text: String| {
        let idx = at.min(lines.len());
        lines.insert(idx, text);
    };
    let target = if line > 0 { line } else { lines.len() };
    let mut changed = true;

    if has(&["修复", "检查", "问题", "错误", "诊断"]) {
        let b = kernel_build(doc);
        let mut items = vec![];
        for e in b
            .diagnostics
            .errors
            .iter()
            .chain(b.diagnostics.warnings.iter())
        {
            items.push(format!("第{}行 · {}", e.line.unwrap_or(0), e.message));
        }
        if items.is_empty() {
            reply = "我检查过了，现在没有语法或资源问题。要不要我帮你加一段天气或镜头？".into();
        } else {
            reply = format!(
                "找到 {} 处可以处理的点：\n{}",
                items.len(),
                items
                    .iter()
                    .take(6)
                    .map(|s| format!("· {}", s))
                    .collect::<Vec<_>>()
                    .join("\n")
            );
            actions.push("点右上角「问题」可以逐条一键修复；也可以让我直接改。".into());
        }
        changed = false;
    } else if has(&["雨", "rain"]) {
        insert_after(&mut lines, target, "<fx:weather.rain>:amount=(1,1)".into());
        insert_after(&mut lines, target + 1, "<fx:fx.vignette>:amount=(0.45,0.45)".into());
        reply = "已加上暴雨和暗角。想更狠可以再加震屏。".into();
        actions.push("插入 <fx:weather.rain>:amount=(1,1)".into());
        actions.push("插入 <fx:fx.vignette>:amount=(0.45,0.45)".into());
    } else if has(&["雪", "snow"]) {
        insert_after(&mut lines, target, "<fx:weather.snow>:amount=(0.35,0.35)".into());
        reply = "加了一层小雪。雪夜适合配冷调，再加 <fx:fx.grade>:grade=cold 会更干净。".into();
        actions.push("插入 <fx:weather.snow>:amount=(0.35,0.35)".into());
    } else if has(&["雾", "fog"]) {
        insert_after(&mut lines, target, "<fx:weather.fog>:amount=(0.35,0.35)".into());
        reply = "加了一层薄雾，远景会开始发灰。".into();
        actions.push("插入 <fx:weather.fog>:amount=(0.35,0.35)".into());
    } else if has(&["推近", "推镜头", "拉近", "zoom", "镜头"]) {
        insert_after(&mut lines, target, "<fx:camera.push>:time=(0,30),amount=(1.15,1.15)".into());
        reply = "镜头缓慢推近 1.15 倍，适合压情绪。恢复用 <fx:camera.reset>:time=(0,20)。".into();
        actions.push("插入 <fx:camera.push>:time=(0,30),amount=(1.15,1.15)".into());
    } else if has(&["震", "shake"]) {
        insert_after(&mut lines, target, "<fx:camera.shake>:time=(0,20),strength=(6,6)".into());
        reply = "加了持续震屏。一次性冲击更适合用 <fx:fx.shake>:time=(0,24),strength=(12,12)。".into();
        actions.push("插入 <fx:camera.shake>:time=(0,20),strength=(6,6)".into());
    } else if has(&["暗角", "vignette"]) {
        insert_after(&mut lines, target, "<fx:fx.vignette>:amount=(0.5,0.5)".into());
        reply = "加了暗角，视线会自然收到画面中心。".into();
        actions.push("插入 <fx:fx.vignette>:amount=(0.5,0.5)".into());
    } else if has(&["闪白", "闪", "flash"]) {
        insert_after(&mut lines, target, "<fx:fx.flash>:time=(0,24),amount=(0.6,0.6)".into());
        reply = "加了一次闪白。配合音效会更像雷击。".into();
        actions.push("插入 <fx:fx.flash>:time=(0,24),amount=(0.6,0.6)".into());
    } else if has(&["快", "加速"]) {
        insert_after(&mut lines, 0, "<set:speech_speed>:260".into());
        reply = "把全片语速提到 260 字/分钟。单个角色可以在检查器里单独调。".into();
        actions.push("插入 <set:speech_speed>:260".into());
    } else if has(&["慢", "减速"]) {
        insert_after(&mut lines, 0, "<set:speech_speed>:180".into());
        reply = "把全片语速降到 180 字/分钟，停顿感会更强。".into();
        actions.push("插入 <set:speech_speed>:180".into());
    } else if has(&["标题", "章节"]) {
        insert_after(&mut lines, target, "#s 新章节".into());
        insert_after(&mut lines, target + 1, "<fx:text.title>:time=(0,90),text=新章节".into());
        reply = "在当前位置开了新章节并放了一张标题卡（90 帧）。".into();
        actions.push("插入章节标题".into());
    } else if has(&["旁白", "加一句", "写一句"]) {
        insert_after(&mut lines, target, "[KP]:（在这里写你的旁白）".into());
        reply = "插了一句旁白。选中它可以直接改文字。".into();
        actions.push("插入旁白".into());
    } else if has(&["删", "删除"]) {
        if target > 0 && target <= lines.len() {
            lines.remove(target - 1);
            reply = format!("删掉了第 {} 行。可以用 Ctrl+Z 撤销。", target);
            actions.push(format!("删除第 {} 行", target));
        } else {
            reply = "先选中一句台词，再说「删掉这句」。".into();
            changed = false;
        }
    } else if has(&["导出", "出片"]) {
        reply = "点右上角「导出」→「视频」。选整集、当前段或指定帧，MP4 可另存同名字幕；单张画面选 PNG。离线出片不会自动朗读，请先绑定配音。".into();
        changed = false;
    } else if has(&["mcp", "命令行", "cli"]) {
        reply = "命令行：moworkshop state / compile / export / render / serve / mcp。MCP 工具列表在顶栏「MCP」面板里，可直接试跑。".into();
        changed = false;
    } else if has(&["特效", "效果", "演出"]) {
        reply = "可用的现场特效：雨、雪、雾、浮尘、震屏、闪白、暗角、压暗、故障、调色；镜头支持推近、横移、持续震屏。右侧「加效果」可叠在任何一句上。".into();
        changed = false;
    } else {
        reply = "我可以帮你：加天气（雨/雪/雾）、推镜头、震屏、加暗角/闪白、改语速、插入旁白或章节、检查并修复问题。比如直接说「这里加暴雨」。".into();
        changed = false;
    }

    let new_rgl = lines.join("\n");
    let mut new_doc = doc.clone();
    new_doc.rgl = new_rgl.clone();
    let b = kernel_build(&new_doc);
    let really_changed = new_rgl != doc.rgl;
    json!({
        "ok": true,
        "reply": reply,
        "actions": actions,
        "changed": really_changed && changed,
        "patch": if really_changed && changed { json!({ "rgl": new_rgl }) } else { Value::Null },
        "preview": {
            "lines": b.timeline.stats.lines,
            "frames": b.timeline.total_frames,
            "diagnostics": b.diagnostics.errors.len() + b.diagnostics.warnings.len()
        },
        "suggestions": ["这里加暴雨", "镜头推近", "把语速改慢", "检查有没有问题", "开一个新章节"]
    })
}
