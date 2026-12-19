#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""语义契约门禁 · 防止「内核已修、前端又各自解释」导致反复回退。

把历次截图反馈固化为静态断言：内核真值字段存在 + 前端所有消费点都走
统一入口/遵守真值。任何一处被改回「写死/各自解析」，这里立即判红。

用法：python tools/contract_review.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / "frontend" / "js"
RS = ROOT / "crates" / "kernel" / "src"

passed = 0
failed = 0


def ok(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"[PASS] {name}")
    else:
        failed += 1
        print(f"[FAIL] {name}" + (f" · {detail}" if detail else ""))


def read(p):
    return p.read_text(encoding="utf-8", errors="replace")


core = read(JS / "core.js")
stage = read(JS / "stage.js")
frame = read(JS / "frame-layout.js")
echo = read(JS / "echo-normal.js")
char = read(JS / "char-stage.js")
dialogs = read(JS / "dialogs.js")
movie_js = read(JS / "movie.js")
server_movie = read(ROOT / "crates" / "server" / "src" / "movie.rs")
model = read(RS / "model.rs")
layout = read(RS / "layout.rs")
timeline = read(RS / "timeline.rs")
rgpj = read(RS / "rgpj.rs")

# ---- 契约 1：字体 fontfile 内核真值 → 前端统一消费 ----
ok("内核 BubbleState 带 font 字段（主文本自定义字体）",
   re.search(r"pub struct BubbleState\b[\s\S]*?pub font:\s*String", model) is not None)
ok("内核 bubble_geom 从 fontfile/font_file 取字体",
   re.search(r'fontfile[^;]*font_file', layout) is not None)
ok("舞台绘制用 fontfile 字体栈", "customFontFamily(b.font)" in stage)
ok("检查器 Text 预览用工程字体（非写死 --font-ui）",
   "MW.Stage?.fontFamily?" in echo and "cv-demo-text" in echo)
ok("检查器字体字段优先级对齐内核（fontfile→font_file）",
   "a.fontfile || a.font_file" in echo)

# ---- 契约 2：Sprite 分层 body/eye/mouth 内核真值 → 前端单一规则源 ----
ok("内核 SpriteAnimMeta 带 eye/mouth",
   re.search(r"pub struct SpriteAnimMeta\b[\s\S]*?pub eye:\s*String[\s\S]*?pub mouth:\s*String", model) is not None)
ok("内核 sprite_anim_meta 过滤 None（eye/mouth）",
   layout.count('*s != "None"') >= 2)
ok("前端存在唯一分层规则源 MW.spriteFaceSpec", "MW.spriteFaceSpec =" in core)
ok("角色表情页走统一分层规则（不再各自 usable 判定）",
   "MW.spriteFaceSpec(def?.args" in char and "const usable=" not in char)
ok("媒体检查器立绘叠层走统一规则", "MW.spriteFaceSpec(a)" in echo)

# ---- 契约 3：说话角色才有语音（次要角色不张嘴）----
ok("内核断言：次要角色 voice_asset 为空",
   "次要角色绝不能带语音" in timeline)

# ---- 契约 4：常驻对象坐标由脚本固定，不参与自动避让 ----
bubbles_fn = frame[frame.index("function bubbles("):frame.index("window.MW.FrameLayout")]
ok("常驻气泡不参与 place()", re.search(r"if\s*\([^)]*!b\.persistent[^)]*\)\s*place\(", bubbles_fn) is not None)
ok("常驻气泡不做贴顶让位（不改 x）", "b.x = x; break" not in bubbles_fn)
ok("常驻立绘不参与二次分离",
   ("separate(items.filter((s)=>!s.persistent))" in frame)
   or ("const autoPlace=s=>!s.persistent" in frame and "separate(items.filter(autoPlace))" in frame))

# ---- 契约 5：字体素材相对路径走本地素材通道 ----
ok("assetURL 识别字体扩展名（相对路径不误拼 png）",
   re.search(r"otf\|ttf\|woff2\?", core) is not None)

# ---- 契约 6：单句稳定身份与淡入只作用于本句说话角色 ----
panels = read(JS / "panels.js")
ok("行身份持久化/按 ID 反查，复制属性时换发新 ID",
   "MW.lineIdentity =" in core and "MW.lineByIdentity =" in core and "ensureOv(line).id=id" in core and "MW.cloneLineOverrideTo =" in core and "copied.fade={...copied.fade,id}" in core)
ok("本句淡入保存帧数、对白锚点和目标范围",
   "anchor:old?.anchor||'dialogue-start'" in core and "target:'speakers'" in core and "frames,anchor" in core)
ok("Rust 将单句淡入编译为说话者范围的时间轴 cue",
   "pub struct LineFadeSpec" in model and "id: \"line.fade\"" in timeline and "kind: \"alpha\"" in timeline)
ok("RGPJ 导入导出保留稳定 ID 与淡入元数据",
   '"_moworkshop"' in rgpj and "line_identity_and_fade_survive_rgpj_roundtrip" in rgpj)
avg = read(JS / "avg-studio.js")
editor = read(JS / "editor.js")
timeline_ui = read(JS / "timeline.js")
ok("普通检查器和 AVG 检查器共用本句淡入 API",
   "data-line-fade" in panels and "line-fade-clear" in panels and "data-avg-fade" in avg and "MW.setLineFade(b.line" in avg)
ok("舞台从 Timeline cue 读取淡入且限制到原句/目标角色",
   "c.kind==='alpha'" in stage and "c.line===seg.line" in stage and "c.target===sp.name" in stage and "lt/c.frames" in stage)
ok("剧本对白行显示本句淡入标记",
   "ov.fade?.frames" in editor and 'data-line="${line}"' in editor and "仅本句说话角色淡入" in editor)
ok("时间轴淡入 cue 使用明确局部演出标签",
   "c.id === 'line.fade'" in timeline_ui and "句子演出 · 立绘淡入" in timeline_ui)

# ---- 契约 7：图层顺序与逐槽位（回声工坊本体基准，内核真值 -> 舞台逐层消费） ----
order = read(JS / "echo-order.js")
ok("内核默认 zorder 与回声工坊 ProjConfig 一致（BG2,BG1,Am3,Am2,Am1,AmS,Bb,BbS）",
   re.search(r'ECHO_DEFAULT_ZORDER[^=]*=\s*&\[\s*"BG2",\s*"BG1",\s*"Am3",\s*"Am2",\s*"Am1",\s*"AmS",\s*"Bb",\s*"BbS"', model) is not None)
ok("内核 Config 归一化空 zorder（parse_doc / rgpj / server）",
   "normalize_zorder" in model and "config.zorder = normalize_zorder" in (RS / "project.rs").read_text(encoding="utf-8")
   and "normalize_zorder" in rgpj)
