# 历史与决策摘要（2026-12-07 → 2026-12-24）

> 用途：先看这份建立时间线与“谁取代了谁”，再按需回到 `handoff-index.md` 的原文档。所有日期来自交接文档/成品目录时间戳；同一天内以 `bin/` 时间戳与文档中的提交/运行号排序。
> 原则：历史文档里自报的测试数量/成品路径是当时快照，不是当前基线；当前以代码、工作树、第四十四轮云端基线（run `51427436341` / 提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）为准（见最新交接与 `云端交付/`）；第四十五轮 UI/交互重构为工作树增量，尚未产生新云端基线；更早云端成品为 `MoWorkshop-Windows-b96babf7878687d5bcef8c8e01990c1590705c0f.zip`。

## 1. 时间线

### 2026-12-07 · 策划与规范定稿（代码未开始）
- `交接文档-20261207-幕间-策划与规范定稿.md`：为跑团 Replay 制作软件写产品策划与规范（外部目录 `跑团Replay制作软件-策划`，总入口 `00-START-HERE-接手指南.md`）；状态“文档阶段完成，代码一行未写，下一个 AI 从 T-001 开始”。项目当时叫“幕间”。

### 2026-12-10 · 从 EchoForge 到摸工坊 demo
- `交接文档-EchoForge回声工坊Rust复刻-2026-12-10.md`（旧根目录 `E:\网页小工具\EchoForge`）：Rust 独立实现回声格式/语法/模板 + 网页界面，已可运行；非原版全功能 1:1。
- `交接文档-EchoForge-Tauri2迁移与功能补齐-2026-12-10.md`：写好 Tauri 2 壳源码与前端桥接、时间轴虚拟化、增量渲染；本机缺 dlltool 未出包；明确“完全复刻未完成”。
- `交接文档-20261210-摸工坊-实现.md`：落到 `E:\网页小工具\摸工坊` 的可运行 demo：Rust kernel/server/CLI + 纯静态 SPA，兼容回声工程，三种模式（简易/普通/专业）+ WYSIWYG + 导出 + AI，桌面 `bin\摸工坊.exe`。

### 2026-12-11 · 更名、Tauri2、Rust 迁移与 parity 地基
- `交接文档-20261211-摸工坊-Tauri2.md`：WebView2 → Tauri 2 独立 workspace（只作壳，不改 IPC），修复视频没声音/内置 ffmpeg、完整前端皮肤；云端仓库 `118coder/moworkshop-tauri`。
- `交接文档-20261211-摸工坊-Rust迁移与Parity基线.md`：以 `回声工坊源码参考`（约 28.5k 行 Python）实跑 golden；发现当前导出媒体格式与 Python 不兼容（5 类差异，媒体 93/93、剧本 300/300、角色 56 条结构高度一致）——数据层先修。
- `交接文档-20261211-摸工坊-Rust迁移阶段交付.md`：修复媒体格式 4 类 160 处、删除虚构 `Prop`、参数顺序恢复、迁入 Rust；数据层双向互通、17/17 新素材格式被原版接受、逐字段零差异。
- `交接文档-20261211-摸工坊-更名广播与导出接线.md`：更名广播/三件套导出切为 Rust 唯一实现，7/7 与 Python 逐字节一致；修媒体尾换行、角色表列序/CRLF 与两处测试假通过。
- `交接文档-20261211-摸工坊-rgpj回写.md`：`.rgpj` 双向互通：打开→编辑→显式写回（自动 backup），原版 Python 可重载；`export_rgpj`/`backup_rgpj` 语义成型。
- `交接文档-20261211-摸工坊-四模式UI升级.md`：四模式（加 AVG）统一步调；修正 README/API 自相矛盾；当时仍遗留“10 秒录制/长片渲染未实现、图标未换、TTS/xlsx/工坊未做”。
- `交接文档-20261211-摸工坊-回声工坊交互复刻清单.md`：普通模式交互 1:1 矩阵；先做 4 路审计，修掉“标完成但实际不可用”的项；明确未完成后端项。
- `交接文档-20261211-摸工坊-遗漏与差异清单.md`：独立只读核查 62 tests、45 个 Python 模块、双份实现与真源，列未完成/差异。
- `交接文档-20261211-摸工坊-AVG模式手册复刻清单.md`：按 LetsGal Studio 官方手册对齐 Block/快捷键/剧本编辑器/演出段/调试；内核不支持项给降级不造死控件。
- `交接文档_coding-to-rust安装_2026-12-11.md`：安装 `coding-to-rust` 迁移技能（方法论：数据模型→纯函数→I/O 边界→并行→收口）。

### 2026-12-12 · 换肤演进、皮肤系统、TTS/工坊、演出台
- `交接文档-20261212-摸工坊-BA换肤与删简易模式.md`：BA（蔚蓝档案）换肤；删除简易模式，模式改为普通/专业/AVG（后续加演出台成四模式）；自检 20/20。
- `交接文档-20261212-摸工坊-Lucian风格重构.md`：弃 BA，改 Lucian 暖白+紫色；只换视觉不改交互。
- `交接文档-20261212-摸工坊-回声工坊UI设计提炼.md` / `回声工坊UI控件细节补全.md`：从 Echo Python/tkinter 源码逐项提取颜色/字号/间距/控件，写 `DESIGN.md`（572 行）与 `echo-workshop-ui` 技能，全部带 file:line 溯源。
- `交接文档-20261212-摸工坊-UI分层重构与皮肤系统.md`：全面重构三种模式 UI + 可插拔皮肤包：`css/core/reset.css` 单一声明 `@layer avgFallback, tokens, structure, components, skin`、`tokens.css`、14 骨架/17 组件文件、皮肤包（当时 lucian/ink/pop + `_template`）、`skin_registry/skin_lint/ui_audit/ui_a11y/ui_scene/ui_live`、键盘无障碍/减少动效；三个皮肤×21 页×亮暗 0 问题；`avgFallback` 保留（仍承担 AVG 网格布局）。
- `交接文档-20261212-摸工坊-TTS与xlsx与创意工坊.md`：前端 `SpeechSynthesis` 朗读、`.xlsx` 角色表→九列 TSV、创意工坊模板包（`projects/.moworkshop/templates`，兼容 `main.rgint`）。
- `交接文档-20261212-摸工坊-深度收尾-内核静音轨与站位.md`：内核静音轨（小眼睛真的静音）、语义站位驱动立绘（远/中/近倍率约 0.72/1/1.38、近景保留头顶）、云端编译；此前 3 个深度缺口收掉。
- `交接文档-20261212-摸工坊-演出台与专业模式时间轴.md`：演出台/专业时间轴内核与界面（效果目录、排程、轨道、视频入点/速度/音量/循环等）；状态为阶段交接，未完成 /goal。
- `交接文档-20261212-摸工坊-继续交接-参考功能与验证补齐.md`：修 `skin_lint` 9 错误、`ui_test` 默认端口 8799→8787、真实导出/回导（restored=2）等。
- `评估-GPUI迁移成本-20261212.md`：评估换 GPUI ≈ 重写 3.1 万行前端并自造 IME/特效/视频，时机不成熟（Rust 内核可复用）；结论不迁。
- `验收记录-20261212-UI重构终验.txt`：UI 重构终验工具原始输出（文本/皮肤/审计/无障碍/同步）。

### 2026-12-13 · 四模式编辑、容器、演出模板与中文指令
- `交接文档-20261213-摸工坊-四模式编辑与视频互转.md`：四模式共用 `ProjectDoc`/选中行/帧/撤销；AVG 章节/片段/卡片/站位；演出台 116 效果 + 13 内置组合；视频上传/播放（`@video/`、`@texture/`）；`rgl`/`rgl-echo` 扩展注释互转；103 Rust 测试。
- `交接文档-20261213-摸工坊-映汐容器工作台.md`：新默认皮肤「映汐·导演室」（`afterglow`，历史皮肤，后已归档），容器设置/碰撞模板/小窗口复测；附 `摸工坊-30条新手上手与交互建议.md`。
- `交接文档-20261213-摸工坊-演出模板与中文指令.md`：比较 Theatre.js/Tween.js 后沿用内核整数帧与现有舞台；`scene-engine.js` 模板插值/合成、`composer.js`、`command-zh.js` 中文视图；模板随 `<compose>` 行走，不追改已插入实例；限制 256 层/每层 4096 点/约 2MB；内置 `impact.webm`。

