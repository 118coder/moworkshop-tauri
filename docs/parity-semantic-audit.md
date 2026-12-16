# 声明面/行为面语义审计闭环记录（策划案第 6 节）

- 日期：2026-12-16
- 触发：P0/P1/P2/P2b/P2c/P2d 机器门禁全绿（除 7 天 fuzz 时间项），按策划案第 6 节启动三代理语义等价审计。
- 协议：代理 A 只读 Echo 源码列语义；代理 B 只读我方实现列语义；主代理做 C 对照，逐条裁决"真遗漏 / 实现位置不同 / 已由其他层覆盖"，每条转成新用例、新断言或明确驳回理由。

## 一、审计发现的真缺口（已闭环）

### F1 · Balloon 多头锚点 blue.b1..bn 从未进差分
- 来源：代理 A 确认 Echo `Balloon.get_pos()` 为每个真实 Text 头生成 `blue.b1..bn`（`Medias.py:1076-1086`）；代理 B 指出我方快照只导出 `green.g0`（`layout.rs:1067` 注释明说"Balloon 的 ht_pos 是列表，此处只取单值气泡"）。
- 裁决：**真缺口**。原 `media_balloon` 用例虽是双头，但语义快照层只比 g0，多头几何完全没机器验证。
- 闭环：
  - 新用例 `tools/parity/cases/audit_balloon_multi_header.json`（3 个 Text 引用、2 个头、b0/b1/b2 全锚点）。
  - Echo oracle 语义快照导出 blue（`echo_oracle.py`）；内核 `media_semantics_snapshot_with_sizes` 按 Echo 公式导出 b0/b1..（`layout.rs`）。
  - 公式：b0 `mt_pos→[mt_pos.x+line_limit*fs, mt_pos.y+line_distance*fs*line_num_est]`；bN `ht_pos[i]→[ht_pos[i].x+line_limit*fs, ht_pos[i].y+fs*1.5]`。
  - 结果：新用例 blue 三锚点两端精确一致（int/float 容差内），差分 0。
  - 回归过程中据 Echo 源码细化三类分支：Bubble 有 b0+b1、Balloon 有 b0+b1..bn、DynamicBubble 无 b0（主文本走 magenta.m0）仅 b1；ht_pos 缺省按 (0,0)。全量 26/26 用例全绿，clippy 干净，新增内核单测 `echo_bubble_blue_anchors_match_source_rules` 固化三类规则。

## 二、审计发现但核为误判（已驳回，记录理由防重复挖）

| 代理指出 | 核对结论 | 依据 |
| --- | --- | --- |
| `mt_rotate` 未进入 `BubbleGeom`，疑似遗漏 | 误判。主文本旋转在前端 `bubbleTextCSS(rotate)`（`echo-normal.js:1624`），头文本旋转在 `BubbleHeaderSlot.rotate`（`layout.rs:700`）→ `stage.js:1086`；已实现，只是不在 BubbleGeom 主结构里 | 源码逐行核对 |
| 50 条例外过宽，约 35 条 preview/display/draw/render 方法用户可见 | 部分误判。Echo 的 `export()` 例外由我方 `export.rs` 的 srt/csv/manifest/xml_video_clip/xml_audio_clip 管线覆盖；`preview/display` 是 Echo GUI 内部调用，我方由 Rust kernel + Canvas 等价实现，非同名 API。这类"方法名相同≠需逐方法复刻" | `crates/kernel/src/export.rs:285,323,371,484,589` |
| Sprite 眨眼随机种子只取字符串长度，可能不等价 | 已在 P2c 核查：`stage.js:spriteBlinkTick` 与 Echo `Sprite.get_tick` 的 `eye_loop`+正态间隔+seeded 随机语义等价，并有 `ui_blink.py` Playwright 断言守门 | 第七轮交接文档 + `tools/parity/ui_blink.py` |

## 三、待观察（不属于当前验收阻塞）

- 测试文本细节：RichText 标记、HPLabel 多行、DynamicBubble 随机行数的预览测试文本，Echo 与前端简化实现存在字面差异。这些只影响 GUI "测试文本"按钮显示的占位文字，不影响正常剧本渲染与导出；如需 100% 一致可另立用例，但不阻塞第 7 节验收（其验收锚点是清单/用例/像素/fuzz）。
- `regex:RE_asterisk`：Echo 星标标记走语音合成，我方走 voice_plan，已登记例外，不影响复刻范围（TTS 属摸工坊独有工作流）。

## 四、闭环状态
- 真缺口 F1：已修复并纳入 26 用例集合。
- 误判 3 类：已记录理由，不再重复排查。
- 待观察 2 项：不阻塞验收，留作后续增强。
