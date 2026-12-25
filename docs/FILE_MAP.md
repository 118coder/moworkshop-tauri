# 摸工坊 · 文件维护地图（FILE_MAP）

> 本文件回答「某个文件在哪一层、做什么、依赖谁、改它要注意什么」。逐文件维护，改动/新增/移动源码后请同步更新对应行。
>
> **口径与排除**：覆盖仓库中的应用源码、配置、测试、工具脚本与文档；排除以下非源码/生成/私有内容：`bin/`、`.build-tmp/`、`.git/`、`.ui-*-profile/`、`target/`、`node_modules/`、`交接文档/`、`内部测试/`、`references/`、`UI参考用-禁止删除/`、`回声工坊源码参考/`、`对话演出插件参考/`、`皮肤归档/`、`examples/`、`frontend/assets/`（图片/音频/字体/`moworkshop-rules.wasm` 产物；WASM 由 `tools/build_rules.py` 生成）、`tools/parity/cases/`、`tools/parity/golden/`、`tools/parity/echo_snapshot/`（参考快照与基准数据）、`src-tauri/icons/`（图标二进制）、`tools/__pycache__/`。`frontend/skins/echo/fonts/SourceHanSansCN-Regular.otf` 为二进制字体，仅在皮肤章节说明。
>
> **统计（2026-12-24 第四十四轮复核）**：扫描范围内共 **610** 个源码/配置/测试/脚本/文档/维护技能文件（含本文件与 `skills/` 维护技能包；不含 1 个皮肤字体二进制 `frontend/skins/echo/fonts/SourceHanSansCN-Regular.otf`、`frontend/assets/` 产物、`shots/`、`qa-report/` 等生成物）；分组计数见文末「统计」。第 43 轮历史增量见文末「2026-12-24 补充与复核」，第 44 轮大型模块化重构见文末「第四十四轮模块化重构（2026-12-24）」，第 45 轮新增 3 个前端 feature 模块与统计增量见文末「第四十五轮 UI/交互重构（2026-12-24）」（旧 610 为第 44 轮口径，本轮未重算全部既有分组）。
>
> 列说明：**层/类别** = 入口/控制器（entry/controller）、功能（feature）、领域（domain）、基础设施（infra）、共享（shared）、测试（test）、配置/构建（config）、脚本（script）、文档（docs）、数据（data）；**关键依赖** 只列主要模块/对象；**备注** 记已知耦合、限制或 TODO。

## 本轮新增模块最终位置（已落地）

以下两路重构的目标目录与**最终文件清单**（全部已落地并集成，旧入口路径保留）。

| 目录 | 职责 | 最终文件 | 状态/备注 |
|---|---|---|---|
| `crates/kernel/src/domain/` | 纯领域规则（不依赖 serde/HTTP/渲染设施），旧模块重导出保持路径兼容 | `mod.rs`、`layers.rs` | **已落地 2 个文件**；`layers.rs` 由 `model.rs` `pub use` 重导出，旧公共路径保持；第 44 轮未改动 |
| `crates/kernel/src/features/export/` | 导出功能子模块（RGL/回声安全/字幕/JSON/媒体探测/PR XML/测试） | `common.rs`、`script.rs`、`subtitle.rs`、`json.rs`、`media_probe.rs`、`pr_clip.rs`、`pr_geom.rs`、`pr_timeline.rs`、`pr.rs`、`tests.rs` | **第 44 轮落地 10 个文件**；由 58 行 `export.rs` 门面通过 `#[path]` 挂载；公共 API 与测试路径保持 |
| `crates/kernel/src/features/interactive/` | 互动演出状态机子模块（配置/指令/座位/发言/状态/切换/测试） | `config.rs`、`directive.rs`、`seats.rs`、`turn.rs`、`state.rs`、`switch.rs`、`tests.rs` | **第 44 轮落地 7 个文件**；由 88 行 `interactive.rs` 门面挂载；公共路径 `crate::interactive::*` 保持 |
| `crates/kernel/src/features/timeline/` | 时间轴功能子模块（排期、放置、气泡、效果、调度、对白、参数、标签、音频、后处理、预览、测试） | `plan.rs`、`place.rs`、`bubbles.rs`、`effects.rs`、`dispatch.rs`、`dialog.rs`、`params.rs`、`labels.rs`、`audio.rs`、`post.rs`、`preview.rs`、`tests.rs` | **已落地 12 个文件**；第 44 轮新增 `params/labels/audio/post` 并保留 `preview/tests`；由 `timeline.rs` 通过 `#[path = "features/timeline/xxx.rs"]` 挂载；`timeline.rs` 1683→615 行；`sequence.rs` 仍通过 `#[path = "sequence.rs"]` 挂载 |
| `crates/kernel/src/features/rgpj/` | `.rgpj` 导入/导出/结构/剧集/路径/测试子模块 | `values.rs`、`line.rs`、`import.rs`、`structs.rs`、`export.rs`、`episodes.rs`、`paths.rs`、`tests.rs` | **第 44 轮落地 8 个文件**；由 181 行 `rgpj.rs` 门面挂载；只读/写回边界与公共 API 保持 |
| `crates/kernel/src/features/boardcast/` | 更名广播子模块（媒体/角色/剧本/音频/节奏音/规范化/校验/测试） | `media.rs`、`chars.rs`、`rgl.rs`、`audio.rs`、`beat.rs`、`normalize.rs`、`validate.rs`、`tests.rs` | **第 44 轮落地 8 个文件**；由 230 行 `boardcast.rs` 门面挂载；计数口径与 Python 对齐 |
| `crates/kernel/src/features/echo_log/` | 回声日志逐字段解析/还原子模块（类型/正则/字段/段落/行/导出/路径/测试） | `types.rs`、`regexes.rs`、`fields.rs`、`sections.rs`、`line.rs`、`export.rs`、`paths.rs`、`tests.rs` | **第 44 轮落地 8 个文件**；由 47 行 `echo_log.rs` 门面挂载；公共 API 保持 |
| `crates/kernel/src/features/syntax/` | `.rgl` 语法解析子模块（修饰符/对白/位置/行头/单行/入口/测试） | `modifiers.rs`、`dialogue.rs`、`pos.rs`、`header.rs`、`line.rs`、`entry.rs`、`tests.rs` | **第 44 轮落地 7 个文件**；由 50 行 `syntax.rs` 门面挂载；公共 API 保持 |
| `crates/kernel/src/features/snippets/` | TAE 文本联想子模块（上下文类型/正则/判定/菜单） | `kind.rs`、`patterns.rs`、`context.rs`、`menus.rs` | **第 44 轮落地 4 个文件**；由 40 行 `snippets.rs` 门面挂载；公共 API 保持 |
| `crates/kernel/src/features/importer/` | 聊天记录/对白稿导入子模块（格式/清洗/解析/生成/测试） | `format.rs`、`clean.rs`、`parse.rs`、`render.rs`、`tests.rs` | **第 44 轮落地 5 个文件**；由 25 行 `importer.rs` 门面挂载；公共 API 保持 |
| `crates/kernel/src/features/perf/` | 演出目录功能子模块（效果目录/解析/生成/应用/内置预设模板/统一动作语法/测试） | `catalog.rs`、`catalog_build.rs` + `catalog_build/`（13 个数据模块）、`builtin_items.rs`、`parse.rs`、`mark.rs`、`render.rs`、`apply.rs` + `apply/`（3 个）、`apply_fx.rs`、`apply_camera.rs`、`show.rs` + `show/`（4 个）、`tests.rs`（共 31 个文件） | **已落地 31 个文件**；第 44 轮拆分 `catalog_build/`(13)、`show/`(4)、`apply/`(3)；由 54 行 `perf.rs` 门面通过 `#[path = "features/perf/xxx.rs"]` 挂载（原 4303 行）；`builtin_items.rs` 内置预设/模板静态 JSON，公共 API 与 `perf::tests` 路径不变 |
| `crates/server/src/`（顶层新增） | 工程存档/打开/素材服务/HTTP 传输/演出支持/视频列表/规则式助手 | `project_store.rs`、`project_open.rs`、`asset_serve.rs`、`http_transport.rs`、`perf_support.rs`、`video_list.rs`、`assistant_ops.rs` | **第 44 轮新增 7 个顶层模块**；`lib.rs` 3452→1046 行；路由实现仍由 `infra/http/*` 承接 |
| `crates/server/src/infra/` | 服务端基础设施适配（HTTP 路由组拆分等） | `mod.rs`、`http/mod.rs`、`http/get.rs`、`http/routes_core.rs`、`http/routes_workshop.rs`、`http/routes_perf.rs` | **已落地 6 个文件**；`lib.rs` 由约 2.75k 行降到约 1.6k 行，只保留启动/分发与共享工具，`route_get`/`route_post` 委托路由组 `owns`/`handle`；`routes_*` 依赖 `super::super::super::*` 的 `pub(crate)` 辅助 |
| `frontend/js/shared/` | 最小共享层：无框架纯工具/协议 | `utils.js`（`MW.Shared`） | **已落地 1 个文件**；必须最先加载（`index.html`/`movie.html` 首脚本）；测于 `tests/frontend/test_frontend_domain.mjs` |
| `frontend/js/infra/` | 浏览器基础设施适配（HTTP/WASM/存储/原生桥接） | `http.js`（`MW.Infra.createHttp`） | **已落地 1 个文件**；`core.js` 的 `MW.api` 复用；写保护 guard 由控制器注入 |
| `frontend/js/domain/` | 前端纯领域规则/编解码/数学（不依赖 DOM/状态） | `media-codec.js`、`stage-math.js`、`canvas-fit.js`、`font-metrics.js`、`echo-text.js`、`sound-syntax.js`、`sound-magic.js`、`show-syntax.js`、`system-panels.js`、`commands.js`、`command-docs.js`、`command-languages.js`、`echo-labels.js`（共 13 个） | **已落地 13 个文件（第 44 轮未改动）**；`font-metrics.js`=`MW.FontMetrics`、`echo-text.js`=`MW.EchoText`，均于 `index.html`/`movie.html` 中先于 `core.js` 加载；有 `tests/frontend/test_frontend_domain.mjs` 用例 |
| `frontend/js/features/echo-normal/` | 普通模式功能模块（控制器 `echo-normal.js` 保留入口） | 既有 3：`ipw-geometry.js`、`media-ops.js`、`char-ops.js`；第 44 轮 6：`props-form.js`、`char-page.js`、`media-tools.js`、`video-page.js`、`episodes.js`、`dialogs-io.js` | **已落地 9 个文件**；工厂函数注入 `MW/S/回调`，挂 `MW.Features.EchoNormal.*`，由 `echo-normal.js` 调用；`index.html` 已按依赖顺序在 `echo-normal.js` 前加载；控制器 5476→2824 行 |
| `frontend/js/features/stage/` | 舞台功能模块（控制器 `stage.js` 保留入口） | 既有 4：`background-painters.js`、`bubble-geometry.js`、`gif-frames.js`、`interactive-preview.js`；第 44 轮 17：`stage-assets.js`、`stage-background.js`、`video-frames.js`、`video-keying.js`、`video-playback.js`、`post-fx.js`、`scene-effects.js`、`sprite-renderer.js`、`scene-overlays.js`、`bubble-chat.js`、`bubble-dynamic.js`、`bubble-hp.js`、`bubble-samples.js`、`stage-interaction.js`、`stage-ui.js`、`stage-sound-magic.js`、`stage-sound-tts.js` | **已落地 21 个文件**；挂 `MW.Features.Stage.*`，由 `stage.js` 调用；`index.html`/`movie.html` 均在 `stage.js` 前加载；控制器 5049→2558 行 |
| `frontend/js/features/timeline/` | 时间轴功能模块（控制器 `timeline.js` 保留入口） | 既有 4：`library-drop.js`、`clip-editor.js`、`quick-jump.js`、`tool-rail.js`；第 44 轮 13：`markers.js`、`layer-mode.js`、`track-state.js`、`hierarchy.js`、`show-syntax.js`、`timeline-map.js`、`clip-render.js`、`clip-replace.js`、`selection.js`、`clip-writeback.js`、`clip-split.js`、`timeline-drop.js`、`clip-clipboard.js` | **已落地 17 个文件**；挂 `MW.Features.Timeline.*`，由 `timeline.js` 调用；`index.html` 在 `timeline.js` 前加载；控制器 3623→1907 行 |
| `frontend/js/features/dialogs/` | 全局弹窗功能模块（控制器 `dialogs.js` 保留入口） | `export-io.js`、`field-clipboard.js`、`import-dialog.js`、`settings.js`、`documents.js`、`ai-mcp.js`、`project-extra.js`、`history-problems.js` | **第 44 轮落地 8 个文件**；挂 `MW.Features.Dialogs.*`，由 `dialogs.js` 调用；`index.html` 在 `dialogs.js` 前加载；控制器 2845→1412 行 |
| `frontend/js/features/editor/` | 源码编辑器功能模块（控制器 `rgl-editor.js` 保留入口） | 既有 `sound-chips.js`；第 44 轮 3：`rgl-highlight.js`、`rgl-context.js`、`rgl-completion.js` | **已落地 4 个文件**；挂 `MW.Features.Editor.*`，由 `rgl-editor.js` 调用；`index.html` 在 `rgl-editor.js` 前加载；控制器 1789→953 行 |
| `frontend/js/features/avg-studio/` | AVG 工作台功能模块（控制器 `avg-studio.js` 保留入口） | `code-views.js`、`help.js`、`insert-menu.js`、`playback.js`、`preview-view.js`、`tree-view.js`、`navigation.js`、`block-ops.js`、`actions.js`、`debug-view.js`、`debug-actions.js`、`keyboard.js`、`events.js`（共 13 个） | **第 44 轮落地 13 个文件**；挂 `MW.Features.AvgStudio.*`，由 `avg-studio.js` 调用；`index.html` 在 `avg-studio.js` 前加载；控制器 1771→1054 行 |
| `frontend/js/features/perf/` | 演出台功能模块（控制器 `perf-stage.js` 保留入口） | 既有 2：`preset-container.js`、`restore-at-end.js`；第 44 轮 7：`trial-helpers.js`、`library-view.js`、`preview-view.js`、`mini-timeline.js`、`preset-store.js`、`param-panel.js`、`quickbar.js` | **已落地 9 个文件**；挂 `MW.Features.Perf.*`，由 `perf-stage.js` 调用；`index.html` 在 `perf-stage.js` 前加载；控制器 1500→897 行 |
| `tests/frontend/` | 前端纯领域测试（新增） | `test_frontend_domain.mjs` | **已落地 1 个文件**（19 个纯领域用例，含 font-metrics / echo-text）；被 `tools/check.py` 与 `.github/workflows/codex-windows.yml`（语义契约/图层顺序前）运行；已加入 `tools/cloud_branch.py` 云构建上传清单 |

> 说明：上表文件同时会出现在后面的完整分组表中（便于按目录查找）；若后续新增/改名文件，请同步「最终文件」列与对应分组行。需求中提到的 `frontend/js/features/...` 与 `crates/kernel/src/{domain,features/timeline}/` 是目标位置，**不是**额外的新技术栈；所有模块仍是原生 JS + Rust。旧入口路径（`timeline.rs`、`model.rs`、`server/lib.rs`、`echo-normal.js`、`stage.js`、`core.js` 等）全部保留。

