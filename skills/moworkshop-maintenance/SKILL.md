---
name: moworkshop-maintenance
description: 摸工坊（MoWorkshop）长期维护技能：当需要维护、重构、调试、验证、发版或接手摸工坊仓库时使用。覆盖 Rust workspace 内核与回声工坊对齐、原生 JS/Tauri2 前端、舞台/时间轴/演出台/离线出片、共享规则 WASM、测试门禁与云端 Windows 构建；仅在用户明确授权时作为本仓库维护参考。
---

# 摸工坊（MoWorkshop）长期维护手册

> 基线：2026-12-24（第四十五轮 · 素材库精简与 AE 容器时间轴改造；云端 run 51436141387 12/12 通过，PR #33 已合并；文档/技能 PR #34）。第四十四轮 · 前端与内核模块化重构 PR #32（云端 run 51427436341 12/12），交接文档均见 `交接文档/`（索引见 `references/handoff-index.md`）。
> 云端基线（第四十四轮）：分支 `codex/daybreak-20261223-201038-d9d9623`，提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`，run `51427436341`，**12/12 作业通过**；第四十五轮为工作树增量，尚未产生新云端基线。上一份云端基线是第四十三轮 `云端交付/MoWorkshop-Windows-b96babf7878687d5bcef8c8e01990c1590705c0f.zip`（run `51395399639` 12/12，PR #31 之后）。本机 `git HEAD` 仍停在旧提交 `a3357f5`，以工作树为准。交接文档按既定规则不入库，远端克隆里没有 `交接文档/`，上一行路径只在本机工作树有效。
> 仓库内 `skills/moworkshop-maintenance/` 是维护源；不是执行授权。未明确要求时，不调用技能、不同步或覆盖用户目录里的安装副本。
> 口径：工作树代码与本次实测 > 同版本交接 > 历史文档。分别记录源码、离线体验版、全量通过的桌面版，三者不能互相代替。

## 0. 开始前先确认三件事

1. **工作树就是最新代码，不要拿本地 `git HEAD` 判断现状。** 当前分支 `tauri2` 的本地 HEAD 可能落后远端；12-17/18 的多数改动仍在工作树中（`git status` 约 200+ 项，大量 `docs/`、`domain/`、`features/`、`infra/`、`rules-wasm/` 等未跟踪）。**禁止** `git reset --hard`、`git clean -fd`、`git checkout -- .`、`git add -A` 或整目录覆盖。
2. **先看清版本和联网许可。** 最近完整云端基线仍是第四十四轮（2026-12-24，前端 7 个控制器与内核 9 个门面 + 服务端 `lib.rs` 模块化拆分；分支 `codex/daybreak-20261223-201038-d9d9623`、提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`、run `51427436341` 12/12 作业通过）；第四十五轮 UI/交互重构仅在工作树增量中（新测试 `tools/test_round45_ui_ae.py` 已登记云端 `editor` 组，未执行新云端构建）；上一份可回退基线是第四十三轮 `云端交付/MoWorkshop-Windows-b96babf7878687d5bcef8c8e01990c1590705c0f.zip`（run `51395399639` 12/12，含气泡/文字坐标与字体度量统一、DynamicBubble 与右键预览）。本机 `bin/摸工坊-导出命名与滚动修复-20261223/` 是可运行旧目录；`bin/离线体验/` 只叠加部分界面文件，不能验证工作树新行为。用户不要求联网时按离线处理，禁止云端轮询、拉取、上传和下载；后续获准后再走独立分支/API，由云端做全量回归。本机只做隔离、针对性检查，不跑整套。
3. **只做只读/隔离测试。** 用户真实工程（如 `D:\跑团\...`）、`内部测试/`、`UI参考用-禁止删除/`、`回声工坊源码参考/`、`对话演出插件参考/`、`皮肤归档/`、根目录 `references/` 均不得写入或上传（`skills/**/references/` 是技能正文，要入库）。测试使用临时工程/临时服务；`.rgpj` 写回只允许显式接口且先备份。

---

## 1. 项目一页速览

摸工坊是跑团 / TRPG Replay 视频制作工作台，兼容回声工坊 `.rgpj`（只读导入 + 显式备份写回）、`.rgl` 剧本、MediaDef / CharTable，并扩展四模式编辑、演出台、AVG、离线出片、配音、素材找回等能力。

**真实技术栈：**

| 部分 | 位置 | 说明 |
|---|---|---|
| Rust 内核 | `crates/kernel`（`moworkshop_kernel`） | 解析、编译时间轴、布局/富文本/运动/演出、导出、`.rgpj` 往返、共享规则；纯领域库，历史例外见架构文档 §7 |
| 本地服务 | `crates/server` | 纯标准库 HTTP、路由组 `infra/http/*`、MCP/JSON-RPC、离线出片、配音、素材找回/打包、xlsx、原生对话框 |
| 入口 | `crates/cli`（`moworkshop.exe`）、`crates/desktop`（旧入口 `moworkshop-desktop.exe`）、`src-tauri`（`摸工坊.exe`，Tauri 2 独立 workspace） | 桌面宿主进程内起服务，首选 `127.0.0.1:18786`，冲突随机端口；WebView2 无边框单实例 |
| 浏览器共享规则 | `crates/rules-wasm` → `frontend/assets/moworkshop-rules.wasm` | `kernel::rules` 编成 WASM，与原生 `/api/rules` 共用 revision；`frontend/js/kernel-rules.js` 适配 |
| 前端 | `frontend/index.html`、`frontend/movie.html`、`frontend/js`（168 个 .js，含 vendor 7 个）、`frontend/css`（58 个 CSS）、`frontend/skins` | **无打包器、无 TypeScript、无框架**；经典 `<script>` 顺序加载，`window.MW` 命名空间协作；控制器（`stage/echo-normal/timeline/dialogs/rgl-editor/avg-studio/perf-stage`）保留状态/编排/公开 API，功能拆在 `features/<area>/`（IIFE + `'use strict'` + `MW.Features.<Area>.createX(ctx)` 工厂）；第45轮新增 `features/library/material-panels.js`、`features/composer/timeline-props.js`、`features/stage/scene-prop-tracks.js`；`core.js` 维护 `MW.S` 与文档事务 |
| 皮肤 | `frontend/skins/{echo,macos,studio}` | 默认 `echo`；CSS 单一层序 `avgFallback, tokens, structure, components, skin`（`frontend/css/core/reset.css`） |
| 工具/测试 | `tools/*.py`、`tools/*.mjs`、`tools/ui_skin/`、`tools/parity/`、`tests/frontend/test_frontend_domain.mjs` | 门禁、无头/浏览器回归、parity、云端发布；不进入应用运行时 |

**既有能力基线（2026-12-18；12-19/12-24 增量见 §3.9、§5.5、§5.7、§5.8）：**
- **第45轮（2026-12-24）UI/交互增量（工作树）**：素材库 `material-panels.js` 重构（页签顺序 当前图层使用预览/角色立绘/场景/音频素材/视频/特效箱子；角色总立绘折叠树+头像网格；音频直出背景音乐/音效；特效箱子含风格/气泡/镜头与天气/常驻演出特效；素材库内快速插入与对话框设计入口已移除）；演出台预览区移除 HUD/提示/角标/颗粒 DOM；容器时间轴 `timeline-props.js` AE 逐属性展开行 + 小时钟关键帧写入 `layer.extra.animTracks`（无该字段时兼容旧 `keys`）；调整图层 `type=效果,fx=adjust.layer,target=0`（hue/saturation/exposure/contrast/blur/glow，作用于下方全部图层）；容器设置内置模板条 `rackTplOpen`；回归 `tools/test_round45_ui_ae.py`（云端 `editor` 组）。详见 §5.8。
- **第44轮（2026-12-24）模块化重构**：前端 7 个控制器拆分（`stage.js` 5049→2558 + `features/stage/` 17 个新模块；`echo-normal.js` 5476→2824 + `features/echo-normal/` 6；`timeline.js` 3623→1908 + `features/timeline/` 13；`dialogs.js` 2845→1412 + `features/dialogs/` 8；`rgl-editor.js` 1789→954 + `features/editor/` 3；`avg-studio.js` 1771→1054 + `features/avg-studio/` 13；`perf-stage.js` 1500→897 + `features/perf/` 7）。Rust `export/interactive/timeline/rgpj/boardcast/echo_log/syntax/snippets/importer.rs` 与 `features/perf/{catalog_build,show,apply}.rs` 改为 `#[path="features/..."] mod` 子模块 + 薄门面 `pub use`；`server/lib.rs` 拆出 `project_store/project_open/asset_serve/http_transport/perf_support/video_list/assistant_ops.rs`。详见 §3.10 与 `references/architecture-and-files.md`。
- 四模式：**普通 / 专业 / AVG / 演出台**（2026-12-12 已删除简易模式）；首页/最近项目、可停靠/自由工作区、视频库、专业画布编辑（坐标/构图只读检查/吸附/多选/锁定/副屏）、全程 GPU 合成模式。
- 最大同屏角色 **10**（`Am1…Am10`，第 11 个报 `E_CHAR_MAX`）；常驻立绘 **8**（`AmS1…AmS8`，第 9 个报 `E_AMS_MAX`）；常驻气泡 **8**（`BbS1…BbS8`，第 9 个报 `E_BBS_MAX`）。原版回声上限 3 已按需求扩展为 10，且不会把第 4–10 人偷换成常驻立绘。
- 默认图层序（从下到上）：`BG2, BG1, Am3, Am2, Am1, AmS, Bb, BbS`；`effective_zorder()` 展开新增槽位。
- 共享规则（坐标、模板编解码/关键帧/翻转/变速、缓动、富文本样式/描边）以 Rust `rules.rs` 为唯一真值，原生与 WASM 双端同源。
- 离线出片：`/api/movie` + 无头 Edge/Chrome + ffmpeg，支持 MP4、透明 MOV（ProRes 4444）、Alpha 蒙版 MP4、PNG、纯音频、字幕；透明导出默认不画背景。
- CLI/MCP：最新云端成品 `moworkshop.exe tools` 返回 **31 个工具**；旧 `bin/moworkshop.exe` 仍可能是 30 个（以实际 `tools` 输出为准）。

**运行入口：**
- 桌面：最新云端包解压目录里的 `摸工坊.exe`（例如旧可运行目录 `bin/摸工坊-导出命名与滚动修复-20261223/摸工坊.exe`，必须保留整个目录，前端是外置 `frontend/`）。
- 浏览器调试：`bin/moworkshop-server.exe --port 8799 --frontend "<repo>/frontend" --projects "<repo>/projects" [--open "<工程.rgpj>"]`，访问 `http://127.0.0.1:8799/`。
- 页面：`frontend/index.html`（编辑器）、`frontend/movie.html`（离线出片隔离页，只加载绘制所需脚本）。
- 文档入口：[docs/README.md](../../docs/README.md)、[docs/FILE_MAP.md](../../docs/FILE_MAP.md)、[docs/architecture.md](../../docs/architecture.md)、[docs/testing.md](../../docs/testing.md)、[docs/云端流程.md](../../docs/云端流程.md)。

---

## 2. 任务路由与维护流程

### 2.1 强制阅读顺序（任何源码改动前）

1. **`docs/FILE_MAP.md`**：找到目标文件在哪一层、职责、依赖与备注；新增/移动文件后同步更新它。
2. **`docs/architecture.md`**（+ `docs/adr/0001-layered-feature-first.md`）、`docs/modules/refactor-module-map.md`（第44轮控制器↔feature/门面映射）：分层边界、依赖方向、数据流、关键不变量、已知偏离。
3. **`docs/维修手册.md`**（若存在且已落地）：按操作场景的维修步骤；与 `docs/modules/*.md` 配套。对应模块文档 `docs/modules/*.md`：按能力看入口、边界、测试命令、扩展点。
4. **该领域最新交接文档**（`交接文档/`，优先 2026-12-19 的对应交接）：了解现场坑、交付边界、未完成项。查历史时间线用 `references/history-and-decisions.md`，查全部文档索引/摘要用 `references/handoff-index.md`。
5. **代码抽查与跑门禁**：不要只信文档；用 `rg`/`Read` 核对当前源码与测试，再按改动面跑聚焦测试。

### 2.2 按任务路由

