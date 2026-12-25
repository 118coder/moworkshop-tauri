# 第四十四轮重构模块地图（refactor-module-map）

> **强制约定**：新增复杂功能必须先解耦分模块，并登记到 `docs/FILE_MAP.md`、`docs/modules/` 对应模块文档与维护手册（`skills/moworkshop-maintenance/SKILL.md`），否则不允许合入。控制器只做状态、事件与装配，业务逻辑放进新 feature 模块；不能把大段实现继续堆回 `stage.js`、`echo-normal.js`、`timeline.js`、`dialogs.js`、`rgl-editor.js`、`avg-studio.js`、`perf-stage.js` 或内核/服务端大文件。

- **基线日期**：2026-12-24（第四十四轮）
- **云端验证**：run `51427436341`（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过
- **本机基线**：kernel 214、snippets 7、server 40、契约 148、JS 165 个脚本语法、前端领域 19，均通过
- **技术栈不变**：前端仍是原生 JS IIFE + `window.MW`，由 HTML 显式控制加载顺序；Rust 仍是 workspace + `#[path]` 子模块；没有新增打包器或框架。

## 1. 先看这里：四类修改入口

| 要改什么 | 先改哪里 | 不要做什么 |
|---|---|---|
| 舞台/普通模式/时间轴/弹窗/AVG/演出台的界面与交互 | 对应控制器下的 `frontend/js/features/<domain>/*.js` | 不在控制器里继续加业务函数；不新建第二套状态 |
| 素材库页签渲染 / 容器逐属性时间轴 / 调整图层与逐属性轨道（第 45 轮） | `features/library/material-panels.js`、`features/composer/timeline-props.js`、`features/stage/scene-prop-tracks.js`，对应入口 `panels.js`、`composer.js`/`containers.js`、`scene-engine.js` | 不把页签 HTML 堆回 `panels.js`；不绕过 `layer.extra.animTracks` 另存关键帧；不删旧 `layer.keys` 兼容 |
| 控制器装配、公开 API、跨模块流程 | 对应控制器（`stage.js` 等） | 控制器只注入依赖/转发事件，不复制模块内算法 |
| 内核纯规则/语法/导出/时间轴 | 门面在 `crates/kernel/src/*.rs`，实现在 `crates/kernel/src/features/<domain>/*.rs` | 不绕过门面另起公共路径；不丢旧 `pub use` |
| 本地服务工程/素材/HTTP/演出辅助 | `crates/server/src/` 对应新模块（`project_store.rs` 等），由 `lib.rs` 声明并重导出 | 不把大段工具函数再塞回 `lib.rs`；不改 HTTP/CLI/MCP 契约 |

### 1.1 前端 feature 模块规约

1. 每个模块一个 IIFE，挂到 `MW.Features.<域>`；工厂命名为 `createXxx(ctx)`，返回对象或函数集合。
2. 依赖全部由控制器 `ctx` 注入（`MW/S/esc/render/commit/...`），模块之间不直接互相调用；需要共享时由控制器装配或下沉到 `domain/`。
3. **必须在对应控制器之前加载**。`index.html` 显式列脚本；离线出片也要用的舞台模块还必须按同序加入 `movie.html`。
4. 旧全局对象与控制器公开 API（`MW.Stage`、`MW.Timeline`、`MW.Dialogs`、`MW.Perf`、`MW.AVG`、`RGLEditor`、`window.MWEcho`）保持兼容，测试和别的模式仍按原入口调用。
5. 新增 `frontend/js/features/**` 文件会自动被 `tools/cloud_branch.py` 上传；但新增测试脚本/夹具必须显式加 `FILES`/`BINARY`。

### 1.2 Rust 门面规约

1. 门面文件用 `#[path = "features/<域>/xxx.rs"] mod xxx;` 挂载子模块；Rust 默认不会去 `features/` 找同名文件，漏挂就等于没编译。
2. 门面用 `pub use` / `pub(crate) use` 保留原公共路径与私有函数路径；测试模块路径（如 `timeline::tests`、`perf::tests`）保持不变。
3. `features/perf/{catalog_build,show,apply}.rs` 是二级门面，再通过 `#[path]` 挂到各自子目录。
4. 服务端 7 个新模块在 `lib.rs` `mod` 并在顶部 `pub(crate) use xxx::*;`，原 `use super::*` 的路由/能力模块不改导入。
5. `tools/contract_review.py::_BUNDLES` 会按目录合并控制器/门面与全部子模块做静态断言；移动/新增门面时同步 `_BUNDLES`。

## 2. 重构前后行数对照

### 2.1 前端控制器（7 个）

| 控制器 | 前 | 后 | 新模块目录 |
|---|---:|---:|---|
| `frontend/js/stage.js` | 5049 | 2558 | `frontend/js/features/stage/`（新增 17） |
| `frontend/js/echo-normal.js` | 5476 | 2824 | `frontend/js/features/echo-normal/`（新增 6） |
| `frontend/js/timeline.js` | 3623 | 1908 | `frontend/js/features/timeline/`（新增 13） |
| `frontend/js/dialogs.js` | 2845 | 1412 | `frontend/js/features/dialogs/`（新增 8） |
| `frontend/js/rgl-editor.js` | 1789 | 954 | `frontend/js/features/editor/`（新增 3） |
| `frontend/js/avg-studio.js` | 1771 | 1054 | `frontend/js/features/avg-studio/`（新增 13） |
| `frontend/js/perf-stage.js` | 1500 | 897 | `frontend/js/features/perf/`（新增 7） |

> 行数采用本轮验收基线；本轮共新增 **67 个前端 feature 模块**。既有 `features/stage/{background-painters,bubble-geometry,gif-frames,interactive-preview}.js`、`features/echo-normal/{media-ops,char-ops,ipw-geometry}.js`、`features/timeline/{library-drop,quick-jump,tool-rail,clip-editor}.js`、`features/editor/sound-chips.js`、`features/perf/{restore-at-end,preset-container}.js` 保留原路径。

### 2.2 Rust 门面 / 服务端核心（13 项）

| 门面/文件 | 前 | 后 | 拆出位置 |
|---|---:|---:|---|
| `crates/kernel/src/export.rs` | 3790 | 58 | `features/export/` |
| `crates/kernel/src/interactive.rs` | 2317 | 88 | `features/interactive/` |
| `crates/kernel/src/timeline.rs` | 1683 | 615 | `features/timeline/`（本轮继续新增 4 个） |
| `crates/kernel/src/rgpj.rs` | 1677 | 181 | `features/rgpj/` |
| `crates/kernel/src/boardcast.rs` | 1630 | 230 | `features/boardcast/` |
| `crates/kernel/src/echo_log.rs` | 1477 | 47 | `features/echo_log/` |
| `crates/kernel/src/syntax.rs` | 883 | 50 | `features/syntax/` |
| `crates/kernel/src/snippets.rs` | 673 | 40 | `features/snippets/` |
| `crates/kernel/src/importer.rs` | 546 | 25 | `features/importer/` |
| `crates/kernel/src/features/perf/catalog_build.rs` | 2286 | 343 | `features/perf/catalog_build/`（13 个类别） |
| `crates/kernel/src/features/perf/show.rs` | 609 | 41 | `features/perf/show/`（4 个） |
| `crates/kernel/src/features/perf/apply.rs` | 577 | 379 | `features/perf/apply/`（3 个） |
| `crates/server/src/lib.rs` | 3452 | 1046 | 7 个新服务模块（见 §4.3） |

