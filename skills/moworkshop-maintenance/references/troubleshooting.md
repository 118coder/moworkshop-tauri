# 故障排查与避坑（按症状）

> 原则：**先确认版本/环境，再怀疑代码**。历史多次出现“测试跑的是旧 exe/旧前端/旧默认路径”或“浏览器/端口/缓存问题”，而非产品回归。每条给：现象 → 根因 → 处理与验证。
> 相关：[development-testing-release.md](development-testing-release.md)（命令/环境）、[domain-rules-and-invariants.md](domain-rules-and-invariants.md)（语义真值）。

## 0. 30 秒分诊

```bash
cd "E:/网页小工具/摸工坊"
# 1) 读工作树与最新交接（不要 git reset/clean）
git status --short --branch | head -30
# 2) 静态门禁（最快定位 CSS/契约/纯领域/JS 语法）
PYTHONUTF8=1 py -3 -B tools/check.py --no-clippy --no-tests
# 3) 确认测试指向当前成品，而不是历史 bin
ls -la bin/摸工坊-导出命名与滚动修复-20261223/
"bin/摸工坊-导出命名与滚动修复-20261223/moworkshop.exe" tools   # 应为 31 个工具；旧 bin 可能 30
# 4) 检查是否有旧桌面/服务占用 18786/8787/8799
```

- 改共享规则后先 `node tools/test_kernel_rules.mjs`；改前端先 `node --check` + `contract_review.py`（148 项）；改舞台/层序先 `test_echo_layer_order.py`/`test_editor_enhancements.py`/`test_coordinate_contract.mjs`；改拆分模块/门面再看 §9；改素材库/演出台/容器时间轴/调整图层先跑 `py -3 -B tools/test_round45_ui_ae.py`（需指向当前 `MW_TEST_SERVER`/`MW_TEST_FRONTEND`）。
- 只读参考目录、用户真实工程、`交接文档/` 永不写入/上传；测试只用临时工程/副本。

## 1. 启动 / WASM / 版本不一致

| 症状 | 根因 | 处理与验证 |
|---|---|---|
| 页面启动报“本地服务与浏览器规则包不一致，请使用同一交付版本”或“Rust 规则内核版本不匹配” | `frontend/assets/moworkshop-rules.wasm` 与当前 server `/api/rules` revision 不同；常见于改了 `rules.rs`/`richtext.rs`/`layout.rs`/`model.rs`（或 `domain/layers.rs`）未重建 WASM，或新 WASM 配旧 server/旧绿色版 | `py -3 -B tools/build_rules.py` → `node tools/test_kernel_rules.mjs`；用同源重建的 `moworkshop-server.exe`/桌面宿主（或重新下载云端成品）；不要混用工作树 `frontend/` 与旧成品 server；`kernel-rules.js` 会校验 `abi===1` 与 revision |
| 离线出片报“离线出片规则包与本地服务不一致”或 movie 页面白屏/规则未就绪 | `movie.js` 用快照 revision 校验 WASM，而 `movie.html` 加载了旧 WASM/缺脚本；或 `movie.html` 缺 `kernel-rules.js`/`shared/utils.js` 等依赖；历史还有 movie CSP 不允许本地脚本编译 WASM | 确认 `frontend/assets/moworkshop-rules.wasm` 与构建一致；比对 `movie.html` 脚本顺序（见 `architecture-and-files.md` §4.3）；保留仅允许本地脚本编译 WebAssembly 的权限、不放开动态求值；重建 server 并跑 `test_movie.py` |
| `test_kernel_rules.mjs` 报 `WASM must be rebuilt when shared Rust sources change` | 源码四文件 FNV-1a 哈希 ≠ 产物 `catalog.revision` | 重建 WASM；确认没有 CRLF/编辑未保存导致的哈希变化（`revision()` 忽略 CR）；重跑测试 |
| 启动后角色/图层顺序不对、4–10 人不见了、AI 说“最多 3 个角色” | 用了旧 server（未写 `layer`/`E_CHAR_MAX` 上限 3）或旧前端；或读了 12-18 内核层对齐文档的中间状态（3 人上限已被同日编辑器增强放宽为 10） | 用最新成品或重建 server；检查 `compile` 输出的 `sp.layer`/`b.layer`；跑 `test_echo_layer_order.py`/`test_editor_enhancements.py`；确认 `contract_review.py` 148 passed |
| 版本号困惑：README 0.4.0、Cargo 0.3.0、Tauri/前端 0.0.1 | 根 README 过期；根 workspace `Cargo.toml` 仍是内核版本 0.3.0，产品版本在 `src-tauri/tauri.conf.json`/`src-tauri/Cargo.toml`/`frontend/js/core.js` 为 0.0.1 | 产品版本以三处 `0.0.1` 为准（升级时同步三处）；README 是历史文档；`update` 检查读 `update-manifest.json`/`tauri.conf.json` 版本；不要盲目改根 workspace 版本 |
| 本地 `bin/moworkshop.exe tools` 只有 30 个工具 | 这个 exe 是较早的本地构建；最新云端成品里的 `moworkshop.exe` 为 31 个（含 `moworkshop_media_semantics` 等） | 测试/交付用最新成品目录的 exe；`docs/API.md` 部分仍写 30，以 `tools` 实际输出与 `crates/server/src/mcp.rs` 为准 |

## 2. 本地构建 / 工具链 / 路径

