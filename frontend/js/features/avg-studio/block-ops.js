/* Layer: feature (avg-studio)
 * Responsibility: AVG 卡片编辑事务（写文本/原文、批量改属性、删除、复制、移动、复制/粘贴卡片与覆盖属性、键盘导航、撤销提示）。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.clamp / ctx.esc / ctx.$ / ctx.blockOf / ctx.blockByLine / ctx.visibleBlocks /
 *             ctx.selectBlock / ctx.revealIn / ctx.render / ctx.renderSoon / ctx.buildModel / ctx.rebuildSoon /
 *             ctx.getBlocksEl / ctx.getClipboard / ctx.setClipboard / ctx.getClipboardProps / ctx.setClipboardProps。
 * Exposes: MW.Features.AvgStudio.createBlockOps(ctx) -> { writeText, writeRaw, applyProp, deleteSelected,
 *          duplicateSelected, moveBlock, copyBlocks, pasteBlocks, navBlock, toastUndo, copyProps, pasteProps }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createBlockOps(ctx) {
    const { $, esc, clamp, S, A, blockOf, blockByLine } = ctx;

    /* ---------------- 卡片编辑：增删改 / 复制粘贴 / 批量 ---------------- */
    function writeText(line, text) {
      if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
      MW.setLineText(line, text);
      ctx.rebuildSoon();
    }

    function writeRaw(line, raw) {
      if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
      MW.replaceLine(line, raw, 'AVG 改卡片');
      ctx.rebuildSoon();
    }

    function applyProp(prop,value) {
      if(A.debug) return;
      const sel=A.selected.map(blockOf).filter(Boolean);
      value=value.replace(/\r?\n/g,prop==='text'?'^':'');
      if (prop==='method'||prop==='effect') value=MW.CommandZh.readMethod(value);
      if (prop==='raw') value=MW.CommandZh.read(value);
      MW.mutateScript(a=>{
        for(const b of sel) {
          const raw=a[b.line-1], d=MW.dialogParts(raw);
          let next=raw;
          if(prop==='speaker' && value.trim()) {
            const who = MW.ScriptCard.normalizeSpeakers(value);
            if (who) next = raw.replace(/^(\s*)\[[^\]]+\]/, (_, lead) => `${lead}[${who}]`);
          }
          else if(prop==='text' && d) next=d.prefix+value+d.suffix;
          else if(prop==='method'&&d){
            const head=MW.SoundMagic.split(raw);
            next=head.head+head.audio.map(a=>a.tag).join('')+(value?`<${value}>`:'')+head.colon+head.suffix;
          }
          else if(prop==='method') next=raw.replace(/^(\[[^\]]+\]|<(?:background|bubble|animation)>)(?:<[^>]+>)?:/,(_,prefix)=>prefix+(value?`<${value}>`:'')+':');
          else if(prop==='effect' && d) next=d.prefix+d.text+(value?`<${value}>`:'')+d.suffix.replace(/^(?:<[^>]+>)+/,'');
          else if(prop==='target' && b.kind==='scene') next=raw.slice(0,raw.indexOf(':')+1)+value;
          else if(prop==='raw' && b.kind===sel[0].kind) next=value;
          a[b.line-1]=next;
        }
      },'修改卡片属性',{relocate:n=>n});ctx.rebuildSoon();
    }

    function deleteSelected() {
      if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
      const lines = A.selected.map(blockOf).filter(Boolean).map((b) => b.line).sort((a, b) => b - a);
      if (!lines.length) return;
      const commit = () => {
        const removed=new Set(lines), positions=[0];
        let next=0;
        for(let n=1,length=S.doc.rgl.split('\n').length;n<=length;n++) positions[n]=removed.has(n)?0:++next;
        MW.mutateScript(a=>{lines.forEach(l=>a.splice(l-1,1))},'删除选中卡片',{select:Math.min(...lines),relocate:n=>positions[n]});
        A.selected = []; A.anchor = 0;
        ctx.buildModel(); ctx.render();
        MW.toast(`已删除 ${lines.length} 张卡片 · Ctrl+Z 可撤销`);
      };
      if (lines.length > 5) {
        MW.Dialogs.open({ title: '批量删除', eyebrow: 'AVG Studio', size: 'narrow',
          body: `<p>将删除 ${lines.length} 张卡片（第 ${lines.slice(-5).join('、')}… 等）。此操作可 Ctrl+Z 撤销。</p>`,
          footer: `<button class="btn ghost" data-close="1">取消</button><button class="btn danger" id="avgDelOk">删除 ${lines.length} 个</button>`,
          mount: (box) => { const b = box.querySelector('#avgDelOk'); if (b) b.onclick = () => { MW.Dialogs.close(); commit(); }; } });
      } else commit();
    }

    function duplicateSelected() {
      if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
      const b = blockOf(A.selected[0] || A.preview.blockId); if (!b) return;
      MW.duplicateLine(b.line);
      A.selected = []; ctx.buildModel(); ctx.render(); MW.toast('已创建卡片副本');
    }

    function moveBlock(dir) {
      if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
      const b = blockOf(A.selected[0] || A.preview.blockId); if (!b) return;
      MW.moveLine(b.line, dir);
      A.anchor = 'blk-' + (b.line + dir); A.selected = [A.anchor];
      ctx.buildModel(); ctx.render();
    }

    function copyBlocks(cut) {
      const clipboard = A.selected.map(blockOf).filter(Boolean).sort((a,b)=>a.line-b.line).map((b) => ({ raw: b.raw, line: b.line, overrides: MW.clone(MW.getOv(b.line)) }));
      ctx.setClipboard(clipboard);
      if (!clipboard.length) return;
      if (cut) deleteSelected();
      MW.toast(`${cut ? '已剪切' : '已复制'} ${clipboard.length} 张卡片`);
    }

    function pasteBlocks() {
      if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
      const clipboard = ctx.getClipboard();
      if (!clipboard.length) return;
      const anchor = blockByLine(S.selection.line) || blockOf(A.anchor || A.preview.blockId);
      let at = anchor ? anchor.line : Math.max(1, (S.doc.rgl || '').split('\n').length - 1);
      MW.mutateScript(a=>{a.splice(at,0,...clipboard.map(c=>MW.copyScriptLine(c.raw)))},'粘贴卡片',{select:at+1,relocate:n=>n>at?n+clipboard.length:n,afterApply:()=>clipboard.forEach((c,i)=>MW.cloneLineOverrideTo(at+i+1,c.overrides))});
      ctx.buildModel(); ctx.render(); MW.toast(`已粘贴 ${clipboard.length} 张卡片到锚点后`);
    }

    function navBlock(dir) {
      const list = ctx.visibleBlocks();
      if (!list.length) return;
      const cur = A.selected[0] || A.preview.blockId;
      let i = list.findIndex((b) => b.id === cur);
      i = clamp((i < 0 ? 0 : i) + dir, 0, list.length - 1);
      ctx.selectBlock(list[i].id);
      const safeId = (window.CSS && CSS.escape) ? CSS.escape(list[i].id) : list[i].id.replace(/["\\]/g, '');
      const blocksEl = ctx.getBlocksEl();
      const el = blocksEl.querySelector(`[data-blk="${safeId}"]`);
      ctx.revealIn($('.avg-block-list',blocksEl),el);
    }

    function toastUndo(msg, undo) {
      const root = $('#toastRoot'); if (!root) return MW.toast(msg);
      const el = document.createElement('div');
      el.className = 'toast'; el.setAttribute('role', 'status');
      el.innerHTML = `<svg><use href="#i-check"/></svg><span>${esc(msg)}</span><button class="btn small ghost" style="margin-left:auto">撤销</button>`;
      root.appendChild(el);
      el.querySelector('button').onclick = () => { try { undo(); } catch (e) {} el.remove(); };
      setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 240); }, 4200);
    }

    function copyProps() {
      const b = blockOf(A.selected[0] || A.preview.blockId); if (!b) return;
      const ov = MW.getOv(b.line);
      const keys = Object.keys(ov).filter((k) => k !== 'line');
      ctx.setClipboardProps({ changed: keys, values: Object.assign({}, ov), kind: b.kind });
      MW.toast(`已复制属性${keys.length ? `（${keys.join('、')}）` : '（无改动项）'}`);
    }

    function pasteProps() {
      const clipboardProps = ctx.getClipboardProps();
      if (!clipboardProps) return;
      if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
      A.selected.map(blockOf).filter(Boolean).forEach((b) => MW.setOv(b.line, clipboardProps.values, { label: '粘贴卡片属性' }));
      MW.toast(`已把 ${clipboardProps.changed.length || 0} 项改动粘贴到 ${A.selected.length} 张卡片`);
    }

    return { writeText, writeRaw, applyProp, deleteSelected, duplicateSelected, moveBlock, copyBlocks, pasteBlocks, navBlock, toastUndo, copyProps, pasteProps };
  }

  MW.Features.AvgStudio.createBlockOps = createBlockOps;
})();
