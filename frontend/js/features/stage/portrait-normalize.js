/* Layer: feature (stage)
 * Responsibility: 互动模式立绘的统一几何：natural 座位立绘按透明可见边界裁剪、以底部中心锚点、
 *                 可见身高归一化到 1000×scale；读取媒体定义上的互动微调 interactive_dx/dy/scale。
 * Depends on: window.MW（运行时读取 MW.S.doc.media / MW.S.summary / MW.MediaCodec）
 * Exposes: MW.Features.Stage.PortraitNorm = { bounds, isEdgeMasked, isNaturalInteractive, manual, effective, geometry, visibleBox, box }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  const masks = new WeakMap();
  const edgeMasks = new WeakSet();
  const BASE_H = 1000;

  /** 透明边界采样：返回整图占比 [x, y, w, h]；边缘暗角/框饰会被标记为常驻底图。 */
  function bounds(img) {
    if (!img) return [0, 0, 1, 1];
    if (masks.has(img)) return masks.get(img);
    const c = document.createElement('canvas'), n = 128;
    c.width = c.height = n;
    let result = [0, 0, 1, 1];
    try {
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, n, n);
      const p = g.getImageData(0, 0, n, n).data;
      let l = n, t = n, r = -1, b = -1;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (p[(y * n + x) * 4 + 3] >= 30) {
          l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x); b = Math.max(b, y);
        }
      }
      // 取四边和中央的透明度，区分贴边暗角/框饰与放在整张透明画布上的常驻人物。
      let centre = 0;
      const edges = [0, 0, 0, 0];
      for (let i = 0; i < n; i++) {
        edges[0] += p[(i * n) * 4 + 3]; edges[1] += p[(i * n + n - 1) * 4 + 3];
        edges[2] += p[i * 4 + 3]; edges[3] += p[((n - 1) * n + i) * 4 + 3];
      }
      for (let y = 40; y < 88; y++) for (let x = 40; x < 88; x++) centre += p[(y * n + x) * 4 + 3];
      const mean = centre / (48 * 48);
      if (mean < 64 && edges.every((sum) => sum / n > mean + 18)) edgeMasks.add(img);
      if (r >= l) {
        // 向外留一个采样点的余量，防止缩小采样漏掉半透明的细发梢。
        l = Math.max(0, l - 1); t = Math.max(0, t - 1); r = Math.min(n - 1, r + 1); b = Math.min(n - 1, b + 1);
        result = [l / n, t / n, (r - l + 1) / n, (b - t + 1) / n];
      }
    } catch (e) { /* 不可读图片按整图处理 */ }
    masks.set(img, result);
    return result;
  }

  function isEdgeMasked(img) { return !!img && edgeMasks.has(img); }

  /** 只有内核互动座位写入 interactive-bottom；老工程/常驻原图保持原有 top-left 语义。 */
  function isNaturalInteractive(sp) {
    return !!(sp && sp.anchor === 'interactive-bottom' && sp.fit === 'natural');
  }

  function normPath(raw) {
    let k = String(raw == null ? '' : raw).trim().replace(/\\/g, '/');
    if (/^char:/i.test(k)) k = k.slice(5);
    const bare = k.split('/').pop() || '';
    if (bare === 'liu' || bare === 'cui') k = k + '-normal';
    return k.toLowerCase();
  }

  function wildcardMatch(pattern, text) {
    if (!pattern || !text) return false;
    if (!/[*?]/.test(pattern)) return pattern === text;
    const src = '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
    try { return new RegExp(src, 'i').test(text); } catch (e) { return false; }
  }

  let cachedSrc = null, cachedMedia = null;
  function mediaList() {
    const doc = MW.S && MW.S.doc;
    const src = doc && typeof doc.media === 'string' ? doc.media : '';
    if (cachedMedia && cachedSrc === src) return cachedMedia;
    cachedSrc = src;
    try { cachedMedia = (MW.MediaCodec && MW.MediaCodec.parseMediaText ? MW.MediaCodec.parseMediaText(src) : []) || []; }
    catch (e) { cachedMedia = []; }
    return cachedMedia;
  }

  function animMediaFor(sp) {
    const list = mediaList();
    if (!list.length) return null;
    const summary = (MW.S && MW.S.summary) || {};
    const rows = summary.characters || [];
    const sub = sp.expression || 'default';
    const row = rows.find((c) => c.name === sp.name && c.subtype === sub)
      || rows.find((c) => c.name === sp.name && c.subtype === 'default')
      || rows.find((c) => c.name === sp.name);
    const anim = row && row.animation ? String(row.animation).trim() : '';
    if (anim && anim !== 'NA') {
      const hit = list.find((m) => m.name === anim);
      if (hit) return hit;
    }
    const key = normPath(sp.portrait);
    if (!key) return null;
    const isAnim = (m) => ['Animation', 'Sprite', 'BuiltInAnimation', 'GroupedAnimation'].includes(m.type);
    const pathOf = (m) => normPath((m.args && (m.args.filepath || m.args.image)) || '');
    const hit = list.find((m) => isAnim(m) && pathOf(m) === key)
      || list.find((m) => isAnim(m) && wildcardMatch(pathOf(m), key));
    return hit || null;
  }

  const num = (v, fb) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : fb);

  /** 媒体定义上的手动微调：interactive_dx / interactive_dy（工程像素）、interactive_scale（倍数）。 */
  function manual(sp) {
    // 只有座位归一化立绘（natural interactive-bottom）与 height 互动立绘吃微调；
    // 剧本显式摆放/保留原位的 natural 立绘仍按原左上角语义绘制，不受手动参数影响。
    if (!sp || !sp.interactive) return { dx: 0, dy: 0, scale: 1 };
    if (sp.fit === 'natural' && sp.anchor !== 'interactive-bottom') return { dx: 0, dy: 0, scale: 1 };
    const m = animMediaFor(sp);
    const a = (m && m.args) || {};
    return {
      dx: num(a.interactive_dx, 0),
      dy: num(a.interactive_dy, 0),
      scale: Math.max(0.02, num(a.interactive_scale, 1)),
    };
  }

  /** 互动立绘的有效落点/缩放：手动微调叠加在座位坐标与媒体缩放之上。 */
  function effective(sp) {
    const baseX = Number(sp && sp.x) || 0, baseY = Number(sp && sp.y) || 0;
    const baseS = Number(sp && sp.scale) > 0 ? Number(sp.scale) : 1;
    const man = manual(sp);
    return { x: baseX + man.dx, y: baseY + man.dy, scale: baseS * man.scale, manual: man };
  }

  /**
   * natural 互动立绘的整图绘制几何：可见内容底部中心落在 (sp.x+dx, sp.y+dy)，
   * 可见高度 = 1000×sp.scale×interactive_scale；返回的 x/y/w/h 是整图（含透明边）的绘制框。
   */
  function geometry(sp, img) {
    const man = manual(sp);
    const sc = Number(sp && sp.scale) > 0 ? Number(sp.scale) : 1;
    const baseH = BASE_H * sc * man.scale;
    const iw = (img && (img.naturalWidth || img.width)) || 0;
    const ih = (img && (img.naturalHeight || img.height)) || 0;
    const b = iw > 0 && ih > 0 ? bounds(img) : [0, 0, 1, 1];
    // 缺少图片时按常见立绘 0.7 : 1.3 的宽高比占位，保持与旧占位剪影接近的比例。
    const aw = iw > 0 ? iw : 700, ah = ih > 0 ? ih : 1300;
    const h = baseH / b[3];
    const w = h * aw / ah;
    const cx = (Number(sp && sp.x) || 0) + man.dx;
    const cy = (Number(sp && sp.y) || 0) + man.dy;
    const visW = baseH * (b[2] * aw) / (b[3] * ah);
    return {
      x: cx - (b[0] + b[2] / 2) * w,
      y: cy - (b[1] + b[3]) * h,
      w, h, b, cx, cy, baseH, manual: man,
      vis: { x: cx - visW / 2, y: cy - baseH, w: visW, h: baseH },
    };
  }

  /** natural 互动立绘的可见内容框；其他立绘返回 null 交给原有布局公式。 */
  function visibleBox(sp, img) {
    if (!isNaturalInteractive(sp)) return null;
    const g = geometry(sp, img);
    return { x: g.vis.x, y: g.vis.y, w: g.vis.w, h: g.vis.h };
  }

  /** 互动立绘的可见包围盒（含 height 模式的手动微调）；非互动返回 null。 */
  function box(sp, img) {
    if (!sp || !sp.interactive) return null;
    if (isNaturalInteractive(sp)) return visibleBox(sp, img);
    if (sp.fit === 'natural') return null;
    const eff = effective(sp);
    const iw = (img && (img.naturalWidth || img.width)) || 460;
    const ih = (img && (img.naturalHeight || img.height)) || 1000;
    const h = BASE_H * eff.scale, w = h * iw / ih;
    const b = img && img.naturalWidth ? bounds(img) : [0, 0, 1, 1];
    return {
      x: eff.x + w * (b[0] - 0.5),
      y: eff.y + h * (b[1] - 1),
      w: w * b[2],
      h: h * b[3],
    };
  }

  MW.Features.Stage.PortraitNorm = Object.freeze({
    bounds, isEdgeMasked, isNaturalInteractive, manual, effective, geometry, visibleBox, box,
  });
})();
