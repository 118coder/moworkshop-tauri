# 摸工坊 · 样式分层与界面改造指南

给以后「改界面 / 加新界面 / 让子代理改某个区域」的人看。做完请让
`python tools/ui_skin/skin_lint.py --strict` 报 0 错误、`python tools/ui_skin/ui_audit.py` 对比度和字号达标。

## 1. 四层结构

| 层 | 位置 | 放什么 | 不许放什么 |
|---|---|---|---|
| `tokens` | `css/core/tokens.css`（默认值）+ `skins/<皮肤>/tokens.css`（覆盖） | 所有契约 token 的取值 | 规则 |
| `structure` | `css/core/layout/*.css` | 位置、尺寸、间距、排列、层级（position / display / flex / grid / width / height / padding / margin / gap / overflow / z-index） | 颜色、圆角、阴影、字体、字号、透明度、过渡动画 |
| `components` | `css/components/*.css` | 所有视觉：颜色、边框色、圆角、阴影、字体字重字号、透明度、过渡 | 写死的颜色、未知变量、px 字号 |
| `skin` | `skins/<皮肤>/components.css` | 皮肤自己的覆盖和移植的第三方控件（换肤手册另见 `交接文档/`） | —— |

**层序规则**：后面的层整体压过前面的层，层与层之间不比权重。
所以同一个属性必须写在同一层：比如 `.x{opacity:0}` 和 `.x.open{opacity:1}` 必须在同一个文件里，否则会出错。
**不要用 `!important`**：在层里它会反转优先级。

**业务 JS 里不写内联样式**：颜色、字号、边框、圆角、背景一律写成类名，样式放进 `css/components/`。
只有「运行时算出来的坐标」才允许内联（时间轴片段的 `left/width`、画布里对象的定位、说话人色 `style="--sp:…"`）。
理由：内联样式永远压过层，换皮肤 / 切暗色时它不会跟着变。

## 2. 契约 token 速查（完整注释见 `frontend/css/core/tokens.css`）

- 表面：`--bg-app`（最底）/ `--bg-surface`（面板）/ `--bg-sunken`（凹陷）/ `--bg-raised`（浮层）/ `--bg-inverse` + `--fg-inverse`（反色底）
- 文字：`--fg-1` 主 / `--fg-2` 次 / `--fg-3` 弱 / `--fg-disabled` / `--fg-on-accent`
- 强调：`--accent` `--accent-2`，派生 `--accent-hover` `--accent-press` `--accent-soft`（淡底）`--accent-line`（淡描边）`--accent-ink`（强调色的**文字版**）
- 状态：`--ok` `--warn` `--danger` `--info`，淡底 `--ok-soft` `--warn-soft` `--danger-soft` `--info-soft`，**文字版** `--ok-ink` `--warn-ink` `--danger-ink` `--info-ink`
- 线：`--line-1`（发丝）/ `--line-2`（强）
- 交互罩：`--hover` / `--press`；选中 `--selected`；聚焦 `--focus`；选区 `--selection`；压暗 `--scrim`
- 内容分类色：`--kind-dialog` `--kind-narration` `--kind-scene` `--kind-perf` `--kind-logic` `--kind-music` `--kind-sfx` `--kind-bg` `--kind-fx` `--kind-title` `--kind-dice`
- 数据图形：`--playhead` `--wave` `--grid-line`
- 图标栏：`--bg-rail` `--fg-rail` `--fg-rail-active` `--rail-hover`
- 字体：`--font-ui` `--font-mono` `--font-display`；字号 `--fs-1` 11 / `--fs-2` 12 / `--fs-3` 13 / `--fs-4` 15 / `--fs-5` 18 / `--fs-6` 22；行高 `--lh-tight` `--lh`；字重 `--fw-medium` `--fw-semibold` `--fw-bold`
- 形状：`--r-1` 4 / `--r-2` 6 / `--r-3` 8 / `--r-4` 12 / `--r-5` 16 / `--r-pill`；控件高 `--ctl-h` 28 / `--ctl-h-sm` 24 / `--ctl-h-lg` 32；图标 `--icon-sm` 14 / `--icon-md` 16 / `--icon-lg` 20
- 阴影：`--shadow-1` `--shadow-2` `--shadow-3` `--shadow-accent`
- 动效：`--ease-out` `--ease-spring` `--ease-in-out`；`--dur-fast` 100ms / `--dur` 160ms / `--dur-slow` 260ms
- 间距：`--s1` 4 / `--s2` 8 / `--s3` 12 / `--s4` 16 / `--s5` 24 / `--s6` 32
- 密度（外壳尺寸）：`--rail-w` `--top-h` `--status-h` `--bar-h` `--bar-h-lg` `--lib-w` `--insp-w` `--tl-h` `--dock-h` `--lane-h` `--ruler-h`

