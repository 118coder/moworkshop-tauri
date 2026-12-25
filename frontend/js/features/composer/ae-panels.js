/* Layer: feature (composer)
 * Responsibility: AE 工作室右侧特效堆栈卡片与左侧动作预设的纯数据/HTML 构造：
 *                 可折叠特效卡片（fx 开关/重置/排序/参数/码表）与「立绘跳动/镜头震动」等关键帧预设。
 * Depends on: 运行时读取 window.MW.SceneEngine；HTML 构造由调用方传入 esc/icon/btn
 * Exposes: MW.Features.Composer.AePanels = { effectFields, effectValue, hasParamAnim, effectCardHTML, motionPresets, motionKeys }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const SKIP = ['target', 'text', 'dur', 'frames', 'x', 'y', 'src'];
  function effectFields(f, defs, E) {
    if (!f) return [];
    if (f.fx === 'adjust.layer') return (E && E.adjustFields) ? E.adjustFields : [];
    const def = defs && defs.get ? defs.get(f.fx) : null;
    if (!def) return [];
    const list = [...(def.macroParams || []), ...(def.params || [])];
    return list.filter((p) => p && p.key && (!SKIP.includes(p.key) || (def.tag === 'camera' && ['x', 'y'].includes(p.key))));
  }
  function effectValue(f, key, head, E) {
    const k = E && E.pose ? E.pose(f, head) : null;
    if (k && k.v && k.v[key] != null && Number.isFinite(+k.v[key])) return +k.v[key];
    const raw = f && f.p ? f.p[key] : null;
    if (raw != null && raw !== '' && Number.isFinite(+raw)) return +raw;
    return 0;
  }
  function hasParamAnim(f, key, PT) {
    if (!f) return false;
    if (PT && PT.has && PT.has(f, null, key)) return true;
    return Array.isArray(f.keys) && f.keys.some((k) => k.v && k.v[key] != null);
  }
  function paramKeyTimes(f, key, PT) {
    if (!f) return [];
    const times = new Set();
    if (PT && PT.entryOf) {
      const tr = PT.entryOf(f, null, key);
      if (tr && Array.isArray(tr.keys)) for (const k of tr.keys) if (Number.isFinite(+k.t)) times.add(+k.t);
    }
    if (!times.size && Array.isArray(f.keys)) {
      for (const k of f.keys) if (k && k.v && k.v[key] != null && Number.isFinite(+k.t)) times.add(+k.t);
    }
    return [...times].sort((a, b) => a - b);
  }
  function escAttr(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  /**
   * 生成单个特效卡片。opts: { defs, E, PT, head, open, primary, selected, esc, icon, btn }
   * primary=true 时输入使用 data-param（兼容既有选择器/同步），否则用 data-fx-param="id:key"。
   */
  function effectCardHTML(f, opts = {}) {
    if (!f) return '';
    const { defs, E, PT, head = 0, open = false, primary = false, selected = false, esc = escAttr, icon = () => '', btn = () => '' } = opts;
    const def = defs && defs.get ? defs.get(f.fx) : null;
    const name = def ? def.name : (f.fx === 'adjust.layer' ? '调整图层' : '缺失效果 · ' + f.fx);
    const fields = effectFields(f, defs, E);
    const lock = f.lock ? ' disabled' : '';
    const rows = fields.map((p) => {
      const key = p.key, value = effectValue(f, key, head, E);
      const isNum = !p.options && !['color', 'text'].includes(p.type);
      let navs;
      if (isNum) {
        const anim = hasParamAnim(f, key, PT);
        const times = paramKeyTimes(f, key, PT);
        const prev = [...times].reverse().find((t) => t < head);
        const next = times.find((t) => t > head);
        const atKey = times.includes(head);
        const label = p.name || key;
        const keyTitle = atKey ? '移除当前帧关键帧（不动数值）' : '在当前帧添加关键帧（不动数值也能打点）';
        navs = `<span class="cm-prop-navs cm-fx-navs${anim ? ' is-animated' : ''}" role="group" aria-label="${esc(label)} 关键帧导航">
          <button type="button" class="cm-stopwatch cm-fx-watch${anim ? ' on' : ''}" data-cm="fxAnim:${f.id}:${esc(key)}" data-fx-anim="${f.id}:${esc(key)}" aria-pressed="${anim}" title="${anim ? '关闭参数关键帧（保留当前值）' : '开启参数关键帧：在当前帧打点；移动播放头改值自动打点'}"${lock}>${icon('stopwatch')}</button>
          <span class="cm-kf-navs">
            <button type="button" class="cm-prop-nav cm-prop-prev" data-cm="propPrev:${f.id}:k:${esc(key)}" title="上一关键帧（${esc(label)}）" aria-label="上一关键帧（${esc(label)}）"${prev == null || f.lock ? ' disabled' : ''}><svg aria-hidden="true"><use href="#i-kf-prev"/></svg></button>
            <button type="button" class="cm-prop-key${atKey ? ' at' : ''}" data-cm="propKey:${f.id}:k:${esc(key)}" title="${keyTitle}" aria-label="${esc(label)} ${keyTitle}" aria-pressed="${atKey}"${lock}><svg aria-hidden="true"><use href="#${atKey ? 'i-keyframe' : 'i-keyframe-hollow'}"/></svg></button>
            <button type="button" class="cm-prop-nav cm-prop-next" data-cm="propNext:${f.id}:k:${esc(key)}" title="下一关键帧（${esc(label)}）" aria-label="下一关键帧（${esc(label)}）"${next == null || f.lock ? ' disabled' : ''}><svg aria-hidden="true"><use href="#i-kf-next"/></svg></button>
          </span>
        </span>`;
      } else {
        navs = '<span class="cm-fx-navs-slot" aria-hidden="true"></span>';
      }
      const attrKey = primary ? `data-param="${esc(key)}"` : `data-fx-param="${f.id}:${esc(key)}"`;
      let input;
      if (p.options) {
        input = `<select ${attrKey}>${p.options.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(f.p ? f.p[key] : value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
      } else if (p.type === 'color') {
        input = `<input type="color" ${attrKey} value="${esc(f.p && f.p[key] != null ? f.p[key] : '#000000')}">`;
      } else if (p.type === 'text') {
        input = `<input type="text" ${attrKey} value="${esc(f.p && f.p[key] != null ? f.p[key] : '')}">`;
      } else {
        const rounded = Math.round(value * 1000) / 1000;
        const hasRange = p.min != null && p.max != null && Number.isFinite(+p.min) && Number.isFinite(+p.max) && +p.max > +p.min;
        const slider = hasRange ? `<input type="range" class="cm-fx-slider" draggable="false" data-fx-slider="${f.id}:${esc(key)}" min="${+p.min}" max="${+p.max}" step="${p.step || 1}" value="${Math.min(+p.max, Math.max(+p.min, rounded))}" aria-label="${esc(p.name || key)} 滑条">` : '';
        input = `<span class="cm-fx-numwrap"><input type="text" inputmode="decimal" data-scrub draggable="false" ${attrKey} data-step="${p.step || 1}" data-precision="${p.step && String(p.step).includes('.') ? String(p.step).split('.')[1].length : 0}" min="${p.min ?? ''}" max="${p.max ?? ''}" value="${rounded}">${slider}</span>`;
      }
      return `<div class="cm-fx-param">${navs}<span class="cm-fx-param-name" title="${esc(p.name || key)}">${esc(p.name || key)}${p.unit ? ` <small>${esc(p.unit)}</small>` : ''}</span>${input}</div>`;
    }).join('');
    const folded = !open;
    const up = btn('earlier:' + f.id, '↑', '', 'cm-fx-subact', '提前处理', f.lock);
    const down = btn('later:' + f.id, '↓', '', 'cm-fx-subact', '推后处理', f.lock);
    return `<section class="cm-fx-card${primary ? ' primary' : ''}${selected ? ' selected' : ''}${folded ? ' folded' : ''}${f.hidden ? ' off' : ''}" data-fx-card="${f.id}">
      <div class="cm-fx-head">
        <button type="button" class="cm-fx-fold" data-cm="fxFold:${f.id}" aria-expanded="${!folded}" title="${folded ? '展开参数' : '收起参数'}">${icon(folded ? 'chevron-right' : 'chevron-down')}</button>
        <button type="button" class="cm-fx-eye${f.hidden ? '' : ' on'}" data-cm="eye:${f.id}" aria-pressed="${!f.hidden}" title="${f.hidden ? '启用效果' : '停用效果'}"><em class="cm-fx-badge" aria-hidden="true">fx</em></button>
        <button type="button" class="cm-fx-name" data-cm="select:${f.id}" data-fx-drag="${f.id}" draggable="true" title="${esc(name)} · 点击编辑 · 按住拖动排序 · 右键更多">${esc(name)}</button>
        <span class="cm-fx-grip" data-fx-drag="${f.id}" draggable="true" title="拖动调整渲染顺序">${icon('drag')}</span>
        ${up}${down}
        ${btn('dropFx:' + f.id, '', 'trash', 'cm-fx-subact cm-fx-drop', '删除此效果', f.lock)}
        ${btn('resetFx:' + f.id, '重置', '', 'cm-fx-reset', '恢复默认参数并移除参数动画', f.lock)}
      </div>
      <div class="cm-fx-body"${folded ? ' hidden' : ''}>${rows || '<p class="cm-fx-empty">此效果没有可调参数。</p>'}</div>
    </section>`;
  }

  const motionPresets = [
    { id: 'jump', name: '立绘跳动', icon: 'arrow-up', desc: '上下弹跳一次并轻微放大（约 0.5 秒）' },
    { id: 'shake', name: '镜头震动', icon: 'sliders-horizontal', desc: '左右上下快速抖动（约 0.45 秒）' },
    { id: 'fadeUp', name: '淡入上浮', icon: 'arrow-up', desc: '从下方 40px 淡入到当前位置（约 0.6 秒）' },
    { id: 'pulse', name: '强调脉冲', icon: 'sparkle', desc: '放大到 118% 再回到原大小（约 0.6 秒）' },
    { id: 'popIn', name: '弹性入场', icon: 'plus', desc: '从 60% 透明弹入至 110% 再回落（约 0.5 秒）' },
    { id: 'fadeOut', name: '柔和淡出', icon: 'arrow-down', desc: '向下微移 32px 并淡出（约 0.55 秒）' },
    { id: 'breathe', name: '呼吸浮动', icon: 'loop', desc: '轻柔上下呼吸与微幅缩放（约 1.6 秒）' },
    { id: 'zoomImpact', name: '快速推镜', icon: 'zoom-in', desc: '迅速拉近到 126% 强调重点（约 0.4 秒）' },
  ];

  /** 生成相对当前基础姿势的变换关键帧：[{dt, values, e}]，dt 为帧偏移。 */
  function motionKeys(id, fps, base) {
    const f = Math.max(6, Math.round(fps || 30));
    const b = { x: +base.x || 0, y: +base.y || 0, s: +base.s || 100, r: +base.r || 0, o: Number.isFinite(+base.o) ? +base.o : 100 };
    if (id === 'jump') {
      const d = Math.round(f * 0.5);
      return [
        { dt: 0, values: { y: b.y, s: b.s }, e: '减速' },
        { dt: Math.round(d * 0.22), values: { y: b.y - 76, s: b.s * 1.05 }, e: '减速' },
        { dt: Math.round(d * 0.48), values: { y: b.y, s: b.s }, e: '减速' },
        { dt: Math.round(d * 0.74), values: { y: b.y - 32, s: b.s * 1.02 }, e: '减速' },
        { dt: d, values: { y: b.y, s: b.s }, e: '平滑' },
      ];
    }
    if (id === 'shake') {
      const d = Math.round(f * 0.45);
      return [
        { dt: 0, values: { x: b.x, y: b.y }, e: '平滑' },
        { dt: Math.round(d * 0.18), values: { x: b.x - 18, y: b.y + 8 }, e: '平滑' },
        { dt: Math.round(d * 0.36), values: { x: b.x + 16, y: b.y - 10 }, e: '平滑' },
        { dt: Math.round(d * 0.54), values: { x: b.x - 12, y: b.y + 6 }, e: '平滑' },
        { dt: Math.round(d * 0.72), values: { x: b.x + 8, y: b.y - 4 }, e: '平滑' },
        { dt: d, values: { x: b.x, y: b.y }, e: '平滑' },
      ];
    }
    if (id === 'fadeUp') {
      const d = Math.round(f * 0.6);
      return [
        { dt: 0, values: { y: b.y + 40, o: 0 }, e: '减速' },
        { dt: d, values: { y: b.y, o: b.o }, e: '平滑' },
      ];
    }
    if (id === 'pulse') {
      const d = Math.round(f * 0.6);
      return [
        { dt: 0, values: { s: b.s }, e: '减速' },
        { dt: Math.round(d * 0.45), values: { s: b.s * 1.18 }, e: '减速' },
        { dt: d, values: { s: b.s }, e: '平滑' },
      ];
    }
    if (id === 'popIn') {
      const d = Math.round(f * 0.5);
      return [
        { dt: 0, values: { s: b.s * 0.6, o: 0 }, e: '减速' },
        { dt: Math.round(d * 0.65), values: { s: b.s * 1.1, o: b.o }, e: '减速' },
        { dt: d, values: { s: b.s, o: b.o }, e: '平滑' },
      ];
    }
    if (id === 'fadeOut') {
      const d = Math.round(f * 0.55);
      return [
        { dt: 0, values: { y: b.y, o: b.o }, e: '加速' },
        { dt: d, values: { y: b.y + 32, o: 0 }, e: '平滑' },
      ];
    }
    if (id === 'breathe') {
      const d = Math.round(f * 1.6);
      return [
        { dt: 0, values: { y: b.y, s: b.s }, e: '平滑' },
        { dt: Math.round(d * 0.5), values: { y: b.y - 12, s: b.s * 1.025 }, e: '平滑' },
        { dt: d, values: { y: b.y, s: b.s }, e: '平滑' },
      ];
    }
    if (id === 'zoomImpact') {
      const d = Math.round(f * 0.4);
      return [
        { dt: 0, values: { s: b.s }, e: '减速' },
        { dt: d, values: { s: b.s * 1.26 }, e: '平滑' },
      ];
    }
    return [];
  }

  MW.Features.Composer.AePanels = Object.freeze({ effectFields, effectValue, hasParamAnim, effectCardHTML, motionPresets, motionKeys });
})();
