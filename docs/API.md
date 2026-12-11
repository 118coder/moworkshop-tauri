# 摸工坊 HTTP API（v0.4.0）

所有接口都在 `http://127.0.0.1:<port>/api` 下，除 `GET` 外均为 `POST application/json`，返回 JSON。
统一成功结构：`{ "ok": true, ... }`；失败：`{ "ok": false, "code": "E_xxx", "message": "..." }`（HTTP 4xx）。

## 1. 读取

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 存活检查：`{app, ok, uptimeSec, version}` |
| GET | `/api/bootstrap` | 首屏一次性数据：`{doc, catalog, summary, diagnostics, projects, source:{kind,path,episode,episodes}}` |
| GET | `/api/catalog` | 效果 / 风格 / 能力 / 快捷键目录 |
| GET | `/api/projects` | 工程库列表 `{projects:[{name,title,updated,hasScript}]}` |
| GET | `/api/project/load?name=` | 读取已保存工程，返回 `{doc, summary}` |
| GET | `/api/episodes` | 当前 `.rgpj` 的全部剧集名 |
| GET | `/api/asset?path=` | 读取素材字节（只读白名单校验；支持 `@/` 相对工程目录） |
| GET | `/api/sample` | 内置“雪夜旧宅”演示工程 |
| GET | `/api/mcp/tools` | MCP 工具清单（调试用，JSON 非 JSON-RPC） |
| GET | `/api/media` | 当前工程的全部媒体对象（类型/参数），普通模式素材库使用 |
| GET | `/api/ffmpeg` | ffmpeg 可用性探测：`{available, path, ...}` |
| GET | `/api/pack/download?name=` | 下载已打包的工程 zip（服务端 URL 解码 + 路径校验） |

## 2. 编译与文档编辑

### POST /api/compile
请求 `{ "doc": ProjectDoc }` → `{ ok, timeline, diagnostics, summary }`
`timeline.segments[]` 每段：`{ line, label, start, end, scene:{background,sprites,bubbles,props,music,sfx,camera,weather,grade,flash,shake,glitch,dim,vignette,hp,dice,title,style} }`

### POST /api/export
`{ doc, format: "rgl"|"srt"|"csv"|"json"|"manifest"|"xml", compat?: bool }`
→ `{ ok, filename, content, mime, bytes, diagnostics, stats }`
`compat=true` 时摸工坊扩展命令导出为注释，保证回声工坊可读。

### POST /api/remap
`{ oldRgl, newRgl, overrides }` → `{ ok, overrides }`（剧本改动后按行对齐覆盖层）

### POST /api/import
`{ kind: "echo"|"log", text / media / chars / ... }` → 导入结果（回声三件套 / 聊天日志）

### POST /api/fix
`{ doc, code, line, ... }` → 按诊断一键修复后的 `{ doc }`

### 视频导出（ffmpeg）
| 路径 | 请求 | 说明 |
|---|---|---|
| `POST /api/video-to-mp4` | `{ webm: base64, ... }` | 录制的 WebM（含画面+音轨）→ ffmpeg 转 H.264 + AAC MP4，返回 base64 |
| `POST /api/encode` | 帧清单参数 | 批量帧 → 编码（框架已备，前端批量出帧未接） |
| `GET /api/frame-manifest` | — | 生成逐帧渲染清单（完整长片渲染用） |

> 当前前端导出为**固定 10 秒预览**录制后转 MP4；完整长片渲染仍需前端批量出帧落盘，见交接文档「下一步」。

## 3. 工程保存

| 方法 | 路径 | 请求 | 说明 |
|---|---|---|---|
| POST | `/api/project/save` | `{ name, doc }` | 写入 `projects\<name>\`，返回 `{path,name}` |
| POST | `/api/project/delete` | `{ name }` | 删除工程目录 |
| POST | `/api/project/pack` | `{ doc? }` | 工程 + 引用素材按类型归类打包成 zip；返回 `{path, files, bytes, skipped, downloadUrl}` |
| POST | `/api/rgpj/open` | `{ path?, episode? }` | 打开/切换回声工程剧集；返回 `{doc, summary, source:{kind,path,episode,episodes}, sourcePath, episode, episodes}` |

## 4. AI 助手

### POST /api/assistant
`{ message, doc, line }` → `{ reply, actions:[...], patch?: { rgl } }`
规则式中文意图：加雨/雪/雾、推近、震屏、暗角、闪白、快慢、标题、旁白、删除、导出、MCP、特效、检查修复。
`patch.rgl` 可直接替换当前剧本（前端会走 remap 保留覆盖层并支持撤销）。

## 5. MCP（JSON-RPC 2.0）

### POST /api/mcp
- `initialize` → `{ protocolVersion, capabilities, serverInfo }`
- `ping`、`tools/list`、`tools/call`、`resources/list`、`resources/read`、`prompts/list`
- 工具调用示例：

```json
{ "jsonrpc":"2.0","id":1,"method":"tools/call",
  "params":{ "name":"moworkshop_list_characters","arguments":{} } }
```

stdio 转发：`moworkshop.exe mcp --url http://127.0.0.1:8799`，逐行读 JSON-RPC 请求并转发到 HTTP 端点。

## 6. 安全说明

- 素材接口只允许读取“当前工程目录、其父目录、已登记素材所在目录”，`canonicalize` 后必须落在白名单内。
- 服务只监听本机，不对外网开放；不做任何 GitHub/网络外发。
- `.rgpj` 与原始素材始终只读。
