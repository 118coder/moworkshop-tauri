/* ============================================================
   摸工坊 · 回声工坊风格外壳交互
   ------------------------------------------------------------
   只负责左侧图标栏的点击委托与模式高亮同步，不触碰任何核心逻辑。
   ============================================================ */
(function () {
  'use strict';

  function init() {
    const rail = document.getElementById('echoRail');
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
