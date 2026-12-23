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
| 入口 / 控制器 | `crates/server/src/main.rs`、`crates/server/src/lib.rs`（启动/分发）、`crates/server/src/infra/http/{get,routes_core,routes_perf,routes_workshop}.rs`、`crates/cli/src/main.rs`、`crates/desktop/src/main.rs`、`src-tauri/src/main.rs` | 解析启动参数、绑定端口/窗口、HTTP 路由（按 GET/核心/演出/工坊分组）、请求 JSON 校验、调用内核或适配器、组织响应 | 可依赖全部下层；不承载可复用业务规则 |
| 功能 / 应用服务 | `crates/kernel/src/{timeline,layout,motion,perf,export,rgpj,importer,interactive,snippets,boardcast,echo_log,smart}.rs`、`crates/kernel/src/features/timeline/*`、`crates/kernel/src/sequence.rs`；`crates/server/src/{movie,package,relink,workshop,characters,dubbing,xlsx,smart,audio_ops,video_store,media_links,dialog,mcp}.rs` | 一条业务能力的完整流程；如时间轴编译、离线成片、工程打包、素材找回、配音、角色表批改 | 依赖领域层；服务端能力模块只依赖 kernel 公共 API 与 `server` 内部基础设施 |
| 领域层（纯规则） | `crates/kernel/src/domain/{mod,layers}.rs`、`model.rs`、`syntax.rs`、`media.rs`、`project.rs`、`echo_log.rs`、`formulas.rs`、`richtext.rs`、`rules.rs` | 数据模型、语法解析、媒体/角色表、覆盖层、编译装配、`.rgpj` 结构、富文本/缓动/几何/模板求值、图层槽位规则 | 只依赖标准库、`serde`、`serde_json`、`regex`、`thiserror` 等纯库；不依赖 server、DOM、HTTP、文件系统（例外见 §7）；`domain/layers.rs` 只用标准库 |
| 基础设施适配 | `crates/server/src/infra/{mod.rs,http/*}`、`crates/server/src/audio_ops.rs`、`dubbing.rs`、`dialog.rs`、`movie.rs`、`package.rs`、`relink.rs`、`video_store.rs`、`workshop.rs`、`xlsx.rs`、`media_links.rs`；`crates/rules-wasm/src/lib.rs`；`src-tauri/src/updater.rs`；以及 `server/lib.rs` 中文件/HTTP/子进程/路径安全辅助函数 | HTTP 服务、路由适配组、文件白名单与原子写入、ZIP、Windows 语音、ffmpeg/ffprobe/Edge 子进程、PowerShell 对话框、WASM ABI、GitHub 更新 | 负责外部世界细节；把结果转成领域数据结构/JSON，不让上层直接拼 shell 或裸路径 |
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

说明：`crates/server/src/lib.rs` 保留服务启动、`App` 状态、请求解析、共享辅助函数（路径白名单、保存/加载、`replay_build` 等）与 `Headless` 导出；`route_get`/`route_post` 已委托给 `crates/server/src/infra/http/*` 的路由组（`owns(path)` + `handle(...)`）。`routes_*` 仍通过 `super::super::super::*` 使用 `lib.rs` 的 `pub(crate)` 辅助，后续可继续收敛可见性，但须保持 `App` 状态、白名单与错误码语义不变。

### 2.2 前端侧

