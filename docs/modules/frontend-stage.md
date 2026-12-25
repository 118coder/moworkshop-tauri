# 模块：前端舞台、专业画布、演出模板与出片（frontend-stage）

## 职责

负责所有「画面」相关前端能力：

- **舞台渲染（`stage.js` + `features/stage/*`）**：Canvas 2D 合成与播放，1920×1080 逻辑坐标；背景/立绘/气泡/道具/音乐/音效/镜头/天气/调色/闪白/震屏/故障/暗角/HP/骰子/聊天窗/标题/视频/粒子/幕布/转场/互动演出等绘制；按 `config.zorder` 逐槽位叠放；透明导出过滤 `layerAllowedFor`（组级+逐槽位）；独立 `amTransition`/`bbTransition`（Echo `MotionMethod.alpha` replace/delay/cross/black + cut + 公式）、常驻放置区间 `placementAm`/`placementBb`、交叉溶解 `amCross`/`bbCross`（`crossBlendFactors` 旧/新双画面混合）；视频超级键 `keyedVideo`（v2：HSV 色相/饱和度色度抠像 + RGB 距离近灰退路、保亮度溢色中和、边缘收缩/羽化、6bit 查找表缓存；`sampleKeyColor`/`sampleKeyBorder` 画面与边缘取色；舞台与离线出片共用）；缩略图（`renderThumb`）；文本测量/气泡换行/字体加载；命中检测（`hitTest`）；行内预览（`showLinePreview`）；离线出片用的 `movieFrame` 路径；声音（`MW.StageSound`）与音频包络，`Sound.tracks(seg)` 优先消费 `seg.audio`（延迟/SE-Voice 分类），旧数据回退原文解析。第四十四轮起 `stage.js` 只保留状态、时序、合成、事件与公开 `MW.Stage` API；17 个绘制/资源/交互/声音能力已拆到 `features/stage/*`（详见入口表与 [refactor-module-map.md](refactor-module-map.md)）。
- **专业画布编辑辅助（`stage-pro.js`）**：坐标可视化/构图检查/智能吸附/多选与组合变换/图层锁定/跨屏浮动工作区（副屏预览+时间轴）；检查器只读提示，只有用户主动拖动/对齐/缩放/改锁定时才写回媒体参数；覆盖层不进入导出/校样。
- **演出模板 v1（`scene-engine.js`）**：`<compose>:name=名称,time=(0,帧数),data={JSON}` 编解码（保留未知字段）、关键帧插值/采样（`pose`）、容器/分组校验（`validateGroups`）、裁剪/变速（`retimeRegion`/`retime`/`map_time`）、翻转轨道（`flipState`/`setFlipKey`/`trimFlipKeys`）、`project`/`framePlan`/`render`/`playCue` 等；通过 `MW.Rules` 调 WASM 共享规则。第 45 轮起 `pose` 会叠加 `MW.Features.Scene.PropTracks` 逐属性轨道（`layer.extra.animTracks`，旧 `layer.keys` 兼容），新增 `fx='adjust.layer'` 调整图层并导出 `E.adjustFields`。
- **演出台 / 模板编辑（`perf-stage.js`、`composer.js`、`containers.js`、`motion-tools.js`、`casting.js`、`reel.js`、`workbench.js`）**：效果库/参数/试用/插入/存预设（`MW.Perf`）、演出模板草稿与 `<compose>` 插入/更新（`MW.Composer`）、容器设置（上场/候场、系统容器、舞台即时预览、多选批量、快捷属性、拖拽替换排序、缺失素材联动、空态模板、最近收藏）、动作编辑器、镜头本、可拖拽面板拼桌（`MW.Workbench`）。
- **内置预设/模板（`crates/kernel/src/features/perf/builtin_items.rs`）**：由公开剧情播放器的立绘、背景与舞台演出参数整理转化（只取行为/参数/公式，不复制源码或素材；界面、代码与文档不出现来源项目名称），随 `/api/perf/catalog` 的 `items` 合并下发：42 个单效果预设（`preset.a.*` / `preset.b.*`）+ 11 个 `<compose>` 模板（`template.a.*` / `template.b.*`，角色/背景素材槽按 `current_diff` / `background` 绑定）。`MW.Perf` 预设库标识「内置预设」且不可删除；`MW.Composer` 模板列表分「内置模板 / 我的模板」，内置模板“复制打开”后另存为用户模板，删除内置条目由服务端返回 `E_BUILTIN` 拒绝。
- **光学/色彩/氛围预设（`optics.js`、`cine.js`、`film-color.js`、`lens-pixels.js`）**：镜头与后期参数、光影卷/分镜/文字演出预设、调色表（3D LUT 生成）、WebGL 像素通道（grade/lut/distort/sharpen/heat/ripple/crt/outline/halftone/dither/grain，2D 回退）。
- **图层/槽位规则消费（`echo-order.js`）**：默认 zorder、槽位解析、`effective`/`list`/`ensure`/`previewLayers`/`stagePhases`/`spriteLayer`/`bubbleLayer`，供舞台/缩略图/时间轴/普通模式预览共用。
- **离线出片绘制（`movie.js` + `movie.html`）**：隔离页面只做画面与混音，通过一次性 secret 通道接收快照、逐帧提交 PNG/JPEG 批次、提交 PCM 并报告完成/失败；不启动编辑器或自动保存。

## 入口文件

