/* Layer: features/timeline
 * Responsibility: 演出指令行（<fx:id=target:...>）与 <at> 排程参数的拆解、时间字段读写、片段几何定位辅助。
 * Depends on: window.MW（MW.ShowSyntax、MW.getLine、MW.S.tl）；由 timeline.js 注入 frameToX。
 * Exposes: MW.Features.Timeline.createShowSyntax(ctx) -> { showAction, isVideoLine, showTokens, setShowTime,
 *          showTime, atTokens, atBefore, atTrack, atDuration, atTime, placeClip }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createShowSyntax(ctx) {
    const { frameToX } = ctx;

    /** 统一动作行拆解（内部英文规范行）；旧标签行不再识别。 */
    function showAction(raw) {
      const t = String(raw || '').trim(); if (!t.startsWith('<fx:')) return null;
      const close = t.indexOf('>:'); if (close < 0) return null;
      const head = t.slice(4, close), eq = head.indexOf('=');
      const id = (eq < 0 ? head : head.slice(0, eq)).trim(), target = eq < 0 ? '' : head.slice(eq + 1).trim();
      if (!/^[A-Za-z0-9_]+[.][A-Za-z0-9_.-]+$/.test(id)) return null;
      return { id, target, body: t.slice(close + 2), prefix: '<fx:' + id + (target ? '=' + target : '') + '>:' };
    }
    function isVideoLine(raw) { const a = showAction(raw); return !!a && a.id.startsWith('video.') && a.id !== 'video.stop'; }
    function showTokens(a) {
      const S = MW.ShowSyntax;
      return S ? S.splitTop(a.body || '', ',，').map(t => t.trim()).filter(Boolean) : String(a.body || '').split(',').map(t => t.trim()).filter(Boolean);
    }
    function setShowTime(raw, start, dur) {
      const a = showAction(raw); if (!a) return raw;
      const S = MW.ShowSyntax, out = []; let hit = false;
      for (const tok of showTokens(a)) {
        const eq = S?.splitEq(tok);
        if (eq && (eq[0].trim() === 'time' || eq[0].trim() === '时间')) { out.push('time=(' + start + ',' + (start + dur) + ')'); hit = true; }
        else out.push(tok);
      }
      if (!hit) out.unshift('time=(' + start + ',' + (start + dur) + ')');
      return a.prefix + out.join(',');
    }
    function showTime(raw) {
      const a = showAction(raw); if (!a) return null;
      const S = MW.ShowSyntax;
      for (const tok of showTokens(a)) {
        const eq = S?.splitEq(tok);
        if (eq && (eq[0].trim() === 'time' || eq[0].trim() === '时间')) {
          const tup = S.parseTuple(eq[1]);
          if (tup && tup.length === 2 && Number.isFinite(+tup[0]) && Number.isFinite(+tup[1])) return { start: Math.max(0, Math.round(+tup[0])), dur: Math.max(0, Math.round(+tup[1] - +tup[0])) };
        }
      }
      return null;
    }
    function atTokens(body) {
      const S = MW.ShowSyntax;
      return S ? S.splitTop(body || '', ',，').map(t => t.trim()).filter(Boolean) : String(body || '').split(',').map(t => t.trim()).filter(Boolean);
    }
    function atBefore(arr, line) {
      let prev = line - 2; while (prev >= 0 && /^\s*(?:#|$)/.test(arr[prev])) prev--;
      const t = arr[prev]?.trim() || '';
      return t.startsWith('<at>:') ? { idx: prev, body: t.slice(5) } : null;
    }
    function atTrack(tokens, track) {
      const out = []; let hit = false;
      for (const tok of tokens) {
        const eq = MW.ShowSyntax?.splitEq(tok);
        if (eq && (eq[0].trim() === 'track' || eq[0].trim() === '轨道')) { if (track) out.push('track=' + track); hit = true; }
        else out.push(tok);
      }
      if (!hit && track) out.push('track=' + track);
      return out;
    }
    function atDuration(tokens, dur) {
      const S = MW.ShowSyntax, out = []; let hit = false;
      for (const tok of tokens) {
        const eq = S?.splitEq(tok); const key = eq ? eq[0].trim() : '';
        if (key === 'time' || key === '时间') {
          const old = S.parseTuple(eq[1]);
          const start = (old && old.length === 2 && Number.isFinite(+old[0])) ? Math.max(0, Math.round(+old[0])) : 0;
          out.push('time=(' + start + ',' + (start + dur) + ')'); hit = true;
        } else if (key === 'duration' || key === '时长') { out.push('duration=' + dur); hit = true; }
        else if (key === 'hold' || key === '持续帧数') { /* 旧键丢弃 */ }
        else out.push(tok);
      }
      if (!hit) out.push('duration=' + dur);
      return out;
    }
    function atTime(tokens, offset, dur) {
      const out = []; let hit = false; const S = MW.ShowSyntax;
      for (const tok of tokens) {
        const eq = S?.splitEq(tok); const key = eq ? eq[0].trim() : '';
        if (key === 'time' || key === '时间') {
          const old = S.parseTuple(eq[1]);
          const keep = (dur == null && old && old.length === 2) ? Math.max(0, Math.round(+old[1] - +old[0])) : dur;
          out.push('time=(' + offset + ',' + (offset + (keep || 0)) + ')'); hit = true;
        } else if (key === 'duration' || key === '时长') {
          const d = dur != null ? dur : (eq ? Number(eq[1]) : 0);
          if (Number.isFinite(d) && d > 0) out.push('time=(' + offset + ',' + (offset + Math.round(d)) + ')');
          else out.push('time=(' + offset + ',' + offset + ')');
          hit = true;
        } else if (key === 'hold' || key === '持续帧数') { /* 旧键丢弃 */ }
        else out.push(tok);
      }
      if (!hit) out.unshift(dur != null ? 'time=(' + offset + ',' + (offset + dur) + ')' : 'time=(' + offset + ',' + offset + ')');
      return out;
    }

    /** 片段的横向位置/宽度（frame → px），复用同一个计算 */
    function placeClip(el, start, frames) {
      el.style.left = frameToX(start) + 'px';
      el.style.width = Math.max(8, frameToX(Math.max(1, frames))) + 'px';
    }

    return {
      showAction, isVideoLine, showTokens, setShowTime, showTime,
      atTokens, atBefore, atTrack, atDuration, atTime, placeClip,
    };
  }

  MW.Features.Timeline.createShowSyntax = createShowSyntax;
})();