| 症状 | 根因 | 处理 |
|---|---|---|
| Cargo/MinGW 链接失败：找不到 `.o`/输出路径异常 | 工作区路径含中文（`E:\网页小工具\摸工坊`），GNU ld 不支持 `target/` 非 ASCII | 设 `CARGO_TARGET_DIR="E:/moworkshop-build/target"` 或让 `check.py` 自动选 `~/.cargo-target-mw`/`%LOCALAPPDATA%\moworkshop-target`；不要用工作区默认 `target/` |
| 编译 `windows` crate 报 `dlltool.exe` 缺失/链接错误 | MinGW `dlltool.exe` 不在 PATH | 将 `C:/mingw64/mingw64/bin`（或 `C:/mingw64/bin`、`C:/msys64/mingw64/bin`）加入 PATH；`check.py` 自动探测 |
| 本机 `cargo build --manifest-path src-tauri/Cargo.toml` 失败（缺 `stdarg.h`/MSVC/链接） | Tauri 需 MSVC 完整桌面工具链；本机历史环境缺 CRT 或 GNU dlltool 不兼容 | 不要本地硬编 Tauri；用云端 MSVC（`codex-windows.yml`/`build-tauri.yml`）；本地只构建 server/cli/desktop 或跑静态/前端 |
| `tools/build_rules.py` 报缺 target / 离线缺依赖 | 未装 `wasm32-unknown-unknown`；离线缓存没有所需 crate | `rustup target add wasm32-unknown-unknown`；优先用已有缓存/预构建成品；`--online` 只在 CI/明确允许联网时；`--target-dir` 用 ASCII 路径（默认 `<盘符>/mw-build/rules-target`，别写 C 盘） |
| `test_stage_coordinates.py` 等浏览器测试报找不到 server / 启动即失败 / KeyError `MW_TEST_SERVER` | 默认经 `tools/release_paths.py` 选最新 `bin/摸工坊-*` 发布目录（需含服务与 `frontend/`）；测试当前改动时最新目录可能是旧版；少数脚本只读环境变量 | 每次 `export MW_TEST_SERVER="<当前成品或刚构建>/moworkshop-server.exe"`、`MW_TEST_FRONTEND="<当前前端>"`；`check.py --build-server` 同步 `bin/moworkshop-server.exe`；先 `--no-clippy --no-tests` 再跑浏览器脚本；`py -3 -B tools/release_paths.py` 可查看当前解析结果 |

## 3. 测试运行环境 / 脚本自身陷阱

| 症状 | 根因 | 处理 |
|---|---|---|
| 浏览器回归全红/超时/页面无 JS | 缺 Playwright 或系统 Edge；用了 `playwright install chromium` 思维（脚本用 `channel='msedge'`）；无头浏览器偶发起不来/被后台节流 | `py -3 -m pip install playwright`；确保本机 Edge 存在；重试一次；真实动画/按键用 `ui_live.mjs`（Node 22+，已关节流）；`ui_a11y.py` 遇到调试端口未连上会自动重试一次；不要开太多浏览器/子代理压内存 |
| 同一测试“有时过有时不过” | 无头 Chrome 后台节流、动效中间帧、并发页面未取到结果、WebView 缓存释放等待过短、浏览器崩溃报告占用临时目录 | 先重跑/单跑（如 `ui_audit --only problems`）；`test_scene_ui.py` 偶发瞬时失败看日志再重试；`test_movie.py` 清理断言失败时看是否只是临时目录释放竞态（历史曾延长等待后通过）；无头截图需真实时间用 `ui_live.mjs` |
| `test_richtext_rules_ui.py` 覆盖了交接文档里的旧截图 | 脚本 `MW_TEST_OUT` 默认写 `交接文档/验收截图-20261217-Rust统一规则与富文本` | 显式 `export MW_TEST_OUT="E:/moworkshop-build/test-out"`；已有历史证据不要覆盖 |
| `test_free_workspace.py` 断言行数/坐标与预期不符 | 默认断言合成工程；或 `MW_TEST_DOC` 夹具是特定样本 | 不设 `MW_TEST_DOC` 时按合成断言（如 48/2/3 行）；测试真实样本时设 `MW_TEST_DOC` 并了解其特定断言（如 47/20/16）；真实工程后续被改过导致旧断言失败属正常，不要改产品兼容旧样本 |
| Python 测试报 `assert` 相关错误/退出码异常 | 用了 `python -O`（优化模式跳过 assert） | 用 `py -3 -B`；不要加 `-O`（`script_roundtrip.py` 显式检查） |
| Windows 输出中文乱码/编码错误（charmap） | 控制台默认 cp1252/GBK | `PYTHONUTF8=1`/`PYTHONIOENCODING=utf-8`；CI 脚本（`release_update.py` 等）已 reconfigure UTF-8；Git Bash 设 `PYTHONUTF8=1` |
| 键盘/无障碍测试把内容插进开发服务器里的剧本 | 真实按键落到快捷演出条按钮会插入行；开发服务器内存文档被多页面共享（历史事故：`<camera>:push=1.12` 被插 10 行，导致 `.rgpj` 导出被拒）；测试曾把空按键段误当空格 | 跑 `ui_a11y.py`（现会把保存接口置空并检查“任何按键场景不改剧本”）；`ui_test`/截图用独立临时服务；不要在共享开发服务上跑会发按键的测试；若文档被污染，重启服务/重新加载，不要保存到真实工程 |
| `script_roundtrip.py`/`test_command_zh.mjs` 连接失败 | 没有先启动本地服务或端口不对 | 先起临时服务（例如 `bin/moworkshop-server.exe --port 8787 --frontend frontend --projects <tmp>`），再传 `--port`/`<port>`；`check.py --live` 会自起临时服务 |
| Rust 集成测试 `boardcast_parity`/`echo_rgl_parity` 在 CI/新机器失败 | 两测试硬编码 `E:/网页小工具/摸工坊/...` 私有工程与 `tools/parity/golden.json`，只授权本机 | 日常/CI 只跑 `cargo test --workspace --lib` + `--test snippets_context`；不要在非本机期待这两个通过；parity 用 `tools/parity/` 套件或 CI |
| parity 本地跑不动 | 缺 `回声工坊源码参考/` 或 Python 依赖（numpy/pandas/pygame/pillow/requests/cryptography）；云快照未同步 | 用 `tools/parity/echo_snapshot`（已入库约 11MB，lock 61 文件）；`pip install` 依赖；看 `parity.yml` 环境；日常快速门禁不依赖 parity |
| `run_cases.py` 后 `tools/parity/golden/media_posgrid.echo.json` 出现奇怪差异 | Echo oracle 重新生成时写入 Python 对象内存地址（非确定性噪声） | **不要提交**该变化；确认前面工作区干净后仅恢复该文件（不要用 `git checkout -- .` 整仓恢复，避免清掉未提交工作）；重跑/对比其他用例 |
| `test_movie.py` 失败：缺 ffmpeg/找不到浏览器/硬链接错误/临时目录清理失败 | 未安装 ffmpeg/ffprobe 或 Edge/Chrome；输出盘不支持硬链接（FAT/exFAT/网络盘）；单媒体 >256MiB 音轨不解码；任务目录释放竞态 | 安装/设置 `MW_FFMPEG`/`MW_BROWSER`；输出到 NTFS 临时目录；拆分超大素材；看日志确认是否清理竞态；不要中途退出应用；`test_movie` 每轮用独立临时 `--projects` |
| `test_rgpj_copy.py` 报路径/服务启动错误 | 文档曾写传 `<moworkshop-server.exe>`，实际脚本 `sys.argv[1]` 是**便携目录**（内部拼 `moworkshop-server.exe` + `frontend/`） | 传最新 `bin/摸工坊-*` 目录；不要传单个 exe |

