/* 摸工坊 · 舞台渲染（Canvas 2D）
   目标：预览与出片共用同一份场景数据；所有绘制都在 1920×1080 逻辑坐标里完成。 */
(function () {
  'use strict';
  const MW = window.MW;
  const { clamp, esc, fmtTime } = MW;

  const W = 1920, H = 1080;
  /* 纯公式/纯绘制能力由 domain/stage-math.js 与 features/stage/* 提供，stage.js 只负责状态、时序与合成。 */
  const StageDomain = MW.StageDomain;
  const { seeded, smooth, num, mod } = StageDomain;
  const { paintStreet, paintHall, paintStudy, paintWindow, paintVoid, drawWeather } =
    MW.Features.Stage.createBackgroundPainters({ width: W, height: H, seeded });
  const { bubblePath } = MW.Features.Stage.createBubbleGeometry({ width: W });
  // 蒙版/透明导出图层过滤：null = 全部绘制；组级键 bg/am/ams/bb/bbs/subtitle/fx，
  // 逐槽位键 am1..am10 / ams1..ams8 / bbs1..bbs8；值为 false 时不画。
  let activeLayers = null;
  const layerAllowed = (key) => !activeLayers || activeLayers[key] !== false;
  const layerSlotKey = (layer) => {
    const s = String(layer || '').trim();
    if (!s || s === 'Bb') return '';
    if (s === 'AmS') return 'ams1';
    if (s === 'BbS') return 'bbs1';
    return s.toLowerCase();
  };
  const layerAllowedFor = (group, layer) => {
    if (!layerAllowed(group)) return false;
    if (!activeLayers) return true;
    const key = layerSlotKey(layer);
    return !key || activeLayers[key] !== false;
  };
  // 内核真值：立绘槽位 Am1…Am10 / AmS1…AmS8，气泡 Bb / BbS1…BbS8；旧编译产物按 persistent/slot 回退。
  const spriteLayer = (sp) => (MW.EchoOrder?.spriteLayer ? MW.EchoOrder.spriteLayer(sp)
    : (String(sp && sp.layer || '').trim() || (sp && sp.persistent ? 'AmS' + ((Number(sp && sp.slot) || 0) + 1) : 'Am' + ((Number(sp && sp.slot) || 0) + 1))));
  const bubbleLayer = (b) => (MW.EchoOrder?.bubbleLayer ? MW.EchoOrder.bubbleLayer(b)
    : (String(b && b.layer || '').trim() || (b && b.persistent ? 'BbS' + ((Number(b && b.slot) || 0) + 1) : 'Bb')));
  const isActorLayer = (k) => (MW.EchoOrder?.isActorLayer ? MW.EchoOrder.isActorLayer(k)
    : /^Am(?:[1-9]|10|S[1-8]?)$/.test(String(k || '')));
  const isPersistentActor = (k) => (MW.EchoOrder?.isPersistentActor ? MW.EchoOrder.isPersistentActor(k)
    : /^AmS[1-8]?$/.test(String(k || '')));
  let canvas, ctx, buf, bctx, shell, frameEl;
  let dirty = true;
  let forceFullRes = false, renderScale = 1;
  const targetScale = () => (offline || forceFullRes || MW.S.view?.quality === 'full') ? 1 : 0.5;
  const offline = !!document.getElementById('mwMovie');
  let lastSeg = null, lastLine = -1;
  let rigView = null;
  let staging = null, still = null, collecting = null, retryTimer = 0, warmTimer = 0;
  let visibleImages = new Set();
  const previewStats = { painted: 0, reused: 0, held: 0, reusedBackgrounds: 0 };
  const invalidate = () => { still = null; dirty = true; };
  /* GIF 立绘/背景：像 Spine 一样按项目全局帧取帧，跨句连续，不因下一句从头播放。 */
  const Gif = MW.Features?.Stage?.createGifFrames
    ? MW.Features.Stage.createGifFrames({
        assetURL: MW.assetURL,
        onReady: (url) => { invalidate(); MW.emit?.('asset-loaded', url); },
      })
    : null;


  function curveOffsetAt(obj, t) {
    const cp = obj?.curvePath;
    if (!cp || !Array.isArray(cp.points) || !cp.points.length) return null;
    const idx = clamp(Math.floor(t - (cp.startFrame || 0)), 0, cp.points.length - 1);
    return cp.points[idx];
  }

  const LOOKS = {
    ink:   { sky: ['#0a121c', '#1a232e'], ink: '#e9e3d6', dim: '#5e6b76', accent: '#7fb3d5', warm: '#e4b45f', paper: '#d9d4c7', bars: 0, grain: .18, mono: true },
    noir:  { sky: ['#070b0d', '#11191c'], ink: '#ded9cd', dim: '#525d60', accent: '#e3b35b', warm: '#c9954a', paper: '#c9c4b7', bars: 96, grain: .26, mono: true },
    dawn:  { sky: ['#1b1a22', '#3a3030'], ink: '#f2e8d8', dim: '#7b6d65', accent: '#c97b4a', warm: '#e8b07a', paper: '#efe2cd', bars: 0, grain: .12, mono: false },
    neon:  { sky: ['#0a0714', '#1b0f24'], ink: '#eae3ef', dim: '#5d4d6c', accent: '#e2559a', warm: '#57c9c3', paper: '#ded6e2', bars: 0, grain: .2, mono: false },
    paper: { sky: ['#16130f', '#2a241c'], ink: '#efe6d6', dim: '#7d7161', accent: '#b08968', warm: '#d9b26a', paper: '#e7ddc9', bars: 0, grain: .3, mono: false },
    mono:  { sky: ['#0a0b0d', '#15171a'], ink: '#f4f1e9', dim: '#5f6368', accent: '#8fd1c4', warm: '#e4b45f', paper: '#e9e6de', bars: 0, grain: .06, mono: true },
  };
  const look = () => LOOKS[(MW.S.doc && MW.S.doc.meta.look) || 'ink'] || LOOKS.ink;

  function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  /* ---------------- 初始化 / 尺寸 ---------------- */
  function init() {
    canvas = MW.$('#stageCanvas');
    const alphaOpt = !!MW.S?.movieAlpha;
    ctx = canvas.getContext('2d', { alpha: alphaOpt });
    shell = MW.$('#stageShell');
    frameEl = MW.$('#stageFrame');
    buf = makeCanvas(Math.round(W * targetScale()), Math.round(H * targetScale()));
    bctx = buf.getContext('2d', { alpha: alphaOpt });
    new ResizeObserver(() => resize()).observe(frameEl);
    resize();
    bindStage(); // feature/stage/stage-interaction.js
    MW.on('tick', () => { dirty = true; });
    MW.on('playing', invalidate);
    MW.on('compiled', change => {
      invalidate();
      if (change?.kind !== 'text' && change?.kind !== 'appearance' && change?.kind !== 'same') prepareVideos();
    });
    MW.on('view', resize);
    MW.on('selection', invalidate);
    MW.on('project', resetPreview);
    MW.on('asset-loaded',url=>{if(typeof url==='string'&&url.includes('mwspine_'))invalidate();});
    document.fonts?.addEventListener?.('loadingdone', resetType);
    document.fonts?.ready.then(resetType);
    // 首次预载立绘
    setTimeout(preload, 300);
  }

  function resize() {
    if (!frameEl || !shell) return;
    const pad = MW.S.view.full ? 0 : 4;
    const fitted=MW.Coordinates.fit(Math.max(0,frameEl.clientWidth-pad*2),Math.max(0,frameEl.clientHeight-pad*2),W,H,MW.S.ui.cleanPreview?1:(MW.S.view.zoom??1));
    shell.style.width = fitted.width + 'px';
    shell.style.height = fitted.height + 'px';
    applyShellTransform();
    const z = MW.$('#stageZoom'); if (z) z.textContent = Math.round((MW.S.view.zoom || 1) * 100) + '%';
    const fit = MW.$('#fitChip');
    if(fit){
      const zoom=MW.S.view.zoom||1;
      fit.textContent=zoom===1?'适应':`${Math.round(zoom*100)}% · 适应`;
      fit.title=zoom>1?'局部放大中，点击显示完整画面':'适应窗口，显示完整画面';
    }
    invalidate();
  }

  function resetPreview() {
    clearTimeout(retryTimer); clearTimeout(warmTimer);
    rigView = lastSeg = null;
    resetInteraction();
    resetVideos();
    for (const rec of _customFonts.values()) if (rec.face) document.fonts.delete(rec.face);
    _customFonts.clear(); visibleImages.clear();
    resetAssets();
    Gif?.reset?.();
    resetFrames();
    resetType();
    // 不能把上一部作品的最后一帧带到新工程里。
    if (!offline && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  // 当前画面提交后再预取临近两段。只预热少数直用图，不展开整本素材库。
  function warmNext(seg) {
    clearTimeout(warmTimer);
    if (!seg || offline) return;
    warmTimer = setTimeout(() => {
      if (lastSeg !== seg || imageCacheSize() >= 96) return;
      const tl = MW.S.tl;
      const segs = tl?.segments || [];
      const fps = tl?.fps || 30;
      const keys = new Set();
      // 命令段（切背景/放气泡）常常连续多个 0 帧段，不能只看后面 2 个段索引；
      // 按时间向前看约 6 秒（最多 16 个段），把下一个场景的背景/立绘/气泡图提前加载并解码，
      // 切背景/换气泡时就不会因为现解码大图而停帧再“刷新”。
      const horizon = (seg.end || seg.start || 0) + fps * 6;
      let scanned = 0;
      for (let i = (seg.index || 0) + 1; i < segs.length && scanned < 16; i++) {
        const next = segs[i];
        if (!next) continue;
        if (next.start != null && next.start > horizon) break;
        scanned++;
        const sc = next.scene || {}, bg = sc.background?.key;
        if (bg && (MW.isFilePath(bg) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(bg))) keys.add(bg);
        for (const sp of sc.sprites || []) {
          if (sp.portrait) keys.add(sp.portrait);
          if (sp.spriteMeta) {
            if (sp.spriteMeta.eye) keys.add(sp.spriteMeta.eye);
            if (sp.spriteMeta.mouth) keys.add(sp.spriteMeta.mouth);
          }
          for (const l of sp.layers || []) if (l.portrait) keys.add(l.portrait);
        }
        for (const b of sc.bubbles || []) {
          if (b.image) keys.add(b.image);
          Object.values(b.glyphs || {}).slice(0, 4).forEach((g) => keys.add(g));
        }
      }
      Array.from(keys).slice(0, 16).forEach(preloadAsset);
    }, 0);
  }

  /* ---------------- 素材加载 ---------------- */
  /* ---------------- 气泡 ---------------- */
  // 对齐回声工坊：Text 默认 SourceHanSansCN-Regular（思源黑体），非宋体。
  // @font-face "Source Han Sans CN" 由编辑器和离线页共同加载，不依赖当前皮肤。
  const FONT_STACK = '"Source Han Sans CN","Noto Sans SC","Microsoft YaHei",sans-serif';
  const CJK_START = /^[，。、！？；：」』】）〉》”’…—～,.!?;:)\]]/;
  // 玩家在 Text 媒体里填的自定义 fontfile（Main_Text/Header_Text）经内核带出到 b.font / h.font。
  // 用 FontFace 动态加载，加载完成 emit asset-loaded 触发重绘；返回可放进 g.font 的字体族栈。
  const _customFonts = new Map(); // path -> { family, url, state, loading, metrics }
  const _metricsByFamily = new Map(); // font-family stack -> FontMetrics
  let defaultMetricsLoading = null;
  function loadFontMetrics(url, familyKey, assign) {
    if (!MW.FontMetrics || typeof fetch !== 'function' || !url) return Promise.resolve();
    return fetch(url, { cache: 'force-cache' }).then((r) => (r.ok ? r.arrayBuffer() : null)).then((buf) => {
      const metrics = buf ? MW.FontMetrics.parse(buf) : null;
      if (metrics) { assign(metrics); _metricsByFamily.set(familyKey, metrics); }
    }).catch(() => {});
  }
  // 内置思源黑体同样解析字体文件：与回声 SDL_ttf/FreeType 的 hhea 上伸部同源（不依赖 Canvas 的 win 度量）。
  if (MW.FontMetrics && typeof fetch === 'function') {
    defaultMetricsLoading = loadFontMetrics('skins/echo/fonts/SourceHanSansCN-Regular.otf', FONT_STACK, () => {
      resetType(); invalidate(); MW.emit?.('asset-loaded', '');
    });
  }
  function customFontFamily(path) {
    if (!path || MW.isBuiltinMedia?.(path)) return FONT_STACK;
    const key = String(path);
    // 回声工坊 Text/RichText 的默认字体路径就是随包的思源黑体，直接走内置字体栈（不请求不存在的素材文件）。
    if (/^(?:\.\/|\/)?(?:assets\/)?SourceHanSansCN-Regular\.otf$/i.test(key.replace(/\\/g, '/'))) return FONT_STACK;
    let rec = _customFonts.get(key);
    if (!rec) {
      let hash = 0; for (let i = 0; i < key.length; i++) hash = ((hash * 33) ^ key.charCodeAt(i)) >>> 0;
      const family = 'mwFont' + hash.toString(36);
      const url = MW.assetURL(key);
      rec = { family, url, state: url ? 'loading' : 'none', metrics: null, loading: null };
      _customFonts.set(key, rec);
      if (url) {
        const familyKey = `"${family}",${FONT_STACK}`;
        const jobs = [loadFontMetrics(url, familyKey, (m) => { rec.metrics = m; })];
        if (typeof FontFace !== 'undefined') {
          try {
            const ff = new FontFace(family, `url("${url}")`);
            jobs.push(ff.load().then((loaded) => {
              if (_customFonts.get(key) !== rec) return;
              document.fonts.add(loaded); rec.face = loaded;
            }));
          } catch (_) { rec.state = 'failed'; }
        }
        if (rec.state !== 'failed') {
          rec.loading = Promise.all(jobs).then(() => {
            if (_customFonts.get(key) !== rec) return;
            rec.state = 'ready'; resetType(); MW.emit('asset-loaded', url);
          }).catch(() => {
            if (_customFonts.get(key) !== rec) return;
            rec.state = 'failed'; invalidate();
          }).finally(() => { rec.loading = null; });
        }
      }
    }
    requireAsset(rec, rec.state === 'loading');
    return rec.state === 'ready' ? `"${rec.family}",${FONT_STACK}` : FONT_STACK;
  }
  function fontOf(size, bold = 400, family, italic = false) { return `${italic?'italic ':''}${bold} ${size}px ${family || FONT_STACK}`; }
  // 回声工坊用 pygame(SDL_ttf/FreeType) 渲染每行文字表面再整块贴到行框顶：
  // 行顶 = mt_pos/ht_pos + 行号*字号*行距，基线 = 行顶 + 字体上伸部(ascent，来自 hhea/OS-2)。
  // 浏览器 Canvas 的 fontBoundingBoxAscent 是 OS/2 win 度量（部分字体比 hhea 大很多），
  // 且不能把行高/2 混进基线；因此优先用 domain/font-metrics.js 解析出的字体文件度量，失败才回退 Canvas。
  function baselineOffset(g, family, size) {
    const m = _metricsByFamily.get(family);
    if (m) return Math.ceil(m.ascent * size - 1e-4);
    g.save(); g.font = fontOf(size, 400, family); g.textBaseline = 'alphabetic';
    const tm = g.measureText('国');
    g.restore();
    const asc = tm.fontBoundingBoxAscent;
    return Number.isFinite(asc) && asc > 0 ? asc : size * 0.88;
  }
  function bubbleFontHeight(g, family, size) {
    const m = _metricsByFamily.get(family);
    if (m) return Math.ceil((m.ascent + m.descent) * size - 1e-4);
    return Math.ceil(size * 1.2);
  }

  // 排版与逐字显示分开。按不可变 spans 的身份复用，最多保留六个缩放试排宽度。
  let layouts = new WeakMap();
  const richLabels = new Map();
  function resetType() {
    layouts = new WeakMap(); fontCenters.clear(); richLabels.clear(); resetBackdrop(); invalidate();
  }
  function labelSpans(text) {
    if (richLabels.has(text)) return richLabels.get(text);
    const result = MW.parseRich(text);
    if (richLabels.size >= 256) richLabels.delete(richLabels.keys().next().value);
    richLabels.set(text, result);
    return result;
  }
  function layoutText(g, spans, fontSize, maxW, maxChars, glyphScale = 1, family, wrapMode = 'width', forceManual = false) {
    let cache = layouts.get(spans);
    if (!cache) { cache = new Map(); layouts.set(spans, cache); }
    const key = `${fontSize}/${maxW}/${maxChars}/${glyphScale}/${family || FONT_STACK}/${wrapMode}/${forceManual ? 1 : 0}`;
    const hit = cache.get(key);
    if (hit) { if (hit.font) g.font = hit.font; return hit.lines; }
    const chars = [];
    const manual=spans.some(s=>s.text.includes('\n'));
    spans.forEach((sp) => {
      const fs = sp.fs || sp.font_size || fontSize;
      const bold = sp.bold ? 700 : 400;
      if (sp.icon) {
        const iw = fs * (glyphScale || 1);
        chars.push({ ch: sp.text || '\u3000', w: iw, style: sp, size: fs, bold, icon: sp.icon, iw });
        return;
      }
      g.font = fontOf(fs, bold, family, sp.italic);
      for (const ch of sp.text) {
        chars.push({ ch, w: g.measureText(ch).width, style: sp, size: fs, bold });
      }
    });
    const lines = [];
    let line = { chars: [], width: 0 };
    // 严格对齐文本媒体/气泡预览的排版规则：手动换行优先；自动换行按 line_limit 单行字数
    // （图标占 1 字）与字符像素宽度截断，整行填满再换行，不做行尾均分或标点悬挂。
    const pushLine = () => { lines.push(line); line = { chars: [], width: 0 }; };
    if (wrapMode === 'echoPlain' || wrapMode === 'echoRich') {
      // 回声工坊气泡（Text.draw / RichText.draw）：自动换行只按 line_limit 单行字数，
      // 纯文本执行标点避头尾（domain/echo-text.js），不按像素宽度二次折行，避免提前换行/多出尾部标点行。
      const rows = MW.EchoText ? MW.EchoText.lines(chars, maxChars, wrapMode === 'echoRich' ? 'rich' : 'plain', forceManual) : null;
      if (rows) {
        for (const row of rows) lines.push({ chars: row.chars, width: row.chars.reduce((w, c) => w + c.w, 0) });
      } else {
        for (let i = 0; i < chars.length; i++) {
          const c = chars[i];
          if (c.ch === '\n') { pushLine(); continue; }
          const hard = maxChars && line.chars.length >= maxChars;
          if (!manual && hard && line.chars.length) pushLine();
          line.chars.push(c); line.width += c.w;
        }
        if (line.chars.length) pushLine();
      }
    } else {
      for (let i = 0; i < chars.length; i++) {
        const c = chars[i];
        if (c.ch === '\n') { pushLine(); continue; }
        const hard = maxChars && line.chars.length >= maxChars;
        const over = maxW && line.width + c.w > maxW + 0.01;
        if (!manual && (hard || over) && line.chars.length) pushLine();
        line.chars.push(c); line.width += c.w;
      }
      if (line.chars.length) pushLine();
    }
    if (cache.size >= 6) cache.delete(cache.keys().next().value);
    cache.set(key, { lines, font: spans.some(sp => !sp.icon) ? g.font : null });
    return lines;
  }

  function withAlphaColor(color, factor) {
    const k = clamp(Number(factor), 0, 1);
    const s = String(color == null ? '' : color).trim();
    let m = /^rgba\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\)$/i.exec(s);
    if (m) return `rgba(${m[1]},${m[2]},${m[3]},${clamp((parseFloat(m[4]) || 0) * k, 0, 1)})`;
    m = /^rgb\(\s*([^,]+),\s*([^,]+),\s*([^)]+)\)$/i.exec(s);
    if (m) return `rgba(${m[1]},${m[2]},${m[3]},${k})`;
    m = /^#([0-9a-f]{6})$/i.exec(s);
    if (m) { const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${k})`; }
    m = /^#([0-9a-f]{3})$/i.exec(s);
    if (m) { const h = m[1].split('').map((c) => c + c).join(''); const n = parseInt(h, 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${k})`; }
    return s;
  }

  function drawRichChars(g, line, x, y, revealed, totalBefore, opts = {}) {
    let idx = totalBefore;
    const appearance = opts.textStyle || {};
    for (const c of line.chars) {
      const i = idx++;
      if (revealed != null && i >= revealed) break;
      let ox = 0, oy = 0, alpha = 1;
      if (opts.emerge) { ox = (1 - opts.emerge) * (c.w * 1.5); alpha = opts.emerge; }
      if (opts.shake) { ox += Math.sin(i * 1.7 + (opts.t || 0) * .4) * opts.shake; oy += Math.cos(i * 2.3 + (opts.t || 0) * .35) * opts.shake * .6; }
      g.save();
      g.globalAlpha *= alpha;
      const blend = appearance.blend;
      if (blend && blend !== 'source-over') { try { g.globalCompositeOperation = blend; } catch (_) {} }
      const opacityScale = appearance.opacity == null ? 1 : clamp((+appearance.opacity || 0) / 100, 0, 1);
      g.globalAlpha *= opacityScale;
      if (c.icon) {
        const ic = portraitImg(c.icon);
        const s = c.iw || c.size;
        if (opacityScale > 0) {
          if (ic) g.drawImage(ic, x + ox, y + oy - s * 0.85, s, s);
          else { g.font = fontOf(c.size, c.bold, opts.family, c.style.italic); g.fillStyle = opts.color || '#221E1A'; g.fillText('◆', x + ox, y + oy); }
        }
        g.restore();
        x += c.w;
        continue;
      }
      g.font = fontOf(c.size, c.bold, opts.family, c.style.italic);
      // 图片气泡并不表示文字有阴影；只有混合选项显式开启投影时才设置 canvas shadow。
      g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetX = 0; g.shadowOffsetY = 0;
      if (c.style.bg && opacityScale > 0) { g.fillStyle = c.style.bg; g.fillRect(x + ox - 1, y - c.size * .82 + oy, c.w + 2, c.size * 1.1); }
      if (opacityScale <= 0) { g.restore(); x += c.w; continue; }
      const fillColor = c.style.fg || opts.color || '#221E1A';
      // 多重描边按宽度从外向內排序；没有 fx_strokes 时沿用旧的单描边字段。
      const rawStrokes = Array.isArray(appearance.strokes) && appearance.strokes.length
        ? appearance.strokes
        : (appearance.strokeWidth > 0 ? [{ color: appearance.strokeColor, width: appearance.strokeWidth, dx: appearance.dx || 0, dy: appearance.dy || 0, opacity: 100 }] : []);
      const strokes = rawStrokes.filter((st) => (+st.width || 0) > 0).sort((a, b) => (+b.width || 0) - (+a.width || 0));
      // 外发光：先画在字形/描边后面，随后被描边与文字本体覆盖中心，只留外圈光晕。
      const glow = appearance.glow;
      const glowSize = +((glow && glow.size) || 0);
      const glowOpacity = glow ? clamp((glow.opacity == null ? 100 : +glow.opacity) / 100, 0, 1) : 0;
      if (glow && glowSize > 0 && glowOpacity > 0) {
        g.save();
        g.globalAlpha *= glowOpacity;
        g.shadowColor = glow.color; g.shadowBlur = glowSize;
        g.lineJoin = 'round'; g.miterLimit = 2;
        g.lineWidth = Math.max(1, glowSize * .35); g.strokeStyle = glow.color;
        g.strokeText(c.ch, x + ox, y + oy);
        g.restore();
      }
      // 投影：投影不透明度通过调整 shadowColor 的 alpha 实现，不再重复画一遍字。
      const shade = appearance.shadow;
      const shadeOn = !!(shade && (Math.abs(+shade.dx || 0) > .001 || Math.abs(+shade.dy || 0) > .001 || (+shade.blur || 0) > .001));
      const shadeOpacity = shade ? clamp((shade.opacity == null ? 100 : +shade.opacity) / 100, 0, 1) : 0;
      const shadowStyle = shadeOn && shadeOpacity > 0 ? {
        color: withAlphaColor(shade.color, shadeOpacity),
        blur: Math.max(0, +shade.blur || 0),
        dx: +shade.dx || 0,
        dy: +shade.dy || 0,
      } : null;
      let filled = false;
      if (strokes.length) {
        // 用最外层描边的轮廓投影：既包含描边整体形状，又避免挖空或重复填字导致半透明变深。
        const outer = strokes[0];
        g.save();
        if (shadowStyle) {
          g.shadowColor = shadowStyle.color; g.shadowBlur = shadowStyle.blur;
          g.shadowOffsetX = shadowStyle.dx; g.shadowOffsetY = shadowStyle.dy;
        }
        g.globalAlpha *= clamp((outer.opacity == null ? 100 : +outer.opacity) / 100, 0, 1);
        g.lineJoin = 'round'; g.miterLimit = 2;
        g.lineWidth = (+outer.width || 0) * 2; g.strokeStyle = outer.color;
        g.strokeText(c.ch, x + ox + (+outer.dx || 0), y + oy + (+outer.dy || 0));
        g.restore();
        for (let si = 1; si < strokes.length; si++) {
          const st = strokes[si];
          g.save();
          g.globalAlpha *= clamp((st.opacity == null ? 100 : +st.opacity) / 100, 0, 1);
          g.lineJoin = 'round'; g.miterLimit = 2;
          g.lineWidth = (+st.width || 0) * 2; g.strokeStyle = st.color;
          g.strokeText(c.ch, x + ox + (+st.dx || 0), y + oy + (+st.dy || 0));
          g.restore();
        }
      } else if (shadowStyle) {
        // 没有描边时，投影挂在文字本体上；fillText 只调用一次（投影和字形同时落在画布上）。
        g.save();
        g.shadowColor = shadowStyle.color; g.shadowBlur = shadowStyle.blur;
        g.shadowOffsetX = shadowStyle.dx; g.shadowOffsetY = shadowStyle.dy;
        g.fillStyle = fillColor; g.fillText(c.ch, x + ox, y + oy);
        g.restore();
        filled = true;
      }
      if (!filled) { g.fillStyle = fillColor; g.fillText(c.ch, x + ox, y + oy); }
      if (c.style.underline) { g.strokeStyle = fillColor; g.lineWidth = Math.max(1, c.size * .04); g.beginPath(); g.moveTo(x + ox, y + 4); g.lineTo(x + ox + c.w, y + 4); g.stroke(); }
      if (c.style.strike) { g.strokeStyle = fillColor; g.lineWidth = Math.max(1, c.size * .04); g.beginPath(); g.moveTo(x + ox, y - c.size * .3); g.lineTo(x + ox + c.w, y - c.size * .3); g.stroke(); }
      g.restore();
      x += c.w;
    }
    return x;
  }

  // Echo DynamicBubble 九宫切片由 features/stage/bubble-dynamic.js 提供。
  function drawDynamicNineSlice(g, img, dx, dy, lay, fillMode) {
    return BubbleDynamic.drawDynamicNineSlice(g, img, dx, dy, lay, fillMode);
  }
  function drawDynamicBubble(g, b, bImg, seg, pal, t, appear) {
    const lay = dynamicBubbleMetrics(g, b, bImg);
    const isCurrent = !b.persistent && seg?.line === MW.S.selection.line;
    drawDynamicNineSlice(g, bImg, b.x, b.y, lay, b.fillMode || 'stretch');
    g.save();
    g.beginPath(); g.rect(b.x, b.y, lay.W, lay.H); g.clip();
    const start = b.startFrame ?? seg.stmtStart ?? seg.start;
    const totalChars = lay.lines.reduce((n, l) => n + l.chars.length, 0);
    let revealed = null;
    if (proofing || MW.S.playing || t > start) {
      const eFrames = b.effectFrames == null ? 5 : b.effectFrames;
      if (b.effect === 'all') revealed = eFrames <= 0 ? totalChars : (t - start >= eFrames ? totalChars : 0);
      else if (b.effect && b.effect.startsWith('w2w')) {
        const elapsed = t - start - (b.effectDelay || 0);
        revealed = elapsed < 0 ? 0 : Math.floor(elapsed / Math.max(1, eFrames || 5)) + 1;
      } else if (b.effect === 'l2l') {
        const per = Math.max(1, Math.floor((t - start) / Math.max(1, eFrames || 5)));
        revealed = lay.lines.slice(0, per).reduce((n, l) => n + l.chars.length, 0);
      } else revealed = totalChars;
    }
    if (t < start) revealed = 0;
    if (!(b.mainHpStyle && drawHpLabel(g, b.mainHpStyle, b.text, b.x + lay.x1, b.y + lay.y1, b.align || 'left'))) {
      let before = 0;
      for (const row of lay.rows) {
        drawRichChars(g, row.line, b.x + row.x, b.y + row.baseline, revealed, before, {
          color: b.textColor || '#221E1A', textStyle: b.textStyle, family: lay.family,
          emerge: b.effect === 'emerge' ? appear : 0, shake: b.effect === 'shake' ? 1.2 : 0, t,
        });
        before += row.line.chars.length;
      }
    }
    const hd = dynamicHeaderMetrics(g, b, lay);
    if (hd) {
      if (hd.h.hpStyle && drawHpLabel(g, hd.h.hpStyle, hd.h.text, b.x + hd.hx, b.y + hd.hy, hd.h.align || 'left')) {
        // HPLabel 头文本按自身尺寸绘制
      } else {
        drawRichChars(g, hd.line, b.x + hd.hx, b.y + hd.baseline, null, 0, {
          color: hd.h.color || b.headerColor || pal.warm, textStyle: hd.h.textStyle, family: hd.family,
        });
      }
    }
    g.restore();
    if (!proofing && isCurrent && !MW.S.playing && !MW.S.ui.cleanPreview) {
      g.strokeStyle = 'rgba(228,180,95,.85)'; g.lineWidth = 2; g.setLineDash([6, 6]);
      g.strokeRect(b.x - 2, b.y - 2, lay.W + 4, lay.H + 4);
      g.setLineDash([]);
    }
  }

  // 停在对白起始帧时展示完整构图，播放、录制和帧内拖动仍按真实过渡进度。
  const stillLine=(seg,t)=>!proofing&&!MW.S.playing&&!!seg.dialogue&&t===(seg.stmtStart??seg.start);

  /* ---------------- 回声 MotionMethod 逐帧 alpha / 交叉溶解真值 ---------------- */
  // Echo ScriptParser 给 Am(立绘) 与 Bb(气泡) 各自独立的切换方法；旧编译产物缺字段时才回退
  // 到单一 seg.transition。内核新字段：amTransition / bbTransition / placementAm / placementBb /
  // amCross / bbCross（serde camelCase）。
  function hasSeparateDialogTransitions(seg) {
    return !!seg && (seg.amTransition !== undefined || seg.bbTransition !== undefined);
  }
  function dialogLayerTransition(seg, kind) {
    if (!seg) return null;
    if (hasSeparateDialogTransitions(seg)) {
      return kind === 'am' ? (seg.amTransition || null) : (seg.bbTransition || null);
    }
    if (seg.kind !== 'dialog') return null;
    return seg.transition || null;
  }
  // 时间轴只提供时段和模式，随机取帧和批量生成共用 Rust 透明度规则。
  function transitionAlphaAt(tr, t, start, end) {
    return MW.Rules.echoAlpha(tr,t-start,end-start);
  }
  function placementTransitionFor(seg, kind, slot, t) {
    const list = seg && (kind === 'am' ? seg.placementAm : seg.placementBb);
    if (!Array.isArray(list)) return null;
    for (const pt of list) {
      if (!pt || Number(pt.slot) !== Number(slot)) continue;
      if (t >= (pt.start ?? 0) && t < (pt.end ?? 0)) return pt;
    }
    return null;
  }
  function placementAlphaFor(seg, kind, slot, t) {
    const pt = placementTransitionFor(seg, kind, slot, t);
    if (!pt || !pt.transition) return 1;
    if (stillLine(seg, t)) return 1;
    return clamp(transitionAlphaAt(pt.transition, t, pt.start ?? 0, pt.end ?? 0), 0, 1);
  }
  function crossBlendFactors(cross, oldTr, newTr, t) {
    const dur = Math.max(0, Number(cross?.frames) || Number(newTr?.frames) || Number(oldTr?.frames) || 0);
    if (dur <= 0) return { dur: 0, old: 1, new: 1 };
    const k = clamp(Math.floor(t - (cross.start ?? 0)), 0, dur * 2 - 1);
    const oldF = MW.Rules.echoSample(oldTr?.formula || 'linear', 1, 0, dur * 2, k);
    const newF = MW.Rules.echoSample(newTr?.formula || 'linear', 0, 1, dur * 2, k);
    return { dur, old: clamp(oldF, 0, 1), new: clamp(newF, 0, 1) };
  }
  function visibleBubbles(seg,arranged,covered=false,replay=covered?[]:MW.FrameLayout.replay(seg.scene,arranged)) {
    const all=seg.scene?.bubbles||[], d=seg.dialogue;
    const custom=MW.DialogDesign?.current();
    return MW.FrameLayout.bubbles(seg,all.filter(b=>{
      if(b.persistent)return true;
      if(covered||!d||custom)return false;
      if(b.chatHistory!=null){
        const window=b.media?.split(':')[0];
        return !d.speakers?.length||d.speakers.some(s=>s.bubble?.split(':')[0]===window);
      }
      return !d.speakers?.length||b.header===d.speakers[0].name;
    }),arranged,replay,covered);
  }
  // 坐标契约：pos 是底图原点；mt_pos 是行框原点，不是字母基线。
  // 文字使用工程像素。底图 scale、视口缩放和设备像素比都不能再乘到偏移上。
  const fontCenters=new Map();
  function echoWrapModeOf(b){
    const rich=!!(b && (b.isRichText || (b.glyphs && Object.keys(b.glyphs).length)
      || (b.spans||[]).some((s)=>s.icon||s.bold||s.italic||s.underline||s.strike||s.fg||s.bg||s.font_size||s.fs)));
    return rich?'echoRich':'echoPlain';
  }
  function bubblePlan(g,b){
    const fontSize = b.fontSize || 34;
    const imageMode=!!(b.image&&!MW.isBuiltinMedia?.(b.image));
    const noBox = b.shape === 'none' && !imageMode;
    const customMargins = imageMode || noBox;
    const margin = customMargins ? 0 : Math.min(b.w * .08, b.persistent ? 16 : 36);
    const padY = customMargins ? 0 : Math.min(b.h * .12, b.persistent ? 9 : 20);
    const origin = customMargins && MW.Coordinates.textOrigin(b);
    let left = customMargins ? origin.x : margin;
    const echoBoxW = (customMargins && b.lineLimit > 0) ? fontSize * b.lineLimit : 0;
    if (b.align === 'right' && echoBoxW <= 0) left = Math.min(left, Math.max(margin, b.w - margin - (Array.from(b.text).length + 1) * fontSize));
    const innerW = echoBoxW > 0 ? echoBoxW : Math.max(1, b.w - left - margin);
    const top = customMargins ? origin.y : padY;
    const available = Math.max(1, b.h - top - padY);
    const family=customFontFamily(b.font), angle=(b.textRotate||0)*Math.PI/180;
    const ld=customMargins?(b.lineDistance>0?b.lineDistance:1.5):clamp(b.lineDistance||1.42,b.persistent?1.32:1.42,2.5);
    let scale=1,lines,heights,totalH;
    const wrapMode=customMargins?echoWrapModeOf(b):'width';
    for(let pass=0;pass<6;pass++){
      lines=layoutText(g,MW.displaySpans(b),fontSize,innerW/scale,b.lineLimit||0,b.glyphScale||1,family,wrapMode,typeof b.text==='string'&&b.text.startsWith('^'));
      heights=lines.map(l=>(customMargins?fontSize:Math.max(fontSize,...l.chars.map(c=>c.size)))*ld);
      totalH=heights.reduce((a,h)=>a+h,0);
      if(customMargins)break;
      const fit=Math.min(available/Math.max(1,totalH),innerW/Math.max(1,...lines.map(l=>l.width)));
      if(fit>=scale)break;
      scale=pass===5?fit:Math.sqrt(fit*scale);
    }
    const spare=(b.lineNumEst||lines.length)*fontSize*ld-totalH;
    const vShift=!customMargins?(available-totalH*scale)/2:b.verticalAlign==='center'?Math.floor(spare/2):b.verticalAlign==='bottom'?spare:0;
    let y=vShift/scale;
    const rows=lines.map((line,i)=>{
      const h=heights[i],free=innerW/scale-line.width;
      const x=b.align==='right'?free:b.align==='center'?(customMargins?Math.floor(free/2):free/2):0;
      const size=customMargins?Math.max(fontSize,...line.chars.map(c=>c.size)):fontSize;
      const row={line,x,y,h,baseline:y+(customMargins?baselineOffset(g,family,size):h*.72)};
      y+=h;return row;
    });
    return {rows,lines,angle,left,top,scale,innerW,available,totalH,vShift,fontSize,customMargins,family};
  }
  function headerBubble(h,b){
    const fs=h.fontSize||b.headerFontSize||42;
    return {shape:'none',fontSize:fs,font:h.font||b.font,lineLimit:h.lineLimit||0,lineDistance:1.5,
      w:Math.max(1,b.w-(h.x||0)-12),h:b.h,align:h.align||'left',text:h.text||'',font:h.font||'',spans:labelSpans(h.text||'')};
  }
  function drawBubble(g, b, seg, pal, t, alphaOverride) {
    const isCurrent = !b.persistent && seg.line === MW.S.selection.line;
    const start=b.startFrame??seg.stmtStart??seg.start;
    const lineStart=seg.stmtStart??seg.start, lineEnd=seg.stmtEnd??seg.end;
    let p = 1;
    if (b.persistent) {
      p = placementAlphaFor(seg, 'bb', Number(b.slot) || 0, t);
    } else if (stillLine(seg,t)) {
      p = 1;
    } else if (dialogLayerTransition(seg, 'bb') && (dialogLayerTransition(seg, 'bb').frames || 0) > 0) {
      p = transitionAlphaAt(dialogLayerTransition(seg, 'bb'), t, lineStart, lineEnd);
    } else if (!hasSeparateDialogTransitions(seg) && seg.transition?.frames > 0) {
      // 旧编译产物回退：保持原线性淡入行为。
      p = clamp((t-start)/Math.max(1, seg.transition.frames), 0, 1);
    }
    // 互动对话里切角色时每句都是新气泡，淡入会造成「对话框狂切/闪烁」。
    // 互动段禁用气泡淡入，气泡稳定显示；是否更换气泡由剧本/玩家决定，不由淡入动画干扰。
    const hasInteractive = !!(seg.scene?.sprites||[]).some((s)=>s.interactive);
    const appear = alphaOverride != null
      ? clamp(alphaOverride, 0, 1)
      : ((!hasInteractive) ? clamp(p, 0, 1) : 1);
    if(b.chatHistory!=null&&(MW.S.tl?.chatWindows?.[b.chatHistory]||b.chatData)){
      drawChatWindow(g,b,seg,pal,t,appear);
      return;
    }
    const imageMode = !!(b.image && !MW.isBuiltinMedia?.(b.image));
    // 透明底气泡(shape=none)绝不画旁白字幕渐变，只保留文本。
    const caption = b.caption && !imageMode && b.shape !== 'none';
    const radius = caption ? 6 : b.shape === 'sharp' ? 3 : 18;
    const tailSize = 26;
    g.save();
    g.globalAlpha = appear * (b.alpha == null ? 1 : b.alpha / 100);
    for (const { c, p, lt } of liveCues(seg, t)) {
      if (c.kind === 'act' && c.id === 'act.shake' && c.params?.box === '1') {
        const amp = num(c.params.amp, 10) * (1 - p);
        g.translate((seeded(lt, 41) - 0.5) * 2 * amp, (seeded(lt, 42) - 0.5) * 2 * amp);
      }
    }
    g.textBaseline = 'alphabetic';

    const bCurve = curveOffsetAt(b, t);
    const origBx = b.x, origBy = b.y;
    if (bCurve) { b = { ...b, x: bCurve[0], y: bCurve[1] }; }
    let imageReady = false;
    if (imageMode) {
      const gifImg = gifFrame(b.image, t, null);
      const rec = gifImg ? null : getImage(b.image);
      const bImg = gifImg || (readyImg(rec) && rec.img);
      if (bImg) {
        imageReady = true;
        if (b.isDynamic && b.mtEnd && !gifImg) {
          drawDynamicBubble(g, b, bImg, seg, pal, t, appear);
          g.restore();
          return;
        }
        g.drawImage(bImg, b.x, b.y, b.w, b.h);
      } else if (rec && rec.error && !proofing && !offline) {
        const label = String(b.image).split(/[\\/]/).pop() || b.image;
        g.fillStyle = 'rgba(32,14,14,.84)';
        g.fillRect(b.x || 0, b.y || 0, b.w || W, b.h || 255);
        g.fillStyle = 'rgba(255,196,196,.92)'; g.font = '600 20px "PingFang SC",sans-serif'; g.textAlign = 'center';
        g.fillText(`对话框图片缺失或损坏：${label}`, (b.x || 0) + (b.w || W) / 2, (b.y || 0) + 46);
      } else {
        g.fillStyle = 'rgba(10,12,15,.72)';
        g.fillRect(b.x || 0, b.y || 0, b.w || W, b.h || 255);
        g.fillStyle = 'rgba(237,231,218,.3)'; g.font = '400 16px "PingFang SC",sans-serif'; g.textAlign = 'center';
        g.fillText('正在读取对话框…', (b.x || 0) + (b.w || W) / 2, (b.y || 0) + 40);
      }
    } else if (caption) {
      const grad = g.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
      grad.addColorStop(0, 'rgba(8,10,14,.18)'); grad.addColorStop(.5, 'rgba(8,10,14,.55)'); grad.addColorStop(1, 'rgba(8,10,14,.2)');
      g.fillStyle = grad; g.fillRect(b.x, b.y, b.w, b.h);
      g.fillStyle = pal.accent; g.fillRect(b.x, b.y + 8, 3, b.h - 16);
    } else if (b.shape === 'line') {
      g.strokeStyle = (b.color || '#EDE7DA'); g.lineWidth = 2.4; bubblePath(g, b, radius, 0); g.stroke();
    } else if (b.shape === 'none') {
      // 无框
    } else {
      g.save();
      if (renderScale >= 1 && !(transparentMode && proofing)) {
        g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 30; g.shadowOffsetY = 12;
        g.fillStyle = b.color || '#F6F0E2';
        bubblePath(g, b, radius, tailSize); g.fill();
      } else if (!(transparentMode && proofing)) {
        g.translate(0, 8);
        g.fillStyle = 'rgba(0,0,0,.18)';
        bubblePath(g, b, radius, tailSize); g.fill();
      }
      g.restore();
      const grad = g.createLinearGradient(b.x, b.y, b.x + b.w, b.y + b.h);
      grad.addColorStop(0, '#fbf6ea'); grad.addColorStop(.65, b.color || '#F6F0E2'); grad.addColorStop(1, '#e8dfcc');
      g.fillStyle = grad; bubblePath(g, b, radius, tailSize); g.fill();
      g.strokeStyle = 'rgba(230,220,200,.9)'; g.lineWidth = 2; g.stroke();
    }

    // 回声气泡文字绘制在缩放后的底图表面内（Bubble/ Balloon 的 temp = 缩放后底图大小），
    // 超出底图边界的字形会被裁掉；这里用同一矩形裁剪文字层（透明底气泡=1920×1080 舞台表面）。
    const textClip = (imageMode ? imageReady : b.shape === 'none') && b.w > 0 && b.h > 0;
    if (textClip) { g.save(); g.beginPath(); g.rect(b.x, b.y, b.w, b.h); g.clip(); }
    // 名字 / Balloon 多头文本 / HPLabel
    const headerSlots = Array.isArray(b.headers) && b.headers.length ? b.headers : null;
    if (headerSlots && (imageMode || b.isDynamic || b.shape === 'none' || headerSlots.length > 1 || headerSlots[0]?.hpStyle)) {
      for (const h of headerSlots) {
        if (!h.text && !h.hpStyle) continue;
        g.save();
        g.translate(b.x + (h.x || 0), b.y + (h.y || 0));
        if (h.rotate) g.rotate((h.rotate * Math.PI) / 180);
        if (h.hpStyle && drawHpLabel(g, h.hpStyle, h.text, 0, 0, h.align || 'left')) {
          g.restore();
          continue;
        }
        const plan=bubblePlan(g,headerBubble(h,b));
        g.textAlign='left';
        let before=0;
        // Echo draw_headtext 只取 Header.draw()[0]：头文本永远只画第一行。
        for(const {line,x,baseline} of plan.rows.slice(0,1)){
          drawRichChars(g,line,x,baseline,null,before,{family:plan.family,color:h.color||b.headerColor||pal.warm,textStyle:h.textStyle});
          before+=line.chars.length;
        }
        g.restore();
      }
    } else if (imageMode && headerSlots && b.header) {
      const hf = b.headerFontSize || 46;
      const hfamily = customFontFamily(b.font);
      g.font = `400 ${hf}px ${hfamily}`;
      g.fillStyle = b.headerColor || pal.warm;
      g.textAlign = 'left';
      const hx=b.headerX??0;
      g.fillText(b.header,b.x+hx,b.y+(b.headerY??0)+baselineOffset(g,hfamily,hf),Math.max(1,b.w-hx-12));
    } else if (b.namePlate && b.header) {
      g.font = '600 24px "Songti SC",serif';
      const nw = Math.min(b.w - 24, g.measureText(b.header).width + 34);
      const nx = b.tail === 'right' ? b.x + b.w - nw - 6 : b.x + 18;
      const ny = Math.max(0,b.y - 30);
      g.fillStyle = 'rgba(18,20,24,.94)';
      g.beginPath(); g.roundRect(nx, ny, nw, 36, 6); g.fill();
      g.fillStyle = pal.accent; g.fillRect(nx, ny, 4, 36);
      g.fillStyle = '#EDE7DA'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText(b.header, nx + 16, ny + 19, Math.max(1,nw-28));
      g.textBaseline = 'alphabetic';
    }

    // 文本排版 / HPLabel 主文本
    const {rows,lines,angle,left,top,scale,family}=bubblePlan(g,b);
    g.save();g.translate(b.x+left,b.y+top);
    if(angle)g.rotate(angle);
    g.scale(scale,scale);g.textAlign='left';
    if(b.mainHpStyle && drawHpLabel(g,b.mainHpStyle,b.text,0,0,b.align||'left')){
      g.restore();if(textClip)g.restore();g.restore();return;
    }
    let totalChars = 0;
    lines.forEach((l) => (totalChars += l.chars.length));

    let revealed = null;
    const eFrames = b.effectFrames == null ? 5 : b.effectFrames;
    if (proofing || MW.S.playing || t > start) {
      if (b.effect === 'all') {
        revealed = eFrames <= 0 ? totalChars : (t - start >= eFrames ? totalChars : 0);
      } else if (b.effect && b.effect.startsWith('w2w')) {
        const elapsed = t - start - (b.effectDelay || 0);
        revealed = elapsed < 0 ? 0 : Math.floor(elapsed / Math.max(1, eFrames || 5)) + 1;
      } else if (b.effect === 'l2l') {
        const per = Math.max(1, Math.floor((t - start) / Math.max(1, eFrames || 5)));
        revealed = lines.slice(0, per).reduce((a, l) => a + l.chars.length, 0);
      } else revealed = totalChars;
    }
    if (t < start) revealed = 0;

    let before = 0;
    rows.forEach(({line:l,x,baseline})=>{
      drawRichChars(g,l,x,baseline,revealed,before,{
        color: b.textColor || '#221E1A',
        textStyle:b.textStyle,
        family,
        emerge: b.effect === 'emerge' ? p : 0,
        shake: b.effect === 'shake' ? 1.2 : 0,
        t,
      });
      before += l.chars.length;
    });
    g.restore();
    if (textClip) g.restore();

    if (!proofing && isCurrent && !MW.S.playing && !MW.S.ui.cleanPreview) {
      g.strokeStyle = 'rgba(228,180,95,.85)'; g.lineWidth = 2; g.setLineDash([6, 6]);
      if (imageMode) g.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
      else { bubblePath(g, { ...b, x: b.x - 3, y: b.y - 3, w: b.w + 6, h: b.h + 6 }, radius + 2, 0); g.stroke(); }
      g.setLineDash([]);
    }
    g.restore();
  }


  /* ---------------- 骰子 / 血量 / 标题 / 道具 ---------------- */
  // 画面可能在同一个检定期间被并行轨切成多段。动画只依赖事件自身的时钟。

  /* ---------------- 演出：按内核编译好的结果来画 ----------------
     内核已经算好「每句指令的起止时间、此刻有哪些演出事件（cues）、各走到百分之几」，
     这里不做任何效果判断，只把正在进行的演出事件画出来。
     以后重写前端，照着同一份编译结果画就行，效果逻辑不用重写。 */
  const ease=(name,p)=>MW.Rules.ease(name,p);
  const NO_CUES = [];


  /** 统一动作语法的主数值对：参数里同时有 key 与 keyTo 时按事件进度线性/缓动插值。 */
  function interpCue(c, p) {
    const P = c && c.params;
    if (!P) return c;
    let out = null;
    for (const k of Object.keys(P)) {
      if (!k.endsWith('To') || k.length <= 2) continue;
      const base = k.slice(0, -2);
      if (!(base in P) || P[base] === '' || P[k] === '') continue;
      const a = Number(P[base]), b = Number(P[k]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      const e = ease(c.ease || 'linear', p);
      if (!out) out = { ...c, params: { ...P } };
      out.params[base] = String(a + (b - a) * e);
    }
    return out || c;
  }

  /** 此刻正在进行的演出事件：[{ c, p, lt }]。p = 走到百分之几，lt = 事件内已经过了多少帧 */
  function liveCues(seg, t) {
    const tl = MW.S.tl;
    if (!tl || !tl.cues || !tl.cues.length || !seg.cues || !seg.cues.length) return NO_CUES;
    const out = [];
    const total = tl.totalFrames || 0;
    for (let i = 0; i < seg.cues.length; i++) {
      const c = tl.cues[seg.cues[i]];
      if (!c || c.muted || t < c.start) continue;   // 小眼睛停用的轨道：事件占时间但不播放
      const own = c.frames || 0;                       // 自己持续多少帧；0 = 不限
      let lt = t - c.start, p = 0;
      if (c.loopFrames > 0) {                           // 后台循环：每隔一阵从头再播一轮
        const span = c.end || (total - c.start);
        if (lt >= span) continue;
        lt = lt % c.loopFrames;
      }
      if (own > 0) { if (lt >= own) continue; p = lt / own; }
      out.push({ c: interpCue(c, p), p, lt });
    }
    return out;
  }

  /** 此刻的镜头：静止状态 + 正在进行的镜头补间 */
  function cameraAt(scene, live, t) {
    const sc = scene.camera || {};
    const out = { push: sc.push > 0.01 ? sc.push : 1, panX: sc.panX || 0, panY: sc.panY || 0, rot: sc.rot || 0, shake: sc.shake || 0 };
    for (const { c, p } of live) {
      if (c.kind !== 'camera') continue;
      const e = ease(c.ease, p);
      const lerp = (k, d) => { const a = num(c.from[k], d), b = num(c.to[k], d); return a + (b - a) * e; };
      out.push = lerp('push', out.push); out.panX = lerp('panX', out.panX); out.panY = lerp('panY', out.panY); out.rot = lerp('rot', out.rot);
    }
    if (sc.handheld > 0) {                              // 手持晃动
      const h = sc.handheld;
      out.panX += Math.sin(t * 0.11) * h + Math.sin(t * 0.043 + 1.7) * h * .6;
      out.panY += Math.cos(t * 0.09 + .8) * h * .7;
    }
    if (sc.pulse > 0) {                                 // 呼吸缩放
      const period = Math.max(5, sc.pulsePeriod || 60);
      out.push *= 1 + sc.pulse * (0.5 - 0.5 * Math.cos(t / period * Math.PI * 2));
    }
    return out;
  }

  /** 此刻的幕布：盖住画面的比例 0..1 */
  function curtainAt(scene, live) {
    const cu = scene.curtain || {};
    let cover = cu.closed ? 1 : 0, mode = cu.mode || 'full', color = cu.color || '#000000', soft = 0;
    for (const { c, p } of live) {
      if (c.kind !== 'curtain') continue;
      const a = c.params.action;
      mode = c.params.mode || mode;
      color = c.params.color || color;
      soft = num(c.params.soft, soft);
      cover = a === 'close' ? ease(c.ease, p) : a === 'hold' ? 1 : 1 - ease(c.ease, p);
    }
    return { cover, mode, color, size: cu.size || 0, soft };
  }

  function drawCurtain(g, cur) {
    if (!cur || (cur.cover <= .001 && !(cur.size > 0))) return;
    const c = clamp(cur.cover, 0, 1), size = cur.size || 0;
    g.save();
    g.fillStyle = cur.color || '#000';
    const edge = (y, h, flip) => {                      // 合上时留一条柔和的边
      const grad = g.createLinearGradient(0, y, 0, y + h * (flip ? -1 : 1));
      grad.addColorStop(0, cur.color || '#000'); grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad; g.fillRect(0, flip ? y - h : y, W, h);
      g.fillStyle = cur.color || '#000';
    };
    switch (cur.mode) {
      case 'bars': {
        const h = H / 2 * c;
        g.fillRect(0, 0, W, h); g.fillRect(0, H - h, W, h);
        if (c > .02 && c < .98) { edge(h, 60, false); edge(H - h, 60, true); }
        break;
      }
      case 'side': {
        const w = W / 2 * c;
        g.fillRect(0, 0, w, H); g.fillRect(W - w, 0, w, H);
        break;
      }
      case 'frame': {
        const m = Math.min(W, H) / 2 * c;
        g.fillRect(0, 0, W, m); g.fillRect(0, H - m, W, m); g.fillRect(0, 0, m, H); g.fillRect(W - m, 0, m, H);
        break;
      }
      case 'eye': {                                     // 自然眨眼：柔边眼睑从上下向中间合拢，边缘带模糊过渡
        const e = ease('inout', c), color = cur.color || '#000';
        if (e >= .995) { g.fillStyle = color; g.fillRect(0, 0, W, H); break; }
        const soft = clamp(cur.soft > 0 ? cur.soft : H * (.045 + .035 * Math.sin(Math.PI * e)), 2, H * .25);
        const drawLid = (fromTop, reach, bulge) => {
          const y0 = fromTop ? 0 : H, dir = fromTop ? 1 : -1, lead = y0 + dir * reach;
          g.beginPath();
          g.moveTo(-W * .2, y0 - dir * H * .3);
          g.lineTo(W * 1.2, y0 - dir * H * .3);
          g.lineTo(W * 1.2, lead - dir * bulge * .55);
          // 中间弧顶略微前探，像真实眼睑盖下来，而不是两片圆片硬贴
          g.bezierCurveTo(W * .74, lead + dir * bulge * .9, W * .26, lead + dir * bulge * .9, -W * .2, lead - dir * bulge * .55);
          g.closePath(); g.fill();
        };
        g.save();
        g.fillStyle = color;
        if ('filter' in g) g.filter = `blur(${soft.toFixed(1)}px)`;
        drawLid(true, H * .56 * e, H * (.07 + .05 * e));
        drawLid(false, H * .50 * e, H * (.05 + .05 * e));
        if ('filter' in g) g.filter = 'none';
        // 快合上时补一层柔和暗幕，让两片眼睑融合成完整的黑场
        const veil = clamp((e - .84) / .16, 0, 1);
        if (veil > 0) { g.globalAlpha = veil; g.fillStyle = color; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
        g.restore();
        break;
      }
      default: g.globalAlpha = c; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
    }
    // 打开后留在边上的黑边
    if (size > 0) {
      g.fillStyle = cur.color || '#000';
      if (cur.mode === 'side') { g.fillRect(0, 0, size, H); g.fillRect(W - size, 0, size, H); }
      else if (cur.mode === 'frame') { g.fillRect(0, 0, W, size); g.fillRect(0, H - size, W, size); g.fillRect(0, 0, size, H); g.fillRect(W - size, 0, size, H); }
      else { g.fillRect(0, 0, W, size); g.fillRect(0, H - size, W, size); }
    }
    g.restore();
  }


  /** 让视频停在 / 播在时间轴对应的位置 */
  function syncVideo(rec, cue, lt, playing) {
    markVideoUsed(rec);
    const el = rec.el;
    if (!rec.ready) return;
    const P = cue.params || {};
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const dur = el.duration || 0;
    const timing=StageDomain.mediaTiming(P,rec.timing ||= {});
    const {rate,from,loop,loopMode,volume,fadeIn,fadeOut}=timing;
    const end=Math.max(0,dur-.025);
    // 图像取帧中心，PCM 从该帧的样本边界衔接；只有画面需要停在最后一个可解码帧。
    const sourceTime=StageDomain.mediaOffset(from,(lt+.5)*rate/fps,dur,loopMode);
    const at=loop && sourceTime<dur ? sourceTime : Math.min(sourceTime,end);
    const playbackRate = clamp(rate * (MW.S.playing && !MW.Composer?.active ? MW.S.speed || 1 : 1), .125, 8);
    if (el.playbackRate !== playbackRate) el.playbackRate = playbackRate;
    const gain=StageDomain.mediaGain(volume,lt,cue.frames,fadeIn,fadeOut);
    const vol=MW.S.sound && sourceTime<dur ? MW.S.volume*gain : 0;
    if (vol > 0) { Sound.routeElement(el); el.muted = false; el.volume = clamp(vol, 0, 1); } else { el.muted = true; }
    const drift = Math.abs((el.currentTime || 0) - at);
    // 倒退循环的返程：浏览器视频不支持负速率，暂停并逐帧跳位，形成倒放效果
    const span=dur-from, back=loopMode==='pingpong' && span>0 && ((Math.max(0,(lt+.5)*rate/fps)%(span*2))>span);
    // 视频跳到某一帧要花点时间，跳完得重画一次（拖进度条时才不会停在上一帧）
    const seek = (time) => {
      if (!el.seeking) el.currentTime = time;
    };
    if(offline){
      rec.movieAudio=cue.id==='global.video'?{volume:0}:{url:el.src,src:rec.src,from,rate,loop:loopMode,volume,elapsed:lt*rate/fps};
      if(drift>.0005&&!el.seeking)seek(at);
      return;
    }
    if(rec.proof){if(drift>.0005)seek(at);return;}
    if (playing && at < end && back) {
      if (!el.paused) el.pause();
      if (drift > .001) seek(at);
    } else if (playing && at < end) {
      if (el.paused) { if (drift > .04) seek(at); el.play().catch(() => {}); }
      else if (drift > .2) seek(at);
    } else {
      if (!el.paused) el.pause();
      if (drift > .04) seek(at);
    }
  }
  /* ---------------- 超级键（Ultra Key v2）：色度抠像 + 溢色中和 + 边缘净化 ----------------
   * 参考成熟色键 / Premiere Pro Ultra Key 的处理管线，而不是只看 RGB 差值：
   * 1) HSV 色相/饱和度抠像：色相决定是否属于幕布色，饱和度防止把中性灰/白误抠；
   *    亮度不参与判断，所以幕布上的阴影和明暗不均不会漏抠。
   * 2) 容差控制可接受色相范围与最低饱和度；柔边控制边缘半透明过渡带宽。
   * 3) 溢色中和：沿键色色度方向做保亮度去溢色，绿边变自然而不是发黑。
   * 4) 边缘收缩（edge -100..100，正值收边去除绿边，负值扩边保留发丝）与边缘羽化（feather 0..100）。
   * 5) 6bit RGB 查找表（262144 项）缓存抠像结果，预览与离线出片共用同一路径，逐帧只查表不发虚。
   * 6) 自定义近灰键色（白/灰/黑背景）自动退回 RGB 距离模式；旧工程参数 key/keycolor/tolerance/softness/spill 完全兼容。
   * 只影响绘制结果，不改视频源文件。 */
  function morphKeyAlpha(src, w, h, shrink, strength) {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < h; y++) {
      const y0 = y > 0 ? y - 1 : 0, y1 = y < h - 1 ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const x0 = x > 0 ? x - 1 : 0, x1 = x < w - 1 ? x + 1 : w - 1;
        const i = y * w + x;
        const v = src[i];
        let target = v;
        for (let yy = y0; yy <= y1; yy++) {
          const row = yy * w;
          for (let xx = x0; xx <= x1; xx++) {
            const q = src[row + xx];
            if (shrink) { if (q < target) target = q; }
            else if (q > target) target = q;
          }
        }
        out[i] = Math.round(v + (target - v) * strength);
      }
    }
    return out;
  }
  function videoLayer(g, live, t, layer) {
    const playing = !!MW.S.playing;
    for (const cu of live) {
      if (cu.c.kind !== 'video' || !cu.c.params || !cu.c.params.src) continue;
      const P = cu.c.params;
      // 背景视频画在立绘后面；整屏播放和画中画画在立绘前面；自定义轨道上的视频按层级阶段画
      const customTrack = (MW.S.tl?.customTracks || []).some((t) => t.track === (cu.c.track || 0));
      const want = customTrack ? ('X' + (cu.c.track || 0)) : (P.mode === 'bg' || (P.mode === 'insert' && P.layer === 'back') ? 'back' : 'front');
      if (want !== layer) continue;
      // 出片帧缓存命中：直接画已解码的 JPEG 帧，不触碰 <video> 的 seek。
      const vfCfg = videoFrameCfg(P.src);
      if (vfCfg && vfCfg.count > 0) {
        const pos = videoFramePos(vfCfg, cu.c, cu.lt);
        const fr = pos.idx >= 0 && pos.idx < vfCfg.count ? loadVideoFrame(vfCfg, pos.idx) : null;
        if (fr && fr.ready) {
          const rec = videoFrameRec(P.src);
          rec.frameStamp = pos.idx + 0.5;
          markFrameVideoUsed(rec);
          const timing = pos.timing;
          const rate = (MW.S.tl && MW.S.tl.fps) || 30;
          rec.movieAudio = cu.c.id === 'global.video' ? { volume: 0 } : {
            url: MW.movieURL ? MW.movieURL(videoURL(P.src)) : videoURL(P.src),
            src: rec.src, from: timing.from, rate: timing.rate, loop: timing.loopMode,
            volume: timing.volume, elapsed: cu.lt * timing.rate / rate,
          };
          const img = fr.img, vw = img.naturalWidth || 16, vh = img.naturalHeight || 9;
          drawVideoSource(g, P, keyedVideo(rec, img, P), vw, vh);
          continue;
        }
      }
      const rec = getVideo(P.src, cu.c.line);
      syncVideo(rec, cu.c, cu.lt, playing);
      trackVideo(rec);
      const el = rec.el;
      if (rec.error) {
        g.save(); g.fillStyle = 'rgba(8,10,14,.72)'; g.fillRect(W / 2 - 260, H / 2 - 60, 520, 120);
        g.fillStyle = 'rgba(237,231,218,.75)'; g.font = '400 26px "PingFang SC",sans-serif'; g.textAlign = 'center';
        g.fillText('视频打不开：' + String(P.src).split('/').pop(), W / 2, H / 2 + 9); g.restore();
        continue;
      }
      if (!rec.ready) continue;
      // 正在跳位置时取不到新画面：先用存下来的上一帧，画面不会闪成空白
      const fresh = el.readyState >= 2;
      const img = fresh ? el : rec.frame;
      if (!img) continue;
      if (fresh && !playing) keepFrame(rec, el);
      const vw = fresh ? (el.videoWidth || 16) : (rec.frame.width || 16), vh = fresh ? (el.videoHeight || 9) : rec.frame.height;
      drawVideoSource(g, P, keyedVideo(rec, img, P), vw, vh);
    }
  }

  /** 自定义轨道上的图片：按 x/y/scale/alpha 画在对应层级阶段。 */
  function imageLayer(g, live, t, layerKey) {
    if (!String(layerKey || '').startsWith('X')) return;
    const trackN = Number(String(layerKey).slice(1));
    for (const cu of live) {
      const c = cu.c;
      if (c.kind !== 'image' || (c.track || 0) !== trackN) continue;
      const P = c.params || {};
      const rec = P.src ? getImage(P.src) : null;
      if (!rec || !rec.ready) continue;
      const img = rec.img, iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      if (!iw || !ih) continue;
      const s = Math.max(0.01, num(P.scale, 1));
      const x = num(P.x, W / 2), y = num(P.y, H / 2);
      g.save();
      g.globalAlpha *= clamp(num(P.alpha, 100) / 100, 0, 1);
      g.drawImage(img, x - iw * s / 2, y - ih * s / 2, iw * s, ih * s);
      g.restore();
    }
  }


  function frameAt(seg,t,live=liveCues(seg,t),held=null){
    const scene=seg.scene,cam=cameraAt(scene,live,t),speakers=seg.dialogue?.speakers||[];
    const primary=speakers[0]?.name||scene.sprites?.find(s=>s.primary)?.name;
    const arranged=MW.FrameLayout.animate(scene,held,primary,live,t),mattes=MW.FrameLayout.mattes(scene);
    const rig=held?.view?held.view.rig:MW.Rig?.frame(seg,t,live,arranged);
    const t0=seg.stmtStart??seg.start,t1=seg.stmtEnd??seg.end;
    const age=clamp((t-t0)/Math.max(1,t1-t0),0,1),dir=scene.fxParams?.dir||'xy';
    const sceneAge=(scene.shake||0)*(1-age),camAmp=cam.shake||0;
    const bgOnlyShake=String(scene.fxParams?.target||'')==='background'&&sceneAge>0;
    const camSx=dir!=='y'?Math.sin(t*1.7)*camAmp:0,camSy=dir!=='x'?Math.cos(t*2.3)*camAmp*.7:0;
    const scSx=dir!=='y'?Math.sin(t*1.7)*sceneAge:0,scSy=dir!=='x'?Math.cos(t*2.3)*sceneAge*.7:0;
    const sx=camSx+(bgOnlyShake?0:scSx),sy=camSy+(bgOnlyShake?0:scSy);
    const bgShake=bgOnlyShake?{dx:scSx,dy:scSy}:null;
    const camera=new DOMMatrix().translateSelf(W/2+cam.panX+sx,H/2+cam.panY+sy)
      .rotateSelf(cam.rot||0).scaleSelf(cam.push).translateSelf(-W/2,-H/2);
    // 心跳是第二次合成时的全画面变换。界面气泡反向抵消，避免出屏。
    let beat=1;
    for(const {c,lt} of live)if(c.kind==='fx'&&c.params.preset==='heartbeat'){
      const period=Math.max(1,c.frames/Math.max(1,Math.round(num(c.params.count,3)))),ph=(lt%period)/period;
      beat=clamp(1+num(c.params.strength,.04)*Math.exp(-ph*6)*Math.sin(ph*Math.PI*3),.05,6);
    }
    const pulse=new DOMMatrix([beat,0,0,beat,W/2*(1-beat),H/2*(1-beat)]);
    const world=pulse.multiply(camera);
    if(rig)world.multiplySelf(new DOMMatrix([rig.z,0,0,rig.z,rig.tx,rig.ty]));
    for(const s of arranged){
      s.viewMatrix=world;s.screen=world.multiply(s.local);s.screenBox=MW.FrameLayout.project(s.box,s.screen);
      s.head=MW.FrameLayout.project({...s.box,h:s.box.h*.32},s.screen);
    }
    const overlays=[],plans=new Map(),engine=MW.SceneEngine;
    let covered=false,groups=arranged.length?[arranged]:[];
    for(const item of live)if(item.c.kind==='compose'&&engine){
      const doc=engine.cueDoc(item.c);if(!doc)continue;
      const plan=engine.framePlan(doc,engine.cueTime(doc,item.c,item.lt));
      // 换景盖住之前的画面，底层仍照常播放，但不再抢鼠标或挤走地点框。
      if(plan.covers){covered=true;overlays.length=0;groups=[];}
      if(doc.avoid!==false&&plan.visible.length)groups.push(plan.visible);
      overlays.push(...plan.visible);plans.set(item,plan);
    }
    if(groups.length>1)MW.FrameLayout.separateScreen(groups.flat());
    const exposed=covered?overlays:overlays.length?[...arranged,...overlays]:arranged;
    const replay=covered?[]:MW.FrameLayout.replay(scene,exposed);
    const bubbles=visibleBubbles(seg,exposed,covered,replay);
    return {seg,t,replay,primary,arranged,mattes,bubbles,rig,world,inverse:world.inverse(),camera,pulse,beat,plans,overlays,covered,exposed,bgShake};
  }

  // 常驻的全屏框饰不是角色。按 AmS 相对于人物的层序画一次，不随镜头、避让和跟拍缩放。
  function paintMattes(g,items,matrix,behind,prevScene=null,progress=1){
    if(!items.length)return;
    // behind 为 null 时按调用方给出的 zorder 顺序整组绘制；传 true/false 时保留旧的前后分层判断（供缩略图等）。
    if(behind!=null){
      const z=MW.EchoOrder?.list?.(MW.S.doc)||MW.S.doc?.config?.zorder||[],am=z.indexOf('Am1'),ams=z.indexOf('AmS');
      if(behind!==(ams>=0&&am>=0&&ams<am))return;
    }
    g.save();g.setTransform(matrix);
    for(const sp of items){
      const img=portraitImg(sp.portrait);if(!img)continue;
      const fade=prevScene&&progress<1&&!prevScene.sprites?.some(p=>p.persistent&&p.portrait===sp.portrait);
      g.globalAlpha=clamp(sp.alpha/100,0,1)*(fade?progress:1);
      g.drawImage(img,sp.x,sp.y,img.naturalWidth*(sp.scale||1),img.naturalHeight*(sp.scale||1));
    }
    g.restore();
  }

  /* ---------------- 组合一帧（舞台内的画面） ---------------- */
  function drawScene(g, scene, seg, t, pal, prevScene, prevSeg, transP, fx) {
    const live = fx && fx.live ? fx.live : liveCues(seg, t);
    const main=!proofing&&g===bctx;
    const activeDrag=getDrag();
    const frame=frameAt(seg,t,live,main&&activeDrag?.seg===seg?activeDrag:null);
    const {rig,arranged,primary,bubbles,camera,bgShake}=frame,t0=seg.stmtStart??seg.start;
    const lineStart = seg.stmtStart ?? seg.start, lineEnd = seg.stmtEnd ?? seg.end;
    const separateTr = hasSeparateDialogTransitions(seg);
    const amTr = dialogLayerTransition(seg, 'am');
    const bbTr = dialogLayerTransition(seg, 'bb');
    const tlSegs = MW.S.tl?.segments || [];
    const partnerFrameCache = new Map();
    const partnerFrameAt = (cross) => {
      const ps = tlSegs[cross?.partner];
      if (!ps || !ps.scene) return null;
      if (!partnerFrameCache.has(cross.partner)) partnerFrameCache.set(cross.partner, frameAt(ps, t, liveCues(ps, t)));
      return { seg: ps, frame: partnerFrameCache.get(cross.partner) };
    };
    const crossDataFor = (cross, kind) => {
      if (!cross || t < (cross.start ?? 0) || t >= (cross.end ?? 0)) return null;
      const partner = partnerFrameAt(cross);
      if (!partner) return null;
      const selfIsNew = cross.role === 'to';
      const oldSeg = selfIsNew ? partner.seg : seg;
      const newSeg = selfIsNew ? seg : partner.seg;
      const oldFrame = selfIsNew ? partner.frame : frame;
      const newFrame = selfIsNew ? frame : partner.frame;
      const newTr = cross.transition || dialogLayerTransition(newSeg, kind) || {};
      const oldTr = dialogLayerTransition(oldSeg, kind) || {};
      const factors = crossBlendFactors(cross, oldTr, newTr, t);
      return { cross, oldSeg, newSeg, oldFrame, newFrame, oldFactor: factors.old, newFactor: factors.new };
    };
    const amCross = crossDataFor(seg.amCross, 'am');
    const bbCross = crossDataFor(seg.bbCross, 'bb');
    const screenMatrix=g.getTransform();
    g.save();g.setTransform(screenMatrix.multiply(camera));

    const lens = scene.lens || {};
    const bgblur = Math.max(num(lens.bgblur, 0) > .01 ? num(lens.bgblur, 0) : 0, (rig?.bgBlur||0)/9);
    const paint = (bg, s) => {
      if (bgblur > 0) {                                  // 背景虚化：背景单独画一层再模糊，立绘保持清楚
        paintBlurredBackground(g, bgblur, bg, t, pal, s, paintBg);
      } else paintBg(g, bg, t, pal, s);
    };

    // 背景已改由 zorder 的 BG2/BG1 阶段绘制：BG2=当前/起始背景，BG1=转场叠化中的新背景（与 Echo 时间轴一致）。
    // 只有真正的 <background> 切换或显式转场效果才触发背景过渡，避免对白行的立绘/气泡过渡劫持背景引起闪烁。
    const isBgTransitionSeg = (seg.kind === 'place' && /^<background\b/i.test(String(seg.raw || '').trim())) || !!(seg.transition && seg.transition.effect);
    const bgChanged = !!(isBgTransitionSeg && prevScene && transP < 1 && prevScene.background && scene.background && prevScene.background.key !== scene.background.key);
    let worldMatrix = screenMatrix.multiply(camera);
    const withWorldTransform = (fn, baseMatrix = null) => {
      g.save(); g.setTransform(baseMatrix || screenMatrix.multiply(camera));
      if (rig) g.transform(rig.bz, 0, 0, rig.bz, rig.bx, rig.by);
      try { fn(); } finally { g.restore(); }
    };
    // 只震背景时，只有背景层带位移，立绘/气泡保持不动。
    const bgCamera = bgShake ? screenMatrix.translate(bgShake.dx, bgShake.dy).multiply(camera) : null;
    const trInfo = seg.transition || {};
    const trMethod = String(trInfo.method || 'replace');
    const trMode = (() => {
      const head = trMethod.split('_')[0].toLowerCase();
      if (head === 'white' || head === 'push' || head === 'cover') return head;
      const am = String(trInfo.alphaMode || '').toLowerCase();
      if (am === 'replace' || am === 'delay' || am === 'black' || am === 'cross') return am;
      return head || 'replace';
    })();
    const trE = bgChanged ? StageDomain.echoEase(trInfo.formula, transP) : 1;
    const paintBgLayer = (key) => withWorldTransform(() => {
      const oldBg = prevScene && prevScene.background;
      const newBg = scene.background;
      if (bgChanged) {
        // Echo ScriptParser.py:1972-2015：按 alphaMode/方法主类决定 BG2(旧)/BG1(新或色层) 的绘制，兼容复合方法名（如 black_static、replace_static）。
        switch (trMode) {
          case 'replace':
            if (key === 'BG2' && newBg) paint(newBg, seg);
            break;
          case 'delay':
            if (key === 'BG2' && oldBg) paint(oldBg, prevSeg);
            break;
          case 'black':
          case 'white':
            if (key === 'BG2') {
              // 按缓动后的进度 trE 在遮罩不透明度恰达 1.0 时切图，避免非线性缓动造成跳闪。
              const useNew = trE >= .5;
              const bg = useNew ? newBg : oldBg;
              if (bg) paint(bg, useNew ? seg : prevSeg);
            } else if (key === 'BG1') {
              const v = -100 + 200 * trE;
              g.globalAlpha = clamp((100 - Math.abs(v)) / 100, 0, 1);
              paint({ key: trMode }, seg);
              g.globalAlpha = 1;
            }
            break;
          case 'push':
            if (key === 'BG2' && oldBg) { g.save(); g.translate(-W * trE, 0); paint(oldBg, prevSeg); g.restore(); }
            else if (key === 'BG1' && newBg) { g.save(); g.translate(W * (1 - trE), 0); paint(newBg, seg); g.restore(); }
            break;
          case 'cover':
            if (key === 'BG2' && oldBg) paint(oldBg, prevSeg);
            else if (key === 'BG1' && newBg) { g.save(); g.translate(W * (1 - trE), 0); paint(newBg, seg); g.restore(); }
            break;
          default:
            if (key === 'BG2' && oldBg) paint(oldBg, prevSeg);
            else if (key === 'BG1' && newBg) { g.globalAlpha = trE; paint(newBg, seg); g.globalAlpha = 1; }
        }
      } else if (key === 'BG2' && newBg) {
        paint(newBg, seg);
      }
    }, bgCamera);
    const drawBackEffects = () => withWorldTransform(() => {
      // 立绘后面的视频和粒子 / 天气
      videoLayer(g, live, t, 'back');
      worldMatrix = g.getTransform();
      drawParticles(g, live, t, 'back', pal, screenMatrix, worldMatrix);
      drawWeather(g, scene.weather, t, pal);
    });

    const fixed=frame.beat===1?screenMatrix:screenMatrix.multiply(frame.pulse.inverse());
    const actorBase=screenMatrix.multiply(camera);
    const showBg = layerAllowed('bg');
    const showFx = layerAllowed('fx');
    // 立绘 / 表情按 Am1…Am10 / AmS1…AmS8 逐槽位绘制
    const paintActorList = (list, srcSeg, layer, opts = {}) => {
      const srcSpeakers = srcSeg?.dialogue?.speakers || [];
      const srcPrimary = srcSpeakers[0]?.name || primary;
      list.forEach((sp) => {
        if(layer && spriteLayer(sp)!==layer)return;
        const iv = MW.FrameLayout.ivState ? MW.FrameLayout.ivState(sp, t) : { alphaMul: 1, dim: 1, blur: 0, portrait: sp.portrait };
        let alpha = sp.alpha * iv.alphaMul;
        const ivManages = !!(sp.interactive && (sp.interactive.enterDur > 0 || sp.interactive.role === 'exiting'));
        if (!opts.cross) {
          for(const {c,lt} of live){
            if(c.kind==='alpha' && c.id==='line.fade' && c.line===seg.line && c.target===sp.name && c.frames>0){
              alpha*=MW.fadeOpacity(c,lt);
            }
          }
          if (!ivManages) {
            if (sp.persistent) {
              // 常驻立绘 (AmS) 的放置切换区间在等待/背景等非对白段同样生效。
              if (Array.isArray(seg.placementAm)) {
                alpha *= placementAlphaFor(seg, 'am', Number(sp.slot) || 0, t);
              } else if (!separateTr && prevScene && transP < 1) {
                const inPrev = (prevScene.sprites || []).some((p) => p.name === sp.name && p.portrait === (iv.portrait || sp.portrait));
                if (!inPrev) alpha *= transP;
              }
            } else if (separateTr) {
              if (amTr && (amTr.frames || 0) > 0 && !stillLine(seg, t)) {
                alpha *= transitionAlphaAt(amTr, t, lineStart, lineEnd);
              }
            } else if (prevScene && transP < 1) {
              const inPrev = (prevScene.sprites || []).some((p) => p.name === sp.name && p.portrait === (iv.portrait || sp.portrait));
              if (!inPrev) alpha *= transP;
            }
          }
        }
        if (opts.alphaScale != null) alpha *= opts.alphaScale;
        const featured=sp.interactive ? sp.interactive.role==='active' : (srcSpeakers.length>1 && srcSpeakers.some(s=>s.name===sp.name) ? sp.name===srcPrimary : sp.primary);
        const soft=rig?.soften(sp.name);
        g.save();g.setTransform(g.getTransform().multiply(sp.local));
        const filters = [];
        const totalBlur = (soft || 0) + (iv.blur || 0);
        if (totalBlur > 0.05) filters.push(`blur(${totalBlur.toFixed(1)}px)`);
        if (iv.dim < 0.995) filters.push(`brightness(${iv.dim.toFixed(3)})`);
        if (filters.length) g.filter = filters.join(' ');
        const srcLine = srcSeg?.line ?? seg.line;
        const srcStart = srcSeg?.stmtStart ?? srcSeg?.start ?? lineStart;
        drawSprite(g, { ...sp, portrait: iv.portrait || sp.portrait, alpha, primary:featured }, pal, t, srcLine, srcLine === MW.S.selection.line, sp.act, srcStart);
        g.restore();
      });
    };
    const paintActorEmos = (list, layer) => {
      for(const sp of list)if((!layer || spriteLayer(sp)===layer) && sp.act?.emo){
        const b=sp.moving;drawEmo(g,sp.act.emo,b.x+b.w*.8,b.y+20,pal);
      }
    };
    const drawActors=(layer)=>{
      if(layer && !layerAllowedFor(isPersistentActor(layer)?'ams':'am',layer))return;
      g.save();g.setTransform(actorBase);
      if(rig)g.transform(rig.z,0,0,rig.z,rig.tx,rig.ty);
      const crossLayer = !!(amCross && layer && isActorLayer(layer) && !isPersistentActor(layer));
      if (crossLayer) {
        // 回声 cross_mark：前半旧 -> 新、后半新 <- 旧，两半都先画旧画面再叠新画面。
        paintActorList(amCross.oldFrame.arranged, amCross.oldSeg, layer, { cross: true, alphaScale: amCross.oldFactor });
        paintActorList(amCross.newFrame.arranged, amCross.newSeg, layer, { cross: true, alphaScale: amCross.newFactor });
        paintActorEmos(amCross.newFrame.arranged, layer);
      } else {
        paintActorList(arranged, seg, layer, { alphaScale: 1 });
        paintActorEmos(arranged, layer);
      }
      g.restore();
    };
    const drawProps=()=>{
      if(!(scene.props||[]).length)return;
      g.save();g.setTransform(actorBase);
      if(rig)g.transform(rig.z,0,0,rig.z,rig.tx,rig.ty);
      (scene.props || []).forEach((p) => drawProp(g, p, pal));
      g.restore();
    };
    const bubbleMatchesLayer=(b,layer)=>{
      if(layer==='Bb')return !b.persistent;
      if(layer==='BbS')return !!b.persistent;
      return bubbleLayer(b)===layer;
    };
    const drawBubbles=(layer)=>{
      if(suppressText)return;
      if(!layerAllowedFor(layer==='Bb'?'bb':'bbs',layer))return;
      g.save();g.setTransform(fixed);
      if (bbCross && layer === 'Bb') {
        (bbCross.oldFrame.bubbles || []).filter(b=>bubbleMatchesLayer(b,layer)).forEach(b=>drawBubble(g,b,bbCross.oldSeg,pal,t,bbCross.oldFactor));
        (bbCross.newFrame.bubbles || []).filter(b=>bubbleMatchesLayer(b,layer)).forEach(b=>drawBubble(g,b,bbCross.newSeg,pal,t,bbCross.newFactor));
      } else {
        bubbles.filter(b=>bubbleMatchesLayer(b,layer)).forEach(b=>drawBubble(g,b,seg,pal,t));
      }
      g.restore();
    };
    // 回声工坊 OutputType.render：严格按 config.zorder 从下到上逐层绘制。
    // BG2/BG1、Am1…Am10、AmS1…AmS8、Bb、BbS1…BbS8 各占独立阶段，任意排列都按顺序执行。
    const phases=MW.EchoOrder?.stagePhases?.(MW.S.doc)||[
      {key:'BG2'},{key:'BG1'},{key:'Am3'},{key:'Am2'},{key:'Am1'},{key:'AmS'},{key:'Bb'},{key:'BbS'}];
    const hasBgPhase=phases.some(p=>p.key==='BG2'||p.key==='BG1');
    if (showBg && (!scene.background || !hasBgPhase) && !fx?.transparent) withWorldTransform(()=>{
      g.fillStyle='#000000'; g.fillRect(0, 0, W, H);
    });
    let lastBgPos=-1,lastActorPos=-1,lastEnabledPersistentActorPos=-1,lastEnabledActorPos=-1;
    phases.forEach((p,i)=>{
      if(p.key==='BG2'||p.key==='BG1')lastBgPos=i;
      if(isActorLayer(p.key)){
        lastActorPos=i;
        if(layerAllowedFor(isPersistentActor(p.key)?'ams':'am',p.key)){
          lastEnabledActorPos=i;
          if(isPersistentActor(p.key))lastEnabledPersistentActorPos=i;
        }
      }
    });
    if(showFx && lastBgPos<0)drawBackEffects();
    if(showFx && lastActorPos<0)drawProps();
    const mattesAt=lastEnabledPersistentActorPos>=0?lastEnabledPersistentActorPos:lastEnabledActorPos;
    phases.forEach((ph,i)=>{
      if(ph.key==='BG2'||ph.key==='BG1'){ if(showBg) paintBgLayer(ph.key); }
      else if(isActorLayer(ph.key)){
        drawActors(ph.key);
        if(i===mattesAt)paintMattes(g,frame.mattes,fixed,null,prevScene,transP);
      }
      else if(ph.key==='Bb'||ph.key==='BbS'||ph.key.startsWith('BbS'))drawBubbles(ph.key);
      else if(/^X\d+$/.test(ph.key)){
        if(showFx){ imageLayer(g,live,t,ph.key); videoLayer(g,live,t,ph.key); }
      }
      if(i===lastBgPos && showFx)drawBackEffects();
      if(i===lastActorPos && showFx)drawProps();
    });
    g.setTransform(fixed); // 气泡与界面层按 config.zorder 叠放，不随镜头移出画面

    if(showFx && frame.replay.length)drawReplay(g,scene,t,frame.replay);
    if (showFx && scene.title) { if (!drawTitleFx(g, scene, seg, t, pal)) drawTitle(g, scene.title, t, seg, pal); }

    // 额外一次性效果
    if (showFx && scene.flash > 0) {
      const k = 1 - clamp((t - t0) / 14, 0, 1);
      const c = scene.flashColor || '#fff8eb';
      g.globalAlpha = clamp(scene.flash * k, 0, 1);
      g.fillStyle = c; g.fillRect(-W, -H, W * 3, H * 3);
      g.globalAlpha = 1;
    }
    g.restore();

    // 天气的前景雨/雪再叠一层（增强纵深）
    if(showFx){
      g.save(); g.globalAlpha = .5;
      drawWeather(g, { rain: (scene.weather.rain || 0) * .6, snow: (scene.weather.snow || 0) * .5 }, t + 40, pal);
      g.restore();
    }

    // 暗角：仅在工程显式设置 vignette 时叠加；回声工坊默认没有暗角，透明底场景保持全透明。
    const bgKeyNow = String(scene.background?.key || '').toLowerCase();
    const transparentBg = !scene.background || ['empty', 'none', 'na', 'transparent'].includes(bgKeyNow);
    if (showBg && showFx && (scene.vignette || 0) > 0 && !transparentBg) {
      const vg = g.createRadialGradient(W / 2, H / 2, H * .35, W / 2, H / 2, H * .9);
      vg.addColorStop(0, 'transparent'); vg.addColorStop(1, `rgba(0,0,0,${clamp((scene.vignette || 0) * .4, 0, .8)})`);
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
    }
    if (showBg && showFx && (scene.dim || 0) > 0) { g.fillStyle = `rgba(0,0,0,${clamp(scene.dim, 0, .9)})`; g.fillRect(0, 0, W, H); }

    // 立绘前面的视频和粒子
    if(showFx){
      videoLayer(g, live, t, 'front');
      drawParticles(g, live, t, 'front', pal,screenMatrix,worldMatrix);
    }
    return frame;
  }


  // 单帧校样：只在同步绘制期间借用舞台管线，不派发事件、切工程、保存或启动音频。
  let proofing=false,suppressText=false,transparentMode=false;
  function proof(dest,doc,timeline,t,withoutText=false,opts={}){
    const S=MW.S,saved={doc:S.doc,tl:S.tl,time:S.time,playing:S.playing,view:S.view},savedCtx=ctx,oldSeg=lastSeg,savedLayers=activeLayers,oldScale=renderScale;
    try{
      proofing=true;suppressText=withoutText;transparentMode=!!opts.transparent;
      activeLayers=opts.layers&&typeof opts.layers==='object'?opts.layers:null;
      Object.assign(S,{doc,tl:timeline,time:t,playing:offline,view:{...S.view,grid:false,safe:false,subtitles:false}});
      ctx=dest.getContext('2d',{alpha:transparentMode});
      return draw(t);
    }finally{ctx=savedCtx;renderScale=oldScale;lastSeg=oldSeg;proofing=false;suppressText=false;transparentMode=false;activeLayers=savedLayers;Object.assign(S,saved);}
  }
  // 右键预览要看到整句：算出这句气泡的文字全部露出来的最早帧。
  // 逐字 / 逐行按「每字帧数」累加，全部显示等效果帧；排版行数取真实的 bubblePlan，量不了时退回字数。
  let measureCtx = null;
  function bubbleFullFrame(b, seg) {
    const start = b.startFrame ?? seg.stmtStart ?? seg.start;
    const effect = b.effect || '';
    if (!(effect === 'all' || effect.startsWith('w2w') || effect === 'l2l')) return start;
    const eFrames = b.effectFrames == null ? 5 : Math.max(0, Number(b.effectFrames) || 0);
    const step = Math.max(1, eFrames || 5);
    // Echo：effect='all' 是在 eFrames 帧后整句显示，不是逐字；只有 w2w/l2l 才按字数/行数累加。
    if (effect === 'all') return start + eFrames;
    let shown = 0;
    if (!measureCtx) measureCtx = makeCanvas(W, H).getContext('2d');
    try {
      const lines = bubblePlan(measureCtx, b).lines;
      shown = effect === 'l2l' ? lines.length : lines.reduce((n, l) => n + l.chars.length, 0);
    } catch (err) {
      shown = effect === 'l2l' ? String(b.text || '').split('\n').length : Array.from(MW.plain(b.text || '')).length;
    }
    return start + (b.effectDelay || 0) + Math.max(1, shown) * step;
  }
  // 只在以下条件都成立时才沿用像素。时间仍逐帧推进；动画、镜头、演出、
  // 动图、转场或依赖未知时绝不猜测。逐字/逐行只沿用至下一个显字边界。
  function staticUntil(frame, seg, t) {
    const tl = MW.S.tl;
    const hasVisualSegCue = !!(seg.cues && seg.cues.some((idx) => {
      const c = tl?.cues?.[idx];
      return c && c.kind !== 'audio';
    }));
    if (!frame || frame.rig || frame.replay.length || isDragging() || MW.S.view.subtitles || MW.DialogDesign?.current()
        || MW.Rig?.get(seg.line) || hasVisualSegCue || seg.amCross || seg.bbCross
        || seg.placementAm?.length || seg.placementBb?.length || seg.transition?.frames > 0
        || seg.amTransition?.frames > 0 || seg.bbTransition?.frames > 0) return t;
    const sc = seg.scene, cam = sc.camera || {}, lens = sc.lens || {};
    if (sc.title || sc.shake || sc.flash || sc.glitch || sc.dice || sc.props?.length || Object.keys(sc.hp || {}).length
        || Object.values(sc.weather || {}).some(Boolean) || cam.shake || cam.pulse || cam.handheld
        || lens.film || lens.scan || lens.speed || lens.godray) return t;
    const isStatic = (key) => {
      if (!key) return true;
      if (offline && Assets?.isStaticImage) return Assets.isStaticImage(key);
      return MW.isBuiltinMedia(key) || /\.(?:jpe?g|bmp)$/i.test(key) || /^(?:liu|cui)(?:-[a-z]+)?$/.test(key);
    };
    const bg = sc.background?.key || '';
    if (sc.background && !/^(?:bg:)?(?:black|white|greenscreen|notetext|empty|transparent|none|na|street|hall)$/i.test(bg)
        && !isStatic(bg)) return t;
    // 离线出片会通过 Range 探测 PNG/WebP 文件头（acTL/VP8X），仅在确认为静态图时复用。
    const movable = key => key && !isStatic(key);
    for (const sp of sc.sprites || []) {
      if (sp.interactive || sp.slide || sp.spriteMeta || sp.curvePath || movable(sp.portrait)
          || sp.layers?.some(l => movable(l.portrait))) return t;
    }
    let until = seg.end;
    if (tl?.cues?.length) {
      for (const c of tl.cues) {
        if (!c || c.kind === 'audio') continue;
        const cs = c.start || 0, ce = cs + (c.frames || 0);
        if (cs <= t && ce > t) return t;
        if (cs > t && cs < until) until = cs;
      }
    }
    for (const b of frame.bubbles) {
      if (b.curvePath || b.chatHistory != null || b.mainHpStyle || movable(b.image) || b.headers?.some(h => h.hpStyle)
          || Object.values(b.glyphs || {}).some(movable)) return t;
      const start = b.startFrame ?? seg.stmtStart ?? seg.start, ef = b.effectFrames ?? 5;
      if (t < start) { until = Math.min(until, start); continue; }
      if (b.effect === 'all') {
        if (t < start + ef) until = Math.min(until, start + ef);
      } else if (b.effect?.startsWith('w2w') || b.effect === 'l2l') {
        const first = start + (b.effect === 'l2l' ? 0 : b.effectDelay || 0), step = Math.max(1, ef || 5);
        const index = Math.floor((t - first) / step);
        until = Math.min(until, first + Math.max(0, index + 1) * step);
      } else if (b.effect) return t;
    }
    return until;
  }

  // 不在可见画布上逐层清空和拼图。素材未就绪不发布、不切覆盖层，只等当下
  // 所需资源通知主循环重算最新帧。校样、截图、离线影片仍走原输出管线。
  function draw(t = MW.S.time, playback = false) {
    if (!ctx) return;
    if (proofing) return paintFrame(t);
    const preview = !offline && !forceFullRes;
    const activeDrag = getDrag();
    const reuse = preview && playback && MW.S.playing && !activeDrag;
    if (reuse && still && t >= still.from && t < still.until && still.tl === MW.S.tl && still.seg === MW.segAt(t)) {
      previewStats.reused++;
      updateBadges(still.seg, t, false);
      return true;
    }
    still = null;
    const visible = ctx, deps = { images: new Set(), wait: Infinity, stalled: false, buffered: false };
    if (preview) collecting = deps;
    let result;
    // 拖动坐标只在本次同步绘制内临时投影，不污染编译缓存和下一版增量的基线。
    const moving = preview && activeDrag?.kind === 'move' && activeDrag.moved ? activeDrag.targets : [];
    try {
      for (const m of moving) { m.source.x = m.finalX; m.source.y = m.finalY; }
      result = paintFrame(t);
    } finally {
      for (const m of moving) { m.source.x = m.originX; m.source.y = m.originY; }
      collecting = null; ctx = visible;
    }
    const { seg, frame } = result;
    if (preview) {
      clearTimeout(retryTimer);
      visibleImages = deps.images;
      if (deps.wait !== Infinity) {
        previewStats.held++;
        retryTimer = setTimeout(invalidate, Math.ceil(deps.wait) + 1);
        return false;
      }
      if (deps.buffered) {
        const back = staging.canvas;
        if (canvas.width !== back.width || canvas.height !== back.height) { canvas.width = back.width; canvas.height = back.height; }
        visible.save(); visible.setTransform(1, 0, 0, 1, 0, 0);
        visible.globalCompositeOperation = 'copy'; visible.drawImage(back, 0, 0); visible.restore();
      }
      previewStats.painted++;
      if (reuse && !deps.stalled) {
        const until = staticUntil(frame, seg, t);
        if (until > t) still = {tl: MW.S.tl, seg, from:t, until};
      }
      if (seg !== lastSeg) warmNext(seg);
    }
    rigView = frame; lastSeg = seg;
    updateBadges(seg, t);
    MW.StagePro?.render?.(frame, seg);
    MW.emit('stage-drawn', t);
    return true;
  }

  // drawScene 已在独立 buf/abuf 上画完。只有合成后段还可能取新素材时，才需要第二张背板。
  // 最后一步为同步 Canvas 操作，连画布尺寸也延迟到依赖齐全后再切换，避免缩放时黑一帧。
  function beginComposite(rw, rh, isTransparent, lateAssets) {
    if (collecting && lateAssets) {
      if (!staging) staging = makeCanvas(1, 1).getContext('2d', {alpha: !!MW.S.movieAlpha});
      ctx = staging; collecting.buffered = true;
    }
    const dest = ctx.canvas;
    if (!proofing && (dest.width !== rw || dest.height !== rh)) { dest.width = rw; dest.height = rh; }
    ctx.save();
    ctx.setTransform(rw / W, 0, 0, rw / W, 0, 0);
    if (isTransparent || !layerAllowed('bg')) ctx.clearRect(0, 0, W, H);
    else { ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, W, H); }
  }

  function paintFrame(t) {
    const S = MW.S;
    const isTransparent = transparentMode && proofing;
    const destCanvas = ctx.canvas;
    let rw, rh;
    if (proofing && destCanvas) {
      rw = destCanvas.width || W; rh = destCanvas.height || H;
    } else {
      const sc = targetScale();
      rw = Math.round(W * sc); rh = Math.round(H * sc);
    }
    const rScale = rw / W;
    renderScale = rScale;
    if (buf.width !== rw || buf.height !== rh) { buf.width = rw; buf.height = rh; }
    syncPostFxSize(rw, rh);
    const seg = MW.segAt(t);
    if (!seg || !S.tl) {
      beginComposite(rw, rh, isTransparent, false);
      if (!isTransparent) {
        const pal = look();
        paintVoid(ctx, t, pal, '');
        ctx.font = '500 44px "Songti SC",serif'; ctx.fillStyle = 'rgba(237,231,218,.5)'; ctx.textAlign = 'center';
        ctx.fillText('舞台就绪', W / 2, H / 2 - 10);
        ctx.font = '400 18px "PingFang SC",sans-serif'; ctx.fillStyle = 'rgba(237,231,218,.28)';
        ctx.fillText('在下方写第一句台词，画面会立刻出现', W / 2, H / 2 + 36);
      }
      ctx.restore();
      releaseVideos();
      return { seg: null, frame: null };
    }
    const pal = LOOKS[seg.scene.style] || look();
    const scene = seg.scene;
    const live = liveCues(seg, t);

    const tr = seg.transition;
    const transStart = seg.transStart ?? seg.start;
    // Echo Formulas 把 method_dur 帧采样为 dur 个端点（含 0 与 1），分母用 frames-1。
    const transP = !stillLine(seg,t) && tr && tr.frames > 0 ? clamp((t - transStart) / Math.max(1, tr.frames - 1), 0, 1) : 1;
    const fromSeg = seg.transFrom != null ? S.tl.segments[seg.transFrom] : (S.tl.segments[seg.index - 1] || null);
    // 摸工坊的 22 种转场：出发画面和到达画面各画一张，再按转场方式合成
    const fancy = tr && tr.effect && transP < 1 && fromSeg && fromSeg.scene;

    bctx.save();
    bctx.setTransform(rScale, 0, 0, rScale, 0, 0);
    if (isTransparent || !layerAllowed('bg')) bctx.clearRect(0, 0, W, H);
    else { bctx.fillStyle = '#000000'; bctx.fillRect(0, 0, W, H); }
    const frame=drawScene(bctx, scene, seg, t, pal, fancy ? null : (fromSeg ? fromSeg.scene : null), fromSeg, transP, { live, transparent: isTransparent });
    bctx.restore();
    let fancyBuf = null;
    if (fancy) {
      const ax = auxCanvas();
      fancyBuf = ax.abuf;
      ax.actx.save();
      ax.actx.setTransform(rScale, 0, 0, rScale, 0, 0);
      if (isTransparent || !layerAllowed('bg')) ax.actx.clearRect(0, 0, W, H);
      else { ax.actx.fillStyle = '#000000'; ax.actx.fillRect(0, 0, W, H); }
      drawScene(ax.actx, fromSeg.scene, fromSeg, t, pal, null, null, 1, { transparent: isTransparent });
      ax.actx.restore();
    }

    const dialogueStyle=MW.DialogDesign?.current();
    const lateAssets = collecting && (live.length || frame.plans.size || scene.lens?.mask || dialogueStyle ||
      (S.view.subtitles && seg.dialogue?.text && labelSpans(seg.dialogue.text).some(s=>s.icon)));
    if (collecting && collecting.wait !== Infinity && !lateAssets) {
      releaseVideos();
      return { seg, frame };
    }
    beginComposite(rw, rh, isTransparent, lateAssets);
    // 合成 + 调色 + 滤镜（色差排在最前面：先错开通道，再叠颗粒、泛光这些）
    const caAmt = num((scene.lens || {}).ca, 0);
    let base = buf;
    if (!fancy && caAmt > .01) base = applyChroma(buf, caAmt * 5, rScale);
    ctx.save();
    ctx.filter = lensFilterString(scene);
    const beat=frame.beat;
    if (beat !== 1) { ctx.translate(W / 2, H / 2); ctx.scale(beat, beat); ctx.translate(-W / 2, -H / 2); }
    if (fancy) compositeTransition(ctx, fancyBuf, buf, tr, transP, t);
    else ctx.drawImage(base, 0, 0, W, H);
    ctx.filter = 'none';
    ctx.restore();

    // 急推模糊：把画面一层层往外放大叠出拖影；色彩抖动：红蓝瞬间错开
    for (const { c, p } of live) {
      if (c.kind !== 'fx') continue;
      const k = c.params.preset, s = num(c.params.strength, .6);
      if (k === 'zoomblur') {
        ctx.save(); ctx.globalAlpha = s * (1 - p) * .5;
        for (let i = 1; i <= 6; i++) {
          const sc = 1 + i * .03 * s * (1 - p);
          ctx.setTransform(rScale * sc, 0, 0, rScale * sc, W / 2 * (1 - sc) * rScale, H / 2 * (1 - sc) * rScale);
          ctx.drawImage(buf, 0, 0, W, H);
        }
        ctx.restore();
      } else if (k === 'rgb') {
        aux();
        ctx.save(); ctx.globalAlpha = 1 - p; drawChannels(ctx, buf, s * 26 * (1 - p)); ctx.restore();
      }
    }

    if(layerAllowed('fx')) drawLens(ctx, scene, t, seg, buf);
    for (const cu of live) if (cu.c.kind === 'fx' && layerAllowed('fx')) drawFxShot(ctx, cu.c, cu.p, cu.lt, t, scene);

    if(!suppressText&&dialogueStyle&&seg.dialogue&&layerAllowed('bb')){
      const ms=stillLine(seg,t)?Infinity:(t-(seg.stmtStart??seg.start))*1000/Math.max(1,S.tl.fps);
      MW.DialogDesign.paint(ctx,dialogueStyle,seg.dialogue,ms);
    }
    // 幕布盖在画面最上面（字幕除外）
    if(layerAllowed('fx')) drawCurtain(ctx, curtainAt(scene, live));

    if(layerAllowed('fx')) for(const [item,plan] of frame.plans)MW.SceneEngine.playCue(ctx,item,S.playing,plan);
    for(const {c,lt} of live){
      if(c.id==='global.music'&&!offline)syncVideo(getVideo(c.params.src,'作品'+c.line),c,lt,S.playing);
      if(c.id==='global.subtitle'&&!suppressText&&layerAllowed('subtitle')){
        ctx.save();ctx.font='bold 44px "Microsoft YaHei",sans-serif';ctx.textAlign='center';ctx.lineWidth=7;ctx.strokeStyle='#111';ctx.fillStyle='#fff';
        ctx.strokeText(c.params.text,W/2,H-115,W-120);ctx.fillText(c.params.text,W/2,H-115,W-120);ctx.restore();
      }
    }
    // 字幕烧录
    if (!suppressText && layerAllowed('subtitle') && S.view.subtitles && seg.dialogue && seg.dialogue.text) {
      drawSubtitle(ctx, seg, t, pal);
    }
    // 构图辅助
    if (!S.ui.cleanPreview && S.view.grid) drawGrid(ctx);
    if (!S.ui.cleanPreview && S.view.safe) drawSafe(ctx);
    ctx.restore();
    releaseVideos();
    return { seg, frame };
  }

  function lensFilterString(scene) {
    return StageDomain.lensFilterString(scene);
  }


  /* ---------------- 缩略图 ---------------- */
  function renderThumb(seg, w = 160, h = 90) {
    if (!seg) return null;
    const thumb=makeCanvas(w,h);
    return MW.Stage.renderFrame(thumb,Math.max(seg.start,seg.end-1)) ? thumb : null;
  }

  /* ---------------- 交互：坐标选择 / 多选 / 吸附 / 锁定保护 ---------------- */
  function stagePoint(e) {
    const r = canvas.getBoundingClientRect();
    const p=MW.Coordinates.fromClient(r,e.clientX,e.clientY,W,H)||[0,0];
    return { x:p[0], y:p[1], rect:r };
  }
  function hitTest(x, y) {
    const seg = MW.segAt(MW.S.time);
    if (!seg) return null;
    const view=rigView?.seg===seg&&rigView.t===MW.S.time?rigView:frameAt(seg,MW.S.time);
    for (const b of [...view.bubbles].reverse()) {
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { kind: 'bubble', seg, bubble: b.source };
    }
    if(view.covered||view.overlays.some(s=>x>=s.screenBox.x&&x<=s.screenBox.x+s.screenBox.w&&y>=s.screenBox.y&&y<=s.screenBox.y+s.screenBox.h))return {kind:'stage',seg};
    for(const sp of [...view.arranged].reverse()){
      const b=sp.box,p=sp.screen.inverse().transformPoint({x,y});
      if(p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h)return {kind:'sprite',seg,sprite:sp.source,view,layout:[sp]};
    }
    return { kind: 'stage', seg };
  }



  /* ---------------- 声音：真实素材优先，演示音兜底 ---------------- */
  const Sound = (() => {
    let ac = null, master = null, bgmNodes = [], currentBgm = null, currentUrl = '';
    // bgmAudio 常驻复用（同一 URL 不重新 new Audio，避免每次预览重新加载/解码）；bgmSrc 记录它对应的地址。
    let bgmAudio = null, bgmSrc = '';
    // 全局 BGM 计划：同一时间轴可同时有旧曲淡出、新曲淡入两个 <audio> 交叉淡化。
    const bgmVoices = new Map(); // track -> { audio, url, name, track, lastFrame }
    let bgmPlanTl = null, bgmPlanData = null, bgmSynthName = '', bgmSynthGain = null;
    let voices = [];
    let current=null, delayed=[], lastFrame=-1, playbackRate=1;
    const playingRate=()=>clamp(Number(MW.S.speed)||1,.25,4);
    const cleanName=name=>String(name??'').trim().replace(/^(['"])(.*)\1$/,'$2').trim();
    const silent=name=>/^(?:NA|none|stop|\*)?$/i.test(cleanName(name));
    // 录制用：把 master 同时接到一个 MediaStreamDestination，导出视频可带声音
    let recordDest = null;
    const elementSources = new WeakMap();

    function assetURLFor(name) {
      if (silent(name)) return '';
      // 回声的配音通常是带引号的 '@/voice/xxx.wav'，引号不是文件名。
      const raw=cleanName(name).replace(/^\{@?(?:voice|audio):/i,'').replace(/\}$/,'');
      const map=MW.S.summary?.mediaAssets||{};
      const key=raw.replace(/^@?(voice|audio|sfx|music)\//i,'');
      for(const k of [raw,key])if(Object.hasOwn(map,k)&&map[k])return MW.assetURL(cleanName(map[k]));
      if (/^(?:bgm|sfx|tone):/i.test(raw))return MW.assetURL(raw);
      if (MW.isFilePath(raw) || /\.(mp3|wav|ogg|m4a|flac|aac|opus|wma|aiff|aif|m4b)$/i.test(raw))return MW.assetURL(raw);
      return '';
    }
    function ensure() {
      if (ac) return ac;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = MW.S.volume * 0.55;
      master.connect(ac.destination);
      try {
        recordDest = ac.createMediaStreamDestination();
        master.connect(recordDest);
      } catch (e) { recordDest = null; }
      return ac;
    }
    /// 把 <audio> 元素接入 Web Audio 图，使其声音进入录制流（同一元素只接一次）
    function routeElement(audio) {
      if (!audio || !ac || !master) return;
      try {
        let src = elementSources.get(audio);
        if (!src) {
          src = ac.createMediaElementSource(audio);
          elementSources.set(audio, src);
          src.connect(master);
        }
      } catch (e) { /* 已连接或不支持时忽略 */ }
    }
    /// 返回可混入录制视频的音频流（含 BGM / 语音 / 音效）
    function audioStream() {
      ensure();
      return recordDest ? recordDest.stream : null;
    }
    function unlock() { const a = ensure(); if (a && a.state === 'suspended') a.resume(); }
    function bgmPlanFor(tl) {
      if (bgmPlanTl !== tl) {
        bgmPlanTl = tl;
        bgmPlanData = StageDomain.bgmPlan
          ? StageDomain.bgmPlan(tl?.cues, StageDomain.bgmRunsFromTimeline(tl))
          : { cues: [], tracks: [] };
        // 新时间轴/新计划出现后旧的 track 对象不再匹配；声音按 URL 复用，逐帧同步时再清理不再活跃的层。
      }
      return bgmPlanData;
    }
    const elementVolume = (audio, gain) => clamp(elementSources.has(audio) ? gain : (MW.S.volume || 0) * gain, 0, 1);
    function updateBgmVolume(frame = MW.S.time) {
      for (const v of bgmVoices.values()) {
        const mediaGain = MW.mediaVolumeGain ? MW.mediaVolumeGain(v.name) : 1;
        v.audio.volume = elementVolume(v.audio, 0.9 * mediaGain * StageDomain.bgmTrackGain(v.track, frame));
      }
    }
    function setVolume(v) {
      if (master) master.gain.value = v * 0.55;
      updateBgmVolume(MW.S.time);
    }
    function seekBgm(audio, seconds) {
      // 元数据未到时先记下「默认起始位置」，加载完再按真实时长取模；连续的定位只让最后一次生效。
      const token = audio.__bgmSeek = (audio.__bgmSeek || 0) + 1;
      const apply = () => {
        if (audio.__bgmSeek !== token) return;
        const d = audio.duration;
        const at = Number.isFinite(d) && d > 0 ? seconds % d : seconds;
        if (!Number.isFinite(at) || at < 0) return;
        if (Math.abs((Number(audio.currentTime) || 0) - at) > 0.001) { try { audio.currentTime = at; } catch (e) {} }
      };
      apply();
      if (!(audio.readyState >= 1 && Number.isFinite(audio.duration))) audio.addEventListener('loadedmetadata', apply, { once: true });
    }
    function stopSynth() {
      bgmNodes.forEach((n) => { try { n.stop ? n.stop() : n.disconnect(); } catch (e) {} });
      bgmNodes = []; bgmSynthName = ''; bgmSynthGain = null;
    }
    function stopBgm() {
      for (const v of bgmVoices.values()) { try { v.audio.pause(); } catch (e) {} }
      bgmVoices.clear();
      if (bgmAudio) { try { bgmAudio.pause(); } catch (e) {} }
      stopSynth(); currentBgm = null; currentUrl = '';
    }
    function releaseBgm() {
      stopBgm();
      if (bgmAudio) { try { bgmAudio.pause(); bgmAudio.removeAttribute('src'); bgmAudio.load(); } catch (e) {} }
      bgmAudio = null; bgmSrc = '';
    }
    function disposeAudio(audio) {
      if (!audio) return;
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (e) {}
    }
    function ensureSynth(name, track, frame) {
      if (bgmNodes.length && bgmSynthName === name) {
        const mediaGain = MW.mediaVolumeGain ? MW.mediaVolumeGain(name) : 1;
        if (bgmSynthGain) bgmSynthGain.gain.value = clamp(0.11 * mediaGain * StageDomain.bgmTrackGain(track, frame), 0, 1);
        return;
      }
      stopSynth();
      if (MW.echoCast()) return; // 真实工程未找到音乐时不凭空添加嗡鸣。
      const a = ensure(); if (!a) return;
      const roots = { '音乐_雪夜': 146.83, '音乐_弦乐': 110.0, 'bgm:snow': 146.83, 'bgm:tension': 110.0 };
      const root = roots[name] || 130.81;
      const filter = a.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 520; filter.Q.value = .7;
      const g = a.createGain(); g.gain.value = 0;
      filter.connect(g); g.connect(master);
      [1, 1.5, 2.01].forEach((m, i) => {
        const o = a.createOscillator(); o.type = i === 0 ? 'sawtooth' : 'triangle'; o.frequency.value = root * m; o.detune.value = i * 4 - 4;
        const lfo = a.createOscillator(); lfo.frequency.value = 0.06 + i * 0.03;
        const lg = a.createGain(); lg.gain.value = 2.2; lfo.connect(lg); lg.connect(o.detune); lfo.start();
        o.connect(filter); o.start(); bgmNodes.push(o, lfo);
      });
      bgmNodes.push(g); bgmSynthName = name; bgmSynthGain = g;
      const mediaGain = MW.mediaVolumeGain ? MW.mediaVolumeGain(name) : 1;
      g.gain.value = clamp(0.11 * mediaGain * StageDomain.bgmTrackGain(track, frame), 0, 1);
    }
    // 按全局 BGM 计划同步所有正在发声的音乐层：旧曲尾巴、新曲淡入同时存在，每层独立音量。
    // 同一地址优先复用已有 <audio>（含暂停后重新起播），避免重新创建/解码；跳转时重新对齐到当前时间轴偏移。
    function syncBgmLayers(frame = MW.S.time, forceSeek = false) {
      const tl = MW.S.tl;
      if (!tl) return;
      const plan = bgmPlanFor(tl);
      const fps = Number(tl.fps) || 30, speed = playingRate(), now = Number(frame) || 0;
      const active = plan.tracks.filter((t) => {
        const a = Math.max(0, Number(t.audioStart) || 0);
        return now >= a - 1e-6 && (!Number.isFinite(t.audioEnd) || now < Number(t.audioEnd) - 1e-6);
      });
      const oldVoices = [...bgmVoices.values()];
      const oldByAudio = new Map(oldVoices.map((v) => [v.audio, v]));
      const usedAudios = new Set();
      const chosen = new Map(); // track -> voice
      let synthTrack = null;
      const seekThreshold = Math.max(6, fps * 0.24 * speed);
      const pick = (t, url) => {
        let v = oldVoices.find((x) => x.track === t && x.url === url && !usedAudios.has(x.audio));
        if (!v) v = oldVoices.find((x) => x.url === url && !usedAudios.has(x.audio));
        if (!v && bgmAudio && bgmSrc === url && !usedAudios.has(bgmAudio)) {
          v = oldByAudio.get(bgmAudio) || { audio: bgmAudio, url, name: t.name, track: t, lastFrame: null };
          v.url = url;
        }
        let fresh = false;
        if (!v) {
          const audio = new Audio(url);
          audio.crossOrigin = 'anonymous';
          routeElement(audio);
          v = { audio, url, name: t.name, track: t, lastFrame: null };
          fresh = true;
        }
        usedAudios.add(v.audio);
        const trackChanged = v.track !== t;
        const last = v.lastFrame;
        const jumped = last === null || Math.abs(now - last) > seekThreshold || now < last - 0.1;
        v.track = t; v.name = t.name; v.url = url; v.lastFrame = now;
        if (fresh || trackChanged || jumped || forceSeek) {
          seekBgm(v.audio, Math.max(0, (now - Math.max(0, Number(t.audioStart) || 0)) / fps));
        }
        v.audio.loop = true;
        v.audio.playbackRate = speed;
        const mediaGain = MW.mediaVolumeGain ? MW.mediaVolumeGain(t.name) : 1;
        v.audio.volume = elementVolume(v.audio, 0.9 * mediaGain * StageDomain.bgmTrackGain(t, now));
        if (MW.S.playing && MW.S.sound && v.audio.paused) v.audio.play().catch(() => {});
        return v;
      };
      for (const t of active) {
        const url = assetURLFor(t.name) || '';
        if (url) chosen.set(t, pick(t, url));
        else synthTrack = { name: t.name, track: t };
      }
      // 当前名义曲目：优先当前所在段（含跨段淡化的新曲），没有则取最后一个活跃层。
      const nominal = active.filter((t) => now >= t.start - 1e-6 && (!Number.isFinite(t.end) || now < t.end - 1e-6)).pop() || active[active.length - 1];
      const primary = nominal && chosen.get(nominal) || [...chosen.values()].pop() || null;
      for (const v of oldVoices) {
        if (!usedAudios.has(v.audio)) {
          try { v.audio.pause(); } catch (e) {}
          const keep = primary ? v.audio === primary.audio : v.audio === bgmAudio;
          if (!keep) disposeAudio(v.audio);
        }
      }
      if (primary) {
        if (bgmAudio && bgmAudio !== primary.audio && !usedAudios.has(bgmAudio)) disposeAudio(bgmAudio);
        bgmAudio = primary.audio; bgmSrc = primary.url;
        currentBgm = primary.name; currentUrl = primary.url;
      } else if (!active.length) {
        if (bgmAudio) { try { bgmAudio.pause(); } catch (e) {} }
        currentBgm = null; currentUrl = '';
      }
      if (synthTrack) {
        currentBgm = synthTrack.name; currentUrl = '';
        ensureSynth(synthTrack.name, synthTrack.track, now);
      } else stopSynth();
      bgmVoices.clear();
      for (const [t, v] of chosen) bgmVoices.set(t, v);
    }
    // 兼容手工入口：BGM 播放统一由时间轴计划同步。
    function startBgm(name) {
      if (name !== undefined && silent(name)) { stopBgm(); return; }
      syncBgmLayers(MW.S.time);
    }
    function noise(dur, freq, gain, type = 'sine') {
      const a = ensure(); if (!a) return;
      const o = a.createOscillator(); o.type = type; o.frequency.value = freq;
      const g = a.createGain(); g.gain.value = gain;
      const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq * 1.6; f.Q.value = 1.2;
      o.connect(f); f.connect(g); g.connect(master);
      o.start(); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur); o.stop(a.currentTime + dur + .05);
    }
    function synthSfx(name) {
      const a = ensure(); if (!a) return;
      if (name.includes('雷') || name.includes('thunder')) {
        const b = a.createBufferSource();
        const len = a.sampleRate * 1.2, data = a.createBuffer(1, len, a.sampleRate), ch = data.getChannelData(0);
        for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
        b.buffer = data; const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700;
        const g = a.createGain(); g.gain.value = .5; b.connect(f); f.connect(g); g.connect(master); b.start();
      } else if (name.includes('门') || name.includes('door')) {
        noise(.5, 180, .25, 'sawtooth'); setTimeout(() => noise(.3, 90, .18), 120);
      } else if (name.includes('翻页') || name.includes('paper')) {
        noise(.18, 1800, .12, 'triangle');
      } else {
        noise(.35, 320, .16, 'sine');
      }
    }
    function sfx(name,offset=0) {
      if (!MW.S.sound||silent(name))return;
      const url=assetURLFor(name);
      if (!url) { if(!MW.echoCast()&&offset<.25)synthSfx(String(name));return; }
      try {
        const a=new Audio(url);
        const mediaGain=MW.mediaVolumeGain?MW.mediaVolumeGain(name):1;
        a.crossOrigin='anonymous';a.playbackRate=playingRate();
        routeElement(a);a.volume=elementVolume(a, mediaGain);voices.push(a);
        const release=()=>{voices=voices.filter(x=>x!==a);};
        a.onended=a.onerror=release;
        if(offset>.07)a.currentTime=offset;
        a.play().catch(e=>{if(e.name!=='AbortError')release();});
      } catch { /* 无法解码的录音不应变成提示音 */ }
    }
    function stopVoices(){
      for(const a of voices){a.onended=a.onerror=null;a.pause();a.removeAttribute('src');a.load();}
      voices=[];delayed=[];stopMagic();cancelSpeak();
    }
    function originalTracks(seg){
      // 内核真值优先：Segment.audio 已按 Echo 规则算好 SE/Voice 分类、星标延迟与
      // min(delay, duration-1) 截断；旧编译产物缺字段时回退到原文重解析。
      if (Array.isArray(seg.audio)) {
        return seg.audio
          .filter(e => e && e.kind !== 'bgm' && !silent(e.name))
          .map(e => ({
            name: e.name,
            voice: !!e.voice || e.kind === 'voice',
            kind: e.kind || (e.voice ? 'voice' : 'se'),
            seconds: e.asterisk != null ? Number(e.asterisk) : 0,
            delay: Math.max(0, Number(e.delay) || 0),
          }));
      }
      const cues=MW.parseLine(seg.raw||MW.getLine(seg.line)).sounds||[];
      const pending=cues.map(raw=>{const [name,hint='']=raw.split(';');return {name:cleanName(name),hint:hint.trim()};});
      return (seg.scene.sfx||[]).filter(name=>!silent(name)).map(name=>{
        const i=pending.findIndex(s=>s.name===cleanName(name)), hint=i<0?'':pending.splice(i,1)[0].hint;
        // 「;*」标记的是配音时长，「;数字」是音效进入的帧数。普通音效不应让 TTS 失声。
        const voice=hint.startsWith('*')||/^(?:@?voice[:/]|@\/(?:voice|convert)\/)/i.test(cleanName(name));
        return {name,voice,seconds:voice&&/^\*\d+(?:\.\d+)?$/.test(hint)?Number(hint.slice(1)):0,delay:/^\d+$/.test(hint)?Number(hint):0};
      });
    }
    // TTS 与声音魔术师由 features/stage 的独立模块提供；BGM/音效/媒体音量仍统一在此处。
    const Tts = MW.Features.Stage.createSoundTts({
      MW, clamp, assetURLFor: (name) => assetURLFor(name), playingRate,
    });
    const { cancelSpeak, scriptSkipsSpeech, speak, speakDialogue, pauseSpeech, resumeSpeech, isSpeaking } = Tts;
    const mediaGainFor = (c) => MW.mediaVolumeGain ? MW.mediaVolumeGain(c.name) : 1;
    const Magic = MW.Features.Stage.createSoundMagic({
      MW, assetURLFor: (name) => assetURLFor(name), cleanName, originalTracks, ensure,
      getAc: () => ac, getMaster: () => master, playingRate, cancelSpeak, unlock, mediaGainFor,
    });
    const { tracks, trackURL, stopMagic, stopAudition, startMagic, auditionVoice } = Magic;
    // 自定义轨道上的音频 cue：进入片段时播放，离开/暂停时停下
    const cueAudios = new Map();
    function stopCueAudios() {
      for (const it of cueAudios.values()) { try { it.a.pause(); } catch (e) {} }
      cueAudios.clear();
    }
    function syncCueAudio(frame) {
      const tl = MW.S.tl, list = (tl && tl.cues) || [], fps = (tl && tl.fps) || 30;
      const live = new Set();
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.kind !== 'audio' || c.muted) continue;
        const len = Math.max(1, c.frames || 0);
        if (frame < c.start || frame >= c.start + len) continue;
        const P = c.params || {};
        const url = assetURLFor(P.src) || '';
        if (!url) continue;
        const key = i + ':' + P.src;
        live.add(key);
        let it = cueAudios.get(key);
        if (!it) { const a = new Audio(url); a.crossOrigin = 'anonymous'; routeElement(a); it = { a }; cueAudios.set(key, it); }
        const a = it.a, timing = StageDomain.mediaTiming(P);
        a.volume = clamp((MW.S.volume || 0) * timing.volume, 0, 1);
        a.playbackRate = clamp(timing.rate * playingRate(), .125, 8);
        a.loop = timing.loopMode === 'loop';
        const dur = Number.isFinite(a.duration) ? a.duration : 0;
        const offset = StageDomain.mediaOffset(timing.from, (frame - c.start) / fps * timing.rate, dur, timing.loopMode);
        if (dur > 0 && Math.abs((a.currentTime || 0) - offset) > 0.35) { try { a.currentTime = offset; } catch (e) {} }
        if (a.paused) a.play().catch(() => {});
      }
      for (const [key, it] of cueAudios) if (!live.has(key)) { try { it.a.pause(); } catch (e) {} cueAudios.delete(key); }
    }
    function onSegment(seg){
      const {S}=MW;
      if(!S.playing||!S.sound||!seg)return;
      syncBgmLayers(S.time);
      syncCueAudio(S.time);
      const frame=S.time,fps=S.tl?.fps||30,start=seg.stmtStart??seg.start;
      const jumped=lastFrame>=0&&(frame<lastFrame-.1||frame-lastFrame>Math.max(6,fps*.24*playingRate()));
      const changed=!current||current.start!==start||current.doc!==S.doc||current.raw!==seg.raw||jumped;
      if(changed||current.tl!==S.tl||current.line!==seg.line){
        // 画面参数触发重编译时，正在播放的声音仍按原位置继续。
        const next=tracks(seg),signature=JSON.stringify([fps,seg.stmtEnd||seg.end,!!next.noSpeech,next]);
        const reset=changed||signature!==current.signature;
        if(reset){
          stopVoices();delayed=next;
          if(S.tts&&seg.dialogue&&!next.noSpeech&&!scriptSkipsSpeech()&&!next.some(x=>x.voice&&trackURL(x)))speakDialogue(seg.dialogue);
        }
        current={line:seg.line,start,doc:S.doc,raw:seg.raw,tl:S.tl,signature,resumeMagic:!reset&&current.resumeMagic};
      }
      // 逐帧同步会按全局 BGM 计划处理换曲/交叉淡化；同一曲目跳转时复用同一元素并重新对齐。
      if(current.resumeMagic||playbackRate!==playingRate()){
        stopMagic();current.resumeMagic=false;
        delayed=delayed.filter(c=>!c.magic).concat(tracks(seg).filter(c=>c.magic));
      }
      if(delayed.length)delayed=delayed.filter(c=>{
        const delta=frame-start-c.delay;
        if(delta<0)return true;
        if(c.magic)startMagic(c,start+c.delay,seg.stmtEnd||seg.end,fps);
        else sfx(c.name,delta/fps);
        return false;
      });
      lastFrame=frame;
      const speed=playingRate();
      if(playbackRate!==speed){playbackRate=speed;for(const v of bgmVoices.values())v.audio.playbackRate=speed;for(const a of voices)a.playbackRate=speed;}
    }
    function setPlaying(playing){
      const {S}=MW;
      if(playing||!S.sound)stopAudition();
      if(!playing||!S.sound){
        for(const v of bgmVoices.values()){try{v.audio.pause();}catch(e){}}
        bgmAudio?.pause();
        if(bgmNodes.length)stopSynth();
        for(const it of cueAudios.values()){try{it.a.pause();}catch(e){}}
        stopMagic();if(current)current.resumeMagic=true;
        for(const a of voices)a.pause();
        pauseSpeech();
        if(!S.sound)restart();
        return;
      }
      // 从静止画面点播放也要播当前句，正常暂停则接回同一条录音，不要从头重复。
      const seg=MW.segAt(S.time);
      if(current&&Math.abs(lastFrame-S.time)>.1)restart();
      if(current){
        resumeSpeech();
        for(const a of voices)if(a.paused&&!a.ended)a.play().catch(()=>{});
      }
      onSegment(seg);
    }
    function restart(){
      current=null;lastFrame=-1;stopVoices();stopBgm();stopCueAudios();
    }
    MW.on('project', () => { restart(); releaseBgm(); });
    MW.on('doc', () => { if (isSpeaking() && scriptSkipsSpeech()) cancelSpeak(); });
    return { tracks, trackURL, originalTracks, auditionVoice, stopAudition, assetURLFor, routeElement, unlock, setVolume, startBgm, stopBgm, onSegment, ensure, setPlaying, restart, sfx, audioStream, speak, speakDialogue, cancelSpeak, scriptSkipsSpeech };
  })();
  MW.StageSound = Sound;

  let proofFrameBuf = null;

  const opacityTracks=new WeakMap();
  MW.fadeOpacity=(c,lt)=>{
    if(!c.params?.opacityKeys)return clamp(lt/c.frames,0,1);
    if(!opacityTracks.has(c))opacityTracks.set(c,{keys:JSON.parse(c.params.opacityKeys)});
    return clamp(MW.SceneEngine.pose(opacityTracks.get(c),lt).o/100,0,1);
  };

  /* ---------------- 内聚子模块装配（经典脚本，均先于 stage.js 加载） ---------------- */
  const Assets = MW.Features.Stage.createStageAssets({
    MW, gif: Gif, makeCanvas, clamp,
    getOffline: () => offline,
    getCollecting: () => collecting,
    getVisibleImages: () => visibleImages,
    invalidate,
  });
  const {
    requireAsset, trackVideo, readyImg, wildcardFrames, voiceEnvelope, spineFrame, gifFrame,
    resolveAnimAsset, getImage, portraitImg, preloadAsset, preloadSeg, preload,
    beginFrameDeps, endFrameDeps, getFrameImageRecords, imageCacheSize, reset: resetAssets,
  } = Assets;

  const Background = MW.Features.Stage.createStageBackground({
    width: W, height: H, MW,
    painters: { paintStreet, paintHall, paintStudy, paintWindow, paintVoid },
    getOffline: () => offline, getProofing: () => proofing,
    getImage, gifFrame, requireAsset, invalidate,
    getCollecting: () => collecting, getBctx: () => bctx,
    makeCanvas, previewStats,
  });
  const { paintBg, resetBackdrop } = Background;

  const Keying = MW.Features.Stage.createVideoKeying({
    MW, clamp, num, makeCanvas,
    getOffline: () => offline, getRenderScale: () => renderScale,
    morphKeyAlpha,
  });
  const { keyedVideo, sampleKeyColor, sampleKeyBorder } = Keying;

  const Frames = MW.Features.Stage.createVideoFrames({
    W, H, MW, clamp, num, StageDomain, makeCanvas,
    getOffline: () => offline, liveCues,
  });
  const {
    videoFrameCfg, videoFrameRec, videoFramePos, loadVideoFrame, prepareVideoFrames, drawVideoSource,
    markUsed: markFrameVideoUsed, rotateUsed: rotateFrameUsed, reset: resetFrames, getLastUsed: getLastUsedFrameVideos,
  } = Frames;

  const Playback = MW.Features.Stage.createVideoPlayback({
    MW, clamp, makeCanvas,
    getOffline: () => offline, getProofing: () => proofing,
    invalidate, rotateFrameUsed,
  });
  const {
    videoURL, getVideo, prepareVideos, releaseVideos, settle, keepFrame,
    markUsed: markVideoUsed, getLastUsed: getLastUsedVideos, reset: resetVideos,
  } = Playback;

  const PostFx = MW.Features.Stage.createPostFx({
    width: W, height: H, MW, clamp, seeded, mod, num, smooth, ease, makeCanvas,
    getBufSize: () => ({ w: buf ? buf.width : W, h: buf ? buf.height : H }),
    getDefaultSource: () => buf,
    getRenderScale: () => renderScale,
    isProofing: () => proofing,
    portraitImg,
  });
  const {
    aux, auxCanvas, syncSize: syncPostFxSize, paintBlurredBackground, applyChroma,
    drawChannels, drawLens, drawFxShot, compositeTransition,
  } = PostFx;

  const Effects = MW.Features.Stage.createSceneEffects({
    W, H, MW, clamp, seeded, smooth, num, mod, ease, getImage,
  });
  const { actFor, drawEmo, drawParticles } = Effects;

  const Sprites = MW.Features.Stage.createSpriteRenderer({
    clamp, StageDomain, curveOffsetAt, spineFrame, gifFrame, resolveAnimAsset, wildcardFrames, voiceEnvelope,
    getFps: () => MW.S.tl?.fps || 30,
    getRenderScale: () => renderScale,
    isTransparentMode: () => transparentMode,
    isProofing: () => proofing,
  });
  const { drawSprite, spriteBlinkTick, spriteMouthTick } = Sprites;

  const Overlays = MW.Features.Stage.createSceneOverlays({
    W, H, MW, clamp, seeded, smooth, ease, portraitImg,
    fontStack: FONT_STACK, layoutText, labelSpans, drawRichChars,
  });
  const { drawReplay, drawTitle, drawProp, drawTitleFx, drawSubtitle, drawGrid, drawSafe } = Overlays;

  const BubbleDynamic = MW.Features.Stage.createBubbleDynamic({
    W, H, MW, clamp, customFontFamily, echoWrapModeOf, labelSpans, layoutText, baselineOffset, bubbleFontHeight,
  });
  const { dynamicBubbleMetrics, dynamicHeaderMetrics } = BubbleDynamic;

  const BubbleHp = MW.Features.Stage.createBubbleHp({ clamp, portraitImg, fontStack: FONT_STACK });
  const { drawHpLabel } = BubbleHp;

  const Samples = MW.Features.Stage.createBubbleSamples({
    MW, clamp, makeCanvas, customFontFamily, layoutText, drawRichChars, drawHpLabel,
    bubblePlan, headerBubble, baselineOffset, dynamicBubbleMetrics, drawDynamicNineSlice,
  });
  const { textSample, paintBubbleSample, dynamicSample, paintDynamicSample, renderBubbleTextPng, measureBubbleText } = Samples;

  const BubbleChat = MW.Features.Stage.createBubbleChat({
    MW, clamp, getImage,
    drawBubble: (g, b, seg, pal, t, alpha) => drawBubble(g, b, seg, pal, t, alpha),
  });
  const { drawChatWindow } = BubbleChat;

  const Interaction = MW.Features.Stage.createStageInteraction({
    W, H, MW, clamp,
    getShell: () => shell, getFrameEl: () => frameEl,
    stagePoint, hitTest, frameAt, invalidate, draw,
    isDirty: () => dirty, clearDirty: () => { dirty = false; },
    setZoom,
  });
  const { bindStage, reset: resetInteraction, applyShellTransform, getDrag, isDragging, editMediaEntry, applyEdits } = Interaction;

  const Ui = MW.Features.Stage.createStageUi({ MW, clamp, getProofing: () => proofing });
  const { updateBadges } = Ui;

  // 截图与离线出片都要在素材就绪后重新取样，不能提交加载占位图。
  async function readyFrame(dest,t,opts){
    const S=MW.S,doc=S.doc,tl=S.tl;
    const seg=MW.segAt(t);
    const fps=S.tl?.fps||30;
    const waits=[];
    if (defaultMetricsLoading) waits.push(defaultMetricsLoading);
    if(!offline)waits.push(document.fonts.load('28px "Source Han Sans CN"'));
    const gifWait = (k) => { if (!k || !Gif?.isGif?.(k)) return; Gif.preload(k); const p = Gif.when(k); if (p) waits.push(p); };
    (seg?.scene?.sprites||[]).forEach(sp=>{
      gifWait(sp.portrait);
      if(sp.portrait){const wc=wildcardFrames(sp.portrait);if(wc?.loading)waits.push(wc.loading);}
      if(sp.spriteMeta){
        gifWait(sp.spriteMeta.eye); gifWait(sp.spriteMeta.mouth);
        if(sp.spriteMeta.eye){const wc=wildcardFrames(sp.spriteMeta.eye);if(wc?.loading)waits.push(wc.loading);}
        if(sp.spriteMeta.mouth){const wc=wildcardFrames(sp.spriteMeta.mouth);if(wc?.loading)waits.push(wc.loading);}
        if(sp.spriteMeta.voiceAsset){const env=voiceEnvelope(sp.spriteMeta.voiceAsset,fps,sp.spriteMeta.tick||1);if(env?.loading)waits.push(env.loading);}
      }
      (sp.layers||[]).forEach(l=>{if(l.portrait){gifWait(l.portrait);const wc=wildcardFrames(l.portrait);if(wc?.loading)waits.push(wc.loading);}});
    });
    gifWait(seg?.scene?.background?.key);
    (seg?.scene?.bubbles||[]).forEach((b)=>{
      gifWait(b.image);
      Object.values(b.glyphs||{}).slice(0,8).forEach(gifWait);
    });
    if(waits.length)await Promise.all(waits);
    if(offline)await prepareVideoFrames(t, t+1);
    for(let pass=0;pass<5;pass++){
      if(doc!==S.doc||tl!==S.tl)throw Error('工程已改变，请重新截图');
      const deps=beginFrameDeps();
      let proofRes=null;
      try{proofRes=proof(dest,S.doc,S.tl,t,false,opts);}finally{endFrameDeps();}
      // 首帧绘制才首次遇到的 GIF：等解码完成后重画，保证截图/离线出片拿到正确帧而不是占位图。
      const gifPending = Gif?.pending?.() || [];
      if(gifPending.length){await Promise.all(gifPending);continue;}
      if(deps.size){
        await Promise.all([...deps].map(r=>r.loading));
        for(const r of deps){
          if(r.loadError)throw r.loadError;
          if(r.state==='failed')throw Error('工程字体加载失败：'+r.family);
        }
        continue;
      }
      const pending=getFrameImageRecords().filter(r=>r&&!r.ready);
      const usedVideos=getLastUsedVideos();
      const bad=[...usedVideos].find(r=>r.error||r.el.error);
      if(bad)throw Error('无法解码音视频：'+bad.src+' '+(bad.el.error?.message||''));
      if(!pending.length&&[...usedVideos].every(r=>r.ready&&!r.el.seeking&&r.el.readyState>=2&&(!offline||r.movieAudio))){
        const used=[...usedVideos, ...getLastUsedFrameVideos()];
        if(opts?.trackStatic){
          let until=t;
          if(!used.length&&proofRes?.frame&&proofRes?.seg&&!MW.S.view.subtitles){
            // 仅当无视频/无动图且所有静态条件满足时返回可复用的帧边界（不包含 until）。
            const rawUntil=staticUntil(proofRes.frame,proofRes.seg,t);
            if(rawUntil>t+1)until=rawUntil;
          }
          return {used,staticUntil:until};
        }
        return used;
      }
      await Promise.all(pending.map(async r=>{try{await r.img.decode();r.ready=true;}catch{const raw=String(r.url||'').split('path=').pop()||'';let name=raw;try{name=decodeURIComponent(raw);}catch{}throw Error('图片缺失或损坏：'+name);}}));
      await settle(12000);
    }
    const stalled=[...getLastUsedVideos()].filter(r=>!r.ready||r.el.seeking||r.el.readyState<2||(offline&&!r.movieAudio));
    const names=(stalled.length?stalled:[...getLastUsedVideos()]).map(r=>r.src).slice(0,3);
    throw Error('素材定位超时，请检查：'+(names.join('、')||'当前帧的图片'));
  }
  function paintNativeBubble(canvas,geom){
    const text='测试气泡文本\nTest Bubble',pad=48;
    const w=Math.ceil(geom.w)+2*pad,h=Math.ceil(geom.h)+2*pad;
    if(!(w>0&&h>0)||w>8192||h>8192||w*h>8388608)return;
    canvas.width=w;canvas.height=h;
    canvas.style.cssText=`position:absolute;left:-${pad}px;top:-${pad}px;pointer-events:none`;
    const b={...geom,x:pad,y:pad,text,color:geom.fill,spans:[{text}],effectFrames:0};
    drawBubble(canvas.getContext('2d'),b,{start:0,end:1,line:-1,scene:{}},look(),0,1);
  }
  MW.Stage = {
    videoURL,textSample,paintBubbleSample,paintNativeBubble,headerBubble,renderBubbleTextPng,dynamicSample,paintDynamicSample,
    bubbleText: measureBubbleText,
    applyEdits,
    editMediaEntry,
    init, resize, draw, renderThumb,proof,liveCues,visibleBubbles,frameAt,hitTest,
    /** 返回可放进 font 样式的字体族栈：工程里填的 fontfile 经 FontFace 动态加载。
     *  普通模式媒体预览据此显示工程真实自定义字体，避免与舞台预览字体不一致。 */
    fontFamily: customFontFamily,
    /** 回声工坊 Sprite 眨眼时序（只读语义探针）：eyeLen 帧序列 + 正态间隔，供 parity 验收。 */
    blinkTick: (eyeLen, meanSec, stdSec, fps, localF, seedKey) =>
      spriteBlinkTick(eyeLen, meanSec, stdSec, fps, localF, seedKey),
    /** 回声工坊 Sprite 口型时序（只读语义探针）：
     *  无语音或非说话角色口型恒帧 0（core/Sprite.py:54）；供 parity 验证「仅首个角色说话」。 */
    mouthTick: (mouthLen, meta, fps, relF) =>
      spriteMouthTick(mouthLen, meta, fps, relF),
    /** 把任意时间点 t 的完整 1920×1080 场景缩放到目标 canvas（供右键剧本预览等无副作用复用） */
    renderFrame(dest, t, opts = {}) {
      if (!dest || !MW.S.doc || !MW.S.tl) return false;
      const seg = MW.segmentAt ? MW.segAt(t) : MW.segAt(t);
      if (seg) preloadSeg(seg, MW.S.tl.fps || 30);
      const sc = targetScale();
      const pw = Math.round(W * sc), ph = Math.round(H * sc);
      if (!proofFrameBuf) proofFrameBuf = makeCanvas(pw, ph);
      else if (proofFrameBuf.width !== pw || proofFrameBuf.height !== ph) { proofFrameBuf.width = pw; proofFrameBuf.height = ph; }
      proof(proofFrameBuf, MW.S.doc, MW.S.tl, t, !!opts.withoutText, opts);
      const dg = dest.getContext('2d');
      dg.save();
      dg.setTransform(1, 0, 0, 1, 0, 0);
      dg.clearRect(0, 0, dest.width, dest.height);
      dg.drawImage(proofFrameBuf, 0, 0, dest.width, dest.height);
      dg.restore();
      return true;
    },
    prepareSeg(seg) { preloadSeg(seg, MW.S.tl?.fps || 30); },
    resolveLineFrame(lineNo) {
      const n = Math.max(1, Number(lineNo) || 1);
      let seg = MW.segmentForScriptLine ? MW.segmentForScriptLine(n) : MW.segmentOfLine?.(n);
      if (!seg) return { seg: null, frame: 0, exact: false };
      if (!(seg.frames > 0) && MW.S.tl?.segments) {
        seg = MW.S.tl.segments.find((s, i) => i >= (seg.index || 0) && (s.frames || 0) > 0)
          || [...MW.S.tl.segments].reverse().find((s) => (s.frames || 0) > 0)
          || seg;
      }
      const s0 = seg.stmtStart ?? seg.start ?? 0;
      const s1 = seg.stmtEnd ?? seg.end ?? s0;
      const span = Math.max(0, s1 - s0);
      const mid = span > 0.2 ? s0 + Math.min(18, span * 0.6) : s0;
      // frame：这句气泡文字全部露出来之后的一帧（不早于原来的行内位置，不超过句尾），预览用它。
      // start：句首帧，跳转和播放都从这里开始，不能停在预览那一帧。
      let full = -Infinity;
      for (const b of seg.scene?.bubbles || []) {
        if (!b.persistent && b.chatHistory == null && b.text) full = Math.max(full, bubbleFullFrame(b, seg));
      }
      const cap = Math.max(s0, s1 - 1 / (MW.S.tl?.fps || 30));
      const frame = Number.isFinite(full)
        ? Math.min(cap, Math.max(Math.min(mid, cap), full + 1))
        : Math.min(s1 - 0.05, mid);
      return { seg, frame, start: s0, exact: seg.line === n };
    },
    /** 右键预览本句时自动播放本句台词：只播放本句绑定的语音轨；无语音的句子保持静音，不触发系统朗读。 */
    hidePreviewVoice() {
      const snd = MW.StageSound;
      try { snd?.stopAudition?.(); snd?.cancelSpeak?.(); } catch (e) {}
    },
    playPreviewVoice(info) {
      const snd = MW.StageSound;
      if (!snd || !info?.seg || !info.exact || !info.seg.dialogue) return false;
      const seg = info.seg;
      const tracks = typeof snd.tracks === 'function' ? snd.tracks(seg) : [];
      const voices = (tracks || []).filter((c) => c && c.voice);
      if (!voices.length || tracks?.noSpeech || snd.scriptSkipsSpeech?.()) return false;
      if (!MW.S.sound || !MW.S.volume) { MW.toast?.('试听本句需要先打开声音并调高音量', 'warn', 1600); return false; }
      this.hidePreviewVoice?.();
      try {
        const fps = MW.S.tl?.fps || 30;
        const start = seg.stmtStart ?? seg.start ?? 0;
        const end = seg.stmtEnd ?? seg.end ?? start;
        const seconds = Math.max(0.2, ((end - start) || seg.frames || 0) / fps);
        const p = snd.auditionVoice(voices, seconds);
        if (p && typeof p.catch === 'function') p.catch((e) => MW.toast?.(e?.message || String(e), 'warn'));
        return true;
      } catch (e) { MW.toast?.(e?.message || String(e), 'warn'); return false; }
    },
    showLinePreview(lineNo, opts = {}) {
      let box = document.querySelector('#rglLinePreview');
      if (!box) {
        box = document.createElement('div');
        box.id = 'rglLinePreview';
        box.className = 'rgl-linepreview';
        box.hidden = true;
        document.body.appendChild(box);
      }
      if (!box._boundEvents) {
        box._boundEvents = true;
        box._offAsset = MW.on('asset-loaded', () => {
          if (box.hidden || !box._previewState) return;
          if (box._redrawRAF) return;
          box._redrawRAF = requestAnimationFrame(() => {
            box._redrawRAF = 0;
            const cv = box.querySelector('canvas.lp-canvas');
            if (cv && !box.hidden && box._previewState) MW.Stage.renderFrame(cv, box._previewState.frame);
          });
        });
        document.addEventListener('pointerdown', (ev) => {
          if (!box.hidden && box._previewState?.pinned && !ev.target.closest('#rglLinePreview')) {
            MW.Stage.hideLinePreview();
          }
        });
        document.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape' && !box.hidden) {
            ev.preventDefault(); ev.stopPropagation();
            MW.Stage.hideLinePreview();
          }
        }, true);
      }
      if (box._previewState?.voice) MW.Stage.hidePreviewVoice();
      const n = Math.max(1, Number(lineNo) || 1);
      const info = MW.Stage.resolveLineFrame(n);
      const fps = MW.S.tl?.fps || 30;
      const text = MW.getLine ? MW.getLine(n) : '';
      const metaText = info.seg
        ? `${info.exact ? '' : `延续第 ${info.seg.line} 行 · `}句首帧 ${Math.round(info.start)} · 整句预览帧 ${Math.round(info.frame)} · ${fmtTime(info.frame, fps)}`
        : '暂无画面段';
      const pinned = opts.pinned !== false;
      box._previewState = { lineNo: n, frame: info.frame, start: info.start, pinned, voice: false, onClose: opts.onClose || null };
      box.classList.toggle('pinned', pinned);
      box.innerHTML = `
        <div class="lp-head">
          <div class="lp-title"><span class="lp-no">第 ${n} 行</span><span class="lp-meta">${esc(metaText)}</span></div>
          ${pinned ? '<button type="button" class="lp-close" data-lp="close" aria-label="关闭预览">×</button>' : ''}
        </div>
        <div class="lp-stage"><canvas class="lp-canvas" width="512" height="288"></canvas></div>
        <pre>${esc(text) || '（空行）'}</pre>
        ${pinned ? `<div class="lp-foot">
          <button type="button" class="lp-btn" data-lp="stage">在舞台定位</button>
          <button type="button" class="lp-btn primary" data-lp="play">定位并播放</button>
        </div>` : ''}`;
      box.hidden = false;
      const cv = box.querySelector('canvas.lp-canvas');
      if (cv) MW.Stage.renderFrame(cv, info.frame);
      const rect = box.getBoundingClientRect();
      const x = clamp((opts.x ?? 180), 12, Math.max(12, window.innerWidth - rect.width - 12));
      const y = clamp((opts.y ?? 120), 12, Math.max(12, window.innerHeight - rect.height - 12));
      box.style.left = x + 'px';
      box.style.top = y + 'px';
      if (opts.playVoice) box._previewState.voice = !!MW.Stage.playPreviewVoice(info);
      box.querySelectorAll('[data-lp]').forEach((btn) => {
        btn.onclick = async (ev) => {
          ev.stopPropagation();
          const act = btn.dataset.lp;
          if (act === 'close') { MW.Stage.hideLinePreview(); return; }
          MW.Stage.hideLinePreview();
          if (MW.S.mode === 'normal' && MW.setMode) await MW.setMode('pro');
          MW.selectLine?.(n, { seek: false });
          // 定位与播放都从句首开始；预览那一帧只是为了看清整句。
          if (info.seg) MW.seekFrame?.(info.start ?? info.frame);
          if (act === 'play') MW.play?.();
        };
      });
      return box;
    },
    hideLinePreview() {
      const box = document.querySelector('#rglLinePreview');
      if (!box) return;
      const onClose = box._previewState?.onClose;
      if (box._previewState?.voice) MW.Stage.hidePreviewVoice();
      box.hidden = true;
      box.classList.remove('pinned');
      box._previewState = null;
      if (typeof onClose === 'function') onClose();
    },
    compositeTools:{ease,look,getImage,spineFrame,gifFrame,gifWhen: (key) => Gif?.when?.(key) || null,paintBg,getVideo,syncVideo,trackVideo,keepFrame,keyedVideo,sampleKeyColor,sampleKeyBorder,releaseVideos,actFor,drawEmo,drawTitleFx,
      drawParticles,drawCurtain,drawLens,drawChannels,drawFxShot,lensFilterString,aux,compositeTransition},
    propThumb(cv,key){drawProp(cv.getContext('2d'),{name:'',key,x:cv.width/2,y:cv.height/2+8,scale:cv.height/260,alpha:100},look());},
    backgroundThumb: (key, w = 160, h = 90) => {
      const c = makeCanvas(w, h);
      const g = c.getContext('2d');
      g.save(); g.scale(w / W, h / H);
      paintBg(g, key, 0, look(), null);
      g.restore();
      return c;
    },
    invalidate,
    get previewStats() { return { ...previewStats }; },
    get dirty() { return dirty; },
    clearDirty: () => { dirty = false; },
    setZoom: (z) => setZoom(z),
    setFullRes: (on) => { forceFullRes = !!on; invalidate(); },
    async screenshot(){
      const t=Math.floor(MW.S.time),dest=makeCanvas(W,H);
      try{
        await readyFrame(dest,t,{});
        const a=document.createElement('a');
        a.href=dest.toDataURL('image/png');a.download=`moworkshop-frame-${t}.png`;a.click();
        MW.toast('当前帧已导出 PNG');
      }catch(e){MW.toast('截图失败：'+e.message,'warn');}
    },
    prepare: preload,
    // 离线时不能使用预览的旧帧占位。素材解码、视频定位完成后才提交画面。
    async movieFrame(dest,t,opts={}){
      if(!offline)throw Error('仅供离线出片页');
      return readyFrame(dest,t,opts);
    },
    settle,
  };
  function setZoom(z) {
    MW.S.view.zoom = clamp(z, 0.5, 2.2);
    resize(); MW.emit('view');
  }
  MW.setStageZoom = setZoom;
  MW.Sound = Sound;
})();
