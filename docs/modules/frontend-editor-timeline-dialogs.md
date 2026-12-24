# 模块：前端剧本坞、时间轴、弹窗与全局交互（frontend-editor-timeline-dialogs）

## 职责

覆盖除普通模式/舞台绘制外的核心编辑外壳与交互。第四十四轮后 `timeline.js`、`dialogs.js`、`avg-studio.js`、`rgl-editor.js` 均只保留控制器/装配职责，业务逻辑按 `features/timeline/`、`features/dialogs/`、`features/avg-studio/`、`features/editor/` 分模块；完整模块地图、加载顺序与修改入口见 [refactor-module-map.md](refactor-module-map.md)。

- **启动与外壳（`main.js`）**：`boot()`（加载 `MW.Rules`、初始化各模块、拉 `/api/bootstrap` 与 `/api/perf/catalog`、进入首页或打开工程并首次编译）；模式切换 `MW.setMode('normal'|'pro'|'avg'|'stage')`、DOM 重排/焦点、快捷键、URL 参数（`?mode`/`?shot`/`?line`/`?frame`/`?selftest`/`?gallery` 等）、自检 `selftest()`；无边框 Tauri 窗口控制与拖拽/缩放；通知/弹窗/专注模式/布局调度。
- **文档状态与事务（`core.js`）**：`MW.S` 全局状态、`MW.api` HTTP 封装（含练习/示例写保护）、行读写与行缓存、撤销/重做（`MW.mark`/`undo`/`redo`）、插入/删除/移动/替换行、覆盖层（`getOv`/`setOv`/`resetOv`/`fadeKeys`/身份冲突）、诊断与一键修复、投影/编译调度（`compileNow`/`scheduleCompile`）、选中行/跳帧/播放、保存/自动保存/加载/切换工程、Toast/偏好/原生对话框（`MW.native`）、富文本展示辅助（`parseRich`/`richHTML`）、素材 URL/通配首帧。
- **剧本坞（`editor.js`）**：段落视图（虚拟化卡片，按行高估算与二分定位、筛选/问题列表、折叠/选中/行操作；与 AVG 共用 `MW.ScriptCard` 模型/头部与 `.mw-card` 卡片样式；多角色标题显示“旁白，山崎”；右键“定位剧本位置”）+ 源码视图（textarea + 高亮镜像 + 行号栏 + 滚动同步）；`MW.Editor = {init, render, setMode, scrollToLine, locateLine}`、`MW.locateScriptLine`。
- **时间轴（`timeline.js`）**：标尺/轨道/片段/播放头/吸附线/空态；层级普通轨道（根“剧本 · 集名”承载主线；分组：特殊层[视频/演出效果/调整图层]、普通立绘层[图片/角色立绘 Am1..10]、气泡[普通气泡 Bb/常驻气泡 BbS1..8]、常驻立绘层[常驻立绘 AmS1..8/图片/线索]、音效层[音效/对白配音]、音乐层[音乐]）；普通模式分组点击展开/收起，全轨道模式全部展开；三普通层分组与槽位顺序按 `EchoOrder.effective(config.zorder)` 动态排序；素材箱拖入（`MW.LibraryDrop`，默认 3 秒=90f；按落点提示线精确落位：bg/cast/bubble/bgm 一律 `<at>:time=(落点,落点+90)`，0 帧也不推进主线；sfx 挂到覆盖落点的台词句并写 `{音效;相对延迟帧}`，不会吸到下一句开头）；左右边缘 PR 式裁剪（主线左裁补 `<wait>` 保持后续起点）；按内核 `Timeline` 的 `stmts`/`segments`/`cues`/`sequences` 渲染主线、并行轨、扩展图层轴（`Am1..10`/`AmS1..8`/`Bb`/`BbS1..8`，顺序与 `config.zorder` 一致）；图层显示模式 `mw.tlLayerMode`（`all`/`hide`/`focus`）与 `mw.tlLayerFocus`（localStorage 持久化，工具栏 `#tlLayerMode`、左栏分组提示与“只看此层”、点击图层名切换；不影响片段拖拽/裁剪/播放头）；轨道静音/锁定（`MW.TrackState`，写 `# mw-track:` 注释）；点击定位、拖拽移动/裁剪/换轨/缩放/框选视野；音效层片段（`data-sfx`）可左右拖动改本句 `{音效;延迟帧}`，拖到其它台词段则原子迁移音效框；时间轴片段右键新增「定位剧本位置」（定位到上方剧本坞并高亮）；拖拽写 `<at>`/轨道注释并提交事务；`openAddVideo`/`enterSequence`；素材箱选中项 `MW.S.ui.libPick` 只做选择不改稿；专业素材库（`panels.js`）按分类纵向折叠（`#libRoot` 收起全部、`.lib-tab` 为分类栏且活动分类下方展开 `#libBody`），分类内分组用 `libSection`/`[data-lib-toggle]` 二次折叠（状态 `localStorage.mw.libCollapsed`）；场景、角色立绘、音频素材（音频素材→背景音乐/音效）、视频均为双列网格；，时间轴片段右键「从素材箱中替换」显式替换（合成轨回退查找源行）；选中片段视口稳定定位（已可见不滚动，仅窗外居中）；PR 式时间轴快捷键：`Ctrl/Cmd+K` 在播放头添加编辑点（选中片段在播放头下只切它，否则切播放头穿过的所有片段；对话按字符、视频推进素材入点；不推进时间的背景/画中画视频在第二段前插入 `<at>:time=(N,N)` 保持起点），`Ctrl/Cmd+Shift+K` 多轨全切，`Ctrl+C/X/V` 复制/剪切/粘贴到播放头，`Alt` 拖拽复制并移动（原片段保留，`Ctrl` 拖拽临时取消吸附），`S` 开关吸附、`+/-/\\` 缩放/适应全片，`Delete/Backspace` 删除选中片段；点击片段只选中不拉回播放头；`openAddVideo` 三种视频都按播放头落位（含播放头正好在片段边界/多段等待内部），同一视频可重复插入；`MW.Timeline = {init, render, tick, setZoom, fit, enterSequence, layoutChanged, rulerWindow, openAddVideo, trimLine, moveLineStart, setLineTrack, splitSelectedClip, deleteSelectedClip, addEditAtPlayhead}`。第四十四轮已把打标/图层模式/轨道状态/层级树/命令语法/全片导航/片段渲染/替换/选中/写回/裁切/拖入/剪贴板拆到 `features/timeline/`（控制器 3623→1908 行）。
- **AVG 工作台（`avg-studio.js`/`avg-tools.js`）**：剧本树/多剧本列表/卡片与源码视图共用 `MW.ScriptCard`/`.mw-card`；多角色标题“旁白，山崎”，检查器角色字段保存前规范为 ASCII 逗号；卡片右键“定位剧本位置”切到专业模式定位；**底部演出时间轴面板已删除**（仅保留预览时间徽标更新，`setTlView` 为兼容空操作）。
- **专业模式素材库折叠与网格（`panels.js`）**：左栏页签保留「角色立绘 / 场景 / 音频素材 / 视频 / 风格 / 图层」，每个页签内再按分组折叠（`lib-section[data-lib-sec]` + `[data-lib-toggle]` 按钮，折叠状态存 `localStorage.mw.libCollapsed`）；角色/场景/风格/视频为双列卡片网格，音频素材为「音频素材 → 背景音乐 / 音效 → 双列 `.audio-grid` 卡片」，声音与视频条目也支持双击/拖入时间轴；素材选中/拖拽原有 `libPick` 与 `application/x-mw-asset` 协议不变。
- **剧本卡片播放进度条**：`editor.js` 在 `MW.on('tick')`/`playing` 调用 `paintProgress()`，按 `S.tl.segments` 找 `S.time` 所在句，只在该行卡片显示/更新底部 `.srow-progress > i` 宽度（3px 强调色进度条），切句时隐藏上一句；虚拟列表重绘或卡片内容更新时重置并重算。
- **专业时间轴顶部工具栏**：`body[data-mode="pro"] .tl-head` 固定 30px、`overflow-y:hidden` 并隐藏滚动条（`scrollbar-width:none`，`::-webkit-scrollbar{display:none}`），`#tlJump` 可弹性收缩，避免右缘滚动条压住「适应」按钮。
- **弹窗与全局 UI（`dialogs.js`）**：统一模态系统（焦点陷阱、焦点恢复、Esc、遮罩、`MW.native` 原生风格确认/输入）、打开回声工程/剧集切换、导入（剧本/媒体/角色表/日志/xlsx/rgpj）、导出（字幕/CSV/JSON/清单/XML/RGL/三件套/录屏 WebM→MP4/整集离线出片；视频格式含 MP4 / MP4 黑白蒙版，无透明 MOV 选项，蒙版/Alpha 支持组级与逐槽位勾选、背景默认不勾、子槽位随父组禁用；视频超级键弹窗 `openSuperKey` 管理 key/keycolor/tolerance/softness/spill 与循环播放）、问题清单、历史、设置（外观/皮肤、AI 接口、MCP、工程路径等）、角色立绘/媒体/角色表/效果库、AI/MCP 面板、工程管理（新建/打开/删除/打包）、右键菜单、全局搜索/命令面板（Ctrl+Shift+P；专业模式 Ctrl+K 留给时间轴添加编辑点）、快捷键引导、首启引导、创意工坊；`MW.Dialogs = {init, open, close, openNewProject, openRgpj, ...}`、`MW.showContext`、`MW.installNativeContextMenu`。
- **面板（`panels.js`）**：素材库与检查器（角色资料/媒体/台词/覆盖层属性）；素材箱单击只选中并高亮（`MW.S.ui.libPick`/`MW.selectLibAsset`），双击或明确按钮可快速投放，不因单纯点选改图片/时间轴；检查器视频参数含超级键字段并写回 `setVideoParams`；图层行显示槽位徽标 `Am1…Am10` / `AmS1…AmS8` / `BbS1…BbS8` / `Bb`（`data-layer-slot`），`MW.Panels = {init, renderLibrary, renderInspector}`。
- **统一状态与命令入口（2026-12-23 第三十一轮）**：新增 `frontend/js/ui-state.js`（`MW.UIState.emptyHTML/loadingHTML/errorHTML/progressHTML/setProgress/errorToast/validate/clearValidation`）与 `frontend/css/components/ui-state.css`，容器设置、素材页、AVG 检查器/空态共用；`MW.Commands` 注册表新增容器设置与 AVG 命令（`stage.rack.*`、`avg.search/debug/dialogDesign`），`Ctrl+Shift+P` 全局搜索与 `dialogs.js` 命令面板动态合并注册表并显示 `.kbd` 快捷键，`F1` 快捷键表同步汇总；`composer.js` 工具栏 `.cm-state` 用 `data-state=saved|linked|draft|dirty` 明确草稿/剧本实例/已保存/有修改，数值输入走 `UIState.validate` 显示越界原因。
- **外壳与状态周边**：`echo-shell.js`（左侧图标栏/专业快捷条）、`preferences.js`（本机首选项键与读写）、`skin.js`（皮肤运行时/明暗/增强器）、`updater.js`（Tauri 更新浮窗）、`native-chrome.js`（浏览器外壳快捷键/拖入拦截）、`gpu-mode.js`（GPU 合成模式）、`project-home.js`（首页/最近工程）、`atelier.js`（练习/新建向导共用操作）、`smart-project.js`（智能建项）、`avg-studio.js`/`avg-tools.js`/`studio-camera.js`（AVG 工作台）、`rgl-editor.js`（普通模式源码编辑器）、`ui-gallery.js`/`ui-audit.js`（调试页/运行时审计）。
- **第九轮交互（2026-12-21）**：剧本卡片声音条目（`features/editor/sound-chips.js`：名称 · 时长，最多 3 条，时长全应用共用 `MW.SoundDuration` 缓存）；时间轴音效块按音频实际长度铺开（`timeline.js` 用同一份时长）；演出台「结尾还原」开关（`features/perf/restore-at-end.js` 纯逻辑，`perf-stage.js` 把复位行写成真实剧本行并跟演出一起撤销 / 移动 / 改时间）与效果栏目带内置预设；专业素材库窗口外拖入与右键重命名 / 删除（`features/library/library-files.js` 规则 + `panels.js` 的 `onLibFileDrag/onLibFileDrop/importDroppedMedia/renameAsset/deleteAsset`，视频库也有「重命名」）；右键「定位剧本位置」落到各自的源码并高亮整句（专业：剧本坞源码页 `#codeLocateBand`；AVG：`MW.AVG.locateSource` 切「源码」视图）；预览倍速到 3×；各模式记住自己的位置（`MW.ModeMemory`）。