| 层 | 目录 / 文件 | 职责 | 依赖规则 |
|---|---|---|---|
| 入口 / 控制器 | `frontend/index.html`、`frontend/movie.html`、`frontend/js/main.js`、`core.js`、`echo-shell.js`、`echo-normal.js`、`stage.js`、`timeline.js`、`editor.js`、`panels.js`、`dialogs.js`、`perf-stage.js`、`avg-studio.js`、`composer.js`、`movie.js`、`ui-gallery.js`、`ui-audit.js` | 页面启动、DOM 绑定、模式切换、状态/事件调度、调用 API 和领域函数 | 协调者；不复制业务规则；通过 `MW.*` 公共入口协作 |
| 功能模块 | `stage-pro.js`、`workbench.js`、`reel.js`、`sequences.js`、`studio-camera.js`、`char-stage.js`、`casting.js`、`containers.js`、`motion-tools.js`、`avg-tools.js`、`dialog-design.js`、`smart-project.js`、`diff-batch.js`、`project-home.js`、`global-search.js`、`video-library.js`、`echo-order.js`、`command-zh.js`、`rgl-editor.js` 等；`frontend/js/features/echo-normal/{media-ops,char-ops,ipw-geometry}.js`、`frontend/js/features/stage/{background-painters,bubble-geometry,gif-frames}.js` | 单个可独立描述的编辑/展示能力；普通模式与舞台相关代码已拆分到 `features/echo-normal/`、`features/stage/`（控制器 `echo-normal.js`/`stage.js` 保留入口与公开对象） | 通过 `MW.api`、`MW.Rules`、`MW.EchoOrder`、`MW.S` 公共数据契约与事件交互；不直接依赖另一功能的私有变量 |
| 领域（纯规则/数据） | `frontend/js/echo-order.js`、`frame-layout.js`（坐标入口，委托 `MW.Rules`）、`scene-engine.js`（演出模板 v1 的编解码/插值/分组/裁剪/翻转/渲染）、`command-zh.js`、`film-color.js`、`optics.js`、`cine.js`、`voices.js`、`frontend/js/domain/{canvas-fit,media-codec,stage-math}.js` | 纯规则、格式编解码、参数表、颜色/效果预设；浏览器无法独立完成的测量交给渲染器/Canvas | 不直接 `fetch`；不直接操作工程外 DOM（`scene-engine.js` 绘制用到 Canvas 上下文，属于渲染边界） |
| 基础设施适配 | `frontend/js/infra/http.js`、`kernel-rules.js`（WASM 规则加载与 JSON 编解码）、`core.js` 内 `MW.api`（HTTP 封装，复用 `MW.Infra.createHttp`）、`native-chrome.js`、`preferences.js`、`skin.js`、`updater.js`、`ai-remote.js`、`gpu-mode.js`、`lens-pixels.js`（WebGL 像素通道）、`movie.js`（离线出片专用通道） | 浏览器能力、存储、网络、WASM/WebGL、Tauri 桥接、桌面宿主命令 | 把外部依赖封装为 Promise / 数据对象；不回写业务状态机 |
| 最小共享层 | `frontend/js/shared/utils.js`（`MW.Shared = {clamp, roundTo, finiteNumber}`）、`frontend/js/shared/script-card.js`（`MW.ScriptCard`：卡片模型/头、正文富文本 `bodyHTML`、左侧分类小图标 `leadHTML`、共享内联编辑 `inlineEdit`、右键菜单 `menuItems`）；`core.js` 中的 `MW.$`、`MW.$$`、`MW.esc`、`MW.clamp`、`MW.clone`、`MW.debounce`、`MW.fmtTime`、`MW.icon`、`MW.escapeRe`、`MW.on`/`MW.emit`、`MW.S`、`MW.api`、`MW.update/undo` 等；`preferences.js` 的公开规则 | 跨模块通用工具、事件与状态约定、偏好键、静态目录 | 只放通用能力；具体业务规则放领域或功能层 |

前端脚本按 `frontend/index.html` 的 `<script>` 顺序同步执行，依赖关系由加载顺序保证：

1. 启动前：内联 GPU 标记、`css/core/reset.css`（声明 CSS 层序）、`css/core/tokens.css`、`skins/index.js`（皮肤登记表）。
2. 基础设施/领域规则：`js/shared/utils.js` → `js/shared/script-card.js` → `js/infra/http.js` → `js/domain/font-metrics.js` → `js/domain/echo-text.js` → `core.js` → `gpu-mode.js` → `echo-order.js` → `kernel-rules.js` → `native-chrome.js` → `domain/command-languages.js` → `domain/sound-syntax.js` → `command-zh.js` → `frame-layout.js` → `js/domain/stage-math.js` → `js/features/stage/background-painters.js` → `js/features/stage/bubble-geometry.js` → `js/features/stage/gif-frames.js` → `stage.js` → `stage-pro.js` → `sequences.js` → `video-library.js`。
3. 工作台：`timeline.js` → `features/editor/sound-chips.js` → `editor.js` → `features/library/library-files.js` → `panels.js` → `preferences.js` → `dialogs.js` → `updater.js` → `char-stage.js` → `global-search.js` → `project-home.js` → `main.js`。
4. 模式与编辑能力：`rgl-editor.js` → `diff-batch.js` → `voices.js` → `js/domain/media-codec.js` → `js/domain/canvas-fit.js`（`movie.html` 中 `font-metrics.js`/`echo-text.js` 也在 `core.js` 前，`media-codec.js` 必须紧邻 `core.js` 之前） → `js/features/echo-normal/ipw-geometry.js` → `js/features/echo-normal/media-ops.js` → `js/features/echo-normal/char-ops.js` → `echo-normal.js` → `ai-remote.js` → `ui-gallery.js` → `echo-shell.js` → `avg-studio.js` → `features/perf/restore-at-end.js` → `perf-stage.js` → `film-color.js` → `lens-pixels.js` → `optics.js` → `cine.js` → `scene-engine.js` → `containers.js` → `atelier.js` → `smart-project.js` → `dialog-design.js` → `avg-tools.js` → `studio-camera.js` → `casting.js` → `motion-tools.js` → `composer.js` → `workbench.js` → `reel.js` → `skin.js` → `ui-audit.js`。

