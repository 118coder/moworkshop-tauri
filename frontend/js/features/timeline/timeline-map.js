/* Layer: features/timeline
 * Responsibility: 全片导航条（章节跳转、标记跳转、框选缩放视野、返回上一视野）与视口高亮同步。
 * Depends on: window.MW（MW.S、MW.$、MW.selectLine）；由 timeline.js 注入 $ / clamp / fmtTime / totalFrames /
 *            frameToX / locate / fit / setZoom / getZoom / getScrollEl / refreshTicks / jumpToMarker / updateMarkerSelect。
 * Exposes: MW.Features.Timeline.createTimelineMap(ctx) -> { showViewport, updateMap, bindMap }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createTimelineMap(ctx) {
    const {
      $, clamp, fmtTime, totalFrames, frameToX, locate, fit, setZoom, getZoom,
      getScrollEl, refreshTicks, jumpToMarker, updateMarkerSelect,
    } = ctx;

    let mapTimeline, mapRange, previousView;

    // 导航条始终代表整集。框选只改视野，不移动播放头、不改剧本或撤销记录。
    function showViewport(snapshot) {
      const viewport = $('#tlViewport');
      const scrollEl = getScrollEl();
      if (!viewport || !scrollEl) return;
      const duration = Math.max(1, totalFrames()), width = Math.max(1, frameToX(duration));
      const left = snapshot?.left ?? scrollEl.scrollLeft;
      const lo = mapRange ? Math.min(mapRange.from, mapRange.to) : left / width;
      const hi = mapRange ? Math.max(mapRange.from, mapRange.to) : (left + (snapshot?.width ?? scrollEl.clientWidth)) / width;
      viewport.style.left = clamp(lo, 0, 1) * 100 + '%';
      viewport.style.width = Math.max(0, Math.min(1, hi) - Math.max(0, lo)) * 100 + '%';
      viewport.classList.toggle('choosing', !!mapRange);
    }
    function updateMap(tl, snapshot) {
      if (mapTimeline !== tl) {
        mapTimeline = tl; mapRange = previousView = null;
        $('#tlBack').disabled = true;
        const pick = $('#tlChapters');
        pick.replaceChildren(new Option('全片导航', ''));
        (tl?.chapters || []).forEach((c, i) => pick.add(new Option(`${i + 1} · ${c.title || '未命名'}　#${c.line}　${fmtTime(c.start, tl.fps)}`, String(i))));
        pick.disabled = !tl?.chapters?.length;
      }
      updateMarkerSelect(tl);
      showViewport(snapshot);
    }
    function bindMap() {
      const input = $('#tlOverview'), pick = $('#tlChapters'), back = $('#tlBack');
      const fraction = e => { const r = input.getBoundingClientRect(); return clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1); };
      pick.onchange = () => {
        if (pick.value === '') return;
        const chapter = MW.S.tl?.chapters?.[Number(pick.value)]; pick.value = '';
        if (chapter) { locate(chapter.start); MW.selectLine(chapter.line, { seek: false }); }
      };
      const markPick = $('#tlMarkList');
      if (markPick) markPick.onchange = () => {
        const id = markPick.value;
        if (!id) return;
        markPick.value = '';
        jumpToMarker(id);
      };
      input.oninput = e => { if (!mapRange) locate(+e.target.value); };
      input.ondblclick = fit;
      input.addEventListener('pointerdown', e => {
        if (!e.shiftKey || e.button !== 0 || !totalFrames() || mapRange) return;
        e.preventDefault(); input.setPointerCapture(e.pointerId);
        const from = fraction(e); mapRange = { from, to: from, id: e.pointerId }; showViewport();
      });
      input.addEventListener('pointermove', e => {
        if (mapRange?.id !== e.pointerId) return;
        mapRange.to = fraction(e); showViewport();
      });
      input.addEventListener('pointerup', e => {
        if (mapRange?.id !== e.pointerId) return;
        const from = mapRange.from, to = fraction(e); mapRange = null;
        if (Math.abs(to - from) * input.clientWidth < 4) { showViewport(); return; }
        const scrollEl = getScrollEl();
        previousView = { zoom: getZoom(), left: scrollEl.scrollLeft }; back.disabled = false;
        const duration = totalFrames() / MW.S.tl.fps;
        setZoom(scrollEl.clientWidth / (duration * Math.abs(to - from)));
        scrollEl.scrollLeft = duration * getZoom() * Math.min(from, to); refreshTicks?.(); showViewport();
      });
      function cancel() { mapRange = null; showViewport(); }
      input.addEventListener('pointercancel', cancel);
      input.addEventListener('lostpointercapture', cancel);
      window.addEventListener('keydown', e => { if (mapRange && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancel(); } }, true);
      back.onclick = () => {
        if (!previousView) return;
        const saved = previousView; previousView = null; back.disabled = true;
        setZoom(saved.zoom); getScrollEl().scrollLeft = saved.left; refreshTicks?.(); showViewport();
      };
    }

    function markTimeline(tl) { mapTimeline = tl; }

    return { showViewport, updateMap, bindMap, markTimeline };
  }

  MW.Features.Timeline.createTimelineMap = createTimelineMap;
})();