| 文件 | 角色 |
|---|---|
| `frontend/js/stage.js` | 舞台控制器/渲染入口（`MW.Stage = {textSample, bubbleText, applyEdits, editMediaEntry, init, resize, draw, renderThumb, proof, liveCues, visibleBubbles, frameAt, hitTest, fontFamily, blinkTick, mouthTick, renderFrame, prepareSeg, resolveLineFrame, showLinePreview, ...}`；`MW.StageSound`） |
| `frontend/js/features/stage/background-painters.js` | 已落地：程序化背景/天气粒子/确定性噪声工厂（`MW.Features.Stage.createBackgroundPainters(ctx)`） |
| `frontend/js/features/stage/bubble-geometry.js` | 已落地：气泡 Canvas 路径几何（圆角矩形+镜像尾巴，`createBubbleGeometry(ctx)`） |
| `frontend/js/features/stage/gif-frames.js` | 已落地：GIF 按项目全局帧取帧（`createGifFrames({assetURL,onReady})`：`isGif/preload/when/pending/frame/reset/stats`）；角色首次出场为时钟 0，跨句连续不从头，预热/截图/离线出片等待解码 |
| `frontend/js/features/stage/interactive-preview.js` | 已落地：互动面板示意预览；座位锚点/发言权交接对齐 `interactive.rs`，弱化公式复用 `MW.FrameLayout.ivState`（在 `system-panels.js` 之后、`scene-engine.js` 之前加载） |
| `frontend/js/features/stage/scene-prop-tracks.js` | 第 45 轮新增：可选逐属性关键帧轨道 `MW.Features.Scene.PropTracks`（数据存 `layer.extra.animTracks`；`x/y/s/r/o` 与 `params[键]` 独立求值/打点/删除/移位/重定时；不写字段时沿用旧 `layer.keys`）；`index.html`/`movie.html` 均在 `scene-engine.js` 前加载 |
| `frontend/js/features/stage/stage-assets.js` | 第四十四轮新增：素材查找/缓存、通配帧、语音包络、Spine/GIF 帧适配、场景预加载与逐帧依赖收集（`createStageAssets`） |
| `frontend/js/features/stage/stage-background.js` | 第四十四轮新增：背景选择、透明棋盘、纯色键、图片/GIF 落位与程序化背景分发（`createStageBackground`） |
| `frontend/js/features/stage/video-frames.js` | 第四十四轮新增：离线出片视频帧缓存、时点定位、视频源绘制与使用记录（`createVideoFrames`） |
| `frontend/js/features/stage/video-keying.js` | 第四十四轮新增：视频超级键 v2（HSV/RGB LUT、溢色抑制、边缘收缩/羽化）与画面/边缘取色（`createVideoKeying`） |
| `frontend/js/features/stage/video-playback.js` | 第四十四轮新增：视频元素生命周期、内置 impact/tone URL、预热/释放、settle 与末帧保留（`createVideoPlayback`） |
| `frontend/js/features/stage/post-fx.js` | 第四十四轮新增：离屏缓冲、像素/色彩后期、镜头叠加、瞬时特效与 22 种转场合成（`createPostFx`） |
| `frontend/js/features/stage/scene-effects.js` | 第四十四轮新增：Cue 驱动的立绘动作、情绪符号与前后景粒子（`createSceneEffects`） |
| `frontend/js/features/stage/sprite-renderer.js` | 第四十四轮新增：立绘位图/辉光/镜像/眨眼口型帧/联动图层与占位剪影（`createSpriteRenderer`） |
| `frontend/js/features/stage/scene-overlays.js` | 第四十四轮新增：骰子/HP 框、标题、道具、文字特效、字幕、构图网格与安全区（`createSceneOverlays`） |
| `frontend/js/features/stage/bubble-chat.js` | 第四十四轮新增：聊天记录窗外框、裁剪滚动消息列表、头像与嵌套气泡（`createBubbleChat`） |
| `frontend/js/features/stage/bubble-dynamic.js` | 第四十四轮新增：DynamicBubble 九宫绘制、拉伸布局度量与头部槽位（`createBubbleDynamic`） |
| `frontend/js/features/stage/bubble-hp.js` | 第四十四轮新增：HPLabel 比例解析与磁贴/条/染色文字绘制（`createBubbleHp`） |
| `frontend/js/features/stage/bubble-samples.js` | 第四十四轮新增：媒体面板/PR 文字 PNG/DynamicBubble 预览共用的文字与气泡采样、测量（`createBubbleSamples`） |
| `frontend/js/features/stage/stage-interaction.js` | 第四十四轮新增：舞台指针/键盘交互——选择、拖动/框选/吸附、中键平移、滚轮缩放与媒体位置写回（`createStageInteraction`） |
| `frontend/js/features/stage/stage-ui.js` | 第四十四轮新增：预览状态徽标（时间/fps/进度）、空场景提示与面包屑标签（`createStageUi`） |
| `frontend/js/features/stage/stage-sound-magic.js` | 第四十四轮新增：声音魔术师轨准备、解码缓存、Web Audio 分片调度与试听任务（`createSoundMagic`） |
| `frontend/js/features/stage/stage-sound-tts.js` | 第四十四轮新增：浏览器 SpeechSynthesis 对白朗读、音色/语速语调、分集跳过与暂停/恢复/取消（`createSoundTts`） |
| `frontend/js/domain/stage-math.js` | 纯领域：缓动、调色/镜头滤镜字符串、眨眼/口型时序、确定性随机/数值辅助（`MW.StageDomain`） |
| `frontend/js/echo-order.js` | 图层顺序/槽位真值消费（`MW.EchoOrder`） |
| `frontend/js/frame-layout.js` | 坐标/画布适配/可见区域/自动站位/交互矩阵（`MW.Coordinates`、`MW.FrameLayout`） |
| `frontend/js/stage-pro.js` | 专业画布编辑辅助（`MW.StagePro`） |
| `frontend/js/scene-engine.js` | 演出模板 v1 引擎（`MW.SceneEngine`） |
| `frontend/js/perf-stage.js` | 演出台控制器（`MW.Perf`）；只从 `/api/perf/*` 读目录/生成/解析 |
| `frontend/js/composer.js` | 演出台模板编辑/草稿/插入 `<compose>`（`MW.Composer`） |
| `frontend/js/containers.js` | 容器/候场设置（`MW.Containers`）：真实 1920×1080 舞台预览（拖动/滚轮缩放/双击归位、90% 安全区、预览帧自动打关键帧与单撤销）；Ctrl/Shift 多选和批量上场/候场、锁定/解锁、复制、删除、收藏、替换（单撤销点）；卡片增量 DOM + IntersectionObserver 懒缩略图，保留焦点与滚动；类型/状态/缺失/锁定/特效/系统/最近/收藏筛选与名称/类型/最近/收藏排序；x/y/缩放/旋转/不透明度及视频/音效音量/倍速/循环快捷属性与范围校验；系统容器独立 KPI 与“系统容器属性”视图；拖动卡片左侧手柄调整层级、拖快捷素材芯片/素材库 MIME 到卡片替换、同源引用询问只换当前或全部；缺失素材横幅/重定位；空态三步引导与对话/常驻/从剧本/战斗模板；键盘导航（方向键/Home/End/Space/Enter/Delete、`/` 聚焦搜索、Esc 清空筛选）、aria-live 与 roving tabindex；≤1100px 分类抽屉+底部属性、密度切换、栏宽拖动与偏好持久化（`mw.rack.ui.v2`） |
| `frontend/js/motion-tools.js` | 动作编辑器非破坏性工具（`MW.MotionTools.create`） |
| `frontend/js/casting.js` | 容器素材换角/偏移（`MW.Casting`） |
| `frontend/js/reel.js` | 镜头本（`MW.Reel`） |
| `frontend/js/workbench.js` | 拼桌/可拖拽布局（`MW.Workbench`） |
| `frontend/js/optics.js`、`cine.js`、`film-color.js`、`lens-pixels.js` | 镜头/光影预设、调色与 WebGL 像素通道 |
| `frontend/js/movie.js`、`frontend/movie.html` | 离线出片隔离页面与通道 |
| `frontend/js/studio-camera.js` | AVG 二维机位校样（与舞台共享预览） |
| `frontend/css/components/stage*.css`、`core/layout/stage.css`、`stage-pro.css`、`perf-stage.css`、`composer.css`、`containers.css`、`optics` 相关 | 舞台/演出台样式（严格分层） |

## 依赖

- **内核/服务 API**：`/api/compile`（Timeline/Segment/Cue/Scene）、`/api/perf/catalog|render|parse|save|delete|probe|videos`、`/api/movie`、`/api/asset?path=`、`/api/asset/frames`、`/api/audio/envelope|probe|convert`、`/api/rules`（WASM revision 校验）。
- **共享规则**：`MW.Rules`（WASM：坐标/模板/翻转/缓动/富文本样式）、`MW.EchoOrder`、`MW.Coordinates`/`MW.FrameLayout`、`MW.StageDomain`、`MW.CanvasFit`。
- **状态/事务**：`MW.S.doc/tl/time/selection/view/sound`、`MW.api`、`MW.on/emit`（`compiled`/`tick`/`selection`/`view`/`project` 等）、`MW.mark`/`mutateScript`/`compileNow`。
- **其它前端模块**：`MW.Dialogs`、`MW.Timeline`、`MW.Editor`、`MW.Panels`、`MW.Atelier`、`MW.CommandZh`、`MW.Preferences`。
- **浏览器能力**：Canvas 2D、WebGL2（`lens-pixels.js`）、Web Audio（`MW.StageSound`、`movie.js` OfflineAudioContext）、FontFace、DOMMatrix、ResizeObserver。

## 边界与不变量

