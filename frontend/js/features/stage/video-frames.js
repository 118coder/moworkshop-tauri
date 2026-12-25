/* Layer: feature (stage)
 * Responsibility: Offline-render video frame cache (decode extracted JPEG frames), slot lookup and video source placement.
 * Depends on: injected ctx { W, H, MW, clamp, num, StageDomain, makeCanvas, getOffline, liveCues }.
 * Exposes: MW.Features.Stage.createVideoFrames(ctx) -> { videoFrameCfg, videoFrameRec, videoFramePos, loadVideoFrame, prepareVideoFrames, drawVideoSource, markUsed, rotateUsed, reset, getLastUsed }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createVideoFrames(ctx = {}) {
    const W = Number(ctx.W) || 1920, H = Number(ctx.H) || 1080;
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const num = ctx.num;
    const StageDomain = ctx.StageDomain;
    const makeCanvas = ctx.makeCanvas;
    const getOffline = typeof ctx.getOffline === 'function' ? ctx.getOffline : () => false;
    const liveCues = ctx.liveCues;

    /* ---------------- 离线出片的视频帧缓存 ----------------
     * 服务端按导出帧率把用到的视频抽成 JPEG（`MW.S.videoFrames[src]`）；
     * 出片页按帧号取图解码，避免逐帧 `<video>.currentTime = x` 随机 seek 的百毫秒开销。
     * 没有缓存 / 图片未就绪时回退到原来的 <video> 路径。 */
    const videoFrameImgs = new Map();
    const videoFrameRecs = new Map();
    let usedFrameVideos = new Set(), lastUsedFrameVideos = new Set();
    function videoFrameCfg(src) {
      return getOffline() && src ? (MW.S.videoFrames && MW.S.videoFrames[src]) || null : null;
    }
    function videoFrameRec(src) {
      let rec = videoFrameRecs.get(src);
      if (!rec) { rec = { el: null, src, error: false, frameStamp: 0, frameVideo: true }; videoFrameRecs.set(src, rec); }
      return rec;
    }
    function videoFramePos(cfg, cue, lt) {
      const P = cue.params || {};
      const fps = (MW.S.tl && MW.S.tl.fps) || 30;
      const timing = StageDomain.mediaTiming(P, {});
      const offset = Number(cfg.offset) || 0;
      const dur = Math.max(Number(cfg.sourceDur) || (offset + cfg.count / Math.max(1, cfg.fps)), 1 / 30);
      const sourceTime = StageDomain.mediaOffset(timing.from, (lt + .5) * timing.rate / fps, dur, timing.loopMode);
      const at = timing.loop && sourceTime < dur ? sourceTime : Math.min(sourceTime, Math.max(0, dur - .025));
      // 与 <video> 取帧一致：at 落在第 k 帧时间片 [k/fps,(k+1)/fps) 就取第 k 帧；支持服务端按导出区间裁剪后的 offset。
      const idx = Math.min(cfg.count - 1, Math.max(0, Math.floor((at - offset) * cfg.fps + 1e-4)));
      return { idx, timing, at };
    }
    function loadVideoFrame(cfg, idx) {
      const key = cfg.id + ':' + idx;
      let rec = videoFrameImgs.get(key);
      if (rec) { videoFrameImgs.delete(key); videoFrameImgs.set(key, rec); return rec; }
      rec = { img: new Image(), ready: false, error: false, idx, cfg, loading: null };
      videoFrameImgs.set(key, rec);
      rec.loading = new Promise((resolve) => {
        rec.img.onload = () => { rec.ready = true; resolve(rec); };
        rec.img.onerror = () => { rec.error = true; resolve(null); };
        rec.img.src = MW.videoFrameURL ? MW.videoFrameURL(cfg.id, idx) : '';
      });
      // 只保留最近 12 帧解码图（1080p 每帧约 8MB），顺序出片时覆盖当前帧与预取帧即可。
      if (videoFrameImgs.size > 16) {
        for (const [k, r] of videoFrameImgs) {
          if (videoFrameImgs.size <= 12) break;
          if (k !== key) { r.img.onload = r.img.onerror = null; videoFrameImgs.delete(k); }
        }
      }
      return rec;
    }
    function videoFrameSlotsAt(t) {
      const out = [];
      if (!getOffline() || !MW.S.videoFrames) return out;
      const seg = MW.segAt(t);
      if (!seg) return out;
      for (const cu of liveCues(seg, t)) {
        const c = cu.c;
        if (!c || c.kind !== 'video' || !c.params || !c.params.src) continue;
        const cfg = videoFrameCfg(c.params.src);
        if (!cfg || !(cfg.count > 0)) continue;
        const pos = videoFramePos(cfg, c, cu.lt);
        if (pos.idx >= 0 && pos.idx < cfg.count) out.push({ cfg, cue: c, lt: cu.lt, idx: pos.idx, pos });
      }
      return out;
    }
    async function prepareVideoFrames(t, prefetchAt) {
      const list = videoFrameSlotsAt(t);
      if (list.length) await Promise.all(list.map((p) => loadVideoFrame(p.cfg, p.idx).loading));
      if (prefetchAt != null) for (const p of videoFrameSlotsAt(prefetchAt)) loadVideoFrame(p.cfg, p.idx);
    }
    function drawVideoSource(g, P, source, vw, vh) {
      if (P.mode === 'bg' || P.mode === 'play') {        // 铺满画面
        const s = Math.max(W / vw, H / vh);
        const dw = vw * s, dh = vh * s;
        g.save(); g.globalAlpha = clamp(num(P.alpha, 100) / 100, 0, 1); g.drawImage(source, (W - dw) / 2, (H - dh) / 2, dw, dh); g.restore();
      } else {
        const s = num(P.scale, .4), dw = vw * s, dh = vh * s;
        const x = num(P.x, W - 490), y = num(P.y, 330);
        g.save();
        g.globalAlpha = clamp(num(P.alpha, 100) / 100, 0, 1);
        g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 30;
        g.drawImage(source, x - dw / 2, y - dh / 2, dw, dh);
        g.shadowBlur = 0; g.strokeStyle = 'rgba(237,231,218,.35)'; g.lineWidth = 3; g.strokeRect(x - dw / 2, y - dh / 2, dw, dh);
        g.restore();
      }
    }
    function markUsed(rec) { usedFrameVideos.add(rec); }
    function rotateUsed() { lastUsedFrameVideos = usedFrameVideos; usedFrameVideos = new Set(); }
    function reset() {
      for (const r of videoFrameImgs.values()) { r.img.onload = r.img.onerror = null; }
      videoFrameImgs.clear(); videoFrameRecs.clear(); usedFrameVideos = new Set(); lastUsedFrameVideos = new Set();
    }
    function getLastUsed() { return lastUsedFrameVideos; }

    return { videoFrameCfg, videoFrameRec, videoFramePos, loadVideoFrame, prepareVideoFrames, drawVideoSource, markUsed, rotateUsed, reset, getLastUsed };
  }

  MW.Features.Stage.createVideoFrames = createVideoFrames;
})();
