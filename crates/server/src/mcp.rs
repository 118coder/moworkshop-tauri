//! HTTP 与无端口 stdio 共用状态机。只读方法不写缓存；所有写操作校验版本。
use super::*;
use std::sync::OnceLock;
pub struct Headless(App);
impl Headless {
    pub fn new(projects: PathBuf, doc: Option<ProjectDoc>) -> Self {
        Self(App {
            frontend: PathBuf::new(),
            projects,
            last: Mutex::new(doc),
            preview: Default::default(),
            asset_roots: Mutex::new(vec![]),
            source_files: Default::default(),
            search_roots: vec![],
            current_root: Mutex::new(None),
            rgpj: Mutex::new(None),
            started: Instant::now(),
        })
    }
    /// 仅由启动方提供可信前端位置和用户明确打开的工程目录。工具参数不能更改这两项。
    pub fn with_paths(mut self, frontend: Option<PathBuf>, source: Option<&Path>) -> Self {
        if let Some(dir) = frontend {
            self.0.frontend = dir;
        }
        if let Some(path) = source.and_then(canonical) {
            let root = if path.is_dir() {
                path
            } else {
                path.parent().unwrap_or(&path).to_owned()
            };
            *self.0.current_root.lock().unwrap() = Some(root.clone());
            self.0.asset_roots.lock().unwrap().push(root);
            if let Some(doc) = self.0.last.lock().unwrap().as_ref() {
                relink::register(&self.0, doc);
            }
        }
        self
    }
    pub fn with_media_roots(mut self, roots: Vec<String>) -> Result<Self, String> {
        if roots.len() > 16 {
            return Err("最多指定 16 个本机素材目录".into());
        }
        for dir in roots {
            self.0.search_roots.push(relink::directory(&dir)?);
        }
        Ok(self)
    }
    pub fn request(&self, req: Value) -> Value {
        mcp_handle(req, &self.0)
    }
}
fn schema() -> Vec<Value> {
    let line =
        json!({"type":"integer","minimum":1,"description":"剧本行号，含注释、空行，从 1 起"});
    let text = json!({"type":"string","description":"仅一行 RGL 原文，不得带换行","examples":["[旁白]:天亮了。"]});
    let doc = json!({"type":"object","required":["rgl"],"description":"内存工程。只读调用不会切换当前稿","properties":{"rgl":{"type":"string"},"media":{"type":"string"},"chars":{"type":"string"},"meta":{"type":"object"},"config":{"type":"object","description":"可只改一项；默认 1920×1080、30 帧/秒","properties":{"width":{"type":"integer","minimum":1,"maximum":u32::MAX},"height":{"type":"integer","minimum":1,"maximum":u32::MAX},"frameRate":{"type":"integer","minimum":1,"maximum":u32::MAX},"zorder":{"type":"array","items":{"type":"string"}}},"additionalProperties":false},"portraits":{"type":"object"},"overrides":{"type":"object"}},"additionalProperties":false});
    let fx = json!({"type":"string","enum":["rain","snow","fog","dust","mist","ember","flash","shake","glitch","vignette","dim","letterbox","grade"],"description":"覆盖层效果；更多指令用 catalog"});
    let amount =
        json!({"type":"number","minimum":0,"maximum":100,"default":1,"description":"效果强度"});
    let mut all = vec![];
    let mut add = |name: &str,
                   desc: &str,
                   mut props: Value,
                   required: &[&str],
                   fields: &str,
                   write: bool| {
        if write {
            props["ifRevision"] = json!({"type":"string","description":"可选：仅当和上一次读取的 revision 相同才执行"});
        }
        let mut output = json!({"type":"object","properties":{"ok":{"type":"boolean"},"revision":{"type":"string","description":"当前稿版本，不是磁盘时间戳"}},"required":["ok","revision"]});
        for pair in fields.split_whitespace() {
            let (k, t) = pair.split_once(':').unwrap();
            output["properties"][k] = json!({"type":t});
            output["required"].as_array_mut().unwrap().push(json!(k));
        }
        all.push(json!({"name":name,"description":desc,"annotations":{"readOnlyHint":!write,"openWorldHint":false},"inputSchema":{"type":"object","properties":props,"required":required,"additionalProperties":false},"outputSchema":output}));
    };
    add("moworkshop_state","首先读取：工程名、帧率、统计、章节、问题数、快照边界。行从 1、帧从 0 开始。",json!({}),&[],"name:string fps:integer stats:object chapters:array errors:integer warnings:integer scope:string totalLines:integer totalFrames:integer maxTrack:integer quiet:boolean workflow:object",false);
    add(
        "moworkshop_catalog",
        "可用效果、中文名、参数和基础素材目录。",
        json!({}),
        &[],
        "effects:object catalog:object",
        false,
    );
    add(
        "moworkshop_set_project",
        "用传入完整工程替换本会话快照，不写磁盘。",
        json!({"doc":doc}),
        &["doc"],
        "lines:integer",
        true,
    );
    add(
        "moworkshop_get_project",
        "读取工程快照与覆盖层；可传给 set_project。",
        json!({}),
        &[],
        "doc:object",
        false,
    );
    add(
        "moworkshop_get_script",
        "按行读取，默认返回全文。",
        json!({"line":line,"limit":{"type":"integer","minimum":1,"description":"最多读取几行"}}),
        &[],
        "text:string line:integer total:integer",
        false,
    );
    add(
        "moworkshop_compile",
        "编译完整时间轴。ok=false 表示有编译错误，详见 diagnostics。聊天窗历史快照在 timeline.chatWindows，画面里的 bubbles[].chatHistory 是它的下标。",
        json!({"doc":doc}),
        &[],
        "timeline:object summary:object stats:object chapters:array diagnostics:object",
        false,
    );
    add(
        "moworkshop_validate",
        "轻量校验，不返回完整时间轴，不做外部文件解码。",
        json!({"doc":doc}),
        &[],
        "stats:object chapters:array diagnostics:object",
        false,
    );
    add(
        "moworkshop_frame",
        "读取当前段落、角色、气泡、聊天窗历史快照，以及原始骰点与血量起止。bubbles[].chatHistory 不是正文，要按同次返回的 chatWindows 下标解析。可传独立 doc 试算，不写快照，不渲染像素。",
        json!({"doc":doc,"frame":{"type":"integer","minimum":0,"description":"小于 totalFrames 的帧号"}}),
        &["frame"],
        "frame:integer segment:object chatWindows:array cues:array",
        false,
    );
    add("moworkshop_find","按剧本行检索对白、角色、章节、素材或命令。返回原文摘要和定位帧；按 nextLine 翻页，0 表示结束。",json!({"query":{"type":"string","minLength":1,"examples":["地点"]},"line":line,"limit":{"type":"integer","minimum":1,"maximum":200,"default":20},"track":{"type":"integer","minimum":0,"description":"可选；0 主线，正数并行轨"}}),&["query"],"matches:array nextLine:integer",false);
    add(
        "moworkshop_timeline",
        "按源文件行号分页取起止帧、轨道和事件；nextLine 为 0 表示结束。",
        json!({"line":line,"limit":{"type":"integer","minimum":1,"maximum":500,"default":50}}),
        &[],
        "stmts:array cues:array total:integer nextLine:integer",
        false,
    );
    for (name, desc, fields) in [
        (
            "moworkshop_list_characters",
            "查看角色、差分及媒体绑定",
            "characters:array",
        ),
        (
            "moworkshop_list_media",
            "媒体名称、类型和参数",
            "media:array",
        ),
        (
            "moworkshop_list_diagnostics",
            "编译错误、警告、行号和修复提示",
            "diagnostics:object",
        ),
    ] {
        add(name, desc, json!({}), &[], fields, false);
    }
    add(
        "moworkshop_media_semantics",
        "回声工坊实例语义快照：归一化后的 class/scale/size/pos/get_pos（复刻差分用）",
        json!({"imageSizes":{"type":"object","description":"可选：各媒体原图像素 {名:[w,h]}；不传则图片类 size 为 null"}}),
        &[],
        "media:object",
        false,
    );
    add(
        "moworkshop_insert_line",
        "在 afterLine 后插入一行；0 插到开头，省略则追加。",
        json!({"text":text,"afterLine":{"type":"integer","minimum":0}}),
        &["text"],
        "line:integer lines:integer diagnostics:object",
        true,
    );
    add(
        "moworkshop_replace_line",
        "替换一行，不允许多行；检查返回的诊断。",
        json!({"line":line,"text":text}),
        &["line", "text"],
        "line:integer lines:integer diagnostics:object",
        true,
    );
    add(
        "moworkshop_delete_line",
        "删除一行及其覆盖，后续行号自动迁移。",
        json!({"line":line}),
        &["line"],
        "line:integer lines:integer diagnostics:object",
        true,
    );
    add(
        "moworkshop_add_fx",
        "追加效果到行覆盖层，保存工程才能带走。",
        json!({"line":line,"kind":fx,"amount":amount}),
        &["line", "kind"],
        "line:integer lines:integer diagnostics:object",
        true,
    );
    add(
        "moworkshop_set_override",
        "整体替换这一行的覆盖层，空对象清除。时长和偏移为帧、透明度为百分比。",
        json!({"line":line,"override":{"type":"object","additionalProperties":false,"properties":{"duration":{"type":"integer","minimum":1,"maximum":2160000},"alpha":{"type":"integer","minimum":0,"maximum":100},"note":{"type":"string"},"bubble":{"type":"string"},"hidden":{"type":"boolean"},"textSpeed":{"type":"number","minimum":1},"method":{"type":"string"},"methodFrames":{"type":"integer","minimum":0},"offset":{"type":"integer","minimum":-2160000,"maximum":2160000},"music":{"type":"string"},"volume":{"type":"number","minimum":0,"maximum":1},"camera":{"type":"object","additionalProperties":false,"properties":{"push":{"type":"number"},"shake":{"type":"number"},"panX":{"type":"number"},"panY":{"type":"number"},"focus":{"type":"number"},"grade":{"type":"string"}}},"fx":{"type":"array","items":{"type":"object","additionalProperties":false,"properties":{"kind":fx,"amount":amount,"color":{"type":"string"}},"required":["kind"]}}}}}),
        &["line", "override"],
        "line:integer lines:integer diagnostics:object",
        true,
    );
    add(
        "moworkshop_export",
        "仅返回内容。rgl-echo 注释不兼容语法，用 restore_script 还原。",
        json!({"format":{"type":"string","enum":["rgl","rgl-echo","srt","csv","json","manifest","xml"]},"compat":{"type":"boolean","description":"旧式 RGL 规范化，不等于 rgl-echo"},"forceSplitClip":{"type":"boolean","default":false,"description":"Premiere XML 是否在所有小节断点强制切分图层"},"tracks":{"type":"array","items":{"type":"string","enum":["bg","am","ams","bb","bb_tx","bgm","se","voice"]},"minItems":1,"description":"Premiere XML 只导出勾选的轨道分组；省略=全部"}}),
        &["format"],
        "format:string content:string",
        false,
    );
    add(
        "moworkshop_restore_script",
        "还原兼容导出的扩展与原注释，不修改当前工程。",
        json!({"text":{"type":"string"}}),
        &["text"],
        "text:string restored:integer",
        false,
    );
    add(
        "moworkshop_save_project",
        "仅在 projects 根目录下新建副本，不覆盖已有工程。",
        json!({"name":{"type":"string","description":"非空副本名称，不是路径"},"linkMedia":{"type":"boolean","default":false,"description":"从不同目录另存时，把仍在线的相对媒体和台词录音引用转为原文件绝对路径。不复制文件，不改变当前快照。"}}),
        &["name"],
        "path:string",
        true,
    );
    add(
        "moworkshop_voices",
        "列出本机可离线生成 WAV 的 Windows 语音及语言。无可用引擎时返回 available:false 与原因。",
        json!({}),
        &[],
        "available:boolean voices:array engine:string reason:string",
        false,
    );
    add("moworkshop_character_rows","角色总表。行号是 TSV 物理行，表头为 1，空行也占行；items.values 保留自定义列。可按角色、差分或值搜索。用 nextRow 续查，0 结束。保留 revision 供批改。",json!({"query":{"type":"string"},"row":{"type":"integer","minimum":2,"default":2},"limit":{"type":"integer","minimum":1,"maximum":500,"default":100}}),&[],"items:array editable:array nextRow:integer totalRows:integer",false);
    add("moworkshop_batch_characters","跨角色批量改属性并同步立绘映射。先 character_rows，再预览 changes。apply:true 须传 ifRevision，全部成功才更新会话，不写磁盘。另存用 save_project。",json!({"rows":{"type":"array","items":{"type":"integer","minimum":2},"minItems":1,"maxItems":2000,"uniqueItems":true,"description":"character_rows 返回的物理行号，不是剧本行号"},"field":{"type":"string","minLength":1,"description":"editable 中的属性，如 Animation 立绘、Bubble 气泡、Voice 配音或自定义列"},"value":{"type":"string","minLength":1,"description":"新值。语速 SpeechRate / 音调 PitchRate 用 -500 到 500 的整数字符串。立绘、气泡填素材名或 NA"},"apply":{"type":"boolean","default":false}}),&["rows","field","value"],"changes:array field:string applied:boolean",true);
    let mask = json!({"type":"string","maxLength":128,"description":"按字符跳过的符号，只影响朗读，不改字幕。预检和生成请传相同值。"});
    add("moworkshop_voice_plan","分页检查配音：items 给出行号、说话人、差分、正文、音源、星标与跳过原因。quiet 表示整集禁止自动配音。nextLine 为 0 时结束。",json!({"doc":doc,"maskedSymbols":mask,"line":line,"limit":{"type":"integer","minimum":1,"maximum":1000,"default":200}}),&[],"items:array totalLines:integer nextLine:integer quiet:boolean",false);
    add("moworkshop_synthesize","先 voice_plan 和 voices。默认只预检，不落盘。generate:true 会在本机工程库生成 WAV；apply:true 另将配音和时长写入当前快照，不覆盖源文件或已有配音。支持 System:: / Beats:: / Azure:: / Aliyun:: / Tencent:: 引擎。",json!({"doc":doc,"maskedSymbols":mask,"line":line,"generate":{"type":"boolean","default":false},"apply":{"type":"boolean","default":false,"description":"仅当 generate:true 且无 doc 时可回填"},"voice":{"type":"string","description":"省略沿用角色，auto 按语言，或 Beats::/Azure::/Aliyun::/Tencent::/System:: 音源名"},"rate":{"type":"number","minimum":0.5,"maximum":2,"description":"语速倍率，省略沿用差分"},"pitch":{"type":"number","minimum":0.5,"maximum":2,"description":"音调倍率，省略沿用差分"},"balanceDb":{"type":"number","minimum":-40,"maximum":40,"description":"音量平衡偏移（dB）"},"trimSilence":{"type":"boolean","default":true,"description":"裁去首尾静音"},"ttsKeys":{"type":"object","description":"BYOK 云端语音凭证（仅当次请求内存使用，不落盘）"}}),&["line"],"line:integer speaker:string text:string voice:string rate:number pitch:number path:string seconds:number replacement:string applied:boolean generated:boolean",true);
    let mut layer_props = serde_json::Map::new();
    for key in ["bg", "am", "ams", "bb", "bbs", "subtitle", "fx"] {
        layer_props.insert(key.to_string(), json!({"type":"boolean"}));
    }
    for i in 1..=10 {
        layer_props.insert(format!("am{i}"), json!({"type":"boolean"}));
    }
    for i in 1..=8 {
        layer_props.insert(format!("ams{i}"), json!({"type":"boolean"}));
        layer_props.insert(format!("bbs{i}"), json!({"type":"boolean"}));
    }
    let layers_schema = json!({
        "type":"object",
        "description":"蒙版/透明导出按图层与逐槽位开关（组级 bg/am/ams/bb/bbs/subtitle/fx；逐槽位 am1..am10 / ams1..ams8 / bbs1..bbs8）；缺省全部导出，透明/蒙版格式默认 bg=false",
        "properties": layer_props,
        "additionalProperties": false
    });
    add("moworkshop_render", "离线出片。默认仅检查帧范围、工程和环境，不解码素材。generate:true 在导出根目录下新建「项目名-剧本名-时间戳」子文件夹（默认根目录为当前工程所在目录，可传 outDir 自定义绝对路径），在其中写 PNG、MP4、MP4 黑白蒙版（按图层/逐槽位；同时输出原视频 colorPath 与蒙版 path）、透明通道 MOV 或纯音轨；不写工程。先 state 取帧数，传 start（含）和 end（不含），省略即整集。需本机 Edge/Chrome 与 FFmpeg。",
        json!({"doc":doc,"format":{"type":"string","enum":["mp4","matte","mov","audio","png"],"default":"mp4"},"audioFormat":{"type":"string","enum":["mp3","wav"],"default":"mp3"},"renderer":{"type":"string","enum":["echo","voukoder"],"default":"echo","description":"渲染算法：echo=回声工坊原生算法；voukoder=Voukoder 风格专业编码（现代 x264/x265 预设，PNG 帧输入）"},"vkCodec":{"type":"string","enum":["h264","hevc"],"default":"h264","description":"Voukoder 渲染的视频编码：h264=H.264(x264)；hevc=H.265/HEVC(x265)"},"vkPreset":{"type":"string","enum":["general","fast","high","general8","general10","anime10","high8","high10"],"default":"general","description":"Voukoder 风格质量预设：h264 用 general/fast/high；hevc 用 general8/general10/anime10/high8/high10/fast"},"hwaccels":{"type":"boolean","default":false,"description":"GPU 高速渲染：运行时探测并自动选择可用的硬件编码器（NVENC/QSV/AMF），不可用时回退软编码"},"alphaexp":{"type":"boolean","default":false},"layers":layers_schema,"outDir":{"type":"string","maxLength":1024,"description":"导出根目录（完整绝对路径）；省略时默认当前工程所在目录，未打开工程则为工程库目录。每个任务会在其中新建独立子文件夹"},"projectName":{"type":"string","maxLength":200,"description":"导出文件夹与文件名里的项目名；省略取工程 meta.name"},"episodeName":{"type":"string","maxLength":200,"description":"导出文件夹与文件名里的剧本名；省略取当前剧本"},"stamp":{"type":"string","maxLength":32,"description":"导出名里的时间戳（建议 YYYYMMDD-HHMMSS，可加毫秒等）；省略取本机当前时间"},"start":{"type":"integer","minimum":0,"description":"含起始帧，默认 0"},"end":{"type":"integer","minimum":1,"description":"不含结束帧，PNG 不传或传 start+1"},"width":{"type":"integer","minimum":160,"maximum":3840,"description":"偶数，等比输出，默认工程宽度"},"audio":{"type":"boolean","default":true},"srt":{"type":"boolean","default":false,"description":"同名前挂字幕，按选段从零计时"},"crf":{"type":"integer","minimum":0,"maximum":51,"default":18,"description":"质量参数，数值越小越清晰"},"generate":{"type":"boolean","default":false},"biaSize":{"type":"number","minimum":0.03,"maximum":0.07},"heartGap":{"type":"number","minimum":0.0085,"maximum":0.031},"biaFont":{"type":"string"},"heartPic":{"type":"string"},"heartShape":{"type":"string","enum":["solid","outline"]}}),&[],
        "ready:boolean missing:array generated:boolean path:string alphaPath:string colorPath:string subtitle:string format:string start:integer end:integer frames:integer fps:integer width:integer height:integer audio:boolean srt:boolean crf:integer warnings:array logs:array directory:string baseName:string phase:string seconds:number done:integer terminal:boolean id:string message:string",true);
    add("moworkshop_relink_media","找回媒体表、台词声音、音乐、视频、贴图、演出图层和独立立绘；line=0 是非剧本映射。空参数只检查；directories 按文件名查候选，missing 的 group 对应 candidates 的键。多候选不猜。预览后再带原目录、所选 choices、ifRevision 和 apply:true 更新会话，最后 save_project 另存。只检查路径，不验证解码。",
        json!({"directories":{"type":"array","maxItems":16,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":2048},"description":"@/ 表示当前工程，也可用工程下或 --media-root 授权下的绝对目录。默认不搜索。"},
        "choices":{"type":"array","maxItems":5000,"items":{"type":"object","required":["id","path"],"additionalProperties":false,"properties":{"id":{"type":"string","minLength":1,"description":"missing 中的条目 id"},"path":{"type":"string","minLength":1,"description":"从 candidates[group] 中明确选择一个绝对路径"}}}},
        "apply":{"type":"boolean","default":false,"description":"true 时必须传预览版本与选择；不覆盖磁盘。"}}),&[],
        "checked:integer unsupported:integer missing:array candidates:object root:string authorized:array unique:integer conflicts:integer scanned:integer skipped:integer truncated:boolean complete:boolean changes:array applied:boolean",true);
    add("moworkshop_project_library","只读列出 --projects 顶层的 .rgpj，不递归、不切换稿件。空参数列文件；按返回的 file 查 episodes；给定 file、episode 和 readDoc:true 才返回 doc。可传 doc 给 compile；如需相对素材，请以 CLI --project 完整路径 --episode 集名启动。",
        json!({"file":{"type":"string","minLength":1,"description":"items[].file，含 .rgpj，不传路径"},"episode":{"type":"string","minLength":1,"description":"完整剧集名，缺省取工程默认集"},"readDoc":{"type":"boolean","default":false,"description":"true 读取该集 doc，未读取为空对象，不返回原始聊天日志"},"offset":{"type":"integer","minimum":0,"maximum":2147483647,"default":0},"limit":{"type":"integer","minimum":1,"maximum":200,"default":40}}),&[],"items:array total:integer next:integer episodes:array episode:string doc:object",false);
    add("moworkshop_smart_project","从 UTF-8 对白或日志新建多集 RGPJ。先传 name、text 预览，再原样附 planId 和 generate:true；只在 --projects 内新建，绝不覆盖、不切换快照。错误 E_SMART 请检查格式、模板或同名文件；E_CONFLICT 重新预览。用 episodes / state --episode 打开结果。",
        json!({"name":{"type":"string","minLength":1,"maxLength":80,"description":"只填文件名，不带路径或扩展名"},
        "text":{"type":"string","minLength":1,"maxLength":4194304,"description":"不超过 4 MiB、50000 条、512 人；例：甲：早安。\n乙：走吧。"},
        "format":{"type":"string","default":"auto","enum":["auto","dialogue","plain","qqexport","qqchannel","qqcopy","sealdice","fvtt","rgloid","rendered"],"description":"自动按首个发言头锁定；dialogue 为姓名：正文，plain 逐行旁白，rgloid 仅提取对白"},
        "template":{"type":"string","default":"study","enum":["study","street","caption","rgint"],"description":"书房、夜街、纯字幕、外部模板"},
        "rgint":{"type":"string","maxLength":524288,"description":"仅外部模板：可信 main.rgint 文件的 JSON 原文，最多 512 KiB"},
        "assetDir":{"type":"string","maxLength":1024,"description":"外部模板 @/ 的本机绝对目录，仅记录链接，不复制"},
        "includeExample":{"type":"boolean","default":false,"description":"若模板含示例，将示例另存为独立剧集"},
        "cover":{"type":"string","maxLength":1024,"description":"可选工程封面路径"},
        "perEpisode":{"type":"integer","minimum":0,"maximum":50000,"default":200,"description":"每集发言数，0 不分集，最多 500 集"},
        "keepSource":{"type":"boolean","default":false,"description":"将原稿附入 moworkshopSource，可能含账号，请勿公开"},
        "generate":{"type":"boolean","default":false,"description":"true 仅配合 planId 独占创建"},"planId":{"type":"string","description":"上一次预览的标识，不是 revision"}}),
        &["name","text"],"name:string format:string lines:integer speakers:array episodes:array warnings:array generated:boolean target:string path:string exists:boolean planId:string",true);
    for tool in &mut all {
        let name = tool["name"].as_str().unwrap().to_owned();
        if matches!(
            name.as_str(),
            "moworkshop_frame" | "moworkshop_compile" | "moworkshop_export" | "moworkshop_render"
        ) {
            let inputs = &mut tool["inputSchema"]["properties"];
            inputs["diceMode"] = json!({"type":"string","enum":["COC","DND","ruleless"],"default":"COC","description":"只影响本次检定：COC 出目不超过目标，DND 不低于目标，ruleless 不判定。不重掷。"});
            inputs["diceThreshold"] = json!({"type":"number","minimum":0,"maximum":0.5,"default":0.05,"description":"大成功或大失败的单端比例，例如 0.05。"});
        }
        let p = &mut tool["outputSchema"]["properties"];
        if name == "moworkshop_frame" {
            p["segment"]["description"]=json!("scene.dice.items：label 名称、faces 面数、target 目标或 null、roll 原出目、level 结论；scene.hp[角色]：begin 起点、finish 终点、delta 差值、max 上限。start/end 为完整事件帧区间，非切片。无检定时忽略 success。");
        }
        for (key, description) in [
            ("nextLine", "下一页起始行，0 表示已到末页"),
            ("start", "起始帧（包含）"),
            ("seconds", "音频秒数；未生成时为 0"),
            ("replacement", "带音频与时长的完整剧本行；未生成时为原行"),
            ("path", "本机写入位置；未生成配音时为空"),
            ("scope", "当前只操作快照，不自动改 GUI"),
            ("quiet", "本集禁止自动合成与朗读"),
        ] {
            if p.get(key).is_some() {
                p[key]["description"] = json!(description);
            }
        }
        if name == "moworkshop_render" {
            p["seconds"]["description"] = json!("选段秒数；PNG 为一帧时长");
            p["path"]["description"] = json!("新建的 MP4 或 PNG 绝对路径；黑白蒙版导出时为蒙版视频路径；预检为空");
            p["colorPath"]["description"] = json!("黑白蒙版双导出时的原视频绝对路径；其他格式为空");
            p["directory"]["description"] = json!("本次导出的独立子文件夹（导出根目录 / 项目名-剧本名-时间戳）");
            p["baseName"]["description"] = json!("导出文件夹与文件名的基础名：项目名-剧本名-时间戳");
            p["warnings"]["items"] = json!({"type":"string"});
            p["missing"]["items"] = json!({"type":"string"});
        }
        if name == "moworkshop_project_library" {
            p["episodes"]["items"] = json!({"type":"string"});
            p["items"]["description"] = json!("最近修改优先，updated 为 Unix 秒，bytes 是文件大小");
            p["next"]["description"] =
                json!("下一页 offset；0 表示结束。total 为工程库 RGPJ 文件总数");
        }
        if name == "moworkshop_smart_project" {
            p["path"]["description"] = json!("生成完成后的完整文件路径，预览为空");
            p["target"]["description"] = json!("预计保存位置，exists 为写入前是否已有同名文件");
            p["episodes"]["description"] = json!(
                "start/end 是发言序号，起止都包含，从 1 开始；first 和 last 最多各预览 90 字"
            );
            p["speakers"]["items"] = json!({"type":"object","properties":{"name":{"type":"string"},"count":{"type":"integer"},"animation":{"type":"string"},"bubble":{"type":"string"}},"required":["name","count","animation","bubble"]});
            p["warnings"]["items"] = json!({"type":"string"});
        }
        if name == "moworkshop_relink_media" {
            p["root"]["description"] = json!("当前工程目录；空字符串表示没有来源目录");
            p["authorized"] = json!({"type":"array","items":{"type":"string"},"description":"启动时准许额外检索的本机目录"});
            p["missing"]["description"]=json!("操作前缺失的引用；line 从 1 起；媒体字段按媒体表，声音、音乐、视频、贴图与演出按剧本行；独立立绘为 0。status 为 missing、unique 或 choose。提交后重新检查。 ");
            p["changes"] = json!({"type":"array","items":{"type":"object","required":["id","name","field","before","after"],"properties":{"id":{"type":"string"},"field":{"type":"string"},"name":{"type":"string"},"before":{"type":"string"},"after":{"type":"string"}}}});
            p["candidates"] = json!({"type":"object","additionalProperties":{"type":"array","items":{"type":"string"}},"description":"小写文件名到候选全路径的字典。相同名不同原路径不得默认合并。"});
            p["complete"]["description"] =
                json!("已选目录无跳过和截断，不代表所有引用已找回。若为 false，缩小目录重查。");
            p["unsupported"]["description"] = json!("跳过的通配符、非文件别名或不支持类型数量");
        }
        if p.get("chapters").is_some() {
            p["chapters"]["description"]=json!("按时间排列的章节。line 是 #s 标记所在行（从 1 开始），start / end 是帧（从 0 开始，不含 end）；同名章节按行号区分。");
        }
        let fields=match name.as_str(){
          "moworkshop_state"|"moworkshop_compile"|"moworkshop_validate"=>Some(("chapters","title:string line:integer start:integer end:integer")),
          "moworkshop_project_library"=>Some(("items","file:string path:string updated:integer bytes:integer")),
          "moworkshop_smart_project"=>Some(("episodes","name:string start:integer end:integer frames:integer first:string last:string")),
          "moworkshop_relink_media"=>Some(("missing","id:string line:integer name:string path:string file:string field:string group:string status:string count:integer")),
          "moworkshop_character_rows"=>Some(("items","row:integer name:string subtype:string values:object")),
          "moworkshop_batch_characters"=>Some(("changes","row:integer name:string subtype:string before:string after:string")),
          "moworkshop_find"=>Some(("matches","line:integer start:integer end:integer track:integer excerpt:string")),
          "moworkshop_voice_plan"=>Some(("items","line:integer speaker:string subtype:string text:string marked:boolean reason:string configuredVoice:string speechRate:integer pitchRate:integer")),
          "moworkshop_voices"=>Some(("voices","name:string language:string")),
          "moworkshop_timeline"=>Some(("stmts","line:integer start:integer end:integer frames:integer track:integer fixed:boolean advances:boolean")),
          _=>None};
        if let Some((key, fields)) = fields {
            let mut item = json!({"type":"object","properties":{},"required":[]});
            for pair in fields.split_whitespace() {
                let (k, t) = pair.split_once(':').unwrap();
                item["properties"][k] = json!({"type":t});
                item["required"].as_array_mut().unwrap().push(json!(k));
            }
            p[key]["items"] = item;
        }
    }
    all
}
pub(super) fn mcp_tools() -> &'static [Value] {
    static LIST: OnceLock<Vec<Value>> = OnceLock::new();
    LIST.get_or_init(schema)
}
pub(super) fn check(v: &Value, s: &Value, key: &str) -> Result<(), String> {
    let bad = || format!("参数 {key} 不符合约束：{s}");
    match s["type"].as_str().unwrap_or("") {
        "object" => {
            let obj = v.as_object().ok_or_else(bad)?;
            for k in s["required"].as_array().into_iter().flatten() {
                let k = k.as_str().unwrap();
                if !obj.contains_key(k) {
                    return Err(format!("缺少 {key}.{k}"));
                }
            }
            for (k, val) in obj {
                if let Some(p) = s["properties"].get(k) {
                    check(val, p, &format!("{key}.{k}"))?
                } else if s["additionalProperties"] == false {
                    return Err(format!("未知参数 {key}.{k}"));
                }
            }
        }
        "array" => {
            let values = v.as_array().ok_or_else(bad)?;
            if s["minItems"]
                .as_u64()
                .is_some_and(|n| values.len() < n as usize)
                || s["maxItems"]
                    .as_u64()
                    .is_some_and(|n| values.len() > n as usize)
            {
                return Err(bad());
            }
            let mut seen = std::collections::BTreeSet::new();
            for (i, item) in values.iter().enumerate() {
                check(item, &s["items"], &format!("{key}[{i}]"))?;
                if s["uniqueItems"] == true && !seen.insert(item.to_string()) {
                    return Err(format!("重复参数 {key}[{i}]"));
                }
            }
        }
        "integer" if v.as_i64().is_none() => return Err(bad()),
        "integer" | "number" => {
            let n = v.as_f64().ok_or_else(bad)?;
            if s["minimum"].as_f64().is_some_and(|m| n < m)
                || s["maximum"].as_f64().is_some_and(|m| n > m)
            {
                return Err(bad());
            }
        }
        "boolean" if !v.is_boolean() => return Err(bad()),
        "string"
            if !v.is_string()
                || v.as_str().is_some_and(|t| {
                    t.chars().count() < (s["minLength"].as_u64().unwrap_or(0) as usize)
                        || s["maxLength"]
                            .as_u64()
                            .is_some_and(|n| t.chars().count() > n as usize)
                }) =>
        {
            return Err(bad())
        }
        _ => (),
    }
    if s["enum"].as_array().is_some_and(|xs| !xs.contains(v)) {
        return Err(bad());
    }
    Ok(())
}
pub(super) fn revision(doc: &ProjectDoc) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    use std::hash::{Hash, Hasher};
    serde_json::to_vec(doc).unwrap_or_default().hash(&mut h);
    format!("{:016x}", h.finish())
}
fn reindex(doc: &mut ProjectDoc, rows: &mut [String], at: usize, insert: bool) {
    let shift = |n: usize| {
        if n < at {
            Some(n)
        } else if insert {
            Some(n + 1)
        } else if n == at {
            None
        } else {
            Some(n - 1)
        }
    };
    doc.overrides.lines = std::mem::take(&mut doc.overrides.lines)
        .into_iter()
        .filter_map(|(k, v)| Some((shift(k.parse().ok()?)?.to_string(), v)))
        .collect();
    for row in rows {
        let Some(s) = row.trim_start().strip_prefix('#').map(str::trim_start) else {
            continue;
        };
        let Some(s) = s
            .strip_prefix("mw-pos:")
            .or_else(|| s.strip_prefix("机位:"))
        else {
            continue;
        };
        let start = row.len() - s.len();
        let len = s.bytes().take_while(u8::is_ascii_digit).count();
        if let Ok(n) = s[..len].parse() {
            if let Some(dst) = shift(n) {
                row.replace_range(start..start + len, &dst.to_string())
            } else {
                row.clear()
            }
        }
    }
}
fn run(app: &App, name: &str, args: &Value, write: bool) -> Result<Value, String> {
    let mut guard = app.last.lock().map_err(|_| "快照不可用")?;
    let old = guard.clone().unwrap_or_else(kproject::sample_doc);
    let rev = revision(&old);
    if args["ifRevision"].as_str().is_some_and(|v| v != rev) {
        return Err("版本冲突，请重新读取 state".into());
    }
    if name == "moworkshop_smart_project" {
        drop(guard);
        let mut out = smart::run(app, args)?;
        out["revision"] = json!(rev);
        return Ok(out);
    }
    if name == "moworkshop_project_library" {
        drop(guard);
        let mut out = smart::library(app, args)?;
        out["revision"] = json!(rev);
        return Ok(out);
    }
    let mut doc = if let Some(raw) = args.get("doc") {
        serde_json::from_value(raw.clone()).map_err(|e| e.to_string())?
    } else {
        old
    };
    if name == "moworkshop_relink_media" {
        drop(guard);
        let mut out = relink::run(app, &mut doc, args, false)?;
        out["revision"] = json!(revision(&doc));
        if out["applied"] == true {
            let mut latest = app.last.lock().map_err(|_| "快照不可用")?;
            if revision(&latest.clone().unwrap_or_else(kproject::sample_doc)) != rev {
                return Err("版本冲突，请重新扫描".into());
            }
            relink::register(app, &doc);
            *latest = Some(doc);
        }
        return Ok(out);
    }
    if name == "moworkshop_render" {
        drop(guard);
        let mut out = movie::render(app, &doc, args, false)?;
        out["revision"] = json!(revision(&doc));
        return Ok(out);
    }
    let mut line = args["line"].as_u64().unwrap_or(1) as usize;
    let count = doc.rgl.split('\n').count();
    if line > count {
        return Err(format!("行号越界，可用 1..={count}"));
    }
    let text = args["text"].as_str().unwrap_or("");
    // 传入独立文档生成时不要占着编辑快照的互斥锁，防止批量配音卡住下一次编译。
    if name == "moworkshop_synthesize" && args["apply"] != true {
        drop(guard);
        let mut result = dubbing::take(app, &mut doc, line, args)?;
        result["revision"] = json!(revision(&doc));
        result["ok"] = json!(true);
        return Ok(result);
    }
    let mut out = match name {
        "moworkshop_character_rows" => characters::list(&doc, args)?,
        "moworkshop_batch_characters" => characters::edit(&mut doc, args)?,
        "moworkshop_voices" => dubbing::catalog(),
        "moworkshop_voice_plan" => dubbing::plan(
            &doc,
            line,
            args["limit"].as_u64().unwrap_or(200) as usize,
            args["maskedSymbols"].as_str().unwrap_or_default(),
        )?,
        "moworkshop_synthesize" => dubbing::take(app, &mut doc, line, args)?,
        "moworkshop_catalog" => json!({"effects":perf::catalog_json(),"catalog":kernel_catalog()}),
        "moworkshop_get_project" => json!({"doc":doc}),
        "moworkshop_set_project" => json!({"lines":count}),
        "moworkshop_get_script" => {
            json!({"text":doc.rgl.split('\n').skip(line-1).take(args["limit"].as_u64().unwrap_or(count as u64) as usize).collect::<Vec<_>>().join("\n"),"line":line,"total":count})
        }
        "moworkshop_restore_script" => {
            let (s, n, settings) = kexport::restore_doc_script(text)?;
            json!({"text":s,"restored":n,"lineSettings":settings})
        }
        "moworkshop_save_project" => {
            let name = args["name"].as_str().unwrap().trim();
            if name.is_empty() {
                return Err("副本名不能为空".into());
            }
            let copy = if args["linkMedia"] == true {
                relink::linked_copy(app, &doc)?
            } else {
                doc.clone()
            };
            json!({"path":create_project(&app.projects, name, &copy)?})
        }
        _ if write => {
            if text.contains(['\r', '\n']) {
                return Err("只能写一行".into());
            }
            let mut rows: Vec<_> = doc.rgl.split('\n').map(String::from).collect();
            match name {
                "moworkshop_insert_line" => {
                    let after = args["afterLine"].as_u64().unwrap_or(count as u64) as usize;
                    if after > count {
                        return Err("afterLine 越界".into());
                    }
                    line = after + 1;
                    reindex(&mut doc, &mut rows, line, true);
                    rows.insert(after, text.into())
                }
                "moworkshop_replace_line" => rows[line - 1] = text.into(),
                "moworkshop_delete_line" => {
                    rows.remove(line - 1);
                    reindex(&mut doc, &mut rows, line, false)
                }
                "moworkshop_add_fx" => doc
                    .overrides
                    .lines
                    .entry(line.to_string())
                    .or_default()
                    .fx
                    .push(FxSpec {
                        kind: args["kind"].as_str().unwrap().into(),
                        amount: args["amount"].as_f64().unwrap_or(1.),
                        color: None,
                    }),
                "moworkshop_set_override" => {
                    if args["override"] == json!({}) {
                        doc.overrides.lines.remove(&line.to_string());
                    } else {
                        doc.overrides.lines.insert(
                            line.to_string(),
                            serde_json::from_value(args["override"].clone())
                                .map_err(|e| e.to_string())?,
                        );
                    }
                }
                _ => return Err("没有实现的工具".into()),
            }
            doc.rgl = rows.join("\n");
            json!({"line":line,"lines":rows.len().max(1),"diagnostics":kernel_build(&doc).diagnostics})
        }
        _ => {
            let b = replay_build(&doc, args)?;
            let tl = &b.timeline;
            let valid = b.diagnostics.errors.is_empty();
            match name {
                "moworkshop_state" => {
                    json!({"totalLines":count,"totalFrames":tl.total_frames,"maxTrack":tl.max_track,"quiet":dubbing::quiet(&doc),
                    "workflow":{"create":["smart_project","project_library"],"media":["list_media","relink_media"],"characters":["character_rows","batch_characters"],"read":["get_script","find","timeline","frame"],"edit":["insert_line","replace_line","delete_line","set_override","add_fx"],"dubbing":["voice_plan","voices","synthesize"],"finish":["validate","render","save_project"],"indexing":"行从 1 开始，帧从 0 开始；区间不含 end","write":"带 ifRevision，冲突时重新读 state；save_project 新建副本。synthesize 的 generate:true 单独写 WAV。"},"scope":if guard.is_some(){"会话工程快照，非桌面实时状态"}else{"内置示例，并未打开用户工程"},"name":doc.meta.name,"fps":tl.fps,"stats":tl.stats,"chapters":tl.chapters,"errors":b.diagnostics.errors.len(),"warnings":b.diagnostics.warnings.len()})
                }
                "moworkshop_compile" => {
                    json!({"ok":valid,"timeline":tl,"summary":kernel_summary(&b),"stats":tl.stats,"chapters":tl.chapters,"diagnostics":b.diagnostics})
                }
                "moworkshop_validate" => {
                    json!({"ok":valid,"stats":tl.stats,"chapters":tl.chapters,"diagnostics":b.diagnostics})
                }
                "moworkshop_frame" => {
                    let f = args["frame"].as_u64().unwrap();
                    let seg = tl
                        .segments
                        .iter()
                        .find(|s| s.start <= f && f < s.end)
                        .ok_or("帧号越界或没有画面")?;
                    json!({"frame":f,"segment":seg,"chatWindows":tl.chat_windows,"cues":tl.cues.iter().filter(|c|{if c.muted||f<c.start{return false}let mut d=f-c.start;if c.loop_frames>0{if c.end>0&&d>=c.end{return false}d%=c.loop_frames;}c.frames==0||d<c.frames}).collect::<Vec<_>>()})
                }
                "moworkshop_find" => {
                    let q = args["query"].as_str().unwrap().trim().to_lowercase();
                    if q.is_empty() {
                        return Err("请填写要检索的内容".into());
                    }
                    let limit = args["limit"].as_u64().unwrap_or(20) as usize;
                    let mut hits = vec![];
                    let mut next = 0;
                    for (i, raw) in doc.rgl.split('\n').enumerate().skip(line - 1) {
                        let Some(stmt) = tl.stmts.get(i) else {
                            continue;
                        };
                        if args["track"]
                            .as_u64()
                            .is_some_and(|track| track != stmt.track as u64)
                            || !raw.to_lowercase().contains(&q)
                        {
                            continue;
                        }
                        if hits.len() == limit {
                            next = i + 1;
                            break;
                        }
                        hits.push(json!({"line":i+1,"start":stmt.start,"end":stmt.end,"track":stmt.track,"excerpt":raw.chars().take(160).collect::<String>()}));
                    }
                    json!({"matches":hits,"nextLine":next})
                }
                "moworkshop_timeline" => {
                    let n = args["limit"].as_u64().unwrap_or(50) as usize;
                    json!({"stmts":tl.stmts.iter().skip(line-1).take(n).collect::<Vec<_>>(),"cues":tl.cues.iter().filter(|c|c.line>=line&&c.line<line+n).collect::<Vec<_>>(),"total":tl.stmts.len(),"nextLine":if line+n<=tl.stmts.len(){line+n}else{0}})
                }
                "moworkshop_list_characters" => json!({"characters":b.project.characters.rows}),
                "moworkshop_list_media" => json!({"media":b.project.media}),
                "moworkshop_media_semantics" => {
                    let mut sizes: std::collections::BTreeMap<String, (f64, f64)> =
                        std::collections::BTreeMap::new();
                    if let Some(obj) = args["imageSizes"].as_object() {
                        for (k, v) in obj {
                            if let Some(pair) = v.as_array() {
                                if let (Some(w), Some(h)) = (
                                    pair.first().and_then(|x| x.as_f64()),
                                    pair.get(1).and_then(|x| x.as_f64()),
                                ) {
                                    sizes.insert(k.clone(), (w, h));
                                }
                            }
                        }
                    }
                    json!({"media":klayout::media_semantics_snapshot_with_sizes(&b.project, &sizes)})
                }
                "moworkshop_list_diagnostics" => json!({"diagnostics":b.diagnostics}),
                "moworkshop_export" => {
                    let fmt = args["format"].as_str().unwrap();
                    let content = match fmt {
                        "rgl" | "rgl-echo" => kexport::export_doc_script(
                            &doc,
                            fmt == "rgl-echo" || args["compat"] == true,
                        ),
                        "csv" => kexport::export_transcript_csv(tl),
                        "srt" => kexport::export_srt(tl),
                        "xml" => {
                            let tracks = match args.get("tracks") {
                                None | Some(Value::Null) => kexport::PremiereTracks::all(),
                                Some(_) => {
                                    let keys: Vec<String> = args["tracks"]
                                        .as_array()
                                        .map(|arr| {
                                            arr.iter()
                                                .filter_map(|v| v.as_str().map(str::to_string))
                                                .collect()
                                        })
                                        .unwrap_or_default();
                                    kexport::PremiereTracks::from_keys(&keys)?
                                }
                            };
                            kexport::export_premiere_xml_with_tracks(
                                &b.project,
                                tl,
                                b.project.source.root.as_deref(),
                                args["forceSplitClip"] == true,
                                &tracks,
                            )
                        }
                        "manifest" => kexport::export_manifest(&doc, &b.project, tl)
                            .map_err(|e| e.to_string())?,
                        "json" => kexport::export_project_json(&doc, &b.project, tl)
                            .map_err(|e| e.to_string())?,
                        _ => return Err("格式不支持".into()),
                    };
                    json!({"format":fmt,"content":content})
                }
                _ => return Err("未知工具".into()),
            }
        }
    };
    if write
        && name != "moworkshop_save_project"
        && (!matches!(
            name,
            "moworkshop_synthesize" | "moworkshop_batch_characters"
        ) || out["applied"] == true)
    {
        out["revision"] = json!(revision(&doc));
        *guard = Some(doc)
    } else {
        out["revision"] = json!(rev)
    }
    if out.get("ok").is_none() {
        out["ok"] = json!(true)
    }
    Ok(out)
}
pub(super) fn mcp_handle(req: Value, app: &App) -> Value {
    let id = req.get("id").cloned().unwrap_or_default();
    let error = |code: i32, message: &str| json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}});
    if req["jsonrpc"] != "2.0"
        || !req["method"].is_string()
        || !(id.is_null() || id.is_string() || id.is_number())
    {
        return error(-32600, "请求必须是带 method 的 JSON-RPC 2.0 对象");
    }
    if req.get("id").is_none() {
        return Value::Null;
    }
    let p = req.get("params").cloned().unwrap_or(json!({}));
    if !p.is_object() {
        return error(-32602, "params 必须是对象");
    }
    let prompts = json!([{"name":"write_scene","description":"先查看角色和剧本，在会话副本中编写三分钟内的场景，再校验。"},{"name":"fix_all","description":"先读取诊断及相关行，逐条提出最小改动，确认后按版本更新并复查。"},{"name":"add_effects","description":"结合效果目录和当前段落增加演出，用 frame 核实起止帧。"}]);
    let result = match req["method"].as_str().unwrap() {
        "initialize" => {
            let ver = p["protocolVersion"]
                .as_str()
                .filter(|v| matches!(*v, "2024-11-05" | "2025-03-26" | "2025-06-18"))
                .unwrap_or("2025-11-25");
            json!({"protocolVersion":ver,"capabilities":{"tools":{},"resources":{},"prompts":{}},"serverInfo":{"name":"moworkshop","version":APP_VERSION},"instructions":"先 tools/list，再 moworkshop_state 与 get_script。行从 1、帧从 0。写时带 ifRevision；校验后用 save_project 新建副本。无自动保存，不控制桌面。"})
        }
        "ping" => json!({}),
        "tools/list" => json!({"tools":mcp_tools()}),
        "tools/call" => {
            let Some(t) = mcp_tools().iter().find(|t| t["name"] == p["name"]) else {
                return error(-32602, "未知工具，请先 tools/list");
            };
            let args = p.get("arguments").cloned().unwrap_or(json!({}));
            if let Err(msg) = check(&args, &t["inputSchema"], "arguments") {
                return error(-32602, &msg);
            }
            let name = t["name"].as_str().unwrap();
            match run(app, name, &args, t["annotations"]["readOnlyHint"] == false) {
                Ok(data) => {
                    let text = match name {
                        "moworkshop_get_script" => data["text"].clone(),
                        "moworkshop_export" => data["content"].clone(),
                        "moworkshop_get_project" => json!(data["doc"].to_string()),
                        _ => json!(data.to_string()),
                    };
                    json!({"isError":false,"structuredContent":data,"content":[{"type":"text","text":text}]})
                }
                Err(msg) => {
                    let code = if msg.starts_with("版本冲突") {
                        "E_CONFLICT"
                    } else if msg.contains("越界") {
                        "E_RANGE"
                    } else if name.ends_with("batch_characters") || name.ends_with("character_rows")
                    {
                        "E_CHARACTER"
                    } else if name == "moworkshop_project_library" {
                        "E_LIBRARY"
                    } else if name == "moworkshop_smart_project" {
                        "E_SMART"
                    } else if name == "moworkshop_relink_media" {
                        "E_RELINK"
                    } else if name == "moworkshop_render" {
                        "E_RENDER"
                    } else if name.ends_with("synthesize") {
                        "E_VOICE"
                    } else if name.ends_with("save_project") {
                        "E_SAVE"
                    } else {
                        "E_ARGUMENT"
                    };
                    json!({"isError":true,"content":[{"type":"text","text":format!("{code}: {msg}")}],"_meta":{"code":code,"message":msg}})
                }
            }
        }
        "resources/list" => {
            json!({"resources":[{"uri":"moworkshop://script","name":"剧本原文","mimeType":"text/plain"},{"uri":"moworkshop://timeline","name":"时间轴","mimeType":"application/json"},{"uri":"moworkshop://diagnostics","name":"诊断","mimeType":"application/json"}]})
        }
        "resources/read" => {
            let (name, key) = match p["uri"].as_str() {
                Some("moworkshop://script") => ("moworkshop_get_script", "text"),
                Some("moworkshop://timeline") => ("moworkshop_compile", "timeline"),
                Some("moworkshop://diagnostics") => ("moworkshop_list_diagnostics", "diagnostics"),
                _ => return error(-32002, "资源不存在"),
            };
            let Ok(obj) = run(app, name, &json!({}), false) else {
                return error(-32603, "读取失败");
            };
            let (mime, text) = if key == "text" {
                ("text/plain", obj[key].clone())
            } else {
                ("application/json", json!(obj[key].to_string()))
            };
            json!({"contents":[{"uri":p["uri"],"mimeType":mime,"text":text}]})
        }
        "prompts/list" => json!({"prompts":prompts}),
        "prompts/get" => {
            let Some(t) = prompts
                .as_array()
                .unwrap()
                .iter()
                .find(|t| t["name"] == p["name"])
            else {
                return error(-32602, "提示不存在");
            };
            json!({"messages":[{"role":"user","content":{"type":"text","text":t["description"]}}]})
        }
        _ => return error(-32601, "未知方法"),
    };
    json!({"jsonrpc":"2.0","id":id,"result":result})
}
