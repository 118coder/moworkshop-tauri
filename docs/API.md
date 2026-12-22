# 摸工坊 离线出片 · CLI / MCP 与 HTTP 接口

所有接口都在 `http://127.0.0.1:<port>/api` 下，除 `GET`、流式上传外，普通请求为 `POST application/json`，返回 JSON。
普通数据接口成功结构：`{ "ok": true, ... }`；失败：`{ "ok": false, "error": { "code": "E_xxx", "message": "..." } }`（HTTP 4xx/5xx）。二进制文件与 JSON-RPC 单独处理。

> **以源码与实际输出为准**：本文件是接口参考；实际路由/参数/返回字段以 `crates/server/src/infra/http/`、`crates/server/src/mcp.rs` 与最新 `moworkshop.exe tools` 输出为准。新增或调整接口时请同步更新本文。

## 0. 路由分组（`crates/server/src/infra/http/`）

`crates/server/src/lib.rs` 只保留服务启动、请求解析与分发；接口按职责拆到以下文件：

| 文件 | 负责接口 |
|---|---|
| `get.rs` | 全部 `GET`：`/api/health`、`/api/ffmpeg`、`/api/media`、`/api/media/check`、`/api/media/scan`、`/api/media/export`、`/api/pack/download`、`/api/bootstrap`、`/api/asset`、`/api/episodes`、`/api/projects`、`/api/project/load`、`/api/catalog`、`/api/perf/videos`、`/api/perf/catalog`、`/api/sample`、`/api/mcp/tools`、静态文件 |
| `routes_core.rs` | `/api/media/relink`、`/api/movie`、`/api/rules`、`/api/compile`、`/api/export`、`/api/frame-manifest`、`/api/encode`、`/api/video-to-mp4`、`/api/project/pack` |
| `routes_workshop.rs` | `/api/workshop/list`、`/api/workshop/publish`、`/api/workshop/apply`、`/api/workshop/delete`、`/api/import`、`/api/remap`、`/api/assistant`、`/api/rgpj/open`、`/api/rgpj/save`、`/api/rename` |
| `routes_ai.rs` | `/api/ai/models`（识别外部接口模型列表）、`/api/ai/chat`（聊天代理，支持 Chat Completions / Anthropic Messages / Responses / Google Interactions / Google generateContent；绕开浏览器 CORS） |
| `routes_perf.rs` | `/api/perf/render`、`/api/perf/parse`、`/api/perf/save`、`/api/perf/delete`、`/api/perf/probe`、`/api/perf/rename-video`、`/api/perf/video-key`、`/api/media/file-rename`、`/api/media/file-delete`、`/api/snippets`、`/api/project/save`、`/api/project/delete`、`/api/fix`、`/api/audio/envelope`、`/api/audio/probe`、`/api/audio/convert`、`/api/asset/frames`、`/api/dialog/pick`、`/api/fs/list`、`/api/fs/preview`、`/api/mcp` |
| `asset_files.rs` | 素材库文件的改名 / 删除规则（只动「应用管得到」的文件：上传进 `projects/.moworkshop/media` 的和当前工程目录里的；工程外的外部文件一律拒绝），供上面两个 `/api/media/file-*` 路由调用 |
| `lib.rs`（流式上传，非 JSON） | `POST /api/media/upload?name=`、`POST /api/perf/upload-video?name=`、`POST /api/perf/upload-texture?name=`（请求体为原始字节，见 6.2） |

跨站保护：`/api/movie`、`/api/media/relink`、`/api/media/file-rename`、`/api/media/file-delete`、`/api/dialog/pick`、`/api/fs/list`、`/api/fs/preview`、`/api/audio/convert`、`/api/ai/models`、`/api/ai/chat`、`/api/perf/rename-video`、`/api/perf/video-key`、部分 `/api/mcp` 写操作以及 `/api/media/scan`、`/api/media/check` 会校验 `Origin`（允许本机同端口、`tauri://localhost` 等 Tauri 来源），否则返回 `403 E_ORIGIN`。

