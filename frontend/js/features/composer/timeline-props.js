/* Layer: feature (composer)
 * Responsibility: 仿 AE 容器时间轴的逐属性展开行：属性描述（位置/缩放/旋转/不透明度/已挂载特效参数）、
 *                 小时钟状态、值输入与关键帧点渲染；同时提供轨道开关/冻结的纯数据操作。
 * Depends on: 注入的 MW、esc、E（SceneEngine）、PT（PropTracks）、defs、localEffects、timePos、displayTime
 * Exposes: MW.Features.Composer.createTimelineProps(ctx) ->
 *          { propsFor, tokenOf, parseToken, valueOf, isAnimated, rowsHTML, seed, freeze, legacyTimes }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  function createTimelineProps(ctx) {
    const { esc, E, PT, timePos, displayTime } = ctx;
    const defs = typeof ctx.defs === 'function' ? ctx.defs : () => ctx.defs || new Map();
    const localEffects = typeof ctx.localEffects === 'function' ? ctx.localEffects : () => [];

    const TRANSFORM = [
      { prop: 'x', label: '位置 X', min: -9999, max: 9999, step: 1 },
      { prop: 'y', label: '位置 Y', min: -9999, max: 9999, step: 1 },
      { prop: 's', label: '缩放 %', min: 0, max: 1000, step: 1 },
      { prop: 'r', label: '旋转 °', min: -3600, max: 3600, step: 1 },
      { prop: 'o', label: '不透明度 %', min: 0, max: 100, step: 1 },
    ];

    function numericDefs(owner) {
      if (!owner) return [];
      if (owner.type === '效果') {
        if (owner.fx === 'adjust.layer') return (E.adjustFields || []).map((f) => ({ ...f }));
        const def = defs().get(owner.fx);
        if (!def) return [];
        return [...(def.macroParams || []), ...(def.params || [])]
          .filter((p) => p && !p.options && !['color', 'text'].includes(p.type) && !['target', 'text', 'dur', 'frames', 'src', 'x', 'y'].includes(p.key))
          .map((p) => ({ key: p.key, name: p.name, min: Number.isFinite(+p.min) ? +p.min : -9999, max: Number.isFinite(+p.max) ? +p.max : 9999, step: p.step || 1, def: p.default }));
      }
      if (owner.type === '视频') return [
        { key: 'volume', name: '音量 %', min: 0, max: 100, step: 1, def: 100 },
        { key: 'rate', name: '播放速度', min: .25, max: 4, step: .05, def: 1 },
      ];
      return [];
    }

    function propsFor(layer) {
      if (!layer) return [];
      const out = TRANSFORM.map((p) => ({ kind: 'prop', owner: layer, prop: p.prop, label: p.label, name: p.label, min: p.min, max: p.max, step: p.step }));
      for (const f of numericDefs(layer)) {
        out.push({ kind: 'param', owner: layer, paramKey: f.key, label: f.name, name: f.name, min: f.min, max: f.max, step: f.step, def: f.def });
      }
      for (const fx of localEffects(layer.id) || []) {
        for (const f of numericDefs(fx)) {
          out.push({ kind: 'param', owner: fx, paramKey: f.key, label: fx.name + ' · ' + f.name, name: f.name, min: f.min, max: f.max, step: f.step, def: f.def, mounted: true });
        }
      }
      return out;
    }

    function tokenOf(desc) {
      return desc.kind === 'prop' ? 'p:' + desc.prop : 'k:' + desc.paramKey;
    }
    function parseToken(token) {
      const s = String(token || '');
      if (s.startsWith('p:')) return { kind: 'prop', prop: s.slice(2) };
      if (s.startsWith('k:')) return { kind: 'param', paramKey: s.slice(2) };
      return null;
    }

    function valueOf(desc, at) {
      const owner = desc.owner;
      const k = E.pose(owner, at);
      if (desc.kind === 'prop') return +k[desc.prop] || 0;
      if (k.v && k.v[desc.paramKey] != null) return +k.v[desc.paramKey] || 0;
      const raw = owner.p ? owner.p[desc.paramKey] : null;
      if (raw != null && raw !== '' && Number.isFinite(+raw)) return +raw;
      return desc.def != null && Number.isFinite(+desc.def) ? +desc.def : 0;
    }

    function legacyTimes(desc) {
      const owner = desc.owner;
      if (!owner || !Array.isArray(owner.keys)) return [];
      if (desc.kind === 'prop') return owner.keys.length > 1 ? owner.keys.map((k) => k.t) : [];
      return owner.keys.filter((k) => k.v && k.v[desc.paramKey] != null).map((k) => k.t);
    }
    function isAnimated(desc) {
      if (PT.has(desc.owner, desc.prop, desc.paramKey)) return true;
      return legacyTimes(desc).length > 0;
    }

    /** 码表从关到开：把旧联合关键帧里该属性换算为独立轨道（保留原动作）；没有旧动作就记当前值。 */
    function seed(desc, at) {
      const owner = desc.owner, pt = desc.prop, pk = desc.paramKey;
      if (PT.has(owner, pt, pk)) return;
      let seeded = false;
      if (desc.kind === 'prop') {
        if (Array.isArray(owner.keys) && owner.keys.length > 1) {
          for (const k of owner.keys) PT.setKey(owner, pt, null, k.t, +k[pt] || 0, k.e || '平滑', E.newId);
          seeded = true;
        }
        if (!seeded) PT.setKey(owner, pt, null, at, valueOf(desc, at), '平滑', E.newId);
      } else {
        const base = (owner.keys || []).filter((k) => k.v && k.v[pk] != null);
        if (base.length) {
          for (const k of base) PT.setKey(owner, null, pk, k.t, +k.v[pk] || 0, k.e || '平滑', E.newId);
          seeded = true;
        }
        if (!seeded) PT.setKey(owner, null, pk, at, valueOf(desc, at), '平滑', E.newId);
      }
    }

    /** 码表从开到关：删除独立轨道，并把当前值写回静态属性（不再带动画）。 */
    function freeze(desc, at) {
      const owner = desc.owner, pt = desc.prop, pk = desc.paramKey;
      const value = Math.round(valueOf(desc, at) * 1000) / 1000;
      PT.remove(owner, pt, pk);
      if (desc.kind === 'prop') {
        if (!Array.isArray(owner.keys) || !owner.keys.length) {
          owner.keys = [E.numKey(at, pt === 'x' ? value : 960, pt === 'y' ? value : 540)];
        }
        for (const k of owner.keys) k[pt] = value;
      } else {
        for (const k of owner.keys || []) if (k.v) { delete k.v[pk]; if (!Object.keys(k.v).length) delete k.v; }
        owner.p = owner.p || {};
        owner.p[pk] = String(value);
      }
      return value;
    }

    /** 某属性当前全部关键帧时间：优先独立属性轨道，否则回退旧联合关键帧。 */
    function keyTimes(desc) {
      const owner = desc.owner;
      const track = PT.entryOf(owner, desc.kind === 'prop' ? desc.prop : null, desc.kind === 'param' ? desc.paramKey : null);
      const times = track && Array.isArray(track.keys) ? track.keys.map((k) => k.t) : legacyTimes(desc);
      return [...new Set(times)].sort((a, b) => a - b);
    }

    function groupHTML(layer, open) {
      const lock = layer.lock ? ' disabled' : '';
      return `<div class="cm-row cm-prop-group-row${open ? ' open' : ''}" data-prop-group="${layer.id}">
        <div class="cm-label cm-prop-group-label">
          <button type="button" class="cm-prop-group-toggle" data-cm="toggleTransform:${layer.id}" title="${open ? '收起' : '展开'}变换属性" aria-label="${open ? '收起' : '展开'}变换属性" aria-expanded="${open}">${open ? '▾' : '▸'}</button>
          <span class="cm-prop-group-name">变换</span>
          <span class="cm-prop-group-val"><button type="button" class="cm-prop-reset" data-cm="resetTransform:${layer.id}" title="重置变换（位置居中 / 缩放 100% / 旋转 0° / 不透明度 100%）"${lock}>重置</button></span>
        </div>
        <div class="cm-track cm-prop-group-track" aria-hidden="true"></div>
      </div>`;
    }

    function rowHTML(desc, head, inTransform = false) {
      const owner = desc.owner;
      const token = tokenOf(desc);
      const on = isAnimated(desc);
      const value = valueOf(desc, head);
      const rounded = Math.round(value * 100) / 100;
      const track = PT.entryOf(owner, desc.prop, desc.paramKey);
      const dots = track
        ? track.keys.map((k) => `<button type="button" class="cm-prop-dot${k.e && k.e !== '匀速' ? ' ease' : ''}" data-prop-key="${k.t}" data-ease="${esc(k.e || '平滑')}" data-owner="${owner.id}" data-token="${esc(token)}" style="left:${timePos(k.t)}%" title="${displayTime(k.t)} 秒 · 第 ${k.t} 帧 · ${esc(k.e || '平滑')}" aria-label="第 ${k.t} 帧关键帧"></button>`).join('')
        : legacyTimes(desc).map((t) => `<span class="cm-prop-dot legacy" style="left:${timePos(t)}%" title="联合关键帧 · 第 ${t} 帧"></span>`).join('');
      const lock = owner.lock ? ' disabled' : '';
      const times = keyTimes(desc);
      const prev = [...times].reverse().find((t) => t < head);
      const next = times.find((t) => t > head);
      const atKey = times.includes(head);
      const keyTitle = atKey ? '移除当前帧关键帧（不动数值）' : '在当前帧添加关键帧（不动数值也能打第 2 个点）';
      return `<div class="cm-row cm-prop-row${inTransform ? ' in-transform' : ''}${owner.id === ctx.selected() ? ' selected' : ''}" data-prop-row="${owner.id}:${esc(token)}" data-owner="${owner.id}">
        <div class="cm-label cm-prop-label">
          <span class="cm-prop-navs${on ? ' is-animated' : ''}" role="group" aria-label="${esc(desc.label)} 关键帧导航">
            <button type="button" class="cm-stopwatch${on ? ' on' : ''}" data-cm="stopwatch:${owner.id}:${esc(token)}" title="${on ? '关闭动画（移除该属性全部关键帧，保留当前值）' : '开启动画：在当前帧打第一个关键帧；之后移动播放头改数值会自动打点'}" aria-label="${on ? '关闭' : '开启'} ${esc(desc.label)} 关键帧动画" aria-pressed="${on}"${lock}><svg aria-hidden="true"><use href="#i-stopwatch"/></svg></button>
            <span class="cm-kf-navs">
              <button type="button" class="cm-prop-nav cm-prop-prev" data-cm="propPrev:${owner.id}:${esc(token)}" title="上一关键帧（${esc(desc.label)}）" aria-label="上一关键帧（${esc(desc.label)}）"${prev == null || owner.lock ? ' disabled' : ''}><svg aria-hidden="true"><use href="#i-kf-prev"/></svg></button>
              <button type="button" class="cm-prop-key${atKey ? ' at' : ''}" data-cm="propKey:${owner.id}:${esc(token)}" title="${keyTitle}" aria-label="${esc(desc.label)} ${keyTitle}" aria-pressed="${atKey}"${lock}><svg aria-hidden="true"><use href="#${atKey ? 'i-keyframe' : 'i-keyframe-hollow'}"/></svg></button>
              <button type="button" class="cm-prop-nav cm-prop-next" data-cm="propNext:${owner.id}:${esc(token)}" title="下一关键帧（${esc(desc.label)}）" aria-label="下一关键帧（${esc(desc.label)}）"${next == null || owner.lock ? ' disabled' : ''}><svg aria-hidden="true"><use href="#i-kf-next"/></svg></button>
            </span>
          </span>
          <span class="cm-prop-name" title="${esc(desc.label)}">${esc(desc.label)}</span>
          <input class="cm-prop-val" type="text" inputmode="decimal" data-scrub data-step="${desc.step}" data-precision="${String(desc.step).includes('.') ? String(desc.step).split('.')[1].length : 0}" data-track-input data-owner="${owner.id}" data-token="${esc(token)}" min="${desc.min}" max="${desc.max}" step="${desc.step}" value="${rounded}" aria-label="${esc(desc.label)}"${lock}>
        </div>
        <div class="cm-track cm-prop-track" data-prop-track="${owner.id}:${esc(token)}">
          <span class="cm-prop-rail" aria-hidden="true"></span>${dots}
        </div>
      </div>`;
    }

    /** AE 式属性区：变换组（可折叠 + 重置）在顶层，变换属性缩进；效果数值参数带分组分隔列在组后。 */
    function rowsHTML(layer, head, opts = {}) {
      const open = opts.transformOpen !== false;
      const all = propsFor(layer);
      const transform = all.filter((desc) => desc.kind === 'prop');
      const others = all.filter((desc) => desc.kind !== 'prop');
      const fxHead = others.length
        ? `<div class="cm-row cm-prop-group-row cm-prop-fx-head"><div class="cm-label cm-prop-group-label"><span class="cm-prop-group-name">效果参数（${others.length}）</span></div><div class="cm-track cm-prop-group-track" aria-hidden="true"></div></div>`
        : '';
      return groupHTML(layer, open)
        + (open ? transform.map((desc) => rowHTML(desc, head, true)).join('') : '')
        + fxHead
        + others.map((desc) => rowHTML(desc, head, false)).join('');
    }

    return { propsFor, tokenOf, parseToken, valueOf, isAnimated, legacyTimes, keyTimes, seed, freeze, rowHTML, rowsHTML };
  }

  MW.Features.Composer.createTimelineProps = createTimelineProps;
})();
