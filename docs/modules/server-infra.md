# 模块：本地服务与基础设施适配（server-infra）

## 职责

`crates/server` 是本地 HTTP 服务与「外部世界」适配层：纯标准库网络服务、文件读写与安全白名单、MCP/JSON-RPC 状态机、音频/语音、打包/找回、离线出片编排、对话框与 xlsx 解析。它把领域层 `moworkshop_kernel` 的纯数据/纯规则暴露为接口，不重复实现业务规则。

### 模块一览

| 文件 | 职责 |
|---|---|
| `crates/server/src/lib.rs` | 服务核心（3452→1046 行）：`App` 状态（`frontend`/`projects`/`last`/`preview`/`asset_roots`/`source_files`/`search_roots`/`current_root`/`rgpj`/`started`）、`run`/`run_with_open`/`run_on`、`route_get`/`route_post` 顶层分发（委托 `infra/http/*` 路由组）、`replay_build`/掷骰偏好、路径清理/安全名/通用辅助、`mcp`/`Headless` 出口；通过 `pub(crate) use` 重导出 7 个新拆分模块供路由与能力模块使用 |
| `crates/server/src/project_store.rs` | 第四十四轮新增：本机工程存档 `.emprojects` 路径/封套编解码/兼容读取、批量/单文件保存、列表、加载、新建/删除、分集更新 |
| `crates/server/src/project_open.rs` | 第四十四轮新增：打开/导入/检视 `.emprojects`/`.rgpj`、登记素材根与当前工程、生成打开响应、保存副本与 `.rgpj` 转本地副本 |
| `crates/server/src/asset_serve.rs` | 第四十四轮新增：素材白名单解析（`asset_target`/`asset_target_with`）、内置素材/回声音源识别、通配符文件解析与静态素材服务 |
| `crates/server/src/http_transport.rs` | 第四十四轮新增：TCP 连接处理、请求解析、Range 分片流式发送、静态/素材流、JSON 响应与错误信封辅助 |
| `crates/server/src/perf_support.rs` | 第四十四轮新增：演出预设/指令存储（`projects/.moworkshop/presets.json`）、内置与用户目录合并、`ffprobe` 探测、演出参数归一化 |
| `crates/server/src/video_list.rs` | 第四十四轮新增：工程/素材库可用视频列表、导出产物（成片/黑白蒙版）识别与过滤 |
| `crates/server/src/assistant_ops.rs` | 第四十四轮新增：规则式离线助手——按关键词在剧本中插入演出指令或解释功能 |
| `crates/server/src/emproject_v3.rs` | `.emprojects` v3 单文件容器与多级素材自愈（魔数/CRC/gzip、v1/v2 兼容读取、素材清单与路径重写） |
| `crates/server/src/logging.rs` | 本地运行日志落盘、前端日志汇总与诊断日志一键导出 |
| `crates/server/src/preview.rs` | 增量预览会话（`/api/compile` 可选预览协议），单 App 单快照，跨窗口/错版本/偏好变化回退完整编译 |
| `crates/server/src/infra/mod.rs`、`infra/http/mod.rs` | 基础设施/HTTP 适配层声明 |
| `crates/server/src/infra/http/get.rs` | GET 路由组：health/bootstrap/catalog/projects/load/sample/media/check/scan/export/asset/frames/episodes/perf catalog/videos（catalog 的 `items` 经 `catalog_items` 合并内置预设/模板与用户条目）/ffmpeg/pack download/静态前端 |
| `crates/server/src/infra/http/routes_core.rs` | POST 核心路由组：media/relink、movie、rules、compile、export、frame-manifest、encode、video-to-mp4、project/pack |
| `crates/server/src/infra/http/routes_perf.rs` | POST 演出/音频/工程路由组：perf render/parse/save/delete/probe、video rename/key/delete、snippets、project save/delete、fix、audio envelope/probe/convert、asset/frames、dialog/pick、fs/list、fs/preview、mcp |
| `crates/server/src/infra/http/routes_workshop.rs` | POST 工坊/工程路由组：workshop list/publish/apply/delete、import、remap、assistant、rgpj open/save、rename |
| `crates/server/src/main.rs` | 独立 `moworkshop-server.exe` 入口：解析 `--port`/`--frontend`/`--projects`/`--open`；无参双击时显示 MessageBox 启停服务 |
| `crates/server/src/mcp.rs` | HTTP `/api/mcp` 与 CLI stdio 共用 JSON-RPC 状态机；`mcp_tools()` 定义 31 个工具及输入/输出 schema；`Headless(App)` 快照、`revision`、`ifRevision` 写保护、参数校验；只读方法不写缓存 |
| `crates/server/src/explorer.rs` | 内置素材资源管理器只读接口：列目录（目录优先、最多 3000 项、快速访问/磁盘）与图片/音频预览 data URL（24/16MiB 上限），同源保护 |
| `crates/server/src/movie.rs` | 离线成片编排：临时回环端口（一次性 `X-Movie` secret）、无头 Edge/Chrome 启动、`movie.html` 协议（`/snapshot`、`/frames/N`、`/matte/N`、`/mix`、`/pcm`、`/done`、`/failed`）、ffmpeg 编码（H.264/AAC、PNG、原视频+黑白蒙版双视频 `matte`、旧兼容透明 MOV、纯音频）、`outDir`/默认工程目录导出、`renderer=echo|voukoder`（现代 x264/x265 预设、HEVC 10bit）、`hwaccels` 探测 NVENC/QSV/AMF 自动选择并回退、任务状态/取消、成功才发布输出；`layers` 支持组级与逐槽位（`am1..10`/`ams1..8`/`bbs1..8`） |
| `crates/server/src/audio_ops.rs` | 音频 DSP/转换：SHA-1/SHA-256/HMAC、RFC3986、HTTPS 客户端（云端 TTS BYOK 签名用，零额外 Cargo 依赖）、Tencent TC3/Aliyun token/Azure SSML、WAV 解析/编码、解码文件、dBFS 包络、静音切片、Beats 合成、FFmpeg 转换、探测 |
| `crates/server/src/dubbing.rs` | 配音：本机 Windows `SpeechSynthesis`（`windows` crate，MTA worker）、云端语音（Azure/Aliyun/Tencent BYOK）、`voice_catalog.tsv` 内置音源表、`plan`（待配音行/星标/跳过原因）、`take`/`synthesize`（生成 WAV、回填文本与时长） |
| `crates/server/src/voice_catalog.tsv` | 内置音源目录数据（`include_str!` 进 `dubbing.rs`） |
| `crates/server/src/audio_ops.rs` 等 | 见上 |
| `crates/server/src/package.rs` | 工程打包：把工程与引用素材按类型归类为 zip；在副本上改写路径并重开验证；返回 `path/files/bytes/skipped/downloadUrl` |
| `crates/server/src/relink.rs` | 素材找回：只索引缺失文件名，按目录扫描候选（限上限）；`run` 预览/应用替换、`linked_copy` 另存时重连素材、`check` 脱机检测；不按遍历顺序猜文件、不改磁盘原件 |
| `crates/server/src/media_links.rs` | 文件引用索引：定位媒体表/剧本声音/音乐/视频/贴图/演出图层/立绘等引用到原字符串位置，供更名/重定位精确替换，避免全局替换 |
| `crates/server/src/characters.rs` | 角色表物理行号操作：`character_rows` 查询与 `batch_characters` 批量预览/提交（保留表头、空行、自定义列；同步立绘映射） |
| `crates/server/src/video_store.rs` | 本地素材库：媒体/视频/贴图流式上传写入 `projects/.moworkshop/{media,videos,textures}`；按名解析唯一文件；视频改名/超级键/删除（清 `video_meta.json`）；不编辑工程 |
| `crates/kernel/src/features/perf/builtin_items.rs` | 内置演出预设/模板（公开剧情播放器参数整理转化的 JSON 清单 `builtin_items()`，`source:"builtin"`、id 前缀 `preset.a/b.*` / `template.a/b.*`）；服务端 `catalog_items` 与用户 `presets.json` 合并，内置条目不可直接删除（`E_BUILTIN`） |
| `crates/server/src/workshop.rs` | 创意工坊：模板包列表/发布/套用/删除；模板存 `projects/.moworkshop/templates/`，meta 兼容回声 `main.rgint` 字段 |
| `crates/server/src/smart.rs` | 智能建项服务端：在 `--projects` 目录内独占新建多集 `.rgpj`（`smart_project`）；文件名合法性检查；不覆盖已有文件 |
| `crates/server/src/xlsx.rs` | `.xlsx` 角色表 → 回声九列 TSV（zip+xml 最小解析，中英文列名别名，缺列补 `NA`/0） |
| `crates/server/src/dialog.rs` | 本机原生文件/目录选择框：仅由同源 POST `/api/dialog/pick` 触发，Windows Forms STA PowerShell 调用，参数单引号转义，不接收任意 shell 片段 |

