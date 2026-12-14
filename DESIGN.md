# 回声工坊（RplGen Studio）UI 设计系统

> 本文所有色值、字号、间距均从源码逐项提取，并标注来源 `文件:行号`。
> **没有编造任何占位符**；凡是源码里不存在的值，一律不写。
> 若某处写「源码未定义」，表示该项目里确实没有对应定义（例如它没有 Tailwind / CSS）。

---

## 0. 先说清楚：它是什么工程，设计资产藏在哪

| 问题 | 结论 |
|---|---|
| 工程类型 | **Python 桌面程序**，GUI 用 `tkinter` + `ttkbootstrap`，画布用 `pygame` |
| 有没有 Tailwind 配置 | **没有**。源码内无任何 `tailwind.config.*`、`.css`、`.scss` 文件（已全量检索确认） |
| 「样式表」在哪 | `assets/GUI_theme.json`（ttkbootstrap 主题色板）+ `core/GUI_MainWindow.py:114-237` 的 `theme_config()`（运行时样式配置） |
| 「组件文件」在哪 | `core/GUI_*.py`（约 30 个 GUI 组件文件），以及 `core/OutputType.py`、`core/Utils.py` 的导出色表 |
| 字体资产 | `assets/` 下的 `.ttf` / `.otf`（见第 5 节） |
| 缩放机制 | 所有尺寸都乘 `self.sz`（屏幕缩放系数），见 `core/GUI_MainWindow.py:31-39, 281-290` |

**溯源约定**：下文每个表都给出来源。路径相对于 `E:/网页小工具/摸工坊/回声工坊源码参考/`。

---

## 1. 设计骨架（从代码归纳，不是臆测）

1. **双主题**：`rplgenlight`（浅色，默认）与 `rplgendark`（深色），由 `preference.theme` 决定，默认 `rplgenlight`（`core/ProjConfig.py:101`）。
2. **ttkbootstrap bootstyle 配色**：主题只定义 16 个语义色槽（primary/secondary/success/info/warning/danger/light/dark/bg/fg/selectbg/selectfg/border/inputfg/inputbg/active），组件通过 `bootstyle='primary'` 等引用，不写死颜色。
3. **语义色覆盖层**：在主题之上，`theme_config()` 为「媒体定义标签、剧本文本角色、角色表头、传送门卡片」单独配置颜色（第 3、4 节）。
4. **导出色独立**：视频/图片导出走 `pygame`，有另一套主题映射（第 3.3 节），与界面主题色不完全相同。
5. **缩放优先**：所有 padding / 字体像素都经 `int(n * sz)` 换算；`sz` 在 Windows 取系统 DPI 缩放比例，Linux=1.0，macOS=2.0。

---

## 2. 主题色板（GUI_theme.json）

来源：`assets/GUI_theme.json:1-50`。这是 ttkbootstrap `load_user_themes()` 直接读取的原始定义。

### 2.1 rplgenlight（浅色，type=light）

| token | 值 | 用途（ttkbootstrap 语义） |
|---|---|---|
| primary | `#158cba` | 主色（蓝） |
| secondary | `#919191` | 次色（灰） |
| success | `#555555` | 成功态（此处为深灰） |
| info | `#e6e6e6` | 信息态（浅灰） |
| warning | `#ff851b` | 警告（橙） |
| danger | `#ff4136` | 危险（红） |
| light | `#f0f0f0` | 浅色块 |
| dark | `#555555` | 深色块 |
| bg | `#ffffff` | 背景 |
| fg | `#555555` | 前景文字 |
| selectbg | `#919191` | 选中背景 |
| selectfg | `#ffffff` | 选中前景 |
| border | `#ced4da` | 边框 |
| inputfg | `#555555` | 输入框前景 |
| inputbg | `#fff` | 输入框背景（3 位十六进制，源码原样） |
| active | `#e5e5e5` | 激活态 |

来源：`assets/GUI_theme.json:4-24`。

### 2.2 rplgendark（深色，type=dark）

| token | 值 | 用途 |
|---|---|---|
| primary | `#8352a4` | 主色（紫） |
| secondary | `#737980` | 次色 |
| success | `#252426` | 成功态 |
| info | `#262626` | 信息态 |
| warning | `#5171b0` | 警告（蓝） |
| danger | `#c02828` | 危险（暗红） |
| light | `#3e3d40` | 浅色块 |
| dark | `#eeeeee` | 深色块 |
| bg | `#333333` | 背景 |
| fg | `#eeeeee` | 前景文字 |
| selectbg | `#554959` | 选中背景 |
| selectfg | `#eeeeee` | 选中前景 |
| border | `#0f274d` | 边框（深蓝） |
| inputfg | `#eeeeee` | 输入框前景 |
| inputbg | `#3e3d40` | 输入框背景 |
| active | `#2B4155` | 激活态 |

来源：`assets/GUI_theme.json:27-46`。

> 注意：这里**没有** `--radius`、`--shadow` 之类的值。ttkbootstrap 的圆角/边框由主题内置，源码未显式定义，故本文不写。

---

## 3. 颜色（按用途分组）

### 3.1 媒体定义标签色（16 色，界面 + 导出共用）

这些颜色既是界面上的 `.TLabel` 背景色，也是视频里标签的底色，是本项目最有辨识度的一组色。

| 中文名（label_colors） | 样式名 | 十六进制 | 浅色主题前景 | 深色主题前景 |
|---|---|---|---|---|
| 紫罗兰紫 | Violet | `#a690e0` | `#ffffff` | `#a690e0` |
| 鸢尾花色蓝 | Iris | `#729acc` | `#ffffff` | `#729acc` |
| 加勒比海蓝 | Caribbean | `#29d698` | `#ffffff` | `#29d698` |
| 薰衣草粉 | Lavender | `#e384e3` | `#ffffff` | `#e384e3` |
| 天蓝色 | Cerulean | `#2fbfde` | `#ffffff` | `#2fbfde` |
| 森林绿 | Forest | `#51b858` | `#ffffff` | `#51b858` |
| 玫瑰红 | Rose | `#f76fa4` | `#ffffff` | `#f76fa4` |
| 芒果橙 | Mango | `#eda63b` | `#ffffff` | `#eda63b` |
| 紫色 | Purple | `#970097` | `#ffffff` | `#970097` |
| 蓝色 | Blue | `#3c3cff` | `#ffffff` | `#3c3cff` |
| 深青色 | Teal | `#008080` | `#ffffff` | `#008080` |
| 洋红色 | Magenta | `#e732e7` | `#ffffff` | `#e732e7` |
| 棕黄色 | Tan | `#cec195` | `#ffffff` | `#cec195` |
| 绿色 | Green | `#1d7021` | `#ffffff` | `#1d7021` |
| 棕色 | Brown | `#8b4513` | `#ffffff` | `#8b4513` |
| 黄色 | Yellow | `#e2e264` | `#ffffff` | `#e2e264` |