### 2026-12-14 · 工作台/审片/离线出片/聊天窗/配音大爆发
- `交接文档-20261214-摸工坊-PRAE皮肤.md`：皮肤收敛为 `studio`（PR/AE 风格），7 套旧皮肤移入 `皮肤归档/`；后因 Echo 皮肤加入而两套并存。
- `交接文档-20261214-摸工坊-回声工坊皮肤.md`：新增 `echo`（默认，思源黑体、按 echo-workshop-ui 源码取值）；`studio` 保留非默认。
- `交接文档-20261214-摸工坊-剪辑台与无头验收.md`：现代工作台/时间尺/长稿性能/角色文本/常驻地点/演出台光学与调色/布局同步/CLI-MCP；20 工具、108 Rust、18 组 UI 验收。
- `交接文档-20261214-摸工坊-回放工作台与偏好迁移.md`：内核原生检定/血量/等待/清空/表格/立绘分组等；发现回声 `SpeechRate` 是配音偏移量（非字速）并统一；偏好迁移（37 键：13 迁移/9 授权隔离/15 未迁移）；26 工具。
- `交接文档-20261214-摸工坊-晴窗工作台与试映验收.md`：工程内试映/选集/改镜头（不建新工程、不贴脚本）；30 条交互建议落点；隐藏窗口单实例自检。
- `交接文档-20261214-摸工坊-暗房剪辑台.md`：暗房剪辑台（深色专业界面）；普通模式 49 项/原版 46 模块核对，明确差异；独立绿色版/ZIP。
- `交接文档-20261214-摸工坊-离线出片.md`：`/api/movie` 离线逐帧管线（无头 Edge/Chrome + ffmpeg、临时回环 secret、帧/PCM 分批、成功才发布）；支持 MP4/PNG/纯音频/字幕；10 秒快速录制保留；27 工具、114 Rust。
- `交接文档-20261214-摸工坊-素材找回.md`：`relink` 素材找回（多目录候选/预览/choices/ifRevision/另存 `--copy`，不改原件）；28 工具、116 Rust；真实对碰片段验证出片链路。
- `交接文档-20261214-摸工坊-群像工作台与逐帧验收.md`：群像/多角色与逐帧验收；26 组 510 条交互记录。
- `交接文档-20261214-摸工坊-聊天窗.md`：`ChatWindow` 按母窗独立历史、快照下标、`run` 滚动、任意帧复现；4 项新测试、121 Rust。
- `交接文档-20261214-摸工坊-配音剪辑台与布局复验.md`：Windows SAPI（MTA 常驻线程防 0xC0000005 崩溃）、试听/回填/禁读保护；视频流式上传 256MiB；24 工具。
- `交接文档-20261214-摸工坊-停工交接.md`：停工快照，可用版为暗房剪辑台；只读核对 151 份源码指纹。

### 2026-12-15 · 查漏补缺、全量移植、皮肤/配色、互动对话
- `交接文档-20261215-回声工坊源码查漏补缺报告.md`：对照原版 47 个 `.py`，找出 14 大项缺口（P0 媒体渲染/语义、P1 运行时指令/多引擎配音/音视频导出、P2 偏好/多头气泡/桌面原生）。
- `交接文档-20261215-回声工坊全量移植报告.md`：14 项全部在 kernel/server/cli/前端闭环：Sprite 眨眼口型、PosGrid/Bezier、Grouped/BuiltInAnimation、DynamicBubble、HPLabel/BIA、RichText 图标；set 扩展/table 动态列/多引擎 TTS/Beats/System/BYOK、trimSilence/balanceDb；透明 ProRes MOV/Alpha MP4/纯音频/硬编探测；完整 Premiere XML；13 偏好、Balloon 多头、ChatWindow 子图标、原生对话框/音频接口/通配符序列。107 kernel + 11 server tests。
- `交接文档-20261215-摸工坊-回声工坊UI颜色代码提取.md`：50KB 原样源码颜色行提取（tkinter/ttkbootstrap 三层颜色体系、主题表、各 GUI 文件行号）。
- `交接文档-20261215-摸工坊-皮肤自适应与防重叠优化.md`：双皮肤自适应/防重叠（`@container`、flex/grid、960×680、弹窗/下拉/问题清单/键盘焦点环；坚持 CSS 分层）。
- `交接文档-20261215-摸工坊-行号方框配色预览与交互优化.md`：剧本行号对齐、检查器值区加框、回声 7 组基准色精确还原、UI 样式预览/导出、基础交互优化；不动 `MEDIA_DEFAULTS`/`ser`。
- `交接文档-20261215-阶段1-架构整理与质量门禁.md`：`tools/check.py` 统一门禁（ASCII target、dlltool、JS 语法、clippy `-D warnings`、workspace tests、`--build-server`/`--live`）；clippy 警告清零；抽取 `MW.icon`/`MW.escapeRe`；保留 `avgFallback`。
- `交接文档-20261215-阶段2-回声配色校对与macOS皮肤.md`：按源码/无损截图修正 echo 真值配色；新增 `macos` 皮肤（毛玻璃/系统蓝/深浅）；三皮肤 30 张图册。
- `交接文档-20261215-阶段3-互动式对话模式移植说明.md`：移植 YAWMP v5.1.0 五项（镜像翻转、Turn、Host、交替进退场、台词中途切差分/抖动/停顿控制）；`interactive.rs`/`richtext.rs`/`frame-layout.ivState`/`stage.js`/`command-zh.js`。

### 2026-12-16 · 防遗漏门禁、强差分/像素/fuzz、预览与性能收尾、更新功能
- `交接文档-20261216-摸工坊-回声复刻防遗漏基础设施P0P1.md`：`tools/parity/echo_snapshot` + `echo_source.lock`（61 文件）、AST 清单（17/56/8/18/18/5）、矩阵生成/门禁、parser 级差分、`parity.yml`；修云端 CRLF/UTF-8/依赖 stub/`SDL_AUDIODRIVER=dummy`。
- `交接文档-20261216-摸工坊-回声复刻强差分与严格门禁收尾.md`：`media_schema.py` 强差分 25 用例；矩阵 159 项/例外 50；fuzz；子代理交叉验证修假一致（`empty` Bubble scale 强制 1、`RE_hitpoint`/可见排版提升为真实用例、scale≤0 告警 `W_ECHO_SCALE`）；后续补 P2b 实例语义 oracle 与 P2c `ui_blink.py`。
- `交接文档-20261216-摸工坊-像素差分与7天fuzz补齐.md`：`keyframe.py`/`run_keyframes.py`（同一 Echo pygame 渲染器比编译结果，阈值 0.5%，25 例 + 负向自测）；fuzz 台账与双通道（push 60 / nightly 200），发现 `schedule` 从未触发并改用 push/automation。
- `交接文档-20261216-摸工坊-7天fuzz等待期交接.md`：**用户 2026-12-16 明确修订验收口径**：第 4 条由“连续 7 天 fuzz”改为“fuzz 持续运行的 CI + 已实测可靠的持久化机制”；据此宣布回声复刻“完整”，台账继续自然积累作为健康度（不再阻塞）；本地 git 协议不通，提交走 GitHub API；CI 内台账持久化（非快进冲突重试）。
- `交接文档-20261216-摸工坊-回声预览对齐与交叉验证收尾.md`：预览缩放对齐 Echo、`empty`/色键透明底、原生右键（全局拦截）、首开工程加载修复、导出媒体库自选菜单、三工程验证脚本；透明气泡历史容量回归修复。
- `交接文档-20261216-摸工坊-UI五处优化与原生对话框.md`：右键菜单截断修（`offsetWidth`/先显示再定位/max-height）、46 处浏览器原生对话框改 `MW.native`、Tauri `pick_files` 原生文件选择（dialog 插件）、普通模式按钮命名对齐；注意其中“表情显示”判断后来被纠正（真因是 Sprite 眼睛/嘴分层）。
- `交接文档-20261216-摸工坊-三工程排查与预览性能修复收尾.md`：无边框窗口/顶栏清理、路径编码（PowerShell UTF-8）、`clean_user_path`、内置素材、`BbS`/`Bb` 层序修复（Stage 按 zorder；曾误把 BbS 画在末尾覆盖台词）、回声文本盒 `est_width=fontSize*lineLimit`、可折叠属性分组、预览默认 960×540 降采样 + AVG 镜像零空转；当时 `--live` 未跑完。
- `交接文档-20261216-摸工坊-三工程验收与对标收尾.md`：`check.py --live` 全通过（约 39 分钟）、三工程 E2E `ok:true`（朝夜之馆/无限开拓地带/千亿小剧场）、PR #3 合并（`511ac1f`）、云端重编并更新绿色版/安装包；修验收脚本自身问题（`#qualitySeg` 仅专业/AVG 可见、破图判断改为 `complete && naturalWidth===0` 等）。
- `交接文档-20261216-摸工坊-双角色立绘说话BUG修复.md`：内核数据层正确，前端 `spriteMouthTick` 无语音循环张嘴导致双角色同时张嘴；改为无语音恒 0 + `(sp.primary && sm.voiceAsset)`；`ui_blink.py` 增加静默口型断言；提醒 `golden/media_posgrid.echo.json` 有内存地址噪声。
- `交接文档-20261216-摸工坊-云端前端设计图导出流程.md`：`cloud-ui-shots.yml` + `tools/cloud.py` + `docs/云端流程.md`；先误做视频出片流程后撤回；Artifact `MoWorkshop-UI-Shots-*`（48 PNG，7 天）。
- `交接文档-20261216-摸工坊-检查更新功能.md`：版本 `0.0.1` 序列；`updater.rs`/`updater.js`/`release_update.py`；GitHub Releases + `update-manifest.json`（portable/installer/msi）；非强制 4 秒静默检查；绿色版 PowerShell 更新器/NSIS 静默安装；修复 Windows CI charmap。
- `交接文档-20261216-摸工坊-本地产物替换为云端最新构建.md`：用云端 artifact（run 49732391687）替换绿色版/安装包；核对 commit 差异无运行时变化；实机自检通过。

