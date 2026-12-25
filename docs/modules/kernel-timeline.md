# 模块：内核时间轴（kernel-timeline）

## 职责

把 `Project`（由 `ProjectDoc` 解析而来）编译成预览与导出共用的 `Timeline`：逐条剧本指令定时间、定轨道、生成完整画面段（`Segment`）与演出事件（`Cue`），并给立绘/气泡写入图层槽位真值。

核心流程（`crates/kernel/src/timeline.rs` 文件头）：

1. **排时间（`plan`）**：给每条剧本指令计算起点、时长、轨道。普通指令顺序排时间；粒子、背景视频、立绘小动作等叠加效果不占主线时间；`<at>:time=(偏移,结束),track=轨道` 相对前一条占用时间的指令延迟（旧位置参数已移除）；`<perf>:start` … `<perf>:end` 演出段内指令可并行排期。
2. **扫描（`Sweep`）**：按时间顺序执行指令，在时间边界切出 `Segment`，每段带「这一刻的完整画面」；有过程的效果（镜头补间、幕布、粒子、转场等）记入 `Cue`（演出事件）。
3. **收尾**：`assign_scene_layers` 写入逐槽位 `layer`；`validate` 做基本校验。

## 入口文件

| 文件 | 内容 |
|---|---|
| `crates/kernel/src/timeline.rs` | 编排门面/主干（1683→615 行）：`Sweep` 主循环、`compile(project, diag) -> Timeline`、`assign_scene_layers`、`validate`、`pick`/`drain_ends` 等共享辅助；通过 `#[path = ...]` 挂载 `features/timeline/*` 与 `sequence.rs`，公共签名 `compile` 不变 |
| `crates/kernel/src/features/timeline/plan.rs` | 排期：`plan`、`stmt_frames`、方法/默认值、编辑器注释标记（`# mw-track:`/`# mw-pos:`）、语义站位 `StageMark` 与 `apply_station_mark`（以媒体库坐标/缩放为基准，远/中/近与左/中左/中/中右/右相对偏移，可选 `dx/dy/scale` 微调）、`<at>`/`<perf>` 段排期 |
| `crates/kernel/src/features/timeline/place.rs` | 舞台放置：常驻立绘槽位分配、位置表达式（相对名/网格/四则/运行时 move）求值 |
| `crates/kernel/src/features/timeline/bubbles.rs` | 气泡/聊天窗：聊天历史快照、消息追加、常驻气泡槽位与替换 |
| `crates/kernel/src/features/timeline/effects.rs` | 现场效果：天气/滤镜/道具/镜头的场景写入、一次性效果归属与收尾 |
| `crates/kernel/src/features/timeline/dispatch.rs` | 指令执行调度：`execute`/`run` 按排期改写舞台状态并记录 Cue；放置行记录 `PlacementTransition` 目标；BGM 入队/在下一占时段弹出 |
| `crates/kernel/src/features/timeline/dialog.rs` | 对白执行：重建说话/陪衬立绘（主说话人应用 `mw-pos` 相对媒体库基准的站位几何）、生成气泡与逐字参数、本句淡入 Cue；分别产出 Am/Bb 独立转场与 `AudioEvent`（SE/Voice 延迟、星标、分类） |
| `crates/kernel/src/features/timeline/params.rs` | 第四十四轮新增：设置默认值、切换方法/文字效果解析、对白计时与台词参数（`settings_default`/`stmt_frames`/`resolve_tx_effect` 等） |
| `crates/kernel/src/features/timeline/labels.rs` | 第四十四轮新增：指令标签/文本截断、旁白判定、分组目标解析、常驻槽位上限诊断与段落标签 |
| `crates/kernel/src/features/timeline/audio.rs` | 第四十四轮新增：对白声音引用编译成 `AudioEvent`、BGM 队列消费、角色语音素材与单句淡入 Cue |
| `crates/kernel/src/features/timeline/post.rs` | 第四十四轮新增：编译后处理——cue 挂段、对白交叉溶解（`amCross`/`bbCross`）与放置层延迟切换（`placementAm`/`placementBb`） |
| `crates/kernel/src/features/timeline/preview.rs` | 增量预览会话（`Preview`/`Update`）：局部更新严格前置校验，不确定时回退完整编译器；由 `timeline.rs` 的 `pub mod preview` 暴露 |
| `crates/kernel/src/features/timeline/tests.rs` | 从 `timeline.rs` 拆出的内核回归测试集（测试路径仍为 `timeline::tests`） |
| `crates/kernel/src/sequence.rs` | 通过 `timeline.rs` 内 `#[path = "sequence.rs"] mod sequence;` 引入：解析 `# mw-sequence:` 序列头、`natural/fit/markers` 同步方式、轨道重叠与帧率映射、`<global>` 作品轨道 cue |
| `crates/kernel/src/project.rs` | `compile_doc(doc)` 装配 `Project` 后调用 `timeline::compile`；`parse_doc` 归一 `config.zorder` |
| `crates/kernel/src/model.rs` | `Timeline`（含 `audio: Vec<AudioEvent>`）、`Segment`（含 `am_transition`/`bb_transition`、`placement_am`/`placement_bb`、`am_cross`/`bb_cross`、`audio`）、`Scene`、`StmtTime`、`Cue`、`SequenceClip`、`ChatWindowState`、`PlacementTransition`/`CrossTransition`/`AudioEvent` 等结构；`Segment::segment_at`/`index_at` |