## 入口文件

| 文件 | 角色 |
|---|---|
| `frontend/js/main.js` | 启动入口与外壳控制器；`boot`、`MW.setMode`、快捷键、URL 参数、`selftest` |
| `frontend/js/core.js` | 状态/API/文档事务核心；被所有模块依赖；暴露 `MW.S`、`MW.api`、`MW.mark/undo/redo`、`MW.mutateScript`、`MW.compileNow`、`MW.saveProject`、`MW.replaceProject` 等 |
| `frontend/js/editor.js` | 剧本坞（段落/源码视图） |
| `frontend/js/timeline.js` | 时间轴渲染与交互 |
| `frontend/js/dialogs.js` | 全部模态弹窗、命令面板（动态合并 `MW.Commands` 并显示快捷键）、快捷键表、右键菜单、导入导出 UI |
| `frontend/js/ui-state.js`、`frontend/css/components/ui-state.css` | 统一空态/加载/错误/进度/表单校验组件（`MW.UIState`），只用主题 token |
| `frontend/js/panels.js` | 素材库与检查器（事件委托、选择/写回、`MW.Panels` 入口） |
| `frontend/js/features/library/material-panels.js` | 第 45 轮新增：素材库各页签纯 HTML 渲染（`MW.Features.Library.createMaterialPanels(ctx)`：角色总立绘折叠树+头像网格、场景、音频直出背景音乐/音效、特效箱子=风格包/气泡/镜头与天气/常驻演出特效、当前图层使用预览） |
| `frontend/js/features/composer/timeline-props.js` | 第 45 轮新增：容器/AE 时间轴逐属性行与小时钟状态（`MW.Features.Composer.createTimelineProps(ctx)`：属性描述、值输入、关键帧点、`seed`/`freeze`、旧联合关键帧时间） |
| `frontend/js/shared/utils.js` | 最小共享纯工具（`MW.Shared`） |
| `frontend/js/infra/http.js` | HTTP 传输适配工厂（`MW.Infra.createHttp`），`core.js` 的 `MW.api` 复用 |
| `frontend/js/echo-shell.js`、`preferences.js`、`skin.js`、`updater.js`、`native-chrome.js`、`gpu-mode.js`、`project-home.js`、`atelier.js`、`smart-project.js` | 外壳/设置/更新/浏览器桥接/首页/向导 |
| `frontend/js/avg-studio.js`、`avg-tools.js`、`studio-camera.js` | AVG 剧本工作台与机位校样 |
| `frontend/js/ui-gallery.js`、`ui-audit.js` | 活样式指南（`?gallery=1`/`?shot=buttons`）与运行时无障碍/对比度审计（`?audit=1`） |
| `frontend/index.html`、`frontend/movie.html` | 页面骨架与脚本/样式加载顺序 |