1. **预览 = 出片**：`stage.js` 的 `draw`/`proof`/`renderFrame`/`movieFrame` 与普通预览共用同一场景数据和绘制逻辑；`movie.html` 只加载绘制所需脚本（`shared/utils.js`、`infra/http.js`、`core.js`、`echo-order.js`、`kernel-rules.js`、`frame-layout.js`、`domain/stage-math.js`、`features/stage/*`、`stage.js`、`preferences.js`、`film-color.js`、`lens-pixels.js`、`optics.js`、`cine.js`、`scene-engine.js`、`containers.js`、`dialog-design.js`、`studio-camera.js`、`movie.js`），顺序与 `index.html` 兼容。
2. **图层顺序**：绘制/缩略图/出片严格按 `EchoOrder.stagePhases(doc)` 返回的 `{key,index}` 顺序（`BG2/BG1/Am1..Am10/AmS1..AmS8/Bb/BbS1..BbS8`）；未知层忽略；`zorder` 未写的层不绘制；旧编译产物缺 `layer` 时用 `spriteLayer`/`bubbleLayer` 回退。立绘槽位来自内核 `SpriteState.layer`，不得前端按数组位置猜。
3. **坐标契约**：所有绘制在 1920×1080 逻辑坐标；`frame-layout.js` 的 `fit/fromClient/localPoint/fixedBubble/textOrigin` 走 `MW.Rules`；镜像/旋转/缩放的可见区域、命中检测、拖拽换算共用同一矩阵；显示 DPR/缩放不写回工程。
4. **透明/黑白蒙版图层过滤**：`stage.js` 的 `activeLayers` 支持组级（`bg/am/ams/bb/bbs/subtitle/fx`）与逐槽位（`am1..am10`、`ams1..ams8`、`bbs1..bbs8`；`AmS`/`BbS` 别名映射单槽），由 `layerAllowedFor(group, layer)` 逐层判断；只影响导出/蒙版/校样（背景关闭时清空画布保持透明），不改工程/关键帧；正常预览/出片默认全部绘制。`movie.js` 的 `format=matte` 在透明渲染后把 alpha 烘成黑底白剪影的 H.264 MP4（替代大体积透明 MOV，界面无 MOV 选项）。视频超级键/循环参数来自 `<fx:video.*>` 的 `key/keycolor/tolerance/softness/spill/loop`，由 `stage.js` 逐帧抠像；不写回原视频文件。
5. **编辑辅助不改工程**：`stage-pro.js` 的检查器/构图分析/坐标卡片/覆盖层只读；只有用户主动拖动、对齐、缩放、改锁定时才调用 `MW.Stage.applyEdits`/`editMediaEntry` 写回媒体参数（并记一次撤销）；覆盖层不进入导出画面。
6. **演出模板兼容**：`scene-engine.js` 解码/编码保留未知字段（版本/未来设置/图层未来字段）；未知版本/效果给诊断或抛错，不静默丢失；帧坐标整数、区间 `[入点,出点)`、关键帧帧内 clamp；容器/组合不能成环（`validateGroups`）；翻转 x/y 两轴独立、离散切换。
7. **效果真值在内核**：`perf-stage.js`/`composer.js` 不写死效果清单、参数或生成语法；只调用 `/api/perf/catalog`/`render`/`parse` 并用返回的 `line` 插入剧本；模板在确认后写成真实 `<compose>` 行，剧本仍是唯一事实来源。`MW.Perf.openAt`/`editLine` 负责定位锚点。
8. **演出台隔离**：`composer.js` 有独立草稿/撤销历史，未应用前不写 `S.doc`；`MW.Composer.unsaved` 参与切工程守卫；`MW.Atelier.practicing`/`S.ui.previewDoc` 时不能保存/导出（`core.js` 守卫）；离开 stage 模式时 `MW.Perf.exit()`/`MW.Composer.exit()` 清理。
9. **动作编辑非破坏性**：`motion-tools.js` 的候选时间/曲线/冲突比较在副本中进行，确认后一次事务写入/一次历史；不改未涉及图层。
10. **拼桌只改布局**：`workbench.js` 只调整现有面板盒子（二叉分栏树 + 浮动页组），保存面板标识/比例，不含工程内容；不搬走编辑器/画布/监听器。
11. **离线出片协议**：`movie.js` 只接受 `#<32位hex>` secret；通过 `X-Movie` 头与 `X-Sequence` 序号与临时服务通信；逐帧 `Stage.movieFrame` 并把帧批次按大小/数量阈值提交；`format=matte` 把选中图层 alpha 烘成黑底白剪影 H.264 MP4（界面无 MOV）；音频按 `[start,end)` 混音并保持变速/循环/淡入淡出/全局轨语义（通过 `Sound.tracks` 消费内核 `AudioEvent` 延迟/分类）；失败/取消不产出半成品；不启动编辑器/自动保存/实时播放。
12. **性能/渲染开关**：`S.view.quality`/`forceFullRes`/`targetScale` 决定预览缓冲分辨率（出片/全质量 1.0，否则约 0.5）；`gpu-mode.js` 只切合成层（`html[data-gpu]`），不改变任何工程数据/坐标/导出结果。
13. **WebGL 回退**：`lens-pixels.js` 每个预览尺寸复用离屏上下文；显卡不可用时 2D 路径仍能回放（文件头）。
14. **内置预设/模板只读**：内置条目来自内核静态清单，不写入用户 `projects/.moworkshop/presets.json`；用户同 id 保存可覆盖内置，删除覆盖后内置恢复；前端对 `builtIn:true` 条目隐藏删除/分享入口并提示「内置预设/模板不能删除」。
15. **容器设置（2026-12-23 第三十一轮）**：`containers.js` 只操作 `MW.Containers.isSlot` 素材槽与 `MW.SystemPanels` 系统容器；预览调用 `MW.SceneEngine.render` 并在浅副本上强制显示选中层及祖先链，不修改工程数据；拖动/滚轮改关键帧经 `change()` 只记一次撤销；系统性批量操作全部合并成一个撤销点；卡片节点按 id 复用不整块重建，缩略图用 IntersectionObserver 懒渲染；偏好保存在 `mw.rack.ui.v2`（密度/栏宽/折叠/筛选/收藏/最近），不写入工程文件；窄窗口（≤1100px）分类栏变抽屉、属性栏沉到底部。
16. **演出台布局（2026-12-21）**：左栏顶部为 2×2 栏目页签「模板制作 / 单句效果 / 我的预设 / 我的指令」；我的预设/我的指令用竖排卡片列表并可导入分享码/导出全部，原底栏 `#perfMine` 移除。右栏参数底部不再渲染“这段里已有的演出”。中栏下方 `#perfMini` 为本句时间轴与轨道预览：显示锚点台词时长、时间刻度、台词轨与演出轨（试用/正在修改的演出片段按实际开始帧排布，重叠自动分多行），拖动演出条会通过 `MW.mutateScript` 在对应行前维护 `<at>:time=(偏移,结束)` 写回剧本（保留 `track` 等参数），播放头与 `S.time` 同步，点击轨道空白可定位。

## 测试与验证

纯 Node/契约（无需浏览器）：

```bash
node tests/frontend/test_frontend_domain.mjs   # 19 个纯领域用例（含 stage-math/CanvasFit/MediaCodec/Shared/FontMetrics/EchoText 等）
node tools/test_kernel_rules.mjs        # WASM 规则：模板/翻转/缓动/富文本/坐标
node tools/test_scene_roundtrip.mjs     # 模板未知字段往返
node tools/test_scene_flip.mjs          # 翻转轨道独立/离散语义
node tools/test_coordinate_contract.mjs # 坐标 fit/fromClient 往返（10000 随机）
node --check frontend/js/stage.js
node --check frontend/js/domain/stage-math.js
for f in frontend/js/features/stage/*.js; do node --check "$f"; done
```

> 第四十四轮起，`stage.js` 的 17 个 feature 模块与既有 3 个模块都会由 `tools/check.py` 递归做 JS 语法检查；`tools/contract_review.py` 通过 `_BUNDLES` 自动把 `stage.js` 与 `features/stage/*.js` 合并后做静态断言，不需要手工把每个模块名加进契约。

真实浏览器（Playwright + 本机 Edge；需先构建服务端并设置环境变量）：