## 一、Rust 核心：`crates/kernel/src/`

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `crates/kernel/src/lib.rs` | 入口/门面（shared） | 导出 kernel 公共模块；`Build { project, timeline, diagnostics }`、`build(doc)`、`summary(build)`、`catalog()` | 全部 kernel 模块、serde_json | 内核公共路径契约；`catalog` 给前端下拉/效果/快捷键静态目录 |
| `crates/kernel/src/model.rs` | domain | 数据模型：`ProjectDoc`/`Project`/`Config`/`Overrides`/`MediaObject`/`CharacterTable`/`Statement`/`Timeline`（含 `audio`）/`Segment`（含 `am_transition`/`bb_transition`/`placement_am`/`placement_bb`/`am_cross`/`bb_cross`/`audio`）/`Scene`/`PlacementTransition`/`CrossTransition`/`AudioEvent` 等；重导出 `domain::layers` | serde、serde_json（preserve_order）、domain/layers | 剧本是唯一事实来源；两套媒体类型名单勿混用；zorder 归一；新字段 serde default 兼容旧 JSON；`model.rs` 参与共享规则 revision |
| `crates/kernel/src/error.rs` | shared | 统一诊断/错误：`EfError {code,message,line,hint}`、`Diagnostics {errors,warnings}`、`EfResult` | serde、std::fmt | 带行号供前端标红；不要用 panic 代替可恢复错误 |
| `crates/kernel/src/domain/mod.rs` | domain | 领域层模块声明（已落地） | std | 新增领域文件在此声明 |
| `crates/kernel/src/domain/layers.rs` | domain | 纯图层规则：`ECHO_DEFAULT_ZORDER`、槽位上限（10/8/8）、槽位解析、`normalize_zorder`、`effective_zorder` | std | **本轮新增**；不依赖 serde；由 `model.rs` 重导出；前端 `EchoOrder`/XML 导出共用语义 |
| `crates/kernel/src/syntax.rs` | domain（语法解析门面） | `.rgl` 语法解析：对话/命令/方法/音效/位置表达式/语法糖展开；角色数上限校验 | model、error、regex、features/syntax/* | 门面 50 行（原 883 行）；实现拆到 `features/syntax/` 7 个模块；8 个单测；一行最多 10 角色（超出报 `E_CHAR_MAX`）；语法糖 `@say/@bg/@wait/@bgm` |
| `crates/kernel/src/media.rs` | domain | 媒体定义 `.txt` 与角色表 `.tsv` 解析/导出、类型默认、媒体路径扫描；嵌套实例/单参 `Pos`/PosGrid 校验、重复/未定义/参数顺序警告 | model、error、regex | 单测覆盖嵌套实例/PosGrid/重复/未定义/默认值；保留参数顺序与字面量类型；ID 变化会影响 `media_links`/更名 |
| `crates/kernel/src/project.rs` | domain | 文档装配 `parse_doc`、`compile_doc`、`remap_overrides`、`sample_doc`、`troubleshooting_doc` | syntax、media、model、timeline | 编译入口协调者；行改动后按内容迁移覆盖层 |
| `crates/kernel/src/echo_log.rs` | feature（解析/兼容门面） | 回声 `RplGenLog` 逐字段保真解析与逐字符还原 `export_rgl`；`sound_paths` 等 | model、regex、features/echo_log/* | 门面 47 行（原 1477 行）；实现拆到 `features/echo_log/` 8 个模块；8 个单测；与 Python 原版已知差异见文件头（Class 实例化/table 单段/浮点/错误码/语法糖） |
| `crates/kernel/src/boardcast.rs` | feature（兼容门面） | 更名广播：`rename_media`/`rename_character`/`rename_subtype`/`rename_target` | model、media、syntax、echo_log、features/boardcast/* | 门面 230 行（原 1630 行）；实现拆到 `features/boardcast/` 8 个模块；11 个单测；改动引用处计数对齐 Python；媒体文本会规范化 |
| `crates/kernel/src/importer.rs` | feature（导入门面） | 聊天记录/对白稿格式识别与转 RGL/角色表（QQ/SD/FVTT/RGLoid 等）；`remove_emojis`/`clean_speech`、Rendered 姓名身份、RGLoid 名字清理、角色表频次排序与默认值 | error、regex、features/importer/* | 门面 25 行（原 546 行）；实现拆到 `features/importer/` 5 个模块；单测覆盖 emoji/Rendered/RGLoid/多行 `#`/角色表；只提取文本不执行粘贴内容 |
| `crates/kernel/src/snippets.rs` | feature（编辑器辅助门面） | TAE 文本联想：`context_of` 上下文判定与菜单数据 | std、error、features/snippets/* | 门面 40 行（原 673 行）；实现拆到 `features/snippets/` 4 个模块；7 个矩阵测试在 `tests/snippets_context.rs`；唯一实现勿复制 |
| `crates/kernel/src/formulas.rs` | domain | 7 种缓动曲线（`linear`/`quadratic`/`quadraticR`/`sigmoid`/`right`/`left`/`sincurve`）与序列 | std | 4 个单测；值域 `[0,1]`，`dur=0` 安全 |
| `crates/kernel/src/motion.rs` | domain | 演出效果解析/逐帧计算：alpha/motion/direction/scale/cut、缓动序列、PosGrid/Bezier/位置求值；交叉溶解助手 `cross_check`/`cross_mark`/`cross_alpha`/`cross_motion` | error、formulas、model | 单测含 `cross_methods_match_echo_motion_semantics`；严格对齐回声 `Motion.py`；改默认值需同步帧数断言 |
| `crates/kernel/src/richtext.rs` | domain | 富文本标记解析（b/i/u/x/fg/bg/fs/a、行内事件、图标字形）输出 `TextSpan`；仅命中图标映射才替换方括号，未知 `[xxx,xxx]` 原样保留；Echo 字符折行/手动换行 `echo_text_lines`、`echo_rich_lines` | serde | 单测覆盖 Kinsoku/手动换行/样式跨行/图标计数/未知方括号保留/`line_limit=0`；被 `rules.rs` revision 覆盖；改标签需同步前端 `core.js`/`stage.js` |
| `crates/kernel/src/layout.rs` | domain | 版面/资源解析：气泡/聊天窗/精灵几何、文本/描边样式、曲线、坐标（Pos 截断/单参/嵌套对象/PosGrid Echo 语义）与媒体语义快照、头文本换行 | model、motion | 含文本/几何/PosGrid 相关测试；字形测量交给前端 Canvas |
| `crates/kernel/src/interactive.rs` | feature（演出门面） | 互动式对话演出状态机（YAWMP）：Turn/Host、镜像翻转、进退场、弱化、中途切差分 | error、layout、model、perf、richtext、features/interactive/* | 门面 88 行（原 2317 行）；实现拆到 `features/interactive/` 7 个模块；4 个单测；精灵状态同步供 `timeline.rs` 使用 |
| `crates/kernel/src/perf.rs` | feature（演出目录门面） | 演出效果唯一目录/参数/解析/生成/排期公共门面：重导出 `catalog_json`、`parse_*`、`render_line`、`apply*`、`composition`、`builtin_commands`、`builtin_items` | model、layout、richtext、interactive、formulas、features/perf/* | 54 行门面；实现拆到 `features/perf/*`（含第 44 轮 `catalog_build/`、`show/`、`apply/` 子目录）；公共 API 与测试路径 `perf::tests` 不变；前端演出台/模板/时间轴只读它 |
| `crates/kernel/src/features/perf/catalog.rs` | feature（perf 子模块） | 目录类型 `OptionDef`/`ParamDef`/`EffectDef`/`GroupDef`、查找/默认值 API、`catalog_json`、`builtin_commands` | `super::*` | **本轮新增**；从 perf.rs 拆出 |
| `crates/kernel/src/features/perf/builtin_items.rs` | feature（perf 子模块） | 内置演出预设/模板静态清单 `builtin_items()`（`kind=preset/template`、`builtIn`、`source:"builtin"`、`doc`、`line`；id 前缀 `preset.a/b.*`、`template.a/b.*`）；由公开剧情播放器的演出参数整理转化 | `serde_json`、`std` | 只含参数配置，不复制第三方源码/素材；`tools/test_editor_fixes.py` 与内核单测校验全部可渲染/可解码 |
| `crates/kernel/src/features/perf/catalog_build.rs` | feature（perf 子模块） | `MODES` 与唯一效果数据表 `build()`（参数/默认值/分组/行生成定义）；视频参数追加超级键 `key/keycolor/tolerance/softness/spill/edge/feather` | `super::*`、`catalog_build/*` | **第 44 轮拆分**：本文件 343 行（原 2286 行），数据表按类别拆到 `catalog_build/` 13 个数据模块（lenses/moods/flashes/cameras/particles/curtains/transitions/acts/texts/videos/layers/audios/flows）；新增效果先改对应子模块 |
| `crates/kernel/src/features/perf/parse.rs` | feature（perf 子模块） | `Perf`、body/video/title 行解析、`raw_frames`、`Class`/`class` | `super::*` | **本轮新增** |
| `crates/kernel/src/features/perf/mark.rs` | feature（perf 子模块） | `<at>` 与 `<perf>` 标记解析 | `super::*` | **本轮新增** |
| `crates/kernel/src/features/perf/render.rs` | feature（perf 子模块） | `render_line`、`composition`、`parse_line`、`line_timing`、`default_timing` | `super::*` | **本轮新增** |
| `crates/kernel/src/features/perf/apply.rs` | feature（perf 子模块） | `Ctx`/`Open`、`apply` 调度、cue/camera/filter 公共辅助、视频路径解析 | `super::*`、`apply/*` | **第 44 轮拆分**：本文件 379 行（原 577 行），上下文/画面状态/路径辅助拆到 `apply/` 3 个模块（context/state/paths） |
| `crates/kernel/src/features/perf/apply_fx.rs` | feature（perf 子模块） | 统一特效行展开后的 `<fx>` 内部编译辅助 | `super::*` | **本轮新增** |
| `crates/kernel/src/features/perf/apply_camera.rs` | feature（perf 子模块） | 统一镜头动作行展开后的 `<camera>` 内部编译辅助 | `super::*` | **本轮新增** |
| `crates/kernel/src/features/perf/tests.rs` | test | 演出目录/解析/应用内核回归测试（原 `perf::tests`） | `super::*` | **本轮新增**；测试路径保持 `perf::tests` |
| `crates/kernel/src/timeline.rs` | feature（编译主干门面） | 时间轴编排：`Sweep`、`compile`、`assign_scene_layers`、`validate`、音频事件生成/交叉溶解后处理/放置转场后处理、共享状态/收尾辅助（台词声音路径识别 mp3/wav/ogg/m4a/flac/aac/opus/wma/aiff/aif/m4b）；背景/音乐行显式 `hold`/`duration` 可作为固定时长片段占位 | model、layout、motion、perf、features/timeline/*、sequence | 615 行（原 1683 行）；第 44 轮新增 `params/labels/audio/post` 并保留既有 `plan/place/bubbles/effects/dispatch/dialog/preview/tests`（共 12 个子模块）；通过 `#[path]` 挂载；公共签名 `compile` 不变；`explicit_hold_gives_background_and_music_a_timed_clip` |
| `crates/kernel/src/features/timeline/plan.rs` | feature（timeline 子模块） | 排期：`plan`、`stmt_frames`、默认方法/时长、`# mw-track:`/`# mw-pos:` 标记、语义站位、`<at>`/`<perf>` 并行 | 由 `timeline.rs` `#[path]` 挂载，`super::*` | **本轮新增**；从 `timeline.rs` 拆出 |
| `crates/kernel/src/features/timeline/place.rs` | feature（timeline 子模块） | 常驻立绘槽位分配、位置表达式（相对名/网格/四则/运行时 move）求值 | `super::*` | **本轮新增** |
| `crates/kernel/src/features/timeline/bubbles.rs` | feature（timeline 子模块） | 气泡/聊天窗：历史快照、消息追加、常驻气泡槽位与替换 | `super::*` | **本轮新增**；聊天窗语义契约见 `timeline` 测试 |
| `crates/kernel/src/features/timeline/effects.rs` | feature（timeline 子模块） | 现场效果：天气/滤镜/道具/镜头的场景写入、一次性效果归属收尾 | `super::*` | **本轮新增** |
| `crates/kernel/src/features/timeline/dispatch.rs` | feature（timeline 子模块） | 指令执行调度：`execute`/`run` 改写舞台状态并记录 Cue；放置事件记录（`PlacementTransition`）、BGM 入队与占时段弹出；常驻立绘分组替换先清除被移出/重叠成员再复用槽位 | `super::*` | **本轮新增**；有 `replacing_group_persistent_animation_drops_removed_members` 回归 |
| `crates/kernel/src/features/timeline/dialog.rs` | feature（timeline 子模块） | 对白执行：说话/陪衬立绘、气泡与逐字参数、句级淡入 Cue；独立 Am/Bb 转场、`AudioEvent`（SE/Voice 延迟/分类/星标） | `super::*` | **本轮新增** |
| `crates/kernel/src/features/timeline/tests.rs` | test | 时间轴内核回归测试集（从 `timeline.rs` 拆出） | `super::*` | **本轮新增**；含层序/槽位/聊天窗/排期/回声对齐/独立转场/延迟放置/交叉溶解/BGM 队列/音频延迟测试 |
| `crates/kernel/src/sequence.rs` | feature（timeline 子模块） | `# mw-sequence:` 序列头解析、natural/fit/markers 同步、轨道重叠/帧率映射、`<global>` 轨道 cue | `timeline.rs` 通过 `#[path = "sequence.rs"] mod sequence;` 引入 | 2 个单测；行号指回原稿；单作品最多 256 序列 |
| `crates/kernel/src/rig_spine.rs` | domain（骨骼兼容门面） | 32 行薄门面，`#[path]` 挂载 `features/rig_spine/{base64,version,json_norm,binary_reader,binary_att,binary_anim,binary_skel,atlas,tests}.rs` 并 `pub use` 重导出 | serde_json、std | **第 50 轮新增并按 §3.10 拆分**；单模块 68–391 行；同时编入 `moworkshop-rules.wasm` 与 `moworkshop-server`；全 9 个生产文件均纳入 `rules.rs` `revision()` |
| `crates/kernel/src/features/rig_spine/` | domain（骨骼兼容子模块） | `base64.rs`(68)、`version.rs`(229)、`json_norm.rs`(391)、`binary_reader.rs`(223)、`binary_att.rs`(214)、`binary_anim.rs`(313)、`binary_skel.rs`(330)、`atlas.rs`(224)、`tests.rs`(251) | `super::*` 显式导入 | **第 50 轮新增**；按官方 Spine 3.4.02/3.5.51/3.6.53 规范解码 `.skel`，`2.1/3.0–3.7/3.8.75 → 3.8` JSON，4.x→3.x 图集 |
| `crates/kernel/src/rig_live2d.rs` | domain（Live2D 元数据） | 纯 Rust Live2D `.moc3` 头校验（`MOC3` 魔数/最小 64B/Cubism 3.0–5.3 版本 1..=6）与 `.model3.json` 引用及 EyeBlink/LipSync 参数提取（226 行） | serde_json、std | **第 50 轮新增**；同时编入 `moworkshop-rules.wasm` 与 `moworkshop-server`；纳入 `rules.rs` `revision()` |
| `crates/kernel/src/rules.rs` | domain/shared | 原生+WASM 共享规则 JSON 协议：catalog/revision、textStyle、richText、decode/encode、ease、pose、flipState、frame、validateGroups、setKey/retime*、坐标操作、`rig.spine.*` 与 `rig.live2d.*` | serde_json、richtext、layout、model、rig_spine、rig_live2d | `revision()` 哈希原 7 个核心文件 + `rig_spine.rs` 门面 + `features/rig_spine/*` 8 个生产文件 + `rig_live2d.rs`（共 17 个）；**改后必须重建 WASM** |
| `crates/kernel/src/export.rs` | feature（导出门面） | 导出：RGL/echo-safe、SRT、CSV、工程 JSON、manifest、Premiere XML（按 effective_zorder 发轨，可按 `tracks` 过滤轨道分组） | model、syntax、error、features/export/* | 门面 58 行（原 3790 行）；实现拆到 `features/export/` 10 个模块；17 个单测；扩展行注释与恢复 |
| `crates/kernel/src/rgpj.rs` | feature（回声兼容门面） | `.rgpj` 导入/导出/备份/结构转换/资源根：`import_rgpj`、`export_rgpj`、`backup_rgpj`、`asset_roots` 等 | model、echo_log、media、serde_json、features/rgpj/* | 门面 181 行（原 1677 行）；实现拆到 `features/rgpj/` 8 个模块；9 个单测；默认只读，写回显式；保留其它剧集 |
| `crates/kernel/src/render.rs` | feature/infra（边界例外） | 视频导出命令编排：`find_ffmpeg`、`media_command`、`build_encode_command`、`encode`、`frame_manifest` | model、error、std::process | 3 个单测；含 I/O 与 ffmpeg 查找，架构上属历史例外（见 architecture §7） |
| `crates/kernel/src/smart.rs` | feature（智能建项） | 智能建项纯数据规划：模板/格式/分集/目标路径方案（不写盘） | importer、project、rgpj | 与 server `smart.rs`（输出/独占写入）成对；测试见 `tools/test_smart.py` |

## 二、Rust 测试：`crates/kernel/tests/`

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `crates/kernel/tests/boardcast_parity.rs` | test | 更名广播 golden/原版口径验收（media/chars/rgl 三段） | kernel::boardcast/media/syntax、`tools/parity/golden.json` | **硬编码 `E:/网页小工具/摸工坊/...` 与私有工程路径**，仅授权本机；CI 不跑 |
| `crates/kernel/tests/echo_rgl_parity.rs` | test | RGL 解析/导出的 Python 原版逐字段/逐字符 parity | kernel::syntax/echo_log、golden | 同上，硬编码绝对路径与 golden；仅本机 |
| `crates/kernel/tests/snippets_context.rs` | test | TAE 上下文 32 例矩阵（对齐 `parse_up_down_stream`） | kernel::snippets | 可移植；CI 显式运行 |

## 三、Rust 服务：`crates/server/src/` 与 Cargo 配置

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `crates/server/Cargo.toml` | config | `moworkshop-server` 包配置；kernel、serde/json(raw_value)、base64、zip、Windows Media/Speech API | — | 依赖 `moworkshop-kernel` 路径 |
| `crates/server/src/lib.rs` | 入口/控制器（兼共享工具） | 本地 HTTP 服务启动（`run`/`run_with_open`/`run_on`）、`App` 状态、请求解析、路由分发、路径白名单/资产服务（含音频 MIME 映射）、项目保存加载、编译/导出/MCP 入口、`replay_build`、规则式助手、`Headless` 导出 | kernel 公共 API、serde/json、std::net、infra/http、7 个新顶层模块 | 1046 行（原 3452 行）；第 44 轮新增 `project_store/project_open/asset_serve/http_transport/perf_support/video_list/assistant_ops`；路由实现已拆到 `infra/http/*`；仍含共享 `pub(crate)` 辅助供模块 `use super::*`；4 个单测 |
| `crates/server/src/main.rs` | 入口 | 独立 `moworkshop-server.exe`：解析 `--port/--frontend/--projects/--open`；单参双击显示 MessageBox 启停服务 | `moworkshop_server`、std | 与 Tauri 共享 `run_on` |
| `crates/server/src/infra/mod.rs` | infra | 基础设施层模块声明 | — | **本轮新增** |
| `crates/server/src/infra/http/mod.rs` | infra | HTTP 适配层声明 GET/POST 路由组 | — | **本轮新增** |
| `crates/server/src/infra/http/get.rs` | 入口/控制器（路由组） | GET 路由：health/bootstrap/catalog/projects/load/sample/media/check/scan/export/asset/frames/episodes/perf catalog/videos/ffmpeg/pack download/静态前端 | `super::super::super::*`（lib 辅助与 App） | **本轮新增**；从 `lib.rs` 拆出；`pub(crate) fn route_get` |
| `crates/server/src/infra/http/routes_core.rs` | 入口/控制器（路由组） | POST 核心路由：media/relink、movie、rules、compile、export、frame-manifest、encode、video-to-mp4、project/pack | `super::super::super::*` | **本轮新增**；`owns(path)` + `handle(path, req, app, t0)`；`/api/media/relink` 的 `source` 允许已登记素材根（`asset_roots`） |
| `crates/server/src/infra/http/routes_perf.rs` | 入口/控制器（路由组） | POST 演出/音频/工程路由：perf render/parse/save/delete/probe、snippets、project save/delete、fix、audio envelope/probe/convert、asset/frames、dialog/pick、mcp | `super::super::super::*` | **本轮新增**；JSON-RPC `/api/mcp` 走 `mcp_handle`；project save 写完整 `.emprojects`，带 `originPath` 按原 `.rgpj` 目录重链素材并允许切集后继续保存 |
| `crates/server/src/infra/http/routes_workshop.rs` | 入口/控制器（路由组） | POST 工坊/工程路由：workshop list/publish/apply/delete、import、remap、assistant、rgpj open/save、rename | `super::super::super::*` | **本轮新增**；rgpj 写回备份/createOnly 在此 |
| `crates/server/src/mcp.rs` | feature/infra（接口层） | HTTP `/api/mcp` 与 CLI stdio 共用 JSON-RPC 状态机；`mcp_tools()` 31 工具 schema/描述/输出；`Headless(App)` 快照、`revision`/`ifRevision`、参数校验、`mcp_handle` | kernel、lib 的 App/safe_name 等 | 写工具校验版本；只读不写缓存；`render` 含 `matte` 与逐槽位 `layers` schema |
| `crates/server/src/audio_ops.rs` | infra | 纯 Rust 音频/密码学/HTTP：SHA1/SHA256/HMAC、Tencent TC3/Aliyun token/Azure SSML、WAV 解析/编码、解码、dBFS 包络、silence slicer、Beats 合成、FFmpeg 转换/探测 | kernel::render、base64、std::process | 4 个单测；零额外 Cargo 依赖的离线实现 |
| `crates/server/src/dubbing.rs` | feature/infra | 配音：Windows SAPI 语音（MTA worker）、云端 Azure/Aliyun/Tencent BYOK、`catalog`/`directory`/`plan`/`take_with_client`/`take` | lib、audio_ops、richtext::plain_text、voice_catalog.tsv、windows crate | 2 个单测；只改台词尾部音效/时轴；单句/星标/既有录音保护；密钥不落盘 |
| `crates/server/src/voice_catalog.tsv` | data | 内置音源目录表（service/Voice/描述/语言/style/role） | 被 `dubbing.rs` `include_str!` | 更新需与 `frontend/js/voices.js` 数据保持一致 |
| `crates/server/src/characters.rs` | feature/infra | 角色表物理行号查询/批量预览与提交（保留表头、空行、自定义列、同步立绘映射） | lib（json/kmedia/ProjectDoc） | MCP `character_rows`/`batch_characters`；全部行成功才更新会话 |
| `crates/server/src/media_links.rs` | feature | 文件引用索引：把媒体表、剧本声音、音乐、视频、贴图、演出图层、立绘等引用定位到原字符串范围，供精确替换 | kernel::echo_log、serde_json raw_value | 供 `relink`/组合操作使用；不做全局替换/重排模板 |
| `crates/server/src/movie.rs` | feature/infra | 离线成片：临时回环端口 + 一次性 `X-Movie` secret、无头 Edge/Chrome、`movie.html` 帧/PCM 协议、ffmpeg 编码（H.264/AAC、PNG、原视频+黑白蒙版双视频 `matte`、旧兼容 MOV、Alpha、纯音频）、`outDir`/默认工程目录导出、`renderer=echo|voukoder`（现代 x264/x265 预设、HEVC 10bit）、`hwaccels` 运行时探测 NVENC/QSV/AMF 自动选择并缓存回退、`layers` 组级+逐槽位（`am1..10`/`ams1..8`/`bbs1..8`）、任务状态/取消、成功才发布 | lib、kernel::render、std::process/thread | 2 个单测；透明/蒙版默认 `bg=false`；无逐帧落盘/全片 base64 |
| `crates/server/src/package.rs` | feature/infra | 工程打包 zip：在副本上改写路径、每类素材归类（音频含 mp3/wav/ogg/m4a/m4b/flac/aac/opus/wma/aiff/aif）、重开校验、返回路径/文件/字节/跳过项 | lib 辅助、zip、kernel | 2 个单测；下载走 `GET /api/pack/download`；不访问原目录 |
| `crates/server/src/relink.rs` | feature/infra | 素材找回：索引缺失文件名、目录扫描候选（上限）、`run` 预览/应用、`linked_copy`/`linked_copy_at`、`check`/`legacy_scan` | lib、media_links | 不猜文件/不改磁盘原件；应用需 `ifRevision`/`choices`；`linked_copy_at` 按指定基准目录重链相对素材；音频扩展名含 m4b/aiff/aif |
| `crates/server/src/smart.rs` | feature/infra | 智能建项服务端：文件名校验、目录内独占新建多集 `.rgpj`、`files` 列表 | lib、kernel::smart | 与 kernel `smart.rs` 成对；不覆盖；测试 `tools/test_smart.py` |
| `crates/server/src/video_store.rs` | infra | 本地素材库：流式上传视频/贴图/媒体到 `projects/.moworkshop/{videos,textures,media}`、按名解析、视频改名/超级键/删除（`@video/` 与工程内 `@/` 路径安全校验，删除时清理 `video_meta.json`） | lib、std::net/fs | 媒体流式上传不缓冲整文件；按扩展名+文件头校验（音频含 mp3/wav/flac/ogg/m4a/m4b/aac/opus/wma/aiff/aif）；不自动改工程 |
| `crates/server/src/asset_files.rs` | infra | 素材库文件的改名 / 删除：`managed(app, raw)` 只认「应用管得到」的文件（`@/` 工程内相对写法，或落在 `projects/.moworkshop/media`、当前工程目录内的绝对路径；扩展名白名单；拒绝 `..`）；`rename` 保留扩展名、非法字符换下划线、同名拒绝并报 `unchanged`；`delete` 只删请求的那一个文件 | lib（`App`、`canonical`）、`video_store::media_dir` | 供 `/api/media/file-rename`、`/api/media/file-delete` 调用；工程外文件一律拒绝（前端只解除引用）；单测 3 项 |
| `crates/server/src/workshop.rs` | feature | 创意工坊模板包：列表/发布/套用/删除；模板存 `projects/.moworkshop/templates/`；meta 兼容回声 `main.rgint` | kernel::model、lib | 3 个单测；内置预设 + 用户模板；套用替换当前 doc |
| `crates/server/src/xlsx.rs` | infra | `.xlsx` 角色表 → 回声九列 TSV（zip + 最小 XML 扫描；中英文列别名；缺列补 `NA`/0） | zip crate | 3 个单测；不引入额外 XML 依赖 |
| `crates/server/src/explorer.rs` | feature/infra | 内置素材资源管理器只读接口：`/api/fs/list` 列目录（目录优先、名称排序、最多 3000 项、快速访问/磁盘）、`/api/fs/preview` 返回图片/音频 data URL（24/16MiB 上限）；路径默认目录、隐藏文件过滤、路径清理 | serde_json、std::fs | 4 个单测；同源保护；不写文件 |
| `crates/server/src/dialog.rs` | infra | 本机原生文件/目录选择框（Windows Forms STA PowerShell；单引号转义；仅同源 POST `/api/dialog/pick`） | serde_json、std::process | 3 个单测；不接收任意 shell 片段；`kind` 支持 dir/open/files/save，取消返回 `{cancelled:true}` |
| `crates/cli/Cargo.toml` | config | `moworkshop` CLI 包；依赖 kernel、server、serde/json | — | 二进制名 `moworkshop` |
| `crates/cli/src/main.rs` | 入口/控制器 | CLI 参数解析/命令分发：serve/tools/call/state/validate/compile/export/render/relink/smart/episodes/mcp/catalog/new/import-log；经 `Headless` 调工具；`load()` 支持 rgpj/rgl/project.json/目录 | kernel、server::Headless、std::net/io | 只管文件与传输，不复制业务逻辑；`validate` 失败退出 1、参数/执行失败 2 |
| `crates/desktop/Cargo.toml` | config | 兼容入口包 `moworkshop-desktop`；依赖 server（历史保留） | — | 实际 main 只用 std/Windows API |
| `crates/desktop/src/main.rs` | 入口（兼容） | 查找同目录 `moworkshop-app.exe`/`摸工坊.exe` 并转发参数；找不到提示 MessageBox | std、Windows user32 | 旧命令名兼容；不启动外部浏览器/巡检 |
| `crates/rules-wasm/Cargo.toml` | config | `moworkshop-rules-wasm` cdylib；依赖 kernel + serde_json | — | wasm32 target 构建 |
| `crates/rules-wasm/src/lib.rs` | infra/adapter | C ABI：`rules_alloc`/`rules_free`/`rules_call`（8MB 限制）/`rules_ease`；转发 kernel::rules::dispatch | kernel::rules、serde_json | 无生成绑定/无网络；产物 `frontend/assets/moworkshop-rules.wasm`；改共享 Rust 后重建 |
| `crates/kernel/Cargo.toml` | config | kernel 库配置（`moworkshop_kernel`）；serde/json/regex/thiserror | — | 纯领域库依赖最小化 |
| `Cargo.toml` | config | 根 workspace：members kernel/server/cli/desktop/rules-wasm；workspace 依赖/版本/许可证/release profile | — | `serde_json` 必须开 `preserve_order`；第 61 轮已与 `src-tauri` / `core.js` 统一为 `0.2.0` |
| `Cargo.lock` | config | 根 workspace 依赖锁 | — | 构建/CI 用 `--locked` 时需一致 |

## 四、桌面宿主（Tauri 2）与 CI

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `src-tauri/Cargo.toml` | config | 独立 workspace `moworkshop-app`；Tauri 2 + single-instance/dialog 插件、reqwest(rustls)/zip/sha2/hex、依赖 server | — | 独立 workspace 避开本机 GNU dlltool 问题；云端 MSVC 构建 |
| `src-tauri/Cargo.lock` | config | Tauri 应用依赖锁 | — | 与根 workspace 分开 |
| `src-tauri/build.rs` | config | Tauri build script（上下文/资源生成） | tauri-build | — |
| `src-tauri/tauri.conf.json` | config | 产品名 MoWorkshop、identifier、`frontendDist: ../frontend`、bundle NSIS/MSI、资源 `../frontend/`、`withGlobalTauri: true` | — | 窗口列表为空，由 Rust 创建；CSP null |
| `src-tauri/capabilities/default.json` | config | Tauri 2 权限能力配置 | Tauri ACL | 控制前端可调用命令/插件权限 |
| `src-tauri/gen/schemas/acl-manifests.json` | config（生成） | Tauri 生成的 ACL 清单 schema | — | 文件头通常由 Tauri 生成，勿手改；升级 Tauri 时刷新 |
| `src-tauri/gen/schemas/capabilities.json` | config（生成） | Tauri 生成的能力 schema | — | 同上 |
| `src-tauri/gen/schemas/desktop-schema.json` | config（生成） | Tauri 桌面端配置 schema | — | 同上 |
| `src-tauri/gen/schemas/windows-schema.json` | config（生成） | Tauri Windows 配置 schema | — | 同上 |
| `src-tauri/src/main.rs` | 入口/控制器 | 桌面宿主：`pick_files`、`update_*` 命令；找 frontend、准备数据目录、绑定 `18786`/随机端口、启动 `server::run_on`、无边框 WebView、原生导航限制、`--self-check` 无窗自检 | tauri、moworkshop-server、updater | 唯一桌面宿主；关闭窗口即进程退出；`--self-check` 等 `MW_UI_READY` |
| `src-tauri/src/updater.rs` | infra | 更新检查/下载/校验 sha256/自替换（绿色版 PowerShell 更新器或 NSIS 静默安装）/清理临时目录/安装形态探测 | reqwest、zip、sha2、hex、std::process | 更新源 `118coder/moworkshop-tauri` Releases；不强制，由前端决定 |
| `.github/workflows/ci.yml` | config（CI） | 快速门禁：WASM 构建、workspace build、headless/smart/relink、kernel lib 测试、server release 构建；前端脚本语法 + 模板回归 | — | 上传 `MoWorkshop-Server` |
| `.github/workflows/codex-windows.yml` | config（CI） | 晴窗 Windows 单窗版：递归 JS 语法、workspace lib/bins 测试、snippets、WASM、release server/cli/tauri、`test_richtext_rules_ui.py`、纯领域、`contract_review.py` + 图层顺序/编辑器增强/UX/修复/第二轮回归（含 `test_editor_round8.py`）、`ci_windows.py` 打包上传 | — | 主要发布流水线；MSVC；已加入第二轮卡片/层级时间轴回归 |
| `.github/workflows/build-tauri.yml` | config（CI） | Tauri 2 MSI/NSIS + 绿色版 + frontend 收集；`release_update.py` 发布 Release/manifest | — | 触发于 src-tauri/crates/frontend 变更或手动 |
| `.github/workflows/cloud-ui-shots.yml` | config（CI） | 云端起服务导出皮肤×明暗×视图图册/完整 UI/交互场景截图并上传 Artifact | — | 本地不跑截图省盘 |
| `.github/workflows/parity.yml` | config（CI） | 回声 parity：源码锁校验、清单/矩阵门禁、用例差分、关键帧像素、眨眼语义、fuzz 与台账持久化 | — | 依赖原版回声源码/快照与 Python 依赖；夜间 fuzz |

## 五、根目录说明与数据

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `.gitignore` | config | 忽略构建产物/临时/隐私/交接/参考等 | — | 提交前确认新增产物是否应忽略 |
| `README.md` | docs | 用户向简介、能力、运行/构建/CLI/MCP、目录与重要边界 | — | 第 61 轮已同步 Demo `0.2.0` / `EMPROJ3` / 默认 `echo` / 纯视频定位 |
| `DESIGN.md` | docs | 视觉设计规范（界面/配色/组件/皮肤依据） | — | 与 `echo-workshop-ui` 技能参考同源 |
| `摸工坊统一可编辑演出系统完整实施方案-20261217.md` | docs | 统一可编辑演出系统阶段方案（背景资料） | — | 历史/规划文档，不是当前验收唯一依据 |
| `projects/.moworkshop/presets.json` | data | 演出台用户预设/指令默认存储位置（示例/共享预设） | — | 运行时由 `/api/perf/save|delete` 读写；不含私人工程 |

## 六、前端入口与脚本：`frontend/`

### 6.1 HTML 入口

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `frontend/index.html` | 入口/控制器 | 主页面 DOM 骨架、内联 SVG 图标、CSS 加载顺序（reset→tokens→skin→structure→components）、脚本按依赖顺序加载 | 全部 CSS/JS/skins | 新 JS 必须按依赖插入；第 44 轮 feature 脚本按控制器依赖顺序插入（stage 17 个在 `stage.js` 前，其余在各自控制器前）；`data-skin` link 必须在 `skins/index.js` 前；`?desktop=1&tauri=1` 标识桌面 |
| `frontend/movie.html` | 入口（离线出片） | 出片隔离页面：仅 `#stageCanvas` + 绘制所需脚本（shared/utils、infra/http、core、echo-order、kernel-rules、frame-layout、domain/stage-math、features/stage/*、stage、preferences、film-color、lens-pixels、optics、cine、scene-engine、containers、dialog-design、studio-camera、movie） | 上述脚本、`#mwMovie` 标识 | 不加载编辑器/自动保存；第 44 轮起在 `stage.js` 前加载 `features/stage/` 的 17 个新模块（stage-assets…stage-sound-tts）；脚本顺序需与 `index.html` 兼容 |

### 6.2 前端 JS：顶层入口/功能/基础设施（`frontend/js/*.js`）

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `frontend/js/main.js` | 入口/控制器 | 启动 `boot()`：加载 `MW.Rules`、初始化各模块、拉 bootstrap/perfCatalog、首页/工程进入与首编译；`MW.setMode`、快捷键、URL 参数、自检 `selftest`、无边框窗口/拖拽/缩放、a11y 开关、布局调度 | 所有 `MW.*` 模块、`MW.api` | 启动顺序/事件耦合中心；改启动流程需同步 `ui_test.py` |
| `frontend/js/file-explorer.js` | 入口/控制器（全局 UI） | 内置零延迟素材资源管理器：快速访问/路径面包屑/路径输入/搜索/按类型过滤/多选与 Shift-Ctrl 选择/图片音频预览/键盘导航/文件夹选择模式 `pickDirectory`/系统选择框回退；`MW.FileExplorer.pickFiles/pickDirectory` | `MW.Dialogs`、`MW.api.fsList/fsPreview`、`MW.native.pickFiles` | 替代冷启动 PowerShell 系统文件框；弹窗根节点聚焦、键盘监听挂在根节点避免复用 modalBox 泄漏 |
| `frontend/js/core.js` | 入口/共享（核心） | `MW.S` 状态、`MW.api`（HTTP/写保护，含资源管理器 `fsList/fsPreview`）、事件总线 `MW.on/emit`、工具函数、原生 DOM 对话框 `MW.native`、行表/文档事务、撤销/重做、覆盖层、诊断/修复、`compileNow`/`scheduleCompile`、选中/播放、`saveProject`/`autosave`/`replaceProject`（带 `originPath`/`episode`/`episodes` 保存完整 `.emprojects`）、Toast/偏好、富文本展示辅助、素材 URL/通配首帧 | `MW.Shared`、`MW.Infra.createHttp`、`MW.EchoOrder`/`MW.Atelier`/`MW.Composer`/`MW.Perf`（运行时） | 约 1.1k 行，所有模块依赖；已抽出 `shared/utils.js` 与 `infra/http.js`；保留 `MW.S`/事务/保存等入口；禁止绕过事务改 `S.doc` |
| `frontend/js/preferences.js` | infra/shared | 首选项白名单键读写、回声值映射（`movieCrf` 默认 24、`importMode` add/replace、`alphaexp` 键 `Export.alpha_export` 兼容旧别名）、`MW.Preferences.rules()` 提供编译偏好参数、设置页 GPU 说明（`hwaccels` 标签为 GPU 高速渲染） | localStorage、`MW` | 不把用户文件/本机其它设置交给后端；对齐测试 `tools/test_parity_text_prefs.py` |
| `frontend/js/echo-order.js` | domain | 图层顺序/槽位唯一前端规则：`DEFAULT_ZORDER`、`MAX_*`、`list/effective/ensure/previewLayers/stagePhases/spriteLayer/bubbleLayer` | 无（独立 IIFE） | 与 `crates/kernel/src/domain/layers.rs` 语义必须一致；`contract_review.py`/`test_echo_layer_order.py` 锁定 |
| `frontend/js/kernel-rules.js` | infra/adapter | 浏览器 WASM 规则适配：加载 `assets/moworkshop-rules.wasm`、`rules_alloc/call/free`、revision 校验（`/api/rules` 或传入 snapshot revision）、`MW.Rules = {init, call, apply, types, curves, blends, ease, ready}` | WASM、fetch、`/api/rules` | 修改共享 Rust 后必须重建 WASM；API 失败时启动中止 |
| `frontend/js/frame-layout.js` | domain/feature | 坐标/版面：`MW.Coordinates`（fit/fromClient/localPoint/fixedBubble/textOrigin 委托 Rules）、图片可见边界/遮罩、自动站位、投影/旋转命中、交互矩阵 `ivState`/`motion`、`MW.FrameLayout` | `MW.Rules`、`MW.Stage.compositeTools` | 不修改媒体/关键帧；唯一坐标换算入口；测试 `test_coordinate_contract.mjs` |
| `frontend/js/stage.js` | 入口/控制器（渲染） | 舞台 Canvas 2D 渲染与播放：`MW.Stage`（draw/proof/renderFrame/movieFrame/thumb/hitTest/line preview + 预览自动语音 `playPreviewVoice`/`hidePreviewVoice`/文本测量/字体）、`MW.StageSound`、透明层过滤 `layerAllowedFor`（组级+逐槽位）、图层槽位消费、独立 Am/Bb 转场、放置延时转场、交叉溶解混合、视频超级键 `keyedVideo`（HSV 色度抠像+溢色中和+边缘收缩/羽化+查找表，含取色 helper）、GIF 立绘/背景按项目全局帧取帧（角色首次出场为时钟 0，跨句连续不从头）、`Sound.tracks` 消费 `seg.audio`、缓存/预加载 | `MW.EchoOrder`、`MW.FrameLayout`、`MW.SceneEngine`、`MW.StageDomain`、`MW.Features.Stage.*`、`MW.StagePro` | 2558 行（原 5049 行）；预览=出片共用；第 44 轮把绘制/命中/声音/交互等拆到 `features/stage/` 21 个模块（`MW.Features.Stage.*`），控制器保留组合/派发与 `MW.Stage` 入口；既有 `domain/stage-math.js` 与 `background-painters/bubble-geometry/gif-frames/interactive-preview` 继续使用 |
| `frontend/js/stage-pro.js` | feature | 专业画布编辑辅助：坐标可视化、构图检查、吸附、多选/组合变换、锁定、副屏浮动工作区；`MW.StagePro` | `MW.Stage`、`MW.FrameLayout`、`MW.Dialogs` | 检查器只读，用户主动操作才写回；覆盖层不进入导出 |
| `frontend/js/scene-engine.js` | domain/feature | 演出模板 v1 引擎：`decode/encode/pose/flipState/setFlipKey/trimFlipKeys/validateGroups/retimeRegion/retime/framePlan/render/playCue/...`；`MW.SceneEngine` | `MW.Rules`、`MW.Stage.compositeTools`、`MW.Containers` | 未知字段保守往返；帧整数/区间左闭右开；测试 `test_scene_roundtrip/flip.mjs` |
| `frontend/js/echo-normal.js` | 入口/控制器（普通模式） | 回声普通模式工作台：媒体库/角色配置/剧本页/画布/属性面板/IPW/变体条、项目卡、导入/重定位/属性对话框；画布右键「适配画布大小」(contain)、「填充画布大小」(cover)、「恢复适配前位置」（会话态 `S.fitRestore`，撤销/切工程清空）；音频页底部保留【音效】【背景音乐】【音效魔术师】，音频属性“音效魔术师→用途”默认【不定义】并按素材记忆用途草稿，支持 mp3/wav/flac/ogg/m4a/m4b/aac/opus/wma/aiff/aif；角色差分页对齐回声工坊（列表式差分、绿色标题条、右侧 角色/媒体/语音/自定义 分组、自定义列 添加+/删除-、底部仅【角色差分】、右键菜单 全选/删除/复制/粘贴/粘贴（上方）/粘贴属性/保存/排序：按名称/立绘/气泡/语音）；路径类“选择”直接弹系统资源管理器（一次选择+一次选文件，取消不改）；音源选择弹窗 `openVoiceChooser` 按回声工坊 `GUI_VoiceChooser` 重做（标题/五服务页签/音源与语速语调行/Azure 风格强度扮演/测试文本/四等宽按钮）；视频媒体页 `videoCardHTML`/`videoBody`/`videoRightHTML`/`footerHTML` 复用三栏布局，底部按钮统一 `.variant` + 图标，右键含插入/复制路径/删除视频（确认后删文件并刷新列表），列表只显示用户导入/自备视频；`window.MWEcho` + `debug` | `MW.*`、`MW.MediaCodec`、`MW.CanvasFit`、`MW.Features.EchoNormal.*`、`MW.RGLEditor`、`MW.Stage` | 2824 行（原 5476 行）；第 44 轮新增 6 个 `features/echo-normal/` 模块（共 9 个，`MW.Features.EchoNormal.*`）；状态 `S` 为模块内局部（非 `MW.S`） |
| `frontend/js/rgl-editor.js` | feature/入口（编辑器） | 普通模式源码编辑器：行号/高亮镜像、TAE 联想 `MW.api.snippets`、右键菜单、诊断标红、行内预览（右键预览自动播本句台词 `playVoice`）、中文指令显示/还原；左侧工具栏保留保存/撤回/重做/查找、预览/音效魔术、导出 PR/视频、星标/智能导入（已移除试听当前台词/配音台/插入指令图标，指令插入走 Tab 键）；`MW.RGLEditor` | `MW.api`、`MW.CommandZh`、`MW.Stage`、`MW.on` | 953 行（原 1789 行）；第 44 轮拆出 `features/editor/` 的 `rgl-highlight/rgl-context/rgl-completion.js`（另有既存 `sound-chips.js`）；值/菜单对齐原版 `GUI_Snippets`/`CodeView`；`rgl-editor.css` 分开结构/视觉 |
| `frontend/js/char-stage.js` | feature | 角色表情管理与语义站位：`MW.PosState`（`# mw-pos:` 解析/写入）、`MW.CharStage`（缩略网格、`posSectionHTML`、`openCharStudio`） | `MW.S`、`MW.Dialogs`、`MW.Stage` | 站位注释跨模式/导出/导入同步 |
| `frontend/js/diff-batch.js` | feature | 角色总表/单角色批改弹窗：`labels/kinds`、行解析/校验、一次事务提交 | `MW.S`、`MW.esc`、`MW.toast` | 行号只对弹窗打开时快照有效；与 server `characters.rs` 校验对齐 |
| `frontend/js/voices.js` | data | 内置音源库 `MW.voiceLib`（283 条，按 service 分组：Aliyun/Azure/Beats/Tencent） | 无 | 与 `crates/server/src/voice_catalog.tsv` 同步维护；数据量大（单行数组） |
| `frontend/js/domain/sound-syntax.js` | domain | 声音指令多语言语法层：中文简中内部写法与英文原生（`global/soundmagic/beat/soundpreset`）/繁中/日/韩互译；解析全局/预设/行内标签/注释指令，`MW.SoundSyntax`（`translateDirectiveLine/translateInlineTags/translateRaw/toChineseScript/translateStandaloneTag`） | 无（可独立加载） | 在 `command-languages.js` 之后、`command-zh.js` 与 `sound-magic.js` 之前加载；`sound-magic.js` 用 `toChineseScript/toChineseLine` 归一英文/各语言写法后再执行；内置预设/节奏音/组合名五语言别名（`BUILTIN_PRESETS/BEATS/COMBOS`）也在此表，未闭合注释/行内声音片段按前缀翻译 |
| `frontend/js/command-zh.js` | shared/domain | 可编辑中文指令视图：`show/read/install/bind/switchInput/showScript/readScript`；仅替换语法位置 | 无 | 提交回内核语法；被 `rgl-editor.js`/`main.js`/`dialogs.js` 使用；测试 `test_command_zh.mjs` |
| `frontend/js/film-color.js` | domain/data | 晴窗调色表：18 种预设 recipes 生成 3D LUT/颜色变换 | `clamp` 等 | 纯数据/函数；`lens-pixels.js`/`stage.js` 消费 |
| `frontend/js/optics.js` | domain/feature | 镜头与后期预设：动态镜头、调色材质、光线流体；相对时间+固定种子，可回放/倒拖 | `clamp` | 只生成参数/校样；不影响工程镜头状态（除非写入演出指令） |
| `frontend/js/cine.js` | domain/data | 光影卷：光影/分镜/文字演出预设组（窗格流光/雨窗散景等），相对帧确定性噪声 | `clamp` | 与 `optics.js` 并列的预设来源；画布/试样共用函数 |
| `frontend/js/lens-pixels.js` | infra | WebGL2 像素通道（grade/lut/distort/sharpen/heat/ripple/crt/outline/halftone/dither/grain）+ 2D 回退；离屏上下文按尺寸复用 | WebGL2、Canvas | 显卡不可用不阻断；不改变工程/导出结果 |
| `frontend/js/perf-stage.js` | 入口/控制器（舞台模式） | 演出台：左侧栏目页签（模板制作/单句效果/我的预设/我的指令，后两者承接原下栏列表）、效果库/预览/参数/插入/试用/存预设；底部本句时间轴与轨道预览（台词轨 + 演出轨，可拖动演出片段写 `<at>:time=(开始,结束)` 改开始时间，播放头同步）；右栏不再显示“这段里已有的演出”；`MW.Perf`；所有效果规则来自 `/api/perf/*`；预设库显示内置/用户预设，内置项标注“内置预设”且隐藏分享/删除 | `MW.api.perf*`、`MW.Stage`、`MW.Composer`、`MW.EchoOrder` | 897 行（原 1500 行）；第 44 轮拆出 7 个 `features/perf/` 模块（与既存 2 个合计 9 个，`MW.Features.Perf.*`）；不写死效果清单；确认后才是真实剧本行；内置预设只读，调参后另存为用户预设；时间轴拖动只改 `<at>` 排程、不改演出参数与时长 |
| `frontend/js/composer.js` | 入口/控制器（演出模板） | 演出台模板编辑：独立草稿、图层/容器/关键帧、存模板、插入/更新 `<compose>`；模板面板分「内置模板 / 我的模板」，内置模板可复制打开/套用但不可删除；`MW.Composer` | `MW.SceneEngine`、`MW.Stage.compositeTools`、`MW.Containers`、`MW.Stage` | 独立撤销历史；未应用不写 `S.doc`；`unsaved` 参与切工程守卫 |
| `frontend/js/containers.js` | feature | 容器/候场设置与系统容器（`MW.Containers.create/isSlot/isSys/enabled`）：上场/候场移动同一 ID 不复制关键帧；真实舞台预览拖动/滚轮、多选批量（单撤销点）、增量卡片与懒缩略图、筛选排序/收藏最近、快捷属性与校验、拖拽替换/排序/共享引用询问、缺失素材定位、空态模板、键盘与响应式/密度/栏宽持久化 | `MW.SceneEngine`、`MW.SystemPanels`、`MW.Casting`、`MW.UIState`、`MW.Composer`、`MW.Stage.compositeTools` | 供 `composer.js`/`stage.js` 使用；偏好存 `localStorage.mw.rack.ui.v2` |
| `frontend/js/motion-tools.js` | feature | 动作编辑器非破坏性工具：候选时间/曲线/冲突比较在副本，确认一次历史；`MW.MotionTools.create` | `MW.SceneEngine`、`MW.Dialogs`、`MW.Stage.compositeTools` | 只改目标图层，不改其他角色/轨道 |
| `frontend/js/casting.js` | feature | 容器素材操作：换角/导入素材只调图片在容器内偏移，不改轨道；`MW.Casting = {create, store, measure}` | `MW.Stage.compositeTools`、`MW.Dialogs`、`MW.Atelier` | 确认时一次提交 |
| `frontend/js/reel.js` | feature | 镜头本：只读剧本 `<compose>` 实例，独立画布/播放头，确认跳转才改选中行；`MW.Reel` | `MW.Composer`、`MW.SceneEngine`、`MW.Dialogs` | 逐句定位片段/分镜 |
| `frontend/js/studio-camera.js` | feature（AVG） | AVG 二维机位校样：拍摄对象/景别/构图/推进/虚化/运镜/保持；保存为可忽略注释 | `MW.AVG`、`MW.Dialogs`、`MW.Atelier` | 校样不改剧本；仅 AVG 模式 |
| `frontend/js/avg-studio.js` | 入口/控制器（AVG 模式） | AVG 剧本工作台：章节（界面称“剧本”）→Fragment→Block；多剧本列表与普通模式选中联动展开；四视图（卡片/源码/RenPy/JSON，正文富文本 `bodyHTML`/左侧分类小图标 `leadHTML`/内联编辑 `inlineEdit`/右键菜单 `menuItems` 与专业模式共用 `MW.ScriptCard`，未知方括号原文可编辑，多角色名中文逗号）/左树（章节中性选中色与片段强调色区分、`N 条` 徽标不换行）/五列 Tab 插入/检查器（批量“预览播放所选 N 张”、角色字段规范中文逗号、保存转 ASCII）/右键菜单（含“预览播放所选 N 张”同项，仅播所选卡片首尾范围；统一 `MW.showContext`）/试播从选中卡片开始/双击已选中卡片取消选中/播放跟随不受输入框焦点影响/调试运行/镜像预览；**已移除底部演出时间轴面板**；`MW.AVG` | `MW.S.doc/tl/segments`、`MW.Dialogs`、`MW.Stage`、`MW.selectLine` | 卡片绑定真实剧本行；写操作走同一事务；1054 行（原 1771 行）；第 44 轮拆出 13 个 `features/avg-studio/` 模块（`MW.Features.AvgStudio.*`） |
| `frontend/js/avg-tools.js` | feature（AVG） | AVG 写作辅助与单帧校样：中文拼音排序/角色初筛、试排/排查/预览临时画布、共用事务 | `MW.AVG`、`MW.Dialogs`、`MW.Stage`、`MW.Atelier` | 写操作同一剧本事务；临时画布不改稿 |
| `frontend/js/atelier.js` | feature/UI | 晴窗各工作区共用操作：练习副本/目的向导/确认写入/操作撤销 Toast/重做；`Atelier` | `MW.S`、`MW.Dialogs`、`MW.api` | 练习态 (`practicing`) 阻止写回原工程 |
| `frontend/js/workbench.js` | feature | 拼桌：二叉分栏树 + 浮动页组，只调现有面板盒子/比例；`MW.Workbench` | `MW.Stage`、`MW.Timeline`、`MW.Composer` | 不搬走监听器/编辑器；保存布局只记面板标识与比例 |
| `frontend/js/skin.js` | infra | 皮肤运行时 `MW.Skin`：切换皮肤/明暗/跟随系统、增强器 mount/cleanup（`skins/<id>/enhance.js`） | `window.MOW_SKINS`、`localStorage` | 不碰业务 JS；样式注入在 `@layer skin` |
| `frontend/js/gpu-mode.js` | infra | GPU 加速模式：首帧 `html[data-gpu]`、renderer 探测、localStorage `mw.gpuMode` 开关、回退 | DOM/WebGL、localStorage | 只影响合成方式，不改工程/坐标/导出 |
| `frontend/js/native-chrome.js` | infra | 桌面/浏览器外壳拦截：刷新/DevTools/缩放/打印/F11/拖文件导航；让 `defaultPrevented` 业务优先 | DOM 事件、`location.search`、Tauri 检测 | 不重复拦截右键菜单/confirm/文件框（各自模块负责）；测试 `test_native_chrome.mjs` |
| `frontend/js/updater.js` | infra | Tauri 更新浮窗：`update_check/update_install/update_quit/update_state`；浏览器静默跳过 | `window.__TAURI__`/`invoke`、`MW.PRODUCT_VERSION` | 非模态浮窗，不强制更新 |
| `frontend/js/ai-remote.js` | infra | 可配置 OpenAI 兼容 AI 接口：localStorage 存 BaseURL/模型/Key，返回 `{reply,edits}` 补丁；失败回退 `/api/assistant` | fetch、localStorage | 密钥仅本机；调用方可选 |
| `frontend/js/project-home.js` | feature/入口 | 首页/最近工程入口：`MW.Home.shouldStart/show/enter/remember`；清除历史不删项目/源工程/媒体 | `MW.S`、`MW.api`、`MW.Composer` | 首页显隐由 `body[data-home]`/CSS 控制 |
| `frontend/js/global-search.js` | feature | 全局搜索 / 命令面板 Ctrl/⌘+Shift+P：章节/片段/台词/指令/资源 + `MW.Commands` 注册表命令收集、分组/命中高亮、快捷键显示、源码/正文、点击定位或执行命令 | `MW.S`、`MW.line`/`segment`、`MW.Commands`、`MW.Dialogs`? | 所有模式共用；AVG 跟随选中 |
| `frontend/js/ui-state.js` | feature | 统一状态组件与表单校验（`MW.UIState`）：空态/加载/错误/骨架/进度/取消/错误提示/数值范围步进校验 | `MW.toast` | 样式在 `components/ui-state.css`；只用主题 token |
| `frontend/js/video-library.js` | feature | 共享视频库：上传（`/api/perf/upload-video`）/刷新/列表/插入/右键删除（`remove` 调 `/api/perf/delete-video`）；列表项可拖入时间轴（payload video）；`MW.VideoLibrary` | `MW.api`、`MW.Timeline.openAddVideo`、`MW.LibraryDrop`、`MW.showContext` | 导入只存素材，选择“插入”或拖入才改剧本；视频列表排除离线出片产物 |
| `frontend/js/sequences.js` | feature | 总剪辑台/作品轨道：解析/编辑 `# mw-sequence:` 与 `# mw-global:` 注释，预览后一次撤销；`MW.Sequences` | `MW.Dialogs`、`MW.Timeline`、`MW.mutateScript` | 序列头之间仍是普通剧本，行号指回原稿 |
| `frontend/js/dialog-design.js` | feature | 对话框设计器：校验 `# mw-dialog:` 中文数值/枚举并生成/编辑注释；`MW.Dialogs` 打开 | `MW.S`、`MW.Dialogs`、`MW.Atelier`、`MW.Stage`/`scene-engine` | 不执行样式字符串/用户代码；字体枚举安全映射 |
| `frontend/js/smart-project.js` | feature | 智能建项弹窗：格式识别/分集/角色分配/模板，生成独立工程后再询问打开；`Dialogs.openSmart` | `MW.Dialogs`、`MW.api`、`MW.Atelier` | 输入与当前工程隔离；生成不切稿 |
| `frontend/js/panels.js` | 入口/控制器（面板） | 素材库 + 检查器：分组可折叠（`libSection`/`[data-lib-toggle]`，状态存 `localStorage.mw.libCollapsed`；场景/角色/音频素材/视频全部双列网格，音频素材含「背景音乐 / 音效」子分组）；单击素材只选中（`libPick`/`selectLibAsset`）不直接改稿，显式双击/按钮、时间轴右键替换或拖拽（draggable + `application/x-mw-asset`）才写入；视频检查器含超级键/循环参数 `setVideoParams`；图层槽位徽标 `Am1…Am10`/`AmS1…AmS8`/`BbS1…BbS8`/`Bb`（`data-layer-slot`）、`MW.Panels = {init, renderLibrary, renderInspector}` | `MW.S`、`MW.api`、`MW.Stage`、`MW.Dialogs` | 面板 DOM 由 `main.js` reorder；编辑走 core 事务 |
| `frontend/js/editor.js` | 入口/控制器（剧本坞） | 剧本坞：段落视图（虚拟化卡片、共享 `MW.ScriptCard`/`.mw-card` AVG 风格类型徽标/彩色左轨/行号，正文富文本/左侧分类图标/内联编辑/右键菜单共用 `MW.ScriptCard`，多角色名“旁白，山崎”、筛选/问题、拖拽/行操作、右键“定位剧本位置”与统一 `MW.showContext` 菜单；`paintProgress` 在播放/定位时给当前段对应卡片底部 `.srow-progress` 实时画进度，仅当前句显示）+ 源码视图（textarea/高亮镜像/行号/滚动同步）；`MW.Editor`/`MW.locateScriptLine` | `MW.S`、`MW.getLine`/`segment`、`MW.markdown?` 无 | 滚动定位/跨模式跳行；`MW.locateScriptLine` 在自由布局下不重置剧本滚动（`setDockCollapsed` 幂等）；段落高度估算与二分定位 |
| `frontend/js/timeline.js` | 入口/控制器（时间轴） | 时间轴：标尺/轨道/片段/播放头/吸附/视窗裁剪；专业模式层级树（根“剧本 · 名称”+特殊层/普通立绘层/气泡/常驻立绘层/音效层/音乐层，普通收起可点击展开，全轨道全展开；三普通层及槽位按 `EchoOrder.effective`/zorder 动态排序）；素材箱拖入（bg/cast/bubble/bgm/sfx/video，默认 3 秒=90f；bg/cast/bubble/bgm 一律写 `<at>:time=(落点偏移,落点+时长)` 固定在拖入提示线对应帧、0 帧也不推进主线；sfx 挂到覆盖落点的那句台词并写 `{音效;相对延迟帧}`；视频写 `time=`/at 并同步剧本/override）；PR 式左右边缘裁剪（主线补 `<wait>` 保持后续起点）；轨道静音锁定、拖拽改 `<at>`/轨道、加视频、序列进入；右键替换片段/「定位剧本位置」；音效片段可左右拖动（本句内改 `{音效;延迟}`，跨句拖动把音效改挂目标台词）；选中稳定定位；PR 快捷键：`Ctrl+K` 添加编辑点（无选中时切播放头下片段）、`Ctrl+Shift+K` 多轨全切、`Ctrl+C/X/V` 复制剪切粘贴、`Alt` 拖拽复制并移动、`S` 吸附、`+/-/\\` 缩放、`Delete` 删除；视频按播放头三种模式重复插入；`MW.Timeline` | `MW.S.tl`、`MW.EchoOrder`、`MW.LibraryDrop`、`MW.Sequences`、`MW.Perf`、`MW.api.perfRender` | 不重算时间，只消费内核 Timeline；写回用剧本事务/`<at>`/override；第 44 轮拆出 13 个 `features/timeline/` 模块（共 17 个，`MW.Features.Timeline.*`），控制器 3623→1907 行；新增测试 `test_editor_round8.py` |
| `frontend/js/dialogs.js` | 入口/控制器（全局 UI） | 所有模态弹窗与浮层：视频超级键弹窗 `openSuperKey`（抠像/循环）、打开回声/剧集、导入、导出（含录屏/离线出片；格式卡精简为 视频 / PR 工程 XML / 回声工坊工程 / 摸工坊工程 / 工程打包，字幕 SRT 并入视频与 PR XML 的勾选项；视频格式 MP4 / 原视频+黑白蒙版，无 MOV 选项；蒙版/Alpha 组级+逐槽位勾选、背景默认不勾、父组取消禁用槽位；导出路径默认工程目录+浏览/恢复默认；渲染算法回声原生/Voukoder 预设与 GPU 高速渲染勾选）、问题、历史、设置（外观/皮肤/AI/MCP/路径）、立绘/媒体/角色表/效果库、AI/MCP、工程管理、右键菜单（`MW.showContext` 统一渲染到 `#ctxRoot .ctx-menu`）、命令面板、引导、创意工坊；`MW.Dialogs`/`showContext`/`installNativeContextMenu` | 全模块 `MW.*`、`MW.api`、`MW.Skin`、`MW.Preferences`、`MW.Skin`/`Updater` | 1412 行（原 2845 行）；第 44 轮拆出 8 个 `features/dialogs/` 模块（`MW.Features.Dialogs.*`）；统一焦点陷阱/恢复/守卫；导出/出片 UI 在此 |
| `frontend/js/echo-shell.js` | 入口/UI 胶水 | 左侧图标栏点击委托/模式高亮、专业快捷条 `initQuickbar`（只调内核目录） | DOM、`MW.setMode`、`MW.Perf`? | 不碰核心逻辑 |
| `frontend/js/ui-gallery.js` | 调试/样式指南 | 活样式指南 `?gallery=1`/`?shot=buttons`：用真实类名/DOM 展示控件、皮肤/明暗联动、`freeze=1` 关动画供截图 | CSS/皮肤、`MW.Skin` | 只调试/截图用；不影响正常页面 |
| `frontend/js/ui-audit.js` | 调试/测试 | 运行时审计 `?audit=1`：对比度/字号/裁切/横向溢出，结果写 `#auditOut`；`&probe=` 调试 | DOM、Canvas?、`getComputedStyle` | 平时不运行；由 `tools/ui_skin/ui_audit.py` 取走 |
| `frontend/js/movie.js` | 入口（离线出片） | 隔离子页面逻辑：校验 `#secret`、`/snapshot` → `MW.Rules.init(...,{revision})`、逐帧 `Stage.movieFrame` 批次 `/frames/N`（Voukoder 走 PNG 帧输入）、黑白蒙版双导出（每帧完整画面 JPEG/PNG 走 `/frames/N` + 选中图层透明渲染后白底+`destination-in` 取 alpha、铺黑底烘成黑白剪影 PNG 走 `/matte/N`）、音频 OfflineAudioContext 混音 `/mix`/`/pcm`、`/done`/`/failed` | `MW.Stage`、`MW.StageSound`、`MW.Preferences`、`MW.Rules` | 不启动编辑器/自动保存/实时播放；只改内存快照；替换 `assetURL` 加 secret |

### 6.3 前端 JS：本轮新增子目录模块（已落地）

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `frontend/js/shared/utils.js` | shared | 最小纯工具：`MW.Shared = {clamp, roundTo, finiteNumber}` | `window.MW` | **本轮新增**；必须最先加载（`index.html`/`movie.html` 首脚本） |
| `frontend/js/shared/script-card.js` | shared | 剧本卡片唯一共享实现：`MW.ScriptCard = {KIND_LABEL, speakerNames, speakerLabel, speakerField, normalizeSpeakers, kindOf, model, headerHTML, leadHTML, bodyHTML, inlineEdit, menuItems}`；多角色名中文逗号、kind/时长/头部模板、左侧分类小图标、正文富文本、共享内联编辑、专业/AVG 统一右键菜单 `MW.showContext` | `window.MW`、`parseLine`/`CommandZh` | **本轮新增**；专业 `editor.js` 与 AVG `avg-studio.js` 共用；`index.html` 在 core 前加载 |
| `frontend/js/infra/http.js` | infra | HTTP 传输适配工厂 `MW.Infra.createHttp({baseURL, guard})`：AbortController 超时、JSON envelope 解析/错误；`core.js` 的 `MW.api` 复用 | `fetch`、`AbortController` | **本轮新增**；写保护 guard 由 `core.js` 注入 |
| `frontend/js/domain/stage-math.js` | domain | 纯舞台数学：缓动/调色镜头滤镜字符串/眨眼口型时序/确定性随机/数值辅助；`MW.StageDomain` | `MW.Shared` | **本轮新增**；从 `stage.js` 抽出 |
| `frontend/js/domain/media-codec.js` | domain | 媒体定义文本解析/序列化：`MEDIA_DEFAULTS`、`splitTop`、`parseVal`、`mediaArgs`、`splitArgs`、`parseMediaText`、`groupMedia`、`ser`、`argRange`、`patchMediaText`；`MW.MediaCodec` | `MW.Shared` | **本轮新增**；从 `echo-normal.js` 抽出；需与内核 `media.rs` 对齐 |
| `frontend/js/domain/canvas-fit.js` | domain | 媒体预览适配画布纯数学：`contain`、`cover`、`heightAnchor`、`usesHeightAnchor`；`MW.CanvasFit` | `MW.Shared` | **本轮新增**；对应 PR “set to frame size”/AE “fit to comp”；`cover` 铺满居中（允许负坐标裁切） |
| `frontend/js/features/echo-normal/media-ops.js` | feature（echo-normal） | 媒体表命名/创建/CRUD/排序：`createMediaOps(ctx)`；状态、codec、渲染/提交回调注入 | 注入 `{MW,S,TYPE_META,codec,syncMedia,render,activeTab,mediaOf}` | **本轮新增**；状态在控制器，操作逻辑抽出 |
| `frontend/js/features/echo-normal/char-ops.js` | feature（echo-normal） | 角色表 TSV 行查找/编辑/增删与自定义列：`createCharOps(ctx)` → `{charTableLines, charTableHead, commitChars, charRowIndex, ensureCharHead, setCharCell, addChar, addDiff, deleteCharOrDiff, addCustomColumn, deleteCustomColumn}` | 注入 `{MW,S,charsRows}` | **本轮新增**；保留表头/空行/自定义列语义；`addCustomColumn` 新列所有行填 `init`、固定列不可重名、`deleteCustomColumn` 禁止删除固定列并整列移除 |
| `frontend/js/features/echo-normal/ipw-geometry.js` | feature（echo-normal） | IPW 交互点几何/命中/补丁数学：`createIPW(ctx)`（`vec/ipwDots/ipwBoxCornerPatch/ipwBoxCorner/ipwPatch`） | 注入 `{viewport,isBuiltinMedia,getImage,localPoint}` | **本轮新增**；无 DOM 变更，视口/坐标注入 |
| `frontend/js/features/stage/background-painters.js` | feature（stage） | 程序化舞台背景/天气粒子/确定性噪声：`createBackgroundPainters(ctx)`（paintStreet/Hall/Study/Window/Void/drawWeather） | 注入 `{width,height,seeded}` | **本轮新增**；从 `stage.js` 抽出 |
| `frontend/js/features/stage/bubble-geometry.js` | feature（stage） | 气泡 Canvas 路径几何（圆角矩形+镜像尾巴）：`createBubbleGeometry(ctx)` → `bubblePath` | 注入 `{width}` | **本轮新增**；从 `stage.js` 抽出 |
| `frontend/js/features/stage/gif-frames.js` | feature（stage） | GIF 素材逐帧播放：`createGifFrames({assetURL,onReady})` → `{isGif, preload, when, pending, frame, reset, stats}`；用 WebCodecs `ImageDecoder` 解码 GIF 帧为 ImageBitmap，按项目全局帧 `(t-first)/fps` 取帧（角色首次出场为时钟 0，循环按 GIF 重复次数，不循环停末帧），不因下一句从第 0 帧重播；超帧数/像素预算或解码失败回退原图 | 注入 `assetURL`（`MW.assetURL`）与 `onReady`（重绘并通知）；`index.html`/`movie.html` 在 `stage.js` 前加载 | 第四十一轮新增；`stage.js` 的立绘/背景/气泡绘制与 `readyFrame`（截图/离线出片等待解码）接入；回归 `tools/test_gif_continuous.py` |
| `frontend/js/features/timeline/library-drop.js` | feature（timeline） | 素材箱→时间轴纯逻辑：`MW.LibraryDrop = {ASSET_MIME, normalizePick, assetLabel, lineForPick, appendSfxToLine, defaultDurationFrames, durationWritePlan, isAssetDrag, readAssetDrag}`；默认 3 秒（30fps=90f）、类型→剧本行/时长写回计划；`appendSfxToLine(raw, name, delay)` 支持 `{音效;延迟帧}` 且同名同延迟幂等 | `window.MW`（仅回退读 `S.ui.dragAsset`） | `index.html` 在 video-library/timeline 前加载；测试 `test_editor_round8.py` |
| `frontend/js/features/editor/sound-chips.js` | feature（editor） | 本句声音的时长与条目：`MW.SoundDuration = {seconds, measure, pathOf, forget, subscribe}`（按素材路径缓存时长；浏览器读音频头，解不了的格式问 `/api/audio/probe`，最多 6 个并发）+ `MW.Features.Editor.createSoundChips(MW)` → `{soundsOf, chipHTML, hydrate, formatSeconds, forget}`（从 `S.tl.audio` 取某句的声音，画「名称 · 时长」条目，最多 3 条、其余 `+N`） | `window.MW`（`S.tl.audio`、`S.summary.mediaAssets`、`assetURL`、`api.audioProbe` 调用时取） | `index.html` 在 editor.js 前加载；时间轴音效层共用同一份时长缓存；测试 `test_editor_round9.py` |
| `frontend/js/features/library/library-files.js` | feature（library） | 专业素材库文件规则纯逻辑：`MW.Features.Library = {EXT, KIND_NAME, folderRule, checkFiles, previewCheck, dragKinds, fileStem, uniqueName, makeMediaLine, isManagedPath, renameCheck}`；每个文件夹收哪类文件、拖错类型的中文拒收说明（「…是音频文件夹，不接收「图片」：文件名。这里可以放：…」）、拖入后按官方默认值生成媒体定义、判断素材文件是否归应用管 | `window.MW.MediaCodec` | `index.html` 在 panels.js 前加载；测试 `test_editor_round9.py` |
| `frontend/js/features/perf/restore-at-end.js` | feature（perf） | 演出台「结尾还原」纯逻辑：`MW.Features.Perf.createRestore({find})` → `{supports, plan, inlineTime, timeOf, idOf}`；按效果目录判断哪类演出结束后会留下画面（镜头位移 / 一直生效的滤镜氛围 / 粒子 / 背景视频 / 合上的幕布），按演出前的镜头 / 滤镜 / 色调生成复位行：镜头写回原值（之前是默认镜头就一行 `camera.reset:time=(结束,结束+1)`），滤镜写回强度 / 半径，氛围先 `amount=(0,0)` 再逐项写回它清零的滤镜，幕布合上后接着打开 | 注入的效果目录查询；`MW.ShowSyntax` 分词（可用时） | `perf-stage.js` 的 `applyLines` / `setRestore` / `retimeRestores` 调用；内核语义由 `timeline/tests.rs::restore_at_end_lines_return_the_picture_to_before` 锁定 |

### 6.3.1 前端纯领域测试：`tests/frontend/`

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `tests/frontend/test_frontend_domain.mjs` | test | 6 个纯领域用例：`MW.Shared` 工具、`MediaCodec` tokenizer/parseVal/ser/parseMediaText/patchMediaText、`CanvasFit` contain/height-anchor、`StageDomain` 缓动/滤镜/眨眼口型 | Node 内置 `assert/fs/vm`、`frontend/js/shared/utils.js`、`domain/media-codec.js`、`domain/canvas-fit.js`、`domain/stage-math.js` | **本轮新增**；纯 Node（vm + 假 `window`，无 DOM/服务/浏览器）；`node tests/frontend/test_frontend_domain.mjs`；`tools/check.py` 默认运行；`codex-windows.yml` 在语义契约/图层顺序前运行；`tools/cloud_branch.py` 上传清单已含 |

### 6.4 前端样式：`frontend/css/`（层序由 `core/reset.css` 声明）

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `frontend/css/core/reset.css` | shared/结构 | 声明全站唯一 `@layer avgFallback, tokens, structure, components, skin;` 与元素默认值 | — | 必须排在所有 CSS 之前；改层序会影响全站优先级 |
| `frontend/css/core/tokens.css` | shared/tokens | 契约 token 默认值（颜色/字号/圆角/阴影/间距） | — | 皮肤只覆盖部分；必填 token 由 `skin_lint.py` 检查 |
| `frontend/css/core/layout/base.css` | structure | 全局骨架/元素默认位置尺寸 | tokens | 只许结构属性，禁止视觉字面量（`skin_lint`） |
| `frontend/css/core/layout/shell.css` | structure | 应用外壳（顶栏/状态栏/面板头/走带/快捷条）布局 | tokens | 视觉在 `components/shell.css` |
| `frontend/css/core/layout/budget.css` | structure | 各区域纵横预算（专业中间五段高度、轨高、窄窗面板宽等） | tokens | 数值读 token；换肤调密度只改 token |
| `frontend/css/core/layout/stage.css` | structure | 舞台预览区位置/尺寸 | tokens | 视觉在 `components/stage.css` |
| `frontend/css/core/layout/timeline.css` | structure | 时间轴标尺/轨道/片段布局 | tokens | 视觉在 `components/timeline.css` |
| `frontend/css/core/layout/panels.css` | structure | 素材库/剧本坞/检查器布局 | tokens | 视觉在 `components/panels.css` |
| `frontend/css/core/layout/dialogs.css` | structure | 模态弹窗外壳/内容结构布局 | tokens | 视觉在 `components/modal.css`+`dialogs.css` |
| `frontend/css/core/layout/echo-ui.css` | structure | 通用回声风格工作区骨架（从旧 echo-ui 拆出） | tokens | 历史拆层产物；改时保持契约 |
| `frontend/css/core/layout/echo-normal.css` | structure | 普通模式（左侧/中间/右侧/底栏）布局 | tokens | 视觉在 `components/echo-normal.css`；与旧皮肤兼容 |
| `frontend/css/core/layout/ui-buttons.css` | structure | 基础按钮/控件结构尺寸 | tokens | 从旧 ui-buttons 拆出 |
| `frontend/css/core/layout/skin-normal.css` | structure | 普通模式皮肤相关结构微调 | tokens | 从旧 skin-normal 拆出 |
| `frontend/css/core/layout/avg-studio.css` | structure | AVG 工作台五块面板布局 | tokens | 视觉在 `components/avg-studio.css` |
| `frontend/css/core/layout/perf-stage.css` | structure | 演出台四块面板布局 | tokens | 视觉在 `components/perf-stage.css` |
| `frontend/css/core/layout/rgl-editor.css` | structure | 普通模式源码编辑器布局（行号/高亮/弹层/IPW） | tokens | 视觉在 `components/rgl-editor.css` |
| `frontend/css/core/layout/controls.css` | structure | 共享控件尺寸与排布（按钮/输入/滑块/开关/分段/页签等） | tokens | 必须排在其它骨架之后；后续骨架勿改控件结构 |
| `frontend/css/core/layout/studios.css` | structure | 工作区尺寸（全宽多轨/故事与检查器/双列效果库等，**新增**） | tokens | 与 `components/studios.css` 配合；普通模式网格 |
| `frontend/css/core/layout/composer.css` | structure | 演出台模板编辑面板布局（**新增**） | tokens | 视觉在 `components/composer.css` |
| `frontend/css/core/layout/containers.css` | structure | 容器/候场条与 AVG 工作导航布局（**新增**） | tokens | 视觉在 `components/containers.css` |
| `frontend/css/components/base.css` | components | 页面基底/排版/滚动条/聚焦环/小零件视觉 | tokens | 只用 token，不写死颜色 |
| `frontend/css/components/buttons.css` | components | 文字按钮/图标按钮/播放键/图标栏按钮视觉五态 | tokens | 键盘聚焦环；皮肤可覆盖 `@layer skin` |
| `frontend/css/components/inputs.css` | components | 输入框/下拉/多行/滑块/开关/表单字段视觉 | tokens | — |
| `frontend/css/components/seg.css` | components | 分段控件与面板页签视觉 | tokens | — |
| `frontend/css/components/tip.css` | components | `[data-tip]` 纯 CSS 提示（350ms 悬停） | tokens | opacity 默认/显示同层 |
| `frontend/css/components/feedback.css` | components | Toast/右键菜单/命令面板/新手引导气泡视觉 | tokens | 浮层统一阴影/线 |
| `frontend/css/components/ui-state.css` | components | 统一空态/加载/错误/进度/校验提示视觉（第三十一轮新增） | tokens | 与 `ui-state.js` 配套 |
| `frontend/css/components/modal.css` | components | 模态壳（遮罩/标题/内容/底栏）视觉 | tokens | 内容块在 `dialogs.css` |
| `frontend/css/components/shell.css` | components | 应用外壳视觉（顶栏/状态/面板头/走带/快捷条） | tokens | 三模式共用 |
| `frontend/css/components/workspace.css` | components | 工作区面板外壳视觉（库/舞台/剧本坞/时间轴/检查器） | tokens | 位置尺寸在 layout |
| `frontend/css/core/layout/file-explorer.css` | structure | 内置资源管理器弹窗结构布局（侧栏/工具栏/路径/面包屑/列表/预览/底栏） | tokens | 只许结构属性 |
| `frontend/css/components/file-explorer.css` | components | 内置资源管理器视觉（行选中/目录/类型图标/预览棋盘格/状态/错误） | tokens | 只用 token；`outline:none` 在组件层 |
| `frontend/css/components/stage.css` | components | 舞台预览区视觉（顶条/壳/角标/工具条/提示/空态） | tokens | — |
| `frontend/css/components/stage-pro.css` | components | 专业画布编辑辅助覆盖层视觉（坐标卡/参考线/框选/提示，**新增**） | tokens | 覆盖层不进入导出 |
| `frontend/css/components/gpu-mode.css` | components | GPU 合成层规则（`html[data-gpu="1"]`，**新增**） | tokens | 仅排障关闭；不改布局/数据 |
| `frontend/css/components/timeline.css` | components | 时间轴视觉（标尺/轨道/片段/播放头/吸附线/空态） | tokens | — |
| `frontend/css/components/panels.css` | components | 面板内容视觉（素材库/剧本坞/检查器/源码视图） | tokens | — |
| `frontend/css/components/dialogs.css` | components | 弹窗内部内容块（页签/设置/导出卡/进度/问题/历史/AI/MCP 等） | tokens | 外壳在 `modal.css` |
| `frontend/css/components/echo-normal.css` | components | 普通模式工作台视觉（卡片/左侧/画布属性/IPW/角色差分列表与绿色标题条/底部整条【角色差分】按钮等） | tokens | 共享控件不在此重写 |
| `frontend/css/components/avg-studio.css` | components | AVG 剧本工作台视觉（章节组头中性选中色与片段强调色区分、`N 条` 徽标不换行；已删演出时间轴样式） | tokens | 位置尺寸在 layout |
| `frontend/css/components/script-card.css` | components | 剧本卡片共享视觉 `.mw-card`（共享圆角/边框/左轨/hover/selected/定位高亮、正文富文本/左侧分类小图标/内联编辑），AVG `.avg-blk` 与专业 `.srow` 共用 | tokens | **本轮新增**；不写死颜色；`index.html` 在 avg-studio.css 后加载 |
| `frontend/css/components/perf-stage.css` | components | 演出台四块面板视觉 | tokens | — |
| `frontend/css/components/rgl-editor.css` | components | 源码编辑器视觉（行号/高亮/动作条/联想/查找/IPW） | tokens | 位置尺寸在 layout |
| `frontend/css/components/gallery.css` | components | 活样式指南页面框架（`g-*` 类） | tokens | 只服务 `?gallery=1`/`?shot=buttons` |
| `frontend/css/components/studios.css` | components | 普通模式/工作区外观与 token 覆盖（**新增**） | tokens | 含 `@layer tokens` 的 normal 配色和 `@layer components` 视觉 |
| `frontend/css/components/composer.css` | components | 演出台模板编辑器视觉（**新增**） | tokens | — |
| `frontend/css/components/containers.css` | components | 容器/候场与 AVG 导航视觉（**新增**） | tokens | — |
| `frontend/css/components/atelier.css` | components | 晴窗工作区入口/练习/目标向导/撤销提示视觉 | tokens | — |
| `frontend/css/components/smart-project.css` | components | 智能建项弹窗视觉 | tokens | — |
| `frontend/css/components/avg-tools.css` | components | AVG 写作台/校样视觉 | tokens | — |
| `frontend/css/components/studio-camera.css` | components | AVG 机位校样弹窗视觉 | tokens | 窄窗单列 |
| `frontend/css/components/workbench.css` | components | 拼桌菜单/组件与皮肤局部 | tokens | 含少量 `@layer skin` 规则 |
| `frontend/css/components/reel.css` | components | 镜头本按钮/弹窗视觉 | tokens | — |
| `frontend/css/components/workspace-views.css` | components | 首页/工作区视图显隐与布局（**新增**） | tokens | `body[data-home]` 隐藏工作区；含 structure/skin 小段 |

### 6.5 皮肤包：`frontend/skins/`

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `frontend/skins/index.js` | shared（生成） | 皮肤登记表 `window.MOW_SKINS`（default + skins 元数据） | 由 `tools/ui_skin/skin_registry.py` 生成 | **不要手改**；必须排在 `<link data-skin>` 之后；`--check` 校验是否过期 |
| `frontend/skins/README.md` | docs | 皮肤包制作说明（tokens/组件/增强器/约定/校验） | — | 新增皮肤按此流程 |
| `frontend/skins/_template/skin.json` | config/模板 | 新皮肤元数据模板（id/name/schemes/entry 等） | — | 复制 `_template/` 改名（id 与目录一致） |
| `frontend/skins/_template/skin.css` | 模板 | 皮肤入口模板（只 import tokens/components） | — | `components` 默认注释 |
| `frontend/skins/_template/tokens.css` | 模板 | 皮肤 token 模板（亮/暗必填项） | — | 参考 `css/core/tokens.css` 注释 |
| `frontend/skins/echo/skin.json` | config | 回声工坊皮肤元数据（id echo、light/dark、default true、enhance false） | — | 默认皮肤 |
| `frontend/skins/echo/skin.css` | 皮肤入口 | import `fonts.css` → `tokens.css` → `components.css` | — | 顺序影响层内覆盖 |
| `frontend/skins/echo/fonts.css` | 皮肤 | 思源黑体 @font-face（本机优先，否则附带字体）与等宽回退 | 字体 otf | 字体族在 tokens `--font-ui`/`--font-mono` 引用 |
| `frontend/skins/echo/tokens.css` | 皮肤 tokens | 回声工坊浅/深两套色值（取自原版 GUI_theme.json）与契约 token 映射 | — | 出处/新增决策/对比度见同目录 README |
| `frontend/skins/echo/components.css` | 皮肤 components（`@layer skin`） | 回声视觉层（导航栏/控件/普通模式细节等） | tokens | 只改外观，不动尺寸；唯一例外见 README |
| `frontend/skins/echo/README.md` | docs | 回声皮肤来源/文件/设计决策/验收说明 | — | 色值溯源参考 |
| `frontend/skins/echo/fonts/SourceHanSansCN-Regular.otf` | 资源（二进制） | 思源黑体 CN Regular 字体（SIL OFL 1.1） | — | 二进制字体，未计入源码统计；许可证随附 |
| `frontend/skins/macos/skin.json` | config | macOS 皮肤元数据（light/dark、enhance false） | — | — |
| `frontend/skins/macos/skin.css` | 皮肤入口 | import `tokens.css` → `components.css` | — | — |
| `frontend/skins/macos/tokens.css` | 皮肤 tokens | macOS 浅/深色 token 表（Apple 灰/深空灰/强调蓝） | — | WCAG AA 校验注释 |
| `frontend/skins/macos/components.css` | 皮肤 components（`@layer skin`） | 毛玻璃/圆角/控件/侧栏等视觉 | tokens | 只改视觉/半透明层次 |
| `frontend/skins/macos/README.md` | docs | macOS 皮肤设计特点/文件/维护说明 | — | — |
| `frontend/skins/studio/skin.json` | config | 剪辑台（PR/AE）皮肤元数据（enhance true、light/dark） | — | 唯一启用 enhance 的皮肤 |
| `frontend/skins/studio/skin.css` | 皮肤入口 | import `tokens.css` → `parts/daybreak.css` → `parts/cutroom.css` → `components.css` | — | 合并旧晴窗/暗房组件层以保证 AVG/演出台布局 |
| `frontend/skins/studio/tokens.css` | 皮肤 tokens | PR/AE 色板与旧别名 `--cut-*`/`--sw-*` | — | 近黑分隔/实心灰按钮/近方角 |
| `frontend/skins/studio/components.css` | 皮肤 components（`@layer skin`） | 剪辑台视觉/密度/焦点/滚动条/控件 | tokens | — |
| `frontend/skins/studio/parts/daybreak.css` | 皮肤（历史层） | 旧「晴窗」组件层合并（含 AVG/演出台网格，避免改布局） | tokens | 历史兼容，改时注意与 `components.css` 顺序 |
| `frontend/skins/studio/parts/cutroom.css` | 皮肤（历史层） | 旧「暗房」组件层补充（焦点线/时间轴片段色标等） | tokens | 历史兼容 |
| `frontend/skins/studio/enhance.js` | 皮肤脚本（infra/UI） | `MW.Skin.define` 增强器：studio 提示浮层（悬停延迟/键盘聚焦立即/不抢焦点） | `MW.Skin`、DOM | mount 返回清理函数；只在 `enhance:true` 皮肤加载 |

## 七、工具脚本：`tools/`

### 7.1 顶层脚本与辅助（`tools/*.py`、`tools/*.mjs`、`tools/README.md`）

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `tools/check.py` | script（门禁入口） | 全栈统一检查：ASCII `CARGO_TARGET_DIR`/PATH 探测；皮肤登记/契约 lint/148 项语义契约/发布目录定位/模板·翻转·坐标·规则测试/前端纯领域回归/递归 JS 语法（`frontend/js/**/*.js`）/clippy/workspace lib 测试；`--live` 起临时服务跑无头回归与全皮肤审计；`--build-server` 编译同步 `bin/` | Python 标准库、cargo、node、sys.executable、`release_paths` | **首选门禁**；`--live` 未指定时经 `release_paths.default_server()` 选最新发布目录（或 `MW_TEST_SERVER`） |
| `tools/release_paths.py` | script（辅助） | 发布目录定位：`release_candidates`/`latest_release_dir`/`default_server`/`default_frontend`；优先级 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` > 最新 `bin/摸工坊-*`（需服务+frontend）> 仓库 `frontend/`；按日期→`cloudRun`→mtime→名称排序 | Python | **本轮新增**；浏览器/服务回归共用；可单独运行查看解析结果 |
| `tools/test_release_paths.py` | script（测试） | `release_paths.py` 回归：排序/过滤/环境变量优先级/错误提示 | Python 临时目录 | **本轮新增**；`check.py` 与云端 workflow 运行 |
| `tools/sync_skill.py` | script（维护） | 维护技能同步：`skills/moworkshop-maintenance/` ↔ 用户技能目录（`--check` 只校验，否则安全替换） | Python | **本轮新增**；改技能包后运行并 `--check` |
| `tools/README.md` | docs | 无头测试/截图工具速查（前置服务、ui_test/ui_snapshot/URL 参数） | — | 部分命令写 `python`，本机用 `py -3`；细节以 `docs/testing.md` 为准 |
| `tools/build_rules.py` | script（构建） | 构建共享规则 WASM：`cargo build --offline --locked --release --target wasm32-unknown-unknown -p moworkshop-rules-wasm` → 复制产物到 `frontend/assets/moworkshop-rules.wasm` | cargo、wasm32 target | `--online` 供 CI 安装依赖；`--target-dir` 默认 `E:/mw-build/rules-target`；共享 Rust 改动后必须运行 |
| `tools/rules_harness.mjs` | script（测试辅助） | Node 测试用：加载 `frontend/js/kernel-rules.js` + WASM 到 `MW`，提供 `installRules(MW)` | node:fs/vm、WASM | 被 `.mjs` 规则测试 import；非测试本身 |
| `tools/contract_review.py` | script（契约门禁） | 静态语义契约（当前 148 项）：内核真值字段存在 + 前端消费点走统一入口（字体/精灵分层/语音/常驻坐标/字体路径/行身份淡入/zorder 槽位/MP4 黑白蒙版与 MOV 界面移除/逐槽位过滤/UX/时间轴默认） | Python、读 JS/RS 源码；`_BUNDLES` 合并 feature 子模块 | 改共享规则/前端消费点时同步；第 44 轮新增 `_BUNDLES`（controller → features 目录），读取控制器时合并对应 `.js`/`.rs` 子模块源码，避免拆分后静态契约失效；不替代浏览器回归 |
| `tools/audit_features.py` | script（审计） | 生成源码索引覆盖清单（不宣称 parity；不扫描用户工程） | Python、读源码 | 辅助分析，不是验收门禁 |
| `tools/ci_windows.py` | script（CI/打包） | 用已有 Windows 产物：隔离服务自检（`test_command_zh.mjs`/`script_roundtrip.py`）、桌面 `--self-check`（`MW_UI_READY | windows=1 | port=...`）、创建全新便携目录；不编译/不推送 | Python、已有 exe、Node | `--app/--server/--dest` 需显式或默认 `src-tauri/target/release/...`/`target/release/...`；不覆盖现有目录 |
| `tools/cloud.py` | script（云端） | 本地触发 GitHub Actions：`status`/`shots`（可选 `--full --scenes`）/`build`/`watch`/`download`；只发 API 请求 | Python urllib、GITHUB_TOKEN/GH_TOKEN 或 git remote 凭据 | 不在本地编译/截图；工作流见 `docs/云端流程.md` |
| `tools/cloud_branch.py` | script（云端） | 晴窗 Windows 云构建分支准备：默认列范围；`--publish` 用已有 GitHub 凭据建分支；不读私有资料/不写当前工作树；`--only` 限定补传范围、`--message` 写提交说明、`--branch-prefix` 换分支前缀；上传清单含 `.gitignore`、`README.md`、`skills/**/*.md`、`docs/**/*.md`、前端纯领域测试、`release_paths.py`、`test_editor_ux.py`、`test_editor_fixes.py`、`test_editor_round8.py`、`test_release_paths.py`、`sync_skill.py` | Python、git/gh | 不接受口令参数；谨慎发布；第 44 轮起对 `crates/kernel/src/rgpj.rs` 与 `features/rgpj/tests.rs` 中 `PROJ` 本机路径做云端脱敏（替换为占位路径） |
| `tools/publish_cloud_portable.py` | script（CI 临时） | CI 内便携包 Git 传输交付（REST 配额耗尽时临时方案）；读 `GITHUB_SHA/REPOSITORY/TOKEN`、zip 打包/推送 | Python、环境变量、git | 仅 CI 内部使用；非本地开发工具 |
| `tools/release_update.py` | script（发布） | 构建后发布 GitHub Release + `update-manifest.json`：读 tauri 版本、打绿色版 zip、算 sha256、创建/更新 tag | Python、GITHUB_TOKEN | 由 `build-tauri.yml` 调用；与 `src-tauri/src/updater.rs` 清单格式配套 |
| `tools/make_scene_impact.py` | script（素材生成） | 用 Pillow/ffmpeg 生成模板自带原创黑底冲击光环 `frontend/assets/impact.webm` | Pillow、ffmpeg | 非测试；不依赖外部素材 |
| `tools/script_roundtrip.py` | script（服务回归） | 只读服务：剧本扩展行/标记注释/行号/回声兼容双向往返；`--check-echo` 调本机原版解析函数 | Python 标准库、运行中服务、可选回声源码 | 不写工程；勿用 `python -O`；`--port` |
| `tools/test_headless.py` | script（测试） | 无头 CLI/MCP 契约：31 工具/99 请求、确定性输出、错误码、`ifRevision`、导出/写回/智能建项/重找/配音预检等 | Python、`moworkshop.exe` | 在临时目录运行；无浏览器/HTTP/网络；CI 用 |
| `tools/test_movie.py` | script（测试） | 离线出片回归：选段帧数/音轨/字幕/组合曝光/黑白蒙版双视频与逐槽位过滤（默认黑底/槽位单选/仅背景/全关/缺省背景关闭）/导出路径默认与自定义/回声原生与 Voukoder H.264/HEVC 10bit/GPU 探测回退/异常保护 | Python、CLI+frontend、ffmpeg、Edge/Chrome | 临时目录自制素材；零窗口；需 ffmpeg/Edge |
| `tools/test_relink.py` | script（测试） | 素材找回回归：缺失检测/候选/应用/副本保存/不猜不改原件 | Python、CLI | 临时目录；无需窗口/网络 |
| `tools/test_smart.py` | script（测试） | 智能建项回归：预览/planId/多集/并发/不覆盖/格式识别 | Python、CLI | 无浏览器/桌面/HTTP；临时目录 |
| `tools/test_dubbing.py` | script（测试） | 本机语音/Beats/云端 mock 合成 WAV、切片/音量/回填 | Python、CLI、Windows 语音包（中/英） | 无浏览器/服务/网络 |
| `tools/test_rgpj_copy.py` | script（测试） | `.rgpj` 写回/备份/同名保护（只在临时副本上） | Python、server exe、HTTP | 绝不拿输入工程做写回测试 |
| `tools/test_command_zh.mjs` | script（测试） | 中文指令视图 ↔ 内核语法转换回归（VM 加载 `command-zh.js`，调 `/api/perf/catalog`、`/api/sample`） | Node、运行中服务端口 | `node tools/test_command_zh.mjs <port>`；不保存工程 |
| `tools/test_chat_window.mjs` | script（测试） | ChatWindow 真实画布验收（官方 film_memory + 自建右对齐头像窗） | Node、服务（脚本自起/临时工程）、本机 Edge | 直接找 `msedge.exe`；不依赖固定 8787（看脚本参数） |
| `tools/test_scene_roundtrip.mjs` | script（测试） | 演出模板 v1 未知字段/未来字段往返保留 | Node、WASM、`scene-engine.js` | 纯 Node；`check.py` 运行 |
| `tools/test_scene_flip.mjs` | script（测试） | 模板翻转轨道（x/y 独立、离散切换） | Node、WASM、`scene-engine.js` | 纯 Node；`check.py` 运行 |
| `tools/test_coordinate_contract.mjs` | script（测试） | 坐标 `fit`/`fromClient` 10000 随机往返 + 边界 | Node、WASM、`frame-layout.js`、`rules_harness.mjs` | 纯 Node；`check.py` 运行 |
| `tools/test_kernel_rules.mjs` | script（测试） | 共享规则 WASM 全面断言：revision 源码哈希、textStyle、richText、模板 decode/encode、retime、分组环、翻转、坐标 | Node、WASM、`rules_harness.mjs` | 修改共享 Rust 未重建 WASM 会失败 |
| `tools/test_bubble_font.mjs` | script（测试） | 常驻气泡位置 + 媒体预览字体源码级断言 | Node、读源文件 | 纯 Node；检查关键分支字符串 |
| `tools/test_insert_anchor.mjs` | script（测试） | 剧本插入锚点回归（开头插入不跳末尾） | Node、读 `core.js`/`avg-studio.js` | 纯 Node；源码断言 |
| `tools/test_native_chrome.mjs` | script（测试） | `native-chrome.js` 行为（桌面/浏览器/让路/拖文件） | Node `vm`、读源 | 纯 Node；无浏览器 |
| `tools/test_stage_coordinates.py` | script（测试） | 预览边界/气泡坐标/演出台右键（DPR 1/1.25/2） | Python、Playwright+msedge、`MW_TEST_SERVER/FRONTEND` | 默认经 `release_paths` 选最新发布目录；`check.py --live` 自动跑 |
| `tools/test_stage_editing.py` | script（测试） | 专业画布编辑：坐标可视化/构图/吸附/多选组合/锁定/副屏 | Python、Playwright+msedge、`MW_TEST_*` | 隔离临时工程；默认经 `release_paths` |
| `tools/test_free_workspace.py` | script（测试） | 自由工作区画布位置/拖动/布局 | Python、Playwright+msedge、`MW_TEST_SERVER`、`MW_TEST_FRONTEND`、可选 `MW_TEST_DOC/OUT` | 默认经 `release_paths`；隔离临时工程 |
| `tools/test_drag_gpu.py` | script（测试） | 拖拽视觉（浮签/落点/标签/分隔线/浮窗/舞台实时坐标）+ GPU 开关默认 | Python、Playwright+msedge、`MW_TEST_*` | 临时工程；不改文档断言 |
| `tools/test_echo_layer_order.py` | script（测试） | 普通模式角色预览层序 + 舞台/缩略图逐槽位绘制（zorder/Am/AmS/Bb/BbS、自定义顺序、缺层不画） | Python、Playwright+msedge、`MW_TEST_SERVER/FRONTEND` | 需含最新 `assign_scene_layers`/`EchoOrder` 的服务端；CI `codex-windows.yml` |
| `tools/test_editor_enhancements.py` | script（测试） | 编辑器增强：矩形框+四角手柄、适配画布、无 MOV 选项的 MP4 黑白蒙版/Alpha 图层勾选与逐槽位禁用、10 角色/8 常驻槽位 | Python、Playwright+msedge、`MW_TEST_*` | CI 运行；默认经 `release_paths`；需最新服务端 |
| `tools/test_editor_ux.py` | script（测试） | 编辑器 UX：填充画布/恢复适配前位置/撤销清空；槽位徽标；时间轴图层隐藏/聚焦/持久化 | Python、Playwright+msedge、`MW_TEST_*` | **本轮新增**；CI 运行；默认经 `release_paths` |
| `tools/test_editor_fixes.py` | script（测试） | 编辑器修复回归：AVG 方括号/源码标签/剧本列表/时长文案、专业模式剧本卡片与默认回声工坊主题、素材箱选中不改稿+时间轴右键替换、时间轴定位稳定/Ctrl+K/Delete、背景视频裁切、超级键抠像与循环 | Python、Playwright+msedge、`MW_TEST_*` | **本轮新增**；已加入 CI 与云构建上传清单；默认经 `release_paths`，需新服务端与工作区前端 |
| `tools/test_editor_round8.py` | script（测试） | 第二轮回归：默认主题跟随系统、共享卡片/多角色“旁白，山崎”/右键定位、AVG 下方面板移除、层级轨道展开/全轨道/zorder 排序联动、裁剪删除同步、素材拖入默认 3 秒+左右边缘裁剪 | Python、Playwright+msedge、`MW_TEST_*` | **本轮新增**；已加入 CI 与云构建上传清单；含新旧内核背景/音乐时长验证 |
| `tools/test_editor_round10.py` | script（测试） | 第十轮回归（5 条，每条独立跑、失败截图进 `qa-report/`）：鼠标中键拖动防护、眨眼回神柔边、文字混合选项多重描边、时间轴自定义轨道（层级/排序/图片视频音频）、视频静音与循环（不循环/从头/倒退） | Python、Playwright+msedge、`MW_TEST_*` | **本轮新增**；已加入云端 `editor` 回归组与云构建上传清单 |
| `tools/test_editor_round9.py` | script（测试） | 第九轮回归（8 条）：剧本卡片声音条目、时间轴音效块按实际长度、演出台结尾还原、效果栏目带内置预设、素材库窗口外拖入与右键改名 / 删除、倍速到 3×、右键定位到各自源码、各模式记住自己的位置 | Python、Playwright+msedge、`MW_TEST_*` | 已加入云端 `editor` 回归组 |
| `tools/test_parity_text_prefs.py` | script（测试） | Echo 文本/媒体/偏好对齐：偏好默认值/迁移/旧别名/非法值回退 + Node VM 运行 `preferences.js` | Python、Node、本机 `回声工坊源码参考/` | **本轮新增**；本机对齐验收，不依赖用户工程 |
| `tools/test_workspace_views.py` | script（测试） | 工作区视图切换回归 | Python、Playwright+msedge、`MW_TEST_*` | 隔离服务/临时工程 |
| `tools/test_richtext_rules_ui.py` | script（测试） | 共享规则/文字外观/输入对齐真实浏览器回归 | Python、Playwright+msedge、`MW_TEST_SERVER`（必填）、`MW_TEST_FRONTEND`、`MW_TEST_OUT` | 默认截图输出到 `交接文档/验收截图-...`，建议改临时目录 |
| `tools/test_scene_ui.py` | script（测试） | 演出台翻转轨道真实浏览器回归 | Python、Playwright+msedge、`MW_TEST_*` | 自起临时服务/工程；不复写用户工程 |
| `tools/ui_test.py` | script（测试/无头） | 调本机 Edge `--headless=new --dump-dom` 打开 `?selftest=1`，解析 20 项自检（bootstrap/timeline/editor/clips/inspector/library/stage/控件/模式/选中/网格/更名/导出/无 JS 错误） | Python、Edge、运行中服务（`--base` 默认 8787）、`.ui-test-profile` | 退出码 0/1/2；`--json`/`--selftest-param`；会被 `check.py --live` 调用 |
| `tools/ui_snapshot.py` | script（截图） | 批量 UI 截图（全模式/弹窗/按钮，约 31–32 张 × 皮肤/明暗） | Python、Edge headless、运行中服务 | `--only/--out/--scale/--skin/--theme`；CI cloud-ui 使用 |
| `tools/ui_preview.py` | script（截图） | 皮肤 × 明暗 × 关键视图对照图册（index.html/styles.json/PNG，含计算样式） | Python、Edge、服务、`skin_registry` | `--skins/--themes/--only/--out`；CI cloud-ui 使用 |