**业务 JS 会往元素上写的局部变量**（样式可以读，但别指望在 token 里找到）：
`--fill`（滑块进度，皮肤运行时自动维护）、`--rail`（编辑器行号栏宽）、`--sp`（说话人色）、`--speaker-color`（时间轴说话人色）、`--dot`（角色圆点色）。

**键盘（`ui_a11y.py` 会查）**：
- 用 div 画的「按钮 / 开关」要能聚焦：开关 `.toggle` 由 `main.js` 的 `a11yToggles` 自动补 `tabindex` / `role="switch"` / 状态，名字取同一行里的 `.t`；新加别的「div 当按钮」要自己补 `tabindex="0"` 和键盘响应。
- 关掉 `outline` 的地方必须有看得见的替代焦点环（输入框用 `box-shadow` 光圈、滑块画在圆钮上、剧本编辑器画在外框内侧）。
- 弹窗里的 Tab 由 `dialogs.js` 负责绕圈，关掉后焦点回去；不要在弹窗里自己再拦 Tab。

## 3. 设计语言（所有区域统一）

- **面板**：一整块 `--bg-surface`，面板之间用 1px `--line-1` 分隔；不给面板画外框和投影。
- **卡片**：`--r-4` 圆角 + 1px `--line-1` 描边，底 `--bg-surface`；悬停描边 `--line-2` + `--shadow-1`；选中描边 `--accent` + 外圈 `0 0 0 3px var(--focus)`。
- **行**（列表 / 剧本 / Block）：默认透明；悬停 `--hover`；选中 `--accent-soft`，左侧 2px `--accent` 指示条。
- **标签 / 计数**：`--fs-1` + `--fg-3`；数字一律 `font-family: var(--font-mono); font-variant-numeric: tabular-nums`。
- **分类色块**（片段 / Block）：底 `color-mix(in srgb, var(--kind-x) 14%, var(--bg-surface))`、描边 `color-mix(in srgb, var(--kind-x) 40%, transparent)`；里面的字如果要带分类色，用 `color-mix(in srgb, var(--kind-x) 62%, var(--fg-1))`（往前景色里混一截，亮暗都读得清）。
- **说话人 / 角色的彩色名字**：数据色（用户给角色配的颜色）比较浅，直接当字用读不清。规则是「数据色通过 `--sp` 传进来，文字用 `--sp-ink`」：
  在拿到 `--sp` 的元素上写 `--sp-ink: color-mix(in srgb, var(--sp, var(--fg-1)) 45%, var(--fg-1));`，文字 `color: var(--sp-ink)`；色条、圆点、头像描边仍然用 `--sp` 原色。
- **弱化区块**：`--bg-sunken` 底 + `--r-3` 圆角，不要边框。
- **最小字号 11px**：任何地方不小于 `var(--fs-1)`。
- **对比度底线（WCAG AA）**：正文要 4.5:1。所以有一条硬规矩——
  **底色、线条、圆点、图标用「成品色」（`--accent` `--danger` `--kind-*`）；当文字用「文字版」（`--accent-ink` `--ok-ink` `--warn-ink` `--danger-ink` `--info-ink`，或往 `--fg-1` 里混）**。
  `tools/ui_skin/ui_audit.py` 会逐处量，不达标会报出来。