```bash
$env:MW_TEST_SERVER="E:\网页小工具\摸工坊\bin\moworkshop-server.exe"
$env:MW_TEST_FRONTEND="E:\网页小工具\摸工坊\frontend"
py -3 -B tools/test_scene_ui.py            # 演出台翻转/模板真实浏览器回归
py -3 -B tools/test_stage_coordinates.py   # 预览边界、气泡坐标、演出台右键（DPR 1/1.25/2）
py -3 -B tools/test_stage_editing.py       # 坐标可视化/构图/吸附/多选/锁定/副屏
py -3 -B tools/test_free_workspace.py      # 自由工作区/画布位置/拖动
py -3 -B tools/test_drag_gpu.py            # 拖拽视觉 + GPU 模式
py -3 -B tools/test_echo_layer_order.py    # 图层/槽位真实绘制顺序
py -3 -B tools/test_editor_enhancements.py # 角色上限/画布适配/MP4 黑白蒙版与逐槽位图层
py -3 -B tools/test_editor_ux.py           # 填充画布/恢复适配/时间轴图层控制/槽位徽标
py -3 -B tools/test_workspace_views.py     # 工作区切换
py -3 -B tools/test_richtext_rules_ui.py   # 富文本/描边/对齐
py -3 -B tools/test_movie.py <moworkshop.exe> [frontend]  # 离线出片（需 ffmpeg/Edge）
py -3 -B tools/contract_review.py          # 静态语义契约
py -3 -B tools/check.py                    # 静态+纯领域回归+递归 JS 语法+clippy+lib 测试
```

截图/视觉回归：

```bash
py -3 -B tools/ui_snapshot.py --only pro --base http://127.0.0.1:8787
py -3 -B tools/ui_preview.py --base http://127.0.0.1:8787 --only pro-stage,avg-debug,stage-perf
py -3 -B tools/ui_skin/ui_audit.py --base http://127.0.0.1:8787 --live --skin echo --theme dark
```

## 扩展点

- **新增舞台绘制能力**：领域数学/纯函数放 `frontend/js/domain/` 或 `crates/kernel/src/rules.rs`（若跨端共享，必须重建 WASM）；绘制逻辑按阶段放在 `stage.js`/`features/stage/*`；若涉及新 Scene 字段，先改 `model.rs` + `timeline.rs` + `validate`，同步 `movie.html` 依赖与 `docs/API.md`。
- **新增图层/槽位规则**：唯一真值在 `crates/kernel/src/domain/layers.rs`，同步 `frontend/js/echo-order.js`、`stage.js`/`timeline.js`、`export.rs`，补 `test_echo_layer_order.py` 与 `contract_review.py`。
- **新增演出模板能力**：先在 `rules.rs` 实现 `decode/encode/pose/flipState/frame/validateGroups/retime*` 协议并加 Rust 单测，重建 WASM；`scene-engine.js` 通过 `MW.Rules.call` 暴露/包装；同步 `test_scene_roundtrip.mjs`/`test_scene_flip.mjs`/`test_kernel_rules.mjs`。
- **新增演出效果 UI**：在 `perf.rs` 注册 `EffectDef`；`perf-stage.js` 渲染目录/参数；若需专用参数编辑器可在 `optics.js`/`cine.js`/`stage-pro.js` 加预设/预览，但不要把效果语义写死到前端。
- **新增离线出片选项**：同步 `crates/server/src/movie.rs`、`frontend/js/movie.js`、`dialogs.js` 请求层、`moworkshop_render` schema、`docs/API.md` 和 `tools/test_movie.py`；保持通道 secret/序号与「成功才发布」。
- **舞台模块修改入口**：`stage.js` 只负责状态/时序/合成与公开 `MW.Stage` API；具体绘制改 `frontend/js/features/stage/` 对应模块（资源→`stage-assets.js`，背景→`stage-background.js`，视频→`video-*.js`，后期/转场→`post-fx.js`，立绘→`sprite-renderer.js`，气泡→`bubble-*.js`，交互→`stage-interaction.js`，声音→`stage-sound-*.js`）。新增同类能力必须建 `createXxx(ctx)` 工厂，在 `stage.js` 注入依赖，按依赖顺序在 `index.html`（如出片也要用则同时改 `movie.html`）的 `stage.js` 之前加载，并在 [refactor-module-map.md](refactor-module-map.md) 与 `docs/FILE_MAP.md` 登记；不要继续把大段绘制塞回 `stage.js`。


## 第三十四轮 · 演出与独立编排

组合使用 `ShowRecipes.stack` 生成独立效果层，内层延长只保持切点处的场景和角色，不重排旧关键帧。外层一条 `<compose>`。演出台只在明确应用时更新原行，原行变更则保留草稿。多人示意用 `InteractivePreview`，实际席位由内核 `arrange_dialog` 决定。

## 第四十三轮（2026-12-24）· 气泡/文字坐标与回声同源

- **字体度量与基线**：`frontend/js/domain/font-metrics.js`（`MW.FontMetrics`）解析 sfnt 的 `head`/`hhea`/`OS/2`，按 FreeType 规则取 ascender（`OS/2.fsSelection` bit7 置位用 typo 度量），`ascentPx = ceil(ascent/upm*size - 1e-4)`、`lineHeightPx = ceil((ascent+descent)/upm*size - 1e-4)`。`stage.js` 的 `loadFontMetrics` 在默认思源字体和自定义字体加载时解析度量并缓存到 `_metricsByFamily`；`baselineOffset(g,family,size)` 返回 ascent（与 `lineDistance` 无关，无度量才回退 Canvas），`bubbleFontHeight(g,family,size)` 返回 `(ascent+descent)` 取整。默认字体路径 `SourceHanSansCN-Regular.otf`（可带 `./`/`/`/`assets/`）直接映射内置字体栈 `FONT_STACK`。
- **换行**：`frontend/js/domain/echo-text.js`（`MW.EchoText.lines`）实现回声规则；`stage.js` 的 `layoutText` 在 `echoPlain`/`echoRich` 模式调用它，`echoWrapModeOf(b)` 依据 `isRichText`/glyphs/样式段判定富文本，`bubblePlan` 把 `^` 开头传给 `forceManual`。非回声（宽度）模式保持原换行逻辑。
- **DynamicBubble**：`dynamicBubbleMetrics(g,b,img,textOverride)` 用缩放后尺寸 `mw=trunc(natW*scale)`/`mh=trunc(natH*scale)` 与缩放九宫刻度 `x1/y1/x2/y2`，文本撑开 `xlim/ylim`，`fit_axis` 固定对应轴；`dynamicHeaderMetrics` 在 `ht_pos > mt_end` 时把头部顺移到扩展区。`drawDynamicNineSlice` 将缩放刻度换算为原图源坐标，`collage` 按缩放源块平铺裁剪，`stretch` 拉伸；`drawDynamicBubble` 裁剪到 `lay.W/H`，绘制正文各行与头部。`drawBubble` 在图片模式/透明 `shape='none'` 且 `w/h>0` 时把文字裁剪到 `b.x/b.y/b.w/b.h`，选择框在恢复裁剪后绘制。
- **头部/效果/右键预览**：头部只取 `plan.rows.slice(0,1)`，字体独立用 `h.font||''`；`bubbleFullFrame` 对 `effect='all'` 返回 `start + eFrames`（仅 `w2w`/`l2l` 按字/行累加）；`showLinePreview` 画布 `512×288`，`frontend/css/core/layout/rgl-editor.css` 的 `.rgl-linepreview` 宽 `min(560px,92vw)`、最大 600px。
- **导出接口**：`MW.Stage.dynamicSample`/`paintDynamicSample` 暴露给普通模式媒体预览；`renderThumb`/`renderFrame`/`movieFrame` 仍走同一 `bubblePlan`/`drawBubble`。
- **测试**：`tests/frontend/test_frontend_domain.mjs`（19 passes）、`tools/test_bubble_echo_parity.py`（8 项）、`tools/test_stage_coordinates.py`、`tools/test_free_workspace.py`、`tools/test_movie.py`。
- **已知近似**：`crates/kernel/src/features/export/pr_geom.rs::dynamic_bubble_target_dims` 的 PR/XML 导出尺寸仍是近似换行/1.25 行高，不影响舞台/预览/在线出片。

