/* ============================================================
   摸工坊 · 回声工坊风格外壳交互
   ------------------------------------------------------------
   只负责左侧图标栏的点击委托与模式高亮同步，不触碰任何核心逻辑。
   ============================================================ */
(function () {
  'use strict';

  /* 专业模式快捷演出条：内置指令 + 我的预设 / 指令。
     效果和写法都由内核的演出目录提供（见 perf-stage.js），这里不再自己写死。 */
  function initQuickbar() {
    const bar = document.getElementById('proQuick');
    if (!bar || !window.MW) return;
    if (MW.Perf && MW.Perf.renderQuickbar) MW.Perf.renderQuickbar();
  }

  function init() {
    const rail = document.getElementById('echoRail');
    initQuickbar();
    if (!rail) return;

    rail.querySelectorAll('[data-hit]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if(btn.dataset.mode) return;
        if(MW.S.mode==='pro' && ['#scriptDock','#library'].includes(btn.dataset.hit)){
          if(MW.Workbench?.key!=='pro')MW.clearFocus();
          MW.Workbench?.reveal(btn.dataset.hit==='#library'?'media':'lines');
        }
        if(btn.dataset.hit==='#scriptDock') {
          if(MW.S.mode==='pro') {MW.setDockCollapsed(false); MW.Editor.setMode('code');document.querySelector('#codeInput')?.focus();}
          else {if(MW.S.mode!=='normal') await MW.setMode('normal');await window.MWEcho.openScript();document.querySelector('.rgl-input')?.focus();}
          return;
        }
        if(btn.dataset.hit==='#library' && MW.S.mode!=='pro') {
          if(MW.S.mode!=='normal') await MW.setMode('normal');
          window.MWEcho.open({id:'media-Background',kind:'media',type:'Background'});return;
        }
        if(btn.dataset.hit==='#playBtn' && MW.S.mode==='normal') {await MW.setMode('pro');MW.play();return;}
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
          if(document.getElementById('libTabs').hidden)document.getElementById('libRoot').click();
          if(tab && !tab.classList.contains('active'))tab.click();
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