## 3. 前端：控制器 → feature 模块

### 3.1 `stage.js` → `frontend/js/features/stage/`（新增 17，既有 4）

**加载顺序**：`index.html` 在 `stage.js` 之前加载 `background-painters` → `bubble-geometry` → `gif-frames` → `domain/sound-magic` → Spine 适配 →（17 个新模块）`stage-assets` → `stage-background` → `video-frames` → `video-keying` → `video-playback` → `post-fx` → `scene-effects` → `sprite-renderer` → `scene-overlays` → `bubble-chat` → `bubble-dynamic` → `bubble-hp` → `bubble-samples` → `stage-interaction` → `stage-ui` → `stage-sound-magic` → `stage-sound-tts` → `stage.js`。`movie.html` 用同一顺序加载除 `interactive-preview` 外的全部舞台模块；`interactive-preview.js` 在 `system-panels.js` 后、`scene-engine.js` 前加载。

**门面/装配**：`stage.js` 顶部/底部调用 `MW.Features.Stage.createXxx(ctx)` 注入画布、状态 getter、绘制 helper 与缓存；所有模块通过 `MW.Features.Stage` 暴露，不直接读控制器局部变量。

| feature 模块 | 职责 | 关键公开函数 | 修改入口 / 对应回归 |
|---|---|---|---|
| `stage-assets.js` | 图像记录/通配帧/语音包络/Spine 与 GIF 帧适配/场景预加载/逐帧依赖收集 | `createStageAssets` | 素材或预加载问题；`test_movie.py`、`test_gif_continuous.py`、`test_bubble_echo_parity.py`、`contract_review.py` |
| `stage-background.js` | 透明棋盘、纯色键、图片/GIF 落位与程序化背景分发 | `createStageBackground` | 背景绘制/透明导出；`test_echo_layer_order.py`、`test_editor_enhancements.py`、`test_stage_coordinates.py` |
| `video-frames.js` | 离线出片视频帧缓存、时点定位、源绘制与使用记录 | `createVideoFrames` | 离线视频取帧/出片；`test_movie.py` |
| `video-keying.js` | 视频超级键 v2（HSV/RGB LUT、溢色抑制、边缘收缩/羽化）与取色 | `createVideoKeying` | 抠像/取色；`test_editor_fixes.py`、`test_movie.py`、`contract_review.py` |
| `video-playback.js` | 视频元素生命周期、内置 impact/tone、预热/释放、settle/末帧 | `createVideoPlayback` | 预览视频播放/循环；`test_editor_fixes.py`、`test_movie.py` |
| `post-fx.js` | 离屏缓冲、像素/色彩后期、镜头叠加、瞬时特效、22 种转场合成 | `createPostFx` | 后期/转场/像素效果；`test_scene_ui.py`、`test_stage_coordinates.py`、`test_movie.py` |
| `scene-effects.js` | Cue 驱动立绘动作、情绪符号、前后景粒子 | `createSceneEffects` | 动作/情绪/粒子；`test_scene_ui.py`、`test_movie.py` |
| `sprite-renderer.js` | 立绘位图/辉光/镜像/眨眼口型/联动图层/占位剪影 | `createSpriteRenderer` | 立绘绘制；`test_echo_layer_order.py`、`test_stage_coordinates.py`、`test_movie.py` |
| `scene-overlays.js` | 骰子/HP 框、标题、道具、文字特效、字幕、网格/安全区 | `createSceneOverlays` | 叠加层/字幕/校样；`test_scene_ui.py`、`test_stage_editing.py`、`test_movie.py` |
| `bubble-chat.js` | 聊天记录窗外框、裁剪滚动列表、头像与嵌套气泡 | `createBubbleChat` | 聊天窗；`test_chat_window.mjs`、`test_movie.py` |
| `bubble-dynamic.js` | DynamicBubble 九宫绘制、拉伸布局度量、头部槽位 | `createBubbleDynamic` | DynamicBubble；`test_bubble_echo_parity.py`、`test_stage_coordinates.py` |
| `bubble-hp.js` | HPLabel 比例解析与磁贴/条/染色文字绘制 | `createBubbleHp` | HP 标签；`test_bubble_echo_parity.py`、`test_movie.py` |
| `bubble-samples.js` | 媒体面板/PR 文字 PNG/DynamicBubble 预览共用的采样与测量 | `createBubbleSamples` | 文字/气泡采样、PR 文字；`test_bubble_echo_parity.py`、`test_editor_enhancements.py` |
| `stage-interaction.js` | 指针/键盘选择、拖动/框选/吸附、中键平移、滚轮缩放、媒体位置写回 | `createStageInteraction` | 舞台交互/坐标；`test_stage_editing.py`、`test_stage_coordinates.py`、`test_free_workspace.py`、`test_drag_gpu.py` |
| `stage-ui.js` | 时间/fps/进度徽标、空场景提示、面包屑 | `createStageUi` | 预览状态 UI；`ui_test.py`、`test_free_workspace.py` |
| `stage-sound-magic.js` | 声音魔术师轨准备、解码缓存、Web Audio 分片调度与试听 | `createSoundMagic` | 声音魔术师；`test_movie.py`、`ui_test.py` |
| `stage-sound-tts.js` | SpeechSynthesis 对白朗读、音色/语速语调、分集跳过、暂停/恢复/取消 | `createSoundTts` | 浏览器朗读/TTS；`test_movie.py`、`ui_test.py` |

**既有模块（保留）**：`background-painters.js`（程序化背景/天气）、`bubble-geometry.js`（圆角气泡路径）、`gif-frames.js`（GIF 按全局帧连续播放）、`interactive-preview.js`（互动面板示意预览）。修改入口仍在各自文件；不要另建同名实现。

### 3.2 `echo-normal.js` → `frontend/js/features/echo-normal/`（新增 6，既有 3）

**加载顺序**：`domain/media-codec.js` → `domain/echo-labels.js` → `domain/canvas-fit.js` → `ipw-geometry.js` → `media-ops.js` → `char-ops.js` →（`spine-studio.js`）→ `props-form.js` → `char-page.js` → `media-tools.js` → `video-page.js` → `episodes.js` → `dialogs-io.js` → `echo-normal.js`。

**门面/装配**：控制器创建 `S` 与 DOM 后调用 `MW.Features.EchoNormal.createXxx(ctx)`；工厂返回函数挂到控制器内部对象，统一走 `MW.mark`/`mutateScript`/`compileNow` 事务。

