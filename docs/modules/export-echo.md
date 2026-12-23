# 模块：导出与回声兼容（export-echo）

## 职责

负责把工程导出为各种交付格式，并保持与回声工坊（RplGen Studio）的数据兼容：

- **剧本/工程导出**（`crates/kernel/src/export.rs`）：
  - `export_rgl` / `export_doc_script` / `export_script_text`：`.rgl` 文本导出；`compat=true` 时把回声不识别的扩展行写成 `# [摸工坊扩展] 原行` 注释，重新导入自动还原（`restore_doc_script`/`restore_rgl`）；
  - `export_echo_safe_rgl`：只保留回声可识别语句；
  - `export_srt`：按时间轴生成字幕（`Timeline`）；
  - `export_transcript_csv`：台词表 CSV；
  - `export_project_json` / `export_manifest`：工程 JSON（`.mow.json`）与渲染清单；
  - `export_premiere_xml_with_options` / `export_premiere_xml_with_tracks` / `PremiereTracks`：Premiere Pro / FCP7 多轨工程 XML（视频轨按 `effective_zorder` 逐层发轨：动态立绘 `Am1`–`Am10`、常驻立绘 `AmS1`–`AmS8` 每槽独立轨、常驻气泡 `BbS1`–`BbS8` 每槽独立轨；支持 `forceSplitClip` 与 `tracks` 轨道分组选择：`bg/am/ams/bb/bb_tx/bgm/se/voice`，不勾选的分组不生成轨道）。第四十四轮后 `export.rs` 只保留 58 行门面，实现在 `features/export/*` 并通过 `pub use` 保持原公共路径。
- **离线出片**（`crates/server/src/movie.rs` + `crates/kernel/src/render.rs`）：
  - `/api/movie` / `moworkshop render` 支持整集/选段：`format` 为 `mp4`（H.264 + AAC）、`matte`（**同时导出原视频 `colorPath` 与黑白蒙版 `path` 两个 MP4**，蒙版按图层/逐槽位白剪影，共用同一遍取证与音频）、`mov`（ProRes 4444 透明）、`audio`（MP3/WAV）、`png`（单帧）；`mp4` 可加 `alphaexp` 同时导出 `.alpha.mp4`，可选 `srt`、`layers`（组级 `bg/am/ams/bb/bbs/subtitle/fx` 与逐槽位 `am1..am10/ams1..ams8/bbs1..bbs8`）。透明/蒙版导出默认 `bg=false`，不透明 MP4 默认全部绘制；`outDir` 自定义完整绝对路径，省略时默认导出到当前工程所在目录（未打开工程时回退工程库目录）。`renderer=echo`（默认）为回声工坊原生算法；`renderer=voukoder` 为 Voukoder 风格专业编码（PNG 帧输入，`vkCodec=h264|hevc`，`vkPreset` 对应现代 x264/x265 预设，HEVC 10bit 输出 `yuv420p10le`）；`hwaccels=true` 启用 GPU 高速渲染，运行时探测 NVENC/QSV/AMF 自动选择，不可用时回退软编码。具体选项以界面为准。
- **回声工程 `.rgpj` 往返**（`crates/kernel/src/rgpj.rs`）：
  - `import_rgpj`：读取 JSON（`config`/`mediadef`/`chartab`/`logfile` 多集）→ `ProjectDoc` + 剧集列表/当前集/源路径/根目录；素材仍按原绝对路径引用，原文件不修改；
  - `export_rgpj(doc, base, episode)`：合并当前集与全局 `config`/`mediadef`/`chartab`，保留其它剧集原样；
  - `parse_rgpj_value`、`backup_rgpj`（写回前备份到同级 `backup`）、`media_struct`/`chars_struct`/`log_struct`/`config_struct`（结构转换供 parity/导出使用）、`asset_roots`/`resolve_path`。
