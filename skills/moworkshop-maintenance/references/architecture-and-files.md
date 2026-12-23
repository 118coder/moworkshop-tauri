# 架构与文件地图（维护速查）

> 口径：**2026-12-24 第45轮（素材库/演出台/容器时间轴 UI 增量）后的现状**；逐文件权威清单见 [docs/FILE_MAP.md](../../../docs/FILE_MAP.md)（第44/45轮新增文件后需更新统计；旧口径 454 个源码/配置/测试/文档/技能文件，不含 `交接文档/`、私有参考、`bin/`、`frontend/assets/` 产物等），分层规则与偏离见 [docs/architecture.md](../../../docs/architecture.md)、[docs/modules/refactor-module-map.md](../../../docs/modules/refactor-module-map.md)（控制器↔feature/门面映射）与 [docs/adr/0001-layered-feature-first.md](../../../docs/adr/0001-layered-feature-first.md)。
> 本文只做导航与数据流摘要，不复制完整清单。当前前端 `frontend/js` 共 **168 个 .js**（含 vendor 7）、`frontend/css` **58 个 CSS**；第44轮前端控制器 7 个拆分、Rust 9 个门面 + `perf` 三个复合模块 + `server/lib.rs` 拆分；第45轮新增 `features/library/material-panels.js`、`features/composer/timeline-props.js`、`features/stage/scene-prop-tracks.js`（UI/交互重构，未改 Rust/CSS 数量）。

## 1. 仓库一眼图

```text
E:/网页小工具/摸工坊/
├─ Cargo.toml / Cargo.lock        根 workspace：kernel、server、cli、desktop、rules-wasm（version 0.3.0）
├─ crates/
│  ├─ kernel/                     moworkshop-kernel：领域/编译/导出/共享规则
│  │  ├─ src/domain/              layers.rs（仅 std：zorder/槽位规则）、mod.rs
│  │  ├─ src/features/timeline/   plan/place/bubbles/effects/dispatch/dialog/params/labels/audio/post/preview/tests.rs（由 timeline.rs #[path] 挂载）
│  │  ├─ src/features/perf/       catalog/catalog_build(+13 子文件)/builtin_items/parse/mark/render/show(+4)/apply(+3)/apply_fx/apply_camera/tests.rs（由 perf.rs 门面 #[path] 挂载）
│  │  ├─ src/features/{export,interactive,rgpj,boardcast,echo_log,syntax,snippets,importer}/  第44轮拆出的门面子模块
│  │  └─ src/*.rs                 model/media/project/rules/richtext/layout/motion/formulas 等（不拆，见 §2）
│  ├─ server/                     moworkshop-server：HTTP + MCP + 能力/基础设施适配
│  │  ├─ src/infra/http/          get.rs / routes_core.rs / routes_workshop.rs / routes_perf.rs / routes_ai.rs / routes_logs.rs
│  │  ├─ src/{project_store,project_open,asset_serve,http_transport,perf_support,video_list,assistant_ops}.rs  第44轮从 lib.rs 拆出
│  │  └─ src/*.rs                 lib.rs（1046 行）、main.rs、mcp.rs、movie.rs、dubbing.rs、dialog.rs、relink.rs、package.rs、workshop.rs、xlsx.rs、audio_ops.rs、video_store.rs、media_links.rs、characters.rs、smart.rs、emproject_v3.rs、preview.rs、explorer.rs、logging.rs、asset_files.rs
│  ├─ cli/                        moworkshop.exe（serve/tools/call/state/validate/compile/export/render/relink/smart/episodes/mcp/...）
│  ├─ desktop/                    兼容启动器 moworkshop-desktop.exe（转发到 moworkshop-app.exe 或 摸工坊.exe）
│  └─ rules-wasm/                 moworkshop-rules-wasm（C ABI：rules_alloc/free/call/ease）
├─ src-tauri/                     独立 workspace：moworkshop-app（摸工坊.exe）；updater.rs、tauri.conf.json、capabilities/
├─ frontend/
│  ├─ index.html / movie.html     经典脚本加载顺序的唯一现场（168 .js）
│  ├─ js/                         168 个 .js：入口控制器 + features/<area>/* 工厂模块 + shared/domain/infra/vendor 子目录
│  │  └─ features/                stage(22) echo-normal(9) timeline(17) dialogs(8) editor(4) avg-studio(13) perf(9) library(2) composer(1)
│  ├─ css/                        58 个 CSS：core/reset.css、tokens.css、core/layout/*、components/*
│  ├─ skins/                      echo（默认）/ macos / studio / _template；index.js 为生成登记表
│  └─ assets/                     moworkshop-rules.wasm（构建产物）、echo/ 内置素材、portraits/ 演示图
├─ tools/                         校验/回归/截图/parity/云端发布脚本；ui_skin/ 皮肤工具；fixtures/
├─ tests/frontend/                test_frontend_domain.mjs（Node vm 纯领域 6 例）
├─ docs/                          当前权威文档：README、architecture、FILE_MAP、testing、modules/*、API、parity-*、云端流程
├─ 交接文档/                      历史交接/验收（只读参考，不可上传；索引见 handoff-index.md）
├─ bin/                           各轮云端/本地成品目录（旧可运行目录：摸工坊-导出命名与滚动修复-20261223；最新云端包见 `云端交付/`）
├─ projects/                      本机工程库（私人；验证只用临时副本）
├─ 内部测试/、UI参考用-禁止删除/、回声工坊源码参考/、对话演出插件参考/、references/、皮肤归档/  只读/私有参考
└─ skills/moworkshop-maintenance/ 本维护技能（仓库副本）
```

`src-tauri` 是独立 workspace，根 `cargo test --workspace` 不会构建它；Tauri 构建建议走云端 MSVC（本机 GNU 工具链常见 dlltool 失败）。

## 2. Rust 分层与依赖方向

