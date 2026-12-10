/* ============================================================
   摸工坊 · 普通模式（回声工坊复刻）
   ------------------------------------------------------------
   只读消费现有数据（/api/media、summary、doc），写入统一走
   MW.insertLine —— 与专业模式共享同一份剧本与时间轴。
   ============================================================ */
(function () {
  'use strict';

  const TYPE_META = {
    FreePos:   { label: '位置', color: '#2f86c9', icon: 'pin',    cmd: null },
    Text:      { label: '字体', color: '#7a5cc0', icon: 'text',   cmd: null },
    RichText:  { label: '字体', color: '#7a5cc0', icon: 'text',   cmd: null },
    StrokeText:{ label: '字体', color: '#7a5cc0', icon: 'text',   cmd: null },
    Bubble:    { label: '气泡', color: '#1f9e8f', icon: 'bubble', cmd: 'bubble' },
    Animation: { label: '立绘', color: '#d4529c', icon: 'user',   cmd: 'animation' },
    Background:{ label: '背景', color: '#2fa36b', icon: 'image',  cmd: 'background' },
    Audio:     { label: '音效', color: '#e0803a', icon: 'volume', cmd: 'sfx' },
    BGM:       { label: '音乐', color: '#c46a2f', icon: 'music',  cmd: 'bgm' },
  };
  const CAT_ORDER = ['FreePos', 'Text', 'RichText', 'StrokeText', 'Bubble', 'Animation', 'Background', 'Audio', 'BGM'];

  const S = {
    media: [], byCat: {}, cat: 'Background', q: '', sel: null, ready: false,
  };
  let root = null;

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const icon = (id, cls) => `<svg class="${cls || ''}"><use href="#i-${id}"/></svg>`;
  const A = (o, k) => (o && o.args && o.args[k] != null ? o.args[k] : undefined);

  function cats() {
    // 只显示实际有素材的分类，顺序固定
    const list = [];
    CAT_ORDER.forEach((t) => { if ((S.byCat[t] || []).length) list.push(t); });
    // 兜底：出现未登记的类型也展示
    Object.keys(S.byCat).forEach((t) => { if (!TYPE_META[t] && S.byCat[t].length) list.push(t); });
    return list;
  }
  function metaOf(t) { return TYPE_META[t] || { label: t, color: '#888', icon: 'layers', cmd: null }; }

  async function load() {
    try {
      const r = await MW.api.media();
      S.media = r.media || [];
      S.byCat = {};
      S.media.forEach((m) => { (S.byCat[m.type] = S.byCat[m.type] || []).push(m); });
      const cs = cats();
      if (!S.byCat[S.cat] || !S.byCat[S.cat].length) S.cat = cs[0] || 'Background';
      S.ready = true;
      // 调试/截图：?pick=1 自动选中第一张卡片，便于验证预览与属性
      if (/[?&]pick=1/.test(location.search)) {
        const first = (S.byCat[S.cat] || [])[0];
        if (first) S.sel = first;
      }
      render();
    } catch (e) {
      if (root) root.innerHTML = `<div style="grid-column:1/-1;padding:40px;color:#999">素材加载失败：${esc(e.message)}</div>`;
    }
  }

  function projName() {
    return (MW.S.doc && MW.S.doc.meta && MW.S.doc.meta.name) || '未命名工程';
  }
  function sourceLabel() {
    const s = MW.S.source;
    return s ? `回声工坊工程 · ${s.episode || ''}` : '摸工坊示例工程';
  }

  function render() {
    if (!root) return;
    const cs = cats();
    const cards = (S.byCat[S.cat] || []).filter((m) => !S.q || m.name.toLowerCase().includes(S.q.toLowerCase()));
    const chars = dedupeChars();
    const eps = MW.S.episodes || [];

    root.innerHTML = `
      <aside class="en-left">
        <div class="en-proj">
          <div class="pn">${esc(projName())}</div>
          <div class="ps">${esc(sourceLabel())}</div>
          <div class="ptools">
            <button data-act="save" title="保存工程">${icon('save')}</button>
            <button data-act="import" title="导入工程">${icon('import')}</button>
            <button data-act="pro" title="切到专业模式精修">${icon('settings')}</button>
            <button data-act="reload" title="刷新素材">${icon('refresh')}</button>
          </div>
        </div>

        <div class="en-sec">
          <div class="en-sec-head">媒体库<span class="n">${S.media.length}</span></div>
          <div class="en-cats">
            ${cs.map((t) => {
              const meta = metaOf(t);
              return `<button class="en-cat ${t === S.cat ? 'active' : ''}" data-cat="${t}">
                ${icon(meta.icon)}<span>${meta.label}</span><span class="cnt">${(S.byCat[t] || []).length}</span>
              </button>`;
            }).join('')}
          </div>
        </div>

        <div class="en-sec">
          <div class="en-sec-head">角色配置<span class="n">${chars.length}</span>
            <button class="add" data-act="pro" title="在专业模式管理角色">新增</button>
          </div>
          <div class="en-chars">
            ${chars.slice(0, 40).map((c) => `<div class="en-char" data-char="${esc(c.name)}" title="${esc(c.name)}">
              <span class="dot" style="background:${esc(c.color || '#bbb')}"></span>
              <span>${esc(c.name)}</span>
              <span class="sub">${esc(c.subtype || '')}</span>
            </div>`).join('')}
          </div>
        </div>

        <div class="en-sec">
          <div class="en-sec-head">剧本文件<span class="n">${eps.length}</span></div>
          <div class="en-eps">
            ${eps.length ? eps.map((e, i) => `<button class="en-ep ${i === epIndex() ? 'active' : ''}" data-ep="${esc(e)}">
              ${icon('book')}<span>${esc(e)}</span>
            </button>`).join('') : `<div class="en-ep" style="cursor:default;color:#aaa">（未载入回声工程）</div>`}
          </div>
        </div>
      </aside>

      <section class="en-center">
        <div class="en-toolbar">
          <button class="tab active">${icon(metaOf(S.cat).icon)}${metaOf(S.cat).label}（${(S.byCat[S.cat] || []).length}）</button>
          <div class="en-search">
            <input id="enSearch" placeholder="搜索素材名…" value="${esc(S.q)}">
            <button data-act="search">搜索</button>
          </div>
        </div>
        <div class="en-grid-wrap">
          <div class="en-grid" id="enGrid">
            ${cards.length ? cards.map((m, i) => cardHTML(m, i)).join('') : `<div class="en-empty">这个分类下没有素材</div>`}
          </div>
        </div>
      </section>

      <aside class="en-right">
        <div class="en-preview" id="enPreview">${previewHTML()}</div>
        <div class="en-props" id="enProps">${propsHTML()}</div>
      </aside>

      <footer class="en-actions">
        ${actionsHTML()}
        <span class="sp"></span>
        <span class="status" id="enStatus">${S.sel ? '已选：' + esc(S.sel.name) : '请在中间选择素材'}</span>
      </footer>
    `;
    bind();
  }

  function dedupeChars() {
    const list = (MW.S.summary && MW.S.summary.characters) || [];
    const seen = new Set();
    const out = [];
    list.forEach((c) => {
      const key = (c.name || '') + '|' + (c.subtype || '');
      if (!c.name || seen.has(key)) return;
      seen.add(key);
      out.push(c);
    });
    return out;
  }
  function epIndex() {
    const s = MW.S.source;
    if (!s) return -1;
    return (MW.S.episodes || []).indexOf(s.episode);
  }

  function cardHTML(m, i) {
    const meta = metaOf(m.type);
    const path = A(m, 'filepath') || A(m, 'image');
    const isImg = path && /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
    // 背景类铺满更饱满；立绘/气泡/文本用完整显示避免裁切
    const fit = m.type === 'Background' ? 'cover' : 'contain';
    const body = isImg
      ? `<img loading="lazy" src="${esc(MW.assetURL(path))}" alt="" style="object-fit:${fit}" onerror="this.style.display='none'">`
      : `<div class="ph">${icon(meta.icon)}</div>`;
    const selected = S.sel && S.sel.name === m.name ? 'sel' : '';
    return `<button class="en-card ${selected}" data-card="${i}">
      <div class="head" style="background:linear-gradient(180deg,${meta.color},${shade(meta.color)})" title="${esc(m.name)}">${esc(m.name)}</div>
      <div class="body">${body}</div>
      <div class="foot"><span class="n">${esc(meta.label)}</span><span class="k">${esc(shortPath(path))}</span></div>
    </button>`;
  }
  function shade(hex) {
    // 简单压暗，做渐变下半段
    const n = parseInt(hex.replace('#', ''), 16);
    const r = Math.max(0, ((n >> 16) & 255) - 26);
    const g = Math.max(0, ((n >> 8) & 255) - 26);
    const b = Math.max(0, (n & 255) - 26);
    return `rgb(${r},${g},${b})`;
  }
  function shortPath(p) {
    if (!p) return '';
    const parts = String(p).split(/[\\/]/);
    return parts.length > 1 ? parts[parts.length - 1] : '';
  }

  function previewHTML() {
    if (!S.sel) {
      return `<div class="ph">${icon('image')}<div>选择素材后在这里预览</div></div>`;
    }
    const path = A(S.sel, 'filepath') || A(S.sel, 'image');
    const isImg = path && /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
    const inner = isImg
      ? `<img src="${esc(MW.assetURL(path))}" alt="" onerror="this.parentNode.innerHTML='<div class=ph>图片无法读取</div>'">`
      : `<div class="ph">${icon(metaOf(S.sel.type).icon)}<div>${esc(S.sel.name)}</div></div>`;
    const pos = A(S.sel, 'pos');
    const coord = pos ? `<div class="coord">${esc(fmtPos(pos))}</div>` : '';
    return inner + coord;
  }

  function fmtPos(p) {
    if (Array.isArray(p)) return `(${p[0]}, ${p[1]})`;
    if (typeof p === 'object' && p) return `(${p.x}, ${p.y})`;
    return String(p);
  }

  function propsHTML() {
    if (!S.sel) {
      return `<div class="en-group"><div class="en-group-head">基本信息</div>
        <div class="en-row"><label>提示</label><div class="val">从左侧选分类，再从中间选素材</div></div></div>`;
    }
    const m = S.sel;
    const meta = metaOf(m.type);
    const path = A(m, 'filepath') || A(m, 'image');
    const pos = A(m, 'pos');
    const scale = A(m, 'scale');
    const color = A(m, 'label_color') || A(m, 'color');
    const vol = A(m, 'volume');
    const rows = [];
    rows.push(rowKV('类型', meta.label + ' · ' + m.type));
    rows.push(rowKV('媒体名', m.name));
    if (path) rows.push(rowPath('图片路径', path));
    if (pos) rows.push(rowKV('位置', fmtPos(pos)));
    if (scale != null) rows.push(rowKV('缩放', scale));
    if (vol != null) rows.push(rowKV('音量', vol));
    if (color) rows.push(rowSwatch('标色', color));
    // 附加参数（文本类字号/行数）
    const fs = A(m, 'fontsize'); const ll = A(m, 'line_limit') || A(m, 'lineLimit');
    if (fs != null) rows.push(rowKV('字号', fs));
    if (ll != null) rows.push(rowKV('单行字数', ll));

    return `<div class="en-group"><div class="en-group-head">基本信息</div>${rows[0]}${rows[1]}</div>
      <div class="en-group"><div class="en-group-head">参数</div>${rows.slice(2).join('') || rowKV('说明', '该素材没有可编辑参数')}</div>
      ${quickGroupHTML(m)}`;
  }

  /** 右侧「快捷操作」：显示将要写入的语法 + 当前插入行，方便核对 */
  function quickGroupHTML(m) {
    const cmd = syntaxFor(m);
    const line = (MW.S.selection && MW.S.selection.line) || 1;
    if (!cmd) {
      return `<div class="en-group"><div class="en-group-head">快捷操作</div>
        <div class="en-row"><label>提示</label><div class="val">该类型在专业模式里绑定更合适</div></div>
        <div class="en-row"><label></label><button class="mini" data-act="pro" style="width:100%">去专业模式</button></div>
      </div>`;
    }
    return `<div class="en-group"><div class="en-group-head">快捷操作</div>
      <div class="en-row"><label>插入位置</label><div class="val">当前第 ${line} 行之后</div></div>
      <div class="en-row"><label>将写入</label><div class="val" title="${esc(cmd)}">${esc(cmd)}</div>
        <button class="mini" data-act="copySyntax">复制</button></div>
      <div class="en-row"><label></label>
        <button class="mini" data-act="apply" style="width:100%">插入到剧本</button></div>
    </div>`;
  }

  /** 素材 → 回声工坊语法（与专业模式手写等价） */
  function syntaxFor(m) {
    if (!m) return '';
    if (m.type === 'Background') return `<background>:${m.name}`;
    if (m.type === 'Animation') return `<animation>:${m.name}`;
    if (m.type === 'Bubble') return `<bubble>:${m.name}`;
    if (m.type === 'BGM') return `<BGM>:${m.name}`;
    if (m.type === 'Audio') return `{${m.name}}`;
    return '';
  }
  function rowKV(k, v) {
    return `<div class="en-row"><label>${esc(k)}</label><div class="val">${esc(v)}</div></div>`;
  }
  function rowPath(k, v) {
    return `<div class="en-row"><label>${esc(k)}</label><div class="val" title="${esc(v)}">${esc(v)}</div>
      <button class="mini" data-act="copyPath">复制</button></div>`;
  }
  function rowSwatch(k, v) {
    const css = /^#|^rgb|^rgba/.test(String(v)) ? v : 'transparent';
    return `<div class="en-row"><label>${esc(k)}</label><div class="val">${esc(v)}</div>
      <span class="en-swatch" style="background:${esc(css)}"></span></div>`;
  }

  function actionsHTML() {
    if (!S.sel) {
      return `<button data-act="pro">${icon('code')}打开专业模式</button>
        <button data-act="import">${icon('import')}导入工程</button>`;
    }
    const m = S.sel;
    const t = m.type;
    const btns = [];
    if (t === 'Background') btns.push(`<button class="primary" data-act="apply">${icon('image')}设为背景</button>`);
    if (t === 'Animation') btns.push(`<button class="primary" data-act="apply">${icon('user')}加入立绘</button>`);
    if (t === 'Bubble') btns.push(`<button class="primary" data-act="apply">${icon('bubble')}应用气泡</button>`);
    if (t === 'BGM') btns.push(`<button class="primary" data-act="apply">${icon('music')}设为音乐</button>`);
    if (t === 'Audio') btns.push(`<button class="primary" data-act="apply">${icon('volume')}播放音效</button>`);
    if (t === 'Text' || t === 'RichText' || t === 'StrokeText') btns.push(`<button class="primary" data-act="apply">${icon('text')}设为主文本</button>`);
    if (t === 'FreePos') btns.push(`<button class="primary" data-act="apply">${icon('pin')}记录位置</button>`);
    // 声音类都可以试听
    if (t === 'Audio' || t === 'BGM') btns.push(`<button data-act="preview">${icon('play')}试听</button>`);
    btns.push(`<button data-act="copyName">${icon('copy')}复制名称</button>`);
    btns.push(`<button data-act="copyPath">${icon('copy')}复制路径</button>`);
    return btns.join('');
  }

  /* ---------- 交互 ---------- */
  function bind() {
    root.querySelectorAll('[data-cat]').forEach((b) => {
      b.onclick = () => { S.cat = b.dataset.cat; S.sel = null; S.q = ''; render(); };
    });
    root.querySelectorAll('[data-card]').forEach((b) => {
      b.onclick = () => {
        const list = (S.byCat[S.cat] || []).filter((m) => !S.q || m.name.toLowerCase().includes(S.q.toLowerCase()));
        S.sel = list[Number(b.dataset.card)];
        render();
      };
      b.ondblclick = () => {
        const list = (S.byCat[S.cat] || []).filter((m) => !S.q || m.name.toLowerCase().includes(S.q.toLowerCase()));
        S.sel = list[Number(b.dataset.card)];
        doApply();
      };
    });
    root.querySelectorAll('[data-char]').forEach((b) => {
      b.onclick = () => { S.q = b.dataset.char || ''; S.cat = 'Animation'; render(); };
    });
    root.querySelectorAll('[data-ep]').forEach((b) => {
      b.onclick = () => switchEpisode(b.dataset.ep);
    });
    const search = root.querySelector('#enSearch');
    if (search) {
      search.oninput = () => { S.q = search.value; render(); const s2 = root.querySelector('#enSearch'); if (s2) { s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length); } };
      search.onkeydown = (e) => { if (e.key === 'Enter') render(); };
    }
    root.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = () => act(b.dataset.act);
    });
  }

  function act(name) {
    switch (name) {
      case 'save': MW.saveProject(); break;
      case 'import': MW.Dialogs && MW.Dialogs.openImport && MW.Dialogs.openImport(); break;
      case 'pro': MW.setMode('pro'); break;
      case 'reload': load(); break;
      case 'search': render(); break;
      case 'apply': doApply(); break;
      case 'preview': previewSound(); break;
      case 'copySyntax': copyText(syntaxFor(S.sel)); break;
      case 'copyName': copyText(S.sel && S.sel.name); break;
      case 'copyPath': {
        const p = S.sel && (A(S.sel, 'filepath') || A(S.sel, 'image'));
        copyText(p || '');
        break;
      }
      default: break;
    }
  }

  function previewSound() {
    const p = S.sel && (A(S.sel, 'filepath') || A(S.sel, 'image'));
    if (!p) return MW.toast('这个素材没有音频文件', 'warn');
    const a = new Audio(MW.assetURL(p));
    a.volume = (MW.S.volume != null ? MW.S.volume : 0.7);
    a.play().catch(() => MW.toast('浏览器拦截了播放，先点一下页面再试', 'warn'));
    MW.toast('正在试听：' + S.sel.name, 'ok', 1400);
  }

  function doApply() {
    const m = S.sel;
    if (!m) return;
    const meta = metaOf(m.type);
    const line = MW.S.selection ? MW.S.selection.line : 1;
    let cmd = null;
    if (m.type === 'Background') cmd = `<background>:${m.name}`;
    else if (m.type === 'Animation') cmd = `<animation>:${m.name}`;
    else if (m.type === 'Bubble') cmd = `<bubble>:${m.name}`;
    else if (m.type === 'BGM') cmd = `<BGM>:${m.name}`;
    else if (m.type === 'Audio') cmd = `{${m.name}}`;
    else if (m.type === 'FreePos') { MW.toast('位置素材可在专业模式绑定给角色', 'ok', 1800); return; }
    else if (TYPE_META[m.type] && meta.label === '字体') { MW.toast('字体/文本素材在专业模式的检查器里设置主文本', 'ok', 2000); return; }
    if (!cmd) return MW.toast('这个类型暂不支持一键插入', 'warn');
    if (m.type === 'Audio') previewSound();
    MW.insertLine(line, cmd, '插入' + meta.label);
    MW.toast(`已在第 ${line} 行后插入 ${meta.label}：${m.name}`, 'ok', 2000);
    setTimeout(render, 400);
  }

  function copyText(text) {
    if (!text) return MW.toast('没有可复制的内容', 'warn');
    const done = () => MW.toast('已复制：' + (text.length > 28 ? text.slice(0, 28) + '…' : text), 'ok', 1400);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { MW.toast('复制失败', 'err'); }
    ta.remove();
  }

  async function switchEpisode(ep) {
    const src = MW.S.source;
    if (!src || !src.path) return MW.toast('当前不是回声工坊工程，无法切集', 'warn');
    if (ep === src.episode) return;
    try {
      MW.toast('正在切换到 ' + ep + ' …', 'ok', 1200);
      await MW.api.rgpjOpen(src.path, ep);
      const r = await MW.api.bootstrap();
      MW.S.doc = r.doc; MW.S.catalog = r.catalog; MW.S.summary = r.summary;
      MW.S.diags = r.diagnostics || { errors: [], warnings: [] };
      MW.S.source = r.source || null; MW.S.episodes = r.episodes || [];
      await MW.compileNow();
      MW.Stage.prepare();
      MW.emit('doc');
      await load();
      MW.toast('已切换到 ' + ep, 'ok');
    } catch (e) { MW.toast('切集失败：' + e.message, 'err'); }
  }

  function mount() {
    root = document.getElementById('echoNormal');
    if (!root) return;
    // 等 bootstrap 完成（MW.S.doc 就绪）再加载素材
    const tryLoad = () => {
      if (MW.S && MW.S.doc) { load(); }
      else setTimeout(tryLoad, 300);
    };
    tryLoad();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  window.MWEcho = { reload: () => load(), state: S };
})();