### 第四十四轮新增 feature 模块（均须在对应控制器之前加载）

| 目录 | 模块与职责 |
|---|---|
| `frontend/js/features/timeline/` | `markers.js` 工程打标/跳转/编辑弹窗；`layer-mode.js` 图层 all/hide/focus 与持久化；`track-state.js` 轨道静音/锁定/自定义轨道（`# mw-track:`）；`hierarchy.js` 轨道层级树/槽位键/轨道头 HTML；`show-syntax.js` `<fx:...>` 与 `<at>` 排程解析/时间读写；`timeline-map.js` 全片导航条/框选缩放视图；`clip-render.js` 片段 DOM/轨道片段/调整层空态；`clip-replace.js` 素材箱替换片段；`selection.js` 选中定位/高亮/稳定滚动；`clip-writeback.js` 时长/轨道/起点写回（`<at>`、`<show>`、`<wait>` 补偿）；`clip-split.js` 裁切/删除/批量写回；`timeline-drop.js` 素材箱拖入落点与插入事务；`clip-clipboard.js` 复制/剪切/粘贴/Alt 拖拽复制。既有 `library-drop.js`、`quick-jump.js`、`tool-rail.js`、`clip-editor.js` 保留 |
| `frontend/js/features/dialogs/` | `export-io.js` 导出落盘/PR 文字 PNG/清单/WebM→MP4 录制底层；`field-clipboard.js` 原生右键菜单字段剪贴板；`import-dialog.js` 导入弹窗（回声三件套/日志/xlsx/打开工程）；`settings.js` 设置页阅读偏好/皮肤卡片/AI 表单绑定；`documents.js` 立绘/媒体/角色表/效果库弹窗；`ai-mcp.js` AI 对话与 MCP 工具台；`project-extra.js` 剧集/新建工程/引导/关于/创意工坊/视频超级键；`history-problems.js` 问题清单/历史记录 |
| `frontend/js/features/editor/` | `rgl-highlight.js` RGL 8 色语法高亮；`rgl-context.js` TAE 补全上下文判定；`rgl-completion.js` 官方 Snippets/角色/媒体/Tab 补全候选构建。既有 `sound-chips.js` 保留 |
| `frontend/js/features/avg-studio/` | `code-views.js` Ren'Py/JSON 只读视图；`help.js` 快捷键表/帮助弹窗；`playback.js` 试播范围判定；`preview-view.js` 右侧预览/字幕/镜像/时间徽标；`tree-view.js` 左栏剧本树；`navigation.js` 页签/跟随播放/卡片选中；`block-ops.js` 卡片编辑/复制/移动/粘贴/键盘导航；`actions.js` 树右键动作/视图与布局切换；`debug-view.js` 调试面板；`debug-actions.js` 调试开关/日志；`keyboard.js` 快捷键/Esc 优先级；`events.js` 事件订阅与播放跟随；`insert-menu.js` 插入卡片七类菜单 |

