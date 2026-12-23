/* Layer: features/timeline
 * Responsibility: 片段复制/粘贴/Alt 拖拽复制：剪贴板结构、保留覆盖层与排程副本生成、粘贴到播放头。
 * Depends on: window.MW（MW.S、MW.lines、MW.getLine、MW.stmtOfLine、MW.getOv、MW.clone、MW.copyScriptLine、
 *            MW.cloneLineOverrideTo、MW.mutateScript、MW.selectLine、MW.seekFrame、MW.toast、MW.ShowSyntax）；
 *            由 timeline.js 注入 TrackState / showAction / showTime / setShowTime / atBefore / atTokens / atTime /
 *            lineTimeSpan / selectedTimeSpan / getSelectedClip / setSelectedClip / setTimelineActive / getClipboard /
 *            setClipboard / render。
 * Exposes: MW.Features.Timeline.createClipClipboard(ctx) -> { duplicateClipLineAt, copySelectedClip, pasteTimelineClip }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createClipClipboard(ctx) {
    const {
      TrackState, showAction, showTime, setShowTime, atBefore, atTokens, atTime,
      lineTimeSpan, selectedTimeSpan, getSelectedClip, setSelectedClip,
      setTimelineActive, getClipboard, setClipboard, render,
    } = ctx;

    /** PR 的 Alt 拖拽复制：保留原片段不动，在目标时间/轨道生成一份新片段（带独立覆盖层和排程）。 */
    async function duplicateClipLineAt(line, opts = {}) {
      const st = MW.stmtOfLine(line);
      if (!st) throw new Error('找不到源片段');
      const raw = MW.getLine(line) || '';
      if (!raw.trim() || raw.trim().startsWith('#')) throw new Error('该片段不支持复制');
      if (TrackState.isLocked(st.track)) throw new Error('源轨道已锁定，无法复制');
      const wantTrack = opts.track != null ? Number(opts.track) : st.track;
      if (TrackState.isLocked(wantTrack)) throw new Error('目标轨道已锁定，无法复制');
      const tl = MW.S.tl, all = MW.lines();
      const info = showAction(raw), def = info ? MW.ShowSyntax?.find(info.id) : null;
      const timedShow = !!(info && def && def.timing === 'timed');
      const cur = timedShow ? showTime(raw) : null;
      const delta = Math.round(Number(opts.delta) || 0);
      const block = st.block == null ? null : ((tl.blocks || [])[st.block]);
      let anchorStart = block ? block.start : 0;
      if (!block) {
        const stmts = tl.stmts || [];
        for (let n = line - 1; n >= 1; n--) {
          const s = stmts[n - 1];
          if (s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
        }
      }
      const wantStart = Math.max(anchorStart, Math.round(st.start + delta));
      // 副本插在源行后面：源行若本身推进主线，副本的 <at> 基准就是源行起点；否则沿用源行的基准。
      const copyAnchor = block ? block.start : (st.advances && st.frames > 0 ? st.start : anchorStart);
      const offset = Math.max(0, wantStart - copyAnchor);
      const ovSrc = MW.clone ? MW.clone(MW.getOv(line)) : JSON.parse(JSON.stringify(MW.getOv(line) || {}));
      const dur = Math.max(1, timedShow ? (cur ? cur.dur : (st.frames || 1)) : (Number(ovSrc.duration) || st.frames || Math.max(1, st.end - st.start)));
      let copyRaw = MW.copyScriptLine(raw);
      if (timedShow && cur) copyRaw = setShowTime(copyRaw, offset, dur);
      const at = atBefore(all, line), tokens = at ? atTokens(at.body) : [];
      let nextAt = atTime(tokens, offset, dur);
      // 片段副本固定落在目标轨道（含明确 track=0，避免被自动分到并行轨）。
      nextAt = nextAt.filter((tok) => {
        const eq = MW.ShowSyntax?.splitEq(tok); const key = eq ? eq[0].trim() : '';
        return key !== 'track' && key !== '轨道';
      });
      nextAt.push('track=' + (wantTrack || 0));
      const atLine = '<at>:' + nextAt.join(',');
      const newLineNo = line + 2;
      await MW.mutateScript((arr) => {
        arr.splice(line, 0, atLine, copyRaw);
      }, '复制片段', {
        select: newLineNo,
        relocate: (n) => n > line ? n + 2 : n,
        afterApply: () => {
          if (ovSrc.fade) ovSrc.fade = { ...ovSrc.fade };
          delete ovSrc.id;
          if (ovSrc.fade) delete ovSrc.fade.id;
          MW.cloneLineOverrideTo(newLineNo, ovSrc);
          const selectedClip = getSelectedClip();
          setSelectedClip({ line: newLineNo, lane: opts.lane || (selectedClip && selectedClip.lane) || '', cue: null });
          setTimelineActive(true);
        },
      });
      MW.selectLine(newLineNo, { seek: false });
      render();
      return newLineNo;
    }
    function copySelectedClip() {
      const selectedClip = getSelectedClip();
      if (!selectedClip) return MW.toast('请先在时间轴选中一个片段', 'warn');
      const line = Number(selectedClip.line);
      const raw = MW.getLine(line) || '';
      if (!raw.trim() || raw.trim().startsWith('#')) return MW.toast('该片段不支持复制', 'warn');
      const span = lineTimeSpan(line) || selectedTimeSpan();
      const ov = MW.clone ? MW.clone(MW.getOv(line)) : JSON.parse(JSON.stringify(MW.getOv(line) || {}));
      setClipboard({
        raw, ov,
        frames: span ? Math.max(1, span.end - span.start) : 30,
        track: span && span.stmt ? (span.stmt.track || 0) : (span && span.cue ? (span.cue.track || 0) : 0),
        lane: selectedClip.lane || '',
      });
      MW.toast('已复制片段 · Ctrl+V 粘贴到播放头', 'ok', 1600);
    }
    async function pasteTimelineClip() {
      const clipClipboard = getClipboard();
      if (!clipClipboard) return MW.toast('时间轴剪贴板是空的，先选中片段按 Ctrl+C', 'warn');
      const tl = MW.S.tl;
      if (!tl) return MW.toast('时间轴还没准备好', 'warn');
      const target = Math.max(0, Math.round(MW.S.time));
      const wantTrack = Number(clipClipboard.track) || 0;
      if (TrackState.isLocked(wantTrack)) return MW.toast('目标轨道已锁定，无法粘贴', 'warn');
      const data = clipClipboard;
      const stmts = tl.stmts || [];
      const main = stmts.filter((s) => s.block == null && s.advances && s.frames > 0 && s.start <= target).at(-1);
      const block = (tl.blocks || []).find((b) => !b.background && b.start <= target && target < b.end);
      let insertAt, anchor;
      if (block) { insertAt = block.firstLine; anchor = block.start; }
      else if (main) { insertAt = main.line; anchor = main.start; }
      else { insertAt = 0; anchor = 0; }
      const offset = Math.max(0, target - anchor);
      const info = showAction(data.raw), def = info ? MW.ShowSyntax?.find(info.id) : null;
      const timedShow = !!(info && def && def.timing === 'timed');
      const cur = timedShow ? showTime(data.raw) : null;
      const dur = Math.max(1, Number(data.ov?.duration) || (timedShow ? (cur ? cur.dur : 1) : (data.frames || 1)));
      let copyRaw = MW.copyScriptLine(data.raw);
      if (timedShow && cur) copyRaw = setShowTime(copyRaw, offset, dur);
      const atLine = '<at>:time=(' + offset + ',' + (offset + dur) + '),track=' + (wantTrack || 0);
      const newLineNo = insertAt + 2;
      await MW.mutateScript((arr) => {
        arr.splice(insertAt, 0, atLine, copyRaw);
      }, '粘贴片段', {
        select: newLineNo,
        relocate: (n) => n > insertAt ? n + 2 : n,
        afterApply: () => {
          const ov = MW.clone ? MW.clone(data.ov) : JSON.parse(JSON.stringify(data.ov || {}));
          if (ov.fade) ov.fade = { ...ov.fade };
          delete ov.id;
          if (ov.fade) delete ov.fade.id;
          MW.cloneLineOverrideTo(newLineNo, ov);
          setSelectedClip({ line: newLineNo, lane: data.lane || '', cue: null });
          setTimelineActive(true);
        },
      });
      MW.selectLine(newLineNo, { seek: false });
      render();
      MW.toast('已粘贴片段到播放头', 'ok', 1600);
      return newLineNo;
    }

    return { duplicateClipLineAt, copySelectedClip, pasteTimelineClip };
  }

  MW.Features.Timeline.createClipClipboard = createClipClipboard;
})();