### 2026-12-17 · 语义收敛、稳定身份、界面优化与统一演出交付（跨到 18 日凌晨）
- `交接文档-20261217-自定义字体与演出细节修复.md`：内核 `BubbleGeom/BubbleState/BubbleHeaderSlot.font` 从 Text `fontfile` 带出；前端 `customFontFamily` FontFace；`frame-layout` 避让只作用于非常驻（修常驻立绘乱飘）；互动段禁用气泡淡入；云构建 `954aab4`/run 49855304637。
- `交接文档-20261217-表情差分显示真实表情修复.md`：纠正上一轮误判；真因是分层 Sprite（身体 `filepath` 相同、眼睛 `eyepath` 各异），`char-stage.js faceOf()` 叠加身体+眼睛；通配符首帧。
- `交接文档-20261217-表情嘴巴与音源差分列表对齐Echo.md`：faceOf 补 `mouthpath`；新增 `voices.js`（283 条音源，5 标签页音源选择器对齐 Echo GUI_VoiceChooser）；差分列表改 Echo 绿色标题条卡片。
- `交接文档-20261217-预览边界与坐标契约及演出台右键.md`：舞台视口独立裁切/16:9 外框/指针按 Canvas 内容矩形；删除常驻/图片/透明气泡按名字或内容的强制重排（曾把 (300,180) 改成 (44,40)）；文本局部偏移直接使用、不再夹紧/自动缩字；统一 `MW.Coordinates`；演出台右键；新增 `test_coordinate_contract.mjs`/`test_stage_coordinates.py`（162 组边界）。
- `交接文档-20261217-Rust内核职责收敛建议.md`：架构评估：优先把坐标/模板/关键帧/缓动/富文本集中到 Rust，浏览器保留界面/测量/绘制；分批建议与契约（坐标空间、偏移、变换、时间、扩展字段、富文本）；未改代码。
- `交接文档-20261217-常驻气泡位置与字体预览统一及语义契约固化.md`（滚动总账，多次续写）：
  - 修常驻气泡漂移（移除贴顶让位/避让）、检查器字体走 `MW.Stage.fontFamily`、AVG 开头插指令锚点（0 不再当 falsy）、新增 `contract_review.py`（15→21→23→47 项演进）、`MW.spriteFaceSpec` 统一 Sprite 三层规则。
  - 单句稳定身份/淡入落内核：`LineOverride` id/fade、Timeline `line.fade` alpha cue、`.rgpj` `_moworkshop`、复制换 ID/移动保留、AVG/普通共用 API、`editor.js` 行标记、`timeline.js` 局部演出标签。
  - 统一可编辑演出 v1/v2 与 9 项交付验收（语义、单句、编辑器、模板/100 实例、序列/总剪辑台、导出、规模、发布）；绿色版 `bin/摸工坊-统一演出系统-20261217-d72153ee`（run 49983257848，artifact 17083438917，144 项）。
  - 三/四/五人对话模板（150 帧、bg:hall、430/960/1490… 站位）与互动双人场景/4 条互动指令模板，写入 `presets.json`（共 8 项）。
  - 后续小节记录界面优化、坐标稳定、Rust 统一规则、自由工作区等日期摘要。
- `交接文档-20261217-统一演出系统兼容基础与待办.md`：v1 未知字段保留、v2 翻转轨道/容器淡入、`perf.rs` 接受 v1/v2、`test_scene_roundtrip.mjs`/`test_scene_flip.mjs`/`test_scene_ui.py`；当时 `test_headless.py:170` 本地/云端失败、`src-tauri/Cargo.lock` 锁定不一致阻断桌面构建（后续解决）；提醒不要宣称阶段验收=全系统验收。
- `交接文档-20261217-界面优化与首页视频库AVG分段.md`：修富文本重影（去隐式阴影/二次描字）；添加轨道改轨道区右键；普通模式视频素材库；专业素材库可折叠分类；三专业视图（剧本对照/时间轴模式/完全预览）；AVG 按背景+`<AVG分段>`（旧 `〈AVG分段〉` 兼容）分段并清理失效标签；中文指令半角尖括号；演出台三选项卡；最近项目首页/关闭工程；复用旧宿主，前端 142 文件一致。
- `摸工坊统一可编辑演出系统完整实施方案-20261217.md`：产品/技术实施规格（总—分—分、稳定身份、效果对象/属性轨道、模板实例、组合容器、总剪辑台、阶段 0–6、验收清单、调研与工作区保护）；**是规格，不代表全部完成**；明确不得清理既有工作区。

### 2026-12-18 · 专业编辑、GPU、图层基准、内核对齐、10 角色、模块化架构
按同一日交付顺序（`bin/` 目录时间戳）：

1. **Rust 统一规则与富文本修复**（`bin/摸工坊-Rust统一规则与富文本修复-20261218`，约 01:29；云 run 50109254265，commit `915e856`，artifact 17141877504，zip sha `b77cf…`；交接 `交接文档-20261218-Rust统一规则与富文本修复.md`）
   - 坐标/固定气泡、模板编解码/关键帧/变速、缓动、富文本解析与字体描边统一到 `rules.rs`；`rules-wasm` ABI；`kernel-rules.js` 加载/事务回写/版本检查；`scene-engine.js` 删除重复模板解析/插值/变速；`frame-layout.js` 接共享规则；`perf.rs` 复用解析器；server `/api/rules`。
   - 富文本：描边参数贯通素材/布局/时间轴；正文/标题同一 Canvas 画笔；卡片使用同一画笔（修白字混底）；默认无额外描边/投影；斜体参与测量绘制；数值/文字左对齐。
   - 修复桥接层对象引用丢失（`MW.Rules.apply` 保留 layer 身份，否则后续写色相丢失）；`movie.html` 仅放开本地脚本 WASM 编译权限。
   - 验收：1478 组插值/变速、140 组缓动黄金、10000 次坐标往返、模板 v1/v2 字段/翻转/循环/非法输入/图标；4 套真实回归（富文本 6 组、坐标 162 组+220%、演出台大工程 1200 句/220 对象/5280 关键点、离线视频 108 帧）；成品描边像素复验；单窗 `MW_UI_READY | windows=1 | port=18786`；分支 `codex/rust-rules-20261218-000556`；未替换旧版/未合并默认分支/未发 Release。

2. **自由工作区与原稿定位**（`bin/摸工坊-自由工作区与原稿定位-20261218`，约 02:05；纯前端 11 项；交接 `交接文档-20261218-自由工作区与原稿定位.md`）
   - 修显式 `[#]` 换行被重新均分打散（47/20/16 三行、行首 x=286）、自动避让改写立绘原始坐标/缩放/负坐标、图片未就绪定位偏移、描边占尺寸；`core.js`/`stage.js`/`frame-layout.js`。
   - 专业模式沿用现有工作区分栏树（对比 Dockview/Golden Layout 后不引入新依赖）：布局存档、视图切换、入口联动、隐藏/重开/浮动/独立播放栏/窄窗与预览控件；`test_free_workspace.py` 改默认合成工程 + `MW_TEST_DOC` 可选夹具；`test_richtext_rules_ui.py` 加 `MW_TEST_OUT`；验收 162 组窗口/视图边界、220% 放大、原工程隔离副本。

3. **专业画布编辑能力**（`bin/摸工坊-专业画布编辑-20261218`，约 02:44；纯前端 5 项；交接 `交接文档-20261218-专业画布编辑能力.md`）
   - 新增 `stage-pro.js`（~1000 行）+ `stage-pro.css`（全在 `@layer components`）；`stage.js` 只读 `measureBubbleText`、`editMediaEntry`/`applyEdits`、重写 `bindStage`；`core.js` `S.view.coords/inspect/snap`、`S.ui.issuePanel`。
   - 坐标可视化/只读构图检查（文字溢出、越界、异常缩放；绝不改坐标/media）/智能吸附（Alt 关闭、排除整屏透明气泡、播放暂停测量）/多选框选组合变换/锁定（localStorage）/副屏（document PiP 回退）；`tools/test_stage_editing.py`。