| 任务 | 先读 | 主要落点 | 必跑验证 |
|---|---|---|---|
| 改剧本语法/时间轴/图层/zorder | `docs/modules/kernel-timeline.md`、`kernel-domain.md`、`docs/modules/refactor-module-map.md`、最新 12-18 图层/编辑器交接 | `crates/kernel/src/{syntax,timeline,model,domain}.rs` + `features/syntax/{dialogue,entry,header,line,modifiers,pos,tests}.rs` + `features/timeline/{plan,place,bubbles,effects,dispatch,dialog,params,labels,audio,post,preview,tests}.rs` | `cargo test -p moworkshop-kernel --lib`（214）、`snippets_context`（7）、`test_kernel_rules.mjs`、`contract_review.py`（148）、`test_echo_layer_order.py`、`test_editor_enhancements.py` |
| 改共享规则/坐标/模板/富文本/描边 | `docs/modules/kernel-layout-richtext-motion.md`、12-18 Rust 统一规则交接 | `crates/kernel/src/{rules,richtext,layout,model,media,motion,formulas}.rs`（**不拆**，保 revision）、`frontend/js/{kernel-rules,frame-layout,scene-engine,stage}.js`、`domain/{font-metrics,echo-text}.js` | 重建 WASM → `test_kernel_rules.mjs`、`test_scene_roundtrip.mjs`、`test_scene_flip.mjs`、`test_coordinate_contract.mjs`、`contract_review.py`、`test_richtext_rules_ui.py` |
| 改剧本正文、补全、工具栏、查找 | 本轮交接 §1，`docs/modules/frontend-echo-normal.md`、`refactor-module-map.md` | `frontend/js/{rgl-editor,command-zh,echo-normal}.js`、`features/editor/{rgl-highlight,rgl-context,rgl-completion,sound-chips}.js`、`frontend/index.html`、两层 `rgl-editor.css` | `tools/test_editor_fixes.py` 的 `test_script_interactions`、`tools/test_command_zh.mjs`、`contract_review.py`、三皮肤与紧凑窗口 |
| 改转场、音视频裁切/循环、音量 | 本轮交接 §2 | `formulas.rs`、`motion.rs`、`rules.rs`、`rules-wasm`、`kernel-rules.js`、`domain/stage-math.js`、`stage.js`、`movie.js` | 同源 WASM、`test_kernel_rules.mjs`、`tests/frontend/test_frontend_domain.mjs`、实际 `test_movie.py` |
| 改普通模式/媒体库/角色表 | `docs/modules/frontend-echo-normal.md`、`refactor-module-map.md` | `frontend/js/echo-normal.js`、`features/echo-normal/{ipw-geometry,media-ops,char-ops,char-page,dialogs-io,episodes,media-tools,props-form,video-page}.js`、`domain/media-codec.js` | `ui_test.py`、`test_echo_layer_order.py`、`test_editor_enhancements.py`、`test_richtext_rules_ui.py`、`test_movie.py` |
| 改舞台/专业画布/演出模板/演出台 | `docs/modules/frontend-stage.md`、`refactor-module-map.md`、12-18 专业画布/自由工作区/GPU 交接 | `frontend/js/{stage,stage-pro,scene-engine,composer,containers,motion-tools,workbench}.js`、`features/stage/*`（22 文件）、`features/composer/timeline-props.js`、`features/library/material-panels.js`、`features/perf/*`、`perf-stage.js` | `test_stage_coordinates.py`、`test_stage_editing.py`、`test_free_workspace.py`、`test_scene_ui.py`、`test_drag_gpu.py`、`test_workspace_views.py` |
| 改素材库页签/演出台预览精简/容器时间轴逐属性关键帧/调整图层/内置模板条 | `references/domain-rules-and-invariants.md` 第45轮、`architecture-and-files.md` §4 | `features/library/material-panels.js`、`features/composer/timeline-props.js`、`features/stage/scene-prop-tracks.js`、`panels.js`、`composer.js`、`containers.js`、`scene-engine.js`、`motion-tools.js` | `tools/test_round45_ui_ae.py`、`contract_review.py`、`test_scene_ui.py`、`test_stage_coordinates.py` |
| 改导出 / `.rgpj` / 离线出片 | `docs/modules/export-echo.md`、`server-infra.md`、`docs/API.md` | `crates/kernel/src/{export,rgpj}.rs`（薄门面）+ `features/export/*`（10）+ `features/rgpj/*`（8）、`crates/server/src/{movie,lib,project_store,project_open,mcp}.rs`、`frontend/js/{movie,dialogs}.js`、`features/dialogs/*`、`frontend/movie.html` | `cargo test --workspace --lib`（kernel 214 / server 40）、`test_headless.py`、`test_movie.py`、`test_rgpj_copy.py`、`script_roundtrip.py`、`test_command_zh.mjs` |
| 改服务端/API/MCP/配音/素材找回/打包 | `docs/modules/server-infra.md`、`docs/API.md`、`refactor-module-map.md` | `crates/server/src/*`（`lib.rs` 1046 行 + `project_store/project_open/asset_serve/http_transport/perf_support/video_list/assistant_ops.rs`）、`infra/http/routes_*.rs`、`frontend/js/{dialogs,panels}.js`（历史 `dubbing.js` 已移除） | `cargo test -p moworkshop-server --lib`（40）、`test_headless.py`、`test_relink.py`、`test_smart.py`、`test_dubbing.py`、`test_rgpj_copy.py` |
| 改 UI 样式/皮肤/无障碍 | `tools/ui_skin/REGION_GUIDE.md`、`换肤手册.md`、`docs/architecture.md` §2.3 | `frontend/css/core/layout/*`、`components/*`、`frontend/skins/*`、`frontend/js/{skin,gpu-mode}.js` | `skin_registry.py --check`、`skin_lint.py --strict --warn-as-error`、`ui_audit.py --live`、`ui_a11y.py`、`ui_test.py` |
| 改架构/拆文件/新增模块 | `docs/architecture.md`、`docs/FILE_MAP.md`、`docs/modules/refactor-module-map.md`、`docs/维修手册.md`（若存在）、`docs/adr/0001-layered-feature-first.md` | 前端 `features/<area>/` + `createX(ctx)`；Rust `features/<area>/` + `#[path]` + `pub use` 门面；`index.html`/`movie.html` 顺序；`contract_review.py` `_BUNDLES` | `py -3 -B tools/check.py --no-clippy --no-tests`、`contract_review.py`（148）、对应浏览器/Rust 回归；文档与云清单同步（§3.10） |
| 发版 / 云端构建 / 更新 | `docs/云端流程.md`、`.github/workflows/*.yml`、最新 12-18 交接“云端构建与产物” | `tools/cloud_branch.py`、`tools/cloud.py`、`tools/ci_windows.py`、`tools/release_update.py`、`src-tauri/` | 云端 workflow 全绿 + 成品复验（见 §4.5） |
| 查历史决策/为什么这么改 | `references/history-and-decisions.md`、`references/handoff-index.md` | 只读；不要旧文档反向改当前代码 | 与当前代码/最新交接对照后再决策 |

### 2.3 推荐工作循环

1. `git status --short --branch` 只读确认既有改动，**不清理**。
2. 在 `docs/FILE_MAP.md` 定位文件 → 读对应模块文档 → 读最近交接的“边界/未做”。
3. 小步改动；遵守 §3 硬规则；**新增/修改复杂功能必须先解耦拆模块**（§3.10：前端 `features/<area>/<topic>.js` + `createX(ctx)` 工厂；Rust `features/<area>/` 子模块 + `#[path]` + `pub use` 门面），并同步 `docs/FILE_MAP.md`、`docs/modules/`（含 `docs/modules/refactor-module-map.md`）、`docs/维修手册.md`、`index.html`/`movie.html`、`contract_review.py` `_BUNDLES`、测试/云端清单。
4. 本地先做针对性验证；`py -3 -B tools/check.py`、全量浏览器/出片/图层回归交给获准使用的云端，未完成时说明缺口。
5. 若改动共享 Rust 规则，先重建 WASM 再验证；若影响成品，在用户许可联网后按 §4.5 走云端构建并做成品复验。
6. 保留旧入口/旧路径；遇到文档与代码冲突，以实际代码 + 同批次验收记录为准，并在维护记录里注明。

---

## 3. 不可违反的硬规则

1. **单一真值 + 契约门禁。**
   - 剧本是唯一事实来源：`ProjectDoc.rgl` 原文与 `media`/`chars`/`overrides`/`portraits` 表分层保存；任何界面修改必须走 `core.js` 文档事务（`MW.mark`/`mutateScript`/`insertLine`/`replaceLine`/`compileNow`），不要直接改 `MW.S.doc` 绕过撤销/自动保存。
   - 预览 = 导出：时间轴只在 Rust `timeline::compile` 编译一次，前端预览、时间轴、AVG、演出台、缩略图、离线出片都消费同一 `Timeline`/`Segment`；不得在前端/导出器另写一套计时或效果逻辑。
   - 跨端共享规则只在一处定义：Rust `rules.rs`（原生 `/api/rules` 与 WASM 同源）和 `domain/layers.rs`（zorder/槽位）。前端 `echo-order.js`、`kernel-rules.js`、`frame-layout.js`、`scene-engine.js` 只消费/适配，不复制规则。
   - `tools/contract_review.py`（当前 **148 项断言**）是静态语义门禁，靠精确源码字符串/结构匹配防止前端各自解释；它通过 `_BUNDLES` 把控制器与其 `features/<area>/` 全部源码合并读取（`stage/echo-normal/timeline/dialogs/rgl-editor/avg-studio/perf-stage`，以及第45轮新增的 `panels.js`→`features/library`、`composer.js`→`features/composer`；`export/interactive/timeline/rgpj/boardcast/echo_log/syntax/snippets/importer.rs`、`features/perf/{catalog_build,show,apply}.rs`、`server/lib.rs`→`crates/server/src`），所以**拆分模块不需要改断言目标，但新增/移动文件后要确认 `_BUNDLES` 覆盖、不要删掉断言依赖的字符串**；改动共享真值或前端消费点时同步维护断言，并同时跑真实浏览器回归（静态断言不能替代浏览器验证）。

2. **共享规则改动必须重建 WASM。**
   - **这几个文件保持单文件、不拆子模块**：`rules.rs`、`richtext.rs`、`layout.rs`、`model.rs`、`media.rs`、`motion.rs`、`formulas.rs`。`rules::revision()` 直接对这些文件做哈希，拆分/移动代码会改变 revision 但可能漏算新文件，导致原生与 WASM 版本错配；需要扩展逻辑时只在这几个文件内改，或把纯辅助放到真正被引用且纳入 revision 计算的地方，不要在 `features/` 复制一份。
   - 修改 `crates/kernel/src/rules.rs`、`richtext.rs`、`layout.rs`、`model.rs`、`media.rs`、`motion.rs`、`formulas.rs`（以及影响共享语义的 `domain/layers.rs`）后：
     ```bash
     py -3 -B tools/build_rules.py
     node tools/test_kernel_rules.mjs
     py -3 -B tools/contract_review.py
     ```
   - `build_rules.py` 默认离线、输出 `frontend/assets/moworkshop-rules.wasm`；需要 `wasm32-unknown-unknown`（`rustup target add wasm32-unknown-unknown`），可用 `--target-dir E:/mw-build/rules-…` 指 ASCII 临时目录；`--online` 只给 CI。
   - `rules::revision()` 对 `rules.rs/richtext.rs/layout.rs/model.rs/media.rs/motion.rs/formulas.rs` 做 FNV-1a 哈希；`kernel-rules.js` 启动时要求浏览器 WASM revision 与原生 `/api/rules` 一致，离线出片要求与快照一致；不一致会直接拒绝启动（`test_kernel_rules.mjs` 也会按源码哈希判红）。**重建 WASM 后必须使用同源重建的服务端/桌面宿主**，不能新 WASM 配旧 exe。

3. **保留公共模块路径、门面与兼容入口。**
   - Rust：`moworkshop_kernel::model::*`（含 `domain::layers` 重导出）、`moworkshop_kernel::timeline::compile` 签名与输出保持；`timeline.rs`（615 行）用 `#[path = "features/timeline/xxx.rs"] mod` 挂载 `plan/place/bubbles/effects/dispatch/dialog/params/labels/audio/post/preview/tests.rs`；`perf.rs`（58 行门面）用 `#[path]` 挂载 `features/perf/{catalog,catalog_build,builtin_items,parse,mark,render,show,apply,apply_fx,apply_camera,tests}.rs`（`catalog_build/`、`show/`、`apply/` 还可再嵌套 `#[path]` 子模块），公共 API 与 `perf::tests` 路径不变。同样门面模式已用于 `export.rs`（58 行/10 模块）、`interactive.rs`（88/7）、`rgpj.rs`（181/8）、`boardcast.rs`（230/8）、`echo_log.rs`（47/8）、`syntax.rs`（50/7）、`snippets.rs`（40/4）、`importer.rs`（25/5）；子模块用 `use super::*;` 或从门面 `pub use` 出的符号，`#[cfg(test)]` 测试放 `features/<area>/tests.rs` 并继续经 `mod tests` 暴露。**门面里的 `mod` 改 `#[path]` 时注意可见性**：跨子模块共享的辅助用 `pub(crate)`/`pub(super)`，拆分后先跑 `cargo clippy --workspace --all-targets -- -D warnings` + `cargo test --workspace --lib`。
   - 服务端：`crates/server/src/lib.rs`（1046 行）保留 `App`、`run`/`run_on`、路由委托与 `pub(crate)` 辅助；已拆出 `project_store.rs`（`.emprojects` 读写/封套/新建删除）、`project_open.rs`（打开/导入/检视/素材根）、`asset_serve.rs`（素材白名单/静态服务/打包）、`http_transport.rs`（HTTP 连接/Range/JSON 响应）、`perf_support.rs`（演出预设/ffprobe/参数归一）、`video_list.rs`（视频列表/产物识别）、`assistant_ops.rs`（规则式助手）；路由组 `infra/http/{get,routes_core,routes_workshop,routes_perf,routes_ai,routes_logs}.rs` 用 `super::super::super::*` 复用 `lib.rs` 辅助，拆辅助时同步可见性。
   - 二进制名/入口：`moworkshop.exe` 是 CLI，`摸工坊.exe` 是 Tauri 桌面宿主，`moworkshop-server.exe` 是独立服务，`moworkshop-desktop.exe` 只是转发到 `moworkshop-app.exe`/`摸工坊.exe` 的兼容启动器（不要自己起浏览器/服务）。`src-tauri` 是独立 workspace，避开根 `cargo test --workspace`。
   - 前端：保留 `window.MW`、`MW.S`、`MW.api` 及 `window.MWEcho.debug` 等公开面；所有经典脚本按 `frontend/index.html` 顺序同步执行，靠 IIFE 挂 `MW`，不要写顶层 `const`/`let` 污染全局。控制器（`stage.js`/`echo-normal.js`/`timeline.js`/`dialogs.js`/`rgl-editor.js`/`avg-studio.js`/`perf-stage.js`）保留状态、事件编排和公开对象/函数，向后兼容旧入口；拆出的模块统一工厂模式（见 §3.10）。
   - **新增 JS 模块必须**：按依赖顺序插入 `frontend/index.html`（离线出片用到的还要加入 `frontend/movie.html` 的脚本子集，例如全部 `features/stage/*.js` 已在 `movie.html`）→ 在 `docs/FILE_MAP.md` 登记 → 若含纯领域逻辑，加入 `tests/frontend/test_frontend_domain.mjs` 用例 → 若被控制器/契约断言读取，确认 `contract_review.py` `_BUNDLES` 已覆盖对应 `features/<area>/` 目录。

4. **CSS 分层 / token / 皮肤规则。**
   - `frontend/css/core/reset.css` 的 `@layer avgFallback, tokens, structure, components, skin;` 必须排在其他样式表之前且全站唯一；`<link data-skin>` 必须排在 `frontend/skins/index.js` 之前（`skin_registry.py --check` 会查）。
   - `structure` 只写布局/尺寸/排列/溢出，不出现视觉字面量；`components` 只用契约 token，不写死颜色；`skin` 只改 tokens 或 `@layer skin` 组件；`frontend/skins/index.js` 由 `tools/ui_skin/skin_registry.py` 生成，不手改。
   - 改样式必跑 `skin_registry.py --check` 与 `skin_lint.py --strict --warn-as-error`；不要删除 `avgFallback`（实测仍承担 AVG 网格布局）。