### 第四十四轮控制器与行数

| 控制器 | 行数（前→后） | 说明 |
|---|---:|---|
| `frontend/js/timeline.js` | 3623 → 1908 | 保留渲染编排、拖拽/裁剪主事件、`MW.Timeline` 公开 API；13 个新模块分担数据/写回/片段逻辑 |
| `frontend/js/dialogs.js` | 2845 → 1412 | 保留模态壳/焦点/命令面板/部分弹窗 HTML；8 个新模块分担具体弹窗与 IO |
| `frontend/js/rgl-editor.js` | 1789 → 954 | 保留编辑器挂载/输入/历史/菜单/预览；高亮、上下文、补全拆出 |
| `frontend/js/avg-studio.js` | 1771 → 1054 | 保留模型/状态 `A`/主渲染/入口；13 个模块分担视图/事件/键盘/编辑 |

## 依赖

- `core.js` 依赖 `MW.Shared`（`utils.js`）、`MW.Infra.createHttp`（`http.js`，注入 `baseURL`/写保护 guard）、`MW.Preferences.rules?`（若存在）、`MW.EchoOrder`（加载后 `replaceProject` 调用 `ensure`）、`MW.Atelier`/`MW.Composer`/`MW.Perf`（切换工程时清理/等待）。
- `main.js` 依赖所有模块（按 HTML 顺序已加载）：`MW.Rules`、`MW.Stage`、`MW.Editor`、`MW.Timeline`、`MW.Panels`、`MW.Dialogs`、`MW.Timeline`、`MW.AVG`、`MW.Perf`、`MW.Composer`、`MW.Workbench`、`MW.Skin`、`MW.CommandZh`、`MW.Home`、`MW.Updater`、`MW.Atelier` 等。
- `editor.js`/`timeline.js`/`dialogs.js`/`panels.js` 依赖 `MW.S`、`MW.api`、`MW.*` 公共对象与事件；`dialogs.js` 还调用 `MW.EchoOrder`、`MW.Skin`、`MW.Preferences`、`MW.Updater`、`MW.AI`/`MW.api.mcp`、`MW.api.movie` 等。
- `avg-studio.js` 复用 `MW.S.doc/tl/segments`、`MW.selectLine`、`MW.Dialogs`、`MW.Stage` 等；`avg-tools.js` 走同一剧本事务；`studio-camera.js` 保存为注释。
- 浏览器：DOM、localStorage、fetch、AbortController、AudioContext（`main.js` 手势解锁）、Web Audio/MediaRecorder（导出录制在 `dialogs.js`）。

