/* Layer: feature (stage)
 * Responsibility: Stage background selection: transparent checkerboard preview, solid keys, image/GIF placement and procedural painter dispatch.
 * Depends on: injected ctx { width, height, MW, painters, getOffline, getProofing, getImage, gifFrame, requireAsset, invalidate, getCollecting, getBctx, makeCanvas, previewStats }.
 * Exposes: MW.Features.Stage.createStageBackground(ctx) -> { paintBg, resetBackdrop }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createStageBackground(ctx = {}) {
    const W = Number(ctx.width) || 1920, H = Number(ctx.height) || 1080;
    const MW = ctx.MW || window.MW;
    const painters = ctx.painters || {};
    const { paintStreet, paintHall, paintStudy, paintWindow, paintVoid } = painters;
    const getOffline = typeof ctx.getOffline === 'function' ? ctx.getOffline : () => false;
    const getProofing = typeof ctx.getProofing === 'function' ? ctx.getProofing : () => false;
    const getImage = ctx.getImage;
    const gifFrame = ctx.gifFrame;
    const requireAsset = ctx.requireAsset;
    const invalidate = ctx.invalidate;
    const getCollecting = typeof ctx.getCollecting === 'function' ? ctx.getCollecting : () => null;
    const getBctx = typeof ctx.getBctx === 'function' ? ctx.getBctx : () => null;
    const makeCanvas = ctx.makeCanvas;
    const previewStats = ctx.previewStats || { reusedBackgrounds: 0 };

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
      const collecting = getCollecting();
      if(!collecting||g!==getBctx()||g.globalAlpha!==1||g.globalCompositeOperation!=='source-over'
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
        if (!getOffline()) {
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
        } else if (rec && rec.error && !getProofing() && !getOffline()) {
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
    function resetBackdrop() { staticBackdrop = null; }

    return { paintBg, resetBackdrop };
  }

  MW.Features.Stage.createStageBackground = createStageBackground;
})();