## 入口文件与路由

- 服务启动：`crates/server/src/lib.rs` 的 `run(port, frontend, projects)`、`run_with_open(...)`、`run_on(listener, ...)`（桌面宿主传入已绑定 `TcpListener`）。`main.rs` 解析参数后调用。
- 关键路由（完整表见 `docs/API.md` 与 `route_get`/`route_post`）：
  - GET：`/api/health`、`/api/bootstrap`、`/api/catalog`、`/api/projects`、`/api/project/load`、`/api/sample`、`/api/media`、`/api/media/check`、`/api/media/scan`、`/api/media/export`、`/api/asset`、`/api/asset/frames`（POST 也有 frames）、`/api/episodes`、`/api/perf/catalog`、`/api/perf/videos`、`/api/mcp/tools`、`/api/ffmpeg`、`/api/pack/download`、静态前端文件。
  - POST：`/api/compile`、`/api/export`、`/api/rules`、`/api/frame-manifest`、`/api/encode`、`/api/video-to-mp4`、`/api/movie`、`/api/project/save`、`/api/project/delete`、`/api/project/pack`、`/api/rgpj/open`、`/api/rgpj/save`、`/api/remap`、`/api/rename`、`/api/import`、`/api/fix`、`/api/media/relink`、`/api/workshop/{list,publish,apply,delete}`、`/api/perf/{render,parse,save,delete,probe,rename-video,video-key,delete-video}`、`/api/media/{file-rename,file-delete}`（专业素材库右键改名 / 删除，只动工程内与上传库里的文件）、`/api/audio/{envelope,probe,convert}`、`/api/snippets`、`/api/dialog/pick`、`/api/assistant`、`/api/mcp`、流式上传 `/api/perf/upload-video`、`/api/perf/upload-texture`、`/api/media/upload`。