> 第四十三轮测试入口：`tools/test_bubble_echo_parity.py` 已登记 `tools/cloud_branch.py`（`FILES` + `BINARY` 含 `tools/fixtures/ascent-test.ttf`）与 `tools/cloud_regression.py` 的 `stage` 组；`node tests/frontend/test_frontend_domain.mjs` 为 19 passes；`py -3 -B tools/contract_review.py` 为 148 项。

## 第四十四轮（2026-12-24）· 舞台控制器拆分为 17 个 feature 模块

- `frontend/js/stage.js` 从 5049 行降到 2558 行，只保留状态、播放时序、场景合成、`readyFrame`/截图/出片入口与 `MW.Stage`/`MW.StageSound` 公开 API；17 个新模块全部通过 `MW.Features.Stage.createXxx(ctx)` 工厂注入依赖，旧模块 `background-painters`、`bubble-geometry`、`gif-frames` 与 `interactive-preview` 保持原路径。
- 加载顺序：`index.html` 在 `stage.js` 之前先加载 `background-painters` → `bubble-geometry` → `gif-frames`，再依次加载 `stage-assets` → `stage-background` → `video-frames` → `video-keying` → `video-playback` → `post-fx` → `scene-effects` → `sprite-renderer` → `scene-overlays` → `bubble-chat` → `bubble-dynamic` → `bubble-hp` → `bubble-samples` → `stage-interaction` → `stage-ui` → `stage-sound-magic` → `stage-sound-tts`；`movie.html` 用同一顺序加载除 `interactive-preview` 外的全部舞台模块。
- 修改入口与逐模块职责、测试对应见 [refactor-module-map.md](refactor-module-map.md) 的「stage.js → features/stage/」表；涉及 `movie.html` 也使用的模块时必须保持两页脚本顺序一致。
- 回归基线：本机 `node tests/frontend/test_frontend_domain.mjs` 19 passes、`py -3 -B tools/contract_review.py` 148 项、JS 165 个脚本语法通过；`test_stage_coordinates.py`、`test_echo_layer_order.py`、`test_bubble_echo_parity.py`、`test_movie.py` 等浏览器/出片回归通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。

## 第四十五轮（2026-12-24）· 逐属性关键帧轨道与调整图层

- **逐属性轨道（`features/stage/scene-prop-tracks.js`）**：新增 `MW.Features.Scene.PropTracks`，数据可选存于 `layer.extra.animTracks`：`{x?,y?,s?,r?,o?,params?:{键:{keys:[{t,v,e,kid}]}}}`。`evalTrack` 按 `t` 二分定位、缓动名映射到 `MW.Rules.call('ease', {name,p})`（`保持` 不插值）；`apply(layer,t,base,rule)` 只替换有独立轨道的属性，不修改入参对象；`setKey/remove/shift/retime` 供容器时间轴小时钟与裁剪/变速使用。未写 `animTracks` 的旧图层完全沿用 `scene-engine.js` 的 `layer.keys` 联合关键帧，`<compose>` 编解码保留 `extra` 原样往返。
- **调整图层（`scene-engine.js`）**：`fx='adjust.layer'`（`type='效果'`、`target=0`）在绘制顺序上作用于其下方全部合成结果；参数 `hue`（-180..180）、`saturation`（0..400）、`exposure`（-4..4 EV，映射 `brightness(2^ev)`）、`contrast`（0..300）、`blur`（0..80px）、`glow`（0..100px）存 `layer.p`，可用逐属性轨道/旧关键帧打点；半透明结果走同一交叉淡化。`E.adjustFields` 导出字段定义供检查器与 `features/composer/timeline-props.js` 共用。仅前端模板引擎，不改 Rust/共享规则、不需要重建 WASM。
- **出片兼容**：`movie.html` 在 `cine.js` 后、`scene-engine.js` 前加载 `scene-prop-tracks.js`（共 47 个外链脚本），离线出片与预览使用同一 `pose`/`adjust.layer` 路径；素材库/容器时间轴 UI 模块不进入 `movie.html`。
- **回归**：`tools/test_round45_ui_ae.py` 覆盖小时钟开/关、逐属性关键帧插值、`compose` 往返与调整图层渲染；已进云端 `editor` 组与 `cloud_branch.py` `FILES`。


## 第四十六轮（2026-12-24）· 互动立绘归一化 / 手动微调 / 退场预设渲染

- **新增 `frontend/js/features/stage/portrait-normalize.js`**（`MW.Features.Stage.PortraitNorm`）：统一互动立绘几何。`bounds(img)` 128×128 透明度采样（同时维护 `edgeMasks`，`FrameLayout.bounds/isMatte` 委托它）；`isNaturalInteractive(sp)` 只认内核互动座位写入的 `fit='natural' && anchor='interactive-bottom'`；`manual(sp)` 从 `doc.media` 对应 Animation/Sprite 读取 `interactive_dx/interactive_dy/interactive_scale`（仅互动座位/height 互动立绘生效，剧本显式摆放/保留原位的 natural 立绘不套用）；`geometry` 把可见内容底部中心落在 `(sp.x+dx, sp.y+dy)`、可见高度归一到 `1000×sp.scale×interactive_scale`（整图绘制框按透明边界反推）；`effective/box/visibleBox` 供布局/绘制共用。
- **加载顺序**：`index.html` 与 `movie.html` 均在 `js/frame-layout.js` 之前加载 `js/features/stage/portrait-normalize.js`（`frame-layout.js` 在运行时委托；`portrait-normalize.js` 不依赖 DOM 初始化）。
- **`frame-layout.js`**：`box(sp)` 对互动立绘返回归一化可见框（height 互动叠加手动 dx/dy/scale）；`motion()` 互动立绘以座位底部中心（含手动偏移）为旋转/缩放/退场滑动轴心；`ivState()` 从 `interactive.weaken` 的 `exit:<mode>` 读取退场预设：`instant` 不产生帧、`fade` 只淡出、`slide` 只滑出、`slidefade` 滑出并淡出（缺省向后兼容）；退场中的精灵不再叠加待命后退 `backDx`/下沉 `downDy`。
- **`features/stage/sprite-renderer.js`**：`drawSpriteBitmap` 接受 `geom` 参数，按归一化整图框绘制并复用给眼睛/嘴部图层；`drawSprite` 对 height 互动立绘应用手动缩放/偏移，镜像轴心与占位剪影也使用同一几何/可见框，保证盒子与画面一致。
- **`features/echo-normal/props-form.js` / `echo-normal.js`**：Animation 与 Sprite 属性面板新增「互动定位微调」组（水平偏移 X / 垂直偏移 Y / 缩放倍率，默认 0/0/1）；写回媒体定义即持久化并触发编译/重绘；`interactive_scale` 步进默认 1、下限 0.02。
- **回归**：`tools/test_round46_ui_interactive.py` 覆盖 natural 归一化框、手动字段写回与生效、退场 fade/slide/slidefade/replace 与覆盖回退；已登记云端 `editor` 组与 `cloud_branch.py` `FILES`。

## 第四十七轮（2026-12-24）· 演出台 AE 化重构