- **回声日志逐字段保真**（`crates/kernel/src/echo_log.rs`）：`RglSection` 解析与逐字符 `export_rgl`，用于 parity 黄金基准与 `.rgpj` 回写。
- **更名广播**（`crates/kernel/src/boardcast.rs`）：`rename_media`/`rename_character`/`rename_subtype`/`rename_target` 定向更新 `media`/`chars`/`rgl` 中对素材/角色/差分/气泡目标的引用，返回与 Python 原版对应的计数。
- **服务端入口**（`crates/server/src/infra/http/`，按职责拆分；`lib.rs` 只保留启动/分发）：
  - `routes_core.rs`：`POST /api/export`（`format`: `rgl`/`rgl-echo`（别名 `rgl-safe`）/`rgpj`/`media`/`chars`/`srt`/`csv`/`json`/`manifest`/`xml`（别名 `premiere`）；可选 `compat`/`episode`/`forceSplitClip`）、`POST /api/movie`（离线出片，`action`: `plan`/`start`/`status`/`cancel`，`options` 同 `moworkshop_render` 且必须含 `doc`）、`POST /api/compile`、`POST /api/project/pack` 等；
  - `routes_workshop.rs`：`POST /api/rgpj/open`（打开/切换剧集，返回 `doc`/`summary`/`diagnostics`/`episodes`/`episode`/`sourcePath`）、`POST /api/rgpj/save`（显式写回，先备份到同级 `backup`，`createOnly` 防覆盖同名剧集，返回 `path`/`backup` 等）、`POST /api/rename`、`POST /api/import`（回声三件套/日志/xlsx）、`POST /api/remap`；
  - `get.rs`：`GET /api/media/export`（解析后规范媒体文本）、`GET /api/bootstrap`、`GET /api/media` 等读取接口。
- **Parity 工具链**（`tools/parity/`）：见 `docs/testing.md` 与 `tools/parity/*.py` 文件注释。

## 入口文件

| 文件 | 说明 |
|---|---|
| `crates/kernel/src/export.rs` | 导出能力薄门面（3790→58 行）：用 `#[path = "features/export/..."]` 挂载子模块，`pub use` 保持 `export_*`/`PremiereTracks` 等原公共路径 |
| `crates/kernel/src/features/export/{common,script,subtitle,json,media_probe,pr,pr_clip,pr_geom,pr_timeline,tests}.rs` | 导出实现：`script` 剧本/回声兼容/扩展行往返；`subtitle` SRT/CSV；`json` 工程 JSON/清单；`pr*` Premiere/FCP7 多轨 XML；`media_probe` 图片尺寸/音频时长；`common` XML 转义/路径/媒体查找；`tests` 原导出单测 |
| `crates/kernel/src/rgpj.rs` | `.rgpj` 门面（1677→181 行）：保留 `config_struct`、分集设置合并/读取与 `reorder_episodes`/`delete_episode`；子模块经 `#[path]` 挂载 |
| `crates/kernel/src/features/rgpj/{values,line,import,structs,export,episodes,paths,tests}.rs` | `.rgpj` 值格式化、剧本行还原、导入、结构转换、写回导出、剧集维护/备份、路径与原生/扩展往返测试 |
| `crates/kernel/src/echo_log.rs` | 回声日志门面（1477→47 行）：`pub use` 暴露 `RglSection` 等类型与 `parse_sections`/`export_rgl`/`sound_paths` |
| `crates/kernel/src/features/echo_log/{types,regexes,fields,sections,line,export,paths,tests}.rs` | 回声 section 数据类型/正则/字段解析/行分派/逐字符还原/声音路径/测试 |
| `crates/kernel/src/boardcast.rs` | 更名广播门面（1630→230 行）：保留 `RenameCounts` 与 `rename_media/character/subtype/target/checked` 编排；子模块经 `#[path]` 挂载 |
| `crates/kernel/src/features/boardcast/{audio,beat,chars,media,normalize,rgl,validate,tests}.rs` | Audio/节奏音、chars/media/rgl 三段广播、写回规范化、改名前置校验与测试 |
| `crates/kernel/src/media.rs` | 媒体定义/角色表的规范化导出（`export_media_def`/`export_char_table_tsv`） |
| `crates/kernel/src/render.rs` | 逐帧清单/ffmpeg 编码命令（与离线成片配合，见 `server-infra.md`） |
| `crates/server/src/movie.rs` | 离线出片任务：无头浏览器出帧、混音、MP4/黑白蒙版双视频（原视频+蒙版）/旧兼容 MOV/PNG/音频编码与发布；导出目录 `outDir`/工程目录默认；回声原生与 Voukoder 风格编码、GPU 编码器探测缓存 |
| `crates/server/src/infra/http/routes_core.rs` | HTTP 导出/离线出片/编译/打包路由 |
| `crates/server/src/infra/http/routes_workshop.rs` | HTTP `.rgpj` 打开/写回、导入、重命名、助手路由 |
| `crates/server/src/infra/http/get.rs` | HTTP 读取路由（含 `/api/media/export`、`/api/bootstrap`） |
| `crates/cli/src/main.rs` | `export`/`render`/`import-log`/`episodes`/`validate`/`compile` 等无窗口入口 |
| `frontend/js/dialogs.js`、`core.js`、`movie.js`、`frontend/movie.html` | 导出弹窗、`MW.api.exportDoc` / `MW.api.movie`、离线出片隔离页面与录制/Movie 发起 |