## 4. 云端上传 / 构建 / 成品与发布

| 症状 | 根因 | 处理 |
|---|---|---|
| `git push` / `git fetch` 失败（github.com:443 reset/超时）或认证失败 | 本机网络/代理对 GitHub git 协议不稳定；历史 Basic 认证 401 | 用 `tools/cloud_branch.py --publish`（GitHub Git Data API，建新分支）；不要改默认分支/强制推送；不要把令牌写进 URL/文档；如果使用过历史泄露令牌，立即撤销轮换 |
| `cloud_branch.py --publish` 报缺少 GitHub 授权 / API 请求失败 | 没有 `GITHUB_TOKEN`/`GH_TOKEN`，Git 凭据管理器也没登录；或令牌没有仓库/工作流写权限 | 设置环境变量，或先用 `git` 登录凭据管理器；确认 `git ls-remote origin` 可用；也可 Actions 网页手动操作。脚本不依赖 `gh` 命令、不接受口令参数、不读 `.git/config` |
| 云端产物缺新文件/运行行为像旧版 | 新文件不在 `cloud_branch.py` 的 `FILES` 白名单（`frontend/assets/*`、新测试/工具、Cargo 文件等不会自动上传）；或改了文件没上传/上传了旧分支 | 先在 `--list` 输出核对文件清单；把必需路径加入 `FILES`（绝不放交接文档/私人工程/参考图）；重新 `--publish` 新分支；看 run commit；下载后校验 zip CRC、文件清单与工作树逐文件比对 |
| 上游缺整个目录（如维护技能包 `skills/`、`docs/`），同步脚本 `tools/sync_skill.py` 却在 | 两处叠加：`.gitignore` 的 `references/` 没锚定根目录，把 `skills/**/references/` 一并忽略，`git status` 里看不到；`cloud_branch.py` 白名单只列了同步脚本，没列它同步的 `skills/` | `.gitignore` 写 `/references/`；候选收 `skills/**/*.md`、`docs/**/*.md`；发布前按「本机有、远端无」全量对账；用 `--only` 单独补传 |
| 云端 `cargo test/build --locked` 报 `src-tauri/Cargo.lock` 与清单不一致 | Tauri 依赖改动后 `src-tauri/Cargo.lock` 未同步；独立 workspace 锁与根锁分开 | 在 Windows MSVC/云端生成/更新 `src-tauri/Cargo.lock`（历史做法：用 Windows job 产生的 lock 产物更新后，再恢复 `--locked` 严格校验）；同步 `src-tauri/Cargo.toml` 与 `capabilities`；不要本地用错误工具链硬改锁 |
| 云端 Tauri 编译失败 | API 用法不对（历史 `FileDialogBuilder` 多套 `begin()`/`await`，正确为 `app.dialog().file().set_title(...).blocking_pick_files()`）+ 缺插件/权限；或 MSVC 工具链问题 | 查 docs.rs 对应 Tauri 2 版本 API；确认 `tauri-plugin-dialog`/`single-instance` 与 `capabilities/default.json`；在云端复现；不要凭旧版 API 猜 |
| `release_update.py` 在 Windows CI 中文输出报 charmap 错误 | 旧版 Windows 控制台 cp1252 打印中文异常 | 已加 `sys.stdout/stderr.reconfigure(encoding='utf-8')`；若新脚本打印中文也需同样处理/只输出 ASCII |
| 云端成品前端与工作树不一致 | 下载的 artifact 来自旧 commit/上传清单漏文件/工作树改动未上传；或把 CRLF/LF 差异当成内容差异；云 WASM 重编 | 对比前 CRLF 归一；`frontend/assets/moworkshop-rules.wasm` 允许不同（云端重编）；其余文件逐字节应一致；记录 run/commit/zip SHA-256/文件数；不一致就修上传清单重跑，别手工混搭 exe/frontend |
| 解包后服务报 WASM/版本不一致或行为旧 | 混用了上一版 `frontend` 与新版 exe，或只替换 exe 没替换外置 frontend；旧版桌面仍在运行（单实例聚焦旧窗口） | 整目录使用成品（`摸工坊.exe` + `frontend/` 同源）；先保存退出旧版；再启动新版；用 `ci_windows.py` 检查 18786 是否被占；不要只拷贝单个 exe |
| 桌面 `--self-check` 报 `windows=1` 之外/超时/第二实例未退出 | 旧实例占用 18786；WebView 缓存/临时目录未释放；`app` 与 `server` 不是同一构建；端口被其它程序占用 | 关闭旧实例；`ci_windows.py` 会先检查 18786；只复制成品 app/server/frontend 到临时 dir；必要时等待缓存释放后重试；核对 `MW_UI_READY \| windows=1 \| port=18786` |
| 发布后客户端不提示更新 | 当前版本与 Release 版本相同（如都是 0.0.1）；或绿色版没有外置 `frontend` 被识别成 installer；或跳过版本记录 `mw.update.skipped` | 验证更新需把三处版本升到 0.0.2 再构建；确认运行形态；清 `mw.update.skipped` 或手动点“检查更新”；匿名 GitHub API 限流 60/h |