ok("内核 SpriteState/BubbleState 带 layer 槽位字段",
   re.search(r"pub struct SpriteState\b[\s\S]*?pub layer:\s*String", model) is not None
   and re.search(r"pub struct BubbleState\b[\s\S]*?pub layer:\s*String", model) is not None)
ok("内核编译写入 Am1–Am10 / AmS1–AmS8 / Bb / BbS1–BbS8 槽位",
   "assign_scene_layers(&mut sw.segments)" in timeline
   and 'sp.layer = if sp.persistent' in timeline and 'format!("Am{}", sp.slot + 1)' in timeline
   and 'format!("AmS{}", sp.slot + 1)' in timeline
   and 'b.layer = if b.persistent' in timeline and 'format!("BbS{}", b.slot + 1)' in timeline)
ok("内核有效 zorder 扩展 10 角色 / 8 常驻立绘 / 8 常驻气泡",
   "pub fn effective_zorder" in model
   and "MAX_DYNAMIC_CHARACTERS: usize = 10" in model
   and "MAX_PERSISTENT_SPRITES: usize = 8" in model
   and "MAX_PERSISTENT_BUBBLES: usize = 8" in model
   and "E_AMS_MAX" in timeline and "E_BBS_MAX" in timeline)
ok("前端唯一图层规则源 EchoOrder 提供槽位与扩展 zorder 层表",
   "function spriteLayer" in order and "function bubbleLayer" in order
   and "function stagePhases" in order and "function effective" in order
   and "STAGE_LAYERS" not in order and "MAX_DYNAMIC = 10" in order
   and "MAX_PERSISTENT_SPRITES = 8" in order and "MAX_PERSISTENT_BUBBLES = 8" in order
   and "内核把立绘合成一组输出" not in order)
ok("舞台按内核 layer 逐槽位绘制（不再按整组 Am 近似）",
   "spriteLayer(sp)!==layer" in stage and "drawActors(ph.key)" in stage
   and "isActorLayer(ph.key)" in stage and "drawBubbles(ph.key)" in stage
   and "paintBgLayer(ph.key)" in stage and "if(ph.key==='Am')drawActors()" not in stage)
ok("缩略图同样按逐槽位图层顺序绘制",
   "spriteLayer(sp)!==layer" in stage and "drawActors(ph.key)" in stage and "drawBubbles(ph.key)" in stage
   and "MW.Stage.renderFrame(" in (thumb := stage.split("function renderThumb(")[1].split("function stagePoint(")[0])
   and all(op not in thumb for op in ("drawImage", "roundRect", "getContext", "drawBb(")))
ok("一行角色数上限放宽到 10（超过才报 E_CHAR_MAX）",
   "E_CHAR_MAX" in (RS / "syntax.rs").read_text(encoding="utf-8")
   and "out.len() > MAX_DYNAMIC_CHARACTERS" in (RS / "syntax.rs").read_text(encoding="utf-8"))
ok("Premiere XML 视频轨按扩展 zorder 发轨（Am1–10 / AmS1–8 / BbS1–8）",
   "effective_zorder(&project.config.zorder)" in (RS / "export.rs").read_text(encoding="utf-8")
   and "am_tracks" in (RS / "export.rs").read_text(encoding="utf-8")
   and "ams_tracks" in (RS / "export.rs").read_text(encoding="utf-8")
   and "bbs_tracks" in (RS / "export.rs").read_text(encoding="utf-8"))
ok("媒体画布绿色交互线为矩形方框 + 四角手柄",
   'class="ipw-box' in echo and "pt(d, 'p3'" in echo and "pt(d, 'p4'" in echo
   and "ipwBoxCornerPatch" in echo)
ok("媒体画布右键菜单支持“适配画布大小”（PR/AE contain+居中语义）",
   "适配画布大小" in echo and "fitCanvasObject" in echo and "fitCanvas" in echo
   and "Math.min(W / iw, H / ih)" in echo)
ok("透明视频导出按图层勾选（背景默认不勾选）",
   "data-movie-layer=\"bg\"" in dialogs
   and re.search(r'data-movie-layer="bg"[^>]*>', dialogs) is not None
   and "checked" not in re.search(r'data-movie-layer="bg"[^>]*>', dialogs).group(0)
   and "data-movie-layer=\"ams\"" in dialogs and "data-movie-layer=\"subtitle\"" in dialogs
   and "opts.layers" in dialogs and "movieLayers:p.layers" in movie_js
   and '"layers": layers' in server_movie
   and "activeLayers" in stage and "layerAllowed('bg')" in stage)
ok("MP4 黑白蒙版替代透明 MOV（界面无 MOV，蒙版 H.264/yuv420p）",
   'value="matte"' in dialogs and 'value="mov"' not in dialogs
   and "黑白蒙版" in dialogs
   and 'let matte = fmt == "matte";' in server_movie
   and '"yuv420p"' in server_movie and "matteMask" in movie_js
   and "destination-in" in movie_js)
ok("黑白蒙版/透明导出逐槽位过滤与默认关背景",
   "for i in 1..=10" in server_movie and 'format!("am{i}")' in server_movie
   and 'format!("ams{i}")' in server_movie and 'format!("bbs{i}")' in server_movie
   and "if mov || alphaexp || matte" in server_movie
   and "data-movie-slot" in dialogs and "movieSlotList" in dialogs
   and "layerAllowedFor" in stage and "layerSlotKey" in stage and "ams1" in stage)
ok("编辑器 UX：填充画布/恢复适配、时间轴图层隐藏聚焦、槽位徽标",
   "function cover(W, H, iw, ih)" in read(JS / "domain" / "canvas-fit.js")
   and 'data-act="fitCover"' in echo and 'data-act="fitRestore"' in echo
   and "S.fitRestore" in echo and "CanvasFit.cover" in echo
   and "mw.tlLayerMode" in timeline_ui and "mw.tlLayerFocus" in timeline_ui
   and "data-layer-slot" in read(JS / "panels.js"))

# ---- 契约 8：时间轴/默认值/渲染方法与回声工坊本体对齐 ----
settings_rs = timeline
ok("内核默认切换/停顿/次要透明度与回声 ScriptParser.dynamic 一致",
   '("bg_method_default", "replace=0")' in settings_rs
   and '("am_method_default", "replace=0")' in settings_rs
   and '("bb_method_default", "replace=0")' in settings_rs
   and '("bg_dur_default", "10")' in settings_rs
   and '("tx_method_default", "all=0")' in settings_rs
   and '("asterisk_pause", "20")' in settings_rs
   and '("secondary_alpha", "60")' in settings_rs
   and "默认淡入淡出，让演示画面不生硬" not in settings_rs)
ok("内核无额外默认句末停留（auto_hold=0）",
   "auto_hold: 0" in model and "默认 0 保持时间轴逐帧对齐" in model)
