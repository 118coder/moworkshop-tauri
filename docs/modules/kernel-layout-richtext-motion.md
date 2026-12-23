# 模块：布局 / 富文本 / 运动与演出规则（kernel-layout-richtext-motion）

## 职责

这一组模块负责「把媒体与剧本语义翻译为几何、样式、运动和互动状态」的纯计算。像素测量与绘制仍由浏览器 Canvas 完成。

| 模块 | 职责 |
|---|---|
| `crates/kernel/src/layout.rs` | 角色辨识色、默认气泡几何、文字/描边样式（`HpLabelStyle`）、富文本图标字形、曲线路径、精灵分层与几何（`sprite_layers`/`sprite_geom`/`sprite_anim_meta`）、气泡/聊天窗几何（`ChatWindowGeom`/`bubble_geom`/`chat_message_geom`）、背景键/立绘映射（`portrait_for`/`background_key`）、位置/坐标解析（Echo 语义截断、单参 `Pos(100)`→`(100,100)`、嵌套 Pos 对象、`resolve_pos_grid_echo`）、气泡头文本手动换行、媒体语义快照（`media_semantics_snapshot*`） |
| `crates/kernel/src/richtext.rs` | 富文本标记解析（`[b]/[i]/[u]/[x]/[fg:#hex]/[bg:#hex]/[fs:N]/[a]` 及行内事件/图标字形），输出 `TextSpan` 序列供前端渲染；`extract_inline_events`、`parse_rich_with_glyphs`、`echo_spans`、`plain_text`/`echo_plain_text`；对齐 Echo 的字符数折行/手动换行辅助 `echo_text_lines`（`^`/`#`、标点避让、`line_limit=0` 安全）与 `echo_rich_lines`（样式跨行、图标占 1 单元、`[p]/[n]/[r]/[#]`） |
| `crates/kernel/src/motion.rs` | 演出效果解析与逐帧计算：`AlphaMode`（replace/delay/cross/black）、`MotionMode`（static/pass/leap/circular/shake*）、方向、缩放、cut、缓动序列（`ramp`）、`alpha_sequence`/`position_sequence`/`build_frames`、PosGrid/Bezier/位置解析（`resolve_pos_grid`/`resolve_value_pos`/`resolve_media_pos`/`evaluate_bezier_curve`）、`parse_method_name`；Echo 同名交叉溶解助手 `cross_check`/`cross_mark`/`cross_alpha`/`cross_motion`（`->` 前半旧→新、`<-` 后半新←旧） |
| `crates/kernel/src/formulas.rs` | 7 种缓动曲线（`linear`/`quadratic`/`quadraticR`/`sigmoid`/`right`/`left`/`sincurve`）及 `sequence`，值域保证 `[0,1]`，`dur=0` 不 panic |
| `crates/kernel/src/interactive.rs` | 互动式对话演出门面（2317→88 行）：保留 `PortraitManager`/`SlotOccupant` 状态与 `pub use`；实现拆到 `features/interactive/{config,directive,seats,turn,state,switch,tests}.rs`，覆盖镜像翻转、Turn/Host、交替进场/退场、弱化与台词内 `\S[...]`/`[switch:...]` 中途切换 |
| `crates/kernel/src/perf.rs` | 演出效果唯一目录与解析/生成/排期门面（58 行）：`EffectDef`/`ParamDef`/`GroupDef`、`catalog_json`、`parse_body`/`parse_any`/`parse_line`/`render_line`、`class`、`parse_at`、`parse_perf_mark`、`apply`/`apply_fx`/`apply_camera`、`composition`（`<compose>` 模板）、`builtin_commands` 等；实现拆到 `features/perf/{catalog,catalog_build,builtin_items,parse,mark,render,show,apply,apply_fx,apply_camera,tests}.rs`，公共路径与测试路径不变 |
| `crates/kernel/src/rules.rs`（合作边界） | `textStyle`（描边宽度/偏移/字体）、`richText`（带图标字形解析）、模板 `decode`/`encode`/`pose`/`flipState`/`frame`/`retime*`、坐标操作 `fit`/`fromClient`/`localPoint`/`fixedBubble`/`textOrigin` |

## 入口文件