## 边界与不变量

1. **单一状态与事务**：所有文档改动必须经过 `core.js` 的 `MW.mark`/`mutateScript`/`setLineText`/`replaceLine` 等事务入口并触发 `compileNow`；`S.undo`/`S.redo` 快照与 `S._seq` 版本号用于保存竞态保护（`saveProject` 若请求落后于输入则不给新修改盖“已保存”）。禁止绕过事务直接改 `MW.S.doc`。
2. **脚本只读保护/预览隔离**：`MW.api` 的 `WRITE_API` 在 `S.ui.previewDoc` 时拒绝写接口；练习模式（`MW.Atelier.practicing`）拒绝切换/保存/写回；`MW.confirmReplace` 在切换工程前确认丢弃未保存内容；`MW.replaceProject` 校验加载前后原稿未变化（`owner===S.doc && raw===owner.rgl`），防止异步加载覆盖用户输入。
3. **时间轴与内核真值一致**：`timeline.js` 不自行推演时间；轨道/片段/事件来自 `S.tl`（`segments`/`stmts`/`cues`/`sequences`/`tracks`）；图层轴按 `MW.EchoOrder.effective/stagePhases` 与 `config.zorder`；拖动写回剧本用 `<at>`/`# mw-track:` 注释/原有排程参数，保持行号与可逆性；轨道停用（mute）保持时间不变（内核 `muted_track_marks_cues_but_keeps_time`）。
4. **撤销/重做与跨模式共享**：`MW.undo`/`redo` 恢复 `doc` 快照并重新编译；模式切换不清撤销栈；AVG/演出台/普通模式/时间轴的修改应在同一 `S.doc` 上反映；`MW.Perf.pending`/`MW.Composer.pending` 在切模式/切工程时等待或保护。
5. **弹窗输入守卫**：模态焦点陷阱（Tab 循环）、关闭恢复焦点、Esc 关闭、`?` 影响；原生确认/输入优先 `MW.native`（DOM，Tauri 下无浏览器标题）；不使用浏览器 `alert/confirm/prompt`；下载用 `MW.Dialogs.download`（Blob/anchor）。
6. **文件导入安全/边界**：`importEcho`/`importLog`/`importXlsx` 走服务端解析（`/api/import`）后提交事务；不把日志/文本里的“脚本/标签/效果”当代码执行（`importer.rs` 只提取文本）；`xlsx` base64 上传服务端解析；导入回声扩展注释自动还原（`restore_doc_script`）。
7. **导出 UI 不越权**：导出/录制/出片调用 `MW.api.exportDoc`/`MW.api.movie`/`MW.api.convertMP4`；导出弹窗不得在示例/练习/未保存状态下偷偷写文件；离线出片发起前要处理示例/练习/未保存守卫；录制为浏览器 MediaRecorder（固定快速录制能力）后服务端转 MP4，或走 `/api/movie` 出片。
8. **设置/偏好最小面**：`preferences.js` 只读写白名单本机键，不把用户选择的文件或本机其它设置交给后端；皮肤/明暗走 `MW.Skin`，不碰业务 JS；`gpu-mode.js` 只切 `html[data-gpu]` 合成，不改变工程/坐标/导出。
9. **键盘/输入安全**：输入态（textarea/input/contenteditable）放行原生撤销/重做/查找/方向键；快捷键表（Space 播放、←/→ 帧、Ctrl+S/E/K/Z、1/2/3/4 模式、F 专注等）在 `main.js` 统一分发；焦点在按钮/开关上时 Space/Enter 归控件自身；Tab 可达性补充（`.toggle` 等 div 控件 `a11yToggles`）；`native-chrome.js` 在 Tauri/桌面模式拦截刷新/DevTools/缩放/打印/拖文件导航，但让业务 `defaultPrevented` 让路。
10. **性能与重排**：`main.js` 用 `requestAnimationFrame` 合并 resize/timeline/AVG 镜像布局；`workbench.js` 拖动只更新几何样式不重建 DOM；`timeline.js` 长稿只渲染视窗附近标尺/片段；`stage-pro.js` 播放时不测量构图。
11. **可访问性/审计钩子**：`ui-audit.js` 仅在 `?audit=1` 运行，输出 JSON 到 `#auditOut`；`ui-gallery.js` 仅在 `?gallery=1`/`?shot=buttons` 运行；测试用 `?selftest=1` 在 `main.js` 里输出 `SELFTEST OK n/n` 到标题/`#selftest`。
12. **AVG 工作台约定**：章节界面统一称「剧本」，可列多剧本并在普通模式选中对应剧本时自动展开定位；卡片文本类型「源码」；原文中未知方括号 `[xxx,xxx]` 原样保留展示与编辑（仅命中图标字形的方括号才替换）；时长只显示「配音 x 秒」/「约 x 秒读完」不显示差值；卡片/块绑定真实剧本行；写操作走同一剧本事务；调试/校样只画临时画布；机位/站位等元数据存为可忽略注释，不破坏导出。

