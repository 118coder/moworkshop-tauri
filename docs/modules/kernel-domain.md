# 模块：内核领域层（kernel-domain）

## 职责

`crates/kernel` 的领域/纯规则部分负责所有与运行环境无关的数据模型、解析、装配和共享规则。第四十四轮后 `syntax.rs`、`echo_log.rs`、`boardcast.rs`、`importer.rs`、`snippets.rs` 等为薄门面（25～230 行），实现分别拆到 `crates/kernel/src/features/<domain>/*.rs`，通过 `#[path]` 挂载并用 `pub use` 保持 `crate::<模块>::*` 公共路径与测试路径不变：

- `model.rs`：核心结构（`ProjectDoc`、`Project`、`Config`、`Overrides`、`MediaObject`、`CharacterTable`、`Statement`/`StatementKind`、`Timeline`/`Segment`/`Scene`、`PlacementTransition`/`CrossTransition`/`AudioEvent`、`EfError` 相关类型等）及图层槽位常量/纯函数重导出；新增转场/音频字段均 `#[serde(default, skip_serializing_if...)]` 兼容旧 JSON。
- `domain/layers.rs`：纯领域图层规则（无 serde/网络/渲染依赖）：`ECHO_DEFAULT_ZORDER`、槽位上限（动态 10、常驻立绘 8、常驻气泡 8）、`dynamic_actor_layer`/`persistent_actor_layer`/`persistent_bubble_layer`、`normalize_zorder`、`effective_zorder`。由 `model.rs` `pub use` 重导出，保持 `moworkshop_kernel::model::*` 公共路径。
- `syntax.rs`：`.rgl` 剧本语法解析（`parse_rgl_with_diags`、`parse_rgl`、`parse_method`、`parse_sound`、`parse_pos_expr`、`expand_sugar`、方法/音效字符串化）。语法糖 `@say/@bg/@wait/@bgm` 先展开。
- `media.rs`：媒体定义 `.txt` 与角色表 `.tsv` 的解析/导出（`parse_media_def_with_diags`、`export_media_def`、`parse_char_table_tsv`、`export_char_table_tsv`、文件路径扫描 `media_paths`、类型默认参数等）；支持嵌套实例（`Main_Text=Text(...)`/`Pos(...)`）解析/导出、单参 `Pos(100)`、`PosGrid` 校验警告 `W_POSGRID`、重复定义后者覆盖保留首位置 `W_MEDIA_DUP`、未定义引用 `W_MEDIA_UNDEF`、参数顺序/过多 `W_MEDIA_POS_ORDER`/`W_MEDIA_ARG`。
- `project.rs`：`ProjectDoc` → `Project` 装配（`parse_doc`）、`compile_doc`、`remap_overrides`（行改动后按内容对齐覆盖层）、内置示例与故障排查示例（`sample_doc`、`troubleshooting_doc`）。
- `echo_log.rs`：回声 `RplGenLog` 的逐字段保真解析（`RglSection`）与逐字符还原（`export_rgl`），含 `sound_paths` 等辅助。
- `rules.rs`：原生服务与浏览器 WASM 共享的项目规则（JSON 协议：`catalog`、`finite`、`textStyle`、`richText`、`decode`/`encode`、`ease`、`pose`、`flipState`、`frame`、`validateGroups`、`setKey`/`setFlipKey`/`trimFlipKeys`、`retime`/`retimeRegion`/`retimeTime`、坐标操作）；`revision()` 对 `rules.rs`/`richtext.rs`/`layout.rs`/`model.rs` 做 FNV-1a 哈希。
- `boardcast.rs`：更名广播（`rename_media`/`rename_character`/`rename_subtype`/`rename_target`），返回与 Python 原版对应的计数。
- `importer.rs`：聊天记录/对白稿格式识别与转 RGL/角色表（QQ 导出、QQ 频道、QQ 复制、海豹骰、RGLoid、FVTT、尖括号发言、渲染文本等，`LogFormat`/`parse_story`/`parse_log`/`to_rgl`/`to_char_table`）；对齐 Echo：`remove_emojis()` 去表情/变体/ZWJ/肤色/键帽、Rendered 身份用姓名忽略旧括号 id、RGLoid 名字清理后缀、`clean_speech()` 多行 `#` 与引号/反斜杠移除、角色表按发言频次降序且 `SpeechRate/PitchRate` 默认 0。
- `formulas.rs`：7 种缓动曲线（`linear`、`quadratic`、`quadraticR`、`sigmoid`、`right`、`left`、`sincurve`）与序列生成。
- `snippets.rs`：TAE 文本联想引擎（`context_of` 对齐原版 `parse_up_down_stream`，菜单数据/选项）。
- `smart.rs`：智能建项的纯数据规划（`plan`，文本/格式/模板/分集方案），不直接写盘。
- `error.rs`、`lib.rs`：统一诊断类型与 `Build`/`build`/`summary`/`catalog` 门面。
- `sequence.rs`：时间轴序列子模块（见 `kernel-timeline.md`）。

## 入口文件

