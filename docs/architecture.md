# 摸工坊架构说明（轻量六边形 + Feature-First）

> 适用范围：当前仓库的 Rust workspace + 原生静态前端。本文描述**现有真实代码**的分层与边界，以及本轮分层 / feature-first 重构（已完成并集成）的最终结构。文件级清单见 [FILE_MAP.md](FILE_MAP.md)。

## 1. 系统定位与总体形态

摸工坊把「剧本 / 媒体定义 / 角色表」编译成统一时间轴，前端用它做实时预览和编辑，后端用它导出 RGL / SRT / CSV / JSON / 渲染清单 / Premiere XML / `.rgpj`，并可驱动无头浏览器 + ffmpeg 做离线 MP4 / 原视频+MP4 黑白蒙版双导出 / PNG / 音频成片（可选回声原生或 Voukoder 风格专业编码与 GPU 高速渲染；旧 `mov` 透明格式仅留 API 兼容）。

```
                    ┌──────────────────────────────────────────────┐
                    │ 入口层 / 控制器（Entry & Controllers）        │
                    │ frontend/index.html + main.js + 模式控制器    │
                    │ server main/lib 路由、CLI、Tauri 宿主         │
                    └───────────────┬──────────────────────────────┘
                                    │ 调用公开 API / 事件 / HTTP
          ┌─────────────────────────┼──────────────────────────────┐
          │                         │                              │
┌─────────▼─────────┐   ┌───────────▼────────────┐   ┌─────────────▼────────────┐
│ 功能模块 Features  │   │ 领域 Domain（纯规则）   │   │ 基础设施适配 Infra        │
│ 普通/专业/AVG/演出  │──▶│ kernel::* 规则与模型    │◀──│ HTTP/文件/WASM/子进程/    │
│ 时间轴、弹窗、导出  │   │ rules.rs、domain/layers │   │ 浏览器存储/WebGL/语音     │
└─────────┬─────────┘   └───────────┬────────────┘   └─────────────┬────────────┘
          │                         │                              │
          └──────────────┬──────────┴──────────────┬───────────────┘
                         │                         │
              ┌──────────▼──────────┐   ┌──────────▼──────────┐
              │ 最小共享层 Shared    │   │ 测试与文档 Tests/Docs│
              │ MW 工具/事件/字典    │   │ tools/*、docs/*      │
              └─────────────────────┘   └─────────────────────┘
```

两个运行时进程边界：

- **原生侧**：`crates/kernel`（纯领域库） ← `crates/server`（HTTP + 基础设施） ← `crates/cli` / `src-tauri` / `crates/desktop`。`crates/rules-wasm` 把 `kernel::rules` 编成浏览器可加载的 WASM。
- **浏览器侧**：`frontend/*.html` + `frontend/js/*.js` + `frontend/css/*.css` + `frontend/skins/*`，通过 `window.MW` 命名空间共享状态/事件/API；与原生侧通过本地 HTTP 和 WASM 规则包通信。

## 2. 分层职责与目录映射

### 2.1 Rust 侧

| 层 | 目录 / 文件 | 职责 | 依赖规则 |
|---|---|---|---|
| 入口 / 控制器 | `crates/server/src/main.rs`、`crates/server/src/lib.rs`（启动/分发/门面；`mod` 挂载 + `pub(crate) use` 重导出）、`crates/server/src/{project_store,project_open,asset_serve,http_transport,perf_support,video_list,assistant_ops}.rs`、`crates/server/src/infra/http/{get,routes_core,routes_perf,routes_workshop}.rs`、`crates/cli/src/main.rs`、`crates/desktop/src/main.rs`、`src-tauri/src/main.rs` | 解析启动参数、绑定端口/窗口、HTTP 路由（按 GET/核心/演出/工坊分组）、请求 JSON 校验、调用内核或适配器、组织响应；第 44 轮把工程存储/打开、素材服务、HTTP 传输、演出提示、视频列表、助手操作从 `lib.rs` 拆为 `pub(crate)` 子模块 | 可依赖全部下层；不承载可复用业务规则；`lib.rs` 仅保留启动、`App` 状态与门面 |
| 功能 / 应用服务 | `crates/kernel/src/{export,interactive,timeline,rgpj,boardcast,echo_log,syntax,snippets,importer,perf}.rs`（薄门面，内部 `#[path]` 挂载 + `pub use` 重导出）+ `crates/kernel/src/features/{export,interactive,timeline,rgpj,boardcast,echo_log,syntax,snippets,importer}/*`；`features/perf/*`（`catalog_build.rs`/`show.rs`/`apply.rs` 再拆下级子目录）；`layout.rs`、`motion.rs`、`crates/kernel/src/sequence.rs`；`crates/server/src/{movie,package,relink,workshop,characters,dubbing,xlsx,smart,audio_ops,video_store,media_links,dialog,mcp}.rs` | 一条业务能力的完整流程；如时间轴编译、离线成片、工程打包、素材找回、配音、角色表批改；第 44 轮把内核各巨型文件拆为 feature 子模块，原路径保留公共 API | 依赖领域层；服务端能力模块只依赖 kernel 公共 API 与 `server` 内部基础设施；共享规则 revision 7 文件（`rules/richtext/layout/model/media/motion/formulas.rs`）本轮刻意不拆，保持 revision 哈希边界 |
| 领域层（纯规则） | `crates/kernel/src/domain/{mod,layers}.rs`、`model.rs`、`syntax.rs`、`media.rs`、`project.rs`、`echo_log.rs`、`formulas.rs`、`richtext.rs`、`rules.rs` | 数据模型、语法解析、媒体/角色表、覆盖层、编译装配、`.rgpj` 结构、富文本/缓动/几何/模板求值、图层槽位规则 | 只依赖标准库、`serde`、`serde_json`、`regex`、`thiserror` 等纯库；不依赖 server、DOM、HTTP、文件系统（例外见 §7）；`domain/layers.rs` 只用标准库 |
| 基础设施适配 | `crates/server/src/infra/{mod.rs,http/*}`、`crates/server/src/{project_store,project_open,asset_serve,http_transport,perf_support,video_list,assistant_ops}.rs`、`crates/server/src/{audio_ops,dubbing,dialog,movie,package,relink,video_store,workshop,xlsx,media_links}.rs`；`crates/rules-wasm/src/lib.rs`；`src-tauri/src/updater.rs`；以及 `server/lib.rs` 中文件/HTTP/子进程/路径安全辅助函数 | HTTP 服务、路由适配组、工程 `.emprojects` 存储与打开、素材白名单与静态服务、HTTP 传输/Range、文件白名单与原子写入、ZIP、Windows 语音、ffmpeg/ffprobe/Edge 子进程、PowerShell 对话框、WASM ABI、GitHub 更新 | 负责外部世界细节；把结果转成领域数据结构/JSON，不让上层直接拼 shell 或裸路径 |
| 门面 / 共享 | `crates/kernel/src/lib.rs`（`Build`、`build`、`summary`、`catalog`）、`crates/kernel/src/error.rs`（`EfError`/`Diagnostics`）、`crates/rules-wasm/src/lib.rs`（`rules_alloc`/`rules_free`/`rules_call`/`rules_ease`） | 统一诊断、编译入口、静态目录、浏览器规则 ABI | 最小化；不写业务特例 |

Rust 模块依赖方向（目标与现状基本一致）：

```
entrypoints (server main/lib, cli, desktop, src-tauri)
        │
        ├──▶ server capability/infra adapters (movie/package/dubbing/relink/...)
        │              │
        │              ▼
        └────────▶ moworkshop_kernel (facade: lib.rs)
                              │
             ┌────────────────┼─────────────────┐
             ▼                ▼                 ▼
        domain/model     compile pipeline    shared rules
        syntax/media/    timeline/layout/    rules.rs (native
        project/echo_log motion/perf/export  + WASM, revision)
             │
             ▼
        domain/layers (pure, no serde)
```

说明：第 44 轮后 `crates/server/src/lib.rs` 已由约 2.75k 行降到约 1.0k 行，只保留服务启动、`App` 状态、共享门面与 `Headless` 导出；工程存储/打开、素材服务、HTTP 传输、演出提示、视频列表、助手操作分别拆到 `project_store.rs`、`project_open.rs`、`asset_serve.rs`、`http_transport.rs`、`perf_support.rs`、`video_list.rs`、`assistant_ops.rs`，并在 `lib.rs` 以 `mod ...; pub(crate) use ...::*;` 重导出，原 `crate::server` 内部调用路径不变。`route_get`/`route_post` 继续委托给 `crates/server/src/infra/http/*` 的路由组（`owns(path)` + `handle(...)`）。`routes_*` 仍通过 `super::super::super::*` 使用 `lib.rs` 的 `pub(crate)` 辅助，后续可继续收敛可见性，但须保持 `App` 状态、白名单与错误码语义不变。

### 2.2 前端侧