- 路由实现位于 `crates/server/src/infra/http/*`：`lib.rs` 的 `route_get` 调 `get::route_get`，`route_post` 按 `routes_core::owns` → `routes_workshop::owns` → `routes_perf::owns` → `routes_ai::owns` → `routes_logs::owns` 分发到各 `handle`；路由组通过 `super::super::super::*` 复用 `lib.rs` 的 `pub(crate)` 辅助（`App`、`json_ok/json_err`、`asset_target`、保存函数等）。第四十四轮 `lib.rs` 用 `pub(crate) use project_store::*` 等重导出 7 个拆分模块，路由与能力模块的 `use super::*` 无需改导入路径。
- 路由前置安全检查（`lib.rs::handle` 中）：流式上传限制方法/路径；静态/资产请求特殊处理（`Range` 支持）；`/api/mcp` 接受 POST（或特定 GET）；其他 unknown API 返回 404。

## 依赖

- 直接依赖：`moworkshop-kernel`（`build`/`summary`/`catalog`/`project`/`syntax`/`media`/`export`/`rgpj`/`rgpj`/`perf`/`layout`/`rules`/`render`/`importer` 等公共 API）、`serde`/`serde_json`（启用 `raw_value`）、`base64`、`zip`（deflate）、Windows 下 `windows` crate（`Media_Core`/`Media_SpeechSynthesis`/`Storage_Streams`/`Win32_System_WinRT`）。
- 运行环境外部依赖（不随仓库分发）：ffmpeg/ffprobe（编码/探测/转码）、Microsoft Edge 或 Chrome（离线出片）、Windows 中文/英文语音包（本机 TTS）、PowerShell/Windows Forms（对话框）、云端 TTS（仅在用户配置 BYOK 并调用时）。
- 前端经 `core.js` 的 `MW.api` 与 `movie.js` 的隔离通道访问。

