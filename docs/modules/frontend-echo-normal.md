# 模块：前端普通模式（frontend-echo-normal）

## 职责

复刻回声工坊的「普通模式」工作台（左侧项目卡/媒体库/角色配置/剧本文件，中间多页签，右侧画布 + 属性面板，底部变体条），所有编辑与专业/AVG/演出台共用同一份 `MW.S.doc.rgl` / `doc.media` / `doc.chars` 和撤销事务。

- 媒体库：19/20 类媒体的卡片网格、搜索/筛选/正则、新增/批量新增/复制/删除、排序/拖移、属性复制粘贴（Alt+V）、更名、正常/相对筛选。
- 视频媒体页（支持超级键 v2 参数与画面/自动取色；文字混合选项完整面板）：只列用户导入/自备的视频，服务端 `list_videos` 自动跳过 `成片/` 目录与 `成片-<任务号>`/`黑白蒙版-<任务号>` 导出产物；右键菜单支持插入为背景/整屏/画中画、复制路径、删除视频（确认后调用 `/api/perf/delete-video` 删磁盘文件并清理超级键记录）；底部导入/刷新/插入/复制按钮统一 `.variant` 实心样式与图标。
- 媒体定义文本的**前端直读/即时写入**：`parseMediaText`、`parseVal`/`ser`、`patchMediaText`、`makeMediaLine`、默认值表、浏览路径/上传（`/api/media/upload`）、素材探测/视频库。
- 角色配置：角色与差分卡片、`CharTable` 增删改（`setCharCell`、`Animation`/`Bubble` 绑定、`Voice`/`SpeechRate`/`PitchRate`、自定义列）、差分预览、角色精灵分层。
- 剧本页签：集切换、新建剧集（草稿）、`RGLEditor` 挂载（源码编辑、TAE 联想、右键菜单、诊断标红、行内预览）、行选中同步。
- 右侧画布：`Pos`/`FreePos`/`PosGrid`/`BezierCurve`/`Text`/`RichText`/`StrokeText`/`HPLabel`/`Bubble`/`Balloon`/`DynamicBubble`/`ChatWindow`/`Animation`/`Sprite`/`GroupedAnimation`/`BuiltInAnimation`/`Background`/`Audio`/`BGM` 的预览与属性编辑；IPW 交互点叠加；变体条切换具体类型。
- 回声工坊图层顺序预览：角色页按 `MW.EchoOrder` 的 `previewLayers` 决定 `Am1`/`Bb` 叠放。
- 与其它模式协作：写入统一走 `MW.mark`/`MW.mutateScript`/`MW.insertLine`/`MW.replaceLine`/`MW.compileNow`；模式切换保留选中行/时间帧；`?mode=normal`、`?shot=...` 供截图测试。

## 入口文件

