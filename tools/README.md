# 摸工坊 · 工具目录

改 UI、跑回归、云端发布用的维护工具（不用开窗口、不用盯屏）。

## 0. 环境与默认路径

- **用 `py -3 -B` 启动 Python**（`-B` 避免生成 `__pycache__`；本机 `python` 可能不是同一个解释器或不可用）。
- **构建时设置纯 ASCII 的 `CARGO_TARGET_DIR`**（例如 `E:\moworkshop-build\target`），避免中文路径下 MinGW `ld` 链接失败；`tools/check.py` 未设置时会自动探测 `~/.cargo-target-mw` / `%LOCALAPPDATA%\moworkshop-target`。
- **`MW_TEST_SERVER` 必须指向当前版本**，例如：
  - 旧可运行便携版：`E:/网页小工具/摸工坊/bin/摸工坊-导出命名与滚动修复-20261223/moworkshop-server.exe`（最新云端包解压目录以 `云端交付/` 为准）
  - 或 `tools/check.py --build-server` 刚生成的 `bin/moworkshop-server.exe`
  - 不要指向已删除的旧 `bin/摸工坊-*` 目录或旧版 exe。
- **`MW_TEST_FRONTEND`** 默认与服务端配套：`tools/release_paths.py` 会选 `bin/` 下最新的 `摸工坊-*` 目录（必须同时含 `moworkshop-server.exe` 与 `frontend/`，按目录日期 → `build-manifest.json` 的 `cloudRun` → mtime → 名称确定性排序）；环境变量优先级最高。未设置且无发布目录时，前端回退仓库 `frontend/`。
- **Playwright + msedge**：浏览器回归脚本（`tools/test_*.py`）使用 `playwright.sync_api` 并 `pw.chromium.launch(channel='msedge', headless=True)`；需要 `py -3 -m pip install playwright` 和系统 Microsoft Edge，通常不需要 `playwright install chromium`。`ui_test.py` / `ui_snapshot.py` 直接调用本机 `msedge.exe`。
- **Node 22+**：`ui_live.mjs` / `ui_stage.mjs` 用调试协议和内置 WebSocket。
- 测试脚本不会覆盖用户工程：它们通常自起临时服务、临时 `projects`；`MW_TEST_OUT` 可选存截图目录。`tools/test_movie.py`、`tools/test_editor_enhancements.py` 由主流程单独维护。
- 技能镜像：`py -3 -B tools/sync_skill.py --check` 校验 `skills/moworkshop-maintenance/` 与 `~/.agents/skills/moworkshop-maintenance/` 一致；不带 `--check` 时安全替换目标技能目录。

## 1. 统一门禁：`tools/check.py`

```bat
py -3 -B tools/check.py --no-clippy --no-tests   :: 静态快捷门禁（改文档/CSS/前端时常用）
py -3 tools/check.py                             :: 静态 + Rust clippy + workspace lib 单测
py -3 tools/check.py --live                      :: 额外起临时服务跑自检/中文指令/剧本往返/全皮肤审计
py -3 tools/check.py --build-server              :: 重新编译 moworkshop-server 并同步到 bin/（配合 --release）
py -3 tools/check.py --audit-skin echo --audit-theme dark
```

- 静态部分：皮肤登记表、CSS 契约与皮肤钩子、语义契约门禁（`contract_review.py`）、发布目录定位回归（`test_release_paths.py`）、演出模板/翻转/坐标/共享规则回归、**前端纯领域模块回归**（`tests/frontend/test_frontend_domain.mjs`）、**递归 JS 语法检查**（`node --check` 扫描 `frontend/js/**/*.js`，当前 97 个 .js 脚本，含 `shared/domain/infra/features/vendor` 子目录）。
- `--live` 默认服务：优先 `MW_TEST_SERVER`，否则 `release_paths.default_server()` 选最新 `bin/摸工坊-*`；若已 `--build-server` 则直接用新构建的 `bin/moworkshop-server.exe`。`--live` 内部显式把仓库 `frontend/` 传给临时服务和 `test_stage_coordinates.py`。
- `--no-clippy --no-tests` 仍会跑完上面全部静态检查，适合并发改文档/前端时的快速回归。

## 2. 前置服务（浏览器 + 无头工具共用）