| feature 模块 | 职责 | 修改入口 / 对应回归 |
|---|---|---|
| `props-form.js` | 属性面板表单控件、文字混合选项、差分属性面板、内联值编辑 | 属性/样式/位置输入；`ui_test.py`、`test_bubble_echo_parity.py`、`test_editor_enhancements.py` |
| `char-page.js` | 角色分组/差分卡片、立绘与 Animation 解析、差分选择/复制/粘贴/删除/排序/菜单、更名、音源选择 | 角色页/差分/音源；`test_echo_layer_order.py`、`test_echo_scale_and_ipw.py`、`ui_test.py`、`test_free_workspace.py` |
| `media-tools.js` | 批量新增、外部文件拖放、元素复制粘贴、媒体更名广播、属性复制粘贴与属性弹窗绑定 | 媒体库导入/更名/属性；`test_editor_fixes.py`、`test_editor_round9.py`、`ui_test.py` |
| `video-page.js` | 视频库列表/搜索/卡片、预览、播放参数与超级键、取色/应用、更名/删除、底部按钮、键盘 | 视频媒体页/超级键；`test_editor_fixes.py`、`test_movie.py`、`ui_test.py` |
| `episodes.js` | 剧本页签激活、新建剧集草稿、右键菜单、排序/删除、切集打开 | 剧集页签；`ui_test.py`、`test_editor_fixes.py` |
| `dialogs-io.js` | 工程设置、媒体/剧本导出菜单、原生文件/路径选择、缺失素材检测与重定位 | 普通模式弹窗/导入导出/重定位；`upload/relink` 相关 `test_relink.py`、`ui_test.py`、`test_free_workspace.py` |

**既有模块（保留）**：`media-ops.js`（媒体表 CRUD/排序）、`char-ops.js`（字符表 TSV 行操作）、`ipw-geometry.js`（IPW 几何/补丁）。`contract_review.py` 通过 `_BUNDLES` 合并整个目录读取。

### 3.3 `timeline.js` → `frontend/js/features/timeline/`（新增 13，既有 4）

**加载顺序**：`library-drop.js` → `quick-jump.js` → `tool-rail.js` → `clip-editor.js` → `video-library.js` → `markers.js` → `layer-mode.js` → `track-state.js` → `hierarchy.js` → `show-syntax.js` → `timeline-map.js` → `clip-render.js` → `clip-replace.js` → `selection.js` → `clip-writeback.js` → `clip-split.js` → `timeline-drop.js` → `clip-clipboard.js` → `timeline.js`。

**门面/装配**：`timeline.js` 维护缩放/选中/拖拽状态，初始化各 `MW.Features.Timeline.createXxx(ctx)` 并把 getter/回调注入；写回统一走 `MW.mutateScript` 与 `TrackState`。

| feature 模块 | 职责 | 修改入口 / 对应回归 |
|---|---|---|
| `markers.js` | 工程级打标 `doc.overrides.markers` 规范化/读写/跳转/增删改/编辑弹窗 | 标记功能；`test_editor_round9.py`、`ui_test.py` |
| `layer-mode.js` | 图层 all/hide/focus、辅助层判定、图层标签、工具栏同步与 localStorage 持久化 | 图层显示模式；`test_editor_ux.py`、`test_editor_round8.py` |
| `track-state.js` | 轨道静音/锁定/自定义轨道（`# mw-track:`）、层级 zorder 同步、自定义轨增删改排序 | 轨道状态/自定义轨；`test_editor_round8.py`、`test_editor_ux.py`、`test_editor_round10.py` |
| `hierarchy.js` | 轨道层级树 outer/root/flat、槽位键、展开状态、筛选/图层过滤、轨道头 HTML | 轨道树/槽位；`test_editor_round8.py`、`test_echo_layer_order.py` |
| `show-syntax.js` | `<fx:...>` 与 `<at>` 拆解、时间字段读写、片段几何定位 | 演出排程/时间轴显示；`test_scene_ui.py`、`test_editor_fixes.py` |
| `timeline-map.js` | 全片导航条、章节/标记跳转、框选缩放视野、视口高亮 | 全片导航；`ui_test.py`、`test_editor_ux.py` |
| `clip-render.js` | 片段 DOM/裁剪把手、主线/并行/事件/视频/章节/对话/图层/立绘/气泡/音频/调整层/特效/标题渲染与缓存 | 片段表现；`ui_test.py`、`test_echo_layer_order.py`、`test_editor_ux.py` |
| `clip-replace.js` | 素材箱替换片段、视频 `in/src` 改写、源行回退与可替换判定 | 右键替换；`test_editor_fixes.py` |
| `selection.js` | 选中片段定位/高亮/裁切选中态、视口稳定、选中帧区间 | 选中/滚动；`test_editor_fixes.py`、`ui_test.py` |
| `clip-writeback.js` | 时长/轨道/起点写回：`<at>`、演出 `time=(start,end)`、覆盖层 duration、左裁 `<wait>` 补偿 | 拖动/裁剪写回；`test_editor_round8.py`、`test_editor_round10.py`、`ui_test.py` |
| `clip-split.js` | 行时间跨度、可裁切行、裁切规格、批量写回（含非推进视频 `<at>` 补偿）、删除选中片段 | Ctrl+K/裁剪/删除；`test_editor_fixes.py`、`test_editor_round8.py` |
| `timeline-drop.js` | 素材箱拖入：落点线、插入点/偏移、插入事务、视频/普通素材/音效落位 | 拖入时间轴；`test_editor_round8.py`、`test_editor_fixes.py` |
| `clip-clipboard.js` | 片段复制/剪切/粘贴/Alt 拖拽复制、覆盖层与排程副本生成 | 剪贴板/Alt 拖拽；`ui_test.py`、`test_editor_fixes.py` |

**既有模块（保留）**：`library-drop.js`（素材箱→时间轴纯逻辑）、`quick-jump.js`（轨道快速跳转）、`tool-rail.js`（工具栏）、`clip-editor.js`（片段浮层快编）。

### 3.4 `dialogs.js` → `frontend/js/features/dialogs/`（新增 8）

**加载顺序**：`export-io.js` → `field-clipboard.js` → `import-dialog.js` → `settings.js` → `documents.js` → `ai-mcp.js` → `project-extra.js` → `history-problems.js` → `dialogs.js`。

**门面/装配**：`dialogs.js` 保留 `open/close` 模态壳、焦点陷阱、命令面板、部分弹窗 HTML 与 `MW.Dialogs` 汇总；底部调用 8 个 `createXxx(ctx)` 并把 `open/close/confirmDiscard/exportDone` 等注入。

