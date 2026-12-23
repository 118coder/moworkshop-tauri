/* Layer: feature (avg-studio)
 * Responsibility: AVG 键盘快捷键与 Esc 优先级栈（插入菜单 → 弹窗 → 调试/演出全屏 → 连续对话 → 专注 → 清除选中 → 复制/粘贴/移动等）。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.$ / ctx.blockOf / ctx.blockByLine / ctx.closeTab / ctx.duplicateSelected /
 *             ctx.copyBlocks / ctx.pasteBlocks / ctx.cycleView / ctx.setLayout / ctx.moveBlock / ctx.openInsertMenu /
 *             ctx.navBlock / ctx.deleteSelected / ctx.setDebug / ctx.setPerf / ctx.closeMenus / ctx.drawInsertMenu /
 *             ctx.doInsert / ctx.renderSoon / ctx.getBlocks / ctx.getBlocksEl / ctx.getMenu / ctx.getContinuous / ctx.setContinuous。
 * Exposes: MW.Features.AvgStudio.createKeyboard(ctx) -> { handleEsc, handleKey }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createKeyboard(ctx) {
    const { $, S, A } = ctx;

    /* ---------------- 帮助 / Esc 栈 ---------------- */
    function handleEsc() {
      if (ctx.getMenu()) { ctx.closeMenus(); return true; }
      const modal = $('#modalRoot');
      if (modal && modal.classList.contains('open')) return false; // dialogs.js 自己处理
      if (A.debug) { ctx.setDebug(false); return true; }
      if (A.perfFullscreen) { ctx.setPerf(false); return true; }
      if (ctx.getContinuous()) { ctx.setContinuous(null); ctx.MW.toast('已退出连续对话'); return true; }
      if (document.body.dataset.focus) { ctx.MW.clearFocus(); return true; }
      if (A.selected.length) { A.selected = []; ctx.renderSoon(); return true; }
      return false;
    }

    /* ---------------- 键盘：返回 true 表示已消费 ---------------- */
    function handleKey(e) {
      const mod = e.ctrlKey || e.metaKey;
      const k = String(e.key).toLowerCase();
      if(A.debug && !['F5','Escape'].includes(e.key) && !(mod && k==='enter')) return false;
      const insertMenu = ctx.getMenu();
      if (insertMenu) {
        // 顶部搜索框可以自由输入；只有导航键 / Enter / Esc 交给菜单
        const inSearch = e.target && e.target.id === 'avgInsertSearch';
        if (inSearch && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(e.key)) return false;
        if (e.key.startsWith('Arrow')) {
          e.preventDefault();const m=insertMenu, all=m.matches;if(!all.length) return true;
          const dir=['ArrowLeft','ArrowUp'].includes(e.key)?-1:1;
          const index=all.findIndex(a=>a.ci===m.col&&a.ri===m.row);
          let i=(index+dir+all.length)%all.length;
          if(['ArrowLeft','ArrowRight'].includes(e.key))while(i!==index && all[i].ci===m.col)i=(i+dir+all.length)%all.length;
          m.col=all[i].ci;m.row=all[i].ri;ctx.drawInsertMenu();return true;
        }
        if (e.key === 'Enter') { e.preventDefault(); ctx.doInsert(insertMenu.col, insertMenu.row); return true; }
        if (e.key === 'Escape') { e.preventDefault(); ctx.closeMenus(); return true; }
        return true; // 菜单打开时吞掉所有其它键
      }
      if (e.key === 'Escape') return handleEsc();
      // —— 官方《快捷键速查》：运行与调试 ——
      if (e.key === 'F5') {
        e.preventDefault();
        if (e.shiftKey) { // Shift+F5 模拟游玩：以调试态呈现，标注模拟
          ctx.setDebug(true); ctx.MW.toast('模拟游玩：按玩家视角预览，不显示调试面板', 'ok', 1800);
        } else ctx.setDebug(!A.debug); // F5 进入/退出调试
        return true;
      }
      // Ctrl+F / Ctrl+P：聚焦剧本树搜索（官方"顶部搜索"在 Story 编辑器内查找卡片/资源）
      if (mod && (k === 'f' || k === 'p')) {
        e.preventDefault();
        const inp = $('#avgSearch'); if (inp) inp.focus();
        return true;
      }
      if (mod && k === 'enter') { e.preventDefault(); ctx.setDebug(!A.debug); return true; }
      if (mod && k === 'w') { e.preventDefault(); if (A.activeTabId) ctx.closeTab(A.activeTabId); return true; }
      if (mod && k === 'a') { // Ctrl+A：全选当前片段的卡片（官方演出段/编辑器全选）
        e.preventDefault();
        A.selected = ctx.getBlocks().filter((b) => !A.fragmentId || b.fragmentId === A.fragmentId).map((b) => b.id);
        if (A.selected.length) ctx.MW.toast(`已选 ${A.selected.length} 张卡片`, 'ok', 1200);
        ctx.renderSoon(); return true;
      }
      if (mod && k === 'd') { e.preventDefault(); ctx.duplicateSelected(); return true; }
      if (mod && k === 'c') { ctx.copyBlocks(false); return true; }
      if (mod && k === 'x') { ctx.copyBlocks(true); return true; }
      if (mod && k === 'v') { ctx.pasteBlocks(); return true; }
      if (e.altKey && k === 'v') { e.preventDefault(); ctx.cycleView(1); return true; }
      if (e.altKey && k === 'l') { e.preventDefault(); ctx.setLayout(A.layout === 'advanced' ? 'basic' : 'advanced'); return true; }
      if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); ctx.moveBlock(-1); return true; }
      if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); ctx.moveBlock(1); return true; }
      const inBlocks = !!(e.target && e.target.closest && e.target.closest('#avgBlocks'));
      if (e.key === 'Tab' && inBlocks) { e.preventDefault(); const r = ctx.getBlocksEl().getBoundingClientRect(); ctx.openInsertMenu(r.left + 24, r.top + 90); return true; }
      if (inBlocks && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); ctx.navBlock(e.key === 'ArrowDown' ? 1 : -1); return true; }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!inBlocks && !A.selected.length) return false;
        e.preventDefault(); ctx.deleteSelected(); return true;
      }
      const continuous = ctx.getContinuous();
      if (continuous && e.key === 'Enter' && !e.shiftKey && inBlocks) {
        e.preventDefault();
        if (e.target && e.target.matches('input,textarea') && !String(e.target.value || '').trim()) {
          ctx.setContinuous(null); ctx.MW.toast('已退出连续对话（空行 Enter）'); ctx.renderSoon(); return true;
        }
        const raw = `[${continuous.speaker}]:`;
        const anchor = ctx.blockByLine(S.selection.line) || ctx.blockOf(A.anchor || A.preview.blockId);
        ctx.MW.insertLine(anchor?.line||S.selection.line,raw,'连续对话').then(()=>{ctx.MW.AVG.enter();requestAnimationFrame(()=>ctx.getBlocksEl().querySelector(`[data-edit="${S.selection.line}"]`)?.focus())});
        return true;
      }
      return false;
    }

    return { handleEsc, handleKey };
  }

  MW.Features.AvgStudio.createKeyboard = createKeyboard;
})();