外部调用：

- 服务端：`crates/server/src/infra/http/routes_core.rs` 的 `/api/compile`、`/api/export`、`/api/frame-manifest`、`/api/movie` 通过 `moworkshop_kernel::build` / `project::compile_doc` 获取 `Build { project, timeline, diagnostics }`（路由组由 `crates/server/src/lib.rs` 分发进入）。
- CLI：`crates/cli/src/main.rs` 的 `compile`、`validate`、`render`、`smart` 等经 `Headless` 使用同一编译路径。
- 前端：`frontend/js/core.js` 的 `MW.compileNow()` 把 `/api/compile` 返回的 `timeline` 存入 `MW.S.tl`；`stage.js`、`timeline.js`、`editor.js`、`avg-studio.js`、`perf-stage.js`、`movie.js` 消费它。

## 依赖

- 直接：`crate::error`（`Diagnostics`、`EfError`）、`crate::model::*`、`crate::layout`、`crate::motion`（`AlphaMode`/`CutMode`/`MotionMode`/`ScaleMode`）、`crate::perf`、`crate::domain::layers`（经由 `model` 重导出）。
- 间接：`perf.rs` 会调用 `layout`、`richtext`、`interactive` 等；`timeline.rs` 本身不直接依赖 `server`、文件系统或 HTTP。
- `serde_json` 的 `preserve_order` 是 workspace 约定，时间轴中的 JSON 值序列化需保持字段稳定性。

## 边界与不变量

- **统一编译产物**：`Timeline` 同时喂给实时预览、时间轴、AVG、演出台、缩略图、离线出片；前端不得另算一套时间/画面段。
- **行号与帧**：剧本行号从 1 起，帧从 0 起；事件/片段区间 `[start, end)`；`StmtTime` 同时记录 `start`/`end`/`frames`/`track`/`fixed`/`advances`。
- **覆盖层与源文分离**：`LineOverride`（时长、文本、方法、alpha、fade、轨道、站位等）在 `Sweep` 阶段按行应用，不修改 `Project.script` 源 IR。
- **行内方法/默认值**：按 `settings_default` 对齐回声默认；`resolve_line_method`、`dialog_method_specs`、`resolve_tx_effect` 等处理 `<method=N>`、行内 `<w2w>`、`<set:*_default>`、回声计时规则（来源 `meta.author == "回声工坊工程"` 时 `SpeechRate` 不作字数速度）。
- **轨道语义**：`# mw-track:` 注释记录 mute/lock；被 mute 的轨道仍保留时间但不产生可见事件；`<at>`、`<perf>` 段、并行轨与主线的排期有明确优先级；`<sequence>` 头到下一个头之间按普通剧本解析，行号始终指回原稿。
- **图层槽位真值**：`assign_scene_layers` 在 `compile` 末尾给每个画面段写入：
  - 对话立绘按 `charactor_set` 下标 → `Am1` … `Am10`（`slot` 为下标）；
  - `<animation>` 常驻立绘 → `AmS1` … `AmS8`；
  - 对话气泡 → `Bb`，`<bubble>` 常驻气泡 → `BbS1` … `BbS8`。
  前端 `MW.EchoOrder` 直接消费 `layer`，旧编译产物才回退 `persistent`/`slot`。
