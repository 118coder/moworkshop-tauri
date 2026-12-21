# 摸工坊 MoWorkshop

跑团 / TRPG Replay 视频制作工作台。技术栈：**Rust workspace + 原生静态前端 + Tauri 2 桌面宿主**；同一内核同时支撑本地 HTTP 服务、CLI、MCP 与离线出片。

- 许可：GPL-3.0-or-later
- 兼容：回声工坊 `.rgpj`（只读导入；显式写回才改原文件）、`.rgl` 剧本语法、MediaDef / CharTable
- 版本：以 `Cargo.toml` 与 `/api/health` 为准；发布目录中的 `摸工坊.exe` 为云端 MSVC 构建的 Tauri 2 桌面宿主

## 一、它能做什么

1. **直接打开回声工坊工程**：读取 `.rgpj`，导入 media / 角色表 / 全部剧集，并还原背景、立绘、整图对话框、气泡、语音、BGM、音效、移动与镜头。
2. **四种工作模式**（快捷键 `1/2/3/4`，切换时保留预览状态；普通 / 专业 / AVG 各自记住停留的那一句和时间帧，切回来还在原地）
   - **普通**：回声工坊风格工作台（舞台 + 台词卡 + 时间轴 + 媒体/角色/剧本页签）；素材选择走**内置零延迟资源管理器**（快速访问/路径栏/按素材类型筛选/搜索/多选/图片音频预览/键盘操作，也保留系统选择框按钮），媒体库可按素材类型下拉快速筛选；音频页底部保留【音效】【背景音乐】【音效魔术师】，音频属性“音效魔术师→用途”默认【不定义】并按素材记录用途草稿，支持 MP3/WAV/FLAC/OGG/M4A/M4B/AAC/OPUS/WMA/AIFF/AIF 等音频格式；角色差分页对齐回声工坊（列表式差分、绿色标题条、角色/媒体/语音/自定义分组、底部【角色差分】、完整右键菜单）。
   - **专业**：多轨道时间轴 + 细参数检查器 + 专业画布编辑（坐标可视化、吸附、多选组合变换、图层锁定、副屏工作区）；时间轴音效块按音频实际长度铺开；剧本卡片直接列出本句音效的名称和时长（最多 3 条）；右键「定位剧本位置」直接落到源码并高亮整句（AVG 落到 AVG 自己的源码）；专业素材库可以把窗口外的文件直接拖进对应文件夹（拖错类型会提示「…是音频文件夹，不接收图片」），素材右键可重命名 / 删除；预览倍速最高 3×。
   - **AVG**：章节 → Fragment → Block 剧本工作台，含多视图、Tab 插入、试播与调试运行；卡片与专业模式共用 `MW.ScriptCard`（正文富文本、左侧分类小图标、内联编辑、统一右键菜单），支持多选后“预览播放所选 N 张”、试播从选中卡片开始、双击已选中卡片取消选中与播放跟随。（素材库支持分类/分组折叠与双列网格；播放时剧本卡片显示当前句进度条）
   - **演出台**：图层时间轴、关键帧、演出模板/演出段与实时预览；预设库与模板面板内置由公开剧情播放器演出参数整理转化的大量预设和模板（标注「内置」，只读可复制，不污染用户预设）；演出台左侧栏目含「我的预设 / 我的指令」，底部是当前句时间轴与轨道预览，可直接拖动演出片段改开始时间；专业模式素材库支持分组折叠与双列网格。加效果时可打开【结尾还原】：演出结束后把镜头 / 滤镜 / 氛围等还原到这一句还没加演出时的样子；各效果栏目同时列出基于它的内置预设。