- **动效**：`var(--dur) var(--ease-out)`；需要回弹的用 `var(--ease-spring)`。
- 亮 / 暗两套靠 token 自动切换，**任何地方都不要为暗色单独写规则**。

## 4. 共享控件（已有，不要在你的区域文件里重写）

`.btn*` `.icon-btn*` `.play-btn` `.ai-btn` `.echo-rail .rail-btn*` `.topbar*` `.statusbar*`
`.library .panel-head` `.insp-head` `.tl-head` `.lib-tab*` `.dock-tab*` `.insp-tab*`
`.seg*` `.seg-mini*` `.chip*` `.speed-chip*` `.badge*` `.kbd` `.divider*` `.empty*`
`.input*` `.select*` `.textarea*` `input[type=…]` `select` `.toggle*` `.field > label` `.field .val*`
`[data-tip]::after` `.toast*` `.ctx-*` `.cmdk-*` `.modal-*` `.tour-*`
`.transport*` `.pro-quickbar*` `.time-display*` `.frame-tag` `.brand-*` `.project-chip*` `.compile-state*` `.problems-btn*`

如果你的区域需要让某个共享控件在特定容器里长得多一点 / 少一点，用「容器 + 控件」选择器只改**结构**（写进对应的 `css/core/layout/` 文件），不要改颜色。

## 5. 改一个区域的步骤

1. 先看这个区域现有的两个文件：`css/core/layout/<区域>.css`（结构）和 `css/components/<区域>.css`（视觉），
   以及生成它的 JS。**业务 JS / HTML 在用的类名和状态类**（`.active .on .open .sel .selected .err .warn .collapsed .dirty` 等）一个都不能改名、不能删。
2. 结构问题（压字、溢出、错位）改 `css/core/layout/<区域>.css`，只写结构属性；尺寸尽量读 token（`--bar-h` `--s2` …），不要写死像素。
3. 视觉问题改 `css/components/<区域>.css`，只用契约 token；整包在 `@layer components { … }` 里；选择器带上区域的容器前缀。
4. JS 模板里如果有写死的 `style="color:#…;font-size:10px"`，改成类名（见第 1 节）。新增的类名用「区域前缀 + 语义」，例如 `insp-hint`、`dlg-import-pane`。
5. 自检：
   - `python tools/ui_skin/skin_lint.py --strict` → 0 错误；
   - `python tools/ui_skin/ui_audit.py --base http://127.0.0.1:8787 --live` 和加 `--theme dark` → 对比度和字号达标
     （`--live` 是真实 1600×900 窗口引擎，需要 Node 22 以上；不加的话量的是 754×487 的窄窗口）；
   - `python tools/ui_skin/ui_a11y.py --base http://127.0.0.1:8787` → 键盘和动效：每个控件键盘聚焦时看得出焦点在哪、
     开关能用键盘切换、弹窗里 Tab 不外泄、系统开「减少动态效果」后没有还在动的东西（暗色加 `--theme dark`）；
   - `python tools/ui_snapshot.py --base http://127.0.0.1:8787 --only <相关项>` 亮 / 暗各截一遍，亲眼看图确认。
6. 汇报：改了哪些文件、每处改动对应什么问题、哪些地方只做了静态检查没有目视确认。

## 6. 不要做的事

- 不要写死颜色 / px 字号 / px 圆角；不要引用契约里没有的变量（`skin_lint` 会报）。
- 不要在 JS 里写内联的视觉样式（见第 1 节）。
- 不要为了「好看」改选择器名、增删业务用到的类名或状态类。
- 不要新增 token；确实缺 token 时在汇报里提出，统一加进 `css/core/tokens.css`，并在用到的皮肤 `tokens.css` 里补上亮 / 暗取值。
- 不要动 `frontend/js/echo-normal.js` 里 `const MEDIA_DEFAULTS = {` 那个对象和三处 `ser(` 语句：
  `tools/parity/gen_new_media.js` 按字面量从那里提取内容，改一个字符就会坏。