| 文件 | 角色 |
|---|---|
| `frontend/js/echo-normal.js` | 普通模式控制器/入口（第四十四轮后约 2.8k 行；挂载 DOM、状态 `S`、事件、页签切换、画布/属性/IPW 主流程与 `window.MWEcho`/`MWEcho.debug`）。媒体/角色/属性/视频/剧集/对话框等具体逻辑委托 `features/echo-normal/*` 工厂 |
| `frontend/js/features/echo-normal/media-ops.js` | 已落地：媒体表命名/创建/CRUD/排序纯操作（`MW.Features.EchoNormal.createMediaOps(ctx)`），由控制器注入 `MW/S/TYPE_META/codec/回调` |
| `frontend/js/features/echo-normal/char-ops.js` | 已落地：角色表 TSV 行查找/编辑/增删（`createCharOps(ctx)`），状态与 `charsRows` 注入 |
| `frontend/js/features/echo-normal/ipw-geometry.js` | 已落地：IPW 交互点几何/命中/补丁数学（`createIPW(ctx)`），无 DOM 变更 |
| `frontend/js/features/echo-normal/props-form.js` | 第四十四轮新增：属性面板表单控件（行/下拉/路径/颜色/数值/位置）、文字混合选项编辑器、差分属性面板与内联值编辑（`createPropsForm(ctx)`） |
| `frontend/js/features/echo-normal/char-page.js` | 第四十四轮新增：角色页模型与差分卡片——角色分组/行查找、立绘与 Animation 解析、差分多选/复制/粘贴/删除/排序/右键菜单、角色/差分更名与音源选择弹窗（`createCharPage(ctx)`） |
| `frontend/js/features/echo-normal/media-tools.js` | 第四十四轮新增：媒体库批量新增、外部文件拖放导入、元素复制/粘贴、媒体更名广播、属性复制/粘贴与属性对话框 DOM 绑定（`createMediaTools(ctx)`） |
| `frontend/js/features/echo-normal/video-page.js` | 第四十四轮新增：视频媒体页——视频库列表/搜索/卡片、预览画布、播放参数与超级键面板、取色/应用、更名/删除、底部按钮与键盘处理（`createVideoPage(ctx)`） |
| `frontend/js/features/echo-normal/episodes.js` | 第四十四轮新增：剧本文件（剧集）页——激活剧本页签、新建剧集草稿、剧集右键菜单、排序/删除与切集打开（`createEpisodes(ctx)`） |
| `frontend/js/features/echo-normal/dialogs-io.js` | 第四十四轮新增：普通模式弹窗与 IO——工程设置、媒体/剧本导出菜单、原生文件/路径选择、素材缺失检测与重定位对话框（`createDialogsIO(ctx)`） |
| `frontend/js/domain/media-codec.js` | 纯领域：回声媒体定义文本解析/序列化（`MW.MediaCodec = {MEDIA_DEFAULTS, splitTop, parseVal, mediaArgs, splitArgs, parseMediaText, groupMedia, ser, argRange, patchMediaText}`） |
| `frontend/js/domain/canvas-fit.js` | 纯领域：媒体预览适配画布（contain/居中、旧 height/anchor 模式；`MW.CanvasFit`） |
| `frontend/js/rgl-editor.js` | 普通模式剧本页源码编辑器与 TAE 联想/右键菜单/诊断/行内预览（`MW.RGLEditor`） |
| `frontend/js/char-stage.js` | 角色表情管理与语义站位（`MW.PosState`、`MW.CharStage`；注释 `# mw-pos:` 行） |
| `frontend/js/diff-batch.js` | 角色总表/单角色批改弹窗（共用事务，`diff-batch`） |
| `frontend/js/voices.js` | 内置音源库（283 条，`MW.voiceLib`）；供音源选择弹窗 `openVoiceChooser` 使用（配音台 UI 已移除，服务端/MCP 配音能力保留） |
| `frontend/js/casting.js` | 容器素材操作（换角只调图片容器内偏移，不改轨道） |
| `frontend/js/global-search.js` | 全局搜索（Ctrl/⌘+K）跨模式定位真实剧本行 |

## 依赖

- 全局：`window.MW`（`MW.S`、`MW.api`、`MW.$/$$/esc/clamp`、`MW.toast`、`MW.native`、`MW.on/emit`）。
- 共享领域/规则：`MW.EchoOrder`（层序/槽位）、`MW.Rules`/`MW.Coordinates`（坐标/富文本样式，经 WASM）、`MW.Stage`（画布/缩略图/文本测量/字体加载/命中）、`MW.MediaCodec`、`MW.CanvasFit`、`MW.Features.EchoNormal.*`。
- 编辑器与其他 UI：`MW.RGLEditor`、`MW.Editor`、`MW.Dialogs`、`MW.Panels`、`MW.Timeline`、`MW.StagePro`、`MW.Atelier`（练习隔离）、`MW.CommandZh`（中文指令视图）。
- 服务端 API（`MW.api`）：`/api/bootstrap`、`/api/compile`、`/api/media`、`/api/media/upload`、`/api/media/check`、`/api/media/scan`、`/api/media/relink`、`/api/rename`、`/api/snippets`、`/api/import`、`/api/asset`、`/api/asset/frames`、`/api/audio/*`、`/api/perf/*` 等。
- DOM：`#echoNormal` 及其内部结构（`echo-normal.css`/`core/layout/echo-normal.css`）。

## 边界与不变量