- 几何：`crates/kernel/src/layout.rs`（`bubble_geom`、`sprite_geom`、`chat_window_geom`、`resolve_pos` 等）。
- 富文本：`crates/kernel/src/richtext.rs`；共享输出 `rules.rs::dispatch("richText")`。
- 运动/互动：`crates/kernel/src/motion.rs`、`formulas.rs`、`interactive.rs`（门面）+ `crates/kernel/src/features/interactive/*`（`config/directive/seats/turn/state/switch/tests`）。
- 演出目录/行生成：`crates/kernel/src/perf.rs`（门面）+ `crates/kernel/src/features/perf/*`；`catalog_build.rs` 下按类别再分 `catalog_build/{acts,audios,cameras,curtains,flashes,flows,layers,lenses,moods,particles,texts,transitions,videos}.rs`，`show.rs` 下分 `show/{syntax,spec,expand,render}.rs`，`apply.rs` 下分 `apply/{context,state,paths}.rs`；服务端演出接口在 `crates/server/src/infra/http/routes_perf.rs`（`perf_support.rs` 提供目录合并/预设/ffprobe 辅助）。
- 前端消费：`frontend/js/stage.js`（绘制/动画/命中）、`frontend/js/echo-order.js`（层序）、`frontend/js/frame-layout.js`（坐标/自动站位/交互矩阵）、`frontend/js/scene-engine.js`（模板/关键帧/翻转）、`frontend/js/perf-stage.js`、`composer.js`、`optics.js`、`cine.js`、`film-color.js`。

## 依赖

- `layout.rs` → `model`、`motion`（用于曲线/位置）。
- `motion.rs` → `error`、`formulas`、`model`。
- `richtext.rs` → `serde` 仅用于派生（可独立解析）。
- `interactive.rs` → `error`、`layout`、`model`、`perf::parse_body`、`richtext::InlineSwitch`。
- `perf.rs` → `error`、`model`、`layout`、`richtext`、`interactive`、`formulas`（间接）。
- `rules.rs` → `richtext`、`layout`、`model`（共享 revision 覆盖这些文件）。
- 均不依赖 `server` 或浏览器 API；`rules.rs` 可编到 WASM（`crates/rules-wasm`）。

## 边界与不变量

1. **几何与字形测量分离**：`layout.rs` 只算「几何与语义」（当前无独立 Rust 单测，主要靠前端契约/浏览器回归锁定）；实际字体加载、字形宽度/换行测量由前端 Canvas 完成，但必须共用同一换行规则（`stage.js` 的 `layoutText`/`measureBubbleText`）。修改气泡/文本布局时要同时核对前端测量与 `layout.rs` 的几何常量。
2. **坐标约定**：工程画布为逻辑像素（默认 1920×1080）。`layout` 输出的位置、气泡几何、聊天窗区域是工程坐标；显示缩放/DPR/窗口尺寸只能通过 `MW.Rules` 的 `fit`/`fromClient`/`localPoint` 等换算，不得写回工程。
3. **固定与自动布局**：回声原图的左上/负坐标/重叠属于构图；`frame-layout.js` 只在可见区域相撞时对当前帧做分区，不修改媒体/关键帧。常驻立绘位置由脚本 `<animation>` 固定，不参与角色避让（`frame-layout.js` 注释与契约测试）。
4. **富文本输出协议**：`TextSpan`/`richText` 输出包含文本与 `bold/italic/underline/strike/fg/bg/fs/icon` 等字段；前端 `core.js` 的 `parseRich`/`richHTML` 与舞台绘制消费同一语义；`rules.rs::richText` 先去除行内事件并处理图标字形。新增标签必须同步 `richtext.rs`、`core.js`、`stage.js`、`contract_review.py`。**未知方括号原文保留**：`parse_rich_with_glyphs` 只有 `[内容]` 命中图标字形映射表时才替换为图标，像 `[xxx,xxx]` 这类普通方括号文本按原样输出，避免 AVG/剧本编辑时显示空白（测试 `unknown_square_bracket_text_is_not_swallowed_by_glyph_map`）。
5. **运动序列对齐回声**：`motion.rs` 的关键字组合语义严格对齐 `Motion.py`（alpha/motion/direction/scale/cut）；`formulas.rs` 与 `Formulas.py` 对齐；修改默认值或边界（如 dur=0、越界 clamp）要更新 Rust 单测与 parity 用例。
6. **演出目录唯一来源**：效果有哪些、分组、参数、默认值、剧本行生成/解析、占帧/是否等待都在 `perf.rs`；前端 `perf-stage.js` 只读 `/api/perf/catalog`、`/api/perf/render`、`/api/perf/parse`，不自己写死效果清单（`perf.rs` 文件头与 `perf-stage.js` 文件头）。
7. **演出模板 v1**：`<compose>:name=名称,time=(0,帧数),data={JSON}` 的编解码/求值由 `scene-engine.js` + `rules.rs` 负责；未知字段必须原样保留；版本不符/未知效果给诊断；帧坐标整数、区间左闭右开；分组/容器关系有环检测（`validateGroups`）；翻转轨道 x/y 独立且按时间离散切换。
8. **文字样式真值**：`rules.rs::textStyle` 的 `strokeWidth`、`strokeColor`、`dx/dy`、`projection` 由 Rust 统一计算；前端 `stage.js`/`echo-normal.js` 不得各自重算偏移（`contract_review.py` 契约 1/2 等）。
9. **互动演出状态**：`interactive.rs` 仅在对话/互动指令影响下更新精灵状态（入场/退场/激活/弱化/中途切换），不修改原文；前端 `frame-layout.js` 的 `ivState`/`motion` 必须按同一帧与开关顺序渲染。

