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
    /* -------- WebGL1 GPU 色度抠像（自动回退 CPU LUT） --------
     * 兼容老显卡/集显/无头 ANGLE D3D11；任意初始化、编译或上下文丢失错误自动回落 CPU 路径。 */
    let glState = null;
    let glDisabled = false;
    function compileShader(gl, type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }
    function makeProgram(gl, vsSrc, fsSrc) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); return null; }
      const prog = gl.createProgram();
      gl.attachShader(prog, vs); gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl.deleteProgram(prog); return null; }
      return prog;
    }
    function makeFbo(gl, w, h) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!ok) { gl.deleteFramebuffer(fbo); gl.deleteTexture(tex); return null; }
      return { tex, fbo, w, h };
    }
    function ensureGl() {
      if (glDisabled) return null;
      if (glState) {
        if (glState.gl.isContextLost()) { glState = null; glDisabled = true; return null; }
        return glState;
      }
      try {
        const canvas = makeCanvas(16, 16);
        const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
        if (!gl) { glDisabled = true; return null; }
        canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); glState = null; glDisabled = true; });
        const vs = `
          attribute vec2 a_pos;
          varying vec2 v_uv;
          void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }
        `;
        const fsKey = `
          precision mediump float;
          uniform sampler2D u_tex;
          uniform float u_flipY;
          uniform float u_premult;
          uniform vec3 u_key;
          uniform float u_useHSV;
          uniform float u_kh;
          uniform float u_hueTol;
          uniform float u_satTarget;
          uniform float u_softWidth;
          uniform float u_rgbInner;
          uniform float u_rgbInner2;
          uniform float u_rgbBand;
          uniform float u_rgbOuter2;
          uniform float u_sp;
          uniform float u_cNorm;
          uniform float u_kdCb;
          uniform float u_kdCr;
          varying vec2 v_uv;
          vec2 calcHS(vec3 c) {
            float mx = max(c.r, max(c.g, c.b));
            float mn = min(c.r, min(c.g, c.b));
            float d = mx - mn;
            float s = mx > 0.0 ? d / mx : 0.0;
            float h = 0.0;
            if (d > 0.0) {
              if (mx == c.r) h = 60.0 * mod((c.g - c.b) / d, 6.0);
              else if (mx == c.g) h = 60.0 * ((c.b - c.r) / d + 2.0);
              else h = 60.0 * ((c.r - c.g) / d + 4.0);
              if (h < 0.0) h += 360.0;
            }
            return vec2(h, s);
          }
          void main() {
            vec2 uv = vec2(v_uv.x, u_flipY > 0.5 ? 1.0 - v_uv.y : v_uv.y);
            vec4 orig = texture2D(u_tex, uv);
            if (orig.a <= 0.001) { gl_FragColor = vec4(0.0); return; }
            vec3 c255 = orig.rgb * 255.0;
            float a = 0.0;
            if (u_useHSV > 0.5) {
              vec2 hs = calcHS(orig.rgb);
              float dh = abs(hs.x - u_kh);
              if (dh > 180.0) dh = 360.0 - dh;
              float ds = max(0.0, u_satTarget - hs.y) / 0.35;
              float dist = length(vec2(dh / u_hueTol, ds));
              if (dist > 1.0) a = clamp((dist - 1.0) / u_softWidth, 0.0, 1.0);
            } else {
              vec3 dr = c255 - u_key;
              float d2 = dot(dr, dr);
              if (d2 > u_rgbInner2) {
                a = d2 >= u_rgbOuter2 ? 1.0 : clamp((sqrt(d2) - u_rgbInner) / u_rgbBand, 0.0, 1.0);
              }
            }
            vec3 outRgb = orig.rgb;
            if (u_sp > 0.0 && u_useHSV > 0.5 && u_cNorm > 1.0) {
              float Y = 0.299 * c255.r + 0.587 * c255.g + 0.114 * c255.b;
              float cb = -0.168736 * c255.r - 0.331264 * c255.g + 0.5 * c255.b;
              float cr = 0.5 * c255.r - 0.418688 * c255.g - 0.081312 * c255.b;
              float proj = cb * u_kdCb + cr * u_kdCr;
              if (proj > 0.0) {
                float f = proj * u_sp;
                float nb = cb - f * u_kdCb;
                float nr = cr - f * u_kdCr;
                outRgb = clamp(vec3(
                  Y + 1.402 * nr,
                  Y - 0.344136 * nb - 0.714136 * nr,
                  Y + 1.772 * nb
                ) / 255.0, 0.0, 1.0);
              }
            }
            float outA = a * orig.a;
            gl_FragColor = u_premult > 0.5 ? vec4(outRgb * outA, outA) : vec4(outRgb, outA);
          }
        `;
        const fsEdge = `
          precision mediump float;
          uniform sampler2D u_tex;
          uniform vec2 u_texel;
          uniform float u_shrink;
          uniform float u_strength;
          uniform float u_flipY;
          uniform float u_premult;
          varying vec2 v_uv;
          void main() {
            vec2 uv = vec2(v_uv.x, u_flipY > 0.5 ? 1.0 - v_uv.y : v_uv.y);
            vec4 center = texture2D(u_tex, uv);
            float v = center.a;
            float target = v;
            for (int dy = -1; dy <= 1; dy++) {
              for (int dx = -1; dx <= 1; dx++) {
                float q = texture2D(u_tex, clamp(uv + vec2(float(dx), float(dy)) * u_texel, 0.0, 1.0)).a;
                target = u_shrink > 0.5 ? min(target, q) : max(target, q);
              }
            }
            float outA = mix(v, target, u_strength);
            gl_FragColor = u_premult > 0.5 ? vec4(center.rgb * outA, outA) : vec4(center.rgb, outA);
          }
        `;
        const fsBlur = `
          precision mediump float;
          uniform sampler2D u_tex;
          uniform sampler2D u_ref;
          uniform vec2 u_dir;
          uniform float u_mix;
          uniform float u_flipY;
          uniform float u_premult;
          varying vec2 v_uv;
          void main() {
            vec2 uv = vec2(v_uv.x, u_flipY > 0.5 ? 1.0 - v_uv.y : v_uv.y);
            vec4 c = texture2D(u_tex, uv);
            float a0 = texture2D(u_tex, clamp(uv - u_dir, 0.0, 1.0)).a;
            float a1 = c.a;
            float a2 = texture2D(u_tex, clamp(uv + u_dir, 0.0, 1.0)).a;
            float blurred = (a0 + a1 + a2) / 3.0;
            float outA = u_mix >= 0.0 ? mix(texture2D(u_ref, uv).a, blurred, u_mix) : blurred;
            gl_FragColor = u_premult > 0.5 ? vec4(c.rgb * outA, outA) : vec4(c.rgb, outA);
          }
        `;
        const pKey = makeProgram(gl, vs, fsKey);
        const pEdge = makeProgram(gl, vs, fsEdge);
        const pBlur = makeProgram(gl, vs, fsBlur);
        if (!pKey || !pEdge || !pBlur) { glDisabled = true; return null; }
        const vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const srcTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;
        glState = { canvas, gl, vbo, srcTex, pKey, pEdge, pBlur, fbos: [null, null, null], fboW: 0, fboH: 0, maxTex };
        return glState;
      } catch (_) {
        glDisabled = true;
        return null;
      }
    }
    function bindQuad(gl, prog) {
      gl.useProgram(prog);
      const loc = gl.getAttribLocation(prog, 'a_pos');
      gl.bindBuffer(gl.ARRAY_BUFFER, glState.vbo);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }
    function keyedVideoGPU(img, w, h, key, tol, soft, spill, edge, feather) {
      const st = ensureGl();
      if (!st || w > st.maxTex || h > st.maxTex) return null;
      const { gl, canvas, srcTex, pKey, pEdge, pBlur } = st;
      try {
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const needFbo = edge !== 0 || feather > 0;
        if (needFbo && (st.fboW !== w || st.fboH !== h || !st.fbos[0] || !st.fbos[1] || (feather > 0 && !st.fbos[2]))) {
          for (let i = 0; i < 3; i++) {
            const need = i < 2 || feather > 0;
            if (!need) continue;
            if (st.fbos[i] && st.fboW === w && st.fboH === h) continue;
            if (st.fbos[i]) { gl.deleteFramebuffer(st.fbos[i].fbo); gl.deleteTexture(st.fbos[i].tex); }
            st.fbos[i] = makeFbo(gl, w, h);
          }
          if (!st.fbos[0] || !st.fbos[1] || (feather > 0 && !st.fbos[2])) return null;
          st.fboW = w; st.fboH = h;
        }
        gl.viewport(0, 0, w, h);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);

        const [kr, kg, kb] = key;
        const [kh, ks] = keyHSV(kr, kg, kb);
        const useHSV = ks > 0.12;
        const kCb = -0.168736 * kr - 0.331264 * kg + 0.5 * kb;
        const kCr = 0.5 * kr - 0.418688 * kg - 0.081312 * kb;
        const cNorm = Math.hypot(kCb, kCr);
        const rgbInner = 12 + tol * 2.4;
        const rgbBand = 3 + soft * 1.6;
        const rgbOuter = rgbInner + rgbBand;

        bindQuad(gl, pKey);
        gl.uniform1i(gl.getUniformLocation(pKey, 'u_tex'), 0);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_flipY'), needFbo ? 0 : 1);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_premult'), needFbo ? 0 : 1);
        gl.uniform3f(gl.getUniformLocation(pKey, 'u_key'), kr, kg, kb);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_useHSV'), useHSV ? 1 : 0);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_kh'), kh);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_hueTol'), 6 + tol * 0.78);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_satTarget'), Math.max(0, ks * 0.55));
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_softWidth'), 0.035 + soft * 0.012);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_rgbInner'), rgbInner);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_rgbInner2'), rgbInner * rgbInner);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_rgbBand'), rgbBand);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_rgbOuter2'), rgbOuter * rgbOuter);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_sp'), spill / 100);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_cNorm'), cNorm);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_kdCb'), cNorm > 1 ? kCb / cNorm : 0);
        gl.uniform1f(gl.getUniformLocation(pKey, 'u_kdCr'), cNorm > 1 ? kCr / cNorm : 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, needFbo ? st.fbos[0].fbo : null);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (!needFbo) return canvas;

        let cur = 0;
        if (edge !== 0) {
          const dst = 1;
          const isFinal = feather <= 0;
          bindQuad(gl, pEdge);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, st.fbos[cur].tex);
          gl.uniform1i(gl.getUniformLocation(pEdge, 'u_tex'), 0);
          gl.uniform2f(gl.getUniformLocation(pEdge, 'u_texel'), 1 / w, 1 / h);
          gl.uniform1f(gl.getUniformLocation(pEdge, 'u_shrink'), edge > 0 ? 1 : 0);
          gl.uniform1f(gl.getUniformLocation(pEdge, 'u_strength'), Math.abs(edge) / 100);
          gl.uniform1f(gl.getUniformLocation(pEdge, 'u_flipY'), isFinal ? 1 : 0);
          gl.uniform1f(gl.getUniformLocation(pEdge, 'u_premult'), isFinal ? 1 : 0);
          gl.bindFramebuffer(gl.FRAMEBUFFER, isFinal ? null : st.fbos[dst].fbo);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          if (isFinal) return canvas;
          cur = dst;
        }
        // 可分离羽化：ref 始终保留未羽化的 cur；利用其余两个 FBO 交替完成水平+垂直模糊（1 或 2 轮）。
        const refIdx = cur;
        const aIdx = (refIdx + 1) % 3;
        const bIdx = (refIdx + 2) % 3;
        const passes = feather >= 40 ? 2 : 1;
        const fMix = feather / 100;
        bindQuad(gl, pBlur);
        gl.uniform1i(gl.getUniformLocation(pBlur, 'u_tex'), 0);
        gl.uniform1i(gl.getUniformLocation(pBlur, 'u_ref'), 1);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, st.fbos[refIdx].tex);
        let srcIdx = refIdx;
        for (let pass = 0; pass < passes; pass++) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, st.fbos[srcIdx].tex);
          gl.uniform2f(gl.getUniformLocation(pBlur, 'u_dir'), 1 / w, 0);
          gl.uniform1f(gl.getUniformLocation(pBlur, 'u_mix'), -1);
          gl.uniform1f(gl.getUniformLocation(pBlur, 'u_flipY'), 0);
          gl.uniform1f(gl.getUniformLocation(pBlur, 'u_premult'), 0);
          gl.bindFramebuffer(gl.FRAMEBUFFER, st.fbos[aIdx].fbo);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          const isFinal = pass === passes - 1;
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, st.fbos[aIdx].tex);
          gl.uniform2f(gl.getUniformLocation(pBlur, 'u_dir'), 0, 1 / h);
          gl.uniform1f(gl.getUniformLocation(pBlur, 'u_mix'), isFinal ? fMix : -1);
          gl.uniform1f(gl.getUniformLocation(pBlur, 'u_flipY'), isFinal ? 1 : 0);
          gl.uniform1f(gl.getUniformLocation(pBlur, 'u_premult'), isFinal ? 1 : 0);
          gl.bindFramebuffer(gl.FRAMEBUFFER, isFinal ? null : st.fbos[bIdx].fbo);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          srcIdx = bIdx;
        }
        return canvas;
      } catch (_) {
        glDisabled = true;
        return null;
      }
    }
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
      if (cache && cache.sig === sig) return cache.canvas;
      // 优先走 WebGL1 GPU 抠像（老显卡/集显/上下文丢失自动回退下方 CPU LUT）；
      // 将 GPU 结果同步拷入该 rec 独立的 2D canvas，保证返回类型兼容 getContext('2d') 且多实例不互相覆盖。
      const gpuOut = keyedVideoGPU(img, w, h, key, tol, soft, spill, edge, feather);
      if (gpuOut) {
        if (!cache) { cache = { canvas: makeCanvas(w, h), ctx: null, sig: '' }; videoKeys.set(rec, cache); }
        if (cache.canvas.width !== w || cache.canvas.height !== h) { cache.canvas.width = w; cache.canvas.height = h; cache.ctx = null; }
        const cg = cache.ctx || (cache.ctx = cache.canvas.getContext('2d'));
        cg.globalCompositeOperation = 'copy';
        cg.drawImage(gpuOut, 0, 0);
        cg.globalCompositeOperation = 'source-over';
        cache.sig = sig;
        return cache.canvas;
      }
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
