# 测试地图与本地验证指南

> 对应 2026-12-24（第四十四轮）工作区现状。当前基线：`check.py` JS 语法 **165** 个脚本、`contract_review.py` **148** 项、`test_frontend_domain.mjs` **19 passes**；`cargo test` kernel **214**、`snippets_context` **7**、server **40**。测试脚本较多，先看「先跑什么」再按改动面选聚焦测试；文末列出 Windows 本机与 CI 环境差异。

## 1. 先跑什么（决策树）

| 你的改动 | 最小验证 | 建议完整验证 |
|---|---|---|
| 只改文档/CSS 注释 | `py -3 tools/check.py --no-clippy --no-tests`（跑皮肤/契约/规则/纯领域回归/JS 递归语法） | 同上 + 涉及皮肤的 `ui_audit.py` / 截图 |
| 前端 JS（含 `shared/domain/infra/features` 子目录） | `node --check <file>`、`py -3 tools/check.py --no-clippy --no-tests`（递归检查 `frontend/js/**/*.js` 165 个脚本并运行 `tests/frontend/test_frontend_domain.mjs` 19 passes） | 加相关 `.mjs` 源码断言 + `tests/frontend/test_frontend_domain.mjs`（纯领域）+ `py -3 -B tools/contract_review.py` + `ui_test.py --base ...` |
| 模块化拆分/新增 feature 模块（第 44 轮规则） | 把模块登记进 `tools/contract_review.py` 的 `_BUNDLES`，在 `frontend/index.html`（必要时 `movie.html`）控制器前加载；跑 `node --check <新模块>`、`py -3 -B tools/contract_review.py` | 同步 `docs/FILE_MAP.md`、`docs/modules/*.md`、`docs/维修手册.md`；加对应源码断言/浏览器回归；新增测试/夹具登记 `cloud_branch.py` `FILES`/`BINARY` 与 `cloud_regression.py` 分组 |
| CSS / 皮肤 | `py -3 tools/ui_skin/skin_registry.py --check`；`py -3 tools/ui_skin/skin_lint.py --strict --warn-as-error` | `py -3 tools/check.py`；`ui_audit.py --live` / `ui_a11y.py`；`ui_preview.py` |
| Rust 内核纯逻辑 | `CARGO_TARGET_DIR=<ASCII> cargo test -p moworkshop-kernel --lib` | `cargo clippy --workspace --all-targets -- -D warnings` + `cargo test --workspace --lib` + 契约/浏览器回归 |
| 共享规则（`rules.rs`/`richtext.rs`/`layout.rs`/`model.rs`） | `py -3 tools/build_rules.py` 重建 WASM → `node tools/test_kernel_rules.mjs`、`node tools/test_coordinate_contract.mjs`、`node tools/test_scene_flip.mjs`、`node tools/test_scene_roundtrip.mjs` | + `py -3 tools/contract_review.py`、`test_richtext_rules_ui.py`、`test_echo_layer_order.py`、`ui_test.py` |
| 服务端/API/打包/写回 | `cargo test -p moworkshop-server`（lib 内嵌测试） | `test_headless.py`、`test_relink.py`、`test_smart.py`、`test_rgpj_copy.py`、`script_roundtrip.py`、`ui_test.py` |
| 舞台/坐标/图层 | `node tools/test_coordinate_contract.mjs`、`py -3 tools/contract_review.py` | `test_stage_coordinates.py`、`test_stage_editing.py`、`test_free_workspace.py`、`test_echo_layer_order.py`、`test_editor_enhancements.py`、`test_editor_ux.py`、`test_editor_fixes.py`、`test_editor_round8.py`、`test_editor_round9.py`、`test_editor_round10.py`、`test_drag_gpu.py`、`test_scene_ui.py` |
| 导出/离线出片 | `cargo test -p moworkshop-kernel --lib`（export/rgpj 测试） | `test_headless.py`、`test_movie.py`、`script_roundtrip.py`、`test_rgpj_copy.py`、`test_command_zh.mjs` |
| 语音/配音 | `cargo test -p moworkshop-server --lib dubbing` | `test_dubbing.py`（Windows 语音） / `test_headless.py` 相关工具 |
| 桌面宿主/CLI | CLI `--help`/`tools` 冒烟 | `tools/ci_windows.py`（单窗自检 + 便携目录）、`.github/workflows/codex-windows.yml` |
| 回声复刻/parity | `node tools/test_kernel_rules.mjs`、`test_headless.py` | `tools/parity/` 套件（需本机回声源码/依赖，或 CI `parity.yml`） |
| 全量门禁 | `py -3 tools/check.py` | `py -3 tools/check.py --live`；必要时 `--build-server` 先更新 `bin/` |

## 2. 统一入口：`tools/check.py`

实现见 `tools/check.py`。它会：

1. 设置纯 ASCII `CARGO_TARGET_DIR`（若 `ROOT` 非 ASCII 且未设置）并补充 PATH 中的 cargo/Windows MinGW `dlltool`（`C:/mingw64/mingw64/bin` 等）。
2. 顺序执行（默认）：
   - `py -3 -B tools/ui_skin/skin_registry.py --check`
   - `py -3 -B tools/ui_skin/skin_lint.py --strict --warn-as-error`
   - `py -3 -B tools/contract_review.py`（当前 148 项；`_BUNDLES` 会让断言同时读取控制器与对应 feature 目录，新模块须登记）
   - `py -3 -B tools/test_release_paths.py`（发布目录定位/环境变量优先级）
   - `node tools/test_scene_roundtrip.mjs`
   - `node tools/test_scene_flip.mjs`
   - `node tools/test_coordinate_contract.mjs`
   - `node tools/test_kernel_rules.mjs`
   - 前端纯领域模块回归：`node tests/frontend/test_frontend_domain.mjs`（19 个用例：shared / media-codec / font-metrics / echo-text / canvas-fit / stage-math）
   - 前端 JS 语法：`node --check` 递归扫描 `frontend/js/**/*.js`（当前 165 个脚本，含 `shared/domain/infra/features` 子目录）
   - `cargo clippy --workspace --all-targets -- -D warnings`
   - `cargo test --workspace --lib -- --test-threads=4`（当前 kernel 214 + server 40）
3. 可选参数：
   - `--no-clippy` / `--no-tests`：跳过对应 Rust 步骤；
   - `--build-server [--release]`：`cargo build -p moworkshop-server` 并把产物复制到 `bin/moworkshop-server.exe`；
   - `--live`：启动临时服务（复制 `projects` 到临时目录、随机端口），依次跑：
     - `tools/ui_test.py --base <base>`
     - `node tools/test_command_zh.mjs <port>`
     - `py -3 -B tools/script_roundtrip.py --port <port>`
     - 对 `frontend/skins/*/skin.json` 中每套皮肤/明暗跑 `tools/ui_skin/ui_audit.py --base ... --live --skin <id> --theme <scheme>`
     - `tools/ui_skin/ui_a11y.py --base <base>`
     - Windows 下额外用 `MW_TEST_SERVER=<server_exe>` / `MW_TEST_FRONTEND=<root>/frontend` 跑 `tools/test_stage_coordinates.py`。
   - `--audit-skin <id> [--audit-theme light|dark] [--audit-only <view>]`：只对指定皮肤起服务并跑指定皮肤的实时视觉审计。

