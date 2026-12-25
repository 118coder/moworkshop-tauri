/* Layer: feature (composer)
 * Responsibility: 演出台 AE 图形编辑器（Speed Graph 速度图 / Value Graph 值图 双模式）：
 *                 - 读取独立属性轨道（PropTracks）与旧联合关键帧（layer.keys），支持变换属性与已挂载/自身效果数值参数。
 *                 - 绘制真实速度曲线或值曲线、Y 轴刻度、工作区阴影、缓动切线手柄、同步播放头；
 *                 - 值图模式下支持直接上下拖动关键帧修改数值（单次撤销，同步时间轴与画布）；
 *                 - 缓动统一在时间轴/图形编辑器关键帧右键菜单设置（不设冗余 #cmGraphEase 下拉）。
 * Depends on: 注入的 esc / E (SceneEngine) / PT (PropTracks) / getLocalEffects / getDefs / getWorkArea / remember / onSeek / onRefresh
 * Exposes: MW.Features.Composer.createAeGraphEditor(ctx) ->
 *          { isOpen, toggle, prop, setProp, mode, setMode, render, syncNeedle }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const BASE_PROPS = [
    { token: 'p:x', kind: 'prop', prop: 'x', label: '位置 X', unit: 'px' },
    { token: 'p:y', kind: 'prop', prop: 'y', label: '位置 Y', unit: 'px' },
    { token: 'p:s', kind: 'prop', prop: 's', label: '缩放', unit: '%' },
    { token: 'p:r', kind: 'prop', prop: 'r', label: '旋转', unit: '°' },
    { token: 'p:o', kind: 'prop', prop: 'o', label: '不透明度', unit: '%' },
  ];

  // 与 SceneEngine.curves 的真实键名严格对齐
  const EASE_INFLUENCE = {
    '匀速': [0.01, 0.01],
    '平滑': [0.42, 0.58],
    '加速': [0.78, 0.16],
    '减速': [0.16, 0.78],
    '急停': [0.90, 0.18],
    '弹跳': [0.22, 0.90],
    '保持': [0.99, 0.99],
  };

  function createAeGraphEditor(ctx = {}) {
    const esc = ctx.esc || ((v) => String(v == null ? '' : v));
    const E = ctx.E || MW.SceneEngine;
    const PT = ctx.PT || MW.Features?.Scene?.PropTracks;
    let open = false;
    let activeToken = 'p:x';
    let mode = 'speed'; // 'speed' | 'value'
    let dragState = null;

    function propOptionsFor(layer) {
      const list = BASE_PROPS.map((p) => ({ ...p, owner: layer }));
      if (!layer) return list;
      const defs = typeof ctx.getDefs === 'function' ? ctx.getDefs() : new Map();
      const addOwnerParams = (owner, prefix) => {
        if (!owner || owner.type !== '效果') return;
        const fields = owner.fx === 'adjust.layer'
          ? (E?.adjustFields || [])
          : [...(defs.get(owner.fx)?.macroParams || []), ...(defs.get(owner.fx)?.params || [])]
              .filter((p) => p && !p.options && !['color', 'text'].includes(p.type) && !['target', 'text', 'dur', 'frames', 'src'].includes(p.key));
        for (const f of fields) {
          list.push({
            token: `k:${owner.id}:${f.key}`,
            kind: 'param',
            owner,
            paramKey: f.key,
            label: prefix ? `${prefix} · ${f.name || f.key}` : (f.name || f.key),
            unit: f.unit || '',
          });
        }
      };
      addOwnerParams(layer, '');
      const local = typeof ctx.getLocalEffects === 'function' ? (ctx.getLocalEffects(layer.id) || []) : [];
      for (const fx of local) addOwnerParams(fx, fx.name || fx.fx);
      return list;
    }

    function resolveDesc(layer, options) {
      let hit = options.find((o) => o.token === activeToken);
      if (hit) return hit;
      // 兼容旧代码只传 'x'/'y'
      hit = options.find((o) => o.prop === activeToken);
      if (hit) { activeToken = hit.token; return hit; }
      activeToken = 'p:x';
      return options[0] || { ...BASE_PROPS[0], owner: layer };
    }

    function readVal(desc, t) {
      if (!desc || !desc.owner || !E) return 0;
      const k = E.pose(desc.owner, t);
      if (desc.kind === 'prop') return +(k?.[desc.prop] ?? 0);
      if (k?.v && k.v[desc.paramKey] != null) return +k.v[desc.paramKey] || 0;
      const raw = desc.owner.p ? desc.owner.p[desc.paramKey] : 0;
      return Number.isFinite(+raw) ? +raw : 0;
    }

    function keysOf(desc) {
      if (!desc || !desc.owner) return [];
      const owner = desc.owner;
      const track = PT?.entryOf ? PT.entryOf(owner, desc.kind === 'prop' ? desc.prop : null, desc.kind === 'param' ? desc.paramKey : null) : null;
      if (track && Array.isArray(track.keys) && track.keys.length) {
        return track.keys.slice().sort((a, b) => a.t - b.t).map((k) => ({ t: k.t, v: +k.v, e: k.e || '平滑', isTrack: true, ref: k }));
      }
      const legacy = Array.isArray(owner.keys) ? owner.keys.slice().sort((a, b) => a.t - b.t) : [];
      if (desc.kind === 'prop') {
        return legacy.map((k) => ({ t: k.t, v: +(k[desc.prop] ?? 0), e: k.e || '平滑', isTrack: false, ref: k }));
      }
      return legacy.filter((k) => k.v && k.v[desc.paramKey] != null).map((k) => ({ t: k.t, v: +(k.v[desc.paramKey] ?? 0), e: k.e || '平滑', isTrack: false, ref: k }));
    }

    function autoPickProp(layer, options) {
      const cur = resolveDesc(layer, options);
      const curKeys = keysOf(cur);
      if (curKeys.length >= 2 && new Set(curKeys.map((k) => Math.round(k.v * 10))).size > 1) return cur;
      for (const opt of options) {
        const ks = keysOf(opt);
        if (ks.length >= 2 && new Set(ks.map((k) => Math.round(k.v * 10))).size > 1) {
          activeToken = opt.token;
          return opt;
        }
      }
      return cur;
    }

    function sampleSeries(doc, desc) {
      const keys = keysOf(desc);
      const n = Math.max(2, doc.n || 2);
      const fps = Math.max(1, doc.fps || 30);
      const step = Math.max(1, Math.floor(n / 140));
      const samples = [];
      let maxSpeed = 1, minVal = Infinity, maxVal = -Infinity;
      for (let t = 0; t < n; t += step) {
        const v1 = readVal(desc, t);
        const t2 = Math.min(n - 1, t + 1);
        const v2 = readVal(desc, t2);
        const dt = Math.max(1, t2 - t) / fps;
        const sp = Math.abs(v2 - v1) / dt;
        if (sp > maxSpeed) maxSpeed = sp;
        if (v1 < minVal) minVal = v1;
        if (v1 > maxVal) maxVal = v1;
        samples.push({ t, v: v1, sp });
      }
      if (!samples.length || samples[samples.length - 1].t !== n - 1) {
        const vLast = readVal(desc, n - 1);
        if (vLast < minVal) minVal = vLast;
        if (vLast > maxVal) maxVal = vLast;
        samples.push({ t: n - 1, v: vLast, sp: 0 });
      }
      for (const k of keys) {
        if (k.v < minVal) minVal = k.v;
        if (k.v > maxVal) maxVal = k.v;
      }
      if (!Number.isFinite(minVal)) { minVal = 0; maxVal = 100; }
      const span = Math.max(1, maxVal - minVal);
      const pad = span * 0.14;
      return { keys, samples, maxSpeed, minV: minVal - pad, maxV: maxVal + pad, n, fps };
    }

    function fmtNum(v) {
      return Math.abs(v) >= 100 ? String(Math.round(v)) : (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
    }

    function render(pane, doc, layer, head) {
      if (!pane) return;
      pane.hidden = !open;
      if (!open) return;
      if (!doc || !layer) {
        pane.innerHTML = '<div class="cm-graph-empty">请先选择一个图层以查看速度 / 值曲线。</div>';
        return;
      }
      const options = propOptionsFor(layer);
      const desc = autoPickProp(layer, options);
      const data = sampleSeries(doc, desc);
      const W = 860, H = 196, PAD_L = 8, PAD_R = 10, PAD_T = 18, PAD_B = 22;
      const plotW = W - PAD_L - PAD_R, usableH = H - PAD_T - PAD_B;
      const xOf = (t) => PAD_L + (t / Math.max(1, data.n - 1)) * plotW;
      const ySpeed = (sp) => H - PAD_B - (sp / Math.max(1e-3, data.maxSpeed)) * usableH;
      const yValue = (v) => H - PAD_B - ((v - data.minV) / Math.max(1e-3, data.maxV - data.minV)) * usableH;
      const yOf = mode === 'value' ? yValue : (s) => ySpeed(s);

      const wa = typeof ctx.getWorkArea === 'function' ? ctx.getWorkArea(doc) : null;
      let waRect = '';
      if (wa) {
        const x1 = xOf(wa.in), x2 = xOf(Math.min(data.n - 1, wa.out));
        waRect = `<rect x="0" y="${PAD_T}" width="${Math.max(0, x1).toFixed(1)}" height="${usableH}" class="cm-g-outside"/>
                  <rect x="${x2.toFixed(1)}" y="${PAD_T}" width="${Math.max(0, W - x2).toFixed(1)}" height="${usableH}" class="cm-g-outside"/>`;
      }

      const pathD = data.samples.map((s, i) => `${i ? 'L' : 'M'} ${xOf(s.t).toFixed(1)} ${yOf(mode === 'value' ? s.v : s.sp).toFixed(1)}`).join(' ');
      const areaD = data.samples.length && mode === 'speed'
        ? `${pathD} L ${xOf(data.samples[data.samples.length - 1].t).toFixed(1)} ${H - PAD_B} L ${xOf(data.samples[0].t).toFixed(1)} ${H - PAD_B} Z`
        : '';

      const hasMotion = data.keys.length >= 2;
      const markers = data.keys.map((k, idx) => {
        const x = xOf(k.t);
        const y = mode === 'value' ? yValue(k.v) : (H - PAD_B);
        const inf = EASE_INFLUENCE[k.e] || [0.33, 0.67];
        const isLin = k.e === '匀速';
        // 只有 >=2 个关键帧时才绘制缓动切线手柄，避免单关键帧拖出一根无意义横线
        const showHandle = hasMotion && !isLin && idx < data.keys.length - 1;
        const hx = Math.min(W - 8, x + 22 + inf[1] * 26);
        const handle = showHandle
          ? `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${hx.toFixed(1)}" y2="${y.toFixed(1)}" class="cm-g-handle-line"/><circle cx="${hx.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" class="cm-g-handle"/>`
          : '';
        const tip = mode === 'value'
          ? `第 ${k.t} 帧 · ${fmtNum(k.v)}${desc.unit} · ${esc(k.e)}（上下拖动改数值，右键改缓动）`
          : `第 ${k.t} 帧 · ${esc(k.e)}（点击定位，右键改缓动）`;
        return `${handle}<rect x="${(x - 4.5).toFixed(1)}" y="${(y - 4.5).toFixed(1)}" width="9" height="9" class="cm-g-kf${isLin ? ' lin' : ' ease'}${mode === 'value' ? ' is-val' : ''}" data-g-kf="${k.t}" data-g-owner="${desc.owner.id}" data-g-token="${esc(desc.token)}" title="${tip}"/>`;
      }).join('');

      const activeKey = data.keys.find((k) => k.t === head) || [...data.keys].reverse().find((k) => k.t <= head) || data.keys[0];
      const inf = EASE_INFLUENCE[activeKey?.e] || [0.33, 0.67];
      const infText = hasMotion
        ? `当前缓动：${esc(activeKey?.e || '平滑')} · 影响率 ${(inf[0] * 100).toFixed(0)}% / ${(inf[1] * 100).toFixed(0)}%`
        : '至少需要 2 个关键帧才能生成运动曲线';
      const yTop = mode === 'value' ? fmtNum(data.maxV) : fmtNum(data.maxSpeed);
      const yMid = mode === 'value' ? fmtNum((data.minV + data.maxV) / 2) : fmtNum(data.maxSpeed / 2);
      const yBot = mode === 'value' ? fmtNum(data.minV) : '0';
      const nx = xOf(head);

      const propOpts = options.map((o) => `<option value="${esc(o.token)}"${o.token === desc.token ? ' selected' : ''}>${esc(o.label)}${o.unit ? ` (${o.unit}${mode === 'speed' ? '/s' : ''})` : ''}</option>`).join('');
      const metaRight = mode === 'value' ? '值图：可上下拖动关键帧 · 右键改缓动' : `峰值 ${yTop}${desc.unit}/s · 右键改缓动`;

      pane.innerHTML = `<div class="cm-graph-head">
          <b>图形编辑器 · ${esc(layer.name)}</b>
          <select id="cmGraphProp" aria-label="曲线属性">${propOpts}</select>
          <span class="cm-graph-modes" role="group" aria-label="曲线模式">
            <button type="button" class="${mode === 'speed' ? 'on' : ''}" data-g-mode="speed">速度图</button>
            <button type="button" class="${mode === 'value' ? 'on' : ''}" data-g-mode="value">值图</button>
          </span>
          <span class="cm-graph-meta">${infText} · ${metaRight}</span>
          <span class="grow"></span>
          <button type="button" data-cm="graphClose" title="返回图层轨道视图">返回轨道</button>
        </div>
        <div class="cm-graph-canvas">
          <div class="cm-g-ylabels" aria-hidden="true"><span>${esc(yTop)}</span><span>${esc(yMid)}</span><span>${esc(yBot)}</span></div>
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${mode === 'value' ? '关键帧数值曲线' : '关键帧速度曲线'}">
            ${waRect}
            <g class="cm-g-grid">
              <line x1="${PAD_L}" y1="${PAD_T}" x2="${W - PAD_R}" y2="${PAD_T}"/>
              <line x1="${PAD_L}" y1="${(PAD_T + usableH * 0.5).toFixed(1)}" x2="${W - PAD_R}" y2="${(PAD_T + usableH * 0.5).toFixed(1)}"/>
              <line x1="${PAD_L}" y1="${H - PAD_B}" x2="${W - PAD_R}" y2="${H - PAD_B}"/>
            </g>
            ${areaD ? `<path d="${areaD}" class="cm-g-area"/>` : ''}
            ${hasMotion && pathD ? `<path d="${pathD}" class="cm-g-curve"/>` : ''}
            ${markers}
            <line x1="${nx.toFixed(1)}" y1="${PAD_T - 4}" x2="${nx.toFixed(1)}" y2="${H - PAD_B + 4}" class="cm-g-needle" data-g-needle data-pad-l="${PAD_L}" data-plot-w="${plotW}"/>
          </svg>
        </div>`;

      const propSel = pane.querySelector('#cmGraphProp');
      if (propSel) propSel.onchange = () => { activeToken = propSel.value; if (ctx.onRefresh) ctx.onRefresh(); };
      pane.querySelectorAll('[data-g-mode]').forEach((b) => {
        b.onclick = () => { mode = b.dataset.gMode; if (ctx.onRefresh) ctx.onRefresh(); };
      });
      pane.querySelectorAll('[data-g-kf]').forEach((el) => {
        el.onclick = () => {
          if (dragState?.moved) return;
          const t = +el.dataset.gKf;
          if (ctx.onSeek) ctx.onSeek(t);
        };
        if (mode === 'value' && !desc.owner.lock) {
          el.onpointerdown = (ev) => {
            if (ev.button !== 0) return;
            ev.preventDefault();
            ev.stopPropagation();
            const svg = pane.querySelector('svg');
            const sr = svg.getBoundingClientRect();
            const t = +el.dataset.gKf;
            const kObj = data.keys.find((x) => x.t === t);
            if (!kObj) return;
            dragState = {
              id: ev.pointerId,
              y0: ev.clientY,
              v0: kObj.v,
              minV: data.minV,
              maxV: data.maxV,
              pxH: Math.max(40, sr.height * (usableH / H)),
              desc,
              kObj,
              moved: false,
            };
            const onMove = (me) => {
              const d = dragState;
              if (!d || me.pointerId !== d.id) return;
              const dy = d.y0 - me.clientY;
              if (!d.moved && Math.abs(dy) < 3) return;
              if (!d.moved) { d.moved = true; ctx.remember?.(); }
              const nv = Math.round((d.v0 + (dy / d.pxH) * (d.maxV - d.minV)) * 100) / 100;
              if (d.kObj.isTrack) {
                d.kObj.ref.v = nv;
              } else if (d.desc.kind === 'prop') {
                d.kObj.ref[d.desc.prop] = nv;
              } else if (d.kObj.ref.v) {
                d.kObj.ref.v[d.desc.paramKey] = nv;
              }
              render(pane, doc, layer, t);
              ctx.onSeek?.(t);
            };
            const onUp = () => {
              const moved = dragState?.moved;
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
              window.removeEventListener('pointercancel', onUp);
              setTimeout(() => { dragState = null; }, 0);
              if (moved) ctx.onChange?.();
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onUp);
          };
        }
      });
    }

    function syncNeedle(pane, doc, head) {
      if (!open || !pane || !doc) return;
      const line = pane.querySelector('[data-g-needle]');
      if (!line) return;
      const padL = Number(line.dataset.padL) || 8;
      const plotW = Number(line.dataset.plotW) || 842;
      const x = padL + (head / Math.max(1, (doc.n || 2) - 1)) * plotW;
      line.setAttribute('x1', x.toFixed(1));
      line.setAttribute('x2', x.toFixed(1));
    }

    return {
      isOpen: () => open,
      toggle(v) { open = v === undefined ? !open : !!v; return open; },
      prop: () => activeToken,
      setProp(p) { activeToken = String(p || 'p:x').includes(':') ? String(p) : 'p:' + p; },
      mode: () => mode,
      setMode(m) { if (m === 'speed' || m === 'value') mode = m; },
      render,
      syncNeedle,
    };
  }

  MW.Features.Composer.createAeGraphEditor = createAeGraphEditor;
})();