| 层 | 目录/文件 | 职责 | 依赖约束 |
|---|---|---|---|
| 入口/控制器 | `crates/server/src/{main,lib}.rs`、`crates/server/src/infra/http/*`、`crates/cli/src/main.rs`、`crates/desktop/src/main.rs`、`src-tauri/src/main.rs` | 参数解析、端口/窗口、路由分组、请求校验、响应组织 | 可依赖下层；不承载可复用业务规则 |
| 功能/应用服务 | `crates/kernel/src/{timeline,layout,motion,perf,export,rgpj,importer,interactive,snippets,boardcast,echo_log,syntax,smart}.rs`（门面/控制器）+ `features/{timeline,perf,export,rgpj,importer,interactive,snippets,boardcast,echo_log,syntax}/*`；`sequence.rs`；`crates/server/src/{movie,package,relink,workshop,characters,dubbing,xlsx,smart,audio_ops,video_store,media_links,dialog,emproject_v3,preview,explorer,project_store,project_open,asset_serve,http_transport,perf_support,video_list,assistant_ops}.rs` | 一条业务能力的完整流程 | 依赖领域/公共 API；server 能力模块不复制内核规则 |
| 领域层 | `crates/kernel/src/domain/{mod,layers}.rs`、`model.rs`、`syntax.rs`（门面）、`media.rs`、`project.rs`、`echo_log.rs`（门面）、`formulas.rs`、`richtext.rs`、`rules.rs`、`layout.rs`、`motion.rs` | 纯数据/解析/规则/几何/模板；`rules.rs` 原生+WASM 共用 | 不依赖 server/DOM/HTTP/文件系统（例外见 §4）；`domain/layers.rs` 只用 std；**`rules/richtext/layout/model/media/motion/formulas.rs` 不拆，改它们必须重建 WASM** |
| 基础设施适配 | `crates/server/src/infra/*`、`crates/server/src/{audio_ops,dubbing,dialog,movie,package,relink,video_store,workshop,xlsx,media_links}.rs`、`crates/rules-wasm/src/lib.rs`、`src-tauri/src/updater.rs` | HTTP、文件白名单/原子写入、ZIP、Windows 语音、ffmpeg/Edge 子进程、PowerShell 对话框、WASM ABI、GitHub 更新 | 封装外部细节为数据/JSON；不写业务状态机 |
| 门面/共享 | `crates/kernel/src/lib.rs`（`Build`/`build`/`summary`/`catalog`）、`error.rs`（`EfError`/`Diagnostics`） | 统一诊断、编译入口、静态目录 | 最小化；不写业务特例 |

依赖方向：`entrypoints → server capabilities/infra → moworkshop_kernel (facade) → {domain/model, compile pipeline, shared rules} → domain/layers`。

**必须保留的公共路径/门面（第44轮实况）：**

| 门面文件 | 行数 | `#[path]` 子模块 | 说明 |
|---|---:|---|---|
| `kernel/src/timeline.rs` | 615 | `features/timeline/{plan,place,bubbles,effects,dispatch,dialog,params,labels,audio,post,preview,tests}.rs` | `compile` 签名/输出不变；`timeline::tests` 路径不变 |
| `kernel/src/export.rs` | 58 | `features/export/{common,script,subtitle,json,media_probe,pr,pr_clip,pr_geom,pr_timeline,tests}.rs` | `export::*` 公共 API 保持 |
| `kernel/src/interactive.rs` | 88 | `features/interactive/{config,directive,seats,turn,state,switch,tests}.rs` | `PortraitManager` 与 `interactive::tests` 保持 |
| `kernel/src/rgpj.rs` | 181 | `features/rgpj/{values,line,import,structs,export,episodes,paths,tests}.rs` | `import_rgpj`/`export_rgpj`/`backup_rgpj` 等保持 |
| `kernel/src/boardcast.rs` | 230 | `features/boardcast/{audio,beat,chars,media,normalize,rgl,tests,validate}.rs` | `rename_*` 与计数口径保持 |
| `kernel/src/echo_log.rs` | 47 | `features/echo_log/{types,regexes,fields,sections,line,export,paths,tests}.rs` | section dict/export 逐字符兼容 |
| `kernel/src/syntax.rs` | 50 | `features/syntax/{modifiers,dialogue,pos,header,line,entry,tests}.rs` | `parse_rgl*`、`parse_script_line`、`sound_header` 保持 |
| `kernel/src/snippets.rs` | 40 | `features/snippets/{kind,patterns,context,menus}.rs` | `snippets::context_of` 路径保持 |
| `kernel/src/importer.rs` | 25 | `features/importer/{format,clean,parse,render,tests}.rs` | `parse_log`/`parse_story` 等保持 |
| `kernel/src/perf.rs` | 58 | `features/perf/{catalog,catalog_build,builtin_items,parse,mark,render,show,apply,apply_fx,apply_camera,tests}.rs`；`catalog_build/`、`show/`、`apply/` 可再嵌套 `#[path]` | `perf::*` 与 `perf::tests` 路径不变 |
| `server/src/lib.rs` | 1046 | 同目录 `project_store.rs`(647)、`project_open.rs`(625)、`asset_serve.rs`(401)、`http_transport.rs`(424)、`perf_support.rs`(126)、`video_list.rs`(108)、`assistant_ops.rs`(136) | `App`、`run`/`run_on`、`route_get`/`route_post`、`Headless` 保持；路由组用 `super::super::super::*` 访问 `pub(crate)` 辅助 |

- `moworkshop_kernel::model::*`：`model.rs` 显式 `pub use crate::domain::layers::*`；常量/函数（`ECHO_DEFAULT_ZORDER`、`MAX_DYNAMIC_CHARACTERS`、`effective_zorder`、`normalize_zorder` 等）保持旧路径可用。
- **不拆的 revision 文件**：`rules.rs`、`richtext.rs`、`layout.rs`、`model.rs`、`media.rs`、`motion.rs`、`formulas.rs`——`rules::revision()` 对它们直接做 FNV-1a，拆分会让 revision 失真/漏算；改这些文件必须重建 WASM 并用同源 server/桌面宿主。
- 子模块公共项由门面 `pub use` 重导出（如 `interactive.rs` 的 `pub use config::{...}`、`importer.rs` 的 `pub use clean::{clean_speech, literal, remove_emojis}`）；跨子模块辅助用 `pub(crate)`/`pub(super)`，不要因为拆分改旧公共路径。
- `crates/desktop` 保持极薄兼容启动器；`moworkshop` CLI 命令/JSON 契约保持。