## 依赖

- `export.rs` → `model`、`syntax`（方法/音效字符串化）、`error`；不直接依赖服务端/文件系统（XML/字幕均返回字符串）。
- `rgpj.rs` → `model`、`echo_log`、`media`、`serde_json`。
- `echo_log.rs` → `model`（`Statement`/`StatementKind`/方法/音效/位置类型）、`regex`。
- `boardcast.rs` → `model`、`media`、`syntax`、`echo_log`（引用扫描/改写）。
- 服务端导出路由依赖 `project::compile_doc`（需要时间轴的格式）与 `export`/`rgpj`/`media` 函数。
- 前端导出 UI 依赖 `MW.api.exportDoc` / `MW.api.movie` / `MW.api.rgpjOpen` / `MW.api.rgpjSave`。

## 边界与不变量

1. **`.rgpj` 默认只读，写回显式**：`import_rgpj` 不改原文件；普通保存只写入 `projects/`；只有 `/api/rgpj/save` 会写回原路径，且先 `backup_rgpj` 备份（备份失败中止），再写 `.tmp` 后重命名。`createOnly:true` 时若磁盘已有同名剧集返回 409 `E_EPISODE_EXISTS`。
2. **保留其它剧集与未知结构**：`export_rgpj(doc, Some(base), episode)` 只替换当前集 logfile 与全局 config/mediadef/chartab，其它集保持原值；`base` 缺失字段时按默认生成。`Config` 的 `zorder` 归一为回声默认，不写空数组。
3. **扩展行双向转换**：普通导出保留扩展行原文；回声格式（`rgl-echo` / `export_doc_script(..., true)`）把扩展行变成 `# [摸工坊扩展] 原行` 注释；重新导入/`restore_doc_script` 还原为真实指令并恢复行内设置（`lineSettings`/`Overrides`），行号保持稳定。
4. **格式语义**：
   - `rgl` / `rgl-echo` / `rgpj` 只回内容，不写盘；
   - `media`/`chars` 导出是「解析后再规范导出」，保证与工程真实语义一致（媒体格式会规范化，见 `boardcast.rs` 说明与 parity 记录）；
   - `srt`/`csv`/`json`/`manifest`/`xml` 基于 `Timeline`/`Project` 生成；`xml` 是带媒体链接与关键帧的 Premiere 多轨工程 XML，可按轨道分组勾选过滤；
   - Premiere XML 视频轨按 `normalize_zorder(config.zorder)` / `effective_zorder()` 发轨：旧默认 zorder `BG2,BG1,Am3,Am2,Am1,AmS,Bb,BbS` 自动展开为 `BG2,BG1,Am10…Am4,Am3,Am2,Am1,AmS1…AmS8,Bb,BbS1…BbS8`；动态立绘 `Am1`–`Am10`，常驻立绘 `AmS1`–`AmS8` 每槽独立视频轨，常驻气泡 `BbS1`–`BbS8` 每槽独立底图/文字轨；`zorder` 未显式写出的扩展槽位按 `effective_zorder` 补齐。互动模式重排需处理。
