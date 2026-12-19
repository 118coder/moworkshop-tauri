# ADR 0001：在现有 Rust Workspace + 经典 JS 上落地轻量六边形与 Feature-First

- 状态：已采纳并完成（Accepted / Implemented，2026-12-18 两路重构已集成）
- 日期：2026-12-18
- 相关文档：[architecture.md](../architecture.md)、[FILE_MAP.md](../FILE_MAP.md)、[README.md](../README.md)

## 背景

摸工坊已经是一个可运行的桌面 / 浏览器工作台：

- 后端为 Rust workspace：`crates/kernel`（领域/编译/导出）、`crates/server`（本地 HTTP 服务与基础设施适配）、`crates/cli`、`crates/desktop`、`src-tauri`（Tauri 2 桌面宿主），以及新增的 `crates/rules-wasm`（浏览器共享规则）。
- 前端为无打包器的原生 HTML/CSS/JS：所有脚本通过 `frontend/index.html`（以及出片用的 `frontend/movie.html`）按顺序加载，通过 `window.MW` 全局命名空间共享状态、工具和事件。模块规模较大：`frontend/js/echo-normal.js`、`stage.js`、`timeline.js`、`dialogs.js` 等单文件数千行。
- 后端同样存在大文件：`crates/kernel/src/timeline.rs`（五千余行）、`crates/server/src/lib.rs`（两千八百余行）；规则与渲染、I/O 有交叉。
- 现有交付脚本、测试和调用点深度依赖既有路径：`moworkshop_kernel::model::*` 等 Rust 公共路径、`window.MW`、`frontend/js/stage.js` 等脚本名、`/api/*` 路由以及 `tools/` 下的回归脚本。

需求方希望采用**轻量六边形 / 分层 + feature-first**结构：入口/控制器 + 功能模块 + 基础设施适配 + 最小共享层 + 测试/文档，并希望有一份逐文件维护地图。直接重写为打包器 + TypeScript 或一次性改组所有路径会带来巨大回归风险，且会破坏大量现有验收脚本。

## 决策

采用**渐进式、兼容路径优先**的分层与按功能组织方案：

1. **保留现有技术栈与入口路径**
   - 不引入前端打包器、不改成 TypeScript、不重命名现有 HTML/JS 入口文件（`frontend/js/echo-normal.js`、`stage.js`、`core.js`、`timeline.js`、`dialogs.js` 等继续作为入口/控制器文件，由 `index.html` 原有顺序加载）。
   - Rust 保留现有 crate 与公共模块名；`crates/kernel/src/lib.rs` 与各模块文件作为门面/公共路径，新子模块通过 `pub use` 重导出保持 `moworkshop_kernel::*` 兼容（例如 `domain/layers.rs` 的规则由 `model.rs` 重导出）。
2. **按五类角色划分目录与职责**
   - 入口/控制器（entry/controller）
   - 功能模块（features，按业务能力优先）
   - 领域（domain，纯规则/模型）
   - 基础设施适配（infra adapters）
   - 最小共享层（shared）
3. **新模块目录采用目标布局，旧文件作为门面**
   - Rust：新增 `crates/kernel/src/domain/`（纯领域规则，不依赖 serde/HTTP/渲染设施，已落地 `mod.rs`、`layers.rs`）与 `crates/kernel/src/features/timeline/`（时间轴功能子模块，已落地 `plan/place/bubbles/effects/dispatch/dialog/tests.rs`）；现有 `timeline.rs`、`model.rs` 等保留为公开入口/门面并通过门面重导出保持兼容（`timeline.rs` 约 1.3k 行、`#[path]` 挂载子模块）。服务端适配器按能力拆分文件，并新增 `crates/server/src/infra/`（`mod.rs`、`http/{mod,get,routes_core,routes_workshop,routes_perf}.rs`）；`lib.rs` 保留启动/分发与共享辅助（约 1.6k 行）。
   - 前端：新增 `frontend/js/shared/utils.js`、`frontend/js/infra/http.js`、`frontend/js/domain/{media-codec,stage-math,canvas-fit}.js`、`frontend/js/features/echo-normal/{ipw-geometry,media-ops,char-ops}.js`、`frontend/js/features/stage/{background-painters,bubble-geometry}.js`；现有 `echo-normal.js`、`stage.js`、`core.js` 等保留为控制器/入口并委托新模块。所有模块继续挂到 `window.MW` 命名空间（如 `MW.Shared`、`MW.Infra`、`MW.MediaCodec`、`MW.StageDomain`、`MW.CanvasFit`、`MW.Features.*`、`MW.EchoOrder`、`MW.Rules`、`MW.SceneEngine`、`MW.Coordinates`），由 `frontend/index.html`/`movie.html` 脚本顺序保证加载次序（旧入口路径保留）。