- **角色上限**：一行对话最多 10 个角色（`MAX_DYNAMIC_CHARACTERS = 10`，槽位 `Am1`…`Am10`）；超过 10 个由 `syntax.rs` 报 `E_CHAR_MAX`（原版回声仅 3 个并报 `2muchChara`，摸工坊扩展至 10 且不会把超出 3 人的角色偷换成常驻立绘）。常驻立绘第 9 个、常驻气泡第 9 个会被拒绝；对应测试见 `features/timeline/tests.rs` 的 `ten_characters_and_eight_persistent_slots_extend_without_promoting`、`ninth_persistent_animation_and_bubble_are_rejected`。
- **显式时长占位**：`<background>` / `<BGM>` 默认 0 帧并持续到下一次切换；若时间轴写入显式 `<at>:duration=N` / `<at>:time=(开始,结束)` 或行覆盖 `duration=N`，`stmt_frames` 允许它们占 N 帧（便于拖入/裁剪成 3 秒片段），其它 0 帧控制行仍保持 0；测试 `explicit_hold_gives_background_and_music_a_timed_clip`。
- **常驻立绘替换（对齐回声）**：`dispatch.rs` 的 `PlaceKind::Animation` 解析放置分组 `(众人合照,常驻立绘层)` 的成员后，后续放置同名层或与任意旧槽位成员重叠时，先清掉旧槽位里被移出/重叠的成员再复用槽位；因此先 `(众人合照,常驻立绘层)` 再 `(常驻立绘层)` 只剩 `常驻立绘层`，不再残留 `众人合照`（测试 `replacing_group_persistent_animation_drops_removed_members`）。
- **聊天窗历史**：`ChatWindow` 按母窗保存消息历史，`ChatHistory` 是 `chatWindows` 下标快照；`<bubble>:母窗(...)` 追加、`<clear>` 清空、无效子键报 `W_CHAT_KEY`/`E_CHAT_KEY`；`message` 含 `startFrame/effect/effectFrames` 以支持任意帧复现。
- **效果不占时间但记 Cue**：粒子/天气/小动作/背景视频等叠加项在 `plan` 中标记 `advances=false` 或独立排期，`Sweep` 记录起止帧供前端每帧查当前段 `cues`。
- **独立 Am/Bb 转场与交叉溶解**：对白段同时写 `amTransition`/`bbTransition`（旧 `transition` 保留较大时长兼容）；`motion.rs` 提供 Echo 同名 `cross_check`/`cross_mark`/`cross_alpha`/`cross_motion`，编译后处理把相邻对白句的交叉关系写入 `amCross`/`bbCross`（`->` 前半旧→新、`<-` 后半新←旧），`stage.js` 据此同时绘制旧/新画面混合。
- **放置延迟转场**：`<animation>`/`<bubble>` 仍保留 1 帧 UI 锚点，但转场不挂在锚点段，而是按 Echo `place_anime_execute`/`place_bubble_execute` 语义延后到下一次同层放置前的整个常驻区间（`placementAm`/`placementBb`，支持 AmS1–8/BbS1–8）；区间短于 `2*dur+1` 丢弃并发 `W_PAM_MET_DROP`/`W_PBB_MET_DROP`。
- **音频事件真值**：`Segment.audio` 与 `Timeline.audio` 输出 `AudioEvent { name, kind, delay, frame, voice, asterisk, line }`：媒体库名→`se`、`@`/路径→`voice`；普通音效 `min(delay, duration-1)`；星标对白延迟 `int(asterisk_pause/2)` 并保留原秒数；`voice` 与 `Sprite.sprite_meta.voice_delay` 用同一延迟。`<BGM>` 只入队，在下一个真正占时间的画面段按 FIFO 弹出（`<BGM>:stop` 同样入队；末尾无后续定时段不生效），`scene.music` 保持当前持续 BGM 状态供旧消费点/导出兼容。
- **确定性**：同一 `ProjectDoc` + 同一参数应产生一致的时间轴；掷骰判定（`diceMode`/`diceThreshold`）只影响本次编译结果，不写回文档（服务端 `replay_build`）。

## 测试与验证

```bash
# 仅内核（含 timeline 单测，建议工具链可用时运行）
CARGO_TARGET_DIR=/tmp/mw-target cargo test -p moworkshop-kernel --lib

# 指定重点用例（名称在 crates/kernel/src/features/timeline/tests.rs 中）
cargo test -p moworkshop-kernel --lib echo_default_zorder_and_scene_layer_slots_match_echo
cargo test -p moworkshop-kernel --lib chat_windows_replay_append_and_clear_independently
cargo test -p moworkshop-kernel --lib plain_script_plays_exactly_like_before

# 全栈静态门禁（含 clippy + workspace lib 测试）
py -3 tools/check.py

# 行为级回归（使用构建好的 CLI/服务端）
py -3 -B tools/test_headless.py <path-to-moworkshop.exe>
py -3 -B tools/test_movie.py <path-to-moworkshop.exe> [frontend]
py -3 -B tools/test_echo_layer_order.py     # 需先设置 MW_TEST_SERVER / MW_TEST_FRONTEND
```