1. **不绕过文档事务**：所有修改 `doc.media`/`doc.chars`/`doc.rgl` 的操作必须经 `MW.mark`/`mutateScript`/`setLineText`/`replaceLine`/`compileNow` 或本模块内对应 commit 回调，保证撤销/重做、脏标记、自动保存、跨模式同步；禁止直接改 `MW.S.doc` 后不编译。
2. **剧本是唯一事实来源**：媒体/角色页的更改最终落回 `doc.media`/`doc.chars` 文本，再经 `/api/compile` 编译；预览不走独立数据源。角色表的 `SpeechRate` 在回声来源工程中不作字数速度（`MW.echoCast`/`timingInput`，`core.js` 注释）。
3. **媒体定义格式兼容**：`parseMediaText`/`ser`/`patchMediaText` 保留参数写入顺序与引号/字面量类型，不整体重排媒体表；`MediaCodec` 与内核 `media.rs` 解析结果需一致（`tools/parity` 对拍与 `test_headless.py`）。
4. **图层顺序/槽位**：角色页预览按 `EchoOrder.previewLayers(doc)` 叠放 `Am1`/`Bb`；舞台/缩略图按 `EchoOrder.stagePhases`；不得在普通模式另定义一套层序。
5. **坐标预览**：媒体预览画布/拖动定位使用逻辑 1920×1080 与 `MW.Coordinates`/`FrameLayout` 换算，DPR/显示尺寸不写回媒体参数；IPW 叠加使用 `EchoOrder`/`FrameLayout` 规则（`ipw-geometry.js` 只算几何，不直接改 DOM）。
6. **角色表/差分操作守恒**：`CharTable` 物理行/列（含自定义列、空行）不得丢失；新增/删除差分、绑定立绘/气泡、`Voice` 格式与内核 `media.rs` 解析一致；批改（`diff-batch.js`）行号只对打开时快照有效，冲突/版本变化要重新读取。
7. **更名走服务端**：媒体/角色/差分/目标更名调用 `/api/rename`（`boardcast.rs`），不在前端做全局字符串替换；返回计数与三段文本后再提交事务。
8. **练习/示例隔离**：`MW.Atelier.practicing` 或 `MW.S.ui.previewDoc` 下禁止写入/保存/导出（`core.js` `WRITE_API` 与各入口守卫）；普通模式加载/切换工程需经 `MW.confirmReplace`/`MW.replaceProject`。
9. **模式切换**：`echo-normal.js` 只在 `MW.S.mode === 'normal'` 或相应 DOM 可见时渲染/响应；`MW._normEditor` 随重建销毁，避免监听器泄漏；`window.MWEcho` 是测试/工具依赖的公开调试面（`debug` 方法）。
10. **文件选择/浏览**：浏览器下用 `<input type=file>`/`webkitdirectory` 或服务端 `/api/dialog/pick`（Tauri/PowerShell）；本地路径仅经本地素材通道读取，不假装拥有任意文件系统权限。
11. **视频删除属于写操作**：`/api/perf/delete-video` 必须走 `MW.api.videoDelete`（已纳入 `WRITE_API` 练习/示例隔离与同源检查），仅允许删除 `@video/` 素材库视频或当前工程根内的 `@/` 视频；删除后同步清理 `video_meta.json`，不自动改写引用它的剧本行（确认框已提示）。

## 测试与验证

静态/无头：

```bash
# check.py 已递归扫描 frontend/js 并运行纯领域回归；以下为可独立运行的命令
node tests/frontend/test_frontend_domain.mjs   # 19 个纯领域用例：Shared/MediaCodec/CanvasFit/StageDomain/FontMetrics/EchoText 等
node --check frontend/js/echo-normal.js
for f in frontend/js/features/echo-normal/*.js; do node --check "$f"; done

node tools/test_bubble_font.mjs          # 常驻气泡位置/媒体预览字体（源码级断言）
node tools/test_insert_anchor.mjs        # 剧本插入锚点
py -3 -B tools/contract_review.py        # 内核真值↔前端消费点
```

真实浏览器/服务（需先起服务或设置环境变量）：

