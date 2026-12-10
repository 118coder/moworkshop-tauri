# 摸工坊 · 工具目录

改 UI 时的无头测试与截图工具（不用开窗口、不用盯屏）。

## 前置
先启动本地服务（任选其一）：

```bat
:: 开发模式（浏览器 + 无头工具共用）
"E:\网页小工具\摸工坊\bin\moworkshop-server.exe" --port 8799 ^
  --open "D:\跑团\无限开拓地带\工程\无限开拓地带 .rgpj" ^
  --frontend "E:\网页小工具\摸工坊\frontend" ^
  --projects "E:\网页小工具\摸工坊\projects"
```

## 1. 无头自检（回归功能）

```bat
python "E:\网页小工具\摸工坊\tools\ui_test.py"
python "E:\网页小工具\摸工坊\tools\ui_test.py" --json
```

- 跑前端 17 项自检（bootstrap / timeline / editor / clips / inspector / library / stage / 9 个控件 / 模式 / 选中 / 网格 / 无 JS 错误）
- 退出码：0 全过，1 有失败，2 加载失败 → 可直接接 CI 或批处理
- 参数：`--base` 改地址，`--selftest-param` 换自检 URL

## 2. 批量截图（视觉回归）

```bat
python "E:\网页小工具\摸工坊\tools\ui_snapshot.py"
python "E:\网页小工具\摸工坊\tools\ui_snapshot.py" --only normal,pro,buttons
python "E:\网页小工具\摸工坊\tools\ui_snapshot.py" --out "E:\moworkshop-build\shots\ui" --scale 1600x900
```

默认导出 22 张（1600×900，16:9）：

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

- `?selftest=1` 跑自检，标题显示 `SELFTEST OK 17/17`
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

## 设计基准
- 窗口 1600×900（16:9），最小 1152×648
- 间距 4/8/12/16，圆角 8（小号 6）
- 按钮：Filled / Tonal / Outlined / Text 四级，悬停 8% 状态层，键盘 2px 焦点环