### 7.2 工具辅助目录

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `tools/fixtures/easing_contract.json` | 测试数据 | 历史阶段缓动实现基准（`p` 采样点 + 各曲线期望值） | — | 供缓存/规则对照使用；勿随意改数值 |
| `tools/msvc-sdk-path/Cargo.toml` | config（本机辅助） | 独立包 `vswhom`（`publish=false`），供本机缺 CRT 头文件时用 `cargo --config` 选择 SDK 根路径 | — | 非 workspace 成员；解决 Windows SDK 查找 |
| `tools/msvc-sdk-path/src/lib.rs` | script/辅助 | `VsFindResult::search()`：从 `WindowsSdkDir`/`WindowsSDKVersion` 找 `Lib/.../um/x64/kernel32.lib` 与 `rc.exe` | std::env | 仅本机构建辅助，不进入运行产物 |
| `tools/ui_skin/skin_registry.py` | script（门禁/生成） | 扫 `frontend/skins/*/skin.json` 生成 `frontend/skins/index.js`；`--check` 校验登记表过期/皮肤包合规 | Python | 新皮肤/改 skin.json 后必跑；CI `check.py` 首步 |
| `tools/ui_skin/skin_lint.py` | script（门禁） | 样式契约检查六项（层归位/结构纯净/组件纯净/皮肤 token 齐全/迁移收尾/皮肤钩子）；`--strict`/`--warn-as-error` | Python、`cssparse.py` | `check.py` 用严格模式；改 CSS/皮肤必跑 |
| `tools/ui_skin/cssparse.py` | script（库） | 极简 CSS 解析器（规则/嵌套 @ 规则/注释，纯标准库），供 lint/拆层工具 | Python 标准库 | 仅工具内部使用 |
| `tools/ui_skin/css_split.py` | script（留档） | 一次性旧 CSS 拆层工具（structure/legacy 拆分，留档备查） | Python、cssparse | 非日常；不要随意重跑 |
| `tools/ui_skin/css_move_layout_vars.py` | script（留档） | 一次性迁移：移除旧视觉层中布局预算自定义属性（已手写进 budget.css） | Python、cssparse | 留档；非日常 |
| `tools/ui_skin/shot_diff.py` | script（辅助） | 截图像素比对（需 Pillow）；`--a/--b/--out/--top` | Python、Pillow | 改样式前后对比 |
| `tools/ui_skin/ui_audit.py` | script（测试） | 无头 Edge 打开 `?audit=1`，汇总 `ui-audit.js` 结果（对比度/字号/裁切/溢出）；`--live` 起临时服务并指定皮肤/主题 | Python、Edge、服务/`--live` | `check.py --live` 全皮肤运行；`--audit-skin` 单独运行 |
| `tools/ui_skin/ui_a11y.py` | script（测试） | 键盘/动效/窄屏自检（modal-trap/toggle-keys/reduce-motion 等） | Python、Edge、服务 | `check.py --live` 调用 |
| `tools/ui_skin/ui_scene.py` | script（截图） | 交互场景拍照：滑翔提示/Toast/命令面板/右键菜单/空状态等 | Python、Edge、服务 | `--only/--theme/--skin/--js/--out` |
| `tools/ui_skin/ui_live.mjs` | script（截图） | CDP 按真实时间驱动 Edge 截图（动画结束态/超时排查） | Node、Edge | 调试用；非默认门禁 |
| `tools/ui_skin/ui_stage.mjs` | script（截图） | 给剧本+帧列表生成舞台效果拼图（多帧拼图；只改内存剧本） | Node、Edge、服务 | 调演出效果时用；不保存 |
| `tools/ui_skin/REGION_GUIDE.md` | docs | UI 区域划分/样式归属指南 | — | 与 css 分层配套 |
| `tools/ui_skin/换肤手册.md` | docs | 换肤/皮肤开发流程手册 | — | 与 `frontend/skins/README.md` 配合 |