ok("台词时长按回声规则：去标签/^#、保留空格、向下取整、星标 ceil",
   "duration_text_len" in settings_rs and "echo_label_regex" in settings_rs
   and "(chars / denom).trunc() as u64" in settings_rs
   and "(star * fps).ceil() as u64" in settings_rs
   and "echo_spans(clean_text, false, None)" in settings_rs)
ok("最短台词时长 2*method_dur+1 与行内/协议方法解析对齐回声",
   "resolve_line_method" in settings_rs and "2 * am_dur.max(bb_dur) + 1" in settings_rs
   and "dialog_method_specs" in settings_rs)
ok("透明度越界回退与次要角色默认 60、初始背景 black 对齐回声",
   "Some(a) if a <= 100 => a as f64" in settings_rs
   and "num_setting(&settings, \"secondary_alpha\", 60.0)" in settings_rs
   and 'name: "black".into()' in settings_rs and 'key: "black".into()' in settings_rs)
ok("文字显示效果默认/丢弃规则与 w2w 延迟下发",
   "resolve_tx_effect" in settings_rs and "effect_delay" in model
   and "effect_delay: if effect.starts_with(\"w2w\")" in settings_rs)
richtext_rs = (RS / "richtext.rs").read_text(encoding="utf-8")
ok("气泡手动换行（Text #/^ 与 RichText [p]/[n]/[#]）在核心里统一解析",
   "pub fn echo_spans" in richtext_rs and "strip_prefix('^')" in richtext_rs
   and "replace('#', \"\\n\")" in richtext_rs and "parse_rich_with_glyphs" in richtext_rs)
layout_rs = (RS / "layout.rs").read_text(encoding="utf-8")
ok("HPLabel 默认值/固定 line_limit 与 Sprite 眨眼参数不做夹紧",
   "fn text_line_limit" in layout_rs and "./assets/heart.png" in layout_rs
   and "./assets/heart_shape.png" in layout_rs and "t.media_type == \"HPLabel\"" in layout_rs
   and "blink_mean: m.f(\"blink_mean\").unwrap_or(4.0)" in layout_rs)
formulas_rs = (RS / "formulas.rs").read_text(encoding="utf-8")
motion_rs = (RS / "motion.rs").read_text(encoding="utf-8")
ok("Echo 公式 right/left 与 MotionMethod 逐项对齐（方向/位移/圆周/shake）",
   "normalized_sigmoid(2.0 * k * t * t - k)" in formulas_rs
   and "normalized_sigmoid(k * (4.0 * t - 2.0 * t * t - 1.0))" in formulas_rs
   and "normalized_sigmoid_k(5.0 * (2.0 * t - 1.0), 5.0)" in formulas_rs
   and "echo_dynamic" in motion_rs and "scale_value * theta.sin()" in motion_rs
   and "-theta, 2.0 * std::f64::consts::PI - theta" in motion_rs
   and "shake_eff" in motion_rs)
ok("舞台背景切换支持 replace/delay/black/white/cross/push/cover",
   "StageDomain.echoEase(" in stage and "MW.Rules.echoAlpha(" in stage
   and "MW.Rules.echoSample(" in stage and "echoSigmoidNorm" not in read(JS / "domain/stage-math.js")
   and "case 'delay':" in stage and "case 'black':" in stage
   and "case 'push':" in stage and "case 'cover':" in stage
   and "b.effect === 'all'" in stage and "b.effectDelay" in stage
   and "Math.max(1, tr.frames - 1)" in stage)
ok("更名广播 rename_custom 计数归入 logfile 桶",
   "counts.logfile += rewrite_media(doc, |media| handle_target(media, old, new))" in (RS / "boardcast.rs").read_text(encoding="utf-8"))

# ---- 契约 9：内置逻辑媒体不拼假图片 / 内置配乐音效可播放可出片 ----
sound_magic = read(JS / "domain" / "sound-magic.js")
main_js = read(JS / "main.js")
panels_js = read(JS / "panels.js")
ok("内置 bg:/bgm:/sfx:/tone: 逻辑键不再拼成 portraits/*.png",
   "MW.builtinAudioURL?.(k)" in core
   and "if (/^(?:bg|bgm|sfx|tone):/i.test(k))" in core
   and "if (/^(?:音乐_|音效_)/.test(k))" in core
   and "if (/^(?:bgm|sfx|tone):/i.test(raw))return MW.assetURL(raw);" in stage)
ok("示例内置配乐与音效生成可播放 WAV 数据（实时/试听/离线同源）",
   "function builtinAudioURL(key)" in sound_magic and "function wavURL(pcm,sr)" in sound_magic
   and "function bgmPCM(key)" in sound_magic and "function sfxPCM(key)" in sound_magic
   and "MW.builtinAudioURL=builtinAudioURL" in sound_magic
   and "MW.audioURL=" not in sound_magic)
ok("试听与预览接受内置音频 blob 地址，普通模式不驱动被隐藏的时间轴",
   "blob:" in panels_js and "blob:" in echo
   and "const normal = MW.S.mode === 'normal';" in main_js
   and "if (normal) return; e.preventDefault(); MW.togglePlay();" in main_js
   and "else if (e.key === 'Delete' || e.key === 'Backspace') {" in main_js
   and "if (normal) return;" in main_js.split("else if (e.key === 'Delete' || e.key === 'Backspace') {")[1]
   and "if (MW.S.mode === 'pro') toggleFocusMode('stage', false);" in main_js
   and "if (e.altKey && k === 'd' && MW.S.mode === 'pro')" in main_js)

# ---- 契约 10：指令多语言映射 + 高亮同色 + AVG 操作 + 顶栏/卡片/视频页 ----
cmd_langs = read(JS / "domain" / "command-languages.js")
cmd_zh = read(JS / "command-zh.js")
rgl_editor = read(JS / "rgl-editor.js")
index_html = read(ROOT / "frontend" / "index.html")
workbench_css = read(ROOT / "frontend" / "css" / "components" / "workbench.css")
shell_layout_css = read(ROOT / "frontend" / "css" / "core" / "layout" / "shell.css")
shell_comp_css = read(ROOT / "frontend" / "css" / "components" / "shell.css")
echo_skin = read(ROOT / "frontend" / "skins" / "echo" / "components.css")
script_card_css = read(ROOT / "frontend" / "css" / "components" / "script-card.css")
video_lib = read(JS / "video-library.js")
ok("指令映射表支持原生/简中/繁中/日/韩五种语言",
   "MW.CommandLanguages" in cmd_langs and all(f"'{k}'" in cmd_langs for k in ("raw", "zh-CN", "zh-TW", "ja", "ko"))
   and all(x in cmd_langs for x in ("英语原生指令", "中文简体指令", "中文繁体指令", "日语指令", "韩语指令"))
   and "function label(" in cmd_langs and "function reverse(" in cmd_langs)