## 1. 读取

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 存活检查：`{app, ok, uptimeSec, version}` |
| GET | `/api/bootstrap` | 首屏一次性数据：`{doc, catalog, diagnostics, summary, server, projects, source, episodes}` |
| GET | `/api/catalog` | 效果 / 风格 / 能力 / 快捷键目录 |
| GET | `/api/projects` | 工程库列表 `{projects:[{name,title,updated,hasScript,format,file}], rgpj:[...]}`；单文件 `format:"emprojects"`，旧文件夹 `format:"legacy"` |
| GET | `/api/project/load?name=&episode=` | 读取 `projects/<name>.emprojects`（兼容旧 `projects/<name>/project.json`）；完整工程按 `episode` 取指定集，返回 `{doc, name, mediaSource, episode, episodes, bundle}` |
| GET | `/api/episodes` | 当前 `.rgpj` 的全部剧集名与当前集：`{episodes, current}` |
| GET | `/api/asset?path=` | 读取素材字节（只读白名单校验；支持 `@/` 相对工程目录，支持 Range/HEAD） |
| GET | `/api/media` | 当前工程的全部媒体对象（类型/参数），普通模式素材库使用 |
| GET | `/api/media/check` | 媒体文件存在性检查与缺失清单 |
| GET | `/api/media/scan?dir=&names=` | 兼容接口：在目录内按文件名搜索候选素材 |
| GET | `/api/media/export` | 当前工程媒体文本解析后规范导出（text/plain） |
| GET | `/api/sample` | 内置“雪夜旧宅”演示工程 |
| GET | `/api/mcp/tools` | MCP 工具清单（调试用，JSON 非 JSON-RPC；当前 31 个） |
| GET | `/api/ffmpeg` | ffmpeg 可用性探测：`{available, path, ...}` |
| GET | `/api/pack/download?name=` | 下载已打包的工程 zip（服务端 URL 解码 + 路径校验） |
| GET | `/api/perf/videos`、`/api/perf/catalog` | 演出台/媒体视频列表（每项含已保存的 `superkey` 视频资产抠像设置；只列用户导入/工程内自备视频，自动排除 `成片/` 目录和 `成片-`/`黑白蒙版-` 导出产物）、效果/指令/预设模板目录（`items` 合并内置与用户条目；内置条目带 `builtIn:true`、`source:"builtin"` 与 `doc` 参数说明） |
| POST | `/api/perf/rename-video` | 普通模式视频页改名：`{ path, newName }`；重命名工程视频文件并同步移动超级键元数据，返回 `{ path, name, oldPath }` |
| POST | `/api/perf/delete-video` | 普通/专业视频库删除：`{ path }`（`@video/...` 素材库视频或工程内 `@/...` 视频，同源保护）；从磁盘删除视频文件并清理 `video_meta.json` 超级键记录，返回 `{ ok, path }` |
| POST | `/api/media/file-rename` | 专业素材库右键「重命名」：`{ path, newName }`（`@/...` 工程内相对写法或素材库 / 工程目录内的绝对路径，同源保护）；只改应用管得到的文件，文件名里的非法字符换成下划线、没写扩展名自动补原扩展名；返回 `{ ok, unchanged, path, name, oldPath }`（传进来是 `@/` 写法，返回的 `path` 也是 `@/`）；同名已存在 / 工程外文件 / 非素材扩展名返回 `400` |
| POST | `/api/media/file-delete` | 专业素材库右键「删除」：`{ path }`（规则同上）；从磁盘删除该素材文件，返回 `{ ok, path }`；工程外的外部文件拒绝（前端只解除引用、不碰原件） |
| POST | `/api/rename` | 素材/角色/差分更名广播：`{ doc, kind, old, new, mediaType?, charName? }`；`kind=media` 走内核 `rename_media_checked`：先校验旧定义唯一、新名不与现有素材/内置节奏音冲突、三段文本可解析且音频引用归属可确认，再只替换 `<dialog>` 音效框与全局/预设/角色头节奏音里的精确素材名（不碰同名普通文字和其他资源）；校验失败返回 `400 E_RENAME` 且不改动任何内容（错误信息带“未做任何修改”） |
| POST | `/api/perf/video-key` | 保存视频资产超级键：`{ path, key, keycolor, tolerance, softness, spill }` → `{ path, superkey }`（存储于 `projects/.moworkshop/video_meta.json`） |
| POST | `/api/perf/save` | 保存用户预设/指令/演出模板：`{ item }`（`kind = preset / command / template`）；返回的 `items` 为内置条目与用户条目的合并结果（同 id 用户条目覆盖内置） |
| POST | `/api/perf/delete` | 删除用户保存的预设/指令/模板：`{ id }`；内置条目且无用户覆盖时返回 `400 E_BUILTIN`，删除用户覆盖后内置版本自动恢复；返回合并后的 `items` |
| POST | `/api/fs/list` | 内置资源管理器列目录（同源保护）：`{ dir, kind, showHidden }` → `{ ok, dir, parent, kind, entries:[{name,path,dir,ext,size,mtime}], roots, drives, truncated }`；目录优先、名称排序，最多 3000 项；`dir` 省略时打开当前素材类型默认目录 |
| POST | `/api/fs/preview` | 内置资源管理器预览（同源保护）：`{ path }`；图片 ≤24MiB 返回 `data:image/...`，音频 ≤16MiB 返回 `data:audio/...`，其余返回 `{kind:"file",size,...}`；只读 |

其余路由见第 0 节路由分组表；`/api/workshop/*`、`/api/perf/*`、`/api/audio/*`、`/api/dialog/pick` 等参数以对应源码为准。

## 2. 编译与文档编辑

### POST /api/compile
请求 `{ "doc": ProjectDoc, diceMode?, diceThreshold? }` → `{ ok, timeline, diagnostics, summary, elapsedMs }`
`timeline` 包含 `segments[]`、`chapters[]`、`cues[]`、`chatWindows[]` 等；`segments[]` 每段至少有 `{ line, start, end, frames, kind, label, chapter, track, block, scene, transition, dialogue, cues }`。`scene` 含 `background, sprites, bubbles, props, music, sfx, camera, weather, grade, flash, shake, glitch, dim, vignette, hp, dice, title, style` 以及 `flashColor, lens, curtain, titleFx, lensParams, fxParams` 等。完整字段以实际返回为准。

### POST /api/export
请求 `{ doc, format, compat?, episode?, episodeName?, projectName?, stamp?, forceSplitClip?, tracks?, diceMode?, diceThreshold? }`
`format`: `rgl` | `rgl-echo`（别名 `rgl-safe`）| `rgpj` | `media` | `chars` | `srt` | `csv` | `json` | `manifest` | `xml`（别名 `premiere`）
→ `{ ok, filename, content, mime, bytes, diagnostics?, stats?, commented?, textAssets? }`
- `rgl-echo`：回声工坊不认的扩展指令变成 `# [摸工坊扩展] ...` 标记注释，返回 `commented` 数量；保留注释才能还原。`rgl` 的 `compat=true` 是旧式规范化，不等同于 `rgl-echo`。
- `rgpj`：需 `episode`（缺省 `剧本`）只回内容，不是写回；写回用 `/api/rgpj/save`。
- `media` / `chars`：解析后再规范导出，只返回对应文本（`media` 附 `diagnostics`）。
- `xml`/`premiere`：可用 `forceSplitClip`；按 `effective_zorder()` 逐层发轨。可选 `tracks` 数组只导出勾选轨道（`bg` 背景、`am` 动态立绘、`ams` 常驻立绘、`bb` 气泡底图、`bb_tx` 气泡文字、`bgm` 音乐、`se` 音效、`voice` 配音）；省略=全部，空数组/未知轨道返回 `400 E_TRACKS`。文件名与序列名统一为 `[项目名-剧本名-YYYYMMDD-HHMMSS].xml`（`projectName`/`episodeName`/`stamp` 可选，缺省取工程名/当前剧本/本机当前时间）。气泡文字轨在 XML 中写 `mw-text://auto_TX_N.png` 占位，响应附 `textAssets`（含气泡状态与尺寸）；前端保存时渲染文字 PNG 到 `<xml名>_text/` 并替换 `<pathurl>`，避免 Premiere 把文字轨判为 Media offline。循环 BGM 按真实文件时长拆成连续片段，OGG/MP3/WAV 时长由内核解析。
- 顶层 `diceMode`/`diceThreshold` 影响本次编译；非法值返回 `400 E_DICE_RULE`。

### POST /api/remap
`{ oldRgl, newRgl, overrides }` → `{ ok, overrides }`（剧本改动后按行对齐覆盖层）

### POST /api/import
`{ kind: "echo"|"log", text / media / chars / ... }` → 导入结果（回声三件套 / 聊天日志）

### POST /api/fix
`{ doc, code, line, ... }` → 按诊断一键修复后的 `{ doc }`