### 7.3 Parity 套件（`tools/parity/`）

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `tools/parity/check_matrix.py` | script（门禁） | 覆盖矩阵门禁：默认拒绝 missing；`--strict` 连 needs_test 也拒 | parity_matrix.json、例外登记 | CI parity.yml |
| `tools/parity/ci_ledger.py` | script（CI） | 把当天 fuzz 结果合并进 `fuzz_ledger.json`（按日期去重、连续全绿天数）；输出 CHANGED 供 workflow 提交 | fuzz_failures.json、git | 由 parity.yml 调用 |
| `tools/parity/compare.py` | script（验收） | Rust ↔ Python 原版对比：产出可被原版解析、字段级差异、剧本/角色计数（7 项） | 运行中服务/`--base`、golden.json、回声源码 | 需 `py -3`/原版参考；本地授权 |
| `tools/parity/e2e_rgpj.py` | script（验收） | 端到端 `.rgpj`：导出→打开→改名→写回（含备份）→原版 Python 再载入 | 运行中服务、回声源码、Node? | 需先启动服务；只在副本上 |
| `tools/parity/echo_oracle.py` | script（基准） | 用回声自身 parser 解析用例，导出结构化 JSON（oracle） | 回声源码/依赖 | 与 ours_oracle/parity_diff 配套 |
| `tools/parity/ours_oracle.py` | script（基准） | 把用例喂给摸工坊 CLI compile，归一成 Echo 同构 JSON | CLI、回声? | 与 echo_oracle 配套 |
| `tools/parity/extract_manifest.py` | script（生成） | 从回声源码 AST 抽机器清单（媒体类型/参数/默认值/指令/正则/类方法）→ `echo_manifest.json` | 回声源码、Python | CI parity.yml |
| `tools/parity/extract_ours.py` | script（生成） | 扫描本仓源码生成 `ours_manifest.json`（与 Echo 清单对齐） | 本仓源码 | CI parity.yml |
| `tools/parity/generate_matrix.py` | script（生成） | 合并 Echo/我方清单与例外登记，生成 `docs/parity-matrix.md` 与 `parity_matrix.json` | manifest、exceptions | CI parity.yml |
| `tools/parity/golden.py` | script（基准） | 回声 Python 原版 → 规范化 JSON 黄金基准（`golden.json`）；记录媒体格式规范化差异 | 回声源码、numpy/pandas? | 迁移验收 ground truth；需原版参考 |
| `tools/parity/keyframe.py` | script（渲染） | 用 Echo 原生 pygame 渲染媒体定义到 PNG（关键帧像素比对用） | pygame、回声源码 | 需显示/库依赖 |
| `tools/parity/media_schema.py` | script（库） | 共享媒体定义归一化 schema（媒体文本 ↔ `{name:{class,args}}`），逐参数比对锚点 | Python | 被 compare/parity_diff/oracle 复用 |
| `tools/parity/parity_diff.py` | script（验收） | 结构化差分：比较 Echo oracle 与摸工坊 oracle 指定字段并写 report | Python | — |
| `tools/parity/merge_fuzz_ledger.py` | script（辅助） | 从 GitHub Actions 最新 parity artifact 读回 fuzz 结果合并进台账 | GitHub API/token、fuzz_ledger | 本地自动化用；CI 用 ci_ledger |
| `tools/parity/refresh_snapshot.py` | script（维护） | 从工作区完整 Echo 源码刷新可入库 `echo_snapshot/` 并可同步写版本锁 | 回声源码、Python | CI 用 `verify_lock.py` 校验 |
| `tools/parity/roundtrip_rgpj.py` | script（验收） | 拿原版 `.rgpj` 原文件“打开→立即写回”，原版 Python 逐段比较 mediadef/chartab/logfile/config | 回声源码、服务/CLI | 最强不丢语义证据；只操作副本/显式路径 |
| `tools/parity/run_cases.py` | script（验收） | 批量跑 Echo ↔ 摸工坊结构化差分用例（`cases/*.json`） | CLI、回声源码、golden | CI parity.yml |
| `tools/parity/run_keyframes.py` | script（验收） | 批量关键帧像素差分（25 用例出图 + Pillow 比对，阈值 0.5%） | pygame/Pillow、回声源码 | CI parity.yml |
| `tools/parity/tae_probe.py` | script（探针） | 用 AST 抽出原版 `RGLSnippets.parse_up_down_stream` 并回放，生成上下文期望 | 回声源码 | 供 `snippets_context.rs` 期望来源注释 |
| `tools/parity/ui_blink.py` | script（验收） | Sprite 眨眼/口型时序语义验收（Playwright + 服务 8796 等） | Playwright/Edge、运行中服务 | CI parity.yml |
| `tools/parity/verify_3projects_full.py` | script（验收） | 三工程完整页面/画布/加载验收（Edge/服务） | Playwright?/Edge、服务 | 本地授权环境 |
| `tools/parity/verify_lock.py` | script（门禁） | 锁定回声源码参考版本：计算/校验全量源码与资源哈希（`echo_source.lock`） | 回声源码、Python | CI parity.yml 首步 |
| `tools/parity/verify_rgpj.py` | script（验收） | 用原版 Python 打开 Rust 导出的 `.rgpj` 并重导三件套，与 golden 逐字符比对 | 回声源码、CLI/服务 | `.rgpj` 写回可信验收 |
| `tools/parity/fuzz.py` | script（测试） | 随机合法参数组合双端差分（默认 200 组；失败写 `fuzz_failures.json`）；CI 夜间跑 | CLI、回声源码/依赖 | CI push 60/夜间 200 |
| `tools/parity/gen_new_media.js` | script（辅助） | 生成新媒体测试用例（Node） | Node | 辅助数据生成 |
| `tools/parity/golden.json` | 测试数据 | 黄金基准（broadcast/parser/media/rgl 等），被 Rust/Parity 测试引用 | — | 大文件；修改需对应原版重跑 |
| `tools/parity/echo_manifest.json` | 数据 | 从回声源码抽取的机器清单（媒体/指令/方法等） | 由 `extract_manifest.py` 生成 | CI 生成/对比 |
| `tools/parity/ours_manifest.json` | 数据 | 我方能力清单（与 Echo 对齐） | 由 `extract_ours.py` 生成 | CI 生成/对比 |
| `tools/parity/parity_matrix.json` | 数据 | 覆盖矩阵机器版（含条目/测试映射/状态） | 由 `generate_matrix.py` 生成 | 对应 `docs/parity-matrix.md` |
| `tools/parity/parity_report.json` | 数据 | 最近一次 parity 报告/汇总 | 由脚本生成 | 查看/归档用 |
| `tools/parity/mapping_overrides.json` | 数据 | Echo ↔ 摸工坊名称/映射覆盖表 | 被生成矩阵使用 | 改映射需同步文档/矩阵 |
| `tools/parity/parity_exceptions.json` | 数据 | parity 已知例外登记（与 `docs/parity-exceptions.md` 对应） | 被 `generate_matrix/check_matrix` 读取 | 新增例外需说明理由/测试 |
| `tools/parity/test_map.json` | 数据 | 清单项 → 测试用例/断言映射（矩阵门禁依据） | 被 `check_matrix` 读取 | 新功能需补映射 |
| `tools/parity/new_media_lines.json` | 数据 | 新增媒体类型/参数的测试用例行 | 辅助生成 | — |
| `tools/parity/fuzz_failures.json` | 数据 | 最近一次 fuzz 失败摘要（date/seed/n/failures） | 由 fuzz 写入、ci_ledger 合并 | 新失败需转回归用例 |
| `tools/parity/fuzz_ledger.json` | 数据 | fuzz 连续全绿台账（按日期） | 由 ci_ledger 维护 | parity.yml 自动提交 |
| `tools/parity/echo_source.lock` | 数据 | 回声源码参考版本锁（哈希清单） | 由 `verify_lock.py --write` 生成 | CI 校验；勿手改 |
| `tools/parity/rust_media_export.txt` | 数据/样例 | Rust 媒体导出文本样例（审计/对比参考） | — | 辅助文件 |
| `tools/parity/cases/`、`tools/parity/golden/`、`tools/parity/echo_snapshot/` | 数据（目录） | 差分用例 JSON（约 25 个）、各用例三份 golden 报告、可入库回声源码/素材快照 | — | 数量多且由工具生成/刷新，按组管理；不逐文件列出 |

