/* Layer: feature (timeline)
 * Responsibility: Inline floating Clip Quick-Edit popover using AbortController lifecycle scope.
 * Exposes: MW.Features.Timeline.createClipEditor(deps) -> { open, close, dispose }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createClipEditor(deps) {
    const {
      $, esc, clamp, fmtTime, lineLabel,
      TRACK_LIMIT, TrackState,
      findSelectedClipEl, trimLine, moveLineStart, setLineTrack, onDeleteClip,
    } = deps;

    let clipPopEl = null;
    let scope = null;
    let prevFocus = null;

    function close() {
      if (!clipPopEl || clipPopEl.hidden) return;
      clipPopEl.hidden = true;
      if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) && prevFocus.getClientRects?.().length) {
        try { prevFocus.focus({ preventScroll: true }); } catch (_) {}
      }
      prevFocus = null;
    }

    function open(lineNo, anchorEl = null) {
      const line = Number(lineNo);
      const st = MW.stmtOfLine(line);
      if (!st || !MW.S.doc) return false;
      if (!clipPopEl || !clipPopEl.contains(document.activeElement)) prevFocus = document.activeElement;
      const fps = (MW.S.tl && MW.S.tl.fps) || 30;
      const locked = TrackState.isLocked(st.track);
      if (!clipPopEl) {
        clipPopEl = document.createElement('div');
        clipPopEl.id = 'tlClipPop';
        clipPopEl.className = 'tl-clip-pop';
        clipPopEl.setAttribute('role', 'dialog');
        clipPopEl.setAttribute('aria-label', '快捷编辑片段');
        clipPopEl.hidden = true;
        document.body.appendChild(clipPopEl);
        scope = MW.Lifecycle?.createScope ? MW.Lifecycle.createScope() : null;
        const onOutside = (e) => {
          if (!clipPopEl || clipPopEl.hidden) return;
          if (clipPopEl.contains(e.target)) return;
          close();
        };
        if (scope) scope.on(document, 'pointerdown', onOutside, true);
        else document.addEventListener('pointerdown', onOutside, true);
      }
      const maxTrack = Math.max((MW.S.tl && MW.S.tl.maxTrack) || 0, ...TrackState.customTracks().map((c) => c.n), st.track || 0, 2);
      const customMap = new Map(TrackState.customTracks().map((c) => [c.n, c.name || ('自定义轨道 ' + c.n)]));
      const trackOpts = ['<option value="0"' + (!st.track ? ' selected' : '') + '>主线 / 自动排轨</option>'];
      for (let t = 1; t <= Math.min(TRACK_LIMIT, maxTrack); t++) {
        const label = customMap.has(t) ? `${customMap.get(t)}（#${t}）` : `轨道 ${t}`;
        trackOpts.push(`<option value="${t}"${st.track === t ? ' selected' : ''}>${esc(label)}</option>`);
      }
      const frames = Math.max(1, Math.round(st.frames || 1));
      const sec = (frames / fps).toFixed(2);
      clipPopEl.innerHTML = `<div class="tl-cp-head"><b>#${line} · ${esc(lineLabel(line, 20))}</b><button type="button" class="tl-cp-close" data-cp-close aria-label="关闭">×</button></div>
        <div class="tl-cp-body">
          <div class="tl-cp-row"><label>起点时间</label><div class="tl-cp-meta">${esc(fmtTime(st.start, fps))} · 第 ${Math.round(st.start)} 帧</div></div>
          <div class="tl-cp-row"><label for="cpFrames">时长（帧）</label><div class="tl-cp-inline"><input id="cpFrames" type="number" min="1" max="2160000" step="1" value="${frames}"${locked ? ' disabled' : ''}><span class="tl-cp-meta" id="cpSec">${sec}s</span></div></div>
          <div class="tl-cp-row"><label for="cpShift">偏移微调</label><div class="tl-cp-inline"><input id="cpShift" type="number" step="5" value="0" placeholder="±帧"${locked ? ' disabled' : ''}><span class="tl-cp-meta" id="cpShiftOut">帧</span></div></div>
          <div class="tl-cp-row"><label for="cpTrack">所属轨道</label><select id="cpTrack"${locked ? ' disabled' : ''}>${trackOpts.join('')}</select></div>
          ${locked ? '<div class="tl-cp-meta">当前轨道已锁定，解锁后可修改时长或轨道。</div>' : ''}
        </div>
        <div class="tl-cp-actions">
          ${locked ? '' : '<button type="button" class="primary" data-cp-act="apply">应用</button>'}
          <button type="button" data-cp-act="script">定位剧本</button>
          <button type="button" data-cp-act="perf">演出台</button>
          ${locked ? '' : '<button type="button" data-cp-act="dup">复制</button>'}
          ${locked ? '' : '<button type="button" class="danger" data-cp-act="del">删除</button>'}
        </div>`;
      clipPopEl.hidden = false;
      const anchor = anchorEl || findSelectedClipEl() || $('#timelineWrap');
      const r = anchor.getBoundingClientRect();
      const popW = 288;
      const popH = clipPopEl.offsetHeight || 200;
      const left = clamp(r.left, 8, window.innerWidth - popW - 8);
      const top = r.top > popH + 12 ? r.top - popH - 6 : clamp(r.bottom + 6, 8, window.innerHeight - popH - 8);
      clipPopEl.style.left = left + 'px';
      clipPopEl.style.top = top + 'px';

      const fInp = clipPopEl.querySelector('#cpFrames');
      const secOut = clipPopEl.querySelector('#cpSec');
      const shInp = clipPopEl.querySelector('#cpShift');
      const shOut = clipPopEl.querySelector('#cpShiftOut');
      const trSel = clipPopEl.querySelector('#cpTrack');
      if (fInp) fInp.oninput = () => { const n = Math.max(1, Number(fInp.value) || 1); if (secOut) secOut.textContent = (n / fps).toFixed(2) + 's'; };
      if (shInp) shInp.oninput = () => {
        const d = Math.round(Number(shInp.value) || 0);
        if (shOut) shOut.textContent = d === 0 ? '帧' : `→ ${fmtTime(Math.max(0, st.start + d), fps)}`;
      };
      const applyAll = async () => {
        if (locked) { close(); return; }
        const newFrames = clamp(Math.round(Number(fInp.value) || frames), 1, 2160000);
        const delta = Math.round(Number(shInp.value) || 0);
        const newTrack = Number(trSel.value) || 0;
        close();
        if (newFrames !== frames) await trimLine(line, newFrames);
        if (delta !== 0) await moveLineStart(line, delta);
        if (newTrack !== (st.track || 0)) await setLineTrack(line, newTrack);
      };
      clipPopEl.querySelector('[data-cp-close]').onclick = close;
      clipPopEl.querySelectorAll('[data-cp-act]').forEach((b) => {
        b.onclick = () => {
          const a = b.dataset.cpAct;
          if (a === 'apply') { void applyAll(); return; }
          close();
          if (a === 'script') { MW.selectLine(line, { seek: true }); MW.locateScriptLine?.(line); }
          else if (a === 'perf') MW.Perf?.editLine?.(line);
          else if (a === 'dup') MW.duplicateLine(line);
          else if (a === 'del') { onDeleteClip?.(line); }
        };
      });
      clipPopEl.onkeydown = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
        else if (e.key === 'Enter' && !locked && !e.target?.closest?.('button')) { e.preventDefault(); e.stopPropagation(); void applyAll(); }
      };
      if (fInp && !locked) requestAnimationFrame(() => { fInp.focus(); fInp.select(); });
      return true;
    }

    function dispose() {
      if (scope) { scope.dispose(); scope = null; }
      if (clipPopEl) { clipPopEl.remove(); clipPopEl = null; }
    }

    return { open, close, dispose };
  }

  MW.Features.Timeline.createClipEditor = createClipEditor;
})();