| 层 | 目录 / 文件 | 职责 | 依赖规则 |
|---|---|---|---|
| 入口 / 控制器 | `frontend/index.html`、`frontend/movie.html`、`frontend/js/main.js`、`core.js`、`edit-workspace.js`、`ui-state.js`、`runtime-log.js`、`echo-shell.js`、`stage.js`、`timeline.js`、`editor.js`、`panels.js`、`dialogs.js`、`perf-stage.js`、`avg-studio.js`、`rgl-editor.js`、`composer.js`、`movie.js`、`file-explorer.js`、`sound-studio.js`、`spine-studio.js`、`ui-gallery.js`、`ui-audit.js`、`drop-open.js` 等 | 页面启动、DOM 绑定、模式切换、状态/事件调度、消费 feature 工厂并调用 API/领域函数 | 协调者；只做状态/编排/事件绑定；不复制业务规则，不把纯计算/渲染细节堆回控制器；通过 `MW.*` 与 `MW.Features.<Area>.createX(ctx)` 协作 |
| 功能模块 | `frontend/js/features/<area>/<topic>.js`：`stage/`（22）、`echo-normal/`（9）、`timeline/`（17）、`dialogs/`（8）、`editor/`（4）、`avg-studio/`（13）、`perf/`（9）、`library/`（2）、`composer/`（1）；另有旧式功能脚本 `stage-pro.js`、`workbench.js`、`reel.js`、`sequences.js`、`studio-camera.js`、`char-stage.js`、`casting.js`、`containers.js`、`motion-tools.js`、`avg-tools.js`、`dialog-design.js`、`smart-project.js`、`diff-batch.js`、`project-home.js`、`global-search.js`、`video-library.js`、`echo-order.js`、`command-zh.js` 等 | 单个可独立描述的编辑/展示能力；普通/舞台/时间轴/弹窗/编辑器/AVG/演出台已按第 44 轮拆分到 `features/<area>/` 工厂模块（控制器保留公开入口）；第 45 轮新增素材库纯渲染、容器逐属性时间轴、逐属性关键帧轨道 3 个模块 | 通过 `MW.api`、`MW.Rules`、`MW.EchoOrder`、`MW.S` 公共数据契约与事件交互；依赖由控制器通过 `ctx` 注入；不直接依赖另一功能私有变量 |
| 领域（纯规则/数据） | `frontend/js/echo-order.js`、`frame-layout.js`（坐标入口，委托 `MW.Rules`）、`scene-engine.js`（演出模板 v1 的编解码/插值/分组/裁剪/翻转/渲染）、`command-zh.js`、`film-color.js`、`optics.js`、`cine.js`、`voices.js`、`frontend/js/domain/{canvas-fit,media-codec,stage-math,font-metrics,echo-text,commands,command-languages,command-docs,sound-syntax,show-syntax,sound-magic,echo-labels,system-panels}.js` | 纯规则、格式编解码、参数表、颜色/效果预设；浏览器无法独立完成的测量交给渲染器/Canvas | 不直接 `fetch`；不直接操作工程外 DOM（`scene-engine.js` 绘制用到 Canvas 上下文，属于渲染边界） |
| 基础设施适配 | `frontend/js/infra/http.js`、`kernel-rules.js`（WASM 规则加载与 JSON 编解码）、`core.js` 内 `MW.api`（HTTP 封装，复用 `MW.Infra.createHttp`）、`native-chrome.js`、`preferences.js`、`skin.js`、`updater.js`、`ai-remote.js`、`gpu-mode.js`、`lens-pixels.js`（WebGL 像素通道）、`movie.js`（离线出片专用通道） | 浏览器能力、存储、网络、WASM/WebGL、Tauri 桥接、桌面宿主命令 | 把外部依赖封装为 Promise / 数据对象；不回写业务状态机 |
| 最小共享层 | `frontend/js/shared/utils.js`（`MW.Shared = {clamp, roundTo, finiteNumber}`）、`frontend/js/shared/script-card.js`（`MW.ScriptCard`：卡片模型/头、正文富文本 `bodyHTML`、左侧分类小图标 `leadHTML`、共享内联编辑 `inlineEdit`、右键菜单 `menuItems`）；`core.js` 中的 `MW.$`、`MW.$$`、`MW.esc`、`MW.clamp`、`MW.clone`、`MW.debounce`、`MW.fmtTime`、`MW.icon`、`MW.escapeRe`、`MW.on`/`MW.emit`、`MW.S`、`MW.api`、`MW.update/undo` 等；`preferences.js` 的公开规则 | 跨模块通用工具、事件与状态约定、偏好键、静态目录 | 只放通用能力；具体业务规则放领域或功能层 |

#### 2.2.1 前端 feature 模块清单（第 44 轮拆分后）

| 目录 | 控制器 | 工厂命名空间 | 模块文件（全部） |
|---|---|---|---|
| `frontend/js/features/stage/` | `stage.js` | `MW.Features.Stage.create*`（`interactive-preview.js` 旧式为 `MW.InteractivePreview`） | `background-painters`、`bubble-geometry`、`gif-frames`（既有）；第 44 轮新增 17 个：`stage-assets`、`stage-background`、`video-frames`、`video-keying`、`video-playback`、`post-fx`、`scene-effects`、`sprite-renderer`、`scene-overlays`、`bubble-chat`、`bubble-dynamic`、`bubble-hp`、`bubble-samples`、`stage-interaction`、`stage-ui`、`stage-sound-magic`、`stage-sound-tts`；另有 `interactive-preview`；第 45 轮新增 `scene-prop-tracks`（`MW.Features.Scene.PropTracks`，独立挂载，不归 `Stage`） |
| `frontend/js/features/echo-normal/` | `echo-normal.js` | `MW.Features.EchoNormal.create*` | 既有 `ipw-geometry`、`media-ops`、`char-ops`；第 44 轮新增 `props-form`、`char-page`、`media-tools`、`video-page`、`episodes`、`dialogs-io` |
| `frontend/js/features/timeline/` | `timeline.js` | `MW.Features.Timeline.create*`（`library-drop.js` 旧式为 `MW.LibraryDrop`） | 既有 `library-drop`、`quick-jump`、`tool-rail`、`clip-editor`；第 44 轮新增 `markers`、`layer-mode`、`track-state`、`hierarchy`、`show-syntax`、`timeline-map`、`clip-render`、`clip-replace`、`selection`、`clip-writeback`、`clip-split`、`timeline-drop`、`clip-clipboard` |
| `frontend/js/features/dialogs/` | `dialogs.js` | `MW.Features.Dialogs.create*` | 第 44 轮新增 8 个：`export-io`、`field-clipboard`、`import-dialog`、`settings`、`documents`、`ai-mcp`、`project-extra`、`history-problems` |
| `frontend/js/features/editor/` | `rgl-editor.js` / `editor.js` | `MW.Features.Editor.create*`（`sound-chips.js` 另有 `MW.SoundDuration`） | 既有 `sound-chips`；第 44 轮新增 `rgl-highlight`、`rgl-context`、`rgl-completion` |
| `frontend/js/features/avg-studio/` | `avg-studio.js` | `MW.Features.AvgStudio.create*` | 第 44 轮新增 13 个：`actions`、`block-ops`、`code-views`、`debug-actions`、`debug-view`、`events`、`help`、`insert-menu`、`keyboard`、`navigation`、`playback`、`preview-view`、`tree-view` |
| `frontend/js/features/perf/` | `perf-stage.js` | `MW.Features.Perf.create*`（`preset-container.js` 为 `MW.Features.Perf.buildPresetContainer`） | 既有 `restore-at-end`、`preset-container`；第 44 轮新增 `trial-helpers`、`library-view`、`preview-view`、`mini-timeline`、`preset-store`、`param-panel`、`quickbar` |
| `frontend/js/features/library/` | `panels.js` | `MW.Features.Library`（`library-files` 纯数据；`createMaterialPanels` 工厂） | `library-files`；第 45 轮新增 `material-panels`（素材库各页签纯渲染） |
| `frontend/js/features/composer/` | `composer.js` | `MW.Features.Composer.createTimelineProps` | 第 45 轮新增 `timeline-props`（AE 风格逐属性行/小时钟/seed/freeze） |

> 第 44 轮拆分保持副作用在控制器：feature 模块只导出可注入依赖的工厂/纯对象，控制器负责 DOM 写入、事件绑定、文档事务与写回；原控制器公开入口（`MW.Stage`、`MW.EchoNormal`、`MW.Timeline`、`MW.Dialogs`、`MW.AvgStudio`、`MW.PerfStage` 等）保持不变。

#### 2.2.2 脚本加载顺序（与当前 HTML 实际一致）

`frontend/index.html` 启动前还有内联 GPU 标记脚本、CSS 层与皮肤登记表 `skins/index.js`；当前（第 61 轮 Demo `0.2.0`）实际外链脚本 **183 个**、样式表 **60 个**（以 `frontend/index.html` 实际为准）。以下保留第 44 轮基线的 **159 个外链脚本** 编号顺序作历史对照（同步执行，依赖由顺序保证）：

