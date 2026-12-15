/* 摸工坊 · 素材库 + 检查器 */
(function () {
  'use strict';
  const MW = window.MW;
  const { $, $$, esc, clamp, fmtTime } = MW;
  const ICO = { background: 'image', animation: 'user', bubble: 'bubble', music: 'music', prop: 'wand' };
  let textBaseline = null;
  let lastChar = null;

  /* ---------------- 角色资料 ---------------- */
  MW.charInfo = (name, subtype) => {
    const all = (MW.S.summary && MW.S.summary.characters) || [];
    const rows = all.filter((c) => c.name === name);
    const row = rows.find((c) => c.subtype === (subtype || 'default')) || rows.find((c) => c.subtype === 'default') || rows[0];
    if (!row) return null;
    const pmap = row.portraits || (MW.S.doc.portraits && MW.S.doc.portraits[name]) || {};
    // 与舞台一致：优先指定差分、默认立绘；缺省则查角色绑定的 Animation 媒体。
    const media = MW.S.summary.mediaAssets || {};
    const animation = row.animation?.trim();
    const bound = animation && animation !== 'NA' && Object.hasOwn(media, animation) ? media[animation] : '';
    const key = pmap[subtype || 'default'] || pmap.default || Object.values(pmap)[0] || bound || '';
    const normKey = key && !MW.isBuiltinMedia?.(key) ? key.replace(/^char:/, '').replace(/^(liu|cui)$/, '$1-normal') : '';
    return {
      ...row,
      color: row.color || '#7FB3D5',
      portraitKey: normKey,
      portraitPath: normKey && !MW.hasWildcard?.(normKey) ? MW.assetURL(normKey) : '',
      variants: rows.map((r) => r.subtype),
    };
  };
  MW.uniqueCharNames = () => {
    const out = [];
    ((MW.S.summary && MW.S.summary.characters) || []).forEach((c) => { if (!out.includes(c.name)) out.push(c.name); });
    return out;
  };
  MW.variantsOf = (name) => {
    const s = new Set();
    ((MW.S.summary && MW.S.summary.characters) || []).forEach((c) => { if (c.name === name) s.add(c.subtype); });
    return [...s];
  };

  /* ---------------- 库 ---------------- */
  function init() {
    $$('#libTabs .lib-tab').forEach((b) => b.addEventListener('click', () => {
      MW.S.ui.libTab = b.dataset.tab;
      renderLibrary();
    }));
    $('#libBody').addEventListener('click', onLibClick);
    $('#libBody').addEventListener('contextmenu', onLibContext);
    $('#libFoot').addEventListener('click', onLibFoot);
    $('#inspTabs').addEventListener('click', (e) => {
      const t = e.target.closest('.insp-tab');
      if (!t) return;
      MW.S.ui.inspTab = t.dataset.itab;
      renderInspector();
    });
    $('#inspBody').addEventListener('click', onInspClick);
    $('#inspBody').addEventListener('change', onInspChange);
    $('#inspBody').addEventListener('input', onInspInput);
    $('#inspBody').addEventListener('focusin', onInspFocusIn);
    $('#inspBody').addEventListener('focusout', onInspFocusOut);
    $('#inspFoot').addEventListener('click', onInspClick);

    ['compiled', 'doc', 'mode', 'selection', 'overrides'].forEach((ev) => MW.on(ev, () => {
      renderLibrary();
      renderInspector();
    }));
    // 素材解码完成只重绘画布缩略图；不要整块重写列表 DOM，否则所有 <img> 会被销毁重建，首开时角色/立绘会长时间空白
    MW.on('asset-loaded', MW.debounce(() => {
      if (MW.S.mode !== 'pro') return;
      redrawLibCanvases();
    }, 260));
    MW.on('command-language', renderInspector);
    MW.on('insp-tab', () => { MW.S.ui.inspTab = MW.S.ui.inspTab || 'content'; renderInspector(); });

    // 检查器右上角「更多」：原来只有 tooltip，没有事件
    const more = $('#inspMore');
    if (more) {
      if (typeof MW.showContext === 'function') {
        more.addEventListener('click', () => {
          try { openInspMore(more); } catch (e) { MW.toast('菜单打开失败', 'err'); }
        });
      } else {
        more.disabled = true;
        more.title = '更多（规划中）';
        more.dataset.tip = '更多（规划中）';
      }
    }
    renderLibrary(); renderInspector();
  }

  /** 四步引导已随简易模式移除；保留空实现，兼容仍调用它的动作代码 */
  function markDone() {}
  MW.markSimpleDone = markDone;

  /** 检查器「更多」菜单 */
  function openInspMore(anchor) {
    const line = MW.S.selection.line;
    const items = [];
    if (line) {
      items.push({ label: '复制本行 AI 描述', icon: 'sparkle', action: () => copyLineDesc(line) });
      items.push({ label: '打开源码视图', icon: 'code', action: () => MW.Editor.setMode('code') });
      items.push({ sep: true });
      items.push({ label: '在时间轴里定位', icon: 'film', action: () => { MW.selectLine(line, { seek: true }); MW.Timeline.render(); } });
      items.push({ label: '删除这一行', icon: 'trash', danger: true, action: () => MW.deleteLine(line) });
    } else {
      items.push({ label: '打开源码视图', icon: 'code', action: () => MW.Editor.setMode('code') });
      items.push({ label: '打开工程', icon: 'folder', action: () => MW.Dialogs.openProject() });
    }
    items.push({ sep: true });
    items.push({ label: '导出…', icon: 'export', action: () => MW.Dialogs.openExport() });
    const r = anchor.getBoundingClientRect();
    MW.showContext(r.left, r.bottom + 4, items);
  }

  function copyLineDesc(line) {
    const raw = MW.getLine(line);
    const p = MW.parseLine(raw);
    const seg = MW.segmentOfLine(line);
    const who = (p.speakers || []).map((s) => s.name + (s.subtype && s.subtype !== 'default' ? '.' + s.subtype : '')).join('、');
    const when = seg ? `${seg.start}-${seg.end}f（${MW.fmtTime(seg.start, MW.S.tl ? MW.S.tl.fps : 30)}）` : '';
    const text = [`第 ${line} 行`, p.type === 'dialog' ? `说话人：${who}` : `类型：${p.type}`, when, `原文：${raw}`].filter(Boolean).join('\n');
    const done = () => MW.toast('本行描述已复制', 'ok', 1600);
    const fail = () => MW.toast('复制失败，可手动选中原文', 'warn');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fail);
      else fail();
    } catch (e) { fail(); }
  }

  function bgs() { return ((MW.S.summary && MW.S.summary.mediaByType && MW.S.summary.mediaByType.Background) || []); }
  function bubbles() { return ((MW.S.summary && MW.S.summary.mediaByType && MW.S.summary.mediaByType.Bubble) || []); }
  function musics() { return ((MW.S.summary && MW.S.summary.mediaByType && MW.S.summary.mediaByType.BGM) || []); }
  function audios() { return ((MW.S.summary && MW.S.summary.mediaByType && MW.S.summary.mediaByType.Audio) || []); }
  function assetPath(name) { return (MW.S.summary && MW.S.summary.mediaAssets && MW.S.summary.mediaAssets[name]) || name; }

  function renderLibrary() {
    if(MW.S.mode!=='pro')return;
    const tab = MW.S.ui.libTab;
    $$('#libTabs .lib-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    const body = $('#libBody');
    if (!body || !MW.S.summary) return;
    let html = '';
    if (tab === 'cast') html += castHTML();
    else if (tab === 'scene') html += sceneHTML();
    else if (tab === 'audio') html += audioHTML();
    else if (tab === 'style') html += styleHTML();
    else if (tab === 'layers') html += layersHTML();
    if(body._lastLibrary!==html){body.innerHTML=html;body._lastLibrary=html;}
    MW.hydrateWildcardImgs?.(body);
    body.scrollTop = body.dataset.scroll ? Number(body.dataset.scroll) : body.scrollTop;
    // 场景缩略图
    redrawLibCanvases(body);
    const foot = $('#libFoot');
    if (foot) {
      const src = MW.S.source;
      foot.innerHTML = `<span class="tiny ellipsis" style="flex:1">${src ? '回声工坊工程 · ' + esc(src.episode) : '内置示例工程'}</span>
        <button class="btn small ghost" data-act="open-rgpj">${src ? '换一集' : '打开工程'}</button>`;
    }
    body.dataset.scroll = body.scrollTop;
  }
  function redrawLibCanvases(body) {
    const root = body || $('#libBody');
    if (!root) return;
    $$('[data-bg-thumb]', root).forEach((cv) => {
      const key = cv.dataset.bgThumb;
      const thumb = MW.Stage.backgroundThumb(key, 160, 90);
      cv.width = 160; cv.height = 90;
      cv.getContext('2d').drawImage(thumb, 0, 0);
    });
  }

  function castHTML() {
    const names = MW.uniqueCharNames();
    if (!names.length) return `<div class="empty"><strong>还没有角色</strong>打开回声工坊工程，或在角色表里加人</div>`;
    const cards = names.map((name) => {
      const info = MW.charInfo(name);
      const variants = MW.variantsOf(name);
      const done = !!info?.portraitPath;
      const avatar = info?.portraitKey
        ? MW.imgAttrs(info.portraitKey, '', 'loading="lazy" decoding="async" onerror="this.style.display=\'none\'"')
        : info?.portraitPath
          ? `<img src="${esc(info.portraitPath)}" loading="lazy" decoding="async" alt="" onerror="this.style.display='none'">`
          : `<span class="ph">${esc(name.slice(0, 1))}</span>`;
      return `<div class="cast-card ${lastChar === name ? 'selected' : ''}" data-char="${esc(name)}">
        <div class="cast-face">${avatar}</div>
        <div class="cast-info">
          <div class="cast-name"><span class="color-dot" style="background:${info ? info.color : 'var(--fg-3)'}"></span>${esc(name)}
            ${done || !info?.animation || info.animation === 'NA' ? '' : '<span class="var-dot">未绑定图片</span>'}</div>
          <div class="cast-meta">${esc(info && info.animation && info.animation !== 'NA' ? info.animation : '旁白 / 无立绘')}</div>
          <div class="cast-vars">${variants.slice(0, 4).map((v) => `<span class="var-dot" data-act="variant" data-char="${esc(name)}" data-sub="${esc(v)}">${esc(v === 'default' ? '默认' : v)}</span>`).join('')}${variants.length > 4 ? `<span class="var-dot">+${variants.length - 4}</span>` : ''}</div>
        </div>
        <div class="add-speaker">
          <button class="icon-btn" data-act="speaker" data-char="${esc(name)}" title="设为说话人"><svg><use href="#i-plus"/></svg></button>
        </div>
      </div>`;
    }).join('');
    return `<div class="lib-section"><div class="lib-section-head"><span class="t">角色 · Cast</span><span class="n">${names.length}</span></div>
      <div class="cast-list">${cards}</div></div>
      <div class="lib-section"><div class="lib-section-head"><span class="t">快速插入</span></div>
      <div class="prop-grid">
        <div class="prop-card" data-act="insert-dialog"><svg><use href="#i-bubble"/></svg>一句台词</div>
        <div class="prop-card" data-act="insert-narr"><svg><use href="#i-text"/></svg>旁白</div>
      </div></div>`;
  }

  function sceneHTML() {
    const list = bgs();
    const cards = list.map((name) => {
      const path = assetPath(name);
      const real = !MW.isBuiltinMedia?.(path) && (MW.isFilePath(path) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(path));
      const media = real
        ? MW.imgAttrs(path, '', 'loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover"')
        : `<canvas data-bg-thumb="${esc(path)}" width="160" height="90"></canvas>`;
      return `<div class="asset-card" data-act="bg" data-name="${esc(name)}" title="${esc(name)}">
        <div class="asset-thumb">${media}</div>
        <div class="meta"><span class="n">${esc(name)}</span><span class="k">${esc(path.split('.').pop().toUpperCase().slice(0, 4))}</span></div>
      </div>`;
    }).join('');
    return `<div class="lib-section"><div class="lib-section-head"><span class="t">背景 · Scene</span><span class="n">${list.length}</span></div>
      <div class="asset-grid">${cards}</div>
      <div class="hint lib-hint">点背景会在当前句之前插入切换；选中已有的背景行则直接替换。</div>
    </div>
    <div class="lib-section"><div class="lib-section-head"><span class="t">镜头与天气</span></div>
      <div class="prop-grid">
        <div class="prop-card" data-act="insert-weather"><svg><use href="#i-weather"/></svg>雨 / 雪</div>
        <div class="prop-card" data-act="insert-camera"><svg><use href="#i-camera"/></svg>镜头推近</div>
        <div class="prop-card" data-act="insert-fx"><svg><use href="#i-wand"/></svg>叠一个效果</div>
        <div class="prop-card" data-act="insert-hp"><svg><use href="#i-heart"/></svg>血量变化</div>
        <div class="prop-card" data-act="insert-dice"><svg><use href="#i-dice"/></svg>骰子检定</div>
      </div></div>`;
  }

  function audioHTML() {
    const bgm = musics(), sfx = audios();
    return `<div class="lib-section"><div class="lib-section-head"><span class="t">背景音乐 · BGM</span><span class="n">${bgm.length}</span></div>
      <div class="audio-list">${bgm.map((n) => `<div class="audio-item" data-act="bgm" data-name="${esc(n)}">
        <span class="waveform"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
        <span class="an">${esc(n)}</span>
        <button class="icon-btn play" data-act="preview" data-name="${esc(n)}"><svg><use href="#i-play"/></svg></button>
      </div>`).join('') || '<div class="empty">没有 BGM</div>'}</div></div>
      <div class="lib-section"><div class="lib-section-head"><span class="t">音效 · SFX</span><span class="n">${sfx.length}</span></div>
      <div class="audio-list">${sfx.map((n) => `<div class="audio-item" data-act="sfx" data-name="${esc(n)}">
        <span class="waveform is-sfx"><i></i><i></i><i></i><i></i><i></i></span>
        <span class="an">${esc(n)}</span>
        <button class="icon-btn play" data-act="preview" data-name="${esc(n)}"><svg><use href="#i-play"/></svg></button>
      </div>`).join('') || '<div class="empty">没有音效</div>'}</div></div>
      <div class="tip-card">声音默认静音。点右下角音量图标后，预览会播放真实 BGM 与语音。</div>`;
  }

  function styleHTML() {
    const looks = (MW.S.catalog && MW.S.catalog.looks) || [];
    const cur = MW.S.doc.meta.look || 'ink';
    const cards = looks.map((l) => `<div class="style-card ${l.id === cur ? 'active' : ''}" data-act="look" data-id="${l.id}">
      <div class="style-preview" style="background:linear-gradient(135deg,${l.id === 'neon' ? '#1b0f24,#e2559a33' : l.id === 'dawn' ? '#3a3030,#c97b4a44' : l.id === 'paper' ? '#2a241c,#b0896833' : '#14181d,#7fb3d522'})">
        <div class="bubble-demo" style="background:${l.id === 'mono' ? 'rgba(255,255,255,.1)' : '#f1e9d9'};color:${l.id === 'mono' ? '#fff' : '#333'}"></div>
        <div class="face-demo"></div>
      </div>
      <div class="style-meta"><span class="n">${esc(l.name)}</span><svg class="check" style="width:11px;height:11px"><use href="#i-check"/></svg></div>
    </div>`).join('');
    const bubs = bubbles();
    return `<div class="lib-section"><div class="lib-section-head"><span class="t">风格包 · Look</span></div>
      <div class="style-grid">${cards}</div>
      <div class="hint lib-hint">风格只改画面气质，不改剧本。真实工程使用自带对话框图时，气泡样式以原图为准。</div>
    </div>
    <div class="lib-section"><div class="lib-section-head"><span class="t">气泡样式</span><button class="btn small" data-sw-dialog>对话框设计</button><span class="n">${bubs.length}</span></div>
      <div class="pill-row">${bubs.map((b) => `<button class="pill" data-act="bubble" data-name="${esc(b)}">${esc(b)}</button>`).join('')}</div>
    </div>`;
  }

  function layersHTML() {
    const seg = MW.segAt(MW.S.time);
    if (!seg) return `<div class="empty"><strong>画面为空</strong>先写一句台词</div>`;
    const sc = seg.scene;
    const rows = [];
    const add = (icon, name, meta, line, extra = '') => rows.push(`<div class="audio-item" data-act="goto" data-line="${line || seg.line}">
      <svg style="width:13px;height:13px;color:${extra || 'var(--fg-3)'}"><use href="#i-${icon}"/></svg>
      <span class="an">${esc(name)}</span><span class="dur">${esc(meta || '')}</span></div>`);
    if (sc.background) add('image', sc.background.name, '背景', seg.line, 'var(--kind-bg)');
    (sc.sprites || []).forEach((s) => add('user', s.name, s.fit === 'natural' ? '原图 ' + Math.round(s.scale * 100) + '%' : '高度 ' + Math.round(s.scale * 100) + '%', seg.line, s.color));
    (sc.bubbles || []).forEach((b) => add('bubble', b.header || b.media, '气泡', seg.line, 'var(--kind-dialog)'));
    (sc.props || []).forEach((p) => add('wand', p.name, '道具', seg.line, 'var(--kind-fx)'));
    if (sc.music) add('music', sc.music, 'BGM', seg.line, 'var(--kind-music)');
    if (sc.camera.push > 1.001) add('camera', '镜头 ' + sc.camera.push.toFixed(2) + '×', '', seg.line, 'var(--kind-perf)');
    if ((sc.weather.rain || 0) > 0) add('weather', '雨 ' + sc.weather.rain.toFixed(1), '', seg.line, 'var(--kind-fx)');
    if ((sc.weather.snow || 0) > 0) add('weather', '雪 ' + sc.weather.snow.toFixed(1), '', seg.line, 'var(--fg-2)');
    return `<div class="lib-section"><div class="lib-section-head"><span class="t">当前画面 · Layers</span><span class="n">${seg.label.slice(0, 16)}</span></div>
      <div class="audio-list">${rows.join('')}</div>
      <div class="hint lib-hint">图层来自当前帧的场景状态。点任意一项可跳到对应剧本行。</div></div>`;
  }

  /* ---------------- 库交互 ---------------- */
  function onLibClick(e) {
    const el = e.target.closest('[data-act]');
    if (!el) {
      const card = e.target.closest('[data-char]');
      if (card) applySpeaker(card.dataset.char);
      return;
    }
    const act = el.dataset.act;
    if (act === 'speaker') applySpeaker(el.dataset.char);
    else if (act === 'variant') applyVariant(el.dataset.char, el.dataset.sub);
    else if (act === 'bg') applyBackground(el.dataset.name);
    else if (act === 'bgm') applyMusic(el.dataset.name);
    else if (act === 'sfx') applySfx(el.dataset.name);
    else if (act === 'dub') MW.Dubbing.open();
    else if (act === 'preview') previewAudio(el.dataset.name);
    else if (act === 'look') { MW.mark('换风格包'); MW.S.doc.meta.look = el.dataset.id; MW.S.ui.dirty = true; MW.compileNow(); MW.toast('风格已切换'); }
    else if (act === 'bubble') { const line = MW.S.selection.line; if (!line) return MW.toast('先选中一句台词', 'warn'); MW.setOv(line, { bubble: el.dataset.name }, { label: '换气泡' }); }
    else if (act === 'insert-dialog') MW.insertLine(MW.S.selection.line, '[崔允.冷淡]:新台词', '插入台词');
    else if (act === 'insert-narr') MW.insertLine(MW.S.selection.line, '[旁白]:新旁白', '插入旁白');
    else if (act === 'insert-weather') { MW.insertLineBefore(MW.S.selection.line || 1, '<weather>:rain=heavy', '插入天气'); markDone('fx'); }
    else if (act === 'insert-camera') { MW.insertLineBefore(MW.S.selection.line || 1, '<camera>:push=1.12', '插入镜头'); markDone('fx'); }
    else if (act === 'insert-fx') (MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(MW.S.selection.line) : MW.Dialogs.openFxPalette(MW.S.selection.line));
    else if (act === 'insert-dice') MW.insertLine(MW.S.selection.line, '<dice>:(侦查,100,45,17)', '插入骰子');
    else if (act === 'insert-hp') MW.insertLine(MW.S.selection.line, '<hitpoint>:(角色,12,11,7)', '插入血量');
    else if (act === 'goto') { MW.selectLine(Number(el.dataset.line), { seek: true }); MW.Stage.invalidate(); }
    else if (act === 'open-rgpj') MW.Dialogs.openRgpj();
    if (e.target.closest('.cast-card') && !['variant', 'speaker'].includes(act)) {
      const card = e.target.closest('.cast-card');
      lastChar = card.dataset.char;
      renderLibrary();
    }
  }

  function onLibContext(e) {
    const card = e.target.closest('.cast-card');
    if (!card) return;
    e.preventDefault();
    const name = card.dataset.char;
    MW.showContext(e.clientX, e.clientY, [
      { label: '设为说话人', icon: 'plus', action: () => applySpeaker(name) },
      { label: '表情管理', icon: 'user', action: () => MW.CharStage && MW.CharStage.openCharStudio(name) },
      { label: '绑定立绘', icon: 'image', action: () => MW.Dialogs.portrait(name, 'default') },
      { label: '在角色表里查看', icon: 'note', action: () => MW.Dialogs.openChars() },
    ]);
  }

  function onLibFoot(e) {
    if (e.target.closest('[data-act="open-rgpj"]')) MW.Dialogs.openRgpj();
  }

  function applySpeaker(name) {
    const line = MW.S.selection.line;
    const raw = line ? MW.getLine(line) : '';
    const p = raw ? MW.parseLine(raw) : null;
    if (p && p.type === 'dialog') {
      const first = p.speakers[0];
      const sub = first && MW.variantsOf(name).includes(first.subtype) ? '.' + first.subtype : '';
      const next = raw.replace(/^\[[^\]]+\]/, `[${name}${sub}]`);
      MW.replaceLine(line, next, '换说话人');
    } else {
      MW.insertLine(line, `[${name}]:新台词`, '插入台词');
    }
    lastChar = name;
    markDone('cast');
    MW.toast(`说话人：${name}`);
  }

  function applyVariant(name, sub) {
    const line = MW.S.selection.line;
    if (!line) return MW.toast('先选中一句台词', 'warn');
    MW.fixSubtype(line, name, sub === 'default' ? 'default' : sub);
    MW.toast(`差分：${sub === 'default' ? '默认' : sub}`);
  }

  function applyBackground(name) {
    const line = MW.S.selection.line;
    const raw = line ? MW.getLine(line) : '';
    const p = raw ? MW.parseLine(raw) : null;
    if (p && p.type === 'place' && p.what === 'background') {
      const next = raw.replace(/^<background>(<[^>]+>)?:[\s\S]*$/, (m0, mm) => `<background>${mm || ''}:${name}`);
      MW.replaceLine(line, next, '换背景');
    } else if (line) {
      MW.insertLineBefore(line, `<background>:${name}`, '插入背景');
    } else {
      MW.insertLine(0, `<background>:${name}`, '插入背景');
    }
    markDone('cast');
    MW.toast(`背景：${name}`);
  }

  function applyMusic(name) {
    const line = MW.S.selection.line;
    const raw = line ? MW.getLine(line) : '';
    if (raw && /^<BGM>:/i.test(raw.trim())) MW.replaceLine(line, `<BGM>:${name}`, '换 BGM');
    else MW.insertLineBefore(line || 1, `<BGM>:${name}`, '插入 BGM');
    MW.toast(`BGM：${name}`);
  }
  function applySfx(name) {
    const line = MW.S.selection.line;
    if (!line) return MW.toast('先选中一句台词', 'warn');
    const raw = MW.getLine(line);
    if (raw.includes('{')) {
      MW.replaceLine(line, raw.replace(/\}$/, `;${name}}`), '加音效');
    } else {
      MW.replaceLine(line, raw + `{${name}}`, '加音效');
    }
  }

  function previewAudio(name) {
    const key = String(name || '').replace(/^(['"])(.*)\1$/, '$2');
    const p = assetPath(key);
    if (!p || (p === key && !/\.(wav|mp3|ogg|opus|flac|aac|m4a)$/i.test(p))) return MW.toast('这个素材没有可播放文件', 'warn');
    try {
      const a = new Audio(MW.assetURL(p));
      a.volume = clamp(MW.S.volume, 0, 1);
      a.play().catch(() => MW.toast('浏览器拦截了播放，先打开声音开关', 'warn'));
    } catch (e) { MW.toast('试听失败', 'err'); }
  }

  /* ---------------- 检查器 ---------------- */
  function renderInspector() {
    if (!MW.S.doc || MW.S.mode!=='pro') return;
    const active = document.activeElement;
    if (active && $('#inspBody').contains(active) && ['INPUT', 'TEXTAREA'].includes(active.tagName)) {
      // 正在输入就不重绘，避免光标丢失
      return;
    }
    const line = MW.S.selection.line;
    const body = $('#inspBody');
    const kind = $('#inspKind'), title = $('#inspTitle');
    const tabs = $('#inspTabs');
    if (!line) {
      kind.textContent = '工程';
      title.textContent = MW.S.doc.meta.name || '未命名工程';
      tabs.hidden = true;
      body.innerHTML = projectHTML();
      $('#inspFoot').innerHTML = `<button class="btn small ghost" data-act="save"><svg><use href="#i-save"/></svg>保存</button>
        <button class="btn small ghost" data-act="open-rgpj"><svg><use href="#i-folder"/></svg>打开工程</button>
        <button class="btn small primary" data-act="export" style="margin-left:auto">导出</button>`;
      $$('#inspTabs .insp-tab').forEach((b) => b.classList.toggle('active', b.dataset.itab === MW.S.ui.inspTab));
      return;
    }
    const raw = MW.getLine(line);
    const p = MW.parseLine(raw);
    const seg = MW.segmentOfLine(line);
    const diag = MW.diagFor(line);
    kind.textContent = p.type === 'dialog' ? '台词' : p.type === 'place' ? (p.what === 'background' ? '背景' : p.what === 'animation' ? '立绘' : '气泡') : p.type === 'fx' ? '演出' : p.type === 'command' ? '命令' : p.type === 'comment' ? '注释' : '行';
    title.textContent = seg ? seg.label : `第 ${line} 行`;
    tabs.hidden = false;
    $$('#inspTabs .insp-tab').forEach((b) => b.classList.toggle('active', b.dataset.itab === MW.S.ui.inspTab));
    const tab = MW.S.ui.inspTab;
    if (tab === 'content') body.innerHTML = contentHTML(line, raw, p, seg, diag);
    else if (tab === 'fx') body.innerHTML = fxHTML(line, raw, p, seg);
    else if (tab === 'audio') body.innerHTML = audioInspHTML(line, p, seg);
    else body.innerHTML = moreHTML(line, raw, p, seg);
    $('#inspFoot').innerHTML = `<button class="btn small ghost" data-act="reset">重置调整</button>
      <button class="btn small ghost" data-act="duplicate">复制</button>
      <button class="btn small ghost danger" data-act="delete" style="margin-left:auto">删除</button>`;
    const bub = (seg && seg.scene.bubbles && seg.scene.bubbles[0]) || null;
    const quote = body.querySelector('[data-role="dlgtext"]');
    if (quote && seg && bub) quote.dataset.bubble = bub.media;
  }

  function projectHTML() {
    const st = MW.S.summary.stats;
    const seg = MW.segAt(MW.S.time) || (MW.S.tl && MW.S.tl.segments.find((s) => s.frames > 0));
    const coverKey = seg && seg.scene.background ? seg.scene.background.key : '';
    const realCover = coverKey && (MW.isFilePath(coverKey) || /\.(png|jpe?g|webp)$/i.test(coverKey));
    const cover = realCover
      ? `<img src="${esc(MW.assetURL(coverKey))}" loading="lazy" alt="" style="width:100%;height:100%;object-fit:cover">`
      : coverKey ? `<canvas data-cover="${esc(coverKey)}" width="320" height="180"></canvas>` : '';
    const src = MW.S.source;
    return `<div class="project-card">
      <div class="cover">${cover}</div>
      <div class="pn">${esc(MW.S.doc.meta.name)}</div>
      <div class="pd">${esc(MW.S.doc.meta.describe || '把跑团日志变成有画面的视频。')}</div>
      <div class="stat-grid">
        <div class="stat-cell"><div class="k">时长</div><div class="v">${MW.fmtTime(st.totalFrames, MW.S.tl ? MW.S.tl.fps : 30)}</div></div>
        <div class="stat-cell"><div class="k">台词</div><div class="v">${st.dialogueCount}<small>句</small></div></div>
        <div class="stat-cell"><div class="k">行数</div><div class="v">${st.lines}</div></div>
        <div class="stat-cell"><div class="k">角色</div><div class="v">${st.characters}</div></div>
      </div>
    </div>
    <div class="insp-sec" style="margin-top:12px"><div class="insp-sec-head"><span class="t">工程</span></div>
      <div class="field"><label>名称</label><input class="input" data-bind="meta.name" value="${esc(MW.S.doc.meta.name)}"></div>
      <div class="field-row" style="margin-top:8px">
        <div class="field"><label>宽</label><input class="input" data-bind="config.width" value="${MW.S.doc.config.width}"></div>
        <div class="field"><label>高</label><input class="input" data-bind="config.height" value="${MW.S.doc.config.height}"></div>
      </div>
      <div class="field-row" style="margin-top:8px">
        <div class="field"><label>帧率</label><input class="input" data-bind="config.frameRate" value="${MW.S.doc.config.frameRate}"></div>
        <div class="field"><label>风格</label><select class="select" data-bind="meta.look">${((MW.S.catalog && MW.S.catalog.looks) || []).map((l) => `<option value="${l.id}" ${l.id === MW.S.doc.meta.look ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
      </div>
      ${src ? `<div class="insp-sec" style="margin-top:14px"><div class="insp-sec-head"><span class="t">来源</span></div>
        <div class="kv-table"><table><tr><td>格式</td><td>回声工坊 .rgpj</td></tr>
        <tr><td>文件</td><td class="mono ellipsis" title="${esc(src.path)}">${esc(src.path)}</td></tr>
        <tr><td>剧集</td><td>${esc(src.episode)}（共 ${src.episodes.length} 集）</td></tr></table></div>
        <button class="btn small ghost" data-act="episodes" style="margin-top:8px;width:100%"><svg><use href="#i-book"/></svg>切换剧集</button></div>` : ''}
    </div>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">节奏</span></div>
      <div class="toggle-row"><div><div class="t">字幕烧录</div><div class="d">把台词烧进画面底部</div></div><div class="toggle ${MW.S.view.subtitles ? 'on' : ''}" data-act="toggle-subtitles"></div></div>
      <div class="toggle-row"><div><div class="t">安全区</div><div class="d">显示 90% / 80% 构图框</div></div><div class="toggle ${MW.S.view.safe ? 'on' : ''}" data-act="toggle-safe"></div></div>
      <div class="toggle-row"><div><div class="t">自动保存</div><div class="d">改动后 1.6 秒写入 projects</div></div><div class="toggle ${localStorage.getItem('mw.autosave') !== 'off' ? 'on' : ''}" data-act="toggle-autosave"></div></div>
    </div>`;
  }

  function videoHTML(cue,raw) {
    const p=cue.params, fps=MW.S.tl.fps;
    const locked=MW.TrackState.isLocked(cue.track);
    const mode=({bg:'背景视频',insert:'画中画',play:'整屏视频'})[p.mode] || '视频';
    const input=(k,name,v,min,max,step='any')=>`<label class="field">${name}<input class="input" type="number" min="${min}" max="${max}" step="${step}" data-video-field="${k}" value="${esc(String(v))}"></label>`;
    return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">${mode}</span><span>${cue.frames} 帧</span></div>
      <div class="form-note" title="${esc(p.src)}">${esc(p.src.split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,''))}</div>
      ${locked?'<p>轨道已锁定，解锁后可编辑。</p>':''}
      <fieldset class="mw-video-fields" data-video-line="${cue.line}" ${locked?'disabled':''}>
        ${input('dur','时长（秒）',+(cue.frames/fps).toFixed(3),1/fps,36000)}
        ${input('in','入点（秒）',p.in||0,0,36000)}
        ${input('rate','速度（倍）',p.rate||1,.25,4,.05)}
        ${input('volume','音量（%）',p.volume??0,0,100,1)}
        ${input('track','轨道（0 自动）',cue.track,0,64,1)}
        <label class="field">播放方式<select class="select" data-video-field="loop"><option value="0">播放一次</option><option value="1" ${p.loop==='1'?'selected':''}>循环</option></select></label>
        ${p.mode==='insert'?input('scale','大小（倍）',p.scale,.05,4)+input('x','水平位置',p.x,0,1920,1)+input('y','垂直位置',p.y,0,1080,1):''}
        <button class="btn small" data-act="video-trim" title="先在视频片段内点一下，保留播放头之前的部分">裁到播放头</button>
      </fieldset>
      <details><summary>查看指令</summary><textarea class="textarea mono" data-raw-body="raw" ${locked?'readonly':''}>${esc(MW.CommandZh.show(raw))}</textarea></details></div>`;
  }
  function replayEditor(line,raw,p){
    const dice=p.type==='dice',labels=dice?['检定名称','面数','目标','出目']:['角色或说明','上限','起点','终点'];
    const rows=[];let rest=p.body.trim();
    while(rest){
      const match=rest.match(dice?/^\((.+?),(\d+),(\d+|NA),(\d+)\)/:/^\((.+?),(\d+),(\d+),(-?\d+)\)$/);
      if(!match)break;
      const [,name,max,begin,end]=match;
      rows.push([name,max,begin==='NA'?'':begin,end.startsWith('-')?String(+begin+Number(end)):end]);
      rest=rest.slice(match[0].length).trimStart();if(!rest.startsWith(',')||rest===',')break;
      rest=rest.slice(1).trimStart();
    }
    const locked=MW.TrackState.isLocked(MW.stmtOfLine(line)?.track||0);
    const source=`<details><summary>查看指令</summary><textarea class="textarea mono" data-raw-body="raw" ${locked?'readonly':''}>${esc(MW.CommandZh.show(raw))}</textarea></details>`;
    if(rest||!rows.length)return `<div class="insp-sec">请检查这行的${labels.join('、')}。${source.replace('<details>','<details open>')}</div>`;
    const rule={COC:'出目 ≤ 目标成功',DND:'出目 ≥ 目标成功',ruleless:'只显示出目'}[MW.Preferences.current.diceMode];
    return `<div class="insp-sec replay-editor" data-replay-line="${line}" data-original="${esc(raw)}">
      <div class="insp-sec-head"><span class="t">${dice?'骰子检定':'血量变化'}</span>${dice?'<button class="btn small ghost" data-roll="rules">设置规则</button>':''}</div>
      <div class="form-note">${locked?'轨道已锁定。':dice?rule+'。目标留空则不判定。':'终点比起点低为受伤，高为治疗。'}</div>
      ${rows.map((r,i)=>`<fieldset ${locked?'disabled':''}>${r.map((v,n)=>`<label>${labels[n]}<input class="input" data-value="${n}" value="${esc(v)}" ${n?`type="number" step="1" min="${n===1?1:0}"`:''} ${dice&&n===2?'placeholder="无"':'required'}></label>`).join('')}
      ${rows.length>1?`<button class="btn small ghost" data-roll="remove" aria-label="移除第 ${i+1} 项">移除</button>`:''}</fieldset>`).join('')}
      <p role="status"></p>
      ${dice&&!locked&&rows.length<4?'<button class="btn small" data-roll="add">＋ 增加检定</button>':''}
      ${rows.length>4?'<p class="form-note">只显示前四项，其余仍保留在剧本中。</p>':''}${source}</div>`;
  }
  function changeReplay(el,action){
    const root=el.closest('.replay-editor'),line=Number(root.dataset.replayLine),status=root.querySelector('[role=status]');
    if(action==='rules')return MW.Dialogs.openSettings('replay');
    if(line!==MW.S.selection.line||MW.getLine(line)!==root.dataset.original||MW.TrackState.isLocked(MW.stmtOfLine(line)?.track||0))return renderInspector();
    const type=MW.parseLine(root.dataset.original).type,dice=type==='dice',rows=[];
    const warn=msg=>{status.textContent=msg+'，尚未写入。';};
    for(const row of root.querySelectorAll('fieldset')){
      if(action==='remove'&&row.contains(el))continue;
      const fields=Array.from(row.querySelectorAll('input'));
      if(fields.some(f=>!f.checkValidity()))return warn('请按要求填入非负整数和名称');
      const [name,a,b,c]=fields.map(f=>f.value.trim());
      if(!name||name.includes(',')||name.includes('\n'))return warn('请填写名称，避免英文逗号');
      if(![a,b,c].every(s=>Number.isSafeInteger(+s)))return warn('数值超出范围');
      if(+b>+a||+c>+a)return warn(dice?'目标和出目不能超过面数':'起点和终点不能超过上限');
      if(!dice&&+b===+c)return warn('起点和终点不能相同');
      rows.push(`(${name},${+a},${b===''?'NA':+b},${+c})`);
    }
    if(action==='add'&&rows.length<4)rows.push('(新检定,20,10,12)');
    if(!rows.length)return;
    const next=`<${type}>:${rows.join(',')}`;
    root.dataset.original=next;status.textContent='';
    MW.replaceLine(line,next,dice?'调整检定':'调整血量');
  }
  function contentHTML(line, raw, p, seg, diag) {
    if(p.cmd==='compose')return `<div class="insp-sec"><b>${esc(p.body.split('|')[0])}</b><div class="form-note">演出模板 · ${Number(p.body.split('|')[1])||0} 帧。图层和动作随剧本保存。</div><button class="btn primary" data-act="compose">编辑图层和关键帧</button></div>`;
    const video=MW.S.tl?.cues.find(c=>c.kind==='video' && c.line===line);
    if(video && p.cmd==='video') return videoHTML(video,raw);
    if (p.type === 'dialog') {
      const first = p.speakers[0] || {};
      const info = MW.charInfo(first.name, first.subtype) || {};
      const variants = MW.variantsOf(first.name);
      const bubs = bubbles();
      const ov = MW.getOv(line);
      const autoDur = seg ? Math.round(seg.frames / (MW.S.tl.fps || 30) * 10) / 10 : 0;
      const diagBlock = [...diag.errors, ...diag.warnings].map((e) => `<div class="diag-row ${diag.errors.includes(e) ? '' : 'warn'}" style="margin-top:6px"><span class="diag-msg">${esc(e.message)}</span><span class="dcode">${esc(e.code)}</span></div>`).join('');
      return `<div class="quote-card" style="--sp:${info.color || 'var(--kind-dialog)'}"><div class="who">${esc(first.name)}${first.subtype && first.subtype !== 'default' ? ' · ' + esc(first.subtype) : ''}</div>
        <div class="insp-quote-sub">第 ${line} 行 · ${autoDur}s · ${seg ? MW.fmtTime(seg.start, MW.S.tl.fps) : ''}</div></div>
      <div class="insp-sec"><div class="insp-sec-head"><span class="t">台词</span><span class="tiny">${p.text.length} 字</span></div>
        <div class="text-tools" data-role="richtools" data-line="${line}">
          <button data-rich="b" title="加粗"><b>B</b></button><button data-rich="i" title="斜体"><i>I</i></button><button data-rich="u" title="下划线"><u>U</u></button><button data-rich="x" title="删除线"><s>S</s></button>
          <span class="divider vert"></span>
          <button data-rich="fg:#E8B45A" title="跳色"><span class="insp-rich-fg">A</span></button>
          <button data-rich="fs:44" title="加大字号">A+</button>
          <button data-rich="a" title="清除样式"><svg><use href="#i-eraser"/></svg></button>
          <span class="native">回声标记</span>
        </div>
        <textarea class="textarea" data-role="dlgtext" data-line="${line}" spellcheck="false">${esc(p.text)}</textarea>
        <div class="form-note">可直接用 [b] [i] [fg:#色] [fs:字号]；Enter 换行会写成 ^，与回声工坊一致。</div>
        ${diagBlock}
      </div>
      <div class="insp-sec"><div class="insp-sec-head"><span class="t">说话人</span></div>
        <div class="field-row">
          <div class="field"><select class="select" data-speaker="name">${MW.uniqueCharNames().map((n) => `<option ${n === first.name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
          <div class="field"><select class="select" data-speaker="sub">${variants.map((v) => `<option value="${esc(v)}" ${v === (first.subtype || 'default') ? 'selected' : ''}>${esc(v === 'default' ? '默认' : v)}</option>`).join('')}</select></div>
        </div>
        <div class="field-row" style="margin-top:8px">
          <button class="btn small ghost" data-act="add-portrait" style="height:26px"><svg><use href="#i-image"/></svg>立绘</button>
          <button class="btn small ghost" data-act="copy-line" style="height:26px"><svg><use href="#i-copy"/></svg>复制这句</button>
          <button class="btn small ghost" data-act="char-studio" style="height:26px"><svg><use href="#i-user"/></svg>表情管理</button>
        </div>
      </div>
      ${MW.CharStage && MW.CharStage.posSectionHTML ? MW.CharStage.posSectionHTML(line) : ''}
      <div class="insp-sec"><div class="insp-sec-head"><span class="t">气泡</span><button class="btn small" data-sw-dialog>对话框设计</button></div>
        <select class="select" data-bind="bubble" title="跟随角色面板（当前句是否继承角色默认气泡/语速）"><option value="">跟随角色表${bubs.length ? '' : '（无）'}</option>${bubs.map((b) => `<option value="${esc(b)}" ${ov.bubble === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>
        <div class="field-row" style="margin-top:8px">
          <div class="field"><label>时长</label><input class="input" type="number" min="1" data-bind="duration" value="${ov.duration || ''}" placeholder="${Math.round(autoDur * (MW.S.tl.fps || 30))}"></div>
          <div class="field"><label>语速（字/分）</label><input class="input" type="number" min="60" step="10" data-bind="textSpeed" value="${ov.textSpeed || ''}" placeholder="${Math.round(seg ? (seg.dialogue ? seg.dialogue.speed : 0) : 0) || '自动'}"></div>
        </div>
        <div class="field" style="margin-top:8px"><div class="lab"><span>不透明度</span><span class="v">${ov.alpha ?? 100}%</span></div>
          <input type="range" min="0" max="100" value="${ov.alpha ?? 100}" data-bind="alpha" data-live="1"></div>
      </div>`;
    }
    if (p.type === 'place') {
      if (p.what === 'background') {
        const list = bgs();
        const realBg = MW.isFilePath(p.target) || /\.(png|jpe?g|webp)$/i.test(p.target);
        return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">背景</span><span class="tiny">第 ${line} 行</span></div>
          <div class="field"><label>对象</label><select class="select" data-raw-target="bg">${list.map((n) => `<option ${n === p.target ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
          <div class="field" style="margin-top:8px"><label>切换方式</label><select class="select" data-raw-method>${methodOptions(p.method)}</select></div>
          <div class="preview-box" style="margin-top:10px"><div class="ph">预览</div>
            ${realBg ? `<img src="${esc(MW.assetURL(assetPath(p.target)))}" loading="lazy" alt="" style="width:100%;height:auto;display:block">` : `<canvas data-bg-thumb="${esc(assetPath(p.target))}" width="160" height="90" style="width:100%;height:auto;display:block"></canvas>`}
          </div>
          <button class="btn small ghost" data-act="media" style="margin-top:8px;width:100%">打开媒体定义</button>
        </div>`;
      }
      if (p.what === 'bubble') {
        return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">气泡</span></div>
          <div class="field"><label>对象</label><select class="select" data-raw-target="bubble">${bubbles().map((n) => `<option ${n === p.target ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
          <div class="field" style="margin-top:8px"><label>方式</label><select class="select" data-raw-method>${methodOptions(p.method)}</select></div>
          <div class="form-note">整图气泡的正文由画面上的位置决定；这段没有台词文本，适合放「地点」「章节」小条。</div>
        </div>`;
      }
      return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">立绘 / 物件</span></div>
        <div class="field"><label>对象</label><input class="input" value="${esc(p.target)}" data-raw-body="animation"></div>
        <div class="field" style="margin-top:8px"><label>入场方式</label><select class="select" data-raw-method>${methodOptions(p.method)}</select></div>
        <div class="form-note">回声工坊的 Animation 媒体用原图像素 × 缩放；可回到舞台直接拖动改位置。</div></div>`;
    }
    if (p.type === 'command' && (p.cmd === 'BGM' || p.cmd === 'bgm')) {
      const list = musics();
      return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">背景音乐</span></div>
        <div class="field"><select class="select" data-raw-body="music"><option value="stop" ${p.body === 'stop' ? 'selected' : ''}>停止</option>${list.map((n) => `<option ${n === p.body ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
        <button class="btn small ghost" data-act="preview" data-name="${esc(p.body)}" style="margin-top:8px;width:100%"><svg><use href="#i-play"/></svg>试听</button></div>`;
    }
    if (p.type === 'command' && p.cmd === 'wait') {
      return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">等待</span></div>
        <div class="field"><label>帧数</label><input class="input" type="number" min="1" value="${esc(p.body)}" data-raw-body="wait"></div>
        <div class="form-note">${(Number(p.body) / (MW.S.tl.fps || 30)).toFixed(2)} 秒</div></div>`;
    }
    if (p.type==='dice'||p.type==='hitpoint')return replayEditor(line,raw,p);
    if (p.type === 'fx') {
      const title = { fx: '特效', camera: '镜头', weather: '天气', prop: '道具', title: '标题' }[p.kind] || p.kind;
      return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">${title}</span><span class="tiny">摸工坊扩展</span></div>
        <div class="field"><label>参数</label><input class="input mono" value="${esc(MW.CommandZh.body(p.kind,p.body))}" data-raw-body="extension"></div>
        <div class="form-note">写法：<span class="mono">${esc(MW.CommandZh.body('camera','push=1.15,shake=4'))}</span> 或 <span class="mono">${esc(MW.CommandZh.body('weather','rain=heavy'))}</span>。导出兼容剧本时，这一行会转成注释。</div></div>`;
    }
    if (p.type === 'comment') {
      return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">注释</span></div>
        <div class="field"><input class="input" value="${esc(p.text)}" data-raw-body="comment"></div></div>`;
    }
    return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">编辑指令</span></div>
      <textarea class="textarea mono" data-raw-body="raw">${esc(MW.CommandZh.show(raw))}</textarea>
      <div class="form-note">可直接修改指令，中文和原文都能识别。</div></div>`;
  }

  function methodOptions(cur) {
    const list = (MW.S.catalog && MW.S.catalog.methodPresets) || [];
    const c = (cur || '').replace(/^</, '').replace(/>$/, '');
    return `<option value="">默认</option>` + list.map((m) => `<option value="${esc(m.token)}" ${c.startsWith(m.token.split('_')[0]) ? 'selected' : ''}>${esc(m.name)}${MW.CommandZh.enabled ? '' : ' · '+esc(m.token)}</option>`).join('');
  }

  function fxHTML(line, raw, p, seg) {
    const ov = MW.getOv(line) || {};
    const cam = ov.camera || {};
    const scene = seg ? seg.scene : { camera: {}, weather: {} };
    const fxs = ov.fx || [];
    const presets = (MW.S.catalog && MW.S.catalog.presets) || [];
    const fxRow = (f, i) => `<div class="fx-item"><span class="fx-ico"><svg><use href="#i-${fxIcon(f.kind)}"/></svg></span>
      <span class="fx-name">${esc(fxName(f.kind))}</span>
      <input type="range" min="0" max="${f.kind === 'shake' ? 24 : 1.6}" step="${f.kind === 'shake' ? 1 : 0.05}" value="${f.amount}" data-fx-index="${i}" data-fx-kind="${esc(f.kind)}">
      <span class="fx-amt">${Number(f.amount).toFixed(2)}</span>
      <button class="icon-btn" data-act="remove-fx" data-index="${i}"><svg><use href="#i-close"/></svg></button></div>`;
    return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">镜头</span><span class="tiny">作用于本句</span></div>
      <div class="ov-field"><div class="lab"><span>推近</span><span class="v">${(cam.push || scene.camera.push || 1).toFixed(2)}×</span></div>
        <input type="range" min="1" max="1.6" step="0.01" value="${cam.push || 1}" data-cam="push"></div>
      <div class="ov-field" style="margin-top:8px"><div class="lab"><span>震屏</span><span class="v">${cam.shake || 0}</span></div>
        <input type="range" min="0" max="18" step="1" value="${cam.shake || 0}" data-cam="shake"></div>
      <div class="field-row" style="margin-top:8px">
        <div class="field"><label>横向平移</label><input class="input" type="number" value="${cam.panX || 0}" data-cam="panX"></div>
        <div class="field"><label>纵向平移</label><input class="input" type="number" value="${cam.panY || 0}" data-cam="panY"></div>
      </div>
      <div class="field" style="margin-top:8px"><label>调色</label>
        <div class="pill-row">${['none', 'cold', 'warm', 'noir', 'sepia', 'bleach'].map((g) => `<button class="pill ${((cam.grade || 'none') === g) ? 'active' : ''}" data-act="grade" data-grade="${g}">${({ none: '原色', cold: '冷调', warm: '暖调', noir: '黑白', sepia: '泛黄', bleach: '褪色' })[g]}</button>`).join('')}</div>
      </div>
    </div>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">天气与粒子</span></div>
      <div class="field-row">
        ${[['rain', '雨'], ['snow', '雪'], ['fog', '雾'], ['dust', '浮尘']].map(([k, n]) => `<div class="field"><label>${n}</label><input class="input" type="number" min="0" max="1.6" step="0.1" value="${fxAmount(fxs, k)}" data-weather="${k}"></div>`).join('')}
      </div>
    </div>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">效果栈</span><span class="tiny">${fxs.length} 层</span></div>
      <div class="fx-stack">${fxs.map(fxRow).join('') || '<div class="dim insp-dim" style="padding:4px 0">还没有叠加效果</div>'}</div>
      <div class="fx-add-grid">
        ${[['shake', '震屏'], ['flash', '闪白'], ['vignette', '暗角'], ['glitch', '故障'], ['dim', '压暗'], ['grade', '调色']].map(([k, n]) => `<button class="fx-add" data-act="add-fx" data-kind="${k}"><svg><use href="#i-plus"/></svg>${n}</button>`).join('')}
      </div>
    </div>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">预设</span></div>
      <div class="pill-row">${presets.map((x) => `<button class="pill" data-act="preset" data-id="${x.id}">${esc(x.name)}</button>`).join('')}</div>
    </div>`;
  }

  function audioInspHTML(line, p, seg) {
    const list = musics(), sfx = audios();
    const ov = MW.getOv(line);
    const music = (seg && seg.scene.music) || '';
    return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">音乐</span></div>
      <div class="field"><select class="select" data-bind="music"><option value="">保持不变</option><option value="stop">停止</option>${list.map((n) => `<option value="${esc(n)}" ${ov.music === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="form-note">当前场景：${music ? esc(music) : '无 BGM'}</div>
      <div class="field" style="margin-top:8px"><div class="lab"><span>本句音量</span><span class="v">${Math.round((ov.volume ?? 1) * 100)}%</span></div>
        <input type="range" min="0" max="1" step="0.02" value="${ov.volume ?? 1}" data-bind="volume" data-live="1"></div>
    </div>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">音效</span><span class="tiny">${(seg && seg.scene.sfx ? seg.scene.sfx.length : 0)} 个</span></div>
      ${(seg && seg.scene.sfx || []).map((s) => `<div class="audio-item"><span class="waveform is-sfx"><i></i><i></i><i></i><i></i></span><span class="an mono">${esc(s)}</span>
        <button class="icon-btn" data-act="preview" data-name="${esc(s)}"><svg><use href="#i-play"/></svg></button></div>`).join('') || '<div class="dim insp-dim">本句没有音效</div>'}
      <div class="pill-row" style="margin-top:8px">${sfx.slice(0, 6).map((n) => `<button class="pill" data-act="add-sfx" data-name="${esc(n)}">+ ${esc(n)}</button>`).join('')}</div>
      <button class="btn" data-act="dub">打开配音台</button>
      <div class="form-note">预览播放真实语音需要打开右下角声音开关；首次播放会被浏览器要求先点一下。</div>
    </div>`;
  }

  function moreHTML(line, raw, p, seg) {
    const ov = MW.getOv(line);
    return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">时间</span></div>
      <div class="kv-table"><table>
        <tr><td>起始</td><td class="mono">${seg ? seg.start : '—'} 帧 · ${seg ? MW.fmtTime(seg.start, MW.S.tl.fps) : '—'}</td></tr>
        <tr><td>结束</td><td class="mono">${seg ? seg.end : '—'} 帧</td></tr>
        <tr><td>时长</td><td class="mono">${seg ? (seg.frames / MW.S.tl.fps).toFixed(2) + 's' : '—'}${ov.duration ? '（手动）' : '（自动）'}</td></tr>
        <tr><td>轨道偏移</td><td class="mono">${ov.offset || 0} 帧</td></tr>
      </table></div>
      <div class="field-row" style="margin-top:8px">
        <div class="field"><label>偏移（帧）</label><input class="input" type="number" value="${ov.offset || 0}" data-bind="offset"></div>
        <div class="field"><label>时长（帧）</label><input class="input" type="number" min="1" value="${ov.duration || ''}" placeholder="自动" data-bind="duration"></div>
      </div></div>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">备注</span></div>
      <textarea class="textarea" data-bind="note" placeholder="给自己留一句提示，不会出现在画面里">${esc(ov.note || '')}</textarea>
      <div class="toggle-row" style="margin-top:6px"><div><div class="t">在预览中隐藏</div><div class="d">保留这一行，但不参与画面</div></div><div class="toggle ${ov.hidden ? 'on' : ''}" data-act="hide"></div></div>
    </div>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">剧本行</span><button class="btn small ghost" data-act="open-code">源码</button></div>
      <textarea class="textarea mono insp-raw-text" data-raw-body="raw" style="min-height:64px">${esc(MW.CommandZh.show(raw))}</textarea>
      <div class="form-note">可直接修改剧本，改完会重新编译。</div>
    </div>`;
  }

  function fxAmount(fxs, kind) { const f = (fxs || []).find((x) => x.kind === kind); return f ? f.amount : 0; }
  function fxName(k) { return ({ rain: '雨', snow: '雪', fog: '雾', dust: '浮尘', shake: '震屏', flash: '闪白', vignette: '暗角', glitch: '故障', dim: '压暗', grade: '调色' })[k] || k; }
  function fxIcon(k) { return ({ rain: 'weather', snow: 'weather', fog: 'weather', dust: 'weather', shake: 'camera', flash: 'wand', vignette: 'film', glitch: 'wand', dim: 'film', grade: 'wand' })[k] || 'wand'; }

  /* ---------------- 检查器交互 ---------------- */
  function onInspClick(e) {
    const edit=e.target.closest('[data-roll]');if(edit)return changeReplay(edit,edit.dataset.roll);
    // 站位网格（语义化「距离 × 位置」，写在剧本注释里，跨模式同步）
    const posCell = e.target.closest('[data-pos-key]');
    if (posCell && MW.CharStage) {
      const ln = MW.S.selection.line;
      if (!ln) return MW.toast('先选中一句对白', 'warn');
      MW.CharStage.PosState.setBoth(ln, posCell.dataset.posDist, posCell.dataset.posKey);
      renderInspector();
      return;
    }
    const rich = e.target.closest('[data-rich]');
    if (rich) { wrapRich(rich.dataset.rich); return; }
    const grade = e.target.closest('[data-act="grade"]');
    if (grade) { applyGrade(grade.dataset.grade); return; }
    const el = e.target.closest('[data-act]');
    if (!el) {
      const card = e.target.closest('.cast-card');
      return;
    }
    const act = el.dataset.act;
    const line = MW.S.selection.line;
    if (act==='compose') return MW.Composer.edit(line);
    if (act==='video-trim') {
      const c=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===line);
      const frames=c && Math.round(MW.S.time-c.start);
      if (!c || frames<1 || frames>=c.frames) return MW.toast('先点视频片段中间，选好保留到哪里','warn');
      return MW.Timeline.trimLine(line,frames);
    }
    if (act === 'reset') { if (line) MW.resetOv(line); }
    else if (act === 'delete') { if (line) MW.deleteLine(line); }
    else if (act === 'duplicate' || act === 'copy-line') { if (line) MW.duplicateLine(line); }
    else if (act === 'hide') { if (line) MW.setOv(line, { hidden: !MW.getOv(line).hidden }, { label: '隐藏/显示' }); }
    else if (act === 'open-code') { MW.Editor.setMode('code'); }
    else if (act === 'media') MW.Dialogs.openMedia();
    else if (act === 'open-rgpj') MW.Dialogs.openRgpj();
    else if (act === 'episodes') MW.Dialogs.openEpisodes();
    else if (act === 'save') MW.saveProject();
    else if (act === 'export') MW.Dialogs.openExport();
    else if (act === 'toggle-subtitles') { MW.S.view.subtitles = !MW.S.view.subtitles; MW.emit('view'); renderInspector(); }
    else if (act === 'toggle-safe') { MW.S.view.safe = !MW.S.view.safe; MW.emit('view'); renderInspector(); }
    else if (act === 'toggle-autosave') { const off = localStorage.getItem('mw.autosave') === 'off'; MW.pref('autosave', off ? 'on' : 'off'); renderInspector(); }
    else if (act === 'add-portrait') {
      const p = MW.parseLine(MW.getLine(line)); const sp = p.speakers && p.speakers[0];
      if (sp) MW.Dialogs.portrait(sp.name, sp.subtype);
    }
    else if (act === 'char-studio') {
      const p = MW.parseLine(MW.getLine(line)); const sp = p.speakers && p.speakers[0];
      if (MW.CharStage) MW.CharStage.openCharStudio(sp && sp.name);
    }
    else if (act === 'add-sfx') { if (line) applySfx(el.dataset.name); }
    else if (act === 'dub') MW.Dubbing.open();
    else if (act === 'preview') previewAudio(el.dataset.name);
    else if (act === 'add-fx') { addFx(line, el.dataset.kind); }
    else if (act === 'remove-fx') { removeFx(line, Number(el.dataset.index)); }
    else if (act === 'preset') { applyPreset(line, el.dataset.id); }
    else if (act === 'goto') MW.selectLine(Number(el.dataset.line), { seek: true });
  }

  function onInspChange(e) {
    if(e.target.matches('.replay-editor input[data-value]'))return changeReplay(e.target,'change');
    const el = e.target;
    const line = MW.S.selection.line;
    if (!line) {
      if (el.dataset.bind) updateMeta(el);
      return;
    }
    if (el.dataset.videoField) {
      const field=el.dataset.videoField;
      const n=Number(el.closest('[data-video-line]').dataset.videoLine);
      if (n!==line || !el.value || !el.checkValidity()) { el.reportValidity(); renderInspector(); return; }
      const c=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===n);
      if (!c || MW.TrackState.isLocked(c.track)) return;
      if(field==='dur') return MW.Timeline.trimLine(n,Math.round(+el.value*MW.S.tl.fps));
      if(field==='track') return MW.Timeline.setLineTrack(n,Number(el.value));
      const parts=MW.getLine(n).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
      const next=parts.filter((x,i)=>!i || !x.trim().startsWith(field+'=')).concat(field+'='+String(+el.value));
      return MW.replaceLine(n,next.join(','),'调整视频');
    }
    if (el.dataset.bind) {
      const k = el.dataset.bind;
      if (k === 'meta.name' || k === 'meta.look' || k.startsWith('config.')) { updateMeta(el); return; }
      const v = el.type === 'number' ? Number(el.value) : el.type === 'checkbox' ? el.checked : el.value;
      const patch = {};
      if (k === 'duration' || k === 'offset' || k === 'alpha' || k === 'textSpeed' || k === 'volume') {
        if (el.value === '' && k === 'duration') patch.duration = null;
        else patch[k] = v;
      } else patch[k] = v === '' ? null : v;
      MW.setOv(line, patch, { label: '修改参数' });
      return;
    }
    if (el.dataset.speaker) {
      const p = MW.parseLine(MW.getLine(line));
      const sp = p.speakers && p.speakers[0];
      if (!sp) return;
      if (el.dataset.speaker === 'name') MW.fixChar(line, el.value);
      else MW.fixSubtype(line, sp.name, el.value);
      return;
    }
    if (el.dataset.rawTarget || el.hasAttribute('data-raw-method') || el.dataset.rawBody) {
      updateRaw(line, el);
      return;
    }
    if (el.dataset.cam) {
      const ov = MW.getOv(line);
      const cam = { ...(ov.camera || {}) };
      cam[el.dataset.cam] = el.value === '' ? 0 : Number(el.value);
      MW.setOv(line, { camera: cam }, { label: '调镜头' });
      return;
    }
    if (el.dataset.weather) {
      const k = el.dataset.weather;
      const amount = Number(el.value);
      upsertFx(line, k, amount);
      return;
    }
    if (el.dataset.fxIndex != null) {
      const fxs = [...(MW.getOv(line).fx || [])];
      const idx = Number(el.dataset.fxIndex);
      if (fxs[idx]) { fxs[idx].amount = Number(el.value); MW.setOv(line, { fx: fxs }, { label: '调效果强度' }); }
    }
  }

  function onInspInput(e) {
    const el = e.target;
    const line = MW.S.selection.line;
    if (el.dataset.live && line) {
      if (el.dataset.bind === 'alpha') {
        const ov = MW.getOv(line); ov.alpha = Number(el.value);
        MW.S.ui.dirty = true; MW.scheduleCompile(120);
      } else if (el.dataset.bind === 'volume') {
        const ov = MW.getOv(line); ov.volume = Number(el.value);
        MW.S.ui.dirty = true; MW.scheduleCompile(120);
      }
    }
    if (el.dataset.cam && line) {
      const ov = MW.getOv(line);
      ov.camera = ov.camera || {};
      ov.camera[el.dataset.cam] = Number(el.value);
      MW.S.ui.dirty = true; MW.scheduleCompile(100);
      const lab = el.previousElementSibling && el.previousElementSibling.querySelector('.v');
      if (lab) lab.textContent = el.dataset.cam === 'push' ? Number(el.value).toFixed(2) + '×' : el.value;
    }
    if (el.dataset.weather && line) {
      upsertFx(line, el.dataset.weather, Number(el.value));
    }
    if (el.dataset.fxIndex != null && line) {
      const fxs = [...(MW.getOv(line).fx || [])];
      const idx = Number(el.dataset.fxIndex);
      if (fxs[idx]) { fxs[idx].amount = Number(el.value); MW.S.ui.dirty = true; MW.scheduleCompile(100); }
    }
  }

  function onInspFocusIn(e) {
    const ta = e.target.closest('[data-role="dlgtext"]');
    if (ta) { textBaseline = { line: Number(ta.dataset.line), rgl: MW.S.doc.rgl }; return; }
  }
  function onInspFocusOut(e) {
    const ta = e.target.closest('[data-role="dlgtext"]');
    if (ta && textBaseline && textBaseline.line === Number(ta.dataset.line)) {
      const changed = MW.S.doc.rgl !== textBaseline.rgl;
      if (changed) {
        MW.S.undo.push({ doc: Object.assign(MW.historyDoc(), { rgl: textBaseline.rgl }), time: MW.S.time, sel: MW.S.selection.line, label: '改台词', at: Date.now() });
        MW.S.redo.length = 0;
        MW.emit('history');
        MW.compileNow();
        markDone('line');
      }
      textBaseline = null;
    }
  }

  // 台词 textarea 的实时输入（事件委托在主面板监听）
  document.addEventListener('input', (e) => {
    const ta = e.target.closest('[data-role="dlgtext"]');
    if (!ta) return;
    const line = Number(ta.dataset.line);
    const raw = MW.getLine(line);
    const parts = MW.dialogParts(raw);
    if (!parts) return;
    const next = parts.prefix + ta.value.replace(/\r?\n/g,'^') + parts.suffix;
    const arr = MW.S.doc.rgl.split('\n');
    arr[line - 1] = next;
    MW.S.doc.rgl = arr.join('\n');
    MW.S.ui.dirty = true;
    MW.scheduleCompile(240);
  });
  document.addEventListener('keydown', (e) => {
    const ta = e.target.closest && e.target.closest('[data-role="dlgtext"]');
    if (!ta) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      ta.blur();
    }
  });

  function wrapRich(tag) {
    const ta = $('[data-role="dlgtext"]');
    if (!ta) return;
    const s = ta.selectionStart, en = ta.selectionEnd;
    const val = ta.value;
    const sel = val.slice(s, en) || '文字';
    let ins;
    if (tag === 'a') {
      if (s === en) ins = '[a]';
      else ins = '[a]' + sel + '[/a]';
    } else if (tag.startsWith('fg:') || tag.startsWith('fs:')) {
      ins = '[' + tag + ']' + sel + '[/' + tag.split(':')[0] + ']';
    } else {
      ins = '[' + tag + ']' + sel + '[/' + tag + ']';
    }
    ta.value = val.slice(0, s) + ins + val.slice(en);
    ta.focus();
    ta.setSelectionRange(s + ins.length, s + ins.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function updateMeta(el) {
    const k = el.dataset.bind;
    const v = el.type === 'number' ? Number(el.value) : el.value;
    if (!k) return;
    if (k === 'meta.name') { MW.mark('改工程名'); MW.S.doc.meta.name = v; MW.emit('meta'); MW.S.ui.dirty = true; }
    else if (k === 'meta.look') { MW.mark('换风格包'); MW.S.doc.meta.look = v; MW.S.ui.dirty = true; MW.compileNow(); }
    else if (k === 'config.width') { MW.S.doc.config.width = Number(v) || 1920; MW.scheduleCompile(120); }
    else if (k === 'config.height') { MW.S.doc.config.height = Number(v) || 1080; MW.scheduleCompile(120); }
    else if (k === 'config.frameRate') { MW.S.doc.config.frameRate = Number(v) || 30; MW.compileNow(); }
    const pn = $('#projectName'); if (pn) pn.textContent = MW.S.doc.meta.name;
    MW.S.ui.dirty = true;
  }

  function updateRaw(line, el) {
    const raw = MW.getLine(line);
    let next = raw;
    if (el.dataset.rawTarget) {
      const target = el.dataset.rawTarget === 'bg' ? 'background' : 'bubble';
      const m = raw.match(new RegExp(`^<${target}>(<[^>]+>)?:[\\s\\S]*$`));
      const method = m && m[1] ? m[1] : '';
      next = `<${target}>${method}:${el.value}`;
    } else if (el.hasAttribute('data-raw-method')) {
      const token = el.value;
      next = raw.replace(/^(<(?:background|animation|bubble)>)(<[^>]+>)?:/, (m0, tag) => `${tag}${token ? '<' + token + '>' : ''}:`);
      if (!/^<(background|animation|bubble)>/.test(raw)) {
        const dm = raw.match(/^(\[[^\]]+\])(<[^>]+>)?:/);
        if (dm) next = dm[1] + (token ? '<' + token + '>' : '') + ':' + raw.slice(dm[0].length);
      }
    } else if (el.dataset.rawBody) {
      const kind = el.dataset.rawBody;
      if (kind === 'comment') next = '#' + el.value;
      else if (kind === 'wait') next = `<wait>:${el.value}`;
      else if (kind === 'music') {
        if (/^<BGM>:/i.test(raw)) next = `<BGM>:${el.value}`;
        else next = `<BGM>:${el.value}`;
      } else if (kind === 'extension') {
        const m = raw.match(/^<(\w+)>:/);
        next = m ? MW.CommandZh.read(`<${m[1]}>:${el.value}`) : raw;
      } else if (kind === 'animation') {
        const m = raw.match(/^<animation>(<[^>]+>)?:/);
        next = `<animation>${m && m[1] ? m[1] : ''}:${el.value}`;
      } else next = MW.CommandZh.read(el.value);
    }
    if (next !== raw) MW.replaceLine(line, next, '改原文');
  }

  function addFx(line, kind) {
    const fxs = [...(MW.getOv(line).fx || [])];
    fxs.push({ kind, amount: kind === 'shake' ? 8 : kind === 'flash' ? 0.6 : 0.4 });
    MW.setOv(line, { fx: fxs }, { label: '加效果' });
    markDone('fx');
  }
  function removeFx(line, idx) {
    const fxs = [...(MW.getOv(line).fx || [])];
    fxs.splice(idx, 1);
    MW.setOv(line, { fx: fxs }, { label: '删效果' });
  }
  function upsertFx(line, kind, amount) {
    const fxs = [...(MW.getOv(line).fx || [])];
    const f = fxs.find((x) => x.kind === kind);
    if (f) f.amount = amount; else fxs.push({ kind, amount });
    MW.S.doc.overrides.lines[String(line)] = { ...(MW.getOv(line)), fx: fxs };
    MW.S.ui.dirty = true;
    if (amount > 0) markDone('fx');
    MW.scheduleCompile(140);
  }
  function applyGrade(grade) {
    const line = MW.S.selection.line;
    if (!line) return;
    const ov = MW.getOv(line);
    const cam = { ...(ov.camera || {}), grade };
    MW.setOv(line, { camera: cam }, { label: '调色' });
    markDone('fx');
  }
  function applyPreset(line, id) {
    const preset = ((MW.S.catalog && MW.S.catalog.presets) || []).find((p) => p.id === id);
    if (!preset) return;
    const fxs = [...(MW.getOv(line).fx || [])];
    (preset.fx || []).forEach(([kind, amount, color]) => {
      const f = fxs.find((x) => x.kind === kind);
      if (f) { f.amount = amount; if (color) f.color = color; }
      else fxs.push({ kind, amount, color: color || undefined });
    });
    const cam = { ...(MW.getOv(line).camera || {}), ...(preset.camera || {}) };
    MW.setOv(line, { fx: fxs, camera: cam }, { label: '应用预设' });
    markDone('fx');
    MW.toast(`已应用「${preset.name}」`);
  }

  MW.Panels = { init, renderLibrary, renderInspector };
})();