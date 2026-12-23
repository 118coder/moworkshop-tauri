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
  const frameImages=new Set();
  let imgCache = new Map();   // url -> {img, ready}
  let lastSeg = null, lastLine = -1;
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
  // 只收集本次绘制真正用到的依赖；后台预热不应阻塞当前画面。
  let frameDependencies=null;
  function requireAsset(rec, pending) {
    if(rec && (rec.loading || rec.state==='failed' || rec.loadError)) frameDependencies?.add(rec);
    if (!collecting || !rec) return;
    if (!pending) { rec.waitAt = 0; return; }
    const now = performance.now();
    if (!rec.waitAt) rec.waitAt = now;
    const remaining = 5000 - (now - rec.waitAt);
    // 资源一直不回包时允许原来的缺失素材提示/占位，迟到的就绪事件仍会重绘最新帧。
    if (remaining > 0) collecting.wait = Math.min(collecting.wait, remaining);
    else collecting.stalled = true;
  }
  function trackVideo(rec) {
    requireAsset(rec, !rec.error && (!rec.ready || rec.el.seeking || rec.el.readyState < 2));
  }
  function trimImages() {
    if (imgCache.size < 72) return;
    for (const [key,r] of imgCache) {
      if ((!r.ready && !r.error) || visibleImages.has(key) || collecting?.images.has(key) || (offline && frameImages.has(key))) continue;
      imgCache.delete(key);
      if (imgCache.size < 64) break;
    }
  }
  let drag = null, rigView = null;
  let viewPan = { x: 0, y: 0 }, panDrag = null, lastBlockedTipAt = 0;
  function clampPan() {
    if (!shell || !frameEl || (MW.S.view?.zoom || 1) <= 1.001) { viewPan.x = 0; viewPan.y = 0; return; }
    const maxX = Math.max(0, (shell.offsetWidth - frameEl.clientWidth) / 2 + 64);
    const maxY = Math.max(0, (shell.offsetHeight - frameEl.clientHeight) / 2 + 64);
    viewPan.x = clamp(viewPan.x, -maxX, maxX);
    viewPan.y = clamp(viewPan.y, -maxY, maxY);
  }
  function applyShellTransform() {
    if (!shell) return;
    clampPan();
    if (viewPan.x === 0 && viewPan.y === 0) shell.style.transform = '';
    else shell.style.transform = `translate(calc(-50% + ${Math.round(viewPan.x)}px), calc(-50% + ${Math.round(viewPan.y)}px))`;
  }
  const wildcardCache = new Map(); // pattern -> { frames: string[], loading: Promise|null }
  const voiceEnvCache = new Map(); // "asset|fps|tick" -> { env: number[], loading: Promise|null }

  function readyImg(rec) {
    return rec && rec.ready && !rec.error && rec.img?.complete && rec.img.naturalWidth > 0 ? rec.img : null;
  }

  function wildcardFrames(key, warm = false) {
    if (!MW.hasWildcard?.(key)) return null;
    const raw = String(key).trim();
    const cacheKey = `${MW.S.source?.path || ''}::${raw}`;
    let rec = wildcardCache.get(cacheKey);
    if (!rec) {
      rec = { frames: [], loading: null };
      wildcardCache.set(cacheKey, rec);
      if (MW.api?.assetFrames) {
        rec.loading = MW.api.assetFrames(raw).then((r) => {
          rec.frames = Array.isArray(r?.frames) ? r.frames : [];
          if (wildcardCache.get(cacheKey) === rec) rec.frames.slice(0, 2).forEach(f => getImage(f, true));
        }).catch(e => { rec.frames = []; if(offline)rec.loadError=e; }).finally(() => {
          rec.loading = null;
          if (wildcardCache.get(cacheKey) === rec) invalidate();
        });
      }
    }
    if (!warm) requireAsset(rec, !!rec.loading);
    return rec;
  }

  function voiceEnvelope(asset, fps, tick, warm = false) {
    if (!asset) return null;
    const key = `${asset}|${fps}|${tick}`;
    let rec = voiceEnvCache.get(key);
    if (!rec) {
      rec = { env: null, loading: null };
      voiceEnvCache.set(key, rec);
      if (MW.api?.audioEnvelope) {
        rec.loading = MW.api.audioEnvelope(asset, fps, tick).then((r) => {
          rec.env = Array.isArray(r?.envelope) ? r.envelope : [];
        }).catch(e => { rec.env = []; if(offline)rec.loadError=e; }).finally(() => {
          rec.loading = null;
          if (voiceEnvCache.get(key) === rec) invalidate();
        });
      }
    }
    if (!warm) requireAsset(rec, !!rec.loading);
    return rec;
  }

  function spineFrame(key,t,actor,fps) {
    return MW.Spine?.frame(key,t,actor,requireAsset,fps);
  }
  /* GIF 时间基准对齐 Spine 的 per-actor clock：角色第一次出场的帧为 0，
     之后每句都沿用同一时钟取模，所以换句不会从第一帧重来；背景按首次出现的媒体帧计时。 */
  let gifClockTl = null, gifFirstByActor = new Map(), gifFirstByKey = new Map();
  function gifRebuildClocks() {
    const tl = MW.S?.tl;
    if (gifClockTl === tl) return;
    gifClockTl = tl;
    gifFirstByActor = new Map();
    gifFirstByKey = new Map();
    for (const seg of tl?.segments || []) {
      const at = seg.stmtStart ?? seg.start ?? 0;
      for (const sp of seg.scene?.sprites || []) {
        if (!sp || !sp.portrait) continue;
        const actor = sp.name || sp.slot;
        if (actor != null && !gifFirstByActor.has(actor)) gifFirstByActor.set(actor, at);
        if (!gifFirstByKey.has(sp.portrait)) gifFirstByKey.set(sp.portrait, at);
        for (const l of sp.layers || []) if (l.portrait && !gifFirstByKey.has(l.portrait)) gifFirstByKey.set(l.portrait, at);
      }
      const bg = seg.scene?.background?.key;
      if (bg) {
        if (!gifFirstByKey.has(bg)) gifFirstByKey.set(bg, at);
        const bare = String(bg).replace(/^bg:/i, '');
        if (!gifFirstByKey.has(bare)) gifFirstByKey.set(bare, at);
      }
    }
  }
  function gifFirst(key, actor) {
    gifRebuildClocks();
    if (actor != null && gifFirstByActor.has(actor)) return gifFirstByActor.get(actor);
    return gifFirstByKey.has(key) ? gifFirstByKey.get(key) : 0;
  }
  function gifFrame(key, t, actor) {
    if (!Gif || !key) return null;
    return Gif.frame(key, t, { fps: MW.S.tl?.fps || 30, first: gifFirst(key, actor) });
  }
  function resolveAnimAsset(key, tickIdx = 0) {
    if (!key || MW.isBuiltinMedia?.(key)) return null;
    const wc = wildcardFrames(key);
    if (wc) {
      if (!wc.frames.length) return null;
      const idx = clamp(Math.floor(tickIdx), 0, wc.frames.length - 1);
      const img = readyImg(getImage(wc.frames[idx]));
      if (!offline && wc.frames.length > 1) {
        for (let d = 1; d <= Math.min(2, wc.frames.length - 1); d++) getImage(wc.frames[(idx+d) % wc.frames.length], true);
      }
      return img;
    }
    return readyImg(getImage(key));
  }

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
    bindStage();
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
    drag = rigView = lastSeg = null;
    viewPan = { x: 0, y: 0 }; panDrag = null;
    if (shell) shell.style.transform = '';
    for (const rec of videos.values()) { rec.el.pause(); rec.el.removeAttribute('src'); rec.el.load(); }
    videos.clear(); usedVideos.clear(); lastUsedVideos.clear();
    for (const rec of _customFonts.values()) if (rec.face) document.fonts.delete(rec.face);
    _customFonts.clear(); wildcardCache.clear(); voiceEnvCache.clear(); imgCache.clear(); visibleImages.clear();
    Gif?.reset?.(); gifClockTl = null;
    if (typeof videoFrameImgs !== 'undefined') {
      for (const r of videoFrameImgs.values()) { r.img.onload = r.img.onerror = null; }
      videoFrameImgs.clear(); videoFrameRecs.clear(); usedFrameVideos = new Set(); lastUsedFrameVideos = new Set();
    }
    resetType();
    // 不能把上一部作品的最后一帧带到新工程里。
    if (!offline && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function preloadAsset(k) {
    if (!k || MW.isBuiltinMedia?.(k)) return;
    if (MW.Spine?.is(k)) MW.Spine.entry(k);
    if (Gif?.isGif?.(k)) Gif.preload(k);
    if (wildcardFrames(k, true)) return;
    getImage(k, true);
  }

  function preloadSeg(seg, fps = 30) {
    if (!seg?.scene) return;
    (seg.scene.sprites || []).forEach((sp) => {
      preloadAsset(sp.portrait);
      if (sp.spriteMeta) {
        preloadAsset(sp.spriteMeta.eye);
        preloadAsset(sp.spriteMeta.mouth);
        if (sp.spriteMeta.voiceAsset) voiceEnvelope(sp.spriteMeta.voiceAsset, fps, sp.spriteMeta.tick || 1, true);
      }
      (sp.layers || []).forEach((l) => preloadAsset(l.portrait));
    });
    const bg = seg.scene.background?.key;
    if (bg && (MW.isFilePath(bg) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(bg))) preloadAsset(bg);
    (seg.scene.bubbles || []).forEach((b) => {
      preloadAsset(b.image);
      Object.values(b.glyphs || {}).slice(0, 8).forEach(preloadAsset);
      preloadAsset(b.mainHpStyle?.fgPath);
      preloadAsset(b.mainHpStyle?.bgPath);
      (b.headers || []).forEach((h) => {
        preloadAsset(h.hpStyle?.fgPath);
        preloadAsset(h.hpStyle?.bgPath);
      });
      const cw = b.chatHistory == null ? null : MW.S.tl?.chatWindows?.[b.chatHistory];
      if (!cw) return;
      preloadAsset(cw.image);
      (cw.messages || []).slice(-8).forEach((m) => {
        preloadAsset(m.bubble?.image);
        Object.values(m.bubble?.glyphs || {}).slice(0, 4).forEach(preloadAsset);
        preloadAsset(m.animation);
      });
    });
  }

  // 当前画面提交后再预取临近两段。只预热少数直用图，不展开整本素材库。
  function warmNext(seg) {
    clearTimeout(warmTimer);
    if (!seg || offline) return;
    warmTimer = setTimeout(() => {
      if (lastSeg !== seg || imgCache.size >= 96) return;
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

  function preload() {
    if (!MW.S.doc) return;
    // 只预热当前帧用到的素材，避免几十张 4K 图同时解码把渲染进程撑爆
    const seg = MW.segAt(MW.S.time);
    if (!seg) return;
    preloadSeg(seg, MW.S.tl?.fps || 30);
  }

  /* ---------------- 素材加载 ---------------- */
  function getImage(key, warm = false) {
    if (!key || MW.isBuiltinMedia?.(key) || MW.hasWildcard?.(key)) return null;
    const url = MW.assetURL(key === 'liu' || key === 'cui' ? key + '-normal' : key);
    if (!url) return null;
    if (!warm) {
      if (frameDependencies) frameImages.add(url);
      collecting?.images.add(url);
    }
    let rec = imgCache.get(url);
    if (rec) {
      if (!warm) { imgCache.delete(url); imgCache.set(url, rec); }
    } else {
      trimImages();
      rec = { img: new Image(), ready: false, url };
      imgCache.set(url, rec);
      const done = ok => {
        if (imgCache.get(url) !== rec) return;
        rec.ready = ok; rec.error = !ok;
        invalidate(); MW.emit('asset-loaded', url);
      };
      rec.img.onload = () => {
        // 预热图在后台先解码完（并在小画布上触碰一次完成纹理上传）再标记 ready；
        // 切场景首帧不必再同步解码/上传 4K 图，避免像“强制刷新”一样停一下再跳新画面。
        if (warm && !offline && rec.img.decode) {
          rec.img.decode().then(() => {
            try { const warmCanvas = makeCanvas(2, 2); warmCanvas.getContext('2d').drawImage(rec.img, 0, 0, 2, 2); } catch (_) {}
            done(true);
          }, () => done(true));
        } else done(true);
      };
      rec.img.onerror = () => done(false);
      if (warm && !offline) rec.img.decoding = 'async';
      rec.img.src = url;
    }
    if (!warm) requireAsset(rec, !rec.ready && !rec.error);
    return rec;
  }

  // 内置立绘也是透明 PNG。保留原图的 Alpha 与颜色，不再对白底做二次抠图。
  function portraitImg(key) {
    const rec = key ? getImage(key) : null;
    return readyImg(rec);
  }

  function drawCover(g, img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const scale = Math.max(W / iw, H / ih);
    const w = iw * scale, h = ih * scale;
    g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  }

  /* 回声透明底预览底图（canvas.png 棋盘格 + 标尺）。只在界面预览里显示，透明通道出片时绝不绘制。 */
  let echoCheckerImg = null, echoCheckerWanted = false;
  function echoChecker() {
    if (!echoCheckerWanted) {
      echoCheckerWanted = true;
      echoCheckerImg = new Image();
      echoCheckerImg.onload = echoCheckerImg.onerror = () => { invalidate(); MW.emit('asset-loaded', echoCheckerImg.src); };
      echoCheckerImg.src = 'assets/echo/canvas.png';
    }
    requireAsset(echoCheckerImg, !echoCheckerImg.complete);
    return echoCheckerImg && echoCheckerImg.complete && echoCheckerImg.naturalWidth > 0 ? echoCheckerImg : null;
  }

  /* ---------------- 背景绘制 ----------------
   * 对齐回声工坊 Background（Medias.py:1656）：
   * - 内置色键：black/white/greenscreen/notetext 为整屏纯色，empty 为全透明（不涂任何底色）；
   * - 图片：按 Background 自身的 pos（左上角）与 scale（原图像素 × scale）直接贴图，不做 cover 裁切或额外暗角；
   * - 程序化 `bg:street` 等仅用于摸工坊示例工程。 */
  // 街景和大厅本身不随时间变化。仅在原位、无旋转/缩放偏移、完全不透明时
  // 才复用同尺寸的底图；带光尘的书房、移动镜头、半透明叠化仍逐帧画。
  let staticBackdrop=null;
  function paintBackdrop(g,key,t,pal,painter){
    const {width:w,height:h}=g.canvas;
    const m=g.getTransform();
    if(!collecting||g!==bctx||g.globalAlpha!==1||g.globalCompositeOperation!=='source-over'
        ||g.filter!=='none'||m.a!==w/W||m.d!==h/H||m.b||m.c||m.e||m.f){
      painter(g,t,pal);return;
    }
    const last=staticBackdrop;
    if(!last||last.key!==key||last.pal!==pal||last.canvas.width!==w||last.canvas.height!==h){
      const surface=makeCanvas(w,h), layer=surface.getContext('2d',{alpha:false});
      layer.setTransform(m);painter(layer,t,pal);
      staticBackdrop={canvas:surface,pal,key};
    }else previewStats.reusedBackgrounds++;
    g.setTransform(1,0,0,1,0,0);g.drawImage(staticBackdrop.canvas,0,0);
  }
  function paintBg(g, bg, t, pal, seg) {
    const rawKey = typeof bg === 'string' ? bg : (bg && (bg.key || bg.name)) || 'void';
    const k = String(rawKey || 'void').replace(/^bg:/, '');
    const kl = k.trim().toLowerCase();
    const pos = bg && typeof bg === 'object' && Array.isArray(bg.pos) ? bg.pos : null;
    const bx = pos ? Number(pos[0]) || 0 : 0;
    const by = pos ? Number(pos[1]) || 0 : 0;
    const sc = bg && typeof bg === 'object' && Number(bg.scale) > 0 ? Number(bg.scale) : 1;
    g.save();
    // 回声 Background(filepath='empty')：Surface(1920×1080) 填 (0,0,0,0)；界面预览铺 canvas.png 棋盘格，出片保持透明。
    if (kl === 'empty' || kl === 'none' || kl === 'na' || kl === 'transparent') {
      if (!offline) {
        const ck = echoChecker();
        if (ck) g.drawImage(ck, 0, 0, Math.min(W, ck.naturalWidth), Math.min(H, ck.naturalHeight), 0, 0, W, H);
      }
      g.restore();
      return;
    }
    // 回声内置纯色（MediaObj.cmap）
    const solid = {
      black: '#000000',
      white: '#ffffff',
      greenscreen: 'rgb(0,177,64)',
      notetext: 'rgb(118,185,0)',
    }[kl];
    if (solid) {
      g.fillStyle = solid;
      g.fillRect(bx, by, W, H);
      g.restore();
      return;
    }
    if (MW.isFilePath(k) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(k)) {
      const gifImg = gifFrame(k, t, null);
      const rec = gifImg ? null : getImage(k);
      const bgImg = gifImg || (rec && rec.ready ? rec.img : null);
      if (bgImg) {
        const iw = bgImg.naturalWidth || bgImg.width;
        const ih = bgImg.naturalHeight || bgImg.height;
        g.drawImage(bgImg, bx, by, iw * sc, ih * sc);
      } else if (rec && rec.error && !proofing && !offline) {
        const label = String(k).split(/[\\/]/).pop() || k;
        g.save();
        g.fillStyle = 'rgba(28, 16, 16, 0.85)';
        g.fillRect(0, 0, W, H);
        g.fillStyle = 'rgba(255, 196, 196, 0.92)';
        g.font = '600 28px "PingFang SC",sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(`背景缺失或损坏：${label}`, W / 2, H / 2);
        g.restore();
      }
      // 素材尚未解码或缺失时不涂假底色，等 asset-loaded 触发重绘（透明/纯图与回声一致）。
      g.restore();
      return;
    }
    switch (k) {
      case 'street': paintBackdrop(g,k,t,pal,paintStreet); break;
      case 'hall': paintBackdrop(g,k,t,pal,paintHall); break;
      case 'study': paintStudy(g, t, pal); break;
      case 'window': paintWindow(g, t, pal); break;
      default: paintVoid(g, t, pal, k); break;
    }
    g.restore();
  }

  /* ---------------- Sprite 眨眼 / 嘴型 / 组合立绘 ---------------- */
  function drawSpriteBitmap(g, sp, pal, img, x, y, noGlow = false) {
    const natural = sp.fit === 'natural';
    const height = 1000 * (sp.scale || 1);
    const col = sp.color || pal.accent;
    // 透明/黑白蒙版导出禁止烘焙角色发光光晕，避免 Premiere 轨道遮罩出现异常白色/彩色外描边。
    const showGlow = !noGlow && sp.primary && renderScale >= 1 && !(transparentMode && proofing);
    if (img && natural) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const dw = iw * (sp.scale || 1), dh = ih * (sp.scale || 1);
      if (showGlow) {
        g.save();
        g.shadowColor = col + '55'; g.shadowBlur = 34;
        g.drawImage(img, x, y, dw, dh);
        g.restore();
      } else {
        g.drawImage(img, x, y, dw, dh);
      }
      return true;
    }
    if (img) {
      const w = height * (img.width / img.height);
      if (showGlow) {
        g.save();
        g.shadowColor = (sp.color || pal.accent) + '88';
        g.shadowBlur = 26;
        g.drawImage(img, x - w / 2, y - height, w, height);
        g.restore();
      } else {
        g.drawImage(img, x - w / 2, y - height, w, height);
      }
      return true;
    }
    return false;
  }

  function spriteBlinkTick(eyeLen, meanSec, stdSec, fps, localF, seedKey) {
    return StageDomain.spriteBlinkTick(eyeLen, meanSec, stdSec, fps, localF, seedKey);
  }

  function spriteMouthTick(mouthLen, meta, fps, relF) {
    if (mouthLen <= 1) return 0;
    // 回声工坊 Sprite.get_tick（core/Sprite.py:54）：audio is None 时口型常驻帧 0。
    // 没有语音就绝不循环张嘴——否则同屏次要角色会「跟着一起说话」。
    if (!meta?.voiceAsset) return 0;
    const envRec = voiceEnvelope(meta.voiceAsset, fps, meta.tick || 1);
    return StageDomain.spriteMouthTick(mouthLen, meta, fps, relF, envRec?.env);
  }

  /* ---------------- 立绘 ---------------- */
  function drawSprite(g, sp, pal, t, primaryLine, isCurrent, act, segStart = 0) {
    const alpha = clamp(sp.alpha, 0, 100) / 100;
    const natural = sp.fit === 'natural';
    const height = 1000 * (sp.scale || 1);
    let x = sp.x, y = sp.y;
    const pt = curveOffsetAt(sp, t);
    if (pt) { x = pt[0]; y = pt[1]; }
    const col = sp.color || pal.accent;
    g.save();
    g.globalAlpha = alpha;
    const fList = [];
    if (g.filter && g.filter !== 'none') fList.push(g.filter);
    if (sp.brightness != null && Math.abs(sp.brightness - 100) > 0.5) {
      fList.push(`brightness(${(clamp(sp.brightness, 0, 300) / 100).toFixed(3)})`);
    }
    if (act && act.flash > 0) {
      fList.push(`brightness(${(1 + act.flash * 2.5).toFixed(2)}) saturate(${(1 - act.flash).toFixed(2)})`);
    }
    if (fList.length) g.filter = fList.join(' ');

    if (Array.isArray(sp.layers) && sp.layers.length) {
      for (const layer of sp.layers) {
        const subSp = {
          ...sp,
          name: layer.name || sp.name,
          portrait: layer.portrait || '',
          x: (pt ? pt[0] - sp.x : 0) + (layer.x || 0),
          y: (pt ? pt[1] - sp.y : 0) + (layer.y || 0),
          scale: layer.scale || 1,
          fit: layer.fit || 'natural',
          layers: null,
          curvePath: null,
        };
        const subImg = subSp.portrait ? spineFrame(subSp.portrait,t,subSp.name) || gifFrame(subSp.portrait, t, subSp.name || subSp.slot) || resolveAnimAsset(subSp.portrait, Math.floor(t)) : null;
        if (subImg) drawSpriteBitmap(g, subSp, pal, subImg, subSp.x, subSp.y);
      }
      g.restore();
      return;
    }

    const key = sp.portrait;
    const wcMain = wildcardFrames(key);
    const fps = MW.S.tl?.fps || 30;
    const sm = sp.spriteMeta;
    const tickDiv = Math.max(1, sm?.tick || 1);
    const relF = Math.max(0, t - segStart);
    const localStep = Math.floor(relF / tickDiv);
    const wcEye = sm?.eye ? wildcardFrames(sm.eye) : null;
    const wcMouth = sm?.mouth ? wildcardFrames(sm.mouth) : null;
    const mainLen = Math.max(1, wcMain?.frames?.length || 1);
    const tF = sm ? (localStep % mainLen) : (mainLen > 1 ? localStep % mainLen : 0);
    const actor = sp.name || sp.slot;
    // GIF 立绘按 actor 全局时钟取帧（与 Spine 一致），取不到时回退原图/首帧。
    const img = key ? spineFrame(key,t,actor) || gifFrame(key, t, actor) || resolveAnimAsset(key, tF) : null;

    if (sp.mirror) {
      let cx = x;
      if (natural) {
        const iw = img ? (img.naturalWidth || img.width) : height * 0.7;
        cx = x + iw * (sp.scale || 1) / 2;
      }
      g.translate(cx, 0);
      g.scale(-1, 1);
      g.translate(-cx, 0);
    }
    const drewMain = drawSpriteBitmap(g, sp, pal, img, x, y);
    if (sm && (sm.eye || sm.mouth)) {
      if (sm.eye) {
        const eLen = Math.max(1, wcEye?.frames?.length || 1);
        const eTick = spriteBlinkTick(eLen, sm.blinkMean || 4, sm.blinkStd || 1, fps, t, sp.name || key || 'eye');
        const eyeImg = gifFrame(sm.eye, t, actor) || resolveAnimAsset(sm.eye, eTick);
        if (eyeImg) drawSpriteBitmap(g, sp, pal, eyeImg, x, y, true);
      }
      if (sm.mouth) {
        const mLen = Math.max(1, wcMouth?.frames?.length || 1);
        // 回声工坊原生规则（core/ScriptParser.py:1706）：精灵立绘仅 char_set 首个角色、
        // 且该行带星标语音时才由 audio 驱动口型；其余角色口型常驻帧 0（闭嘴沉默）。
        // sp.primary 已由 featured 判定为「对话中的说话角色」，非说话角色一律不张嘴。
        const mTick = (sp.primary && sm.voiceAsset)
          ? spriteMouthTick(mLen, sm, fps, relF)
          : 0;
        const mouthImg = gifFrame(sm.mouth, t, actor) || resolveAnimAsset(sm.mouth, mTick);
        if (mouthImg) drawSpriteBitmap(g, sp, pal, mouthImg, x, y, true);
      }
    }
    if (!drewMain) {
      // 无立绘：剪影占位（有真实尺寸时按真实尺寸）
      const iw = natural ? height*.7 : height * 0.46;
      const ih = natural ? height*1.3 : height;
      const left = natural ? x : x - iw / 2;
      const top = natural ? y : y - ih;
      const grad = g.createLinearGradient(0, top, 0, top + ih);
      grad.addColorStop(0, col + '22'); grad.addColorStop(1, 'rgba(0,0,0,.35)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(left, top + ih);
      g.quadraticCurveTo(left + iw * .02, top + ih * .52, left + iw * .2, top + ih * .3);
      g.quadraticCurveTo(left + iw * .38, top + ih * .12, left + iw * .5, top + ih * .12);
      g.quadraticCurveTo(left + iw * .62, top + ih * .12, left + iw * .8, top + ih * .3);
      g.quadraticCurveTo(left + iw * .98, top + ih * .52, left + iw, top + ih);
      g.closePath(); g.fill();
      g.strokeStyle = col + '55'; g.lineWidth = 2; g.stroke();
      g.font = '500 ' + Math.round(ih * .08) + 'px "Songti SC",serif';
      g.fillStyle = col + 'aa'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText((sp.name || '?').slice(0, 1), left + iw / 2, top + ih * .45);
      if (!natural) {
        g.font = '400 22px "PingFang SC",sans-serif'; g.fillStyle = 'rgba(237,231,218,.34)';
        g.fillText(sp.name || '', x, y + 34);
      }
    }
    if (!isCurrent) g.globalAlpha = alpha * .5;
    g.restore();
  }

  /* ---------------- 气泡 ---------------- */
  // 对齐回声工坊：Text 默认 SourceHanSansCN-Regular（思源黑体），非宋体。
  // @font-face "Source Han Sans CN" 由编辑器和离线页共同加载，不依赖当前皮肤。
  const FONT_STACK = '"Source Han Sans CN","Noto Sans SC","Microsoft YaHei",sans-serif';
  const CJK_START = /^[，。、！？；：」』】）〉》”’…—～,.!?;:)\]]/;
  // 玩家在 Text 媒体里填的自定义 fontfile（Main_Text/Header_Text）经内核带出到 b.font / h.font。
  // 用 FontFace 动态加载，加载完成 emit asset-loaded 触发重绘；返回可放进 g.font 的字体族栈。
  const _customFonts = new Map(); // path -> { family, url, state }
  function customFontFamily(path) {
    if (!path || MW.isBuiltinMedia?.(path)) return FONT_STACK;
    const key = String(path);
    let rec = _customFonts.get(key);
    if (!rec) {
      let hash = 0; for (let i = 0; i < key.length; i++) hash = ((hash * 33) ^ key.charCodeAt(i)) >>> 0;
      const family = 'mwFont' + hash.toString(36);
      const url = MW.assetURL(key);
      rec = { family, url, state: url ? 'loading' : 'none' };
      _customFonts.set(key, rec);
      if (url && typeof FontFace !== 'undefined') {
        try {
          const ff = new FontFace(family, `url("${url}")`);
          rec.loading=ff.load().then((loaded) => {
            if (_customFonts.get(key) !== rec) return;
            document.fonts.add(loaded); rec.face = loaded; rec.state = 'ready'; resetType(); MW.emit('asset-loaded', url);
          }).catch(() => { rec.state = 'failed'; if (_customFonts.get(key) === rec) invalidate(); }).finally(()=>{rec.loading=null;});
        } catch { rec.state = 'failed'; }
      } else rec.state = 'none';
    }
    requireAsset(rec, rec.state === 'loading');
    return rec.state === 'ready' ? `"${rec.family}",${FONT_STACK}` : FONT_STACK;
  }
  function fontOf(size, bold = 400, family, italic = false) { return `${italic?'italic ':''}${bold} ${size}px ${family || FONT_STACK}`; }

  // 排版与逐字显示分开。按不可变 spans 的身份复用，最多保留六个缩放试排宽度。
  let layouts = new WeakMap();
  const richLabels = new Map();
  function resetType() {
    layouts = new WeakMap(); fontCenters.clear(); richLabels.clear(); staticBackdrop=null; invalidate();
  }
  function labelSpans(text) {
    if (richLabels.has(text)) return richLabels.get(text);
    const result = MW.parseRich(text);
    if (richLabels.size >= 256) richLabels.delete(richLabels.keys().next().value);
    richLabels.set(text, result);
    return result;
  }
  function layoutText(g, spans, fontSize, maxW, maxChars, glyphScale = 1, family) {
    let cache = layouts.get(spans);
    if (!cache) { cache = new Map(); layouts.set(spans, cache); }
    const key = `${fontSize}/${maxW}/${maxChars}/${glyphScale}/${family || FONT_STACK}`;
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
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (c.ch === '\n') { pushLine(); continue; }
      const hard = maxChars && line.chars.length >= maxChars;
      const over = maxW && line.width + c.w > maxW + 0.01;
      if (!manual && (hard || over) && line.chars.length) pushLine();
      line.chars.push(c); line.width += c.w;
    }
    if (line.chars.length) pushLine();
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

  function parseHpRatio(text, marker) {
    const m = /^([^/]+)\/(.+)$/.exec(String(text || '').trim());
    if (!m) return null;
    const d1 = parseFloat(m[1]), d2 = parseFloat(m[2]);
    if (!Number.isFinite(d1) || !Number.isFinite(d2) || d2 <= 0) return null;
    return { d1: clamp(d1, 0, d2), d2, text: marker === 'percent' ? Math.round((d1 / d2) * 100) + '%' : `${d1}/${d2}` };
  }

  function drawHpLabel(g, style, text, x, y, align = 'left') {
    const ratio = parseHpRatio(text, style.marker);
    if (!ratio) return false;
    const repeat = style.repeat || 0;
    const bgCnt = repeat > 0 ? Math.max(1, Math.round(ratio.d2 / repeat)) : 1;
    const fgCnt = repeat > 0 ? clamp(ratio.d1 / repeat, 0, bgCnt) : clamp(ratio.d1 / ratio.d2, 0, 1);
    const fgImg = style.fgPath ? portraitImg(style.fgPath) : null;
    const bgImg = style.bgPath ? portraitImg(style.bgPath) : null;
    const fs = style.fontSize || 28;
    const tileW = bgImg ? (bgImg.naturalWidth || 32) : Math.max(18, fs * 0.9);
    const tileH = bgImg ? (bgImg.naturalHeight || 32) : Math.max(18, fs * 0.9);
    const barW = style.width > 0 ? style.width : tileW * bgCnt;
    const sx = align === 'right' ? x - barW : align === 'center' ? x - barW / 2 : x;
    g.save();
    if (bgImg && fgImg) {
      for (let i = 0; i < bgCnt; i++) g.drawImage(bgImg, sx + (barW / bgCnt) * i, y, barW / bgCnt, tileH);
      g.save();
      g.beginPath();
      g.rect(sx, y, barW * (fgCnt / bgCnt), tileH);
      g.clip();
      for (let i = 0; i < bgCnt; i++) g.drawImage(fgImg, sx + (barW / bgCnt) * i, y, barW / bgCnt, tileH);
      g.restore();
    } else {
      g.fillStyle = 'rgba(82,93,112,.7)';
      g.beginPath(); g.roundRect(sx, y + tileH * 0.25, barW, tileH * 0.5, 4); g.fill();
      g.fillStyle = style.color || '#6ed39a';
      g.beginPath(); g.roundRect(sx, y + tileH * 0.25, barW * (fgCnt / bgCnt), tileH * 0.5, 4); g.fill();
      g.font = `400 ${Math.round(fs * 0.7)}px ${FONT_STACK}`;
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(ratio.text, sx + barW / 2, y + tileH * 0.5);
    }
    g.restore();
    return true;
  }

  function drawDynamicNineSlice(g, img, dx, dy, dw, dh, mtPos, mtEnd, fillMode) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const x1 = clamp(mtPos[0], 1, iw - 2), y1 = clamp(mtPos[1], 1, ih - 2);
    const x2 = clamp(mtEnd[0], x1 + 1, iw - 1), y2 = clamp(mtEnd[1], y1 + 1, ih - 1);
    const rw = iw - x2, bh = ih - y2;
    const cw = Math.max(1, dw - x1 - rw), ch = Math.max(1, dh - y1 - bh);
    const sx = [0, x1, x2, iw], sy = [0, y1, y2, ih];
    const dxs = [dx, dx + x1, dx + x1 + cw, dx + dw];
    const dys = [dy, dy + y1, dy + y1 + ch, dy + dh];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const sw = sx[c + 1] - sx[c], sh = sy[r + 1] - sy[r];
        const tw = dxs[c + 1] - dxs[c], th = dys[r + 1] - dys[r];
        if (sw <= 0 || sh <= 0 || tw <= 0 || th <= 0) continue;
        if (fillMode === 'collage' && (r === 1 || c === 1)) {
          for (let py = 0; py < th; py += sh) {
            for (let px = 0; px < tw; px += sw) {
              const cw2 = Math.min(sw, tw - px), ch2 = Math.min(sh, th - py);
              g.drawImage(img, sx[c], sy[r], cw2, ch2, dxs[c] + px, dys[r] + py, cw2, ch2);
            }
          }
        } else {
          g.drawImage(img, sx[c], sy[r], sw, sh, dxs[c], dys[r], tw, th);
        }
      }
    }
  }

  function messageGeometry(m,cw){
    const img=m.image&&getImage(m.image)?.img;
    let w=img?.naturalWidth?(img.naturalWidth*(m.imageScale||1)):(m.w||0);
    let h=img?.naturalHeight?(img.naturalHeight*(m.imageScale||1)):(m.h||0);
    if(!img?.naturalWidth){
      const fs=Math.max(16,m.fontSize||30), chars=Math.max(1,Array.from(m.text||'').length);
      const cols=Math.max(6,Math.min(28,Math.ceil(Math.sqrt(chars*1.8))));
      w=Math.min(cw.contentW,Math.max(240,cols*fs+56));
      const rows=Math.max(1,Math.ceil(chars/Math.max(1,Math.floor((w-56)/fs))));
      h=Math.max(66,rows*fs*(m.lineDistance||1.4)+42);
    }
    w=Math.min(cw.contentW,w||cw.contentW);
    h=Math.min(cw.contentH,h||100);
    return {w,h};
  }

  function drawChatWindow(g,b,seg,pal,t,appear){
    const cw=MW.FrameLayout.chatOf?.(b.source||b)||b.chatData;
    if(!cw)return false;
    const outer=b.image&&getImage(b.image);
    g.save();
    g.globalAlpha=appear*(b.alpha==null?1:b.alpha/100);
    if(outer?.ready){
      g.drawImage(outer.img,b.x,b.y,b.w,b.h);
    }else{
      g.fillStyle='rgba(12,14,18,.96)';
      g.beginPath();g.roundRect(b.x,b.y,Math.max(180,b.w),Math.max(160,b.h),10);g.fill();
      g.strokeStyle='rgba(232,215,180,.32)';g.lineWidth=2;g.stroke();
    }
    g.save();
    g.beginPath();g.rect(cw.contentX,cw.contentY,cw.contentW,cw.contentH);g.clip();
    const messages=cw.messages||[],sizes=messages.map(m=>messageGeometry(m.bubble,cw));
    const last=messages.at(-1),lastSize=sizes.at(-1),lastStart=last?.bubble?.startFrame??0;
    let bottom=cw.contentY+cw.contentH,hideLatest=false;
    if(last?.bubble?.effect==='run'&&t>=lastStart){
      const progress=clamp((t-lastStart)/Math.max(1,last.bubble.effectFrames||5),0,1);
      if(progress<1){hideLatest=true;bottom-=progress*((lastSize?.h||0)+cw.subDistance);}
    }
    for(let i=messages.length-1;i>=0;i--){
      if(hideLatest&&i===messages.length-1)continue;
      const m=messages[i],size=sizes[i],src=m.bubble;
      const msg={...src,persistent:true,chatHistory:undefined,x:0,y:0,w:size.w,h:size.h};
      msg.y=bottom-size.h;
      msg.x=m.align==='right'?cw.contentX+cw.contentW-size.w:cw.contentX;
      if(msg.y+cw.subDistance>=cw.contentY&&msg.y<=cw.contentY+cw.contentH)drawBubble(g,msg,seg,pal,t);
      const av=m.animation&&getImage(m.animation);
      if(av?.ready){
        const iw=av.img.naturalWidth||av.img.width,ih=av.img.naturalHeight||av.img.height;
        if(iw>0&&ih>0){
          const areaW=Math.max(1,cw.amRight-cw.amLeft),scale=Math.min(1,areaW/iw);
          const aw=iw*scale,ah=ih*scale;
          const ax=m.align==='right'?cw.x+cw.amRight-aw:cw.x+cw.amLeft;
          g.drawImage(av.img,ax,msg.y+size.h-ah,aw,ah);
        }
      }
      bottom-=size.h+cw.subDistance;
      if(bottom<cw.contentY-size.h)break;
    }
    g.restore();
    g.restore();
    return true;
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
  function baselineOffset(g,family,size,height){
    const font=fontOf(size,400,family);
    let center=fontCenters.get(font);
    if(center==null){
      g.save();g.font=font;g.textBaseline='alphabetic';
      const m=g.measureText('国Mg');g.restore();
      // 用字体本身的上下界，不根据当前台词的字形移动基线。
      center=((m.fontBoundingBoxAscent??m.actualBoundingBoxAscent)-(m.fontBoundingBoxDescent??m.actualBoundingBoxDescent))/2;
      if(fontCenters.size>=256)fontCenters.clear();
      fontCenters.set(font,center);
    }
    return height/2+center;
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
    for(let pass=0;pass<6;pass++){
      lines=layoutText(g,MW.displaySpans(b),fontSize,innerW/scale,b.lineLimit||0,b.glyphScale||1,family);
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
      const row={line,x,y,h,baseline:y+(customMargins?baselineOffset(g,family,size,h):h*.72)};
      y+=h;return row;
    });
    return {rows,lines,angle,left,top,scale,innerW,available,totalH,vShift,fontSize,customMargins,family};
  }
  function headerBubble(h,b){
    const fs=h.fontSize||b.headerFontSize||42;
    return {shape:'none',fontSize:fs,font:h.font||b.font,lineLimit:h.lineLimit||0,lineDistance:1.5,
      w:Math.max(1,b.w-(h.x||0)-12),h:b.h,align:h.align||'left',text:h.text||'',spans:labelSpans(h.text||'')};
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
    if (imageMode) {
      const gifImg = gifFrame(b.image, t, null);
      const rec = gifImg ? null : getImage(b.image);
      const bImg = gifImg || (readyImg(rec) && rec.img);
      if (bImg) {
        if (b.isDynamic && b.mtEnd) {
          drawDynamicNineSlice(g, bImg, b.x, b.y, b.w, b.h, [b.textX ?? 24, b.textY ?? 24], b.mtEnd, b.fillMode || 'stretch');
        } else {
          g.drawImage(bImg, b.x, b.y, b.w, b.h);
        }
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
        for(const {line,x,baseline} of plan.rows){
          drawRichChars(g,line,x,baseline,null,before,{family:plan.family,color:h.color||b.headerColor||pal.warm,textStyle:h.textStyle});
          before+=line.chars.length;
        }
        g.restore();
      }
    } else if (imageMode && headerSlots && b.header) {
      const hf = b.headerFontSize || 46;
      g.font = `400 ${hf}px ${customFontFamily(b.font)}`;
      g.fillStyle = b.headerColor || pal.warm;
      g.textAlign = 'left';
      const hx=b.headerX??0;
      g.fillText(b.header,b.x+hx,b.y+(b.headerY??0)+baselineOffset(g,customFontFamily(b.font),hf,hf*1.5),Math.max(1,b.w-hx-12));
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
      g.restore();g.restore();return;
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

    if (!proofing && isCurrent && !MW.S.playing && !MW.S.ui.cleanPreview) {
      g.strokeStyle = 'rgba(228,180,95,.85)'; g.lineWidth = 2; g.setLineDash([6, 6]);
      if (imageMode) g.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
      else { bubblePath(g, { ...b, x: b.x - 3, y: b.y - 3, w: b.w + 6, h: b.h + 6 }, radius + 2, 0); g.stroke(); }
      g.setLineDash([]);
    }
    g.restore();
  }

  // 只读测量：与 drawBubble 相同的排版/缩放规则，供坐标可视化与构图检查使用。
  // 不绘制、不改写任何对象或媒体。
  let _bubbleMeasureCtx = null;
  function measureBubbleText(b) {
    if (!_bubbleMeasureCtx) _bubbleMeasureCtx = makeCanvas(8, 8).getContext('2d');
    const g = _bubbleMeasureCtx;
    const base = {
      hasText: false, x: b.x || 0, y: b.y || 0, w: 0, h: 0, innerW: 0, available: 0, scale: 1, totalH: 0,
      lineCount: 0, maxLineW: 0, overflowX: false, overflowY: false, fontSize: b.fontSize || 34, lineLimit: b.lineLimit || 0,
    };
    if (b.mainHpStyle) return base;
    const {rows,angle,left,top,scale,innerW,available,totalH,vShift,fontSize,customMargins}=bubblePlan(g,b);
    if(!rows.some(r=>r.line.chars.length))return base;
    // 逐行变换四角，不能把居中短句的左边界误报为文本框左边界。
    const c=Math.cos(angle)*scale,d=Math.sin(angle)*scale;
    let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity,maxLineW=0;
    for(const row of rows){
      maxLineW=Math.max(maxLineW,row.line.width);
      for(const u of [row.x,row.x+row.line.width])for(const v of [row.y,row.y+row.h]){
        const px=base.x+left+c*u-d*v,py=base.y+top+d*u+c*v;
        x=Math.min(x,px);right=Math.max(right,px);y=Math.min(y,py);bottom=Math.max(bottom,py);
      }
    }
    const overX=Math.max(0,base.x-x,right-base.x-b.w,maxLineW*scale-innerW);
    const overY=Math.max(0,base.y-y,bottom-base.y-b.h,totalH*scale-available);
    return {hasText:true,x,y,w:right-x,h:bottom-y,innerW,available,scale,totalH,lineCount:rows.length,maxLineW,
      overX,overY,overflowX:overX>.5,overflowY:overY>.5,fontSize,lineLimit:b.lineLimit||0,textLeft:left,textTop:top,vShift,customMargins};
  }

  /* ---------------- 骰子 / 血量 / 标题 / 道具 ---------------- */
  // 画面可能在同一个检定期间被并行轨切成多段。动画只依赖事件自身的时钟。
  function replayBox(g, box) {
    g.fillStyle='rgba(14,18,25,.94)';g.strokeStyle='rgba(202,220,250,.29)';g.lineWidth=2;
    g.beginPath();g.roundRect(box.x,box.y,box.w,box.h,20);g.fill();g.stroke();
  }
  function replayText(g,text,x,y,width,size,color,align='left') {
    g.textAlign=align;g.textBaseline='middle';g.fillStyle=color;
    const bf=MW.Preferences?.current?.biaFont;
    const family=bf?`"${bf.replace(/"/g,'')}",` :'';
    g.font=`600 ${size}px ${family}"Microsoft YaHei UI",sans-serif`;
    let value=String(text);
    if(g.measureText(value).width>width && !/^\d/.test(value)){
      let out='';for(const c of value){if(g.measureText(out+c+'…').width>width)break;out+=c;}value=out+'…';
    }
    g.fillText(value,x,y,width);
  }
  function drawReplay(g,scene,t,boxes) {
    const prefs=MW.Preferences.current, dice=scene.dice;
    const size=clamp(Math.round(prefs.biaSize*H),32,76);
    const heartGlyph=prefs.heartShape==='outline'?'♡':'♥';
    const customHeart=prefs.heartPic?portraitImg(prefs.heartPic):null;
    g.save();
    for(const box of boxes){
      const {x,y,w,h}=box;
      replayBox(g,box);
      if(box.type==='dice'){
        const p=clamp((t-dice.start)/Math.max(1,dice.end-dice.start),0,1);
        const rolling=p<.5;
        dice.items.slice(0,4).forEach((it,i)=>{
          const cy=y+68+i*108;
          if(i){g.fillStyle='rgba(202,220,250,.16)';g.fillRect(x+32,cy-54,w-64,2);}
          const shown=rolling?1+Math.floor(seeded(Math.floor(p*65),i+3)*it.faces):it.roll;
          replayText(g,it.label,x+38,cy,350,32,'#f1f4fa');
          replayText(g,'D'+it.faces,x+412,cy,156,29,'#aac8ff');
          replayText(g,it.target==null?'无目标':'目标 '+it.target,x+586,cy,186,27,'#c3ccdb');
          replayText(g,shown,x+881,cy,176,size,'#ffe0a2','center');
          const color=rolling||it.level==='无检定'?'#c3ccdb':it.success?'#87ecc9':'#ff9d99';
          replayText(g,rolling?'投掷中':it.level,x+w-40,cy,148,34,color,'right');
        });
      }else{
        const v=scene.hp[box.name], seconds=4*(t-v.start)/Math.max(1,v.end-v.start);
        const percent=v.delta<0?clamp((seconds-2)*2,0,1):clamp(seconds-1,0,1);
        const value=Math.round(v.begin+percent*v.delta),ratio=clamp(value/v.max,0,1);
        const color=v.delta<0?'#ff9d99':'#87ecc9';
        replayText(g,box.name,x+28,y+40,242,29,'#f1f4fa');
        replayText(g,`${value} / ${v.max}`,x+w-28,y+40,252,clamp(size*.62,25,40),'#f1f4fa','right');
        const gap=clamp(prefs.heartGap*W,16,60),count=Math.ceil(v.max/2),cy=y+h-36;
        if(count*gap<=w-160){
          for(let i=0;i<count;i++){
            const cx=x+28+(i+.5)*gap,fs=Math.min(gap*.94,40);
            if(customHeart){
              const hs=fs;
              g.save();g.globalAlpha=0.25;g.drawImage(customHeart,cx-hs/2,cy-hs/2,hs,hs);g.restore();
              g.save();g.beginPath();g.rect(cx-gap/2,cy-30,gap*clamp((value-2*i)/2,0,1),60);g.clip();
              g.drawImage(customHeart,cx-hs/2,cy-hs/2,hs,hs);g.restore();
            }else{
              replayText(g,heartGlyph,cx,cy,gap,fs,'#525d70','center');
              g.save();g.beginPath();g.rect(cx-gap/2,cy-30,gap*clamp((value-2*i)/2,0,1),60);g.clip();
              replayText(g,'♥',cx,cy,gap,fs,color,'center');g.restore();
            }
          }
        }else{
          g.fillStyle='#525d70';g.fillRect(x+28,cy-6,w-160,12);g.fillStyle=color;g.fillRect(x+28,cy-6,(w-160)*ratio,12);
        }
        replayText(g,(v.delta>0?'+':'')+v.delta,x+w-28,cy,100,28,color,'right');
      }
    }
    g.restore();
  }

  function drawTitle(g, title, t, seg, pal) {
    if (!title) return;
    // 按这句指令自己的起止算进度（画面可能被同时进行的演出切开）
    const t0 = seg.stmtStart != null ? seg.stmtStart : seg.start;
    const t1 = seg.stmtEnd != null ? seg.stmtEnd : seg.end;
    const p = clamp((t - t0) / Math.max(1, t1 - t0), 0, 1);
    const fade = p < .16 ? p / .16 : p > .76 ? (1 - p) / .24 : 1;
    g.save();
    g.globalAlpha = clamp(fade, 0, 1);
    g.fillStyle = 'rgba(4,5,6,.5)'; g.fillRect(0, 0, W, H);
    g.textAlign = 'center';
    g.fillStyle = pal.warm; g.fillRect(W / 2 - 1, 360, 2, 64);
    g.font = '500 64px "Songti SC","Noto Serif SC",serif';
    g.fillStyle = '#EFE7D6'; g.fillText(title, W / 2, 500);
    g.font = '400 16px "JetBrains Mono",monospace'; g.fillStyle = 'rgba(237,231,218,.4)';
    g.fillText('A  M O W O R K S H O P   S C E N E', W / 2, 560);
    g.restore();
  }

  function drawProp(g, prop, pal) {
    const x = prop.x, y = prop.y;
    g.save();
    g.globalAlpha = clamp(prop.alpha / 100, 0, 1);
    g.translate(x, y);
    const key = String(prop.key || prop.name || '');
    g.scale(prop.scale??1,prop.scale??1);
    if (key.includes('watch') || prop.name.includes('怀表')) {
      g.strokeStyle='#dbb271';g.lineWidth=9;g.beginPath();g.arc(0,-106,18,0,Math.PI*2);g.stroke();
      g.fillStyle='#f7ebd1';g.beginPath();g.arc(0,0,91,0,Math.PI*2);g.fill();g.stroke();
      g.fillStyle='#564736';for(let i=0;i<12;i++){g.fillRect(-2,-81,4,11);g.rotate(Math.PI/6);}
      g.strokeStyle='#352c24';g.lineCap='round';g.lineWidth=6;
      for(const [part,len] of [[(11+47/60)/12,43],[47/60,65]]){
        g.save();g.rotate(2*Math.PI*part);g.beginPath();g.moveTo(0,0);g.lineTo(0,-len);g.stroke();g.restore();
      }
    } else if (key.includes('flash') || prop.name.includes('手电')) {
      g.rotate(-0.5);
      g.fillStyle = '#23262b'; g.beginPath(); g.roundRect(-24, -18, 92, 36, 8); g.fill();
      g.fillStyle = '#3a3f46'; g.beginPath(); g.roundRect(44, -26, 44, 52, 6); g.fill();
      const beam = g.createLinearGradient(88, 0, 520, 0);
      beam.addColorStop(0, 'rgba(255,240,200,.55)'); beam.addColorStop(1, 'rgba(255,240,200,0)');
      g.fillStyle = beam; g.beginPath(); g.moveTo(88, -24); g.lineTo(560, -150); g.lineTo(560, 150); g.lineTo(88, 24); g.closePath(); g.fill();
      g.fillStyle = '#F4E4B8'; g.beginPath(); g.arc(88, 0, 8, 0, 7); g.fill();
    } else if (key.includes('photo') || prop.name.includes('照片')) {
      g.rotate(-0.06);
      g.fillStyle = '#D8D0BE'; g.fillRect(-90, -70, 180, 130);
      g.fillStyle = '#9A9384'; g.fillRect(-76, -58, 152, 92);
      g.fillStyle = 'rgba(40,38,34,.45)'; g.fillRect(-60, -30, 34, 62); g.fillRect(-16, -40, 30, 72); g.fillRect(24, -24, 36, 56);
      g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 1; g.strokeRect(-76, -58, 152, 92);
    } else {
      g.fillStyle = 'rgba(237,231,218,.1)'; g.strokeStyle = pal.accent + '88';
      g.beginPath(); g.roundRect(-40, -40, 80, 80, 8); g.fill(); g.stroke();
      g.fillStyle = 'rgba(237,231,218,.7)'; g.font = '500 14px "PingFang SC",sans-serif'; g.textAlign = 'center';
      g.fillText(prop.name || key, 0, 50);
    }
    g.restore();
  }

  /* ---------------- 演出：按内核编译好的结果来画 ----------------
     内核已经算好「每句指令的起止时间、此刻有哪些演出事件（cues）、各走到百分之几」，
     这里不做任何效果判断，只把正在进行的演出事件画出来。
     以后重写前端，照着同一份编译结果画就行，效果逻辑不用重写。 */
  const ease=(name,p)=>MW.Rules.ease(name,p);
  const NO_CUES = [];

  // 复用的离屏画布：缩图、色差、转场、背景虚化
  const QW = W / 4, QH = H / 4, HW = W / 2, HH = H / 2;
  let qbuf, qctx, hbuf, hctx, chan = [], abuf, actx, bgbuf, bgctx, tbuf, tctx, mbuf, mctx, noiseTile, cbuf, cctx;
  function aux() {
    if (qbuf) return;
    const bw = buf ? buf.width : W, bh = buf ? buf.height : H;
    qbuf = makeCanvas(QW, QH); qctx = qbuf.getContext('2d');
    hbuf = makeCanvas(HW, HH); hctx = hbuf.getContext('2d');
    chan = [0, 1, 2].map(() => makeCanvas(HW, HH).getContext('2d'));
    abuf = makeCanvas(bw, bh); actx = abuf.getContext('2d');
    bgbuf = makeCanvas(HW, HH); bgctx = bgbuf.getContext('2d');
    tbuf = makeCanvas(bw, bh); tctx = tbuf.getContext('2d');
    mbuf = makeCanvas(bw, bh); mctx = mbuf.getContext('2d');
  }
  function getNoise() {
    if (noiseTile) return noiseTile;
    const c = makeCanvas(256, 256), g = c.getContext('2d');
    const img = g.createImageData(256, 256);
    let seed=417;
    for (let i = 0; i < img.data.length; i += 4) {
      seed=seed*16807%2147483647;
      const v = Math.floor(seed/2147483647 * 255);
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    noiseTile = c;
    return c;
  }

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

  /** 立绘此刻的小动作：位移、缩放、旋转、闪白、头顶的情绪符号 */
  function actFor(name, live, primaryName) {
    let a = null;
    for (const { c, p, lt } of live) {
      if (c.kind !== 'act') continue;
      if (c.params?.box === '1') continue;
      if ((c.target || primaryName) !== name) continue;
      if (!a) a = { dx: 0, dy: 0, scale: 1, rot: 0, flash: 0, emo: null };
      const k = c.params.preset || (c.id === 'act.shake' ? 'shake' : ''), s = num(c.params.strength, 1), fade = 1 - p;
      switch (k) {
        case 'shake': {
          const amp = num(c.params.amp, 12) * s * fade;
          a.dx += (seeded(lt, 31) - .5) * 2 * amp;
          a.dy += (seeded(lt, 32) - .5) * 1.4 * amp;
          break;
        }
        case 'mirror': break;
        case 'jump': a.dy += -46 * s * Math.abs(Math.sin(p * Math.PI * 2)) * (1 - p * .3); break;          // 蹦两下
        case 'sway': a.dx += 26 * s * Math.sin(p * Math.PI * 4) * fade; a.rot += .035 * s * Math.sin(p * Math.PI * 4) * fade; break;
        case 'tremble': a.dx += (seeded(lt, 21) - .5) * 9 * s; a.dy += (seeded(lt, 22) - .5) * 6 * s; break;
        case 'hit': a.dx += -70 * s * Math.exp(-5 * p) * Math.cos(9 * p) * Math.min(1, p / .05); a.rot += -.05 * s * Math.exp(-4 * p); break;
        case 'nod': a.dy += 16 * s * Math.abs(Math.sin(p * Math.PI * 3)) * fade; break;
        case 'tilt': a.rot += .14 * s * Math.sin(p * Math.PI); break;
        case 'lean': a.scale *= 1 + .07 * s * Math.sin(p * Math.PI); a.dy += 14 * s * Math.sin(p * Math.PI); break;
        case 'pop': a.scale *= 1 + .2 * s * Math.sin(p * Math.PI) * (1 - p); break;
        case 'zoom': a.scale *= 1 + .55 * s * Math.min(1, p * 4) * (1 - smooth(p, .72, 1)); break;
        case 'flash': a.flash = Math.max(a.flash, Math.sin(p * Math.PI)*num(c.params.opacity,1)); break;
        case 'emo': a.emo = { kind: c.params.emo || 'sweat', p,opacity:num(c.params.opacity,1) }; break;
        default: break;
      }
    }
    return a;
  }

  const EMO = {
    sweat: { glyph: '💧', color: '#8FD1F5' }, anger: { glyph: '💢', color: '#FF7A7A' }, heart: { glyph: '❤', color: '#FF8FB8' },
    surprise: { glyph: '！', color: '#FFE08A' }, question: { glyph: '？', color: '#C9B8FF' }, exclaim: { glyph: '！', color: '#FFB36B' }, zzz: { glyph: 'Z z z', color: '#B9C6E8' },
  };
  function drawEmo(g, emo, x, y, pal) {
    const def = EMO[emo.kind] || EMO.sweat;
    const inK = smooth(emo.p, 0, .18), outK = 1 - smooth(emo.p, .78, 1);
    g.save();
    g.translate(x, y - 26 * ease('out', inK));
    g.globalAlpha = clamp(inK * outK * (emo.opacity??1), 0, 1);
    const s = .6 + .4 * ease('snap', inK);
    g.scale(s, s);
    g.fillStyle = 'rgba(8,10,14,.55)';
    g.beginPath(); g.arc(0, 0, 44, 0, 7); g.fill();
    g.fillStyle = def.color; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${/[！？]/.test(def.glyph) ? 54 : 38}px "PingFang SC","Segoe UI Emoji",sans-serif`;
    g.fillText(def.glyph, 0, 2);
    g.restore();
  }

  /* ---------------- 粒子 ---------------- */
  const PETAL = { sakura: ['#FFB7D5', '#FF9CC4', '#FFD3E4'], petal: ['#F7C6D9', '#F4D6E6', '#EFC3CF'], leaf: ['#E0A040', '#C9802E', '#B8702A'] };
  function drawParticles(g, live, t, layer, pal, screenMatrix, worldMatrix) {
    for (const cu of live) {
      if (cu.c.kind !== 'particle') continue;
      const P = cu.c.params;
      if ((P.layer || 'front') !== layer) continue;
      g.save();
      g.setTransform(P.follow==='1' || (P.follow!=='0' && layer==='back') ? worldMatrix : screenMatrix);
      if (num(P.fade,0)>0) g.globalAlpha*=clamp(cu.lt/num(P.fade,1),0,1);
      try {
      const kind = P.preset || 'dust';
      const n = Math.min(600, Math.round(num(P.amount, 40)));
      const size = num(P.size, 1), speed = num(P.speed, 1), wind = num(P.wind, 0);
      const base = cu.c.line * 97 + (layer === 'back' ? 5000 : 0);
      const areas = { full: [0, H], top: [0, H * .55], bottom: [H * .45, H], center: [H * .2, H * .8] };
      const [y0, y1] = areas[P.area || 'full'] || areas.full;
      const span = y1 - y0;
      const tt = cu.lt * speed;
      const tex=P.tex && getImage(MW.S.summary?.mediaAssets?.[P.tex] || P.tex);
      if(tex?.ready){
        const rain=kind.startsWith('rain'), rising=['bubble','firefly','smoke'].includes(kind);
        for(let i=0;i<n;i++){
          const a=seeded(i+base,1), b=seeded(i+base,2), c=seeded(i+base,3);
          const x=mod(a*W+wind*tt*(rain?45:3)+Math.sin(tt*.021+i)*(rain?0:40),W);
          const dy=mod(b*span+tt*(rain?38:1.6)*(.6+c),span);
          const y=rising ? y1-dy : y0+dy;
          const w=(12+18*c)*size,h=w*tex.img.height/Math.max(1,tex.img.width);
          g.drawImage(tex.img,x-w/2,y-h/2,w,h);
        }
        continue;
      }
      if (kind === 'smoke') {
        for (let i = 0; i < n; i++) {
          const r1 = seeded(i + base, 1), r2 = seeded(i + base, 2), r3 = seeded(i + base, 3);
          const x = mod(r1 * W + Math.sin(tt * .01 + i) * 90 + tt * wind * 6, W + 500) - 250;
          const y = H + 200 - mod(r2 * (H + 400) + tt * (1.1 + r3), H + 400);
          const r = (140 + r3 * 200) * size;
          const grad = g.createRadialGradient(x, y, 0, x, y, r);
          grad.addColorStop(0, `rgba(190,195,205,${.16 * (.5 + r1 * .5)})`); grad.addColorStop(1, 'rgba(190,195,205,0)');
          g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        }
        continue;
      }
      if (kind === 'light') {
        for (let i = 0; i < n; i++) {
          const r1 = seeded(i + base, 1), r2 = seeded(i + base, 2), r3 = seeded(i + base, 3);
          const x = mod(r1 * W + tt * 14 * (.4 + r2), W + 400) - 200;
          const y = y0 + mod(r2 * span + Math.sin(tt * .006 + i) * 120, span);
          const r = (40 + r3 * 90) * size;
          const grad = g.createRadialGradient(x, y, 0, x, y, r);
          grad.addColorStop(0, `rgba(255,240,210,${.14 * (.4 + r1 * .6)})`); grad.addColorStop(1, 'rgba(255,240,210,0)');
          g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        }
        continue;
      }
      for (let i = 0; i < n; i++) {
        const r1 = seeded(i + base, 1), r2 = seeded(i + base, 2), r3 = seeded(i + base, 3), r4 = seeded(i + base, 4);
        let x, y;
        if (/^rain/.test(kind)) {                       // 雨丝
          x = mod(r1 * (W + 400) + tt * (wind * 70 + 50), W + 400) - 200;
          y = y0 + mod(r2 * span + tt * (34 + r3 * 22), span);
          const len = (26 + r3 * 30) * size;
          g.strokeStyle = `rgba(176,204,230,${.2 + r4 * .3})`; g.lineWidth = (kind === 'rain_l' ? 2 : 1.4) * size;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x - len * .28, y + len); g.stroke();
        } else if (/^snow/.test(kind)) {
          x = mod(r1 * W + Math.sin(tt * .01 * (.6 + r3) + i) * 40 * size + tt * wind * 12, W);
          y = y0 + mod(r2 * span + tt * (0.9 + r3 * 1.6) * 1.6, span);
          const r = (1.4 + r3 * 3.2) * size;
          g.fillStyle = `rgba(246,249,252,${.3 + r4 * .5})`;
          g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        } else if (PETAL[kind]) {
          x = mod(r1 * W + tt * wind * 10 + Math.sin(tt * .02 + i) * 60, W);
          y = y0 + mod(r2 * span + tt * (1.2 + r3) * 1.5, span);
          const rot = tt * .05 * (r4 > .5 ? 1 : -1) + i;
          g.save(); g.translate(x, y); g.rotate(rot);
          g.fillStyle = PETAL[kind][i % 3]; g.globalAlpha = .55 + r4 * .4;
          const w = (kind === 'leaf' ? 15 : 11) * size;
          g.beginPath(); g.ellipse(0, 0, w, w * .48, 0, 0, 7); g.fill();
          g.restore();
        } else if (kind === 'ember' || kind === 'magic') {
          x = r1 * W + Math.sin(tt * .03 + i) * 50;
          y = y1 - mod(r2 * span + tt * (1.5 + r3 * 2), span);
          const r = (1.6 + r3 * 2.6) * size;
          const hue = kind === 'ember' ? (18 + r4 * 18) : (r4 * 360);
          g.fillStyle = `hsla(${hue},${kind === 'ember' ? 100 : 85}%,${60 + r1 * 15}%,${.4 + r4 * .5})`;
          g.shadowColor = g.fillStyle; g.shadowBlur = 12;
          g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
          g.shadowBlur = 0;
        } else if (kind === 'firefly') {
          x = r1 * W + Math.sin(tt * .013 * (.7 + r3) + i * 1.7) * 140;
          y = y0 + mod(r2 * span + Math.cos(tt * .017 * (.6 + r4) + i) * 70, span);
          const a = .12 + .88 * Math.abs(Math.sin(tt * .05 * (.6 + r3) + i));
          g.fillStyle = `rgba(214,255,150,${a * .35})`; g.beginPath(); g.arc(x, y, 9 * size, 0, 7); g.fill();
          g.fillStyle = `rgba(240,255,200,${a})`; g.beginPath(); g.arc(x, y, 2.6 * size, 0, 7); g.fill();
        } else if (kind === 'sparkle' || kind === 'star') {
          x = r1 * W; y = y0 + r2 * span;
          const a = .1 + .9 * Math.abs(Math.sin(tt * .09 * (.6 + r3) + i));
          const r = (kind === 'star' ? 2.2 : 3.4) * size * (.6 + r4 * .8);
          g.strokeStyle = `rgba(255,250,225,${a})`; g.lineWidth = 1.6; g.lineCap = 'round';
          g.beginPath(); g.moveTo(x - r * 2.6, y); g.lineTo(x + r * 2.6, y); g.moveTo(x, y - r * 2.6); g.lineTo(x, y + r * 2.6); g.stroke();
          g.fillStyle = `rgba(255,255,255,${a})`; g.beginPath(); g.arc(x, y, r * .7, 0, 7); g.fill();
        } else if (kind === 'bubble') {
          x = mod(r1 * W + Math.sin(tt * .02 + i) * 50, W);
          y = y1 - mod(r2 * span + tt * (1.4 + r3 * 1.8), span);
          const r = (6 + r3 * 14) * size;
          g.strokeStyle = `rgba(220,240,255,${.3 + r4 * .35})`; g.lineWidth = 2;
          g.fillStyle = 'rgba(220,240,255,.07)';
          g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke();
          g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(x - r * .35, y - r * .4, r * .18, 0, 7); g.fill();
        } else {                                        // dust / ash：慢慢浮着的细屑
          x = mod(r1 * W + tt * wind * 8 + Math.sin(tt * .01 + i) * 30, W);
          y = y0 + mod(r2 * span + tt * (kind === 'ash' ? 1.1 : .18) * (0.6 + r3), span);
          g.fillStyle = kind === 'ash' ? `rgba(205,205,205,${.25 + r4 * .4})` : `rgba(255,226,180,${.12 + r4 * .3})`;
          g.beginPath(); g.arc(x, y, (.9 + r3 * 2) * size, 0, 7); g.fill();
        }
      }
      } finally {g.restore();}
    }
  }

  /* ---------------- 视频 ---------------- */
  const videos = new Map();          // cue line + src -> { el, ready, error }
  // 内置短音效本地合成，可和视频共用时钟、暂停、裁剪及录制通道，不需要额外解码器。
  const toneClips=new Map();
  function toneURL(name){
    const kind=['重击','铃音','掠过','脚步'].includes(name)?name:'重击';if(toneClips.has(kind))return toneClips.get(kind);
    const rate=24000,n=Math.floor(rate*.7),bytes=new DataView(new ArrayBuffer(44+n*2));
    for(const [offset,word] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])for(let i=0;i<word.length;i++)bytes.setUint8(offset+i,word.charCodeAt(i));
    for(const [offset,value] of [[4,36+n*2],[16,16],[24,rate],[28,rate*2],[40,2*n]])bytes.setUint32(offset,value,true);
    for(const [offset,value] of [[20,1],[22,1],[32,2],[34,16]])bytes.setUint16(offset,value,true);
    let seed=19,noise=0;
    for(let i=0;i<n;i++){
      const t=i/rate,p=t*Math.PI*2,a=Math.min(1,t*450);seed=(seed*16807)%2147483647;noise=noise*.66+(seed/1073741824-1)*.34;
      const z=kind==='铃音'?(.5*Math.sin(880*p)+.19*Math.sin(1320*p))*Math.exp(-7*t):kind==='掠过'?noise*Math.sin(Math.PI*i/n)**4:kind==='脚步'?(.4*Math.sin(93*p)+noise)*Math.exp(-23*t):(.65*Math.sin(60*p+12*(1-Math.exp(-43*t)))+.75*noise)*Math.exp(-9*t);
      bytes.setInt16(44+i*2,Math.round(clamp(z*a,-1,1)*25200),true);
    }
    const url=URL.createObjectURL(new Blob([bytes.buffer],{type:'audio/wav'}));toneClips.set(kind,url);return url;
  }
  const videoURL = (key) => String(key).startsWith('tone:')?toneURL(key.slice(5)):key === '@builtin/impact.webm' ? 'assets/impact.webm' : /^(https?:|data:|blob:)/i.test(key) ? key : '/api/asset?path=' + encodeURIComponent(String(key).replace(/\\/g, '/'));
  // 内置光片由静态目录整文件返回，直接 seek 会反复回到零秒。只缓存这一段
  // 约 616 KiB 的短片，各实例共享 URL、各自保留时钟；用户长视频仍走分段流。
  let impactSource;
  function impactURL() {
    if (!impactSource) {
      impactSource = fetch(videoURL('@builtin/impact.webm')).then(async response => {
        if (!response.ok) throw Error('内置冲击光片读取失败');
        return URL.createObjectURL(await response.blob());
      }).catch(error => { impactSource = null; throw error; });
    }
    return impactSource;
  }
  function getVideo(src, line) {
    const key = (proofing&&!offline?'proof:':'') + line + ':' + src;
    let rec = videos.get(key);
    if (rec) {videos.delete(key);videos.set(key,rec);return rec;}
    const el = document.createElement('video');
    el.preload = 'auto'; el.playsInline = true; el.loop = false;
    el.muted = true;
    const changed = () => { if (videos.get(key) === rec) invalidate(); };
    el.addEventListener('loadedmetadata', () => { rec.ready = true; changed(); });
    el.addEventListener('error', () => { rec.error = true; changed(); });
    for (const ev of ['canplay', 'loadeddata', 'seeked']) el.addEventListener(ev, changed);
    rec = { el, ready: false, error: false, src, proof:proofing&&!offline };
    videos.set(key, rec);
    if (src === '@builtin/impact.webm') {
      impactURL().then(url => {
        if (videos.get(key) === rec) el.src = url;
      }).catch(() => { rec.error = true; changed(); });
    } else el.src = offline ? MW.movieURL(videoURL(src)) : videoURL(src);
    return rec;
  }
  /** 把画面里要用的视频提前加载好（最多几个，免得一次解码太多） */
  function prepareVideos() {
    const tl = MW.S.tl;
    const liveKeys=new Set((tl?.cues||[]).filter(c=>!c.muted && c.kind==='video').map(c=>c.line+':'+c.params.src));
    for (const [key,rec] of videos) if (!liveKeys.has(key)) {
      rec.el.pause();rec.el.removeAttribute('src');rec.el.load();videos.delete(key);
    }
    if (!tl || !tl.cues) return;
    let n = 0;
    for (const c of tl.cues) {
      if (c.muted || c.kind !== 'video' || !c.params || !c.params.src) continue;
      getVideo(c.params.src, c.line);
      if (++n >= 6) break;
    }
  }
  let usedVideos = new Set(), lastUsedVideos = new Set();
  /** 让视频停在 / 播在时间轴对应的位置 */
  function syncVideo(rec, cue, lt, playing) {
    usedVideos.add(rec);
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
  function releaseVideos() {
    videos.forEach((rec) => { if ((!proofing||offline||rec.proof) && !usedVideos.has(rec) && !rec.el.paused) rec.el.pause(); });
    // 长稿的每段合成都有独立的音视频时钟，勿让已经移出播放区的解码器一直常驻。
    if(videos.size>16)for(const [key,rec] of videos){
      if(videos.size<=16)break;
      if(usedVideos.has(rec)||lastUsedVideos.has(rec)||(proofing&&!offline&&!rec.proof))continue;
      rec.el.pause();rec.el.removeAttribute('src');rec.el.load();rec.frame=null;videos.delete(key);
    }
    lastUsedVideos = usedVideos;
    usedVideos = new Set();
    lastUsedFrameVideos = usedFrameVideos;
    usedFrameVideos = new Set();
  }
  /** 等刚才那一帧用到的视频跳到位（截图、导出单帧前调用）。
      不靠「跳完了」的通知：实测那个通知有时来得太早（视频其实还在跳），所以这里直接每隔一会儿看一眼实际状态；最多等 timeout 毫秒。 */
  function settle(timeout = 1500) {
    const want = [...lastUsedVideos].filter((rec) => !rec.error);
    const done = () => want.every((rec) => !rec.el.seeking && (rec.el.readyState >= 2 || (offline ? rec.error : rec.el.networkState === 3)));   // 3 = 加载失败
    if (done()) return Promise.resolve(false);
    const start = performance.now();
    return new Promise((resolve) => {
      const tick = () => { if (done() || performance.now() - start > timeout) resolve(true); else setTimeout(tick, 16); };
      tick();
    });
  }
  /** 把视频当前这一帧存一张，跳位置的那一小会儿拿它顶着（浏览器在跳的时候不给画面） */
  function keepFrame(rec, el) {
    const vw = el.videoWidth || 0, vh = el.videoHeight || 0;
    if (!vw || !vh) return;
    if (!rec.frame) rec.frame = makeCanvas(vw, vh);
    else if (rec.frame.width !== vw || rec.frame.height !== vh) { rec.frame.width = vw; rec.frame.height = vh; }
    rec.frame.getContext('2d').drawImage(el, 0, 0);
    rec.frameStamp = Number(el.currentTime) || 0;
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
  const videoKeys = new WeakMap();
  const keyLutCache = new Map();
  function keyRGB(text, fallback) {
    const s = String(text || '').trim().toLowerCase();
    let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    if (m) {
      const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    m = s.match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)/);
    if (m) return [clamp(Number(m[1]), 0, 255), clamp(Number(m[2]), 0, 255), clamp(Number(m[3]), 0, 255)];
    return fallback;
  }
  function keyHSV(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    const s = mx > 0 ? d / mx : 0;
    let h = 0;
    if (d > 0) {
      if (mx === r) h = 60 * (((g - b) / d) % 6);
      else if (mx === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
      if (h < 0) h += 360;
    }
    return [h, s, mx];
  }
  function keyLut(key, tol, soft, spill) {
    const sig = key.join(',') + '|' + tol + '|' + soft + '|' + spill;
    let lut = keyLutCache.get(sig);
    if (lut) { keyLutCache.delete(sig); keyLutCache.set(sig, lut); return lut; }
    lut = new Uint32Array(1 << 18);
    const [kr, kg, kb] = key;
    const [kh, ks] = keyHSV(kr, kg, kb);
    // 饱和键色走 HSV 色相/饱和度模型；白/灰/黑等近灰键色走 RGB 距离模型。
    const useHSV = ks > 0.12;
    const kY = 0.299 * kr + 0.587 * kg + 0.114 * kb;
    const kCb = -0.168736 * kr - 0.331264 * kg + 0.5 * kb;
    const kCr = 0.5 * kr - 0.418688 * kg - 0.081312 * kb;
    const cNorm = Math.hypot(kCb, kCr);
    const kdCb = cNorm > 1 ? kCb / cNorm : 0;
    const kdCr = cNorm > 1 ? kCr / cNorm : 0;
    const hueTol = 6 + tol * 0.78;
    const satTarget = Math.max(0, ks * 0.55);
    const satBand = 0.35;
    const softWidth = 0.035 + soft * 0.012;
    const rgbInner = 12 + tol * 2.4;
    const rgbBand = 3 + soft * 1.6;
    const rgbOuter = rgbInner + rgbBand;
    const rgbInner2 = rgbInner * rgbInner, rgbOuter2 = rgbOuter * rgbOuter;
    const sp = spill / 100;
    for (let r6 = 0; r6 < 64; r6++) {
      const r = (r6 << 2) + 2;
      for (let g6 = 0; g6 < 64; g6++) {
        const g = (g6 << 2) + 2;
        for (let b6 = 0; b6 < 64; b6++) {
          const b = (b6 << 2) + 2;
          let a = 0;
          const Y = 0.299 * r + 0.587 * g + 0.114 * b;
          const cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
          const cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
          if (useHSV) {
            const [h, s] = keyHSV(r, g, b);
            let dh = Math.abs(h - kh);
            if (dh > 180) dh = 360 - dh;
            const ds = Math.max(0, satTarget - s) / satBand;
            const dist = Math.hypot(dh / hueTol, ds);
            if (dist > 1) a = Math.round(clamp((dist - 1) / softWidth, 0, 1) * 255);
          } else {
            const dr = r - kr, dg = g - kg, db = b - kb;
            const d2 = dr * dr + dg * dg + db * db;
            if (d2 > rgbInner2) {
              if (d2 >= rgbOuter2) a = 255;
              else a = Math.round(clamp((Math.sqrt(d2) - rgbInner) / rgbBand, 0, 1) * 255);
            }
          }
          let or = r, og = g, ob = b;
          if (sp > 0 && useHSV && cNorm > 1) {
            // 沿键色色度方向去除溢色，保持亮度：例如绿幕边缘残绿会被中和成灰，而不是压暗。
            const proj = cb * kdCb + cr * kdCr;
            if (proj > 0) {
              const f = proj * sp;
              const nb = cb - f * kdCb, nr = cr - f * kdCr;
              or = Math.round(clamp(Y + 1.402 * nr, 0, 255));
              og = Math.round(clamp(Y - 0.344136 * nb - 0.714136 * nr, 0, 255));
              ob = Math.round(clamp(Y + 1.772 * nb, 0, 255));
            }
          }
          lut[(r6 << 12) | (g6 << 6) | b6] = ((or | (og << 8) | (ob << 16) | (a << 24)) >>> 0);
        }
      }
    }
    keyLutCache.set(sig, lut);
    if (keyLutCache.size > 12) keyLutCache.delete(keyLutCache.keys().next().value);
    return lut;
  }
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
  function featherKeyAlpha(src, w, h, passes) {
    let cur = src;
    for (let pass = 0; pass < passes; pass++) {
      const tmp = new Uint8Array(cur.length), out = new Uint8Array(cur.length);
      for (let y = 0; y < h; y++) {
        const base = y * w;
        for (let x = 0; x < w; x++) {
          const l = cur[base + (x > 0 ? x - 1 : 0)];
          const c = cur[base + x];
          const r = cur[base + (x < w - 1 ? x + 1 : x)];
          tmp[base + x] = (l + c + r + 1) / 3 | 0;
        }
      }
      for (let y = 0; y < h; y++) {
        const yu = y > 0 ? y - 1 : 0, yd = y < h - 1 ? y + 1 : h - 1;
        for (let x = 0; x < w; x++) {
          out[y * w + x] = (tmp[yu * w + x] + tmp[y * w + x] + tmp[yd * w + x] + 1) / 3 | 0;
        }
      }
      cur = out;
    }
    return cur;
  }
  function keyedVideo(rec, img, P) {
    const mode = String(P.key || 'none').toLowerCase();
    if (!mode || mode === 'none' || mode === 'off' || mode === '0') return img;
    const iw = img.videoWidth || img.naturalWidth || img.width || 0;
    const ih = img.videoHeight || img.naturalHeight || img.height || 0;
    if (!iw || !ih) return img;
    // 预览半分辨率输出时抠像图不必按 1280 处理，减少播放时每帧的查表与边缘处理耗时。
    const maxDim = (offline || renderScale >= 1) ? 1280 : 960;
    const scale = Math.min(1, maxDim / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale)), h = Math.max(1, Math.round(ih * scale));
    const stamp = Number(img === rec.el ? (rec.el.currentTime || 0) : (rec.frameStamp || 0));
    const tol = clamp(num(P.tolerance, 35), 0, 100);
    const soft = clamp(num(P.softness, 12), 0, 100);
    const spill = clamp(num(P.spill, 40), 0, 100);
    const edge = clamp(num(P.edge, 0), -100, 100);
    const feather = clamp(num(P.feather, 0), 0, 100);
    const key = mode === 'green' ? [0, 177, 64] : mode === 'blue' ? [0, 71, 187] : keyRGB(P.keycolor, [0, 177, 64]);
    const sig = [stamp.toFixed(4), w, h, mode, key.join(','), tol, soft, spill, edge, feather].join('|');
    let cache = videoKeys.get(rec);
    if (!cache || cache.sig !== sig) {
      if (!cache) { cache = { canvas: makeCanvas(w, h), ctx: null, sig: '' }; videoKeys.set(rec, cache); }
      if (cache.canvas.width !== w || cache.canvas.height !== h) { cache.canvas.width = w; cache.canvas.height = h; cache.ctx = null; }
      const cg = cache.ctx || (cache.ctx = cache.canvas.getContext('2d', { willReadFrequently: true }));
      cg.clearRect(0, 0, w, h);
      try { cg.drawImage(img, 0, 0, w, h); } catch (e) { return img; }
      let data;
      try { data = cg.getImageData(0, 0, w, h); } catch (e) { return img; }
      const d = data.data;
      const u32 = new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
      const lut = keyLut(key, tol, soft, spill);
      for (let k = 0; k < u32.length; k++) {
        const px = u32[k];
        const idx = ((px & 0xfc) << 10) | ((px & 0xfc00) >> 4) | ((px & 0xfc0000) >> 18);
        const out = lut[idx];
        const oa = px >>> 24;
        if (oa === 255) u32[k] = out;
        else if (oa === 0) u32[k] = 0;
        else u32[k] = (out & 0x00ffffff) | ((Math.round((out >>> 24) * oa / 255)) << 24);
      }
      if (edge !== 0 || feather > 0) {
        const n = w * h;
        let alpha = new Uint8Array(n);
        for (let k = 0; k < n; k++) alpha[k] = u32[k] >>> 24;
        if (edge !== 0) alpha = morphKeyAlpha(alpha, w, h, edge > 0, Math.abs(edge) / 100);
        if (feather > 0) {
          const blurred = featherKeyAlpha(alpha, w, h, feather >= 40 ? 2 : 1);
          const f = feather / 100;
          for (let k = 0; k < n; k++) alpha[k] = Math.round(alpha[k] * (1 - f) + blurred[k] * f);
        }
        for (let k = 0; k < n; k++) u32[k] = (u32[k] & 0x00ffffff) | (alpha[k] << 24);
      }
      cg.putImageData(data, 0, 0);
      cache.sig = sig;
    }
    return cache.canvas;
  }
  let keySampleCanvas = null;
  function sampleKeyColor(img, u, v) {
    if (!img) return null;
    if (img.readyState != null && img.readyState < 2) return null;
    const iw = img.videoWidth || img.naturalWidth || img.width || 0;
    const ih = img.videoHeight || img.naturalHeight || img.height || 0;
    if (!iw || !ih) return null;
    const sw = Math.min(5, iw), sh = Math.min(5, ih);
    const sx = Math.max(0, Math.min(iw - sw, Math.round(clamp(num(u, 0), 0, 1) * iw - sw / 2)));
    const sy = Math.max(0, Math.min(ih - sh, Math.round(clamp(num(v, 0), 0, 1) * ih - sh / 2)));
    if (!keySampleCanvas) keySampleCanvas = makeCanvas(5, 5);
    const c = keySampleCanvas;
    const cg = c.getContext('2d', { willReadFrequently: true });
    cg.clearRect(0, 0, sw, sh);
    try { cg.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh); } catch (e) { return null; }
    let r = 0, g = 0, b = 0, n = 0;
    try {
      const d = cg.getImageData(0, 0, sw, sh).data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 16) continue;
        r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
      }
    } catch (e) { return null; }
    if (!n) return null;
    const hex = (x) => Math.max(0, Math.min(255, Math.round(x / n))).toString(16).padStart(2, '0');
    return '#' + hex(r) + hex(g) + hex(b);
  }
  function sampleKeyBorder(img) {
    const pts = [[.06, .06], [.5, .06], [.94, .06], [.94, .5], [.94, .94], [.5, .94], [.06, .94], [.06, .5]];
    const rs = [], gs = [], bs = [];
    for (const [u, v] of pts) {
      const hex = sampleKeyColor(img, u, v);
      if (!hex) continue;
      rs.push(parseInt(hex.slice(1, 3), 16));
      gs.push(parseInt(hex.slice(3, 5), 16));
      bs.push(parseInt(hex.slice(5, 7), 16));
    }
    if (!rs.length) return null;
    const med = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const hx = (n) => Math.max(0, Math.min(255, med(n))).toString(16).padStart(2, '0');
    return '#' + hx(rs) + hx(gs) + hx(bs);
  }
  /* ---------------- 离线出片的视频帧缓存 ----------------
   * 服务端按导出帧率把用到的视频抽成 JPEG（`MW.S.videoFrames[src]`）；
   * 出片页按帧号取图解码，避免逐帧 `<video>.currentTime = x` 随机 seek 的百毫秒开销。
   * 没有缓存 / 图片未就绪时回退到原来的 <video> 路径。 */
  const videoFrameImgs = new Map();
  const videoFrameRecs = new Map();
  let usedFrameVideos = new Set(), lastUsedFrameVideos = new Set();
  function videoFrameCfg(src) {
    return offline && src ? (MW.S.videoFrames && MW.S.videoFrames[src]) || null : null;
  }
  function videoFrameRec(src) {
    let rec = videoFrameRecs.get(src);
    if (!rec) { rec = { el: null, src, error: false, frameStamp: 0, frameVideo: true }; videoFrameRecs.set(src, rec); }
    return rec;
  }
  function videoFramePos(cfg, cue, lt) {
    const P = cue.params || {};
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const timing = StageDomain.mediaTiming(P, {});
    const dur = Math.max(cfg.count / Math.max(1, cfg.fps), 1 / 30);
    const sourceTime = StageDomain.mediaOffset(timing.from, (lt + .5) * timing.rate / fps, dur, timing.loopMode);
    const at = timing.loop && sourceTime < dur ? sourceTime : Math.min(sourceTime, Math.max(0, dur - .025));
    // 与 <video> 取帧一致：at 落在第 k 帧时间片 [k/fps,(k+1)/fps) 就取第 k 帧。
    const idx = Math.min(cfg.count - 1, Math.max(0, Math.floor(at * cfg.fps + 1e-4)));
    return { idx, timing, at };
  }
  function loadVideoFrame(cfg, idx) {
    const key = cfg.id + ':' + idx;
    let rec = videoFrameImgs.get(key);
    if (rec) { videoFrameImgs.delete(key); videoFrameImgs.set(key, rec); return rec; }
    rec = { img: new Image(), ready: false, error: false, idx, cfg, loading: null };
    videoFrameImgs.set(key, rec);
    rec.loading = new Promise((resolve) => {
      rec.img.onload = () => { rec.ready = true; resolve(rec); };
      rec.img.onerror = () => { rec.error = true; resolve(null); };
      rec.img.src = MW.videoFrameURL ? MW.videoFrameURL(cfg.id, idx) : '';
    });
    // 只保留最近 12 帧解码图（1080p 每帧约 8MB），顺序出片时覆盖当前帧与预取帧即可。
    if (videoFrameImgs.size > 16) {
      for (const [k, r] of videoFrameImgs) {
        if (videoFrameImgs.size <= 12) break;
        if (k !== key) { r.img.onload = r.img.onerror = null; videoFrameImgs.delete(k); }
      }
    }
    return rec;
  }
  function videoFrameSlotsAt(t) {
    const out = [];
    if (!offline || !MW.S.videoFrames) return out;
    const seg = MW.segAt(t);
    if (!seg) return out;
    for (const cu of liveCues(seg, t)) {
      const c = cu.c;
      if (!c || c.kind !== 'video' || !c.params || !c.params.src) continue;
      const cfg = videoFrameCfg(c.params.src);
      if (!cfg || !(cfg.count > 0)) continue;
      const pos = videoFramePos(cfg, c, cu.lt);
      if (pos.idx >= 0 && pos.idx < cfg.count) out.push({ cfg, cue: c, lt: cu.lt, idx: pos.idx, pos });
    }
    return out;
  }
  async function prepareVideoFrames(t, prefetchAt) {
    const list = videoFrameSlotsAt(t);
    if (list.length) await Promise.all(list.map((p) => loadVideoFrame(p.cfg, p.idx).loading));
    if (prefetchAt != null) for (const p of videoFrameSlotsAt(prefetchAt)) loadVideoFrame(p.cfg, p.idx);
  }
  function drawVideoSource(g, P, source, vw, vh) {
    if (P.mode === 'bg' || P.mode === 'play') {        // 铺满画面
      const s = Math.max(W / vw, H / vh);
      const dw = vw * s, dh = vh * s;
      g.save(); g.globalAlpha = clamp(num(P.alpha, 100) / 100, 0, 1); g.drawImage(source, (W - dw) / 2, (H - dh) / 2, dw, dh); g.restore();
    } else {
      const s = num(P.scale, .4), dw = vw * s, dh = vh * s;
      const x = num(P.x, W - 490), y = num(P.y, 330);
      g.save();
      g.globalAlpha = clamp(num(P.alpha, 100) / 100, 0, 1);
      g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 30;
      g.drawImage(source, x - dw / 2, y - dh / 2, dw, dh);
      g.shadowBlur = 0; g.strokeStyle = 'rgba(237,231,218,.35)'; g.lineWidth = 3; g.strokeRect(x - dw / 2, y - dh / 2, dw, dh);
      g.restore();
    }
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
          usedFrameVideos.add(rec);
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

  /* ---------------- 带样式的标题 / 浮动文字 ---------------- */
  function drawTitleFx(g, scene, seg, t, pal) {
    const fx = scene.titleFx;
    if (!fx || !fx.styled || !scene.title) return false;
    const t0 = seg.stmtStart != null ? seg.stmtStart : seg.start, t1 = seg.stmtEnd != null ? seg.stmtEnd : seg.end;
    const p = clamp((t - t0) / Math.max(1, t1 - t0), 0, 1);
    const text = String(scene.title);
    const size = fx.size || 72;
    let alpha = p < .12 ? p / .12 : p > .8 ? (1 - p) / .2 : 1, scale = 1, dx = 0, dy = 0, shown = text.length, rot = 0;
    const k = smooth(p, 0, .35);                         // 出场
    switch (fx.anim) {
      case 'typewriter': shown = Math.ceil(k * text.length); break;
      case 'pop': scale = k < 1 ? .4 + .6 * k + .14 * Math.sin(k * Math.PI) : 1; alpha *= Math.min(1, k * 3); break;
      case 'slide': dy = (1 - ease('out', k)) * 60; alpha *= k; break;
      case 'shake': dx = (seeded(Math.floor(t / 2), 41) - .5) * 10; dy = (seeded(Math.floor(t / 2), 42) - .5) * 8; break;
      case 'wave': dy = Math.sin(t * .25) * 8; rot = Math.sin(t * .2) * .02; break;
      case 'flash': alpha *= p < .5 ? 1 : .55 + .45 * Math.abs(Math.sin(t * .8)); scale = 1 + (1 - k) * .5; break;
      default: alpha *= k;                               // fade
    }
    if (shown <= 0 || alpha <= 0) return true;
    const out = text.slice(0, shown);
    g.save();
    g.globalAlpha *= clamp(alpha, 0, 1);
    g.translate(fx.x || W / 2, fx.y || H / 2); g.rotate(rot); g.scale(scale, scale);
    g.font = `600 ${size}px "Songti SC","Noto Serif SC","Source Han Serif SC","SimSun",serif`;
    g.textBaseline = 'middle';
    g.textAlign = fx.align === 'left' ? 'left' : fx.align === 'right' ? 'right' : 'center';
    const ax = g.textAlign === 'left' ? -W / 2 + 120 : g.textAlign === 'right' ? W / 2 - 120 : 0;
    const w = g.measureText(out).width;
    if (fx.style === 'box') {
      const pad = size * .45;
      const left = g.textAlign === 'left' ? ax - pad : g.textAlign === 'right' ? ax - w - pad : ax - w / 2 - pad;
      g.fillStyle = 'rgba(6,8,12,.62)'; g.beginPath(); g.roundRect(left, -size * .72 - pad * .4, w + pad * 2, size * 1.44 + pad * .8, 10); g.fill();
    }
    if (fx.style === 'shadow') { g.shadowColor = 'rgba(0,0,0,.75)'; g.shadowBlur = size * .35; g.shadowOffsetY = size * .1; }
    if (fx.style === 'stroke') { g.lineJoin = 'round'; g.strokeStyle = 'rgba(0,0,0,.85)'; g.lineWidth = Math.max(3, size * .12); g.strokeText(out, ax, dy); }
    g.fillStyle = fx.color || '#fff';
    g.fillText(out, ax, dy);
    g.restore();
    return true;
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
    const frame=frameAt(seg,t,live,main&&drag?.seg===seg?drag:null);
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
        aux();
        bgctx.setTransform(1, 0, 0, 1, 0, 0); bgctx.globalAlpha = 1; bgctx.clearRect(0, 0, HW, HH);
        bgctx.save(); bgctx.scale(HW / W, HH / H); paintBg(bgctx, bg, t, pal, s); bgctx.restore();
        g.save(); g.filter = `blur(${(bgblur * 9).toFixed(1)}px)`; g.drawImage(bgbuf, 0, 0, W, H); g.filter = 'none'; g.restore();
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

  /* 调色/镜头滤镜纯公式在 domain/stage-math.js；这里保留舞台内部包装。 */

  /* 色差：红、蓝两个通道错开一点，再把三个通道加回去（红 + 绿 + 蓝 = 原来的颜色）。
     先用一张专门的 SVG 滤镜做（画一次就够）；万一浏览器不支持 canvas 套 SVG 滤镜，退回到「三个通道各画一张再加」的老办法。
     注意不能把三路直接加在已经画好的画面上：那样亮度会翻倍，整幅发白。 */
  const SPLIT_ID = 'mwStageSplit';
  let splitState;                                     // undefined = 还没试过；false = 浏览器不支持，走老办法
  function splitFilter(d) {
    const NS = 'http://www.w3.org/2000/svg';
    let svg = document.getElementById(SPLIT_ID);
    if (!svg) {
      svg = document.createElementNS(NS, 'svg');
      svg.id = SPLIT_ID; svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;overflow:hidden';
      svg.innerHTML = `<filter id="${SPLIT_ID}F" x="-4%" y="-4%" width="108%" height="108%" color-interpolation-filters="sRGB">
        <feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="r"/>
        <feOffset in="r" dx="0" dy="0" result="r2"/>
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="g"/>
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="b"/>
        <feOffset in="b" dx="0" dy="0" result="b2"/>
        <feComposite in="r2" in2="g" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="rg"/>
        <feComposite in="rg" in2="b2" operator="arithmetic" k1="0" k2="1" k3="1" k4="0"/>
      </filter>`;
      document.body.appendChild(svg);
    }
    const offs = svg.querySelectorAll('feOffset');
    offs[0].setAttribute('dx', d.toFixed(2)); offs[1].setAttribute('dx', (-d).toFixed(2));
    return `url(#${SPLIT_ID}F)`;
  }
  function splitWorks() {
    // 拿「左红右蓝」的小图试一下：红右移、蓝左移之后，中间那一列应该红蓝都有（变成品红）
    try {
      const src = makeCanvas(8, 8), s = src.getContext('2d');
      s.fillStyle = '#f00'; s.fillRect(0, 0, 3, 8); s.fillStyle = '#00f'; s.fillRect(3, 0, 5, 8);
      const dst = makeCanvas(8, 8), g = dst.getContext('2d');
      g.filter = splitFilter(2); g.drawImage(src, 0, 0); g.filter = 'none';
      const px = Array.from(g.getImageData(2, 4, 1, 1).data);
      return px[0] > 200 && px[2] > 200;
    } catch (e) { return false; }
  }
  function splitFallback(g, src, d) {
    aux();
    hctx.setTransform(1, 0, 0, 1, 0, 0); hctx.globalAlpha = 1; hctx.globalCompositeOperation = 'source-over';
    hctx.clearRect(0, 0, HW, HH); hctx.drawImage(src, 0, 0, HW, HH);
    const cols = ['#f00', '#0f0', '#00f'];
    chan.forEach((c, i) => {
      c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, HW, HH); c.fillStyle = cols[i]; c.fillRect(0, 0, HW, HH);
      c.globalCompositeOperation = 'multiply'; c.drawImage(hbuf, 0, 0);
      c.globalCompositeOperation = 'destination-in'; c.drawImage(hbuf, 0, 0);   // 透明的地方别变成实色
      c.globalCompositeOperation = 'source-over';
    });
    if (!cbuf) { cbuf = makeCanvas(HW, HH); cctx = cbuf.getContext('2d'); }
    cctx.setTransform(1, 0, 0, 1, 0, 0); cctx.globalAlpha = 1; cctx.globalCompositeOperation = 'source-over';
    cctx.clearRect(0, 0, HW, HH); cctx.globalCompositeOperation = 'lighter';
    cctx.drawImage(chan[0].canvas, d / 2, 0); cctx.drawImage(chan[1].canvas, 0, 0); cctx.drawImage(chan[2].canvas, -d / 2, 0);
    cctx.globalCompositeOperation = 'source-over';
    g.drawImage(cbuf, 0, 0, W, H);
  }
  function drawChannels(g, src, d) {
    if (d < .3) { g.drawImage(src, 0, 0, W, H); return; }
    g.save();
    if (splitState == null) splitState = splitWorks();
    if (splitState) { g.filter = splitFilter(d); g.drawImage(src, 0, 0, W, H); g.filter = 'none'; }
    else splitFallback(g, src, d);
    g.restore();
  }

  /** 把一张图打成马赛克后盖上去 */
  function drawPixelated(g, src, n, alpha) {
    const pw = Math.max(6, Math.round(W / n)), ph = Math.max(4, Math.round(H / n));
    qctx.setTransform(1, 0, 0, 1, 0, 0); qctx.globalAlpha = 1; qctx.imageSmoothingEnabled = false;
    qctx.clearRect(0, 0, QW, QH); qctx.drawImage(src, 0, 0, pw, ph);
    g.save(); g.imageSmoothingEnabled = false; g.globalAlpha = alpha == null ? 1 : clamp(alpha, 0, 1);
    g.drawImage(qbuf, 0, 0, pw, ph, 0, 0, W, H);
    g.restore();
  }

  function drawNoise(g, alpha, t) {
    aux();
    const tile = getNoise();
    const fr = Math.floor(t / 2);
    const ox = -Math.floor(seeded(fr, 31) * 256), oy = -Math.floor(seeded(fr, 32) * 256);
    g.save(); g.globalAlpha = clamp(alpha, 0, 1);
    g.translate(ox, oy);
    const pat = g.createPattern(tile, 'repeat');
    g.fillStyle = pat; g.fillRect(-ox, -oy, W + 256, H + 256);
    g.restore();
  }

  /** 集中线 / 速度线 */
  function drawSpeedLines(g, amt, dir, t, cx, cy) {
    if (amt <= .01) return;
    const fr = Math.floor(t / 2);
    g.save(); g.strokeStyle = '#fff'; g.lineCap = 'round';
    if (dir === 'radial' || !dir) {
      const n = 64;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + seeded(i, 71) * .1;
        const r0 = 480 + seeded(i, 72) * 300 + (fr % 2) * 46;
        const len = 140 + seeded(i + (fr % 3), 73) * 380;
        g.globalAlpha = amt * (.18 + seeded(i + (fr % 2), 75) * .4);
        g.lineWidth = 2 + seeded(i, 74) * 7;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * .82);
        g.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len) * .82);
        g.stroke();
      }
    } else {
      const horiz = dir === 'left' || dir === 'right';
      for (let i = 0; i < 46; i++) {
        const len = 120 + seeded(i, 76) * 520, w = 2 + seeded(i, 77) * 6;
        const cross = seeded(i, 78) * (horiz ? H : W);
        const travel = mod(t * 46 + seeded(i, 79) * 2400, W + 700) - 350;
        const pos = dir === 'left' ? W - travel : dir === 'up' ? H - travel : travel;
        g.globalAlpha = amt * (.18 + seeded(i, 80) * .35); g.lineWidth = w;
        g.beginPath();
        if (horiz) { g.moveTo(pos, cross); g.lineTo(pos + (dir === 'left' ? len : -len), cross); }
        else { g.moveTo(cross, pos); g.lineTo(cross, pos + (dir === 'up' ? len : -len)); }
        g.stroke();
      }
    }
    g.restore();
  }

  /** 画面滤镜里 CSS filter 做不了的那些：泛光、色差、颗粒、扫描线、光束、速度线、蒙层、黑边 */
  function drawLens(g, scene, t, seg, source=buf) {
    if (!proofing && MW.Preferences?.current?.performanceMode) return;
    const lens = scene.lens || {};
    const on = lens.bloom || lens.ca || lens.film || lens.scan || lens.godray || lens.speed || lens.mask || lens.bars || lens.pixel;
    if (!on) return;
    aux();
    const P = scene.lensParams || {};
    if (lens.pixel > .01) drawPixelated(g, source, 2 + lens.pixel * 46, clamp(lens.pixel * 1.5, 0, 1));
    if (lens.bloom > .01) {                              // 泛光：缩小、提亮、模糊，再用「滤色」叠回去
      qctx.setTransform(1, 0, 0, 1, 0, 0); qctx.globalAlpha = 1; qctx.imageSmoothingEnabled = true; qctx.globalCompositeOperation = 'source-over';
      qctx.clearRect(0, 0, QW, QH);
      qctx.filter = `brightness(${1 + num(P.threshold, .7) * .5}) blur(2px)`; qctx.drawImage(source, 0, 0, QW, QH); qctx.filter = 'none';
      g.save(); g.globalCompositeOperation = 'screen'; g.globalAlpha = clamp(lens.bloom * .6, 0, 1);
      g.filter = 'blur(10px)'; g.drawImage(qbuf, 0, 0, QW, QH, 0, 0, W, H); g.filter = 'none'; g.restore();
    }
    if (lens.film > .01) {                               // 老电影：颗粒、划痕、闪动（色差在 draw() 里排在最前面做）
      const grain = lens.film * num(P.grain, .6);
      g.save(); g.globalCompositeOperation = 'overlay'; drawNoise(g, grain * .42, t); g.restore();
      drawNoise(g, grain * .07, t);
      const fr = Math.floor(t / 3);
      g.save(); g.strokeStyle = `rgba(20,16,12,${lens.film * num(P.scratch, .4) * .5})`;
      for (let i = 0; i < 3; i++) {
        if (seeded(fr * 7 + i, 33) < .5) continue;
        const x = seeded(fr * 13 + i, 34) * W;
        g.lineWidth = .8 + seeded(fr + i, 35) * 1.6;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (seeded(fr + i, 36) - .5) * 20, H); g.stroke();
      }
      g.restore();
      const fl = lens.film * num(P.flicker, .3) * .16 * Math.sin(t * 1.7 + Math.sin(t * .37) * 3);
      if (fl > 0) { g.fillStyle = `rgba(255,244,220,${fl})`; g.fillRect(0, 0, W, H); }
      else if (fl < 0) { g.fillStyle = `rgba(0,0,0,${-fl})`; g.fillRect(0, 0, W, H); }
    }
    if (lens.scan > .01) {                               // 扫描线：隔一行暗一点，加一条慢慢下移的亮带
      g.save(); g.globalAlpha = clamp(lens.scan * .32, 0, 1);
      g.fillStyle = '#000';
      for (let y = (Math.floor(t) % 4); y < H; y += 4) g.fillRect(0, y, W, 1.6);
      g.globalAlpha = lens.scan * .12;
      const band = ((t * 3) % (H + 300)) - 150;
      const grad = g.createLinearGradient(0, band - 150, 0, band + 150);
      grad.addColorStop(0, 'rgba(255,255,255,0)'); grad.addColorStop(.5, '#fff'); grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.fillRect(0, band - 150, W, 300);
      g.restore();
    }
    if (lens.godray > .01) {                             // 光束
      const ang = (num(P.angle, 28) + Math.sin(t * .01) * 3) * Math.PI / 180;
      g.save(); g.globalCompositeOperation = 'screen';
      for (let i = 0; i < 4; i++) {
        const x0 = W * (.12 + i * .26) + Math.sin(t * .008 + i) * 60;
        const w0 = 60 + seeded(i, 81) * 120;
        const grad = g.createLinearGradient(x0, 0, x0 + Math.tan(ang) * H, H);
        grad.addColorStop(0, `rgba(255,240,205,${lens.godray * .2})`); grad.addColorStop(1, 'rgba(255,240,205,0)');
        g.fillStyle = grad;
        g.beginPath(); g.moveTo(x0 - w0 / 2, 0); g.lineTo(x0 + w0 / 2, 0); g.lineTo(x0 + Math.tan(ang) * H + w0 * 1.8, H); g.lineTo(x0 + Math.tan(ang) * H - w0 * 1.8, H); g.closePath(); g.fill();
      }
      g.restore();
    }
    if (lens.speed > .01) drawSpeedLines(g, lens.speed, lens.speedDir || 'radial', t, W / 2, H / 2);
    if (lens.mask > .01) {                               // 聚光蒙层：只照亮一个角色
      let mx = num(lens.maskX, W / 2), my = num(lens.maskY, H / 2);
      const target = (lens.maskTarget || '').trim();
      if (target) {
        const sp = (scene.sprites || []).find((s) => s.name === target);
        if (sp) {
          const natural = sp.fit === 'natural';
          const img = sp.portrait ? portraitImg(sp.portrait, sp.color) : null;
          const h = natural ? (img ? img.height * (sp.scale || 1) : 1300 * (sp.scale || 1)) : 1000 * (sp.scale || 1);
          const w = natural ? (img ? img.width * (sp.scale || 1) : 700 * (sp.scale || 1)) : h * .46;
          mx = natural ? sp.x + w / 2 : sp.x; my = (natural ? sp.y : sp.y - h) + h * .3;
        }
      }
      const r = num(lens.maskR, 420), soft = Math.max(20, num(lens.maskSoft, 240));
      const grad = g.createRadialGradient(mx, my, r * .55, mx, my, r + soft);
      grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, `rgba(0,0,0,${clamp(lens.mask * .9, 0, .95)})`);
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
    }
    if (lens.bars > .5) { g.fillStyle = '#000'; g.fillRect(0, 0, W, lens.bars); g.fillRect(0, H - lens.bars, W, lens.bars); }
  }

  /** 瞬时特效（冲击波、闪电、斩击……）：按事件走到百分之几来画 */
  function drawFxShot(g, c, p, lt, t, scene) {
    const P = c.params || {}, k = P.preset || c.id.split('.').pop();
    const s = num(P.strength, 1), fade = 1 - p;
    let cx = W / 2, cy = H / 2;
    if (P.target) {
      const sp = (scene.sprites || []).find((x) => x.name === P.target);
      if (sp) { cx = sp.x; cy = sp.fit === 'natural' ? sp.y + 400 : sp.y - 420; }
    }
    switch (k) {
      case 'shockwave': {
        const rings = Math.round(num(P.rings, 2));
        g.save(); g.strokeStyle = P.color || '#fff'; g.lineCap = 'round';
        for (let i = 0; i < rings; i++) {
          const q = clamp(p * (1 + (rings - 1) * .18) - i * .18, 0, 1);
          if (q <= 0 || q >= 1) continue;
          const e = ease('out', q);
          g.globalAlpha = (1 - e) * .9; g.lineWidth = (1 - e) * 26 + 2;
          g.beginPath(); g.ellipse(cx, cy, e * 1100 * s, e * 620 * s, 0, 0, 7); g.stroke();
        }
        g.restore();
        break;
      }
      case 'lightning': {
        const count = Math.round(num(P.count, 3)), fl = Math.floor(p * count), fq = p * count - fl;
        const a = fq < .16 ? 1 - fq / .16 : fq > .7 ? (fq - .7) / .3 * .5 : 0;
        if (a <= .01) break;
        g.save(); g.globalAlpha = clamp(a * s, 0, 1) * .85; g.fillStyle = P.color || '#fff'; g.fillRect(0, 0, W, H);
        if (fq < .3) {                                   // 第一闪带一道折线
          g.globalAlpha = .9; g.strokeStyle = '#fff'; g.lineWidth = 6; g.lineJoin = 'round';
          g.beginPath(); let x = W * (.3 + seeded(fl, 91) * .4), y = 0; g.moveTo(x, y);
          for (let i = 1; i <= 9; i++) { x += (seeded(fl * 9 + i, 92) - .5) * 190; y = H * i / 9; g.lineTo(x, y); }
          g.stroke();
        }
        g.restore();
        break;
      }
      case 'zoomblur': case 'rgb': {                     // 这两个要重画整幅画面，放在合成之后单独处理
        break;
      }
      case 'heartbeat': break;                           // 在合成时用缩放实现
      case 'slash': {
        if (p > .55) break;
        const q = p / .55, dir = P.dir || 'ltr';
        const [x0, y0, x1, y1] = dir === 'rtl' ? [0, 0, W, H] : dir === 'h' ? [-100, H * .5, W + 100, H * .48] : dir === 'v' ? [W * .5, -100, W * .52, H + 100] : [W, 0, 0, H];
        const hx = x0 + (x1 - x0) * ease('out', q), hy = y0 + (y1 - y0) * ease('out', q);
        g.save(); g.globalAlpha = (1 - q) * .95; g.lineCap = 'round';
        for (const [w, col] of [[26, 'rgba(255,255,255,.35)'], [9, '#fff']]) {
          const len = .34 + q * .2;
          g.strokeStyle = col; g.lineWidth = w;
          g.beginPath(); g.moveTo(hx - (x1 - x0) * len, hy - (y1 - y0) * len); g.lineTo(hx, hy); g.stroke();
        }
        g.restore();
        break;
      }
      case 'impact': case 'rays': {
        const burst = k === 'impact' ? 1 - smooth(p, 0, .6) : (1 - smooth(p, .25, 1));
        drawSpeedLines(g, s * burst, P.dir || 'radial', t, cx, cy);
        if (k === 'impact' && p < .14) { g.save(); g.globalAlpha = (1 - p / .14) * .55 * s; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.restore(); }
        break;
      }
      case 'noise': drawNoise(g, s * fade * .85, t + lt * 13); break;
      default: break;
    }
  }

  /* ---------------- 22 种转场：abuf 是出发画面，buf 是到达画面 ---------------- */
  function compositeTransition(g, A, B, tr, p, t) {
    const d = tr.dir || 'right';
    const col = tr.color || '#000';
    const e = ease('inout', p);
    const full = (img) => g.drawImage(img, 0, 0, W, H);
    // 遮罩类：先画出发画面，再把到达画面「挖」出形状盖上去
    // 遮罩类：先把形状画在专门的遮罩画布上，再一次性「挖」出到达画面，盖在出发画面上。
    // （不能一边画形状一边挖：那样每画一个形状都会把其它的地方清掉。）
    const reveal = (mask) => {
      mctx.setTransform(renderScale, 0, 0, renderScale, 0, 0); mctx.globalAlpha = 1; mctx.globalCompositeOperation = 'source-over';
      mctx.clearRect(0, 0, W, H); mctx.fillStyle = '#fff'; mask(mctx);
      tctx.setTransform(renderScale, 0, 0, renderScale, 0, 0); tctx.globalAlpha = 1; tctx.globalCompositeOperation = 'source-over';
      tctx.clearRect(0, 0, W, H); tctx.drawImage(B, 0, 0, W, H);
      tctx.globalCompositeOperation = 'destination-in'; tctx.drawImage(mbuf, 0, 0, W, H);
      tctx.globalCompositeOperation = 'source-over';
      full(A); g.drawImage(tbuf, 0, 0, W, H);
    };
    switch (tr.effect) {
      case 'dissolve': full(A); g.globalAlpha = e; full(B); g.globalAlpha = 1; break;
      case 'fadeblack': case 'fadewhite': {
        const first = p < .5;
        if (first) { full(A); g.globalAlpha = smooth(p, 0, .5); }
        g.fillStyle = col; g.fillRect(0, 0, W, H);
        if (!first) { g.globalAlpha = smooth(p, .5, 1); full(B); }
        g.globalAlpha = 1;
        break;
      }
      case 'wipe':
        reveal((m) => {
          if (d === 'left') m.fillRect(W * (1 - e), 0, W * e + 1, H);
          else if (d === 'right') m.fillRect(0, 0, W * e + 1, H);
          else if (d === 'up') m.fillRect(0, H * (1 - e), W, H * e + 1);
          else m.fillRect(0, 0, W, H * e + 1);
        });
        break;
      case 'push': case 'slide': {
        const [ox, oy] = d === 'left' ? [-W, 0] : d === 'right' ? [W, 0] : d === 'up' ? [0, -H] : [0, H];
        g.fillStyle = col; g.fillRect(0, 0, W, H);
        if (tr.effect === 'push') { g.drawImage(A, -ox * e, -oy * e, W, H); g.drawImage(B, ox * (e - 1), oy * (e - 1), W, H); }
        else { full(A); g.drawImage(B, ox * (1 - e), oy * (1 - e), W, H); }
        break;
      }
      case 'zoom': {
        g.save(); g.globalAlpha = 1 - e; g.translate(W / 2, H / 2); const s1 = 1 + e * .6; g.scale(s1, s1); g.drawImage(A, -W / 2, -H / 2, W, H); g.restore();
        g.save(); g.globalAlpha = e; g.translate(W / 2, H / 2); const s2 = .72 + .28 * e; g.scale(s2, s2); g.drawImage(B, -W / 2, -H / 2, W, H); g.restore();
        break;
      }
      case 'blinds': {                                   // 百叶窗：一条一条翻出来
        const vertical = d === 'left' || d === 'right';
        const n = 12, step = (vertical ? W : H) / n;
        reveal((m) => {
          for (let i = 0; i < n; i++) {
            const start = (i % 2) * .3 + (i / n) * .3;
            const local = smooth(e, start, start + .4);
            if (local <= 0) continue;
            if (vertical) m.fillRect(i * step, 0, step, H * local);
            else m.fillRect(0, i * step, W * local, step);
          }
        });
        break;
      }
      case 'checker': {                                  // 棋盘：黑白格交错地冒出来
        const cols = 16, rows = 9, cw = W / cols, ch = H / rows;
        reveal((m) => {
          for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
            const local = smooth(e, (x + y) % 2 * .5, (x + y) % 2 * .5 + .5);
            if (local <= 0) continue;
            m.fillRect(x * cw + cw * (1 - local) / 2, y * ch + ch * (1 - local) / 2, cw * local, ch * local);
          }
        });
        break;
      }
      case 'iris': {                                     // 圆形：从一个圆撑开
        reveal((m) => { m.beginPath(); m.arc(W / 2, H / 2, ease('inout', e) * Math.hypot(W, H) / 2 + 1, 0, 7); m.fill(); });
        break;
      }
      case 'clock': {                                    // 时钟：像指针扫过一圈
        reveal((m) => { m.beginPath(); m.moveTo(W / 2, H / 2); m.arc(W / 2, H / 2, Math.hypot(W, H), -Math.PI / 2, -Math.PI / 2 + e * Math.PI * 2); m.closePath(); m.fill(); });
        break;
      }
      case 'blocks': {                                   // 随机方块：一块块填满
        const cols = 16, rows = 9, cw = W / cols, ch = H / rows;
        reveal((m) => {
          for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
            const rank = seeded(x * 31 + y * 7, 93);
            const local = smooth(e, rank * .85, rank * .85 + .15);
            if (local <= 0) continue;
            m.fillRect(x * cw + cw * (1 - local) / 2, y * ch + ch * (1 - local) / 2, cw * local, ch * local);
          }
        });
        break;
      }
      case 'noise': {                                    // 溶解颗粒：带噪点地溶过去
        const cols = 64, rows = 36, cw = W / cols, ch = H / rows;
        reveal((m) => {
          for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
            if (e > seeded(x * 131 + y * 17, 94)) m.fillRect(x * cw - .5, y * ch - .5, cw + 1, ch + 1);
          }
        });
        break;
      }
      case 'bands': {                                    // 条纹：横条依次展开
        const n = 9, step = H / n;
        reveal((m) => {
          for (let i = 0; i < n; i++) {
            const start = (i % 2) * .25 + Math.abs(i - n / 2) / n * .35;
            const local = smooth(e, start, start + .4);
            if (local <= 0) continue;
            if (d === 'left') m.fillRect(W * (1 - local), i * step, W * local, step);
            else m.fillRect(0, i * step, W * local, step);
          }
        });
        break;
      }
      case 'rings': {                                    // 波纹：一圈圈荡开
        const maxR = Math.hypot(W, H) / 2, n = 14, step = maxR / n;
        reveal((m) => {
          m.beginPath(); m.arc(W / 2, H / 2, Math.max(1, e * step), 0, 7); m.fill();
          m.lineWidth = step * .62; m.strokeStyle = '#fff';
          for (let i = 1; i < n; i++) { if (e * maxR >= (i + 1) * step) { m.beginPath(); m.arc(W / 2, H / 2, (i + .5) * step, 0, 7); m.stroke(); } }
        });
        break;
      }
      case 'glitch': {                                   // 故障：撕裂错位着换过去
        full(A);
        if (p >= .5) { g.globalAlpha = smooth(p, .5, .62); full(B); g.globalAlpha = 1; }
        const k = 1 - Math.abs(p - .5) * 2;
        const src = p < .5 ? A : B, fr = Math.floor(t / 2), srx = src.width / W, sry = src.height / H;
        for (let i = 0; i < 16; i++) {
          const y = seeded(i + fr, 51) * H, h = 18 + seeded(i, 52) * 90, ox = (seeded(i + fr * 3, 53) - .5) * 280 * k;
          g.drawImage(src, 0, y * sry, W * srx, h * sry, ox, y, W, h);
        }
        break;
      }
      case 'flicker': {                                  // 闪烁：忽明忽暗地换稳
        const on = seeded(Math.floor(p * 26), 61) < .1 + e * .95;
        full(on ? B : A);
        g.fillStyle = `rgba(0,0,0,${(1 - e) * .25 * (seeded(Math.floor(p * 13), 62))})`; g.fillRect(0, 0, W, H);
        break;
      }
      case 'shake': {                                    // 抖动：画面抖一下换过去
        const amp = (1 - e) * 34, dx = Math.sin(p * 70) * amp, dy = Math.cos(p * 53) * amp * .7;
        g.drawImage(A, dx, dy, W, H); g.globalAlpha = smooth(p, .15, .85); g.drawImage(B, dx, dy, W, H); g.globalAlpha = 1;
        break;
      }
      case 'pixel': {                                    // 马赛克：先糊成方块再清楚
        if (p < .5) drawPixelated(g, A, 1 + smooth(p, 0, .5) * 70);
        else drawPixelated(g, B, 1 + (1 - smooth(p, .5, 1)) * 70);
        break;
      }
      case 'ripple': {                                   // 水波：隔着水面晃着换过去
        full(A); g.globalAlpha = e;
        const amp = 44 * Math.sin(p * Math.PI), bsx = B.width / W, bsy = B.height / H;
        for (let y = 0; y < H; y += 12) g.drawImage(B, 0, y * bsy, W * bsx, 12 * bsy, Math.sin(y * .02 + p * 18) * amp, y, W, 12);
        g.globalAlpha = 1;
        break;
      }
      case 'blur': {                                     // 模糊：先虚化再对焦
        g.save();
        g.filter = `blur(${((1 - e) * 18).toFixed(1)}px)`; full(A); g.filter = 'none';
        g.globalAlpha = e; g.filter = `blur(${((1 - e) * 14).toFixed(1)}px)`; full(B); g.filter = 'none';
        g.restore();
        break;
      }
      case 'ca': {                                       // 色差：红蓝错开着换过去
        tctx.setTransform(renderScale, 0, 0, renderScale, 0, 0); tctx.globalAlpha = 1; tctx.globalCompositeOperation = 'source-over';
        tctx.drawImage(A, 0, 0, W, H); tctx.globalAlpha = e; tctx.drawImage(B, 0, 0, W, H); tctx.globalAlpha = 1;
        drawChannels(g, tbuf, (1 - Math.abs(p - .5) * 2) * 46);
        break;
      }
      default: full(A); g.globalAlpha = e; full(B); g.globalAlpha = 1; break;
    }
  }

  // 单帧校样：只在同步绘制期间借用舞台管线，不派发事件、切工程、保存或启动音频。
  let proofing=false,suppressText=false,transparentMode=false;
  function proof(dest,doc,timeline,t,withoutText=false,opts={}){
    const S=MW.S,saved={doc:S.doc,tl:S.tl,time:S.time,playing:S.playing,view:S.view},savedCtx=ctx,oldSeg=lastSeg,savedLayers=activeLayers,oldScale=renderScale;
    try{
      proofing=true;suppressText=withoutText;transparentMode=!!opts.transparent;
      activeLayers=opts.layers&&typeof opts.layers==='object'?opts.layers:null;
      Object.assign(S,{doc,tl:timeline,time:t,playing:offline,view:{...S.view,grid:false,safe:false,subtitles:false}});
      ctx=dest.getContext('2d',{alpha:transparentMode});draw(t);
    }finally{ctx=savedCtx;renderScale=oldScale;lastSeg=oldSeg;proofing=false;suppressText=false;transparentMode=false;activeLayers=savedLayers;Object.assign(S,saved);}
  }
  // 右键预览要看到整句：算出这句气泡的文字全部露出来的最早帧。
  // 逐字 / 逐行按「每字帧数」累加，全部显示等效果帧；排版行数取真实的 bubblePlan，量不了时退回字数。
  let measureCtx = null;
  function bubbleFullFrame(b, seg) {
    const start = b.startFrame ?? seg.stmtStart ?? seg.start;
    const effect = b.effect || '';
    if (!(effect === 'all' || effect.startsWith('w2w') || effect === 'l2l')) return start;
    const step = Math.max(1, (b.effectFrames == null ? 5 : b.effectFrames) || 5);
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
    if (!frame || frame.rig || frame.replay.length || drag || MW.S.view.subtitles || MW.DialogDesign?.current()
        || MW.Rig?.get(seg.line) || seg.cues?.length || seg.amCross || seg.bbCross
        || seg.placementAm?.length || seg.placementBb?.length || seg.transition?.frames > 0
        || seg.amTransition?.frames > 0 || seg.bbTransition?.frames > 0) return t;
    const sc = seg.scene, cam = sc.camera || {}, lens = sc.lens || {};
    if (sc.title || sc.shake || sc.flash || sc.glitch || sc.dice || sc.props?.length || Object.keys(sc.hp || {}).length
        || Object.values(sc.weather || {}).some(Boolean) || cam.shake || cam.pulse || cam.handheld
        || lens.film || lens.scan || lens.speed || lens.godray) return t;
    const bg = sc.background?.key || '';
    if (sc.background && !/^(?:bg:)?(?:black|white|greenscreen|notetext|empty|transparent|none|na|street|hall)$/i.test(bg)
        && !/\.(?:jpe?g|bmp)$/i.test(bg)) return t;
    // PNG 也可能是 APNG。只有包内的静态头像、明确的静态格式可以整帧复用。
    const movable = key => key && !MW.isBuiltinMedia(key) && (MW.hasWildcard(key)
      || (!/\.(?:jpe?g|bmp)$/i.test(key) && !/^(?:liu|cui)(?:-[a-z]+)?$/.test(key)));
    for (const sp of sc.sprites || []) {
      if (sp.interactive || sp.slide || sp.spriteMeta || sp.curvePath || movable(sp.portrait)
          || sp.layers?.some(l => movable(l.portrait))) return t;
    }
    let until = seg.end;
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
    const reuse = preview && playback && MW.S.playing && !drag;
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
    const moving = preview && drag?.kind === 'move' && drag.moved ? drag.targets : [];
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
    if (abuf && (abuf.width !== rw || abuf.height !== rh)) {
      abuf.width = rw; abuf.height = rh; tbuf.width = rw; tbuf.height = rh; mbuf.width = rw; mbuf.height = rh;
    }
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
    if (fancy) {
      aux();
      actx.save();
      actx.setTransform(rScale, 0, 0, rScale, 0, 0);
      if (isTransparent || !layerAllowed('bg')) actx.clearRect(0, 0, W, H);
      else { actx.fillStyle = '#000000'; actx.fillRect(0, 0, W, H); }
      drawScene(actx, fromSeg.scene, fromSeg, t, pal, null, null, 1, { transparent: isTransparent });
      actx.restore();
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
    if (!fancy && caAmt > .01) {
      aux();
      actx.save(); actx.setTransform(rScale, 0, 0, rScale, 0, 0); actx.globalAlpha = 1; actx.globalCompositeOperation = 'source-over';
      actx.clearRect(0, 0, W, H); drawChannels(actx, buf, caAmt * 5); actx.restore();
      base = abuf;
    }
    ctx.save();
    ctx.filter = lensFilterString(scene);
    const beat=frame.beat;
    if (beat !== 1) { ctx.translate(W / 2, H / 2); ctx.scale(beat, beat); ctx.translate(-W / 2, -H / 2); }
    if (fancy) compositeTransition(ctx, abuf, buf, tr, transP, t);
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

    if(layerAllowed('fx')) drawLens(ctx, scene, t, seg);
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

  function drawSubtitle(g, seg, t, pal) {
    const text = MW.plain(seg.dialogue.text || '');
    if (!text) return;
    g.save();
    const size = 40;
    g.font = `400 ${size}px ${FONT_STACK}`;
    const maxW = W - 300;
    const lines = layoutText(g, labelSpans(seg.dialogue.text), size, maxW, 34);
    const lh = Math.round(size * 1.5);
    const bh = lines.length * lh + 28;
    const by = H - 86 - bh;
    const grad = g.createLinearGradient(0, by, 0, by + bh);
    grad.addColorStop(0, 'rgba(5,6,8,0)'); grad.addColorStop(.35, 'rgba(5,6,8,.62)'); grad.addColorStop(1, 'rgba(5,6,8,.72)');
    g.fillStyle = grad; g.fillRect(0, by, W, bh);
    g.textAlign = 'left';
    let before = 0;
    const revealed = Math.min(999, Math.floor((t - seg.start) / 2) + 2);
    lines.forEach((l, i) => {
      drawRichChars(g, l, W / 2 - l.width / 2, by + 34 + i * lh, revealed, before, { color: '#F4EEDF' });
      before += l.chars.length;
    });
    g.restore();
  }

  function drawGrid(g) {
    g.save(); g.strokeStyle = 'rgba(237,231,218,.1)'; g.lineWidth = 1;
    for (let i = 1; i < 3; i++) { g.beginPath(); g.moveTo(W / 3 * i, 0); g.lineTo(W / 3 * i, H); g.stroke(); g.beginPath(); g.moveTo(0, H / 3 * i); g.lineTo(W, H / 3 * i); g.stroke(); }
    g.strokeStyle = 'rgba(228,180,95,.16)'; g.strokeRect(40, 40, W - 80, H - 80);
    g.restore();
  }
  function drawSafe(g) {
    g.save(); g.strokeStyle = 'rgba(127,179,213,.28)'; g.setLineDash([8, 8]); g.lineWidth = 2;
    const mx = W * .05, my = H * .05;
    g.strokeRect(mx, my, W - mx * 2, H - my * 2);
    g.strokeStyle = 'rgba(127,179,213,.16)';
    g.strokeRect(W * .1, H * .1, W * .8, H * .8);
    g.setLineDash([]); g.restore();
  }

  let sampleStart=0,updates=0,measured=0;
  const setLabel = (el, s) => { if (el && el.textContent !== String(s)) el.textContent = s; };
  function updateBadges(seg, t, repainted = true) {
    if(proofing)return;
    const fallback = (MW.S.source && MW.S.source.episode) || (MW.S.doc && MW.S.doc.meta.name) || '—';
    setLabel(MW.$('#badgeTime'), fmtTime(t, MW.S.tl ? MW.S.tl.fps : 30));
    const prefs=MW.Preferences.current, fps=MW.$('#badgeFps'), bar=MW.$('#replayProgress');
    if(fps){
      const now=performance.now();
      if(!MW.S.playing){sampleStart=updates=measured=0;}
      else if(!sampleStart)sampleStart=now;
      else {
        if (repainted) updates++;
        if (now - sampleStart >= 600) { measured = Math.round(updates*1000/(now-sampleStart)); sampleStart = now; updates = 0; }
      }
      if (fps.parentElement.hidden !== !prefs.showFps) fps.parentElement.hidden = !prefs.showFps;
      setLabel(fps, measured || MW.S.tl?.fps || 30);
      const title = measured ? '舞台实际刷新次数 / 秒' : '工程帧率';
      if (fps.parentElement.title !== title) fps.parentElement.title = title;
    }
    if(bar){
      if (bar.hidden !== (prefs.progress === 'hide')) bar.hidden = prefs.progress === 'hide';
      if (bar.dataset.style !== prefs.progress) bar.dataset.style = prefs.progress;
      bar.style.transform=`scaleX(${clamp(t/Math.max(1,(MW.S.tl?.totalFrames||1)-1),0,1)})`;}

    setLabel(MW.$('#crumbChapter'), (seg && seg.chapter) || fallback);
    setLabel(MW.$('#crumbLabel'), crumbLabel(seg));
    // 黑场提示：只切舞台容器的 class，绝不画进 canvas（会被录进导出）
    const area = MW.$('#stageArea');
    if (area) {
      const sc = seg && seg.scene;
      const empty = !seg || !sc || !(sc.background || sc.sprites?.length || sc.dice || Object.keys(sc.hp||{}).length ||
        sc.bubbles?.length || sc.props?.length || sc.title || seg.dialogue || seg.cues?.length);
      area.classList.toggle('no-scene', !!empty);
    }
  }

  /** 面包屑：台词 → 背景 → 立绘 → 行号；绝不把 <set:设备> 这类技术字段显示给用户 */
  function crumbLabel(seg) {
    if (!seg) return '舞台就绪';
    const raw = String(seg.label || '');
    const technical = /tx_|method|设备/.test(raw) || !/[\u4e00-\u9fa5]/.test(raw);
    const sc = seg.scene || {};
    if (!technical && seg.dialogue && seg.dialogue.text) return raw.replace('｜', ' · ');
    if (sc.background && sc.background.name) return '背景 · ' + sc.background.name;
    const sp = (sc.sprites || [])[0];
    if (sp && sp.name) return '立绘 · ' + sp.name;
    if (seg.line) return `第 ${seg.line} 行`;
    return '舞台就绪';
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

  // 媒体参数写回：支持一次提交多个对象（多点选择/对齐/缩放），只改用户主动操作的对象。
  function editMediaEntry(media, name, patch) {
    if (!media || !name) return null;
    const lineRe = new RegExp('(^[ \\t]*' + escapeRe(name) + '[ \\t]*=[^\\n]*)$', 'm');
    const m = lineRe.exec(media);
    if (!m) return null;
    let line = m[0], changed = false;
    if (patch.x != null || patch.y != null) {
      const pm = /\bpos\s*=\s*\(([^)]*)\)/.exec(line);
      if (!pm) return null;
      const old = pm[1].split(',').map((s) => Number(s.trim()));
      const nx = patch.x != null ? Number(patch.x) : (Number.isFinite(old[0]) ? old[0] : 0);
      const ny = patch.y != null ? Number(patch.y) : (Number.isFinite(old[1]) ? old[1] : 0);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
      line = line.replace(pm[0], `pos=(${Math.round(nx)},${Math.round(ny)})`);
      changed = true;
    }
    if (patch.scale != null) {
      const val = Math.round(Number(patch.scale) * 1000) / 1000;
      if (!Number.isFinite(val) || val <= 0) return null;
      const sc = /\bscale\s*=\s*(-?[0-9]*\.?[0-9]+)/.exec(line);
      if (sc) line = line.replace(sc[0], `scale=${val}`);
      else {
        const close = line.lastIndexOf(')');
        if (close < 0) return null;
        line = line.slice(0, close) + `,scale=${val}` + line.slice(close);
      }
      changed = true;
    }
    if (!changed) return null;
    return media.slice(0, m.index) + line + media.slice(m.index + m[0].length);
  }

  async function applyEdits(edits, label) {
    const doc = MW.S.doc;
    if (!doc || !Array.isArray(edits) || !edits.length) return false;
    const seen = new Map();
    let skipped = 0;
    for (const e of edits) {
      if (!e || !e.media) { skipped++; continue; }
      if (seen.has(e.media)) {
        const p = seen.get(e.media);
        if (Math.abs((p.x ?? 0) - (e.x ?? 0)) > .01 || Math.abs((p.y ?? 0) - (e.y ?? 0)) > .01 || Math.abs((p.scale ?? 1) - (e.scale ?? 1)) > .001) skipped++;
        continue;
      }
      seen.set(e.media, e);
    }
    let media = doc.media, ok = 0;
    for (const e of seen.values()) {
      const next = editMediaEntry(media, e.media, e);
      if (next == null) { skipped++; continue; }
      media = next; ok++;
    }
    if (!ok) { MW.toast('这些对象没有可写回的媒体位置（共用媒体或缺少 pos 参数）', 'warn'); return false; }
    MW.mark(label || '调整画布对象');
    doc.media = media;
    MW.S.ui.dirty = true;
    await MW.compileNow();
    if (doc !== MW.S.doc || MW.S.ui.compileError) return false;
    if (skipped) MW.toast(`有 ${skipped} 个对象无法写回（媒体共用或缺少 pos/scale 参数）`, 'warn');
    return true;
  }

  function bindStage() {
    const pro = () => MW.StagePro;
    const snapEnabled = (e) => MW.S.view.snap !== false && !e.altKey;
    shell.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      const p = stagePoint(e);
      const hit = hitTest(p.x, p.y);
      if (!hit) return;
      MW.pause();
      MW.selectLine(hit.seg.line, { seek: false });
      const P = pro();
      if (hit.kind === 'sprite' || hit.kind === 'bubble') {
        e.preventDefault();
        const frame = frameAt(hit.seg, MW.S.time);
        if (P) P.render(frame, hit.seg);
        const target = hit.kind === 'sprite' ? hit.sprite : hit.bubble;
        const key = P ? P.keyOf(hit.kind, target, frame, hit.seg) : null;
        const additive = e.shiftKey || e.ctrlKey || e.metaKey;
        if (P && key) {
          if (additive) {
            P.toggleSelect(key);
            if (!P.isSelected(key)) { shell.style.cursor = 'default'; return; }
          } else if (!P.isSelected(key)) P.select([key]);
        }
        const objs = P ? P.resolveTargets(frame, P.keys()) : [];
        const hitObj = objs.find((o) => o.key === key);
        const hitLocked = hitObj ? hitObj.locked : false;
        const fixedStage = hit.kind === 'sprite' && hit.sprite.primary && MW.PosState?.get(hit.seg.line)?.line;
        const movable = objs.filter((o) => !o.locked);
        if (fixedStage || hitLocked || !movable.length) {
          drag = { kind: 'blocked', seg: hit.seg, id: e.pointerId, startX: p.x, startY: p.y, moved: false, locked: hitLocked, fixedPos: !!fixedStage, key };
          try { shell.setPointerCapture(e.pointerId); } catch (_) {}
          shell.style.cursor = fixedStage ? 'default' : 'not-allowed';
          return;
        }
        const world = frame.world;
        const inv = world ? world.inverse() : null;
        const targets = movable.map((o) => {
          if (o.kind === 'sprite') {
            return {
              kind: 'sprite', key: o.key, source: o.source, media: spriteMediaName(o.source),
              originX: o.source.x, originY: o.source.y,
              invA: inv ? inv.a : 1, invB: inv ? inv.b : 0, invC: inv ? inv.c : 0, invD: inv ? inv.d : 1,
              wa: world ? world.a : 1, wb: world ? world.b : 0, wc: world ? world.c : 0, wd: world ? world.d : 1,
              screenBox: { x: o.box.x, y: o.box.y, w: o.box.w, h: o.box.h },
            };
          }
          return {
            kind: 'bubble', key: o.key, source: o.source, media: o.source && o.source.media || '',
            originX: o.source.x, originY: o.source.y,
            screenBox: { x: o.box.x, y: o.box.y, w: o.box.w, h: o.box.h },
          };
        });
        drag = { kind: 'move', seg: hit.seg, id: e.pointerId, startX: p.x, startY: p.y, moved: false, frame, targets, keys: targets.map((t) => t.key), guides: null };
        P?.setDragging?.(true);
        try { shell.setPointerCapture(e.pointerId); } catch (_) {}
        shell.style.cursor = 'grabbing';
        return;
      }
      // 空白处按下：拖动为框选，单击（不移动）清空选择
      e.preventDefault();
      drag = { kind: 'marquee', seg: hit.seg, id: e.pointerId, startX: p.x, startY: p.y, curX: p.x, curY: p.y, moved: false, additive: e.shiftKey || e.ctrlKey || e.metaKey };
      P?.setDragging?.(true);
      try { shell.setPointerCapture(e.pointerId); } catch (_) {}
    });
    shell.addEventListener('pointermove', (e) => {
      if (!drag) {
        const p = stagePoint(e);
        const hit = hitTest(p.x, p.y);
        if (!hit || hit.kind === 'stage') { shell.style.cursor = 'default'; return; }
        const P = pro();
        const locked = P ? P.isLocked(hit.kind, hit.kind === 'sprite' ? hit.sprite : hit.bubble) : false;
        shell.style.cursor = locked ? 'not-allowed' : 'grab';
        return;
      }
      if (drag.id != null && e.pointerId !== drag.id) return;
      const p = stagePoint(e);
      const tdx = p.x - drag.startX, tdy = p.y - drag.startY;
      if (drag.kind === 'blocked') {
        if (Math.abs(tdx) + Math.abs(tdy) > 3) drag.moved = true;
        return;
      }
      if (drag.kind === 'marquee') {
        drag.curX = p.x; drag.curY = p.y;
        if (Math.abs(tdx) + Math.abs(tdy) > 3) drag.moved = true;
        if (drag.moved) {
          const rx = Math.max(0, Math.min(drag.startX, p.x)), ry = Math.max(0, Math.min(drag.startY, p.y));
          const rect = { x: rx, y: ry, w: Math.min(W - rx, Math.abs(p.x - drag.startX)), h: Math.min(H - ry, Math.abs(p.y - drag.startY)) };
          drag.rect = rect;
          pro()?.setDragTip?.({ x: p.x, y: p.y, text: `框选 ${Math.round(rect.w)} × ${Math.round(rect.h)}` }, true);
          pro()?.setMarquee(rect);
        }
        return;
      }
      if (drag.kind !== 'move') return;
      if (Math.abs(tdx) + Math.abs(tdy) > 3) drag.moved = true;
      if (!drag.moved) return;
      const P = pro();
      const raw = drag.targets.map((t) => {
        if (t.kind === 'sprite') return { t, dx: t.invA * tdx + t.invC * tdy, dy: t.invB * tdx + t.invD * tdy };
        return { t, dx: tdx, dy: tdy };
      });
      let adj = { dx: 0, dy: 0, guides: { x: [], y: [] } };
      if (P && snapEnabled(e)) {
        const boxes = raw.map(({ t, dx, dy }) => {
          if (t.kind === 'sprite') {
            const sx = t.wa * dx + t.wc * dy, sy = t.wb * dx + t.wd * dy;
            return { x: t.screenBox.x + sx, y: t.screenBox.y + sy, w: t.screenBox.w, h: t.screenBox.h };
          }
          return { x: t.screenBox.x + dx, y: t.screenBox.y + dy, w: t.screenBox.w, h: t.screenBox.h };
        });
        const rect = shell.getBoundingClientRect();
        const threshold = Math.max(6, Math.min(42, 9 * W / Math.max(1, rect.width)));
        adj = P.snapAdjust({ boxes, threshold, exclude: drag.keys });
      }
      const guide = (adj.dx || adj.dy) ? adj.guides : null;
      for (const { t, dx, dy } of raw) {
        let lx = dx, ly = dy;
        if (adj.dx || adj.dy) {
          if (t.kind === 'sprite') { lx += t.invA * adj.dx + t.invC * adj.dy; ly += t.invB * adj.dx + t.invD * adj.dy; }
          else { lx += adj.dx; ly += adj.dy; }
        }
        t.finalX = t.originX + lx; t.finalY = t.originY + ly;
      }
      drag.guides = guide;
      // 拖动中只重绘一次覆盖层：先静默写入参考线与实时坐标，再连同舞台一起绘制。
      const lead = drag.targets[0];
      const tip = lead ? {
        x: p.x, y: p.y,
        text: (drag.targets.length > 1 ? `移动 ${drag.targets.length} 个 · ` : '') +
          `X ${Math.round(lead.finalX)} · Y ${Math.round(lead.finalY)}` + (guide ? ' · 已吸附' : ''),
      } : null;
      P?.setGuides?.(guide, true);
      P?.setDragTip?.(tip, true);
      invalidate(); // 与主循环合并，鼠标高频上报时每次刷新只画最后一个落点。
    });
    shell.addEventListener('pointerup', async (e) => {
      if (!drag) return;
      if (drag.id != null && e.pointerId !== drag.id) return;
      const d = drag;
      if (d.kind === 'move' && d.moved && dirty && draw(MW.S.time)) dirty = false;
      drag = null;
      shell.style.cursor = 'default';
      try { shell.releasePointerCapture(e.pointerId); } catch (_) {}
      const P = pro();
      if (d.kind === 'blocked') {
        P?.clearDragVisuals();
        const now = Date.now();
        if (d.moved || now - lastBlockedTipAt > 1600) {
          lastBlockedTipAt = now;
          if (d.fixedPos) MW.toast('这句用了固定站位，请先在站位格再点一次取消，再拖动立绘', 'warn', 2200);
          else MW.toast(d.locked ? '该图层已锁定，先在坐标卡片里点锁或按 L 解锁后再拖动' : '没有可移动的图层', 'warn', 2200);
        }
        return;
      }
      if (d.kind === 'marquee') {
        P?.clearDragVisuals();
        if (!d.moved) { if (!d.additive) P?.clearSelection(); return; }
        const keys = P ? P.objectsInRect(d.rect) : [];
        if (P) P.select(keys, { add: d.additive });
        if (P && !keys.length && !d.additive) P.clearSelection();
        return;
      }
      if (d.kind !== 'move') return;
      P?.clearDragVisuals();
      if (!d.moved) return;
      // 可见帧停在拖动终点。写回完成前不要重画原位置。
      if (d.seg !== MW.segAt(MW.S.time)) { invalidate(); return; }
      const edits = d.targets.map((t) => ({ kind: t.kind, media: t.media, x: t.finalX, y: t.finalY }));
      const label = edits.length > 1 ? `移动 ${edits.length} 个对象` : (edits[0].kind === 'sprite' ? '移动立绘' : '移动气泡');
      const ok = await applyEdits(edits, label);
      if (!ok) invalidate();
      if (ok) {
        if (edits.length > 1) MW.toast(`已移动 ${edits.length} 个对象`);
        else if (edits[0].kind === 'sprite') MW.toast(`已移到 (${Math.round(edits[0].x)}, ${Math.round(edits[0].y)})`);
        else MW.toast('气泡位置已更新');
      }
    });
    shell.addEventListener('pointercancel', () => {
      if (panDrag) { panDrag = null; shell.style.cursor = 'default'; return; }
      if (!drag) return;
      drag = null; shell.style.cursor = 'default';
      pro()?.clearDragVisuals(); dirty = true;
    });
    // 中键拖动平移已放大的舞台画布
    shell.addEventListener('pointerdown', (e) => {
      if (e.button !== 1 || (MW.S.view?.zoom || 1) <= 1.001) return;
      e.preventDefault(); e.stopPropagation();
      panDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origX: viewPan.x, origY: viewPan.y };
      try { shell.setPointerCapture(e.pointerId); } catch (_) {}
      shell.style.cursor = 'grabbing';
    }, true);
    shell.addEventListener('pointermove', (e) => {
      if (!panDrag || e.pointerId !== panDrag.id) return;
      e.preventDefault(); e.stopPropagation();
      viewPan.x = panDrag.origX + (e.clientX - panDrag.startX);
      viewPan.y = panDrag.origY + (e.clientY - panDrag.startY);
      applyShellTransform();
    }, true);
    shell.addEventListener('pointerup', (e) => {
      if (!panDrag || e.pointerId !== panDrag.id) return;
      panDrag = null;
      shell.style.cursor = 'default';
      try { shell.releasePointerCapture(e.pointerId); } catch (_) {}
    }, true);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drag) {
        e.preventDefault(); e.stopPropagation();
        drag = null; shell.style.cursor = 'default';
        pro()?.clearDragVisuals(); invalidate();
      }
    }, true);
    shell.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const prevZ = MW.S.view.zoom || 1;
      const nextZ = clamp(prevZ * (e.deltaY > 0 ? 0.92 : 1.08), 0.5, 2.2);
      if (nextZ > 1.001 && frameEl) {
        const fr = frameEl.getBoundingClientRect();
        const cx = e.clientX - (fr.left + fr.width / 2);
        const cy = e.clientY - (fr.top + fr.height / 2);
        const ratio = nextZ / prevZ;
        viewPan.x = cx - (cx - viewPan.x) * ratio;
        viewPan.y = cy - (cy - viewPan.y) * ratio;
      } else {
        viewPan.x = 0; viewPan.y = 0;
      }
      setZoom(nextZ);
    }, { passive: false });
  }

  function spriteMediaName(sprite) {
    const name = sprite.name;
    return MW.charInfo(name, sprite.expression)?.animation ||
      (MW.S.summary?.mediaByType?.Animation?.includes(name) ? name : '');
  }

  async function moveSprite(sprite, x, y) {
    const mediaName = spriteMediaName(sprite);
    if (!mediaName || mediaName === 'NA') { MW.toast('这个角色没有立绘媒体，无法拖位', 'warn'); return false; }
    const ok = await applyEdits([{ kind: 'sprite', media: mediaName, x, y }], '移动立绘');
    if (ok) MW.toast(`「${sprite.name}」已移到 (${Math.round(x)}, ${Math.round(y)})`);
    return ok;
  }
  async function moveBubble(media, x, y) {
    if (!media) return false;
    const ok = await applyEdits([{ kind: 'bubble', media, x, y }], '移动气泡');
    if (ok) MW.toast('气泡位置已更新');
    return ok;
  }
  const escapeRe = MW.escapeRe;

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
    /* ---- 对白语音朗读（TTS）：浏览器 SpeechSynthesis，按角色表 Voice/语速/语调 ---- */
    let currentUtter = null;
    function cancelSpeak() {
      try { if(currentUtter&&window.speechSynthesis){window.speechSynthesis.cancel();if(window.speechSynthesis.paused)window.speechSynthesis.resume();} } catch {}
      currentUtter = null;
    }
    // 剧集限制只管自动 TTS；不修改用户偏好，也不切断配乐、音效、录音和主动试听。
    // 只认剧本开头的独立注释，避免粘贴对白或追加另一集时误关整集。
    let speechSource, skipAutoSpeech = false;
    function scriptSkipsSpeech() {
      const text = MW.S.doc?.rgl || '';
      if (speechSource !== text) {
        speechSource = text;
        skipAutoSpeech = false;
        for (const match of text.matchAll(/[^\r\n]+/g)) {
          const row = match[0].trim();
          if (!row) continue;
          if (!row.startsWith('#')) break;
          if (/^#\s*\[本集不自动朗读\](?:\s|$)/.test(row)) {
            skipAutoSpeech = true;
            break;
          }
        }
      }
      return skipAutoSpeech;
    }
    function pickVoice(lang) {
      const all = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [];
      if (!all.length) return null;
      const wantZh = /zh/i.test(lang || 'zh-CN');
      const zh = all.filter((v) => /zh|cmn/i.test(v.lang));
      const pool = wantZh && zh.length ? zh : all;
      return pool.find((v) => v.lang && v.lang.toLowerCase().startsWith((lang || 'zh').slice(0, 2).toLowerCase())) || pool[0];
    }
    /// text: 纯文本；speaker: 说话人名；rateHint: 角色 SpeechRate；pitchHint: 角色 PitchRate；voiceName: 角色 Voice
    function speak(text, speaker, rateHint, pitchHint, voiceName, manual=false) {
      if ((!manual && (!MW.S.tts || scriptSkipsSpeech())) || !MW.S.sound || !text) return false;
      if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return;
      cancelSpeak();
      // 角色绑定了真实配音素材时不重复朗读（交给音频素材系统）
      if (!manual && voiceName && voiceName !== 'NA' && assetURLFor(voiceName)) return;
      text=Array.from(String(text)).filter(c=>!MW.Preferences.current.maskedSymbols.includes(c)).join('');
      if(!text.trim())return false;
      const u = new SpeechSynthesisUtterance(String(text).replace(/\s+/g, ' ').trim());
      const r = Number(rateHint);
      const voiceSpeed=MW.echoCast()?1+(r||0)/500:(r>0?r/220:1);
      u.rate=clamp(voiceSpeed*(manual?1:playingRate()),.5,2.8);
      const p = Number(pitchHint);
      u.pitch = p !== 0 && Number.isFinite(p) ? clamp(1 + p / 100, 0.5, 2) : 1;
      u.volume = clamp(MW.S.volume, 0, 1);
      u.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-US';
      const selected=String(voiceName||'').replace(/^System::/i,'');
      const v = window.speechSynthesis.getVoices?.().find(x=>x.name===selected||x.voiceURI===selected)||pickVoice(u.lang);
      if (v) u.voice = v;
      u.onend=u.onerror=()=>{if(currentUtter===u)currentUtter=null;};
      currentUtter = u;
      try { window.speechSynthesis.speak(u); return true; } catch (e) {return false;}
    }
    function speakDialogue(d,manual=false){
      const sp=d?.speakers?.[0], {text}=MW.dialogueText(d);
      const plain=MW.plain(text).replace(/#(?=【)/g,'，').trim();
      if(!plain)return false;
      const [head,...rows]=String(MW.S.doc?.chars||'').split(/\r?\n/).map(x=>x.split('\t'));
      const col=k=>head.indexOf(k), sub=sp?.subtype||'default';
      const cast=rows.filter(r=>r[col('Name')]===sp?.name);
      const row=cast.find(r=>r[col('Subtype')]===sub)||cast.find(r=>r[col('Subtype')]==='default')||[];
      return speak(plain,sp?.name,row[col('SpeechRate')],row[col('PitchRate')],row[col('Voice')],manual);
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
    const magic=MW.SoundMagic, decoded=new Map();
    const tracks=seg=>magic.arrange(seg,originalTracks(seg));
    const jobs=new Set();
    let audition=null,decoder;
    function trackURL(c){
      if(!c.magic?.beat)return assetURLFor(c.name);
      if(magic.generated(c.magic))return '';
      // 节奏指令只引用工程内登记的音效。未绑定的名称不能当作文件路径。
      const s=MW.S.summary,map=s?.mediaAssets||{};
      return s?.mediaByType?.Audio?.includes(c.name)&&Object.hasOwn(map,c.name)&&map[c.name]?MW.assetURL(cleanName(map[c.name])):'';
    }
    async function readVoice(c){
      if(magic.generated(c.magic))return null;
      const url=trackURL(c);
      if(!url)throw Error('请先绑定声音素材 · '+c.name);
      if(decoded.has(url))return decoded.get(url);
      const request=(async()=>{
        const res=await fetch(url);if(!res.ok)throw Error('无法读取声音 · '+c.name);
        if(Number(res.headers.get('Content-Length'))>256*1024*1024){await res.body.cancel();throw Error('单条声音超过 256 MB，请先拆分');}
        decoder??=new OfflineAudioContext(2,1,magic.rate);
        return decoder.decodeAudioData(await res.arrayBuffer());
      })();
      decoded.set(url,request);
      try{
        const buf=await request;
        if(decoded.get(url)===request){
          decoded.set(url,buf);let size=0;
          for(const [key,b] of [...decoded].reverse()){
            if(!b.length)continue;
            size+=b.length*b.numberOfChannels*4;if(size>64*1024*1024)decoded.delete(key);
          }
        }
        return buf;
      }catch(e){if(decoded.get(url)===request)decoded.delete(url);throw e;}
    }
    function stopJob(job){
      if(!job)return;
      for(const t of job.timers||[])clearTimeout(t);jobs.delete(job);
      for(const node of job.nodes){node.onended=null;node.stop();node.disconnect();}
      job.nodes.clear();
    }
    function stopMagic(){for(const job of jobs)if(job!==audition)stopJob(job);}
    function stopAudition(){stopJob(audition);audition=null;}
    // 短窗口提前排程，正在等待解码的旧请求不允许穿过暂停、跳播或换工程。
    function queueAudio(job,c,buf,age,seconds,speed){
      const rate=magic.rate,end=Math.round(seconds*rate),at=ac.currentTime;
      const first=Math.max(0,Math.round(age*rate));let cursor=first;
      function pump(){
        if(!jobs.has(job))return;
        const now=ac.currentTime;
        while(cursor<end && at+(cursor-first)/rate/speed<now+.27){
          const count=Math.min(end-cursor,rate/2);
          const node=ac.createBufferSource();
          node.buffer=magic.render(ac,c.magic||{},buf,cursor,count);
          node.playbackRate.value=speed;
          const mediaGain=MW.mediaVolumeGain?MW.mediaVolumeGain(c.name):1;
          if(Math.abs(mediaGain-1)>1e-4){const g=ac.createGain();g.gain.value=mediaGain;node.connect(g).connect(master);job.nodes.add(g);}
          else node.connect(master);
          job.nodes.add(node);
          node.onended=()=>{job.nodes.delete(node);if(!job.nodes.size&&cursor>=end)jobs.delete(job);};
          node.start(at+(cursor-first)/rate/speed);cursor+=count;
        }
        if(cursor<end){
          const timer=setTimeout(()=>{job.timers.delete(timer);pump();},70);
          (job.timers??=new Set()).add(timer);
        }
        else if(!job.nodes.size)jobs.delete(job);
      }
      pump();
    }
    async function startMagic(c,start,end,fps){
      if(!ensure())return;
      const job={nodes:new Set()};jobs.add(job);
      try{
        const buf=await readVoice(c);
        if(!jobs.has(job))return;
        const age=(MW.S.time-start)/fps;
        if(!MW.S.playing||!MW.S.sound||age<0||MW.S.time>=end)return stopJob(job);
        queueAudio(job,c,buf,age,(end-start)/fps,playingRate());
      }catch(e){if(jobs.has(job)){stopJob(job);MW.toast(e.message,'warn');}}
    }
    async function auditionVoice(c,seconds){
      cancelSpeak();stopAudition();unlock();
      if(!ac||!MW.S.volume)throw Error('请先调高预览音量');
      const job=audition={nodes:new Set()};jobs.add(job);
      try{
        const clips=Array.isArray(c)?c:[c],buffers=await Promise.all(clips.map(readVoice));
        if(audition!==job)return;
        for(const [i,clip] of clips.entries())queueAudio(job,clip,buffers[i],0,Math.min(seconds,12),1);
      }catch(e){if(audition===job){stopAudition();throw e;}}
    }
    MW.on('project',()=>{decoded.clear();stopAudition();});
    MW.on('asset-loaded',url=>decoded.delete(url));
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
        if(currentUtter)try{window.speechSynthesis.pause();}catch{cancelSpeak();}
        if(!S.sound)restart();
        return;
      }
      // 从静止画面点播放也要播当前句，正常暂停则接回同一条录音，不要从头重复。
      const seg=MW.segAt(S.time);
      if(current&&Math.abs(lastFrame-S.time)>.1)restart();
      if(current){
        if(currentUtter)try{window.speechSynthesis.resume();}catch{cancelSpeak();}
        for(const a of voices)if(a.paused&&!a.ended)a.play().catch(()=>{});
      }
      onSegment(seg);
    }
    function restart(){
      current=null;lastFrame=-1;stopVoices();stopBgm();stopCueAudios();
    }
    MW.on('project', () => { restart(); releaseBgm(); });
    MW.on('doc', () => { if (currentUtter && scriptSkipsSpeech()) cancelSpeak(); });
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
  // All material samples use the same Canvas text painter as the actual stage.
  function textSample(obj,text){
    const a=obj.args||{},appearance=MW.Rules.call('textStyle',{type:obj.type,args:a});
    const fs=clamp(Number(a.fontsize??a.font_size)||40,1,500),family=customFontFamily(a.fontfile||a.font_file);
    const canvas=document.createElement('canvas'),g=canvas.getContext('2d');
    const glyphs=Object.fromEntries((a.sub_key||[]).map((key,i)=>[key,(a.sub_icon||[])[i]||'']));
    const spans=MW.parseRich(text,obj.type==='RichText'?glyphs:undefined),limit=Math.max(1,Number(a.line_limit)||20);
    const lines=layoutText(g,spans,fs,Math.min(8192,fs*limit),limit,Number(a.scale)||1,family);
    const strokes=Array.isArray(appearance.strokes)&&appearance.strokes.length?appearance.strokes:[{width:appearance.strokeWidth||0,dx:appearance.dx||0,dy:appearance.dy||0}];
    const maxStroke=Math.max(0,...strokes.map(st=>Math.max(0,+st.width||0)*2));
    const shadeP=appearance.shadow?Math.max(Math.abs(appearance.shadow.dx||0),Math.abs(appearance.shadow.dy||0))+ (appearance.shadow.blur||0):0;
    const glowP=appearance.glow?Math.max(0,appearance.glow.size||0):0;
    const pad=Math.ceil(maxStroke+shadeP+glowP+fs*.3+4),heights=lines.map(l=>Math.max(fs,...l.chars.map(c=>c.size))*1.5);
    canvas.width=Math.min(8192,Math.max(1,Math.ceil(Math.max(1,...lines.map(l=>l.width))+pad*2)));
    canvas.height=Math.min(8192,Math.max(1,Math.ceil(heights.reduce((a,b)=>a+b,0)+pad*2)));
    let y=pad,before=0;for(let i=0;i<lines.length;i++){drawRichChars(g,lines[i],pad,y+heights[i]*.6,null,before,{family,color:appearance.color,textStyle:appearance});y+=heights[i];before+=lines[i].chars.length;}
    return {url:canvas.toDataURL(),width:canvas.width,height:canvas.height,pad};
  }
  // 素材页保留可读文本和定位手柄，但实际字形与舞台走同一排版器和画笔。
  function paintBubbleSample(canvas,b){
    const g=canvas.getContext('2d');
    const {rows,family}=bubblePlan(g,b);
    const ts=b.textStyle||{};
    const tsStrokes=Array.isArray(ts.strokes)&&ts.strokes.length?ts.strokes:[{width:ts.strokeWidth||0}];
    const pad=Math.ceil(b.fontSize+Math.max(0,...tsStrokes.map(st=>Math.max(0,+st.width||0)*2))+(ts.glow?.size||0)+(ts.shadow?Math.abs(ts.shadow.dx||0)+Math.abs(ts.shadow.dy||0)+(ts.shadow.blur||0):0));
    const x=Math.floor(Math.min(0,...rows.map(r=>r.x)))-pad;
    const y=Math.floor(Math.min(0,...rows.map(r=>r.y)))-pad;
    const w=Math.ceil(Math.max(1,...rows.map(r=>r.x+r.line.width)))+pad-x;
    const h=Math.ceil(Math.max(1,...rows.map(r=>r.y+r.h)))+pad-y;
    if(!Number.isFinite(w*h)||w>8192||h>8192||w*h>8388608)return false;
    canvas.width=w;canvas.height=h;
    canvas.style.cssText=`position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;pointer-events:none`;
    g.translate(-x,-y);
    if(b.mainHpStyle&&drawHpLabel(g,b.mainHpStyle,b.text,0,0,b.align||'left'))return true;
    for(const row of rows)drawRichChars(g,row.line,row.x,row.baseline,null,0,{family,color:b.textColor,textStyle:b.textStyle});
    return true;
  }
  // PR 工程文字轨 PNG：把气泡的文字层（头像/名字/主文本）按 XML `<file>` 尺寸画到透明底，
  // 与 drawBubble 共用 bubblePlan / drawRichChars 排版和画笔；坐标以气泡左上角 (0,0) 为原点。
  function renderBubbleTextPng(b,width,height){
    if(!b)return '';
    const bw=Math.max(1,Number(b.w)||Number(width)||1),bh=Math.max(1,Number(b.h)||Number(height)||1);
    const w=Math.max(1,Math.round(Number(width)||bw)),h=Math.max(1,Math.round(Number(height)||bh));
    if(w>8192||h>8192||w*h>33554432)return '';
    const canvas=makeCanvas(w,h),g=canvas.getContext('2d');
    g.scale(w/bw,h/bh);
    const o={...b,x:0,y:0};
    g.textBaseline='alphabetic';
    const headerSlots=Array.isArray(o.headers)&&o.headers.length?o.headers:null;
    const imageMode=!!(o.image&&!MW.isBuiltinMedia?.(o.image));
    if(headerSlots&&(imageMode||o.isDynamic||o.shape==='none'||headerSlots.length>1||headerSlots[0]?.hpStyle)){
      for(const hd of headerSlots){
        if(!hd.text&&!hd.hpStyle)continue;
        g.save();g.translate(hd.x||0,hd.y||0);
        if(hd.rotate)g.rotate((hd.rotate*Math.PI)/180);
        if(hd.hpStyle&&drawHpLabel(g,hd.hpStyle,hd.text,0,0,hd.align||'left')){g.restore();continue;}
        const plan=bubblePlan(g,headerBubble(hd,o));
        g.textAlign='left';let before=0;
        for(const {line,x,baseline} of plan.rows){
          drawRichChars(g,line,x,baseline,null,before,{family:plan.family,color:hd.color||o.headerColor||'#b08968',textStyle:hd.textStyle});
          before+=line.chars.length;
        }
        g.restore();
      }
    }else if(imageMode&&headerSlots&&o.header){
      const hf=o.headerFontSize||46,family=customFontFamily(o.font);
      g.save();g.font=`400 ${hf}px ${family}`;g.fillStyle=o.headerColor||'#b08968';g.textAlign='left';
      const hx=o.headerX??0;
      g.fillText(o.header,hx,(o.headerY??0)+baselineOffset(g,family,hf,hf*1.5),Math.max(1,bw-hx-12));
      g.restore();
    }else if(o.namePlate&&o.header){
      g.save();g.font='600 24px "Songti SC",serif';
      const nw=Math.min(bw-24,Math.max(1,g.measureText(o.header).width+34));
      const nx=o.tail==='right'?bw-nw-6:18,ny=0;
      g.fillStyle='rgba(18,20,24,.94)';g.beginPath();g.roundRect(nx,ny,nw,36,6);g.fill();
      g.fillStyle='#b08968';g.fillRect(nx,ny,4,36);
      g.fillStyle='#EDE7DA';g.textAlign='left';g.textBaseline='middle';
      g.fillText(o.header,nx+16,ny+19,Math.max(1,nw-28));
      g.restore();
      g.textBaseline='alphabetic';
    }
    const {rows,lines,angle,left,top,scale,family}=bubblePlan(g,o);
    g.save();g.translate(left,top);
    if(angle)g.rotate(angle);
    g.scale(scale,scale);g.textAlign='left';
    if(o.mainHpStyle&&drawHpLabel(g,o.mainHpStyle,o.text,0,0,o.align||'left')){g.restore();return canvas.toDataURL('image/png');}
    let before=0;
    rows.forEach(({line,x,baseline})=>{
      drawRichChars(g,line,x,baseline,null,before,{color:o.textColor||'#221E1A',textStyle:o.textStyle,family});
      before+=line.chars.length;
    });
    g.restore();
    return canvas.toDataURL('image/png');
  }
  // 截图与离线出片都要在素材就绪后重新取样，不能提交加载占位图。
  async function readyFrame(dest,t,opts){
    const S=MW.S,doc=S.doc,tl=S.tl;
    const seg=MW.segAt(t);
    const fps=S.tl?.fps||30;
    const waits=[];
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
      frameImages.clear();
      const deps=new Set(); frameDependencies=deps;
      try{proof(dest,S.doc,S.tl,t,false,opts);}finally{frameDependencies=null;}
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
      const pending=[...frameImages].map(k=>imgCache.get(k)).filter(r=>r&&!r.ready);
      const bad=[...lastUsedVideos].find(r=>r.error||r.el.error);
      if(bad)throw Error('无法解码音视频：'+bad.src+' '+(bad.el.error?.message||''));
      if(!pending.length&&[...lastUsedVideos].every(r=>r.ready&&!r.el.seeking&&r.el.readyState>=2&&(!offline||r.movieAudio)))return [...lastUsedVideos, ...lastUsedFrameVideos];
      await Promise.all(pending.map(async r=>{try{await r.img.decode();r.ready=true;}catch{const raw=String(r.url||'').split('path=').pop()||'';let name=raw;try{name=decodeURIComponent(raw);}catch{}throw Error('图片缺失或损坏：'+name);}}));
      await settle(12000);
    }
    const stalled=[...lastUsedVideos].filter(r=>!r.ready||r.el.seeking||r.el.readyState<2||(offline&&!r.movieAudio));
    const names=(stalled.length?stalled:[...lastUsedVideos]).map(r=>r.src).slice(0,3);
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
    videoURL,textSample,paintBubbleSample,paintNativeBubble,headerBubble,renderBubbleTextPng,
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
        <div class="lp-stage"><canvas class="lp-canvas" width="384" height="216"></canvas></div>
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