## 八、文档：`docs/`

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `docs/README.md` | docs | 文档索引：定位/运行/构建/测试/分层映射/现有文档/维护约定 | — | 本轮新建 |
| `docs/architecture.md` | docs | 轻量六边形 + feature-first 架构：分层、依赖规则、数据流、关键不变量、当前偏离 | — | 本轮新建；架构变更同步 |
| `docs/adr/0001-layered-feature-first.md` | docs | ADR：在现有 Rust workspace + 无打包器 JS 上落地分层/feature-first 的决策与取舍 | — | 本轮新建 |
| `docs/FILE_MAP.md` | docs | 本文件：逐文件维护地图 + 本轮新增模块最终位置（已落地） | — | 本轮新建；持续维护 |
| `docs/testing.md` | docs | 测试地图：工具职责、命令、环境变量、本地坑、聚焦/全量 | — | 本轮新建 |
| `docs/modules/kernel-timeline.md` | docs | 时间轴模块职责/入口/依赖/不变量/测试/扩展点 | — | 本轮新建 |
| `docs/modules/kernel-domain.md` | docs | 领域模型/语法/媒体/共享规则模块文档 | — | 本轮新建 |
| `docs/modules/kernel-layout-richtext-motion.md` | docs | 布局/富文本/运动/互动/演出目录模块文档 | — | 本轮新建 |
| `docs/modules/export-echo.md` | docs | 导出/`.rgpj`/更名/parity 模块文档 | — | 本轮新建 |
| `docs/modules/server-infra.md` | docs | 服务端与基础设施适配模块文档 | — | 本轮新建 |
| `docs/modules/frontend-echo-normal.md` | docs | 普通模式前端模块文档 | — | 本轮新建 |
| `docs/modules/frontend-stage.md` | docs | 舞台/专业画布/模板/演出台/出片模块文档 | — | 本轮新建 |
| `docs/modules/frontend-editor-timeline-dialogs.md` | docs | 剧本坞/时间轴/弹窗/外壳模块文档 | — | 本轮新建 |
| `docs/modules/entrypoints-cli-desktop.md` | docs | CLI/桌面/兼容入口模块文档 | — | 本轮新建 |
| `docs/modules/testing.md` | docs | 模块维度测试策略与组合 | — | 本轮新建 |
| `docs/API.md` | docs | HTTP API、CLI、MCP/JSON-RPC 接口参考 | — | 既有；新增路由/工具以其与源码为准 |
| `docs/STATUS.md` | docs | 历史阶段记录（文件头注明历史） | — | 不作为当前验收结论 |
| `docs/parity-matrix.md` | docs | 回声复刻覆盖矩阵（生成文档） | `generate_matrix.py` | 改 parity 清单后自动生成 |
| `docs/parity-exceptions.md` | docs | parity 已知例外说明 | `parity_exceptions.json` | 新增例外需登记 |
| `docs/parity-semantic-audit.md` | docs | parity 语义审计记录 | — | 历史审计 |
| `docs/云端流程.md` | docs | GitHub Actions 云端截图/构建/下载流程 | `tools/cloud.py` | 本地不占盘方案 |
| `docs/回声工坊完整复刻与迭代提速策划案.md` | docs | 迭代策划背景 | — | 规划参考 |
| `docs/Demo稳定版总策划案-20261225.md` | docs | Demo `0.2.0` 稳定版总策划案与演进路线图（已拍板定稿） | — | 优先回声老用户 / 默认 `echo` / 纯视频定位 |

