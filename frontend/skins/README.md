# 摸工坊 · 皮肤包制作说明

一套 UI 系统 = `frontend/skins/` 下的一个文件夹。换皮肤不用动骨架和业务 JS。

## 最快做法（只换配色和气质）

1. 把 `_template/` 整个复制一份，改名成你的皮肤名（英文、小写，例如 `ink`）。
2. 改 `skin.json`：`id` 必须和文件夹名一致；`name` 是显示名；`schemes` 写这套皮肤支持哪些明暗。
3. 在 `tokens.css` 里填亮 / 暗两套【必填】token。其它 token 不写就用默认值。
4. 在项目根目录运行 `python tools/ui_skin/skin_registry.py`，重新生成登记表 `skins/index.js`。
5. 刷新页面，网址后面加 `?skin=ink` 就能直接看；或在「设置 → 外观」里切换。

## 想要自己的控件样式 / 动效

- 纯样式：新建 `components.css`，内容写在 `@layer skin { … }` 里，然后在 `skin.css` 里 `@import` 进来。
  `skin` 层排在应用的组件层之后，能压过应用自带的组件视觉。
- 需要 DOM / 监听的动效：在 `skin.json` 里写 `"enhance": true`，新建 `enhance.js`：

  ```js
  MW.Skin.define(function (add) {
    add('我的增强', {
      selector: '.seg',                 // 要增强的元素
      mount(el) {
        // 加节点、挂监听……
        return function cleanup() { /* 成对清理：摘监听、清定时器、删节点 */ };
      },
      update(el) { /* 元素内部变了，重新量位置 */ }
    });
  });
  ```

  - 第三方控件（如 Lucian 元素）的原始 CSS 放 `vendor/`，保留原许可证署名，
  用 `@import url("vendor/xxx.css") layer(skin);` 挂进来。可以参考 `skins/lucian/`。

## 写 enhance.js 的三条经验（都是踩过的坑）

- **只在状态真的变了时才写类名。** 浏览器对 `classList.add('已有的类名')` 这种「写了但没变」的调用也会记一条变动；
  在会被变动触发的回调（`update`）里反复写，就会自己触发自己，整个页面卡死。
  统一用：`const cls = (el, name, on) => { if (el.classList.contains(name) !== !!on) el.classList.toggle(name, !!on); };`
- **需要量位置的（滑动胶囊、气泡、高亮块）别只量一次。** 元素刚出现时布局常常还没排好（字体没加载、面板还藏着），
  量到的是错位置。挂上去之后等两帧再量一次，再用 `ResizeObserver` 盯着控件自己尺寸变化时重量。
- **`mount` 返回的清理函数必须成对**：摘监听、清定时器、取消动画帧、删掉自己插入的节点。业务 JS 会随时重绘，元素被移除时运行时会调用它。

## 约定

- `tokens.css` / `components.css` 里的规则必须写在具名层里（`@layer tokens` / `@layer skin`）。
- `components.css` 里不要写死颜色，用契约 token（`--bg-*` / `--fg-*` / `--accent` / `--line-*` …）。
- 必填 token 亮 / 暗都要给全；`python tools/ui_skin/skin_lint.py` 会检查。
- **颜色要够读**：弱文字 `--fg-3` 在 `--bg-app` 上至少 4.5:1；强调色 / 状态色当字用时要给「文字版」`--accent-ink` `--ok-ink` 等
  （模板里有注释说明）。做完用 `python tools/ui_skin/ui_audit.py --skin <名字>` 亮 / 暗各量一遍。
- 皮肤只支持亮色就写 `"schemes": ["light"]`：用户选暗色时运行时会自动钳到亮色。
