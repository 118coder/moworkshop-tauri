/* Layer: feature (composer)
 * Responsibility: 演出台可切换的 AE 速度曲线图形编辑器（Speed Graph Editor）：
 *                 按选中图层的变换属性绘制真实速度曲线、填充区、缓动切线手柄、影响率读数与同步播放头；
 *                 点击/拖拽手柄切换关键帧缓动曲线（单撤销点），与时间轴共享唯一关键帧真值。
 * Depends on: 注入的 esc / E (SceneEngine) / PT (PropTracks) / onChange / onSeek / remember
 * Exposes: MW.Features.Composer.createAeGraphEditor(ctx) ->
 *          { isOpen, toggle, prop, setProp, render, syncNeedle }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const PROPS = [
    ['x', '位置 X (px/s)'],
    ['y', '位置 Y (px/s)'],
    ['s', '缩放 (%/s)'],
    ['r', '旋转 (°/s)'],
    ['o', '不透明度 (%/s)'],
  ];

  const EASE_INFLUENCE = {
    '匀速': [0.01, 0.01],
    '平滑': [0.42, 0.58],
    '减速': [0.16, 0.78],
    '加速': [0.78, 0.16],
    '回弹': [0.34, 0.85],
    '弹跳': [0.22, 0.90],
    '定格': [0.99, 0.99],
  };

  function createAeGraphEditor(ctx = {}) {
    const esc = ctx.esc || ((v) => String(v == null ? '' : v));
    const E = ctx.E || MW.SceneEngine;
    let open = false;
    let activeProp = 'x';

    function sampleSeries(doc, layer, prop) {
      if (!doc || !layer || !E) return { keys: [], speeds: [], maxSpeed: 1, points: '' };
      const keys = Array.isArray(layer.keys) ? layer.keys.slice().sort((a, b) => a.t - b.t) : [];
      const n = Math.max(2, doc.n || 2);
      const fps = Math.max(1, doc.fps || 30);
      const samples = [];
      const step = Math.max(1, Math.floor(n / 120));
      let maxSpeed = 1;
      for (let t = 0; t < n; t += step) {
        const t2 = Math.min(n - 1, t + 1);
        const v1 = +(E.pose(layer, t)?.[prop] ?? 0);
        const v2 = +(E.pose(layer, t2)?.[prop] ?? 0);
        const dt = Math.max(1, t2 - t) / fps;
        const sp = Math.abs(v2 - v1) / dt;
        if (sp > maxSpeed) maxSpeed = sp;
        samples.push({ t, sp });
      }
      if (!samples.length || samples[samples.length - 1].t !== n - 1) {
        samples.push({ t: n - 1, sp: 0 });
      }
      return { keys, speeds: samples, maxSpeed, n, fps };
    }

    function autoPickProp(layer) {
      if (!layer || !Array.isArray(layer.keys) || layer.keys.length < 2) return activeProp;
      const curVals = new Set(layer.keys.map((k) => Math.round((+k[activeProp] || 0) * 10)));
      if (curVals.size > 1) return activeProp;
      for (const [p] of PROPS) {
        const vals = new Set(layer.keys.map((k) => Math.round((+k[p] || 0) * 10)));
        if (vals.size > 1) { activeProp = p; return p; }
      }
      return activeProp;
    }

    function render(pane, doc, layer, head) {
      if (!pane) return;
      pane.hidden = !open;
      if (!open) return;
      if (!doc || !layer) {
        pane.innerHTML = '<div class="cm-graph-empty">请先选择一个图层以查看速度曲线。</div>';
        return;
      }
      const p = autoPickProp(layer);
      const data = sampleSeries(doc, layer, p);
      const W = 860, H = 196, PAD_T = 20, PAD_B = 26, usableH = H - PAD_T - PAD_B;
      const xOf = (t) => (t / Math.max(1, data.n - 1)) * W;
      const yOf = (sp) => H - PAD_B - (sp / Math.max(1e-3, data.maxSpeed)) * usableH;

      const pathD = data.speeds.map((s, i) => `${i ? 'L' : 'M'} ${xOf(s.t).toFixed(1)} ${yOf(s.sp).toFixed(1)}`).join(' ');
      const areaD = data.speeds.length
        ? `${pathD} L ${xOf(data.speeds[data.speeds.length - 1].t).toFixed(1)} ${H - PAD_B} L ${xOf(data.speeds[0].t).toFixed(1)} ${H - PAD_B} Z`
        : '';

      const curveNames = Object.keys(E?.curves || EASE_INFLUENCE);
      const markers = data.keys.map((k) => {
        const x = xOf(k.t), y = H - PAD_B;
        const inf = EASE_INFLUENCE[k.e] || [0.33, 0.67];
        const isLin = k.e === '匀速';
        const hx = Math.min(W - 6, x + 28 + inf[1] * 26);
        const handle = isLin ? '' : `<line x1="${x.toFixed(1)}" y1="${y}" x2="${hx.toFixed(1)}" y2="${y}" class="cm-g-handle-line"/><circle cx="${hx.toFixed(1)}" cy="${y}" r="4" class="cm-g-handle"/>`;
        return `${handle}<rect x="${(x - 4.5).toFixed(1)}" y="${(y - 4.5).toFixed(1)}" width="9" height="9" class="cm-g-kf${isLin ? ' lin' : ' ease'}" data-g-kf="${k.t}" title="第 ${k.t} 帧 · ${esc(k.e || '平滑')}（点击切换缓动）"/>`;
      }).join('');

      const activeKey = data.keys.find((k) => k.t === head) || data.keys.find((k) => k.t <= head) || data.keys[0];
      const inf = EASE_INFLUENCE[activeKey?.e] || [0.33, 0.67];
      const infText = activeKey
        ? `当前缓动：${esc(activeKey.e || '平滑')} · 影响率 ${(inf[0] * 100).toFixed(0)}% / ${(inf[1] * 100).toFixed(0)}%`
        : '至少需要 2 个关键帧才能生成速度曲线';
      const maxLabel = data.maxSpeed > 1 ? Math.round(data.maxSpeed) : data.maxSpeed.toFixed(2);
      const nx = xOf(head);

      const propOpts = PROPS.map(([v, label]) => `<option value="${v}"${v === p ? ' selected' : ''}>${esc(label)}</option>`).join('');
      const easeOpts = curveNames.map((n) => `<option value="${esc(n)}"${n === (activeKey?.e || '平滑') ? ' selected' : ''}>${esc(n)}</option>`).join('');

      pane.innerHTML = `<div class="cm-graph-head">
          <b>图形编辑器 · ${esc(layer.name)}</b>
          <select id="cmGraphProp" aria-label="曲线属性">${propOpts}</select>
          <select id="cmGraphEase" aria-label="当前关键帧缓动"${data.keys.length ? '' : ' disabled'}>${easeOpts}</select>
          <span class="cm-graph-meta">${infText} · 峰值 ${maxLabel}/s</span>
          <span class="grow"></span>
          <button type="button" data-cm="graphClose" title="返回图层轨道视图">返回轨道</button>
        </div>
        <div class="cm-graph-canvas">
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="关键帧速度曲线">
            <g class="cm-g-grid">
              <line x1="0" y1="${PAD_T}" x2="${W}" y2="${PAD_T}"/>
              <line x1="0" y1="${(PAD_T + usableH * 0.33).toFixed(1)}" x2="${W}" y2="${(PAD_T + usableH * 0.33).toFixed(1)}"/>
              <line x1="0" y1="${(PAD_T + usableH * 0.66).toFixed(1)}" x2="${W}" y2="${(PAD_T + usableH * 0.66).toFixed(1)}"/>
              <line x1="0" y1="${H - PAD_B}" x2="${W}" y2="${H - PAD_B}"/>
            </g>
            ${areaD ? `<path d="${areaD}" class="cm-g-area"/>` : ''}
            ${pathD ? `<path d="${pathD}" class="cm-g-curve"/>` : ''}
            ${markers}
            <line x1="${nx.toFixed(1)}" y1="0" x2="${nx.toFixed(1)}" y2="${H}" class="cm-g-needle" data-g-needle/>
          </svg>
        </div>`;

      const propSel = pane.querySelector('#cmGraphProp');
      if (propSel) propSel.onchange = () => { activeProp = propSel.value; if (ctx.onRefresh) ctx.onRefresh(); };
      const easeSel = pane.querySelector('#cmGraphEase');
      if (easeSel) easeSel.onchange = () => {
        if (!activeKey || layer.lock) return;
        if (ctx.remember) ctx.remember();
        activeKey.e = easeSel.value;
        if (ctx.onChange) ctx.onChange();
      };
      pane.querySelectorAll('[data-g-kf]').forEach((el) => {
        el.onclick = () => {
          const t = +el.dataset.gKf;
          const k = (layer.keys || []).find((x) => x.t === t);
          if (!k || layer.lock) return;
          if (ctx.onSeek) ctx.onSeek(t);
          if (ctx.remember) ctx.remember();
          const list = curveNames.length ? curveNames : ['匀速', '平滑', '减速', '加速'];
          k.e = list[(list.indexOf(k.e || '平滑') + 1) % list.length];
          if (ctx.onChange) ctx.onChange();
        };
      });
    }

    function syncNeedle(pane, doc, head) {
      if (!open || !pane || !doc) return;
      const line = pane.querySelector('[data-g-needle]');
      if (!line) return;
      const x = (head / Math.max(1, (doc.n || 2) - 1)) * 860;
      line.setAttribute('x1', x.toFixed(1));
      line.setAttribute('x2', x.toFixed(1));
    }

    return {
      isOpen: () => open,
      toggle(v) { open = v === undefined ? !open : !!v; return open; },
      prop: () => activeProp,
      setProp(p) { if (PROPS.some(([k]) => k === p)) activeProp = p; },
      render,
      syncNeedle,
    };
  }

  MW.Features.Composer.createAeGraphEditor = createAeGraphEditor;
})();
