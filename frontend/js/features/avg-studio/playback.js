/* Layer: feature (avg-studio)
 * Responsibility: AVG 试播范围计算（当前页签 / 选中卡片 / 选中起点）、当前卡片是否在页签内、试播开关判定。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.blockOf / ctx.fragmentOf / ctx.chapterOf / ctx.startPreviewPlayback。
 * Exposes: MW.Features.AvgStudio.createPlayback(ctx) -> { activeBlockTab, blockInActiveTab, activeSegmentRange,
 *          selectedSegmentRange, selectionStartRange, previewIsOn, togglePreviewPlayback }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createPlayback(ctx) {
    const { S, A, blockOf, fragmentOf, chapterOf } = ctx;

    function activeBlockTab() {
      const tab = A.openTabs.find((t) => t.id === A.activeTabId);
      if (tab) return tab;
      if (A.fragmentId) return { kind: 'fragment', id: A.fragmentId };
      if (A.chapterId) return { kind: 'chapter', id: A.chapterId };
      return null;
    }

    function blockInActiveTab(b) {
      if (!b) return false;
      const tab = activeBlockTab();
      if (tab?.kind === 'fragment') return b.fragmentId === tab.id;
      if (tab?.kind === 'chapter') return b.chapterId === tab.id;
      return !A.fragmentId || b.fragmentId === A.fragmentId;
    }

    function activeSegmentRange() {
      let fromLine = 1, toLine = Math.max(1, (S.doc?.rgl || '').split('\n').length);
      const tab = activeBlockTab();
      if (tab?.kind === 'fragment') {
        const f = fragmentOf(tab.id);
        if (f) { fromLine = f.start; toLine = f.end; }
      } else if (tab?.kind === 'chapter') {
        const ch = chapterOf(tab.id);
        if (ch) { fromLine = ch.start; toLine = ch.end; }
      }
      const segs = (S.tl?.segments || []).filter((s) => s.frames > 0 && s.line >= fromLine && s.line <= toLine);
      if (!segs.length) return null;
      return { from: Math.min(...segs.map((s) => s.start)), to: Math.max(...segs.map((s) => s.end)), fromLine, toLine };
    }

    /** 多选卡片的连续播放范围：从第一张选中卡到最后一帧选中卡；用于“仅播放所选”。 */
    function selectedSegmentRange() {
      const sel = A.selected.map(blockOf).filter(Boolean);
      if (!sel.length) return null;
      const lines = sel.map((b) => b.line).sort((a, b) => a - b);
      const fromLine = lines[0], toLine = lines[lines.length - 1];
      const segs = (S.tl?.segments || []).filter((s) => s.frames > 0 && s.line >= fromLine && s.line <= toLine);
      if (!segs.length) return null;
      return { from: Math.min(...segs.map((s) => s.start)), to: Math.max(...segs.map((s) => s.end)), fromLine, toLine };
    }

    /** 有选中卡片时，试播从选中的第一张卡开始，仍播到当前本段结尾。 */
    function selectionStartRange(base) {
      if (!base) return null;
      const sel = A.selected.map(blockOf).filter(Boolean);
      if (!sel.length) return base;
      const line = Math.min(...sel.map((b) => b.line));
      if (line < base.fromLine || line > base.toLine) return base;
      const segs = (S.tl?.segments || []).filter((s) => s.frames > 0 && s.line >= line && s.line <= base.toLine);
      if (!segs.length) return base;
      return { ...base, from: Math.min(...segs.map((s) => s.start)) };
    }

    function previewIsOn() { return !!(S.mode === 'avg' && S.playing && A.preview.playing && !A.debug && !A.perfFullscreen); }

    function togglePreviewPlayback() {
      if (S.playing && previewIsOn()) { ctx.MW.pause(); return; }
      if (S.playing && S.mode === 'avg' && !A.debug && !A.perfFullscreen) { ctx.MW.pause(); return; }
      ctx.startPreviewPlayback();
    }

    return {
      activeBlockTab, blockInActiveTab, activeSegmentRange,
      selectedSegmentRange, selectionStartRange, previewIsOn, togglePreviewPlayback,
    };
  }

  MW.Features.AvgStudio.createPlayback = createPlayback;
})();
