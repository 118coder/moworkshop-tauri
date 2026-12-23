/* 摸工坊 · 时间轴 */
(function () {
  'use strict';
  const MW = window.MW;
  const { clamp, esc, fmtTime, icon } = MW;

  let zoom = clamp(Number(localStorage.getItem('mw.tlZoom')) || 64, .001, 220);
  let rulerEl, lanesEl, gutterEl, contentEl, playheadEl, scrollEl;
  let dragging = null;
  let selectedClip = null, sequenceScope = null, clipClipboard = null;
  let timelineActive = false, suppressClipClick = false;
  let dropHintEl = null;
  let markListSig = '';

  /* ---------------- 时间轴打标（工程级，随 .emprojects / .rgpj 保存） ----------------
   * 标记只记录帧位置、名称、颜色，用于快速跳转；不改剧本、不参与编译和画面。 */
  const MARK_COLORS = ['#e8b55b', '#e06c75', '#61afef', '#98c379', '#c678dd', '#56b6c2'];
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
  function markerFlagHTML(m, tl) {
    const frame = clamp(m.frame, 0, Math.max(0, (tl?.totalFrames || 0) - 1));
    const fps = tl?.fps || 30;
    const short = m.name.length > 6 ? m.name.slice(0, 6) + '…' : m.name;
    return `<button type="button" class="tl-mark" data-marker-id="${esc(m.id)}" style="left:${frameToX(frame)}px" title="${esc(m.name)} · ${esc(fmtTime(frame, fps))}（单击跳转 · 双击编辑 · 右键更多）" aria-label="标记 ${esc(m.name)}，${esc(fmtTime(frame, fps))}"><span class="tl-mark-flag" style="background:${m.color};color:#1b1712">${esc(short)}</span></button>`;
  }

  /* ---------------- 图层轴显示模式（只记忆在 localStorage，不写剧本） ----------------
   * all   = 显示全部已有图层轨道（默认，保持与既有验收一致）
   * hide  = 隐藏常驻立绘/常驻气泡等辅助槽位，保留动态角色立绘与对话气泡
   * focus = 只看某一层（mw.tlLayerFocus），其余图层轨暂时收起
   * 非图层轨道（章节/台词/轨道/演出事件…）在所有模式下始终显示。 */
  const LAYER_MODE_KEY = 'mw.tlLayerMode';
  const LAYER_FOCUS_KEY = 'mw.tlLayerFocus';
  function readLayerMode() {
    let raw = 'all', focus = '';
    try {
      raw = String(localStorage.getItem(LAYER_MODE_KEY) || 'all').trim();
      focus = String(localStorage.getItem(LAYER_FOCUS_KEY) || '').trim();
    } catch (e) { /* 隐私模式等禁用 localStorage 时退回默认 */ }
    if (raw === 'hide') return { mode: 'hide', focus: '' };
    if (raw.startsWith('focus:')) {
      const k = raw.slice(6).trim();
      return k ? { mode: 'focus', focus: k } : { mode: 'all', focus: '' };
    }
    if (raw === 'focus') return focus ? { mode: 'focus', focus } : { mode: 'all', focus: '' };
    return { mode: 'all', focus: '' };
  }
  function writeLayerMode(mode, focus = '') {
    try {
      if (mode === 'focus' && focus) {
        localStorage.setItem(LAYER_MODE_KEY, 'focus');
        localStorage.setItem(LAYER_FOCUS_KEY, focus);
      } else if (mode === 'hide') {
        localStorage.setItem(LAYER_MODE_KEY, 'hide');
        localStorage.removeItem(LAYER_FOCUS_KEY);
      } else {
        localStorage.setItem(LAYER_MODE_KEY, 'all');
        localStorage.removeItem(LAYER_FOCUS_KEY);
      }
    } catch (e) { /* ignore */ }
  }
  function isAuxLayerKey(key) {
    return /^AmS\d*$/.test(String(key || '')) || /^BbS\d*$/.test(String(key || ''));
  }
  function layerLaneVisible(lane, mode) {
    if (!lane.layerKey) return true;
    if (mode.mode === 'focus') return lane.layerKey === mode.focus;
    if (mode.mode === 'hide') return !isAuxLayerKey(lane.layerKey);
    return true;
  }
  function layerLabelInfo(key) {
    if (key === 'Bb') return { group: 'dynamic-bubble', hint: '对话气泡 Bb · 当前说话角色的对话框层' };
    if (key === 'BbS' || key.startsWith('BbS')) {
      const n = key.replace(/^BbS/, '') || '1';
      return { group: 'persistent-bubble', hint: `常驻气泡 ${key} · 常驻槽位 ${n}/8` };
    }
    if (key === 'AmS' || key.startsWith('AmS')) {
      const n = key.replace(/^AmS/, '') || '1';
      return { group: 'persistent-sprite', hint: `常驻立绘 ${key} · 常驻槽位 ${n}/8` };
    }
    if (key.startsWith('Am')) {
      const n = key.replace(/^Am/, '');
      return { group: 'dynamic-sprite', hint: `动态立绘 ${key} · 同屏角色槽位 ${n}/10` };
    }
    return { group: 'layer', hint: key };
  }
  function toggleLayerFocus(key) {
    if (!key) return;
    const cur = readLayerMode();
    const next = cur.mode === 'focus' && cur.focus === key
      ? { mode: 'all', focus: '' }
      : { mode: 'focus', focus: key };
    writeLayerMode(next.mode, next.focus);
    render();
    MW.toast(next.mode === 'focus' ? `只看 ${key} 图层轨道` : '显示全部图层轨道', 'ok', 1300);
  }
  function syncLayerModeControl(layerKeys, mode) {
    const sel = MW.$('#tlLayerMode');
    if (!sel) return;
    sel.hidden = !layerKeys.length;
    let html = '<option value="all">全部图层</option><option value="hide">隐藏辅助层</option>';
    for (const key of layerKeys) html += `<option value="focus:${esc(key)}">只看 ${esc(key)}</option>`;
    if (sel._opts !== html) { sel.innerHTML = html; sel._opts = html; }
    sel.value = mode.mode === 'focus' ? 'focus:' + mode.focus : mode.mode;
    sel.title = mode.mode === 'hide'
      ? '已隐藏常驻立绘 / 常驻气泡等辅助图层轨道'
      : mode.mode === 'focus'
        ? `只看 ${mode.focus} 图层轨道（可在左栏再次点击恢复）`
        : '图层轨道：全部 / 隐藏常驻辅助层 / 只看某一层';
  }
  function enterSequence(line){
    const c=MW.S.tl?.sequences?.find(x=>x.firstLine===line);
    sequenceScope=c?.id||'all';MW.S.ui.timelineMode='pro';render();
    if(c){MW.selectLine(c.firstLine+1,{seek:false});setZoom(scrollEl.clientWidth*.8*MW.S.tl.fps/c.frames);locate(c.start);}
    else fit();
  }

  /* ---------------- 轨道状态：小眼睛（停用）/ 锁 ----------------
   * 状态写进剧本注释行，跟回声扩展注释走同一套：# mw-track:2 mute=1 lock=0
   * 这样所有模式看到的是同一份真实剧本，切换/导出/导入都同步。
   * mute = 停用预览演出，保留位置；lock = 禁止时间轴修改。 */
  const TRACK_LIMIT = 64;
  const TRACK_MARK = /^\s*#\s*mw-track:(\d+)(.*)$/i;
  // 自定义轨道可以放到的舞台层级
  const CUSTOM_LAYERS = [['below-bg', '背景下方'], ['above-bg', '背景上方'], ['below-sprite', '立绘下方'], ['above-sprite', '立绘上方'], ['above-bubble', '气泡上方'], ['top', '最顶层']];
  const CUSTOM_LAYER_LABEL = Object.fromEntries(CUSTOM_LAYERS);
  function trackDecodeName(raw) { try { return decodeURIComponent(raw || ''); } catch (e) { return raw || ''; } }
  function parseTrackBody(body) {
    const out = { mute: /\bmute=1\b/.test(body), lock: /\block=1\b/.test(body), custom: false, name: '', layer: '', order: 0 };
    String(body || '').split(/\s+/).forEach((tok) => {
      const eq = tok.indexOf('=');
      if (eq < 0) return;
      const k = tok.slice(0, eq), v = tok.slice(eq + 1);
      if (k === 'custom') out.custom = v === '1' || v === 'true';
      else if (k === 'name') out.name = trackDecodeName(v);
      else if (k === 'layer') out.layer = v;
      else if (k === 'order') out.order = Number(v) || 0;
    });
    return out;
  }
  function trackMarker(n, st) {
    const base = `# mw-track:${n} mute=${st.mute ? 1 : 0} lock=${st.lock ? 1 : 0}`;
    if (!st.custom) return base;
    return `${base} custom=1 name=${encodeURIComponent(st.name || ('自定义轨道 ' + n))} layer=${st.layer || 'above-bg'} order=${Number(st.order) || 0}`;
  }
  /** 把自定义轨道按层级插入 config.zorder（X<轨道号>），保证舞台按所选层级绘制。 */
  function syncCustomZorder(doc) {
    if (!doc) return;
    doc.config = doc.config || {};
    const base = (MW.EchoOrder?.list?.(doc) || ['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'AmS', 'Bb', 'BbS']).filter((k) => !/^X\d+$/.test(k));
    const custom = TrackState.customTracks();
    const groups = { 'below-bg': [], 'above-bg': [], 'below-sprite': [], 'above-sprite': [], 'above-bubble': [], 'top': [] };
    for (const ct of custom) {
      const layer = groups[ct.layer] ? ct.layer : 'above-bg';
      groups[layer].push('X' + ct.n);
    }
    const isBg = (k) => k === 'BG2' || k === 'BG1';
    const isAm = (k) => /^Am/.test(k);
    const isBb = (k) => /^Bb/.test(k);
    const bgIdx = base.map((k, i) => isBg(k) ? i : -1).filter((i) => i >= 0);
    const amIdx = base.map((k, i) => isAm(k) ? i : -1).filter((i) => i >= 0);
    const bbIdx = base.map((k, i) => isBb(k) ? i : -1).filter((i) => i >= 0);
    const firstBg = bgIdx.length ? bgIdx[0] : -1, lastBg = bgIdx.length ? bgIdx[bgIdx.length - 1] : -1;
    const firstAm = amIdx.length ? amIdx[0] : -1, lastAm = amIdx.length ? amIdx[amIdx.length - 1] : -1;
    const lastBb = bbIdx.length ? bbIdx[bbIdx.length - 1] : -1;
    const out = [], seen = {};
    const add = (name) => { if (seen[name]) return; seen[name] = true; out.push(...groups[name]); };
    for (let i = 0; i < base.length; i++) {
      if (i === firstBg) add('below-bg');
      if (i === firstAm) add('below-sprite');
      out.push(base[i]);
      if (i === lastBg) add('above-bg');
      if (i === lastAm) add('above-sprite');
      if (i === lastBb) add('above-bubble');
    }
    add('below-bg'); add('above-bg'); add('below-sprite'); add('above-sprite'); add('above-bubble'); add('top');
    doc.config.zorder = out;
  }
  const TrackState = (MW.TrackState = {
    CUSTOM_LAYERS,
    read() {
      const map = {};
      (MW.lines() || []).forEach((raw, i) => {
        const m = String(raw).match(TRACK_MARK);
        if (!m) return;
        const n = Number(m[1]), body = m[2] || '';
        const info = parseTrackBody(body);
        map[n] = { ...info, n, line: i + 1 };
      });
      return map;
    },
    get(n) { return this.read()[n] || { mute: false, lock: false, custom: false, name: '', layer: '', order: 0, line: 0 }; },
    /** 设置某轨道的 mute/lock，保留该轨道已有状态（包括自定义轨道信息）；一条撤销。 */
    set(n, key, val) {
      const state = this.read();
      const cur = state[n] || { mute: false, lock: false, custom: false, name: '', layer: '', order: 0, line: 0 };
      cur[key] = !!val;
      const text = trackMarker(n, cur);
      return MW.mutateScript((a) => {
        if (cur.line && cur.line <= a.length) a[cur.line - 1] = text;
        else a.push(text);
        return a;
      }, `${val ? '开启' : '关闭'}轨道 ${n} ${key === 'mute' ? '停用' : '锁定'}`);
    },
    /** 修改自定义轨道元数据（名称/层级/顺序）；同时同步 config.zorder。 */
    setMeta(n, patch) {
      const cur = this.get(n);
      const next = { ...cur, ...patch };
      if (!next.line) return Promise.resolve();
      const text = trackMarker(n, next);
      const doc = MW.S.doc;
      if (doc) { syncCustomZorder(doc); MW.S.ui.dirty = true; }
      return MW.mutateScript((a) => {
        if (next.line <= a.length) a[next.line - 1] = text;
        return a;
      }, '修改自定义轨道');
    },
    /** 添加一条自定义轨道（图片/视频/音频），返回新轨道号；失败返回 0。 */
    async addCustom(name, layer) {
      if (!MW.S.doc) return 0;
      const state = this.read();
      const tl = MW.S.tl || {};
      const used = Math.max(0, ...Object.keys(state).map(Number), ...((tl.stmts || []).map((x) => x.track || 0)), tl.maxTrack || 0);
      const n = used + 1;
      if (n > TRACK_LIMIT) { MW.toast('最多 64 条轨道', 'warn'); return 0; }
      const orders = Object.values(state).filter((x) => x.custom).map((x) => Number(x.order) || 0);
      const order = orders.length ? Math.max(...orders) + 1 : 0;
      const st = { mute: false, lock: false, custom: true, name: String(name || '').trim() || ('自定义轨道 ' + n), layer: CUSTOM_LAYER_LABEL[layer] ? layer : 'above-bg', order };
      const text = trackMarker(n, st);
      const doc = MW.S.doc;
      // 先把 zorder 更新好，再写注释触发编译
      if (doc) {
        const base = (MW.EchoOrder?.list?.(doc) || []).filter((k) => !/^X\d+$/.test(k));
        if (!base.includes('X' + n)) base.push('X' + n);
        doc.config = doc.config || {};
        doc.config.zorder = base;
      }
      await MW.mutateScript((a) => { a.push(text); return a; }, '添加自定义轨道');
      syncCustomZorder(doc);
      if (doc) { MW.S.ui.dirty = true; if (MW.compileNow) await MW.compileNow(); }
      return n;
    },
    /** 删除自定义轨道（连同轨道上的片段行）。 */
    async removeCustom(n) {
      const cur = this.get(n);
      if (!cur.line) return;
      const doc = MW.S.doc;
      await MW.mutateScript((a) => {
        const mark = trackMarker(n, cur);
        for (let i = a.length - 1; i >= 0; i--) {
          if (String(a[i]).match(TRACK_MARK)?.[1] === String(n)) { a.splice(i, 1); continue; }
          const m = String(a[i]).match(/^\s*<at>:(.*)$/i);
          if (m && new RegExp('(?:^|,)\\s*track=' + n + '(?:,|$)').test(m[1])) {
            const next = a[i + 1];
            if (next && !/^\s*(?:#|$|<at>)/i.test(next)) a.splice(i, 2);
            else a.splice(i, 1);
          }
        }
        return a;
      }, '删除自定义轨道');
      syncCustomZorder(doc);
      if (doc) { MW.S.ui.dirty = true; if (MW.compileNow) await MW.compileNow(); }
    },
    /** 按给定轨道号顺序重排自定义轨道。 */
    async reorderCustom(ns) {
      const state = this.read();
      const list = ns.map((n) => state[n]).filter((x) => x && x.custom);
      if (list.length < 2) return;
      await MW.mutateScript((a) => {
        list.forEach((st, i) => {
          if (st.line && st.line <= a.length) a[st.line - 1] = trackMarker(st.n, { ...st, order: i });
        });
        return a;
      }, '调整自定义轨道顺序');
    },
    customTracks() {
      return Object.values(this.read()).filter((x) => x.custom).sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || a.n - b.n);
    },
    isLocked(n) { return this.get(n).lock; },
    isMuted(n) { return this.get(n).mute; },
  });
  MW.syncCustomZorder = syncCustomZorder;

  // 音频分类沿用播放器。内核会按并行事件切开同一句，录音只铺一次。
  const audioCache=new WeakMap();
  function soundInfo(seg){
    const raw=seg.raw||MW.getLine(seg.line),cached=audioCache.get(seg);
    const rule=seg.dialogue?MW.SoundMagic.rules().get(seg.line):null;
    if(cached?.raw===raw&&cached.rule===rule)return cached;
    const tracks=rule||seg.audio?.length||seg.scene?.sfx?.length?MW.Sound.tracks(seg):[],recorded=tracks.find(t=>t.voice);
    const pending=!tracks.noSpeech&&!recorded&&seg.dialogue&&/\{\*[^{}]*\}/.test(raw);
    const result={raw,tracks,recorded,pending,rule};audioCache.set(seg,result);return result;
  }
  /* ---------------- 台词行内音效框 `{名字}` / `{名字;延迟帧}` ---------------- */
  const cleanSoundName = (s) => String(s == null ? '' : s).trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  /* 音效块按音频实际长度铺开：时长由 MW.SoundDuration 按素材缓存（和剧本卡片共用一份）。
     没量到之前先画最窄的占位，量到后重画一次；量不出来（没有文件 / 格式解不了）保持原来的 0.28 秒窄条。 */
  let soundSubscribed = false;
  function soundSeconds(name) {
    const SD = MW.SoundDuration;
    if (!SD) return 0;
    const path = SD.pathOf(name);
    const known = SD.seconds(path);
    if (known || !path) return known;
    if (!soundSubscribed) {
      soundSubscribed = true;
      SD.subscribe(MW.debounce(() => { if (MW.S.mode === 'pro') render(); }, 180));
    }
    SD.measure(path);
    return 0;
  }
  const soundLength = (seconds) => (seconds ? ` · 长 ${MW.Features.Editor.formatSoundSeconds ? MW.Features.Editor.formatSoundSeconds(seconds) : seconds.toFixed(1) + 's'}` : '');
  const isVoiceSound = (box) => { const nm = cleanSoundName(box.name); return box.star || /^@?voice[:/]/i.test(nm) || nm.startsWith('@/voice') || nm.startsWith('@/convert') || nm.includes('/') || nm.includes('\\'); };
  function soundBoxes(raw) {
    const out = [];
    String(raw || '').replace(/\{([^{}]*)\}/g, (full, inner, index) => {
      const parts = String(inner).split(';');
      const nameRaw = String(parts[0] || '').trim();
      const tail = String(parts[1] || '').trim();
      out.push({ index, nameRaw, name: cleanSoundName(nameRaw), tail, delay: /^\d+$/.test(tail) ? Number(tail) : 0, star: tail.startsWith('*'), full });
      return full;
    });
    return out;
  }
  function updateSoundBoxDelay(raw, tokenIndex, delay) {
    let i = -1;
    return String(raw || '').replace(/\{([^{}]*)\}/g, (full, inner) => {
      i++;
      if (i !== tokenIndex) return full;
      const parts = String(inner).split(';');
      const name = parts[0] || '';
      const tail = delay > 0 ? ';' + Math.round(delay) : '';
      return '{' + name + tail + '}';
    });
  }
  function removeSoundBox(raw, tokenIndex) {
    let i = -1;
    return String(raw || '').replace(/\{([^{}]*)\}/g, (full) => { i++; return i === tokenIndex ? '' : full; });
  }
  function appendSoundBox(raw, name, delay) {
    const line = String(raw || '');
    const ws = line.match(/\s*$/)[0];
    const body = line.slice(0, line.length - ws.length);
    const m = body.match(/^(\[[^\]]+\](?:<[^>]*>)?:)([\s\S]*?)((?:<[^>]+>)*(?:\{[^{}]*\})*)$/);
    if (!m || !name || /[\r\n]/.test(name)) return null;
    const token = '{' + name + (delay > 0 ? ';' + Math.round(delay) : '') + '}';
    return m[1] + m[2] + m[3] + token + ws;
  }
  function dialogSegmentAtFrame(frame) {
    const segs = ((MW.S.tl && MW.S.tl.segments) || []).filter((s) => s && s.dialogue && s.frames > 0);
    if (!segs.length) return null;
    const at = segs.find((s) => { const a = s.stmtStart ?? s.start; return frame >= a && frame < a + Math.max(1, s.frames); });
    if (at) return at;
    let best = null, dist = Infinity;
    for (const s of segs) {
      const a = s.stmtStart ?? s.start, d = frame < a ? a - frame : Math.max(0, frame - (a + Math.max(1, s.frames) - 1));
      if (d < dist) { dist = d; best = s; }
    }
    return best;
  }
  function replayLabel(scene){
    const dice=scene.dice?.items.map(roll=>`${roll.label} D${roll.faces} → ${roll.roll} ${roll.level}`)||[];
    const hp=Object.entries(scene.hp||{}).map(([name,v])=>`${name} 血量 ${v.begin} → ${v.finish}`);
    return [...dice,...hp].join(' · ');
  }
  /* ---------------- 层级轨道树（根 → 普通轨道分组 → 子轨道） ---------------- */
  // 展开状态只记在当前会话（不写 localStorage/剧本）。根默认展开，分组默认收起。
  const expandedNodes = new Map();
  function expansionKey(node) { return node.kind === 'root' ? 'root' : node.group; }
  function nodeExpanded(node, allTracks) {
    if (allTracks) return true;
    if (node.kind === 'root') return expandedNodes.get('root') !== false;
    if (node.kind === 'group') return expandedNodes.get(node.group) === true;
    return true;
  }
  function toggleExpand(key) {
    if (!key) return;
    if (MW.S.ui.timelineMode === 'pro') {
      MW.toast?.('全轨道模式固定展开全部轨道，切回「普通」可折叠分组', 'ok', 2000);
      return;
    }
    const cur = key === 'root' ? expandedNodes.get('root') !== false : expandedNodes.get(key) === true;
    expandedNodes.set(key, !cur);
    render();
  }

  function scriptDisplayName(tl) {
    const doc = MW.S.doc || {}, src = MW.S.source || {};
    const raw = String(src.episode || doc.meta?.name || doc.meta?.title || tl?.chapters?.[0]?.title || '').trim();
    return raw || '未命名';
  }
  function spriteLayerKey(sp) {
    return MW.EchoOrder?.spriteLayer?.(sp)
      || String(sp?.layer || '').trim()
      || (sp?.persistent ? 'AmS' + ((Number(sp?.slot) || 0) + 1) : 'Am' + ((Number(sp?.slot) || 0) + 1));
  }
  function bubbleLayerKey(b) {
    return MW.EchoOrder?.bubbleLayer?.(b)
      || String(b?.layer || '').trim()
      || (b?.persistent ? 'BbS' + ((Number(b?.slot) || 0) + 1) : 'Bb');
  }
  function layerLaneDef(key) {
    const info = layerLabelInfo(key);
    const name = key === 'Bb' ? '普通气泡 Bb'
      : /^BbS/.test(key) ? '常驻气泡 ' + key
        : /^AmS/.test(key) ? '常驻立绘 ' + key
          : /^Am/.test(key) ? '角色立绘 ' + key : key;
    return {
      kind: 'lane', id: 'layer:' + key, name, icon: key.startsWith('Bb') ? 'bubble' : 'user', h: 28,
      layerKey: key, layerGroup: info.group, layerHint: info.hint,
    };
  }
  function leafLane(id, name, icon, h, extra = {}) {
    return { kind: 'lane', id, name, icon, h, ...extra };
  }
  /** 可扩展轨道提供器注册表：未来新增音频波形轨/口型轨/镜头曲线轨等均无需改写 core render()。 */
  const laneProviders = [];
  function registerLaneProvider(provider) {
    if (!provider || typeof provider.build !== 'function' || !provider.id) return false;
    const idx = laneProviders.findIndex((p) => p.id === provider.id);
    if (idx >= 0) laneProviders[idx] = provider;
    else laneProviders.push(provider);
    laneProviders.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    if (MW.S.mode === 'pro' && lanesEl) render();
    return true;
  }

  /**
   * 构建完整轨道树：
   * - outer：总剪辑台/全局字幕等置顶轨道（保持既有行为）
   * - root：根轨道（data-lane=main，承载主线片段）+ 并行轨/章节/检定 + 6 个普通轨道分组
   * - flat：所有叶子轨道（供 addTrack 等旧调用）
   * 普通立绘层 / 气泡 / 常驻立绘层 3 个分组的顺序按 config.zorder 动态计算；
   * 特殊层固定最上，音效层/音乐层固定底部。
   */
  function buildHierarchy() {
    const tl = MW.S.tl;
    const order = MW.EchoOrder?.effective?.(MW.S.doc) || [];
    const rank = (key) => { const i = order.indexOf(key); return i < 0 ? 999 : i; };
    const sortByRank = (keys) => [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

    // 置顶：总剪辑台/全局轨（原有 outer 行为）
    const outer = [];
    const seq = tl?.sequences || [];
    if (seq.length) {
      for (const track of [...new Set(seq.map((c) => c.track))].sort((a, b) => a - b)) {
        outer.push(leafLane('seq:' + track, track ? '剧本轨 ' + track : '主剧本', 'book', 34));
      }
    }
    for (const [kind, name] of Object.entries(MW.Sequences.globalKinds || {})) {
      if (tl?.cues?.some((c) => c.id === 'global.' + kind)) outer.push(leafLane('global.' + kind, name, 'layers', 30));
    }

    // 实际出现过的图层槽位
    const usedSpriteKeys = new Set(), usedBubbleKeys = new Set();
    for (const seg of tl?.segments || []) {
      if (!seg.frames) continue;
      for (const sp of seg.scene?.sprites || []) if ((sp.alpha ?? 100) > 0) usedSpriteKeys.add(spriteLayerKey(sp));
      for (const b of seg.scene?.bubbles || []) usedBubbleKeys.add(bubbleLayerKey(b));
    }
    const dynKeys = sortByRank([...usedSpriteKeys].filter((k) => /^Am(?:[1-9]|10)$/.test(k)));
    const amsKeys = sortByRank([...usedSpriteKeys].filter((k) => /^AmS\d*$/.test(k)));
    const bbsKeys = sortByRank([...usedBubbleKeys].filter((k) => /^BbS\d*$/.test(k)));

    // 1. 特殊层：视频 / 演出效果 / 调整图层
    const specialChildren = [
      leafLane('video', '视频', 'film', 28),
      leafLane('event', '演出效果', 'sparkle', 28),
      leafLane('adjust', '调整图层', 'wand', 28),
    ];

    // 2. 普通立绘层：图片 + 动态角色槽位（只列实际出现的；没有槽位时用 cast 角色立绘占位）
    const spriteChildren = [leafLane('bg', '图片', 'image', 28), ...dynKeys.map(layerLaneDef)];
    if (dynKeys.length === 0) spriteChildren.push(leafLane('cast', '角色立绘', 'user', 28, { placeholder: true }));
    const normalGroup = {
      kind: 'group', id: 'group:normal-sprite', group: 'normal-sprite', name: '普通立绘层', icon: 'user', h: 28,
      children: spriteChildren,
    };

    // 3. 气泡：普通气泡 Bb + 常驻气泡 BbS*（保持现有图层测试的 layer:Bb / layer:BbS*），槽位顺序同样按 zorder rank
    const bubbleKeys = sortByRank([...new Set(['Bb', ...bbsKeys])]);
    const bubbleChildren = bubbleKeys.map(layerLaneDef);
    const bubbleGroup = {
      kind: 'group', id: 'group:bubble', group: 'bubble', name: '气泡', icon: 'bubble', h: 28,
      children: bubbleChildren,
    };

    // 4. 常驻立绘层：常驻立绘 AmS* + 图片（映射 props）+ 线索（占位）
    const persistChildren = [
      ...amsKeys.map(layerLaneDef),
      leafLane('persistent-image', '图片', 'image', 28),
      leafLane('clue', '线索', 'list-checks', 28),
    ];
    const persistentGroup = {
      kind: 'group', id: 'group:persistent-sprite', group: 'persistent-sprite', name: '常驻立绘层', icon: 'user', h: 28,
      children: persistChildren,
    };

    // 5. 音效层：音效 + 对白配音（若有）
    const sfxChildren = [leafLane('sfx', '音效', 'music', 28)];
    const hasVoice = (tl?.segments || []).some((s) => { const si = soundInfo(s); return si.recorded || si.pending; });
    if (hasVoice) sfxChildren.push(leafLane('voice', '对白配音', 'music', 30));
    const sfxGroup = {
      kind: 'group', id: 'group:sfx', group: 'sfx', name: '音效层', icon: 'music', h: 28,
      children: sfxChildren,
    };

    // 6. 音乐层：只显示 BGM 区间
    const musicGroup = {
      kind: 'group', id: 'group:music', group: 'music', name: '音乐层', icon: 'music', h: 28,
      children: [leafLane('music', '音乐', 'music', 28)],
    };

    // 三个普通层分组按各自成员在当前 zorder 的 rank 排序（rank 越小越靠上）
    const groupRank = (keys, fallback) => {
      const list = keys.length ? keys : fallback;
      return list.length ? Math.min(...list.map(rank)) : 9999;
    };
    const normalRank = groupRank(dynKeys, ['BG1', 'BG2']);
    const bubbleRank = groupRank(['Bb', ...bbsKeys], ['Bb']);
    const persistRank = groupRank(amsKeys, ['AmS1']);
    const baseOrder = { 'normal-sprite': 0, bubble: 1, 'persistent-sprite': 2 };
    const dynamicGroups = [
      { rank: normalRank, group: 'normal-sprite', node: normalGroup },
      { rank: bubbleRank, group: 'bubble', node: bubbleGroup },
      { rank: persistRank, group: 'persistent-sprite', node: persistentGroup },
    ].sort((a, b) => a.rank - b.rank || baseOrder[a.group] - baseOrder[b.group]).map((x) => x.node);
    const specialGroup = {
      kind: 'group', id: 'group:special', group: 'special', name: '特殊层', icon: 'sparkle', h: 28,
      children: specialChildren,
    };
    const groups = [specialGroup, ...dynamicGroups, sfxGroup, musicGroup];
    for (const provider of laneProviders) {
      try {
        const extra = provider.build({ tl, doc: MW.S.doc, order, rank });
        if (Array.isArray(extra)) {
          for (const g of extra) if (g && g.id) groups.push(g);
        } else if (extra && extra.id) {
          groups.push(extra);
        }
      } catch (err) {
        console.warn('[Timeline.laneProvider]', provider.id, err);
      }
    }

    // 根轨道（主线片段 + 可折叠子轨道/分组）
    const maxTrack = (tl && tl.maxTrack) || 0;
    const trackMap = TrackState.read();
    const customTracks = TrackState.customTracks();
    const customSet = new Set(customTracks.map((c) => c.n));
    const marked = Math.max(0, ...Object.keys(trackMap).map(Number).filter((n) => n <= TRACK_LIMIT));
    const rootChildren = [];
    const hasParallel = maxTrack > 0 || marked > 0 || customTracks.length > 0 || (tl?.stmts || []).some((s) => (s.track || 0) > 0);
    if (hasParallel) {
      for (let t = 1; t <= Math.min(TRACK_LIMIT, Math.max(maxTrack, marked, 1)); t++) {
        if (customSet.has(t)) continue;
        rootChildren.push(leafLane('trk:' + t, '轨道 ' + t, 'layers', 30, { track: t }));
      }
      for (const ct of customTracks) {
        rootChildren.push(leafLane('trk:' + ct.n, ct.name || ('自定义轨道 ' + ct.n), 'layers', 30, { track: ct.n, custom: true, customLayer: ct.layer || 'above-bg' }));
      }
    }
    if (tl?.segments.some((s) => s.scene.dice || Object.keys(s.scene.hp || {}).length)) {
      rootChildren.push(leafLane('replay', '检定与血量', 'sparkle', 32));
    }
    rootChildren.push(...groups);
    const root = {
      kind: 'root', id: 'main', group: 'root', name: '剧本 · ' + scriptDisplayName(tl), icon: 'book', h: 36,
      children: rootChildren,
    };

    // 全部叶子（含根自身，用于图层 key / 过滤 / 旧 addTrack）
    const flat = [];
    const walkLeaves = (node, out) => {
      if (!node) return;
      if (node.kind === 'lane' || node.kind === 'root') out.push(node);
      if (node.children) for (const c of node.children) walkLeaves(c, out);
    };
    for (const l of outer) flat.push(l);
    walkLeaves(root, flat);
    return { outer, root, flat };
  }
  function lanes() { return buildHierarchy().flat; }

  /** 一行剧本的短标签（时间轴片段上用） */
  function lineLabel(line, max = 18) {
    const p = MW.parseLine(MW.getLine(line));
    if (p.type === 'dialog') { const s = MW.plain(p.text || '') || '（空白台词）'; return s.length > max ? s.slice(0, max) + '…' : s; }
    if (p.type === 'place') return (p.what === 'background' ? '背景 · ' : '') + String(p.target || '').slice(0, max);
    if (p.cmd==='compose') { const c=MW.ShowSyntax?.composeInfo(MW.getLine(line)); return '模板 · '+(c?.name||''); }
    const raw = MW.CommandZh.show(MW.getLine(line).trim());
    if (p.cmd==='video') { const c=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===line); if(c)return cueLabel(c); }
    const layerCue = (MW.S.tl?.cues || []).find((c) => c.line === line && (c.kind === 'image' || c.kind === 'audio' || c.kind === 'video'));
    if (layerCue && /^\s*<fx:layer\./i.test(MW.getLine(line))) return cueLabel(layerCue);
    return raw.length > max ? raw.slice(0, max) + '…' : raw || '空行';
  }

  /** 统一动作行拆解（内部英文规范行）；旧标签行不再识别。 */
  function showAction(raw){
    const t=String(raw||'').trim(); if(!t.startsWith('<fx:')) return null;
    const close=t.indexOf('>:'); if(close<0) return null;
    const head=t.slice(4,close), eq=head.indexOf('=');
    const id=(eq<0?head:head.slice(0,eq)).trim(), target=eq<0?'':head.slice(eq+1).trim();
    if(!/^[A-Za-z0-9_]+[.][A-Za-z0-9_.-]+$/.test(id)) return null;
    return {id,target,body:t.slice(close+2),prefix:'<fx:'+id+(target?'='+target:'')+'>:'};
  }
  function isVideoLine(raw){ const a=showAction(raw); return !!a && a.id.startsWith('video.') && a.id!=='video.stop'; }
  function showTokens(a){
    const S=MW.ShowSyntax;
    return S ? S.splitTop(a.body||'', ',，').map(t=>t.trim()).filter(Boolean) : String(a.body||'').split(',').map(t=>t.trim()).filter(Boolean);
  }
  function setShowTime(raw,start,dur){
    const a=showAction(raw); if(!a) return raw;
    const S=MW.ShowSyntax, out=[]; let hit=false;
    for(const tok of showTokens(a)){
      const eq=S?.splitEq(tok);
      if(eq && (eq[0].trim()==='time' || eq[0].trim()==='时间')){ out.push('time=('+start+','+(start+dur)+')'); hit=true; }
      else out.push(tok);
    }
    if(!hit) out.unshift('time=('+start+','+(start+dur)+')');
    return a.prefix+out.join(',');
  }
  function showTime(raw){
    const a=showAction(raw); if(!a) return null;
    const S=MW.ShowSyntax;
    for(const tok of showTokens(a)){
      const eq=S?.splitEq(tok);
      if(eq && (eq[0].trim()==='time' || eq[0].trim()==='时间')){
        const tup=S.parseTuple(eq[1]);
        if(tup && tup.length===2 && Number.isFinite(+tup[0]) && Number.isFinite(+tup[1])) return {start:Math.max(0,Math.round(+tup[0])),dur:Math.max(0,Math.round(+tup[1]-+tup[0]))};
      }
    }
    return null;
  }
  function atTokens(body){
    const S=MW.ShowSyntax;
    return S ? S.splitTop(body||'', ',，').map(t=>t.trim()).filter(Boolean) : String(body||'').split(',').map(t=>t.trim()).filter(Boolean);
  }
  function atBefore(arr,line){
    let prev=line-2; while(prev>=0 && /^\s*(?:#|$)/.test(arr[prev])) prev--;
    const t=arr[prev]?.trim()||'';
    return t.startsWith('<at>:') ? {idx:prev, body:t.slice(5)} : null;
  }
  function atTrack(tokens, track){
    const out=[]; let hit=false;
    for(const tok of tokens){
      const eq=MW.ShowSyntax?.splitEq(tok);
      if(eq && (eq[0].trim()==='track' || eq[0].trim()==='轨道')){ if(track) out.push('track='+track); hit=true; }
      else out.push(tok);
    }
    if(!hit && track) out.push('track='+track);
    return out;
  }
  function atDuration(tokens, dur){
    const S=MW.ShowSyntax, out=[]; let hit=false;
    for(const tok of tokens){
      const eq=S?.splitEq(tok); const key=eq?eq[0].trim():'';
      if(key==='time' || key==='时间'){
        const old=S.parseTuple(eq[1]);
        const start=(old && old.length===2 && Number.isFinite(+old[0])) ? Math.max(0,Math.round(+old[0])) : 0;
        out.push('time=('+start+','+(start+dur)+')'); hit=true;
      } else if(key==='duration' || key==='时长'){ out.push('duration='+dur); hit=true; }
      else if(key==='hold' || key==='持续帧数'){ /* 旧键丢弃 */ }
      else out.push(tok);
    }
    if(!hit) out.push('duration='+dur);
    return out;
  }
  function atTime(tokens, offset, dur){
    const out=[]; let hit=false; const S=MW.ShowSyntax;
    for(const tok of tokens){
      const eq=S?.splitEq(tok); const key=eq?eq[0].trim():'';
      if(key==='time' || key==='时间'){
        const old=S.parseTuple(eq[1]);
        const keep=(dur==null && old && old.length===2) ? Math.max(0,Math.round(+old[1]-+old[0])) : dur;
        out.push('time=('+offset+','+(offset+(keep||0))+')'); hit=true;
      } else if(key==='duration' || key==='时长'){
        const d=dur!=null?dur:(eq?Number(eq[1]):0);
        if(Number.isFinite(d) && d>0) out.push('time=('+offset+','+(offset+Math.round(d))+')');
        else out.push('time=('+offset+','+offset+')');
        hit=true;
      } else if(key==='hold' || key==='持续帧数'){ /* 旧键丢弃 */ }
      else out.push(tok);
    }
    if(!hit) out.unshift(dur!=null ? 'time=('+offset+','+(offset+dur)+')' : 'time=('+offset+','+offset+')');
    return out;
  }
  /** 演出事件的短标签：粒子 · rain_m / 镜头 · push / … */
  function cueLabel(c) {
    const P = c.params || {};
    if (c.id === 'line.fade') return '句子演出 · 立绘淡入';
    if(c.kind==='compose') return ['模板',P.name,MW.SceneEngine.describe(MW.getLine(c.line))].filter(Boolean).join(' · ');
    if(c.kind==='video') return (({insert:'画中画',bg:'背景',play:'整屏'})[P.mode]||'视频')+' · '+String(P.src||'').split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,'');
    if(c.kind==='image') return '图片 · '+String(P.src||'').split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,'');
    if(c.kind==='audio') return '声音 · '+String(P.src||'').split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,'');
    const names = { particle: '粒子', camera: '镜头', act: '立绘', fx: '特效', curtain: '幕布', video: '视频', title: '文字' };
    const base = P.preset || P.mode || (c.kind === 'video' ? String(P.src || '').split(/[\\/]/).pop() : '') || String(c.id || '').split('.').pop();
    return (names[c.kind] || MW.CommandZh.tag(c.kind)) + ' · ' + MW.CommandZh.effect(c.kind,base,c.id);
  }

  /** 片段的横向位置/宽度（frame → px），复用同一个计算 */
  function placeClip(el, start, frames) {
    el.style.left = frameToX(start) + 'px';
    el.style.width = Math.max(8, frameToX(Math.max(1, frames))) + 'px';
  }

  function init() {
    rulerEl = MW.$('#tlRuler');
    lanesEl = MW.$('#tlLanes');
    gutterEl = MW.$('#tlGutter');
    contentEl = MW.$('#tlContent');
    playheadEl = MW.$('#playhead');
    scrollEl = MW.$('#tlScroll');
    if (contentEl && !dropHintEl) {
      dropHintEl = document.createElement('div');
      dropHintEl.className = 'tl-drop-line';
      dropHintEl.hidden = true;
      contentEl.appendChild(dropHintEl);
    }
    bind();
    MW.on('compiled', onCompiled);
    MW.on('edit-source',()=>{selectedClip=null;sequenceScope=null;clipClipboard=null;});
    let lastSelection=null;
    MW.on('project',()=>{lastSelection=null;manualPan=false;markListSig='';});
    MW.on('markers',()=>{if(MW.S.mode==='pro')render();});
    MW.on('playing',()=>{manualPan=false;});
    // 播放时主动翻看别处，直到下次播放或明确定位才继续跟随。
    const hold=()=>{if(MW.S.playing)manualPan=true;};
    for(const el of [scrollEl,gutterEl])el.addEventListener('wheel',hold,{passive:true});
    scrollEl.addEventListener('pointerdown',hold);
    MW.on('selection', event => {
      if (MW.S.mode !== 'pro') return;
      if (selectedClip && Number(selectedClip.line) !== Number(MW.S.selection.line)) selectedClip = null;
      lastSelection=MW.S.selection.line;
      markSelected(); markCutSelection();
      if(event?.reveal&&!event.seek){manualPan=false;scrollToSelection();}
    });
    MW.on('tick', tick);
    MW.on('doc', change=>{if(!change?.willCompile)render();});
    MW.on('mode',()=>{
      if(MW.S.mode!=='pro')return;
      followOnOpen=lastSelection!==MW.S.selection.line;lastSelection=MW.S.selection.line;render();
    });
    MW.on('command-language', render);
    MW.on('view', render);
    document.addEventListener('pointerdown', (e) => {
      timelineActive = !!(e.target && e.target.closest && e.target.closest('#timelineWrap'));
    }, true);
    document.addEventListener('keydown', (e) => {
      if (MW.S.mode !== 'pro' || e.defaultPrevented || e.isComposing) return;
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (['input', 'textarea', 'select'].includes(tag) || (e.target && e.target.isContentEditable)) return;
      if (e.target && e.target.closest && e.target.closest('#modalRoot.open,#cmdkRoot')) return;
      const mod = e.ctrlKey || e.metaKey, k = String(e.key).toLowerCase();
      // 打标：M 在播放头打标；Shift+M 下一处；Ctrl+Shift+M 上一处（循环）。
      if (mod && e.shiftKey && !e.altKey && k === 'm') { e.preventDefault(); e.stopPropagation(); jumpMarker(-1); return; }
      if (!mod && !e.altKey && e.shiftKey && k === 'm') { e.preventDefault(); e.stopPropagation(); jumpMarker(1); return; }
      if (!mod && !e.altKey && !e.shiftKey && k === 'm') { e.preventDefault(); e.stopPropagation(); addMarkerAt(MW.S.time); return; }
      // PR：Ctrl+K = 添加编辑点（切播放头所在片段；选中片段在播放头下则只切它）；Ctrl+Shift+K = 所有轨全切。
      if (mod && !e.altKey && k === 'k') {
        e.preventDefault(); e.stopPropagation(); addEditAtPlayhead(e.shiftKey); return;
      }
      // PR 工具快捷键：V 选择工具、C 切换剃刀裁切工具、Esc 退出剃刀模式。
      if (!mod && !e.altKey && !e.shiftKey && k === 'v') {
        e.preventDefault(); e.stopPropagation(); toolRailCtrl.setTool('select'); return;
      }
      if (!mod && !e.altKey && !e.shiftKey && k === 'c') {
        e.preventDefault(); e.stopPropagation();
        const next = toolRailCtrl.getTool() === 'razor' ? 'select' : 'razor';
        toolRailCtrl.setTool(next);
        MW.toast(next === 'razor' ? '剃刀工具已开启：点击片段即可在该位置裁切（V / Esc 返回选择）' : '已切换为选择工具', 'ok', 1500);
        return;
      }
      if (e.key === 'Escape' && toolRailCtrl.getTool() === 'razor') {
        e.preventDefault(); e.stopPropagation(); toolRailCtrl.setTool('select'); return;
      }
      // Alt+G 快速定位目标轨道（在 pro 模式下全局可用，不再劫持单键 G 网格开关）
      if (e.altKey && !mod && !e.shiftKey && k === 'g') {
        e.preventDefault(); e.stopPropagation(); openQuickJump(); return;
      }
      const inTimeline = timelineActive || (e.target && e.target.closest && e.target.closest('#timelineWrap'));
      if (!inTimeline) return;
      if (mod && !e.altKey && !e.shiftKey && k === 'c') {
        if (selectedClip) { e.preventDefault(); e.stopPropagation(); copySelectedClip(); }
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && k === 'x') {
        if (selectedClip) { e.preventDefault(); e.stopPropagation(); copySelectedClip(); deleteSelectedClip(); }
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && k === 'v') {
        if (clipClipboard) { e.preventDefault(); e.stopPropagation(); pasteTimelineClip(); }
        return;
      }
      if (!mod && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace') && selectedClip) {
        e.preventDefault(); e.stopPropagation(); deleteSelectedClip(); return;
      }
      if (!mod && !e.altKey && !e.shiftKey && k === 's') {
        e.preventDefault(); e.stopPropagation();
        const btn = MW.$('#snapBtn'); if (btn) btn.click();
        return;
      }
      if (!mod && !e.altKey && !e.shiftKey && (e.key === '+' || e.key === '=')) {
        e.preventDefault(); e.stopPropagation(); setZoom(zoom * 1.25); return;
      }
      if (!mod && !e.altKey && !e.shiftKey && e.key === '-') {
        e.preventDefault(); e.stopPropagation(); setZoom(zoom / 1.25); return;
      }
      if (!mod && !e.altKey && !e.shiftKey && e.key === '\\') {
        e.preventDefault(); e.stopPropagation(); fit(); return;
      }
    }, true);
    const qjBtn = MW.$('#tlQuickJumpBtn');
    if (qjBtn) qjBtn.onclick = () => openQuickJump();
    toolRailCtrl.init();
    render();
  }

  function totalFrames() { return MW.S.tl ? MW.S.tl.totalFrames : 0; }
  function pxPerFrame() { return zoom / (MW.S.tl ? MW.S.tl.fps : 30); }
  function frameToX(f) { return f * pxPerFrame(); }
  function xToFrame(x) { return Math.round(x / pxPerFrame()); }
  function contentWidth() {
    // 自定义轨道上的循环视频可以拉得比剧情长：内容宽度要跟着最晚片段延伸
    const tl = MW.S.tl;
    const last = Math.max(totalFrames(), ...((tl && tl.cues) || []).map((c) => (c.start || 0) + (c.frames || 0) + 30));
    return Math.max(scrollEl.clientWidth, frameToX(last) + 160);
  }

  /* ---------------- 吸附 ---------------- */
  // 候选：播放头 + 每个片段的起止帧；阈值按 6px 折算成帧，所以缩放越小吸附范围越大
  function snapFrames(f) {
    if (!MW.S.ui.snap) return f;
    const ppf = pxPerFrame();
    if (!ppf) return f;
    const thr = 6 / ppf;
    const cands = [MW.S.time];
    ((MW.S.tl && MW.S.tl.segments) || []).forEach((s) => {
      if ((s.frames || 0) <= 0) return;
      cands.push(s.start, s.end);
    });
    let best = null, bestD = Infinity;
    cands.forEach((c) => {
      const d = Math.abs(c - f);
      if (d < thr && d < bestD) { bestD = d; best = c; }
    });
    if (best == null) { hideSnapLine(); return f; }
    showSnapLine(best);
    return Math.round(best);
  }

  function showSnapLine(frame) {
    if (!contentEl) return;
    let el = contentEl.querySelector('.snap-line');
    if (!el) {
      el = document.createElement('div');
      el.className = 'snap-line';
      // 位置/颜色/层级全部交给 timeline.css 的 .snap-line；这里只保定位方式，left 由下面按帧写
      el.style.cssText = 'position:absolute';
      contentEl.appendChild(el);
    }
    el.style.left = frameToX(frame) + 'px';
  }

  function hideSnapLine() {
    if (!contentEl) return;
    const el = contentEl.querySelector('.snap-line');
    if (el) el.remove();
  }

  function chooseStep() {
    const fps = MW.S.tl ? MW.S.tl.fps : 30;
    const candidates = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 180, 300, 600, 1200];
    return candidates.find((s) => s * zoom >= 54) || Math.ceil(54 / zoom / 3600) * 3600;
  }

  // 一小时长稿按秒排满会有几千个节点。只生成视窗和前后各一屏的尺标。
  function rulerWindow(scroller,holder,seconds,step,unit,makeTick){
    const count=Math.floor(seconds/step)+2;
    let first=-1,last=-1;
    return function drawTicks(snapshot){
      const left=snapshot?.left??scroller.scrollLeft, width=Math.max(snapshot?.width??scroller.clientWidth,640), stride=step*unit;
      const a=Math.max(0,Math.floor(left/stride)),b=Math.min(count,Math.ceil((left+width)/stride)+1);
      if(a>=first&&b<=last)return;
      const pad=Math.ceil(width/stride);
      first=Math.max(0,a-pad);last=Math.min(count,b+pad);
      let html='';for(let i=first;i<last;i++)html+=makeTick(i*step,i);
      holder.innerHTML=html;
    };
  }
  let refreshTicks, followOnOpen=false,clipWindow=null,manualPan=false;
  // 长稿只建立当前视窗和左右各两屏的详细片段。搜索、吸附、剪辑仍用完整时间轴。
  function inWindow(s){
    return !clipWindow||s.start<=clipWindow.end&&(s.end??s.start+(s.frames||30))>=clipWindow.start;
  }
  function refreshWindow(){
    if(!clipWindow||dragging||MW.S.mode!=='pro')return;
    const left=scrollEl.scrollLeft,width=scrollEl.clientWidth;
    if(left<clipWindow.left||left+width>clipWindow.right)render();
  }
  // 导航条始终代表整集。框选只改视野，不移动播放头、不改剧本或撤销记录。
  let mapTimeline, mapRange, previousView;
  function showViewport(snapshot) {
    const viewport=MW.$('#tlViewport');
    if (!viewport || !scrollEl) return;
    const duration=Math.max(1,totalFrames()), width=Math.max(1,frameToX(duration));
    const left=snapshot?.left??scrollEl.scrollLeft;
    const lo=mapRange ? Math.min(mapRange.from,mapRange.to) : left/width;
    const hi=mapRange ? Math.max(mapRange.from,mapRange.to) : (left+(snapshot?.width??scrollEl.clientWidth))/width;
    viewport.style.left=clamp(lo,0,1)*100+'%';
    viewport.style.width=Math.max(0,Math.min(1,hi)-Math.max(0,lo))*100+'%';
    viewport.classList.toggle('choosing',!!mapRange);
  }
  function updateMap(tl,snapshot) {
    if (mapTimeline!==tl) {
      mapTimeline=tl; mapRange=previousView=null;
      MW.$('#tlBack').disabled=true;
      const pick=MW.$('#tlChapters');
      pick.replaceChildren(new Option('全片导航',''));
      (tl?.chapters||[]).forEach((c,i)=>pick.add(new Option(`${i+1} · ${c.title || '未命名'}　#${c.line}　${fmtTime(c.start,tl.fps)}`,String(i))));
      pick.disabled=!tl?.chapters?.length;
    }
    updateMarkerSelect(tl);
    showViewport(snapshot);
  }
  function updateMarkerSelect(tl) {
    const pick = MW.$('#tlMarkList');
    if (!pick) return;
    const fps = tl?.fps || 30;
    const list = markersOf();
    const sig = JSON.stringify(list.map(m => [m.id, m.frame, m.name, m.color])) + '|' + fps;
    if (sig === markListSig) return;
    markListSig = sig;
    pick.replaceChildren(new Option('标记跳转', ''));
    list.forEach(m => pick.add(new Option(`${m.name} · ${fmtTime(clamp(m.frame, 0, Math.max(0, (tl?.totalFrames || 0) - 1)), fps)}`, m.id)));
    pick.disabled = !list.length;
    if (!list.length) pick.value = '';
  }
  function bindMap() {
    const input=MW.$('#tlOverview'), pick=MW.$('#tlChapters'), back=MW.$('#tlBack');
    const fraction=e=>{const r=input.getBoundingClientRect();return clamp((e.clientX-r.left)/Math.max(1,r.width),0,1);};
    pick.onchange=()=>{
      if(pick.value==='')return;
      const chapter=MW.S.tl?.chapters?.[Number(pick.value)];pick.value='';
      if(chapter){locate(chapter.start);MW.selectLine(chapter.line,{seek:false});}
    };
    const markPick = MW.$('#tlMarkList');
    if (markPick) markPick.onchange = () => {
      const id = markPick.value;
      if (!id) return;
      markPick.value = '';
      jumpToMarker(id);
    };
    input.oninput=e=>{if(!mapRange)locate(+e.target.value);};
    input.ondblclick=fit;
    input.addEventListener('pointerdown',e=>{
      if(!e.shiftKey || e.button!==0 || !totalFrames() || mapRange)return;
      e.preventDefault();input.setPointerCapture(e.pointerId);
      const from=fraction(e);mapRange={from,to:from,id:e.pointerId};showViewport();
    });
    input.addEventListener('pointermove',e=>{
      if(mapRange?.id!==e.pointerId)return;
      mapRange.to=fraction(e);showViewport();
    });
    input.addEventListener('pointerup',e=>{
      if(mapRange?.id!==e.pointerId)return;
      const from=mapRange.from,to=fraction(e);mapRange=null;
      if(Math.abs(to-from)*input.clientWidth<4){showViewport();return;}
      previousView={zoom,left:scrollEl.scrollLeft};back.disabled=false;
      const duration=totalFrames()/MW.S.tl.fps;
      setZoom(scrollEl.clientWidth/(duration*Math.abs(to-from)));
      scrollEl.scrollLeft=duration*zoom*Math.min(from,to);refreshTicks?.();showViewport();
    });
    function cancel(){mapRange=null;showViewport();}
    input.addEventListener('pointercancel',cancel);
    input.addEventListener('lostpointercapture',cancel);
    window.addEventListener('keydown',e=>{if(mapRange&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();cancel();}},true);
    back.onclick=()=>{
      if(!previousView)return;
      const saved=previousView;previousView=null;back.disabled=true;
      setZoom(saved.zoom);scrollEl.scrollLeft=saved.left;refreshTicks?.();showViewport();
    };
  }
  function layoutChanged(){
    if(!scrollEl||MW.S.mode!=='pro')return;
    contentEl.style.width=contentWidth()+'px';
    if(followOnOpen && scrollEl.clientWidth){followOnOpen=false;scrollToSelection();}
    refreshTicks?.();showViewport();refreshWindow();
  }
  function filterTokens() {
    const raw = String(MW.$('#tlFilter')?.value || '').trim();
    return raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : null;
  }
  /** 原 #tlFilter 选项映射到新层级轨道（父组只要包含匹配子轨就会显示）。 */
  function laneMatchesFilter(lane) {
    const tokens = filterTokens();
    if (!tokens) return true;
    const id = lane.id || '';
    const dynSprite = /^layer:Am(?:[1-9]|10)$/.test(id);
    const persistSprite = /^layer:AmS\d*$/.test(id);
    const persistBubble = /^layer:BbS\d*$/.test(id);
    return tokens.some((tok) => {
      if (tok === 'main' || tok === 'dialog') return id === 'main' || id === 'dialog';
      if (tok === 'voice') return id === 'voice';
      if (tok === 'cast') return id === 'cast' || dynSprite || persistSprite;
      if (tok === 'location') return id === 'location' || persistBubble;
      if (tok === 'bg') return id === 'bg' || id === 'persistent-image';
      if (tok === 'event') return id === 'event' || id === 'adjust';
      if (tok === 'video') return id === 'video';
      if (tok === 'audio') return id === 'music' || id === 'sfx' || id === 'voice' || id === 'audio';
      if (tok === 'global.music') return id === 'global.music' || id === 'music';
      if (tok === 'global.subtitle') return id === 'global.subtitle';
      if (tok === 'global.video' || tok === 'global.marker') return id === tok;
      return id === tok;
    });
  }
  function filterTreeNode(node) {
    if (!node || !filterTokens()) return node || null;
    if (node.kind === 'root' || node.kind === 'group') {
      const children = (node.children || []).map(filterTreeNode).filter(Boolean);
      if (node.kind === 'root') return (laneMatchesFilter(node) || children.length) ? { ...node, children } : null;
      return children.length ? { ...node, children } : null;
    }
    return laneMatchesFilter(node) ? node : null;
  }
  function applyLayerModeNode(node, mode) {
    if (!node) return null;
    if (node.kind === 'root' || node.kind === 'group') {
      const children = (node.children || []).map((c) => applyLayerModeNode(c, mode)).filter(Boolean);
      if (node.kind === 'group' && !children.length) return null;
      return { ...node, children };
    }
    return layerLaneVisible(node, mode) ? node : null;
  }
  function collectRows(node, hidden, depth, allTracks, out, parentGroup = '') {
    if (!node) return;
    const isParent = node.kind === 'root' || node.kind === 'group';
    const expanded = isParent ? nodeExpanded(node, allTracks) : true;
    const curGroup = node.group || parentGroup;
    out.push({ node, hidden, depth, expanded, isParent, parentGroup: curGroup });
    if (node.children) {
      const childHidden = hidden || !expanded;
      for (const child of node.children) collectRows(child, childHidden, depth + 1, allTracks, out, curGroup);
    }
  }

  function refreshRuler(tl,w,snapshot){
    const step=chooseStep();
    let ticks='<div class="tl-ticks"></div>';
    const chapters = (tl.chapters && tl.chapters.length) ? tl.chapters : [{ title: (MW.S.source && MW.S.source.episode) || '全片', start: 0, end: tl.totalFrames, line: 0 }];
    chapters.forEach((c) => {
      const x = frameToX(c.start), ww = frameToX(c.end - c.start);
      if(ww<22)return; // 过短的章节可从全片导航选择，不让文字挤压相邻章节。
      ticks += `<div class="chapter-span" style="left:${x}px;width:${ww}px">${esc(c.title)}</div>`;
    });
    markersOf().forEach((m) => { ticks += markerFlagHTML(m, tl); });
    rulerEl.innerHTML = ticks;
    refreshTicks=rulerWindow(scrollEl,rulerEl.firstElementChild,tl.totalFrames/tl.fps,step,zoom,(s,i)=>{
      const major=i%2===0;
      return `<div class="tick ${major?'major':''}" style="left:${s*zoom}px">${major?`<span>${fmtTick(s)}</span>`:''}</div>`;
    });

    const left=snapshot?.left??scrollEl.scrollLeft,view=Math.max(snapshot?.width??scrollEl.clientWidth,640);
    clipWindow=tl.stmts.length>160&&w>view*4?{
      left:left-view,right:left+2*view,start:xToFrame(left-2*view),end:xToFrame(left+3*view)
    }:null;
  }
  // 只有时长变化时，轨道树、分组、焦点和行号仍然有效。沿用现有容器，
  // 只替换发生了几何或内容变化的片段；所有轨道处理完才校正一次选中态。
  function refreshTiming(){
    // 轨道高度和数量不变：先一次读完视窗，避免写完每组 DOM 都强制浏览器排版。
    const tl=MW.S.tl,width=scrollEl.clientWidth,w=Math.max(width,frameToX(totalFrames())+160);
    const snapshot={width,left:Math.min(scrollEl.scrollLeft,w-width)};
    contentEl.style.width=w+'px';
    updateMap(tl,snapshot);refreshRuler(tl,w,snapshot);
    for(const el of lanesEl.querySelectorAll('[data-lane]')){
      // 顺排文本移时不会新增调整效果。依据整轨合并结果，而非当前可见窗口判断空轨。
      if(el.dataset.lane==='adjust'&&adjustEmpty)continue;
      refreshLane(el,true);
    }
    refreshTicks(snapshot);markSelected();markCutSelection();tick();
  }
  function refreshLane(el,batch=false){
    if(!el)return;
    const lane=el.dataset.lane;
    const html=clipsFor(lane,MW.S.tl.segments)||`<div class="lane-empty">本集没有${lane==='main'?'主线':'该类'}片段</div>`;
    if(el._source===html)return;
    el.innerHTML=html;el._source=html;lanesEl._content='patched';
    if(!batch){markSelected();markCutSelection();}
  }
  function refreshLook(change){
    const a=change.previous.scene,b=change.segments[0].scene;
    const changed=b.sprites.filter((sp,i)=>sp.alpha!==a.sprites[i].alpha);
    // 过零可能创建或删除整条立绘轨，否则只需要重新合并有变化的槽位。
    if(b.sprites.some((sp,i)=>(sp.alpha>0)!==(a.sprites[i].alpha>0)))return render();
    mapTimeline=MW.S.tl;
    for(const key of new Set(changed.map(spriteLayerKey)))refreshLane(lanesEl.querySelector(`[data-lane="layer:${key}"]`));
    if(changed.length)refreshLane(lanesEl.querySelector('[data-lane="cast"]'));
    if(['grade','dim','vignette','flash','glitch','shake'].some(k=>a[k]!==b[k])
        ||Object.keys(b.weather).some(k=>a.weather[k]!==b.weather[k]))refreshLane(lanesEl.querySelector('[data-lane="adjust"]'));
  }
  function onCompiled(change){
    if(MW.S.mode!=='pro'||!lanesEl)return;
    if(MW.S.tl?.sequences?.length)return render();
    if(change?.kind==='appearance'&&lanesEl._content)return refreshLook(change);
    if(change?.kind!=='text'||!lanesEl._content)return render();
    if(change.shift)return refreshTiming();
    const s=change.segments[0];
    if(!s||s.track||s.scene.title)return render();
    mapTimeline=MW.S.tl;
    // 同时长台词不改变所有轨道的几何。主轨就地更新，气泡可能和左右邻居合并或拆开。
    for(const clip of lanesEl.querySelectorAll(`.clip[data-line="${s.line}"]`)){
      const lane=clip.closest('[data-lane]')?.dataset.lane;
      if(lane!=='main'&&lane!=='dialog')continue;
      clip.closest('[data-lane]')._source=null;
      clip.querySelector('.cl-label').textContent=lane==='main'?lineLabel(s.line):s.label;
      clip.title=(lane==='main'?lineLabel(s.line,40):s.label)+' · '+fmtTime(s.start,MW.S.tl.fps);
    }
    refreshLane(lanesEl.querySelector('[data-lane="layer:Bb"]'));
    // 完整渲染不能拿局部改写前的模板做相等判断。
    lanesEl._content='patched';tick();
  }

  function render() {
    if (!rulerEl || MW.S.mode!=='pro') return;
    const tl = MW.S.tl;
    const w = contentWidth();
    contentEl.style.width = w + 'px';
    updateMap(tl);
    const seq=tl?.sequences||[],scope=seq.find(c=>c.id===sequenceScope);
    const toggle=MW.$('#tlSequenceScope');toggle.hidden=!seq.length;toggle.textContent=scope?'返回总览':sequenceScope==='all'?'全部展开':'收起剧本';
    const allTracks = MW.S.ui.timelineMode === 'pro';
    const tree = buildHierarchy();
    const layerKeys = [...new Set(tree.flat.filter((l) => l.layerKey).map((l) => l.layerKey))];
    const storedLayerMode = readLayerMode();
    const layerMode = storedLayerMode.mode === 'focus' && !layerKeys.includes(storedLayerMode.focus)
      ? { mode: 'all', focus: '' } : storedLayerMode;
    syncLayerModeControl(layerKeys, layerMode);
    const tokens = filterTokens();
    const outerNodes = tree.outer.filter((l) => layerLaneVisible(l, layerMode)
      && (!tokens || l.id.startsWith('seq:') || laneMatchesFilter(l)));
    const rootFiltered = (seq.length && sequenceScope === 'all')
      ? null
      : filterTreeNode(applyLayerModeNode(tree.root, layerMode));
    const rows = [];
    for (const l of outerNodes) rows.push({ node: l, hidden: false, depth: 0, expanded: true, isParent: false });
    if (rootFiltered) collectRows(rootFiltered, false, 0, allTracks, rows);
    const ts = TrackState.read();
    // gutter：父行（根/分组）带展开箭头与 aria-expanded；并行轨带小眼睛/锁；图层轨带“只看此层”。
    const gutter = '<div class="ruler-spacer"></div>' + rows.map((r) => {
      const l = r.node;
      const hiddenAttr = r.hidden ? ' hidden' : '';
      const layout = `height:${l.h}px;flex-basis:${l.h}px;--tl-depth:${r.depth || 0}`;
      if (r.isParent) {
        const key = l.kind === 'root' ? 'root' : l.group;
        const title = l.kind === 'root'
          ? (allTracks ? '当前剧本 · 全轨道模式已展开全部轨道' : '点击展开 / 收起剧本子轨道')
          : (allTracks ? l.name + ' · 全轨道模式已展开全部轨道' : '点击展开 / 收起「' + l.name + '」子轨道');
        const count = l.kind === 'group' ? `<span class="count"> ${(l.children || []).length}</span>` : '';
        return `<div class="lane-label lane-group-label ${l.kind === 'root' ? 'lane-root-label' : 'lane-group'}"${hiddenAttr} style="${layout}" data-group="${esc(l.group)}" data-group-toggle="${esc(key)}" role="button" tabindex="0" aria-expanded="${r.expanded}"${allTracks ? ' aria-disabled="true"' : ''} title="${esc(title)}"><span class="tl-caret${r.expanded ? ' open' : ''}" aria-hidden="true">${icon('chevron-right')}</span>${icon(l.icon)}<span>${esc(l.name)}</span>${count}</div>`;
      }
      const isTrk = l.id.startsWith('trk:');
      const isLayer = !!l.layerKey;
      const n = isTrk ? Number(l.id.slice(4)) : 0;
      const st = ts[n] || { mute: false, lock: false };
      const focused = isLayer && layerMode.mode === 'focus' && layerMode.focus === l.layerKey;
      const ctl = isTrk ? `<span class="trk-ctl">
        <button class="trk-eye ${st.mute ? 'off' : ''}" data-trk="${n}" data-act="mute" title="${st.mute ? '轨道已停用：点此恢复' : '停用这条轨道的演出和视频'}" aria-label="轨道 ${n} 停用开关" aria-pressed="${st.mute}">${icon(st.mute ? 'eye-off' : 'eye')}</button>
        <button class="trk-lock ${st.lock ? 'on' : ''}" data-trk="${n}" data-act="lock" title="${st.lock ? '轨道已锁定：点此解锁' : '锁定这条轨道（不能选中、拖动、修改）'}" aria-label="轨道 ${n} 锁定开关" aria-pressed="${st.lock}">${icon(st.lock ? 'lock' : 'unlock')}</button>
      </span>` : '';
      const layerCtl = isLayer ? `<span class="layer-ctl">
        <button class="layer-focus ${focused ? 'on' : ''}" data-layer-focus="${esc(l.layerKey)}" title="${focused ? '显示全部图层轨道' : '只看 ' + esc(l.layerKey) + ' 图层轨道（再次点击恢复全部）'}" aria-label="${focused ? '退出只看 ' + esc(l.layerKey) : '只看 ' + esc(l.layerKey) + ' 图层'}" aria-pressed="${focused}">${icon(focused ? 'eye' : 'list-filter')}</button>
      </span>` : '';
      const layerAttrs = isLayer
        ? ` data-layer-key="${esc(l.layerKey)}" data-layer-group="${esc(l.layerGroup || 'layer')}" title="${esc((l.layerHint || l.name) + ' · 点击只看此层')}"`
        : (isTrk && st.custom ? ` data-custom-track="${n}" title="自定义轨道 · 拖动调整顺序 · 右键改层级/名称"` : '');
      const groupRefAttr = ` data-lane-id="${esc(l.id)}" data-lane-group-ref="${esc(st.custom ? 'custom' : (r.parentGroup || 'root'))}"`;
      const customBadge = isTrk && st.custom
        ? `<span class="trk-layer-badge" data-trk-layer-menu="${n}" role="button" tabindex="0" title="更改层级位置">${esc(CUSTOM_LAYER_LABEL[st.layer] || '背景上方')}</span>`
        : '';
      return `<div class="lane-label ${st.mute ? 'trk-muted' : ''} ${st.lock ? 'trk-locked' : ''}${focused ? ' layer-focused' : ''}"${hiddenAttr} style="${layout}"${layerAttrs}${groupRefAttr}>${icon(l.icon)}<span>${esc(l.name)}</span>${customBadge}${ctl}${layerCtl}</div>`;
    }).join('');

    if(gutterEl._source!==gutter){gutterEl.innerHTML=gutter;gutterEl._source=gutter;}
    if (!tl || !tl.segments.length) {
      clipWindow=null;refreshTicks=null;rulerEl.innerHTML = '';lanesEl._content=null;tick();
      lanesEl.innerHTML = '<div class="tl-empty">写第一句台词后，这里会长出可拖的时间轴 <button type="button" class="btn small ghost" data-tl-empty-add="1">写第一句台词</button></div>';
      const addEmptyBtn = lanesEl.querySelector('[data-tl-empty-add]');
      if (addEmptyBtn) addEmptyBtn.onclick = () => MW.$('#addLineBtn')?.click();
      playheadEl.style.left = '0px';
      return;
    }
    refreshRuler(tl,w);
    const segs = tl.segments;
    const html = rows.map((r) => {
      const l = r.node, hiddenAttr = r.hidden ? ' hidden' : '', style = `height:${l.h}px`;
      if (l.kind === 'group') {
        const n = (l.children || []).length;
        return `<div class="tl-lane tl-group-row lane-group"${hiddenAttr} style="${style}" data-group="${esc(l.group)}" data-group-toggle="${esc(l.group)}" role="button" tabindex="0" aria-expanded="${r.expanded}"><span class="tl-group-hint">${r.expanded ? '已展开' : '点击展开'} · ${n} 条子轨道</span></div>`;
      }
      if (l.kind === 'root') {
        const clips = clipsFor('main', segs) || '<div class="lane-empty">本集没有主线片段</div>';
        return `<div class="tl-lane tl-root-lane tl-group-row"${hiddenAttr} style="${style}" data-lane="main" data-group="root" data-group-toggle="root" aria-expanded="${r.expanded}">${clips}</div>`;
      }
      const clips = clipsFor(l.id, segs);
      const fill = clips || '<div class="lane-empty">本集没有该类片段</div>';
      return `<div class="tl-lane"${hiddenAttr} style="${style}" data-lane="${esc(l.id)}">${fill}</div>`;
    }).join('');
    if(lanesEl._content!==html||lanesEl.querySelector('.tl-empty')){
      lanesEl.innerHTML=html;lanesEl._content=html;
    }
    if(scope)for(const clip of lanesEl.querySelectorAll('.clip[data-line]')){
      const n=+clip.dataset.line;clip.hidden=!clip.hasAttribute('data-sequence')&&(n<scope.firstLine||n>scope.lastLine);
    }else for(const clip of lanesEl.querySelectorAll('.clip[hidden]'))clip.hidden=false;
    if(followOnOpen&&scrollEl.clientWidth){followOnOpen=false;scrollToSelection();}
    refreshTicks();markSelected();markCutSelection();
    tick();
    updateFoldHint();
    // 轨道名在 .tl-gutter、轨道条在 .tl-scroll，两个兄弟节点：纵向滚动必须同步，否则名与条错行
    if (!scrollEl._syncBound) {
      scrollEl._syncBound = true;
      scrollEl.addEventListener('scroll', () => { if (gutterEl) gutterEl.scrollTop = scrollEl.scrollTop; refreshTicks?.();showViewport();refreshWindow();updateFoldHint(); }, { passive: true });
    }
  }

  function fmtTick(s) {

    if (s < 60) return Math.round(s) + 's';
    return Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
  }

  function trimHandleHTML() {
    return '<span class="trim trim-l" data-trim="left"></span><span class="trim trim-r" data-trim="right"></span>';
  }

  function clipHTML(seg, opts = {}) {
    if(!inWindow(seg))return '';
    const x = frameToX(seg.start);
    const w = Math.max(5, frameToX(Math.max(1, seg.frames)));
    const cls = ['clip', opts.cls || ''].filter(Boolean).join(' ');
    const colorVar = opts.color ? `--speaker-color:${opts.color};` : '';
    const label = opts.label || seg.label;
    const detach = MW.getOv(seg.line).offset ? '<span class="detach-mark"></span>' : '';
    // 缩略图太多会拖慢渲染；句数多的时候只画色块（原来这里引用了外层不存在的 segs，放大到 >80 会 ReferenceError）
    const thumb = opts.thumb && w > 64 && zoom > 80 && (((MW.S.tl && MW.S.tl.segments) || []).length < 220);
    return `<div class="${cls}" data-line="${seg.line}" style="left:${x}px;width:${w}px;${colorVar}" title="${esc(label)} · ${esc(fmtTime(seg.start, MW.S.tl.fps))}">
      ${thumb ? `<canvas width="160" height="90"></canvas>` : ''}
      <span class="cl-label">${esc(label)}</span>${detach}
      ${opts.trim !== false ? trimHandleHTML() : ''}
    </div>`;
  }

  // 内核的图层快照是不可变的。文字、角色或坐标一变就会换数组；平移时不重复做 JSON 比较。
  const layerContentCache=new WeakMap();
  function layerContent(scene,key){
    const isBubble=key.startsWith('Bb'),items=isBubble?scene?.bubbles:scene?.sprites;
    if(!items?.length)return null;
    let cache=layerContentCache.get(items);
    if(!cache){cache=new Map();layerContentCache.set(items,cache);}
    if(cache.has(key))return cache.get(key);
    const shown=items.filter(x=>isBubble
      ? (key==='Bb'?!x.persistent:key==='BbS'?x.persistent:bubbleLayerKey(x)===key)
      : (x.alpha??100)>0&&spriteLayerKey(x)===key);
    const label=shown.map(x=>isBubble?x.header||x.media:x.name).filter(Boolean).join('、');
    const value=label?{label,state:JSON.stringify(shown.map(x=>isBubble
      ?[x.media,x.text,x.x,x.y,x.w,x.h]:[x.portrait,x.expression,x.alpha,x.x,x.y,x.scale]))}:null;
    cache.set(key,value);
    return value;
  }

  let adjustEmpty=false;
  function clipsFor(lane, segs) {
    const tl = MW.S.tl;
    const byIndex = (i) => tl.segments[i];
    const fps = tl.fps;
    if(lane.startsWith('global.'))return tl.cues.filter(c=>c.id===lane).map(c=>`<button type="button" class="clip music" data-global-line="${c.line}" data-global-start="${c.start}" data-global-frames="${c.frames}" style="left:${frameToX(c.start)}px;width:${Math.max(15,frameToX(c.frames))}px" title="${esc(c.params.text||c.params.src)} · ${esc(fmtTime(c.start, fps))} · 拖动调整起始帧，点击编辑"><span class="cl-label">${esc(c.params.text||c.params.src)}</span></button>`).join('');
    if(lane.startsWith('seq:'))return tl.sequences.filter(c=>c.track===+lane.slice(4)).map(c=>
      `<button type="button" class="clip title" data-sequence="${c.firstLine}" data-line="${c.firstLine}" data-seq-start="${c.start}" data-seq-track="${c.track}" data-seq-frames="${c.frames}" style="left:${frameToX(c.start)}px;width:${Math.max(12,frameToX(c.frames))}px" title="${esc(c.name)} · ${c.frames} 帧 · 拖动调整起点/轨道，点击进入细调"><span class="cl-label">${esc(c.name)} · ${c.frames} 帧</span></button>`).join('');
    // ---- 专业模式：按内核的轨道出片段 ----
    if (lane === 'main') {
      return (tl.stmts || []).filter((s) => s.track === 0 && s.frames > 0 && inWindow(s)).map((s) => {
        const kind = (byIndex(s.slice) || {}).kind || 'dialog';
        const seg = byIndex(s.slice);
        const sp = seg && seg.dialogue && seg.dialogue.speakers[0];
        const cls = kind === 'dialog' ? 'dialog' : kind === 'scene' || kind === 'place' ? 'bg' : 'title';
        return `<div class="clip ${cls}" data-track="0" data-line="${s.line}" style="left:${frameToX(s.start)}px;width:${Math.max(6, frameToX(Math.max(1, s.frames)))}px;${sp && sp.color ? `--speaker-color:${sp.color};` : ''}" title="${esc(lineLabel(s.line, 40))} · ${esc(fmtTime(s.start, fps))}">
          <span class="cl-label">${esc(lineLabel(s.line))}</span>${trimHandleHTML()}</div>`;
      }).join('');
    }
    if (lane.startsWith('trk:')) {
      const t = Number(lane.slice(4));
      const st = TrackState.get(t);
      const cls = `clip fx movable${st.mute ? ' trk-muted' : ''}${st.lock ? ' trk-locked' : ''}`;
      if (st.custom) {
        return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => (c.track || 0) === t && ['image', 'audio', 'video'].includes(c.kind) && inWindow(c)).map(({ c, i }) => {
          const frames = c.frames || (c.end > c.start ? c.end - c.start : 30);
          return `<div class="${cls}" data-line="${c.line}" data-track="${t}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(frames))}px" title="${esc(cueLabel(c))} · 轨道 ${t}${st.mute ? ' · 已停用' : ''}${st.lock ? ' · 已锁定' : ''}">
            <span class="cl-label">${esc(cueLabel(c))}</span>${st.lock ? '' : trimHandleHTML()}</div>`;
        }).join('');
      }
      return (tl.stmts || []).filter((s) => s.track === t && s.frames>0 && inWindow(s)).map((s) => `<div class="${cls}" data-line="${s.line}" data-track="${s.track}" style="left:${frameToX(s.start)}px;width:${Math.max(8, frameToX(Math.max(1, s.frames || 2)))}px" title="${esc(lineLabel(s.line, 40))} · 轨道 ${s.track}${st.mute ? ' · 已停用' : ''}${st.lock ? ' · 已锁定' : ''}${s.frames ? ' · ' + esc(fmtTime(s.start, fps)) : ''}">
        <span class="cl-label">${esc(lineLabel(s.line))}</span>${st.lock ? '' : trimHandleHTML()}</div>`).join('');
    }
    if (lane === 'event') {
      return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => c.kind !== 'video'&&!c.id.startsWith('global.')&&inWindow(c)).map(({ c, i }) => {
        const frames = c.frames || (c.end > c.start ? c.end - c.start : 12);
        return `<div class="clip fx${c.muted ? ' trk-muted' : ''}" data-line="${c.line}" data-track="${c.track || 0}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(6, frameToX(frames))}px" title="${esc(cueLabel(c))} · ${esc(fmtTime(c.start, fps))}">
          <span class="cl-label">${esc(cueLabel(c))}</span></div>`;
      }).join('');
    }
    if (lane === 'video') {
      return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => c.kind === 'video'&&!c.id.startsWith('global.')&&inWindow(c)).map(({ c, i }) => {
        const frames = c.frames || (c.end > c.start ? c.end - c.start : 30);
        return `<div class="clip music${c.muted ? ' trk-muted' : ''}" data-line="${c.line}" data-track="${c.track || 0}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(frames))}px" title="${esc(cueLabel(c))}">
          <span class="cl-label">${esc(cueLabel(c))}</span>${TrackState.isLocked(c.track) ? '' : trimHandleHTML()}</div>`;
      }).join('');
    }
    if (lane === 'chapter') {
      const chapters = (tl.chapters && tl.chapters.length) ? tl.chapters : [{ title: (MW.S.source && MW.S.source.episode) || '全片', start: 0, end: tl.totalFrames, line: 0 }];
      return chapters.map((c) =>
        `<div class="clip title" data-line="${c.line || 0}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(c.end - c.start))}px" title="${esc(c.title)}">
          <span class="cl-label">${esc(c.title)}</span></div>`).join('');
    }
    if (lane === 'dialog') {
      return segs.filter((s) => s.kind === 'dialog' && s.frames > 0).map((s) => {
        const speaker = s.dialogue && s.dialogue.speakers[0];
        return clipHTML(s, { cls: 'dialog' + (zoom > 54 ? ' thumbnail' : ''), color: speaker ? speaker.color : '', thumb: true });
      }).join('');
    }
    if(lane.startsWith('layer:')){
      const key=lane.slice(6), runs=[];
      for(const seg of segs){
        if(!seg.frames)continue;
        const info=layerContent(seg.scene,key);
        if(!info)continue;
        const {label,state}=info,last=runs.at(-1);
        if(last&&last.label===label&&last.end===seg.start&&last.state===state){last.end=seg.end;last.frames+=seg.frames;}
        else runs.push({line:seg.line,start:seg.start,end:seg.end,frames:seg.frames,label,state});
      }
      return runs.map(r=>clipHTML(r,{cls:'fx',trim:true})).join('');
    }
    if(lane==='location'||lane==='cast'||lane==='replay'){
      const runs=[];
      for(const seg of segs){if(!seg.frames)continue;
        const label=lane==='replay'?replayLabel(seg.scene):lane==='location'?seg.scene.bubbles.filter(b=>b.persistent).map(b=>b.text||b.media).join(' · '):seg.scene.sprites.filter(s=>s.alpha>0).map(s=>s.name).join('、');
        if(!label)continue;const last=runs.at(-1);
        const eventStart=lane==='replay'?Math.max(seg.scene.dice?.start??-1,...Object.values(seg.scene.hp||{}).map(h=>h.start)):null;
        const state=lane==='cast'?JSON.stringify(seg.scene.sprites.filter(x=>x.alpha>0).map(x=>[x.slot,x.name,x.portrait,x.expression,x.alpha,x.x,x.y,x.scale,x.mirror])):lane==='location'?JSON.stringify(seg.scene.bubbles.filter(x=>x.persistent).map(x=>[x.media,x.text,x.x,x.y,x.image,x.w,x.h])):'';
        if(last?.label===label&&last.end===seg.start&&last.eventStart===eventStart&&last.state===state){last.end=seg.end;last.frames+=seg.frames;}
        else runs.push({...seg,label,eventStart,state});
      }
      return runs.map(r=>{
        const target=lane==='location'?previousLineMatching(r.line,/^<bubble>(?:<[^>]+>)?\s*:/i):lane==='cast'?previousLineMatching(r.line,/^<animation>(?:<[^>]+>)?\s*:/i):r.line;
        return clipHTML(r,{cls:lane==='cast'?'fx':'title',trim:lane!=='replay'}).replace(/^<div class="clip/,`<div data-drag-line="${target||r.line}" class="clip`);
      }).join('');
    }
    if(lane==='voice'){
      const seen=new Set(), clips=[];
      for(const s of segs){
        const {recorded,pending}=soundInfo(s);
        if((!recorded&&!pending)||seen.has(s.line))continue;
        seen.add(s.line);
        const who=s.dialogue?.speakers?.[0]?.name||'配音',seconds=recorded?.seconds;
        const frames=seconds?Math.round(seconds*fps):MW.stmtOfLine(s.line)?.frames||s.frames;
        const label=who+' · '+(recorded?.magic?.beat?.name||recorded?.magic?.fx?.name||(pending?'待配音':seconds?seconds+' 秒':'原声'));
        clips.push(clipHTML({...s,start:s.stmtStart??s.start,frames},{cls:pending?'fx':'music',trim:true,label}));
      }
      return clips.join('');
    }
    if (lane === 'audio') return clipsFor('music', segs) + clipsFor('sfx', segs);
    if (lane === 'bg') {
      // 显式时长的背景行独立成片段（拖入/裁剪成 3 秒），其余背景持续到下一次切换
      const runs = [];
      for (const seg of segs) {
        const key = seg.scene.background ? seg.scene.background.key : '(空)';
        const raw = (MW.getLine(seg.line) || '').trim();
        const explicit = /^<background>/i.test(raw) && !!(MW.getOv(seg.line) || {}).duration;
        const last = runs[runs.length - 1];
        if (last && last.key === key && last.end === seg.start && !last.explicit) last.end = seg.end;
        else runs.push({ key, line: seg.line, start: seg.start, end: seg.end, explicit });
      }
      return runs.map((r) => {
        const raw=(MW.getLine(r.line)||'').trim();
        const target=/^<background>/i.test(raw)?r.line:previousLineMatching(r.line,/^<background>(?:<[^>]+>)?\s*:/i);
        return `<div class="clip bg" data-line="${r.line}" data-drag-line="${target||r.line}" style="left:${frameToX(r.start)}px;width:${Math.max(8, frameToX(Math.max(1, r.end - r.start)))}px" title="${esc(r.key)} · 拖动调整起始时间"><span class="cl-label">${esc(r.key)}</span>${trimHandleHTML()}</div>`;
      }).join('');
    }
    if (lane.startsWith('sp:')) {
      const name = lane.slice(3);
      let out = '';
      let start = null;
      segs.forEach((s) => {
        const present = (s.scene.sprites || []).some((x) => x.name === name);
        if (present && start == null) start = s;
        if (!present && start) { out += clipHTML(start, { cls: 'fx', trim: false, label: start.name + ' · ' + name }); start = null; }
      });
      if (start) out += clipHTML(start, { cls: 'fx', trim: false, label: name });
      return out;
    }
    if (lane === 'prop') return segs.filter((s) => (s.scene.props || []).length).map((s) => clipHTML(s, { cls: 'title', trim: false, label: s.scene.props.map((p) => p.name).join('、') })).join('');
    if (lane === 'persistent-image') {
      // 内核暂无独立的常驻图片类型，先映射 <fx:prop.show> 道具/图片；没有内容时显示空态。
      return segs.filter((s) => (s.scene.props || []).length).map((s) => {
        const target=previousLineMatching(s.line,/^<fx:prop[.]show/i)||s.line;
        return clipHTML(s, { cls: 'title', trim: true, label: s.scene.props.map((p) => p.name).join('、') }).replace(/^<div class="clip/,`<div data-drag-line="${target}" class="clip`);
      }).join('');
    }
    if (lane === 'clue') return '';
    if (lane === 'music') {
      // BGM 区间：只取 scene.music 变化，不混入音效；显式时长的 BGM 行独立成片段
      const runs = [];
      for (const seg of segs) {
        const cur = seg.scene?.music ?? null;
        if (!cur) continue;
        const raw = (MW.getLine(seg.line) || '').trim();
        const explicit = /^<BGM>/i.test(raw) && !!(MW.getOv(seg.line) || {}).duration;
        const last = runs[runs.length - 1];
        if (last && last.name === cur && last.end === seg.start && !last.explicit) last.end = seg.end;
        else runs.push({ name: cur, line: seg.line, start: seg.start, end: seg.end, explicit });
      }
      return runs.map((r) => {
        const raw=(MW.getLine(r.line)||'').trim();
        const target=/^<BGM>/i.test(raw)?r.line:previousLineMatching(r.line,/^<BGM>\s*:/i);
        return `<div class="clip music" data-line="${r.line}" data-drag-line="${target||r.line}" style="left:${frameToX(r.start)}px;width:${Math.max(8, frameToX(Math.max(1, r.end - r.start)))}px" title="♪ ${esc(r.name)} · 拖动调整起始时间"><span class="cl-label">♪ ${esc(r.name)}</span>${trimHandleHTML()}</div>`;
      }).join('');
    }
    if (lane === 'sfx') {
      // 音效：优先按内核拆好的音效事件（含延迟与时长），旧产物回退 scene.sfx；
      // data-sfx 指向原文 `{...}` 序号，拖动时可以精确改写该条音效的延迟/所在句。
      const out = [], seen = new Set();
      for (const s of segs) {
        if (!s.frames) continue;
        if (s.stmtStart != null && s.stmtStart !== s.start) continue;
        const raw = MW.getLine(s.line) || '';
        const boxes = soundBoxes(raw);
        const usedBoxes = new Set();
        const claimBox = (name) => {
          const want = cleanSoundName(name);
          let idx = boxes.findIndex((b, i) => !usedBoxes.has(i) && !isVoiceSound(b) && b.name === want);
          if (idx < 0) idx = boxes.findIndex((b, i) => !usedBoxes.has(i) && b.name === want);
          if (idx >= 0) usedBoxes.add(idx);
          return idx;
        };
        const tracks = soundInfo(s).tracks.filter((t) => !t.voice);
        for (const t of tracks) {
          const key = `${s.line}:${t.name}:${t.delay || 0}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const start = s.start + (t.delay || 0);
          const boxIdx = claimBox(t.name);
          const delay = boxIdx >= 0 ? boxes[boxIdx].delay : (t.delay || 0);
          const maxDelay = Math.max(0, (MW.stmtOfLine(s.line)?.frames ?? s.frames ?? 1) - 1);
          const drag = boxIdx >= 0 ? ` data-sfx="${boxIdx}" data-sfx-name="${esc(boxes[boxIdx].nameRaw)}" data-sfx-base="${s.start}" data-sfx-delay="${delay}" data-sfx-max="${maxDelay}"` : '';
          // 星标配音用标注的秒数；普通音效用音频文件的实际长度
          const seconds = t.seconds || soundSeconds(t.name);
          out.push(`<div class="clip sfx" data-line="${s.line}"${drag} style="left:${frameToX(start)}px;width:${Math.max(6, zoom * (seconds || .28))}px" title="音效 ${esc(t.name)} · ${esc(fmtTime(start, fps))}${esc(soundLength(seconds))} · 可左右拖动调整时间"><span class="cl-label">${esc(t.name)}</span></div>`);
        }
        if (!Array.isArray(s.audio) && !tracks.length && (s.scene?.sfx || []).length) {
          for (const rawName of s.scene.sfx) {
            const name = String(rawName).split('/').pop();
            const key = `${s.line}:${rawName}:0`;
            if (seen.has(key)) continue;
            seen.add(key);
            const boxIdx = claimBox(rawName);
            const drag = boxIdx >= 0 ? ` data-sfx="${boxIdx}" data-sfx-name="${esc(boxes[boxIdx].nameRaw)}" data-sfx-base="${s.start}" data-sfx-delay="0" data-sfx-max="${Math.max(0, (MW.stmtOfLine(s.line)?.frames ?? s.frames ?? 1) - 1)}"` : '';
            const seconds = soundSeconds(name);
            out.push(`<div class="clip sfx" data-line="${s.line}"${drag} style="left:${frameToX(s.start)}px;width:${Math.max(6, zoom * (seconds || .28))}px" title="音效 ${esc(name)} · ${esc(fmtTime(s.start, fps))}${esc(soundLength(seconds))} · 可左右拖动调整时间"><span class="cl-label">${esc(name)}</span></div>`);
          }
        }
      }
      return out.join('');
    }
    if (lane === 'adjust') {
      // 调整图层：把 scene.grade / lens / vignette / dim / flash / fx_params 等连续状态合成片段
      const zh = { cold: '冷调', warm: '暖调', noir: '黑白', sepia: '泛黄', bleach: '褪色' };
      const lensZh = { film: '老电影', ca: '色差', bloom: '泛光', blur: '模糊', mono: '单色', invert: '反色', pixel: '像素化', bars: '黑边', speed: '速度线', godray: '光束', bgblur: '背景虚化', scan: '扫描线', mask: '聚光' };
      const lenses=Object.entries(lensZh);
      const sortedParams = (obj) => {
        if (!obj || typeof obj !== 'object') return null;
        const keys = Object.keys(obj).sort();
        if (!keys.length) return null;
        const out = {};
        for (const k of keys) out[k] = obj[k];
        return out;
      };
      const stateOf = (seg) => {
        const sc = seg.scene || {}, lens = sc.lens || {}, weather = sc.weather || {};
        const labels = [];
        const grade = String(sc.grade || 'none');
        if (grade && grade !== 'none') labels.push('调色·' + (zh[grade] || grade));
        if ((sc.vignette || 0) > 0.001) labels.push('暗角');
        if ((sc.dim || 0) > 0.001) labels.push('压暗');
        if ((sc.flash || 0) > 0.001) labels.push('闪白');
        if ((sc.glitch || 0) > 0.001) labels.push('故障');
        if ((sc.shake || 0) > 0.001) labels.push('震屏');
        const lensState = [];
        for (const [k, name] of lenses) {
          const v = Number(lens[k]) || 0;
          if (v > 0.001) { labels.push(name); lensState.push([k, v]); }
        }
        const weatherState = [];
        for (const [k, name] of [['rain', '雨'], ['snow', '雪'], ['fog', '雾'], ['dust', '浮尘']]) {
          const v = Number(weather[k]) || 0;
          if (v > 0.001) { labels.push(name); weatherState.push([k, v]); }
        }
        const fxParams = sortedParams(sc.fxParams);
        const lensParams = sortedParams(sc.lensParams);
        if (!labels.length && (fxParams || lensParams)) labels.push('画面调整');
        if(!labels.length)return null;
        const state = JSON.stringify([grade, +(sc.vignette || 0), +(sc.dim || 0), +(sc.flash || 0), +(sc.glitch || 0), +(sc.shake || 0), lensState, weatherState, fxParams, lensParams]);
        return { key: state, label: labels.join(' · ') };
      };
      const runs = [];
      for (const seg of segs) {
        if (!seg.frames) continue;
        const st = stateOf(seg);
        if (!st) continue;
        const last = runs.at(-1);
        if (last && last.key === st.key && last.end === seg.start) { last.end = seg.end; last.frames += seg.frames; }
        else runs.push({ ...seg, key: st.key, label: st.label });
      }
      adjustEmpty=runs.length===0;
      return runs.map((r) => clipHTML(r, { cls: 'fx', trim: false })).join('');
    }
    if (lane === 'fx') {
      return segs.filter((s) => s.kind === 'extension' && ['fx', 'camera', 'weather'].includes((s.raw.match(/^<(\w+)>/) || [])[1])).map((s) => clipHTML(s, { cls: 'fx', trim: false })).join('');
    }
    if (lane === 'title') return segs.filter((s) => s.scene.title).map((s) => clipHTML(s, { cls: 'title', trim: false })).join('');
    return '';
  }

  function markSelected() {
    const line = MW.S.selection.line;
    MW.$$('.clip', lanesEl).forEach((el) => el.classList.toggle('selected', Number(el.dataset.line) === line));
    const activeLanes = new Set();
    if (selectedClip && selectedClip.lane) activeLanes.add(selectedClip.lane);
    if (line > 0 && lanesEl) {
      lanesEl.querySelectorAll('.clip.selected').forEach((el) => {
        const lid = el.closest('.tl-lane')?.dataset.lane;
        if (lid) activeLanes.add(lid);
      });
    }
    if (lanesEl) lanesEl.querySelectorAll('.tl-lane').forEach((ln) => ln.classList.toggle('is-active-lane', activeLanes.has(ln.dataset.lane || '')));
    if (gutterEl) gutterEl.querySelectorAll('.lane-label').forEach((lb) => {
      const id = lb.dataset.laneId || (lb.dataset.group === 'root' ? 'main' : '');
      lb.classList.toggle('is-active-lane', !!id && activeLanes.has(id));
    });
  }

  /* ---------------- 任务 4：下方轨道提示 / 快速定位 / 片段快捷编辑（已抽离至 features/timeline/） ---------------- */
  function countItemsForLane(laneId) {
    const tl = MW.S.tl;
    if (!tl) return 0;
    if (laneId === 'main') return (tl.stmts || []).filter((s) => s.track === 0 && s.frames > 0).length;
    if (laneId.startsWith('trk:')) {
      const t = Number(laneId.slice(4));
      const st = TrackState.get(t);
      if (st.custom) return (tl.cues || []).filter((c) => (c.track || 0) === t && ['image', 'audio', 'video'].includes(c.kind)).length;
      return (tl.stmts || []).filter((s) => s.track === t && s.frames > 0).length;
    }
    if (laneId === 'event') return (tl.cues || []).filter((c) => c.kind !== 'video' && !c.id.startsWith('global.')).length;
    if (laneId === 'video') return (tl.cues || []).filter((c) => c.kind === 'video' && !c.id.startsWith('global.')).length;
    if (laneId === 'music') return (tl.segments || []).filter((s) => s.scene?.music).length;
    if (laneId === 'sfx') return (tl.segments || []).filter((s) => (s.audio || []).length > 0).length;
    if (laneId === 'bg') return (tl.segments || []).filter((s) => s.scene?.background).length;
    if (laneId === 'voice') return (tl.segments || []).filter((s) => { const si = soundInfo(s); return si.recorded || si.pending; }).length;
    if (laneId === 'cast') return (tl.segments || []).filter((s) => (s.scene?.sprites || []).some((sp) => (sp.alpha ?? 100) > 0)).length;
    if (laneId.startsWith('layer:')) {
      const key = laneId.slice(6);
      let n = 0;
      for (const seg of tl.segments || []) if (seg.frames && layerContent(seg.scene, key)) n++;
      return n;
    }
    return 0;
  }

  const quickJumpCtrl = MW.Features?.Timeline?.createQuickJump
    ? MW.Features.Timeline.createQuickJump({
        $: MW.$, esc, clamp,
        getScrollEl: () => scrollEl,
        getLanesEl: () => lanesEl,
        getGutterEl: () => gutterEl,
        buildHierarchy, nodeExpanded, expandedNodes,
        readLayerMode, writeLayerMode, isAuxLayerKey,
        TrackState, countItemsForLane, render,
        onAddCustomTrack: () => MW.Timeline.addCustomTrack?.(),
      })
    : { updateFoldHint() {}, open() { return false; }, close() {}, jumpToLane() { return false; }, flashLane() {}, dispose() {} };

  const clipEditorCtrl = MW.Features?.Timeline?.createClipEditor
    ? MW.Features.Timeline.createClipEditor({
        $: MW.$, esc, clamp, fmtTime, lineLabel,
        TRACK_LIMIT, TrackState,
        findSelectedClipEl, trimLine, moveLineStart, setLineTrack,
        onDeleteClip: (line) => { selectedClip = null; MW.deleteLine(line); },
      })
    : { open() { return false; }, close() {}, dispose() {} };

  const updateFoldHint = () => quickJumpCtrl.updateFoldHint();
  const openQuickJump = (query = '') => quickJumpCtrl.open(query);
  const quickJump = (target) => (typeof target === 'string' && target.trim() ? quickJumpCtrl.jumpToLane(target) : quickJumpCtrl.open(''));
  const openClipEditor = (lineNo, anchorEl = null) => clipEditorCtrl.open(lineNo, anchorEl);
  const toolRailCtrl = MW.Features?.Timeline?.createToolRail
    ? MW.Features.Timeline.createToolRail({
        $: MW.$, esc, icon,
        onSplitPlayhead: () => addEditAtPlayhead(false),
        onSplitAll: () => addEditAtPlayhead(true),
        onToggleSnap: () => { const btn = MW.$('#snapBtn'); if (btn) btn.click(); toolRailCtrl.sync(); },
        isSnapOn: () => !!MW.S.ui?.snap,
        onAddMarker: () => addMarkerAt(MW.S.time),
        onQuickJump: () => openQuickJump(),
        onFit: () => fit(),
        onFocusSeg: () => MW.$('#tlFocus')?.click(),
        onAddVideo: () => openAddVideo(),
        onAddTrack: () => MW.Timeline.addCustomTrack?.(),
        onOpenSequence: () => MW.$('#tlSequence')?.click(),
        onDuplicate: () => {
          const ln = Number(selectedClip?.line || MW.S.selection?.line || 0);
          if (ln > 0) MW.duplicateLine?.(ln);
          else MW.toast?.('请先选中一个片段', 'warn');
        },
        onDelete: () => deleteSelectedClip(),
        onPerfEdit: () => {
          const ln = Number(selectedClip?.line || MW.S.selection?.line || 0);
          if (ln > 0 && MW.Perf?.editLine) MW.Perf.editLine(ln);
          else MW.toast?.('请先选中一个片段', 'warn');
        },
        onUndo: () => MW.undo?.(),
        onRedo: () => MW.redo?.(),
        onTogglePlay: () => (MW.S.playing ? MW.pause?.() : MW.play?.()),
        isPlaying: () => !!MW.S.playing,
        onExport: () => MW.Dialogs?.openExport?.('video'),
      })
    : { init() {}, sync() {}, getTool: () => 'select', setTool() {}, openCustomizeMenu() {}, tools: () => [], dispose() {} };
  function findSelectedClipEl() {
    if (!selectedClip || !lanesEl) return null;
    const line = Number(selectedClip.line), lane = selectedClip.lane || '';
    const clips = [...lanesEl.querySelectorAll('.clip[data-line]')].filter(el => Number(el.dataset.line) === line && !el.hidden && !el.closest('.tl-lane[hidden]'));
    if (!clips.length) return null;
    if (selectedClip.cue != null) {
      const cue = clips.find(el => el.dataset.cue === String(selectedClip.cue));
      if (cue) return cue;
    }
    if (lane) {
      const same = clips.find(el => (el.closest('.tl-lane')?.dataset.lane || '') === lane);
      if (same) return same;
    }
    return clips.find(el => (el.closest('.tl-lane')?.dataset.lane || '') === 'main') || clips[0];
  }
  function markCutSelection() {
    if (!lanesEl) return;
    const target = findSelectedClipEl();
    lanesEl.querySelectorAll('.clip.tl-cut-sel').forEach(el => { if (el !== target) el.classList.remove('tl-cut-sel'); });
    if (target) target.classList.add('tl-cut-sel');
  }
  /** 选中项定位：已经露出一部分就不动视口；完全在视窗外才滚到稳定位置。 */
  function scrollToSelection() {
    if (!scrollEl) return;
    const line = MW.S.selection.line;
    if (!line) return;
    let el = findSelectedClipEl();
    if (!el) {
      const clips = [...lanesEl.querySelectorAll('.clip[data-line]')].filter(c => Number(c.dataset.line) === line && !c.hidden && !c.hasAttribute('data-sequence'));
      el = clips.find(c => (c.closest('.tl-lane')?.dataset.lane || '') === 'main') || clips[0];
    }
    if (!el) return scrollToTime(true);
    const left = parseFloat(el.style.left) || 0, width = parseFloat(el.style.width) || 0, right = left + width;
    const view = scrollEl.clientWidth; if (!view) return;
    const min = scrollEl.scrollLeft, max = min + view;
    if (right > min + 2 && left < max - 2) return;
    const margin = Math.min(80, view * .08);
    let target = width <= view - 2 * margin ? left - Math.max(margin, (view - width) * .35) : left - margin;
    target = clamp(target, 0, Math.max(0, contentWidth() - view));
    if (Math.abs(target - scrollEl.scrollLeft) > 1) scrollEl.scrollLeft = target;
  }
  function selectedTimeSpan() {
    if (!selectedClip) return null;
    const line = Number(selectedClip.line), tl = MW.S.tl;
    if (!line || !tl || line < 1 || line > MW.lines().length) return null;
    if (selectedClip.cue != null) {
      const c = (tl.cues || [])[Number(selectedClip.cue)];
      if (c && c.line === line) return { line, start: c.start, end: c.start + Math.max(1, c.frames || 1), kind: 'cue', cue: c };
    }
    const raw = MW.getLine(line);
    if (isVideoLine(raw)) {
      const c = (tl.cues || []).find(x => x.kind === 'video' && x.line === line);
      if (c) return { line, start: c.start, end: c.start + Math.max(1, c.frames || 1), kind: 'video', cue: c };
    }
    const st = MW.stmtOfLine(line);
    if (st && st.frames > 1) return { line, start: st.start, end: st.start + st.frames, kind: 'stmt', stmt: st };
    const el = findSelectedClipEl();
    if (el) {
      const left = parseFloat(el.style.left) || 0, width = parseFloat(el.style.width) || 0;
      if (width > 0) {
        const start = xToFrame(left); const end = Math.max(start + 1, xToFrame(left + width));
        return { line, start, end, kind: 'dom' };
      }
    }
    return null;
  }
  function replaceVideoInParam(raw, seconds){
    const a=showAction(raw); if(!a) return raw;
    const S=MW.ShowSyntax, out=[];
    for(const tok of showTokens(a)){ const eq=S?.splitEq(tok); if(eq && eq[0].trim()==='in') continue; out.push(tok); }
    out.push('in='+String(Math.round(seconds*1000)/1000));
    return a.prefix+out.join(',');
  }
  function replaceVideoSrc(raw, src){
    const a=showAction(raw); if(!a) return raw;
    const S=MW.ShowSyntax, val=S?.quoteVal(src)??src, out=[]; let hit=false;
    for(const tok of showTokens(a)){
      const eq=S?.splitEq(tok);
      if(eq && eq[0].trim()==='src'){ out.push('src='+val); hit=true; } else out.push(tok);
    }
    if(!hit) out.push('src='+val);
    return a.prefix+out.join(',');
  }
  function rawMatchesPick(raw, pick) {
    raw = String(raw || '').trim();
    if (pick.kind === 'bg') return /^<background>(?:<[^>]+>)?\s*:/i.test(raw);
    if (pick.kind === 'bgm') return /^<BGM>\s*:/i.test(raw);
    if (pick.kind === 'bubble') return /^<bubble>(?:<[^>]+>)?\s*:/i.test(raw);
    if (pick.kind === 'cast') return !!pick.animation && /^<animation>(?:<[^>]+>)?\s*:/i.test(raw);
    if (pick.kind === 'video') return !!pick.path && isVideoLine(raw);
    return false;
  }
  function previousLineMatching(line, re) {
    const rows = MW.lines();
    for (let n = Math.min(line, rows.length); n >= 1; n--) {
      const raw = (rows[n - 1] || '').trim();
      if (re.test(raw)) return n;
    }
    return 0;
  }
  /** 时间轴上的合成片段（背景/音乐/常驻气泡/常驻立绘轨）的 data-line 可能指向画面段而不是放置行，替换时回退找对应源行。 */
  function resolveLibraryTargetLine(line, pick, lane) {
    if (!pick || !line) return 0;
    const raw = (MW.getLine(line) || '').trim();
    if (rawMatchesPick(raw, pick)) return line;
    if (pick.kind === 'bg' && lane === 'bg') return previousLineMatching(line, /^<background>(?:<[^>]+>)?\s*:/i);
    if (pick.kind === 'bgm' && (lane === 'music' || lane === 'audio')) return previousLineMatching(line, /^<BGM>\s*:/i);
    if (pick.kind === 'bubble' && (lane === 'location' || /^layer:BbS/i.test(lane || ''))) return previousLineMatching(line, /^<bubble>(?:<[^>]+>)?\s*:/i);
    if (pick.kind === 'cast' && (lane === 'cast' || /^layer:AmS/i.test(lane || ''))) return previousLineMatching(line, /^<animation>(?:<[^>]+>)?\s*:/i);
    return 0;
  }
  function canReplaceTimelineClip(line, pick, lane) {
    return !!resolveLibraryTargetLine(line, pick, lane);
  }
  function replaceTimelineClipFromLibrary(line, pick, lane) {
    pick = pick || (MW.libPick && MW.libPick());
    const target = resolveLibraryTargetLine(line, pick, lane || (selectedClip && selectedClip.lane) || '');
    if (!target) return false;
    const raw = MW.getLine(target) || '';
    const colon = raw.indexOf(':');
    let next = raw;
    if (pick.kind === 'bg') {
      next = raw.slice(0, colon + 1) + pick.name;
    } else if (pick.kind === 'bgm') {
      next = `<BGM>:${pick.name}`;
    } else if (pick.kind === 'bubble') {
      const paren = raw.indexOf('(', colon + 1);
      next = raw.slice(0, colon + 1) + pick.name + (paren >= 0 ? raw.slice(paren) : '');
    } else if (pick.kind === 'cast') {
      next = raw.slice(0, colon + 1) + pick.animation;
    } else if (pick.kind === 'video') {
      next = replaceVideoSrc(raw, pick.path);
    }
    if (next === raw) return false;
    MW.replaceLine(target, next, '从素材箱中替换');
    MW.toast(`已用「${pick.name || pick.path || '素材'}」替换时间轴片段`, 'ok');
    return true;
  }
  MW.canReplaceTimelineClip = canReplaceTimelineClip;
  MW.replaceTimelineClipFromLibrary = replaceTimelineClipFromLibrary;
  function lineTimeSpan(line) {
    const tl = MW.S.tl;
    if (!tl || !line) return null;
    const raw = MW.getLine(line) || '';
    if (isVideoLine(raw)) {
      const cue = (tl.cues || []).find(x => x.kind === 'video' && x.line === line);
      if (cue) return { line, start: cue.start, end: cue.start + Math.max(1, cue.frames || 1), kind: 'video', cue };
    }
    const st = MW.stmtOfLine(line);
    if (st && st.frames > 0) return { line, start: st.start, end: st.start + st.frames, kind: 'stmt', stmt: st };
    const cue = (tl.cues || []).find(x => x.line === line && x.frames > 0);
    if (cue) return { line, start: cue.start, end: cue.start + Math.max(1, cue.frames || 1), kind: 'cue', cue };
    return null;
  }
  /** 找播放头正在穿过、且可裁切的片段行（主轴台词/等待/演出 + 视频/图层轨道片段）。 */
  function splittableLinesAt(cut) {
    const tl = MW.S.tl;
    const out = [], seen = new Set();
    if (!tl) return out;
    const add = (n) => { n = Number(n); if (n > 0 && !seen.has(n)) { seen.add(n); out.push(n); } };
    for (const c of tl.cues || []) {
      if (c.kind !== 'video' || !(cut > c.start && cut < c.start + Math.max(1, c.frames || 1))) continue;
      add(c.line);
    }
    for (const st of tl.stmts || []) {
      if (!st || !(st.frames > 0) || !(cut > st.start && cut < st.start + st.frames)) continue;
      const line = Number(st.line);
      if (!line || seen.has(line)) continue;
      const raw = (MW.getLine(line) || '').trim();
      if (!raw || raw.startsWith('#')) continue;
      add(line);
    }
    return out.sort((a, b) => a - b);
  }
  function splitSpecForLine(line, cut) {
    const raw = MW.getLine(line) || '';
    const text = raw.trim();
    if (!text || text.startsWith('#')) return null;
    const st = MW.stmtOfLine(line);
    if (st && TrackState.isLocked(st.track)) return { locked: true, line };
    const span = lineTimeSpan(line);
    if (!span || cut <= span.start || cut >= span.end) return null;
    const p = MW.parseLine(raw);
    if (p.type !== 'dialog' && !isVideoLine(raw) && !(st && st.frames > 0)) return null;
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const a = cut - span.start, b = span.end - cut, total = Math.max(1, a + b);
    let raw1 = raw, raw2 = raw;
    if (p.type === 'dialog') {
      const d = MW.dialogParts(raw);
      if (d) {
        const chars = Array.from(d.text);
        if (chars.length >= 2) {
          let idx = clamp(Math.round(chars.length * a / total), 1, chars.length - 1);
          for (let guard = 0; guard < chars.length; guard++) {
            const before = chars.slice(0, idx).join('');
            const open = Math.max(before.lastIndexOf('['), before.lastIndexOf('{'), before.lastIndexOf('<'));
            const close = Math.max(before.lastIndexOf(']'), before.lastIndexOf('}'), before.lastIndexOf('>'));
            if (open > close && idx < chars.length - 1) { idx++; continue; }
            break;
          }
          const part1 = chars.slice(0, idx).join(''), part2 = chars.slice(idx).join('');
          if (part1 && part2) { raw1 = d.prefix + part1 + d.suffix; raw2 = d.prefix + part2; }
        }
      }
    } else if (isVideoLine(raw)) {
      const cue = span.cue || (MW.S.tl.cues || []).find(x => x.kind === 'video' && x.line === line);
      const rate = clamp(Number(cue && cue.params && cue.params.rate) || 1, .25, 4);
      const curIn = Number(cue && cue.params && cue.params.in) || 0;
      raw2 = replaceVideoInParam(raw, curIn + (a / fps) * rate);
    }
    const ov0 = MW.clone ? MW.clone(MW.getOv(line)) : JSON.parse(JSON.stringify(MW.getOv(line) || {}));
    const ov1 = { ...ov0, duration: a };
    const ov2 = { ...ov0, duration: b };
    delete ov2.id;
    if (ov2.fade) { ov2.fade = { ...ov2.fade }; delete ov2.fade.id; }
    // 背景视频/画中画/固定时间演出不推进主线：第二段前补 <at> 让它从裁切点开始；
    // 主轴上真正的推进句（台词/等待等）直接按顺序接上，时长由覆盖层各管一段。
    const nonAdvancing = !!(st && st.advances === false);
    let atLine = '', insertCount = 1;
    if (nonAdvancing) {
      const block = st.block == null ? null : ((MW.S.tl && MW.S.tl.blocks) || [])[st.block];
      const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
      let anchorStart = block ? block.start : 0;
      if (!block) {
        for (let n = line - 1; n >= 1; n--) {
          const s = stmts[n - 1];
          if (s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
        }
      }
      const offset = Math.max(0, cut - anchorStart);
      atLine = '<at>:time=(' + offset + ',' + offset + ')';
      insertCount = 2;
    }
    return { line, raw1, raw2, atLine, insertCount, ov1, ov2, span };
  }
  async function applySplitSpecs(specs, cut) {
    const changes = specs.filter((s) => s && s.raw2).sort((x, y) => x.line - y.line);
    if (!changes.length) return 0;
    const shiftBefore = (n) => changes.reduce((sum, c) => sum + (c.line < n ? c.insertCount : 0), 0);
    for (const c of changes) {
      c.finalFirst = c.line + shiftBefore(c.line);
      c.finalSecond = c.finalFirst + (c.atLine ? 2 : 1);
    }
    const selLine = selectedClip ? Number(selectedClip.line) : 0;
    const selectChange = changes.find((c) => c.line === selLine) || changes[0];
    const oldLane = (selectedClip && Number(selectedClip.line) === selectChange.line ? selectedClip.lane : '') || '';
    // 多轨同时裁切时从后往前插，避免前面的插入移动后面的行号；覆盖层行号用 relocate 统一迁移。
    await MW.mutateScript((arr) => {
      for (let i = changes.length - 1; i >= 0; i--) {
        const c = changes[i];
        arr[c.line - 1] = c.raw1;
        if (c.atLine) arr.splice(c.line, 0, c.atLine, c.raw2);
        else arr.splice(c.line, 0, c.raw2);
      }
    }, '裁切片段', {
      select: selectChange.finalFirst,
      relocate: (n) => n + shiftBefore(n),
      afterApply: () => {
        const doc = MW.S.doc; if (!doc) return;
        const ovs = (doc.overrides = doc.overrides || { lines: {} });
        ovs.lines = ovs.lines || {};
        for (const c of changes) {
          ovs.lines[String(c.finalFirst)] = c.ov1;
          ovs.lines[String(c.finalSecond)] = c.ov2;
        }
        MW.S.ui.dirty = true;
        MW.emit('overrides', {});
      },
    });
    selectedClip = { line: selectChange.finalFirst, lane: oldLane, cue: null };
    timelineActive = true;
    MW.selectLine(selectChange.finalFirst, { seek: false });
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    MW.toast(changes.length === 1 ? `已在 ${(cut / fps).toFixed(2)} 秒处裁切片段` : `已在 ${(cut / fps).toFixed(2)} 秒处裁切 ${changes.length} 个片段`, 'ok');
    return changes.length;
  }
  async function splitSelectedClip() {
    if (!selectedClip) return MW.toast('请先在时间轴选中一个片段', 'warn');
    const line = Number(selectedClip.line), span = selectedTimeSpan();
    if (!span) return MW.toast('当前片段没有可裁切的时长', 'warn');
    const cut = Math.round(MW.S.time);
    if (cut <= span.start || cut >= span.end) return MW.toast('请先把播放头放到选中片段中间', 'warn');
    const spec = splitSpecForLine(line, cut);
    if (!spec) return MW.toast('该片段没有可裁切的时长', 'warn');
    if (spec.locked) return MW.toast('轨道已锁定，无法裁切', 'warn');
    await applySplitSpecs([spec], cut);
  }
  /** PR 的「添加编辑点」：选中片段在播放头下就切它，否则切播放头穿过的所有片段；forceAll 强制多轨全切。 */
  async function addEditAtPlayhead(forceAll = false) {
    if (!MW.S.tl) return MW.toast('时间轴还没准备好', 'warn');
    if (MW.S.playing) MW.pause();
    const cut = Math.round(MW.S.time);
    const candidates = splittableLinesAt(cut);
    if (!candidates.length) return MW.toast('播放头没有落在可裁切的片段中间', 'warn');
    let linesToSplit = candidates;
    if (!forceAll) {
      const sel = selectedClip ? Number(selectedClip.line) : 0;
      if (sel && candidates.includes(sel)) linesToSplit = [sel];
    }
    const specs = []; let locked = false;
    for (const line of linesToSplit) {
      const spec = splitSpecForLine(line, cut);
      if (!spec) continue;
      if (spec.locked) { locked = true; continue; }
      specs.push(spec);
    }
    if (!specs.length) return MW.toast(locked ? '轨道已锁定，无法裁切' : '播放头没有落在可裁切的片段中间', 'warn');
    await applySplitSpecs(specs, cut);
  }
  function deleteSelectedClip() {
    if (!selectedClip) return MW.toast('请先在时间轴选中一个片段', 'warn');
    const line = Number(selectedClip.line);
    if (!line || line < 1 || line > MW.lines().length) return MW.toast('这个片段没有可删除的剧本行', 'warn');
    const st = MW.stmtOfLine(line);
    if (st && TrackState.isLocked(st.track)) return MW.toast('轨道已锁定，无法删除片段', 'warn');
    const raw = MW.getLine(line).trim();
    if (!raw || raw.startsWith('#')) return MW.toast('请先选中一个可删除的片段', 'warn');
    selectedClip = null;
    timelineActive = false;
    MW.deleteLine(line);
    MW.toast('已删除选中片段 · Ctrl+Z 可撤销', 'ok');
  }

  function tick() {
    if (!playheadEl) return;
    const S=MW.S,fps=S.tl?.fps||30,total=totalFrames();
    // 先读滚动窗口，再写播放头，避免写完样式立即要求浏览器重新排版。
    if(S.playing&&!manualPan&&S.mode==='pro')scrollToTime(false);
    const x=frameToX(S.time)+'px';if(playheadEl.style.left!==x)playheadEl.style.left=x;
    const label=(id,value)=>{const el=MW.$(id);if(el&&el.textContent!==value)el.textContent=value;};
    label('#timeCur',fmtTime(S.time,fps));label('#timeTotal',fmtTime(total,fps));label('#frameTag','帧 '+Math.round(S.time));
    const overview=MW.$('#tlOverview'),max=String(Math.max(1,total-1));
    if(overview.max!==max)overview.max=max;overview.value=S.time;
  }

  function scrollToTime(center) {
    if (!scrollEl) return;
    const x = frameToX(MW.S.time);
    const viewW = scrollEl.clientWidth;
    if (!viewW) return;
    if (center) {
      if (x < scrollEl.scrollLeft + 40 || x > scrollEl.scrollLeft + viewW - 40) scrollEl.scrollLeft = Math.max(0, x - viewW * .35);
    } else {
      if (x > scrollEl.scrollLeft + viewW - 80) scrollEl.scrollLeft = x - viewW * .2;
      if (x < scrollEl.scrollLeft) scrollEl.scrollLeft = Math.max(0, x - 40);
    }
  }

  /* ---------------- 交互 ---------------- */
  function locate(frame){
    MW.pause();MW.seekFrame(clamp(Math.round(frame),0,Math.max(0,totalFrames()-1)));
    scrollEl.scrollLeft=Math.max(0,frameToX(MW.S.time)-scrollEl.clientWidth*.38);refreshTicks?.();refreshWindow();
  }
  function jump(q,reverse=false){
    const tl=MW.S.tl;if(!tl||!q)return;
    if(/^#\d+$/.test(q)){
      const n=+q.slice(1),st=MW.stmtOfLine(n);if(!st)return MW.toast('行号超出剧本','warn');
      locate(st.start);MW.selectLine(n,{seek:false});return;
    }
    if(/^\d+f$/i.test(q))return locate(+q.slice(0,-1));
    if(/^\d+(?::\d{1,2}){0,3}(?:\.\d+)?$/.test(q)){
      const a=q.split(':').map(Number),frames=a.length===4?a.pop():0;
      if(frames>=tl.fps||a.slice(1).some(v=>v>=60))return MW.toast('请检查分、秒和帧号','warn');
      return locate(a.reduce((n,x)=>60*n+x,0)*tl.fps+frames);
    }
    const term=q.toLowerCase(),matches=[],seen=new Set();
    for(const c of tl.cues)if(c.id?.startsWith('global.')&&(c.params.text||c.params.src||'').toLowerCase().includes(term))matches.push(c);
    for(const c of tl.sequences||[])for(const [name,,t] of c.markers)if(name.toLowerCase().includes(term))matches.push({start:c.start+t,line:c.firstLine});
    for(const m of markersOf()){
      const f=clamp(m.frame,0,maxMarkerFrame());
      if(m.name.toLowerCase().includes(term)||fmtTime(f,tl.fps).toLowerCase().includes(term)){
        const seg=MW.segAt?MW.segAt(f):null;
        matches.push({start:f,line:seg?seg.line:0,marker:m});
      }
    }
    for(const s of tl.segments){
      if(!s.frames||seen.has(s.line))continue;
      seen.add(s.line);
      const names=s.dialogue?.speakers?.map(p=>p.name).join(' ');
      const place=s.scene.bubbles.filter(b=>b.persistent).map(b=>b.text).join(' ');
      const label=[s.label,s.dialogue?.text,names,place,replayLabel(s.scene),soundInfo(s).pending?'待配音':''].join(' ');
      if(label.toLowerCase().includes(term))matches.push(s);
    }
    matches.sort((a,b)=>a.start-b.start);
    const hit=reverse?(matches.findLast(s=>s.start<MW.S.time)||matches.at(-1)):(matches.find(s=>s.start>MW.S.time)||matches[0]);
    if(!hit)return MW.toast('没有找到这段文字','warn');
    locate(hit.start);
    if(hit.line)MW.selectLine(hit.line,{seek:false});
    if(hit.marker)return MW.toast(`已跳到标记「${hit.marker.name}」· ${fmtTime(hit.start,tl.fps)}`,'ok',1400);
    MW.toast(`第 ${matches.indexOf(hit)+1} / ${matches.length} 处 · 行 ${hit.line}`,'ok',1200);
  }
  /* ---------------- 素材箱拖入时间轴 ---------------- */
  function clearDropHint() {
    if (dropHintEl) dropHintEl.hidden = true;
    if (lanesEl) lanesEl.querySelectorAll('.tl-lane.tl-drop-target').forEach((el) => el.classList.remove('tl-drop-target'));
  }
  function showDropHint(frame, laneId) {
    if (!dropHintEl || !contentEl) return;
    dropHintEl.hidden = false;
    dropHintEl.style.left = frameToX(Math.max(0, frame)) + 'px';
    if (!lanesEl) return;
    lanesEl.querySelectorAll('.tl-lane.tl-drop-target').forEach((el) => el.classList.remove('tl-drop-target'));
    const lane = laneId ? [...lanesEl.querySelectorAll('.tl-lane[data-lane]')].find((el) => el.dataset.lane === laneId) : null;
    if (lane) lane.classList.add('tl-drop-target');
  }
  function inferDropGroup(kind) {
    if (kind === 'bg') return 'normal-sprite';
    if (kind === 'cast') return 'persistent-sprite';
    if (kind === 'bubble') return 'bubble';
    if (kind === 'bgm') return 'music';
    if (kind === 'sfx') return 'sfx';
    if (kind === 'video') return 'special';
    return 'normal-sprite';
  }
  function insertionPoint(frame) {
    const lines = MW.lines();
    const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
    let beforeLine = lines.length + 1;
    for (const st of stmts) {
      if (st.frames > 0 && st.start >= frame && st.line >= 1 && st.line <= lines.length) { beforeLine = st.line; break; }
    }
    if (beforeLine > lines.length) {
      let end = lines.length;
      while (end > 0 && /^\s*(?:#.*)?$/.test(lines[end - 1] || '')) end--;
      beforeLine = end + 1;
    }
    while (beforeLine > 1 && /^\s*<at>:/i.test(lines[beforeLine - 2] || '')) beforeLine--;
    return { beforeLine, idx: beforeLine - 1, lines, stmts };
  }
  function startOffsetAt(beforeLine, frame, stmts) {
    const list = stmts || (MW.S.tl && MW.S.tl.stmts) || [];
    const target = list.find((st) => st.line >= beforeLine);
    const block = target && target.block != null ? (MW.S.tl.blocks || [])[target.block] : null;
    let anchorStart = block ? block.start : 0;
    if (!block) {
      for (let n = beforeLine - 1; n >= 1; n--) {
        const st = list[n - 1];
        if (st && st.block == null && st.advances && st.frames > 0) { anchorStart = st.start; break; }
      }
    }
    const want = Math.max(anchorStart, Math.round(frame));
    return { anchorStart, offset: Math.max(0, want - anchorStart), want };
  }
  async function insertDroppedScript(linesToInsert, beforeLine, opts = {}) {
    const added = linesToInsert.length;
    const targetLine = beforeLine + (opts.contentOffset != null ? opts.contentOffset : added - 1);
    await MW.mutateScript((arr) => { arr.splice(beforeLine - 1, 0, ...linesToInsert); }, opts.label || '拖入素材', {
      select: targetLine,
      relocate: (n) => (n >= beforeLine ? n + added : n),
      afterApply: () => {
        const doc = MW.S.doc; if (!doc) return;
        const ovs = (doc.overrides = doc.overrides || { lines: {} });
        ovs.lines = ovs.lines || {};
        const prev = ovs.lines[String(targetLine)] || {};
        if (opts.duration) ovs.lines[String(targetLine)] = { ...prev, duration: opts.duration };
        MW.S.ui.dirty = true;
        if (opts.duration) MW.emit('overrides', { line: targetLine });
        if (opts.expand) { expandedNodes.set('root', true); expandedNodes.set(opts.expand, true); }
      },
    });
    MW.selectLine(targetLine, { seek: false });
    render();
    return targetLine;
  }
  /** 视频素材保存的超级键参数 → 剧本视频行参数（含边缘收缩/羽化）；未启用返回空对象。 */
  function videoKeyScriptParams(sk) {
    if (!sk || !sk.key || sk.key === 'none') return {};
    return {
      key: sk.key,
      keycolor: sk.keycolor || '#00b140',
      tolerance: String(sk.tolerance ?? 35),
      softness: String(sk.softness ?? 12),
      spill: String(sk.spill ?? 40),
      edge: String(sk.edge ?? 0),
      feather: String(sk.feather ?? 0),
    };
  }
  /** 从视频素材的保存设置里取静音/循环（找不到就按默认：换行循环=从头循环，静音）。 */
  function videoAssetPrefs(path, name) {
    let list = (MW.VideoLibrary?.videos?.() || []);
    const hit = list.find(v => v.path === path) || list.find(v => v.name === String(name || '').split(/[\/]/).pop());
    const sk = hit?.superkey || {};
    const loop = sk.loop === 'pingpong' || sk.loop === '2' ? '2' : sk.loop === 'none' || sk.loop === '0' ? '0' : (hit && hit.loop === 'none' ? '0' : '1');
    const mute = !!(hit && (hit.mute || sk.mute));
    return { mute, loop, volume: mute ? '0' : '0', keyParams: videoKeyScriptParams(sk) };
  }
  async function videoAssetPrefsAsync(path, name) {
    let list = (MW.VideoLibrary?.videos?.() || []);
    let hit = list.find(v => v.path === path) || list.find(v => v.name === String(name || '').split(/[\/]/).pop());
    if (!hit) {
      try { const r = await MW.api.perfVideos(); list = r.videos || []; hit = list.find(v => v.path === path) || list.find(v => v.name === String(name || '').split(/[\/]/).pop()); } catch (_) {}
    }
    const sk = hit?.superkey || {};
    const loopRaw = sk.loop !== undefined ? sk.loop : hit?.loop;
    const loop = loopRaw === 'pingpong' || loopRaw === '2' ? '2' : loopRaw === 'none' || loopRaw === '0' ? '0' : loopRaw === 'loop' || loopRaw === '1' ? '1' : '1';
    const mute = !!((hit && (hit.mute || sk.mute)) || sk.mute);
    return { mute, loop, keyParams: videoKeyScriptParams(sk) };
  }

  /** 把素材箱里的图片 / 视频 / 音频放到自定义轨道上。 */
  async function dropOnCustomTrack(pick, frame, trackN) {
    const LD = MW.LibraryDrop, fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const kind = pick && pick.kind;
    if (!['video', 'bg', 'bgm', 'sfx'].includes(kind)) { MW.toast('自定义轨道支持放入图片、视频、音频', 'warn'); return false; }
    const { beforeLine, stmts } = insertionPoint(frame);
    const off = startOffsetAt(beforeLine, frame, stmts).offset;
    const hold = Math.max(1, Math.round(LD.defaultDurationFrames(fps)));
    try {
      let made;
      if (kind === 'video') {
        const asset = await videoAssetPrefsAsync(pick.path, pick.name);
        const params = { src: pick.path, in: '0', rate: '1', dur: String(hold), loop: asset.loop, volume: '0' };
        if (asset.mute) params.mute = '1';
        Object.assign(params, asset.keyParams || {});
        made = await MW.api.perfRender('video.bg', params);
      } else if (kind === 'bg') {
        const nm = String(pick.name || '').trim();
        if (!nm || /^(?:black|white|empty|none|transparent)$/i.test(nm)) { MW.toast('请选择一张图片素材', 'warn'); return false; }
        made = await MW.api.perfRender('layer.image', { src: nm, dur: String(hold), x: '960', y: '540', scale: '1', alpha: '100' });
      } else {
        made = await MW.api.perfRender('layer.audio', { src: pick.name, dur: String(hold), volume: '100', loop: '0' });
      }
      if (!made || !made.line) throw new Error('没有生成素材行');
      const atLine = `<at>:time=(${off},${off + hold}),track=${trackN}`;
      await insertDroppedScript([atLine, made.line], beforeLine, { label: '拖入' + (LD.assetLabel ? LD.assetLabel(pick) : '素材'), duration: hold });
      expandedNodes.set('root', true);
      MW.seekFrame(frame, { select: false });
      MW.toast(`已放到自定义轨道 · ${(hold / fps).toFixed(1)} 秒`, 'ok');
      return true;
    } catch (e) {
      MW.toast(e.message || '放到自定义轨道失败', 'warn');
      return false;
    }
  }

  async function dropLibraryAsset(pick, frame, laneHint) {
    const LD = MW.LibraryDrop;
    if (!LD || !pick) return false;
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const targetLane = laneHint && laneHint !== 'main' ? laneHint : '';
    const cm = /^trk:(\d+)$/.exec(targetLane);
    if (cm) {
      const ct = TrackState.get(Number(cm[1]));
      if (ct.custom) return dropOnCustomTrack(pick, frame, Number(cm[1]));
    }
    const res = LD.lineForPick(pick, { fps, startFrame: frame, lane: targetLane || null });
    if (!res) return false;
    const { beforeLine, stmts } = insertionPoint(frame);
    if (res.requiresVideoDialog) {
      const off = startOffsetAt(beforeLine, frame, stmts).offset;
      try {
        const asset = videoAssetPrefs(res.video.path, res.video.name);
        const params = { src: res.video.path, in: '0', rate: '1', dur: String(res.durationFrames), loop: asset.loop, volume: asset.volume };
        if (asset.mute) params.mute = '1';
        Object.assign(params, asset.keyParams || {});
        if (off) params.at = String(off);
        const made = await MW.api.perfRender('video.bg', params);
        if (!made || !made.line) throw new Error('没有生成视频行');
        await insertDroppedScript([made.line], beforeLine, { label: '拖入视频', duration: res.durationFrames, expand: 'special' });
        MW.toast(`已拖入视频 · ${(res.durationFrames / fps).toFixed(1)} 秒`, 'ok');
        return true;
      } catch (e) {
        MW.toast(e.message || '拖入视频失败', 'warn');
        return false;
      }
    }
    if (res.requiresSfxTarget) {
      const lines = MW.lines();
      const dialogStmts = stmts.filter((st) => st.frames > 0 && MW.parseLine(lines[st.line - 1] || '').type === 'dialog');
      if (!dialogStmts.length) { MW.toast('时间轴里还没有台词行，音效要先挂到台词上', 'warn'); return false; }
      // 落在哪一句台词上就挂到哪一句，并按落点相对句首的帧数写延迟；落点不在台词内时退到最近句并夹到句内。
      const seg = dialogSegmentAtFrame(frame);
      let targetLine = 0, base = 0, span = 1;
      if (seg && Number.isFinite(Number(seg.line))) {
        targetLine = Number(seg.line);
        base = Number(seg.stmtStart ?? seg.start) || 0;
        span = Math.max(1, Number(seg.frames) || 1);
      } else {
        const target = dialogStmts.find((st) => st.start >= frame) || dialogStmts[dialogStmts.length - 1];
        targetLine = target.line; base = target.start; span = Math.max(1, target.frames || 1);
      }
      const st = MW.stmtOfLine(targetLine);
      if (st) { base = st.start; span = Math.max(1, st.frames || span); }
      const delay = clamp(Math.round(frame - base), 0, Math.max(0, span - 1));
      const placed = base + delay;
      const raw = lines[targetLine - 1] || '';
      const next = LD.appendSfxToLine(raw, res.sfx.name, delay);
      if (!next) { MW.toast('无法把音效挂到这一行', 'warn'); return false; }
      if (next === raw) { MW.toast('这一行同一位置已经有这个音效', 'ok', 1500); return true; }
      await MW.replaceLine(targetLine, next, '拖入音效');
      expandedNodes.set('root', true); expandedNodes.set('sfx', true);
      MW.seekFrame(frame, { select: false });
      MW.toast(`已把音效放在 ${fmtTime(placed, fps)}${delay > 0 ? `（第 ${targetLine} 句 +${delay} 帧）` : `（第 ${targetLine} 句）`}`, 'ok');
      return true;
    }
    if (!res.text) return false;
    const off = startOffsetAt(beforeLine, frame, stmts).offset;
    const hold = Math.max(1, Math.round(res.durationFrames || LD.defaultDurationFrames(fps)));
    // 始终写 time=(偏移,结束)，即使偏移为 0 也固定起点，避免被内核当成主时间线推进而拱动后面的台词。
    const atLine = `<at>:time=(${off},${off + hold})`;
    const expand = inferDropGroup(res.kind);
    await insertDroppedScript([atLine, res.text], beforeLine, { label: '拖入' + LD.assetLabel(pick), duration: hold, expand });
    MW.seekFrame(frame, { select: false });
    MW.toast(`已拖入${LD.assetLabel(pick)} · ${(hold / fps).toFixed(1)} 秒片段`, 'ok');
    return true;
  }

  function bind() {
    lanesEl.addEventListener('click',e=>{const b=e.target.closest('[data-global-line]');if(!b)return;if(suppressClipClick){suppressClipClick=false;return;}MW.Sequences.globalEditor(+b.dataset.globalLine);});
    MW.$('#tlFilter').onchange=render;
    const layerModeSel=MW.$('#tlLayerMode');
    if(layerModeSel)layerModeSel.onchange=()=>{
      const v=layerModeSel.value||'all';
      if(v.startsWith('focus:'))writeLayerMode('focus',v.slice(6));
      else if(v==='hide')writeLayerMode('hide','');
      else writeLayerMode('all','');
      render();
    };
    MW.$('#tlSequence').onclick=()=>MW.Sequences.open();
    MW.$('#tlSequenceScope').onclick=()=>{if(sequenceScope==='all'){sequenceScope=null;render();}else enterSequence(0);};
    lanesEl.addEventListener('click',e=>{const b=e.target.closest('[data-sequence]');if(!b)return;if(suppressClipClick){suppressClipClick=false;return;}enterSequence(+b.dataset.sequence);});
    // 层级父行：点击右侧分组行/根行空白处展开或收起（片段本身不触发）
    lanesEl.addEventListener('click',(e)=>{
      const g=e.target.closest('[data-group-toggle]');
      if(!g||e.target.closest('.clip')||e.target.closest('[data-global-line]')||e.target.closest('[data-sequence]'))return;
      toggleExpand(g.dataset.groupToggle);
    });
    lanesEl.addEventListener('keydown',(e)=>{
      if(e.key!=='Enter'&&e.key!==' ')return;
      const g=e.target.closest('.tl-group-row[data-group-toggle]');
      if(!g)return;
      e.preventDefault();e.stopPropagation();
      toggleExpand(g.dataset.groupToggle);
    });
    // 素材箱 → 时间轴拖入
    const onAssetDragOver = (e) => {
      const LD = MW.LibraryDrop;
      if (!LD || !LD.isAssetDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      const rect = contentEl.getBoundingClientRect();
      const frame = clamp(Math.round(xToFrame(e.clientX - rect.left)), 0, Math.max(0, totalFrames()));
      const laneEl = e.target.closest && e.target.closest('.tl-lane[data-lane]');
      showDropHint(frame, laneEl ? laneEl.dataset.lane : '');
    };
    const onAssetDrop = (e) => {
      const LD = MW.LibraryDrop;
      if (!LD || !LD.isAssetDrag(e)) return;
      e.preventDefault(); e.stopPropagation();
      const pick = LD.readAssetDrag(e);
      const rect = contentEl.getBoundingClientRect();
      const frame = clamp(Math.round(xToFrame(e.clientX - rect.left)), 0, Math.max(0, totalFrames()));
      const laneEl = e.target.closest && e.target.closest('.tl-lane[data-lane]');
      const lane = laneEl ? laneEl.dataset.lane : '';
      clearDropHint();
      if (!pick) return;
      MW.pause();
      dropLibraryAsset(pick, frame, lane).catch((err) => MW.toast(err.message || '拖入素材失败', 'warn'));
    };
    scrollEl.addEventListener('dragover', onAssetDragOver);
    scrollEl.addEventListener('dragenter', onAssetDragOver);
    scrollEl.addEventListener('dragleave', (e) => { if (!scrollEl.contains(e.relatedTarget)) clearDropHint(); });
    scrollEl.addEventListener('drop', onAssetDrop);
    MW.$('#tlJump').onkeydown=e=>{e.stopPropagation();if(e.isComposing||e.keyCode===229)return;if(e.key==='Escape'){e.preventDefault();e.target.blur();return;}if(e.key==='Enter')jump(e.target.value.trim(),e.shiftKey);};
    MW.$('#tlMarkBtn').onclick=()=>addMarkerAt(MW.S.time);
    MW.$('#tlFocus').onclick=()=>{const st=MW.stmtOfLine(MW.S.selection.line);if(!st?.frames)return MW.toast('请先选一段有时长的内容','warn');setZoom(scrollEl.clientWidth*.76*MW.S.tl.fps/st.frames);locate(st.start);scrollEl.scrollLeft=Math.max(0,frameToX(st.start)-scrollEl.clientWidth*.1);};
    bindMap();
    let pan=null;
    scrollEl.addEventListener('pointerdown',e=>{
      if(e.button!==1)return;
      e.preventDefault();e.stopPropagation();
      try{scrollEl.setPointerCapture(e.pointerId);}catch(err){}
      pan={x:e.clientX,y:e.clientY,l:scrollEl.scrollLeft,t:scrollEl.scrollTop};
      scrollEl.classList.add('is-panning');
    },true);
    scrollEl.addEventListener('pointermove',e=>{
      if(!pan)return;
      e.preventDefault();
      scrollEl.scrollLeft=pan.l+pan.x-e.clientX;
      scrollEl.scrollTop=pan.t+pan.y-e.clientY;
    });
    const endPan=()=>{if(!pan)return;pan=null;scrollEl.classList.remove('is-panning');};
    scrollEl.addEventListener('pointerup',endPan);
    scrollEl.addEventListener('pointercancel',endPan);
    scrollEl.addEventListener('lostpointercapture',endPan);
    rulerEl.addEventListener('pointercancel',()=>{dragging=null;});
    rulerEl.addEventListener('lostpointercapture',()=>{if(dragging?.kind==='seek')dragging=null;});
    gutterEl.addEventListener('wheel',e=>{if(scrollEl.scrollHeight>scrollEl.clientHeight){e.preventDefault();scrollEl.scrollTop+=e.deltaY}},{passive:false});
    // 标尺：点击/拖动定位
    rulerEl.addEventListener('pointerdown', (e) => {
      if (e.button!==0) return;
      if (e.target.closest('.tl-mark')) return; // 标记单独处理单击/双击/右键，不拖动播放头
      // ruler 是 sticky，left 已在 content 内；改用 content 坐标
      const cx = e.clientX - contentEl.getBoundingClientRect().left;
      const frame = clamp(xToFrame(cx), 0, Math.max(0, totalFrames() - 1));
      MW.pause();
      MW.seekFrame(frame);
      dragging = { kind: 'seek' };
      rulerEl.setPointerCapture(e.pointerId);
    });
    rulerEl.addEventListener('click', (e) => {
      const mark = e.target.closest('.tl-mark');
      if (!mark) return;
      e.preventDefault(); e.stopPropagation();
      jumpToMarker(mark.dataset.markerId);
    });
    rulerEl.addEventListener('dblclick', (e) => {
      const mark = e.target.closest('.tl-mark');
      if (mark) {
        e.preventDefault(); e.stopPropagation();
        editMarker(mark.dataset.markerId);
        return;
      }
      if (!MW.S.doc || !totalFrames()) return;
      const cx = e.clientX - contentEl.getBoundingClientRect().left;
      const frame = clamp(xToFrame(cx), 0, maxMarkerFrame());
      e.preventDefault();
      addMarkerAt(frame);
    });
    rulerEl.addEventListener('contextmenu', (e) => {
      const mark = e.target.closest('.tl-mark');
      if (!mark) return;
      e.preventDefault(); e.stopPropagation();
      const m = markerById(mark.dataset.markerId);
      if (!m) return;
      MW.showContext(e.clientX, e.clientY, [
        { label: '跳到这个标记', icon: 'crosshair', action: () => jumpToMarker(m.id) },
        { label: '编辑标记…', icon: 'pencil-line', action: () => editMarker(m.id) },
        { sep: true },
        { label: '删除标记', icon: 'trash', danger: true, action: () => removeMarker(m.id) },
      ]);
    });
    rulerEl.addEventListener('pointermove', (e) => {
      if (!dragging || dragging.kind !== 'seek') return;
      const cx = e.clientX - contentEl.getBoundingClientRect().left;
      MW.seekFrame(xToFrame(cx));
    });
    rulerEl.addEventListener('pointerup', () => { dragging = null; });

    // 轨道头：小眼睛（停用）/ 锁 / 图层聚焦
    if (gutterEl) gutterEl.addEventListener('click', (e) => {
      const layerBadge = e.target.closest('[data-trk-layer-menu]');
      if (layerBadge) {
        e.preventDefault(); e.stopPropagation();
        const n = Number(layerBadge.dataset.trkLayerMenu);
        const cur = TrackState.get(n);
        const r = layerBadge.getBoundingClientRect();
        MW.showContext(r.left, r.bottom, CUSTOM_LAYERS.map(([val, label]) => ({
          label: (cur.layer === val ? '✓ ' : '') + label,
          action: () => TrackState.setMeta(n, { layer: val }),
        })));
        return;
      }
      const focusBtn = e.target.closest('.layer-focus');
      if (focusBtn) {
        e.preventDefault(); e.stopPropagation();
        toggleLayerFocus(focusBtn.dataset.layerFocus);
        return;
      }
      // 父标签（根/分组）：点击展开或收起；全轨道模式下保持全展开
      const toggleLabel = e.target.closest('.lane-label[data-group-toggle]');
      if (toggleLabel && !e.target.closest('.trk-ctl, .layer-ctl')) {
        e.preventDefault(); e.stopPropagation();
        toggleExpand(toggleLabel.dataset.groupToggle);
        return;
      }
      const layerLabel = e.target.closest('.lane-label[data-layer-key]');
      if (layerLabel && !e.target.closest('.trk-ctl, .layer-ctl') && layerLabel.dataset.layerKey) {
        e.preventDefault(); e.stopPropagation();
        toggleLayerFocus(layerLabel.dataset.layerKey);
        return;
      }
      const btn = e.target.closest('.trk-eye, .trk-lock');
      if (!btn) return;
      e.preventDefault(); e.stopPropagation();
      const n = Number(btn.dataset.trk), act = btn.dataset.act;
      if (!n) return;
      const cur = TrackState.get(n);
      TrackState.set(n, act, !cur[act]);
      MW.toast(`轨道 ${n} 已${!cur[act] ? (act === 'mute' ? '停用' : '锁定') : (act === 'mute' ? '恢复' : '解锁')}`, 'ok', 1400);
    });
    if (gutterEl) gutterEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const label = e.target.closest('.lane-label[data-group-toggle]');
      if (!label) return;
      e.preventDefault(); e.stopPropagation();
      toggleExpand(label.dataset.groupToggle);
    });

    // 点击 clip / 右侧把手裁剪 / 专业模式拖动
    lanesEl.addEventListener('pointerdown', (e) => {
      const clip = e.target.closest('.clip');
      suppressClipClick=false;
      if (clip && clip.hasAttribute('data-global-line')) {
        if(e.button!==0)return;
        e.preventDefault();
        if (MW.S.playing) MW.pause();
        try { clip.setPointerCapture(e.pointerId); } catch (err) {}
        const line=+clip.dataset.globalLine;
        dragging={kind:'global',line,clip,startX:e.clientX,startY:e.clientY,moved:false,
          origStart:+clip.dataset.globalStart||0,origLeftPx:parseFloat(clip.style.left)||0,newStart:null};
        return;
      }
      if (clip && clip.hasAttribute('data-sequence')) {
        if(e.button!==0)return;
        e.preventDefault();
        if (MW.S.playing) MW.pause();
        try { clip.setPointerCapture(e.pointerId); } catch (err) {}
        dragging={kind:'sequence',line:+clip.dataset.sequence,clip,startX:e.clientX,startY:e.clientY,moved:false,
          origStart:+clip.dataset.seqStart||0,origTrack:+clip.dataset.seqTrack||0,origLeftPx:parseFloat(clip.style.left)||0,
          newStart:null,newTrack:+clip.dataset.seqTrack||0};
        return;
      }
      if (!clip) return;
      const line = Number(clip.dataset.line);
      if (!line) return;
      e.preventDefault();
      if (toolRailCtrl.getTool() === 'razor' && e.button === 0) {
        const rawCut = xToFrame(e.clientX - contentEl.getBoundingClientRect().left);
        const cutFrame = (e.ctrlKey || e.metaKey) ? rawCut : snapFrames(rawCut);
        hideSnapLine();
        if (MW.S.playing) MW.pause();
        const spec = splitSpecForLine(line, cutFrame);
        if (!spec) { MW.toast('请点击可裁切片段的中间位置', 'warn', 1600); return; }
        if (spec.locked) { MW.toast('轨道已锁定，无法裁切', 'warn', 1600); return; }
        selectedClip = { line, lane: clip.closest('.tl-lane')?.dataset.lane || '', cue: clip.dataset.cue ?? null };
        timelineActive = true;
        applySplitSpecs([spec], cutFrame);
        return;
      }
      // 点时间轴片段时把键盘焦点从剧本输入框/旧弹窗按钮上拿走，Ctrl+K 和 Delete 才会作用在片段上。
      if (document.activeElement && document.activeElement !== document.body) {
        try { document.activeElement.blur(); } catch (err) {}
      }
      timelineActive = true;
      selectedClip = { line, lane: clip.closest('.tl-lane')?.dataset.lane || '', cue: clip.dataset.cue ?? null };
      if (MW.S.playing) MW.pause();
      const clipTrack = clip.dataset.track != null ? Number(clip.dataset.track) : null;
      const locked = clipTrack != null && TrackState.isLocked(clipTrack);
      const video=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===line);
      if (video) MW.S.ui.inspTab='content';
      if(MW.S.tl.cues[clip.dataset.cue]?.id==='line.fade'){
        MW.S.ui.inspTab='fx';MW.S.ui.opacityLine=line;
      }
      // 对标 Premiere：点选片段只选中，不把播放头拉回片段头；播放头由标尺/跳转控制，Ctrl+K 才能按预期位置切。
      MW.selectLine(line, {seek:false});
      if (locked) {
        MW.toast(`轨道 ${clipTrack} 已锁定，先点轨道头的锁解开`, 'warn', 1600);
        return;
      }
      const laneId = clip.closest('.tl-lane')?.dataset.lane || '';
      const trim = laneId === 'sfx' ? null : e.target.closest('.trim');
      const sfxToken = laneId === 'sfx' && clip.dataset.sfx != null ? Number(clip.dataset.sfx) : null;
      const sfxDrag = !trim && sfxToken != null && Number.isFinite(sfxToken);
      if(!trim && (laneId==='chapter'||laneId==='clue'||(laneId==='sfx'&&!sfxDrag))){
        MW.seekFrame(xToFrame(e.clientX-contentEl.getBoundingClientRect().left));return;
      }
      const dragLine=Number(clip.dataset.dragLine||line)||line;
      const rect = clip.getBoundingClientRect();
      const cue = clip.dataset.cue != null ? (MW.S.tl.cues || [])[Number(clip.dataset.cue)] : null;
      const origLeftPx = parseFloat(clip.style.left) || 0;
      const origWidthPx = parseFloat(clip.style.width) || rect.width;
      const origStart = Math.max(0, Math.round(origLeftPx / pxPerFrame()));
      const origFrames = Math.max(1, Math.round(origWidthPx / pxPerFrame()));
      dragging = {
        kind: trim ? 'trim' : (sfxDrag ? 'sfx' : 'clip'), line, dragLine, clip, startX: e.clientX, startY: e.clientY,
        startLeft: rect.left, startW: rect.width, moved: false,
        trimSide: trim ? ((trim.dataset.trim === 'left' || trim.classList.contains('trim-l')) ? 'left' : 'right') : null,
        origLeftPx, origWidthPx, origStart, origFrames,
        track: clip.dataset.track != null ? Number(clip.dataset.track) : null,
        cue, trackNew: null, vertical: false, frameNew: null, copy: !!e.altKey,
        sfxToken, sfxDelay: Number(clip.dataset.sfxDelay) || 0, sfxBase: Number(clip.dataset.sfxBase) || 0,
        sfxTargetLine: line, sfxNewDelay: null, sfxTargetFrame: null,
      };
      clip.setPointerCapture(e.pointerId);
    });
    lanesEl.addEventListener('pointermove', (e) => {
      if (!dragging) {
        if (toolRailCtrl.getTool() === 'razor') {
          const hoverClip = e.target.closest?.('.clip');
          if (hoverClip) {
            const cr = hoverClip.getBoundingClientRect();
            let lineEl = window.__tlRazorLine;
            if (!lineEl) {
              lineEl = document.createElement('div');
              lineEl.className = 'tl-razor-line';
              document.body.appendChild(lineEl);
              window.__tlRazorLine = lineEl;
            }
            lineEl.style.left = Math.round(e.clientX) + 'px';
            lineEl.style.top = Math.round(cr.top) + 'px';
            lineEl.style.height = Math.round(cr.height) + 'px';
          } else if (window.__tlRazorLine) {
            window.__tlRazorLine.remove();
            window.__tlRazorLine = null;
          }
        } else if (window.__tlRazorLine) {
          window.__tlRazorLine.remove();
          window.__tlRazorLine = null;
        }
        return;
      }
      const dx = e.clientX - dragging.startX, dy = e.clientY - dragging.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragging.moved = true;
      if (!dragging.moved) return;
      if (e.altKey) dragging.copy = true;
      if (dragging.kind === 'sequence') {
        const ppf=pxPerFrame();
        const rawStart=Math.max(0,Math.round(dragging.origStart+dx/ppf));
        const bypassSnap=e.ctrlKey||e.metaKey;
        const newStart=Math.max(0,bypassSnap?rawStart:snapFrames(rawStart));
        const over=document.elementsFromPoint(e.clientX,e.clientY).map(el=>el.closest&&el.closest('.tl-lane')).find(Boolean);
        const laneId=over?.dataset?.lane||'';
        const newTrack=laneId.startsWith('seq:')?Number(laneId.slice(4)):dragging.origTrack;
        dragging.newStart=newStart;dragging.newTrack=newTrack;
        const vx=(newStart-dragging.origStart)*ppf,vy=newTrack!==dragging.origTrack?dy:0;
        dragging.clip.style.transform=`translate(${vx}px,${vy}px)`;
        showTip(dragging.clip,`作品起点 ${newStart} 帧 · 轨道 ${newTrack}`);
        return;
      }
      if (dragging.kind === 'global') {
        const ppf=pxPerFrame();
        const rawStart=Math.max(0,Math.round(dragging.origStart+dx/ppf));
        const newStart=Math.max(0,(e.ctrlKey||e.metaKey)?rawStart:snapFrames(rawStart));
        dragging.newStart=newStart;
        dragging.clip.style.transform=`translateX(${(newStart-dragging.origStart)*ppf}px)`;
        showTip(dragging.clip,`全局片段起点 ${newStart} 帧`);
        return;
      }
      if (dragging.kind === 'trim') {
        const ppf = pxPerFrame();
        const bypassSnap = e.ctrlKey || e.metaKey;
        if (dragging.trimSide === 'left') {
          const endF = Math.round((dragging.origLeftPx + dragging.startW) / ppf);
          const rawStart = Math.max(0, Math.round((dragging.origLeftPx + dx) / ppf));
          const snapped = clamp(bypassSnap ? rawStart : snapFrames(rawStart), 0, Math.max(0, endF - 1));
          const newLeft = snapped * ppf;
          const newW = Math.max(8, (dragging.origLeftPx + dragging.startW) - newLeft);
          dragging.clip.style.left = newLeft + 'px';
          dragging.clip.style.width = newW + 'px';
          dragging.frames = Math.max(1, endF - snapped);
          dragging.trimStart = snapped;
          showTip(dragging.clip, '起点 ' + fmtDurationFrames(snapped) + ' · ' + fmtDurationFrames(dragging.frames));
        } else {
          const rawEnd = Math.max(dragging.origStart + 1, Math.round((dragging.origLeftPx + Math.max(8, dragging.startW + dx)) / ppf));
          const snappedEnd = Math.max(dragging.origStart + 1, bypassSnap ? rawEnd : snapFrames(rawEnd));
          const w = Math.max(8, (snappedEnd - dragging.origStart) * ppf);
          dragging.clip.style.width = w + 'px';
          dragging.frames = Math.max(1, snappedEnd - dragging.origStart);
          showTip(dragging.clip, fmtDurationFrames(dragging.frames));
        }
        return;
      }
      if (dragging.kind === 'sfx') {
        dragging.vertical = false;
        const ppf = pxPerFrame();
        const origAbs = dragging.sfxBase + dragging.sfxDelay;
        const rawAbs = Math.max(0, Math.round((dragging.origLeftPx + dx) / ppf));
        const targetAbs = Math.max(0, (e.ctrlKey||e.metaKey) ? rawAbs : snapFrames(rawAbs));
        const seg = dialogSegmentAtFrame(targetAbs);
        let targetLine = dragging.line, newDelay = dragging.sfxDelay, placed = targetAbs;
        if (seg) {
          targetLine = seg.line;
          const base = seg.stmtStart ?? seg.start;
          const st = MW.stmtOfLine(seg.line);
          const maxDelay = Math.max(0, (st?.frames ?? seg.frames ?? 1) - 1);
          newDelay = clamp(targetAbs - base, 0, maxDelay);
          placed = base + newDelay;
        }
        dragging.sfxTargetLine = targetLine;
        dragging.sfxNewDelay = newDelay;
        dragging.sfxTargetFrame = placed;
        dragging.clip.style.transform = `translateX(${(placed - origAbs) * ppf}px)`;
        const where = targetLine !== dragging.line ? ` · 第 ${targetLine} 句` : '';
        showTip(dragging.clip, `音效 ${fmtTime(placed, MW.S.tl.fps)}${where} · 延迟 ${newDelay}f`);
        return;
      }
      if (dragging.kind !== 'clip' || (dragging.cue && !['video', 'image', 'audio'].includes(dragging.cue.kind))) return;
      // 上下拖：换轨道（拖到空轨上就是新建一条轨道）
      if (dragging.track != null && Math.abs(dy) > Math.abs(dx) + 4) {
        dragging.vertical = true;
        const over = document.elementsFromPoint(e.clientX, e.clientY).find(el=>el.classList.contains('tl-lane'));
        const laneEl = over && over.closest('.tl-lane');
        const id = laneEl && laneEl.dataset.lane;
        dragging.trackNew = id === 'main' ? 0 : (id && id.startsWith('trk:') ? Number(id.slice(4)) : null);
        dragging.clip.style.transform = `translateY(${dy}px)`;
        showTip(dragging.clip, dragging.trackNew == null ? '拖到某条轨道上' : dragging.trackNew === 0 ? '自动排轨' : '放到轨道 ' + dragging.trackNew);
        return;
      }
      // 左右拖：改开始时间（写一行 <at>，内核照着排）
      dragging.vertical = false;
      dragging.clip.style.transform = `translateX(${dx}px)`;
      const start = (MW.stmtOfLine(dragging.dragLine || dragging.line) || {}).start || 0;
      const target = start + xToFrame(dx);
      const delta = ((e.ctrlKey||e.metaKey) ? target : snapFrames(target)) - start;
      showTip(dragging.clip, (dragging.copy ? '复制 ' : '') + (delta >= 0 ? '+' : '') + delta + 'f');
      dragging.frameNew = delta;
    });
    const cancelTimelineDrag = () => {
      if (!dragging) return;
      if (dragging.clip) {
        dragging.clip.style.transform = '';
        if (dragging.kind === 'trim') {
          dragging.clip.style.left = dragging.origLeftPx + 'px';
          dragging.clip.style.width = dragging.origWidthPx + 'px';
        }
      }
      dragging = null; hideTip(); hideSnapLine(); lanesEl._content = null; render();
    };
    lanesEl.addEventListener('pointercancel', cancelTimelineDrag);
    lanesEl.addEventListener('lostpointercapture', cancelTimelineDrag);
    lanesEl.addEventListener('pointerleave', () => {
      if (window.__tlRazorLine) { window.__tlRazorLine.remove(); window.__tlRazorLine = null; }
    });
    lanesEl.addEventListener('pointerup', async (e) => {
      if (!dragging) return;
      const d = dragging; dragging = null;
      hideTip();
      hideSnapLine();
      if (!d.moved) {
        if (d.kind === 'sfx') MW.seekFrame(xToFrame(e.clientX - contentEl.getBoundingClientRect().left));
        return;
      }
      if (d.kind === 'sequence') {
        d.clip.style.transform='';
        try {
          const raw=MW.getLine(d.line)||'';
          const m=raw.match(/^(\s*#\s*mw-sequence:)(.*)$/);
          if(!m)throw Error('序列头已变化，请重开总剪辑台');
          const spec=JSON.parse(m[2]);
          const newStart=d.newStart!=null?d.newStart:d.origStart;
          const newTrack=d.newTrack!=null?d.newTrack:d.origTrack;
          if(newStart===d.origStart&&newTrack===d.origTrack){render();return;}
          spec.start=newStart;spec.track=newTrack;
          suppressClipClick=true;
          await MW.replaceLine(d.line,m[1]+JSON.stringify(spec),'移动序列');
          MW.toast(`序列「${spec.name}」移到作品 ${newStart} 帧 · 轨道 ${newTrack}`,'ok',1800);
          render();return;
        } catch (err) {
          suppressClipClick=true;
          MW.toast('移动序列失败：'+(err?.message||err),'warn');
          render();return;
        }
      }
      if (d.kind === 'global') {
        d.clip.style.transform='';
        try {
          const raw=MW.getLine(d.line)||'';
          const m=raw.match(/^(\s*#\s*mw-global:)(.*)$/);
          if(!m)throw Error('全局片段头已变化，请重开总剪辑台');
          const entry=JSON.parse(m[2]);
          const newStart=d.newStart!=null?d.newStart:d.origStart;
          if(newStart===d.origStart){render();return;}
          entry.start=newStart;
          suppressClipClick=true;
          await MW.replaceLine(d.line,m[1]+JSON.stringify(entry),'移动全局片段');
          MW.toast(`全局片段移到作品 ${newStart} 帧`,'ok',1800);
          render();return;
        } catch (err) {
          suppressClipClick=true;
          MW.toast('移动全局片段失败：'+(err?.message||err),'warn');
          render();return;
        }
      }
      lanesEl._content=null;d.clip.style.transform='';
      if (d.kind === 'sfx') {
        try {
          const targetLine = d.sfxTargetLine || d.line;
          const newDelay = d.sfxNewDelay != null ? d.sfxNewDelay : d.sfxDelay;
          if (targetLine === d.line && newDelay === d.sfxDelay) { render(); return; }
          const rawOld = MW.getLine(d.line) || '';
          const boxes = soundBoxes(rawOld);
          const box = boxes[d.sfxToken];
          if (!box) { render(); return; }
          if (targetLine === d.line) {
            const next = updateSoundBoxDelay(rawOld, d.sfxToken, newDelay);
            if (next !== rawOld) await MW.replaceLine(d.line, next, '调整音效时间');
            selectedClip = { line: d.line, lane: 'sfx', cue: null };
            MW.toast(newDelay ? `音效延后 ${newDelay} 帧` : '音效回到本句开头', 'ok', 1500);
            render();
            return;
          }
          const rawTarget = MW.getLine(targetLine) || '';
          const nextTarget = appendSoundBox(rawTarget, box.nameRaw, newDelay);
          if (!nextTarget) { render(); MW.toast('目标位置不是台词，无法放置音效', 'warn'); return; }
          const nextOld = removeSoundBox(rawOld, d.sfxToken);
          await MW.mutateScript((arr) => {
            if (targetLine > d.line) { arr[targetLine - 1] = nextTarget; arr[d.line - 1] = nextOld; }
            else { arr[d.line - 1] = nextOld; arr[targetLine - 1] = nextTarget; }
          }, '移动音效时间', { select: targetLine, afterApply: () => { selectedClip = { line: targetLine, lane: 'sfx', cue: null }; } });
          MW.toast(`已把音效移到第 ${targetLine} 句${newDelay ? '（延迟 ' + newDelay + ' 帧）' : ''}`, 'ok', 1700);
          render();
        } catch (err) {
          MW.toast('调整音效时间失败：' + (err?.message || err), 'warn');
          render();
        }
        return;
      }
      const targetLine=d.dragLine||d.line;
      if (d.kind === 'trim') {
        const frames = d.frames || Math.round(xToFrame(d.clip.style.width));
        if (d.trimSide === 'left') {
          trimClipLeft(targetLine, d.trimStart != null ? d.trimStart : d.origStart, frames);
          MW.toast(`片段起点/时长改为 ${(frames / (MW.S.tl.fps || 30)).toFixed(2)} 秒`);
        } else {
          trimLine(targetLine,frames);
          MW.toast(`片段时长改为 ${(frames / (MW.S.tl.fps || 30)).toFixed(2)} 秒`);
        }
        return;
      }
      if (d.vertical && d.trackNew!=null && TrackState.isLocked(d.trackNew)) {render();return MW.toast('目标轨道已锁定','warn');}
      // PR 的 Alt 拖拽：原片段保留，在目标位置复制一份新片段；普通拖拽仍是移动。
      if (d.copy || e.altKey) {
        if (d.vertical && d.trackNew == null) { render(); return; }
        try {
          await duplicateClipLineAt(targetLine, {
            delta: d.vertical ? 0 : (d.frameNew || 0),
            track: d.vertical ? d.trackNew : null,
          });
          const parts = [];
          if (d.vertical && d.trackNew != null) parts.push('轨道 ' + (d.trackNew || '主线'));
          if (!d.vertical && d.frameNew) parts.push((d.frameNew > 0 ? '+' : '') + d.frameNew + ' 帧');
          MW.toast('已复制片段' + (parts.length ? ' · ' + parts.join(' · ') : '') + ' · 原片段保留', 'ok');
        } catch (err) { MW.toast('复制片段失败：' + (err?.message || err), 'warn'); }
        return;
      }
      if (d.vertical && d.trackNew != null && d.trackNew !== d.track && !TrackState.isLocked(d.trackNew)) { setLineTrack(targetLine, d.trackNew); return; }
      if (!d.vertical && d.frameNew) { moveLineStart(targetLine, d.frameNew); return; }
      render();
    });

    lanesEl.addEventListener('dblclick', (e) => {
      const clip = e.target.closest('.clip');
      if (!clip || clip.hasAttribute('data-sequence') || clip.hasAttribute('data-global-line')) return;
      const line = Number(clip.dataset.dragLine || clip.dataset.line);
      if (!line) return;
      e.preventDefault(); e.stopPropagation();
      selectedClip = { line, lane: clip.closest('.tl-lane')?.dataset.lane || '', cue: clip.dataset.cue ?? null };
      MW.selectLine(line, { seek: false });
      openClipEditor(line, clip);
    });

    lanesEl.addEventListener('contextmenu', (e) => {
      const clip = e.target.closest('.clip');
      if (!clip) return;
      e.preventDefault();
      if(clip.hasAttribute('data-sequence')||clip.hasAttribute('data-global-line')){
        const line=Number(clip.dataset.sequence||clip.dataset.globalLine);
        if(line&&MW.getLine(line))MW.selectLine(line,{seek:true});
        MW.showContext(e.clientX,e.clientY,[
          line?{label:'定位剧本位置',icon:'crosshair',action:()=>{if(line){MW.selectLine(line,{seek:true});MW.locateScriptLine?.(line);}}}:null,
          clip.hasAttribute('data-sequence')
            ?{label:'进入序列细调',icon:'settings',action:()=>enterSequence(+clip.dataset.sequence)}
            :{label:'编辑全局片段',icon:'settings',action:()=>MW.Sequences.globalEditor(+clip.dataset.globalLine)},
          {label:'总剪辑台',icon:'film',action:()=>MW.Sequences.open()},
        ].filter(Boolean));
        return;
      }
      const line = Number(clip.dataset.line);
      const locateLine = Number(clip.dataset.dragLine || line) || line;
      timelineActive = true;
      selectedClip = { line: locateLine, lane: clip.closest('.tl-lane')?.dataset.lane || '', cue: clip.dataset.cue ?? null };
      MW.selectLine(locateLine, { seek: true });
      const x = e.clientX, y = e.clientY;
      const track = clip.dataset.track != null ? Number(clip.dataset.track) : null;
      const locked = track != null && TrackState.isLocked(track);
      const rawLine = MW.getLine(line) || '';
      const isVideo = isVideoLine(rawLine);
      const pick = MW.S.ui && MW.S.ui.libPick;
      const clipLane = selectedClip ? selectedClip.lane : '';
      const replaceable = pick && MW.canReplaceTimelineClip ? MW.canReplaceTimelineClip(line, pick, clipLane) : false;
      if (locked) {
        MW.showContext(x, y, [
          { label: `轨道 ${track} 已锁定`, icon: 'lock', action: () => {} },
          { label: '解开这轨的锁', icon: 'unlock', action: () => TrackState.set(track, 'lock', false) },
        ]);
        return;
      }
      const replaceLabel = pick
        ? (replaceable ? `从素材箱中替换（${pick.name || pick.path || ''}）` : '从素材箱中替换（素材类型不匹配）')
        : '从素材箱中替换（先在素材箱选中素材）';
      MW.showContext(x, y, [
        line > 0 ? { label: '快捷编辑片段…', icon: 'pencil-line', kbd: '双击', action: () => openClipEditor(line, clip) } : null,
        { label: replaceLabel, icon: 'swap', disabled: !replaceable, action: () => replaceable && replaceTimelineClipFromLibrary(line, pick, clipLane) },
        isVideo ? { label: '超级键 · 抠像与循环播放', icon: 'film', action: () => MW.Dialogs.openSuperKey?.(line) } : null,
        line > 0 ? { label: '定位剧本位置', icon: 'crosshair', action: () => { MW.selectLine(line, { seek: true }); MW.locateScriptLine?.(line); } } : null,
        { label: '在检查器里细调', icon: 'settings', action: () => { MW.S.ui.inspTab = 'content'; MW.emit('insp-tab'); } },
        { label: '在播放头裁切（Ctrl+K）', icon: 'scissors', action: () => splitSelectedClip() },
        track != null && track > 0 ? { label: '自动排轨（不指定轨道）', icon: 'arrow-up', action: () => setLineTrack(line, 0) } : null,
        track != null ? { label: '换到下一条轨道', icon: 'arrow-down', action: () => setLineTrack(line, (track || 0) + 1) } : null,
        { label: '在演出台里改', icon: 'wand', action: () => MW.Perf && MW.Perf.editLine && MW.Perf.editLine(line) },
        { label: '复制这一句', icon: 'copy', action: () => MW.duplicateLine(line) },
        { sep: true },
        { label: '删除选中片段（Delete）', icon: 'trash', danger: true, action: () => deleteSelectedClip() },
        { label: '删除这一句', icon: 'trash', danger: true, action: () => { selectedClip = null; MW.deleteLine(line); } },
      ].filter(Boolean));
    });

    // 缩放（对数映射：让 0.001–10 px/s 长剧集区间拥有精细控制）
    MW.$('#tlZoom').value = String(zoomToSlider(zoom));
    updateZoomLabel();
    MW.$('#tlZoom').addEventListener('keydown',e=>{
      if(!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();setZoom(zoom*(['ArrowRight','ArrowUp'].includes(e.key)?1.25:.8));
    });
    MW.$('#tlZoom').addEventListener('input', (e) => setZoom(sliderToZoom(e.target.value)));
    MW.$('#tlZoomIn').onclick = () => setZoom(zoom * 1.25);
    MW.$('#tlZoomOut').onclick = () => setZoom(zoom / 1.25);
    MW.$('#tlFit').onclick = fit;
    gutterEl.title='右键添加轨道';
    gutterEl.oncontextmenu=e=>{
      e.preventDefault();e.stopPropagation();
      const lbl = e.target.closest('.lane-label[data-custom-track]');
      if (lbl) {
        const n = Number(lbl.dataset.customTrack);
        const cur = TrackState.get(n);
        MW.showContext(e.clientX,e.clientY,[
          { label: '重命名自定义轨道', icon: 'pencil-line', action: async () => {
            const typed = await MW.native.prompt('自定义轨道名称', cur.name || ('自定义轨道 ' + n), '重命名自定义轨道');
            if (typed == null) return;
            const name = String(typed).trim();
            if (name) await TrackState.setMeta(n, { name });
          } },
          ...CUSTOM_LAYERS.map(([val, label]) => ({ label: (cur.layer === val ? '✓ ' : '') + '放到：' + label, action: () => TrackState.setMeta(n, { layer: val }) })),
          { sep: true },
          { label: '删除自定义轨道', icon: 'trash', danger: true, action: async () => {
            if (!await MW.native.confirm(`删除自定义轨道「${cur.name || n}」？\n轨道上的片段会一起删除。`, '删除自定义轨道')) return;
            await TrackState.removeCustom(n);
          } },
        ]);
        return;
      }
      MW.showContext(e.clientX,e.clientY,[
        { label: '添加轨道', icon: 'plus', action: addTrack },
        { label: '添加自定义轨道（图片 / 视频 / 音频）', icon: 'layers', action: addCustomTrack },
      ]);
    };
    async function addCustomTrack(){
      if (!MW.S.doc) return;
      const typed = await MW.native.prompt('自定义轨道名称（可放图片、视频、音频）', '自定义轨道', '添加自定义轨道');
      if (typed == null) return;
      const name = String(typed).trim() || '自定义轨道';
      MW.S.ui.timelineMode = 'pro';
      expandedNodes.set('root', true);
      const n = await TrackState.addCustom(name, 'above-bg');
      if (!n) return;
      render();
      const target = lanesEl.querySelector(`[data-lane="trk:${n}"]`);
      if (target) scrollEl.scrollTop = Math.max(0, target.offsetTop - scrollEl.clientHeight / 2);
      MW.toast(`已添加自定义轨道「${name}」 · 默认放在背景上方（右键轨道名可改层级）`, 'ok', 2400);
    }
    if (MW.Timeline) MW.Timeline.addCustomTrack = addCustomTrack;
    async function addTrack(){
      if (!MW.S.doc) return;
      const n = Math.max(0, ...lanes().map((l) => l.track || 0), ...Object.keys(TrackState.read()).map(Number).filter((t) => t <= TRACK_LIMIT));
      if (n >= TRACK_LIMIT) return MW.toast('最多 64 条并行轨道', 'warn');
      MW.S.ui.timelineMode = 'pro';
      await TrackState.set(n + 1, 'lock', false);
      render();
      const target = lanesEl.querySelector(`[data-lane="trk:${n + 1}"]`);
      if (target) scrollEl.scrollTop = Math.max(0, target.offsetTop - scrollEl.clientHeight / 2);
      MW.toast(`已加轨道 ${n + 1}`);
    };
    // 自定义轨道：在轨道头上按住上下拖动调整顺序
    let customDrag = null;
    gutterEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, [data-trk-layer-menu], .trk-ctl, .layer-ctl')) return;
      const lbl = e.target.closest('.lane-label[data-custom-track]');
      if (!lbl) return;
      customDrag = { n: Number(lbl.dataset.customTrack), startY: e.clientY, moved: false, lbl, target: null, after: false };
    });
    window.addEventListener('pointermove', (e) => {
      if (!customDrag) return;
      if (!customDrag.moved && Math.abs(e.clientY - customDrag.startY) < 4) return;
      customDrag.moved = true;
      const labels = [...gutterEl.querySelectorAll('.lane-label[data-custom-track]')];
      labels.forEach((l) => l.classList.remove('trk-drop-before', 'trk-drop-after'));
      const target = labels.find((l) => { const r = l.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; });
      if (target && target !== customDrag.lbl) {
        const r = target.getBoundingClientRect();
        customDrag.after = e.clientY >= r.top + r.height / 2;
        target.classList.add(customDrag.after ? 'trk-drop-after' : 'trk-drop-before');
        customDrag.target = target;
      } else customDrag.target = null;
      if (e.cancelable) e.preventDefault();
    }, true);
    const cancelCustomDrag = () => {
      if (!customDrag) return;
      customDrag = null;
      gutterEl.querySelectorAll('.lane-label').forEach((l) => l.classList.remove('trk-drop-before', 'trk-drop-after'));
    };
    window.addEventListener('pointercancel', cancelCustomDrag);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (dragging) { e.preventDefault(); e.stopPropagation(); cancelTimelineDrag(); }
      else if (customDrag) { e.preventDefault(); e.stopPropagation(); cancelCustomDrag(); }
    }, true);
    window.addEventListener('pointerup', async () => {
      const d = customDrag; customDrag = null;
      if (!d) return;
      gutterEl.querySelectorAll('.lane-label').forEach((l) => l.classList.remove('trk-drop-before', 'trk-drop-after'));
      if (!d.moved || !d.target) return;
      const cur = TrackState.customTracks().map((t) => t.n);
      const from = cur.indexOf(d.n);
      const tgtN = Number(d.target.dataset.customTrack);
      if (from < 0 || tgtN === d.n) return;
      cur.splice(from, 1);
      let to = cur.indexOf(tgtN);
      if (to < 0) to = cur.length - 1;
      if (d.after) to += 1;
      cur.splice(Math.max(0, Math.min(cur.length, to)), 0, d.n);
      await TrackState.reorderCustom(cur);
    });
    scrollEl.addEventListener('wheel', (e) => {
      // Ctrl / ⌘ + 滚轮 = 缩放；普通滚轮 = 横移（Shift 加速 3×）
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom * (e.deltaY > 0 ? .9 : 1/.9), e.clientX-scrollEl.getBoundingClientRect().left); return; }
      if ((e.shiftKey || scrollEl.scrollHeight <= scrollEl.clientHeight) && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        scrollEl.scrollLeft += e.deltaY * (e.shiftKey ? 3 : 1);
      }
    }, { passive: false });

    window.addEventListener('resize', layoutChanged);
  }

  function showTip(el, text) {
    hideTip();
    const t = document.createElement('div');
    t.className = 'tl-tip'; t.textContent = text;
    document.body.appendChild(t);
    const r = el.getBoundingClientRect();
    const tw = t.offsetWidth || 120, th = t.offsetHeight || 22;
    const left = clamp(r.left, 8, Math.max(8, window.innerWidth - tw - 8));
    const top = r.top > th + 10 ? r.top - th - 4 : clamp(r.bottom + 4, 8, Math.max(8, window.innerHeight - th - 8));
    t.style.left = left + 'px';
    t.style.top = top + 'px';
    window.__tlTip = t;
  }
  function hideTip() {
    if (window.__tlTip) { window.__tlTip.remove(); window.__tlTip = null; }
    // 拖拽中 showTip 会先调 hideTip，这时不能把吸附线一起收掉
    if (!dragging) hideSnapLine();
  }
  function fmtDurationFrames(f) { return (f / (MW.S.tl ? MW.S.tl.fps : 30)).toFixed(2) + 's / ' + Math.round(f) + 'f'; }
  function updateZoomLabel(){
    const el=MW.$('#tlZoomVal');
    el.textContent=zoom<.1?zoom.toFixed(3):zoom<1?zoom.toFixed(2):zoom<10?zoom.toFixed(1):String(Math.round(zoom));
    el.title=`每秒 ${el.textContent} 像素`;
  }
  const ZOOM_MIN = 0.001, ZOOM_MAX = 220, ZOOM_STEPS = 1000;
  function zoomToSlider(z) {
    const v = clamp(Number(z) || 1, ZOOM_MIN, ZOOM_MAX);
    return Math.round(clamp(Math.log(v / ZOOM_MIN) / Math.log(ZOOM_MAX / ZOOM_MIN), 0, 1) * ZOOM_STEPS);
  }
  function sliderToZoom(pos) {
    return ZOOM_MIN * Math.pow(ZOOM_MAX / ZOOM_MIN, clamp(Number(pos) || 0, 0, ZOOM_STEPS) / ZOOM_STEPS);
  }
  function setZoom(z,anchor) {
    const frame=anchor==null?null:(scrollEl.scrollLeft+anchor)/pxPerFrame();
    zoom = clamp(Number(z) || 1, ZOOM_MIN, ZOOM_MAX);
    localStorage.setItem('mw.tlZoom', zoom);
    MW.$('#tlZoom').value = String(zoomToSlider(zoom));
    updateZoomLabel();
    render();
    if(frame==null)scrollToTime(true);else scrollEl.scrollLeft=frameToX(frame)-anchor;refreshTicks?.();showViewport();refreshWindow();
  }
  function fit() {
    if (!scrollEl || !MW.S.tl || !MW.S.tl.totalFrames) return;
    const sec = MW.S.tl.totalFrames / MW.S.tl.fps;
    setZoom(Math.max(1,scrollEl.clientWidth - 90) / Math.max(1, sec));scrollEl.scrollLeft=0;showViewport();
  }

  /* ---------------- 轨道 / 开始时间：都写回剧本 ---------------- */
  /** 把一行演出指令换到某条轨道（0 = 主线）。空轨拖上去就等于新建一条轨道。 */
  // 时间轴与文本共用一条 <at>，保留同一行的其它排程参数。
  async function timing(line,key,value,label){
    const st=MW.stmtOfLine(line);if(!st || TrackState.isLocked(st.track))return;
    const a=MW.lines(), at=atBefore(a,line), tokens=at?atTokens(at.body):[];
    const info=key==='hold'?showAction(a[line-1]):null;
    const def=info?MW.ShowSyntax?.find(info.id):null;
    const timed=!!(info && def && def.timing==='timed');
    let nextAt=null, changed=null;
    if(key==='track') nextAt=atTrack(tokens,value);
    else if(key==='hold'){
      const frames=clamp(Math.round(Number(value)),1,2160000);
      if(timed){
        const cur=showTime(a[line-1])||{start:0,dur:frames};
        changed=setShowTime(a[line-1],cur.start,frames);
        const hasHold=tokens.some(tok=>{const eq=MW.ShowSyntax?.splitEq(tok);const k=eq?eq[0].trim():'';return k==='time'||k==='时间'||k==='duration'||k==='时长';});
        if(hasHold) nextAt=atDuration(tokens,frames);
      } else nextAt=atDuration(tokens,frames);
    }
    let index=line, delta=0, removedLine=0;
    const atIdx=at?at.idx:line-1, atLineNo=atIdx+1;
    await MW.mutateScript(arr=>{
      if(changed!=null) arr[line-1]=changed;
      if(nextAt){
        if(nextAt.length){
          const text='<at>:'+nextAt.join(',');
          if(at) arr[atIdx]=text;
          else { arr.splice(atIdx,0,text); delta=1; index++; }
        } else if(at){
          arr.splice(atIdx,1); delta=-1; removedLine=atLineNo; index--;
        }
      }
      MW.S.selection.line=index;
    },label,{
      relocate:n=>{
        if(delta===1)return n>=atLineNo?n+1:n;
        if(delta===-1)return n===removedLine?0:n>removedLine?n-1:n;
        return n;
      },
      afterApply:key==='hold'?()=>{
        const doc=MW.S.doc;if(!doc)return;
        const ovs=doc.overrides=doc.overrides||{lines:{}};
        ovs.lines=ovs.lines||{};
        const dur=clamp(Math.round(Number(value)),1,2160000);
        const prevOv=ovs.lines[String(index)]||{};
        ovs.lines[String(index)]={...prevOv,duration:dur};
        MW.S.ui.dirty=true;
        MW.emit('overrides',{line:index});
      }:undefined,
    });
    MW.selectLine(index,{seek:false});
  }
  function setLineTrack(line,track){
    if(track>TRACK_LIMIT || TrackState.isLocked(track)) return MW.toast('目标轨道无法编辑','warn');
    return timing(line,'track',track||null,'修改轨道');
  }
  /** PR 的 Alt 拖拽复制：保留原片段不动，在目标时间/轨道生成一份新片段（带独立覆盖层和排程）。 */
  async function duplicateClipLineAt(line, opts = {}) {
    const st = MW.stmtOfLine(line);
    if (!st) throw new Error('找不到源片段');
    const raw = MW.getLine(line) || '';
    if (!raw.trim() || raw.trim().startsWith('#')) throw new Error('该片段不支持复制');
    if (TrackState.isLocked(st.track)) throw new Error('源轨道已锁定，无法复制');
    const wantTrack = opts.track != null ? Number(opts.track) : st.track;
    if (TrackState.isLocked(wantTrack)) throw new Error('目标轨道已锁定，无法复制');
    const tl = MW.S.tl, all = MW.lines();
    const info = showAction(raw), def = info ? MW.ShowSyntax?.find(info.id) : null;
    const timedShow = !!(info && def && def.timing === 'timed');
    const cur = timedShow ? showTime(raw) : null;
    const delta = Math.round(Number(opts.delta) || 0);
    const block = st.block == null ? null : ((tl.blocks || [])[st.block]);
    let anchorStart = block ? block.start : 0;
    if (!block) {
      const stmts = tl.stmts || [];
      for (let n = line - 1; n >= 1; n--) {
        const s = stmts[n - 1];
        if (s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
      }
    }
    const wantStart = Math.max(anchorStart, Math.round(st.start + delta));
    // 副本插在源行后面：源行若本身推进主线，副本的 <at> 基准就是源行起点；否则沿用源行的基准。
    const copyAnchor = block ? block.start : (st.advances && st.frames > 0 ? st.start : anchorStart);
    const offset = Math.max(0, wantStart - copyAnchor);
    const ovSrc = MW.clone ? MW.clone(MW.getOv(line)) : JSON.parse(JSON.stringify(MW.getOv(line) || {}));
    const dur = Math.max(1, timedShow ? (cur ? cur.dur : (st.frames || 1)) : (Number(ovSrc.duration) || st.frames || Math.max(1, st.end - st.start)));
    let copyRaw = MW.copyScriptLine(raw);
    if (timedShow && cur) copyRaw = setShowTime(copyRaw, offset, dur);
    const at = atBefore(all, line), tokens = at ? atTokens(at.body) : [];
    let nextAt = atTime(tokens, offset, dur);
    // 片段副本固定落在目标轨道（含明确 track=0，避免被自动分到并行轨）。
    nextAt = nextAt.filter((tok) => {
      const eq = MW.ShowSyntax?.splitEq(tok); const key = eq ? eq[0].trim() : '';
      return key !== 'track' && key !== '轨道';
    });
    nextAt.push('track=' + (wantTrack || 0));
    const atLine = '<at>:' + nextAt.join(',');
    const newLineNo = line + 2;
    await MW.mutateScript((arr) => {
      arr.splice(line, 0, atLine, copyRaw);
    }, '复制片段', {
      select: newLineNo,
      relocate: (n) => n > line ? n + 2 : n,
      afterApply: () => {
        if (ovSrc.fade) ovSrc.fade = { ...ovSrc.fade };
        delete ovSrc.id;
        if (ovSrc.fade) delete ovSrc.fade.id;
        MW.cloneLineOverrideTo(newLineNo, ovSrc);
        selectedClip = { line: newLineNo, lane: opts.lane || (selectedClip && selectedClip.lane) || '', cue: null };
        timelineActive = true;
      },
    });
    MW.selectLine(newLineNo, { seek: false });
    render();
    return newLineNo;
  }
  function copySelectedClip() {
    if (!selectedClip) return MW.toast('请先在时间轴选中一个片段', 'warn');
    const line = Number(selectedClip.line);
    const raw = MW.getLine(line) || '';
    if (!raw.trim() || raw.trim().startsWith('#')) return MW.toast('该片段不支持复制', 'warn');
    const span = lineTimeSpan(line) || selectedTimeSpan();
    const ov = MW.clone ? MW.clone(MW.getOv(line)) : JSON.parse(JSON.stringify(MW.getOv(line) || {}));
    clipClipboard = {
      raw, ov,
      frames: span ? Math.max(1, span.end - span.start) : 30,
      track: span && span.stmt ? (span.stmt.track || 0) : (span && span.cue ? (span.cue.track || 0) : 0),
      lane: selectedClip.lane || '',
    };
    MW.toast('已复制片段 · Ctrl+V 粘贴到播放头', 'ok', 1600);
  }
  async function pasteTimelineClip() {
    if (!clipClipboard) return MW.toast('时间轴剪贴板是空的，先选中片段按 Ctrl+C', 'warn');
    const tl = MW.S.tl;
    if (!tl) return MW.toast('时间轴还没准备好', 'warn');
    const target = Math.max(0, Math.round(MW.S.time));
    const wantTrack = Number(clipClipboard.track) || 0;
    if (TrackState.isLocked(wantTrack)) return MW.toast('目标轨道已锁定，无法粘贴', 'warn');
    const data = clipClipboard;
    const stmts = tl.stmts || [];
    const main = stmts.filter((s) => s.block == null && s.advances && s.frames > 0 && s.start <= target).at(-1);
    const block = (tl.blocks || []).find((b) => !b.background && b.start <= target && target < b.end);
    let insertAt, anchor;
    if (block) { insertAt = block.firstLine; anchor = block.start; }
    else if (main) { insertAt = main.line; anchor = main.start; }
    else { insertAt = 0; anchor = 0; }
    const offset = Math.max(0, target - anchor);
    const info = showAction(data.raw), def = info ? MW.ShowSyntax?.find(info.id) : null;
    const timedShow = !!(info && def && def.timing === 'timed');
    const cur = timedShow ? showTime(data.raw) : null;
    const dur = Math.max(1, Number(data.ov?.duration) || (timedShow ? (cur ? cur.dur : 1) : (data.frames || 1)));
    let copyRaw = MW.copyScriptLine(data.raw);
    if (timedShow && cur) copyRaw = setShowTime(copyRaw, offset, dur);
    const atLine = '<at>:time=(' + offset + ',' + (offset + dur) + '),track=' + (wantTrack || 0);
    const newLineNo = insertAt + 2;
    await MW.mutateScript((arr) => {
      arr.splice(insertAt, 0, atLine, copyRaw);
    }, '粘贴片段', {
      select: newLineNo,
      relocate: (n) => n > insertAt ? n + 2 : n,
      afterApply: () => {
        const ov = MW.clone ? MW.clone(data.ov) : JSON.parse(JSON.stringify(data.ov || {}));
        if (ov.fade) ov.fade = { ...ov.fade };
        delete ov.id;
        if (ov.fade) delete ov.fade.id;
        MW.cloneLineOverrideTo(newLineNo, ov);
        selectedClip = { line: newLineNo, lane: data.lane || '', cue: null };
        timelineActive = true;
      },
    });
    MW.selectLine(newLineNo, { seek: false });
    render();
    MW.toast('已粘贴片段到播放头', 'ok', 1600);
    return newLineNo;
  }
  function trimLine(line,frames){return timing(line,'hold',clamp(Math.round(frames),1,2160000),'裁剪片段');}

  /** 左边缘裁剪：非前进/视频/分轨可直接写 <at> 偏移；主线前进句用等待补偿保持其它片段起点不变。 */
  async function trimClipLeft(line, startFrame, frames) {
    const st = MW.stmtOfLine(line);
    if (!st || TrackState.isLocked(st.track)) return;
    const wantStart = Math.max(0, Math.round(startFrame));
    const wantFrames = clamp(Math.round(frames), 1, 2160000);
    const raw0 = MW.getLine(line) || '';
    const all = MW.lines();
    const info = showAction(raw0), def = info ? MW.ShowSyntax?.find(info.id) : null;
    const timedShow = !!(info && def && def.timing === 'timed');
    const mainAdv = !timedShow && st.advances && st.block == null && (st.track === 0 || st.track == null);
    let targetLine = line, added = 0;
    if (mainAdv && wantStart >= st.start) {
      const gap = Math.max(0, wantStart - st.start);
      const at = atBefore(all, line), tokens = at ? atTokens(at.body) : [];
      const keep = tokens.filter(tok => { const eq=MW.ShowSyntax?.splitEq(tok); const k=eq?eq[0].trim():''; return k && !['time','时间','duration','时长','hold','持续帧数'].includes(k); });
      const atText = '<at>:duration=' + wantFrames + (keep.length ? ',' + keep.join(',') : '');
      const atLine = at ? at.idx + 1 : 0;
      added = (atLine ? 0 : 1) + (gap > 0 ? 1 : 0);
      targetLine = line + added;
      await MW.mutateScript((arr) => {
        if (atLine) arr[atLine - 1] = atText; else arr.splice(line - 1, 0, atText);
        if (gap > 0) arr.splice(line - 1 + (atLine ? 0 : 1), 0, '<wait>:' + gap);
      }, '裁切片段', {
        select: targetLine,
        relocate: (n) => (n >= line ? n + added : n),
        afterApply: () => {
          const ovs = (MW.S.doc.overrides = MW.S.doc.overrides || { lines: {} });
          ovs.lines = ovs.lines || {};
          const prev = ovs.lines[String(targetLine)] || {};
          ovs.lines[String(targetLine)] = { ...prev, duration: wantFrames };
          MW.S.ui.dirty = true;
          MW.emit('overrides', { line: targetLine });
        },
      });
      selectedClip = { ...(selectedClip || {}), line: targetLine, cue: null };
      MW.selectLine(targetLine, { seek: false });
      MW.seekFrame(wantStart, { select: false });
      render();
      return;
    }
    const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
    const block = st.block == null ? null : (MW.S.tl.blocks || [])[st.block];
    let anchorStart = block ? block.start : 0;
    if (!block) {
      for (let n = line - 1; n >= 1; n--) {
        const s = stmts[n - 1];
        if (s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
      }
    }
    const offset = Math.max(0, wantStart - anchorStart);
    const at = atBefore(all, line), tokens = at ? atTokens(at.body) : [];
    const nextAt = atTime(tokens, offset, wantFrames);
    const atLine = at ? at.idx + 1 : 0;
    added = atLine ? 0 : 1;
    targetLine = line + added;
    const changed = timedShow ? setShowTime(raw0, offset, wantFrames) : null;
    await MW.mutateScript((arr) => {
      if (changed != null) arr[line - 1] = changed;
      const text = '<at>:' + nextAt.join(',');
      if (atLine) arr[atLine - 1] = text; else arr.splice(line - 1, 0, text);
    }, '裁切片段', {
      select: targetLine,
      relocate: (n) => (n >= line ? n + added : n),
      afterApply: () => {
        const ovs = (MW.S.doc.overrides = MW.S.doc.overrides || { lines: {} });
        ovs.lines = ovs.lines || {};
        const prev = ovs.lines[String(targetLine)] || {};
        ovs.lines[String(targetLine)] = { ...prev, duration: wantFrames };
        MW.S.ui.dirty = true;
        MW.emit('overrides', { line: targetLine });
      },
    });
    selectedClip = { ...(selectedClip || {}), line: targetLine, cue: null };
    MW.selectLine(targetLine, { seek: false });
    MW.seekFrame(wantStart, { select: false });
    render();
  }
  /** 把一行往后/往前挪 delta 帧：在它前面维护一行 <at>（内核按「上一句的起点 + N」排时间） */
  async function moveLineStart(line, delta) {
    const st = MW.stmtOfLine(line);
    if (!st || TrackState.isLocked(st.track)) return;
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
    const block = st.block == null ? null : (MW.S.tl.blocks || [])[st.block];
    let anchorStart = block ? block.start : 0;
    for (let n = line - 1; n >= 1; n--) {
      const s = stmts[n - 1];
      if (!block && s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
    }
    const want = Math.max(anchorStart, Math.round(st.start + delta));
    const offset = want - anchorStart;
    const all = MW.lines(), at = atBefore(all, line), tokens = at ? atTokens(at.body) : [];
    const raw = MW.getLine(line) || '';
    const info = showAction(raw), def = info ? MW.ShowSyntax?.find(info.id) : null;
    const timedShow = !!(info && def && def.timing === 'timed');
    const cur = timedShow ? showTime(raw) : null;
    const dur = timedShow ? (cur ? cur.dur : (st.frames || 0)) : null;
    const nextAt = atTime(tokens, offset, dur);
    const atLine = at ? at.idx + 1 : 0;
    const changed = timedShow ? setShowTime(raw, offset, dur || 0) : null;
    await MW.mutateScript((a) => {
      if (changed != null) a[line - 1] = changed;
      const text = '<at>:' + nextAt.join(',');
      if (atLine) a[atLine - 1] = text; else a.splice(line - 1, 0, text);
    }, '移动片段', {
      select: line + (atLine ? 0 : 1),
      relocate: n => atLine ? n : (n >= line ? n + 1 : n),
    });
    MW.seekFrame(want, { select: false });
    MW.toast(`片段移到 ${(want / fps).toFixed(2)} 秒`, 'ok', 1800);
  }

  /* ---------------- 加视频 ---------------- */
  function openAddVideo(preferred='video.bg', existing='') {
    if (!MW.S.doc) return;
    if (MW.S.ui.previewDoc) return MW.toast('请先退出示例预览', 'warn');
    if (!MW.Perf) return MW.toast('演出台还没装好', 'warn');
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const modes = [['video.bg', '背景视频', '铺满背景，剧情照常继续'], ['video.play', '整屏播放', '占满画面，剧情停下来'], ['video.insert', '画中画', '角落里放一小块，剧情照常']];
    const scaleOpts = [['0.3', '小'], ['0.5', '中'], ['0.75', '大']];
    MW.Dialogs.open({
      title: '加视频', eyebrow: '时间轴',
      body: `<div class="form-grid">
        <div class="field"><label>怎么放</label><div class="seg seg-mini" id="vdMode" role="group" aria-label="视频方式">${modes.map(([id, n], i) => `<button data-vmode="${id}" class="${i === 0 ? 'active' : ''}" aria-pressed="${i === 0}">${n}</button>`).join('')}</div></div>
        <div class="field"><label for="vdFile">本地视频</label><input type="file" class="input" id="vdFile" accept=".mp4,.m4v,.webm,.mov,.mkv"></div>
        <div class="field"><label for="vdSrc">或用已有素材</label><input type="text" class="input" id="vdSrc" placeholder="选择素材或输入路径" list="vdList"><datalist id="vdList"></datalist></div>
        <div class="field"><label>时长（秒）</label><div class="row"><input type="number" class="input" id="vdSec" value="5" min="0.1" max="36000" step="0.1"><button class="btn small ghost" id="vdProbe" title="用 ffprobe 量一下视频多长">量一下</button></div></div>
        <div class="field" id="vdScaleWrap" hidden><label>画中画大小</label><div class="seg seg-mini" id="vdScale" role="group" aria-label="画中画大小">${scaleOpts.map(([v, n], i) => `<button data-vscale="${v}" class="${i === 1 ? 'active' : ''}" aria-pressed="${i === 1}">${n}</button>`).join('')}</div></div>
        <div class="field"><label>声音</label><div class="row"><input type="range" id="vdVol" min="0" max="100" step="5" value="0"><span class="val mono" id="vdVolVal">静音</span></div></div>
        <div class="field"><label>静音</label><label class="vd-mute"><input type="checkbox" id="vdMute"> 拖入时间轴后始终静音</label></div>
        <div class="field"><label for="vdLoopMode">循环方式</label><select class="select" id="vdLoopMode"><option value="0">不循环（播一遍）</option><option value="1">从头循环</option><option value="2">倒退循环（播完倒放再正放）</option></select></div>
      </div>
      <div class="form-grid"><div class="field"><label for="vdIn">素材入点（秒）</label><input class="input" type="number" id="vdIn" value="0" min="0" step="0.1"></div>
      <div class="field"><label for="vdRate">播放速度</label><select class="select" id="vdRate">${[.25,.5,.75,1,1.25,1.5,2,3,4].map(n=>`<option value="${n}" ${n===1?'selected':''}>${n}×</option>`).join('')}</select></div></div>
      <div class="form-note" id="vdNote">背景视频不占剧情时间；整屏视频会占时间（剧情停下等它播完）；画中画也不占。</div>
      <div class="form-note" id="vdLoopNote" style="margin-top:6px">不循环=播一遍；从头循环=播完从头重播；倒退循环=播到末尾倒放再正放往复。选循环后片段可在时间轴上无限拉长。</div>`,
      footer: '<div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="vdOk">插入视频</button></div>',
      mount(box) {
        let mode = 'video.bg', loopMode = '1', scale = '0.5', mute = false;
        const $ = (s) => box.querySelector(s);
        const sec = $('#vdSec'), vol = $('#vdVol'), volVal = $('#vdVolVal');
        const source = $('#vdSrc'), fileInput = $('#vdFile'), ok = $('#vdOk');
        const loopSel = $('#vdLoopMode'), muteBox = $('#vdMute');
        source.value=existing;
        const applyPrefs = (prefs) => {
          if (!prefs) return;
          loopMode = prefs.loop; mute = !!prefs.mute;
          loopSel.value = loopMode;
          muteBox.checked = mute;
        };
        const prefsFor = async (p) => {
          if (!p) return;
          const prefs = await videoAssetPrefsAsync(p, String(p).split(/[\/]/).pop());
          if (source.value.trim() === p || (!source.value.trim() && !fileInput.files[0])) applyPrefs(prefs);
        };
        prefsFor(existing);
        source.addEventListener('change', () => prefsFor(source.value.trim()));
        let loading = false;
        source.addEventListener('input', () => { fileInput.value = ''; });
        fileInput.onchange = () => {
          const file = fileInput.files[0];
          if (!file) return;
          source.value = '';
          const video = document.createElement('video');
          const url = URL.createObjectURL(file);
          const done = () => { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); };
          video.preload = 'metadata';
          video.onloadedmetadata = () => { if (fileInput.files[0] === file && Number.isFinite(video.duration)) sec.value = String(Math.max(.1, Math.round(video.duration * 10) / 10)); done(); };
          video.onerror = () => { if (fileInput.files[0] === file) MW.toast('浏览器无法读取此编码，推荐 MP4（H.264）或 WebM', 'warn'); done(); };
          video.src = url;
        };
        const paintVol = () => { volVal.textContent = Number(vol.value) ? vol.value : '静音'; const p = Number(vol.value) + '%'; vol.style.setProperty('--fill', p); };
        paintVol();
        vol.oninput = paintVol;
        box.querySelectorAll('[data-vmode]').forEach((b) => b.onclick = () => {
          mode = b.dataset.vmode;
          box.querySelectorAll('[data-vmode]').forEach((x) => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on); });
          $('#vdScaleWrap').hidden = mode !== 'video.insert';
          $('#vdNote').textContent = mode === 'video.play'
            ? '整屏视频插在当前句前，剧情顺延；背景和画中画则从播放头精确开始。'
            : mode === 'video.bg' ? '背景视频不占剧情时间，剧情照常往下走；可以循环。' : '画中画不占剧情时间，放在画面角落，剧情照常。';
        });
        box.querySelectorAll('[data-vscale]').forEach((b) => b.onclick = () => {
          scale = b.dataset.vscale;
          box.querySelectorAll('[data-vscale]').forEach((x) => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on); });
        });
        loopSel.onchange = () => { loopMode = loopSel.value; };
        muteBox.onchange = () => { mute = !!muteBox.checked; if (mute) { vol.value = '0'; paintVol(); } };
        box.querySelector(`[data-vmode="${modes.some(([k])=>k===preferred)?preferred:'video.bg'}"]`)?.click();
        // 工程目录里的视频列出来当候选
        MW.api.perfVideos().then((r) => {
          const list = r.videos || [];
          $('#vdList').innerHTML = list.map((v) => `<option value="${esc(v.path)}">${esc(v.name)}${v.mb != null ? ' · ' + v.mb + ' MB' : ''}</option>`).join('');
        }).catch(() => {});
        $('#vdProbe').onclick = async () => {
          const src = $('#vdSrc').value.trim();
          if (!src) return MW.toast('先选视频', 'warn');
          try {
            const r = await MW.api.perfProbe(src, fps);
            if (r.seconds) { sec.value = String(Math.round(r.seconds * 10) / 10); MW.toast(`视频长 ${r.seconds.toFixed(1)} 秒`, 'ok'); }
            else MW.toast(r.available ? '量不出时长，按填的秒数来' : '没有 ffprobe，按填的秒数来', 'warn', 2600);
          } catch (e) { MW.toast(e.message, 'err'); }
        };
        ok.onclick = async () => {
          if (loading) return;
          let src = source.value.trim();
          const file = fileInput.files[0];
          const seconds = Number(sec.value);
          if (!src && !file) return MW.toast('先选视频文件', 'warn');
          if (!Number.isFinite(seconds) || seconds < .1 || seconds > 36000) return MW.toast('请填写 0.1 到 36000 秒', 'warn');
          const doc = MW.S.doc, head=MW.S.time, selection=MW.S.selection.line;
          MW.pause();
          loading = true; ok.disabled = true;
          try {
            if (file) {
              ok.textContent = '正在复制视频…';
              src = await MW.VideoLibrary.upload(file);
              fileInput.value = ''; source.value = src;
            }
            if (!ok.isConnected || !box.closest('.open') || MW.S.doc !== doc) return;
            const params = { src, in:String(clamp(Number($('#vdIn').value),0,36000)), rate:$('#vdRate').value, dur: String(Math.max(1, Math.round(seconds * fps))), loop: loopMode, volume: mute ? '0' : String(Number(vol.value)) };
            if (mute) params.mute = '1';
            if (mode === 'video.insert') Object.assign(params, { scale, x:'1500', y:'300' });
            // 视频资产在普通模式视频页保存过「超级键」时，新插入的引用自动带上同一套抠像参数。
            try {
              let videos = MW.VideoLibrary?.videos?.() || [];
              const findVideo = (list) => list.find(v => v.path === src) || list.find(v => v.name === String(src).split(/[\/]/).pop());
              let asset = findVideo(videos);
              if (!asset) {
                const r = await MW.api.perfVideos();
                videos = r.videos || [];
                asset = findVideo(videos);
              }
              Object.assign(params, videoKeyScriptParams(asset?.superkey));
            } catch (_) {}
            const stmts=MW.S.tl.stmts;
            const main=stmts.filter(s=>s.block==null && s.advances && s.frames>0 && s.start<=head).at(-1);
            const block=MW.S.tl.blocks?.find(b=>!b.background && b.start<=head && head<b.end);
            // 三种视频都按播放头定位：挂在当前主线片段之后，用偏移时间落进它内部（内核会把等待/剧情段
            // 在视频处切开再续上，不再依赖可能过期的 selection，也不会把第二次插入甩到时间轴末尾）。
            let at;
            if (block) {
              at=block.firstLine; params.at=String(Math.max(0,head-block.start));
            } else if (main) {
              const off=Math.max(0,head-main.start);
              params.at=String(off);
              if (off===0) {
                // 播放头正好在主线片段开头：插到该片段（连同它前面的 <at> 排程）之前，
                // 偏移 0 的定时视频才会从这一刻开始，而不是被排到该片段结束之后。
                let beforeLine=main.line;
                while(beforeLine>1 && /^\s*<at>:/i.test(MW.getLine(beforeLine-1)||'')) beforeLine--;
                at=Math.max(0,beforeLine-1);
              } else at=main.line;
            } else {
              const ip=insertionPoint(head);
              at=Math.max(0,ip.beforeLine-1); params.at=String(Math.max(0,head));
            }
            const { line } = await MW.api.perfRender(mode, params);
            if (!ok.isConnected || !box.closest('.open') || MW.S.doc!==doc) return;
            MW.Dialogs.close();
            await MW.mutateScript(a=>{a.splice(at,0,line)},'加视频',{select:at+1});
            const inserted=MW.stmtOfLine(at+1);MW.selectLine(at+1);
            if(MW.S.mode==='stage') MW.Perf.editLine(at+1);
            if(MW.S.mode==='avg') MW.AVG.enter();
            MW.toast(inserted ? '已插入视频 · Ctrl+Z 可撤销' : '没有插入视频', inserted ? 'ok' : 'warn');
          } catch (e) { MW.toast(e.message, 'warn'); }
          finally { loading = false; ok.disabled = false; ok.textContent = '插入视频'; }
        };
      },
    });
  }

  MW.Timeline = {
    init, render, tick, setZoom, fit, enterSequence, layoutChanged, rulerWindow, openAddVideo, trimLine, moveLineStart, setLineTrack,
    TrackState,
    splitSelectedClip, deleteSelectedClip, addEditAtPlayhead,
    markers: markersOf, addMarkerAt, jumpToMarker, jumpMarker, editMarker, updateMarker, removeMarker,
    quickJump, openClipEditor, registerLaneProvider,
    toolRail: toolRailCtrl,
    get zoom() { return zoom; },
  };
})();