> **历史记录（2026-12-11 阶段快照，反映 2026-12-10/11 的进度），不作当前验收结论。**
> 当前 Demo `0.2.0` 规划、定位红线与验收标准见 [Demo稳定版总策划案-20261225.md](Demo稳定版总策划案-20261225.md)；实现与接口以 [docs/README.md](README.md)、[docs/API.md](API.md) 和 `交接文档/` 为准。历史交接见 [暗房剪辑台交接](../交接文档/交接文档-20261214-摸工坊-暗房剪辑台.md)、[49 项核对表](../交接文档/验收-20261214-暗房剪辑台/功能核对表.md) 与 [未完成项](../交接文档/验收-20261214-暗房剪辑台/补缺核对.md)。

# 摸工坊 · 复刻进度与现状（历史：2026-12-11）

> 本文件回答两个问题：**回声工坊复刻到什么程度了**、**仓库里什么东西在哪**。下文保留 2026-12-11 的原始记录，仅作追溯；与当前实现冲突之处见下表。

## 与当前实现的差异（读下文前先看）

| 下文历史结论 | 当前实现（2026-12-18） |
|---|---|
| 四模式未列全 / 旧流程含简易模式 | 四种工作模式为 **普通 / 专业 / AVG / 演出台**（快捷键 `1/2/3/4`），无简易模式 |
| 「完整长片渲染仍未实现」（同期旧说明） | 离线出片已实现：`/api/movie` + `moworkshop render` 支持整集/选段 MP4、原视频+MP4 黑白蒙版双导出（界面已替代透明 MOV，旧 `format=mov` 仅留兼容）、Voukoder 风格 H.264/H.265 专业编码预设、GPU 高速渲染自动探测、自定义导出路径（默认工程项目本目录）、PNG、独立音频、SRT；10 秒快速录制仅作预览 |
| 「`.rgpj` 回写」列为未实现 | 已有显式 `POST /api/rgpj/save`（先备份到同级 `backup`，`createOnly` 防同名覆盖）；普通保存仍只写 `projects/` |
| 「TTS 试听与合成」列为未实现 | 已实现配音计划/合成/回填（`voices`、`voice_plan`、`synthesize`，多音源，支持本机离线与 BYOK 云端） |
| 回写硬前提「必须先保留导入时原始 config」 | 写回路径已由内核 `export_rgpj` 合并当前集与全局 config/mediadef/chartab 并保留其它剧集；显式写回前仍建议备份/核对 |
| 工具数量 14 / 30（各旧文档） | 当前 **31 个 MCP 工具**，以最新 `moworkshop.exe tools` / `tools/list` 为准（含 `media_semantics`、`render`、`relink_media`、`project_library`、`smart_project` 等） |
| `crates/desktop` 起服务 + Edge 应用窗口；`bin\摸工坊.exe` 为桌面版 | 主推 **Tauri 2**（`src-tauri/`，`摸工坊.exe` 为桌面宿主，云端 MSVC 构建）；`crates/desktop`/旧入口仅兼容过渡 |
| 角色/常驻旧上限（原版 3 角色语境） | 摸工坊支持同屏 **10 个角色**（`Am1`–`Am10`）与 **各 8 个常驻立绘/常驻气泡**（`AmS1`–`AmS8`、`BbS1`–`BbS8`），超出报 `E_CHAR_MAX`/`E_AMS_MAX`/`E_BBS_MAX` |
| `frontend` 四模式 UI（旧结构） | 仍为原生 HTML/CSS/JS 无打包器，已拆分 `shared/domain/infra/features` 子目录；结构见 `docs/architecture.md` 与 `docs/FILE_MAP.md` |

> 下文的验收数字、未实现清单、目录/命令与云端工作流描述均属于 2026-12-11 阶段；其后新增能力（离线出片、配音、透明/黑白蒙版导出、AVG/演出台、10 角色/8 常驻、模块化架构等）见上方差异表与最新交接文档。

## 一、复刻完成度（普通模式，对照原版 Python 源码）

清单共 52 项：**37 项一致（✅）｜8 项有已知差异（⚠）｜7 项未实现（❌）**。

### 已一致（节选，全量见交接清单）

- 剧本页：逐行编辑、行类型高亮、查找替换（正则/`$1`/`\n`）、撤销重做、错误行标红、
  拆分（含中文标点）、星标增删与智能导入、非当前集只读
- 媒体页：19 类可写类型全字段、新增/删除/副本、搜索（子串/正则）、排序、Alt+V 粘贴属性、
  更名广播、PosGrid/Bezier/FreePos 预览、IPW 交互点
- 角色页：差分列表、增删、Animation/Bubble 下拉、Voice 五引擎格式、自定义列、角色/差分更名广播
- 工程壳：保存/自动保存/脏标记、项目设置、导入（三类文本/日志/rgpj）、导出（视频/字幕/RGL/JSON/CSV/打包）、三件套导出、未保存守卫

### 已知差异（⚠）

