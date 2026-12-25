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


_BUNDLES = {
    "frontend/js/stage.js": "frontend/js/features/stage",
    "frontend/js/echo-normal.js": "frontend/js/features/echo-normal",
    "frontend/js/timeline.js": "frontend/js/features/timeline",
    "frontend/js/dialogs.js": "frontend/js/features/dialogs",
    "frontend/js/rgl-editor.js": "frontend/js/features/editor",
    "frontend/js/avg-studio.js": "frontend/js/features/avg-studio",
    "frontend/js/perf-stage.js": "frontend/js/features/perf",
    "frontend/js/panels.js": "frontend/js/features/library",
    "frontend/js/composer.js": "frontend/js/features/composer",
    "crates/kernel/src/export.rs": "crates/kernel/src/features/export",
    "crates/kernel/src/interactive.rs": "crates/kernel/src/features/interactive",
    "crates/kernel/src/timeline.rs": "crates/kernel/src/features/timeline",
    "crates/kernel/src/rgpj.rs": "crates/kernel/src/features/rgpj",
    "crates/kernel/src/boardcast.rs": "crates/kernel/src/features/boardcast",
    "crates/kernel/src/echo_log.rs": "crates/kernel/src/features/echo_log",
    "crates/kernel/src/syntax.rs": "crates/kernel/src/features/syntax",
    "crates/kernel/src/snippets.rs": "crates/kernel/src/features/snippets",
    "crates/kernel/src/importer.rs": "crates/kernel/src/features/importer",
    "crates/kernel/src/rig_spine.rs": "crates/kernel/src/features/rig_spine",
    "frontend/js/live2d-portrait.js": "frontend/js/features/live2d",
    "crates/kernel/src/features/perf/catalog_build.rs": "crates/kernel/src/features/perf/catalog_build",
    "crates/kernel/src/features/perf/show.rs": "crates/kernel/src/features/perf/show",
    "crates/kernel/src/features/perf/apply.rs": "crates/kernel/src/features/perf/apply",
    "crates/server/src/lib.rs": "crates/server/src",
}


def _raw(p):
    return p.read_text(encoding="utf-8", errors="replace")


def read(p):
    p = Path(p)
    text = _raw(p)
    try:
        key = p.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return text
    folder = _BUNDLES.get(key)
    if not folder:
        return text
    base = ROOT / folder
    if not base.is_dir():
        return text
    files = sorted(m for m in base.rglob("*.rs" if key.endswith(".rs") else "*.js") if m.is_file())
    for m in files:
        text += "\n/* ==== refactored module: " + m.relative_to(ROOT).as_posix() + " ==== */\n" + _raw(m)
    return text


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
   "E_CHAR_MAX" in read(RS / "syntax.rs")
   and "out.len() > MAX_DYNAMIC_CHARACTERS" in read(RS / "syntax.rs"))
