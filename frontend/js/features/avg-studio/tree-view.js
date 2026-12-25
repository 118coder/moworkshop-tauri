/* Layer: feature (avg-studio)
 * Responsibility: AVG 左栏剧本树（多剧本列表 / 章节 / 片段 / 搜索 / 空态 / 新建片段）的 DOM 渲染与搜索框输入同步。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.$ / ctx.esc / ctx.EMPTY / ctx.blockSearchText / ctx.revealIn / ctx.renderTabs；
 *             ctx.getTreeEl / ctx.getBlocks / ctx.getChapters / ctx.getFragments / ctx.isExplicitChapters /
 *             ctx.getSearchText / ctx.setSearchText / ctx.getTreeCollapsed / ctx.setTreeCollapsed。
 * Exposes: MW.Features.AvgStudio.createTreeView(ctx) -> { renderTree }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createTreeView(ctx) {
    const { $, esc, EMPTY, S, A } = ctx;

    /* ---------------- 左栏：剧本树 ---------------- */
    function renderTree() {
      const treeEl = ctx.getTreeEl();
      const blocks = ctx.getBlocks();
      const chapters = ctx.getChapters();
      const fragments = ctx.getFragments();
      const explicitChapters = ctx.isExplicitChapters();
      const searchText = ctx.getSearchText();
      const q = searchText.toLowerCase(), lastY=treeEl.querySelector('.avg-tree')?.scrollTop||0;
      const hits=new Set(),counts=new Map();
      for (const b of blocks){
        counts.set(b.fragmentId,(counts.get(b.fragmentId)||0)+1);
        if(q && ctx.blockSearchText(b).toLowerCase().includes(q))hits.add(b.fragmentId);
      }
      const epName = (ctx.MW.currentEpisode && ctx.MW.currentEpisode())
        || (S.source && S.source.episode)
        || (S.localBundle && S.localBundle.episode)
        || (S.doc && S.doc.meta && S.doc.meta.name)
        || '当前剧本';
      const rawEpisodes = (S.episodes && S.episodes.length) ? S.episodes : ((S.localBundle && S.localBundle.episodes) || []);
      const episodeList = [...new Set([...rawEpisodes, epName])].filter(Boolean);
      const reveal = S.ui && S.ui.pendingScriptReveal;
      let treeCollapsed = ctx.getTreeCollapsed();
      if (reveal) { treeCollapsed = false; ctx.setTreeCollapsed(false); }
      const fragRow = (f, ch, nested) => `<div class="avg-item avg-fr ${nested ? 'avg-fr-nested' : ''} ${A.activeTabId === f.id ? 'selected' : ''}" role="treeitem" data-fr="${esc(f.id)}" data-ch="${esc(ch.id)}" tabindex="0" aria-selected="${A.activeTabId === f.id ? 'true' : 'false'}" title="${esc(f.title)} · 第 ${f.start}–${f.end} 行">
        <span class="avg-caret">·</span><span class="avg-fr-title" title="${esc(f.title)}">${esc(f.title)}</span><span class="sub">${counts.get(f.id)||0} 条</span></div>`;
      let rows = '';
      if (episodeList.length > 1) {
        // 多剧本工程：顶层列出全部剧本；当前剧本在其自身下方直接内联展开场景/章节，其它剧本点击切换后同样内联展开。
        const list = episodeList.filter(name => !q || name === epName || name.toLowerCase().includes(q));
        rows = list.map(name => {
          const current = name === epName;
          const ch = chapters[0] || { id: 'ch-current', title: epName, episode: epName };
          const frs = current ? fragments.filter(f => !q || hits.has(f.id) || f.title.toLowerCase().includes(q) || name.toLowerCase().includes(q)) : [];
          const hasSubChapters = current && explicitChapters && chapters.length > 1;
          const expanded = current && (!treeCollapsed || (q && frs.length));
          const selected = current && (chapters.some(c => c.id === A.activeTabId) || frs.some(f => f.id === A.activeTabId));
          let children = '';
          if (expanded) {
            if (hasSubChapters) {
              children = chapters.map(c => {
                const cfrs = fragments.filter(f => f.chapterId === c.id && (!q || hits.has(f.id) || f.title.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)));
                const selCh = A.activeTabId === c.id;
                return `<div class="avg-item avg-ch avg-ch-nested ${c.disabled ? 'disabled' : ''} ${selCh ? 'selected' : ''}" role="treeitem" aria-expanded="true" aria-selected="${selCh ? 'true' : 'false'}" data-ch="${esc(c.id)}" tabindex="0" title="${esc(c.title)}">
                  <span class="avg-caret">▾</span><b>${esc(c.title)}</b><span class="sub">${cfrs.length} 段</span>
                </div>` + cfrs.map(f => fragRow(f, c, true)).join('');
              }).join('');
            } else {
              children = frs.map(f => fragRow(f, ch, false)).join('');
            }
          }
          return `<div class="avg-item avg-ch ${selected ? 'selected' : ''}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}" aria-selected="${selected ? 'true' : 'false'}" data-script="${esc(name)}" tabindex="0" title="${esc(name)}${current ? '' : ' · 点击切换剧本'}">
          <span class="avg-caret">${expanded ? '▾' : '▸'}</span><b>${esc(name)}</b><span class="sub">${current ? frs.length + ' 段' : '切换'}</span>
        </div>` + children;
        }).join('');
      } else {
        const data = chapters.filter((c) => !q || c.title.toLowerCase().includes(q) || c.episode.toLowerCase().includes(q) || fragments.some((f) => f.chapterId === c.id && (hits.has(f.id)||f.title.toLowerCase().includes(q))));
        rows = data.map((ch) => {
          const frs = fragments.filter((f) => f.chapterId === ch.id && (!q || hits.has(f.id) || f.title.toLowerCase().includes(q) || ch.title.toLowerCase().includes(q)));
          const expanded = !treeCollapsed || (q && frs.length);
          const selChapter = A.activeTabId === ch.id;
          return `<div class="avg-item avg-ch ${ch.disabled ? 'disabled' : ''} ${selChapter ? 'selected' : ''}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}" aria-selected="${selChapter ? 'true' : 'false'}" data-ch="${esc(ch.id)}" tabindex="0" title="${esc(ch.title || ch.episode)}${ch.episode && ch.episode !== ch.title ? ' · ' + esc(ch.episode) : ''}">
        <span class="avg-caret">${expanded ? '▾' : '▸'}</span><b>${esc(ch.title)}</b><span class="sub">${frs.length} 段</span>
      </div>` + (expanded ? frs.map(f => fragRow(f, ch, false)).join('') : '');
        }).join('');
      }
      treeEl.innerHTML = `<div class="avg-head">
        <b>剧本</b><span class="sp"></span>
        <button data-avg-act="new-chapter" title="在剧本末尾加一个新的 #s 剧本">+ 剧本</button>
        <button data-avg-act="tree-fold" title="${treeCollapsed ? '展开全部' : '收起全部'}" aria-label="${treeCollapsed ? '展开全部' : '收起全部'}">${treeCollapsed ? '▸' : '▾'}</button>
      </div>
      <div class="avg-search"><svg><use href="#i-search"/></svg><input id="avgSearch" class="avg-input" placeholder="搜剧本、场景或台词…" value="${esc(searchText)}" aria-label="搜索剧本或片段">${searchText ? '<button class="avg-search-x" data-avg-act="search-clear" aria-label="清空搜索">×</button>' : ''}</div>
      <div class="avg-tree" role="tree" aria-multiselectable="true" aria-label="剧本与片段">${rows || (MW.UIState ? MW.UIState.emptyHTML({ className: 'avg-empty', icon: 'list-tree', title: q ? EMPTY.search : EMPTY.chapter, hint: q ? '清空搜索或换个关键词。' : '新建一个片段开始编排。' }) : `<div class="avg-empty">${q ? esc(EMPTY.search) : esc(EMPTY.chapter)}</div>`)}</div>
      <button class="avg-new-fr btn" data-avg-act="new-fr">＋ 新建片段</button>
      <div class="avg-foot"><span class="avg-badge">${episodeList.length > 1 ? episodeList.length : chapters.length} 部剧本 · ${fragments.length} 段</span></div>`;
      const list=treeEl.querySelector('.avg-tree');
      list.scrollTop=lastY;
      if (reveal) {
        const target = [...list.querySelectorAll('[data-script]')].find(el => el.dataset.script === reveal)
          || [...list.querySelectorAll('[data-ch]')].find(el => el.title === reveal || (el.querySelector('b') || {}).textContent === reveal);
        if (target) { ctx.revealIn(list,target); target.classList.add('selected'); }
        if (S.ui) S.ui.pendingScriptReveal = '';
      }
      const input = $('#avgSearch', treeEl);
      if (input) input.addEventListener('input', (e) => {
        if (e.isComposing) return;
        const {value,selectionStart,selectionEnd,selectionDirection,scrollLeft}=e.target;
        ctx.setSearchText(value);
        ctx.renderTabs(); renderTree();
        const again = $('#avgSearch', ctx.getTreeEl());
        if (again) { again.focus({preventScroll:true}); again.setSelectionRange(selectionStart,selectionEnd,selectionDirection); again.scrollLeft=scrollLeft; }
      });
    }

    return { renderTree };
  }

  MW.Features.AvgStudio.createTreeView = createTreeView;
})();
