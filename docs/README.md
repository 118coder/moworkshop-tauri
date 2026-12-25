# 摸工坊 · 文档索引

本目录是摸工坊（MoWorkshop）的架构与维护文档入口。摸工坊是一个跑团 / TRPG Replay 视频制作工作台，仓库的**真实技术栈**是：

- **Rust Workspace**：`crates/kernel`（解析、编译、导出等领域逻辑）、`crates/server`（本地 HTTP 服务与基础设施适配）、`crates/cli` + `crates/desktop` + `src-tauri`（入口与桌面宿主）、`crates/rules-wasm`（与原生服务共享的浏览器规则包）。
- **纯静态原生前端**：`frontend/js`、`frontend/css`、`frontend/index.html`、`frontend/movie.html`，无打包器、无 TypeScript、无框架；脚本顺序由 HTML 明确控制，模块通过 `window.MW` 命名空间协作。
- **工具脚本**：`tools/*.py`、`tools/*.mjs`（校验、无头浏览器回归、截图、parity 对拍、云端发布）。这些是维护脚本，不是应用运行时。

> 本文档只描述实际存在的目录和文件；架构中的分层是**映射到现有 Rust + 原生 JS 结构**，不虚构 TS/Python 应用源码。第 44 轮前端/内核模块化重构已完成并集成：前端 feature 模块位于 `frontend/js/features/<area>/`（IIFE + `MW.Features.<Area>.createX(ctx)` 工厂，由控制器消费），Rust 巨型文件拆为 `features/<area>/*` 子模块并保留薄门面；最终目录与文件见 [FILE_MAP.md](FILE_MAP.md)，硬规则见 [architecture.md](architecture.md) §2.4。

## 快速定位

| 想找什么 | 先看 |
|---|---|
| 整体分层、依赖方向、数据流、关键不变量 | [architecture.md](architecture.md) |
| 为什么采用「六边形 + 按功能优先」的折中方案 | [adr/0001-layered-feature-first.md](adr/0001-layered-feature-first.md) |
| 每个文件做什么、归哪层、依赖谁 | [FILE_MAP.md](FILE_MAP.md) |
| 测试工具地图、环境变量与本地坑 | [testing.md](testing.md) |
| 各业务能力的职责、入口、边界与扩展点 | [modules/](modules/) 下各文档 |
| 长期维护手册 / 交接历史 / 排障技能 | [维修手册.md](维修手册.md)（第 44 轮约定路径；如当前尚未创建由维护任务补建）、[skills/moworkshop-maintenance/SKILL.md](../skills/moworkshop-maintenance/SKILL.md) |

## 怎么运行

### 桌面版（推荐）

- 发布产物：`bin/摸工坊.exe`（Tauri 2 桌面宿主，前端与本地服务同进程）。宿主在 `src-tauri/src/main.rs` 中查找 `frontend/index.html`，启动进程内本地 HTTP 服务（首选 `127.0.0.1:18786`，冲突时改用随机端口），再打开无边框 WebView 窗口。
- 旧命令兼容入口：`crates/desktop` 的 `moworkshop-desktop.exe` 只负责转交给同目录的 `moworkshop-app.exe` 或 `摸工坊.exe`，不启动外部浏览器。

### 浏览器开发/调试

先启动本地服务，再访问 `http://127.0.0.1:<port>/`：

```bash
bin/moworkshop-server.exe --port 8799 \
  --frontend "E:/网页小工具/摸工坊/frontend" \
  --projects "E:/网页小工具/摸工坊/projects" \
  --open "<可选的 .rgpj 工程路径>"
```

也可以用 CLI 的 `serve` 子命令（`crates/cli/src/main.rs`），参数含义相同：

```bash
moworkshop.exe serve [目录] --port 8787 --frontend frontend --projects projects [--open 工程.rgpj]
```

主要入口页面：

