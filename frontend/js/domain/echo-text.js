/* Layer: domain
 * Responsibility: 复刻回声工坊 Text.draw / RichText.draw 的自动与手动换行规则：
 *                 - 手动换行：文本含换行符时只按换行符切行，不再按 line_limit 折行；
 *                 - 纯文本自动换行：按字符数每 line_limit 个字符一行，并执行标点避头尾
 *                   （行首标点归入上一行、行尾开括号移到下一行）；
 *                 - 富文本自动换行：只按字符数（图标占 1 字）折行，不做标点避头尾。
 * Depends on: none (pure array helper).
 * Exposes: MW.EchoText.lines(chars, lineLimit, mode) -> [{ chars:[same objects] }]
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  const AVOID_START = new Set([',', '.', '?', '!', '，', '。', '？', '！', '、']);
  const AVOID_END = new Set(['<', '(', '[', '《', '（', '【', '“']);

  function charsOf(c) {
    if (!c) return '';
    return String(c.ch == null ? '' : c.ch);
  }

  // mode: 'plain'（回声 Text，标点避头尾）| 'rich'（回声 RichText，仅字符数）
  // forceManual：原始台词以 `^` 开头时回声进入手动换行模式（即使没有 `#` 也不再按 line_limit 折行）。
  function lines(chars, lineLimit, mode, forceManual = false) {
    const out = [];
    const list = Array.isArray(chars) ? chars : [];
    if (!list.length) return out;
    const manual = !!forceManual || list.some((c) => charsOf(c) === '\n');
    const limit = Math.max(0, Math.floor(Number(lineLimit) || 0));
    if (manual || !limit) {
      let line = [];
      for (const c of list) {
        if (charsOf(c) === '\n') { out.push({ chars: line }); line = []; }
        else line.push(c);
      }
      // 手动换行与 Echo split('#') 一致：末尾换行符也会留下一个空行（渲染空行表面占一行高度）。
      const trailing = manual && list.length && charsOf(list[list.length - 1]) === '\n';
      if (line.length || trailing) out.push({ chars: line });
      return out;
    }
    const plain = mode !== 'rich';
    let line = [];
    let pending = null;
    for (const c of list) {
      const ch = charsOf(c);
      if (plain && AVOID_START.has(ch)) {
        if (line.length) { line.push(c); continue; }
        if (out.length) { out[out.length - 1].chars.push(c); continue; }
      }
      if (pending) { line.push(pending); pending = null; }
      if (line.length >= limit) {
        if (plain && line.length > 1 && AVOID_END.has(charsOf(line[line.length - 1]))) pending = line.pop();
        out.push({ chars: line });
        line = [];
        if (pending) { line.push(pending); pending = null; }
      }
      line.push(c);
    }
    if (line.length) out.push({ chars: line });
    return out;
  }

  MW.EchoText = Object.freeze({ lines });
})();