4. **全程 GPU 与拖拽优化**（`bin/摸工坊-全程GPU与拖拽优化-20261218`，约 03:13；纯前端 10 项；交接 `交接文档-20261218-全程GPU与拖拽优化.md`）
   - 新增 `gpu-mode.js` + `gpu-mode.css`（默认开启；首帧前 `data-gpu="1"`；偏好 `gpuMode`↔`System.gpu_mode`；WebGL `high-performance`）；`workbench.js` 拖动浮签/落点/插入位/原地几何更新/rAF/Esc 取消；`stage.js`/`stage-pro.js` 拖动实时坐标、跳过重建；`tools/test_drag_gpu.py`。

5. **回声图层顺序基准**（`bin/摸工坊-回声图层顺序基准-20261218`，约 03:37；纯前端 7 项；交接 `交接文档-20261218-回声图层顺序基准.md`）
   - 新增 `frontend/js/echo-order.js`（`DEFAULT_ZORDER`、`list/ensure/previewLayers/stagePhases`）；普通模式角色预览按 zorder 叠放、修字体栈引号截断导致 40px 变 12px；`stage.js` `drawScene/paintMattes/renderThumb` 按 `stagePhases`；`core.js`/`main.js`/`echo-normal.js` 载入补空 zorder；`movie.html` 引入 `echo-order.js`；新增 `tools/test_echo_layer_order.py`。
   - **当时未改 Rust**：Rust `Config::default()` 仍为旧默认，立绘仍按整组近似；文档明确建议下次重建内核时同步。

6. **内核层回声对齐**（`bin/摸工坊-内核层回声对齐-20261218`，约 05:10；云 run 50148818475，commit `dc98c9e`，artifact 17161760535，sha `929de1…`；交接 `交接文档-20261218-内核层回声对齐.md`）
   - 内核 `model.rs` 默认改为 `ECHO_DEFAULT_ZORDER`、`normalize_zorder`/`effective_zorder`/`Config::normalized`；`project.rs`/`rgpj.rs`/server 保存归一；`SpriteState.layer`/`BubbleState.layer`；`timeline.rs assign_scene_layers` 写槽位；`export.rs` 按 `effective_zorder` 发轨/按 slot 取立绘轨；前端 `EchoOrder.spriteLayer/bubbleLayer/stagePhases` 按逐槽位；文档称“一行角色超过 3 个报 E_CHAR_MAX、不再生成 Am4”**——该 3 人上限在紧随其后的编辑器增强轮被放宽为 10，属中间状态**。
   - `contract_review.py` 契约 7（32 项）；`codex-windows.yml` 加入契约+图层顺序步骤。

7. **编辑器增强：10 角色与透明导出**（`bin/摸工坊-编辑器增强-20261218`，约 06:13；云 run 50168067544，commit `11194af`，artifact 17169043517，sha `5deb68…`；交接 `交接文档-20261218-编辑器增强-10角色与透明导出.md`）
   - `E_CHAR_MAX` 上限 3→`MAX_DYNAMIC_CHARACTERS=10`（`syntax.rs`/`echo_log.rs`）；第 4–10 人写 `Am4…Am10`、不转常驻；第 11 人仍 `E_CHAR_MAX`。
   - `effective_zorder` 扩展 `Am4…Am10`、`AmS1…AmS8`、`BbS1…BbS8`；常驻立绘/气泡按槽累积，`NA` 清空全部；第 9 个报 `E_AMS_MAX`/`E_BBS_MAX`；XML 逐槽发轨（Am1–10/AmS1–8 每槽独立，BbS1–8 底图+文字两轨）；时间轴扩展图层轴。
   - 绿色 IPW 改矩形框 + 四角手柄；画布右键“适配画布大小”（contain 居中 / 旧 height+anchor 适配）；透明视频导出图层复选框（背景默认不勾，MOV/MP4 Alpha，`layers` 组级开关，服务端/CLI/MCP 默认 bg 关闭，透明画布清空）。
   - 新增 `tools/test_editor_enhancements.py`（3 项）；`contract_review.py` 47 项；`test_movie.py` 增加透明 MOV 图层过滤像素断言；kernel 138 tests。

8. **模块化架构重构（最新）**（`bin/摸工坊-模块化架构-20261218`，约 06:47；云 run 50173734959，commit `fd00c26`，artifact 17171284544，sha `64624d…`；交接 `交接文档-20261218-模块化架构重构.md`）
   - Rust：新增 `domain/{mod,layers}.rs`（仅 std，`model.rs` 重导出）；`timeline.rs` 5.3k→~1.3k 行，拆 `features/timeline/{plan,place,bubbles,effects,dispatch,dialog,tests}.rs`；`server/lib.rs` 2.75k→~1.6k 行，路由拆 `infra/http/{get,routes_core,routes_workshop,routes_perf}.rs`；公共路径保留。
   - 前端：`shared/utils.js`、`infra/http.js`、`domain/{media-codec,stage-math,canvas-fit}.js`、`features/echo-normal/{ipw-geometry,media-ops,char-ops}.js`、`features/stage/{background-painters,bubble-geometry}.js`；`echo-normal.js` 4.19k→3.59k、`stage.js` 3.82k→3.46k；`index.html`/`movie.html` 按依赖加载。
   - 测试/文档：`tests/frontend/test_frontend_domain.mjs`（6 例）入 `check.py` 与 `codex-windows.yml`、`cloud_branch.py`；`check.py` 递归 JS 语法（60 脚本）；`docs/{README,architecture,FILE_MAP,testing,modules/*,adr}` 全部落地。
   - 本地验证：kernel 138 + server 15、snippets 7、clippy clean、contract 47、纯领域 6、浏览器 9 套、test_headless、test_movie（含透明 MOV）、parity 26/26。
   - 产物：164 项文件 + `build-manifest.json`；前端 159 文件与工作树逐字节一致（CRLF 归一，仅 wasm 云端重编）；上一轮 `bin/摸工坊-编辑器增强-20261218` 保留。

9. **黑白蒙版替代透明 MOV、全量增强与 11 项编辑器修复（最新）**（交接 `交接文档-20261218-黑白蒙版与全量编辑器修复.md`）
   - 导出：界面不再提供透明 MOV，改 `format=matte` 小体积 H.264 黑白蒙版 MP4（`movie.js` 白填充+`destination-in` alpha 烘剪影，`movie.rs` PNG 流），按组/逐槽位 `layers`，背景默认不勾；`format=mov` 仅留 API 兼容。
   - 前置 P0–P3 一并完成：PR XML 导出保真、时间轴延迟转场/分离 Am/Bb/cross/音频事件、Echo 文本/媒体/偏好对齐、`perf.rs` 拆 `features/perf/*`、发布路径工具/维护技能；新增 `test_editor_fixes.py` 6 组浏览器回归并加入 `codex-windows.yml`/`cloud_branch.py`。
   - 本轮 11 项：AVG 方括号 `[xxx,xxx]` 原样展示/编辑（`richtext.rs` 只替换命中字形表）；专业剧本区 AVG 卡片样式；AVG 时长文案去差值；“章节”改名“剧本”+多剧本联动展开；卡片“纯文本”→“源码”；素材箱单击只选中+时间轴右键“从素材箱中替换”；时间轴选中稳定定位；视频超级键（绿/蓝/自定义抠像+循环）+检查器/弹窗；`Ctrl+K` 裁切/`Delete` 删除（含背景视频 `<at>` 起点修正）；默认皮肤名“回声工坊主题”；`<立绘>` 分组替换清除旧成员（`dispatch.rs`）。
   - 验证：kernel 166 + server 15、clippy clean、contract 50、parity 26/26、新回归 6/6、既有编辑器/舞台/工作区/出片/无头回归通过；WASM 重建（因 `richtext.rs` 改动 revision 变化）。
   - 云端成品：`bin/摸工坊-黑白蒙版与编辑器修复-20261218`；分支 `codex/daybreak-20261218-115925-3d729de`，commit `8fb9216407551f7bafb56d9038105f8d3b41bef5`，run `50290672492` success，artifact `17224477446`（54,741,412 字节，sha `c6e27544…`）；164 文件 + manifest，前端 159 文件与工作树一致（仅 wasm 云端重编）；成品复跑 6 套浏览器回归通过。首次 run `50289310214` 因云端 `test_release_paths.py` 临时路径 `resolve()` 差异失败，修复后重跑成功。

