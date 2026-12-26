/* Layer: feature (stage)
 * Responsibility: Asset lookup/caching: image records, wildcard frame lists, voice envelopes, Spine/GIF frame adaptation and scene preload.
 * Depends on: injected ctx { MW, gif, makeCanvas, getOffline, getCollecting, getVisibleImages, invalidate, setCollecting }.
 * Exposes: MW.Features.Stage.createStageAssets(ctx) -> { requireAsset, trackVideo, readyImg, wildcardFrames, voiceEnvelope, spineFrame, gifFrame, resolveAnimAsset, getImage, portraitImg, preloadAsset, preloadSeg, preload, beginFrameDeps, endFrameDeps, getFrameImageRecords, reset }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createStageAssets(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const Gif = ctx.gif || null;
    const makeCanvas = ctx.makeCanvas;
    const getOffline = typeof ctx.getOffline === 'function' ? ctx.getOffline : () => false;
    const getCollecting = typeof ctx.getCollecting === 'function' ? ctx.getCollecting : () => null;
    const getVisibleImages = typeof ctx.getVisibleImages === 'function' ? ctx.getVisibleImages : () => new Set();
    const invalidate = typeof ctx.invalidate === 'function' ? ctx.invalidate : () => {};
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));

    const frameImages = new Set();
    let imgCache = new Map();   // url -> {img, ready}
    const wildcardCache = new Map(); // pattern -> { frames: string[], loading: Promise|null }
    const voiceEnvCache = new Map(); // "asset|fps|tick" -> { env: number[], loading: Promise|null }
    let frameDependencies = null;
    // 只收集本次绘制真正用到的依赖；后台预热不应阻塞当前画面。
    function requireAsset(rec, pending) {
      if(rec && (rec.loading || rec.state==='failed' || rec.loadError)) frameDependencies?.add(rec);
      const collecting = getCollecting();
      if (!collecting || !rec) return;
      if (!pending) { rec.waitAt = 0; return; }
      const now = performance.now();
      if (!rec.waitAt) rec.waitAt = now;
      const remaining = 5000 - (now - rec.waitAt);
      // 资源一直不回包时允许原来的缺失素材提示/占位，迟到的就绪事件仍会重绘最新帧。
      if (remaining > 0) collecting.wait = Math.min(collecting.wait, remaining);
      else collecting.stalled = true;
    }
    function trackVideo(rec) {
      requireAsset(rec, !rec.error && (!rec.ready || rec.el.seeking || rec.el.readyState < 2));
    }
    function trimImages() {
      if (imgCache.size < 72) return;
      const visibleImages = getVisibleImages(), collecting = getCollecting(), offline = getOffline();
      for (const [key,r] of imgCache) {
        if ((!r.ready && !r.error) || visibleImages.has(key) || collecting?.images.has(key) || (offline && frameImages.has(key))) continue;
        imgCache.delete(key);
        if (imgCache.size < 64) break;
      }
    }

    // 离线出片静态帧复用需要区分静态 PNG/WebP 与 APNG/动态 WebP；
    // 只读文件前 4KB 探测 acTL（APNG）或 VP8X 动画位 / ANIM（动态 WebP），结果永久缓存。
    const animProbeCache = new Map();
    function checkStaticImage(url, rec) {
      if (!getOffline() || !url || !rec) return;
      const clean = String(url).split('?')[0].toLowerCase();
      const pathPart = (() => {
        try {
          const m = String(url).match(/[?&]path=([^&]+)/);
          return m ? decodeURIComponent(m[1]).toLowerCase() : clean;
        } catch (_) { return clean; }
      })();
      if (/\.(?:jpe?g|bmp)$/i.test(pathPart)) { rec.isAnimated = false; return; }
      if (!/\.(?:png|webp)$/i.test(pathPart)) return;
      if (animProbeCache.has(url)) { rec.isAnimated = animProbeCache.get(url); return; }
      rec.isAnimated = null; // unknown until probed -> conservative (do not reuse)
      fetch(url, { headers: { Range: 'bytes=0-4095' } }).then(r => {
        if (!r.ok && r.status !== 206) throw 0;
        return r.arrayBuffer();
      }).then(buf => {
        const b = new Uint8Array(buf);
        let animated = false;
        if (pathPart.endsWith('.png') && b.length >= 16 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
          // 扫描 PNG chunk：acTL 出现在首个 IDAT 之前即 APNG；若前 4KB 未见 IDAT/IEND 则保守视作动态。
          let pos = 8, decided = false;
          while (pos + 8 <= b.length) {
            const len = ((b[pos] << 24) | (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3]) >>> 0;
            const type = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
            if (type === 'acTL') { animated = true; decided = true; break; }
            if (type === 'IDAT' || type === 'IEND') { decided = true; break; }
            pos += 12 + len;
          }
          if (!decided) animated = true;
        } else if (pathPart.endsWith('.webp') && b.length >= 21 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) {
          const vp8 = String.fromCharCode(b[12], b[13], b[14], b[15]);
          if (vp8 === 'VP8X' && (b[20] & 0x02)) animated = true;
        }
        animProbeCache.set(url, animated);
        rec.isAnimated = animated;
      }).catch(() => {
        animProbeCache.set(url, true);
        rec.isAnimated = true;
      });
    }
    function isStaticImage(key) {
      if (!key) return true;
      if (MW.isBuiltinMedia?.(key)) return true;
      if (MW.hasWildcard?.(key)) return false;
      const resolved = key === 'bai' || key === 'hei' ? key + '-normal' : key;
      if (/^(?:bai|hei)(?:-[a-z]+)?$/.test(resolved)) return true;
      const url = MW.assetURL(resolved);
      if (!url) return false;
      if (/\.(?:jpe?g|bmp)$/i.test(resolved)) return true;
      const rec = imgCache.get(url);
      if (rec && rec.isAnimated === false) return true;
      if (animProbeCache.get(url) === false) return true;
      return false;
    }

    function readyImg(rec) {
      return rec && rec.ready && !rec.error && rec.img?.complete && rec.img.naturalWidth > 0 ? rec.img : null;
    }

    function wildcardFrames(key, warm = false) {
      if (!MW.hasWildcard?.(key)) return null;
      const raw = String(key).trim();
      const cacheKey = `${MW.S.source?.path || ''}::${raw}`;
      let rec = wildcardCache.get(cacheKey);
      if (!rec) {
        rec = { frames: [], loading: null };
        wildcardCache.set(cacheKey, rec);
        if (MW.api?.assetFrames) {
          rec.loading = MW.api.assetFrames(raw).then((r) => {
            rec.frames = Array.isArray(r?.frames) ? r.frames : [];
            if (wildcardCache.get(cacheKey) === rec) rec.frames.slice(0, 2).forEach(f => getImage(f, true));
          }).catch(e => { rec.frames = []; if(getOffline())rec.loadError=e; }).finally(() => {
            rec.loading = null;
            if (wildcardCache.get(cacheKey) === rec) invalidate();
          });
        }
      }
      if (!warm) requireAsset(rec, !!rec.loading);
      return rec;
    }

    function voiceEnvelope(asset, fps, tick, warm = false) {
      if (!asset) return null;
      const key = `${asset}|${fps}|${tick}`;
      let rec = voiceEnvCache.get(key);
      if (!rec) {
        rec = { env: null, loading: null };
        voiceEnvCache.set(key, rec);
        if (MW.api?.audioEnvelope) {
          rec.loading = MW.api.audioEnvelope(asset, fps, tick).then((r) => {
            rec.env = Array.isArray(r?.envelope) ? r.envelope : [];
          }).catch(e => { rec.env = []; if(getOffline())rec.loadError=e; }).finally(() => {
            rec.loading = null;
            if (voiceEnvCache.get(key) === rec) invalidate();
          });
        }
      }
      if (!warm) requireAsset(rec, !!rec.loading);
      return rec;
    }

    function spineFrame(key,t,actor,fps) {
      if (MW.Live2D?.is(key)) return MW.Live2D.frame(key,t,actor,requireAsset,fps);
      return MW.Spine?.frame(key,t,actor,requireAsset,fps);
    }
    /* GIF 时间基准对齐 Spine 的 per-actor clock：角色第一次出场的帧为 0，
       之后每句都沿用同一时钟取模，所以换句不会从第一帧重来；背景按首次出现的媒体帧计时。 */
    let gifClockTl = null, gifFirstByActor = new Map(), gifFirstByKey = new Map();
    function gifRebuildClocks() {
      const tl = MW.S?.tl;
      if (gifClockTl === tl) return;
      gifClockTl = tl;
      gifFirstByActor = new Map();
      gifFirstByKey = new Map();
      for (const seg of tl?.segments || []) {
        const at = seg.stmtStart ?? seg.start ?? 0;
        for (const sp of seg.scene?.sprites || []) {
          if (!sp || !sp.portrait) continue;
          const actor = sp.name || sp.slot;
          if (actor != null && !gifFirstByActor.has(actor)) gifFirstByActor.set(actor, at);
          if (!gifFirstByKey.has(sp.portrait)) gifFirstByKey.set(sp.portrait, at);
          for (const l of sp.layers || []) if (l.portrait && !gifFirstByKey.has(l.portrait)) gifFirstByKey.set(l.portrait, at);
        }
        const bg = seg.scene?.background?.key;
        if (bg) {
          if (!gifFirstByKey.has(bg)) gifFirstByKey.set(bg, at);
          const bare = String(bg).replace(/^bg:/i, '');
          if (!gifFirstByKey.has(bare)) gifFirstByKey.set(bare, at);
        }
      }
    }
    function gifFirst(key, actor) {
      gifRebuildClocks();
      if (actor != null && gifFirstByActor.has(actor)) return gifFirstByActor.get(actor);
      return gifFirstByKey.has(key) ? gifFirstByKey.get(key) : 0;
    }
    function gifFrame(key, t, actor) {
      if (!Gif || !key) return null;
      return Gif.frame(key, t, { fps: MW.S.tl?.fps || 30, first: gifFirst(key, actor) });
    }
    function resolveAnimAsset(key, tickIdx = 0) {
      if (!key || MW.isBuiltinMedia?.(key)) return null;
      const wc = wildcardFrames(key);
      if (wc) {
        if (!wc.frames.length) return null;
        const idx = clamp(Math.floor(tickIdx), 0, wc.frames.length - 1);
        const img = readyImg(getImage(wc.frames[idx]));
        if (!getOffline() && wc.frames.length > 1) {
          for (let d = 1; d <= Math.min(2, wc.frames.length - 1); d++) getImage(wc.frames[(idx+d) % wc.frames.length], true);
        }
        return img;
      }
      return readyImg(getImage(key));
    }

    /* ---------------- 素材加载 ---------------- */
    function getImage(key, warm = false) {
      if (!key || MW.isBuiltinMedia?.(key) || MW.hasWildcard?.(key)) return null;
      const url = MW.assetURL(key === 'bai' || key === 'hei' ? key + '-normal' : key);
      if (!url) return null;
      if (!warm) {
        if (frameDependencies) frameImages.add(url);
        getCollecting()?.images.add(url);
      }
      let rec = imgCache.get(url);
      if (rec) {
        if (!warm) { imgCache.delete(url); imgCache.set(url, rec); }
      } else {
        trimImages();
        rec = { img: new Image(), ready: false, url };
        imgCache.set(url, rec);
        const done = ok => {
          if (imgCache.get(url) !== rec) return;
          rec.ready = ok; rec.error = !ok;
          invalidate(); MW.emit('asset-loaded', url);
        };
        rec.img.onload = () => {
          // 预热图在后台先解码完（并在小画布上触碰一次完成纹理上传）再标记 ready；
          // 切场景首帧不必再同步解码/上传 4K 图，避免像“强制刷新”一样停一下再跳新画面。
          if (warm && !getOffline() && rec.img.decode) {
            rec.img.decode().then(() => {
              try { const warmCanvas = makeCanvas(2, 2); warmCanvas.getContext('2d').drawImage(rec.img, 0, 0, 2, 2); } catch (_) {}
              done(true);
            }, () => done(true));
          } else done(true);
        };
        rec.img.onerror = () => done(false);
        if (warm && !getOffline()) rec.img.decoding = 'async';
        rec.img.src = url;
        checkStaticImage(url, rec);
      }
      if (!warm) requireAsset(rec, !rec.ready && !rec.error);
      return rec;
    }

    // 内置立绘也是透明 PNG。保留原图的 Alpha 与颜色，不再对白底做二次抠图。
    function portraitImg(key) {
      const rec = key ? getImage(key) : null;
      return readyImg(rec);
    }

    function preloadAsset(k) {
      if (!k || MW.isBuiltinMedia?.(k)) return;
      if (MW.Spine?.is(k)) MW.Spine.entry(k);
      if (MW.Live2D?.is(k)) MW.Live2D.entry(k);
      if (Gif?.isGif?.(k)) Gif.preload(k);
      if (wildcardFrames(k, true)) return;
      getImage(k, true);
    }

    function preloadSeg(seg, fps = 30) {
      if (!seg?.scene) return;
      (seg.scene.sprites || []).forEach((sp) => {
        preloadAsset(sp.portrait);
        if (sp.spriteMeta) {
          preloadAsset(sp.spriteMeta.eye);
          preloadAsset(sp.spriteMeta.mouth);
          if (sp.spriteMeta.voiceAsset) voiceEnvelope(sp.spriteMeta.voiceAsset, fps, sp.spriteMeta.tick || 1, true);
        }
        (sp.layers || []).forEach((l) => preloadAsset(l.portrait));
      });
      const bg = seg.scene.background?.key;
      if (bg && (MW.isFilePath(bg) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(bg))) preloadAsset(bg);
      (seg.scene.bubbles || []).forEach((b) => {
        preloadAsset(b.image);
        Object.values(b.glyphs || {}).slice(0, 8).forEach(preloadAsset);
        preloadAsset(b.mainHpStyle?.fgPath);
        preloadAsset(b.mainHpStyle?.bgPath);
        (b.headers || []).forEach((h) => {
          preloadAsset(h.hpStyle?.fgPath);
          preloadAsset(h.hpStyle?.bgPath);
        });
        const cw = b.chatHistory == null ? null : MW.S.tl?.chatWindows?.[b.chatHistory];
        if (!cw) return;
        preloadAsset(cw.image);
        (cw.messages || []).slice(-8).forEach((m) => {
          preloadAsset(m.bubble?.image);
          Object.values(m.bubble?.glyphs || {}).slice(0, 4).forEach(preloadAsset);
          preloadAsset(m.animation);
        });
      });
    }

    function preload() {
      if (!MW.S.doc) return;
      // 只预热当前帧用到的素材，避免几十张 4K 图同时解码把渲染进程撑爆
      const seg = MW.segAt(MW.S.time);
      if (!seg) return;
      preloadSeg(seg, MW.S.tl?.fps || 30);
    }

    function beginFrameDeps() {
      frameImages.clear();
      const deps = new Set();
      frameDependencies = deps;
      return deps;
    }
    function endFrameDeps() { frameDependencies = null; }
    function getFrameImageRecords() { return [...frameImages].map(k=>imgCache.get(k)); }
    function imageCacheSize() { return imgCache.size; }
    function reset() {
      wildcardCache.clear(); voiceEnvCache.clear(); imgCache.clear(); gifClockTl = null;
    }

    return { requireAsset, trackVideo, readyImg, wildcardFrames, voiceEnvelope, spineFrame, gifFrame, resolveAnimAsset, getImage, portraitImg, preloadAsset, preloadSeg, preload, beginFrameDeps, endFrameDeps, getFrameImageRecords, imageCacheSize, isStaticImage, reset };
  }

  MW.Features.Stage.createStageAssets = createStageAssets;
})();
