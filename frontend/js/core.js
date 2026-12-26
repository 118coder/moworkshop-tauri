/* 摸工坊 · 前端内核（状态 / API / 剧本编辑 / 撤销 / 诊断） */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});

  // 产品对外版本（检查更新 / 关于页 / 首页统一读这里；与 Cargo.toml / src-tauri/tauri.conf.json 同步，纯数字兼容 updater.rs）。
  MW.PRODUCT_VERSION = '0.2.0';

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
    let queue = Promise.resolve();
    function show(opts) {
      const task = queue.then(() => showOne(opts));
      queue = task.catch(() => {});
      return task;
    }
    function showOne({ title = '摸工坊', message = '', defaultValue = null, kind = 'confirm' }) {
      return new Promise((resolve) => {
        const root = host();
        const promptMode = kind === 'prompt';
        const prevFocus = document.activeElement;
        let done = false;
        const finish = (value) => {
          if (done) return; done = true; openCount = Math.max(0, openCount - 1);
          root.innerHTML = '';
          document.removeEventListener('keydown', onKey, true);
          if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) && prevFocus.getClientRects?.().length) {
            try { prevFocus.focus({ preventScroll: true }); } catch (_) {}
          }
          resolve(value);
        };
        root.innerHTML = `<div class="native-dialog" role="alertdialog" aria-modal="true" aria-label="${esc(title)}" data-modal-overlay="1">
          <div class="nd-mask"></div>
          <div class="nd-box">
            <div class="nd-title">${esc(title)}</div>
            <div class="nd-msg">${esc(message).replace(/\n/g, '<br>')}</div>
            ${promptMode ? `<input class="input nd-input" id="ndInput" value="${esc(defaultValue == null ? '' : defaultValue)}">` : ''}
            <div class="nd-foot">
              <button class="btn ghost" data-r="0">取消</button>
              <button class="btn primary" data-r="1">确定</button>
            </div>
          </div>
        </div>`;
        openCount++;
        const mask = root.querySelector('.nd-mask');
        if (mask) mask.onclick = () => finish(promptMode ? null : false);
        const box = root.querySelector('.nd-box');
        box.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => {
          const ok = b.dataset.r === '1';
          if (!ok) return finish(promptMode ? null : false);
          if (promptMode) { const v = root.querySelector('#ndInput').value; finish(v); }
          else finish(true);
        });
        const onKey = (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(promptMode ? null : false); return; }
          if (e.key === 'Tab') {
            const list = Array.from(box.querySelectorAll('input, button')).filter((el) => !el.disabled);
            if (!list.length) return;
            const i = list.indexOf(document.activeElement);
            e.preventDefault(); e.stopPropagation();
            if (i < 0) (e.shiftKey ? list[list.length - 1] : list[0]).focus();
            else list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length].focus();
            return;
          }
          if (e.key === 'Enter') {
            // 若焦点在某个按钮上，让按钮自身 click 生效（避免在「取消」按钮按回车却误确认）
            if (e.target && e.target.closest && e.target.closest('button[data-r]')) return;
            e.preventDefault(); e.stopPropagation();
            if (promptMode) finish(root.querySelector('#ndInput').value); else finish(true);
          }
        };
        document.addEventListener('keydown', onKey, true);
        setTimeout(() => { const el = promptMode ? root.querySelector('#ndInput') : root.querySelector('.btn.primary'); if (el) { el.focus(); if (el.select) el.select(); } }, 40);
      });
    }
    const hasTauri = () => !!(window.__TAURI_INVOKE__ || window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.core?.invoke);
    const invoke = (cmd, args) => {
      const a = args || {};
      if (window.__TAURI_INVOKE__) return window.__TAURI_INVOKE__(cmd, a);
      if (window.__TAURI_INTERNALS__?.invoke) return window.__TAURI_INTERNALS__.invoke(cmd, a);
      return window.__TAURI__.core.invoke(cmd, a);
    };
    const FILTERS = {
      image: '图片文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp|所有文件 (*.*)|*.*',
      audio: '音频文件 (*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.m4b;*.aac;*.opus;*.wma;*.aiff;*.aif)|*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.m4b;*.aac;*.opus;*.wma;*.aiff;*.aif|所有文件 (*.*)|*.*',
      font: '字体文件 (*.ttf;*.otf;*.ttc)|*.ttf;*.otf;*.ttc|所有文件 (*.*)|*.*',
      any: '所有文件 (*.*)|*.*',
    };
    const TITLES = { image: '选择图片', audio: '选择音频', font: '选择字体', any: '选择文件' };
    /** 系统原生选择框（桌面版优先进程内 Tauri 对话框，毫秒级；浏览器版回退同源 /api/dialog/pick）。 */
    async function pickNativeFiles(k, multiple, { title, filter, initialDir, defaultName }) {
      let tauriErr = null;
      let serverErr = null;
      if (hasTauri()) {
        try {
          const paths = await invoke('pick_files', {
            kind: k, multiple, title, filter,
            initialDir: initialDir || '', defaultName: defaultName || '',
          });
          if (Array.isArray(paths)) return paths;
        } catch (e) { tauriErr = e; }
      }
      if (MW.api?.dialogPick) {
        try {
          const r = await MW.api.dialogPick({ kind: multiple ? 'files' : 'open', title, filter, initialDir });
          if (r && !r.cancelled) return (Array.isArray(r.paths) && r.paths.length ? r.paths : (r.path ? [r.path] : []));
          return [];
        } catch (e) { serverErr = e; }
      }
      if (tauriErr) throw new Error((tauriErr && tauriErr.message) || (serverErr && serverErr.message) || '无法打开系统文件选择框');
      if (serverErr) throw serverErr;
      return [];
    }
    return {
      confirm: (message, title) => show({ message, title: title || '确认', kind: 'confirm' }),
      prompt: (message, defaultValue, title) => show({ message, defaultValue, title: title || '输入', kind: 'prompt' }),
      alert: (message, title) => show({ message, title: title || '提示', kind: 'confirm' }).then(() => undefined),
      /**
       * 选择本机文件。返回路径数组；取消返回 []。
       * 默认打开内置素材资源管理器（前端模态 + 本地目录接口，零进程启动、秒开，可按素材类型过滤/预览/多选）；
       * 传 `{native: true}` 或内置不可用时走系统原生选择框（桌面版为进程内 Tauri 对话框，不再是 PowerShell 冷启动）。
       */
      pickFiles: async (kind = 'any', multiple = true, opts = {}) => {
        const k = ['image', 'audio', 'font'].includes(kind) ? kind : 'any';
        const title = opts.title || TITLES[k];
        const filter = opts.filter || FILTERS[k];
        const initialDir = opts.initialDir || '';
        if (!opts.native && MW.FileExplorer && typeof MW.FileExplorer.pickFiles === 'function') {
          try {
            const paths = await MW.FileExplorer.pickFiles({ kind: k, multiple, title, filter, initialDir });
            return Array.isArray(paths) ? paths : [];
          } catch (e) {
            if (opts.strictBuiltin) throw e;
            console.warn('[FileExplorer] 内置资源管理器打开失败，回退系统选择框：', e);
          }
        }
        return await pickNativeFiles(k, multiple, { title, filter, initialDir, defaultName: opts.defaultName || '' });
      },
      pickFilesNative: (kind = 'any', multiple = true, opts = {}) => {
        const k = ['image', 'audio', 'font'].includes(kind) ? kind : 'any';
        return pickNativeFiles(k, multiple, {
          title: opts.title || TITLES[k], filter: opts.filter || FILTERS[k],
          initialDir: opts.initialDir || '', defaultName: opts.defaultName || '',
        });
      },
      /** 选择本机文件夹（导出路径用）。桌面版走进程内 Tauri 文件夹框，浏览器版回退系统对话框；取消返回空字符串。 */
      pickDirectory: async (opts = {}) => {
        const title = opts.title || '选择文件夹';
        const initialDir = opts.initialDir || '';
        if (hasTauri()) {
          try {
            const paths = await invoke('pick_files', {
              kind: 'dir', multiple: false, title, filter: '',
              initialDir, defaultName: '',
            });
            return Array.isArray(paths) && paths.length ? paths[0] : '';
          } catch (e) { /* 回退到服务端系统对话框 */ }
        }
        if (MW.api?.dialogPick) {
          const r = await MW.api.dialogPick({ kind: 'dir', title, initialDir });
          if (r && !r.cancelled) return (Array.isArray(r.paths) && r.paths[0]) || r.path || r.dir || '';
          return '';
        }
        return '';
      },
      /** 桌面版原生另存为对话框；取消返回 null，非 Tauri 环境返回 undefined。 */
      pickSaveFile: async (opts = {}) => {
        if (!hasTauri()) return undefined;
        try {
          const p = await invoke('pick_save_file', {
            title: opts.title || '保存导出文件',
            filter: opts.filter || '',
            initialDir: opts.initialDir || '',
            defaultName: opts.defaultName || '',
          });
          return p ? String(p) : null;
        } catch (e) {
          return undefined;
        }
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
    source: null, episodes: [], localBundle: null, avg: null,
    diags: { errors: [], warnings: [] },
    // 简易模式已移除；老用户 localStorage 里残留的 simple 迁移为 normal
    mode: (() => { const m = localStorage.getItem('mw.mode'); return (m === 'simple' ? 'normal' : m) || 'normal'; })(),
    selection: { line: 0 },
    time: 0, playing: false, speed: 1, loop: false,
    sound: localStorage.getItem('mw.sound') !== '0', volume: Number(localStorage.getItem('mw.volume') || 0.7),
    tts: localStorage.getItem('mw.tts') === '1',   // 对白语音朗读（浏览器 SpeechSynthesis），默认关，避免突然出声
    view: { grid: false, safe: false, subtitles: false, full: false, quality: 'preview', zoom: 1, coords: true, inspect: true, snap: true },
    ui: {
      libTab: 'cast', inspTab: 'content', dock: 'script', issuePanel: false,
      dockH: 196, tlH: 238, timelineMode: 'normal', focusInsp: false,
      snap: true, ripple: false, filterIssues: false, search: '',
      compileBusy: false, compileMs: 0, compileError: null,
      dirty: false, saving: false, lastSaved: 0, saveError: null,
      previewDoc: false,        // true = 舞台上现在是演出台的示例画面，不是用户的工程
      libPick: null,            // 素材箱当前选中的素材：右键时间轴片段时「从素材箱中替换」
      pendingScriptReveal: '',  // 普通模式选中剧本后，AVG 剧本树只在该时机自动展开/定位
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
  const WRITE_API = /^\/api\/(project\/(save|pack|delete)|rgpj\/save|export|import|rename|remap|fix|video-to-mp4|movie|encode|frame-manifest|perf\/rename-video|perf\/delete-video|perf\/video-key|media\/file-rename|media\/file-delete)\b/;
  const http = MW.Infra.createHttp({
    baseURL,
    guard(path) {
      if (MW.Atelier?.practicing && /^\/api\/(?:rgpj\/(?:save|open|episodes)|episodes|project\/(?:delete|load)|workshop\/(?:publish|apply|delete)|perf\/(?:save|delete))/.test(path)) throw Error('当前是练习副本，先结束练习并另存后再执行');
      if (S.ui.previewDoc && WRITE_API.test(path)) {
        const err = new Error('正在看示例画面，不能保存或导出。先切回「我的画面」');
        err.status = 409;
        throw err;
      }
    },
  });
  const request = (path, body, timeout) => {
    const started = performance.now();
    body=MW.EditWorkspace?.transport(path,body)||body;
    return http.request(path, body, timeout).then(r=>{if(r?.doc)MW.EditWorkspace?.restore(r.doc);return r;}).then(
      (r) => {
        const ms = performance.now() - started;
        if (ms > 5000 && !/^\/api\/(?:logs|movie|encode)\b/.test(String(path || ''))) {
          MW.Log?.warn('api', `接口响应较慢：${String(path || '').split('?')[0]} ${Math.round(ms)}ms`);
        }
        return r;
      },
      (e) => {
        if (!/^\/api\/logs\//.test(String(path || ''))) {
          MW.Log?.error('api', `请求失败：${String(path || '').split('?')[0]}`, {
            status: e?.status || 0,
            message: e?.message || String(e),
          });
        }
        throw e;
      }
    );
  };
  // 回声角色表的 SpeechRate 是合成语音的相对调节量，不是每分钟字数。
  // 普通摸工坊工程仍沿用绝对字速；回声手工定时、配音时长、行覆盖优先。
  MW.echoCast = (doc = S.doc) => doc?.overrides?.global?.echoTiming ?? (doc?.meta?.author === '回声工坊工程' || (doc === S.doc && S.source?.kind === 'rgpj'));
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
  const movieOptions=(doc, data={})=>({
    ...data,
    doc:MW.SoundMagic.compatible(timingInput(doc),true),
    ...MW.Preferences.rules(),
    biaSize:MW.Preferences.current.biaSize,
    heartGap:MW.Preferences.current.heartGap,
    biaFont:MW.Preferences.current.biaFont,
    heartPic:MW.Preferences.current.heartPic,
    heartShape:MW.Preferences.current.heartShape,
  });
  const exportRaw=(doc,format,compat,forceSplitClip,tracks,extra)=>request('/api/export',{doc,format,compat:!!compat,forceSplitClip:!!forceSplitClip,source:S.source?.path||S.mediaSource||'',...(Array.isArray(tracks)?{tracks}:{}),...(extra&&typeof extra==='object'?extra:{}),...MW.Preferences.rules()},30000);
  async function compileForPreview(doc,previewOptions){
    // 新服务解析原稿。旧服务仅在编译副本中拆出声音头，刷新时还原。
    const adjusted=S.ui.previewDoc?doc:timingInput(doc);
    const [r,preview]=await Promise.all([request('/api/compile',{doc:MW.SoundMagic.compatible(doc,true),...MW.Preferences.rules(),preview:adjusted===doc&&!S.ui.previewDoc?previewOptions:undefined},30000),adjusted!==doc&&exportRaw(MW.SoundMagic.compatible(adjusted),'json')]);
    if(preview){r.timeline=JSON.parse(preview.content).timeline;r.summary.stats=r.timeline.stats;}
    return r;
  }
  async function exportDoc(doc,format,compat,forceSplitClip,tracks){
    const extra=arguments[5]&&typeof arguments[5]==='object'?arguments[5]:null;
    const adjusted=/^(srt|csv|manifest|xml|premiere|json)$/.test(format)?MW.SoundMagic.compatible(timingInput(doc)):doc;
    if(adjusted===doc||format!=='json')return exportRaw(adjusted,format,compat,forceSplitClip,tracks,extra);
    const [source,proof]=await Promise.all([exportRaw(doc,format,compat,forceSplitClip,tracks,extra),exportRaw(adjusted,format,compat,forceSplitClip,tracks,extra)]);
    const obj=JSON.parse(source.content);obj.timeline=JSON.parse(proof.content).timeline;
    source.content=JSON.stringify(obj,null,2);source.bytes=new TextEncoder().encode(source.content).length;source.stats=obj.timeline.stats;
    return source;
  }
  const API = (MW.api = {
    health: () => request('/api/health', undefined, 5000),
    bootstrap: () => request('/api/bootstrap').then(r=>{const doc=MW.SoundMagic.restore(r.doc);MW.EditWorkspace?.bindCopy(doc,r.doc);return {...r,doc};}),
    compile: compileForPreview,
    save: (name, doc, mediaSource, extra = {}) => request('/api/project/save', { name, doc, mediaSource, ...extra }, 30000),
    load: (name, episode, readOnly = false) => request('/api/project/load?name=' + encodeURIComponent(name) + (episode ? '&episode=' + encodeURIComponent(episode) : '') + (readOnly ? '&readOnly=1' : ''), undefined, 15000),
    projectEpisodes: (action, data = {}) => request('/api/project/episodes', { action, name: S.localBundle?.name || '', ...data }, 60000),
    projects: () => request('/api/projects'),
    deleteProject: name=>request('/api/project/delete',{name}),
    exportDoc,
    exportSave: (payload) => request('/api/export/save', payload, 60000),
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
    rgpjOpen: (path, episode, inspectOnly=false, readOnly=false) => request('/api/rgpj/open', { path, episode, inspectOnly, readOnly:!!readOnly }, 60000),
    logClient: (entries) => request('/api/logs/client', { entries }, 8000),
    logRead: (tail=1000) => request('/api/logs/read', { tail }, 15000),
    logExport: (uiText, meta) => request('/api/logs/export', { uiText, meta }, 30000),
    projectOpenBytes: (filename, data, episode, inspectOnly=false) => request('/api/project/open-bytes', { filename, data, episode, inspectOnly }, 60000),
    rgpjSave: (doc, episode) => request('/api/rgpj/save', { doc, episode, path:S.source?.path||'',createOnly:!!S.source?.draft }, 60000),
    rgpjEpisodes: (action, data={}) => request('/api/rgpj/episodes', { action, path:S.source?.path||'', ...data }, 60000),
    episodes: () => request('/api/episodes', undefined, 10000),
    movie: (action, data) => request('/api/movie', typeof data==='string' ? {action,id:data} : {
      action, source:S.source?.path, options:movieOptions(S.doc, data)
    }, 60000).then(r=>r.job),
    movieDoc: (action, doc, data={}, source=S.source?.path) => request('/api/movie',
      action==='status' || action==='cancel' ? {action,id:data}
        : {action, source:source||undefined, options:movieOptions(doc, data)}, 60000).then(r=>r.job),
    audioEnvelope: (path, fps = 30, tick = 1) => request('/api/audio/envelope', { path, fps, tick }, 20000),
    audioProbe: (path) => request('/api/audio/probe', { path }, 15000),
    audioConvert: (path, format = 'wav') => request('/api/audio/convert', { path, format }, 60000),
    assetFrames: (path) => request('/api/asset/frames', { path }, 15000),
    dialogPick: (opts) => request('/api/dialog/pick', opts || {}, 120000),
    fsList: (dir, kind = 'any', showHidden = false) => request('/api/fs/list', { dir: dir || '', kind, showHidden: !!showHidden }, 15000),
    fsPreview: (path) => request('/api/fs/preview', { path }, 30000),
    ffmpeg: (probe = false) => request(probe ? '/api/ffmpeg?probe=1' : '/api/ffmpeg', undefined, 15000),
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
    videoRename: (path, newName) => request('/api/perf/rename-video', { path, newName }, 15000),
    videoDelete: (path) => request('/api/perf/delete-video', { path }, 15000),
    videoKeySet: (path, superkey) => request('/api/perf/video-key', { path, superkey }, 15000),
    // 专业素材库右键：改 / 删工程内和上传库里的素材文件（外部原件服务端会拒绝）
    assetFileRename: (path, newName) => request('/api/media/file-rename', { path, newName }, 15000),
    assetFileDelete: (path) => request('/api/media/file-delete', { path }, 15000),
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
    // 程序化背景、内置配乐/音效与内置音色不是磁盘图片，不能拼成 portraits/*.png。
    if (/^(?:bg|bgm|sfx|tone):/i.test(k)) return /^(?:bgm|sfx):/i.test(k) ? (MW.builtinAudioURL?.(k) || '') : '';
    if (/^(?:音乐_|音效_)/.test(k)) return MW.builtinAudioURL?.(k) || '';
    if (/^char:/i.test(k)) { k = k.slice(5); if (k === 'bai' || k === 'hei') k += '-normal'; }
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
    if (/\.(png|jpe?g|webp|gif|bmp|wav|mp3|ogg|m4a|flac|aac|opus|wma|aiff|aif|m4b|mp4|webm|mov|otf|ttf|woff2?)$/i.test(k)) return '/api/asset?path=' + encodeURIComponent(k.replace(/\\/g, '/'));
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
  MW.takeLineRefs=doc=>lineRefs.get(doc);
  MW.restoreLineRefs=(doc,refs)=>lineRefs.set(doc,refs||new Map());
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
    MW.EditWorkspace?.bindCopy(copy,S.doc);
    return copy;
  };
  // 两个卡片视图共用同一套锚点定位。优先匹配原来的前后缀，兼容重复台词。
  MW.rowAnchor=(before,after,i)=>{
    if(!before?.[i]||!after.length)return -1;
    if(before[i].raw===after[i]?.raw)return i;
    const shifted=i+after.length-before.length;
    if(before[i].raw===after[shifted]?.raw)return shifted;
    let best=-1;
    for(let j=0;j<after.length;j++)if(after[j].raw===before[i].raw&&(best<0||Math.abs(j-i)<Math.abs(best-i)))best=j;
    return best<0?Math.min(i,after.length-1):best;
  };
  function historySelection(){
    return {sel:S.selection.line,avgSelection:S.mode==='avg'?S.avg?.selected?.slice():undefined};
  }
  function pushUndo(label) {
    if (!S.doc) return;
    S.undo.push({ doc: MW.historyDoc(), time: S.time, ...historySelection(), label: label || '编辑', at: Date.now() });
    if (S.undo.length > 60) S.undo.shift();
    S.redo.length = 0;
    S.ui.dirty = true;
    MW.emit('history');
  }
  function undo() {
    if (!S.undo.length) return MW.toast('没有可撤销的操作', 'warn');
    const cur = { doc: MW.historyDoc(), time: S.time, ...historySelection(), label: '当前', at: Date.now() };
    const prev = S.undo.pop();
    S.redo.push(cur);
    MW.EditWorkspace?.bindCopy(prev.doc,S.doc);
    S.doc = prev.doc;
    S.time = prev.time || 0;
    S.selection.line = prev.sel || 0;
    S.ui.dirty = true;
    MW.emit('doc',{history:true,avgSelection:prev.avgSelection});
    MW.emit('history');
    MW.scheduleCompile(30);
    MW.Atelier.toastUndo('剧本',prev.label,()=>{if(S.redo.at(-1)===cur)redo();else MW.toast('已继续编辑，重做记录已更新');});
  }
  function redo() {
    if (!S.redo.length) return MW.toast('没有可重做的操作', 'warn');
    const cur = { doc: MW.historyDoc(), time: S.time, ...historySelection(), label: '撤销点', at: Date.now() };
    const next = S.redo.pop();
    S.undo.push(cur);
    MW.EditWorkspace?.bindCopy(next.doc,S.doc);
    S.doc = next.doc;
    S.time = next.time || 0;
    S.selection.line = next.sel || 0;
    S.ui.dirty = true;
    MW.emit('doc',{history:true,avgSelection:next.avgSelection});
    MW.emit('history');
    MW.scheduleCompile(30);
    MW.toast('已重做');
  }
  MW.undo = undo; MW.redo = redo;
  MW.mark = pushUndo;

  // 同一套行号迁移服务于文本编辑、卡片和时间轴。同步提交，避免连续输入时旧响应覆盖新行。
  function applyScript(text, relocation) {
    const doc = S.doc, old = doc.rgl;
    if (old === text && !relocation) return text;
    const ov = doc.overrides?.lines || {};
    const refs=lineRefs.get(doc);
    if (refs?.size || old.includes('mw-pos:') || old.includes('机位:') || Object.keys(ov).length) {
      const a = old.split('\n'), b = text.split('\n');
      const ambiguous = new Set();
      if (!relocation) {
        // 一次统计，长剧本编辑不能为每行重新扫描全文。
        const counts = rows => {
          const result = new Map();
          for (const raw of rows) result.set(raw, (result.get(raw) || 0) + 1);
          return result;
        };
        const after = counts(b);
        for (const [raw, count] of counts(a)) {
          const remaining = after.get(raw) || 0;
          if (count !== remaining && Math.max(count, remaining) > 1) ambiguous.add(raw);
        }
      }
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
          if(!relocation && ambiguous.has(a[source-1]))continue;
          updated.set(dest,ref);
        }
        lineRefs.set(doc,updated);
      }
      const next={}, conflicts=[...(doc.overrides?.lineConflicts||[])];
      const destination=n=>relocation?relocation(n):map.get(n);
      let newlyConflicted=0;
      for (const [key,value] of Object.entries(ov)) {
        const source=Number(key),raw=Number.isInteger(source)?a[source-1]:null;
        if(!relocation && ambiguous.has(raw) && MW.dialogParts(raw) && value && Object.keys(value).length){
          const id=value.id||newLineIdentity(),saved=clone(value);
          saved.id=id;if(saved.fade)saved.fade={...saved.fade,id};
          conflicts.push({id,sourceLine:source,raw,overrideData:saved});newlyConflicted++;continue;
        }
        const n=destination(source);if(n>0&&n<=b.length)next[n]=value;
      }
      if (doc.overrides) {doc.overrides.lines=next;doc.overrides.lineConflicts=conflicts;}
      if(newlyConflicted){
        doc.rgl=text;
        MW.emit('line-conflicts',{count:conflicts.length});
        MW.toast(`检测到 ${newlyConflicted} 条重复对白的覆盖属性无法安全匹配，已暂存；请在剧本栏恢复绑定或撤销本次文本编辑。`,'warn');
      }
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
  MW.commitSource = (input,relocate) => {
    const start=input.selectionStart, end=input.selectionEnd;
    const st=input.scrollTop, sl=input.scrollLeft;
    const source=MW.CommandZh.source(input);
    const next=applyScript(source,relocate);
    if (next!==source) {
      MW.CommandZh.load(input,next);
      input.setSelectionRange(start,end);
      input.scrollTop=st; input.scrollLeft=sl;
    }
  };
  async function mutateScript(fn, label, opts = {}) {
    const old = S.doc.rgl, before=S.selection.line;
    const arr = lines();
    const newRgl = (fn(arr) || arr).join('\n');
    if (newRgl === old && !opts.forceMove) { MW.scheduleCompile(0); return; }
    const after=opts.select ?? S.selection.line;
    S.selection.line=before; pushUndo(label);
    applyScript(newRgl,opts.relocate);
    if (typeof opts.afterApply === 'function') opts.afterApply();
    S.selection.line=clamp(after,1,lines().length);
    MW.emit('doc',{willCompile:true});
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
  MW.copyScriptLine=raw=>{
    if(/^\s*<compose>:/.test(raw)){
      const cut=raw.indexOf(',data=');
      if(cut<0)return raw;
      try{
        const head=raw.slice(0,cut+6),data=JSON.parse(raw.slice(cut+6));
        data.实例编号=newLineIdentity();
        return head+JSON.stringify(data);
      }catch{return raw;}
    }
    const match=raw.match(/^(\s*#\s*mw-(?:sequence|global):)(.+)$/);
    if(!match)return raw;
    try{const data=JSON.parse(match[2]);data.id=newLineIdentity();return match[1]+JSON.stringify(data);}catch{return raw;}
  };
  MW.duplicateLine = (line) => {
    const copied=clone(MW.getOv(line));
    return mutateScript((a) => {
      if (line < 1 || line > a.length) return a;
      a.splice(line, 0, MW.copyScriptLine(a[line - 1]));
      S.selection.line = line + 1;
      return a;
    }, '复制该行',{select:line+1,relocate:n=>n>line?n+1:n,afterApply:()=>MW.cloneLineOverrideTo(line+1,copied)});
  };
  MW.moveLine = (line, dir) => {
    if (!Number.isInteger(line) || ![-1,1].includes(dir) || line<1 || line>lines().length || line+dir<1 || line+dir>lines().length) return;
    return mutateScript((a) => {
    const i = line - 1, j = i + dir;
    if (i < 0 || j < 0 || i >= a.length || j >= a.length) return a;
    [a[i], a[j]] = [a[j], a[i]];
    S.selection.line = j + 1;
    return a;
  }, dir < 0 ? '上移' : '下移',{relocate:n=>n===line?line+dir:n===line+dir?line:n,forceMove:true});
  };

  /** 只改正文，保留说话人、方法与音效 */
  function dialogParts(raw) {
    const m = String(raw).match(/^(\s*\[[^\]]+\](?:<[^>]*>)*\\?[:：])([\s\S]*?)((?:<[^>]+>)*(?:\{[^{}]*\})*)$/);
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
    return mutateScript((a) => { if (line >= 1 && line <= a.length) a[line - 1] = text; return a; }, label, {relocate:n=>n>line?n+text.split('\n').length-1:n});
  };

  /* ---------------- 富文本 ---------------- */
  // 旧版内核仅在传入图标表时处理手动换行。无图标的文本也走同一 Rust 分支。
  const manualLabel = /\[(?:#|p|n|r|\^)\]/;
  function parseRich(text,glyphs){
    text=String(text??'');
    return MW.Rules.call('richText',{text,glyphs:glyphs??(manualLabel.test(text)?{}:undefined)});
  }
  const normalizedSpans=new WeakMap();
  MW.displaySpans=b=>{
    const spans=b.spans||[];
    if(normalizedSpans.has(spans))return normalizedSpans.get(spans);
    const result=spans.some(s=>manualLabel.test(s.text))&&b.text?parseRich(b.text,b.glyphs):spans;
    normalizedSpans.set(spans,result);return result;
  };
  MW.parseRich = parseRich;
  // 多人同屏时，后面的人是陪衬，不要把一句对白读两次或叠画两个对话框。
  MW.dialogueText = (d) => {
    const sp=d?.speakers?.[0], text=String(d?.text||''), name=sp?.name||'';
    // 无专属气泡的临时人物可以借旁白出场，回声仍能直接显示「姓名：台词」。
    const m=/^(?:旁白|NPC)$/.test(name)&&text.match(/^([\p{L}\d·]{1,12})[：:]\s*(?=[“「『"])/u);
    return m?{name:m[1],text:text.slice(m[0].length)}:{name:name.replace(/^NPC(?=[\u4e00-\u9fff])/u,''),text};
  };
  // 轨道标签和字幕反复取同一行；仅缓存纯字符串，不共享可变样式对象。
  const plainText=new Map();
  MW.on('project',()=>plainText.clear());
  MW.plain = (text) => {
    if(plainText.has(text))return plainText.get(text);
    const result=parseRich(text).map(s=>s.text).join('')||'';
    if(typeof text==='string'&&text.length<=2048){
      if(plainText.size>=1024)plainText.delete(plainText.keys().next().value);
      plainText.set(text,result);
    }
    return result;
  };
  function richHTML(text) {
    return parseRich(text).map((s) => {
      let st = '';
      if (s.fg) st += `color:${esc(s.fg)};`;
      if (s.bg) st += `background:${esc(s.bg)};`;
      if (s.fs) st += `font-size:${clamp(s.fs, 10, 72)}px;`;
      const cls = ['rt' + (s.bold ? '-b' : ''), s.italic ? 'rt-i' : '', s.underline ? 'rt-u' : '', s.strike ? 'rt-x' : ''].filter(Boolean).join(' ');
      return `<span class="${cls}" style="${st}">${esc(s.text).replace(/\n/g,'<br>')}</span>`;
    }).join('');
  }
  MW.richHTML = richHTML;

  /** 行类型解析（用于段落卡片） */
  function parseLine(raw) {
    const s = String(raw == null ? '' : raw);
    const t = MW.SoundMagic?.visual(s.trim())??s.trim();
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
    m = t.match(/^<fx:([A-Za-z0-9_]+\.[A-Za-z0-9_.-]+)(?:=([^<>]*))?>:([\s\S]*)$/);
    if (m) return { type: 'fx', kind: 'fx', action: m[1], target: m[2] || '', body: m[3], raw };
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
  // 稳定行身份保存在工程覆盖层中，不依赖易变的 RGL 行号；行编辑/移动由 applyScript 同步迁移。
  function newLineIdentity() {
    return globalThis.crypto?.randomUUID?.() || `mw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,12)}`;
  }
  MW.lineIdentity = (line, create=true) => {
    if (!S.doc || !line) return null;
    const ov=MW.getOv(line);
    const entries=Object.entries(S.doc.overrides?.lines||{});
    const used=new Set(entries.filter(([n])=>Number(n)!==Number(line)).map(([,v])=>v?.id).filter(Boolean));
    if (ov.id && !used.has(ov.id)) return ov.id;
    if (!create) return null;
    let id; do { id=newLineIdentity(); } while(used.has(id));
    MW.ensureOv(line).id=id;
    S.ui.dirty=true;
    return id;
  };
  MW.lineByIdentity = id => {
    if (!id || !S.doc) return 0;
    for (const [line,ov] of Object.entries(S.doc.overrides?.lines||{})) if (ov?.id===id) return Number(line)||0;
    return 0;
  };
  MW.cloneLineOverrideTo = (line, source) => {
    if(!S.doc||!line)return null;
    const copied=clone(source||{});
    if(!Object.keys(copied).length)return copied;
    S.doc.overrides.lines[String(line)]=copied;
    if(copied.id||copied.fade){
      const id=MW.lineIdentity(line,true);
      copied.id=id;
      if(copied.fade)copied.fade={...copied.fade,id};
    }
    S.ui.dirty=true;
    MW.emit('overrides',{line});
    return copied;
  };
  MW.lineIdentityConflicts = () => clone(S.doc?.overrides?.lineConflicts || []);
  MW.resolveLineIdentityConflict = (id, line) => {
    const conflicts=S.doc?.overrides?.lineConflicts||[],index=conflicts.findIndex(x=>x.id===id),item=conflicts[index];
    if(!item||!line||MW.getLine(line)!==item.raw||MW.parseLine(item.raw).type!=='dialog')return false;
    if(Object.keys(MW.getOv(line)).length){MW.toast('目标对白已有覆盖属性，请先选择空白目标行。','warn');return false;}
    pushUndo('恢复对白身份冲突');
    const value=clone(item.overrideData||{}),used=new Set(Object.entries(S.doc.overrides.lines||{}).filter(([n])=>Number(n)!==Number(line)).map(([,v])=>v?.id).filter(Boolean));
    if(!value.id||used.has(value.id))value.id=MW.lineIdentity(line,true);
    if(value.fade)value.fade={...value.fade,id:value.id};
    S.doc.overrides.lines[String(line)]=value;conflicts.splice(index,1);
    S.ui.dirty=true;MW.emit('line-conflicts',{count:conflicts.length});MW.emit('doc');
    compileNow();MW.toast('对白身份和覆盖属性已恢复','ok');return true;
  };
  MW.discardLineIdentityConflict = id => {
    const conflicts=S.doc?.overrides?.lineConflicts||[],index=conflicts.findIndex(x=>x.id===id);
    if(index<0)return false;
    pushUndo('丢弃对白身份冲突');conflicts.splice(index,1);S.ui.dirty=true;
    MW.emit('line-conflicts',{count:conflicts.length});MW.emit('doc');compileNow();MW.toast('已丢弃暂存的对白覆盖属性','warn');return true;
  };

  MW.fadeKeys = fade => fade.keys?.length ? clone(fade.keys) : [{t:0,o:0,e:'匀速'},{t:fade.frames,o:100,e:'匀速'}];
  MW.setFadeKeys = (line,keys) => {
    const fade=MW.getOv(line).fade;
    if(!fade || keys.length<2 || keys[0].t!==0 || keys.at(-1).t!==fade.frames || keys.at(-1).o!==100 ||
       keys.some(({t,o,e},i)=>!Number.isInteger(t)||(i&&t<=keys[i-1].t)||!Number.isInteger(o)||o<0||o>100||!Object.hasOwn(MW.SceneEngine.curves,e))) {
      MW.toast('关键帧需要按时间排列，透明度范围为 0 到 100。','warn');return false;
    }
    MW.setOv(line,{fade:{...fade,keys:clone(keys)}},{label:'编辑本句透明度'});return true;
  };
  MW.setLineFade = (line, durationFrames) => {
    const p=MW.parseLine(MW.getLine(line));
    if (p.type!=='dialog') return MW.toast('淡入只能添加到对白句子上','warn');
    const frames=Math.max(0,Math.min(600,Math.round(Number(durationFrames)||0)));
    const old=MW.getOv(line).fade,keys=old?.keys?.length?MW.fadeKeys(old):null;
    if(frames && keys){
      if(frames<keys.length-1){MW.toast('时长放不下所有透明度关键帧，请先删掉部分中间点。','warn');return false;}
      keys.forEach((k,i)=>{k.t=Math.min(frames-keys.length+1+i,Math.max(i?keys[i-1].t+1:0,Math.round(k.t*frames/old.frames)));});
    }
    const needsId=frames>0&&!MW.lineIdentity(line,false);
    if(needsId)pushUndo('设置本句淡入');
    const id=frames>0?MW.lineIdentity(line,true):null;
    return MW.setOv(line,{fade:frames ? {id,frames,anchor:old?.anchor||'dialogue-start',target:'speakers',...(keys?{keys}:{})} : null},{history:!needsId,label:frames?'设置本句淡入':'移除本句淡入'});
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
  // 一次只发送一个预览请求。未完成时只保留最后一次输入；不按键排长队，也不等停笔。
  let compileTimer=null, pendingCompile=null, compiling=null, previewHead=null;
  const previewClient=newLineIdentity();
  MW.on('project',()=>{previewHead=null;});

  // 不在显示中的对象上逐项打补丁。先拼完整时间轴，再一次切换所有读取端。
  function unpackPreview(r,head){
    const p=r.patch;
    if(!p)return r;
    if(!head||!r.revision||p.base!==head.revision||!Array.isArray(p.segments)
      ||!Number.isSafeInteger(p.length)||p.length<0||p.length>head.timeline.segments.length+p.segments.length
      ||!['text','appearance','same','diff'].includes(p.kind))return null;
    const old=head.timeline,tl={...(p.meta||old)},segs=old.segments.slice(0,p.length);
    for(const s of p.segments){
      if(!Number.isInteger(s?.index)||s.index<0||s.index>=p.length||!s.scene)return null;
      segs[s.index]=s;
    }
    for(let i=old.segments.length;i<p.length;i++)if(!segs[i])return null;
    if(p.kind==='text'){
      const s=p.segments[0];
      if(p.segments.length!==1||p.length!==old.segments.length||!s.dialogue||p.meta
          ||s.line!==old.segments[s.index].line||s.start!==old.segments[s.index].start)return null;
      if(p.through!=null){
        if(!Number.isInteger(p.through)||p.through<=s.index||p.through>p.length)return null;
        for(let i=s.index+1;i<p.through;i++){
          const prev=segs[i];
          if(prev.dialogue)return null;
          segs[i]={...prev,scene:{...prev.scene,bubbles:s.scene.bubbles.map(b=>({...b}))}};
        }
      }
    }
    if(p.kind==='appearance'){
      const s=p.segments[0];
      if(p.segments.length!==1||p.length!==old.segments.length||p.meta||p.shift
          ||!Number.isInteger(p.through)||p.through<=s.index||p.through>p.length
          ||old.segments[s.index].line!==s.line||!s.scene.camera||!s.scene.weather)return null;
      // 仅传递内核标记为持续生效的画面参数。单次闪光、震屏和人物透明度留在本句。
      const {camera,weather,grade,dim,vignette,flashColor}=s.scene;
      for(let i=s.index+1;i<p.through;i++){
        const item=segs[i];
        segs[i]={...item,scene:{...item.scene,camera:{...camera},weather:{...weather},grade,dim,vignette,flashColor}};
      }
    }
    if(p.shift){
      // Rust 只对一行一段、无其他时钟依赖的顺排工程下发这个指令。
      const s=p.segments[0],d=p.shift;
      if(p.kind!=='text'||p.segments.length!==1||s.index!==s.line-1||!Number.isSafeInteger(d)
        ||p.stats?.totalFrames!==old.totalFrames+d||old.stmts.length!==p.length)return null;
      const moved=t=>t>s.start?t+d:t;
      const stmts=old.stmts.slice();
      stmts[s.index]={...stmts[s.index],frames:s.frames,end:s.end};
      for(let i=s.index+1;i<segs.length;i++){
        const prev=segs[i],start=prev.start+d,end=prev.end+d;
        const bubbles=prev.scene.bubbles.map(b=>({...b,startFrame:moved(b.startFrame)}));
        segs[i]={...prev,start,end,stmtStart:start,stmtEnd:end,scene:{...prev.scene,bubbles}};
        stmts[i]={...stmts[i],start,end};
      }
      tl.chapters=old.chapters.map(c=>({...c,start:moved(c.start),end:moved(c.end)}));
      tl.stmts=stmts;tl.stats=p.stats;tl.totalFrames=p.stats.totalFrames;
    }
    tl.segments=segs;
    return {...r,timeline:tl,summary:r.summary||(p.stats?{...head.summary,stats:p.stats,chapters:tl.chapters}:head.summary),
      diagnostics:r.diagnostics||head.diagnostics};
  }

  async function compileLatest({seq,doc}){
    if(doc!==S.doc||seq!==S._seq)return;
    try{
      MW.EchoOrder?.ensure?.(doc);
      const base=previewHead?.doc===doc?previewHead:null;
      const wire=await API.compile(doc,{client:previewClient,base:base?.revision||0});
      if(doc!==S.doc)return;
      // 过时响应可以当下一次请求的内部基线，但绝不显示。丢包/版本不对就请求完整快照。
      let r=unpackPreview(wire,base);
      if(!r){
        previewHead=null;
        if(seq!==S._seq)return;
        r=await API.compile(doc,{client:previewClient,base:0});
        if(doc!==S.doc)return;
      }
      if(!r.timeline||!r.summary)throw Error('未取得完整时间轴');
      const direct=base?.timeline===S.tl;
      previewHead=r.revision?{doc,revision:r.revision,timeline:r.timeline,summary:r.summary,diagnostics:r.diagnostics}:null;
      if(seq!==S._seq)return;
      // 只允许对「正在显示的直接前一版」做局部 DOM 刷新。跳过了中间版就重新同步。
      const change=direct&&r.patch?{kind:r.patch.kind,segments:r.patch.segments,shift:r.patch.shift,
        through:r.patch.through,metadata:!!r.patch.meta}:null;
      if(change?.kind==='appearance')change.previous=S.tl.segments[change.segments[0].index];
      if(change?.kind==='text'||change?.kind==='appearance'){
        const s=change.segments[0];
        if(realFor===S.tl)realFor=r.timeline;
        if(!change.shift&&!(change.through>s.index+1)&&indexedTimeline===S.tl){
          indexedTimeline=r.timeline;
          if(byLine.get(s.line)?.index===s.index)byLine.set(s.line,s);
        }
      }
      S.tl=r.timeline;S.summary=r.summary;S.diags=r.diagnostics||{errors:[],warnings:[]};
      // 只合并到编辑器，避免污染服务端增量诊断的基线。
      const soundWarnings=MW.SoundMagic.warnings();
      if(soundWarnings.length)S.diags={...S.diags,warnings:[...(S.diags.warnings||[]),...soundWarnings]};
      S.ui.compileMs=r.elapsedMs||0;S.ui.compileBusy=false;S.ui.compileError=null;
      if(S.time>S.tl.totalFrames)S.time=Math.max(0,S.tl.totalFrames-1);
      MW.emit('compiled',change);
      if(change&&change.kind!=='same'&&seq===S._seq)MW.emit('preview-ready');
    }catch(e){
      previewHead=null;
      if(seq!==S._seq||doc!==S.doc)return;
      S.ui.compileBusy=false;S.ui.compileError=e.message||String(e);
      MW.emit('compile-state');MW.toast('编译失败：'+S.ui.compileError,'err');console.error(e);
    }
  }
  async function drainCompiles(){
    try{
      while(pendingCompile){const job=pendingCompile;pendingCompile=null;await compileLatest(job);}
    }finally{compiling=null;}
  }
  function flushCompile(){
    clearTimeout(compileTimer);compileTimer=null;
    return compiling||(compiling=Promise.resolve().then(drainCompiles));
  }
  function queueCompile(){
    pendingCompile={doc:S.doc,seq:++S._seq};
    const wasBusy=S.ui.compileBusy;
    S.ui.compileBusy=true;S.ui.compileError=null;
    if(!wasBusy)MW.emit('compile-state');
  }
  function compileNow(){
    if(!S.doc)return Promise.resolve();
    queueCompile();return flushCompile();
  }
  MW.compileNow=compileNow;
  MW.scheduleCompile=(ms=0)=>{
    if(!S.doc)return;
    queueCompile();
    // 直接输入用微任务合并同一轮事件，不再经过浏览器的最小定时器延迟。
    if(ms<=0)flushCompile();
    else if(!compiling&&compileTimer==null)compileTimer=setTimeout(flushCompile,Math.min(6,ms));
  };

  /* ---------------- 选择与时间 ---------------- */
  MW.selectLine = (line, opts = {}) => {
    if (!line) { S.selection.line = 0; MW.emit('selection'); return; }
    const changed=S.selection.line!==line;
    S.selection.line = line;
    if (opts.seek !== false) {
      const seg = MW.stmtOfLine(line) || MW.segmentOfLine(line);
      if (seg) S.time = clamp(seg.start,0,Math.max(0,S.tl.totalFrames-1));
    }
    MW.emit('selection',{reveal:opts.reveal??(changed&&opts.seek!==false)});
    MW.emit('tick');
  };
  MW.seekFrame = (f, opts = {}) => {
    const total = S.tl ? S.tl.totalFrames : 0;
    S.time = clamp(Math.round(f), 0, Math.max(0, total - 1));
    if (opts.select !== false) {
      const seg = MW.segAt(S.time);
      if (seg && seg.line !== S.selection.line) { S.selection.line = seg.line; MW.emit('selection',{reveal:opts.reveal!==false,seek:true}); }
    }
    MW.emit('tick');
  };
  MW.play = () => {
    if (!S.tl || S.tl.totalFrames <= 0) return MW.toast('还没有可播放的内容', 'warn');
    S.playing = true;
    try { MW.__resetPreviewClock?.(); MW.__kickPreviewLoop?.(); } catch (e) {}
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

  /* ---------------- 媒体音量（媒体定义里的 volume，播放/试听/出片共用） ----------------
   * 回声工坊写 0–100 百分比；旧示例工程里用 0–1 小数（0.5 = 50%）。默认（缺省）按 100% 处理。 */
  function mediaGainNumber(v) {
    if (v == null || v === '') return 1;
    const n = Number(v);
    if (!Number.isFinite(n)) return 1;
    if (n <= 1) return Math.max(0, n);
    return Math.max(0, n / 100);
  }
  let mediaVolKey = null, mediaVolMap = new Map();
  MW.mediaVolumeGain = (name) => {
    const raw = String(name == null ? '' : name).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!raw) return 1;
    const text = (S.doc && S.doc.media) || '';
    if (mediaVolKey !== text) {
      mediaVolKey = text;
      mediaVolMap = new Map();
      try {
        for (const m of (MW.MediaCodec?.parseMediaText?.(text) || [])) {
          if (m.type === 'Audio' || m.type === 'BGM') {
            mediaVolMap.set(m.name, mediaGainNumber(m.args && m.args.volume));
          }
        }
      } catch (e) { /* 解析失败时按默认音量处理 */ }
    }
    return mediaVolMap.has(raw) ? mediaVolMap.get(raw) : 1;
  };

  /* ---------------- 视频引用同步（重命名视频路径时只改 <fx:video.*> 的 src=…） ----------------
   * 普通正文、其他视频（含前缀相同的路径）和无法确认的视频行都不会被改动；
   * 计划失败时调用方必须不修改文件和工程，并给出明确提示。 */
  function videoRefNorm(p) { return String(p == null ? '' : p).trim().replace(/\\/g, '/').toLowerCase(); }
  function sameVideoRef(a, b) { return videoRefNorm(a) === videoRefNorm(b); }
  function patchVideoLine(raw, matchSrc, patch) {
    const Sx = MW.ShowSyntax;
    const a = Sx?.parseInternalLine?.(raw);
    if (!a || !String(a.action || '').startsWith('video.') || a.action === 'video.stop') return raw;
    const tokens = Sx.splitTop(a.body || '', ',，').map((t) => t.trim()).filter(Boolean);
    if (!tokens.length) return raw;
    const srcTok = tokens.find((tok) => { const eq = Sx.splitEq(tok); return eq && eq[0].trim() === 'src'; });
    if (!srcTok) return raw;
    const srcEq = Sx.splitEq(srcTok);
    if (!matchSrc(Sx.decodeVal(srcEq[1]))) return raw;
    const out = [], seen = new Set();
    for (const tok of tokens) {
      const eq = Sx.splitEq(tok), k = eq ? eq[0].trim() : '';
      if (k && Object.hasOwn(patch, k)) { out.push(k + '=' + Sx.quoteVal(patch[k])); seen.add(k); continue; }
      out.push(tok);
    }
    for (const k of Object.keys(patch)) if (!seen.has(k)) out.push(k + '=' + Sx.quoteVal(patch[k]));
    return Sx.internalLine(a.def, a.target, out.join(','));
  }
  MW.sameVideoRef = sameVideoRef;
  MW.renameVideoScriptPlan = (text, oldPath, newPath) => {
    const src = String(text || '');
    const lines = src.split('\n');
    const changed = [], failed = [];
    const matchSrc = (p) => sameVideoRef(p, oldPath);
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const Sx = MW.ShowSyntax;
      const a = Sx?.parseInternalLine?.(raw);
      if (a && String(a.action || '').startsWith('video.') && a.action !== 'video.stop') {
        const tokens = Sx.splitTop(a.body || '', ',，').map((t) => t.trim()).filter(Boolean);
        const srcTok = tokens.find((tok) => { const eq = Sx.splitEq(tok); return eq && eq[0].trim() === 'src'; });
        if (!srcTok) continue;
        const srcEq = Sx.splitEq(srcTok);
        if (!matchSrc(Sx.decodeVal(srcEq[1]))) continue;
        const next = patchVideoLine(raw, matchSrc, { src: newPath });
        let ok = next !== raw;
        if (ok) {
          const check = Sx.parseInternalLine(next);
          const t2 = check ? Sx.splitTop(check.body || '', ',，').map((t) => t.trim()).filter(Boolean) : [];
          const s2 = t2.find((tok) => { const eq = Sx.splitEq(tok); return eq && eq[0].trim() === 'src'; });
          ok = !!check && String(check.action || '').startsWith('video.') &&
            !!s2 && sameVideoRef(Sx.decodeVal(Sx.splitEq(s2)[1]), newPath);
        }
        if (!ok) failed.push(i + 1);
        else { lines[i] = next; changed.push(i + 1); }
      } else if (/<\s*fx\s*[:：]\s*video/i.test(raw) && raw.includes(oldPath)) {
        // 看起来是视频指令但解析失败、又提到旧路径：不能确认是否属于该视频引用，宁可失败不改。
        failed.push(i + 1);
      }
    }
    if (failed.length) {
      return { ok: false, lines: src.split('\n'), changed: [], error: `剧本第 ${failed.slice(0, 5).join('、')} 行无法确认视频引用，未做任何修改` };
    }
    return { ok: true, lines, changed };
  };

  /* ---------------- 工程 ---------------- */
  // 当前剧集名：打开 .rgpj 时来自 source，打开本地完整 .emprojects 时来自 localBundle。
  MW.currentEpisode = () => {
    const direct = S.source?.episode || S.localBundle?.episode || '';
    if (direct) return String(direct);
    const eps = S.episodes?.length ? S.episodes : (S.localBundle?.episodes || []);
    return eps.length === 1 ? String(eps[0] || '') : '';
  };
  // 最近一次载入/保存的文档指纹：用来区分“确实改过”与只亮着脏标记的旧状态。
  function docSignature(doc) {
    if (!doc) return '';
    try {
      return JSON.stringify([doc.meta, doc.config, doc.media, doc.chars, doc.rgl, doc.overrides, doc.portraits, MW.EditWorkspace?.signature(doc)]);
    } catch (e) { return ''; }
  }
  let savedSig = '';
  MW.markSaved = (doc) => { savedSig = docSignature(doc); };
  MW.hasUnsavedDocChanges = () => {
    if (!S.ui.dirty || !S.doc) return false;
    if (savedSig && docSignature(S.doc) === savedSig) {
      S.ui.dirty = false; MW.emit('save-state');
      return false;
    }
    return true;
  };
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
      const episode=MW.currentEpisode();
      const episodes=[...(S.episodes||[])];
      const name=asName||S.localBundle?.name||title;
      MW.Composer?.persistDraft?.();
      const owner=S.doc, revision=S._seq, raw=owner.rgl;
      const copy=name===title?owner:{...owner,meta:{...owner.meta,name}};
      MW.EditWorkspace?.bindCopy(copy,owner);
      const sentSig=docSignature(copy);
      const extra={};
      if(episode)extra.episode=episode;
      if(episodes.length)extra.episodes=episodes;
      if(S.source?.kind==='rgpj'&&S.source.path)extra.originPath=S.source.path;
      const r = await API.save(name,copy,S.source?.path || S.localBundle?.path || S.mediaSource,extra);
      if(owner!==S.doc)return r;
      if(revision!==S._seq || raw!==owner.rgl || docSignature(copy)!==sentSig){
        // 保存期间只是触发了一次编译刷新（内容与发送时一致）时仍算已保存；
        // 只有真的有新输入才不能给较新的修改盖上“已保存”。
        if(docSignature(owner)===sentSig){
          savedSig=sentSig;S.ui.dirty=false;S.ui.lastSaved=Date.now();S.ui.saveError=null;MW.emit('save-state');
          return r;
        }
        S.ui.dirty=true;MW.autosave();if(!silent)MW.toast('上一次已保存，新修改还未保存','warn');return r;
      }
      if(r.bundle||r.episodes){
        const next=[...(r.episodes||episodes)];
        S.episodes=next;
        if(S.source){S.source.episodes=next;if(r.episode)S.source.episode=r.episode;}
        S.localBundle={name:r.name||name,path:r.path||'',episode:r.episode||episode,episodes:next};
      }
      S.ui.dirty = false;
      savedSig = docSignature(owner);
      S.ui.lastSaved = Date.now();
      MW.Home?.remember({name:r.name||name,title:name});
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
    const docDirty = MW.hasUnsavedDocChanges();
    const what=[docDirty?'工程改动':'',MW.Composer?.unsaved?'演出草稿或候场内容':''].filter(Boolean);
    return !what.length || await MW.native.confirm(what.join('、')+'还未保存。继续会丢弃这些改动。要继续吗？', '未保存改动');
  };
  let replacing=false;
  MW.replaceProject = async (load,{dirty=false,source=false,focus,keepTabs=false,keepSource=false}={}) => {
    if(replacing||MW.Atelier?.practicing)return false;
    replacing=true;
    try{
      if(MW.Perf?.pending)await MW.Perf.pending;
      if(MW.Composer?.pending)await MW.Composer.pending;
      MW.pause();MW.Perf?.exit();
      const owner=S.doc, raw=owner?.rgl;
      const prevSource=S.source, prevBundle=S.localBundle;
      const r=await load();if(!r?.doc)throw Error('工程为空');MW.EditWorkspace?.restore(r.doc);
      if(owner!==S.doc||raw!==owner?.rgl||MW.Atelier?.practicing)throw Error('打开时原稿有变化，已取消切换，请重试。');
      if(MW.Composer?.active)MW.Composer.exit();
      if(MW.Composer?.pending)await MW.Composer.pending;
      MW.Composer?.suspend();
      const eps=r.episodes||[];
      const asSource=!!source && r.kind !== 'emprojects';
      S.mediaSource=r.mediaSource || (asSource?r.sourcePath:null);
      if(asSource){
        S.source={kind:'rgpj',path:r.sourcePath,episode:r.episode,episodes:eps};
        S.episodes=eps;S.localBundle=null;
      }else if(keepSource&&(prevSource||prevBundle)){
        const nextEps=eps.length?eps:(prevSource?.episodes||prevBundle?.episodes||[]);
        S.source=prevSource?{...prevSource,episode:r.episode||prevSource.episode,episodes:nextEps}:null;
        S.episodes=nextEps;
        S.localBundle=(r.bundle||eps.length||prevBundle)?{name:r.name||prevBundle?.name||'',path:r.mediaSource||prevBundle?.path||'',episode:r.episode||prevBundle?.episode||'',episodes:nextEps}:null;
      }else{
        S.source=null;
        S.episodes=eps;
        S.localBundle=(r.bundle||eps.length)?{name:r.name||'',path:r.mediaSource||r.path||'',episode:r.episode||'',episodes:eps}:null;
      }
      S.doc=r.doc;S.undo=[];S.redo=[];S.time=0;S.selection.line=0;
      // 新建/应用工坊等以“未保存草稿”打开时不能把当前内容记成已保存，否则关闭会漏问。
      savedSig = dirty ? '' : docSignature(r.doc);
      MW.EchoOrder?.ensure?.(S.doc);
      S.tl=null;S.summary=r.summary||null;S.diags=r.diagnostics||{errors:[],warnings:[]};
      Object.assign(S.ui,{dirty,saveError:null,lastSaved:0,search:'',filterIssues:false});
      MW.Home?.enter();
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
      if(r){
        MW.Home?.remember({name,title:r.doc.meta.name||name});
        const pt=r.portability;
        const healed=pt&&pt.autoRelinked>0?`（已自动找回 ${pt.autoRelinked} 个素材${pt.relinkedByFingerprint>0?`，其中 ${pt.relinkedByFingerprint} 个按内容指纹识别`:''}）`:(pt&&pt.missing>0?`（仍有 ${pt.missing} 个素材待定位）`:'');
        MW.toast(`已打开「${r.doc.meta.name || name}」${healed}`,pt&&pt.missing>0?'warn':'ok');
      }
    } catch (e) { MW.toast('打开失败：' + e.message, 'err'); }
  };
  MW.autosave = debounce(() => {
    if (!S.doc || !S.ui.dirty || S.ui.saving || S.ui.previewDoc || MW.Atelier?.practicing) return;
    if (localStorage.getItem('mw.autosave') === 'off') return;
    MW.saveProject(true).catch(() => {});
  }, 1600);

  /* ---------------- Toast ---------------- */
  MW.toast = (msg, kind = 'ok', ms) => {
    const root = $('#toastRoot');
    if (!root) return;
    const text = String(msg ?? '');
    const level = kind === 'err' ? 'err' : kind === 'warn' ? 'warn' : 'ok';
    const dur = Number.isFinite(ms) ? ms : (level === 'err' ? 5200 : level === 'warn' ? 3800 : 2600);
    // 相同文案去重，并将同屏数量上限控制在 5 条以内
    const dup = Array.from(root.querySelectorAll('.toast:not(.out)')).find((n) => n.dataset.toastMsg === text && n.dataset.toastKind === level);
    if (dup) { dup.remove(); }
    while (root.children.length >= 5) { root.firstElementChild.remove(); }
    const el = document.createElement('div');
    el.className = 'toast ' + (level === 'err' ? 'err' : level === 'warn' ? 'warn' : '');
    el.dataset.toastMsg = text;
    el.dataset.toastKind = level;
    el.setAttribute('role', level === 'err' || level === 'warn' ? 'alert' : 'status');
    el.innerHTML = `<svg><use href="#i-${level === 'ok' ? 'check' : 'warning'}"/></svg><span>${esc(text)}</span>${level === 'ok' ? '' : '<button type="button" class="toast-x" aria-label="关闭提示" title="关闭">×</button>'}`;
    root.appendChild(el);
    let timer = null, closed = false;
    const dismiss = () => {
      if (closed) return; closed = true;
      clearTimeout(timer);
      el.classList.add('out');
      setTimeout(() => el.remove(), 240);
    };
    const arm = (delay) => { clearTimeout(timer); timer = setTimeout(dismiss, delay); };
    el.querySelector('.toast-x')?.addEventListener('click', dismiss);
    el.querySelector('.toast-x')?.addEventListener('pointerenter', () => clearTimeout(timer));
    el.querySelector('.toast-x')?.addEventListener('pointerleave', () => { if (!closed) arm(1600); });
    arm(dur);
  };

  /* ---------------- 偏好 ---------------- */
  try {
    S.volume = Number(localStorage.getItem('mw.volume') ?? 0.7);
    S.loop = localStorage.getItem('mw.loop') === '1';
    S.ui.snap = localStorage.getItem('mw.snap') !== 'off';
  } catch (e) { /* file:// 下可能不可用 */ }
  MW.pref = (k, v) => { try { localStorage.setItem('mw.' + k, v); } catch (e) {} };

  /* ---------------- 剧本跟随播放（专业/AVG 共用） ----------------
   * 默认开启：播放时剧本列表/卡片跟着播放头滚动并高亮当前行；
   * 顶部【剧本跟随播放】按钮可随时关闭，方便玩家自由滚动、修改别的行。 */
  try { S.ui.followPlay = localStorage.getItem('mw.followPlay') !== '0'; } catch (e) { S.ui.followPlay = true; }
  MW.FollowPlay = {
    get on() { return S.ui.followPlay !== false; },
    set(v) {
      S.ui.followPlay = !!v;
      try { localStorage.setItem('mw.followPlay', S.ui.followPlay ? '1' : '0'); } catch (e) {}
      MW.emit('follow-play', { on: S.ui.followPlay });
    },
    toggle() { MW.FollowPlay.set(!MW.FollowPlay.on); },
    line() {
      if (!S.tl) return 0;
      const seg = MW.segAt(S.time);
      return seg ? seg.line : 0;
    },
  };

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
