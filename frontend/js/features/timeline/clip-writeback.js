/* Layer: features/timeline
 * Responsibility: 片段时长/轨道/起点写回剧本：<at> 排程参数、演出 time=(start,end)、覆盖层 duration、左裁 <wait> 补偿。
 * Depends on: window.MW（MW.S、MW.lines、MW.mutateScript、MW.selectLine、MW.seekFrame、MW.ShowSyntax、MW.toast）；
 *            由 timeline.js 注入 TrackState / TRACK_LIMIT / clamp / showAction / showTime / setShowTime /
 *            atBefore / atTokens / atTrack / atDuration / atTime / getSelectedClip / setSelectedClip / render。
 * Exposes: MW.Features.Timeline.createClipWriteback(ctx) -> { timing, setLineTrack, trimLine, trimClipLeft, moveLineStart }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createClipWriteback(ctx) {
    const {
      TrackState, TRACK_LIMIT, clamp, showAction, showTime, setShowTime,
      atBefore, atTokens, atTrack, atDuration, atTime,
      getSelectedClip, setSelectedClip, render,
    } = ctx;

    /* ---------------- 轨道 / 开始时间：都写回剧本 ---------------- */
    /** 把一行演出指令换到某条轨道（0 = 主线）。空轨拖上去就等于新建一条轨道。 */
    // 时间轴与文本共用一条 <at>，保留同一行的其它排程参数。
    async function timing(line, key, value, label) {
      const st = MW.stmtOfLine(line); if (!st || TrackState.isLocked(st.track)) return;
      const a = MW.lines(), at = atBefore(a, line), tokens = at ? atTokens(at.body) : [];
      const info = key === 'hold' ? showAction(a[line - 1]) : null;
      const def = info ? MW.ShowSyntax?.find(info.id) : null;
      const timed = !!(info && def && def.timing === 'timed');
      let nextAt = null, changed = null;
      if (key === 'track') nextAt = atTrack(tokens, value);
      else if (key === 'hold') {
        const frames = clamp(Math.round(Number(value)), 1, 2160000);
        if (timed) {
          const cur = showTime(a[line - 1]) || { start: 0, dur: frames };
          changed = setShowTime(a[line - 1], cur.start, frames);
          const hasHold = tokens.some(tok => { const eq = MW.ShowSyntax?.splitEq(tok); const k = eq ? eq[0].trim() : ''; return k === 'time' || k === '时间' || k === 'duration' || k === '时长'; });
          if (hasHold) nextAt = atDuration(tokens, frames);
        } else nextAt = atDuration(tokens, frames);
      }
      let index = line, delta = 0, removedLine = 0;
      const atIdx = at ? at.idx : line - 1, atLineNo = atIdx + 1;
      await MW.mutateScript(arr => {
        if (changed != null) arr[line - 1] = changed;
        if (nextAt) {
          if (nextAt.length) {
            const text = '<at>:' + nextAt.join(',');
            if (at) arr[atIdx] = text;
            else { arr.splice(atIdx, 0, text); delta = 1; index++; }
          } else if (at) {
            arr.splice(atIdx, 1); delta = -1; removedLine = atLineNo; index--;
          }
        }
        MW.S.selection.line = index;
      }, label, {
        relocate: n => {
          if (delta === 1) return n >= atLineNo ? n + 1 : n;
          if (delta === -1) return n === removedLine ? 0 : n > removedLine ? n - 1 : n;
          return n;
        },
        afterApply: key === 'hold' ? () => {
          const doc = MW.S.doc; if (!doc) return;
          const ovs = doc.overrides = doc.overrides || { lines: {} };
          ovs.lines = ovs.lines || {};
          const dur = clamp(Math.round(Number(value)), 1, 2160000);
          const prevOv = ovs.lines[String(index)] || {};
          ovs.lines[String(index)] = { ...prevOv, duration: dur };
          MW.S.ui.dirty = true;
          MW.emit('overrides', { line: index });
        } : undefined,
      });
      MW.selectLine(index, { seek: false });
    }
    function setLineTrack(line, track) {
      if (track > TRACK_LIMIT || TrackState.isLocked(track)) return MW.toast('目标轨道无法编辑', 'warn');
      return timing(line, 'track', track || null, '修改轨道');
    }
    function trimLine(line, frames) { return timing(line, 'hold', clamp(Math.round(frames), 1, 2160000), '裁剪片段'); }

    /** 左边缘裁剪：非前进/视频/分轨可直接写 <at> 偏移；主线前进句用等待补偿保持其它片段起点不变。 */
    async function trimClipLeft(line, startFrame, frames) {
      const st = MW.stmtOfLine(line);
      if (!st || TrackState.isLocked(st.track)) return;
      const wantStart = Math.max(0, Math.round(startFrame));
      const wantFrames = clamp(Math.round(frames), 1, 2160000);
      const raw0 = MW.getLine(line) || '';
      const all = MW.lines();
      const info = showAction(raw0), def = info ? MW.ShowSyntax?.find(info.id) : null;
      const timedShow = !!(info && def && def.timing === 'timed');
      const mainAdv = !timedShow && st.advances && st.block == null && (st.track === 0 || st.track == null);
      let targetLine = line, added = 0;
      if (mainAdv && wantStart >= st.start) {
        const gap = Math.max(0, wantStart - st.start);
        const at = atBefore(all, line), tokens = at ? atTokens(at.body) : [];
        const keep = tokens.filter(tok => { const eq = MW.ShowSyntax?.splitEq(tok); const k = eq ? eq[0].trim() : ''; return k && !['time', '时间', 'duration', '时长', 'hold', '持续帧数'].includes(k); });
        const atText = '<at>:duration=' + wantFrames + (keep.length ? ',' + keep.join(',') : '');
        const atLine = at ? at.idx + 1 : 0;
        added = (atLine ? 0 : 1) + (gap > 0 ? 1 : 0);
        targetLine = line + added;
        await MW.mutateScript((arr) => {
          if (atLine) arr[atLine - 1] = atText; else arr.splice(line - 1, 0, atText);
          if (gap > 0) arr.splice(line - 1 + (atLine ? 0 : 1), 0, '<wait>:' + gap);
        }, '裁切片段', {
          select: targetLine,
          relocate: (n) => (n >= line ? n + added : n),
          afterApply: () => {
            const ovs = (MW.S.doc.overrides = MW.S.doc.overrides || { lines: {} });
            ovs.lines = ovs.lines || {};
            const prev = ovs.lines[String(targetLine)] || {};
            ovs.lines[String(targetLine)] = { ...prev, duration: wantFrames };
            MW.S.ui.dirty = true;
            MW.emit('overrides', { line: targetLine });
          },
        });
        setSelectedClip({ ...(getSelectedClip() || {}), line: targetLine, cue: null });
        MW.selectLine(targetLine, { seek: false });
        MW.seekFrame(wantStart, { select: false });
        render();
        return;
      }
      const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
      const block = st.block == null ? null : (MW.S.tl.blocks || [])[st.block];
      let anchorStart = block ? block.start : 0;
      if (!block) {
        for (let n = line - 1; n >= 1; n--) {
          const s = stmts[n - 1];
          if (s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
        }
      }
      const offset = Math.max(0, wantStart - anchorStart);
      const at = atBefore(all, line), tokens = at ? atTokens(at.body) : [];
      const nextAt = atTime(tokens, offset, wantFrames);
      const atLine = at ? at.idx + 1 : 0;
      added = atLine ? 0 : 1;
      targetLine = line + added;
      const changed = timedShow ? setShowTime(raw0, offset, wantFrames) : null;
      await MW.mutateScript((arr) => {
        if (changed != null) arr[line - 1] = changed;
        const text = '<at>:' + nextAt.join(',');
        if (atLine) arr[atLine - 1] = text; else arr.splice(line - 1, 0, text);
      }, '裁切片段', {
        select: targetLine,
        relocate: (n) => (n >= line ? n + added : n),
        afterApply: () => {
          const ovs = (MW.S.doc.overrides = MW.S.doc.overrides || { lines: {} });
          ovs.lines = ovs.lines || {};
          const prev = ovs.lines[String(targetLine)] || {};
          ovs.lines[String(targetLine)] = { ...prev, duration: wantFrames };
          MW.S.ui.dirty = true;
          MW.emit('overrides', { line: targetLine });
        },
      });
      setSelectedClip({ ...(getSelectedClip() || {}), line: targetLine, cue: null });
      MW.selectLine(targetLine, { seek: false });
      MW.seekFrame(wantStart, { select: false });
      render();
    }
    /** 把一行往后/往前挪 delta 帧：在它前面维护一行 <at>（内核按「上一句的起点 + N」排时间） */
    async function moveLineStart(line, delta) {
      const st = MW.stmtOfLine(line);
      if (!st || TrackState.isLocked(st.track)) return;
      const fps = (MW.S.tl && MW.S.tl.fps) || 30;
      const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
      const block = st.block == null ? null : (MW.S.tl.blocks || [])[st.block];
      let anchorStart = block ? block.start : 0;
      for (let n = line - 1; n >= 1; n--) {
        const s = stmts[n - 1];
        if (!block && s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
      }
      const want = Math.max(anchorStart, Math.round(st.start + delta));
      const offset = want - anchorStart;
      const all = MW.lines(), at = atBefore(all, line), tokens = at ? atTokens(at.body) : [];
      const raw = MW.getLine(line) || '';
      const info = showAction(raw), def = info ? MW.ShowSyntax?.find(info.id) : null;
      const timedShow = !!(info && def && def.timing === 'timed');
      const cur = timedShow ? showTime(raw) : null;
      const dur = timedShow ? (cur ? cur.dur : (st.frames || 0)) : null;
      const nextAt = atTime(tokens, offset, dur);
      const atLine = at ? at.idx + 1 : 0;
      const changed = timedShow ? setShowTime(raw, offset, dur || 0) : null;
      await MW.mutateScript((a) => {
        if (changed != null) a[line - 1] = changed;
        const text = '<at>:' + nextAt.join(',');
        if (atLine) a[atLine - 1] = text; else a.splice(line - 1, 0, text);
      }, '移动片段', {
        select: line + (atLine ? 0 : 1),
        relocate: n => atLine ? n : (n >= line ? n + 1 : n),
      });
      MW.seekFrame(want, { select: false });
      MW.toast(`片段移到 ${(want / fps).toFixed(2)} 秒`, 'ok', 1800);
    }

    return { timing, setLineTrack, trimLine, trimClipLeft, moveLineStart };
  }

  MW.Features.Timeline.createClipWriteback = createClipWriteback;
})();