## 测试与验证

静态/源码级：

```bash
node --check frontend/js/main.js frontend/js/core.js frontend/js/editor.js frontend/js/timeline.js frontend/js/dialogs.js frontend/js/panels.js
for f in frontend/js/features/timeline/*.js frontend/js/features/dialogs/*.js frontend/js/features/editor/*.js frontend/js/features/avg-studio/*.js; do node --check "$f"; done
node tests/frontend/test_frontend_domain.mjs   # 纯领域回归（19 例）
node tools/test_insert_anchor.mjs     # 剧本插入锚点不跳到末尾
node tools/test_native_chrome.mjs     # native-chrome 桌面/浏览器/让路/拖文件
node tools/test_bubble_font.mjs       # 含 core/stage 源码断言
node tools/test_coordinate_contract.mjs
py -3 -B tools/contract_review.py
```

服务/浏览器级：

```bash
py -3 -B tools/ui_test.py --base http://127.0.0.1:8787 --json      # 20 项自检（含 bootstrap/timeline/editor/export 等）
py -3 -B tools/test_workspace_views.py                            # 需 MW_TEST_SERVER/FRONTEND
py -3 -B tools/test_free_workspace.py
py -3 -B tools/test_stage_coordinates.py
py -3 -B tools/test_stage_editing.py
py -3 -B tools/test_drag_gpu.py
py -3 -B tools/test_editor_enhancements.py
py -3 -B tools/test_editor_ux.py
py -3 -B tools/test_editor_fixes.py
py -3 -B tools/test_editor_round8.py
py -3 -B tools/test_editor_round9.py
py -3 -B tools/test_richtext_rules_ui.py
node tools/test_command_zh.mjs 8787
py -3 -B tools/script_roundtrip.py --port 8787
py -3 -B tools/ui_skin/ui_a11y.py --base http://127.0.0.1:8787
py -3 -B tools/ui_skin/ui_audit.py --base http://127.0.0.1:8787 --live --skin echo --theme dark
```

`tools/check.py --live` 会启动临时服务跑 `ui_test.py`、`test_command_zh.mjs`、`script_roundtrip.py` 与全皮肤 `ui_audit.py`/`ui_a11y.py`，是改壳/时间轴/弹窗后的首选回归。

## 扩展点