ok("Premiere XML 视频轨按扩展 zorder 发轨（Am1–10 / AmS1–8 / BbS1–8）",
   "effective_zorder(&project.config.zorder)" in read(RS / "export.rs")
   and "am_tracks" in read(RS / "export.rs")
   and "ams_tracks" in read(RS / "export.rs")
   and "bbs_tracks" in read(RS / "export.rs"))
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
   and ("menuItem('填充画布大小', 'fitCover'" in echo or 'data-act="fitCover"' in echo)
   and ("menuItem('恢复适配前位置', 'fitRestore'" in echo or 'data-act="fitRestore"' in echo)
   and 'data-act="${esc(it.act)}"' in dialogs  # showContext 把 act 写到 data-act，供菜单定位/回归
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
ok("互动指令归一化语法 <interactive:子命令>:（旧 <interactive>:mode=... 已移除）",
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

# ---- 契约 14：预览从任意句/跳转开始，BGM 按时间轴对齐且复用同一 <audio>，存在 fade 指令时交叉淡化 ----
ok("预览不把 BGM 从头重播：按全局 BGM 计划对齐偏移、循环取模、同址复用 <audio>、fade 指令下交叉淡化",
   all(x in stage_js for x in ("function bgmPlanFor(", "function syncBgmLayers(", "function seekBgm(",
                               "StageDomain.bgmPlan", "StageDomain.bgmTrackGain",
                               "seconds % d", "bgmSrc === url", "releaseBgm()", "syncBgmLayers(S.time)"))
   and "audio = new Audio(url)" in stage_js
   and all(x in read(JS / "domain" / "stage-math.js") for x in ("function bgmRunsFromTimeline(", "ev.kind === 'bgm'",
                                                                "function bgmPlan(", "function bgmTrackGain("))
   and "test_bgm_preview_alignment" in read(ROOT / "tools" / "test_editor_fixes.py")
   and "test_bgm_global_crossfade_preview" in read(ROOT / "tools" / "test_editor_fixes.py"))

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
emproj_v3 = read(ROOT / "crates" / "server" / "src" / "emproject_v3.rs")
ok("本机工程单文件 .emprojects：v3 魔数+CRC32+gzip 容器、便携清单、有界头部快读与 v2/v1 兼容",
   all(x in server_lib for x in ('const EMPROJECT_EXT: &str = "emprojects";', "fn emproject_path(",
                                 "fn project_source_path(", "fn emproject_bytes(", "fn parse_project_text(",
                                 "const EMPROJECT_MAGIC: &[u8] = emproject_v3::MAGIC_V3;",
                                 "fn emproject_shared(", "fn encode_emproject_container(",
                                 "fn decode_emproject_container(", "fn emproject_header(",
                                 '"format": "emprojects"', '"version": 3', '"encoding": "gzip"',
                                 '"assetManifest": manifest', "fn create_project(",
                                 "emprojects_save_load_list_delete_and_legacy_fallback"))
   and all(x in emproj_v3 for x in ('b"EMPROJ3\\n"', 'b"EMPROJ2\\n"', "fn crc32(", "fn encode_v3(",
                                    "fn decode_container(", "fn read_header_file(",
                                    "fn fast_fingerprint(", "fn build_asset_manifest<",
                                    "fn auto_resolve_bundle(", "MAX_UNCOMPRESSED_BYTES"))
   and 'flate2 = { version = "1", default-features = false, features = ["rust_backend"] }' in read(ROOT / "crates" / "server" / "Cargo.toml")
   and "flate2" in read(ROOT / "Cargo.lock")
   and all(x in routes_perf_js for x in ("let from_origin = origin_root.as_ref() == Some(&root);",
                                          "let in_projects = projects_root.as_ref() == Some(&root);",
                                          "if before_root.as_ref() != Some(&root) && !from_origin && !in_projects {"))
   and 'emproject_path(&app.projects, name)' in routes_perf_js
   and "format!(\"删除旧版工程目录失败" in routes_perf_js
   and "project_source_path(&app.projects, &name)" in get_rs
   and 'json!({"path":create_project(&app.projects, name, &copy)?})' in mcp_rs
   and "旧版文件夹工程" in read(ROOT / "tools" / "test_editor_fixes.py")
   and "test_emprojects_save" in read(ROOT / "tools" / "test_editor_fixes.py")
   and "def read_emproject(path):" in read(ROOT / "tools" / "test_editor_fixes.py")
   and "test_emprojects_shared_assets_and_compression" in read(ROOT / "tools" / "test_editor_fixes.py")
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
   and all(x in avg_studio_js for x in ('id="avgPreviewPlay"', 'data-avg-act="preview"', "function startPreviewPlayback(rangeOverride = null)",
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
                                         "export_premiere_xml_with_tracks_and_assets(", '"E_TRACKS"'))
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
ok("完整多集 .emprojects v3：全剧共享 project 区 + 每集 rgl/overrides + assetManifest 便携清单 + CRC32/gzip 容器",
   all(x in server_lib for x in ("struct ProjectBundle", "fn parse_project_bundle",
                                 "fn emproject_bundle_bytes", "fn save_project_bundle",
                                 "fn load_project_bundle", "fn update_project_bundle_episodes",
                                 "fn write_emproject_atomic", "fn v2_episode_doc",
                                 '"project": emproject_shared(&normalized)', '"docs": Value::Object(ep_docs)',
                                 'json!({ "rgl": d.rgl, "overrides": d.overrides })', '"episodes": order',
                                 '"encoding": "gzip"', '"assetManifest": manifest', '"portable": true'))
   and all(x in server_lib for x in ('"hasScript": has_script', '"episodeCount": order.len()'))
   and all(x in routes_perf_rs for x in ("bundle_mode", '"originPath"', "save_project_bundle_with_manifest(",
                                         "/api/project/episodes", "update_project_bundle_episodes("))
   and all(x in get_rs for x in ("load_project_bundle(&app.projects, &name, wanted_episode.as_deref())",
                                 '"episodes": bundle.episodes', '"bundle": !bundle.docs.is_empty()'))
   and all(x in core for x in ("localBundle: null", "MW.currentEpisode =", "extra.originPath",
                               "S.localBundle=", "projectEpisodes:"))
   and all(x in server_lib for x in ("emproject_v3_crc32_corruption_v2_compat_and_zip_bomb_guard",
                                     "emproject_v3_portable_auto_relink_across_tiers_and_fingerprint",
                                     "emproject_v3_disambiguates_duplicate_basename_and_large_fingerprint"))
   and "test_complete_emprojects_bundle" in test_fixes
   and "test_emprojects_shared_assets_and_compression" in test_fixes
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

# ---- 契约 26：统一特效动作语法 + 元组参数 + 一路 Tab（旧标签/裸元组已移除） ----
perf_apply_fx = read(RS / "features" / "perf" / "apply_fx.rs")
perf_render_rs = read(RS / "features" / "perf" / "render.rs")
perf_show_rs = read(RS / "features" / "perf" / "show.rs")
perf_tests_rs = read(RS / "features" / "perf" / "tests.rs")
show_syntax_js = read(JS / "domain" / "show-syntax.js")
ok("统一特效动作 <特效:动作=目标>:时间=(开始,结束),参数=(范围)：严格命名语法、中文互译、一路 Tab 与主值补间",
   all(x in read(RS / "syntax.rs") for x in ("re_show", "expand_show", "parse_at_checked", "composition"))
   and "re_fx_scoped" not in read(RS / "syntax.rs")
   and all(x in perf_show_rs for x in ("pub fn expand_show", "pub fn expand_show_line", "split_top", "parse_tuple", "fn primary", "fx.shake", "is_time_key", "apply_time_tuple", "apply_numeric_tuple", "fn synthetic", "weather.rain", "prop.show", "pub fn render_show"))
   and all(x in perf_render_rs for x in ("fn split_perf_line", "expand_show_line", "target=", "strip_suffix(\"To\")"))
   and all(x in perf_apply_fx for x in ("background_only", 'extra.insert("target".into(), "background".into())'))
   and all(x in stage_js for x in ("function interpCue", "endsWith('To')", "bgOnlyShake", "bgShake", "screenMatrix.translate(bgShake.dx, bgShake.dy)"))
   and all(x in show_syntax_js for x in ("parseBody", "bodyState", "parseInternalLine", "displayName", "internalLine", "splitTop"))
   and all(x in read(JS / "command-zh.js") for x in ("showInternalLine", "showDisplayLine", "MW.ShowSyntax", "composeShow", "composeRead"))
   and all(x in rgl_editor for x in ("'特效', '<fx:'", "case 'fx_kind':", "case 'show_target':", "case 'show_time':",
                                         "case 'show_value':", "case 'show_extra':", "case 'show_extra_value':", "只震背景"))
   and index_html.index("domain/show-syntax.js") < index_html.index("command-zh.js")
   and "fx_scoped_target_only_affects_background_flag" in perf_tests_rs
   and "unified_show_syntax_expands_to_legacy_actions" in perf_tests_rs
   and "old_show_tags_are_rejected_but_internal_body_parser_works" in perf_tests_rs
   and "test_fx_target_and_tab" in test_fixes)

# ---- 契约 27：AVG/专业共享卡片、统一右键与 AVG 交互 ----
shared_card_js = read(JS / "shared" / "script-card.js")
feedback_css = read(ROOT / "frontend" / "css" / "components" / "feedback.css")
echo_normal_css = read(ROOT / "frontend" / "css" / "components" / "echo-normal.css")
char_ops_js = read(JS / "features" / "echo-normal" / "char-ops.js")
ok("AVG 与专业模式共用 MW.ScriptCard（leadHTML/bodyHTML/inlineEdit/menuItems）",
   all(x in shared_card_js for x in ("function leadHTML(m) {", "function bodyHTML(m, opts) {",
                                      "function inlineEdit(el, opts) {", "function menuItems(ctx) {",
                                      "leadHTML,", "bodyHTML,", "inlineEdit,", "menuItems,"))
   and all(x in avg_js for x in ("MW.ScriptCard.leadHTML(b.model || b)",
                                  "MW.ScriptCard.bodyHTML(b.model || b",
                                  "MW.ScriptCard.inlineEdit(el, {",
                                  "MW.ScriptCard.menuItems({"))
   and all(x in editor_js for x in ("MW.ScriptCard.leadHTML(m)",
                                     "MW.ScriptCard.bodyHTML(m, { cls: 'srow-text' })",
                                     "MW.ScriptCard.inlineEdit(el, {",
                                     "MW.ScriptCard.menuItems({"))
   and index_html.index("js/shared/script-card.js") < index_html.index("js/editor.js")
   and index_html.index("js/shared/script-card.js") < index_html.index("js/avg-studio.js"))
ok("AVG 卡片改用统一 MW.showContext（去掉旧 #avgMenu/showMenu 自定义菜单）",
   "avgMenu" not in avg_js and "showMenu" not in avg_js
   and all(x in avg_js for x in ("MW.ScriptCard.menuItems({", "MW.showContext(x, y, items);"))
   and '<div id="ctxRoot"></div>' in index_html
   and "const root = $('#ctxRoot');" in dialogs
   and 'class="ctx-menu"' in dialogs and ".ctx-menu {" in feedback_css)
avg_ch_sel = avg_css.split('body[data-mode="avg"] #avgTree .avg-ch.selected {')[1].split('}')[0]
avg_item_sel = avg_css.split('body[data-mode="avg"] #avgTree .avg-item.selected {')[1].split('}')[0]
ok("AVG 右树选中章节 .avg-ch.selected 用中性底色，与片段/页签强调色区分",
   "剧本/章节组头用中性选中底" in avg_css
   and "background: var(--selected);" in avg_ch_sel
   and "color: var(--fg-1);" in avg_ch_sel
   and "background: var(--accent-soft);" in avg_item_sel)
avg_follow_body = avg_js.split("function avgFollowReady()")[1].split("function followBtnHTML()")[0]
ok("AVG 跟随播放不被输入焦点拦截（avgFollowReady 不再检查 isTypingInAvg）",
   "也照常跟随" in avg_js
   and "return S.mode==='avg' && followEnabled() && MW.S.playing && !A.debug && !A.perfFullscreen &&" in avg_follow_body
   and "isTypingInAvg" not in avg_follow_body)
ok("AVG 双击已选卡片取消选中，多选/选中卡片试播从选中卡开始",
   all(x in avg_js for x in ("// 已选中的卡片再次双击（未双击进入编辑）：取消选中。",
                              "const wasSelected = !!lastSelectWasSelected && lastSelectWasSelected.id === b.id",
                              "if (wasSelected) {",
                              "A.selected = A.selected.filter((x) => x !== b.id);",
                              "function selectedSegmentRange() {",
                              "function selectionStartRange(base) {",
                              "const range = rangeOverride ? base : selectionStartRange(base);",
                              "function playSelected() {",
                              "const range = selectedSegmentRange();",
                              "previewPlay: () => playSelected(),",
                              "预览播放所选 ${sel.length} 张"))
   and 'data-avg-act="play-selected"' in avg_js
   and "test_avg_shared_cards_and_interactions" in test_fixes)

# ---- 契约 28：顶栏工程名 + 普通模式音频页/角色差分页对齐回声工坊 ----
chip_html = index_html[index_html.index('<button class="project-chip" id="projectChip"'):]
chip_html = chip_html[:chip_html.index('</button>') + len('</button>')]
ok("顶栏 #projectChip 只显示剧本名（去掉 .fmt）",
   'class="fmt"' not in chip_html
   and '<span class="name" id="projectName">' in chip_html
   and "$('#projectName').textContent = S.doc.meta.name;" in main_js)
audio_footer = echo_normal_js.split("if (t.type === 'Audio') {")[1].split("const list = NEW_BUTTONS[t.type]")[0]
echo_audio_filter = "音频文件 (*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b)"
ok("普通模式音频页：底部音效/背景音乐/音效魔术师三入口，用途下拉默认不定义且每素材独立",
   "function audioMagicFor(name) {" in echo_normal_js
   and "const map = S.audioMagic && !('mode' in S.audioMagic) ? S.audioMagic : (S.audioMagic = {});" in echo_normal_js
   and "if (!name) return { mode: 'none', fx: '机器人' };" in echo_normal_js
   and "if (!map[name] || typeof map[name] !== 'object') map[name] = { mode: 'none', fx: '机器人' };" in echo_normal_js
   and all(x in echo_normal_js for x in ("Audio: [{ t: 'Audio', n: '音效' }, { t: 'BGM', n: '背景音乐' }],",
                                          'data-audio-magic="mode"',
                                          '>不定义</option>', '>定义为节奏音</option>', '>作为音效魔术</option>',
                                          "am[sel.dataset.audioMagic] = sel.value;",
                                          "const am = audioMagicFor(m?.name || '');"))
   and all(x in audio_footer for x in ("NEW_BUTTONS.Audio", 'data-newmedia="${v.t}"',
                                        'data-act="openSoundStudio"', "音效魔术师"))
   and echo_normal_js.count(echo_audio_filter) >= 2
   and "test_sound_magician_audio_library" in test_fixes)
char_footer = echo_normal_js.split("if (t.kind === 'char') {")[1].split("// 音频页底部")[0]
ok("普通模式角色差分页对齐回声工坊：列表式卡片/绿色标题条/角色媒体语音自定义分组/自定义列/底部仅【角色差分】",
   all(x in echo_normal_js for x in ('<div class="en-grid en-grid-diffs">',
                                     '<button class="en-card en-diff-card ${sel}" data-diffcard="${i}"',
                                     '<div class="en-diff-thumb">', '<div class="en-diff-main">',
                                     '<div class="head en-card-head en-diff-head">',
                                     "${group('角色', [", "${group('媒体', [", "${group('语音', [",
                                     "${group('自定义', custom.map(",
                                     "const r = addCustomColumn(v);", "const r = deleteCustomColumn(key);"))
   and all(x in echo_normal_css for x in ('body[data-mode="normal"] #echoNormal .en-grid-diffs {',
                                           "flex-direction: column;",
                                           "grid-template-columns: 92px minmax(0, 1fr);",
                                           'body[data-mode="normal"] #echoNormal .en-diff-thumb {',
                                           'body[data-mode="normal"] #echoNormal .en-diff-main {',
                                           'body[data-mode="normal"] #echoNormal .en-diff-card .en-diff-head {',
                                           "background: var(--kind-logic);",
                                           ".en-actions.en-newbar.en-diffbar { padding: 0; gap: 0; flex-wrap: nowrap; }",
                                           ".en-actions.en-newbar.en-diffbar button.variant { flex: 1 1 100%; width: 100%; border-radius: 0; }"))
   and all(x in char_ops_js for x in ("function addCustomColumn(colname) {",
                                      "function deleteCustomColumn(colname) {",
                                      "const STD_COLS = ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'];",
                                      "if (STD_COLS.includes(name)) return { ok: false, error: '固定列不能删除' };",
                                      "addCustomColumn, deleteCustomColumn"))
   and char_footer.count("<button") == 1 and "en-diffbar" in char_footer and "角色差分" in char_footer
   and "test_normal_char_page_echo_alignment" in test_fixes)
diff_menu_js = echo_normal_js.split("function openDiffMenu")[1].split("function newEpisode")[0]
ok("角色差分右键对齐回声工坊：全选/删除/复制/粘贴（上方）/粘贴属性/保存/排序，default 不可删、粘贴 _cp；直接选文件",
   all(x in diff_menu_js for x in ("label: '全选'", "label: '删除'", "label: '复制'", "label: '粘贴'",
                                    "label: '粘贴（上方）'", "label: '粘贴属性'", "label: '保存'", "label: '排序'",
                                    "sortDiffs(name, 'name')", "sortDiffs(name, 'Animation')",
                                    "sortDiffs(name, 'Bubble')", "sortDiffs(name, 'Voice')",
                                    "pasteDiffRows(name, diff, true)", "pasteDiffRows(name, diff, false)"))
   and all(x in echo_normal_js for x in ("if (diffs.includes('default')) {",
                                          "MW.toast('无法删除default差分！', 'warn');",
                                          "diffs = diffs.filter((d) => d !== 'default');",
                                          "while (used.has(sub)) sub = `${sub}_cp`;",
                                          "function filePickerSpec(ty, key) {",
                                          "async function pickNativePath(spec, initialDir = '') {",
                                          "async function pickPathFor(key) {",
                                          "const spec = filePickerSpec(type, meta.editor === 'Text' ? 'fontfile' : 'filepath');",
                                          "void pickPathFor(a.slice(9));",
                                          "try { picked = await pickNativePath(filePickerSpec('Animation', 'filepath'), portraitOf(t.name, d) || ''); }")))

# ---- 契约 29：音频格式扩展统一覆盖 11 种格式（前端/宿主/服务/内核/找回/打包/出片） ----
tauri_main_rs = read(ROOT / "src-tauri" / "src" / "main.rs")
video_store_rs = read(ROOT / "crates" / "server" / "src" / "video_store.rs")
relink_rs = read(ROOT / "crates" / "server" / "src" / "relink.rs")
package_rs = read(ROOT / "crates" / "server" / "src" / "package.rs")
AUDIO_EXTS = ("mp3", "wav", "flac", "ogg", "m4a", "m4b", "aac", "opus", "wma", "aiff", "aif")
audio_missing = []
def check_audio(label, cond):
    if not cond:
        audio_missing.append(label)
check_audio("frontend/js/echo-normal.js",
            all(f"*.{e}" in echo_normal_js for e in AUDIO_EXTS)
            and ".wav,.ogg,.mp3,.m4a,.flac,.aac,.opus,.wma,.aiff,.aif,.m4b" in echo_normal_js)
check_audio("frontend/js/core.js",
            "wav|mp3|ogg|m4a|flac|aac|opus|wma|aiff|aif|m4b" in core)
check_audio("src-tauri/src/main.rs",
            all(f'"{e}"' in tauri_main_rs for e in AUDIO_EXTS)
            and '"audio" => b.add_filter(' in tauri_main_rs)
video_import_block = video_store_rs.split("pub(super) fn is_import")[1].split("fn media_signature")[0]
video_sig_block = video_store_rs.split("fn media_signature")[1].split("pub(super) fn upload")[0]
check_audio("crates/server/src/video_store.rs",
            all(f'"{e}"' in video_import_block for e in AUDIO_EXTS)
            and all(f'"{e}"' in video_sig_block for e in AUDIO_EXTS))
lib_file_mime_block = server_lib.split("fn file_mime(path: &Path)")[1].split("fn serve_asset_stream")[0]
lib_serve_file_block = server_lib.split("fn serve_file(path: &Path)")[1].split("fn canonical")[0]
check_audio("crates/server/src/lib.rs",
            all(f'"{e}"' in lib_file_mime_block for e in AUDIO_EXTS)
            and all(f'"{e}"' in lib_serve_file_block for e in AUDIO_EXTS))
check_audio("crates/kernel/src/timeline.rs",
            all(f'ends_with(".{e}")' in timeline for e in AUDIO_EXTS))
relink_kind_block = relink_rs.split("fn file_kind")[1].split("fn usable")[0]
check_audio("crates/server/src/relink.rs",
            all(f'"{e}"' in relink_kind_block for e in AUDIO_EXTS))
package_like_block = package_rs.split("fn file_like")[1].split("// 同一份依赖遍历")[0]
package_key_block = package_rs.split("fn portable_key")[1].split("let stem")[0]
check_audio("crates/server/src/package.rs",
            all(f'"{e}"' in package_like_block for e in AUDIO_EXTS)
            and all(f'"{e}"' in package_key_block for e in AUDIO_EXTS))
movie_asset_block = server_movie.split('if uri.starts_with(&format!("/api/asset?key={secret}&path=")) {')[1].split('return serve_asset_stream')[0]
check_audio("crates/server/src/movie.rs",
            all(f'"{e}"' in movie_asset_block for e in AUDIO_EXTS))
ok("音频格式扩展覆盖 mp3/wav/flac/ogg/m4a/m4b/aac/opus/wma/aiff/aif（前端/宿主/服务/内核/找回/打包/出片）",
   not audio_missing, str(audio_missing))

# ---- 契约 30：.rgpj 保存后切集保存修复（origin/projects 放行 + linked_copy_at + asset_target_with + media_roots） ----
ok("打开 .rgpj 保存到 projects 后切集保存：origin/projects 来源放行并按原稿目录 linked_copy_at 重链，素材找回用 media_roots",
   all(x in routes_perf_rs for x in ("// 原 .rgpj 所在目录：相对素材仍以它为基准重链，不依赖当前 current_root。",
                                      "let from_origin = origin_root.as_ref() == Some(&root);",
                                      "let in_projects = projects_root.as_ref() == Some(&root);",
                                      "if before_root.as_ref() != Some(&root) && !from_origin && !in_projects {",
                                      "relink::linked_copy_at(app, &doc, Some(&base))",
                                      "relink::linked_copy_at(app, &imp.doc, Some(base))"))
   and all(x in relink_rs for x in ("pub(super) fn linked_copy_at(",
                                     "linked_copy_at(app, doc, root.as_deref())",
                                     "let Ok(path) = asset_target_with(app, root, raw) else {"))
   and all(x in server_lib for x in ("pub(crate) fn asset_target_with(",
                                      "forced_root: Option<&Path>,",
                                      "let root = match forced_root {",
                                      "asset_target_with(app, None, raw)"))
   and "if !media_roots(app).contains(&parent) {" in routes_core_rs.split('"/api/movie" =>')[0]
   and "// 打开 .rgpj 后保存为 projects/.emprojects，切集读取会把 current_root 指到" in routes_core_rs
   and "test_emprojects_save_after_episode_switch" in test_fixes)

# ---- 契约 31：声音指令英文原生语法 + 五语言映射 + 未闭合 Tab 补全 + 参数释义 ----
sound_syntax_js = read(JS / "domain" / "sound-syntax.js")
command_zh_js = read(JS / "command-zh.js")
command_langs_js = read(JS / "domain" / "command-languages.js")
rgl_editor_js = read(JS / "rgl-editor.js")
system_panels_js = read(JS / "domain" / "system-panels.js")
syntax_rs = read(RS / "syntax.rs")
index_html = read(ROOT / "frontend" / "index.html")
movie_html = read(ROOT / "frontend" / "movie.html")
test_cmd_zh = read(ROOT / "tools" / "test_command_zh.mjs")
mapping_doc = read(ROOT / "docs" / "指令语言映射表.md")
ok("声音指令：英文原生语法 + 简中/繁中/日/韩五语言互译 + 内核解析 + 未闭合标签 Tab 补全与释义",
   all(x in sound_syntax_js for x in ("MW.SoundSyntax", "translateDirectiveLine", "translateInlineTags",
                                      "translateRaw", "toChineseScript", "translateStandaloneTag",
                                      "soundmagic", "soundpreset", "every", "first", "mode", "replace", "overlay", "keep"))
   and index_html.index("domain/sound-syntax.js") < index_html.index("command-zh.js")
   and index_html.index("domain/sound-syntax.js") < index_html.index("domain/sound-magic.js")
   and movie_html.index("domain/sound-syntax.js") < movie_html.index("domain/sound-magic.js")
   and all(x in command_zh_js for x in ("MW.SoundSyntax", "translateDirectiveLine", "translateInlineTags", "translateRaw"))
   and all(x in sound_magic_js for x in ("normLine", "normScript", "toChineseLine", "toChineseScript"))
   and all(x in command_langs_js for x in ("'音效魔术':", "'节奏音':", "'音效预设':", "'每几轮播放一次节奏音':", "'从第几句开始':", "'替换':", "'叠加':", "'空白':"))
   and all(x in syntax_rs for x in ("soundmagic|beat", "(?i:soundmagic)", "(?i:beat)", "english_sound_headers_keep_dialogue_and_line_numbers"))
   and all(x in rgl_editor_js for x in ("const soundTag =", "close: true", "case 'sound_fx_next':", "case 'sound_fx_value':",
                                        "每几轮播放一次节奏音=几句一轮", "从第几句开始=每轮第几句响", "替换=只播节奏并静音原录音",
                                        "保留原录音，只给没录音的句子补节奏"))
   and all(x in system_panels_js for x in ("global", "soundmagic", "只播节奏，原录音静音"))
   and all(x in sound_studio_js for x in ("遇到原录音时", "从第", "句起先响", "空白：保留原录音"))
   and all(x in test_cmd_zh for x in ("英文原生语法", "声音指令映射", "<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>", "節奏音"))
   and "test_sound_syntax_multilang_and_tab" in test_fixes
   and "447 条词条" in mapping_doc and "声音指令（音效魔术 / 节奏音 / 音效预设）" in mapping_doc)

# ---- 契约 32：全量指令审计补漏（内置声音名、互动别名/席位制、参数化方法、扩展标签补全、视频字段） ----
perf_catalog_rs = read(RS / "features" / "perf" / "catalog_build.rs")
perf_parse_rs = read(RS / "features" / "perf" / "parse.rs")
perf_tests_rs = read(RS / "features" / "perf" / "tests.rs")
ok("指令审计补漏：内置声音名五语言别名 + 互动别名/席位制 + 参数化方法与气泡 + 扩展标签补全 + 视频字段",
   all(x in sound_syntax_js for x in ("BUILTIN_PRESETS", "BUILTIN_BEATS", "BUILTIN_COMBOS", "matchBuiltin", "robot", "forest"))
   and all(x in command_zh_js for x in ("flip:'翻转'", "exit:'退场'", "normal:'普通'", "seat_system:'同场席位制'",
                                        "function paramMethodWord", "DG", "shake", "tag==='bubble'", "同场席位制"))
   and all(x in command_langs_js for x in ("'否':", "'故障':", "'素材入点（秒）':", "'同场席位制':"))
   and all(x in rgl_editor_js for x in ("['十人交替', 'turn10']", "case 'ext_kind':", "case 'ext_param':",
                                        "case 'ext_value':", "case 'ext_next':", "commentSound", "inlineSound",
                                        "case 'set_mode':", "case 'set_seat':", "# 节奏音:", "case 'show_time':", "case 'show_extra':"))
   and 'if tag == "video" && kind != "stop" && !id.ends_with(".stop") {' in perf_catalog_rs
   and 'perf.params.entry("src".into()).or_insert(src);' in perf_parse_rs
   and "video_play_catalog_has_superkey_and_in_fields" in perf_tests_rs
   and "447 条词条" in mapping_doc)

# ---- 契约 33：专业模式定位剧本修复 + 时间轴右键定位剧本 + 音效片段拖动改时间 ----
# 2026-12-21 起「定位剧本位置」改为直接落到源码并高亮整句：专业模式切「源码」页签，AVG 切自己的「源码」视图，
# 都不再跳到专业卡片视图；卡片列表的滚动位置在切走 / 切回时保留。
main_js = read(JS / "main.js")
editor_js = read(JS / "editor.js")
timeline_js = read(JS / "timeline.js")
script_card_js = read(JS / "shared" / "script-card.js")
avg_studio_js = read(JS / "avg-studio.js")
ok("专业模式：定位剧本位置落到源码并高亮整句 + 时间轴右键定位剧本位置 + 音效片段可拖动改延迟/跨句",
   all(x in main_js for x in ("const want = !!collapsed;", "dockCollapsed === want && dock.classList.contains('collapsed') === want"))
   and all(x in editor_js for x in ("const dockEl = document.getElementById('scriptDock');", "MW.locateScriptLine = locateScriptLine",
                                    "locateMark = MW.ScriptCard.sentenceRange(target);", "if (MW.S.ui.dock !== 'code') setMode('code');",
                                    "function paintLocateBand()", "if (mode === 'script') locateMark = null;"))
   and all(x in script_card_js for x in ("function sentenceRange(line)", "sentenceRange,", "const SENTENCE_PREFIX ="))
   and all(x in avg_studio_js for x in ("function locateSource(line)", "A.view = 'text';", "handleKey, handleEsc, locateSource,"))
   and all(x in timeline_js for x in ("label: '定位剧本位置'", "const sfxDrag = !trim && sfxToken != null", "kind: trim ? 'trim' : (sfxDrag ? 'sfx' : 'clip')",
                                      "function soundBoxes(", "function updateSoundBoxDelay(", "function appendSoundBox(", "function dialogSegmentAtFrame(",
                                      "data-sfx=\"${boxIdx}\"", "sfxTargetLine", "dragging.clip.style.transform = `translateX(${(placed - origAbs) * ppf}px)`"))
   and "test_pro_timeline_sfx_drag_and_locate" in test_fixes)

# ---- 契约 34：schemaVersion 2 稳定编号（模板 / 图层 / 关键帧）+ controls/regions 持久化 ----
scene_js = read(JS / "scene-engine.js")
composer_js = read(JS / "composer.js")
rules_rs = read(RS / "rules.rs")
ok("schemaVersion 2：docId / 图层 uid / 关键帧 kid 稳定编号 + 旧 v1 升级 + 复制重编号 + controls/regions",
   all(x in rules_rs for x in ('const DOC: &[&str] = &["版本", "schemaVersion", "docId", "帧率", "图层", "自由叠放", "剧情标记", "阵容", "controls", "regions"]',
                               '"uid",', '"关键帧编号",', "let version = 2;", 'data.insert("schemaVersion".into(), json!(2));',
                               'if let Some(id) = doc["docId"].as_str()', 'o.insert("uid".into(), json!(uid));',
                               'o.insert("关键帧编号".into(), json!(key_ids));', '"kid":kid',
                               'data.insert("controls".into()', 'data.insert("regions".into()'))
   and all(x in scene_js for x in ("const newId=prefix=>", "function seal(doc)", 'doc.docId=newId(\'doc\')',
                                   'l.uid=newId(\'layer\')', 'k.kid=newId(\'key\')',
                                   "kid:newId('key')", "c.uid=newId('layer')", "for(const k of c.keys||[])k.kid=newId('key')",
                                   "const encode=doc=>rule('encode',{doc:seal(doc)})", "const decode=line=>seal(rule('decode',{line}))"))
   and all(x in composer_js for x in ("schemaVersion:2,docId:E.newId('doc')", "uid:E.newId('layer')"))
   and "schemaVersion" in read(ROOT / "tools" / "test_scene_roundtrip.mjs"))

# ---- 契约 35：模板外部控制面板 + 固定/伸缩/循环区域 + 素材槽当前差分/当前常驻对象 ----
ok("模板外部控制面板 + 固定/伸缩/循环区域元数据与时间轴显示 + 素材槽当前差分/当前常驻对象",
   all(x in composer_js for x in ("function templatePanels(l)", "模板外部控制", "固定 / 伸缩 / 循环区域",
                                  "regionKindList", "data-control=", "data-ctl-target=", "ctlAddTarget", "ctlDropTarget",
                                  "data-rgn-start=", "data-rgn-end=", "rgnAdd", "rgnDrop", "cm-region-band",
                                  "current_diff", "当前差分（随情绪切换）", "current_persistent", "当前常驻对象",
                                  "if(kind==='current_diff')", "if(kind==='current_persistent')",
                                  "if(el.hasAttribute('data-control')&&doc)"))
   and all(x in read(ROOT / "frontend" / "css" / "components" / "composer.css") for x in (".cm-template-panels", ".cm-ctl-row", ".cm-rgn-row", ".cm-region-band", ".cm-chip")))

# ---- 契约 36：复杂多标记冲突清单 + 总剪辑台序列/全局片段/派生片段全部可拖动 ----
seq_js = read(JS / "sequences.js")
ok("总剪辑台：多标记冲突清单（重复/逆序/越界/空标记/格式/帧率/轨道）+ 序列/全局/派生片段时间轴自由拖动",
   all(x in seq_js for x in ("function showConflicts(errs=[])", "sqConflicts", "冲突清单",
                              "标记第 ${i+1} 行格式错误", "标记名称须唯一", "未递增", "超出目标长度",
                              "原帧率须在 1 到 240 之间", "请填写大于 0 的目标长度",
                              "showConflicts(conflicts)"))
   and all(x in timeline_js for x in ("data-global-start=", "data-seq-start=", "data-seq-track=",
                                      "kind:'sequence'", "kind:'global'", "移动序列", "移动全局片段",
                                      "data-drag-line=", "previousLineMatching(r.line,/^<background>",
                                      "previousLineMatching(r.line,/^<BGM>", "dragLine", "suppressClipClick",
                                      "if (dragging.kind === 'sequence')", "if (dragging.kind === 'global')",
                                      "clip.hasAttribute('data-global-line')", "clip.hasAttribute('data-sequence')"))
   and "test_pro_sequence_drag_and_conflicts" in test_fixes
   and "test_pro_template_controls_and_slot_bindings" in test_fixes)

# ---- 契约 37：指令菜单收敛 + [角色]Tab 只列已定义声音 + 头部效果补充 + 节奏音参数释义 ----
polish_test = read(ROOT / "tools" / "test_editor_polish.py")
ok("指令菜单：删除注释写法二级项 + 镜头/粒子/幕布/转场/立绘动作/天气/道具并入【特效】+ [角色]Tab 仅已定义声音并可补充切换效果",
   '节奏音（注释写法）' not in rgl_editor_js and '全局变声（注释写法）' not in rgl_editor_js
   and all(x in rgl_editor_js for x in ("case 'fx_kind':", "S.effects()", "选择特效（Tab 自动补", "const order = ['lens', 'flash', 'mood', 'camera', 'particle', 'curtain', 'transition', 'act', 'text', 'video', 'misc']",
                                         "case 'show_target':", "case 'show_time':", "case 'show_value':", "case 'show_extra':"))
   and all(x in rgl_editor_js for x in ("仅本句 · 已定义变声预设", "工程内已定义音效（节奏音）", "mediaNames('audio')",
                                         "m.definitions(root.S.doc?.rgl||'')", "更多切换效果", "右滑入", "左滑入", "黑场推上", "跃入", "旋转进入"))
   and "每几轮播放一次节奏音=几句一轮" in rgl_editor_js
   and "assert not any('注释写法' in t for t in top)" in polish_test
   and "not any(t in ('镜头', '粒子', '幕布', '转场', '立绘动作', '天气', '道具') for t in top)" in polish_test
   and "pub fn load_project_doc_bytes" in server_lib and "load_project_doc_bytes(&bytes, episode)" in read(ROOT / "crates" / "cli" / "src" / "main.rs")
   and "let ctxClosed = false;" in read(JS / "dialogs.js") and "ev.stopPropagation(); closeCtx();" in read(JS / "dialogs.js")
   and "每=几句一轮（周期长度）" not in rgl_editor_js)

# ---- 契约 38：节奏音中文参数名易懂化（英文 every/first 不变，繁日韩映射更新，旧简写兼容） ----
ok("节奏音参数改名：每几轮播放一次节奏音 / 从第几句开始；英文 every/first 不变；繁日韩映射更新；旧 每/首 兼容",
   all(x in sound_syntax_js for x in ("每几轮播放一次节奏音", "从第几句开始", "每幾輪播放一次節奏音", "從第幾句開始",
                                       "何回ごとにリズム音を再生", "何句目から", "몇주기마다리듬음재생", "몇번째문장부터",
                                       "KEY_ALIASES", "en: 'every'", "en: 'first'"))
   and all(x in sound_magic_js for x in ("每几轮播放一次节奏音", "从第几句开始", "opt('每几轮播放一次节奏音','每','every')",
                                          "opt('从第几句开始','首','first')"))
   and all(x in command_langs_js for x in ("'每几轮播放一次节奏音':", "'从第几句开始':"))
   and all(x in system_panels_js for x in ("每几轮播放一次节奏音", "从第几句开始"))
   and all(x in test_cmd_zh for x in ("每几轮播放一次节奏音=3 从第几句开始=3", "每幾輪播放一次節奏音=3 從第幾句開始=3",
                                      "何回ごとにリズム音を再生=3 何句目から=3", "몇주기마다리듬음재생=3 몇번째문장부터=3",
                                      "every=3 first=3 mode=replace"))
   and all(x in test_fixes for x in ("每几轮播放一次节奏音=", "从第几句开始="))
   and all(x in mapping_doc for x in ("| 每几轮播放一次节奏音 | 每幾輪播放一次節奏音 | 何回ごとにリズム音を再生 | 몇주기마다리듬음재생 |",
                                       "| 从第几句开始 | 從第幾句開始 | 何句目から | 몇번째문장부터 |", "447 条词条")))

# ---- 契约 39：闪白颜色代码生效（剧本行 / 覆盖层 / 增量预览 / 检查器颜色输入） ----
effects_rs = read(ROOT / "crates" / "kernel" / "src" / "features" / "timeline" / "effects.rs")
preview_rs = read(ROOT / "crates" / "kernel" / "src" / "features" / "timeline" / "preview.rs")
ok("闪白颜色：剧本行与覆盖层 color 都写入 flashColor，增量预览补字段，检查器可填颜色代码",
   all(x in effects_rs for x in ("fn valid_color(", '"flash" => {', "scene.flash_color = color",
                                  "flash_color: Option<String> = pairs", "flash_color.as_deref().or(Some(v.as_str()))"))
   and all(x in preview_rs for x in ("s.scene.flash_color = scene.flash_color.clone();", "target.flash_color.clone_from(&from.flash_color);"))
   and all(x in read(JS / "panels.js") for x in ("data-fx-color", "改闪白颜色", "请填写颜色代码"))
   and "flashColor}=s.scene" in read(JS / "core.js") and "grade,dim,vignette,flashColor}" in read(JS / "core.js")
   and "test_flash_color_script_and_override" in test_fixes)

# ---- 契约 40：随机打字音（最多5个音效池、稳定随机、五语言、Tab 连续补全） ----
ok("随机打字音：最多5个音效随机池 + 确定性随机 + 英文 random()/五语言 + Tab 连续补全",
   all(x in sound_syntax_js for x in ("random_typing", "隨機打字音", "ランダムタイプ音", "랜덤타자음", "en: 'random'",
                                       "let quote = '', paren = 0;"))
   and all(x in sound_magic_js for x in ("names.length<1||names.length>5", "validBeatName", "poolText", "pickPool",
                                          "随机打字音", "magicBeat", "beat.pool?.length?pickPool"))
   and all(x in rgl_editor_js for x in ("case 'sound_pool':", "随机打字音（最多5个音效随机播放）",
                                         "完成（继续设置节奏参数）", "openPool", "随机打字音()"))
   and "'随机打字音':['隨機打字音','ランダムタイプ音','랜덤타자음']" in command_langs_js
   and "sound random typing pool" in (ROOT / "tests" / "frontend" / "test_frontend_domain.mjs").read_text(encoding="utf-8")
   and all(x in test_cmd_zh for x in ("random(forest,woodfish)", "隨機打字音(森林語,木魚)",
                                      "ランダムタイプ音(森の言葉,木魚)", "랜덤타자음(숲의말,목어)"))
   and all(x in mapping_doc for x in ("随机打字音(音效1,音效2,音效3)", "random(sound1,sound2,sound3)",
                                      "| 随机打字音 | 隨機打字音 | ランダムタイプ音 | 랜덤타자음 |", "447 条词条")))

# ---- 契约 41：统一特效动作五语言往返 + 全效果 Tab 路径 + 文档/领域测试 ----
ok("统一特效动作：113 个目录动作可组合 + 背景音乐淡入淡出 + 命名元组 时间/强度/颜色 + 5 语言往返 + 领域/浏览器回归",
   "show syntax: named tuples / body state / action lookup" in (ROOT / "tests" / "frontend" / "test_frontend_domain.mjs").read_text(encoding="utf-8")
   and "BGM:'背景音乐', bgm:'背景音乐'" in read(JS / "command-zh.js")
   and "bgm:'配乐'" not in read(JS / "command-zh.js")
   and not any("| 配乐 |" in line for line in mapping_doc.splitlines())
   and all(x in mapping_doc for x in ("| 背景音乐淡入淡出 |", "| 淡出 | 淡出 | フェードアウト | 페이드아웃 |"))
   and "bgm.fade" in read(RS / "features" / "perf" / "catalog_build.rs")
   and "fx.bgm.fade" in read(RS / "features" / "perf" / "catalog_build.rs")
   and all(x in read(JS / "domain" / "stage-math.js") for x in ("bgmFadeFactor", "bgmEase", "bgmEnvelopeAt", "bgmRunsFromTimeline", "bgmPlan", "bgmTrackGain"))
   and all(x in read(JS / "stage.js") for x in ("StageDomain.bgmPlan", "StageDomain.bgmTrackGain", "syncBgmLayers"))
   and all(x in read(JS / "movie.js") for x in ("StageDomain.bgmPlan", "StageDomain.bgmTrackGain", "bgmTrack"))
   and "bgm crossfade plan" in (ROOT / "tests" / "frontend" / "test_frontend_domain.mjs").read_text(encoding="utf-8")
   and "check_bgm_crossfade" in read(ROOT / "tools" / "test_movie.py")
   and all(x in (ROOT / "docs" / "原生指令统一语法.md").read_text(encoding="utf-8") for x in ("全局设置", "交叉淡化", "余弦"))
   and all(x in test_cmd_zh for x in ("<fx:fx.bgm.fade>:time=(0,30),mode=in", "<特效:背景音乐淡入淡出>:时间=(0,30),方式=淡入",
                                      "z.show('<bgm>:stop')", "背景音乐回译到规范 BGM"))
   and all(x in test_cmd_zh for x in ("统一特效动作", "<fx:fx.flash>:time=(0,18),amount=(0.8,0.8),color=#ff0000",
                                      "<特效:闪白>:时间=(0,18),强度=(0.8,0.8),颜色=#ff0000",
                                      "<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=xy",
                                      "<fx:camera.push>:time=(0,45),amount=(1.3,1.3),ease=inout",
                                      "<fx:particle.snow_m>:time=(0,120),amount=(80,80),layer=front,area=full",
                                      "<fx:weather.rain>:amount=(0.35,0.35)", "<fx:prop.show>:name=怀表,pos=(1268,612)"))
   and all(x in rgl_editor_js for x in ("show_extra_value", "prefixComma", "bodyState(def, body)", "time=(0,${v})", "p.key + '=' + tup"))
   and all(x in read(JS / "domain" / "show-syntax.js") for x in ("parseEntries", "isTimeKey", "时间=(开始帧,结束帧)", "isTimeKey(keyRaw)", "composeInfo", "weather.rain", "prop.show"))
   and all(x in read(JS / "command-zh.js") for x in ("showText('时间', lang)", "showDisplayLine", "showInternalLine"))
   and all(x in read(JS / "core.js") for x in ("action: m[1]", "type: 'fx'"))
   and all(x in read(JS / "shared" / "script-card.js") for x in ("p.action", "ShowSyntax"))
   and all(x in mapping_doc for x in ("统一特效动作：`<特效:闪白>:时间=(0,24),强度=(0.9,0.9),颜色=#fff8ea`",
                                      "docs/原生指令统一语法.md", "| 时间 | 時間 | 時間 | 시간 |"))
   and all(x in (ROOT / "docs" / "原生指令统一语法.md").read_text(encoding="utf-8") for x in
           ("回声工坊", "14 类行类型", "时间=(开始帧,结束帧)", "强度=(起始值,结束值)", "Tab 补全", "<fx:fx.flash>")))

# ---- 契约 42：定时 / 演出段 / 演出模板 / 互动 / 声音等新增语法也使用可读命名参数 ----
ok("其他新增语法：定时 时间=(…),轨道=…；演出段 开始演出/结束/停止；演出模板 名称/时间/数据；互动与声音命名参数回译",
   all(x in read(JS / "command-zh.js") for x in ("atDisplay", "atInternal", "perfShow", "perfRead", "composeShow", "composeRead", "labelIs"))
   and all(x in read(RS / "features" / "perf" / "mark.rs") for x in ("parse_at_checked", "time=(开始帧,结束帧)", "duration", "track"))
   and "normalize_at_body" not in read(RS / "features" / "perf" / "mark.rs")
   and 'strip_prefix("<at>:")' in read(RS / "syntax.rs") and "parse_at_checked" in read(RS / "syntax.rs") and "normalize_at_body" not in read(RS / "syntax.rs")
   and all(x in rgl_editor_js for x in ("case 'at_time':", "case 'at_extra':", "case 'at_value':"))
   and all(x in read(JS / "domain" / "command-languages.js") for x in ("'时间':['時間','時間','시간']", "'数据':['資料','データ','데이터']"))
   and all(x in test_cmd_zh for x in ("<定时>:时间=(30,70),轨道=1", "<演出段>:开始演出,名称=雨夜,后台循环=开,结束后=等待点击,强制必看=否",
                                      "<演出段>:演出结束", "<演出模板>:名称=夜雨,时间=(0,120),数据="))
   and all(x in mapping_doc for x in ("<定时>:时间=(30,70),轨道=1", "<演出段>:开始演出", "<演出模板>:名称=夜雨,时间=(0,120),数据={JSON}",
                                      "| 时间 | 時間 | 時間 | 시간 |", "| 数据 | 資料 | データ | 데이터 |", "447 条词条"))
   and "atDisplay" in read(JS / "command-zh.js") and "test_fx_target_and_tab" in test_fixes)

# ---- 契约 43（2026-12-21 第九轮）：卡片声音条目 + 演出台结尾还原 / 内置预设并栏 + 素材库拖入与右键改名删除 + 倍速 3× ----
perf_stage_js = read(JS / "perf-stage.js")
panels_js = read(JS / "panels.js")
server_rs = ROOT / "crates" / "server" / "src"
test_round9 = read(ROOT / "tools" / "test_editor_round9.py")
ok("剧本卡片列出本句声音的名称和时长（最多 3 条，其余 +N；时长先问浏览器，解不了再问服务端）",
   all(x in read(JS / "features" / "editor" / "sound-chips.js") for x in ("function createSoundChips(MW)", "const MAX_CHIPS = 3", "function formatSeconds(sec)",
       "for (const ev of (tl && tl.audio) || [])", "el.preload = 'metadata';", "MW.api.audioProbe(path)", "function hydrate(root)"))
   and all(x in editor_js for x in ("const SoundChips = MW.Features.Editor.createSoundChips(MW);", "const sounds = SoundChips.chipHTML(line);",
       "${header}\n        ${sounds}", "SoundChips.hydrate(shell.host);"))
   and "🔊" not in editor_js and "test_sound_chips" in test_round9)
ok("演出台「结尾还原」：复位行按演出前的画面状态生成（镜头之前推过就写回原值；氛围关掉会清零滤镜，所以逐项写回），跟演出一起插 / 撤 / 改时间",
   all(x in read(JS / "features" / "perf" / "restore-at-end.js") for x in ("function createRestore({ find } = {})", "function supports(id)", "function plan(info, text, before, prev)",
       "function cameraLines(cam, span)", "timed('camera.reset')", "'<fx:particle.stop>:'", "time=(${r},${r + 1})", "def.timing !== 'persist'",
       "function lensBack(p)", "const LENS_BACK = [", ".concat(lensBack(p))", "p.dim / 0.9"))
   and all(x in perf_stage_js for x in ("const Restore = MW.Features.Perf.createRestore(", "P.restore = onOff('restore', false);", "function insertRestoreLines(a, fromIdx, anchorIdx, texts)",
       "function stateBefore(frame)", "function trialEntry(line, x)", "function restoreFixes(c)", "async function retimeRestores(c, label)", "async function setRestore(c, on)",
       "async function toggleRestore()", 'role="switch" tabindex="0" aria-checked="${restoreOn}" aria-label="结尾还原" data-pf-restore', "function lastEffect()"))
   and "fn restore_at_end_lines_return_the_picture_to_before()" in read(RS / "features" / "timeline" / "tests.rs")
   and 'radius <= 0.0' in read(RS / "features" / "perf" / "apply_fx.rs")
   and "test_restore_at_end" in test_round9)
ok("演出台各效果栏目带上内置 / 自存预设（按所属效果归类，内置排前面）",
   "function presetsOf(group)" in perf_stage_js and ".concat(presetsOf(P.group));" in perf_stage_js
   and "CAT.effects.filter((e) => e.group === g).length + presetsOf(g).length" in perf_stage_js and "test_presets_in_columns" in test_round9)
ok("专业素材库：窗口外拖文件按文件夹规矩收（类型不对提示「…是音频文件夹，不接收图片」）+ 右键重命名 / 删除（外部原件不动）",
   all(x in read(JS / "features" / "library" / "library-files.js") for x in ("function folderRule(tab, sub)", "function checkFiles(rule, files)", "function previewCheck(rule, kinds)",
       "是${rule.noun}文件夹，不接收${kinds}", "function isManagedPath(path, ctx)", "function renameCheck(oldName, newName, takenNames)"))
   and all(x in panels_js for x in ("function onLibFileDrag(e)", "function onLibFileDrop(e)", "async function importDroppedMedia(rule, files, folder)",
       "async function renameAsset(oldName)", "async function deleteAsset(name)", "{ label: '重命名', icon: 'pencil-line'", "{ label: '删除', icon: 'trash', danger: true",
       "只从素材库移除，不删除磁盘上的文件"))
   and all(x in read(server_rs / "asset_files.rs") for x in ("pub(super) fn managed(app: &App, raw: &str)", "pub(super) fn rename(app: &App, raw: &str, new_name: &str)",
       "pub(super) fn delete(app: &App, raw: &str)", "fn outside_files_and_odd_paths_are_refused()", "fn rename_keeps_extension_and_reports_paths_the_way_they_came()"))
   and all(x in read(server_rs / "lib.rs") for x in ('"/api/media/file-rename" | "/api/media/file-delete"'))
   and all(x in read(server_rs / "infra" / "http" / "routes_perf.rs") for x in ('"/api/media/file-rename" =>', '"/api/media/file-delete" =>'))
   and all(x in read(JS / "core.js") for x in ("assetFileRename: (path, newName)", "assetFileDelete: (path)", "media\\/file-rename|media\\/file-delete"))
   and "test_library_drop_and_file_ops" in test_round9)
ok("预览倍速支持到 3×（0.5 / 1 / 1.5 / 2 / 2.5 / 3）",
   "const speeds = [0.5, 1, 1.5, 2, 2.5, 3];" in main_js and "test_speed_chip" in test_round9)

# ---- 契约 44（2026-12-21 第十轮）：中键拖动 / 眨眼柔边 / 文字混合选项多重描边 / 自定义轨道 / 视频静音与循环 ----
test_round10 = read(ROOT / "tools" / "test_editor_round10.py")
ok("鼠标中键拖动：窗口捕获阶段拦下 mousedown/auxclick 默认行为（不触发自动滚动、不把整页拉到底），时间轴中键拖动平移",
   all(x in main_js for x in ("function bindMiddleButtonGuard()", "if (e.button !== 1) return;", "e.preventDefault();", "window.addEventListener('auxclick'"))
   and "bindMiddleButtonGuard();" in main_js
   and all(x in read(JS / "timeline.js") for x in ("scrollEl.classList.add('is-panning')", "scrollEl.scrollLeft=pan.l+pan.x-e.clientX", "const endPan=()=>"))
   and "test_middle_button" in test_round10)
ok("眨眼回神：柔边眼睑（贝塞尔曲线 + blur 滤镜 + 合拢暗幕过渡），幕布 cue 带 soft 柔边参数且往返结束后不黑屏",
   all(x in read(JS / "stage.js") for x in ("const e = ease('inout', c), color = cur.color", "g.filter = `blur(${soft.toFixed(1)}px)`", "drawLid(true, H * .56 * e", "drawLid(false, H * .50 * e", "const veil = clamp((e - .84) / .16, 0, 1);"))
   and "soft = num(c.params.soft, soft)" in read(JS / "stage.js")
   and "color = c.params.color || color;" in read(JS / "stage.js")
   and "scene.curtain.closed = false;" in read(RS / "features" / "perf" / "apply.rs")
   and 'p("soft", "柔边（像素）"' in read(RS / "features" / "perf" / "catalog_build.rs")
   and "test_blink_soft" in test_round10)
ok("文字「混合选项」：字体下方下拉框 + 多重描边（外→内绘制）+ 投影 / 外发光 / 混合模式与不透明度",
   all(x in read(RS / "rules.rs") for x in ('args.get("fx_strokes")', '"strokes":strokes', '"shadow":shadow', '"glow":glow', '"blend":blend', '"opacity":opacity'))
   and all(x in read(JS / "stage.js") for x in ("function withAlphaColor(color, factor)", "const rawStrokes = Array.isArray(appearance.strokes)", "const shadowStyle", "withAlphaColor(shade.color, shadeOpacity)", "const glow = appearance.glow;", "g.globalCompositeOperation = blend", "function morphKeyAlpha"))
   and all(x in read(JS / "echo-normal.js") for x in ("function mixOptionsHTML(m)", "data-mix-panel", "data-mix-stroke-add", "data-mix-stroke-width", "data-mix-shadow-toggle", "data-mix-glow-toggle", "data-mix-blend", "data-mix-opacity", "data-mix-reset", "color-burn", "luminosity"))
   and all(x in read(RS / "rules.rs") for x in ('"color-burn" => "color-burn"', '"luminosity" => "luminosity"', '"exclusion" => "exclusion"'))
   and "if (ty !== 'HPLabel') groups.push(mixOptionsHTML(m));" in read(JS / "echo-normal.js")
   and "test_text_mixed_options" in test_round10)
ok("时间轴自定义轨道：添加 / 改名 / 改层级（背景上方、立绘下方等）/ 拖动排序 / 删除；放图片、视频、音频，层级写进 config.zorder",
   all(x in read(JS / "timeline.js") for x in ("const CUSTOM_LAYERS = [['below-bg', '背景下方']", "function syncCustomZorder(doc)", "async addCustom(name, layer)", "async removeCustom(n)", "async reorderCustom(ns)", "function dropOnCustomTrack(pick, frame, trackN)", "data-custom-track", "data-trk-layer-menu", "trk-drop-before"))
   and "function imageLayer(g, live, t, layerKey)" in read(JS / "stage.js")
   and "const customTrack = (MW.S.tl?.customTracks || [])" in read(JS / "stage.js")
   and "function syncCueAudio(frame)" in read(JS / "stage.js")
   and "const layerAudio=c.kind==='audio';" in read(JS / "movie.js")
   and "isKnownStageLayer" in read(JS / "echo-order.js") and "/^X\\d+$/" in read(JS / "echo-order.js")
   and all(x in read(RS / "features" / "perf" / "catalog_build.rs") for x in ('"layer.image"', '"layer.audio"'))
   and all(x in read(RS / "features" / "perf" / "apply.rs") for x in ('"layer" => {', "resolve_asset(ctx.project", '"image"', '"audio"'))
   and all(x in read(RS / "features" / "timeline" / "plan.rs") for x in ("percent_decode", "custom_tracks", "custom="))
   and "pub struct CustomTrack" in read(RS / "model.rs")
   and "test_custom_tracks" in test_round10)
ok("媒体库视频静音 + 循环（不循环 / 从头循环 / 倒退循环）：素材保存、拖入自动带上、倒退循环往返、可无限拉伸",
   all(x in read(ROOT / "crates" / "server" / "src" / "video_store.rs") for x in ('"mute": mute', '"loop": loop_mode', '"pingpong" | "2" => "pingpong"', 'item["mute"]', 'item["loop"]'))
   and all(x in read(RS / "features" / "perf" / "catalog_build.rs") for x in ('("2", "倒退循环（播完倒放再正放）")', '"mute",'))
   and all(x in read(JS / "domain" / "stage-math.js") for x in ("out.loopMode=loopMode", "out.muted=params.mute==='1'", "const ping=loop===2"))
   and "back=loopMode==='pingpong'" in read(JS / "stage.js")
   and "const ping=c.loop==='pingpong'&&buf.duration>origin" in read(JS / "movie.js") and "const reversedBuffer=buf=>" in read(JS / "movie.js")
   and all(x in read(JS / "echo-normal.js") for x in ("function saveVideoAssetPrefs(v, label)", "data-video-asset=\"mute\"", "data-video-asset=\"loop\"", "pingpong"))
   and all(x in read(JS / "video-library.js") for x in ("data-video-mute", "data-video-loop", "倒退循环"))
   and all(x in read(JS / "timeline.js") for x in ("function videoAssetPrefsAsync", "if (asset.mute) params.mute = '1'", "loopSel = $('#vdLoopMode')", "muteBox = $('#vdMute')"))
   and all(x in panels_js for x in ('data-video-field="loop"', 'data-video-field="mute"', "倒退循环"))
   and "test_video_mute_loop" in test_round10)

# ---- 契约 45（2026-12-21 第十一轮）：媒体音量持久化 / 改名同步引用与校验 / 切期数不误弹未保存 ----
test_round11 = read(ROOT / "tools" / "test_editor_round11.py")
ok("媒体音量持久化：属性面板确认写回媒体定义，试听/舞台 BGM/音效/离线出片统一按媒体音量响度",
   all(x in read(JS / "core.js") for x in ("function mediaGainNumber(v)", "MW.mediaVolumeGain =", "if (m.type === 'Audio' || m.type === 'BGM')"))
   and all(x in read(JS / "stage.js") for x in ("MW.mediaVolumeGain ? MW.mediaVolumeGain(v.name) : 1", "MW.mediaVolumeGain ? MW.mediaVolumeGain(name) : 1",
                                                   "const elementVolume = (audio, gain) =>", "elementVolume(v.audio, 0.9 * mediaGain * StageDomain.bgmTrackGain", "MW.mediaVolumeGain(c.name)", "elementVolume(a, mediaGain)"))
   and all(x in read(JS / "movie.js") for x in ("MW.mediaVolumeGain?.(track.name)", "MW.mediaVolumeGain?.(c.name)", "const magicGain=Number(c.volume)||1"))
   and "MW.mediaVolumeGain(S.sel.name)" in read(JS / "echo-normal.js")
   and "MW.mediaVolumeGain(key)" in panels_js
   and '<script src="js/domain/media-codec.js"></script><script src="js/core.js"></script>' in read(ROOT / "frontend" / "movie.html")
   and all(x in test_round11 for x in ("test_media_volume_persist_and_playback", "volume=80", "MW.mediaVolumeGain")))
ok("改名同步剧本引用 + 校验：音效框与节奏音指令精确替换，同名普通文字/其他资源不改，失败不改动并明确提示",
   all(x in read(RS / "boardcast.rs") for x in ("pub fn rename_media_checked", "fn validate_media_rename(", "fn validate_media_rename_result(",
       "fn rewrite_audio_refs_in_line(", "fn first_remaining_audio_ref(", "未做任何修改", "BUILTIN_BEATS", "export_rgl_preserving"))
   and "kboardcast::rename_media_checked(&mut doc, media_type, old, new)" in read(server_rs / "infra" / "http" / "routes_workshop.rs")
   and "未做任何修改" in read(JS / "echo-normal.js") and "未做任何修改" in panels_js
   and "function replaceMediaPathExact(" in read(JS / "features" / "library" / "library-files.js")
   and "replaceMediaPathExact(String(doc.media || ''), path, f.path)" in panels_js
   and all(x in read(JS / "core.js") for x in ("MW.renameVideoScriptPlan =", "function patchVideoLine(raw, matchSrc, patch)", "无法确认视频引用"))
   and "renameVideoScriptPlan" in read(JS / "video-library.js")
   and all(x in test_round11 for x in ("test_media_rename_sync_and_validation", "节奏音=下雨2音效", "未做任何修改", "replaceMediaPathExact")))
ok("切换剧本期数：先写回当前集再切，编辑内容保留，只对真实未保存改动提示",
   all(x in read(JS / "core.js") for x in ("function docSignature(doc)", "MW.hasUnsavedDocChanges =", "MW.confirmReplace", "savedSig = docSignature(owner)"))
   and "MW.markSaved?.(MW.S.doc)" in main_js
   and all(x in read(JS / "echo-normal.js") for x in ("MW.hasUnsavedDocChanges?.()", "await MW.saveProject(true);", "切集前保存当前剧本失败"))
   and all(x in test_round11 for x in ("test_episode_switch_preserves_edits_no_false_prompt", "第二期的新编辑内容", "MW.S.ui.dirty=true")))

# ---- 契约 46（2026-12-21 第十二轮）：同一视频可重复插入 + PR 式时间轴快捷键 ----
test_round12 = read(ROOT / "tools" / "test_editor_round12.py")
timeline_js = read(JS / "timeline.js")
ok("同一视频可重复插入：整屏/背景视频都按播放头落位，不再依赖过期 selection 甩到末尾",
   all(x in timeline_js for x in ("function duplicateClipLineAt(", "function addEditAtPlayhead(",
                                  "while(beforeLine>1 && /^\\s*<at>:/i.test(MW.getLine(beforeLine-1)||'')) beforeLine--;",
                                  "params.at=String(off);", "else at=main.line;", "off===0"))
   and "同一视频重复插入：整屏视频按 0:30 / 25:00 落位" in test_round12)
ok("PR 式时间轴快捷键：Ctrl+K 添加编辑点 / Ctrl+Shift+K 多轨 / 点击片段不跳播放头 / Alt 拖拽复制 / Ctrl+C/V / S 吸附 / 缩放 / 全局搜索迁到 Ctrl+Shift+P",
   all(x in timeline_js for x in ("addEditAtPlayhead(e.shiftKey)", "if (e.altKey) dragging.copy = true;",
                                  "if (d.copy || e.altKey)", "duplicateClipLineAt(targetLine",
                                  "pasteTimelineClip()", "k === 's'", "e.key === '+' || e.key === '='",
                                  "e.key === '-'", "e.key === '\\\\'"))
   and "Ctrl+Shift+P" in main_js and "k === 'p'" in main_js
   and "if (mod && k === 'k' && MW.S.mode !== 'pro')" in main_js
   and all(x in test_round12 for x in ("test_video_same_source_twice", "test_pr_add_edit_shortcuts",
                                        "test_alt_drag_copy_and_clipboard", "test_global_search_shortcut_moved"))
   and "test_editor_round12.py" in read(ROOT / "tools" / "cloud_branch.py")
   and "editor_round12" in read(ROOT / "tools" / "cloud_regression.py"))

# ---- 契约 47（2026-12-22 第十三轮）：源码视图同步播放进度 + 时间轴打标 + 气泡换行修复 ----
test_round13 = read(ROOT / "tools" / "test_editor_round13.py")
editor_js = read(JS / "editor.js")
avg_js = read(JS / "avg-studio.js")
ok("专业模式源码视图跟随播放：当前行高亮、自动滚动、行底进度条，跟随按钮可开关",
   all(x in editor_js for x in ("let codeFollowLine = 0;", "function codeFollowActive()", "function paintCodeFollow(",
                                 "function revealCodeFollow(", "function paintCodeFollowBand(",
                                 "playing?'follow':''", "paintCodeFollow();", "paintCodeFollow(true)"))
   and 'id="codeFollowBand"' in read(ROOT / "frontend" / "index.html")
   and "code-follow-band" in read(ROOT / "frontend" / "css" / "components" / "panels.css")
   and "code-follow-band" in read(ROOT / "frontend" / "css" / "core" / "layout" / "panels.css")
   and "test_source_follow_pro" in test_round13)
ok("AVG 模式源码视图跟随播放：当前行高亮/滚动 + 行底进度条，随播放与跟随开关同步",
   all(x in avg_js for x in ("function paintAvgProgress()", "blk-progress", "paintAvgProgress();", "avgProgressLine"))
   and all(x in read(ROOT / "frontend" / "css" / "components" / "avg-studio.css") for x in (".blk-progress", ".blk-progress i"))
   and "test_source_follow_avg" in test_round13)
ok("时间轴打标：标尺小旗/下拉跳转、M/Shift+M/Ctrl+Shift+M、搜索、双击编辑、右键删除、撤销与工程持久化",
   all(x in timeline_js for x in ("const MARK_COLORS =", "function sanitizeMarkers(", "function writeMarkers(",
                                   "function jumpToMarker(", "function jumpMarker(", "function addMarkerAt(",
                                   "function updateMarker(", "function removeMarker(", "function editMarker(",
                                   "markerFlagHTML", "class=\"tl-mark\"", "tlMarkList", "jumpMarker(-1)",
                                   "jumpMarker(1)", "addMarkerAt(MW.S.time)", "MW.on('markers'"))
   and 'id="tlMarkBtn"' in read(ROOT / "frontend" / "index.html")
   and 'id="tlMarkList"' in read(ROOT / "frontend" / "index.html")
   and all(x in rgpj for x in ('entry.get("markers")', 'settings.insert(', "!doc.overrides.markers.is_empty()", "timeline_markers_survive_rgpj_roundtrip"))
   and all(x in read(RS / "export.rs") for x in ('"markers":ov.markers', 'restored.markers'))
   and "pub struct TimelineMarker" in model and "pub markers: Vec<TimelineMarker>" in model
   and "markers: overrides.markers.clone()" in read(RS / "project.rs")
   and all(x in test_round13 for x in ("test_timeline_markers", "test_markers_persist_save_reload", "高潮开始", "关键转折"))
   and 'M / Shift+M / Ctrl+Shift+M' in read(JS / "dialogs.js"))
ok("气泡文字换行严格遵守预览：按 line_limit 单行字数顺序填满，不再均衡借字或标点悬挂",
   all(x in stage for x in ("按 line_limit 单行字数", "const hard = maxChars && line.chars.length >= maxChars;",
                            "const over = maxW && line.width + c.w > maxW + 0.01;", "if (!manual && (hard || over) && line.chars.length) pushLine();"))
   and all(x not in stage for x in ("借字", "paragraphStart", "line.hang", "hangAllow"))
   and "test_bubble_wrap_respects_preview" in test_round13)

# ---- 契约 48（2026-12-22 第十四轮）：两种工程统一打开 + 拖拽打开 ----
test_round14 = read(ROOT / "tools" / "test_editor_round14.py")
drop_open = read(JS / "drop-open.js")
server_lib_src = read(ROOT / "crates" / "server" / "src" / "lib.rs")
routes_ws_src = (ROOT / "crates" / "server" / "src" / "infra" / "http" / "routes_workshop.rs").read_text(encoding="utf-8")
ok("打开工程文件统一支持摸工坊 .emprojects 与回声工坊 .rgpj：按内容识别，不再误报 UTF-8 错误",
   all(x in server_lib_src for x in ("fn project_kind_name(", "fn open_project_bytes(", "fn open_emproject_path(",
                                     "fn inspect_project_path(", "fn open_project_path(", "EMPROJECT_MAGIC"))
   and all(x in routes_ws_src for x in ('"/api/rgpj/open"', '"/api/project/open-bytes"', "inspect_project_path(&path, ep)",
                                         "open_project_path(app, &path, ep)", "open_project_bytes(app, filename, &bytes, episode, inspect_only)"))
   and all(x in dialogs for x in ("title: '打开工程文件'", ".emprojects / .rgpj", "请先填写工程文件路径（.emprojects 或 .rgpj）"))
   and "打开回声工坊工程" not in dialogs
   and all(x in core for x in ("projectOpenBytes:", "r.kind !== 'emprojects'"))
   and all(x in test_round14 for x in ("test_open_dialog_accepts_both", "伪装后缀.rgpj", "摸工坊工程打开测试内容")))
ok("拖拽打开工程：拖入 .emprojects/.rgpj 自动识别并确认，取消不改稿，非工程文件不抢占",
   all(x in drop_open for x in ("window.addEventListener('drop', onDrop, true)", "stopImmediatePropagation",
                                 "松开打开工程", "识别到${kindName}", "要现在打开吗？", "projectOpenBytes(",
                                 "const PROJECT_RE = /\\.(emprojects|rgpj)$/i;", "MW.Home?.remember"))
   and '<script src="js/drop-open.js"></script>' in read(ROOT / "frontend" / "index.html")
   and all(x in test_round14 for x in ("test_drop_emprojects_home", "test_drop_rgpj", "dataTransfer:dt", "未保存改动"))
   and "tools/test_editor_round14.py" in read(ROOT / "tools" / "cloud_branch.py")
   and "editor_round14" in read(ROOT / "tools" / "cloud_regression.py"))

# ---- 契约 49（2026-12-22 第十五轮）：导出视频多选批量 + 项目-剧本-时间命名与独立子文件夹 ----
test_round15 = read(ROOT / "tools" / "test_editor_round15.py")
test_movie_src = (ROOT / "tools" / "test_movie.py").read_text(encoding="utf-8")
mcp_src = (ROOT / "crates" / "server" / "src" / "mcp.rs").read_text(encoding="utf-8")
server_lib_src2 = read(ROOT / "crates" / "server" / "src" / "lib.rs")
ok("导出视频支持多选剧本批量导出：蒙版/Alpha/SRT 随每个剧本执行，每个剧本独立子文件夹，名称=项目名-剧本名-时间",
   all(x in server_movie for x in ("fn clean_export_part(", "fn clean_export_stamp(", "fn unique_export_dir(",
                                    "fn export_now_stamp(", "base_name: String", "\"baseName\": base_name",
                                    "\"projectName\"", "\"episodeName\"", "format!(\"{base}-黑白蒙版\")",
                                    "format!(\"{base}.alpha.mp4\")", "format!(\"{base}.srt\")",
                                    "let dir = unique_export_dir(&root, &base_name);"))
   and all(x in mcp_src for x in ("\"projectName\":", "\"episodeName\":", "\"stamp\":", "baseName:string"))
   and all(x in core for x in ("const movieOptions=", "movieDoc:", "source:source||undefined"))
   and all(x in dialogs for x in ("data-movie-episode", "id=\"movieEpAll\"", "id=\"movieEpNone\"",
                                   "function selectedEpisodes()", "const exportStamp=", "movieDoc('start',doc,jobOpts)",
                                   "episodeName:label,stamp", "每个勾选的剧本单独建一个子文件夹"))
   and all(x in server_lib_src2 for x in ("fn has_export_stamp(", "old || has_export_stamp(stem)"))
   and all(x in test_movie_src for x in ("项目-剧本-时间子文件夹", "测试项目-第一集-", "-黑白蒙版.mp4", ".alpha.mp4"))
   and all(x in test_round15 for x in ("test_multiselect_batch_export", "test_multiselect_validation_and_single",
                                        "data-movie-episode", "movieDoc", "子文件夹"))
   and "tools/test_editor_round15.py" in read(ROOT / "tools" / "cloud_branch.py")
   and "editor_round15" in read(ROOT / "tools" / "cloud_regression.py"))

# ---- 契约 50（2026-12-22 第十六轮）：预览播放防卡死 + 运行日志 + 导出日志 ----
test_round16 = read(ROOT / "tools" / "test_editor_round16.py")
logging_rs = (ROOT / "crates" / "server" / "src" / "logging.rs").read_text(encoding="utf-8")
routes_logs_rs = (ROOT / "crates" / "server" / "src" / "infra" / "http" / "routes_logs.rs").read_text(encoding="utf-8")
runtime_log_js = read(JS / "runtime-log.js")
main_js = read(JS / "main.js")
ok("预览播放防卡死：主循环异常保护/自动暂停/看门狗恢复，播放时自动拉起主循环",
   all(x in main_js for x in ("function schedulePreviewLoop()", "function startPreviewLoop()", "预览主循环异常（已保护继续运行）",
                               "连续 3 次播放异常，已自动暂停", "预览播放时间超过 2 秒没有推进", "MW.__kickPreviewLoop",
                               "MW.__resetPreviewClock", "schedulePreviewLoop();", "startPreviewLoop();"))
   and all(x in core for x in ("MW.__resetPreviewClock?.(); MW.__kickPreviewLoop?.();", "MW.Log?.error('api'"))
   and all(x in test_round16 for x in ("test_playback_survives_errors", "测试绘制异常", "连续 3 次播放异常")))

ok("运行日志与导出日志：前端事件/异常落盘、服务端日志文件、运行日志弹窗、导出诊断日志并下载",
   all(x in logging_rs for x in ("pub(crate) fn log_event(", "pub(crate) fn read_recent(", "pub(crate) fn export_diagnostic(",
                                  "runtime-{date}.log", "诊断日志-", "===== 前端运行日志 ====="))
   and all(x in routes_logs_rs for x in ('"/api/logs/client"', '"/api/logs/read"', '"/api/logs/export"'))
   and all(x in read(ROOT / "crates" / "server" / "src" / "lib.rs") for x in ("mod logging;", "routes_logs::handle", "logging::log_event"))
   and all(x in runtime_log_js for x in ("MW.Log = Log", "window.addEventListener('error'", "unhandledrejection",
                                          "exportLogs", "readServer", "function flush()", "logClient"))
   and all(x in core for x in ("logClient:", "logRead:", "logExport:"))
   and all(x in dialogs for x in ('id="logExport"', "MW.Log?.exportLogs", "id=\"logCopy\"", "id=\"logHint\"",
                                   'id="aboutLogs"', "运行日志 / 导出日志"))
   and '<script src="js/runtime-log.js"></script>' in read(ROOT / "frontend" / "index.html")
   and all(x in test_round16 for x in ("test_runtime_logs_and_export", "运行日志标记-播放测试", "诊断日志-", "已保存："))
   and all(x in read(ROOT / "crates" / "server" / "src" / "movie.rs") for x in ("出片开始：", "出片完成：", "出片失败："))
   and "tools/test_editor_round16.py" in read(ROOT / "tools" / "cloud_branch.py")
   and "editor_round16" in read(ROOT / "tools" / "cloud_regression.py"))

# ---- 契约 51（2026-12-22 第十七轮）：定时 Tab 补全 duration + 运行日志复制日志按钮 ----
test_round17 = read(ROOT / "tools" / "test_editor_round17.py")
ok("定时 Tab 补全改用规范 duration（不再生成旧 hold=）+ 运行日志窗口「复制日志」按钮（含剪贴板降级）",
   all(x in rgl_editor_js for x in ("hasDuration", "keyOf", "snippet: ',duration='", "snippet: ',track='"))
   and "snippet: ',hold='" not in rgl_editor_js
   and all(x in read(JS / "command-zh.js") for x in ("parts.push('duration=' + v)", "parts.push('track=' + v)", "showText('时长', lang) + '=' + v"))
   and all(x in dialogs for x in ('id="logCopy"', ">复制日志</button>", "async function copyText(text)", "navigator.clipboard",
                                  "document.execCommand('copy')", "已复制当前窗口日志", "copyText,"))
   and all(x in test_round17 for x in ("test_at_duration_tab_and_compile", "test_runtime_log_copy_button",
                                       "test_stage_command_placeholders", "<at>:duration=59", "<定时>:时长=30",
                                       "复制日志按钮标记", "===== 本地服务日志 =====", "cmd.cut", "背景名"))
   and all(x in read(JS / "perf-stage.js") for x in ("function fillCommandPlaceholders(texts)", "fillCommandPlaceholders(item.lines || [])",
                                                      "lines = fillCommandPlaceholders(lines);", "media.Background || [])[0] || 'black'"))
   and "时长" in (ROOT / "docs" / "原生指令统一语法.md").read_text(encoding="utf-8")
   and "tools/test_editor_round17.py" in read(ROOT / "tools" / "cloud_branch.py")
   and "editor_round17" in read(ROOT / "tools" / "cloud_regression.py"))

# ---- 契约 52（2026-12-23 第三十一轮）：容器设置 20 项前端优化 ----
containers_js = read(JS / "containers.js")
ui_state_js = read(JS / "ui-state.js")
ui_state_css = read(ROOT / "frontend" / "css" / "components" / "ui-state.css")
containers_layout_css = read(ROOT / "frontend" / "css" / "core" / "layout" / "containers.css")
containers_comp_css = read(ROOT / "frontend" / "css" / "components" / "containers.css")
composer_js = read(JS / "composer.js")
composer_comp_css = read(ROOT / "frontend" / "css" / "components" / "composer.css")
global_search_js = read(JS / "global-search.js")
main_js2 = read(JS / "main.js")
test_round31 = read(ROOT / "tools" / "test_round31.py")
cloud_branch_js = read(ROOT / "tools" / "cloud_branch.py")
cloud_regression_js = read(ROOT / "tools" / "cloud_regression.py")
ok("容器设置：舞台即时预览与直接拖动（1920x1080 真实场景 + 90% 安全区 + 单撤销）",
   all(x in containers_js for x in ("crPreviewCanvas", "function previewDoc", "E.render(ctx,previewDoc", "function bindPreview",
                                      "const sx=1920/", "ensureKey(lyr,d.frame)", "change(()=>{const k=ensureKey", "strokeRect(192,108,1536,864)")) and
   "seek:(at)=>{if(doc)seek(clamp(Math.round(at)" in composer_js)
ok("容器设置：多选批量（单撤销点）+ 拖拽排序/素材箱替换/共享引用询问 + 缺失素材定位",
   all(x in containers_js for x in ("rackBatchOn", "rackBatchOff", "rackBatchLock", "rackBatchUnlock", "rackBatchCopy",
                                      "rackBatchDelete", "rackBatchReplace", "rackBatchFav", "function reorderLayer",
                                      "assetPickFromDrop", "application/x-mw-asset", "function applySource", "MW.native.confirm",
                                      "crMissingBanner", "rackRelink:", "isMissing(l)", "function replaceWithFiles")))
ok("容器设置：增量卡片 DOM + 懒缩略图 + 筛选/排序/收藏/最近 + 键盘/响应式/密度/栏宽持久化",
   all(x in containers_js for x in ("cardEls", "function paintThumb", "IntersectionObserver", "requestAnimationFrame(()=>{if(box.isConnected",
                                      "function navKey", "function keyAction", 'aria-live="polite"', "data-cr-resize",
                                      "function countsUI", "rackExtra", "rackSort", "mw.rack.ui.v2", "side-open",
                                      "matchMedia?.('(max-width: 1100px)')", "cr-src-chip", "rackTpl:dialog", "rackReveal:")) and
   all(x in containers_comp_css for x in (".cr-card.off", ".cr-card.locked", ".cr-card.missing", ".cr-card.multi", "data-density=compact")) and
   all(x in containers_layout_css for x in ("var(--cr-side-w", "var(--cr-detail-w", "@media(max-width:1100px)")))
ok("通用状态组件 UIState：空态/加载/错误/进度/校验，并接入容器/素材/AVG 页",
   all(x in ui_state_js for x in ("emptyHTML", "loadingHTML", "errorHTML", "progressHTML", "setProgress", "errorToast", "function validate", "clearValidation")) and
   all(x in ui_state_css for x in (".ui-empty", ".ui-loading", ".ui-error", ".ui-progress", ".ui-field-error")) and
   "js/ui-state.js" in read(ROOT / "frontend" / "index.html") and "css/components/ui-state.css" in read(ROOT / "frontend" / "index.html") and
   all(x in echo for x in ("UIState.errorHTML", "UIState.emptyHTML")) and
   "UIState.emptyHTML" in avg and
   "UIState.emptyHTML" in panels)
ok("命令面板与快捷键：Ctrl+Shift+P 搜命令并显示快捷键，命令注册表接入容器/AVG，快捷键表动态汇总",
   all(x in global_search_js for x in ("MW.Commands?.list?.()", "命令与快捷键", "x.kbd", "x.command.run()")) and
   all(x in dialogs for x in ("MW.Commands?.list?.()", "a.kbd", "容器设置", "↑↓←→ / Home / End（容器设置）")) and
   all(x in main_js2 for x in ("stage.rack.open", "stage.rack.density", "avg.search", "avg.dialogDesign", "goRackCommand")))
ok("表单校验与脏状态：数值范围/步进/单位即时提示，工具栏状态区分草稿/已保存/剧本实例/有修改",
   all(x in containers_js for x in ("UI().validate(el",)) and
   all(x in ui_state_js for x in ("aria-invalid", "ui-field-error")) and
   all(x in composer_js for x in ("data-state=", "st.dataset.state='dirty'")) and
   all(x in composer_comp_css for x in ("cm-state[data-state=dirty]", "cm-state[data-state=saved]", "cm-state[data-state=linked]")))
ok("主题与死样式：清理 #avgWorkNav 皮肤残留；新容器样式只用契约 token（结构层无视觉字面量）",
   all("#avgWorkNav" not in (ROOT / rel).read_text(encoding="utf-8") for rel in (
       "frontend/skins/studio/parts/cutroom.css", "frontend/skins/studio/parts/daybreak.css",
       "frontend/skins/studio/components.css", "frontend/skins/macos/components.css")) and
   all(not re.search(r"#[0-9a-fA-F]{3,8}\b", (ROOT / rel).read_text(encoding="utf-8")) for rel in (
       "frontend/css/components/containers.css", "frontend/css/components/ui-state.css")) and
   "!important" not in ui_state_css and "!important" not in containers_comp_css and
   not re.search(r"\b(background|color|border-radius|box-shadow|font-size|font-weight|font-variant|opacity|filter|transition|outline|fill|stroke)\s*:", containers_layout_css))
ok("第三十一轮回归入云：20 条优化回归测试覆盖预览/批量/增量/筛选/拖拽/空态/系统/响应式/UIState/命令面板/性能无障碍",
   all(x in test_round31 for x in ("test_preview_drag_props", "test_incremental_keyboard_filter",
                                    "test_batch_drag_missing_templates", "test_system_responsive_commands_ui",
                                    "test_resize_and_perf_a11y", "METRIC 容器列表")) and
   "tools/test_round31.py" in cloud_branch_js and "round31" in cloud_regression_js)

ok("回声旧工程气泡/文字坐标同源：字体文件度量基线 + Text/RichText 换行 + DynamicBubble 九宫撑开 + 裁剪 + 右键预览尺寸",
   (ROOT / "frontend" / "js" / "domain" / "font-metrics.js").is_file()
   and (ROOT / "frontend" / "js" / "domain" / "echo-text.js").is_file()
   and (ROOT / "tools" / "fixtures" / "ascent-test.ttf").is_file()
   and all(x in read(JS / "domain" / "font-metrics.js") for x in ("hhea", "OS/2", "fsSelection", "ascentPx"))
   and all(x in read(JS / "domain" / "echo-text.js") for x in ("AVOID_START", "AVOID_END", "forceManual", "MW.EchoText"))
   and all(x in stage for x in ("_metricsByFamily", "baselineOffset(g, family, size)", "MW.EchoText.lines(chars, maxChars",
                                 "echoWrapModeOf", "dynamicBubbleMetrics", "dynamicHeaderMetrics", "drawDynamicBubble",
                                 "drawDynamicNineSlice(g, img, dx, dy, lay", "textClip", "plan.rows.slice(0,1)",
                                 "font:h.font||''", "if (effect === 'all') return start + eFrames"))
   and "Math.ceil(m.ascent * size" in stage and "height/2+center" not in stage
   and ".cv-bubble-preview { position: relative; display: inline-block; overflow: hidden; }" in read(ROOT / "frontend" / "css" / "core" / "layout" / "echo-normal.css")
   and "dynamicSample" in read(JS / "echo-normal.js") and "paintDynamicSample" in read(JS / "echo-normal.js")
   and "is_rich_text" in model and "pub is_rich_text: bool" in model
   and "width: min(560px, 92vw)" in read(ROOT / "frontend" / "css" / "core" / "layout" / "rgl-editor.css")
   and 'width="512" height="288"' in stage
   and "bubble_echo_parity" in cloud_branch_js and "bubble_echo_parity" in cloud_regression_js
   and "tools/fixtures/ascent-test.ttf" in cloud_branch_js
   and "回声旧工程气泡/文字坐标" in read(ROOT / "tools" / "test_bubble_echo_parity.py")
   and all(x in read(ROOT / "frontend" / "index.html") for x in ("js/domain/font-metrics.js", "js/domain/echo-text.js"))
   and read(ROOT / "frontend" / "index.html").index("js/domain/font-metrics.js") < read(ROOT / "frontend" / "index.html").index("js/stage.js")
   and read(ROOT / "frontend" / "movie.html").index("js/domain/echo-text.js") < read(ROOT / "frontend" / "movie.html").index("js/stage.js")
   and "font-metrics: sfnt hhea/OS-2" in read(ROOT / "tests" / "frontend" / "test_frontend_domain.mjs")
   and "echo-text: 回声 Text/RichText 换行" in read(ROOT / "tests" / "frontend" / "test_frontend_domain.mjs"))

ok("Demo 0.2.0 统一契约：四处版本号一致 + 默认 echo 皮肤 + AVG 纯视频定位 + perf-stage 收口",
   (lambda: (
       (lambda core_v, cargo_v, tauri_cargo_v, tauri_conf_v: (
           re.fullmatch(r"\d+\.\d+\.\d+", core_v or "") is not None
           and core_v == cargo_v == tauri_cargo_v == tauri_conf_v
       ))(
           (re.search(r"MW\.PRODUCT_VERSION\s*=\s*'([^']+)'", _raw(ROOT / "frontend" / "js" / "core.js")) or [None, ""])[1],
           (re.search(r'\[workspace\.package\]\s*\r?\nversion\s*=\s*"([^"]+)"', _raw(ROOT / "Cargo.toml")) or [None, ""])[1],
           (re.search(r'\[package\]\s*\r?\nname\s*=\s*"moworkshop-app"\s*\r?\nversion\s*=\s*"([^"]+)"', _raw(ROOT / "src-tauri" / "Cargo.toml")) or [None, ""])[1],
           (re.search(r'"version"\s*:\s*"([^"]+)"', _raw(ROOT / "src-tauri" / "tauri.conf.json")) or [None, ""])[1],
       )
       and 'default: "echo"' in _raw(ROOT / "frontend" / "skins" / "index.js")
       and not (ROOT / "frontend" / "js" / "dubbing.js").exists()
       and 'data-perf-quick="1"' in _raw(ROOT / "frontend" / "css" / "core" / "layout" / "perf-stage.css")
   ))(),
   "请检查 Cargo.toml / src-tauri/Cargo.toml / tauri.conf.json / core.js 版本号、echo 默认皮肤、dubbing.js 清理与 perf-stage 收口")

print(f"\n{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