### 视频导出（ffmpeg / 无头浏览器）
| 路径 | 请求 | 说明 |
|---|---|---|
| `POST /api/movie` | `{ action: "plan"\|"start"\|"status"\|"cancel", options, id?, source? }` | **离线出片主入口**：整集/选段，`options.format` 支持 `mp4`（默认）/`matte`（MP4 黑白蒙版）/`mov`（ProRes 4444 透明）/`audio`/`png`，透明/蒙版可用 `layers` 图层开关；详见第 8 节 |
| `POST /api/video-to-mp4` | `{ webm: base64 }` | 10 秒快速录制的 WebM（含画面+音轨）→ ffmpeg 转 H.264 + AAC MP4，返回 base64 |
| `POST /api/encode` | `{ output, frameDir, doc, ffmpeg?, crf?, preset?, transparent?, audioPath? }` | 兼容旧流程：已渲染 PNG 序列 → ffmpeg 编码；新出片请用 `/api/movie` |
| `POST /api/frame-manifest` | `{ doc, ... }` | 兼容旧流程：返回逐帧渲染清单 `{ok, manifest}`；完整长片请用 `/api/movie` |

> 导出 → 视频：整集、选段、当前画面是独立选项；10 秒快速录制（MP4/WebM）仅作预览。离线出片统一走 `/api/movie`，详见第 8 节。

特效指令统一写成 `<fx:动作编号=目标>:time=(开始,结束),参数=(起始,结束),参数=值`（中文显示 `<特效:震屏=背景>:时间=(0,24),力度=(16,16),方向=乱抖`）；目标写在动作头，`=background` 用于只让背景震动，省略时为整屏。旧 `<fx>/<camera>/<video>/…` 标签与旧裸元组、位置参数在 Demo 版已移除。

视频动作 `<fx:video.play|video.bg|video.insert>:time=(开始,结束),src=...,...` 的循环与超级键参数（内核 `perf` 目录提供默认值，前端舞台/出片按同一套逻辑处理）：

- `loop=1|0`：循环播放（背景视频默认开，整屏/画中画可按需设置）。
- `key=none|green|blue|custom`：超级键色度抠像（默认 `none`）；`keycolor=#rrggbb`（自定义色键基色，默认 `#00b140`）、`tolerance`（容差 0–100，默认 35）、`softness`（柔边 0–100，默认 12）、`spill`（溢色抑制 0–100，默认 40）、`edge`（边缘收缩 -100–100，默认 0，正值收边/负值扩边）、`feather`（边缘羽化 0–100，默认 0）。算法采用 HSV 色相/饱和度色度抠像 + 保亮度去溢色 + 边缘净化，近灰自定义键色退回 RGB 距离；逐帧走 6bit 查找表缓存。
- 时间轴视频片段可右键「超级键 · 抠像与循环播放」打开弹窗，或在检查器视频参数区直接修改；写回剧本时保留其它参数。抠像在浏览器 Canvas 逐帧完成，时间轴/预览与离线出片共用 `Stage.compositeTools.keyedVideo`。

## 3. 工程保存

| 方法 | 路径 | 请求 | 说明 |
|---|---|---|---|
| POST | `/api/project/save` | `{ name, doc, mediaSource?, episode?, episodes?, originPath? }` | 写入单文件 `projects\<name>.emprojects`；带 `episode/episodes/originPath` 时写完整多集封套 `{format:"emprojects",version:1,episode,episodes,docs,doc}`（`docs` 为全部剧集 ProjectDoc，从只读 `originPath` 的 `.rgpj` 补齐），不覆盖原 `.rgpj`；带 `originPath` 时按原 `.rgpj` 目录重链相对素材，切集后继续保存仍认可该来源；返回 `{path,name,episode,episodes,bundle?}` |
| POST | `/api/project/episodes` | `{ name, action:"reorder"|"delete", order?, episode? }` | 对本地完整 `.emprojects` 调整 `episodes` 顺序或删除整集（至少保留一集），返回 `{name, episodes, changed, removed}` |
| POST | `/api/project/delete` | `{ name }` | 删除 `projects\<name>.emprojects`，同时清理同名旧版文件夹工程 |
| POST | `/api/project/pack` | `{ doc? }` | 工程 + 引用素材按类型归类打包成 zip；返回 `{path, files, bytes, skipped, downloadUrl}` |
| POST | `/api/rgpj/open` | `{ path?, episode?, inspectOnly? }` | 打开/切换回声工程剧集；正常返回 `{doc, summary, diagnostics, episodes, episode, sourcePath}`；`inspectOnly:true` 只返回 `{episodes, episode, sourcePath}` |

直接写回是独立的 `POST /api/rgpj/save`：`{doc,path?,episode?,createOnly?}`。写入本集及共享配置、角色和素材表，返回 `{path, backup, episode, bytes, episodes}`；先备份到同级 `backup`，备份失败中止。新增时请使用 `createOnly:true`；同名返回 409 `E_EPISODE_EXISTS`。只有明确允许写入时才能调用；不写源稿请使用新副本。

剧本文件排序/删除用 `POST /api/rgpj/episodes`：`{action:"reorder"|"delete", path?, order?, episode?}`。顺序写入 `_moworkshop.episodeOrder`（只读打开 `.rgpj` 时下次仍按该顺序列出），删除会先备份到 `backup` 再移除该集，至少保留一集（`400 E_EPISODE`）。普通保存（`/api/project/save`）不会改写 `.rgpj`。

## 4. AI 助手

### POST /api/assistant

本地离线规则助手（未配置外部 AI 或外部接口失败时回退）。

### POST /api/ai/models

本机代理读取用户填写的外部接口模型列表，避开浏览器直连第三方接口的 CORS 限制。

请求：`{baseUrl, apiFormat, apiKey}`；其中 `apiFormat` 为 `anthropic | chat | responses | google-interactions | google-generate`。
返回：`{ok:true, models:[{id, name?, context?, vision?}], endpoint, count}`；错误走统一 `{ok:false, error:{code:"E_AI", message}}`。

### POST /api/ai/chat

本机代理转发聊天请求（curl.exe，超时 90 秒，Key 只在请求体内经过本机，不落盘/不写日志）。

请求：`{baseUrl, apiFormat, apiKey, model, system, prompt, temperature?, maxTokens?}`。
返回：`{ok:true, reply, model, format}`。
`{ message, doc, line }` → `{ reply, actions:[...], patch?: { rgl } }`
规则式中文意图：加雨/雪/雾、推近、震屏、暗角、闪白、快慢、标题、旁白、删除、导出、MCP、特效、检查修复。
`patch.rgl` 可直接替换当前剧本（前端会走 remap 保留覆盖层并支持撤销）。

## 5. 不启动桌面的用法