**已知允许例外（不要假装不存在，也不要扩大）：**
- `crates/kernel/src/render.rs` 查找 ffmpeg、构造/执行编码命令（历史 I/O 泄漏）；`smart.rs` 依赖 `project`/`rgpj` 但只产数据。
- 前端规则与 Rust 规则并存：`echo-order.js ↔ domain/layers.rs/model.rs`、`frame-layout.js`/`scene-engine.js ↔ rules.rs`、`core.js` `parseRich` 展示辅助 ↔ `richtext.rs`；由 `contract_review.py` + 浏览器回归约束。
- `core.js` 同时承担共享工具/事件与文档控制器；`server/lib.rs` 仍 1046 行、`echo-normal.js` 2824、`stage.js` 2558、`timeline.js` 1908、`dialogs.js` 1412、`rgl-editor.js` 954、`avg-studio.js` 1054、`perf-stage.js` 897——控制器保留编排是刻意设计，后续继续拆时须保公开入口与 `_BUNDLES` 覆盖。
- `crates/kernel/tests/{boardcast_parity,echo_rgl_parity}.rs` 硬编码本机绝对路径/私有 golden，仅授权本机；CI 只跑 lib 与 `snippets_context`。

## 3. 服务端路由与入口

- 服务启动：`crates/server/src/lib.rs` 的 `run`/`run_with_open`/`run_on(listener, ...)`；独立入口 `crates/server/src/main.rs`（`moworkshop-server.exe`，参数 `--port/--frontend/--projects/--open`）。
- `App` 状态：`frontend`、`projects`、`last`（最近编译/导入快照）、`asset_roots`、`source_files`、`search_roots`、`current_root`、`rgpj`、`started`。`/api/compile` 刷新 `last`；快照不是 GUI 双向遥控器。
- 路由组：
  - `infra/http/get.rs`：GET `/api/health`、`bootstrap`、`catalog`、`projects`、`project/load`、`sample`、`media`、`media/check`、`media/scan`、`media/export`、`asset`、`asset/frames`、`episodes`、`perf/catalog`、`perf/videos`、`mcp/tools`、`ffmpeg`、`pack/download`、静态前端。
  - `infra/http/routes_core.rs`：POST `/api/media/relink`、`/api/movie`、`/api/rules`、`/api/compile`、`/api/export`、`/api/frame-manifest`、`/api/encode`、`/api/video-to-mp4`、`/api/project/pack`。
  - `infra/http/routes_perf.rs`：POST `/api/perf/{render,parse,save,delete,probe}`、`/api/snippets`、`/api/project/{save,delete}`、`/api/fix`、`/api/audio/{envelope,probe,convert}`、`/api/asset/frames`、`/api/dialog/pick`、`/api/mcp`；流式上传 `/api/perf/upload-*`、`/api/media/upload`。
  - `infra/http/routes_workshop.rs`：POST `/api/workshop/{list,publish,apply,delete}`、`/api/import`、`/api/remap`、`/api/assistant`、`/api/rgpj/{open,save}`、`/api/rename`。
- 安全边界：`safe_name`、`clean_user_path`、`asset_target` 白名单、`Range` 只用于白名单文件；MCP 写操作 `ifRevision`；`.rgpj` 写回备份 + `createOnly`；离线出片临时回环端口 + 一次性 `X-Movie` secret。
- 端口约定：桌面宿主首选 `127.0.0.1:18786`（保持 localStorage 同源；冲突随机）；独立服务/测试用任意空闲端口（docs/README 示例 8799，单测常 8787/临时随机）。

## 4. 前端分层、脚本顺序与样式层

### 4.1 分层

