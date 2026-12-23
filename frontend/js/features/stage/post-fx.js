/* Layer: feature (stage)
 * Responsibility: Reusable offscreen buffers, pixel/channel post effects, lens overlays, instant FX shots and 22 transition compositors.
 * Depends on: injected ctx { width, height, MW, clamp, seeded, mod, num, smooth, ease, makeCanvas, getBufSize, getDefaultSource, getRenderScale, isProofing }.
 * Exposes: MW.Features.Stage.createPostFx(ctx) -> { aux, auxCanvas, syncSize, paintBlurredBackground, applyChroma, drawChannels, drawLens, drawFxShot, compositeTransition }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createPostFx(ctx = {}) {
    const W = Number(ctx.width) || 1920, H = Number(ctx.height) || 1080;
    const QW = W / 4, QH = H / 4, HW = W / 2, HH = H / 2;
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const seeded = ctx.seeded;
    const mod = ctx.mod;
    const num = ctx.num;
    const smooth = ctx.smooth;
    const ease = ctx.ease;
    const makeCanvas = ctx.makeCanvas;
    const getBufSize = typeof ctx.getBufSize === 'function' ? ctx.getBufSize : () => ({ w: W, h: H });
    const getDefaultSource = typeof ctx.getDefaultSource === 'function' ? ctx.getDefaultSource : () => null;
    const getRenderScale = typeof ctx.getRenderScale === 'function' ? ctx.getRenderScale : () => 1;
    const isProofing = typeof ctx.isProofing === 'function' ? ctx.isProofing : () => false;

    // 复用的离屏画布：缩图、色差、转场、背景虚化
    let qbuf, qctx, hbuf, hctx, chan = [], abuf, actx, bgbuf, bgctx, tbuf, tctx, mbuf, mctx, noiseTile, cbuf, cctx;
    function aux() {
      if (qbuf) return;
      const { w: bw, h: bh } = getBufSize();
      qbuf = makeCanvas(QW, QH); qctx = qbuf.getContext('2d');
      hbuf = makeCanvas(HW, HH); hctx = hbuf.getContext('2d');
      chan = [0, 1, 2].map(() => makeCanvas(HW, HH).getContext('2d'));
      abuf = makeCanvas(bw, bh); actx = abuf.getContext('2d');
      bgbuf = makeCanvas(HW, HH); bgctx = bgbuf.getContext('2d');
      tbuf = makeCanvas(bw, bh); tctx = tbuf.getContext('2d');
      mbuf = makeCanvas(bw, bh); mctx = mbuf.getContext('2d');
    }
    function syncSize(rw, rh) {
      if (abuf && (abuf.width !== rw || abuf.height !== rh)) {
        abuf.width = rw; abuf.height = rh; tbuf.width = rw; tbuf.height = rh; mbuf.width = rw; mbuf.height = rh;
      }
    }
    function auxCanvas() {
      aux();
      return { abuf, actx, tbuf, tctx, mbuf, mctx };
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
    function drawLens(g, scene, t, seg, source) {
      if (source === undefined) source = getDefaultSource();
      if (!isProofing() && MW.Preferences?.current?.performanceMode) return;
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
            const img = sp.portrait ? ctx.portraitImg(sp.portrait, sp.color) : null;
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
    const portraitImg = ctx.portraitImg || (() => null);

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
      const rs = getRenderScale();
      const full = (img) => g.drawImage(img, 0, 0, W, H);
      // 遮罩类：先画出发画面，再把到达画面「挖」出形状盖上去
      // 遮罩类：先把形状画在专门的遮罩画布上，再一次性「挖」出到达画面，盖在出发画面上。
      // （不能一边画形状一边挖：那样每画一个形状都会把其它的地方清掉。）
      const reveal = (mask) => {
        mctx.setTransform(rs, 0, 0, rs, 0, 0); mctx.globalAlpha = 1; mctx.globalCompositeOperation = 'source-over';
        mctx.clearRect(0, 0, W, H); mctx.fillStyle = '#fff'; mask(mctx);
        tctx.setTransform(rs, 0, 0, rs, 0, 0); tctx.globalAlpha = 1; tctx.globalCompositeOperation = 'source-over';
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
          tctx.setTransform(rs, 0, 0, rs, 0, 0); tctx.globalAlpha = 1; tctx.globalCompositeOperation = 'source-over';
          tctx.drawImage(A, 0, 0, W, H); tctx.globalAlpha = e; tctx.drawImage(B, 0, 0, W, H); tctx.globalAlpha = 1;
          drawChannels(g, tbuf, (1 - Math.abs(p - .5) * 2) * 46);
          break;
        }
        default: full(A); g.globalAlpha = e; full(B); g.globalAlpha = 1; break;
      }
    }

    function paintBlurredBackground(g, bgblur, bg, t, pal, s, paintBg) {
      aux();
      bgctx.setTransform(1, 0, 0, 1, 0, 0); bgctx.globalAlpha = 1; bgctx.clearRect(0, 0, HW, HH);
      bgctx.save(); bgctx.scale(HW / W, HH / H); paintBg(bgctx, bg, t, pal, s); bgctx.restore();
      g.save(); g.filter = `blur(${(bgblur * 9).toFixed(1)}px)`; g.drawImage(bgbuf, 0, 0, W, H); g.filter = 'none'; g.restore();
    }

    function applyChroma(src, amount, rScale) {
      aux();
      actx.save(); actx.setTransform(rScale, 0, 0, rScale, 0, 0); actx.globalAlpha = 1; actx.globalCompositeOperation = 'source-over';
      actx.clearRect(0, 0, W, H); drawChannels(actx, src, amount); actx.restore();
      return abuf;
    }

    return { aux, auxCanvas, syncSize, paintBlurredBackground, applyChroma, drawChannels, drawLens, drawFxShot, compositeTransition };
  }

  MW.Features.Stage.createPostFx = createPostFx;
})();