## 5. 图层 / 坐标 / 字体 / 渲染 / 出片

| 症状 | 根因（含历史真实事故） | 处理与验证 |
|---|---|---|
| 普通模式角色预览“立绘永远压气泡”或舞台气泡被常驻框盖住 | 旧 `echo-normal.js` 固定 bubble 在 box 前，不看 `config.zorder`；旧 `stage.js` 把 `persistent`（BbS）画在 `draw()` 末尾，导致全屏框饰盖住 `Bb` 台词（`朝夜之馆` 第 354 行事故） | 当前按 `EchoOrder.previewLayers`/`stagePhases` 排序；`stage.js` 不再末尾重复画 persistent；检查 `sp.layer`/`b.layer` 与 `config.zorder`；跑 `test_echo_layer_order.py`、`contract_review.py` |
| 第 4–10 个角色不显示/报错“最多 3 个” | 旧内核 `E_CHAR_MAX=3` 或 `effective_zorder` 未补 `Am4…Am10`；旧前端只认 3 槽 | 确认内核 `MAX_DYNAMIC_CHARACTERS=10`、`effective_zorder` 展开、`assign_scene_layers` 写 `Am1…Am10`；重建 server；跑 `test_editor_enhancements.py` |
| 常驻立绘/气泡位置漂移、地点条被挪到 (44,40)、自动缩字/居中 | 旧 `frame-layout.js` 对有图/常驻/名称含地点的气泡做贴顶让位与全屏避让；旧 `stage.js` 把文本偏移夹紧到气泡并按底图自动缩字；旧 `echo-normal.js` 把字体栈带引号直接拼进 `style` 导致字号样式被截断（40px 变 12px） | 当前：常驻/图片/透明气泡不参与 `place()`/`separate()`、不按名字改坐标；文本局部偏移直接使用（零/负保留）；整段 `style` HTML 转义；跑 `test_coordinate_contract.mjs`、`test_stage_coordinates.py`、`test_echo_layer_order.py`（气泡字号断言）、`contract_review.py` |
| 鼠标设置文本位置/拖动坐标错位、窗口缩放后不准 | 旧代码把舞台绝对坐标直接当局部偏移；缓存缩放/留白过期；预览放大撑开布局溢出 | 统一用 `MW.Coordinates`（`fit/fromClient/localPoint/fixedBubble/textOrigin`，实际 Canvas 内容矩形）；媒体预览 ResizeObserver 重新适配；跑 `test_coordinate_contract.mjs`、`test_stage_coordinates.py`（DPR 1/1.25/2，162 组边界，220% 放大） |
| 气泡/标题字体不对、重影、描边不一致、卡片和舞台两套效果 | 内核 `bubble_geom()` 曾丢弃 `fontfile`；前端 `stage.js` 固定宋体、检查器写死 `--font-ui`；图片气泡隐式阴影+二次描字；卡片用旧纯文字渲染；描边未贯通素材/布局/时间轴 | 当前：`BubbleState.font`/`BubbleHeaderSlot.font` 由 `layout.rs` 从 Text `fontfile` 取；`MW.Stage.fontFamily`/`customFontFamily` FontFace；统一 Canvas 富文本画笔（卡片/右侧/舞台/出片）；默认无额外阴影/投影；跑 `test_bubble_font.mjs`、`test_kernel_rules.mjs`、`test_richtext_rules_ui.py`、`test_scene_ui.py`；真实工程外置字体在本地 server 下可能因 `/api/asset` 白名单 403，用桌面版验证 |
| 改颜色/关键帧参数不保存，或模板编辑后引用丢了 | Rust 返回 JSON 后 `MW.Rules.apply` 曾直接替换整层对象，导致 `scene-engine` 持有的关键帧引用脱离（历史：色相参数没保存） | 保留 `kernel-rules.js` 的 `apply` 按 `id` 合并到旧 layer 对象；`test_scene_ui.py` 有“插入关键帧后再写参数”回归；别把桥接改回整体替换 |
| 双角色同时张嘴说话/无语音角色循环张嘴 | 内核只给 primary 角色 `voiceAsset`，但旧 `stage.js spriteMouthTick` 无 voiceAsset 反而循环嘴型 | `spriteMouthTick` 无语音返回 0 + `(sp.primary && sm.voiceAsset)` 约束；`ui_blink.py` 断言静默口型；跑 `cargo test -p moworkshop-kernel --lib echo_only_first_sprite_speaks_when_two_characters` |
| 表情差分格子全部一样/缺嘴 | 差分绑定的立绘是分层 `Sprite`：body `filepath` 相同，差异在 `eyepath`/`mouthpath`，且这些不在 `summary.mediaAssets`（只在 `doc.media` 文本） | `char-stage.js faceOf()` 从 `MWEcho.debug.parseMediaText(MW.S.doc.media)` 解析绑定 Animation 的 Sprite，叠 body+eye+mouth；通配符首帧 `hydrateWildcardImgs`；用真实工程验证图片 naturalWidth 与眼睛唯一数 |
| 文本手动换行被强行打散、立绘原坐标/负坐标被自动避让改写、图片未就绪时文字偏移 | 旧自动折行把已写超宽行再均分；旧 `frame-layout` 对全部立绘/气泡避让；旧 `actors()` 把 persistent 也重排 | 显式 `[#]`/`[p]`/`[n]`/Text `#`/`^` 优先，不强行拆超宽行；只对临时非 persistent 对象自动避让；已超宽/负坐标保持；跑 `test_free_workspace.py`（默认合成 + `MW_TEST_DOC` 特定样本）、`test_richtext_rules_ui.py`、`test_stage_coordinates.py` |
| MP4 黑白蒙版背景全白/全黑/漏层，或导出界面还在给透明 MOV | `movie.rs` 对 `matte` 默认 `bg=false` 但旧前端未传 `layers`；旧 `stage.js` 未按 `activeLayers`/逐槽位清屏；`movie.js` 未把 alpha 烘成黑底白剪影；或用户点了旧 MOV 选项（体积大） | 当前界面格式 `matte` 输出 H.264 黑白蒙版 MP4（无 `mov` 选项；`format=mov` 仅留 API 兼容）；背景默认不勾；逐槽位键 `am1..10`/`ams1..8`/`bbs1..8`；`stage.js` `layerAllowedFor` 过滤、背景关闭时 `clearRect`；`movie.js` 白底+`destination-in` 取 alpha 再铺黑底；跑 `test_movie.py`（缺省背景关闭/槽位单选/仅背景/全关）、`test_editor_enhancements.py` |
| 透明导出图层总显示整块不透明/透明 Alpha 轨异常 | 透明/蒙版导出默认 `bg=false` 但旧前端未传 `layers`；或把普通 MP4 与 Alpha 的默认混淆 | 透明/蒙版格式默认 `bg=false`；`movie.js` 透传 `opts.layers`；`stage.js` 背景关闭时 `clearRect`；`dialogs.js` 背景复选框默认不勾；跑 `test_movie.py`、`test_editor_enhancements.py` |
| 离线出片缺帧/花屏/音画不同步/没声音 | 未正确绑定 WAV/实时朗读不会自动录；`movie.html` 漏脚本/缺 WASM；选段 `[start,end)` 理解错；字幕/全局轨时间基准；ffmpeg 缺 libx264/AAC；硬链接/输出盘问题；中途退出 | 检查 `movie.html` 脚本顺序；先 `render` 预检再 `generate:true`；确认 `end` 不含、帧率/范围；音频需先生成并回填 WAV（不录系统朗读）；确认本地 ffmpeg 构建与 `MW_FFMPEG`；用新输出目录；跑 `test_movie.py`、`test_headless.py`；不要超时盲目重试（可能已生成） |
| 剧本行/时间轴对不上，或导出 `.rgpj` 被内核拒绝 | 旧行号/`remap` 覆盖层错位；回声来源 `SpeechRate` 被误当字速；导出扩展行/标记注释/原注冲突被重拼；包含内核不认的 `<move>` 语法（历史第一集 14 行） | 行号 1 起、帧 0 起、区间左闭右开；`meta.author=="回声工坊工程"` 时 `SpeechRate` 不作字速；导出走 `export_doc_script`/`restore_doc_script` 不重拼；不认语法修稿或保持注释；跑 `script_roundtrip.py`、`test_command_zh.mjs`、`test_headless.py` |