### 维护技能包：`skills/moworkshop-maintenance/`

> 长期维护手册 / 交接历史 / 排障技能；已镜像到用户技能目录 `C:\Users\12290\.agents\skills\moworkshop-maintenance\` 供后续会话自动加载。仓库内为 canonical 副本；镜像里的仓库相对链接不可解析，查仓库文件时以本目录或绝对路径为准。

| 文件 | 层/类别 | 职责 | 关键依赖 | 备注 |
|---|---|---|---|---|
| `skills/moworkshop-maintenance/SKILL.md` | skill（维护手册入口） | 长期维护技能入口：一页速览、任务路由、硬规则、命令速查、常见故障、参考索引；YAML `name/description` 触发 | 本文件、`docs/architecture.md`、`docs/testing.md`、`references/*.md` | 2026-12-18 新增；用户技能目录有镜像；改后同步镜像 |
| `skills/moworkshop-maintenance/references/architecture-and-files.md` | skill（参考） | 架构分层、目录/HTML 脚本顺序/共享真值/数据流、新代码落点 | `docs/architecture.md`、`docs/FILE_MAP.md` | 维护入口参考 |
| `skills/moworkshop-maintenance/references/domain-rules-and-invariants.md` | skill（参考） | 领域规则与不变量：zorder/槽位、语法/计时/媒体/气泡/导出/透明层/编辑器增强/演出系统/限制错误码 | 领域文档、最新交接 | 改规则前必读 |
| `skills/moworkshop-maintenance/references/development-testing-release.md` | skill（参考） | 本地环境坑、测试矩阵、`check.py`、WASM 构建、云端 Windows 构建/下载/成品核验、发布清单 | `docs/testing.md`、`docs/云端流程.md` | 发版与测试操作手册 |
| `skills/moworkshop-maintenance/references/history-and-decisions.md` | skill（参考） | 2026-12-07→12-18 时间线、取代关系、关键决策、经验教训 | 交接文档 | 查历史取舍与过期说法 |
| `skills/moworkshop-maintenance/references/handoff-index.md` | skill（参考） | 全部 142 个交接 `.md`/`.txt` 文档索引（顶层 77 + 子目录 65）与主题摘要/链接 | `交接文档/` | 全量交接导航；新增交接后同步 |
| `skills/moworkshop-maintenance/references/troubleshooting.md` | skill（参考） | 按症状分诊的故障排查树（WASM/构建/测试/云端/图层/字体/出片/数据/皮肤/Git） | 历史事故与门禁 | 排障时先看 |

## 九、样例与项目数据（非源码，按组说明）

| 路径/组 | 类别 | 说明 |
|---|---|---|
| `projects/雪夜旧宅/project.json`、`projects/无限开拓地带/project.json`、`projects/无限开拓地带-·-第三集/project.json`、各 `media.txt` | 数据 | 内置/示例工程数据，供首屏示例、测试与服务演示；`boardcast_parity`/`echo_rgl_parity` 直接引用 `无限开拓地带-·-第三集`（路径耦合风险）；`projects/.moworkshop/presets.json` 见「根目录说明与数据」 |
| `examples/` | 目录 | 空/示例占位，不计入源码统计 |
| `frontend/assets/` | 资源（排除） | 图片/音频/字体/`moworkshop-rules.wasm` 等；WASM 由 `tools/build_rules.py` 生成，修改共享 Rust 后必须刷新 |
| `bin/`、`交接文档/`、`内部测试/`、`references/`、`UI参考用-禁止删除/`、`回声工坊源码参考/`、`对话演出插件参考/`、`皮肤归档/`、`.build-tmp/`、`.ui-*-profile/` | 排除 | 发布产物/交接资料/参考/归档/测试缓存，不逐个登记 |

## 十、统计与校验

| 分组 | 文件数（不含二进制/排除项） | 说明 |
|---|---|---|
| Rust `crates/**` | 172 | kernel/server/cli/desktop/rules-wasm 源码 + Cargo + tests；含第 44 轮 features/* 子模块、perf 子目录与 server 7 个新顶层模块（较 43 轮 +88） |
| `src-tauri/**` | 12 | 源/配置 + `gen/schemas` 4 个生成 schema（不含图标） |
| `frontend/js` | 167 | 165 个 `.js`（含 vendor 5 个 Spine 运行库与 `.gitattributes`/`spines.json` 2 个附属文件）+ 子目录 share/domain/infra/features；`tools/check.py` 递归 JS 语法检查报 165 个脚本（较 43 轮 +68） |
| `frontend/css` | 58 | core reset/tokens + core/layout + components |
| `frontend/skins` | 23 | 皮肤登记/模板/3 套皮肤；不含二进制字体 |
| `frontend/*.html` | 2 | `index.html`、`movie.html` |
| `.github/workflows` | 5 | CI / Tauri / 云端截图 / 单窗版 / parity |
| `tools/**` | 129 | 顶层工具 74 个文件（63 py + 10 mjs + README）+ 子目录 ui_skin、parity、fixtures（含 `ascent-test.ttf`）、msvc；不含 parity 数据快照 |
| `tests/frontend` | 1 | `test_frontend_domain.mjs`（19 个纯领域用例） |
| `docs/**` | 28 | 本文件 + README/architecture/testing/API/STATUS/云端流程/parity-* + modules 10 + adr + 方案文档 |
| `skills/moworkshop-maintenance` | 7 | `SKILL.md` + `references/*.md` ×6（维护技能包；镜像到用户技能目录，不重复统计） |
| 根目录配置/说明/数据 | 6 | .gitignore/Cargo.toml/Cargo.lock/README/DESIGN/方案 |
| **合计** | **610** | 2026-12-24 第四十四轮复核：crates172 + src-tauri12 + wf5 + js167 + css58 + skins23 + html2 + tools129 + tests1 + docs28 + skills7 + root6 = 610（较 43 轮 454 增加 156：crates +88、frontend/js +68） |

维护建议：

1. 变更文件职责/依赖时更新该行；新增/删除文件后在该目录分组加/删一行，并同步「本轮新增模块最终位置（已落地）」与文末统计。
2. 仅工具生成的数据（`tools/parity/{cases,golden,echo_snapshot}`、`frontend/assets/*`、`src-tauri/gen/schemas/*`、`.build-tmp`、profile）保持按组说明，不逐文件维护。
3. 若后续新增/改名文件（例如在 `frontend/js/shared/`、`frontend/js/domain/`、`frontend/js/features/{stage,echo-normal,timeline,dialogs,editor,avg-studio,perf}/`、`frontend/js/infra/`、`crates/kernel/src/domain/`、`crates/kernel/src/features/{timeline,perf,export,interactive,rgpj,boardcast,echo_log,syntax,snippets,importer}/`、`crates/server/src/`、`crates/server/src/infra/` 内），更新上方「最终文件」列、第 44 轮对应控制器表与文末统计，并同步 `docs/architecture.md`；纯领域前端用例加入 `tests/frontend/test_frontend_domain.mjs`，同时确认 `tools/check.py` 与 `.github/workflows/codex-windows.yml`、`tools/cloud_branch.py` 的上传清单保持一致；拆分类改动需同步 `tools/contract_review.py` 的 `_BUNDLES`。

### Spine 立绘

- `frontend/js/spine-legacy.js` 纯 JS 离线兼容层（`index.html` 与 `movie.html` 共用）：将 Spine 2.1 / 3.0–3.7 JSON（含缺失版本号、2 段版本号、`curve` 数组、`paths`/`ffd`/`draworder`/`flipX`/`inherit*`/`skinnedmesh`）与 Spine 3.4 / 3.5 / 3.6 二进制 `.skel` 规范化为 3.8 JSON，并将 4.x 图集语法（`bounds`/`offsets`/`scale`/`pma`）转换为 3.x `TextureAtlas` 格式。
- `frontend/js/spine-runtimes.js` 识别 JSON 或 SKEL 版本，覆盖 2.1 / 3.0–3.6（兼容转换至 3.8 运行库）以及 3.7、3.8、4.0、4.1、4.2、4.3 原生运行库。
- `frontend/js/spine-portrait.js` 负责配套图集（`.atlas`/`.atlas.txt`/嗅探 `.txt`，最多 64 页，贴图模糊扩展名匹配）、`auto/pma/straight` 预乘 Alpha 模式、组合皮肤、命名附件覆盖、PNG v1/v2、共享纹理、角色时钟、混合动作和物理采样。`frontend/js/stage.js` 和 `frontend/js/scene-engine.js` 接入同一渲染器。
- `frontend/js/spine-studio.js` 和 `frontend/css/components/spine.css` 提供导入、Alpha 模式切换与差分编辑窗口。媒体及角色表提交由 `frontend/js/echo-normal.js` 负责。
- `frontend/js/vendor/spine-webgl.js` 兼容 3.7 / 3.8，`spine-webgl-4.*.js` 按版本在本地加载。来源和校验见同目录 `spine-runtimes.json`，许可见 `frontend/assets/Spine-LICENSE.txt`，回归见 `tools/test_spine.py`、`tools/test_spine_compat.py`。

### Live2D 立绘（PurismCore MIT 开源驱动）

- `frontend/js/vendor/purismcore.js` 来自 [SakuraMotion/PurismCore](https://github.com/SakuraMotion/PurismCore) v1.1.0（`Core-v5`，MIT 许可证，内嵌 WASM，零 Live2D 专有 SDK），支持 Cubism 3.0–5.3 `.moc3`；许可见 `frontend/assets/PurismCore-LICENSE.txt`。
- `frontend/js/live2d-portrait.js` 负责按需懒加载 PurismCore、`.model3.json`/`.moc3`/`.motion3.json`/`.exp3.json`/`.physics3.json`/`.pose3.json`/`.cdi3.json` 解析、WebGL 蒙版 FBO / 混合模式 / 乘叠与滤色 / 直通与预乘 Alpha 渲染、单文件 PNG `mwL2` 封装（与 Spine `mwSp` 同构），供 `stage-assets.js`（预览 / 演出台 / `movie.html` 离线出片）共用。
- `frontend/js/live2d-studio.js` 提供导入、表情/动作批量差分、Alpha 模式切换与参数微调弹窗；入口挂在普通模式立绘页底栏（`Live2D立绘`）。


## 第三十四轮 · 演出与独立编排

`frontend/js/edit-workspace.js` 管理两份编辑内容、行引用与存档。`frontend/js/show-recipes.js` 负责效果组合。`frontend/js/show-hub.js` 与 `frontend/css/components/show-hub.css` 提供组合和多人互动窗口。

## 2026-12-24 补充与复核（第四十三轮及前几轮未登记文件）

> 前几轮新增但尚未并入上方逐文件表的内容集中列在这里；职责/依赖一目了然，后续可继续并入对应分组表。

### 第四十三轮核心新增

| 文件 | 层 | 职责 | 备注 |
|---|---|---|---|
| `frontend/js/domain/font-metrics.js` | domain | sfnt `head`/`hhea`/`OS/2` 字体度量解析；`ascentPx`/`lineHeightPx` 按 FreeType 取整；`MW.FontMetrics` | 必须早于 `core.js` 加载；`stage.js` 的 `baselineOffset` 消费；19 项领域测试覆盖 |
| `frontend/js/domain/echo-text.js` | domain | 回声 Text/RichText 换行（避头尾、手动 `^`/`#`、空行、`line_limit=0`）；`MW.EchoText.lines` | 必须早于 `core.js`；`layoutText` 的 `echoPlain/echoRich` 消费 |
| `tools/test_bubble_echo_parity.py` | test | 8 项浏览器回归：基线/换行/DynamicBubble/裁剪/右键预览/媒体预览 | 自起临时服务/Edge；已进云端 `stage` 组与 `FILES` |
| `tools/fixtures/ascent-test.ttf` | fixture | 由思源黑体子集化的主字体度量夹具（hhea asc=0.88/desc=-0.12、win=1.104/0.308） | 二进制，已加入 `cloud_branch.py` 的 `BINARY` |
| `docs/modules/*.md`、`skills/moworkshop-maintenance/**` | docs | 第四十三轮规则/测试/云端/排障补充 | 通过 `tools/sync_skill.py` 同步镜像 |

### 其它此前未逐行登记的源码/工具/文档

| 分组 | 文件 |
|---|---|
| Rust（kernel） | `crates/kernel/src/features/perf/show.rs`、`crates/kernel/src/features/timeline/preview.rs` |
| Rust（server） | `crates/server/src/emproject_v3.rs`、`logging.rs`、`preview.rs`、`infra/http/routes_ai.rs`、`infra/http/routes_logs.rs` |
| 前端顶层 | `frontend/js/drop-open.js`、`movie-encode-worker.js`、`runtime-log.js`、`sound-studio.js` |
| 前端 domain | `command-docs.js`、`command-languages.js`、`commands.js`、`echo-labels.js`、`font-metrics.js`、`echo-text.js`、`show-syntax.js`、`sound-magic.js`、`system-panels.js` |
| 前端 features | `features/perf/preset-container.js`、`features/stage/interactive-preview.js`、`features/timeline/{clip-editor,quick-jump,tool-rail}.js` |
| 前端 vendor | `vendor/.gitattributes`、`spine-runtimes.json`、`spine-webgl-4.{0,1,2,3}.js`（Spine 许可见 `frontend/assets/Spine-LICENSE.txt`） |
| CSS | `css/components/sound-studio.css`、`css/core/layout/sound-studio.css` |
| 工具/测试 | `tools/cloud_regression.py`、`fetch_ffmpeg.py`、`test_echo_scale_and_ipw.py`、`test_editor_polish.py`、`test_editor_round11.py`～`round17.py`、`test_editor_scroll_gap.py`、`test_ffmpeg_bundle.py`、`test_fixed_preview.py`、`test_long_text_ui.py`、`test_media_kind_badges.py`、`test_preview_realtime.py`、`test_round30.py`、`test_round31.py`、`test_round34.py`、`test_system_containers.py`、`test_bubble_echo_parity.py`、`fixtures/ascent-test.ttf` |
| 文档 | `docs/EMPROJ3单文件便携架构.md`、`原生指令统一语法.md`、`指令语言映射表.md`、`时间轴升级与前瞻架构提案.md`、`架构优化与前瞻演进提案.md`、`演出台防冲突与多人站位及预设容器方案.md` |
| 其它 | `src-tauri/resources/README.txt` |

## 第四十四轮模块化重构（2026-12-24）

> 本轮把前端 7 个巨型控制器和 Rust 10 组大文件按职责拆成子模块，原文件保留为门面/控制器，公共路径/API 不变。前端新增模块全部是经典脚本，挂 `window.MW.Features.<域>.*`，由控制器调用；`frontend/index.html` 与 `frontend/movie.html` 在对应控制器（stage 在 `stage.js` 前）按依赖顺序加载。Rust 子模块通过 `#[path = "features/..."] mod ...;` 挂载，原 `pub use` 保持公共 API；`sequence.rs`、`preview.rs` 等既有挂载保持。

### 前端控制器 → 新增模块

#### 1. `frontend/js/stage.js`（5049→2558 行）+ `frontend/js/features/stage/` 17 个新模块

| 新增模块 | 职责 |
|---|---|
| `stage-assets.js` | 素材查找/缓存：图片记录、通配帧列表、语音包络、Spine/GIF 帧适配与场景预加载（`createStageAssets`） |
| `stage-background.js` | 舞台背景选择：透明棋盘格预览、纯色键、图片/GIF 放置、程序化 painter 分派 |
| `video-frames.js` | 离线渲染视频帧缓存（解码导出的 JPEG 帧）、槽位查找与视频源放置 |
| `video-keying.js` | Ultra Key v2 视频色度抠像（HSV/RGB LUT）、溢色抑制、边缘收缩/羽化与取色 |
| `video-playback.js` | 视频元素生命周期、内置 impact/tone URL、预加载/释放、settle 与末帧保持 |
| `post-fx.js` | 复用离屏缓冲、像素/通道后期效果、镜头叠层、瞬时特效镜头与 22 种转场合成 |
| `scene-effects.js` | Cue 驱动的角色动作（`actFor`）、情绪徽标与粒子系统（前/后层） |
| `sprite-renderer.js` | 动作立绘绘制（位图放置、辉光、镜像、眨眼/口型帧、联动图层、占位剪影） |
| `scene-overlays.js` | 场景覆盖：重掷骰子/HP 框、标题、道具、风格化标题 FX、字幕与构图参考线 |
| `bubble-chat.js` | 聊天历史窗气泡绘制（外框、裁剪滚动消息列表、头像与嵌套气泡） |
| `bubble-dynamic.js` | Echo DynamicBubble 九宫格绘制、拉伸布局度量与头部槽位定位 |
| `bubble-hp.js` | HPLabel 比率解析与主文本/头部槽位的 tile/bar/染色文字绘制 |
| `bubble-samples.js` | 媒体面板、PR 文字 PNG 导出与 DynamicBubble 预览共用的文字/气泡采样辅助 |
| `stage-interaction.js` | 舞台指针/键盘交互：选中、拖动/框选/吸附、中键平移、滚轮缩放、媒体位置写回 |
| `stage-ui.js` | 预览状态徽标（时间/fps/进度）、空场景提示 class 与面包屑标签 |
| `stage-sound-magic.js` | 音效魔术轨道准备、解码音频缓存与 Web Audio 分片调度/试听任务 |
| `stage-sound-tts.js` | 浏览器 SpeechSynthesis 对白朗读（音色表、语速/音高、分集自动跳过、暂停/继续/取消） |

> 既有 4 个模块 `background-painters.js`、`bubble-geometry.js`、`gif-frames.js`、`interactive-preview.js` 保留并继续使用；`stage.js` 负责组合/派发与对外 `MW.Stage` API。

#### 2. `frontend/js/echo-normal.js`（5476→2824 行）+ `frontend/js/features/echo-normal/` 6 个新模块

| 新增模块 | 职责 |
|---|---|
| `props-form.js` | 属性面板 HTML 表单控件（行/下拉/路径/颜色）、文字混合选项编辑器、角色差分属性面板、内联值编辑 |
| `char-page.js` | 角色页模型与差分卡交互：角色组/行查找、立绘/动画解析、差分多选/复制/粘贴/删除/排序/右键菜单、角色/差分重命名、音源选择弹窗 |
| `media-tools.js` | 媒体库工具：批量添加弹窗、外部文件拖放导入、元素复制/粘贴、媒体重命名/广播、属性复制/粘贴、属性弹窗 DOM 绑定 |
| `video-page.js` | 视频媒体页：库列表/搜索/卡片、预览画布、属性面板（播放偏好+Ultra Key）、超级键草稿/绘制/应用、视频重命名/删除、底栏操作、DOM 绑定与视频页签键盘处理 |
| `episodes.js` | 剧本文件（分集）页逻辑：激活剧本页签、新建分集草稿、分集右键菜单、排序/删除与切换/打开分集 |
| `dialogs-io.js` | 普通模式弹窗与 IO：工程设置、导出媒体/剧本菜单、原生文件/路径选择、媒体重定位（找回缺失素材）弹窗与自动检查 |

> 既有 3 个模块 `ipw-geometry.js`、`media-ops.js`、`char-ops.js` 保留；`echo-normal.js` 保留入口与状态 `S`。

#### 3. `frontend/js/timeline.js`（3623→1907 行）+ `frontend/js/features/timeline/` 13 个新模块

| 新增模块 | 职责 |
|---|---|
| `markers.js` | 工程级时间轴打标（`doc.overrides.markers`）规范化、读写、跳转、增删改与编辑弹窗 |
| `layer-mode.js` | 图层显示模式 all/hide/focus（localStorage 持久化）、辅助层判定、标签文案与工具栏下拉同步 |
| `track-state.js` | 轨道停用/锁定与自定义轨道注释 `# mw-track:` 读写、层级 zorder 同步、自定义轨道增删改排序 |
| `hierarchy.js` | 轨道层级树构建（outer/root/flat）、图层槽位键、分组展开状态、筛选/图层过滤、轨道头 gutter HTML |
| `show-syntax.js` | 统一演出指令行（`<fx:id=target:...>`）与 `<at>` 排程参数拆解、时间字段读写、片段几何定位 |
| `timeline-map.js` | 全片导航条（章节/标记跳转、框选缩放视野、返回上一视野）与视口高亮同步 |
| `clip-render.js` | 片段 DOM 模板（clipHTML/裁剪把手）与轨道片段生成（主线/并行轨/事件/视频/章节/对话/图层/立绘/气泡/检定/配音/道具/调整层/特效/标题）；图层内容缓存与调整层空态 |
| `clip-replace.js` | 时间轴片段与素材箱替换：视频行 in/src 改写、行匹配源行回退、可替换判定与替换写回 |
| `selection.js` | 时间轴选中片段定位与高亮、视口滚动稳定、选中片段帧区间解析 |
| `clip-writeback.js` | 片段时长/轨道/起点写回剧本：`<at>` 排程、演出 `time=(start,end)`、覆盖层 duration、左裁 `<wait>` 补偿 |
| `clip-split.js` | 片段裁切/删除：行时间跨度、可裁切行、裁切规格、批量写回（主线等待/非推进视频 `<at>` 补偿）、删除选中片段 |
| `timeline-drop.js` | 素材箱拖入时间轴：落点提示线、插入点/偏移计算、插入剧本行事务、视频/普通素材/音效落位（自定义轨道回调注入） |
| `clip-clipboard.js` | 片段复制/粘贴/Alt 拖拽复制：剪贴板结构、保留覆盖层与排程副本生成、粘贴到播放头 |

> 既有 4 个模块 `library-drop.js`、`clip-editor.js`、`quick-jump.js`、`tool-rail.js` 保留；`timeline.js` 负责渲染/事件编排与写回调用。

#### 4. `frontend/js/dialogs.js`（2845→1412 行）+ `frontend/js/features/dialogs/` 8 个新模块

| 新增模块 | 职责 |
|---|---|
| `export-io.js` | 导出落盘与 10 秒预览录制底层：浏览器/桌面另存为、PR XML 文字轨 PNG 渲染与路径编码、导出清单保存、WebM/MP4 预览录制（含取消与转码）；不承载导出面板 HTML |
| `field-clipboard.js` | 原生右键菜单的字段剪贴板辅助：识别文本输入框、读取选区、复制/剪切/粘贴（含 contenteditable 与降级） |
| `import-dialog.js` | 导入弹窗（回声三件套/聊天日志/xlsx 角色表/打开工程切换），提交前走既有导入与覆盖事务 |
| `settings.js` | 设置弹窗阅读偏好应用、皮肤卡片渲染、设置页控件与 AI 接口表单绑定（HTML 骨架与分页仍在 dialogs.js） |
| `documents.js` | 文档与素材编辑弹窗：角色立绘绑定、媒体定义、角色表、单句演出效果库 |
| `ai-mcp.js` | AI 助手面板（在线模型/离线规则、Diff 补丁应用）与 MCP 工具台（tools/list、tools/call、配置复制） |
| `project-extra.js` | 工程/引导辅助弹窗：剧集选择、新建空白工程、首启引导、关于、创意工坊、视频超级键 |
| `history-problems.js` | 问题清单与历史记录弹窗：定位/删除问题行、跳回历史快照并重编译 |

#### 5. `frontend/js/rgl-editor.js`（1789→953 行）+ `frontend/js/features/editor/` 3 个新模块

| 新增模块 | 职责 |
|---|---|
| `rgl-highlight.js` | RGL 源码行 8 色语法高亮：按 token 规则切分并转义，映射 `rgl-k/m/s/c/r/b/g/o`；中文指令先还原规范标签再着色 |
| `rgl-context.js` | TAE/Tab 补全上下文解析（对齐官方 `parse_up_down_stream`）：按光标前后文本判定 command/角色/差分/互动/特效/定时/全局声音等约 30 个分支 |
| `rgl-completion.js` | 官方 Snippets 数据、项目角色/媒体查询与 Tab 补全候选菜单构建（互动/特效/定时/声音/角色/媒体等全部上下文分支） |

> 既有 `sound-chips.js` 保留（本句声音时长与条目）。

#### 6. `frontend/js/avg-studio.js`（1771→1054 行）+ `frontend/js/features/avg-studio/` 13 个新模块

| 新增模块 | 职责 |
|---|---|
| `code-views.js` | AVG 中栏只读代码视图（Ren'Py / JSON 预览）的 HTML 生成 |
| `help.js` | AVG 快捷键目录补充（全局「?」快捷键表可查）与 AVG 快捷键帮助弹窗 |
| `insert-menu.js` | AVG「插入卡片」七类菜单数据（INSERT_COLS）、弹层绘制、搜索/键盘导航与关闭 |
| `playback.js` | AVG 试播范围计算（当前页签/选中卡片/选中起点）、当前卡片是否在页签内、试播开关判定 |
| `preview-view.js` | AVG 右侧预览面板 DOM 渲染（面板结构/当前句字幕/舞台镜像/时间徽标）及兼容空入口 `setTlView` |
| `tree-view.js` | AVG 左栏剧本树（多剧本列表/章节/片段/搜索/空态/新建片段）DOM 渲染与搜索框输入同步 |
| `navigation.js` | AVG 页签开关、跟随播放自动切页签、卡片单选/多选/范围选与舞台预览联动 |
| `block-ops.js` | AVG 卡片编辑事务（写文本/原文、批量改属性、删除、复制、移动、复制/粘贴卡片与覆盖属性、键盘导航、撤销提示） |
| `actions.js` | AVG 剧本树右键动作（禁用/启用剧本、新建片段、新建目录）、视图循环/切换与高级/基础布局切换 |
| `debug-view.js` | AVG 调试态渲染（左栏调试控制台、中栏大预览）与调试状态栏/只读按钮提示更新 |
| `debug-actions.js` | AVG 调试运行/演出全屏开关与快照恢复、调试日志副本（`debugSnapshot`/`perfSnapshot`/`avgLogs`） |
| `keyboard.js` | AVG 键盘快捷键与 Esc 优先级栈（插入菜单→弹窗→调试/演出全屏→连续对话→专注→清除选中→复制/粘贴/移动等） |
| `events.js` | AVG 模式订阅的 MW 事件（编译/文档/选中/帧推进/舞台重绘/命令语言/剧本切换，以及播放/跟随/模式切换） |

#### 7. `frontend/js/perf-stage.js`（1500→897 行）+ `frontend/js/features/perf/` 7 个新模块

| 新增模块 | 职责 |
|---|---|
| `trial-helpers.js` | 演出台试用行/结尾还原纯辅助：判断哪些行归本句、取演出前的画面状态、算演出实际帧数、生成结尾还原提示、按原文重连试用行号 |
| `library-view.js` | 演出台左栏列表纯渲染：效果筛选行、内置/自存预设归栏、我的预设/我的指令/模板卡片 HTML；只生成行数据与 HTML 字符串，不写 DOM、不绑事件 |
| `preview-view.js` | 演出台中栏预览：锚点/画面来源工具栏、舞台镜像画布、播放/循环/叠加控制与试用条 HTML；只渲染 `viewEl` 并绑定画布/滑块本地事件 |
| `mini-timeline.js` | 演出台底部「本句时间轴」渲染与拖动：台词轨、演出轨、刻度、播放头、重叠片段分多行；拖动写回 `<at>:time=(开始,结束)` 不改演出时长 |
| `preset-store.js` | 演出台预设/指令保存与分享码：当前效果存预设、试用行按顺序存指令；`MOWORKSHOP-PERF1.` 编解码/复制/展示/导入对话框 |
| `param-panel.js` | 演出台右栏参数表单：简单/详细字段（枚举/目标/颜色/文本/数值滑块/PNG 贴图）渲染、试用条与位置切换 HTML、原文行编辑、参数输入/同步/校验事件 |
| `quickbar.js` | 专业模式快捷演出条：内核目录内置指令、我的预设/指令与各类效果渲染为快捷按钮，并维护「插入演出」弹窗（搜索、点击插入走主控制器 `pick`/`quickInsert`） |

> 既有 2 个模块 `preset-container.js`、`restore-at-end.js` 保留。

### Rust 内核/服务门面 → 新增模块

#### 1. `crates/kernel/src/export.rs`（3790→58 行）+ `features/export/` 10 个模块

| 模块 | 职责 |
|---|---|
| `common.rs` | XML 转义/属性转义、路径 URL 编码/解码、XML 反转义、媒体名解析与原始路径还原等公共 helper |
| `script.rs` | 剧本与回声兼容导出：语句拼写、扩展行注释/还原、行演出元数据往返（`export_statement`/`export_rgl`/`echo_ok` 等） |
| `subtitle.rs` | 字幕与台词表导出：SRT 时间码与 CSV |
| `json.rs` | 工程 JSON 与渲染清单导出 |
| `media_probe.rs` | 媒体探测：图片尺寸与 WAV/Ogg/MP3 音频时长 |
| `pr_clip.rs` | Premiere XML 片段与轨道模板拼装 |
| `pr_geom.rs` | Premiere XML 几何与状态比较：立绘几何/关键帧、气泡尺寸与视觉等价判断 |
| `pr_timeline.rs` | Premiere XML 时间轴辅助：断点、片段切分、连续状态合并与音频事件 |
| `pr.rs` | Premiere Pro / FCP7 多轨 XML 导出：轨道分组/顺序、文字素材清单与文件引用去重（`export_premiere_xml*`） |
| `tests.rs` | 导出模块回归测试（从 `export.rs` 移出的原有测试集） |

#### 2. `crates/kernel/src/interactive.rs`（2317→88 行）+ `features/interactive/` 7 个模块

| 模块 | 职责 |
|---|---|
| `config.rs` | 模式/开关枚举、`InteractiveConfig`、座位几何 `seat_coords` |
| `directive.rs` | `<set:*>` / `<interactive:*>` 指令解析与镜像查询 |
| `seats.rs` | 座位占用者、座位切换、进出场与精灵收集 |
| `turn.rs` | 单席/双席与主角模式的发言编排、入座、切换和同句立绘更新 |
| `state.rs` | 场景精灵同步、开关/回位滑动与普通模式应用 |
| `switch.rs` | 台词内中途切换 `\S[...]` 解析与帧定位 |
| `tests.rs` | 互动演出回归测试（从 `interactive.rs` 拆出） |

#### 3. `crates/kernel/src/timeline.rs`（1683→615 行）+ `features/timeline/` 新增 4 个模块

| 新增模块 | 职责 |
|---|---|
| `params.rs` | 时间轴参数与计时能力：设置默认值、切换方法/文字效果解析、对白计时与台词参数 |
| `labels.rs` | 指令标签与文本辅助：截断、旁白判定、分组目标、常驻上限诊断与段落标签 |
| `audio.rs` | 音频与淡入能力：对白声音引用编译、BGM 队列消费、角色语音素材与单句淡入 cue |
| `post.rs` | 编译后处理能力：cue 挂段、对白交叉溶解与放置层延迟切换 |

> 既有 `plan.rs`、`place.rs`、`bubbles.rs`、`effects.rs`、`dispatch.rs`、`dialog.rs`、`preview.rs`、`tests.rs` 保留；`sequence.rs` 仍单独挂载。

#### 4. `crates/kernel/src/rgpj.rs`（1677→181 行）+ `features/rgpj/` 8 个模块

| 模块 | 职责 |
|---|---|
| `values.rs` | RGPJ JSON 值 → RGL 字面量与标识的格式化辅助 |
| `line.rs` | RGPJ 剧本行 → RGL 剧本文本行 |
| `import.rs` | `.rgpj` JSON → 摸工坊工程文档：媒体定义、角色表、剧集选择与剧本行还原 |
| `structs.rs` | RGPJ 结构转换：媒体表、角色表、剧本 → 原版 struct JSON |
| `export.rs` | 工程写回 `.rgpj`：输出原版 JSON 结构，保留其它剧集与未知字段 |
| `episodes.rs` | 剧集维护：读取、顺序调整、删除与备份（`parse_rgpj_value`/`backup_rgpj`） |
| `paths.rs` | 素材路径辅助：相对工程目录解析与允许访问的根目录 |
| `tests.rs` | `.rgpj` 单元测试（模块名 `export_tests`） |

#### 5. `crates/kernel/src/boardcast.rs`（1630→230 行）+ `features/boardcast/` 8 个模块

| 模块 | 职责 |
|---|---|
| `media.rs` | media 侧广播（对应原版 `_boardcast_mediadef` 与各 `_handle_*`） |
| `chars.rs` | chars 侧广播（对应原版 `_boardcast_chartab`） |
| `rgl.rs` | rgl 侧广播（对应原版 `_boardcast_rgl_section_recursive` 各 effect_path） |
| `audio.rs` | Audio 更名时的指令/角色头节奏音引用扫描与改写 |
| `beat.rs` | 节奏音/音效参数与素材名 token 的解析、引用与改写辅助 |
| `normalize.rs` | 三段文本的改了就写回包装与规范化辅助 |
| `validate.rs` | 带前置校验与原子提交的更名辅助 |
| `tests.rs` | 更名广播单元测试（从 `boardcast.rs` 拆出） |

#### 6. `crates/kernel/src/echo_log.rs`（1477→47 行）+ `features/echo_log/` 8 个模块

| 模块 | 职责 |
|---|---|
| `types.rs` | 回声 `RplGenLog` 数据模型与 serde 序列化（对齐原版 section dict） |
| `regexes.rs` | 回声 `RplGenLog` 解析用正则（与原版 `Regexs.py` 一一对应） |
| `fields.rs` | 字段级解析：角色、效果、音效、气泡与位置值表达式 |
| `sections.rs` | 各类型 section 的逐行解析（放置、set/move/table、对白、骰子、血量） |
| `line.rs` | 行级解析入口、行切分与星标计数 |
| `export.rs` | 反向还原：section → RGL 文本（逐字符复刻原版 `export()`） |
| `paths.rs` | 从回声剧本中只读提取带引号声音标记的路径信息 |
| `tests.rs` | `RplGenLog` 解析/还原单元测试 |

#### 7. `crates/kernel/src/syntax.rs`（883→50 行）+ `features/syntax/` 7 个模块

| 模块 | 职责 |
|---|---|
| `modifiers.rs` | 方法修饰符、音效框与设置值的原子解析与字符串化 |
| `dialogue.rs` | 对白角色框、行内气泡与音效/文字效果剥离 |
| `pos.rs` | 位置表达式解析：名字 / 名字[r,c] / (x,y)，可接一次 `+-` 运算 |
| `header.rs` | 声音标签与全局声音指令的行头提取（排版/回声兼容共用） |
| `line.rs` | 单行 `.rgl` 解析：对白、设置、占位、互动、演出与全局指令分派 |
| `entry.rs` | 语法糖展开、整份 `.rgl` 解析与单行解析桥接 |
| `tests.rs` | 剧本语法解析回归测试 |

#### 8. `crates/kernel/src/snippets.rs`（673→40 行）+ `features/snippets/` 4 个模块

| 模块 | 职责 |
|---|---|
| `kind.rs` | `ContextKind` 与 `menu_key` 映射 |
| `patterns.rs` | 上下文判定用正则（逐条照抄原版模式） |
| `context.rs` | `context_of` 光标上下文判定 |
| `menus.rs` | `MenuItem` 与全部联想菜单数据（行命令/设置/值域/富文本/颜色/字号） |

#### 9. `crates/kernel/src/importer.rs`（546→25 行）+ `features/importer/` 5 个模块

| 模块 | 职责 |
|---|---|
| `format.rs` | 导入格式类型与行头识别规则（`LogFormat`/`ChatLine`/`Story`） |
| `clean.rs` | 表情清理、发言清洗与安全字面量转换 |
| `parse.rs` | 聊天日志与对白稿解析 |
| `render.rs` | 生成 `.rgl` 对白与角色表 |
| `tests.rs` | 导入模块回归测试（从 `importer.rs` 拆出） |

#### 10. `crates/kernel/src/features/perf/catalog_build.rs`（2286→343 行）+ `catalog_build/` 13 个数据模块

| 数据模块 | 职责 |
|---|---|
| `lenses.rs` | 画面滤镜：持续生效的镜头感滤镜与聚光/暗角/色调等蒙层 |
| `moods.rs` | 氛围：一键套用的组合画面预设 |
| `flashes.rs` | 瞬时特效：闪白、震屏、冲击波等一次性冲击效果与清除指令 |
| `cameras.rs` | 镜头：推拉摇移、聚焦、抖动与复位 |
| `particles.rs` | 粒子天气：雨雪、花瓣、萤火、星光等持续粒子与停止指令 |
| `curtains.rs` | 幕布：黑场、眼帘与舞台幕的开合 |
| `transitions.rs` | 转场：基础 / 揭示 / 风格化三种分类的换景方式 |
| `acts.rs` | 立绘演出：立绘的小动作、情绪符号与镜像翻转 |
| `texts.rs` | 文字：标题与浮动文字 |
| `videos.rs` | 视频：整屏播放、背景视频、画中画、停止指令与视频参数补齐 |
| `layers.rs` | 自定义轨道：轨道上的图层图片与声音 |
| `audios.rs` | 声音：背景音乐淡入淡出 |
| `flows.rs` | 时间与流程：定时、演出段与后台演出控制 |

#### 11. `crates/kernel/src/features/perf/show.rs`（609→41 行）+ `show/` 4 个模块

| 模块 | 职责 |
|---|---|
| `syntax.rs` | 统一动作语法的底层文本工具：顶层切分、键值拆分、引号解码、元组与数值文本处理 |
| `spec.rs` | 目录参数规格辅助：合并宏/详细参数、合成动作表、主参数与目标支持判断 |
| `expand.rs` | 统一动作展开：`<fx:目录编号=目标>:参数` 校验并映射为目录参数，再借内部渲染得到旧标签/参数体 |
| `render.rs` | 参数 → 统一动作行的生成：目录效果与合成动作（天气/道具） |

#### 12. `crates/kernel/src/features/perf/apply.rs`（577→379 行）+ `apply/` 3 个模块

| 模块 | 职责 |
|---|---|
| `context.rs` | 编译上下文与 cue 构造：`Ctx`/`Open` 以及统一的 `Cue` 生成辅助 |
| `state.rs` | 公共画面状态辅助：镜头滤镜、氛围预设、镜头参数映射/夹取/对准 |
| `paths.rs` | 视频与自定义轨道素材的路径解析：素材名 → 文件路径 |

#### 13. `crates/server/src/lib.rs`（3452→1046 行）+ 7 个新增顶层模块

| 新增模块 | 职责 |
|---|---|
| `project_store.rs` | 本机工程存档（`.emprojects`）读写、封套编解码、批处理与新建/删除集（`save_project`/`save_project_bundle_with_manifest` 等） |
| `project_open.rs` | 打开/导入/检视工程文件（`.emprojects`/`.rgpj`）、登记素材根与生成打开响应 |
| `asset_serve.rs` | 素材白名单解析与静态素材文件服务：`/api/asset`、打包下载与前端静态文件共用 |
| `http_transport.rs` | HTTP 连接处理、Range 分片流式发送与 JSON 响应辅助 |
| `perf_support.rs` | 演出台预设/指令存档、ffprobe 探测与演出参数归一化辅助 |
| `video_list.rs` | 工程目录可用视频列表与离线出片产物识别 |
| `assistant_ops.rs` | 规则式离线助手：按关键词在剧本里插入演出指令或解释功能 |

### 其它变更（第 44 轮）

- `tools/contract_review.py`：新增 `_BUNDLES`（控制器 → feature 目录），读取控制器时合并对应 `.js`/`.rs` 子模块源码，避免拆分后静态语义契约失效；当前 **148** 项契约全部通过。
- `tools/cloud_branch.py`：上传/脱敏时对 `crates/kernel/src/rgpj.rs` 与 `crates/kernel/src/features/rgpj/tests.rs` 的 `PROJ` 本机路径替换为云端占位，不携带私人用例路径。
- `frontend/index.html` / `frontend/movie.html`：按依赖顺序增加 feature 脚本标签（stage 的 17 个新模块均在 `stage.js` 前；其余在各自控制器前；`movie.html` 只加载 stage 相关 feature 脚本）。
- 当前工作区实测口径：`frontend/js` 共 **165** 个 `.js`（`tools/check.py` 递归 JS 语法检查报 165 个脚本）；`tools/contract_review.py` **148** 项通过；`tests/frontend` 1 个 `.mjs`；`tools/fixtures` 2 个夹具（含 `ascent-test.ttf`）。本文件与 `skills/`、`tools/`、`docs/` 计数见文末「统计」。

### 交接与验收口径

- 最新交接（截至本次地图更新）：`交接文档/交接文档-20261224-第四十三轮-气泡文字坐标与字体度量统一与云端回归.md`；上一轮：`交接文档/交接文档-20261223-第四十二轮-PR31合并与云端产物下载.md`。第 44 轮交接文档尚未落盘，如新增请同步本行。
- 维护技能源在 `skills/moworkshop-maintenance/`，镜像在 `C:\Users\12290\.agents\skills\moworkshop-maintenance\`；`py -3 -B tools/sync_skill.py --check` 校验一致。
- 第 43 轮检查：`py -3 -B tools/check.py --no-clippy --no-tests`（JS 97）、`py -3 -B tools/contract_review.py`（148）、`node tests/frontend/test_frontend_domain.mjs`（19）、`py -3 -B tools/test_bubble_echo_parity.py`（8 项）均通过；云端全量通过后产物下载到 `云端交付/`。
- 第 44 轮检查：JS 语法脚本数 **165**（`check.py` 口径）；`tools/contract_review.py` **148** 项通过；`tests/frontend/test_frontend_domain.mjs` 保持不变；文件统计 **610**（见文末「统计」）。

## 第四十五轮 UI/交互重构（2026-12-24）

> 本轮只做前端 UI/交互重构与文档登记，不改 Rust 内核/服务端及共享规则 7 文件；新增 3 个 feature 模块，均按第 44 轮硬规则拆分、在对应控制器之前加载并登记维护文档。

### 新增模块

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/features/library/material-panels.js` | feature（library） | 素材库各页签纯 HTML 渲染：`MW.Features.Library.createMaterialPanels(ctx)` → `castHTML`（角色总立绘折叠树 + 展开头像网格）、`sceneHTML`（场景背景网格）、`audioHTML`（音频直出「背景音乐 / 音效」，去掉重复二级标题）、`styleHTML`（特效箱子：风格包 / 气泡 / 镜头与天气 / 常驻演出特效可插入）、`layersHTML`（当前图层使用预览） | `index.html` 在 `library-files.js` 后、`panels.js` 前；`test_round45_ui_ae.py`、`test_editor_round9.py` |
| `frontend/js/features/composer/timeline-props.js` | feature（composer） | 仿 AE 容器时间轴的逐属性展开行：`MW.Features.Composer.createTimelineProps(ctx)` → `propsFor/tokenOf/parseToken/valueOf/isAnimated/rowsHTML/rowHTML/seed/freeze/legacyTimes`；位置/缩放/旋转/不透明度、图层与已挂载效果参数、调整图层 6 参数；小时钟开启把旧联合关键帧换算为独立轨道（`seed`），关闭删除轨道并把当前值冻结回静态属性（`freeze`） | `index.html` 在 `composer.js` 前；配套 `scene-prop-tracks.js`、`scene-engine.js` |
| `frontend/js/features/stage/scene-prop-tracks.js` | feature（stage） | 可选逐属性关键帧轨道 `MW.Features.Scene.PropTracks`：数据存 `layer.extra.animTracks`（`x/y/s/r/o` 与 `params[键]`），提供 `has/hasAny/get/keysOf/entryOf/evalTrack/apply/setKey/remove/shift/retime`；缓动经 `MW.Rules.call('ease')`；不写该字段时完全沿用旧 `layer.keys` 行为 | `index.html`、`movie.html` 均在 `scene-engine.js` 前加载 |

### 行为、加载顺序与数据兼容

- **加载顺序**：`index.html` 中 `features/library/library-files.js` → `features/library/material-panels.js` → `panels.js`；`features/stage/scene-prop-tracks.js` → `scene-engine.js`；`features/composer/timeline-props.js` → `composer.js`。`movie.html` 中 `cine.js` → `features/stage/scene-prop-tracks.js` → `scene-engine.js`（其余新模块只服务编辑器，不加入 `movie.html`）。
- **`frontend/js/scene-engine.js`**：`pose` 在旧 `keys` 采样结果上叠加 `PropTracks.apply`（`sampleLayers` 遇逐属性轨道逐层回退）；`fx='adjust.layer'` 调整图层作用于绘制顺序位于其下方的全部合成结果，参数 `hue/saturation/exposure/contrast/blur/glow` 存 `layer.p` 且可各自打点；导出 `E.adjustFields`（检查器与 `timeline-props.js` 共用）。`layer.extra.animTracks` 随 `<compose>` data 原样往返，旧 `layer.keys` 兼容不变。
- **`frontend/js/panels.js` / `frontend/index.html`**：`#libTabs` 页签顺序改为 当前图层使用预览 / 角色立绘 / 场景 / 音频素材 / 视频 / 特效箱子；删除「快速插入」与场景页「镜头与天气」分组、特效箱子里的对话框设计入口、音频重复二级标题；常驻演出特效列表点击即可插入当前句；移除演出台 HUD/提示/角标/颗粒装饰。素材库渲染委托 `material-panels.js`，`panels.js` 保留事件/选择/写回编排与 `MW.Panels` 入口。
- **`frontend/js/containers.js` / `frontend/js/composer.js`**：容器界面内置模板条（`data-cm="rackTplOpen:<id>"`，点击走 `useTemplate` 加载内置模板）；时间轴图层行可展开显示属性行与小时钟逐属性关键帧点；新增调整图层按钮（`adjustLayer`，默认 `type='效果'`、`fx='adjust.layer'`、`target=0`）与检查器参数控件。
- **测试**：新增 `tools/test_round45_ui_ae.py`（素材库精简与演出特效插入、容器内置模板填充、AE 逐属性关键帧与 `compose` 往返、调整图层参数与统一调色渲染），已加入 `tools/cloud_branch.py` `FILES` 与 `tools/cloud_regression.py` `editor` 组。
- **统计（第 45 轮增量口径）**：`frontend/js/**/*.js` 165→**168**（+3），`frontend/js/features/` 82→**85**（stage 22、composer 1、library 2、timeline 17、avg-studio 13、echo-normal 9、dialogs 8、perf 9、editor 4），`frontend/index.html` 外链脚本 159→**162**，`frontend/movie.html` 46→**47**，`tools/` 顶层文件 74→**75**（+`test_round45_ui_ae.py`）；未新增 CSS/Rust/文档文件，`docs/` 按 2026-12-24 实际清点为 18 顶层 + 11 modules + 1 adr。第 44 轮其余分组计数保持不变。


## 第四十六轮（2026-12-24）· 互动立绘归一化 / Tab 固定尺寸 / 退场预设

### 新增文件

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/features/stage/portrait-normalize.js` | feature（stage） | 互动立绘几何统一：`MW.Features.Stage.PortraitNorm = {bounds,isEdgeMasked,isNaturalInteractive,manual,effective,geometry,visibleBox,box}`；透明边界采样与 `edgeMasks`、natural 座位底部中心归一化（可见身高 `1000×scale×interactive_scale`）、媒体 `interactive_dx/dy/scale` 手动微调读取 | `index.html`、`movie.html` 均在 `frame-layout.js` 前加载；`test_round46_ui_interactive.py` |
| `tools/test_round46_ui_interactive.py` | script（测试） | 第四十六轮回归：Tab 补全弹窗固定 360×360/说明区 104px、`<设置:默认互动退场>:` 补全与中英映射、互动 natural 立绘归一化/手动 X·Y·缩放持久化、退场 fade/slide/slidefade/replace 全局预设与覆盖回退 | 已加入 `tools/cloud_branch.py` `FILES` 与 `tools/cloud_regression.py` `editor` 组 |

