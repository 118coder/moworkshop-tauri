/* 摸工坊 · 专业画布编辑辅助
 * 坐标可视化 / 构图检查 / 智能吸附 / 多选与组合变换 / 图层锁定 / 跨屏浮动工作区
 * 唯一底线：检查器只读、只提示，不自动改写用户已设置的坐标；
 * 只有用户主动拖动、对齐、缩放或改锁定时才写回媒体参数。
 */
(function (MW) {
  'use strict';
  if (!MW || !MW.S) return;
  const S = MW.S, W = 1920, H = 1080;
  const clamp = MW.clamp || ((v, lo, hi) => Math.min(hi, Math.max(lo, v)));
  const fmt = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return '0';
    return Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toFixed(1);
  };
  const fmtS = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return '0';
    return String(Math.round(v * 1000) / 1000);
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;

  /* ---------------- 状态 ---------------- */
  let sel = [];                     // 选中的对象 key
  let last = { frame: null, seg: null, line: 0, analysis: { objects: [], issues: [] } };
  let guides = null;                // 拖动吸附参考线 { x:[{pos,label}], y:[...] }
  let marquee = null;               // 框选矩形（舞台坐标）
  let dragTip = null;               // 拖动中的实时坐标提示 { x, y, text }
  let dragging = false;             // 拖动期间只重绘覆盖层，暂缓重建坐标卡片/检查面板
  let locks = {};                   // 用户覆盖的锁定表
  const ui = {};
  const listeners = [];

  const projectId = () => {
    const src = S.source || {};
    return (src.path || (S.doc && S.doc.meta && S.doc.meta.name) || 'default').replace(/\\/g, '/');
  };
  const lockStoreKey = () => 'mw.stageLocks.v1.' + projectId();
  function loadLocks() {
    try { locks = JSON.parse(localStorage.getItem(lockStoreKey()) || '{}') || {}; } catch (_) { locks = {}; }
  }
  function saveLocks() {
    try { localStorage.setItem(lockStoreKey(), JSON.stringify(locks)); } catch (_) {}
  }
  const viewOn = (k, dflt) => {
    if (S.view[k] === undefined) S.view[k] = dflt;
    return S.view[k] !== false;
  };

  /* ---------------- 对象标识与锁定 ---------------- */
  function baseKey(kind, src) {
    src = src || {};
    if (kind === 'sprite') return 'sprite:' + (src.name || '') + '|' + (src.expression || '') + '|' + (src.portrait || '');
    return 'bubble:' + (src.media || src.header || '') + '|' + (src.persistent ? 'p' : 'n');
  }
  function lockId(kind, src) { return baseKey(kind, src); }
  const DEFAULT_LOCK_HINT = '常驻气泡、装饰层默认锁定，防止误拖';
  function defaultLocked(kind, src) {
    if (!src) return false;
    if (kind === 'bubble') return !!src.persistent;
    if (kind === 'sprite') {
      if (src.persistent) return true;
      try { if (MW.FrameLayout && MW.FrameLayout.isMatte && MW.FrameLayout.isMatte(src)) return true; } catch (_) {}
    }
    return false;
  }
  function isLocked(kind, src) {
    const id = lockId(kind, src);
    return Object.prototype.hasOwnProperty.call(locks, id) ? !!locks[id] : defaultLocked(kind, src);
  }
  function setLocked(kind, src, locked) {
    locks[lockId(kind, src)] = !!locked;
    saveLocks();
  }

  /* ---------------- 分析：对象几何 + 构图问题 ---------------- */
  function analyze(frame, seg) {
    const objects = [], issues = [];
    if (!frame || !seg) return { objects, issues };
    const issue = (kind, severity, key, title, detail) => issues.push({ id: kind + ':' + key, kind, severity, key, title, detail });
    const pushObj = (obj) => { objects.push(obj); return obj; };

    // 立绘 / 常驻装饰
    const seenSprite = new Map();
    (frame.arranged || []).forEach((item, idx) => {
      const src = item.source || item;
      let key = baseKey('sprite', src);
      const n = seenSprite.get(key) || 0; seenSprite.set(key, n + 1);
      if (n) key += '#' + n;
      const sb = item.screenBox || MW.FrameLayout.project(item.box, item.screen || new DOMMatrix());
      const box = { x: sb.x, y: sb.y, w: sb.w, h: sb.h };
      let anchor = { x: item.x, y: item.y }, anchorActual = { x: item.x, y: item.y };
      try {
        if (frame.world) {
          anchor = frame.world.transformPoint({ x: Number(src.x) || 0, y: Number(src.y) || 0 });
          anchorActual = frame.world.transformPoint({ x: Number(item.x) || 0, y: Number(item.y) || 0 });
        }
      } catch (_) {}
      const obj = pushObj({
        kind: 'sprite', key, id: 'sprite-' + idx, name: src.name || '立绘', source: src, item,
        original: { x: Number(src.x) || 0, y: Number(src.y) || 0, scale: src.scale == null ? 1 : Number(src.scale) },
        actual: { x: Number(item.x) || 0, y: Number(item.y) || 0, scale: item.scale == null ? 1 : Number(item.scale) },
        anchor, anchorActual, box, text: null, locked: isLocked('sprite', src), persistent: !!src.persistent,
      });
      // 异常缩放
      const scale = Number(src.scale == null ? 1 : src.scale);
      if (!(scale > 0) || scale < 0.08 || scale > 3) {
        issue('scale', 'error', key, '异常缩放', `缩放 ${fmtS(scale)}，正常约 0.1–3；画面尺寸 ${fmt(box.w)}×${fmt(box.h)}`);
      } else if (box.w < 12 || box.h < 12) {
        issue('scale', 'warn', key, '素材过小', `实际显示仅 ${fmt(box.w)}×${fmt(box.h)}`);
      }
      // 素材越界（不处理全屏框饰）
      if (box.w > 0 && box.h > 0) {
        const full = box.x <= 1 && box.y <= 1 && box.x + box.w >= W - 1 && box.y + box.h >= H - 1;
        const outside = !full && (box.x < -0.5 || box.y < -0.5 || box.x + box.w > W + 0.5 || box.y + box.h > H + 0.5);
        if (outside) {
          if (box.x + box.w <= 0 || box.x >= W || box.y + box.h <= 0 || box.y >= H) {
            issue('out', 'error', key, '素材越界', `「${obj.name}」完全在画面外 (${fmt(box.x)}, ${fmt(box.y)})`);
          } else {
            const parts = [];
            if (box.x < -0.5) parts.push('左 ' + fmt(-box.x) + 'px');
            if (box.y < -0.5) parts.push('上 ' + fmt(-box.y) + 'px');
            if (box.x + box.w > W + 0.5) parts.push('右 ' + fmt(box.x + box.w - W) + 'px');
            if (box.y + box.h > H + 0.5) parts.push('下 ' + fmt(box.y + box.h - H) + 'px');
            issue('out', 'warn', key, '素材越界', `「${obj.name}」超出画面：${parts.join('、')}`);
          }
        }
      }
    });

    // 气泡 / 文本
    (frame.bubbles || []).forEach((b, idx) => {
      const src = b.source || b;
      const key = 'bubble:' + idx + ':' + (src.media || '');
      const box = { x: Number(b.x) || 0, y: Number(b.y) || 0, w: Number(b.w) || 0, h: Number(b.h) || 0 };
      let text = null;
      try { text = MW.Stage && MW.Stage.bubbleText ? MW.Stage.bubbleText(b) : null; } catch (_) { text = null; }
      const srcX = src.x == null ? box.x : Number(src.x), srcY = src.y == null ? box.y : Number(src.y);
      const mediaName = src.media || '';
      const obj = pushObj({
        kind: 'bubble', key, id: 'bubble-' + idx,
        name: (mediaName || b.header || (b.caption ? '旁白' : '气泡')) + (b.persistent ? ' · 常驻' : ''),
        source: src, item: b,
        original: { x: srcX, y: srcY }, actual: { x: box.x, y: box.y },
        anchor: { x: srcX, y: srcY }, anchorActual: { x: box.x, y: box.y },
        box, text, locked: isLocked('bubble', src), persistent: !!b.persistent,
      });
      if (box.w <= 0 || box.h <= 0) {
        issue('empty', 'warn', key, '气泡尺寸为零', `「${obj.name}」宽高为 ${fmt(box.w)}×${fmt(box.h)}`);
      }
      // 整屏透明底气泡（回声 shape=none）的几何框就是 1920×1080，偏移后超出画面并不代表内容越界。
      const full = (box.w >= W - 1 && box.h >= H - 1) || (box.x <= 1 && box.y <= 1 && box.x + box.w >= W - 1 && box.y + box.h >= H - 1);
      if (!full && (box.x < -0.5 || box.y < -0.5 || box.x + box.w > W + 0.5 || box.y + box.h > H + 0.5)) {
        const fully = box.x + box.w <= 0 || box.x >= W || box.y + box.h <= 0 || box.y >= H;
        const parts = [];
        if (box.x < -0.5) parts.push('左 ' + fmt(-box.x) + 'px');
        if (box.y < -0.5) parts.push('上 ' + fmt(-box.y) + 'px');
        if (box.x + box.w > W + 0.5) parts.push('右 ' + fmt(box.x + box.w - W) + 'px');
        if (box.y + box.h > H + 0.5) parts.push('下 ' + fmt(box.y + box.h - H) + 'px');
        issue('out', fully ? 'error' : 'warn', key, fully ? '气泡越界' : '气泡越界', fully ? `「${obj.name}」完全在画面外` : `「${obj.name}」超出画面：${parts.join('、')}`);
      }
      if (text && text.hasText) {
        const {overX,overY}=text;
        if (overX > 0.5 || overY > 0.5 || text.overflowX || text.overflowY) {
          const bits = [];
          if (overX > 0.5) bits.push('横向超出 ' + fmt(overX) + 'px');
          if (overY > 0.5) bits.push('纵向超出 ' + fmt(overY) + 'px');
          issue('text', 'error', key, '文字溢出', `「${obj.name}」${bits.join('、') || '文字超出文本区域'}（${text.lineCount} 行）`);
        } else if (text.scale < 0.82) {
          issue('text', 'warn', key, '文字被压缩', `「${obj.name}」为塞进气泡被自动缩到 ${Math.round(text.scale * 100)}%`);
        }
        // 文字区整块跑到画面外
        const tx = text.x, ty = text.y, tw = text.w, th = text.h;
        if (tw > 0 && th > 0 && (tx < -0.5 || ty < -0.5 || tx + tw > W + 0.5 || ty + th > H + 0.5) && !(box.x < -0.5 || box.y < -0.5 || box.x + box.w > W + 0.5 || box.y + box.h > H + 0.5)) {
          issue('text-out', 'warn', key, '文字区越界', `「${obj.name}」文字超出画布`);
        }
      }
    });
    // 去重：同一 key + kind 只留一条
    const seen = new Set();
    const unique = issues.filter((it) => { if (seen.has(it.id)) return false; seen.add(it.id); return true; });
    unique.sort((a, b) => (a.severity === 'error' ? 0 : 1) - (b.severity === 'error' ? 0 : 1));
    return { objects, issues: unique };
  }

  function ensureAnalysis(frame, seg) {
    if (last.frame === frame && last.seg === seg) return last.analysis;
    last = { frame, seg, line: seg ? seg.line : 0, analysis: analyze(frame, seg) };
    return last.analysis;
  }
  const objectMap = () => new Map(last.analysis.objects.map((o) => [o.key, o]));

  /* ---------------- 选择 ---------------- */
  function keyOf(kind, source, frame, seg) {
    if (frame) ensureAnalysis(frame, seg || (S.tl && MW.segAt ? MW.segAt(S.time) : null));
    const found = last.analysis.objects.find((o) => o.kind === kind && o.source === source);
    if (found) return found.key;
    if (kind === 'sprite') {
      const o = last.analysis.objects.find((x) => x.kind === 'sprite' && x.source && (x.source.name === source?.name) && (x.source.expression || '') === (source?.expression || ''));
      if (o) return o.key;
      return baseKey(kind, source);
    }
    const o = last.analysis.objects.find((x) => x.kind === 'bubble' && x.source === source) ||
      last.analysis.objects.find((x) => x.kind === 'bubble' && x.source && x.source.media === source?.media && !!x.source.persistent === !!source?.persistent);
    return o ? o.key : baseKey(kind, source);
  }
  function pruneSelection() {
    const keys = new Set(last.analysis.objects.map((o) => o.key));
    const next = sel.filter((k) => keys.has(k));
    if (next.length !== sel.length) sel = next;
  }
  function select(keys, opts = {}) {
    const list = (keys || []).filter(Boolean);
    if (opts.toggle) {
      const set = new Set(sel);
      for (const k of list) { if (set.has(k)) set.delete(k); else set.add(k); }
      sel = [...set];
    } else if (opts.add) {
      sel = [...new Set([...sel, ...list])];
    } else sel = [...new Set(list)];
    afterSelectionChange();
  }
  function toggleSelect(key) { select([key], { toggle: true }); }
  function clearSelection() { if (!sel.length) return false; sel = []; afterSelectionChange(); return true; }
  function afterSelectionChange() {
    S.ui.dirty = true;
    if (MW.Stage?.invalidate) MW.Stage.invalidate();
    refresh();
  }
  function resolveTargets(frame, keys, seg) {
    const a = ensureAnalysis(frame, seg || last.seg || (S.tl && MW.segAt ? MW.segAt(S.time) : null));
    const wanted = new Set(keys || sel);
    const map = new Map(a.objects.map((o) => [o.key, o]));
    return [...wanted].map((k) => map.get(k)).filter(Boolean);
  }
  function objectsInRect(rect) {
    if (!rect) return [];
    return last.analysis.objects.filter((o) => {
      const b = o.box;
      if (!b || b.w <= 0 || b.h <= 0) return false;
      return b.x < rect.x + rect.w && b.x + b.w > rect.x && b.y < rect.y + rect.h && b.y + b.h > rect.y;
    }).map((o) => o.key);
  }

  /* ---------------- 智能吸附 ---------------- */
  function snapAdjust({ boxes, threshold = 12, exclude = [] } = {}) {
    const ex = new Set(exclude);
    const vlines = [], hlines = [];
    const push = (arr, pos, label, strong) => arr.push({ pos, label, strong: !!strong });
    // 画布边缘 / 中心 / 安全线
    push(vlines, 0, '画布左边缘', true); push(vlines, W / 2, '画布水平中心', true); push(vlines, W, '画布右边缘', true);
    push(vlines, W * 0.05, '安全线左', false); push(vlines, W * 0.95, '安全线右', false);
    push(hlines, 0, '画布上边缘', true); push(hlines, H / 2, '画布垂直中心', true); push(hlines, H, '画布下边缘', true);
    push(hlines, H * 0.05, '安全线上', false); push(hlines, H * 0.95, '安全线下', false);
    // 其它对象（只取当前帧实际可见的边界）
    for (const o of last.analysis.objects) {
      if (ex.has(o.key)) continue;
      const b = o.box; if (!b || b.w <= 0 || b.h <= 0) continue;
      // 整屏透明底气泡的几何框就是整块画布，不能当作吸附参考线（否则任何位置都会被它吸走）。
      if (o.kind === 'bubble' && b.w >= W - 1 && b.h >= H - 1) continue;
      const label = o.name || (o.kind === 'sprite' ? '立绘' : '气泡');
      push(vlines, b.x, '「' + label + '」左边', false);
      push(vlines, b.x + b.w / 2, '「' + label + '」中心', false);
      push(vlines, b.x + b.w, '「' + label + '」右边', false);
      push(hlines, b.y, '「' + label + '」上边', false);
      push(hlines, b.y + b.h / 2, '「' + label + '」中心', false);
      push(hlines, b.y + b.h, '「' + label + '」下边', false);
    }
    if (!boxes || !boxes.length) return { dx: 0, dy: 0, guides: { x: [], y: [] } };
    const bestAxis = (anchors, lines) => {
      let best = null;
      for (const a of anchors) {
        for (const ln of lines) {
          const d = ln.pos - a.pos;
          if (Math.abs(d) > threshold) continue;
          const score = Math.abs(d) - (ln.strong ? 0.4 : 0);
          if (!best || score < best.score) best = { delta: d, line: ln, anchor: a.label, score };
        }
      }
      return best;
    };
    let bestX = null, bestY = null;
    for (const b of boxes) {
      const ax = [
        { pos: b.x, label: '左边' }, { pos: b.x + b.w / 2, label: '中心' }, { pos: b.x + b.w, label: '右边' },
      ];
      const ay = [
        { pos: b.y, label: '上边' }, { pos: b.y + b.h / 2, label: '中心' }, { pos: b.y + b.h, label: '下边' },
      ];
      const bx = bestAxis(ax, vlines), by = bestAxis(ay, hlines);
      if (bx && (!bestX || bx.score < bestX.score)) bestX = bx;
      if (by && (!bestY || by.score < bestY.score)) bestY = by;
    }
    const out = { dx: 0, dy: 0, guides: { x: [], y: [] } };
    if (bestX) { out.dx = bestX.delta; out.guides.x.push({ pos: bestX.line.pos, label: bestX.line.label + ' · 吸附' + bestX.anchor }); }
    if (bestY) { out.dy = bestY.delta; out.guides.y.push({ pos: bestY.line.pos, label: bestY.line.label + ' · 吸附' + bestY.anchor }); }
    return out;
  }

  /* ---------------- 编辑动作：对齐 / 等距 / 整体缩放 / 锁定 ---------------- */
  function screenDeltaToLocal(obj, dx, dy) {
    if (obj.kind === 'bubble') return { x: dx, y: dy };
    const world = last.frame && last.frame.world;
    if (!world) return { x: dx, y: dy };
    try {
      const inv = world.inverse();
      return { x: inv.a * dx + inv.c * dy, y: inv.b * dx + inv.d * dy };
    } catch (_) { return { x: dx, y: dy }; }
  }
  function spriteMediaName(src) {
    const name = src.name || '';
    try {
      const info = MW.charInfo ? MW.charInfo(name, src.expression) : null;
      if (info && info.animation && info.animation !== 'NA') return info.animation;
    } catch (_) {}
    if (S.summary?.mediaByType?.Animation?.includes(name)) return name;
    return '';
  }
  function mediaOf(obj) {
    if (obj.kind === 'bubble') return obj.source && obj.source.media ? obj.source.media : '';
    return spriteMediaName(obj.source);
  }
  function editableSelection() {
    const objs = resolveTargets(last.frame, sel).filter((o) => !o.locked);
    if (!objs.length && sel.length) MW.toast('所选对象已锁定，请先在坐标卡片里解锁', 'warn');
    return objs;
  }
  async function alignSelection(mode) {
    if (!last.frame) return;
    const objs = editableSelection(); if (objs.length < 2) { if (objs.length === 1) MW.toast('对齐至少需要选中两个对象', 'warn'); return; }
    const minX = Math.min(...objs.map((o) => o.box.x)), maxX = Math.max(...objs.map((o) => o.box.x + o.box.w));
    const minY = Math.min(...objs.map((o) => o.box.y)), maxY = Math.max(...objs.map((o) => o.box.y + o.box.h));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const edits = objs.map((o) => {
      let dx = 0, dy = 0;
      if (mode === 'left') dx = minX - o.box.x;
      else if (mode === 'right') dx = maxX - (o.box.x + o.box.w);
      else if (mode === 'hcenter') dx = cx - (o.box.x + o.box.w / 2);
      else if (mode === 'top') dy = minY - o.box.y;
      else if (mode === 'bottom') dy = maxY - (o.box.y + o.box.h);
      else if (mode === 'vcenter') dy = cy - (o.box.y + o.box.h / 2);
      const d = screenDeltaToLocal(o, dx, dy);
      return { kind: o.kind, media: mediaOf(o), x: o.original.x + d.x, y: o.original.y + d.y };
    });
    const names = { left: '左对齐', right: '右对齐', hcenter: '水平居中', top: '顶对齐', bottom: '底对齐', vcenter: '垂直居中' };
    const ok = await applyObjectEdits(edits, names[mode] || '对齐对象');
    if (ok) MW.toast(`已${names[mode] || '对齐'} ${objs.length} 个对象`);
  }
  async function distributeSelection(axis) {
    if (!last.frame) return;
    const objs = editableSelection(); if (objs.length < 3) { if (objs.length) MW.toast('等距排列至少需要选中三个对象', 'warn'); return; }
    const key = axis === 'v' ? 'y' : 'x', size = axis === 'v' ? 'h' : 'w';
    const sorted = [...objs].sort((a, b) => (a.box[key] + a.box[size] / 2) - (b.box[key] + b.box[size] / 2));
    const first = sorted[0], lastOne = sorted[sorted.length - 1];
    const c0 = first.box[key] + first.box[size] / 2, c1 = lastOne.box[key] + lastOne.box[size] / 2;
    const edits = sorted.map((o, i) => {
      if (i === 0 || i === sorted.length - 1) return null;
      const want = c0 + (c1 - c0) * i / (sorted.length - 1);
      const cur = o.box[key] + o.box[size] / 2;
      const d = axis === 'v' ? screenDeltaToLocal(o, 0, want - cur) : screenDeltaToLocal(o, want - cur, 0);
      return { kind: o.kind, media: mediaOf(o), x: o.original.x + d.x, y: o.original.y + d.y };
    }).filter(Boolean);
    const ok = await applyObjectEdits(edits, axis === 'v' ? '纵向等距排列' : '横向等距排列');
    if (ok) MW.toast(`${axis === 'v' ? '纵向' : '横向'}等距排列已应用`);
  }
  async function scaleSelection(factor) {
    if (!last.frame) return;
    const objs = editableSelection(); if (!objs.length) return;
    const minX = Math.min(...objs.map((o) => o.box.x)), maxX = Math.max(...objs.map((o) => o.box.x + o.box.w));
    const minY = Math.min(...objs.map((o) => o.box.y)), maxY = Math.max(...objs.map((o) => o.box.y + o.box.h));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const world = last.frame.world;
    const edits = [];
    for (const o of objs) {
      const bcx = o.box.x + o.box.w / 2, bcy = o.box.y + o.box.h / 2;
      const tcx = cx + (bcx - cx) * factor, tcy = cy + (bcy - cy) * factor;
      if (o.kind === 'sprite') {
        const newScale = clamp(o.original.scale * factor, 0.05, 10);
        const k = newScale / (o.original.scale || 1);
        // 世界坐标中的新中心 -> 反推锚点，使缩放围绕组合中心进行
        let tx = tcx, ty = tcy;
        if (world) { try { const inv = world.inverse(); const p = inv.transformPoint({ x: tcx, y: tcy }); tx = p.x; ty = p.y; } catch (_) {} }
        const bcxW = o.item.box ? o.item.box.x + o.item.box.w / 2 : o.original.x;
        const bcyW = o.item.box ? o.item.box.y + o.item.box.h / 2 : o.original.y;
        const nx = tx - (bcxW - o.original.x) * k;
        const ny = ty - (bcyW - o.original.y) * k;
        edits.push({ kind: 'sprite', media: mediaOf(o), x: nx, y: ny, scale: newScale });
      } else {
        const d = screenDeltaToLocal(o, tcx - bcx, tcy - bcy);
        edits.push({ kind: 'bubble', media: mediaOf(o), x: o.original.x + d.x, y: o.original.y + d.y });
      }
    }
    const ok = await applyObjectEdits(edits, factor >= 1 ? '整体放大' : '整体缩小');
    if (ok) MW.toast(`已按 ${Math.round(factor * 100)}% 变换 ${objs.length} 个对象（气泡只移动位置，立绘同步缩放）`);
  }
  async function applyObjectEdits(edits, label) {
    if (MW.Stage && MW.Stage.applyEdits) return MW.Stage.applyEdits(edits, label);
    return false;
  }
  function toggleLocks() {
    if (!sel.length) return;
    const objs = resolveTargets(last.frame, sel);
    if (!objs.length) return;
    const lockNow = objs.some((o) => !o.locked); // 有未锁定的就全部锁定，否则全部解锁
    for (const o of objs) setLocked(o.kind, o.source, lockNow);
    MW.toast(lockNow ? `已锁定 ${objs.length} 个图层，防止误拖` : `已解锁 ${objs.length} 个图层`, 'ok', 1600);
    afterSelectionChange();
  }
  function togglePrimaryLock() {
    if (!sel.length) return;
    const objs = resolveTargets(last.frame, sel);
    if (!objs.length) return;
    const allLocked = objs.every((o) => o.locked);
    for (const o of objs) setLocked(o.kind, o.source, !allLocked);
    MW.toast(!allLocked ? `已锁定 ${objs.length} 个图层` : `已解锁 ${objs.length} 个图层`, 'ok', 1600);
    afterSelectionChange();
  }

  /* ---------------- 覆盖层绘制（不进导出/截图） ---------------- */
  let overlay, svg, tags, card, issuePanel;
  function ensureDom() {
    if (ui.ready) return;
    const shell = document.getElementById('stageShell');
    const area = document.getElementById('stageArea');
    if (!shell || !area) return;
    overlay = document.createElement('div');
    overlay.id = 'stageProOverlay';
    overlay.className = 'stage-pro-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = '<svg viewBox="0 0 1920 1080" preserveAspectRatio="none"></svg><div class="stage-pro-tags"></div>';
    shell.appendChild(overlay);
    svg = overlay.querySelector('svg'); tags = overlay.querySelector('.stage-pro-tags');

    card = document.createElement('section');
    card.id = 'stageGeoCard';
    card.className = 'stage-geo-card';
    card.hidden = true;
    card.setAttribute('aria-label', '坐标与组合变换');
    area.appendChild(card);

    issuePanel = document.createElement('section');
    issuePanel.id = 'stageIssuePanel';
    issuePanel.className = 'stage-issue-panel';
    issuePanel.hidden = true;
    issuePanel.setAttribute('aria-label', '构图检查');
    area.appendChild(issuePanel);
    card.addEventListener('click', onCardClick);
    issuePanel.addEventListener('click', onIssueClick);
    issuePanel.addEventListener('change', onIssueChange);
    ui.ready = true;
  }
  function onIssueChange(e) {
    if (e.target.matches('[data-sp-act="inspect-view"]')) {
      S.view.inspect = e.target.checked;
      try { localStorage.setItem('mw.stageInspect', S.view.inspect ? '1' : '0'); } catch (_) {}
      MW.Stage?.invalidate?.();
      refresh();
    }
  }
  const pct = (v, total) => (clamp(v / total * 100, 0, 100)).toFixed(2) + '%';
  function tagHTML(text, x, y, cls, key, below) {
    const left = clamp(x / W * 100, 1.2, 82);
    const top = clamp(y / H * 100, 2.2, 95);
    return `<span class="sp-tag ${cls || ''}${below ? ' below' : ''}" data-sp-key="${esc(key || '')}" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%">${esc(text)}</span>`;
  }
  const rnum = (n) => Number.isFinite(Number(n)) ? (Math.round(Number(n) * 100) / 100) : 0;
  function rectSVG(b, cls) {
    if (!b || !(b.w > 0) || !(b.h > 0)) return '';
    return `<rect class="sp-shape ${cls}" x="${rnum(b.x)}" y="${rnum(b.y)}" width="${rnum(b.w)}" height="${rnum(b.h)}"/>`;
  }
  function anchorSVG(x, y, hollow) {
    return `<g class="sp-anchor${hollow ? ' hollow' : ''}"><path d="M ${rnum(x - 15)} ${rnum(y)} H ${rnum(x + 15)} M ${rnum(x)} ${rnum(y - 15)} V ${rnum(y + 15)}"/><circle cx="${rnum(x)}" cy="${rnum(y)}" r="${hollow ? 6.5 : 4.5}"/></g>`;
  }
  function paintOverlay() {
    if (!ui.ready) return;
    if (S.mode !== 'pro' || !last.frame || !last.seg || S.playing || S.ui.cleanPreview) {
      svg.innerHTML = ''; tags.innerHTML = '';
      return;
    }
    const objs = objectMap();
    const selected = sel.map((k) => objs.get(k)).filter(Boolean);
    const selKeys = new Set(selected.map((o) => o.key));
    const parts = [], labels = [];
    // 选中对象：原始锚点、实际边界、文字区域
    for (const o of selected) {
      const b = o.box;
      if (o.kind === 'sprite') {
        parts.push(rectSVG(b, 'sp-bounds selected'));
        if (Math.hypot(o.anchorActual.x - o.anchor.x, o.anchorActual.y - o.anchor.y) > 0.8) {
          parts.push(`<path class="sp-link" d="M ${rnum(o.anchor.x)} ${rnum(o.anchor.y)} L ${rnum(o.anchorActual.x)} ${rnum(o.anchorActual.y)}"/>`);
          parts.push(anchorSVG(o.anchor.x, o.anchor.y, true));
          parts.push(anchorSVG(o.anchorActual.x, o.anchorActual.y, false));
        } else parts.push(anchorSVG(o.anchor.x, o.anchor.y, false));
        labels.push(tagHTML(`锚点 (${fmt(o.original.x)}, ${fmt(o.original.y)})`, o.anchor.x + 10, o.anchor.y - 8, 'anchor', o.key));
        labels.push(tagHTML(`边界 ${fmt(b.x)},${fmt(b.y)} ${fmt(b.w)}×${fmt(b.h)}`, b.x + 6, b.y + 5, 'bounds below', o.key));
        if (Math.hypot(o.anchorActual.x - o.anchor.x, o.anchorActual.y - o.anchor.y) > 1) {
          labels.push(tagHTML(`实际 (${fmt(o.actual.x)}, ${fmt(o.actual.y)})`, o.anchorActual.x + 10, o.anchorActual.y + 16, 'anchor below', o.key));
        }
        if (o.locked) labels.push(tagHTML('已锁定', Math.min(b.x + b.w, W) - 4, b.y + 22, 'warn below', o.key));
      } else {
        parts.push(rectSVG(b, 'sp-bounds selected'));
        const srcDiff = Math.hypot(o.actual.x - o.original.x, o.actual.y - o.original.y) > 0.8;
        if (srcDiff) parts.push(`<path class="sp-link" d="M ${rnum(o.anchor.x)} ${rnum(o.anchor.y)} L ${rnum(o.actual.x)} ${rnum(o.actual.y)}"/>`);
        parts.push(anchorSVG(o.anchor.x, o.anchor.y, true));
        if (srcDiff) parts.push(`<circle class="sp-dot" cx="${rnum(o.actual.x)}" cy="${rnum(o.actual.y)}" r="4.5"/>`);
        labels.push(tagHTML(`锚点 (${fmt(o.original.x)}, ${fmt(o.original.y)})`, o.anchor.x + 10, o.anchor.y - 8, 'anchor', o.key));
        labels.push(tagHTML(`边界 ${fmt(b.x)},${fmt(b.y)} ${fmt(b.w)}×${fmt(b.h)}`, b.x + 6, b.y + 5, 'bounds below', o.key));
        const t = o.text;
        if (t && t.hasText && t.w > 0 && t.h > 0) {
          const bad = t.overflowX || t.overflowY || (t.x + t.w > b.x + b.w + 0.5) || (t.y + t.h > b.y + b.h + 0.5);
          parts.push(rectSVG({ x: t.x, y: t.y, w: t.w, h: t.h }, 'sp-text' + (bad ? ' over' : '')));
          labels.push(tagHTML(`文字区 ${fmt(t.x)},${fmt(t.y)} ${fmt(t.w)}×${fmt(t.h)}${bad ? ' · 溢出' : ''}`, t.x + 6, t.y - 4, bad ? 'bad' : 'text', o.key));
          if (bad) {
            const overX = Math.max(0, t.x + t.w - (b.x + b.w), t.w - t.innerW);
            const overY = Math.max(0, t.y + t.h - (b.y + b.h), t.h - t.available);
            labels.push(tagHTML(`文字溢出${overX > 0.5 ? ' 右' + fmt(overX) + 'px' : ''}${overY > 0.5 ? ' 下' + fmt(overY) + 'px' : ''}`, t.x + t.w + 4, t.y + t.h + 14, 'bad below', o.key));
          }
        }
        if (o.locked) labels.push(tagHTML('已锁定', Math.min(b.x + b.w, W) - 4, b.y + 22, 'warn below', o.key));
      }
    }
    // 未选中对象的问题标记（构图检查）
    if (S.view.inspect !== false) {
      const byKey = new Map();
      for (const it of last.analysis.issues) {
        if (selKeys.has(it.key)) continue;
        if (!byKey.has(it.key)) byKey.set(it.key, []);
        byKey.get(it.key).push(it);
      }
      for (const [key, list] of byKey) {
        const o = objs.get(key); if (!o) continue;
        const worst = list.some((it) => it.severity === 'error') ? 'error' : 'warn';
        const b = o.box;
        parts.push(rectSVG({ x: b.x - 5, y: b.y - 5, w: b.w + 10, h: b.h + 10 }, 'sp-issue-outline ' + worst));
        if (o.kind === 'bubble' && o.text && o.text.hasText && list.some((it) => it.kind === 'text')) {
          const t = o.text;
          parts.push(rectSVG({ x: t.x, y: t.y, w: t.w, h: t.h }, 'sp-text over'));
        }
        const first = list[0];
        labels.push(tagHTML(first.title + (list.length > 1 ? ` +${list.length - 1}` : ''), b.x + 4, b.y - 4, worst === 'error' ? 'bad' : 'warn', key));
      }
    }
    // 拖动吸附参考线
    if (guides) {
      for (const g of guides.x || []) {
        parts.push(`<line class="sp-guide" x1="${rnum(g.pos)}" y1="0" x2="${rnum(g.pos)}" y2="${H}"/>`);
        labels.push(tagHTML(g.label, g.pos + 4, 40, 'guide', 'guide'));
      }
      for (const g of guides.y || []) {
        parts.push(`<line class="sp-guide" x1="0" y1="${rnum(g.pos)}" x2="${W}" y2="${rnum(g.pos)}"/>`);
        labels.push(tagHTML(g.label, 14, g.pos - 4, 'guide', 'guide'));
      }
    }
    // 框选矩形
    if (marquee) parts.push(rectSVG(marquee, 'sp-marquee'));
    // 拖动实时坐标提示（跟手显示，不重建整张卡片）
    if (dragTip) labels.push(tagHTML(dragTip.text, dragTip.x + 14, dragTip.y + 22, 'dragtip', 'dragtip', true));
    svg.innerHTML = parts.join('');
    tags.innerHTML = labels.join('');
  }

  /* ---------------- 坐标卡片 ---------------- */
  function objIssues(key) { return last.analysis.issues.filter((it) => it.key === key); }
  function cardHTML() {
    const objs = resolveTargets(last.frame, sel);
    if (!objs.length) return '';
    if (objs.length === 1) {
      const o = objs[0];
      const rows = [];
      rows.push(`<div class="sp-row"><span>原稿锚点</span><b data-geo="anchor">(${fmt(o.original.x)}, ${fmt(o.original.y)})${o.kind === 'sprite' ? ' · 缩放 ' + fmtS(o.original.scale) : ''}</b></div>`);
      rows.push(`<div class="sp-row"><span>实际边界</span><b data-geo="bounds">(${fmt(o.box.x)}, ${fmt(o.box.y)}) ${fmt(o.box.w)}×${fmt(o.box.h)}</b></div>`);
      if (o.kind === 'sprite') {
        if (Math.abs(o.actual.x - o.original.x) > 0.05 || Math.abs(o.actual.y - o.original.y) > 0.05 || Math.abs(o.actual.scale - o.original.scale) > 0.001) {
          rows.push(`<div class="sp-row"><span>实际绘制</span><b data-geo="actual">(${fmt(o.actual.x)}, ${fmt(o.actual.y)}) · 缩放 ${fmtS(o.actual.scale)}</b></div>`);
        }
      } else {
        const t = o.text;
        if (t && t.hasText) {
          const bad = t.overflowX || t.overflowY || (t.x + t.w > o.box.x + o.box.w + 0.5) || (t.y + t.h > o.box.y + o.box.h + 0.5);
          rows.push(`<div class="sp-row${bad ? ' bad' : ''}"><span>文字区域</span><b data-geo="text">(${fmt(t.x)}, ${fmt(t.y)}) ${fmt(t.w)}×${fmt(t.h)} · ${t.lineCount} 行${bad ? ' · 溢出' : ''}</b></div>`);
        }
      }
      const its = objIssues(o.key);
      if (its.length) {
        for (const it of its) rows.push(`<div class="sp-row ${it.severity}"><span>${it.severity === 'error' ? '问题' : '提示'}</span><b data-geo="issue">${esc(it.title)}：${esc(it.detail)}</b></div>`);
      } else rows.push(`<div class="sp-row ok"><span>构图</span><b data-geo="ok">当前帧未发现文字溢出、越界或异常缩放</b></div>`);
      return `<div class="sp-card-head"><b>坐标</b><span class="sp-kind">${o.kind === 'sprite' ? '立绘' : '气泡'} · ${esc(o.name)}</span><button class="sp-x" type="button" data-sp-act="clear" aria-label="取消选择" title="取消选择">×</button></div>
        <div class="sp-rows">${rows.join('')}</div>
        <div class="sp-card-foot">
          <button type="button" class="sp-btn" data-sp-act="lock" data-locked="${o.locked ? '1' : '0'}" title="锁定后不会被误拖（快捷键 L）">${icon(o.locked ? 'lock' : 'unlock')}<span>${o.locked ? '已锁定 · 点击解锁' : '未锁定 · 点击锁定'}</span></button>
          <span class="sp-note">只提示，不自动改坐标</span>
        </div>`;
    }
    const lockedN = objs.filter((o) => o.locked).length;
    const names = objs.map((o) => o.name).slice(0, 4).join('、') + (objs.length > 4 ? '…' : '');
    return `<div class="sp-card-head"><b>已选 ${objs.length} 个对象</b><span class="sp-kind">${esc(names)}</span><button class="sp-x" type="button" data-sp-act="clear" aria-label="取消选择" title="取消选择">×</button></div>
      <div class="sp-rows"><div class="sp-row"><span>状态</span><b>${lockedN ? `其中 ${lockedN} 个已锁定（不会移动）` : '全部可移动'} · 按住 Shift 点击增减</b></div></div>
      <div class="sp-actions">
        <div class="sp-group"><span>对齐</span>
          <button type="button" class="sp-mini" data-sp-act="align-left" title="左对齐">左</button>
          <button type="button" class="sp-mini" data-sp-act="align-hcenter" title="水平居中">中</button>
          <button type="button" class="sp-mini" data-sp-act="align-right" title="右对齐">右</button>
          <button type="button" class="sp-mini" data-sp-act="align-top" title="顶对齐">上</button>
          <button type="button" class="sp-mini" data-sp-act="align-vcenter" title="垂直居中">中</button>
          <button type="button" class="sp-mini" data-sp-act="align-bottom" title="底对齐">下</button>
        </div>
        <div class="sp-group"><span>等距</span>
          <button type="button" class="sp-mini" data-sp-act="dist-h" title="横向等距（至少 3 个）"${objs.length < 3 ? ' disabled' : ''}>横</button>
          <button type="button" class="sp-mini" data-sp-act="dist-v" title="纵向等距（至少 3 个）"${objs.length < 3 ? ' disabled' : ''}>纵</button>
        </div>
        <div class="sp-group"><span>整体缩放</span>
          <button type="button" class="sp-mini" data-sp-act="scale-down" title="围绕组合中心缩小 10%（立绘缩放，气泡只移动）">−10%</button>
          <button type="button" class="sp-mini" data-sp-act="scale-up" title="围绕组合中心放大 10%">+10%</button>
        </div>
      </div>
      <div class="sp-card-foot">
        <button type="button" class="sp-btn" data-sp-act="lock">${icon(lockedN === objs.length ? 'lock' : 'unlock')}<span>${lockedN === objs.length ? '解锁全部' : '锁定全部'}</span></button>
        <span class="sp-note">只提示，不自动改坐标</span>
      </div>`;
  }
  function updateCard() {
    if (!ui.ready) return;
    const show = S.mode === 'pro' && !S.playing && !S.ui.cleanPreview && sel.length > 0 && last.frame;
    card.hidden = !show;
    if (show) card.innerHTML = cardHTML();
  }
  async function onCardClick(e) {
    const btn = e.target.closest('[data-sp-act]');
    if (!btn || btn.disabled) return;
    e.preventDefault(); e.stopPropagation();
    const act = btn.dataset.spAct;
    if (act === 'clear') { clearSelection(); return; }
    if (act === 'lock') { togglePrimaryLock(); return; }
    if (act.startsWith('align-')) { await alignSelection(act.slice(6)); return; }
    if (act === 'dist-h') { await distributeSelection('h'); return; }
    if (act === 'dist-v') { await distributeSelection('v'); return; }
    if (act === 'scale-down') { await scaleSelection(0.9); return; }
    if (act === 'scale-up') { await scaleSelection(1.1); return; }
  }

  /* ---------------- 构图检查面板 ---------------- */
  function updateIssuePanel() {
    if (!ui.ready) return;
    const open = !!S.ui.issuePanel && S.mode === 'pro' && !S.ui.cleanPreview;
    issuePanel.hidden = !open;
    if (!open) return;
    const issues = last.analysis.issues;
    const errs = issues.filter((i) => i.severity === 'error').length;
    const warns = issues.length - errs;
    const objs = objectMap();
    const rows = issues.map((it) => {
      const o = objs.get(it.key);
      return `<button type="button" class="sp-issue ${it.severity}${sel.includes(it.key) ? ' on' : ''}" data-sp-issue="${esc(it.key)}" title="点击选中该对象查看坐标">
        <i></i><span><b>${esc(it.title)}</b><small>${esc(it.detail)}</small></span></button>`;
    }).join('');
    issuePanel.innerHTML = `<div class="sp-issues-head"><b>构图检查</b>${errs || warns ? `<em class="err">${errs ? errs + ' 问题' : ''}</em>${warns ? `<em class="warn">${warns} 提示</em>` : ''}` : '<em class="ok">无异常</em>'}
        <label class="sp-toggle"><input type="checkbox" data-sp-act="inspect-view" ${S.view.inspect !== false ? 'checked' : ''}>画面标记</label>
        <button class="sp-x" type="button" data-sp-act="close-issues" aria-label="关闭构图检查">×</button></div>
      <div class="sp-issues-list">${rows || '<div class="sp-empty">当前帧未发现文字溢出、素材越界或异常缩放。</div>'}</div>
      <div class="sp-issues-foot">检查器只提示，不自动修改任何已设置的坐标；需要调整时请主动拖动或使用对齐按钮。</div>`;
  }
  async function onIssueClick(e) {
    const actEl = e.target.closest('[data-sp-act]');
    if (actEl) {
      if (actEl.dataset.spAct === 'close-issues') { S.ui.issuePanel = false; updateIssuePanel(); updateToolbar(); return; }
      return;
    }
    const btn = e.target.closest('[data-sp-issue]');
    if (!btn) return;
    const key = btn.dataset.spIssue;
    if (key) {
      select([key]);
      updateIssuePanel();
      if (MW.Stage?.invalidate) MW.Stage.invalidate();
    }
  }
  /* ---------------- 工具栏按钮 ---------------- */
  function updateToolbar() {
    const coords = document.getElementById('coordsBtn');
    const inspect = document.getElementById('inspectBtn');
    const snap = document.getElementById('stageSnapBtn');
    const pop = document.getElementById('popoutBtn');
    const count = document.getElementById('inspectCount');
    if (coords) { coords.classList.toggle('active', S.view.coords !== false); coords.setAttribute('aria-pressed', S.view.coords !== false); }
    if (inspect) { inspect.classList.toggle('active', !!S.ui.issuePanel); inspect.setAttribute('aria-pressed', !!S.ui.issuePanel); }
    if (snap) { snap.classList.toggle('active', S.view.snap !== false); snap.setAttribute('aria-pressed', S.view.snap !== false); }
    if (pop) { pop.classList.toggle('active', !!(floating.win && !floating.win.closed)); pop.setAttribute('aria-pressed', !!(floating.win && !floating.win.closed)); }
    if (count) {
      const n = last.analysis.issues.length;
      count.hidden = !n;
      count.textContent = String(n);
      count.dataset.sev = last.analysis.issues.some((i) => i.severity === 'error') ? 'error' : 'warn';
    }
    const snapTip = S.view.snap !== false ? '智能吸附已开启：拖动时对齐中心线/边缘/其它对象；按住 Alt 临时关闭' : '智能吸附已关闭：点击开启';
    if (snap) { snap.title = snapTip; snap.dataset.tip = snapTip; }
  }
  function initToolbar() {
    const coords = document.getElementById('coordsBtn');
    const inspect = document.getElementById('inspectBtn');
    const snap = document.getElementById('stageSnapBtn');
    const pop = document.getElementById('popoutBtn');
    // 记住上轮开关
    try {
      if (localStorage.getItem('mw.stageCoords') === '0') S.view.coords = false;
      if (localStorage.getItem('mw.stageInspect') === '0') S.view.inspect = false;
      if (localStorage.getItem('mw.stageSnap') === '0') S.view.snap = false;
    } catch (_) {}
    if (S.view.coords === undefined) S.view.coords = true;
    if (S.view.inspect === undefined) S.view.inspect = true;
    if (S.view.snap === undefined) S.view.snap = true;
    if (coords) coords.onclick = () => {
      S.view.coords = !(S.view.coords !== false);
      try { localStorage.setItem('mw.stageCoords', S.view.coords ? '1' : '0'); } catch (_) {}
      MW.Stage?.invalidate?.(); updateToolbar(); refresh();
      MW.toast(S.view.coords ? '坐标可视化已开启：点选对象显示锚点、边界和文字区域' : '坐标可视化已关闭', 'ok', 1600);
    };
    if (inspect) inspect.onclick = () => {
      S.ui.issuePanel = !S.ui.issuePanel;
      if (S.ui.issuePanel) { S.view.inspect = true; }
      MW.Stage?.invalidate?.(); updateIssuePanel(); updateToolbar(); refresh();
    };
    if (snap) snap.onclick = () => {
      S.view.snap = !(S.view.snap !== false);
      try { localStorage.setItem('mw.stageSnap', S.view.snap ? '1' : '0'); } catch (_) {}
      updateToolbar();
      MW.toast(S.view.snap ? '智能吸附已开启，按住 Alt 拖动可临时关闭' : '智能吸附已关闭', 'ok', 1600);
    };
    if (pop) pop.onclick = () => openFloating();
  }

  /* ---------------- 主刷新入口（由 stage.js 每次真实绘制后调用） ---------------- */
  let quietMode = '';
  function render(frame, seg) {
    if (!S.view || S.doc == null) return;
    const mode = S.mode !== 'pro' ? 'hidden' : frame && seg && S.playing ? 'playing' : '';
    if (mode && mode === quietMode) return;
    quietMode = mode;
    ensureDom();
    if (S.mode !== 'pro') {
      if (svg) svg.innerHTML = '';
      if (tags) tags.innerHTML = '';
      if (card) card.hidden = true;
      if (issuePanel) issuePanel.hidden = true;
      return;
    }
    // 播放时不做构图测量，避免拖慢 60fps 预览；暂停后的下一帧会重新分析并显示。
    if (frame && seg && S.playing) { paintOverlay(); updateCard(); updateToolbar(); return; }
    if (!frame || !seg) {
      last = { frame: null, seg: null, line: 0, analysis: { objects: [], issues: [] } };
      sel = [];
    } else {
      ensureAnalysis(frame, seg);
      pruneSelection();
    }
    paintOverlay();
    if (dragging) return;             // 拖动中不重建坐标卡片、检查面板和角标，松手后再统一刷新
    updateCard();
    updateIssuePanel();
    updateToolbar();
  }
  function refresh() {
    if (last.frame && last.seg) {
      last = { frame: last.frame, seg: last.seg, line: last.line, analysis: analyze(last.frame, last.seg) };
      pruneSelection();
    }
    paintOverlay(); updateCard(); updateIssuePanel(); updateToolbar();
  }
  function setGuides(g, silent) { guides = g && ((g.x && g.x.length) || (g.y && g.y.length)) ? g : null; if (!silent) paintOverlay(); }
  function setMarquee(rect, silent) { marquee = rect || null; if (!silent) paintOverlay(); }
  function setDragTip(info, silent) { dragTip = info && info.text ? info : null; if (!silent) paintOverlay(); }
  function setDragging(on) {
    dragging = !!on;
    if (!dragging) dragTip = null;
    if (!dragging) { paintOverlay(); updateCard(); }
  }
  function clearDragVisuals() { guides = null; marquee = null; dragTip = null; dragging = false; paintOverlay(); }

  /* ---------------- 跨屏浮动工作区（副屏预览 + 时间轴） ---------------- */
  const floating = { win: null, mode: '', raf: 0, cleanup: [], lastTs: 0 };
  const FLOAT_CSS = `
    *{box-sizing:border-box}html,body{margin:0;height:100%;background:#0b0d11;color:#e9e5dc;font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;overflow:hidden}
    body{display:flex;flex-direction:column}
    .fp-top{display:flex;align-items:center;gap:10px;padding:8px 12px;background:#141821;border-bottom:1px solid #252b36;font-size:12px;flex:0 0 auto}
    .fp-top b{font-size:13px;letter-spacing:.02em}.fp-top .grow{flex:1}
    .fp-top .meta{color:#9aa3b2;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .fp-btn{border:1px solid #2f3846;background:#1a202b;color:#e9e5dc;border-radius:6px;padding:4px 9px;font-size:12px;cursor:pointer}
    .fp-btn:hover{background:#232b39}.fp-btn.primary{background:#127fae;border-color:#127fae;color:#fff}
    .fp-stage{flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center;background:#050607;padding:8px}
    #fpPreview{max-width:100%;max-height:100%;width:auto;height:auto;aspect-ratio:16/9;background:#050607;border-radius:4px;box-shadow:0 8px 30px rgba(0,0,0,.4)}
    .fp-bar{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:7px 12px;background:#141821;border-top:1px solid #252b36}
    .fp-bar .name{color:#c8d2e0;font-size:12px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
    .fp-tl{width:100%;height:96px;display:block;background:#0e1218;border-radius:4px;cursor:pointer;flex:0 0 auto}
    .fp-tlwrap{flex:0 0 auto;padding:8px 12px 10px;background:#11151d;border-top:1px solid #252b36}
    .fp-hint{color:#7c8798;font-size:11px;margin-top:5px;display:flex;gap:10px;justify-content:space-between}
  `;
  function floatBody() {
    return `<div class="fp-top"><b>摸工坊 · 副屏工作区</b><span class="meta" id="fpLine">—</span><span class="grow"></span>
        <button class="fp-btn" data-fp="fullscreen" title="全屏">全屏</button><button class="fp-btn" data-fp="close" title="关闭副屏窗口">收回</button></div>
      <div class="fp-stage"><canvas id="fpPreview" width="1280" height="720"></canvas></div>
      <div class="fp-bar">
        <button class="fp-btn" data-fp="prev" title="上一句">⏮</button>
        <button class="fp-btn primary" data-fp="toggle" id="fpPlay" title="播放 / 暂停">▶</button>
        <button class="fp-btn" data-fp="next" title="下一句">⏭</button>
        <span class="meta" id="fpTime">00:00.00 / 00:00.00</span>
        <span class="name" id="fpNow">—</span>
      </div>
      <div class="fp-tlwrap"><canvas id="fpTimeline" class="fp-tl" width="1200" height="96"></canvas>
        <div class="fp-hint"><span>点时间轴或拖动定位；预览与主窗口同步</span><span id="fpState">已连接</span></div></div>`;
  }
  function fmtClock(frames, fps) {
    const f = Math.max(0, Number(frames) || 0) / Math.max(1, fps || 30);
    const m = Math.floor(f / 60), s = Math.floor(f % 60), cs = Math.floor((f % 1) * 100);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
  }
  function wireFloating(win, mode) {
    const doc = win.document;
    const on = (el, ev, fn) => { if (!el) return; el.addEventListener(ev, fn); floating.cleanup.push(() => { try { el.removeEventListener(ev, fn); } catch (_) {} }); };
    on(doc, 'click', (e) => {
      const b = e.target.closest('[data-fp]'); if (!b) return;
      const act = b.dataset.fp;
      if (act === 'close') { closeFloating(); return; }
      if (act === 'fullscreen') { try { doc.documentElement.requestFullscreen?.().catch?.(() => {}); } catch (_) {} return; }
      if (S.playing && act === 'toggle') { MW.pause(); return; }
      if (act === 'toggle') { MW.togglePlay(); return; }
      if (act === 'prev') { MW.pause(); MW.gotoSeg(-1); return; }
      if (act === 'next') { MW.pause(); MW.gotoSeg(1); return; }
    });
    const tl = doc.getElementById('fpTimeline');
    const seekAt = (e) => {
      if (!tl || !S.tl) return;
      const r = tl.getBoundingClientRect();
      const ratio = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
      MW.seekFrame(Math.round(ratio * Math.max(0, (S.tl.totalFrames || 1) - 1)));
    };
    on(tl, 'pointerdown', (e) => { try { tl.setPointerCapture(e.pointerId); } catch (_) {} seekAt(e); });
    on(tl, 'pointermove', (e) => { if (e.buttons & 1) seekAt(e); });
    on(win, 'pagehide', () => { if (floating.win === win) cleanupFloating(); });
  }
  function drawFloating(doc, srcCanvas) {
    const pv = doc.getElementById('fpPreview');
    if (pv) {
      const ctx = pv.getContext('2d');
      ctx.fillStyle = '#050607'; ctx.fillRect(0, 0, pv.width, pv.height);
      if (srcCanvas && srcCanvas.width) {
        const r = Math.min(pv.width / srcCanvas.width, pv.height / srcCanvas.height);
        const dw = srcCanvas.width * r, dh = srcCanvas.height * r;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(srcCanvas, (pv.width - dw) / 2, (pv.height - dh) / 2, dw, dh);
      }
    }
    const tl = doc.getElementById('fpTimeline');
    const fps = (S.tl && S.tl.fps) || 30;
    const total = Math.max(1, (S.tl && S.tl.totalFrames) || 1);
    if (tl) {
      const g = tl.getContext('2d'), w = tl.width, h = tl.height;
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#0e1218'; g.fillRect(0, 0, w, h);
      // 刻度背景
      g.fillStyle = '#151b24';
      const step = total > 3000 ? 300 : total > 900 ? 90 : total > 300 ? 30 : 10;
      for (let f = 0; f < total; f += step) { const x = f / total * w; g.fillRect(x, 0, 1, h); }
      // 片段条
      const segs = (S.tl && S.tl.segments) || [];
      for (const s of segs) {
        if (!(s.frames > 0)) continue;
        const x = s.start / total * w, sw = Math.max(1, s.frames / total * w);
        const hasDlg = !!s.dialogue;
        const isCur = s.line === S.selection.line;
        g.fillStyle = hasDlg ? (isCur ? '#2f8fe0' : '#27506f') : (isCur ? '#3e4c60' : '#27313e');
        g.fillRect(x, 16, sw, 34);
        if (sw > 2) { g.fillStyle = hasDlg ? '#7fc0f0' : '#56667a'; g.fillRect(x, 50, sw, 3); }
        if (s.chapter) { g.fillStyle = 'rgba(228,180,95,.5)'; g.fillRect(x, 12, 1, 42); }
      }
      // 当前句
      const seg = MW.segAt ? MW.segAt(S.time) : null;
      if (seg && seg.frames > 0) {
        const x = seg.start / total * w, sw = Math.max(1, seg.frames / total * w);
        g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1; g.strokeRect(x + .5, 16.5, Math.max(1, sw - 1), 38);
      }
      // 播放头
      const px = clamp(S.time / total, 0, 1) * w;
      g.fillStyle = '#ffb454'; g.fillRect(px - 1, 6, 2, 62);
      g.beginPath(); g.moveTo(px - 5, 6); g.lineTo(px + 5, 6); g.lineTo(px, 14); g.closePath(); g.fill();
      // 文字刻度
      g.fillStyle = '#8a95a6'; g.font = '11px "Microsoft YaHei",sans-serif'; g.textBaseline = 'bottom';
      for (let f = 0; f <= total; f += step * 4) { const x = Math.min(w - 34, f / total * w + 3); g.fillText(fmtClock(f, fps).slice(0, 5), x, h - 6); }
      g.fillStyle = '#667182'; g.textBaseline = 'top';
      if (S.selection.line) g.fillText('选中：第 ' + S.selection.line + ' 行', 8, 20);
    }
    const elLine = doc.getElementById('fpLine'), elTime = doc.getElementById('fpTime'), elNow = doc.getElementById('fpNow'), elPlay = doc.getElementById('fpPlay'), elState = doc.getElementById('fpState');
    const seg = MW.segAt ? MW.segAt(S.time) : null;
    if (elLine) elLine.textContent = seg ? (seg.label || ('第 ' + seg.line + ' 行')) : '暂无画面';
    if (elTime) elTime.textContent = fmtClock(S.time, fps) + ' / ' + fmtClock(total, fps);
    if (elNow) elNow.textContent = seg && seg.dialogue ? (seg.dialogue.text || '').replace(/\s+/g, ' ').slice(0, 60) : '';
    if (elPlay) elPlay.textContent = S.playing ? '⏸' : '▶';
    if (elState) elState.textContent = S.playing ? '播放中' : '已暂停 · 与主窗口同步';
  }
  function cleanupFloating() {
    cancelAnimationFrame(floating.raf); floating.raf = 0;
    for (const off of floating.cleanup.splice(0)) { try { off(); } catch (_) {} }
    const win = floating.win; floating.win = null; floating.mode = ''; floating.lastTs = 0;
    if (win && !win.closed) { try { win.close(); } catch (_) {} }
    updateToolbar();
  }
  function closeFloating() { cleanupFloating(); }
  function startFloatingLoop(win) {
    const tick = (ts) => {
      if (floating.win !== win || win.closed) { if (floating.win === win) cleanupFloating(); return; }
      if (!floating.lastTs || ts - floating.lastTs >= 33) {
        floating.lastTs = ts;
        try {
          const doc = win.document;
          const src = document.getElementById('stageCanvas');
          drawFloating(doc, src);
        } catch (_) {}
      }
      floating.raf = requestAnimationFrame(tick);
    };
    floating.raf = requestAnimationFrame(tick);
  }
  async function pickSecondScreen() {
    if (!('getScreenDetails' in window)) return null;
    try {
      const sd = await window.getScreenDetails();
      const list = sd.screens || [];
      const cur = sd.currentScreen || window.screen;
      return list.find((s) => s !== cur) || list.find((s) => s !== window.screen) || null;
    } catch (_) { return null; }
  }
  async function tryPiP() {
    if (!(window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === 'function')) return '';
    try {
      const pw = await window.documentPictureInPicture.requestWindow({ width: 1180, height: 760 });
      pw.document.title = '摸工坊 · 副屏工作区';
      pw.document.head.innerHTML = '<meta charset="utf-8"><style>' + FLOAT_CSS + '</style>';
      pw.document.body.innerHTML = floatBody();
      floating.win = pw; floating.mode = 'pip';
      wireFloating(pw, 'pip'); startFloatingLoop(pw); updateToolbar();
      MW.toast('副屏工作区已打开（置顶浮窗）：可直接拖到第二显示器', 'ok', 2400);
      return 'pip';
    } catch (_) { return ''; }
  }
  function openPopupWindow() {
    // 必须在用户点击的同步激活期内调用，不能先 await 屏幕权限或 PiP。
    const w = 1180, h = 760;
    const left = Math.round(Math.max(0, (window.screenX ?? 60) + 48));
    const top = Math.round(Math.max(0, (window.screenY ?? 60) + 48));
    let pw = null;
    try {
      pw = window.open('', 'mwStageFloating', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    } catch (_) { pw = null; }
    if (!pw) return null;
    try {
      pw.document.open();
      pw.document.write('<!doctype html><html><head><meta charset="utf-8"><title>摸工坊 · 副屏工作区</title><style>' + FLOAT_CSS + '</style></head><body>' + floatBody() + '</body></html>');
      pw.document.close();
    } catch (_) { try { pw.close(); } catch (__) {} return null; }
    floating.win = pw; floating.mode = 'window';
    try { pw.focus(); } catch (_) {}
    wireFloating(pw, 'window'); startFloatingLoop(pw); updateToolbar();
    return pw;
  }
  async function openFloating(prefer) {
    if (floating.win && !floating.win.closed) { closeFloating(); return 'closed'; }
    if (prefer === 'pip') {
      const r = await tryPiP();
      if (r) return r;
    }
    // 浏览器版：直接同步开独立 OS 窗口，最稳且可由系统拖到第二显示器；
    // 桌面壳（Tauri 拒绝 window.open）返回 null 时，再尝试 Document PiP 置顶浮窗。
    const pw = openPopupWindow();
    if (pw) {
      let second = null;
      try {
        second = await pickSecondScreen();
        if (second && floating.win === pw) {
          const w = 1180, h = 760;
          const sx = Math.round((second.availLeft ?? second.left ?? 0) + Math.max(0, ((second.availWidth ?? second.width ?? 1280) - w) / 2));
          const sy = Math.round((second.availTop ?? second.top ?? 0) + Math.max(0, ((second.availHeight ?? second.height ?? 800) - h) / 2));
          pw.moveTo(sx, sy);
          pw.resizeTo(Math.min(w, second.availWidth || w), Math.min(h, second.availHeight || h));
        }
      } catch (_) {}
      MW.toast(second ? '副屏工作区已打开，并放到另一块显示器' : '副屏工作区已打开：可拖到第二显示器（预览 + 时间轴同步）', 'ok', 2400);
      return 'window';
    }
    if (prefer !== 'window') {
      const r = await tryPiP();
      if (r) return r;
    }
    MW.toast('副屏窗口被拦截，或当前桌面壳不允许新窗口；请用浏览器版或允许弹出窗口', 'warn', 2800);
    return '';
  }

  /* ---------------- 键盘（L 锁定 / 取消选择由卡片按钮） ---------------- */
  function isTyping(e) {
    const t = e.target;
    if (!t || !t.closest) return false;
    if (t.closest('input,textarea,select,[contenteditable="true"],[contenteditable=""]')) return true;
    return false;
  }
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || isTyping(e)) return;
    if (document.getElementById('modalRoot')?.classList.contains('open')) return;
    if ((e.key === 'l' || e.key === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (S.mode !== 'pro' || !sel.length) return;
      e.preventDefault();
      togglePrimaryLock();
    }
  });

  /* ---------------- 生命周期与导出 ---------------- */
  function init() {
    loadLocks();
    ensureDom();
    initToolbar();
    MW.on('project', () => { quietMode = ''; sel = []; guides = null; marquee = null; dragTip = null; dragging = false; loadLocks(); refresh(); });
    MW.on('playing', () => { quietMode = ''; });
    MW.on('view', () => { quietMode = ''; updateToolbar(); });
    if (document.fonts?.ready) document.fonts.ready.then(() => { if (last.frame) refresh(); }).catch(() => {});
    // 默认值挂到 S.view（stage.js 已读取 coords/inspect/snap，缺省为启用）
    updateToolbar();
  }
  MW.StagePro = {
    init, render, refresh,
    keyOf, select, toggleSelect, clearSelection, keys: () => sel.slice(), isSelected: (k) => sel.includes(k),
    isLocked, setLocked, lockId, defaultLocked,
    setGuides, setMarquee, setDragTip, setDragging, clearDragVisuals,
    snapAdjust, objectsInRect, resolveTargets,
    analyze, togglePrimaryLock, toggleLocks,
    alignSelection, distributeSelection, scaleSelection,
    openFloating, closeFloating, floatMode: () => floating.mode, get floatingOpen() { return !!(floating.win && !floating.win.closed); },
    snapshot: () => ({
      selection: sel.slice(),
      issues: last.analysis.issues.map((i) => ({ kind: i.kind, severity: i.severity, key: i.key, title: i.title, detail: i.detail })),
      objects: last.analysis.objects.map((o) => ({
        kind: o.kind, key: o.key, name: o.name, original: o.original, actual: o.actual, box: o.box,
        text: o.text ? { x: o.text.x, y: o.text.y, w: o.text.w, h: o.text.h, innerW: o.text.innerW, available: o.text.available, lineCount: o.text.lineCount, scale: o.text.scale, overflowX: o.text.overflowX, overflowY: o.text.overflowY } : null,
        locked: o.locked,
      })),
      guides: guides ? { x: (guides.x || []).map((g) => ({ pos: g.pos, label: g.label })), y: (guides.y || []).map((g) => ({ pos: g.pos, label: g.label })) } : null,
      marquee: marquee ? { ...marquee } : null,
      panelOpen: !!S.ui.issuePanel,
      floatingOpen: !!(floating.win && !floating.win.closed),
    }),
    lockStoreKey,
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window.MW);
