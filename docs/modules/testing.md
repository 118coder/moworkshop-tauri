# 模块：测试与验证（modules/testing）

> 总览、环境变量、Windows 本机坑与完整工具表见 [../testing.md](../testing.md)。本文按业务能力列出验证入口，方便改某模块时快速选测试。

## 分层测试策略

| 层 | 形式 | 位置/命令 | 特点 |
|---|---|---|---|
| 领域纯规则（Rust） | `#[cfg(test)]` 单测 + 少量集成测试 | 各 `crates/kernel/src/*.rs`、`features/timeline/tests.rs`、`crates/server/src/*.rs`、`crates/kernel/tests/*.rs` | 快、离线；`cargo test -p moworkshop-kernel --lib` / `cargo test --workspace --lib` |
| 共享浏览器规则 | Node + WASM 测试 | `tools/test_kernel_rules.mjs`、`test_coordinate_contract.mjs`、`test_scene_roundtrip.mjs`、`test_scene_flip.mjs` | 纯 Node；需要先 `py -3 tools/build_rules.py` 且 revision 一致 |
| 前端纯领域 | Node vm 测试 | `tests/frontend/test_frontend_domain.mjs`（19 例：Shared / MediaCodec / CanvasFit / StageDomain / FontMetrics / EchoText 等） | 纯 Node、不依赖 DOM/服务/WASM；`tools/check.py` 与 `codex-windows.yml`（语义契约/图层顺序前）运行 |
| 契约门禁（静态） | 语义/样式契约断言 | `tools/contract_review.py`、`tools/ui_skin/skin_lint.py`、`skin_registry.py --check` | 纯 Python 读源码；防止内核真值被前端各自解释/样式契约破坏 |
| 无头 CLI/MCP | 子进程 + JSON 断言 | `tools/test_headless.py`、`test_smart.py`、`test_relink.py`、`test_dubbing.py`、`test_movie.py`、`test_rgpj_copy.py` | 不需要浏览器/窗口（`test_movie` 需要浏览器+ffmpeg） |
| 服务 API 回归 | 临时服务 + 请求 | `tools/script_roundtrip.py`、`test_command_zh.mjs`、`test_chat_window.mjs` | 只读/隔离工程；不污染用户项目 |
| 浏览器 UI 回归 | Playwright/Edge headless + 临时服务 | `tools/test_stage_*.py`、`test_free_workspace.py`、`test_drag_gpu.py`、`test_echo_layer_order.py`、`test_editor_enhancements.py`、`test_editor_ux.py`、`test_editor_fixes.py`、`test_editor_round8.py`、`test_editor_round9.py`、`test_workspace_views.py`、`test_richtext_rules_ui.py`、`test_scene_ui.py`、`ui_test.py` | 需 Playwright + 本机 Edge；默认经 `tools/release_paths.py` 选最新 `bin/摸工坊-*`，可用 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 覆盖；脚本通常自起临时服务与临时 `projects` |
| 视觉/截图 | 无头浏览器截图与审计 | `tools/ui_snapshot.py`、`ui_preview.py`、`ui_skin/ui_audit.py`、`ui_a11y.py`、`ui_scene.py` | 直接调用 Edge；需已启动服务；`check.py --live` 跑审计 |
| 回声 parity | 与原版 Python 双端对照 | `tools/parity/*.py` | 需本机回声源码/依赖；CI `parity.yml`；非日常快速门禁 |
| 桌面集成 | 单窗自检 + 便携目录 | `tools/ci_windows.py`、`cargo build --manifest-path src-tauri/Cargo.toml`、GitHub Actions | 需要 Tauri 构建产物（通常云端 MSVC） |

## 按模块选测试

### kernel-timeline / 编译与时间轴

- Rust 单测：`cargo test -p moworkshop-kernel --lib`（`features/timeline/tests.rs` 内大量断言：排期、对话、聊天窗、Cue、图层槽位、回声默认值等）。
- 无头行为：`py -3 -B tools/test_headless.py <moworkshop.exe>`（`state`/`compile`/`timeline`/`frame`/dice/hp/voice_plan 等）。
- 端到端出片：`py -3 -B tools/test_movie.py <moworkshop.exe> [frontend]`（帧数/音轨/字幕/异常保护）。
- 前端消费一致性：`py -3 -B tools/contract_review.py`、`tools/test_echo_layer_order.py`、`tools/test_scene_ui.py`。

### kernel-domain / 语法、媒体、模型、共享规则

- `cargo test -p moworkshop-kernel --lib`；`cargo test -p moworkshop-kernel --test snippets_context`。
- `tools/test_headless.py`（媒体/角色表/导出/更名/写回/错误码/`ifRevision`）。
- 回声对拍（授权本机）：`tools/parity/compare.py`、`run_cases.py`、`run_keyframes.py`、`roundtrip_rgpj.py`、`verify_rgpj.py`；本机集成测试 `cargo test -p moworkshop-kernel --test echo_rgl_parity`、`--test boardcast_parity`。
- 共享规则：`tools/build_rules.py` → `node tools/test_kernel_rules.mjs`；`node tools/test_coordinate_contract.mjs`。

