/* Layer: features/timeline
 * Responsibility: 时间轴片段与素材箱替换：视频行 in/src 改写、行匹配源行回退、可替换判定与替换写回。
 * Depends on: window.MW（MW.getLine、MW.lines、MW.replaceLine、MW.toast）；由 timeline.js 注入 getSelectedClip / showAction / isVideoLine。
 * Exposes: MW.Features.Timeline.createClipReplace(ctx) -> { replaceVideoInParam, replaceVideoSrc, rawMatchesPick,
 *          previousLineMatching, resolveLibraryTargetLine, canReplaceTimelineClip, replaceTimelineClipFromLibrary }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createClipReplace(ctx) {
    const { getSelectedClip, showAction, isVideoLine, showTokens } = ctx;

    function replaceVideoInParam(raw, seconds) {
      const a = showAction(raw); if (!a) return raw;
      const S = MW.ShowSyntax, out = [];
      for (const tok of showTokens(a)) { const eq = S?.splitEq(tok); if (eq && eq[0].trim() === 'in') continue; out.push(tok); }
      out.push('in=' + String(Math.round(seconds * 1000) / 1000));
      return a.prefix + out.join(',');
    }
    function replaceVideoSrc(raw, src) {
      const a = showAction(raw); if (!a) return raw;
      const S = MW.ShowSyntax, val = S?.quoteVal(src) ?? src, out = []; let hit = false;
      for (const tok of showTokens(a)) {
        const eq = S?.splitEq(tok);
        if (eq && eq[0].trim() === 'src') { out.push('src=' + val); hit = true; } else out.push(tok);
      }
      if (!hit) out.push('src=' + val);
      return a.prefix + out.join(',');
    }
    function rawMatchesPick(raw, pick) {
      raw = String(raw || '').trim();
      if (pick.kind === 'bg') return /^<background>(?:<[^>]+>)?\s*:/i.test(raw);
      if (pick.kind === 'bgm') return /^<BGM>\s*:/i.test(raw);
      if (pick.kind === 'bubble') return /^<bubble>(?:<[^>]+>)?\s*:/i.test(raw);
      if (pick.kind === 'cast') return !!pick.animation && /^<animation>(?:<[^>]+>)?\s*:/i.test(raw);
      if (pick.kind === 'video') return !!pick.path && isVideoLine(raw);
      return false;
    }
    function previousLineMatching(line, re) {
      const rows = MW.lines();
      for (let n = Math.min(line, rows.length); n >= 1; n--) {
        const raw = (rows[n - 1] || '').trim();
        if (re.test(raw)) return n;
      }
      return 0;
    }
    /** 时间轴上的合成片段（背景/音乐/常驻气泡/常驻立绘轨）的 data-line 可能指向画面段而不是放置行，替换时回退找对应源行。 */
    function resolveLibraryTargetLine(line, pick, lane) {
      if (!pick || !line) return 0;
      const raw = (MW.getLine(line) || '').trim();
      if (rawMatchesPick(raw, pick)) return line;
      if (pick.kind === 'bg' && lane === 'bg') return previousLineMatching(line, /^<background>(?:<[^>]+>)?\s*:/i);
      if (pick.kind === 'bgm' && (lane === 'music' || lane === 'audio')) return previousLineMatching(line, /^<BGM>\s*:/i);
      if (pick.kind === 'bubble' && (lane === 'location' || /^layer:BbS/i.test(lane || ''))) return previousLineMatching(line, /^<bubble>(?:<[^>]+>)?\s*:/i);
      if (pick.kind === 'cast' && (lane === 'cast' || /^layer:AmS/i.test(lane || ''))) return previousLineMatching(line, /^<animation>(?:<[^>]+>)?\s*:/i);
      return 0;
    }
    function canReplaceTimelineClip(line, pick, lane) {
      return !!resolveLibraryTargetLine(line, pick, lane);
    }
    function replaceTimelineClipFromLibrary(line, pick, lane) {
      const selectedClip = getSelectedClip();
      pick = pick || (MW.libPick && MW.libPick());
      const target = resolveLibraryTargetLine(line, pick, lane || (selectedClip && selectedClip.lane) || '');
      if (!target) return false;
      const raw = MW.getLine(target) || '';
      const colon = raw.indexOf(':');
      let next = raw;
      if (pick.kind === 'bg') {
        next = raw.slice(0, colon + 1) + pick.name;
      } else if (pick.kind === 'bgm') {
        next = `<BGM>:${pick.name}`;
      } else if (pick.kind === 'bubble') {
        const paren = raw.indexOf('(', colon + 1);
        next = raw.slice(0, colon + 1) + pick.name + (paren >= 0 ? raw.slice(paren) : '');
      } else if (pick.kind === 'cast') {
        next = raw.slice(0, colon + 1) + pick.animation;
      } else if (pick.kind === 'video') {
        next = replaceVideoSrc(raw, pick.path);
      }
      if (next === raw) return false;
      MW.replaceLine(target, next, '从素材箱中替换');
      MW.toast(`已用「${pick.name || pick.path || '素材'}」替换时间轴片段`, 'ok');
      return true;
    }

    return {
      replaceVideoInParam, replaceVideoSrc, rawMatchesPick, previousLineMatching,
      resolveLibraryTargetLine, canReplaceTimelineClip, replaceTimelineClipFromLibrary,
    };
  }

  MW.Features.Timeline.createClipReplace = createClipReplace;
})();