| feature 模块 | 职责 | 修改入口 / 对应回归 |
|---|---|---|
| `export-io.js` | 浏览器/桌面另存、PR XML 文字 PNG、导出清单、WebM/MP4 录制（取消/转码）底层 | 导出落盘/录制；`test_movie.py`、`test_editor_enhancements.py`、`ui_test.py` |
| `field-clipboard.js` | 原生右键菜单字段剪贴板：文本控件识别、选区、复制/剪切/粘贴（含 contenteditable 与降级） | 右键复制粘贴；`ui_test.py`、`test_editor_fixes.py` |
| `import-dialog.js` | 导入弹窗：回声三件套/聊天日志/xlsx/打开工程切换，提交前走导入/覆盖事务 | 导入流程；`test_headless.py`、`ui_test.py`、`test_editor_round9.py` |
| `settings.js` | 设置弹窗阅读偏好、皮肤卡片渲染、设置控件与 AI 接口表单绑定 | 设置页（HTML 骨架仍在 `dialogs.js`）；`ui_test.py`、`ui_skin/ui_audit.py` |
| `documents.js` | 角色立绘绑定、媒体定义、角色表、单句演出效果库弹窗 | 文档/素材编辑弹窗；`test_editor_round9.py`、`ui_test.py` |
| `ai-mcp.js` | AI 助手对话（在线/离线/Diff 补丁）与 MCP 工具台（tools/list/call/配置复制） | AI/MCP 面板；`test_headless.py`、`ui_test.py` |
| `project-extra.js` | 剧集选择、新建工程、首启引导、关于、创意工坊、视频超级键 | 工程/引导/超级键；`test_editor_fixes.py`、`test_rgpj_copy.py`、`ui_test.py` |
| `history-problems.js` | 问题清单/历史记录：定位/删除问题行、跳回历史快照并重编译 | 问题/历史弹窗；`ui_test.py`、`contract_review.py` |

### 3.5 `rgl-editor.js` → `frontend/js/features/editor/`（新增 3，既有 1）

**加载顺序**：`sound-chips.js` →（`editor.js`）→ `library-files.js` → `panels.js` → `preferences.js` →（弹窗模块）→ `dialogs.js` → ... → `rgl-highlight.js` → `rgl-context.js` → `rgl-completion.js` → `rgl-editor.js`。

**门面/装配**：`rgl-editor.js` 保留挂载、输入/历史、菜单、查找、行内预览；三个模块在控制器加载前已就绪，控制器直接调用 `createRglHighlight/createRglContext/createRglCompletion`。

| feature 模块 | 职责 | 修改入口 / 对应回归 |
|---|---|---|
| `rgl-highlight.js` | RGL 源码 8 色高亮，中文指令先还原规范标签再着色 | 语法着色；`ui_test.py`、`test_command_zh.mjs` |
| `rgl-context.js` | TAE/Tab 补全上下文判定（对齐官方 `parse_up_down_stream` 约 30 分支） | 补全上下文；`ui_test.py`、`test_editor_fixes.py` |
| `rgl-completion.js` | 官方 Snippets 数据、角色/媒体查询、Tab 补全候选菜单 | 补全候选；`ui_test.py`、`test_editor_fixes.py`、`test_editor_round9.py` |

**既有模块（保留）**：`sound-chips.js`（剧本卡片声音条目与 `MW.SoundDuration`）。

### 3.6 `avg-studio.js` → `frontend/js/features/avg-studio/`（新增 13）

**加载顺序**：`code-views.js` → `help.js` → `playback.js` → `preview-view.js` → `tree-view.js` → `navigation.js` → `block-ops.js` → `actions.js` → `debug-view.js` → `debug-actions.js` → `keyboard.js` → `events.js` → `insert-menu.js` → `avg-studio.js`。

**门面/装配**：控制器保留状态 `A`、模型 `blocks/chapters/fragments`、主渲染与 `MW.AVG` 公开 API；13 个工厂在控制器尾部装配并注入状态 getter/回调；所有写操作仍走同一剧本事务。

| feature 模块 | 职责 | 修改入口 / 对应回归 |
|---|---|---|
| `code-views.js` | Ren'Py/JSON 只读代码视图 HTML | 代码视图；`ui_test.py`、`test_editor_fixes.py` |
| `help.js` | AVG 快捷键目录补充与帮助弹窗 | 快捷键帮助；`ui_test.py` |
| `playback.js` | 试播范围（当前页签/选中/起点）、卡片是否在页签、试播开关 | 试播；`test_editor_fixes.py`、`ui_test.py` |
| `preview-view.js` | 右侧预览结构、字幕、舞台镜像、时间徽标、`setTlView` 兼容空入口 | 预览面板；`ui_test.py`、`test_editor_fixes.py` |
| `tree-view.js` | 左栏剧本树（多剧本/章节/片段/搜索/空态/新建片段） | 左树；`test_editor_fixes.py`、`test_editor_round8.py` |
| `navigation.js` | 页签开关、跟随播放切页签、卡片单选/多选/范围选 | 导航/选中；`test_editor_fixes.py`、`ui_test.py` |
| `block-ops.js` | 卡片写文本/原文、批量属性、删除/复制/移动/粘贴、键盘导航、撤销提示 | 卡片编辑事务；`test_editor_fixes.py`、`test_editor_round9.py` |
| `actions.js` | 树右键（禁用/启用/新建片段/目录）、视图循环/切换、布局切换 | 树动作/布局；`test_editor_round8.py`、`ui_test.py` |
| `debug-view.js` | 调试控制台、大预览、状态栏/只读按钮提示 | 调试界面；`ui_test.py` |
| `debug-actions.js` | 调试/演出全屏开关、快照恢复、调试日志副本 | 调试开关；`test_editor_fixes.py`、`ui_test.py` |
| `keyboard.js` | 快捷键与 Esc 优先级栈 | 键盘行为；`test_editor_fixes.py`、`ui_test.py` |
| `events.js` | 编译/文档/选中/帧推进/重绘/语言/切集/播放跟随事件订阅 | 事件同步；`ui_test.py`、`test_editor_round8.py` |
| `insert-menu.js` | 插入卡片七类菜单数据、绘制、搜索/键盘导航/关闭 | 插入菜单；`test_editor_round9.py`、`ui_test.py` |

### 3.7 `perf-stage.js` → `frontend/js/features/perf/`（新增 7，既有 2）

**加载顺序**：`restore-at-end.js` → `preset-container.js` → `trial-helpers.js` → `library-view.js` → `preview-view.js` → `mini-timeline.js` → `preset-store.js` → `param-panel.js` → `quickbar.js` → `perf-stage.js`。

**门面/装配**：控制器保留 `P`/目录/试用行/应用事务/`MW.Perf` 公开 API；各工厂在控制器顶部创建并注入 `P`、`byId`、`cur/curDef`、渲染回调。效果语义仍只来自 `/api/perf/*`。

| feature 模块 | 职责 | 修改入口 / 对应回归 |
|---|---|---|
| `trial-helpers.js` | 试用行归属判定、演出前画面状态、实际帧数、结尾还原提示、按原文重连试用行 | 试用行逻辑；`test_scene_ui.py`、`test_editor_round9.py` |
| `library-view.js` | 左栏效果筛选行、预设/指令/模板分栏与卡片 HTML 纯渲染 | 左栏列表；`test_editor_fixes.py`、`test_editor_round9.py` |
| `preview-view.js` | 中栏预览工具栏、舞台镜像、播放/循环/叠加、试用条 HTML | 预览区；`test_scene_ui.py`、`test_stage_coordinates.py` |
| `mini-timeline.js` | 底部本句时间轴、台词轨/演出轨、刻度、播放头、重叠分行与 `<at>` 拖动写回 | 本句时间轴；`test_editor_round9.py`、`test_scene_ui.py` |
| `preset-store.js` | 预设/指令保存、分享码 `MOWORKSHOP-PERF1.` 编解码、复制/导入对话框 | 预设保存/分享；`test_editor_fixes.py`、`test_editor_round9.py` |
| `param-panel.js` | 右栏参数表单（简单/详细/枚举/颜色/文本/数值/PNG）、试用条、原文行编辑与校验事件 | 参数面板；`test_scene_ui.py`、`test_editor_fixes.py` |
| `quickbar.js` | 专业模式快捷演出条与「插入演出」弹窗（搜索/插入） | 快捷条；`test_editor_fixes.py`、`ui_test.py` |

