/* 摸工坊 · 前端内核（状态 / API / 剧本编辑 / 撤销 / 诊断） */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});

  /* ---------------- 工具 ---------------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
  const uid = (() => { let i = 0; return (p = 'x') => `${p}${++i}`; })();
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const pad2 = (n) => String(n).padStart(2, '0');

  function fmtTime(frames, fps = 30, withFrames = false) {
    frames = Math.max(0, frames || 0);
    const total = frames / fps;
    const m = Math.floor(total / 60), s = total % 60;
    const base = `${pad2(m)}:${s.toFixed(2).padStart(5, '0')}`;
    return withFrames ? `${base} · ${Math.round(frames)}f` : base;
  }
  function fmtDur(frames, fps = 30) {
    const sec = frames / fps;
    return sec >= 60 ? `${Math.floor(sec / 60)}分${(sec % 60).toFixed(0)}秒` : `${sec.toFixed(1)}s`;
  }
  function niceName(s) { return String(s || '').replace(/^bg:/, '').replace(/\.[a-z]+$/i, ''); }

  MW.$ = $; MW.$$ = $$; MW.clamp = clamp; MW.esc = esc; MW.clone = clone;
  MW.uid = uid; MW.debounce = debounce; MW.fmtTime = fmtTime; MW.fmtDur = fmtDur; MW.niceName = niceName;

  /* ---------------- 事件 ---------------- */
  const handlers = new Map();
  MW.on = (name, fn) => { (handlers.get(name) || handlers.set(name, []).get(name)).push(fn); };
  MW.emit = (name, data) => { (handlers.get(name) || []).forEach((fn) => { try { fn(data); } catch (e) { console.error('[event]', name, e); } }); };

  /* ---------------- 全局状态 ---------------- */
  const S = (MW.S = {
    ready: false,
    doc: null, tl: null, summary: null, catalog: null, projects: [], server: null,
    source: null, episodes: [], avg: null,
    diags: { errors: [], warnings: [] },
    // 简易模式已移除；老用户 localStorage 里残留的 simple 迁移为 normal
    mode: (() => { const m = localStorage.getItem('mw.mode'); return (m === 'simple' ? 'normal' : m) || 'normal'; })(),
    selection: { line: 0 },
    time: 0, playing: false, speed: 1, loop: false,
    sound: localStorage.getItem('mw.sound') !== '0', volume: Number(localStorage.getItem('mw.volume') || 0.7),
    tts: localStorage.getItem('mw.tts') === '1',   // 对白语音朗读（浏览器 SpeechSynthesis），默认关，避免突然出声
    view: { grid: false, safe: false, subtitles: false, full: false, quality: 'preview', zoom: 1 },
    ui: {
      libTab: 'cast', inspTab: 'content', dock: 'script',
      dockH: 196, tlH: 238, timelineMode: 'normal', focusInsp: false,
      snap: true, ripple: false, filterIssues: false, search: '',
      compileBusy: false, compileMs: 0, compileError: null,
      dirty: false, saving: false, lastSaved: 0, saveError: null,
      previewDoc: false,        // true = 舞台上现在是演出台的示例画面，不是用户的工程
      assistantOpen: false, startedAt: Date.now(),
    },
    undo: [], redo: [],
    _seq: 0,
  });

  /* ---------------- API ---------------- */
  function baseURL() {
    if (location.protocol === 'file:') return localStorage.getItem('mw.api') || 'http://127.0.0.1:8787';
    return '';
  }
  // 演出台的「示例画面」只是临时换上来看的：这时候绝不能把示例当成用户的工程存盘或导出
  const WRITE_API = /^\/api\/(project\/(save|pack|delete)|rgpj\/save|export|import|rename|remap|fix|video-to-mp4|encode|frame-manifest)\b/;
  async function request(path, body, timeout = 20000) {
    if (S.ui.previewDoc && WRITE_API.test(path)) {
      const err = new Error('正在看示例画面，不能保存或导出。先切回「我的画面」');
      err.status = 409;
      throw err;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(baseURL() + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      });
      const text = await res.text();
      let json;
      try { json = text ? JSON.parse(text) : {}; } catch { throw new Error(`服务返回了非 JSON（HTTP ${res.status}）`); }
      if (!res.ok || json.ok === false) {
        const err = new Error((json.error && (json.error.message || json.error.code)) || `HTTP ${res.status}`);
        err.payload = json; err.status = res.status;
        throw err;
      }
      return json;
    } finally { clearTimeout(timer); }
  }
  const API = (MW.api = {
    health: () => request('/api/health', undefined, 5000),
    bootstrap: () => request('/api/bootstrap'),
    compile: (doc) => request('/api/compile', { doc }, 30000),
    save: (name, doc) => request('/api/project/save', { name, doc }, 30000),
    load: (name) => request('/api/project/load?name=' + encodeURIComponent(name), undefined, 15000),
    projects: () => request('/api/projects'),
    exportDoc: (doc, format, compat) => request('/api/export', { doc, format, compat: !!compat }, 30000),
    rename: (doc, kind, old, newName, opts) => request('/api/rename', {
      doc, kind, old, new: newName,
      mediaType: (opts && opts.mediaType) || '', charName: (opts && opts.charName) || '',
    }, 20000),
    snippets: (before, after) => request('/api/snippets', { before, after }, 8000),
    importEcho: (payload) => request('/api/import', { kind: 'echo', ...payload }, 20000),
    importLog: (text, format) => request('/api/import', { kind: 'log', text, format: format || 'auto' }, 20000),
    importXlsx: (b64) => request('/api/import', { kind: 'xlsx', data: b64 }, 30000),
    workshopList: () => request('/api/workshop/list', {}, 15000),
    workshopPublish: (name, doc, meta) => request('/api/workshop/publish', { name, doc, meta }, 20000),
    workshopApply: (id) => request('/api/workshop/apply', { id }, 15000),
    workshopDelete: (id) => request('/api/workshop/delete', { id }, 15000),
    remap: (oldRgl, newRgl, overrides) => request('/api/remap', { oldRgl, newRgl, overrides }, 15000),
    assistant: (message, doc, line) => request('/api/assistant', { message, doc, line }, 20000),
    mcp: (payload) => request('/api/mcp', payload, 20000),
    rgpjOpen: (path, episode) => request('/api/rgpj/open', { path, episode }, 60000),
    rgpjSave: (doc, episode) => request('/api/rgpj/save', { doc, episode }, 60000),
    episodes: () => request('/api/episodes', undefined, 10000),
    ffmpeg: () => request('/api/ffmpeg', undefined, 10000),
    media: () => request('/api/media', undefined, 15000),
    mediaCheck: () => request('/api/media/check', undefined, 15000),
    mediaScan: (dir, names) => request('/api/media/scan?dir=' + encodeURIComponent(dir) + '&names=' + encodeURIComponent((names || []).join('|')), undefined, 30000),
    projectPack: (doc) => request('/api/project/pack', { doc }, 240000),
    convertMP4: (webmB64) => request('/api/video-to-mp4', { webm: webmB64 }, 120000),
    // 演出台：效果目录、剧本行生成 / 解析、预设与指令的存取、视频时长探测——规则都在内核
    perfCatalog: () => request('/api/perf/catalog', undefined, 15000),
    perfRender: (id, params) => request('/api/perf/render', { id, params }, 8000),
    perfParse: (lines) => request('/api/perf/parse', { lines }, 8000),
    perfSave: (item) => request('/api/perf/save', { item }, 8000),
    perfDelete: (id) => request('/api/perf/delete', { id }, 8000),
    perfProbe: (path, fps) => request('/api/perf/probe', { path, fps }, 20000),
    perfVideos: () => request('/api/perf/videos', undefined, 15000),
    sample: () => request('/api/sample', undefined, 15000),
  });

  /** 素材地址：绝对路径 / @/ 相对路径统一走本地只读通道；短键仍用演示素材 */
  MW.assetURL = (key) => {
    if (!key) return '';
    const k = String(key);
    if (/^(https?:|data:|blob:)/i.test(k)) return k;
    if (/^[A-Za-z]:[\\/]/.test(k) || k.startsWith('/') || k.startsWith('@/')) {
      return '/api/asset?path=' + encodeURIComponent(k.replace(/\\/g, '/'));
    }
    if (/\.(png|jpe?g|webp|gif)$/i.test(k)) return '/api/asset?path=' + encodeURIComponent(k);
    return 'assets/portraits/' + k + '.png';
  };
  MW.isFilePath = (key) => /^[A-Za-z]:[\\/]/.test(String(key || '')) || String(key || '').startsWith('@/');

  /* ---------------- 文档操作 ---------------- */
  const lines = () => (S.doc ? S.doc.rgl.split('\n') : []);
  const setLines = (arr) => { if (S.doc) S.doc.rgl = arr.join('\n'); };
  MW.lines = lines;
  MW.getLine = (n) => lines()[n - 1] || '';

  MW.segmentOfLine = (line) => S.tl && S.tl.segments.find((s) => s.line === line && s.frames > 0) || (S.tl && S.tl.segments.find((s) => s.line === line)) || null;
  /** 某一行指令在时间轴上的起止（叠加在别的指令上的演出没有自己的画面段，也能查到） */
  MW.stmtOfLine = (line) => (S.tl && S.tl.stmts ? S.tl.stmts[line - 1] || null : null);
  // 「占时间的段」下标表：换了一次编译结果才重算，之后每帧二分查找，不再整表扫描（长工程不卡）
  let realIdx = null, realFor = null;
  MW.segAt = (frame) => {
    if (!S.tl || !S.tl.segments.length) return null;
    const segs = S.tl.segments;
    if (realFor !== S.tl) {
      realFor = S.tl;
      realIdx = [];
      for (let i = 0; i < segs.length; i++) if (segs[i].frames > 0) realIdx.push(i);
    }
    if (!realIdx.length) return null;
    let lo = 0, hi = realIdx.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (segs[realIdx[mid]].start > frame) hi = mid; else lo = mid + 1; }
    return segs[realIdx[Math.max(0, lo - 1)]] || segs[realIdx[0]];
  };
  MW.segIndex = (seg) => (seg ? seg.index : -1);
  MW.segByIndex = (i) => (S.tl ? S.tl.segments[i] : null);

  function pushUndo(label) {
    if (!S.doc) return;
    S.undo.push({ doc: clone(S.doc), time: S.time, sel: S.selection.line, label: label || '编辑', at: Date.now() });
    if (S.undo.length > 60) S.undo.shift();
    S.redo.length = 0;
    S.ui.dirty = true;
    MW.emit('history');
  }
  function undo() {
    if (!S.undo.length) return MW.toast('没有可撤销的操作', 'warn');
    const cur = { doc: clone(S.doc), time: S.time, sel: S.selection.line, label: '当前', at: Date.now() };
    const prev = S.undo.pop();
    S.redo.push(cur);
    S.doc = prev.doc;
    S.time = prev.time || 0;
    S.selection.line = prev.sel || 0;
    S.ui.dirty = true;
    MW.emit('doc');
    MW.emit('history');
    MW.scheduleCompile(30);
    MW.toast(`已撤销：${prev.label}`);
  }
  function redo() {
    if (!S.redo.length) return MW.toast('没有可重做的操作', 'warn');
    const cur = { doc: clone(S.doc), time: S.time, sel: S.selection.line, label: '撤销点', at: Date.now() };
    const next = S.redo.pop();
    S.undo.push(cur);
    S.doc = next.doc;
    S.selection.line = next.sel || 0;
    S.ui.dirty = true;
    MW.emit('doc');
    MW.emit('history');
    MW.scheduleCompile(30);
    MW.toast('已重做');
  }
  MW.undo = undo; MW.redo = redo;
  MW.mark = pushUndo;

  /** 结构性修改（行数可能变化）：迁移覆盖层后编译 */
  async function mutateScript(fn, label, opts = {}) {
    const old = S.doc.rgl;
    const arr = lines();
    const result = fn(arr);
    const newRgl = (result || arr).join('\n');
    if (newRgl === old) { MW.scheduleCompile(0); return; }
    pushUndo(label);
    S.doc.rgl = newRgl;
    S.ui.dirty = true;
    if (old.split('\n').length !== newRgl.split('\n').length) {
      try {
        const r = await API.remap(old, newRgl, S.doc.overrides);
        if (r && r.overrides) S.doc.overrides = r.overrides;
      } catch (e) { console.warn('覆盖层迁移失败，按行号保留', e); }
    }
    if (opts.select != null) S.selection.line = opts.select;
    MW.emit('doc');
    await compileNow();
  }
  MW.mutateScript = mutateScript;

  MW.insertLine = (afterLine, text, label = '插入') => {
    let at = afterLine;
    const arr = lines();
    if (!at || at <= 0) at = arr.length;
    // 默认插到结尾注释 #e 之前
    return mutateScript((a) => {
      let idx = clamp(at, 0, a.length);
      if (idx === a.length && a.length && a[a.length - 1].trim().startsWith('#e')) idx = a.length - 1;
      a.splice(idx, 0, text);
      S.selection.line = idx + 1;
      return a;
    }, label, { select: at + 1 });
  };
  MW.insertLineBefore = (line, text, label = '插入') => {
    const at = clamp(line || 1, 1, lines().length + 1);
    return mutateScript((a) => {
      a.splice(at - 1, 0, text);
      S.selection.line = at;
      return a;
    }, label, { select: at });
  };
  MW.deleteLine = (line, label = '删除该行') => mutateScript((a) => {
    if (line < 1 || line > a.length) return a;
    a.splice(line - 1, 1);
    S.selection.line = Math.max(1, Math.min(line, a.length));
    return a;
  }, label);
  MW.duplicateLine = (line) => mutateScript((a) => {
    if (line < 1 || line > a.length) return a;
    a.splice(line, 0, a[line - 1]);
    S.selection.line = line + 1;
    return a;
  }, '复制该行');
  MW.moveLine = (line, dir) => mutateScript((a) => {
    const i = line - 1, j = i + dir;
    if (i < 0 || j < 0 || i >= a.length || j >= a.length) return a;
    [a[i], a[j]] = [a[j], a[i]];
    S.selection.line = j + 1;
    return a;
  }, dir < 0 ? '上移' : '下移');

  /** 只改正文，保留说话人、方法与音效 */
  function dialogParts(raw) {
    const m = String(raw).match(/^(\[[^\]]+\](?:<[^>]*>)?:)([\s\S]*?)((?:<[^>]+>)*(?:\{[^{}]*\})*)$/);
    if (!m) return null;
    return { prefix: m[1], text: m[2], suffix: m[3] };
  }
  MW.dialogParts = dialogParts;
  MW.setLineText = (line, text, opts = {}) => {
    const raw = MW.getLine(line);
    const d = dialogParts(raw);
    if (!d) { MW.replaceLine(line, text); return; }
    const next = d.prefix + text + d.suffix;
    MW.replaceLine(line, next, opts.label || '改台词');
  };
  MW.replaceLine = (line, text, label = '编辑') => {
    if (MW.getLine(line) === text) return;
    return mutateScript((a) => { if (line >= 1 && line <= a.length) a[line - 1] = text; return a; }, label);
  };

  /* ---------------- 富文本 ---------------- */
  const TAG = /\[(\/?)(b|i|u|x|a|fg|bg|fs)(?::([^\]]*))?\]/g;
  /** 解析成 span 序列，用于行内渲染与气泡渲染 */
  function parseRich(text) {
    const spans = [];
    let cur = { text: '', bold: false, italic: false, underline: false, strike: false, fg: null, bg: null, fs: null };
    let last = 0; TAG.lastIndex = 0;
    const push = (t) => { if (t) { spans.push({ ...cur, text: t }); } };
    let m;
    while ((m = TAG.exec(text))) {
      push(text.slice(last, m.index));
      const [, close, name, val] = m;
      const on = !close;
      if (name === 'a') { push(''); cur = { text: '', bold: false, italic: false, underline: false, strike: false, fg: null, bg: null, fs: null }; }
      else if (name === 'b') cur.bold = on;
      else if (name === 'i') cur.italic = on;
      else if (name === 'u') cur.underline = on;
      else if (name === 'x') cur.strike = on;
      else if (name === 'fg') cur.fg = on ? (val || '#E8B45A') : null;
      else if (name === 'bg') cur.bg = on ? (val || '#333') : null;
      else if (name === 'fs') cur.fs = on ? parseInt(val, 10) || null : null;
      last = TAG.lastIndex;
    }
    push(text.slice(last));
    return spans.length ? spans : [{ ...cur, text }];
  }
  MW.parseRich = parseRich;
  MW.plain = (text) => parseRich(text).map((s) => s.text).join('') || '';
  function richHTML(text) {
    return parseRich(text).map((s) => {
      let st = '';
      if (s.fg) st += `color:${esc(s.fg)};`;
      if (s.bg) st += `background:${esc(s.bg)};`;
      if (s.fs) st += `font-size:${clamp(s.fs, 10, 72)}px;`;
      const cls = ['rt' + (s.bold ? '-b' : ''), s.italic ? 'rt-i' : '', s.underline ? 'rt-u' : '', s.strike ? 'rt-x' : ''].filter(Boolean).join(' ');
      return `<span class="${cls}" style="${st}">${esc(s.text)}</span>`;
    }).join('');
  }
  MW.richHTML = richHTML;

  /** 行类型解析（用于段落卡片） */
  function parseLine(raw) {
    const s = String(raw == null ? '' : raw);
    const t = s.trim();
    if (!t) return { type: 'blank' };
    if (t.startsWith('#')) {
      const isChapter = /^#s(\s|$)/.test(t);
      return { type: 'comment', chapter: isChapter, text: t.slice(1).trim(), title: isChapter ? t.replace(/^#s\s*/, '') : '' };
    }
    if (t.startsWith('[') && t.includes(']:')) {
      const m = t.match(/^\[([^\]]+)\](?:<([^>]+)>)?:([\s\S]*)$/);
      if (m) {
        const speakers = m[1].split(',').map((p) => {
          p = p.trim();
          const cm = p.match(/^(.+?)(?:\((\d*)\))?(?:\.([\w\u4e00-\u9fa5]+))?$/);
          return cm ? { name: cm[1].trim(), alpha: cm[2] ? parseInt(cm[2], 10) : null, subtype: cm[3] || 'default' } : { name: p, subtype: 'default' };
        }).filter((x) => x.name);
        let body = m[3];
        const sounds = [];
        body = body.replace(/\{([^{}]*)\}/g, (_, inner) => { sounds.push(inner); return ''; });
        let effect = null;
        const em = body.match(/<([^<>]+)>(\s*)$/);
        if (em) { effect = em[1]; body = body.slice(0, em.index); }
        return { type: 'dialog', speakers, method: m[2] || null, effect, text: body, sounds, raw };
      }
    }
    let m = t.match(/^<(background|animation|bubble)>(?:<([^>]+)>)?:([\s\S]*)$/);
    if (m) return { type: 'place', what: m[1], method: m[2] || null, target: m[3].trim(), raw };
    m = t.match(/^<(dice|hitpoint)>:([\s\S]*)$/);
    if (m) return { type: m[1], body: m[2], raw };
    m = t.match(/^<(fx|camera|weather|prop|title)>:([\s\S]*)$/);
    if (m) return { type: 'fx', kind: m[1], body: m[2], raw };
    m = t.match(/^<([A-Za-z]+|set|move|table)(?::([^>]+))?>:([\s\S]*)$/);
    if (m) return { type: 'command', cmd: m[1], target: m[2] || '', body: m[3], raw };
    return { type: 'raw', text: t, raw };
  }
  MW.parseLine = parseLine;

  /* ---------------- 覆盖层 ---------------- */
  MW.getOv = (line) => (S.doc && S.doc.overrides && S.doc.overrides.lines[String(line)]) || {};
  MW.ensureOv = (line) => {
    const o = S.doc.overrides.lines;
    if (!o[String(line)]) o[String(line)] = {};
    return o[String(line)];
  };
  MW.setOv = (line, patch, opts = {}) => {
    if (!S.doc || !line) return;
    if (opts.history !== false) pushUndo(opts.label || '调整参数');
    const o = MW.ensureOv(line);
    Object.keys(patch).forEach((k) => { if (patch[k] === undefined || patch[k] === null) delete o[k]; else o[k] = patch[k]; });
    S.ui.dirty = true;
    MW.emit('overrides', { line });
    return compileNow();
  };
  MW.resetOv = (line) => {
    if (!S.doc) return;
    pushUndo('重置本行调整');
    delete S.doc.overrides.lines[String(line)];
    S.ui.dirty = true;
    compileNow();
  };

  /* ---------------- 诊断与修复 ---------------- */
  MW.diagFor = (line) => {
    const errors = (S.diags.errors || []).filter((e) => e.line === line);
    const warnings = (S.diags.warnings || []).filter((e) => e.line === line);
    return { errors, warnings };
  };
  MW.diagCount = () => (S.diags.errors || []).length + (S.diags.warnings || []).length;
  MW.diagTotal = () => ({
    errors: (S.diags.errors || []).length,
    warnings: (S.diags.warnings || []).length,
  });

  MW.fixChar = (line, newName) => {
    const raw = MW.getLine(line);
    const m = raw.match(/^\[([^\]]+)\]/);
    if (!m) return;
    const old = m[1].split(',')[0].trim().split('(')[0].split('.')[0];
    const next = raw.replace(/^\[[^\]]+\]/, '[' + m[1].replace(old, newName) + ']');
    MW.replaceLine(line, next, `把「${old}」改成「${newName}」`);
  };
  MW.fixSubtype = (line, name, newSub) => {
    const raw = MW.getLine(line);
    const next = raw.replace(new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.[\\w\\u4e00-\\u9fa5]+'), name + '.' + newSub);
    MW.replaceLine(line, next, `换成差分「${newSub}」`);
  };
  MW.fixRemoveSubtype = (line, name) => {
    const raw = MW.getLine(line);
    const next = raw.replace(new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.[\\w\\u4e00-\\u9fa5]+'), name);
    MW.replaceLine(line, next, '改用默认差分');
  };
  MW.setPortrait = (name, subtype, key) => {
    if (!S.doc.portraits[name]) S.doc.portraits[name] = {};
    S.doc.portraits[name][subtype || 'default'] = key;
    S.ui.dirty = true;
    compileNow();
  };

  /* ---------------- 编译 ---------------- */
  let compileTimer = null;
  async function compileNow() {
    if (!S.doc) return;
    clearTimeout(compileTimer);
    const seq = ++S._seq;
    S.ui.compileBusy = true;
    S.ui.compileError = null;
    MW.emit('compile-state');
    try {
      const r = await API.compile(S.doc);
      if (seq !== S._seq) return;
      S.tl = r.timeline;
      S.summary = r.summary;
      S.diags = r.diagnostics || { errors: [], warnings: [] };
      S.ui.compileMs = r.elapsedMs || 0;
      S.ui.compileBusy = false;
      S.ui.compileError = null;
      const total = S.tl.totalFrames || 0;
      if (S.time > total) S.time = Math.max(0, total - 1);
      MW.emit('compiled');
    } catch (e) {
      if (seq !== S._seq) return;
      S.ui.compileBusy = false;
      S.ui.compileError = e.message || String(e);
      MW.emit('compile-state');
      MW.toast('编译失败：' + S.ui.compileError, 'err');
      console.error(e);
    }
  }
  MW.compileNow = compileNow;
  MW.scheduleCompile = (ms = 220) => {
    clearTimeout(compileTimer);
    S.ui.compileBusy = true;
    MW.emit('compile-state');
    compileTimer = setTimeout(() => compileNow(), ms);
  };

  /* ---------------- 选择与时间 ---------------- */
  MW.selectLine = (line, opts = {}) => {
    if (!line) { S.selection.line = 0; MW.emit('selection'); return; }
    S.selection.line = line;
    if (opts.seek !== false) {
      const seg = MW.segmentOfLine(line);
      if (seg && seg.frames > 0) S.time = seg.start;
      else if (seg) S.time = seg.start;
    }
    MW.emit('selection');
    MW.emit('tick');
  };
  MW.seekFrame = (f, opts = {}) => {
    const total = S.tl ? S.tl.totalFrames : 0;
    S.time = clamp(Math.round(f), 0, Math.max(0, total - 1));
    if (opts.select !== false) {
      const seg = MW.segAt(S.time);
      if (seg && seg.line !== S.selection.line) { S.selection.line = seg.line; MW.emit('selection'); }
    }
    MW.emit('tick');
  };
  MW.play = () => {
    if (!S.tl || S.tl.totalFrames <= 0) return MW.toast('还没有可播放的内容', 'warn');
    S.playing = true;
    MW.emit('playing');
  };
  MW.pause = () => { S.playing = false; MW.emit('playing'); };
  MW.togglePlay = () => (S.playing ? MW.pause() : MW.play());
  MW.gotoSeg = (dir) => {
    if (!S.tl) return;
    const segs = S.tl.segments.filter((s) => s.frames > 0);
    const cur = MW.segAt(S.time);
    const idx = segs.indexOf(cur);
    const next = clamp((idx < 0 ? 0 : idx + dir), 0, segs.length - 1);
    if (segs[next]) MW.seekFrame(segs[next].start);
  };

  /* ---------------- 工程 ---------------- */
  MW.saveProject = async (silent) => {
    if (!S.doc) return;
    if (S.ui.previewDoc) return MW.toast('示例画面只是预览，没有需要保存的改动', 'warn');
    S.ui.saving = true; MW.emit('save-state');
    try {
      const name = S.doc.meta.name || '未命名工程';
      const r = await API.save(name, S.doc);
      S.ui.dirty = false;
      S.ui.lastSaved = Date.now();
      S.ui.saveError = null;
      MW.emit('save-state');
      if (!silent) MW.toast(`已保存到 ${r.path || 'projects/' + name}`);
      return r;
    } catch (e) {
      S.ui.saving = false;
      S.ui.saveError = e.message;
      MW.emit('save-state');
      if (!silent) MW.toast('保存失败：' + e.message, 'err');
      throw e;
    } finally { S.ui.saving = false; MW.emit('save-state'); }
  };
  MW.loadProject = async (name) => {
    try {
      const r = await API.load(name);
      if (!r.doc) throw new Error('工程为空');
      pushUndo('加载工程');
      S.doc = r.doc;
      S.selection.line = 0;
      S.time = 0;
      S.ui.dirty = false;
      MW.emit('doc');
      await compileNow();
      MW.toast(`已打开「${r.doc.meta.name || name}」`);
    } catch (e) { MW.toast('打开失败：' + e.message, 'err'); }
  };
  MW.autosave = debounce(() => {
    if (!S.doc || !S.ui.dirty || S.ui.saving || S.ui.previewDoc) return;
    if (localStorage.getItem('mw.autosave') === 'off') return;
    MW.saveProject(true).catch(() => {});
  }, 1600);

  /* ---------------- Toast ---------------- */
  MW.toast = (msg, kind = 'ok', ms = 2600) => {
    const root = $('#toastRoot');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (kind === 'err' ? 'err' : kind === 'warn' ? 'warn' : '');
    el.innerHTML = `<svg><use href="#i-${kind === 'err' ? 'warning' : kind === 'warn' ? 'warning' : 'check'}"/></svg><span>${esc(msg)}</span>`;
    root.appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 240); }, ms);
  };

  /* ---------------- 偏好 ---------------- */
  try {
    S.volume = Number(localStorage.getItem('mw.volume') ?? 0.7);
    S.loop = localStorage.getItem('mw.loop') === '1';
    S.ui.snap = localStorage.getItem('mw.snap') !== 'off';
  } catch (e) { /* file:// 下可能不可用 */ }
  MW.pref = (k, v) => { try { localStorage.setItem('mw.' + k, v); } catch (e) {} };

  /* 引擎是否就绪 */
  MW.ensureReady = async () => {
    if (S.doc) return true;
    await MW.boot();
    return !!S.doc;
  };
})();