ok("指令映射覆盖互动指令字段/取值与设置项，对白文字效果多语言可回译",
   "MW.CommandLanguages" in cmd_zh and "interactiveKeys" in cmd_zh and "interactiveKinds" in cmd_zh
   and "weaken_type" in cmd_zh and "interactive_weaken" in cmd_zh and "dialog_mode" in cmd_zh
   and "method(name,true)" in cmd_zh and "canonicalToken" in cmd_zh)
ok("语法高亮先还原规范英文标签再着色（五种语言同色）",
   "canonicalToken" in rgl_editor and "const canon =" in rgl_editor and "canon" in rgl_editor)
ok("设置里可选择指令显示语言，顶栏按钮可原文/映射一键切换并持久化",
   'id="setCommandLang"' in dialogs and "MW.CommandZh?.setLanguage?.(cmdLang.value)" in dialogs
   and "MW.CommandZh.bind($('#commandLanguage'))" in main_js
   and "localStorage.setItem('mw.commandLanguage'" in cmd_zh and "localStorage.getItem('mw.commandLanguage')" in cmd_zh)
topbar_html = index_html[index_html.index('<header class="topbar"'):index_html.index('</header>', index_html.index('<header class="topbar"'))]
ok("顶栏不再重复左侧栏已有按钮（问题/AI/设置只在左栏）",
   all(index_html.count(f'id="{bid}"') == 1 for bid in ("problemsBtn", "settingsBtn", "aiBtn"))
   and all(f'id="{bid}"' not in topbar_html for bid in ("problemsBtn", "settingsBtn", "aiBtn"))
   and 'id="commandLanguage"' in index_html)
ok("顶部操作按钮统一样式（30px 高度/统一圆角/字体）",
   ".topbar .top-actions .icon-btn { width: 30px; height: 30px;" in shell_layout_css
   and ".topbar .top-actions .btn.ghost" in shell_comp_css
   and ".topbar #commandLanguage" in shell_layout_css)
avg_css = read(ROOT / "frontend" / "css" / "components" / "avg-studio.css")
ok("AVG 卡片实装上移/下移/更多操作并复用卡片菜单",
   'data-avg-card-act="up"' in avg and 'data-avg-card-act="down"' in avg and 'data-avg-card-act="more"' in avg
   and "if (kind === 'up') moveBlock(-1);" in avg and "else if (kind === 'down') moveBlock(1);" in avg
   and "blockMenu(r.left" in avg and ".avg-card-actions" in avg_css
   and ":is(:hover, .selected, :focus-within) .avg-card-actions" in avg_css)
ok("专业模式与 AVG 共用同一套卡片实心类型标签、标题与左边条配色",
   ".mw-card .hd .kind" in echo_skin and ".mw-card.kind-scene .hd .kind" in echo_skin
   and ".mw-card.kind-note .hd .kind" in echo_skin
   and 'body[data-mode="avg"] #avgBlocks .avg-blk .hd .kind { background' not in echo_skin
   and ".mw-card.kind-note { --k:" in script_card_css
   and "titleClass: 'speaker'" not in editor and 'style="--rail:${esc(color)}"' not in editor)
transport_css = workbench_css[workbench_css.index("body[data-workbench=pro] #workspace #transport{"):][:180]
ok("工作台监看播放条不再因内层滚动裁切选项",
   "overflow:visible" in transport_css and "align-content:center" in transport_css)
ok("普通模式视频页复用三栏媒体页（列表/预览/属性/底部操作）",
   "if(t?.type==='Video')return `<section class=\"en-center\">" in echo
   and "function videoBody(" in echo and "function videoRightHTML(" in echo
   and "if (t && t.type === 'Video') return videoRightHTML(t);" in echo
   and "data-video-upload" in echo and "data-video-insert" in echo and "en-video-card" in echo
   and "VideoLibrary.mount(root)" not in echo
   and "async function load(force=false)" in video_lib and "MW.VideoLibrary={html,upload,mount,load,videos" in video_lib)

# ---- 契约 11：查找替换回声样式 / 左侧栏图标 / AI 接口与本机代理 ----
layout_rgl_css = read(ROOT / "frontend" / "css" / "core" / "layout" / "rgl-editor.css")
comp_rgl_css = read(ROOT / "frontend" / "css" / "components" / "rgl-editor.css")
ok("查找替换栏采用回声工坊两行样式（查找:/替换: + 正则/查找/替换/全部替换）",
   'class="rgl-findbar-row"' in rgl_editor and '>查找：<' in rgl_editor and '>替换：<' in rgl_editor
   and 'id="rglRegex"' in rgl_editor and 'data-ract="findNext">查找<' in rgl_editor
   and 'data-ract="replaceAll">全部替换<' in rgl_editor
   and "grid-template-columns: 42px minmax(0, 1fr) 76px 76px 22px" in layout_rgl_css
   and "var(--ec-light, var(--bg-sunken))" in comp_rgl_css
   and ".rgl-find-regex:has(input:checked)" in comp_rgl_css)
buttons_css = read(ROOT / "frontend" / "css" / "components" / "buttons.css")
ok("左侧栏已有功能沿用回声工坊图标，其余功能自创",
   all(f'data-ico="{n}"' in index_html for n in ("project", "script", "import", "open", "display", "template", "setting"))
   and all(f'data-ico="{n}"' in echo for n in ("save", "setting", "import", "export", "close"))
   and 'id="i-echo-download"' in index_html and 'id="i-echo-folder-search"' in index_html
   and all((ROOT / "frontend" / "assets" / "echo" / "icons" / (n + ".png")).is_file()
           for n in ("save", "setting", "template", "import", "export", "close", "script", "display", "project", "open"))
   and '.echo-ico[data-ico="save"]' in buttons_css)
ai_remote = read(JS / "ai-remote.js")
routes_ai = read(ROOT / "crates" / "server" / "src" / "infra" / "http" / "routes_ai.rs")
lib_rs = read(ROOT / "crates" / "server" / "src" / "lib.rs")
ok("AI 接口卡片（Base URL / 五种 API 格式 / Key 显示切换 / 模型识别）",
   all(x in dialogs for x in ('id="aiBase"', 'id="aiFormat"', 'id="aiKey"', 'id="aiKeyEye"', 'id="aiDetect"', 'id="aiTest"', 'id="aiModelPick"'))
   and all(x in ai_remote for x in ("Anthropic Messages (/v1/messages)", "Chat Completions (/chat/completions)",
                                    "Responses (/responses)", "Google Interactions (/interactions)",
                                    "Google generateContent (/models/{model}:streamGenerateContent)"))
   and "apiPost('ai/chat'" in ai_remote and "apiPost('ai/models'" in ai_remote
   and "async function fetchModels()" in ai_remote)
ok("AI 请求经本机服务代理（绕 CORS，Key 不落盘）",
   '"/api/ai/models"' in routes_ai and '"/api/ai/chat"' in routes_ai
   and "curl_request_with_timeout" in routes_ai and "parse_models" in routes_ai
   and "x-goog-api-key" in routes_ai
   and "routes_ai::owns(path)" in lib_rs
   and '"/api/ai/models" | "/api/ai/chat"' in lib_rs)

