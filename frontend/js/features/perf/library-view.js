/* Layer: feature (perf)
 * Responsibility: 演出台左栏列表的纯渲染：效果筛选行、内置/自存预设归栏、我的预设/我的指令/模板卡片 HTML；
 *                 只生成行数据与 HTML 字符串，不写 DOM、不绑定事件。
 * Depends on: 注入的 P、目录 getter、byId、rows()、esc、svgIn、GICON；window.MW.CommandZh 在调用时读取。
 * Exposes: MW.Features.Perf.createLibraryView(ctx) -> { presetParamHint, templateRows, presetRows, savedItems, listHTML, savedListHTML, libTabsHTML }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  function createLibraryView(ctx = {}) {
    const P = ctx.P;
    const byId = ctx.byId;
    const esc = ctx.esc;
    const svgIn = ctx.svgIn;
    const GICON = ctx.GICON;
    const getCat = typeof ctx.getCat === 'function' ? ctx.getCat : () => null;
    const rows = typeof ctx.rows === 'function' ? ctx.rows : () => [];

    function presetParamHint(item) {
      const p = (item && item.params) || {};
      const parts = [];
      if (p.amount != null && p.amount !== '') parts.push(`强度${p.amount}`);
      if (p.strength != null && p.strength !== '') parts.push(`幅${p.strength}`);
      if (p.dir) parts.push(String(p.dir));
      if (p.size != null && p.size !== '') parts.push(`${p.size}px`);
      if (p.y != null && p.y !== '') parts.push(`y=${p.y}`);
      const d = p.dur ?? p.frames;
      if (d != null && d !== '' && Number(d) > 0) parts.push(`${d}帧`);
      return parts.join(' · ');
    }
    function templateRows() {
      return (getCat().templates || []).map((t) => ({ kind: 'template', id: t.id, name: t.name, doc: t.doc || '多层演出容器模板', builtIn: !!t.builtIn, group: 'preset' }));
    }
    function presetRows() {
      return getCat().items.filter((i) => i.kind !== 'command').map((i) => ({ kind: 'preset', id: i.id, name: i.name, doc: presetParamHint(i) || i.doc || (byId.get(i.effectId) || {}).name || '', builtIn: !!i.builtIn, group: (byId.get(i.effectId) || {}).group || '' }));
    }
    function listHTML() {
      const list = rows();
      if (!list.length) return '<div class="pf-empty">没有匹配的内容。</div>';
      const picked = new Set(P.trial.filter((t) => t.id).map((t) => t.id));
      return list.map((r) => {
        const meta = r.kind === 'template' ? '模板'
          : r.kind !== 'fx' ? (r.n ? `${r.n} 行` : (r.builtIn ? '内置预设' : '预设'))
          : r.timing === 'instant' ? '即时'
            : r.advance ? '占时'
              : r.timing === 'persist' ? '常驻' : '叠加';
        return `<button class="pf-item${picked.has(r.id) ? ' on' : ''}" data-pf-pick="${r.kind}:${esc(r.id)}" title="${esc(MW.CommandZh.help(r.doc || ''))}">
        ${svgIn(GICON[r.group] || GICON[r.kind] || 'sparkle').replace('<svg>', '<svg class="ico">')}
        <span class="txt"><b>${esc(r.name)}</b><small>${esc(MW.CommandZh.help(r.doc || ''))}</small></span><span class="meta">${meta}</span></button>`;
      }).join('');
    }
    function savedItems() {
      if (!getCat()) return { presets: [], cmds: [] };
      return {
        presets: getCat().items.filter((i) => i.kind !== 'command'),
        cmds: getCat().items.filter((i) => i.kind === 'command'),
      };
    }
    function savedListHTML(tab) {
      const q = P.q.trim().toLowerCase();
      const items = (tab === 'commands' ? savedItems().cmds : savedItems().presets)
        .filter((i) => !q || `${i.name} ${i.doc || ''} ${i.line || ''} ${(i.lines || []).join(' ')}`.toLowerCase().includes(q));
      if (!items.length) return `<div class="pf-empty">${q ? '没有匹配的内容。' : tab === 'commands'
        ? '在参数面板里点「存为指令」，常用的多行组合就会出现在这里。'
        : '在参数面板里点「存为预设」，调好的效果就会出现在这里。'}</div>`;
      return items.map((i) => {
        const kind = i.kind === 'command' ? 'command' : 'preset';
        const ph = kind === 'command' ? '' : presetParamHint(i);
        const sub = kind === 'command' ? `${(i.lines || []).length} 行指令`
          : [(i.builtIn ? '内置' : ''), ((byId.get(i.effectId) || {}).name || '预设'), ph].filter(Boolean).join(' · ');
        const manage = i.builtIn ? '' : `<button class="icon-btn" data-pf-share="${esc(i.id)}" data-tip="分享码" aria-label="分享码">${svgIn('command')}</button>
      <button class="icon-btn" data-pf-del="${esc(i.id)}" data-tip="删除" aria-label="删除">${svgIn('trash')}</button>`;
        return `<div class="pf-saved${i.builtIn ? ' builtin' : ''}" data-builtin="${i.builtIn ? '1' : '0'}">
        <div class="pf-saved-main" title="${esc(MW.CommandZh.showScript(kind === 'command' ? (i.lines || []).join('\n') : i.line || ''))}"><b>${esc(i.name)}</b><small>${esc(sub)}</small></div>
        <div class="pf-saved-ops"><button class="btn small ghost" data-pf-use="${esc(i.id)}">用</button>${kind !== 'command' ? `<button class="btn small ghost" data-pf-tune="${esc(i.id)}" title="调参数后再存">调</button>` : ''}${manage}</div></div>`;
      }).join('');
    }
    function libTabsHTML() {
      const s = savedItems();
      const tab = (id, name, n) => `<button class="pf-ltab${P.libTab === id ? ' active' : ''}" role="tab" aria-selected="${P.libTab === id}" data-pf-libtab="${id}">${name}<span class="n">${n}</span></button>`;
      return `<div class="pf-head pf-lib-tabs" role="tablist" aria-label="演出台栏目">
      <button class="pf-ltab pf-ltab-compose" data-pf-act="compose">模板制作</button>
      ${tab('effects', '单句效果', getCat().effects.length)}
      ${tab('presets', '预设库', s.presets.length)}
      ${tab('commands', '我的指令', s.cmds.length)}
    </div>`;
    }

    return { presetParamHint, templateRows, presetRows, savedItems, listHTML, savedListHTML, libTabsHTML };
  }

  MW.Features.Perf.createLibraryView = createLibraryView;
})();