10. **第二轮卡片与层级时间轴修复（最新）**（交接 `交接文档-20261218-第二轮卡片与层级时间轴修复.md`）
   - 卡片：新增 `shared/script-card.js` + `components/script-card.css`，专业/AVG 共用 `.mw-card` 模型/头部/样式；多角色标题 `旁白，山崎`；卡片右键“定位剧本位置”（AVG 切专业定位）；删除 AVG 底部 `#avgTimeline` 面板并更新 workbench/CSS/皮肤死规则。
   - 时间轴：`buildHierarchy()` 根“剧本 · 集名”+六分组（特殊层/普通立绘层/气泡/常驻立绘层/音效层/音乐层），普通模式分组收起可展开、全轨道展开全部；三普通组与槽位按 `EchoOrder.effective(config.zorder)` 动态排序；进入 pro 默认 `timelineMode='normal'`。
   - 拖入/裁剪：素材箱 draggable + `MW.LibraryDrop`；拖入默认 3 秒=90f 写 `<at>:hold=90`+override 并展开分组；左右 `.trim-l/.trim-r` PR 式裁剪，左裁剪主线缩短插 `<wait>` 保持后续起点；内核对 background/BGM 显式 hold 生效（`explicit_hold_gives_background_and_music_a_timed_clip`，kernel 167）；toast `pointer-events:none` 防挡把手。
   - 主题：`skins/index.js` 无保存偏好默认 `pref='auto'`，index.html `data-theme-pref="auto"` 跟随系统深浅色。
   - 验证：`check.py` 全过（kernel 167 + server 15、clippy clean、contract 50、JS 62、前端纯领域）；`test_editor_round8.py` 5 组、`test_editor_fixes.py` 6 组、`test_workspace_views`/`test_editor_ux`/`test_editor_enhancements`/`test_echo_layer_order`/`test_scene_ui`/`test_movie`、parity 26/26 全过。
   - 云端成品：`bin/摸工坊-卡片与层级时间轴-20261218`；分支 `codex/daybreak-20261218-133619-0088bd7`，commit `443c1b3e0e0610b3b0eb8e38095b7d2dbc12a16d`，run `50308276778` success，artifact `17233133237`（54,768,359 字节，sha `0862cdbb…`）；167 文件 + manifest，前端 162 文件与工作树一致（仅 wasm 云端重编）；成品复跑 `test_editor_round8.py` 5 组全过。首次 push run `50306452818` 的 `test_richtext_rules_ui.py` 偶发失败，同提交 workflow_dispatch 重跑通过。

### 2026-12-19 · 内核加速、统一坐标、剧本交互、音效魔术、图标/音频、多语言、语法归一化、PR #5 合并
按交付顺序（云端 run 号与 `bin/` 时间戳）：

1. **内核与实时预览加速**（`bin/摸工坊-内核加速与极速实时预览-20261219`；云 run 50360623497，commit `72162e5a`；交接 `交接文档-20261219-内核与实时预览加速.md`）
   - `features/timeline/preview.rs` 缓存上次工程与编译结果、按依赖判断只重排受影响片段；server `/api/compile` 同基线才回 same/text/appearance/diff 补丁；WASM 批量采样可见区间，revision 纳入 `formulas.rs`。
   - 实测（`实测报告-20261219-实时预览同机对比.md`）：云端同一台机器对比旧 `443c1b3e`，6 种常用编辑中位提速 13.91～25.32 倍、动态播放 60 Hz。只是指定样例，不等于所有操作、帧率、导出都快。

2. **统一坐标与同帧预览**（`bin/摸工坊-统一坐标与同帧预览-20261219`；云 run 50372965748，commit `f24510ea`；交接 `交接文档-20261219-统一坐标与同帧预览.md`）
   - `layout.rs` 统一解析位置、字号、行距、行数、图片缩放和旋转；`bubbleGeometry`（Rust）→ `bubblePlan`（浏览器字体度量）→ `paintFrame`（绘制）成为唯一链路，播放、校样、缩略图、截图、离线出片同一帧；revision 覆盖 media、motion。

3. **剧本交互与共享时钟**（离线体验版 `bin/离线体验/摸工坊-剧本交互-20261219`，未跑云端全量；交接 `交接文档-20261219-剧本交互与共享时钟.md`）
   - Tab 补全不再拼接并重写全文：`setRangeText` 只改目标行 → `CommandZh` 对齐显示列与源文 → `commitSource`，保留光标、选区方向和滚动；撤销/重做不复活旧分支；Alt+↑↓ 移行、Alt+Enter 拆对白；工具栏 68→50px 分四组，Alt+F10 键盘进入；查找条跟随实例，Shift+Enter 是上一处。
   - 工作树增量：`formulas.rs`/`motion.rs`/`rules.rs`/`rules-wasm`/`kernel-rules.js` 统一 7 种曲线、随机取帧与透明度；`stage-math.js`/`stage.js`/`movie.js` 复用裁切入点、倍速、循环偏移和音量包络。

4. **音效魔术与滚动**（离线体验版 `bin/离线体验/摸工坊-音效魔术-20261219`，沿用 `f24510ea` 原生基线 + 17 个前端文件；交接 `交接文档-20261219-音效魔术与滚动.md`）
   - 短指令：`[角色]<音效魔术=机器人>:…`、`<全局:音效魔术=…>`、`<音效预设:名=…>`、`<全局:节奏音=…>`；`syntax.rs::sound_header` 保留原文与行号；`domain/sound-magic.js` 统一组合、节奏计数和 48 kHz PCM；系统朗读要先生成录音才能变声或混入离线成片。
   - 编辑器手动滚动优先，重绘保留可见行；专业、AVG、普通剧本和配音台都有入口。

5. **图标、内置音频与交互修复**（`bin/摸工坊-图标与内置音频-20261219`；云 run 50404016093，commit `c0d80085`；交接 `交接文档-20261219-图标内置音频与交互修复.md`）
   - `src-tauri/icons/icon.ico` 换成按 `#i-logo` 制作的多尺寸品牌图标；内置 `bg:`/`bgm:`/`sfx:` 逻辑键不再被 `assetURL()` 拼成 `portraits/*.png`（`MW.builtinAudioURL` 共享源）；favicon 改内联 SVG。
   - 普通模式下 Space/方向键/Home/End/`f`/`g`/Delete 不再驱动隐藏时间轴或删剧本行；AVG 下 `f`/`g` 不改焦点与网格。

6. **界面打磨、多语言指令与 AI 接口**（`bin/摸工坊-界面打磨与多语言-20261219`；云 run 50416370606，commit `a0b5b49e`；交接 `交接文档-20261219-界面打磨与多语言.md`）
   - `domain/command-languages.js`（`LANGS`/`LEX`）：raw/简中/繁中/日/韩五语言指令显示映射，设置里可选；高亮经 `canonicalToken()` 还原后与英文同色；词条表见 `docs/指令语言映射表.md`。工程保存、编译、导出始终是内核英文指令。
   - AVG 卡片上移/下移/更多；`#transport` 工具提示撑出滚动区导致播放条被裁的修复；顶栏去重并统一按钮样式；左侧栏沿用回声图标（`frontend/assets/echo/icons/` alpha 蒙版）；专业与 AVG 共用 `.mw-card` 配色；普通模式视频页三栏；查找栏两行回声样式。
   - AI：`ai-remote.js` 支持 5 种接口格式与模型识别；浏览器直连第三方接口被 CORS 拦（百炼响应无 `Access-Control-Allow-Origin`），改走本机代理 `POST /api/ai/models`、`/api/ai/chat`（`routes_ai.rs`，Key 不落盘）。

7. **指令归一化、Tab 选项卡与标点统一**（`bin/摸工坊-指令归一化-20261219`；云 run 50420519626，commit `871d00b9`；交接 `交接文档-20261219-指令归一化与Tab选项.md`）
   - 互动指令新语法 `<interactive:子命令>:参数`（turn/host/mirror/clear/off 等），旧 `<interactive>:mode=…` 仍兼容；Tab 主菜单 → 二级菜单 → 参数菜单（互动、全局变声、节奏音）；四种显示语言只译词，标点一律 ASCII（`<背景>:…`）。
   - 门禁：`test_command_zh.mjs` 五语言各 1294 条往返、`contract_review.py` 70 项、`test_editor_polish.py` 10 组。

8. **PR #5 合并、分支清理与维护技能补传**（交接 `交接文档-20261219-PR提交与合并.md`、`交接文档-20261219-清理多余分支.md`、`交接文档-20261219-补传维护技能与文档.md`）
   - 2026-12-19 01:06Z，PR #5 把工作树白名单内的源码（202 文件）合并进 `tauri2`，合并提交 `02e70f38…`；头提交就是上一条的 `871d00b9`，云端 run `50420519626` 12/12 作业通过。随后远端分支 24→1，只留 `tauri2`。
   - PR #5 的遗漏：维护技能包 `skills/`、`docs/`、`README.md` 都没带上去。两处原因叠加——`.gitignore` 的 `references/` 没锚定根目录，把 `skills/**/references/` 一并忽略，`git status` 里根本看不到；`tools/cloud_branch.py` 白名单只列了同步脚本 `tools/sync_skill.py`，没列它同步的 `skills/`。补传时修正这两处，并补齐技能索引与本文件。

