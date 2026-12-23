/* Layer: features/timeline
 * Responsibility: 时间轴选中片段定位与高亮（选中态/裁切选中态）、视口滚动稳定、选中片段帧区间解析。
 * Depends on: window.MW（MW.S、MW.getLine、MW.stmtOfLine、MW.selectLine）；由 timeline.js 注入 getSelectedClip /
 *            getLanesEl / getGutterEl / getScrollEl / contentWidth / xToFrame / clamp / isVideoLine / scrollToTime。
 * Exposes: MW.Features.Timeline.createSelection(ctx) -> { findSelectedClipEl, markSelected, markCutSelection,
 *          scrollToSelection, selectedTimeSpan }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createSelection(ctx) {
    const {
      getSelectedClip, getLanesEl, getGutterEl, getScrollEl,
      contentWidth, xToFrame, clamp, isVideoLine, scrollToTime,
    } = ctx;

    function findSelectedClipEl() {
      const selectedClip = getSelectedClip();
      const lanesEl = getLanesEl();
      if (!selectedClip || !lanesEl) return null;
      const line = Number(selectedClip.line), lane = selectedClip.lane || '';
      const clips = [...lanesEl.querySelectorAll('.clip[data-line]')].filter(el => Number(el.dataset.line) === line && !el.hidden && !el.closest('.tl-lane[hidden]'));
      if (!clips.length) return null;
      if (selectedClip.cue != null) {
        const cue = clips.find(el => el.dataset.cue === String(selectedClip.cue));
        if (cue) return cue;
      }
      if (lane) {
        const same = clips.find(el => (el.closest('.tl-lane')?.dataset.lane || '') === lane);
        if (same) return same;
      }
      return clips.find(el => (el.closest('.tl-lane')?.dataset.lane || '') === 'main') || clips[0];
    }

    function markSelected() {
      const selectedClip = getSelectedClip();
      const lanesEl = getLanesEl();
      const gutterEl = getGutterEl();
      const line = MW.S.selection.line;
      if (lanesEl) MW.$$('.clip', lanesEl).forEach((el) => el.classList.toggle('selected', Number(el.dataset.line) === line));
      const activeLanes = new Set();
      if (selectedClip && selectedClip.lane) activeLanes.add(selectedClip.lane);
      if (line > 0 && lanesEl) {
        lanesEl.querySelectorAll('.clip.selected').forEach((el) => {
          const lid = el.closest('.tl-lane')?.dataset.lane;
          if (lid) activeLanes.add(lid);
        });
      }
      if (lanesEl) lanesEl.querySelectorAll('.tl-lane').forEach((ln) => ln.classList.toggle('is-active-lane', activeLanes.has(ln.dataset.lane || '')));
      if (gutterEl) gutterEl.querySelectorAll('.lane-label').forEach((lb) => {
        const id = lb.dataset.laneId || (lb.dataset.group === 'root' ? 'main' : '');
        lb.classList.toggle('is-active-lane', !!id && activeLanes.has(id));
      });
    }

    function markCutSelection() {
      const lanesEl = getLanesEl();
      if (!lanesEl) return;
      const target = findSelectedClipEl();
      lanesEl.querySelectorAll('.clip.tl-cut-sel').forEach(el => { if (el !== target) el.classList.remove('tl-cut-sel'); });
      if (target) target.classList.add('tl-cut-sel');
    }

    /** 选中项定位：已经露出一部分就不动视口；完全在视窗外才滚到稳定位置。 */
    function scrollToSelection() {
      const scrollEl = getScrollEl();
      const lanesEl = getLanesEl();
      if (!scrollEl) return;
      const line = MW.S.selection.line;
      if (!line) return;
      let el = findSelectedClipEl();
      if (!el) {
        const clips = [...lanesEl.querySelectorAll('.clip[data-line]')].filter(c => Number(c.dataset.line) === line && !c.hidden && !c.hasAttribute('data-sequence'));
        el = clips.find(c => (c.closest('.tl-lane')?.dataset.lane || '') === 'main') || clips[0];
      }
      if (!el) return scrollToTime(true);
      const left = parseFloat(el.style.left) || 0, width = parseFloat(el.style.width) || 0, right = left + width;
      const view = scrollEl.clientWidth; if (!view) return;
      const min = scrollEl.scrollLeft, max = min + view;
      if (right > min + 2 && left < max - 2) return;
      const margin = Math.min(80, view * .08);
      let target = width <= view - 2 * margin ? left - Math.max(margin, (view - width) * .35) : left - margin;
      target = clamp(target, 0, Math.max(0, contentWidth() - view));
      if (Math.abs(target - scrollEl.scrollLeft) > 1) scrollEl.scrollLeft = target;
    }

    function selectedTimeSpan() {
      const selectedClip = getSelectedClip();
      if (!selectedClip) return null;
      const line = Number(selectedClip.line), tl = MW.S.tl;
      if (!line || !tl || line < 1 || line > MW.lines().length) return null;
      if (selectedClip.cue != null) {
        const c = (tl.cues || [])[Number(selectedClip.cue)];
        if (c && c.line === line) return { line, start: c.start, end: c.start + Math.max(1, c.frames || 1), kind: 'cue', cue: c };
      }
      const raw = MW.getLine(line);
      if (isVideoLine(raw)) {
        const c = (tl.cues || []).find(x => x.kind === 'video' && x.line === line);
        if (c) return { line, start: c.start, end: c.start + Math.max(1, c.frames || 1), kind: 'video', cue: c };
      }
      const st = MW.stmtOfLine(line);
      if (st && st.frames > 1) return { line, start: st.start, end: st.start + st.frames, kind: 'stmt', stmt: st };
      const el = findSelectedClipEl();
      if (el) {
        const left = parseFloat(el.style.left) || 0, width = parseFloat(el.style.width) || 0;
        if (width > 0) {
          const start = xToFrame(left); const end = Math.max(start + 1, xToFrame(left + width));
          return { line, start, end, kind: 'dom' };
        }
      }
      return null;
    }

    return { findSelectedClipEl, markSelected, markCutSelection, scrollToSelection, selectedTimeSpan };
  }

  MW.Features.Timeline.createSelection = createSelection;
})();