5. **更名广播一致性**：`rename_*` 同时改 `media`/`chars`/`rgl` 三段，返回计数与 Python 原版口径一致；前端不得本地全局字符串替换。
6. **回声默认值已对齐**：当前默认值见 `crates/kernel/src/timeline.rs::settings_default` 与 `crates/kernel/src/model.rs::GlobalOverride::default`——`bg/am/bb_method_default = replace=0`、`tx_method_default = all=0`、`bg/am/bb_dur_default = 10`、`tx_dur_default = 5`、`asterisk_pause = 20`、`secondary_alpha = 60`、`secondary_brightness = 100`、`speech_speed = 220`、`inline_method_apply = both`、`formula = linear`、`auto_hold = 0`（回声无额外句末停留，保持逐帧对齐）。旧文档中的 `cross=18 / asterisk_pause=12 / secondary_alpha=58` 已废弃，不再作为当前默认值。
7. **路径与安全**：导出文件名经 `safe_name`；`/api/asset` 白名单与 `asset_roots` 限制读取；`.rgpj` 写回路径来自当前打开工程（或显式传入并由服务端校验/必须存在），不允许任意路径覆盖用户文件；跨站写/出片请求校验 `Origin`（`403 E_ORIGIN`）。
8. **编码**：文本导出 UTF-8；`.rgpj` 是 JSON；CSV 注意 BOM/引号/换行转义由 `export_transcript_csv` 决定；XML 使用 `esc_attr` 转义。
9. **离线出片格式**：`/api/movie` 与 `moworkshop render` 的 `format` 为 `mp4`（默认）/`matte`（同时输出原视频 `成片-*.mp4` 与蒙版 `黑白蒙版-*.mp4`，结果 `colorPath`/`path`；界面默认替代大体积透明 MOV；选中图层在蒙版输出白色剪影、其余黑色）/`mov`（ProRes 4444 透明，仅留 CLI/API 兼容，界面无此选项）/`audio`/`png`；`mp4` 可加 `alphaexp` 输出 `.alpha.mp4`；`layers` 支持组级与逐槽位开关（`am1..am10`、`ams1..ams8`、`bbs1..bbs8`），`mov`/`matte`/`alphaexp` 默认 `bg=false`，不透明 MP4 默认全部绘制。`movie.js` 在蒙版导出时每帧同时提交完整画面与原视频/蒙版两路帧流，将选中图层 alpha 烘成黑底白剪影；`renderer=echo` 为回声工坊原生算法，`renderer=voukoder` 为 Voukoder 风格专业编码（现代 x264/x265 预设、HEVC 10bit），`hwaccels` 勾选后运行时探测并优先 NVENC/QSV/AMF，失败自动回退软编码。默认导出到当前工程所在目录（工程项目本目录；可用 `outDir` 覆盖为完整绝对路径），不写回工程。

## 测试与验证

Rust 单测/集成：

```bash
CARGO_TARGET_DIR=/tmp/mw-target cargo test -p moworkshop-kernel --lib
cargo test -p moworkshop-kernel --test echo_rgl_parity   # 本机 golden，依赖绝对路径
cargo test -p moworkshop-kernel --test boardcast_parity   # 本机 golden，依赖绝对路径
```

- `export.rs` 单测：`premiere_xml_multi_track_and_force_split`（含自定义 zorder 轨序断言）等。
- `rgpj.rs` 单测：`native_position_refs_remain_executable`、`native_timing_and_portraits_survive_rgpj_roundtrip`、`line_identity_and_fade_survive_rgpj_roundtrip`、`extension_lines_become_marked_comments_and_come_back`、`export_merges_other_episodes` 等。
- `echo_log.rs` / `boardcast.rs` / `media.rs` 单测覆盖字段保真、更名广播各分支、媒体规范化。

端到端回归（需要已启动服务/可执行文件；未指定时会自动选最新 `bin/摸工坊-*` 发布目录，也可用 `MW_TEST_SERVER`/`MW_TEST_FRONTEND` 覆盖）：

```bash
py -3 -B tools/test_headless.py <moworkshop.exe>       # 无头 CLI/MCP 契约（31 tools），含导出与写回保护
py -3 -B tools/script_roundtrip.py --port 8787        # 剧本双向互转（服务需启动）
py -3 -B tools/test_rgpj_copy.py <moworkshop-server.exe> # 在临时副本上测备份/写回
py -3 -B tools/test_movie.py <moworkshop.exe>          # 离线出片回归（MP4/黑白蒙版双视频/自定义导出路径/音频/SRT/逐槽位过滤/Voukoder/GPU 回退等）
py -3 -B tools/test_echo_layer_order.py                # 图层顺序与 10 角色/8 常驻槽位
py -3 -B tools/test_editor_enhancements.py             # 画布适配与 MP4 黑白蒙版/Alpha 图层勾选、逐槽位
py -3 -B tools/test_editor_ux.py                       # 填充/恢复适配、时间轴图层控制、槽位徽标
py -3 -B tools/test_release_paths.py                   # 默认发布目录定位规则
py -3 -B tools/test_command_zh.mjs 8787               # 中文指令视图 ↔ 内核语法
py -3 -B tools/parity/compare.py --base http://127.0.0.1:8787 --golden tools/parity/golden.json
py -3 -B tools/parity/verify_rgpj.py --rgpj <rust导出.rgpj>
py -3 -B tools/parity/roundtrip_rgpj.py --rgpj <原版工程.rgpj> --episode <集名>
py -3 -B tools/parity/run_cases.py                    # Echo ↔ 摸工坊结构化差分
py -3 -B tools/parity/run_keyframes.py                # 关键帧像素差分（需原版 pygame 等）
```