> `check.py --live` 未指定 `MW_TEST_SERVER` 时经 `tools/release_paths.py` 自动选最新 `bin/摸工坊-*` 发布目录（需含服务与 `frontend/`），可能是旧产物。测当前改动时先加 `--build-server`（或显式设置 `MW_TEST_SERVER`）再 `--live`。临时服务使用 `frontend` 当前目录和复制后的 `projects`，不会改用户工程。

## 3. 环境与路径坑（Windows 本机）

| 项 | 说明 |
|---|---|
| **用 `py -3`，不要只写 `python`** | 本机 `python` 可能不在 PATH、指向不同解释器或是商店别名；`py -3` 是可靠的启动方式。`tools/README.md` 与部分脚本头部写的是 `python`，实际运行请用 `py -3 -B`（`-B` 避免生成 `__pycache__`）。`check.py` 内部用 `sys.executable` 调 Python 子脚本，用 `py -3 tools/check.py` 启动即可让子脚本沿用同一解释器。 |
| **Cargo 目标目录** | 工作区路径含中文（`E:\网页小工具\摸工坊`）时 MinGW `ld` 常在默认 `target/` 下链接失败。设置纯 ASCII `CARGO_TARGET_DIR`（如 `E:\moworkshop-build\target` 或 `/tmp/mw-target`）；`check.py` 会自动探测 `~/.cargo-target-mw` / `%LOCALAPPDATA%\moworkshop-target`。 |
| **MinGW `dlltool.exe` / MSVC** | 根 workspace 的 `moworkshop-server` 在 Windows 依赖 `windows` crate，GNU 工具链需要 `dlltool.exe`（`C:/mingw64/mingw64/bin` 等）；`check.py` 会把它加进 PATH。Tauri 宿主（`src-tauri`）是**独立 workspace**，本机 GNU 工具链可能因 dlltool 失败，正式构建走云端 MSVC（`build-tauri.yml` / `codex-windows.yml`）。 |
| **Playwright + msedge** | 多数浏览器回归脚本用 `playwright.sync_api` 并 `pw.chromium.launch(channel='msedge', headless=True)`：需要 `py -3 -m pip install playwright` 且本机安装 Microsoft Edge；通常不需要 `playwright install chromium`（channel 模式用系统 Edge）。部分脚本（`ui_test.py`、`ui_snapshot.py`、`test_chat_window.mjs`）直接查找 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` 或 `C:\Program Files\Microsoft\Edge\Application\msedge.exe`。 |
| **`MW_TEST_SERVER`** | 浏览器/服务端回归脚本需要的 `moworkshop-server.exe` 路径。默认经 `tools/release_paths.py` 自动选最新 `bin/摸工坊-*` 发布目录；要验证当前改动/刚构建的二进制时应显式设置，例如（Git Bash）：`export MW_TEST_SERVER="E:/网页小工具/摸工坊/bin/摸工坊-模块化架构-20261218/moworkshop-server.exe"`；PowerShell：`$env:MW_TEST_SERVER="..."`。`py -3 -B tools/release_paths.py` 可查看当前解析结果。 |
| **`MW_TEST_FRONTEND`** | 前端目录；不设时与 `MW_TEST_SERVER` 同目录的 `frontend/`，否则最新发布目录的 `frontend/`，最后回退 `ROOT/frontend`。测工作树改动时显式设为 `E:/网页小工具/摸工坊/frontend`。 |
| **`MW_TEST_OUT`** | 可选：测试截图/输出目录；未设置时部分测试只在内存断言或写到默认 `交接文档/验收截图-*`（如 `test_richtext_rules_ui.py`）。建议显式指向临时目录避免污染。 |
| **`MW_TEST_DOC`** | `test_free_workspace.py` 可选：用指定 `project.json` 作为夹具（覆盖默认示例工程断言行号）。 |
| **`MW_BROWSER`** | 服务端离线出片（`movie.rs`）选择浏览器的环境变量；不设时按 `ProgramFiles/Microsoft/Edge`、Chrome、Linux chromium 顺序查找。 |
| **临时目录/浏览器 profile** | 部分测试把 `TEMP/TMP` 指向 `.build-tmp`；`ui_test.py` 使用 `.ui-test-profile`；`check.py --live` 结束会尽量清理 `.ui-test-profile`。这些目录应被 `.gitignore` 排除，不要提交。 |
| **不要用 `python -O`** | `tools/script_roundtrip.py` 显式检查 `assert` 可用性，`-O` 会跳过断言并报错。 |
| **Node 脚本** | 仓库没有 `package.json`；`.mjs` 用原生 ESM/`import`，直接 `node tools/xxx.mjs`。需要 Node 18+（CI 用 22/24；`test_chat_window.mjs` 使用全局 `fetch`/`Blob`/`File` 等，建议 Node 20+）。 |
| **Rust 集成测试的绝对路径** | `crates/kernel/tests/boardcast_parity.rs`、`echo_rgl_parity.rs` 硬编码 `E:/网页小工具/摸工坊/...` 与 `tools/parity/golden.json`，属于本机授权验收，不要在普通 `cargo test --workspace` 中期待其通过；CI 只跑 `snippets_context` 与 `--lib`。 |
| **WASM 目标** | `tools/build_rules.py` 需要 `wasm32-unknown-unknown` 目标（`rustup target add wasm32-unknown-unknown`）；默认离线构建（`--offline --locked --release`），CI 用 `--online`。构建产物写到 `frontend/assets/moworkshop-rules.wasm`；修改 `rules.rs`/`richtext.rs`/`layout.rs`/`model.rs` 后必须重建，否则 `kernel-rules.js` 的 revision 校验和 `test_kernel_rules.mjs` 会失败。 |
| **Git Bash 路径** | 在 Git Bash 下给脚本传 Windows 路径均可（Python 侧原生路径处理），但注意反斜杠转义；建议用正斜杠或引号包裹。`CARGO_TARGET_DIR` 用正斜杠如 `E:/moworkshop-build/target`。 |

## 4. 测试工具速查（`tools/*.py`、`tools/*.mjs`、`tests/frontend/*.mjs`）

### 4.1 无浏览器 / 源码级（最快）

| 脚本 | 测什么 | 运行要求 |
|---|---|---|
| `tests/frontend/test_frontend_domain.mjs` | 前端纯领域模块回归（19 例）：`shared/utils.js`、`domain/media-codec.js`、`domain/font-metrics.js`（sfnt hhea/OS-2 度量、FreeType 取整）、`domain/echo-text.js`（Text 避头尾 / RichText 字符数 / `^`/`#` 手动换行）、`domain/canvas-fit.js`、`domain/stage-math.js` | 纯 Node（`vm` + 假 `window`，不依赖 DOM/浏览器/服务）；`check.py` 和 `codex-windows.yml` 运行：`node tests/frontend/test_frontend_domain.mjs` |
| `tools/test_kernel_rules.mjs` | 共享 Rust 规则 WASM：catalog/revision、textStyle、richText、模板 decode/encode 往返、未知字段、retime、分组环、翻转、坐标 | 需要已构建的 `frontend/assets/moworkshop-rules.wasm` 和 `tools/rules_harness.mjs`；纯 Node |
| `tools/test_scene_roundtrip.mjs` | 演出模板 v1 未知字段/未来字段往返保留 | 同上（加载 WASM + `scene-engine.js`） |
| `tools/test_scene_flip.mjs` | 模板翻转轨道（x/y 独立、离散切换等） | 同上 |
| `tools/test_coordinate_contract.mjs` | 坐标 `fit`/`fromClient` 10000 次随机往返与边界 | 同上 + `frame-layout.js` |
| `tools/test_bubble_font.mjs` | 常驻气泡位置/媒体预览字体源码级断言 | 读真实源文件，纯 Node |
| `tools/test_insert_anchor.mjs` | 剧本插入锚点（开头插入不跳末尾） | 读 `core.js`/`avg-studio.js` 源码 |
| `tools/test_native_chrome.mjs` | `native-chrome.js` 桌面严格/浏览器调试/业务 `defaultPrevented` 让路/拖文件 | Node `vm`，无需浏览器 |
| `tools/rules_harness.mjs` | 辅助库（非测试）：加载 `kernel-rules.js` + WASM 到 `MW` | 被 `.mjs` 测试 import |
| `tools/test_command_zh.mjs` | 中文指令视图 ↔ 内核语法转换（需运行中的服务） | 需服务端口：`node tools/test_command_zh.mjs 8787`；会请求 `/api/perf/catalog`、`/api/sample`、`/js/command-zh.js` |
| `tools/test_chat_window.mjs` | ChatWindow 真实画布验收（官方 film_memory + 自建右对齐头像窗） | 需服务 + 本机 Edge；脚本自己起临时服务/隔离工程（检查其参数） |
| `tools/contract_review.py` | 语义契约门禁（内核真值字段 + 前端消费点静态断言，当前 148 项）。第 44 轮新增 `_BUNDLES`：读取控制器源码后会追加对应 `features/<area>/**/*.js`（或 Rust `features/**/*.rs`），新模块必须把「控制器路径 → feature 目录」登记进 `_BUNDLES`，否则断言读不到代码 | 纯 Python 读源码，无服务 |
| `tools/test_release_paths.py` | `release_paths.py` 发布目录定位：日期/cloudRun/mtime 排序、过滤、`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 优先级与报错 | 纯 Python 临时目录，无服务 |
| `tools/test_ffmpeg_bundle.py` | 内置 FFmpeg：`fetch_ffmpeg.py` zip 提取/防目录穿越、`ci_windows.py` 复制、`release_update.py` 绿色版打包；`--portable DIR --export` 校验真实便携目录 `/api/ffmpeg` 优先内置路径并精简 PATH 跑一次最小 MP4 出片 | 默认不联网；`--portable` 需真实便携目录与 Edge/Chrome |
| `tools/sync_skill.py` | 维护技能 `skills/moworkshop-maintenance/` 与用户技能目录镜像同步（`--check` 校验） | `py -3 -B tools/sync_skill.py --check` |
| `tools/test_parity_text_prefs.py` | Echo 文本/媒体/偏好对齐：`ProjConfig.Preference` 默认值与键名、`preferences.js` 默认值/迁移/旧别名/非法值回退/自有格式往返 | 需本机 `回声工坊源码参考/` 与 Node；`py -3 -B tools/test_parity_text_prefs.py` |
| `tools/build_rules.py` | 构建 WASM（非测试） | Rust + wasm32 目标 |
| `tools/audit_features.py` | 生成源码索引覆盖清单（非测试/非 parity 结论） | Python，扫描 frontend/crates/src-tauri 源码 |
| `tools/make_scene_impact.py` | 生成内置 `impact.webm` 素材（非测试） | 需 Pillow + ffmpeg |