```
  1. skins/index.js
  2. js/shared/utils.js
  3. js/shared/script-card.js
  4. js/infra/http.js
  5. js/domain/font-metrics.js
  6. js/domain/echo-text.js
  7. js/core.js
  8. js/edit-workspace.js
  9. js/ui-state.js
 10. js/runtime-log.js
 11. js/gpu-mode.js
 12. js/echo-order.js
 13. js/kernel-rules.js
 14. js/domain/commands.js
 15. js/native-chrome.js
 16. js/domain/command-languages.js
 17. js/domain/command-docs.js
 18. js/domain/sound-syntax.js
 19. js/domain/show-syntax.js
 20. js/command-zh.js
 21. js/frame-layout.js
 22. js/domain/stage-math.js
 23. js/features/stage/background-painters.js
 24. js/features/stage/bubble-geometry.js
 25. js/features/stage/gif-frames.js
 26. js/domain/sound-magic.js
 27. js/vendor/spine-webgl.js
 28. js/spine-runtimes.js
 29. js/spine-portrait.js
 30. js/features/stage/stage-assets.js
 31. js/features/stage/stage-background.js
 32. js/features/stage/video-frames.js
 33. js/features/stage/video-keying.js
 34. js/features/stage/video-playback.js
 35. js/features/stage/post-fx.js
 36. js/features/stage/scene-effects.js
 37. js/features/stage/sprite-renderer.js
 38. js/features/stage/scene-overlays.js
 39. js/features/stage/bubble-chat.js
 40. js/features/stage/bubble-dynamic.js
 41. js/features/stage/bubble-hp.js
 42. js/features/stage/bubble-samples.js
 43. js/features/stage/stage-interaction.js
 44. js/features/stage/stage-ui.js
 45. js/features/stage/stage-sound-magic.js
 46. js/features/stage/stage-sound-tts.js
 47. js/stage.js
 48. js/stage-pro.js
 49. js/sequences.js
 50. js/features/timeline/library-drop.js
 51. js/features/timeline/quick-jump.js
 52. js/features/timeline/tool-rail.js
 53. js/features/timeline/clip-editor.js
 54. js/video-library.js
 55. js/features/timeline/markers.js
 56. js/features/timeline/layer-mode.js
 57. js/features/timeline/track-state.js
 58. js/features/timeline/hierarchy.js
 59. js/features/timeline/show-syntax.js
 60. js/features/timeline/timeline-map.js
 61. js/features/timeline/clip-render.js
 62. js/features/timeline/clip-replace.js
 63. js/features/timeline/selection.js
 64. js/features/timeline/clip-writeback.js
 65. js/features/timeline/clip-split.js
 66. js/features/timeline/timeline-drop.js
 67. js/features/timeline/clip-clipboard.js
 68. js/timeline.js
 69. js/features/editor/sound-chips.js
 70. js/editor.js
 71. js/features/library/library-files.js
 72. js/panels.js
 73. js/preferences.js
 74. js/features/dialogs/export-io.js
 75. js/features/dialogs/field-clipboard.js
 76. js/features/dialogs/import-dialog.js
 77. js/features/dialogs/settings.js
 78. js/features/dialogs/documents.js
 79. js/features/dialogs/ai-mcp.js
 80. js/features/dialogs/project-extra.js
 81. js/features/dialogs/history-problems.js
 82. js/dialogs.js
 83. js/file-explorer.js
 84. js/sound-studio.js
 85. js/updater.js
 86. js/char-stage.js
 87. js/global-search.js
 88. js/project-home.js
 89. js/main.js
 90. js/drop-open.js
 91. js/features/editor/rgl-highlight.js
 92. js/features/editor/rgl-context.js
 93. js/features/editor/rgl-completion.js
 94. js/rgl-editor.js
 95. js/diff-batch.js
 96. js/voices.js
 97. js/domain/media-codec.js
 98. js/domain/echo-labels.js
 99. js/domain/canvas-fit.js
100. js/features/echo-normal/ipw-geometry.js
101. js/features/echo-normal/media-ops.js
102. js/features/echo-normal/char-ops.js
103. js/spine-studio.js
104. js/features/echo-normal/props-form.js
105. js/features/echo-normal/char-page.js
106. js/features/echo-normal/media-tools.js
107. js/features/echo-normal/video-page.js
108. js/features/echo-normal/episodes.js
109. js/features/echo-normal/dialogs-io.js
110. js/echo-normal.js
111. js/ai-remote.js
112. js/ui-gallery.js
113. js/echo-shell.js
114. js/features/avg-studio/code-views.js
115. js/features/avg-studio/help.js
116. js/features/avg-studio/playback.js
117. js/features/avg-studio/preview-view.js
118. js/features/avg-studio/tree-view.js
119. js/features/avg-studio/navigation.js
120. js/features/avg-studio/block-ops.js
121. js/features/avg-studio/actions.js
122. js/features/avg-studio/debug-view.js
123. js/features/avg-studio/debug-actions.js
124. js/features/avg-studio/keyboard.js
125. js/features/avg-studio/events.js
126. js/features/avg-studio/insert-menu.js
127. js/avg-studio.js
128. js/features/perf/restore-at-end.js
129. js/features/perf/preset-container.js
130. js/features/perf/trial-helpers.js
131. js/features/perf/library-view.js
132. js/features/perf/preview-view.js
133. js/features/perf/mini-timeline.js
134. js/features/perf/preset-store.js
135. js/features/perf/param-panel.js
136. js/features/perf/quickbar.js
137. js/perf-stage.js
138. js/film-color.js
139. js/lens-pixels.js
140. js/optics.js
141. js/cine.js
142. js/domain/system-panels.js
143. js/features/stage/interactive-preview.js
144. js/scene-engine.js
145. js/containers.js
146. js/atelier.js
147. js/smart-project.js
148. js/dialog-design.js
149. js/avg-tools.js
150. js/studio-camera.js
151. js/casting.js
152. js/motion-tools.js
153. js/show-recipes.js
154. js/show-hub.js
155. js/composer.js
156. js/workbench.js
157. js/reel.js
158. js/skin.js
159. js/ui-audit.js
```

> 第 45 轮插入位置（总计 162 个，以 `frontend/index.html` 实际为准）：`features/library/material-panels.js` 紧随 `features/library/library-files.js`（原 71）之后；`features/stage/scene-prop-tracks.js` 紧随 `features/stage/interactive-preview.js`（原 143）之后、`scene-engine.js`（原 144）之前；`features/composer/timeline-props.js` 在 `containers.js` 之后、`composer.js`（原 155）之前。

`frontend/movie.html` 只加载出片绘制子集，第 44 轮基线 **46 个外链脚本**（第 45 轮新增 `features/stage/scene-prop-tracks.js` 后为 **47 个**），基线顺序如下（`media-codec.js` 紧邻 `core.js` 之前；`stage.js` 在所有 stage feature 之后）：

```
  1. js/shared/utils.js
  2. js/infra/http.js
  3. js/domain/font-metrics.js
  4. js/domain/echo-text.js
  5. js/domain/media-codec.js
  6. js/core.js
  7. js/echo-order.js
  8. js/kernel-rules.js
  9. js/frame-layout.js
 10. js/domain/stage-math.js
 11. js/features/stage/background-painters.js
 12. js/features/stage/bubble-geometry.js
 13. js/features/stage/gif-frames.js
 14. js/domain/sound-syntax.js
 15. js/domain/sound-magic.js
 16. js/vendor/spine-webgl.js
 17. js/spine-runtimes.js
 18. js/spine-portrait.js
 19. js/features/stage/stage-assets.js
 20. js/features/stage/stage-background.js
 21. js/features/stage/video-frames.js
 22. js/features/stage/video-keying.js
 23. js/features/stage/video-playback.js
 24. js/features/stage/post-fx.js
 25. js/features/stage/scene-effects.js
 26. js/features/stage/sprite-renderer.js
 27. js/features/stage/scene-overlays.js
 28. js/features/stage/bubble-chat.js
 29. js/features/stage/bubble-dynamic.js
 30. js/features/stage/bubble-hp.js
 31. js/features/stage/bubble-samples.js
 32. js/features/stage/stage-interaction.js
 33. js/features/stage/stage-ui.js
 34. js/features/stage/stage-sound-magic.js
 35. js/features/stage/stage-sound-tts.js
 36. js/stage.js
 37. js/preferences.js
 38. js/film-color.js
 39. js/lens-pixels.js
 40. js/optics.js
 41. js/cine.js
 42. js/scene-engine.js
 43. js/containers.js
 44. js/dialog-design.js
 45. js/studio-camera.js
 46. js/movie.js
```

> 第 45 轮 `movie.html` 在 `cine.js`（原 41）之后、`scene-engine.js`（原 42）之前插入 `js/features/stage/scene-prop-tracks.js`（总计 47 个）；素材库/容器时间轴模块不加入出片页。

> 新增/移动脚本时以 `frontend/index.html` / `frontend/movie.html` 实际 `<script>` 顺序为准，必须同步更新本列表与 `docs/FILE_MAP.md`。`movie.html` 必须与 `index.html` 保持同一份 stage 依赖链；只影响编辑器的脚本不要加入 `movie.html`。

### 2.3 CSS / 皮肤层

样式按 `frontend/css/core/reset.css` 声明的单一层序组织：

```
@layer avgFallback, tokens, structure, components, skin;
```

- `tokens`：`css/core/tokens.css` 默认契约变量，皮肤 `tokens.css` 覆盖；颜色/字号/圆角/阴影/间距只在这里定义。
- `structure`：`css/core/layout/*.css`，只管位置、尺寸、排列、层级，不出现视觉字面量（`tools/ui_skin/skin_lint.py` 检查）。
- `components`：`css/components/*.css`，只用契约 token，不写死颜色。
- `skin`：`frontend/skins/<id>/components.css`、`parts/*.css` 与 `enhance.js` 注入的样式，可压过应用组件视觉。
- `frontend/skins/index.js` 是自动生成登记表（`tools/ui_skin/skin_registry.py`），必须位于 `<link data-skin>` 之后。

### 2.4 模块化拆分与命名约定（第 44 轮，硬规则）

**前端**：