来源：
- 中文名→样式名：`core/GUI_TableStruct_ZH.py:3444-3460`（`label_colors`），英文版在 `core/GUI_TableStruct_EN.py:3444`。
- 样式名→十六进制：`core/Utils.py:239-242`、`core/OutputType.py:335-338`（两处一致，互为校验）。
- 界面前景/背景：`core/GUI_MainWindow.py:148-163`（浅色）、`:198-213`（深色）。浅色统一 `foreground='#ffffff'` + 标签本色背景；深色统一 `background='#1d1d1d'` + 本色前景。

### 3.2 剧本文本语义色（代码视图里的角色配色）

字号统一 12px bold（头文本）或 10px（主体文本）；padding 为 `text_label_pad`，见第 6 节。

| 样式名 | 含义（源码注释） | 浅色 foreground | 深色 foreground | 字号 |
|---|---|---|---|---|
| comment.TLabel | 浅灰 | `#bfbfbf` | `#bfbfbf` | 12 bold |
| dialog.TLabel | 蓝色（浅）/ 蓝紫（深） | `#0f86cb` | `#c188e9` | 12 bold |
| setdync.TLabel | 绿色 | `#008000` | `#008000` | 12 bold |
| place.TLabel | 品红 | `#e60074` | `#e60074` | 12 bold |
| invasterisk.TLabel | 红色 | `#cc0000` | `#cc0000` | 12 bold |
| CharHead.TLabel | 角色表头 | `#ffffff`（底 `#51b858`） | `#eeeeee`（底 `#505050`） | 12 bold |
| main.TLabel | 黑色正文 | 未显式指定（跟随主题 fg） | 未显式指定 | 10 |
| ingore.TLabel | 浅灰（忽略） | `#bfbfbf` | `#bfbfbf` | 10 |
| method.TLabel | 橙色 | `#bf8000` | `#bf8000` | 10 bold |
| digit.TLabel | 紫色 | `#6600cc` | `#6600cc` | 10 bold |
| fuction.TLabel | 蓝色 | `#009898` | `#009898` | 10 bold |
| object.TLabel | 深灰 | `#303030` | `#303030` | 10 bold |
| exception.TLabel | 红色 | `#cc0000` | `#cc0000` | 10 bold |

来源：`core/GUI_MainWindow.py:165-179`（浅色）、`:215-229`（深色）。

### 3.3 导出（pygame）主题色映射

这是生成视频/图片时用的，和界面主题色是两套，别混用。

| 角色 | 浅色 | 深色 |
|---|---|---|
| text_mg | `#808080` | `#a0a0a0` |
| text_fg | `#333333` | `#dddddd` |
| text_bg | `#ffffff` | `#222222` |
| button | `#158cba` | `#8352a4` |
| button_press | `#0e5f80` | `#ad6cd9` |

来源：`core/OutputType.py:628-642`。
另：`label_black = '#909090'`（进度条标签黑），来源 `core/OutputType.py:339`。

### 3.4 导航与按钮文字色

| 元素 | 浅色 | 深色 | 来源 |
|---|---|---|---|
| `success.TButton` 导航字号 | 18（zh）/12（en） | 18（zh）/12（en） | `core/GUI_MainWindow.py:131-144`、`:194` |
| `info.TButton` 导航字号 | 16（zh）/13（en） | 16（zh）/13（en） | `core/GUI_MainWindow.py:133,138,145`、`:195` |
| `info.TButton` 前景 | `#555555` | `#aaaaaa` | `core/GUI_MainWindow.py:145`、`:195` |
| `output.TButton` 字号 | 14（zh）/12（en） | 14（zh）/12（en） | `core/GUI_MainWindow.py:134,138,142`、`:192` |
| `terminal.TButton` 字号 | 14 bold | 14 bold | `core/GUI_MainWindow.py:141`、`:191` |

### 3.5 终端（控制台）配色

| 元素 | 值 | 来源 |
|---|---|---|
| normal | `#ffffff` | `core/GUI_Terminal.py:61` |
| error | `#ff4444` | `core/GUI_Terminal.py:62` |
| warning | `#ff9944` | `core/GUI_Terminal.py:63` |
| info | `#44ff44` | `core/GUI_Terminal.py:64` |
| black | `#000000` | `core/GUI_Terminal.py:65` |
| 终端背景 | `#333333` | `core/GUI_Terminal.py:129` |
| 终端前景 | `#eeeeee` | `core/GUI_Terminal.py:130` |
| 光标（insertbackground） | `#eeeeee` | `core/GUI_Terminal.py:131` |

### 3.6 传送门 / Sticky 卡片配色

| 样式 | 浅色 | 深色 | 来源 |
|---|---|---|---|
| `Sticky.TFrame` 背景 | `#f2f3f5` | `#2a2a2a` | `core/GUI_MainWindow.py:183`、`:233` |
| `SLIcon.TLabel` 背景 | `#e9eaec` | `#202020` | `core/GUI_MainWindow.py:184`、`:234` |
| `SLHeader.TLabel` 背景 / 前景 | `#f2f3f5` / `#444444` | `#2a2a2a` / `#cccccc` | `core/GUI_MainWindow.py:185`、`:235` |
| `SLDescribe.TLabel` 背景 / 前景 | `#f2f3f5` / `#444444` | `#2a2a2a` / `#cccccc` | `core/GUI_MainWindow.py:186`、`:236` |
| `SLURL.TLabel` 背景 / 前景 | `#f2f3f5` / `#5555cc` | `#2a2a2a` / `#aaaaff` | `core/GUI_MainWindow.py:187`、`:237` |

### 3.7 其他零散色值（均有明确出处，未编造）

