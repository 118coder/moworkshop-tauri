# 回声工坊 · RplGen 风格皮肤（`echo`）

按回声工坊（RplGen Studio）的源码取值做的外观皮肤。界面字体是思源黑体。
依据：`C:\Users\12290\.agents\skills\echo-workshop-ui\SKILL.md` 及其 `references/DESIGN.md`（与仓库根目录的 `DESIGN.md` 相同），
主题色文件 `回声工坊源码参考/assets/GUI_theme.json`。

**只改外观，不改布局。** 没有动 `frontend/css/**`、`frontend/js/**`、`crates/**`、`src-tauri/**`；
字号、行高、外壳尺寸（`--fs-*`、`--top-h`、`--rail-w`、`--ctl-h*` 等）沿用应用现有档位。

## 文件

| 文件 | 内容 |
|---|---|
| `skin.json` | id `echo`，默认皮肤，明暗双档，无增强脚本 |
| `skin.css` | 入口：`fonts.css` → `tokens.css` → `components.css` |
| `fonts.css` | 思源黑体的 `@font-face` |
| `fonts/SourceHanSansCN-Regular.otf` | 思源黑体 CN Regular，8.3 MB，抄自 `回声工坊源码参考/assets/`（SIL OFL 1.1，可随程序分发） |
| `tokens.css` | 契约 token + 本皮肤色槽 `--ec-*` |
| `components.css` | `@layer skin` 里的控件外观 |

## 字体

- `--font-ui`：`"Source Han Sans CN", "Source Han Sans SC", "思源黑体", "Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif`。
  `fonts.css` 先找本机字体（`local()`），找不到才下载随皮肤附带的 OTF；只有 Regular 一个字重，粗体由浏览器合成。
- `--font-mono`：`"Sarasa Mono SC", "Cascadia Mono", Consolas, "Source Han Sans CN", monospace`。
  原版附带的更纱黑体有 24 MB，没有随皮肤附带，装了就用，没装回落系统等宽字体。
- 原版界面字体是微软雅黑 UI；本次按要求换成思源黑体。字号没有采用原版的 9 / 10 / 12 px，沿用应用的 11–22 px。

## 取值对照（都来自源码）

| 本皮肤 | 亮色 | 深色 | 出处 |
|---|---|---|---|
| `--bg-app` | `#f0f0f0` | `#333333` | 主题 `light` / `bg` |
| `--bg-surface` | `#f0f0f0` | `#3e3d40` | 主题 `light` |
| `--bg-raised` | `#ffffff` | `#333333` | 主题 `bg` / `inputbg` |
| `--bg-sunken` | `#e6e6e6` | `#262626` | 主题 `info` |
| `--bg-rail` | `#555555` | `#252426` | 主题 `success`（导航栏） |
| `--fg-1` | `#555555` | `#eeeeee` | 主题 `fg` |
| `--fg-2` | `#555555` | `#cccccc` | 主题 `fg` / 门户卡片标题 |
| `--fg-3` | `#606060` | `#aaaaaa` | 同上 / Tooltip 文字 |
| `--accent` | `#158cba` | `#8352a4` | 主题 `primary` |
| `--accent-press` | `#0e5f80` | `#ad6cd9` | 导出主题 `button_press` |
| `--accent-2` | `#5555cc` | `#aaaaff` | 门户链接色 |
| `--warn` | `#ff851b` | `#5171b0` | 主题 `warning` |
| `--danger` | `#ff4136` | `#c02828` | 主题 `danger` |
| `--line-1` | `#ced4da` | `#0f274d` | 主题 `border` |
| `--hover` / `--press` / `--selected` | `#e5e5e5` | `#2B4155` | 主题 `active` |
| `--ok` | `#1d7021` | 森林绿提亮 | 标签色 Green / Forest |
| `--info` | `#158cba` | `#729acc` | `primary` / 标签色 Iris |
| 11 个 `--kind-*` | 见 `tokens.css` | 同亮色 | 16 个媒体标签色里取 11 个 |
| 普通模式编辑器 | 底 `#ffffff`、字 `#333333` | 底 `#222222`、字 `#dddddd` | 导出主题 `text_bg` / `text_fg` |
| 普通模式导航条、页签条 | `#555555` | `#252426` | 主题 `success` |