### kernel-layout-richtext-motion / 演出与几何

- Rust 单测：`cargo test -p moworkshop-kernel --lib`（`rules::tests`、`motion::tests`、`richtext::tests`、`perf::tests`、`formulas::tests`、`interactive::tests`；`layout.rs` 无独立单测）。
- WASM/模板/翻转/坐标：`node tools/test_kernel_rules.mjs`、`test_scene_roundtrip.mjs`、`test_scene_flip.mjs`、`test_coordinate_contract.mjs`。
- 真实浏览器：`py -3 -B tools/test_richtext_rules_ui.py`、`test_stage_coordinates.py`、`test_scene_ui.py`、`test_echo_layer_order.py`（均需环境变量与 Edge）；`py -3 -B tools/contract_review.py`。

### export-echo / 导出、`.rgpj`、parity

- Rust 单测：`cargo test -p moworkshop-kernel --lib`（`export::tests`、`rgpj::tests`、`echo_log::tests`、`boardcast::tests`、`media::tests`）。
- 无头/服务：`py -3 -B tools/test_headless.py <moworkshop.exe>`、`py -3 -B tools/script_roundtrip.py --port 8787`、`py -3 -B tools/test_rgpj_copy.py <server.exe>`、`node tools/test_command_zh.mjs 8787`。
- Parity 套件：见 `../testing.md` §4.5 与 `tools/parity/*.py` 头注释（需要本机回声源码；`verify_rgpj.py` / `roundtrip_rgpj.py` / `e2e_rgpj.py` / `compare.py` / `run_cases.py` / `run_keyframes.py`）。

### server-infra / 服务端、MCP、成片、配音

- Rust 单测：`cargo test -p moworkshop-server --lib` 或 `cargo test --workspace --lib`（audio_ops 签名/静音/Beats、dialog 转义、dubbing mock、package 往返、movie 编码、xlsx、workshop、lib 路径等）。
- 无头：`tools/test_headless.py`、`test_relink.py`、`test_smart.py`、`test_dubbing.py`、`test_movie.py`、`test_rgpj_copy.py`、`script_roundtrip.py`。
- 安全/写回：`test_headless.py`（`ifRevision`/冲突）、`test_rgpj_copy.py`（备份/不覆盖）、`test_relink.py`（不猜/不改原件）。
- CI 中 `py -3 -B tools/ci_windows.py` 验证服务 + 桌面自检与打包。

### frontend-echo-normal / 普通模式

- 纯领域与语法：`node tests/frontend/test_frontend_domain.mjs`（`MediaCodec`/`CanvasFit` 等 19 个纯领域用例）；`node --check` 单文件语法；`tools/check.py` 已递归扫描 `frontend/js/**/*.js` 并运行该回归。
- 源码断言：`node tools/test_bubble_font.mjs`、`node tools/test_insert_anchor.mjs`。
- 浏览器：`py -3 -B tools/ui_test.py --base ...`（普通模式页签/媒体/剧本/预览自检）、`test_echo_layer_order.py`（角色预览层序/槽位）、`test_editor_enhancements.py`（矩形框/适配/MP4 黑白蒙版逐槽位）、`test_editor_ux.py`（填充/恢复适配/槽位徽标）、`test_editor_fixes.py`（AVG/素材箱替换/裁切/超级键）、`test_editor_round8.py`（主题/共享卡片/层级轨道/拖入裁剪）、`test_editor_round9.py`（声音条目/音效实际长度/结尾还原/预设并栏/素材库拖入与改名删除/倍速 3×/定位到源码/模式位置记忆）、`test_richtext_rules_ui.py`、`test_chat_window.mjs`、`test_command_zh.mjs`、`test_free_workspace.py`。
- 截图/审计：`ui_snapshot.py --only normal`、`ui_preview.py --only normal-char,normal-script`、`ui_audit.py`。

### frontend-domain / 前端纯领域与共享层

- `tests/frontend/test_frontend_domain.mjs`（19 例）：`shared/utils.js`、`domain/media-codec.js`、`domain/canvas-fit.js`、`domain/stage-math.js`、`domain/font-metrics.js`、`domain/echo-text.js` 等。
- 语法：`tools/check.py` 的 `check_js_syntax()` 递归扫描 `frontend/js/**/*.js`；新增纯领域文件时同步补测试并跑 `node tests/frontend/test_frontend_domain.mjs`。

### frontend-stage / 舞台、专业画布、模板、演出台、出片

