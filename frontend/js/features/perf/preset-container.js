/* Layer: feature (perf)
 * Responsibility: 把任意单效果/内置预设无损包装为可自由调整的 `<compose>` v2 参数化容器
 *                 （带 controls 外部滑块与 regions 固定/伸缩区域，天然封闭作用域不污染时间轴）。
 * Depends on: none (pure data transform).
 * Exposes: MW.Features.Perf.buildPresetContainer({ id, name, def, params, fps, bgSrc, charSrc }) -> composeDoc
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  const EXPOSE_KEYS = ['amount', 'strength', 'dur', 'frames', 'hold', 'color', 'soft', 'size', 'dir', 'ease', 'radius', 'text', 'emo'];

  function pickDuration(def, params) {
    const rawDur = Number(params && (params.dur ?? params.frames));
    const base = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur)
      : Number(def && def.defaultDur) > 0 ? Math.round(Number(def.defaultDur))
        : 45;
    if (def && def.id === 'curtain.blink') {
      const hold = Math.max(0, Math.round(Number((params && params.hold) ?? 6)));
      return Math.max(12, base * 2 + hold);
    }
    if (def && def.id === 'curtain.closeopen') {
      const hold = Math.max(0, Math.round(Number((params && params.hold) ?? 12)));
      return Math.max(16, base * 2 + hold);
    }
    return Math.max(10, Math.min(600, base));
  }

  function buildControls(layerId, def, params) {
    const out = [];
    const paramDefs = [].concat((def && def.macroParams) || [], (def && def.params) || []);
    for (const p of paramDefs) {
      if (!p || !p.key || !EXPOSE_KEYS.includes(p.key)) continue;
      if (out.length >= 6) break;
      const val = params && params[p.key] != null ? params[p.key] : p.default;
      const ctrl = {
        id: `ctrl-${p.key}`,
        layer: layerId,
        param: p.key,
        label: p.name || p.key,
        type: p.type === 'color' ? 'color' : (p.type === 'enum' || p.type === 'select') ? 'select' : (p.type === 'text' || p.type === 'string') ? 'text' : 'number',
        value: val != null ? val : '',
      };
      if (ctrl.type === 'number') {
        if (Number.isFinite(Number(p.min))) ctrl.min = Number(p.min);
        if (Number.isFinite(Number(p.max))) ctrl.max = Number(p.max);
        if (Number.isFinite(Number(p.step))) ctrl.step = Number(p.step);
      }
      if (ctrl.type === 'select' && Array.isArray(p.options)) ctrl.options = p.options.slice();
      out.push(ctrl);
    }
    return out;
  }

  /**
   * 构造一个标准 `<compose>` v2 文档（不含 DOM 副作用）。
   * 单效果层严格限制在 `[0, total]` 内，不改动外层舞台的持久基线。
   */
  function buildPresetContainer({ id, name, def, params, fps, bgSrc, charSrc } = {}) {
    const fxId = (def && def.id) || String(id || 'fx.flash');
    const safeParams = Object.assign({}, params || {});
    const total = pickDuration(def, safeParams);
    const frameRate = Number.isFinite(Number(fps)) && Number(fps) > 0 ? Math.round(Number(fps)) : 30;
    const isAct = fxId.startsWith('act.');
    const isTitle = fxId.startsWith('text.') || !!(def && def.tag === 'title');
    const title = String(name || (def && def.name) || '参数化演出容器').trim();

    const layers = [];
    let nextId = 1;
    const bgId = nextId++;
    layers.push({
      id: bgId,
      uid: `slot-bg-${bgId}`,
      name: '背景容器',
      type: '场景',
      src: bgSrc || 'bg:street',
      slot: 'background',
      a: 0,
      b: total,
      p: {},
      keys: [{ t: 0, x: 960, y: 540, s: 100, r: 0, o: 100, e: '平滑' }],
    });

    let targetId = bgId;
    if (isAct) {
      targetId = nextId++;
      layers.push({
        id: targetId,
        uid: `slot-char-${targetId}`,
        name: '角色容器',
        type: '角色',
        src: charSrc || 'liu-normal',
        slot: 'current_diff',
        a: 0,
        b: total,
        p: {},
        keys: [
          { t: 0, x: 960, y: 580, s: 100, r: 0, o: 100, e: '平滑' },
          { t: Math.max(0, total - 1), x: 960, y: 580, s: 100, r: 0, o: 100, e: '平滑' },
        ],
      });
    }

    const fxLayerId = nextId++;
    const fxLayer = {
      id: fxLayerId,
      uid: `fx-${fxLayerId}`,
      name: title,
      type: isTitle ? '文字' : '效果',
      src: isTitle ? String(safeParams.text || '在这里输入文字') : '',
      fx: fxId,
      target: isAct ? targetId : 0,
      a: 0,
      b: total,
      p: safeParams,
      keys: [{ t: 0, x: 960, y: isTitle ? Number(safeParams.y || 540) : 540, s: 100, r: 0, o: 100, e: '平滑' }],
    };
    layers.push(fxLayer);

    const headLen = Math.min(8, Math.floor(total / 4));
    const tailLen = Math.min(8, Math.floor(total / 4));
    return {
      version: 2,
      schemaVersion: 2,
      docId: `container-${fxId.replace(/[^a-zA-Z0-9_-]/g, '-')}`,
      name: title,
      fps: frameRate,
      avoid: false,
      layers,
      controls: buildControls(fxLayerId, def, safeParams),
      regions: {
        head: headLen,
        tail: tailLen,
        mode: 'stretch',
      },
    };
  }

  MW.Features.Perf.buildPresetContainer = buildPresetContainer;
})();