- `frontend/index.html`：编辑器主页面（当前 159 个外链脚本）。启动顺序见脚本（`js/shared/utils.js` → `js/shared/script-card.js` → `js/infra/http.js` → `js/domain/font-metrics.js` → `js/domain/echo-text.js` → `core.js` → ... → 全部 stage feature → `stage.js` → ... → `main.js` → 各模式控制器；完整实际顺序见 `docs/architecture.md` §2.2.2）。
- `frontend/movie.html`：离线出片隔离页面（当前 46 个外链脚本），只加载绘制所需模块（`js/shared/utils.js`、`js/infra/http.js`、`domain/{font-metrics,echo-text,media-codec}.js`、`core.js`、`echo-order.js`、`kernel-rules.js`、`frame-layout.js`、`domain/stage-math.js`、`js/features/stage/*`、`stage.js`、`preferences.js`、`scene-engine.js`、`containers.js`、`dialog-design.js`、`studio-camera.js` 等）和 `movie.js`；实际顺序见同一节。

### 构建

```bash
# 必须先保证 CARGO_TARGET_DIR 是纯 ASCII 路径（见 testing.md 的 Windows 中文路径说明）
set CARGO_TARGET_DIR=E:\moworkshop-build\target

# 原生服务 + CLI + 兼容入口
cargo build --release -p moworkshop-server -p moworkshop-cli -p moworkshop-desktop

# 浏览器共享规则 WASM（会写入 frontend/assets/moworkshop-rules.wasm）
py -3 tools/build_rules.py

# Tauri 桌面宿主（独立 workspace，云端用 MSVC 构建）
cargo build --release --manifest-path src-tauri/Cargo.toml
```

更多构建与发布流程见根目录 `README.md`、`docs/云端流程.md` 和 `.github/workflows/`。

## 怎么测试

最快门槛（皮肤/契约 148 项 + 规则/坐标/模板脚本 + 前端纯领域 19 passes + 全部前端 JS 递归语法 165 个脚本 + Rust clippy + workspace lib 单测）：

```bash
py -3 tools/check.py
```

常用扩展：

```bash
py -3 tools/check.py --live            # 额外启动临时服务，跑 ui_test、中文指令、剧本往返、全皮肤审计
py -3 tools/check.py --build-server    # 重新编译 moworkshop-server 并同步到 bin/
py -3 tools/check.py --audit-skin echo --audit-theme dark
```

详细测试地图、Playwright / Edge 要求、`MW_TEST_SERVER` / `MW_TEST_FRONTEND` 环境变量和「py 而不是 python」等本机差异见 [testing.md](testing.md)。

## 分层结构映射（用户要求 → 本仓库实际文件）

需求中的「入口/控制器 + 功能模块 + 基础设施适配 + 最小共享层 + 测试/文档」在本仓库中的对应关系如下：