| 项 | 差异 |
|---|---|
| 输出按钮「合成」 | 仅提示后端未接入（TTS 未迁） |
| Ctrl+R 刷新 | 从当前文本重载（原版从解析结构重导出，差异极小） |
| 批量新增素材 | 浏览器拿不到绝对路径 → 改为「每行一个路径」 |
| IPW 外框尺寸 | 拿不到媒体像素 → 200×112 近似 |
| 新建空白工程向导 | 缺封面、保存目录选择、模板/智能分段 |
| 素材重定位 | 接口与弹窗已实现，E2E 未跑 |
| 首选项 38 项 | 只覆盖一部分，无统一配置文件/重置 |
| 原生文件浏览/转码 | 浏览器限制（路径选择器 + 手动输入） |

### 未实现（❌）

角色页多选/批量/排序 · TTS 试听与合成 · 最近工程/空白主页/传送门/帮助 ·
控制台（stdout/ANSI/终止）· `.rgpj` 回写 · 新增剧集 · 媒体原生文件浏览转码 · 批量多选素材

> `.rgpj` 回写的硬前提：原版 `Config(dict_input=...)` 缺字段会抛
> `ArgumentError[参数错误]`，必须先保留导入时的原始 `config` JSON（37 项）才能写出。

## 二、数据层互通（这是 1:1 的底线，已达成）

- 原版 Python **能直接解析**本仓库导出的媒体文本（无需预处理）
- Rust ↔ Python 字段级零差异：媒体 93/93、剧本 300/300、角色表 57/57
- 更名广播 7 种类型：计数与 media/chars/rgl 三段**逐字节一致**
- 复现：`py -3 tools/parity/compare.py --base http://127.0.0.1:8787 --golden tools/parity/golden.json`（应为 7/7）

## 三、仓库结构

```
crates/kernel      解析/编译/导出/更名/TAE/渲染（Rust 内核，唯一业务实现）
crates/server      本地 HTTP API（纯标准库）
crates/desktop     桌面启动器（进程内起服务 + Edge 应用窗口）
frontend           原生 HTML/CSS/JS，四模式 UI
tools/parity       与原版 Python 的对拍工具（golden.py / compare.py）
tools/ui_test.py   无头自检（Edge headless，19 项）
docs               文档
references/        UI 参考（不入库）
回声工坊源码参考/  原版 Python 源码（不入库，parity 工具按绝对路径读取）
bin/               打包产物（不入库）
```

## 四、本地命令

```bash
# 编译缓存建议外置，别占 C 盘
CARGO_TARGET_DIR=E:/mw-target cargo test -p moworkshop-kernel   # 62 项测试
./bin/moworkshop-server.exe --port 8787 --frontend frontend --projects projects
py -3 tools/ui_test.py --base http://127.0.0.1:8787          # 20 项自检

# 与原版逐字节对拍（7/7）
py -3 tools/parity/compare.py --base http://127.0.0.1:8787 --golden tools/parity/golden.json

# .rgpj 往返：拿原版原文件「打开→立即写回」，再用原版 Python 比对四段（5/5）
py -3 tools/parity/roundtrip_rgpj.py --rgpj "<原版工程>.rgpj" --episode 第三集
```

## 五、云端构建（GitHub Actions）

两个工作流，都跑在 `windows-latest`：

| 工作流 | 触发 | 内容 |
|---|---|---|
| `ci.yml` | push / PR / 手动 | `cargo build --workspace` + 内核单元测试 + `node --check` 全部前端脚本 |
| `build-tauri.yml` | push（crates/frontend/src-tauri 变更）/ 手动 | Tauri 安装包（MSI+NSIS）+ 免安装绿色版，产物 `MoWorkshop-Windows` |

> 首次接入时踩过一个坑：`render::tests::build_command_basic` 直接 `unwrap()` ffmpeg 探测结果，
> 云端没装 ffmpeg 就挂。已改成显式传入 ffmpeg 路径——单元测试不该依赖机器环境。

## 第十轮（2026-12-21）
- 鼠标中键拖动：窗口拦截默认自动滚动/整页下拉；时间轴中键平移不拉页面。
- 眨眼回神：柔边眼睑（贝塞尔 + blur + 合拢暗幕），幕布 `soft` 柔边参数。
- 文字「混合选项」：字体下方下拉面板，支持多重描边（外→内）、投影、外发光、混合模式、不透明度（写入媒体定义，内核 `textStyle` 输出 `strokes/shadow/glow/blend/opacity`）。
- 时间轴自定义轨道：右键轨道头添加，可改名、改层级（背景下方/上方、立绘下方/上方、气泡上方、最顶层）、拖动排序、删除；可放图片/视频/音频（`<fx:layer.image>` / `<fx:layer.audio>` / `<fx:video.*>`），层级同步写入 `config.zorder`（`X<轨道号>`）。
- 媒体库视频：静音勾选 + 循环（不循环/从头循环/倒退循环）；素材保存后拖入/插入自动带上；倒退循环按三角波往返（离线混音用倒放缓冲）；循环视频可无限拉伸。
