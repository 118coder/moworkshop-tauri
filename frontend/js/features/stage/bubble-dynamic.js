/* Layer: feature (stage)
 * Responsibility: Echo DynamicBubble nine-slice drawing, stretched layout metrics and header slot positioning.
 * Depends on: injected ctx { W, H, MW, clamp, customFontFamily, echoWrapModeOf, labelSpans, layoutText, baselineOffset, bubbleFontHeight }.
 * Exposes: MW.Features.Stage.createBubbleDynamic(ctx) -> { drawDynamicNineSlice, dynamicBubbleMetrics, dynamicHeaderMetrics }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createBubbleDynamic(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const customFontFamily = ctx.customFontFamily;
    const echoWrapModeOf = ctx.echoWrapModeOf;
    const labelSpans = ctx.labelSpans;
    const layoutText = ctx.layoutText;
    const baselineOffset = ctx.baselineOffset;
    const bubbleFontHeight = ctx.bubbleFontHeight;

    // Echo DynamicBubble 九宫切片：切片坐标在“已按 scale 缩放后的底图坐标”上，
    // 源图仍取原始分辨率（按 mw/natW 比例映射）；目标尺寸由 lay 的 xlim/ylim 决定。
    function drawDynamicNineSlice(g, img, dx, dy, lay, fillMode) {
      const { mw, mh, x1, y1, x2, y2, xlim, ylim, W, H } = lay;
      const natW = img.naturalWidth || img.width, natH = img.naturalHeight || img.height;
      if (!natW || !natH) return;
      const sxScaled = [0, x1, x2, mw], syScaled = [0, y1, y2, mh];
      const sx = sxScaled.map((v) => v * natW / mw), sy = syScaled.map((v) => v * natH / mh);
      const dxs = [dx, dx + x1, dx + x1 + xlim, dx + W];
      const dys = [dy, dy + y1, dy + y1 + ylim, dy + H];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const sw = sx[c + 1] - sx[c], sh = sy[r + 1] - sy[r];
          const tw = dxs[c + 1] - dxs[c], th = dys[r + 1] - dys[r];
          if (sw <= 0 || sh <= 0 || tw <= 0 || th <= 0) continue;
          if (fillMode === 'collage' && (r === 1 || c === 1)) {
            const tileW = Math.max(1, sxScaled[c + 1] - sxScaled[c]);
            const tileH = Math.max(1, syScaled[r + 1] - syScaled[r]);
            g.save();
            g.beginPath(); g.rect(dxs[c], dys[r], tw, th); g.clip();
            for (let py = 0; py < th - 0.01; py += tileH) {
              for (let px = 0; px < tw - 0.01; px += tileW) {
                g.drawImage(img, sx[c], sy[r], sw, sh, dxs[c] + px, dys[r] + py, tileW, tileH);
              }
            }
            g.restore();
          } else {
            g.drawImage(img, sx[c], sy[r], sw, sh, dxs[c], dys[r], tw, th);
          }
        }
      }
    }

    // 回声 DynamicBubble.draw()：九宫切片以缩放后的底图坐标为基准（scale 先缩放底图），
    // 按文本实际宽/高撑开气泡；主文本固定在 (mt_pos.x, mt_pos.y + i*字号*行距)，
    // 头文本在 ht_pos，若超过 mt_end 则随拉伸区顺移；fit_axis 固定某一轴。
    function dynamicBubbleMetrics(g, b, img, textOverride) {
      const natW = img?.naturalWidth || img?.width || 0, natH = img?.naturalHeight || img?.height || 0;
      const scale = Number(b.imageScale) > 0 ? Number(b.imageScale) : 1;
      const mw = Math.max(1, Math.trunc(natW * scale)), mh = Math.max(1, Math.trunc(natH * scale));
      const fs = b.fontSize || 40;
      const family = customFontFamily(b.font);
      const ld = Number(b.lineDistance) > 0 ? Number(b.lineDistance) : 1.5;
      const wrapMode = echoWrapModeOf(b);
      const spans = textOverride != null ? MW.parseRich(textOverride) : MW.displaySpans(b);
      const forceManual = textOverride == null && typeof b.text === 'string' && b.text.startsWith('^');
      let lines = layoutText(g, spans, fs, 0, b.lineLimit || 0, b.glyphScale || 1, family, wrapMode, forceManual);
      if (!lines.length || !lines.some((l) => l.chars.length)) {
        lines = layoutText(g, MW.parseRich(' '), fs, 0, b.lineLimit || 0, 1, family, wrapMode);
      }
      const asc = baselineOffset(g, family, fs);
      let xlim = Math.max(1, Math.ceil(Math.max(0, ...lines.map((l) => l.width))));
      let ylim = Math.max(1, (lines.length - 1) * fs * ld + bubbleFontHeight(g, family, fs));
      const x1 = clamp(Number.isFinite(Number(b.textX)) ? Number(b.textX) : 0, 0, Math.max(0, mw - 1));
      const y1 = clamp(Number.isFinite(Number(b.textY)) ? Number(b.textY) : 0, 0, Math.max(0, mh - 1));
      const end = Array.isArray(b.mtEnd) ? b.mtEnd : [mw, mh];
      const x2 = clamp(Number.isFinite(Number(end[0])) ? Number(end[0]) : mw, x1 + 1, mw);
      const y2 = clamp(Number.isFinite(Number(end[1])) ? Number(end[1]) : mh, y1 + 1, mh);
      if (b.fitAxis === 'vertical') xlim = Math.max(1, x2 - x1);
      else if (b.fitAxis === 'horizontal') ylim = Math.max(1, y2 - y1);
      const W = Math.max(1, Math.round(xlim + x1 + (mw - x2)));
      const H = Math.max(1, Math.round(ylim + y1 + (mh - y2)));
      const rows = lines.map((line, i) => ({ line, x: x1, top: y1 + i * fs * ld, baseline: y1 + i * fs * ld + asc }));
      return { mw, mh, x1, y1, x2, y2, xlim, ylim, W, H, lines, rows, family, fontSize: fs, ascent: asc };
    }

    function dynamicHeaderMetrics(g, b, lay) {
      const h = Array.isArray(b.headers) && b.headers.length ? b.headers[0] : null;
      if (!h || (!h.text && !h.hpStyle)) return null;
      const hfs = h.fontSize || b.headerFontSize || 40;
      const family = customFontFamily(h.font || '');
      const hx0 = Number.isFinite(Number(h.x)) ? Number(h.x) : 0;
      const hy0 = Number.isFinite(Number(h.y)) ? Number(h.y) : 0;
      const hx = hx0 > lay.x2 ? hx0 - lay.x2 + lay.x1 + lay.xlim : hx0;
      const hy = hy0 > lay.y2 ? hy0 - lay.y2 + lay.y1 + lay.ylim : hy0;
      const spans = labelSpans(h.text || '');
      const wrapMode = echoWrapModeOf(b);
      const hlines = layoutText(g, spans, hfs, 0, h.lineLimit || 0, 1, family, wrapMode);
      const line = hlines[0] || { chars: [], width: 0 };
      const ascent = baselineOffset(g, family, hfs);
      return { h, hfs, family, hx, hy, line, baseline: hy + ascent };
    }

    return { drawDynamicNineSlice, dynamicBubbleMetrics, dynamicHeaderMetrics };
  }

  MW.Features.Stage.createBubbleDynamic = createBubbleDynamic;
})();
