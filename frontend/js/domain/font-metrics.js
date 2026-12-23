/* Layer: domain
 * Responsibility: 解析字体文件（sfnt: TTF/OTF）的 head/hhea/OS-2 度量，复刻回声工坊（pygame/SDL_ttf/FreeType）
 *                 的文字行度量：行顶 = 渲染表面顶，基线 = 行顶 + 上伸部 ascender；与行距/行高无关。
 * Depends on: none (pure ArrayBuffer parsing; no DOM).
 * Exposes: MW.FontMetrics = { parse(buffer), ascentPx(metrics,size), lineHeightPx(metrics,size) }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});

  function tagAt(dv, off) {
    return String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
  }

  // FreeType 规则：OS/2 fsSelection 的 USE_TYPO_METRICS(bit7) 开启时用 typo 度量，否则用 hhea；
  // SDL_ttf 的 Font.get_ascent/height 就取自这套 FreeType 度量，而不是浏览器 Canvas 的 win 度量。
  function parse(buffer) {
    try {
      if (!buffer || !buffer.byteLength || buffer.byteLength < 12) return null;
      const dv = new DataView(buffer);
      if (tagAt(dv, 0) === 'ttcf') return null; // 字体集合先按未知字体回退到 Canvas 度量
      const numTables = dv.getUint16(4, false);
      if (!numTables || numTables > 512) return null;
      let upm = 0, hhea = null, os2 = null;
      for (let i = 0; i < numTables; i++) {
        const rec = 12 + i * 16;
        if (rec + 16 > buffer.byteLength) break;
        const tag = tagAt(dv, rec);
        const off = dv.getUint32(rec + 8, false), len = dv.getUint32(rec + 12, false);
        if (!off || !len || off + len > buffer.byteLength) continue;
        if (tag === 'head' && len >= 54 && !upm) upm = dv.getUint16(off + 18, false);
        else if (tag === 'hhea' && len >= 10 && !hhea) hhea = {
          ascent: dv.getInt16(off + 4, false),
          descent: dv.getInt16(off + 6, false),
          lineGap: dv.getInt16(off + 8, false),
        };
        else if (tag === 'OS/2' && len >= 74 && !os2) os2 = {
          fsSelection: dv.getUint16(off + 62, false),
          typoAscent: dv.getInt16(off + 68, false),
          typoDescent: dv.getInt16(off + 70, false),
          typoLineGap: dv.getInt16(off + 72, false),
        };
      }
      if (!upm || upm < 16 || upm > 65535) return null;
      let asc, desc, gap;
      if (os2 && (os2.fsSelection & 0x80) && (os2.typoAscent || os2.typoDescent)) {
        asc = os2.typoAscent; desc = os2.typoDescent; gap = os2.typoLineGap;
      } else if (hhea && (hhea.ascent || hhea.descent)) {
        asc = hhea.ascent; desc = hhea.descent; gap = hhea.lineGap;
      } else if (os2) {
        asc = os2.typoAscent; desc = os2.typoDescent; gap = os2.typoLineGap;
      } else {
        return null;
      }
      const ascent = Math.abs(asc) / upm;
      const descent = Math.abs(desc) / upm;
      if (!(ascent > 0) || !(descent >= 0) || !Number.isFinite(ascent) || !Number.isFinite(descent)) return null;
      return Object.freeze({ unitsPerEm: upm, ascent, descent, lineGap: Math.abs(gap || 0) / upm });
    } catch (_) {
      return null;
    }
  }

  // 与 SDL_ttf FT_CEIL 一致：向上取整；减去极小量避免浮点误差把整数抬高一格。
  function ascentPx(metrics, size) {
    return metrics && metrics.ascent > 0 ? Math.ceil(metrics.ascent * size - 1e-4) : null;
  }
  function lineHeightPx(metrics, size) {
    return metrics && metrics.ascent > 0 ? Math.ceil((metrics.ascent + metrics.descent) * size - 1e-4) : Math.ceil(size * 1.2);
  }

  MW.FontMetrics = Object.freeze({ parse, ascentPx, lineHeightPx });
})();
