# 开发、测试与发布（本地 / 云端 / 成品核验）

> 来源：`docs/testing.md`、`docs/云端流程.md`、`.github/workflows/*.yml`、`tools/check.py`、`tools/cloud*.py`、`tools/ci_windows.py`、`tools/release_update.py` 与 2026-12-16/17/18/24 交接。命令按当前工作树核对；测试数量为 **2026-12-24 基线**（第44轮：契约 148、前端纯领域 19、kernel 214、server 40、snippets_context 7；第45轮工作树 JS 语法 **168**，新增测试 `test_round45_ui_ae.py`），会随开发变化，**以实际运行结果为准**。

## 1. 环境与 Windows 本机坑（先读，能省一半时间）

| 项 | 规则 |
|---|---|
| Python 启动 | 用 `py -3 -B`（或 `py -3.12 -B`）；不要只写 `python`（可能是商店别名/不同解释器）；不要用 `python -O`（`script_roundtrip.py` 检查 assert 可用）；`PYTHONUTF8=1` 可避免 Windows 终端 GBK 编码报错 |
| Cargo target | 仓库路径含中文（`E:\网页小工具\摸工坊`），GNU `ld` 常失败 → 必须 `CARGO_TARGET_DIR` 纯 ASCII（如 `E:/moworkshop-build/target`、`~/.cargo-target-mw`、`C:/moworkshop-target` 或 `%LOCALAPPDATA%\moworkshop-target`）；`check.py` 会自动挑纯 ASCII 目录 |
| MinGW dlltool | 根 workspace 的 `windows` crate 需要 `dlltool.exe`（`C:/mingw64/mingw64/bin`、`C:/msys64/mingw64/bin` 等）；`check.py` 自动加入 PATH；否则 `cargo build` 链接失败 |
| Tauri | `src-tauri` 是独立 workspace；本机常缺 MSVC CRT `stdarg.h` 或 GNU dlltool 失败，**正式构建走云端 MSVC**（`codex-windows.yml`/`build-tauri.yml`）；不要本地硬编 |
| Node | 仓库无 `package.json`；`.mjs` 原生 ESM 直接 `node tools/xxx.mjs`；建议 Node 20+；`ui_live.mjs`/`ui_audit --live` 需要 Node 22+（自带 WebSocket）；CI 用 Node 22/24 |
| Playwright / Edge | 多数 `.py` 浏览器回归用 `playwright.sync_api` + `pw.chromium.launch(channel='msedge', headless=True)`（用系统 Edge，一般无需 `playwright install chromium`）；`ui_test.py`/`ui_snapshot.py`/`test_chat_window.mjs` 直接找 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` 或 `C:\Program Files\Microsoft\Edge\Application\msedge.exe`；装依赖：`py -3 -m pip install playwright` |
| 环境变量 | 见下表；**脚本默认 `MW_TEST_SERVER` 多指向历史 `bin/摸工坊-*`**，每次显式设置；`test_free_workspace.py`、`test_richtext_rules_ui.py` 直接 `os.environ['MW_TEST_SERVER']`（不设 KeyError） |
| 临时目录 | 测试临时工程/截图建议放 `E:/moworkshop-build/...` 或仓库 `.build-tmp`（不占 C 盘）；浏览器 profile `.ui-test-profile`、`.ui-snap-profile`、`.ui-live-profile-*` 等不要提交；`check.py --live` 结束会清理 `.ui-test-profile` |
| `py -3` 与 `check.py` | `check.py` 内部用 `sys.executable` 调子脚本，因此用 `py -3 tools/check.py` 启动即可；若 `ROOT` 非 ASCII 且未设 target，它自动选 ASCII target |
| 真实工程 | `D:\跑团\...`、`内部测试/...` 只读；测试用隔离工程/临时副本；`test_rgpj_copy.py` 只在临时服务样本上写回 |
| 不下载工具链 | 历史约定：本机未新增工具链；Rust/WASM/MSVC 任务尽量用现有缓存或云端 CI；不要把编译缓存写 C 盘；不要绕过被政策阻止的删除动作 |

**环境变量：**

| 变量 | 用途/示例 |
|---|---|
| `MW_TEST_SERVER` | `E:/网页小工具/摸工坊/bin/摸工坊-导出命名与滚动修复-20261223/moworkshop-server.exe（或刚解压的云端包目录）`；或 `check.py --build-server` 同步的 `bin/moworkshop-server.exe` |
| `MW_TEST_FRONTEND` | `E:/网页小工具/摸工坊/frontend`（或成品目录的 `frontend`） |
| `MW_TEST_OUT` | 截图/输出临时目录；**务必设置**避免 `test_richtext_rules_ui.py` 默认写 `交接文档/验收截图-...` |
| `MW_TEST_DOC` | `test_free_workspace.py` 可选：指定 `project.json` 夹具（覆盖默认合成断言） |
| `MW_BROWSER` | 离线出片指定 Edge/Chrome 绝对路径（服务端 `movie.rs`） |
| `MW_FFMPEG` | 离线出片指定 ffmpeg 绝对路径 |
| `GITHUB_TOKEN` / `GH_TOKEN` | 云端脚本/发布令牌（只进程内；不落盘/不打印/不写进 URL） |
| `CARGO_TARGET_DIR` | 纯 ASCII target 目录 |
| `MW_RULES_URL` | 可选：`node tools/test_kernel_rules.mjs` 与运行中 `/api/rules` 做双端对比（`http://127.0.0.1:<port>`） |

## 2. 改动面 → 测试矩阵