- **新增模态/设置项**：模态壳/命令面板在 `dialogs.js`，具体弹窗按主题改 `features/dialogs/`（导出落盘/录制→`export-io.js`、设置→`settings.js`、导入→`import-dialog.js`、文档编辑→`documents.js`、AI/MCP→`ai-mcp.js`、工程/引导/超级键→`project-extra.js`、问题/历史→`history-problems.js`）；使用 `MW.Dialogs.open` 统一帧/焦点/守卫，新增偏好键写入 `preferences.js` 白名单并加 `tools/ui_skin` 契约（如有）。新增弹窗模块时须在 `dialogs.js` 之前加载并登记模块地图。
- **新增快捷键**：在 `main.js` 的 `bindAll` keydown 分发中加，文档同步到 `crates/kernel/src/lib.rs` 的 `catalog().shortcuts` 与 `README`；注意输入态/按钮焦点/模式优先级。
- **新增时间轴轨道/交互**：按职责改 `features/timeline/` 对应模块（数据映射→`timeline-map.js`/`hierarchy.js`/`clip-render.js`，拖入→`timeline-drop.js`，写回→`clip-writeback.js`/`clip-split.js`/`track-state.js`，选中→`selection.js`，剪贴板→`clip-clipboard.js`，打标→`markers.js`，命令语法→`show-syntax.js`）；只有跨模块编排才改 `timeline.js`。若引入新注释格式，必须同步 `timeline.rs` 的 `read_editor_marks` 与测试。
- **新增编辑事务**：通过 `MW.mutateScript(fn, label, opts)` / `MW.mark` 包装；不要直接写 `S.doc.rgl`；需要异步保存/切换时遵循 `S._seq` 与 `replaceProject` 检查。
- **新增 AVG / 源码编辑器能力**：AVG 视图/事件/键盘/块操作改 `features/avg-studio/*`，控制器只保留状态 `A`、模型和装配；RGL 高亮/补全上下文/候选改 `features/editor/rgl-*.js`。两者都需在控制器之前加载并登记模块地图。
- **拆分 `core.js`**：已抽出 `frontend/js/infra/http.js`（HTTP 适配工厂，`MW.api` 复用）与 `frontend/js/shared/utils.js`（`MW.Shared` 纯工具）；`core.js` 仍保留 `MW.S`/`MW.api`/事件/文档事务/保存等核心入口与 `window.MW` 导出，后续可继续把工具/事件薄封装迁入 `shared/` 与 `infra/`，保持 `shared/utils.js`、`infra/http.js` 工厂兼容。
- **新增页面级测试参数**：在 `main.js` 的 `applyURL()`/`selftest()` 添加，供 `tools/ui_snapshot.py`/`ui_test.py`/`ui_preview.py` 使用，并补 `tools/README.md`/`docs/testing.md`。


## 第三十四轮 · 演出与独立编排

专业时间轴提供剧本和自由编排。首次建立自由编排复制当前剧本及行参数，之后分别维护。活动内容仍走 `MW.S.doc`。切换必须经过 `MW.EditWorkspace.switchTo`，避免混用撤销记录、选片和行引用。媒体、角色表、工程配置共享。

## 第四十三轮（2026-12-24）· 右键整句预览与字体度量联动

- `stage.js` 的 `resolveLineFrame`/`bubbleFullFrame` 修正 `effect='all'`：整句完成帧为 `start + eFrames`（`effectDelay` 仍叠加；`w2w`/`l2l` 才按字数/行数乘 `step`）；右键弹出的整句预览因此不会停在半句。
- `showLinePreview` 画布由 256×144 放大到 `512×288`；`frontend/css/core/layout/rgl-editor.css` 的 `.rgl-linepreview` 宽 `min(560px,92vw)`、min-width 320px、max-width 600px，`pre` max-height 96px，长台词可读且不占满屏。
- 预览中的气泡/文本使用与舞台相同的 `bubblePlan`、字体度量基线和换行；气泡/反射台坐标回归由 `tools/test_bubble_echo_parity.py` 覆盖。
- 剧本编辑器/时间轴/弹窗无其它行为变更；`frontend/index.html` 新增加载 `js/domain/font-metrics.js`、`js/domain/echo-text.js`（必须在 `core.js` 前），`frontend/movie.html` 同样加载且保持 `media-codec.js` 紧邻 `core.js`。

## 第四十四轮（2026-12-24）· 时间轴/弹窗/AVG/源码编辑器模块化

- **拆分结果**：`timeline.js` 3623→1908、`dialogs.js` 2845→1412、`rgl-editor.js` 1789→954、`avg-studio.js` 1771→1054；共新增 37 个 feature 模块（timeline 13、dialogs 8、editor 3、avg-studio 13），既有 `features/timeline/{library-drop,quick-jump,tool-rail,clip-editor}.js` 与 `features/editor/sound-chips.js` 保留。
- **加载顺序**：`index.html` 中时间轴模块 `library-drop` → `quick-jump` → `tool-rail` → `clip-editor` →（`video-library.js`）→ 13 个新模块 → `timeline.js`；弹窗模块 `export-io` → `field-clipboard` → `import-dialog` → `settings` → `documents` → `ai-mcp` → `project-extra` → `history-problems` → `dialogs.js`；AVG `code-views` → `help` → `playback` → `preview-view` → `tree-view` → `navigation` → `block-ops` → `actions` → `debug-view` → `debug-actions` → `keyboard` → `events` → `insert-menu` → `avg-studio.js`；RGL `rgl-highlight` → `rgl-context` → `rgl-completion` → `rgl-editor.js`。所有 feature 脚本必须在对应控制器之前。
- **契约与测试**：`tools/contract_review.py` 的 `_BUNDLES` 会把 4 个控制器分别与对应 feature 目录合并后做静态断言；`tools/check.py` 递归检查全部 JS 语法；逐模块职责、修改入口与测试对应见 [refactor-module-map.md](refactor-module-map.md)。
- **回归基线**：本机 JS 165 脚本语法通过、前端领域 19 passes、契约 148 项、`ui_test.py` 等浏览器回归通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。