- 纯 Node：`tests/frontend/test_frontend_domain.mjs`（含 `domain/stage-math.js` 与 `canvas-fit.js` 的 contain/height-anchor/cover 用例）、`test_kernel_rules.mjs`、`test_scene_roundtrip.mjs`、`test_scene_flip.mjs`、`test_coordinate_contract.mjs`、`test_bubble_font.mjs`。
- 浏览器：`test_stage_coordinates.py`、`test_stage_editing.py`、`test_free_workspace.py`、`test_drag_gpu.py`、`test_echo_layer_order.py`、`test_editor_enhancements.py`、`test_editor_ux.py`、`test_editor_fixes.py`、`test_editor_round8.py`、`test_editor_round9.py`、`test_scene_ui.py`、`test_richtext_rules_ui.py`。
- 出片：`test_movie.py`（隔离页面 + ffmpeg/Edge，含 MP4 黑白蒙版逐槽位过滤）。
- 视觉：`ui_snapshot.py --only pro` / `ui_preview.py`（舞台/演出台/AVG 视图）/ `ui_skin/ui_stage.mjs`。

### frontend-editor-timeline-dialogs / 编辑器、时间轴、弹窗、外壳

- 语法：`node --check frontend/js/{main,core,editor,timeline,dialogs,panels}.js`。
- 源码断言：`test_insert_anchor.mjs`、`test_native_chrome.mjs`、`test_bubble_font.mjs`。
- 浏览器：`ui_test.py`（含 timeline/editor/clips/inspector/模式/选中/导出/无 JS 错误）、`test_workspace_views.py`、`test_free_workspace.py`、`test_command_zh.mjs`、`script_roundtrip.py`、`ui_skin/ui_a11y.py`、`ui_skin/ui_audit.py`。
- 截图：`ui_snapshot.py`、`ui_preview.py`、`ui_skin/ui_scene.py`。

### entrypoints-cli-desktop / CLI、桌面、构建

- CLI/MCP：`tools/test_headless.py`、`test_movie.py`、`test_smart.py`、`test_relink.py`、`test_dubbing.py`、`test_rgpj_copy.py`、`script_roundtrip.py`。
- 桌面自检：`tools/ci_windows.py --app <moworkshop-app.exe> --server <server.exe> --dest <新目录>`（需要已构建产物；校验服务、`--self-check` 的 `MW_UI_READY | windows=1 | port=...`、便携目录）。
- 构建：`py -3 tools/check.py --build-server`；`cargo build --release --manifest-path src-tauri/Cargo.toml`（建议云端）；GitHub Actions 工作流（见 `../testing.md` §6）。

## 默认门禁组合

```bash
# 日常最小（含皮肤/契约/规则/纯领域回归/递归 JS 语法/clippy/workspace lib 测试）
py -3 tools/check.py
# 前端纯领域回归（独立运行；check.py 已包含）
node tests/frontend/test_frontend_domain.mjs
# 前端改动（含新目录）+ 真实服务
py -3 tools/check.py --live                # 临时服务 + ui_test + 审计（需 bin 服务/Edge）
# 共享规则改动
py -3 tools/build_rules.py && node tools/test_kernel_rules.mjs && py -3 tools/contract_review.py
# 改动舞台/图层/坐标
py -3 -B tools/test_stage_coordinates.py && py -3 -B tools/test_echo_layer_order.py && py -3 -B tools/test_stage_editing.py
# 改动导出/出片/写回
py -3 -B tools/test_headless.py bin/moworkshop.exe && py -3 -B tools/test_movie.py bin/moworkshop.exe frontend
```

所有浏览器/服务测试前记得设置：

```bash
export MW_TEST_SERVER="E:/网页小工具/摸工坊/bin/moworkshop-server.exe"
export MW_TEST_FRONTEND="E:/网页小工具/摸工坊/frontend"
export MW_TEST_OUT="E:/moworkshop-build/test-out"
```

完整环境坑（`py -3`、Playwright msedge、Cargo target、`MW_*` 变量、默认路径漂移等）见 [../testing.md](../testing.md)。

## 第四十四轮（2026-12-24）· 模块化后的测试与云端登记

- **静态契约按 bundle 读源码**：`tools/contract_review.py` 的 `_BUNDLES` 把每个控制器与其 `features/<dir>` 下全部 `.js`/`.rs` 合并后再做断言（如 `stage.js` → `frontend/js/features/stage`，`timeline.rs` → `crates/kernel/src/features/timeline`，`lib.rs` → `crates/server/src`）。新增 feature 文件放在已登记目录会自动纳入；新增顶层控制器/门面时要同步 `_BUNDLES`。
- **云端上传范围**：`tools/cloud_branch.py` 自动收集 `crates/*/src/**`、`frontend/{js,css,skins}/**`、`docs/**/*.md`、`skills/**/*.md` 与 `FILES` 清单；新增测试脚本/夹具不会自动上传，必须显式加入 `FILES`，二进制夹具（如字体、wasm、图片）加入 `BINARY`，否则云端会漏测或构建失败。
- **第四十四轮基线**：本机内核 `cargo test -p moworkshop-kernel --lib` 214 项、`snippets_context` 7 项、server 40 项、`contract_review.py` 148 项、JS 语法 165 个脚本、前端领域 19 项全部通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。重构控制器/门面测试入口不变，优先跑 `py -3 -B tools/check.py`，涉及浏览器行为再跑对应 `tools/test_*.py`。
- 模块与测试对应关系、修改入口总表见 [refactor-module-map.md](refactor-module-map.md)。