`moworkshop.exe` 为 CLI，中文的 `摸工坊.exe` 才是桌面版。下列命令在便携目录运行。`help` 列出入口；`tools` 返回可机器读取的说明、字段类型、枚举、上下限、读写提示和返回字段。剧本行号从 1 起，帧从 0 起，时间段按起点含、终点不含读取。没有指定项目时工具读内置示例。

```powershell
.\moworkshop.exe help
.\moworkshop.exe tools
.\moworkshop.exe state
.\moworkshop.exe call get_script --args '{"line":1,"limit":3}'
.\moworkshop.exe call frame --args '{"frame":0}'
.\moworkshop.exe episodes 'E:\示例\工程.rgpj'
.\moworkshop.exe validate 'E:\示例\工程.rgpj' --episode '第1集' --json
.\moworkshop.exe mcp --project 'E:\示例\工程.rgpj' --episode '第1集' --projects 'E:\示例\副本'
```

用 PowerShell 7；较早的 shell 不便传 JSON 时，将 UTF-8 参数写入文件并指定 `--args '@参数.json'`。`call` 可不带 `moworkshop_` 前缀，单次调用退出即释放快照。`--project` 可读 RGPJ、RGL、工程目录、project.json；纯文本不自带素材和角色表。`validate` 未通过退出码 1，参数或执行失败退出码 2，错误写 stderr。`--out` 是显式写文件，指定新路径避免覆盖。

## 6. MCP / JSON-RPC 2.0

默认 `mcp` 走逐行标准输入/输出，在进程内执行；常规命令和渲染预检无需浏览器或端口，只有实际出片会启动无头浏览器和临时回环服务。保持同一个进程完成编辑。每个请求占一行，例如：

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"review","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"moworkshop_state","arguments":{}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"moworkshop_timeline","arguments":{"line":1,"limit":5}}}
```

1. 先查看 `state` 的范围、帧率、统计、诊断和 `revision`；再用 `get_script`、`timeline` 分段读；`frame` 给出出场与常驻气泡等状态，不返回像素。`list_characters`、`list_media`、`catalog` 查可用对象。
2. `get_project` 返回当前文档，`set_project` 替换快照；`insert_line`、`replace_line`、`delete_line` 只操作单行，插在最前用 `afterLine:0`。通过 `add_fx` 或 `set_override` 处理覆盖层。每次写建议带上上次返回的 `ifRevision`，并在成功后换成新的 `revision`。
3. `compile`、`validate`、`list_diagnostics` 检查结果。成功调用不等于稿件可用，还应查 `structuredContent.ok` 和诊断。`export` 返回文本，`restore_script` 还原标记，不自动改稿。独立 RGL 不包含全部覆盖与媒体；要留存请用 `save_project` 新建副本，已存在的名称不覆盖。
4. `ping`、`resources/list`、`resources/read`、`prompts/list`、`prompts/get` 可用。响应从 `result.structuredContent` 取对象，也有 `content` 文本。合法通知不回复。解析失败 -32700，方法不存在 -32601，参数/工具名不合法 -32602。工具业务失败看 `result.isError` 与 `_meta.code`：`E_CONFLICT` 重读，`E_RANGE` 检查行帧，`E_ARGUMENT` 查 schema，`E_SAVE` 检查目录与同名。
5. 仅要接入现有本机服务时，使用 `mcp --url http://127.0.0.1:8787`，端口按实际替换，不能同时带 `--project`。HTTP 入口 `POST /api/mcp`；`GET /api/mcp/tools` 返回工具清单。服务快照可能被下一次界面编译替换，**不是双向控制当前窗口**。重要修改优先使用独立进程并保留副本。

### 6.0 当前工具清单（31 个）

以最新 `moworkshop.exe tools` / `tools/list` 为准（数量随版本可能变化）；按用途分组：

- **读取/检查（17）**：`state`、`catalog`、`set_project`、`get_project`、`get_script`、`compile`、`validate`、`frame`、`find`、`timeline`、`list_characters`、`list_media`、`list_diagnostics`、`media_semantics`、`voices`、`character_rows`、`project_library`
- **编辑/保存（8）**：`insert_line`、`replace_line`、`delete_line`、`add_fx`、`set_override`、`restore_script`、`save_project`、`batch_characters`
- **出片/配音/找回/建项（6）**：`export`、`render`、`voice_plan`、`synthesize`、`relink_media`、`smart_project`

名称为 `moworkshop_<上列名>`。`media_semantics` 返回回声工坊实例语义快照（归一化后的 `class/scale/size/pos/get_pos`，可传 `imageSizes`），用于复刻差分。

### 6.1 搜索、规划、合成与回填

当前 31 个工具，参数以随包 `工具契约.json` 或 `tools/list` 为准。`state` 的 `workflow` 给出建议次序，另有 `totalLines / totalFrames / maxTrack / quiet`。`find` 搜索原稿（不是界面翻译的别名），传非空 `query`、可选 `track`、`line`、`limit`（默认 20，至多 200），`matches` 给行号、起止帧、轨道、原文摘要。对 `find`、`timeline`、`voice_plan`，下一页从上次返回的 `nextLine` 开始，0 表示结束。

```powershell
.\moworkshop.exe call find --project 'E:\示例\第一集.rgl' --args '{"query":"车站","limit":10}'
.\moworkshop.exe call voices
.\moworkshop.exe call voice_plan --project 'E:\示例\第一集.rgl' --args '{"line":1,"limit":200}'
.\moworkshop.exe call synthesize --args '{"line":1,"doc":{"rgl":"[小雨]:车来了。{*}"},"voice":"auto"}'
```

最后一条是**预检**，不会生成文件，也不验证本机是否安装指定语音。真实合成使用 Windows 语言包，不连接云端：

1. `voices` 返回 `available / reason / voices[{name,language}]`。`voice_plan` 可传 `doc`，否则读快照。`limit` 限制扫描的源行数（默认 200，上限 1000），不是命中条数。即使 `items` 为空也按 `nextLine` 翻页。整集 `quiet` 或行 `reason` 非空则跳过。`marked` 指待配音星标；默认取第一位角色及差分，`{*指定发言}` 优先于显示文字。
2. 在持久 `mcp` 会话中先 `state`；计划确认后再调用下例，行号与版本必须替换为实际值。`generate:true` 将 WAV 写到 `--projects` 下 `.moworkshop/voice`，文件独占新建。`apply:true` 另回填当前快照，要求 `generate:true` 且不传 `doc`。仅想试听就省略 `apply`，用返回的 `replacement` 配合 `replace_line` 与原 `ifRevision` 回填，避免再次生成。`save_project` 新建副本才保存快照。