4. **依赖方向**
   - 入口/控制器 → 功能 → 领域；基础设施实现边界，领域不依赖基础设施。
   - 共享层仅放通用工具、事件/状态约定、静态数据字典；不承载具体业务算法。
   - 功能模块之间通过公开门面对象、事件或共享领域函数协作，避免读写彼此私有状态（历史直接调用已尽量通过公开对象与契约测试约束，后续可继续收敛）。
   - 跨端共享规则以 Rust `crates/kernel/src/rules.rs` 为唯一真值：原生 `/api/rules` 与 WASM（`crates/rules-wasm`）编译同一模块，前端 `kernel-rules.js` 适配，`catalog.revision` 校验两端一致。
5. **不强制破坏现有契约**
   - 保留 HTTP API 路由与错误码、MCP 工具 schema、`ifRevision` 语义、`.rgpj` 只读导入/显式写回与备份规则。
   - 保留现有测试命令与脚本路径；新增结构用回归测试和契约检查（`tools/contract_review.py`、`tools/test_echo_layer_order.py`、`tools/test_kernel_rules.mjs` 等）锁定行为。
6. **文档与维护地图同步**
   - 用 `docs/architecture.md` 固化分层/依赖/不变量，用 `docs/FILE_MAP.md` 逐文件标注职责/层/依赖/备注；`docs/FILE_MAP.md` 的「本轮新增模块最终位置（已落地）」记录最终文件清单（Rust `domain/`、`features/timeline/`、`infra/`；前端 `shared/`、`infra/`、`domain/`、`features/*`；测试 `tests/frontend/test_frontend_domain.mjs`）。
   - 前端新增 `tests/frontend/test_frontend_domain.mjs`（6 个纯领域用例），`tools/check.py` 已递归检查 `frontend/js/**/*.js` 并运行该回归；`.github/workflows/codex-windows.yml` 也已加入该步骤。

## 为什么不是其他方案

| 备选 | 未采用原因 |
|---|---|
| 直接引入 Vite/Webpack + TypeScript 并重写前端模块 | 会改动全部入口、构建链、Tauri 资源打包、截图/无头测试脚本；与「轻量、低风险、保留现有验收」相冲突。且当前 UI 大量依赖 `window.MW` 与 DOM 全局契约，一次性迁移成本高。 |
| 把 Rust kernel 拆成多个新 crate（domain/application/infra） | 会改变 Cargo workspace 依赖、CLI/server 的公共路径与测试导入；当前单 crate 内模块化已能表达依赖方向。保留 kernel 单 crate、用模块边界与可见性控制更稳妥，后续如有必要再拆。 |
| 全量把前端绘制/规则搬到 Rust/WASM | 字体测量、Canvas 合成、WebGL/Canvas 2D 绘制和 DOM 交互仍必须由浏览器完成；过度迁移会增加 WASM 包与 IPC 复杂度。当前只迁移已确认的纯规则（图层/坐标/模板/富文本样式），并以 revision 保证一致。 |
| 为前端写一套服务端模板/框架替换原生 JS | 项目是本地桌面工作台，核心复杂度在编辑器交互与 Canvas 实时预览，不是路由/组件化；引入框架的收益不足以抵消重写与回归成本。 |

## 后果与权衡

### 正面