# ---- 契约 12：指令标点与 Tab 归一化 ----
kernel_syntax = read(ROOT / "crates" / "kernel" / "src" / "syntax.rs")
kernel_interactive = read(ROOT / "crates" / "kernel" / "src" / "interactive.rs")
ok("中文/繁中/日/韩指令只翻译词语，标点保持英文 ASCII（<> : , =）",
   "const arg=target==null?'':':'+" in cmd_zh
   and "out+=convert(piece,index++)+(c==='|'?'|':',');" in cmd_zh
   and "read ? ' ' : ':'" in cmd_zh
   and "interactiveCommandKey" in cmd_zh
   and "turn:'双人交替'" in cmd_zh and "off:'退出互动模式'" in cmd_zh)
ok("互动指令归一化语法 <interactive:子命令>: 并兼容旧写法 <interactive>:mode=...",
   "re_interactive_cmd" in kernel_syntax
   and "re_interactive_cmd().captures(t)" in kernel_syntax
   and 'name: "interactive"' in kernel_syntax
   and "named_subcommand_syntax_and_exit" in kernel_interactive
   and "interactive_named_subcommand_syntax" in kernel_syntax)
ok("Tab 选项卡归一化：互动/全局变声/节奏音为二级菜单，含退出互动模式",
   "<interactive:>:" in rgl_editor and "case 'interactive':" in rgl_editor
   and "case 'sound_fx':" in rgl_editor and "case 'sound_beat':" in rgl_editor
   and "<全局:音效魔术=>" in rgl_editor and "<全局:节奏音=>" in rgl_editor
   and "退出互动模式" in rgl_editor
   and "互动·双人交替" not in rgl_editor and "全局变声 · 机器人" not in rgl_editor
   and "节奏音 · 森林语" not in rgl_editor)

# ---- 契约 13：本轮 · 预览整句、多人互动、系统容器 ----
stage_js = read(JS / "stage.js")
kernel_dialog = read(ROOT / "crates" / "kernel" / "src" / "features" / "timeline" / "dialog.rs")
kernel_tests = read(ROOT / "crates" / "kernel" / "src" / "features" / "timeline" / "tests.rs")
panels_js = read(JS / "domain" / "system-panels.js")
containers_js = read(JS / "containers.js")
preview_js = read(JS / "features" / "stage" / "interactive-preview.js")
index_html = read(ROOT / "frontend" / "index.html")
layout_css = read(ROOT / "frontend" / "css" / "core" / "layout" / "containers.css")
comp_css = read(ROOT / "frontend" / "css" / "components" / "containers.css")
ok("右键预览取整句显示完的帧，定位与播放回到句首",
   "function bubbleFullFrame" in stage_js and "bubbleFullFrame(b, seg)" in stage_js
   and "整句预览帧" in stage_js and "句首帧" in stage_js
   and "MW.seekFrame?.(info.start ?? info.frame)" in stage_js
   and "整句画面" in rgl_editor)
ok("互动指令一路 Tab：键 → 值 → 下一个键",
   all(x in rgl_editor for x in ("case 'interactive_params':", "case 'interactive_value':",
                                 "case 'interactive_next':", "function ivKeys(", "function ivValues("))
   and "const IV_TURNS" in rgl_editor and "['三人交替', 'turn3']" in rgl_editor
   and "['五人交替', 'turn5']" in rgl_editor)
ok("多人交替内核：turn3…turn10、N 座位、开场规则与同句多人入座",
   "MAX_INTERACTIVE_SEATS" in kernel_interactive and "pub fn parse_turn_seats" in kernel_interactive
   and "pub fn arrange_dialog" in kernel_interactive and "fn seat_sign" in kernel_interactive
   and "fn pick_free_seat" in kernel_interactive and "fn host_seat_for" in kernel_interactive
   and "arrange_dialog(" in kernel_dialog and "let mixed =" in kernel_dialog
   and "double_single_portrait_opens_and_keeps_original_position" in kernel_interactive
   and "double_mixed_line_ignores_narrator_and_seats_second_portrait" in kernel_interactive
   and "three_seat_turn_spreads_then_replaces_the_quietest" in kernel_interactive
   and "interactive_double_single_portrait_starts_then_seats_three" in kernel_tests)
ok("多人交替映射：三人～十人交替五语言词条、首位站位与面板一致",
   all(x in cmd_langs for x in ("'三人交替'", "'十人交替'", "'首位站位'"))
   and "turn10:'十人交替'" in cmd_zh and "const turnKeys" in cmd_zh
   and "turnLike ? turnKeys : null" in cmd_zh)
ok("互动面板默认值与内核 InteractiveConfig::default() 一致",
   all(x in kernel_interactive for x in ("rate: 65.0,", "dur: 15,", "back: 45.0,", "down: 30.0,",
                                         "in_dur: 15,", "out_dur: 15,", "dist: 64.0,", "seats: 2,"))
   and all(x in panels_js for x in ("'rate', '弱化幅度', 65", "'dur', '切换时长', 15", "'back', '后退距离', 45",
                                    "'down', '下沉距离', 30", "'in_dur', '入场时长', 15", "'out_dur', '退场时长', 15",
                                    "'dist', '滑入距离', 64", "MAX_SEATS = 10")))
ok("系统容器：系统分类、面板、示意预览、还原默认与写入剧本",
   all(x in containers_js for x in ("'rackAdd:'+SYS", "function sysDetails", "sysReset", "sysWrite",
                                    "cr-sys-reset", "还原默认", "写入剧本", "来自剧本"))
   and all(x in panels_js for x in ("'interactive.' + cmd", "id: 'sound.voice'", "id: 'sound.beat'",
                                    "e.timing === 'persist'", "defaultsOf", "changedKeys", "describe", "match:"))
   and "MW.FrameLayout.ivState" in preview_js and "MW.InteractivePreview = { create" in preview_js
   and "js/domain/system-panels.js" in index_html and "js/features/stage/interactive-preview.js" in index_html
   and index_html.index("js/domain/system-panels.js") < index_html.index("js/containers.js")
   and "cr-sys-params" in layout_css and "cr-sys-line" in comp_css
   and (ROOT / "tools" / "test_system_containers.py").is_file())

ok("首页最近项目按工程归并：.rgpj 一行、本地副本并入、纯本地工程各集合并",
   all(x in read(JS / "project-home.js") for x in ("function slotName(", "function slotParts(", "function rows(",
                                                    "?.base===slot.base", "rows,slotName,slotParts"))
   and "首页最近项目按工程归并" in read(ROOT / "tools" / "test_system_containers.py"))