1. **控制器只做状态与编排**：`stage.js`、`echo-normal.js`、`timeline.js`、`dialogs.js`、`rgl-editor.js`、`avg-studio.js`、`perf-stage.js` 等只保留模式状态、事件绑定、DOM 端口、文档事务与对外公开对象；纯算法、渲染分支、表单 HTML、列表/片段生成、读写辅助必须拆到 `frontend/js/features/<area>/<topic>.js`。
2. **经典脚本 + IIFE + 工厂**：新模块必须使用 `(function () { 'use strict'; const MW = (window.MW = window.MW || {}); MW.Features = MW.Features || {}; MW.Features.<Area> = MW.Features.<Area> || {}; function createX(ctx = {}) { ... } MW.Features.<Area>.createX = createX; })();` 形式；**禁止 `import`/`export`、禁止顶层变量/函数污染 `window`**；跨模块依赖全部经 `ctx` 注入（回调、状态 getter、共享函数），模块文件头写清 `Layer / Responsibility / Depends on / Exposes`。
3. **控制器消费工厂**：控制器在初始化时调用 `MW.Features.<Area>.createX(ctx)` 并解构所需方法；feature 模块不得反向直接修改另一模块的私有闭包状态。
4. **加载顺序**：feature 脚本必须在对应控制器之前加载到 `frontend/index.html`；离线出片用到的必须在 `frontend/movie.html` 同样加载（stage 模块当前为 `background-painters` → `bubble-geometry` → `gif-frames` → 第 44 轮 17 个 stage feature → `stage.js`）。
5. **新复杂功能必须解耦并登记（强制）**：新增复杂功能/大段逻辑不得继续堆进控制器或巨型文件；必须新建 `features/<area>/<topic>.js`（或对应 Rust feature 子模块），保留原公开入口与兼容路径，并**同时**更新：
   - `frontend/index.html` 与（如出片需要）`frontend/movie.html`；
   - `docs/FILE_MAP.md` 对应分组与文件行；
   - `docs/modules/<相关模块>.md`；
   - 维护手册（`docs/维修手册.md`，如尚未创建按该路径补建；技能镜像 `skills/moworkshop-maintenance/` 同步）；
   - `tools/contract_review.py` 的 `_BUNDLES`（静态断言同时读取控制器与 feature 目录，新模块不登记会导致断言读不到代码）；
   - 对应测试与 `tools/cloud_branch.py` / `tools/cloud_regression.py` 登记（新增测试/夹具显式进 `FILES`/`BINARY`）。
6. **既有兼容例外**：`interactive-preview.js`（`MW.InteractivePreview`）、`library-drop.js`（`MW.LibraryDrop`）、`preset-container.js`（`MW.Features.Perf.buildPresetContainer`）、`sound-chips.js`（`MW.SoundDuration`）、`library-files.js`（`MW.Features.Library` 纯对象）为兼容旧挂法的特例；新模块不沿用直接挂 `MW.*` 的做法。

**Rust**：

1. **薄门面 + `#[path]` 子模块**：内核巨型文件保持原路径（`export.rs`、`interactive.rs`、`timeline.rs`、`rgpj.rs`、`boardcast.rs`、`echo_log.rs`、`syntax.rs`、`snippets.rs`、`importer.rs`、`perf.rs`），内部用 `#[path = "features/<area>/<topic>.rs"] mod ...;` 挂载，`pub use` 重导出公共 API；`features/perf/{catalog_build,show,apply}.rs` 继续用 `#[path = "catalog_build/..."]` 等拆下级子目录；原 `crate::xxx::*` 公共路径与测试路径不变。
2. **服务端根门面**：`crates/server/src/lib.rs` 拆出 `project_store.rs`、`project_open.rs`、`asset_serve.rs`、`http_transport.rs`、`perf_support.rs`、`video_list.rs`、`assistant_ops.rs`，在根用 `mod ...; pub(crate) use ...::*;` 保持内部调用路径；服务启动、`App` 状态与最上层门面留在 `lib.rs`。
3. **共享规则哈希边界**：`rules.rs`、`richtext.rs`、`layout.rs`、`model.rs`、`media.rs`、`motion.rs`、`formulas.rs` 是 `rules::revision()` 直接 `include_str!` 的 7 个 revision 文件，第 44 轮**未拆**；如需拆分必须先设计 revision 迁移并重建 WASM（`tools/build_rules.py`）与契约测试，不能直接移动内容。
4. **新复杂功能同样必须拆模块并登记**：先判断归属 kernel feature / server capability / infra，保留既有 `pub` 路径与兼容门面；同步更新 `docs/FILE_MAP.md`、`docs/modules/*.md`、`docs/维修手册.md`、`tools/contract_review.py` `_BUNDLES`（涉及静态断言时）、测试与云端清单。

## 3. 依赖规则

### 3.1 分层规则（重构验收标准，已落地）

1. **入口/控制器 → 功能 → 领域**：控制器只做参数解析、编排与响应；功能模块组合领域规则；领域模块不知道 HTTP、窗口、文件系统、DOM 或全局状态。
2. **基础设施实现边界**：HTTP、文件、WASM、WebGL、语音、子进程、外部 API 都放在基础设施层；上层依赖接口/纯数据，不直接依赖具体工具（如 ffmpeg 命令行拼装、PowerShell）。
3. **共享层最小且纯**：`shared` 只含无业务语义的工具/协议；领域规则不放进 shared，避免“万能 utils”。
4. **功能之间不通过全局变量暗通**：跨功能协作使用公开门面（Rust 模块公开函数、`MW.*` 上的公开对象/事件）；禁止读写另一功能模块的私有闭包状态。
5. **单向数据流**：界面操作 → 文档/时间轴状态变更 → API/规则计算 → 事件通知各视图刷新；不要在绘制函数里悄悄修改工程数据。
6. **单一真值**：跨端规则（zorder/槽位、坐标、富文本样式、时间轴编译）只能在一处定义，其他端消费/适配（见 §5）。
7. **向后兼容的门面**：保留现有公共路径（如 `moworkshop_kernel::model::*`、`moworkshop_kernel::timeline::compile`、`window.MW` 全局、`frontend/js/stage.js` 等入口文件），新模块通过重导出接入。本轮重构已按此完成旧入口保留。

### 3.2 当前允许的务实例外（后续可继续收敛）

| 例外 | 位置 | 说明 / 收敛方向 |
|---|---|---|
| kernel 内含进程/文件系统调用 | `crates/kernel/src/render.rs` 查找 ffmpeg 并构造命令、`crates/kernel/src/smart.rs` 仅生成数据但依赖 `project`/`rgpj` | 领域库不应直接生成成片；后续可把进程执行与命令细节移回 `server`（或保留 kernel 中仅纯 `build_encode_command` 的部分并标注边界） |
| CLI 依赖 server | `crates/cli/src/main.rs` 使用 `moworkshop_server::Headless` 提供工具/快照 | 复用服务端应用层是有意的；但 CLI 不应绕过 `Headless` 直接复制业务逻辑 |
| 前端功能直接调用其他功能 | `stage.js` 调用 `MW.StagePro` 可选钩子；`composer.js`/`reel.js`/`motion-tools.js` 使用 `MW.SceneEngine`、`MW.Stage.compositeTools`；`echo-normal.js` 使用 `MW.Stage`/`MW.Rules` | 这些调用已是公开对象上的方法；稳定契约已写入模块文档与测试，避免相互读闭包变量 |
| `core.js` 同时是共享层与文档控制器 | `frontend/js/core.js`（约 1.1k 行） | 已抽出 `frontend/js/infra/http.js`（HTTP 适配）与 `frontend/js/shared/utils.js`（纯工具）；`core.js` 保留 `MW.S`/`MW.api`/事件/事务/保存与 `window.MW` 导出，后续可继续拆分 |
| 前端规则与 Rust 规则并存 | `echo-order.js` ↔ `domain/layers.rs`/`model.rs`；`frame-layout.js`/`scene-engine.js` ↔ `rules.rs`；`core.js` 的 `parseRich` ↔ `richtext.rs`/`rules.rs` | 以 Rust 真值 + 契约测试收敛；共享规则通过 WASM revision 校验（见 §5.4） |
| `server/lib.rs` 仍是控制器 + 共享工具集合 | 约 1.6k 行；路由已拆到 `infra/http/{get,routes_core,routes_perf,routes_workshop}.rs`，但 `App` 状态、路径白名单、保存/加载/打包辅助、`replay_build`、助手等仍集中在 `lib.rs` | 可继续把共享辅助拆到 `infra/` 子模块；模块内 `pub(crate)`/`pub(super)` 可见性需同步调整，先跑 clippy/lib 测试 |

## 4. 主要功能与模块边界