## 2. 取代关系（遇到冲突看这里）

| 旧说法/旧实现 | 被什么取代 | 备注 |
|---|---|---|
| 简单模式存在（12-10/11 三/四模式含简易） | 2026-12-12 删除简易模式；当前四模式 = 普通 / 专业 / AVG / 演出台 | `README.md` 仍写“简易”是过期 |
| 皮肤 BA → Lucian → lucian/ink/pop/afterglow/daybreak 等 | 12-14 `studio`/`echo` 并存；12-15 加 `macos`；当前 `frontend/skins/{echo,macos,studio}`，默认 `echo` | 旧皮肤在 `皮肤归档/`；当前只改 `skins/` |
| 根 `README.md`：版本 0.4.0、14 MCP 工具、固定 10 秒、长片渲染未实现、三种模式 | 当前产品版本 `0.0.1`（Tauri/前端）、workspace `0.3.0`；31 工具；离线出片完整；四模式 | README 的 12-19 版已按现状重写并随补传进上游；`docs/STATUS.md` 仍是 12-11 的历史文档 |
| 早期默认 zorder `BG2,BG1,Bb,BbS,Am3,Am2,Am1,AmS`（12-18 回声图层顺序基准指出） | 内核层回声对齐（12-18）改为 `BG2,BG1,Am3,Am2,Am1,AmS,Bb,BbS`，并归一空/缺 zorder | `回声图层顺序基准` 里“立绘组按 Am1 近似、没有逐槽位”被内核层对齐取代 |
| 一行最多 3 角色、`Am4` 非法（旧回声/12-18 内核层对齐文档） | 编辑器增强（12-18 晚）放宽到 **10**（Am1–Am10），第 11 报 `E_CHAR_MAX`；不提升为常驻 | 12-18 内核层对齐文档中“3 个报 E_CHAR_MAX、不再生成 Am4”是同日中间状态，已过时 |
| 常驻立绘/气泡互斥单槽（旧 `<animation>`/`<bubble>` 覆盖） | 8 槽位累积 `AmS1–8`/`BbS1–8`；第 9 报 `E_AMS_MAX`/`E_BBS_MAX` | 编辑器增强 12-18 |
| 默认转场 `cross=18`、`asterisk_pause=12`、`secondary_alpha=58`（`docs/modules/export-echo.md` §6 等旧文） | Rust 统一规则/契约 8 对齐 Echo：`replace=0`、`asterisk_pause=20`、`secondary_alpha=60`、`auto_hold=0` 等 | 以 `timeline.rs settings_default()` 与 `contract_review.py` 为准 |
| 旧 `docs/API.md` 30 工具、`test_rgpj_copy.py <server.exe>` | 最新成品 31 工具；`test_rgpj_copy.py` 接受便携目录（内部拼 `moworkshop-server.exe`+`frontend`） | 以 `moworkshop.exe tools` 与实际脚本为准 |
| 旧测试默认 server 路径（`bin/摸工坊-界面优化-20261217`、`自由工作区…`、`全程GPU…`、`Tauri2-绿色版`） | 必须显式 `MW_TEST_SERVER` 指当前成品/最新服务 | `docs/testing.md` 已警告，脚本默认值仍在漂移 |
| 旧版 `bin/moworkshop.exe`（30 工具，12-16 本地） | 最新云端成品里的 `moworkshop.exe`（31 工具） | 本地源码改了不代表这个旧 exe 更新；测试用成品目录 exe |
| 本地 git HEAD（`a3357f5` 等旧提交） | 工作树 + 上游 `tauri2`（PR #5 合并提交 `02e70f38…`）+ 最新云端成品（12-19 指令归一化） | 本机 HEAD 落后、大量未提交/未跟踪；以文件内容为准，禁 reset/clean |
| 互动指令旧写法 `<interactive>:mode=turn,…`、`:mirror,…`、`:clear`（12-15～12-18） | 12-19 归一化 `<interactive:子命令>:参数`（`turn`/`host`/`mirror`/`clear`/`off` 等）；旧写法仍可读，编辑器新插入一律用新写法 | 交接 `20261219-指令归一化与Tab选项` |
| 中文/繁中/日/韩显示用全角标点 `〈背景〉：…`（12-13～12-18） | 12-19 起只译词，标点一律 ASCII：`<背景>:…`；旧的全角输入仍可读 | `command-zh.js`，四种语言同理 |
| 指令显示只有「英文原文 / 中文」两态，中文高亮整行黄色（12-18 前） | 五语言映射 `domain/command-languages.js` + 设置项「指令显示语言」；高亮经 `canonicalToken()` 与英文同色 | 词条表 `docs/指令语言映射表.md` |
| 上游只有同步脚本 `tools/sync_skill.py`，没有可同步的 `skills/`（PR #5 之后） | 补传后 `skills/moworkshop-maintenance/` 与它依赖的 `docs/`、`README.md` 入库；`.gitignore` 的 `references/` 改为只管根目录 | 发布前按「本机有、远端无」全量对账，别只看白名单内 |

## 3. 关键决策与原因

1. **不引入打包器/TS/框架**：保留经典 `<script>` 与 `window.MW`，降低重写与回归风险，兼容现有测试/截图/云端打包（ADR 0001）。代价：依赖 HTML 顺序与契约测试，无编译期模块检查。
2. **Rust 唯一规则、浏览器负责测量/绘制**：共享规则（图层/坐标/模板/关键帧/缓动/富文本样式）收敛到 Rust，通过 `/api/rules` + WASM 同源；解决“内核修了、前端各自解释又回退”。代价：改共享源必须重建 WASM，revision 不一致会拒绝启动。
3. **门面兼容优先**：保留旧模块路径/入口文件，新子模块通过重导出/`#[path]`挂载；服务端路由组拆出但签名/行为不变；旧 HTML 入口保留。
4. **单实例桌面 + 外置前端**：绿色版整目录携带 `frontend`，改前端即时生效、迭代快；桌面宿主进程内起服务、首选 18786 保同源；新旧版同时开只会聚焦旧实例（所以交付必须先退出旧版）。
5. **本地改代码、云端 MSVC 构建**：本机 GNU dlltool/MSVC 限制 + 不下载新工具链；截图/构建/安装包交 GitHub Actions，按需下载 Artifact，少占本地盘。
6. **数据安全与兼容底线**：`.rgpj` 只读导入手动备份写回；回声不认识的扩展行注释保留；不把私人工程/交接/参考图上传；令牌只进程内；MCP `ifRevision`；练习/示例写保护。
7. **以机器门禁防遗漏**：在多次“标完成但实际坏/假一致/被私有路径遮住”后，建立 parity 清单/矩阵/强差分/像素/fuzz/契约门禁/浏览器回归；强调静态断言不能替代真实浏览器和成品复验。
8. **验收口径按用户决策修订**：7 天 fuzz 自然时间项改为“持续 CI + 可靠持久化机制”，并保留台账作为健康度；不伪造日期。历史测试/性能数字只作当时观测。

## 4. 当前成品与验收证据（截至 2026-12-19）

