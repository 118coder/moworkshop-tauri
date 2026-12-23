/* Layer: feature (dialogs · history-problems)
 * Responsibility: 问题清单与历史记录弹窗：定位/删除问题行、跳回历史快照并重编译。
 * Depends on: window.MW（S / Editor / selectLine / deleteLine / compileNow / autosave / toast），ctx.open/close/openConsole。
 * Exposes: MW.Features.Dialogs.createHistoryProblems(ctx) -> { openProblems, openHistory }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Dialogs = MW.Features.Dialogs || {};

  function createHistoryProblems(ctx) {
    const MW = ctx.MW;
    const { esc } = MW;
    const { open, close, openConsole } = ctx;

    function openProblems() {
      const d = MW.S.diags;
      const items = [
        ...(d.errors || []).map((e) => ({ ...e, sev: 'e' })),
        ...(d.warnings || []).map((e) => ({ ...e, sev: 'w' })),
      ].sort((a, b) => (a.line || 0) - (b.line || 0));
      open({
        title: '问题清单', eyebrow: 'Diagnostics', size: 'wide',
        sub: items.length ? '错误会让导出失败；提醒只影响观感或资源完整性。' : '当前没有发现问题。',
        body: `<div class="problem-summary">
          <div class="box err"><div class="k">错误</div><div class="v">${d.errors.length}</div></div>
          <div class="box warn"><div class="k">提醒</div><div class="v">${d.warnings.length}</div></div>
          <div class="box"><div class="k">编译耗时</div><div class="v">${Math.round(MW.S.ui.compileMs)}<small>ms</small></div></div>
        </div>
        <div class="problem-list">${items.map((e, i) => `<div class="problem-item" data-line="${e.line || 0}">
          <div class="pl">第 <b>${e.line || '?'}</b> 行</div>
          <div class="pm"><span class="problem-sev ${e.sev}"></span>${esc(e.message)} <span class="code">${esc(e.code)}</span>
            ${e.hint ? `<div class="ph">${esc(e.hint)}</div>` : ''}</div>
          <div class="pa"><button class="btn small ghost" data-jump="${e.line || 0}">跳到</button>
            ${e.sev === 'e' ? `<button class="btn small ghost danger" data-del="${e.line || 0}">删掉</button>` : ''}</div>
        </div>`).join('') || '<div class="empty"><strong>干净</strong>没有错误，也没有资源缺失。</div>'}</div>`,
        footer: `<span class="tiny">修完会自动重新编译</span><div class="right"><button class="btn ghost" id="probConsole">运行日志</button><button class="btn ghost" id="probRecompile">重新编译</button><button class="btn primary" data-close="1">知道了</button></div>`,
        mount(box) {
          box.querySelectorAll('[data-jump]').forEach((b) => b.onclick = () => {
            const line = Number(b.dataset.jump);
            close(); MW.selectLine(line, { seek: true }); MW.Editor.scrollToLine(line);
          });
          box.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { const line = Number(b.dataset.del); if (line) { MW.deleteLine(line); setTimeout(openProblems, 350); } });
          box.querySelector('#probConsole').onclick=openConsole;
          box.querySelector('#probRecompile').onclick = () => { MW.compileNow(); close(); };
        },
      });
    }

    /* ---------------- 历史 ---------------- */
    function openHistory() {
      const list = [...MW.S.undo].reverse();
      open({
        title: '历史记录', eyebrow: 'History', size: 'narrow',
        body: `<div class="history-list">
          <div class="history-item current"><div class="hi"><svg><use href="#i-check"/></svg></div><span class="hn">当前状态</span><span class="ht">${new Date().toLocaleTimeString()}</span></div>
          ${list.map((h, i) => `<div class="history-item" data-i="${MW.S.undo.length - 1 - i}"><div class="hi"><svg><use href="#i-clock"/></svg></div>
            <span class="hn">${esc(h.label)}</span><span class="ht">${new Date(h.at).toLocaleTimeString()}</span></div>`).join('') || '<div class="empty">还没有编辑记录</div>'}
        </div>`,
        mount(box) {
          box.querySelectorAll('[data-i]').forEach((row) => row.onclick = async () => {
            const idx = Number(row.dataset.i);
            const snap = MW.S.undo[idx];
            if (!snap) return;
            const nextDoc = structuredClone(snap.doc);
            MW.mark('跳回历史前');
            MW.S.doc = nextDoc;
            MW.S.selection.line = snap.sel || 0;
            MW.S.time = snap.time || 0;
            MW.S.ui.dirty = true;
            close();
            await MW.compileNow(); MW.emit('doc'); MW.emit('save-state'); MW.autosave();
            MW.toast('已回到：' + snap.label + '（可 Ctrl+Z 撤销）');
          });
        },
      });
    }

    return { openProblems, openHistory };
  }

  MW.Features.Dialogs.createHistoryProblems = createHistoryProblems;
})();