| 业务能力 | Rust 归属 | 前端归属 | 明确边界 |
|---|---|---|---|
| 剧本解析与 IR | `kernel::syntax`、`kernel::echo_log`、`kernel::media`、`kernel::model` | `core.js`（文本行/覆盖层辅助）、`rgl-editor.js`（编辑体验） | 内核解析是唯一权威；前端 `parseLine` 只做展示/快速交互，不替代编译 |
| 编译与时间轴 | `kernel::project::compile_doc` → `kernel::timeline::compile`（含 `layout`、`motion`、`perf`、`interactive`、`sequence`） | `core.js` `compileNow`、`stage.js` 消费 `S.tl`、`timeline.js` 展示轨道/片段 | 预览、时间轴、缩略图、离线出片共用同一 `Timeline`；前端不重算时间 |
| 场景渲染与编辑 | 无像素渲染（仅几何/语义/帧数据） | `stage.js`（Canvas 2D 合成/命中/播放）、`stage-pro.js`（编辑辅助）、`scene-engine.js`（演出模板合成）、`frame-layout.js`（坐标） | 字形/像素测量与绘制在浏览器；坐标/模板/关键帧规则逐步收敛到 `rules.rs` |
| 普通模式（回声工作台） | 服务端 `/api/media`、`/api/rename`、`/api/snippets`、`/api/import`、`/api/dialog/pick` 等 | `echo-normal.js`、`rgl-editor.js`、`char-stage.js`、`diff-batch.js`、`rgl-editor.js` | 媒体/角色/剧本文本写入走文档事务和撤销；角色差分页对齐回声工坊（列表式分组、底部【角色差分】、完整右键菜单），路径类“选择”直接调用系统选择器（取消不改）；音频页保留【音效】【背景音乐】【音效魔术师】并支持主流音频格式（上传/选择/预览/MIME/打包/时间轴一致）；更名/解析/联想由内核提供 |
| 演出台 / 演出模板 | `kernel::perf`（效果目录、行生成/解析、排期）、`kernel::rules`（模板协议） | `perf-stage.js`、`composer.js`、`scene-engine.js`、`containers.js`、`motion-tools.js`、`optics.js`、`cine.js` | 效果清单/参数/写法只在内核 `perf.rs`；前端只渲染目录与做临时预览；“剧本是唯一事实来源”，模板在确认后才写成 `<compose>` 行 |
| AVG 工作台 | 无独立 Rust 模块（复用编译/导出） | `avg-studio.js`、`avg-tools.js`、`studio-camera.js` | 卡片绑定真实剧本行；卡片正文/左侧小图标/内联编辑/右键菜单与专业模式共用 `MW.ScriptCard`（右键统一 `MW.showContext`/`#ctxRoot .ctx-menu`）；写操作走同一事务；机位存为可忽略注释 |
| 导出 / 往返 | `kernel::export`、`kernel::rgpj`、`kernel::render` | `dialogs.js`（导出 UI/录制）、`core.js` `exportDoc` | 导出格式生成在内核；前端不修改文本语义；`.rgpj` 写回只走显式接口并先备份 |
| 工程与资源管理 | `server::lib`（保存/加载/白名单）、`package.rs`、`relink.rs`、`workshop.rs`、`video_store.rs`、`media_links.rs`、`xlsx.rs` | `dialogs.js`、`panels.js`、`echo-normal.js`、`project-home.js`、`video-library.js`、`smart-project.js` | 路径校验、防穿越、只读白名单在服务端；前端只用 API 与 `@/` 相对路径 |
| 配音 / 语音 | `server::dubbing`、`audio_ops`、`mcp.rs` 工具 | `voices.js`、`char-stage.js`、`echo-normal.js`（音源选择弹窗）、`stage.js`（预览自动播/录音试听） | 本机 Windows SAPI 与云端 BYOK 适配隔离在服务端；配音台 UI 已移除，保留 CLI/MCP 能力；剧本只写引用/时长，密钥不落盘 |
| 离线出片 | `server::movie` + `kernel::render` 编码命令 + 前端 `movie.html`/`movie.js`/`stage.js`/`scene-engine.js` | `dialogs.js` 发起 `/api/movie` 并轮询；`movie.js` 在隔离页面逐帧绘制与混音 | 服务端用临时回环端口 + 一次性 secret 给隔离浏览器提供静态文件和素材；帧/PCM 分批写入编码器，只有全部成功才发布输出 |
| MCP / CLI 自动化 | `server::mcp`（HTTP 与 stdio 共用状态机）、`Headless(App)`；`kernel::smart`；`cli` | 无（编辑器可选调用 MCP 工具，如配音） | 工具契约（30 个工具）由 `mcp.rs` 定义；写操作校验 `ifRevision`，只操作会话/副本 |
| 共享规则（原生 + 浏览器） | `kernel::rules` → `/api/rules`；`crates/rules-wasm` → `frontend/assets/moworkshop-rules.wasm` | `kernel-rules.js`、`frame-layout.js`、`scene-engine.js` | 同一 `rules::dispatch` 与 `revision()`；浏览器加载时必须与原生 `/api/rules` 的 revision 一致 |

## 5. 关键数据流

### 5.1 启动与首屏

```
frontend/index.html
  └─ main.js boot()
       1. await MW.Rules.init()         ← kernel-rules.js 加载 rules WASM；校验 catalog.revision
       2. setupShell(); Stage.init(); Editor.init(); Timeline.init(); Panels.init(); Dialogs.init(); bindAll()
       3. Promise.all([MW.api.bootstrap(), MW.api.perfCatalog()])
            /api/bootstrap → server 调 kernel::build(doc) → {doc, catalog, diagnostics, summary, projects, source}
       4. 若非首页：S.doc/summary/diagnostics 就绪 → MW.compileNow()（/api/compile）→ Stage.prepare()/draw()
       5. applyURL() / 首个有画面句自动定位 / 桌面版检查更新
```

- `server/lib.rs` 的 `App` 保存 `last: Mutex<Option<ProjectDoc>>`、`asset_roots`、`source_files`、`current_root`、`rgpj` 状态和启动时间；`/api/compile` 会刷新 `last` 快照。
- `frontend/js/core.js` 的 `S`（`MW.S`）是前端唯一全局状态对象：`doc`（ProjectDoc）、`tl`（编译结果）、`summary`、`diags`、`selection`、`time`、`undo/redo`、`ui` 状态等。

### 5.2 编辑 → 编译 → 预览

```
用户操作（输入/拖动/面板按钮）
  └─ core.js 文档事务：MW.mark() 记录快照 → 修改 doc.rgl / doc.overrides / doc.media / doc.chars
       └─ MW.scheduleCompile()/compileNow()
            └─ POST /api/compile { doc, diceMode?, diceThreshold? }
                 └─ server: kernel::build(doc) → project::compile_doc
                      ├─ syntax::parse_rgl_with_diags   （剧本 → Statement）
                      ├─ media::parse_media_def / parse_char_table_tsv
                      ├─ project::parse_doc             （装配 Project）
                      └─ timeline::compile              （plan + Sweep → Timeline/Segment/Cue）
                 └─ { timeline, summary, diagnostics }
       └─ 更新 S.tl / S.summary / S.diags → MW.emit('compiled'/'doc')
            ├─ stage.js：按当前帧取 Segment 场景 → Canvas 2D 绘制（含 layout/frame-layout/SceneEngine）
            ├─ timeline.js：按 Timeline segments/stmts/cues/sequences 渲染轨道与片段
            ├─ editor.js：段落/源码视图与诊断行联动
            └─ 其他模式（AVG/演出台/普通模式预览）消费同一 S.tl / S.doc
```

`/api/compile` 在服务端保存 `last` 快照，供后续不携带 `doc` 的请求（如 `/api/media`、`/api/episodes` 之外的只读接口）使用；它也会应用 `diceMode`/`diceThreshold` 的本次判定偏好（`replay_build`），但不写回文档。

### 5.3 导出与工程保存

- 导出：`MW.api.exportDoc(doc, format, compat, forceSplitClip, tracks)` → `POST /api/export` → 内核：
  - `media`/`chars`：解析后规范导出三件套；
  - `rgl` / `rgl-echo`：剧本导出，回声不支持的扩展行以 `# [摸工坊扩展] ...` 注释保留，可 `restore_doc_script` 还原；
  - `srt` / `csv` / `json`（`.mow.json`）/ `manifest` / `xml`（Premiere XML，按 `config.zorder` 逐层发轨，可选 `tracks` 只导出背景/立绘/气泡/BGM/SE/配音等分组）；
  - `rgpj`：仅返回内容，不写盘（真正的写回走 `/api/rgpj/save`）。
- 保存：`MW.saveProject()` → `/api/project/save`；单文档保存 `save_project`，打开 `.rgpj` 或已有多集本地工程时保存为**单个完整 `.emprojects`**（`{format:"emprojects",version:1,episode,episodes,docs,doc}`，`docs` 含全部剧集；服务端从只读 `originPath` 的 `.rgpj` 补齐其他集，不覆盖原 `.rgpj`），文件名取工程名（不再按集拆成多份）。保存带 `originPath` 时以原 `.rgpj` 目录为基准重链相对素材（`relink::linked_copy_at`），`mediaSource` 校验认可该来源，切集读取后仍可继续保存；`/api/media/relink` 的 `source` 校验允许已登记素材根（`asset_roots`）。旧版 `projects/<name>/project.json` 文件夹仍可列出/读取，同名时优先单文件，删除时一并清理。另存副本时若素材来源目录变化会走 `relink::linked_copy`。自动保存仅在有 `dirty`、非练习/示例预览时触发（`core.js` `MW.autosave`）。本地完整工程切换剧集走 `/api/project/load?name=&episode=`，排序/删除走 `/api/project/episodes`（写回同一 `.emprojects`）；`.rgpj` 的剧本顺序/删除走 `/api/rgpj/episodes`，写前备份。
- `.rgpj` 打开：`/api/rgpj/open` → `import_and_register`（`rgpj::import_rgpj` + 登记 `asset_roots`/`source_files`/`current_root`/`rgpj` 状态）。
- `.rgpj` 写回：`/api/rgpj/save` 先读原文件、检查 `createOnly`、用 `rgpj::export_rgpj` 合并当前集与全局字段、`backup_rgpj` 备份，再写 `.tmp` 并重命名覆盖；备份失败即中止。

