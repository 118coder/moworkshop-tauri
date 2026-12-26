/* ============================================================
   摸工坊 · 活样式指南（UI Gallery）
   ?gallery=1 或 ?shot=buttons 时打开。
   页面里所有控件都用应用真实的类名与 DOM 结构渲染，
   跟着当前皮肤 / 明暗实时变化——改 token、换皮肤，这里就是第一现场。
   ============================================================ */
(function () {
  'use strict';
  const q = new URLSearchParams(location.search);

  // ?freeze=1：给截图工具用——关掉过渡和动画，让截图能逐像素复现
  if (q.get('freeze') === '1') {
    const st = document.createElement('style');
    st.id = 'freezeStyle';
    st.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
    document.head.appendChild(st);
  }

  if (q.get('gallery') !== '1' && q.get('preview') !== '1' && q.get('shot') !== 'buttons') return;

  /* ---------------- 小工具 ---------------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const item = (cap, html) => `<div class="g-item">${html}<span class="g-cap">${cap}</span></div>`;

  /* ---------------- 颜色解析 / 对比度 ---------------- */
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });

  function parseColor(str) {
    if (!str || str === 'transparent' || str === 'none') return null;
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = '#000';
    cx.fillStyle = str;
    cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    if (d[3] === 0) return [0, 0, 0, 0];
    return [d[0], d[1], d[2], d[3] / 255];
  }
  function over(top, bottom) {
    const a = top[3] + bottom[3] * (1 - top[3]);
    if (a === 0) return [0, 0, 0, 0];
    return [
      (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / a,
      (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / a,
      (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / a,
      a,
    ];
  }
  function luminance(c) {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function contrast(a, b) {
    const l1 = luminance(a), l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function fmtColor(rgba) {
    if (!rgba) return '无法解析';
    const r = Math.round(rgba[0]), g = Math.round(rgba[1]), b = Math.round(rgba[2]);
    if (rgba[3] >= 0.995) return 'rgb(' + r + ', ' + g + ', ' + b + ')';
    const a = Math.round(rgba[3] * 100) / 100;
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
  }
  function tokenColor(name) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return parseColor(raw);
  }

  /* ---------------- Token 色板分组 ----------------
     第二项是说明：有说明的 token 属于「本来就不当字用」，
     照常显示对比度，但标「非文字色」，不标红。 */
  const KIND_TOKENS = [
    '--kind-dialog', '--kind-narration', '--kind-scene', '--kind-perf',
    '--kind-logic', '--kind-music', '--kind-sfx', '--kind-bg',
    '--kind-fx', '--kind-title', '--kind-dice',
  ];
  const PALETTE_GROUPS = [
    {
      title: '表面',
      items: [
        ['--bg-app', '非文字色'], ['--bg-surface', '非文字色'], ['--bg-sunken', '非文字色'],
        ['--bg-raised', '非文字色'], ['--bg-rail', '非文字色'], ['--bg-inverse', '非文字色'],
      ],
    },
    {
      title: '文字',
      items: [
        ['--fg-1'], ['--fg-2'], ['--fg-3'],
        ['--fg-disabled', '非文字色'], ['--fg-on-accent', '强调色底上的字'],
      ],
    },
    {
      title: '强调',
      items: [['--accent'], ['--accent-2', '非文字色（点缀）'], ['--accent-ink']],
    },
    {
      title: '状态',
      items: [
        ['--ok', '非文字色（图形）'], ['--warn', '非文字色（图形）'],
        ['--danger', '非文字色（图形）'], ['--info', '非文字色（图形）'],
        ['--ok-ink'], ['--warn-ink'], ['--danger-ink'], ['--info-ink'],
      ],
    },
    {
      title: '线条',
      items: [['--line-1', '非文字色'], ['--line-2', '非文字色']],
    },
    {
      title: '分类色',
      items: KIND_TOKENS.map((n) => [n, '非文字色']),
    },
    {
      title: '数据图形',
      items: [['--playhead', '非文字色'], ['--wave', '非文字色']],
    },
    {
      title: '交互罩与淡底',
      items: [
        ['--hover', '非文字色'], ['--press', '非文字色'],
        ['--accent-soft', '非文字色'], ['--accent-2-soft', '非文字色'],
        ['--ok-soft', '非文字色'], ['--warn-soft', '非文字色'],
        ['--danger-soft', '非文字色'], ['--info-soft', '非文字色'],
      ],
    },
  ];

  function toHex(rgba) {
    if (!rgba) return '';
    const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
    const base = '#' + h(rgba[0]) + h(rgba[1]) + h(rgba[2]);
    return rgba[3] >= 0.995 ? base : base + h(rgba[3] * 255);
  }

  const ECHO_REF_PALETTE = [
    ['主强调色（GUI_theme primary）', '#158CBA', '--accent'],
    ['带白字按钮实心蓝（button_press）', '#0E5F80', '--ec-n-solid'],
    ['分类标题栏（GUI_theme warning）', '#FF851B', '--warn'],
    ['左侧导航栏（GUI_theme success）', '#555555', '--bg-rail'],
    ['主列表区域（GUI_theme light）', '#F0F0F0', '--bg-surface'],
    ['检查器/卡片白底（GUI_theme bg）', '#FFFFFF', '--bg-raised'],
    ['边框描边（GUI_theme border）', '#CED4DA', '--line-1'],
  ];

  function collectStyleSnapshot() {
    const st = (window.MW && MW.Skin) ? MW.Skin.state() : { skin: document.documentElement.dataset.skin || 'echo', theme: document.documentElement.dataset.theme || 'light' };
    const rootStyle = getComputedStyle(document.documentElement);
    const echoEl = document.querySelector('#gEchoSpecHost #echoNormal');
    const echoStyle = echoEl ? getComputedStyle(echoEl) : rootStyle;
    const surfaceRaw = tokenColor('--bg-surface');
    const surface = surfaceRaw ? over(surfaceRaw, [255, 255, 255, 1]) : [255, 255, 255, 1];
    const tokens = {};
    const tokenNames = new Set();
    PALETTE_GROUPS.forEach((g) => g.items.forEach(([n]) => tokenNames.add(n)));
    ['--bg-app', '--bg-raised', '--line-1', '--line-2', '--focus', '--fg-rail', '--ec-n-bg', '--ec-n-surface', '--ec-n-fg', '--ec-n-icon-muted', '--ec-n-solid', '--ec-n-on-solid', '--ec-n-headbar-bg', '--ec-n-headbar-fg', '--ec-n-success', '--font-ui', '--font-mono', '--r-1', '--r-2', '--r-3', '--r-4'].forEach((n) => tokenNames.add(n));
    tokenNames.forEach((n) => {
      const raw = (n.startsWith('--ec-n-') ? echoStyle : rootStyle).getPropertyValue(n).trim() || rootStyle.getPropertyValue(n).trim();
      const rgba = parseColor(raw);
      tokens[n] = {
        raw,
        rgb: rgba ? fmtColor(rgba) : null,
        hex: rgba ? toHex(rgba) : null,
        contrastOnSurface: rgba ? Number(contrast(over(rgba, surface), surface).toFixed(2)) : null,
      };
    });
    const valEl = document.querySelector('#gEchoSpecHost .en-row .val');
    const ln1 = document.querySelector('#gEchoSpecHost .rgl-gutter .ln[data-line="1"]');
    const hl = document.querySelector('#gEchoSpecHost .rgl-highlight');
    const rglGap = (ln1 && hl) ? Number((hl.getBoundingClientRect().top + parseFloat(getComputedStyle(hl).paddingTop) - ln1.getBoundingClientRect().top).toFixed(2)) : null;
    return {
      generatedAt: new Date().toISOString(),
      skin: st.skin,
      theme: st.theme,
      viewportWidth: currentVp || 'full',
      rglGutterAlignDiffPx: rglGap,
      inspectorBoxBorder: valEl ? getComputedStyle(valEl).border : null,
      inspectorBoxBg: valEl ? getComputedStyle(valEl).backgroundColor : null,
      echoSevenColors: ECHO_REF_PALETTE.map(([label, targetHex, tok]) => ({
        label, targetHex, token: tok, resolved: tokens[tok] || null,
      })),
      tokens,
    };
  }

  function downloadBlob(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }

  function exportCssTokens() {
    const snap = collectStyleSnapshot();
    const lines = [
      `/* 摸工坊 UI 样式导出 · skin=${snap.skin} theme=${snap.theme} · ${snap.generatedAt} */`,
      ':root {',
    ];
    Object.entries(snap.tokens).forEach(([k, v]) => {
      if (v.raw) lines.push(`  ${k}: ${v.hex || v.raw};${v.hex && v.raw !== v.hex ? ` /* ${v.raw} */` : ''}`);
    });
    lines.push('}');
    downloadBlob(`moworkshop-ui-tokens-${snap.skin}-${snap.theme}.css`, lines.join('\n'), 'text/css;charset=utf-8');
  }

  function exportJsonSpec() {
    const snap = collectStyleSnapshot();
    downloadBlob(`moworkshop-ui-tokens-${snap.skin}-${snap.theme}.json`, JSON.stringify(snap, null, 2), 'application/json;charset=utf-8');
  }

  function exportSpecPng() {
    const snap = collectStyleSnapshot();
    const W = 1400;
    const allTokens = Object.entries(snap.tokens).filter(([, v]) => v.hex);
    const cols = 4;
    const rows = Math.ceil(allTokens.length / cols);
    const H = 370 + rows * 76 + 190;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const bg = snap.tokens['--bg-app']?.hex || '#F2F2F2';
    const surf = snap.tokens['--bg-raised']?.hex || '#FFFFFF';
    const fg = snap.tokens['--fg-1']?.hex || '#4A4A4A';
    const fgDim = snap.tokens['--fg-3']?.hex || '#606060';
    const line = snap.tokens['--line-1']?.hex || '#CED4DA';
    const accent = snap.tokens['--accent']?.hex || '#0088B9';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    // Header band
    ctx.fillStyle = snap.tokens['--bg-rail']?.hex || '#4D4D4D';
    ctx.fillRect(0, 0, W, 92);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 26px "Microsoft YaHei UI", sans-serif';
    ctx.fillText(`摸工坊 UI 样式规范总览 · ${snap.skin.toUpperCase()} (${snap.theme})`, 40, 44);
    ctx.font = '14px Consolas, monospace';
    ctx.fillStyle = '#E6E6E6';
    ctx.fillText(`RGL 行号对齐差: ${snap.rglGutterAlignDiffPx ?? 0}px  |  检查器方框边框: ${snap.inspectorBoxBorder || 'ok'}  |  ${snap.generatedAt}`, 40, 72);

    // 7-Color Reference Strip
    ctx.fillStyle = fg;
    ctx.font = '700 18px "Microsoft YaHei UI", sans-serif';
    ctx.fillText('回声工坊标准 7 色对照带', 40, 134);
    const cw = (W - 80 - 6 * 12) / 7;
    ECHO_REF_PALETTE.forEach(([label, hex, tok], i) => {
      const x = 40 + i * (cw + 12), y = 152;
      ctx.fillStyle = surf;
      ctx.fillRect(x, y, cw, 118);
      ctx.strokeStyle = line;
      ctx.strokeRect(x, y, cw, 118);
      ctx.fillStyle = hex;
      ctx.fillRect(x + 8, y + 8, cw - 16, 48);
      ctx.strokeRect(x + 8, y + 8, cw - 16, 48);
      ctx.fillStyle = fg;
      ctx.font = '600 12px "Microsoft YaHei UI", sans-serif';
      ctx.fillText(label.slice(0, 12), x + 8, y + 76);
      ctx.font = '12px Consolas, monospace';
      ctx.fillStyle = accent;
      ctx.fillText(`目标 ${hex}`, x + 8, y + 94);
      ctx.fillStyle = fgDim;
      ctx.fillText(`实测 ${snap.tokens[tok]?.hex || '-'}`, x + 8, y + 110);
    });

    // Inspector Box + Line Align Specimen Card
    const sy = 290;
    ctx.fillStyle = surf;
    ctx.fillRect(40, sy, W - 80, 148);
    ctx.strokeStyle = line;
    ctx.strokeRect(40, sy, W - 80, 148);
    ctx.fillStyle = accent;
    ctx.font = '700 16px "Microsoft YaHei UI", sans-serif';
    ctx.fillText('核心结构基准（检查器带框属性值 + 源码行号对齐）', 60, sy + 30);
    // Framed Box specimen
    ctx.fillStyle = fg;
    ctx.font = '13px "Microsoft YaHei UI", sans-serif';
    ctx.fillText('角色名', 60, sy + 68);
    ctx.fillStyle = surf;
    ctx.fillRect(140, sy + 48, 280, 28);
    ctx.strokeStyle = line;
    ctx.strokeRect(140, sy + 48, 280, 28);
    ctx.fillStyle = fg;
    ctx.font = '13px Consolas, monospace';
    ctx.fillText('符识', 150, sy + 67);
    ctx.fillStyle = accent;
    ctx.fillRect(430, sy + 48, 66, 28);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('重命名', 443, sy + 67);
    ctx.fillStyle = '#FF851B';
    ctx.fillRect(60, sy + 92, 436, 30);
    ctx.fillStyle = '#000000';
    ctx.font = '700 13px "Microsoft YaHei UI", sans-serif';
    ctx.fillText('▼ 角色配置              总表   新增+', 74, sy + 112);

    // RGL sample
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(560, sy + 48, 760, 76);
    ctx.strokeStyle = line;
    ctx.strokeRect(560, sy + 48, 760, 76);
    ctx.fillStyle = fgDim;
    ctx.font = '12px Consolas, monospace';
    ctx.fillText('133', 574, sy + 72);
    ctx.fillText('134', 574, sy + 94);
    ctx.fillText('135', 574, sy + 116);
    ctx.fillStyle = accent;
    ctx.font = '13px Consolas, monospace';
    ctx.fillText('[旁白,道菲]: 道菲很善解人意地挥挥手…', 616, sy + 72);
    ctx.fillText('[史耐尔]: "确实，小姐您看起来不像是会为了钱发愁的。"', 616, sy + 94);
    ctx.fillText('[旁白,史耐尔]: 吃完饭的史耐尔拿起手帕擦了擦嘴。', 616, sy + 116);

    // Full Token Grid
    const ty = 468;
    ctx.fillStyle = fg;
    ctx.font = '700 18px "Microsoft YaHei UI", sans-serif';
    ctx.fillText(`全量计算 Token 色板（共 ${allTokens.length} 项）`, 40, ty);
    const sw = (W - 80 - (cols - 1) * 12) / cols;
    allTokens.forEach(([name, info], idx) => {
      const col = idx % cols, row = Math.floor(idx / cols);
      const x = 40 + col * (sw + 12), y = ty + 18 + row * 76;
      ctx.fillStyle = surf;
      ctx.fillRect(x, y, sw, 64);
      ctx.strokeStyle = line;
      ctx.strokeRect(x, y, sw, 64);
      ctx.fillStyle = info.hex;
      ctx.fillRect(x + 8, y + 8, 46, 48);
      ctx.strokeRect(x + 8, y + 8, 46, 48);
      ctx.fillStyle = fg;
      ctx.font = '700 13px Consolas, monospace';
      ctx.fillText(name, x + 64, y + 24);
      ctx.font = '12px Consolas, monospace';
      ctx.fillStyle = fgDim;
      ctx.fillText(`${info.hex}  ${info.rgb || ''}`.slice(0, 32), x + 64, y + 42);
      if (info.contrastOnSurface != null) {
        ctx.fillText(`对比度 ${info.contrastOnSurface}`, x + 64, y + 57);
      }
    });

    c.toBlob((blob) => {
      if (blob) downloadBlob(`moworkshop-ui-spec-${snap.skin}-${snap.theme}.png`, blob, 'image/png');
    }, 'image/png');
  }

  let currentVp = 'full';

  /* ---------------- 皮肤 / 明暗切换条 ---------------- */
  function renderBar() {
    const bar = $('#gSwitchbar');
    if (!bar || !window.MW || !window.MW.Skin) return;
    const st = MW.Skin.state();
    const skins = MW.Skin.list();
    bar.innerHTML = `
      <div class="g-switch-group">
        <span class="g-switch-label">皮肤</span>
        <div class="g-skin-list">
          ${skins.map((s) => `<button class="chip ${s.id === st.skin ? 'active' : ''}" data-gskin="${esc(s.id)}" title="${esc(s.desc || '')}"><span class="dot" style="background:${esc(s.accent || 'var(--accent)')}"></span>${esc(s.name || s.id)}</button>`).join('')}
        </div>
      </div>
      <div class="g-switch-group">
        <span class="g-switch-label">明暗</span>
        <div class="seg" role="group" aria-label="明暗切换">
          <button data-gtheme="light" class="${st.themePref === 'light' ? 'active' : ''}">亮</button>
          <button data-gtheme="dark" class="${st.themePref === 'dark' ? 'active' : ''}">暗</button>
          <button data-gtheme="auto" class="${st.themePref === 'auto' ? 'active' : ''}">跟随系统</button>
        </div>
      </div>
      <div class="g-switch-group">
        <span class="g-switch-label">视口</span>
        <div class="seg-mini" role="group" aria-label="视口宽度预设">
          ${[['full', '全宽'], ['1600', '1600'], ['1280', '1280'], ['1100', '1100'], ['960', '960']].map(([v, t]) =>
            `<button data-gvp="${v}" class="${currentVp === v ? 'active' : ''}">${t}</button>`).join('')}
        </div>
      </div>
      <div class="g-export-group">
        <button class="btn small primary" id="gExportPng" type="button">${icon('download')}导出规范图 PNG</button>
        <button class="btn small" id="gExportCss" type="button">导出 CSS</button>
        <button class="btn small" id="gExportJson" type="button">导出 JSON</button>
        <a class="btn small ghost" href="./">返回工作台</a>
      </div>`;
  }

  function renderSub() {
    const sub = $('#gSub');
    if (!sub || !window.MW || !window.MW.Skin) return;
    const st = MW.Skin.state();
    const skin = MW.Skin.list().find((s) => s.id === st.skin);
    sub.textContent = `当前皮肤：${skin ? skin.name : st.skin} · 明暗：${st.theme === 'dark' ? '暗' : '亮'}${st.themePref === 'auto' ? '（跟随系统）' : ''}`;
  }

  /* ---------------- 色板渲染 ---------------- */
  function renderPalette() {
    const host = $('#gPalette');
    if (!host) return;
    const surfaceRaw = tokenColor('--bg-surface');
    const surface = surfaceRaw ? over(surfaceRaw, [255, 255, 255, 1]) : [255, 255, 255, 1];

    host.innerHTML = PALETTE_GROUPS.map((group) => {
      const cards = group.items.map(([name, note]) => {
        const rgba = tokenColor(name);
        const ratio = rgba ? contrast(over(rgba, surface), surface) : null;
        const low = ratio != null && ratio < 4.5 && !note;
        const ratioText = ratio == null ? '对比度 —' : '对比度 ' + ratio.toFixed(2) + (low ? '（低于 4.5）' : '');
        return `<div class="g-swatch${low ? ' is-low' : ''}">
          <span class="g-swatch-color" style="background:var(${name})"></span>
          <span class="g-swatch-name">${name}</span>
          <span class="g-swatch-val">${fmtColor(rgba)}</span>
          <span class="g-swatch-ratio">${ratioText}${note ? ` · <span class="g-nontext">${note}</span>` : ''}</span>
        </div>`;
      }).join('');
      return `<div class="g-palette-group">
        <div class="g-palette-title">${group.title}<span class="g-palette-count">${group.items.length} 个</span></div>
        <div class="g-swatch-grid">${cards}</div>
      </div>`;
    }).join('');
  }

  /* ---------------- 页面主体 ---------------- */
  function pageHTML() {
    const kinds = KIND_TOKENS.map((n) => `<div class="g-kind"><span class="g-kind-color" style="background:var(${n})"></span><span class="g-kind-name">${n}</span></div>`).join('');

    return `
    <header class="g-head">
      <div class="g-brand">
        <img class="g-logo" src="assets/moworkshop-echo-m.png" alt="摸工坊" draggable="false">
        <div class="g-title-wrap">
          <h1 class="g-title">摸工坊 · 活样式指南</h1>
          <span class="g-sub" id="gSub">读取当前皮肤…</span>
        </div>
      </div>
      <div class="g-switchbar" id="gSwitchbar"></div>
    </header>

    <div class="g-body">

      <section class="g-sec" id="gEchoSpecHost">
        <div class="g-sec-head">
          <h2 class="g-sec-title">00 回声工坊基准标本 · 真实色板 / 方框 / 行号对齐实测</h2>
          <p class="g-sec-desc">用应用真实 DOM 类名渲染导航栏（<code>#555555</code>）、工具栏（<code>#158CBA / #0E5F80</code>）、分类条（<code>#FF851B</code>）、列表（<code>#F0F0F0 / #555555</code>）、检查器方框与源码行号对齐框，供未来重构对照或一键导出。</p>
        </div>
        <div class="g-meta-bar">
          <span class="badge g-status-pill" id="gRglDelta">行号对齐检测中…</span>
          <span class="badge soft" id="gBoxMetric">方框样式检测中…</span>
        </div>
        <div class="g-echo-specimen" data-mode="normal">
          <aside class="echo-rail">
            <button class="rail-btn active" type="button" aria-label="素材">${icon('layers')}</button>
            <button class="rail-btn" type="button" aria-label="代码">${icon('code')}</button>
            <button class="rail-btn" type="button" aria-label="设置">${icon('settings')}</button>
          </aside>
          <div id="echoNormal">
            <aside class="en-left">
              <div class="en-left-tools">
                <button type="button" aria-label="保存">${icon('save')}</button>
                <button type="button" aria-label="设置">${icon('settings')}</button>
                <button type="button" aria-label="导入">${icon('import')}</button>
                <button type="button" aria-label="导出">${icon('export')}</button>
              </div>
              <div class="en-sec">
                <div class="en-sec-head"><i>${icon('chevron-down')}</i>媒体库</div>
                <div class="en-typelist">
                  <button class="en-type" type="button">${icon('pin')}<span>位置</span><em>(Pos)</em><i class="c">3</i></button>
                  <button class="en-type active" type="button">${icon('user')}<span>立绘</span><em>(Animation)</em><i class="c">52</i></button>
                </div>
              </div>
              <div class="en-sec">
                <div class="en-sec-head"><i>${icon('chevron-down')}</i>角色配置<button class="add" type="button">总表</button><button class="add" type="button">新增+</button></div>
                <div class="en-chars">
                  <button class="en-char" type="button"><span class="dot" style="--dot:#a690e0"></span><span class="nm">萨琪</span><i class="sub">7</i></button>
                  <button class="en-char active" type="button"><span class="dot" style="--dot:#2fbfde"></span><span class="nm">符识</span><i class="sub">7</i></button>
                </div>
              </div>
            </aside>
            <div class="en-right-demo">
              <div class="en-props">
                <div class="en-group">
                  <div class="en-group-head">角色</div>
                  <div class="en-row"><label>角色名</label><div class="val" data-val-act="renameChar">符识</div><button class="mini" type="button">重命名</button></div>
                  <div class="en-row"><label>语音 Voice</label><div class="val" data-val-act="voice">Azure::zh-CN-YunjieNeural</div><button class="mini" type="button">选择</button></div>
                  <div class="en-row"><label>语速 SpeechRate</label><div class="val num" data-val-act="num:SpeechRate">0</div><button class="mini" type="button">数值</button></div>
                </div>
              </div>
              <div class="rgl-editor">
                <div class="rgl-gutter"><div class="ln" data-line="1">133</div><div class="ln active" data-line="2">134</div><div class="ln" data-line="3">135</div></div>
                <div class="rgl-area">
                  <pre class="rgl-highlight">[旁白,道菲]: 道菲很善解人意地挥挥手，对于积分换算…
[史耐尔]: “确实，小姐您看起来不像是会为了钱发愁的样子。”
[旁白,史耐尔]: 吃完饭的史耐尔拿起手帕擦了擦嘴。</pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">01 按钮 · Button</h2>
          <p class="g-sec-desc">文字按钮用在弹窗底栏、检查器和工具栏。默认是轻底按钮，<code>.primary</code> 是每个区域唯一的主操作（悬停会加深底色并带一层强调色投影），<code>.ghost</code> 是次操作，<code>.danger</code> 只给删除类操作，<code>.small</code> 是紧凑尺寸。</p>
        </div>
        <div class="g-demo g-row">
          ${item('默认 .btn', `<button class="btn">取消</button>`)}
          ${item('.btn.primary', `<button class="btn primary">${icon('export')}导出</button>`)}
          ${item('.btn.ghost', `<button class="btn ghost">取消</button>`)}
          ${item('.btn.danger', `<button class="btn danger">${icon('trash')}删除</button>`)}
          ${item('.btn.small', `<button class="btn small">${icon('plus')}加台词</button>`)}
          ${item('禁用', `<button class="btn" disabled>不可用</button>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">02 图标按钮 · Icon Button</h2>
          <p class="g-sec-desc">图标按钮用在面板标题条、走带和工具栏；<code>.active</code> 是选中态（淡强调底）。<code>.ai-btn</code> 是 AI 助手的胶囊按钮，<code>.play-btn</code> 是走带里唯一的圆形实心键（这里按应用里的 32px 小号显示）。</p>
        </div>
        <div class="g-demo g-row">
          ${item('.icon-btn 默认', `<button class="icon-btn" aria-label="设置">${icon('settings')}</button>`)}
          ${item('.icon-btn.active', `<button class="icon-btn active" aria-label="历史记录">${icon('clock')}</button>`)}
          ${item('.icon-btn 禁用', `<button class="icon-btn" disabled aria-label="不可用">${icon('more')}</button>`)}
          ${item('.ai-btn', `<button class="ai-btn">${icon('sparkle')}AI</button>`)}
          ${item('.play-btn（小号）', `<div class="transport">${'<button class="play-btn" aria-label="播放">' + icon('play') + '</button>'}</div>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">03 输入 · Input</h2>
          <p class="g-sec-desc">表单控件：<code>.input</code>、<code>.select</code>、<code>.textarea</code> 都是描边输入框，聚焦时出现一圈强调色光环；数字输入和带搜索图标的输入分别用在检查器与剧本工具栏。</p>
        </div>
        <div class="g-demo g-row">
          ${item('空', `<input class="input" aria-label="空输入">`)}
          ${item('有值', `<input class="input" value="雪夜旧宅">`)}
          ${item('占位文字', `<input class="input" placeholder="输入素材名…">`)}
          ${item('禁用', `<input class="input" value="不可编辑" disabled>`)}
          ${item('聚焦', `<input class="input" value="列车疾驰" data-g-focus>`)}
          ${item('.select', `<select class="select"><option>普通模式</option><option>专业模式</option><option>AVG 模式</option></select>`)}
          ${item('.textarea', `<textarea class="textarea" placeholder="写点备注…">雪夜，旧宅门口。</textarea>`)}
          ${item('数字输入', `<input class="input" type="number" value="24" min="1">`)}
          ${item('带搜索图标的输入', `<div class="script-toolbar g-search-demo"><div class="search"><svg style="width:12px;height:12px;color:var(--fg-3)"><use href="#i-search"/></svg><input class="input" placeholder="筛台词…"></div></div>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">04 开关 / 复选 / 单选 · Toggle</h2>
          <p class="g-sec-desc">开关 <code>.toggle</code> 用 <code>on</code> 类表示打开，开合反馈随当前皮肤的动效节奏；复选和单选沿用系统控件，勾选色跟随语义强调色。</p>
        </div>
        <div class="g-demo g-check-row">
          ${item('关', `<div class="toggle" role="switch" aria-checked="false" aria-label="开关示例（关）"></div>`)}
          ${item('开', `<div class="toggle on" role="switch" aria-checked="true" aria-label="开关示例（开）"></div>`)}
          ${item('复选', `<div class="g-check-row"><label class="g-check"><input type="checkbox" checked> 自动保存</label><label class="g-check"><input type="checkbox"> 字幕烧录</label></div>`)}
          ${item('单选', `<div class="g-check-row"><label class="g-check"><input type="radio" name="g-radio"> 普通</label><label class="g-check"><input type="radio" name="g-radio" checked> 专业</label></div>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">05 滑块 · Range</h2>
          <p class="g-sec-desc">滑块用于音量、不透明度和时间轴缩放。主界面保留紧凑圆钮，弹窗表单按当前皮肤调整握把与轨道尺寸，键盘焦点会明确显示在圆钮上。</p>
        </div>
        <div class="g-demo g-row">
          ${item('普通（紧凑版）', `<div class="g-range"><input type="range" min="0" max="100" value="62"></div>`)}
          ${item('在 .modal 里（表单版）', `<div class="modal g-range-modal"><div class="modal-body"><input type="range" min="0" max="100" value="38"></div></div>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">06 分段控件 · Segmented</h2>
          <p class="g-sec-desc">分段控件是凹陷槽 + 浮起的选中块，2–3 项最常用；<code>.seg-mini</code> 更紧凑；<code>.seg.mode-switch</code> 是顶栏的普通 / 专业 / AVG 模式切换，反馈样式随当前皮肤统一。</p>
        </div>
        <div class="g-demo g-row">
          ${item('.seg · 2 项', `<div class="seg"><button class="active">预览</button><button>全质量</button></div>`)}
          ${item('.seg · 3 项', `<div class="seg"><button class="active">普通</button><button>专业</button><button>AVG</button></div>`)}
          ${item('.seg-mini', `<div class="seg-mini"><button class="active">1×</button><button>2×</button><button>4×</button></div>`)}
          ${item('.seg.mode-switch（顶栏）', `<div class="topbar g-topbar-demo"><div class="seg mode-switch" role="tablist" aria-label="编辑模式"><button data-mode="normal" class="active">普通</button><button data-mode="pro">专业</button><button data-mode="avg">AVG</button></div></div>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">07 页签 · Tabs</h2>
          <p class="g-sec-desc">页签分三类：素材库的 <code>.lib-tab</code>、剧本坞的 <code>.dock-tab</code>、检查器的 <code>.insp-tab</code>。选中的用淡强调底 + 强调色图标。</p>
        </div>
        <div class="g-demo g-row">
          ${item('.lib-tab（选中 / 未选）', `<div class="g-tabset lib-tabs"><button class="lib-tab active">${icon('user')}角色</button><button class="lib-tab">${icon('image')}场景</button></div>`)}
          ${item('.dock-tab（选中 / 未选）', `<div class="g-tabset dock-tabs"><button class="dock-tab active">${icon('bubble')}剧本</button><button class="dock-tab">${icon('code')}源码</button></div>`)}
          ${item('.insp-tab（选中 / 未选）', `<div class="g-tabset insp-tabs"><button class="insp-tab active">${icon('text')}内容</button><button class="insp-tab">${icon('wand')}演出</button></div>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">08 标签与徽章 · Chip / Badge / Kbd</h2>
          <p class="g-sec-desc"><code>.chip</code> 是描边胶囊（<code>.active</code> 为选中），<code>.badge</code> 是方形小徽标（<code>.soft</code> 中性、<code>.warn</code> 警告、<code>.danger</code> 危险），<code>.kbd</code> 是键帽，<code>.divider</code> 是分隔线。</p>
        </div>
        <div class="g-demo g-row">
          ${item('.chip 默认', `<button class="chip"><span class="dot"></span>适应窗口 96%</button>`)}
          ${item('.chip.active', `<button class="chip active"><span class="dot"></span>已选中</button>`)}
          ${item('.badge', `<span class="badge">12</span>`)}
          ${item('.badge.soft', `<span class="badge soft">当前</span>`)}
          ${item('.badge.warn', `<span class="badge warn">注意</span>`)}
          ${item('.badge.danger', `<span class="badge danger">错误</span>`)}
          ${item('.kbd', `<span class="kbd">Ctrl+S</span>`)}
          ${item('.divider', `<div class="divider g-divider"></div>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">09 列表行与卡片 · Rows / Cards</h2>
          <p class="g-sec-desc"><code>.audio-item</code> 是素材库的声音行（波形 + 名称 + 时长），<code>.style-card</code> 是风格包预览卡，<code>.empty</code> 是空状态，<code>.insp-sec</code> 是检查器的属性分组。</p>
        </div>
        <div class="g-demo g-row">
          ${item('.audio-item（BGM）', `<div class="audio-list g-audio-list"><div class="audio-item"><span class="waveform"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span><span class="an">雪夜旧宅 · BGM</span><span class="dur">02:14</span></div></div>`)}
          ${item('.audio-item（SFX，.waveform.is-sfx）', `<div class="audio-list g-audio-list"><div class="audio-item"><span class="waveform is-sfx"><i></i><i></i><i></i><i></i><i></i></span><span class="an">开门 · 吱呀</span><span class="dur">00:03</span></div></div>`)}
          ${item('.style-card（默认 / 选中）', `<div class="style-grid g-style-grid">
            <div class="style-card"><div class="style-preview" style="background:linear-gradient(135deg,#14181d,#7fb3d522)"><div class="bubble-demo" style="background:#f1e9d9;color:#333"></div><div class="face-demo"></div></div><div class="style-meta"><span class="n">墨色电影</span><svg class="check" style="width:11px;height:11px"><use href="#i-check"/></svg></div></div>
            <div class="style-card active"><div class="style-preview" style="background:linear-gradient(135deg,#3a3030,#c97b4a44)"><div class="bubble-demo" style="background:#f1e9d9;color:#333"></div><div class="face-demo"></div></div><div class="style-meta"><span class="n">纸感暖光</span><svg class="check" style="width:11px;height:11px"><use href="#i-check"/></svg></div></div>
          </div>`)}
          ${item('.empty（带 strong 标题）', `<div class="empty g-empty-box"><strong>还没有素材</strong>点右上角「导入」，把背景图拖进来。</div>`)}
          ${item('.insp-sec + .field + .val', `<div class="insp-sec g-insp-box">
            <div class="insp-sec-head"><span class="t">工程</span><span class="tiny">3 项</span></div>
            <div class="field"><label>名称</label><input class="input" value="雪夜旧宅"></div>
            <div class="field-row" style="margin-top:8px">
              <div class="field"><label>宽</label><div class="val">1920</div></div>
              <div class="field"><label>高</label><div class="val">1080</div></div>
            </div>
            <div class="field" style="margin-top:8px"><label>帧率</label><div class="val mono">30 fps</div></div>
          </div>`)}
          ${item('.quote-card（--sp 说话人色）', `<div class="quote-card" style="--sp:#a99bd8"><div class="who">小黑 · 冷淡</div>「这门，今晚不会再开了。」</div>`)}
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">10 文字层级 · Type</h2>
          <p class="g-sec-desc"><code>.tiny</code> 是最小号弱文字（11px，全站下限），<code>.dim</code> 用于次要说明，<code>.hint</code> 用于操作建议；正文默认 <code>--fg-1</code>，次级 <code>--fg-2</code>，弱级 <code>--fg-3</code>。</p>
        </div>
        <div class="g-demo g-type-list">
          <div class="g-type-row"><span class="g-type-name">.tiny</span><span class="tiny">最小号弱文字：状态栏、徽标、辅助说明（11px）</span></div>
          <div class="g-type-row"><span class="g-type-name">.dim</span><span class="dim">次要说明：按钮下方的解释、字段提示</span></div>
          <div class="g-type-row"><span class="g-type-name">.hint</span><span class="hint">操作建议：点背景会在当前句之前插入切换。</span></div>
          <div class="g-type-row"><span class="g-type-name">正文 --fg-1</span><span class="g-type-sample">正文：面板里的主要信息都用 --fg-1。</span></div>
          <div class="g-type-row"><span class="g-type-name">--fg-2</span><span class="dim-2">次文字：按钮、表单标签、列表项。</span></div>
          <div class="g-type-row"><span class="g-type-name">--fg-3</span><span class="dim">弱文字：说明、占位、时间码。</span></div>
        </div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">11 分类色 · Kind Colors</h2>
          <p class="g-sec-desc">内容分类色：时间轴片段、AVG Block、说话人标记都用这 11 个 token 当前景色，淡底由组件用 color-mix 现调。这里直接铺出色块本身。</p>
        </div>
        <div class="g-demo g-kind-grid">${kinds}</div>
      </section>

      <section class="g-sec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">12 浮层 · Overlays</h2>
          <p class="g-sec-desc"><code>.toast</code> 是底部提示（成功 / 警告 / 错误），<code>.ctx-menu</code> 是右键菜单（<code>.is-open</code> 摆开态），统一工具提示会跟随带 <code>data-tip</code> 的按钮，<code>.modal</code> 是弹窗外壳。</p>
        </div>
        <div class="g-overlay-grid">
          <div class="g-overlay-card">
            <span class="g-overlay-title">Toast 提示（成功 / .warn / .err）</span>
            <div class="g-toast-row">
              <div class="g-toast-stage"><div class="toast-root"><div class="toast">${icon('check')}<span>已保存</span></div></div></div>
              <div class="g-toast-stage"><div class="toast-root"><div class="toast warn">${icon('warning')}<span>还没内容</span></div></div></div>
              <div class="g-toast-stage"><div class="toast-root"><div class="toast err">${icon('warning')}<span>保存失败</span></div></div></div>
            </div>
          </div>
          <div class="g-overlay-card">
            <span class="g-overlay-title">右键菜单 .ctx-menu.is-open</span>
            <div class="g-ctx-stage">
              <div class="ctx-menu is-open" style="left:16px;top:16px">
                <button class="ctx-item">${icon('plus')}插入台词<span class="k">Enter</span></button>
                <button class="ctx-item">${icon('copy')}复制这句<span class="k">Ctrl+C</span></button>
                <div class="ctx-sep"></div>
                <button class="ctx-item danger">${icon('trash')}删除这段</button>
              </div>
            </div>
          </div>
          <div class="g-overlay-card g-overlay-wide">
            <span class="g-overlay-title">.ux-tip 滑翔提示</span>
            <div class="g-tip-line">悬停这个按钮试试：<button class="btn small ghost" data-tip="统一工具提示：焦点和悬停都能触发">鼠标放上来</button></div>
          </div>
          <div class="g-overlay-card g-overlay-wide">
            <span class="g-overlay-title">Modal 弹窗外壳（标题 + 正文 + .modal-foot）</span>
            <div class="g-modal-stage">
              <div class="modal-root open">
                <div class="modal">
                  <div class="modal-head">
                    <div class="mh-body">
                      <div class="modal-title" id="gModalTitle">导出工程</div>
                      <div class="modal-sub">渲染清单和素材会打包到一个文件夹。</div>
                    </div>
                    <button class="modal-close" aria-label="关闭">${icon('close')}</button>
                  </div>
                  <div class="modal-body"><p class="g-modal-p">这里是弹窗正文。真实弹窗会在这里放表单、列表或说明文字。</p></div>
                  <div class="modal-foot">
                    <span class="tiny">取消不会动工程</span>
                    <div class="right"><button class="btn ghost">取消</button><button class="btn primary">开始导出</button></div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="g-sec" id="gPaletteSec">
        <div class="g-sec-head">
          <h2 class="g-sec-title">13 Token 色板 · Palette</h2>
          <p class="g-sec-desc">契约里的颜色 token 当前实际取值。色块下方是「把它当文字铺在 <code>--bg-surface</code> 上」的对比度；低于 4.5 标红。本来就不当字用的 token 标「非文字色」，不标红。切换皮肤或明暗会实时重算。</p>
        </div>
        <div class="g-demo" id="gPalette"></div>
      </section>

      <footer class="g-foot">
        <span class="g-foot-note">这一页全部用应用的真实类名渲染；改 token、换皮肤，它会跟着变。</span>
        <button class="btn small ghost" id="gAuditBtn" type="button">审计本页</button>
      </footer>
    </div>`;
  }

  /* ---------------- 挂载 ---------------- */
  function mount() {
    const root = document.createElement('div');
    root.className = 'g-root';
    root.innerHTML = pageHTML();
    document.body.appendChild(root);
    document.title = '摸工坊 · 活样式指南';

    function updateSpecMetrics() {
      const ln1 = $('#gEchoSpecHost .rgl-gutter .ln[data-line="1"]');
      const hl = $('#gEchoSpecHost .rgl-highlight');
      const rglEl = $('#gRglDelta');
      if (ln1 && hl && rglEl) {
        const diff = (hl.getBoundingClientRect().top + parseFloat(getComputedStyle(hl).paddingTop)) - ln1.getBoundingClientRect().top;
        rglEl.textContent = `行号槽 vs 文本行顶差：${diff.toFixed(1)}px（0px = 严丝合缝）`;
      }
      const valEl = $('#gEchoSpecHost .en-row .val');
      const boxEl = $('#gBoxMetric');
      if (valEl && boxEl) {
        const cs = getComputedStyle(valEl);
        boxEl.textContent = `方框样式：${cs.borderWidth} ${cs.borderStyle} ${cs.borderColor} · 背景 ${cs.backgroundColor}`;
      }
    }

    renderBar();
    renderSub();
    renderPalette();
    requestAnimationFrame(updateSpecMetrics);

    // 聚焦态：把示例输入框真的 focus 起来（截图里能看到聚焦光环）
    const focusDemo = $('[data-g-focus]', root);
    if (focusDemo) setTimeout(() => { try { focusDemo.focus({ preventScroll: true }); } catch (e) { focusDemo.focus(); } }, 120);

    root.addEventListener('click', async (e) => {
      const vpBtn = e.target.closest('[data-gvp]');
      if (vpBtn) {
        currentVp = vpBtn.dataset.gvp;
        const bodyEl = $('.g-body', root);
        if (bodyEl) {
          if (currentVp === 'full') delete bodyEl.dataset.vp;
          else bodyEl.dataset.vp = currentVp;
        }
        renderBar();
        requestAnimationFrame(updateSpecMetrics);
        return;
      }
      if (e.target.closest('#gExportPng')) { exportSpecPng(); return; }
      if (e.target.closest('#gExportCss')) { exportCssTokens(); return; }
      if (e.target.closest('#gExportJson')) { exportJsonSpec(); return; }
      const skinBtn = e.target.closest('[data-gskin]');
      if (skinBtn && window.MW && MW.Skin) {
        await MW.Skin.use(skinBtn.dataset.gskin);
        renderBar();
        renderSub();
        renderPalette();
        requestAnimationFrame(updateSpecMetrics);
        return;
      }
      const themeBtn = e.target.closest('[data-gtheme]');
      if (themeBtn && window.MW && MW.Skin) {
        MW.Skin.setTheme(themeBtn.dataset.gtheme);
        renderBar();
        renderSub();
        setTimeout(() => { renderPalette(); updateSpecMetrics(); }, 0);
        return;
      }
      if (e.target.closest('#gAuditBtn')) {
        const u = new URL(location.href);
        u.searchParams.set('audit', '1');
        location.href = u.toString();
      }
    });

    if (window.MW && MW.Skin) {
      MW.Skin.onChange(() => {
        renderBar();
        renderSub();
        requestAnimationFrame(() => { renderPalette(); updateSpecMetrics(); });
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
