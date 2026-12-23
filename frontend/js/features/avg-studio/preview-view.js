/* Layer: feature (avg-studio)
 * Responsibility: AVG 右侧预览面板的 DOM 渲染（面板结构 / 当前句字幕 / 舞台画面镜像 / 时间徽标）及兼容空入口 setTlView。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.$ / ctx.esc / ctx.fmtTime / ctx.EMPTY / ctx.blockOf / ctx.blockByLine
 *             / ctx.previewIsOn / ctx.getPreviewEl / ctx.getRoot。
 * Exposes: MW.Features.AvgStudio.createPreviewView(ctx) -> { previewLineText, paintPreviewCaption, renderPreviewChrome,
 *          paintMirror, startMirror, updatePreviewTime, setTlView }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createPreviewView(ctx) {
    const { $, esc, fmtTime, EMPTY, S, A, blockOf, blockByLine } = ctx;

    function previewLineText(b) {
      if (!b) return '';
      return b.parsed?.cmd === 'compose' ? b.text : b.raw.trimStart().startsWith('<') ? MW.CommandZh.show(b.raw) : b.text || b.raw;
    }

    function paintPreviewCaption(line) {
      const previewEl = ctx.getPreviewEl();
      if (!previewEl) return;
      const b = blockByLine(line); if (!b) return;
      const title = previewEl.querySelector('.avg-prev-sub b'), text = previewEl.querySelector('.avg-prev-sub p');
      if (title) title.textContent = b.title || '';
      if (text) text.textContent = previewLineText(b);
    }

    /* ---------------- 预览：复用舞台 canvas ---------------- */
    function renderPreviewChrome() {
      const previewEl = ctx.getPreviewEl();
      const b = blockOf(A.preview.blockId) || blockByLine(S.selection.line);
      previewEl.innerHTML = `<div class="avg-head"><b>预览</b><span class="sp"></span>${A.debug?'':'<button id="swTrace" title="临时跳过一条指令，对照同帧画面">画面反查</button>'}<span id="avgSyncStatus">${A.debug ? '调试快照' : ctx.previewIsOn() ? '试播中' : '预览就绪'}</span></div>
      <div class="avg-preview-stage"><canvas id="avgMirror" width="960" height="540" class="avg-prev-canvas" title="点击查看影响画面的指令" aria-label="舞台画面镜像"></canvas></div>
      <div class="avg-prev-sub"><b>${b ? esc(b.title) : '未选中'}</b><p>${b ? esc(b.parsed?.cmd==='compose' ? b.text : b.raw.trimStart().startsWith('<') ? MW.CommandZh.show(b.raw) : b.text || b.raw) : esc(EMPTY.preview)}</p>
      <span class="avg-badge">${esc(fmtTime(S.time, S.tl ? S.tl.fps : 30))}</span>
      <button data-avg-act="${A.perfFullscreen?'perf-exit':'perf'}" title="${A.perfFullscreen?'返回剧本':'演出全屏'}">${A.perfFullscreen?'返回剧本':'全屏'}</button></div>`;
      startMirror();
    }

    function paintMirror() {
      const previewEl = ctx.getPreviewEl();
      if (!previewEl || S.mode !== 'avg' || !document.body.contains(previewEl)) return false;
      const src = $('#stageCanvas');
      if (!MW.Composer?.active && src && src.width && src.height) {
        ctx.getRoot().querySelectorAll('#avgMirror,#avgDebugMirror').forEach((dst) => {
          try { dst.getContext('2d').drawImage(src, 0, 0, dst.width, dst.height); } catch (e) {}
        });
        return true;
      }
      return false;
    }

    let mirrorRAF = 0;
    function startMirror() {
      if (mirrorRAF) { cancelAnimationFrame(mirrorRAF); mirrorRAF = 0; }
      // 按需同步当前帧与后续 stage-drawn 事件，静止时零轮询拷贝开销
      paintMirror();
    }

    /** 演出时间轴面板已移除；预览时间徽标仍需随播放 / 选帧更新 */
    function updatePreviewTime() {
      const previewEl = ctx.getPreviewEl();
      if (!previewEl) return;
      const badge = previewEl.querySelector('.avg-prev-sub .avg-badge');
      if (badge) badge.textContent = fmtTime(S.time, S.tl ? S.tl.fps : 30);
    }

    /** 兼容旧链接 ?avgtlview=；演出时间轴已移除，保留无害入口 */
    function setTlView() {
      return false;
    }

    return { previewLineText, paintPreviewCaption, renderPreviewChrome, paintMirror, startMirror, updatePreviewTime, setTlView };
  }

  MW.Features.AvgStudio.createPreviewView = createPreviewView;
})();
