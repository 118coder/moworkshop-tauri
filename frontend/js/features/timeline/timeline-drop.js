/* Layer: features/timeline
 * Responsibility: 素材箱拖入时间轴：落点提示线、插入点/偏移计算、插入剧本行事务、视频/普通素材/音效落位（自定义轨道回调注入）。
 * Depends on: window.MW（MW.LibraryDrop、MW.lines、MW.mutateScript、MW.S、MW.api、MW.seekFrame、MW.replaceLine 等）；
 *            由 timeline.js 注入 DOM getter / frameToX / clamp / fmtTime / expandedNodes / render / TrackState /
 *            dropOnCustomTrack / dialogSegmentAtFrame / videoAssetPrefs。
 * Exposes: MW.Features.Timeline.createTimelineDrop(ctx) -> { clearDropHint, showDropHint, inferDropGroup, insertionPoint,
 *          startOffsetAt, insertDroppedScript, dropLibraryAsset }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createTimelineDrop(ctx) {
    const {
      getDropHintEl, getContentEl, getLanesEl, frameToX, clamp, fmtTime, expandedNodes, render,
      TrackState, dropOnCustomTrack, dialogSegmentAtFrame, videoAssetPrefs,
    } = ctx;

    /* ---------------- 素材箱拖入时间轴 ---------------- */
    function clearDropHint() {
      const dropHintEl = getDropHintEl();
      const lanesEl = getLanesEl();
      if (dropHintEl) dropHintEl.hidden = true;
      if (lanesEl) lanesEl.querySelectorAll('.tl-lane.tl-drop-target').forEach((el) => el.classList.remove('tl-drop-target'));
    }
    function showDropHint(frame, laneId) {
      const dropHintEl = getDropHintEl();
      const contentEl = getContentEl();
      const lanesEl = getLanesEl();
      if (!dropHintEl || !contentEl) return;
      dropHintEl.hidden = false;
      dropHintEl.style.left = frameToX(Math.max(0, frame)) + 'px';
      if (!lanesEl) return;
      lanesEl.querySelectorAll('.tl-lane.tl-drop-target').forEach((el) => el.classList.remove('tl-drop-target'));
      const lane = laneId ? [...lanesEl.querySelectorAll('.tl-lane[data-lane]')].find((el) => el.dataset.lane === laneId) : null;
      if (lane) lane.classList.add('tl-drop-target');
    }
    function inferDropGroup(kind) {
      if (kind === 'bg') return 'normal-sprite';
      if (kind === 'cast') return 'persistent-sprite';
      if (kind === 'bubble') return 'bubble';
      if (kind === 'bgm') return 'music';
      if (kind === 'sfx') return 'sfx';
      if (kind === 'video') return 'special';
      return 'normal-sprite';
    }
    function insertionPoint(frame) {
      const lines = MW.lines();
      const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
      let beforeLine = lines.length + 1;
      for (const st of stmts) {
        if (st.frames > 0 && st.start >= frame && st.line >= 1 && st.line <= lines.length) { beforeLine = st.line; break; }
      }
      if (beforeLine > lines.length) {
        let end = lines.length;
        while (end > 0 && /^\s*(?:#.*)?$/.test(lines[end - 1] || '')) end--;
        beforeLine = end + 1;
      }
      while (beforeLine > 1 && /^\s*<at>:/i.test(lines[beforeLine - 2] || '')) beforeLine--;
      return { beforeLine, idx: beforeLine - 1, lines, stmts };
    }
    function startOffsetAt(beforeLine, frame, stmts) {
      const list = stmts || (MW.S.tl && MW.S.tl.stmts) || [];
      const target = list.find((st) => st.line >= beforeLine);
      const block = target && target.block != null ? (MW.S.tl.blocks || [])[target.block] : null;
      let anchorStart = block ? block.start : 0;
      if (!block) {
        for (let n = beforeLine - 1; n >= 1; n--) {
          const st = list[n - 1];
          if (st && st.block == null && st.advances && st.frames > 0) { anchorStart = st.start; break; }
        }
      }
      const want = Math.max(anchorStart, Math.round(frame));
      return { anchorStart, offset: Math.max(0, want - anchorStart), want };
    }
    async function insertDroppedScript(linesToInsert, beforeLine, opts = {}) {
      const added = linesToInsert.length;
      const targetLine = beforeLine + (opts.contentOffset != null ? opts.contentOffset : added - 1);
      await MW.mutateScript((arr) => { arr.splice(beforeLine - 1, 0, ...linesToInsert); }, opts.label || '拖入素材', {
        select: targetLine,
        relocate: (n) => (n >= beforeLine ? n + added : n),
        afterApply: () => {
          const doc = MW.S.doc; if (!doc) return;
          const ovs = (doc.overrides = doc.overrides || { lines: {} });
          ovs.lines = ovs.lines || {};
          const prev = ovs.lines[String(targetLine)] || {};
          if (opts.duration) ovs.lines[String(targetLine)] = { ...prev, duration: opts.duration };
          MW.S.ui.dirty = true;
          if (opts.duration) MW.emit('overrides', { line: targetLine });
          if (opts.expand) { expandedNodes.set('root', true); expandedNodes.set(opts.expand, true); }
        },
      });
      MW.selectLine(targetLine, { seek: false });
      render();
      return targetLine;
    }

    async function dropLibraryAsset(pick, frame, laneHint) {
      const LD = MW.LibraryDrop;
      if (!LD || !pick) return false;
      const fps = (MW.S.tl && MW.S.tl.fps) || 30;
      const targetLane = laneHint && laneHint !== 'main' ? laneHint : '';
      const cm = /^trk:(\d+)$/.exec(targetLane);
      if (cm) {
        const ct = TrackState.get(Number(cm[1]));
        if (ct.custom) return dropOnCustomTrack(pick, frame, Number(cm[1]));
      }
      const res = LD.lineForPick(pick, { fps, startFrame: frame, lane: targetLane || null });
      if (!res) return false;
      const { beforeLine, stmts } = insertionPoint(frame);
      if (res.requiresVideoDialog) {
        const off = startOffsetAt(beforeLine, frame, stmts).offset;
        try {
          const asset = videoAssetPrefs(res.video.path, res.video.name);
          const params = { src: res.video.path, in: '0', rate: '1', dur: String(res.durationFrames), loop: asset.loop, volume: asset.volume };
          if (asset.mute) params.mute = '1';
          Object.assign(params, asset.keyParams || {});
          if (off) params.at = String(off);
          const made = await MW.api.perfRender('video.bg', params);
          if (!made || !made.line) throw new Error('没有生成视频行');
          await insertDroppedScript([made.line], beforeLine, { label: '拖入视频', duration: res.durationFrames, expand: 'special' });
          MW.toast(`已拖入视频 · ${(res.durationFrames / fps).toFixed(1)} 秒`, 'ok');
          return true;
        } catch (e) {
          MW.toast(e.message || '拖入视频失败', 'warn');
          return false;
        }
      }
      if (res.requiresSfxTarget) {
        const lines = MW.lines();
        const dialogStmts = stmts.filter((st) => st.frames > 0 && MW.parseLine(lines[st.line - 1] || '').type === 'dialog');
        if (!dialogStmts.length) { MW.toast('时间轴里还没有台词行，音效要先挂到台词上', 'warn'); return false; }
        // 落在哪一句台词上就挂到哪一句，并按落点相对句首的帧数写延迟；落点不在台词内时退到最近句并夹到句内。
        const seg = dialogSegmentAtFrame(frame);
        let targetLine = 0, base = 0, span = 1;
        if (seg && Number.isFinite(Number(seg.line))) {
          targetLine = Number(seg.line);
          base = Number(seg.stmtStart ?? seg.start) || 0;
          span = Math.max(1, Number(seg.frames) || 1);
        } else {
          const target = dialogStmts.find((st) => st.start >= frame) || dialogStmts[dialogStmts.length - 1];
          targetLine = target.line; base = target.start; span = Math.max(1, target.frames || 1);
        }
        const st = MW.stmtOfLine(targetLine);
        if (st) { base = st.start; span = Math.max(1, st.frames || span); }
        const delay = clamp(Math.round(frame - base), 0, Math.max(0, span - 1));
        const placed = base + delay;
        const raw = lines[targetLine - 1] || '';
        const next = LD.appendSfxToLine(raw, res.sfx.name, delay);
        if (!next) { MW.toast('无法把音效挂到这一行', 'warn'); return false; }
        if (next === raw) { MW.toast('这一行同一位置已经有这个音效', 'ok', 1500); return true; }
        await MW.replaceLine(targetLine, next, '拖入音效');
        expandedNodes.set('root', true); expandedNodes.set('sfx', true);
        MW.seekFrame(frame, { select: false });
        MW.toast(`已把音效放在 ${fmtTime(placed, fps)}${delay > 0 ? `（第 ${targetLine} 句 +${delay} 帧）` : `（第 ${targetLine} 句）`}`, 'ok');
        return true;
      }
      if (!res.text) return false;
      const off = startOffsetAt(beforeLine, frame, stmts).offset;
      const hold = Math.max(1, Math.round(res.durationFrames || LD.defaultDurationFrames(fps)));
      // 始终写 time=(偏移,结束)，即使偏移为 0 也固定起点，避免被内核当成主时间线推进而拱动后面的台词。
      const atLine = `<at>:time=(${off},${off + hold})`;
      const expand = inferDropGroup(res.kind);
      await insertDroppedScript([atLine, res.text], beforeLine, { label: '拖入' + LD.assetLabel(pick), duration: hold, expand });
      MW.seekFrame(frame, { select: false });
      MW.toast(`已拖入${LD.assetLabel(pick)} · ${(hold / fps).toFixed(1)} 秒片段`, 'ok');
      return true;
    }

    return {
      clearDropHint, showDropHint, inferDropGroup, insertionPoint,
      startOffsetAt, insertDroppedScript, dropLibraryAsset,
    };
  }

  MW.Features.Timeline.createTimelineDrop = createTimelineDrop;
})();