5. **数据/私有信息/上传安全。**
   - 不把 `交接文档/`、私人工程（`projects/`、`内部测试/`、用户 `D:\跑团\...`）、参考图/源码参考（`UI参考用-禁止删除/`、根目录 `references/`、`回声工坊源码参考/`、`对话演出插件参考/`、`皮肤归档/`）或任何截图/令牌上传到公开仓库或云端构建。`tools/cloud_branch.py` 只上传显式白名单文件 + `crates/*/src` + `frontend/{js,css,skins}` + `skills/**/*.md` + `docs/**/*.md` + 内置演示图/impact.webm；新增必需文件要显式改白名单，绝不顺手塞私人资料。
   - 令牌只放在进程内（`GITHUB_TOKEN`/`GH_TOKEN` 环境变量，或 Git 凭据管理器里已登录的 GitHub 凭据），不打印、不写入文档/工程/日志，不留在 `.git/config`；发现泄露立即撤销轮换。`tools/cloud.py` 不打印 origin 凭据；`cloud_branch.py` 不接受口令参数、不读 `.git/config`/私人工程。
   - `.rgpj` 默认只读导入；写回仅显式 `/api/rgpj/save`，先 `backup_rgpj` 备份（备份失败中止），`createOnly` 防覆盖同名剧集；其他剧集原样保留。普通保存只写 `projects/`。素材找回 `relink` 不猜文件、不改原件，提交需 `ifRevision`/`choices`/`--copy` 新副本；智能建项只在 `--projects` 内独占新建、不覆盖。
   - 练习/示例隔离：`S.ui.previewDoc`、`MW.Atelier.practicing` 下写 API 被拒绝；不要绕过。

6. **不清理、不重置既有工作树改动。**
   - 禁止 `git reset --hard`、`git clean`、`git checkout -- .`、整目录覆盖、`git add -A` 后提交；不做未授权的 commit/push/merge/Release。历史经验：本机 `git push` 常被网络拒绝，上传走 GitHub API/新分支；不要修改默认分支 `tauri2`。
   - 不删除 `.build-tmp/` 等目录中的其它任务文件；不清理政策禁止删除的路径（被拒后不要绕过）。
   - 只读参考目录（`UI参考用-禁止删除/`、`回声工坊源码参考/` 等）永不做写操作。

7. **测试隔离与环境正确。**
   - 浏览器/服务测试使用临时服务、临时 `projects` 复制或隔离工程；不要直接对真实工程跑写回/出片/保存。
   - 设置 `MW_TEST_SERVER`、`MW_TEST_FRONTEND`、`MW_TEST_OUT`；浏览器/服务测试默认经 `tools/release_paths.py` 选最新 `bin/摸工坊-*` 发布目录，测当前改动时**每次显式覆盖**指向新构建。`test_richtext_rules_ui.py` 默认把输出写进 `交接文档/`，务必改到临时目录。
   - 使用 `py -3 -B`（Windows 本机 `python` 可能不可靠/指向商店别名；`-B` 避免生成 `__pycache__`）；不要用 `python -O`（`script_roundtrip.py` 依赖 assert 可用）。Node 脚本直接 `node xxx.mjs`（无 `package.json`，建议 Node 20+，`ui_live.mjs` 需要 Node 22+）。

8. **坐标/布局/出片不变量。**
   - 工程画布逻辑坐标默认 1920×1080；DPR、窗口尺寸、预览缩放只用于换算，绝不写回工程坐标。所有换算走 `MW.Rules`/`MW.Coordinates`（`frame-layout.js`），旋转/缩放/镜像的绘制、命中、可见区域共用同一矩阵。
   - 常驻立绘/气泡位置由脚本/媒体坐标固定，不参与自动避让/贴顶让位；图片/透明/常驻气泡不按名字或内容改写坐标、不自动缩字；零/负偏移保留。自动避让仅用于临时角色/气泡；`shape=none` 透明气泡保持原坐标。
   - 离线出片不污染工程：`movie.html` 只绘制/混音，不启动编辑器/自动保存；成功才发布输出，失败/取消不留半成品；黑白蒙版/Alpha 等透明导出默认 `bg=false`，只有显式勾选才画背景（普通不透明 MP4 仍全画）。
   - 界面透明导出为 **MP4 黑白蒙版**（H.264/yuv420p，白色剪影+黑底，`format=matte`），已替代大体积透明 MOV；`format=mov` 仅留 CLI/API 兼容，界面无 MOV 选项。`layers` 支持组级（`bg/am/ams/bb/bbs/subtitle/fx`）与逐槽位（`am1..10`/`ams1..8`/`bbs1..8`）；`stage.js` `layerAllowedFor` 逐层过滤，`dialogs.js` 子槽位随父组取消禁用。

9. **同一份结果，不维护四套近似实现。**
   - 媒体预览、实时舞台、缩略图、截图和导出：气泡几何用 Rust `bubbleGeometry`，浏览器排版用 `bubblePlan`，绘制归 `paintFrame`；截图和出片必须等待 `readyFrame` 收齐字体、图片、视频。对比同场景同帧的像素边界，别只看坐标数字。
   - 转场：Rust `formulas::sample`、`motion::alpha_at` 同时供序列和逐帧取值。热路径 `MW.Rules.echoEase/echoSample/echoAlpha` 走数值 WASM，索引读 catalog。加公式必须同步编号表、revision、随机帧/单帧/短片段与入出场测试；不要复制一份 JS 曲线。
   - 媒体时钟：`StageDomain.mediaTiming/mediaOffset/mediaGain`、`Stage.videoURL` 同时供 `syncVideo` 与离线混音。入点是秒，淡变是帧；画面取帧中心，PCM 从样本边界开始，循环只重复裁切后的部分。按原片段时间计算包络，8 秒混音分块不重置；音频耗尽后静音，画面单独保留尾帧。
   - 剧本：普通页只挂一个 `RGLEditor`，相同工程和集才保留编辑实例。`setRangeText` 改目标行，`CommandZh.locate/mapSelection` 映射中英文，`commitSource` 提交。行首索引供跳转、弹窗和试听复用；撤销保存选区方向与横纵滚动。禁止把联想菜单焦点移出正文、通过重写全文补全、在文档层再消费按键，或让已切集的异步回调回写。
   - 工具栏从 `railGroups` 生成，符号使用 `frontend/index.html`，中文可访问名称和快捷键生成提示。Alt+F10 进入，方向键/Home/End 导航，Esc 返回。查找条跟随实例，不在 body 跨集复用。Shift+Enter 是上一处，绝不是全部替换。测试需覆盖长行横滚、中文输入法保护、反向跨行选择、只读和重绘延时。

10. **新增/修改复杂功能必须先解耦拆模块（第44轮起硬规则）。**
   - **触发条件**：新增一个可独立描述的复杂功能，或修改某个控制器/门面里的复杂能力（预计让控制器再涨几百行、跨多个职责、或已有对应 `features/<area>/` 目录），先拆再写；小修小补不要为拆而拆，但**不要把新规则复制成多套**。
   - **前端约定**：新模块放 `frontend/js/features/<area>/<topic>.js`；文件头注释写清 `Layer / Responsibility / Depends on / Exposes`；整体用 IIFE `(function () { 'use strict'; ... })();`，挂到 `window.MW.Features.<Area> = MW.Features.<Area> || {}`，导出工厂 `createX(ctx)`，依赖（`MW`、`esc`、`open/close`、getter、回调等）全部经 `ctx` 注入；模块不读控制器闭包私有变量。控制器保留状态/编排/公开 API（如 `MW.Stage`、`MWEcho`、`MW.Timeline`、`MW.AVG`、`MW.Perf`、`MW.Dialogs`、`RGL` 的旧入口），在初始化时调用工厂并委托。新模块按依赖顺序放进 `frontend/index.html` 控制器之前（出片路径还要进 `frontend/movie.html`）。
   - **Rust 约定**：新/改复杂能力放 `crates/kernel/src/features/<area>/<topic>.rs`（或 `crates/server/src/<area>/`/同级模块），用 `#[path = "features/<area>/<topic>.rs"] mod topic;` 从门面挂载，门面保留 `pub use` 重导出；子模块之间通过门面/`super` 共享辅助，跨模块需要的符号 `pub(crate)`/`pub(super)`；旧 `crate::<module>::*` 公共路径、测试路径（如 `interactive::tests`）不变。`rules.rs/richtext.rs/layout.rs/model.rs/media.rs/motion.rs/formulas.rs` **例外不拆**（保 revision）；`server/lib.rs` 拆出的能力模块保持 `pub(crate)` 供路由组用 `super::super::super::*` 引用。
   - **拆分时必须同步登记/更新**（漏一项都算没拆完）：
     1. `docs/FILE_MAP.md`（文件、层级、职责、依赖、备注）；
     2. `docs/modules/*.md` 对应模块文档 + `docs/modules/refactor-module-map.md`（控制器↔feature/门面映射与行数变化）；
     3. `docs/维修手册.md`（若已落地：操作/排障步骤里涉及的文件/命令）；
     4. `frontend/index.html` 与 `frontend/movie.html`（按依赖顺序、控制器前加载）；
     5. `tools/contract_review.py` 的 `_BUNDLES`（新增/改名的控制器必须把 `features/<area>/` 合并进静态断言；Rust 门面/子目录同理）；
     6. 测试与云端清单：新测试/夹具进 `tools/cloud_branch.py` 的 `FILES`（二进制进 `BINARY`）、测试组进 `tools/cloud_regression.py`、必要时进 `.github/workflows/codex-windows.yml`；`tools/check.py` 递归 JS 语法自动覆盖 `features/**`；
     7. 运行 `py -3 -B tools/check.py --no-clippy --no-tests` 与对应浏览器回归/成品复验。
   - **不可破坏**：旧入口文件与公开 API 必须保留（可以是薄门面/委托）；不得在控制器与新模块里各留一套实现；不得把共享规则复制到多个 feature 模块；重命名/移动文件要同步 `_BUNDLES`、HTML 顺序、上传清单和契约断言。

---

## 4. 常用命令速查（Git Bash / Windows）

以下为可选入口，不等于运行许可。避免在 C 盘产生编译和浏览器缓存；用 E 盘本轮独立临时目录，结束只清理自己生成且已核对绝对路径的产物。用户要求离线时禁止 `--online` 和所有远端命令；不要为了补跑全量而在本机启动整套。

### 4.1 本地静态与单元门禁

```bash
cd "E:/网页小工具/摸工坊"

# 快速：皮肤登记 + CSS 契约 + 148 项语义契约 + 发布目录回归 + 模板/翻转/坐标/共享规则 +
#      19 项前端纯领域 + 168 个 JS 递归语法（不含 Rust）
py -3 -B tools/check.py --no-clippy --no-tests

# 默认门禁：上面全部 + cargo clippy --workspace --all-targets -- -D warnings
#          + cargo test --workspace --lib -- --test-threads=4
py -3 -B tools/check.py

# 编译 moworkshop-server 并同步到 bin/moworkshop-server.exe
py -3 -B tools/check.py --build-server            # 加 --release 用 release
# 起临时服务跑 ui_test、中文指令、剧本往返、全皮肤视觉审计、a11y、坐标回归
py -3 -B tools/check.py --live
# 只审计某皮肤/明暗/视图（使用 bin/moworkshop-server.exe）
py -3 -B tools/check.py --audit-skin echo --audit-theme dark
```

单独运行：

```bash
py -3 -B tools/contract_review.py             # 当前应为 148 passed, 0 failed（第44轮基线）
node tests/frontend/test_frontend_domain.mjs  # 19 passes
# Rust 当前基线：kernel 214（cargo test -p moworkshop-kernel --lib）、snippets_context 7、server 40
node tools/test_kernel_rules.mjs              # 校验 WASM revision 与共享 Rust 源码
node tools/test_scene_roundtrip.mjs
node tools/test_scene_flip.mjs
node tools/test_coordinate_contract.mjs
node tools/test_bubble_font.mjs               # 源码断言：常驻气泡位置/字体
node tools/test_insert_anchor.mjs             # 源码断言：剧本插入锚点
node tools/test_native_chrome.mjs             # 桌面/浏览器外壳行为
py -3 -B tools/ui_skin/skin_registry.py --check
py -3 -B tools/ui_skin/skin_lint.py --strict --warn-as-error
```

### 4.2 Rust / Cargo（Windows 中文路径）

```bash
# 工作区路径含中文，必须给 Cargo 纯 ASCII target（check.py 会自动挑 ~/.cargo-target-mw 等）
export CARGO_TARGET_DIR="E:/moworkshop-build/target"
export PATH="$HOME/.cargo/bin:C:/mingw64/mingw64/bin:$PATH"   # 根 workspace 的 windows crate 需要 dlltool

cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --lib -- --test-threads=4
cargo test -p moworkshop-kernel --lib
cargo test -p moworkshop-kernel --test snippets_context
cargo build --release -p moworkshop-server -p moworkshop-cli -p moworkshop-desktop
# Tauri 桌面宿主为独立 workspace；本机 GNU 工具链常因 dlltool/MSVC CRT 失败，正式构建走云端 MSVC
# cargo build --release --manifest-path src-tauri/Cargo.toml
```

注意：`crates/kernel/tests/{boardcast_parity,echo_rgl_parity}.rs` 硬编码 `E:/网页小工具/摸工坊/...` 私有路径/golden，只在本机授权环境跑；CI 只跑 `--lib` 与 `snippets_context`。

### 4.3 共享规则 WASM

```bash
py -3 -B tools/build_rules.py                                  # 默认离线，输出 frontend/assets/moworkshop-rules.wasm
py -3 -B tools/build_rules.py --target-dir "E:/mw-build/rules-20261218"
# 仅 CI/明确允许联网依赖时：py -3 -B tools/build_rules.py --online --target-dir "<tmp>"
node tools/test_kernel_rules.mjs
py -3 -B tools/contract_review.py
```

### 4.4 浏览器 / 无头回归（Git Bash）