**既有模块（保留）**：`restore-at-end.js`（结尾还原纯逻辑）、`preset-container.js`（预设转 `<compose>` 容器）。

## 4. Rust：门面 → feature 子模块

### 4.1 内核门面一览

| 门面（公共路径不变） | 子模块（`crates/kernel/src/features/...`） | 门面职责 / 修改入口 | 测试路径 |
|---|---|---|---|
| `export.rs` | `export/{common,script,subtitle,json,media_probe,pr,pr_clip,pr_geom,pr_timeline,tests}.rs` | 仅 `#[path]` 挂载 + `pub use`；改格式进对应文件（剧本/字幕/JSON/PR 几何/PR 剪辑） | `export::tests` |
| `interactive.rs` | `interactive/{config,directive,seats,turn,state,switch,tests}.rs` | 保留 `PortraitManager`/`SlotOccupant`；模式/指令/座位/编排/状态/中途切换分模块 | `interactive::tests` |
| `timeline.rs` | `timeline/{plan,place,bubbles,effects,dispatch,dialog,params,labels,audio,post,preview,tests}.rs` | 保留 `Sweep`/`compile`/`assign_scene_layers`/`validate`；排期→`plan/params`，执行→`dispatch/dialog/effects`，音频→`audio`，后处理→`post` | `timeline::tests` |
| `rgpj.rs` | `rgpj/{values,line,import,structs,export,episodes,paths,tests}.rs` | 保留 `config_struct` 与分集设置合并/读取；导入/写回/剧集/路径分子模块 | `rgpj::export_tests`（原测试） |
| `boardcast.rs` | `boardcast/{audio,beat,chars,media,normalize,rgl,validate,tests}.rs` | 保留 `RenameCounts` 与公开 `rename_*` 编排；media/rgl/chars/声音/节奏音/规范化/校验分模块 | `boardcast::tests` |
| `echo_log.rs` | `echo_log/{types,regexes,fields,sections,line,export,paths,tests}.rs` | 薄门面 `pub use`；类型/正则/字段/行分派/还原/声音路径分模块 | `echo_log::tests` |
| `syntax.rs` | `syntax/{modifiers,dialogue,pos,header,line,entry,tests}.rs` | 薄门面 + `static_re!`；修饰符/对白/位置/行头/行分派/入口与语法糖分模块 | `syntax::tests` |
| `snippets.rs` | `snippets/{kind,patterns,context,menus}.rs` | 薄门面 `pub use`；上下文类型/正则/判定/菜单数据分模块 | `snippets_context`（7 项集成测试） |
| `importer.rs` | `importer/{format,clean,parse,render,tests}.rs` | 薄门面 `pub use`；格式/清洗/解析/渲染分模块 | `importer::tests` |
| `perf.rs` | `perf/{catalog,catalog_build,builtin_items,parse,mark,render,show,apply,apply_fx,apply_camera,tests}.rs` | 58 行门面；目录/解析/标记/渲染/统一动作/应用分模块，公共 API 不变 | `perf::tests` |

### 4.2 `features/perf/` 二级门面

| 二级门面 | 子模块 | 说明 / 修改入口 |
|---|---|---|
| `catalog_build.rs` | `catalog_build/{lenses,moods,flashes,cameras,particles,curtains,transitions,acts,texts,videos,layers,audios,flows}.rs` | 唯一效果数据表；新增效果/参数改对应类别文件，`build()` 只负责按原顺序汇总。类别键与原 `catalog.rs` 查询/默认值 API 不变 |
| `show.rs` | `show/{syntax,spec,expand,render}.rs` | 统一动作语法 `<fx:目录编号=目标>:...`；切分/参数规格/展开/行生成分模块；新增参数语义改 `spec`/`render` |
| `apply.rs` | `apply/{context,paths,state}.rs` | 保留 `apply` 分发与 `cue` 公共辅助；上下文/cue→`context`，路径→`paths`，画面状态→`state`；`<fx>`/`<camera>` 细节仍在 `apply_fx.rs`/`apply_camera.rs` |

### 4.3 服务端 `lib.rs` 拆分（7 个新模块）

`lib.rs` 保留启动、`App`、`route_get`/`route_post` 顶层分发与共享工具；新模块均 `mod` + `pub(crate) use ...::*;`，HTTP 路由、CLI、MCP 契约不变。

| 新模块 | 职责 / 修改入口 |
|---|---|
| `project_store.rs` | `.emprojects` 路径、封套编解码、保存/加载/列表、新建/删除/分集更新；改工程存档格式先改这里并保持旧版读取 |
| `project_open.rs` | 打开/导入/检视 `.rgpj`/`.emprojects`、素材根登记、打开响应、本地副本保存 |
| `asset_serve.rs` | `/api/asset` 白名单解析、内置/回声音源识别、通配符解析与静态素材服务 |
| `http_transport.rs` | TCP 连接/请求解析、Range 流式响应、静态/素材流、JSON 响应与错误信封 |
| `perf_support.rs` | 演出预设/指令存档、内置+用户目录合并、`ffprobe` 探测、演出参数归一化 |
| `video_list.rs` | 可用视频列表、离线出片产物（成片/黑白蒙版）过滤 |
| `assistant_ops.rs` | 规则式离线助手（关键词插入演出/解释功能） |

> `emproject_v3.rs`、`logging.rs`、`preview.rs` 是此前已有模块，本轮未拆；`infra/http/*` 路由组仍按 `owns`/`handle` 分发。

## 5. 契约、云端与测试登记

| 项目 | 规则 |
|---|---|
| 静态契约 | `tools/contract_review.py::_BUNDLES` 把控制器/门面与其 feature 目录全部源码合并读取；文件放进已登记目录即自动覆盖，新增顶层控制器/门面需补 `_BUNDLES` |
| JS 语法 | `tools/check.py` 递归扫描 `frontend/js/**/*.js`，新文件无需手工登记语法检查 |
| 云端上传 | `tools/cloud_branch.py` 自动收 `crates/*/src/**`、`frontend/{js,css,skins}/**`、`docs/**/*.md`、`skills/**/*.md`；**新增测试脚本必须加入 `FILES`，新增二进制夹具必须加入 `BINARY`** |
| 内核/服务端测试 | `cargo test --locked --workspace --lib --bins`；内核 214 项、server 40 项；`cargo test --locked -p moworkshop-kernel --test snippets_context` 7 项 |
| 前端纯领域 | `node tests/frontend/test_frontend_domain.mjs`，19 passes |
| 浏览器/出片 | 按模块选 `tools/test_*.py` / `ui_test.py` / `test_movie.py`；本轮云端 12/12 通过 |