| 用途 | 值 | 来源 |
|---|---|---|
| 预览标签背景 | `#333333` | `core/GUI_MainWindow.py:181`、`:231` |
| 首页标题文字（浅 / 深） | `#606060` / `#b0b0b0` | `core/GUI_EmptyHomeView.py:47-48` |
| 标签页预览底色（浅 / 深） | `#fafafa` / `#222222` | `core/GUI_TabPage.py:200,202` |
| Tooltip 文字（浅 / 深） | `#888888` / `#aaaaaa` | `core/GUI_Util.py:316,324` |
| 属性键文字（浅 / 深） | `#000000` / `#eeeeee` | `core/GUI_Util.py:312,320` |
| 欢迎页背景 | `#963fff` | `core/GUI_Welcome.py:33` |
| 代码视图行号（浅 / 深） | `#dddddd` / `#2e2e2c` | `core/GUI_CodeView.py:338,340` |
| 代码搜索高亮背景 | `#904f1e` | `core/GUI_CodeView.py:348` |
| 代码预览高亮背景 | `#0072d6` | `core/GUI_CodeView.py:349` |
| 代码错误高亮背景 | `#aa0000` | `core/GUI_CodeView.py:350` |
| 坐标辅助线（绿 / 紫） | `#00aa00` / `#aa00aa` | `core/FreePos.py:77-78,140-144`；`core/GUI_PreviewCanvas.py:89-103` |
| 预览选中框（蓝 / 品红 / 黄 / 青） | `#0000bb` / `#dd00aa` / `#ddaa00` / `#00aaaa` | `core/GUI_PreviewCanvas.py:95-108,151-155` |
| 删除菜单文字 / 悬停底 | `#cc0000` / `#ff6666` | `core/GUI_SectionElement.py:48` |
| 工程封面标题遮罩 / 文字 | `#c3c3c3c3` / `#1e1e1eff`（8 位 RGBA，源码原样） | `core/GUI_FileManager.py:499,502` |
| 代码片段快捷色（黑 / 白） | `#000000` / `#ffffff` | `core/GUI_Snippets.py:659-660` |
| 表格编辑占位文字 | `#bbbbbb` | `core/GUI_TableEdit.py:97` |

---

## 4. 字体

### 4.1 字体族（font family）

来源：`core/GUI_MainWindow.py:69-112`（`font_init()`）。

| 角色 | 值 | 条件 |
|---|---|---|
| system_font_family | `Microsoft YaHei UI` | Windows（中/英分支相同，`:74`、`:84`） |
| system_font_family | `文泉驿微米黑` | Linux（`:76`、`:86`） |
| system_font_family | `华文黑体` | macOS / 其他（`:78,80,88,90`） |
| terminal_font_family | `Sarasa Mono SC` | 优先加载 `./assets/sarasa-mono-sc-regular.ttf`（`:98-99,106-107`） |
| terminal_font_family | 回退到 system_font_family | tkextrafont 加载失败时（`:100-102,108-110`） |

### 4.2 字号

| 场景 | 字号 | 字重 | 来源 |
|---|---|---|---|
| 全局默认字体（TkDefaultFont / TkTextFont） | 9 | 常规 | `core/GUI_MainWindow.py:126-127` |
| 首页主标题「回声工坊」 | 30 | bold | `core/GUI_EmptyHomeView.py:56` |
| 首页标语「点亮创意火花」 | 15 | 常规 | `core/GUI_EmptyHomeView.py:63` |
| 首页「最近项目：」 | 15 | bold | `core/GUI_EmptyHomeView.py:89` |
| 首页「无记录」 | 12 | 常规 | `core/GUI_EmptyHomeView.py:103` |
| 媒体定义标签 | 12 | bold | `core/GUI_MainWindow.py:148-163`、`:198-213` |
| 剧本文本头（comment/dialog/…） | 12 | bold | `core/GUI_MainWindow.py:167-171`、`:217-221` |
| 剧本文本主体（main/ingore/method/…） | 10 | 常规或 bold | `core/GUI_MainWindow.py:173-179`、`:223-229` |
| 传送门卡片头 | 12 | bold | `core/GUI_MainWindow.py:185`、`:235` |
| 传送门卡片描述 | 10 | 常规 | `core/GUI_MainWindow.py:186`、`:236` |
| 传送门卡片 URL | 8 | 常规 | `core/GUI_MainWindow.py:187`、`:237` |
| 导航栏 success 按钮 | 18（zh）/12（en） | bold | `core/GUI_MainWindow.py:132,136,144` |
| 导航栏 info 按钮 | 16（zh）/13（en） | bold | `core/GUI_MainWindow.py:133,137,145` |
| 导航栏 output 按钮 | 14（zh）/12（en） | bold | `core/GUI_MainWindow.py:134,138,142` |
| 终端按钮 | 14 | bold | `core/GUI_MainWindow.py:141`、`:191` |
| 代码编辑器 | `preference.editer_fontsize`，默认 12 | — | `core/GUI_CodeView.py:315`；`core/ProjConfig.py:102` |
| 终端文本 | `preference.terminal_fontsize`，默认 14 | — | `core/GUI_Terminal.py:133`；`core/ProjConfig.py:104` |
| 富文本 BIA 字号 | `preference.BIA_font_size`，默认 0.0521 | — | `core/ProjConfig.py:109` |

### 4.3 字体文件资产

来源：`assets/` 目录实际存在的文件。

| 文件 | 说明 |
|---|---|
| `assets/sarasa-mono-sc-regular.ttf` | 更纱黑体等宽 SC，终端/代码字体（代码中直接引用，见 `core/GUI_MainWindow.py:98`） |
| `assets/SourceHanSansCN-Regular.otf` | 思源黑体 CN Regular |
| `assets/SourceHanSerifSC-Heavy.otf` | 思源宋体 SC Heavy |
| `assets/portal/Sarasa-Gothic.png`、`assets/portal/source-han-serif.png` | 传送门卡片里的字体展示图（非字体本体） |

---

## 5. 间距与尺寸

### 5.1 缩放规则（最重要）

```python
self.sz = self.get_screenzoom()          # core/GUI_MainWindow.py:32
SZ_n = int(n * self.sz)                  # 全项目统一写法
```

