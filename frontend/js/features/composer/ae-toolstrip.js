/* Layer: feature (composer)
 * Responsibility: 演出台 AE 专用工具带（V 选择 / H 手形 / Z 缩放 / W 旋转 / Y 锚点 / G 调整层 / Ctrl+T 文字）、
 *                 合成面包屑与元信息、以及视口叠加开关（安全区 / 透明网格 / 运动路径）。
 * Depends on: 注入的 esc / icon / onTool / onAction / onOverlay / getMeta
 * Exposes: MW.Features.Composer.createAeToolstrip(ctx) ->
 *          { html, tool, setTool, overlays, toggleOverlay, syncViewport, handleKey, reset }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const TOOLS = [
    { id: 'select', key: 'V', label: '选择工具', icon: 'mouse-pointer' },
    { id: 'hand', key: 'H', label: '手形平移工具', icon: 'hand' },
    { id: 'zoom', key: 'Z', label: '缩放工具（点击放大，Alt+点击缩小）', icon: 'zoom-in' },
    { sep: true },
    { id: 'rotate', key: 'W', label: '旋转工具', icon: 'rotate-cw' },
    { id: 'anchor', key: 'Y', label: '锚点与参考线工具', icon: 'crosshair' },
    { sep: true },
    { id: 'adjust', key: 'G', label: '添加调整图层', icon: 'layers', action: 'adjustLayer' },
    { id: 'text', key: 'Ctrl+T', label: '添加文字图层', icon: 'text', action: 'add:文字' },
  ];

  // 内联极简 16px SVG 兜底（避免依赖未登记的图标 id）
  const PATHS = {
    'mouse-pointer': '<path d="M5 3l14 9-7 1.2L8.8 20z"/>',
    'hand': '<path d="M9 11V5a1.5 1.5 0 0 1 3 0v6m0-2V4a1.5 1.5 0 0 1 3 0v5m0-1V6a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6h-2a5 5 0 0 1-5-5v-3a1.5 1.5 0 0 1 3 0"/>',
    'zoom-in': '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>',
    'rotate-cw': '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    'crosshair': '<circle cx="12" cy="12" r="5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
    'layers': '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
    'text': '<path d="M5 6h14M12 6v13M9 19h6"/>',
  };

  function svgOf(name) {
    const p = PATHS[name] || '';
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
  }

  function createAeToolstrip(ctx = {}) {
    const esc = ctx.esc || ((v) => String(v == null ? '' : v));
    let activeTool = 'select';
    const ov = { safe: true, grid: false, path: true };

    function setTool(id) {
      if (!['select', 'hand', 'zoom', 'rotate', 'anchor'].includes(id)) return activeTool;
      activeTool = id;
      if (ctx.onTool) ctx.onTool(activeTool);
      return activeTool;
    }

    function toggleOverlay(name) {
      if (!(name in ov)) return false;
      ov[name] = !ov[name];
      if (ctx.onOverlay) ctx.onOverlay(name, ov[name]);
      return ov[name];
    }

    function syncViewport(root) {
      if (!root) return;
      root.dataset.aeTool = activeTool;
      const stage = root.querySelector('#cmStage');
      if (stage) {
        stage.classList.toggle('cm-show-safe', ov.safe);
        stage.classList.toggle('cm-show-grid', ov.grid);
        stage.classList.toggle('cm-hide-path', !ov.path);
      }
      for (const b of root.querySelectorAll('[data-cm^="aeTool:"]')) {
        const id = b.dataset.cm.slice(7);
        const on = id === activeTool;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
      for (const b of root.querySelectorAll('[data-cm^="aeOv:"]')) {
        const key = b.dataset.cm.slice(5);
        const on = !!ov[key];
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
    }

    function html(meta = {}) {
      const name = esc(meta.name || '未命名演出');
      const res = esc(meta.res || '1920×1080');
      const fps = Number.isFinite(+meta.fps) ? +meta.fps : 30;
      const dur = esc(meta.dur || '0.00s');
      const layerCount = Number.isFinite(+meta.layers) ? +meta.layers : 0;
      const btns = TOOLS.map((t) => {
        if (t.sep) return '<i class="cm-ts-sep" aria-hidden="true"></i>';
        const cmd = t.action ? t.action : 'aeTool:' + t.id;
        const on = !t.action && t.id === activeTool;
        return `<button type="button" class="cm-ts-btn${on ? ' on' : ''}" data-cm="${esc(cmd)}" title="${esc(t.label)} (${esc(t.key)})" aria-label="${esc(t.label)}" aria-pressed="${t.action ? 'false' : String(on)}">${svgOf(t.icon)}</button>`;
      }).join('');
      return `<div class="cm-ts-tools" role="toolbar" aria-label="AE 合成工具">${btns}</div>
        <i class="cm-ts-sep" aria-hidden="true"></i>
        <div class="cm-ts-crumb"><button type="button" class="cm-ts-link" data-cm="page:rack" title="回到容器总览">容器总览</button><span>▸</span><b>${name} [合成]</b></div>
        <span class="cm-ts-meta">${res} · ${fps}fps · ${dur} · ${layerCount} 层</span>
        <span class="grow"></span>
        <button type="button" class="cm-ts-ov${ov.safe ? ' on' : ''}" data-cm="aeOv:safe" aria-pressed="${ov.safe}" title="切换标题/动作安全区">安全区</button>
        <button type="button" class="cm-ts-ov${ov.grid ? ' on' : ''}" data-cm="aeOv:grid" aria-pressed="${ov.grid}" title="切换透明棋盘格底">透明格</button>
        <button type="button" class="cm-ts-ov${ov.path ? ' on' : ''}" data-cm="aeOv:path" aria-pressed="${ov.path}" title="切换贝塞尔运动路径">路径</button>`;
    }

    function handleKey(e) {
      if (!e) return false;
      const k = String(e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 't') {
        if (ctx.onAction) ctx.onAction('add:文字');
        return true;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
      if (k === 'v') { setTool('select'); return true; }
      if (k === 'h') { setTool('hand'); return true; }
      if (k === 'z') { setTool('zoom'); return true; }
      if (k === 'w') { setTool('rotate'); return true; }
      if (k === 'y') { setTool('anchor'); return true; }
      if (k === 'g') { if (ctx.onAction) ctx.onAction('adjustLayer'); return true; }
      return false;
    }

    function reset() { activeTool = 'select'; }

    return { html, tool: () => activeTool, setTool, overlays: () => ({ ...ov }), toggleOverlay, syncViewport, handleKey, reset };
  }

  MW.Features.Composer.createAeToolstrip = createAeToolstrip;
})();