## 6. 新功能落地检查清单

- [ ] 复杂功能已拆出 `createXxx(ctx)` 前端 feature 模块或 Rust `features/<域>/` 子模块，控制器/门面保持薄。
- [ ] 前端 feature 脚本已按依赖顺序加到 `index.html`（出片相关同步 `movie.html`）对应控制器之前。
- [ ] Rust 新子模块已在门面用 `#[path = "..."] mod` 挂载，公共路径/测试路径用 `pub use` 保留。
- [ ] 没有绕过 `MW.api`/`MW.mark`/`MW.mutateScript`/`MW.Rules` 或内核公共 API 私自读写。
- [ ] 已更新 `docs/FILE_MAP.md`、对应 `docs/modules/*.md` 与本文件，以及维护手册。
- [ ] 新增测试/夹具已登记 `tools/cloud_branch.py` 的 `FILES`/`BINARY`；本地 `tools/check.py` 与相关回归通过。

## 7. 第四十五轮补充：UI/交互重构（素材库 / 容器时间轴 / 调整图层）

> 第四十四轮的基线数字与目录清单保持不变；本轮只新增 3 个前端 feature 模块与 1 个浏览器回归，不改 Rust/共享规则 7 文件。

### 7.1 新增模块与修改入口

| 能力 | 控制器 / 入口 | 新增或修改模块 | 修改入口 / 注意事项 |
|---|---|---|---|
| 素材库各页签纯渲染 | `frontend/js/panels.js`（`MW.Panels`） | `frontend/js/features/library/material-panels.js`（`MW.Features.Library.createMaterialPanels`） | 页签顺序与 DOM 骨架在 `frontend/index.html` `#libTabs`（当前图层使用预览/角色立绘/场景/音频素材/视频/特效箱子）；渲染改动进 `material-panels.js`，事件/选择/写回仍在 `panels.js`；删「快速插入」、场景「镜头与天气」、特效箱子对话框设计入口与音频重复二级标题；常驻演出特效点击插入当前句 |
| 容器时间轴逐属性行与小时钟 | `frontend/js/composer.js`（`MW.Composer`）、`frontend/js/containers.js` | `frontend/js/features/composer/timeline-props.js`（`MW.Features.Composer.createTimelineProps`） | 属性行/小时钟/seed/freeze 改这里；图层行展开与关键帧点事件仍在 `composer.js`；容器界面内置模板条 `data-cm="rackTplOpen:<id>"` 在 `containers.js` |
| 逐属性关键帧轨道 | `frontend/js/scene-engine.js`（`MW.SceneEngine`） | `frontend/js/features/stage/scene-prop-tracks.js`（`MW.Features.Scene.PropTracks`） | 数据只存 `layer.extra.animTracks`；旧 `layer.keys` 保持兼容；`pose` 叠加 `PropTracks.apply`；改轨道语义/求值改此模块并补 `test_round45_ui_ae.py` |
| 调整图层（统一调色/特效） | `frontend/js/scene-engine.js`、`frontend/js/composer.js` | `scene-prop-tracks.js`（参数可打点）、`timeline-props.js`（属性行） | 图层 `type='效果'`、`fx='adjust.layer'`、`target=0`，作用于绘制顺序下方全部图层；参数 `hue/saturation/exposure/contrast/blur/glow` 存 `layer.p`；`E.adjustFields` 供检查器/时间轴共用；不改内核/共享规则 |

### 7.2 加载顺序（第 45 轮增量）

- `frontend/index.html`：`features/library/library-files.js` → `features/library/material-panels.js` → `panels.js`；`features/stage/scene-prop-tracks.js` → `scene-engine.js`；`features/composer/timeline-props.js` → `composer.js`（新增后共 162 个外链脚本）。
- `frontend/movie.html`：`cine.js` → `features/stage/scene-prop-tracks.js` → `scene-engine.js`（新增后共 47 个）；素材库与容器时间轴模块只服务编辑器，不加入出片页。

### 7.3 数据结构兼容与测试登记

- **逐属性轨道**：`layer.extra.animTracks = { x?:{keys:[{t,v,e,kid}]}, y?, s?, r?, o?, params?:{ [paramKey]:{keys:[...]} } }`；未写该字段的旧模板/旧图层完全按 `layer.keys` 联合关键帧求值；`<compose>` 编码/解码保留 `extra`，可原样往返。`freeze` 关闭小时钟时删除独立轨道并把当前值写回静态 `layer.p`/`layer.keys`。
- **调整图层**：新图层字段为普通模板图层（`type='效果'`、`fx='adjust.layer'`、`target=0`、`p={hue,saturation,exposure,contrast,blur,glow}`），随 `<compose>` data 往返，不需要内核改动或重建 WASM。
- **测试登记**：新增 `tools/test_round45_ui_ae.py`，已加入 `tools/cloud_branch.py` 的 `FILES` 与 `tools/cloud_regression.py` 的 `editor` 组；`check.py` 递归 JS 语法检查自动覆盖 3 个新模块（当前共 168 个脚本）。
- **维护提醒（保持）**：新增复杂功能仍必须先解耦分模块并登记 `docs/FILE_MAP.md`、`docs/modules/`、`docs/维修手册.md`、`tools/contract_review.py::_BUNDLES`（如需新控制器→目录映射）及云端清单。


## 第45轮云端基线

- 分支 `codex/daybreak-20261223-205553-083e90c` / 提交 `2f7b041643574e721859dbf3db6dbfcb658d770e`；run `51436141387` 12/12 全部通过（含新增 editor 组 `test_round45_ui_ae.py`）；PR #33 合并，文档/技能 PR #34 合并。

## 第 47 轮补充（2026-12-24）· 演出台 AE 化

- `frontend/js/features/composer/` 新增 `scrub-number.js`（可拖拽数值/算式/scrub 事件）、`comp-tabs.js`（首页+图层合成标签状态）、`rack-hall.js`（系统模板线框卡片）、`ae-panels.js`（特效堆栈卡片/参数码表/动作预设）；加载顺序在 `index.html` 中为 `scene-engine.js` → 上述 4 个模块 → `containers.js` → `timeline-props.js` → `composer.js`。`movie.html` 不加这些编辑器模块。
- 入口职责：`composer.js` 保留标签切换/画布交互/键盘/右键缓动/拖拽投放编排，数值输入交互委托 `ScrubNumber`，卡片 HTML 委托 `AePanels`；`containers.js` 保留首页筛选/批量/预览/系统容器逻辑，模板线框 HTML 委托 `RackHall`、数值拖动统一 `data-scrub`；`scene-engine.js::framePlan` 仅在 `extra.solo` 存在时做独奏过滤。
- 测试/资产：`tools/test_round47_stage_ae.py`；无新增 Rust/WASM/CSS 文件（修改 layout/components 的 composer/containers 共 4 个 CSS）。改动前先读 `docs/维修手册.md` 第 47 轮排障行与 `docs/modules/frontend-stage.md` 第 47 轮节。