```bash
export MW_TEST_SERVER="E:/网页小工具/摸工坊/bin/摸工坊-导出命名与滚动修复-20261223/moworkshop-server.exe"
export MW_TEST_FRONTEND="E:/网页小工具/摸工坊/bin/摸工坊-导出命名与滚动修复-20261223/frontend"
export MW_TEST_OUT="E:/moworkshop-build/test-out"     # 建议显式临时目录，防写进交接文档
export MW_TEST_DOC="E:/path/to/project.json"          # 仅 test_free_workspace.py 可选夹具

# Playwright 依赖（多数脚本用系统 Edge channel='msedge'，不需要 playwright install chromium）
py -3 -m pip install playwright

py -3 -B tools/ui_test.py --base http://127.0.0.1:8787     # 先有服务；20 项页面自检
py -3 -B tools/test_stage_coordinates.py                   # DPR 1/1.25/2、边界、气泡坐标、演出台右键
py -3 -B tools/test_stage_editing.py                       # 专业画布编辑
py -3 -B tools/test_free_workspace.py                      # 必须设置 MW_TEST_SERVER
py -3 -B tools/test_drag_gpu.py                            # 拖拽视觉 + GPU 模式
py -3 -B tools/test_echo_layer_order.py                    # 6 项：层序契约 + 真实逐槽位绘制
py -3 -B tools/test_editor_enhancements.py                 # 3 项：矩形框/适配画布/黑白蒙版/10 角色 8 槽位
py -3 -B tools/test_editor_fixes.py                        # 6 项：AVG/素材箱替换/裁切/Delete/超级键
py -3 -B tools/test_editor_round8.py                       # 5 组：卡片/定位/层级轨道/拖入裁剪/跟随系统
py -3 -B tools/test_editor_round9.py                    # 8 条：声音条目/音效长度/结尾还原/预设并栏/素材库拖入与改名删除/倍速 3×/定位到源码/模式位置记忆
py -3 -B tools/test_workspace_views.py                     # 工作区三视图/窄屏/皮肤
py -3 -B tools/test_richtext_rules_ui.py                   # 富文本/描边/对齐（必须 MW_TEST_SERVER + 建议 MW_TEST_OUT）
py -3 -B tools/test_scene_ui.py                            # 演出台翻转/淡入/稳定 ID/大工程
node tools/test_chat_window.mjs                            # 聊天窗真实画布（自起临时服务/Edge）
node tools/test_command_zh.mjs <port>                      # 中文指令 ↔ 内核语法（需运行中服务）

# 无头 CLI / 离线（不依赖桌面/HTTP；用当前便携目录的 moworkshop.exe）
py -3 -B tools/test_headless.py "bin/摸工坊-导出命名与滚动修复-20261223/moworkshop.exe"
py -3 -B tools/test_relink.py   "bin/摸工坊-导出命名与滚动修复-20261223/moworkshop.exe"
py -3 -B tools/test_smart.py    "bin/摸工坊-导出命名与滚动修复-20261223/moworkshop.exe"
py -3 -B tools/test_dubbing.py  "bin/摸工坊-导出命名与滚动修复-20261223/moworkshop.exe"
py -3 -B tools/test_movie.py    "bin/摸工坊-导出命名与滚动修复-20261223/moworkshop.exe" "bin/摸工坊-导出命名与滚动修复-20261223/frontend"
py -3 -B tools/test_rgpj_copy.py "bin/摸工坊-导出命名与滚动修复-20261223"      # 传便携目录（含 server+frontend），不是 exe 路径
py -3 -B tools/script_roundtrip.py --port <port>          # 需运行中服务；不要用 -O
```

### 4.5 云端构建 / 发布 / 更新

```bash
# 前端设计图（只发 API，不编译/截图）
py -3 -B tools/cloud.py shots [--skins echo --themes dark --scale 1920x1080] [--full --scenes]
py -3 -B tools/cloud.py status
py -3 -B tools/cloud.py watch <run_id>
py -3 -B tools/cloud.py download <run_id> "<输出目录>" [--name MoWorkshop-UI-Shots]

# Windows 单窗便携绿色版：先预检，再创建独立 codex/** 分支（不 force-push/不合并）
py -3 -B tools/cloud_branch.py --list      # 或直接运行：只预检，无网络请求
py -3 -B tools/cloud_branch.py --publish   # 需 GitHub 凭据（环境变量或 Git 凭据管理器）；输出分支 URL
# 只补传技能/文档：--only 限定路径；纯文档用 --branch-prefix docs/，不触发全量构建；--message 写提交说明
py -3 -B tools/cloud_branch.py --list --only skills --only docs
# push 到 codex/** 自动触发 .github/workflows/codex-windows.yml（也可 Actions 手动 dispatch）
# 或：gh run watch / gh run download <run_id> -n MoWorkshop-Windows-<sha> -D <dir>

# 安装版/Release + update-manifest.json 由 .github/workflows/build-tauri.yml 触发
# 本地增量验证已有产物（不编译、不推送）
py -3 -B tools/ci_windows.py --app "<摸工坊.exe>" --server "<moworkshop-server.exe>" --dest "<新目录>"
```

云端构建后必须核验：
- 产物 zip 顶层含 `摸工坊.exe`、`moworkshop.exe`、`moworkshop-server.exe`、`ffmpeg.exe`、`ffprobe.exe`、`FFMPEG-LICENSE.txt`、`frontend/`、`先读我.txt`（当前 `codex-windows.yml` 不生成 `build-manifest.json`，用提交 SHA、run 记录、ZIP CRC 与逐文件比对核验）。
- 前端逐文件与工作树比对（CRLF 归一后应一致，**唯一允许差异是 `frontend/assets/moworkshop-rules.wasm` 由云端按同源码重编**）。
- 用成品目录的 server/frontend 复跑 `test_echo_layer_order.py`、`test_editor_enhancements.py`、`test_stage_coordinates.py`、`test_movie.py`、`ui_test.py`、`test_headless.py`、`ci_windows.py` 单窗自检（`MW_UI_READY | windows=1 | port=18786`）。
- 旧版本目录保留，不覆盖用户 `projects/`；先保存退出旧版单实例，再启动新版。

### 4.6 关键环境变量

| 变量 | 用途 |
|---|---|
| `MW_TEST_SERVER` | 浏览器/服务端回归使用的 `moworkshop-server.exe`（**必设**；默认值常是旧 bin 路径） |
| `MW_TEST_FRONTEND` | 回归使用的前端目录（默认 `<repo>/frontend`） |
| `MW_TEST_OUT` | 截图/输出目录（建议临时目录；`test_richtext_rules_ui.py` 默认写交接文档） |
| `MW_TEST_DOC` | `test_free_workspace.py` 可选夹具 `project.json` |
| `MW_BROWSER` / `MW_FFMPEG` | 离线出片指定 Edge/Chrome、ffmpeg 绝对路径 |
| `GITHUB_TOKEN` / `GH_TOKEN` | 云端/发布脚本令牌（只放进程环境，不落盘/不打印） |
| `CARGO_TARGET_DIR` | 纯 ASCII Cargo target 目录（中文工作区必需） |
| `PYTHONUTF8=1` | Windows 控制台编码不稳时使用；脚本本身用 `py -3 -B` |

---

## 5. 关键不变量与最新基线条目

### 2026-12-19 · 短指令、音效与编辑视口

- `[小明]<音效魔术=机器人>:一句` 只改本句。`<全局:音效魔术=空灵呼唤>` 独占一行，从下一句起不分角色。`<音效预设:夜巡=机器人 强度=75 音高=-3 回声=20 节奏音=泡泡语 模式=替换>` 定义本集组合。单句关闭后恢复继承，独立节奏用 `<全局:节奏音=关闭>` 结束。`<全局:节奏音=哒哒哒 每=3 首=3 模式=替换>` 按所有有效对白的第 3、6、9 句触发。受限范围可加 `句数=5`。保留旧注释指令和传统 Beats。
- `crates/kernel/src/syntax.rs::sound_header` 供 `parse_script_line` 共享。保留原文、绝对行号、画面方法、录音位置与正文。`echo_log.rs` 按原行给音频定位，`rgpj.rs` 和 `export.rs` 可逆输出。`server.soundHeaders` 为真时传原文。旧体验版只对临时编译/出片副本使用 `MW.SoundMagic.compatible` 和 `restore`，严禁把临时头映射写入原稿。新 CLI 与旧体验版分别测试。
- `frontend/js/domain/sound-magic.js` 统一组合、节奏计数和 48 kHz PCM。计数只认 `tl.segments` 中 `dialogue && frames>0`。单句覆盖不重置外层节奏相位。短范围在下一条指令前到期。`stage.js`、`movie.js`、`sound-studio.js` 用同一套 `arrange/render`。系统朗读需先转成录音才能变声或混入离线成片。新建素材仅允许工程内登记的 Audio，按钮和手写名称共用转义、解析和验证。
- 手动滚动优先。编辑器重绘保留可见行和偏移，`MW.rowAnchor` 跟踪增删行，AVG 保留搜索和跳选。切换工程清空面板位置，切页和重编译不当跳转处理。普通剧本用源文位置映射恢复选择方向和插入点，批量写入必须同步移动行覆盖和 `<at>`。
- 专项入口为 `tools/test_editor_fixes.py` 内的 `test_viewport_stability`、`test_sound_magic`、`test_sound_headers`，`tools/test_movie.py` 内的 `check_sound_magic`，Rust 用 `sound_headers_keep_dialogue_and_line_numbers`。新版本云端须在同一提交重建程序与 WASM，直接用原稿验证新 CLI。详见[声音和滚动交接](../../交接文档/交接文档-20261219-音效魔术与滚动.md)。


### 2026-12-19 · 预览整句、多人互动座位与系统容器

