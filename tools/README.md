# 摸工坊 · 工具目录

改 UI 时的无头测试与截图工具（不用开窗口、不用盯屏）。

## 前置
先启动本地服务（任选其一）：

```bat
:: 开发模式（浏览器 + 无头工具共用）；默认端口 8787，工具脚本也都连这个端口
"E:\网页小工具\摸工坊\bin\moworkshop-server.exe" --port 8787 ^
  --frontend "E:\网页小工具\摸工坊\frontend" ^
  --projects "E:\网页小工具\摸工坊\projects"
```
（要挂某个真实工程时自己加 `--open "<工程.rgpj>"`；真实工程只读打开可以，别拿它做写回测试。）

## 1. 无头自检（回归功能）

```bat
python "E:\网页小工具\摸工坊\tools\ui_test.py"
python "E:\网页小工具\摸工坊\tools\ui_test.py" --json
```

- 跑前端 20 项自检（bootstrap / timeline / editor / clips / inspector / library / stage / 6 个控件 / 模式 / 选中 / 网格 / 服务端更名 / 导出三件套 / 导出 .rgpj / 无 JS 错误）
- 退出码：0 全过，1 有失败，2 加载失败 → 可直接接 CI 或批处理
- 参数：`--base` 改地址，`--selftest-param` 换自检 URL

## 2. 批量截图（视觉回归）

```bat
python "E:\网页小工具\摸工坊\tools\ui_snapshot.py"
python "E:\网页小工具\摸工坊\tools\ui_snapshot.py" --only normal,pro,buttons
python "E:\网页小工具\摸工坊\tools\ui_snapshot.py" --out "E:\moworkshop-build\shots\ui" --scale 1600x900
```

默认导出 32 张（1600×900，16:9）：

| 文件 | 内容 |
|---|---|
| 01-simple | 简易模式 |
| 02-normal / 03-normal-empty | 普通模式（选中背景 / 默认位置页） |
| 03a-pos / 03b-text / 03c-bubble / 03d-anim / 03e-audio | 普通模式各媒体页签（位置/字体/气泡/立绘/音频） |
| 03f-char | 普通模式·角色页签（差分卡片） |
| 03g-script / 03h-epseq | 普通模式·剧本页签 / 多剧本页签并存 |
| 04-pro | 专业模式（全轨道） |
| 05-export / 06-import | 导出 / 导入弹窗 |
| 07-settings / 08-settings-ai | 设置·通用 / 设置·AI 接口 |
| 09-ai / 10-mcp / 11-problems / 12-rgpj / 13-project | AI / MCP / 问题 / 回声工程 / 工程管理 |
| 14-buttons | **控件目录：全部按钮状态一页看完** |

## 3. 页面内的截图/测试参数（无需工具也能用）

- `?selftest=1` 跑自检，标题显示 `SELFTEST OK 20/20`
- 剧本里碰到回声工坊不认、但摸工坊已实现的扩展语法（演出指令、`# mw-track:` 轨道状态、`# mw-pos:` 站位等），**普通导出会原样保留**；选「回声工坊」格式导出时这些行会转成 `# [摸工坊扩展] 原行` 注释，重新导入自动还原（行号不变）。这是双向互转机制，不是导出失败。
- `?shot=simple|normal|pro|export|import|settings|ai-settings|ai|mcp|problems|rgpj|project|buttons`
- `?mode=simple|normal|pro` 指定模式
- `?line=120&frame=600` 定位到某句/某帧
- `?pick=1` 普通模式自动选中第一张素材（截图用）
- `?gallery=1` 等同 `?shot=buttons`

### 普通模式（回声工坊复刻）专用参数
| 参数 | 作用 | 例 |
|---|---|---|
| `media=` | 打开某个媒体页签（Pos/Text/Bubble/Animation/Background/Audio） | `?shot=normal&media=Bubble` |
| `sel=` | 选中指定材料 | `&sel=史耐尔_开心` |
| `char=` | 打开「角色-某角色」页签 | `&char=符识` |
| `diff=` | 选中某差分 | `&char=符识&diff=开心` |
| `tab=script` | 打开当前集的剧本页签 | `?shot=normal&tab=script&line=120` |
| `ep=` | 打开/切换到指定集 | `&ep=第一集` |
| `epseq=` | 连续切集（回归"切一次后失效"的 bug） | `&epseq=第一集,第三集` |

### 皮肤相关参数

| 参数 | 作用 | 例 |
|---|---|---|
| `skin=` | 指定皮肤（`frontend/skins/` 下的文件夹名） | `?skin=ink`、`?skin=pop` |
| `theme=` | 指定明暗 | `&theme=dark` |
| `enh=` | 只挂指定的增强器（调皮肤脚本用） | `&enh=lucian-tip,lucian-seg` |
| `freeze=1` | 关掉过渡和动画（截图比对用，ui_snapshot.py 默认会加） | |
| `audit=1` | 跑界面审计（见下） | `&audit=1&probe=<一段 JS>` 调试 |

