/* 演出模板 v1。帧坐标是整数；图层区间左闭右开。预览与主舞台共用同一插值与合成路径。 */
(function(MW){
  'use strict';
  const W=1920,H=1080, A=MW.Stage.compositeTools, {clamp}=MW;
  const PropTracks=MW.Features?.Scene?.PropTracks;
  // AE 风格调整图层（fx='adjust.layer'）的统一调色/特效参数，检查器和时间轴共用。
  const adjustFields=[
    {key:'hue',name:'色相 °',min:-180,max:180,step:1,def:0},
    {key:'saturation',name:'饱和度 %',min:0,max:400,step:1,def:100},
    {key:'exposure',name:'曝光 EV',min:-4,max:4,step:.1,def:0},
    {key:'contrast',name:'对比度 %',min:0,max:300,step:1,def:100},
    {key:'blur',name:'模糊 px',min:0,max:80,step:.5,def:0},
    {key:'glow',name:'发光 px',min:0,max:100,step:1,def:0},
  ];
  const {types,curves,blends}=MW.Rules;
  const rule=(op,args)=>MW.Rules.call(op,args);
  const finite=(value,d,lo,hi)=>rule('finite',{value,d,lo,hi});
  const frame=(value,n)=>rule('frame',{value,n});
  // schemaVersion 2：对象/效果（效果本身就是图层）与关键帧都有稳定编号；旧 v1 解码时补齐。
  let idSeq=0;
  const newId=prefix=>{
    try{if(globalThis.crypto?.randomUUID)return prefix+'-'+globalThis.crypto.randomUUID();}catch{}
    return prefix+'-'+Date.now().toString(36)+'-'+(++idSeq).toString(36);
  };
  function seal(doc){
    if(!doc||typeof doc!=='object')return doc;
    if(!doc.docId)doc.docId=newId('doc');
    doc.schemaVersion=2;doc.version=2;
    for(const l of doc.layers||[]){
      if(!l.uid)l.uid=newId('layer');
      if(Array.isArray(l.keys))for(const k of l.keys)if(!k.kid)k.kid=newId('key');
    }
    return doc;
  }
  const numKey=(t,x=960,y=540,s=100,r=0,o=100,e='平滑')=>({t,x,y,s,r,o,e,kid:newId('key')});
  const sampledPoses=new WeakMap();
  // 保留可编辑的原关键帧对象。只裁传输窗口，不插值、不取整时间、不缓存编辑中的值。
  function keyWindow(keys,t,flip=false){
    if(!Array.isArray(keys)||keys.length<=2||!Number.isFinite(t))return keys;
    // 编辑器也可传还没规范化的外部轨道；非法/乱序时由旧规则解释。
    let last=-Infinity;
    for(const k of keys){if(!Number.isFinite(k?.t)||k.t<last)return keys;last=k.t;}
    let lo=0,hi=keys.length;
    while(lo<hi){const m=(lo+hi)>>>1;if(keys[m].t<=t)lo=m+1;else hi=m;}
    if(!flip)return lo===0?[keys[0]]:lo===keys.length?[keys[lo-1]]:[keys[lo-1],keys[lo]];
    // 两轴可分别继承，不能只拿最后一个翻转点。
    let x=false,y=false;
    const pair=[];
    for(let i=lo-1;i>=0&&!(x&&y);i--){
      const k=keys[i];if((!x&&k.x!=null)||(!y&&k.y!=null))pair.unshift(k);
      x=x||k.x!=null;y=y||k.y!=null;
    }
    return pair;
  }
  const pose=(layer,t)=>{
    const cached=sampledPoses.get(layer);
    if(cached?.t===t)return cached.value;
    const base=rule('pose',{layer:{keys:keyWindow(layer.keys,t)},t});
    return PropTracks&&PropTracks.hasAny(layer)?PropTracks.apply(layer,t,base,rule):base;
  };
  const basePose=(layer,t)=>rule('pose',{layer:{keys:keyWindow(layer.keys,t)},t});
  const flipState=(layer,t)=>rule('flipState',{layer:{flip:layer.flip,flipKeys:keyWindow(layer.flipKeys,t,true)},t});
  function sampleLayers(layers,t){
    if(layers.length<2||!MW.Rules.batchSamples)return null;
    if(PropTracks&&layers.some(l=>PropTracks.hasAny(l)))return null;
    const rows=layers.map(l=>({keys:keyWindow(l.keys,t),flip:l.flip,flipKeys:keyWindow(l.flipKeys,t,true)}));
    try{return rule('sampleLayers',{layers:rows,t});}
    catch(e){if(e.message==='规则请求过大')return null;throw e;}
  }
  function setKey(layer,key){
    if(!layer.uid)layer.uid=newId('layer');
    const old=layer.keys.find(k=>k.t===key.t);
    if(!key.kid)key.kid=old?.kid||newId('key');
    const next=rule('setKey',{layer:{keys:layer.keys},key});
    // Editors retain a reference to the inserted key and then attach parameter values.
    const previous=new Map(layer.keys.map(k=>[k.t,k]));previous.set(key.t,key);
    layer.keys=next.keys.map(k=>Object.assign(previous.get(k.t)||{},k));
    for(const k of layer.keys)if(!k.kid)k.kid=newId('key');
  }
  const setFlipKey=(layer,t,x,y)=>Object.assign(layer,rule('setFlipKey',{layer:{flipKeys:layer.flipKeys},t,x:x??null,y:y??null}));
  const trimFlipKeys=(layer,a,b)=>Object.assign(layer,rule('trimFlipKeys',{layer:{flip:layer.flip,flipKeys:layer.flipKeys},a,b}));
  function retimeRegion(doc,n,a,b,mode){
    const old=doc.n,value=rule('retimeRegion',{doc,n,a,b,mode});MW.Rules.apply(doc,value);
    return t=>rule('retimeTime',{t,old,n,a,b,mode});
  }
  function retime(doc,n){return MW.Rules.apply(doc,rule('retime',{doc,n:clamp(Math.round(n),1,144000)}));}
  // 阵容和未采用的表情仅属于模板，不随剧本实例传出。
  function project(doc){return {...doc,lineups:undefined,layers:doc.layers.filter(l=>MW.Containers.enabled(l,doc)).map(l=>({...l,variants:undefined}))};}
  const encode=doc=>rule('encode',{doc:seal(doc)});
  const validateGroups=layers=>rule('validateGroups',{layers});
  function duplicate(doc,layer,park=false){
    const ids=new Set([layer.id]);
    for(let depth=0;depth<7;depth++)for(const l of doc.layers)if(ids.has(l.parent)||ids.has(l.target))ids.add(l.id);
    if(doc.layers.length+ids.size>256)throw Error('复制后超过 256 层，请先拆分模板');
    let next=Math.max(0,...doc.layers.map(l=>l.id),...(doc.lineups||[]).flatMap(x=>x.ids));
    const map=new Map([...ids].map(id=>[id,++next]));
    const copies=structuredClone(doc.layers.filter(l=>ids.has(l.id)));
    for(const c of copies){
      c.id=map.get(c.id);c.target=map.get(c.target)??c.target;c.parent=map.get(c.parent)??c.parent;
      c.uid=newId('layer');
      for(const k of c.keys||[])k.kid=newId('key');
    }
    const copy=copies.find(l=>l.id===map.get(layer.id));copy.name+=' 副本';copy.lock=false;copy.off=park;
    doc.layers.splice(doc.layers.indexOf(layer)+1,0,...copies);return copy;
  }
  const decode=line=>seal(rule('decode',{line}));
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
    const anc=l.extra?.anchor;
    const ax=anc&&Number.isFinite(+anc.x)?+anc.x:0, ay=anc&&Number.isFinite(+anc.y)?+anc.y:0;
    const scale=k.s/100*(action?.scale||1),rot=k.r*Math.PI/180+(action?.rot||0);
    g.save();g.translate(cx,cy);g.rotate(rot);g.scale(l.flip?-scale:scale,l.flipY?-scale:scale);
    if(ax||ay)g.translate(-ax,-ay);
    let w=W,h=H;const shift=['角色','常驻立绘'].includes(l.type)?l.dy||0:0;
    if(l.type==='场景'){
      g.translate(-960,-540);
      if(/^#[0-9a-f]{6}$/i.test(String(src||''))){g.fillStyle=src;g.fillRect(0,0,W,H);}
      else if(safeSource(src)){A.paintBg(g,src,t,A.look(),null);if(/\.(png|jpe?g|webp)$/i.test(src)&&A.getImage(src).error)missing.add(l.name);}
      else missing.add(l.name);
    }else if(l.type==='文字'&&l.fx.startsWith('cine.')){
      const dims=MW.Cine.typography(g,l,progress(l,t));w=dims?.w||90;h=dims?.h||72;
    }else if(l.type==='文字'){
      const fx={...l.p,x:960,y:540,styled:true,size:finite(l.p.size,72,8,500)};
      g.translate(-960,-540);A.drawTitleFx(g,{title:l.src,titleFx:fx},{start:l.a,end:l.b},t,A.look());
      h=fx.size*1.4;w=Math.max(90,fx.size*l.src.length);
    }else{
      let img, videoRec=null;
      if(l.type==='视频'){
        if(src&&safeSource(src)){
          const rec=A.getVideo(src,'合成'+scope+'-'+l.id);
          videoRec=rec;
          const elapsed=(t-l.a)*(MW.S.tl?.fps||30)/fps;
          A.syncVideo(rec,{params:l.p},elapsed,playing); A.trackVideo?.(rec);
          if(rec.el.readyState>=2 && !rec.el.seeking){A.keepFrame(rec,rec.el);img=rec.el;}else img=rec.frame;if(rec.error)missing.add(l.name);
        }else missing.add(l.name);
      }else if(src&&safeSource(src)){
        const key=src.replace(/^char:/,''),rec=A.getImage(key);if(rec.ready)img=A.spineFrame?.(key,t,l.id,fps)||rec.img;else if(rec.error)missing.add(l.name);
      }else missing.add(l.name);
      const drawImg=(l.type==='视频'&&videoRec&&img&&l.p&&l.p.key&&l.p.key!=='none'&&A.keyedVideo)?A.keyedVideo(videoRec,img,l.p):img;
      const iw=img?.videoWidth||img?.naturalWidth||img?.width,ih=img?.videoHeight||img?.naturalHeight||img?.height;
      if(iw&&ih){
        const fit=l.type==='视频'?Math.min(W/iw,H/ih):Math.min(1600/iw,1000/ih);
        w=iw*fit;h=ih*fit;
        if(action?.flash)g.filter=`brightness(${1+action.flash*4})`;
        boundary(src,w,h);g.drawImage(drawImg,-w/2,-h/2+shift,w,h);
        if(action?.emo)A.drawEmo(g,action.emo,0,-h*.38+shift,A.look());
      }else if(l.type!=='视频'||missing.has(l.name)){[w,h]=boundary(src);}
    }
    const sx=l.flip?-scale:scale, sy=l.flipY?-scale:scale;
    const lx=-ax*sx, ly=(shift-ay)*sy;
    const bx=cx+lx*Math.cos(rot)-ly*Math.sin(rot), by=cy+lx*Math.sin(rot)+ly*Math.cos(rot);
    g.restore();return {id:l.id,x:bx,y:by,w:w*scale,h:h*scale,rot,anchor:(ax||ay)?{x:ax,y:ay}:null};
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
    if(l.fx==='transform.flipX'||l.fx==='transform.flipY'){
      // 翻转预设：作为独立效果图层镜像绘制顺序位于本层下方的全部合成结果。
      z.clearRect(0,0,W,H);z.save();z.translate(W/2,H/2);
      z.scale(l.fx==='transform.flipX'?-1:1,l.fx==='transform.flipY'?1:-1);
      z.drawImage(g.canvas,-W/2,-H/2);z.restore();
    }else if(l.fx==='adjust.layer'){
      // AE 风格调整图层：作用于绘制顺序上位于它下方的全部合成结果，参数可独立打点。
      const hue=finite(P.hue,0,-180,180), sat=finite(P.saturation,100,0,400), expv=finite(P.exposure,0,-4,4);
      const contrast=finite(P.contrast,100,0,300), blur=finite(P.blur,0,0,80), glow=finite(P.glow,0,0,100);
      const parts=[];
      if(Math.abs(hue)>.001)parts.push(`hue-rotate(${hue}deg)`);
      if(Math.abs(sat-100)>.001)parts.push(`saturate(${sat}%)`);
      if(Math.abs(expv)>.001)parts.push(`brightness(${2**expv})`);
      if(Math.abs(contrast-100)>.001)parts.push(`contrast(${contrast}%)`);
      if(blur>.001)parts.push(`blur(${blur}px)`);
      if(glow>.001)parts.push(`drop-shadow(0 0 ${glow}px rgba(255,240,190,.85))`);
      z.clearRect(0,0,W,H);
      if(parts.length){z.filter=parts.join(' ');z.drawImage(g.canvas,0,0);z.filter='none';}
      else z.drawImage(g.canvas,0,0);
    }else if(q.c.kind==='color'){
      const adjustment=MW.Cine.adjustments.get(l.fx);
      if(!adjustment){z.restore();return;}
      z.clearRect(0,0,W,H);
      z.filter=adjustment.filter(P.value);
      z.drawImage(g.canvas,0,0);
    }else if(q.c.kind==='cine'){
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
    else if(q.c.kind==='color'||l.fx==='adjust.layer'||String(l.fx||'').startsWith('transform.')){
      // 交叉淡化原图和处理结果，保留半透明立绘边缘的覆盖率。
      g.globalCompositeOperation='destination-out';g.fillStyle='#000';g.fillRect(0,0,W,H);
      g.globalCompositeOperation='lighter';
    }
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
    const local=new DOMMatrix().translateSelf(cx,cy).rotateSelf(rot*180/Math.PI).scaleSelf(l.flip?-scale:scale,l.flipY?-scale:scale);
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
    let active=doc.layers.filter(l=>live(l,t)&&MW.Containers.enabled(l,doc));
    const soloIds=active.filter(l=>l.extra&&l.extra.solo).map(l=>l.id);
    if(soloIds.length){
      const keep=new Set(soloIds);
      for(let depth=0;depth<8;depth++){let grew=false;for(const l of active)if(l.parent&&keep.has(l.parent)&&!keep.has(l.id)){keep.add(l.id);grew=true;}if(!grew)break;}
      active=active.filter(l=>keep.has(l.id)||(l.target&&keep.has(l.target)));
    }
    const samples=sampleLayers(active,t);
    const shown=active.map((l,i)=>{
      const [sampled,f]=samples?samples[i]:[pose(l,t),flipState(l,t)],v=sampled.v;
      const p={...l.p};for(const [key,value] of Object.entries(v||{}))p[key]=String(value);
      const shown={...l,p,flip:f.x,flipY:f.y};sampledPoses.set(shown,{t,value:sampled});return shown;
    });
    const ids=new Set(shown.map(l=>l.id));
    // 候场、隐藏或裁掉的组合不会让子层单独漏到舞台上。
    for(let depth=0;depth<7;depth++){
      let removed=false;
      for(let i=shown.length-1;i>=0;i--){const l=shown[i];if((l.parent&&!ids.has(l.parent))||(l.target&&!ids.has(l.target))){shown.splice(i,1);ids.delete(l.id);removed=true;}}
      if(!removed)break;
    }
    const acts=shown.filter(l=>l.target&&l.fx.startsWith('act.')&&pose(l,t).o>0).map(l=>{
      const q=cue(l,t),a=pose(l,t).o/100;q.c.params.strength=finite(l.p.strength,1,-1000,1000)*a;q.c.params.opacity=a;return q;
    });
    const backdrop=shown.findLastIndex(l=>{
      if(l.parent||l.type!=='场景'||!safeSource(asset(l.src))||l.blend!=='正常'||shown.some(f=>f.target===l.id&&f.type==='效果'))return false;
      const k=pose(l,t);return k.o===100&&coversFrame(k.x,k.y,k.s/100,k.r*Math.PI/180);
    });
    const byId=new Map(shown.map(l=>[l.id,l])),effects=new Map(),parents=new Map();
    for(const l of shown){
      if(l.type==='效果'&&l.target&&!l.fx.startsWith('act.')&&!['camera.focus','fx.mask'].includes(l.fx)){
        if(!effects.has(l.target))effects.set(l.target,[]);effects.get(l.target).push(l);
      }
      if(l.type==='组合'){
        const k=pose(l,t);parents.set(l.id,new DOMMatrix().translateSelf(k.x,k.y).rotateSelf(k.r).scaleSelf((l.flip?-1:1)*k.s/100,(l.flipY?-1:1)*k.s/100).translateSelf(-960,-540));
      }
    }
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
      let outer=byId.get(s.id).parent;
      while(outer&&parents.has(outer)){
        matrix.preMultiplySelf(parents.get(outer));
        for(const c of cameras)if(c.l.target===outer&&c.l.fx!=='camera.focus')apply(c);
        outer=byId.get(outer).parent;
      }
      for(const c of cameras)if(c.i>index&&(!c.l.target||c.l.fx==='camera.focus'))apply(c);
      s.viewMatrix=matrix;s.screen=matrix.multiply(s.local);
      s.screenBox=MW.FrameLayout.project(s.box,s.screen);
      s.head=MW.FrameLayout.project({...s.box,h:s.box.h*.32},s.screen);
    }
    if(doc.avoid!==false&&cameras.some(c=>c.l.target))MW.FrameLayout.separateScreen(visible);
    const covers=backdrop>=0&&!shown.some(l=>l.fx==='fx.mask')&&cameras.every(({i,l,tr:[z,x,y,r]})=>
      i<backdrop||(l.target&&l.fx!=='camera.focus')||coversFrame(960+x,540+y,z,r));
    return {shown,acts,cast,visible,covers,effects,parents};
  }
  function paintActor(g,l,s,missing,t,fps){
    const {local:m,img,w,h,dy,act,rot}=s;
    if(img){
      boundary(asset(l.src),w,h);g.save();g.setTransform(m);
      if(act?.flash)g.filter=`brightness(${1+act.flash*4})`;
      g.drawImage(A.spineFrame?.(asset(l.src).replace(/^char:/,''),t,l.id,fps)||img,-w/2,-h/2+dy,w,h);
      if(act?.emo)A.drawEmo(g,act.emo,0,-h*.38+dy,A.look());
      g.restore();
    }else if(!l.src||!safeSource(asset(l.src))||A.getImage(asset(l.src).replace(/^char:/,''))?.error)missing.add(l.name);
    const scale=Math.hypot(m.a,m.b);
    return {id:l.id,x:m.c*dy+m.e,y:m.d*dy+m.f,w:w*scale,h:h*scale,rot,visible:s.moving};
  }
  const groupBuffers=[];
  function render(g,doc,t,playing=false,scope='预览',plan=framePlan(doc,t),parent=0,depth=0){
    const {shown,acts,cast,visible}=plan,boxes=[],missing=new Set();
    g.save();g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,W,H);
    for(const l of shown){
      if((l.parent||0)!==parent)continue;
      if(l.type==='效果'){
        if(!l.fx.startsWith('act.')&&(!l.target||l.fx==='camera.focus'||l.fx==='fx.mask')){
          effect(g,l,t,doc);
          if(l.fx==='adjust.layer'){
            for(const childFx of (plan.effects.get(l.id)||[]))effect(g,childFx,t,doc);
          }
        }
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
      const k=pose(l,t),stack=plan.effects.get(l.id);
      // 单次绘制的普通层可以直接落在目标画布上，复合描边或局部滤镜仍需独立画布。
      const simpleText=l.type==='文字'&&!l.fx.startsWith('cine.')&&!['stroke','box','shadow'].includes(l.p.style);
      const simpleActor=cast.has(l.id)&&!cast.get(l.id).act?.emo;
      if(!stack&&(simpleText||simpleActor)&&l.blend==='正常'){
        g.save();g.globalAlpha=clamp(k.o/100,0,1);
        boxes.push(simpleActor?paintActor(g,l,cast.get(l.id),missing,t,doc.fps):content(g,l,t,k,acts,playing,doc.fps,scope,missing));g.restore();continue;
      }
      solo ||=size();solo.clearRect(0,0,W,H);
      if(l.type==='组合'){
        if(depth>=6)throw Error('组合嵌套层数超过限制');
        const buffer=groupBuffers[depth]??=size();
        const sub=render(buffer,doc,t,playing,scope,plan,l.id,depth+1);
        for(const name of sub.missing)missing.add(name);
        const m=plan.parents.get(l.id);
        for(const b of sub.boxes){
          const pos=m.transformPoint({x:b.x,y:b.y}),r=b.rot;
          const angle=Math.atan2(m.b*Math.cos(r)+m.d*Math.sin(r),m.a*Math.cos(r)+m.c*Math.sin(r));
          boxes.push({...b,x:pos.x,y:pos.y,rot:angle,w:b.w*k.s/100,h:b.h*k.s/100,parentMatrix:b.parentMatrix?m.multiply(b.parentMatrix):m});
        }
        solo.clearRect(0,0,W,H);solo.save();solo.translate(k.x,k.y);solo.rotate(k.r*Math.PI/180);
        solo.scale((l.flip?-1:1)*k.s/100,(l.flipY?-1:1)*k.s/100);solo.drawImage(buffer.canvas,-W/2,-H/2);solo.restore();
        if(l.extra?.nullObject){
          // 空对象（Null Object）：只作为父级变换控制点，选择框用小方点表示，不直接绘制画面内容。
          boxes.push({id:l.id,x:k.x,y:k.y,w:Math.max(48,120*k.s/100),h:Math.max(48,120*k.s/100),rot:k.r*Math.PI/180});
        }else boxes.push({id:l.id,x:k.x,y:k.y,w:W*k.s/100,h:H*k.s/100,rot:k.r*Math.PI/180});
      }else boxes.push(cast.has(l.id)?paintActor(solo,l,cast.get(l.id),missing,t,doc.fps):content(solo,l,t,k,acts,playing,doc.fps,scope,missing));
      for(const fx of stack||[])effect(solo,fx,t,doc);
      g.save();g.globalAlpha=clamp(k.o/100,0,1);g.globalCompositeOperation=blends[l.blend]||'source-over';g.drawImage(solo.canvas,0,0);g.restore();
    }
    g.restore();return {boxes,missing:[...missing],visible};
  }
  function cueDoc(c){
    let doc=cache.get(c);
    if(doc===undefined){
      try{
        const name=/[,"]/.test(c.params.name)?JSON.stringify(c.params.name):c.params.name;
        doc=decode(`<compose>:name=${name},time=(0,${c.params.frames}),data=${c.params.data}`);
      }catch{doc=null;}
      cache.set(c,doc);
    }
    return doc;
  }
  const timeMaps=new WeakMap();
  function cueTime(doc,c,lt){
    if(!c.params?.timeMap)return clamp(lt*(doc.n-1)/Math.max(1,c.frames-1),0,doc.n-1);
    if(!timeMaps.has(c))timeMaps.set(c,JSON.parse(c.params.timeMap));
    const points=timeMaps.get(c),i=points.findIndex(([t])=>t>lt);
    if(i<1)return i===0?0:doc.n-1;
    const [a,x]=points[i-1],[b,y]=points[i];
    return clamp((x+(y-x)*(lt-a)/(b-a))*doc.n/points.at(-1)[1],0,doc.n-1);
  }
  function playCue(ctx,{c,lt},playing,plan){
    const doc=cueDoc(c);if(!doc)return [];
    player ||=size();const frame=render(player,doc,cueTime(doc,c,lt),playing,c.line,plan);
    ctx.drawImage(player.canvas,0,0);return frame.visible;
  }
  function describe(line){
    try{
      const d=decode(line),parts=[];
      for(const l of d.layers){
        if(l.flip||l.flipKeys.length)parts.push(`${l.name} 翻转 ${l.flipKeys.length} 点`);
        if(l.type!=='效果')continue;
        const def=MW.Cine?.adjustments.get(l.fx),values=l.keys.filter(k=>k.v?.value!=null).map(k=>`${k.t}帧 ${k.v.value}`);
        parts.push((l.hidden?'已停用 ':'')+(def?`${def.name} ${values.length?values.join(' → '):l.p.value}${def.unit}`:l.name));
      }
      return parts.join(' · ');
    }catch{return '模板格式异常，请保留原稿';}
  }
  MW.SceneEngine={retimeRegion,describe,validateGroups,duplicate,flipState,setFlipKey,trimFlipKeys,framePlan,cueDoc,cueTime,project,types,curves,blends,pose,basePose,setKey,retime,encode,decode,render,playCue,numKey,frame,newId,seal,adjustFields};
})(window.MW);