- **分层与加载**：`frontend/js/features/composer/` 由 1 个模块增至 5 个：`scrub-number.js`（`MW.Features.Composer.ScrubNumber`）、`comp-tabs.js`（`createCompTabs`）、`rack-hall.js`（`RackHall`）、`ae-panels.js`（`AePanels`），均在 `index.html` 的 `containers.js`/`composer.js` 之前加载；`timeline-props.js` 保持原位。`movie.html` 不加载编辑器模块；`scene-engine.js` 的 `framePlan` 仅在存在 `layer.extra.solo` 时做独奏过滤（保留独奏层、子层及指向它们的局部效果），旧模板不受影响。
- **两层工作流**：顶部 `#cmTabsBar` 常驻「首页：容器与模板」（`page='rack'`）；双击容器卡或编辑时间轴会为容器打开独立图层标签（`compTabs.openLayer`），可多标签切换/关闭并记住每标签播放头；标签只控制编辑视图，不删除容器；`replace()` 时重置标签。
- **首页容器大厅（`containers.js`）**：`#crGrid` 内分为实体容器（`.cr-sec-entity` 的 `.cr-card` 网格）、系统容器（`.cr-sec-sys`，沿用旧 `.cr-card` 与筛选/批量逻辑）和系统交互模板（`.cr-sec-tpl`，`RackHall.templateCardHTML` 输出 `.cr-sys-template` 线框卡片）。模板点击走 `sysTemplate:<panelId>` 添加或聚焦对应系统容器；悬停 400ms 后线框座位/波形/胶片/滑块用组件层 CSS keyframes 微动；卡片左上 `.cr-status` 显示已上场/候场/已启用。系统数值参数 `data-scrub` 拖动时仅更新 `l.p`、`updateSys`、卡片摘要和示意预览，不重建输入框，松手才提交；面板长说明改为 `.cr-tpl-help` 的 `title` 提示；详情栏默认宽 360。
- **AE 四象限**：左栏「图层」页签改为 `容器/素材箱` 角色 → 角色分支 → 差分/容器行的可拖拽树（`data-slot-drag`），并按角色/类型折叠（`libClosed`）；「效果预设」顶部新增动作预设（`motionPreset:<id>`）。中间 `#cmStage` 外 `#cmViewport` 支持滚轮 50%–400% 缩放（`view` → `transform: translate scale`、`#cmViewZoom` 重置）、空格+左键或中键平移；选区渲染 8 个 `.cm-h-*` 缩放/旋转控制点、`#cmAnchor` 锚点与 `#cmMotionPath` SVG 轨迹（取旧 `keys` 与逐属性 `x/y` 轨道时间的并集）。右栏 `#cmControls` 用 `AePanels.effectCardHTML` 渲染可折叠特效堆栈（主特效 `data-param` 兼容旧选择器，其余 `data-fx-param="id:key"`；每个数值参数有 `.cm-fx-watch` 码表开关独立逐属性轨道，主数值保留旧 `[data-cm="animate:key"]` 兼容按钮；卡片可拖拽或 ↑↓ 重排）。
- **AE 时间轴**：图层行高 26px、属性行 23px；图层标签列 208→280px，加入展开/显隐/独奏/锁定/类型色标/名称（双击 `data-layer-name` 改名）/调整图层、混合模式 `[data-row-blend]` 与父级 `[data-row-parent]` 选择；属性值输入改 `data-scrub` 文本输入（`ScrubNumber` 统一绑定，拖动预览通过 `applyScrubPreview` 只走 `sync()`，松手/回车产生一次 `remember()` 撤销点，拖动期间 `scrubActive` 阻止重复入栈）。关键帧圆点右键菜单（`.cm-dot` 与 `.cm-prop-dot[data-prop-key]`）可切换 `E.curves` 缓动或删除；P/S/R/T 展开并滚动到位置 X/缩放/旋转/不透明度行，J/Shift+J 在旧关键帧与逐属性轨道时间的并集上跳转。
- **基础组件与数据**：`ScrubNumber` 支持左右拖动（Shift 10×、Alt/Ctrl 0.1×）与 `+ - * / ()` 算式回车；调整图层仍为 `type='效果'`、`fx='adjust.layer'`、`target=0`；参数码表使用 `layer.extra.animTracks.params[key]`，旧 `layer.keys`/`p` 完全兼容；预设 `motionKeys` 生成关键帧并合并进 `layer.keys`，后续可在时间轴继续编辑。
- **回归**：`tools/test_round47_stage_ae.py`（云端 `editor` 组），覆盖首页大厅分区/线框悬停/模板添加/系统数值拖动与算式、合成标签、独奏/混合/父级/改名/缓动菜单、属性拖拽单撤销/算式、动作预设与运动路径、八向控制点、缩放/空格平移、特效卡片折叠/参数/码表/拖拽排序、旧数据兼容。已知边界：锚点位置固定为选区中心（视觉锚点），不新增锚点数据字段；暂不提供节点图/曲线编辑器（按规格保持预设曲线）。

## 第五十六轮（2026-12-24）· 演出台面板收敛与 AE 基础图层

- **系统交互模板独立编辑台**：新增 `frontend/js/features/composer/system-template-studio.js`（`MW.Features.Composer.createSystemStudio(ctx)`），由 `containers.js` 在 `sysTemplate` / `sysStudio` / 详情栏「独立编辑与实时预览」打开。全屏弹窗（`#cmSysStudio`，挂 `document.body`）左栏参数（`data-ss`、ScrubNumber 算式/拖拽、枚举/角色/颜色/附加指令/指令预览/还原默认/写入剧本），右栏实时预览：互动模板复用 `MW.InteractivePreview`（同内核座位公式 + 说话座位切换）；画面类目录模板用 `MW.SceneEngine.render` 合成示例背景与真实效果；声音模板用参数驱动波形/脉冲示意。改动走 `beginEdit/change` 同一撤销栈；关闭后回到容器设置且参数保留。加载顺序在 `index.html` 的 `containers.js` 前（`ae-panels.js` 后），`movie.html` 不加载。详情栏原 `data-sys` 参数面板保留以兼容旧回归，仅新增独立入口。
- **AE 图层挂载特效控件（按 AE Effect Controls 心智）**：保留 `adjustmentStack` 右侧特效控件堆栈——一个图层（`target` 指向该层）可叠加多个特效（如色相/饱和度/曝光/gamma 等），在右侧按顺序开关、拖拽/↑↓ 排序、调参、重置、删除；主特效参数用 `data-param`，其余用 `data-fx-param`，码表/旧 `animate:<key>` 兼容按钮保留。时间轴继续把挂载在图层上的 `color.*` 子效果默认折叠进所属图层行，显示 `fx N` 角标，并提供 `fx 子层` 按钮展开/收起子层行；展开后可拖片段裁剪各子效果区间。`features/composer/timeline-props.js::propsFor` 继续在目标图层展开时列出已挂载特效的数值参数行。只有全局调整/预设（`target=0`，如 `adjust.layer`、`transform.flipX/flipY`）和动作/镜头等本来就独立的效果作为单独效果图层行。兼容层：`layer.target` 局部挂载语义不变；右侧去重只移除与时间轴重复的入出点/翻转/关键帧录制/变换数值/混合/父级下拉，不会取消效果挂载。
- **右侧卡片去重**：`composer.js::inspector` 移除入/出点（`data-time`）、翻转关键帧与混合模式、关键帧条（`cmKeyBtn`/前后/删除）、变换数值（`data-pose`）、到下一帧缓动、淡入按钮、所属组合下拉（混合/父级/逐属性数值/关键帧留在时间轴）。右侧仅保留名称、素材/文字/音色、视频抠像等核心参数、纯色颜色、空对象说明、组合操作与独立特效参数卡；模板外部控制/区域保留在底部。
- **翻转预设化**：`composer.js` 注册 `transform.flipX` / `transform.flipY` 预设定义（`tag='transform'`，无参数）；`scene-engine.js::effect` 按中心镜像下方已合成画布（半透明共用交叉淡化），作为独立 `type='效果'`、`target=0`、满区间图层。入口：效果预设「变换预设」、FX 控制台（`spfz`/`czfz`/「翻转」）、图层/时间轴右键预设；`template-preview-modal.js` 移除零散翻转按钮。旧 `layer.flip/flipY/flipKeys` 与 `action('flip')/('flipY')/('delFlip')` 仅保数据兼容与旧轨道圆点，不再提供新 UI 按钮。
- **时间轴空白区右键（仿 AE 新建图层）**：`features/composer/layer-groups.js::buildTimelineMenu` 在 `#cmTracks` 空白区/时间尺右键提供 `新建图层 ▸`（调整图层 / 纯色图层 / 空对象，含容器二级）、`新建预设效果 ▸` 与顶部快捷项。`composer.js` 新增 `solidLayer`：`type='场景'`、`src='#rrggbb'`、`extra.isSolid`，`scene-engine.js::content` 直接填色并支持变换/区间/混合，容器卡片/左树显示纯色块，右侧 `[data-solid-color]` 改色；`nullObject`：`type='组合'`、`extra.nullObject`，仅作父级变换控制点（不直接绘制，选择框为小方点，子层仍走同一组合缓冲跟随父级矩阵），右侧不显示「进入组合」。
- **回归**：更新 `tools/test_round47_stage_ae.py`、`tools/test_scene_ui.py`；新增 `tools/test_round56_stage_ae_cleanup.py`（登记 `tools/cloud_branch.py` `FILES`、`tools/cloud_regression.py` `editor` 组）。

