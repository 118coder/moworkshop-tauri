/* Layer: feature (avg-studio)
 * Responsibility: AVG 调试态渲染（左栏调试控制台、中栏大预览）与调试状态栏/只读按钮提示更新。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.$ / ctx.esc / ctx.fmtTime / ctx.EMPTY / ctx.blockOf / ctx.chapterOf /
 *             ctx.fragmentOf / ctx.getTreeEl / ctx.getBlocksEl / ctx.getRoot / ctx.getAvgLogs / ctx.startMirror。
 * Exposes: MW.Features.AvgStudio.createDebugView(ctx) -> { renderDebugPanes, updateDebugChrome }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createDebugView(ctx) {
    const { $, esc, fmtTime, EMPTY, S, A, blockOf, chapterOf, fragmentOf } = ctx;

    /** 调试控制台：把配置值压成一行摘要，避免整段 JSON 淹没面板 */
    function briefVal(v) {
      if (v == null) return '—';
      if (Array.isArray(v)) return `数组 [${v.length}]`;
      if (typeof v === 'object') {
        const n = Object.keys(v).length;
        const sample = Object.keys(v).slice(0, 3).map((k) => `${k}=${briefVal(v[k])}`).join(', ');
        return `对象 {${n}}${n ? ' · ' + sample : ''}`;
      }
      const s = String(v);
      return s.length > 40 ? s.slice(0, 38) + '…' : s;
    }

    function renderDebugPanes() {
      const assets = (S.tl && S.tl.assets) || [];
      // assets 是路径字符串数组（Vec<String>），按扩展名归类统计，避免逐条 dump 淹没面板
      const byExt = {};
      assets.forEach((p) => {
        const ext = (String(p).split('.').pop() || '其他').toLowerCase().slice(0, 5);
        byExt[ext] = (byExt[ext] || 0) + 1;
      });
      const assetLines = Object.keys(byExt).slice(0, 10).map((ext) => `${ext} × ${byExt[ext]}`);
      const cfg = (S.doc && S.doc.config) || {};
      const varLines = Object.keys(cfg).slice(0, 14).map((k) => `${k} = ${briefVal(cfg[k])}`);
      const avgLogs = ctx.getAvgLogs();
      const treeEl = ctx.getTreeEl();
      const blocksEl = ctx.getBlocksEl();
      treeEl.innerHTML = `<div class="avg-head"><b>调试控制台</b><span class="sp"></span><button data-avg-act="debug-stop">停止</button></div>
      <div class="avg-debug-console">
        <h5>变量 <span class="dbg-count">${Object.keys(cfg).length}</span></h5><pre>${varLines.length ? esc(varLines.join('\n')) : '（无自定义变量）'}</pre>
        <h5>资源 <span class="dbg-count">${assets.length}</span></h5><pre>${assetLines.length ? esc(assetLines.join('\n')) : esc(EMPTY.resource)}</pre>
        <h5>日志 <span class="dbg-count">${avgLogs.length}</span></h5><pre>${avgLogs.length ? esc(avgLogs.slice(-12).join('\n')) : esc(EMPTY.console)}</pre>
      </div>`;
      blocksEl.innerHTML = `<div class="avg-head"><b>调试运行 · 大预览</b><span class="sp"></span>
        <button data-avg-act="debug-stop">停止 Esc</button></div>
      <div class="avg-debug-stage"><canvas id="avgDebugMirror" width="1280" height="720" aria-label="调试大预览"></canvas></div>
      <div class="avg-prev-sub">${esc((blockOf(A.preview.blockId) || {}).text || '调试快照：写操作已禁用')}</div>`;
      ctx.startMirror();
    }

    function updateDebugChrome() {
      const debugText = A.debug
        ? `调试中 · ${(chapterOf(A.chapterId) || {}).title || '全部剧本'} / ${(fragmentOf(A.fragmentId) || {}).title || '全片'} · ${fmtTime(S.tl ? S.tl.totalFrames : 0, S.tl ? S.tl.fps : 30)}`
        : '';
      // 写在 body 上，main.js 的 updateChrome 后续覆盖时也能读回（避免异步顺序导致文案丢失）
      document.body.dataset.avgStatus = debugText;
      const st = $('#stStatus');
      if (st && debugText) st.textContent = debugText;
      ctx.getRoot().querySelectorAll('[data-avg-write]').forEach((b) => {
        b.disabled = A.debug; b.title = A.debug ? '调试快照中：只读' : (b.dataset.tip || '');
      });
    }

    return { renderDebugPanes, updateDebugChrome };
  }

  MW.Features.AvgStudio.createDebugView = createDebugView;
})();