| 改动面 | 最小验证（快） | 完整/浏览器验证 |
|---|---|---|
| 只改文档/注释 | `py -3 -B tools/check.py --no-clippy --no-tests`（仍跑皮肤/契约/规则/纯领域/JS 语法） | 同上；涉及皮肤时加 `ui_audit`/截图 |
| 前端 JS（含 `shared/domain/infra/features`） | `node --check <file>`；`py -3 -B tools/check.py --no-clippy --no-tests`（递归 **168** 脚本 + **19** 纯领域） | 相关 `.mjs` 源码断言 + `tests/frontend/test_frontend_domain.mjs` + `contract_review.py`（148）+ `ui_test.py --base ...` + 对应浏览器脚本 |
| 拆分/新增前端 feature 或 Rust 门面模块 | `node --check` 新文件；`py -3 -B tools/contract_review.py`（`_BUNDLES` 覆盖）；`cargo clippy --workspace --all-targets -- -D warnings`（Rust） | `check.py` 全门禁 + 对应浏览器回归；同步 `docs/FILE_MAP.md`、`docs/modules/refactor-module-map.md`、`docs/维修手册.md`（若存在）、`index.html`/`movie.html`；新测试/夹具进 `cloud_branch.py` FILES/BINARY 与 `cloud_regression.py` |
| CSS/皮肤 | `skin_registry.py --check`；`skin_lint.py --strict --warn-as-error` | `py -3 -B tools/check.py`；`ui_audit.py --live`（6 组皮肤×明暗）；`ui_a11y.py`；`ui_preview.py` |
| Rust 内核纯逻辑 | `CARGO_TARGET_DIR=<ASCII> cargo test -p moworkshop-kernel --lib` | `cargo clippy --workspace --all-targets -- -D warnings` + `cargo test --workspace --lib` + 契约/浏览器回归 |
| 共享规则（`rules.rs`/`richtext.rs`/`layout.rs`/`model.rs`，及影响其语义的 `domain/layers.rs`） | `py -3 -B tools/build_rules.py` → `node tools/test_kernel_rules.mjs`、`test_coordinate_contract.mjs`、`test_scene_flip.mjs`、`test_scene_roundtrip.mjs` | + `contract_review.py`、`test_richtext_rules_ui.py`、`test_echo_layer_order.py`、`ui_test.py`、必要时重建 server/云构建 |
| 服务端/API/打包/写回 | `cargo test -p moworkshop-server`（或 `--workspace --lib`） | `test_headless.py`、`test_relink.py`、`test_smart.py`、`test_rgpj_copy.py`、`script_roundtrip.py`、`ui_test.py` |
| 舞台/坐标/图层/编辑器增强 | `node tools/test_coordinate_contract.mjs`；`py -3 -B tools/contract_review.py` | `test_stage_coordinates.py`、`test_stage_editing.py`、`test_free_workspace.py`、`test_echo_layer_order.py`、`test_editor_enhancements.py`、`test_drag_gpu.py`、`test_scene_ui.py`、`test_workspace_views.py` |
| 导出/离线出片 | `cargo test -p moworkshop-kernel --lib`（export/rgpj）+ `test_headless.py` | `test_movie.py`、`test_headless.py`、`script_roundtrip.py`、`test_rgpj_copy.py`、`test_command_zh.mjs` |
| 语音/配音 | `cargo test -p moworkshop-server --lib dubbing` | `test_dubbing.py`（本机 Windows 语音包）/ `test_headless.py` 的 voices/voice_plan/synthesize |
| 桌面宿主/CLI | `moworkshop.exe --help` / `tools` 冒烟 | `tools/ci_windows.py`（隔离服务 + 单窗 `--self-check` + 便携目录）；云端 Windows workflow |
| 回声复刻/parity | `node tools/test_kernel_rules.mjs`；`test_headless.py` | `tools/parity/` 套件（需 Echo 快照/本机源码依赖，或 CI `parity.yml`） |
| 全量门禁 | `py -3 -B tools/check.py` | `py -3 -B tools/check.py --live`（必要时先 `--build-server`） |

## 3. 统一门禁 `tools/check.py`

当前实现（`tools/check.py`）默认顺序：
1. 设置 ASCII `CARGO_TARGET_DIR`（若需要）与 PATH（`~/.cargo/bin`、MinGW dlltool 路径）。
2. 顺序运行：
   - `py -3 -B tools/ui_skin/skin_registry.py --check`
   - `py -3 -B tools/ui_skin/skin_lint.py --strict --warn-as-error`
   - `py -3 -B tools/contract_review.py`（当前 **148 passed / 0 failed**；`_BUNDLES` 把控制器/门面与 `features/` 合并读取）
   - `py -3 -B tools/test_release_paths.py`（发布目录定位/环境变量优先级）
   - `node tools/test_scene_roundtrip.mjs`
   - `node tools/test_scene_flip.mjs`
   - `node tools/test_coordinate_contract.mjs`
   - `node tools/test_kernel_rules.mjs`
   - `node tests/frontend/test_frontend_domain.mjs`（**19 passes**）
   - 递归 `node --check frontend/js/**/*.js`（当前 **168** 个脚本，含 `features/` 子目录）
   - `cargo clippy --workspace --all-targets -- -D warnings`
   - `cargo test --workspace --lib -- --test-threads=4`（第44轮基线：kernel **214** + server **40**；另有 `-p moworkshop-kernel --test snippets_context` **7**）
3. 参数：
   - `--no-clippy` / `--no-tests`：跳过对应 Rust 步骤；
   - `--build-server [--release]`：`cargo build -p moworkshop-server` 并复制到 `bin/moworkshop-server.exe`；
   - `--live`：复制 `projects/` 到临时目录、随机端口起临时服务（未指定时经 `tools/release_paths.py` 自动选最新 `bin/摸工坊-*` 发布目录的服务，或由 `MW_TEST_SERVER` 覆盖），依次跑 `ui_test.py --base`、`node tools/test_command_zh.mjs <port>`、`script_roundtrip.py --port`、每套皮肤/明暗 `ui_skin/ui_audit.py --live`、`ui_skin/ui_a11y.py`；Windows 下再用 `MW_TEST_SERVER=<server_exe>`/`MW_TEST_FRONTEND=frontend` 跑 `test_stage_coordinates.py`；
   - `--audit-skin <id> [--audit-theme light|dark] [--audit-only <view>]`：只对指定皮肤跑视觉审计（同样走 `release_paths` / 环境变量解析服务）。

注意：`--live` **不**跑所有新浏览器回归（`test_echo_layer_order`/`test_editor_enhancements`/`test_editor_ux`/`test_stage_editing`/`test_free_workspace`/`test_drag_gpu`/`test_scene_ui`/`test_movie` 等需另跑或云端 workflow 跑）；改了 Rust 先加 `--build-server` 或显式 `MW_TEST_SERVER` 指向新构建。

## 4. 测试工具与脚本速查

### 4.1 源码/纯 Node（无浏览器、无服务）