```bat
"E:\网页小工具\摸工坊\bin\摸工坊-导出命名与滚动修复-20261223\moworkshop-server.exe" --port 8787 ^
  --frontend "E:\网页小工具\摸工坊\bin\摸工坊-导出命名与滚动修复-20261223\frontend" ^
  --projects "E:\网页小工具\摸工坊\projects"
```

- `ui_test.py` / `ui_a11y.py` / `ui_audit.py` 等默认连 `http://127.0.0.1:8787`；`ui_snapshot.py` 默认 `http://127.0.0.1:8799`，均可用 `--base` 改。
- 挂真实工程用 `--open "<工程.rgpj>"`；真实工程只读打开可以，别拿它做写回测试。
- 浏览器测试脚本默认自己起临时服务（`release_paths` 选最新发布目录，或 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 覆盖），不需要先手工启动。

## 3. 无头自检（回归功能）

```bat
py -3 -B tools/ui_test.py
py -3 -B tools/ui_test.py --json
py -3 -B tools/ui_test.py --base http://127.0.0.1:8799 --selftest-param "?selftest=1&line=120"
```

- 跑前端 20 项自检（bootstrap / timeline / editor / clips / inspector / library / stage / 控件 / 模式 / 选中 / 网格 / 服务端更名 / 导出三件套 / 导出 .rgpj / 无 JS 错误）。
- 退出码：0 全过，1 有失败，2 加载失败 → 可直接接 CI 或批处理。

## 4. 批量截图（视觉回归）

```bat
py -3 -B tools/ui_snapshot.py
py -3 -B tools/ui_snapshot.py --only normal,pro,buttons
py -3 -B tools/ui_snapshot.py --base http://127.0.0.1:8787 --out "E:\moworkshop-build\shots\ui" --scale 1600x900
```

截图项由 `tools/ui_snapshot.py` 的 `SHOTS` 决定（当前 32 项）：普通模式各媒体/角色/剧本页签、专业模式（全轨道/剧本坞/舞台专注）、AVG 模式（Block/调试/布局/演出视图）、导出/导入/设置/AI/MCP/问题/回声工程/工程管理、控件目录等。`SHOTS` 中的 `01-simple` 是历史遗留项（简易模式已移除，模式现为普通/专业/AVG/演出台），实际行为以脚本与页面为准。支持 `--skin`、`--theme`、`--motion`、`--extra`。

## 5. 页面内的截图/测试参数

- `?selftest=1` 跑自检，标题显示 `SELFTEST OK 20/20`。
- 剧本里碰到回声工坊不认、但摸工坊已实现的扩展语法（演出指令、`# mw-track:` 轨道状态、`# mw-pos:` 站位等），**普通导出会原样保留**；选「回声工坊」格式（`rgl-echo`）导出时这些行会转成 `# [摸工坊扩展] 原行` 注释，重新导入自动还原（行号不变）。这是双向互转机制，不是导出失败。
- `?shot=` 常用值：`normal`（配合 `media/char/tab`）、`pro`、`avg`、`export`、`import`、`settings`、`ai-settings`、`appearance-settings`、`ai`、`mcp`、`problems`、`rgpj`、`project`、`buttons`（等同 `?gallery=1`）、`portrait`、`tour`、`fx`、`history`、`coordinates`。
- `?mode=` 指定模式：`normal`（普通）/`pro`（专业）/`avg`（AVG）/`stage`（演出台）；旧 `simple` 已移除。
- `?line=120&frame=600` 定位到某句/某帧。
- `?pick=1` 普通模式自动选中第一张素材（截图用）。

### 普通模式（回声工坊复刻）专用参数
| 参数 | 作用 | 例 |
|---|---|---|
| `media=` | 打开某个媒体页签（Pos/Text/Bubble/Animation/Background/Audio） | `?shot=normal&media=Bubble` |
| `sel=` | 选中指定材料 | `&sel=史耐尔_开心` |
| `char=` | 打开「角色-某角色」页签 | `&char=符识` |
| `diff=` | 选中某差分 | `&char=符识&diff=开心` |
| `tab=script` | 打开当前集的剧本页签 | `?shot=normal&tab=script&line=120` |
| `ep=` | 打开/切换到指定集 | `&ep=第一集` |
| `epseq=` | 连续切集（回归"切一次后失效"的 bug） | `&epseq=第一集,第三集` |

### 皮肤相关参数

