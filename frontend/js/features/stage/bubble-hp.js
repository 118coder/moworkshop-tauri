/* Layer: feature (stage)
 * Responsibility: HPLabel ratio parsing and tile/bar/tinted-text drawing for bubble main text and header slots.
 * Depends on: injected ctx { clamp, portraitImg, fontStack }.
 * Exposes: MW.Features.Stage.createBubbleHp(ctx) -> { drawHpLabel }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createBubbleHp(ctx = {}) {
    const clamp = ctx.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const portraitImg = ctx.portraitImg;
    const fontStack = ctx.fontStack;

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
        g.font = `400 ${Math.round(fs * 0.7)}px ${fontStack}`;
        g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(ratio.text, sx + barW / 2, y + tileH * 0.5);
      }
      g.restore();
      return true;
    }

    return { drawHpLabel };
  }

  MW.Features.Stage.createBubbleHp = createBubbleHp;
})();
