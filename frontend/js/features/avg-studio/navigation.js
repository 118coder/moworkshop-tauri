/* Layer: feature (avg-studio)
 * Responsibility: AVG 页签开关、跟随播放自动切页签、卡片单选/多选/范围选与舞台预览联动。
 * Depends on: ctx.MW / ctx.A / ctx.blockOf / ctx.fragmentOf / ctx.visibleBlocks / ctx.getSearchText /
 *             ctx.renderSoon / ctx.updatePreviewTime。
 * Exposes: MW.Features.AvgStudio.createNavigation(ctx) -> { openTab, closeTab, followLine, selectBlock }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createNavigation(ctx) {
    const { A, blockOf, fragmentOf } = ctx;

    function openTab(kind, id, title) {
      if (!A.openTabs.some((t) => t.id === id)) A.openTabs.push({ kind, id, title });
      A.activeTabId = id;
      if (kind === 'chapter') { A.chapterId = id; A.fragmentId = ''; }
      else { A.fragmentId = id; A.chapterId = (fragmentOf(id) || {}).chapterId || A.chapterId; }
      const frag = fragmentOf(id);
      const list=ctx.visibleBlocks();
      const first=list.find(b=>b.frames>0) || list[0];
      if(first){A.anchor=A.preview.blockId=first.id; A.selected=[first.id]; ctx.MW.selectLine(first.line);}
      if (frag) {
        try { localStorage.setItem('mw.avgFragment', id); } catch (e) {}
      }
      ctx.renderSoon();
    }

    function closeTab(id) {
      const i = A.openTabs.findIndex((t) => t.id === id);
      if (i < 0) return;
      A.openTabs.splice(i, 1);
      if (A.activeTabId === id) {
        const next=A.openTabs[Math.max(0,i-1)];
        if(next) return openTab(next.kind,next.id,next.title);
        A.activeTabId='';A.fragmentId='';
      }
      ctx.renderSoon();
    }

    /* ---------------- 选择 / 联动 ---------------- */
    function followLine(b){
      if(!b||A.debug||A.perfFullscreen)return;
      const tab=A.openTabs.find(t=>t.id===A.activeTabId);
      if(tab&&(tab.kind==='chapter'?tab.id===b.chapterId:tab.id===b.fragmentId))return;
      const f=fragmentOf(b.fragmentId);if(!f)return;
      A.fragmentId=f.id;A.chapterId=f.chapterId;A.activeTabId=f.id;
      if(!A.openTabs.some(t=>t.id===f.id))A.openTabs.push({kind:'fragment',id:f.id,title:f.title});
    }

    function selectBlock(id, opts = {}) {
      const b = blockOf(id); if (!b) return;
      if (opts.add) {
        if (A.selected.includes(id)) A.selected = A.selected.filter((x) => x !== id); else A.selected.push(id);
      } else if (opts.range && A.anchor) {
        const list = ctx.visibleBlocks().map((x) => x.id);
        const a = list.indexOf(A.anchor), z = list.indexOf(id);
        if (a >= 0 && z >= 0) A.selected = list.slice(Math.min(a, z), Math.max(a, z) + 1);
        else A.selected = [id];
      } else A.selected = [id];
      if(opts.add&&!A.selected.includes(id)){
        const keep=blockOf(A.selected.at(-1));
        A.anchor=A.preview.blockId=keep?.id||'';
        if(keep)ctx.MW.selectLine(keep.line,{seek:false});
        ctx.renderSoon();return;
      }
      A.anchor = id; A.preview.blockId = id;
      if(!ctx.getSearchText())followLine(b);
      ctx.MW.selectLine(b.line, { seek: !opts.noSeek });
      ctx.renderSoon();
      if (!opts.noSeek) ctx.updatePreviewTime();
    }

    return { openTab, closeTab, followLine, selectBlock };
  }

  MW.Features.AvgStudio.createNavigation = createNavigation;
})();
