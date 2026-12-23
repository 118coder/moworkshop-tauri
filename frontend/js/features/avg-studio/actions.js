/* Layer: feature (avg-studio)
 * Responsibility: AVG 剧本树右键动作（禁用/启用剧本、新建片段、新建目录）、视图循环/切换与高级/基础布局切换。
 * Depends on: ctx.MW / ctx.A / ctx.VIEWS / ctx.chapterOf / ctx.fragmentOf / ctx.blockOf / ctx.getFragments /
 *             ctx.getDisabledChapters / ctx.firstCast / ctx.openTab / ctx.render / ctx.renderSoon。
 * Exposes: MW.Features.AvgStudio.createActions(ctx) -> { treeMenu, toggleChapter, newFragment, newFolder,
 *          cycleView, setView, setLayout }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createActions(ctx) {
    const { A, blockOf, chapterOf, fragmentOf, VIEWS } = ctx;

    function treeMenu(x, y, id) {
      const ch = chapterOf(id); const fr = fragmentOf(id);
      MW.showContext(x, y, [
        { label: ch ? (ch.disabled ? '启用此剧本' : '禁用此剧本') : '禁用所属剧本', icon: 'eye', action: () => toggleChapter(ch ? ch.id : fr.chapterId) },
        { label: '新建片段', icon: 'plus', action: () => newFragment(ch ? ch.id : fr.chapterId) },
        { label: '用所选新建目录', icon: 'folder', action: newFolder },
        { sep: true },
        { label: '在卡片区打开', icon: 'note', action: () => ctx.openTab(fr ? 'fragment' : 'chapter', id, (fr || ch).title) },
      ]);
    }

    function toggleChapter(id) {
      const ch = chapterOf(id); if (!ch) return;
      ch.disabled = !ch.disabled;
      const disabledChapters = ctx.getDisabledChapters();
      if (ch.disabled) disabledChapters.add(id); else disabledChapters.delete(id);
      try { localStorage.setItem('mw.avgDisabled', JSON.stringify([...disabledChapters])); } catch (e) {}
      MW.toast(`${ch.title} 已${ch.disabled ? '禁用（卡片区隐藏）' : '启用'}`);
      ctx.renderSoon();
    }

    async function newFragment(chapterId) {
      const ch=chapterOf(chapterId);if(!ch) return;
      const title='片段 '+(ctx.getFragments().filter(f=>f.chapterId===ch.id).length+1);
      let at=ch.end;const a=MW.lines();while(at>ch.start && /^(?:\s*$|#e\b|#\s*(?:机位|mw-(?:pos|track)):)/.test(a[at-1])) at--;
      await MW.mutateScript(arr=>{arr.splice(at,0,'# mw-fragment '+title,`[${ctx.firstCast()}]:新对白`);},'新建片段',{select:at+2});
      MW.AVG.enter();MW.selectLine(at+2);
    }

    function newFolder() {
      const line=Math.min(...A.selected.map(blockOf).filter(Boolean).map(b=>b.line));
      if(!Number.isFinite(line))return MW.toast('先选中一条内容','warn');
      MW.insertLineBefore(line,'#s 新剧本','从所选位置新建剧本').then(()=>MW.AVG.enter());
    }

    function cycleView(dir = 1) {
      const i = VIEWS.findIndex((v) => v.id === A.view);
      A.view = VIEWS[(i + dir + VIEWS.length) % VIEWS.length].id;
      try { localStorage.setItem('mw.avgView', A.view); } catch (e) {}
      MW.toast(`卡片视图：${VIEWS.find((v) => v.id === A.view).name} · 选中与预览保持不变`);
      ctx.renderSoon();
    }

    function setView(id) {
      if (!VIEWS.some((v) => v.id === id)) return;
      A.view = id;
      try { localStorage.setItem('mw.avgView', id); } catch (e) {}
      ctx.renderSoon();
    }

    function setLayout(layout) {
      if (layout !== 'basic' && layout !== 'advanced') return;
      if (layout === A.layout) return;
      const snap = { selected: A.selected.slice(), blockId: A.preview.blockId, view: A.view, tab: A.activeTabId };
      A.layout = layout;
      document.body.dataset.avgLayout = layout;
      try { localStorage.setItem('mw.avgLayout', layout); } catch (e) {}
      ctx.render();
      A.selected = snap.selected.filter((id) => blockOf(id));
      A.preview.blockId = snap.blockId && blockOf(snap.blockId) ? snap.blockId : A.preview.blockId;
      A.view = snap.view; A.activeTabId = snap.tab;
      ctx.renderSoon();
      MW.toast(`已切到${layout === 'advanced' ? '高级' : '基础'}布局：选择与预览保持不变`);
    }

    return { treeMenu, toggleChapter, newFragment, newFolder, cycleView, setView, setLayout };
  }

  MW.Features.AvgStudio.createActions = createActions;
})();
