# 领域规则与不变量（回声对齐 / 编译 / 导出 / 编辑器）

> 来源：当前源码 + `docs/modules/kernel-{domain,timeline,layout-richtext-motion}.md`、`export-echo.md`、`frontend-*`、`docs/modules/refactor-module-map.md`、2026-12-17/18/24 交接。旧交接中与本文冲突的条目已被后续轮次覆盖（见 `history-and-decisions.md`）。改动前先对照对应 Rust 单测与 `tools/contract_review.py`。

## 1. 图层顺序与槽位（当前真值）

**默认 zorder（从下到上，`domain/layers.rs` `ECHO_DEFAULT_ZORDER`）：**
`BG2, BG1, Am3, Am2, Am1, AmS, Bb, BbS`（对齐 Echo `ProjConfig` 默认）。

**归一化：**
- `normalize_zorder(&[String])`：去除首尾空白/空项；若结果为空则回退回声默认；显式自定义顺序（如 `BG2,Bb,Am1`）原样保留。
- `Config::default().zorder`、`#[serde(default = "echo_default_zorder")]`、`Config::normalized()`、`parse_doc`、`rgpj.rs` 导入/导出、server 保存/读取 `project.json` 都归一，不写空数组；保存/回写不得丢自定义顺序。
- `effective_zorder(zorder)`：
  - 若 zorder 含任一 `Am1…Am10`，在第一个动态槽位前按 `Am10 → Am4` 补入未显式写出的动态槽位；
  - `AmS`：未显式写编号槽位时展开为 `AmS1…AmS8`；若已写 `AmS1…/AmSn`，`AmS` 仅作 `AmS1` 别名；
  - `BbS` 同理展开 `BbS1…BbS8`，显式编号时 `BbS` 仅作 `BbS1` 别名；
  - 去重保序。
- 前端 `MW.EchoOrder.effective()` 必须与内核 `effective_zorder` 逐条一致（由 `test_echo_layer_order.py` 契约/浏览器探针约束）。

**槽位/上限（`domain/layers.rs` 常量）：**
| 类别 | 槽位 | 上限 | 超限诊断 |
|---|---|---|---|
| 同屏对话立绘 | `Am1…Am10`（`slot` = 下标 0…9） | `MAX_DYNAMIC_CHARACTERS = 10` | 第 11 个 `E_CHAR_MAX`（`syntax.rs`） |
| 常驻立绘（`<animation>`） | `AmS1…AmS8` | `MAX_PERSISTENT_SPRITES = 8` | 第 9 个 `E_AMS_MAX`（`timeline.rs`） |
| 常驻气泡（`<bubble>`） | `BbS1…BbS8` | `MAX_PERSISTENT_BUBBLES = 8` | 第 9 个 `E_BBS_MAX`（`timeline.rs`） |
| 普通对话气泡 | `Bb` | — | 由每句对白生成 |

- **不提升**：原版回声 3 人以上报 `2muchChara`；摸工坊扩展到 10 人，第 4–10 个仍是动态 `Am4…Am10`、`persistent=false`，不会转成常驻立绘。`echo_log.rs` 日志解析同限 10。
- **常驻累积**：`<animation>`/`<bubble>` 按槽位累积，不再互相覆盖；同目标/同聊天窗替换保留原槽；`NA` 清空常驻对应全部（具体见 `features/timeline/{place,bubbles}.rs` 与 `timeline.rs` 测试；聊天窗的 `<clear>:母窗` 见 §5）。
- **编译写入真值**：`timeline::compile` 末尾 `assign_scene_layers(&mut segments)` 对每个 `SpriteState`/`BubbleState` 写 `layer`（`Am{n}`、`AmS{n}`、`Bb`、`BbS{n}`）。前端 `EchoOrder.spriteLayer/bubbleLayer` 优先读 `layer`，旧编译产物才按 `persistent/slot` 回退；不要在前端按数组位置猜槽位。
- **绘制顺序**：`stage.js` `drawScene` 按 `EchoOrder.stagePhases(doc)` 返回的 `{key,index}` 逐层绘制；`zorder` 未写的层不绘制（同 Echo `OutputType.render`）；`BG1/BG2` 参与叠放但内核场景目前只保存一份当前背景 + 转场元数据（未拆逐帧 BG 轨）；缩略图同序；`previewLayers` 复刻 `CTBPreviewCanvas.preview`（只认 `Am1`/`Bb`，`zorder` 缺项时只画写到的层，全缺保留 `['char','bubble']` 兜底）。
- **XML 发轨**：`export_premiere_xml_with_options` 按 `effective_zorder` 发视频轨；`Am1…Am10`、`AmS1…AmS8` 每槽独立轨；`BbS1…BbS8` 各底图+文字两轨；背景仍合并单轨；动态轨按 `sp.slot` 取槽位并处理互动重排。
- **验收**：`timeline::tests::echo_default_zorder_and_scene_layer_slots_match_echo`、`ten_characters_and_eight_persistent_slots_extend_without_promoting`、`ninth_persistent_animation_and_bubble_are_rejected`；`syntax::tests::up_to_ten_characters_are_accepted_and_eleven_rejected`；`export::tests::premiere_xml_multi_track_and_force_split`/`premiere_xml_emits_ten_characters_and_eight_persistent_tracks`；`tools/contract_review.py` 契约 7；`tools/test_echo_layer_order.py` 6 项；`tools/test_editor_enhancements.py` 3 项。

## 2. 剧本、语法与模型

- **唯一事实来源**：`ProjectDoc.rgl` 原文 + `media`/`chars`/`overrides`/`portraits` 独立表层；`Project` 由 `parse_doc` 装配；编译不改源文本；编辑行后 `remap_overrides` 按稳定内容/身份迁移覆盖层。
- 行号从 1 起、帧从 0 起、事件/片段区间 `[start, end)`；`Timeline` 记录 `fps`/`totalFrames`/`segments`/`stmts`/`cues`/`sequences`/`chatWindows`/`chapters`。
- 行类型（`syntax.rs` / `echo_log.rs`）：对白 `[角色.差分(alpha),角色2] <method=帧> : 文本 <tx=帧> {音效;延后帧} {语音/音效;*秒}`；命令 `<background>`、`<BGM>`、`<wait>`、`<set:参数>`、`<animation>`、`<bubble>`、`<clear>`、`<dice>`、`<hitpoint>`、`<compose>`、`<interactive>`、`<table:...>`、`<move>`、`<at>`、`<perf>`、`<act>`；语法糖 `@say/@bg/@wait/@bgm` 先展开；注释 `# ...`。
- 编辑器注释标记（可被回声跳过，导出保留/注释）：`# mw-track:`（静音/锁定/轨道）、`# mw-pos:`（语义站位）、`# mw-sequence:`（序列）、`# mw-global:`（全局音乐/视频/字幕/标记）、`# mw-fragment`（AVG 分段，编辑显示 `<AVG分段>`）。行号始终指回原稿。
- **回声兼容边界**（`echo_log.rs` 文件头）：`Class(...)` 未迁移、`<table:X>` 单段判失败、浮点最短往返、错误码/提示简写、语法糖展开、单行角色上限 10（原版 3）等；改动需对照 `tools/parity` golden。
- 诊断：`EfError { code, message, line, hint }`、`Diagnostics { errors, warnings }`，前端按行标红；不要用 panic 代替可恢复错误（内置正则 expect 例外）。
- `serde_json` 必须启用 `preserve_order`：媒体参数保持原写入顺序，不能按字母序重排。

## 3. 计时 / 方法 / 语音（当前对齐 Echo）

