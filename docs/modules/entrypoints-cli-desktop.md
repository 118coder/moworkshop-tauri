# 模块：入口端（CLI / 桌面宿主 / 兼容入口）

## 职责

负责把内核/服务能力包装为可执行入口，不包含业务编译规则：

- `crates/cli`：`moworkshop.exe` 命令行，支持无窗口工作流（工具调用、MCP stdio、校验/编译/导出/渲染/重找素材/智能建项/新建/导入日志/serve 等）。
- `crates/desktop`：旧命令名兼容入口 `moworkshop-desktop.exe`，只转交同目录的 `moworkshop-app.exe` 或 `摸工坊.exe`，不启动外部浏览器/巡检进程。
- `src-tauri`：Tauri 2 桌面宿主（独立 workspace）：进程内起本地 HTTP 服务、无边框 WebView 窗口、原生文件选择、单实例、自动更新检查/下载/自替换；`--self-check` 用于 CI 无窗自检。
- `crates/server/src/main.rs`：独立 `moworkshop-server.exe` 入口（见 `server-infra.md`），也可由 CLI `serve`/桌面宿主使用。

## 入口文件

| 文件 | 说明 |
|---|---|
| `crates/cli/src/main.rs` | `main()`/`execute()`：参数解析与命令分发；通过 `moworkshop_server::Headless` 调用 MCP 工具；`load()` 支持 `.rgpj` / `.rgl`（同目录 `characters.tsv`/`CharTable.tsv`、`media.txt`/`MediaDef.txt`）/ `project.json` / 工程目录 |
| `crates/cli/Cargo.toml` | 二进制名 `moworkshop`；依赖 kernel + server + serde/serde_json |
| `crates/desktop/src/main.rs` | 兼容启动器：查找同目录 `moworkshop-app.exe`/`摸工坊.exe` 并以参数 `spawn`；找不到则 MessageBox 提示 |
| `crates/desktop/Cargo.toml` | 二进制名 `moworkshop-desktop`；只依赖 `moworkshop-server`（实际不用于转发逻辑，保持历史构建兼容） |
| `src-tauri/src/main.rs` | Tauri 应用 `moworkshop-app`：`pick_files`、`update_check/update_install/update_quit/update_state` 命令；`main()` 找 `frontend/index.html`、准备 `projects`/`.webview` 数据目录、绑定 `127.0.0.1:18786`（冲突则随机端口）、启动 `moworkshop_server::run_on`、创建无边框窗口（`?desktop=1&tauri=1`，导航限制 127.0.0.1:port，拒绝新窗口）、`--self-check` 隐藏窗口等待 JS 报告 `MW_UI_READY` 并写 `window-check.txt` |
| `src-tauri/src/updater.rs` | 检查更新（GitHub Releases `update-manifest.json`）、下载 zip/NSIS、校验 sha256、写 PowerShell 更新器/静默安装、清理 `.update-*` 临时目录；确定安装形态/当前版本 |
| `src-tauri/Cargo.toml` | 独立 workspace 包 `moworkshop-app`；Tauri 2 + single-instance + dialog 插件、reqwest(rustls)、zip、sha2/hex |
| `src-tauri/tauri.conf.json` | 产品名 MoWorkshop、identifier、frontendDist `../frontend`、bundle NSIS/MSI、资源 `../frontend/`、窗口列表为空（由 Rust 创建） |
| `src-tauri/capabilities/default.json` | Tauri 2 能力权限配置 |
| `src-tauri/build.rs` | Tauri build script（`tauri_build::build()`） |
| `crates/server/src/main.rs` | 独立网页服务入口（详见 `server-infra.md`） |

## CLI 命令速查

（实现见 `crates/cli/src/main.rs`，完整参数/行为以 `--help` 与 `docs/API.md` 为准）