3. **所见即所得**：改台词、换立绘、拖气泡、调时长，舞台与时间轴实时刷新；顶栏工程胶囊只显示剧本名（不带 `.rgl`/`.rgpj` 后缀）。
4. **声音指令与多语言**：音效魔术/节奏音/音效预设同时支持英文原生语法（`<global:beat=名 every=3 first=3 mode=replace>`、`<global:soundmagic=名 mix=90 pitch=0 echo=8>`、`<soundpreset:…>`、行内 `<beat=…>`/`<soundmagic=…>`）与简中/繁中/日/韩五语言互译，原有中文写法继续兼容；内置预设/节奏音/组合名也支持英文与繁/日/韩别名（`robot/forest/…`，用户素材名保持原样）；编辑器 Tab 支持未闭合标签自动补全与 `每`（每隔几句响一次）/`首`（周期第几句先响）/`模式`（替换=只播节奏、叠加=保留原录音再叠加、空白=保留原录音只补无声句）的参数释义，并覆盖注释型/行内声音指令及镜头、粒子、幕布、转场、立绘动作、天气、道具等扩展标签。互动指令支持 `flip/exit/normal/turn2` 等别名与 `seat_system` 席位制设置，参数化方法 `DG45/shake10` 及气泡内嵌方法均可五语言互译。
5. **演出效果**：天气、镜头（推近/平移/震屏）、调色、暗角、闪白、故障、骰子与血量、标题、道具、字幕、转场与图层顺序；内置 42 个演出预设 + 11 个可套用的 `<compose>` 演出模板（立绘跌倒/入场横移退场/聚集登场/切片特写/受击表情/背景推拉震动/三行屏幕文字等，参数均来自公开播放器行为整理）。
6. **容量上限**：同屏最多 **10 个角色**（`Am1`–`Am10`）；**常驻立绘 / 常驻气泡各最多 8 个**同时在线（`AmS1`–`AmS8`、`BbS1`–`BbS8`）。超出分别报 `E_CHAR_MAX` / `E_AMS_MAX` / `E_BBS_MAX`。
7. **离线出片与导出**：
   - 整集或选段长片：**MP4**（H.264 + AAC，混入配音/音效/音乐）、**原视频 + MP4 黑白蒙版双导出**（按图层/逐槽位导出白色剪影，一次同时输出原视频与蒙版两个视频，体积远小于 ProRes 4444 MOV，界面已用它替代透明 MOV；旧 CLI/API 的 `format=mov` 仅留兼容）、**PNG 单帧**、独立音频（MP3/WAV）、外置 **SRT**；黑白蒙版与透明 Alpha 轨支持组级/逐槽位勾选，背景默认不勾选。
   - 导出路径默认是**工程项目本目录**，可自定义完整绝对路径、点「浏览…」选文件夹或一键恢复默认。
   - 渲染算法可选**回声工坊原生算法**或 **Voukoder 渲染（专业编码）**（H.264 / H.265 现代预设，HEVC 10bit）；勾选 **GPU 高速渲染** 时运行时探测 NVENC/QSV/AMF 自动选可用显卡，不可用自动回退软编码。
   - 导出弹窗保留：**视频**、**PR 工程 XML**、**回声工坊工程**、**摸工坊工程**、**工程打包（含素材）**；**字幕 SRT 不再单独占卡片**，改为在「视频」或「PR 工程 XML」下方勾选「同时导出字幕 SRT」一并导出。
   - 右键剧本/卡片「预览第 N 行画面」会自动播放本句台词（有录音播录音，无录音用系统朗读兜底），关闭预览即停；左侧剧本工具栏已移除试听当前台词、配音台、插入指令三个图标（指令插入继续用 Tab 键）。音源选择弹窗按回声工坊布局重做（页签/参数行/测试文本/四等宽按钮）。
   - 另有 10 秒快速录制（MP4/WebM）作为预览，不是长片方案。
8. **AI 与自动化**：中文 AI 助手；**31 个 MCP 工具**（以最新 `moworkshop.exe tools` 实际输出为准）；CLI 支持校验/编译/导出/离线出片/素材找回/智能建项/MCP 转发。

## 二、运行

### 方式 A：桌面版（推荐，双击即用）

解压整个发布目录后双击：

```
E:\网页小工具\摸工坊\bin\摸工坊-模块化架构-20261218\摸工坊.exe
```

- `bin\摸工坊-模块化架构-20261218\` 是当前最新便携版；`bin\摸工坊-编辑器增强-20261218\` 是同轮编辑器增强功能发布目录（若本地清理时已删除，以 `摸工坊-模块化架构-20261218` 为准，后者构建更新且已包含编辑器增强能力）。
- 桌面宿主为 **Tauri 2**（源码在 `src-tauri/`），运行时读取同目录的 `frontend/`，需要系统安装 WebView2；请勿单独移动 exe。关闭窗口即退出。
- 旧的“Rust 服务 + 系统 Edge 应用窗口”入口（`crates/desktop` / `bin\摸工坊.exe`）仅作兼容过渡。

### 方式 B：开发/调试（浏览器模式）

使用最新发布目录里的服务（或自行构建后的 `bin\moworkshop-server.exe`），不要混用旧版服务与新版前端：

```bat
:: 启动服务并自动打开工程（端口可自行改）
"E:\网页小工具\摸工坊\bin\摸工坊-模块化架构-20261218\moworkshop-server.exe" --port 8799 ^
  --open "D:\跑团\无限开拓地带\工程\无限开拓地带 .rgpj" ^
  --frontend "E:\网页小工具\摸工坊\bin\摸工坊-模块化架构-20261218\frontend" ^
  --projects "E:\网页小工具\摸工坊\projects"
