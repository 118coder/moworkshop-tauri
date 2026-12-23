/* Layer: feature (echo-normal)
 * Responsibility: Interactive preview widget (IPW) geometry/dot collection and patch math for media preview (no DOM mutation; state/viewport injected).
 * Depends on: none at load time; factory receives { viewport, isBuiltinMedia, getImage, localPoint } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createIPW(ctx) -> { vec, ipwDots, ipwBoxCornerPatch, ipwBoxCorner, ipwPatch }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createIPW(ctx = {}) {
    const viewport = typeof ctx.viewport === 'function' ? ctx.viewport : () => ({ width: 1920, height: 1080 });
    const isBuiltin = (src) => (typeof ctx.isBuiltinMedia === 'function' ? ctx.isBuiltinMedia(src) : false);
    const getImage = (src) => (typeof ctx.getImage === 'function' ? ctx.getImage(src) : null);
    const localPoint = typeof ctx.localPoint === 'function' ? ctx.localPoint : (p) => p;

    const vec = (v) => Array.isArray(v) && v.length >= 2 ? [Number(v[0]) || 0, Number(v[1]) || 0] : null;

    function ipwDots(obj) {
      if (!obj) return [];
      const a = obj.args || {};
      const ty = obj.type;
      const { width: W = 1920, height: H = 1080 } = viewport() || {};
      const out = [];
      const pos = vec(a.pos) || [0, 0];
      const add = (p) => [p[0] + pos[0], p[1] + pos[1]];
      const hasFrame = ['Animation', 'Sprite', 'Background', 'Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty);
      if (hasFrame) {
        let sc = Number(a.scale) || 1;
        let iw = 200, ih = 112;
        const frameSrc = String(a.filepath || a.image || '').trim();
        const echoStageSized = ['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow', 'Background'].includes(ty)
          && (!frameSrc || isBuiltin(frameSrc) || /^bg:/i.test(frameSrc));
        const nativeBox = obj.geom && obj.geom.shape && obj.geom.shape !== 'none' && obj.geom.w > 0 && obj.geom.h > 0;
        if (nativeBox) {
          // 旧原生绘制气泡（shape=round/caption/line 等）：使用内核给出的实际框尺寸，不套用回声全屏透明底。
          iw = obj.geom.w; ih = obj.geom.h; sc = 1;
        } else if (echoStageSized) {
          // 回声内置透明底/纯色 Bubble、Background：media = Surface(投影尺寸)，scale 固定 1。
          iw = W; ih = H; sc = 1;
        } else if (!frameSrc || isBuiltin(frameSrc)) {
          // 回声 Animation(filepath=None/'empty') load_emtpy()：空图 Surface(0,0)，scale 固定 1。
          iw = 0; ih = 0; sc = 1;
        } else if (frameSrc && !isBuiltin(frameSrc)) {
          // 对齐回声 get_pos()：绿点终点 = pos + 实际缩放后的媒体像素尺寸（原图尺寸 × scale）。
          const rec = getImage(frameSrc);
          if (rec?.img?.naturalWidth) { iw = rec.img.naturalWidth; ih = rec.img.naturalHeight; }
          else if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow', 'Background'].includes(ty)) { iw = 0; ih = 0; }
        }
        out.push({ id: 'g0', color: 'green', p1: pos, p2: [pos[0] + iw * sc, pos[1] + ih * sc], fields: ['pos', 'scale'], mode: 'posScale', base: pos.slice(), baseScale: sc, size: [iw, ih] });
      }
      // 官方 red 只属于 ChatWindow 的 am_left / am_right 竖线
      if (ty === 'ChatWindow') {
        const y = pos[1] + 56;
        out.push({ id: 'r0', color: 'red', p1: [Number(a.am_left) || 0, y], fields: ['am_left'], mode: 'xField' });
        out.push({ id: 'r1', color: 'red', p1: [Number(a.am_right) || 1920, y], fields: ['am_right'], mode: 'xField' });
      }
      const textish = ['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty);
      if (textish) {
        const mt = vec(a.mt_pos), me = vec(a.mt_end);
        // Echo DynamicBubble.get_pos 只给 magenta m0(mt_pos/mt_end)，没有 blue b0 文本框。
        if (mt && ty !== 'DynamicBubble') out.push({
          id: 'b0', color: 'blue', p1: add(mt), p2: me ? add(me) : [add(mt)[0] + 160, add(mt)[1] + 32],
          fields: me ? ['mt_pos', 'mt_end'] : ['mt_pos'], mode: me ? 'pair' : 'point', noP2: true, offset: pos,
        });
        if (ty === 'Bubble' || ty === 'Balloon' || ty === 'ChatWindow') {
          const hts = ty === 'Balloon' ? (Array.isArray(a.ht_pos) ? a.ht_pos : [a.ht_pos]) : [a.ht_pos];
          hts.forEach((h, i) => {
            const hp = vec(h);
            if (hp) out.push({ id: 'b' + (i + 1), color: 'blue', p1: add(hp), p2: add(hp), fields: [ty === 'Balloon' ? `ht_pos[${i}]` : 'ht_pos'], mode: 'point', noP2: true, offset: pos, listIndex: ty === 'Balloon' ? i : -1 });
          });
        }
      }
      if (ty === 'ChatWindow') {
        const sp = vec(a.sub_pos), se = vec(a.sub_end);
        if (sp || se) out.push({ id: 'p0', color: 'purple', p1: add(sp || [0, 0]), p2: add(se || [sp[0] + 200, sp[1] + 120]), fields: ['sub_pos', 'sub_end'], mode: 'pair', offset: pos });
      }
      if (ty === 'DynamicBubble') {
        const mt = vec(a.mt_pos), me = vec(a.mt_end);
        if (mt || me) out.push({ id: 'm0', color: 'magenta', p1: add(mt || [0, 0]), p2: add(me || [mt[0] + 320, mt[1] + 80]), fields: ['mt_pos', 'mt_end'], mode: 'pair', offset: pos, cross: true });
      }
      if (ty === 'PosGrid') {
        if (vec(a.pos)) out.push({ id: 'o0', color: 'orange', p1: vec(a.pos), fields: ['pos'], mode: 'point' });
        if (vec(a.end)) out.push({ id: 'o1', color: 'orange', p1: vec(a.end), fields: ['end'], mode: 'point' });
      } else if (ty === 'FreePos') {
        if (vec(a.pos)) out.push({ id: 'o0', color: 'orange', p1: vec(a.pos), fields: ['pos'], mode: 'point' });
      }
      // 官方 BezierCurve：anchor / control_left / control_right 都是列表；控制点是相对锚点的向量
      if (ty === 'BezierCurve') {
        const anchors = Array.isArray(a.anchor) ? a.anchor : [];
        anchors.forEach((anv, i) => {
          const an = vec(anv);
          if (!an) return;
          out.push({ id: 'a' + i, color: 'anchor', p1: an, fields: ['anchor[' + i + ']'], mode: 'listPoint', listKey: 'anchor', listIndex: i });
          ['left', 'right'].forEach((side) => {
            const arr = Array.isArray(a['control_' + side]) ? a['control_' + side] : [];
            const c = vec(arr[i]);
            if (c) out.push({
              id: 'c' + side[0] + i, color: 'control', p1: [an[0] + c[0], an[1] + c[1]], p2: an,
              fields: ['control_' + side + '[' + i + ']'], mode: 'control', anchor: an,
              listKey: 'control_' + side, listIndex: i,
            });
          });
        });
      }
      return out;
    }

    function ipwBoxCornerPatch(d, which, point) {
      const [x1, y1] = d.p1, [x2, y2] = d.p2;
      const [iw, ih] = Array.isArray(d.size) ? d.size : [Math.abs(x2 - x1), Math.abs(y2 - y1)];
      const base = Number(d.baseScale) || 1;
      const ow = Math.max(1e-6, Math.abs(x2 - x1)), oh = Math.max(1e-6, Math.abs(y2 - y1));
      const diag = Math.hypot(ow, oh) || 1;
      const scaleOf = (f) => Math.max(0.05, Math.round((base * f) * 100) / 100);
      // 四个角都以对角为锚点做等比例缩放；原先 p1 只改 pos，无法从左上角放大。
      if (which === 'p1') {
        const f = Math.max(0.05, Math.hypot(point[0] - x2, point[1] - y2) / diag);
        const sc = scaleOf(f);
        return { pos: [Math.round(x2 - iw * sc), Math.round(y2 - ih * sc)], scale: sc };
      }
      if (which === 'p2') {
        const f = Math.max(0.05, Math.hypot(point[0] - x1, point[1] - y1) / diag);
        return { scale: scaleOf(f) };
      }
      if (which === 'p3') {
        const f = Math.max(0.05, Math.hypot(point[0] - x1, point[1] - y2) / diag);
        const sc = scaleOf(f);
        return { pos: [Math.round(x1), Math.round(y2 - ih * sc)], scale: sc };
      }
      if (which === 'p4') {
        const f = Math.max(0.05, Math.hypot(point[0] - x2, point[1] - y1) / diag);
        const sc = scaleOf(f);
        return { pos: [Math.round(x2 - iw * sc), Math.round(y1)], scale: sc };
      }
      return {};
    }

    function ipwBoxCorner(d, which) {
      if (which === 'p1') return d.p1;
      if (which === 'p2') return d.p2 || d.p1;
      if (which === 'p3') return [d.p2[0], d.p1[1]];
      if (which === 'p4') return [d.p1[0], d.p2[1]];
      return d.p1;
    }

    function ipwPatch(d, which, p1, p2, obj) {
      const off = d.offset || [0, 0];
      const rel = (p) => localPoint(p, off).map(Math.round);
      if (d.mode === 'posScale') return ipwBoxCornerPatch(d, which, p1);
      if (d.mode === 'xField') return { [d.fields[0]]: Math.round(p1[0]) };
      if (d.mode === 'listPoint' || d.mode === 'control') {
        const src = obj && obj.args ? obj.args : {};
        const arr = Array.isArray(src[d.listKey]) ? src[d.listKey].slice() : [];
        while (arr.length <= d.listIndex) arr.push([0, 0]);
        arr[d.listIndex] = d.mode === 'control'
          ? [Math.round(p1[0] - d.anchor[0]), Math.round(p1[1] - d.anchor[1])]
          : rel(p1);
        return { [d.listKey]: arr };
      }
      if (d.listIndex >= 0) {
        // Balloon 的 ht_pos 列表
        const src = obj && obj.args ? obj.args : {};
        const arr = Array.isArray(src.ht_pos) ? src.ht_pos.slice() : [];
        while (arr.length <= d.listIndex) arr.push([0, 0]);
        arr[d.listIndex] = rel(p1);
        return { ht_pos: arr };
      }
      if (d.mode === 'pair') {
        const patch = {};
        if (which === 'p1') patch[d.fields[0]] = rel(p1);
        else if (d.fields[1]) patch[d.fields[1]] = rel(p2);
        return patch;
      }
      return { [d.fields[0]]: rel(p1) };
    }

    return { vec, ipwDots, ipwBoxCornerPatch, ipwBoxCorner, ipwPatch };
  }

  MW.Features.EchoNormal.createIPW = createIPW;
})();