| 层 | 主要文件 | 边界 |
|---|---|---|
| 入口/控制器 | `index.html`、`movie.html`、`main.js`、`core.js`、`echo-shell.js`、`echo-normal.js`、`stage.js`、`timeline.js`、`editor.js`、`panels.js`、`dialogs.js`、`perf-stage.js`、`avg-studio.js`、`rgl-editor.js`、`composer.js`、`movie.js`、`ui-gallery.js`、`ui-audit.js`、`project-home.js`、`smart-project.js` 等 | 启动、DOM 绑定、模式切换、状态/事件调度、公开 API；通过 `MW.*` 协作，不复制规则；拆出的能力委托给 `features/<area>/` 工厂 |
| 功能模块（features） | 第44轮 7 个控制器拆分：`features/stage/` 22（第44轮拆17：`bubble-chat,bubble-dynamic,bubble-hp,bubble-samples,post-fx,scene-effects,scene-overlays,sprite-renderer,stage-assets,stage-background,stage-interaction,stage-sound-magic,stage-sound-tts,stage-ui,video-frames,video-keying,video-playback`；既有4：`background-painters,bubble-geometry,gif-frames,interactive-preview`；第45轮加 `scene-prop-tracks`）；`features/echo-normal/` 9（新6：`char-page,dialogs-io,episodes,media-tools,props-form,video-page`；既有3：`ipw-geometry,media-ops,char-ops`）；`features/timeline/` 17（新13：`clip-clipboard,clip-render,clip-replace,clip-split,clip-writeback,hierarchy,layer-mode,markers,selection,show-syntax,timeline-drop,timeline-map,track-state`；既有4：`library-drop,clip-editor,quick-jump,tool-rail`）；`features/dialogs/` 8（`ai-mcp,documents,export-io,field-clipboard,history-problems,import-dialog,project-extra,settings`）；`features/editor/` 4（新3：`rgl-completion,rgl-context,rgl-highlight`；既有 `sound-chips`）；`features/avg-studio/` 13（`actions,block-ops,code-views,debug-actions,debug-view,events,help,insert-menu,keyboard,navigation,playback,preview-view,tree-view`）；`features/perf/` 9（新7：`library-view,mini-timeline,param-panel,preset-store,preview-view,quickbar,trial-helpers`；既有 `restore-at-end,preset-container`）；第45轮：`features/library/material-panels.js`（`createMaterialPanels`，素材库各页签渲染）、`features/composer/timeline-props.js`（`createTimelineProps`，AE 逐属性行）、`features/stage/scene-prop-tracks.js`（`MW.Features.Scene.PropTracks`，`layer.extra.animTracks` 求值/读写）；`features/library/library-files.js`；`stage-pro.js`、`workbench.js`、`reel.js`、`sequences.js`、`studio-camera.js`、`char-stage.js`、`casting.js`、`containers.js`、`motion-tools.js`、`avg-tools.js`、`dialog-design.js`、`diff-batch.js`、`global-search.js`、`video-library.js`、`atelier.js`、`gpu-mode.js` 等 | 单个可独立描述能力；调用公开对象/事件，不读其他模块私有闭包；第44轮统一为 IIFE + `'use strict'` + `MW.Features.<Area>.createXxx(ctx)` 工厂，由控制器注入依赖（`MW`/`esc`/`open/close`/getter/回调），控制器保留状态与编排 |
| 领域/纯规则 | `echo-order.js`、`domain/{media-codec,stage-math,canvas-fit}.js`、`frame-layout.js`、`scene-engine.js`、`command-zh.js`、`film-color.js`、`optics.js`、`cine.js`、`voices.js` | 纯规则/编码/数学；不直接 fetch、不依赖 DOM（`scene-engine.js` 绘制属渲染边界）；跨端规则走 Rust `MW.Rules` |
| 基础设施 | `infra/http.js`（`MW.Infra.createHttp`，`core.js` `MW.api` 复用）；`domain/font-metrics.js`（sfnt hhea/OS-2/typo 解析）、`domain/echo-text.js`（回声 Text/RichText 换行）、`kernel-rules.js`（WASM 加载/调用/revision 校验/对象身份保持）、`native-chrome.js`、`preferences.js`、`skin.js`、`updater.js`、`ai-remote.js`、`gpu-mode.js`、`lens-pixels.js`、`movie.js` | 外部能力封装为 Promise/纯数据；不回写业务状态机 |
| 共享 | `shared/utils.js`（`MW.Shared`）、`shared/script-card.js`（`MW.ScriptCard` 专业/AVG 共享剧本卡片模型与头部）、`core.js` 的 `MW.$`/`$$`/`esc`/`clamp`/事件/`MW.S`/`MW.api`/`MW.mark`/`MW.compileNow`/`MW.native` 等 | 只放通用能力/协议/字典 |

### 4.2 `frontend/index.html` 脚本顺序（第45轮实际）

`skins/index.js`（在 `<link data-skin>` 之后）→ `shared/utils.js` → `shared/script-card.js` → `infra/http.js` → `domain/font-metrics.js` → `domain/echo-text.js` → `core.js` → `edit-workspace.js` → `ui-state.js` → `runtime-log.js` → `gpu-mode.js` → `echo-order.js` → `kernel-rules.js` → `domain/commands.js` → `native-chrome.js` → `domain/command-languages.js` → `domain/command-docs.js` → `domain/sound-syntax.js` → `domain/show-syntax.js` → `command-zh.js` → `frame-layout.js` → `domain/stage-math.js` → `features/stage/background-painters.js` → `features/stage/bubble-geometry.js` → `features/stage/gif-frames.js` → `domain/sound-magic.js` → `vendor/spine-webgl.js` → `spine-runtimes.js` → `spine-portrait.js` → `features/stage/{stage-assets,stage-background,video-frames,video-keying,video-playback,post-fx,scene-effects,sprite-renderer,scene-overlays,bubble-chat,bubble-dynamic,bubble-hp,bubble-samples,stage-interaction,stage-ui,stage-sound-magic,stage-sound-tts}.js` → `stage.js` → `stage-pro.js` → `sequences.js` → `features/timeline/{library-drop,quick-jump,tool-rail,clip-editor}.js` → `video-library.js` → `features/timeline/{markers,layer-mode,track-state,hierarchy,show-syntax,timeline-map,clip-render,clip-replace,selection,clip-writeback,clip-split,timeline-drop,clip-clipboard}.js` → `timeline.js` → `features/editor/sound-chips.js` → `editor.js` → `features/library/library-files.js` → `features/library/material-panels.js` → `panels.js` → `preferences.js` → `features/dialogs/{export-io,field-clipboard,import-dialog,settings,documents,ai-mcp,project-extra,history-problems}.js` → `dialogs.js` → `file-explorer.js` → `sound-studio.js` → `updater.js` → `char-stage.js` → `global-search.js` → `project-home.js` → `main.js` → `drop-open.js` → `features/editor/{rgl-highlight,rgl-context,rgl-completion}.js` → `rgl-editor.js` → `diff-batch.js` → `voices.js` → `domain/media-codec.js` → `domain/echo-labels.js` → `domain/canvas-fit.js` → `features/echo-normal/{ipw-geometry,media-ops,char-ops}.js` → `spine-studio.js` → `features/echo-normal/{props-form,char-page,media-tools,video-page,episodes,dialogs-io}.js` → `echo-normal.js` → `ai-remote.js` → `ui-gallery.js` → `echo-shell.js` → `features/avg-studio/{code-views,help,playback,preview-view,tree-view,navigation,block-ops,actions,debug-view,debug-actions,keyboard,events,insert-menu}.js` → `avg-studio.js` → `features/perf/{restore-at-end,preset-container,trial-helpers,library-view,preview-view,mini-timeline,preset-store,param-panel,quickbar}.js` → `perf-stage.js` → `film-color.js` → `lens-pixels.js` → `optics.js` → `cine.js` → `domain/system-panels.js` → `features/stage/interactive-preview.js` → `features/stage/scene-prop-tracks.js` → `scene-engine.js` → `containers.js` → `atelier.js` → `smart-project.js` → `dialog-design.js` → `avg-tools.js` → `studio-camera.js` → `casting.js` → `motion-tools.js` → `show-recipes.js` → `show-hub.js` → `features/composer/timeline-props.js` → `composer.js` → `workbench.js` → `reel.js` → `skin.js` → `ui-audit.js`。

