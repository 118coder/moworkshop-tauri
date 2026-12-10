/* ============================================================
   摸工坊 · 普通模式（回声工坊 1:1 复刻）
   ------------------------------------------------------------
   复刻原版交互模型：
     左：项目卡 → 媒体库（6 类）→ 角色配置（+新增）→ 剧本文件（+新增）
     中：多页签工作区
         媒体-类型（卡片网格 + 搜索/筛选/调换/正常）
         角色-某角色（差分卡片）
         剧本-某集（代码编辑器 + 右侧工具条）
     右：带刻度的编辑画布（可点选/拖拽定位）+ 属性面板
         属性行带 [帮助]/[输入]/[选择]/[数值]/[浏览] 操作
     底：按类型变化的变体条（位置/字体/气泡/立绘/背景/音频）

   写入统一走 MW.insertLine / MW.compileNow，与专业模式共享一份剧本。
   媒体定义直接改 doc.media 文本，可撤销。
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- 元数据 ---------------- */
  const TYPE_META = {
    FreePos:    { label: '位置', color: '#d4529c', icon: 'pin',    editor: 'Pos' },
    Text:       { label: '字体', color: '#7a5cc0', icon: 'text',   editor: 'Text' },
    RichText:   { label: '字体', color: '#7a5cc0', icon: 'text',   editor: 'Text' },
    StrokeText: { label: '字体', color: '#7a5cc0', icon: 'text',   editor: 'Text' },
    Bubble:     { label: '气泡', color: '#d4529c', icon: 'bubble', editor: 'Bubble' },
    Animation:  { label: '立绘', color: '#d4529c', icon: 'user',   editor: 'Animation' },
    Background: { label: '背景', color: '#d4529c', icon: 'image',  editor: 'Background' },
    Audio:      { label: '音频', color: '#2fa36b', icon: 'volume', editor: 'Audio' },
    BGM:        { label: '音频', color: '#2fa36b', icon: 'music',  editor: 'Audio' },
  };
  const EDITORS = [
    { key: 'Pos',        label: '位置', hint: 'Pos',        icon: 'pin',    types: ['FreePos'] },
    { key: 'Text',       label: '字体', hint: 'Text',       icon: 'text',   types: ['Text', 'RichText', 'StrokeText'] },
    { key: 'Bubble',     label: '气泡', hint: 'Bubble',     icon: 'bubble', types: ['Bubble'] },
    { key: 'Animation',  label: '立绘', hint: 'Animation',  icon: 'user',   types: ['Animation'] },
    { key: 'Background', label: '背景', hint: 'Background', icon: 'image',  types: ['Background'] },
    { key: 'Audio',      label: '音频', hint: 'Audio',      icon: 'volume', types: ['Audio', 'BGM'] },
  ];
  const VARIANTS = {
    Pos:        [{ t: 'FreePos', n: '固定点' }, { t: 'FreePos', n: '自由点' }, { t: 'FreePos', n: '点网格' }, { t: 'FreePos', n: '曲线' }],
    Text:       [{ t: 'Text', n: '字体' }, { t: 'StrokeText', n: '描边字体' }, { t: 'RichText', n: '富文本' }, { t: null, n: '血条标签' }],
    Bubble:     [{ t: 'Bubble', n: '气泡' }, { t: null, n: '气球' }, { t: null, n: '动态气泡' }, { t: null, n: '聊天窗' }],
    Animation:  [{ t: 'Animation', n: '立绘' }, { t: null, n: '精灵' }],
    Background: [{ t: 'Background', n: '背景' }],
    Audio:      [{ t: 'Audio', n: '音效' }, { t: 'BGM', n: '背景音乐' }],
  };
  const PAGE = 400;

  const S = {
    media: [], q: '', charQ: '', scriptQ: '',
    tabs: [], active: '', sel: null, selDiff: null,
    filter: '', normalOnly: true, swapFrom: null,
    pickPos: false, lineSel: 0, page: 0,
    charOpen: {}, fold: {}, menu: null, ready: false,
  };
  let root = null;
  let drag = null;

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const icon = (id, cls) => `<svg class="${cls || ''}"><use href="#i-${id}"/></svg>`;

  /* ---------------- 媒体定义解析（前端直读，改完即时生效） ---------------- */
  function splitArgs(body) {
    const out = {};
    let depth = 0, cur = '', inStr = false;
    const parts = [];
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (inStr) {
        cur += ch;
        if (ch === "'" && body[i - 1] !== '\\') inStr = false;
        continue;
      }
      if (ch === "'") { inStr = true; cur += ch; continue; }
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    parts.forEach((p) => {
      const i = p.indexOf('=');
      if (i < 0) return;
      const k = p.slice(0, i).trim();
      out[k] = parseVal(p.slice(i + 1).trim());
    });
    return out;
  }
  function parseVal(v) {
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (/^'(.*)'$/s.test(v)) return v.slice(1, -1).replace(/\\'/g, "'");
    if (/^\(([-\d.\s,]*)\)$/.test(v)) {
      return v.slice(1, -1).split(',').map((x) => Number(x.trim())).filter((n) => !isNaN(n));
    }
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  }
  function parseMediaText(text) {
    const out = [];
    String(text || '').split('\n').forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.charAt(0) === '#') return;
      const m = line.match(/^([^=]+?)\s*=\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/);
      if (!m) return;
      out.push({ name: m[1].trim(), type: m[2], args: splitArgs(m[3]), line: i });
    });
    return out;
  }
  function groupMedia() {
    const g = {};
    S.media.forEach((m) => {
      const ed = (TYPE_META[m.type] || {}).editor || 'Background';
      (g[ed] = g[ed] || []).push(m);
    });
    return g;
  }

  /* ---------------- 写入媒体参数 ---------------- */
  function ser(v) {
    if (Array.isArray(v)) return '(' + v.join(',') + ')';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
    return "'" + String(v).replace(/'/g, "\\'") + "'";
  }
  function patchMediaText(text, name, key, value, type) {
    const lines = String(text || '').split('\n');
    let hit = -1;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^([^=]+?)\s*=/);
      if (m && m[1].trim() === name) { hit = i; break; }
    }
    if (hit < 0) return null;
    let line = lines[hit];
    if (type) {
      line = line.replace(/=\s*[A-Za-z_]\w*\s*\(/, '= ' + type + '(');
      line = line.replace(/type\s*=\s*'[^']*'/, "type='" + type + "'");
    }
    if (key) {
      const re = new RegExp('(^|[, (])' + key + "=(?:\\([^)]*\\)|'[^']*'|[^,)]*)");
      if (re.test(line)) line = line.replace(re, '$1' + key + '=' + ser(value));
      else line = line.replace(/\)\s*$/, ',' + key + '=' + ser(value) + ')');
    }
    lines[hit] = line;
    return lines.join('\n');
  }
  function patchMedia(name, patch, label) {
    const doc = MW.S.doc;
    if (!doc) return false;
    if (MW.mark) MW.mark(label || '修改素材');
    let text = doc.media;
    Object.keys(patch).forEach((k) => {
      if (k === '__type') text = patchMediaText(text, name, null, null, patch[k]);
      else text = patchMediaText(text, name, k, patch[k]);
    });
    if (text == null) { MW.toast('找不到素材定义：' + name, 'err'); return false; }
    doc.media = text;
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    return true;
  }
  function renameMedia(oldName, newName) {
    const doc = MW.S.doc;
    if (!doc || !newName || newName === oldName) return;
    if (S.media.some((m) => m.name === newName)) return MW.toast('已有同名素材：' + newName, 'warn');
    if (MW.mark) MW.mark('重命名素材');
    doc.media = String(doc.media).replace(
      new RegExp('^' + escapeRe(oldName) + '(\\s*=)', 'm'), newName + '$1');
    // 剧本引用
    const br = ['<background>:', '<animation>:', '<bubble>:', '<BGM>:', '{'];
    let rgl = doc.rgl;
    br.forEach((pre) => { rgl = rgl.split(pre + oldName).join(pre + newName); });
    doc.rgl = rgl;
    // 角色表 Animation 列 + 差分映射
    doc.chars = String(doc.chars || '').split('\n').map((l) => {
      const cells = l.split('\t');
      return cells.map((c) => (c === oldName ? newName : c)).join('\t');
    }).join('\n');
    Object.keys(doc.portraits || {}).forEach((k) => {
      const m = doc.portraits[k];
      Object.keys(m).forEach((d) => { if (m[d] === oldName) m[d] = newName; });
    });
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    MW.toast('已重命名为 ' + newName, 'ok');
  }
  const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /* ---------------- 数据同步 ---------------- */
  function syncMedia() {
    S.media = parseMediaText(MW.S.doc && MW.S.doc.media);
    if (!S.media.length && MW.S.summary && MW.S.summary.mediaAssets) {
      // 兜底：老工程 media 文本解析失败时，退回服务端解析结果
      S.media = Object.keys(MW.S.summary.mediaAssets).map((n) => ({ name: n, type: 'Background', args: {} }));
    }
    if (S.sel) {
      const again = S.media.find((m) => m.name === S.sel.name);
      S.sel = again || null;
    }
  }
  async function load() {
    try {
      if (!(MW.S.episodes && MW.S.episodes.length)) {
        try { const e = await MW.api.episodes(); if (e && e.episodes) MW.S.episodes = e.episodes; } catch (_) { /* ignore */ }
      }
      if (!MW.S.doc || !MW.S.doc.media) {
        const r = await MW.api.bootstrap();
        MW.S.doc = r.doc; MW.S.summary = r.summary; MW.S.catalog = r.catalog;
      }
      syncMedia();
      S.ready = true;
      ensureTab();
      if (!S.dbgDone && applyDebug()) { S.dbgDone = true; return; }
      render();
    } catch (e) {
      if (root) root.innerHTML = `<div style="grid-column:1/-1;padding:40px;color:#999">加载失败：${esc(e.message)}</div>`;
    }
  }

  /* ---------------- 页签 ---------------- */
  function tabTitle(t) {
    if (t.kind === 'media') return '媒体-' + (EDITORS.find((e) => e.key === t.type) || {}).label;
    if (t.kind === 'char') return '角色-' + t.name;
    return '剧本-' + t.ep;
  }
  function ensureTab() {
    if (!S.tabs.length) {
      const tab = { id: 'media-Pos', kind: 'media', type: 'Pos' };
      S.tabs.push(tab);
      S.active = 'media-Pos';
      const first = mediaOf(tab)[0];
      if (first) S.sel = first;
    }
    if (!S.active) S.active = S.tabs[0].id;
  }
  function openTab(tab) {
    const ex = S.tabs.find((t) => t.id === tab.id);
    if (!ex) S.tabs.push(tab);
    S.active = tab.id;
    S.sel = null; S.selDiff = null; S.page = 0; S.menu = null;
    if (tab.kind === 'char') {
      const d = diffsOf(tab.name)[0] || 'default';
      S.selDiff = { name: tab.name, diff: d };
      S.sel = animMediaOf(tab.name, d);
    } else if (tab.kind === 'media') {
      // 原版打开页签即选中第一项，右侧属性与画布立刻有内容
      const first = mediaOf(tab)[0];
      if (first) S.sel = first;
    }
    render();
  }
  function closeTab(id) {
    const i = S.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    S.tabs.splice(i, 1);
    if (S.active === id) S.active = S.tabs.length ? S.tabs[Math.max(0, i - 1)].id : '';
    if (!S.tabs.length) ensureTab();
    render();
  }
  function activeTab() {
    return S.tabs.find((t) => t.id === S.active) || null;
  }

  /* ---------------- 渲染 ---------------- */
  function captureScroll() {
    const g = (sel) => { const el = root.querySelector(sel); return el ? el.scrollTop : 0; };
    return { left: g('.en-left'), grid: g('.en-grid-wrap'), props: g('.en-props'), script: g('.en-code-scroll') };
  }
  function restoreScroll(sc) {
    const s = (sel, v) => { const el = root.querySelector(sel); if (el && v) el.scrollTop = v; };
    s('.en-left', sc.left); s('.en-grid-wrap', sc.grid);
    s('.en-props', sc.props); s('.en-code-scroll', sc.script);
  }

  function render() {
    if (!root) return;
    const sc = captureScroll();
    const t = activeTab();
    root.innerHTML = `
      ${leftHTML()}
      ${centerHTML(t)}
      ${rightHTML(t)}
      ${t && t.kind !== 'script' ? footerHTML(t) : ''}
      ${S.menu ? `<div class="en-menu" style="left:${S.menu.x}px;top:${S.menu.y}px">${S.menu.items}</div>` : ''}
    `;
    bind();
    restoreScroll(sc);
    if (t && t.kind === 'script') return;
    scrollCharToActive();
  }

  function projName() {
    return (MW.S.doc && MW.S.doc.meta && MW.S.doc.meta.name) || '未命名工程';
  }
  function sourceLabel() {
    const s = MW.S.source;
    return s ? `${s.episode || ''}` : '摸工坊示例工程';
  }

  function leftHTML() {
    const g = groupMedia();
    const groups = charGroups();
    const eps = MW.S.episodes || [];
    return `
      <aside class="en-left">
        <div class="en-banner">
          <div class="bn-art"></div>
          <div class="bn-name">${esc(projName())}</div>
          <div class="bn-sub">${esc(sourceLabel())}</div>
        </div>
        <div class="en-left-tools">
          <button data-act="save" title="保存工程">${icon('save')}</button>
          <button data-act="settings" title="工程设置">${icon('settings')}</button>
          <button data-act="import" title="导入">${icon('import')}</button>
          <button data-act="export" title="导出">${icon('export')}</button>
          <button data-act="reload" title="刷新">${icon('refresh')}</button>
          <button data-act="pro" title="关闭普通模式（回专业模式）">${icon('close')}</button>
        </div>

        <div class="en-sec">
          <div class="en-sec-head" data-fold="media"><i>${icon('chevron-down')}</i>媒体库</div>
          <div class="en-typelist" ${S.fold.media ? 'style="display:none"' : ''}>
            ${EDITORS.map((e) => {
              const n = (g[e.key] || []).length;
              const on = S.tabs.some((t) => t.id === 'media-' + e.key) && S.active === 'media-' + e.key;
              return `<button class="en-type ${on ? 'active' : ''}" data-open="media-${e.key}">
                ${icon(e.icon)}<span>${e.label}</span><em>(${e.hint})</em><i class="c">${n}</i>
              </button>`;
            }).join('')}
          </div>
        </div>

        <div class="en-sec">
          <div class="en-sec-head" data-fold="chars"><i>${icon('chevron-down')}</i>角色配置
            <button class="add" data-act="newChar" title="新增角色">新增+</button></div>
          ${groups.length > 5 ? `<div class="en-mini-search">${icon('search')}
            <input id="enCharQ" placeholder="筛选角色…" value="${esc(S.charQ || '')}"></div>` : ''}
          <div class="en-chars" id="enChars" ${S.fold.chars ? 'style="display:none"' : ''}>
            ${groups.length ? groups.map((gr) => {
              const on = S.active === 'char-' + gr.name;
              const open = !!S.charOpen[gr.name];
              return `<div class="en-cgroup ${on ? 'active' : ''}">
                <button class="en-char" data-open="char-${esc(gr.name)}" title="${esc(gr.name)}">
                  <span class="dot" style="background:${esc(gr.color || '#bbb')}"></span>
                  <span class="nm">${esc(gr.name)}</span>
                  ${gr.diffs.length > 1 ? `<i class="sub">${gr.diffs.length}</i>` : ''}
                </button>
              </div>`;
            }).join('') : `<div class="en-empty-mini">（无角色）</div>`}
          </div>
        </div>

        <div class="en-sec">
          <div class="en-sec-head" data-fold="eps"><i>${icon('chevron-down')}</i>剧本文件
            <button class="add" data-act="newEp" title="新增剧本">新增+</button></div>
          <div class="en-eps" ${S.fold.eps ? 'style="display:none"' : ''}>
            ${eps.length ? eps.map((e) => {
              const on = S.active === 'script-' + e;
              const cur = MW.S.source && MW.S.source.episode === e;
              return `<button class="en-file ${on ? 'active' : ''}" data-open="script-${esc(e)}" title="${esc(e)}">
                ${icon('note')}<span>${esc(e)}</span>${cur ? '<i class="cur">●</i>' : ''}
              </button>`;
            }).join('') : `<div class="en-file empty">（未载入回声工程）</div>`}
          </div>
        </div>
      </aside>`;
  }

  function charGroups() {
    const list = (MW.S.summary && MW.S.summary.characters) || [];
    const map = new Map();
    const push = (name, diff, color) => {
      let g = map.get(name);
      if (!g) { g = { name, color: color || '#bbb', diffs: [] }; map.set(name, g); }
      if (diff && g.diffs.indexOf(diff) < 0) g.diffs.push(diff);
      if (color) g.color = color;
    };
    list.forEach((c) => { if (c.name) push(c.name, c.subtype || 'default', c.color); });
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    Object.keys(p).forEach((name) => { push(name, null); Object.keys(p[name] || {}).forEach((d) => push(name, d)); });
    let out = Array.from(map.values());
    const q = (S.charQ || '').trim();
    if (q) out = out.filter((g) => g.name.indexOf(q) >= 0);
    return out;
  }
  function diffsOf(name) {
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    return Object.keys(p[name] || {});
  }
  function portraitOf(name, diff) {
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    const m = p[name] || {};
    return m[diff] || m.default || m[Object.keys(m)[0]] || '';
  }
  function animMediaOf(name, diff) {
    const n = animNameOf(name, diff);
    if (n) { const m = S.media.find((x) => x.name === n); if (m) return m; }
    const p = portraitOf(name, diff);
    if (p) {
      const m = S.media.find((x) => x.type === 'Animation' && String(x.args.filepath || '') === p);
      if (m) return m;
    }
    const cands = [name + '_' + diff, name + '_' + (diff || 'default'), name];
    for (const c of cands) {
      const m = S.media.find((x) => x.name === c && x.type === 'Animation');
      if (m) return m;
    }
    return null;
  }
  /** 角色表：Name Subtype Animation Bubble PitchRate SpeechRate Voice 显示名 */
  function charsRows() {
    const text = (MW.S.doc && MW.S.doc.chars) || '';
    const all = String(text).split('\n').map((l) => l.split('\t'));
    if (!all.length) return [];
    const head = all.shift().map((h) => h.trim());
    return all.filter((r) => r.length > 2).map((r) => {
      const o = {};
      head.forEach((h, i) => { o[h] = (r[i] == null ? '' : String(r[i])).trim(); });
      return o;
    });
  }
  function animNameOf(name, diff) {
    const rows = charsRows();
    const pick = (r) => (r && r.Animation && r.Animation !== 'NA' ? r.Animation : '');
    const hit = rows.find((r) => r.Name === name && r.Subtype === diff);
    if (pick(hit)) return pick(hit);
    const def = rows.find((r) => r.Name === name && (!r.Subtype || r.Subtype === 'default'));
    if (pick(def)) return pick(def);
    const any = rows.find((r) => r.Name === name);
    return pick(any);
  }
  function scrollCharToActive() {
    const box = root.querySelector('#enChars');
    if (!box) return;
    const grp = root.querySelector('.en-cgroup.active');
    if (!grp) return;
    const r1 = grp.getBoundingClientRect();
    const r2 = box.getBoundingClientRect();
    if (r1.top < r2.top) box.scrollTop -= (r2.top - r1.top) + 6;
    else if (r1.bottom > r2.bottom) box.scrollTop += (r1.bottom - r2.bottom) + 6;
  }

  /* ---------------- 中：页签 + 主体 ---------------- */
  function centerHTML(t) {
    const bar = `<div class="en-tabbar">
      ${S.tabs.map((x) => `<div class="en-tab ${x.id === S.active ? 'active' : ''}" data-tab="${esc(x.id)}">
        <span>${esc(tabTitle(x))}</span>
        <button class="x" data-close="${esc(x.id)}" title="关闭">${icon('close')}</button>
      </div>`).join('')}
      <button class="en-tab-new" data-act="newTab" title="新开媒体页签">${icon('plus')}</button>
    </div>`;

    if (!t) return `<section class="en-center full">${bar}<div class="en-empty">从左侧媒体库打开一个页签</div></section>`;
    if (t.kind === 'script') return `<section class="en-center full">${bar}${scriptBody(t)}</section>`;
    if (t.kind === 'char') return `<section class="en-center">${bar}${charBody(t)}</section>`;
    return `<section class="en-center">${bar}${mediaBody(t)}</section>`;
  }

  function toolbarHTML(t, count, placeholder) {
    return `<div class="en-toolbar">
      <label class="en-check"><input type="checkbox" id="enNormal" ${S.normalOnly ? 'checked' : ''}><span>正常</span></label>
      <div class="en-search">
        <input id="enSearch" placeholder="${esc(placeholder || '搜索材料名…')}" value="${esc(S.q)}">
        <button data-act="search">搜索</button>
      </div>
      <select class="en-filter" id="enFilter">
        <option value="">(无)</option>
        ${filterOptions(t).map((o) => `<option value="${esc(o)}" ${S.filter === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}
      </select>
      <button class="en-swap ${S.swapFrom ? 'on' : ''}" data-act="swap" title="先后选两个材料，交换它们的位置与缩放">调换</button>
      <span class="en-count">${count}</span>
    </div>`;
  }
  function filterOptions(t) {
    if (t.kind === 'char') return [];
    const list = mediaOf(t);
    const names = new Set();
    list.forEach((m) => {
      const base = String(m.name).split('_')[0];
      if (base) names.add(base);
    });
    return Array.from(names).slice(0, 40);
  }

  function mediaOf(t) {
    const ed = EDITORS.find((e) => e.key === t.type) || { types: [] };
    let list = S.media.filter((m) => ed.types.indexOf(m.type) >= 0);
    const q = (S.q || '').trim().toLowerCase();
    if (q) list = list.filter((m) => String(m.name).toLowerCase().indexOf(q) >= 0);
    if (S.filter) list = list.filter((m) => String(m.name).split('_')[0] === S.filter);
    if (S.normalOnly) list = list.filter((m) => !/异常|失效|缺失|error|broken/i.test(m.name));
    return list;
  }

  function mediaBody(t) {
    const list = mediaOf(t);
    const ed = EDITORS.find((e) => e.key === t.type) || { label: t.type };
    return `${toolbarHTML(t, list.length, '搜索' + ed.label + '名…')}
      <div class="en-grid-wrap">
        <div class="en-grid">
          ${list.length ? list.map((m, i) => cardHTML(m, i, t)).join('') : `<div class="en-empty">这个分类下没有材料</div>`}
        </div>
      </div>`;
  }

  function charBody(t) {
    const diffs = diffsOf(t.name);
    const list = diffs.length ? diffs : ['default'];
    return `<div class="en-toolbar">
      <span class="en-crumb">角色 <b>${esc(t.name)}</b> · ${list.length} 个差分</span>
      <button class="en-swap" data-act="charPortrait" title="在专业模式里配置差分立绘">立绘映射</button>
    </div>
      <div class="en-grid-wrap">
        <div class="en-grid">
          ${list.map((d, i) => diffCardHTML(t.name, d, i)).join('')}
        </div>
      </div>`;
  }

  function cardHTML(m, i, t) {
    const meta = TYPE_META[m.type] || { label: m.type, color: '#d4529c', icon: 'layers' };
    const path = m.args.filepath || m.args.image || '';
    const isImg = path && /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
    const fit = m.type === 'Background' ? 'cover' : 'contain';
    const sel = S.sel && S.sel.name === m.name ? 'sel' : '';
    const body = isImg
      ? `<img loading="lazy" src="${esc(MW.assetURL(path))}" alt="" style="object-fit:${fit}" onerror="this.style.display='none'">`
      : `<div class="ph">${icon(meta.icon)}</div>`;
    return `<button class="en-card ${sel}" data-card="${i}">
      <div class="head" style="background:${meta.color}">${esc(m.name)}</div>
      <div class="body">${body}</div>
    </button>`;
  }
  function diffCardHTML(name, diff, i) {
    const p = portraitOf(name, diff);
    const sel = S.selDiff && S.selDiff.name === name && S.selDiff.diff === diff ? 'sel' : '';
    return `<button class="en-card ${sel}" data-diffcard="${i}">
      <div class="head" style="background:#d4529c">${esc(name)} ${i + 1} ${esc(diff)}</div>
      <div class="body">${p ? `<img loading="lazy" src="${esc(MW.assetURL(p))}" alt="" onerror="this.style.display='none'">` : `<div class="ph">${icon('user')}</div>`}</div>
    </button>`;
  }

  /* ---------------- 右：画布 + 属性 ---------------- */
  function rightHTML(t) {
    if (t && t.kind === 'script') return '';
    return `<aside class="en-right">
      ${canvasHTML(t)}
      <div class="en-props" id="enProps">${propsHTML(t)}</div>
    </aside>`;
  }

  function canvasTarget() {
    // 画布要显示的对象：选中的材料 / 选中的差分
    if (S.selDiff) {
      const m = animMediaOf(S.selDiff.name, S.selDiff.diff);
      if (m) return m;
      const p = portraitOf(S.selDiff.name, S.selDiff.diff);
      return p ? { name: S.selDiff.name + '_' + S.selDiff.diff, type: 'Animation', args: { filepath: p, pos: [0, 0], scale: 1 } } : null;
    }
    return S.sel;
  }

  function canvasHTML() {
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    const obj = canvasTarget();
    const path = obj ? (obj.args.filepath || obj.args.image || '') : '';
    const pos = obj && Array.isArray(obj.args.pos) ? obj.args.pos : [0, 0];
    const scale = obj && obj.args.scale != null ? Number(obj.args.scale) : 1;
    const hasImg = path && /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
    const box = obj ? `<div class="cv-obj" style="left:${pos[0]}px;top:${pos[1]}px;transform:scale(${scale})">
        ${hasImg ? `<img src="${esc(MW.assetURL(path))}" draggable="false" alt="">`
          : `<div class="ph">${icon((TYPE_META[obj.type] || {}).icon || 'layers')}</div>`}
        <i class="h tl"></i><i class="h tr"></i><i class="h bl"></i><i class="h br"></i>
      </div>` : '';
    return `<div class="en-canvas ${S.pickPos ? 'picking' : ''}" id="enCanvas">
      <div class="cv-ruler-x">${Array.from({ length: 19 }, (_, i) => `<i style="left:${(i / 18) * 100}%">${i || ''}</i>`).join('')}</div>
      <div class="cv-ruler-y">${Array.from({ length: 11 }, (_, i) => `<i style="top:${(i / 10) * 100}%">${i || ''}</i>`).join('')}</div>
      <div class="cv-viewport" id="cvViewport">
        <div class="cv-inner" id="cvInner" style="width:${W}px;height:${H}px">
          <div class="cv-grid" style="background-size:${W / 18}px ${H / 10}px"></div>
          ${box}
        </div>
        ${obj ? '' : `<div class="cv-empty">选一个材料后在此预览</div>`}
      </div>
      <div class="cv-hint">${obj ? (S.pickPos ? '在画布上点一下设置位置（Esc 取消）' : '拖动可移动 · Alt+点击可直接定位') : '棋盘格为 1920×1080 舞台'}</div>
      <div class="cv-zoom">${W}×${H}${obj ? ` · ${Math.round(scale * 100)}%` : ''}</div>
    </div>`;
  }

  function propsHTML(t) {
    if (t && t.kind === 'char') return diffPropsHTML(t);
    if (!S.sel) {
      return `<div class="en-group"><div class="en-group-head">基本信息</div>
        <div class="en-row"><label>提示</label><div class="val plain">从中间选一个材料</div></div></div>`;
    }
    const m = S.sel;
    const a = m.args || {};
    const meta = TYPE_META[m.type] || { label: m.type };
    const groups = [];
    groups.push(group('基本信息', [
      row('类型', `'${m.type}'`, [btn('帮助', `help:${m.type}`)]),
      row('媒体名', m.name, [btn('输入', 'rename')]),
      row('标色', a.label_color || '（未设置）', [btn('选择', 'pickLabelColor')]),
    ]));
    const imgRows = [];
    if (m.type !== 'Audio' && m.type !== 'BGM' && m.type !== 'FreePos' && m.type !== 'Text'
      && m.type !== 'RichText' && m.type !== 'StrokeText') {
      imgRows.push(row('图片路径', a.filepath || '（无）', [btn('浏览', 'browsePath')]));
      imgRows.push(row('位置', fmtPos(a.pos), [btn('选择', 'pickPos')]));
      imgRows.push(numRow('缩放', a.scale, 'scale', 0.01));
    }
    if (imgRows.length) groups.push(group('图像', imgRows));

    if (m.type === 'Text' || m.type === 'RichText' || m.type === 'StrokeText') {
      groups.push(group('字体', [
        row('字体路径', a.fontfile || '（无）', [btn('浏览', 'browseFont')]),
        numRow('单行字数', a.line_limit, 'line_limit', 1),
      ]));
      groups.push(group('样式', [
        numRow('大小', a.fontsize, 'fontsize', 1),
        row('颜色', fmtColor(a.color), [btn('选择', 'pickColor')]),
        numRow('图标缩放', a.iconscale, 'iconscale', 0.1),
      ]));
    }
    if (m.type === 'Bubble') {
      const fontName = a.font || '';
      groups.push(group('主文本', [
        row('字体', fontName || '（未绑定）', [btn('选择', 'pickFont')]),
        row('位置', fmtPos(a.textpos), [btn('选择', 'pickTextPos')]),
        numRow('旋转', a.rotate, 'rotate', 1),
        row('水平对齐', a.align || '（未设置）', [btn('选择', 'pickAlign')]),
      ]));
    }
    if (m.type === 'Animation') {
      groups.push(group('动画', [
        numRow('拍率', a.tick, 'tick', 1),
        row('循环播放', a.loop === false ? '否' : '是', [btn('选择', 'toggleLoop')]),
      ]));
    }
    if (m.type === 'Audio' || m.type === 'BGM') {
      groups.push(group('音频', [
        row('音频路径', a.filepath || a.audio || '（无）', [btn('浏览', 'browsePath')]),
        numRow('音量', a.volume, 'volume', 5),
      ]));
    }
    if (m.type === 'FreePos') {
      groups.push(group('坐标', [
        row('位置', fmtPos(a.pos), [btn('选择', 'pickPos')]),
      ]));
    }
    return groups.join('');
  }
  function diffPropsHTML(t) {
    const name = t.name;
    const d = S.selDiff && S.selDiff.name === name ? S.selDiff.diff : (diffsOf(name)[0] || 'default');
    const p = portraitOf(name, d);
    const m = animMediaOf(name, d);
    return `${group('角色', [
      row('角色名', name, [btn('输入', 'renameChar')]),
      row('差分', d, [btn('选择', 'pickDiff')]),
      row('差分总数', String(diffsOf(name).length), []),
    ])}
    ${group('立绘', [
      row('图片路径', p || '（未映射）', [btn('浏览', 'browseDiff')]),
      row('对应材料', m ? m.name : '（无）', [btn('选择', 'pickDiffMedia')]),
      row('位置', m ? fmtPos(m.args.pos) : '（未设置）', [btn('选择', 'pickPos')]),
      m ? numRow('缩放', m.args.scale, 'scale', 0.01) : '',
    ])}`;
  }

  function group(title, rows) {
    return `<div class="en-group"><div class="en-group-head">${esc(title)}</div>${rows.filter(Boolean).join('')}</div>`;
  }
  function row(label, value, actions) {
    const acts = (actions || []).filter(Boolean).join('');
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val" title="${esc(value)}">${esc(value)}</div>${acts}</div>`;
  }
  function btn(text, act) {
    return `<button class="mini" data-edit="${esc(act)}">${esc(text)}</button>`;
  }
  function numRow(label, value, key, step) {
    const v = value == null ? '' : value;
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val num" title="${esc(v)}">${esc(v === '' ? '（未设置）' : v)}</div>
      <span class="en-step">
        <button data-step="${esc(key)}" data-dir="1" data-by="${step}">▲</button>
        <button data-step="${esc(key)}" data-dir="-1" data-by="${step}">▼</button>
      </span>
      <button class="mini" data-edit="num:${esc(key)}">数值</button></div>`;
  }
  function fmtPos(p) { return Array.isArray(p) ? `(${p[0]},${p[1]})` : '（未设置）'; }
  function fmtColor(c) { return Array.isArray(c) ? `(${c.join(',')})` : (c || '（未设置）'); }

  /* ---------------- 底部：变体条 ---------------- */
  function footerHTML(t) {
    if (t.kind === 'char') {
      return `<footer class="en-actions">
        <button data-act="applyDiff" class="primary">${icon('user')}插入该差分</button>
        <button data-act="copyDiff">${icon('copy')}复制语法</button>
        <span class="sp"></span>
        <span class="status">${esc(t.name)} · ${esc(S.selDiff ? S.selDiff.diff : '未选差分')}</span>
      </footer>`;
    }
    const ed = t.type;
    const list = VARIANTS[ed] || [];
    const curType = S.sel ? S.sel.type : (EDITORS.find((e) => e.key === ed) || {}).types[0];
    const sameType = list.every((v) => v.t === list[0].t);
    const anchor = (S.sel && S.sel.args.anchor) || (list[0] && list[0].n) || '';
    const isOn = (v) => (sameType ? anchor === v.n : v.t === curType);
    return `<footer class="en-actions">
      ${list.map((v) => `<button class="${v.t && isOn(v) ? 'variant on' : 'variant'}"
        data-variant="${v.t || ''}" data-name="${esc(v.n)}"
        ${v.t ? '' : 'disabled title="当前内核未实现该变体"'}>${esc(v.n)}</button>`).join('')}
      <span class="sp"></span>
      <span class="status">${S.sel ? '已选：' + esc(S.sel.name) : '未选材料'}</span>
    </footer>`;
  }

  /* ---------------- 剧本编辑器 ---------------- */
  function scriptBody(t) {
    const liveEp = (MW.S.source && MW.S.source.episode) || '';
    const isLive = !t.ep || t.ep === liveEp;
    const text = isLive ? String((MW.S.doc && MW.S.doc.rgl) || '') : String(t.rgl || '');
    const all = text.split('\n');
    const total = all.length;
    const pages = Math.max(1, Math.ceil(total / PAGE));
    const page = Math.min(S.page, pages - 1);
    const from = page * PAGE, to = Math.min(total, from + PAGE);
    const rows = [];
    if (S.scriptQ) {
      const q = S.scriptQ.toLowerCase();
      all.forEach((l, i) => { if (l && l.toLowerCase().indexOf(q) >= 0) rows.push(lineHTML(l, i + 1)); });
    } else {
      for (let i = from; i < to; i++) rows.push(lineHTML(all[i], i + 1));
    }
    return `
      ${isLive ? '' : `<div class="en-readonly">此页签是非当前集（只读快照）· <button data-open="script-${esc(t.ep)}">切回这一集</button></div>`}
      <div class="en-code-wrap">
        <div class="en-code-scroll" id="enCodeScroll">
          ${S.scriptQ && !rows.length ? '<div class="en-empty">没有匹配的行</div>' : rows.join('')}
        </div>
        <div class="en-code-rail">
          <button data-act="save" title="保存">${icon('save')}</button>
          <button data-act="undo" title="撤销">${icon('undo')}</button>
          <button data-act="redo" title="重做">${icon('redo')}</button>
          <button data-act="find" title="查找">${icon('search')}</button>
          <button data-act="insertSay" title="插入台词">${icon('bubble')}</button>
          <button data-act="insertBg" title="插入背景">${icon('image')}</button>
          <button data-act="insertSfx" title="插入声音">${icon('volume')}</button>
          <button data-act="insertWait" title="插入等待">${icon('clock')}</button>
          <button data-act="insertChapter" title="插入章节">${icon('book')}</button>
          <button data-act="delLine" title="删除当前行">${icon('trash')}</button>
          <button data-act="dupLine" title="复制当前行">${icon('copy')}</button>
          <button data-act="pro" title="在专业模式打开">${icon('settings')}</button>
        </div>
      </div>
      ${pages > 1 && !S.scriptQ ? `<div class="en-pager">
        <button data-act="pgPrev" ${page === 0 ? 'disabled' : ''}>${icon('chevron-left')}上一页</button>
        <span>${from + 1} – ${to} / ${total}</span>
        <button data-act="pgNext" ${page >= pages - 1 ? 'disabled' : ''}>下一页${icon('chevron-right')}</button>
      </div>` : ''}
      <div class="en-codebar">
        <div class="en-search"><input id="enSearch" placeholder="在剧本里查找…" value="${esc(S.scriptQ)}">
          <button data-act="searchScript">查找</button></div>
        <span class="en-codeline">${S.lineSel ? `第 ${S.lineSel} 行` : `共 ${total} 行`}</span>
      </div>`;
  }

  function lineHTML(text, n) {
    const raw = text == null ? '' : text;
    const kind = lineKind(raw);
    const sel = S.lineSel === n ? 'sel' : '';
    let body = esc(raw);
    if (kind === 'say') {
      const m = raw.match(/^(\s*)(\[[^\]]+\]):(.*)$/);
      if (m) body = `${m[1]}<span class="who">${esc(m[2])}</span>:${esc(m[3])}`;
    } else if (kind === 'cmd') {
      const m = raw.match(/^(\s*)(<[^>]+>):?(.*)$/);
      if (m) body = `${m[1]}<span class="tag">${esc(m[2])}</span>${esc(m[3])}`;
    } else if (kind === 'snd') {
      body = `<span class="snd">${esc(raw)}</span>`;
    }
    // 声音/变量高亮（行内）
    body = body
      .replace(/(\{@[^}]*\})/g, '<span class="snd">$1</span>')
      .replace(/(\{[A-Za-z0-9_@/.\-]+\})/g, '<span class="snd">$1</span>');
    return `<div class="sl ${kind} ${sel}" data-line="${n}">
      <span class="no">${n}</span><span class="tx">${body || '&nbsp;'}</span></div>`;
  }
  function lineKind(t) {
    const s = String(t || '').trim();
    if (!s) return 'blank';
    if (s.charAt(0) === '#') return 'head';
    if (/^\[[^\]]+\]:/.test(s)) return 'say';
    if (s.charAt(0) === '<') return 'cmd';
    if (s.charAt(0) === '{') return 'snd';
    return 'plain';
  }

  /* ---------------- 交互绑定 ---------------- */
  function bind() {
    root.querySelectorAll('[data-open]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.open;
        if (id.indexOf('media-') === 0) openTab({ id, kind: 'media', type: id.slice(6) });
        else if (id.indexOf('char-') === 0) openTab({ id, kind: 'char', name: id.slice(5) });
        else if (id.indexOf('script-') === 0) openEpisode(id.slice(7));
      };
    });
    root.querySelectorAll('[data-fold]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.fold;
        S.fold[k] = !S.fold[k];
        render();
      };
    });
    root.querySelectorAll('[data-tab]').forEach((b) => {
      b.onclick = (e) => {
        if (e.target.closest('[data-close]')) return;
        S.active = b.dataset.tab; S.sel = null; S.selDiff = null; S.page = 0; S.menu = null;
        render();
      };
    });
    root.querySelectorAll('[data-close]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); closeTab(b.dataset.close); };
    });
    root.querySelectorAll('[data-card]').forEach((b) => {
      const i = Number(b.dataset.card);
      const t = activeTab();
      b.onclick = () => {
        const list = mediaOf(t);
        S.sel = list[i] || null; S.selDiff = null; S.pickPos = false;
        if (S.swapFrom && S.swapFrom !== S.sel) doSwap(S.swapFrom, S.sel);
        render();
      };
      b.ondblclick = () => { S.sel = mediaOf(t)[i] || null; doApply(); };
      b.oncontextmenu = (e) => { e.preventDefault(); S.sel = mediaOf(t)[i] || null; openCardMenu(e); };
    });
    root.querySelectorAll('[data-diffcard]').forEach((b) => {
      const i = Number(b.dataset.diffcard);
      b.onclick = () => {
        const t = activeTab();
        const d = (diffsOf(t.name).length ? diffsOf(t.name) : ['default'])[i];
        S.selDiff = { name: t.name, diff: d };
        S.sel = animMediaOf(t.name, d);
        render();
      };
      b.ondblclick = () => { S.selDiff = null; doApplyDiff(); };
    });
    root.querySelectorAll('[data-line]').forEach((rowEl) => {
      rowEl.onclick = () => selectLine(Number(rowEl.dataset.line), rowEl);
      rowEl.ondblclick = () => {
        const n = Number(rowEl.dataset.line);
        copyText(String((MW.S.doc.rgl || '')).split('\n')[n - 1] || '');
      };
      rowEl.oncontextmenu = (e) => { e.preventDefault(); selectLine(Number(rowEl.dataset.line), rowEl); openLineMenu(e, Number(rowEl.dataset.line)); };
    });
    root.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => editAction(b.dataset.edit); });
    root.querySelectorAll('[data-step]').forEach((b) => {
      b.onclick = () => stepValue(b.dataset.step, Number(b.dataset.dir) * Number(b.dataset.by || 1));
    });
    root.querySelectorAll('[data-variant]').forEach((b) => {
      b.onclick = () => switchVariant(b.dataset.variant, b.dataset.name);
    });
    root.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); act(b.dataset.act); };
    });
    const normal = root.querySelector('#enNormal');
    if (normal) normal.onchange = () => { S.normalOnly = normal.checked; render(); };
    const filter = root.querySelector('#enFilter');
    if (filter) filter.onchange = () => { S.filter = filter.value; render(); };
    const search = root.querySelector('#enSearch');
    if (search) {
      search.oninput = () => { if (activeTab() && activeTab().kind === 'script') S.scriptQ = search.value; else S.q = search.value; render(); refocus('#enSearch'); };
      search.onkeydown = (e) => { if (e.key === 'Enter') { render(); } };
    }
    const cq = root.querySelector('#enCharQ');
    if (cq) cq.oninput = () => { S.charQ = cq.value; render(); refocus('#enCharQ'); };
    // 画布
    bindCanvas();
  }

  function refocus(sel) {
    const el = root.querySelector(sel);
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }

  function bindCanvas() {
    const cv = root.querySelector('#enCanvas');
    if (!cv) return;
    const vp = cv.querySelector('#cvViewport');
    const inner = cv.querySelector('#cvInner');
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    if (!vp || !inner) return;
    const k = Math.min(vp.clientWidth / W, vp.clientHeight / H) || 1;
    const ox = Math.max(0, (vp.clientWidth - W * k) / 2);
    const oy = Math.max(0, (vp.clientHeight - H * k) / 2);
    inner.style.left = ox + 'px';
    inner.style.top = oy + 'px';
    inner.style.transform = `scale(${k})`;
    const obj = canvasTarget();
    if (!obj) return;
    const toStage = (cx, cy) => {
      const r = vp.getBoundingClientRect();
      return [Math.round((cx - r.left - ox) / k), Math.round((cy - r.top - oy) / k)];
    };
    const objEl = cv.querySelector('.cv-obj');
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (S.pickPos || e.altKey) {
        patchMedia(obj.name, { pos: toStage(e.clientX, e.clientY) }, '设置位置');
        S.pickPos = false;
        render();
        return;
      }
      if (!objEl || !e.target.closest('.cv-obj')) return;
      e.preventDefault();
      const p0 = Array.isArray(obj.args.pos) ? obj.args.pos.slice() : [0, 0];
      drag = { name: obj.name, base: p0, sx: e.clientX, sy: e.clientY, k, el: objEl };
      objEl.classList.add('dragging');
    });
  }
  function onDragMove(e) {
    if (!drag) return;
    const dx = Math.round((e.clientX - drag.sx) / (drag.k || 1));
    const dy = Math.round((e.clientY - drag.sy) / (drag.k || 1));
    drag.now = [drag.base[0] + dx, drag.base[1] + dy];
    drag.el.style.left = drag.now[0] + 'px';
    drag.el.style.top = drag.now[1] + 'px';
  }
  function onDragEnd() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.el) d.el.classList.remove('dragging');
    if (d.now) patchMedia(d.name, { pos: d.now }, '拖动位置');
  }

  function selectLine(n, rowEl) {
    S.lineSel = n;
    if (MW.S.selection) MW.S.selection.line = n;
    root.querySelectorAll('.sl.sel').forEach((el) => el.classList.remove('sel'));
    if (rowEl) rowEl.classList.add('sel');
    const cl = root.querySelector('.en-codeline');
    if (cl) cl.textContent = `第 ${n} 行`;
    if (MW.emit) MW.emit('selection');
  }

  /* ---------------- 右键菜单 ---------------- */
  function menuAt(e, items) {
    const rect = root.getBoundingClientRect();
    S.menu = {
      x: Math.min(e.clientX - rect.left, rect.width - 190),
      y: Math.min(e.clientY - rect.top, rect.height - 160),
      items,
    };
    render();
    root.querySelectorAll('.en-menu [data-act]').forEach((b) => {
      b.onclick = (ev) => { ev.stopPropagation(); S.menu = null; act(b.dataset.act); };
    });
  }
  function openCardMenu(e) {
    const m = S.sel;
    const items = [];
    if (m) items.push(`<button data-act="apply">${icon('plus')}插入到第 ${lineOrOne()} 行后</button>`);
    if (m && (m.type === 'Audio' || m.type === 'BGM')) items.push(`<button data-act="preview">${icon('play')}试听</button>`);
    items.push(`<button data-act="copyName">${icon('copy')}复制名称</button>`);
    items.push(`<button data-act="copyPath">${icon('copy')}复制路径</button>`);
    items.push(`<button data-act="copySyntax">${icon('code')}复制语法</button>`);
    items.push(`<button data-act="pro">${icon('settings')}去专业模式</button>`);
    menuAt(e, items.join(''));
  }
  function openLineMenu(e, n) {
    const items = [
      S.sel ? `<button data-act="apply">${icon('plus')}在第 ${n} 行后插入「${esc(S.sel.name)}」</button>` : '',
      `<button data-act="copyLine" data-line="${n}">${icon('copy')}复制该行</button>`,
      `<button data-act="delLine">${icon('trash')}删除该行</button>`,
      `<button data-act="dupLine">${icon('copy')}复制该行到下一行</button>`,
      `<button data-act="pro">${icon('settings')}去专业模式编辑</button>`,
    ].filter(Boolean).join('');
    menuAt(e, items);
  }
  function lineOrOne() { return (MW.S.selection && MW.S.selection.line) || 1; }

  /* ---------------- 动作 ---------------- */
  function act(name) {
    const t = activeTab();
    switch (name) {
      case 'save': MW.saveProject(); break;
      case 'settings': MW.Dialogs && MW.Dialogs.openSettings && MW.Dialogs.openSettings(); break;
      case 'import': MW.Dialogs && MW.Dialogs.openImport && MW.Dialogs.openImport(); break;
      case 'export': MW.Dialogs && MW.Dialogs.openExport && MW.Dialogs.openExport(); break;
      case 'pro': MW.setMode('pro'); break;
      case 'reload': load(); break;
      case 'newTab': pickNewTab(); break;
      case 'newChar': MW.setMode('pro'); MW.toast('新增角色在专业模式的角色表里编辑', 'ok', 1800); break;
      case 'newEp': MW.setMode('pro'); MW.toast('新增剧本请用专业模式的导入/保存', 'ok', 1800); break;
      case 'search': render(); break;
      case 'searchScript': S.scriptQ = (root.querySelector('#enSearch') || {}).value || ''; render(); break;
      case 'swap': toggleSwap(); break;
      case 'apply': doApply(); break;
      case 'applyDiff': doApplyDiff(); break;
      case 'preview': previewSound(); break;
      case 'copyName': copyText(S.sel && S.sel.name); break;
      case 'copyPath': copyText((S.sel && (S.sel.args.filepath || S.sel.args.image)) || ''); break;
      case 'copySyntax': copyText(syntaxFor(S.sel)); break;
      case 'copyDiff': copyText(diffSyntax()); break;
      case 'undo': MW.undo && MW.undo(); break;
      case 'redo': MW.redo && MW.redo(); break;
      case 'find': { const el = root.querySelector('#enSearch'); if (el) el.focus(); break; }
      case 'insertSay': insertLine('[旁白]:新台词'); break;
      case 'insertBg': insertLine('<background>:' + firstOf('Background')); break;
      case 'insertSfx': insertLine('{' + firstOf('Audio') + '}'); break;
      case 'insertWait': insertLine('<set:speech_speed> 300'); break;
      case 'insertChapter': insertLine('#s 新章节'); break;
      case 'delLine': if (S.lineSel) MW.deleteLine(S.lineSel); break;
      case 'dupLine': if (S.lineSel) MW.duplicateLine(S.lineSel); break;
      case 'copyLine': copyText(String(MW.S.doc.rgl || '').split('\n')[(S.lineSel || 1) - 1] || ''); break;
      case 'charPortrait': MW.setMode('pro'); MW.toast('差分立绘映射在专业模式的角色检查器里配置', 'ok', 1800); break;
      default: break;
    }
  }
  function firstOf(type) {
    const m = S.media.find((x) => x.type === type);
    return m ? m.name : (type === 'Audio' ? '音效' : '背景');
  }
  function insertLine(text) {
    if (!text) return;
    const at = S.lineSel || lineOrOne();
    MW.insertLine(at, text, '插入');
    MW.toast('已插入第 ' + ((MW.S.selection && MW.S.selection.line) || at + 1) + ' 行', 'ok', 1600);
    setTimeout(render, 150);
  }
  function pickNewTab() {
    const opened = S.tabs.filter((x) => x.kind === 'media').map((x) => x.type);
    const next = EDITORS.find((e) => opened.indexOf(e.key) < 0) || EDITORS[0];
    openTab({ id: 'media-' + next.key, kind: 'media', type: next.key });
  }

  function toggleSwap() {
    if (S.swapFrom) { S.swapFrom = null; MW.toast('已取消调换', 'ok', 1200); render(); return; }
    if (!S.sel) return MW.toast('先选第一个材料，再点调换', 'warn');
    S.swapFrom = S.sel;
    MW.toast('已选「' + S.sel.name + '」，再点另一个材料完成调换', 'ok', 2200);
    render();
  }
  function doSwap(a, b) {
    S.swapFrom = null;
    if (!a || !b || a.name === b.name) return;
    const pa = a.args.pos, pb = b.args.pos;
    const sa = a.args.scale, sb = b.args.scale;
    patchMedia(a.name, { pos: pb || [0, 0], scale: sb == null ? 1 : sb }, '调换');
    patchMedia(b.name, { pos: pa || [0, 0], scale: sa == null ? 1 : sa }, '调换');
    MW.toast('已调换「' + a.name + '」与「' + b.name + '」的位置', 'ok', 2000);
  }

  function switchVariant(type, label) {
    if (!type) return MW.toast(`「${label}」在当前内核里还没有对应类型`, 'warn', 2200);
    if (!S.sel) return MW.toast('先选一个材料', 'warn');
    const t = activeTab();
    const list = (VARIANTS[t && t.type]) || [];
    const sameType = list.length && list.every((v) => v.t === list[0].t);
    if (sameType) {
      patchMedia(S.sel.name, { anchor: label }, '切换' + label);
      MW.toast('已切换到「' + label + '」', 'ok', 1500);
      render();
      return;
    }
    if (S.sel.type === type) return MW.toast('已经是' + label, 'ok', 1200);
    const old = S.sel.type;
    const keepName = S.sel.name;
    patchMedia(keepName, { __type: type }, `改为${label}`);
    // 类型变了 → 切到目标页签，选中保持
    const ed = (TYPE_META[type] || {}).editor;
    if (ed) {
      const id = 'media-' + ed;
      if (!S.tabs.some((x) => x.id === id)) S.tabs.push({ id, kind: 'media', type: ed });
      S.active = id;
      S.sel = S.media.find((m) => m.name === keepName) || null;
    }
    MW.toast(`已从 ${old} 改为 ${type}`, 'ok', 1800);
    render();
  }

  function stepValue(key, delta) {
    const m = S.sel;
    if (!m) return;
    const cur = Number(m.args[key] == null ? 0 : m.args[key]);
    const next = Math.round((cur + delta) * 1000) / 1000;
    patchMedia(m.name, { [key]: next }, '调整' + key);
    render();
  }

  function editAction(a) {
    const m = S.sel;
    const t = activeTab();
    if (a.indexOf('help:') === 0) {
      const ty = a.slice(5);
      return MW.toast(`类型 ${ty}：${typeHelp(ty)}`, 'ok', 3600);
    }
    if (a.indexOf('num:') === 0) {
      const key = a.slice(4);
      const v = window.prompt('输入 ' + key + ' 的数值', m && m.args[key] != null ? m.args[key] : '');
      if (v == null) return;
      const n = Number(v);
      if (isNaN(n)) return MW.toast('请输入数字', 'warn');
      return patchMedia(m.name, { [key]: n }, '设置' + key);
    }
    switch (a) {
      case 'rename': {
        if (!m && !(t && t.kind === 'char')) return;
        const old = m ? m.name : '';
        const v = window.prompt('新的媒体名（会同步更新剧本与角色表引用）', old);
        if (v && v !== old) renameMedia(old, v);
        break;
      }
      case 'pickLabelColor': {
        if (!m) return;
        const v = window.prompt('标色名（如 Lavender / 薰衣草粉）', m.args.label_color || 'Lavender');
        if (v) patchMedia(m.name, { label_color: v }, '设置标色');
        break;
      }
      case 'browsePath': case 'browseFont': {
        if (!m) return;
        const key = a === 'browseFont' ? 'fontfile' : 'filepath';
        const v = window.prompt('输入完整路径', m.args[key] || '');
        if (v) patchMedia(m.name, { [key]: v }, '设置路径');
        break;
      }
      case 'pickPos': S.pickPos = true; render(); MW.toast('在画布上点一下即可设置位置', 'ok', 1800); break;
      case 'pickColor': {
        if (!m) return;
        const v = window.prompt('颜色，格式 r,g,b,a', Array.isArray(m.args.color) ? m.args.color.join(',') : '255,255,255,255');
        if (!v) return;
        const arr = v.split(',').map((x) => Number(x.trim())).filter((n) => !isNaN(n));
        if (arr.length) patchMedia(m.name, { color: arr }, '设置颜色');
        break;
      }
      case 'pickFont': {
        if (!m) return;
        const fonts = S.media.filter((x) => ['Text', 'RichText', 'StrokeText'].indexOf(x.type) >= 0).map((x) => x.name);
        if (!fonts.length) return MW.toast('工程里还没有字体材料', 'warn');
        const v = window.prompt('绑定字体材料：\n' + fonts.slice(0, 20).join('\n'), m.args.font || fonts[0]);
        if (v) patchMedia(m.name, { font: v }, '绑定字体');
        break;
      }
      case 'pickTextPos': {
        const v = window.prompt('文本位置，格式 x,y', Array.isArray(m.args.textpos) ? m.args.textpos.join(',') : '0,0');
        if (!v) return;
        const arr = v.split(',').map((x) => Number(x.trim())).filter((n) => !isNaN(n));
        if (arr.length === 2) patchMedia(m.name, { textpos: arr }, '设置文本位置');
        break;
      }
      case 'pickAlign': {
        const v = window.prompt('水平对齐：居中对齐 / 左对齐 / 右对齐', m.args.align || '居中对齐');
        if (v) patchMedia(m.name, { align: v }, '设置对齐');
        break;
      }
      case 'toggleLoop': {
        if (!m) return;
        patchMedia(m.name, { loop: !(m.args.loop === false) }, '切换循环');
        break;
      }
      case 'renameChar': {
        if (!t || t.kind !== 'char') return;
        MW.toast('角色重命名会影响台词，请到专业模式的角色表里改', 'warn', 2400);
        break;
      }
      case 'pickDiff': {
        if (!t || t.kind !== 'char') return;
        const ds = diffsOf(t.name);
        const v = window.prompt('选择差分：\n' + ds.join('\n'), S.selDiff ? S.selDiff.diff : ds[0]);
        if (v && ds.indexOf(v) >= 0) { S.selDiff = { name: t.name, diff: v }; S.sel = animMediaOf(t.name, v); render(); }
        break;
      }
      case 'browseDiff': {
        if (!t || t.kind !== 'char') return;
        const d = S.selDiff ? S.selDiff.diff : (diffsOf(t.name)[0] || 'default');
        const v = window.prompt('该差分的立绘路径', portraitOf(t.name, d) || '');
        if (v) { MW.setPortrait && MW.setPortrait(t.name, d, v); render(); }
        break;
      }
      case 'pickDiffMedia': {
        if (!t || t.kind !== 'char') return;
        const d = S.selDiff ? S.selDiff.diff : (diffsOf(t.name)[0] || 'default');
        const v = window.prompt('这个差分对应哪个立绘材料名？', (animMediaOf(t.name, d) || {}).name || '');
        if (!v) return;
        MW.setPortrait && MW.setPortrait(t.name, d, v);
        render();
        break;
      }
      default: break;
    }
  }
  function typeHelp(ty) {
    const H = {
      Background: '整屏背景图，pos 为左上角坐标，scale 缩放；剧本里用 <background>:名字。',
      Animation: '立绘，按 tick 拍率播放；剧本里用 <animation>:名字，位置决定站在哪。',
      Bubble: '对话框素材，绑定字体与文本位置，剧本里用 <bubble>:名字。',
      Text: '纯字体材料，用于主文本，字号与单行字数在样式里调。',
      RichText: '富文本材料，支持行内标记与图标化关键字。',
      StrokeText: '描边字体材料，适合做标题。',
      Audio: '音效，剧本里用 {名字} 播放，音量按 0–100。',
      BGM: '背景音乐，剧本里用 <BGM>:名字 切换。',
      FreePos: '位置定义，可被 <set:...> 或脚本引用，用来复用一个坐标。',
    };
    return H[ty] || '该类型暂未登记说明。';
  }

  function doApply() {
    const m = S.sel;
    if (!m) return;
    const cmd = syntaxFor(m);
    if (!cmd) {
      if (m.type === 'FreePos') return MW.toast('位置材料可在专业模式绑定给角色', 'ok', 1800);
      if (TYPE_META[m.type] && TYPE_META[m.type].label === '字体') {
        return MW.toast('字体材料在专业模式的检查器里设为主文本', 'ok', 2000);
      }
      return MW.toast('这个类型不支持一键插入', 'warn');
    }
    if (m.type === 'Audio') previewSound();
    const at = S.lineSel || lineOrOne();
    MW.insertLine(at, cmd, '插入' + (TYPE_META[m.type] || {}).label);
    S.lineSel = (MW.S.selection && MW.S.selection.line) || at + 1;
    MW.toast(`已插入第 ${S.lineSel} 行：${cmd}`, 'ok', 2200);
    setTimeout(render, 150);
  }
  function doApplyDiff() {
    if (!S.selDiff) return;
    const cmd = diffSyntax();
    const at = S.lineSel || lineOrOne();
    MW.insertLine(at, cmd, '插入立绘差分');
    S.lineSel = (MW.S.selection && MW.S.selection.line) || at + 1;
    MW.toast(`已插入第 ${S.lineSel} 行：${cmd}`, 'ok', 2200);
    setTimeout(render, 150);
  }
  function syntaxFor(m) {
    if (!m) return '';
    if (m.type === 'Background') return `<background>:${m.name}`;
    if (m.type === 'Animation') return `<animation>:${m.name}`;
    if (m.type === 'Bubble') return `<bubble>:${m.name}`;
    if (m.type === 'BGM') return `<BGM>:${m.name}`;
    if (m.type === 'Audio') return `{${m.name}}`;
    return '';
  }
  function diffSyntax() {
    if (!S.selDiff) return '';
    const m = animMediaOf(S.selDiff.name, S.selDiff.diff);
    return `<animation>:${m ? m.name : S.selDiff.name + '_' + S.selDiff.diff}`;
  }

  function previewSound() {
    const p = S.sel && (S.sel.args.filepath || S.sel.args.audio);
    if (!p) return MW.toast('这个材料没有音频文件', 'warn');
    const a = new Audio(MW.assetURL(p));
    a.volume = (MW.S.volume != null ? MW.S.volume : 0.7);
    a.play().catch(() => MW.toast('浏览器拦截了播放，先点一下页面再试', 'warn'));
    MW.toast('正在试听：' + S.sel.name, 'ok', 1400);
  }

  function copyText(text) {
    if (!text) return MW.toast('没有可复制的内容', 'warn');
    const done = () => MW.toast('已复制：' + (text.length > 28 ? text.slice(0, 28) + '…' : text), 'ok', 1400);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { MW.toast('复制失败', 'err'); }
    ta.remove();
  }

  /* ---------- 剧本文件切换（修掉 source 被置空的 bug） ---------- */
  async function openEpisode(ep) {
    if (!ep) return;
    const src = MW.S.source;
    const cur = src && src.episode;
    const id = 'script-' + ep;
    if (ep === cur) {
      if (!S.tabs.some((t) => t.id === id)) S.tabs.push({ id, kind: 'script', ep });
      S.active = id;
      S.page = 0;
      render();
      return;
    }
    if (!src || !src.path) {
      MW.toast('当前文档不是回声工坊工程，只能查看当前剧本', 'warn', 2600);
      if (!S.tabs.some((t) => t.id === id)) S.tabs.push({ id, kind: 'script', ep });
      S.active = id;
      render();
      return;
    }
    MW.toast('正在切换到 ' + ep + ' …', 'ok', 1500);
    // 切集前把当前集页签的内容存成快照（多页签并存，读旧集不乱）
    if (cur && MW.S.doc) {
      const oldTab = S.tabs.find((x) => x.kind === 'script' && x.ep === cur);
      if (oldTab) oldTab.rgl = MW.S.doc.rgl;
    }
    try {
      const r = await MW.api.rgpjOpen(src.path, ep);
      MW.S.doc = r.doc;
      MW.S.summary = r.summary || MW.S.summary;
      MW.S.diagnostics = r.diagnostics || { errors: [], warnings: [] };
      const eps = r.episodes || MW.S.episodes || [];
      MW.S.episodes = eps;
      MW.S.source = { kind: 'rgpj', path: r.sourcePath || src.path, episode: r.episode || ep, episodes: eps };
      const realEp = r.episode || ep;
      const nid = 'script-' + realEp;
      if (!S.tabs.some((t) => t.id === nid)) S.tabs.push({ id: nid, kind: 'script', ep: realEp });
      S.active = nid;
      S.page = 0; S.lineSel = 0; S.sel = null; S.selDiff = null;
      syncMedia();
      await MW.compileNow();
      if (MW.Stage && MW.Stage.prepare) MW.Stage.prepare();
      if (MW.emit) MW.emit('doc');
      render();
      MW.toast('已切换到 ' + MW.S.source.episode, 'ok', 1800);
    } catch (e) {
      MW.toast('切集失败：' + (e && e.message ? e.message : e), 'err', 3200);
    }
  }

  /* ---------------- 键盘 ---------------- */
  function onKey(e) {
    if (!root || MW.S.mode !== 'normal') return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    if (e.key === 'Escape') {
      if (S.pickPos) { S.pickPos = false; render(); }
      if (S.swapFrom) { S.swapFrom = null; render(); }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if (e.ctrlKey && e.key === 's') { e.preventDefault(); MW.saveProject(); }
      if (e.ctrlKey && e.key === 'z') { e.preventDefault(); MW.undo && MW.undo(); }
      if (e.ctrlKey && e.key === 'y') { e.preventDefault(); MW.redo && MW.redo(); }
      return;
    }
    const t = activeTab();
    if (e.key === '/') { e.preventDefault(); const s = root.querySelector('#enSearch'); if (s) s.focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (t && t.kind === 'script') {
        const all = String((MW.S.doc && MW.S.doc.rgl) || '').split('\n');
        const n = Math.max(1, Math.min(all.length, (S.lineSel || 1) + (e.key === 'ArrowDown' ? 1 : -1)));
        S.page = Math.max(0, Math.floor((n - 1) / PAGE));
        render();
        selectLine(n, root.querySelector(`.sl[data-line="${n}"]`));
        const el = root.querySelector(`.sl[data-line="${n}"]`);
        if (el) el.scrollIntoView({ block: 'center' });
        e.preventDefault();
        return;
      }
      const list = t && t.kind === 'char' ? diffsOf(t.name) : mediaOf(t);
      if (!list || !list.length) return;
      const curName = S.sel ? S.sel.name : '';
      let idx = 0;
      if (t.kind === 'char') idx = Math.max(0, diffsOf(t.name).indexOf(S.selDiff ? S.selDiff.diff : ''));
      else idx = Math.max(0, list.findIndex((m) => m.name === curName));
      const nx = Math.max(0, Math.min(list.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)));
      if (t.kind === 'char') {
        S.selDiff = { name: t.name, diff: list[nx] };
        S.sel = animMediaOf(t.name, list[nx]);
      } else S.sel = list[nx];
      render();
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter') { if (t && t.kind === 'char') doApplyDiff(); else doApply(); e.preventDefault(); }
  }

  /* ---------------- 无头测试入口 ---------------- */
  function applyDebug() {
    let q;
    try { q = new URLSearchParams(location.search); } catch (_) { return false; }
    const tab = q.get('tab');
    if (tab === 'script') {
      const ep = q.get('ep') || (MW.S.source && MW.S.source.episode) || '';
      if (ep) {
        if (!S.tabs.some((x) => x.id === 'script-' + ep)) S.tabs.push({ id: 'script-' + ep, kind: 'script', ep });
        S.active = 'script-' + ep;
      }
    }
    const ln = parseInt(q.get('line'), 10);
    if (ln > 0) { S.lineSel = ln; if (MW.S.selection) MW.S.selection.line = ln; S.page = Math.max(0, Math.floor((ln - 1) / PAGE)); }
    const mt = q.get('media');
    if (mt && EDITORS.some((e) => e.key === mt)) {
      const id = 'media-' + mt;
      if (!S.tabs.some((x) => x.id === id)) S.tabs.push({ id, kind: 'media', type: mt });
      S.active = id;
      if (!S.sel && !q.get('sel')) {
        const first = mediaOf({ kind: 'media', type: mt })[0];
        if (first) S.sel = first;
      }
    }
    const ch = q.get('char');
    if (ch) {
      const id = 'char-' + ch;
      if (!S.tabs.some((x) => x.id === id)) S.tabs.push({ id, kind: 'char', name: ch });
      S.active = id;
      const d = q.get('diff') || diffsOf(ch)[0] || 'default';
      S.selDiff = { name: ch, diff: d };
      S.sel = animMediaOf(ch, d);
    }
    if (q.get('sel')) {
      const m = S.media.find((x) => x.name === q.get('sel'));
      if (m) S.sel = m;
    }
    const seq = q.get('epseq');
    if (seq) {
      const list = seq.split(',').map((s) => s.trim()).filter(Boolean);
      setTimeout(async () => { for (const e2 of list) await openEpisode(e2); render(); }, 0);
      return true;
    }
    return false;
  }

  /* ---------------- 挂载 ---------------- */
  function mount() {
    root = document.getElementById('echoNormal');
    if (!root) return;
    const tryLoad = () => {
      if (MW.S && MW.S.doc) load();
      else setTimeout(tryLoad, 300);
    };
    tryLoad();
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onDocClick);
    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
    if (MW.on) {
      MW.on('doc', () => { if (MW.S.mode === 'normal' && S.ready) syncMedia(); });
    }
  }
  function onDocClick(e) {
    if (!S.menu) return;
    if (e.target && e.target.closest && e.target.closest('.en-menu')) return;
    S.menu = null;
    const m = root && root.querySelector('.en-menu');
    if (m) m.remove();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  window.MWEcho = {
    reload: () => load(),
    state: S,
    open: (t) => openTab(t),
    openScript: (ep) => openEpisode(ep),
  };
})();
