/* Layer: feature (avg-studio)
 * Responsibility: AVG 右侧预览面板的 DOM 渲染（面板结构 / 可拖动试播进度条 / 当前句字幕 / 舞台画面镜像 / 时间徽标）及兼容空入口 setTlView。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.$ / ctx.esc / ctx.fmtTime / ctx.clamp / ctx.EMPTY / ctx.blockOf / ctx.blockByLine
 *             / ctx.previewIsOn / ctx.getRange / ctx.togglePreviewPlayback / ctx.paintAvgProgress / ctx.getPreviewEl / ctx.getRoot。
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
    const clamp = ctx.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    let scrubbing = false;
    let lastCaptionLine = 0;

    function previewLineText(b) {
      if (!b) return '';
      return b.parsed?.cmd === 'compose' ? b.text : b.raw.trimStart().startsWith('<') ? MW.CommandZh.show(b.raw) : b.text || b.raw;
    }

    function currentRange() {
      const total = Math.max(1, Number(S.tl?.totalFrames) || 1);
      const r = typeof ctx.getRange === 'function' ? ctx.getRange() : null;
      if (r && Number.isFinite(r.from) && Number.isFinite(r.to) && r.to > r.from) {
        return { from: Math.max(0, r.from), to: Math.min(total, r.to) };
      }
      return { from: 0, to: total };
    }

    function paintPreviewCaption(line) {
      const previewEl = ctx.getPreviewEl();
      if (!previewEl) return;
      const b = blockByLine(line); if (!b) return;
      lastCaptionLine = b.line;
      const title = previewEl.querySelector('.avg-prev-sub b'), text = previewEl.querySelector('.avg-prev-sub p');
      if (title) title.textContent = b.title || '';
      if (text) text.textContent = previewLineText(b);
    }

    function bindPreviewBar(previewEl) {
      const playBtn = previewEl.querySelector('#avgPreviewBarPlay');
      const seekEl = previewEl.querySelector('#avgPreviewSeek');
      if (playBtn) {
        playBtn.onclick = () => { if (typeof ctx.togglePreviewPlayback === 'function') ctx.togglePreviewPlayback(); };
      }
      if (seekEl) {
        const applySeek = () => {
          const r = currentRange();
          const span = Math.max(1, r.to - r.from - 1);
          const frac = clamp((Number(seekEl.value) || 0) / 1000, 0, 1);
          const frame = clamp(Math.round(r.from + frac * span), 0, Math.max(0, (S.tl?.totalFrames || 1) - 1));
          S.time = frame;
          seekEl.style.setProperty('--fill', (frac * 100).toFixed(2) + '%');
          ctx.MW.Stage?.invalidate?.();
          ctx.MW.Stage?.draw?.(frame);
          const hit = ctx.MW.segAt ? ctx.MW.segAt(frame) : null;
          if (hit && hit.line) paintPreviewCaption(hit.line);
          if (typeof ctx.paintAvgProgress === 'function') ctx.paintAvgProgress();
          updatePreviewTime();
        };
        seekEl.addEventListener('pointerdown', () => { scrubbing = true; });
        seekEl.addEventListener('pointerup', () => { scrubbing = false; });
        seekEl.addEventListener('pointercancel', () => { scrubbing = false; });
        seekEl.addEventListener('input', applySeek);
        seekEl.addEventListener('change', () => { scrubbing = false; applySeek(); });
      }
    }

    /* ---------------- 预览：复用舞台 canvas ---------------- */
    function renderPreviewChrome() {
      const previewEl = ctx.getPreviewEl();
      const b = blockOf(A.preview.blockId) || blockByLine(S.selection.line);
      lastCaptionLine = b ? b.line : 0;
      const playing = ctx.previewIsOn();
      const fps = S.tl ? S.tl.fps : 30;
      const playIcon = ctx.MW.Atelier?.svg ? ctx.MW.Atelier.svg(playing ? 'pause' : 'play') : (playing ? '❚❚' : '▶');
      previewEl.innerHTML = `<div class="avg-head"><b>预览</b><span class="sp"></span>${A.debug?'':'<button id="swTrace" title="临时跳过一条指令，对照同帧画面">画面反查</button>'}<span id="avgSyncStatus">${A.debug ? '调试快照' : playing ? '试播中' : '预览就绪'}</span></div>
      <div class="avg-preview-stage"><canvas id="avgMirror" width="960" height="540" class="avg-prev-canvas" title="点击查看影响画面的指令" aria-label="舞台画面镜像"></canvas></div>
      <div class="avg-prev-bar">
        <button type="button" id="avgPreviewBarPlay" class="avg-prev-play" aria-pressed="${playing}" aria-label="${playing ? '暂停试播' : '试播当前本段'}" title="${playing ? '暂停试播' : '试播当前本段'}">${playIcon}</button>
        <input type="range" id="avgPreviewSeek" class="avg-prev-seek" min="0" max="1000" step="1" value="0" aria-label="试播进度条" title="拖动定位当前本段画面">
        <span id="avgPreviewClock" class="avg-prev-clock">${esc(fmtTime(S.time, fps))}</span>
      </div>
      <div class="avg-prev-sub"><b>${b ? esc(b.title) : '未选中'}</b><p>${b ? esc(previewLineText(b)) : esc(EMPTY.preview)}</p>
      <span class="avg-badge">${esc(fmtTime(S.time, fps))}</span>
      <button data-avg-act="${A.perfFullscreen?'perf-exit':'perf'}" title="${A.perfFullscreen?'返回剧本':'演出全屏'}">${A.perfFullscreen?'返回剧本':'全屏'}</button></div>`;
      bindPreviewBar(previewEl);
      updatePreviewTime();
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

    /** 同步预览时间徽标、可拖动进度条与播放中台词框 */
    function updatePreviewTime() {
      const previewEl = ctx.getPreviewEl();
      if (!previewEl) return;
      const fps = S.tl ? S.tl.fps : 30;
      const cur = Math.max(0, Number(S.time) || 0);
      const r = currentRange();
      const span = Math.max(1, r.to - r.from - 1);
      const frac = clamp((cur - r.from) / span, 0, 1);
      const badge = previewEl.querySelector('.avg-prev-sub .avg-badge');
      if (badge) badge.textContent = fmtTime(cur, fps);
      const clock = previewEl.querySelector('#avgPreviewClock');
      if (clock) clock.textContent = `${fmtTime(cur, fps)} / ${fmtTime(Math.max(r.from, r.to - 1), fps)}`;
      const seekEl = previewEl.querySelector('#avgPreviewSeek');
      if (seekEl) {
        if (!scrubbing) seekEl.value = String(Math.round(frac * 1000));
        seekEl.style.setProperty('--fill', (frac * 100).toFixed(2) + '%');
      }
      const st = previewEl.querySelector('#avgSyncStatus');
      if (st && !A.debug) st.textContent = ctx.previewIsOn() ? '试播中' : '预览就绪';
      if (ctx.previewIsOn()) {
        const hit = ctx.MW.segAt ? ctx.MW.segAt(cur) : null;
        if (hit && hit.line && hit.line !== lastCaptionLine) paintPreviewCaption(hit.line);
      }
    }

    /** 兼容旧链接 ?avgtlview=；演出时间轴已移除，保留无害入口 */
    function setTlView() {
      return false;
    }

    return { previewLineText, paintPreviewCaption, renderPreviewChrome, paintMirror, startMirror, updatePreviewTime, setTlView };
  }

  MW.Features.AvgStudio.createPreviewView = createPreviewView;
})();