### 5.4 共享规则（原生 ↔ 浏览器 WASM）

```
crates/kernel/src/rules.rs（+ richtext.rs / layout.rs / model.rs）
   ├─ 原生：server `/api/rules` → rules::dispatch(req)
   └─ WASM：crates/rules-wasm/src/lib.rs → frontend/assets/moworkshop-rules.wasm
             └─ frontend/js/kernel-rules.js：MW.Rules.init() / call(op,args)
                   ├─ frame-layout.js（fit/fromClient/localPoint/fixedBubble/textOrigin）
                   └─ scene-engine.js（decode/encode/pose/flipState/frame/validateGroups/retime...）
```

- `rules::revision()` 对 `rules.rs`、`richtext.rs`、`layout.rs`、`model.rs` 做 FNV-1a 哈希（忽略 CR），写入 `catalog.revision`。
- `kernel-rules.js` 在加载 WASM 后：
  - 若给了 `options.revision`（离线出片快照），校验 WASM 与快照一致；
  - 否则请求 `/api/rules` 的 `catalog`，校验原生服务与 WASM revision 相同；不一致直接拒绝启动。
- `tools/build_rules.py` 构建 WASM；`tools/test_kernel_rules.mjs` 校验产物 revision 与共享 Rust 源码一致，防止「改了 Rust 没重建 WASM」。

### 5.5 离线出片流程

```
dialogs.js 导出成片 / MCP render / CLI render
  └─ POST /api/movie { action: plan|start|status|cancel, source?, options:{doc, ...} }
       └─ server movie::render(app, doc, opts, background)
            ├─ kernel 编译 → Timeline
            ├─ 启动无头 Edge/Chrome（MW_BROWSER 或常见安装路径）
            ├─ 临时回环端口只提供：movie.html、静态资源、本次快照和素材（X-Movie 一次性 secret）
            ├─ 浏览器 movie.js：
            │     fetch /snapshot → MW.Rules.init(...,{revision}) → Stage.movieFrame(...)
            │     逐帧生成 PNG/JPEG 批次 → POST /frames/N（二进制批次）
            │     音频：AudioContext/OfflineAudioContext 解码 BGM/语音/音效 → POST /mix 后分块 POST /pcm
            │     结束 POST /done（或 /failed）
            └─ 服务端把帧与 PCM 分批写入 ffmpeg（H.264/AAC、PNG、MP4 黑白蒙版或旧兼容 MOV 视选项），全部成功后发布文件
```

输出与临时文件在对应任务目录中管理，失败/取消不会发布半成品（`movie.rs` 注释与任务状态机）。PNG 导出用 `format:png` + `start` 等参数见 `docs/API.md` 与 MCP `moworkshop_render` schema。

## 6. 关键不变量（修改时必须保持）

1. **剧本是唯一事实来源**：`ProjectDoc.rgl` 是剧本原文；`overrides.lines`、媒体文本、角色表是独立表/覆盖层，任何界面调整不得偷偷改写原文或替换整段（`model.rs` 文件头、`core.js` 事务模型）。
2. **预览 = 导出**：前端预览、时间轴、缩略图、AVG、演出台、离线出片都消费同一份 `Timeline`/`Segment` 编译结果；不得在前端或导出器另写一套时间/效果逻辑（`kernel/src/lib.rs` 文件头、`stage.js` 文件头）。
3. **图层顺序与槽位真值**：
   - 默认 zorder：`BG2,BG1,Am3,Am2,Am1,AmS,Bb,BbS`（`crates/kernel/src/domain/layers.rs` 的 `ECHO_DEFAULT_ZORDER`，由 `model.rs` 重导出）。
   - 动态立绘 `Am1`…`Am10`；一行台词最多 10 个角色（`MAX_DYNAMIC_CHARACTERS`，超过报 `E_CHAR_MAX`；原版回声仅 3 个并报 `2muchChara`，摸工坊扩展到 `Am4`…`Am10`）；常驻立绘 `AmS`/`AmS1`…`AmS8`（第 9 个报错）；气泡 `Bb`/`BbS`/`BbS1`…`BbS8`（第 9 个报错）。
   - `Config::normalized()`/`normalize_zorder()` 把缺失/空 zorder 补回声默认；`effective_zorder()` 展开旧别名并补齐 `Am4`…`Am10`；编译末尾 `assign_scene_layers()` 给每个 `SpriteState`/`BubbleState` 写入 `layer`；前端 `MW.EchoOrder` 优先读 `layer`；Premiere XML 按 `effective_zorder` 发轨。
   - 保存/导入 `.emprojects`/`.rgpj`/旧 `project.json` 时不得丢失自定义顺序或写出空数组。
4. **工程坐标契约**：
   - 工程画布逻辑像素为 1920×1080（`Config.width/height` 亦可配置，渲染按逻辑坐标）；鼠标/显示尺寸、DPR、窗口缩放只用于换算，绝不写回工程坐标。
   - 坐标换算唯一入口 `MW.Rules`（`fit`、`fromClient`、`localPoint`、`fixedBubble`、`textOrigin`）→ `frame-layout.js` 的 `MW.Coordinates`；原生与 WASM 实现必须一致。
   - 气泡整体位置与正文/标题局部偏移分开；零值/负值保留；固定素材、自动布局、溢出裁切不能按素材名暗改坐标。
   - 旋转/翻转/缩放的命中检测、可见区域、镜像顺序与绘制共用同一矩阵（`frame-layout.js` `project`/`motion`/`ivState`）。
5. **富文本与文字外观**：标记解析（`[b]/[i]/[u]/[x]/[fg]/[bg]/[fs]/[a]`、行内事件、图标字形）以 `kernel::richtext` / `rules.rs` 为准；`textStyle` 的描边宽度/偏移由 `rules.rs` 给出，前端只负责字体加载、字形测量和 Canvas 绘制（`kernel/src/layout.rs` 注释：测量交给前端 Canvas）。
6. **时间基准**：剧本行号 1 起，帧 0 起；事件/片段区间 `[start, end)`；`Timeline` 记录 `fps`/`totalFrames`；台词计时遵循回声来源标记（`meta.author == "回声工坊工程"` 时角色表 `SpeechRate` 不作为字数速度）、行覆盖、语音真实时长/手填帧数的优先级（`core.js` `echoCast`/`timingInput` 与 `timeline.rs`）。
7. **透明/黑白蒙版导出过滤层**：`stage.js` 的 `activeLayers` 支持组级（`bg/am/ams/bb/bbs/subtitle/fx`）与逐槽位（`am1..10`/`ams1..8`/`bbs1..8`，`layerAllowedFor`）过滤，只把选中的层画进透明导出/MP4 黑白蒙版/校样，透明/蒙版格式默认不画背景；不改工程数据、不影响普通预览。界面透明导出已从大体积 MOV 改为 H.264 黑白蒙版 MP4（`movie.js` 把 alpha 烘成黑底白剪影），`format=mov` 仅留 API 兼容。
8. **模型/模板兼容**：演出模板（`<compose>:name=名字,time=(0,帧数),data={JSON}`）未知字段必须保留（`scene-engine.js` `encode` 往返测试）；`frame` 坐标整数、区间左闭右开、未知版本/效果给诊断而非静默丢失；`rules.rs` 的 `decode/encode` 也做同样保守往返。
9. **`.rgpj` 只读导入默认，写回显式且可恢复**：只有 `/api/rgpj/save` 写回原路径，先备份，支持 `createOnly` 防覆盖同名剧集；普通保存只写入 `projects/`（完整多集 `.emprojects`，`originPath` 用于按原 `.rgpj` 目录重链素材，不改写原 `.rgpj`）。
10. **本地安全边界**：`/api/asset` 仅白名单根目录（`asset_roots`/`source_files`/工程根）可读，路径清洗并拒绝越界；媒体上传只写入工程 `.moworkshop/`；文件名经 `safe_name`；不把任意 shell 片段交给系统；MCP/HTTP 写操作校验 `ifRevision`；MCP `revision` 与前端预览快照不是双向控制。
11. **规则一致性**：任何修改 `rules.rs`/`richtext.rs`/`layout.rs`/`model.rs` 中影响共享规则的代码后，必须重建 WASM（`py -3 tools/build_rules.py`），并验证 `/api/rules` 与 WASM revision 相同；`tools/test_kernel_rules.mjs` 会直接比对源码哈希。
12. **CSS 分层契约**：`reset.css` 的 `@layer` 声明必须第一；structure 层不得出现视觉字面量；components 不写死颜色；皮肤只改 tokens/`@layer skin`；`skin_registry.py --check` 与 `skin_lint.py --strict --warn-as-error` 必须通过。
13. **练习/示例隔离**：`S.ui.previewDoc`（正在看示例画面）和 `MW.Atelier.practicing`（练习副本）下禁止写入性 API（`core.js` `WRITE_API` 守卫），避免把示例/练习存回用户工程。
14. **离线出片不污染工程**：`movie.html` 只画画面，不启动编辑器/自动保存/实时播放；输出只在全部成功时发布；取消/失败不发布半成品。

## 7. 当前偏离、风险与待确认项

以下是现状观察（不是缺陷定论），后续维护优先处理：

