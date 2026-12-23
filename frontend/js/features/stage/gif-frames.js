/* Layer: feature (stage)
 * Responsibility: GIF 素材按项目全局时间取帧，和 Spine 一样跨句连续播放，不因为下一句从第一帧重新开始。
 * Depends on: injected { assetURL, onReady }（stage.js 注入 MW.assetURL 与重绘回调）。
 * Exposes: MW.Features.Stage.createGifFrames(ctx) -> { isGif, preload, when, pending, frame, reset, stats }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createGifFrames(ctx = {}) {
    const assetURL = typeof ctx.assetURL === 'function' ? ctx.assetURL : (k) => (MW.assetURL ? MW.assetURL(k) : String(k || ''));
    const onReady = typeof ctx.onReady === 'function' ? ctx.onReady : () => {};
    const maxFrames = Math.max(1, Number(ctx.maxFrames) || 480);
    const maxPixels = Math.max(1, Number(ctx.maxPixels) || 26_000_000);
    const maxEntries = Math.max(1, Number(ctx.maxEntries) || 16);
    const maxTotalPixels = Math.max(1, Number(ctx.maxTotalPixels) || 42_000_000);
    const cache = new Map(); // url -> rec { state, frames, total, loops, loading, pixels, used }
    let stamp = 0, totalPixels = 0;

    function isGif(key) {
      const raw = String(key == null ? '' : key).trim();
      if (!raw) return false;
      if (/^data:image\/gif[;,]/i.test(raw)) return true;
      return /\.gif(?:[?#]|$)/i.test(raw);
    }

    function urlOf(key) {
      const raw = String(key == null ? '' : key).trim();
      if (!raw) return '';
      if (/^data:image\/gif[;,]/i.test(raw)) return raw;
      const url = assetURL(raw);
      return typeof url === 'string' ? url : '';
    }

    function closeFrames(frames) {
      if (!frames) return;
      for (const f of frames) { try { f.img && f.img.close && f.img.close(); } catch (e) { /* 已释放 */ } }
    }

    function dropRec(url, rec) {
      if (rec && rec.frames) { totalPixels -= rec.pixels || 0; closeFrames(rec.frames); rec.frames = null; rec.pixels = 0; }
      if (cache.get(url) === rec) cache.delete(url);
    }

    function evict(keepUrl) {
      let guard = cache.size;
      while (guard-- > 0 && (cache.size > maxEntries || totalPixels > maxTotalPixels)) {
        let victimUrl = null, victim = null;
        for (const [url, rec] of cache) {
          if (url === keepUrl || rec.state !== 'ready' || rec.loading) continue;
          rec.used = rec.used || 0;
          if (!victim || rec.used < victim.used) { victim = rec; victimUrl = url; }
        }
        if (!victim) break;
        dropRec(victimUrl, victim);
      }
    }

    async function decode(url) {
      if (typeof ImageDecoder === 'undefined') return null;
      try {
        if (ImageDecoder.isTypeSupported && !(await ImageDecoder.isTypeSupported('image/gif'))) return null;
      } catch (e) { return null; }
      const resp = await fetch(url, { cache: 'force-cache' });
      if (!resp || !resp.ok) return null;
      const data = await resp.arrayBuffer();
      const dec = new ImageDecoder({ data, type: 'image/gif' });
      try {
        await dec.tracks.ready;
        const track = dec.tracks.selectedTrack;
        if (!track || !track.frameCount || track.frameCount > maxFrames) return null;
        const cw = Number(track.codedWidth) || 0, ch = Number(track.codedHeight) || 0;
        if (cw > 0 && ch > 0 && cw * ch * track.frameCount > maxPixels) return null;
        const frames = [];
        let total = 0, pixels = 0;
        for (let i = 0; i < track.frameCount; i++) {
          const { image } = await dec.decode({ frameIndex: i, completeFramesOnly: true });
          let bitmap = null;
          try {
            const dur = image.duration > 0 ? image.duration / 1000 : 100;
            bitmap = await createImageBitmap(image);
            total += dur;
            pixels += bitmap.width * bitmap.height;
            frames.push({ img: bitmap, dur, end: total });
          } finally {
            try { image.close(); } catch (e) { /* 忽略 */ }
          }
        }
        if (!frames.length) return null;
        if (pixels > maxPixels) { closeFrames(frames); return null; }
        const rep = track.repetitionCount;
        // repetitionCount 为“重复次数”：0 = 只播一次，Infinity = 无限循环；其余按 (重复次数 + 1) 次。
        const loops = rep === Infinity ? Infinity : Math.max(1, (Number.isFinite(rep) ? rep : 0) + 1);
        return { frames, total: Math.max(1, total), loops, pixels };
      } finally {
        try { dec.close(); } catch (e) { /* 忽略 */ }
      }
    }

    function recFor(key) {
      if (!isGif(key)) return null;
      const url = urlOf(key);
      if (!url) return null;
      let rec = cache.get(url);
      if (rec) { rec.used = ++stamp; return rec; }
      if (typeof ImageDecoder === 'undefined') return null;
      evict(url);
      rec = { state: 'loading', frames: null, total: 0, loops: Infinity, loading: null, pixels: 0, used: ++stamp, url };
      cache.set(url, rec);
      rec.loading = decode(url).then((out) => {
        if (cache.get(url) !== rec) {
          // 已 reset 或被淘汰：释放刚解码出来的帧，避免泄漏。
          if (out && out.frames) closeFrames(out.frames);
          return rec;
        }
        if (out && out.frames) {
          rec.state = 'ready'; rec.frames = out.frames; rec.total = out.total; rec.loops = out.loops; rec.pixels = out.pixels || 0;
          totalPixels += rec.pixels;
          if (totalPixels > maxTotalPixels) evict(url);
        } else {
          rec.state = 'native'; // 交给浏览器原生 <img>（与旧行为一致）
        }
        onReady(url);
        return rec;
      }).catch(() => {
        if (cache.get(url) === rec) rec.state = 'native';
        return rec;
      }).finally(() => {
        if (cache.get(url) === rec) rec.loading = null;
      });
      return rec;
    }

    function preload(key) { if (isGif(key)) recFor(key); }

    function when(key) {
      if (!isGif(key)) return null;
      const rec = recFor(key);
      return rec && rec.loading ? rec.loading : null;
    }

    function pending() {
      const list = [];
      for (const rec of cache.values()) if (rec.loading) list.push(rec.loading);
      return list;
    }

    /** 按全局帧 t 取 GIF 当前帧；elapsed = (t - first)/fps。未就绪/超上限返回 null 让调用方回退原图。 */
    function frame(key, t, opts = {}) {
      if (!isGif(key)) return null;
      const rec = recFor(key);
      if (!rec || rec.state !== 'ready' || !rec.frames || !rec.frames.length) return null;
      const fps = Number(opts.fps) > 0 ? Number(opts.fps) : 30;
      const first = Number.isFinite(Number(opts.first)) ? Number(opts.first) : 0;
      const elapsed = Math.max(0, (Number(t) - first) / fps) * 1000;
      let ms;
      if (Number.isFinite(rec.loops)) {
        const span = rec.total * Math.max(1, rec.loops);
        ms = Math.min(elapsed, Math.max(0, span - 0.001));
      } else {
        ms = elapsed % rec.total;
      }
      for (const f of rec.frames) if (ms < f.end) return f.img;
      return rec.frames[rec.frames.length - 1].img;
    }

    function reset() {
      for (const [url, rec] of [...cache]) {
        if (rec.loading) {
          // 加载中的记录先摘下；完成回调发现缓存不匹配会自行释放。
          cache.delete(url);
        } else {
          dropRec(url, rec);
        }
      }
      cache.clear();
      totalPixels = 0;
    }

    function stats() {
      let ready = 0, loading = 0;
      for (const rec of cache.values()) { if (rec.state === 'ready') ready++; else if (rec.state === 'loading') loading++; }
      return { entries: cache.size, ready, loading, totalPixels };
    }

    return { isGif, preload, when, pending, frame, reset, stats };
  }

  MW.Features.Stage.createGifFrames = createGifFrames;
})();