优先级：网址参数 > 上次在设置里选的 > 默认皮肤 / 跟随系统。

## 4. 界面分层与皮肤工具（`tools/ui_skin/`）

改界面、做皮肤时的全套工具。先看这两份文档：
- **`tools/ui_skin/换肤手册.md`**——换一套 UI 怎么做（三档：换气质 / 换控件形态 / 换结构与动效）
- **`tools/ui_skin/REGION_GUIDE.md`**——改界面本身要守的规矩（分层、token、对比度）

| 工具 | 干什么 | 常用命令 |
|---|---|---|
| `skin_registry.py` | 扫描皮肤包，生成登记表 `frontend/skins/index.js`；加 / 删皮肤后跑一次 | `python tools\ui_skin\skin_registry.py`、`--check` 只校验 |
| `skin_lint.py` | 契约检查：样式是否在具名层里、骨架层没混进视觉、没写死颜色、token 齐全、皮肤钩子有效 | `python tools\ui_skin\skin_lint.py --strict` |
| `ui_audit.py` | 运行时审计：每处文字的对比度（≥ 4.5）、字号（≥ 11px）、是否被裁切、整页横向溢出 | `python tools\ui_skin\ui_audit.py --base http://127.0.0.1:8787 --live`、加 `--theme dark` / `--skin ink` / `--only pro,avg` / `--json 结果.json`（`--live` = 真实 1600×900 窗口引擎，需要 Node 22 以上；不加量的是 754×487 的窄窗口） |
| `ui_snapshot.py` | 批量截图（虚拟时钟，默认冻结动画，适合比对布局） | 见第 2 节；`--skin` `--theme` `--motion` `--extra` |
| `ui_scene.py` | 交互场景拍照：提示气泡 / Toast / 命令面板 / 右键菜单 / 播放键 / 滑块气泡 / 空状态 | `python tools\ui_skin\ui_scene.py --base http://127.0.0.1:8787 --theme dark --only toast,cmdk` |
| `ui_live.mjs` | **真实时间**拍照引擎（调试协议驱动 Edge）：打开页面 → 执行一段 JS → 等动画走完 → 截图。带动画的页面用它，不会截到一半 | `node tools\ui_skin\ui_live.mjs --base http://127.0.0.1:8787 --url "?shot=pro&mode=pro" --js "MW.Dialogs.openCmdk()" --out E:\a.png` |
| `ui_a11y.py` | 键盘 / 动效 / 窄屏自检：每个控件键盘聚焦时看得出焦点在哪、开关能用键盘切换、弹窗里 Tab 不外泄且关掉后焦点回去、系统开「减少动态效果」后没有还在动的东西、375 宽溢出情况（只报告） | `python tools\ui_skin\ui_a11y.py --base http://127.0.0.1:8787`、加 `--skin ink` / `--theme dark` / `--only toggle-keys,reduce-motion` |
| `ui_stage.mjs` | 演出台 / 时间轴演出效果的真实时间截图与冒烟（调试协议驱动 Edge） | `node tools\ui_skin\ui_stage.mjs --base http://127.0.0.1:8787`、可加 `--out`、`--shot`、`--js` |

`ui_live.mjs` 还能模拟真实按键和系统设置，调键盘 / 动效问题时直接用：`--keys "Tab,Tab,Space,Enter,Escape"`（`Shift+Tab` 反向走）、`--tab-to "<选择器>"`（一直按 Tab 直到焦点落到它上面，先于 `--keys` 执行）、`--probe "<JS>"`（按完读一段值）、`--reduce-motion`（模拟「减少动态效果」）、`--zoom "<选择器>,<倍数>,<留白>"`（局部放大截图）、`--ring-shot "<选择器>,<选择器>"`（控件聚焦前后各拍一张比像素，看有没有焦点环）。

- 以上工具都会在项目盘下建临时目录（`.ui-audit-tmp`、`.ui-snap-profile`、`.ui-live-profile-*` 等），用完自动删；不往 C 盘写东西。
- `ui_live.mjs` 需要 Node 22 以上（自带 WebSocket）。
- 打开 `http://127.0.0.1:8787/?shot=buttons` 是**活样式指南**：用真实控件渲染，并列出当前皮肤下每个 token 的实际取值和对比度。

## 设计基准
- 窗口 1600×900（16:9），最小 1152×648
- 所有视觉只从契约 token 取值（`frontend/css/core/tokens.css`）：字号 11 / 12 / 13 / 15 / 18 / 22，圆角 4 / 6 / 8 / 12 / 16，控件高 24 / 28 / 32
- 正文对比度 ≥ 4.5:1；强调色 / 状态色当字用「文字版」token（`--accent-ink` `--ok-ink` …）
- 按钮：默认 / `.primary` 主操作 / `.ghost` 次操作 / `.danger` 危险，键盘有焦点环
- 键盘：能操作的控件都要能聚焦、看得出焦点在哪；空格 / 回车落在键盘聚焦的按钮和开关上时归控件自己，不会同时触发播放