1. **模块化已落地到第 44 轮，第 45 轮继续补充 feature 模块**：Rust 侧 `crates/kernel/src/{export,interactive,timeline,rgpj,boardcast,echo_log,syntax,snippets,importer,perf}.rs` 均保留为薄门面，具体实现经 `#[path]` 拆到 `crates/kernel/src/features/<area>/*`（`perf` 的 `catalog_build.rs`/`show.rs`/`apply.rs` 再拆下级子目录）；`crates/server/src/lib.rs` 拆出 `project_store.rs`、`project_open.rs`、`asset_serve.rs`、`http_transport.rs`、`perf_support.rs`、`video_list.rs`、`assistant_ops.rs` 并用 `pub(crate) use` 重导出（`lib.rs` 约 1.0k 行）；共享规则 revision 7 文件（`rules/richtext/layout/model/media/motion/formulas.rs`）刻意未拆。前端把 `stage.js`、`echo-normal.js`、`timeline.js`、`dialogs.js`、`rgl-editor.js`、`avg-studio.js`、`perf-stage.js` 拆成 8 个 `frontend/js/features/<area>/` 目录，控制器只做状态/编排，`index.html`/`movie.html` 已按实际依赖顺序加载全部 feature 脚本，旧公开入口全部保留；第 45 轮新增 `library/material-panels.js`、`composer/timeline-props.js`、`stage/scene-prop-tracks.js`，`features/` 下共 **85** 个脚本、`frontend/js` 共 **168** 个 `.js`。测试/门禁现状：`check.py` 第 44 轮基线 JS 语法 165 个脚本（第 45 轮新增 3 个后为 168）、契约 148 项、前端纯领域 19 passes；`cargo test` kernel 214、`snippets_context` 7、server 40；`tools/contract_review.py` 的 `_BUNDLES` 会同时读取控制器与对应 feature 目录。逐文件清单见 `docs/FILE_MAP.md`。
2. **仍较长文件（已明显收敛，后续只做局部抽取）**：第 44 轮后控制器约 `stage.js` 2.6k、`echo-normal.js` 2.8k、`timeline.js` 1.9k、`dialogs.js` 1.4k、`rgl-editor.js` 953、`avg-studio.js` 1.1k、`perf-stage.js` 897 行（原均更大）；内核门面约 `timeline.rs` 615、`rgpj.rs` 181、`boardcast.rs` 230、`export.rs` 58、`interactive.rs` 88、`perf.rs` 58 行；服务端 `lib.rs` 约 1.0k 行。后续继续抽取时遵守 §2.4 硬规则：新增复杂逻辑先拆 feature 模块并登记，不要回堆控制器/巨型文件。
3. **全局命名空间耦合**：前端依赖 `window.MW` 与可变 `MW.S`，事件/状态/文档事务混在 `core.js` 中；部分模块互相直接调用公开对象（`MW.Stage`、`MW.StagePro`、`MW.SceneEngine`、`MW.Composer`、`MW.Atelier` 等）。无打包器使循环依赖只能在运行时显现，新增功能时需谨慎并加静态契约测试。
4. **重复规则风险**：
   - `frontend/js/echo-order.js` 的默认 zorder/槽位逻辑与 `crates/kernel/src/domain/layers.rs` 是两套实现（由 `tools/contract_review.py` 与 `tools/test_echo_layer_order.py` 约束一致性）；后续可通过规则 RPC/WASM 或生成代码进一步收敛。
   - `core.js` 的 `parseRich`/`MX.parseLine` 等前端解析与内核解析并存，只用于展示/交互；需保持与内核行为一致的回归（`tools/test_kernel_rules.mjs`、`tools/contract_review.py`）。
   - `frame-layout.js`、`scene-engine.js` 仍包含几何/关键帧逻辑，部分委托 `MW.Rules`；迁移是渐进的，新增共享规则仍须走 `rules.rs` + WASM。
5. **kernel 的 I/O 泄漏**：`crates/kernel/src/render.rs` 直接查找/执行 ffmpeg 并生成编码命令；`crates/kernel/src/smart.rs` 依赖 `project`/`rgpj` 生成数据但不写文件。`render.rs` 的纯命令构造与进程执行可进一步分层。
6. **测试可移植性**：
   - `crates/kernel/tests/boardcast_parity.rs`、`echo_rgl_parity.rs` 硬编码 `E:/网页小工具/摸工坊/...` 项目路径和黄金基准，脱离本机/该目录会失败；CI 只跑 `snippets_context` 与 lib 单测（见 `.github/workflows/codex-windows.yml`）。
   - 浏览器测试脚本（`tools/test_*.py`）统一经 `tools/release_paths.py` 选最新 `bin/摸工坊-*` 发布目录，测当前改动时用 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前构建；部分脚本使用 Playwright `channel='msedge'` 或直接调用 `msedge.exe --headless`。
   - `tools/check.py` 的 `check_js_syntax()` 递归扫描 `frontend/js/**/*.js`（含 `shared/domain/infra/features` 子目录，当前 165 个脚本）；默认门禁同时运行前端纯领域模块回归（`tests/frontend/test_frontend_domain.mjs`，当前 19 passes）。
7. **版本号不一致**：根 `Cargo.toml` workspace 版本为 `0.3.0`；`frontend/js/core.js` 的 `MW.PRODUCT_VERSION` 与 `src-tauri/tauri.conf.json` 为 `0.0.1`；根 `README.md` 写「版本：0.4.0」。需要统一发布口径（架构不影响，但维护时容易误读）。
8. **`docs/STATUS.md` 等历史文档**：文件头已标注历史记录，其中「导出固定 10 秒 / 完整长片未实现」等描述与现有 `/api/movie` 离线管线可能不一致；以源码和本套文档为准，修改旧文档时应加日期/范围说明。
9. **提交前检查项**：`rules.rs`、`sequence.rs`、`domain/`、`features/timeline/`、`infra/`、`crates/rules-wasm/`、`frontend/assets/moworkshop-rules.wasm`、前端新模块、`tests/frontend/test_frontend_domain.mjs` 及部分 `tools/*` 若尚未纳入 Git 版本控制，需在提交时确认；同时确认 `frontend/assets/moworkshop-rules.wasm` 与共享 Rust 源码 revision 同步。

## 8. 新增能力应该放哪里（速查）

| 新增内容 | 归属位置 | 还要做 |
|---|---|---|
| 新的剧本语法/效果/时间规则 | `crates/kernel/src/syntax.rs` 门面 + `features/syntax/*`；效果目录/解析/应用放 `crates/kernel/src/features/perf/*`（`catalog_build/*`、`show/*`、`apply/*` 为下级子模块，`perf.rs` 保留门面）；时间轴子模块放 `crates/kernel/src/features/timeline/*`（`timeline.rs` 保留门面） | 更新 `tests`（含 `features/perf/tests.rs`、`features/timeline/tests.rs`）、`tools/parity` 用例、`docs/API.md`、前端展示/编辑器；同步登记维护文档 |
| 新的跨端纯规则（坐标/文字/模板/翻转） | `crates/kernel/src/rules.rs`（必要时拆到 `domain/`） | 调用 `py -3 tools/build_rules.py` 重建 WASM；在 `kernel-rules.js` 暴露；加 `test_kernel_rules.mjs`/`contract_review.py` 断言 |
| 新的导出格式 | `crates/kernel/src/export.rs` + `crates/server/src/infra/http/routes_core.rs` `/api/export` + `exportDoc` | 前端导出弹窗、MCP `export` 工具、测试 |
| 新的服务端文件/网络能力 | `crates/server/src/<capability>.rs`（需要时在 `infra/http/routes_*.rs` 加路由；工程存储/打开/素材/传输/演出提示/视频列表/助手操作按职责放第 44 轮拆出的子模块并在 `lib.rs` `pub(crate) use`） | 路径白名单/权限、`ifRevision` 校验、MCP schema、`docs/API.md`、模块文档/维护手册 |
| 新前端编辑模式/面板 | 控制器只做状态/编排；普通模式放 `frontend/js/features/echo-normal/`；舞台放 `frontend/js/features/stage/`；时间轴/弹窗/编辑器/AVG/演出台分别放 `features/{timeline,dialogs,editor,avg-studio,perf}/`；纯规则放 `frontend/js/domain/` | 工厂 `MW.Features.<Area>.createX(ctx)` + IIFE；在 `index.html`（必要时 `movie.html`）对应控制器前加载；更新 `FILE_MAP`/模块文档/`docs/维修手册.md`/`contract_review.py` `_BUNDLES`；CSS 分层与回归测试 |
| 新的浏览器存储/外部桥接 | `frontend/js/infra/` 或现有 `preferences.js`/`native-chrome.js` | 只暴露 Promise/纯数据，不回写业务规则 |
| 新的纯领域前端逻辑 | `frontend/js/domain/`（由 `MW.Shared` 提供基础工具） | 加 `tests/frontend/test_frontend_domain.mjs` 用例（Node vm 加载，不依赖 DOM） |

## 9. 相关文档

- [README.md](README.md)：运行/构建/测试入口与分层映射
- [adr/0001-layered-feature-first.md](adr/0001-layered-feature-first.md)：架构决策与取舍
- [FILE_MAP.md](FILE_MAP.md)：逐文件维护地图
- [testing.md](testing.md)：测试地图与命令
- [modules/](modules/)：各能力模块文档
- 根目录 `README.md`、`DESIGN.md`、`docs/API.md`、`docs/云端流程.md`