```

浏览器打开 `http://127.0.0.1:8799/` 即可。测试脚本默认也会用 `tools/release_paths.py` 自动选最新的 `bin/摸工坊-*` 发布目录（`MW_TEST_SERVER` / `MW_TEST_FRONTEND` 可覆盖）。

## 三、从源码构建与校验

```bat
:: 路径含中文时，先指定纯 ASCII 的 Cargo 目标目录
set CARGO_TARGET_DIR=E:\moworkshop-build\target

:: 原生服务 + CLI + 兼容入口（根 workspace）
cargo build --release -p moworkshop-server -p moworkshop-cli -p moworkshop-desktop

:: 浏览器共享规则 WASM（写入 frontend/assets/moworkshop-rules.wasm）
py -3 tools/build_rules.py

:: Tauri 2 桌面宿主（独立 workspace，需 MSVC/Windows 工具链；本机 GNU 工具链请走云端构建）
cargo build --release --manifest-path src-tauri\Cargo.toml
```

- 根 workspace 产物：`%CARGO_TARGET_DIR%\release\moworkshop-server.exe`、`moworkshop.exe`、`moworkshop-desktop.exe`。
- 桌面安装包（MSI/NSIS/绿色版）由 GitHub Actions 云端 MSVC 编译，流程见 [docs/云端流程.md](docs/云端流程.md)。
- 快速静态门禁：`py -3 -B tools/check.py --no-clippy --no-tests`；完整门禁：`py -3 tools/check.py`；实时浏览器回归：`py -3 tools/check.py --live`。

## 四、CLI

```bat
moworkshop.exe serve  [目录] [--port 8787] [--frontend 前端] [--projects 工程目录] [--open 工程.rgpj]
moworkshop.exe validate <工程> [--episode 集名] [--json]
moworkshop.exe compile  <工程> [--episode 集名] [--out timeline.json]
moworkshop.exe export   <工程> --format rgl|rgl-echo|srt|csv|json|manifest|xml [--compat] [--out 文件]
moworkshop.exe render   <工程> [--episode 集名] [--projects 输出根目录] [--args JSON或@文件]
                          :: 默认预检；传 generate:true 才出片（format: mp4|matte|mov|audio|png；outDir/renderer/vkCodec/vkPreset/hwaccels）
moworkshop.exe relink   <工程> [--media-root 素材目录] [--args JSON或@文件] [--copy 新副本名]
moworkshop.exe smart    <UTF-8 稿件> --projects 目录 --args '{"name":"试映"}' [--template-file main.rgint]
moworkshop.exe state | call <工具名> | tools | mcp [--project 工程] [--episode 集名] [--projects 副本目录]
moworkshop.exe episodes <工程.rgpj> | catalog | new <名称> | import-log <文件>
```

`tools` 返回可机器读取的工具契约、字段类型、枚举与上下限；行号从 1 起、帧从 0 起、时间区间含起点不含终点。完整说明见 [docs/API.md](docs/API.md)。

## 五、MCP

- HTTP 入口：`POST http://127.0.0.1:<port>/api/mcp`（JSON-RPC 2.0）；工具清单：`GET /api/mcp/tools`。
- 默认 stdio：`moworkshop.exe mcp [--project 工程] [--episode 集名] [--projects 副本目录]`；接入已有服务：`moworkshop.exe mcp --url http://127.0.0.1:8799`。
- 当前 **31 个工具**（以 `moworkshop.exe tools` / `tools/list` 为准）：状态与读取、单行编辑与覆盖层、编译校验、配音计划与合成、离线出片、素材找回、角色总表批改、智能建项与工程库、`moworkshop_media_semantics` 等。工具分组与参数示例见 [docs/API.md](docs/API.md) 第 6 节。