- 公共库门面：`crates/kernel/src/lib.rs`（`pub mod ...`、`build(doc)`、`summary(build)`、`catalog()`）。
- 数据类型：`crates/kernel/src/model.rs`（含 `pub use crate::domain::layers::*` 重导出）。
- 纯领域目录：`crates/kernel/src/domain/mod.rs`、`crates/kernel/src/domain/layers.rs`（已落地；当前承载图层规则并由 `model.rs` 重导出 `moworkshop_kernel::model::*` 公共路径）。
- 语法/日志/更名/导入/联想门面：`syntax.rs` + `features/syntax/*`、`echo_log.rs` + `features/echo_log/*`、`boardcast.rs` + `features/boardcast/*`、`importer.rs` + `features/importer/*`、`snippets.rs` + `features/snippets/*`（均由门面 `#[path]` 挂载）。
- 共享规则协议：`crates/kernel/src/rules.rs`。
- 测试：各文件内 `#[cfg(test)]` + 子模块 `features/<domain>/tests.rs` + `crates/kernel/tests/`（见下）。

## 依赖

- 仅使用 workspace 纯库：`serde`、`serde_json`（`preserve_order` 特性必须保留，媒体参数顺序重要）、`regex`、`thiserror`；`domain/layers.rs` 只用标准库。
- 模块内关系：
  - `project` → `syntax` / `media` / `model`；
  - `export` → `model` / `syntax` / `media`；
  - `timeline` → `model` / `layout` / `motion` / `perf`；
  - `rules` → `richtext` / `layout` / `model`（`revision` 覆盖这四个文件）；
  - `rgpj` → `model` / `media` / `echo_log` 等；
  - `smart` → `importer` / `project` / `rgpj`。
- 领域层**不得**依赖 `crates/server`、`crates/cli`、`src-tauri`、`crates/rules-wasm`。

## 边界与不变量

1. **单一剧本真值**：`ProjectDoc.rgl` 是原文；`media`、`chars`、`overrides`、`portraits` 是独立表/层。`Project` 由 `parse_doc` 装配，编译不改源文本；`remap_overrides` 在编辑剧本后按稳定身份/内容迁移覆盖层。
2. **两套媒体类型名单不能混用**：`model.rs` 的 `RE_mediadef`（19 类，媒体文件可写白名单，含 `BuiltInAnimation`，不含 `HitPoint`/`Dice`/`Prop`）与运行时 `Media_type`（20 类，含动态生成的 `HitPoint`/`Dice`）不同；不要往媒体定义里凭空加内部类型。
3. **JSON 参数顺序**：`serde_json` 开启 `preserve_order`；媒体参数保持原语法写入顺序，不能按字母序重排。
4. **zorder 归一**：`Config::default()` / `Config::normalized()` / `normalize_zorder` 把缺失或空 `zorder` 补回声默认；显式自定义顺序（包括非默认顺序）原样保留。`effective_zorder` 负责扩展 `Am4`…`Am10` 与 `AmS1..8`/`BbS1..8`，前端 `EchoOrder` 与 XML 导出共用同一语义。
5. **诊断带行号**：解析/编译错误通过 `Diagnostics`/`EfError { code, message, line, hint }` 上报，前端按行标红；不要用 panic 代替可恢复错误（解析内置正则可 expect）。
6. **共享规则协议稳定**：`rules::dispatch` 的 op/字段/返回结构是原生与 WASM 的共同契约；`revision()` 必须随共享源码变化，防止旧 WASM 混用。修改 `rules.rs`/`richtext.rs`/`layout.rs`/`model.rs` 后必须重建 `frontend/assets/moworkshop-rules.wasm`。
7. **回声兼容边界**：`echo_log.rs` 的文件头列出与原版已知差异（如 `Class(...)` 未迁移、`<table:X>` 单段判失败、浮点最短往返、错误码/提示简写、语法糖展开、单行角色上限放宽到 10 等）；`media`/`layout`/`richtext`/`importer`/`preferences` 已按 Echo `Text`/`RichText`/`MediaDef`/`Utils`/`ProjConfig` 对齐（字符数折行与标点避让、嵌套实例、Pos 截断/PosGrid、emoji/多行清洗、偏好默认值），改动需对照 `tools/parity`、`tools/test_parity_text_prefs.py` 与 golden 基准。
8. **更名广播计数口径**：`boardcast` 返回「改动引用处数」而不是对象数，且 `media`/`chars`/`rgl` 三段与 Python 原版逐字节口径一致（除已知规范化差异）。
9. **不写文件**：领域模块只产出数据/文本；保存、备份、路径白名单、网络由服务端/入口层负责（历史例外：`render.rs` 的 ffmpeg 查找，见架构文档）。

## 测试与验证

Rust 单测/集成测试（位于各模块 `#[cfg(test)]` 与 `crates/kernel/tests/`）：