`get_screenzoom()`：Windows 取 `windll.shcore.GetScaleFactorForDevice(0)/100`，Linux 返回 `1.0`，macOS 返回 `2.0`（`core/GUI_MainWindow.py:281-290`）。

> 因此下文所有「基准值」都要乘 `sz` 才是实际像素。基准值本身是源码里的字面量。

### 5.2 窗口与框架尺寸（基准值）

| 元素 | 基准尺寸 | 来源 |
|---|---|---|
| 主窗口初始大小 | 1500 × 800 | `core/GUI_MainWindow.py:36` |
| 主窗口最小大小 | 1370 × 700 | `core/GUI_MainWindow.py:38` |
| 左侧导航栏宽度 | 80 | `core/GUI_MainWindow.py:55` |
| 首页大图标 | 150 × 150 | `core/GUI_EmptyHomeView.py:41-43` |
| 封面缩略图 | 300 × 169（源码 `int(sz*168.75)`） | `core/GUI_FileManager.py:491-505` |

### 5.3 常用 padding / gap 基准值

这些 `SZ_n` 在多个组件文件里反复出现，构成项目的 spacing 尺度。

| 基准值 | 典型用途 | 来源示例 |
|---|---|---|
| 1 | 细边框、分隔线补偿 | `core/GUI_MainWindow.py:351`；`core/GUI_SectionElement.py:541` |
| 3 | 行内小间距、紧凑 padding | `core/GUI_PasteAttributes.py:72`；`core/GUI_CodeView.py:69` |
| 5 | **最常见**：按钮 padding、padx/pady、边框 | `core/GUI_MainWindow.py:118`；`core/GUI_PageElement.py:338-340` |
| 10 | 卡片内边距、外边距 | `core/GUI_EmptyHomeView.py:42,51,68`；`core/GUI_Relocate.py:39` |
| 15 | 小图标尺寸 | `core/GUI_FileManager.py:776,829` |
| 20 | 对话框 padding、块间距 | `core/GUI_CustomDialog.py:27,31`；`core/GUI_ElementEdit.py:44` |
| 30 | 文件管理器图标 | `core/GUI_FileManager.py:100-101` |
| 60 | 段落行高、导航指示条高 | `core/GUI_Container.py:431,435`；`core/GUI_MainWindow.py:450` |
| 95 | 缩略图/段落块宽高 | `core/GUI_Container.py:629-630`；`core/GUI_SectionElement.py:540` |
| 100 | 首页布局分块高度 | `core/GUI_EmptyHomeView.py:131-134` |
| 150 | 重定位对话框列宽 | `core/GUI_Relocate.py:41`；`core/GUI_EmptyHomeView.py:41` |
| 175 / 190 / 200 | 段落容器列宽/行高 | `core/GUI_Container.py:522,543-548` |
| 300 / 400 | 重定位对话框路径列宽 | `core/GUI_Relocate.py:42,59-60` |

### 5.4 标签文字内边距（text_label_pad）

所有语义标签统一使用：`padding = (SZ_5, 0, SZ_5, 0)`，即左右各 5×sz、上下 0（来源：`core/GUI_MainWindow.py:118-119`，应用于 `:148-187,198-237`）。

### 5.5 常见组件 padding

| 组件 | padding | 来源 |
|---|---|---|
| 对话框（大） | `(SZ_20, SZ_20)` | `core/GUI_CustomDialog.py:31` |
| 对话框（小） | `(SZ_10, SZ_10)` | `core/GUI_CustomDialog.py:94` |
| 代码视图容器 | `(0, 0, SZ_5, 0)`，borderwidth=`5*sz` | `core/GUI_CodeView.py:39-40` |
| 首页 slogan 区 | `(SZ_10, SZ_10, SZ_10, 0)` | `core/GUI_EmptyHomeView.py:51` |
| 首页按钮区 | `(SZ_10, 0, SZ_10, 0)` | `core/GUI_EmptyHomeView.py:68` |
| 首页最近项目区 | `(SZ_10, 0, SZ_10, SZ_10*2)` | `core/GUI_EmptyHomeView.py:85` |
| 文件管理器按钮 | `(0, SZ_5, 0, SZ_5)` | `core/GUI_FileManager.py:118-119` |

---

## 6. 资产清单（界面用到的图片/纹理）

来源：`assets/` 目录实际文件；图标命名与引用见 `core/GUI_MainWindow.py:369-382`、`core/GUI_PageElement.py:338-342` 等。

| 类别 | 路径 |
|---|---|
| 程序图标 | `assets/icon.png`、`assets/icon.ico`、`assets/icon/main_icon.png` |
| 功能图标（约 30 个） | `assets/icon/{new,open,save,save_as,import,export,setting,help,console,display,portal,script,synth,template,reset,confirm,close,error,ffmpeg,intel,project,...}.png` |
| 媒体类型图标 | `assets/icon/FM_{animation,audio,background,bubble,charactor,logfile,pos,text}.png` |
| 默认封面 | `assets/default_cover/rplgenlight.jpg`、`assets/default_cover/rplgendark.jpg` |
| 纹理 | `assets/texture/texture1.png` ～ `texture6.png` |
| 欢迎页 | `assets/welcome/circle.png`、`assets/welcome/sprite.png` |
| 传送门 logo | `assets/portal/*.png` / `*.jpg`（github、bilibili、azure、aliyun、ffmpeg、numpy、pandas、pygame、sealdice 等） |
| 音效/节拍 | `assets/beats/{da,dang,ka,zi}.wav`、`assets/SE_*.wav/.ogg` |

---

## 7. 如何转译成 Web/CSS token（映射建议，不编造新色值）

下面只是**把已提取的真实值**映射到 CSS 变量命名，便于在摸工坊（Web）复刻；所有右侧值均来自前文对应来源，没有引入新色。