- **右键预览整句**：`stage.js` 的 `resolveLineFrame` 用 `bubbleFullFrame` 算出「逐字/逐行放完」的那一帧（不早于原来的行内位置，不超过句尾），返回 `{frame, start}`；`showLinePreview` 用 `frame` 画、标题写「句首帧 / 整句预览帧」，按钮跳转和播放一律用 `start`。
- **互动一路 Tab**：`rgl-editor.js` 的 `contextOf` 增加 `interactive_value`（停在 `键=`）与 `interactive_next`（填完一个值后给剩余键，带前导逗号）；`ivKeys/ivValues` 是唯一的键表与值表，数值参数第一项是系统默认值。
- **多人互动**：内核 `interactive.rs` 从左右两槽改为 N 座位（`turn`＝双人，`turn3`…`turn10`，`MAX_INTERACTIVE_SEATS=10`；主角模式固定两座）。座位从主侧均匀排到另一侧（锚点 460…1460），`seat_sign` 按座位序号判断朝向（原图模式的中座锚点不在 960，不要按坐标判方向）。新角色坐离最近发言者最远的空位，满座时最久没发言的让位。**开场规则**（`arrange_dialog`）：没有座位上的角色时，与无立绘者同句（`[KP,角色]`）或只凑得出一个有立绘角色 → 不进排位、按普通模式原样站预设位置；两人同场（同句两个有立绘者，或新角色开口时场上已有另一位）才开场；已开场后同句其余有立绘者直接入座候场，不再被丢掉。
- **系统容器**：容器设置新增「系统容器」分类，面板定义在 `domain/system-panels.js`（`MW.SystemPanels`），示意预览在 `features/stage/interactive-preview.js`（复用 `MW.FrameLayout.ivState`）。系统容器不进时间轴、不进 `<compose>` 模板数据，对应剧本里一行系统指令：互动面板（主角模式、双人～十人交替，含示意图与「说话者」切换）、声音面板（全局变声带预设联动、节奏音）、效果目录里 `timing==='persist'` 的项自动生成面板（画面滤镜/氛围/持续镜头/粒子天气）。面板有「还原默认」（互动的默认值与内核 `InteractiveConfig::default` 一致，由 `contract_review.py` 对照）和「写入剧本 / 写回第 N 行」；选中剧本里的系统指令行会自动带出绑定该行的面板（卡片标「来自剧本」），选走即收起。
- 相关契约：`contract_review.py` 契约 13；浏览器回归 `tools/test_system_containers.py`；`docs/指令语言映射表.md` 在交替模式下把 `major` 显示为「首位站位」（主角模式仍为「主角侧」）。
- **首页最近项目按工程归并**：`project-home.js` 的 `rows()` 一个工程一行——`.rgpj` 按规范化路径一行（记「上次打开的集」用于续开）；本地存档副本名「标题·集名·哈希」（与 `core.js::localSlot` 同一 FNV 算法）对得上来源工程就并入、不另起一行；纯本地工程的各集存档按标题合并。`remember` 写入时同样归并。
- **预览 BGM 不从头重播**：`stage.js` 的 `Sound` 常驻复用 `bgmAudio`（`bgmSrc` 记录当前地址）；`startBgm` 用 `bgmRunStart`/`bgmOffsetAt` 按 `tl.audio` 的 bgm 生效帧算出当前时间点应在的偏移（循环曲 `% duration`，`seekBgm` 在元数据未到时等 `loadedmetadata` 再取模），同一地址只 seek 不新建 `<audio>`；播放中 `jumped` 跳到同一首曲子另一段时同元素 seek；`setPlaying` 恢复只在 `currentBgm && seg.scene.music===currentBgm` 时 `play()`，避免 `<BGM>:stop` 后的静音段把缓存曲播起来；切工程 `releaseBgm()` 释放。回归：`tools/test_editor_fixes.py::test_bgm_preview_alignment`，契约 14。
- **互动指令新语法与同场席位制**：用户写法 `<互动:双人交替>:开/关`、`<互动:双人交替:设置>:首位站位=左,…`、`<互动:设置>:同场单席制/同场双席制`（内核 `<interactive:turn>:on/off`、`<interactive:turn:settings>:…`、`<interactive:settings>:single/double`；旧写法兼容）。`InteractiveConfig.seat_system` 默认 `SeatSystem::Single`＝同场单席制（老互动模式，左右两席只排第一个有立绘的说话者）；`Double`＝多座位/N 人交替：无图角色彻底透明（`mixed` 不阻断）、一个有立绘角色即可开场、第一位用 `preserved_seat`/`place_kept`/`keep_pos` 保留普通模式预设位置当第一席且再开口不被吸到锚点、第二位及以后按座位锚点入座、已在场角色保留当前位置（`reseat_all` 跳过 `keep_pos`）、纯旁白句只让全场退后待命。系统容器：互动面板写新语法，`interactive.settings` 面板切换席位制；`extra` 附加指令（`data-sys-extra`）原样追加、系统同名参数优先、还原默认保留。Tab 流程：子命令 → 开/关/设置…；设置… 切到 `<interactive:模式:settings>:` 再走键→值→下一键；主菜单「互动设置」给单/双席制。回归：`test_system_containers.py`、`test_editor_polish.py`、`test_command_zh.mjs`，契约 15。
- **互动保留上次表情 + default 不可重命名**：`interactive.rs::refresh_occupant_expression` 同步同句非主发言、已在座角色的表情/立绘差分（保持座位位置/朝向/`keep_pos`）；没被提到就保留上次 sprite；不写表情回 `default` 初始立绘。单席制同句第二个角色不新增座位但已入座会同步表情。立绘设置 `default` 重命名按钮禁用、`renameDiff` 守卫、`/api/rename` subtype 返回 `E_DEFAULT_SUBTYPE` 400；回归 `test_editor_fixes.py::test_default_diff_rename_guard`，契约 16。
- **专业/AVG 剧本卡跟随播放**：`core.js` 的 `MW.FollowPlay` 单一开关（`localStorage['mw.followPlay']`，默认开，`set/toggle/line`，变更发 `follow-play`）；专业模式卡片在 `editor.js` 的 `followToLine` 跟随 `playhead-line`，虚拟列表 `drawPage` 后把当前卡托在视口约 32% 处；AVG 在 `avg-studio.js` 的 `followPlayback` 用 `blockByLine/followLine/pendingFollow/renderSoon`，跨片段自动切页签并滚动，`renderTabs` 在重建后重放 `followLineNo`。高亮类 `.follow-current` 与 `.selected` 独立（手动选别处不抢播放位置）；编辑中/搜索/AVG 调试/全屏演出/筛选不到时跳过；【剧本跟随播放】按钮在专业 `.dock-tools`（`#scriptFollowBtn`）和 AVG `.avg-toolbar`（`#avgFollowBtn`）共用 `aria-pressed` 状态。回归 `test_editor_fixes.py::test_follow_playback`，契约 17。
- **本机工程单文件 `.emprojects`**：`crates/server/src/lib.rs` 的 `emproject_path`/`emproject_bytes`/`parse_project_text`/`save_project`/`create_project`/`load_project`/`list_projects` 把本机工程改为 `projects/<safe_name>.emprojects` 单文件，内容是 `{format:"emprojects",version:1,doc}`（`doc` 仍为完整 `ProjectDoc`，保存前归一 zorder，先写临时文件再原子改名）；MCP/CLI `save_project` 走 `create_project`（`create_new`，同名拒绝不覆盖）；`/api/project/delete` 同时清 `.emprojects` 与同名旧文件夹；`/api/project/load` 返回 `mediaSource` 为单文件路径，素材根为 `projects` 目录，旧版 `projects/<name>/project.json` 仍可列出/加载（`format:"legacy"`），同名优先单文件；`/api/project/save` 的异目录另存判断按 `canonical(&app.projects)` 比较。前端 `dialogs.js` 工程弹窗显示 `.emprojects` 文件名与旧版标记；CLI `--project` 可直接读 `.emprojects`（默认分支识别 `doc` 封套）。回归：Rust `emprojects_save_load_list_delete_and_legacy_fallback`、`tools/test_headless.py`、`tools/test_relink.py`、`tools/test_editor_fixes.py::test_emprojects_save`，契约 18。
- **互动模式开/关滑动过渡**：`SpriteState` 新增 `slide: Option<SpriteSlide>{start,dur,dx,dy}`（`model.rs`）。内核 `PortraitManager` 在 `apply_directive` 检测 Normal↔互动切换：开启时置 `opening=true`，`sync_scene_sprites` 在清场前把当前普通立绘位置存入 `open_from`，首次 `arrange_dialog` 调 `apply_open_slide` 给入座立绘写 `slide`（dx/dy=普通x/y-座位x/y，时长 `in_dur`）并把 `enter_dur/enter_dx` 清零避免叠画外滑入；关闭时 `begin_return` 用 `occupant_visual_pos` 记下座位当前可见位置到 `return_from`、清空座位/退场/舞台，下一次 `apply_normal_mode` 给普通立绘写 `slide`（座位起点→普通站位，时长 `out_dur`）且普通段不挂 `interactive` 元数据。前端 `frame-layout.js::slideState` 按 `easeInOut` 算偏移并加进 `motion` 的 dx/dy；`stage.js::staticUntil` 遇 `sp.slide` 不复用静态帧；离线出片同走 stage。回归：`interactive::tests::open_and_close_slides_between_normal_positions_and_seats`、`interactive_switch_slides_between_normal_and_seats`、`test_editor_fixes.py::test_interactive_slide_transition`，契约 19。
- **AVG 交互优化**：卡片间隔右键菜单（`gapContextInfo`/`openGapMenu`：在此处插入台词 / 插入背景切换 / 插入演出/指令…，`openInsertMenu(x,y,{afterLine})` 指定落点，`insertGap` 写回剧本）；源码视图每行 `data-avg-raw`/`bt-raw` 直接显示并编辑对应当前显示语言的 RGL 原文，`change` 时 `MW.CommandZh.read(...)` 后 `MW.replaceLine` 写回同一行真实剧本（不再只读显示命令）；试播按钮 `#avgPreviewPlay`（`data-avg-act="preview"`）走 `startPreviewPlayback`/`activeSegmentRange` 在右侧 `#avgMirror` 预览播放，只播当前选择的本段并在段尾 `MW.pause()`，不再进入调试/全屏；AVG 跟随播放 `followPlayback` 只跟随当前本段（`blockInActiveTab`，不自动切页签）；工具条 `avg-toolbar` 改为 `flex-wrap` + `overflow:visible` 修复窄宽度下小三点按钮/跟随播放按钮被横向裁切；`buildModel` 分段把拖入转场补的同景 `<background>` 视为同景重铺，不切出新片段，避免拖拽后落点看起来跑到段尾。回归 `test_editor_fixes.py::test_follow_playback`/`test_avg_source_gap_drag_toolbar`，契约 20。
- **普通模式媒体库双击只预览**：`echo-normal.js` 媒体卡片 `ondblclick` 不再调用 `doApply()` 往剧本插行；`Audio`/`BGM` 只调 `previewSound()` 试听，其他类型仅选中并刷新右侧预览，视频卡片双击只在右侧播放 `<video>` 预览；真正插入仍走右键菜单「插入到第 N 行后」或 Enter。回归 `test_editor_fixes.py::test_builtin_audio_and_normal_keys`（断言双击 Audio/BGM 后 `MW.lines()` 不变且音频 play 被调用），契约 21。
- **媒体库底部清理与音效魔术师**：`echo-normal.js` 媒体页底部移除“多选导入/删除/副本”；Audio 页只保留 `[data-act="openSoundStudio"]` 音效魔术师入口，立绘/气泡/字体/背景页保留新建类型按钮。音频属性新增“音效魔术师”组（`data-audio-magic="mode"`：定义为节奏音 / 作为音效魔术；`fx` 选变声预设；`data-act="openAudioMagic"` 打开 `MW.SoundStudio.open(...,{beatName,fxName})`，面板预选本段音频并默认“从这里往后”、模式=替换）。`domain/sound-magic.js` 新增 `beatAssetName/beatNames`：`<全局:节奏音=素材名>` 可直接引用 `Audio` 音效库素材（旧 `音效/素材名` 仍兼容），`arrange` 走同一素材轨；SoundStudio/系统面板/编辑器候选统一用 `beatNames()`。`rgl-editor.js` 支持 `<全局:节奏音=...>` 一路 Tab（音效→每=→值→首=→…）。回归 `test_editor_fixes.py::test_sound_magician_audio_library`，契约 25。
- **左侧剧本文件右键上移/下移/删除**：`echo-normal.js` 的 `.en-file[data-script-file]` 绑定 `openEpisodeMenu`（上移/下移/删除 + 切换到此剧本 + 通用操作）；`moveEpisode`/`deleteEpisode` 对 `.rgpj` 调 `/api/rgpj/episodes`（写 `_moworkshop`/备份/移除 logfile 与扩展），对本地完整 `.emprojects` 调 `/api/project/episodes`；删除当前集会确认后自动打开相邻集。内核 `rgpj::reorder_episodes/delete_episode` 保留至少一集；`ordered_episodes` 让 `import_rgpj` 尊重 `_moworkshop`。回归 `test_editor_fixes.py::test_episode_script_menu`，契约 24。
- **完整多集 `.emprojects`**：打开 `.rgpj` 再保存时不再 `localSlot` 按集拆文件，而是生成单个 `projects/<工程名>.emprojects`，封套 `{format:"emprojects",version:1,episode,episodes,docs,doc}`（服务端从只读 `originPath` 补齐全部剧集，不覆盖原 `.rgpj`）。`core.js` 新增 `MW.S.localBundle`/`MW.currentEpisode()`；打开本地完整工程后切集走 `/api/project/load?name=&episode=`，不再依赖原 `.rgpj`；排序/删除走 `/api/project/episodes`。旧版单文档封套与 `projects/<名>/` 文件夹继续兼容。回归 `test_editor_fixes.py::test_complete_emprojects_bundle`，契约 23。
- **特效目标语法 `<特效:震屏=背景>`**：内核 `syntax.rs::re_fx_scoped` 解析 `<fx:shake=background>:strength=16,dur=24`（中文显示 `<特效:震屏=背景>:力度=16,时长=24`），内部转为 `fx` 的 `target=background`；`apply_fx` 将 `target` 归一存入 `scene.fx_params.target`；`stage.js` 把 `scene.shake` 拆成镜头/背景震动，仅背景模式通过 `frame.bgShake` + `bgCamera` 只偏移背景层；不加 `=背景` 保持原整屏震屏。`command-zh.js` 增 `fxTargets` 与 `forcedKind` 参数翻译；`rgl-editor.js` 增特效 Tab 链（`<fx:`→特效种类→整屏/只震背景→参数键→值→下一参数）。回归 Rust `fx_scoped_target_only_affects_background_flag`、`test_editor_fixes.py::test_fx_target_and_tab`、`test_command_zh.mjs`，契约 26。


### 2026-12-24 · 回声旧工程气泡/文字坐标同源（第四十三轮）

- **根因（一劳永逸的修法）**：旧 `stage.js` 用 `baselineOffset = height/2 + (fontBoundingBoxAscent - fontBoundingBoxDescent)/2`，既依赖 `fontSize*lineDistance`，又使用 Canvas 的 OS/2 win 度量；回声/SDL_ttf/FreeType 的行顶固定在 `mt_pos + i*fontSize*lineDistance`，基线 = 行顶 + FreeType ascender（`hhea` 的 ascent；`OS/2.fsSelection` bit7 置位时用 typo ascent），与 `line_distance` 无关。现统一走 `domain/font-metrics.js`（`MW.FontMetrics.parse/ascentPx/lineHeightPx`）：`ascentPx = ceil(ascent/upm*size - 1e-4)`，`lineHeightPx = ceil((ascent+descent)/upm*size - 1e-4)`；`stage.js` 的 `loadFontMetrics` 解析字体文件（默认 `frontend/skins/echo/fonts/SourceHanSansCN-Regular.otf` 与自定义字体 FontFace 同时加载），`baselineOffset(g,family,size)` 直接返回度量的 ascent（无效字体时才回退 Canvas），`bubbleFontHeight` 用 `(ascent+descent)`。
- **换行统一**：`domain/echo-text.js`（`MW.EchoText.lines`）实现回声语义：普通 Text 按字符数 `line_limit` 折行，`，。？！、` 避头（移到上一行），`<([《（【“` 避尾（移到下一行）；RichText 只按字符数（图标算 1）；含 `#` 或以 `^` 开头进入手动换行（只按换行符切，不再自动折行，保留末尾空行）；`line_limit=0` 不折。`layoutText` 的 `echoPlain`/`echoRich` 模式消费它；富文本标志由 `echoWrapModeOf(b)` 识别，`model.rs` 新增 `BubbleState.is_rich_text`（camelCase `isRichText`），`features/timeline/{bubbles,dialog,dispatch}.rs` 从几何写入。
- **DynamicBubble 对齐**：`stage.js` 的 `dynamicBubbleMetrics(g,b,img,textOverride)` 按回声：`mw=trunc(natW*scale)`、`mh=trunc(natH*scale)`，九宫刻度在缩放坐标里 `x1/y1/x2/y2`，文本撑开 `xlim=ceil(最大行宽)`、`ylim=(行数-1)*fs*ld + bubbleFontHeight`，`fit_axis='vertical'` 固定宽、`horizontal` 固定高；`drawDynamicNineSlice` 用缩放刻度对应的源坐标与扩展目标做 stretch/collage（拼贴按缩放源块裁剪）；`drawDynamicBubble` 裁剪到 `lay.W/H`；头文本在撑开后 `ht_pos > mt_end` 时按回声顺移，`dynamicHeaderMetrics` 计算位置。媒体预览 `echo-normal.js` 的 `bubbleTestTextHTML` 接受 `opts.geom/headerPos`，DynamicBubble 先经 `MW.Stage.dynamicSample` 生成布局、`bubbleSampleLines` 造样本文本，再在 `bindCanvas` 里 `paintDynamicSample` 画九宫底图；普通贴图按 `int(nat*scale)` 生成固定宽高 wrapper 并 `overflow:hidden` 裁剪文字，尺寸未知时加 `cv-unclipped`。
- **裁剪/头部/动画**：`drawBubble` 只有图片模式或 `shape==='none'` 且 `w/h>0` 时裁剪矩形（Echo 贴图表面/透明底语义），选择框在裁剪恢复后画；头部只画第一行 `plan.rows.slice(0,1)`，头部字体独立用 `h.font||''`（不继承气泡字体）；`effect='all'` 的整句完成帧 = `start + eFrames`（不再乘字数）；`showLinePreview` 画布放大到 `512×288`，CSS `.rgl-linepreview` 宽 `min(560px,92vw)`。
- **IPW/脚本顺序**：媒体预览几何优先用 `geom.w/geom.h` 作为原生尺寸（`ipw-geometry.js`）；DynamicBubble 不再画重复蓝色 `b0`，只保留 Echo 的洋红 `m0`；`index.html` 中 `domain/font-metrics.js`、`domain/echo-text.js` 必须在 `core.js`/`stage.js` 之前加载；`movie.html` 中两者也必须早于 `core.js`，同时保留 `<script src="js/domain/media-codec.js"></script><script src="js/core.js"></script>` 连续子串（契约要求）。
- **回归与产物**：新增 `tools/fixtures/ascent-test.ttf`（由随包思源黑体子集化并改成 hhea asc=0.88/desc=-0.12、win=1.104/0.308，模拟 MainFont）与 `tests/frontend/test_frontend_domain.mjs` 的度量/换行单测（19 passes）；新增 `tools/test_bubble_echo_parity.py`（8 项：基线 vs Canvas 参考、lineDistance 无关、媒体预览缩放/裁剪、标点/富文本/`^` 换行、右键预览尺寸与 `effect='all'`、贴图裁剪、DynamicBubble 几何与预览动态画布），已登记到 `cloud_branch.py`（`FILES` + `BINARY`）与 `cloud_regression.py` 的 `stage` 组；`test_stage_coordinates.py`/`test_free_workspace.py`/`test_movie.py` 的旧期望已按回声基线更新。契约 148 项。
- **尚未覆盖（记录不瞒）**：`crates/kernel/src/export.rs::dynamic_bubble_target_dims` 的 PR/XML 导出目标尺寸仍是近似换行/1.25 行高（不影响舞台/预览/在线渲染）；`^` 手动前缀经 `normalize_header_text` 后头文本不再带 `^` 的信息；RichText 行内 `[fs:N]` 的基线仍按行字号；`test_system_containers.py` 已上传但未列入云端 9 组矩阵，需本地或后续补入。