## 测试与验证

```bash
CARGO_TARGET_DIR=/tmp/mw-target cargo test -p moworkshop-kernel --lib

# 重点测试名（可在对应文件 #[cfg(test)] 中查看）
cargo test -p moworkshop-kernel --lib geometry_zero_and_negative
cargo test -p moworkshop-kernel --lib parse_keyword_combos
cargo test -p moworkshop-kernel --lib frames_match_echo_motion_semantics
cargo test -p moworkshop-kernel --lib parse_simple_tags
cargo test -p moworkshop-kernel --lib catalog_is_consistent
cargo test -p moworkshop-kernel --lib turn_mode_alternates_and_reuses_slots
# 其余：rules::tests、layout（无独立单测，走契约/浏览器回归）、motion::tests、formulas::tests、richtext::tests、perf::tests、interactive::tests

# 共享规则 + 前端契约（需先构建/已有 WASM；修改共享 Rust 后先 py -3 tools/build_rules.py）
node tools/test_kernel_rules.mjs
node tools/test_scene_roundtrip.mjs
node tools/test_scene_flip.mjs
node tools/test_coordinate_contract.mjs

py -3 -B tools/contract_review.py
py -3 -B tools/test_richtext_rules_ui.py        # 真实浏览器：富文本/描边/对齐（需 MW_TEST_SERVER）
py -3 -B tools/test_scene_ui.py                # 演出台翻转等（需 MW_TEST_SERVER）
py -3 -B tools/test_stage_coordinates.py       # 预览边界/气泡坐标（需 MW_TEST_SERVER/FRONTEND）
```

`tools/test_kernel_rules.mjs` 会断言 `catalog.revision` 等于 `rules.rs`/`richtext.rs`/`layout.rs`/`model.rs` 的源码哈希，因此共享规则改动后未重建 WASM 会直接失败。

## 扩展点

- **新增效果/演出指令**：在 `features/perf/catalog_build.rs` 的 `build()` 及 `catalog_build/<类别>.rs` 定义 `EffectDef`/参数，补 `features/perf/{parse,render,mark}.rs`、`features/perf/show/*`（统一动作语法）与 `features/perf/{apply,apply_fx,apply_camera}.rs` 分支；`features/perf/tests.rs`（测试路径仍为 `perf::tests`）、`tools/parity`、`docs/API.md` 同步；前端 `perf-stage.js` 及 `features/perf/*` 只通过目录渲染，通常无需改逻辑。新增文件必须由对应门面 `#[path]` 挂载。
- **新增缓动/运动模式**：`formulas.rs`（同步 `tests`）、`motion.rs`（`parse_method_name`/序列/`parse_subscript`）；如涉及共享模板求值，同时在 `rules.rs` 的缓动表/`ease_named` 增加并重建 WASM。
- **新增富文本标签/行内事件**：`richtext.rs` + `core.js` + `stage.js` + `rules.rs`（`richText` 输出字段），补 `test_kernel_rules.mjs` 与浏览器回归。
- **新增互动演出能力**：按职责改 `features/interactive/{config,directive,seats,turn,state,switch}.rs`（`interactive.rs` 仅保留门面/状态结构与 `pub use`）+ `features/timeline/*` 调用点 + `frame-layout.js`/`frontend/js/features/stage/*` 渲染；保留 YAWMP 语义注释与契约断言。
- **坐标/气泡几何调整**：优先修改 `rules.rs` 的坐标操作或 `layout.rs` 常量，并在 `frame-layout.js` 通过 `MW.Coordinates` 消费；同步 `tools/test_coordinate_contract.mjs` 与 `test_stage_coordinates.py`。
- **领域层扩展**：`crates/kernel/src/domain/` 已落地（当前为 `layers.rs`）；布局/富文本/运动属于纯领域，后续可继续迁入 `domain/` 并由现文件重导出；改动后仍需重建 WASM 并跑契约测试。

## 第四十三轮（2026-12-24）· 富文本标志与回声换行对齐