| 参数 | 作用 | 例 |
|---|---|---|
| `skin=` | 指定皮肤（`frontend/skins/` 下的文件夹名） | `?skin=echo`、`?skin=macos`、`?skin=studio` |
| `theme=` | 指定明暗 | `&theme=dark` |
| `enh=` | 只挂指定的增强器（调皮肤脚本用） | `&enh=lucian-tip,lucian-seg` |
| `freeze=1` | 关掉过渡和动画（截图比对用，ui_snapshot.py 默认会加） | |
| `audit=1` | 跑界面审计（见下） | `&audit=1&probe=<一段 JS>` 调试 |

优先级：网址参数 > 上次在设置里选的 > 默认皮肤 / 跟随系统。

## 6. 界面分层与皮肤工具（`tools/ui_skin/`）

改界面、做皮肤时的全套工具。先看这两份文档：
- **`tools/ui_skin/换肤手册.md`**——换一套 UI 怎么做（三档：换气质 / 换控件形态 / 换结构与动效）
- **`tools/ui_skin/REGION_GUIDE.md`**——改界面本身要守的规矩（分层、token、对比度）

| 工具 | 干什么 | 常用命令 |
|---|---|---|
| `skin_registry.py` | 扫描皮肤包，生成登记表 `frontend/skins/index.js`；加 / 删皮肤后跑一次 | `py -3 -B tools/ui_skin/skin_registry.py`、`--check` 只校验 |
| `skin_lint.py` | 契约检查：样式是否在具名层里、骨架层没混进视觉、没写死颜色、token 齐全、皮肤钩子有效 | `py -3 -B tools/ui_skin/skin_lint.py --strict --warn-as-error` |
| `ui_audit.py` | 运行时审计：每处文字的对比度（≥ 4.5）、字号（≥ 11px）、是否被裁切、整页横向溢出 | `py -3 -B tools/ui_skin/ui_audit.py --base http://127.0.0.1:8787 --live`、加 `--theme dark` / `--skin ink` / `--only pro,avg` / `--json 结果.json`（`--live` = 真实 1600×900 窗口引擎，需要 Node 22 以上；不加量的是 754×487 的窄窗口） |
| `ui_snapshot.py` | 批量截图（虚拟时钟，默认冻结动画，适合比对布局） | 见第 4 节；`--skin` `--theme` `--motion` `--extra` |
| `ui_scene.py` | 交互场景拍照：提示气泡 / Toast / 命令面板 / 右键菜单 / 播放键 / 滑块气泡 / 空状态 | `py -3 -B tools/ui_skin/ui_scene.py --base http://127.0.0.1:8787 --theme dark --only toast,cmdk` |
| `ui_live.mjs` | **真实时间**拍照引擎（调试协议驱动 Edge）：打开页面 → 执行一段 JS → 等动画走完 → 截图。带动画的页面用它，不会截到一半 | `node tools/ui_skin/ui_live.mjs --base http://127.0.0.1:8787 --url "?shot=pro&mode=pro" --js "MW.Dialogs.openCmdk()" --out E:\a.png` |
| `ui_a11y.py` | 键盘 / 动效 / 窄屏自检：每个控件键盘聚焦时看得出焦点在哪、开关能用键盘切换、弹窗里 Tab 不外泄且关掉后焦点回去、系统开「减少动态效果」后没有还在动的东西、375 宽溢出情况（只报告） | `py -3 -B tools/ui_skin/ui_a11y.py --base http://127.0.0.1:8787`、加 `--skin ink` / `--theme dark` / `--only toggle-keys,reduce-motion` |
| `ui_stage.mjs` | 演出台 / 时间轴演出效果的真实时间截图与冒烟（调试协议驱动 Edge） | `node tools/ui_skin/ui_stage.mjs --base http://127.0.0.1:8787`、可加 `--out`、`--shot`、`--js` |

`ui_live.mjs` 还能模拟真实按键和系统设置，调键盘 / 动效问题时直接用：`--keys "Tab,Tab,Space,Enter,Escape"`（`Shift+Tab` 反向走）、`--tab-to "<选择器>"`（一直按 Tab 直到焦点落到它上面，先于 `--keys` 执行）、`--probe "<JS>"`（按完读一段值）、`--reduce-motion`（模拟「减少动态效果」）、`--zoom "<选择器>,<倍数>,<留白>"`（局部放大截图）、`--ring-shot "<选择器>,<选择器>"`（控件聚焦前后各拍一张比像素，看有没有焦点环）。