| CSS 变量建议名 | 值（浅色） | 值（深色） | 真实来源 |
|---|---|---|---|
| `--ec-primary` | `#158cba` | `#8352a4` | `GUI_theme.json:7,30` |
| `--ec-bg` | `#ffffff` | `#333333` | `GUI_theme.json:15,38` |
| `--ec-fg` | `#555555` | `#eeeeee` | `GUI_theme.json:16,39` |
| `--ec-border` | `#ced4da` | `#0f274d` | `GUI_theme.json:19,42` |
| `--ec-input-bg` | `#fff` | `#3e3d40` | `GUI_theme.json:21,44` |
| `--ec-warning` | `#ff851b` | `#5171b0` | `GUI_theme.json:11,34` |
| `--ec-danger` | `#ff4136` | `#c02828` | `GUI_theme.json:12,35` |
| `--ec-label-violet` | `#a690e0` | `#a690e0` | `Utils.py:239` |
| `--ec-label-forest` | `#51b858` | `#51b858` | `Utils.py:240` |
| `--ec-code-dialog` | `#0f86cb` | `#c188e9` | `GUI_MainWindow.py:168,218` |
| `--ec-code-comment` | `#bfbfbf` | `#bfbfbf` | `GUI_MainWindow.py:167,217` |
| `--ec-terminal-bg` | `#333333` | `#333333` | `GUI_Terminal.py:129` |
| `--ec-font-ui` | `"Microsoft YaHei UI"` | 同左 | `GUI_MainWindow.py:74` |
| `--ec-font-mono` | `"Sarasa Mono SC", monospace` | 同左 | `GUI_MainWindow.py:99` |
| `--ec-space-unit` | 基准 `5`（× 缩放） | 同左 | `GUI_MainWindow.py:118` |

> 圆角、阴影、过渡动画：源码未定义具体数值，**本文不提供**，复刻时需另定并标注为「新增设计决策」，不可冒充原设计。

---

# 第二部分 · UI 按钮与控件（事无巨细）

> 这一部分专门补「按钮和控件长什么样」。所有内容来自源码实际构造参数，带 `文件:行号`。
> ttkbootstrap 的外观由两层决定：① `bootstyle` 字符串（语义 + 修饰）；② 构造时的 `width/padding/compound/cursor/state` 等参数。下面逐层拆开。

## 8. bootstyle 全表（用了哪些、用在哪）

`bootstyle` 形如 `颜色[-修饰]`，颜色来自第 2 节主题色槽，修饰有 `-inverse`（反相）、`-outline`（描边）、`-round`（圆角）、`-link`（链接式）、`-toolbutton`（工具按钮）、`-striped`（条纹）。全项目实际出现的取值如下（括号内为出现次数，均来自 `core/*.py` 全量检索）：

| bootstyle 取值 | 次数 | 典型用途（来源） |
|---|---|---|
| `primary` | 20 | 主操作按钮/选中标记：`GUI_PageElement.py:45`、`GUI_Relocate.py:73`、`GUI_VoiceChooser.py:442-445`、对话框确定 `GUI_CustomDialog.py:55`、复选框 `GUI_PasteAttributes.py:45,56` |
| `light` | 19 | 浅色容器/背景框：`GUI_View.py:34,90,124,144,167,189`、`GUI_PageElement.py:75,356`、`GUI_FileManager.py:111,145`、媒体项按钮 `GUI_FileManager.py:633,802,855,934` |
| `secondary` | 13 | 次操作按钮：`GUI_Relocate.py:71,72`、`GUI_PageElement.py:338,339,342`、`GUI_CustomDialog.py:64`、Notebook=primary 的框体 `GUI_PreviewCanvas.py:195` |
| `success` | 10 | 导航栏整体及导航按钮：`GUI_MainWindow.py:352,369-382`、Terminal/TabPage 容器 `GUI_Terminal.py:29`、`GUI_TabPage.py:97` |
| `secondary-inverse` | 9 | Tooltip（文件管理器工具栏）：`GUI_FileManager.py:129-133`、`GUI_PageElement.py:350,351,353` |
| `light-inverse` | 7 | Tooltip（首页/属性键/搜索框标签）：`GUI_EmptyHomeView.py:33,80-82`、`GUI_Util.py:200`、`GUI_CodeView.py:50,57` |
| `danger` | 7 | 危险操作按钮：删除星标 `GUI_PageElement.py:340`、全部脱机 `GUI_Relocate.py:70`、取消加载 `GUI_NewProject.py:336` |
| `info` | 5 | 首页三个大按钮 `GUI_EmptyHomeView.py:75-77`、段落容器 `GUI_Container.py:516,621` |
| `warning` | 4 | 新增按钮 `GUI_FileManager.py:845,925`、重命名输入框 `GUI_FileManager.py:577,672` |
| `primary-inverse` | 4 | 输出按钮的 Tooltip：`GUI_PageElement.py:346-349` |
| `secondary-round` | 3 | 滚动条：`GUI_Container.py:31`、`GUI_ElementEdit.py:25`、`GUI_FileManager.py:146` |
| `secondary-outline` | 3 | 查找/替换按钮：`GUI_CodeView.py:53,59,60` |
| `success-round` | 2 | 代码视图滚动条：`GUI_CodeView.py:345,346` |
| `primary-striped` | 2 | 进度条：`GUI_NewProject.py:243`、`GUI_Terminal.py:38` |
| `danger-inverse` | 2 | 删除按钮 Tooltip `GUI_PageElement.py:352`、关闭项目 Tooltip `GUI_FileManager.py:134` |
| `success-inverse` | 1 | Terminal 状态标签 `GUI_Terminal.py:35` |
| `secondary-toolbutton` | 1 | 「正则」开关按钮 `GUI_CodeView.py:52` |
| `secondary-link` | 1 | 「清除」链接按钮 `GUI_EmptyHomeView.py:95` |
| `round-toggle` | 1 | 搜索栏「正则」开关 `GUI_PageElement.py:44` |
| `primary-round` | 1 | 表格编辑滚动条 `GUI_TableEdit.py:31` |
| `primary-link` | 1 | 段落内添加按钮 `GUI_Util.py:501` |
| `dark-round` | 1 | 终端文本框 `GUI_Terminal.py:128` |

> 动态切换 bootstyle 的地方：代码查找框失配变红再恢复——`GUI_CodeView.py:127,131,159,161`（`danger`↔`secondary`）；输入校验出错/恢复 `GUI_Util.py:300,302`（`danger`↔`primary`）；Tab 选中/未选中切换 `GUI_TabPage.py:185-189`；新建项目确定→取消按钮 `GUI_NewProject.py:329,336`；预览画布 `GUI_PreviewCanvas.py:474,477`（primary+crosshair ↔ secondary+hand2）。

