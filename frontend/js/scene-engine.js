/* 演出模板 v1。帧坐标是整数；图层区间左闭右开。预览与主舞台共用同一插值与合成路径。 */
(function(MW){
  'use strict';
  const W=1920,H=1080, A=MW.Stage.compositeTools, {clamp}=MW;
  const types=['场景','角色','常驻立绘','视频','文字','音效','效果'];
  const curves={平滑:'inout',匀速:'linear',加速:'in',减速:'out',急停:'snap',弹跳:'bounce-out',保持:'hold'};
  const blends={正常:'source-over',滤色:'screen',叠加:'overlay',相加:'lighter',正片叠底:'multiply'};
  const finite=(v,d,lo,hi)=>clamp(Number.isFinite(+v)?+v:d,lo,hi);
  const frame=(v,n)=>Math.round(finite(v,0,0,n-1));
  const str=(v,d='')=>typeof v==='string'?v:d;
  const numKey=(t,x=960,y=540,s=100,r=0,o=100,e='平滑')=>({t,x,y,s,r,o,e});
  function pose(l,t) {
    const keys=l.keys;
    let lo=0,hi=keys.length;
    while(lo<hi){const m=(lo+hi)>>1;if(keys[m].t<=t)lo=m+1;else hi=m;}
    const a=keys[Math.max(0,lo-1)],b=keys[lo];
    if(!b || t<=a.t || a.e==='保持')return {...a,t,...(a.v?{v:{...a.v}}:{})};
    const p=A.ease(curves[a.e]||'linear',(t-a.t)/(b.t-a.t)),v={t,e:a.e};
    for(const k of ['x','y','s','r','o']) v[k]=a[k]+(b[k]-a[k])*p;
    if(a.v){v.v={};for(const [key,start] of Object.entries(a.v))v.v[key]=start+((b.v?.[key]??start)-start)*p;}
    return v;
  }
  function setKey(l,k){
    const i=l.keys.findIndex(x=>x.t>=k.t);
    if(i<0)l.keys.push(k);else l.keys.splice(i,l.keys[i].t===k.t?1:0,k);
  }
  function retime(doc,n) {
    const old=doc.n; n=clamp(Math.round(n),1,144000);
    for(const l of doc.layers){
      l.a=frame(l.a*n/old,n);l.b=clamp(Math.round(l.b*n/old),l.a+1,n);
      const keys=l.keys;l.keys=[];
      for(const k of keys)setKey(l,{...k,t:clamp(frame(k.t*(n-1)/Math.max(1,old-1),n),l.a,l.b-1)});
    }
    for(const m of doc.markers||[])m.t=frame(m.t*(n-1)/Math.max(1,old-1),n);
    doc.n=n;return doc;
  }
  // 阵容和未采用的表情仅属于模板，不随剧本实例传出。
  function project(doc){return {...doc,lineups:undefined,layers:doc.layers.filter(l=>MW.Containers.enabled(l,doc)).map(l=>({...l,variants:undefined}))};}
  function encode(doc){
    const data={版本:1,帧率:doc.fps,图层:doc.layers.map(l=>({编号:l.id,名称:l.name,类型:l.type,素材:l.src||undefined,
      原文件:l.sourceName||undefined,垂直偏移:l.dy||undefined,差分:l.variants?.length?l.variants.map(v=>[v.src,v.name]):undefined,
      入点:l.a,出点:l.b,候场:l.off||undefined,隐藏:l.hidden||undefined,锁定:l.lock||undefined,镜像:l.flip||undefined,混合:l.blend!=='正常'?l.blend:undefined,
      预设:l.fx||undefined,对象:l.target||undefined,参数:Object.keys(l.p).length?l.p:undefined,
      关键帧:l.keys.map(k=>[k.t,k.x,k.y,k.s,k.r,k.o,k.e,...(k.v?[k.v]:[])])}))};
    if(doc.avoid===false)data.自由叠放=true;
    if(doc.markers?.length)data.剧情标记=doc.markers.map(m=>[m.t,m.name]);
    if(doc.lineups?.length)data.阵容=doc.lineups.map(v=>({名称:v.name,成员:v.ids}));
    return `<compose>:${doc.name.replace(/[|\n\r]/g,'·')}|${doc.n}|${JSON.stringify(data)}`;
  }
  function decode(line){
    const hit=line.trim().match(/^<compose>:([^|]+)\|(\d+)\|(.+)$/);
    if(!hit||line.length>2000000)throw Error('演出模板行不完整或过大');
    const data=JSON.parse(hit[3]),n=+hit[2],ids=new Set();
    if(data.版本!==1||n<1||n>144000||!Array.isArray(data.图层)||data.图层.length>256)throw Error('不支持的模板版本、时长或图层数');
    const layers=data.图层.map(o=>{
      if(!types.includes(o.类型)||!Number.isSafeInteger(o.编号)||ids.has(o.编号)||!o.编号||!Array.isArray(o.关键帧)||!o.关键帧.length||o.关键帧.length>4096)throw Error('模板图层或关键帧不完整');
      ids.add(o.编号);
      const a=frame(o.入点,n),b=Math.round(finite(o.出点,n,a+1,n)), p={};
      for(const [k,v] of Object.entries(o.参数||{}))if(/^[a-z][a-z0-9_]*$/.test(k)&&['number','string'].includes(typeof v))p[k]=String(v);
      const keys=o.关键帧.map(([t,x,y,s,r,alpha,e])=>numKey(clamp(frame(t,n),a,b-1),finite(x,960,-9999,9999),finite(y,540,-9999,9999),finite(s,100,0,1000),finite(r,0,-3600,3600),finite(alpha,100,0,100),Object.hasOwn(curves,e)?e:'平滑')).sort((a,b)=>a.t-b.t);
      const byTime=new Map(o.关键帧.map(row=>[clamp(frame(row[0],n),a,b-1),row[7]]));
      for(const k of keys){
        const v=byTime.get(k.t);if(!v||typeof v!=='object')continue;
        for(const [name,val] of Object.entries(v))if(Object.hasOwn(p,name)&&Number.isFinite(val)) (k.v??={})[name]=clamp(val,-100000,100000);
      }
      return {id:o.编号,type:o.类型,name:str(o.名称,o.类型),src:str(o.素材),fx:str(o.预设),target:Number(o.对象)||0,off:!!o.候场,hidden:!!o.隐藏,lock:!!o.锁定,flip:!!o.镜像,
        sourceName:str(o.原文件).split(/[\\/]/).pop().slice(0,255),dy:finite(o.垂直偏移,0,-2000,2000),
        variants:Array.isArray(o.差分)?o.差分.slice(0,64).filter(x=>Array.isArray(x)&&str(x[0])).map(([src,name])=>({src,name:str(name).slice(0,256)})):undefined,
        blend:Object.hasOwn(blends,o.混合)?o.混合:'正常',a,b,p,keys};
    });
    const doc={name:hit[1],n,fps:finite(data.帧率,30,1,240),layers};
    if(data.自由叠放===true)doc.avoid=false;
    if(Array.isArray(data.阵容))doc.lineups=data.阵容.slice(0,60).filter(x=>x&&str(x.名称)&&Array.isArray(x.成员)).map(x=>({name:x.名称.slice(0,36),ids:[...new Set(x.成员.filter(i=>Number.isSafeInteger(i)&&i>0&&i<=1e9))].slice(0,256)}));
    if(Array.isArray(data.剧情标记))doc.markers=data.剧情标记.slice(0,300).filter(x=>Array.isArray(x)&&str(x[1])).map(([t,s])=>({t:frame(t,n),name:s.slice(0,36)})).sort((a,b)=>a.t-b.t);
    return doc;
  }
  const size=()=>{const c=document.createElement('canvas');c.width=W;c.height=H;return c.getContext('2d');};
  let scratch,solo,black,player;
  const cache=new WeakMap();
  const live=(l,t)=>!l.hidden&&t>=l.a&&t<l.b;
  const progress=(l,t)=>clamp((t-l.a)/Math.max(1,l.b-l.a-1),0,1);
  const asset=s=>MW.S.summary?.mediaAssets?.[s]||s;
  function cue(l,t){
    const [kind,preset]=l.fx.split('.');
    return {p:progress(l,t),lt:t-l.a,c:{kind:kind==='trans'?'transition':kind,line:l.id,id:l.fx,frames:l.b-l.a,target:l.target,params:{...l.p,preset}}};
  }
  const safeSource=s=>typeof s==='string'&&!/^(?:https?:|data:|blob:|\/\/)/i.test(s);
  // 缓存最近显示尺寸，缺图后仍可在编辑画布上定位；不改变剧本内容。
  let sizes,writeSize;
  function boundary(src,w,h){
    if(!sizes){const old=MW.Atelier?.pref('boxSizes',[]);sizes=new Map(Array.isArray(old)?old.filter(p=>Array.isArray(p)&&Array.isArray(p[1])&&p[1].every(Number.isFinite)):[]);}
    const prev=sizes.get(src);
    if(w>0&&h>0&&(w!==prev?.[0]||h!==prev?.[1])){
      sizes.set(src,[w,h]);if(sizes.size>160)sizes.delete(sizes.keys().next().value);
      clearTimeout(writeSize);writeSize=setTimeout(()=>MW.Atelier?.save('boxSizes',[...sizes]),400);
    }
    return prev||[520,930];
  }
  function content(g,l,t,k,anims,playing,fps,scope,missing){
    const src=asset(l.src),action=A.actFor(l.id,anims,l.id),cx=k.x+(action?.dx||0),cy=k.y+(action?.dy||0);
    const scale=k.s/100*(action?.scale||1),rot=k.r*Math.PI/180+(action?.rot||0);
    g.save();g.translate(cx,cy);g.rotate(rot);g.scale(l.flip?-scale:scale,scale);
    let w=W,h=H;const shift=['角色','常驻立绘'].includes(l.type)?l.dy||0:0;
    if(l.type==='场景'){
      g.translate(-960,-540);if(safeSource(src)){A.paintBg(g,src,t,A.look(),null);if(/\.(png|jpe?g|webp)$/i.test(src)&&A.getImage(src).error)missing.add(l.name);}else missing.add(l.name);
    }else if(l.type==='文字'&&l.fx.startsWith('cine.')){
      const dims=MW.Cine.typography(g,l,progress(l,t));w=dims?.w||90;h=dims?.h||72;
    }else if(l.type==='文字'){
      const fx={...l.p,x:960,y:540,styled:true,size:finite(l.p.size,72,8,500)};
      g.translate(-960,-540);A.drawTitleFx(g,{title:l.src,titleFx:fx},{start:l.a,end:l.b},t,A.look());
      h=fx.size*1.4;w=Math.max(90,fx.size*l.src.length);
    }else{
      let img;
      if(l.type==='视频'){
        if(src&&safeSource(src)){
          const rec=A.getVideo(src,'合成'+scope+'-'+l.id);
          const elapsed=(t-l.a)*(MW.S.tl?.fps||30)/fps;
          A.syncVideo(rec,{params:l.p},elapsed,playing);
          if(rec.el.readyState>=2 && !rec.el.seeking){A.keepFrame(rec,rec.el);img=rec.el;}else img=rec.frame;if(rec.error)missing.add(l.name);
        }else missing.add(l.name);
      }else if(src&&safeSource(src)){
        const rec=A.getImage(src.replace(/^char:/,''));if(rec.ready)img=rec.img;else if(rec.error)missing.add(l.name);
      }else missing.add(l.name);
      const iw=img?.videoWidth||img?.naturalWidth||img?.width,ih=img?.videoHeight||img?.naturalHeight||img?.height;
      if(iw&&ih){
        const fit=l.type==='视频'?Math.min(W/iw,H/ih):Math.min(1600/iw,1000/ih);
        w=iw*fit;h=ih*fit;
        if(action?.flash)g.filter=`brightness(${1+action.flash*4})`;
        boundary(src,w,h);g.drawImage(img,-w/2,-h/2+shift,w,h);
        if(action?.emo)A.drawEmo(g,action.emo,0,-h*.38+shift,A.look());
      }else if(l.type!=='视频'||missing.has(l.name)){[w,h]=boundary(src);}
    }
    g.restore();return {id:l.id,x:cx-shift*scale*Math.sin(rot),y:cy+shift*scale*Math.cos(rot),w:w*scale,h:h*scale,rot};
  }
  function cameraTransform(l,t,doc){
    if(!l.fx.startsWith('camera.')&&!['fx.shake','fx.heartbeat'].includes(l.fx))return null;
    const q=cue(l,t),P=q.c.params,k=P.preset,p=q.p,lt=q.lt,amount=finite(P.amount,.65,0,5);
    const target=doc.layers.find(x=>x.id===l.target),{x,y}=pose(target||l,t),s=finite(P.strength,1,-1000,1000),fade=1-p;
    if(q.c.kind==='camera'){
      const u=A.ease(P.ease,p),pulse=Math.sin(lt*6.283/Math.max(1,+P.period||45));
      let zoom=1,dx=0,dy=0,rot=0;
      if(k==='pan'||k==='panby'||k==='drift'){dx=(+P.dx||+P.x||0)*u;dy=(+P.dy||+P.y||0)*u;}
      else if(k==='rot')rot=(+P.angle||0)*u*Math.PI/180;
      else if(k==='shake'||k==='handheld'){const a=s*(k==='shake'?fade:1);dx=P.dir==='y'?0:Math.sin(lt*2.13)*a;dy=P.dir==='x'?0:Math.cos(lt*3.87)*a;}
      else if(k==='pulse')zoom=1+pulse*(+P.amount||s);
      else {zoom=1+(amount-1)*u;if(k==='focus'){dx=(960-x)*zoom*u;dy=(540-y)*zoom*u;}}
      return [zoom,dx,dy,rot];
    }
    if(k==='shake')return [1+.035*fade,P.dir==='y'?0:Math.sin(lt*2.13)*s*fade,P.dir==='x'?0:Math.cos(lt*3.7)*s*fade,0];
    return [1+s*Math.max(0,Math.sin(p*Math.PI*2*(+P.count||3))),0,0,0];
  }
  // 效果处理当前图层或它下方的合成结果；不修改工程的镜头、滤镜或常驻状态。
  function effect(g,l,t,doc){
    const q=cue(l,t),P=q.c.params,k=P.preset,p=q.p,lt=q.lt,keys=pose(l,t),amount=finite(P.amount,.65,0,5);
    const target=doc.layers.find(x=>x.id===l.target),point=target?pose(target,t):keys;
    const x=point.x,y=point.y, s=finite(P.strength,1,-1000,1000), fade=1-p;
    scratch ||= size();const z=scratch;z.save();z.clearRect(0,0,W,H);z.drawImage(g.canvas,0,0);
    const transform=(zoom,dx,dy,angle=0)=>{
      z.save();z.clearRect(0,0,W,H);z.translate(960+dx,540+dy);z.rotate(angle);z.scale(zoom,zoom);z.drawImage(g.canvas,-960,-540);z.restore();
    };
    const camera=cameraTransform(l,t,doc);
    if(q.c.kind==='cine'){
      MW.Cine.paint(z,g.canvas,l,keys,p,lt/doc.fps);
    }else if(q.c.kind==='particle'){
      z.translate(keys.x,keys.y);z.rotate(keys.r*Math.PI/180);z.scale(keys.s/100,keys.s/100);z.translate(-960,-540);
      if(!safeSource(P.tex))delete P.tex;
      const m=z.getTransform();A.drawParticles(z,[q],lt,P.layer||'front',A.look(),m,m);
    }else if(q.c.kind==='curtain'){
      const hold=clamp((+P.hold||0)/q.c.frames,0,.95),u=Math.min(1,Math.min(p,1-p)*2/(1-hold));
      A.drawCurtain(z,{...P,size:+P.size||0,cover:k==='open'?1-p:k==='close'?p:u,mode:k==='blink'?'eye':P.mode});
    }else if(q.c.kind==='transition'){
      if(!black){black=size();black.fillStyle='#000';black.fillRect(0,0,W,H);}
      A.aux();z.clearRect(0,0,W,H);A.compositeTransition(z,black.canvas,g.canvas,{...P,effect:k},p,lt);
    }else if(q.c.kind==='camera'){
      transform(...camera);
    }else if(q.c.kind==='fx'){
      const lens={[k]:amount,bars:k==='bars'?+P.size:0,speedDir:P.dir,maskX:x,maskY:y,maskR:+P.radius,maskSoft:+P.soft};
      const mood={memory:'sepia',dream:'pastel',tense:'cold',horror:'horror',retro:'warm',cyber:'vivid'}[k];
      const scene={lens,lensParams:P,grade:k==='grade'?P.grade:mood,sprites:[]};
      if(mood)Object.assign(lens,({memory:{film:.4,mono:.35},dream:{bloom:.7,blur:.14},tense:{speed:.5},horror:{scan:.5,mono:.65},retro:{film:1,bars:80},cyber:{ca:.6,scan:.4}})[k]);
      if(k==='bgblur')lens.blur=amount;
      const filter=A.lensFilterString(scene);
      if(filter!=='none'){z.filter=filter;z.clearRect(0,0,W,H);z.drawImage(g.canvas,0,0);z.filter='none';}
      if(k==='flash'||k==='dim'){z.fillStyle=k==='flash'?(P.color||'#fff'):'#000';z.globalAlpha=clamp(amount*(k==='flash'?fade:1),0,1);z.fillRect(0,0,W,H);}
      if(k==='vignette'||k==='horror'||k==='tense'){
        const v=z.createRadialGradient(960,540,100,960,540,1090);v.addColorStop(0,'transparent');v.addColorStop(1,`rgba(0,0,0,${clamp(amount,0,1)})`);z.fillStyle=v;z.fillRect(0,0,W,H);
      }
      if(camera)transform(...camera);
      if(k==='zoomblur'){z.globalAlpha=.18*fade;for(let i=1;i<8;i++){const a=i*s*.016;z.drawImage(g.canvas,-960*a,-540*a,W*(1+a),H*(1+a));}}
      if(k==='glitch'||k==='rgb'||lens.ca){A.aux();A.drawChannels(z,g.canvas,k==='ca'?amount*9:Math.sin(lt*1.4)*(k==='glitch'?amount:s)*28*fade);}
      if(k==='glitch')for(let i=0;i<10;i++){const line=(i*151+lt*73)%H;z.drawImage(g.canvas,0,line,W,24,Math.sin(i*45+lt)*amount*100*fade,line,W,24);}
      A.drawLens(z,scene,t,{},g.canvas);
      z.translate(x,y);z.rotate(keys.r*Math.PI/180);z.scale(keys.s/100,keys.s/100);z.translate(-960,-540);
      A.drawFxShot(z,q.c,p,lt,t,scene);
    }
    z.restore();g.save();g.globalAlpha=clamp(keys.o/100*(['memory','dream','tense','horror','retro','cyber'].includes(k)?amount:1),0,1);
    if(g.globalAlpha>=1)g.clearRect(0,0,W,H);
    g.drawImage(z.canvas,0,0);g.restore();
  }
  // 用绘制时同一尺寸与同一动作计算实际可见区域，镜像先于旋转。
  function castPose(l,k,acts){
    const src=asset(l.src),rec=src&&safeSource(src)&&A.getImage(src.replace(/^char:/,''));
    const img=rec?.ready?rec.img:null,iw=img?.naturalWidth,ih=img?.naturalHeight;
    const fit=iw&&ih?Math.min(1600/iw,1000/ih):0;
    const [w,h]=fit?[iw*fit,ih*fit]:boundary(src),dy=l.dy||0;
    const act=A.actFor(l.id,acts,l.id),scale=k.s/100*(act?.scale||1),rot=k.r*Math.PI/180+(act?.rot||0);
    const cx=k.x+(act?.dx||0),cy=k.y+(act?.dy||0);
    const local=new DOMMatrix().translateSelf(cx,cy).rotateSelf(rot*180/Math.PI).scaleSelf(l.flip?-scale:scale,scale);
    const [x,y,a,b]=MW.FrameLayout.bounds(img);
    const box={x:(x-.5)*w,y:(y-.5)*h+dy,w:w*a,h:h*b};
    return {id:l.id,slot:l.id,order:l.keys[0].x,box,local,moving:MW.FrameLayout.project(box,local),img,w,h,dy,act,rot,scale,ready:!!img};
  }
  // 场景画笔先填不透明底色。逆向检查四角，缩小、移出、半透明或蒙版不能当作整屏换景。
  function coversFrame(x,y,scale,r){
    const a=Math.abs(Math.cos(r)),b=Math.abs(Math.sin(r)),dx=960+Math.abs(x-960),dy=540+Math.abs(y-540);
    return a*dx+b*dy<=960*Math.abs(scale)+1e-6&&b*dx+a*dy<=540*Math.abs(scale)+1e-6;
  }
  function framePlan(doc,t){
    const shown=doc.layers.filter(l=>live(l,t)&&MW.Containers.enabled(l,doc)).map(l=>{
      const v=pose(l,t).v;if(!v)return l;
      const p={...l.p};for(const [key,value] of Object.entries(v))p[key]=String(value);
      return {...l,p};
    });
    const acts=shown.filter(l=>l.target&&l.fx.startsWith('act.')&&pose(l,t).o>0).map(l=>{
      const q=cue(l,t),a=pose(l,t).o/100;q.c.params.strength=finite(l.p.strength,1,-1000,1000)*a;q.c.params.opacity=a;return q;
    });
    const backdrop=shown.findLastIndex(l=>{
      if(l.type!=='场景'||!safeSource(asset(l.src))||l.blend!=='正常'||shown.some(f=>f.target===l.id&&f.type==='效果'))return false;
      const k=pose(l,t);return k.o===100&&coversFrame(k.x,k.y,k.s/100,k.r*Math.PI/180);
    });
    const cast=new Map(),visible=[];
    for(const l of shown)if(l.type==='角色'||l.type==='常驻立绘'){
      const k=pose(l,t),sp=castPose(l,k,acts);cast.set(l.id,sp);
      if(k.s>0&&k.o>0&&shown.indexOf(l)>backdrop)visible.push(sp);
    }
    if(doc.avoid!==false)MW.FrameLayout.separate(visible);
    // 单层镜头先于全局镜头。以实绘次序计算常驻框要避开的区域。
    const cameras=shown.map((l,i)=>({l,i,tr:l.type==='效果'&&pose(l,t).o>0&&cameraTransform(l,t,doc)})).filter(x=>x.tr);
    for(const s of visible){
      const index=shown.findIndex(l=>l.id===s.id),matrix=new DOMMatrix();
      const apply=({tr:[zoom,x,y,r]})=>matrix.preMultiplySelf(new DOMMatrix().translateSelf(960+x,540+y).rotateSelf(r*180/Math.PI).scaleSelf(zoom).translateSelf(-960,-540));
      for(const c of cameras)if(c.l.target===s.id&&c.l.fx!=='camera.focus')apply(c);
      for(const c of cameras)if(c.i>index&&(!c.l.target||c.l.fx==='camera.focus'))apply(c);
      s.viewMatrix=matrix;s.screen=matrix.multiply(s.local);
      s.screenBox=MW.FrameLayout.project(s.box,s.screen);
      s.head=MW.FrameLayout.project({...s.box,h:s.box.h*.32},s.screen);
    }
    if(doc.avoid!==false&&cameras.some(c=>c.l.target))MW.FrameLayout.separateScreen(visible);
    const covers=backdrop>=0&&!shown.some(l=>l.fx==='fx.mask')&&cameras.every(({i,l,tr:[z,x,y,r]})=>
      i<backdrop||(l.target&&l.fx!=='camera.focus')||coversFrame(960+x,540+y,z,r));
    return {shown,acts,cast,visible,covers};
  }
  function paintActor(g,l,s,missing){
    const {local:m,img,w,h,dy,act,rot}=s;
    if(img){
      boundary(asset(l.src),w,h);g.save();g.setTransform(m);
      if(act?.flash)g.filter=`brightness(${1+act.flash*4})`;
      g.drawImage(img,-w/2,-h/2+dy,w,h);
      if(act?.emo)A.drawEmo(g,act.emo,0,-h*.38+dy,A.look());
      g.restore();
    }else if(!l.src||!safeSource(asset(l.src))||A.getImage(asset(l.src).replace(/^char:/,''))?.error)missing.add(l.name);
    const scale=Math.hypot(m.a,m.b);
    return {id:l.id,x:m.c*dy+m.e,y:m.d*dy+m.f,w:w*scale,h:h*scale,rot,visible:s.moving};
  }
  function render(g,doc,t,playing=false,scope='预览',plan=framePlan(doc,t)){
    const {shown,acts,cast,visible}=plan,boxes=[],missing=new Set();
    g.save();g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,W,H);
    for(const l of shown){
      if(l.type==='效果'){
        if(!l.fx.startsWith('act.')&&(!l.target||l.fx==='camera.focus'||l.fx==='fx.mask'))effect(g,l,t,doc);
        continue;
      }
      if(l.type==='音效'){
        if(!playing&&String(scope).startsWith('分镜'))continue;
        const src=asset(l.src);
        if(!src||!safeSource(src)){missing.add(l.name);continue;}
        const rec=A.getVideo(src,'合成'+scope+'-'+l.id);
        A.syncVideo(rec,{params:l.p},(t-l.a)*(MW.S.tl?.fps||30)/doc.fps,playing);
        if(rec.error)missing.add(l.name);continue;
      }
      const k=pose(l,t);solo ||=size();solo.clearRect(0,0,W,H);
      boxes.push(cast.has(l.id)?paintActor(solo,l,cast.get(l.id),missing):content(solo,l,t,k,acts,playing,doc.fps,scope,missing));
      for(const fx of shown)if(fx.type==='效果'&&fx.target===l.id&&!fx.fx.startsWith('act.')&&fx.fx!=='camera.focus'&&fx.fx!=='fx.mask')effect(solo,fx,t,doc);
      g.save();g.globalAlpha=clamp(k.o/100,0,1);g.globalCompositeOperation=blends[l.blend]||'source-over';g.drawImage(solo.canvas,0,0);g.restore();
    }
    g.restore();return {boxes,missing:[...missing],visible};
  }
  function cueDoc(c){
    let doc=cache.get(c);
    if(doc===undefined){
      try{doc=decode(`<compose>:${c.params.name}|${c.params.frames}|${c.params.data}`);}catch{doc=null;}
      cache.set(c,doc);
    }
    return doc;
  }
  const cueTime=(doc,c,lt)=>clamp(lt*(doc.n-1)/Math.max(1,c.frames-1),0,doc.n-1);
  function playCue(ctx,{c,lt},playing,plan){
    const doc=cueDoc(c);if(!doc)return [];
    player ||=size();const frame=render(player,doc,cueTime(doc,c,lt),playing,c.line,plan);
    ctx.drawImage(player.canvas,0,0);return frame.visible;
  }
  MW.SceneEngine={framePlan,cueDoc,cueTime,project,types,curves,blends,pose,setKey,retime,encode,decode,render,playCue,numKey,frame};
})(window.MW);