| 命令 | 作用 |
|---|---|
| `serve [目录] [--port 8787] [--frontend 前端] [--projects 工程目录] [--open 工程]` | 启动本地 HTTP 服务（阻塞） |
| `tools` / `call <工具名> [--args JSON或@文件]` | 列出/调用 MCP 工具；`call` 可不带 `moworkshop_` 前缀；支持 `--project`/`--episode`/`--projects`/`--frontend`/`--media-root` |
| `state` / `validate` / `compile` / `export` | 无窗口工作流；`validate` 失败退出码 1，参数/执行失败 2；`export --format rgl|rgl-echo|srt|csv|json|manifest|xml|rgpj|... [--compat] [--json] [--out]` |
| `render <工程> [--args ...]` | 离线成片（默认预检；`generate:true` 生成；支持 `format:png` + `start` 等） |
| `relink <工程> [--media-root ...] [--args ...] [--copy 新副本名]` | 素材找回：默认只查缺失；提交需 `choices`/`apply:true`/`ifRevision`/`--copy`，绝不改原件 |
| `smart <UTF-8 稿件> --projects 目录 --args '{...}' [--template-file main.rgint]` | 智能建项：先预览，再带 `planId`+`generate:true` 新建多集 RGPJ |
| `episodes <工程.rgpj>` | 列出 `.rgpj` 剧集 |
| `mcp [--url http://127.0.0.1:8787]` | JSON-RPC stdio；不带 `--url` 时进程内 `Headless`；带 `--url` 转发到服务 |
| `catalog` / `new <名称> [--dir 目录]` / `import-log <文件>` | 静态目录、新建示例工程、日志转 RGL |
| `help` / `--help` | 帮助 |

## 桌面宿主流程

```
摸工坊.exe / moworkshop-app.exe
  └─ main()
       ├─ updater::cleanup() 清理上次更新临时目录
       ├─ 找 frontend/index.html（exe 同目录 frontend、resource、../frontend、manifest 相邻）
       ├─ 准备数据目录：exe 同目录（projects、.webview），失败回退 app_local_data_dir
       ├─ 绑定 127.0.0.1:18786（失败则随机端口）
       ├─ 线程启动 moworkshop_server::run_on(listener, frontend, projects, --open 参数)
       ├─ 创建无边框 WebView 窗口 → http://127.0.0.1:<port>/?desktop=1&tauri=1
       ├─ --self-check：隐藏窗口，等页面标题 MW_UI_READY，写 window-check.txt 后退出
       └─ 退出/关闭窗口 → 进程结束（服务线程随进程结束）
```

- 前端通过 `window.__TAURI_INVOKE__`/`window.__TAURI__.core.invoke` 调 `pick_files`（文件选择）与 `update_*`（更新）；`updater.js` 只在 Tauri 下启用，浏览器静默跳过。
- 单实例插件：第二个实例启动时聚焦已有主窗口（忽略 `--self-check`）并退出（由插件行为）。
- 更新策略（`updater.rs` 注释）：绿色版下载 zip 解压到 `.update-next` + PowerShell 更新器等主进程退出后替换并重启；安装版下载 NSIS 静默安装；不强制，由前端浮窗用户决定。

## 依赖

- CLI：`moworkshop-kernel`（`catalog`/`export`/`importer`/`project`/`rgpj`）、`moworkshop-server`（`Headless`）、`serde`/`serde_json`；自身只做文件读取、参数解析、stdio/HTTP 传输，不复制工具逻辑。
- Desktop 兼容入口：仅标准库 + Windows `user32` MessageBox（通过 `extern` 链接），不依赖 kernel/server 代码（Cargo 依赖 server 为历史/构建一致性）。
- Tauri：`moworkshop-server`（`run_on`）、`tauri` 2、`tauri-plugin-dialog`、`tauri-plugin-single-instance`、`reqwest`（blocking/rustls/json）、`zip`、`sha2`/`hex`、`serde`/`serde_json`。
- 资源：`frontend/` 目录（index.html、JS/CSS/skins/assets）；`src-tauri/icons/icon.ico`。

## 边界与不变量