## 9. 导航栏 NavigateBar（尺寸源码自带注释，最权威）

来源：`core/GUI_MainWindow.py:338-466`。类 docstring（`:339-348`）直接给出了 100% 缩放下的一切尺寸，逐条照抄：

| 项目 | 基准值（×sz） | 来源 |
|---|---|---|
| 图标尺寸 | 50 × 50 | `GUI_MainWindow.py:342`、`:353` |
| Logo 尺寸 | 150 × 50 | `GUI_MainWindow.py:354`、`:359` |
| 按钮尺寸（窄版） | 60 × 60 | `GUI_MainWindow.py:343,409-410` |
| 按钮尺寸（宽版） | 160 × 60 | `GUI_MainWindow.py:344,407-410` |
| 按钮之间距离 | 70 | `GUI_MainWindow.py:345`、`:385-393`（ypos） |
| 按钮与分割线距离 | 70 + 10 | `GUI_MainWindow.py:346` |
| 选中标志尺寸 | 5 × 60 | `GUI_MainWindow.py:347,449-453` |
| 导航栏边框 | 10×sz，bootstyle=`success` | `GUI_MainWindow.py:352` |
| 导航栏 padding | SZ_3 = 3×sz | `GUI_MainWindow.py:351,369-382` |

**按钮清单与 y 坐标**（`GUI_MainWindow.py:368-393`）：

| 按钮 | 图标资源 | 文字 | compound | bootstyle | y 位置（基准） |
|---|---|---|---|---|---|
| logo | `assets/icon/main_icon.png` | 无 | — | success | 0 |
| project | `assets/icon/project.png` | 项目 | left | success | 80 |
| console | `assets/icon/console.png` | 控制台 | left | success | 150 |
| sep1（分割线） | — | — | — | light | 70 |
| setting | `assets/icon/setting.png` | 首选项 | left | success | -130（底部靠齐） |
| helpdoc | `assets/icon/help.png` | 帮助 | left | success | -200（底部靠齐） |
| portal | `assets/icon/portal.png` | 传送门 | left | success | -60（底部靠齐） |

- 图标统一 `50×50` 缩放，logo `150×50`（`GUI_MainWindow.py:353-365`）。
- 导航按钮统一 `光标=hand2`、`bootstyle='success'`、`padding=(SZ_3,0,0,0)`、`compound='left'`（logo 除外无文字）。
- 选中高亮条：`ttk.Frame(bootstyle='primary')`，尺寸 `5×60`，放在按钮左侧 `x=-SZ_5, y=按钮y, rely=锚点`，顶部区锚点=0、底部区锚点=1（`:394-395,449-455`）。
- 窄版栏宽 80、宽版 180（`:268,277`）；按钮宽窄版 60、宽版 160，高 60（`:406-411`）。
- 导航点击禁用时弹 Toast「核心程序正在运行中…」，`duration=3000`（`:441-443`）。

## 10. 按钮构造规范（所有按钮的参数全集）

按钮在源码里反复出现，参数组合有固定套路。下表把每类按钮的「长相参数」列全。

| 按钮类别 | 参数组合 | 来源 |
|---|---|---|
| 导航按钮（主栏） | `image`, `text`, `compound='left'`, `bootstyle='success'`, `padding=(SZ_3,0,0,0)`, `cursor='hand2'` | `GUI_MainWindow.py:369-382` |
| Logo 按钮 | `image='logo'`, `bootstyle='success'`, `padding=(SZ_3,0,0,0)`, `cursor='hand2'` | `GUI_MainWindow.py:369` |
| 首页大按钮（打开/新建/智能） | `image`, `text`, `compound='top'`, `bootstyle='info'`, `cursor='hand2'`；图标 `150×150` | `GUI_EmptyHomeView.py:75-77,41-43` |
| 首页「清除」链接 | `bootstyle='secondary-link'`, `padding=0`, `cursor='hand2'` | `GUI_EmptyHomeView.py:92-97` |
| 文件工具栏图标按钮 | `image`, `command`, `cursor='hand2'`, `padding=[0,SZ_5,0,SZ_5]` | `GUI_FileManager.py:119-126` |
| 输出指令按钮（4 个） | `image`, `text`, `compound='left'`, `style='output.TButton'`, `cursor='hand2'`；图标 `30×30` | `GUI_PageElement.py:79-90` |
| 星标/智能导入侧按钮 | `image`, `bootstyle='secondary'/'danger'`, `padding=SZ_5`, `cursor='hand2'` | `GUI_PageElement.py:338-342` |
| 确定/取消（对话框） | `bootstyle='primary'/'secondary'`, `text`, 无 width（自适应） | `GUI_CustomDialog.py:53-68` |
| 确定（表单/关闭） | `bootstyle='primary'`, `width=10` | `GUI_NewProject.py:36`、`GUI_PasteAttributes.py:62` |
| 重定位 4 按钮 | `bootstyle='danger'/'secondary'/'secondary'/'primary'`, `width=10` | `GUI_Relocate.py:70-74` |
| 搜索/替换按钮 | `bootstyle='secondary-outline'`, `width=7`, `takefocus=False`, `cursor='hand2'` | `GUI_CodeView.py:53,59,60` |
| 正则勾选（工具按钮式） | `ttk.Checkbutton`, `bootstyle='secondary-toolbutton'`, `width=7`, `takefocus=False` | `GUI_CodeView.py:52` |
| 正则勾选（开关式） | `ttk.Checkbutton`, `bootstyle='round-toggle'`, `cursor='hand2'` | `GUI_PageElement.py:44` |
| 「新增+」按钮 | `bootstyle='warning'`, `padding=0`, `cursor='hand2'` | `GUI_FileManager.py:845,925` |
| 折叠按钮 | `text='▼ '+类名`, `style='warning'`, `cursor='hand2'` | `GUI_FileManager.py:531` |
| 终止按钮 | `style='terminal.TButton'`, `text='终止'`, `state='disable'`（初始禁用） | `GUI_Terminal.py:137` |
| 设置里链接按钮 | `bootstyle='primary-link'`, `text`, `command` | `GUI_Util.py:501` |
| 删除菜单项 | `foreground='#cc0000'`, `activebackground='#ff6666'`（右键菜单内） | `GUI_SectionElement.py:48` |