| 成品目录 | 说明/云端记录 | 状态 |
|---|---|---|
| `bin/摸工坊-指令归一化-20261219/` | 最新；run `50420519626`；commit `871d00b9…`（即 PR #5 头提交，上游 `tauri2` 合并提交 `02e70f38…`）；182 文件 + manifest；互动语法归一化、Tab 二级菜单、标点 ASCII；成品已下载并复跑三套浏览器回归 | **当前基线** |
| `bin/摸工坊-界面打磨与多语言-20261219/` | 上一版；run `50416370606`；commit `a0b5b49e…`；182 文件 + manifest；五语言指令、界面打磨、AI 接口与本机代理 | 可回退 |
| `bin/摸工坊-图标与内置音频-20261219/` | run `50404016093`；commit `c0d80085…`；171 文件 + manifest；品牌图标、内置音频、快捷键隔离 | 保留 |
| `bin/摸工坊-统一坐标与同帧预览-20261219/` | run `50372965748`；commit `f24510ea…`；统一气泡坐标、同帧预览 | 保留 |
| `bin/摸工坊-内核加速与极速实时预览-20261219/` | run `50360623497`；commit `72162e5a…`；内核加速、实时预览补丁 | 保留 |
| `bin/离线体验/摸工坊-剧本交互-20261219/`、`bin/离线体验/摸工坊-音效魔术-20261219/` | 离线装配：`f24510ea` 成品叠加 8 个 / 17 个前端文件；没跑云端全量 | 只作体验，不作验收依据 |
| `bin/摸工坊-卡片与层级时间轴-20261218/` | 12-18 基线；run `50308276778`；commit `443c1b3e…`；artifact `17233133237`；sha `0862cdbb…`；167 文件 + manifest；共享卡片/层级时间轴/素材拖入裁剪/跟随系统 | 保留 |
| `bin/摸工坊-黑白蒙版与编辑器修复-20261218/` | 上一轮；run `50290672492`；commit `8fb92164…`；artifact `17224477446`；sha `c6e27544…`；164 文件 + manifest；前端 159 文件一致（仅 wasm 重编）；黑白蒙版/11 项修复 | 保留 |
| `bin/摸工坊-模块化架构-20261218/` | 上一轮；run `50173734959`；commit `fd00c26…`；artifact `17171284544`；sha `64624d…`；164 文件 + manifest；前端 159 文件一致（仅 wasm 重编） | 保留 |
| `bin/摸工坊-编辑器增强-20261218/` | run `50168067544`；commit `11194af…`；artifact `17169043517`；154 文件；10 角色/8 槽位/透明导出 | 保留（功能已含入最新） |
| `bin/摸工坊-内核层回声对齐-20261218/` | run `50148818475`；commit `dc98c9e…`；artifact `17161760535`；155 文件 | 保留 |
| `bin/摸工坊-回声图层顺序基准-20261218/` | 纯前端 154 载荷 | 保留 |
| `bin/摸工坊-全程GPU与拖拽优化-20261218/`、`专业画布编辑-20261218/`、`自由工作区与原稿定位-20261218/` | 纯前端增量 | 保留 |
| `bin/摸工坊-Rust统一规则与富文本修复-20261218/` | run `50109254265`；commit `915e856…`；artifact `17141877504`；zip sha `b77cf…` | 保留（原生/WASM 基线来源） |
| `bin/摸工坊-统一演出系统-20261217-d72153ee/` + `.zip` | run `49983257848`；artifact `17083438917`；144 项；sha `c0564e…` | 12-17 统一演出基线 |
| `bin/摸工坊-界面优化-20261217/`、`坐标稳定修复-20261217/`、`摸工坊-聊天窗-20261214/`、`离线出片-20261214/`、`素材找回-20261214/`、`配音剪辑台-20261214/`、`回放工作台-20261214/`、`暗房剪辑台-20261214/` 等 | 12-14/17 各主题批次，部分含 `.zip`/安装包 `MoWorkshop_0.4.0_*` | 历史，保留用于复现/对比 |

证据目录：`交接文档/验收截图-20261217-Rust统一规则与富文本/`、`交接文档/验收截图-20261217-界面优化/`、`验收截图-20261217-预览坐标稳定修复/`、`验收截图-20261218-{专业画布编辑,全程GPU与拖拽优化,回声图层顺序基准,内核层回声对齐,自由工作区与原稿定位,编辑器增强}/`，以及 `交接文档/验收-2026121{3,4}-*/` 各核对表/日志。12-19 的新增证据：`交接文档/验收记录-20261218-内核与实时预览/`、`验收记录-20261219-{气泡坐标,剧本交互,音效魔术与滚动,图标与播放,界面打磨与多语言,指令归一化,PR合并,补传维护技能包}/`、`验收截图-20261218-{第二轮卡片与层级时间轴,黑白蒙版与全量编辑器修复}/`。

## 5. 经验教训（踩过的坑，维护时别再踩）

- **先修数据层再迁移**：12-11 先做原版 golden 对拍，才发现媒体格式不兼容/虚构 `Prop`/参数被字母序重排；不要只搬函数。
- **反复修的 bug 要固化真值与门禁**：常驻气泡漂移、字体不生效、层序/槽位、双角色同时说话、气泡测试文本字号等，都应加内核字段/单一入口 + `contract_review` + 浏览器断言，而不是只改一处渲染点。
- **静态/单测绿灯 ≠ 浏览器/导出正确**：坐标、字体、描边、透明、图层顺序、播放性能都有“单测过但真实页面错”的先例；改 UI/舞台/出片必须跑真实 Edge 回归/成品复验。
- **默认路径与版本陷阱**：测试脚本默认 server 指向历史 `bin/摸工坊-*`；本地 `bin/moworkshop.exe` 可能比云端成品旧；`MW_TEST_SERVER` 混用旧服务会报 WASM revision 或复现旧 bug。始终指向当前成品或刚构建的同一套。
- **WASM revision 是硬门**：改了共享 Rust 不重建 WASM，应用直接拒绝启动；重建后不换同源 server/exe 也会拒绝。把它当构建步骤而不是报错排查项。
- **单实例与旧工程**：新旧版同时开会聚焦旧窗口；测试/替换/自检前先保存退出旧版；不要把私人工程复制进交付目录；写回/找回/智能建项只对副本。
- **隐私与凭据**：历史多次出现 origin 内嵌令牌/对话泄露令牌、交接文档与私人工程被误传的风险；严格白名单上传，不打印令牌，发现泄露即撤销轮换；不把参考图/交接文档纳入仓库/云端。
- **发布白名单要防「半截」**：同步脚本进了白名单、它同步的目录却没进，忽略规则又把正文挡在 `git status` 之外，结果上游只剩一个指向空目录的脚本。发布前用「本机有、远端无」做一次全量对账，而不是只核对白名单内的文件。
- **工作区保护**：每轮都强调工作树有大量历史未提交改动；做增量、保留他人成果，不 reset/clean；清理只清自己本轮创建且政策允许的路径，被拒不要绕过。
- **文档会滞后/自相矛盾**：根 README、STATUS、API、tools/README、部分模块文档都有过期内容；每次大改要更新权威文档并标注取代关系；维护时优先代码 + 最新交接，引用旧文档注明日期/范围。
- **验收声明要诚实**：区分“部分实现/有测试/已完成/已发布”；不把方案文档或阶段切片说成全系统完成；性能数字注明环境；测试数量随代码演进，不硬编码为永久承诺。
- **门禁自身也会坏/假通过**：parity 子代理曾发现 `ours_oracle` 媒体写死空 `{}`、测试假通过；验收脚本自身也有选到注释行/懒加载误判/端口/清理竞态；看到“全绿”也要看覆盖范围与负向自测。

### 2026-12-24 · 第四十三轮：气泡/文字坐标一劳永逸对齐

- 反复出现的“气泡文字上下飘/坐标不一致”根因是字体基线算法：旧前端用 `height/2 + (fontBoundingBoxAscent - fontBoundingBoxDescent)/2`，随 `lineDistance` 变化且取 Canvas win 度量；回声用 FreeType ascender。决策：把 sfnt 度量解析（`domain/font-metrics.js`）与回声换行（`domain/echo-text.js`）抽为共享纯领域模块，舞台/媒体预览/缩略图/右键预览/出图统一消费；不再各处写近似。
- 旧回声工程还暴露 DynamicBubble 缩放九宫、文本撑开、头文本顺移、表面裁剪、头部独立字体、`^` 手动换行、`effect='all'` 整句帧和右键预览过小等差异，一并按 Echo 源码语义补齐；`test_bubble_echo_parity.py` + 子集字体夹具锁死。
- 决策边界：PR/XML 导出目标尺寸、头文本 `^` 保持、RichText 行内字号基线仍为已知近似，记录在交接与技能中，不在本轮扩大改动面。

### 2026-12-24 · 第四十四轮：前端与内核模块化重构

