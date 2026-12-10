/* ============================================================
   摸工坊 · 回声工坊风格外壳交互
   ------------------------------------------------------------
   只负责左侧图标栏的点击委托与模式高亮同步，不触碰任何核心逻辑。
   ============================================================ */
(function () {
  'use strict';

  /* 专业模式快捷演出条：把常用效果一句插入当前台词之后 */
  function initQuickbar() {
    const bar = document.getElementById('proQuick');
    if (!bar || !window.MW) return;
    const items = [
      { t: '暴雨', icon: 'weather', cmd: '<weather>:rain=heavy', label: '天气·暴雨' },
      { t: '落雪', icon: 'weather', cmd: '<weather>:snow=medium', label: '天气·落雪' },
      { t: '推近', icon: 'camera', cmd: '<camera>:push=1.12', label: '镜头·推近' },
      { t: '震屏', icon: 'camera', cmd: '<fx>:shake=0.6', label: '效果·震屏' },
      { t: '暗角', icon: 'wand', cmd: '<fx>:vignette=0.45', label: '效果·暗角' },
      { t: '闪白', icon: 'wand', cmd: '<fx>:flash=0.7', label: '效果·闪白' },
      { t: '黑场', icon: 'image', cmd: '<background>:black', label: '背景·黑场' },
      { t: '章节', icon: 'book', cmd: '#s 新章节', label: '章节标记' },
      { t: '等待', icon: 'clock', cmd: '<wait>:60', label: '等待 60 帧' },
    ];
    bar.innerHTML = `<span class="qlabel">快捷演出</span>` +
      items.map((it) => `<button data-cmd="${it.cmd.replace(/"/g, '&quot;')}" title="${it.label}">
        <svg><use href="#i-${it.icon}"/></svg>${it.t}</button>`).join('') +
      `<span class="divider"></span><span class="qhint">插入到当前选中台词之后 · 与手写语法等价</span>`;
    bar.querySelectorAll('[data-cmd]').forEach((b) => {
      b.onclick = () => {
        const line = (MW.S.selection && MW.S.selection.line) || 1;
        const cmd = b.dataset.cmd;
        try {
          MW.insertLine(line, cmd, '快捷演出');
          MW.toast(`已在第 ${line} 行后插入 ${cmd}`, 'ok', 1800);
        } catch (e) {
          MW.toast('插入失败：' + e.message, 'err');
        }
      };
    });
  }

  function init() {
    const rail = document.getElementById('echoRail');
    initQuickbar();
    if (!rail) return;

    rail.querySelectorAll('[data-hit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.querySelector(btn.dataset.hit);
        if (target) {
          // 触发已有按钮的逻辑；非按钮元素则聚焦/滚动
          if (typeof target.click === 'function' && target.tagName === 'BUTTON') {
            target.click();
          } else {
            target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
        // 素材库图标：切到对应 tab
        if (btn.dataset.tab) {
          const tab = document.querySelector('.lib-tab[data-tab="' + btn.dataset.tab + '"]');
          if (tab && typeof tab.click === 'function') tab.click();
        }
      });
    });

    // 模式按钮：直接切换模式 + 高亮
    rail.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (window.MW && typeof MW.setMode === 'function') {
          MW.setMode(btn.dataset.mode);
        }
      });
    });

    // 监听模式变化，同步图标栏高亮
    const sync = () => {
      const mode = document.body.dataset.mode || 'normal';
      rail.querySelectorAll('[data-mode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === mode);
      });
    };
    new MutationObserver(sync).observe(document.body, {
      attributes: true, attributeFilter: ['data-mode']
    });
    sync();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
