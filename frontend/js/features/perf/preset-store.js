/* Layer: feature (perf)
 * Responsibility: 演出台预设/指令的保存与分享码：把当前效果存为预设、把试用行按顺序存为指令；
 *                 分享码 MOWORKSHOP-PERF1. 的编码/解码、复制、展示/导入对话框（校验仍依赖内核目录）。
 * Depends on: 注入的 P、byId、esc、getCat()、cur()、refreshItems/renderLib/renderQuickbar 回调；window.MW 的 api/Dialogs/toast 与浏览器剪贴板。
 * Exposes: MW.Features.Perf.createPresetStore(ctx) -> { saveItem, putItem, encodeItems, decodeItems, copyText, askText, showCode, importDialog }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  function createPresetStore(ctx = {}) {
    const P = ctx.P;
    const byId = ctx.byId;
    const esc = ctx.esc;
    const getCat = typeof ctx.getCat === 'function' ? ctx.getCat : () => null;
    const cur = typeof ctx.cur === 'function' ? ctx.cur : () => null;
    const refreshItems = typeof ctx.refreshItems === 'function' ? ctx.refreshItems : async () => {};
    const renderLib = typeof ctx.renderLib === 'function' ? ctx.renderLib : () => {};
    const renderQuickbar = typeof ctx.renderQuickbar === 'function' ? ctx.renderQuickbar : () => {};

    async function saveItem(kind) {
      const c = cur();
      if (kind === 'preset') {
        if (!c || !c.id) return MW.toast('先挑一个效果、调好参数', 'warn');
        const name = await askText('存为预设', '给它起个名字', `${c.name} · 我的`);
        if (!name) return;
        await putItem({ kind: 'preset', name, effectId: c.id, params: c.params, line: c.text });
      } else {
        const ordered = P.trial.slice().sort((x, y) => x.line - y.line);
        if (!ordered.length) return MW.toast('没有可保存的试用效果', 'warn');
        const names = [...new Set(ordered.filter((t) => !t.restore).map((t) => t.name).filter(Boolean))];
        const name = await askText('存为指令', '给它起个名字', names.join(' + ').slice(0, 18) || '我的指令');
        if (!name) return;
        // 结尾还原行也是指令的一部分，按剧本里的顺序一起存
        await putItem({ kind: 'command', name, lines: ordered.map((t) => t.text) });
      }
    }
    async function putItem(item) {
      try {
        const r = await MW.api.perfSave(item);
        const cat = getCat();
        cat.items = (r.items || cat.items).filter(i=>i.kind!=='template');
        renderLib(); renderQuickbar();
        MW.toast(`已存为${item.kind === 'command' ? '指令' : '预设'}「${item.name}」`, 'ok');
      } catch (e) { MW.toast('保存失败：' + e.message, 'err'); }
    }

    /* ---------------- 分享码：一段文字，存着一到多条预设 / 指令 ---------------- */
    const CODE_PREFIX = 'MOWORKSHOP-PERF1.';
    function encodeItems(items) {
      const b64 = btoa(unescape(encodeURIComponent(JSON.stringify({ v: 1, items }))));
      return CODE_PREFIX + b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function decodeItems(code) {
      const t = String(code || '').trim();
      if (!t.startsWith(CODE_PREFIX)) throw new Error('这不是摸工坊的分享码');
      let b64 = t.slice(CODE_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const data = JSON.parse(decodeURIComponent(escape(atob(b64))));
      const items = (data && data.items) || [];
      if (!Array.isArray(items) || !items.length) throw new Error('分享码里没有内容');
      return items.filter((i) => i && i.name && (i.kind === 'command' ? Array.isArray(i.lines) && i.lines.length : i.effectId && byId.get(i.effectId)))
        .map((i) => (i.kind === 'command' ? { kind: 'command', name: String(i.name), lines: i.lines.map(String) }
          : { kind: 'preset', name: String(i.name), effectId: i.effectId, params: i.params || {}, line: i.line }));
    }
    function copyText(text) {
      const done = () => MW.toast('已复制', 'ok', 1200);
      const fallback = () => {
        const ta = document.createElement('textarea');
        ta.value = text; ta.className = 'pf-offscreen';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { MW.toast('复制失败，请手动选中复制', 'warn'); }
        ta.remove();
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    }
    function askText(title, sub, value) {
      return new Promise((resolve) => {
        let answer = null;
        MW.Dialogs.open({ title, sub, body: `<input type="text" class="input pf-ask" id="pfAsk" value="${esc(value || '')}" maxlength="40" aria-label="${esc(sub)}">`,
          footer: '<div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="pfAskOk">确定</button></div>',
          mount(box) {
            const input = MW.$('#pfAsk', box);
            const ok = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } answer = v; MW.Dialogs.close(); };
            MW.$('#pfAskOk', box).onclick = ok;
            input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
            setTimeout(() => { input.focus(); input.select(); }, 80);
          },
          onClose() { resolve(answer); },
        });
      });
    }
    function showCode(title, sub, code, note) {
      MW.Dialogs.open({ title, sub, size: 'wide', body: `<p class="tiny">${esc(note)}</p><textarea class="textarea pf-code" id="pfCode" readonly rows="7" aria-label="分享码">${esc(code)}</textarea>`,
        footer: '<div class="right"><button class="btn ghost" data-close="1">关闭</button><button class="btn primary" id="pfCopy">复制</button></div>',
        mount(box) {
          const ta = MW.$('#pfCode', box);
          MW.$('#pfCopy', box).onclick = () => copyText(code);
          setTimeout(() => { ta.focus(); ta.select(); }, 80);
        },
      });
    }
    function importDialog() {
      MW.Dialogs.open({ title: '导入分享码', sub: '把别人给的分享码粘进来，预设和指令会加到你的列表里',
        body: '<textarea class="textarea pf-code" id="pfPaste" rows="7" placeholder="MOWORKSHOP-PERF1.…"></textarea><div class="pf-note" id="pfPasteNote" hidden></div>',
        footer: '<div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="pfPasteOk">导入</button></div>',
        mount(box) {
          const ta = MW.$('#pfPaste', box);
          MW.$('#pfPasteOk', box).onclick = async () => {
            const note = MW.$('#pfPasteNote', box);
            try {
              const items = decodeItems(ta.value);
              for (const it of items) await MW.api.perfSave(it);
              MW.Dialogs.close();
              await refreshItems(); renderLib();
              MW.toast(`已导入 ${items.length} 条`, 'ok');
            } catch (e) { note.hidden = false; note.textContent = e.message; }
          };
          setTimeout(() => ta.focus(), 80);
        },
      });
    }

    return { saveItem, putItem, encodeItems, decodeItems, copyText, askText, showCode, importDialog };
  }

  MW.Features.Perf.createPresetStore = createPresetStore;
})();