```jsonl
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"moworkshop_synthesize","arguments":{"line":8,"voice":"auto","rate":1,"pitch":1,"generate":true,"apply":true,"ifRevision":"替换为上次的版本"}}}
```

3. 省略 `voice` 沿用角色表；`auto` 按中英文选声，或传 `voices` 实际返回的名称。语速和音调均为 0.5–2 倍。结果含 `generated / applied / voice / rate / pitch / seconds / path / replacement`。`E_VOICE` 先检查禁读、已有录音、星标、单句 500 字上限、本机声音或目录权限。冲突重读版本，不盲目重试写操作。撤销只还原文本，不删除录音。跨机使用请带媒体一起打包。

### 6.2 普通模式多选文件

网页内同源请求 `POST /api/media/upload?name=<经编码的文件名>`，请求头 `X-MW-Video: 1`，请求体为单个文件的原始字节。单文件上限 256 MiB，图片 PNG、JPEG、WebP、GIF，音频 MP3、WAV、FLAC、OGG、M4A、M4B、AAC、OPUS、WMA、AIFF、AIF，字体 TTF、OTF。返回 `{ok:true,path}`；这一步只将文件复制到 `.moworkshop/media`，不编辑工程。界面按选中顺序逐个复制，再整批写入素材表。中断时已复制的文件保留。手工粘贴路径只创建引用，不复制文件，也不保证可访问。上述音频格式同时用于文件选择、预览、MIME、工程打包与时间轴识别。

### 6.3 角色总表：预览、提交与回读

`call character_rows --args '{"query":"甲","limit":50}'` 返回 `items`（`row/name/subtype/values`）、`editable`、`totalRows`、`nextRow` 和 `revision`。`row` 是角色表的物理行号，并非剧本行号：表头为 1，数据从 2 起，空行也计入行号。`totalRows` 含表头，`nextRow` 为 0 表示没有下一页。`query` 跨列匹配，`limit` 1–500，默认 100。纯文本工程没有角色表时请先导入工程。

1. 先调用 `character_rows`，从 `items` 选择具体行号。`editable` 列出可编辑属性，不允许在这里修改角色名或差分名。`list_media` 查素材类型和名称。
2. 例如 `call batch_characters --args '{"rows":[2,4],"field":"SpeechRate","value":"35"}'` 只返回 `changes`（每项包含角色、差分、行号、原值和新值），`applied:false` 不写会话。`rows` 需要 1–2000 个互不重复的整数。`value` 必须是非空单行字符串。语速、音调只接受 -500 到 500 的整数。`Animation` 使用有文件路径的立绘素材，`Bubble` 使用气泡素材，两者均可填 `NA` 解除指定。立绘路径与角色表一起更新。
3. 发送到同一 `mcp` 进程：`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"moworkshop_batch_characters","arguments":{"rows":[2,4],"field":"SpeechRate","value":"35","apply":true,"ifRevision":"替换为读取时的 revision"}}}`。任一行不合法则整批拒绝。`applied:true` 只改会话；重读 `character_rows` 确认后才用 `save_project` 另存。一次性 `call` 不保留更改。
4. `-32602` 检查参数和重复行号；`E_RANGE` 重新选择有效物理行；`E_CHARACTER` 核对表头、列名、版本参数、值及素材类型；`E_CONFLICT` 重读版本、重新预览，不要直接重试旧行号。

画面边界：`frame` 返回编译出的场景和提示，不包含图片透明像素测量、相机投影及最终画面。模板的 `自由叠放:true` 允许角色重合；未设置时渲染器按起始左右顺序避让，原关键帧不被修改。实际几何验收使用无头浏览器，不将原始场景当作最终像素。

### 6.3.1 聊天窗历史

`ChatWindow` 的剧集内消息历史按母窗分别保存，不把地点常驻框或其他窗口算进去。`<bubble>:母窗` 重显当前历史；`<bubble>:母窗("子键#头文本","正文")` 追加一条；带 `ChatWindow:子键` 的角色对白也会追加。`<clear>:母窗` 只清目标窗的记录，当前已显示的画面要到下一次裸放置或对白才换成新历史，与原版对象语义一致。

编译结果顶层有 `chatWindows[]`。每条画面气泡的 `chatHistory` 是快照下标，用它到 `chatWindows[chatHistory]` 取母窗内容区、对齐、头像和 `messages[]`。消息顺序是旧到新，键分别为 `key`、`align`、`animation`、`bubble`。消息的 `startFrame/effect/effectFrames` 足以从任意帧复现逐字与 `run` 滚动，不需要先连续播放。无效子键会报 `W_CHAT_KEY`，带参数放置缺少 `子键#头文本` 会报 `E_CHAT_KEY`。

`moworkshop_frame` 同时返回本次编译的 `chatWindows`，避免只拿到下标却无法解析；`moworkshop_compile` 的完整时间轴包含同一组快照。前端和离线出片共用这份数据，连续播放与直接跳到同帧应得到相同消息位置。

### 6.4 回放与配音过滤

- `moworkshop_compile`、`moworkshop_frame`、`moworkshop_export`、`moworkshop_render` 输入可传 `diceMode`（默认 `COC`，出目 ≤ 目标；`DND`，出目 ≥ 目标；`ruleless`，不判定）和 `diceThreshold`（单端比例 0～0.5，默认 0.05）。只影响本次结果，不改剧本、工程或会话版本。CLI 用 `call` 传同一参数。桌面偏好不会自动传给外部 CLI/MCP。HTTP `/api/compile`、`/api/frame-manifest`、`/api/export` 的编译结果也可用这两个顶层字段；纯文本导出不改原始指令。非法参数：MCP `-32602`；HTTP 编译 `400 E_DICE_RULE`。
- 传 `doc` 时 `rgl` 必填，`config` 可只给 `frameRate`，其余默认为 1920×1080、30 帧/秒与内置图层序。读取 `segment.scene` 或 `timeline.segments[].scene`。事件 `start` 包含、`end` 不包含，使用事件自己的区间，不是被剪开的片段时长。`frame-manifest` 在 `segments[]` 上直接列出 `dice` 和 `hp`。
- `<dice>:(检定名称,面数,目标或NA,出目)` 默认 5 秒；`scene.dice` 不活动时为 null。`items[]` 含 `label/faces/target/points/roll/level/success`。`roll` 使用剧本出目，允许 0。`target` 为空或设置不判定时看 `level=无检定`，不要用 `success` 判断失败。两端为 `出目/面数 ≤ 阈值` 或 `> 1-阈值`。前端同时显示前四项，更多仍保存在剧本和数据里。`W_DICE_LIMIT` 提醒分行，`E_DICE` 表示格式、面数或范围错误。
- `<hitpoint>:(角色,上限,起点,终点)` 默认 4 秒。第四项**不是扣减量**。兼容老稿负数表示相对扣减，在回声版脚本中该扩展按注释保留。`scene.hp[角色]` 包含 `begin/finish/max/delta/start/end`，`current` 为兼容原字段，等于起点；`delta=finish-begin`。起终点不得相同或越界，否则 `E_HITPOINT`。离场后删除该角色记录。
- `voice_plan` 与 `synthesize` 可传 `maskedSymbols`，最多 128 个 Unicode 字符，在提取星标提示后按字符过滤，只影响朗读。两次调用须传相同的值。过滤后为空会跳过，不绕过已有配音和禁读保护。