## 边界与不变量

1. **路径安全**：所有用户路径先 `clean_user_path`（去引号/空白/BOM/双向标记）；工程文件名用 `safe_name`；素材读取经 `asset_target`/`serve_asset` 白名单（`asset_roots`、`source_files`、当前工程根）；拒绝 `..`/越界/非白名单文件。`/api/asset` 支持 `@/` 相对当前工程根；`Range` 只用于白名单文件。
2. **工程保存位置**：普通保存/加载/删除限定在 `app.projects`；`load_project` 校验工程名；删除只删 `projects/<safe_name>`；另存副本时的素材链接由 `relink::linked_copy` 处理，不改写原工程。
3. **`.rgpj` 写回安全**：见 `export-echo.md`：仅显式 `/api/rgpj/save`，先备份、`createOnly`、原子替换。
4. **快照/版本**：`App.last` 是最近一次 `/api/compile` 或打开/导入的文档快照；MCP `Headless` 有独立会话快照与 `revision`。所有写工具需 `ifRevision` 校验（冲突返回 `E_CONFLICT`/HTTP 409）；HTTP 与 MCP 的状态机不互相替代，服务快照可被下一次界面编译替换，不是双向控制窗口。
5. **请求校验**：`mcp.rs` 的 `mcp_tools()` schema 是参数校验依据（`/api/movie`、`/api/media/relink` 等也复用 `mcp::check`）；数值/枚举/行号范围错误返回明确错误码（`E_ARGS`、`E_RANGE`、`E_DOC` 等），不要 panic。
6. **无 shell 注入**：`dialog.rs` 通过 PowerShell 字典/参数传递并转义单引号；`movie.rs`/`render.rs` 使用参数数组启动 ffmpeg/浏览器，不拼接 shell 字符串；`clean_user_path` + 白名单限制浏览器出片素材。
7. **离线出片隔离**：`movie::render` 使用独立临时回环端口与随机 secret，只暴露 `movie.html`、静态资源、当前快照和素材；帧/PCM 分批写入编码器，无逐帧落盘、无全片 base64；只有全部成功才发布输出；`status`/`cancel` 支持任务取消；失败/取消不发布。
8. **视频/图片上传**：`video_store::upload` 直接流式写盘到 `.moworkshop/`，单文件上限与扩展名白名单校验；返回相对路径，不自动修改工程（前端再按用户操作登记）。
9. **配音边界**：`dubbing::plan`/`take` 不重排原稿文字、富文本或时轴注释，只处理普通台词尾部音效；单句长度/星标/既有录音/禁读保护；生成 WAV 独占新建，`apply` 只改当前快照；BYOK 凭证只在当次请求内存使用，不落盘。
10. **离线/在线分离**：本机工具（服务、CLI、MCP、本地语音、ffmpeg）不依赖网络；云端 AI/TTS/更新只在用户配置或显式调用时发起。
11. **错误协议**：JSON API 成功 `{ok:true,...}`，失败 `{ok:false,error:{code,message}}`（HTTP 4xx/5xx）；MCP 走 JSON-RPC 错误（-32700/-32601/-32602）与 `result.isError`/`_meta.code`。

## 测试与验证

模块内单元测试（`cargo test --workspace --lib` 覆盖）：

- `audio_ops.rs`：DSP/签名/音频解析等；
- `dialog.rs`：参数/转义/白名单；
- `dubbing.rs`：本机/云端请求构造、WAV 切片、脚本替换；
- `lib.rs`：`clean_user_path`、路径/路由辅助等（共 40 项 server 单测，含拆出模块的回归）；
- `project_store.rs`/`project_open.rs`/`asset_serve.rs`/`http_transport.rs`/`perf_support.rs`/`video_list.rs`/`assistant_ops.rs`：由 `cargo test -p moworkshop-server --lib` 覆盖，路径/封套/白名单/预设/视频列表等仍通过原公开/`pub(crate)` 入口测试；
- `movie.rs`：任务/编码参数/协议；
- `package.rs`、`workshop.rs`、`xlsx.rs`：打包/模板/表格解析。