| 脚本 | 覆盖 | 运行 |
|---|---|---|
| `tests/frontend/test_frontend_domain.mjs` | `shared/utils`、`domain/media-codec`、`domain/font-metrics`、`domain/echo-text`、`domain/canvas-fit`、`domain/stage-math`（含眨眼/静默口型）— 19 例 | `node tests/frontend/test_frontend_domain.mjs`；Node vm + 假 window，不依赖 DOM/服务/WASM |
| `tools/test_kernel_rules.mjs` | WASM revision 与共享 Rust 源码 FNV 一致；textStyle、richText（含图标）、模板 decode/encode/未知字段/retime/分组环/翻转/坐标/缓动 golden；可选 `MW_RULES_URL` 与原生 `/api/rules` 逐项 parity | 需已构建 WASM + `tools/rules_harness.mjs`；`node tools/test_kernel_rules.mjs` |
| `tools/test_scene_roundtrip.mjs` | 模板 v1 未知字段/未来字段/未知效果往返保留 | 需 WASM；`node ...` |
| `tools/test_scene_flip.mjs` | 翻转轨道 x/y 独立、离散切换、裁剪/变速 | `node ...` |
| `tools/test_coordinate_contract.mjs` | `fit`/`fromClient` 10000 次随机往返与边界、气泡状态保护 | `node ...` |
| `tools/test_bubble_font.mjs` | 常驻气泡位置/媒体预览字体源码断言 | 纯 Node 读源码 |
| `tools/test_insert_anchor.mjs` | 剧本插入锚点（开头插入不跳末尾） | 纯 Node 读源码 |
| `tools/test_native_chrome.mjs` | 桌面严格/浏览器调试/`defaultPrevented` 让路/拖文件 | Node vm |
| `tools/contract_review.py` | 148 项静态语义契约（内核真值字段 + 前端消费点） | 纯 Python 读源码；`py -3 -B tools/contract_review.py` |
| `tools/test_release_paths.py` | `release_paths.py` 发布目录排序/过滤/环境变量优先级/错误提示 | 纯 Python 临时目录 |
| `tools/sync_skill.py` | 维护技能仓库副本 ↔ 用户技能目录镜像同步（`--check` 只校验不写） | `py -3 -B tools/sync_skill.py --check` |
| `tools/ui_skin/skin_registry.py` | 扫描 `frontend/skins/*/skin.json` 生成 `frontend/skins/index.js`；`--check` 校验 | 改/删皮肤后先跑生成再 check |
| `tools/ui_skin/skin_lint.py` | 六项样式契约：层归位/结构纯净/组件纯净/皮肤 token 齐全/迁移收尾/皮肤钩子 | 门禁用 `--strict --warn-as-error` |
| `tools/audit_features.py` | 生成源码索引/覆盖清单（非验收结论） | `py -3 -B tools/audit_features.py` |
| `tools/build_rules.py` | 构建 WASM（非测试） | 见 §5 |
| `tools/make_scene_impact.py` | 生成内置 `impact.webm`（需 Pillow+ffmpeg） | 非日常 |

### 4.2 无头 CLI / 服务端回归（不需要浏览器/HTTP）

所有脚本参数按当前源码核对；用**当前成品目录**的可执行文件，别用旧 `bin/moworkshop.exe`（可能是 30 工具）。

| 脚本 | 测什么 | 用法 |
|---|---|---|
| `tools/test_headless.py` | 离线 CLI/MCP 契约：全部工具（31）、99 请求/98 响应、确定性输出、编辑/导出/还原/写回保护/`ifRevision`/错误码、两轮规范化 transcript 逐字节一致 | `py -3 -B tools/test_headless.py <moworkshop.exe>`；临时目录运行 |
| `tools/test_relink.py` | 素材找回：缺失检测、候选、选择应用、副本另存、不改原件 | `py -3 -B tools/test_relink.py <moworkshop.exe>` |
| `tools/test_smart.py` | 智能建项：预览、`planId`、多集 `.rgpj`、并发、拒绝覆盖 | `py -3 -B tools/test_smart.py <moworkshop.exe>` |
| `tools/test_dubbing.py` | 本机语音/Beats/云端 mock 合成 WAV、切片/音量等（需 Windows 中/英语音包） | `py -3 -B tools/test_dubbing.py <moworkshop.exe>` |
| `tools/test_movie.py` | 离线出片：选段帧数/音轨/字幕/全局媒体/组合曝光 MP4 vs PNG/MP4 黑白蒙版图层与逐槽位过滤（默认黑底、槽位单选、仅背景、全关、缺省背景关闭）/错误保护/不覆盖原件/清理临时目录；需 ffmpeg+ffprobe+Edge/Chrome | `py -3 -B tools/test_movie.py <moworkshop.exe> [frontend]`；临时目录 |
| `tools/test_rgpj_copy.py` | `.rgpj` 写回/备份/同名保护/重开（只在临时服务样本上） | `py -3 -B tools/test_rgpj_copy.py <便携目录>`（脚本拼 `moworkshop-server.exe` 与 `frontend/`；**不是 exe 路径**） |
| `tools/script_roundtrip.py` | 剧本双向互转（扩展指令/标记注释/行号/回声兼容，只读服务）；`--check-echo` 需本机回声源码 | 先起服务：`py -3 -B tools/script_roundtrip.py --port <port>`；勿 `-O` |
| `node tools/test_command_zh.mjs <port>` | 中文指令视图 ↔ 内核语法（117 效果/458 字段/577 选项/13 命令） | 需运行中服务 |

### 4.3 真实浏览器回归（Playwright + Edge / 直接 Edge）

这些脚本通常自起临时服务（用 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 与临时 `projects`），不覆盖用户工程。未设置环境变量时经 `tools/release_paths.py` 自动选最新 `bin/摸工坊-*` 发布目录（需含服务可执行文件与 `frontend/`）；**要测当前改动时仍建议显式设置环境变量指向新构建**。