### 5.1 图层 / 槽位真值（Echo 基准）

- 默认 zorder：`BG2, BG1, Am3, Am2, Am1, AmS, Bb, BbS`（`crates/kernel/src/domain/layers.rs` `ECHO_DEFAULT_ZORDER`，`model.rs` 重导出）。`Config::default()`/`parse_doc`/`rgpj.rs`/server 保存读取都归一：空/缺失补回声默认，显式自定义顺序原样保留，不写空数组。
- `effective_zorder()`：有动态槽位时把缺失的 `Am4…Am10` 补在第一个动态槽位之前（降序）；`AmS` 未显式写编号时展开 `AmS1…AmS8`，否则只作 `AmS1` 别名；`BbS` 同理展开 `BbS1…BbS8`。
- 编译末尾 `timeline.rs::assign_scene_layers()` 给每个 `SpriteState`/`BubbleState` 写入 `layer`：
  - 动态立绘 `slot 0..9 → Am1…Am10`（上限 10；第 11 个 `E_CHAR_MAX`）；
  - 常驻立绘 `AmS1…AmS8`（第 9 个 `E_AMS_MAX`；同目标/同聊天窗替换保留原槽，`NA` 清空全部）；
  - 对话气泡 `Bb`；常驻气泡 `BbS1…BbS8`（第 9 个 `E_BBS_MAX`）。
- 前端 `MW.EchoOrder`：`spriteLayer/bubbleLayer` 优先内核 `layer`，旧数据按 `persistent/slot` 回退；`stagePhases(doc)` 严格按 `effective(doc)` 返回 `{key,index}`，缺层不画；`previewLayers` 对齐 Echo 角色预览（只认 `Am1`/`Bb`）。舞台/缩略图/出片/时间轴层轴共用；Premiere XML 按 `effective_zorder` 发轨（动态/常驻/常驻气泡逐槽位；背景仍单轨）。
- 普通模式是渲染与语义基准；专业/AVG/演出台/缩略图/出片只在其上叠加，不能各自维护图层顺序。

### 5.2 时间 / 方法 / 语音默认（已对齐 Echo，2026-12-17 起）

- 当前内核 `settings_default()`：`bg_method_default=replace=0`、`bg_dur_default=10`、`am_method_default=replace=0`、`am_dur_default=10`、`bb_method_default=replace=0`、`bb_dur_default=10`、`tx_method_default=all=0`、`tx_dur_default=5`、`speech_speed=220`、`asterisk_pause=20`、`secondary_alpha=60`、`secondary_brightness=100`、`inline_method_apply=both`、`method_protocol=none`、`formula=linear`；`auto_hold=0`。
- 最短台词时长 `2 * max(am_dur, bb_dur) + 1`；台词计时去标签/行首 `^`、保留空格、向下取整，星标时长 `ceil(star*fps)`；`w2w` 延迟 = `asterisk_pause/2`；次要角色默认透明度 60。
- 来源为回声工程（`meta.author == "回声工坊工程"`）时，角色表 `SpeechRate` 是配音偏移量，不作每分钟字数；真实录音时长 / 手填帧数优先。
- `export-echo.md` / 旧交接里“保持 `cross=18 / asterisk_pause=12 / secondary_alpha=58`”已过时，以本节代码与 `contract_review.py` 契约 8 为准。

### 5.3 透明导出与编辑器增强

- 透明格式（MOV / MP4+Alpha）默认 `bg=false`；`layers` 对象/数组覆盖；`stage.js` `activeLayers` 组级过滤，背景关闭时画布透明；不透明 MP4 默认全画。UI 在「导出 → 视频」显示层复选框，背景默认不勾。
- 专业画布（`stage-pro.js`）：坐标可视化（原稿锚点/实际边界/文字区域）、只读构图检查器（绝不改坐标/media）、智能吸附（Alt 临时关闭、排除整屏透明气泡）、多选/框选/组合变换、图层锁定（`localStorage: mw.stageLocks.v1.<工程路径或名>`，不写工程）、副屏窗口（Tauri 拒绝 `window.open` 时退 Document PiP；PiP 真桌面未人工实测）。覆盖层是 DOM（`#stageProOverlay`），不影响导出/校样像素。
- 交互/自由工作区：`workbench.js` 面板分栏/浮动/标签重排/布局存档（`layout.v2.*`），三视图（剧本对照/时间轴模式/完全预览）；原稿手动换行优先，图片/透明/常驻气泡和常驻立绘不自动避让；`CanvasFit.contain`/`heightAnchor` 实现“适配画布大小”。
- GPU：默认开启，首帧前内联脚本置 `html[data-gpu="1"]`；`mw.gpuMode` localStorage ↔ 偏好 `gpuMode`/`System.gpu_mode`；`gpu-mode.css` 提升合成层；WebGL `high-performance`；关闭只影响排障，不改数据/坐标/导出。

### 5.4 模块化架构分层（2026-12-18 起，2026-12-24 第44/45轮扩展）

- Rust：入口/控制器（`server` main/lib + `infra/http/*` 路由组 + `project_store/project_open/asset_serve/http_transport/perf_support/video_list/assistant_ops`、`cli`、`desktop`、`src-tauri`）→ 功能/门面（`kernel::{timeline,layout,perf,export,rgpj,importer,interactive,snippets,boardcast,echo_log,syntax,smart}` 及 `features/{timeline,perf,export,interactive,rgpj,boardcast,echo_log,syntax,snippets,importer}/*`；`server::{movie,dubbing,relink,package,workshop,characters,xlsx,smart,emproject_v3,preview,explorer,...}`）→ 领域（`domain/layers.rs`、`model/syntax/media/project/echo_log/formulas/richtext/rules/layout/motion`）→ 共享/门面（`error.rs`、`lib.rs`）。基础设施适配（`server/infra`、音频/语音/出片/打包/对话框、`rules-wasm`、`updater`）只被上层依赖。`rules.rs/richtext.rs/layout.rs/model.rs/media.rs/motion.rs/formulas.rs` 不拆（保 revision）。
- 前端：入口/控制器（`index.html`/`movie.html`/`main.js`/`core.js`/`stage.js`/`echo-normal.js`/`timeline.js`/`dialogs.js`/`rgl-editor.js`/`avg-studio.js`/`perf-stage.js` 等）→ 功能（`features/stage/*` 22 文件、`features/echo-normal/*` 9、`features/timeline/*` 17、`features/dialogs/*` 8、`features/editor/*` 4、`features/avg-studio/*` 13、`features/perf/*` 9、`features/library/*` 2、`features/composer/*` 1 及各模式模块）→ 领域（`domain/{media-codec,stage-math,canvas-fit,font-metrics,echo-text,command-languages,sound-magic,sound-syntax,show-syntax}`、`echo-order.js`、`frame-layout.js`、`scene-engine.js`、`command-zh.js`、`film-color.js`、`optics.js`、`cine.js`、`voices.js`）→ 基础设施（`infra/http.js`、`kernel-rules.js`、`native-chrome.js`、`preferences.js`、`skin.js`、`updater.js`、`gpu-mode.js`、`lens-pixels.js`、`movie.js`）→ 共享（`shared/utils.js` + core 的 `MW.$`/`esc`/事件/`MW.S`/`MW.api`）。依赖方向：入口 → 功能 → 领域；功能间通过 `MW.*` 公开对象/事件协作，feature 模块由控制器注入 `ctx`，不反向读控制器闭包。
- 已知允许例外：`render.rs` 查 ffmpeg/构造命令；`smart.rs` 依赖 project/rgpj；`core.js` 同时是共享层与文档控制器；`stage.js`/`composer.js`/`echo-normal.js` 调用其他公开功能对象；`echo-order.js` 与 `domain/layers.rs` 两套实现由契约/回归约束。详见 [docs/architecture.md](../../docs/architecture.md) §7 与 `docs/modules/refactor-module-map.md`。

### 5.5 2026-12-19 验收分层

- 离线体验版：合成 460 行，第 201 行 Tab、中文/原文、撤销/重做、选区和滚动、只读快照与查找重挂。服务配套前端与 Edge 定向验证；三套皮肤各有截图及离线夹具记录，不等同 Tauri 全量。证据：`交接文档/验收记录-20261219-剧本交互/`。
- 工作树独立检查：WASM 源码指纹与七种曲线、前端纯逻辑 8 组、契约 50 项、皮肤严格检查。未连接原生服务时 `native/WASM parity 0` 代表没有做原生对照，不是全部通过。旧 run `50376412632` 的 editor 在检出代码阶段失败，且早于本次交互改动，不能当最新验收。
- 允许联网后：新提交核对原始 blob 与修改白名单；同一 SHA 重建原生、WASM 和桌面，再跑完整 Windows 工作流。确认 12 项作业、9 组报告、72 组默认像素基线 `443c1b3e…`、真实 PNG/MP4 与字体边界；不要降低阈值。仅同步验签且匹配 run 与 SHA 的产物，交付至新目录，旧包可回退。
- 已完成（2026-12-19）：头提交 `871d00b9` 的 run `50420519626` 12/12 作业通过，PR #5 合并进 `tauri2`（`02e70f38…`）；成品在 `bin/摸工坊-指令归一化-20261219/`，后续改动从这个合并提交起算。

### 5.6 历史门禁（2026-12-18，仅供溯源）

| 门禁/套件 | 最新基线 |
|---|---|
| `tools/check.py --no-clippy --no-tests` | 皮肤/ CSS 契约通过；`contract_review.py` **50 passed**；`test_release_paths.py` 通过；模板/翻转/坐标/WASM 规则通过；前端纯领域 **6 passes**；JS 语法 **62 个脚本** |
| Rust | 最近记录：kernel **167** + server **15**（`cargo test --workspace --lib`）；`snippets_context` **7**；clippy `-D warnings` clean |
| 图层/编辑器浏览器 | `test_echo_layer_order.py` **6 PASS**；`test_editor_enhancements.py` **3 PASS**（MP4 黑白蒙版逐槽位）；`test_editor_ux.py` **3 PASS**；`test_editor_fixes.py` **6 PASS**（AVG/素材箱/裁切/超级键）；`test_editor_round8.py` **5 组 PASS**（卡片/定位/层级轨道/拖入裁剪/跟随系统）；`test_stage_coordinates.py` DPR 1/1.25/2；其余舞台/坐标/工作区/富文本/演出台全过 |
| 无头/出片 | `test_headless.py` **31 tools / 98 responses / 99 requests** + 确定性 transcript；`test_movie.py` 含 MP4 黑白蒙版图层/逐槽位过滤；`test_smart/relink/dubbing/rgpj_copy` 通过 |
| Parity | 矩阵 `ok 159 / exception 50 / missing 0 / needs_test 0`（`--strict`）；`run_cases.py` 26/26；`run_keyframes.py` 25/25（阈值 0.5%）；fuzz 台账持续积累（12-16 用户修订验收口径为“CI + 持久化机制”，不再阻塞“复刻完整”判定） |

### 5.7 2026-12-24 第44轮模块化基线（当前计数）