```bash
py -3 -B tools/ui_test.py --base http://127.0.0.1:8787                  # 前端 20 项自检（含普通模式）
node tools/test_chat_window.mjs                                         # 聊天窗真实画布（本机 Edge）
py -3 -B tools/test_editor_enhancements.py                             # 需 MW_TEST_SERVER/FRONTEND
py -3 -B tools/test_echo_layer_order.py                                # 图层顺序/槽位（普通模式预览）
py -3 -B tools/test_richtext_rules_ui.py                               # 富文本/描边/对齐
py -3 -B tools/test_free_workspace.py                                  # 自由工作区（需 MW_TEST_SERVER/FRONTEND）
py -3 -B tools/ui_snapshot.py --only normal --base http://127.0.0.1:8787
py -3 -B tools/ui_preview.py --base http://127.0.0.1:8787 --only normal-char,normal-script
```

本机/授权环境可跑回声对拍（依赖 `回声工坊源码参考/` 与 `tools/parity` 依赖）：

```bash
py -3 -B tools/parity/compare.py --base http://127.0.0.1:8787 --golden tools/parity/golden.json
py -3 -B tools/script_roundtrip.py --port 8787
node tools/test_command_zh.mjs 8787
```

## 扩展点

- **新增媒体类型/参数**：内核 `media.rs`/`media.rs` 默认值与 `RE_mediadef` 白名单 → `frontend/js/domain/media-codec.js` 的 `MEDIA_DEFAULTS`/`TYPE_META`/`EDITORS`/`VARIANTS`/`NEW_BUTTONS` → 属性编辑器分支/HTML → `echo-normal.css`；补 `tools/parity` 用例与无头测试。
- **新增普通模式子功能**：优先在 `frontend/js/features/echo-normal/` 新建 `createXxx(ctx)` 模块，保持低耦合，由 `echo-normal.js` 注入状态与回调；在 `index.html` 中 **`echo-normal.js` 之前** 引入，并同步更新 [refactor-module-map.md](refactor-module-map.md)、`docs/FILE_MAP.md` 与维护手册，否则不允许合入。现有模块的修改入口：属性表单改 `props-form.js`、角色页/差分改 `char-page.js`、媒体导入/更名/属性改 `media-tools.js`、视频页改 `video-page.js`、剧集页改 `episodes.js`、设置/导出/重定位弹窗改 `dialogs-io.js`。
- **新增媒体页签/变体条**：调整 `EDITORS`/`VARIANTS`、`centerHTML`/`mediaBody`/`rightHTML`、`mediaArgs/ser/patchMediaText`；同步 CSS 分层文件（structure 与 components/tokens 分开）。
- **新增角色属性/批改列**：更新 `char-ops.js`/`echo-normal.js` 的 `setCharCell`/`charField`、`diff-batch.js`、`crates/server/src/characters.rs` 的可编辑列与校验、内核角色表解析。
- **新增对话框**：通过 `MW.native` / `MW.Dialogs` 统一入口，保持焦点陷阱/键盘关闭/练习守卫；避免直接 `alert/confirm/prompt`（Tauri 下体验差）。
- **回归保护**：改动普通模式后至少跑 `ui_test.py --base ...`、`test_echo_layer_order.py`（如涉及层序/槽位）、`contract_review.py`；涉及媒体文本解析时跑 `test_headless.py` 与（授权环境）`compare.py`。

## 第四十三轮（2026-12-24）· 媒体预览与 IPW 对齐

