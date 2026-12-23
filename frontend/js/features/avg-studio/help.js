/* Layer: feature (avg-studio)
 * Responsibility: AVG 快捷键目录补充（全局「?」快捷键表可查）与 AVG 快捷键帮助弹窗。
 * Depends on: ctx.MW / ctx.S / ctx.esc（MW.Dialogs.open 在调用时取）。
 * Exposes: MW.Features.AvgStudio.createHelp(ctx) -> { appendShortcuts, showHelp }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createHelp(ctx) {
    const { esc } = ctx;
    let shortcutsAdded = false;

    /** 让全局「?」快捷键表也能查到 AVG 新增键位 */
    function appendShortcuts() {
      if (shortcutsAdded || !ctx.S.catalog) return;
      if (!Array.isArray(ctx.S.catalog.shortcuts)) ctx.S.catalog.shortcuts = [];
      [
        ['3', 'AVG 模式 · 剧本 → 片段 → 卡片'], ['4', '演出台 · 挑效果、调参数、存预设'],
        ['F5', 'AVG 进入 / 退出调试'], ['Shift+F5', 'AVG 模拟游玩'],
        ['Ctrl+F / Ctrl+P', 'AVG 顶部搜索'],
        ['Alt+V', 'AVG 循环四视图'], ['Alt+L', 'AVG 切换高级/基础布局'],
        ['Tab', 'AVG 七类卡片插入菜单'], ['Ctrl+A', 'AVG 全选当前片段的卡片'],
        ['Ctrl+D', 'AVG 创建卡片副本'],
        ['Ctrl+C/X/V', 'AVG 复制 / 剪切 / 粘贴卡片'], ['Ctrl+W', 'AVG 关闭当前页签'],
        ['Ctrl+Enter', 'AVG 调试运行 / 停止'], ['Alt+↑/↓', 'AVG 移动卡片 / 换轨'],
        ['[ / ]', '演出台：锚点移到上一句 / 下一句'], ['R', '演出台：从头再播这一段'],
        ['Delete', '演出台：撤销上一条试用效果'],
      ].forEach((row) => ctx.S.catalog.shortcuts.push(row));
      shortcutsAdded = true;
    }

    function showHelp() {
      const rows = [
        ['3', '进入 AVG 模式'],
        ['F5 / Shift+F5', '调试运行 / 模拟游玩'],
        ['Ctrl/⌘+F / P', '顶部搜索'],
        ['Alt+V', '循环四视图'], ['Alt+L', '切换布局'],
        ['Tab', '七类卡片插入菜单'],
        ['Ctrl/⌘+A', '全选当前片段的卡片'],
        ['Ctrl/⌘+D', '创建副本'], ['Ctrl/⌘+C/X/V', '复制 / 剪切 / 粘贴'],
        ['Ctrl/⌘+W', '关闭当前页签'], ['Ctrl/⌘+Enter', '调试运行 / 停止'],
        ['Alt+↑ / ↓', '移动卡片'], ['↑ / ↓', '上一个 / 下一张卡片'],
        ['Delete / Backspace', '删除选中卡片'], ['Esc', '菜单 → 弹层 → 调试 → 焦点 → 清除选中'],
      ];
      MW.Dialogs.open({ title: 'AVG 快捷键', eyebrow: 'AVG Studio', size: 'narrow',
        body: `<div class="kv-table"><table>${rows.map(([k, d]) => `<tr><td><span class="kbd">${esc(k)}</span></td><td>${esc(d)}</td></tr>`).join('')}</table></div>` });
    }

    return { appendShortcuts, showHelp };
  }

  MW.Features.AvgStudio.createHelp = createHelp;
})();