- `crates/kernel/src/model.rs` 的 `BubbleState` 新增 `is_rich_text: bool`（`#[serde(default)]`，camelCase 序列化为 `isRichText`，默认 false 时省略）；`features/timeline/{bubbles,dialog,dispatch}.rs` 在构造对话/常驻/聊天气泡时写入 `is_rich_text: geom.is_rich_text`，使前端 `echoWrapModeOf` 无需猜测即可选择普通 Text 或 RichText 换行。
- `frontend/js/domain/echo-text.js` 与 `layout.rs`/`richtext.rs` 的 `echo_text_lines`/`echo_rich_lines` 语义保持一致：普通 Text 字符数折行 + `，。？！、` 避头 + `<([《（【“` 避尾；RichText 仅字符数（图标 1 格）；`#` 或 `^` 触发手动换行；`line_limit=0` 安全。
- 字体基线不在 Rust 计算（Rust 仍只输出逻辑坐标/几何）；浏览器端 `MW.FontMetrics` 解析字体文件后以 FreeType ascender 还原 Echo 基线，`layout.rs` 的几何常量不变（`echo_empty_bubble_and_background_semantics_match_source` 等 214 个内核测试保持通过）。
- 重建共享 WASM 后 `node tools/test_kernel_rules.mjs` 通过；`contract_review.py` 新增第 148 项锁死上述前端/模型/测试/云端登记关系。

## 第四十四轮（2026-12-24）· 互动与演出目录门面拆分

- `interactive.rs` 2317→88 行：`PortraitManager`/`SlotOccupant` 留在门面，`config`（模式/座位几何）、`directive`（`<set:*>`/`<interactive:*>`）、`seats`（占座/进出场/精灵收集）、`turn`（交替/Host 编排）、`state`（场景同步/回位）、`switch`（台词内切换）分别拆到 `features/interactive/`；`interactive::tests` 路径保持。
- `perf.rs` 仍为 58 行门面；`catalog_build.rs` 2286→343 行（13 个类别子模块）、`show.rs` 609→41 行（`show/{syntax,spec,expand,render}.rs`）、`apply.rs` 577→379 行（`apply/{context,state,paths}.rs`），`apply_fx`/`apply_camera` 保留。`catalog_build/build()` 仍按固定顺序汇总目录，新增效果必须加到对应类别文件而不是把大表塞回门面。
- 回归基线：内核 214 项、server 40 项、snippets 7 项、`contract_review.py` 148 项、WASM 规则/模板/翻转/坐标测试通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。完整模块表见 [refactor-module-map.md](refactor-module-map.md)。


## 第四十六轮（2026-12-24）· 互动自然立绘锚点与退场全局预设

- **自然立绘座位锚点统一**：`features/interactive/config.rs` 的 `Side::anchor_x(_natural)` 不再区分 natural 的旧 `160/1140`，统一返回 `460/1460`；`seat_coords` 的阵型坐标也不再按 natural 分叉；`seats.rs::place/reseat_all` 与 `turn.rs` 三处摆位把 natural 座位的 `y` 统一为 `1080` 并把 `anchor` 设为 `interactive-bottom`（height 仍为 `bottom`），供前端 `PortraitNorm` 做透明边界裁剪与底部中心归一化；剧本显式摆放/保留原位的立绘不改写坐标与 anchor。
- **退场全局预设**：`config.rs` 新增 `ExitMotion{Instant,Fade,Slide,SlideFade}`、`resolve_exit_spec(raw,out_dur,dist)` 与 `InteractiveConfig.exit_method_default/exit_method_override`；`directive.rs::apply_set` 识别 `interactive_exit_method_default`/`exit_method_default`（`<fade=12>`、`<slide>`、`<replace>`、`<default>`，空/default 重置为 `slidefade`）；互动指令支持 `exit=/exit_method=/exit_effect=/退场效果=` 单次覆盖，`default/global/预设/全局/默认/空` 清掉覆盖自动回退全局预设。
- **退场执行**：`seats.rs::exit_spec` 取覆盖优先、否则全局预设，未写帧数沿用 `out_dur`；`start_exit` 设置 `exit_start/exit_motion/exit_dur`（Instant 为 0）；`to_sprite` 在退场精灵 `interactive.weaken` 写 `exit:<mode>`、按模式给 `exitDx`；`collect_sprites` 与 `state.rs::apply_normal_mode` 跳过 `exit_start.is_some() && exit_dur==0` 的直接替换精灵，不产生退场帧。`features/timeline/params.rs::settings_default` 增加默认 `interactive_exit_method_default="slidefade"`。
- **测试**：`features/interactive/tests.rs` 增加 `natural_seats_use_bottom_center_anchor` 与 `exit_preset_falls_back_to_global_and_supports_instant`；前端 `<设置:默认互动退场>:` 中文映射/补全/文档在 `command-zh.js`、`command-docs.js`、`command-languages.js`、`features/editor/rgl-{completion,context}.js`。