## 第五十七轮（2026-12-25）· 演出台与时间轴优化（滚动保持 + AE 标点/跳转/右键）

- **切换容器不再跳顶**：`containers.js::reset()` 保留当前 `#crGrid.scrollTop`；`refresh()` 在重建面板前记录并恢复网格与详情滚动；`renderDetails()` 重建详情 HTML 前后保存/恢复 `scrollTop`；捕获阶段监听 `#crGrid` 滚动持续更新 `gridScroll`。`composer.js::inspector()` 恒保留 `#cmControls.scrollTop`；`motion-tools.js` 的聚焦调用改用 `focus({preventScroll:true})`。
- **红框冗余按钮清理**：删除工具条 `markIn`（入点）/`markOut`（出点）/`key`（◆ 打点）/`easyEase`（缓动）/`copyKey`（复制帧）/`pasteKey`（粘贴帧）与 `#cmFxConsoleBtn`（fx 控制台）/`#cmShowFxRows`（fx 子层）共 8 个按钮，移除 `fxConsole` 分支和残余 CSS；能力保留在右键菜单、快捷键（I/O、F9、Ctrl+C/V、Ctrl+Space）与图层行角标（点击 `fx N` 角标展开/收起 fx 子层）。
- **缓动收口到关键帧右键**：时间轴 `.cm-dot`、属性轨道 `.cm-prop-dot` 与图形编辑器 `[data-g-kf]` 右键统一提供 AE 语义菜单：跳转到该帧、缓入缓出（Easy Ease，F9）、缓入（Ease In，Shift+F9）、缓出（Ease Out，Ctrl+Shift+F9）、线性（Linear）、保持（Hold）、急停（Snap）、弹跳（Bounce）、删除该关键帧；当前曲线有 ✓。图形编辑器移除缓动下拉与点击循环，只做速度曲线预览与定位。
- **标点 / 标记**：`motion-tools.js::marker()` 支持新增/编辑名称与帧号、删除；标记标签点击跳转、双击/右键编辑、右键菜单（跳转/编辑/删除）；当前帧标记高亮；工具条增加 `添加标记`，快捷键 `M` 添加、`Shift+M` 下一标记、`Ctrl+Shift+M` 上一标记。
- **播放头拖拽增强**：时间尺任意位置、属性空轨、时间轴下方空白区都可按住拖动播放头（不抢片段/关键帧/按钮/输入框）；时间尺上新增常驻 `#cmScrubGrip` 拖动手柄；拖动时 `body.cm-scrubbing` 高亮游标并显示 `#cmScrubTip`（秒 + 帧）；播放头线 `#cmNeedle` 提升到时间尺之上并保留三角指示。
- **跳转与右键**：工具条增加 `◀ 关键帧 / 关键帧 ▶ / ◀ 标记 / 标记 ▶`；`J/K` 记上一/下一关键帧（`Shift+J` 兼容下一关键帧），`PageUp/PageDown` 逐帧、`Shift+PageUp/Down` 十帧、`Home/End` 首尾；图层右键「排列与时间 ▸」增加把图层移到播放头、跳到图层入点/出点，「整理与视图 ▸」增加上一/下一关键帧与展开/收起 FX 子层；时间轴空白右键增加「在此帧添加标记」、上一/下一标记与 fx 子层开关。
- **回归**：新增 `tools/test_round57_stage_ae.py`（云端 `editor` 组 + `cloud_branch.py` `FILES`）；更新 `tools/test_round47_stage_ae.py`、`tools/test_round56_stage_ae_cleanup.py`（fx 子层改点角标、关键帧右键改 AE 标签）。已知边界：`K` 现按 AE 习惯用于下一关键帧，记录关键帧仍用图层右键/属性码表；时间轴右键的标点/关键帧菜单只作用于工程 `doc.markers` 与现有 key 数据，不新增图层级标记字段。

### 第 57 轮补充（2026-12-25）· 属性面板对齐 AE 变换组

- **工具条再收敛**：移除上一节新增的 4 个文字导航按钮（`prevKey/nextKey/prevMarker/nextMarker`）；关键帧跳转回到 AE 式「属性行内导航」，标记跳转保留 `M / Shift+M / Ctrl+Shift+M`、点击标记标签与右键/空白菜单。
- **AE 式属性区**（`features/composer/timeline-props.js::rowsHTML`）：图层展开后先显示 `变换` 组行（`data-prop-group`，可折叠 `toggleTransform:<id>` + 右侧 `重置` `resetTransform:<id>`），组内五个变换属性（位置 X/Y、缩放、旋转、不透明度）缩进显示；每个属性行左侧为 `◀`（上一关键帧 `propPrev:<id>:<token>`）、秒表、`▶`（下一关键帧 `propNext:<id>:<token>`），中间属性名，右侧蓝值输入；无上一/下一帧自动禁用并在 `sync()` 随播放头更新。重置会同时清掉 `x/y/s/r/o` 独立属性轨道并回到居中/100%/0° 状态。
- **测试**：`test_round57_stage_ae.py` 增加变换组存在/五个属性行、属性行 ◀▶ 跳转及禁用态、组折叠/展开、重置；不再断言工具条有 4 个文字导航按钮。已知边界：锚点仍为画布中心固定值，不新增锚点编辑字段；位置 X/Y 仍分两行显示（数据与属性轨道保持独立）。

## 第五十八轮（2026-12-25）· 容器首页归属 + 系统模板 + 我的模板页 + 秒表自动打点