### 4.2 无头 CLI / 服务端回归（无需浏览器网络）

| 脚本 | 测什么 | 用法 / 注意 |
|---|---|---|
| `tools/test_headless.py` | 离线 CLI/MCP 契约：31 工具、99 请求、确定性输出、state/call/validate/export/render 预检/relink/smart/voice_plan 等、错误码与 `ifRevision` 保护 | `py -3 -B tools/test_headless.py <path-to-moworkshop.exe>`；在临时目录运行，无需浏览器/HTTP |
| `tools/test_relink.py` | 素材找回（缺失检测、候选搜索、选择应用、副本另存） | `py -3 -B tools/test_relink.py <path-to-moworkshop.exe>` |
| `tools/test_smart.py` | 智能建项（预览/planId 生成/多集 RGPJ/并发/拒绝覆盖） | `py -3 -B tools/test_smart.py <path-to-moworkshop.exe>` |
| `tools/test_movie.py` | 离线出片：选段帧数/音轨/字幕/MP4 黑白蒙版图层与逐槽位过滤/异常保护 | `py -3 -B tools/test_movie.py <path-to-moworkshop.exe> [frontend]`；需 ffmpeg + Edge/Chrome，临时目录 |
| `tools/test_dubbing.py` | 本机语音/Beats/云端 mock 合成 WAV、切片/音量等 | `py -3 -B tools/test_dubbing.py <path-to-moworkshop.exe>`；需要 Windows 中文或英文语音包，无浏览器/网络 |
| `tools/test_rgpj_copy.py` | `.rgpj` 写回/备份/同名保护（只在临时副本上） | `py -3 -B tools/test_rgpj_copy.py <便携目录>`（内部拼 `moworkshop-server.exe` 与 `frontend/`，不是单独 exe） |
| `tools/script_roundtrip.py` | 剧本双向互转（扩展指令/标记注释/行号/回声兼容，只读服务） | 需已启动服务：`py -3 -B tools/script_roundtrip.py --port 8787`；`--check-echo` 需本机回声源码；勿 `-O` |

### 4.3 真实浏览器回归（Playwright + Edge / 直接 Edge）

这些脚本统一用 `tools/release_paths.py` 自动定位 `bin/摸工坊-*` 下最新的可用发布目录（需同时含服务可执行文件与 `frontend/`）；任何时候都可用 `MW_TEST_SERVER` / `MW_TEST_FRONTEND` 覆盖。`MW_TEST_OUT` 存在时会保存验收截图。