**光标规范**：`cursor='hand2'`（手型）几乎用于所有可点击按钮，全项目 47 处；画布选择态用 `cursor='crosshair'`（十字）1 处（`GUI_PreviewCanvas.py:474`），拖动态切回 `hand2`（`:477`）。

## 11. 容器与对话框尺寸（像素基准，×sz）

> 导航栏尺寸已在第 9 节完整列出，这里只补容器与对话框。

### 11.1 各类容器 borderwidth / padding（源构造器）

| 容器 | 参数 | 来源 |
|---|---|---|
| 导航栏 `NavigateBar` | `borderwidth=10*sz`, `bootstyle='success'` | `GUI_MainWindow.py:352` |
| 搜索栏 `SearchBar` | `borderwidth=5*sz` | `GUI_PageElement.py:36` |
| 代码搜索区 | `borderwidth=5*sz`, `bootstyle='light'`, `padding=(0,0,SZ_5,0)` | `GUI_CodeView.py:40` |
| 首页首页项边框 | `borderwidth=0`, `bootstyle='light'` | `GUI_EmptyHomeView.py:44` |
| 最近项目项 `RecentProject` | `padding=(SZ_20,SZ_3,SZ_20,SZ_3)`, `bootstyle='light'`, `cursor='hand2'` | `GUI_EmptyHomeView.py:24` |
| 属性粘贴框 `LabelFrame` | `borderwidth=5*sz`, text=「选择属性」 | `GUI_PasteAttributes.py:36` |
| 设置面板 `DetailedKeyValueDescribe` | key `width=30`, `font=11 bold`, 浅色 `#000000` / 深色 `#eeeeee`；tooltip 文字浅 `#888888` / 深 `#aaaaaa`，`padding=(0,SZ_5,0,SZ_5)` | `GUI_Util.py:307-324` |
| 预览画布 `Canvas` | `bootstyle='secondary'`, `border=SZ_2` | `GUI_PreviewCanvas.py:195` |
| Terminal 面板 | `borderwidth=0`, `padding=SZ_10`, `bootstyle='success'` | `GUI_Terminal.py:29` |
| 文本区 ScrolledText | `bootstyle='dark-round'`, `background=#333333`, `foreground=#eeeeee`, `insertbackground=#eeeeee` | `GUI_Terminal.py:128-131` |
| 标签页 `TabNote` 关闭按钮 | `padding=(SZ_5,0,SZ_5,0)`，选中态 bootstyle 在 `light`↔自身间切换 | `GUI_TabPage.py:167,185-189` |
| 重定位按钮排 | `pack(side='left', padx=SZ_10, ipady=SZ_3, expand=True, fill='x')` | `GUI_Relocate.py:76` |

### 11.2 对话框布局规范

| 对话框 | 主体 padding | 按钮区 | 来源 |
|---|---|---|---|
| 选项查询 `SelectionQurey` | `(SZ_20,SZ_20)` | `padding=(5,10)`，确定/取消各 `padx=5` 靠右，底部分隔线 | `GUI_CustomDialog.py:31,51,59,68,70` |
| 自定义切换效果 `ABMethodQurey` | `(SZ_10,SZ_10)`（覆盖） | 继承上面 | `GUI_CustomDialog.py:92-94` |
| 切换效果下拉框 | `width=25` | 5 个组合框：透明度/运动/方向/尺度/进出 | `GUI_CustomDialog.py:106-118,140` |

## 12. 各类控件参数速查

| 控件 | 典型参数 | 来源 |
|---|---|---|
| `ttk.Entry` | `width=30`, `textvariable`, 部分 `bootstyle='warning'` + `justify='center'`（重命名） | `GUI_Util.py:203`、`GUI_FileManager.py:577,672` |
| `DictCombobox`（自定义） | `textvariable`, `state='disable'` 初始；`update_dict` 后置 `readonly`；绑定 `<<ComboboxSelected>>`/`<KeyRelease>` | `GUI_Util.py:129-149`、`GUI_CustomDialog.py:44` |
| `ttk.Spinbox` | `width=30`（通用数值项）；`width=8, from_/to/increment`（语速/语调 -500~500 step10；程度 0.1~2.0 step0.1） | `GUI_Util.py:207`、`GUI_VoiceChooser.py:64-65,243` |
| `ttk.Checkbutton` | `bootstyle='primary'`, `width=30`, 有 `state='disable'` 初态（属性粘贴）；`round-toggle`/`secondary-toolbutton` 两种开关式 | `GUI_PasteAttributes.py:41-58`、`GUI_PageElement.py:44`、`GUI_CodeView.py:52` |
| `ttk.Scale` | `from_=-500, to=500`, 联动 IntVar | `GUI_VoiceChooser.py:56-57` |
| `ttk.Progressbar` | `maximum=1.0`, `value=0.0`, `bootstyle='primary-striped'` | `GUI_NewProject.py:243`、`GUI_Terminal.py:38` |
| `ttk.Treeview` | `show='headings'`, `bootstyle='primary'`, `height=20`；列宽 `#0=10, media_name=150, file_name=150, invalid_path=400, relocate_path=400`，`anchor='center'`，`stretch` #0=False 其余 True | `GUI_Relocate.py:50-61` |
| `ttk.Notebook` | `bootstyle="primary"`（语音参数页） | `GUI_VoiceChooser.py:406` |
| `ttk.LabelFrame` | `text`, `borderwidth=5*sz`（粘贴属性）；`labelanchor='e'`（段落元素） | `GUI_PasteAttributes.py:36`、`GUI_SectionElement.py:247` |
| `ttk.Separator` | `orient='horizontal'`；bootstyle 用 `light`/`secondary`/`primary` | `GUI_MainWindow.py:376`、`GUI_NewProject.py:292`、`GUI_TableEdit.py:31` |
| `ScrolledText` | `bootstyle='dark-round'`, `background=#333333`, `foreground=#eeeeee`, `autostyle=False`, `autohide=True`, 字体 `Sarasa Mono SC` + `terminal_fontsize` | `GUI_Terminal.py:128-134` |
| `ttk.Combobox`（字典式） | 显示文本用 StringVar，实际值映射字典，状态 `readonly` | `GUI_Util.py:129-172` |

## 13. Tooltip（悬浮提示）规范