- **首次打开默认容器首页**：`composer.js` 初始 `page='rack'`、`exit()` 复位 `page='rack'`；进入演出台（含草稿恢复）先展示容器首页 `#cmRack`，不再直接落到时间轴；显式 `edit(line)` / 双击容器卡片 / `page:edit` 才进入时间轴。
- **内置演出模板迁入系统容器区**：`containers.js` 把 `cr-sec-builtin` 从顶层独立分区改为 `cr-sec-sys` 系统容器区内的 `.cr-builtin`（标题「系统内置演出模板」），只在 `group=全部/系统` 且无筛选时显示；点左侧「系统容器」时即使 0 个系统容器实例也显示内置模板与系统交互模板，不再落到「没有符合条件的容器」空态；真正无容器且 `全部` 时仍保留三步开始空态与快速模板按钮（`forceTemplates` 仅 `group===SYS`）。
- **效果预设 → 演出编辑**：顶部三选项卡改为 `容器设置 / 演出编辑 / 我的模板`；左侧库页签同步显示「演出编辑」；右侧/图层按钮与右键文案改「打开演出编辑」；动作 id `tab:效果预设`/`libTab:效果预设` 保留兼容。
- **我的模板独立管理页**：顶部「我的模板」改走 `page:templates`（`openPage('templates')`），渲染 `#cmRack .cm-tpl-page`，隐藏时间轴/库/检查器；只列出自存模板卡片（预览/套用副本/换角套用/删除/导入导出/保存当前为模板）与剧本中的演出列表；点卡片先弹模板预览与容器替换弹窗，不直接进时间轴。旧 `tab:我的模板` 动作重定向到该页；`save()` 不再把左库切到 `我的模板`。
- **秒表多点交互**：属性行 `◀ 秒表 ▶` 放大并增强可点区；秒表开启时当前帧高亮 `.at`，提示「移动播放头并修改数值会自动打点」；实测开启后在 15 帧改值会自动追加第二个关键帧并产生插值，关闭秒表移除该属性轨道并保留当前值。`sync()` 同步 `.on/.at` 与 `◀/▶` 禁用态。
- **回归**：新增 `tools/test_round58_stage_home.py`（云端 `editor` 组 + `cloud_branch.py` `FILES`）；更新 `test_round30.py`、`test_workspace_views.py`、`test_editor_fixes.py`（内置模板改在容器首页系统区验证）。

## 第五十九轮（2026-12-25）· 模板区只归系统容器 + 剧本入口回首页 + ◆ 当前帧打点

- **模板区块只在「系统容器」显示**：`containers.js::cards()` 的 `showTpl` 改为 `group===SYS`（不再包含「全部」）；切到其他分类时同步清空 `.cr-builtin` 与 `[data-cards="tpl"]` 的旧 DOM。全部容器首页只看实体容器/系统容器实例，点左侧「系统容器」才出现「系统内置演出模板」与「系统交互模板」；在系统分类点模板添加系统容器后保留分类（`reset(id,true)`），不会跳回全部把模板区收掉。
- **从剧本点演出台回容器首页**：`composer.js::edit(line,atFrame)` 改为 `page='rack'` 并 `compTabs.activate('home')` 后进入，加载对应 `<compose>` 行但停在 `#cmRack`；要进时间轴由用户双击容器卡片/点「编辑时间轴」/`page:edit` 显式进入。`test_scene_ui.py` 中需要继续操作时间轴的步骤补了显式 `page:edit`。
- **AE 式 ◆ 当前帧打点**：属性行在 `◀ 秒表 ▶` 右侧增加 `◆`（`propKey:<id>:<token>`，`#i-keyframe`）：不动数值也能在当前帧打关键帧；未开动画时自动开启并打首点，已动画时追加当前帧点，当前帧已有关键帧再点只移除该点（移除最后一个则关闭动画并保留当前值）。秒表仍保持 AE 语义：开启打首点、移播放头改值自动追加、再点关闭动画。重置改为 AE 式蓝色文字按钮，关键帧导航/秒表颜色统一为 `--cm-kf-blue`，`sync()` 同步 `◆` 的 `.at` 与提示。
- **回归**：扩展 `tools/test_round58_stage_home.py`（全部首页无模板、系统分类才有、剧本入口 `edit()` 落 rack、◆ 连打三点/移除当前点）；更新 `test_round45_ui_ae.py`、`test_round47_stage_ae.py`、`test_round56_stage_ae_cleanup.py`、`test_editor_fixes.py`、`test_scene_ui.py` 先点「系统容器」或显式进时间轴。

## 第六十轮（2026-12-25）· 演出台 AE 化全面落地

- **真实级联菜单与顶菜单栏**：`dialogs.js::showContext` 支持递归 `children`、`swatch` 色标与 `checked` 勾选（`ArrowRight`/`ArrowLeft`/`Escape` 逐级导航，保留 `data-act` 与 `class="ctx-menu"` 契约）。新增 `features/composer/ae-menubar.js` 提供 `文件/编辑/合成/图层/效果/动画/视图` 7 菜单与「合成设置」弹窗（`Ctrl+K`）。`layer-groups.js` 全量改用原生 `children` 级联子菜单（效果/添加预设效果/变换/时间/关键帧/排列与时间/整理与视图）。
- **效果与预设树 + 用户预设**：新增 `features/composer/ae-effects-panel.js`，提供可搜索折叠分类树、拼音首字母匹配、`我的动画预设`（`localStorage['mw.ae.userPresets.v1']` CRUD 与 JSON 导入/导出）；`fx-console.js` 补全 12 项 `optics.js` `cineAe` 效果拼音别名并索引用户预设。右侧 `特效控件` 工具条收口为单行 `[+ 效果 ▾] [◐ 调整] [存预设] [重置]` + 快捷调色芯片 + `对齐画布` 条 + 卡片右键菜单；修复 `ae-panels.js` 非数值行缺失首列槽位导致「方向」截断的问题。
- **项目箱 / 双层时间尺 / 高级时间操作**：`media-bin.js` 升级为 2 列紧凑新建网格（含纯色/空对象）、搜索过滤与可折叠 `合成`/`工程素材速选`；`ae-timeline-enhancements.js` 提供时间格式（秒/时间码/帧号）、工作区（`doc.extra.workArea`，`B/N` 与拖拽边缘）、时间伸缩弹窗、反向关键帧、定格、批量缓动与画布对齐。时间尺拆为上层工作区/标记带 + 下层刻度带（零重叠）；`composer.js` 支持 `.cm-prop-dot` 水平拖拽与 Shift 多选删点、垂直拖层排序、拖拽效果直接作用于悬停图层、Shy 过滤/图层搜索/缩放滑条、播放倍速与预览分辨率及 PNG 导出，并修复 `run()` 静默丢弃连续同步命令的问题。
- **双模图形编辑器与锚点**：`ae-graph-editor.js` 同时支持 `PropTracks` 与旧 `layer.keys`、效果参数曲柄与 `速度图/值图` 切换，Y 轴改用清晰 HTML 标签并支持值图拖动关键帧（单撤销）与工作区阴影；`scene-engine.js` 支持可选 `layer.extra.anchor` 偏移（零影响旧模板）。
- **容器首页视觉修复**：`containers.css` 修复 `.cr-status.on` 暗底暗字；`containers.js::cleanTplDoc` 清理系统内置演出模板中的命令语法/JSON 片段。
- **回归**：新增 `tools/test_round60_stage_ae_complete.py`（入云 `cloud_branch.py` `FILES` + `cloud_regression.py` `editor` 组）。


## 第六十二轮（2026-12-25）· 角色站位基准 / AE 时钟刻度关键帧 / 默认入口

- `frontend/js/char-stage.js`：`Station` 统一以媒体库 Animation 的 `pos/scale/height/anchor` 为基准（与内核 `plan.rs::apply_station_mark` 常量同步：左右 ±96/±192、远 ×0.86 且上移 40、近 ×1.18、高度底部锚点放大保护头顶 24px）；`posSectionHTML` 展示媒体基准卡与统一设置栏（远近层级/左右偏移/位置 X,Y/缩放大小/恢复基准），AVG 与专业检查器共用。
- `frontend/js/composer.js`：`enter()` 普通进入固定首页 `page='rack'`；`editTimeline(line)` 仅由专业/AVG 右键「进入演出台编辑」调用，`<compose>` 行直连模板时间轴，普通行打开独立草稿时间轴；时间尺主/次刻度、等宽双段时钟、播放头/菱形/空心关键帧与秒表三角导航 CSS 见 `components/composer.css`。
- `tools/test_round62_stage_station_ae_entry.py`（云 `editor` 组）：媒体基准/相对档位/显式微调/编译一致性、AE 视觉断言、首页与右键直达时间轴。