## 第 50 轮补充（2026-12-24）· Spine / Live2D 内核与前端模块化拆分

| 门面/控制器 | 拆前 | 拆后 | 子模块 |
|---|---:|---:|---|
| `crates/kernel/src/rig_spine.rs` | 2221 | 32 | `features/rig_spine/{base64(68),version(229),json_norm(391),binary_reader(223),binary_att(214),binary_anim(313),binary_skel(330),atlas(224),tests(251)}.rs` |
| `crates/kernel/src/rig_live2d.rs` | 226 | 226 | 保持单模块（<.moc3 头校验与 .model3.json 解析） |
| `frontend/js/spine-legacy.js` | 810 | 99 | 薄桥，委托 `MW.Rules.call('rig.spine.*')` 与 `POST /api/rig/spine/decode-skel` |

## 第 51 轮补充（2026-12-24）· 演出台真 AE 合成工作台 v2

- 新增 `frontend/js/features/composer/ae-toolstrip.js`（AE 工具带 `V/H/Z/W/Y/G/Ctrl+T` + 视口叠加开关）与 `frontend/js/features/composer/ae-graph-editor.js`（可切换 `∿` 速度曲线图形编辑器，与时间轴共享 `layer.keys`）。
- 加载顺序：`index.html` 在 `timeline-props.js` 后、`composer.js` 前挂载 `ae-toolstrip.js` → `ae-graph-editor.js`；`movie.html` 不加载；`contract_review.py` `_BUNDLES['frontend/js/composer.js']` 自动聚合整个 `features/composer/`。

## 第 52 轮补充（2026-12-24）· 调整图层收敛 + 素材箱 + 容器定义 + 模板预览替换

- 新增 `frontend/js/features/composer/media-bin.js`（分类素材箱树）与 `frontend/js/features/composer/template-preview-modal.js`（模板预览 + 现有素材库选图 + 实时坐标/大小/旋转/翻转调整 + `确认替换图片` 事务弹窗）。
- 加载顺序：`index.html` 在 `ae-graph-editor.js` 后、`composer.js` 前挂载 `media-bin.js` → `template-preview-modal.js`。

## 第 53 轮补充（2026-12-24）· 容器箱拖拽插入与双击选素材弹窗

- `frontend/js/features/composer/media-bin.js` 升级为 `容器箱`：提供 7 类可拖拽容器磁贴（角色/背景/常驻立绘/视频/音效/文字/调整图层）与 `dropPlacement()` 上/中/下投放位置判定。
- `frontend/js/features/composer/template-preview-modal.js` 新增 `openLayerPicker()`：双击时间轴容器片段打开 4 列棋盘格选材弹窗（立绘完整展示、分类筛选、`全部图片` 切换、实时 16:9 拖动调整坐标/缩放/旋转/不透明/翻转并确认提交）。
- `frontend/js/composer.js` 接入投放提示线、`insertAtPlacement()`、`pointerdown` 双击检测（`lastClipTap` 避开重绘销毁节点）与 `[data-layer-name]` 重命名保留。

## 第 54 轮补充（2026-12-24）· 模板折叠（预合成）、整合成文件夹与分组右键菜单

- 新增 `frontend/js/features/composer/layer-groups.js`（挂载于 `index.html` 的 `composer.js` 之前）：
  - `precompose / unprecompose`：真实 `type='组合'` 预合成，保留独立嵌套渲染与 transform。
  - `wrapFolder / unwrapFolder / removeFromFolder / renameFolder / setFolderFlag`：纯折叠收纳，存于 `layer.extra.folder`，零渲染顺序影响。
  - `buildContextMenu / buildFolderMenu`：整洁分组右键菜单与次级弹出菜单（`排列与时间 ▸` / `整理与视图 ▸` / `色标标签 ▸` / `拆分` / `重置变换` / `适配画布居中` / `全选同类`）。
- `frontend/js/features/composer/template-preview-modal.js`：修复预览画布异步解码自动重绘与 `char:*` 通配占位去重/`prop:*` 徽标渲染。

## 第 55 轮补充（2026-12-24）· FX Console（`Ctrl+Space` 首字母快搜特效）

- 新增 `frontend/js/features/composer/fx-console.js`（挂载于 `index.html` 的 `composer.js` 之前）：
  - 呼出：`Ctrl+Space`（`composer.js::key` 在 `typing` 分支前拦截）或时间轴工具栏 `fx 控制台` 按钮。
  - 搜索：动态聚合 `调整图层`、`回忆色调`、`cat.effects`（含 `color.*`、`cine.*`、`fx.*`、`act.*`）、`motionPresets` 与用户预设；复用 `MW.AvgTools.initials` 并补充多音字/英文别名表（`sx`/`bhd`/`bg`/`mh`/`fg`/`zp`/`tztc` 等）。
  - 交互：`↑↓` / `Home` / `End` 选行，`Enter` 添加并关闭，`Shift+Enter` 连续叠加，`localStorage.mw.fxConsole.recent` 记录最近使用。
| `frontend/js/live2d-portrait.js` | 640 | 228 | `features/live2d/{pack(54),motion(166),renderer(164)}.js`（`index.html` 与 `movie.html` 均在控制器前按同序加载） |

- `rules.rs` `revision()` 纳入 `rig_spine.rs` + 全部 8 个生产子模块 + `rig_live2d.rs`（共 17 个文件）；`tools/test_kernel_rules.mjs` 正则已支持子路径 `[\w./-]+`；`tools/contract_review.py` `_BUNDLES` 已登记 `rig_spine.rs` 与 `live2d-portrait.js`。

## 第 56 轮补充（2026-12-24）· 演出台面板收敛 + 系统模板独立编辑台 + AE 基础图层

- 新增 `frontend/js/features/composer/system-template-studio.js`（`MW.Features.Composer.createSystemStudio(ctx)`：系统交互模板独立编辑台 + 实时预览）；`index.html` 顺序：`ae-panels.js` → `system-template-studio.js` → `containers.js` → … → `composer.js`；`contract_review.py` 的 `_BUNDLES['frontend/js/composer.js']` 自动聚合 `features/composer/`，`movie.html` 不加载。
- `containers.js`：`sysTemplate`/`sysStudio` 打开独立编辑台；详情栏保留原 `data-sys` 面板并新增独立入口；纯色图层卡片/缩略图（`solidColor`）适配。
- `composer.js`：`inspector` 去掉与时间轴重复的入出点/翻转/关键帧/变换数值/混合/父级下拉；保留 `adjustmentStack` 右侧图层挂载特效控件堆栈与时间轴 `fx N` 角标/`fx 子层` 折叠（AE 多特效控件心智）；新增 `transformDefs`、`solidLayer`、`nullObject` 命令与 `data-solid-color`；根右键在时间轴空白区走 `layerGroups.buildTimelineMenu`。
- `scene-engine.js`：`effect()` 支持 `transform.flipX/flipY` 镜像预设；`content()` 支持 `场景` 纯色 `#rrggbb` 填充；`render()` 对 `extra.nullObject` 组合输出小选择框并仍渲染子层。
- `features/composer/timeline-props.js`：`propsFor` 保留挂载在图层上的 `localEffects` 参数行；`features/composer/fx-console.js` 新增翻转预设索引与别名；`features/composer/layer-groups.js` 新增 `buildTimelineMenu` 与图层「添加预设效果 ▸」；`features/composer/template-preview-modal.js` 移除翻转切换按钮（`applyTransformToLayer` 保留旧字段兼容）。
- 测试：更新 `tools/test_round47_stage_ae.py`、`tools/test_scene_ui.py`；新增 `tools/test_round56_stage_ae_cleanup.py`（云端 `editor` 组 + `cloud_branch.py` `FILES`）；当前工作树 JS 187（vendor 含）、`features/composer/` 12 个模块。