> 注意：`main.js` 在多数模式模块之前加载，但只在 `boot()` 异步启动/事件后使用它们；新增脚本务必按依赖顺序插入（依赖某对象的模块放其后，**feature 工厂必须在控制器前面**），并同步 `docs/architecture.md` §2.2、`docs/FILE_MAP.md` 与 `contract_review.py` `_BUNDLES`。

### 4.3 `frontend/movie.html` 脚本子集（离线出片隔离页，第45轮）

`shared/utils.js` → `infra/http.js` → `domain/font-metrics.js` → `domain/echo-text.js` → `domain/media-codec.js` → `core.js`（**`media-codec.js` 与 `core.js` 必须连续相邻**，契约字符串）→ `echo-order.js` → `kernel-rules.js` → `frame-layout.js` → `domain/stage-math.js` → `features/stage/background-painters.js` → `features/stage/bubble-geometry.js` → `features/stage/gif-frames.js` → `domain/sound-syntax.js` → `domain/sound-magic.js` → `vendor/spine-webgl.js` → `spine-runtimes.js` → `spine-portrait.js` → `features/stage/{stage-assets,stage-background,video-frames,video-keying,video-playback,post-fx,scene-effects,sprite-renderer,scene-overlays,bubble-chat,bubble-dynamic,bubble-hp,bubble-samples,stage-interaction,stage-ui,stage-sound-magic,stage-sound-tts}.js` → `stage.js` → `preferences.js` → `film-color.js` → `lens-pixels.js` → `optics.js` → `cine.js` → `features/stage/scene-prop-tracks.js` → `scene-engine.js` → `containers.js` → `dialog-design.js` → `studio-camera.js` → `movie.js`。

> 第44轮把 `features/stage/` 全部 19 个绘制子模块（除 `interactive-preview` 外）都加进了 `movie.html`；第45轮又在 `scene-engine.js` 前加入 `features/stage/scene-prop-tracks.js`（出片与预览共用同一逐属性轨道求值/调整图层渲染）。若新增/修改舞台绘制依赖、透明层过滤、模板求值或 WASM 加载，检查 `movie.html` 是否也需要同一脚本；其 CSP/隔离通道仅允许本地脚本编译 WebAssembly（历史修复），不要放开动态求值。

### 4.4 CSS / 皮肤层

- 单一层序声明在 `frontend/css/core/reset.css`：`@layer avgFallback, tokens, structure, components, skin;`（必须排在其他样式表之前；全站唯一）。
- `tokens`：`frontend/css/core/tokens.css` 契约变量（字号 11/12/13/15/18/22，圆角 4/6/8/12/16，控件高 24/28/32 等），皮肤 `tokens.css` 覆盖。
- `structure`：`frontend/css/core/layout/*.css` 只写位置/尺寸/排列/层级/溢出，不出现视觉字面量。
- `components`：`frontend/css/components/*.css` 只用契约 token，不写死颜色；`gpu-mode.css` 在 `html[data-gpu="1"]` 下提升合成层。
- `skin`：`frontend/skins/<id>/components.css`、`parts/*.css`、`enhance.js` 注入样式；可压过 components 视觉。
- `frontend/skins/index.js` 自动生成（`tools/ui_skin/skin_registry.py`）；`<link data-skin>` 必须在其之前（`index.html`）；默认皮肤 `echo`。
- `avgFallback` 层保留 AVG 兜底骨架（实测仍承担部分网格布局），不要在未迁移结构规则前删除。
- 校验：`skin_registry.py --check`、`skin_lint.py --strict --warn-as-error`（结构纯净/组件纯净/token 齐全/皮肤钩子/层归位）；运行时：`ui_audit.py --live`（对比度≥4.5、字号≥11、裁切/溢出）、`ui_a11y.py`（键盘/焦点/减少动态/窄屏）。

## 5. 单一真值与主要数据流

### 5.1 编辑 → 编译 → 预览

```text
用户操作（正常/专业/AVG/时间轴/演出台）
  └─ core.js 文档事务：MW.mark() → 修改 S.doc (rgl/media/chars/overrides/portraits) → compileNow()
       └─ POST /api/compile { doc, diceMode?, diceThreshold? }
            └─ kernel::build → project::parse_doc → project::compile_doc
                 ├─ syntax::parse_rgl_with_diags / media::parse_* / project::parse_doc
                 └─ timeline::compile（features/timeline/{plan,place,bubbles,effects,dispatch,dialog}）
                      └─ { timeline, summary, diagnostics }
       └─ S.tl/S.summary/S.diags 更新 → MW.emit('compiled'/'doc')
            ├─ stage.js：按当前帧 segment/state 绘制（含 echo-order/frame-layout/scene-engine）
            ├─ timeline.js：stmts/segments/cues/sequences/tracks + 扩展层轴
            ├─ editor.js / panels.js / dialogs.js / avg-studio.js / perf-stage.js / reel.js
            └─ movie.js / Stage.movieFrame（离线出片与预览共用 stage.js）
```

- 全局状态：`MW.S`（`doc`、`tl`、`summary`、`diags`、`selection`、`time`、`undo/redo`、`ui`、`view` 等）；`view` 默认 `{grid:false,safe:false,subtitles:false,full:false,quality:'preview',zoom:1,coords:true,inspect:true,snap:true}`。
- 练习/示例写保护：`S.ui.previewDoc` 时 `MW.api` 的 `WRITE_API` 拒绝写接口；`MW.Atelier.practicing` 拒绝切换/保存/写回；`MW.replaceProject` 校验加载前后原稿一致。
- `saveProject`：`/api/project/save` → `projects/<safe_name>.emprojects` 单文件（`{format:"emprojects",version:1,doc}`）；自动保存仅 `dirty` 且非练习/示例；`S._seq` 防保存竞态。旧 `projects/<name>/project.json` 文件夹只读兼容（列表/加载/删除），同名优先单文件。