> 上述顺序为最终集成后的脚本加载顺序（与 `frontend/index.html`/`movie.html` 一致）；新增/移动脚本时以 `frontend/index.html` 实际 `<script>` 顺序为准，并同步更新本列表与 `docs/FILE_MAP.md`。

> 新增 JS 文件时必须把它加入 `frontend/index.html`（或 `frontend/movie.html` 的出片子集）正确位置，并在 `docs/FILE_MAP.md` 登记；`tools/check.py` 的 `check_js_syntax()` 已递归扫描 `frontend/js/**/*.js`（含子目录），并运行 `tests/frontend/test_frontend_domain.mjs`（见 `docs/testing.md`）。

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

1. **重构模块已全部落地（最终布局）**：Rust 侧 `crates/kernel/src/domain/{mod.rs,layers.rs}`、`crates/kernel/src/features/timeline/{plan,place,bubbles,effects,dispatch,dialog,tests}.rs`（由 `timeline.rs` 通过 `#[path]` 挂载，`timeline.rs` 由约 5.3k 行降到约 1.3k 行）、`crates/kernel/src/features/perf/{catalog,catalog_build,parse,mark,render,apply,apply_fx,apply_camera,tests}.rs`（由 54 行 `perf.rs` 门面挂载，原 4303 行）、`crates/server/src/infra/{mod.rs,http/{mod,get,routes_core,routes_workshop,routes_perf}.rs}`（`lib.rs` 由约 2.75k 行降到约 1.6k 行）；前端 `frontend/js/shared/utils.js`、`infra/http.js`、`domain/{media-codec,stage-math,canvas-fit}.js`、`features/echo-normal/{ipw-geometry,media-ops,char-ops}.js`、`features/stage/{background-painters,bubble-geometry}.js`，`frontend/index.html`/`movie.html` 已按依赖顺序加载新模块，旧入口路径保留；测试 `tests/frontend/test_frontend_domain.mjs`（19 个纯领域用例）、`tools/test_release_paths.py`、`tools/test_editor_ux.py`、`tools/test_editor_enhancements.py` 已纳入 `tools/check.py`/`codex-windows.yml`（浏览器回归）与 `tools/cloud_branch.py` 上传清单。逐文件清单见 `docs/FILE_MAP.md`。
2. **仍较长文件（拆分范围之外或后续可选）**：`echo-normal.js`（~3.6k）、`stage.js`（~3.5k）、`dialogs.js`（~1.8k）、`crates/kernel/src/export.rs`（~1.7k）仍较长；本轮拆分集中在时间轴/服务端路由与普通模式/舞台的纯逻辑抽取，后续可按模块继续拆。
3. **全局命名空间耦合**：前端依赖 `window.MW` 与可变 `MW.S`，事件/状态/文档事务混在 `core.js` 中；部分模块互相直接调用公开对象（`MW.Stage`、`MW.StagePro`、`MW.SceneEngine`、`MW.Composer`、`MW.Atelier` 等）。无打包器使循环依赖只能在运行时显现，新增功能时需谨慎并加静态契约测试。
4. **重复规则风险**：
   - `frontend/js/echo-order.js` 的默认 zorder/槽位逻辑与 `crates/kernel/src/domain/layers.rs` 是两套实现（由 `tools/contract_review.py` 与 `tools/test_echo_layer_order.py` 约束一致性）；后续可通过规则 RPC/WASM 或生成代码进一步收敛。
   - `core.js` 的 `parseRich`/`MX.parseLine` 等前端解析与内核解析并存，只用于展示/交互；需保持与内核行为一致的回归（`tools/test_kernel_rules.mjs`、`tools/contract_review.py`）。
   - `frame-layout.js`、`scene-engine.js` 仍包含几何/关键帧逻辑，部分委托 `MW.Rules`；迁移是渐进的，新增共享规则仍须走 `rules.rs` + WASM。
