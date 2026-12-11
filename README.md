# 摸工坊 MoWorkshop

跑团 / TRPG Replay 视频制作工作台。前后端分离：Rust 内核负责解析、编译、导出，纯静态前端通过 HTTP API 做所见即所得编辑与实时预览；同一内核同时支撑 HTTP 服务、CLI 与 MCP。

- 版本：0.4.0（Tauri2 桌面版）
- 许可：GPL-3.0-or-later
- 兼容：回声工坊 `.rgpj`（只读导入）、`.rgl` 剧本语法、MediaDef / CharTable

## 一、它能做什么

1. **直接打开回声工坊工程**：读取 `D:\...\xxx .rgpj`，自动导入 media / 角色表 / 全部剧集，并还原背景、立绘、整图对话框、气泡、语音、BGM、音效、移动与镜头。
2. **四种编辑模式**
   - 简易：四步引导 + 大舞台，适合第一次做视频的人。
   - 普通：舞台 + 台词卡 + 时间轴，接近回声工坊的工作流（交互 1:1 复刻，皮肤为简洁白/单一蓝）。
   - 专业：多轨道时间轴 + 细参数检查器，可精调每一条台词（走带紧贴舞台、时间轴钉底、三态专注）。
   - AVG：章节 → Fragment → Block 的剧本工作台（参考 LetsGal Studio），含四视图、五列 Tab 插入、演出时间轴与调试运行。
   - 快捷键 `1/2/3/4` 切换四档；切模式保留选中行、时间帧与预览状态。
3. **所见即所得**：改台词、换立绘、拖气泡、调时长，舞台与时间轴实时刷新。
4. **演出效果**：天气（雨/雪/雾/尘）、镜头（推近/平移/震屏）、调色、暗角、闪白、故障、骰子、血量、标题、道具、字幕烧录。
5. **导出**：真正 MP4（内置 ffmpeg 转 H.264 + AAC，含声音）、WebM、RGL（可回灌回声工坊）、SRT、CSV 台词表、工程 JSON、渲染清单、Premiere XML。默认开声，BGM/语音/音效都能听到。
6. **AI 与自动化**：中文 AI 助手（“这里加暴雨”直接改剧本），14 个 MCP 工具，可被任意 AI 客户端调用；CLI 支持校验/编译/导出/MCP 转发。

## 二、运行

### 方式 A：桌面版（推荐，双击即用）

双击：

```
E:\网页小工具\摸工坊\bin\摸工坊.exe
```

会直接在**独立窗口**里打开摸工坊（无浏览器地址栏、无标签页），内核在同一个 exe 进程内启动。
窗口关闭后程序退出。首次启动会自动载入 `D:\跑团\无限开拓地带\工程\无限开拓地带 .rgpj`。

> **桌面版已升级为 Tauri 2**（源码在 `E:\网页小工具\摸工坊\src-tauri\`），用 Tauri 自带的 WebView2 渲染，安装包（MSI/NSIS）由云端 GitHub Actions 编译。旧的「Edge 应用窗口」版（`bin\摸工坊.exe`）仍可用作过渡。界面采用回声工坊浅色风格皮肤。

### 方式 B：开发/调试（浏览器模式）

```bat
:: 启动服务并自动打开回声工坊工程（下面示例用 8799 端口，可自行改）
"E:\网页小工具\摸工坊\bin\moworkshop-server.exe" --port 8799 ^
  --open "D:\跑团\无限开拓地带\工程\无限开拓地带 .rgpj" ^
  --frontend "E:\网页小工具\摸工坊\frontend" ^
  --projects "E:\网页小工具\摸工坊\projects"
```

浏览器打开 `http://127.0.0.1:8799/` 即可。

## 三、从源码构建

```bat
set CARGO_TARGET_DIR=E:\moworkshop-build\target
cargo build --release -p moworkshop-desktop -p moworkshop-server -p moworkshop-cli
```

产物：
- `E:\moworkshop-build\target\release\moworkshop-desktop.exe`（桌面版）
- `E:\moworkshop-build\target\release\moworkshop-server.exe`
- `E:\moworkshop-build\target\release\moworkshop.exe`

## 四、CLI

```bat
moworkshop.exe serve  [目录] [--port 8787] [--frontend ...] [--projects ...] [--open 工程.rgpj]
moworkshop.exe validate <工程目录|project.json>
moworkshop.exe compile  <工程> [--out timeline.json]
moworkshop.exe export   <工程> --format rgl|srt|csv|manifest|json|xml [--compat] [--out 文件]
moworkshop.exe import-log <日志.txt> [--out script.rgl]
moworkshop.exe new      <工程名> [--dir 父目录]
moworkshop.exe mcp      [--url http://127.0.0.1:8787]   # stdio 转发到服务的 MCP
moworkshop.exe catalog
```

## 五、MCP

- HTTP 端点：`POST http://127.0.0.1:8799/api/mcp`（JSON-RPC 2.0）
- stdio 接入：`moworkshop.exe mcp --url http://127.0.0.1:8799`
- 工具（14 个）：`moworkshop_get_project / get_script / compile / validate / list_characters / list_media / list_diagnostics / insert_line / replace_line / delete_line / set_override / add_fx / export / save_project`

## 六、目录结构

```
E:\网页小工具\摸工坊\
├─ bin\                   发布用 exe
├─ crates\
│  ├─ kernel\             解析 / 编译 / 导出 / .rgpj 导入（moworkshop-kernel）
│  ├─ server\             HTTP 服务 + MCP + AI 助手（moworkshop-server）
│  └─ cli\                命令行（moworkshop）
├─ frontend\              纯静态前端（index.html + css + js）
├─ projects\              摸工坊自己的工程库（保存目标）
├─ docs\                  接口与设计补充文档
└─ 回声工坊源码参考\       只读参考，不修改
```

## 七、重要边界（当前版本）

- `.rgpj` 为**只读导入**：不会回写原工程；保存只写入 `E:\网页小工具\摸工坊\projects\`。
- 原工程素材只读，不复制、不改名、不移动。
- 视频导出：浏览器录制固定 10 秒画面 + 声音（WebM），由内置 ffmpeg 转成真正 MP4（H.264 + AAC，含 BGM/语音/音效）。录制时长当前**硬编码 10 秒**，导出弹窗没有时长选项。**完整长片渲染仍未实现**：`/api/frame-manifest` + `/api/encode` 后端框架已备，但前端 Canvas 批量出帧落盘未做，正式出片请用渲染清单 + 外部剪辑。
- 桌面版：**主推 Tauri 2**（`src-tauri\`，云端 GitHub Actions MSVC 编译 MSI/NSIS/绿色版，运行时读外部 `frontend` 目录）；旧的「Rust 服务 + 系统 Edge 应用窗口」版（`bin\摸工坊.exe`）仍可用作过渡。本机 GNU 工具链编不了 Tauri（`dlltool` 坑），不要本地硬编，走云端。
- 前后端仍然完全分离，浏览器模式可直接调试。
- `.rgpj` 的 `<move>` 已支持绝对坐标 `[x,y]`（含负数）并在后续台词中保持，直到再次移动。

详细接口见 `docs\API.md`；交接与验收记录见 `E:\网页小工具\交接文档-20261210-摸工坊-实现.md`。