- 以上工具都会在项目盘下建临时目录（`.ui-audit-tmp`、`.ui-snap-profile`、`.ui-live-profile-*` 等），用完自动删；不往 C 盘写东西。
- `ui_live.mjs` 需要 Node 22 以上（自带 WebSocket）。
- 打开 `http://127.0.0.1:8787/?shot=buttons` 是**活样式指南**：用真实控件渲染，并列出当前皮肤下每个 token 的实际取值和对比度。

## 7. 云构建与发布流程

本地只改代码；编译/打包/截图可交给 GitHub Actions（Windows MSVC 工具链）：

| 流程 | 脚本/工作流 | 产物 |
|---|---|---|
| 云端状态/触发/下载 | `py -3 -B tools/cloud.py status`、`shots`、`build`、`watch <run_id>`、`download <run_id> <目录> --name <关键字>` | 需 `GITHUB_TOKEN`/`GH_TOKEN` 或 origin 自带凭据 |
| 晴窗 Windows 单窗便携构建 | `.github/workflows/codex-windows.yml`（4 个 job：core/checks/regression/desktop；regression 9 组）；`py -3 -B tools/cloud_branch.py` 仅预检（`--only` 可限定补传范围），`--publish` 才用已有 GitHub 凭据建分支；新增测试/夹具需显式加入 `FILES`/`BINARY`，分组登记在 `tools/cloud_regression.py`；云端 desktop 任务先用 `py -3 -B tools/fetch_ffmpeg.py --dest src-tauri/resources` 下载内置 FFmpeg | Artifact `MoWorkshop-Windows-<sha>` → 解压/校验到 `bin/摸工坊-*`，含 `摸工坊.exe`、`moworkshop.exe`、`moworkshop-server.exe`、`frontend/`、`ffmpeg.exe`、`ffprobe.exe`（内置编码器）、`FFMPEG-LICENSE.txt` |
| Tauri 安装包 | `.github/workflows/build-tauri.yml`（或 `cloud.py build`） | MSI + NSIS + 绿色版 |
| 前端设计图 | `.github/workflows/cloud-ui-shots.yml`（或 `cloud.py shots`） | Artifact `MoWorkshop-UI-Shots-<序号>` |
| 常规 CI | `.github/workflows/ci.yml`、`parity.yml` | 门禁，不产出文件 |

- 发布产物目录约定：`bin/摸工坊-<主题>-<日期>/`；拿到新 artifact 后解压到新目录并校验 exe/frontend（当前包无 `build-manifest.json`），再更新本文件/README 中的最新路径。`tools/release_paths.py` 会自动按日期/清单/mtime 选最新目录，测试脚本无需硬编码旧路径。
- 详细步骤见 `docs/云端流程.md`；本地源码构建见根目录 `README.md` 与 `docs/testing.md`。

## 气泡/文字坐标回归（第四十三轮）

```bash
node tests/frontend/test_frontend_domain.mjs        # 19 passes（含字体度量/换行）
py -3 -B tools/contract_review.py                   # 148 项契约
py -3 -B tools/test_bubble_echo_parity.py           # 8 项浏览器回归（需 MW_TEST_SERVER/FRONTEND/OUT）
```

新增文件：`frontend/js/domain/font-metrics.js`、`frontend/js/domain/echo-text.js`、`tools/fixtures/ascent-test.ttf`、`tools/test_bubble_echo_parity.py`；详情见 `docs/modules/frontend-stage.md` 与第四十三轮交接。

## 设计基准
- 窗口 1600×900（16:9），最小 1152×648
- 所有视觉只从契约 token 取值（`frontend/css/core/tokens.css`）：字号 11 / 12 / 13 / 15 / 18 / 22，圆角 4 / 6 / 8 / 12 / 16，控件高 24 / 28 / 32
- 正文对比度 ≥ 4.5:1；强调色 / 状态色当字用「文字版」token（`--accent-ink` `--ok-ink` …）
- 按钮：默认 / `.primary` 主操作 / `.ghost` 次操作 / `.danger` 危险，键盘有焦点环
- 键盘：能操作的控件都要能聚焦、看得出焦点在哪；空格 / 回车落在键盘聚焦的按钮和开关上时归控件自己，不会同时触发播放
