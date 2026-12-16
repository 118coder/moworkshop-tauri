/* 摸工坊 · 前端内核（状态 / API / 剧本编辑 / 撤销 / 诊断） */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});

  // 产品对外版本（检查更新 / 关于页统一读这里）。规则：无特意标注时每次发布只 +0.0.1。
  MW.PRODUCT_VERSION = '0.0.1';

  /* ---------------- 原生 UI 对话框（替代浏览器 confirm/prompt/alert） ----------------
   * 浏览器原生弹窗在 Tauri 里会带 "127.0.0.1:端口 显示" 的浏览器标题，不是应用原生窗口。
   * 这里用应用自己的 DOM 弹窗，返回 Promise，调用方 await 即可。
   */
  const nativeDialog = (() => {
    let root = null;
    function host() {
      if (!root) { root = document.createElement('div'); root.id = 'nativeDialogRoot'; document.body.appendChild(root); }
      return root;
    }
    let openCount = 0;
    function show({ title = '摸工坊', message = '', defaultValue = null, kind = 'confirm' }) {
      return new Promise((resolve) => {
        const root = host();
        const promptMode = kind === 'prompt';
        let done = false;
        const finish = (value) => {
          if (done) return; done = true; openCount = Math.max(0, openCount - 1);
          root.innerHTML = '';
          document.removeEventListener('keydown', onKey, true);
          resolve(value);
        };
        root.innerHTML = `<div class="native-dialog" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
          <div class="nd-mask"></div>
          <div class="nd-box">
            <div class="nd-title">${esc(title)}</div>
            <div class="nd-msg">${esc(message).replace(/\n/g, '<br>')}</div>
            ${promptMode ? `<input class="input nd-input" id="ndInput" value="${esc(defaultValue == null ? '' : defaultValue)}">` : ''}
            <div class="nd-foot">
              ${promptMode ? '<button class="btn ghost" data-r="0">取消</button>' : '<button class="btn ghost" data-r="0">取消</button>'}
              <button class="btn primary" data-r="1">确定</button>
            </div>
          </div>
        </div>`;
        openCount++;
        const box = root.querySelector('.nd-box');
        box.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => {
          const ok = b.dataset.r === '1';
          if (!ok) return finish(promptMode ? null : false);
          if (promptMode) { const v = root.querySelector('#ndInput').value; finish(v); }
          else finish(true);
        });
        const onKey = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(promptMode ? null : false); }
          else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation();
            if (promptMode) finish(root.querySelector('#ndInput').value); else finish(true); }
        };
        document.addEventListener('keydown', onKey, true);
        setTimeout(() => { const el = promptMode ? root.querySelector('#ndInput') : root.querySelector('.btn.primary'); if (el) { el.focus(); if (el.select) el.select(); } }, 40);
      });
    }
    const hasTauri = () => !!(window.__TAURI_INVOKE__ || window.__TAURI__?.core?.invoke);
    const invoke = (cmd, args) => window.__TAURI_INVOKE__
      ? window.__TAURI_INVOKE__(cmd, args || {})
      : window.__TAURI__.core.invoke(cmd, args || {});
    return {
      confirm: (message, title) => show({ message, title: title || '确认', kind: 'confirm' }),
      prompt: (message, defaultValue, title) => show({ message, defaultValue, title: title || '输入', kind: 'prompt' }),
      alert: (message, title) => show({ message, title: title || '提示', kind: 'confirm' }).then(() => undefined),
      /** 系统原生文件选择（资源管理器）。Tauri 下弹原生框；浏览器下降级为 input。返回路径数组。 */
      pickFiles: (kind = 'any', multiple = true) => {
        if (!hasTauri()) return Promise.resolve([]);
        return invoke('pick_files', { kind, multiple }).catch(() => []);
      },
      isNative: hasTauri,
    };
  })();
  MW.native = nativeDialog;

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
  const icon = (id, cls = '') => `<svg${cls ? ` class="${cls}"` : ''} aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cleanPath = (s) => {
    const stripMarks = (v) => String(v == null ? '' : v)
      .replace(/[\uFEFF\u200B-\u200F\u202A-\u202E]/g, '')
      .trim();
    let cur = stripMarks(s);
    while (cur.length >= 2) {
      const m = cur.match(/^(?:"(.*)"|'(.*)'|“(.*)”|‘(.*)’)$/s);
      if (!m) break;
      cur = stripMarks(m[1] ?? m[2] ?? m[3] ?? m[4] ?? '');
    }
    return cur.replace(/^["“”]+|["“”]+$/g, '').trim();
  };

  MW.$ = $; MW.$$ = $$; MW.clamp = clamp; MW.esc = esc; MW.clone = clone;
  MW.uid = uid; MW.debounce = debounce; MW.fmtTime = fmtTime; MW.fmtDur = fmtDur; MW.niceName = niceName;
  MW.icon = icon; MW.escapeRe = escapeRe; MW.cleanPath = cleanPath;

  /* ---------------- 事件 ---------------- */
  const handlers = new Map();
  MW.on = (name, fn) => {
    const list=handlers.get(name) || handlers.set(name, []).get(name);
    list.push(fn);
    return () => { const i=list.indexOf(fn); if(i>=0) list.splice(i,1); };
  };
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
  const WRITE_API = /^\/api\/(project\/(save|pack|delete)|rgpj\/save|export|import|rename|remap|fix|video-to-mp4|movie|encode|frame-manifest)\b/;
  async function request(path, body, timeout = 20000) {
    if (MW.Atelier?.practicing && /^\/api\/(?:rgpj\/(?:save|open)|episodes|project\/(?:delete|load)|workshop\/(?:publish|apply|delete)|perf\/(?:save|delete))/.test(path)) throw Error('当前是练习副本，先结束练习并另存后再执行');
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
  // 回声角色表的 SpeechRate 是合成语音的相对调节量，不是每分钟字数。
  // 普通摸工坊工程仍沿用绝对字速；回声手工定时、配音时长、行覆盖优先。
  MW.echoCast = (doc = S.doc) => doc?.meta?.author === '回声工坊工程' || (doc === S.doc && S.source?.kind === 'rgpj');
  function timingInput(doc) {
    // 标准导入由内核统一校时，避免打开大工程重复编译。仅保留手改作者后的来源兜底。
    if (doc?.meta?.author === '回声工坊工程' || !MW.echoCast(doc) || !doc.chars) return doc;
    const lines=doc.chars.split('\n'), cols=lines[0].split('\t').map(k=>k.trim());
    const rate=cols.indexOf('SpeechRate'), name=cols.indexOf('Name');
    if(rate<0||name<0)return doc;
    const changed=new Set();
    for(let i=1;i<lines.length;i++){
      const row=lines[i].split('\t');if(!(Number(row[rate])>0))continue;
      changed.add(row[name]);row[rate]='0';lines[i]=row.join('\t');
    }
    if(!changed.size)return doc;
    const affected=doc.rgl.split('\n').some((raw,i)=>{
      if(!/^\s*\[/.test(raw)||/;\s*\*\s*\d/.test(raw))return false;
      const ov=doc.overrides?.lines?.[i+1];if(ov?.duration||ov?.textSpeed)return false;
      const p=parseLine(raw);return changed.has(p.speakers?.at(-1)?.name);
    });
    return affected?{...doc,chars:lines.join('\n')}:doc;
  }
  const exportRaw=(doc,format,compat,forceSplitClip)=>request('/api/export',{doc,format,compat:!!compat,forceSplitClip:!!forceSplitClip,...MW.Preferences.rules()},30000);
  async function compileForPreview(doc){
    // /compile 同时保存刷新页面时的快照，它始终只接收原稿。校时副本经只读接口取时间线。
    const adjusted=S.ui.previewDoc?doc:timingInput(doc);
    const [r,preview]=await Promise.all([request('/api/compile',{doc,...MW.Preferences.rules()},30000),adjusted!==doc&&exportRaw(adjusted,'json')]);
    if(preview){r.timeline=JSON.parse(preview.content).timeline;r.summary.stats=r.timeline.stats;}
    return r;
  }
  async function exportDoc(doc,format,compat,forceSplitClip){
    const adjusted=/^(srt|csv|manifest|xml|premiere|json)$/.test(format)?timingInput(doc):doc;
    if(adjusted===doc||format!=='json')return exportRaw(adjusted,format,compat,forceSplitClip);
    const [source,proof]=await Promise.all([exportRaw(doc,format,compat,forceSplitClip),exportRaw(adjusted,format,compat,forceSplitClip)]);
    const obj=JSON.parse(source.content);obj.timeline=JSON.parse(proof.content).timeline;
    source.content=JSON.stringify(obj,null,2);source.bytes=new TextEncoder().encode(source.content).length;source.stats=obj.timeline.stats;
    return source;
  }
  const API = (MW.api = {
    health: () => request('/api/health', undefined, 5000),
    bootstrap: () => request('/api/bootstrap'),
    compile: compileForPreview,
    save: (name, doc, mediaSource) => request('/api/project/save', { name, doc, mediaSource }, 30000),
    load: (name) => request('/api/project/load?name=' + encodeURIComponent(name), undefined, 15000),
    projects: () => request('/api/projects'),
    deleteProject: name=>request('/api/project/delete',{name}),
    exportDoc,
    rename: (doc, kind, old, newName, opts) => request('/api/rename', {
      doc, kind, old, new: newName,
      mediaType: (opts && opts.mediaType) || '', charName: (opts && opts.charName) || '',
    }, 20000),
    snippets: (before, after) => request('/api/snippets', { before, after }, 8000),
    importEcho: (payload) => request('/api/import', { kind: 'echo', ...payload }, 20000),
    importLog: (text, format) => request('/api/import', { kind: 'log', text, format: format || 'auto' }, 20000),
    importXlsx: (b64) => request('/api/import', { kind: 'xlsx', data: b64 }, 30000),
    workshopList: (workshopPath) => request('/api/workshop/list', { workshopPath: workshopPath ?? (MW.Preferences?.current?.workshopPath || '') }, 15000),
    workshopPublish: (name, doc, meta) => request('/api/workshop/publish', { name, doc, meta }, 20000),
    workshopApply: (id, workshopPath) => request('/api/workshop/apply', { id, workshopPath: workshopPath ?? (MW.Preferences?.current?.workshopPath || '') }, 15000),
    workshopDelete: (id) => request('/api/workshop/delete', { id }, 15000),
    remap: (oldRgl, newRgl, overrides) => request('/api/remap', { oldRgl, newRgl, overrides }, 15000),
    assistant: (message, doc, line) => request('/api/assistant', { message, doc, line }, 20000),
    mcp: (payload, timeout = 20000) => request('/api/mcp', payload, timeout),
    rgpjOpen: (path, episode, inspectOnly=false) => request('/api/rgpj/open', { path, episode, inspectOnly }, 60000),
    rgpjSave: (doc, episode) => request('/api/rgpj/save', { doc, episode, path:S.source?.path||'',createOnly:!!S.source?.draft }, 60000),
    episodes: () => request('/api/episodes', undefined, 10000),
    movie: (action, data) => request('/api/movie', typeof data==='string' ? {action,id:data} : {
      action, source:S.source?.path, options:{
        ...data,
        doc:timingInput(S.doc),
        ...MW.Preferences.rules(),
        biaSize:MW.Preferences.current.biaSize,
        heartGap:MW.Preferences.current.heartGap,
        biaFont:MW.Preferences.current.biaFont,
        heartPic:MW.Preferences.current.heartPic,
        heartShape:MW.Preferences.current.heartShape,
      }
    }, 60000).then(r=>r.job),
    audioEnvelope: (path, fps = 30, tick = 1) => request('/api/audio/envelope', { path, fps, tick }, 20000),
    audioProbe: (path) => request('/api/audio/probe', { path }, 15000),
    audioConvert: (path, format = 'wav') => request('/api/audio/convert', { path, format }, 60000),
    assetFrames: (path) => request('/api/asset/frames', { path }, 15000),
    dialogPick: (opts) => request('/api/dialog/pick', opts || {}, 120000),
    ffmpeg: () => request('/api/ffmpeg', undefined, 10000),
    media: () => request('/api/media', undefined, 15000),
    relink: (doc,options) => request('/api/media/relink', {doc,source:S.source?.path||S.mediaSource,options}, 90000),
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

  /** 回声内置逻辑关键字（非磁盘文件）；含通配符序列判断与首帧异步解析。 */
  MW.BUILTIN_MEDIA = new Set(['black', 'white', 'greenscreen', 'notetext', 'empty', 'none', 'na']);
  MW.isBuiltinMedia = (key) => {
    const raw = String(key == null ? '' : key).trim();
    if (!raw) return true;
    if (/^prop:/i.test(raw)) return true;
    return MW.BUILTIN_MEDIA.has(raw.toLowerCase());
  };
  MW.hasWildcard = (key) => {
    const k = String(key || '').trim();
    if (!k) return false;
    const fname = k.split(/[\\/]/).pop() || k;
    return fname.includes('*') || fname.includes('?') || (fname.includes('[') && fname.includes(']'));
  };

  const wcFirstFrameCache = new Map();
  MW.firstFrameURL = async (key) => {
    const raw = String(key || '').trim();
    if (!raw || MW.isBuiltinMedia(raw)) return '';
    if (!MW.hasWildcard(raw)) return MW.assetURL(raw);
    const cacheKey = `${S.source?.path || ''}::${raw}`;
    if (wcFirstFrameCache.has(cacheKey)) return wcFirstFrameCache.get(cacheKey);
    const p = (async () => {
      try {
        const r = await API.assetFrames(raw);
        const first = Array.isArray(r?.frames) && r.frames.length ? r.frames[0] : '';
        return first ? MW.assetURL(first) : '';
      } catch {
        return '';
      }
    })();
    wcFirstFrameCache.set(cacheKey, p);
    return p;
  };
  MW.hydrateWildcardImgs = (root) => {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('img[data-wildcard-src]').forEach((img) => {
      const raw = img.dataset.wildcardSrc;
      if (!raw) return;
      MW.firstFrameURL(raw).then((url) => {
        if (url && img.isConnected && img.dataset.wildcardSrc === raw) {
          img.style.display = '';
          img.src = url;
        }
      });
    });
  };
  MW.imgAttrs = (key, cls, extra = '') => {
    const raw = String(key || '').trim();
    if (!raw || MW.isBuiltinMedia(raw)) return '';
    if (MW.hasWildcard(raw)) {
      return `<img class="${cls || ''}" data-wildcard-src="${esc(raw)}" alt="" ${extra}>`;
    }
    return `<img class="${cls || ''}" src="${esc(MW.assetURL(raw))}" alt="" ${extra}>`;
  };

  /** 素材地址：绝对路径 / @/ / ./ 相对路径统一走本地只读通道；内置逻辑键返回空 */
  MW.assetURL = (key) => {
    if (!key) return '';
    let k = String(key).trim();
    if (!k || MW.isBuiltinMedia(k)) return '';
    if (/^char:/i.test(k)) k = k.slice(5);
    // 「读取剧集」也会暂时让服务登记另一本工程，正在排练的 @/ 素材仍应来自当前工程。
    if(k.startsWith('@/') && S.source?.path){
      const file = S.source.path.replace(/\\/g,'/');
      if(file.includes('/'))k=file.slice(0,file.lastIndexOf('/')+1)+k.slice(2);
    }
    if (/^(https?:|data:|blob:)/i.test(k)) return k;
    if (/^[A-Za-z]:[\\/]/.test(k) || k.startsWith('/') || k.startsWith('@/') || /^\.[\\/]/.test(k)) {
      return '/api/asset?path=' + encodeURIComponent(k.replace(/\\/g, '/'));
    }
    // 字体文件同样是可读素材：相对路径的 .otf/.ttf(.woff2) 必须走本地素材通道，
    // 否则会被误拼成 assets/portraits/*.png 导致 FontFace 加载失败、预览字体不一致。
    if (/\.(png|jpe?g|webp|gif|bmp|wav|mp3|ogg|m4a|flac|aac|opus|mp4|webm|mov|otf|ttf|woff2?)$/i.test(k)) return '/api/asset?path=' + encodeURIComponent(k.replace(/\\/g, '/'));
    return 'assets/portraits/' + k + '.png';
  };
  MW.isFilePath = (key) => {
    const k = String(key || '').trim();
    if (!k || MW.isBuiltinMedia(k)) return false;
    return /^[A-Za-z]:[\\/]/.test(k) || k.startsWith('@/') || /^\.[\\/]/.test(k);
  };

  /* ---------------- 文档操作 ---------------- */
  // 时轴、卡片和检索经常在一次绘制里按行读上千次。按原文缓存；可写数组仍逐次复制。
  let cachedRaw, cachedLines=[];
  function lineTable(){
    const raw=S.doc?.rgl;
    if(raw!==cachedRaw){cachedRaw=raw;cachedLines=raw==null?[]:raw.split('\n');}
    return cachedLines;
  }
  const lines = () => lineTable().slice();
  const setLines = (arr) => { if (S.doc) S.doc.rgl = arr.join('\n'); };
  MW.lines = lines;
  MW.getLine = (n) => lineTable()[n - 1] || '';

  let indexedTimeline, byLine;
  MW.segmentOfLine = line => {
    if(!S.tl)return null;
    if(indexedTimeline!==S.tl){
      indexedTimeline=S.tl;byLine=new Map();
      for(const s of S.tl.segments){const prev=byLine.get(s.line);if(!prev||(!prev.frames&&s.frames>0))byLine.set(s.line,s);}
    }
    return byLine.get(line)||null;
  };
  /** 找某一行最贴近的画面段：精确命中优先，空白/注释行回退到最近的上一条有效段，再退首段。 */
  MW.segmentForScriptLine = line => {
    const exact = MW.segmentOfLine(line);
    if (exact && (exact.frames > 0 || exact.scene)) return exact;
    const segs = S.tl?.segments || [];
    let best = null;
    for (const s of segs) {
      if ((s.line || 0) <= line && (s.frames > 0 || !best)) best = s;
    }
    return best || segs[0] || null;
  };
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

  // 行锚只在内存中存在。随文档快照、撤销和行号迁移；不能凭名字在另一份工程里认领同一行。
  const lineRefs = new WeakMap();
  MW.lineRef = (line, create=true) => {
    if (!S.doc || !line) return;
    let refs=lineRefs.get(S.doc);
    if (!refs && create) lineRefs.set(S.doc,refs=new Map());
    if (!refs) return;
    if (!refs.has(line) && create) refs.set(line,{});
    return refs.get(line);
  };
  MW.locateRef = ref => {
    const refs=lineRefs.get(S.doc);
    if (refs && ref) for(const [line,key] of refs) if(key===ref) return line;
    return 0;
  };
  MW.historyDoc = () => {
    const copy=clone(S.doc), refs=lineRefs.get(S.doc);
    if(refs?.size)lineRefs.set(copy,new Map(refs));
    return copy;
  };
  function pushUndo(label) {
    if (!S.doc) return;
    S.undo.push({ doc: MW.historyDoc(), time: S.time, sel: S.selection.line, label: label || '编辑', at: Date.now() });
    if (S.undo.length > 60) S.undo.shift();
    S.redo.length = 0;
    S.ui.dirty = true;
    MW.emit('history');
  }
  function undo() {
    if (!S.undo.length) return MW.toast('没有可撤销的操作', 'warn');
    const cur = { doc: MW.historyDoc(), time: S.time, sel: S.selection.line, label: '当前', at: Date.now() };
    const prev = S.undo.pop();
    S.redo.push(cur);
    S.doc = prev.doc;
    S.time = prev.time || 0;
    S.selection.line = prev.sel || 0;
    S.ui.dirty = true;
    MW.emit('doc');
    MW.emit('history');
    MW.scheduleCompile(30);
    MW.Atelier.toastUndo('剧本',prev.label,()=>{if(S.redo.at(-1)===cur)redo();else MW.toast('已继续编辑，重做记录已更新');});
  }
  function redo() {
    if (!S.redo.length) return MW.toast('没有可重做的操作', 'warn');
    const cur = { doc: MW.historyDoc(), time: S.time, sel: S.selection.line, label: '撤销点', at: Date.now() };
    const next = S.redo.pop();
    S.undo.push(cur);
    S.doc = next.doc;
    S.time = next.time || 0;
    S.selection.line = next.sel || 0;
    S.ui.dirty = true;
    MW.emit('doc');
    MW.emit('history');
    MW.scheduleCompile(30);
    MW.toast('已重做');
  }
  MW.undo = undo; MW.redo = redo;
  MW.mark = pushUndo;

  // 同一套行号迁移服务于文本编辑、卡片和时间轴。同步提交，避免连续输入时旧响应覆盖新行。
  function applyScript(text, relocation) {
    const doc = S.doc, old = doc.rgl;
    if (old === text) return text;
    const ov = doc.overrides?.lines || {};
    const refs=lineRefs.get(doc);
    if (refs?.size || old.includes('mw-pos:') || old.includes('机位:') || Object.keys(ov).length) {
      const a = old.split('\n'), b = text.split('\n');
      const map = new Map(), queue = new Map(), taken = new Set();
      const pair = (i,j) => { map.set(i+1,j+1); taken.add(j); };
      let l=0, i=a.length-1, j=b.length-1;
      while (l<=i && l<=j && a[l]===b[l]) { pair(l,l); l++; }
      while (i>=l && j>=l && a[i]===b[j]) pair(i--,j--);
      for (let k=j;k>=l;k--) { if (!queue.has(b[k])) queue.set(b[k],[]); queue.get(b[k]).push(k); }
      for (let k=l;k<=i;k++) { const q=queue.get(a[k]); if (q?.length) pair(k,q.pop()); }
      // 同一行改字、改角色、改时长仍保留本行参数。
      for (let k=l;k<=Math.min(i,j);k++) if (!map.has(k+1) && !taken.has(k)) pair(k,k);
      if (refs?.size) {
        const updated=new Map();
        for(const [source,ref] of refs){
          const dest=relocation ? relocation(source) : map.get(source);
          if(!dest || dest>b.length) continue;
          // 自由文本若同时增删相同副本，错认行的代价高于断开。不猜哪一条是原件。
          if(!relocation && a.length!==b.length){
            const raw=a[source-1];
            const before=a.filter(v=>v===raw).length, after=b.filter(v=>v===raw).length;
            if(before!==after && Math.max(before,after)>1)continue;
          }
          updated.set(dest,ref);
        }
        lineRefs.set(doc,updated);
      }
      const next={};
      const destination=n=>relocation?relocation(n):map.get(n);
      for (const [key,value] of Object.entries(ov)) {const n=destination(+key);if(n>0&&n<=b.length)next[n]=value;}
      if (doc.overrides) doc.overrides.lines=next;
      const marks=new Set(a.filter(x=>/^\s*#\s*(?:mw-pos|机位):/.test(x)));
      for (let k=0;k<b.length;k++) if (marks.has(b[k])) {
        const n=Number(b[k].match(/(?:mw-pos|机位):(\d+)/)?.[1]);
        if (!n) continue;
        const dest=destination(n);
        b[k]=dest && MW.parseLine(b[dest-1]).type==='dialog' ? b[k].replace(/(mw-pos|机位):\d+/,(_,kind)=>`${kind}:${dest}`) : '';
      }
      text=b.join('\n');
    }
    doc.rgl=text; S.ui.dirty=true; return text;
  }
  MW.applyScript=applyScript;
  MW.commitSource = (input) => {
    const start=input.selectionStart, end=input.selectionEnd;
    const source=MW.CommandZh.source(input);
    const next=applyScript(source);
    if (next!==source) { MW.CommandZh.load(input,next); input.setSelectionRange(start,end); }
  };
  async function mutateScript(fn, label, opts = {}) {
    const old = S.doc.rgl, before=S.selection.line;
    const arr = lines();
    const newRgl = (fn(arr) || arr).join('\n');
    if (newRgl === old) { MW.scheduleCompile(0); return; }
    const after=opts.select ?? S.selection.line;
    S.selection.line=before; pushUndo(label);
    applyScript(newRgl,opts.relocate);
    S.selection.line=clamp(after,1,lines().length);
    MW.emit('doc');
    await compileNow();
  }
  MW.mutateScript = mutateScript;

  MW.insertLine = (afterLine, text, label = '插入') => {
    let at = afterLine, inserted;
    const arr = lines();
    // 0 = 插到开头（见 panels.js 插背景到最前）；仅「未指定」才回退末尾。
    // 旧写法 !at 把 0 当末尾，导致「在开头插入」跳到结尾。
    if (at == null || !Number.isFinite(Number(at))) at = arr.length;
    // 默认插到结尾注释 #e 之前
    return mutateScript((a) => {
      let idx = clamp(at, 0, a.length);
      if (idx === a.length && a.length && a[a.length - 1].trim().startsWith('#e')) idx = a.length - 1;
      inserted=idx; a.splice(idx, 0, text);
      S.selection.line = idx + 1;
      return a;
    }, label, {relocate: n=>n>inserted?n+text.split('\n').length:n});
  };
  MW.insertLineBefore = (line, text, label = '插入') => {
    const at = clamp(line || 1, 1, lines().length + 1);
    return mutateScript((a) => {
      a.splice(at - 1, 0, text);
      S.selection.line = at;
      return a;
    }, label, { select: at, relocate:n=>n>=at?n+text.split('\n').length:n });
  };
  MW.deleteLine = (line, label = '删除该行') => {
    const last=line;
    return mutateScript((a) => {
    if (line < 1 || line > a.length) return a;
    // 删除片段时一起去掉它的排程，避免下一句意外换轨。
    if (line>1 && /^\s*<at>:/i.test(a[line-2]) && !/^\s*(?:#|$|<at>:)/i.test(a[line-1])) {
      a.splice(line-2,1); line--;
    }
    a.splice(line - 1, 1);
    S.selection.line = Math.max(1, Math.min(line, a.length));
    return a;
    }, label, {relocate:n=>n<line?n:n<=last?0:n-(last-line+1)});
  };
  MW.duplicateLine = (line) => mutateScript((a) => {
    if (line < 1 || line > a.length) return a;
    a.splice(line, 0, a[line - 1]);
    S.selection.line = line + 1;
    return a;
  }, '复制该行',{relocate:n=>n>line?n+1:n});
  MW.moveLine = (line, dir) => mutateScript((a) => {
    const i = line - 1, j = i + dir;
    if (i < 0 || j < 0 || i >= a.length || j >= a.length) return a;
    [a[i], a[j]] = [a[j], a[i]];
    S.selection.line = j + 1;
    return a;
  }, dir < 0 ? '上移' : '下移',{relocate:n=>n===line?line+dir:n===line+dir?line:n});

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
  const IV_CTRL = /\\{1,2}(?:[SDZW]\[[^\]]*\]|NW\[[^\]]*\]|WS)|\[(?:switch|切换):[^\]]*\]/gi;
  /** 解析成 span 序列，用于行内渲染与气泡渲染 */
  function parseRich(text) {
    text = String(text == null ? '' : text).replace(IV_CTRL, '');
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
  // 多人同屏时，后面的人是陪衬，不要把一句对白读两次或叠画两个对话框。
  MW.dialogueText = (d) => {
    const sp=d?.speakers?.[0], text=String(d?.text||''), name=sp?.name||'';
    // 无专属气泡的临时人物可以借旁白出场，回声仍能直接显示「姓名：台词」。
    const m=/^(?:旁白|NPC)$/.test(name)&&text.match(/^([\p{L}\d·]{1,12})[：:]\s*(?=[“「『"])/u);
    return m?{name:m[1],text:text.slice(m[0].length)}:{name:name.replace(/^NPC(?=[\u4e00-\u9fff])/u,''),text};
  };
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
    if (t.startsWith('[')) {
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
    S._seq++;
    S.ui.compileBusy = true;
    MW.emit('compile-state');
    compileTimer = setTimeout(() => compileNow(), ms);
  };

  /* ---------------- 选择与时间 ---------------- */
  MW.selectLine = (line, opts = {}) => {
    if (!line) { S.selection.line = 0; MW.emit('selection'); return; }
    S.selection.line = line;
    if (opts.seek !== false) {
      const seg = MW.stmtOfLine(line) || MW.segmentOfLine(line);
      if (seg) S.time = clamp(seg.start,0,Math.max(0,S.tl.totalFrames-1));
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
  // .rgpj 的所有集共享 config.Name。本机存档要区分来源和剧集，但不能改坏原工程抬头。
  function localSlot(title,source){
    if(!source?.episode)return title;
    const id=String(source.path||'').replace(/\\/g,'/').toLowerCase()+'\n'+source.episode;
    let tag=2166136261;
    for(let i=0;i<id.length;i++)tag=Math.imul(tag^id.charCodeAt(i),16777619);
    const base=Array.from(title.trim()).slice(0,29).join('')||'回声工程';
    return base+'·'+Array.from(source.episode).slice(0,24).join('')+'·'+(tag>>>0).toString(36);
  }
  MW.saveProject = async (silent,asName='') => {
    if(MW.Atelier?.practicing){if(!silent)MW.Atelier.finish();return;}
    if (S.mode==='stage' && MW.Perf?.pending) await MW.Perf.pending;
    if (!S.doc) return;
    if (S.ui.previewDoc) return MW.toast('示例画面只是预览，没有需要保存的改动', 'warn');
    S.ui.saving = true; MW.emit('save-state');
    try {
      const title=S.doc.meta.name||'未命名工程';
      const name=asName||localSlot(title,S.source);
      const owner=S.doc, revision=S._seq, raw=owner.rgl;
      const copy=name===title?owner:{...owner,meta:{...owner.meta,name}};
      const r = await API.save(name,copy,S.source?.path || S.mediaSource);
      if(owner!==S.doc)return r;
      if(revision!==S._seq || raw!==owner.rgl){
        // 保存网络请求落后于输入时，不能给较新的修改盖上“已保存”。
        S.ui.dirty=true;MW.autosave();if(!silent)MW.toast('上一次已保存，新修改还未保存','warn');return r;
      }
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
  // 切工程不是普通编辑。不能从上一本撤销回来，也不能借服务端上一次探测的路径写回。
  MW.confirmReplace = async () => {
    if(MW.Atelier?.practicing){MW.Atelier.finish();return false;}
    const what=[S.ui.dirty?'工程改动':'',MW.Composer?.unsaved?'演出草稿或候场内容':''].filter(Boolean);
    return !what.length || await MW.native.confirm(what.join('、')+'还未保存。继续会丢弃这些改动。要继续吗？', '未保存改动');
  };
  let replacing=false;
  MW.replaceProject = async (load,{dirty=false,source=false,focus,keepTabs=false}={}) => {
    if(replacing||MW.Atelier?.practicing)return false;
    replacing=true;
    try{
      if(MW.Perf?.pending)await MW.Perf.pending;
      if(MW.Composer?.pending)await MW.Composer.pending;
      MW.pause();MW.Perf?.exit();
      const owner=S.doc, raw=owner?.rgl;
      const r=await load();if(!r?.doc)throw Error('工程为空');
      if(owner!==S.doc||raw!==owner?.rgl||MW.Atelier?.practicing)throw Error('打开时原稿有变化，已取消切换，请重试。');
      if(MW.Composer?.active)MW.Composer.exit();
      if(MW.Composer?.pending)await MW.Composer.pending;
      MW.Composer?.suspend();
      const eps=source?r.episodes||[]:[];
      S.mediaSource=r.mediaSource || (source?r.sourcePath:null);
      S.source=source?{kind:'rgpj',path:r.sourcePath,episode:r.episode,episodes:eps}:null;
      S.episodes=eps;S.doc=r.doc;S.undo=[];S.redo=[];S.time=0;S.selection.line=0;
      S.tl=null;S.summary=r.summary||null;S.diags=r.diagnostics||{errors:[],warnings:[]};
      Object.assign(S.ui,{dirty,saveError:null,lastSaved:0,search:'',filterIssues:false});
      MW.emit('project',{keepTabs});await compileNow();
      // 编译完成后再预载/重画新工程的首帧素材；放在编译前会拿旧时间线预热导致首开立绘空白。
      MW.Stage?.prepare?.();MW.Stage?.invalidate?.();MW.Stage?.draw?.(S.time);
      MW.emit('doc');MW.emit('history');MW.emit('save-state');
      if(!focus)await MW.setMode(S.mode);return r;
    }finally{replacing=false;}
  };
  MW.loadProject = async (name) => {
    try {
      if(!await MW.confirmReplace())return;
      const r=await MW.replaceProject(()=>API.load(name));
      if(r)MW.toast(`已打开「${r.doc.meta.name || name}」`);
    } catch (e) { MW.toast('打开失败：' + e.message, 'err'); }
  };
  MW.autosave = debounce(() => {
    if (!S.doc || !S.ui.dirty || S.ui.saving || S.ui.previewDoc || MW.Atelier?.practicing) return;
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

  /* ---------------- 精灵分层语义（唯一规则源） ----------------
   * 回声工坊 Sprite 的 body/eye/mouth 三层资源键。规则与内核
   * layout::sprite_anim_meta / sprite_geom 对齐：非空、非 None/NA、非内置逻辑键。
   * 角色表情页、媒体预览等所有需要「差分真实表情」的入口都读这里，
   * 避免每处各写一遍 usable 判定导致不一致。
   */
  const FACE_NULL = new Set(['none', 'na', 'null']);
  const faceKey = (v) => {
    if (v == null) return '';
    const s = String(v).trim();
    if (!s || MW.isBuiltinMedia(s) || FACE_NULL.has(s.toLowerCase())) return '';
    return s;
  };
  MW.spriteFaceSpec = (args = {}) => {
    const body = faceKey(args.filepath) || faceKey(args.image) || '';
    const eye = faceKey(args.eyepath) || faceKey(args.eyedict) || '';
    const mouth = faceKey(args.mouthpath) || faceKey(args.mouthdict) || '';
    return { body, eye, mouth, layered: !!(body && (eye || mouth)) };
  };

  /* 引擎是否就绪 */
  MW.ensureReady = async () => {
    if (S.doc) return true;
    await MW.boot();
    return !!S.doc;
  };
})();