| 脚本 | 覆盖内容 | 特殊要求 / 备注 |
|---|---|---|
| `tools/test_stage_coordinates.py` | 预览边界、气泡坐标、演出台右键、DPR 1/1.25/2 | 需 Playwright + msedge；`check.py --live` 会自动跑 |
| `tools/test_bubble_echo_parity.py` | 回声旧工程气泡/文字坐标同源（8 项）：字体度量基线与 lineDistance 无关、媒体预览与贴图裁剪、Text/RichText/`^` 换行、右键预览尺寸与 `effect=all` 整句帧、DynamicBubble 几何/九宫/预览动态画布 | 需 Playwright + msedge；自起临时服务/隔离工程；`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前构建，`MW_TEST_OUT` 临时目录；已进云端 `stage` 组 |
| `tools/test_stage_editing.py` | 专业画布：坐标可视化/构图检查/吸附/多选组合变换/锁定/副屏工作区 | 需 Playwright + msedge |
| `tools/test_free_workspace.py` | 自由工作区画布位置/拖动/布局切换 | 需 Playwright + msedge；`MW_TEST_DOC` 可换夹具；`MW_TEST_OUT` 可存截图 |
| `tools/test_drag_gpu.py` | 面板拖拽浮签/落点/标签重排/分隔线/浮窗、舞台实时坐标、GPU 开关默认值 | 需 Playwright + msedge |
| `tools/test_echo_layer_order.py` | 普通模式角色预览层序 + 舞台/缩略图逐槽位绘制顺序（zorder/Am/AmS/Bb/BbS） | 需 Playwright + msedge；**需要包含最新 `assign_scene_layers`/`EchoOrder` 的服务端** |
| `tools/test_fixed_preview.py` | 普通模式固定预览：固定层在底层、切换图片后新图在上层、右键固定/解除固定预览、Ctrl+E/Ctrl+Q、音频类拒绝固定 | 需 Playwright + msedge；`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前源码 |
| `tools/test_echo_scale_and_ipw.py` | 回声工坊 .rgpj 缩放/位置原样识别、同名导入副本原地刷新、绿色选取框四角等比缩放与框内拖动移动 | 需 Playwright + msedge；`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前源码 |
| `tools/test_long_text_ui.py` | 长文本 UI 回归：工程名/媒体名/角色名/差分名/片段名/文件路径统一 30 字长文本，巡检普通模式、角色页、专业模式 CAST、AVG 剧本树、演出台快捷素材与设置弹窗的溢出/错位/按钮遮挡 | 需 Playwright + msedge；`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前源码；`MW_TEST_OUT` 可存验收截图 |
| `tools/test_media_kind_badges.py` | 素材库类型徽章：普通模式媒体卡片按类型显示 Spine立绘/普通立绘/简易精灵立绘/背景音乐/音效/背景/字体/气泡，专业模式 CAST 角色卡显示立绘类型；30 字长名时标题省略、徽章完整且不越出标题条 | 需 Playwright + msedge；`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前源码 |
| `tools/test_gif_continuous.py` | GIF 立绘/背景跨句连续播放：按项目全局帧（角色首次出场为 0）取 GIF 帧，切到下一句/第三句不回到第 0 帧；舞台 #stageCanvas 与 renderFrame 两条绘制路径都验证；含 6 色 400ms GIF 与帧相位断言 | 需 Playwright + msedge；`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前源码；测试 GIF 已内嵌 base64，不依赖 Pillow |
| `tools/test_editor_enhancements.py` | 编辑器增强：矩形框+四角手柄、适配画布、MP4 黑白蒙版/Alpha 导出图层与逐槽位勾选、10 角色/8 常驻槽位 | 需 Playwright + msedge |
| `tools/test_editor_ux.py` | 编辑器 UX：填充画布/恢复适配前位置/撤销清空、时间轴图层隐藏/聚焦/持久化、图层面板槽位徽标 | 需 Playwright + msedge |
| `tools/test_round30.py` | 第三十轮回归：AVG 顶栏移除、文字混合选项完整链路、超级键 v2 算法与参数往返 | 需 Playwright + msedge；依赖新内核目录含 edge/feather |
| `tools/test_round31.py` | 第三十一轮回归：容器设置 20 项优化（真实舞台预览/拖动缩放、多选批量单撤销、增量卡片与懒缩略图、筛选收藏/缺失素材/拖拽替换排序/空态模板/系统独立统计、响应式与密度栏宽、UIState/命令面板/校验脏状态/死样式清理、性能与无障碍基线） | 需 Playwright + msedge；输出 `METRIC 容器列表…` 指标到日志 |
| `tools/test_editor_fixes.py` | 编辑器修复回归：AVG 方括号/源码/剧本列表/时长文案、专业模式剧本卡片与默认回声工坊主题、素材箱选中不改稿+右键替换、时间轴稳定定位/Ctrl+K 裁切/Delete、背景视频裁切起点、超级键抠像与循环 | 需 Playwright + msedge；`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向新版本 |
| `tools/test_editor_round8.py` | 第二轮回归：默认主题跟随系统、共享卡片/多角色“旁白，山崎”/右键定位、AVG 下方面板移除、层级轨道分组/全轨道/zorder 排序联动、裁剪删除同步、素材拖入默认 3 秒+左右边缘裁剪 | 需 Playwright + msedge；需含背景/音乐显式 hold 的新服务端与工作区前端 |
| `test_editor_round10.py` | 第十轮回归（5 条独立用例，失败截图进 `qa-report/`）：鼠标中键拦截默认自动滚动 + 时间轴中键平移、眨眼回神柔边眼睑、文字混合选项（多重描边/投影/外发光/混合模式/不透明度）、时间轴自定义轨道（添加/改层级/排序/删除，放图片视频音频）、视频静音 + 循环（不循环/从头/倒退）、插入弹窗与素材库 UI | 需 Playwright + msedge；需含 `layer.*` 指令与 `/api/perf/video-key` 新服务端 |
| `test_editor_round11.py` | 第十一轮回归（3 条独立用例，失败截图进 `qa-report/`）：媒体音量设置持久化并作用于试听/舞台 BGM/音效/工程重开；资源改名同步音效框与节奏音指令、不误改同名普通文字/其他资源、校验失败不改动并明确提示；切换剧本期数先写回 `.emprojects`、来回切换保留编辑且不误弹“未保存” | 需 Playwright + msedge；需含 `rename_media_checked` 与 `/api/rename` 校验的新服务端 |
| `test_editor_round9.py` | 第九轮回归（8 条独立用例，失败截图进 `qa-report/`）：剧本卡片声音条目（名称 + 时长，最多 3 条）、时间轴音效块按音频实际长度、演出台「结尾还原」、效果栏目带内置预设、专业素材库窗口外拖入 + 右键重命名 / 删除、倍速到 3×、右键定位到各自的源码、各模式记住自己的位置 | 需 Playwright + msedge；需含 `/api/media/file-*` 的新服务端 |
| `tools/test_round45_ui_ae.py` | 第四十五轮 UI/交互回归（3 条）：素材库精简（页签顺序/角色折叠树/去除快速插入与场景镜头天气/特效箱子常驻特效/音频去重/演出台 HUD 等移除）；常驻演出特效点击插入当前句；容器界面内置模板条填充、时间轴 AE 逐属性关键帧（小时钟开/关、插值、`compose` 往返）与调整图层（6 参数、编码往返、渲染像素变化） | 需 Playwright + msedge；自起临时服务/临时工程（`.build-tmp`）；已加入 `tools/cloud_branch.py` `FILES` 与 `tools/cloud_regression.py` `editor` 组 |
| `tools/test_workspace_views.py` | 工作区视图切换回归 | 需 Playwright + msedge |
| `tools/test_richtext_rules_ui.py` | 共享规则/文字外观/输入对齐真实浏览器回归 | 需 Playwright + msedge；`MW_TEST_OUT` 默认写 `交接文档/验收截图-...`，建议临时目录 |
| `tools/test_scene_ui.py` | 演出台翻转轨道/模板真实浏览器回归 | 需 Playwright + msedge |
| `tools/ui_test.py` | 页面 `?selftest=1` 20 项自检（bootstrap/timeline/editor/clips/inspector/library/stage/控件/模式/选中/网格/更名/导出/无 JS 错误） | 直接调用本机 `msedge.exe --headless=new --dump-dom`；需已启动服务（`--base`，默认 `http://127.0.0.1:8787`） |
| `tools/ui_snapshot.py` | 批量 UI 截图（全模式/弹窗/按钮，约 31–32 张 × 皮肤 × 明暗） | 直接调用 Edge headless；`--base/--only/--out/--scale/--skin/--theme`；需服务 |
| `tools/ui_preview.py` | 皮肤 × 明暗 × 关键视图的对照图册（index.html + styles.json + PNG） | 直接 Edge；需服务；CI `cloud-ui-shots.yml` 使用 |
| `tools/ui_skin/ui_audit.py` | 运行时审计：对比度/字号/裁切/横向溢出（`?audit=1`） | `--base` 指向服务；`--live` 可指定 `--skin/--theme/--only`；也可静态读已有输出？以脚本参数为准 |
| `tools/ui_skin/ui_a11y.py` | 键盘/动效/窄屏自检（modal-trap、toggle-keys、reduce-motion 等） | 需服务与 Edge |
| `tools/ui_skin/ui_scene.py` | 交互场景截图（提示/Toast/命令面板/右键菜单/空状态等） | 需服务与 Edge |
| `tools/ui_skin/ui_live.mjs` | 用 CDP 按真实时间驱动 Edge 截图（调试动效/超时时用） | Node + Edge；非默认门禁 |
| `tools/ui_skin/ui_stage.mjs` | 给剧本+帧列表生成舞台效果拼图 | Node + Edge；只改浏览器内存剧本，不保存 |