`timeline.rs::settings_default()` 当前值：
```
bg_method_default=replace=0   bg_dur_default=10
am_method_default=replace=0   am_dur_default=10
bb_method_default=replace=0   bb_dur_default=10
tx_method_default=all=0       tx_dur_default=5
speech_speed=220              asterisk_pause=20
secondary_alpha=60            secondary_brightness=100
inline_method_apply=both      method_protocol=none
formula=linear                auto_hold=0
```
- 最短台词时长 = `2 * max(am_dur, bb_dur) + 1`（`resolve_line_method`/`dialog_method_specs`）。
- 台词文本时长（`duration_text_len`）：去富文本/标签、处理行首 `^`、保留空格、按 `chars/denom` 向下取整；星标 `ceil(star*fps)`；无语音按 `speech_speed`（字/分钟）折算；星标停顿 `asterisk_pause`（默认 20）进 `duration_text_len`/`auto_hold=0`。
- `w2w` 逐字效果延迟 = `asterisk_pause / 2`（`effect_delay`，其余效果 0）。
- 行内/默认解析：`<method=帧>`、行内 `<w2w>`、`<set:*_default>`、`method_protocol`（`charactor`/`identical`/`none`）由内核 `resolve_line_method`/`dialog_method_specs`/`resolve_tx_effect` 处理。
- 次要角色透明度回退 `secondary_alpha=60`（`Some(a) if a <= 100` 采用，越界回退）；初始背景 `black`。
- **来源语速规则**：`meta.author == "回声工坊工程"` 时，角色表 `SpeechRate` 是合成语音偏移量，不作每分钟字数；按 `speech_speed`（或行上 `textSpeed`），真实录音时长/手填帧数优先。普通摸工坊工程仍支持正数 `SpeechRate` 作为绝对字速。
- 旧 `docs/modules/export-echo.md` §6 声称“保留默认转场 `cross=18`、`asterisk_pause=12`、`secondary_alpha=58`”已过时；当前代码与 `contract_review.py` 契约 8 均为上面的 Echo 默认值。若需改这些值会牵动大量帧数回归，必须单独立项并同步单测/parity。
- **音频事件与 BGM 队列**：`Segment.audio`/`Timeline.audio` 输出 `AudioEvent { name, kind, delay, frame, voice, asterisk, line }`：媒体库名→`se`、`@`/路径→`voice`；普通音效 `min(delay, duration-1)`；星标对白延迟 `int(asterisk_pause/2)` 且保留原秒数；`Sprite.sprite_meta.voice_delay` 同延迟；`<BGM>` 只入队，在下一个真正占时间的画面段按 FIFO 弹出（`<BGM>:stop` 同入队；末尾无后续定时段不生效），`scene.music` 仍保持当前持续 BGM 状态。`stage.js` `Sound.tracks` 优先消费 `seg.audio`，旧数据回退原文解析。
- 可复现性：同一 `ProjectDoc` + 参数应产生同一 Timeline；掷骰 `diceMode`/`diceThreshold` 只影响本次编译结果，不写回文档。

## 4. 运动 / 公式 / 互动演出

- **缓动**（`formulas.rs`）：7 种 `linear`/`quadratic`/`quadraticR`/`sigmoid`/`right`/`left`/`sincurve`；值域 `[0,1]`，`dur=0` 安全；`right/left` 使用 `normalized_sigmoid` 与 Echo 公式逐项对齐。
- **切换方法**（`motion.rs`）：alpha 模式 `replace/delay/cross/black`；运动 `static/pass/leap/circular/shake*`；方向/尺度/cut/缓动序列；`pos_grid`/`Bezier`/位置表达式；`parse_method_name`。严格对齐 Echo `Motion.py`，改默认值/边界要同步 Rust 单测与 parity。
- **独立 Am/Bb 转场 / 放置延迟 / 交叉溶解**：对白段同时写 `Segment.amTransition`/`bbTransition`（旧 `transition` 取较大者兼容）；`<animation>`/`<bubble>` 保留 1 帧定位锚点但转场延后到下一次同层放置前的常驻区间（`placementAm`/`placementBb`，支持 AmS1–8/BbS1–8；短于 `2*dur+1` 丢弃并报 `W_PAM_MET_DROP`/`W_PBB_MET_DROP`）；`motion.rs` 的 `cross_check`/`cross_mark`/`cross_alpha`/`cross_motion` 与 `Segment.amCross`/`bbCross` 对齐 Echo 交叉溶解（`->` 前半旧→新、`<-` 后半新←旧）；`stage.js` 据此绘制旧/新混合与常驻放置区间 alpha，旧编译产物回退 `transition`。
- 背景切换还支持 `white/push/cover` 等（见 `stage.js` 与 `motion.rs`/`perf.rs` 目录）。
- **互动演出**（`interactive.rs`，YAWMP v5.1.0）：
  - 指令：`<interactive>:mode=turn,weaken=dim,back=45,down=30,in_dur=15,out_dur=15,dist=64`；`mode=host,host=主角,major=left,weaken=blur`；`mirror,side=left,flip=1`/`side=right|both`/`target=角色名`/`flip=toggle|1|0`；`clear`（支持 `target=`/`side=`）；`<act>:mirror,flip=toggle`；`<set:dialog_mode|host_char|major_side|mirror_left|mirror_right|weaken_type|weaken_rate|portrait_in|portrait_out|portrait_dist>`。
  - 状态：Turn/Host 槽位分配与复用、角色交替进出场、未发言方 `dim/opacity/blur/exit/none` 弱化、同桌互动期间跳过强制自动避让；`SpriteState.mirror` + `interactive: Option<InteractiveSpriteMeta>`；`InteractiveState::sync_scene_sprites` 让 `<interactive>:clear` 在非对白行也生效。
  - 台词内联控制：`\S[差分名或Animation媒体名]` 或 `[switch:目标]`/`[切换:目标]`（中途切立绘，按文字进度偏移）、`\D[...]` 立绘抖动、`\Z[...]` 对话框抖动、`\W[n]`/`\WS`/`\NW[n]`（剥离保留纯文本）；`richtext.rs::extract_inline_events` 保留 `[b]/[fg:...]` 样式；`PortraitManager::resolve_switches` 解析资源并生成 `act.shake` Cue；`frame-layout.js::ivState(sp,t)` 确定性计算位移/透明/变暗/模糊，正倒拖/跳帧/离线出片一致。
- **Sprite 眨眼与口型**（12-15/16）：
  - `SpriteAnimMeta` 带 `eye/mouth` 字段；`layout.rs` 过滤 `None/NA`；`stage.js` 确定性 Box-Muller 随机眨眼（`eye_loop=[1..n-1]+[n-2..1]`、`normal(mean*fps, std*fps)`、下限=eye_loop 长度），`spriteBlinkTick` 与 Echo `Sprite.get_tick` 语义等价；`MW.Stage.blinkTick` 供 parity 探针。
  - **只有本行第一个说话角色带语音/张嘴**：内核 `timeline.rs` 次要角色 `voiceAsset` 为空；前端 `spriteMouthTick` 无 voiceAsset 返回 0，`drawSprite` 用 `(sp.primary && sm.voiceAsset)` 约束；无语音时嘴型恒帧 0（对齐 Echo `Sprite.py`）。`tools/parity/ui_blink.py` 同时断言眨眼与嘴型沉默（CI 跑）。

## 5. 媒体 / 气泡 / 文本 / 聊天窗

