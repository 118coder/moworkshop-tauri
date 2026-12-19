/* Layer: domain
 * Responsibility: Pure canvas-fit math for media preview (PR "set to frame size" / AE "fit to comp": contain/cover + centered; legacy height/anchor mode).
 * Depends on: window.MW.Shared (roundTo).
 * Exposes: MW.CanvasFit = { contain, cover, heightAnchor, usesHeightAnchor }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  const roundTo = (MW.Shared && MW.Shared.roundTo) || ((n, digits = 3) => {
    const p = Math.pow(10, digits);
    return Math.round(n * p) / p;
  });

  /** 等比缩放到完整落入画布并居中（contain）。scale 保留 3 位小数，pos 为整数像素。 */
  function contain(W, H, iw, ih) {
    const scale = Math.max(0.01, roundTo(Math.min(W / iw, H / ih), 3));
    const pos = [Math.round((W - iw * scale) / 2), Math.round((H - ih * scale) / 2)];
    return { scale, pos };
  }

  /** 等比缩放到铺满画布并居中（cover），超出画布的部分自然裁切。scale 保留 3 位小数，pos 为整数像素（可为负）。 */
  function cover(W, H, iw, ih) {
    const scale = Math.max(0.01, roundTo(Math.max(W / iw, H / ih), 3));
    const pos = [Math.round((W - iw * scale) / 2), Math.round((H - ih * scale) / 2)];
    return { scale, pos };
  }

  /** 旧 height + bottom 锚点模式：按目标高度等比适配，底部中心对齐。 */
  function heightAnchor(W, H, baseH, iw, ih) {
    const h = Math.max(1, Number(baseH) || 1000);
    const targetH = Math.min(H, W * ih / iw);
    const scale = Math.max(0.01, roundTo(targetH / h, 3));
    const pos = [Math.round(W / 2), Math.round((H + targetH) / 2)];
    return { scale, pos };
  }

  function usesHeightAnchor(args, type) {
    const a = args || {};
    return a.height != null || (type === 'Animation' && a.anchor === 'bottom');
  }

  MW.CanvasFit = { contain, cover, heightAnchor, usesHeightAnchor };
})();