### 修改落点

- `crates/kernel/src/features/interactive/{config,directive,seats,turn,state,tests}.rs` + `interactive.rs` 重导出 + `features/timeline/params.rs`：`ExitMotion`/`resolve_exit_spec`/`exit_method_default/override`、natural 座位锚点统一 `interactive-bottom`、`exit:` 模式编码、直接替换跳过退场帧、默认 `interactive_exit_method_default=slidefade`；新增单测。
- `frontend/js/frame-layout.js` / `frontend/js/features/stage/sprite-renderer.js`：归一化 box/motion/绘制/占位/镜像；`ivState` 解析 `exit:<mode>` 并让退场精灵不再叠加待命 back/down。
- `frontend/js/features/echo-normal/props-form.js` / `frontend/js/echo-normal.js`：Animation/Sprite 属性「互动定位微调」三字段与步进/内联下限。
- `frontend/js/rgl-editor.js` / `frontend/css/core/layout/rgl-editor.css`：Tab 补全弹窗固定 360×360、说明区固定 104 可滚动、列表内部滚动、无文档占位。
- `frontend/js/command-zh.js`、`frontend/js/domain/{command-docs,command-languages}.js`、`frontend/js/features/editor/rgl-{completion,context}.js`：`<设置:默认互动退场>:` 显示/回译、文档、补全、`exit` 参数与 `customExit`。
- `frontend/index.html` / `frontend/movie.html`：在 `frame-layout.js` 前加载 `features/stage/portrait-normalize.js`。
- 统计（第 46 轮增量口径）：`frontend/js/**/*.js` 168→**169**（features stage 22→**23**、features 85→**86**），`frontend/index.html` 外链 162→**163**，`frontend/movie.html` 47→**48**，`tools/` 顶层 75→**76**（+`test_round46_ui_interactive.py`）。

## 第四十七轮（2026-12-24）· 演出台 AE 化前端重构

> 仍为纯前端增量：不改 Rust 内核、服务端与共享规则 7 文件，不需要重建 WASM；数据兼容通过可选字段/复用现有 `layer.extra.animTracks`、`layer.extra.solo`、系统容器与 `<compose>` 原样往返实现。

### 新增模块 / 测试

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/features/composer/scrub-number.js` | feature（composer） | AE 风格可拖拽数值输入：`MW.Features.Composer.ScrubNumber = {bind,evalExpr,parseNumber,format}`；左右拖动按步长增减（Shift 10×、Alt/Ctrl 0.1×），单击保持文本编辑，四则算式 `+ - * / ()` 回车求值并 clamp，统一在松手/回车提交并触发 `scrubstart/scrubpreview/scrubend/scrubdone` | `index.html` 在 `containers.js`/`composer.js` 前加载；`test_round47_stage_ae.py` |
| `frontend/js/features/composer/comp-tabs.js` | feature（composer） | 顶部合成标签栏状态：`MW.Features.Composer.createCompTabs({esc,icon})`；常驻 `首页：容器与模板`，图层标签按 `layer:id` 独立打开/切换/关闭，同步图层改名/删除与每标签播放头 | 同上 |
| `frontend/js/features/composer/rack-hall.js` | feature（composer） | 首页系统交互模板卡片与线框图：`MW.Features.Composer.RackHall = {wireframeHTML,templateCardHTML,groupLabel}`；互动面板生成主位/座位剪影舞台线框，声音/画面/规则生成波形/胶片/滑块线框（悬停 400ms 后 CSS 微动画） | 同上 |
| `frontend/js/features/composer/ae-panels.js` | feature（composer） | 右侧可折叠特效堆栈卡片与动作预设：`MW.Features.Composer.AePanels = {effectFields,effectValue,hasParamAnim,effectCardHTML,motionPresets,motionKeys}`；压缩卡片（折叠/显隐/置前/置后/重置/删除/参数/参数码表）与 `jump/shake/fadeUp/pulse` 预设关键帧生成 | 同上 |
| `tools/test_round47_stage_ae.py` | script（测试） | 第 47 轮回归：首页分区/模板线框悬停/系统模板添加/可拖拽数值与算式；合成标签、图层独奏/混合/父级/重命名/缓动右键菜单、逐属性拖拽单撤销与算式、动作预设/运动路径、八向控制点、滚轮缩放/空格平移、特效堆栈折叠/参数/码表/拖拽排序；旧模板与基础组件纯逻辑 | `tools/cloud_branch.py` `FILES`、`tools/cloud_regression.py` `editor` 组 |

### 行为、加载顺序与数据兼容

- **加载顺序**：`index.html` 在 `scene-engine.js` 后、`containers.js`/`composer.js` 前依次加载 `scrub-number.js` → `comp-tabs.js` → `rack-hall.js` → `ae-panels.js`；`timeline-props.js` 仍保持 `composer.js` 前。`movie.html` 不加载这些编辑器模块（只用共享 `scene-engine.js` 的 solo 过滤，旧工程无 `extra.solo` 时行为不变）。
- **`frontend/js/composer.js`**：新增顶部 `#cmTabsBar` 合成标签（`tabComp/closeComp/openComp`）、`#cmMotionPath` 运动路径、8 个 `.cm-h-*` 缩放/旋转控制点与 `#cmAnchor` 锚点、`#cmViewZoom` 重置视图；画布支持滚轮缩放（50%–400%）与空格/中键拖动平移；时间轴压缩为 26px/23px 行并在图层行加入独奏/锁定/显隐/类型色标/双击改名/混合模式/父级下拉/调整图层按钮；属性行输入改为 `data-scrub`，可拖拽/算式/单撤销；关键帧圆点右键菜单切换缓动或删除；P/S/R/T 展开并定位属性、J/Shift+J 跳关键帧、K 打点；左侧容器/素材箱改为角色树并新增动作预设可拖到画布/时间轴；右侧特效参数改为特效堆栈卡片（复用 `AePanels`）。
- **`frontend/js/containers.js` / 首页模板大厅**：`#crGrid` 分区为「实体容器 / 系统容器 / 系统交互模板」，实体卡保留 `.cr-card` 节点复用与旧选择器；新增 `.cr-status` 已上场绿徽标；系统模板用 `.cr-sys-template` + `.cr-wire-*` 线框，点击走 `sysTemplate:<panelId>` 添加或定位系统容器；系统参数数值输入改为 `data-scrub` 拖动时实时更新 `l.p`/指令预览/互动示意，长说明收进 `?`（`.cr-tpl-help`）；卡片双击进入独立合成标签，详情栏默认宽 328→360。
- **兼容旧测试与旧工程**：保留 `cr-template-card`、`rackTplOpen`、`#crGrid .cr-card` 计数、系统容器 `.cr-card` 与选择器；旧模板不含 `extra.solo`/`animTracks` 时 `SceneEngine.framePlan`/`pose` 与原行为一致；旧 `animate:*` 参数按钮在特效卡片主参数上保留兼容，新参数码表用 `extra.animTracks.params[key]` 独立轨道。
- **基础组件**：可拖拽数值统一用 `ScrubNumber`（`data-scrub` + `data-step`/`min`/`max`）；调整图层沿用第 45 轮 `adjust.layer` + `E.adjustFields`，后续可用逐属性轨道/旧关键帧打点；预设与关键帧双向通过 `motionPresets/motionKeys`（写入 `layer.keys`，可由时间轴继续微调）。
- **统计（第 47 轮增量口径）**：`frontend/js/**/*.js` 169→**173**（+4，均 `features/composer/`：composer 1→**5**、features 86→**90**），`frontend/index.html` 外链 163→**167**，`frontend/movie.html` 48 不变，`tools/` 顶层 76→**77**（+`test_round47_stage_ae.py`）；修改 4 个 CSS 文件（结构层/组件层各 2），未新增 Rust/WASM/文档文件。