| 要求的分层 | Rust 侧 | 前端侧 | 说明 |
|---|---|---|---|
| 入口 / 控制器 | `crates/server/src/main.rs`、`crates/server/src/lib.rs`（启动/分发/门面；拆出 `project_store/project_open/asset_serve/http_transport/perf_support/video_list/assistant_ops` 并 `pub(crate) use`）、`crates/server/src/infra/http/*`（路由组）、`crates/cli/src/main.rs`、`crates/desktop/src/main.rs`、`src-tauri/src/main.rs` | `frontend/index.html`、`frontend/movie.html`、`frontend/js/main.js`（启动/外壳/模式切换）、`frontend/js/core.js`（状态/API/文档事务）、`stage.js`、`echo-normal.js`、`timeline.js`、`dialogs.js`、`rgl-editor.js`、`avg-studio.js`、`perf-stage.js` 等模式控制器（只保留状态/编排/事件，纯功能在 features/） | 只做参数解析、输入输出编排、界面事件绑定与工厂装配；业务规则下沉到内核、领域或 feature 模块 |
| 功能模块（feature-first） | `crates/kernel/src/{export,interactive,timeline,rgpj,boardcast,echo_log,syntax,snippets,importer,perf}.rs` 均为薄门面 + `crates/kernel/src/features/<area>/*`（`perf` 的 `catalog_build/show/apply` 再拆下级）及 `layout.rs` 等；服务端能力模块 `movie.rs`、`dubbing.rs`、`relink.rs`、`package.rs`、`workshop.rs`、`characters.rs` 等 | 8 个 feature 目录（`features/stage/` 21、`echo-normal/` 9、`timeline/` 16、`dialogs/` 8、`editor/` 4、`avg-studio/` 13、`perf/` 9、`library/` 1）：`stage.js`/`echo-normal.js`/`timeline.js`/`dialogs.js`/`rgl-editor.js`/`avg-studio.js`/`perf-stage.js` 控制器 + `MW.Features.<Area>.createX(ctx)` 工厂；另保留 `stage-pro.js`、`composer.js`、`workbench.js` 等独立功能模块 | 按业务能力组织；新增复杂功能必须拆 feature 模块并登记维护文档（见 architecture §2.4） |
| 领域（domain / 纯规则） | `crates/kernel/src/domain/{mod,layers}.rs`、`model.rs`、`rules.rs`、`richtext.rs`、`layout.rs`、`media.rs`、`motion.rs`、`formulas.rs`、`project.rs`、`echo_log.rs` 等；`rules/richtext/layout/model/media/motion/formulas.rs` 是 revision 哈希 7 文件，第 44 轮未拆 | `frontend/js/echo-order.js`（图层槽位真值）、`frame-layout.js`（坐标入口）、`scene-engine.js`（演出模板规则/求值）、`command-zh.js`、`film-color.js` / `optics.js` / `cine.js`、`frontend/js/domain/{media-codec,stage-math,canvas-fit,font-metrics,echo-text,commands,command-languages,command-docs,sound-syntax,show-syntax,sound-magic,echo-labels,system-panels}.js` | 纯数据与纯计算优先；不直接依赖 DOM/HTTP/文件系统。`rules.rs` 同时被原生与 WASM 编译，是跨端规则真值；拆分 revision 7 文件前必须重建 WASM/契约 |
| 基础设施适配 | `crates/server/src/infra/{mod.rs,http/*}`、`crates/server/src/{project_store,project_open,asset_serve,http_transport,perf_support,video_list,assistant_ops}.rs`、`audio_ops.rs`、`dubbing.rs`、`movie.rs`、`package.rs`、`relink.rs`、`video_store.rs`、`workshop.rs`、`xlsx.rs`、`dialog.rs`、`media_links.rs`、`mcp.rs`；`crates/rules-wasm/src/lib.rs`；`src-tauri/src/updater.rs` | `frontend/js/infra/http.js`、`kernel-rules.js`（WASM 加载/调用适配）、`core.js` 中 `MW.api`（HTTP 适配）、`native-chrome.js`、`preferences.js`、`skin.js`、`updater.js`、`ai-remote.js`、`lens-pixels.js`（WebGL）、`gpu-mode.js`、`movie.js`（出片通道） | 负责文件读写、HTTP、WASM、WebView、语音、ffmpeg/Edge 子进程、外部网络与浏览器能力；把外部细节挡在领域之外 |
| 最小共享层 | `crates/kernel/src/error.rs`（统一诊断类型）、`crates/kernel/src/lib.rs`（`Build`/`build`/`summary`/`catalog` 门面） | `frontend/js/shared/utils.js`（`MW.Shared`）；`core.js` 的 `MW.$`/`esc`/`clamp`/事件总线/`MW.on`/`MW.emit`/`MW.S`/`MW.api`、`command-zh.js`、`voices.js` | 只保留跨模块通用工具、事件约定与必要的数据字典；避免把业务实现塞进 shared |
| 测试 / 文档 | `crates/kernel/tests/*.rs`、各 Rust 模块内 `#[cfg(test)]`、`docs/` | `tests/frontend/test_frontend_domain.mjs`、`tools/test_*.mjs`、`tools/test_*.py`、`tools/ui_test.py`、`tools/contract_review.py`（148 项，`_BUNDLES` 同时读控制器+feature 目录）、`tools/ui_skin/*` | 测试通过命令或脚本运行，不进入运行时；`tests/frontend/test_frontend_domain.mjs` 当前 19 passes；`check.py` JS 语法 165 个脚本、Rust kernel 214 / snippets_context 7 / server 40 |

最终文件清单与逐文件职责见 [FILE_MAP.md](FILE_MAP.md)。第 44 轮重构已集成：Rust 侧 `crates/kernel/src/features/<area>/*`（含 `features/{export,interactive,timeline,rgpj,boardcast,echo_log,syntax,snippets,importer,perf}/`）与 `crates/server/src/{project_store,project_open,asset_serve,http_transport,perf_support,video_list,assistant_ops}.rs`、`infra/`；前端 `frontend/js/shared/`、`infra/`、`domain/` 及 8 个 `features/` 目录（81 个脚本）；`frontend/index.html`/`movie.html` 已按实际顺序加载全部 stage feature 与对应模块，旧入口路径全部保留。测试入口见 [testing.md](testing.md) 与下方第四十四轮入口。