- `frontend/js/domain/font-metrics.js`、`frontend/js/domain/echo-text.js` 已在 `frontend/index.html` 中放在 `core.js` 之前，普通模式预览与舞台共用同一字体度量/换行实现。
- **`positioned(obj)`** 现在返回 `args` 中同步的 `pos`/`mt_pos`/`scale`/`ht_pos`（Balloon 为头部映射数组，其他有头气泡为 `[headerX,headerY]` 或 null），`bubbleTestTextHTML(obj,{geom,headerPos})` 用外部传入几何/头部位置绘制测试文本层；新增 `bubbleSampleLines(geom)` 生成样本文本。
- **气泡预览**：有图片时 `echo-normal.js` 从 `MW.Stage.compositeTools.getImage(path)` 取自然尺寸；普通贴图按 `sw=max(1,trunc(iw*sc))`、`sh=max(1,trunc(ih*sc))` 设置 wrapper 与图片的绝对像素宽高，并依赖 `.cv-bubble-preview { overflow:hidden }` 裁剪超界文字；尺寸未知时加 `cv-unclipped`。DynamicBubble 在 `geom.isDynamic && geom.mtEnd && iw && ih` 时用 `MW.Stage.dynamicSample(geom,bubbleSampleLines(geom),iw,ih)` 生成布局，输出 `.cv-bubble-preview.cv-bubble-dyn`（宽高 = `lay.W/H`），内含 `canvas.cv-dyn-bg`（`data-dyn-bg`/`data-dyn-lay`）与带 `headerPos` 的文本层；`bindCanvas` 用 `MW.Stage.paintDynamicSample(cv,rec.img,lay)` 画九宫底图。透明/无图气泡仍为 1920×1080 测试文本层。
- **IPW 几何**：`frontend/js/features/echo-normal/ipw-geometry.js` 对 `geom.w/h>0` 的原生气泡直接用几何的缩放后尺寸作为原生尺寸，不再二次按图片/scale 估算；DynamicBubble 省略重复蓝色 `b0` 锚点，仅保留洋红 `m0`。
- **CSS**：`frontend/css/core/layout/echo-normal.css` 新增 `.cv-unclipped`、`.cv-bubble-empty` 与 `.cv-bubble-preview > canvas.cv-dyn-bg` 绝对定位规则。
- **测试**：`tools/test_bubble_echo_parity.py` 的媒体预览/贴图裁剪/DynamicBubble 预览断言；`tools/test_echo_scale_and_ipw.py`、`tools/test_echo_layer_order.py` 仍通过。

## 第四十四轮（2026-12-24）· 普通模式控制器拆分

- `frontend/js/echo-normal.js` 从 5476 行降到 2824 行；新增 `props-form.js`、`char-page.js`、`media-tools.js`、`video-page.js`、`episodes.js`、`dialogs-io.js` 6 个 feature 模块，既有 `media-ops.js`、`char-ops.js`、`ipw-geometry.js` 保留。所有模块仍是 IIFE 工厂，控制器注入 `MW/S/esc/render/commit` 等依赖，不直接互相引用。
- 加载顺序：域模块 `media-codec.js` → `echo-labels.js` → `canvas-fit.js` → `ipw-geometry.js` → `media-ops.js` → `char-ops.js`（中间有 `spine-studio.js`）→ `props-form.js` → `char-page.js` → `media-tools.js` → `video-page.js` → `episodes.js` → `dialogs-io.js` → `echo-normal.js`；全部必须在控制器之前。
- 修改入口与对应测试见 [refactor-module-map.md](refactor-module-map.md)「echo-normal.js → features/echo-normal/」表。`tools/contract_review.py` 的 `_BUNDLES` 已把 `echo-normal.js` 与该目录合并读取。
- 回归基线：JS 165 个脚本语法通过；`node tests/frontend/test_frontend_domain.mjs` 19 passes；`tools/contract_review.py` 148 项；本机与云端 `ui_test.py`、`test_echo_layer_order.py`、`test_echo_scale_and_ipw.py`、`test_bubble_echo_parity.py`、`test_free_workspace.py` 等通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。


## 第四十六轮（2026-12-24）· 立绘互动微调字段

- `features/echo-normal/props-form.js` 抽 `interactiveRows(a)`，在 Animation / Sprite 属性面板追加「互动定位微调」组：`水平偏移 X`（`interactive_dx`，步进 10）、`垂直偏移 Y`（`interactive_dy`，步进 10）、`缩放倍率`（`interactive_scale`，步进 0.05，默认显示 1）。字段写入媒体定义文本（`patchMedia`）即持久化并触发编译/重绘；`echo-normal.js::stepValue` 对 `interactive_scale` 缺省按 1 起算并限制下限 0.02，`applyInlineValue` 同步下限保护。
- 语义：仅在互动模式生效；normal 立绘/剧本显式摆放位置不变，实际读取与归一化在 `features/stage/portrait-normalize.js`。
