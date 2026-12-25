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
  function encodeFrame(bitmap,type,quality,mode){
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
      w.postMessage({id,bitmap,type,quality:quality==null?undefined:quality,mode},[bitmap]);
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
    const mainPng=p.mainPng!=null?(png||!!p.mainPng):(png||voukoder);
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
      const recordAudio=(used,t)=>{
        for(const rec of used){
          const a=rec.movieAudio,prev=active.get(rec);
          if(!p.audio||!a?.volume)continue;
          if(prev&&prev.end===t&&prev.from===a.from&&prev.loop===a.loop&&prev.url===a.url&&
             prev.rate===a.rate&&prev.volume===a.volume&&Math.abs(prev.elapsed+(t-prev.start)*a.rate/tl.fps-a.elapsed)<.001){prev.end++;continue;}
          const clip={...a,start:t,end:t+1,video:!!(rec.el&&rec.el.videoWidth)||!!rec.frameVideo};active.set(rec,clip);clips.push(clip);
        }
      };
      // 首选通道：WebCodecs VideoEncoder 直出 Annex-B H.264，跳过 JPEG/PNG 双重软编解码（1080p 实测 197–235 fps）。
      // 不支持或配置失败时自动无缝回退到下方 Worker JPEG/PNG + FFmpeg 路径。
      const tryWebCodecs=async()=>{
        if(!p.h264Pipe||typeof VideoEncoder==='undefined'||typeof VideoFrame==='undefined'||typeof OffscreenCanvas==='undefined')return false;
        const need51=p.width*p.height>1920*1088||p.fps>30;
        const codecs=need51
          ?['avc1.640033','avc1.4D0033','avc1.42E033']
          :['avc1.640028','avc1.4D0028','avc1.42E028','avc1.640033'];
        const hwPrefs=p.hwaccels?['prefer-hardware','prefer-software']:['prefer-software'];
        const calcBitrate=(crf)=>{
          const base=10_000_000*(p.width*p.height*p.fps)/(1920*1080*30);
          return Math.round(Math.max(1_000_000,Math.min(45_000_000,base*Math.pow(2,(18-crf)/6))));
        };
        const mainBps=calcBitrate(Number(p.crf??18));
        const maskBps=calcBitrate(Math.min(12,Number(p.crf??18)));
        let picked=null;
        for(const hw of hwPrefs){
          for(const codec of codecs){
            try{
              const cfg={codec,width:p.width,height:p.height,framerate:p.fps,bitrate:mainBps,bitrateMode:'variable',latencyMode:'quality',hardwareAcceleration:hw,avc:{format:'annexb'}};
              const sup=await VideoEncoder.isConfigSupported(cfg);
              if(sup?.supported){picked={hw,codec,mainCfg:cfg,maskCfg:{...cfg,bitrate:maskBps}};break;}
            }catch(e){}
          }
          if(picked)break;
        }
        if(!picked)return false;
        const mainChunks=[],maskChunks=[];
        let mainCount=0,maskCount=0,encErr=null;
        const pushChunk=(arr,chunk)=>{const buf=new Uint8Array(chunk.byteLength);chunk.copyTo(buf);arr.push(buf);};
        const mainEnc=new VideoEncoder({
          output:(chunk)=>{pushChunk(mainChunks,chunk);mainCount++;},
          error:(e)=>{encErr=e;},
        });
        const maskEnc=matte?new VideoEncoder({
          output:(chunk)=>{pushChunk(maskChunks,chunk);maskCount++;},
          error:(e)=>{encErr=e;},
        }):null;
        try{
          mainEnc.configure(picked.mainCfg);
          if(maskEnc)maskEnc.configure(picked.maskCfg);
        }catch(e){
          try{mainEnc.close();}catch(_){}
          try{maskEnc&&maskEnc.close();}catch(_){}
          return false;
        }
        const wcDest=new OffscreenCanvas(p.width,p.height);
        const wcCtx=wcDest.getContext('2d',{alpha:false});
        if(!wcCtx){try{mainEnc.close();}catch(_){}try{maskEnc&&maskEnc.close();}catch(_){}return false;}
        wcCtx.imageSmoothingQuality='high';
        let wcMatte=null,wcMatteOut=null,wcMatteOutCtx=null;
        if(matte){
          wcMatte=new OffscreenCanvas(p.width,p.height);
          const mctx=wcMatte.getContext('2d',{alpha:true});
          wcMatteOut=new OffscreenCanvas(p.width,p.height);
          wcMatteOutCtx=wcMatteOut.getContext('2d',{alpha:true});
          if(!mctx||!wcMatteOutCtx){try{mainEnc.close();}catch(_){}try{maskEnc&&maskEnc.close();}catch(_){}return false;}
          mctx.imageSmoothingQuality='high';
          wcMatteOutCtx.imageSmoothingQuality='high';
        }
        await send('mode/h264',picked.hw==='prefer-hardware'?'hw':'sw');
        const gop=Math.max(30,p.fps*2);
        const frameUs=Math.round(1_000_000/p.fps);
        const flushH264=async(force)=>{
          if(encErr)throw encErr;
          if(force){
            await mainEnc.flush();
            if(maskEnc)await maskEnc.flush();
          }
          if(encErr)throw encErr;
          const sendN=matte?Math.min(mainCount,maskCount):mainCount;
          if(sendN>0){
            const take=Math.min(120,sendN);
            // 必须先 splice 扣减再 await send，防止网络往返期间 output() 新推入的 chunk 被清空丢帧。
            const part=mainChunks.splice(0,take);
            mainCount-=take;
            const mpart=matte?maskChunks.splice(0,take):null;
            if(matte)maskCount-=take;
            await send('h264/'+take,new Blob(part));
            if(matte)await send('mh264/'+take,new Blob(mpart));
          }
        };
        const paintMatteOut=()=>{
          wcMatteOutCtx.globalCompositeOperation='source-over';
          wcMatteOutCtx.clearRect(0,0,p.width,p.height);
          wcMatteOutCtx.drawImage(wcMatte,0,0);
          wcMatteOutCtx.globalCompositeOperation='source-in';
          wcMatteOutCtx.fillStyle='#ffffff';
          wcMatteOutCtx.fillRect(0,0,p.width,p.height);
          wcMatteOutCtx.globalCompositeOperation='destination-over';
          wcMatteOutCtx.fillStyle='#000000';
          wcMatteOutCtx.fillRect(0,0,p.width,p.height);
          wcMatteOutCtx.globalCompositeOperation='source-over';
        };
        const waitDequeue=(enc)=>new Promise((resolve)=>{
          let done=false;
          const fin=()=>{if(done)return;done=true;resolve();};
          try{enc.addEventListener('dequeue',fin,{once:true});}catch(_){fin();}
          if(enc.encodeQueueSize<=16)fin();
        });
        for(let t=p.start;t<p.end;){
          if(encErr)throw encErr;
          S.time=t;
          const mainRes=await Stage.movieFrame(wcDest,t,{transparent:false,layers:matte?null:(p.layers||null),trackStatic:true});
          const used=Array.isArray(mainRes)?mainRes:(mainRes?.used||[]);
          let until=Array.isArray(mainRes)?t:(mainRes?.staticUntil||t);
          recordAudio(used,t);
          if(matte){
            const mRes=await Stage.movieFrame(wcMatte,t,{transparent:true,layers:p.layers||null,trackStatic:true});
            const mUntil=Array.isArray(mRes)?t:(mRes?.staticUntil||t);
            until=Math.min(until,mUntil);
            paintMatteOut();
          }
          const repeat=(!used.length&&until>t+1)?(Math.min(until,p.end)-(t+1)):0;
          for(let k=0;k<=repeat;k++){
            const idx=t+k-p.start;
            const ts=Math.round(idx*1_000_000/p.fps);
            const kf=(idx%gop)===0;
            const vf=new VideoFrame(wcDest,{timestamp:ts,duration:frameUs});
            mainEnc.encode(vf,{keyFrame:kf});
            vf.close();
            if(matte){
              const mvf=new VideoFrame(wcMatteOut,{timestamp:ts,duration:frameUs});
              maskEnc.encode(mvf,{keyFrame:kf});
              mvf.close();
            }
            if(mainEnc.encodeQueueSize>24)await waitDequeue(mainEnc);
            if(maskEnc&&maskEnc.encodeQueueSize>24)await waitDequeue(maskEnc);
            if(mainCount>=30&&(!matte||maskCount>=30))await flushH264(false);
          }
          t+=1+repeat;
        }
        await flushH264(true);
        while(mainCount>0&&(!matte||maskCount>0))await flushH264(false);
        if(mainCount!==0||(matte&&maskCount!==0))throw Error('H.264 编码帧数不一致：'+mainCount+'/'+(matte?maskCount:0));
        try{mainEnc.close();}catch(_){}
        try{maskEnc&&maskEnc.close();}catch(_){}
        return true;
      };
      const usedWebCodecs=await tryWebCodecs();
      if(usedWebCodecs){
        for(const w of encWorkers){try{w.terminate();}catch(e){}}
      }else{
      // OffscreenCanvas + worker 并行压缩：主线程只画帧，编码与出片流水线重叠。
      // 黑白蒙版双导出也走 worker（主画面与蒙版并行编码；支持服务端 rawMatte 1 字节/像素灰度流）。
      let renderDest=null,matteDest=null;
      if(encWorkers.length&&typeof OffscreenCanvas!=='undefined'){
        try{
          const oc=new OffscreenCanvas(p.width,p.height);
          const ocg=oc.getContext('2d',{alpha:matte?false:useAlpha});
          if(ocg&&typeof oc.transferToImageBitmap==='function'){ocg.imageSmoothingQuality='high';renderDest=oc;}
          if(matte&&renderDest){
            const mc=new OffscreenCanvas(p.width,p.height);
            const mcg=mc.getContext('2d',{alpha:true});
            if(mcg&&typeof mc.transferToImageBitmap==='function'){mcg.imageSmoothingQuality='high';matteDest=mc;}
            else renderDest=null;
          }
        }catch(e){renderDest=null;matteDest=null;}
      }
      const useWorker=!!renderDest&&(!matte||!!matteDest);
      const rawMatte=useWorker&&matte&&!!p.rawMatte;
      const canDup=!!p.dup&&p.format!=='png';
      const batchLimit=rawMatte?(p.width>2000?4:8):8;
      const encType=mainPng?'image/png':'image/jpeg';
      const encQuality=mainPng?undefined:(voukoder?.96:.92);
      const matteEncType=rawMatte?'raw-gray':'image/png';
      let pending=[],mattePending=[];
      const flushPending=async()=>{
        if(!pending.length)return;
        const [blobs,mBlobs]=await Promise.all([
          Promise.all(pending),
          matte?Promise.all(mattePending):Promise.resolve([]),
        ]);
        pending=[];mattePending=[];
        for(const b of blobs){if(!b)throw Error('浏览器未返回画面');batch.push(b);}
        if(matte)for(const mb of mBlobs){if(!mb)throw Error('浏览器未返回蒙版');matteBatch.push(mb);}
        await flushFrames();
      };
      const sendRepeat=async(count,colorBlob,matteBlob)=>{
        if(!(count>0))return;
        if(canDup){
          let left=count;
          while(left>0){
            const chunk=Math.min(120,left);
            await send('dup/'+chunk);
            left-=chunk;
          }
          return;
        }
        // 兼容旧版服务端（无 /dup）：跳过重绘与 Worker 压缩，直接复用已编码 Blob。
        for(let k=0;k<count;k++){
          batch.push(colorBlob);
          if(matte)matteBatch.push(matteBlob);
          const bytes=batch.reduce((n,b)=>n+b.size,0)+matteBatch.reduce((n,b)=>n+b.size,0);
          if(batch.length>=batchLimit||bytes>24000000)await flushFrames();
        }
        await flushFrames();
      };
      for(let t=p.start;t<p.end;){
        S.time=t;
        if(useWorker){
          const mainRes=await Stage.movieFrame(renderDest,t,{transparent:matte?false:useAlpha,layers:matte?null:(p.layers||null),trackStatic:true});
          const used=Array.isArray(mainRes)?mainRes:(mainRes?.used||[]);
          let until=Array.isArray(mainRes)?t:(mainRes?.staticUntil||t);
          recordAudio(used,t);
          const colorJob=encodeFrame(renderDest.transferToImageBitmap(),encType,encQuality);
          let matteJob=null;
          if(matte){
            const mRes=await Stage.movieFrame(matteDest,t,{transparent:true,layers:p.layers||null,trackStatic:true});
            const mUntil=Array.isArray(mRes)?t:(mRes?.staticUntil||t);
            until=Math.min(until,mUntil);
            matteJob=encodeFrame(matteDest.transferToImageBitmap(),matteEncType,undefined,'matte-mask');
          }
          const repeat=(p.format!=='png'&&!used.length&&until>t+1)?(Math.min(until,p.end)-(t+1)):0;
          if(repeat>0&&(canDup||repeat>=6)){
            if(pending.length)await flushPending();
            const colorBlob=await colorJob;
            const matteBlob=matte?await matteJob:null;
            if(!colorBlob)throw Error('浏览器未返回画面');
            if(matte&&!matteBlob)throw Error('浏览器未返回蒙版');
            batch.push(colorBlob);
            if(matte)matteBatch.push(matteBlob);
            await flushFrames();
            await sendRepeat(repeat,colorBlob,matteBlob);
            t+=1+repeat;
            continue;
          }
          pending.push(colorJob);
          if(matte)mattePending.push(matteJob);
          if(pending.length>=batchLimit||t===p.end-1)await flushPending();
          t+=1;
          continue;
        }
        // 回退路径（无 OffscreenCanvas/Worker）：仍支持静止帧 Blob 复用。
        const mainRes=await Stage.movieFrame(surface,t,{transparent:matte?false:useAlpha,layers:matte?null:(p.layers||null),trackStatic:true});
        const used=Array.isArray(mainRes)?mainRes:(mainRes?.used||[]);
        let until=Array.isArray(mainRes)?t:(mainRes?.staticUntil||t);
        recordAudio(used,t);
        let colorBlob=null,matteBlob=null;
        if(matte){
          g.clearRect(0,0,p.width,p.height);
          g.drawImage(surface,0,0,p.width,p.height);
          colorBlob=await new Promise(resolve=>dest.toBlob(resolve,mainPng?'image/png':'image/jpeg',.92));
          if(!colorBlob)throw Error('浏览器未返回画面');
          const mRes=await Stage.movieFrame(surface,t,{transparent:true,layers:p.layers||null,trackStatic:true});
          const mUntil=Array.isArray(mRes)?t:(mRes?.staticUntil||t);
          until=Math.min(until,mUntil);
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
        const repeat=(p.format!=='png'&&!used.length&&until>t+1)?(Math.min(until,p.end)-(t+1)):0;
        if(repeat>0&&(canDup||repeat>=6)){
          await flushFrames();
          batch.push(colorBlob);
          if(matte)matteBatch.push(matteBlob);
          await flushFrames();
          await sendRepeat(repeat,colorBlob,matteBlob);
          t+=1+repeat;
          continue;
        }
        batch.push(colorBlob);
        if(matte)matteBatch.push(matteBlob);
        const totalBytes=batch.reduce((n,b)=>n+b.size,0)+matteBatch.reduce((n,b)=>n+b.size,0);
        if(batch.length>=8||t===p.end-1||totalBytes>24000000)await flushFrames();
        t+=1;
      }
      if(useWorker)await flushPending();
      for(const w of encWorkers){try{w.terminate();}catch(e){}}
      }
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
      const decodeCtx=new OfflineAudioContext(2,1,rate);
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
          value=await decodeCtx.decodeAudioData(await r.arrayBuffer());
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