## 本目录文档

### 本轮新增文档（已落地）

| 文件 | 内容 |
|---|---|
| `docs/README.md` | 本索引：定位、运行/测试入口、分层映射 |
| `docs/architecture.md` | 轻量六边形 + feature-first 架构：分层、依赖规则、数据流、关键不变量、现有偏离 |
| `docs/adr/0001-layered-feature-first.md` | 架构决策记录：在现有 Rust workspace + 无打包器 JS 上落地分层与 feature-first |
| `docs/FILE_MAP.md` | 全仓源码/配置/测试文件维护地图（逐文件职责、依赖、备注） |
| `docs/testing.md` | 测试地图：工具职责、命令、环境变量、Windows 本机坑、聚焦/全量运行方式 |
| `docs/modules/kernel-timeline.md` | 内核时间轴编译与播放语义 |
| `docs/modules/kernel-domain.md` | 内核领域模型、语法、媒体、编辑文档与共享规则 |
| `docs/modules/kernel-layout-richtext-motion.md` | 布局几何、富文本、运动/缓动与交互演出 |
| `docs/modules/export-echo.md` | 导出、`.rgpj` 往返、回声兼容与 parity |
| `docs/modules/server-infra.md` | 本地 HTTP 服务、基础设施适配、MCP、出片编排 |
| `docs/modules/frontend-echo-normal.md` | 前端普通模式（回声工坊 1:1 工作台） |
| `docs/modules/frontend-stage.md` | 前端舞台渲染、专业画布、演出模板/演出台与出片绘制 |
| `docs/modules/frontend-editor-timeline-dialogs.md` | 前端剧本坞、时间轴、弹窗与全局交互 |
| `docs/modules/entrypoints-cli-desktop.md` | CLI / 桌面宿主 / 兼容入口 |
| `docs/modules/testing.md` | 模块维度的测试说明（总览仍见 `docs/testing.md`） |
| `docs/维修手册.md` | 长期维护手册：排障、模块定位、拆分/登记硬规则与测试入口（第 44 轮约定路径；若当前尚未创建由后续维护任务按该路径补建） |

### 仓库原有文档（继续保留）

| 文件 | 说明 |
|---|---|
| `docs/API.md` | HTTP API、CLI、MCP / JSON-RPC 接口参考（部分新增接口以源码 `crates/server/src/infra/http/*` 与 `crates/server/src/mcp.rs` 为准） |
| `docs/STATUS.md` | 历史阶段记录（文件头已注明为历史记录，不作为当前验收结论） |
| `docs/parity-matrix.md` | 回声工坊复刻覆盖矩阵（由 `tools/parity/generate_matrix.py` 生成） |
| `docs/parity-exceptions.md` | parity 已知例外登记 |
| `docs/parity-semantic-audit.md` | parity 语义审计记录 |
| `docs/云端流程.md` | GitHub Actions 云端截图 / 构建 / 下载流程 |
| `docs/回声工坊完整复刻与迭代提速策划案.md` | 迭代策划背景资料 |
| `docs/Demo稳定版总策划案-20261225.md` | Demo `0.2.0` 稳定版总策划案与未来演进路线图（已拍板定稿） |

根目录还有 `README.md`（用户向运行/构建说明）与 `DESIGN.md`（视觉设计规范），以及 `tools/README.md`（无头测试与截图工具速查）。

## 维护约定

1. **改架构先看 `docs/architecture.md` 的依赖规则与关键不变量**；新增跨端规则时必须同时更新：
   - Rust 真值（`crates/kernel/src/rules.rs` 或相关领域模块）；
   - 原生 `/api/rules` 与浏览器 WASM（`tools/build_rules.py` / `frontend/assets/moworkshop-rules.wasm`）；
   - 对应回归（`tools/test_kernel_rules.mjs`、`tools/contract_review.py` 等）。