## 6. 数据写回 / 单实例 / 隐私安全

| 风险/症状 | 根因/教训 | 处理 |
|---|---|---|
| 气泡/文字上下飘或换行与 Echo 旧工程不同 | 仍用 Canvas fontBoundingBox 基线/未解析 hhea/OS-2、普通 Text 未做标点避头尾、或 `^` 未进入手动换行 | 按第四十三轮规则核对 `MW.FontMetrics`、`baselineOffset(g,family,size)`、`MW.EchoText.lines`、`isRichText`；跑 `test_frontend_domain.mjs`、`test_bubble_echo_parity.py` |
| DynamicBubble 底图/文字/头文本错位或预览偏移 | 未按缩放后的九宫刻度/`fit_axis` 撑开、未裁剪、媒体预览没有画动态九宫底图、IPW 用未缩放尺寸 | 核对 `dynamicBubbleMetrics`/`drawDynamicBubble`/`dynamicSample`/`paintDynamicSample`、`echo-normal.js` 的 `.cv-bubble-preview`；跑 `test_bubble_echo_parity.py` |
| 右键整句预览太小/字被截，或 `effect=all` 停在半句 | `.rgl-linepreview` 旧宽度、`showLinePreview` 画布不是 512×288、`bubbleFullFrame` 把 `all` 按字数算 | 保持 `min(560px,92vw)`、`512×288`、`if (effect === 'all') return start + eFrames`；跑 `test_bubble_echo_parity.py` |
| 云端回归失败但本机通过 | 新测试/夹具未进 `cloud_branch.py` 白名单或未进 `cloud_regression.py` 分组；或旧 bin 缓存与工作树前端混用 | 检查 `cloud_branch.py --list`、`cloud_regression.py` 的 9 组矩阵；新增测试显式加入 `FILES`、二进制加入 `BINARY`；以同一 SHA 的 runtime 为准 |
| 测试/操作后真实工程被改 | 对真实 `.rgpj` 直接写回/出片/保存；`relink` 应用未用副本；旧版单实例仍在运行导致实际改的是旧会话 | 永远用临时副本；写回只 `/api/rgpj/save` + `createOnly` + `backup_rgpj`；`relink` 提交必须 `--copy`/新副本；`save_project` 另存新名；先保存退出旧版 |
| 新旧版同时启动只聚焦旧版/看不到改动 | 桌面单实例机制；旧版还在跑，新入口只唤醒旧窗口 | 先正常退出旧版（不要强杀未保存会话）再启动新版；`ci_windows.py` 会检查 18786 |
| 交接文档/私人工程/参考图/令牌被上传到云端或仓库 | 误把整个工作区上传；把私人路径加进 `cloud_branch.py`/`.gitignore` 失效；令牌进 URL/交接文档 | 只走 `cloud_branch.py` 白名单；检查 `--list`；绝不加入 `交接文档/`、`projects/`、`内部测试/`、`UI参考用-禁止删除/`、`回声工坊源码参考/`、`对话演出插件参考/`、`皮肤归档/`、`references/`、截图；令牌只进程内，泄露即撤销轮换；`.rgpj` `_moworkshop` 不用于安全认证 |
| 专业时间轴找不到某条子轨/旧测试超时 | 进入专业模式默认 `timelineMode='normal'`，层级分组默认收起；子轨仍有 hidden 属性 | 点对应父标签/`data-group-toggle` 展开，或点 `#tlModeSeg [data-tl="pro"]` 全轨道展开全部；测试可用 `full_tracks(page)`；根/主线始终可见 |
| 素材拖入没反应/背景或音乐只有 8px 宽/边缘把手被挡 | 未加载 `features/timeline/library-drop.js`；旧服务内核忽略 background/BGM hold；toast 挡住底部把手 | 确认 index.html 已加载 library-drop 且 `MW.LibraryDrop` 存在；服务端需含 `stmt_frames` 的 `allow_zero_hold` 改动；toast 已设 `pointer-events:none`；跑 `test_editor_round8.py` |
| AVG/专业卡片多角色只显示旁白或样式不一致 | 卡片模型/标题仍用 `speakers[0]`；两边各写头部/样式；检查器保存用了中文逗号 | 统一用 `MW.ScriptCard.model/headerHTML/speakerLabel` 与 `.mw-card` CSS；检查器 `normalizeSpeakers` 转 ASCII 逗号；跑 `test_editor_round8.py` |
| 卡片右键/AVG 底部时间轴旧引用报错 | `#avgTimeline` 已删除，旧 `?avgtlview=`/workbench lanes/snapshot 仍引用 | `MW.AVG.setTlView` 保留空操作；workbench/snapshot/audit 已移除 lanes/avgtlview 页面；新入口用卡片右键“定位剧本位置” |
| 默认主题不是跟随系统 | localStorage 旧 `mw.theme`/URL `?theme=` 覆盖；`skin_registry.py` 未重生成 | 清旧偏好或用 `?theme=auto`；跑 `py -3 -B tools/ui_skin/skin_registry.py` 并检查 `skins/index.js` 默认 `auto` |
| 时间轴按 Ctrl+K/Delete 没反应或片段裁切后两段重叠在起点 | 焦点停在隐藏弹窗按钮/输入框，快捷键被过滤；背景视频/画中画不推进时间，直接拆两行仍从同帧起 | 点片段已主动 blur；只对 `#modalRoot.open,#cmdkRoot` 让路；非推进片段裁切在第二段前插 `<at>:N`；跑 `test_editor_fixes.py` |
| 超级键抠不干净/视频不循环/无法保存参数 | 旧服务不认 `key/keycolor/tolerance/softness/spill` 或旧前端无 `keyedVideo`；`<video>` 参数逗号写错；循环设置被弹窗/检查器漏写 | 用新服务端/前端；时间轴视频右键“超级键 · 抠像与循环播放”或检查器视频区；确认 `loop=1` 和 `key=green/blue/custom` 写进剧本；跑 `test_editor_fixes.py` |
| 云端 `test_release_paths.py` 断言失败但本机通过 | `release_paths` 内部对根目录 `resolve()`；云端 Windows 临时目录可能是短路径/大小写不同，未解析的 `Path(tmp)` 与实际候选路径不相等 | 测试里先 `root = Path(tmp).resolve()`；或对比 `release_paths.release_candidates(root)` 顺序与实际路径；改后重跑 `test_release_paths.py` |
| 云端 / 本地出现被策略阻止的删除/权限错误 | 自动审批安全策略阻止某些清理；历史多次记录 `blocked by policy` | 不绕过策略，不换工具强删；保留原目录/记录原因；只清理明确属于本轮且允许的临时路径 |