| 项 | 第44轮基线（2026-12-24） |
|---|---|
| 前端控制器 → 模块 | `stage.js` 5049→2558 + `features/stage/` 17 个新模块（目录共 21，含既有 `background-painters/bubble-geometry/gif-frames/interactive-preview`）；`echo-normal.js` 5476→2824 + `features/echo-normal/` 6（目录 9）；`timeline.js` 3623→1908 + `features/timeline/` 13（目录 17）；`dialogs.js` 2845→1412 + `features/dialogs/` 8；`rgl-editor.js` 1789→954 + `features/editor/` 3（目录 4）；`avg-studio.js` 1771→1054 + `features/avg-studio/` 13；`perf-stage.js` 1500→897 + `features/perf/` 7（目录 9） |
| Rust 门面 → 子模块 | `export.rs` 58 行/10；`interactive.rs` 88/7；`timeline.rs` 615/12；`rgpj.rs` 181/8；`boardcast.rs` 230/8；`echo_log.rs` 47/8；`syntax.rs` 50/7；`snippets.rs` 40/4；`importer.rs` 25/5；`perf.rs` 58 + `features/perf/{catalog_build(13子文件),show(4),apply(3),catalog,builtin_items,parse,mark,render,tests}`；`server/lib.rs` 1046 行 + `project_store/project_open/asset_serve/http_transport/perf_support/video_list/assistant_ops.rs` |
| 不拆的 revision 文件 | `rules.rs`、`richtext.rs`、`layout.rs`、`model.rs`、`media.rs`、`motion.rs`、`formulas.rs`（改它们必须重建 WASM） |
| 静态门禁 | JS 语法 **165** 脚本；契约 **148**；前端纯领域 **19** passes；皮肤/CSS 同前 |
| Rust 测试 | kernel **214** + `snippets_context` **7** + server **40**；clippy `-D warnings` clean |
| 云端 | run `51427436341`，分支 `codex/daybreak-20261223-201038-d9d9623`，提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`，**12/12 作业通过**；上一轮为 `b96babf7…` / run `51395399639` |

### 5.8 2026-12-24 第45轮 UI/交互增量（云端 run 51436141387 12/12，PR #33）

- **素材库精简（`features/library/material-panels.js`，由 `panels.js` 注入 ctx 调用 `createMaterialPanels`）**：页签顺序固定为 当前图层使用预览(`layers`) → 角色立绘(`cast`) → 场景(`scene`) → 音频素材(`audio`) → 视频(`video`) → 特效箱子(`style`)；角色总立绘为折叠树（`.cast-tree` + `.cast-toggle`）+ 展开后的头像网格（`.cast-vars`）；音频直出「背景音乐 / 音效」两组（无 `audio-root` 二级标题）；特效箱子含风格、气泡样式、镜头与天气、常驻演出特效；素材库内原「快速插入」「对话框设计」入口已移除（检查器 `#inspBody` 的对话框设计按钮未受影响）。
- **演出台预览精简**：预览区不再渲染 `.stage-hud`、`#stageHint`、`.stage-grain`、`.stage-corner`（旧 CSS 选择器仍在 `stage.css`，不代表有 DOM）。
- **容器时间轴 AE 化**：图层行 `.cm-expand` 展开出 `.cm-prop-row`（变换 位置X/位置Y/缩放%/旋转°/不透明度% + 数值参数/已挂载效果/调整图层参数）；`.cm-stopwatch` 开关逐属性轨道；轨道存 `layer.extra.animTracks`（`x/y/s/r/o`、`params[key]`，键 `{t,v,e,kid}`），不写该字段时完全沿用旧 `layer.keys` 行为；`encode/decode` 往返保留旧 `keys` 与 `animTracks`；点轨道关键帧点跳帧；`PropTracks` 存在任意轨道时关闭批量采样快路径；开小时钟从旧联合关键帧/当前值播种，关小时钟删除独立轨道并把当前值冻结回 `keys`/`p`；单轨上限 4096 键。
- **调整图层**：`type='效果'`、`fx='adjust.layer'`、`target=0`；`scene-engine.js::effect()` 对绘制顺序中位于其下方的已合成画面统一应用 `hue`(色相° -180..180)、`saturation`(饱和度% 0..400)、`exposure`(曝光EV -4..4)、`contrast`(对比度% 0..300)、`blur`(模糊px 0..80)、`glow`(发光px 0..100)，不改工程镜头/滤镜/常驻状态；检查器与时间轴共用 `SceneEngine.adjustFields`。
- **容器设置内置模板条**：`#cmRack` 顶部 `.cr-template-card` 来自 `templatesHTML()` 的 `templates()` 中 `builtIn` 项（最多 12 张），按钮 `data-cm="rackTplOpen:<id>"` 经 `useTemplate` 载入当前草稿（`composer.js::replace` 记录撤销）。
- **回归与计数**：`tools/test_round45_ui_ae.py` 已登记 `tools/cloud_branch.py` `FILES` 与 `tools/cloud_regression.py` 的 `editor` 组；JS 文件 **168**（+3 feature 模块）；CSS 58 未变。

---

## 6. 常见故障与避坑表

| 现象 | 根因 | 处理 / 验证 |
|---|---|---|
| 启动报“本地服务与浏览器规则包不一致 / Rust 规则内核版本不匹配 / 离线出片规则包与本地服务不一致” | 改了共享 Rust 没重建 WASM，或 WASM 与服务端/离线快照不是同一构建 | 重建 WASM（§4.3）；用同源重建的 server/桌面宿主；`node tools/test_kernel_rules.mjs`、`contract_review.py`；检查 `MW_TEST_SERVER` 与 `frontend/` 是否混用旧版 |
| Cargo/链接失败：中文路径、`dlltool`、Tauri 本地编译失败 | GNU ld 不支持中文 target；缺 MinGW `dlltool`；Tauri 需 MSVC 完整工具链 | 设 ASCII `CARGO_TARGET_DIR`；PATH 加 `C:/mingw64/mingw64/bin`；Tauri 走云端 MSVC，不在本机硬编 |
| 浏览器测试连到旧行为/找不到 server/KeyError | 测试脚本默认经 `release_paths` 选最新 `bin/摸工坊-*`，当前改动可能还没发布；少数脚本只读 `MW_TEST_SERVER` | 每次 `export MW_TEST_SERVER=.../最新或刚构建/moworkshop-server.exe`、`MW_TEST_FRONTEND`；先 `check.py --build-server` 或下载最新成品；`test_richtext` 另设 `MW_TEST_OUT` |
| `skin_lint`/CSS 报错、换肤失效 | 样式未放进 `@layer`、structure 出现视觉字面量、components 写死颜色、`<link data-skin>` 顺序错、新皮肤未登记 | 按 §3.4 修正；跑 `skin_registry.py --check`、`skin_lint.py --strict --warn-as-error`；跑 `ui_audit/ui_a11y` |
| 云端构建上传缺文件 / 失败 / 混入私人内容 | 新文件不在 `cloud_branch.py` 白名单；缺少 GitHub 凭据；网络拒 push；误加私人目录 | 只改白名单必需路径；`cloud_branch.py --list` 预检；用 `--publish` 新分支（补传用 `--only`）；不读/不传交接文档/工程/参考图；必要时 REST→GraphQL API |
| 云端 Tauri 失败：`--locked` 锁文件不一致 / API 编译错误 / 中文输出 charmap | 依赖变化未同步 `src-tauri/Cargo.lock`；Tauri API 用法错误；Windows 控制台非 UTF-8 | 在 Windows MSVC/云端刷新锁文件后恢复 `--locked`；查 docs.rs 正确 API（`app.dialog().file().set_title(...).blocking_pick_files()`）；脚本设置 UTF-8 reconfigure |
| 云端成品与工作树前端不一致 | 云端按上传的分支内容构建；未上传的本地改动不在产物里；WASM 由云端重编 | 对照 `cloud_branch.py` 清单；下载后逐文件比对（CRLF 归一），仅 `moworkshop-rules.wasm` 可差异；记录 zip SHA-256/文件数/run；用成品再跑回归 |
| 层序不对 / 常驻气泡盖住台词 / 第 4–10 角色不显示 / XML 轨错 | 旧服务未写 `layer`；旧前端缓存；`config.zorder` 空/缺层；仍信“最多 3 角色”旧文档 | 更新服务端/前端；`EchoOrder.ensure`；检查 `segment.scene.*.layer`；跑 `test_echo_layer_order.py`、`test_editor_enhancements.py`、`test_kernel_rules.mjs`、`contract_review.py` |
| 字体不对/重影/描边不一致/关键帧改动丢失 | 内核丢 `fontfile`；前端各自用固定字体；内联 style 引号截断；卡片/预览用旧画笔；Rust 返回新对象破坏引用 | 确认 `BubbleState.font`/`HeaderSlot.font`、`MW.Stage.fontFamily`、统一富文本画笔、`rules.rs textStyle/richText`、`kernel-rules.js apply` 保留对象身份；跑 `test_bubble_font.mjs`、`test_kernel_rules.mjs`、`test_richtext_rules_ui.py`、`test_scene_ui.py` |
| 常驻气泡/立绘漂移、文字自动缩小、鼠标坐标错位 | 自动避让作用于 persistent；按名字/地点改坐标；文本偏移被夹紧/按底图缩字；旧缓存缩放 | 保持 §3.8；检查 `frame-layout.js`/`stage.js`；跑 `test_coordinate_contract.mjs`、`contract_review.py`、`test_stage_coordinates.py`、`test_free_workspace.py` |
| 表情格子全是同一张无面立绘/缺嘴 | 差分差异在 Sprite 的 `eyepath`/`mouthpath`，不在 `summary.mediaAssets` | `char-stage.js faceOf()` 解析 `doc.media`，叠加 body+eye+mouth（通配符首帧）；用真实工程复验 |
| 离线出片失败/黑白蒙版背景全白/残留临时文件 | 缺 ffmpeg/Edge；输出盘不支持硬链接；`movie.html` 脚本不全/无 WASM 权限；透明/蒙版 `layers` 默认未传；素材 >256MiB 音频不解码；中途退出/清理竞态 | 设置 `MW_FFMPEG`/`MW_BROWSER`；输出用 NTFS 新目录；保持 `movie.html` 脚本顺序与本地 WASM 权限；蒙版/透明导出默认 `layers.bg=false`（界面无 MOV 选项，`format=matte` 输出黑白 MP4）；跑 `test_movie.py`、`test_editor_enhancements.py`、`test_headless.py`；失败重试前看日志 |
| 写回/保存误伤用户工程 | 直接对真实 `.rgpj` 测试；未备份；同名覆盖 | 只用临时副本；写回显式 `/api/rgpj/save` + `createOnly` + 备份；`relink --copy`；跑 `test_rgpj_copy.py`、`test_headless.py` |
| 测试偶发失败（`test_scene_ui`/无头浏览器/审计单页） | 旧桌面实例占 18786；无头浏览器启动/节流/缓存锁；清理等待过短；个别页面并发偶发 | 关闭旧版；重试一次；`MW_TEST_OUT` 指向临时目录；`ui_live.mjs` 做真实时间；单页偶发用 `--only problems` 复跑；不要据此改产品代码 |
| Parity golden `media_posgrid.echo.json` 出现内存地址差异 | Echo oracle 会重生成 Python 对象地址，非确定性噪声 | 不提交该噪声；运行后恢复原文件（仅恢复确认是生成噪声的该文件，别用整仓 checkout）；`run_cases.py` 看其他用例差异 |
| 文档说法自相矛盾 / 照旧文档改错 | 根 `README.md`、`docs/STATUS.md`、部分 `docs/modules/export-echo.md`、`tools/README.md`、旧 12-18 交接已被后续轮次覆盖 | 以本技能 §0 口径与最新代码为准；已知冲突见 `references/history-and-decisions.md` 与 `references/troubleshooting.md` |
| 气泡/文字上下飘、换行位置与回声旧工程不一致 | 仍用 Canvas `fontBoundingBoxAscent/Descent` 算基线（受 lineDistance 影响）；字体文件未解析 hhea/typo；普通 Text 按像素宽或未做标点避头尾；`^` 未进入手动换行 | 确认 `MW.FontMetrics` 已解析当前字体（`stage.js _metricsByFamily`）、`baselineOffset(g,family,size)` 返回 ascent、`layoutText` 走 `MW.EchoText.lines`、`isRichText` 已编译；跑 `node tests/frontend/test_frontend_domain.mjs`、`py -3 -B tools/test_bubble_echo_parity.py`、`test_stage_coordinates.py` |
| DynamicBubble 旧工程在摸工坊里底图/文字错位、头文本不见或被裁掉 | 仍按未缩放的九宫/旧 `xlim/ylim` 或 CSS 缩放；未按 `fit_axis` 固定轴；没裁剪到扩展后表面；头文本未随 `ht_pos>mt_end` 顺移 | 核对 `dynamicBubbleMetrics`/`drawDynamicBubble`、媒体预览 `dynamicSample`/`paintDynamicSample`；确认 `geom.mtEnd` 存在且图片来自 `compositeTools`；跑 `test_bubble_echo_parity.py` |
| 右键整句预览字被截/框太小，或逐字效果预览停在半句 | `.rgl-linepreview` 仍是旧宽度、画布 256×144；`effect='all'` 完成帧仍按字数×step 算 | 保持 `width:min(560px,92vw)`、`canvas 512×288`、`bubbleFullFrame` 的 `all → start+eFrames`；跑 `test_bubble_echo_parity.py` |
| 启动报 `MW.FontMetrics`/`MW.EchoText` undefined 或字体度量时序早于加载 | 新领域脚本被放到 `core.js`/`stage.js` 之后，或 `movie.html` 子集漏脚本 | `index.html`：`domain/font-metrics.js`、`domain/echo-text.js` 紧跟 `infra/http.js` 之后、`core.js` 之前；`movie.html`：同样在 `core.js` 前且保持 `media-codec.js` 与 `core.js` 相邻；跑 `contract_review.py` |
| 拆模块后页面报 `MW.Features.<Area>.createX is not a function` / `undefined` | 新 feature 脚本没放进 `frontend/index.html`（控制器之前），或 `movie.html` 漏了出片用到的 `features/stage/*.js`；或脚本有语法错误/加载顺序晚于控制器 | 按依赖顺序把 feature `<script>` 插到控制器前（`index.html` 与 `movie.html` 都要查）；`node --check` 新文件；确认工厂名与 `MW.Features.<Area>` 一致；跑 `contract_review.py` 与对应浏览器回归 |
| 拆分后 `contract_review.py` 报某断言找不到字符串 | 新增/改名的控制器或 Rust 门面没把 `features/<area>/` 配进 `_BUNDLES`；或字符串被移进未覆盖的目录/改了名字 | 在 `tools/contract_review.py` `_BUNDLES` 增加 `"<controller>" : "<features dir>"`（Rust `"<facade.rs>": "<features dir>"`，`server/lib.rs` 映射 `crates/server/src`）；确认断言目标字符串仍在合并源码里；跑 `contract_review.py` 148 项 |
| 云端构建/回归缺新拆模块或新测试 | `cloud_branch.py` 只自动收 `crates/*/src/**`、`frontend/{js,css,skins}/**`，新测试/夹具/二进制仍需显式进 `FILES`/`BINARY`；新测试没进 `cloud_regression.py` 分组或 workflow | `py -3 -B tools/cloud_branch.py --list` 核对；新测试加入 `FILES`，二进制加 `BINARY`，测试组加入 `cloud_regression.py` 与需要时 `codex-windows.yml`；别把私人目录带入 |
| Rust 拆门面后 clippy/编译报私有项不可见或未使用导入 | 子模块需要的辅助仍是私有 `fn`/常量；`pub use` 漏导出导致旧路径断裂；`super::*` 与门面 `use` 冲突 | 把共享辅助改 `pub(crate)`/`pub(super)` 并在门面 `pub use` 旧公共名；子模块 `use super::*` 或显式 `use super::xxx`；跑 `cargo clippy --workspace --all-targets -- -D warnings` + `cargo test --workspace --lib` |
| 拆了 `rules/richtext/layout/model/media/motion/formulas.rs` 后 WASM revision 对不上/启动拒绝对 | 这 7 个文件直接参与 `rules::revision()` 哈希，拆分或移动代码会导致 revision 变化或漏算新文件 | **不要拆这 7 个文件**；必须在原文件改；改完 `py -3 -B tools/build_rules.py` → `node tools/test_kernel_rules.mjs`，并用同源重建的 server/桌面 |
| 素材库页签/入口对不上：找不到“快速插入”“对话框设计”，或音频页出现重复二级标题 | 第45轮已精简素材库；`material-panels.js` 按页签渲染 `cast/scene/audio/style/layers`，`panels.js` 负责注入 ctx；测试断言页签顺序、角色折叠树、音频直出 bgm/sfx、特效箱子含 `style-quick`/`style-perf` | 确认 `index.html` 中 `features/library/material-panels.js` 在 `panels.js` 前；`_BUNDLES` 含 `panels.js`→`features/library`；核对 `panels.js::materialPanels`；跑 `py -3 -B tools/test_round45_ui_ae.py` |
| 容器时间轴展开没有属性行、小时钟不写轨道，或旧模板关键帧动画丢失 | `features/composer/timeline-props.js` 未在 `composer.js` 前加载；或 `features/stage/scene-prop-tracks.js` 未在 `scene-engine.js` 前加载/`movie.html` 漏载；轨道数据在 `layer.extra.animTracks`，没有该字段时应回退旧 `keys`；`encode/decode` 不得丢旧 `keys` | 查 `index.html`/`movie.html` 脚本顺序与 `_BUNDLES`（`composer.js`→`features/composer`）；确认 `PropTracks.hasAny/apply` 与 `timeline-props.propsFor/seed/freeze`；跑 `test_round45_ui_ae.py`、`test_scene_ui.py`、`test_scene_roundtrip.mjs` |
| 调整图层不生效、影响错层，或导出后效果不一致 | `adjust.layer` 必须在 `scene-engine.js::effect()` 里按绘制位置作用于下方已合成画面；参数默认 0/100/0/100/0/0，`target=0`；若图层顺序不对会看起来无效 | 核对 `type='效果',fx='adjust.layer',target=0` 与 `p` 六参数、图层顺序；跑 `test_round45_ui_ae.py`；导出与预览共用 `scene-engine.js`，检查 `movie.html` 是否加载 `scene-prop-tracks.js` |
| 容器设置没有内置模板卡片 / 点击不载入模板 | `rackTplOpen` 卡片只渲染 `templates()` 中 `builtIn` 项（最多 12，测试要求至少 8）；`useTemplate` 由 `composer.js` 注入；catalog 未加载或没有内置模板时为空 | 看 `#cmRack .cr-template-card`/`data-cm="rackTplOpen:*"`、`containers.js::templatesHTML`、`composer.js` 的 `useTemplate`；跑 `test_round45_ui_ae.py` |
| 演出台仍看到 HUD/操作提示/角标/颗粒 | 测试指向了旧前端/旧服务或浏览器缓存；工作树 `frontend/index.html` 已不再包含 `.stage-hud/#stageHint/.stage-grain/.stage-corner`（CSS 旧选择器残留不算 DOM） | 设置 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前工作树或新成品；强刷缓存；跑 `test_round45_ui_ae.py` |