Tooltip 是 ttkbootstrap `ToolTip` 的子类 `FreeToolTip`，可自由指定方位（`GUI_Util.py:74-119`）。

| 参数 | 值 | 来源 |
|---|---|---|
| 默认延迟 | `delay=250`（毫秒） | `GUI_Util.py:75` |
| 首页 tooltip 延迟 | `delay=1000`，`wraplength=3000` | `GUI_EmptyHomeView.py:26-30` |
| 标签内容 | `justify='left'`, `padding=10`, `wraplength` 可选 | `GUI_Util.py:108-113` |
| 方位与偏移（×sz） | right: `(+25,+10)`；up: `(+10,-50)`；left: 中文 `-17×字数-25`，英文 `-8×字数-25`，`y=-10` | `GUI_Util.py:84-100` |
| 常用 bootstyle | `secondary-inverse`（工具栏）、`light-inverse`（首页/属性）、`primary-inverse`（输出按钮）、`danger-inverse`（删除） | `GUI_FileManager.py:129-134`、`GUI_PageElement.py:346-353` |
| 无 bootstyle 时 | 用内置 `style='tooltip.TLabel'` | `GUI_Util.py:118-119` |

## 14. 右键菜单规范

| 菜单 | 构造 | 来源 |
|---|---|---|
| 段落右键菜单 `RightClickMenu` | `ttk.Menu`, `tearoff=0`；含全选/删除/复制/粘贴/粘贴属性/保存/排序子菜单/固定预览 | `GUI_SectionElement.py:20,47-76` |
| 删除项 | `foreground='#cc0000'`, `activebackground='#ff6666'` | `GUI_SectionElement.py:48` |
| 文件项右键菜单 | `ttk.Menu(tearoff=0)`，重命名/删除 + 正序/倒序子菜单 | `GUI_FileManager.py:560-565` |
| 代码片段菜单 | 大量 `add_command`/`add_separator`，含快捷键 `accelerator=`；禁用项 `state='disabled'` | `GUI_Snippets.py:510-835` |

## 15. 颜色状态切换（交互态，真实代码逻辑）

按钮/输入框会按状态改 bootstyle，这些是有据可查的交互态，不是编造的 hover 假设：

| 控件 | 状态→样式 | 来源 |
|---|---|---|
| 代码搜索框 | 匹配失败→`bootstyle='danger'`；恢复→`secondary` | `GUI_CodeView.py:127,131,159,161` |
| 表单输入框 | 数据变更中→`danger`；回车确认→`primary` | `GUI_Util.py:300,302` |
| 新建项目确定按钮 | 加载中→文本「取消」`bootstyle='danger'`；完成→「确定」`primary` | `GUI_NewProject.py:329,336` |
| 标签页 `TabNote` | 选中→`bootstyle=自身色` + 图 `_LT`；未选中→`light` | `GUI_TabPage.py:185-189` |
| 预览画布 | 选择模式→`bootstyle='primary'`, `cursor='crosshair'`；拖动→`secondary`, `hand2` | `GUI_PreviewCanvas.py:474,477` |
| 导航按钮 | 核心运行时→整体禁用并弹 Toast（非样式但属交互态） | `GUI_MainWindow.py:441-443` |
| 滚动条 | 各处统一 `secondary-round`/`primary-round`/`success-round` | `GUI_Container.py:31`、`GUI_CodeView.py:345-346`、`GUI_TableEdit.py:31` |

> 说明：上面这些是源码里**用代码主动切换**的状态。至于鼠标悬停（hover）/按下（active）的精确色值，ttkbootstrap 主题内部生成，源码未显式写数值，故不提供（延续「不编造」原则）。

---

## 16. 溯源索引（快速核查）

| 数据类别 | 主来源文件 | 行号 |
|---|---|---|
| 主题色板 | `回声工坊源码参考/assets/GUI_theme.json` | 1-50 |
| 导航/语义样式总控 | `回声工坊源码参考/core/GUI_MainWindow.py` | 114-237 |
| 字体初始化 | `回声工坊源码参考/core/GUI_MainWindow.py` | 69-112 |
| 窗口/缩放 | `回声工坊源码参考/core/GUI_MainWindow.py` | 31-39, 281-290 |
| 标签色名（中） | `回声工坊源码参考/core/GUI_TableStruct_ZH.py` | 3444 |
| 标签色值 | `回声工坊源码参考/core/Utils.py`、`core/OutputType.py` | 239-242 / 335-338 |
| 导出主题映射 | `回声工坊源码参考/core/OutputType.py` | 628-642 |
| 终端配色 | `回声工坊源码参考/core/GUI_Terminal.py` | 61-65, 129-131 |
| 尺寸/间距 | `回声工坊源码参考/core/GUI_*.py` | 各处 `SZ_n = int(n * sz)` |
| 偏好默认值 | `回声工坊源码参考/core/ProjConfig.py` | 100-109 |
| bootstyle 全量用法 | 全部 `回声工坊源码参考/core/GUI_*.py` | 全量 `grep bootstyle` |
| 导航栏尺寸与按钮构造 | `回声工坊源码参考/core/GUI_MainWindow.py` | 338-466（含 339-347 尺寸说明 docstring） |
| 按钮构造套路 | `回声工坊源码参考/core/GUI_{PageElement,FileManager,Relocate,VoiceChooser,CustomDialog,CodeView,Terminal,Util,EmptyHomeView}.py` | 见第 10 节各行 |
| Tooltip 规范 | `回声工坊源码参考/core/GUI_Util.py` | 74-119；`GUI_EmptyHomeView.py:26-30` |
| 右键菜单 | `回声工坊源码参考/core/GUI_SectionElement.py`、`core/GUI_FileManager.py`、`core/GUI_Snippets.py` | 20,47-76 / 560-565 / 510-835 |
| 各类控件参数 | `回声工坊源码参考/core/GUI_{Util,VoiceChooser,Relocate,NewProject,Terminal,PreviewCanvas,TabPage,PasteAttributes}.py` | 见第 12 节各行 |
| 交互态样式切换 | `回声工坊源码参考/core/GUI_{CodeView,Util,NewProject,TabPage,PreviewCanvas}.py` | 见第 15 节各行 |

---

*文档生成日期：2026-12-12（含 UI 按钮与控件补全）。数据直接读自上述源码，未使用任何占位值。*