## 第四十五轮（2026-12-24）· 素材库精简与容器时间轴/调整图层

- **素材库页签与渲染拆分**：`#libTabs` 顺序改为 当前图层使用预览（`layers`）/ 角色立绘（`cast`）/ 场景（`scene`）/ 音频素材（`audio`）/ 视频（`video`）/ 特效箱子（`style`）；各页签 HTML 全部迁到 `features/library/material-panels.js`，`panels.js` 保留 `MW.Panels`、点击/双击/拖拽/右键事件、`libPick` 与写回。删除「快速插入」、场景页「镜头与天气」分组、特效箱子里的对话框设计入口与音频重复二级标题；常驻演出特效（`persistEffects`）列表点击可插入当前句；`layers` 页显示当前帧场景图层使用预览并可点行跳转。
- **演出台精简**：移除舞台 HUD、提示条、角标与颗粒装饰（`.stage-hud`/`#stageHint`/`.stage-corner`/`.stage-grain`）；相关样式/断言若仍存在，以 `frontend/index.html` 与 `features/stage/stage-ui.js` 实际为准。
- **容器时间轴 AE 属性行**：`containers.js` 容器界面内置模板条（`data-cm="rackTplOpen:<id>"`，走 `useTemplate` 加载内置模板）；`composer.js` 图层行可展开，属性行由 `features/composer/timeline-props.js` 渲染，支持位置/缩放/旋转/不透明度、图层与已挂载效果数值参数、调整图层 6 参数；小时钟开启写入 `layer.extra.animTracks`（旧 `layer.keys` 自动换算），关闭删除轨道并冻结当前值；轨道求值见 `features/stage/scene-prop-tracks.js` 与 `scene-engine.js`。
- **加载顺序**：`index.html`：`features/library/library-files.js` → `features/library/material-panels.js` → `panels.js`；`features/composer/timeline-props.js` → `composer.js`；`features/stage/scene-prop-tracks.js` → `scene-engine.js`（`movie.html` 同步 `scene-prop-tracks.js`）。
- **回归**：`tools/test_round45_ui_ae.py`（已进云端 `editor` 组）覆盖素材库精简、演出特效插入、容器模板条、逐属性关键帧往返与调整图层；完整加载顺序与数据兼容见 [refactor-module-map.md](refactor-module-map.md) 第 7 节。


## 第四十六轮（2026-12-24）· Tab 补全弹窗固定尺寸与默认互动退场补全

- **固定弹窗规格**：`frontend/css/core/layout/rgl-editor.css` 对 `.rgl-popup:not(.rgl-ctx)` 固定 `width/height/min/max` 为 `min(360px, calc(100vw-16px))` × `min(360px, calc(100vh-16px))`；`.rgl-list` 内部纵向滚动（`flex:1;min-height:0;overflow-y:auto`），`.rgl-doc` 固定 `flex:0 0 104px;height:104px` 并内部滚动；示例文本 `white-space:normal;overflow-wrap:anywhere`。`rgl-editor.js` 的 `updatePopupDoc` 始终显示说明区（无说明也保留占位），`placePopup` 先清内联 `maxHeight` 测得固定高度再决定上下翻转。
- **默认互动退场指令**：`domain/command-docs.js` 增加 `interactive_exit_method_default` 说明；`command-zh.js` 显示为 `<设置:默认互动退场>:` 并映射 `fade/slide/slidefade/replace/default` 与互动参数 `exit=退场效果`；`rgl-completion.js` 的 `set` 菜单增加该设置项（光标落点 +2 在 `>:` 之后）、新增 `exit_met` 选项（滑出淡出（默认）/原地淡出/滑出/直接替换/跟随全局预设 + 自定义 `customExit`）与互动参数 `exit`；`rgl-context.js` 把 `<set:interactive_exit_method_default>:` 映射到 `exit_met`；`command-zh.js` 的互动下拉补 `exit` 值映射。
- **测试**：`tools/test_round46_ui_interactive.py::test_tab_popup_fixed` 连续切换命令检查弹窗宽高/说明区高度恒定，并走一遍 `<设置:默认互动退场>:<淡出=>` 补全与中英往返。

## 第四十七轮（2026-12-24）· 演出台编辑快捷键补充

- `composer.js::key` 在编辑页新增：空格短按播放（按住空格+左键或中键拖动平移舞台，松手不触发播放）、`P/S/R/T` 展开并滚动到 位置 X / 缩放 / 旋转 / 不透明度 属性行、`J` / `Shift+J` 在旧 `layer.keys` 与逐属性轨 `extra.animTracks` 关键帧时间并集上前后跳转，`K` 仍记录关键帧；输入框聚焦时全部让位文本编辑，避免与打字冲突。演出台内除输入框/文本域/下拉外禁用原生右键菜单（`contextmenu` 由 composer/containers 自定义菜单接管）。
