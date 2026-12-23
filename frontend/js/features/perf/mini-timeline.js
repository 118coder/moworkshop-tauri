/* Layer: feature (perf)
 * Responsibility: 演出台底部「本句时间轴」的渲染与拖动：台词轨、演出轨、刻度、播放头、重叠片段分多行；
 *                 拖动演出条通过 MW.mutateScript 写回 `<at>:time=(开始,结束)`（保留 track 等参数，不改演出时长）。
 * Depends on: 注入的 S、P、byId、miniEl getter、active getter、clamp/esc/fmtTime/lineLabel 与主控制器回调
 *             computeLoop/retimeRestores/renderTrialStrip/renderParams；window.MW 的 lines/getLine/stmtOfLine/mutateScript/seekFrame/pause/toast/ShowSyntax 在调用时读取。
 * Exposes: MW.Features.Perf.createMiniTimeline(ctx) -> { bind, render, updatePlayhead }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  function createMiniTimeline(ctx = {}) {
    const S = ctx.S;
    const P = ctx.P;
    const byId = ctx.byId;
    const clamp = ctx.clamp;
    const esc = ctx.esc;
    const fmtTime = ctx.fmtTime;
    const lineLabel = ctx.lineLabel;
    const getEl = typeof ctx.getEl === 'function' ? ctx.getEl : () => null;
    const isActive = typeof ctx.isActive === 'function' ? ctx.isActive : () => false;
    const computeLoop = typeof ctx.computeLoop === 'function' ? ctx.computeLoop : () => {};
    const retimeRestores = typeof ctx.retimeRestores === 'function' ? ctx.retimeRestores : async () => {};
    const renderTrialStrip = typeof ctx.renderTrialStrip === 'function' ? ctx.renderTrialStrip : () => {};
    const renderParams = typeof ctx.renderParams === 'function' ? ctx.renderParams : () => {};
    let miniDrag = null;            // 本句时间轴：正在拖动的演出片段

    function miniAtBefore(arr, line) {
      let prev = line - 2;
      while (prev >= 0 && /^\s*(?:#|$)/.test(arr[prev])) prev--;
      const t = arr[prev]?.trim() || '';
      return t.startsWith('<at>:') ? { idx: prev, body: t.slice(5) } : null;
    }
    function miniAtTokens(body) {
      const S = MW.ShowSyntax;
      return S ? S.splitTop(body || '', ',，').map((t) => t.trim()).filter(Boolean) : String(body || '').split(',').map((t) => t.trim()).filter(Boolean);
    }
    function miniAtSetTime(tokens, offset, dur) {
      const S = MW.ShowSyntax, out = [];
      let hit = false;
      for (const tok of tokens) {
        const eq = S?.splitEq(tok);
        const key = eq ? eq[0].trim() : '';
        if (key === 'time' || key === '时间') { out.push(`time=(${offset},${offset + dur})`); hit = true; }
        else if (key === 'duration' || key === '时长') { out.push(`time=(${offset},${offset + dur})`); hit = true; }
        else if (key === 'hold' || key === '持续帧数') { /* 旧键丢弃，统一 time=(开始,结束) */ }
        else out.push(tok);
      }
      if (!hit) out.unshift(`time=(${offset},${offset + dur})`);
      return out;
    }
    function miniClipName(c) {
      return c.name || (c.id && (byId.get(c.id) || {}).name) || '演出';
    }
    function miniClips() {
      if (!S.doc || !S.tl) return [];
      const out = [];
      P.trial.forEach((t, i) => {
        if (!t.id || t.restore) return;     // 结尾还原行不在这里拖：它跟着自己的演出走
        const st = MW.stmtOfLine(t.line);
        if (st) out.push({ kind: 'trial', idx: i, entry: t, st, name: miniClipName(t), active: !P.edit && i === P.sel });
      });
      if (P.edit) {
        const st = MW.stmtOfLine(P.edit.line);
        if (st) out.push({ kind: 'edit', idx: -1, entry: P.edit, st, name: miniClipName(P.edit), active: true });
      }
      return out;
    }
    function updatePlayhead() {
      const miniEl = getEl();
      if (!miniEl || !miniEl._range) return;
      const ph = miniEl.querySelector('.pf-mini-playhead');
      if (!ph) return;
      const { A, minRel, span } = miniEl._range;
      const rel = (S.time || 0) - A;
      if (rel < minRel || rel > minRel + span) { ph.hidden = true; return; }
      ph.hidden = false;
      ph.style.left = clamp(((rel - minRel) / span) * 100, 0, 100) + '%';
    }
    function render() {
      const miniEl = getEl();
      if (!miniEl) return;
      if (!isActive() || !S.doc || !S.tl) { miniEl.innerHTML = ''; miniEl._range = null; return; }
      const fps = S.tl.fps || 30;
      const anchor = MW.stmtOfLine(P.anchor);
      if (!anchor) {
        miniEl.innerHTML = `<div class="pf-head pf-mini-head"><b>本句时间轴</b><span class="pf-mini-meta">还没有可用的锚点台词</span></div><div class="pf-mini-empty pf-mini-empty-block">先在剧本里选中一句台词。</div>`;
        miniEl._range = null;
        return;
      }
      if (!(anchor.frames > 0)) {
        miniEl.innerHTML = `<div class="pf-head pf-mini-head"><b>本句时间轴</b><span class="pf-mini-meta">第 ${P.anchor} 行没有时长</span></div><div class="pf-mini-empty pf-mini-empty-block">这一句不占时间，先在专业时间轴里给它时长，就能在这里拖动演出条。</div>`;
        miniEl._range = null;
        return;
      }
      const A = anchor.start, D = anchor.frames;
      const clips = miniClips();
      let minRel = 0, maxRel = D;
      for (const c of clips) {
        c.rel = c.st.start - A;
        c.dur = Math.max(1, c.st.frames || c.entry.frames || 1);
        minRel = Math.min(minRel, c.rel);
        maxRel = Math.max(maxRel, c.rel + c.dur);
      }
      const span = Math.max(1, maxRel - minRel);
      const pct = (f) => clamp(((f - minRel) / span) * 100, 0, 100);
      const ticks = [0, 1, 2, 3, 4].map((i) => `<span>${esc(fmtTime(Math.max(0, A + minRel + (span * i) / 4), fps))}</span>`).join('');
      const rows = [];
      const placed = clips.slice().sort((a, b) => a.rel - b.rel).map((c) => {
        let r = rows.findIndex((end) => end <= c.rel);
        if (r < 0) { r = rows.length; rows.push(0); }
        rows[r] = c.rel + c.dur;
        c.row = r;
        return c;
      });
      const fxHeight = Math.max(30, rows.length * 30);
      const clipHTML = (c) => {
        const rr = Math.round(c.rel);
        return `<button type="button" class="pf-mini-clip fx${c.active ? ' active' : ''}" data-pf-mt-kind="${c.kind}" data-pf-mt-idx="${c.idx}" style="left:${pct(c.rel)}%;width:${Math.max(2, (c.dur / span) * 100)}%;top:${c.row * 30}px" title="${esc(c.name)} · 第 ${c.entry.line} 行 · 相对本句 ${rr >= 0 ? '+' : ''}${rr} 帧 · 拖动调整开始时间"><span>${esc(c.name)}</span><small>${rr >= 0 ? '+' : ''}${rr}f</small></button>`;
      };
      const empty = `<span class="pf-mini-empty">还没有演出片段：从左边挑一个效果，它会出现在这里，可左右拖动调整出现时间。</span>`;
      const lineText = MW.getLine(P.anchor) || '';
      miniEl.innerHTML = `<div class="pf-head pf-mini-head"><b>本句时间轴</b><span class="pf-mini-meta">第 ${P.anchor} 行 · ${D} 帧 · ${(D / fps).toFixed(2)} 秒</span><span class="sp"></span><span class="pf-hint">拖动演出条调整开始时间</span></div>
      <div class="pf-mini-body">
        <div class="pf-mini-row pf-mini-ruler-row"><span class="pf-mini-gutter"></span><div class="pf-mini-ticks">${ticks}</div></div>
        <div class="pf-mini-row"><span class="pf-mini-gutter">台词</span><div class="pf-mini-track" data-pf-mt-lane="main"><div class="pf-mini-clip dialog" style="left:${pct(0)}%;width:${Math.max(2, (D / span) * 100)}%" title="${esc(lineText)}">${esc(lineLabel(lineText))}</div></div></div>
        <div class="pf-mini-row pf-mini-row-fx"><span class="pf-mini-gutter">演出</span><div class="pf-mini-track" data-pf-mt-lane="fx" style="min-height:${fxHeight}px">${placed.length ? placed.map(clipHTML).join('') : empty}<div class="pf-mini-playhead" hidden></div></div></div>
      </div>`;
      miniEl._range = { A, minRel, span, fps };
      updatePlayhead();
    }
    async function moveMiniEffect(kind, entry, rel) {
      const anchor = MW.stmtOfLine(P.anchor);
      if (!anchor || !entry) return;
      const st = MW.stmtOfLine(entry.line);
      if (!st) return;
      const offset = clamp(Math.round(rel), 0, Math.max(0, (anchor.frames || 1) - 1));
      const target = anchor.start + offset;
      if (!Number.isFinite(target) || target === st.start) { render(); return; }
      const stmts = (S.tl && S.tl.stmts) || [];
      const block = st.block == null ? null : ((S.tl.blocks || [])[st.block] || null);
      let anchorStart = block ? block.start : 0;
      if (!block) for (let n = entry.line - 1; n >= 1; n--) {
        const s = stmts[n - 1];
        if (s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
      }
      const atOffset = Math.max(0, target - anchorStart);
      const dur = Math.max(0, st.frames || entry.frames || 0);
      const all = MW.lines();
      const at = miniAtBefore(all, entry.line);
      const tokens = at ? miniAtTokens(at.body) : [];
      const nextAt = miniAtSetTime(tokens, atOffset, dur);
      const delta = at ? 0 : 1;
      const atIdx = at ? at.idx : entry.line - 1;
      const line = entry.line;
      try {
        await MW.mutateScript((arr) => {
          const text = '<at>:' + nextAt.join(',');
          if (at) arr[atIdx] = text; else arr.splice(atIdx, 0, text);
        }, '调整演出开始时间', { select: line + delta, relocate: (n) => (delta && n >= line ? n + 1 : n) });
      } catch (e) {
        MW.toast('调整演出时间失败：' + (e && e.message || e), 'warn');
        render();
        return;
      }
      entry.line = line + delta;
      if (kind === 'edit' && P.edit === entry) P.edit.line = entry.line;
      if (delta) { if (P.anchor >= line) P.anchor += 1; for (const t of P.trial) if (t !== entry && t.line >= line) t.line += 1; }
      computeLoop();
      MW.seekFrame(target, { select: false });
      if (!isActive()) return;
      if (kind === 'trial') await retimeRestores(entry, '调整结尾还原时刻');
      renderTrialStrip();
      render();
    }
    function bind() {
      const miniEl = getEl();
      if (!miniEl) return;
      miniEl.addEventListener('pointerdown', (e) => {
        if (!isActive() || e.button !== 0) return;
        const clipEl = e.target.closest('.pf-mini-clip.fx');
        if (clipEl) {
          const kind = clipEl.dataset.pfMtKind, idx = Number(clipEl.dataset.pfMtIdx);
          const entry = kind === 'trial' ? P.trial[idx] : P.edit;
          const anchor = MW.stmtOfLine(P.anchor), st = entry && MW.stmtOfLine(entry.line);
          const track = clipEl.closest('.pf-mini-track'), r = miniEl._range;
          if (!entry || !anchor || !st || !track || !r) return;
          e.preventDefault();
          if (MW.S.playing) MW.pause();
          const rect = track.getBoundingClientRect();
          miniDrag = { kind, idx, entry, clip: clipEl, startX: e.clientX, origRel: st.start - anchor.start, span: r.span, minRel: r.minRel, laneW: Math.max(1, rect.width), lastRel: st.start - anchor.start, moved: false };
          try { clipEl.setPointerCapture(e.pointerId); } catch (err) {}
          clipEl.classList.add('dragging');
          return;
        }
        const lane = e.target.closest('.pf-mini-track');
        if (lane && miniEl._range) {
          const r = miniEl._range, rect = lane.getBoundingClientRect();
          if (!rect.width) return;
          const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
          MW.pause();
          MW.seekFrame(Math.round(r.A + r.minRel + frac * r.span), { select: false });
        }
      });
      miniEl.addEventListener('pointermove', (e) => {
        if (!miniDrag) return;
        const d = miniDrag, dx = e.clientX - d.startX;
        if (Math.abs(dx) > 2) d.moved = true;
        if (!d.moved) return;
        const anchor = MW.stmtOfLine(P.anchor);
        const maxRel = Math.max(0, (anchor ? anchor.frames || 1 : 1) - 1);
        const rel = clamp(Math.round(d.origRel + (dx / d.laneW) * d.span), 0, maxRel);
        d.lastRel = rel;
        d.clip.style.left = clamp(((rel - d.minRel) / d.span) * 100, 0, 100) + '%';
        const sm = d.clip.querySelector('small');
        if (sm) sm.textContent = `+${rel}f`;
        d.clip.title = `${miniClipName(d.entry)} · 第 ${d.entry.line} 行 · 相对本句 +${rel} 帧 · 松开应用`;
      });
      const finish = async (e, cancel) => {
        if (!miniDrag) return;
        const d = miniDrag;
        miniDrag = null;
        try { if (d.clip.hasPointerCapture && d.clip.hasPointerCapture(e.pointerId)) d.clip.releasePointerCapture(e.pointerId); } catch (err) {}
        d.clip.classList.remove('dragging');
        if (cancel || !d.moved) {
          if (!cancel) {
            if (d.kind === 'trial') { P.sel = d.idx; P.edit = null; }
            else if (P.edit) P.edit = d.entry;
            renderParams();
            renderTrialStrip();
          } else render();
          return;
        }
        if (d.kind === 'trial') { P.sel = d.idx; P.edit = null; }
        else if (P.edit) P.edit = d.entry;
        if (Math.round(d.lastRel) === Math.round(d.origRel)) { renderParams(); renderTrialStrip(); return; }
        await moveMiniEffect(d.kind, d.entry, d.lastRel);
      };
      miniEl.addEventListener('pointerup', (e) => { void finish(e, false); });
      miniEl.addEventListener('pointercancel', (e) => { void finish(e, true); });
    }

    return { bind, render, updatePlayhead };
  }

  MW.Features.Perf.createMiniTimeline = createMiniTimeline;
})();