2. **修改文件后同步更新 `docs/FILE_MAP.md`** 中该文件行；新增目录/文件也补充到对应分组。
3. **分层边界**：入口/控制器不要直接实现业务算法；领域模块不要直接做 HTTP / 文件 I/O；前端功能模块不要绕过 `MW.api` / `MW.Rules` 私自读写后端或复制规则。
4. **保持兼容路径**：现有 Rust 公共模块路径（如 `moworkshop_kernel::model::*`）、前端 `window.MW` 命名空间及 HTML 脚本顺序是现有调用方与测试的契约；重构已通过门面/重导出保留旧入口（`timeline.rs`、`model.rs`、`server/lib.rs`、`stage.js`、`echo-normal.js` 等），后续改动继续遵守该约定。
5. **新复杂功能解耦并登记（硬规则）**：前端放 `features/<area>/<topic>.js`（IIFE + `window.MW.Features.<Area>.createX(ctx)` 工厂，禁止 import/export/顶层污染）；Rust 用 `#[path]` feature 子模块 + 门面重导出；同时更新 `frontend/index.html`/`frontend/movie.html`、`docs/FILE_MAP.md`、`docs/modules/*.md`、`docs/维修手册.md`、`tools/contract_review.py` 的 `_BUNDLES` 及测试/云端清单。
6. **测试脚本默认路径可能指向旧 `bin/摸工坊-*` 产物**：运行前按 `docs/testing.md` 设置 `MW_TEST_SERVER`、`MW_TEST_FRONTEND`。

## 第四十三轮入口（2026-12-24，历史）

- 气泡/文字坐标与回声旧工程对齐：字体度量 `frontend/js/domain/font-metrics.js`、换行 `frontend/js/domain/echo-text.js`、DynamicBubble 布局/九宫/裁剪在 `frontend/js/stage.js` 与 `frontend/js/echo-normal.js`。
- 回归：`node tests/frontend/test_frontend_domain.mjs`（19 passes）、`py -3 -B tools/test_bubble_echo_parity.py`（8 项）、`py -3 -B tools/contract_review.py`（148 项）。
- 最新交接：`交接文档/交接文档-20261224-第四十三轮-气泡文字坐标与字体度量统一与云端回归.md`。
- 逐文件维护地图：`docs/FILE_MAP.md`（当前扫描范围 454 个源码/配置/测试/文档/技能文件）。


## 第四十四轮入口（2026-12-24）

- **模块化结构**：前端 8 个 `frontend/js/features/<area>/` 目录（`stage` 21、`echo-normal` 9、`timeline` 16、`dialogs` 8、`editor` 4、`avg-studio` 13、`perf` 9、`library` 1；`features/` 下共 81 个脚本），控制器只保留状态/编排/事件，`MW.Features.<Area>.createX(ctx)` 工厂由控制器消费；`index.html` 159 个外链脚本、`movie.html` 46 个外链脚本的完整顺序见 [architecture.md](architecture.md) §2.2.2。
- **Rust 门面**：`export.rs`/`interactive.rs`/`timeline.rs`/`rgpj.rs`/`boardcast.rs`/`echo_log.rs`/`syntax.rs`/`snippets.rs`/`importer.rs` 及 `features/perf/{catalog_build,show,apply}.rs` 用 `#[path]` 拆子模块 + `pub use` 保留 API；`crates/server/src/lib.rs` 拆出 `project_store.rs`、`project_open.rs`、`asset_serve.rs`、`http_transport.rs`、`perf_support.rs`、`video_list.rs`、`assistant_ops.rs` 并 `pub(crate) use`；共享规则 revision 7 文件（`rules/richtext/layout/model/media/motion/formulas.rs`）未拆。
- **硬规则**：新增复杂功能必须拆模块并登记 `FILE_MAP` / `docs/modules/*.md` / `docs/维修手册.md`（及 `contract_review.py` `_BUNDLES`、云端清单），详见 [architecture.md](architecture.md) §2.4。
- **测试入口**：`node tests/frontend/test_frontend_domain.mjs`（19 passes）、`py -3 -B tools/contract_review.py`（148 passed, 0 failed）、`py -3 -B tools/check.py`（JS 语法 165 个脚本；Rust clippy + lib 单测）、`py -3 -B tools/check.py --live`（浏览器回归）；Rust 计数：kernel 214、`snippets_context` 7、server 40。云端 `codex-windows.yml` 4 job / regression 9 组；第三轮 run `51427436341`（分支 `codex/daybreak-20261223-201038-d9d9623`，提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 作业通过。
- **逐文件维护地图**：`docs/FILE_MAP.md`；**长期维护手册**：[维修手册.md](维修手册.md)（第 44 轮约定路径，若尚未创建由维护任务补建）。