PowerShell 示例（在便携目录使用，PowerShell 7）：

```powershell
.\moworkshop.exe call frame --args '{"doc":{"rgl":"<dice>:(意志,20,12,20)","config":{"frameRate":24}},"frame":96,"diceMode":"DND"}'
.\moworkshop.exe call voice_plan --args '{"doc":{"rgl":"[甲]:早～★"},"maskedSymbols":"～★"}'
```

预期分别为 `roll:20, level:大成功` 和 `text:早`。用 `moworkshop.exe tools` 或 MCP `tools/list` 获取每个工具的输入、输出、读写约束；本地副本见同目录 `工具契约.json`。偏好迁移只由本地页面读取用户选择的 JSON，接口不读取桌面或回声的配置文件。


### 回声工程的时间基准

通过 `.rgpj` 读取的工程带有 `meta.author = 回声工坊工程` 的来源标记。此时角色表的 `SpeechRate` 是合成语音偏移，不再作为每分钟字数参与估时，也不修改角色表原值。默认文字速度使用 `speech_speed`，行上指定 `textSpeed` 时优先采用；真实原声时长和手填帧数仍有优先权。普通摸工坊工程继续支持角色表正数作为绝对字速。保存为普通文档时如果另改作者、去掉标记，CLI 不一定能推断原来的来源。测试样例《慢了十三分钟》在 30 fps 下为 2,587 帧。

## 7. 使用边界

- 本地服务用于可信机器。工程与素材路径可能出现在接口结果中，不要共享原始会话记录。
- 自动保存和 `save_project` 不等于回写原 RGPJ；写回之前确认路径。原始媒体不随剧本文本迁移。
- 云端 AI 或外部语音服务不是运行本地工具的前提；不要把密钥写入剧本或参数文件。


## 8. 无窗口导出像素和整集声音

```powershell
$src = 'E:\网页小工具\摸工坊\内部测试\离线出片-十三分钟-20261214\慢了十三分钟·有声版.rgpj'
.\moworkshop.exe state $src
.\moworkshop.exe render $src
.\moworkshop.exe render $src --projects 'E:\样片' --args '{"format":"png","start":188,"width":1280,"generate":true}'
.\moworkshop.exe render $src --projects 'E:\样片' --args '{"start":90,"end":180,"srt":true,"generate":true}'
.\moworkshop.exe render $src --projects 'E:\样片' --args '{"width":1280,"srt":true,"generate":true}'
```

`render 文件` 等价于 `call render --project 文件`。若有多集，先 `episodes`，再传 `--episode`。默认导出到当前工程所在目录（工程项目本目录；未打开工程时回退到 `--projects` 工程库目录），也可用 `outDir` 指定完整绝对路径；`--out` 仅保存命令返回的 JSON。便携包自动找同级 frontend，源码构建可传 `--frontend` 指向可信前端目录。未指定文件时 `call` 和 MCP 使用当前快照或内置示例。不要把不同工程的相对路径混用。