- **背景**：第43轮及以前，7 个前端控制器仍偏大（`stage.js` 5049、`echo-normal.js` 5476、`timeline.js` 3623、`dialogs.js` 2845、`rgl-editor.js` 1789、`avg-studio.js` 1771、`perf-stage.js` 1500 行）；Rust 内核 `export/interactive/timeline/rgpj/boardcast/echo_log/syntax/snippets/importer.rs` 与 `server/lib.rs` 仍有大量内部逻辑。继续堆功能会导致维护困难、契约难定位、合并冲突多。
- **前端拆分结果（控制器保留状态/编排/公开 API；新模块为 `features/<area>/<topic>.js`、IIFE + `'use strict'` + `MW.Features.<Area>.createXxx(ctx)` 工厂）**：
  - `stage.js` 5049→2558 行 + `features/stage/` 17 个新模块（目录 21，含既有 `background-painters/bubble-geometry/gif-frames/interactive-preview`）：`bubble-chat, bubble-dynamic, bubble-hp, bubble-samples, post-fx, scene-effects, scene-overlays, sprite-renderer, stage-assets, stage-background, stage-interaction, stage-sound-magic, stage-sound-tts, stage-ui, video-frames, video-keying, video-playback`。
  - `echo-normal.js` 5476→2824 + `features/echo-normal/` 6 个新模块（目录 9）：`char-page, dialogs-io, episodes, media-tools, props-form, video-page`。
  - `timeline.js` 3623→1908 + `features/timeline/` 13 个新模块（目录 17）：`clip-clipboard, clip-render, clip-replace, clip-split, clip-writeback, hierarchy, layer-mode, markers, selection, show-syntax, timeline-drop, timeline-map, track-state`。
  - `dialogs.js` 2845→1412 + `features/dialogs/` 8：`ai-mcp, documents, export-io, field-clipboard, history-problems, import-dialog, project-extra, settings`。
  - `rgl-editor.js` 1789→954 + `features/editor/` 3 个新模块（目录 4）：`rgl-completion, rgl-context, rgl-highlight`（`sound-chips` 既有）。
  - `avg-studio.js` 1771→1054 + `features/avg-studio/` 13：`actions, block-ops, code-views, debug-actions, debug-view, events, help, insert-menu, keyboard, navigation, playback, preview-view, tree-view`。
  - `perf-stage.js` 1500→897 + `features/perf/` 7 个新模块（目录 9）：`library-view, mini-timeline, param-panel, preset-store, preview-view, quickbar, trial-helpers`。
  - `frontend/index.html` 与 `frontend/movie.html` 按依赖顺序加载新模块（`movie.html` 加入全部出片用的 `features/stage/*`）。`tools/contract_review.py` 新增 `_BUNDLES` 映射，读取控制器/门面时合并对应 `features/<area>/` 源码做静态断言（契约仍 **148** 项）。
- **Rust 拆分结果（`#[path = "features/<area>/<topic>.rs"] mod` 子模块 + 薄门面 `pub use`，旧 `crate::<module>::*` 路径与测试路径不变）**：
  - `export.rs` 58 行 + `features/export/`（`common, script, subtitle, json, media_probe, pr, pr_clip, pr_geom, pr_timeline, tests`）。
  - `interactive.rs` 88 + `features/interactive/`（`config, directive, seats, turn, state, switch, tests`）。
  - `timeline.rs` 615 + `features/timeline/`（`plan, place, bubbles, effects, dispatch, dialog, params, labels, audio, post, preview, tests`）。
  - `rgpj.rs` 181 + `features/rgpj/`（`values, line, import, structs, export, episodes, paths, tests`）。
  - `boardcast.rs` 230 + `features/boardcast/`（`audio, beat, chars, media, normalize, rgl, validate, tests`）。
  - `echo_log.rs` 47 + `features/echo_log/`（`types, regexes, fields, sections, line, export, paths, tests`）。
  - `syntax.rs` 50 + `features/syntax/`（`modifiers, dialogue, pos, header, line, entry, tests`）。
  - `snippets.rs` 40 + `features/snippets/`（`kind, patterns, context, menus`）。
  - `importer.rs` 25 + `features/importer/`（`format, clean, parse, render, tests`）。
  - `features/perf/{catalog_build,show,apply}.rs` 各拆为同名子目录（`catalog_build/` 13 文件、`show/` 4、`apply/` 3），由 `perf.rs` 58 行门面统一挂载。
  - `server/lib.rs` 从 ~2.75k/1.6k 降到 1046 行，拆出 `project_store.rs`(647)、`project_open.rs`(625)、`asset_serve.rs`(401)、`http_transport.rs`(424)、`perf_support.rs`(126)、`video_list.rs`(108)、`assistant_ops.rs`(136)。
  - `rules.rs / richtext.rs / layout.rs / model.rs / media.rs / motion.rs / formulas.rs` **保持不拆**：它们参与 `rules::revision()` 直接哈希，拆分会让 WASM/原生 revision 失真或漏算；改它们必须重建 WASM 并用同源 server/桌面。
- **新硬规则（写入 SKILL.md §3.10 与 references）**：新增/修改复杂功能必须先解耦拆模块（前端 features + `createX(ctx)`；Rust features + `#[path]` + `pub use`）；保留旧入口与公开 API；不得把规则复制成多套。拆分必须同步登记：`docs/FILE_MAP.md`、`docs/modules/*.md`（含新增 `docs/modules/refactor-module-map.md`）、`docs/维修手册.md`（若已落地）、`frontend/index.html`/`movie.html`、`contract_review.py` `_BUNDLES`、测试与 `cloud_branch.py` `FILES`/`BINARY`、`cloud_regression.py` 组。
- **当前基线（2026-12-24 第44轮）**：JS 语法 **165** 脚本、契约 **148**、前端纯领域 **19**、kernel **214**、snippets_context **7**、server **40**；云端 run `51427436341`、分支 `codex/daybreak-20261223-201038-d9d9623`、提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`，**12/12 作业通过**。上一轮云端基线为第四十三轮 `b96babf7878687d5bcef8c8e01990c1590705c0f` / run `51395399639`。
- **决策理由**：此前多轮反复出现“控制器过大→改动面难隔离→文档/契约/测试跟不上→拆了又忘记登记”。本轮把拆分方式固化为工厂/门面约定 + 合并读取契约 + 硬性登记清单；控制器继续保留编排与公开 API，避免破坏现有测试、截图与旧入口；revision 敏感文件明确列为例外，避免为拆分破坏 WASM/原生一致性。交接正文待补（见 `handoff-index.md` 占位）。

### 2026-12-24 · 第四十五轮：UI/交互重构（素材库/演出台/容器时间轴/调整图层）

- **背景**：专业模式素材库信息重复（音频二级标题、场景页混入镜头/天气、快速插入与对话框设计入口分散）；演出台预览区叠加 HUD/提示/角标/颗粒干扰画面；容器时间轴只有联合关键帧，无法像 AE 一样逐属性打点；缺少统一的下方图层调色/特效手段。
- **前端模块**：新增 `features/library/material-panels.js`（`createMaterialPanels(ctx)`，素材库五页渲染；`panels.js` 委托）、`features/composer/timeline-props.js`（`createTimelineProps(ctx)`，逐属性行/小时钟/关键帧点/播种冻结；`composer.js` 委托）、`features/stage/scene-prop-tracks.js`（`MW.Features.Scene.PropTracks`，`layer.extra.animTracks` 求值/写入/平移/变速；`scene-engine.js`、`motion-tools.js`、`composer.js` 共用）。`index.html`/`movie.html` 按依赖顺序引入（`scene-prop-tracks.js` 在 `scene-engine.js` 前）。
- **素材库精简**：tabs 顺序固定 当前图层使用预览(`layers`)/角色立绘(`cast`)/场景(`scene`)/音频素材(`audio`)/视频(`video`)/特效箱子(`style`)；角色总立绘折叠树 + 头像网格；音频直出背景音乐/音效；特效箱子含风格/气泡/镜头与天气/常驻演出特效；素材库内快速插入与对话框设计入口移除（检查器按钮保留）。
- **演出台精简**：预览区移除 `.stage-hud`、`#stageHint`、`.stage-grain`、`.stage-corner` DOM（`stage.css` 旧规则未删）。
- **AE 逐属性关键帧**：`layer.extra.animTracks` 存 `x/y/s/r/o` 与 `params[key]` 轨道；无该字段时完全沿用旧 `layer.keys`；旧 `keys` 保留并在编解码往返中不丢；开小时钟从旧联合关键帧或当前值播种，关小时钟删除轨道并冻结当前值；单轨上限 4096 键；有任意轨道时关闭批量采样快路径。
- **调整图层**：`type='效果',fx='adjust.layer',target=0`，作用于绘制顺序中位于其下方的全部合成画面；参数 `hue/saturation/exposure/contrast/blur/glow`（默认 0/100/0/100/0/0），检查器与时间轴共用 `SceneEngine.adjustFields`，非破坏工程镜头/滤镜/常驻状态。
- **容器设置内置模板条**：`#cmRack` 顶部 `.cr-template-card`（`builtIn` 最多 12 张），`data-cm="rackTplOpen:<id>"` 经 `useTemplate` 载入草稿。
- **测试/登记**：新增 `tools/test_round45_ui_ae.py`（素材库/演出台精简、常驻特效插入、AE 关键帧插值与点、编码往返、小时钟冻结、调整图层控件/往返/像素变化、内置模板填充），已加入 `tools/cloud_branch.py` `FILES` 与 `tools/cloud_regression.py` 的 `editor` 组；`contract_review.py` `_BUNDLES` 新增 `panels.js`→`features/library`、`composer.js`→`features/composer`。JS 文件 168。
- **状态边界**：已完成云端全量回归 run 51436141387（12/12 成功，PR #33 合并提交 `3492e36c0e49f15d7ee5a626223d8449bec4c452`）；文档/技能 PR #34 合并；交接文档已落盘 `交接文档/交接文档-20261224-第四十五轮-素材库精简与AE容器时间轴改造.md`。