5. **kernel 的 I/O 泄漏**：`crates/kernel/src/render.rs` 直接查找/执行 ffmpeg 并生成编码命令；`crates/kernel/src/smart.rs` 依赖 `project`/`rgpj` 生成数据但不写文件。`render.rs` 的纯命令构造与进程执行可进一步分层。
6. **测试可移植性**：
   - `crates/kernel/tests/boardcast_parity.rs`、`echo_rgl_parity.rs` 硬编码 `E:/网页小工具/摸工坊/...` 项目路径和黄金基准，脱离本机/该目录会失败；CI 只跑 `snippets_context` 与 lib 单测（见 `.github/workflows/codex-windows.yml`）。
   - 浏览器测试脚本（`tools/test_*.py`）统一经 `tools/release_paths.py` 选最新 `bin/摸工坊-*` 发布目录，测当前改动时用 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前构建；部分脚本使用 Playwright `channel='msedge'` 或直接调用 `msedge.exe --headless`。
   - `tools/check.py` 的 `check_js_syntax()` 已改为递归扫描 `frontend/js/**/*.js`（含 `shared/domain/infra/features` 子目录）；默认门禁同时新增“前端纯领域模块回归”（`tests/frontend/test_frontend_domain.mjs`，6 个用例）。
7. **版本号不一致**：根 `Cargo.toml` workspace 版本为 `0.3.0`；`frontend/js/core.js` 的 `MW.PRODUCT_VERSION` 与 `src-tauri/tauri.conf.json` 为 `0.0.1`；根 `README.md` 写「版本：0.4.0」。需要统一发布口径（架构不影响，但维护时容易误读）。
8. **`docs/STATUS.md` 等历史文档**：文件头已标注历史记录，其中「导出固定 10 秒 / 完整长片未实现」等描述与现有 `/api/movie` 离线管线可能不一致；以源码和本套文档为准，修改旧文档时应加日期/范围说明。
9. **提交前检查项**：`rules.rs`、`sequence.rs`、`domain/`、`features/timeline/`、`infra/`、`crates/rules-wasm/`、`frontend/assets/moworkshop-rules.wasm`、前端新模块、`tests/frontend/test_frontend_domain.mjs` 及部分 `tools/*` 若尚未纳入 Git 版本控制，需在提交时确认；同时确认 `frontend/assets/moworkshop-rules.wasm` 与共享 Rust 源码 revision 同步。

## 8. 新增能力应该放哪里（速查）

| 新增内容 | 归属位置 | 还要做 |
|---|---|---|
| 新的剧本语法/效果/时间规则 | `crates/kernel/src/syntax.rs`；效果目录/解析/应用放 `crates/kernel/src/features/perf/*`（`perf.rs` 保留门面）；时间轴子模块放 `crates/kernel/src/features/timeline/{plan,place,bubbles,effects,dispatch,dialog}.rs`（`timeline.rs` 保留门面） | 更新 `tests`（含 `features/perf/tests.rs`）、`tools/parity` 用例、`docs/API.md`、前端展示/编辑器 |
| 新的跨端纯规则（坐标/文字/模板/翻转） | `crates/kernel/src/rules.rs`（必要时拆到 `domain/`） | 调用 `py -3 tools/build_rules.py` 重建 WASM；在 `kernel-rules.js` 暴露；加 `test_kernel_rules.mjs`/`contract_review.py` 断言 |
| 新的导出格式 | `crates/kernel/src/export.rs` + `crates/server/src/infra/http/routes_core.rs` `/api/export` + `exportDoc` | 前端导出弹窗、MCP `export` 工具、测试 |
| 新的服务端文件/网络能力 | `crates/server/src/<capability>.rs`（需要时在 `infra/http/routes_*.rs` 加路由） | 路径白名单/权限、`ifRevision` 校验、MCP schema、`docs/API.md` |
| 新前端编辑模式/面板 | 普通模式放 `frontend/js/features/echo-normal/`；舞台放 `frontend/js/features/stage/`；纯规则放 `frontend/js/domain/`；否则功能模块 + 入口 `index.html` 注册 | `frontend/js/main.js` 生命周期挂接、CSS 分层（structure/components/tokens）、`tests/frontend/test_frontend_domain.mjs` 或浏览器回归 |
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
