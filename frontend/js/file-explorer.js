/* Layer: feature (file-explorer)
 * Responsibility: 内置素材资源管理器（快速访问/路径栏/类型过滤/搜索/多选/预览/键盘操作），
 *                 零延迟替代每次冷启动 PowerShell 的系统文件选择框。
 * Depends: window.MW (core, Dialogs, api.fsList/fsPreview, native.pickFiles)。
 * Exposes: MW.FileExplorer.pickFiles(opts) -> Promise<string[]>。
 */
(function () {
  'use strict';
  const MW = window.MW;
  if (!MW) return;
  const { esc, icon, cleanPath } = MW;

  const KIND_EXTS = {
    image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'],
    audio: ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'm4b', 'aac', 'opus', 'wma', 'aiff', 'aif'],
    font: ['ttf', 'otf', 'ttc'],
  };
  const IMAGE_EXTS = new Set(KIND_EXTS.image);
  const AUDIO_EXTS = new Set(KIND_EXTS.audio);
  const FONT_EXTS = new Set(KIND_EXTS.font);
  const VIDEO_EXTS = new Set(['mp4', 'm4v', 'webm', 'mov', 'mkv']);
  const MAX_GRID_THUMB_BYTES = 16 * 1024 * 1024;
  const MAX_THUMB_CACHE = 200;
  const LIST_VIEW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><g stroke="currentColor" stroke-width="1.85" stroke-linecap="round" fill="none"><line x1="4" y1="6.5" x2="20" y2="6.5"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17.5" x2="20" y2="17.5"/></g></svg>';
  const SORT_LABELS = { name: '名称', mtime: '修改时间', size: '大小' };

  function loadPref(key, allowed, fallback) {
    try {
      const v = localStorage.getItem(key);
      return allowed.includes(v) ? v : fallback;
    } catch (e) { return fallback; }
  }
  function savePref(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { /* 忽略本地存储失败 */ }
  }

  function parseFilter(filter) {
    if (!filter) return { exts: null, hasAll: false, label: '' };
    const parts = String(filter).split('|');
    const groups = [];
    let hasAll = false;
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const label = parts[i].trim();
      const pats = parts[i + 1].split(';').map((s) => s.trim()).filter(Boolean);
      const exts = [];
      for (const p of pats) {
        if (p === '*.*' || p === '*') { hasAll = true; continue; }
        const m = p.match(/^\*\.([A-Za-z0-9_]+)$/);
        if (m) exts.push(m[1].toLowerCase());
      }
      if (exts.length) groups.push({ label, exts });
    }
    const first = groups[0];
    return { exts: first ? first.exts.slice() : null, hasAll, label: first ? first.label : '' };
  }

  function filterFor(kind, filter) {
    const parsed = parseFilter(filter);
    if (parsed.exts && parsed.exts.length) {
      return { exts: parsed.exts, hasAll: parsed.hasAll, label: parsed.label };
    }
    if (KIND_EXTS[kind]) return { exts: KIND_EXTS[kind].slice(), hasAll: true, label: '' };
    return { exts: null, hasAll: true, label: parsed.label || '' };
  }

  function getRecent() {
    try {
      const a = JSON.parse(localStorage.getItem('mw.explorer.recent') || '[]');
      return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x) : [];
    } catch (e) { return []; }
  }
  function pushRecent(dir) {
    if (!dir) return;
    try {
      const key = dir.toLowerCase();
      const next = [dir, ...getRecent().filter((x) => x.toLowerCase() !== key)].slice(0, 8);
      localStorage.setItem('mw.explorer.recent', JSON.stringify(next));
    } catch (e) { /* 忽略本地存储失败 */ }
  }
  function lastDir(kind) {
    try { return localStorage.getItem('mw.explorer.dir.' + kind) || localStorage.getItem('mw.explorer.dir') || ''; } catch (e) { return ''; }
  }
  function rememberDir(kind, dir) {
    if (!dir) return;
    try {
      localStorage.setItem('mw.explorer.dir.' + kind, dir);
      localStorage.setItem('mw.explorer.dir', dir);
    } catch (e) { /* 忽略 */ }
  }

  function isAbsPath(p) {
    return /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(String(p || '').trim());
  }
  function baseName(p) {
    const s = String(p || '').replace(/[\\/]+$/, '');
    const parts = s.split(/[\\/]/);
    return parts[parts.length - 1] || s || p;
  }
  function fmtSize(n) {
    if (n == null || n === 0) return '';
    if (n < 1024) return n + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = n, i = -1;
    do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
    return (v >= 10 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i];
  }
  function fmtMtime(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    if (isNaN(d.getTime())) return '';
    const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fmtMtimeShort(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    if (isNaN(d.getTime())) return '';
    const p = (x) => String(x).padStart(2, '0');
    const nowY = new Date().getFullYear();
    if (d.getFullYear() === nowY) return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function fileCat(e) {
    if (e.dir) return 'dir';
    const ext = String(e.ext || '').toLowerCase();
    if (IMAGE_EXTS.has(ext)) return 'image';
    if (AUDIO_EXTS.has(ext)) return 'audio';
    if (FONT_EXTS.has(ext)) return 'font';
    if (VIDEO_EXTS.has(ext)) return 'video';
    return 'file';
  }
  function fileIconName(e) {
    return ({ dir: 'folder', image: 'image', audio: 'music', font: 'text', video: 'film', file: 'note' })[fileCat(e)] || 'note';
  }
  function typeLabel(e) {
    if (e.dir) return '文件夹';
    const ext = String(e.ext || '').toUpperCase();
    const cat = fileCat(e);
    const zh = ({ image: '图片', audio: '音频', font: '字体', video: '视频', file: '文件' })[cat] || '文件';
    return ext ? zh + ' · ' + ext : zh;
  }
  function joinDir(dir, name) {
    const sep = String(dir || '').includes('\\') ? '\\' : '/';
    return String(dir || '').replace(/[\\/]+$/, '') + sep + name;
  }

  let activeOverlay = null;
  function ensureOverlayHost() {
    let host = document.getElementById('fxModalRoot');
    if (!host) {
      host = document.createElement('div');
      host.id = 'fxModalRoot';
      host.className = 'modal-root fx-modal-root';
      host.setAttribute('aria-hidden', 'true');
      host.setAttribute('role', 'dialog');
      host.setAttribute('aria-modal', 'true');
      document.body.appendChild(host);
    }
    return host;
  }

  function openPicker(opts, resolve) {
    const kind = ['image', 'audio', 'font'].includes(opts.kind) ? opts.kind : 'any';
    const dirOnly = !!opts.dirOnly;
    const multiple = dirOnly ? false : !!opts.multiple;
    const title = opts.title || (dirOnly ? '选择文件夹' : kind === 'image' ? '选择图片' : kind === 'audio' ? '选择音频' : kind === 'font' ? '选择字体' : '选择文件');
    const filterInfo = dirOnly ? { exts: null, hasAll: true, label: '' } : filterFor(kind, opts.filter);
    const st = {
      dir: '', parent: null, entries: [], roots: [], drives: [],
      filterInfo, dirPick: '',
      loading: true, error: '', selected: new Set(), active: '', visible: [],
      search: '', showAll: dirOnly ? true : !filterInfo.exts, truncated: false,
      history: [], histIndex: -1, preview: null, previewToken: 0,
      lastClicked: '', busy: false, recent: getRecent(),
      sortBy: loadPref('mw.explorer.sortBy', ['name', 'mtime', 'size'], 'name'),
      sortDir: loadPref('mw.explorer.sortDir', ['asc', 'desc'], 'asc'),
      view: loadPref('mw.explorer.view', ['list', 'grid'], 'list'),
    };
    const thumbCache = new Map();
    const thumbQueue = [];
    const thumbPending = new Set();
    let thumbInflight = 0;
    let thumbEpoch = 0;
    let thumbObserver = null;
    let reqSeq = 0;
    let finished = false;
    let result = null;
    let el = {};
    let searchTimer = null;

    function thumbKeyOf(entry) { return entry.path + '@' + (entry.mtime || 0); }
    function cacheThumb(key, val) {
      if (thumbCache.has(key)) thumbCache.delete(key);
      thumbCache.set(key, val);
      while (thumbCache.size > MAX_THUMB_CACHE) {
        const oldest = thumbCache.keys().next().value;
        thumbCache.delete(oldest);
      }
    }
    function disconnectThumbObserver() {
      if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
      thumbQueue.length = 0;
      thumbPending.clear();
    }
    function applyThumbToTile(tile, dataUrl, alt) {
      const box = tile.querySelector('.fx-thumb');
      if (!box) return;
      box.classList.add('has-img');
      box.classList.remove('is-loading-thumb');
      box.innerHTML = `<img src="${dataUrl}" alt="${esc(alt)}" decoding="async">`;
    }
    function drainThumbQueue() {
      if (finished || st.view !== 'grid') return;
      const myEpoch = thumbEpoch;
      while (thumbInflight < 3 && thumbQueue.length) {
        const job = thumbQueue.shift();
        if (!job || job.epoch !== myEpoch) continue;
        if (thumbCache.has(job.key)) {
          const hit = thumbCache.get(job.key);
          if (hit.dataUrl && job.tile.isConnected) applyThumbToTile(job.tile, hit.dataUrl, job.name);
          continue;
        }
        if (typeof MW.api?.fsPreview !== 'function') break;
        thumbInflight++;
        MW.api.fsPreview(job.path).then((d) => {
          if (d && d.kind === 'image' && d.dataUrl) {
            cacheThumb(job.key, { dataUrl: d.dataUrl });
            if (!finished && myEpoch === thumbEpoch && job.tile.isConnected) {
              applyThumbToTile(job.tile, d.dataUrl, job.name);
            }
          } else {
            cacheThumb(job.key, { error: true });
            if (job.tile.isConnected) job.tile.querySelector('.fx-thumb')?.classList.remove('is-loading-thumb');
          }
        }).catch(() => {
          cacheThumb(job.key, { error: true });
          if (job.tile.isConnected) job.tile.querySelector('.fx-thumb')?.classList.remove('is-loading-thumb');
        }).finally(() => {
          thumbInflight--;
          thumbPending.delete(job.key);
          drainThumbQueue();
        });
      }
    }
    function observeGridThumbs() {
      disconnectThumbObserver();
      if (st.view !== 'grid' || !el.list) return;
      const tiles = el.list.querySelectorAll('.fx-row[data-fx-thumb-key]');
      if (!tiles.length) return;
      const enqueue = (tile) => {
        const key = tile.dataset.fxThumbKey;
        const entry = st.visible[Number(tile.dataset.fxRow)];
        if (!key || !entry) return;
        const cached = thumbCache.get(key);
        if (cached) {
          if (cached.dataUrl) applyThumbToTile(tile, cached.dataUrl, entry.name);
          return;
        }
        if (thumbPending.has(key)) return;
        thumbPending.add(key);
        tile.querySelector('.fx-thumb')?.classList.add('is-loading-thumb');
        thumbQueue.push({ key, path: entry.path, name: entry.name, tile, epoch: thumbEpoch });
        drainThumbQueue();
      };
      if (typeof IntersectionObserver !== 'function') {
        tiles.forEach(enqueue);
        return;
      }
      thumbObserver = new IntersectionObserver((items) => {
        for (const it of items) {
          if (!it.isIntersecting) continue;
          const tile = it.target;
          thumbObserver?.unobserve(tile);
          enqueue(tile);
        }
      }, { root: el.list, rootMargin: '120px 0px' });
      tiles.forEach((t) => thumbObserver.observe(t));
    }

    if (activeOverlay && typeof activeOverlay.close === 'function') {
      try { activeOverlay.close(); } catch (e) { /* 忽略 */ }
    }
    const host = ensureOverlayHost();
    const prevFocus = document.activeElement;
    let overlayBox = null;
    function focusablesInOverlay() {
      if (!overlayBox) return [];
      return Array.from(overlayBox.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'))
        .filter((x) => !x.disabled && !x.closest('[hidden]') && x.getClientRects().length);
    }
    function closeOverlay() {
      if (finished) return;
      finished = true;
      disconnectThumbObserver();
      document.removeEventListener('keydown', onOverlayKey, true);
      host.classList.remove('open');
      host.setAttribute('aria-hidden', 'true');
      host.innerHTML = '';
      if (activeOverlay && activeOverlay.host === host && activeOverlay.close === closeOverlay) activeOverlay = null;
      if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) && prevFocus.getClientRects().length) {
        try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
      }
      resolve(result || []);
    }
    function onOverlayKey(e) {
      if (!host.classList.contains('open')) return;
      if (e.key === 'Escape') {
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        if (e.target === el.path) { e.preventDefault(); e.stopImmediatePropagation(); el.path.value = st.dir || ''; el.path.blur(); return; }
        if (tag === 'input' && e.target === el.search && el.search.value) {
          e.preventDefault(); e.stopImmediatePropagation();
          el.search.value = ''; st.search = ''; st.active = ''; renderList(); renderPreview();
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        closeOverlay();
        return;
      }
      if (e.key === 'Tab') {
        const list = focusablesInOverlay();
        if (!list.length) { e.preventDefault(); e.stopImmediatePropagation(); return; }
        const i = list.indexOf(document.activeElement);
        if (i === -1) { e.preventDefault(); e.stopImmediatePropagation(); (e.shiftKey ? list[list.length - 1] : list[0]).focus(); }
        else if (e.shiftKey && i === 0) { e.preventDefault(); e.stopImmediatePropagation(); list[list.length - 1].focus(); }
        else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); e.stopImmediatePropagation(); list[0].focus(); }
        else { e.stopImmediatePropagation(); }
      }
    }
    host.innerHTML = `
      <div class="modal-scrim" data-fx-close="1"></div>
      <div class="modal xwide" role="document">
        <div class="modal-head">
          <div class="mh-body">
            <div class="modal-title" id="fxModalTitle">${esc(title)}</div>
          </div>
          <button type="button" class="modal-close" data-fx-close="1" aria-label="关闭"><svg><use href="#i-close"/></svg></button>
        </div>
        <div class="modal-body no-pad"><div class="fx-explorer" data-fx-root>
        <aside class="fx-side">
          <div class="fx-side-title">快速访问</div>
          <div class="fx-places" data-fx-places></div>
          <div class="fx-side-title" data-fx-recent-title hidden>最近使用</div>
          <div class="fx-places" data-fx-recent></div>
          <div class="fx-side-title" data-fx-drives-title hidden>磁盘</div>
          <div class="fx-places" data-fx-drives></div>
        </aside>
        <section class="fx-main">
          <div class="fx-toolbar">
            <button type="button" class="fx-ico" data-fx-back title="后退" aria-label="后退">${icon('chevron-left')}</button>
            <button type="button" class="fx-ico" data-fx-forward title="前进" aria-label="前进">${icon('chevron-right')}</button>
            <button type="button" class="fx-ico" data-fx-up title="上一级（Backspace）" aria-label="上一级">${icon('arrow-up')}</button>
            <button type="button" class="fx-ico" data-fx-refresh title="刷新当前文件夹" aria-label="刷新">${icon('refresh')}</button>
            <input class="input fx-path" data-fx-path aria-label="当前文件夹路径" spellcheck="false" autocomplete="off" placeholder="输入或粘贴文件夹路径后回车">
            <button type="button" class="btn small" data-fx-go>前往</button>
            <label class="fx-search"><span>${icon('search')}</span><input class="input" data-fx-search aria-label="在当前文件夹筛选" placeholder="在当前文件夹筛选" autocomplete="off"></label>
            <button type="button" class="btn small ghost" data-fx-system title="打开系统文件选择框（桌面版为进程内原生对话框）">系统选择框</button>
          </div>
          <div class="fx-subbar">
            <div class="fx-crumbs" data-fx-crumbs aria-label="路径面包屑"></div>
            <div class="fx-viewtools" aria-label="排序与视图">
              <label class="fx-sortwrap" title="排序方式">
                <select class="fx-sort-select" data-fx-sort-select aria-label="排序字段">
                  <option value="name">名称</option>
                  <option value="mtime">修改时间</option>
                  <option value="size">大小</option>
                </select>
              </label>
              <button type="button" class="fx-ico fx-sortdir" data-fx-sort-dir title="切换升序/降序" aria-label="切换排序方向">${icon('arrow-up')}</button>
              <div class="fx-viewseg" role="group" aria-label="显示模式">
                <button type="button" class="fx-viewbtn" data-fx-view="list" title="列表视图" aria-label="列表视图" aria-pressed="${st.view === 'list'}">${LIST_VIEW_SVG}</button>
                <button type="button" class="fx-viewbtn" data-fx-view="grid" title="预览网格视图" aria-label="预览网格视图" aria-pressed="${st.view === 'grid'}">${icon('grid')}</button>
              </div>
            </div>
          </div>
          <div class="fx-body">
            <div class="fx-listwrap">
              <div class="fx-listhead" data-fx-listhead ${st.view === 'grid' ? 'hidden' : ''}>
                <span class="fx-checkcol">${multiple ? `<input type="checkbox" data-fx-all aria-label="全选当前可见文件">` : ''}</span>
                <button type="button" class="fx-namecol fx-sortbtn" data-fx-sort="name" aria-sort="none"><span>名称</span><i class="fx-sort-ind" aria-hidden="true"></i></button>
                <button type="button" class="fx-sizecol fx-sortbtn" data-fx-sort="size" aria-sort="none"><span>大小</span><i class="fx-sort-ind" aria-hidden="true"></i></button>
                <button type="button" class="fx-timecol fx-sortbtn" data-fx-sort="mtime" aria-sort="none"><span>修改时间</span><i class="fx-sort-ind" aria-hidden="true"></i></button>
              </div>
              <div class="fx-list${st.view === 'grid' ? ' is-grid' : ''}" data-fx-list role="listbox" aria-multiselectable="${multiple ? 'true' : 'false'}"></div>
              <div class="fx-status" data-fx-status role="status"></div>
            </div>
            <aside class="fx-preview" data-fx-preview aria-label="文件预览"></aside>
          </div>
        </section>
      </div></div>
        <div class="modal-foot"><div class="fx-foot">
          <label class="fx-showall" data-fx-showall-wrap ${filterInfo.exts ? '' : 'hidden'}><input type="checkbox" data-fx-showall ${st.showAll ? 'checked' : ''}> 显示其他文件</label>
          <span class="fx-count" data-fx-count>正在准备…</span>
          <span class="fx-sp"></span>
          <button type="button" class="btn ghost" data-fx-close="1">取消</button>
          <button type="button" class="btn primary" data-fx-ok disabled>选择</button>
        </div></div>
      </div>`;
    host.setAttribute('aria-labelledby', 'fxModalTitle');
    host.classList.add('open');
    host.setAttribute('aria-hidden', 'false');
    overlayBox = host.querySelector('.modal');
    activeOverlay = { host, close: closeOverlay };
    host.onclick = (e) => {
      if (e.target.closest('[data-fx-close]')) closeOverlay();
    };
    document.addEventListener('keydown', onOverlayKey, true);
    const box = overlayBox;
    el = {
      box,
      root: box.querySelector('[data-fx-root]'),
      path: box.querySelector('[data-fx-path]'),
      search: box.querySelector('[data-fx-search]'),
      go: box.querySelector('[data-fx-go]'),
      back: box.querySelector('[data-fx-back]'),
      forward: box.querySelector('[data-fx-forward]'),
      up: box.querySelector('[data-fx-up]'),
      refresh: box.querySelector('[data-fx-refresh]'),
      system: box.querySelector('[data-fx-system]'),
      crumbs: box.querySelector('[data-fx-crumbs]'),
      listhead: box.querySelector('[data-fx-listhead]'),
      sortSelect: box.querySelector('[data-fx-sort-select]'),
      sortDirBtn: box.querySelector('[data-fx-sort-dir]'),
      viewBtns: [...box.querySelectorAll('[data-fx-view]')],
      sortBtns: [...box.querySelectorAll('[data-fx-sort]')],
      list: box.querySelector('[data-fx-list]'),
      status: box.querySelector('[data-fx-status]'),
      preview: box.querySelector('[data-fx-preview]'),
      places: box.querySelector('[data-fx-places]'),
      recent: box.querySelector('[data-fx-recent]'),
      recentTitle: box.querySelector('[data-fx-recent-title]'),
      drives: box.querySelector('[data-fx-drives]'),
      drivesTitle: box.querySelector('[data-fx-drives-title]'),
      all: box.querySelector('[data-fx-all]'),
      showAllWrap: box.querySelector('[data-fx-showall-wrap]'),
      showAll: box.querySelector('[data-fx-showall]'),
      count: box.querySelector('[data-fx-count]'),
      ok: box.querySelector('[data-fx-ok]'),
    };
    bind();
    el.root.tabIndex = -1;
    el.root.focus({ preventScroll: true });
    const preferred = (isAbsPath(opts.initialDir) ? cleanPath(opts.initialDir) : '') || lastDir(kind);
    loadDir(preferred, { push: true, fallback: true }).then(() => {
      if (!finished && !el.root.contains(document.activeElement)) el.root.focus({ preventScroll: true });
    });
    const modal = overlayBox;

    function sortEntries(arr) {
      const mul = st.sortDir === 'desc' ? -1 : 1;
      const cmpName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
      return arr.slice().sort((a, b) => {
        const dirDiff = (b.dir ? 1 : 0) - (a.dir ? 1 : 0);
        if (dirDiff !== 0) return dirDiff;
        if (st.sortBy === 'mtime') {
          const diff = (Number(a.mtime) || 0) - (Number(b.mtime) || 0);
          if (diff !== 0) return diff * mul;
          return cmpName(a, b);
        }
        if (st.sortBy === 'size') {
          if (!a.dir && !b.dir) {
            const diff = (Number(a.size) || 0) - (Number(b.size) || 0);
            if (diff !== 0) return diff * mul;
          }
          return cmpName(a, b);
        }
        return cmpName(a, b) * mul;
      });
    }
    function visibleEntries() {
      const terms = st.search ? st.search.split(/\s+/).filter(Boolean) : [];
      const filtered = st.entries.filter((e) => {
        if (dirOnly && !e.dir) return false;
        if (!e.dir) {
          if (st.filterInfo && st.filterInfo.exts && !st.showAll && !st.filterInfo.exts.includes(String(e.ext || '').toLowerCase())) return false;
        }
        if (terms.length) {
          const name = String(e.name || '').toLowerCase();
          if (!terms.every((t) => name.includes(t))) return false;
        }
        return true;
      });
      return sortEntries(filtered);
    }
    function setSort(by, dir) {
      const nextBy = ['name', 'mtime', 'size'].includes(by) ? by : 'name';
      let nextDir = dir;
      if (!nextDir) {
        if (nextBy === st.sortBy) nextDir = st.sortDir === 'asc' ? 'desc' : 'asc';
        else nextDir = nextBy === 'name' ? 'asc' : 'desc';
      }
      st.sortBy = nextBy;
      st.sortDir = nextDir === 'desc' ? 'desc' : 'asc';
      savePref('mw.explorer.sortBy', st.sortBy);
      savePref('mw.explorer.sortDir', st.sortDir);
      updateChrome();
      renderList();
    }
    function setView(mode) {
      const next = mode === 'grid' ? 'grid' : 'list';
      if (st.view === next) return;
      st.view = next;
      savePref('mw.explorer.view', next);
      updateChrome();
      renderList();
    }
    function selectedEntries() {
      return st.entries.filter((e) => !e.dir && st.selected.has(e.path));
    }
    function setError(msg) { st.error = msg || ''; }

    async function fetchList(dir) {
      if (!MW.api || typeof MW.api.fsList !== 'function') throw new Error('当前环境没有内置文件浏览接口');
      return await MW.api.fsList(dir || '', kind);
    }

    async function loadDir(target, { push = true, fallback = true } = {}) {
      const seq = ++reqSeq;
      st.loading = true;
      st.error = '';
      if (!st.dir) renderList();
      updateStatus();
      let r = null;
      try {
        r = await fetchList(target);
      } catch (e) {
        if (seq !== reqSeq) return false;
        if (fallback && target) {
          try {
            r = await fetchList('');
          } catch (e2) {
            if (seq !== reqSeq) return false;
            st.loading = false;
            setError('无法读取文件夹：' + ((e2 && e2.message) || e2));
            if (st.dir) { renderAll(); } else { renderList(); renderPreview(); updateStatus(); }
            return false;
          }
        } else {
          st.loading = false;
          setError('无法打开文件夹：' + ((e && e.message) || e));
          if (st.path) st.path.value = st.dir;
          updateChrome();
          updateStatus();
          return false;
        }
      }
      if (seq !== reqSeq) return false;
      thumbEpoch++;
      disconnectThumbObserver();
      st.dir = r.dir || target || '';
      st.parent = r.parent || null;
      st.entries = Array.isArray(r.entries) ? r.entries : [];
      st.roots = Array.isArray(r.roots) ? r.roots : [];
      st.drives = Array.isArray(r.drives) ? r.drives : [];
      st.truncated = !!r.truncated;
      st.loading = false;
      st.error = '';
      st.selected.clear();
      st.active = '';
      st.lastClicked = '';
      st.dirPick = '';
      st.preview = null;
      st.search = '';
      if (el.search) el.search.value = '';
      if (push) {
        st.history = st.history.slice(0, st.histIndex + 1);
        st.history.push(st.dir);
        st.histIndex = st.history.length - 1;
      }
      rememberDir(kind, st.dir);
      pushRecent(st.dir);
      st.recent = getRecent();
      renderAll();
      return true;
    }

    function goTo(dir) {
      const target = cleanPath(dir || '');
      if (!target) return;
      if (target.toLowerCase() === String(st.dir || '').toLowerCase()) return;
      loadDir(target, { push: true, fallback: false }).then((ok) => {
        if (!ok && el.path) el.path.value = st.dir;
      });
    }
    function goBack() {
      if (st.histIndex <= 0) return;
      st.histIndex--;
      loadDir(st.history[st.histIndex], { push: false, fallback: false });
    }
    function goForward() {
      if (st.histIndex < 0 || st.histIndex >= st.history.length - 1) return;
      st.histIndex++;
      loadDir(st.history[st.histIndex], { push: false, fallback: false });
    }
    function goUp() {
      if (st.parent) goTo(st.parent);
    }

    function renderAll() {
      renderPlaces();
      renderCrumbs();
      renderChrome();
      renderList();
      renderPreview();
      updateStatus();
    }

    function renderPlaces() {
      if (!el.places) return;
      el.places.innerHTML = st.roots.map((r) => `<button type="button" class="fx-place" data-fx-go="${esc(r.path)}" title="${esc(r.path)}">${icon(r.icon || 'folder')}<span>${esc(r.label || baseName(r.path))}</span></button>`).join('') || '<div class="fx-side-empty">没有可用的快速位置</div>';
      el.places.querySelectorAll('[data-fx-go]').forEach((b) => { b.onclick = () => goTo(b.dataset.fxGo); });
      if (el.recentTitle) el.recentTitle.hidden = !st.recent.length;
      if (el.recent) {
        el.recent.innerHTML = st.recent.map((p) => `<button type="button" class="fx-place" data-fx-go="${esc(p)}" title="${esc(p)}">${icon('clock')}<span>${esc(baseName(p))}</span></button>`).join('');
        el.recent.querySelectorAll('[data-fx-go]').forEach((b) => { b.onclick = () => goTo(b.dataset.fxGo); });
      }
      if (el.drivesTitle) el.drivesTitle.hidden = !st.drives.length;
      if (el.drives) {
        el.drives.innerHTML = st.drives.map((r) => `<button type="button" class="fx-place" data-fx-go="${esc(r.path)}" title="${esc(r.path)}">${icon(r.icon || 'monitor')}<span>${esc(r.label || r.path)}</span></button>`).join('');
        el.drives.querySelectorAll('[data-fx-go]').forEach((b) => { b.onclick = () => goTo(b.dataset.fxGo); });
      }
    }

    function renderCrumbs() {
      if (!el.crumbs) return;
      const dir = st.dir;
      if (!dir) { el.crumbs.innerHTML = ''; return; }
      const parts = [];
      if (/^[A-Za-z]:[\\/]/.test(dir)) {
        const root = dir.slice(0, 3);
        parts.push({ label: root, path: root });
        const sep = dir.includes('\\') ? '\\' : '/';
        let cur = root.replace(/[\\/]+$/, '');
        for (const seg of dir.slice(3).split(/[\\/]+/).filter(Boolean)) {
          cur += sep + seg;
          parts.push({ label: seg, path: cur });
        }
      } else if (/^\/\//.test(dir)) {
        parts.push({ label: dir, path: dir });
      } else if (dir.startsWith('/')) {
        parts.push({ label: '/', path: '/' });
        let cur = '';
        for (const seg of dir.split('/').filter(Boolean)) {
          cur += '/' + seg;
          parts.push({ label: seg, path: cur });
        }
      } else {
        parts.push({ label: dir, path: dir });
      }
      el.crumbs.innerHTML = parts.map((p, i) => i === parts.length - 1
        ? `<span class="fx-crumb current" title="${esc(p.path)}">${esc(p.label)}</span>`
        : `<button type="button" class="fx-crumb" data-fx-go="${esc(p.path)}" title="${esc(p.path)}">${esc(p.label)}</button><span class="fx-crumb-sep">›</span>`).join('');
      el.crumbs.querySelectorAll('[data-fx-go]').forEach((b) => { b.onclick = () => goTo(b.dataset.fxGo); });
    }

    function updateChrome() {
      if (!el.path) return;
      el.path.value = st.dir || '';
      el.back.disabled = st.histIndex <= 0;
      el.forward.disabled = st.histIndex < 0 || st.histIndex >= st.history.length - 1;
      el.up.disabled = !st.parent;
      el.refresh.disabled = st.loading;
      el.system.disabled = st.busy;
      if (el.showAllWrap) el.showAllWrap.hidden = dirOnly || !st.filterInfo.exts;
      if (el.showAll) el.showAll.checked = st.showAll;
      if (el.listhead) el.listhead.hidden = st.view === 'grid';
      if (el.list) el.list.classList.toggle('is-grid', st.view === 'grid');
      if (el.sortSelect && el.sortSelect.value !== st.sortBy) el.sortSelect.value = st.sortBy;
      if (el.sortDirBtn) {
        const asc = st.sortDir === 'asc';
        el.sortDirBtn.innerHTML = icon(asc ? 'arrow-up' : 'arrow-down');
        const label = SORT_LABELS[st.sortBy] || '名称';
        const tip = `当前按${label}${asc ? '升序' : '降序'}，点击切换`;
        el.sortDirBtn.title = tip;
        el.sortDirBtn.setAttribute('aria-label', tip);
      }
      if (el.viewBtns) {
        for (const b of el.viewBtns) {
          const on = b.dataset.fxView === st.view;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        }
      }
      if (el.sortBtns) {
        for (const b of el.sortBtns) {
          const active = b.dataset.fxSort === st.sortBy;
          b.classList.toggle('is-sorted', active);
          b.setAttribute('aria-sort', active ? (st.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
          const ind = b.querySelector('.fx-sort-ind');
          if (ind) ind.textContent = active ? (st.sortDir === 'asc' ? '▲' : '▼') : '';
        }
      }
      if (el.root) el.root.classList.toggle('is-loading', st.loading);
    }
    function renderChrome() { updateChrome(); }

    function updateStatus() {
      if (!el.status) return;
      if (st.error) {
        el.status.textContent = st.error;
        el.status.classList.add('is-error');
      } else {
        el.status.classList.remove('is-error');
        if (st.loading) el.status.textContent = st.dir ? '正在读取文件夹…' : '正在打开资源管理器…';
        else if (st.truncated) el.status.textContent = '文件较多，只显示前 3000 项；可用筛选或路径栏缩小范围';
        else el.status.textContent = '';
      }
      const n = selectedEntries().length;
      if (dirOnly) {
        if (el.count) el.count.textContent = '文件夹：' + (st.dirPick || st.dir || '尚未读取');
        if (el.ok) {
          el.ok.disabled = !(st.dirPick || st.dir) || st.busy;
          el.ok.textContent = '选择此文件夹';
        }
      } else {
        if (el.count) {
          if (n === 1) el.count.textContent = '已选：' + selectedEntries()[0].name;
          else if (n > 1) el.count.textContent = '已选 ' + n + ' 个文件';
          else el.count.textContent = st.loading ? '正在准备…' : '未选择文件';
        }
        if (el.ok) {
          el.ok.disabled = n === 0 || st.busy;
          el.ok.textContent = multiple && n > 1 ? '选择 ' + n + ' 个' : '选择';
        }
      }
      if (el.all) {
        const files = st.visible.filter((e) => !e.dir);
        const chosen = files.filter((e) => st.selected.has(e.path)).length;
        el.all.checked = files.length > 0 && chosen === files.length;
        el.all.indeterminate = chosen > 0 && chosen < files.length;
      }
    }

    function renderList() {
      if (!el.list) return;
      disconnectThumbObserver();
      const prevTop = el.list.scrollTop;
      st.visible = visibleEntries();
      if (st.loading && !st.entries.length) {
        el.list.innerHTML = '<div class="fx-empty">正在读取文件夹…</div>';
        updateStatus();
        return;
      }
      if (!st.dir && st.error) {
        el.list.innerHTML = `<div class="fx-empty fx-error-state"><div>${esc(st.error)}</div><div class="fx-empty-actions"><button type="button" class="btn small" data-fx-retry>重试</button><button type="button" class="btn small ghost" data-fx-empty-system>系统选择框</button></div></div>`;
        el.list.querySelector('[data-fx-retry]').onclick = () => loadDir(lastDir(kind), { push: true, fallback: true });
        el.list.querySelector('[data-fx-empty-system]').onclick = () => openSystemPicker();
        updateStatus();
        return;
      }
      if (!st.visible.length) {
        const msg = st.search ? '没有匹配「' + esc(st.search) + '」的文件' : (st.filterInfo.exts && !st.showAll ? '这里没有可选的' + (kind === 'image' ? '图片' : kind === 'audio' ? '音频' : kind === 'font' ? '字体' : '文件') + '；可勾选「显示其他文件」' : '这个文件夹是空的');
        el.list.innerHTML = `<div class="fx-empty">${msg}</div>`;
        updateStatus();
        return;
      }
      if (st.view === 'grid') {
        el.list.innerHTML = st.visible.map((e, i) => {
          const checked = dirOnly ? (e.dir && st.dirPick === e.path) : (!e.dir && st.selected.has(e.path));
          const active = st.active === e.path;
          const cat = fileCat(e);
          const mtimeFull = fmtMtime(e.mtime);
          const mtimeShort = fmtMtimeShort(e.mtime);
          const canThumb = !e.dir && cat === 'image' && (Number(e.size) || 0) <= MAX_GRID_THUMB_BYTES;
          const tKey = canThumb ? thumbKeyOf(e) : '';
          const cached = canThumb ? thumbCache.get(tKey) : null;
          const hasImg = !!(cached && cached.dataUrl);
          const extTag = !e.dir && e.ext ? `<span class="fx-thumb-ext">${esc(String(e.ext).toUpperCase().slice(0, 6))}</span>` : '';
          const thumbInner = hasImg
            ? `<img src="${cached.dataUrl}" alt="${esc(e.name)}" decoding="async">`
            : `<span class="fx-thumb-ico fx-cat-${cat}">${icon(fileIconName(e))}</span>${extTag}`;
          const metaText = e.dir ? (mtimeShort || '文件夹') : ([mtimeShort, fmtSize(e.size)].filter(Boolean).join(' · ') || typeLabel(e));
          const tip = [e.path, mtimeFull ? '修改时间：' + mtimeFull : ''].filter(Boolean).join('\n');
          return `<div class="fx-row fx-tile${checked ? ' is-selected' : ''}${active ? ' is-active' : ''}${e.dir ? ' is-dir' : ''}" data-fx-row="${i}"${canThumb && !hasImg ? ` data-fx-thumb-key="${esc(tKey)}"` : ''} role="option" aria-selected="${checked ? 'true' : 'false'}" title="${esc(tip)}">
            ${multiple && !e.dir ? `<span class="fx-checkcol"><input type="checkbox" data-fx-check="${i}" ${checked ? 'checked' : ''} aria-label="选择 ${esc(e.name)}"></span>` : ''}
            <div class="fx-thumb${hasImg ? ' has-img' : ''}">${thumbInner}</div>
            <div class="fx-tile-info">
              <span class="fx-filename">${esc(e.name)}</span>
              <span class="fx-tile-meta">${esc(metaText)}</span>
            </div>
          </div>`;
        }).join('');
        el.list.scrollTop = prevTop;
        observeGridThumbs();
        updateStatus();
        return;
      }
      el.list.innerHTML = st.visible.map((e, i) => {
        const checked = dirOnly ? (e.dir && st.dirPick === e.path) : (!e.dir && st.selected.has(e.path));
        const active = st.active === e.path;
        const cat = fileCat(e);
        const mtimeText = fmtMtime(e.mtime) || '—';
        return `<div class="fx-row${checked ? ' is-selected' : ''}${active ? ' is-active' : ''}${e.dir ? ' is-dir' : ''}" data-fx-row="${i}" role="option" aria-selected="${checked ? 'true' : 'false'}" title="${esc(e.path)}">
          <span class="fx-checkcol">${multiple && !e.dir ? `<input type="checkbox" data-fx-check="${i}" ${checked ? 'checked' : ''} aria-label="选择 ${esc(e.name)}">` : ''}</span>
          <span class="fx-namecol"><span class="fx-fileicon fx-cat-${cat}">${icon(fileIconName(e))}</span><span class="fx-filename">${esc(e.name)}</span></span>
          <span class="fx-sizecol">${e.dir ? '' : fmtSize(e.size)}</span>
          <span class="fx-timecol" title="${esc(mtimeText)}">${esc(mtimeText)}</span>
        </div>`;
      }).join('');
      el.list.scrollTop = prevTop;
      updateStatus();
    }

    function updateRows() {
      if (!el.list) return;
      el.list.querySelectorAll('[data-fx-row]').forEach((row) => {
        const entry = st.visible[Number(row.dataset.fxRow)];
        if (!entry) return;
        const checked = dirOnly ? (entry.dir && st.dirPick === entry.path) : (!entry.dir && st.selected.has(entry.path));
        row.classList.toggle('is-selected', checked);
        row.classList.toggle('is-active', st.active === entry.path);
        row.setAttribute('aria-selected', checked ? 'true' : 'false');
        const cb = row.querySelector('[data-fx-check]');
        if (cb) cb.checked = checked;
      });
    }

    function renderPreview() {
      if (!el.preview) return;
      if (dirOnly) {
        const chosen = st.dirPick || st.dir;
        el.preview.innerHTML = `<div class="fx-pv-empty"><div class="fx-pv-icon">${icon('folder')}</div><div>${st.dirPick ? '已选文件夹' : '当前文件夹'}</div><div class="fx-pv-hint">${esc(chosen || '')}</div></div>`;
        return;
      }
      const items = selectedEntries();
      if (items.length > 1) {
        el.preview.innerHTML = `<div class="fx-pv-empty"><div class="fx-pv-icon">${icon('layers')}</div><div>已选择 ${items.length} 个文件</div><div class="fx-pv-hint">点右侧「选择」一次导入</div></div>`;
        return;
      }
      if (!items.length) {
        const activeDir = st.visible.find((e) => e.dir && e.path === st.active);
        if (activeDir) {
          el.preview.innerHTML = `<div class="fx-pv-head"><div class="fx-pv-name" title="${esc(activeDir.name)}">${esc(activeDir.name)}</div><div class="fx-pv-meta">文件夹</div><div class="fx-pv-when">${esc(fmtMtime(activeDir.mtime) ? '修改时间：' + fmtMtime(activeDir.mtime) : '')}</div></div><div class="fx-pv-file"><div class="fx-pv-icon fx-cat-dir">${icon('folder')}</div><div class="fx-pv-hint">${esc(activeDir.path)}</div><div class="fx-pv-hint">双击打开此文件夹</div></div>`;
          return;
        }
        el.preview.innerHTML = `<div class="fx-pv-empty"><div class="fx-pv-icon">${icon('search')}</div><div>选一个文件查看预览</div><div class="fx-pv-hint">双击文件可直接选中并导入</div></div>`;
        return;
      }
      const entry = items[0];
      const cat = fileCat(entry);
      const head = `<div class="fx-pv-head"><div class="fx-pv-name" title="${esc(entry.name)}">${esc(entry.name)}</div><div class="fx-pv-meta">${esc(typeLabel(entry))} · ${esc(fmtSize(entry.size) || '0 B')}</div><div class="fx-pv-when">${esc(fmtMtime(entry.mtime))}</div></div>`;
      if (!st.preview || st.preview.path !== entry.path) {
        const token = ++st.previewToken;
        if (cat === 'image' || cat === 'audio') {
          st.preview = { path: entry.path, status: 'loading' };
          el.preview.innerHTML = head + '<div class="fx-pv-loading">正在加载预览…</div>';
          const load = MW.api && typeof MW.api.fsPreview === 'function' ? MW.api.fsPreview(entry.path) : Promise.reject(new Error('当前环境不支持预览'));
          load.then((d) => {
            if (token !== st.previewToken) return;
            st.preview = { path: entry.path, status: 'ok', data: d };
            renderPreview();
          }).catch((e) => {
            if (token !== st.previewToken) return;
            st.preview = { path: entry.path, status: 'error', error: (e && e.message) || '无法预览' };
            renderPreview();
          });
          return;
        }
        st.preview = { path: entry.path, status: 'ok', data: { kind: 'file' } };
      }
      const pv = st.preview;
      if (pv.status === 'loading') {
        el.preview.innerHTML = head + '<div class="fx-pv-loading">正在加载预览…</div>';
        return;
      }
      if (pv.status === 'error') {
        el.preview.innerHTML = head + `<div class="fx-pv-error">${esc(pv.error || '无法预览')}</div>`;
        return;
      }
      const d = pv.data || {};
      if (d.kind === 'image' && d.dataUrl) {
        el.preview.innerHTML = head + `<div class="fx-pv-media"><img src="${d.dataUrl}" alt="${esc(entry.name)}"></div>`;
        return;
      }
      if (d.kind === 'audio' && d.dataUrl) {
        el.preview.innerHTML = head + `<div class="fx-pv-audio-wrap"><div class="fx-pv-icon">${icon('music')}</div><audio class="fx-pv-audio" controls preload="metadata" src="${d.dataUrl}"></audio></div>`;
        return;
      }
      el.preview.innerHTML = head + `<div class="fx-pv-file"><div class="fx-pv-icon">${icon(fileIconName(entry))}</div><div>${esc(typeLabel(entry))}</div><div class="fx-pv-hint">此类型暂无内置预览，可直接选择导入</div></div>`;
    }

    function toggleFile(entry, additive) {
      if (!entry || entry.dir) return;
      if (!multiple) {
        st.selected.clear();
        st.selected.add(entry.path);
      } else if (additive) {
        if (st.selected.has(entry.path)) st.selected.delete(entry.path);
        else st.selected.add(entry.path);
      } else {
        st.selected.clear();
        st.selected.add(entry.path);
      }
      st.lastClicked = entry.path;
      updateRows();
      renderPreview();
      updateStatus();
    }

    function confirmSelection() {
      if (st.busy) return;
      if (dirOnly) {
        const dir = st.dirPick || st.dir;
        if (!dir) return;
        result = [dir];
        closeOverlay();
        return;
      }
      const items = selectedEntries();
      if (!items.length) return;
      result = (multiple ? items : items.slice(0, 1)).map((e) => e.path);
      closeOverlay();
    }

    async function openSystemPicker() {
      if (st.busy) return;
      st.busy = true;
      updateChrome();
      updateStatus();
      try {
        const paths = await MW.native.pickFiles(kind, multiple, {
          title, filter: opts.filter || '', initialDir: st.dir || opts.initialDir || '', native: true,
        });
        if (paths && paths.length) {
          result = paths;
          st.busy = false;
          closeOverlay();
          return;
        }
      } catch (e) {
        setError('系统选择框不可用：' + ((e && e.message) || e));
      }
      st.busy = false;
      renderChrome();
      updateStatus();
    }

    function gridColumns() {
      if (st.view !== 'grid' || !el.list) return 1;
      const tiles = el.list.querySelectorAll('.fx-row');
      if (tiles.length < 2) return 1;
      const top0 = tiles[0].getBoundingClientRect().top;
      let cols = 0;
      for (const t of tiles) {
        if (Math.abs(t.getBoundingClientRect().top - top0) > 4) break;
        cols++;
      }
      return Math.max(1, cols);
    }
    function moveActive(delta) {
      if (!st.visible.length) return;
      const files = st.visible;
      let i = files.findIndex((e) => e.path === st.active);
      if (i < 0) i = delta > 0 ? -1 : files.length;
      i = Math.max(0, Math.min(files.length - 1, i + delta));
      st.active = files[i].path;
      updateRows();
      const row = el.list.querySelector('[data-fx-row="' + i + '"]');
      if (row) row.scrollIntoView({ block: 'nearest' });
    }

    function onEnterActive() {
      if (st.loading) return;
      const entry = st.visible.find((e) => e.path === st.active);
      if (!entry) {
        const one = selectedEntries();
        if (one.length === 1) confirmSelection();
        return;
      }
      if (entry.dir) { goTo(entry.path); return; }
      if (!st.selected.has(entry.path)) toggleFile(entry, false);
      confirmSelection();
    }

    function bind() {
      el.path.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); goTo(el.path.value); }
        else if (e.key === 'Escape') { e.preventDefault(); el.path.value = st.dir || ''; el.path.blur(); }
      });
      el.go.onclick = () => goTo(el.path.value);
      el.back.onclick = goBack;
      el.forward.onclick = goForward;
      el.up.onclick = goUp;
      el.refresh.onclick = () => { if (st.dir) loadDir(st.dir, { push: false, fallback: false }); };
      el.system.onclick = openSystemPicker;
      if (el.sortSelect) el.sortSelect.addEventListener('change', () => setSort(el.sortSelect.value));
      if (el.sortDirBtn) el.sortDirBtn.onclick = () => setSort(st.sortBy, st.sortDir === 'asc' ? 'desc' : 'asc');
      for (const b of el.sortBtns || []) b.onclick = () => setSort(b.dataset.fxSort);
      for (const b of el.viewBtns || []) b.onclick = () => setView(b.dataset.fxView);
      el.search.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          st.search = String(el.search.value || '').trim().toLowerCase();
          st.active = '';
          renderList();
          renderPreview();
        }, 70);
      });
      el.showAll.addEventListener('change', () => {
        st.showAll = !!el.showAll.checked;
        renderList();
        updateStatus();
      });
      if (el.all) {
        el.all.addEventListener('change', () => {
          const files = st.visible.filter((e) => !e.dir);
          if (el.all.checked) files.forEach((e) => st.selected.add(e.path));
          else files.forEach((e) => st.selected.delete(e.path));
          updateRows();
          renderPreview();
          updateStatus();
        });
      }
      el.ok.onclick = confirmSelection;
      el.list.addEventListener('click', (e) => {
        if (e.target.closest('[data-fx-retry]') || e.target.closest('[data-fx-empty-system]')) return;
        const row = e.target.closest('[data-fx-row]');
        if (!row) return;
        const entry = st.visible[Number(row.dataset.fxRow)];
        if (!entry) return;
        if (e.target.closest('[data-fx-check]')) return;
        if (entry.dir) {
          st.active = entry.path;
          st.selected.clear();
          if (dirOnly) st.dirPick = entry.path;
          updateRows();
          renderPreview();
          updateStatus();
          return;
        }
        const additive = multiple && (e.ctrlKey || e.metaKey);
        if (e.shiftKey && multiple && st.lastClicked) {
          const a = st.visible.findIndex((x) => x.path === st.lastClicked);
          const b = st.visible.indexOf(entry);
          if (a >= 0 && b >= 0) {
            const [lo, hi] = a < b ? [a, b] : [b, a];
            st.selected.clear();
            for (let i = lo; i <= hi; i++) if (!st.visible[i].dir) st.selected.add(st.visible[i].path);
            st.active = entry.path;
            updateRows();
            renderPreview();
            updateStatus();
            return;
          }
        }
        st.active = entry.path;
        toggleFile(entry, additive);
      });
      el.list.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-fx-check]');
        if (!cb) return;
        const entry = st.visible[Number(cb.dataset.fxCheck)];
        if (!entry || entry.dir) return;
        if (cb.checked) st.selected.add(entry.path);
        else st.selected.delete(entry.path);
        st.lastClicked = entry.path;
        st.active = entry.path;
        updateRows();
        renderPreview();
        updateStatus();
      });
      el.list.addEventListener('dblclick', (e) => {
        const row = e.target.closest('[data-fx-row]');
        if (!row) return;
        const entry = st.visible[Number(row.dataset.fxRow)];
        if (!entry) return;
        if (entry.dir) { goTo(entry.path); return; }
        if (!st.selected.has(entry.path)) {
          st.selected.clear();
          st.selected.add(entry.path);
        }
        confirmSelection();
      });
      // 监听挂在本弹窗的根节点上，避免同一个 modalBox 复用导致旧选择器的键盘监听残留。
      el.root.addEventListener('keydown', (e) => {
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        const typing = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
        if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(st.view === 'grid' ? gridColumns() : 1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(st.view === 'grid' ? -gridColumns() : -1); return; }
        if (st.view === 'grid' && !typing && e.key === 'ArrowRight') { e.preventDefault(); moveActive(1); return; }
        if (st.view === 'grid' && !typing && e.key === 'ArrowLeft') { e.preventDefault(); moveActive(-1); return; }
        if (typing) {
          if (e.key === 'Enter' && e.target === el.path) return;
          return;
        }
        if (e.key === 'Enter') { e.preventDefault(); onEnterActive(); }
        else if (e.key === 'Backspace') { e.preventDefault(); goUp(); }
        else if (e.key === ' ' && st.active) {
          e.preventDefault();
          const entry = st.entries.find((x) => x.path === st.active);
          if (entry && !entry.dir) toggleFile(entry, multiple);
        } else if ((e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey) && multiple) {
          e.preventDefault();
          st.visible.filter((x) => !x.dir).forEach((x) => st.selected.add(x.path));
          updateRows(); renderPreview(); updateStatus();
        }
      });
    }

    // 同步占位：openPicker 只返回 Promise，外部不需要 modal。
    return modal;
  }

  function pickFiles(opts = {}) {
    return new Promise((resolve, reject) => {
      try { openPicker(opts, resolve); }
      catch (e) { reject(e); }
    });
  }

  function pickDirectory(opts = {}) {
    return pickFiles({ ...opts, kind: 'any', multiple: false, dirOnly: true, title: opts.title || '选择文件夹' });
  }

  MW.FileExplorer = {
    pickFiles,
    pickDirectory,
    _parseFilter: parseFilter,
    _filterFor: filterFor,
  };
})();
