/* Layer: features/timeline
 * Responsibility: 片段裁切/删除：行时间跨度、可裁切行、裁切规格、批量写回（含主线等待/非推进视频 <at> 补偿）、删除选中片段。
 * Depends on: window.MW（MW.S、MW.getLine、MW.lines、MW.stmtOfLine、MW.parseLine、MW.dialogParts、MW.getOv、MW.mutateScript、
 *            MW.selectLine、MW.toast 等）；由 timeline.js 注入 TrackState / isVideoLine / replaceVideoInParam /
 *            selectedTimeSpan / clamp / getSelectedClip / setSelectedClip / setTimelineActive。
 * Exposes: MW.Features.Timeline.createClipSplit(ctx) -> { lineTimeSpan, splittableLinesAt, splitSpecForLine,
 *          applySplitSpecs, splitSelectedClip, deleteSelectedClip }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createClipSplit(ctx) {
    const {
      TrackState, isVideoLine, replaceVideoInParam, selectedTimeSpan, clamp,
      getSelectedClip, setSelectedClip, setTimelineActive,
    } = ctx;

    function lineTimeSpan(line) {
      const tl = MW.S.tl;
      if (!tl || !line) return null;
      const raw = MW.getLine(line) || '';
      if (isVideoLine(raw)) {
        const cue = (tl.cues || []).find(x => x.kind === 'video' && x.line === line);
        if (cue) return { line, start: cue.start, end: cue.start + Math.max(1, cue.frames || 1), kind: 'video', cue };
      }
      const st = MW.stmtOfLine(line);
      if (st && st.frames > 0) return { line, start: st.start, end: st.start + st.frames, kind: 'stmt', stmt: st };
      const cue = (tl.cues || []).find(x => x.line === line && x.frames > 0);
      if (cue) return { line, start: cue.start, end: cue.start + Math.max(1, cue.frames || 1), kind: 'cue', cue };
      return null;
    }
    /** 找播放头正在穿过、且可裁切的片段行（主轴台词/等待/演出 + 视频/图层轨道片段）。 */
    function splittableLinesAt(cut) {
      const tl = MW.S.tl;
      const out = [], seen = new Set();
      if (!tl) return out;
      const add = (n) => { n = Number(n); if (n > 0 && !seen.has(n)) { seen.add(n); out.push(n); } };
      for (const c of tl.cues || []) {
        if (c.kind !== 'video' || !(cut > c.start && cut < c.start + Math.max(1, c.frames || 1))) continue;
        add(c.line);
      }
      for (const st of tl.stmts || []) {
        if (!st || !(st.frames > 0) || !(cut > st.start && cut < st.start + st.frames)) continue;
        const line = Number(st.line);
        if (!line || seen.has(line)) continue;
        const raw = (MW.getLine(line) || '').trim();
        if (!raw || raw.startsWith('#')) continue;
        add(line);
      }
      return out.sort((a, b) => a - b);
    }
    function splitSpecForLine(line, cut) {
      const raw = MW.getLine(line) || '';
      const text = raw.trim();
      if (!text || text.startsWith('#')) return null;
      const st = MW.stmtOfLine(line);
      if (st && TrackState.isLocked(st.track)) return { locked: true, line };
      const span = lineTimeSpan(line);
      if (!span || cut <= span.start || cut >= span.end) return null;
      const p = MW.parseLine(raw);
      if (p.type !== 'dialog' && !isVideoLine(raw) && !(st && st.frames > 0)) return null;
      const fps = (MW.S.tl && MW.S.tl.fps) || 30;
      const a = cut - span.start, b = span.end - cut, total = Math.max(1, a + b);
      let raw1 = raw, raw2 = raw;
      if (p.type === 'dialog') {
        const d = MW.dialogParts(raw);
        if (d) {
          const chars = Array.from(d.text);
          if (chars.length >= 2) {
            let idx = clamp(Math.round(chars.length * a / total), 1, chars.length - 1);
            for (let guard = 0; guard < chars.length; guard++) {
              const before = chars.slice(0, idx).join('');
              const open = Math.max(before.lastIndexOf('['), before.lastIndexOf('{'), before.lastIndexOf('<'));
              const close = Math.max(before.lastIndexOf(']'), before.lastIndexOf('}'), before.lastIndexOf('>'));
              if (open > close && idx < chars.length - 1) { idx++; continue; }
              break;
            }
            const part1 = chars.slice(0, idx).join(''), part2 = chars.slice(idx).join('');
            if (part1 && part2) { raw1 = d.prefix + part1 + d.suffix; raw2 = d.prefix + part2; }
          }
        }
      } else if (isVideoLine(raw)) {
        const cue = span.cue || (MW.S.tl.cues || []).find(x => x.kind === 'video' && x.line === line);
        const rate = clamp(Number(cue && cue.params && cue.params.rate) || 1, .25, 4);
        const curIn = Number(cue && cue.params && cue.params.in) || 0;
        raw2 = replaceVideoInParam(raw, curIn + (a / fps) * rate);
      }
      const ov0 = MW.clone ? MW.clone(MW.getOv(line)) : JSON.parse(JSON.stringify(MW.getOv(line) || {}));
      const ov1 = { ...ov0, duration: a };
      const ov2 = { ...ov0, duration: b };
      delete ov2.id;
      if (ov2.fade) { ov2.fade = { ...ov2.fade }; delete ov2.fade.id; }
      // 背景视频/画中画/固定时间演出不推进主线：第二段前补 <at> 让它从裁切点开始；
      // 主轴上真正的推进句（台词/等待等）直接按顺序接上，时长由覆盖层各管一段。
      const nonAdvancing = !!(st && st.advances === false);
      let atLine = '', insertCount = 1;
      if (nonAdvancing) {
        const block = st.block == null ? null : ((MW.S.tl && MW.S.tl.blocks) || [])[st.block];
        const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
        let anchorStart = block ? block.start : 0;
        if (!block) {
          for (let n = line - 1; n >= 1; n--) {
            const s = stmts[n - 1];
            if (s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
          }
        }
        const offset = Math.max(0, cut - anchorStart);
        atLine = '<at>:time=(' + offset + ',' + offset + ')';
        insertCount = 2;
      }
      return { line, raw1, raw2, atLine, insertCount, ov1, ov2, span };
    }
    async function applySplitSpecs(specs, cut) {
      const changes = specs.filter((s) => s && s.raw2).sort((x, y) => x.line - y.line);
      if (!changes.length) return 0;
      const shiftBefore = (n) => changes.reduce((sum, c) => sum + (c.line < n ? c.insertCount : 0), 0);
      for (const c of changes) {
        c.finalFirst = c.line + shiftBefore(c.line);
        c.finalSecond = c.finalFirst + (c.atLine ? 2 : 1);
      }
      const selectedClip = getSelectedClip();
      const selLine = selectedClip ? Number(selectedClip.line) : 0;
      const selectChange = changes.find((c) => c.line === selLine) || changes[0];
      const oldLane = (selectedClip && Number(selectedClip.line) === selectChange.line ? selectedClip.lane : '') || '';
      // 多轨同时裁切时从后往前插，避免前面的插入移动后面的行号；覆盖层行号用 relocate 统一迁移。
      await MW.mutateScript((arr) => {
        for (let i = changes.length - 1; i >= 0; i--) {
          const c = changes[i];
          arr[c.line - 1] = c.raw1;
          if (c.atLine) arr.splice(c.line, 0, c.atLine, c.raw2);
          else arr.splice(c.line, 0, c.raw2);
        }
      }, '裁切片段', {
        select: selectChange.finalFirst,
        relocate: (n) => n + shiftBefore(n),
        afterApply: () => {
          const doc = MW.S.doc; if (!doc) return;
          const ovs = (doc.overrides = doc.overrides || { lines: {} });
          ovs.lines = ovs.lines || {};
          for (const c of changes) {
            ovs.lines[String(c.finalFirst)] = c.ov1;
            ovs.lines[String(c.finalSecond)] = c.ov2;
          }
          MW.S.ui.dirty = true;
          MW.emit('overrides', {});
        },
      });
      setSelectedClip({ line: selectChange.finalFirst, lane: oldLane, cue: null });
      setTimelineActive(true);
      MW.selectLine(selectChange.finalFirst, { seek: false });
      const fps = (MW.S.tl && MW.S.tl.fps) || 30;
      MW.toast(changes.length === 1 ? `已在 ${(cut / fps).toFixed(2)} 秒处裁切片段` : `已在 ${(cut / fps).toFixed(2)} 秒处裁切 ${changes.length} 个片段`, 'ok');
      return changes.length;
    }
    async function splitSelectedClip() {
      const selectedClip = getSelectedClip();
      if (!selectedClip) return MW.toast('请先在时间轴选中一个片段', 'warn');
      const line = Number(selectedClip.line), span = selectedTimeSpan();
      if (!span) return MW.toast('当前片段没有可裁切的时长', 'warn');
      const cut = Math.round(MW.S.time);
      if (cut <= span.start || cut >= span.end) return MW.toast('请先把播放头放到选中片段中间', 'warn');
      const spec = splitSpecForLine(line, cut);
      if (!spec) return MW.toast('该片段没有可裁切的时长', 'warn');
      if (spec.locked) return MW.toast('轨道已锁定，无法裁切', 'warn');
      await applySplitSpecs([spec], cut);
    }
    function deleteSelectedClip() {
      const selectedClip = getSelectedClip();
      if (!selectedClip) return MW.toast('请先在时间轴选中一个片段', 'warn');
      const line = Number(selectedClip.line);
      if (!line || line < 1 || line > MW.lines().length) return MW.toast('这个片段没有可删除的剧本行', 'warn');
      const st = MW.stmtOfLine(line);
      if (st && TrackState.isLocked(st.track)) return MW.toast('轨道已锁定，无法删除片段', 'warn');
      const raw = MW.getLine(line).trim();
      if (!raw || raw.startsWith('#')) return MW.toast('请先选中一个可删除的片段', 'warn');
      setSelectedClip(null);
      setTimelineActive(false);
      MW.deleteLine(line);
      MW.toast('已删除选中片段 · Ctrl+Z 可撤销', 'ok');
    }

    return { lineTimeSpan, splittableLinesAt, splitSpecForLine, applySplitSpecs, splitSelectedClip, deleteSelectedClip };
  }

  MW.Features.Timeline.createClipSplit = createClipSplit;
})();
