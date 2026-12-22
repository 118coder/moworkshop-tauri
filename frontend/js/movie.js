/* 隔离进程只画画面，不启动编辑器、自动保存或实时播放。每批提交后等待编码器接收。 */
(async () => {
  'use strict';
  const secret=location.hash.slice(1);
  if(!/^[a-f0-9]{32}$/.test(secret))return;
  let serial=0;
  const send=async(route,body='')=>{
    for(let attempt=0;;attempt++){
      try{
        const r=await fetch('/'+route,{method:'POST',headers:{'X-Movie':secret,'X-Sequence':String(serial)},body});
        if(!r.ok)throw Error('出片通道中断');
        const result=route==='snapshot'?await r.json():await r.text();serial++;return result;
      }catch(e){if(attempt>=2)throw e;await new Promise(resolve=>setTimeout(resolve,120*(attempt+1)));}
    }
  };
  /* 多线程帧编码池：主线程继续画下一帧，JPEG/PNG 压缩交给 worker 并行完成。 */
  const encWorkers=[];
  let encSeq=0,encRR=0;
  function initEncoders(){
    if(typeof OffscreenCanvas==='undefined'||typeof Worker==='undefined')return;
    const n=Math.max(1,Math.min(6,Math.floor((navigator.hardwareConcurrency||4)/2)));
    for(let i=0;i<n;i++){
      try{const w=new Worker('/js/movie-encode-worker.js');w._chain=Promise.resolve();w.onerror=()=>{};encWorkers.push(w);}
      catch(e){}
    }
  }
  function encodeFrame(bitmap,type,quality){
    const w=encWorkers[encRR++%encWorkers.length];
    const id=++encSeq;
    const job=w._chain.then(()=>new Promise((resolve,reject)=>{
      let timer=0;
      const onmsg=(e)=>{
        const d=e.data||{};
        if(d.id!==id)return;
        w.removeEventListener('message',onmsg);
        clearTimeout(timer);
        if(d.error)reject(Error(d.error));else resolve(d.blob);
      };
      w.addEventListener('message',onmsg);
      timer=setTimeout(()=>{w.removeEventListener('message',onmsg);reject(Error('画面编码超时'));},30000);
      w.postMessage({id,bitmap,type,quality:quality==null?undefined:quality},[bitmap]);
    }));
    w._chain=job.catch(()=>{});
    return job;
  }
  try {
    // 只允许在领取快照前重载一次，绝不重复提交帧。
    if(!window.MW?.segAt||!MW.Stage?.movieFrame||!MW.Rules?.init){
      if(!sessionStorage.getItem('movieBootRetry')){sessionStorage.setItem('movieBootRetry','1');location.reload();return;}
      throw Error('离线绘制脚本未完整加载，请检查 core.js、stage.js 和规则模块');
    }
    const {doc:snapshot,timeline:tl,summary,plan:p,biaSize,heartGap,biaFont,heartPic,heartShape,rulesRevision,videoFrames}=await send('snapshot');
    const doc=MW.SoundMagic.restore(snapshot);
    await MW.Rules.init(undefined,{revision:rulesRevision});
    const {S,Stage,Sound,StageDomain}=MW, warnings=new Set(), clips=[], active=new WeakMap();
    const asset=MW.assetURL;
    MW.movieURL=url=>String(url).replace(/^\/api\/asset\?path=/,'/api/asset?key='+secret+'&path=');
    MW.assetURL=key=>MW.movieURL(asset(key));
    MW.videoFrameURL=(id,idx)=>'/vframe/'+secret+'/'+id+'/'+idx+'.jpg';
    Object.assign(S,{doc,tl,summary,time:p.start,sound:false,tts:false,movieAlpha:!!p.alpha,movieLayers:p.layers||null,videoFrames:videoFrames||null});
    if(biaSize)MW.Preferences.current.biaSize=biaSize;
    if(heartGap)MW.Preferences.current.heartGap=heartGap;
    if(biaFont!=null)MW.Preferences.current.biaFont=biaFont;
    if(heartPic!=null)MW.Preferences.current.heartPic=heartPic;
    if(heartShape)MW.Preferences.current.heartShape=heartShape;
    const lookup=async(route,data)=>{
      const r=await fetch(route,{method:'POST',headers:{'X-Movie':secret,'X-Sequence':'0'},body:JSON.stringify(data)});
      const result=await r.json();
      if(!r.ok||result.ok===false)throw Error('出片素材查询失败：'+data.path);
      return result;
    };
    MW.api.assetFrames=path=>lookup('/api/asset/frames',{path});
    MW.api.audioEnvelope=(path,fps,tick)=>lookup('/api/audio/envelope',{path,fps,tick});
    Stage.init();await document.fonts.load('28px "Source Han Sans CN"');await document.fonts.ready;
    const dest=document.createElement('canvas');dest.width=p.width;dest.height=p.height;
    const useAlpha=!!p.alpha;
    const matte=p.format==='matte';
    const surface=document.getElementById('stageCanvas'),g=dest.getContext('2d',{alpha:useAlpha});
    g.imageSmoothingQuality='high';
    const voukoder=p.renderer==='voukoder';
    const png=p.format==='png'||p.format==='mov'||!!p.alphaexp;
    const mainPng=png||voukoder;
    // MP4 黑白蒙版：先在透明画布上渲染选中图层，再把 alpha 烘成「黑底白剪影」不透明帧。
    // 输出 H.264/yuv420p MP4，体积远小于 ProRes 4444 MOV。
    const matteMask=matte?document.createElement('canvas'):null;
    const matteCut=matte?document.createElement('canvas'):null;
    if(matteMask){matteMask.width=p.width;matteMask.height=p.height;matteCut.width=p.width;matteCut.height=p.height;}
    const matteCtx=matteMask?matteMask.getContext('2d'):null;
    const cutCtx=matteCut?matteCut.getContext('2d'):null;
    let batch=[],matteBatch=[];
    const flushFrames=async()=>{
      if(!batch.length)return;
      await send('frames/'+batch.length,new Blob(batch));
      if(matte&&matteBatch.length)await send('matte/'+matteBatch.length,new Blob(matteBatch));
      batch=[];matteBatch=[];
    };
    initEncoders();
    if(!p.audioOnly){
      // OffscreenCanvas + worker 并行压缩：主线程只画帧，编码与出片流水线重叠。
      // 黑白蒙版要两次渲染并做 alpha 合成，保留原 DOM 画布路径。
      let renderDest=null;
      if(!matte&&encWorkers.length&&typeof OffscreenCanvas!=='undefined'){
        try{
          const oc=new OffscreenCanvas(p.width,p.height);
          const ocg=oc.getContext('2d',{alpha:useAlpha});
          if(ocg&&typeof oc.transferToImageBitmap==='function'){ocg.imageSmoothingQuality='high';renderDest=oc;}
        }catch(e){renderDest=null;}
      }
      const useWorker=!!renderDest;
      const encType=mainPng?'image/png':'image/jpeg';
      const encQuality=mainPng?undefined:.92;
      let pending=[];
      const flushPending=async()=>{
        if(!pending.length)return;
        const blobs=await Promise.all(pending);
        pending=[];
        for(const b of blobs){if(!b)throw Error('浏览器未返回画面');batch.push(b);}
        await flushFrames();
      };
      for(let t=p.start;t<p.end;t++){
        S.time=t;
        // 黑白蒙版双导出：主画面按完整场景不透明渲染；蒙版按选中图层透明渲染。
        const target=useWorker?renderDest:surface;
        const used=await Stage.movieFrame(target,t,{transparent:matte?false:useAlpha,layers:matte?null:(p.layers||null)});
        for(const rec of used){
          const a=rec.movieAudio,prev=active.get(rec);
          if(!p.audio||!a?.volume)continue;
          if(prev&&prev.end===t&&prev.from===a.from&&prev.loop===a.loop&&prev.url===a.url&&
             prev.rate===a.rate&&prev.volume===a.volume&&Math.abs(prev.elapsed+(t-prev.start)*a.rate/tl.fps-a.elapsed)<.001){prev.end++;continue;}
          const clip={...a,start:t,end:t+1,video:!!(rec.el&&rec.el.videoWidth)||!!rec.frameVideo};active.set(rec,clip);clips.push(clip);
        }
        if(useWorker){
          const bitmap=renderDest.transferToImageBitmap();
          pending.push(encodeFrame(bitmap,encType,encQuality));
          if(pending.length>=8||t===p.end-1)await flushPending();
          continue;
        }
        let colorBlob=null,matteBlob=null;
        if(matte){
          g.clearRect(0,0,p.width,p.height);
          g.drawImage(surface,0,0,p.width,p.height);
          colorBlob=await new Promise(resolve=>dest.toBlob(resolve,mainPng?'image/png':'image/jpeg',.92));
          if(!colorBlob)throw Error('浏览器未返回画面');
          await Stage.movieFrame(surface,t,{transparent:true,layers:p.layers||null});
          g.clearRect(0,0,p.width,p.height);
          g.drawImage(surface,0,0,p.width,p.height);
          // 白底 + 选中图层 alpha 得白色剪影，再铺到黑底。
          cutCtx.globalCompositeOperation='source-over';
          cutCtx.clearRect(0,0,p.width,p.height);
          cutCtx.fillStyle='#ffffff'; cutCtx.fillRect(0,0,p.width,p.height);
          cutCtx.globalCompositeOperation='destination-in';
          cutCtx.drawImage(dest,0,0);
          cutCtx.globalCompositeOperation='source-over';
          matteCtx.globalCompositeOperation='source-over';
          matteCtx.clearRect(0,0,p.width,p.height);
          matteCtx.fillStyle='#000000'; matteCtx.fillRect(0,0,p.width,p.height);
          matteCtx.drawImage(matteCut,0,0);
          matteBlob=await new Promise(resolve=>matteMask.toBlob(resolve,'image/png'));
          if(!matteBlob)throw Error('浏览器未返回蒙版');
        }else{
          g.clearRect(0,0,p.width,p.height);
          g.drawImage(surface,0,0,p.width,p.height);
          colorBlob=await new Promise(resolve=>dest.toBlob(resolve,mainPng?'image/png':'image/jpeg',.92));
          if(!colorBlob)throw Error('浏览器未返回画面');
        }
        batch.push(colorBlob);
        if(matte)matteBatch.push(matteBlob);
        const totalBytes=batch.reduce((n,b)=>n+b.size,0)+matteBatch.reduce((n,b)=>n+b.size,0);
        if(batch.length>=8||t===p.end-1||totalBytes>24000000)await flushFrames();
      }
      if(useWorker)await flushPending();
      for(const w of encWorkers){try{w.terminate();}catch(e){}}
    }
    if(p.audio){
      await send('mix');
      // 同一对白被并行效果切片时不重放；跨区间截取保持音频原偏移。
      // 作品轨按绝对时间混音，纯音频和视频导出共享。片段裁切不重启淡入。
      for(const c of tl.cues){
        const layerAudio=c.kind==='audio';
        if(c.muted||(!layerAudio&&!['global.music','global.video'].includes(c.id)))continue;
        const timing=StageDomain.mediaTiming(c.params);
        if(!timing.volume)continue;
        const src=c.params.src, url=MW.movieURL(Stage.videoURL(src));
        clips.push({...timing,src,url,video:layerAudio?false:c.kind==='video',start:c.start,end:c.start+c.frames});
      }
      // 背景音乐按全局计划切层：带淡入淡出时旧曲尾巴与新曲淡入重叠，输出与预览同一包络。
      const bgmRuns=StageDomain.bgmRunsFromTimeline?StageDomain.bgmRunsFromTimeline(tl):[];
      const bgmPlan=StageDomain.bgmPlan?StageDomain.bgmPlan(tl.cues,bgmRuns):{tracks:[]};
      for(const track of bgmPlan.tracks){
        if(!track.name||!(track.audioEnd>track.audioStart))continue;
        clips.push({src:track.name,url:Sound.assetURLFor(track.name),start:track.audioStart,end:track.audioEnd,
          volume:.9*(MW.mediaVolumeGain?.(track.name)??1),loop:true,bgmTrack:track});
      }
      for(const seg of tl.segments){
        if(!seg.frames)continue;
        if(seg.start!==(seg.stmtStart??seg.start))continue;
        for(const c of Sound.tracks(seg)){
          const start=seg.start+c.delay,end=seg.stmtEnd||seg.end;
          const mediaGain=MW.mediaVolumeGain?.(c.name)??1;
          if(end>start)clips.push({src:c.name,url:Sound.trackURL(c),start,end,volume:mediaGain,voice:c.voice,magic:c.magic});
        }
      }
      const rate=48000,total=Math.round(p.frames*rate/p.fps),cache=new Map();
      const load=async c=>{
        if(!c.url){if(c.voice)throw Error('没有找到对白录音：'+c.src);warnings.add('未绑定音频文件，未混入：'+c.src);return null;}
        if(cache.has(c.url)){const item=cache.get(c.url);cache.delete(c.url);cache.set(c.url,item);return item;}
        let value=null;
        try{
          const r=await fetch(c.url);if(!r.ok)throw Error('读取失败');
          if(Number(r.headers.get('Content-Length'))>256*1024*1024){
            await r.body.cancel(); if(!c.video)throw Error('音频文件过大');
            warnings.add('视频超过 256 MB，未解码内嵌音轨，请拆出声音单独加入：'+c.src);return null;
          }
          const ctx=new OfflineAudioContext(2,1,rate);
          value=await ctx.decodeAudioData(await r.arrayBuffer());
        }catch{
          if(!c.video)throw Error('声音缺失或无法解码：'+c.src);
          warnings.add('视频无可解码音轨：'+c.src);
        }
        cache.set(c.url,value);
        while(cache.size>1&&[...cache.values()].reduce((s,v)=>s+(v?.length||0)*(v?.numberOfChannels||0)*4,0)>96*1024*1024)cache.delete(cache.keys().next().value);
        return value;
      };
      const revCache=new WeakMap();
      const reversedBuffer=buf=>{
        let r=revCache.get(buf);
        if(r)return r;
        const out=new AudioBuffer({numberOfChannels:buf.numberOfChannels,length:buf.length,sampleRate:buf.sampleRate});
        for(let ch=0;ch<buf.numberOfChannels;ch++){
          const src=buf.getChannelData(ch),dst=out.getChannelData(ch),n=src.length;
          for(let j=0;j<n;j++)dst[j]=src[n-1-j];
        }
        revCache.set(buf,out);
        return out;
      };
      const sample=t=>Math.round((t-p.start)*rate/p.fps);
      const cues=clips.filter(c=>c.end>p.start&&c.start<p.end).sort((a,b)=>a.start-b.start);
      let next=0,running=[];
      for(let i=0;i<total;i+=rate*8){
        const count=Math.min(total-i,rate*8),ctx=new OfflineAudioContext(2,count,rate);
        running=running.filter(c=>sample(c.end)>i);
        while(next<cues.length&&sample(cues[next].start)<i+count)running.push(cues[next++]);
        for(const c of running){
          const from=Math.max(i,sample(c.start)),until=Math.min(i+count,sample(c.end));if(until<=from)continue;
          const generated=MW.SoundMagic.generated(c.magic);
          const buf=generated?null:await load(c);if(!buf&&!generated)continue;
          if(c.magic){
            const source=ctx.createBufferSource();
            source.buffer=MW.SoundMagic.render(ctx,c.magic,buf,from-sample(c.start),until-from);
            const magicGain=Number(c.volume)||1;
            if(Math.abs(magicGain-1)>1e-4){const g=ctx.createGain();g.gain.value=magicGain;source.connect(g).connect(ctx.destination);}
            else source.connect(ctx.destination);
            source.start((from-i)/rate);continue;
          }
          const speed=c.rate||1,origin=c.from||0,age=(c.elapsed||0)+(from-sample(c.start))*speed/rate;
          const ping=c.loop==='pingpong'&&buf.duration>origin;
          let offset=StageDomain.mediaOffset(origin,age,buf.duration,c.loop);
          if(offset>=buf.duration)continue;
          const amp=ctx.createGain();amp.gain.value=c.volume;amp.connect(ctx.destination);
          if(c.bgmTrack){
            const frameAt=s=>p.start+s*p.fps/rate;
            const gainAt=f=>c.volume*StageDomain.bgmTrackGain(c.bgmTrack,f);
            const startT=(from-i)/rate;
            amp.gain.setValueAtTime(gainAt(frameAt(from)),startT);
            const first=Math.floor(frameAt(from))+1,last=Math.ceil(frameAt(until));
            let prevT=startT;
            for(let f=first;f<=last;f++){
              const smp=sample(f);
              if(smp<=from||smp>until)continue;
              const t=(smp-i)/rate;
              if(t<=prevT)continue;
              amp.gain.linearRampToValueAtTime(gainAt(f),t);prevT=t;
            }
          }else if(c.fadeIn||c.fadeOut){
            const a=sample(c.start),b=sample(c.end),d=Math.round((c.fadeIn||0)*rate/p.fps),e=Math.round((c.fadeOut||0)*rate/p.fps);
            const level=t=>StageDomain.mediaGain(c.volume,t-a,b-a,d,e);
            amp.gain.setValueAtTime(level(from),(from-i)/rate);
            for(const t of [a+d,b-e,until])if(t>from&&t<=until)amp.gain.linearRampToValueAtTime(level(t),(t-i)/rate);
          }
          if(ping){
            // 倒退循环：在分块内交替排布正放与倒放段，避免播完一次后静音
            const span=buf.duration-origin;
            const revBuf=reversedBuffer(buf);
            let curSample=from,curAge=age;
            while(curSample<until){
              const cyc=curAge%(span*2),back=cyc>=span;
              const posInHalf=back?cyc-span:cyc;
              const remainBuf=Math.max(1e-4,span-posInHalf);
              const segSamples=Math.max(1,Math.min(until-curSample,Math.ceil(remainBuf*rate/speed)));
              const sBuf=back?revBuf:buf;
              const sOff=Math.max(0,Math.min(sBuf.duration-1e-4,back?posInHalf:(origin+posInHalf)));
              const src=ctx.createBufferSource();src.buffer=sBuf;src.playbackRate.value=speed;
              src.connect(amp);
              src.start((curSample-i)/rate,sOff);
              src.stop((curSample+segSamples-i)/rate);
              curSample+=segSamples;
              curAge+=segSamples*speed/rate;
            }
          }else{
            const source=ctx.createBufferSource();source.buffer=buf;source.playbackRate.value=speed;
            source.loop=c.loop==='loop'||c.loop===true;source.loopStart=origin;source.loopEnd=buf.duration;
            source.connect(amp);source.start((from-i)/rate,offset);source.stop((until-i)/rate);
          }
        }
        const out=await ctx.startRendering(),left=out.getChannelData(0),right=out.getChannelData(1),pcm=new Float32Array(count*2);
        for(let j=0;j<count;j++){pcm[2*j]=Math.max(-1,Math.min(1,left[j]));pcm[2*j+1]=Math.max(-1,Math.min(1,right[j]));}
        await send('pcm',pcm);
      }
    }
    await send('done',JSON.stringify([...warnings].slice(0,100)));
  }catch(e){await send('failed',String(e.message||e).split(secret).join('…')).catch(()=>{});}
})();