1. **入口薄、规则深**：CLI/桌面入口不实现解析/编译/导出规则；通过 kernel 公共 API 或 `Headless` 工具调用。新增逻辑优先放 kernel/server，由入口转发。
2. **CLI 输出/退出码契约**：成功结果输出 JSON（或按 `--out` 写文件；`validate` 非 `--json` 输出可读中文摘要）；业务校验失败 `validate` 退出码 1；参数/执行失败退出码 2 并 stderr 输出 `{ok:false,error}`；`call` 不保存内存编辑（多步编辑用持久 `mcp` 会话 + `save_project` 副本）。
3. **原工程只读保护**：`relink` 提交必须 `--copy`；`rgpj` 写回仅显式接口；`smart` 只在 `--projects` 内新建不覆盖；`export --out` 由用户显式指定新路径。
4. **桌面前端加载顺序/资源**：Tauri `frontendDist` + `resources` + 运行期多路径查找；`on_navigation` 只允许当前 `127.0.0.1:<port>` HTTP；`on_new_window` 拒绝；`pick_files` 通过 `tauri-plugin-dialog` 阻塞版本（在阻塞线程池）；`withGlobalTauri: true` 供前端 `window.__TAURI__` 使用。
5. **端口/单实例**：桌面首选 `18786` 以保持 localStorage 同源（快捷键/主题/面板状态）；被占用时随机端口；单实例插件防止多窗口；`--self-check` 不显示窗口、不编辑/保存工程，只验证 `MW`/`MW.Rules`/`S.tl`/`Home`/`Composer`/`Atelier`/`canvas` 就绪与单窗口数量。
6. **无外链/任意导航**：窗口拒绝新窗口与非本机导航；`native-chrome.js` 在桌面模式拦截刷新/DevTools/缩放/拖入打开；更新只从配置 GitHub 仓库。
7. **Tauri 独立 workspace**：`src-tauri/Cargo.toml` 顶部 `[workspace]` 使根 `cargo test --workspace` 不构建 Tauri；本机 GNU 工具链有 dlltool 问题，正式构建走云端 MSVC（`.github/workflows/build-tauri.yml` / `codex-windows.yml`）。
8. **兼容入口不漂移**：`crates/desktop` 只查找同目录目标并转发参数，不自己起服务/浏览器；找不到时提示用户启动新版 `摸工坊`。

## 测试与验证

- 无头 CLI/MCP 契约：`py -3 -B tools/test_headless.py <moworkshop.exe>`（覆盖 tools、state、call、validate、export、render 预检、relink、smart、voice_plan/synthesize 预检等，无浏览器/HTTP）。
- 离线成片：`py -3 -B tools/test_movie.py <moworkshop.exe> [frontend]`（需 ffmpeg + Edge/Chrome）。
- 语音/素材找回/智能建项/写回：`test_dubbing.py`、`test_relink.py`、`test_smart.py`、`test_rgpj_copy.py`。
- 桌面单窗自检与便携目录：`py -3 -B tools/ci_windows.py --app <moworkshop-app.exe> --server <moworkshop-server.exe> --dest <新目录>`（先查服务，再用 `--self-check` 校验 `MW_UI_READY | windows=1 | port=...`，创建便携目录；不编译/不推送）。
- 手工验证：
  - CLI：`moworkshop.exe --help`、`tools`、`state --project ...`、`export ... --format ...`、`mcp` 管道 JSON-RPC。
  - 桌面：启动 `bin/摸工坊.exe` 或 `moworkshop-app.exe`，打开示例工程，确认窗口/端口/更新浮窗/文件选择正常。
- 构建检查：
  - `CARGO_TARGET_DIR=<ASCII> cargo build --release -p moworkshop-server -p moworkshop-cli -p moworkshop-desktop`
  - `cargo build --release --manifest-path src-tauri/Cargo.toml`（建议云端 MSVC）

## 扩展点

- **新增 CLI 子命令**：在 `crates/cli/src/main.rs` 的 `execute()` 匹配分支/帮助文本中增加；优先调用 `Headless` 已有/新增 MCP 工具（同时在 `crates/server/src/mcp.rs` 注册 schema）；补 `tools/test_headless.py` 或专用测试与 `docs/API.md`。
- **新增 Tauri 命令**：在 `src-tauri/src/main.rs` `invoke_handler` 注册，前端经 `core.js`/`native-chrome.js`/`updater.js` 的 `invoke` 封装调用；注意 `capabilities/default.json` 权限与安全（不暴露任意路径/命令执行）。
- **更新流程**：`src-tauri/src/updater.rs` 与 `tools/release_update.py`、`.github/workflows/build-tauri.yml` 的 Release 资产/manifest 对齐；版本号与 `tauri.conf.json`/`MW.PRODUCT_VERSION` 统一。
- **桌面资源/路径**：若改变打包布局，同步 `tauri.conf.json` `resources`、`build-tauri.yml` 的 portable 目录复制、`src-tauri/src/main.rs` 的 frontend 查找列表、`tools/ci_windows.py`。
- **入口拆分**：如需把 CLI 参数解析拆成模块，保持 `moworkshop` 二进制名与命令/JSON 输出契约；桌面兼容入口保持极薄。
