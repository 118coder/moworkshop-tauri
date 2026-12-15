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
  try {
    const {doc,timeline:tl,summary,plan:p,biaSize,heartGap,biaFont,heartPic,heartShape}=await send('snapshot');
    const {S,Stage,Sound}=MW, warnings=new Set(), clips=[], active=new WeakMap();
    const asset=MW.assetURL;
    MW.movieURL=url=>String(url).replace(/^\/api\/asset\?path=/,'/api/asset?key='+secret+'&path=');
    MW.assetURL=key=>MW.movieURL(asset(key));
    Object.assign(S,{doc,tl,summary,time:p.start,sound:false,tts:false,movieAlpha:!!p.alpha});
    if(biaSize)MW.Preferences.current.biaSize=biaSize;
    if(heartGap)MW.Preferences.current.heartGap=heartGap;
    if(biaFont!=null)MW.Preferences.current.biaFont=biaFont;
    if(heartPic!=null)MW.Preferences.current.heartPic=heartPic;
    if(heartShape)MW.Preferences.current.heartShape=heartShape;
    Stage.init();await document.fonts.ready;
    const dest=document.createElement('canvas');dest.width=p.width;dest.height=p.height;
    const useAlpha=!!p.alpha;
    const surface=document.getElementById('stageCanvas'),g=dest.getContext('2d',{alpha:useAlpha});
    g.imageSmoothingQuality='high';
    const png=p.format==='png'||p.format==='mov'||!!p.alphaexp;
    let batch=[];
    if(!p.audioOnly){
      for(let t=p.start;t<p.end;t++){
        S.time=t;
        const used=await Stage.movieFrame(surface,t,{transparent:useAlpha});
        for(const rec of used){
          const a=rec.movieAudio,prev=active.get(rec);
          if(!p.audio||!a?.volume)continue;
          if(prev&&prev.end===t&&prev.rate===a.rate&&prev.volume===a.volume&&Math.abs(prev.elapsed+(t-prev.start)*a.rate/tl.fps-a.elapsed)<.001){prev.end++;continue;}
          const clip={...a,start:t,end:t+1,video:!!rec.el.videoWidth};active.set(rec,clip);clips.push(clip);
        }
        g.clearRect(0,0,p.width,p.height);
        g.drawImage(surface,0,0,p.width,p.height);
        const blob=await new Promise(resolve=>dest.toBlob(resolve,png?'image/png':'image/jpeg',.975));
        if(!blob)throw Error('浏览器未返回画面');batch.push(blob);
        if(batch.length>=8||t===p.end-1||batch.reduce((n,b)=>n+b.size,0)>24000000){await send('frames/'+batch.length,new Blob(batch));batch=[];}
      }
    }
    if(p.audio){
      await send('mix');
      // 同一对白被并行效果切片时不重放；跨区间截取保持音频原偏移。
      let music=null;
      for(const seg of tl.segments){
        if(!seg.frames)continue;
        const name=seg.scene.music;
        if(!music||music.src!==name){
          if(music)music.end=seg.start;
          music=name?{src:name,url:Sound.assetURLFor(name),start:seg.start,end:tl.totalFrames,volume:.9,loop:true}:null;
          if(music)clips.push(music);
        }
        if(seg.start!==(seg.stmtStart??seg.start))continue;
        for(const c of Sound.tracks(seg)){
          const start=seg.start+c.delay,end=seg.stmtEnd||seg.end;
          if(end>start)clips.push({src:c.name,url:Sound.assetURLFor(c.name),start,end,volume:1,voice:c.voice});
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
      const sample=t=>Math.round((t-p.start)*rate/p.fps);
      const cues=clips.filter(c=>c.end>p.start&&c.start<p.end).sort((a,b)=>a.start-b.start);
      let next=0,running=[];
      for(let i=0;i<total;i+=rate*8){
        const count=Math.min(total-i,rate*8),ctx=new OfflineAudioContext(2,count,rate);
        running=running.filter(c=>sample(c.end)>i);
        while(next<cues.length&&sample(cues[next].start)<i+count)running.push(cues[next++]);
        for(const c of running){
          const from=Math.max(i,sample(c.start)),until=Math.min(i+count,sample(c.end));if(until<=from)continue;
          const buf=await load(c);if(!buf)continue;
          const speed=c.rate||1,origin=c.from||0,age=(c.elapsed||0)+(from-sample(c.start))*speed/rate;
          if(origin>=buf.duration)continue;
          const offset=origin+(c.loop?age%(buf.duration-origin):age);if(offset>=buf.duration)continue;
          const source=ctx.createBufferSource(),amp=ctx.createGain();source.buffer=buf;source.playbackRate.value=speed;
          source.loop=!!c.loop;source.loopStart=origin;source.loopEnd=buf.duration; amp.gain.value=c.volume;
          source.connect(amp).connect(ctx.destination);source.start((from-i)/rate,offset);source.stop((until-i)/rate);
        }
        const out=await ctx.startRendering(),left=out.getChannelData(0),right=out.getChannelData(1),pcm=new Float32Array(count*2);
        for(let j=0;j<count;j++){pcm[2*j]=Math.max(-1,Math.min(1,left[j]));pcm[2*j+1]=Math.max(-1,Math.min(1,right[j]));}
        await send('pcm',pcm);
      }
    }
    await send('done',JSON.stringify([...warnings].slice(0,100)));
  }catch(e){await send('failed',String(e.message||e).split(secret).join('…')).catch(()=>{});}
})();