## 第 57 轮补充（2026-12-25）· 演出台滚动保持 + 工具条清理 + AE 标点/跳转/右键

- `containers.js`：`reset()` 保留网格滚动、`refresh()` 捕获/恢复 `gridScroll`、`renderDetails()` 捕获/恢复详情滚动，并监听 `#crGrid` 滚动更新视口状态；`composer.js::inspector()` 恒保留 `#cmControls.scrollTop`；`motion-tools.js` 焦点调用使用 `preventScroll`。
- `composer.js`：删除工具条 8 个冗余按钮（`markIn/markOut/key/easyEase/copyKey/pasteKey/fxConsole/toggleFxRows` 按钮）与 `fxConsole` 分支；`fx N` 角标可点击切换 fx 子层；关键帧/属性轨道/图形编辑器关键帧右键统一 AE 缓动菜单；新增 `prevMarker/nextMarker/addMarkerAt/seekLayerStart/seekLayerEnd/moveToPlayhead/step` 等动作与 `J/K/PageUp/PageDown/Home/End/M/Shift+M/Ctrl+Shift+M/F9` 快捷键；同步当前标记高亮。
- `motion-tools.js`：标记对话框可编辑名称/帧号并删除，标记标签右键菜单与高亮；`layer-groups.js`：图层右键补时间/关键帧/FX 子层项，时间轴空白右键补标记与 fx 子层项；`ae-graph-editor.js`：移除缓动下拉与点击循环缓动，只保留速度曲线预览/定位。
- 测试：更新 `tools/test_round47_stage_ae.py`、`tools/test_round56_stage_ae_cleanup.py`；新增 `tools/test_round57_stage_ae.py`（云端 `editor` 组 + `cloud_branch.py` `FILES`）。
- 第 57 轮补充：工具条删掉 4 个文字导航按钮；`features/composer/timeline-props.js::rowsHTML` 改为 AE 式 `变换` 组（折叠 + 重置）与属性行 `◀ 秒表 ▶`（`keyTimes`/`propPrev`/`propNext`）；`composer.js` 新增 `toggleTransform`/`propPrev`/`propNext` 动作，`sync()` 同步导航按钮禁用态，`resetTransform` 同时清掉独立变换轨道。锚点仍固定中心、X/Y 仍分两行。

## 第 58 轮补充（2026-12-25）· 容器首页归属 + 系统模板 + 我的模板页 + 秒表多点

- `composer.js`：初始与 `exit()` 的 `page` 改为 `rack`（首次进入=容器首页）；顶部三选项卡 `容器设置/演出编辑/我的模板`；新增 `renderTemplatesPage()` 与 `page:templates`（`#cmRack .cm-tpl-page`，只列自存模板+剧本演出，点卡片先弹预览）；`save()` 不再切左库 `我的模板`；秒表动作与 `sync()` 增加 `.on/.at` 与自动打点提示。
- `containers.js`：`cr-sec-builtin` 移入 `cr-sec-sys` 的 `.cr-builtin`（系统内置演出模板）；`showTpl` 放宽到 `全部/系统`；`group=系统` 无实例时 `forceTemplates` 走模板区而非空态；`全部` 空态仍保留三步开始。新增 `.cm-tpl-*` 布局/视觉与 `.cr-builtin` 样式（核心布局 + 组件层各归其位）。
- 测试：新增 `tools/test_round58_stage_home.py`（云端 `editor` 组 + `cloud_branch.py` `FILES`）；更新 `test_round30.py`、`test_workspace_views.py`、`test_editor_fixes.py`。

## 第 59 轮补充（2026-12-25）· 系统模板区收口 + 剧本入口回首页 + ◆ 当前帧打点

- `containers.js`：`showTpl` 仅 `group===SYS`；非系统分类清空 `.cr-builtin` 与 `sys-template` DOM；`reset(id,keepGroup)` 让系统模板/系统容器添加后保留当前分类。
- `composer.js`：`edit()` 改落 `page='rack'`（保存旧编辑 head、`compTabs.activate('home')`）；新增 `propKey` 当前帧加/删关键帧动作（支持旧联合关键帧迁移、移除最后一点自动关动画并冻结当前值）；`sync()` 同步 `.cm-prop-key.at`；秒表提示补充 ◆ 用法。
- `timeline-props.js` / `index.html` / CSS：属性行增加 `◆`（`#i-keyframe`、`data-cm="propKey:owner:token"`）；重置按钮收为 AE 式蓝色文字，导航/秒表使用 `--cm-kf-blue`。
- 测试：`test_round58_stage_home.py` 增补第 59 轮断言；`test_round45_ui_ae.py`、`test_round47_stage_ae.py`、`test_round56_stage_ae_cleanup.py`、`test_editor_fixes.py` 改为先进入「系统容器」分类找模板；`test_scene_ui.py` 在 `edit()` 后显式 `page:edit`。

## 第 60 轮补充（2026-12-25）· 演出台 AE 化全面落地

- 新增 3 个 `features/composer/` 模块（`index.html` 在 `composer.js` 之前加载）：`ae-menubar.js`、`ae-effects-panel.js`、`ae-timeline-enhancements.js`；当前 `features/composer/` 共 15 个模块。
- 升级 `dialogs.js`（真实级联 `children` / `swatch` / `checked`）、`scene-engine.js`（可选 `layer.extra.anchor`）、`containers.js`（模板描述去代码化）、`composer.js`（`run()` 修复、菜单栏、双层时间尺+工作区、属性关键帧拖拽、拖层排序、悬停应用效果、Shy/过滤/缩放滑条、倍速/分辨率/PNG 截图、AE 快捷键）、`layer-groups.js`、`media-bin.js`、`timeline-props.js`、`ae-graph-editor.js`、`ae-panels.js`、`fx-console.js`、`comp-tabs.js`。
- 样式严格分层（`core/layout/{composer,dialogs}.css`、`components/{composer,containers,feedback,atelier}.css`），`skin_lint --strict --warn-as-error` 0 错误 / 0 警告。
- 测试：新增 `tools/test_round60_stage_ae_complete.py`（云端 `editor` 组 + `cloud_branch.py` `FILES`）。