更完整的故障树（含历史真实事故、命令与证据路径）见 [references/troubleshooting.md](references/troubleshooting.md)。

---

## 7. 参考文件索引

| 文件 | 什么时候读 |
|---|---|
| [references/architecture-and-files.md](references/architecture-and-files.md) | 需要定位分层/目录、第44轮拆分与第45轮新增模块映射、门面/factory 约定、数据流、HTML 脚本顺序、共享真值映射、新增文件放哪里时 |
| [references/domain-rules-and-invariants.md](references/domain-rules-and-invariants.md) | 改剧本语法/槽位/计时/富文本/媒体/聊天气泡/导出/透明图层/演出系统/素材库/逐属性关键帧/调整图层前，查完整语义与限制 |
| [references/development-testing-release.md](references/development-testing-release.md) | 选择测试矩阵、配置 Windows/Playwright 环境、跑 parity、走云端 Windows 构建与成品核验时 |
| [references/history-and-decisions.md](references/history-and-decisions.md) | 查 2026-12-07→12-24 各阶段做了什么、为什么、谁取代了谁、当前成品与遗留边界 |
| [references/handoff-index.md](references/handoff-index.md) | 需要跳回原始交接/验收文档时（全部 `.md`/`.txt` 索引：日期、主题、状态/要点） |
| [references/troubleshooting.md](references/troubleshooting.md) | 遇到启动失败/测试红灯/云端构建/出片/层序/坐标/字体等具体故障时逐项排查 |

**仓库主文档（相对本技能目录）：**
- [docs/README.md](../../docs/README.md)：文档总入口与运行/测试入口
- [docs/FILE_MAP.md](../../docs/FILE_MAP.md)：逐文件维护地图（第44轮后需按新拆分文件更新；旧口径 454 文件含本技能包）
- [docs/architecture.md](../../docs/architecture.md)：分层、依赖规则、数据流、关键不变量
- [docs/testing.md](../../docs/testing.md)：测试地图、环境变量、Windows 坑
- [docs/维修手册.md](../../docs/维修手册.md)：若已落地，按场景的维修/排障操作手册
- [docs/modules/](../../docs/modules/)：能力模块文档；含 `docs/modules/refactor-module-map.md`（第44轮控制器↔feature/门面映射）
- [docs/API.md](../../docs/API.md)：HTTP/CLI/MCP 参考（工具数以实际 `tools` 输出为准）
- [docs/云端流程.md](../../docs/云端流程.md)：云端截图/构建/下载
- [docs/parity-matrix.md](../../docs/parity-matrix.md)、[docs/parity-exceptions.md](../../docs/parity-exceptions.md)、[docs/parity-semantic-audit.md](../../docs/parity-semantic-audit.md)
- [交接文档/交接文档-20261224-第四十四轮-前端与内核模块化重构.md](../../交接文档/交接文档-20261224-第四十四轮-前端与内核模块化重构.md)：上一完整基线（第44轮控制器/门面拆分、模块化硬规则、云端 run `51427436341`；交接正文待补）
- 第四十五轮交接：`交接文档/交接文档-20261224-第四十五轮-素材库精简与AE容器时间轴改造.md`（已落盘）；本轮增量与 `references/domain-rules-and-invariants.md` 第45轮、`references/history-and-decisions.md` 第45轮一致
- [交接文档/交接文档-20261224-第四十三轮-气泡文字坐标与字体度量统一与云端回归.md](../../交接文档/交接文档-20261224-第四十三轮-气泡文字坐标与字体度量统一与云端回归.md)：上一轮基线（气泡/文字坐标、DynamicBubble、右键预览、云 run `51395399639`）

> 技能镜像到 `C:\Users\12290\.agents\skills\moworkshop-maintenance\` 后，上述仓库相对链接在用户目录下不会解析；需要查仓库文件时以仓库内 `skills/moworkshop-maintenance/` 副本或绝对路径为准。

## Spine 动态立绘（第三十二轮）

普通模式的媒体立绘入口由 `frontend/js/echo-normal.js` 绑定，窗口在 `frontend/js/spine-studio.js`。对话、演出台及离线出片共用 `frontend/js/spine-portrait.js`。保留 `Animation`、`Sprite`、角色表和 `portraits` 的原有关系。新增差分按角色名和剧本帧连续采样，避免按对白重置时间。媒体局部重绘也要重新绑定动态画布。拷贝 `mwspine_*.png` 时保留文件名标记和 `mwSp` 私有块，切勿二次压图。回归见 `tools/test_spine.py`。分发前核对 `frontend/assets/Spine-LICENSE.txt` 并保留上游授权声明。不要提交本地参考立绘。


### Spine 版本与图层兼容（第三十三轮）

- 文件头和版本接口适配集中在 `frontend/js/spine-runtimes.js`。3.7 / 3.8 走兼容版，4.0 至 4.3 分版本加载本地运行库。新增版本时同步更新版本清单、来源、校验、许可和离线页验证。不可只改素材版本号。
- `frontend/js/spine-portrait.js` 统一解析、配对、组合皮肤、动画后覆盖附件、角色时钟和物理采样。保留版本 1 的取景，版本 2 保存取景。4.3 的附件键用 `placeholder`，不要直接读 `entry.name`。附件名、皮肤和图层原名保留，避免用作 CSS 选择器。重名贴图优先相对路径，资源有歧义时允许用户选择。
- 两项回归 `tools/test_spine.py`、`tools/test_spine_compat.py` 的配置见 `docs/testing.md`。本地用户样本和临时下载不要放进云端清单。


## 第三十四轮 · 演出与独立编排

维护 `edit-workspace.js`、`composer.js`、`show-recipes.js` 和 `show-hub.js` 时，保留两份来源各自的撤销、选行、播放位置、草稿及保存重开能力。勿恢复演出台退出自动回写。重定位也要覆盖非活动来源。修改后跑 `tools/test_round34.py`，全量由云端执行。


## 第四十六轮（2026-12-24）· 互动立绘归一化 / 退场全局预设 / Tab 固定尺寸

- 互动 natural 座位立绘：内核 `features/interactive/{seats,turn}.rs` 统一把座位 `x/y` 设为 `460/1460,1080` 且 `anchor='interactive-bottom'`；前端 `features/stage/portrait-normalize.js`（`MW.Features.Stage.PortraitNorm`，在 `frame-layout.js` 前加载）按透明边界裁剪、底部中心归一化到 `1000×scale×interactive_scale`；绘制见 `frame-layout.js` 的 `box/motion/ivState` 与 `features/stage/sprite-renderer.js`。媒体参数 `interactive_dx/interactive_dy/interactive_scale` 由 `features/echo-normal/props-form.js::interactiveRows` 编辑并写回 `doc.media`；剧本显式摆放/保留原位的 natural 立绘不受影响。
- 互动退场预设：`<设置:默认互动退场>:<方法=帧数>`（`interactive_exit_method_default`）与 `<设置:默认立绘切换>:` 同构，默认 `slidefade`；单次覆盖用互动指令 `exit=`/`exit_method=`/`exit_effect=`/`退场效果=`，`default`/`空` 清除覆盖自动回退全局预设；支持 `fade/slide/slidefade/replace`；前端 `ivState` 按 `interactive.weaken` 的 `exit:<mode>` 播放，`replace` 内核直接跳过退场帧。修改时同步 `config/directive/seats/state`、`features/timeline/params.rs`、`frame-layout.js`、`command-zh/docs/languages`、`rgl-completion/context`。
- Tab 补全提示框：`rgl-editor.css` 固定 `.rgl-popup:not(.rgl-ctx)` 360×360、`.rgl-doc` 104px 可滚、`.rgl-list` 内部滚；`rgl-editor.js` 保留无文档占位并先测高再定位，切换选项不抖动。回归见 `tools/test_round46_ui_interactive.py`（云端 `editor` 组）。

## 第四十七轮（2026-12-24）· 演出台 AE 化重构

- **纯前端增量**：不改 Rust/共享规则 7 文件、不重建 WASM。`frontend/js/features/composer/` 新增 4 个模块并保持加载顺序：`scrub-number.js`（`MW.Features.Composer.ScrubNumber`：拖动步长/Shift 10×/Alt·Ctrl 0.1×/四则算式/scrub 事件）、`comp-tabs.js`（`createCompTabs`：常驻首页标签 + 图层标签/关闭/播放头）、`rack-hall.js`（`RackHall`：系统模板线框与 `templateCardHTML`）、`ae-panels.js`（`AePanels`：特效堆栈卡片、参数码表、动作预设 `motionPresets/motionKeys`）；全部在 `index.html` 的 `containers.js`/`composer.js` 前加载，`timeline-props.js` 仍在 `composer.js` 前；`movie.html` 不加载这些编辑器模块。
- **数据兼容**：`scene-engine.js::framePlan` 仅在存在 `layer.extra.solo` 时做独奏过滤（保留独奏层/子层/指向它的局部效果）；逐属性轨道复用 `layer.extra.animTracks`（参数轨在 `.params[key]`）；调整图层仍 `type='效果'`、`fx='adjust.layer'`、`target=0`；预设写 `layer.keys`；旧 `<compose>` 无这些 optional 字段时行为不变、编解码原样往返。
- **首页模板大厅（`containers.js`）**：`#crGrid` 分 `.cr-sec-entity` / `.cr-sec-sys` / `.cr-sec-tpl`；模板卡片 `.cr-sys-template` + `.cr-wire-*`，点击 `sysTemplate:<panelId>` 添加/定位系统容器；保留旧 `.cr-card`、`.cr-template-card`、`rackTplOpen` 与筛选/增量节点复用；`.cr-status` 已上场/候场/已启用徽标；系统数值字段 `type=text data-scrub`，`scrubpreview` 只更新 `l.p`/`updateSys`（不重建输入框），长说明收进 `.cr-tpl-help` 的 `title`；详情栏默认宽 360。悬停微动画在组件层 CSS（400ms 延迟）。
- **AE 工作室（`composer.js`）**：顶部 `#cmTabsBar`（2 层工作流，`openCompTab/activateComp/switchComp`）；左侧角色树 + 动作预设；中间 `#cmViewport/#cmStage` 支持滚轮 50–400% 缩放、空格/中键平移、8 向 `.cm-h-*` + `#cmAnchor` + `#cmMotionPath`；右侧 `AePanels.effectCardHTML` 特效堆栈卡片（主参数保持 `data-param` 兼容，其它 `data-fx-param`，参数码表 `fxAnim` 走 `PropTracks.seed/freeze`，保留旧 `animate:<key>` 兼容按钮，卡片拖拽/↑↓ 重排）；时间轴图层行（独奏/锁定/显隐/类型色标/双击改名/混合/父级/调整图层）、属性值 `data-scrub` 拖拽单撤销（`bindScrub` 的 `scrubActive/skipNextRemember`）、关键帧右键缓动菜单、P/S/R/T 展开定位、J/Shift+J 跳关键帧（旧 keys 与逐属性轨并集）。
- **回归与排障**：新增 `tools/test_round47_stage_ae.py`（云端 `editor` 组与 `cloud_branch.py` `FILES`）；静态 `contract_review.py` 148 passed、`check.py --no-clippy --no-tests` 通过（JS 173、features 90）。故障速查见 `docs/维修手册.md` 第 47 轮行与 `docs/modules/frontend-stage.md` 第 47 轮节。