### 5.2 图层/槽位真值

```text
crates/kernel/src/domain/layers.rs（ECHO_DEFAULT_ZORDER、MAX=10/8/8、normalize/effective）
  └─ model.rs pub use 重导出 → Config::default/normalized、parse_doc、rgpj.rs、server 保存/读取
       └─ timeline::compile 末尾 assign_scene_layers() 写 SpriteState.layer / BubbleState.layer
            ├─ export.rs Premiere XML 按 effective_zorder 逐槽位发轨
            └─ 前端 EchoOrder.spriteLayer/bubbleLayer/stagePhases（stage/timeline/缩略图/出片）
                   └─ 普通模式预览按 previewLayers；stage.js drawScene 严格按 stagePhases 逐层
```

细节见 [domain-rules-and-invariants.md](domain-rules-and-invariants.md) §1。

### 5.3 共享规则（原生 ↔ WASM）

```text
crates/kernel/src/rules.rs（+ richtext.rs / layout.rs / model.rs）
  ├─ 原生：POST /api/rules → rules::dispatch(req)（server routes_core）
  └─ WASM：crates/rules-wasm/src/lib.rs → frontend/assets/moworkshop-rules.wasm
             └─ kernel-rules.js：MW.Rules.init()/call()/apply()
                   ├─ frame-layout.js（MW.Coordinates：fit/fromClient/localPoint/fixedBubble/textOrigin）
                   ├─ scene-engine.js（decode/encode/pose/flipState/frame/validateGroups/retime*）
                   └─ stage.js / core.js / echo-normal.js（textStyle/richText 等）
```

- `rules::revision()` = 对 `rules.rs`、`richtext.rs`、`layout.rs`、`model.rs` 的 FNV-1a（忽略 CR）；`catalog.revision` 写入 `MW.Rules`。
- `kernel-rules.js`：WASM 加载后校验 `abi===1`；若 `options.revision`（离线快照）校验一致，否则请求 `/api/rules` `catalog` 校验原生与 WASM revision 相同；不一致抛错拒绝启动。
- `MW.Rules.apply(doc, value)` 把新图层按 `id` 合并到旧对象上，**保留图层对象身份**（否则编辑中的关键帧引用/后续写入丢失）；改桥接层时不要退回直接替换对象。
- `tools/test_kernel_rules.mjs` 直接用 Node 重算共享源哈希比对 `catalog.revision`；改了共享源未重建 WASM 会判红。

### 5.4 演出模板 / 统一可编辑演出

- 模板 v1/v2 存在剧本行 `<compose>:名称|帧数|JSON`；图层（编号/类型/名称/素材/入点/出点/关键帧/预设/对象/参数等）、关键帧数组（帧、x、y、缩放、旋转、透明度、插值、可选参数值、未知尾部保留）、翻转轨道（v2，水平/垂直离散切换，空值延续）由 Rust `rules.rs`（decode/encode/pose/flipState/frame/validateGroups/retime*）和 `perf.rs` 校验/解析；`scene-engine.js` 保留编辑/绘制适配，不重复实现模板解析/插值/变速。
- 限制：单模板约 2MB、256 层、每层 4096 关键帧；组合最多 6 层；未知字段/未知效果必须保留并给占位/诊断；旧模板无 v2 能力仍保存 v1。
- 稳定行身份与淡入：`overrides.lines[].id/fade` → Rust `LineFadeSpec` 编译 `line.fade` alpha cue（仅本句说话角色，0–600 帧）→ `.rgpj` 存 `_moworkshop` 扩展；复制换 ID、移动保留 ID；完全相同的多句被外部自由文本交换仍是已知歧义，需恢复面板处理。
- 序列/全局：`# mw-sequence:`、`# mw-global:` 由 `sequence.rs` + `sequences.js` 处理；AVG 分段 `# mw-fragment`（显示为 `<AVG分段>`/旧 `〈AVG分段〉`）；中文指令视图 `command-zh.js` 与内核语法双向互转，显示统一半角尖括号，不对正文/路径做全局替换。
- 统一演出系统“实施方案”是目标规格，不代表每条都已验收；当前已落地的 9 项交付见 2026-12-17 交接 §十二，仍有方案阶段 5/6 外围/未逐入口验收等边界。
- 第45轮增量：容器时间轴逐属性轨道由 `features/composer/timeline-props.js` 渲染/操作（`rowHTML`/`seed`/`freeze`），轨道数据存 `layer.extra.animTracks`（`x/y/s/r/o`、`params[key]`），`features/stage/scene-prop-tracks.js`（`MW.Features.Scene.PropTracks`）负责求值/写入/平移/变速；`scene-engine.js::pose()` 先按旧 `keys` 求基准，再叠加有轨道属性；无 `animTracks` 时保持旧行为。调整图层 `type='效果', fx='adjust.layer', target=0` 在 `scene-engine.js::effect()` 对当前已合成的下方画面做统一调色/特效（`adjustFields` 六参数）。容器设置内置模板条由 `containers.js::templatesHTML()` 渲染 `builtIn` 模板卡片（`rackTplOpen`），`composer.js::useTemplate` 载入草稿。

### 5.5 导出 / `.rgpj`

```text
POST /api/export → kernel::export::*（rgl / rgl-echo / media / chars / srt / csv / json / manifest / xml|premiere）
POST /api/rgpj/open → rgpj::import_rgpj + 登记 asset_roots/source_files/current_root/rgpj
POST /api/rgpj/save → 读原文件 → createOnly 检查 → rgpj::export_rgpj 合并当前集 + 全局字段 → backup_rgpj → .tmp 原子替换
```

