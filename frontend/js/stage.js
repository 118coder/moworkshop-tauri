/* 摸工坊 · 舞台渲染（Canvas 2D）
   目标：预览与出片共用同一份场景数据；所有绘制都在 1920×1080 逻辑坐标里完成。 */
(function () {
  'use strict';
  const MW = window.MW;
  const { clamp, esc, fmtTime } = MW;

  const W = 1920, H = 1080;
  let canvas, ctx, buf, bctx, shell, frameEl;
  let dirty = true;
  let images = new Map();     // 合成线稿缓存
  let rawImages = new Map();  // key -> HTMLImageElement（演示素材）
  let imgCache = new Map();   // url -> {img, ready}
  let procCache = new Map();  // 白底线稿处理结果
  let lastSeg = null, lastLine = -1;
  let drag = null;
  let thumbCache = new Map();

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
    ctx = canvas.getContext('2d', { alpha: false });
    shell = MW.$('#stageShell');
    frameEl = MW.$('#stageFrame');
    buf = makeCanvas(W, H);
    bctx = buf.getContext('2d', { alpha: false });
    new ResizeObserver(() => resize()).observe(frameEl);
    resize();
    bindStage();
    MW.on('tick', () => { dirty = true; });
    MW.on('compiled', () => { dirty = true; lastSeg = null; prepareVideos(); });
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

  function preload() {
    if (!MW.S.doc) return;
    // 只预热当前帧用到的素材，避免几十张 4K 图同时解码把渲染进程撑爆
    const seg = MW.segAt(MW.S.time);
    if (!seg) return;
    (seg.scene.sprites || []).forEach((sp) => { if (sp.portrait) getImage(sp.portrait); });
    if (seg.scene.background && seg.scene.background.key) getImage(seg.scene.background.key);
    (seg.scene.bubbles || []).forEach((b) => { if (b.image) getImage(b.image); });
  }

  /* ---------------- 素材加载 ---------------- */
  function getImage(key) {
    if (!key) return null;
    const url = MW.assetURL(key);
    let rec = imgCache.get(url);
    if (rec) return rec;
    rec = { img: new Image(), ready: false, url };
    rec.img.onload = () => { rec.ready = true; dirty = true; MW.emit('asset-loaded', url); };
    rec.img.onerror = () => { rec.error = true; };
    rec.img.src = url;
    imgCache.set(url, rec);
    return rec;
  }

  /** 立绘：真实路径直接原图；演示用的白底线稿做透明化处理 */
  function portraitImg(key, accent) {
    if (!key) return null;
    if (MW.isFilePath(key) || /\.(png|jpe?g|webp)$/i.test(key)) {
      const rec = getImage(key);
      return rec && rec.ready ? rec.img : null;
    }
    const rec = getImage(key);
    if (!rec || !rec.ready) return null;
    const ck = key + '|' + accent;
    if (!procCache.has(ck)) procCache.set(ck, processLineArt(rec.img, accent));
    return procCache.get(ck);
  }

  function processLineArt(img, accent) {
    const sw = img.naturalWidth, sh = img.naturalHeight;
    const scale = Math.min(1, 900 / sh);
    const c = makeCanvas(Math.round(sw * scale), Math.round(sh * scale));
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, c.width, c.height);
    try {
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const ar = parseInt(accent.slice(1, 3), 16) || 240;
      const ag = parseInt(accent.slice(3, 5), 16) || 235;
      const ab = parseInt(accent.slice(5, 7), 16) || 225;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], gg = d[i + 1], b = d[i + 2];
        const lum = 0.299 * r + 0.587 * gg + 0.114 * b;
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
        const sat = mx - mn;
        let a = clamp((246 - lum) * 2.2, 0, 255);
        if (lum < 90) a = 255;
        if (sat > 34 && lum < 220) { // 保留少量彩色（眼睛）
          d[i] = clamp(r * 1.1 + 20, 0, 255); d[i + 1] = gg; d[i + 2] = clamp(b * 1.15 + 15, 0, 255);
          d[i + 3] = Math.max(a, 190);
        } else {
          d[i] = clamp((230 + ar) / 2 + (255 - lum) * 0.08, 0, 255);
          d[i + 1] = clamp((220 + ag) / 2 + (255 - lum) * 0.08, 0, 255);
          d[i + 2] = clamp((210 + ab) / 2 + (255 - lum) * 0.08, 0, 255);
          d[i + 3] = a;
        }
      }
      g.putImageData(new ImageData(d, c.width, c.height), 0, 0);
    } catch (e) { /* 安全限制时退回原图 */ }
    return c;
  }

  function drawCover(g, img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const scale = Math.max(W / iw, H / ih);
    const w = iw * scale, h = ih * scale;
    g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  }

  /* ---------------- 背景绘制 ---------------- */
  function paintBg(g, key, t, pal, seg) {
    key = String(key || 'void');
    const k = key.replace(/^bg:/, '');
    g.save();
    if (MW.isFilePath(k) || /\.(png|jpe?g|webp)$/i.test(k)) {
      const rec = getImage(k);
      if (rec && rec.ready) {
        g.fillStyle = '#08090b'; g.fillRect(0, 0, W, H);
        drawCover(g, rec.img);
        // 让照片更好融入暗色画面
        const vg = g.createRadialGradient(W / 2, H / 2, H * .3, W / 2, H / 2, H * .95);
        vg.addColorStop(0, 'transparent'); vg.addColorStop(1, 'rgba(0,0,0,.42)');
        g.fillStyle = vg; g.fillRect(0, 0, W, H);
      } else {
        g.fillStyle = '#0b0d10'; g.fillRect(0, 0, W, H);
        g.font = '400 18px "PingFang SC",sans-serif'; g.fillStyle = 'rgba(237,231,218,.25)'; g.textAlign = 'center';
        g.fillText(rec && rec.error ? '素材读取失败' : '正在读取背景…', W / 2, H / 2);
      }
      g.restore();
      return;
    }
    switch (k) {
      case 'street': paintStreet(g, t, pal); break;
      case 'hall': paintHall(g, t, pal); break;
      case 'study': paintStudy(g, t, pal); break;
      case 'window': paintWindow(g, t, pal); break;
      case 'black': g.fillStyle = '#000'; g.fillRect(0, 0, W, H); break;
      case 'white': g.fillStyle = '#e9e4d8'; g.fillRect(0, 0, W, H); break;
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

  /* ---------------- 立绘 ---------------- */
  function drawSprite(g, sp, pal, t, primaryLine, isCurrent, act) {
    const alpha = clamp(sp.alpha, 0, 100) / 100;
    const natural = sp.fit === 'natural';
    const height = 1000 * (sp.scale || 1);
    const x = sp.x, y = sp.y;
    g.save();
    g.globalAlpha = alpha;
    if (act) {
      // 立绘小动作：绕着「图片中心 / 脚底」位移、缩放、旋转
      const img0 = sp.portrait ? portraitImg(sp.portrait, sp.color || pal.accent) : null;
      const iw = img0 ? (natural ? (img0.naturalWidth || img0.width) * (sp.scale || 1) : height * (img0.width / img0.height)) : (natural ? 700 : height * .46);
      const ih = img0 ? (natural ? (img0.naturalHeight || img0.height) * (sp.scale || 1) : height) : (natural ? 1300 : height);
      const ax = natural ? x + iw / 2 : x, ay = natural ? y + ih / 2 : y;
      g.translate(ax + (act.dx || 0), ay + (act.dy || 0));
      g.rotate(act.rot || 0);
      g.scale(act.scale || 1, act.scale || 1);
      g.translate(-ax, -ay);
      if (act.flash > 0) g.filter = `brightness(${(1 + act.flash * 2.5).toFixed(2)}) saturate(${(1 - act.flash).toFixed(2)})`;
    }
    const key = sp.portrait;
    const img = key ? portraitImg(key, sp.color || pal.accent) : null;
    const col = sp.color || pal.accent;
    if (img && natural) {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const dw = iw * (sp.scale || 1), dh = ih * (sp.scale || 1);
      if (sp.primary) {
        g.save();
        g.shadowColor = col + '55'; g.shadowBlur = 34;
        g.drawImage(img, x, y, dw, dh);
        g.restore();
      } else {
        g.drawImage(img, x, y, dw, dh);
      }
    } else if (img) {
      const w = height * (img.width / img.height);
      if (sp.primary) {
        g.save();
        g.shadowColor = (sp.color || pal.accent) + '88';
        g.shadowBlur = 26;
        g.drawImage(img, x - w / 2, y - height, w, height);
        g.restore();
      } else {
        g.drawImage(img, x - w / 2, y - height, w, height);
      }
      const fade = g.createLinearGradient(0, y - 150, 0, y + 20);
      fade.addColorStop(0, 'transparent'); fade.addColorStop(1, 'rgba(5,6,8,.9)');
      g.fillStyle = fade; g.fillRect(x - w / 2 - 4, y - 155, w + 8, 180);
    } else {
      // 无立绘：剪影占位（有真实尺寸时按真实尺寸）
      const iw = natural ? 700 : height * 0.46;
      const ih = natural ? 1300 : height;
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
  const FONT_STACK = '"Songti SC","Noto Serif SC","Source Han Serif SC","SimSun",serif';
  const CJK_START = /^[，。、！？；：」』】）〉》”’…—～,.!?;:)\]]/;
  function fontOf(size, bold = 600) { return `${bold} ${size}px ${FONT_STACK}`; }

  function layoutText(g, spans, fontSize, maxW, maxChars) {
    const chars = [];
    spans.forEach((sp) => {
      const fs = sp.fs || fontSize;
      const bold = sp.bold ? 700 : 600;
      for (const ch of sp.text) {
        g.font = fontOf(fs, bold);
        chars.push({ ch, w: g.measureText(ch).width, style: sp, size: fs, bold });
      }
    });
    const lines = [];
    let line = { chars: [], width: 0 };
    const pushLine = () => { lines.push(line); line = { chars: [], width: 0 }; };
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (c.ch === '\n') { pushLine(); continue; }
      const hard = maxChars && line.chars.length >= maxChars;
      const over = line.width + c.w > maxW;
      if ((hard || over) && line.chars.length) {
        // 避免行首标点：把上一个字带下来
        if (CJK_START.test(c.ch) && line.chars.length > 1) {
          const prev = line.chars.pop();
          line.width -= prev.w;
          pushLine();
          line.chars.push(prev); line.width = prev.w;
        } else pushLine();
      }
      line.chars.push(c); line.width += c.w;
    }
    if (line.chars.length) pushLine();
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
      g.globalAlpha = alpha;
      g.font = fontOf(c.size, c.bold);
      if (opts.shadow) { g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 4; g.shadowOffsetY = 1; }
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

  function bubblePath(g, b, radius, tailSize) {
    const { x, y, w, h } = b;
    const r = Math.min(radius, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    // 尾巴
    if (b.tail === 'left') {
      const ty = y + h * .55;
      g.lineTo(x + 34, y + h);
      g.lineTo(x - tailSize, ty + tailSize * .8);
      g.lineTo(x + 14, ty - tailSize * .45);
    } else if (b.tail === 'right') {
      const ty = y + h * .55;
      g.lineTo(x + w - 34, y + h);
      g.lineTo(x + w + tailSize, ty + tailSize * .8);
      g.lineTo(x + w - 14, ty - tailSize * .45);
    } else {
      g.lineTo(x + r, y + h);
    }
    g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
  }

  function drawBubble(g, b0, seg, pal, t) {
    const isCurrent = seg.line === MW.S.selection.line;
    const p = clamp((t - seg.start) / Math.max(1, seg.transition.frames || 12), 0, 1);
    const appear = MW.S.view.quality === 'preview' ? p : 1;
    let b = b0;
    let iw = 0, ih = 0;
    if (b.image) {
      const rec = getImage(b.image);
      if (rec && rec.ready) {
        iw = rec.img.naturalWidth || rec.img.width;
        ih = rec.img.naturalHeight || rec.img.height;
        b = { ...b, w: iw * (b.imageScale || 1), h: ih * (b.imageScale || 1) };
      }
    }
    const imageMode = !!(b.image && iw);
    const caption = b.caption && !imageMode;
    const radius = caption ? 6 : b.shape === 'sharp' ? 3 : 18;
    const tailSize = 26;
    g.save();
    g.globalAlpha = appear * (b.alpha == null ? 1 : b.alpha / 100);
    g.textBaseline = 'alphabetic';

    if (imageMode) {
      const rec = getImage(b.image);
      if (rec && rec.ready) g.drawImage(rec.img, b.x, b.y, b.w, b.h);
      else {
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
      g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 30; g.shadowOffsetY = 12;
      g.fillStyle = b.color || '#F6F0E2';
      bubblePath(g, b, radius, tailSize); g.fill();
      g.restore();
      const grad = g.createLinearGradient(b.x, b.y, b.x + b.w, b.y + b.h);
      grad.addColorStop(0, '#fbf6ea'); grad.addColorStop(.65, b.color || '#F6F0E2'); grad.addColorStop(1, '#e8dfcc');
      g.fillStyle = grad; bubblePath(g, b, radius, tailSize); g.fill();
      g.strokeStyle = 'rgba(230,220,200,.9)'; g.lineWidth = 2; g.stroke();
    }

    // 名字：整图气泡把名字写在图上的头文本位置；内置气泡用小黑牌
    if (imageMode && b.header) {
      const hf = b.headerFontSize || 46;
      g.font = `600 ${hf}px ${FONT_STACK}`;
      g.fillStyle = b.headerColor || pal.warm;
      g.textAlign = 'left';
      g.fillText(b.header, b.x + (b.headerX || 0), b.y + (b.headerY || 0) + hf * .9);
      if (b.primaryName) {
        // 显示名（角色表的自定义列）暂不覆盖
      }
    } else if (b.namePlate && b.header) {
      g.font = '600 24px "Songti SC",serif';
      const nw = g.measureText(b.header).width + 34;
      const nx = b.tail === 'right' ? b.x + b.w - nw - 6 : b.x + 18;
      const ny = b.y - 30;
      g.fillStyle = 'rgba(18,20,24,.94)';
      g.beginPath(); g.roundRect(nx, ny, nw, 36, 6); g.fill();
      g.fillStyle = pal.accent; g.fillRect(nx, ny, 4, 36);
      g.fillStyle = '#EDE7DA'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText(b.header, nx + 16, ny + 19);
      g.textBaseline = 'alphabetic';
    }

    // 文本排版
    const fontSize = b.fontSize || 34;
    const innerW = imageMode ? Math.max(200, b.w - (b.textX || 0) - 64) : b.w - (caption ? 52 : 60);
    const lines = layoutText(g, b.spans || [], fontSize, innerW, b.lineLimit || 0);
    const lineH = imageMode ? Math.round(fontSize * (b.lineDistance || 1.2)) : Math.round(fontSize * 1.55);
    const totalH = lines.length * lineH;
    let ty = imageMode ? b.y + (b.textY || 0) + fontSize : b.y + (b.h - totalH) / 2 + fontSize;
    let totalChars = 0;
    lines.forEach((l) => (totalChars += l.chars.length));

    let revealed = null;
    if (MW.S.playing || t > seg.start) {
      if (b.effect && b.effect.startsWith('w2w')) revealed = Math.max(0, Math.floor((t - seg.start) / (b.effectFrames || 5))) + 1;
      else if (b.effect === 'l2l') {
        const per = Math.max(1, Math.floor((t - seg.start) / (b.effectFrames || 5)));
        revealed = lines.slice(0, per).reduce((a, l) => a + l.chars.length, 0);
      } else revealed = totalChars;
    }
    if (t < seg.start) revealed = 0;

    let before = 0;
    const align = b.align || 'left';
    lines.forEach((l, li) => {
      let x;
      if (imageMode) {
        if (align === 'right') x = b.x + b.w - 46 - l.width;
        else if (align === 'center') x = b.x + (b.w - l.width) / 2;
        else x = b.x + (b.textX || 0);
      } else {
        x = align === 'center' ? b.x + (b.w - l.width) / 2 : b.x + 30;
      }
      drawRichChars(g, l, x, ty + li * lineH, revealed, before, {
        color: b.textColor || '#221E1A',
        emerge: b.effect === 'emerge' ? p : 0,
        shake: b.effect === 'shake' ? 1.2 : 0,
        shadow: imageMode,
        t,
      });
      before += l.chars.length;
    });

    if (isCurrent && !MW.S.playing) {
      g.strokeStyle = 'rgba(228,180,95,.85)'; g.lineWidth = 2; g.setLineDash([6, 6]);
      if (imageMode) g.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
      else { bubblePath(g, { ...b, x: b.x - 3, y: b.y - 3, w: b.w + 6, h: b.h + 6 }, radius + 2, 0); g.stroke(); }
      g.setLineDash([]);
    }
    g.restore();
  }

  /* ---------------- 骰子 / 血量 / 标题 / 道具 ---------------- */
  function drawDice(g, dice, t, seg, pal) {
    const frames = Math.max(1, seg.frames);
    const p = clamp((t - seg.start) / frames, 0, 1);
    const rolling = p < .55;
    const x = 960, y = 520;
    g.save();
    g.globalAlpha = clamp(p * 8, 0, 1);
    g.translate(x, y);
    const wig = rolling ? Math.sin(t * .9) * 4 : 0;
    g.translate(wig, 0);
    g.fillStyle = 'rgba(12,14,17,.9)';
    g.beginPath(); g.roundRect(-210, -120, 420, 250, 14); g.fill();
    g.strokeStyle = 'rgba(228,180,95,.5)'; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = pal.warm; g.font = '600 16px "PingFang SC",sans-serif'; g.textAlign = 'center';
    g.fillText('D100 · ' + (dice.items[0] ? dice.items[0].label : '检定'), 0, -82);
    const it = dice.items[0] || { roll: 0, target: null };
    const shown = rolling ? 1 + Math.floor(seeded(Math.floor(t * .5), 5) * 100) : it.roll;
    g.font = '700 82px "Georgia",serif'; g.fillStyle = '#F2D296';
    g.fillText(String(shown).padStart(2, '0'), 0, 22);
    g.font = '400 15px "PingFang SC",sans-serif'; g.fillStyle = 'rgba(237,231,218,.55)';
    g.fillText(it.target ? `目标 ${it.target}` : '无目标', 0, 58);
    if (!rolling && it.level) {
      const good = it.success;
      g.fillStyle = good ? 'rgba(130,180,154,.18)' : 'rgba(226,112,107,.2)';
      g.beginPath(); g.roundRect(-64, 74, 128, 26, 5); g.fill();
      g.fillStyle = good ? '#A8D3BA' : '#F0A29D'; g.font = '600 14px "PingFang SC",sans-serif';
      g.fillText(it.level, 0, 92);
    }
    g.restore();
  }

  function drawHp(g, hp, pal) {
    const entries = Object.entries(hp || {});
    if (!entries.length) return;
    g.save();
    g.textAlign = 'left'; g.textBaseline = 'middle';
    entries.slice(0, 3).forEach(([name, v], i) => {
      const x = W - 300, y = 90 + i * 56;
      g.font = '600 20px "PingFang SC",sans-serif'; g.fillStyle = 'rgba(237,231,218,.7)';
      g.fillText(name, x, y + 2);
      const ratio = clamp(v.current / Math.max(1, v.max), 0, 1);
      const hearts = 10;
      for (let k = 0; k < hearts; k++) {
        const filled = k < Math.round(ratio * hearts);
        g.fillStyle = filled ? (ratio > .4 ? '#D98C8C' : '#E2706B') : 'rgba(237,231,218,.12)';
        const hx = x + 86 + k * 17, hy = y + 2;
        g.beginPath();
        g.moveTo(hx, hy + 5);
        g.bezierCurveTo(hx - 7, hy - 1, hx - 2, hy - 7, hx, hy - 2);
        g.bezierCurveTo(hx + 2, hy - 7, hx + 7, hy - 1, hx, hy + 5);
        g.fill();
      }
      g.font = '500 12px "JetBrains Mono",monospace'; g.fillStyle = 'rgba(237,231,218,.4)';
      g.fillText(`${v.current}/${v.max}`, x + 86, y + 20);
    });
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
    if (key.includes('flash') || prop.name.includes('手电')) {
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
    qbuf = makeCanvas(QW, QH); qctx = qbuf.getContext('2d');
    hbuf = makeCanvas(HW, HH); hctx = hbuf.getContext('2d');
    chan = [0, 1, 2].map(() => makeCanvas(HW, HH).getContext('2d'));
    abuf = makeCanvas(W, H); actx = abuf.getContext('2d');
    bgbuf = makeCanvas(HW, HH); bgctx = bgbuf.getContext('2d');
    tbuf = makeCanvas(W, H); tctx = tbuf.getContext('2d');
    mbuf = makeCanvas(W, H); mctx = mbuf.getContext('2d');
  }
  function getNoise() {
    if (noiseTile) return noiseTile;
    const c = makeCanvas(256, 256), g = c.getContext('2d');
    const img = g.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.floor(Math.random() * 255);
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
      if ((c.target || primaryName) !== name) continue;
      if (!a) a = { dx: 0, dy: 0, scale: 1, rot: 0, flash: 0, emo: null };
      const k = c.params.preset, s = num(c.params.strength, 1), fade = 1 - p;
      switch (k) {
        case 'jump': a.dy = -46 * s * Math.abs(Math.sin(p * Math.PI * 2)) * (1 - p * .3); break;          // 蹦两下
        case 'sway': a.dx = 26 * s * Math.sin(p * Math.PI * 4) * fade; a.rot = .035 * s * Math.sin(p * Math.PI * 4) * fade; break;
        case 'tremble': a.dx = (seeded(lt, 21) - .5) * 9 * s; a.dy = (seeded(lt, 22) - .5) * 6 * s; break;
        case 'hit': a.dx = -70 * s * Math.exp(-5 * p) * Math.cos(9 * p) * Math.min(1, p / .05); a.rot = -.05 * s * Math.exp(-4 * p); break;
        case 'nod': a.dy = 16 * s * Math.abs(Math.sin(p * Math.PI * 3)) * fade; break;
        case 'tilt': a.rot = .14 * s * Math.sin(p * Math.PI); break;
        case 'lean': a.scale = 1 + .07 * s * Math.sin(p * Math.PI); a.dy = 14 * s * Math.sin(p * Math.PI); break;
        case 'pop': a.scale = 1 + .2 * s * Math.sin(p * Math.PI) * (1 - p); break;
        case 'zoom': a.scale = 1 + .55 * s * Math.min(1, p * 4) * (1 - smooth(p, .72, 1)); break;
        case 'flash': a.flash = Math.sin(p * Math.PI); break;
        case 'emo': a.emo = { kind: c.params.emo || 'sweat', p }; break;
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
    g.globalAlpha = clamp(inK * outK, 0, 1);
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
  function drawParticles(g, live, t, layer, pal) {
    let open = false;
    for (const cu of live) {
      if (cu.c.kind !== 'particle') continue;
      const P = cu.c.params;
      if ((P.layer || 'front') !== layer) continue;
      if (!open) { g.save(); open = true; }
      const kind = P.preset || 'dust';
      const n = Math.min(600, Math.round(num(P.amount, 40)));
      const size = num(P.size, 1), speed = num(P.speed, 1), wind = num(P.wind, 0);
      const base = cu.c.line * 97 + (layer === 'back' ? 5000 : 0);
      const areas = { full: [0, H], top: [0, H * .55], bottom: [H * .45, H], center: [H * .2, H * .8] };
      const [y0, y1] = areas[P.area || 'full'] || areas.full;
      const span = y1 - y0;
      const tt = t * speed;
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
    }
    if (open) g.restore();
  }

  /* ---------------- 视频 ---------------- */
  const videos = new Map();          // src -> { el, ready, error }
  const videoURL = (key) => /^(https?:|data:|blob:)/i.test(key) ? key : '/api/asset?path=' + encodeURIComponent(String(key).replace(/\\/g, '/'));
  function getVideo(src) {
    let rec = videos.get(src);
    if (rec) return rec;
    const el = document.createElement('video');
    el.preload = 'auto'; el.playsInline = true; el.loop = false;
    el.muted = true;
    el.addEventListener('loadedmetadata', () => { rec.ready = true; dirty = true; });
    el.addEventListener('error', () => { rec.error = true; dirty = true; });
    el.addEventListener('canplay', () => { dirty = true; });
    rec = { el, ready: false, error: false, src };
    videos.set(src, rec);
    el.src = videoURL(src);
    return rec;
  }
  /** 把画面里要用的视频提前加载好（最多几个，免得一次解码太多） */
  function prepareVideos() {
    const tl = MW.S.tl;
    if (!tl || !tl.cues) return;
    let n = 0;
    for (const c of tl.cues) {
      if (c.muted || c.kind !== 'video' || !c.params || !c.params.src) continue;
      getVideo(c.params.src);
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
    let at = lt / fps;
    if (cue.loopFrames > 0 && P.loop === '1') at = (lt % cue.loopFrames) / fps;
    if (dur > 0) at = P.loop === '1' ? at % dur : Math.min(at, Math.max(0, dur - .05));
    at += .5 / fps;                                       // 往后挪半帧：浏览器跳到某个时间点时给的是它前面那一帧
    const vol = MW.S.sound ? MW.S.volume * num(P.volume, 80) / 100 : 0;
    if (vol > 0) { el.muted = false; el.volume = clamp(vol, 0, 1); } else { el.muted = true; }
    const drift = Math.abs((el.currentTime || 0) - at);
    // 视频跳到某一帧要花点时间，跳完得重画一次（拖进度条时才不会停在上一帧）
    const seek = (time) => {
      if (!el.seeking) el.addEventListener('seeked', () => { dirty = true; }, { once: true });
      el.currentTime = time;
    };
    if (playing) {
      if (el.paused) { seek(at); el.play().catch(() => {}); }
      else if (drift > .2) seek(at);
    } else {
      if (!el.paused) el.pause();
      if (drift > .04) seek(at);
    }
  }
  function releaseVideos() {
    videos.forEach((rec) => { if (!usedVideos.has(rec) && !rec.el.paused) rec.el.pause(); });
    lastUsedVideos = usedVideos;
    usedVideos = new Set();
  }
  /** 等刚才那一帧用到的视频跳到位（截图、导出单帧前调用）。
      不靠「跳完了」的通知：实测那个通知有时来得太早（视频其实还在跳），所以这里直接每隔一会儿看一眼实际状态；最多等 timeout 毫秒。 */
  function settle(timeout = 1500) {
    const want = [...lastUsedVideos].filter((rec) => !rec.error);
    const done = () => want.every((rec) => !rec.el.seeking && (rec.el.readyState >= 2 || rec.el.networkState === 3));   // 3 = 加载失败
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
      const want = P.mode === 'bg' ? 'back' : 'front';
      if (want !== layer) continue;
      const rec = getVideo(P.src);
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

  /* ---------------- 组合一帧（舞台内的画面） ---------------- */
  function drawScene(g, scene, seg, t, pal, prevScene, prevSeg, transP, fx) {
    const live = fx && fx.live ? fx.live : liveCues(seg, t);
    const cam = fx && fx.cam ? fx.cam : cameraAt(scene, live, t);
    // 一次性效果按「主显示的那句指令」自己的起点算进度（画面可能被同时进行的演出切开）
    const t0 = seg.stmtStart != null ? seg.stmtStart : seg.start;
    const t1 = seg.stmtEnd != null ? seg.stmtEnd : seg.end;
    const age = clamp((t - t0) / Math.max(1, t1 - t0), 0, 1);
    const shakeDir = (scene.fxParams && scene.fxParams.dir) || 'xy';
    const shakeAmp = (cam.shake || 0) + (scene.shake || 0) * (1 - age);
    const sx = shakeAmp && shakeDir !== 'y' ? Math.sin(t * 1.7) * shakeAmp : 0;
    const sy = shakeAmp && shakeDir !== 'x' ? Math.cos(t * 2.3) * shakeAmp * .7 : 0;
    g.save();
    g.translate(W / 2 + cam.panX + sx, H / 2 + cam.panY + sy);
    g.rotate((cam.rot || 0) * Math.PI / 180);
    g.scale(cam.push, cam.push);
    g.translate(-W / 2, -H / 2);

    const lens = scene.lens || {};
    const bgblur = num(lens.bgblur, 0) > .01 ? num(lens.bgblur, 0) : 0;
    const paint = (key, s) => {
      if (bgblur > 0) {                                  // 背景虚化：背景单独画一层再模糊，立绘保持清楚
        aux();
        bgctx.setTransform(1, 0, 0, 1, 0, 0); bgctx.globalAlpha = 1; bgctx.clearRect(0, 0, HW, HH);
        bgctx.save(); bgctx.scale(HW / W, HH / H); paintBg(bgctx, key, t, pal, s); bgctx.restore();
        g.save(); g.filter = `blur(${(bgblur * 9).toFixed(1)}px)`; g.drawImage(bgbuf, 0, 0, W, H); g.filter = 'none'; g.restore();
      } else paintBg(g, key, t, pal, s);
    };

    // 背景（转场叠化）
    if (prevScene && transP < 1 && prevScene.background && scene.background && prevScene.background.key !== scene.background.key) {
      paint(prevScene.background.key, prevSeg);
      g.globalAlpha = transP;
      paint(scene.background.key, seg);
      g.globalAlpha = 1;
    } else if (scene.background) {
      paint(scene.background.key, seg);
    } else {
      g.fillStyle = '#050607'; g.fillRect(0, 0, W, H);
    }

    // 立绘后面的视频和粒子
    videoLayer(g, live, t, 'back');
    drawParticles(g, live, t, 'back', pal);

    drawWeather(g, scene.weather, t, pal);

    // 立绘：非说话者压暗已在 scene.alpha 里
    const speakers = seg.dialogue ? seg.dialogue.speakers : [];
    const primary = speakers.length ? speakers[speakers.length - 1].name : ((scene.sprites || []).find((s) => s.primary) || {}).name;
    (scene.sprites || []).forEach((sp) => {
      let alpha = sp.alpha;
      if (prevScene && transP < 1) {
        const inPrev = (prevScene.sprites || []).some((p) => p.name === sp.name && p.portrait === sp.portrait);
        if (!inPrev) alpha *= transP;
      }
      drawSprite(g, { ...sp, alpha }, pal, t, seg.line, seg.line === MW.S.selection.line, actFor(sp.name, live, primary));
    });
    // 情绪符号画在立绘头顶
    (scene.sprites || []).forEach((sp) => {
      const act = actFor(sp.name, live, primary);
      if (!act || !act.emo) return;
      const natural = sp.fit === 'natural';
      const img = sp.portrait ? portraitImg(sp.portrait, sp.color || pal.accent) : null;
      const h = natural ? (img ? img.height * (sp.scale || 1) : 1300) : 1000 * (sp.scale || 1);
      const w = natural ? (img ? img.width * (sp.scale || 1) : 700) : h * .46;
      drawEmo(g, act.emo, natural ? sp.x + w : sp.x + w * .3, (natural ? sp.y : sp.y - h) + 20, pal);
    });
    (scene.props || []).forEach((p) => drawProp(g, p, pal));

    // 气泡（说话者最多 3 个）
    (scene.bubbles || []).forEach((b) => {
      let bb = { ...b };
      if (MW.S.view.subtitles && !b.caption && b.header) {
        // 打开字幕后，把气泡文字同时烧进底部字幕
      }
      drawBubble(g, bb, seg, pal, t);
    });

    if (scene.dice) drawDice(g, scene.dice, t, seg, pal);
    if (scene.hp) drawHp(g, scene.hp, pal);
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

    // 暗角
    const vg = g.createRadialGradient(W / 2, H / 2, H * .35, W / 2, H / 2, H * .9);
    vg.addColorStop(0, 'transparent'); vg.addColorStop(1, `rgba(0,0,0,${.28 + (scene.vignette || 0) * .4})`);
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    if (scene.dim > 0) { g.fillStyle = `rgba(0,0,0,${clamp(scene.dim, 0, .9)})`; g.fillRect(0, 0, W, H); }

    // 立绘前面的视频和粒子
    videoLayer(g, live, t, 'front');
    drawParticles(g, live, t, 'front', pal);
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
  function drawLens(g, scene, t, seg) {
    const lens = scene.lens || {};
    const on = lens.bloom || lens.ca || lens.film || lens.scan || lens.godray || lens.speed || lens.mask || lens.bars || lens.pixel;
    if (!on) return;
    aux();
    const P = scene.lensParams || {};
    if (lens.pixel > .01) drawPixelated(g, buf, 2 + lens.pixel * 46, clamp(lens.pixel * 1.5, 0, 1));
    if (lens.bloom > .01) {                              // 泛光：缩小、提亮、模糊，再用「滤色」叠回去
      qctx.setTransform(1, 0, 0, 1, 0, 0); qctx.globalAlpha = 1; qctx.imageSmoothingEnabled = true; qctx.globalCompositeOperation = 'source-over';
      qctx.clearRect(0, 0, QW, QH);
      qctx.filter = `brightness(${1 + num(P.threshold, .7) * .5}) blur(2px)`; qctx.drawImage(buf, 0, 0, QW, QH); qctx.filter = 'none';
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
          const h = natural ? (img ? img.height * (sp.scale || 1) : 1300) : 1000 * (sp.scale || 1);
          const w = natural ? (img ? img.width * (sp.scale || 1) : 700) : h * .46;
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
      mctx.setTransform(1, 0, 0, 1, 0, 0); mctx.globalAlpha = 1; mctx.globalCompositeOperation = 'source-over';
      mctx.clearRect(0, 0, W, H); mctx.fillStyle = '#fff'; mask(mctx);
      tctx.setTransform(1, 0, 0, 1, 0, 0); tctx.globalAlpha = 1; tctx.globalCompositeOperation = 'source-over';
      tctx.clearRect(0, 0, W, H); tctx.drawImage(B, 0, 0);
      tctx.globalCompositeOperation = 'destination-in'; tctx.drawImage(mbuf, 0, 0);
      tctx.globalCompositeOperation = 'source-over';
      full(A); g.drawImage(tbuf, 0, 0);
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
        if (tr.effect === 'push') { g.drawImage(A, -ox * e, -oy * e); g.drawImage(B, ox * (e - 1), oy * (e - 1)); }
        else { full(A); g.drawImage(B, ox * (1 - e), oy * (1 - e)); }
        break;
      }
      case 'zoom': {
        g.save(); g.globalAlpha = 1 - e; g.translate(W / 2, H / 2); const s1 = 1 + e * .6; g.scale(s1, s1); g.drawImage(A, -W / 2, -H / 2); g.restore();
        g.save(); g.globalAlpha = e; g.translate(W / 2, H / 2); const s2 = .72 + .28 * e; g.scale(s2, s2); g.drawImage(B, -W / 2, -H / 2); g.restore();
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
        const src = p < .5 ? A : B, fr = Math.floor(t / 2);
        for (let i = 0; i < 16; i++) {
          const y = seeded(i + fr, 51) * H, h = 18 + seeded(i, 52) * 90, ox = (seeded(i + fr * 3, 53) - .5) * 280 * k;
          g.drawImage(src, 0, y, W, h, ox, y, W, h);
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
        g.drawImage(A, dx, dy); g.globalAlpha = smooth(p, .15, .85); g.drawImage(B, dx, dy); g.globalAlpha = 1;
        break;
      }
      case 'pixel': {                                    // 马赛克：先糊成方块再清楚
        if (p < .5) drawPixelated(g, A, 1 + smooth(p, 0, .5) * 70);
        else drawPixelated(g, B, 1 + (1 - smooth(p, .5, 1)) * 70);
        break;
      }
      case 'ripple': {                                   // 水波：隔着水面晃着换过去
        full(A); g.globalAlpha = e;
        const amp = 44 * Math.sin(p * Math.PI);
        for (let y = 0; y < H; y += 12) g.drawImage(B, 0, y, W, 12, Math.sin(y * .02 + p * 18) * amp, y, W, 12);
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
        tctx.setTransform(1, 0, 0, 1, 0, 0); tctx.globalAlpha = 1; tctx.globalCompositeOperation = 'source-over';
        tctx.drawImage(A, 0, 0); tctx.globalAlpha = e; tctx.drawImage(B, 0, 0); tctx.globalAlpha = 1;
        drawChannels(g, tbuf, (1 - Math.abs(p - .5) * 2) * 46);
        break;
      }
      default: full(A); g.globalAlpha = e; full(B); g.globalAlpha = 1; break;
    }
  }

  function draw(t) {
    if (!ctx) return;
    const S = MW.S;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#050506'; ctx.fillRect(0, 0, W, H);
    const seg = MW.segAt(t);
    if (!seg || !S.tl) {
      // 空舞台
      const pal = look();
      paintVoid(ctx, t, pal, '');
      ctx.font = '500 44px "Songti SC",serif'; ctx.fillStyle = 'rgba(237,231,218,.5)'; ctx.textAlign = 'center';
      ctx.fillText('舞台就绪', W / 2, H / 2 - 10);
      ctx.font = '400 18px "PingFang SC",sans-serif'; ctx.fillStyle = 'rgba(237,231,218,.28)';
      ctx.fillText('在下方写第一句台词，画面会立刻出现', W / 2, H / 2 + 36);
      ctx.restore();
      updateBadges(null, t);
      releaseVideos();
      return;
    }
    const pal = LOOKS[seg.scene.style] || look();
    const scene = seg.scene;
    const live = liveCues(seg, t);
    const cam = cameraAt(scene, live, t);

    const tr = seg.transition;
    const transStart = seg.transStart || seg.start;
    const transP = tr && tr.frames > 0 ? clamp((t - transStart) / tr.frames, 0, 1) : 1;
    const fromSeg = seg.transFrom != null ? S.tl.segments[seg.transFrom] : (S.tl.segments[seg.index - 1] || null);
    // 摸工坊的 22 种转场：出发画面和到达画面各画一张，再按转场方式合成
    const fancy = tr && tr.effect && transP < 1 && fromSeg && fromSeg.scene;

    bctx.save();
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.fillStyle = '#050607'; bctx.fillRect(0, 0, W, H);
    drawScene(bctx, scene, seg, t, pal, fancy ? null : (fromSeg ? fromSeg.scene : null), fromSeg, transP, { live, cam });
    bctx.restore();
    if (fancy) {
      aux();
      actx.save();
      actx.setTransform(1, 0, 0, 1, 0, 0);
      actx.fillStyle = '#050607'; actx.fillRect(0, 0, W, H);
      drawScene(actx, fromSeg.scene, fromSeg, t, pal, null, null, 1, null);
      actx.restore();
    }

    // 合成 + 调色 + 滤镜（色差排在最前面：先错开通道，再叠颗粒、泛光这些）
    const caAmt = num((scene.lens || {}).ca, 0);
    let base = buf;
    if (!fancy && caAmt > .01) {
      aux();
      actx.save(); actx.setTransform(1, 0, 0, 1, 0, 0); actx.globalAlpha = 1; actx.globalCompositeOperation = 'source-over';
      actx.clearRect(0, 0, W, H); drawChannels(actx, buf, caAmt * 5); actx.restore();
      base = abuf;
    }
    ctx.save();
    ctx.filter = lensFilterString(scene);
    let beat = 1;                                        // 心跳：整幅画面跟着一下一下放大
    for (const { c, p, lt } of live) {
      if (c.kind !== 'fx' || c.params.preset !== 'heartbeat') continue;
      const count = Math.max(1, Math.round(num(c.params.count, 3)));
      const period = Math.max(1, c.frames / count);
      const ph = (lt % period) / period;
      beat = 1 + num(c.params.strength, .04) * Math.exp(-ph * 6) * Math.sin(ph * Math.PI * 3);
    }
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
          ctx.setTransform(sc, 0, 0, sc, W / 2 * (1 - sc), H / 2 * (1 - sc));
          ctx.drawImage(buf, 0, 0);
        }
        ctx.restore();
      } else if (k === 'rgb') {
        aux();
        ctx.save(); ctx.globalAlpha = 1 - p; drawChannels(ctx, buf, s * 26 * (1 - p)); ctx.restore();
      }
    }

    drawLens(ctx, scene, t, seg);
    for (const cu of live) if (cu.c.kind === 'fx') drawFxShot(ctx, cu.c, cu.p, cu.lt, t, scene);

    // 幕布盖在画面最上面（字幕除外）
    drawCurtain(ctx, curtainAt(scene, live));

    // 字幕烧录
    if (S.view.subtitles && seg.dialogue && seg.dialogue.text) {
      drawSubtitle(ctx, seg, t, pal);
    }
    // 构图辅助
    if (S.view.grid) drawGrid(ctx);
    if (S.view.safe) drawSafe(ctx);
    ctx.restore();
    updateBadges(seg, t);
    lastSeg = seg;
    releaseVideos();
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
    g.font = `600 ${size}px ${FONT_STACK}`;
    const maxW = W - 300;
    const lines = layoutText(g, MW.parseRich(seg.dialogue.text), size, maxW, 34);
    const lh = Math.round(size * 1.5);
    const bh = lines.length * lh + 28;
    const by = H - 86 - bh;
    const grad = g.createLinearGradient(0, by, 0, by + bh);
    grad.addColorStop(0, 'rgba(5,6,8,0)'); grad.addColorStop(.35, 'rgba(5,6,8,.62)'); grad.addColorStop(1, 'rgba(5,6,8,.72)');
    g.fillStyle = grad; g.fillRect(0, by, W, bh);
    g.textAlign = 'center';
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

  function updateBadges(seg, t) {
    const fallback = (MW.S.source && MW.S.source.episode) || (MW.S.doc && MW.S.doc.meta.name) || '—';
    const ch = MW.$('#badgeChapter'); if (ch) ch.textContent = (seg && seg.chapter) || fallback;
    const tm = MW.$('#badgeTime'); if (tm) tm.textContent = fmtTime(t, MW.S.tl ? MW.S.tl.fps : 30);
    const fps = MW.$('#badgeFps'); if (fps) fps.textContent = MW.S.tl ? MW.S.tl.fps : 30;
    const crumb = MW.$('#crumbChapter'); if (crumb) crumb.textContent = (seg && seg.chapter) || fallback;
    const lab = MW.$('#crumbLabel'); if (lab) lab.textContent = crumbLabel(seg);
    // 黑场提示：只切舞台容器的 class，绝不画进 canvas（会被录进导出）
    const area = MW.$('#stageArea');
    if (area) {
      const sc = seg && seg.scene;
      const empty = !seg || !sc || (!sc.background && !(sc.sprites || []).length);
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
    const key = seg.line + '|' + (seg.scene.background ? seg.scene.background.key : '') + '|' + w + 'x' + h + '|' + (seg.scene.sprites || []).map((s) => s.portrait).join(',');
    if (thumbCache.has(key)) return thumbCache.get(key);
    const c = makeCanvas(w, h);
    const g = c.getContext('2d');
    const pal = LOOKS[seg.scene.style] || look();
    g.save(); g.scale(w / W, h / H);
    if (seg.scene.background) paintBg(g, seg.scene.background.key, 0, pal, seg);
    else { g.fillStyle = '#07080a'; g.fillRect(0, 0, W, H); }
    (seg.scene.sprites || []).forEach((sp) => {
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
        const w = sp.fit === 'natural' ? 700 : 180, h = sp.fit === 'natural' ? 1300 : 700;
        g.fillStyle = (sp.color || pal.accent) + '33';
        g.fillRect(sp.x - (sp.fit === 'natural' ? 0 : w / 2), sp.y - (sp.fit === 'natural' ? 0 : h), w, h);
      }
      g.globalAlpha = 1;
    });
    // 气泡色块
    const b = (seg.scene.bubbles || [])[0];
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
    const bubbles = seg.scene.bubbles || [];
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { kind: 'bubble', seg, bubble: b };
    }
    const sprites = [...(seg.scene.sprites || [])].reverse();
    for (const sp of sprites) {
      let ww, hh, left, top;
      if (sp.fit === 'natural') {
        const rec = sp.portrait ? getImage(sp.portrait) : null;
        if (rec && rec.ready) {
          ww = (rec.img.naturalWidth || rec.img.width) * (sp.scale || 1);
          hh = (rec.img.naturalHeight || rec.img.height) * (sp.scale || 1);
        } else { ww = 700 * (sp.scale || 1); hh = 1300 * (sp.scale || 1); }
        left = sp.x; top = sp.y;
      } else {
        hh = 1000 * (sp.scale || 1); ww = hh * .5; left = sp.x - ww / 2; top = sp.y - hh;
      }
      if (x >= left && x <= left + ww && y >= top && y <= top + hh) return { kind: 'sprite', seg, sprite: sp };
    }
    return { kind: 'stage', seg };
  }

  function bindStage() {
    shell.addEventListener('pointerdown', (e) => {
      const p = stagePoint(e);
      const hit = hitTest(p.x, p.y);
      if (!hit) return;
      MW.selectLine(hit.seg.line, { seek: true });
      if (hit.kind === 'sprite' || hit.kind === 'bubble') {
        e.preventDefault();
        shell.setPointerCapture(e.pointerId);
        drag = { ...hit, startX: p.x, startY: p.y, moved: false, id: e.pointerId };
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
      const pal = LOOKS[scene.style] || look();
      // 实时在画布上临时移动（不写文档）
      draw(MW.S.time);
      ctx.save();
      if (drag.kind === 'sprite') {
        const sp = (scene.sprites || []).find((s) => s.name === drag.sprite.name);
        if (sp) { sp.x += dx; sp.y += dy; drag.startX = p.x; drag.startY = p.y; }
        ctx.strokeStyle = 'rgba(228,180,95,.6)'; ctx.setLineDash([4, 4]);
        if (sp) {
          if (sp.fit === 'natural') {
            const rec = sp.portrait ? getImage(sp.portrait) : null;
            const ww = rec && rec.ready ? (rec.img.naturalWidth || rec.img.width) * sp.scale : 700 * sp.scale;
            const hh = rec && rec.ready ? (rec.img.naturalHeight || rec.img.height) * sp.scale : 1300 * sp.scale;
            ctx.strokeRect(sp.x, sp.y, ww, hh);
          } else {
            const hh = 1000 * sp.scale; ctx.strokeRect(sp.x - hh * .25, sp.y - hh, hh * .5, hh);
          }
        }
      } else if (drag.kind === 'bubble') {
        const b = (scene.bubbles || [])[0];
        if (b) { b.x += dx; b.y += dy; }
        drag.startX = p.x; drag.startY = p.y;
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
      const scene = MW.segAt(MW.S.time)?.scene;
      if (!scene) return;
      if (d.kind === 'sprite') {
        const sp = (scene.sprites || []).find((s) => s.name === d.sprite.name);
        if (sp) await moveSprite(sp.name, sp.x, sp.y);
      } else if (d.kind === 'bubble') {
        const b = (scene.bubbles || [])[0];
        if (b) await moveBubble(b.media, b.x, b.y);
      }
    });
    shell.addEventListener('pointercancel', () => { drag = null; shell.style.cursor = 'default'; });
    shell.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((MW.S.view.zoom || 1) * (e.deltaY > 0 ? 0.92 : 1.08));
    }, { passive: false });
  }

  async function moveSprite(name, x, y) {
    // 找到角色对应的 Animation 媒体，改写 pos；这是真正写进工程的操作
    const ch = (MW.S.summary.characters || []).find((c) => c.name === name);
    const mediaName = ch && ch.animation;
    if (!mediaName || mediaName === 'NA') { MW.toast('这个角色没有立绘媒体，无法拖位', 'warn'); return; }
    const re = new RegExp('(^' + escapeRe(mediaName) + '\\s*=.*?\\bpos\\s*=\\s*)\\([^)]*\\)');
    if (!re.test(MW.S.doc.media)) { MW.toast('媒体定义里没有 pos 参数', 'warn'); return; }
    MW.mark('移动立绘');
    MW.S.doc.media = MW.S.doc.media.replace(re, `$1(${Math.round(x)},${Math.round(y)})`);
    MW.S.ui.dirty = true;
    await MW.compileNow();
    MW.toast(`「${name}」已移到 (${Math.round(x)}, ${Math.round(y)})`);
  }
  async function moveBubble(media, x, y) {
    if (!media) return;
    const re = new RegExp('(^' + escapeRe(media) + '\\s*=.*?\\bpos\\s*=\\s*)\\([^)]*\\)');
    if (!re.test(MW.S.doc.media)) { MW.toast('这个气泡没有 pos 参数', 'warn'); return; }
    MW.mark('移动气泡');
    MW.S.doc.media = MW.S.doc.media.replace(re, `$1(${Math.round(x)},${Math.round(y)})`);
    MW.S.ui.dirty = true;
    await MW.compileNow();
    MW.toast('气泡位置已更新');
  }
  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /* ---------------- 声音：真实素材优先，演示音兜底 ---------------- */
  const Sound = (() => {
    let ac = null, master = null, bgmNodes = [], currentBgm = null, currentUrl = '';
    let bgmAudio = null;
    let voices = [];
    let lastSfxLine = -1;
    // 录制用：把 master 同时接到一个 MediaStreamDestination，导出视频可带声音
    let recordDest = null;
    const elementSources = new WeakMap();

    function assetURLFor(name) {
      if (!name) return '';
      // 去掉回声工坊的语音/音效前缀，如 {@voice:xxx} / @voice/xxx / @audio/
      let n = String(name).trim()
        .replace(/^\{@?voice:/i, '').replace(/^\{@?audio:/i, '')
        .replace(/\}$/, '')
        .replace(/^@?(voice|audio|sfx|music)\//i, '');
      if (MW.isFilePath(n) || /^[A-Za-z]:[\\/]/.test(n) || n.startsWith('@/')) return MW.assetURL(n);
      if (/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(n)) return MW.assetURL(n);
      const map = (MW.S.summary && MW.S.summary.mediaAssets) || {};
      if (map[name]) return MW.assetURL(map[name]);
      if (map[n]) return MW.assetURL(map[n]);
      // 模糊匹配：媒体键里包含该名字（回声工坊的 voice 名常带目录前缀）
      const key = Object.keys(map).find((k) => k === n || k.endsWith('/' + n) || k.includes(n) || n.includes(k));
      return key ? MW.assetURL(map[key]) : '';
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
      const url = assetURLFor(name);
      if (url) {
        currentUrl = url;
        bgmAudio = new Audio(url);
        bgmAudio.loop = true;
        bgmAudio.crossOrigin = 'anonymous';
        bgmAudio.volume = clamp(MW.S.volume * 0.9, 0, 1);
        routeElement(bgmAudio);
        if (MW.S.playing && MW.S.sound) bgmAudio.play().catch(() => {});
        return;
      }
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
    function sfx(name) {
      if (!MW.S.sound) return;
      const url = assetURLFor(name);
      if (url) {
        try {
          const a = new Audio(url);
          a.crossOrigin = 'anonymous';
          a.volume = clamp(MW.S.volume, 0, 1);
          routeElement(a);
          voices.push(a);
          a.onended = () => { voices = voices.filter((x) => x !== a); };
          a.play().catch(() => {});
          return;
        } catch (e) { /* 落回合成音 */ }
      }
      synthSfx(name);
    }
    /* ---- 对白语音朗读（TTS）：浏览器 SpeechSynthesis，按角色表 Voice/语速/语调 ---- */
    let currentUtter = null;
    function cancelSpeak() {
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
      currentUtter = null;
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
    function speak(text, speaker, rateHint, pitchHint, voiceName) {
      if (!MW.S.tts || !MW.S.sound || !text) return;
      if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return;
      cancelSpeak();
      // 角色绑定了真实配音素材时不重复朗读（交给音频素材系统）
      if (voiceName && voiceName !== 'NA' && assetURLFor(voiceName)) return;
      const u = new SpeechSynthesisUtterance(String(text).replace(/\s+/g, ' ').trim());
      const r = Number(rateHint);
      u.rate = r > 0 ? clamp(r / 220, 0.6, 1.8) : 1;
      const p = Number(pitchHint);
      u.pitch = p !== 0 && Number.isFinite(p) ? clamp(1 + p / 100, 0.5, 2) : 1;
      u.volume = clamp(MW.S.volume, 0, 1);
      u.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-US';
      const v = pickVoice(u.lang);
      if (v) u.voice = v;
      currentUtter = u;
      try { window.speechSynthesis.speak(u); } catch (e) {}
    }
    function speakSegment(seg) {
      if (!seg || !MW.S.tts || !MW.S.playing) return;
      // 有配音素材（“sound”列）时不重复朗读
      const sounds = (seg.dialogue && seg.dialogue.sound) || (seg.scene && seg.scene.sound) || [];
      if (sounds.length) return;
      const text = MW.plain ? MW.plain(seg.dialogue && seg.dialogue.text || '') : (seg.dialogue && seg.dialogue.text || '');
      if (!text.trim()) return;
      const speakers = (seg.dialogue && seg.dialogue.speakers) || [];
      const sp = speakers.length ? speakers[speakers.length - 1] : null;
      const name = sp ? sp.name : '';
      const ch = (MW.S.summary && MW.S.summary.characters || []).find((c) => c.name === name) || {};
      // Voice/PitchRate 不在 summary 里，回退查原始角色表
      let voice = '', pitch = 0;
      if (name && MW.S.doc && MW.S.doc.chars) {
        for (const line of String(MW.S.doc.chars).split('\n')) {
          const cols = line.split('\t');
          if (cols[0] === name) { voice = cols[4] || ''; pitch = Number(cols[6]) || 0; break; }
        }
      }
      speak(text, name, ch.speechRate, pitch, voice);
    }
    function onSegment(seg) {
      if (!seg) return;
      if (seg.line === lastSfxLine) return;
      lastSfxLine = seg.line;
      if (!MW.S.playing) return;
      if (MW.S.sound) (seg.scene.sfx || []).forEach(sfx);
      const music = seg.scene.music;
      if (music !== currentBgm) { if (music) startBgm(music); else stopBgm(); }
      speakSegment(seg);
    }
    function setPlaying(playing) {
      if (bgmAudio) { if (playing && MW.S.sound) bgmAudio.play().catch(() => {}); else bgmAudio.pause(); }
      if (!playing) { voices.forEach((a) => { try { a.pause(); } catch (e) {} }); cancelSpeak(); }
    }
    function restart() {
      lastSfxLine = -1;
      if (bgmAudio && MW.S.playing && MW.S.sound) bgmAudio.play().catch(() => {});
    }
    return { unlock, setVolume, startBgm, stopBgm, onSegment, ensure, setPlaying, restart, sfx, audioStream, speak, cancelSpeak };
  })();
  MW.StageSound = Sound;

  MW.Stage = {
    init, resize, draw, renderThumb,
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
    screenshot: () => {
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url; a.download = `moworkshop-frame-${Math.round(MW.S.time)}.png`; a.click();
      MW.toast('当前帧已导出 PNG');
    },
    prepare: preload,
    settle,
  };
  function setZoom(z) {
    MW.S.view.zoom = clamp(z, 0.5, 2.2);
    resize(); MW.emit('view');
  }
  MW.setStageZoom = setZoom;
  MW.Sound = Sound;
})();