## 7. 皮肤 / UI / 无障碍 / 交互

| 症状 | 根因 | 处理 |
|---|---|---|
| `skin_lint.py` 报错：结构层有视觉字面量/组件写死颜色/皮肤 token 缺/层归位错 | 违反 `@layer` 分层；新规则未放入对应文件；`!important` 出现在 components（`prefers-reduced-motion` 块除外）；皮肤 `skin.json`/`tokens.css` 不完整 | 按 `docs/architecture.md` §2.3、`tools/ui_skin/REGION_GUIDE.md`/`换肤手册.md` 归位；颜色走 token；跑 `skin_registry.py --check`、`skin_lint.py --strict --warn-as-error`；新皮肤先 `skin_registry.py` 生成 `index.js` |
| 换肤不生效/启动闪烁/默认皮肤不对 | `index.html` 中 `<link data-skin>` 排在 `skins/index.js` 后；`skins/index.js` 手改过期；`localStorage mw.skin/mw.theme` 或 URL `?skin=&theme=` 覆盖；默认现在是 `echo` | 保持 `<link data-skin>` 在 `scripts/index.js` 前（`skin_registry.py --check` 会查）；重新生成登记表；用 `?skin=echo&theme=dark` 验证；清/改 localStorage 偏好 |
| 弹窗/右键菜单被截断/出现浏览器原生 confirm/prompt | 旧代码用 `getBoundingClientRect` 在缩放动画中测量偏小；全库曾 46 处原生对话框 | 用 `offsetWidth/offsetHeight` + 先显示再定位 + `max-height`/滚动；统一 `MW.native`（confirm/prompt/alert/pickFiles），Tauri `pick_files` 走 `tauri-plugin-dialog`；`test_native_chrome.mjs` + UI a11y；不要重新引入 `alert/confirm/prompt` |
| 普通模式按钮/界面不像 Echo / 图标丢 | 历史 UI 迭代中按钮命名、分类折叠、图标符号、内联样式改类名；DOM 结构变了但样式/测试未跟 | 以当前 Echo 设计规范/皮肤与 `ui_test.py`/截图为准；改按钮同步 `TYPE_META`/`NEW_BUTTONS`、`skin_lint`、截图核对；不要碰 `MEDIA_DEFAULTS`/`ser()` 序列化格式（parity 敏感） |
| 键盘焦点/开关/弹窗无障碍回归 | 自定义 div 控件不聚焦、弹窗 Tab 外泄、焦点环缺失、减少动效未关、空白页/隐藏模式快捷键穿透 | 保持 `ui_a11y.py` 全项通过；新控件加焦点环/键盘操作；弹窗焦点陷阱+恢复；隐藏编辑区不响应快捷键；测试页面保存接口置空、不污染文档；不要用 375px 窄屏要求桌面应用（未适配，仅报告） |
| 舞台/面板拖拽卡顿或拖动时闪掉 | 拖动每帧重建 DOM、重复绘制覆盖层/检查面板；未用 rAF 合并 | 当前 `workbench.js` 原地 `updateGeometry`、rAF、`stage-pro.js` 拖动中跳过重建、`stage.js` 单次重绘；保持 `gpu-mode` 合成层；用 `test_drag_gpu.py`/`ui_live.mjs` 验证；无头测试无法量化真显卡帧率 |

