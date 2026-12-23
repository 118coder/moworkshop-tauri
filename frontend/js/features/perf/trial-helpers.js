/* Layer: feature (perf)
 * Responsibility: 演出台试用行/结尾还原的纯辅助：判断哪些行归属于本句（空行、注释、下一句台词与定时前缀都不算）、
 *                 取演出前的画面状态、算演出实际帧数、生成结尾还原提示、按原文重连试用行号。
 * Depends on: 注入的 byId、stateBefore(frame)；window.MW 的 parseLine/stmtOfLine/getLine 在调用时读取。
 * Exposes: MW.Features.Perf.createTrialHelpers(ctx) -> { isAttachedLine, stateBeforeLine, framesOf, restoreHint, relink }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  function createTrialHelpers(ctx = {}) {
    const byId = ctx.byId;
    const stateBefore = typeof ctx.stateBefore === 'function' ? ctx.stateBefore : () => ({});
    const ATTACHED_PREFIX = /^\s*(?:<at>:|#e\b|#\s*mw-(?:pos|track|dialog|fragment)\b)/i;

    function isAnchorText(t) {
      const p = MW.parseLine(t);
      return p.type === 'dialog' || (p.type === 'place' && p.what === 'background');
    }
    /** 归这一句的行：演出指令；空行 / 注释 / 下一句台词 / 下一句的定时前缀都不算 */
    function isAttachedLine(raw) {
      const t = String(raw || '').trim();
      return !!t && !t.startsWith('#') && !ATTACHED_PREFIX.test(t) && !isAnchorText(t) && !/^(?:<background>|<animation>|<bubble>)/i.test(t);
    }
    function stateBeforeLine(line) {
      const s = MW.stmtOfLine(line);
      return s ? stateBefore(s.start - 1) : {};
    }
    /** 这条演出现在实际长多少帧：剧本里这一行还是记下的原文时信编译结果，否则信用试用条目记的 */
    function framesOf(c) {
      const st = c && MW.stmtOfLine(c.line);
      return st && MW.getLine(c.line) === c.text ? st.frames : (c ? c.frames : 0) || 0;
    }
    function restoreHint(id) {
      const [tag, kind] = String(id).split('.');
      if (tag === 'camera') return (kind === 'handheld' || kind === 'pulse') ? '这一句结束时停掉这个镜头晃动。' : '演出结束时镜头回到加这条演出之前的位置。';
      if (tag === 'particle') return '这一句结束时停掉粒子（当时在下的粒子会一起停）。';
      if (tag === 'curtain') return '幕布合上之后接着打开。';
      if (tag === 'video') return '这一句结束时停掉背景视频。';
      const def = byId.get(id);
      return def && def.group === 'mood' ? '这一句结束时撤掉这套氛围。' : '这一句结束时关掉这个滤镜。';
    }
    /** 试用行是哪一行：优先信自己记的行号，对不上就按原文在附近找 */
    function relink(list) {
      for (const t of list) {
        if (MW.getLine(t.line) === t.text) continue;
        let hit = 0;
        for (let d = 1; d <= 8 && !hit; d++) {
          if (MW.getLine(t.line + d) === t.text) hit = t.line + d;
          else if (MW.getLine(t.line - d) === t.text) hit = t.line - d;
        }
        t.line = hit;
      }
      for (let i = list.length - 1; i >= 0; i--) if (!list[i].line) list.splice(i, 1);
    }

    return { isAttachedLine, stateBeforeLine, framesOf, restoreHint, relink };
  }

  MW.Features.Perf.createTrialHelpers = createTrialHelpers;
})();