注意：`tools/parity` 大部分脚本需要本机 `回声工坊源码参考/`（或 `tools/parity/echo_snapshot`）及 Python 依赖（numpy/pandas/pygame/pillow 等），运行前看 `tools/parity/*.py` 文件头与 `docs/testing.md`。

## 扩展点

- **新增导出格式**：在 `crates/kernel/src/features/export/` 新建实现（或在 `json.rs`/`subtitle.rs`/`pr.rs` 等同职责模块扩展），由 `export.rs` 门面 `#[path]` 挂载并 `pub use`；服务端 `/api/export` `match format`（`crates/server/src/infra/http/routes_core.rs`）与 `docs/API.md`、MCP `export` schema（`crates/server/src/mcp.rs`）、`frontend/js/features/dialogs/export-io.js`/`core.js` `exportDoc` 白名单同步；加 Rust/前端测试。新增离线出片格式时同步 `crates/server/src/movie.rs`、`moworkshop_render` schema、`frontend/js/dialogs.js`/`features/dialogs/export-io.js`/`movie.js`/`movie.html` 与 `tests`。
- **新增 `.rgpj` 字段/回声能力**：`features/rgpj/{import,export,structs,episodes}.rs` 与 `features/echo_log/*` 结构映射同步，`rgpj.rs` 仅保留门面/分集设置合并；先写往返测试，再改解析；同步 `tools/parity` 用例与 golden。
- **新增更名对象类型**：`features/boardcast/{media,rgl,chars,audio,beat}.rs` 加广播分支，`boardcast.rs` 门面 `rename_media` 分派同步，服务端 `/api/rename` `match kind`；前端调用点（`echo-normal.js`/`features/echo-normal/*`、`rgl-editor.js` 等）同步；补广播计数测试。
- **新增扩展指令标记**：`features/syntax/*` 与 `features/export/script.rs` 的 `echo_ok`/标记逻辑；确保 `restore_doc_script` 往返行号稳定。
- **Parity 对拍**：新增 `tools/parity/cases/*.json` 与 `golden` 更新；参考 `tools/parity/README` 注释和 `tools/parity/check_matrix.py` 门禁要求。

## 第四十三轮（2026-12-24）· 气泡文字导出与已知近似

- 离线出片的绘制仍在 `movie.html` → `stage.js` 的同一 `bubblePlan`/`drawBubble` 路径，因此 `movie.html` 必须加载 `js/domain/font-metrics.js` 与 `js/domain/echo-text.js`（在 `core.js` 之前），并保持 `kernel-rules.js`/字体加载/`readyFrame` 等待逻辑；`test_movie.py` 里的标题字体基线期望已按 Arial 的 FreeType ascender 更新（64px 基线 = 行顶 + ceil(0.905*64)=58，视觉中心 y≈37）。
- 已知近似（不影响在线舞台/预览）：`crates/kernel/src/features/export/pr_geom.rs::dynamic_bubble_target_dims` 仍按近似换行估算 DynamicBubble 在 PR/XML 中的目标框尺寸（1.25 行高、ASCII 宽度近似），未同步本轮精确布局；头文本 `^` 手动前缀经 `normalize_header_text` 规范化后不再携带；RichText 行内 `[fs:N]` 的基线仍按行字号。

## 第四十四轮（2026-12-24）· 导出/回声兼容门面拆分

- 薄门面：`export.rs` 3790→58、`rgpj.rs` 1677→181、`echo_log.rs` 1477→47、`boardcast.rs` 1630→230、`syntax.rs` 883→50、`importer.rs` 546→25；子模块都在 `crates/kernel/src/features/<domain>/`，公共路径通过 `pub use` 保持，原 `tests` 路径不变。
- 加载/门面规则：子模块本身不是独立 crate，不需要 Cargo 配置；在门面文件用 `#[path = "features/..."] mod xxx;` 显式挂载（Rust 默认不会查找同名子目录外的文件）。新增文件必须被门面挂载，否则不会编译；删除/移动文件时同步门面列表与 `tools/contract_review.py::_BUNDLES`。
- 回归基线：`cargo test --locked --workspace --lib --bins`（内核 214 项、server 40 项）、`cargo test --locked -p moworkshop-kernel --test snippets_context`（7 项）、`contract_review.py` 148 项、`test_headless.py`/`test_rgpj_copy.py`/`test_movie.py` 等通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。逐文件职责见 [refactor-module-map.md](refactor-module-map.md)。