- **低风险渐进**：可以逐个把大文件里的纯逻辑抽到 `domain/`、`shared/`、`infra/` 或 `features/`，每一步保留旧入口，测试和用户行为不中断。
- **规则收敛**：`rules.rs` 与 `domain/layers.rs` 等让原生服务与浏览器共享同一真值，减少“预览与导出不一致 / 前端各自解释”的回归。
- **可维护性提升**：按业务能力（普通模式、舞台、时间轴、导出、配音等）定位代码比按文件类型更直观；FILE_MAP 提供逐文件索引。
- **兼容现有工具链**：不需要 Node 构建步骤；现有 `node --check`、`tools/ui_skin/*`、无头 Edge/Playwright 测试与 GitHub Actions 流程继续有效。
- **清晰边界**：`crates/kernel` 继续作为纯规则库（除历史遗留 I/O），`crates/server` 承担外部适配；前端 `MW.Rules`/`MW.api`/`MW.EchoOrder` 成为显式边界。

### 负面 / 代价

- **门面双路径长期保留（有意）**：旧入口文件与新模块并存，需要维护门面/重导出与两套名称映射；若忘记更新 HTML 加载顺序或 `lib.rs` 的 `pub mod`/`pub use`，会出现运行时/编译错误。
- **仍无编译期模块检查**：经典 JS 没有静态 import，依赖 `window.MW` 和脚本顺序；隐式全局耦合与循环依赖只能在运行/契约测试中发现。需要靠文档、契约脚本和代码评审约束。
- **全局命名空间膨胀**：`window.MW` 上继续挂大量对象/函数，命名冲突和发现成本增加；`frontend/js/shared/utils.js` 已落地，仍需约定命名与只读导出（部分对象已 `Object.freeze`）。
- **WASM 产物同步成本**：`frontend/assets/moworkshop-rules.wasm` 是构建产物但随前端分发；修改共享 Rust 源码后必须重建，否则 revision 校验会让应用拒绝启动（这是有意的保护，但增加维护步骤和二进制差异审查成本）。
- **大文件拆分仍有余量**：`timeline.rs`（~1.3k）与 `server/lib.rs`（~1.6k）已拆分；`echo-normal.js`（~3.6k）、`stage.js`（~3.5k）、`dialogs.js`（~1.8k）、`export.rs`（~1.7k）仍较长，后续拆分需逐段保持行为。
- **测试门禁已补齐，但需持续同步**：`tools/check.py` 已递归扫描 `frontend/js` 并新增“前端纯领域模块回归”（`tests/frontend/test_frontend_domain.mjs`，6 个用例）；`.github/workflows/codex-windows.yml` 在语义契约/图层顺序步骤前运行该测试。新增目录/测试时仍需及时纳入门禁与 `tools/cloud_branch.py` 上传清单。
- **历史文档与路径假设**：部分测试脚本默认服务器路径、绝对路径 parity 测试与旧文档会继续造成摩擦；需要按 `docs/testing.md` 显式设置环境或更新脚本。

## 实施与验收要点

1. **每个 feature 抽取时保留原入口**：例如普通模式拆分后 `frontend/js/echo-normal.js` 仍加载并暴露 `window.MWEcho` 与原有 DOM 行为；时间轴拆分后 `moworkshop_kernel::timeline::compile` 签名与输出不变。
2. **先抽纯规则，再抽界面**：已迁移纯规则到 `domain/layers.rs`、`rules.rs` 与前端 `domain/*`（图层、坐标、模板求值、富文本样式），用 `tests/frontend/test_frontend_domain.mjs`、`tools/test_kernel_rules.mjs`、`tools/test_coordinate_contract.mjs`、`tools/test_scene_roundtrip.mjs`、`tools/test_scene_flip.mjs`、`tools/contract_review.py`、`tools/test_echo_layer_order.py` 锁定。
3. **公共契约绿灯**：`py -3 tools/check.py`（已含递归 JS 语法与前端纯领域回归）、`py -3 tools/check.py --live`（按环境）、Rust `cargo test -p moworkshop-kernel --lib`、`cargo test --workspace --lib` 及关键浏览器回归（`test_stage_coordinates.py`、`test_stage_editing.py`、`test_free_workspace.py`、`test_drag_gpu.py`、`test_richtext_rules_ui.py`、`test_scene_ui.py`、`test_movie.py` 等）保持通过。
4. **文档同步**：每新增/移动文件更新 `docs/FILE_MAP.md`；架构边界变化更新 `docs/architecture.md`；新增共享规则更新 `docs/modules/*.md` 与 `docs/API.md`。