### 4.4 视觉/皮肤工具（`tools/ui_skin/`）

| 脚本 | 作用 |
|---|---|
| `tools/ui_skin/skin_registry.py` | 扫描 `frontend/skins/*/skin.json` 生成 `frontend/skins/index.js`；`--check` 校验登记表是否过期/皮肤包是否合规 |
| `tools/ui_skin/skin_lint.py` | 样式契约检查（六项：层归位、结构纯净、组件纯净、皮肤 token 齐全、迁移收尾、皮肤钩子）；`--strict`/`--warn-as-error` 用于门禁 |
| `tools/ui_skin/cssparse.py` | 极简 CSS 解析器（纯标准库，供 lint/拆层用） |
| `tools/ui_skin/css_split.py` | 一次性旧 CSS 拆层工具（留档，非日常） |
| `tools/ui_skin/css_move_layout_vars.py` | 一次性迁移脚本（留档） |
| `tools/ui_skin/shot_diff.py` | 截图逐像素比对（需 Pillow） |
| `tools/ui_skin/REGION_GUIDE.md`、`换肤手册.md` | 皮肤区域与换肤流程说明 |

### 4.5 parity 套件（`tools/parity/`）

用于对照原版回声工坊 Python 源码验收，通常需要 `回声工坊源码参考/` 或 `tools/parity/echo_snapshot/` 及 Python 依赖（numpy/pandas/pygame/pillow/requests/cryptography 等）；CI 由 `.github/workflows/parity.yml` 驱动。不要把它当作日常快速检查。

| 脚本 | 作用 |
|---|---|
| `extract_manifest.py` / `extract_ours.py` / `generate_matrix.py` / `check_matrix.py` | 从回声源码/本仓抽取能力清单，生成 `docs/parity-matrix.md` 与 `parity_matrix.json`；矩阵门禁（默认拒 missing，`--strict` 连 needs_test 拒） |
| `compare.py` | Rust ↔ Python 原版对比（媒体文本可解析性、结构字段差异、剧本/角色计数） |
| `run_cases.py` / `parity_diff.py` / `echo_oracle.py` / `ours_oracle.py` / `media_schema.py` | 结构化用例差分（Echo oracle vs 摸工坊 oracle；CLI compile 归一） |
| `run_keyframes.py` / `keyframe.py` | 关键帧像素差分（Echo pygame 渲染，阈值 0.5%，需 Pillow/pygame） |
| `tae_probe.py` | 原版 `parse_up_down_stream` 上下文探针 |
| `verify_rgpj.py` / `roundtrip_rgpj.py` / `e2e_rgpj.py` | `.rgpj` 导出/打开/写回/原版 Python 重载验收 |
| `verify_lock.py` / `refresh_snapshot.py` | 回声源码快照版本锁校验/刷新 |
| `fuzz.py` / `ci_ledger.py` / `merge_fuzz_ledger.py` | 随机参数组合双端差分；fuzz 失败/台账合并 |
| `ui_blink.py` | Sprite 眨眼/口型时序语义验收（Playwright + 服务） |
| `verify_3projects_full.py` | 三工程完整页面/画布验收（需 Edge/服务） |
| `gen_new_media.js` | 辅助生成新媒体用例（Node） |
| `cases/`、`golden/`、`golden.json`、`*_manifest.json`、`*.lock`、`mapping_overrides.json`、`parity_exceptions.json`、`test_map.json` 等 | 用例/黄金基准/清单/例外/测试映射数据 |

### 4.6 云端/发布/打包工具

| 脚本 | 作用 |
|---|---|
| `tools/cloud.py` | 本地轻量触发 GitHub Actions 云端截图/构建/下载（`status`/`shots`/`build`/`watch`/`download`）；需 `GITHUB_TOKEN` 或仓库凭据 |
| `tools/cloud_branch.py` | 晴窗 Windows 云构建分支准备（默认列范围，`--publish` 才用已有 GitHub 凭据建分支；`--only` 可只补传部分路径）；同步上传清单已包含 `tests/frontend/test_frontend_domain.mjs`、`skills/**/*.md`、`docs/**/*.md` |
| `tools/release_update.py` | 构建后发布 GitHub Release + `update-manifest.json`（供桌面更新）；CI 用 |
| `tools/publish_cloud_portable.py` | CI 内便携包 Git 传输交付（临时方案） |
| `tools/ci_windows.py` | 用已有 Windows 产物跑隔离服务自检 + 单窗 `--self-check` + 创建全新便携目录（不编译/不推送）；`--ffmpeg-dir`/`--require-ffmpeg` 把内置 `ffmpeg.exe`/`ffprobe.exe` 复制到便携目录根 |
| `tools/fetch_ffmpeg.py` | 云端构建用：下载 gyan.dev FFmpeg essentials zip，只提取 `ffmpeg.exe`/`ffprobe.exe`/许可证到 `--dest`（默认 `src-tauri/resources`）；`--from-dir` 离线复制 |
| `tools/test_command_zh.mjs` | 见上（也用于 `ci_windows`/`check.py --live`） |

## 5. Rust 测试

| 命令 | 覆盖 | 注意 |
|---|---|---|
| `CARGO_TARGET_DIR=<ASCII> cargo test -p moworkshop-kernel --lib` | 内核全部单测（语法/媒体/echo_log/rgpj/export/perf/timeline/rules 及 `features/*/tests.rs`，当前 **214** 项） | 不依赖本地工程（除 `rgpj`/`export` 内少数用内置字符串的测试）；最常用 |
| `cargo test -p moworkshop-kernel --test snippets_context` | TAE 联想上下文矩阵（当前 **7** 项） | 可移植，CI 会跑 |
| `cargo test --workspace --lib` | kernel + server + cli/desktop（空）lib 单测（kernel 214 + server **40**） | 根 workspace 不包含 `src-tauri`；模块拆分后原测试路径保持不变（如 `perf::tests`） |
| `cargo test --workspace` | 额外编译 `crates/kernel/tests/*.rs` 集成测试 | `boardcast_parity.rs`/`echo_rgl_parity.rs` 依赖 `E:/...` 绝对路径与 golden，非本机/该目录会失败 |
| `cargo clippy --workspace --all-targets -- -D warnings` | 全 workspace 警告清零 | 包含测试 target；`check.py` 已集成 |
| `cargo test --release -p moworkshop-server --lib`（如有需要） | 服务端单测优化构建 | 通常 debug 即可 |
| `cargo build --release --manifest-path src-tauri/Cargo.toml` | 桌面宿主 | 独立 workspace；建议云端 MSVC 构建 |

## 6. CI 工作流对应