`tools/call` 名称 `moworkshop_render`。**先预检，再决定是否执行**。例：

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"moworkshop_render","arguments":{"format":"mp4","width":1280,"audio":true,"srt":true,"generate":false}}}
```

- `doc` 可选，只用于本次渲染，不换快照。`ifRevision` 对比当前会话快照；显式传 doc 时，返回的 revision 属于本次编译文档。需连续编辑就先 `get_project`，再 `set_project`，最后 `state` 获取版本。永不将成片回写工程。
- 默认 `generate:false`，返回 `ready/missing`、`start/end/frames/fps/seconds`、`width/height`、`format`、`matte`、`alpha/alphaexp`、`layers`、`directory`。只检查工程编译、区间、程序路径，不事先解码所有媒体或探测编码器能力。`generate:true` 同步等待发布，成功看 `generated:true`、`path`、`alphaPath`（`mp4`+`alphaexp` 的 `.alpha.mp4`）、`colorPath`（`matte` 双导出时的原视频）、`subtitle`、`warnings`；无字幕时 subtitle 为空字符串。长片请放宽客户端超时，或用下方异步 HTTP。不要把超时当成没有生成文件而立即重试。
- `format` 默认 `mp4`，可选 `mp4` / `matte` / `mov` / `audio` / `png`（以 `moworkshop.exe tools` 的 `moworkshop_render` schema 与界面为准）。`mp4` 为 H.264 + AAC 成片；`matte` **一次导出两个视频**：原视频（完整画面与声音，文件名前缀 `成片-`，结果字段 `colorPath`）和黑白蒙版（选中图层白色剪影、其余黑色，文件名前缀 `黑白蒙版-`，结果字段 `path`；两路共用同一遍浏览器取证和同一份音频，蒙版图层开关只影响蒙版）；`mov` 为 ProRes 4444 透明通道；`mp4` 可加 `alphaexp:true` 同时导出 `.alpha.mp4`；`audio` 只输出混音轨（`audioFormat`: `mp3` 默认 / `wav`）；`png` 仅一帧。`renderer` 默认 `echo`（回声工坊原生算法）；传 `voukoder` 切换 Voukoder 风格专业编码（PNG 帧输入；`vkCodec` 为 `h264` 或 `hevc`，`vkPreset` 在 h264 下为 `general/fast/high`、在 hevc 下为 `general8/general10/anime10/high8/high10/fast`，HEVC 10bit 输出 `yuv420p10le` 并写入 `hvc1` 标签）。`hwaccels:true` 为 GPU 高速渲染：运行时试编码探测并按 NVENC → QSV → AMF 自动选择可用硬件编码器，不可用自动回退软编码；编码器选择写入任务日志 `[Encoder]`。`outDir` 可填完整绝对路径自定义导出目录，省略时导出到当前工程所在目录（未打开工程时为工程库目录）；相对路径会被拒绝。区间 `[start,end)` 含起点、不含终点，默认整集；`png` 仅一帧，默认 `end=start+1`。`width` 默认工程宽，偶数 160–3840，高度按工程比例取偶数，限 90–3840。帧率跟随工程，1–120。`crf` 为整数 0–51，默认 18，越小越清晰。`audio:true` 混合已绑定录音、音乐、音效与可解码视频声音，`false` 不建音轨。`srt:true` 追加同名外置字幕，截入对白从选段零点开始。PNG 忽略音频、字幕与 CRF。`biaSize` 0.03–0.07、`heartGap` 0.0085–0.031；`biaFont/heartPic/heartShape` 与检定参数同第 6 节及 `moworkshop_render` schema。
- `layers`（透明 / MP4 黑白蒙版导出）：对象或数组。组级键：`bg`、`am`、`ams`、`bb`、`bbs`、`subtitle`、`fx`；逐槽位键：`am1`–`am10`、`ams1`–`ams8`、`bbs1`–`bbs8`。对象中未写的键默认 `true`；数组按白名单处理（未列出为 `false`）。`mov` / `matte` / `mp4`+`alphaexp` 缺省 `bg=false`，避免背景盖住透明/蒙版画面；不透明 `mp4` 默认全部绘制并忽略 `layers`。
- MCP 参数错误 `-32602`，版本冲突 `E_CONFLICT`，帧越界 `E_RANGE`，素材或渲染错误 `E_RENDER`。CLI 对工具错误返回 stderr JSON，读取 `error.code` 与 `error.message`；本地参数、文件读取等普通错误的 `error` 也可能是字符串，退出码 2。不要解析自然语言推断任务状态。
- `POST /api/movie` 发 `{"action":"plan","options":{"doc":{"rgl":"<wait>:30"}}}`；把 `plan` 改为 `start` 开始异步任务，响应 `{ok:true, job}`。`options` 与 `moworkshop_render` 参数同型（含 `format`、`layers`、`outDir`、`renderer/vkCodec/vkPreset`、`hwaccels`），但必须给 `doc`，生成由 action 决定；HTTP 此处不校验会话版本，按传入的文档快照执行。可在顶层提供已登记工程的 `source` 路径用于解析 `@/`。再发 `{"action":"status","id":"启动返回的 job.id"}` 或 `cancel`，每 0.5–1 秒查询至 `job.terminal:true`。HTTP 成功只表示取回状态，须检查 `job.ok/generated/phase/message`；`done` 为已交画面数，不表示混音完成。取消不等于立即终止，发布后不撤回。请求错误为 `400 E_RENDER`，跨站出片请求 `403 E_ORIGIN`。同一服务一次一个任务，最多暂存 32 条，不能跨进程续传。
- 出片用本机 Edge/Chrome（可设置 `MW_BROWSER` 绝对路径）临时无头实例；MP4 默认走程序内置的 FFmpeg（便携版与 `摸工坊.exe` 同级的 `ffmpeg.exe` / `ffprobe.exe`，安装包在 Tauri resources，构建时由 `tools/fetch_ffmpeg.py` 下载）。查找优先级：`MW_FFMPEG` 显式指定 > 程序内置 > 系统 PATH > 常见安装位置；`MW_FFPROBE` 同理。启动无头浏览器时会清掉继承的 `__COMPAT_LAYER` 并加 `--edge-skip-compat-layer-relaunch`，避免 Edge 兼容层引导进程以 0 退出被误判为「浏览器提前退出」。输出盘须支持硬链接，建议本机 NTFS。CLI 限启动工程目录、该工程媒体表直接列出的本机文件及本机素材库；外部路径不可用时请先整理工程包。不要中途退出。画布以 1920×1080 合成后再缩放；实时系统朗读需先生成并回填 WAV。单个媒体文件超过 256 MiB 时不解码其音轨，视频记录警告，独立音频报错；先拆分或单独挂载音轨。8 秒分段混音仍需解码单个音频，长片要预留内存。

## 素材找回：先看，再选，最后另存

每次针对当前文档或 `.rgpj` 的指定一集，不会自动改写整本。`relink`、`call relink_media` 和 `mcp --project` 都可用 `--media-root` 授权搜索本机素材目录；可重复，不会自动扫描。下面是 PowerShell 7 示例。服务器返回的 `id` 不要拆开推断，直接原样带回。

```powershell
$cli = '.\moworkshop.exe'
$src = 'E:\示例\分镜\project.json'
$root = 'E:\示例\新素材'
$flags = @('relink', $src, '--media-root', $root, '--projects', 'E:\示例\修复副本')
& $cli relink $src
$opts = @{directories=@($root)}
$scan = & $cli @flags --args ($opts|ConvertTo-Json -Compress) | ConvertFrom-Json
$scan.missing | Format-Table name,field,line,path,status,count
# 示例只预览一个唯一候选；有重名时先人工核对路径。
$item = $scan.missing | Where-Object status -eq 'unique' | Select-Object -First 1
if ($item) {
  $opts.ifRevision = $scan.revision
  $opts.choices = @(@{id=$item.id;path=$scan.candidates.($item.group)[0]})
  $preview = & $cli @flags --args ($opts|ConvertTo-Json -Depth 6 -Compress) | ConvertFrom-Json
  $preview.changes | Format-List
  if ($preview.changes -and (Read-Host '核对路径，输入 YES 另存') -ceq 'YES') {
    $opts.apply = $true
    $saved = & $cli @flags --args ($opts|ConvertTo-Json -Depth 6 -Compress) --copy '修复稿01' | ConvertFrom-Json
    if ($saved.copy) { & $cli relink $saved.copy }
  }
}
```

- 大批量改用 `--args '@E:\示例\选择.json'`。每次最多传 16 个目录、5000 条选择。`directories:["@/"]` 指工程目录；无根快照不能用。`authorized` 是启动时额外授权的范围，不支持整盘或网络路径。搜索最多访问 60000 项、总命中 10000 个、每名保留 128 个；跳过链接与不可读目录。`complete:false` 说明有跳过或截断，缩小范围复查，不能当成“没有其他同名”。
- 空参数返回 `checked / unsupported / missing / root / revision`。媒体表、台词直引声音、音乐、视频、粒子贴图、演出非文字素材与图层差分、独立立绘和单句音乐使用相同的检查和打包定位。`line` 从 1 起，独立立绘的 `line=0`。不检查无扩展名别名、序列通配符、未知格式和网络路径；不验证解码或内容是否一致。
- `missing[].group` 是 `candidates` 的小写文件名键；`missing` 无候选，`unique` 完整扫描且只有一处原路径与一份候选，`choose` 需要人工判断。不同旧路径同名时，即使只找到一份也不代选。`changes` 是新旧值，预览不写；提交必须再次给目录、`choices`、`ifRevision`、`apply:true`。返回的缺失列表描述**提交前**，提交后请重新检查。`E_RELINK` 检查类型、候选、特殊符号、重复选择和目录权限；`E_CONFLICT` 重新读取与预览；`E_SAVE` 换新副本名。单独视频或粒子指令路径不能有逗号、等号或竖线。
- MCP 工具名为 `moworkshop_relink_media`。在同一 stdio 会话检查、预览、提交，只改快照；再调用 `moworkshop_save_project`，参数 `name`、`linkMedia:true`、提交后的 `ifRevision`。CLI `relink` 带 `apply:true` 必须同时用 `--copy`，自动开启 `linkMedia`。已有相对文件在副本中指向原文件绝对位置；不搬文件、不能据此删除原目录。跨电脑应发工程包，连同 `projects/.moworkshop` 内引用的库文件一起带走。
- 工作台 `POST /api/media/relink` 接收 `{doc,source?,options}`，`source` 为当前文件（允许位于已登记素材根 `asset_roots`，含原 `.rgpj` 目录），`options` 同上述参数；用户可手填有效本机路径。确认后 `updated` 返回媒体表、剧本、立绘和覆盖层，不代写磁盘。`GET /api/project/load` 的 `mediaSource` 可随 `POST /api/project/save` 传回，异目录另存时保持在线相对资源。`GET /api/media/check`、`GET /api/media/scan?dir=...&names=...` 为兼容接口。新集与旧集可能共用媒体表，写回 `.rgpj` 前请单独核对。


## 从稿件新建多集工程（smart）和只读选集（project_library）

在便携目录运行。以下第一段只预览；用原稿文件和已有工程库的完整路径。不要把名为 `planId` 的预览标识当成 `revision`。PowerShell 通过参数文件也能避免旧宿主丢失 JSON 引号。

```powershell
$exe = '.\moworkshop.exe'
$source = 'E:\网页小工具\摸工坊\内部测试\智能建项-末班渡船-20261214\末班渡船·原稿.txt'
$library = (Resolve-Path '.\projects').Path
$plan = & $exe smart $source --projects $library | ConvertFrom-Json
$plan | Format-List name,format,lines,speakers,episodes,warnings,target,exists,planId
```

确认路径、同名、首末句和角色后，下面才新建。若第一次指定了 `--args`，必须保留原参数再加两项，而不是删掉原参数。示例只适用于上面未指定参数的预览。

```powershell
if (!$plan.ok -or $plan.exists -or !$plan.planId) { throw '先检查预览，改名后重新预览' }
$ticket = Join-Path $library ([guid]::NewGuid().ToString()+'.json')
try {
  [IO.File]::WriteAllText($ticket,(@{generate=$true;planId=$plan.planId}|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
  & $exe smart $source --projects $library --args ('@'+$ticket)
} finally { Remove-Item -LiteralPath $ticket -ErrorAction SilentlyContinue }
& $exe call project_library --projects $library
```

- CLI `smart` 从 UTF-8 文件取 `text`，缺省 `name` 取去扩展名的文件名。MCP `moworkshop_smart_project` 直接传 `{"name":"渡口","text":"甲：开船吗？\n乙：再等等。","template":"street","perEpisode":8}`；成功预览时 `generated:false`，`path` 为空，`target` 是拟建路径。`episodes.start/end` 特指**从 1 起、两端都包括**的发言序号，不是帧。写入时原参数、原库不变，加 `generate:true` 和预览返回的 `planId`。成功返回 `generated:true` 和 `path`，不切换当前会话。只新建、不覆盖同名文件；需要支持硬链接的本地工程库。`ifRevision` 可选，保护会话快照，不能替代计划校验。
- `format` 默认 `auto`，根据首个可识别发言头锁定。可指定 `dialogue` 姓名冒号、`plain` 逐行旁白、`qqexport / qqchannel / qqcopy / sealdice / fvtt / rgloid / rendered`。混合样本先核对行数和首尾；此处是**提取对白**，保留原剧本命令请走正常打开，不走日志导入。4 MiB、50000 条、512 人、单句 8192；`perEpisode` 默认 200，0 不分集，最多 500 集。`keepSource` 默认关闭，打开后原稿保存在 `moworkshopSource`，分享前注意账号、聊天隐私，预览和生成稿本身也可能包含姓名或正文。
- `template` 为 `study / street / caption / rgint`。CLI 两次都用 `--template-file` 指定可信 `main.rgint`（≤512 KiB），自动带上 `assetDir`。MCP 外部模板传 `template:"rgint"`、`rgint` 原文及本机绝对素材目录 `assetDir`，可选 `includeExample:true` 把例稿单列；例稿不参与正文逐集编译。仅链接素材，不复制、不保证文件存在或字体可用。`cover` 可选封面路径。
- `moworkshop_project_library` 空参数列当前库，`offset` 从 0 开始、`limit` 默认 40，最多 200，`next:0` 结束。按返回的完整 `file`（含 `.rgpj`，不是绝对路径）查 `episodes`；追加 `episode` 和 `readDoc:true` 只读取该集 `doc`，不自动载入。需编辑请显式 `set_project` 或 `mcp --project 路径 --episode 集名`。桌面 `/api/projects` 可列工程，`POST /api/rgpj/open` 传 `path`、`inspectOnly:true` 只查集名；打开时指定未知集不再悄悄回落到第一集。
- 错误：`-32602` 检查工具字段和类型，`E_SMART` 核对姓名、格式、模板、上限、同名和文件系统，`E_LIBRARY` 重新列出工程库核实文件和集名，`E_CONFLICT` 表示预览或版本已失效，读取状态并重新预览。精确参数见随包 `工具契约.json`。CLI 非零退出时先处理报错，不继续发布。

## 时间轴定位：同名章节与区间

`moworkshop_state`、`moworkshop_compile`、`moworkshop_validate` 均返回按时间排列的 `chapters`。例如 `{"title":"码头","line":3,"start":10,"end":22}` 表示第 3 行 `#s` 开始，覆盖第 10 至 21 帧。行号从 1 起，帧号从 0 起，区间不含 `end`。同名章节用 `line` 区分，不要拿标题当唯一键。修改后重新读 `state`，用新的 `revision` 和位置。不要和 `smart_project.episodes` 从 1 起、两端都含的发言序号混用。