- `rgl-echo` 把回声不认识的扩展行变 `# [摸工坊扩展] 原行` 注释，`restore_doc_script` 还原（行号稳定）；原注冲突用 `# [摸工坊原注]` 保护；导出不重拼原稿。
- `.rgpj` 默认只读，只有 `/api/rgpj/save` 写回；保留其他剧集、保留 `_moworkshop` 扩展（外部 EchoForge 是否保留未知字段不作保证）；备份失败中止。
- 更名广播 `boardcast.rs` 同时改 media/chars/rgl 三段并返回计数（与 Python 原版口径对齐）；前端不做本地全局替换。
- `media`/`chars` 导出是解析后规范化重新生成（保留参数顺序/字面量类型由 `media.rs` 负责）；`serde_json` 必须保留 `preserve_order`。
- 两套媒体类型名单不能混：`RE_mediadef` 19 类可写媒体定义（含 `BuiltInAnimation`，不含 `HitPoint`/`Dice`/`Prop`）vs 运行时 20 类（含动态 `HitPoint`/`Dice`）。

### 5.6 离线出片

```text
dialogs.js / MCP render / CLI render
  └─ POST /api/movie {action: plan|start|status|cancel, source?, options:{doc, format, layers, ...}}
       └─ server::movie::render
            ├─ kernel 编译 Timeline → 找无头 Edge/Chrome（MW_BROWSER 或常见路径）
            ├─ 临时回环端口，仅暴露 movie.html/静态/快照/素材（X-Movie 一次性 secret + X-Sequence）
            ├─ movie.js：fetch /snapshot → MW.Rules.init(...,{revision}) → Stage.movieFrame 逐帧
            │     PNG/JPEG 批次 POST /frames/N；音频解码/混音 → /mix → /pcm 分批
            └─ 服务端分批喂 ffmpeg（H.264/AAC、PNG、MP4 黑白蒙版、旧兼容 MOV ProRes 4444、Alpha MP4、纯音频）
                 全部成功才发布到 projects/成片/；失败/取消不留半成品
```

- 界面导出格式：MP4 / MP4 黑白蒙版（`matte`，推荐替代透明 MOV，体积小）/ PNG / 独立音频；`format=mov` 仅留 CLI/API 兼容。黑白蒙版把选中图层 alpha 烘成黑底白剪影的 H.264 MP4（`movie.js` 合成、`movie.rs` 以 PNG 流编码，前缀 `黑白蒙版-`）。
- `layers` 默认：不透明视频全 `true`；`mov`/`matte`/`alphaexp` 强制 `bg=false`，再合并对象/数组（对象未写键默认 `true`；数组=全关后只开列出 key）。键：组级 `bg/am/ams/bb/bbs/subtitle/fx` + 逐槽位 `am1`–`am10`、`ams1`–`ams8`、`bbs1`–`bbs8`；`stage.js` `layerAllowedFor` 按槽位过滤。
- 输出盘需支持硬链接（建议 NTFS）；>256MiB 单媒体不解码其音轨（视频告警只出画面、独立音频报错）；不要中途退出；`MW_FFMPEG` 可指定 ffmpeg。
- `movie.html` 只做绘制/混音，不启动编辑器/自动保存/实时播放；与预览共用 `stage.js` 的绘制逻辑。

### 5.7 CLI / MCP / 无头

- `crates/cli/src/main.rs`：`serve/tools/call/state/validate/compile/export/render/relink/smart/episodes/mcp/catalog/new/import-log`；`call` 可省 `moworkshop_` 前缀；`validate` 失败退出 1、参数/执行失败退出 2。
- `crates/server/src/mcp.rs`：HTTP `/api/mcp` 与 CLI stdio 共用 JSON-RPC 状态机；工具 schema 是参数校验依据；`ifRevision` 防过期写；只读工具不写缓存；最新成品 31 个工具（旧 `bin/moworkshop.exe` 可能 30，`docs/API.md` 部分仍写 30）。
- `mcp` 默认进程内 Headless 会话；`--url` 转发到运行中服务（快照可能被 GUI 下一次编译替换，不是双向控制）。多步编辑用持久 `mcp` 进程，最后 `save_project` 另存。
- MCP 工具覆盖：state/catalog/set_project/get_project/get_script/compile/validate/frame/find/timeline/list_characters/list_media/list_diagnostics/media_semantics/insert_line/replace_line/delete_line/add_fx/set_override/export/restore_script/save_project/voices/character_rows/batch_characters/voice_plan/synthesize/render/relink_media/project_library/smart_project 等（以实际 `tools` 为准）。
- 无头/隔离测试用临时目录；`test_headless.py` 两轮规范化输出应逐字节一致。

## 6. 新代码放哪里（速查）

