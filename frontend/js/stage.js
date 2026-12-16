/* 摸工坊 · 舞台渲染（Canvas 2D）
   目标：预览与出片共用同一份场景数据；所有绘制都在 1920×1080 逻辑坐标里完成。 */
(function () {
  'use strict';
  const MW = window.MW;
  const { clamp, esc, fmtTime } = MW;

  const W = 1920, H = 1080;
  let canvas, ctx, buf, bctx, shell, frameEl;
  let dirty = true;
  let forceFullRes = false, renderScale = 1;
  const targetScale = () => (offline || forceFullRes || MW.S.view?.quality === 'full') ? 1 : 0.5;
  const offline = !!document.getElementById('mwMovie');
  const frameImages=new Set();
  let imgCache = new Map();   // url -> {img, ready}
  let lastSeg = null, lastLine = -1;
  let drag = null, rigView = null;
  let thumbCache = new Map();
  const wildcardCache = new Map(); // pattern -> { frames: string[], loading: Promise|null }
  const voiceEnvCache = new Map(); // "asset|fps|tick" -> { env: number[], loading: Promise|null }

  function readyImg(rec) {
    return rec && rec.ready && !rec.error && rec.img?.complete && rec.img.naturalWidth > 0 ? rec.img : null;
  }

  function wildcardFrames(key) {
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
          rec.frames.forEach((f) => getImage(f));
          dirty = true;
        }).catch(() => { rec.frames = []; });
      }
    }
    return rec;
  }

  function voiceEnvelope(asset, fps, tick) {
    if (!asset) return null;
    const key = `${asset}|${fps}|${tick}`;
    let rec = voiceEnvCache.get(key);
    if (!rec) {
      rec = { env: null, loading: null };
      voiceEnvCache.set(key, rec);
      if (MW.api?.audioEnvelope) {
        rec.loading = MW.api.audioEnvelope(asset, fps, tick).then((r) => {
          rec.env = Array.isArray(r?.envelope) ? r.envelope : [];
          dirty = true;
        }).catch(() => { rec.env = []; });
      }
    }
    return rec;
  }

  function resolveAnimAsset(key, tickIdx = 0) {
    if (!key || MW.isBuiltinMedia?.(key)) return null;
    const wc = wildcardFrames(key);
    if (wc) {
      if (!wc.frames.length) return null;
      const idx = clamp(Math.floor(tickIdx), 0, wc.frames.length - 1);
      return readyImg(getImage(wc.frames[idx]));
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
    MW.on('playing', () => { dirty = true; });
    MW.on('compiled', () => { dirty = true; lastSeg = null; thumbCache.clear(); prepareVideos(); });
    MW.on('view', () => { dirty = true; resize(); });
    MW.on('selection', () => { dirty = true; });
    // 首次预载立绘
    setTimeout(preload, 300);
  }

  function resize() {
    if (!frameEl || !shell) return;
    const pad = MW.S.view.full ? 0 : 4;
    const availW = Math.max(120, frameEl.clientWidth - pad * 2);
    const availH = Math.max(80, frameEl.clientHeight - pad * 2);
    const ratio = W / H;
    let w = availW, h = w / ratio;
    if (h > availH) { h = availH; w = h * ratio; }
    w = Math.floor(w * (MW.S.view.zoom || 1));
    h = Math.floor(h * (MW.S.view.zoom || 1));
    shell.style.width = w + 'px';
    shell.style.height = h + 'px';
    const z = MW.$('#stageZoom'); if (z) z.textContent = Math.round((MW.S.view.zoom || 1) * 100) + '%';
    const fit = MW.$('#fitChip'); if (fit) fit.textContent = Math.round((MW.S.view.zoom || 1) * 100) + '%';
    dirty = true;
  }

  function preloadAsset(k) {
    if (!k || MW.isBuiltinMedia?.(k)) return;
    if (wildcardFrames(k)) return;
    getImage(k);
  }

  function preloadSeg(seg, fps = 30) {
    if (!seg?.scene) return;
    (seg.scene.sprites || []).forEach((sp) => {
      preloadAsset(sp.portrait);
      if (sp.spriteMeta) {
        preloadAsset(sp.spriteMeta.eye);
        preloadAsset(sp.spriteMeta.mouth);
        if (sp.spriteMeta.voiceAsset) voiceEnvelope(sp.spriteMeta.voiceAsset, fps, sp.spriteMeta.tick || 1);
      }
      (sp.layers || []).forEach((l) => preloadAsset(l.portrait));
    });
    const bg = seg.scene.background?.key;
    if (bg && (MW.isFilePath(bg) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(bg))) preloadAsset(bg);
    (seg.scene.bubbles || []).forEach((b) => {
      preloadAsset(b.image);
      Object.values(b.glyphs || {}).forEach(preloadAsset);
      preloadAsset(b.mainHpStyle?.fgPath);
      preloadAsset(b.mainHpStyle?.bgPath);
      (b.headers || []).forEach((h) => {
        preloadAsset(h.hpStyle?.fgPath);
        preloadAsset(h.hpStyle?.bgPath);
      });
      const cw = b.chatHistory == null ? null : MW.S.tl?.chatWindows?.[b.chatHistory];
      if (!cw) return;
      preloadAsset(cw.image);
      (cw.messages || []).forEach((m) => {
        preloadAsset(m.bubble?.image);
        Object.values(m.bubble?.glyphs || {}).forEach(preloadAsset);
        preloadAsset(m.animation);
      });
    });
  }

  function preload() {
    if (!MW.S.doc) return;
    // 只预热当前帧用到的素材，避免几十张 4K 图同时解码把渲染进程撑爆
    const seg = MW.segAt(MW.S.time);
    if (!seg) return;
    preloadSeg(seg, MW.S.tl?.fps || 30);
  }

  /* ---------------- 素材加载 ---------------- */
  function getImage(key) {
    if (!key || MW.isBuiltinMedia?.(key) || MW.hasWildcard?.(key)) return null;
    const url = MW.assetURL(key === 'liu' || key === 'cui' ? key + '-normal' : key);
    if (!url) return null;
    if(offline)frameImages.add(url);
    let rec = imgCache.get(url);
    if (rec){imgCache.delete(url);imgCache.set(url,rec);return rec;}
    if(imgCache.size>=72){for(const [k,r] of imgCache){if(!r.ready&&!r.error)continue;imgCache.delete(k);if(imgCache.size<64)break;}}
    rec = { img: new Image(), ready: false, url };
    rec.img.onload = () => { rec.ready = true; dirty = true; thumbCache.clear(); MW.emit('asset-loaded', url); };
    rec.img.onerror = () => { rec.error = true; dirty = true; };
    rec.img.src = url;
    imgCache.set(url, rec);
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
      echoCheckerImg.onload = () => { dirty = true; thumbCache.clear(); MW.emit('asset-loaded', echoCheckerImg.src); };
      echoCheckerImg.src = 'assets/echo/canvas.png';
    }
    return echoCheckerImg && echoCheckerImg.complete && echoCheckerImg.naturalWidth > 0 ? echoCheckerImg : null;
  }

  /* ---------------- 背景绘制 ----------------
   * 对齐回声工坊 Background（Medias.py:1656）：
   * - 内置色键：black/white/greenscreen/notetext 为整屏纯色，empty 为全透明（不涂任何底色）；
   * - 图片：按 Background 自身的 pos（左上角）与 scale（原图像素 × scale）直接贴图，不做 cover 裁切或额外暗角；
   * - 程序化 `bg:street` 等仅用于摸工坊示例工程。 */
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
      const rec = getImage(k);
      if (rec && rec.ready) {
        const iw = rec.img.naturalWidth || rec.img.width;
        const ih = rec.img.naturalHeight || rec.img.height;
        g.drawImage(rec.img, bx, by, iw * sc, ih * sc);
      }
      // 素材尚未解码或缺失时不涂假底色，等 asset-loaded 触发重绘（透明/纯图与回声一致）。
      g.restore();
      return;
    }
    switch (k) {
      case 'street': paintStreet(g, t, pal); break;
      case 'hall': paintHall(g, t, pal); break;
      case 'study': paintStudy(g, t, pal); break;
      case 'window': paintWindow(g, t, pal); break;
      default: paintVoid(g, t, pal, k); break;
    }
    g.restore();
  }

  function paintStreet(g, t, pal) {
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, pal.sky[0]);
    sky.addColorStop(0.55, pal.sky[1]);
    sky.addColorStop(1, '#0a0c0f');
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    // 月
    g.save();
    const mg = g.createRadialGradient(1420, 190, 8, 1420, 190, 220);
    mg.addColorStop(0, 'rgba(230,236,241,.5)'); mg.addColorStop(0.2, 'rgba(190,205,220,.12)'); mg.addColorStop(1, 'transparent');
    g.fillStyle = mg; g.fillRect(1100, -30, 650, 500);
    g.fillStyle = 'rgba(232,236,238,.85)'; g.beginPath(); g.arc(1420, 190, 48, 0, 7); g.fill();
    g.fillStyle = 'rgba(200,208,212,.22)'; g.beginPath(); g.arc(1408, 176, 9, 0, 7); g.fill(); g.beginPath(); g.arc(1440, 204, 5, 0, 7); g.fill();
    g.restore();
    // 远景楼群
    g.fillStyle = '#0c1116';
    const blocks = [[0, 420, 220, 330], [200, 360, 160, 390], [350, 460, 190, 290], [540, 400, 130, 350], [1130, 430, 150, 320], [1270, 380, 200, 370]];
    blocks.forEach(([x, y, w, h]) => g.fillRect(x, y, w, h));
    // 窗
    blocks.forEach(([x, y, w, h]) => {
      for (let yy = y + 30; yy < y + h - 20; yy += 44) {
        for (let xx = x + 18; xx < x + w - 16; xx += 34) {
          if (((xx * 7 + yy * 3) % 11) < 3) continue;
          g.fillStyle = ((xx + yy) % 5 === 0) ? 'rgba(228,180,95,.5)' : 'rgba(150,180,200,.12)';
          g.fillRect(xx, yy, 15, 20);
        }
      }
    });
    // 旧宅
    const hx = 1290, hy = 430;
    g.fillStyle = '#0a0d11'; g.fillRect(hx, hy, 430, 400);
    g.beginPath(); g.moveTo(hx - 40, hy); g.lineTo(hx + 200, hy - 120); g.lineTo(hx + 470, hy); g.closePath(); g.fill();
    // 屋顶雪
    g.strokeStyle = 'rgba(238,242,245,.35)'; g.lineWidth = 5; g.beginPath(); g.moveTo(hx - 38, hy); g.lineTo(hx + 200, hy - 118); g.lineTo(hx + 466, hy); g.stroke();
    // 门与灯
    g.fillStyle = '#171208'; g.fillRect(hx + 180, hy + 210, 92, 190);
    const dg = g.createRadialGradient(hx + 226, hy + 300, 4, hx + 226, hy + 300, 150);
    dg.addColorStop(0, 'rgba(228,180,95,.55)'); dg.addColorStop(.3, 'rgba(228,180,95,.14)'); dg.addColorStop(1, 'transparent');
    g.fillStyle = dg; g.fillRect(hx + 60, hy + 160, 340, 300);
    // 路灯
    g.strokeStyle = '#14181c'; g.lineWidth = 8; g.beginPath(); g.moveTo(760, 940); g.lineTo(760, 560); g.lineTo(830, 560); g.stroke();
    g.fillStyle = '#1b2025'; g.beginPath(); g.arc(830, 585, 17, 0, 7); g.fill();
    const lg = g.createRadialGradient(830, 585, 4, 830, 585, 260);
    lg.addColorStop(0, 'rgba(255,226,170,.75)'); lg.addColorStop(.25, 'rgba(255,205,140,.16)'); lg.addColorStop(1, 'transparent');
    g.fillStyle = lg; g.fillRect(540, 300, 580, 600);
    // 树干
    g.strokeStyle = '#0b0e12'; g.lineWidth = 11;
    [[250, 940], [1080, 920]].forEach(([x, y]) => {
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 10, y - 200, x + 40, y - 330); g.stroke();
      g.lineWidth = 5;
      g.beginPath(); g.moveTo(x + 24, y - 220); g.quadraticCurveTo(x - 70, y - 300, x - 110, y - 330); g.stroke();
      g.beginPath(); g.moveTo(x + 32, y - 280); g.quadraticCurveTo(x + 120, y - 330, x + 160, y - 400); g.stroke();
      g.lineWidth = 11;
    });
    // 地面积雪
    const sg = g.createLinearGradient(0, 800, 0, H);
    sg.addColorStop(0, 'rgba(218,224,226,.62)'); sg.addColorStop(.35, 'rgba(207,214,218,.78)'); sg.addColorStop(1, 'rgba(170,180,188,.88)');
    g.fillStyle = sg; g.beginPath(); g.moveTo(0, 880); g.quadraticCurveTo(500, 840, 1000, 880); g.quadraticCurveTo(1500, 920, W, 860); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fill();
    // 雪地阴影与足迹
    g.fillStyle = 'rgba(90,105,115,.12)';
    g.beginPath(); g.ellipse(820, 990, 220, 26, 0, 0, 7); g.fill();
    for (let i = 0; i < 7; i++) {
      g.beginPath(); g.ellipse(900 + i * 46, 1010 - i * 6, 9, 4, -0.2, 0, 7); g.fillStyle = 'rgba(70,82,92,.18)'; g.fill();
    }
    // 冷色雾
    const fg = g.createLinearGradient(0, 700, 0, 1080);
    fg.addColorStop(0, 'transparent'); fg.addColorStop(1, 'rgba(10,14,20,.55)');
    g.fillStyle = fg; g.fillRect(0, 600, W, 480);
  }

  function paintHall(g, t, pal) {
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#12151a'); bg.addColorStop(.6, '#1a1b1e'); bg.addColorStop(1, '#0b0c0e');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // 壁纸竖纹
    for (let x = 0; x < W; x += 26) {
      g.fillStyle = (x / 26) % 2 ? 'rgba(255,255,255,.014)' : 'rgba(0,0,0,.06)';
      g.fillRect(x, 0, 13, 780);
    }
    // 护墙板
    g.fillStyle = '#141210'; g.fillRect(0, 690, W, 390);
    g.strokeStyle = 'rgba(228,180,95,.1)'; g.lineWidth = 2; g.strokeRect(40, 716, 520, 300);
    g.font = '600 90px "Songti SC","SimSun",serif'; g.fillStyle = 'rgba(228,180,95,.22)';
    g.beginPath(); g.arc(960, 300, 120, 0, 7); g.strokeStyle = 'rgba(237,231,218,.12)'; g.lineWidth = 3; g.stroke();
    g.beginPath(); g.arc(960, 300, 92, 0, 7); g.stroke();
    g.fillStyle = 'rgba(237,231,218,.16)'; g.textAlign = 'center'; g.font = '500 44px "Songti SC",serif'; g.fillText('舊', 960, 318);
    // 门
    g.fillStyle = '#0a0b0c'; g.fillRect(760, 190, 400, 520);
    g.strokeStyle = 'rgba(160,190,210,.12)'; g.lineWidth = 3; g.strokeRect(760, 190, 400, 520);
    g.fillStyle = '#15181c'; g.fillRect(780, 210, 170, 480); g.fillRect(970, 210, 170, 480);
    // 门缝冷光
    const dg = g.createLinearGradient(950, 0, 970, 0);
    dg.addColorStop(0, 'rgba(140,190,220,0)'); dg.addColorStop(.5, 'rgba(150,200,230,.5)'); dg.addColorStop(1, 'rgba(140,190,220,0)');
    g.fillStyle = dg; g.fillRect(948, 300, 24, 400);
    const spill = g.createRadialGradient(960, 700, 10, 960, 700, 300);
    spill.addColorStop(0, 'rgba(150,200,230,.18)'); spill.addColorStop(1, 'transparent');
    g.fillStyle = spill; g.fillRect(660, 420, 600, 500);
    // 木地板透视
    g.strokeStyle = 'rgba(228,180,95,.055)'; g.lineWidth = 2;
    for (let i = -6; i <= 6; i++) { g.beginPath(); g.moveTo(960 + i * 40, 700); g.lineTo(960 + i * 210, 1080); g.stroke(); }
    for (let yy = 720; yy < 1080; yy += 46) {
      g.beginPath(); g.moveTo(0, yy); g.lineTo(W, yy + 6); g.strokeStyle = 'rgba(0,0,0,.18)'; g.stroke();
    }
    // 玄关桌
    g.fillStyle = '#17130e'; g.fillRect(1340, 600, 420, 26); g.fillRect(1370, 626, 22, 320); g.fillRect(1710, 626, 22, 320);
    g.fillStyle = '#1c1710'; g.fillRect(1560, 500, 44, 100);
    const lamp = g.createRadialGradient(1582, 486, 4, 1582, 486, 220);
    lamp.addColorStop(0, 'rgba(255,210,140,.6)'); lamp.addColorStop(.3, 'rgba(255,190,110,.14)'); lamp.addColorStop(1, 'transparent');
    g.fillStyle = lamp; g.fillRect(1340, 260, 500, 500);
    // 楼梯
    g.fillStyle = '#0e1013';
    g.beginPath(); g.moveTo(1760, 860); g.lineTo(1920, 760); g.lineTo(1920, 1080); g.lineTo(1760, 1080); g.closePath(); g.fill();
    for (let i = 0; i < 5; i++) { g.strokeStyle = 'rgba(237,231,218,.07)'; g.beginPath(); g.moveTo(1760 + i * 32, 860 - i * 20); g.lineTo(1920, 760 - i * 20); g.stroke(); }
    // 钟
    g.fillStyle = '#1e1a13'; g.fillRect(300, 250, 120, 320);
    g.beginPath(); g.arc(360, 310, 44, 0, 7); g.fillStyle = '#d8d0bd'; g.fill();
    g.strokeStyle = '#2a241c'; g.lineWidth = 3; g.beginPath(); g.moveTo(360, 310); g.lineTo(360, 284); g.moveTo(360, 310); g.lineTo(382, 318); g.stroke();
    // 压暗
    const vg = g.createLinearGradient(0, 0, 0, H);
    vg.addColorStop(0, 'rgba(0,0,0,.35)'); vg.addColorStop(.45, 'transparent'); vg.addColorStop(1, 'rgba(0,0,0,.5)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
  }

  function paintStudy(g, t, pal) {
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0d1014'); bg.addColorStop(.5, '#16171a'); bg.addColorStop(1, '#08090b');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // 书架
    const shelfX = [0, 1680], shelfW = 240;
    shelfX.forEach((sx) => {
      g.fillStyle = '#120f0c'; g.fillRect(sx, 60, shelfW, 760);
      for (let row = 0; row < 4; row++) {
        const y = 100 + row * 180;
        g.fillStyle = '#1a1611'; g.fillRect(sx + 10, y + 150, shelfW - 20, 12);
        for (let x = sx + 24; x < sx + shelfW - 24; x += 17) {
          const hh = 60 + ((x * 13 + row * 7) % 46);
          const c = ['#3b3026', '#2c2a22', '#46382a', '#262b2e', '#4a4034'][(x + row) % 5];
          g.fillStyle = c; g.fillRect(x, y + 150 - hh, 12, hh);
          g.fillStyle = 'rgba(228,180,95,.16)'; g.fillRect(x + 2, y + 160 - hh, 8, 2);
        }
      }
    });
    // 窗
    g.fillStyle = '#060a10'; g.fillRect(520, 100, 880, 400);
    g.strokeStyle = 'rgba(200,220,235,.18)'; g.lineWidth = 6; g.strokeRect(520, 100, 880, 400);
    g.lineWidth = 4; g.beginPath(); g.moveTo(960, 100); g.lineTo(960, 500); g.moveTo(520, 300); g.lineTo(1400, 300); g.stroke();
    // 窗外雨幕
    g.save(); g.beginPath(); g.rect(526, 106, 868, 388); g.clip();
    g.fillStyle = '#0c1620'; g.fillRect(520, 100, 880, 400);
    for (let i = 0; i < 70; i++) {
      const x = 540 + ((i * 97 + t * 3.2) % 840), y = 110 + ((i * 53 + t * 6) % 380);
      g.strokeStyle = 'rgba(150,180,205,.2)'; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - 8, y + 26); g.stroke();
    }
    g.fillStyle = 'rgba(120,160,190,.1)'; g.beginPath(); g.arc(760, 210, 40, 0, 7); g.fill();
    g.restore();
    // 书桌
    g.fillStyle = '#17120d'; g.fillRect(430, 700, 1050, 30);
    g.fillStyle = '#120e0a'; g.fillRect(470, 730, 32, 300); g.fillRect(1408, 730, 32, 300);
    g.fillStyle = 'rgba(228,180,95,.05)'; g.fillRect(430, 836, 1050, 8);
    // 打字机/纸
    g.fillStyle = '#26221b'; g.fillRect(740, 610, 170, 92); g.fillRect(768, 570, 116, 50);
    g.fillStyle = '#cfc7b4'; g.fillRect(760, 636, 130, 50);
    g.strokeStyle = 'rgba(0,0,0,.25)'; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(770, 648 + i * 9); g.lineTo(880, 648 + i * 9); g.stroke(); }
    // 绿罩台灯
    g.fillStyle = '#1a241a'; g.beginPath(); g.ellipse(1170, 628, 78, 26, 0, 0, 7); g.fill();
    g.fillStyle = '#243326'; g.fillRect(1166, 630, 8, 70); g.fillRect(1150, 698, 40, 8);
    const lamp = g.createRadialGradient(1170, 640, 10, 1170, 640, 430);
    lamp.addColorStop(0, 'rgba(190,225,170,.4)'); lamp.addColorStop(.18, 'rgba(150,195,140,.13)'); lamp.addColorStop(1, 'transparent');
    g.fillStyle = lamp; g.fillRect(760, 300, 820, 720);
    // 椅子
    g.fillStyle = '#0b0a09'; g.beginPath(); g.roundRect(250, 620, 190, 320, 30); g.fill();
    g.fillRect(270, 900, 20, 90); g.fillRect(400, 900, 20, 90);
    // 相框
    g.strokeStyle = 'rgba(228,180,95,.22)'; g.lineWidth = 4; g.strokeRect(1500, 220, 90, 120); g.strokeRect(1400, 250, 60, 80);
    // 暗角
    const vg = g.createRadialGradient(960, 560, 300, 960, 560, 1100);
    vg.addColorStop(0, 'transparent'); vg.addColorStop(1, 'rgba(0,0,0,.62)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
  }

  function paintWindow(g, t, pal) {
    g.fillStyle = '#070b0f'; g.fillRect(0, 0, W, H);
    // 窗外城市光斑
    const bokeh = [[300, 420, 90], [520, 330, 50], [760, 480, 120], [1080, 300, 70], [1320, 430, 100], [1560, 360, 60]];
    bokeh.forEach(([x, y, r], i) => {
      const gg = g.createRadialGradient(x, y, 2, x, y, r);
      gg.addColorStop(0, i % 2 ? 'rgba(226,85,154,.3)' : 'rgba(87,201,195,.26)');
      gg.addColorStop(1, 'transparent'); g.fillStyle = gg; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    });
    // 雨滴挂在玻璃上
    for (let i = 0; i < 120; i++) {
      const x = (i * 173 + 37) % W, y = ((i * 91 + t * 0.9) % H);
      const r = 2 + (i % 5);
      g.fillStyle = 'rgba(190,215,230,.2)'; g.beginPath(); g.ellipse(x, y, r * 0.7, r * 1.6, 0, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.arc(x - 1, y - r, r * .35, 0, 7); g.fill();
    }
    // 窗框
    g.strokeStyle = '#050708'; g.lineWidth = 34; g.strokeRect(0, 0, W, H);
    g.lineWidth = 26; g.beginPath(); g.moveTo(960, 0); g.lineTo(960, H); g.moveTo(0, 540); g.lineTo(W, 540); g.stroke();
    g.strokeStyle = 'rgba(150,180,200,.08)'; g.lineWidth = 2; g.strokeRect(24, 24, W - 48, H - 48);
    const vg = g.createRadialGradient(960, 540, 240, 960, 540, 1150);
    vg.addColorStop(0, 'transparent'); vg.addColorStop(1, 'rgba(0,0,0,.6)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
  }

  function paintVoid(g, t, pal, key) {
    g.fillStyle = '#060708'; g.fillRect(0, 0, W, H);
    const rg = g.createRadialGradient(W * .5, H * .44, 60, W * .5, H * .5, 900);
    rg.addColorStop(0, 'rgba(70,80,92,.28)'); rg.addColorStop(.4, 'rgba(28,32,38,.18)'); rg.addColorStop(1, 'transparent');
    g.fillStyle = rg; g.fillRect(0, 0, W, H);
    // 若背景名不是内置键，画一个编号占位与名字
    if (key && key !== 'void') {
      g.font = '500 46px "Songti SC",serif'; g.fillStyle = 'rgba(237,231,218,.24)'; g.textAlign = 'center';
      g.fillText(key, W / 2, H / 2 + 150);
      g.strokeStyle = 'rgba(237,231,218,.12)'; g.lineWidth = 2; g.strokeRect(660, 330, 600, 340);
    }
  }

  /* ---------------- 天气 ---------------- */
  function seeded(i, s = 1) { const x = Math.sin(i * 12.9898 + s * 78.233) * 43758.5453; return x - Math.floor(x); }
  function drawWeather(g, weather, t, pal) {
    const { rain, snow, fog, dust } = weather || {};
    if (fog > 0.02) {
      g.save();
      for (let i = 0; i < 3; i++) {
        const y = 420 + i * 160 + Math.sin(t * 0.002 + i) * 30;
        const fg = g.createLinearGradient(0, y - 180, 0, y + 220);
        fg.addColorStop(0, 'transparent'); fg.addColorStop(.5, `rgba(150,170,190,${0.07 * fog})`); fg.addColorStop(1, 'transparent');
        g.fillStyle = fg; g.fillRect(0, y - 180, W, 400);
      }
      const side = g.createLinearGradient(0, 0, W, 0);
      side.addColorStop(0, `rgba(160,175,190,${0.12 * fog})`); side.addColorStop(.5, 'transparent'); side.addColorStop(1, `rgba(160,175,190,${0.08 * fog})`);
      g.fillStyle = side; g.fillRect(0, 0, W, H);
      g.restore();
    }
    if (dust > 0.02) {
      g.save();
      for (let i = 0; i < Math.round(70 * dust); i++) {
        const x = (seeded(i) * W + t * (6 + seeded(i, 2) * 10)) % W;
        const y = (seeded(i, 3) * H + Math.sin(t * .01 + i) * 20) % H;
        const r = .8 + seeded(i, 4) * 2.2;
        g.fillStyle = `rgba(255,226,180,${0.12 + seeded(i, 5) * 0.28})`;
        g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      }
      g.restore();
    }
    if (snow > 0.02) {
      g.save();
      const n = Math.round(110 * snow);
      for (let i = 0; i < n; i++) {
        const sp = 0.6 + seeded(i, 6) * 1.4;
        const x = (seeded(i, 7) * W + Math.sin(t * 0.01 * sp + i) * 40) % W;
        const y = (seeded(i, 8) * H + t * 0.55 * sp) % H;
        const r = 1.2 + seeded(i, 9) * 3.2;
        g.fillStyle = `rgba(245,248,250,${0.2 + seeded(i, 10) * 0.5})`;
        g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        if (r > 3) { g.strokeStyle = 'rgba(255,255,255,.2)'; g.lineWidth = .8; g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke(); }
      }
      g.restore();
    }
    if (rain > 0.02) {
      g.save();
      const n = Math.round(130 * rain);
      g.lineWidth = 1.6;
      for (let i = 0; i < n; i++) {
        const sp = 2 + seeded(i, 11) * 2;
        const x = (seeded(i, 12) * W + t * 2.2) % W;
        const y = (seeded(i, 13) * H + t * 7 * sp) % (H + 80);
        const len = 26 + seeded(i, 14) * 34;
        const gr = g.createLinearGradient(x, y, x - 10, y + len);
        gr.addColorStop(0, 'rgba(160,190,215,0)'); gr.addColorStop(.5, `rgba(170,200,225,${0.18 + rain * .22})`); gr.addColorStop(1, 'transparent');
        g.strokeStyle = gr; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 10, y + len); g.stroke();
      }
      g.restore();
    }
  }

  /* ---------------- Sprite 眨眼 / 嘴型 / 组合立绘 ---------------- */
  function drawSpriteBitmap(g, sp, pal, img, x, y) {
    const natural = sp.fit === 'natural';
    const height = 1000 * (sp.scale || 1);
    const col = sp.color || pal.accent;
    if (img && natural) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const dw = iw * (sp.scale || 1), dh = ih * (sp.scale || 1);
      if (sp.primary && renderScale >= 1) {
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
      if (sp.primary && renderScale >= 1) {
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
    if (eyeLen <= 1) return 0;
    const loop = [];
    for (let i = 1; i < eyeLen; i++) loop.push(i);
    for (let i = eyeLen - 2; i >= 1; i--) loop.push(i);
    if (!loop.length) return 0;
    let cur = 0, seg = 0;
    const f = Math.max(0, Math.floor(localF));
    while (cur <= f + loop.length + 1) {
      const u1 = Math.max(1e-6, seeded(seg * 17 + 1, seedKey.length + 11));
      const u2 = seeded(seg * 31 + 7, seedKey.length + 23);
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const gap = Math.max(loop.length, Math.round(meanSec * fps + stdSec * fps * z));
      if (f < cur + gap) {
        const rem = f - (cur + gap - loop.length);
        return rem >= 0 && rem < loop.length ? loop[rem] : 0;
      }
      cur += gap;
      seg++;
    }
    return 0;
  }

  function spriteMouthTick(mouthLen, meta, fps, relF) {
    if (mouthLen <= 1) return 0;
    // 回声工坊 Sprite.get_tick（core/Sprite.py:54）：audio is None 时口型常驻帧 0。
    // 没有语音就绝不循环张嘴——否则同屏次要角色会「跟着一起说话」。
    if (!meta?.voiceAsset) return 0;
    const envRec = voiceEnvelope(meta.voiceAsset, fps, meta.tick || 1);
    const db = envRec?.env;
    if (!db || !db.length) return 0;
    const idx = Math.floor(relF) - Math.floor(meta.voiceDelay || 0);
    if (idx < 0 || idx >= db.length) return 0;
    const sorted = [...db].sort((a, b) => a - b);
    const q = (p) => sorted[clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1)];
    const curDb = db[idx];
    for (let step = 0; step < mouthLen; step++) {
      const frac = mouthLen === 1 ? 0.1 : 0.1 + (0.85 * step) / (mouthLen - 1);
      if (curDb < q(frac)) return step;
    }
    return mouthLen - 1;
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
        const subImg = subSp.portrait ? resolveAnimAsset(subSp.portrait, Math.floor(t)) : null;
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
    const img = key ? resolveAnimAsset(key, tF) : null;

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
        const eyeImg = resolveAnimAsset(sm.eye, eTick);
        if (eyeImg) drawSpriteBitmap(g, sp, pal, eyeImg, x, y);
      }
      if (sm.mouth) {
        const mLen = Math.max(1, wcMouth?.frames?.length || 1);
        // 回声工坊原生规则（core/ScriptParser.py:1706）：精灵立绘仅 char_set 首个角色、
        // 且该行带星标语音时才由 audio 驱动口型；其余角色口型常驻帧 0（闭嘴沉默）。
        // sp.primary 已由 featured 判定为「对话中的说话角色」，非说话角色一律不张嘴。
        const mTick = (sp.primary && sm.voiceAsset)
          ? spriteMouthTick(mLen, sm, fps, relF)
          : 0;
        const mouthImg = resolveAnimAsset(sm.mouth, mTick);
        if (mouthImg) drawSpriteBitmap(g, sp, pal, mouthImg, x, y);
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
  // @font-face "Source Han Sans CN" 由 skins/echo/fonts.css 注册（随默认皮肤加载）。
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
          ff.load().then((loaded) => {
            document.fonts.add(loaded); rec.state = 'ready'; dirty = true; MW.emit('asset-loaded', url);
          }).catch(() => { rec.state = 'failed'; });
        } catch { rec.state = 'failed'; }
      }
    }
    return rec.state === 'ready' ? `"${rec.family}",${FONT_STACK}` : FONT_STACK;
  }
  function fontOf(size, bold = 400, family) { return `${bold} ${size}px ${family || FONT_STACK}`; }

  function layoutText(g, spans, fontSize, maxW, maxChars, glyphScale = 1, family) {
    const chars = [];
    spans.forEach((sp) => {
      const fs = sp.fs || fontSize;
      const bold = sp.bold ? 700 : 400;
      if (sp.icon) {
        const iw = fs * (glyphScale || 1);
        chars.push({ ch: sp.text || '\u3000', w: iw + Math.min(2, fs * .04), style: sp, size: fs, bold, icon: sp.icon, iw });
        return;
      }
      for (const ch of sp.text) {
        g.font = fontOf(fs, bold, family);
        chars.push({ ch, w: g.measureText(ch).width+Math.min(2,fs*.04), style: sp, size: fs, bold });
      }
    });
    const lines = [];
    let line = { chars: [], width: 0 };
    // 自动折行只在本段内借字。先找句号/逗号，其次平衡行宽；手工换行和富文本顺序不变。
    let paragraphStart = 0;
    const pushLine = (endParagraph = false) => {
      if (endParagraph && lines.length > paragraphStart && line.chars.length) {
        const prev = lines.at(-1);
        if (line.width < prev.width * .42 && prev.chars.length >= 5) {
          let move = 0, width = 0, best = Infinity, moved = 0;
          for (let n = 1; n <= prev.chars.length - 2; n++) {
            const first = prev.chars.at(-n), last = prev.chars.at(-n - 1);
            width += first.w;
            if (width + line.width > maxW || (maxChars && n + line.chars.length > maxChars)) break;
            if (CJK_START.test(first.ch) || /^[「『【（〈《“‘(\[]$/.test(last.ch)) continue;
            if (/\w/.test(first.ch) && /\w/.test(last.ch)) continue;
            const score = Math.abs(prev.width - line.width - 2 * width) - (/[。！？；，：、,.!?;:]/.test(last.ch) ? prev.width * .28 : 0);
            if (score < best) { best = score; move = n; moved = width; }
          }
          if (move) {
            line.chars = prev.chars.splice(-move).concat(line.chars);
            prev.width -= moved; line.width += moved;
          }
        }
      }
      lines.push(line); line = { chars: [], width: 0 };
      if (endParagraph) paragraphStart = lines.length;
    };
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (c.ch === '\n') { pushLine(true); continue; }
      const hard = maxChars && line.chars.length >= maxChars;
      const over = line.width + c.w > maxW;
      if ((hard || over) && line.chars.length) {
        // 避免行首标点：把上一个字带下来
        if (CJK_START.test(c.ch) && line.chars.length > 1 && line.chars.at(-1).w+c.w<=maxW) {
          const prev = line.chars.pop();
          line.width -= prev.w;
          pushLine();
          line.chars.push(prev); line.width = prev.w;
        } else pushLine();
      }
      line.chars.push(c); line.width += c.w;
    }
    if (line.chars.length) pushLine(true);
    return lines;
  }

  function drawRichChars(g, line, x, y, revealed, totalBefore, opts = {}) {
    let idx = totalBefore;
    for (const c of line.chars) {
      const i = idx++;
      if (revealed != null && i >= revealed) break;
      let ox = 0, oy = 0, alpha = 1;
      if (opts.emerge) { ox = (1 - opts.emerge) * (c.w * 1.5); alpha = opts.emerge; }
      if (opts.shake) { ox += Math.sin(i * 1.7 + (opts.t || 0) * .4) * opts.shake; oy += Math.cos(i * 2.3 + (opts.t || 0) * .35) * opts.shake * .6; }
      g.save();
      g.globalAlpha *= alpha;
      if (c.icon) {
        const ic = portraitImg(c.icon);
        const s = c.iw || c.size;
        if (ic) g.drawImage(ic, x + ox, y + oy - s * 0.85, s, s);
        else { g.font = fontOf(c.size, c.bold, opts.family); g.fillStyle = opts.color || '#221E1A'; g.fillText('◆', x + ox, y + oy); }
        g.restore();
        x += c.w;
        continue;
      }
      g.font = fontOf(c.size, c.bold, opts.family);
      if (opts.shadow) {
        if (renderScale >= 1) { g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 4; g.shadowOffsetY = 1; }
        else if (!c.style.bg) { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillText(c.ch, x + ox + 1.5, y + oy + 1.5); }
      }
      if (c.style.bg) { g.fillStyle = c.style.bg; g.fillRect(x + ox - 1, y - c.size * .82 + oy, c.w + 2, c.size * 1.1); }
      g.fillStyle = c.style.fg || opts.color || '#221E1A';
      g.fillText(c.ch, x + ox, y + oy);
      if (c.style.underline) { g.strokeStyle = g.fillStyle; g.lineWidth = Math.max(1, c.size * .04); g.beginPath(); g.moveTo(x + ox, y + 4); g.lineTo(x + ox + c.w, y + 4); g.stroke(); }
      if (c.style.strike) { g.strokeStyle = g.fillStyle; g.lineWidth = Math.max(1, c.size * .04); g.beginPath(); g.moveTo(x + ox, y - c.size * .3); g.lineTo(x + ox + c.w, y - c.size * .3); g.stroke(); }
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

  function bubblePath(g, b, radius, tailSize) {
    const { x, y, w, h } = b;
    // 顺着外轮廓经过尾巴，两侧完全镜像。不可在画完右下角后折返到右侧，
    // 否则连到左下角的曲线会横切正文，留下三角形缺口。
    const r = Math.min(radius,w/2,h/2),bottom=y+h,right=x+w;
    const mid=y+h*.58,half=Math.max(0,Math.min(tailSize*.68,h*.42-r));
    g.beginPath();g.moveTo(x+r,y);
    g.lineTo(right-r,y);g.quadraticCurveTo(right,y,right,y+r);
    if(half&&b.tail==='right'&&right<W){
      g.lineTo(right,mid-half);g.lineTo(Math.min(W-1,right+tailSize),mid+half*.66);g.lineTo(right,mid+half);
    }
    g.lineTo(right,bottom-r);g.quadraticCurveTo(right,bottom,right-r,bottom);
    g.lineTo(x+r,bottom);g.quadraticCurveTo(x,bottom,x,bottom-r);
    if(half&&b.tail==='left'&&x>0){
      g.lineTo(x,mid+half);g.lineTo(Math.max(1,x-tailSize),mid+half*.66);g.lineTo(x,mid-half);
    }
    g.lineTo(x,y+r);g.quadraticCurveTo(x,y,x+r,y);
    g.closePath();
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
  const stillLine=(seg,t)=>!MW.S.playing&&!!seg.dialogue&&t===(seg.stmtStart??seg.start);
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
  function drawBubble(g, b, seg, pal, t) {
    const isCurrent = !b.persistent && seg.line === MW.S.selection.line;
    const start=b.startFrame??seg.stmtStart??seg.start;
    const p = b.persistent||stillLine(seg,t)?1:clamp((t-start)/Math.max(1, seg.transition.frames||12),0,1);
    // 互动对话里切角色时每句都是新气泡，淡入会造成「对话框狂切/闪烁」。
    // 互动段禁用气泡淡入，气泡稳定显示；是否更换气泡由剧本/玩家决定，不由淡入动画干扰。
    const hasInteractive = !!(seg.scene?.sprites||[]).some((s)=>s.interactive);
    const appear = (MW.S.view.quality === 'preview' && !hasInteractive) ? p : 1;
    if(b.chatHistory!=null&&(MW.S.tl?.chatWindows?.[b.chatHistory]||b.chatData)){
      drawChatWindow(g,b,seg,pal,t,appear);
      return;
    }
    const imageMode = !!(b.image && !MW.isBuiltinMedia?.(b.image) && readyImg(getImage(b.image)));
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
      const rec = getImage(b.image);
      if (rec && rec.ready) {
        if (b.isDynamic && b.mtEnd) {
          drawDynamicNineSlice(g, rec.img, b.x, b.y, b.w, b.h, [b.textX || 24, b.textY || 24], b.mtEnd, b.fillMode || 'stretch');
        } else {
          g.drawImage(rec.img, b.x, b.y, b.w, b.h);
        }
      } else {
        g.fillStyle = 'rgba(10,12,15,.72)';
        g.fillRect(b.x || 0, b.y || 0, b.w || W, b.h || 255);
        g.fillStyle = 'rgba(237,231,218,.3)'; g.font = '400 16px "PingFang SC",sans-serif'; g.textAlign = 'center';
        g.fillText('正在读取对话框…', W / 2, (b.y || 0) + 40);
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
      if (renderScale >= 1) {
        g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 30; g.shadowOffsetY = 12;
        g.fillStyle = b.color || '#F6F0E2';
        bubblePath(g, b, radius, tailSize); g.fill();
      } else {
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
        const hf = h.fontSize || b.headerFontSize || 42;
        g.save();
        g.translate(b.x + (h.x || 0), b.y + (h.y || 0));
        if (h.rotate) g.rotate((h.rotate * Math.PI) / 180);
        if (h.hpStyle && drawHpLabel(g, h.hpStyle, h.text, 0, 0, h.align || 'left')) {
          g.restore();
          continue;
        }
        g.font = `400 ${hf}px ${customFontFamily(h.font || b.font)}`;
        g.fillStyle = h.color || b.headerColor || pal.warm;
        const ha = h.align || 'left';
        g.textAlign = ha;
        const estW = h.lineLimit > 0 ? hf * h.lineLimit : 0;
        const tx = estW > 0 ? (ha === 'center' ? estW / 2 : ha === 'right' ? estW : 0) : 0;
        g.fillText(h.text || '', tx, hf * 0.9, Math.max(1, estW || (b.w - (h.x || 0) - 12)));
        g.restore();
      }
    } else if (imageMode && b.header) {
      const hf = b.headerFontSize || 46;
      g.font = `400 ${hf}px ${customFontFamily(b.font)}`;
      g.fillStyle = b.headerColor || pal.warm;
      g.textAlign = 'left';
      const hx=clamp(b.headerX||0,10,Math.max(10,b.w-64));
      g.fillText(b.header,b.x+hx,b.y+Math.max(6,b.headerY||0)+hf*.9,Math.max(1,b.w-hx-12));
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
    const fontSize = b.fontSize || 34;
    const noBox = b.shape === 'none' && !imageMode;
    const customMargins = imageMode || noBox;
    const margin = customMargins ? 0 : Math.min(b.w * .08, b.persistent ? 16 : 36);
    const padY = customMargins ? 0 : Math.min(b.h * .12, b.persistent ? 9 : 20);
    let left = customMargins ? clamp(b.textX || 0, 0, Math.max(0, b.w - 20)) : margin;
    const echoBoxW = (customMargins && b.lineLimit > 0) ? fontSize * b.lineLimit : 0;
    if (b.align === 'right' && echoBoxW <= 0) left = Math.min(left, Math.max(margin, b.w - margin - (Array.from(b.text).length + 1) * fontSize));
    const innerW = echoBoxW > 0 ? echoBoxW : Math.max(1, b.w - left - margin);
    const top = customMargins
      ? clamp(Math.max(b.textY || 0, (!headerSlots && b.header) ? (b.headerY || 0) + (b.headerFontSize || 46) + 12 : 0), 0, Math.max(0, b.h - 24))
      : padY;
    const available = Math.max(1, b.h - top - padY);
    if (b.mainHpStyle && drawHpLabel(g, b.mainHpStyle, b.text, b.x + left, b.y + top, b.align || 'left')) {
      g.restore();
      return;
    }
    const minLd = customMargins ? 1.0 : (b.persistent ? 1.32 : 1.42);
    let scale = 1, lines, heights, totalH;
    for (let pass = 0; pass < 6; pass++) {
      lines = layoutText(g, b.spans || [], fontSize, innerW / scale, b.lineLimit || 0, b.glyphScale || 1, customFontFamily(b.font));
      heights = lines.map(l => Math.max(fontSize, ...l.chars.map(c => c.size)) * clamp(b.lineDistance || (customMargins ? 1.2 : 1.42), minLd, 2.5));
      totalH = heights.reduce((a, b) => a + b, 0);
      const fit = Math.min(available / Math.max(1, totalH), innerW / Math.max(1, ...lines.map(l => l.width)));
      if (fit >= scale) break;
      scale = pass === 5 ? fit : Math.sqrt(fit * scale);
    }
    let vShift = 0;
    if (!customMargins) vShift = (available - totalH * scale) / 2;
    else if (b.lineNumEst > 0 && (b.verticalAlign === 'center' || b.verticalAlign === 'bottom')) {
      const boxH = fontSize * clamp(b.lineDistance || 1.2, 1.0, 2.5) * b.lineNumEst;
      const spare = Math.max(0, boxH - totalH * scale);
      vShift = b.verticalAlign === 'center' ? spare / 2 : spare;
    }
    g.save(); g.translate(b.x + left, b.y + top + vShift); g.scale(scale, scale); g.textAlign = 'left';
    let ty=0;
    let totalChars = 0;
    lines.forEach((l) => (totalChars += l.chars.length));

    let revealed = null;
    if (MW.S.playing || t > start) {
      if (b.effect && b.effect.startsWith('w2w')) revealed = Math.max(0, Math.floor((t - start) / (b.effectFrames || 5))) + 1;
      else if (b.effect === 'l2l') {
        const per = Math.max(1, Math.floor((t - start) / (b.effectFrames || 5)));
        revealed = lines.slice(0, per).reduce((a, l) => a + l.chars.length, 0);
      } else revealed = totalChars;
    }
    if (t < start) revealed = 0;

    let before = 0;
    const align = b.align || 'left';
    lines.forEach((l, li) => {
      const x=(innerW/scale-l.width)*(align==='right'?1:align==='center'?.5:0);
      drawRichChars(g,l,x,ty+heights[li]*.72,revealed,before,{
        color: b.textColor || '#221E1A',
        family: customFontFamily(b.font),
        emerge: b.effect === 'emerge' ? p : 0,
        shake: b.effect === 'shake' ? 1.2 : 0,
        shadow: imageMode,
        t,
      });
      before += l.chars.length;ty+=heights[li];
    });
    g.restore();

    if (isCurrent && !MW.S.playing) {
      g.strokeStyle = 'rgba(228,180,95,.85)'; g.lineWidth = 2; g.setLineDash([6, 6]);
      if (imageMode) g.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
      else { bubblePath(g, { ...b, x: b.x - 3, y: b.y - 3, w: b.w + 6, h: b.h + 6 }, radius + 2, 0); g.stroke(); }
      g.setLineDash([]);
    }
    g.restore();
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
  const EASE = {
    linear: (p) => p,
    in: (p) => p * p,
    out: (p) => 1 - (1 - p) * (1 - p),
    inout: (p) => (p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2),
    snap: (p) => 1 - Math.pow(1 - p, 4),
  };
  const bounceOut = (p) => {
    if (p < 1 / 2.75) return 7.5625 * p * p;
    if (p < 2 / 2.75) return 7.5625 * (p - 1.5 / 2.75) ** 2 + .75;
    if (p < 2.5 / 2.75) return 7.5625 * (p - 2.25 / 2.75) ** 2 + .9375;
    return 7.5625 * (p - 2.625 / 2.75) ** 2 + .984375;
  };
  for (const [name, enter] of Object.entries({ sine: (p) => 1 - Math.cos(p * Math.PI / 2), cubic: (p) => p ** 3,
    quart: (p) => p ** 4, expo: (p) => p === 0 ? 0 : 2 ** (10 * (p - 1)), bounce: (p) => 1 - bounceOut(1 - p) })) {
    EASE[name + '-in'] = enter;
    EASE[name + '-out'] = (p) => 1 - enter(1 - p);
    EASE[name + '-inout'] = (p) => p < .5 ? enter(p * 2) / 2 : 1 - enter((1 - p) * 2) / 2;
  }
  const ease = (name, p) => (EASE[name] || EASE.inout)(clamp(p, 0, 1));
  const smooth = (p, a, b) => { const x = clamp((p - a) / (b - a || 1), 0, 1); return x * x * (3 - 2 * x); };
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const mod = (a, m) => ((a % m) + m) % m;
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
      out.push({ c, p, lt });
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
    let cover = cu.closed ? 1 : 0, mode = cu.mode || 'full';
    for (const { c, p } of live) {
      if (c.kind !== 'curtain') continue;
      const a = c.params.action;
      mode = c.params.mode || mode;
      cover = a === 'close' ? ease(c.ease, p) : a === 'hold' ? 1 : 1 - ease(c.ease, p);
    }
    return { cover, mode, color: cu.color || '#000000', size: cu.size || 0 };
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
      case 'eye': {                                     // 眼帘：上下两片带弧形的幕向中间合拢
        const h = H / 2 * c;
        g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, h * .82); g.quadraticCurveTo(W / 2, h * 1.24, 0, h * .82); g.closePath(); g.fill();
        g.beginPath(); g.moveTo(0, H); g.lineTo(W, H); g.lineTo(W, H - h * .82); g.quadraticCurveTo(W / 2, H - h * 1.24, 0, H - h * .82); g.closePath(); g.fill();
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
        case 'jump': a.dy = -46 * s * Math.abs(Math.sin(p * Math.PI * 2)) * (1 - p * .3); break;          // 蹦两下
        case 'sway': a.dx = 26 * s * Math.sin(p * Math.PI * 4) * fade; a.rot = .035 * s * Math.sin(p * Math.PI * 4) * fade; break;
        case 'tremble': a.dx = (seeded(lt, 21) - .5) * 9 * s; a.dy = (seeded(lt, 22) - .5) * 6 * s; break;
        case 'hit': a.dx = -70 * s * Math.exp(-5 * p) * Math.cos(9 * p) * Math.min(1, p / .05); a.rot = -.05 * s * Math.exp(-4 * p); break;
        case 'nod': a.dy = 16 * s * Math.abs(Math.sin(p * Math.PI * 3)) * fade; break;
        case 'tilt': a.rot = .14 * s * Math.sin(p * Math.PI); break;
        case 'lean': a.scale = 1 + .07 * s * Math.sin(p * Math.PI); a.dy = 14 * s * Math.sin(p * Math.PI); break;
        case 'pop': a.scale = 1 + .2 * s * Math.sin(p * Math.PI) * (1 - p); break;
        case 'zoom': a.scale = 1 + .55 * s * Math.min(1, p * 4) * (1 - smooth(p, .72, 1)); break;
        case 'flash': a.flash = Math.sin(p * Math.PI)*num(c.params.opacity,1); break;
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
    const key = line + ':' + src;
    let rec = videos.get(key);
    if (rec) {videos.delete(key);videos.set(key,rec);return rec;}
    const el = document.createElement('video');
    el.preload = 'auto'; el.playsInline = true; el.loop = false;
    el.muted = true;
    el.addEventListener('loadedmetadata', () => { rec.ready = true; dirty = true; });
    el.addEventListener('error', () => { rec.error = true; dirty = true; });
    el.addEventListener('canplay', () => { dirty = true; });
    rec = { el, ready: false, error: false, src };
    videos.set(key, rec);
    if (src === '@builtin/impact.webm') {
      impactURL().then(url => {
        if (videos.get(key) === rec) el.src = url;
      }).catch(() => { rec.error = true; dirty = true; });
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
    const rate = clamp(num(P.rate, 1), .25, 4);
    const end = Math.max(0, dur - .025);
    const from = clamp(num(P.in, 0), 0, end);
    const elapsed = (lt + .5) * rate / fps;
    const at = from + (P.loop === '1' && dur > from ? elapsed % (dur - from) : Math.min(elapsed, end - from));
    const playbackRate = clamp(rate * (MW.S.playing && !MW.Composer?.active ? MW.S.speed || 1 : 1), .125, 8);
    if (el.playbackRate !== playbackRate) el.playbackRate = playbackRate;
    const vol = MW.S.sound ? MW.S.volume * num(P.volume, 80) / 100 : 0;
    if (vol > 0) { Sound.routeElement(el); el.muted = false; el.volume = clamp(vol, 0, 1); } else { el.muted = true; }
    const drift = Math.abs((el.currentTime || 0) - at);
    // 视频跳到某一帧要花点时间，跳完得重画一次（拖进度条时才不会停在上一帧）
    const seek = (time) => {
      if (!el.seeking) el.addEventListener('seeked', () => { dirty = true; }, { once: true });
      el.currentTime = time;
    };
    if(offline){
      rec.movieAudio={url:el.src,src:rec.src,from,rate,loop:P.loop==='1',volume:clamp(num(P.volume,80)/100,0,1),elapsed:lt*rate/fps};
      if(drift>.0005&&!el.seeking)seek(at);
      return;
    }
    if (playing && at < end) {
      if (el.paused) { seek(at); el.play().catch(() => {}); }
      else if (drift > .2) seek(at);
    } else {
      if (!el.paused) el.pause();
      if (drift > .04) seek(at);
    }
  }
  function releaseVideos() {
    videos.forEach((rec) => { if (!usedVideos.has(rec) && !rec.el.paused) rec.el.pause(); });
    // 长稿的每段合成都有独立的音视频时钟，勿让已经移出播放区的解码器一直常驻。
    if(videos.size>16)for(const [key,rec] of videos){
      if(videos.size<=16)break;
      if(usedVideos.has(rec)||lastUsedVideos.has(rec))continue;
      rec.el.pause();rec.el.removeAttribute('src');rec.el.load();rec.frame=null;videos.delete(key);
    }
    lastUsedVideos = usedVideos;
    usedVideos = new Set();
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
  }
  function videoLayer(g, live, t, layer) {
    const playing = !!MW.S.playing;
    for (const cu of live) {
      if (cu.c.kind !== 'video' || !cu.c.params || !cu.c.params.src) continue;
      const P = cu.c.params;
      // 背景视频画在立绘后面；整屏播放和画中画画在立绘前面
      const want = P.mode === 'bg' || (P.mode === 'insert' && P.layer === 'back') ? 'back' : 'front';
      if (want !== layer) continue;
      const rec = getVideo(P.src, cu.c.line);
      syncVideo(rec, cu.c, cu.lt, playing);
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
      if (P.mode === 'bg' || P.mode === 'play') {        // 铺满画面
        const s = Math.max(W / vw, H / vh);
        const dw = vw * s, dh = vh * s;
        g.save(); g.globalAlpha = clamp(num(P.alpha, 100) / 100, 0, 1); g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh); g.restore();
      } else {
        const s = num(P.scale, .4), dw = vw * s, dh = vh * s;
        const x = num(P.x, W - 490), y = num(P.y, 330);
        g.save();
        g.globalAlpha = clamp(num(P.alpha, 100) / 100, 0, 1);
        g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 30;
        g.drawImage(img, x - dw / 2, y - dh / 2, dw, dh);
        g.shadowBlur = 0; g.strokeStyle = 'rgba(237,231,218,.35)'; g.lineWidth = 3; g.strokeRect(x - dw / 2, y - dh / 2, dw, dh);
        g.restore();
      }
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
    g.globalAlpha = clamp(alpha, 0, 1);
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
    const amp=(cam.shake||0)+(scene.shake||0)*(1-age);
    const sx=dir!=='y'?Math.sin(t*1.7)*amp:0,sy=dir!=='x'?Math.cos(t*2.3)*amp*.7:0;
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
    return {seg,t,replay,primary,arranged,mattes,bubbles,rig,world,inverse:world.inverse(),camera,pulse,beat,plans,overlays,covered,exposed};
  }

  // 常驻的全屏框饰不是角色。按 AmS 相对于人物的层序画一次，不随镜头、避让和跟拍缩放。
  function paintMattes(g,items,matrix,behind,prevScene=null,progress=1){
    if(!items.length)return;
    const z=MW.S.doc?.config?.zorder||[],am=z.indexOf('Am1'),ams=z.indexOf('AmS');
    if(behind!==(ams>=0&&am>=0&&ams<am))return;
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
    const {rig,arranged,primary,bubbles,camera}=frame,t0=seg.stmtStart??seg.start;
    const screenMatrix=g.getTransform();
    if(main)rigView=frame;
    g.save();g.setTransform(screenMatrix.multiply(camera));

    if(rig){g.save();g.transform(rig.bz,0,0,rig.bz,rig.bx,rig.by);}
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

    // 背景（转场叠化；透明通道出片且无背景时不涂黑底）
    if (prevScene && transP < 1 && prevScene.background && scene.background && prevScene.background.key !== scene.background.key) {
      paint(prevScene.background, prevSeg);
      g.globalAlpha = transP;
      paint(scene.background, seg);
      g.globalAlpha = 1;
    } else if (scene.background) {
      paint(scene.background, seg);
    } else if (!fx?.transparent) {
      g.fillStyle = '#050607'; g.fillRect(0, 0, W, H);
    }

    // 立绘后面的视频和粒子
    videoLayer(g, live, t, 'back');
    const worldMatrix=g.getTransform();
    drawParticles(g, live, t, 'back', pal,screenMatrix,worldMatrix);

    drawWeather(g, scene.weather, t, pal);

    if(rig){g.restore();g.save();g.transform(rig.z,0,0,rig.z,rig.tx,rig.ty);}
    const fixed=frame.beat===1?screenMatrix:screenMatrix.multiply(frame.pulse.inverse());
    const z=MW.S.doc?.config?.zorder||[];
    const zIdx=(k,def)=>{const i=z.indexOf(k);return i>=0?i:def;};
    const iAm=Math.max(zIdx('Am1',4),zIdx('Am2',3),zIdx('Am3',2));
    const iBbS=zIdx('BbS',5), iBb=zIdx('Bb',6), iAmS=zIdx('AmS',7);
    paintMattes(g,frame.mattes,fixed,true,prevScene,transP);
    if(!suppressText&&iBbS<iAm){
      g.save();g.setTransform(fixed);
      bubbles.filter(b=>b.persistent).forEach(b=>drawBubble(g,b,seg,pal,t));
      g.restore();
    }
    const speakers=seg.dialogue?.speakers||[];
    arranged.forEach((sp) => {
      const iv = MW.FrameLayout.ivState ? MW.FrameLayout.ivState(sp, t) : { alphaMul: 1, dim: 1, blur: 0, portrait: sp.portrait };
      let alpha = sp.alpha * iv.alphaMul;
      const ivManages = !!(sp.interactive && (sp.interactive.enterDur > 0 || sp.interactive.role === 'exiting'));
      if (!ivManages && prevScene && transP < 1) {
        const inPrev = (prevScene.sprites || []).some((p) => p.name === sp.name && p.portrait === (iv.portrait || sp.portrait));
        if (!inPrev) alpha *= transP;
      }
      const featured=sp.interactive ? sp.interactive.role==='active' : (speakers.length>1 && speakers.some(s=>s.name===sp.name) ? sp.name===primary : sp.primary);
      const soft=rig?.soften(sp.name);
      g.save();g.setTransform(g.getTransform().multiply(sp.local));
      const filters = [];
      const totalBlur = (soft || 0) + (iv.blur || 0);
      if (totalBlur > 0.05) filters.push(`blur(${totalBlur.toFixed(1)}px)`);
      if (iv.dim < 0.995) filters.push(`brightness(${iv.dim.toFixed(3)})`);
      if (filters.length) g.filter = filters.join(' ');
      drawSprite(g, { ...sp, portrait: iv.portrait || sp.portrait, alpha, primary:featured }, pal, t, seg.line, seg.line === MW.S.selection.line, sp.act, seg.stmtStart ?? seg.start);
      g.restore();
    });
    for(const sp of arranged)if(sp.act?.emo){
      const b=sp.moving;drawEmo(g,sp.act.emo,b.x+b.w*.8,b.y+20,pal);
    }
    (scene.props || []).forEach((p) => drawProp(g, p, pal));

    if(rig)g.restore();
    g.setTransform(fixed); // 气泡与界面层按 config.zorder 叠放，不随镜头移出画面
    const drawFrontMattes=()=>paintMattes(g,frame.mattes,fixed,false,prevScene,transP);
    const drawBbs=()=>!suppressText&&bubbles.filter(b=>b.persistent).forEach(b=>drawBubble(g,b,seg,pal,t));
    const drawBb=()=>!suppressText&&bubbles.filter(b=>!b.persistent).forEach(b=>drawBubble(g,b,seg,pal,t));
    const matteAfterBb=iAmS>Math.max(iBbS>=iAm?iBbS:-1,iBb);
    if(!matteAfterBb)drawFrontMattes();
    if(iBbS>=iAm&&iBbS<=iBb){drawBbs();drawBb();}
    else{drawBb();if(iBbS>=iAm)drawBbs();}
    if(matteAfterBb)drawFrontMattes();

    if(frame.replay.length)drawReplay(g,scene,t,frame.replay);
    if (scene.title) { if (!drawTitleFx(g, scene, seg, t, pal)) drawTitle(g, scene.title, t, seg, pal); }

    // 额外一次性效果
    if (scene.flash > 0) {
      const k = 1 - clamp((t - t0) / 14, 0, 1);
      const c = scene.flashColor || '#fff8eb';
      g.globalAlpha = clamp(scene.flash * k, 0, 1);
      g.fillStyle = c; g.fillRect(-W, -H, W * 3, H * 3);
      g.globalAlpha = 1;
    }
    g.restore();

    // 天气的前景雨/雪再叠一层（增强纵深）
    g.save(); g.globalAlpha = .5;
    drawWeather(g, { rain: (scene.weather.rain || 0) * .6, snow: (scene.weather.snow || 0) * .5 }, t + 40, pal);
    g.restore();

    // 暗角：仅在工程显式设置 vignette 时叠加；回声工坊默认没有暗角，透明底场景保持全透明。
    const bgKeyNow = String(scene.background?.key || '').toLowerCase();
    const transparentBg = !scene.background || ['empty', 'none', 'na', 'transparent'].includes(bgKeyNow);
    if ((scene.vignette || 0) > 0 && !transparentBg) {
      const vg = g.createRadialGradient(W / 2, H / 2, H * .35, W / 2, H / 2, H * .9);
      vg.addColorStop(0, 'transparent'); vg.addColorStop(1, `rgba(0,0,0,${clamp((scene.vignette || 0) * .4, 0, .8)})`);
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
    }
    if ((scene.dim || 0) > 0) { g.fillStyle = `rgba(0,0,0,${clamp(scene.dim, 0, .9)})`; g.fillRect(0, 0, W, H); }

    // 立绘前面的视频和粒子
    videoLayer(g, live, t, 'front');
    drawParticles(g, live, t, 'front', pal,screenMatrix,worldMatrix);
    return frame;
  }

  function gradeFilter(grade, pal) {
    switch (grade) {
      case 'cold': return 'saturate(.72) contrast(1.08) brightness(.94) hue-rotate(-8deg)';
      case 'warm': return 'saturate(1.1) sepia(.12) brightness(1.02)';
      case 'noir': return 'grayscale(1) contrast(1.16) brightness(.92)';
      case 'bleach': return 'saturate(.38) contrast(1.22) brightness(1.07)';
      case 'sepia': return 'sepia(.55) saturate(.8) brightness(.94)';
      case 'night': return 'saturate(.8) brightness(.78) contrast(1.1) hue-rotate(18deg) sepia(.22)';
      case 'sunset': return 'saturate(1.25) sepia(.28) brightness(.98) hue-rotate(-12deg) contrast(1.05)';
      case 'pastel': return 'saturate(.78) brightness(1.1) contrast(.92)';
      case 'vivid': return 'saturate(1.55) contrast(1.12)';
      case 'horror': return 'saturate(.5) contrast(1.28) brightness(.84) hue-rotate(-14deg)';
      default: return 'none';
    }
  }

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
    const S=MW.S,saved={doc:S.doc,tl:S.tl,time:S.time,playing:S.playing,view:S.view},savedCtx=ctx,oldSeg=lastSeg;
    try{
      proofing=true;suppressText=withoutText;transparentMode=!!opts.transparent;
      Object.assign(S,{doc,tl:timeline,time:t,playing:offline,view:{...S.view,grid:false,safe:false,subtitles:false}});
      ctx=dest.getContext('2d',{alpha:transparentMode});draw(t);
    }finally{ctx=savedCtx;lastSeg=oldSeg;proofing=false;suppressText=false;transparentMode=false;Object.assign(S,saved);}
  }
  function draw(t) {
    if (!ctx) return;
    const S = MW.S;
    const isTransparent = transparentMode && proofing;
    const destCanvas = ctx.canvas;
    let rw, rh;
    if (proofing && destCanvas) {
      rw = destCanvas.width || W; rh = destCanvas.height || H;
    } else {
      const sc = targetScale();
      rw = Math.round(W * sc); rh = Math.round(H * sc);
      if (canvas.width !== rw || canvas.height !== rh) { canvas.width = rw; canvas.height = rh; }
    }
    const rScale = rw / W;
    renderScale = rScale;
    if (buf.width !== rw || buf.height !== rh) { buf.width = rw; buf.height = rh; }
    if (abuf && (abuf.width !== rw || abuf.height !== rh)) {
      abuf.width = rw; abuf.height = rh; tbuf.width = rw; tbuf.height = rh; mbuf.width = rw; mbuf.height = rh;
    }
    ctx.save();
    ctx.setTransform(rScale, 0, 0, rScale, 0, 0);
    if (isTransparent) ctx.clearRect(0, 0, W, H);
    else { ctx.fillStyle = '#050506'; ctx.fillRect(0, 0, W, H); }
    const seg = MW.segAt(t);
    if (!seg || !S.tl) {
      if (!isTransparent) {
        const pal = look();
        paintVoid(ctx, t, pal, '');
        ctx.font = '500 44px "Songti SC",serif'; ctx.fillStyle = 'rgba(237,231,218,.5)'; ctx.textAlign = 'center';
        ctx.fillText('舞台就绪', W / 2, H / 2 - 10);
        ctx.font = '400 18px "PingFang SC",sans-serif'; ctx.fillStyle = 'rgba(237,231,218,.28)';
        ctx.fillText('在下方写第一句台词，画面会立刻出现', W / 2, H / 2 + 36);
      }
      ctx.restore();
      updateBadges(null, t);
      releaseVideos();
      if (!proofing && ctx.canvas === canvas) MW.emit('stage-drawn', t);
      return;
    }
    const pal = LOOKS[seg.scene.style] || look();
    const scene = seg.scene;
    const live = liveCues(seg, t);

    const tr = seg.transition;
    const transStart = seg.transStart ?? seg.start;
    const transP = !stillLine(seg,t) && tr && tr.frames > 0 ? clamp((t - transStart) / tr.frames, 0, 1) : 1;
    const fromSeg = seg.transFrom != null ? S.tl.segments[seg.transFrom] : (S.tl.segments[seg.index - 1] || null);
    // 摸工坊的 22 种转场：出发画面和到达画面各画一张，再按转场方式合成
    const fancy = tr && tr.effect && transP < 1 && fromSeg && fromSeg.scene;

    bctx.save();
    bctx.setTransform(rScale, 0, 0, rScale, 0, 0);
    if (isTransparent) bctx.clearRect(0, 0, W, H);
    else { bctx.fillStyle = '#050607'; bctx.fillRect(0, 0, W, H); }
    const frame=drawScene(bctx, scene, seg, t, pal, fancy ? null : (fromSeg ? fromSeg.scene : null), fromSeg, transP, { live, transparent: isTransparent });
    bctx.restore();
    if (fancy) {
      aux();
      actx.save();
      actx.setTransform(rScale, 0, 0, rScale, 0, 0);
      if (isTransparent) actx.clearRect(0, 0, W, H);
      else { actx.fillStyle = '#050607'; actx.fillRect(0, 0, W, H); }
      drawScene(actx, fromSeg.scene, fromSeg, t, pal, null, null, 1, { transparent: isTransparent });
      actx.restore();
    }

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

    drawLens(ctx, scene, t, seg);
    for (const cu of live) if (cu.c.kind === 'fx') drawFxShot(ctx, cu.c, cu.p, cu.lt, t, scene);

    const dialogueStyle=MW.DialogDesign?.current();
    if(!suppressText&&dialogueStyle&&seg.dialogue){
      const ms=stillLine(seg,t)?Infinity:(t-(seg.stmtStart??seg.start))*1000/Math.max(1,S.tl.fps);
      MW.DialogDesign.paint(ctx,dialogueStyle,seg.dialogue,ms);
    }
    // 幕布盖在画面最上面（字幕除外）
    drawCurtain(ctx, curtainAt(scene, live));

    for(const [item,plan] of frame.plans)MW.SceneEngine.playCue(ctx,item,S.playing,plan);
    // 字幕烧录
    if (!suppressText && S.view.subtitles && seg.dialogue && seg.dialogue.text) {
      drawSubtitle(ctx, seg, t, pal);
    }
    // 构图辅助
    if (S.view.grid) drawGrid(ctx);
    if (S.view.safe) drawSafe(ctx);
    ctx.restore();
    updateBadges(seg, t);
    lastSeg = seg;
    releaseVideos();
    if (!proofing && ctx.canvas === canvas) MW.emit('stage-drawn', t);
  }

  function lensFilterString(scene) {
    const lens = scene.lens || {};
    const grade = scene.grade && scene.grade !== 'none' ? scene.grade : ((scene.camera && scene.camera.grade) || 'none');
    const parts = [];
    const g = gradeFilter(grade, null);
    if (g !== 'none') parts.push(g);
    if (num(lens.blur, 0) > .01) parts.push(`blur(${(lens.blur * 10).toFixed(1)}px)`);
    if (num(lens.mono, 0) > .01) parts.push(`grayscale(${clamp(lens.mono, 0, 1).toFixed(2)})`);
    if (num(lens.invert, 0) > .01) parts.push(`invert(${clamp(lens.invert, 0, 1).toFixed(2)})`);
    if (num(lens.pixel, 0) > .01) parts.push(`blur(${(lens.pixel * 2.2).toFixed(1)}px)`);
    return parts.length ? parts.join(' ') : 'none';
  }

  function drawSubtitle(g, seg, t, pal) {
    const text = MW.plain(seg.dialogue.text || '');
    if (!text) return;
    g.save();
    const size = 40;
    g.font = `400 ${size}px ${FONT_STACK}`;
    const maxW = W - 300;
    const lines = layoutText(g, MW.parseRich(seg.dialogue.text), size, maxW, 34);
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
  function updateBadges(seg, t) {
    if(proofing)return;
    const fallback = (MW.S.source && MW.S.source.episode) || (MW.S.doc && MW.S.doc.meta.name) || '—';
    const tm = MW.$('#badgeTime'); if (tm) tm.textContent = fmtTime(t, MW.S.tl ? MW.S.tl.fps : 30);
    const prefs=MW.Preferences.current, fps=MW.$('#badgeFps'), bar=MW.$('#replayProgress');
    if(fps){
      const now=performance.now();
      if(!MW.S.playing){sampleStart=updates=measured=0;}
      else if(!sampleStart)sampleStart=now;
      else if(++updates && now-sampleStart>=600){measured=Math.round(updates*1000/(now-sampleStart));sampleStart=now;updates=0;}
      fps.parentElement.hidden=!prefs.showFps;
      fps.textContent=measured||MW.S.tl?.fps||30;
      fps.parentElement.title=measured?'舞台实际刷新次数 / 秒':'工程帧率';
    }
    if(bar){bar.hidden=prefs.progress==='hide';bar.dataset.style=prefs.progress;
      bar.style.transform=`scaleX(${clamp(t/Math.max(1,(MW.S.tl?.totalFrames||1)-1),0,1)})`;}

    const crumb = MW.$('#crumbChapter'); if (crumb) crumb.textContent = (seg && seg.chapter) || fallback;
    const lab = MW.$('#crumbLabel'); if (lab) lab.textContent = crumbLabel(seg);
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
    const shot=MW.Rig?.get(seg.line)?.shot;
    const key = (MW.S.doc?.config?.zorder||[]).join(',')+'|'+(shot?JSON.stringify(shot):'')+seg.line + '|' + (seg.scene.background ? seg.scene.background.key : '') + '|' + w + 'x' + h + '|' + (seg.scene.sprites || []).map(s=>[s.portrait,s.x,s.y,s.scale,s.alpha,s.fit,s.persistent].join(':')).join(',');
    if (thumbCache.has(key)) return thumbCache.get(key);
    const c = makeCanvas(w, h);
    const g = c.getContext('2d');
    const pal = LOOKS[seg.scene.style] || look();
    g.save(); g.scale(w / W, h / H);
    const t=(seg.stmtEnd??seg.end)-1;
    const rig=shot&&MW.Rig.frame(seg,t,liveCues(seg,t));
    if(rig){g.save();g.transform(rig.bz,0,0,rig.bz,rig.bx,rig.by);}
    if (seg.scene.background) paintBg(g, seg.scene.background, 0, pal, seg);
    else { g.fillStyle = '#07080a'; g.fillRect(0, 0, W, H); }
    if(rig){g.restore();g.save();g.transform(rig.z,0,0,rig.z,rig.tx,rig.ty);}
    const mattes=MW.FrameLayout.mattes(seg.scene),fixed=new DOMMatrix([w/W,0,0,h/H,0,0]);
    paintMattes(g,mattes,fixed,true);
    MW.FrameLayout.actors(seg.scene).forEach((sp) => {
      const img = sp.portrait ? portraitImg(sp.portrait, sp.color || pal.accent) : null;
      g.globalAlpha = clamp(sp.alpha / 100, 0, 1);
      if (img) {
        if (sp.fit === 'natural') {
          const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
          g.drawImage(img, sp.x, sp.y, iw * (sp.scale || 1), ih * (sp.scale || 1));
        } else {
          const hh = 1000 * (sp.scale || 1), ww = hh * (img.width / img.height);
          g.drawImage(img, sp.x - ww / 2, sp.y - hh, ww, hh);
        }
      } else {
        const {w,h} = sp.box;
        g.fillStyle = (sp.color || pal.accent) + '33';
        g.fillRect(sp.x - (sp.fit === 'natural' ? 0 : w / 2), sp.y - (sp.fit === 'natural' ? 0 : h), w, h);
      }
      g.globalAlpha = 1;
    });
    if(rig)g.restore();
    paintMattes(g,mattes,fixed,false);
    // 气泡色块
    const b = visibleBubbles(seg)[0];
    if (b) {
      g.fillStyle = b.caption ? 'rgba(8,10,14,.6)' : b.color;
      g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, 16); g.fill();
    }
    g.restore();
    thumbCache.set(key, c);
    if (thumbCache.size > 200) thumbCache.delete(thumbCache.keys().next().value);
    return c;
  }

  /* ---------------- 交互：选中 / 拖立绘 / 拖气泡 ---------------- */
  function stagePoint(e) {
    const r = shell.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H, rect: r };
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

  function bindStage() {
    shell.addEventListener('pointerdown', (e) => {
      const p = stagePoint(e);
      const hit = hitTest(p.x, p.y);
      if (!hit) return;
      MW.pause();
      MW.selectLine(hit.seg.line, { seek: false });
      if (hit.kind === 'sprite' || hit.kind === 'bubble') {
        e.preventDefault();
        shell.setPointerCapture(e.pointerId);
        const target = hit.sprite || hit.bubble;
        drag = { ...hit, target, originX: target.x, originY: target.y, startX: p.x, startY: p.y, moved: false, id: e.pointerId };
        shell.style.cursor = 'grabbing';
      } else {
        shell.style.cursor = 'default';
      }
    });
    shell.addEventListener('pointermove', (e) => {
      if (!drag) {
        const p = stagePoint(e);
        const hit = hitTest(p.x, p.y);
        shell.style.cursor = hit && hit.kind !== 'stage' ? 'grab' : 'default';
        return;
      }
      const p = stagePoint(e);
      const dx = p.x - drag.startX, dy = p.y - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      const scene = MW.segAt(MW.S.time)?.scene;
      if (!scene) return;
      // 只移动命中的对象；写回交给 pointerup，取消拖动则复原。
      const step=drag.view?drag.view.inverse.transformPoint({x:dx,y:dy,w:0}):{x:dx,y:dy};
      drag.target.x += step.x; drag.target.y += step.y;
      drag.startX = p.x; drag.startY = p.y;
      draw(MW.S.time);
      ctx.save();
      if (drag.kind === 'sprite') {
        const sprite=rigView?.arranged.find(s=>s.source===drag.target);
        if(sprite)ctx.setTransform(sprite.screen);
        const b=sprite?.box;
        ctx.strokeStyle='rgba(100,177,255,.9)';ctx.setLineDash([4,4]);
        if(b)ctx.strokeRect(b.x,b.y,b.w,b.h);
      } else if (drag.kind === 'bubble') {
        const b = rigView?.bubbles.find(b=>b.source===drag.bubble);
        if (b) { ctx.strokeStyle = 'rgba(228,180,95,.6)'; ctx.setLineDash([4, 4]); ctx.strokeRect(b.x, b.y, b.w, b.h); }
      }
      ctx.setLineDash([]); ctx.restore();
    });
    shell.addEventListener('pointerup', async (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      shell.style.cursor = 'default';
      try { shell.releasePointerCapture(e.pointerId); } catch (_) {}
      if (!d.moved) return;
      const { x, y } = d.target;
      d.target.x = d.originX; d.target.y = d.originY; dirty = true;
      if (d.kind === 'sprite') {
        if (d.sprite.primary && MW.PosState?.get(d.seg.line).line) {
          MW.toast('这句用了固定站位，请先在站位格再点一次取消，再拖动立绘', 'warn'); return;
        }
        await moveSprite(d.sprite, x, y);
      } else await moveBubble(d.bubble.media, x, y);
    });
    shell.addEventListener('pointercancel', () => {
      if (drag) { drag.target.x = drag.originX; drag.target.y = drag.originY; dirty = true; }
      drag = null; shell.style.cursor = 'default';
    });
    shell.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((MW.S.view.zoom || 1) * (e.deltaY > 0 ? 0.92 : 1.08));
    }, { passive: false });
  }

  async function moveSprite(sprite, x, y) {
    const name = sprite.name;
    const mediaName = MW.charInfo(name, sprite.expression)?.animation ||
      (MW.S.summary.mediaByType?.Animation?.includes(name) ? name : '');
    if (!mediaName || mediaName === 'NA') { MW.toast('这个角色没有立绘媒体，无法拖位', 'warn'); return; }
    const re = new RegExp('(^[ \\t]*' + escapeRe(mediaName) + '\\s*=.*?\\bpos\\s*=\\s*)\\([^)]*\\)', 'm');
    if (!re.test(MW.S.doc.media)) { MW.toast('媒体定义里没有 pos 参数', 'warn'); return; }
    MW.mark('移动立绘');
    MW.S.doc.media = MW.S.doc.media.replace(re, `$1(${Math.round(x)},${Math.round(y)})`);
    MW.S.ui.dirty = true;
    await MW.compileNow();
    MW.toast(`「${name}」已移到 (${Math.round(x)}, ${Math.round(y)})`);
  }
  async function moveBubble(media, x, y) {
    if (!media) return;
    const re = new RegExp('(^[ \\t]*' + escapeRe(media) + '\\s*=.*?\\bpos\\s*=\\s*)\\([^)]*\\)', 'm');
    if (!re.test(MW.S.doc.media)) { MW.toast('这个气泡没有 pos 参数', 'warn'); return; }
    MW.mark('移动气泡');
    MW.S.doc.media = MW.S.doc.media.replace(re, `$1(${Math.round(x)},${Math.round(y)})`);
    MW.S.ui.dirty = true;
    await MW.compileNow();
    MW.toast('气泡位置已更新');
  }
  const escapeRe = MW.escapeRe;

  /* ---------------- 声音：真实素材优先，演示音兜底 ---------------- */
  const Sound = (() => {
    let ac = null, master = null, bgmNodes = [], currentBgm = null, currentUrl = '';
    let bgmAudio = null;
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
      if (MW.isFilePath(raw) || /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(raw))return MW.assetURL(raw);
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
    function setVolume(v) {
      if (master) master.gain.value = v * 0.55;
      if (bgmAudio) bgmAudio.volume = clamp(v * 0.9, 0, 1);
    }
    function stopBgm() {
      if (bgmAudio) { try { bgmAudio.pause(); } catch (e) {} bgmAudio = null; }
      bgmNodes.forEach((n) => { try { n.stop ? n.stop() : n.disconnect(); } catch (e) {} });
      bgmNodes = []; currentBgm = null; currentUrl = '';
    }
    function startBgm(name) {
      stopBgm();
      currentBgm = name;
      if(silent(name))return;
      const url = assetURLFor(name);
      if (url) {
        currentUrl = url;
        bgmAudio = new Audio(url);
        bgmAudio.loop = true;bgmAudio.playbackRate=playingRate();
        bgmAudio.crossOrigin = 'anonymous';
        bgmAudio.volume = clamp(MW.S.volume * 0.9, 0, 1);
        routeElement(bgmAudio);
        if (MW.S.playing && MW.S.sound) bgmAudio.play().catch(() => {});
        return;
      }
      if(MW.echoCast())return;  // 真实工程未找到音乐时不凭空添加嗡鸣。
      // 演示素材：合成氛围垫
      const a = ensure(); if (!a) return;
      const roots = { '音乐_雪夜': 146.83, '音乐_弦乐': 110.0, 'bgm:snow': 146.83, 'bgm:tension': 110.0 };
      const root = roots[name] || 130.81;
      const filter = a.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 520; filter.Q.value = .7;
      const g = a.createGain(); g.gain.value = 0; g.gain.linearRampToValueAtTime(0.11, a.currentTime + 1.6);
      filter.connect(g); g.connect(master);
      [1, 1.5, 2.01].forEach((m, i) => {
        const o = a.createOscillator(); o.type = i === 0 ? 'sawtooth' : 'triangle'; o.frequency.value = root * m; o.detune.value = i * 4 - 4;
        const lfo = a.createOscillator(); lfo.frequency.value = 0.06 + i * 0.03;
        const lg = a.createGain(); lg.gain.value = 2.2; lfo.connect(lg); lg.connect(o.detune); lfo.start();
        o.connect(filter); o.start(); bgmNodes.push(o, lfo);
      });
      bgmNodes.push(g);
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
        a.crossOrigin='anonymous';a.volume=clamp(MW.S.volume,0,1);a.playbackRate=playingRate();
        routeElement(a);voices.push(a);
        const release=()=>{voices=voices.filter(x=>x!==a);};
        a.onended=a.onerror=release;
        if(offset>.07)a.currentTime=offset;
        a.play().catch(e=>{if(e.name!=='AbortError')release();});
      } catch { /* 无法解码的录音不应变成提示音 */ }
    }
    function stopVoices(){
      for(const a of voices){a.onended=a.onerror=null;a.pause();a.removeAttribute('src');a.load();}
      voices=[];delayed=[];cancelSpeak();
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
    function tracks(seg){
      const cues=MW.parseLine(seg.raw||MW.getLine(seg.line)).sounds||[];
      const pending=cues.map(raw=>{const [name,hint='']=raw.split(';');return {name:cleanName(name),hint:hint.trim()};});
      return (seg.scene.sfx||[]).filter(name=>!silent(name)).map(name=>{
        const i=pending.findIndex(s=>s.name===cleanName(name)), hint=i<0?'':pending.splice(i,1)[0].hint;
        // 「;*」标记的是配音时长，「;数字」是音效进入的帧数。普通音效不应让 TTS 失声。
        const voice=hint.startsWith('*')||/^(?:@?voice[:/]|@\/(?:voice|convert)\/)/i.test(cleanName(name));
        return {name,voice,seconds:voice&&/^\*\d+(?:\.\d+)?$/.test(hint)?Number(hint.slice(1)):0,delay:/^\d+$/.test(hint)?Number(hint):0};
      });
    }
    function onSegment(seg){
      const {S}=MW;
      if(!S.playing||!S.sound||!seg)return;
      const frame=S.time,fps=S.tl?.fps||30,start=seg.stmtStart??seg.start;
      const jumped=lastFrame>=0&&(frame<lastFrame-.1||frame-lastFrame>Math.max(6,fps*.24*playingRate()));
      if(!current||current.line!==seg.line||current.start!==start||current.doc!==S.doc||current.raw!==seg.raw||jumped){
        stopVoices();current={line:seg.line,start,doc:S.doc,raw:seg.raw};
        const music=seg.scene.music;
        if(music!==currentBgm){if(music)startBgm(music);else stopBgm();}
        delayed=tracks(seg);
        if(S.tts&&seg.dialogue&&!scriptSkipsSpeech()&&!delayed.some(x=>x.voice&&assetURLFor(x.name)))speakDialogue(seg.dialogue);
      }
      if(delayed.length)delayed=delayed.filter(c=>{
        const delta=frame-start-c.delay;
        if(delta<0)return true;
        sfx(c.name,delta/fps);return false;
      });
      lastFrame=frame;
      const speed=playingRate();
      if(playbackRate!==speed){playbackRate=speed;if(bgmAudio)bgmAudio.playbackRate=speed;for(const a of voices)a.playbackRate=speed;}
    }
    function setPlaying(playing){
      const {S}=MW;
      if(!playing||!S.sound){
        bgmAudio?.pause();if(bgmNodes.length)stopBgm();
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
        if(seg?.scene.music&&!currentBgm)startBgm(seg.scene.music);
        else if(bgmAudio?.paused)bgmAudio.play().catch(()=>{});
      }
      onSegment(seg);
    }
    function restart(){
      current=null;lastFrame=-1;stopVoices();stopBgm();
    }
    MW.on('project', restart);
    MW.on('doc', () => { if (currentUtter && scriptSkipsSpeech()) cancelSpeak(); });
    return { tracks, assetURLFor, routeElement, unlock, setVolume, startBgm, stopBgm, onSegment, ensure, setPlaying, restart, sfx, audioStream, speak, speakDialogue, cancelSpeak, scriptSkipsSpeech };
  })();
  MW.StageSound = Sound;

  let proofFrameBuf = null;

  MW.Stage = {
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
      const frame = span > 0.2 ? Math.min(s1 - 0.05, s0 + Math.min(18, span * 0.6)) : s0;
      return { seg, frame, exact: seg.line === n };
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
          if (ev.key === 'Escape' && !box.hidden) MW.Stage.hideLinePreview();
        });
      }
      const n = Math.max(1, Number(lineNo) || 1);
      const info = MW.Stage.resolveLineFrame(n);
      const fps = MW.S.tl?.fps || 30;
      const text = MW.getLine ? MW.getLine(n) : '';
      const metaText = info.seg
        ? `${info.exact ? '' : `延续第 ${info.seg.line} 行 · `}帧 ${Math.round(info.frame)} · ${fmtTime(info.frame, fps)}`
        : '暂无画面段';
      const pinned = opts.pinned !== false;
      box._previewState = { lineNo: n, frame: info.frame, pinned, onClose: opts.onClose || null };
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
      box.querySelectorAll('[data-lp]').forEach((btn) => {
        btn.onclick = async (ev) => {
          ev.stopPropagation();
          const act = btn.dataset.lp;
          if (act === 'close') { MW.Stage.hideLinePreview(); return; }
          MW.Stage.hideLinePreview();
          if (MW.S.mode === 'normal' && MW.setMode) await MW.setMode('pro');
          MW.selectLine?.(n, { seek: false });
          if (info.seg) MW.seekFrame?.(info.frame);
          if (act === 'play') MW.play?.();
        };
      });
      return box;
    },
    hideLinePreview() {
      const box = document.querySelector('#rglLinePreview');
      if (!box) return;
      const onClose = box._previewState?.onClose;
      box.hidden = true;
      box.classList.remove('pinned');
      box._previewState = null;
      if (typeof onClose === 'function') onClose();
    },
    compositeTools:{ease,look,getImage,paintBg,getVideo,syncVideo,keepFrame,releaseVideos,actFor,drawEmo,drawTitleFx,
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
    invalidate: () => { dirty = true; },
    get dirty() { return dirty; },
    clearDirty: () => { dirty = false; },
    setZoom: (z) => setZoom(z),
    setFullRes: (on) => { forceFullRes = !!on; dirty = true; },
    screenshot: () => {
      forceFullRes = true;
      try {
        draw(MW.S.time);
        const url = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url; a.download = `moworkshop-frame-${Math.round(MW.S.time)}.png`; a.click();
        MW.toast('当前帧已导出 PNG');
      } finally {
        forceFullRes = false;
        dirty = true;
      }
    },
    prepare: preload,
    // 离线时不能使用预览的旧帧占位。素材解码、视频定位完成后才提交画面。
    async movieFrame(dest,t,opts={}){
      if(!offline)throw Error('仅供离线出片页');
      const S=MW.S;
      const seg=MW.segAt(t);
      const fps=S.tl?.fps||30;
      const waits=[];
      (seg?.scene?.sprites||[]).forEach(sp=>{
        if(sp.portrait){const wc=wildcardFrames(sp.portrait);if(wc?.loading)waits.push(wc.loading);}
        if(sp.spriteMeta){
          if(sp.spriteMeta.eye){const wc=wildcardFrames(sp.spriteMeta.eye);if(wc?.loading)waits.push(wc.loading);}
          if(sp.spriteMeta.mouth){const wc=wildcardFrames(sp.spriteMeta.mouth);if(wc?.loading)waits.push(wc.loading);}
          if(sp.spriteMeta.voiceAsset){const env=voiceEnvelope(sp.spriteMeta.voiceAsset,fps,sp.spriteMeta.tick||1);if(env?.loading)waits.push(env.loading);}
        }
        (sp.layers||[]).forEach(l=>{if(l.portrait){const wc=wildcardFrames(l.portrait);if(wc?.loading)waits.push(wc.loading);}});
      });
      if(waits.length)await Promise.all(waits);
      for(let pass=0;pass<5;pass++){
        frameImages.clear();proof(dest,S.doc,S.tl,t,false,opts);
        const pending=[...frameImages].map(k=>imgCache.get(k)).filter(r=>r&&!r.ready);
        const bad=[...lastUsedVideos].find(r=>r.error||r.el.error);
        if(bad)throw Error('无法解码音视频：'+bad.src+' '+(bad.el.error?.message||''));
        if(!pending.length&&[...lastUsedVideos].every(r=>r.ready&&!r.el.seeking&&r.el.readyState>=2&&r.movieAudio))return [...lastUsedVideos];
        await Promise.all(pending.map(async r=>{try{await r.img.decode();r.ready=true;}catch{throw Error('图片缺失或损坏：'+decodeURIComponent(r.url.split('path=').pop()));}}));
        await settle(12000);
      }
      const stalled=[...lastUsedVideos].filter(r=>!r.ready||r.el.seeking||r.el.readyState<2||!r.movieAudio);
      const names=(stalled.length?stalled:[...lastUsedVideos]).map(r=>r.src).slice(0,3);
      throw Error('素材定位超时，请检查：'+(names.join('、')||'当前帧的图片'));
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
