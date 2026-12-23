/* Layer: feature (avg-studio)
 * Responsibility: AVG 调试运行/演出全屏开关与快照恢复、调试日志副本（debugSnapshot / perfSnapshot / avgLogs）。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.$ / ctx.render / ctx.clearPreviewRange / ctx.updateDebugChrome。
 * Exposes: MW.Features.AvgStudio.createDebugActions(ctx) -> { setDebug, setPerf, getAvgLogs }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createDebugActions(ctx) {
    const { $, S, A } = ctx;
    let debugSnapshot = null, perfSnapshot = null;
    let avgLogs = [];

    function setDebug(on) {
      if (!!on === !!A.debug) return;
      if (on) {
        debugSnapshot = { line:S.selection.line,time:S.time,view: A.view, layout: A.layout, selected: A.selected.slice(), tab: A.activeTabId, blockId: A.preview.blockId, label: ($('#avgModeLabel') || {}).textContent };
        A.preview.playing = false; ctx.clearPreviewRange();
        A.debug = true; A.perfFullscreen = false; ctx.MW.play();
        avgLogs = [`[debug] 进入快照 · ${Date.now()}`, `[debug] 段落 ${A.chapterId || '-'} / ${A.fragmentId || '-'}`];
        ctx.MW.toast('调试运行：剧本已快照隔离，写操作禁用，Esc 停止');
      } else {
        ctx.MW.pause(); A.debug = false;
        if (debugSnapshot) {
          S.selection.line=debugSnapshot.line;ctx.MW.seekFrame(debugSnapshot.time,{select:false});
          A.view = debugSnapshot.view; A.layout = debugSnapshot.layout; A.selected = debugSnapshot.selected;
          A.activeTabId = debugSnapshot.tab; A.preview.blockId = debugSnapshot.blockId;
          try { localStorage.setItem('mw.avgLayout', A.layout); } catch (e) {}
        }
        debugSnapshot = null;
        ctx.MW.toast('已停止调试，回到进入前的视图与选中');
      }
      ctx.render();
      // boot 的 updateChrome 会把状态栏写回「就绪」，下一拍再补一次调试态文案
      setTimeout(() => ctx.updateDebugChrome(), 0);
    }

    function setPerf(on) {
      if (!!on === !!A.perfFullscreen) return;
      if (on) {
        perfSnapshot = { selected: A.selected.slice(), blockId: A.preview.blockId, view: A.view };
        A.perfFullscreen = true; A.debug = false;
        ctx.MW.toast('演出全屏：Esc 或「返回剧本」退出');
      } else {
        A.perfFullscreen = false;
        if (perfSnapshot) { A.selected = perfSnapshot.selected; A.preview.blockId = perfSnapshot.blockId; }
        perfSnapshot = null;
      }
      ctx.render();
    }

    return { setDebug, setPerf, getAvgLogs: () => avgLogs };
  }

  MW.Features.AvgStudio.createDebugActions = createDebugActions;
})();