相关前端契约测试：

```bash
node tools/test_kernel_rules.mjs            # WASM 规则与源码 revision/模板/富文本
node tools/test_scene_roundtrip.mjs         # 模板未知字段往返
node tools/test_scene_flip.mjs              # 翻转关键帧求值
node tools/test_coordinate_contract.mjs     # 坐标往返
py -3 -B tools/contract_review.py           # 内核真值 ↔ 前端消费点静态契约
```

时间轴关键单测覆盖（节选自 `crates/kernel/src/features/timeline/tests.rs`）：`voice_end_follows_recording_length`、`line_fade_compiles_to_speaker_scoped_timeline_cue`、`chat_windows_replay_append_and_clear_independently`、`echo_rate_is_not_characters_per_minute`、`composed_scene_is_timed_and_self_contained`、`muted_track_marks_cues_but_keeps_time`、`assigned_track_reserves_its_slot`、`pip_overlaps_dialogue_and_video_trim_reaches_cue`、`stage_position_moves_sprite`、`camera_tween_is_a_cue_and_the_rest_state_is_the_destination`、`echo_default_zorder_and_scene_layer_slots_match_echo`、`ten_characters_and_eight_persistent_slots_extend_without_promoting`、`ninth_persistent_animation_and_bubble_are_rejected`、`separate_am_and_bb_transitions_match_echo_methods`、`placement_transition_is_deferred_to_following_timed_span`、`cross_transitions_follow_echo_check_and_markers`、`audio_events_carry_echo_delay_and_voice_classification` 等。

## 扩展点

- **新增剧本指令 / 效果**：先在 `features/syntax/*` 或 `perf.rs`/`features/perf/*` 定义解析与语义，再按职责改 `features/timeline/plan.rs`/`params.rs`（`stmt_frames`/`plan`/计时分支）、`features/timeline/{dispatch,dialog,effects,audio,post}.rs`（执行/对白/效果/音频/后处理）；同步：
  - `features/export/*` 的回写/导出支持（`export.rs` 仅门面）；
  - `crates/server/src/infra/http/routes_core.rs` `/api/compile` 输出与 MCP `timeline`/`frame` schema；
  - `frontend/js/timeline.js`、`stage.js`、`editor.js` 的展示；
  - `docs/API.md` 与本文件。
- **拆分子模块**：`crates/kernel/src/features/timeline/` 现有 `plan/place/bubbles/effects/dispatch/dialog/params/labels/audio/post/preview/tests.rs`；保持 `timeline::compile` 公共签名不变，新增子模块通过 `#[path = "features/timeline/xxx.rs"] mod xxx;` 挂载并在 `tools/contract_review.py::_BUNDLES` 覆盖范围内（目录自动合并）。
- **新增时间语义开关**：优先放在 `Config`/`GlobalOverride` 或行级 `LineOverride`，避免在前端硬编码；补 Rust 单测与 `tools/parity` 用例。
- **序列/作品轨道**：扩展 `# mw-sequence:` JSON 字段或 `# mw-global:` 类型时，更新 `sequence.rs` 的校验、`spec` 反序列化和 `frontend/js/sequences.js`；保持未知字段/非法输入报诊断而不是 panic。

## 第四十四轮（2026-12-24）· 时间轴门面继续变薄

- `timeline.rs` 1683→615 行；在既有 `plan/place/bubbles/effects/dispatch/dialog/preview/tests` 基础上，新增 `params.rs`（计时/默认参数）、`labels.rs`（标签/旁白/分组/上限诊断）、`audio.rs`（音频事件/BGM 队列/淡入）、`post.rs`（cue 挂段/交叉溶解/延迟放置）四个子模块；`sequence.rs` 仍由 `#[path="sequence.rs"]` 挂载。
- 门面只保留 `Sweep` 主结构、`compile` 流程、`assign_scene_layers`、`validate` 与跨模块共享的少量类型/辅助；`DiceRoll::judge`、`CharacterIndex` 等同步留在门面。新增子模块必须由 `#[path]` 挂载并保持 `timeline::tests` 路径。
- 回归基线：内核 214 项、server 40 项、snippets 7 项、`contract_review.py` 148 项通过；`test_headless.py`、`test_movie.py`、`test_echo_layer_order.py` 等行为回归通过；云端 run 51427436341（提交 `de27aae14cd29f1dc9c7dc9c97ef181424755614`）12/12 通过。详见 [refactor-module-map.md](refactor-module-map.md)。