| 工作流 | 触发 | 主要检查/产物 |
|---|---|---|
| `.github/workflows/ci.yml` | push `tauri2` / PR / 手动 | 构建 WASM（`build_rules.py --online`）→ `cargo build --workspace` → `test_headless.py`/`test_smart.py`/`test_relink.py` → `cargo test -p moworkshop-kernel --lib` → `cargo build --release -p moworkshop-server` → 上传 server；另一 job 跑前端 JS 语法与 `test_scene_roundtrip.mjs`/`test_scene_flip.mjs` |
| `.github/workflows/codex-windows.yml` | push `codex/**` / 手动 | **4 个 job**：`core`（同源重建 WASM + release server/CLI，上传 `runtime-<sha>`）；`checks`（`cargo test --locked --workspace --lib --bins`（kernel 214 / server 40）+ `snippets_context`（7）+ 递归 `node --check` 165 个 JS + clippy + 皮肤/CSS 检查 + `contract_review.py`（148）+ `test_release_paths.py` + `test_ffmpeg_bundle.py`）；`regression`（**9 组矩阵**见下）；`desktop`（MSVC 构建 Tauri 2 便携包，`ci_windows.py --ffmpeg-dir src-tauri/resources --require-ffmpeg` + `test_ffmpeg_bundle.py --portable portable --export`，上传 artifact） |
| `.github/workflows/build-tauri.yml` | push `tauri2`（src-tauri/crates/frontend 变更）/ 手动 | 构建 WASM；`fetch_ffmpeg.py --dest src-tauri/resources` 后 `npx tauri build` MSI+NSIS（resources 携带 ffmpeg/ffprobe）+ 绿色版 exe + frontend + ffmpeg/ffprobe；`release_update.py` 发布 Release/更新清单；上传 artifacts |
| `.github/workflows/cloud-ui-shots.yml` | push `tauri2`（frontend/tools 截图脚本）/ 手动 | 云端起服务，跑 `ui_preview.py` + 可选 `ui_snapshot.py`/`ui_scene.py`，上传 `MoWorkshop-UI-Shots-*` |
| `.github/workflows/parity.yml` | push `tauri2`（tools/parity、crates、frontend、docs）/ 手动 / 每日定时 | 校验源码锁；生成清单/矩阵门禁；`run_cases.py`；`run_keyframes.py`；`ui_blink.py`；fuzz（push 60 / 夜间 200）并持久化台账；上传报告 |

## 7. 本地全量建议流程

```bash
# 0) 准备（Git Bash 示例）
export CARGO_TARGET_DIR="E:/moworkshop-build/target"
export MW_TEST_SERVER="E:/网页小工具/摸工坊/bin/moworkshop-server.exe"
export MW_TEST_FRONTEND="E:/网页小工具/摸工坊/frontend"
export MW_TEST_OUT="E:/moworkshop-build/test-out"

# 1) 纯领域回归（也可独立运行；check.py 已包含）
node tests/frontend/test_frontend_domain.mjs

# 2) 规则 WASM 与静态/单测门禁（含递归 JS 语法检查与纯领域回归）
py -3 tools/build_rules.py
py -3 tools/check.py

# 3) 构建并同步服务端（如改了 Rust）
py -3 tools/check.py --build-server

# 4) 真实服务 + 浏览器回归
py -3 tools/check.py --live

# 5) 按改动面追加：离线出片/配音/写回/舞台/图层等
py -3 -B tools/test_movie.py bin/moworkshop.exe frontend
py -3 -B tools/test_echo_layer_order.py
py -3 -B tools/test_stage_coordinates.py
py -3 -B tools/test_stage_editing.py
py -3 -B tools/test_free_workspace.py
py -3 -B tools/test_drag_gpu.py
py -3 -B tools/test_workspace_views.py
py -3 -B tools/test_richtext_rules_ui.py
py -3 -B tools/test_scene_ui.py
py -3 -B tools/test_round31.py  # 容器设置 20 项优化回归（含 1440×900/1100×720 与性能/无障碍基线）
py -3 -B tools/test_editor_enhancements.py
py -3 -B tools/test_headless.py bin/moworkshop.exe
```

> 若本地没有 Edge/Python 依赖或不想占盘，按 `docs/云端流程.md` 把截图/构建交给 GitHub Actions；`.github/workflows/codex-windows.yml` 已包含主要回归。注意 `check.py --live` 依赖本机 `bin/moworkshop-server.exe` 且 `test_stage_coordinates.py` 等脚本默认服务路径可能是历史构建，**务必设置 `MW_TEST_SERVER`**。

## 8. 已知测试缺口/维护提示

1. **前端语法与纯领域回归已入门禁**：`tools/check.py` 的 `check_js_syntax()` 递归扫描 `frontend/js/**/*.js`（当前 165 个脚本），默认步骤运行 `tests/frontend/test_frontend_domain.mjs`（当前 19 passes）；`.github/workflows/codex-windows.yml` 的 `stage` 组也运行 `node tests/frontend/test_frontend_domain.mjs` 及 `scene_roundtrip`/`scene_flip`/`coordinate_contract`/`kernel_rules`/`insert_anchor`/`native_chrome`/`bubble_font`。新增纯领域模块时记得补该测试的用例。
2. **`tools/ui_test.py` 文档说 17 项，实际 `main.js` 自检已到 20 项**；以输出标题/结果为准。
3. **默认服务器路径漂移**：多个浏览器测试脚本硬编码 `bin/摸工坊-*` 历史目录名；新构建后它们会跑旧 exe 或找不到文件。建议后续统一成 `MW_TEST_SERVER` 必填或 `bin/moworkshop-server.exe`。
4. **`test_richtext_rules_ui.py` 默认输出到 `交接文档/`**：CI/本地运行建议设置 `MW_TEST_OUT` 到临时目录，避免污染交接文档。
5. **绝对路径 parity 集成测试**：`crates/kernel/tests/{boardcast_parity,echo_rgl_parity}.rs` 与 `tools/parity` 依赖本机原版参考/私有工程；开源/新机器上应只跑 lib 单测与可移植用例（`snippets_context` 等）。
6. **`contract_review.py` 是静态字符串/结构断言**：它只能防「前端又各自解释」的典型回退，不能替代真实浏览器回归；修改共享规则时两者都要跑。
8. **第三十一轮前端优化回归**：`tools/test_round31.py` 覆盖容器设置舞台预览/多选批量/增量卡片/筛选收藏/拖拽/缺失素材/空态模板/系统容器独立统计/响应式/UIState/命令面板/性能无障碍；输出 `METRIC 容器列表…` 供 CI 日志追踪大列表筛选耗时与滚动保持。
7. **模块化拆分已到第 44 轮**：前端 8 个 `features/<area>/` 目录、Rust 内核/服务端薄门面与 `#[path]` 子模块已落地；`tools/contract_review.py` 的 `_BUNDLES` 同时读取控制器+feature 目录，新增 feature 模块必须登记，否则静态断言会漏读。新增/移动文件按 `docs/FILE_MAP.md`、`docs/modules/*.md`、`docs/维修手册.md` 维护清单并同步检查 `tools/check.py`、`tools/cloud_branch.py`、`tools/cloud_regression.py`。
8. **云端上传清单边界**：`tools/cloud_branch.py` 自动上传 `crates/*/src/**`、`frontend/{js,css,skins}/**`、`skills/**/*.md`、`docs/**/*.md`；**新增测试/工具/夹具仍必须显式加入 `FILES`，二进制加入 `BINARY`**。

### Spine 立绘回归