| 新增内容 | 归属 | 还要做 |
|---|---|---|
| **新增/改复杂能力（总规则）** | 前端拆 `frontend/js/features/<area>/<topic>.js` + `MW.Features.<Area>.createXxx(ctx)`，控制器保留状态/编排/旧 API；Rust 拆 `crates/kernel/src/features/<area>/<topic>.rs`（或 server 同级）用 `#[path]` + 门面 `pub use` | 按下面每一行的落点与登记项（`docs/FILE_MAP.md`、`docs/modules/*.md` + `refactor-module-map.md`、`docs/维修手册.md`、`index.html`/`movie.html`、`contract_review.py` `_BUNDLES`、测试/`cloud_branch.py` FILES/BINARY/`cloud_regression.py`）；详见 SKILL.md §3.10 |
| 新剧本语法/效果/时间规则 | `crates/kernel/src/syntax.rs` 门面 + `features/syntax/*`；效果目录/解析/应用放 `features/perf/{catalog_build,catalog,parse,mark,render,show,apply,apply_fx,apply_camera}.rs`（`perf.rs` 保持门面）；排期/执行放 `features/timeline/{plan,dispatch,dialog,effects,place,bubbles,params,labels,audio,post,preview}.rs`；`timeline.rs` 保持门面 | 更新 `features/timeline/tests.rs`、`features/perf/tests.rs`、`export.rs`（门面+features/export）往返、`tools/parity` 用例、`docs/API.md`、前端展示/编辑、`_BUNDLES` |
| 新跨端纯规则（坐标/文字/模板/翻转/缓动） | `crates/kernel/src/rules.rs`、`richtext.rs`、`layout.rs`、`model.rs`、`media.rs`、`motion.rs`、`formulas.rs`（**不拆**，保持单文件稳定 revision；大块纯逻辑可放 `domain/` 但需纳入 revision 语义评估） | 重建 WASM；`kernel-rules.js` 暴露；`test_kernel_rules.mjs`/`contract_review.py`/`test_scene_*` 断言；同源重建 server/桌面 |
| 新图层/槽位规则 | `crates/kernel/src/domain/layers.rs` → `model.rs` 重导出 | 同步 `echo-order.js`、`timeline.rs`/`features/timeline/*` / `features/export/*`；`test_echo_layer_order.py`、`contract_review.py` |
| 新导出格式 | `crates/kernel/src/export.rs`（门面）+ `features/export/<topic>.rs` + `routes_core.rs` `/api/export` + `core.js exportDoc` | 导出弹窗/`features/dialogs/export-io.js`、MCP `export`、测试、`docs/API.md`、`_BUNDLES` |
| 新服务端文件/网络能力 | `crates/server/src/<capability>.rs`（或从 `lib.rs` 拆出的 `project_store/project_open/asset_serve/http_transport/perf_support/video_list/assistant_ops` 同类模块）+ `infra/http/routes_*.rs` | 路径白名单/权限、`ifRevision`、MCP schema、`docs/API.md`、`test_headless.py`；`lib.rs` 辅助用 `pub(crate)` 供路由组 `super::super::super::*` |
| 新前端普通模式子功能 | `frontend/js/features/echo-normal/<topic>.js`（`MW.Features.EchoNormal.createXxx(ctx)`）| 在 `index.html` 的 `echo-normal.js` 前引入、`docs/FILE_MAP.md`、`ui_test.py`/`test_echo_layer_order.py`；如出片需要同步 `movie.html` |
| 新素材库页签/面板渲染 | `frontend/js/features/library/<topic>.js`（如 `material-panels.js` 的 `createMaterialPanels(ctx)`，由 `panels.js` 注入 ctx 调用） | 在 `panels.js` 前引入、`_BUNDLES` 的 `panels.js`→`features/library`、`docs/FILE_MAP.md`、`test_round45_ui_ae.py`/`ui_test.py` |
| 新舞台/编辑辅助能力 | `frontend/js/features/stage/*`（`MW.Features.Stage.createXxx(ctx)`）或 `stage-pro.js`；纯数学放 `domain/stage-math.js`；逐属性轨道求值放 `features/stage/scene-prop-tracks.js`（`MW.Features.Scene.PropTracks`） | `index.html`（`scene-prop-tracks.js` 在 `scene-engine.js` 前；出片需要的必须进 `movie.html`）、浏览器回归、CSS 分层、`_BUNDLES` |
| 新时间轴/对话框/AVG/演出台/编辑器能力 | 对应 `features/{timeline,dialogs,avg-studio,perf,editor}/<topic>.js`；控制器 `timeline.js/dialogs.js/avg-studio.js/perf-stage.js/rgl-editor.js` 保留编排 | 在控制器前引入、`_BUNDLES`、对应 `test_editor_*`/`test_workspace_views`/`test_scene_ui` 回归 |
| 新容器时间轴逐属性关键帧/检查器行 | `frontend/js/features/composer/<topic>.js`（如 `timeline-props.js` 的 `createTimelineProps(ctx)`，由 `composer.js` 注入 `ctx` 调用） | 在 `composer.js` 前引入、`_BUNDLES` 的 `composer.js`→`features/composer`、`docs/FILE_MAP.md`、`test_round45_ui_ae.py`/`test_scene_ui.py`；轨道求值依赖 `features/stage/scene-prop-tracks.js` 与 `movie.html` |
| 新纯领域前端模块 | `frontend/js/domain/*.js`（挂 `MW.*`） | 加 `tests/frontend/test_frontend_domain.mjs` 用例；`index.html` 顺序（出片需要的进 `movie.html`）；`docs/FILE_MAP.md` |
| 新浏览器存储/外部桥接 | `frontend/js/infra/*.js` 或现有 `preferences.js`/`native-chrome.js` | 只暴露 Promise/纯数据；`ui_a11y`/`test_native_chrome.mjs` |
| 新皮肤 | `frontend/skins/<id>/`（`skin.json`、`tokens.css`、`skin.css`，可选 `components.css`/`enhance.js`） | 跑 `skin_registry.py` 生成 `index.js`，`skin_registry.py --check`、`skin_lint.py --strict --warn-as-error`、`ui_audit/ui_a11y` |
| 新工具/测试 | `tools/`、`tests/frontend/` | 纳入 `check.py`/`codex-windows.yml`（如属主门禁）；若云端需要，显式加入 `tools/cloud_branch.py` `FILES`（二进制 `BINARY`）与 `tools/cloud_regression.py` 组；更新 `docs/testing.md`/`tools/README.md` |

**文件维护约定：**
1. 改动/新增/移动源码后同步 `docs/FILE_MAP.md`（层级、职责、依赖、备注、统计）；架构边界/拆分变化同步 `docs/architecture.md`、`docs/modules/refactor-module-map.md`、`docs/adr/` 与 `docs/维修手册.md`（若已落地）。
2. 新增模块/能力同步 `docs/modules/*.md`，新增 API/工具同步 `docs/API.md` 与 `moworkshop.exe tools` 实际契约。
3. 新增/移动前端脚本必须检查 `frontend/index.html`（以及 `frontend/movie.html` 是否需要）顺序；`tools/check.py` 会递归语法检查 `frontend/js/**/*.js`（当前 **168 个 .js**，含 features 子目录），但不会自动校验 HTML 引入；控制器/features 目录变化后同步 `contract_review.py` `_BUNDLES`（走合并读取，见 SKILL.md §3.1）。
4. 任何新文件不要放进会被误上传到云端的白名单目录；确认 `.gitignore` 排除 `.ui-*`、`.build-tmp`、个人 profile 等。新增必需测试/夹具未进 `cloud_branch.py` `FILES`/`BINARY` 会被云端漏掉。