## 第五十轮（2026-12-24）· 内核层 Spine/Live2D 统一解析 + MIT PurismCore Live2D + 识图 UI 细节

## 第五十一轮（2026-12-24）· 演出台真 AE 合成工作台 v2

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/features/composer/ae-toolstrip.js` | feature（composer） | AE 专用 32px 工具带（`V/H/Z/W/Y/G/Ctrl+T`）、面包屑、合成元信息及视口叠加开关（安全区/透明格/运动路径） | `index.html` 在 `composer.js` 前加载；`_BUNDLES` 自动覆盖 `features/composer` |
| `frontend/js/features/composer/ae-graph-editor.js` | feature（composer） | 可切换 AE 速度曲线图形编辑器（`∿` / `Shift+F3`）：采样真实速度曲线、填充区、橙色缓动切线手柄、点击切换缓动（单撤销点）、同步播放头 | 同上 |
| `frontend/js/features/composer/ae-panels.js` | feature（composer） | 升级为紧凑平直 AE 效果控件行（斜体 `fx` 开关徽标 + 内联滑条 `data-fx-slider` + 虚线 ScrubNumber） | 同上 |
| `frontend/js/composer.js` | controller | 接入 `#cmToolStrip`、`#cmSafeArea`、`#cmGraphPane`、8 列图层矩阵头与 `#` 行序、缓动沙漏 `⧗` 关键帧（`F9`）、`<details>` 折叠低频区、`H/Z/W/Y` 视口工具模式 | 同上 |
| `frontend/css/{core/tokens,core/layout/composer,components/composer}.css` + `frontend/skins/echo/{tokens,components}.css` | style | 新增 `--cm-pasteboard / --cm-scrub / --cm-kf-blue / --cm-kf-ease / --cm-panel-bar / --cm-well / --cm-row-alt / --cm-row-child / --cm-row-sel`（亮/暗双主题）并严格遵守五层 CSS 纯净性 | `skin_registry.py --check` / `skin_lint.py --strict` |

## 第五十二轮（2026-12-24）· 调整图层收敛 + 素材箱分类树 + 右键定义为容器 + 模板预览替换调参

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/features/composer/media-bin.js` | feature（composer） | AE 风格「容器箱」（`添加角色容器 / 添加背景容器 / 添加常驻立绘容器 / 添加视频容器 / 添加音效容器 / 添加文字容器 / 添加调整图层`），支持点击添加、拖拽插入时间轴上方/中间/下方与落点帧计算（`dropPlacement`） | `index.html` 在 `composer.js` 前加载；`_BUNDLES` 自动覆盖 |
| `frontend/js/features/composer/template-preview-modal.js` | feature（composer） | 模板预览替换调参弹窗 & 时间轴双击容器直达素材库选择器（`open` / `openLayerPicker`）：4 列棋盘格立绘不裁头脚、分类筛选（含道具/已导入/内置并去重 `char:*` 通配占位）、`全部图片` 切换、异步图加载自动重绘预览画布、实时拖动调参 | 同上 |
| `frontend/js/features/composer/layer-groups.js` | feature（composer） | AE 式「模板折叠（真实 `组合` 预合成 / `打开折叠模板` / `解开模板折叠`）」与「整合成文件夹（纯折叠收纳，存于 `layer.extra.folder`，零渲染顺序影响）」，以及分组右键菜单与次级菜单（排列与时间 / 整理与视图 / 色标标签 / 拆分 / 批量文件夹显隐锁） | 同上 |
| `frontend/js/features/composer/fx-console.js` | feature（composer） | FX Console 快捷特效搜索台（`Ctrl+Space` 或时间轴 `fx 控制台` 按钮呼出）：动态索引调整图层/全部 `cat.effects`/`color.*`/动作预设/我的预设，支持中文拼音首字母（如 `sx`→色相、`bhd`→饱和度、`bg`→曝光、`tztc`→调整图层、`zp`→震屏）、模糊匹配与最近使用记录；`Enter` 立即添加、`Shift+Enter` 连续叠加 | 同上 |
| `frontend/js/composer.js` | controller | 接入 `容器箱` 拖拽上/中/下插入、双击容器选材弹窗、Ctrl/Shift 多选、模板折叠作用域面包屑（`‹ 上层`）、纯折叠文件夹行渲染与分组右键菜单 | 同上 |

- **Rust 内核与服务端**：新增 `crates/kernel/src/rig_spine.rs`（32 行薄门面）+ `crates/kernel/src/features/rig_spine/{base64,version,json_norm,binary_reader,binary_att,binary_anim,binary_skel,atlas,tests}.rs`（单模块 68–391 行）与 `crates/kernel/src/rig_live2d.rs`（226 行），`lib.rs` 导出并全部纳入 `rules.rs` `revision()`（同步更新 `tools/test_kernel_rules.mjs` 正则支持子路径与 `tools/contract_review.py` `_BUNDLES`）；在 `crates/kernel/src/rules.rs` 注册 `rig.spine.{detect,normalizeJson,decodeSkel,looksLikeAtlas,parseAtlasPages,normalizeAtlas}` 与 `rig.live2d.{inspectMoc3,inspectModel3}`；`crates/server/src/http_transport.rs` 新增原样二进制端点 `POST /api/rig/spine/decode-skel?version=...`（32 MB 上限、`check_origin()` 校验），绕开 WASM 8 MB 请求限制处理大型 `.skel`。
- **JS 薄桥与 Live2D 模块化**：`frontend/js/spine-legacy.js` 瘦身为纯内核桥接（99 行，零重复解析逻辑），`spine-runtimes.js`（64 行）/ `spine-portrait.js` / `live2d-portrait.js` 统一委托内核解析校验；新增 MIT 开源 `frontend/js/vendor/purismcore.js`（PurismCore v1.1.0 Core-v5，内嵌 WASM，许可证 `frontend/assets/PurismCore-LICENSE.txt`）、`frontend/js/features/live2d/{pack,motion,renderer}.js`（54/166/164 行）、`frontend/js/live2d-portrait.js`（228 行薄控制器，WebGL 蒙版 FBO / 反向蒙版 / 混合模式 / `uPma` 防双预乘 / `mwL2` 单文件 PNG 封装）与 `frontend/js/live2d-studio.js`（227 行导入与编辑弹窗）；`index.html` 与 `movie.html` 同序加载。
- **识图界面优化**：`css/components/timeline.css`（隐藏轨道提示靠右）、`css/core/layout/dialogs.css`（Toast 移至右下角）、`css/core/layout/echo-normal.css`（收紧立绘卡片网格与标尺末项）、`js/avg-studio.js`（单帧演出标「即时」）、`css/core/layout/avg-studio.css` & `css/components/avg-studio.css`（连续对话保留弱化说话人名）、`js/echo-normal.js` / `js/panels.js`（`Spine立绘` + `Live2D立绘` 徽章与按钮）。

## 第五十六轮（2026-12-24）· 演出台面板收敛与 AE 基础图层

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/features/composer/system-template-studio.js` | feature（composer） | 系统交互模板独立编辑台：`MW.Features.Composer.createSystemStudio(ctx)` → `{open,close,isOpen,refresh}`；全屏弹窗 + 左侧参数/指令预览 + 右侧实时预览（互动 `InteractivePreview` / 画面 `SceneEngine` / 声音波形） | `index.html` 在 `ae-panels.js` 后、`containers.js` 前加载；`_BUNDLES` 自动覆盖；`test_round56_stage_ae_cleanup.py` |
| `frontend/js/composer.js` | controller | `inspector` 精简（移除入出点/翻转/关键帧/变换数值/混合/父级下拉）；保留 `adjustmentStack` 图层挂载特效控件堆栈与 `fx N` 角标/`fx 子层` 折叠；`transform.flipX/flipY` 预设定义与效果预设「变换预设」；`solidLayer`/`nullObject` 命令与 `data-solid-color`；时间轴空白区右键走 `buildTimelineMenu` | `index.html` 末尾；`test_round56_stage_ae_cleanup.py`、`test_round47_stage_ae.py`、`test_scene_ui.py` |
| `frontend/js/containers.js` | controller | `sysTemplate`/`sysStudio` 打开系统模板独立编辑台；详情栏新增独立入口；纯色图层卡片/缩略图（`solidColor`）与缺失判断适配 | 同上 |
| `frontend/js/scene-engine.js` | domain | `effect()` 支持 `transform.flipX/flipY` 镜像预设；`content()` 支持 `场景` 纯色 `#rrggbb` 填充；`render()` 对 `extra.nullObject` 组合用小选择框并保留子层父级渲染 | 预览与离线出片共用（`movie.html` 已加载） |
| `frontend/js/features/composer/timeline-props.js` | feature（composer） | `propsFor` 保留挂载 `localEffects` 参数行（AE 图层展开可见挂载特效参数） | 同上 |
| `frontend/js/features/composer/fx-console.js` | feature（composer） | 新增 `transform.flipX/flipY`（水平/垂直翻转）索引、首字母与别名 | 同上 |
| `frontend/js/features/composer/layer-groups.js` | feature（composer） | 新增 `buildTimelineMenu`（AE 式 `新建图层 ▸` 调整/纯色/空对象，`新建预设效果 ▸`）与图层右键「添加预设效果 ▸」 | 同上 |
| `frontend/js/features/composer/template-preview-modal.js` | feature（composer） | 移除零散水平/垂直翻转按钮（`applyTransformToLayer` 保留旧字段兼容） | 同上 |
| `tools/test_round56_stage_ae_cleanup.py` | script（测试） | 第 56 轮回归：系统模板独立编辑台三类预览、AE 图层挂载多特效控件/折叠 fx 子层/开关排序参数区间、翻转预设（效果预设/FX 控制台/右键 + 真实镜像像素）、时间轴空白区右键新建调整/纯色/空对象（父级联动） | `cloud_branch.py` `FILES`、`cloud_regression.py` `editor` 组 |

- **CSS**：`frontend/css/core/layout/composer.css` 新增 `#cmSysStudio` 布局（全屏弹窗/双栏/画布自适应/紧凑字段），`frontend/css/components/composer.css` 新增 token 化视觉（遮罩/面板/按钮/只读指令区/纯色块/聚焦）；`skin_lint --strict --warn-as-error` 0 错误。
- **数据兼容**：纯色图层用 `type='场景' + src='#rrggbb'`（不改内核 `TYPES`）；空对象用 `type='组合' + extra.nullObject`；翻转预设为 `type='效果' + fx='transform.flipX/flipY'`；挂载效果沿用 `layer.target` 与 `adjustmentStack` 右侧多特效控件（时间轴折叠 `color.*` 为 `fx N` 子层，`fx 子层` 可展开）；旧 `layer.flip/flipKeys` 仅保留兼容渲染。

## 第五十七轮（2026-12-25）· 演出台滚动保持 + 按钮清理 + 时间轴标点/跳转/右键（AE 对齐）

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/containers.js` | controller | 修复切换容器跳顶：`reset()` 不再 `gridScroll=0`；`refresh()` 保存/恢复 `#crGrid.scrollTop`；`renderDetails()` 保存/恢复 `#crDetails.scrollTop`；捕获阶段监听 `#crGrid` 滚动持续记录视口 | 原加载顺序；`test_round57_stage_ae.py`、`test_round31.py` |
| `frontend/js/composer.js` | controller | 删除红框 8 个工具按钮（入点/出点/打点/缓动/复制帧/粘贴帧/fx 控制台/fx 子层）及 `fxConsole` 死回调；`inspector()` 保留检查器滚动；时间轴 `fx N` 角标可点击切换 fx 子层；关键帧右键收口 AE 缓动（Easy Ease/Ease In/Ease Out/Linear/Hold/Snap/Bounce，当前项 ✓）；新增标点跳转/编辑、关键帧跳转、逐帧步进、图层移动与入出点定位；播放头拖拽支持时间尺/空白区/`#cmScrubGrip`，拖动时 `cm-scrubbing` + `#cmScrubTip`；`sync` 高亮当前标记 | `index.html` 末尾；`test_round57_stage_ae.py`、`test_round47_stage_ae.py`、`test_round56_stage_ae_cleanup.py` |
| `frontend/js/motion-tools.js` | feature（演出台） | 标记对话框支持名称 + 帧号编辑/删除；标记标签可点击跳转、右键菜单（跳转/编辑/删除）、当前帧高亮；`focus()` 带 `preventScroll` | `composer.js` 注入；`test_round57_stage_ae.py` |
| `frontend/js/features/composer/layer-groups.js` | feature（composer） | 图层右键补「把图层移到播放头 / 跳到图层入点/出点 / 上一关键帧 / 下一关键帧 / 展开收起 FX 子层」；时间轴空白右键补「在此帧添加标记」「上一/下一标记」「展开/收起 FX 子层」 | 同上 |
| `frontend/js/features/composer/ae-graph-editor.js` | feature（composer） | 图形编辑器移除缓动下拉与点击循环切换缓动，只保留速度曲线预览/关键帧定位；改缓动统一走时间轴关键帧右键（含 `[data-g-kf]` 右键） | 同上 |
| `frontend/js/features/composer/timeline-props.js` | feature（composer） | 第 57 轮补充：AE 式「变换」组行（可折叠 + 重置）与属性行 `◀`/秒表/`▶` 关键帧导航（`keyTimes`/`propPrev`/`propNext`）；重置清理独立变换轨道；其余效果参数行保持原样 | 同上 |
| `tools/test_round57_stage_ae.py` | script（测试） | 第 57 轮回归：网格/详情/检查器滚动保持；8 按钮清理与 fx 角标/右键切换子层；关键帧+属性轨道右键缓动菜单与 F9；变换组折叠/重置/属性行 ◀▶ 跳转；标记增删改查/高亮/跳转；J/K、PageUp/PageDown、Shift 步进、Home/End、图层右键时间操作 | `cloud_branch.py` `FILES`、`cloud_regression.py` `editor` 组 |

## 第五十八轮（2026-12-25）· 容器首页归属 + 系统模板 + 我的模板页 + 秒表多点

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/composer.js` | controller | 初始/退出默认 `page='rack'`；顶部三选项卡 `容器设置 / 演出编辑 / 我的模板`；新增 `renderTemplatesPage()` 与 `page:templates`（我的模板独立管理页，点卡片先弹预览而非直接进时间轴）；`save()` 保持当前页；秒表动作加开启/关闭提示与 `.at` 同步 | 原加载顺序；`test_round58_stage_home.py`、`test_round57_stage_ae.py` |
| `frontend/js/containers.js` | controller | 内置演出模板从顶层分区移入 `cr-sec-sys` 的 `.cr-builtin`（标题「系统内置演出模板」）；`group=全部/系统` 无筛选时显示；`group=系统` 无实例时显示模板而非空态；`全部` 空态保留三步开始 | 同上；`test_round58_stage_home.py`、`test_round31.py` |
| `frontend/css/core/layout/containers.css`、`frontend/css/components/containers.css` | style | 新增 `templates` 页面布局与 `.cm-tpl-*` 视觉；`.cr-builtin` 在系统区内的分隔样式 | `skin_lint --strict` 0 错误；`test_round58_stage_home.py` |
| `frontend/css/core/layout/composer.css`、`frontend/css/components/composer.css` | style | 秒表/属性导航图标放大与 `.on/.at` 状态样式 | 同上 |
| `frontend/js/features/composer/timeline-props.js` | feature（composer） | 秒表 title 说明 AE 自动打点语义 | 同上 |
| `tools/test_round58_stage_home.py` | script（测试） | 第 58 轮回归：首次进入=容器首页、内置模板在系统容器区/系统分类、三选项卡更名、我的模板独立页预览弹窗、秒表开启→移动播放头改值自动追加多点→关闭保留静态 | `cloud_branch.py` `FILES`、`cloud_regression.py` `editor` 组 |
| `tools/test_round30.py`、`tools/test_workspace_views.py`、`tools/test_editor_fixes.py` | script（测试） | 同步三选项卡文案、我的模板页入口、内置模板在容器首页系统区验证 | 云端 `editor` 组 |

## 第五十九轮（2026-12-25）· 系统模板区收口 + 剧本入口回首页 + ◆ 当前帧打点

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/containers.js` | controller | `showTpl` 限定 `group===SYS`；其他分类清空模板 DOM；`reset(id,keepGroup)` 在系统模板/系统容器添加后保留分类 | 原加载顺序；`test_round58_stage_home.py`、`round45/47/56` |
| `frontend/js/composer.js` | controller | `edit(line,atFrame)` 默认落容器首页 `page='rack'`；新增 `propKey` 当前帧加/删关键帧；`sync()` 同步 ◆ `.at`；秒表/重置提示与 AE 语义对齐 | 同上；`test_scene_ui.py` |
| `frontend/js/features/composer/timeline-props.js` | feature（composer） | 属性行新增 `◆` 当前帧打点按钮（`propKey:owner:token`）与 tooltip；保留 `◀ 秒表 ▶` | 同上；`test_round58_stage_home.py` |
| `frontend/index.html`、`frontend/css/core/layout/composer.css`、`frontend/css/components/composer.css` | markup + style | 新增 `#i-keyframe` 图标；◆ 按钮布局与 `.at` 状态；重置按钮改 AE 文字式；导航/秒表统一 `--cm-kf-blue` | `skin_lint --strict` 0 错误；`test_round58_stage_home.py` |
| `tools/test_round58_stage_home.py`、`test_round45_ui_ae.py`、`test_round47_stage_ae.py`、`test_round56_stage_ae_cleanup.py`、`test_editor_fixes.py`、`test_scene_ui.py` | script（测试） | 第 59 轮断言：全部首页无模板/系统分类才有、剧本 `edit()` 落 rack、◆ 连打多点与删点；旧测试先点系统分类或显式 `page:edit` | 云端 `editor` 组 |

## 第六十轮（2026-12-25）· 演出台 AE 化全面落地（菜单栏/级联菜单/效果树/预设/项目箱/双层时间尺/双模曲线）

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `frontend/js/dialogs.js`、`css/core/layout/dialogs.css`、`css/components/feedback.css` | shared UI | `MW.showContext` 升级支持递归 `children` 真实级联子菜单、色标 `swatch`、勾选态 `checked` 与键盘左右/Esc 逐级导航（保留 `data-act` 与 `class="ctx-menu"` 契约） | 原加载顺序 |
| `frontend/js/features/composer/ae-menubar.js` | feature（composer） | AE 7 菜单顶栏（文件/编辑/合成/图层/效果/动画/视图）、动态效果分类子菜单与「合成设置」弹窗（`Ctrl+K`） | `index.html` 在 `composer.js` 前 |
| `frontend/js/features/composer/ae-effects-panel.js` | feature（composer） | AE 可搜索折叠「效果与预设」分类树（拼音首字母、`我的动画预设` localStorage CRUD、JSON 导入导出） | 同上 |
| `frontend/js/features/composer/ae-timeline-enhancements.js` | feature（composer） | 时间格式（秒/时间码/帧号）、工作区（`doc.extra.workArea`）、时间伸缩弹窗、反向关键帧、定格、批量缓动、对齐画布纯逻辑 | 同上 |
| `frontend/js/features/composer/{layer-groups,media-bin,timeline-props,ae-graph-editor,ae-panels,fx-console,comp-tabs}.js` | feature（composer） | 原生级联右键菜单（含效果/变换/时间/关键帧/复制粘贴特效）；2 列 AE 项目箱（纯色/空对象/合成/素材速选）；双模图形编辑器（速度图/值图、PropTracks、HTML 清晰 Y 轴、值图拖动）；修复效果卡 `select` 行 label 截断；12 项 `cineAe` 拼音别名 | 同上 |
| `frontend/js/composer.js`、`containers.js`、`scene-engine.js` | controller + engine | 修复 `run()` 同步命令被 `busy` 静默丢弃；挂载 `#cmMenuBar`/双层时间尺+工作区/Shy 过滤/缩放滑条/倍速与分辨率/PNG 截图；`.cm-prop-dot` 水平拖动与 Shift 多选删点；垂直拖层排序；拖效果到悬停图层；系统模板说明文案去代码化；可选 `layer.extra.anchor` 锚点偏移 | 同上；`test_round60_stage_ae_complete.py` |
| `frontend/css/core/layout/composer.css`、`css/components/{composer,containers,atelier}.css` | style | 6 行网格、双层时间尺与工作区、项目箱/效果树/对齐条/弹窗表单、修复 `.cr-status.on` 暗底暗字与 `.sw-beat-label` 重叠 | `skin_lint --strict` 0 错误 |
| `tools/test_round60_stage_ae_complete.py` | script（测试） | 第 60 轮 AE 化端到端回归（菜单栏/三级级联/效果树/预设/项目箱/双层时间尺/双模曲线/关键帧拖拽） | 云端 `editor` 组 + `cloud_branch.py` |


## 第六十二轮（2026-12-25）· AVG 站位以媒体库坐标为基准 + 演出台 AE 刻度/时钟/关键帧 + 默认首页与右键进入时间轴编辑

| 文件 | 层/类别 | 职责 | 加载 / 登记 |
|---|---|---|---|
| `crates/kernel/src/features/timeline/plan.rs`、`timeline.rs` | kernel（timeline） | `# mw-pos:` 升级为 `StageMark`（`dist/pos` + 可选 `dx/dy/scale`）；`apply_station_mark` 以媒体库 `sprite_geom` 基准做相对偏移/缩放（左±192、中左±96；远 ×0.86 上移 40、近 ×1.18；高度底部锚点放大自动护头 24px；自然模式不改 fit/坐标语义） | 原模块；`test_round62_stage_station_ae_entry.py`、内核 `timeline::tests` |
| `crates/kernel/src/features/timeline/dialog.rs` | kernel（timeline） | 站位标记应用改为基于媒体库基础几何副本（忽略上一句运行中 `moved` 坐标），支持显式 `dx/dy/scale` 微调 | 同上 |
| `crates/kernel/src/features/timeline/tests.rs` | kernel tests | 更新站位单测并新增媒体相对基准/显式微调/回声自然模式基准用例 | 云端 `cargo test` |
| `frontend/js/char-stage.js` | feature | `MW.PosState` 支持显式微调解析/写入/清除；`posSectionHTML` 新增媒体基准卡（坐标/缩放/锚点）、统一设置栏（远近层级/左右偏移/位置 X,Y/缩放大小）与 `STATION` 相对常量；`mediaBase/stationSolve/applyStationInput` 与内核同步 | `index.html` 原顺序；`test_round62_stage_station_ae_entry.py` |
| `frontend/js/avg-studio.js`、`frontend/js/panels.js` | controller | AVG/专业检查器接线站位统一设置栏 `change`、恢复基准与网格点击后同步重绘；复用同一 `posSectionHTML` | 同上 |
| `frontend/js/composer.js` | controller | `enter()` 普通进入固定落容器首页 `page='rack'` + 首页合成标签；新增 `editTimeline(line)` 供专业/AVG 右键「进入演出台编辑」直达时间轴（`<compose>` 行关联原模板，普通行打开独立草稿时间轴）；时间尺主/次刻度分层与防重叠、播放头/key 图标同步；时钟双段等宽显示；属性行秒表-导航-菱形图标同步 | `index.html` 末尾；`test_round62_stage_station_ae_entry.py`、`test_round58_stage_home.py`、`test_round60_stage_ae_complete.py` |
| `frontend/js/features/composer/timeline-props.js` | feature（composer） | 属性行改为 AE 顺序：秒表 + 三角上一帧/菱形关键帧/三角下一帧导航；当前帧关键帧实心 `i-keyframe`，非关键帧空心 `i-keyframe-hollow` | 原顺序；`test_round62_stage_station_ae_entry.py`、`test_round58_stage_home.py` |
| `frontend/js/editor.js`、`frontend/js/avg-studio.js`、`frontend/js/timeline.js`、`frontend/js/shared/script-card.js` | controller/shared | 专业/AVG 右键菜单新增/统一「进入演出台编辑」→ `MW.Composer.editTimeline(line)`（专业时间轴片段右键同步改名） | 原顺序；`test_round62_stage_station_ae_entry.py` |
| `frontend/css/core/layout/composer.css`、`frontend/css/components/composer.css`、`frontend/css/components/panels.css`、`frontend/index.html` | style + markup | AE 式时间尺主/次刻度与标签、工作区条与蓝色播放头、深色等宽双段时钟、菱形关键帧（缓动不再裁切成箭头）；新增 `i-kf-prev/i-kf-next/i-keyframe-hollow` 符号；AVG/专业站位统一设置栏样式 | `skin_lint --strict --warn-as-error` 0 错误 |
| `tools/test_round62_stage_station_ae_entry.py` | script（测试） | 第 62 轮回归：AVG 站位媒体基准/远近左右/统一微调/恢复基准/编译一致；AE 刻度/时钟/菱形关键帧/空心实心/秒表三角；舞台首页与专业/AVG 右键直达时间轴 | `cloud_branch.py` `FILES`、`cloud_regression.py` `editor` 组 |
