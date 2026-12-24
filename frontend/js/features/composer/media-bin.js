/* Layer: feature (composer)
 * Responsibility: 演出台「容器箱」组件：
 *                 提供【添加角色容器】【添加背景容器】【添加常驻立绘容器】【添加视频容器】
 *                 【添加音效容器】【添加文字容器】【添加调整图层】，支持点击添加与拖拽到时间轴上方/中间/下方。
 *                 同时导出 dropPlacement(rowEl, clientY, trackEl, clientX, docN) 计算插入位置与落点帧。
 * Depends on: 注入的 esc / icon / closedSet
 * Exposes: MW.Features.Composer.createMediaBin(ctx) -> { html, parsePayload, dropPlacement, categories }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const ITEMS = [
    { type: '角色', title: '添加角色容器', sub: '可双击选立绘与调参', icon: 'user', kind: 'container' },
    { type: '场景', title: '添加背景容器', sub: '可替换场景或纯色底', icon: 'image', kind: 'container' },
    { type: '常驻立绘', title: '添加常驻立绘容器', sub: '持续显示在画面上', icon: 'pin', kind: 'container' },
    { type: '视频', title: '添加视频容器', sub: '叠加短片与绿幕抠像', icon: 'film', kind: 'container' },
    { type: '音效', title: '添加音效容器', sub: '内置音效或工程音频', icon: 'audio-lines', kind: 'container' },
    { type: '文字', title: '添加文字容器', sub: '标题与屏幕字幕', icon: 'text', kind: 'container' },
    { type: '调整图层', title: '添加调整图层', sub: '单层管色相/饱和/模糊/发光', icon: 'wand', kind: 'adjust' },
  ];

  function createMediaBin(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const icon = ctx.icon || (() => '');
    const closed = ctx.closedSet || new Set();

    function html() {
      const rootOpen = !closed.has('bin:root');
      const cards = ITEMS.map((it) => {
        const isAdj = it.kind === 'adjust';
        const payload = isAdj ? '调整图层::' : `${it.type}::`;
        const cmd = isAdj ? 'adjustLayer' : `binContainer:${esc(it.type)}`;
        return `<button type="button" class="cm-bin-item cm-bin-tile${isAdj ? ' cm-bin-adj' : ''}" data-cm="${cmd}" data-bin-type="${esc(it.type)}" draggable="true" data-bin-drag="${esc(payload)}" title="${esc(it.title)}（点击添加，或按住拖到时间轴上方/中间/下方）">
          <span class="cm-bin-ico">${isAdj ? '◐' : icon(it.icon)}</span>
          <span class="cm-bin-meta"><b>${esc(it.title)}</b><small>${esc(it.sub)}</small></span>
        </button>`;
      }).join('');

      return `<div class="cm-tree-group cm-media-bin" data-media-bin>
        <button type="button" class="cm-tree-head cm-tree-root" data-cm="libBranch:bin:root" aria-expanded="${rootOpen}">
          <span class="cm-tree-arrow">${rootOpen ? '▾' : '▸'}</span>${icon('boxes')}<b>容器箱</b><small>${ITEMS.length} 项</small>
        </button>
        <div class="cm-bin-grid"${rootOpen ? '' : ' hidden'}>${cards}</div>
        <p class="cm-bin-hint"${rootOpen ? '' : ' hidden'}>按住容器拖到时间轴，可插入对应轨道的<strong>上方 / 中间 / 下方</strong>。</p>
      </div>`;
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
     * 注意：时间轴 UI 从上到下渲染的是 doc.layers 的倒序，所以：
     *   - 'above'（屏幕上方）对应更靠前的渲染层（在 doc.layers 里插在目标之后）
     *   - 'below'（屏幕下方）对应更靠后的渲染层（在 doc.layers 里插在目标之前）
     *   - 'middle'（轴中间）插入到目标层位置并按鼠标水平 X 决定落点帧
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

    return { html, parsePayload, dropPlacement, categories: () => ITEMS.slice() };
  }

  MW.Features.Composer.createMediaBin = createMediaBin;
})();