## 8. Git / 文档 / 工作区

| 症状 | 根因 | 处理 |
|---|---|---|
| `git status` 大量修改/未跟踪，HEAD 落后，不知哪些是当前 | 历史通过 GitHub API/云端分支同步，未逐轮提交本地；12-18 重构文件（`domain/`、`features/`、`infra/`、`docs/`、`rules-wasm/` 等）很多未跟踪；本机 HEAD 停在旧提交 | **不要 reset/clean/整目录覆盖**；以工作树文件 + 最新云端成品为准；只做增量编辑；提交/上传前隔离文件清单，确认不含私人与无关改动；不要 `git add -A` |
| 旧文档导致改错（如 3 角色上限、默认 `cross=18`、10 秒限制、14 工具） | 根 `README.md`、`docs/STATUS.md`、部分 `docs/modules/export-echo.md`、`tools/README.md`、中间轮交接过期 | 按本技能 §0 口径；见 [history-and-decisions.md](history-and-decisions.md) §2 取代关系；改共享规则/数量后同步 `docs/architecture.md`/`docs/modules`/`docs/FILE_MAP.md`；引用旧文档标注日期 |
| 新增文件后 `FILE_MAP`/`check.py`/云端不认 | 未登记 `docs/FILE_MAP.md`；未加入 `index.html`/`movie.html`；纯领域未加 `test_frontend_domain.mjs`；云端未加 `cloud_branch.py` FILES | 按 `architecture-and-files.md` §6 清单逐项做；`check.py` 递归 JS 语法但仍需手动 HTML/测试/文档/上传白名单 |
| 历史验收截图/临时日志占空间、清理被拒 | 多轮测试产物在 `.build-tmp/`、`.ui-*`、`交接文档/验收截图-*`；部分删除请求被安全策略拒绝 | 不整目录清理（含其他任务资料）；只清理本轮明确路径；被拒不绕过，交接记录说明；验收证据按主题归档；新测试用 `MW_TEST_OUT` 临时目录避免再污染 |

## 9. 第44轮模块化拆分后的常见问题

| 症状 | 根因 | 处理与验证 |
|---|---|---|
| 页面一打开就报 `MW.Features.Stage.createXxx is not a function`、`Cannot read properties of undefined`，或工厂为 `undefined`；控制台在控制器里找不到 `MW.Features.<Area>` | 新拆的 `features/<area>/<topic>.js` 没加进 `frontend/index.html`（或放到了控制器之后）；或 `movie.html` 漏了出片用到的 `features/stage/*.js`；或新模块工厂名/命名空间拼错 | 按依赖顺序把 feature `<script>` 插到控制器前面（`stage.js`/`echo-normal.js`/`timeline.js`/`dialogs.js`/`rgl-editor.js`/`avg-studio.js`/`perf-stage.js` 之前）；出片路径同步 `movie.html`（当前 19 个 stage 绘制模块都在）；核对工厂名 `MW.Features.<Area>.createXxx`；`node --check` 新文件；跑 `contract_review.py` 与对应浏览器回归 |
| `contract_review.py` 突然少了几项/报 `... not found`、`AssertionError` 某条断言失败，但源码里明明有那段逻辑 | 拆分后控制器或门面没把新目录配进 `_BUNDLES`；或把断言依赖的字符串/函数移进了未列入的目录、重命名了；或 `_BUNDLES` 指向的目录路径写错 | 检查 `tools/contract_review.py` 顶部 `_BUNDLES`：每个控制器/门面必须指向 `frontend/js/features/<area>` / `crates/kernel/src/features/<area>`（`features/perf/{catalog_build,show,apply}.rs` 指向同名子目录；`server/lib.rs` 映射 `crates/server/src`）；跑 `py -3 -B tools/contract_review.py` 应 148 passed；不要把断言改成弱匹配来绕过 |
| 本机通过、云端缺新文件或回归缺组 | 第44轮拆出的 `features/**` 会自动上传（`frontend/js/**` 与 `crates/*/src/**` 在扫描范围），但**新测试/夹具/二进制**仍需显式进 `tools/cloud_branch.py` 的 `FILES`/`BINARY`；新测试未加 `tools/cloud_regression.py` 组（当前 9 组） | `py -3 -B tools/cloud_branch.py --list` 核对待上传清单；新测试/夹具加 `FILES`，二进制加 `BINARY`；测试加入 `cloud_regression.py` 对应组（`editor/stage/cli/parity/ui/bench/audit-*`）；必要时更新 `codex-windows.yml`；绝不放私人目录 |
| Rust 编译/clippy 失败：`private function/constant` 不可访问、unused import、`crate::xxx::tests` 找不到 | `#[path]` 子模块需要门面/兄弟模块的辅助，但辅助还是私有；门面 `pub use` 漏了旧公共项；测试模块路径/名字变了；子模块导入与门面 `use` 冲突 | 共享辅助改 `pub(crate)`/`pub(super)` 并在门面保留 `pub use` 旧名；子模块用 `use super::*` 或显式 `use super::xxx`；测试仍放 `features/<area>/tests.rs` 并 `#[cfg(test)] #[path=...] mod tests;`（`perf::tests`/`interactive::tests` 路径要保留）；跑 `cargo clippy --workspace --all-targets -- -D warnings` + `cargo test --workspace --lib -- --test-threads=4` + `snippets_context` |
| 改了 `rules/richtext/layout/model/media/motion/formulas.rs` 后启动报规则版本不一致，或拆这些文件后 revision/哈希对不上 | 这 7 个文件由 `rules::revision()` 直接哈希，拆分/移动会让 revision 变化或漏算新文件；也可能只是改完没重建 WASM 或新旧 server/桌面混用 | **不要拆这 7 个文件**；在原文件改；改完 `py -3 -B tools/build_rules.py` → `node tools/test_kernel_rules.mjs` → `contract_review.py`；使用同源重建的 server/桌面（不要新 WASM 配旧 exe） |
| 拆分后旧功能/旧插件调用报 `MW.Stage.xxx undefined`、`crate::timeline::xxx` 不存在、`perf::tests` 路径消失 | 把公开 API 改成了模块内部函数、删除/重命名了旧门面导出或测试路径 | 控制器保留旧公开对象/函数并委托工厂；Rust 门面 `pub use` 旧公共项并保留 `#[cfg(test)] mod tests` 路径；看 `docs/modules/refactor-module-map.md` 的映射核对；跑对应回归与 `check.py` |
| 同一逻辑在控制器和 feature 各留一份，修一处另一处不生效 | 拆分时复制而非委托；或两个 feature 各自解释同一规则 | 立即收敛为单一来源：纯规则放 `domain/` 或 Rust 共享规则，控制器只调用工厂；按 `SKILL.md` §3.10 和 `domain-rules-and-invariants.md` §11 检查；用 `rg` 找重复实现并补契约/回归 |
| 文档/维修地图与实际不符（`FILE_MAP` 找不到新模块、`refactor-module-map.md`/`维修手册.md` 没更新） | 拆分后只改了代码没登记；或文档还在写旧控制器行数/文件列表 | 同步 `docs/FILE_MAP.md`、`docs/modules/*.md`、`docs/modules/refactor-module-map.md`、`docs/维修手册.md`（若存在）、`docs/architecture.md`；以实际工作树文件与行数为准；不要把历史交接数字当现状 |

