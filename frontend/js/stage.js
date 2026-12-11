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
    MW.on('compiled', () => { dirty = true; lastSeg = null; });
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
  function drawSprite(g, sp, pal, t, primaryLine, isCurrent) {
    const alpha = clamp(sp.alpha, 0, 100) / 100;
    const natural = sp.fit === 'natural';
    const height = 1000 * (sp.scale || 1);
    const x = sp.x, y = sp.y;
    g.save();
    g.globalAlpha = alpha;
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
    const p = clamp((t - seg.start) / Math.max(1, seg.frames), 0, 1);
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

  /* ---------------- 组合一帧 ---------------- */
  function drawScene(g, scene, seg, t, pal, prevScene, prevSeg, transP) {
    const camera = scene.camera || {};
    const push = camera.push && camera.push > 0.01 ? camera.push : 1;
    const shakeAmp = (camera.shake || 0) + (scene.shake || 0) * (1 - clamp((t - seg.start) / Math.max(1, seg.frames), 0, 1));
    const sx = shakeAmp ? Math.sin(t * 1.7) * shakeAmp : 0;
    const sy = shakeAmp ? Math.cos(t * 2.3) * shakeAmp * .7 : 0;
    g.save();
    g.translate(W / 2 + (camera.panX || 0) + sx, H / 2 + (camera.panY || 0) + sy);
    g.scale(push, push);
    g.translate(-W / 2, -H / 2);

    // 背景（转场叠化）
    if (prevScene && transP < 1 && prevScene.background && scene.background && prevScene.background.key !== scene.background.key) {
      paintBg(g, prevScene.background.key, t, pal, prevSeg);
      g.globalAlpha = transP;
      paintBg(g, scene.background.key, t, pal, seg);
      g.globalAlpha = 1;
    } else if (scene.background) {
      paintBg(g, scene.background.key, t, pal, seg);
    } else {
      g.fillStyle = '#050607'; g.fillRect(0, 0, W, H);
    }

    drawWeather(g, scene.weather, t, pal);

    // 立绘：非说话者压暗已在 scene.alpha 里
    (scene.sprites || []).forEach((sp) => {
      let alpha = sp.alpha;
      if (prevScene && transP < 1) {
        const inPrev = (prevScene.sprites || []).some((p) => p.name === sp.name && p.portrait === sp.portrait);
        if (!inPrev) alpha *= transP;
      }
      drawSprite(g, { ...sp, alpha }, pal, t, seg.line, seg.line === MW.S.selection.line);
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
    if (scene.title) drawTitle(g, scene.title, t, seg, pal);

    // 额外一次性效果
    if (scene.flash > 0) {
      const k = 1 - clamp((t - seg.start) / 14, 0, 1);
      g.fillStyle = `rgba(255,250,235,${clamp(scene.flash * k, 0, 1)})`; g.fillRect(0, 0, W, H);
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
  }

  function gradeFilter(grade, pal) {
    switch (grade) {
      case 'cold': return 'saturate(.72) contrast(1.08) brightness(.94) hue-rotate(-8deg)';
      case 'warm': return 'saturate(1.1) sepia(.12) brightness(1.02)';
      case 'noir': return 'grayscale(1) contrast(1.16) brightness(.92)';
      case 'bleach': return 'saturate(.38) contrast(1.22) brightness(1.07)';
      case 'sepia': return 'sepia(.55) saturate(.8) brightness(.94)';
      default: return 'none';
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
      return;
    }
    const pal = LOOKS[seg.scene.style] || look();
    const prev = S.tl.segments[seg.index - 1] || null;
    const transP = seg.transition && seg.transition.frames > 0
      ? clamp((t - seg.start) / seg.transition.frames, 0, 1) : 1;

    bctx.save();
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.fillStyle = '#050607'; bctx.fillRect(0, 0, W, H);
    drawScene(bctx, seg.scene, seg, t, pal, prev ? prev.scene : null, prev, transP);
    bctx.restore();

    // 合成 + 调色 + 故障
    ctx.save();
    const grade = seg.scene.grade && seg.scene.grade !== 'none' ? seg.scene.grade : (seg.scene.camera.grade || 'none');
    ctx.filter = gradeFilter(grade, pal);
    ctx.drawImage(buf, 0, 0, W, H);
    ctx.filter = 'none';
    if (seg.scene.glitch > 0) {
      const k = clamp(seg.scene.glitch, 0, 1) * (1 - clamp((t - seg.start) / Math.max(1, seg.frames), 0, 1));
      const slices = 5 + Math.floor(k * 8);
      for (let i = 0; i < slices; i++) {
        const sy = seeded(i + Math.floor(t / 3), 9) * H;
        const sh = 6 + seeded(i, 10) * 40;
        const ox = (seeded(i, 11) - .5) * 60 * k;
        ctx.globalAlpha = .6;
        ctx.drawImage(buf, 0, sy, W, sh, ox, sy, W, sh);
        ctx.globalAlpha = 1;
      }
    }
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
    function onSegment(seg) {
      if (!seg) return;
      if (seg.line === lastSfxLine) return;
      lastSfxLine = seg.line;
      if (!MW.S.playing) return;
      if (MW.S.sound) (seg.scene.sfx || []).forEach(sfx);
      const music = seg.scene.music;
      if (music !== currentBgm) { if (music) startBgm(music); else stopBgm(); }
    }
    function setPlaying(playing) {
      if (bgmAudio) { if (playing && MW.S.sound) bgmAudio.play().catch(() => {}); else bgmAudio.pause(); }
      if (!playing) voices.forEach((a) => { try { a.pause(); } catch (e) {} }); 
    }
    function restart() {
      lastSfxLine = -1;
      if (bgmAudio && MW.S.playing && MW.S.sound) bgmAudio.play().catch(() => {});
    }
    return { unlock, setVolume, startBgm, stopBgm, onSegment, ensure, setPlaying, restart, sfx, audioStream };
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
  };
  function setZoom(z) {
    MW.S.view.zoom = clamp(z, 0.5, 2.2);
    resize(); MW.emit('view');
  }
  MW.setStageZoom = setZoom;
  MW.Sound = Sound;
})();