## 六、目录结构

```
E:\网页小工具\摸工坊\
├─ bin\                   发布产物（最新便携版在 bin\摸工坊-模块化架构-20261218\）
├─ crates\
│  ├─ kernel\             解析 / 编译 / 时间轴 / 导出 / .rgpj 导入（moworkshop-kernel）
│  ├─ server\             HTTP API + MCP + 离线出片 + 助手（moworkshop-server）
│  ├─ cli\                命令行（moworkshop）
│  ├─ desktop\            旧桌面兼容入口（moworkshop-desktop）
│  └─ rules-wasm\         浏览器共享规则 WASM（与原生 rules 同源）
├─ src-tauri\             Tauri 2 桌面宿主（独立 workspace）
├─ frontend\              纯静态原生前端（index.html / movie.html / css / js，无打包器）
├─ tests\frontend\        前端纯领域 Node 回归
├─ tools\                 校验门禁 / 无头浏览器回归 / 发布与云端脚本
├─ skills\                维护技能源（moworkshop-maintenance，可镜像到 ~/.agents/skills）
├─ docs\                  文档入口（README / API / architecture / FILE_MAP / testing / modules）
├─ projects\              摸工坊工程库（默认保存为 <工程名>.emprojects 单文件）
└─ 回声工坊源码参考\       只读参考，不修改
```

## 七、重要边界（当前版本）

- **`.rgpj` 默认只读**：打开旧 `.rgpj` 后普通保存只写入 `projects/<工程名>.emprojects` 单个完整工程（`format:"emprojects"`、`version:1`、`episode`、`episodes`、`docs`（全部剧集）、`doc`（当前集）；旧版单文档/`projects/<名>/` 文件夹仍可打开），不会按集拆成多份，也不覆盖原 `.rgpj`；首次保存后，切集、再保存与重开本地工程都走该 `.emprojects`；保存时带 `originPath` 会按原 `.rgpj` 目录重链相对素材并允许切集后继续保存；素材找回 `/api/media/relink` 允许已登记素材根。只有显式调用 `/api/rgpj/save` 才写回原路径，写前备份到同级 `backup`，`createOnly` 防覆盖同名剧集。
- **原工程素材只读**：不复制、不改名、不移动；打包/另存副本按需处理引用，素材找回只写副本。
- **离线出片已完整实现**：`/api/movie` + `moworkshop render` 支持整集/选段长片渲染、原视频 + MP4 黑白蒙版双导出（按图层/逐槽位，默认不画背景；界面已用它替代透明 MOV，`format=mov` 仅留兼容）、Voukoder 风格 H.264/H.265 专业编码预设、GPU 高速渲染自动探测回退与自定义导出路径（默认工程项目本目录）与 MP4 透明 Alpha 轨（`.alpha.mp4`）；默认使用随包内置的 FFmpeg（便携版同目录 `ffmpeg.exe` / `ffprobe.exe`，安装包在 resources，可用 `MW_FFMPEG` 覆盖，缺省才退回系统 FFmpeg），另需本机 Edge/Chrome（可用 `MW_BROWSER` 指定）。
- **容量限制**：同屏 10 角色、常驻立绘 8、常驻气泡 8。
- **桌面版**：主推 Tauri 2（`src-tauri\`，云端 MSVC 构建 MSI/NSIS/绿色版，运行时读外部 `frontend` 目录）；本机 GNU 工具链编不了 Tauri，不要本地硬编。
- **前后端完全分离**：浏览器模式可直接调试；工具默认路径由 `tools/release_paths.py` 统一解析。
- `.rgpj` 的 `<move>` 支持绝对坐标 `[x,y]`（含负数）并在后续台词中保持，直到再次移动。

## 八、文档与维护入口

- 文档索引：[docs/README.md](docs/README.md)
- 接口参考：[docs/API.md](docs/API.md)
- 架构与分层：[docs/architecture.md](docs/architecture.md)
- 文件维护地图：[docs/FILE_MAP.md](docs/FILE_MAP.md)
- 测试地图：[docs/testing.md](docs/testing.md)
- 模块文档：[docs/modules/](docs/modules/)
- 长期维护技能：[skills/moworkshop-maintenance/SKILL.md](skills/moworkshop-maintenance/SKILL.md)
- 工具速查：[tools/README.md](tools/README.md)
- 历史交接与验收记录：`交接文档/`