- **媒体定义**：`media.rs` 解析/导出 `.txt` 与角色表 `.tsv`；`RE_mediadef` 19 类可写类型（含 `BuiltInAnimation`，不含 `HitPoint`/`Dice`/`Prop`）与运行时 20 类（含动态生成 `HitPoint`/`Dice`）不要混用。参数保持写入顺序与字面量类型；ID 变化影响 `media_links`/更名。
- **媒体解析对齐 Echo**（`media.rs`/`layout.rs`）：支持嵌套实例 `Main_Text=Text(...)`/`Pos(...)` 解析与往返导出；单参 `Pos(100)` 保留 `pos=[100]`，布局 `media_pos` 解析为 `(100,100)`；Pos/FreePos 坐标向零截断；`PosGrid` 校验 `pos/end` 坐标对、`pos<end`、步长 >0、缺参发 `W_POSGRID`；重复定义后者覆盖保留首位置并报 `W_MEDIA_DUP`；递归扫描 `$引用` 对未定义媒体报 `W_MEDIA_UNDEF`；关键字参数后位置参数/位置参数过多报 `W_MEDIA_POS_ORDER`/`W_MEDIA_ARG`；`layout::resolve_pos_grid_echo` 对齐 `np.mgrid` 点数 `ceil(step)`、小数步长、截断、负下标回绕与高下标夹取。
- **文本折行对齐 Echo**（`richtext.rs`/`layout.rs`）：`echo_text_lines` 处理手动换行（`^`/`#`，不再折行）、按 Unicode 字符数自动折行、行首标点避让/行尾开括号后移、`line_limit=0` 安全；`echo_rich_lines` 保留样式跨行、图标占 1 单元、`[p]/[n]/[r]/[#]` 手动换行；`resolve_bubble_headers` 头文本按 Text/RichText 分流处理换行；前端 Canvas 像素测量仍未全面替换为字符数折行（Rust 助手已备）。
- **导入器/偏好对齐 Echo**：`importer.rs` `remove_emojis`（emoji/肤色/ZWJ/变体/键帽）、`clean_speech`（空串空格、去尾换行、`\n`→`#`、去 `"`/`\`）、Rendered 身份用姓名忽略旧括号 id、RGLoid 名字去 `.差分`/括号后缀、角色表按发言频次降序且 `SpeechRate/PitchRate` 默认 0；`preferences.js` `movieCrf` 默认 24、`importMode` add/replace 默认 add、`alphaexp` 键 `Export.alpha_export`（兼容旧别名 `Export.alphaexp`）。见 `tools/test_parity_text_prefs.py`。
- **透明/色键语义**（`layout.rs`/`stage.js`，12-16 对齐）：
  - `filepath` 缺省/`''`/`None`/`empty|black|white|greenscreen|notetext` 为透明空图：`shape=none`、`image=''`、`w/h=1920×1080`、无名字牌/旁白渐变；`Bubble`/`Background` 空图/色键强制 `scale=1.0`；`Animation(filepath='empty')` 为 0×0；内置色键不注册成素材资产。
  - 旧原生工程（非 `native_style`，如 `雪夜旧宅`）保留原生框与 1.2 行距；回声风格气泡用 1.5 行距等 Echo 默认（pos/mt_pos/ht_pos=0、align=left、vertical_align=top、line_distance=1.5、line_num_est=4、正文 40px 默认）。
  - `BackgroundState` 带 `pos/scale`；透明气泡历史容量按文字高度估算，不用整屏 1080（有回归测试）。
  - 舞台 `paintBg`：`empty` 预览铺棋盘格（`frontend/assets/echo/canvas.png`），离线出片保持全透明；色键按 `cmap` 填纯色；图片按 `pos` 左上角 + 原图×scale 直贴，不 cover 裁切、不默认暗角；暗角仅在显式 `vignette>0` 且非透明底叠加。
- **气泡几何**（`layout.rs` + `stage.js` + `echo-normal.js`）：
  - 整体位置（pos）与正文/标题局部偏移（mt_pos/ht_pos）分开；零/负值保留；固定/透明/图片/常驻气泡不受自动避让/夹紧/自动缩字影响；仅原生默认对话框保留自动布局。
  - 回声文本框居中宽度 `est_width = fontsize * line_limit`；`BubbleHeaderSlot` 带 `line_limit`、`vertical_align`、`line_num_est`；`BubbleState` 带 `font`（主文本）与 `BubbleHeaderSlot.font`，从 `Main_Text`/`Header_Text` 的 `fontfile` 取字体；`BubbleHeaderSlot` 不要误改 `HpLabelStyle`。
  - `Balloon` 多头 `ht_pos` 列表与各头旋转；`DynamicBubble` `is_dynamic/mt_end/fill_mode(stretch/collage)/fit_axis` 九宫/拉伸/拼贴；`HPLabel` 自定义贴图/平铺/裁剪 (`HpLabelStyle`, `drawHpLabel`)；`RichText` 图标字形替换；`Sprite` 多层（body/eye/mouth）；`GroupedAnimation`/`BuiltInAnimation`；`PosGrid`/`BezierCurve` 运行时求值。
  - 角色页预览层序/气泡测试文本与字体栈：`echo-normal.js` 按 `EchoOrder.previewLayers` 叠放，`data-echo-layer="Am1"/"Bb"`；内联 `style` 必须 HTML 转义字体栈引号；`Bubble` 绑定 `ChatWindow:key` 时取冒号前媒体名。
- **富文本**（`richtext.rs` + `rules.rs::richText` + `core.js`/`stage.js`）：
  - 标签：`[b]/[i]/[u]/[x]/[fg:#hex]/[bg:#hex]/[fs:N]/[a]`（重置）；图标 `[key]` 由图标表换成 `TextSpan.icon`；行内事件由 `parse_rich_with_glyphs` / `extract_inline_events` 剥离并保留偏移。
  - 手动换行：Text 的 `#`/`^`，RichText 的 `[p]/[n]/[#]`，由 `richtext::echo_spans` 统一；普通自动换行仍按 Canvas 测量；显式换行优先，不强行打散已超宽的行。
  - 文字/描边样式唯一由 `rules.rs::textStyle` 给（`strokeWidth/strokeColor/dx/dy/projection`）；`RichText` 默认描边 0、不额外投影；斜体参与测量和绘制；素材卡片、右侧预览、舞台标题/正文、离线出片复用同一 Canvas 富文本画笔；默认不加隐式阴影/二次绘制。
- **聊天窗**（`bubbles.rs` + `layout.rs` + `stage.js`）：
  - 按母窗独立保存历史；`<bubble>:母窗` 重显当前历史；`<bubble>:母窗("子键#头文本","正文")` 追加；角色 `Bubble=母窗:子键` 的对白也追加；`<clear>:母窗` 只清目标窗，当前画面要等下一次裸放置/对白才换新历史。
  - 编译顶层 `chatWindows[]`；画面气泡 `chatHistory` 为快照下标；消息含 `startFrame/effect/effectFrames` 支持任意帧复现 `run` 滚动；无效子键 `W_CHAT_KEY`，缺 `子键#头文本` 的带参放置 `E_CHAT_KEY`。
  - `moworkshop_compile`/`moworkshop_frame` 返回 `chatWindows`；`movie.js` 与前端共用。

## 6. 骰子 / 血量 / 回放参数

- `<dice>:(检定名称,面数,目标或NA,出目)` 默认 5 秒；`scene.dice.items[]` 含 `label/faces/target/points/roll/level/success`；`roll` 用剧本出目（允许 0）；目标空或 `ruleless` 看 `level=无检定`，不要用 `success` 判失败；`diceMode` 默认 `COC`（出目 ≤ 目标）、`DND`（出目 ≥ 目标）、`ruleless`；`diceThreshold` 0–0.5（默认 0.05）；`W_DICE_LIMIT` 提示分行，格式/范围错误 `E_DICE`/`400 E_DICE_RULE`；只影响本次编译，不写回。
- `<hitpoint>:(角色,上限,起点,终点)` 默认 4 秒；第四项**不是扣减量**；老稿负数表示相对扣减（回声版按扩展注释保留）；`scene.hp[角色]` 含 `begin/finish/max/delta/start/end`，`current=begin`、`delta=finish-begin`；起终点相同/越界报 `E_HITPOINT`；离场删除记录。
- 配音过滤：`voice_plan`/`synthesize` 可传 `maskedSymbols`（≤128 个 Unicode 字符，提取星标提示后按字符过滤，只影响朗读）；两次调用需相同；不绕过已有录音/禁读保护。

## 7. 导出 / `.rgpj` / 更名广播

- **导出格式**（`export.rs`）：`rgl` / `rgl-echo` / `rgpj`（只返回内容，不写盘）/ `media` / `chars` / `srt` / `csv` / `json`（`.mow.json`）/ `manifest` / `xml`（Premiere 剪辑点清单，非完整 PR 工程）。
- 扩展行双向：`rgl-echo`/`export_doc_script(..., true)` 把回声不认识的扩展行写成 `# [摸工坊扩展] 原行` 注释，`restore_doc_script`/`restore_rgl` 还原真实指令并恢复行内设置；原注冲突用 `# [摸工坊原注]` 保护；导出不重拼原稿；带行设置的导出注释带版本与正文校验（正文改动拒绝错绑）。回声端删掉标记注释会无法还原。
- `.rgpj`：`import_rgpj` 只读，返回 `doc/summary/source/episodes`；`export_rgpj(doc, base, episode)` 合并当前集 + 全局 `config/mediadef/chartab`，保留其它剧集原样；`backup_rgpj` 写回前备份（失败中止）；`createOnly` 同名返回 409 `E_EPISODE_EXISTS`；写回路径来自当前打开工程/服务端校验，不允许任意路径覆盖。
- `_moworkshop` 扩展保存行稳定 ID/淡入、分集设置/原生立绘表等；本应用往返有单测，第三方 EchoForge 打开再保存是否保留未知字段未保证。
- **更名广播**（`boardcast.rs`）：`rename_media`/`rename_character`/`rename_subtype`/`rename_target` 同时更新 media/chars/rgl 三段，返回改动引用处计数，与 Python 原版逐字节口径对齐（历史差异已修：媒体尾部换行、角色表列序/CRLF、`rename_custom` 计数归 logfile 桶）；前端必须调用 `/api/rename`，不做全局字符串替换。
- Premiere XML 细节：视频轨按 `effective_zorder`；动态立绘轨按 `sp.slot`；常驻/BbS 逐槽位底图+文字轨；`forceSplitClip` 切分；`file://localhost/...` 路径编码；`PR_center_arg` 基础运动/缩放关键帧、透明度、标签色。
- 导出/写回安全：`safe_name`；`/api/asset` 白名单 `asset_roots`/`source_files`/当前工程根；`.rgpj` 写回只走 `/api/rgpj/save`。

## 8. 透明导出 / 编辑器增强 / 工作区

- **MP4 黑白蒙版（替代透明 MOV）**：导出界面不再提供 `mov`（仅服务端/CLI/MCP 保留 `format=mov` 兼容）。`format=matte` 输出 H.264/yuv420p 小体积 MP4：`movie.js` 把选中图层的透明画面烘成「黑底白剪影」不透明帧（白色填充 + `destination-in` 取 alpha，再铺黑底），`movie.rs` 以 PNG 流送入编码器，文件名前缀 `黑白蒙版-`、扩展 `.mp4`。`dialogs.js` 的 MP4 格式选项为 `matte`，不再含 MOV；图层复选框覆盖组级键 `bg/am/ams/bb/bbs/subtitle/fx` 与逐槽位键 `am1`–`am10`、`ams1`–`ams8`、`bbs1`–`bbs8`（`#movieSlotDetails` 只列出当前剧本实际用到的槽位）；父组取消勾选时槽位复选框禁用。`mov`/`matte`/`mp4+alphaexp` 缺省 `bg=false`，合并对象/数组 `layers`（未写对象键默认 `true`；数组白名单未列出为 `false`）；不透明 MP4 默认全画并忽略 `layers`。`stage.js` 用 `layerAllowedFor(group, layer)` 按槽位过滤（`AmS`/`BbS` 兼容别名映射到 `ams1`/`bbs1`），背景关闭时清空画布保持透明；出片完成后不污染工程。验收：`tools/test_movie.py`（默认黑底/槽位单选/仅背景/全关/缺省背景关闭）、`tools/test_editor_enhancements.py`（无 MOV 选项、蒙版图层与逐槽位禁用逻辑）。
- **绿色矩形框**：媒体预览 IPW 的「位置+缩放」由斜线改为矩形框 + 四角手柄（`class="ipw-box"`，`pt(d,'p3'/'p4')`，`ipwBoxCornerPatch`），拖任一角保持对角固定等比缩放；兼容原有点击/拖动逻辑。
- **适配画布**：媒体画布右键「适配画布大小」→ `fitCanvasObject()`（`CanvasFit.contain`，等比落入并居中，保留 3 位小数 scale、整数 pos）；新增「填充画布大小」→ `CanvasFit.cover`（铺满并居中，允许负坐标裁切）；「恢复适配前位置」只在会话状态 `MWEcho.state.fitRestore` 记录适配前 `pos/scale`，不写入工程，撤销/切换工程时清空，恢复后删除。旧 `height + anchor=bottom` 立绘按 `heightAnchor` 实际高度适配居中；写回媒体参数并记一次撤销。验收：`tools/test_editor_enhancements.py`、`tools/test_editor_ux.py`。
- **时间轴图层控制 / 槽位徽标**：`timeline.js` 提供 `mw.tlLayerMode`（`all`/`hide`/`focus`）与 `mw.tlLayerFocus`（localStorage 持久化）：`all` 保留全部已用图层轨，`hide` 隐藏常驻辅助层（`AmS*`/`BbS*`），`focus` 只显示指定层；工具栏 `#tlLayerMode`、左栏图层分组提示及“只看此层”按钮、点击图层名切换；不影响片段拖拽/裁剪/播放头。`panels.js` 的图层面板为立绘/气泡行显示槽位徽标 `Am1…Am10` / `AmS1…AmS8` / `BbS1…BbS8` / `Bb`（`data-layer-slot`）。验收：`tools/test_editor_ux.py`、`tools/test_echo_layer_order.py`。
- **专业画布**（`stage-pro.js`）：
  - 坐标可视化：原始锚点、实际边界（含避让/缩放/镜头）、气泡文字区域（同一排版测量，6 次收缩拟合/line_limit/mt_pos）；底部坐标条；覆盖层 `#stageProOverlay`，不进 `#stageCanvas`，校样/导出/截图不受影响（测试比对导出帧哈希）。
  - 构图检查器：只读检测文字溢出/越界/异常缩放/0 宽高；顶条按钮带角标，右侧面板；画面标记红/橙框；**任何选择/悬停/标记都不改 `doc.media`**，不提供自动修复。
  - 智能吸附：候选位置对齐画布边/中心/安全线/其它对象边与中心，洋红参考线；拖动按 Alt 临时关闭；整屏透明底气泡不作吸附参考；播放时暂停测量；松手一次性写回整数 `pos`。
  - 多选/框选/组合变换（Shift/Ctrl、框选矩形、拖动同步位移、锁定对象不动、对齐/等距/缩放 ±10% 经 `MW.mark` 撤销；立绘改 `pos+scale`，气泡只移动不改字号/尺寸）。
  - 锁定：默认锁定常驻气泡/常驻立绘/整屏框饰（`FrameLayout.isMatte`）；`L` 或锁按钮切换；状态存 `localStorage` `mw.stageLocks.v1.<工程路径或名>`，不写工程文件；固定站位 `PosState` 优先于拖动。
  - 副屏窗口：顶条「副屏」复制主画布位图 + 播放/上下句/时间轴；浏览器 `window.open`/Window Management 自动移到副屏；Tauri 拒绝新窗口时退 Document PiP（未在真实桌面人工实测）；关闭清理监听/定时器。
- **共享剧本卡片 / 多角色名 / 定位**：`frontend/js/shared/script-card.js`（`MW.ScriptCard`）是专业 `editor.js` 与 AVG `avg-studio.js` 唯一卡片模型/头部/角色标签来源；`frontend/css/components/script-card.css` 的 `.mw-card` 为共同外观，两侧保留 `.srow`/`.avg-blk` 兼容类。多角色 `[旁白,山崎]` 标题显示 `旁白，山崎`（中文逗号），kind 仍按第一人判断；检查器角色字段显示中文逗号、保存规范为 ASCII。两处卡片右键菜单都有“定位剧本位置”（`MW.locateScriptLine`，2026-12-21 第九轮起落到各自的源码：专业模式把剧本坞切到源码页，`#codeLocateBand` + `.code-highlight .locate` + 行号 `.ln.locate` 高亮整句——台词 + 归它的演出行，范围来自 `MW.ScriptCard.sentenceRange`；AVG 切到自己的「源码」视图高亮 `.avg-blk-text.locate`（一次性导航，不改保存的视图偏好）；普通模式行为不变；不改稿）。AVG 底部 `#avgTimeline` 演出时间轴已删除（`setTlView` 仅兼容空操作，预算 `.avg-prev-sub .avg-badge` 更新保留）。验收：`test_editor_round8.py`、`test_editor_fixes.py`、`test_workspace_views.py`。
- **层级时间轴与 zorder 同步**：`timeline.js buildHierarchy()` 生成根 `data-lane="main"`（label `剧本 · 集名`）+ 六分组：特殊层[视频/演出效果/调整图层]、普通立绘层[图片/角色立绘 Am1..10]、气泡[普通气泡 Bb/常驻气泡 BbS1..8]、常驻立绘层[常驻立绘 AmS1..8/图片/线索]、音效层[音效/对白配音]、音乐层[音乐]。普通模式根默认展开、分组收起，点 `.lane-label[data-group-toggle]` 或右侧 `.tl-group-row` 切换；`#tlModeSeg` 全轨道（`timelineMode='pro'`）强制全部展开；进入专业模式默认 `timelineMode='normal'`（main.js applyURL/setMode）。普通立绘/气泡/常驻立绘三组与组内槽位按 `MW.EchoOrder.effective(config.zorder)` rank 动态排序，改 `doc.config.zorder` 后编译/渲染即同步换位。`mw.tlLayerMode`/`mw.tlLayerFocus` 过滤保留。验收：`test_editor_round8.py`、`test_editor_ux.py`、`test_editor_enhancements.py`。
- **素材拖入与 PR 式左右裁剪**：`panels.js`/`video-library.js` 素材 draggable，dragstart 写 `application/x-mw-asset`+`MW.S.ui.dragAsset`；`features/timeline/library-drop.js`（`MW.LibraryDrop`）负责 pick 规范化、行生成（bg/cast/bubble/bgm）、sfx 追加台词、video 参数、默认 3 秒=`round(3*fps)`（30fps=90f）。`timeline.js` 在 `scrollEl` 接 dragover/drop，按 x 定位帧/目标轨、显示 `.tl-drop-line`，bg/cast/bubble/bgm 一律插入 `<at>:time=(落点偏移,落点+90)` + 内容行（0 帧也固定起点，不能写 `duration=` 否则背景会推进主线拱动后续台词）；sfx 用 `dialogSegmentAtFrame(frame)` 找到覆盖落点的台词句，按 `frame - 句首` 夹到句内写 `{音效;延迟帧}`（不能挂到下一句开头）；video 插入视频行；写 `overrides.lines[line].duration=90`，自动展开所在分组；右裁剪 `.trim-r[data-trim=right]` 写 `<at>:hold`/视频 `dur`+override；左裁剪 `.trim-l[data-trim=left]`：非前进/视频/分轨写 `<at>:offset,hold`，主线前进句缩短时前插 `<wait>:gap` 并写 `<at>:hold=newFrames` 保持其它行起点。所有改动经 `MW.mutateScript` + `relocate` 写回剧本/override，卡片随 compiled 刷新。内核 `timeline.rs` `stmt_frames` 允许 `<background>`/`<BGM>` 的显式 hold/override duration 占 N 帧（其它 0 帧控制行不变），测试 `explicit_hold_gives_background_and_music_a_timed_clip`。toast 设 `pointer-events:none` 防挡把手。验收：`test_editor_round8.py`、`test_editor_fixes.py`、`test_movie.py`、parity 26/26。
- **默认主题跟随系统**：`tools/ui_skin/skin_registry.py` 生成 `frontend/skins/index.js`，`mw.theme` 无保存值时 `pref='auto'`，按 `prefers-color-scheme` 解析；`index.html` 初始 `data-theme-pref="auto"`；`preferences.js` 默认 auto。验收：`test_editor_round8.py` 深/浅系统上下文。
- **AVG 剧本 / 方括号 / 卡片交互**：AVG 的“章节”界面统一改名“剧本”并列出各剧本，仅在普通模式选中对应剧本时自动展开定位；卡片文本类型名“源码”，时长只显示“配音 x 秒 / 约 x 秒读完”，不显示差值。`richtext.rs` 的 `parse_rich_with_glyphs` 只有 `[内容]` 命中图标字形映射才替换，未知 `[xxx,xxx]` 原文按字面保留与可编辑。专业模式剧本坞行采用同一套 AVG 卡片视觉（圆角、彩色左轨、类型徽标、行号）。验收：`test_editor_fixes.py`。
- **素材箱选择与时间轴替换**：素材箱单击只设置 `MW.S.ui.libPick` 并高亮，不修改图片/剧本；双击或明确按钮才快速投放；时间轴片段右键“从素材箱中替换”显式替换（背景/音乐/常驻立绘/气泡合成轨回退找源行）。验收：`test_editor_fixes.py`、`test_workspace_views.py`。
- **时间轴选中 / 裁切 / 删除**：选中已可见片段不滚动，仅窗外稳定居中；`Ctrl/Cmd+K` 在播放头裁切选中片段，`Delete/Backspace` 删除；对话按字符切、视频推进素材 `in=`；背景视频/画中画这类不推进剧情时间的片段必须在第二段前插入 `<at>:N`（按上一占时指令起点/演出段头算），否则两段会挤在 0 帧。点时间轴片段会清掉输入框/旧弹窗焦点，快捷键只认实际打开的弹窗（`#modalRoot.open`）。验收：`test_editor_fixes.py`（含背景视频裁切起点=20）。
- **视频超级键与循环**：`<video>` 参数 `loop=1|0`、`key=none|green|blue|custom`、`keycolor`（默认 `#00b140`）、`tolerance=35`、`softness=12`、`spill=40`；内核 `perf` 目录给默认值；前端 `stage.js` `keyedVideo` 按绿/蓝通道优势或自定义 RGB 距离计算 alpha 与溢色抑制，预览/出片共用；时间轴视频右键弹窗与检查器都可改。验收：`test_editor_fixes.py` 绿幕 alpha 0/前景保持不透明 + 弹窗改蓝幕/循环写回。
- **常驻立绘分组替换（回声）**：`<立绘>：(众人合照,常驻立绘层)` 之后 `<立绘>：(常驻立绘层)` 必须移除 `众人合照`，只保留新分组项；`dispatch.rs` 按重叠/同名成员清理旧槽位后复用。验收：`timeline::tests::replacing_group_persistent_animation_drops_removed_members`。
- **自由工作区 / 原稿定位**：
  - `workbench.js` 分栏树 + 浮动页组；布局存档键 `layout.v2.<view>[.timeline].<screen>.<w>x<h>`；三视图（剧本对照/时间轴模式/完全预览）；拖分隔线/标签分栏/合并/换序/双击浮动/隐藏重开/另存恢复；左侧素材与剧本入口可调出隐藏面板。
  - 原稿定位：显式 `[#]` 优先，已超宽行不强行打散，无手动换行仍自动折行；图片未就绪也按原稿定位，行距不推移首行；原始锚点保留（不因自动避让改写立绘/气泡坐标/缩放，负坐标保持）；自动站位、主动镜头、动画仍有效；局部放大与坐标分开，「适应」回完整画面；预览描边不占画布尺寸。
- **GPU 模式**：`frontend/js/gpu-mode.js` `MW.GPU` 管理 `mw.gpuMode`（缺省视为开启）、渲染器探测（`WEBGL_debug_renderer_info`）、`html/body[data-gpu]`；`index.html` 头部内联脚本首帧前置 `data-gpu=1`；`gpu-mode.css` 提升画布/面板/滚动区/拖拽浮层；`lens-pixels.js` WebGL 用 `powerPreference:'high-performance'`；设置偏好 `gpuMode` ↔ `System.gpu_mode`；关闭仅排障，不改数据/坐标/导出。
- **拖拽性能**：`workbench.js` 拖动 rAF 合并、原地 `updateGeometry()` 不重建 DOM、`.wb-ghost/.wb-hint/.wb-size` 浮签与落点动作、Esc 取消还原；`stage.js` 拖动实时坐标标签/吸附提示、`stage-pro` 拖动中跳过卡片/检查/角标重建，“松手后统一刷新”。

## 9. 统一可编辑演出（当前落地与边界）

- 模板：`<compose>:名称|帧数|JSON`；v1 字段（版本、帧率、自由叠放、剧情标记、阵容、图层、关键帧、未知字段保留）；v2 增加水平/垂直离散翻转轨道（每点 `[帧, 横翻, 竖翻]`，空值延续）；无 v2 能力保持 v1；未知版本/效果不静默接受/丢失，未知效果显示缺失占位；损坏数据先备份再恢复。单模板约 2MB / 256 层 / 每层 4096 关键帧；组合最多 6 层。
- 效果：局部色相/饱和度/曝光/模糊/发光按列表顺序执行，再按对象透明度/混合放入父组合；全局效果按图层位置处理已合成画面；翻转在打点帧立即生效；区间左闭右开；五项独立调色、七种缓动、透明度、调整时长（跨区媒体/循环截断/不足一帧/超限会禁用并提示）；`cine.js`/`composer.js`/`motion-tools.js`。
- 稳定身份/单句：`overrides.lines[].id/fade`；`fade` 0–600 帧、anchor `dialogue-start`、target `speakers`；`LineFadeSpec` → Timeline `line.fade` alpha cue；复制换 ID、移动保留 ID、重复句歧义保留待恢复；普通检查器 + AVG 检查器共用 API；`MW.duplicateLine`/`MW.cloneLineOverrideTo`；`.rgpj` `_moworkshop` 往返。
- 模板/素材槽：`casting.js`/`containers.js` 稳定槽位 ID，支持说话人/指定角色差分/背景/固定素材；手动换图解除旧绑定；模板来源编号/名称/内容指纹提示，100 实例彼此独立；三张不同尺寸/透明边距立绘脚底最大差约 0.07px（动作/效果/翻转保持）。
- 序列/总剪辑台：`sequence.rs`/`sequences.js` 支持 natural/fit/markers 三种同步、折叠展开、定位、全局媒体/字幕/标记（`# mw-global:` 作品帧，支持裁入/增益/淡入淡出）；常驻对象显示状态区间；并行剧本共用舞台/角色表；同轨重叠报错、不同轨可重叠。
- 导出与规模：行覆盖/分集冲突/原生计时保留；普通/回声版本首行校验防行绑定错位；回导四次恢复透明度点；1200 句/220 层/5280 关键帧实测（数字为当时机器观测，不作永久性能承诺）。
- **未宣称完成**：实施方案中更长期的跨模式统一撤销、外部进程控制台、第三方 `.rgpj` 未知字段保留、全入口逐项验收、数小时长片耐久、真实双屏 PiP 等仍属后续/边界；界面透明 MOV 已由 MP4 黑白蒙版替代（`format=mov` 仅留 API 兼容）；`方案文档` 不是完成证明。

### 第四十五轮（2026-12-24）· 素材库/演出台/容器时间轴/调整图层

- **素材库精简**：`frontend/js/features/library/material-panels.js`（`MW.Features.Library.createMaterialPanels(ctx)`）按页签渲染；页签顺序固定 `layers`(当前图层使用预览) → `cast`(角色立绘) → `scene`(场景) → `audio`(音频素材) → `video`(视频) → `style`(特效箱子)。角色总立绘为折叠树（`.cast-tree`/`.cast-toggle`/`.cast-variants`）+ 展开后的头像网格（`.cast-vars .cast-var-face`）；音频直接分 `audio-bgm`(背景音乐)/`audio-sfx`(音效)，不再有 `audio-root` 二级标题；特效箱子含 `style-look`(风格)、`style-bubble`(气泡样式)、`style-quick`(镜头与天气)、`style-perf`(常驻演出特效)；场景页不再含 `scene-quick`；素材库内原「快速插入」和「对话框设计」入口已移除（检查器 `#inspBody` 的对话框设计按钮仍在 `panels.js`）。
- **演出台预览精简**：`frontend/index.html` 的预览区不再渲染 `.stage-hud`、`#stageHint`、`.stage-grain`、`.stage-corner` 的 DOM；`stage.css` 中旧选择器仍可能残留，不能据此判定界面还有元素。
- **AE 逐属性关键帧**：数据存 `layer.extra.animTracks`：变换 `x/y/s/r/o` 与 `params[key]`，每条轨道 `{keys:[{t,v,e,kid}]}`；`features/stage/scene-prop-tracks.js`（`MW.Features.Scene.PropTracks`）提供 `hasAny/get/evalTrack/apply/setKey/remove/shift/retime/keysOf/entryOf`。`scene-engine.js::pose()` 先按旧 `keys` 求基准，再用 `PropTracks.apply` 仅覆盖有轨道的属性；**不写 `animTracks` 时完全沿用旧行为**；`encode/decode` 往返保留旧 `keys` 与 `animTracks`（旧 `keys` 至少保留 1 个）；存在任意逐属性轨道时关闭批量采样快路径。`features/composer/timeline-props.js` 提供属性行（`x/y/s/r/o` + 数值参数/已挂载效果/调整图层参数）、小时钟与关键帧点；开小时钟从旧联合关键帧或当前值播种，关小时钟删除独立轨道并把当前值冻结回 `keys`/`p`；单轨最多 4096 键。
- **调整图层**：`type='效果'`、`fx='adjust.layer'`、`target=0`；`scene-engine.js::effect()` 在绘制顺序中对位于其下方的已合成画面统一应用 `hue`(色相°，-180..180，默认0)、`saturation`(饱和度%，0..400，默认100)、`exposure`(曝光EV，-4..4，默认0)、`contrast`(对比度%，0..300，默认100)、`blur`(模糊px，0..80，默认0)、`glow`(发光px，0..100，默认0)；不修改工程镜头/滤镜/常驻状态；检查器与时间轴共用 `SceneEngine.adjustFields`；`encode/decode` 往返保留。
- **容器设置内置模板条**：`#cmRack` 顶部 `.cr-template-card` 由 `containers.js::templatesHTML()` 取 `templates()` 中 `builtIn` 项（最多 12 张，测试要求至少 8 张）；按钮 `data-cm="rackTplOpen:<id>"` 经 `composer.js` 注入的 `useTemplate` 载入当前草稿（`replace()` 记录撤销）。回归：`tools/test_round45_ui_ae.py`（云端 `editor` 组）。
- **边界**：云端 run 51436141387 全量 12/12 通过（PR #33 合并，提交 `3492e36c0e49f15d7ee5a626223d8449bec4c452`）；`stage.css` 旧样式选择器保留但 DOM 已移除；第45轮交接文档已落盘。

## 10. 限制与错误码速查

| 项 | 限制/错误 |
|---|---|
| 同屏角色 | 10（`Am1…Am10`）；第 11 个 `E_CHAR_MAX` |
| 常驻立绘/气泡 | 8 / 8；第 9 个 `E_AMS_MAX` / `E_BBS_MAX` |
| 媒体 scale ≤ 0 | Echo 抛 `InvScale`；摸工坊兜底 0.05 并报 `W_ECHO_SCALE`（不破坏旧工程） |
| 聊天窗子键 | 无效 `W_CHAT_KEY`；带参放置缺 `子键#头文本` `E_CHAT_KEY` |
| 骰子/血量 | `E_DICE` / `W_DICE_LIMIT` / `400 E_DICE_RULE`；`E_HITPOINT` |
| 写/版本 | `E_CONFLICT`（409）、`E_RANGE`、`E_ARGS`/`E_ARGUMENT`、`E_DOC`、`E_SAVE`、`E_EPISODE_EXISTS`（409）、`E_ORIGIN`（403）、`E_RENDER`、`E_RELINK`、`E_SMART`、`E_LIBRARY`、`E_VOICE`、`E_CHARACTER` |
| 二进制/资源 | >256MiB 单媒体音轨不解码（视频警告只出画面，独立音频报错）；出片输出盘需硬链接支持 |
| 已知边界 | BG1/BG2 未拆逐帧轨（XML 背景单轨）；`render.rs` I/O 例外；`layout.rs` 无独立 Rust 单测（靠契约/浏览器回归）；`echo_log.rs` 与原版差异见文件头；相同对白外部自由文本互换身份歧义；第三方 EchoForge 未知字段保留未验证；PiP 真桌面未人工实测 |
| 透明度越界 | `Some(a) if a <= 100` 采用，其余回退（次要 60）；初始背景 `black` |
| 回声 parity 例外 | 50 条（渲染/IO/格式内部方法 38、其它内部方法 14、正则 2）；`docs/parity-exceptions.md`，`check_matrix.py --strict` 校验理由/责任人 |
- **演出台内置预设/模板与布局（2026-12-21）**：内核 `features/perf/builtin_items.rs` 提供 42 预设 + 11 `<compose>` 模板（`source:"builtin"`，id `preset.a/b.*`/`template.a/b.*`）；服务端 `catalog_items` 与用户 `presets.json` 合并（用户同 id 覆盖内置，删内置仅返回 `E_BUILTIN`）；前端演出台左栏 2×2 栏目页签（模板制作/单句效果/我的预设/我的指令），下栏改为 `#perfMini` 本句时间轴（台词轨+演出轨，可拖动演出条写 `<at>:time=(offset,end)` 改开始时间，保留参数/时长），右栏移除“这段里已有的演出”。专业素材库分组可折叠（`mw.libCollapsed`），音频/角色/场景用双列网格。验收：`test_editor_fixes.py`、`test_editor_round8.py`。
- **第九轮交互约定（2026-12-21）**：① 剧本卡片（专业 `editor.js`）的本句声音用 `features/editor/sound-chips.js` 画成「名称 · 时长」条目（最多 3 条，其余 `+N`），时长由全应用共用的 `MW.SoundDuration` 按素材路径缓存（浏览器读音频头，解不了的格式问 `/api/audio/probe`，最多 6 个并发）；时间轴音效层同一份数据：声音块宽度 = 秒数 × 缩放（量不到时长时退回 0.28 秒的细条）。② 演出台「结尾还原」= `features/perf/restore-at-end.js` 纯逻辑 + `perf-stage.js` 把复位行当真实剧本行写入：镜头位移结束处写回演出前的镜头（默认镜头 → `<fx:camera.reset>:time=(结束,结束+1)`；之前推过 / 平移过 → 逐项写回原值）；一直生效的滤镜 / 氛围 / 粒子 / 背景视频在这一句末尾复位——滤镜写回原强度、聚光蒙层写回原半径（`radius=(0,0)` = 关掉，内核 `apply_fx.rs` 支持）、氛围先 `amount=(0,0)` 再把它清零的泛光 / 模糊 / 黑白 / 速度 / 胶片 / 扫描 / 色差 / 黑边 / 暗角 / 压暗逐项写回并恢复色调；幕布合上后接着打开。闪白、震屏这类自己会退场的演出不提供开关。复位行跟演出一起撤销 / 移动 / 改时间。③ 演出台各效果栏目 = 该类效果 + 基于它的内置 / 自存预设（内置排前面，栏目计数同步）。④ 专业素材库可从窗口外拖文件：`features/library/library-files.js` 定每个文件夹收什么（角色立绘 / 场景收图片，音频收音频，风格收气泡图片 / 字体，视频收视频，图层不收），拖错类型提示「…是音频文件夹，不接收「图片」：文件名。这里可以放：…」，拖对类型走 `/api/media/upload` 入库并按官方默认值新建素材定义；右键「重命名」「删除」只对工程内（`@/`）或上传库（`projects/.moworkshop/media`）的文件动磁盘（`/api/media/file-rename`、`/api/media/file-delete`，同源保护），工程外的外部文件只解除引用。⑤ 预览倍速 0.5 / 1 / 1.5 / 2 / 2.5 / 3。⑥ 普通 / 专业 / AVG 三个编辑页面各自记住停留的行与帧（`main.js` 的 `MW.ModeMemory`，按行锚跟随增删迁移，换工程清空；演出台不记，始终跟着进来时选中的那一句）。验收：`test_editor_round9.py`，内核语义见 `timeline/tests.rs::restore_at_end_lines_return_the_picture_to_before`。

## 第四十三轮（2026-12-24）· 气泡/文字坐标同源规则

- **字体度量**：`frontend/js/domain/font-metrics.js` 解析 sfnt 的 `head.unitsPerEm`、`hhea` ascent/descent/lineGap 与 `OS/2` fsSelection(bit7 USE_TYPO_METRICS)/typo 度量；`ascentPx = ceil(ascent/upm*size - 1e-4)`、`lineHeightPx = ceil((ascent+descent)/upm*size - 1e-4)`。`stage.js` 的 `baselineOffset(g, family, size)` 返回 FreeType 行顶到基线距离（与 `line_distance` 无关），仅无度量时回退 Canvas；`bubbleFontHeight(g,family,size)` 返回行高。默认字体路径 `SourceHanSansCN-Regular.otf`（带或不带 `assets/`）直接映射内置字体栈。
- **换行**：普通 Text 按字符数 `line_limit` 折行并做避头尾（`，。？！、` 不上行首，`<([《（【“` 不下行尾）；RichText 只按字符数（图标算 1）；含换行符或以 `^` 开头为手动换行，只按换行符切，不再自动折行，末尾空行保留；`line_limit=0` 不折。`layoutText` 的 `echoPlain`/`echoRich` 模式调用 `MW.EchoText.lines`，其他模式仍按宽度。`BubbleState.is_rich_text`（camelCase `isRichText`，默认 false）随编译进入 Segment，前端 `echoWrapModeOf` 优先识别。
- **DynamicBubble**：`dynamicBubbleMetrics` 返回 `{mw,mh,W,H,x1,y1,x2,y2,xlim,ylim,rowX,rowBaseline,headerX,headerY,headerBaseline,lines}`；`mw=trunc(natW*scale)`、`mh=trunc(natH*scale)`；`ylim=(行数-1)*fs*lineDistance + bubbleFontHeight`；`fit_axis='vertical'` 时 `xlim=x2-x1`、`horizontal` 时 `ylim=y2-y1`；头文本在 `ht_pos > mt_end` 时按回声偏移到扩展区。`drawDynamicNineSlice` 按缩放刻度映射到原图源坐标；`collage` 用缩放后切片尺寸平铺并裁剪；`drawDynamicBubble` 裁剪到 `W/H`。媒体预览 `dynamicSample/paintDynamicSample` 画九宫底图并非 CSS 缩放近似。
- **裁剪/头部/效果**：图片气泡与 `shape='none'` 的 `w/h>0` 气泡把文字裁剪到表面矩形；头部只取首行且用自身 `h.font`；`effect='all'` 在 `start+eFrames` 完成；右键整句预览 512×288、面板宽 `min(560px,92vw)`。
- **IPW/加载顺序**：`ipw-geometry.js` 对原生气泡用 `geom.w/h`（缩放后尺寸）作为预览尺寸；DynamicBubble 只画洋红 `m0` 锚点，不重复画蓝色 `b0`。`index.html` 中 `domain/font-metrics.js`/`domain/echo-text.js` 在 `core.js` 前；`movie.html` 中两者在 `core.js` 前且 `media-codec.js` 必须与 `core.js` 相邻（契约字符串）。
- **边界**：`export.rs::dynamic_bubble_target_dims` 仍是导出近似尺寸；`^` 手动标记在头文本规范化后不保留；RichText 行内 `[fs:N]` 基线仍按行字号。

## 11. 模块化 / 命名 / 复用约定（第44轮起硬规则）

- **先拆再写**：新增/修改复杂功能必须按 `SKILL.md` §3.10 拆模块；不要继续往控制器/门面堆代码。判断标准：可独立描述的一组状态/渲染/表单/命令逻辑、预计让控制器涨几百行、或已有同 area 目录时，必须放 `features/<area>/<topic>.js` 或 `features/<area>/<topic>.rs`。小修不要为拆而拆；**同一规则只允许一份实现**。
- **前端命名与工厂**：
  - 目录 `frontend/js/features/<area>/`，area 当前为 `stage / echo-normal / timeline / dialogs / editor / avg-studio / perf / library / composer`；文件名用小写连字符主题词（如 `bubble-dynamic.js`、`clip-writeback.js`、`rgl-completion.js`、`material-panels.js`、`timeline-props.js`、`scene-prop-tracks.js`）。其中 `features/stage/scene-prop-tracks.js` 导出的是共享对象 `MW.Features.Scene.PropTracks`（非 `createXxx` 工厂），供 `scene-engine.js`、`composer.js`、`motion-tools.js` 与 `timeline-props.js` 共同消费。
  - 文件头必须有注释块：`Layer: feature (<area> · <topic>)`、`Responsibility`、`Depends on`、`Exposes: MW.Features.<Area>.createXxx(ctx) -> {...}`。
  - 代码统一 `(function () { 'use strict'; const MW = (window.MW = window.MW || {}); MW.Features = MW.Features || {}; MW.Features.<Area> = MW.Features.<Area> || {}; function createXxx(ctx) { ... } MW.Features.<Area>.createXxx = createXxx; })();`；不要顶层 `const/let`、不要自动执行 DOM 副作用。
  - 工厂名用 `create<主题>`（`createBackgroundPainters`、`createHierarchy`、`createRglCompletion`、`createRestore` 等）；依赖一律经 `ctx` 注入（`MW`、`esc`、`open/close`、getter、回调），不直接读控制器闭包变量、不反向调用控制器私有方法。
  - 控制器保留状态、事件编排、公开对象/函数与旧入口（`MW.Stage`、`MWEcho`、`MW.Timeline`、`MW.Dialogs`、`MW.AVG`、`MW.Perf`、`RGL` 等），只把纯逻辑/渲染/表单/菜单委托给工厂；**旧公开 API 不许改名/删除**。
  - 脚本顺序：feature 必须排在控制器 `<script>` 前并符合依赖；出片用到的 `features/stage/*` 还必须进 `frontend/movie.html`；不要用 `defer`/`type="module"`（全站经典同步脚本）。
- **Rust 命名与门面**：
  - 子模块放 `crates/kernel/src/features/<area>/<topic>.rs`（或 `crates/server/src/features/<area>/<topic>.rs` / 同级 `<capability>.rs`）；area 当前为 `timeline / perf / export / interactive / rgpj / boardcast / echo_log / syntax / snippets / importer`。
  - 门面文件保持原文件名/路径，用 `#[path = "features/<area>/<topic>.rs"] mod <name>;` 挂载，`pub use <name>::{...}` 重导出旧公共 API；`#[cfg(test)] #[path = "features/<area>/tests.rs"] mod tests;` 保持 `::tests` 路径（`perf::tests`、`interactive::tests`、`rgpj::export_tests` 等）。
  - 子模块用 `use super::*;` 或门面显式导入；跨子模块辅助 `pub(crate)`/`pub(super)`，不要 `pub` 扩大公开面；避免在子模块复制共享 helper（放门面或 `common.rs`）。
  - **例外**：`rules.rs`、`richtext.rs`、`layout.rs`、`model.rs`、`media.rs`、`motion.rs`、`formulas.rs` 不拆，`rules::revision()` 直接哈希这些文件；`domain/layers.rs` 保持纯 std。
  - `server/lib.rs` 保留 `App`/`run*`/路由委托/共享 `pub(crate)` 辅助；拆出的 `project_store`（存档/封套）、`project_open`（打开/导入）、`asset_serve`（素材白名单/静态）、`http_transport`（连接/Range/JSON）、`perf_support`（预设/ffprobe）、`video_list`（视频/产物）、`assistant_ops`（助手）由路由组经 `super::super::super::*` 调用；新增能力按同样粒度放同级 `<capability>.rs`。
- **复用与去重**：
  - 跨模块共享的纯逻辑放 `frontend/js/domain/*.js`（挂 `MW.*`）或 Rust 共享规则（`rules.rs` + WASM）；不要在多个 feature 里各写一份。
  - 时间/坐标/模板/富文本/描边只认 Rust 真值与 `MW.Rules`/`MW.Coordinates`；图层只认 `EchoOrder`/`domain/layers.rs`；媒体时钟只认 `StageDomain`；声音合成只认 `domain/sound-magic.js`；卡片模型只认 `MW.ScriptCard`；素材库文件规则只认 `MW.Features.Library`；逐属性轨道读写/求值只认 `MW.Features.Scene.PropTracks`（`layer.extra.animTracks`），调整图层参数只认 `SceneEngine.adjustFields`。
  - 控制器与新模块之间、控制器与其他公开对象之间只通过 `MW.*` 公开数据契约/事件协作，不导出内部闭包/状态对象。
- **拆分登记清单（缺一不可）**：`docs/FILE_MAP.md`；`docs/modules/*.md` + `docs/modules/refactor-module-map.md`；`docs/维修手册.md`（若已存在）；`frontend/index.html` 与 `frontend/movie.html`；`tools/contract_review.py` `_BUNDLES`；测试与 `tools/cloud_branch.py` `FILES`（二进制 `BINARY`）+ `tools/cloud_regression.py` 组；必要时 `.github/workflows/codex-windows.yml` 与 `tools/check.py`。
- **兼容与安全**：保留旧入口文件、旧 `crate::<module>::*` 路径、旧公开函数/对象；不改 `model.rs` 序列化字段名/camelCase 契约；拆分不得改变输出/坐标/计时/导出结果；`contract_review.py` 合并读取模型依赖模块路径不被删除/改名；拆完先跑 clippy + workspace lib 测试与对应浏览器回归，再交云端同源构建。