## 10. 第45轮 UI/交互重构后的常见问题

| 症状 | 根因 | 处理与验证 |
|---|---|---|
| 素材库页签顺序/入口对不上，找不到“快速插入”“对话框设计”，或音频页出现重复二级标题 | 第45轮已精简素材库：`features/library/material-panels.js` 按页签渲染 `cast/scene/audio/style/layers`，`panels.js` 通过 `materialPanels()` 注入 ctx；测试断言页签顺序、角色折叠树、音频直出 `audio-bgm/audio-sfx`、特效箱子含 `style-quick/style-perf` | 确认 `index.html` 中 `features/library/material-panels.js` 在 `panels.js` 前；`_BUNDLES` 含 `panels.js`→`features/library`；检查 `panels.js` 的 `materialPanels` 注入项；跑 `py -3 -B tools/test_round45_ui_ae.py` |
| 容器时间轴展开没有属性行、小时钟不写轨道，或旧模板关键帧动画丢失 | `features/composer/timeline-props.js` 未在 `composer.js` 前加载；或 `features/stage/scene-prop-tracks.js` 未在 `scene-engine.js` 前加载/`movie.html` 漏载；轨道在 `layer.extra.animTracks`，无该字段时应回退旧 `keys`；`encode/decode` 不得丢旧 `keys` | 查 `index.html`/`movie.html` 脚本顺序与 `_BUNDLES`（`composer.js`→`features/composer`）；确认 `PropTracks.hasAny/apply` 与 `timeline-props.propsFor/seed/freeze`；跑 `test_round45_ui_ae.py`、`test_scene_ui.py`、`test_scene_roundtrip.mjs` |
| 调整图层不生效、影响错层，或导出后效果不一致 | `adjust.layer` 必须在 `scene-engine.js::effect()` 按绘制位置作用于下方已合成画面；参数默认 `0/100/0/100/0/0`，`target=0`；图层顺序不对会看起来无效 | 核对 `type='效果',fx='adjust.layer',target=0` 与 `p` 六参数、图层顺序；跑 `test_round45_ui_ae.py`；导出与预览共用 `scene-engine.js`，检查 `movie.html` 加载 `scene-prop-tracks.js` |
| 容器设置没有内置模板卡片 / 点击不载入模板 | `rackTplOpen` 卡片只渲染 `templates()` 中 `builtIn` 项（最多 12 张，测试要求至少 8 张）；`useTemplate` 由 `composer.js` 注入；catalog 未加载或没有内置模板时为空 | 看 `#cmRack .cr-template-card`/`data-cm="rackTplOpen:*"`、`containers.js::templatesHTML`、`composer.js` 的 `useTemplate`；跑 `test_round45_ui_ae.py` |
| 演出台仍看到 HUD/操作提示/角标/颗粒 | 测试指向旧前端/旧服务或浏览器缓存；工作树 `frontend/index.html` 已不再包含 `.stage-hud/#stageHint/.stage-grain/.stage-corner`（`stage.css` 旧选择器残留不代表有 DOM） | 设置 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 指向当前工作树或新成品；强刷缓存；跑 `test_round45_ui_ae.py` |
| `test_round45_ui_ae.py` 找不到服务或直接失败 | 脚本用 `release_paths.default_server/default_frontend`，默认可能选到旧 `bin/摸工坊-*`；新前端脚本缺失会导致页面工厂 undefined | 显式设置 `MW_TEST_SERVER` 为当前 server、`MW_TEST_FRONTEND` 为当前 `frontend`；`node --check` 三个新模块；确认 `scene-prop-tracks.js` 在 `movie.html` 与 `index.html` 的 `scene-engine.js` 前；该测试在云端 `cloud_regression.py` 的 `editor` 组 |