- `model.rs`：zorder/Config 归一、序列化字段。
- `features/syntax/tests.rs`（原 `syntax.rs` 测试）：`parse_basic_dialog`、`parse_multi_char_and_subtype`、`parse_pos_expressions`、`parse_all_line_types`、`sugar_expands_to_compatible`、`line_numbers_stay_absolute`、`up_to_ten_characters_are_accepted_and_eleven_rejected` 等。
- `media.rs`：媒体定义/角色表解析与导出往返；嵌套实例/单参 Pos/PosGrid 警告/重复覆盖/未定义引用/参数顺序测试。
- `echo_log.rs`：结构保真/反向还原。
- `importer.rs`：emoji 清洗、Rendered 身份合并、RGLoid 名字清理/顺序、多行 `#` 与 `clean_speech`、角色表默认值/排序测试。
- `frontend/js/preferences.js` 对齐 Echo `ProjConfig.Preference`：`movieCrf` 默认 24、`importMode` add/replace 默认 add、`alphaexp` 键 `Export.alpha_export`（旧别名 `Export.alphaexp` 兼容），由 `tools/test_parity_text_prefs.py` 校验。
- `rgpj.rs`：`native_position_refs_remain_executable`、`native_timing_and_portraits_survive_rgpj_roundtrip`、`line_identity_and_fade_survive_rgpj_roundtrip`、`export_merges_other_episodes` 等。
- `rules.rs`：`geometry_zero_and_negative` 等。
- `crates/kernel/tests/snippets_context.rs`：32 例 TAE 上下文矩阵（可移植）。
- `crates/kernel/tests/echo_rgl_parity.rs`、`boardcast_parity.rs`：依赖本机绝对路径与 `tools/parity/golden.json`，只应在授权本机环境运行（CI 不跑这两项）。

命令：

```bash
CARGO_TARGET_DIR=/tmp/mw-target cargo test -p moworkshop-kernel --lib
cargo test -p moworkshop-kernel --test snippets_context
cargo test --workspace --lib

# 前端/契约侧（校验规则包/共享真值）
node tools/test_kernel_rules.mjs
py -3 -B tools/contract_review.py
py -3 -B tools/test_headless.py <path-to-moworkshop.exe>
```

## 扩展点

- **新增纯领域规则**：放到 `crates/kernel/src/domain/`（并更新 `domain/mod.rs`），再在 `model.rs` 或对应模块重导出；保持无 I/O、无 serde 依赖（或尽量少依赖）。
- **新增规则 op**：在 `rules.rs` 的 `dispatch` 加分支并写 Rust 单测；同步 `frontend/js/kernel-rules.js`/调用点和 `tools/test_kernel_rules.mjs`；重建 WASM。
- **新增语法/媒体类型/导入格式**：语法改 `features/syntax/{entry,line,dialogue,modifiers,pos,header}.rs`，回声日志改 `features/echo_log/*`，媒体定义/角色表改 `media.rs`，导出/更名改 `features/export/*`、`features/boardcast/*`，导入改 `features/importer/{format,clean,parse,render}.rs`；更新 `catalog`/默认值文档与 parity 用例（`tools/parity/cases`、`golden`），并在 `tools/contract_review.py::_BUNDLES` 覆盖下校验。
- **新增联想菜单**：`features/snippets/{kind,patterns,context,menus}.rs` 的 `ContextKind::menu_key` 与菜单函数（`snippets.rs` 仅门面）；同步 `frontend/js/features/editor/rgl-completion.js`、`frontend/js/rgl-editor.js` 与 `crates/kernel/tests/snippets_context.rs`。
- **领域层落地状态**：`domain/` 已承接图层规则（`domain/layers.rs` 由 `model.rs` 重导出，旧公共路径保持）；后续可继续把坐标/模板/关键帧等纯规则迁入 `domain/` 并由现有模块门面重导出；详见 `docs/FILE_MAP.md` 的「本轮新增模块最终位置（已落地）」。

## 第四十四轮（2026-12-24）· 内核领域门面拆分

- 薄门面行数：`syntax.rs` 883→50、`echo_log.rs` 1477→47、`boardcast.rs` 1630→230、`importer.rs` 546→25、`snippets.rs` 673→40；其余拆分（`export`/`interactive`/`timeline`/`rgpj`/`perf`）见各模块文档。
- 子模块目录：`features/syntax/{entry,line,dialogue,modifiers,pos,header,tests}.rs`、`features/echo_log/{types,regexes,fields,sections,line,export,paths,tests}.rs`、`features/boardcast/{audio,beat,chars,media,normalize,rgl,validate,tests}.rs`、`features/importer/{format,clean,parse,render,tests}.rs`、`features/snippets/{kind,patterns,context,menus}.rs`。`media.rs`、`project.rs`、`model.rs`、`rules.rs`、`formulas.rs`、`motion.rs`、`richtext.rs`、`layout.rs` 本轮未拆，保持原路径。
- 回归基线：`cargo test -p moworkshop-kernel --lib` 214 项、`cargo test -p moworkshop-kernel --test snippets_context` 7 项、`cargo test -p moworkshop-server --lib` 40 项、`contract_review.py` 148 项通过；`test_headless.py`、`script_roundtrip.py`、parity 相关回归通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。逐文件职责见 [refactor-module-map.md](refactor-module-map.md)。
