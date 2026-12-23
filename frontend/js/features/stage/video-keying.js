/* Layer: feature (stage)
 * Responsibility: Ultra Key v2 video chroma keying (HSV/RGB LUT), spill suppression, edge morph/feather and key color sampling.
 * Depends on: injected ctx { MW, clamp, num, makeCanvas, getOffline, getRenderScale, morphKeyAlpha }.
 * Exposes: MW.Features.Stage.createVideoKeying(ctx) -> { keyedVideo, sampleKeyColor, sampleKeyBorder }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createVideoKeying(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const num = ctx.num;
    const makeCanvas = ctx.makeCanvas;
    const getOffline = typeof ctx.getOffline === 'function' ? ctx.getOffline : () => false;
    const getRenderScale = typeof ctx.getRenderScale === 'function' ? ctx.getRenderScale : () => 1;
    const morphKeyAlpha = ctx.morphKeyAlpha;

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
      const maxDim = (getOffline() || getRenderScale() >= 1) ? 1280 : 960;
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

    return { keyedVideo, sampleKeyColor, sampleKeyBorder };
  }

  MW.Features.Stage.createVideoKeying = createVideoKeying;
})();
