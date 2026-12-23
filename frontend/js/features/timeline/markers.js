/* Layer: features/timeline
 * Responsibility: 工程级时间轴打标（doc.overrides.markers）的规范化、读写、跳转、增删改与编辑弹窗。
 * Depends on: window.MW（MW.S、MW.mark、MW.emit、MW.autosave、MW.selectLine、MW.segAt、MW.toast、MW.Dialogs）；
 *            由 timeline.js 注入 MARK_COLORS / clamp / esc / fmtTime / totalFrames / locate。
 * Exposes: MW.Features.Timeline.createMarkers(ctx) -> { MARK_COLORS, markerColor, sanitizeMarkers, markersOf,
 *          maxMarkerFrame, markerFps, markerTimeText, nextMarkerName, writeMarkers, markerById, jumpToMarker,
 *          jumpMarker, addMarkerAt, updateMarker, removeMarker, editMarker }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createMarkers(ctx) {
    const { MARK_COLORS, clamp, esc, fmtTime, totalFrames, locate } = ctx;

    function markerColor(raw, i = 0) {
      const c = String(raw || '').trim();
      return /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : MARK_COLORS[i % MARK_COLORS.length];
    }
    function sanitizeMarkers(list) {
      const src = Array.isArray(list) ? list : [];
      const seen = new Set();
      const out = [];
      src.forEach((raw, i) => {
        if (!raw || typeof raw !== 'object') return;
        const frame = Math.round(Number(raw.frame));
        if (!Number.isFinite(frame)) return;
        let id = String(raw.id || '').trim();
        if (!id) id = 'mk-' + Math.max(0, frame) + '-' + i;
        while (seen.has(id)) id += '-' + (i + 1);
        seen.add(id);
        let name = String(raw.name == null ? '' : raw.name).replace(/\s+/g, ' ').trim().slice(0, 40);
        if (!name) name = '标记 ' + (out.length + 1);
        out.push({ id, frame: Math.max(0, frame), name, color: markerColor(raw.color, i) });
      });
      out.sort((a, b) => a.frame - b.frame || a.id.localeCompare(b.id));
      return out;
    }
    function markersOf(doc = MW.S.doc) {
      return sanitizeMarkers(doc && doc.overrides && doc.overrides.markers);
    }
    function maxMarkerFrame() { return Math.max(0, totalFrames() - 1); }
    function markerFps() { return (MW.S.tl && MW.S.tl.fps) || 30; }
    function markerTimeText(m) { return fmtTime(clamp(m.frame, 0, maxMarkerFrame()), markerFps()); }
    function nextMarkerName(list) {
      const used = new Set(list.map(m => m.name));
      let n = list.length + 1;
      while (used.has('标记 ' + n)) n++;
      return '标记 ' + n;
    }
    function writeMarkers(next, label) {
      const doc = MW.S.doc;
      if (!doc) return [];
      const clean = sanitizeMarkers(next);
      if (JSON.stringify(markersOf(doc)) === JSON.stringify(clean)) return clean;
      MW.mark(label || '时间轴标记');
      doc.overrides = doc.overrides || {};
      doc.overrides.markers = clean;
      MW.S.ui.dirty = true;
      MW.emit('markers', { count: clean.length });
      MW.emit('save-state');
      MW.autosave?.();
      return clean;
    }
    function markerById(id) { return markersOf().find(m => m.id === id) || null; }
    function jumpToMarker(id, opts = {}) {
      const m = markerById(id);
      if (!m) return false;
      const max = maxMarkerFrame();
      const frame = clamp(m.frame, 0, max);
      locate(frame);
      const seg = MW.segAt ? MW.segAt(frame) : null;
      if (seg) MW.selectLine(seg.line, { seek: false });
      if (!opts.silent) MW.toast(`已跳到标记「${m.name}」· ${fmtTime(frame, markerFps())}`, 'ok', 1500);
      return true;
    }
    function jumpMarker(dir = 1) {
      const list = markersOf();
      if (!list.length) return MW.toast('还没有标记 · 按 M 在播放头打标', 'warn', 1800);
      const cur = Number(MW.S.time) || 0;
      const hit = dir > 0
        ? (list.find(m => m.frame > cur) || list[0])
        : ([...list].reverse().find(m => m.frame < cur) || list[list.length - 1]);
      return jumpToMarker(hit.id);
    }
    function addMarkerAt(frame, opts = {}) {
      if (!MW.S.doc) return null;
      const f = clamp(Math.round(Number(frame) || 0), 0, maxMarkerFrame());
      const list = markersOf();
      const existing = list.find(m => m.frame === f);
      if (existing) {
        if (opts.edit) { editMarker(existing.id); return existing; }
        jumpToMarker(existing.id, { silent: true });
        MW.toast(`这一帧已有标记「${existing.name}」`, 'warn', 1800);
        return existing;
      }
      const m = {
        id: 'mk-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        frame: f,
        name: nextMarkerName(list),
        color: MARK_COLORS[list.length % MARK_COLORS.length],
      };
      writeMarkers([...list, m], '添加标记');
      if (opts.jump !== false) {
        locate(f);
        const seg = MW.segAt ? MW.segAt(f) : null;
        if (seg) MW.selectLine(seg.line, { seek: false });
      }
      if (opts.edit) editMarker(m.id);
      else MW.toast(`已打标「${m.name}」· ${fmtTime(f, markerFps())} · 双击可改名 · Shift+M 下一处`, 'ok', 2000);
      return m;
    }
    function updateMarker(id, patch = {}) {
      const list = markersOf();
      const idx = list.findIndex(m => m.id === id);
      if (idx < 0) return null;
      const cur = list[idx];
      const nextName = patch.name != null ? String(patch.name).replace(/\s+/g, ' ').trim().slice(0, 40) : cur.name;
      const nextFrame = patch.frame != null ? Math.round(Number(patch.frame)) : cur.frame;
      if (!Number.isFinite(nextFrame)) return null;
      const next = list.map((m, i) => i === idx ? {
        ...m,
        name: nextName || cur.name,
        frame: clamp(nextFrame, 0, maxMarkerFrame()),
        color: patch.color != null ? markerColor(patch.color, i) : markerColor(m.color, i),
      } : m);
      writeMarkers(next, '修改标记');
      return next.find(m => m.id === id) || null;
    }
    function removeMarker(id) {
      const m = markerById(id);
      if (!m) return false;
      writeMarkers(markersOf().filter(x => x.id !== id), '删除标记');
      MW.toast(`已删除标记「${m.name}」· Ctrl+Z 可撤销`, 'ok', 1800);
      return true;
    }
    function editMarker(id) {
      const m = markerById(id);
      if (!m) return;
      const max = maxMarkerFrame(), fps = markerFps();
      let color = m.color;
      MW.Dialogs.open({
        title: '编辑标记', eyebrow: '时间轴', size: 'narrow',
        body: `<div class="form-grid">
        <div class="field"><label for="mkName">标记名称</label><input class="input" id="mkName" maxlength="40" value="${esc(m.name)}" placeholder="例如：第一次登场"></div>
        <div class="field"><label for="mkFrame">所在帧（0 – ${max}）</label><input class="input" id="mkFrame" type="number" min="0" max="${max}" step="1" value="${m.frame}"></div>
        <div class="field"><label>颜色</label><div class="mk-colors" role="group" aria-label="标记颜色">${MARK_COLORS.map(c => `<button type="button" class="mk-color${c === color ? ' active' : ''}" data-mk-color="${c}" style="background:${c}" aria-label="标记颜色 ${c}" aria-pressed="${c === color}"></button>`).join('')}</div></div>
        <div class="form-note">当前帧 ${clamp(m.frame, 0, max)} 对应 ${esc(fmtTime(clamp(m.frame, 0, max), fps))}；标记只用于时间轴跳转，不影响剧本和画面。</div>
      </div>`,
        footer: '<div class="right"><button class="btn ghost" id="mkDelete" title="删除这个标记">删除</button><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="mkSave">保存标记</button></div>',
        mount(box) {
          box.querySelectorAll('.mk-color').forEach(b => b.onclick = () => {
            color = b.dataset.mkColor;
            box.querySelectorAll('.mk-color').forEach(x => {
              const on = x === b;
              x.classList.toggle('active', on);
              x.setAttribute('aria-pressed', on);
            });
          });
          box.querySelector('#mkSave').onclick = () => {
            const name = String(box.querySelector('#mkName').value || '').replace(/\s+/g, ' ').trim().slice(0, 40);
            const frame = Math.round(Number(box.querySelector('#mkFrame').value));
            if (!Number.isFinite(frame) || frame < 0 || frame > max) return MW.toast(`帧号请填 0 到 ${max} 之间的整数`, 'warn');
            const saved = updateMarker(id, { name: name || m.name, frame, color });
            MW.Dialogs.close();
            if (saved) MW.toast(`已更新标记「${saved.name}」`, 'ok', 1600);
          };
          box.querySelector('#mkDelete').onclick = () => {
            MW.Dialogs.close();
            removeMarker(id);
          };
        },
      });
    }

    return {
      MARK_COLORS, markerColor, sanitizeMarkers, markersOf, maxMarkerFrame, markerFps,
      markerTimeText, nextMarkerName, writeMarkers, markerById, jumpToMarker, jumpMarker,
      addMarkerAt, updateMarker, removeMarker, editMarker,
    };
  }

  MW.Features.Timeline.createMarkers = createMarkers;
})();
