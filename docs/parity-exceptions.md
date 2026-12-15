# 回声工坊复刻例外登记

> 自动生成依据：`tools/parity/parity_exceptions.json`。本文件给每个例外补上人类可读的分类、理由与责任人。
> 规则：任何未纳入双端差分的 Echo 条目都必须在此登记；新增例外必须说明理由，并经责任人确认。
> 责任人：摸工坊维护者（118coder）。更新日期：2026-12-16。

## 为什么要登记例外

厘米级复刻的目标是「用户可见行为与参数语义一致」，不是「内部方法逐个同名」。
Echo 用 pygame + Qt 实现，摸工坊用 Rust kernel + Web Canvas 实现，二者渲染引擎、字形处理、音频管线本质不同。
因此凡 Echo 的**内部渲染/IO/格式方法**与摸工坊无同名 API 的，登记为例外；其可见效果由以下两类可执行验证覆盖：

- **媒体定义差分**（`tools/parity/cases/*.json`，focus=`media_defs`）：逐参数比对 Echo 自身解析结果与摸工坊 `list_media`，覆盖 17 媒体类 / 56 参数 / 5 色键。
- **场景帧语义差分**（`tools/parity/verify_3projects_full.py` 与 UI 审计）：覆盖真实工程中的气泡几何、透明底、预览效果。

## 例外分类

| 分类 | 数量 | 说明 |
| --- | --- | --- |
| 渲染/IO/格式内部方法 | 38 | Echo `render*/draw*/preview/export/display/waveplot/recode/dBFS/raw` 等 pygame 像素/字形/音频层实现；摸工坊由 Rust kernel + Canvas 等价实现，非同名 API。 |
| 其它内部方法 | 14 | Echo 的配置归一化、辅助计算等内部方法；可由构造参数差分间接验证，不逐方法暴露。 |
| 正则实现差异 | 2 | `RE_asterisk`（星标配音标记）、`RE_hitpoint`（血条由 kernel hitpoint 模块承载，非同名正则）。 |

## 例外明细

完整逐条清单（echo_id → 理由）见 `tools/parity/parity_exceptions.json`，并由 `docs/parity-matrix.md` 的 `exception` 状态行引用。
每条例外的 `note` 字段即为理由，`check_matrix.py --strict` 会校验：例外项不计入 `needs_test`，但必须有非空理由。

### 摸工坊独有功能（不纳入对标范围）

以下功能为摸工坊扩展，Echo 无对应，不属于复刻范围，天然不进矩阵：AVG 工作室、配音工作台、聊天窗扩展、皮肤系统、剪辑台、智能建项、AI 面板、云端出片/截图工作流。

## 例外审计

- 每次新增例外必须在 `parity_exceptions.json` 写理由；`check_matrix.py --strict` 保证理由非空。
- 子代理语义审计只审这些例外项与已映射项，不再漫无目的找遗漏（见策划案第 6 节）。
- 例外项若后续在摸工坊实现了同名可对齐 API，应从例外移除并补对应用例。
