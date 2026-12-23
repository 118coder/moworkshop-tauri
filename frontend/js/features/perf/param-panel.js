/* Layer: feature (perf)
 * Responsibility: 演出台右栏参数表单：简单/详细字段（枚举/目标/颜色/文本/数值滑块/PNG 贴图）渲染、
 *                 试用条与位置切换 HTML、原文行编辑、参数输入/同步/校验事件；结尾还原开关文案由主控制器注入。
 * Depends on: 注入的 S、P、Restore、paramEl getter、active getter、cur/curDef、esc/paint、restoreToggleHTML、
 *             trialItemsHTML、beginGesture/endGesture/trackEdit/setParam/gesture/pending、renderTrialStrip/restoreFixes/framesOf/removeLines/computeLoop/loadNear；
 *             window.MW 的 CommandZh/api/mutateScript/getLine/$ 在调用时读取。
 * Exposes: MW.Features.Perf.createParamPanel(ctx) -> { render, updateRaw, onParam, onRaw, showNote, hideNote }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  function createParamPanel(ctx = {}) {
    const S = ctx.S;
    const P = ctx.P;
    const Restore = ctx.Restore;
    const esc = ctx.esc;
    const getEl = typeof ctx.getEl === 'function' ? ctx.getEl : () => null;
    const isActive = typeof ctx.isActive === 'function' ? ctx.isActive : () => false;
    const cur = typeof ctx.cur === 'function' ? ctx.cur : () => null;
    const curDef = typeof ctx.curDef === 'function' ? ctx.curDef : () => null;

    function castNames() {
      const out = [];
      String((S.doc && S.doc.chars) || '').split('\n').forEach((row, i) => {
        if (!i || !row.trim()) return;
        const n = row.split('\t')[0].trim();
        if (n && n !== 'KP' && !out.includes(n)) out.push(n);
      });
      return out;
    }

    function fieldHTML(p, value) {
      const on = `data-pf-k="${esc(p.key)}"`;
      const fid = `pf-${p.key}`;
      const label = `<label class="pf-label" for="${fid}">${esc(p.name)}</label>`;
      const hint = p.doc ? `<small class="pf-hint">${esc(p.doc)}</small>` : '';
      if (p.type === 'enum' || p.type === 'target') {
        const opts = p.type === 'target' ? [{ value: '', label: '当前说话的人' }].concat(castNames().map((n) => ({ value: n, label: n }))) : (p.options || []);
        return `<div class="pf-field pf-col">${label}<select class="select" id="${fid}" ${on} aria-label="${esc(p.name)}">${opts.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${hint}</div>`;
      }
      if (p.type === 'color') {
        return `<div class="pf-field pf-col">${label}<div class="pf-color"><input type="color" ${on} value="${esc(value)}" aria-label="${esc(p.name)}"><input type="text" class="input" id="${fid}" ${on} value="${esc(value)}" spellcheck="false" maxlength="24"></div>${hint}</div>`;
      }
      if (p.key==='tex') return `<div class="pf-field pf-col">${label}<input type="text" class="input" id="${fid}" ${on} value="${esc(value)}" placeholder="留空使用内置图形"><input type="file" id="pfPng" accept="image/png,.png" aria-label="导入 PNG 粒子贴图">${hint}</div>`;
      if (p.type === 'text') {
        return `<div class="pf-field pf-col">${label}<input type="text" class="input" id="${fid}" ${on} value="${esc(value)}" spellcheck="false"${p.key === 'src' ? ' list="pfVideoList"' : ''}>${hint}</div>`;
      }
      return `<div class="pf-field pf-col"><div class="pf-row">${label}<input type="number" class="pf-num" id="${fid}" ${on} value="${esc(value)}" min="${p.min}" max="${p.max}" step="${p.step}" aria-label="${esc(p.name)}"></div>
      <input type="range" ${on} value="${esc(value)}" min="${p.min}" max="${p.max}" step="${p.step}" aria-label="${esc(p.name)}">${hint}</div>`;
    }

    function render() {
      const paramEl = getEl();
      if (!paramEl) return;
      const c = cur(), def = curDef();
      if (!c) {
        paramEl.innerHTML = `<div class="pf-head"><b>参数</b></div><div class="pf-body">
        <div class="pf-empty">从左边挑一个效果，它会插到锚点那句台词旁边并开始循环播放。<br>再点其它的会替换；打开「叠加」可以几条一起用。</div></div>`;
        return;
      }
      const fields = def ? (P.simple ? def.macroParams : def.macroParams.concat(def.params)) : [];
      const used = new Set();
      const rows = fields.filter((p) => !used.has(p.key) && used.add(p.key)).map((p) => fieldHTML(p, c.params[p.key] != null ? c.params[p.key] : p.default)).join('');
      const mine = P.trial.includes(c);
      const placeHTML = mine ? `<div class="pf-sec"><div class="pf-sec-title">放在哪</div>
        <div class="seg seg-mini pf-seg" role="group" aria-label="插入位置">${[['auto', '自动'], ['before', '这句之前'], ['after', '这句之后']].map(([k, n]) => `<button data-pf-place="${k}" class="${P.place === k ? 'active' : ''}" aria-pressed="${P.place === k}">${n}</button>`).join('')}</div>
        <small class="pf-hint">${c.advance ? '这一条要占剧情时间：后面的指令会等它播完。' : '这一条不占剧情时间：叠在台词上，后面的照常进行。'}</small></div>` : '';
      // 结尾还原：只给结束后会在画面上留下东西的演出（镜头 / 滤镜 / 粒子 / 合上的幕布 / 背景视频）；闪白、跳动这类自己会退场的不显示
      const canRestore = mine && !c.restore && !!c.id && !!Restore.supports(c.id);
      const restoreOn = !!(c.restores && c.restores.length);
      const restoreHTML = `<div class="pf-sec pf-restore"><div class="pf-sec-title">时间轴与演完之后</div>
        <div class="toggle-row"><div class="tr-text"><div class="t">并行叠加（不推挤时间轴）</div><div class="d">插入时自动加 &lt;at&gt; 并行时间，不推后后面的台词与配音</div></div><div class="toggle ${P.overlay ? 'on' : ''}" role="switch" tabindex="0" aria-checked="${P.overlay}" aria-label="并行叠加不推挤时间轴" data-pf-overlay></div></div>
        ${ctx.restoreToggleHTML(c, canRestore, restoreOn)}</div>`;
      paramEl.innerHTML = `<div class="pf-head"><b>参数</b><span class="sp"></span><span class="badge soft">${P.edit ? `改第 ${c.line} 行` : `试用中 · 第 ${c.line} 行`}</span></div>
      <div class="pf-body">
        <div class="pf-doc"><b>${esc(c.name || (def ? def.name : '演出指令'))}</b>${def && def.doc ? `<span>${esc(MW.CommandZh.help(def.doc))}</span>` : ''}</div>
        ${def ? `<div class="seg seg-mini pf-seg" role="group" aria-label="参数多少"><button data-pf-simple="1" class="${P.simple ? 'active' : ''}" aria-pressed="${P.simple}">简单</button><button data-pf-simple="0" class="${P.simple ? '' : 'active'}" aria-pressed="${!P.simple}">详细</button></div>` : ''}
        ${rows || (def ? '<div class="pf-empty">这条指令没有可调的参数。</div>' : '<div class="pf-empty">这不是效果目录里的指令，只能改原文。</div>')}
        ${placeHTML}
        ${restoreHTML}
        <div class="pf-sec"><div class="pf-sec-title">${(MW.CommandLanguages?.LANGS?.[MW.CommandZh.language?.()]?.short)||(MW.CommandZh.enabled?'中文指令':'指令原文')}</div>
          <input type="text" class="input pf-raw" id="pfRaw" value="${esc(MW.CommandZh.show(c.text))}" spellcheck="false" aria-label="编辑演出指令"><div class="pf-note" id="pfNote" hidden></div></div>
        <datalist id="pfVideoList">${(P.videos || []).map((v) => `<option value="${esc(v.path)}">${esc(v.name)}${v.mb != null ? ` · ${v.mb} MB` : ''}</option>`).join('')}</datalist>
        <div class="pf-actions">
          ${mine ? `<button class="btn small" data-pf-act="trial-keep" title="留在这段剧本里，接着试别的">保留这些</button>
          <button class="btn small ghost" data-pf-act="trial-undo" title="去掉最后加的一条">撤销上一条</button>
          <button class="btn small ghost" data-pf-act="trial-clear" title="把这次试的全部去掉">清空试用</button>` : `<button class="btn small" data-pf-act="edit-done">改好了</button><button class="btn small ghost" data-pf-act="edit-del">删掉这行</button>`}
          <button class="btn small ghost" data-pf-act="save-preset" ${def ? '' : 'disabled'}>存为预设</button>
          <button class="btn small ghost" data-pf-act="to-container" ${def ? '' : 'disabled'} title="把当前效果包装为带滑块和封闭作用域的可调演出容器">转为可调容器</button>
          <button class="btn small ghost" data-pf-act="save-command" ${P.trial.length ? '' : 'disabled'}>存为指令</button>
          <button class="btn small ghost" data-pf-act="copy-lines">复制指令</button>
        </div>
        ${P.trial.length ? `<div class="pf-trialbar pf-side">${ctx.trialItemsHTML()}</div>` : ''}
      </div>`;
      paramEl.querySelectorAll('input[type="range"]').forEach(ctx.paint);
    }

    function updateRaw() {
      const c = cur(); if (!c) return;
      const raw = MW.$('#pfRaw', getEl());
      if (raw && document.activeElement !== raw) raw.value = MW.CommandZh.show(c.text);
    }
    function showNote(msg) { const n = MW.$('#pfNote', getEl()); if (n) { n.hidden = false; n.textContent = msg; } }
    function hideNote() { const n = MW.$('#pfNote', getEl()); if (n) n.hidden = true; }

    function onParam(e, live) {
      const el = e.target, k = el.dataset.pfK;
      if (!k || !cur()) return;
      const kind = el.type;
      if (kind === 'range' || kind === 'color') {
        if (live) { ctx.beginGesture(); ctx.setParam(k, el.value, true); }
        else ctx.setParam(k, el.value, ctx.gesture()).then(ctx.endGesture);
        syncTwin(k, el.value);
        return;
      }
      if (kind === 'text' || kind === 'number') {
        if (live) { ctx.beginGesture(); ctx.setParam(k, el.value, true); }
        else if (ctx.gesture()) ctx.trackEdit(Promise.resolve(ctx.pending()).then(ctx.endGesture));
        else ctx.setParam(k, el.value, false);
        syncTwin(k, el.value);
        return;
      }
      ctx.setParam(k, el.value, false).then(() => { syncTwin(k, el.value); ctx.renderTrialStrip(); });
    }
    function syncTwin(k, v) {
      const paramEl = getEl();
      if (!paramEl) return;
      paramEl.querySelectorAll(`[data-pf-k="${k}"]`).forEach((x) => {
        const typing = x === document.activeElement && (x.type === 'text' || x.type === 'number');
        if (typing) return;
        if (x.value !== v) x.value = v;
        if (x.type === 'range') ctx.paint(x);
      });
    }
    async function onRaw() {
      const c = cur(); if (!c) return;
      const text = MW.CommandZh.read(MW.$('#pfRaw', getEl()).value.trim());
      if (!text || text === MW.getLine(c.line)) return;
      const r = await MW.api.perfParse([text]);
      if (!isActive() || cur() !== c || MW.getLine(c.line) !== c.text) return;
      const it = r.items && r.items[0];
      if (!it || !it.id) { showNote('这一行内核不认，剧本没有改。可以照上面的参数改。'); return; }
      hideNote();
      c.text = text; c.id = it.id; c.name = it.name || c.name; c.params = it.params || {}; c.advance = !!it.advance; c.frames = it.frames || 0; c.advance0 = c.advance;
      const fixes = ctx.restoreFixes(c);
      await MW.mutateScript((a) => {
        if (a[c.line - 1] != null) a[c.line - 1] = text;
        fixes.forEach((f) => { if (a[f.r.line - 1] === f.r.text) { a[f.r.line - 1] = f.text; f.r.text = f.text; } });
        return a;
      }, '修改演出指令');
      // 手改成了会自己退场的效果、不再需要结尾还原：把原来带的复位行撤掉
      const still = Restore.plan({ id: c.id, frames: ctx.framesOf(c) }, c.text, MW.getLine(c.line - 1), c.prev || {});
      if (c.restores && c.restores.length && !still) await ctx.removeLines(c.restores.map((r) => r.line), '演出台：取消结尾还原', true);
      ctx.computeLoop(); await ctx.loadNear(); render();
    }

    return { render, updateRaw, onParam, onRaw, showNote, hideNote };
  }

  MW.Features.Perf.createParamPanel = createParamPanel;
})();