分类色对应：对白 → Iris `#729acc`，旁白 → Violet `#a690e0`，场景 → 脚本语义「场景」`#e60074`，
演出 → Mango `#eda63b`，逻辑 → Forest `#51b858`，音乐 → Purple `#970097`，音效 → Teal `#008080`，
背景 → Caribbean `#29d698`，特效 → Cerulean `#2fbfde`，标题 → Yellow `#e2e264`，骰子 → Rose `#f76fa4`。
应用里另外三种 Block（备注 / 扩展 / 原文）源码没有对应标签色，用了注释色 `#bfbfbf`、Tan `#cec195`、Brown `#8b4513`。

控件习惯照搬源码里的 bootstyle 用法：普通按钮 = `light` 底 + `border` 描边、悬停换 `active`；
次操作 = `secondary-outline`；主操作 = `primary` 实心；危险 = `danger` 实心；页签选中 = `primary` 实心 + 白字；
导航栏 = `success` + 选中项左侧 `primary` 竖条（原版 5×60）；滚动条 = `secondary` 圆头；提示 = 反相小标签。

## 新增设计决策（源码没有给数值，或原值过不了对比度）

每一项都不是原设计，是本皮肤为了让界面可读、可过 4.5:1 加的。

1. **圆角** 2 / 3 / 4 / 6 / 8 px（源码未定义圆角）。
2. **阴影** 控件一律无阴影；菜单、弹窗只有很淡的一层（`0 4px 12px`、`0 8px 28px`）。
3. **动效** 90 / 150 / 240 ms 与缓动曲线沿用应用原值，源码未定义。
4. **导航竖条** 4 px（原版 5×60，这里图标栏只有 48 px 宽）。
5. **带白字的主色实心块** 亮色用 `#0e5f80`：原色 `#158cba` 上白字只有 3.82。线条、聚焦环、滑块、进度条仍用 `#158cba`。
6. **危险实心按钮** 亮色用 `#cc0000`（删除菜单文字色）：`#ff4136` 上白字只有 3.46。
7. **实心标签上的字** 亮色按原版「底 = 标签色、字 = 白」，白字不够 4.5 的 8 种改成黑字；
   深色按原版「底 `#1d1d1d`、字 = 标签色」，场景 / 音乐 / 音效三种太深，改成实心底 + 白字。
8. **状态色的文字版**（`--*-ink`）在原色上加深（亮色）或提亮（深色），用 `color-mix` 现算，没有写死新色值。
9. **深色输入框描边** 用 `secondary` `#737980`；主题的 `border` `#0f274d` 在深色面板上几乎看不见。
10. **悬停罩** 主题 `active` 色 62% 透明混合（应用需要半透明罩，原版是实色）。
11. **选中行底** 用主题 `active` 色（不是 `selectbg`：亮色 `#919191` 上任何字都过不了 4.5）。
12. **普通模式分组标题条** 亮色橙底改黑字（原白字 2.43）；深色主题的 `warning` 是蓝 `#5171b0`，黑白字都过不了，改用 `primary` 底 + 白字。
13. **角色表头（补全浮层分组头）** 亮色绿底改黑字（原白字 2.52）；深色用原值。
14. **剧本编辑器语法色** 注释在白底上换成 `#606060`（原 `#bfbfbf` 只有 1.8）；对白 / 方法 / 函数 / 数字在亮色下加深、深色下提亮。
15. **时间轴片段上的字** 用正文色：标签色太亮，应用自带的「58% 标签色 + 前景」当字用不够深。
16. **选中片段上的字** 亮色黑字、深色 `#eeeeee`。
17. **播放头** `#ff4136` / `#ff6666`（源码没有播放头颜色，取了 danger 和删除菜单悬停底）。
18. **深色主题的分类色** 与亮色相同（原版深色主题用的是同一组标签色）。
19. **普通模式搜索框** 加 `min-width: max-content`：窄窗口下它会被压得比内容还窄，蓝色「搜索」按钮盖住后面的「清除」。宽窗口下尺寸不变。

## 复核

- `py -3 tools/ui_skin/skin_lint.py --strict`：0 错误（1 条警告是 `css/components/base.css` 里既有的 4 处 `!important`）。
- `py -3 tools/ui_skin/ui_audit.py --base http://127.0.0.1:8799 --skin echo --theme dark|light --live`：明暗各 21 页全部达标。
- 1100×700 窄窗口下普通 / 专业 / AVG 三页明暗都达标。