`python tools/test_spine.py` 使用 `MW_TEST_SERVER` 和 `MW_TEST_FRONTEND` 指定服务与前端目录。默认启动 Edge，测试自行生成两套皮肤和三个动作。`MW_SPINE_SAMPLE` 可指定含 IDLE、LAUGH、HATE 的九动作 3.7 本地文件夹，用完清除该变量。云端 editor 使用合成素材。覆盖取消、错误提示、批量导入、差分修改与撤销、保存重开、CRC、连续对白、短过渡、反向拖动、切出回场、演出台和 `movieFrame` 三帧比较。比较离线页和舞台裁剪区通道总和，并单独验证回看骨骼与逐通道平均绝对差。未调用视频编码器。


`python -X utf8 -B tools/test_spine_compat.py` 在同一 Edge 页面轮换六组版本，覆盖中文、斜杠、括号、空格、无初始附件、组合皮肤、图层固定和隐藏、多目录同名贴图、多图集配对、PNG v2、物理回看与运行库 SHA256。默认使用合成素材。可设置 `MW_SPINE_FIXTURES` 指向含 `3.8`、`4.0`、`4.1`、`4.2`、`4.3` 五个子目录的本地目录，每组放 `spineboy-pro.json`、`spineboy-pro.skel`、`spineboy.atlas`、`spineboy.png`。测试不下载素材。结果在 `qa-report/spine-compat.json` 和 `qa-report/spine-compat-window.png`。4.3 实物验证版本为 4.3.75-beta。

`tools/test_spine.py` 还可用 `MW_SPINE_VERSION` 切换合成骨骼版本，如 `4.2.22`、`4.3.75-beta`。云端 editor 组登记 `spine` 与 `spine_compat`，不带个人素材。实际运行前设置 `MW_TEST_SERVER`、`MW_TEST_FRONTEND` 并使用独立的临时工程目录。


## 第三十四轮 · 演出与独立编排

`tools/test_round34.py` 在云端 editor 组运行。覆盖双来源切换、撤销、另存重开、六组演出、叠加、多人发言、常驻主角、Tab 及取消。`tools/test_scene_ui.py` 校验明确应用前不改原行。

## 6. 第四十三轮（2026-12-24）回归与云端全量

本地聚焦验证（改气泡/文字/字体/预览时）：

```bash
node tests/frontend/test_frontend_domain.mjs          # 19 passes（含 font-metrics / echo-text）
py -3 -B tools/contract_review.py                     # 148 passed, 0 failed
py -3 -B tools/check.py --no-clippy --no-tests        # JS 97 个脚本语法
export MW_TEST_SERVER="<当前构建>/moworkshop-server.exe"
export MW_TEST_FRONTEND="<repo>/frontend"
export MW_TEST_OUT="E:/mw-build/test-out"
py -3 -B tools/test_bubble_echo_parity.py
py -3 -B tools/test_stage_coordinates.py
py -3 -B tools/test_free_workspace.py
py -3 -B tools/test_movie.py "<当前构建>/moworkshop.exe" "<repo>/frontend"
```

云端全量由 `.github/workflows/codex-windows.yml` 执行：4 个 job（core / checks / regression / desktop），regression 矩阵 9 组（editor, stage, cli, parity, ui, bench, audit-echo, audit-macos, audit-studio）。`stage` 组包含 `bubble_echo_parity`；`test_system_containers.py` 已上传但未列入矩阵，需要本地单独跑或后续补入。新增测试/夹具必须加入 `tools/cloud_branch.py` 的 `FILES`（二进制加入 `BINARY`），分组登记在 `tools/cloud_regression.py`。


## 9. 第四十四轮（2026-12-24）模块化回归与云端全量

本地最小验证（只改文档也跑）：

```bash
node tests/frontend/test_frontend_domain.mjs          # 19 passes
py -3 -B tools/contract_review.py                     # 148 passed, 0 failed
py -3 -B tools/check.py --no-clippy --no-tests        # JS 语法 165 个脚本
```

本地全量/聚焦（改前端/内核/服务端后）：

```bash
# Rust：kernel 214、snippets_context 7、server 40（CARGO_TARGET_DIR 用纯 ASCII）
CARGO_TARGET_DIR=E:/moworkshop-build/target cargo test -p moworkshop-kernel --lib
CARGO_TARGET_DIR=E:/moworkshop-build/target cargo test -p moworkshop-kernel --test snippets_context
CARGO_TARGET_DIR=E:/moworkshop-build/target cargo test -p moworkshop-server --lib
py -3 -B tools/check.py                               # clippy + workspace lib 单测 + 全部门禁
export MW_TEST_SERVER="<当前构建>/moworkshop-server.exe"
export MW_TEST_FRONTEND="<repo>/frontend"
export MW_TEST_OUT="E:/mw-build/test-out"
py -3 -B tools/test_bubble_echo_parity.py             # 上一轮新增，保留在 stage 组
py -3 -B tools/test_stage_coordinates.py
py -3 -B tools/test_movie.py "<当前构建>/moworkshop.exe" "<repo>/frontend"
```

- **contract_review `_BUNDLES` 规则**：`tools/contract_review.py` 的 `_BUNDLES` 把控制器/门面路径映射到对应 feature 目录；`read()` 读取原文件后会追加该目录下所有同类文件（`.js` / `.rs`）参与静态断言。第 44 轮登记的 bundle 包括 `stage.js`→`features/stage`、`echo-normal.js`→`features/echo-normal`、`timeline.js`→`features/timeline`、`dialogs.js`→`features/dialogs`、`rgl-editor.js`→`features/editor`、`avg-studio.js`→`features/avg-studio`、`perf-stage.js`→`features/perf`，以及 `export.rs`/`interactive.rs`/`timeline.rs`/`rgpj.rs`/`boardcast.rs`/`echo_log.rs`/`syntax.rs`/`snippets.rs`/`importer.rs`、`features/perf/{catalog_build,show,apply}.rs` 和 `crates/server/src/lib.rs`→`crates/server/src`。新增模块不登记就会出现「断言读不到代码」的假通过/假失败。
- **云端 workflow（4 job / 9 组）**：`.github/workflows/codex-windows.yml` 的 `core`（构建 WASM + release server/CLI）→ `checks`（Rust 测试、递归 JS 语法、clippy、皮肤/契约/发布路径/FFmpeg 检查）→ `regression` 矩阵 9 组：`editor`（编辑器/UX/图层顺序/多轮回归/Spine/长文本/标签/GIF 等）、`stage`（`richtext_rules_ui`、`stage_coordinates`、`bubble_echo_parity`、`stage_editing`、`free_workspace`、`drag_gpu`、`scene_ui`，并执行领域回归 19 + 规则/坐标/场景/插入/桌面/气泡字体 mjs）、`cli`（headless/smart/relink/dubbing/rgpj_copy/movie）、`parity`（parity_text_prefs + verify_lock/run_cases/run_keyframes/ui_blink）、`ui`（ui_test + ui_a11y + 皮肤矩阵）、`bench`（preview_realtime 与 baseline 对比）、`audit-echo` / `audit-macos` / `audit-studio`（各皮肤明暗视觉审计）→ `desktop`（MSVC Tauri 便携包 + 内置 FFmpeg 验证）。`test_system_containers.py` 已上传但未列入矩阵，需本地单独跑或后续补入。
- **云端上传与最新验证**：`tools/cloud_branch.py` 自动收录 `crates/*/src/**`、`frontend/{js,css,skins}/**`、`skills/docs` 的 Markdown；新增测试/夹具仍必须显式 `FILES`/`BINARY`，分组登记在 `tools/cloud_regression.py`。第三轮云端 run `51427436341`（分支 `codex/daybreak-20261223-201038-d9d9623`，提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 作业通过。
- **拆分/登记硬规则**：新增复杂功能必须解耦到 `frontend/js/features/<area>/<topic>.js`（IIFE + `MW.Features.<Area>.createX(ctx)` 工厂，控制器只做状态/编排）或 Rust `features/<area>/*` 子模块（`#[path]` + 门面 `pub use`），保留公开入口，并同步 `index.html`/`movie.html`、`FILE_MAP`、模块文档、`docs/维修手册.md`、`contract_review.py` `_BUNDLES`、测试与云端清单；共享规则 revision 7 文件（`rules/richtext/layout/model/media/motion/formulas.rs`）未拆，不得随意移动。