| 脚本 | 覆盖 | 备注/默认路径 |
|---|---|---|
| `tools/test_stage_coordinates.py` | 预览边界、气泡坐标、演出台右键、DPR 1/1.25/2、三皮肤两主题三窗口 162 组 | `check.py --live` 会跑；默认走 `release_paths` |
| `tools/test_stage_editing.py` | 专业画布：坐标可视化/构图只读检查/吸附/多选组合变换/锁定/副屏 | 默认走 `release_paths` |
| `tools/test_free_workspace.py` | 自由工作区画布位置/拖动/布局切换/原稿定位 | 默认走 `release_paths`；`MW_TEST_DOC` 可换夹具；`MW_TEST_OUT` 存截图 |
| `tools/test_drag_gpu.py` | 工作区拖拽浮签/落点/标签重排/分隔线/浮窗、舞台实时坐标、GPU 默认值与开关持久化 | 默认走 `release_paths` |
| `tools/test_echo_layer_order.py` | 6 项：层序契约 + 普通模式角色预览 + 气泡字体 + 舞台真实逐槽位绘制（默认/气泡在下/夹层/缺层） | 默认走 `release_paths`；需含最新 `assign_scene_layers`/`EchoOrder` 的服务端 |
| `tools/test_editor_enhancements.py` | 3 项：绿色矩形框+四角+适配画布；无 MOV 选项的 MP4 黑白蒙版/Alpha 图层勾选与逐槽位禁用；10 角色/8 常驻槽位编译/时间轴/舞台 | 默认走 `release_paths`；`MW_TEST_OUT` 存截图 |
| `tools/test_editor_ux.py` | 3 项：填充画布/恢复适配前位置/撤销清空；图层面板槽位徽标；时间轴图层隐藏/聚焦/持久化 | 默认走 `release_paths`；需新前端与含 `layer` 字段的服务端 |
| `tools/test_editor_fixes.py` | 6 项：AVG 方括号/源码/剧本列表/时长、专业卡片+默认主题、素材箱选择/替换、时间轴定位/Ctrl+K/Delete、背景视频裁切起点、超级键抠像/循环/检查器 | 默认走 `release_paths`；必须新服务端+工作区前端；已进 CI 与云上传清单 |
| `tools/test_editor_round8.py` | 5 组：默认主题跟随系统；共享卡片/多角色“旁白，山崎”/右键定位；AVG 下方面板移除；层级轨道分组/全轨道/zorder 排序联动；拖入默认 3 秒+左右边缘裁剪并同步剧本/卡片 | 默认走 `release_paths`；需含背景/音乐显式 hold 的新服务端；已进 CI 与云上传清单 |
| `tools/test_editor_round9.py` | 8 条：卡片声音条目；时间轴音效实际长度；演出台结尾还原；效果栏目带预设；素材库拖入 / 改名 / 删除；倍速 3×；定位到各自源码；各模式位置记忆 | 默认走 `release_paths`；已进云端 `editor` 回归组与云上传清单；每条独立跑，失败截图进 `qa-report/` |
| `tools/test_workspace_views.py` | 三专业视图、窄屏 900×560、三皮肤、首页/视频库/AVG 分段/右键轨道等 | 默认走 `release_paths` |
| `tools/test_richtext_rules_ui.py` | 富文本/描边/对齐/字体卡片真实浏览器回归 | 默认走 `release_paths`；`MW_TEST_OUT=交接文档/验收截图-...` 时务必指向临时目录 |
| `tools/test_scene_ui.py` | 演出台翻转/容器淡入/单句淡入/稳定 ID/复制/大工程/调色像素 | 默认走 `release_paths`；偶发瞬时失败先重试/看日志 |
| `tools/test_round45_ui_ae.py` | 第45轮：素材库页签/角色折叠树/音频直出/特效箱子与常驻特效插入；演出台 HUD/提示/角标/颗粒移除；容器时间轴 AE 逐属性关键帧（播种/插值/点跳帧/编解码/冻结）；调整图层（参数/往返/像素变化）；`rackTplOpen` 内置模板填充 | 默认经 `release_paths`（`MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前构建）；临时工程建在 `.build-tmp/round45-*`；已进 `cloud_branch.py` `FILES` 与 `cloud_regression.py` 的 `editor` 组 |
| `tools/test_chat_window.mjs` | ChatWindow 真实画布（官方 film_memory + 自建右对齐头像窗） | 自起临时服务/隔离工程；需本机 Edge |
| `tools/ui_test.py` | `?selftest=1` 20 项页面自检（bootstrap/timeline/editor/clips/inspector/library/stage/控件/模式/选中/网格/更名/导出三件套/无 JS 错误） | 直接 `msedge --headless=new --dump-dom`；`--base` 指向运行中服务，默认 `127.0.0.1:8787`；`--json` 可机器读 |
| `tools/ui_snapshot.py` | 批量 UI 截图（全模式/弹窗/按钮，约 31–32 张 × 皮肤 × 明暗） | 直接 Edge；`--base/--only/--out/--scale/--skin/--theme` |
| `tools/ui_preview.py` | 皮肤×明暗×关键视图对照图册（`index.html`+`styles.json`+PNG） | 直接 Edge；`--base/--out/--skins/--themes/--only/--scale`；CI cloud-ui-shots 用 |
| `tools/ui_skin/ui_audit.py` | 运行时视觉审计：对比度≥4.5、字号≥11、裁切、横向溢出（`?audit=1`） | `--base ... --live [--skin --theme --only]`；`--live` 真实 1600×900，需要 Node 22+；不加为 754×487 旧引擎 |
| `tools/ui_skin/ui_a11y.py` | 键盘/动效/窄屏：modal-trap、focus-ring、toggle-keys、close-restore、cmdk、page-tab、focus-sweep、slider-ring、reduce-motion、no-mutation | 需服务+Edge；用真实按键，测试页保存接口置空并检查剧本未被改；单次约 4–5 分钟；偶发浏览器未连上自动重试一次 |
| `tools/ui_skin/ui_scene.py` | 交互场景截图（提示/Toast/命令面板/右键菜单/空状态等） | 需服务+Edge |
| `tools/ui_skin/ui_live.mjs` | 真实时间 CDP 驱动 Edge 截图/按键/探针（调试动效/键盘） | `node tools/ui_skin/ui_live.mjs --base ... --url ... --js ... --out ...`；Node 22+；支持 `--keys/--tab-to/--probe/--reduce-motion/--zoom/--ring-shot` |
| `tools/ui_skin/ui_stage.mjs` | 演出台/时间轴效果真实时间截图与冒烟 | Node+Edge；只改内存剧本不保存 |

**DPR / 窗口 / 浏览器约定：** 设计基准窗口 1600×900（16:9），最小 1152×648；回归覆盖 DPR 1、1.25、2，三套皮肤 × 明暗，900×560 / 1440×900 / 1920×1080（或 2048×1152）窗口；专业三视图。无头 Chrome 会把页面当后台节流，真实动画用 `ui_live.mjs`（带 `--disable-background-timer-throttling` 等）；无头截图可能截到动效中间帧，不是页面卡死。375px 窄屏未适配（桌面应用，只报告）。

### 4.4 parity 套件（`tools/parity/`）

用途：对照原版回声工坊 Python 源码做声明面/行为面闭环；不是日常快速门禁。依赖 `tools/parity/echo_snapshot/`（可入库最小快照，约 11MB）或本机 `回声工坊源码参考/`，以及 Python 依赖（numpy/pandas/pygame/pillow/requests/cryptography 等，见 `parity.yml`）。`tools/parity/README.md` 不存在，直接看脚本头注释与 `docs/testing.md`。

| 脚本 | 作用 |
|---|---|
| `verify_lock.py` / `refresh_snapshot.py` | 校验/刷新 `echo_source.lock`（61 个快照文件哈希）；快照更新必须显式改 lock 并重生成清单/矩阵 |
| `extract_manifest.py` / `extract_ours.py` / `generate_matrix.py` / `check_matrix.py` | AST 抽取 Echo 声明清单（17 媒体/56 参数/8 指令/18 正则/18 类/5 cmap）与我方清单，生成 `docs/parity-matrix.md`、`parity_matrix.json`；严格门禁 `--strict` 拒 `missing` 且要求例外有理由/责任人 |
| `media_schema.py` / `echo_oracle.py` / `ours_oracle.py` / `parity_diff.py` / `run_cases.py` | 结构化强差分（媒体定义参数、实例语义 `media_semantics`、语句、逐实例 + 多头蓝锚点）；当前 26 用例失败 0；输出 `tools/parity/golden/*.{echo,ours,report}.json` 与 `summary.json` |
| `keyframe.py` / `run_keyframes.py` | 关键帧像素差分：两端编译结果都喂给同一个 Echo pygame 渲染器，阈值 0.5%（`0.005`），当前 25 例全绿；报告 `golden/pixel_summary.json` |
| `ui_blink.py` | Playwright 断言 Sprite 眨眼时序 + 无语音嘴型恒 0（需运行中服务） |
| `fuzz.py` / `ci_ledger.py` / `merge_fuzz_ledger.py` | 随机参数组合双端差分；按日期去重/失败日不计入的 `fuzz_ledger.json`；CI 持久化台账（非快进冲突重试） |
| `compare.py` / `golden.py` / `tae_probe.py` | 单样本 golden 对比（7/7）、TAE 上下文探针等 |
| `verify_rgpj.py` / `roundtrip_rgpj.py` / `e2e_rgpj.py` | `.rgpj` 导出/打开/写回/原版 Python 重载验收 |
| `verify_3projects_full.py` | 三真实工程（只读）页面/画布/属性/AVG 零空转验收；需本机工程路径、Edge/服务 |
| `cases/`、`golden/`、`*_manifest.json`、`*.lock`、`mapping_overrides.json`、`parity_exceptions.json`、`test_map.json` | 用例/黄金/清单/映射/例外/门禁绑定数据 |

**parity 工作流（`.github/workflows/parity.yml`）**：push `tauri2`（tools/parity、crates、frontend、docs/parity-matrix、workflow）或手动/夜间 cron UTC 16:18（北京 00:18）。步骤：校验 lock → 生成清单/矩阵 → `check_matrix.py --strict` → `run_cases.py` → `run_keyframes.py` → 构建 release server 起 8796 跑 `ui_blink.py` → fuzz（push 60 组 / nightly+dispatch 200 组）→ CI 内持久化 `fuzz_ledger.json` 回 `tauri2` → 上传 reports artifact（7 天）。
**验收口径**：12-16 用户明确将“连续 7 天 fuzz 无新失败”修订为“fuzz 持续运行的 CI + 已实测可靠的持久化机制”；复刻完整判定已成立（ok 159 / exception 50 / missing 0 / needs_test 0；26 用例；25 像素例），台账继续积累作为回归健康度，不再阻塞。不要改/伪造台账或跳过例外校验。

**运行注意**：云端/本地需 `PYTHONUTF8=1`/UTF-8 输出、`SDL_AUDIODRIVER=dummy`（无声卡）；Echo oracle 依赖最小 stub；运行 `run_cases.py` 可能重写 `golden/media_posgrid.echo.json`（Python 对象内存地址噪声）——**不要提交**，确认是生成噪声后只恢复该文件；不要用整仓 `git checkout -- .`。新增例外必须在 `parity_exceptions.json` 写非空理由并同步 `docs/parity-exceptions.md`。

## 5. 共享规则 WASM 构建

```bash
# 前置（只需一次/新机器）：rustup target add wasm32-unknown-unknown
py -3 -B tools/build_rules.py                      # 默认离线 --offline --locked --release，target 默认 <盘符>/mw-build/rules-target
py -3 -B tools/build_rules.py --target-dir "E:/mw-build/rules-20261218"
py -3 -B tools/build_rules.py --online --target-dir "<ci-temp>"   # 仅云端 CI
```
- 产物固定写到 `frontend/assets/moworkshop-rules.wasm`（覆盖）。
- 默认 target 为 `ROOT.anchor/'mw-build'/'rules-target'`（在 E 盘而非 C 盘），可用 `--target-dir` 指 ASCII 临时目录。
- 修改共享源（`rules.rs`/`richtext.rs`/`layout.rs`/`model.rs`）后必须重建；`node tools/test_kernel_rules.mjs` 会重算四文件 FNV-1a 并比对 `catalog.revision`，未重建即失败。`kernel-rules.js` 启动还会比对原生 `/api/rules` revision，新 WASM 配旧 server/exe 会拒绝启动。
- `crates/rules-wasm/src/lib.rs` ABI：`rules_alloc`/`rules_free`/`rules_call`（8MB 限制）/`rules_ease`；`MW.Rules.call` 编码 JSON；`kernel-rules.js` 校验 `abi===1`；`MW.Rules.apply` 保持图层对象身份。

## 6. 云端 Windows 绿色版构建（`codex-windows.yml`）

### 6.1 上传源码并建分支（`tools/cloud_branch.py`）

1. 预检（不联网、不改工作树）：
   ```bash
   py -3 -B tools/cloud_branch.py --list
   ```
   打印候选文件数/字节/指纹和清单。该脚本只读固定白名单 `FILES` + 各 crate 的 `Cargo.toml`/`src/**/*.rs` + `frontend/js/**/*.js` + `frontend/css/**/*.css` + `frontend/skins/**/*.{js,json,css,svg}` + `BUILTIN`（`src-tauri/icons/icon.ico` + `frontend/assets/portraits/*.png` 8 张）+ `.gitignore`、`README.md`、`tools/README.md`、`skills/**/*.md`、`docs/**/*.md`（后两个目录只收 Markdown，2026-12-19 起）。会拒绝符号链接、隐藏文件（`.gitignore`、`.github` 除外）、缺失文件、>4MB 文件；会把 `crates/kernel/src/rgpj.rs` 中 `cfg(test)` 的本机 `PROJ` 路径替换为 `../../private-fixtures/echo`（不带私人用例）。
2. 发布（需有 GitHub 凭据：`GITHUB_TOKEN`/`GH_TOKEN` 环境变量，或 Git 凭据管理器已登录；脚本不依赖 `gh` 命令）：
   ```bash
   py -3 -B tools/cloud_branch.py --publish
   ```
   通过 GitHub Git Data API：取 `tauri2` 基线 → 校验远端含 `BUILTIN` → 仅上传内容有变化的 blob（二进制只允许 `impact.webm` 与 `moworkshop-rules.wasm` 并校验 sha）→ 建 tree/commit/新 ref `codex/daybreak-<UTC>-<digest7>`；逐项校验 tree 后创建新分支。**不修改已有分支、不 force-push、不自动合并、不读 `.git/config`/私人工程/参考图/交接文档。**
3. 若新增了必需文件（新前端 asset、新测试/工具、Cargo 文件等），先把它加入 `FILES`（或对应白名单并确认不泄露私人数据）；否则云端会缺文件。新增前端 `js/css/skins` 会自动包含；`frontend/assets/*` 不会自动包含。
4. 只补传一部分（例如维护技能包、文档）时用 `--only` 限定路径，`--message` 写提交说明，`--branch-prefix docs/` 避免触发全量构建：
   ```bash
   py -3 -B tools/cloud_branch.py --list --only skills --only docs --only README.md
   py -3 -B tools/cloud_branch.py --publish --only skills --only docs --only README.md --message "docs: 补传维护技能包" --branch-prefix docs/
   ```
   默认分支名前缀是 `codex/daybreak-`，push 到 `codex/**` 会触发全量构建，纯文档改动不需要。脚本只建分支、不建 PR、不合并；合并仍走 PR 审阅。

> 历史备用：本机 `git push` 常被 github.com:443 reset/超时；部分轮次用 GitHub REST/GraphQL Git Data API 手工上传独立分支（用 `git show HEAD:path` 的 LF 字节保证 tree 一致，而非工作区 CRLF），REST 额度耗尽时切 GraphQL；主分支 `tauri2` 不改、不建 Release，除非明确走 `build-tauri.yml` 发布流程。

### 6.2 工作流执行（`.github/workflows/codex-windows.yml`）

- 触发：push 到 `codex/**` 或 `workflow_dispatch`；`windows-latest`，timeout 60 分钟，`CARGO_INCREMENTAL=0`，`PYTHONUTF8=1`。
- 步骤（当前 4 个 job：`core` / `checks` / `regression`(9 组矩阵) / `desktop`）：
  1. `core`：`python -B tools/build_rules.py --online --target-dir target`（先 `rustup target add wasm32-unknown-unknown`）→ `cargo build --locked --release -p moworkshop-server -p moworkshop-cli` → 上传 `runtime-<sha>`（server/exe/wasm）；
  2. `checks`：`cargo test --locked --workspace --lib --bins` + `snippets_context` + PowerShell 递归 `node --check` 全部前端 `.js`；`cargo clippy --locked --workspace --all-targets -- -D warnings`、`skin_registry.py --check`、`skin_lint.py --strict --warn-as-error`、`contract_review.py`、`test_release_paths.py`、`test_ffmpeg_bundle.py`（注：`boardcast_parity.rs`/`echo_rgl_parity.rs` 依赖私有机路径，CI 不跑）；
  3. `regression`：9 组矩阵 `editor, stage, cli, ui, parity, bench, audit-echo, audit-macos, audit-studio` 调 `tools/cloud_regression.py`（`stage` 含 `bubble_echo_parity`；`editor` 含 `editor_round11..17` 等），并额外跑 `node tests/frontend/test_frontend_domain.mjs` 与 `tools/test_*.mjs`；每项写 `qa-report/<group>.json` 并上传 artifact；
  4. `desktop`：下载内置 FFmpeg → `cargo build --locked --release --manifest-path src-tauri/Cargo.toml` → `ci_windows.py --ffmpeg-dir src-tauri/resources --require-ffmpeg` → `test_ffmpeg_bundle.py --portable portable --export` → 上传 `MoWorkshop-Windows-<github.sha>`（保留 10 天）。
- 观察/下载：
  - Actions 页面或 `gh run watch <run_id>`；
  - `gh run download <run_id> -n "MoWorkshop-Windows-<sha>" -D <临时目录>`，或 `py -3 -B tools/cloud.py download <run_id> "<输出目录>" --name MoWorkshop-Windows`（脚本处理 302 且不向对象存储转发 Authorization）；
  - `tools/cloud.py` 的 `build` 子命令触发的是 `build-tauri.yml`（安装版/Release），不是 `codex-windows.yml`。

### 6.3 成品目录与验收清单

历史/最新成品命名：`bin/摸工坊-<主题>-<日期>/`（如 `摸工坊-模块化架构-20261218`、`摸工坊-编辑器增强-20261218`、`摸工坊-内核层回声对齐-20261218` 等）。下载后建议流程：
1. **核对来源**：run 成功、commit/sha、artifact 名称/大小/SHA-256/下载摘要一致；确认相对工作树仅有 `tools/docs/交接文档` 等非运行时代码差异，或确认上传清单覆盖了你的改动。
2. **解包到新目录**（不要覆盖旧目录/用户 `projects/`/`.webview/`）：`摸工坊.exe`、`moworkshop.exe`、`moworkshop-server.exe`、`frontend/`、干净的 `projects/`（只共享预设 `projects/.moworkshop/presets.json` 与 `说明.txt`）、`先读我.txt`；写 `build-manifest.json`（`nativeSource`、`cloudRun`、`artifact`、`artifactSha256`、`files` 列表）。旧版若仍运行，要求用户先保存并正常退出（单实例会聚焦旧窗口，不会切换工程）。
3. **前端比对**：与工作树 `frontend/` 逐文件比对（CRLF 归一）；除 `frontend/assets/moworkshop-rules.wasm`（云端按同源重编，字节可能不同）外应全部一致。若有差异说明上传清单漏文件或分支不对。
4. **成品复验**（用成品目录里的 server/frontend/CLI）：
   ```bash
   export MW_TEST_SERVER="<成品目录>/moworkshop-server.exe"
   export MW_TEST_FRONTEND="<成品目录>/frontend"
   py -3 -B tools/test_echo_layer_order.py
   py -3 -B tools/test_editor_enhancements.py
   py -3 -B tools/test_stage_coordinates.py
   py -3 -B tools/test_movie.py "<成品目录>/moworkshop.exe" "<成品目录>/frontend"
   py -3 -B tools/test_headless.py "<成品目录>/moworkshop.exe"
   py -3 -B tools/ci_windows.py --app "<成品目录>/摸工坊.exe" --server "<成品目录>/moworkshop-server.exe" --dest "<新空目录>"
   ```
   `ci_windows.py` 会拒绝已存在的 18786 实例、拒绝已存在 `dest`；自检要求 `window-check.txt` 以 `MW_UI_READY | windows=1 | port=` 开头，第二实例正常退出；`dest` 生成含 `摸工坊.exe`/`moworkshop.exe`/`moworkshop-server.exe`/`frontend/`/`projects/`/说明 的便携目录。
5. **记录与清理**：把验收截图/日志放 `交接文档/验收截图-<日期>-<主题>/`；临时目录、下载 zip、旧 build target 尽量清理（仅清理自己本轮创建的路径；被政策阻止不要绕过）；保留旧成品目录与用户工程。最新 `build-manifest.json` 示例字段见 `bin/摸工坊-模块化架构-20261218/build-manifest.json`。

### 6.4 安装包 / Release / 更新（`build-tauri.yml`）

- 触发：push `tauri2`（改 `src-tauri/**`、`crates/**`、`frontend/**`、workflow）或手动。
- 步骤：WASM 在线重建 → `npx tauri build --target x86_64-pc-windows-msvc`（MSVC）→ 收集 MSI/NSIS/`moworkshop-app.exe`（复制为 `MoWorkshop-portable.exe`）+ `frontend/` → `tools/release_update.py --artifacts-dir artifacts --notes "..."` → 上传 `MoWorkshop-Windows` artifact。
- `release_update.py`：读取 `src-tauri/tauri.conf.json` 的版本号，打 `MoWorkshop-<version>-portable.zip`（exe + `frontend/*`），生成 `update-manifest.json`（portable/installer/msi 的 url、sha256、size），创建/复用 tag `v<version>` 的 GitHub Release 并上传/覆盖资产（同名先删后传）。脚本已对 stdout/stderr 做 UTF-8 reconfigure（修复 Windows CI charmap 报错）。
- 客户端更新（`src-tauri/src/updater.rs` + `frontend/js/updater.js`）：启动 4 秒后静默检查 GitHub Releases `update-manifest.json`；非模态浮窗；按运行形态（exe 同目录有 `frontend` → portable，否则 installer）选资产；下载校验 sha256；写 PowerShell 更新器，退出后替换/静默安装并重启；下次启动清理 `.update-download/.update-next/.mw-update.ps1`；跳过版本记 `mw.update.skipped`；浏览器预览跳过。
- 版本口径：产品版本当前 `0.0.1`（`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`frontend/js/core.js` `MW.PRODUCT_VERSION` 应一致）；根 workspace `Cargo.toml` 仍 `0.3.0`（内核版本，历史文档指出未统一，变更前确认意图）。升级版本时同步上述三处，必要时再走 `build-tauri.yml`。
- 注意：首次发布版本与当前同为 `0.0.1` 时客户端不会提示更新（正确）；验证更新流程需升版本重建；匿名 GitHub API 60 次/小时限制；Release 资产直链在某些网络不可达，云端/用户侧通常正常。

### 6.5 云端前端设计图（`cloud-ui-shots.yml` + `tools/cloud.py`）

- 触发：push `tauri2` 改 `frontend/**` 或截图工具，或手动 `workflow_dispatch`；`tools/cloud.py shots [--skins echo,macos,studio --themes light,dark --views ... --scale 1600x900 --full --scenes]` 只发 API（需 `GITHUB_TOKEN`/`GH_TOKEN` 或 origin 凭据；脚本不打印令牌）。
- 云端：构建 release server → 起 8799 → `ui_preview.py`（图册，默认 3 皮肤×2 明暗×8 视图）→ 可选 `ui_snapshot.py` 全 UI（约 31 张×皮肤×明暗）→ 可选 `ui_scene.py` 交互场景 → 上传 `MoWorkshop-UI-Shots-<run>`（保留 7 天）。
- 本地取回：`py -3 -B tools/cloud.py download <run_id> <目录>` 或下载 Actions Artifact；`gallery/index.html` 可按皮肤/明暗筛选，`styles.json` 为计算样式。`tools/cloud.py status/watch <run_id>` 查询/等待。
- 本地最小化：改前端 → 推送/云端截图；本地不必每次起服务/Edge；需要本机验证时把 target/临时输出放非 C 盘，用完清理。

## 7. 发布/提交前检查清单

- [ ] `git status --short --branch` 已读；没有误 reset/clean/overwrite 既有改动；没有把 `交接文档/`、`projects/`、`内部测试/`、参考目录、`.ui-*`、`.build-tmp` 加入提交/上传。
- [ ] 新增/移动文件已登记 `docs/FILE_MAP.md`；架构/模块/API 文档同步；`frontend/index.html`（及 `movie.html` 如需）脚本顺序正确。
- [ ] 共享 Rust 改动已重建 `frontend/assets/moworkshop-rules.wasm` 并通过 `test_kernel_rules.mjs`；服务端/成品同源更新。
- [ ] `py -3 -B tools/check.py` 全绿（含 clippy、workspace lib、148 契约、发布目录回归、19 纯领域、168 JS 语法、皮肤/CSS）；按改动面追加浏览器/无头/出片/parity 测试。
- [ ] 若新增/拆分模块：`docs/FILE_MAP.md`、`docs/modules/*.md`、`docs/modules/refactor-module-map.md`、`docs/维修手册.md`（若存在）已同步；`frontend/index.html`/`movie.html` 脚本顺序；`contract_review.py` `_BUNDLES`；新测试/夹具进 `cloud_branch.py` `FILES`/`BINARY` 与 `cloud_regression.py` 组。
- [ ] 若改文案/样式：`skin_lint --strict --warn-as-error`、`ui_audit`、`ui_a11y`、`ui_test` 通过；没有引入浏览器原生 alert/confirm/prompt（走 `MW.native`）。
- [ ] 若上传云端：`cloud_branch.py --list` 清单不含私人数据、含新增必需文件；按「本机有、远端无」对账一遍，确认技能包和文档没有整批漏掉；GitHub 凭据可用；只创建独立分支；等待 run 全绿；下载后比对前端（仅 wasm 可差）+ `build-manifest.json` + 成品回归 + 单窗自检。
- [ ] 若发布 Release：版本三处同步；`build-tauri.yml` 成功；Release 资产含 portable zip/NSIS/MSI/`update-manifest.json`；哈希核对；记录交接文档与证据路径。
- [ ] 临时服务/浏览器/桌面实例已退出；18786/8799 等端口无残留；只清理本轮自己创建的路径（不删用户/他轮资料）；保留旧成品。

## 2026-12-24 第四十三轮补充：气泡/文字坐标与云端回归

- **新增/改动聚焦测试**：`node tests/frontend/test_frontend_domain.mjs`（19 passes，新增 sfnt 度量解析、Echo 换行）；`py -3 -B tools/test_bubble_echo_parity.py`（8 项，自起临时服务/Edge，需 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前构建，`MW_TEST_OUT` 临时目录）；`tools/test_stage_coordinates.py`、`tools/test_free_workspace.py`、`tools/test_movie.py` 的字体基线期望已按回声 ascent 更新。
- **云端工作流**：`.github/workflows/codex-windows.yml` 共 4 个 job（core / checks / regression / desktop）。`tools/cloud_regression.py` 分 9 组：`editor, stage, cli, parity, ui, bench, audit-echo, audit-macos, audit-studio`；`stage` 组已含 `bubble_echo_parity`（另有 `richtext_rules_ui stage_coordinates stage_editing free_workspace drag_gpu scene_ui`）。`test_system_containers.py` 已在 `cloud_branch.py` 的 `FILES` 上传但尚未列入 9 组矩阵，需要本地跑或后续补入。
- **上传清单**：`tools/cloud_branch.py` 自动带 `crates/*/src/**`、`frontend/{js,css,skins}/**`、`skills/**/*.md`、`docs/**/*.md`（含子目录）、内置演示图等；新增的测试/工具/夹具（如 `tools/test_bubble_echo_parity.py`、`tools/fixtures/ascent-test.ttf`）必须显式加入 `FILES`，二进制加入 `BINARY`。`--publish` 新分支 `codex/**` 自动触发 workflow；不 force-push、不改 `tauri2`。
- **构建与产物**：workflow 会先 `build_rules.py --online` 同源重建 WASM 再 `cargo build --locked --release -p moworkshop-server -p moworkshop-cli`；回归用同一 SHA 的 runtime artifact。下载 `MoWorkshop-Windows-<sha>.zip` 到 `云端交付/`，校验 ZIP CRC、文件数、顶层 exe/frontend（当前 workflow 不生成 `build-manifest.json`）；CRLF 归一后逐文件对比工作树，唯一允许差异为云端重编的 `frontend/assets/moworkshop-rules.wasm`。
- **本地构建注意**：GNU 工具链需 `export PATH="/c/mingw64/mingw64/bin:$HOME/.cargo/bin:$PATH"`；`CARGO_TARGET_DIR` 用 ASCII 路径（如 `E:/moworkshop-build/target`）；临时拷贝 exe 前先停掉占用它的临时服务。

## 2026-12-24 第四十四轮补充：前端/内核模块化重构基线

- **当前计数（2026-12-24）**：JS 语法 **165** 脚本；`contract_review.py` **148**；`tests/frontend/test_frontend_domain.mjs` **19 passes**；kernel **214**；`snippets_context` **7**；server **40**；CSS 58。云端基线：run `51427436341`、分支 `codex/daybreak-20261223-201038-d9d9623`、提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`，**12/12 作业通过**（core / checks / desktop + 9 个 regression 组）。
- **`contract_review.py` 的 `_BUNDLES`（拆分合并读取）**：`read(path)` 会在读取控制器/门面时把对应 `features/<area>/` 下全部 `.js`/`.rs` 追加到文本末尾（带 `/* ==== refactored module: ... ==== */` 注释），因此静态断言仍能找到移进子模块的字符串。当前映射：`frontend/js/{stage,echo-normal,timeline,dialogs,rgl-editor,avg-studio,perf-stage}.js` → 各自 `frontend/js/features/<area>`；`crates/kernel/src/{export,interactive,timeline,rgpj,boardcast,echo_log,syntax,snippets,importer}.rs` → `crates/kernel/src/features/<area>`；`crates/kernel/src/features/perf/{catalog_build,show,apply}.rs` → 同名子目录；`crates/server/src/lib.rs` → `crates/server/src`（整个 server 源码递归合并）。新增/改名控制器或门面时必须同步 `_BUNDLES`，否则契约报找不到字符串；删除/改写字符串前先看它是否被断言引用。
- **新测试/夹具登记**：当前 `cloud_branch.py` 的 `FILES` 已含第43轮 `tools/test_bubble_echo_parity.py`、`tools/fixtures/ascent-test.ttf`（`BINARY` 同步）；`cloud_regression.py` 9 组为 `editor/stage/cli/parity/ui/bench/audit-echo/audit-macos/audit-studio`，`stage` 组含 `bubble_echo_parity`。第44轮为纯结构拆分，未新增独立测试文件，但拆分后新增/迁移的测试/工具/夹具必须显式进 `FILES`/`BINARY` 与测试组；`codex-windows.yml` 的 `checks` job 会跑 clippy、契约、`test_release_paths.py`、`test_ffmpeg_bundle.py`，`regression` job 跑 9 组矩阵并额外跑 `tests/frontend/test_frontend_domain.mjs` 与 `tools/test_*.mjs`。
- **拆分后的最小验证**：`py -3 -B tools/check.py --no-clippy --no-tests`（皮肤+148 契约+165 JS 语法+19 纯领域）；`cargo clippy --workspace --all-targets -- -D warnings` + `cargo test --workspace --lib -- --test-threads=4`（kernel 214 / server 40）+ `cargo test -p moworkshop-kernel --test snippets_context`（7）；对应浏览器回归（`test_editor_fixes.py`、`test_echo_layer_order.py`、`test_stage_coordinates.py`、`test_workspace_views.py`、`test_scene_ui.py`、`test_movie.py` 等）。改 `rules/richtext/layout/model/media/motion/formulas.rs` 才需要重建 WASM。
- **成品复验**：用 run 对应 artifact（`MoWorkshop-Windows-<sha>.zip`）解包；前端逐文件比对，唯一允许差异仍是云端同源重编的 `moworkshop-rules.wasm`；当前 workflow 仍不生成 `build-manifest.json`。

## 2026-12-24 第四十五轮补充：UI/交互重构增量（工作树，未出新云端基线）

- **新增模块/计数**：`features/library/material-panels.js`、`features/composer/timeline-props.js`、`features/stage/scene-prop-tracks.js`；JS 语法检查增至 **168** 个脚本；CSS 仍 58。`contract_review.py` `_BUNDLES` 新增 `panels.js`→`features/library`、`composer.js`→`features/composer`（断言数量沿用第44轮 148，以实际运行为准）。
- **新增测试**：`tools/test_round45_ui_ae.py` 已加入 `tools/cloud_branch.py` `FILES` 和 `tools/cloud_regression.py` 的 `editor` 组（`tests('... editor_round17 round45_ui_ae')`）；测试自起临时服务、用系统 Edge 无头，临时工程目录建在 `.build-tmp/round45-*`，不触碰用户工程。
- **运行方式**：`export MW_TEST_SERVER=<当前 moworkshop-server.exe> MW_TEST_FRONTEND=<repo>/frontend` 后 `py -3 -B tools/test_round45_ui_ae.py`；覆盖素材库/演出台精简、常驻特效插入、AE 逐属性关键帧（插值/点跳帧/编解码/冻结）、调整图层（控件/往返/像素变化）、容器内置模板填充。
- **附带检查**：`node --check` 三个新模块；`py -3 -B tools/contract_review.py`；`test_scene_ui.py`、`test_scene_roundtrip.mjs`（旧 `keys` 兼容）；改共享 Rust 仍需重建 WASM。
- **云端状态**：第四十五轮尚未执行云端构建/回归；最近云端基线仍为第44轮 run `51427436341` / 提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`（12/12）。