# ---- 契约 14：预览从任意句/跳转开始，BGM 按时间轴对齐且复用同一 <audio> ----
ok("预览不把 BGM 从头重播：按 BGM 生效帧对齐偏移、循环取模、同址复用 <audio>",
   all(x in stage_js for x in ("function bgmRunStart(", "function bgmOffsetAt(", "function seekBgm(",
                               "ev.kind !== 'bgm'", "seconds % d", "bgmSrc === url", "releaseBgm()"))
   and "seekBgm(bgmAudio,bgmOffsetAt(music,frame))" in stage_js
   and "audio = new Audio(url)" in stage_js
   and "test_bgm_preview_alignment" in read(ROOT / "tools" / "test_editor_fixes.py"))

# ---- 契约 15：互动新语法（开/关/设置）、同场单/双席制（默认单席制）与系统容器附加指令 ----
ok("互动新语法：开/关/设置、<互动:设置>:同场单/双席制、默认单席制（老互动模式）",
   all(x in kernel_interactive for x in ("pub enum SeatSystem", "pub seat_system: SeatSystem",
                                         "seat_system: SeatSystem::Single", "fn arrange_single_at(",
                                         "parse_turn_seats(&kind)", "matches!(kind.as_str(), \"settings\" | \"设置\" | \"set\")"))
   and "seat_system == SeatSystem::Single" in kernel_interactive
   and all(x in kernel_interactive for x in ("fn preserved_seat(", "fn place_kept(", "fn nearest_free_seat(",
                                             "keep_pos: bool", "preserve_pos: bool"))
   and 'r"^<interactive:([A-Za-z][A-Za-z0-9_-]*)(?::([A-Za-z][A-Za-z0-9_-]*))?>(?::(.*))?$"' in read(RS / "syntax.rs")
   and all(x in cmd_zh for x in ("interactiveActionKey", "interactiveTarget", "const ivAction = dict({on:'开', off:'关'})",
                                  "double:'同场双席制'", "single:'同场单席制'", "settings:'设置'"))
   and all(x in cmd_langs for x in ("'同场双席制'", "'同场单席制'", "'关'"))
   and all(x in rgl_editor for x in ("case 'interactive_actions':", "case 'interactive_system':",
                                      "['同场单席制', 'single']", "['同场双席制', 'double']",
                                      "cpos: 0, force: true", "interactive:${ctx.mode}:settings>:"))
   and "默认同场单席制" in panels_js and "<interactive:settings>:" in panels_js
   and "interactive_new_syntax_on_off_settings_and_default_single" in kernel_tests)
ok("系统容器附加指令不自带冲突：过滤系统同名参数、还原默认保留、面板分区排版",
   all(x in panels_js for x in ("function cleanExtra(", "extra: true", "extraOf:", "paramsOf"))
   and "extra: true" in panels_js and "cleanExtra(extra, blocked" in panels_js
   and all(x in containers_js for x in ("data-sys-extra", "l.panel.lineOf(l.p,l.extra||'')", "extra:hit.extra||''"))
   and all(x in layout_css for x in (".cr-sys-section", ".cr-sys-section-head", ".cr-sys-extra", ".cr-sys-output"))
   and all(x in comp_css for x in (".cr-sys-section{background:", ".cr-sys-section-head h4{", ".cr-sys-extra"))
   and "附加指令" in read(ROOT / "tools" / "test_system_containers.py"))
ok("互动保留上次表情并在同句同步非主发言表情；default 初始立绘不可重命名",
   all(x in kernel_interactive for x in ("fn refresh_occupant_expression(", "self.refresh_occupant_expression(sp)",
                                         "occ.sprite = next;"))
   and "double_keeps_last_expression_and_updates_seated_secondary_speaker" in kernel_interactive
   and "single_updates_seated_opponent_expression_without_extra_seat" in kernel_interactive
   and "interactive_keeps_last_expression_and_switches_on_next_mention" in kernel_tests
   and "if (old === 'default') return MW.toast('default 是初始立绘，不能重命名'" in echo
   and "default 是初始立绘名，不能占用" in echo
   and "d === 'default' ? '<button class=\"mini\" disabled" in echo
   and "E_DEFAULT_SUBTYPE" in read(ROOT / "crates" / "server" / "src" / "infra" / "http" / "routes_workshop.rs")
   and "test_default_diff_rename_guard" in read(ROOT / "tools" / "test_editor_fixes.py"))

# ---- 契约 17：专业/AVG 剧本卡片跟随播放（共享开关 + 播放推进滚动 + 高亮独立于手动选中） ----
editor_js = read(JS / "editor.js")
avg_js = read(JS / "avg-studio.js")
main_js = read(JS / "main.js")
script_card_css = read(ROOT / "frontend" / "css" / "components" / "script-card.css")
avg_css = read(ROOT / "frontend" / "css" / "components" / "avg-studio.css")
buttons_css = read(ROOT / "frontend" / "css" / "components" / "buttons.css")
ok("专业/AVG 剧本卡跟随播放：共享开关、播放推进滚动、高亮独立于选中",
   all(x in core for x in ("MW.FollowPlay = {", "localStorage.getItem('mw.followPlay') !== '0'",
                           "MW.emit('follow-play', { on: S.ui.followPlay })"))
   and "if (S.playing) MW.emit('playhead-line', seg);" in main_js
   and all(x in index_html for x in ('id="scriptFollowBtn"', 'data-follow-play', 'aria-pressed="true"', '剧本跟随播放'))
   and all(x in editor_js for x in ("MW.on('playhead-line'", "function followToLine(line)",
                                    "function paintFollow()", "follow-current", "MW.on('follow-play'"))
   and all(x in avg_js for x in ('id="avgFollowBtn"', "function followPlayback(line)",
                                 "function paintAvgFollow()", "pendingFollow", "MW.on('playhead-line'"))
   and all(x in script_card_css for x in (".mw-card.follow-current", ".mw-card.follow-current.selected"))
   and "follow-play[aria-pressed=\"true\"]" in buttons_css
   and all(x in avg_css for x in (".avg-blk-text.follow-current", ".avg-toolbar .follow-play[aria-pressed=\"true\"]"))
   and "test_follow_playback" in read(ROOT / "tools" / "test_editor_fixes.py"))

