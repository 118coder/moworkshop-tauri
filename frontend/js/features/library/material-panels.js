/* Layer: feature (library)
 * Responsibility: 专业模式素材库各页签的纯 HTML 渲染：角色总立绘树 + 头像网格、场景背景、音频直出分组、
 *                 特效箱子（风格/气泡/镜头与天气/演出特效）、当前图层使用预览。
 * Depends on: 注入的 MW、esc、libSection、libPick、castArtKind、bgs/bubbles/musics/audios/assetPath、castOpen、persistEffects
 * Exposes: MW.Features.Library.createMaterialPanels(ctx) -> { castHTML, sceneHTML, audioHTML, styleHTML, layersHTML }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Library = MW.Features.Library || {};

  function createMaterialPanels(ctx) {
    const { esc, libSection, libPick, castArtKind, bgs, bubbles, musics, audios, assetPath } = ctx;
    const castOpen = typeof ctx.castOpen === 'function' ? ctx.castOpen : () => false;
    const persistEffects = typeof ctx.persistEffects === 'function' ? ctx.persistEffects : () => [];
    const iconOf = (group) => ({ lens: 'wand', mood: 'image', particle: 'weather', camera: 'camera', act: 'user', text: 'text', video: 'film' }[group] || 'sparkle');

    function castAvatar(info, name) {
      if (info?.portraitKey) return MW.imgAttrs(info.portraitKey, '', 'loading="lazy" decoding="async" onerror="this.style.display=\'none\'"');
      if (info?.portraitPath) return `<img src="${esc(info.portraitPath)}" loading="lazy" decoding="async" alt="" onerror="this.style.display='none'">`;
      return `<span class="ph">${esc(String(name || '?').slice(0, 1))}</span>`;
    }

    function variantLabel(name, sub) {
      return name + (sub === 'default' ? '默认' : sub);
    }

    function castHTML() {
      const names = MW.uniqueCharNames();
      if (!names.length) return MW.UIState ? MW.UIState.emptyHTML({ className: 'empty', icon: 'user', title: '还没有角色', text: '打开回声工坊工程，或在角色表里加人' }) : `<div class="empty"><strong>还没有角色</strong>打开回声工坊工程，或在角色表里加人</div>`;
      const pick = libPick();
      const rows = names.map((name) => {
        const info = MW.charInfo(name);
        const variants = MW.variantsOf(name);
        const open = castOpen(name);
        const picked = pick?.kind === 'cast' && pick.name === name;
        const animName = info && info.animation && info.animation !== 'NA' ? info.animation : '';
        const kind = castArtKind(info);
        const done = !!info?.portraitPath;
        const metaLabel = kind || animName || '旁白 / 无立绘';
        const metaTitle = kind ? '立绘类型：' + kind + (animName ? ' · 绑定素材：' + animName : '') : (animName || '旁白 / 无立绘');
        const tiles = variants.map((sub) => {
          const vi = sub === 'default' ? info : MW.charInfo(name, sub);
          const label = variantLabel(name, sub);
          const active = picked && (pick.subtype || 'default') === sub;
          return `<button type="button" class="cast-var${active ? ' active' : ''}" data-act="variant" data-char="${esc(name)}" data-sub="${esc(sub)}" title="${esc(label)}" aria-label="${esc(label)}">
            <span class="cast-var-face">${castAvatar(vi, name)}</span>
            <span class="var-dot" title="${esc(label)}">${esc(label)}</span>
          </button>`;
        }).join('');
        return `<div class="cast-card cast-tree${picked ? ' selected' : ''}${open ? ' open' : ''}" draggable="true" data-char="${esc(name)}" title="${esc(name)}">
          <div class="cast-line">
            <button type="button" class="cast-toggle" data-act="cast-toggle" data-char="${esc(name)}" aria-expanded="${open}" title="${open ? '收起' : '展开'} ${esc(name)} 的差分" aria-label="${open ? '收起' : '展开'} ${esc(name)} 的差分"><svg aria-hidden="true"><use href="#i-${open ? 'chevron-down' : 'chevron-right'}"/></svg></button>
            <div class="cast-face">${castAvatar(info, name)}</div>
            <div class="cast-info">
              <div class="cast-name"><span class="color-dot" style="background:${info ? info.color : 'var(--fg-3)'}"></span><span class="cast-name-text" title="${esc(name)}">${esc(name)}</span>${done || !animName ? '' : '<span class="var-dot">未绑定图片</span>'}</div>
              <div class="cast-meta ${kind ? 'cast-kind' : ''}" data-cast-kind="${esc(kind)}" title="${esc(metaTitle)}">${esc(metaLabel)}</div>
            </div>
            <span class="cast-count" title="差分 ${variants.length} 个">${variants.length}</span>
            <div class="add-speaker"><button type="button" class="icon-btn" data-act="speaker" data-char="${esc(name)}" title="设为说话人" aria-label="设为说话人"><svg><use href="#i-plus"/></svg></button></div>
          </div>
          <div class="cast-variants"${open ? '' : ' hidden'}>
            <div class="cast-vars" role="group" aria-label="${esc(name)} 的表情差分">${tiles || '<span class="cast-var-empty">没有差分图片</span>'}</div>
          </div>
        </div>`;
      }).join('');
      return libSection('cast-char', '角色总立绘', names.length, `<div class="cast-tree-list">${rows}</div>`);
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
        <div class="hint lib-hint">点选背景素材（不会直接改画面）；在时间轴片段右键选「从素材箱中替换」，或双击快速插入/替换当前行。</div>`);
    }

    function audioHTML() {
      const bgm = musics(), sfx = audios(), pick = libPick();
      const bgmBody = `<div class="audio-grid">${bgm.map((n) => `<div class="audio-item ${pick?.kind === 'bgm' && pick.name === n ? 'selected' : ''}" draggable="true" data-act="bgm" data-name="${esc(n)}">
          <span class="waveform"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
          <span class="an">${esc(n)}</span>
          <button class="icon-btn play" data-act="preview" data-name="${esc(n)}" aria-label="试听 ${esc(n)}"><svg><use href="#i-play"/></svg></button>
        </div>`).join('') || (MW.UIState ? MW.UIState.emptyHTML({ className: 'empty', icon: 'music', title: '没有 BGM', hint: '在工程里添加 BGM 后会自动出现。' }) : '<div class="empty">没有 BGM</div>')}</div>`;
      const sfxBody = `<div class="audio-grid">${sfx.map((n) => `<div class="audio-item ${pick?.kind === 'sfx' && pick.name === n ? 'selected' : ''}" draggable="true" data-act="sfx" data-name="${esc(n)}">
          <span class="waveform is-sfx"><i></i><i></i><i></i><i></i><i></i></span>
          <span class="an">${esc(n)}</span>
          <button class="icon-btn play" data-act="preview" data-name="${esc(n)}" aria-label="试听 ${esc(n)}"><svg><use href="#i-play"/></svg></button>
        </div>`).join('') || (MW.UIState ? MW.UIState.emptyHTML({ className: 'empty', icon: 'audio-lines', title: '没有音效', hint: '在工程里添加音效后会自动出现。' }) : '<div class="empty">没有音效</div>')}</div>`;
      return `<button class="btn" data-act="magic"><svg><use href="#i-sliders-horizontal"/></svg>音效魔术与节奏音</button>`
        + libSection('audio-bgm', '背景音乐', bgm.length, bgmBody)
        + libSection('audio-sfx', '音效', sfx.length, sfxBody)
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
      const persist = persistEffects();
      const perfCards = persist.map((e) => `<button type="button" class="perf-fx-card" data-act="perf-fx" data-id="${esc(e.id)}" title="${esc(e.doc || e.name)}">
        <svg aria-hidden="true"><use href="#i-${iconOf(e.group)}"/></svg>
        <span><b>${esc(e.name)}</b><small>${esc(e.doc || '常驻生效')}</small></span>
      </button>`).join('');
      return libSection('style-look', '风格包 · Look', looks.length, `<div class="style-grid">${cards}</div>
        <div class="hint lib-hint">风格只改画面气质，不改剧本。真实工程使用自带对话框图时，气泡样式以原图为准。</div>`)
        + libSection('style-bubble', '气泡样式', bubs.length, `<div class="pill-row">${bubs.map((b) => `<button class="pill ${libPick()?.kind === 'bubble' && libPick().name === b ? 'active' : ''}" draggable="true" data-act="bubble" data-name="${esc(b)}">${esc(b)}</button>`).join('')}</div>`)
        + libSection('style-quick', '镜头与天气', 5, `<div class="prop-grid">
          <div class="prop-card" data-act="insert-weather"><svg><use href="#i-weather"/></svg>雨 / 雪</div>
          <div class="prop-card" data-act="insert-camera"><svg><use href="#i-camera"/></svg>镜头推近</div>
          <div class="prop-card" data-act="insert-fx"><svg><use href="#i-wand"/></svg>叠一个效果</div>
          <div class="prop-card" data-act="insert-hp"><svg><use href="#i-heart"/></svg>血量变化</div>
          <div class="prop-card" data-act="insert-dice"><svg><use href="#i-dice"/></svg>骰子检定</div>
        </div>`)
        + libSection('style-perf', '演出特效', persist.length, `<div class="perf-fx-grid">${perfCards || (MW.UIState ? MW.UIState.emptyHTML({ className: 'empty', icon: 'sparkle', title: '暂无演出特效', hint: '演出目录加载后，常驻特效会出现在这里。' }) : '<div class="empty">暂无演出特效</div>')}</div>
          <div class="hint lib-hint">常驻演出特效会一直生效，直到清除或切换。点击即可插入当前句。</div>`);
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
      return libSection('layers-now', '当前图层使用预览', rows.length, `<div class="audio-list">${rows.join('')}</div>
        <div class="hint lib-hint">图层来自当前帧的场景状态（${esc(seg.label)}）。点任意一项可跳到对应剧本行。</div>`);
    }

    return { castHTML, sceneHTML, audioHTML, styleHTML, layersHTML };
  }

  MW.Features.Library.createMaterialPanels = createMaterialPanels;
})();
