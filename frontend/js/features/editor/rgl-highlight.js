/* Layer: feature (editor)
 * Responsibility: RGL 源码行 8 色语法高亮：按 token 规则切分并转义，映射为 rgl-k/m/s/c/r/b/g/o 着色 class；中文指令先还原规范标签再着色。
 * Depends on: 注入 { MW, esc }；调用时读取 MW.CommandZh.canonicalToken（不要求加载顺序）。
 * Exposes: MW.Features.Editor.createRglHighlight(ctx) -> { highlightLine }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Editor = MW.Features.Editor || {};

  function createRglHighlight(ctx = {}) {
    const root = ctx.MW || MW;
    const esc = ctx.esc || root.esc;

    /* ============ 8 色高亮（官方 monokai 语义，映射为简洁皮肤 token） ============ */
    function highlightLine(line) {
      if (!line) return '&nbsp;';
      const re = /(\{[^}]*\}|<[^<>]*>|〈[^〈〉]*〉|\[[^\]]*\]|\\(?:S|D|Z|W|NW)\[[^\]]*\]|\\WS|#.*$)/g;
      let out = '', last = 0, m;
      while ((m = re.exec(line))) {
        out += esc(line.slice(last, m.index));
        const t = m[0];
        let cls = 'k';
        if (t.startsWith('#')) cls = 'c';
        else if (t.startsWith('{')) cls = t.indexOf('*') >= 0 ? 'm' : 's';
        else if (t.startsWith('<') || t.startsWith('〈')) {
          const canon = root.CommandZh?.canonicalToken ? root.CommandZh.canonicalToken(t) : t;
          cls = /^<(set|move|table)/i.test(canon) ? 'g' : 'm';
          if (/black|white|cross|replace|w2w|l2l|all|run|NA|stop/.test(canon)) cls = 'k';
          if (/^<(?:particle|fx|camera|act|curtain|title|compose|video|interactive)\b/i.test(canon)) cls='o';
        } else if (t.startsWith('[')) cls = /^\[\/?(?:b|i|u|x|fs|fg|bg|a|p|n|switch|切换)(?:\]|:|=)/i.test(t)&&m.index>0?'r':'b';
        else if (t.startsWith('\\')) cls = 'r';
        out += `<span class="rgl-${cls}">${esc(t)}</span>`;
        last = re.lastIndex;
      }
      out += esc(line.slice(last));
      return out || '&nbsp;';
    }

    return { highlightLine };
  }

  MW.Features.Editor.createRglHighlight = createRglHighlight;
})();