## 10. 第四十五轮（2026-12-24）UI/交互回归与云端登记

新增 `tools/test_round45_ui_ae.py`（3 条独立用例，失败信息直接打印并抛出）：

- `test_material_library`：素材库页签顺序为 当前图层使用预览/角色立绘/场景/音频素材/视频/特效箱子；角色总立绘为折叠树 + 展开头像网格且无「快速插入」；场景页无「镜头与天气」、特效箱子有镜头与天气/常驻演出特效且无对话框设计入口；音频无重复二级标题；演出台 HUD/提示/角标/颗粒装饰已移除。
- `test_persistent_effect_insert`：特效箱子点击常驻演出特效，插入一条 `<fx:...>` 行到当前句。
- `test_ae_timeline_and_adjustment`：容器界面内置模板条点击加载模板；容器时间轴展开属性行（位置 X/Y、缩放、旋转、不透明度）；小时钟开启生成 `layer.extra.animTracks.x`、改值插值/点可跳帧、`compose` 编码/解码往返保留旧 `layer.keys`；关闭小时钟删除独立轨道并冻结；添加调整图层（`type=效果`、`fx=adjust.layer`、`target=0`）、6 个参数控件、参数往返与渲染像素变化。

登记与运行：

```bash
# 服务/前端默认经 release_paths 定位；测当前工作树建议显式指定
export MW_TEST_SERVER="<当前构建>/moworkshop-server.exe"
export MW_TEST_FRONTEND="<repo>/frontend"
py -3 -B tools/test_round45_ui_ae.py
```

- `tools/cloud_branch.py` 的 `FILES` 已加入 `tools/test_round45_ui_ae.py`；`tools/cloud_regression.py` 的 `editor` 组脚本清单已加入 `round45_ui_ae`（`tools/cloud_regression.py editor` 可单独跑该组）。
- 静态门禁沿用：`py -3 -B tools/check.py --no-clippy --no-tests`（递归 JS 语法当前 168 个脚本，含 `features/library/material-panels.js`、`features/composer/timeline-props.js`、`features/stage/scene-prop-tracks.js`）、`py -3 -B tools/contract_review.py`（148 项）、`node tests/frontend/test_frontend_domain.mjs`（19 passes）。


## 11. 第四十六轮（2026-12-24）Tab 固定尺寸 / 互动立绘归一化 / 退场预设

新增 `tools/test_round46_ui_interactive.py`（3 条用例，独立临时服务/临时工程于 `.build-tmp`）：

- `test_tab_popup_fixed`：打开脚本编辑器，连续 `ArrowDown` 切换 14 个补全项，断言 `#rglPopup` 尺寸恒为 360×360（视口允许时）、`#rglPopupDoc` 高 104 且说明文本有变化；再走设置指令补全写出 `<设置:默认互动退场>:<淡出=>`，核对 `CommandZh.show/read` 与命令文档存在。
- `test_interactive_normalization_and_manual`：用 `char:liu`/`char:cui` natural 媒体与 `<interactive:turn>:on` 编译，断言座位 `x=460/1460,y=1080,anchor=interactive-bottom` 且 `FrameLayout.box()` 可见区底部中心在座位、可见高度=`1000×scale`、不越界；切到普通模式 Animation 属性面板确认「互动定位微调」三字段默认值，写回 `interactive_dx=120, interactive_dy=-40, interactive_scale=0.5`，再切回专业模式验证媒体文本持久化、`PortraitNorm.manual` 与盒子中心/底边/高度变化。
- `test_interactive_exit_preset`：以 `<set:interactive_exit_method_default>:<fade=12>` 等脚本验证退场精灵 `weaken=exit:fade`/`exit:slide`/`exit:slidefade`、`exitDur/exitDx` 与 `ivState` 偏移/透明度；验证 `<interactive:turn>:exit=slide` 覆盖、`<interactive:turn>:exit=default` 回退全局预设、缺省旧行为 `slidefade`、以及 `<replace>` 直接替换不出现退场精灵。

登记：`tools/cloud_branch.py` 的 `FILES` 已加入 `tools/test_round46_ui_interactive.py`；`tools/cloud_regression.py` 的 `editor` 组已加入 `round46_ui_interactive`。静态门禁：`py -3 -B tools/check.py --no-clippy --no-tests`（169 个 JS 脚本）、`py -3 -B tools/contract_review.py`（148 项）、`node tests/frontend/test_frontend_domain.mjs`（19 passes）。

## 11. 第四十七轮（2026-12-24）演出台 AE 化回归

新增 `tools/test_round47_stage_ae.py`（3 条用例）：

- `test_compat_and_components`：旧 `<compose>` 解码/pose/framePlan/encode 往返；`ScrubNumber.evalExpr/parseNumber` 算式与 clamp；`RackHall.wireframeHTML` 输出座位线框；`AePanels.motionPresets/motionKeys`；逐属性 `animTracks` 不破坏默认 pose。
- `test_rack_hall`：首页实体/系统/模板分区；系统模板线框 `.cr-wire` 在 hover 后启用 CSS animation（含 0.4s 延迟）；`.cr-status.on` 已上场徽标；点击「三人交替设置与预览」模板创建/聚焦系统容器、`?` 帮助与无 `.cr-sys-doc`；数值参数算式回车、悬浮拖动实时更新 `data-sys-line`。
- `test_comp_tabs_timeline_and_fx`：双击容器卡打开独立合成标签、切换/关闭/重新打开；时间轴展开、独奏 `framePlan`、混合模式、父级分组绑定、双击改名同步标签；关键帧右键缓动菜单；逐属性数值拖动只占一个撤销点且单次撤销回到原值、算式输入；动作预设写关键帧并显示 `#cmMotionPath`；9 个控制点/锚点拖动缩放；滚轮缩放与空格平移/重置；特效卡片折叠、参数修改、参数码表 `extra.animTracks.params.value` 开/关、拖拽排序。

运行与云端登记：

```bash
py -3 -B tools/test_round47_stage_ae.py   # 经 release_paths 选当前构建；测试全部经云端执行
```

- 已加入 `tools/cloud_branch.py` 的 `FILES`（`tools/test_round47_stage_ae.py`）与 `tools/cloud_regression.py` 的 `editor` 组；无需新增二进制夹具或 Rust/WASM 构建。
- 本轮静态口径：`py -3 -B tools/contract_review.py` 148 passed；`py -3 -B tools/check.py --no-clippy --no-tests` 通过（JS 语法 173 个脚本、CSS 契约/皮肤/语义/发布路径/模板兼容/前端领域回归全过）。
