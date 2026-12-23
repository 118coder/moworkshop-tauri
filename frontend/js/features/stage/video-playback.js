/* Layer: feature (stage)
 * Responsibility: Video element lifecycle, built-in impact/tone URLs, preload/release, settle and last-frame retention.
 * Depends on: injected ctx { MW, clamp, makeCanvas, getOffline, getProofing, invalidate, rotateFrameUsed }.
 * Exposes: MW.Features.Stage.createVideoPlayback(ctx) -> { videoURL, getVideo, prepareVideos, releaseVideos, settle, keepFrame, markUsed, getLastUsed, reset }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createVideoPlayback(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const makeCanvas = ctx.makeCanvas;
    const getOffline = typeof ctx.getOffline === 'function' ? ctx.getOffline : () => false;
    const getProofing = typeof ctx.getProofing === 'function' ? ctx.getProofing : () => false;
    const invalidate = typeof ctx.invalidate === 'function' ? ctx.invalidate : () => {};
    const rotateFrameUsed = typeof ctx.rotateFrameUsed === 'function' ? ctx.rotateFrameUsed : () => {};

    const videos = new Map();          // cue line + src -> { el, ready, error }
    // 内置短音效本地合成，可和视频共用时钟、暂停、裁剪及录制通道，不需要额外解码器。
    const toneClips=new Map();
    function toneURL(name){
      const kind=['重击','铃音','掠过','脚步'].includes(name)?name:'重击';if(toneClips.has(kind))return toneClips.get(kind);
      const rate=24000,n=Math.floor(rate*.7),bytes=new DataView(new ArrayBuffer(44+n*2));
      for(const [offset,word] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])for(let i=0;i<word.length;i++)bytes.setUint8(offset+i,word.charCodeAt(i));
      for(const [offset,value] of [[4,36+n*2],[16,16],[24,rate],[28,rate*2],[40,2*n]])bytes.setUint32(offset,value,true);
      for(const [offset,value] of [[20,1],[22,1],[32,2],[34,16]])bytes.setUint16(offset,value,true);
      let seed=19,noise=0;
      for(let i=0;i<n;i++){
        const t=i/rate,p=t*Math.PI*2,a=Math.min(1,t*450);seed=(seed*16807)%2147483647;noise=noise*.66+(seed/1073741824-1)*.34;
        const z=kind==='铃音'?(.5*Math.sin(880*p)+.19*Math.sin(1320*p))*Math.exp(-7*t):kind==='掠过'?noise*Math.sin(Math.PI*i/n)**4:kind==='脚步'?(.4*Math.sin(93*p)+noise)*Math.exp(-23*t):(.65*Math.sin(60*p+12*(1-Math.exp(-43*t)))+.75*noise)*Math.exp(-9*t);
        bytes.setInt16(44+i*2,Math.round(clamp(z*a,-1,1)*25200),true);
      }
      const url=URL.createObjectURL(new Blob([bytes.buffer],{type:'audio/wav'}));toneClips.set(kind,url);return url;
    }
    const videoURL = (key) => String(key).startsWith('tone:')?toneURL(key.slice(5)):key === '@builtin/impact.webm' ? 'assets/impact.webm' : /^(https?:|data:|blob:)/i.test(key) ? key : '/api/asset?path=' + encodeURIComponent(String(key).replace(/\\/g, '/'));
    // 内置光片由静态目录整文件返回，直接 seek 会反复回到零秒。只缓存这一段
    // 约 616 KiB 的短片，各实例共享 URL、各自保留时钟；用户长视频仍走分段流。
    let impactSource;
    function impactURL() {
      if (!impactSource) {
        impactSource = fetch(videoURL('@builtin/impact.webm')).then(async response => {
          if (!response.ok) throw Error('内置冲击光片读取失败');
          return URL.createObjectURL(await response.blob());
        }).catch(error => { impactSource = null; throw error; });
      }
      return impactSource;
    }
    function getVideo(src, line) {
      const offline = getOffline(), proofing = getProofing();
      const key = (proofing&&!offline?'proof:':'') + line + ':' + src;
      let rec = videos.get(key);
      if (rec) {videos.delete(key);videos.set(key,rec);return rec;}
      const el = document.createElement('video');
      el.preload = 'auto'; el.playsInline = true; el.loop = false;
      el.muted = true;
      const changed = () => { if (videos.get(key) === rec) invalidate(); };
      el.addEventListener('loadedmetadata', () => { rec.ready = true; changed(); });
      el.addEventListener('error', () => { rec.error = true; changed(); });
      for (const ev of ['canplay', 'loadeddata', 'seeked']) el.addEventListener(ev, changed);
      rec = { el, ready: false, error: false, src, proof:proofing&&!offline };
      videos.set(key, rec);
      if (src === '@builtin/impact.webm') {
        impactURL().then(url => {
          if (videos.get(key) === rec) el.src = url;
        }).catch(() => { rec.error = true; changed(); });
      } else el.src = offline ? MW.movieURL(videoURL(src)) : videoURL(src);
      return rec;
    }
    /** 把画面里要用的视频提前加载好（最多几个，免得一次解码太多） */
    function prepareVideos() {
      const tl = MW.S.tl;
      const liveKeys=new Set((tl?.cues||[]).filter(c=>!c.muted && c.kind==='video').map(c=>c.line+':'+c.params.src));
      for (const [key,rec] of videos) if (!liveKeys.has(key)) {
        rec.el.pause();rec.el.removeAttribute('src');rec.el.load();videos.delete(key);
      }
      if (!tl || !tl.cues) return;
      let n = 0;
      for (const c of tl.cues) {
        if (c.muted || c.kind !== 'video' || !c.params || !c.params.src) continue;
        getVideo(c.params.src, c.line);
        if (++n >= 6) break;
      }
    }
    let usedVideos = new Set(), lastUsedVideos = new Set();
    function markUsed(rec) { usedVideos.add(rec); }
    function releaseVideos() {
      const offline = getOffline();
      videos.forEach((rec) => { if ((!getProofing()||offline||rec.proof) && !usedVideos.has(rec) && !rec.el.paused) rec.el.pause(); });
      // 长稿的每段合成都有独立的音视频时钟，勿让已经移出播放区的解码器一直常驻。
      if(videos.size>16)for(const [key,rec] of videos){
        if(videos.size<=16)break;
        if(usedVideos.has(rec)||lastUsedVideos.has(rec)||(getProofing()&&!offline&&!rec.proof))continue;
        rec.el.pause();rec.el.removeAttribute('src');rec.el.load();rec.frame=null;videos.delete(key);
      }
      lastUsedVideos = usedVideos;
      usedVideos = new Set();
      rotateFrameUsed();
    }
    /** 等刚才那一帧用到的视频跳到位（截图、导出单帧前调用）。
        不靠「跳完了」的通知：实测那个通知有时来得太早（视频其实还在跳），所以这里直接每隔一会儿看一眼实际状态；最多等 timeout 毫秒。 */
    function settle(timeout = 1500) {
      const offline = getOffline();
      const want = [...lastUsedVideos].filter((rec) => !rec.error);
      const done = () => want.every((rec) => !rec.el.seeking && (rec.el.readyState >= 2 || (offline ? rec.error : rec.el.networkState === 3)));   // 3 = 加载失败
      if (done()) return Promise.resolve(false);
      const start = performance.now();
      return new Promise((resolve) => {
        const tick = () => { if (done() || performance.now() - start > timeout) resolve(true); else setTimeout(tick, 16); };
        tick();
      });
    }
    /** 把视频当前这一帧存一张，跳位置的那一小会儿拿它顶着（浏览器在跳的时候不给画面） */
    function keepFrame(rec, el) {
      const vw = el.videoWidth || 0, vh = el.videoHeight || 0;
      if (!vw || !vh) return;
      if (!rec.frame) rec.frame = makeCanvas(vw, vh);
      else if (rec.frame.width !== vw || rec.frame.height !== vh) { rec.frame.width = vw; rec.frame.height = vh; }
      rec.frame.getContext('2d').drawImage(el, 0, 0);
      rec.frameStamp = Number(el.currentTime) || 0;
    }
    function reset() {
      for (const rec of videos.values()) { rec.el.pause(); rec.el.removeAttribute('src'); rec.el.load(); }
      videos.clear(); usedVideos.clear(); lastUsedVideos.clear();
    }
    function getLastUsed() { return lastUsedVideos; }

    return { videoURL, getVideo, prepareVideos, releaseVideos, settle, keepFrame, markUsed, getLastUsed, reset };
  }

  MW.Features.Stage.createVideoPlayback = createVideoPlayback;
})();