# ---- 契约 18：本机工程单文件 .emprojects（保存/加载/列表/删除 + 旧版文件夹兼容） ----
server_lib = read(ROOT / "crates" / "server" / "src" / "lib.rs")
routes_perf_js = read(ROOT / "crates" / "server" / "src" / "infra" / "http" / "routes_perf.rs")
get_rs = read(ROOT / "crates" / "server" / "src" / "infra" / "http" / "get.rs")
mcp_rs = read(ROOT / "crates" / "server" / "src" / "mcp.rs")
ok("本机工程单文件 .emprojects：封套格式、原子保存、旧文件夹兼容与前端展示",
   all(x in server_lib for x in ('const EMPROJECT_EXT: &str = "emprojects";', "fn emproject_path(",
                                 "fn project_source_path(", "fn emproject_bytes(", "fn parse_project_text(",
                                 '"format": "emprojects"', '"version": 1', "fn create_project(",
                                 "emprojects_save_load_list_delete_and_legacy_fallback"))
   and "canonical(&app.projects).as_ref() != Some(&root)" in routes_perf_js
   and 'emproject_path(&app.projects, name)' in routes_perf_js
   and "format!(\"删除旧版工程目录失败" in routes_perf_js
   and "project_source_path(&app.projects, &name)" in get_rs
   and 'json!({"path":create_project(&app.projects, name, &copy)?})' in mcp_rs
   and "旧版文件夹工程" in read(ROOT / "tools" / "test_editor_fixes.py")
   and "test_emprojects_save" in read(ROOT / "tools" / "test_editor_fixes.py")
   and "cast-copy.emprojects" in read(ROOT / "tools" / "test_headless.py")
   and "CLI-另存.emprojects" in read(ROOT / "tools" / "test_relink.py")
   and ".emprojects 单文件" in read(JS / "dialogs.js")
   and "p.format === 'legacy'" in read(JS / "dialogs.js"))

# ---- 契约 19：互动模式开/关滑动过渡（普通站位 <-> 座位；前端 slideState 驱动） ----
ok("互动模式开关滑动过渡：普通站位→座位、座位→原位，静态帧不复用",
   all(x in model for x in ("pub struct SpriteSlide", "pub slide: Option<SpriteSlide>", "pub start: u64", "pub dur: u64", "pub dx: f64", "pub dy: f64"))
   and all(x in kernel_interactive for x in ("open_from: BTreeMap", "return_from: BTreeMap", "opening: bool",
                                             "fn begin_return(", "fn apply_open_slide(", "fn occupant_visual_pos(",
                                             "self.opening = true", "self.apply_open_slide(frame, &mut out)",
                                             "SpriteSlide {", "meta.enter_dur = 0"))
   and "interactive_switch_slides_between_normal_and_seats" in kernel_tests
   and "open_and_close_slides_between_normal_positions_and_seats" in kernel_interactive
   and all(x in frame for x in ("function slideState(sp,t)", "const iv=ivState(sp,t), sl=slideState(sp,t);",
                                "iv.dx+sl.dx", "iv.dy+sl.dy", "chatOf,ivState,slideState}"))
   and "sp.interactive || sp.slide || sp.spriteMeta" in stage
   and "test_interactive_slide_transition" in read(ROOT / "tools" / "test_editor_fixes.py"))

# ---- 契约 20：AVG 编辑体验（间隔右键插入、源码写回、右侧本段试播、本段跟随、工具条不截断、拖入不切段） ----
avg_studio_js = read(JS / "avg-studio.js")
avg_layout_css = read(ROOT / "frontend" / "css" / "core" / "layout" / "avg-studio.css")
studios_layout_css = read(ROOT / "frontend" / "css" / "core" / "layout" / "studios.css")
test_fixes = read(ROOT / "tools" / "test_editor_fixes.py")
ok("AVG：间隔右键插入、源码写回剧本、右侧本段试播、本段跟随、工具条不截断与拖入不切碎片段",
   all(x in avg_studio_js for x in ("function gapContextInfo", "function openGapMenu", "function insertGap(",
                                    "在此处插入台词", "插入背景切换", "插入演出/指令…"))
   and all(x in avg_studio_js for x in ("data-avg-raw", "bt-raw", "MW.CommandZh.read(srcEl.value)", "编辑源码"))
   and all(x in avg_studio_js for x in ('id="avgPreviewPlay"', 'data-avg-act="preview"', "function startPreviewPlayback()",
                                         "function activeSegmentRange()", "function togglePreviewPlayback()",
                                         "当前选择的本段"))
   and "function blockInActiveTab(" in avg_studio_js and "只跟随当前选择的本段" in avg_studio_js
   and "const sameScene=!!scene && content" in avg_studio_js and "同景重铺不是新场景" in avg_studio_js
   and "flex-wrap: wrap" in avg_layout_css and "overflow: visible" in avg_layout_css
   and "flex-wrap:wrap;overflow:visible" in studios_layout_css
   and ".avg-blk-text .bt-raw" in avg_css
   and "test_avg_source_gap_drag_toolbar" in test_fixes)

# ---- 契约 21：普通模式媒体库双击只预览播放，不插入剧本；再双击停止所有播放 ----
echo_normal_js = read(JS / "echo-normal.js")
ok("普通模式媒体库双击只预览播放，不往剧本插入任何行；再双击停止所有播放",
   "双击媒体库卡片=预览试听/预览画面，不往剧本里插入任何行；再双击停止当前所有播放" in echo_normal_js
   and "b.ondblclick = () => { S.sel = mediaOf(t)[i] || null; doApply(); };" not in echo_normal_js
   and "b.ondblclick = () => doApplyDiff();" in echo_normal_js
   and "if (m && (m.type === 'Audio' || m.type === 'BGM')) { render(); previewSound(); return; }" in echo_normal_js
   and "双击视频卡片在右侧预览播放；再双击停止当前所有播放，不自动插入时间轴/剧本" in echo_normal_js
   and all(x in echo_normal_js for x in ("function mediaPreviewActive()", "function stopAllPlayback()",
                                         "if (mediaPreviewActive()) { stopAllPlayback(); MW.toast('已停止所有播放'",
                                         "previewAudio = a;", "previewAudio === a"))
   and "双击媒体库音频只试听，不应往剧本插入任何行" in test_fixes
   and "再次双击应停止当前所有播放" in test_fixes
   and "BGM 再次双击也应停止当前所有播放" in test_fixes)