## 第四十三轮（2026-12-24）· 字体度量与回声气泡排版同源

- **新增纯领域模块**：`frontend/js/domain/font-metrics.js`（`MW.FontMetrics`：sfnt `head`/`hhea`/`OS/2` 解析、FreeType 取整 `ascentPx/lineHeightPx`）、`frontend/js/domain/echo-text.js`（`MW.EchoText.lines`：普通 Text 避头尾、RichText 仅字符数、`^`/`#` 手动换行、空行保留）。两者在 `index.html` 与 `movie.html` 中都必须先于 `core.js`/`stage.js` 加载。
- **消费方**：`stage.js` 用解析出的字体度量替代旧 Canvas `fontBoundingBox` 基线（`baselineOffset(g,family,size)` 与 `line_distance` 无关；`bubbleFontHeight` 取 `(ascent+descent)`）；`layoutText` 的 `echoPlain/echoRich` 用 `MW.EchoText.lines`；`bubblePlan` 由 `echoWrapModeOf` 判定富文本并传 `^` 手动标志；`headerBubble` 用独立 `h.font`。
- **DynamicBubble**：`stage.js` 新增 `dynamicBubbleMetrics`/`dynamicHeaderMetrics`/`drawDynamicBubble`，九宫源刻度按缩放坐标映射、stretch/collage、`fit_axis` 固定轴、表面裁剪与头文本顺移；媒体预览 `echo-normal.js` 用 `MW.Stage.dynamicSample`/`paintDynamicSample` 生成同源布局与底图。IPW 媒体预览按 `geom.w/h` 取原生尺寸，DynamicBubble 仅保留 `m0` 锚点。
- **数据**：`crates/kernel/src/model.rs` 的 `BubbleState` 新增 `is_rich_text`（`isRichText`，默认 false），`features/timeline/{bubbles,dialog,dispatch}.rs` 从几何写入，前端 `echoWrapModeOf` 识别。
- **门禁**：`tools/contract_review.py` 148 项；`tools/test_bubble_echo_parity.py` 已进 `cloud_regression.py` 的 `stage` 组与 `cloud_branch.py` 白名单（含夹具 `tools/fixtures/ascent-test.ttf`）。


## 第四十四轮（2026-12-24）· 前端/内核模块化拆分与登记硬规则

- **前端控制器拆分**：`stage.js` → `features/stage/` 17 个新模块（`stage-assets`、`stage-background`、`video-frames`、`video-keying`、`video-playback`、`post-fx`、`scene-effects`、`sprite-renderer`、`scene-overlays`、`bubble-chat`、`bubble-dynamic`、`bubble-hp`、`bubble-samples`、`stage-interaction`、`stage-ui`、`stage-sound-magic`、`stage-sound-tts`）；`echo-normal.js` → `features/echo-normal/`（`props-form`、`char-page`、`media-tools`、`video-page`、`episodes`、`dialogs-io`）；`timeline.js` → `features/timeline/`（`markers`、`layer-mode`、`track-state`、`hierarchy`、`show-syntax`、`timeline-map`、`clip-render`、`clip-replace`、`selection`、`clip-writeback`、`clip-split`、`timeline-drop`、`clip-clipboard`）；`dialogs.js` → `features/dialogs/`（`export-io`、`field-clipboard`、`import-dialog`、`settings`、`documents`、`ai-mcp`、`project-extra`、`history-problems`）；`rgl-editor.js` → `features/editor/`（`rgl-highlight`、`rgl-context`、`rgl-completion`）；`avg-studio.js` → `features/avg-studio/` 13 个模块；`perf-stage.js` → `features/perf/`（`trial-helpers`、`library-view`、`preview-view`、`mini-timeline`、`preset-store`、`param-panel`、`quickbar`）。`frontend/index.html` 与 `frontend/movie.html` 均在 `stage.js` 前加载全部 stage feature；完整顺序见 §2.2.2。
- **Rust 门面拆分**：`export.rs`/`interactive.rs`/`timeline.rs`/`rgpj.rs`/`boardcast.rs`/`echo_log.rs`/`syntax.rs`/`snippets.rs`/`importer.rs` 及 `features/perf/{catalog_build,show,apply}.rs` 全部使用 `#[path="features/..."] mod` 拆子模块，原路径保留薄门面并 `pub use` 公共 API；`crates/server/src/lib.rs` 拆出 `project_store.rs`、`project_open.rs`、`asset_serve.rs`、`http_transport.rs`、`perf_support.rs`、`video_list.rs`、`assistant_ops.rs` 并在根 `pub(crate) use`。共享规则 revision 7 文件（`rules/richtext/layout/model/media/motion/formulas.rs`）本轮未拆，以保持 revision 哈希边界；其余内核巨型文件已拆。
- **硬规则**：新增复杂功能必须解耦为 `features/<area>/<topic>.js`（IIFE + `window.MW.Features.<Area>.createX(ctx)` 工厂，禁止 import/export/顶层污染，由控制器消费）或对应 Rust feature 子模块；必须保留公开入口，并同步登记 `frontend/index.html`/`frontend/movie.html`、`docs/FILE_MAP.md`、`docs/modules/*.md`、`docs/维修手册.md`、`tools/contract_review.py` 的 `_BUNDLES`、测试与云端清单。
- **门禁与验证**：`tools/check.py` 当前 JS 语法 165 个脚本、契约 148 项、前端纯领域 19 passes；`cargo test` kernel 214、`snippets_context` 7、server 40；`tools/contract_review.py` 的 `_BUNDLES` 已覆盖全部控制器+feature 目录对；`tools/cloud_branch.py` 自动上传 `crates/*/src/**`、`frontend/{js,css,skins}/**`、`skills/docs` 的 Markdown，新增测试/夹具仍需显式 `FILES`/`BINARY`。云端第三轮 run `51427436341`（分支 `codex/daybreak-20261223-201038-d9d9623`，提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 作业通过。


## 第四十五轮（2026-12-24）· UI/交互重构：素材库精简、AE 逐属性时间轴与调整图层

- **新增模块（3 个，均沿用 IIFE + `MW.Features.<Area>.createX(ctx)`，控制器只注入依赖）**：
  - `frontend/js/features/library/material-panels.js`：素材库各页签纯 HTML 渲染（角色总立绘折叠树 + 头像网格、场景、音频直出「背景音乐 / 音效」、特效箱子=风格包/气泡/镜头与天气/常驻演出特效、当前图层使用预览）；`panels.js` 保留 `MW.Panels`、事件委托、选择与写回。
  - `frontend/js/features/composer/timeline-props.js`：容器时间轴 AE 风格属性行（位置/缩放/旋转/不透明度、图层与已挂载效果数值参数、调整图层 6 参数）；小时钟开启 `seed`（旧联合关键帧换算为独立轨道）、关闭 `freeze`（删轨道并冻结当前值）；`rowsHTML/rowHTML` 渲染属性行与关键帧点。
  - `frontend/js/features/stage/scene-prop-tracks.js`：可选逐属性关键帧轨道 `MW.Features.Scene.PropTracks`，数据只存 `layer.extra.animTracks`（`x/y/s/r/o`、`params[键]`），读写/求值/移位/重定时均由该模块统一处理；不写字段时完全走旧 `layer.keys`。
- **加载顺序（第 45 轮增量，总顺序以 HTML 为准）**：`index.html`：`library-files.js` → `material-panels.js` → `panels.js`；`scene-prop-tracks.js` → `scene-engine.js`；`timeline-props.js` → `composer.js`。`movie.html`：`cine.js` → `scene-prop-tracks.js` → `scene-engine.js`（出片页不加载素材库/容器时间轴模块）。新增后 `index.html` 162 个外链脚本、`movie.html` 47 个。
- **数据与兼容**：`scene-engine.js` 的 `pose` 先按旧 `keys` 采样，再用 `PropTracks.apply` 覆盖有独立轨道的属性（`sampleLayers` 遇逐属性轨道逐层回退），旧模板行为不变；`layer.extra.animTracks` 属于 `extra` 未知字段，随 `<compose>` 编码/解码原样往返。新增 `fx='adjust.layer'` 调整图层（`type='效果'`、`target=0`）作用于绘制顺序位于其下方的全部合成结果，参数 `hue/saturation/exposure/contrast/blur/glow` 存 `layer.p`、可逐属性打点；`E.adjustFields` 导出给检查器与 `timeline-props.js` 共用。该能力仅在前端模板引擎，不改 Rust/共享规则 7 文件、无需重建 WASM。
- **界面精简**：素材库页签顺序改为 当前图层使用预览 / 角色立绘 / 场景 / 音频素材 / 视频 / 特效箱子；删除「快速插入」、场景页「镜头与天气」、特效箱子里的对话框设计入口与音频重复二级标题；常驻演出特效列表可点击插入当前句；移除演出台 HUD/提示/角标/颗粒装饰。容器界面内置模板条（`rackTplOpen`）可直接加载内置模板。
- **测试与登记**：`tools/test_round45_ui_ae.py` 覆盖素材库精简、演出特效插入、容器内置模板填充、AE 逐属性关键帧与 `compose` 往返、调整图层参数与渲染；已列入 `tools/cloud_branch.py` `FILES` 与 `tools/cloud_regression.py` `editor` 组。新增复杂功能仍须遵守 §2.4 硬规则（先解耦分模块并登记 `FILE_MAP`、`docs/modules/`、维修手册与云端清单）。
