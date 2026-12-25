/* Layer: feature (composer)
 * Responsibility: 演出台 AE 风格「项目 / 容器箱」组件：
 *                 - 顶部搜索框 + 快速新建图层 2 列网格（角色/背景/立绘/视频/音效/文字/调整图层/纯色/空对象）。
 *                 - 可折叠工程文件夹（合成 / 工程素材速选），支持直接拖入时间轴上方/中间/下方。
 *                 - 同时导出 dropPlacement(rowEl, clientY, trackEl, clientX, docN) 计算插入位置与落点帧。
 * Depends on: 注入的 esc / icon / sources / closedSet
 * Exposes: MW.Features.Composer.createMediaBin(ctx) -> { html, parsePayload, dropPlacement, categories }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const ITEMS = [
    { type: '角色', short: '角色容器', title: '添加角色容器', icon: 'user', kind: 'container', cmd: 'binContainer:角色' },
    { type: '场景', short: '背景容器', title: '添加背景容器', icon: 'image', kind: 'container', cmd: 'binContainer:场景' },
    { type: '常驻立绘', short: '常驻立绘', title: '添加常驻立绘容器', icon: 'pin', kind: 'container', cmd: 'binContainer:常驻立绘' },
    { type: '视频', short: '视频叠加', title: '添加视频容器', icon: 'film', kind: 'container', cmd: 'binContainer:视频' },
    { type: '音效', short: '音效音频', title: '添加音效容器', icon: 'audio-lines', kind: 'container', cmd: 'binContainer:音效' },
    { type: '文字', short: '文字字幕', title: '添加文字容器', icon: 'text', kind: 'container', cmd: 'binContainer:文字' },
    { type: '调整图层', short: '调整图层', title: '添加调整图层（统一调色/模糊/发光）', icon: 'wand', kind: 'adjust', cmd: 'adjustLayer' },
    { type: '纯色图层', short: '纯色图层', title: '添加纯色图层（Solid Layer）', icon: 'image', kind: 'solid', cmd: 'solidLayer' },
    { type: '空对象', short: '空对象', title: '添加空对象（Null Object，作父级控制点）', icon: 'crosshair', kind: 'null', cmd: 'nullObject' },
  ];

  function createMediaBin(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const icon = ctx.icon || (() => '');
    const closed = ctx.closedSet || new Set();
    const sourcesFn = typeof ctx.sources === 'function' ? ctx.sources : () => [];

    function searchHTML(filterText, placeholder) {
      return `<div class="cm-bin-search-wrap">
        ${icon('search')}
        <input id="cmBinSearch" type="search" placeholder="${esc(placeholder || '筛选素材…')}" aria-label="${esc(placeholder || '筛选项目与素材')}" value="${esc(filterText || '')}">
      </div>`;
    }

    function containersBodyHTML(filterText) {
      const q = String(filterText || '').trim().toLowerCase();
      const rootOpen = !!q || !closed.has('bin:root');
      const hit = (s) => !q || String(s || '').toLowerCase().includes(q);
      const filteredItems = ITEMS.filter((it) => hit(`${it.type} ${it.short} ${it.title}`));
      const cards = filteredItems.map((it) => {
        const isAdj = it.kind === 'adjust';
        const isSpecial = it.kind === 'solid' || it.kind === 'null';
        const payload = `${it.type}::`;
        const glyph = isAdj ? '◐' : icon(it.icon);
        return `<button type="button" class="cm-bin-item cm-bin-tile${isAdj ? ' cm-bin-adj' : ''}${isSpecial ? ' cm-bin-spec' : ''}" data-cm="${esc(it.cmd)}" data-bin-type="${esc(it.type)}" draggable="true" data-bin-drag="${esc(payload)}" title="${esc(it.title)}（点击添加，或拖到时间轴上方/中间/下方）">
          <span class="cm-bin-ico">${glyph}</span>
          <span class="cm-bin-meta"><b>${esc(it.short)}</b></span>
        </button>`;
      }).join('');
      return `<div class="cm-tree-group cm-media-bin" data-media-bin>
        <button type="button" class="cm-tree-head cm-tree-root" data-cm="libBranch:bin:root" aria-expanded="${rootOpen}">
          <span class="cm-tree-arrow">${rootOpen ? '▾' : '▸'}</span>${icon('boxes')}<b>新建图层 / 容器</b><small>${filteredItems.length} 项</small>
        </button>
        <div class="cm-bin-grid"${rootOpen ? '' : ' hidden'}>${cards || '<p class="cm-bin-empty">无匹配项</p>'}</div>
        <p class="cm-bin-hint"${rootOpen ? '' : ' hidden'} title="拖动容器或素材到时间轴上方、中间或下方插入">拖至轨道 <strong>上 / 中 / 下方</strong></p>
      </div>`;
    }

    function assetsBodyHTML(filterText, meta = {}) {
      const q = String(filterText || '').trim().toLowerCase();
      const hit = (s) => !q || String(s || '').toLowerCase().includes(q);
      // 合成文件夹（主合成 + 预合成列表）
      const compOpen = !!q || !closed.has('bin:comps');
      const doc = meta.doc || null;
      const precomps = (doc?.layers || []).filter((l) => l.type === '组合' && !l.extra?.nullObject);
      const compRows = [];
      if (doc && hit(`${doc.name || '主合成'} 合成`)) {
        compRows.push(`<button type="button" class="cm-bin-asset" data-cm="tabComp:main" title="主合成 · ${doc.n || 0} 帧 · ${doc.fps || 30} fps">${icon('film')}<span>${esc(doc.name || '主合成')}</span><small>主合成</small></button>`);
      }
      for (const pc of precomps) {
        if (!hit(pc.name)) continue;
        compRows.push(`<button type="button" class="cm-bin-asset" data-cm="openPrecomp:${pc.id}" title="双击或点击进入预合成「${esc(pc.name)}」">${icon('boxes')}<span>${esc(pc.name)}</span><small>预合成</small></button>`);
      }
      const compSection = compRows.length ? `<div class="cm-tree-group cm-bin-sec">
        <button type="button" class="cm-tree-head cm-tree-root" data-cm="libBranch:bin:comps" aria-expanded="${compOpen}">
          <span class="cm-tree-arrow">${compOpen ? '▾' : '▸'}</span>${icon('folder')}<b>合成</b><small>${compRows.length}</small>
        </button>
        <div class="cm-bin-assets"${compOpen ? '' : ' hidden'}>${compRows.join('')}</div>
      </div>` : '';

      // 工程素材（背景 / 立绘 / 视频 / 音效），可直接拖入时间轴生成对应图层
      const assetGroups = [
        ['场景', '背景素材', 'image'],
        ['角色', '角色立绘', 'user'],
        ['视频', '视频素材', 'film'],
        ['音效', '音频音效', 'audio-lines'],
      ];
      const assetRows = [];
      for (const [type, label, ico] of assetGroups) {
        const list = (sourcesFn(type) || []).slice(0, 24).filter(([src, name]) => hit(`${label} ${name} ${src}`));
        if (!list.length) continue;
        const gKey = 'bin:src:' + type;
        const gOpen = !!q || !closed.has(gKey);
        const itemsHtml = list.slice(0, 16).map(([src, name]) => {
          const payload = `${type}:${encodeURIComponent(src)}:${encodeURIComponent(name || src)}`;
          return `<button type="button" class="cm-bin-asset" data-cm="binAsset:${esc(payload)}" draggable="true" data-bin-asset="${esc(payload)}" title="点击或拖入时间轴添加「${esc(name || src)}」">${icon(ico)}<span>${esc(name || src)}</span><small>${esc(type)}</small></button>`;
        }).join('');
        assetRows.push(`<div class="cm-tree-branch">
          <button type="button" class="cm-tree-head" data-cm="libBranch:${esc(gKey)}" aria-expanded="${gOpen}">
            <span class="cm-tree-arrow">${gOpen ? '▾' : '▸'}</span>${icon('folder')}<b>${esc(label)}</b><small>${list.length}</small>
          </button>
          <div class="cm-bin-assets"${gOpen ? '' : ' hidden'}>${itemsHtml}</div>
        </div>`);
      }
      const mediaOpen = !!q || !closed.has('bin:media');
      const mediaSection = assetRows.length ? `<div class="cm-tree-group cm-bin-sec">
        <button type="button" class="cm-tree-head cm-tree-root" data-cm="libBranch:bin:media" aria-expanded="${mediaOpen}">
          <span class="cm-tree-arrow">${mediaOpen ? '▾' : '▸'}</span>${icon('folder')}<b>工程素材</b><small>${assetRows.length} 类</small>
        </button>
        <div class="cm-tree-kids"${mediaOpen ? '' : ' hidden'}>${assetRows.join('')}</div>
      </div>` : '';

      return compSection + mediaSection || '<p class="cm-bin-empty">暂无匹配素材</p>';
    }

    function assetsHTML(filterText, meta = {}) {
      return searchHTML(filterText, '搜索合成或素材…') + assetsBodyHTML(filterText, meta);
    }

    function containersHTML(filterText) {
      return searchHTML(filterText, '筛选新建容器…') + containersBodyHTML(filterText);
    }

    function html(filterText, meta = {}) {
      return searchHTML(filterText, '筛选容器或素材…') + containersBodyHTML(filterText) + assetsBodyHTML(filterText, meta);
    }

    function parsePayload(raw) {
      const s = String(raw || '');
      const i1 = s.indexOf(':');
      if (i1 < 0) return null;
      const type = s.slice(0, i1);
      const rest = s.slice(i1 + 1);
      const i2 = rest.indexOf(':');
      if (i2 < 0) return { type, src: '', name: '' };
      try {
        return {
          type,
          src: decodeURIComponent(rest.slice(0, i2)),
          name: decodeURIComponent(rest.slice(i2 + 1)),
        };
      } catch {
        return { type, src: '', name: '' };
      }
    }

    /**
     * 计算拖拽到时间轴某个 .cm-layer-row 时的插入位置与落点帧。
     */
    function dropPlacement(rowEl, clientY, trackEl, clientX, docN) {
      let zone = 'below';
      let targetId = 0;
      if (rowEl && rowEl.dataset && rowEl.dataset.row) {
        targetId = +rowEl.dataset.row || 0;
        const r = rowEl.getBoundingClientRect();
        const ratio = r.height > 0 ? (clientY - r.top) / r.height : 0.5;
        if (ratio < 0.30) zone = 'above';
        else if (ratio > 0.70) zone = 'below';
        else zone = 'middle';
      }
      let frame = 0;
      const tr = trackEl || (rowEl && rowEl.querySelector ? rowEl.querySelector('.cm-track') : null);
      if (tr) {
        const rect = tr.getBoundingClientRect();
        if (rect.width > 0) {
          const u = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
          frame = Math.round(u * Math.max(0, (docN || 1) - 1));
        }
      }
      return { targetId, zone, frame };
    }

    return { html, assetsHTML, containersHTML, parsePayload, dropPlacement, categories: () => ITEMS.slice() };
  }

  MW.Features.Composer.createMediaBin = createMediaBin;
})();
