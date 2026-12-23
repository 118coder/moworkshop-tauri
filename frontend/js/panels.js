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
    $('#libRoot').onclick=()=>{
      const tree=$('#libTabs');tree.hidden=!tree.hidden;
      $('#libRoot').setAttribute('aria-expanded',String(!tree.hidden));renderLibrary();
    };
    $$('#libTabs .lib-tab').forEach((b) => b.addEventListener('click', () => {
      const content=$('#libBody');
      content.hidden=MW.S.ui.libTab===b.dataset.tab && !content.hidden;
      if(MW.S.ui.libTab!==b.dataset.tab)content.scrollTop=0;
      MW.S.ui.libTab = b.dataset.tab;
      renderLibrary();
    }));
    $('#libBody').addEventListener('click', onLibClick);
    $('#libBody').addEventListener('dblclick', onLibDblClick);
    $('#libBody').addEventListener('contextmenu', onLibContext);
    $('#libBody').addEventListener('dragstart', onLibDragStart);
    $('#libBody').addEventListener('dragend', onLibDragEnd);
    $('#libFoot').addEventListener('click', onLibFoot);
    // 从资源管理器把文件拖进素材库：落在哪个文件夹就按那个文件夹的规矩收（音频文件夹不收图片…）
    const lib = $('#library');
    lib.addEventListener('dragenter', onLibFileDrag);
    lib.addEventListener('dragover', onLibFileDrag);
    lib.addEventListener('dragleave', onLibFileLeave);
    lib.addEventListener('drop', onLibFileDrop);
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

    ['compiled', 'doc', 'mode', 'selection', 'overrides'].forEach((ev) => MW.on(ev, change => {
      if(change?.willCompile)return;
      if((change?.kind!=='text'&&change?.kind!=='appearance')||MW.S.ui.libTab==='layers')renderLibrary();
      if(change?.kind==='text'&&change.segments[0]?.line===MW.S.selection.line&&MW.S.mode==='pro'){
        $('#inspTitle').textContent=change.segments[0].label;
      }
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

  /* 素材库分组折叠：状态存 localStorage；头部用按钮以便键盘操作。 */
  const LIB_COLLAPSE_KEY = 'mw.libCollapsed';
  function libCollapsedMap() {
    try { const v = JSON.parse(localStorage.getItem(LIB_COLLAPSE_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
  }
  function libSection(id, title, count, body, tools = '') {
    const collapsed = !!libCollapsedMap()[id];
    const n = count == null || count === '' ? '' : `<span class="n">${esc(String(count))}</span>`;
    return `<section class="lib-section${collapsed ? ' is-collapsed' : ''}" data-lib-sec="${esc(id)}">
      <div class="lib-section-head">
        <button type="button" class="lib-sec-toggle" data-lib-toggle="${esc(id)}" aria-expanded="${!collapsed}"><span class="t">${esc(title)}</span></button>
        ${tools}<span class="sp"></span>${n}
      </div>
      <div class="lib-section-body"${collapsed ? ' hidden' : ''}>${body}</div></section>`;
  }
  function toggleLibSection(id) {
    if (!id) return;
    const map = libCollapsedMap();
    const collapsed = !map[id];
    if (collapsed) map[id] = 1; else delete map[id];
    try { localStorage.setItem(LIB_COLLAPSE_KEY, JSON.stringify(map)); } catch (e) {}
    const sec = $('#libBody [data-lib-sec="' + String(id).replace(/"/g, '\\"') + '"]');
    if (!sec) return;
    sec.classList.toggle('is-collapsed', collapsed);
    const btn = $('[data-lib-toggle]', sec), body = $('.lib-section-body', sec);
    if (btn) btn.setAttribute('aria-expanded', String(!collapsed));
    if (body) body.hidden = collapsed;
  }

  function renderLibrary() {
    if(MW.S.mode!=='pro')return;
    const tab = MW.S.ui.libTab;
    $('#libEffects').hidden=tab!=='style'||$('#libBody').hidden||$('#libTabs').hidden;
    const body = $('#libBody');
    const y=body.scrollTop;
    $$('#libTabs .lib-tab').forEach(b=>{
      const current=b.dataset.tab===tab;
      b.classList.toggle('active',current && !body.hidden);
      b.setAttribute('aria-expanded',String(current && !body.hidden));
      b.setAttribute('aria-controls','libBody');
      if(current && b.nextElementSibling!==body)b.after(body);
    });
    if (!body || !MW.S.summary) return;
    let html = '';
    if (tab === 'cast') html += castHTML();
    else if (tab === 'scene') html += sceneHTML();
    else if (tab === 'audio') html += audioHTML();
    else if (tab === 'video') html = MW.VideoLibrary.html;
    else if (tab === 'style') html += styleHTML();
    else if (tab === 'layers') html += layersHTML();
    if(body._lastLibrary!==html){body.innerHTML=html;body._lastLibrary=html;if(tab==='video')MW.VideoLibrary.mount(body);}
    MW.hydrateWildcardImgs?.(body);
    body.scrollTop=y;
    // 场景缩略图
    redrawLibCanvases(body);
    const foot = $('#libFoot');
    if (foot) {
      const src = MW.S.source;
      foot.innerHTML = `<span class="tiny ellipsis" style="flex:1">${src ? '回声工坊工程 · ' + esc(src.episode) : '内置示例工程'}</span>
        <button class="btn small ghost" data-act="open-rgpj">${src ? '换一集' : '打开工程'}</button>`;
    }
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

  /** 素材箱选中态：点击/选中只做选择，不直接替换图片或时间轴内容。 */
  function libPick() { return (MW.S.ui && MW.S.ui.libPick) || null; }
  function selectLibAsset(pick) {
    MW.S.ui.libPick = pick || null;
    lastChar = pick && pick.kind === 'cast' ? pick.name : lastChar;
    renderLibrary();
    MW.emit('lib-pick', pick || null);
  }
  MW.libPick = libPick;
  MW.selectLibAsset = selectLibAsset;

  /* 角色卡立绘类型：Spine立绘 / 简易精灵立绘 / 普通立绘；无绑定立绘返回空串 */
  function castArtKind(info) {
    if (!info) return '';
    const anim = String(info.animation || '').trim();
    const mbt = (MW.S.summary && MW.S.summary.mediaByType) || {};
    const assets = (MW.S.summary && MW.S.summary.mediaAssets) || {};
    const path = (anim && anim !== 'NA' ? assets[anim] : '') || info.portraitKey || info.portraitPath || '';
    if (anim && anim !== 'NA') {
      if ((mbt.Sprite || []).includes(anim)) return '简易精灵立绘';
      if ((mbt.GroupedAnimation || []).includes(anim)) return '组合立绘';
      if ((mbt.BuiltInAnimation || []).includes(anim)) return '内置动画';
      if ((mbt.Animation || []).includes(anim)) return MW.Spine?.is?.(path) ? 'Spine立绘' : '普通立绘';
    }
    if (path && MW.Spine?.is?.(path)) return 'Spine立绘';
    return path ? '普通立绘' : '';
  }

  function castHTML() {
    const names = MW.uniqueCharNames();
    if (!names.length) return MW.UIState ? MW.UIState.emptyHTML({ className: 'empty', icon: 'user', title: '还没有角色', text: '打开回声工坊工程，或在角色表里加人' }) : `<div class="empty"><strong>还没有角色</strong>打开回声工坊工程，或在角色表里加人</div>`;
    const pick = libPick();
    const cards = names.map((name) => {
      const info = MW.charInfo(name);
      const variants = MW.variantsOf(name);
      const done = !!info?.portraitPath;
      const picked = pick?.kind === 'cast' && pick.name === name;
      const animName = info && info.animation && info.animation !== 'NA' ? info.animation : '';
      const kind = castArtKind(info);
      const metaLabel = kind || animName || '旁白 / 无立绘';
      const metaTitle = kind ? '立绘类型：' + kind + (animName ? ' · 绑定素材：' + animName : '') : (animName || '旁白 / 无立绘');
      const avatar = info?.portraitKey
        ? MW.imgAttrs(info.portraitKey, '', 'loading="lazy" decoding="async" onerror="this.style.display=\'none\'"')
        : info?.portraitPath
          ? `<img src="${esc(info.portraitPath)}" loading="lazy" decoding="async" alt="" onerror="this.style.display='none'">`
          : `<span class="ph">${esc(name.slice(0, 1))}</span>`;
      return `<div class="cast-card ${picked ? 'selected' : ''}" draggable="true" data-char="${esc(name)}" title="${esc(name)}">
        <div class="cast-face">${avatar}</div>
        <div class="cast-info">
          <div class="cast-name"><span class="color-dot" style="background:${info ? info.color : 'var(--fg-3)'}"></span><span class="cast-name-text" title="${esc(name)}">${esc(name)}</span>
            ${done || !animName ? '' : '<span class="var-dot">未绑定图片</span>'}</div>
          <div class="cast-meta ${kind ? 'cast-kind' : ''}" data-cast-kind="${esc(kind)}" title="${esc(metaTitle)}">${esc(metaLabel)}</div>
          <div class="cast-vars">${variants.slice(0, 4).map((v) => `<span class="var-dot" data-act="variant" data-char="${esc(name)}" data-sub="${esc(v)}" title="${esc(v === 'default' ? '默认' : v)}">${esc(v === 'default' ? '默认' : v)}</span>`).join('')}${variants.length > 4 ? `<span class="var-dot" title="还有 ${variants.length - 4} 个差分">+${variants.length - 4}</span>` : ''}</div>
        </div>
        <div class="add-speaker">
          <button class="icon-btn" data-act="speaker" data-char="${esc(name)}" title="设为说话人"><svg><use href="#i-plus"/></svg></button>
        </div>
      </div>`;
    }).join('');
    return libSection('cast-char', '角色 · Cast', names.length, `<div class="cast-list">${cards}</div>`)
      + libSection('cast-quick', '快速插入', 2, `<div class="prop-grid">
        <div class="prop-card" data-act="insert-dialog"><svg><use href="#i-bubble"/></svg>一句台词</div>
        <div class="prop-card" data-act="insert-narr"><svg><use href="#i-text"/></svg>旁白</div>
      </div>`);
  }

  function sceneHTML() {
    const list = bgs();
    const pick = libPick();
    const cards = list.map((name) => {
      const path = assetPath(name);
      const real = !MW.isBuiltinMedia?.(path) && (MW.isFilePath(path) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(path));
      const media = real
        ? MW.imgAttrs(path, '', 'loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover"')
        : `<canvas data-bg-thumb="${esc(path)}" width="160" height="90"></canvas>`;
      const picked = pick?.kind === 'bg' && pick.name === name;
      return `<div class="asset-card ${picked ? 'selected' : ''}" draggable="true" data-act="bg" data-name="${esc(name)}" title="${esc(name)}">
        <div class="asset-thumb">${media}</div>
        <div class="meta"><span class="n">${esc(name)}</span><span class="k">${esc(path.split('.').pop().toUpperCase().slice(0, 4))}</span></div>
      </div>`;
    }).join('');
    return libSection('scene-bg', '背景 · Scene', list.length, `<div class="asset-grid">${cards}</div>
      <div class="hint lib-hint">点选背景素材（不会直接改画面）；在时间轴片段右键选「从素材箱中替换」，或双击快速插入/替换当前行。</div>`)
      + libSection('scene-quick', '镜头与天气', 5, `<div class="prop-grid">
        <div class="prop-card" data-act="insert-weather"><svg><use href="#i-weather"/></svg>雨 / 雪</div>
        <div class="prop-card" data-act="insert-camera"><svg><use href="#i-camera"/></svg>镜头推近</div>
        <div class="prop-card" data-act="insert-fx"><svg><use href="#i-wand"/></svg>叠一个效果</div>
        <div class="prop-card" data-act="insert-hp"><svg><use href="#i-heart"/></svg>血量变化</div>
        <div class="prop-card" data-act="insert-dice"><svg><use href="#i-dice"/></svg>骰子检定</div>
      </div>`);
  }

  function audioHTML() {
    const bgm = musics(), sfx = audios(), pick = libPick();
    const bgmBody = `<div class="audio-grid">${bgm.map((n) => `<div class="audio-item ${pick?.kind==='bgm'&&pick.name===n?'selected':''}" draggable="true" data-act="bgm" data-name="${esc(n)}">
        <span class="waveform"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
        <span class="an">${esc(n)}</span>
        <button class="icon-btn play" data-act="preview" data-name="${esc(n)}"><svg><use href="#i-play"/></svg></button>
      </div>`).join('') || (MW.UIState ? MW.UIState.emptyHTML({ className: 'empty', icon: 'music', title: '没有 BGM', hint: '在工程里添加 BGM 后会自动出现。' }) : '<div class="empty">没有 BGM</div>')}</div>`;
    const sfxBody = `<div class="audio-grid">${sfx.map((n) => `<div class="audio-item ${pick?.kind==='sfx'&&pick.name===n?'selected':''}" draggable="true" data-act="sfx" data-name="${esc(n)}">
        <span class="waveform is-sfx"><i></i><i></i><i></i><i></i><i></i></span>
        <span class="an">${esc(n)}</span>
        <button class="icon-btn play" data-act="preview" data-name="${esc(n)}"><svg><use href="#i-play"/></svg></button>
      </div>`).join('') || (MW.UIState ? MW.UIState.emptyHTML({ className: 'empty', icon: 'audio-lines', title: '没有音效', hint: '在工程里添加音效后会自动出现。' }) : '<div class="empty">没有音效</div>')}</div>`;
    return `<button class="btn" data-act="magic"><svg><use href="#i-sliders-horizontal"/></svg>音效魔术与节奏音</button>`
      + libSection('audio-root', '音频素材', bgm.length + sfx.length,
        libSection('audio-bgm', '背景音乐 · BGM', bgm.length, bgmBody) + libSection('audio-sfx', '音效 · SFX', sfx.length, sfxBody))
      + `<div class="hint lib-hint">点选音频素材不会直接改剧本；在时间轴片段右键选「从素材箱中替换」，或双击插入当前句。</div>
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
    return libSection('style-look', '风格包 · Look', looks.length, `<div class="style-grid">${cards}</div>
      <div class="hint lib-hint">风格只改画面气质，不改剧本。真实工程使用自带对话框图时，气泡样式以原图为准。</div>`)
      + libSection('style-bubble', '气泡样式', bubs.length, `<div class="pill-row">${bubs.map((b) => `<button class="pill ${libPick()?.kind==='bubble'&&libPick().name===b?'active':''}" draggable="true" data-act="bubble" data-name="${esc(b)}">${esc(b)}</button>`).join('')}</div>`,
        `<button class="btn small" data-sw-dialog>对话框设计</button>`);
  }

  function layersHTML() {
    const seg = MW.segAt(MW.S.time);
    if (!seg) return MW.UIState ? MW.UIState.emptyHTML({ className: 'empty', icon: 'bubble', title: '画面为空', text: '先写一句台词。' }) : `<div class="empty"><strong>画面为空</strong>先写一句台词</div>`;
    const sc = seg.scene;
    const rows = [];
    const spriteSlot = (s) => String(s && s.layer || '').trim()
      || MW.EchoOrder?.spriteLayer?.(s)
      || (s && s.persistent ? 'AmS' + ((Number(s.slot) || 0) + 1) : 'Am' + ((Number(s.slot) || 0) + 1));
    const bubbleSlot = (b) => String(b && b.layer || '').trim()
      || MW.EchoOrder?.bubbleLayer?.(b)
      || (b && b.persistent ? 'BbS' + ((Number(b.slot) || 0) + 1) : 'Bb');
    const add = (icon, name, meta, line, extra = '', slot = '') => rows.push(`<div class="audio-item" data-act="goto" data-line="${line || seg.line}">
      <svg style="width:13px;height:13px;color:${extra || 'var(--fg-3)'}"><use href="#i-${icon}"/></svg>
      <span class="an">${esc(name)}</span>${slot ? `<span class="var-dot layer-slot" data-layer-slot="${esc(slot)}" style="font-family:var(--font-mono);flex:none" title="图层槽位 ${esc(slot)}">${esc(slot)}</span>` : ''}<span class="dur">${esc(meta || '')}</span></div>`);
    if (sc.background) add('image', sc.background.name, '背景', seg.line, 'var(--kind-bg)');
    (sc.sprites || []).forEach((s) => add('user', s.name, s.fit === 'natural' ? '原图 ' + Math.round(s.scale * 100) + '%' : '高度 ' + Math.round(s.scale * 100) + '%', seg.line, s.color, spriteSlot(s)));
    (sc.bubbles || []).forEach((b) => add('bubble', b.header || b.media, '气泡', seg.line, 'var(--kind-dialog)', bubbleSlot(b)));
    (sc.props || []).forEach((p) => add('wand', p.name, '道具', seg.line, 'var(--kind-fx)'));
    if (sc.music) add('music', sc.music, 'BGM', seg.line, 'var(--kind-music)');
    if (sc.camera.push > 1.001) add('camera', '镜头 ' + sc.camera.push.toFixed(2) + '×', '', seg.line, 'var(--kind-perf)');
    if ((sc.weather.rain || 0) > 0) add('weather', '雨 ' + sc.weather.rain.toFixed(1), '', seg.line, 'var(--kind-fx)');
    if ((sc.weather.snow || 0) > 0) add('weather', '雪 ' + sc.weather.snow.toFixed(1), '', seg.line, 'var(--fg-2)');
    return libSection('layers-now', '当前画面 · Layers', rows.length, `<div class="audio-list">${rows.join('')}</div>
      <div class="hint lib-hint">图层来自当前帧的场景状态（${esc(seg.label)}）。点任意一项可跳到对应剧本行。</div>`);
  }

  /* ---------------- 库交互 ---------------- */
  function castPick(name, subtype) {
    const info = MW.charInfo(name, subtype);
    const anim = info && info.animation && info.animation !== 'NA' ? info.animation : '';
    return { kind: 'cast', name, subtype: subtype || 'default', animation: anim };
  }

  /* ---------------- 素材箱拖拽源（仅写入 pick，不触发选中重绘、不改剧本） ---------------- */
  const ASSET_DRAG_MIME = 'application/x-mw-asset';
  const DRAG_SOURCE_SEL = '.asset-card[data-act="bg"], .cast-card[data-char], .audio-item[data-act="bgm"], .audio-item[data-act="sfx"], .pill[data-act="bubble"]';
  let dragSourceEl = null;
  let dragPickRef = null;

  function dragLabel(pick) {
    if (MW.LibraryDrop && typeof MW.LibraryDrop.assetLabel === 'function') {
      const label = MW.LibraryDrop.assetLabel(pick);
      if (label) return label;
    }
    const names = { bg: '背景', cast: '角色', bgm: 'BGM', sfx: '音效', bubble: '气泡' };
    return `${names[pick.kind] || '素材'}：${pick.name || pick.path || ''}`;
  }

  function writeAssetDrag(e, pick) {
    const dt = e && e.dataTransfer;
    if (!dt || !pick) return false;
    try { dt.setData(ASSET_DRAG_MIME, JSON.stringify(pick)); } catch (_) {}
    try { dt.setData('text/plain', dragLabel(pick)); } catch (_) {}
    try { dt.effectAllowed = 'copy'; } catch (_) {}
    if (MW.S.ui) MW.S.ui.dragAsset = pick;
    return true;
  }

  function libDragSource(target) {
    return target && target.closest ? target.closest(DRAG_SOURCE_SEL) : null;
  }

  function libDragPick(el) {
    if (!el) return null;
    if (el.matches('.asset-card[data-act="bg"]')) return { kind: 'bg', name: el.dataset.name };
    if (el.matches('.cast-card[data-char]')) return castPick(el.dataset.char);
    if (el.matches('.audio-item[data-act="bgm"]')) return { kind: 'bgm', name: el.dataset.name };
    if (el.matches('.audio-item[data-act="sfx"]')) return { kind: 'sfx', name: el.dataset.name };
    if (el.matches('.pill[data-act="bubble"]')) return { kind: 'bubble', name: el.dataset.name };
    return null;
  }

  function onLibDragStart(e) {
    const src = libDragSource(e.target);
    if (!src) return;
    const pick = libDragPick(src);
    if (!pick || !writeAssetDrag(e, pick)) return;
    dragSourceEl = src;
    dragPickRef = pick;
    src.classList.add('is-dragging');
  }

  function onLibDragEnd(e) {
    const src = dragSourceEl || libDragSource(e.target);
    if (src) src.classList.remove('is-dragging');
    const pick = dragPickRef;
    dragSourceEl = null;
    dragPickRef = null;
    if (!pick) return;
    // drop 先于 dragend；延迟清空，避免同步 drop 处理器读不到回退值，也不误清下一次拖拽。
    setTimeout(() => {
      if (MW.S.ui && MW.S.ui.dragAsset === pick) MW.S.ui.dragAsset = null;
    }, 80);
  }

  function onLibClick(e) {
    const toggle = e.target.closest('[data-lib-toggle]');
    if (toggle) { toggleLibSection(toggle.dataset.libToggle); return; }
    const el = e.target.closest('[data-act]');
    if (!el) {
      const card = e.target.closest('[data-char]');
      if (card) selectLibAsset(castPick(card.dataset.char));
      return;
    }
    const act = el.dataset.act;
    if(act==='magic')return MW.SoundStudio.open();
    if (act === 'speaker') applySpeaker(el.dataset.char);
    else if (act === 'variant') selectLibAsset(castPick(el.dataset.char, el.dataset.sub));
    else if (act === 'bg') selectLibAsset({ kind: 'bg', name: el.dataset.name });
    else if (act === 'bgm') selectLibAsset({ kind: 'bgm', name: el.dataset.name });
    else if (act === 'sfx') selectLibAsset({ kind: 'sfx', name: el.dataset.name });
    else if (act === 'preview') previewAudio(el.dataset.name);
    else if (act === 'look') { MW.mark('换风格包'); MW.S.doc.meta.look = el.dataset.id; MW.S.ui.dirty = true; MW.compileNow(); MW.toast('风格已切换'); }
    else if (act === 'bubble') selectLibAsset({ kind: 'bubble', name: el.dataset.name });
    else if (act === 'insert-dialog') MW.insertLine(MW.S.selection.line, '[崔允.冷淡]:新台词', '插入台词');
    else if (act === 'insert-narr') MW.insertLine(MW.S.selection.line, '[旁白]:新旁白', '插入旁白');
    else if (act === 'insert-weather') { MW.insertLineBefore(MW.S.selection.line || 1, '<fx:weather.rain>:amount=(1,1)', '插入天气'); markDone('fx'); }
    else if (act === 'insert-camera') { MW.insertLineBefore(MW.S.selection.line || 1, '<fx:camera.push>:time=(0,30),amount=(1.12,1.12)', '插入镜头'); markDone('fx'); }
    else if (act === 'insert-fx') (MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(MW.S.selection.line) : MW.Dialogs.openFxPalette(MW.S.selection.line));
    else if (act === 'insert-dice') MW.insertLine(MW.S.selection.line, '<dice>:(侦查,100,45,17)', '插入骰子');
    else if (act === 'insert-hp') MW.insertLine(MW.S.selection.line, '<hitpoint>:(角色,12,11,7)', '插入血量');
    else if (act === 'goto') { MW.selectLine(Number(el.dataset.line), { seek: true }); MW.Stage.invalidate(); }
    else if (act === 'open-rgpj') MW.Dialogs.openRgpj();
  }

  /** 双击是明确的“快速应用”动作；单纯单击/选中只改变素材箱选中态。 */
  function onLibDblClick(e) {
    if (e.target.closest('[data-act="preview"]') || e.target.closest('[data-act="speaker"]')) return;
    const variant = e.target.closest('.var-dot[data-act="variant"]');
    if (variant) return applyVariant(variant.dataset.char, variant.dataset.sub);
    const bg = e.target.closest('.asset-card[data-act="bg"]');
    if (bg) return applyBackground(bg.dataset.name);
    const cast = e.target.closest('.cast-card');
    if (cast) return applySpeaker(cast.dataset.char);
    const audio = e.target.closest('.audio-item[data-act]');
    if (audio) return audio.dataset.act === 'bgm' ? applyMusic(audio.dataset.name) : applySfx(audio.dataset.name);
    const bub = e.target.closest('[data-act="bubble"]');
    if (bub) {
      const line = MW.S.selection.line;
      if (!line) return MW.toast('先选中一句台词', 'warn');
      return MW.setOv(line, { bubble: bub.dataset.name }, { label: '换气泡' });
    }
  }

  function onLibContext(e) {
    const card = e.target.closest('.cast-card');
    if (card) {
      e.preventDefault();
      const name = card.dataset.char;
      selectLibAsset(castPick(name));
      MW.showContext(e.clientX, e.clientY, [
        { label: '设为说话人', icon: 'plus', action: () => applySpeaker(name) },
        { label: '表情管理', icon: 'user', action: () => MW.CharStage && MW.CharStage.openCharStudio(name) },
        { label: '绑定立绘', icon: 'image', action: () => MW.Dialogs.portrait(name, 'default') },
        { label: '在角色表里查看', icon: 'note', action: () => MW.Dialogs.openChars() },
      ]);
      return;
    }
    const bg = e.target.closest('.asset-card[data-act="bg"]');
    if (bg) {
      e.preventDefault();
      const name = bg.dataset.name;
      selectLibAsset({ kind: 'bg', name });
      MW.showContext(e.clientX, e.clientY, [
        { label: '已选中：背景素材', icon: 'image', disabled: true, action: () => {} },
        { label: '应用到当前句（插入或替换背景）', icon: 'plus', action: () => applyBackground(name) },
        { sep: true },
        { label: '重命名', icon: 'pencil-line', action: () => renameAsset(name) },
        { label: '删除', icon: 'trash', danger: true, action: () => deleteAsset(name) },
      ]);
      return;
    }
    const audio = e.target.closest('.audio-item[data-act]');
    if (audio) {
      e.preventDefault();
      const kind = audio.dataset.act, name = audio.dataset.name;
      selectLibAsset({ kind, name });
      MW.showContext(e.clientX, e.clientY, [
        { label: kind === 'bgm' ? '已选中：BGM' : '已选中：音效', icon: 'music', disabled: true, action: () => {} },
        { label: kind === 'bgm' ? '插入/替换当前 BGM' : '加到当前台词音效', icon: 'plus', action: () => kind === 'bgm' ? applyMusic(name) : applySfx(name) },
        { sep: true },
        { label: '重命名', icon: 'pencil-line', action: () => renameAsset(name) },
        { label: '删除', icon: 'trash', danger: true, action: () => deleteAsset(name) },
      ]);
      return;
    }
    const bub = e.target.closest('.pill[data-act="bubble"]');
    if (bub) {
      e.preventDefault();
      const name = bub.dataset.name;
      selectLibAsset({ kind: 'bubble', name });
      MW.showContext(e.clientX, e.clientY, [
        { label: '已选中：气泡', icon: 'bubble', disabled: true, action: () => {} },
        { label: '用到当前句', icon: 'plus', action: () => useBubble(name) },
        { sep: true },
        { label: '重命名', icon: 'pencil-line', action: () => renameAsset(name) },
        { label: '删除', icon: 'trash', danger: true, action: () => deleteAsset(name) },
      ]);
    }
  }

  /* ---------------- 素材改名 / 删除：名字和剧本里的引用一起改，工程内的文件才动磁盘 ---------------- */
  function managedContext() {
    const src = MW.S.source && MW.S.source.path ? String(MW.S.source.path).replace(/\\/g, '/') : '';
    return { projectsDir: (MW.S.server && MW.S.server.projectsDir) || '', projectRoot: src.includes('/') ? src.slice(0, src.lastIndexOf('/')) : '' };
  }
  function mediaPathOf(name) {
    const path = assetPath(name);
    return MW.isBuiltinMedia && MW.isBuiltinMedia(path) ? '' : path;
  }
  async function renameAsset(oldName) {
    const doc = MW.S.doc;
    if (!doc || !MW.Features.Library) return;
    const typed = await MW.native.prompt(`给素材「${oldName}」换个名字\n剧本、角色表里用到它的地方会一起改。`, oldName, '重命名素材');
    if (typed == null) return;
    const check = MW.Features.Library.renameCheck(oldName, typed, MW.MediaCodec.parseMediaText(doc.media).map((m) => m.name));
    if (!check.ok) { if (!check.same) MW.toast(check.message, 'warn', 2600); return; }
    const path = mediaPathOf(oldName);
    const media = MW.MediaCodec.parseMediaText(doc.media).find((m) => m.name === oldName);
    let r;
    try { r = await MW.api.rename(doc, 'media', oldName, check.name, { mediaType: media ? media.type : '' }); }
    catch (e) {
      const msg = String(e && e.message ? e.message : e);
      return MW.toast('更名失败：' + msg + (/未做任何修改/.test(msg) ? '' : '（未做任何修改）'), 'err', 4200);
    }
    if (MW.S.doc !== doc) return MW.toast('工程已切换，这次改名没有写入', 'warn', 3200);
    MW.mark('重命名素材');
    doc.media = r.media; doc.rgl = r.rgl; doc.chars = r.chars;
    // 立绘映射（doc.portraits）是摸工坊扩展数据，内核广播不知道，前端自己跟着改
    Object.values(doc.portraits || {}).forEach((m) => { Object.keys(m).forEach((d) => { if (m[d] === oldName) m[d] = check.name; }); });
    MW.S.ui.dirty = true;
    if (MW.S.ui.libPick && MW.S.ui.libPick.name === oldName) MW.S.ui.libPick = { ...MW.S.ui.libPick, name: check.name };
    // 工程内 / 上传库里的文件跟着改名；只替换媒体参数里恰好等于旧路径的值，避免误伤同名子串。
    let note = '';
    if (path && MW.Features.Library.isManagedPath(path, managedContext())) {
      try {
        const f = await MW.api.assetFileRename(path, check.name);
        if (!f.unchanged && f.path && f.path !== path) {
          const norm = (s) => String(s == null ? '' : s).trim().replace(/\\/g, '/').toLowerCase();
          const oldNorm = norm(path);
          const rep = MW.Features.Library.replaceMediaPathExact(String(doc.media || ''), path, f.path);
          if (rep.changed) doc.media = rep.text;
          Object.values(doc.portraits || {}).forEach((m) => { Object.keys(m).forEach((d) => { if (norm(m[d]) === oldNorm) m[d] = f.path; }); });
          note = `，文件改名为 ${f.name}`;
        }
      } catch (e) { note = `；文件没有改名（${e && e.message ? e.message : e}）`; }
    }
    MW.compileNow();
    MW.emit('doc');
    MW.toast(`已改名为「${check.name}」${note}`, note.startsWith('；') ? 'warn' : 'ok', 3000);
  }
  async function deleteAsset(name) {
    const doc = MW.S.doc;
    if (!doc || !MW.Features.Library) return;
    const path = mediaPathOf(name);
    const managed = !!path && MW.Features.Library.isManagedPath(path, managedContext());
    const tip = managed
      ? `会同时删除素材文件：\n${path}\n剧本里用到它的地方会提示素材缺失。`
      : '它引用的是工程外的文件：只从素材库移除，不删除磁盘上的文件。';
    if (!await MW.native.confirm(`删除素材「${name}」？\n\n${tip}`, '删除素材')) return;
    const lines = String(doc.media || '').split('\n');
    const idx = lines.findIndex((l) => { const m = l.match(/^([^=]+?)\s*=/); return m && m[1].trim() === name; });
    if (idx < 0) return MW.toast('找不到这个素材的定义', 'warn');
    MW.mark('删除素材');
    lines.splice(idx, 1);
    doc.media = lines.join('\n');
    MW.S.ui.dirty = true;
    if (MW.S.ui.libPick && MW.S.ui.libPick.name === name) MW.S.ui.libPick = null;
    if (managed) {
      try { await MW.api.assetFileDelete(path); }
      catch (e) { MW.toast(`素材已移除，但文件没有删除：${e && e.message ? e.message : e}`, 'warn', 4600); }
    }
    MW.compileNow();
    MW.emit('doc');
    MW.toast(managed ? `已删除「${name}」和它的文件` : `已从素材库移除「${name}」`, 'ok', 2200);
  }
  function useBubble(name) {
    const line = MW.S.selection.line;
    if (!line) return MW.toast('先选中一句台词', 'warn');
    return MW.setOv(line, { bubble: name }, { label: '换气泡' });
  }

  /* ---------------- 从窗口外拖文件进素材库：落在哪个文件夹就按那个文件夹的规矩收 ---------------- */
  function isExternalFilesDrag(e) {
    const dt = e && e.dataTransfer;
    if (!dt) return false;
    const types = Array.from(dt.types || []);
    if (types.includes('application/x-mw-asset') || types.includes('application/mw-tile')) return false;
    return types.includes('Files') || !!(dt.files && dt.files.length);
  }
  /** 指针下的目标文件夹：落在背景音乐 / 音效哪个分组里，或哪个页签上；都没有就按当前页签算 */
  function dropFolder(e) {
    const sec = e.target.closest('[data-lib-sec]');
    const sub = sec && /^audio-(bgm|sfx)$/.test(sec.dataset.libSec) ? sec.dataset.libSec.slice(6) : '';
    const tabEl = e.target.closest('#libTabs .lib-tab');
    return { tab: tabEl ? tabEl.dataset.tab : (MW.S.ui.libTab || ''), sub, switchTo: !!tabEl };
  }
  let dropHint = null, dropTarget = null;
  function showDropHint(info) {
    if (!dropHint || !dropHint.isConnected) {
      dropHint = document.createElement('div');
      dropHint.id = 'libDropHint';
      dropHint.className = 'lib-drop-hint';
      dropHint.setAttribute('aria-live', 'polite');
      dropHint.innerHTML = '<div class="box"><b></b><small></small></div>';
      $('#library').appendChild(dropHint);
    }
    dropHint.classList.toggle('is-blocked', !info.ok);
    dropHint.querySelector('b').textContent = info.title;
    dropHint.querySelector('small').textContent = info.sub;
    dropHint.hidden = false;
  }
  function hideDropHint() {
    if (dropHint) dropHint.hidden = true;
    if (dropTarget) { dropTarget.removeAttribute('data-drop-target'); dropTarget = null; }
  }
  function onLibFileDrag(e) {
    if (!isExternalFilesDrag(e) || MW.S.mode !== 'pro' || !MW.S.doc || e.defaultPrevented) return;
    const L = MW.Features.Library;
    if (!L) return;
    e.preventDefault();
    e.stopPropagation();
    const folder = dropFolder(e);
    const rule = L.folderRule(folder.tab, folder.sub);
    if (e.dataTransfer) { try { e.dataTransfer.dropEffect = 'copy'; } catch (_) {} }
    const target = e.target.closest('#libTabs .lib-tab, [data-lib-sec]');
    if (dropTarget && dropTarget !== target) dropTarget.removeAttribute('data-drop-target');
    dropTarget = rule.ok ? target : null;
    if (dropTarget) dropTarget.setAttribute('data-drop-target', '1');
    // 悬停时只知道拖来的是图片还是音频：类型不对就提前把提示变红
    const pre = rule.ok ? L.previewCheck(rule, L.dragKinds(e.dataTransfer)) : { ok: false, rejected: [] };
    if (!rule.ok) showDropHint({ ok: false, title: '这里不接收文件', sub: rule.message });
    else if (!pre.ok && !pre.unknown) showDropHint({ ok: false, title: `不接收${pre.rejected.map((k) => L.KIND_NAME[k] || k).join('、')}`, sub: `「${rule.label}」是${rule.noun}文件夹，只收：${rule.acceptText}` });
    else showDropHint({ ok: true, title: `松开即可导入到「${rule.label}」`, sub: `只收：${rule.acceptText}` });
  }
  function onLibFileLeave(e) {
    const lib = $('#library');
    if (!lib || !lib.contains(e.relatedTarget)) hideDropHint();
  }
  async function onLibFileDrop(e) {
    const L = MW.Features.Library;
    if (!L || !isExternalFilesDrag(e) || MW.S.mode !== 'pro' || !MW.S.doc) return;
    e.preventDefault();
    e.stopPropagation();
    const folder = dropFolder(e);
    hideDropHint();
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    const rule = L.folderRule(folder.tab, folder.sub);
    if (!rule.ok) return MW.toast(rule.message, 'warn', 4200);
    const check = L.checkFiles(rule, files);
    if (check.message) MW.toast(check.message, 'warn', 5600);
    const good = files.filter((f) => check.accepted.some((a) => a.name === f.name));
    if (!good.length) return;
    if (MW.S.ui.previewDoc || MW.Atelier?.practicing) return MW.toast('正在看示例画面或练习中，不能导入素材。请先切回自己的工程。', 'warn', 3400);
    if (rule.video) return importDroppedVideos(rule, good);
    return importDroppedMedia(rule, good, folder);
  }
  async function importDroppedVideos(rule, files) {
    let done = 0; const failed = [];
    for (const file of files) {
      try { await MW.VideoLibrary.upload(file); done++; }
      catch (err) { failed.push(`${file.name}（${(err && err.message) || err}）`); }
    }
    MW.VideoLibrary.refresh();
    if (done) MW.toast(`已导入 ${done} 个视频`, 'ok', 2200);
    if (failed.length) MW.toast(`部分视频导入失败：${failed.slice(0, 2).join('、')}${failed.length > 2 ? ` 等 ${failed.length} 个` : ''}`, 'warn', 4200);
  }
  async function importDroppedMedia(rule, files, folder) {
    const L = MW.Features.Library;
    const doc = MW.S.doc;
    const taken = MW.MediaCodec.parseMediaText(doc.media).map((m) => m.name);
    const made = [], rejected = [];
    const pickOf = (type) => (type === 'BGM' ? 'bgm' : type === 'Audio' ? 'sfx' : type === 'Background' ? 'bg' : type === 'Bubble' ? 'bubble' : '');
    for (const file of files) {
      const type = rule.kinds[L.kindOfName(file.name)];
      if (!type) { rejected.push({ name: file.name, why: '不支持新建这类素材' }); continue; }
      // 损坏的图片不入库：先在本地解一遍
      if (/\.(?:png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
        try { const bm = await createImageBitmap(file); bm.close(); }
        catch { rejected.push({ name: file.name, why: '图片内容无效' }); continue; }
      }
      if (MW.S.doc !== doc) return MW.toast('工程已切换，已取消本次拖入导入', 'warn', 3200);
      let path;
      try {
        const res = await fetch('/api/media/upload?name=' + encodeURIComponent(file.name), { method: 'POST', headers: { 'X-MW-Video': '1' }, body: file });
        const r = await res.json().catch(() => ({}));
        if (!res.ok || !r.ok) throw new Error((r.error && (r.error.message || r.error.code)) || ('复制失败（HTTP ' + res.status + '）'));
        path = r.path;
      } catch (err) { rejected.push({ name: file.name, why: (err && err.message) || String(err) }); continue; }
      const line = L.makeMediaLine(MW.MediaCodec, type, L.uniqueName(L.fileStem(file.name), taken), path);
      if (!line) { rejected.push({ name: file.name, why: '不支持新建这类素材' }); continue; }
      taken.push(line.name);
      made.push({ ...line, pick: pickOf(type) });
    }
    if (made.length) {
      MW.mark('拖入导入' + rule.label.replace(' · ', ''));
      doc.media = [String(doc.media || '').trimEnd(), ...made.map((m) => m.text)].filter(Boolean).join('\n');
      MW.S.ui.dirty = true;
      // 拖到别的页签头上：导完切过去，直接看到结果
      if (folder.switchTo && MW.S.ui.libTab !== folder.tab) MW.S.ui.libTab = folder.tab;
      const last = made[made.length - 1];
      MW.S.ui.libPick = last.pick ? { kind: last.pick, name: last.name } : null;
      MW.compileNow();
      MW.emit('doc');
      const extra = folder.tab === 'cast' ? '，在角色上右键「绑定立绘」就能用' : '';
      MW.toast(`已导入 ${made.length} 个「${rule.label}」素材${extra}`, 'ok', 2600);
    }
    if (rejected.length) MW.toast(`已跳过 ${rejected.length} 个文件：${rejected.slice(0, 3).map((x) => `${x.name}（${x.why}）`).join('、')}${rejected.length > 3 ? ' 等' : ''}`, 'warn', 4600);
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
    if (/\{[^}]*\}/.test(raw)) {
      MW.replaceLine(line, raw.replace(/\{([^}]*)\}/, (_, inner) => `{${inner ? inner + ';' : ''}${name}}`), '加音效');
    } else {
      MW.replaceLine(line, raw + `{${name}}`, '加音效');
    }
  }

  let activePreviewAudio = null, activePreviewKey = '';
  function previewAudio(name) {
    const key = String(name || '').replace(/^(['"])(.*)\1$/, '$2');
    if (activePreviewAudio && activePreviewKey === key && !activePreviewAudio.paused) {
      activePreviewAudio.pause();
      activePreviewAudio = null; activePreviewKey = '';
      return;
    }
    if (activePreviewAudio) { try { activePreviewAudio.pause(); } catch (_) {} activePreviewAudio = null; activePreviewKey = ''; }
    const p = assetPath(key);
    const url = p && MW.assetURL ? MW.assetURL(p) : '';
    const playable = /\.(wav|mp3|ogg|opus|flac|aac|m4a|wma|aiff|aif|m4b)$/i.test(p) || MW.isFilePath(p) || /^(?:blob:|https?:|data:|\/api\/asset)/i.test(url);
    if (!p || !url || !playable) return MW.toast('这个素材没有可播放文件', 'warn');
    try {
      const a = new Audio(url);
      const mediaGain = MW.mediaVolumeGain ? MW.mediaVolumeGain(key) : 1;
      a.volume = clamp((MW.S.volume || 0) * mediaGain, 0, 1);
      activePreviewAudio = a; activePreviewKey = key;
      a.onended = a.onerror = () => { if (activePreviewAudio === a) { activePreviewAudio = null; activePreviewKey = ''; } };
      a.play().catch(() => { if (activePreviewAudio === a) { activePreviewAudio = null; activePreviewKey = ''; } MW.toast('浏览器拦截了播放，先打开声音开关', 'warn'); });
    } catch (e) { MW.toast('试听失败', 'err'); }
  }

  /* ---------------- 检查器 ---------------- */
  let lastInspLine = -1;
  function renderInspector() {
    if (!MW.S.doc || MW.S.mode!=='pro') return;
    const active = document.activeElement;
    const curLine = MW.S.selection.line;
    if (active && $('#inspBody').contains(active) && ['INPUT', 'TEXTAREA'].includes(active.tagName) && curLine === lastInspLine) {
      // 正在编辑当前同一行就不重绘，避免光标丢失；切到别的行时仍刷新显示
      return;
    }
    lastInspLine = curLine;
    const line = curLine;
    const body = $('#inspBody');
    const kind = $('#inspKind'), title = $('#inspTitle');
    const tabs = $('#inspTabs');
    if (!line) {
      kind.textContent = '工程';
      title.textContent = MW.S.doc.meta.name || '未命名工程';
      title.title = title.textContent;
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
    title.title = title.textContent;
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
    const key=p.key||'none';
    const keyOpts=[['none','不抠像'],['green','绿幕'],['blue','蓝幕'],['custom','自定义颜色']];
    return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">${mode}</span><span>${cue.frames} 帧</span></div>
      <div class="form-note" title="${esc(p.src)}">${esc(p.src.split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,''))}</div>
      ${locked?'<p>轨道已锁定，解锁后可编辑。</p>':''}
      <fieldset class="mw-video-fields" data-video-line="${cue.line}" ${locked?'disabled':''}>
        ${input('dur','时长（秒）',+(cue.frames/fps).toFixed(3),1/fps,36000)}
        ${input('in','入点（秒）',p.in||0,0,36000)}
        ${input('rate','速度（倍）',p.rate||1,.25,4,.05)}
        ${input('volume','音量（%）',p.volume??0,0,100,1)}
        ${input('track','轨道（0 自动）',cue.track,0,64,1)}
        ${p.mode==='insert'?input('scale','大小（倍）',p.scale,.05,4)+input('x','水平位置',p.x,0,1920,1)+input('y','垂直位置',p.y,0,1080,1):''}
        <div class="insp-subsec" data-superkey="${cue.line}">
          <div class="insp-sec-head"><span class="t">超级键 · Ultra Key</span><span class="avg-badge">${key==='none'?'未启用':'已启用'}</span></div>
          <div class="form-note">视频绿幕/蓝幕背景抠除；循环播放可让选中视频在片段内反复播放。</div>
          <div class="field-row">
            <label class="field">循环方式<select class="select" data-video-field="loop"><option value="0" ${p.loop!=='1'&&p.loop!=='2'?'selected':''}>不循环</option><option value="1" ${p.loop==='1'?'selected':''}>从头循环</option><option value="2" ${p.loop==='2'?'selected':''}>倒退循环</option></select></label>
            <label class="field">静音<select class="select" data-video-field="mute"><option value="0" ${p.mute!=='1'?'selected':''}>保留声音</option><option value="1" ${p.mute==='1'?'selected':''}>始终静音</option></select></label>
            <label class="field">抠像方式<select class="select" data-video-field="key">${keyOpts.map(([v,n])=>`<option value="${v}" ${key===v?'selected':''}>${n}</option>`).join('')}</select></label>
          </div>
          <div class="field-row">
            <label class="field">抠像颜色<input class="input" type="color" data-video-field="keycolor" value="${esc(/^#[0-9a-f]{6}$/i.test(p.keycolor||'')?p.keycolor:'#00b140')}"></label>
            ${input('tolerance','容差（0–100）',p.tolerance??35,0,100,1)}
          </div>
          <div class="field-row">
            ${input('softness','柔边（0–100）',p.softness??12,0,100,1)}
            ${input('spill','溢色抑制（0–100）',p.spill??40,0,100,1)}
          </div>
          <div class="field-row">
            ${input('edge','边缘收缩（-100–100）',p.edge??0,-100,100,1)}
            ${input('feather','边缘羽化（0–100）',p.feather??0,0,100,1)}
          </div>
        </div>
        <button class="btn small" data-act="video-trim" title="先在视频片段内点一下，保留播放头之前的部分">裁到播放头</button>
      </fieldset>
      <details><summary>查看指令</summary><textarea class="textarea mono" data-raw-body="raw" ${locked?'readonly':''}>${esc(MW.CommandZh.show(raw))}</textarea></details></div>`;
  }
  /** 更新某一视频行的参数（超级键 / 循环 / 位置等），保留其它参数与顺序。 */
  function setVideoParams(line, patch) {
    const raw = MW.getLine(line), S = MW.ShowSyntax;
    const a = S?.parseInternalLine(raw);
    if (!a || !a.action.startsWith('video.') || a.action === 'video.stop') return false;
    const keys = Object.keys(patch);
    if (!keys.length) return false;
    const out = [], seen = new Set();
    for (const tok of S.splitTop(a.body || '', ',，').map(t => t.trim()).filter(Boolean)) {
      const eq = S.splitEq(tok), k = eq ? eq[0].trim() : '';
      if (k && Object.hasOwn(patch, k)) { out.push(k + '=' + S.quoteVal(patch[k])); seen.add(k); }
      else out.push(tok);
    }
    for (const k of keys) if (!seen.has(k)) out.push(k + '=' + S.quoteVal(patch[k]));
    const next = S.internalLine(a.def, a.target, out.join(','));
    MW.replaceLine(line, next, '调整视频超级键');
    return true;
  }
  MW.setVideoParams = setVideoParams;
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
    if(p.cmd==='compose'){const c=MW.ShowSyntax?.composeInfo(raw);return `<div class="insp-sec"><b>${esc(c?.name||'')}</b><div class="form-note">演出模板 · ${c?.frames||0} 帧。图层和动作随剧本保存。</div><p>${esc(MW.SceneEngine.describe(raw))}</p><button class="btn primary" data-act="compose">编辑图层和关键帧</button></div>`;}
    const video=MW.S.tl?.cues.find(c=>c.kind==='video' && c.line===line);
    if(video) return videoHTML(video,raw);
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
      <div class="insp-sec"><div class="insp-sec-head"><span class="t">台词</span><span class="tiny" id="inspCharCount">${p.text.length} 字</span></div>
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
          <div class="field"><select class="select" data-speaker="name">${(() => { const list = MW.uniqueCharNames(); const opts = list.map((n) => `<option ${n === first.name ? 'selected' : ''}>${esc(n)}</option>`); if (first.name && !list.includes(first.name)) opts.unshift(`<option value="${esc(first.name)}" selected>${esc(first.name)}（未登记）</option>`); return opts.join(''); })()}</select></div>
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
    if (p.type === 'fx' && p.action) {
      const S = MW.ShowSyntax, def = S?.find(p.action);
      const title = def ? (S.displayName(def, 'zh-CN') || def.name) : '特效';
      return `<div class="insp-sec"><div class="insp-sec-head"><span class="t">${esc(title)}</span><span class="tiny">统一特效动作</span></div>
        <div class="field"><label>整行指令（可继续 Tab 补全）</label><input class="input mono" value="${esc(MW.CommandZh.show(raw))}" data-raw-body="showline"></div>
        <div class="form-note">写法：<span class="mono">${esc(MW.CommandZh.show('<fx:fx.shake>:time=(0,24),strength=(16,16),dir=xy'))}</span>。参数写成 键=值 / 键=(起始,结束)。</div></div>`;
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

  function fadeTrack(fade,line){
    if(!fade.frames)return '';
    const keys=MW.fadeKeys(fade),last=keys.length-1;
    return `<details ${MW.S.ui.opacityLine===line?'open':''} data-opacity-line="${line}"><summary>透明度轨道 · ${keys.length} 个关键帧</summary>
      <div class="form-note">本句说话角色 · 相对帧 / 透明度 % / 到下一点的曲线</div>
      ${keys.map((k,i)=>`<div class="field-row" data-opacity-index="${i}">
        <input class="input" type="number" aria-label="第 ${i+1} 点帧数" data-opacity="t" value="${Number(k.t)}" min="${(keys[i-1]?.t??-1)+1}" max="${(keys[i+1]?.t??fade.frames+1)-1}" ${!i||i===last?'disabled':''}>
        <input class="input" type="number" aria-label="第 ${i+1} 点透明度" data-opacity="o" min="0" max="100" value="${Number(k.o)}" ${i===last?'disabled':''}>
        ${i===last?'到达':`<select class="input" aria-label="第 ${i+1} 点曲线" data-opacity="e">${Object.keys(MW.SceneEngine.curves).map(e=>`<option ${e===k.e?'selected':''}>${e}</option>`).join('')}</select>`}
        ${i&&i!==last?`<button class="btn" data-act="fade-remove" data-index="${i}">删</button>`:''}</div>`).join('')}
      <button class="btn btn-secondary" data-act="fade-insert" ${last>=fade.frames?'disabled':''}>加中间点</button>
      <button class="btn" data-act="fade-reset">重置曲线</button></details>`;
  }
  function fxHTML(line, raw, p, seg) {
    const ov = MW.getOv(line) || {};
    const cam = ov.camera || {};
    const scene = seg ? seg.scene : { camera: {}, weather: {} };
    const fxs = ov.fx || [];
    const presets = (MW.S.catalog && MW.S.catalog.presets) || [];
    const fxRow = (f, i) => `<div class="fx-item"><span class="fx-ico"><svg><use href="#i-${fxIcon(f.kind)}"/></svg></span>
      <span class="fx-name">${esc(fxName(f.kind))}</span>
      ${f.kind === 'flash' ? `<input class="input fx-color" type="text" value="${esc(/^#([0-9a-f]{3,8})$/i.test(f.color || '') ? f.color : '#fff8ea')}" data-fx-color="${i}" maxlength="24" title="闪白颜色代码，例如 #fff8ea 或 #ff0000" aria-label="闪白颜色代码" style="width:76px;height:24px;padding:0 4px;font-size:11px">` : ''}
      <input type="range" min="0" max="${f.kind === 'shake' ? 24 : 1.6}" step="${f.kind === 'shake' ? 1 : 0.05}" value="${f.amount}" data-fx-index="${i}" data-fx-kind="${esc(f.kind)}">
      <span class="fx-amt">${Number(f.amount).toFixed(2)}</span>
      <button class="icon-btn" data-act="remove-fx" data-index="${i}"><svg><use href="#i-close"/></svg></button></div>`;
    const fade=ov.fade||{};
    const isDialogue=p?.type==='dialog';
    const fadeFrames=Number(fade.frames)||0;
    const fadeControl=isDialogue?`<div class="insp-sec"><div class="insp-sec-head"><span class="t">本句演出</span><span class="tiny">仅当前句说话角色</span></div>
      <div class="field-row"><div class="field"><label>立绘淡入时长（帧）</label><input class="input" type="number" min="0" max="600" step="1" value="${fadeFrames}" data-line-fade></div>
      <div class="field" style="align-self:end"><button class="btn btn-secondary" type="button" data-act="line-fade-clear">移除淡入</button></div></div>
      ${fadeFrames?`<div class="field"><label>时间锚点<select class="input" data-fade-anchor>${Object.entries({'dialogue-start':'从句首开始','dialogue-end':'到句尾完成','voice-start':'从语音开始','voice-end':'到语音结束时完成'}).map(([v,label])=>`<option value="${v}" ${fade.anchor===v?'selected':''}>${label}</option>`).join('')}</select></label></div>`:''}
      <div class="form-note">仅作用于本句说话角色。未标语音时长时，语音结束按句尾计算。</div>${fadeTrack(fade,line)}</div>`:'';
    return `${fadeControl}<div class="insp-sec"><div class="insp-sec-head"><span class="t">镜头</span><span class="tiny">作用于本句</span></div>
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
    return `<button class="btn" data-act="magic"><svg><use href="#i-sliders-horizontal"/></svg>音效魔术与节奏音</button>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">音乐</span></div>
      <div class="field"><select class="select" data-bind="music"><option value="">保持不变</option><option value="stop">停止</option>${list.map((n) => `<option value="${esc(n)}" ${ov.music === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="form-note">当前场景：${music ? esc(music) : '无 BGM'}</div>
      <div class="field" style="margin-top:8px"><div class="lab"><span>本句音量</span><span class="v">${Math.round((ov.volume ?? 1) * 100)}%</span></div>
        <input type="range" min="0" max="1" step="0.02" value="${ov.volume ?? 1}" data-bind="volume" data-live="1"></div>
    </div>
    <div class="insp-sec"><div class="insp-sec-head"><span class="t">音效</span><span class="tiny">${(seg && seg.scene.sfx ? seg.scene.sfx.length : 0)} 个</span></div>
      ${(seg && seg.scene.sfx || []).map((s) => `<div class="audio-item"><span class="waveform is-sfx"><i></i><i></i><i></i><i></i></span><span class="an mono">${esc(s)}</span>
        <button class="icon-btn" data-act="preview" data-name="${esc(s)}" title="试听 / 停止 ${esc(s)}" aria-label="试听 ${esc(s)}"><svg><use href="#i-play"/></svg></button></div>`).join('') || '<div class="dim insp-dim">本句没有音效</div>'}
      <div class="pill-row" style="margin-top:8px">${sfx.slice(0, 6).map((n) => `<button class="pill" data-act="add-sfx" data-name="${esc(n)}">+ ${esc(n)}</button>`).join('')}${sfx.length > 6 ? `<button class="pill" data-act="sfx-more" title="打开音频素材库查看全部 ${sfx.length} 个音效">…+${sfx.length - 6}</button>` : ''}</div>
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
    if(act==='magic')return MW.SoundStudio.open(line);
    if(['fade-insert','fade-remove','fade-reset'].includes(act)){
      const fade=MW.getOv(line).fade;if(!fade)return;
      let keys=MW.fadeKeys(fade);
      if(act==='fade-reset')keys=MW.fadeKeys({frames:fade.frames});
      else if(act==='fade-remove')keys.splice(Number(el.dataset.index),1);
      else {
        let pos=0,gap=1;
        for(let i=1;i<keys.length;i++)if(keys[i].t-keys[i-1].t>gap){pos=i;gap=keys[i].t-keys[i-1].t;}
        if(!pos)return;
        const t=keys[pos-1].t+Math.floor(gap/2),k=MW.SceneEngine.pose({keys},t);
        keys.splice(pos,0,{t,o:Math.max(0,Math.min(100,Math.round(k.o))),e:k.e});
      }
      MW.S.ui.opacityLine=line;MW.setFadeKeys(line,keys);renderInspector();return;
    }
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
    else if (act === 'toggle-subtitles') { if (MW.toggleView) MW.toggleView('subtitles'); else { MW.S.view.subtitles = !MW.S.view.subtitles; MW.emit('view'); } renderInspector(); }
    else if (act === 'toggle-safe') { if (MW.toggleView) MW.toggleView('safe'); else { MW.S.view.safe = !MW.S.view.safe; MW.emit('view'); } renderInspector(); }
    else if (act === 'sfx-more') { MW.S.ui.libTab = 'audio'; $$('#libTabs button').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'audio')); renderLibrary(); }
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
    else if (act === 'preview') previewAudio(el.dataset.name);
    else if (act === 'add-fx') { addFx(line, el.dataset.kind); }
    else if (act === 'line-fade-clear') MW.setLineFade(line,0);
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
    if (liveInput?.el===el) {
      // input 已写入原稿并建立一次撤销点。change 不能把 range 再写成字符串或重复记历史。
      liveInput=null;MW.emit('overrides',{line});return;
    }
    if (el.dataset.videoField) {
      const field=el.dataset.videoField;
      const n=Number(el.closest('[data-video-line]').dataset.videoLine);
      if (n!==line || el.value==='' || !el.checkValidity()) { el.reportValidity(); renderInspector(); return; }
      const c=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===n);
      if (!c || MW.TrackState.isLocked(c.track)) return;
      if(field==='dur') return MW.Timeline.trimLine(n,Math.round(+el.value*MW.S.tl.fps));
      if(field==='track') return MW.Timeline.setLineTrack(n,Number(el.value));
      const numeric=['in','rate','volume','scale','x','y','tolerance','softness','spill','edge','feather'].includes(field);
      const value = numeric ? String(+el.value) : String(el.value);
      return setVideoParams(n, {[field]: value});
    }
    if(el.hasAttribute('data-fade-anchor')){
      MW.setOv(line,{fade:{...MW.getOv(line).fade,anchor:el.value}},{label:'修改淡入时间锚点'});return;
    }
    if(el.dataset.opacity){
      const keys=MW.fadeKeys(MW.getOv(line).fade),i=Number(el.closest('[data-opacity-index]').dataset.opacityIndex);
      if(el.value && el.checkValidity()){
        keys[i][el.dataset.opacity]=el.dataset.opacity==='e'?el.value:Number(el.value);
        MW.setFadeKeys(line,keys);
      }
      MW.S.ui.opacityLine=line;el.blur();renderInspector();return;
    }
    if (el.hasAttribute('data-line-fade')) { MW.setLineFade(line,Number(el.value)); el.blur();renderInspector();return; }
    if (el.dataset.bind) {
      const k = el.dataset.bind;
      if (k === 'meta.name' || k === 'meta.look' || k.startsWith('config.')) { updateMeta(el); return; }
      const v = el.type === 'number' || el.type === 'range' ? Number(el.value) : el.type === 'checkbox' ? el.checked : el.value;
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
    if (el.dataset.fxColor != null) {
      const fxs = [...(MW.getOv(line).fx || [])];
      const idx = Number(el.dataset.fxColor), value = el.value.trim();
      if (!fxs[idx]) return;
      if (!/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) && !/^(?:rgb|rgba|hsl|hsla)\([^)]*\)$/i.test(value) && !/^[a-z]+$/i.test(value)) {
        MW.toast('请填写颜色代码，例如 #fff8ea 或 #ff0000', 'warn');
        renderInspector();
        return;
      }
      fxs[idx].color = value;
      MW.setOv(line, { fx: fxs }, { label: '改闪白颜色' });
      markDone('fx');
      return;
    }
    if (el.dataset.fxIndex != null) {
      const fxs = [...(MW.getOv(line).fx || [])];
      const idx = Number(el.dataset.fxIndex);
      if (fxs[idx]) { fxs[idx].amount = Number(el.value); MW.setOv(line, { fx: fxs }, { label: '调效果强度' }); }
    }
  }

  let liveInput=null;
  function onInspInput(e) {
    const el=e.target,line=MW.S.selection.line,k=el.dataset;
    if(!line||e.isComposing||(!k.live&&!k.cam&&!k.weather&&k.fxIndex==null))return;
    if(!liveInput||liveInput.el!==el||liveInput.doc!==MW.S.doc||liveInput.line!==line){
      MW.mark(k.cam?'调镜头':k.live?'修改参数':'调效果强度');
      liveInput={el,line,doc:MW.S.doc};
    }
    const ov=MW.ensureOv(line),n=Number(el.value),lab=el.previousElementSibling?.querySelector('.v');
    if(k.live&&(k.bind==='alpha'||k.bind==='volume')){
      ov[k.bind]=n;
      if(lab)lab.textContent=(k.bind==='volume'?Math.round(n*100):n)+'%';
    }else if(k.cam){
      (ov.camera||={})[k.cam]=n;
      if(lab)lab.textContent=k.cam==='push'?n.toFixed(2)+'×':el.value;
    }else if(k.weather){
      upsertFx(line,k.weather,n);return;
    }else if(k.fxIndex!=null){
      const fx=ov.fx?.[Number(k.fxIndex)];if(!fx)return;
      fx.amount=n;
      if(el.nextElementSibling?.classList.contains('fx-amt'))el.nextElementSibling.textContent=n.toFixed(2);
    }
    MW.S.ui.dirty=true;MW.scheduleCompile();
  }

  function onInspFocusIn(e) {
    const ta = e.target.closest('[data-role="dlgtext"]');
    if (ta) { textBaseline = { doc: MW.S.doc, line: Number(ta.dataset.line), rgl: MW.S.doc.rgl }; return; }
  }
  function onInspFocusOut(e) {
    const ta = e.target.closest('[data-role="dlgtext"]');
    if(liveInput?.el===e.target)liveInput=null;
    if (ta && textBaseline?.doc===MW.S.doc && textBaseline.line === Number(ta.dataset.line)) {
      const changed = MW.S.doc.rgl !== textBaseline.rgl;
      if (changed) {
        MW.S.undo.push({ doc: Object.assign(MW.historyDoc(), { rgl: textBaseline.rgl }), time: MW.S.time, sel: MW.S.selection.line, label: '改台词', at: Date.now() });
        MW.S.redo.length = 0;
        MW.emit('history');
        if(MW.S.ui.compileBusy)MW.compileNow();
        else queueMicrotask(renderInspector);
        markDone('line');
      }
      textBaseline = null;
    }
  }

  // 台词 textarea 的实时输入（事件委托在主面板监听）
  function liveDialogue(e){
    if(e.isComposing)return;
    const ta=e.target.closest('[data-role="dlgtext"]');if(!ta)return;
    const line=Number(ta.dataset.line),raw=MW.getLine(line),parts=MW.dialogParts(raw);
    if(!parts)return;
    const next=parts.prefix+ta.value.replace(/\r?\n/g,'^')+parts.suffix;
    const cc=$('#inspCharCount');if(cc)cc.textContent=ta.value.replace(/\r?\n/g,'^').length+' 字';
    if(next===raw)return;
    const arr=MW.lines();arr[line-1]=next;
    MW.S.doc.rgl=arr.join('\n');MW.S.ui.dirty=true;MW.scheduleCompile();
  }
  document.addEventListener('input',liveDialogue);
  document.addEventListener('compositionend',liveDialogue);
  // 点击富文本格式按钮时不抢焦点，保留台词输入框选区与撤销基线
  document.addEventListener('mousedown', (e) => {
    if (e.target.closest?.('[data-rich]')) e.preventDefault();
  });
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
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
    else if (k === 'config.width') {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n < 2 || n % 2 !== 0) return MW.toast('画布宽度需为正偶数（如 1920）', 'warn', 2400);
      MW.mark('改画布宽度'); MW.S.doc.config.width = n; MW.scheduleCompile(120);
    }
    else if (k === 'config.height') {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n < 2 || n % 2 !== 0) return MW.toast('画布高度需为正偶数（如 1080）', 'warn', 2400);
      MW.mark('改画布高度'); MW.S.doc.config.height = n; MW.scheduleCompile(120);
    }
    else if (k === 'config.frameRate') {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n < 1 || n > 120) return MW.toast('帧率需在 1–120 之间', 'warn', 2400);
      MW.mark('改帧率'); MW.S.doc.config.frameRate = n; MW.compileNow();
    }
    const pn = $('#projectName'); if (pn) { pn.textContent = MW.S.doc.meta.name; pn.title = MW.S.doc.meta.name; }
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
      } else if (kind === 'showline') {
        next = MW.CommandZh.read(el.value);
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
    MW.scheduleCompile();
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