端到端/无头工具：

```bash
py -3 -B tools/test_headless.py <moworkshop.exe>          # 30 工具/99 请求确定性契约（无浏览器/HTTP）
py -3 -B tools/test_relink.py <moworkshop.exe>            # 素材找回
py -3 -B tools/test_smart.py <moworkshop.exe>             # 智能建项
py -3 -B tools/test_movie.py <moworkshop.exe> [frontend]  # 离线出片（需 ffmpeg/Edge）
py -3 -B tools/test_dubbing.py <moworkshop.exe>           # 本机语音（需 Windows 语音）
py -3 -B tools/test_rgpj_copy.py <moworkshop-server.exe>  # 写回备份（临时副本）
py -3 -B tools/script_roundtrip.py --port 8787            # 只读服务回归
py -3 -B tools/ui_test.py --base http://127.0.0.1:8787    # 前端自检
```

`py -3 tools/check.py --live` 会启动临时服务并跑 `ui_test.py`、`test_command_zh.mjs`、`script_roundtrip.py`、全皮肤 `ui_audit.py`、`ui_a11y.py`；`--build-server` 会重新编译并同步 `bin/`。

## 扩展点

- **新增 HTTP API**：在 `route_get`/`route_post` 加分支，保持统一 `json_ok`/`json_err`；复用 `mcp_tools()` 校验 schema（如需暴露给 MCP）；补 `docs/API.md` 与测试。
- **新增服务端能力模块**：在 `crates/server/src/` 新建 `<capability>.rs` 并在 `lib.rs` `mod`；依赖 kernel 公共 API，不回头改领域规则；避免从 `lib.rs` 复制大段工具函数。
- **新增 MCP 工具**：在 `mcp.rs` 的 `add(...)` 注册 schema/描述/输出，并实现调用分支；同步 `tools/test_headless.py` 的 schema/覆盖断言与 `docs/API.md`。
- **新增离线出片格式/参数**：同时改 `movie.rs`、`movie.js`、`moworkshop_render` schema、`docs/API.md` 与 `test_movie.py`；保持「隔离回环 + 分批写入 + 成功才发布」。
- **后续拆分注意**：`lib.rs` 中许多辅助函数是 `pub(crate)`/`pub(super)`，被 `package.rs`/`relink.rs`/`characters.rs` 等 `use super::*` 以及 `infra/http/routes_*` 的 `use super::super::super::*` 使用；第四十四轮已把工程存档、打开工程、素材服务、HTTP 传输、演出辅助、视频列表、规则助手拆到独立模块，并由 `lib.rs` 统一 `pub(crate) use` 重导出。继续拆分时：新文件在 `lib.rs` `mod` 并重导出，保持 `App`/`json_ok`/`json_err` 等共享辅助可见性，不改变 HTTP 路由与 MCP 契约；先跑 `cargo clippy --workspace --all-targets -- -D warnings` 与 `cargo test --workspace --lib`。

## 第四十四轮（2026-12-24）· 服务端 lib.rs 拆分

- `crates/server/src/lib.rs` 3452→1046 行；新增 `project_store.rs`（647）、`project_open.rs`（625）、`asset_serve.rs`（401）、`http_transport.rs`（424）、`perf_support.rs`（126）、`video_list.rs`（108）、`assistant_ops.rs`（136）。`emproject_v3.rs`、`logging.rs`、`preview.rs`、`infra/http/*` 等既有模块保留。
- 入口/门面规则：`lib.rs` 只保留启动、`App`、顶层路由分发与共享工具；7 个新模块通过 `mod xxx;` 声明并在 `lib.rs` 顶部 `pub(crate) use xxx::*;` 重导出，原路由组与能力模块的 `use super::*` 全部兼容，HTTP API/CLI/MCP 行为不变。
- 回归基线：`cargo test --locked --workspace --lib --bins` 通过（server 40 项、kernel 214 项）、`snippets_context` 7 项、`contract_review.py` 148 项；`test_headless.py`、`test_relink.py`、`test_smart.py`、`test_rgpj_copy.py`、`test_movie.py` 等通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。详见 [refactor-module-map.md](refactor-module-map.md)。