# ---- 契约 22：PR 工程 XML 可勾选导出轨道（内核过滤 + API/MCP/CLI/弹窗） ----
export_rs = read(RS / "export.rs")
routes_core_rs = read(ROOT / "crates" / "server" / "src" / "infra" / "http" / "routes_core.rs")
cli_rs = read(ROOT / "crates" / "cli" / "src" / "main.rs")
headless_test = read(ROOT / "tools" / "test_headless.py")
ok("PR 工程 XML 可勾选导出轨道：内核过滤、API/MCP/CLI 与导出弹窗一致",
   all(x in export_rs for x in ("pub const PREMIERE_TRACK_KEYS", "pub struct PremiereTracks",
                                "pub fn from_keys(keys: &[String])", "pub fn export_premiere_xml_with_tracks(",
                                '"bg", "am", "ams", "bb", "bb_tx", "bgm", "se", "voice"',
                                "if tracks.bg {", "if tracks.am {", "if tracks.ams {",
                                "if tracks.bb || tracks.bb_tx {", "if tracks.bb && has_image {",
                                "if tracks.bb_tx {", "if tracks.bgm {", "if tracks.se {",
                                "if tracks.voice {", "let all_video_selected =",
                                "premiere_xml_track_selection_filters_groups"))
   and all(x in routes_core_rs for x in ('req.get("tracks")', "PremiereTracks::from_keys(&keys)",
                                         "export_premiere_xml_with_tracks(", '"E_TRACKS"'))
   and all(x in mcp_rs for x in ('"tracks":{"type":"array"', "PremiereTracks::from_keys(&keys)",
                                 "export_premiere_xml_with_tracks("))
   and all(x in cli_rs for x in ('"--tracks"', 'flag("--tracks")', 'args["tracks"] = json!(list)'))
   and all(x in core for x in ("Array.isArray(tracks)?{tracks}:{}", "exportDoc(doc,format,compat,forceSplitClip,tracks)"))
   and all(x in dialogs for x in ('data-exp-track="bg"', 'data-exp-track="am"', 'data-exp-track="ams"',
                                  'data-exp-track="bb"', 'data-exp-track="bb_tx"', 'data-exp-track="bgm"',
                                  'data-exp-track="se"', 'data-exp-track="voice"',
                                  'data-exp-track-act="all"', 'data-exp-track-act="none"',
                                  "const selectedTracks = fmt === 'xml'", "至少要勾选一条要导出的轨道",
                                  "format === 'xml' ? selectedTracks : undefined"))
   and "test_xml_track_selection" in test_fixes
   and "PR 工程 XML 轨道选择" in test_fixes
   and "tool(98,'export',format='xml',tracks=['bg'])" in headless_test
   and "tool(99,'export',format='xml',tracks=[])" in headless_test)

# ---- 契约 23：完整多集工程 .emprojects（旧 .rgpj 保存为一个完整工程，不覆盖原稿） ----
routes_perf_rs = read(ROOT / "crates" / "server" / "src" / "infra" / "http" / "routes_perf.rs")
ok("完整多集 .emprojects：全剧集 docs/episodes 封套、旧 .rgpj 只读另存、本地重开可切集",
   all(x in server_lib for x in ("struct ProjectBundle", "fn parse_project_bundle",
                                 "fn emproject_bundle_bytes", "fn save_project_bundle",
                                 "fn load_project_bundle", "fn update_project_bundle_episodes",
                                 "fn write_emproject_atomic", '"docs": norm_docs', '"episodes": order'))
   and all(x in routes_perf_rs for x in ("bundle_mode", '"originPath"', "save_project_bundle(",
                                         "/api/project/episodes", "update_project_bundle_episodes("))
   and all(x in get_rs for x in ("load_project_bundle(&app.projects, &name, wanted_episode.as_deref())",
                                 '"episodes": bundle.episodes', '"bundle": !bundle.docs.is_empty()'))
   and all(x in core for x in ("localBundle: null", "MW.currentEpisode =", "extra.originPath",
                               "S.localBundle=", "projectEpisodes:"))
   and "test_complete_emprojects_bundle" in test_fixes
   and "完整工程 .emprojects" in test_fixes)

# ---- 契约 24：左侧剧本文件右键上移/下移/删除（写回 .rgpj 或本地完整工程） ----
routes_ws_rs = read(ROOT / "crates" / "server" / "src" / "infra" / "http" / "routes_workshop.rs")
ok("剧本文件右键上移/下移/删除：顺序与删除写回 .rgpj/.emprojects，删除当前集自动切换",
   all(x in echo_normal_js for x in ("function openEpisodeMenu", "上移", "下移", "删除",
                                     "function moveEpisode", "function deleteEpisode",
                                     "data-script-file", "currentEp()"))
   and all(x in routes_ws_rs for x in ('"/api/rgpj/episodes"', "requested_episode",
                                       "reorder_episodes", "delete_episode", '"E_EPISODE"'))
   and all(x in read(RS / "rgpj.rs") for x in ("pub fn reorder_episodes", "pub fn delete_episode",
                                               "episode_order_extension_and_delete_roundtrip"))
   and "test_episode_script_menu" in test_fixes
   and "剧本文件右键：上移/下移/删除" in test_fixes)

# ---- 契约 25：音效魔术师入口/音频属性下拉、音效库节奏音引用与连续 Tab ----
sound_magic_js = read(JS / "domain" / "sound-magic.js")
sound_studio_js = read(JS / "sound-studio.js")
ok("音效魔术师：音频页入口与属性下拉、音效库素材作节奏音、连续 Tab 补全",
   all(x in echo_normal_js for x in ('data-act="openSoundStudio"', "data-audio-magic",
                                     "openSoundStudioWithAudio", 'data-act="openAudioMagic"'))
   and all(x in sound_magic_js for x in ("function beatAssetName", "function beatNames",
                                         "audioLibrary", "beatNames,beatAssetName",
                                         "const assetName=beatAssetName"))
   and all(x in sound_studio_js for x in ("opts={}", "presetBeat", "M.beatAssetName(opts.beatName)",
                                          "opts.fxName", "M.beatAssetName(beat.name)"))
   and "magic().beatNames ? magic().beatNames()" in read(JS / "domain" / "system-panels.js")
   and all(x in read(JS / "rgl-editor.js") for x in ("case 'sound_beat_value':", "case 'sound_beat_next':",
                                                     "sm?.beatNames ? sm.beatNames()"))
   and "test_sound_magician_audio_library" in test_fixes
   and "音效魔术师：媒体库按钮清理" in test_fixes)

# ---- 契约 26：<特效:震屏=背景> 目标语法 + 只震背景 + 一路 Tab ----
perf_apply_fx = read(RS / "features" / "perf" / "apply_fx.rs")
perf_render_rs = read(RS / "features" / "perf" / "render.rs")
perf_tests_rs = read(RS / "features" / "perf" / "tests.rs")
ok("特效目标语法 <特效:震屏=背景>:力度=16,时长=24：只背景震动、中文互译、连续 Tab",
   all(x in read(RS / "syntax.rs") for x in ("re_fx_scoped", "target=", 'name: "fx"'))
   and all(x in perf_render_rs for x in ("fn split_perf_line", "target=", "split_perf_line(t)"))
   and all(x in perf_apply_fx for x in ("background_only", 'extra.insert("target".into(), "background".into())'))
   and all(x in stage_js for x in ("bgOnlyShake", "bgShake", "bgCamera", "screenMatrix.translate(bgShake.dx"))
   and all(x in read(JS / "command-zh.js") for x in ("fxTargets", "tag==='fx'", "forcedKind"))
   and all(x in read(JS / "rgl-editor.js") for x in ("特效（可选目标）", "case 'fx_kind':", "case 'fx_target':",
                                                     "case 'fx_param':", "case 'fx_value':", "case 'fx_next':",
                                                     "只震背景"))
   and "fx_scoped_target_only_affects_background_flag" in perf_tests_rs
   and "test_fx_target_and_tab" in test_fixes)

print(f"\n{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
