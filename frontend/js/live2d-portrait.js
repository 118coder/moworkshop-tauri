/* Live2D Cubism (.moc3 / .model3.json) player powered by MIT-licensed PurismCore (Core-v5).
 * Lazy-loads js/vendor/purismcore.js (embedded WASM, 100% offline, no Live2D SDK required).
 * Packs model3/moc3/textures/motions/expressions/physics/pose/cdi3 into a single PNG `mwL2` chunk,
 * matching Spine's single-file portability across Media Inspector, Stage, Composer, and movie.html.
 */
((MW)=>{
  'use strict';
  const enc=new TextEncoder(),dec=new TextDecoder(),limit=64*1024*1024;
  const keyOf=s=>String(s||'').replace(/\\/g,'/').split('/').pop().toLowerCase();
  const is=path=>!!path&&/mwl2d_[a-f0-9]{12}_\d+_.*\.png$/i.test(path);
  const marker=path=>keyOf(path).match(/mwl2d_([a-f0-9]{12})_(\d+)_/);
  const fail=msg=>{throw Error(msg);};
  const four=n=>{const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n);return b;};
  const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i;});
  function crc(bytes){let n=-1;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return four(~n);}

  const normalPath=value=>{
    const parts=[];for(const p of String(value||'').replace(/\\/g,'/').split('/')){
      if(!p||p==='.')continue;if(p==='..')parts.pop();else parts.push(p);
    }return parts.join('/');
  };
  const pathOf=f=>normalPath(f.webkitRelativePath||f.name);
  const directory=path=>path.slice(0,path.lastIndexOf('/')+1);
  const imageFile=f=>/\.(png|jpe?g|webp)$/i.test(f.name);
  const imgStem=s=>keyOf(s).replace(/\.(png|jpe?g|webp)$/i,'');
  const model3File=f=>/\.model3\.json$/i.test(f.name);
  const moc3File=f=>/\.moc3$/i.test(f.name);
  const motion3File=f=>/\.motion3\.json$/i.test(f.name);
  const exp3File=f=>/\.exp3\.json$/i.test(f.name);

  /* ---------- Lazy load MIT PurismCore v5 ---------- */
  let corePromise=null;
  function ensureCore(){
    if(window.PurismCore?.Moc&&window.PurismCore?.Model)return Promise.resolve(window.PurismCore);
    if(!corePromise)corePromise=new Promise((yes,no)=>{
      const s=document.createElement('script');s.src='js/vendor/purismcore.js';
      s.onload=()=>{
        s.remove();
        if(window.PurismCore?.Moc&&window.PurismCore?.Model)yes(window.PurismCore);
        else{corePromise=null;no(Error('Live2D PurismCore 运行库未正确初始化'));}
      };
      s.onerror=()=>{s.remove();corePromise=null;no(Error('缺少 js/vendor/purismcore.js，请使用完整软件包'));};
      document.head.append(s);
    });
    return corePromise;
  }

  /* ---------- Single-file PNG mwL2 chunk ---------- */
  async function pack(model,options){
    const cover=paint(model,options,0);
    const png=await new Promise(r=>cover.toBlob(r,'image/png'));
    if(!png)fail('无法生成透明封面');
    const meta=enc.encode(JSON.stringify({version:1,options,view:model.view,parts:model.parts.map(p=>[p.name,p.size])}));
    if(meta.length>65536)fail('Live2D 文件名或动作名过长，请缩短后重试');
    const chunk=new Uint8Array(await new Blob(['mwL2',four(meta.length),meta,...model.parts]).arrayBuffer());
    return new Blob([png.slice(0,-12),four(chunk.length-4),chunk,crc(chunk),png.slice(-12)],{type:'image/png'});
  }
  async function unpack(blob){
    if(blob.size>limit+16*1024*1024)fail('Live2D 立绘文件过大');
    const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer);
    for(let i=8;i+12<=bytes.length;){
      const n=view.getUint32(i),end=i+n+8;
      if(end+4>bytes.length)break;
      if(view.getUint32(i+4)===0x6d774c32){ // 'mwL2'
        if(!crc(bytes.subarray(i+4,end)).every((v,k)=>v===bytes[end+k]))fail('Live2D 数据校验失败');
        let at=i+12;const len=view.getUint32(i+8);
        if(len>65536||at+len>end)break;
        const info=JSON.parse(dec.decode(bytes.subarray(at,at+len)));at+=len;
        if(info.version!==1||!Array.isArray(info.parts)||info.parts.length>256)break;
        const files=info.parts.map(([name,size])=>{
          if(typeof name!=='string'||!Number.isSafeInteger(size)||size<=0||at+size>end)fail('Live2D 内嵌素材不完整');
          const part=blob.slice(at,at+size);at+=size;return new File([part],name);
        });
        if(at!==end||!info.options)break;
        return {files,options:info.options,view:info.view};
      }
      i=end+4;
    }
    fail('找不到 Live2D 模型数据，请重新导入');
  }

  /* ---------- Motion3 / Exp3 / Physics3 / Pose3 / Cdi3 ---------- */
  function evalBezier(t0,v0,cx1,cy1,cx2,cy2,t1,v1,t){
    const dt=t1-t0;
    if(dt<=1e-6)return v1;
    const u=Math.max(0,Math.min(1,(t-t0)/dt));
    // Parametric cubic bezier solving for s where bx(s) ≈ t
    const bx=s=>{const inv=1-s;return inv*inv*inv*t0+3*inv*inv*s*cx1+3*inv*s*s*cx2+s*s*s*t1;};
    const by=s=>{const inv=1-s;return inv*inv*inv*v0+3*inv*inv*s*cy1+3*inv*s*s*cy2+s*s*s*v1;};
    let lo=0,hi=1,s=u;
    for(let i=0;i<14;i++){s=(lo+hi)*0.5;if(bx(s)<t)lo=s;else hi=s;}
    return by(s);
  }
  function evalCurve(curve,time){
    const seg=curve?.Segments;
    if(!Array.isArray(seg)||seg.length<2)return null;
    if(time<=seg[0])return seg[1];
    let t0=seg[0],v0=seg[1],i=2;
    while(i<seg.length){
      const type=seg[i++];
      if(type===0){ // Linear
        const t1=seg[i++],v1=seg[i++];
        if(time<=t1){const u=(time-t0)/Math.max(1e-6,t1-t0);return v0+(v1-v0)*u;}
        t0=t1;v0=v1;
      }else if(type===1){ // Bezier
        const cx1=seg[i++],cy1=seg[i++],cx2=seg[i++],cy2=seg[i++],t1=seg[i++],v1=seg[i++];
        if(time<=t1)return evalBezier(t0,v0,cx1,cy1,cx2,cy2,t1,v1,time);
        t0=t1;v0=v1;
      }else if(type===2){ // Stepped
        const t1=seg[i++],v1=seg[i++];
        if(time<t1)return v0;
        if(time===t1)return v1;
        t0=t1;v0=v1;
      }else if(type===3){ // InverseStepped
        const t1=seg[i++],v1=seg[i++];
        if(time<=t1)return v1;
        t0=t1;v0=v1;
      }else break;
    }
    return v0;
  }
  function applyMotion(model,motion,time,loop){
    if(!motion)return;
    const dur=Math.max(0.001,Number(motion.Meta?.Duration)||0.001);
    const t=loop?((time%dur)+dur)%dur:Math.min(Math.max(0,time),dur);
    const {parameters:P,parts:PT}=model.rig;
    for(const c of motion.Curves||[]){
      const v=evalCurve(c,t);if(v==null)continue;
      if(c.Target==='Parameter'){
        const idx=model.paramMap.get(c.Id);
        if(idx!=null)P.values[idx]=Math.max(P.minimumValues[idx],Math.min(P.maximumValues[idx],v));
      }else if(c.Target==='PartOpacity'){
        const idx=model.partMap.get(c.Id);
        if(idx!=null)PT.opacities[idx]=Math.max(0,Math.min(1,v));
      }
    }
  }
  function applyExpression(model,exp){
    if(!exp)return;
    const P=model.rig.parameters;
    for(const row of exp.Parameters||[]){
      const idx=model.paramMap.get(row.Id);if(idx==null)continue;
      const val=Number(row.Value)||0,blend=row.Blend||'Add';
      let next=P.values[idx];
      if(blend==='Overwrite')next=val;
      else if(blend==='Multiply')next*=val;
      else next+=val;
      P.values[idx]=Math.max(P.minimumValues[idx],Math.min(P.maximumValues[idx],next));
    }
  }
  function applyPose(model){
    const groups=model.pose?.Groups;if(!Array.isArray(groups))return;
    const PT=model.rig.parts;
    for(const group of groups){
      let winner=-1,bestOp=-1;
      for(const item of group||[]){
        const idx=model.partMap.get(item.Id);if(idx==null)continue;
        if(PT.opacities[idx]>0.5&&PT.opacities[idx]>bestOp){winner=idx;bestOp=PT.opacities[idx];}
      }
      if(winner<0&&group?.[0]){const idx=model.partMap.get(group[0].Id);if(idx!=null)winner=idx;}
      for(const item of group||[]){
        const idx=model.partMap.get(item.Id);if(idx==null)continue;
        const on=idx===winner?1:0;
        PT.opacities[idx]=on;
        for(const lk of item.Link||[]){const li=model.partMap.get(lk);if(li!=null)PT.opacities[li]=on;}
      }
    }
  }
  function applyBlink(model,seconds,hasMotion){
    if(hasMotion||!model.blinkIds?.length)return;
    // Deterministic subtle blink every ~4.2s when idle
    const cyc=((seconds%4.2)+4.2)%4.2;
    let open=1;
    if(cyc>3.92){
      const p=(cyc-3.92)/0.28;
      open=p<0.45?1-p/0.45:(p-0.45)/0.55;
      open=Math.max(0,Math.min(1,open));
    }
    const P=model.rig.parameters;
    for(const idx of model.blinkIds)P.values[idx]=P.minimumValues[idx]+(P.maximumValues[idx]-P.minimumValues[idx])*open;
  }

  /* ---------- Lightweight deterministic Physics3 ---------- */
  function createPhysicsState(phys){
    const settings=phys?.PhysicsSettings;
    if(!Array.isArray(settings)||!settings.length)return null;
    return settings.map(s=>({
      s,
      pts:(s.Vertices||[]).map(v=>({x:v.Position?.X||0,y:v.Position?.Y||0,vx:0,vy:0,rad:v.Radius||1,mob:v.Mobility||0.8,acc:v.Acceleration||1,del:v.Delay||1}))
    }));
  }
  function clonePhys(st){return st?st.map(g=>({s:g.s,pts:g.pts.map(p=>({...p}))})):null;}
  function stepPhysics(model,st,dt){
    if(!st)return;
    const P=model.rig.parameters;
    for(const g of st){
      const {s,pts}=g;if(pts.length<2)continue;
      let totalAngle=0,totalX=0,totalY=0,wSum=0;
      const norm=s.Normalization||{};
      const posMin=norm.Position?.Minimum??-10,posDef=norm.Position?.Default??0,posMax=norm.Position?.Maximum??10;
      for(const inp of s.Input||[]){
        const idx=model.paramMap.get(inp.Source?.Id);if(idx==null)continue;
        const val=P.values[idx],min=P.minimumValues[idx],def=P.defaultValues[idx],max=P.maximumValues[idx];
        const w=(inp.Weight??100)/100,sign=inp.Reflect?-1:1;
        const nVal=val>=def?(val-def)/Math.max(1e-5,max-def):(val-def)/Math.max(1e-5,def-min);
        const scaled=(inp.Type==='Angle'?nVal*45:nVal*(posMax-posMin)*0.5)*w*sign;
        if(inp.Type==='Angle')totalAngle+=scaled;
        else if(inp.Type==='X')totalX+=scaled;
        else if(inp.Type==='Y')totalY+=scaled;
        wSum+=Math.abs(w);
      }
      pts[0].x=totalX;pts[0].y=totalY;
      const gravity=s.EffectiveGravity||{X:0,Y:-1},gx=gravity.X||0,gy=gravity.Y??-1;
      for(let i=1;i<pts.length;i++){
        const prev=pts[i-1],cur=pts[i];
        const ang=(totalAngle*Math.PI)/180;
        const tx=prev.x+Math.sin(ang)*cur.rad+gx*0.02*cur.rad;
        const ty=prev.y+Math.cos(ang)*cur.rad*(gy>=0?1:-1)+gy*0.02*cur.rad;
        const spring=Math.min(1,dt*14*cur.mob),damp=Math.pow(0.18,dt*Math.max(0.2,cur.del));
        cur.vx=(cur.vx+(tx-cur.x)*spring)*damp;
        cur.vy=(cur.vy+(ty-cur.y)*spring)*damp;
        cur.x+=cur.vx;cur.y+=cur.vy;
        const dx=cur.x-prev.x,dy=cur.y-prev.y,dist=Math.hypot(dx,dy)||1e-5;
        cur.x=prev.x+(dx/dist)*cur.rad;cur.y=prev.y+(dy/dist)*cur.rad;
      }
      for(const out of s.Output||[]){
        const vi=Math.max(1,Math.min(pts.length-1,out.VertexIndex||1));
        const p0=pts[vi-1],p1=pts[vi],dx=p1.x-p0.x,dy=p1.y-p0.y;
        const idx=model.paramMap.get(out.Destination?.Id);if(idx==null)continue;
        let raw=out.Type==='Angle'?Math.atan2(dx,-dy)*(out.Scale||1):dx*(out.Scale||1);
        if(out.Reflect)raw=-raw;
        const w=Math.max(0,Math.min(1,(out.Weight??100)/100));
        const next=P.values[idx]*(1-w)+raw*w;
        P.values[idx]=Math.max(P.minimumValues[idx],Math.min(P.maximumValues[idx],next));
      }
    }
  }

  /* ---------- WebGL Renderer with Mask FBO + Blend Modes ---------- */
  let gpu=null;
  const VS=`attribute vec2 aPos;attribute vec2 aUv;uniform mat4 uMvp;varying vec2 vUv;void main(){gl_Position=uMvp*vec4(aPos,0.0,1.0);vUv=aUv;}`;
  const FS_MASK=`precision mediump float;varying vec2 vUv;uniform sampler2D uTex;void main(){float a=texture2D(uTex,vUv).a;gl_FragColor=vec4(a,a,a,a);}`;
  const FS_MAIN=`precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform sampler2D uMask;
    uniform float uOpacity;
    uniform float uHasMask;
    uniform float uInvertMask;
    uniform float uPma;
    uniform vec4 uMul;
    uniform vec4 uScr;
    uniform vec2 uRes;
    void main(){
      vec4 tex=texture2D(uTex,vUv);
      if(uPma>0.5&&tex.a>0.0001)tex.rgb/=tex.a;
      tex.rgb*=uMul.rgb;
      tex.rgb=clamp(tex.rgb+uScr.rgb-(tex.rgb*uScr.rgb),0.0,1.0);
      tex.rgb*=tex.a;
      tex*=uOpacity;
      if(uHasMask>0.5){
        float m=texture2D(uMask,gl_FragCoord.xy/uRes).a;
        tex*=mix(m,1.0-m,uInvertMask);
      }
      gl_FragColor=tex;
    }`;
  function compile(gl,type,src){
    const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))fail(gl.getShaderInfoLog(sh)||'WebGL shader error');
    return sh;
  }
  function link(gl,vs,fs){
    const p=gl.createProgram();gl.attachShader(p,compile(gl,gl.VERTEX_SHADER,vs));gl.attachShader(p,compile(gl,gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))fail(gl.getProgramInfoLog(p)||'WebGL link error');
    return p;
  }
  function renderer(){
    if(gpu)return gpu;
    const canvas=document.createElement('canvas');
    const gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:true,preserveDrawingBuffer:true});
    if(!gl)fail('当前环境无法启动 WebGL，请启用图形加速后重试');
    gl.disable(gl.DITHER);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
    canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
    canvas.addEventListener('webglcontextrestored',()=>{gl.disable(gl.DITHER);MW.Stage?.invalidate();});
    const progMain=link(gl,VS,FS_MAIN),progMask=link(gl,VS,FS_MASK);
    const posBuf=gl.createBuffer(),uvBuf=gl.createBuffer(),idxBuf=gl.createBuffer();
    const maskFbo=gl.createFramebuffer(),maskTex=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,maskTex);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,maskFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,maskTex,0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gpu={
      canvas,gl,progMain,progMask,posBuf,uvBuf,idxBuf,maskFbo,maskTex,maskW:512,maskH:512,
      locM:{
        aPos:gl.getAttribLocation(progMain,'aPos'),aUv:gl.getAttribLocation(progMain,'aUv'),
        uMvp:gl.getUniformLocation(progMain,'uMvp'),uTex:gl.getUniformLocation(progMain,'uTex'),
        uMask:gl.getUniformLocation(progMain,'uMask'),uOpacity:gl.getUniformLocation(progMain,'uOpacity'),
        uHasMask:gl.getUniformLocation(progMain,'uHasMask'),uInvertMask:gl.getUniformLocation(progMain,'uInvertMask'),
        uPma:gl.getUniformLocation(progMain,'uPma'),
        uMul:gl.getUniformLocation(progMain,'uMul'),uScr:gl.getUniformLocation(progMain,'uScr'),
        uRes:gl.getUniformLocation(progMain,'uRes'),
      },
      locK:{
        aPos:gl.getAttribLocation(progMask,'aPos'),aUv:gl.getAttribLocation(progMask,'aUv'),
        uMvp:gl.getUniformLocation(progMask,'uMvp'),uTex:gl.getUniformLocation(progMask,'uTex'),
      }
    };
    return gpu;
  }
  function ensureMaskSize(g,w,h){
    if(g.maskW===w&&g.maskH===h)return;
    const {gl}=g;g.maskW=w;g.maskH=h;
    gl.bindTexture(gl.TEXTURE_2D,g.maskTex);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  }
  function orthoMvp(v){
    const sx=2/Math.max(1e-5,v.spanX),sy=2/Math.max(1e-5,v.spanY);
    return new Float32Array([sx,0,0,0, 0,sy,0,0, 0,0,1,0, -v.cx*sx,-v.cy*sy,0,1]);
  }
  function drawMesh(g,D,i,loc){
    const {gl}=g;
    gl.bindBuffer(gl.ARRAY_BUFFER,g.posBuf);gl.bufferData(gl.ARRAY_BUFFER,D.vertexPositions[i],gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc.aPos);gl.vertexAttribPointer(loc.aPos,2,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ARRAY_BUFFER,g.uvBuf);gl.bufferData(gl.ARRAY_BUFFER,D.vertexUvs[i],gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc.aUv);gl.vertexAttribPointer(loc.aUv,2,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,g.idxBuf);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,D.indices[i],gl.DYNAMIC_DRAW);
    gl.drawElements(gl.TRIANGLES,D.indices[i].length,gl.UNSIGNED_SHORT,0);
  }

  /* ---------- Source selection & inspection ---------- */
  function selectSource(files,test,wanted,kind,allowFuzzy=false,singleFallback=false){
    wanted=normalPath(wanted);
    const all=files.filter(test),exact=all.filter(f=>pathOf(f)===wanted);
    if(exact.length===1)return exact[0];
    const lower=all.filter(f=>pathOf(f).toLowerCase()===wanted.toLowerCase());
    if(lower.length===1)return lower[0];
    const base=all.filter(f=>keyOf(f.name)===keyOf(wanted));
    if(base.length===1)return base[0];
    if(allowFuzzy&&!base.length){
      const ws=imgStem(wanted),same=all.filter(f=>imgStem(f.name)===ws);
      if(same.length===1)return same[0];
      if(singleFallback&&all.length===1)return all[0];
    }
    fail(base.length||exact.length>1?`${kind}重名，请选择完整文件夹以保留子目录`:`缺少${kind} ${wanted}`);
  }
  async function inspect(files){
    const models=[],mocs=[];
    for(const f of files){
      if(model3File(f))models.push({name:pathOf(f),format:'MODEL3'});
      else if(moc3File(f))mocs.push({name:pathOf(f),format:'MOC3'});
    }
    return {candidates:models.length?models:mocs,models,mocs};
  }
  const MOC_LABELS=['Unknown','Cubism 3.0','Cubism 3.3','Cubism 4.0','Cubism 4.2','Cubism 5.0','Cubism 5.3'];

  async function readJsonFile(file){
    const text=(await file.text()).replace(/^\uFEFF/,'');
    return JSON.parse(text);
  }
  function createTexture(gl,image){
    const tex=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    return tex;
  }

  async function read(files,choice={}){
    if(!Array.isArray(files)||!files.length)fail('请选择 .model3.json 或 .moc3 及配套贴图');
    const Core=await ensureCore();
    const g=renderer(),{gl}=g;
    const pmaMode=choice.pma==='pma'||choice.pma==='straight'?choice.pma:'auto';
    const isPma=pmaMode==='pma';
    let model3=null,model3FileObj=null,mocFile=null,baseDir='';
    if(choice.model3){
      model3FileObj=selectSource(files,model3File,choice.model3,'model3');
      model3=await readJsonFile(model3FileObj);baseDir=directory(pathOf(model3FileObj));
    }else{
      const found=await inspect(files);
      if(found.models.length===1){
        model3FileObj=files.find(f=>pathOf(f)===found.models[0].name);
        model3=await readJsonFile(model3FileObj);baseDir=directory(pathOf(model3FileObj));
      }else if(found.models.length>1){
        fail('发现多份 .model3.json，请先选择要导入的模型');
      }else if(found.mocs.length===1){
        mocFile=files.find(f=>pathOf(f)===found.mocs[0].name);baseDir=directory(pathOf(mocFile));
      }else fail('未找到 .model3.json 或 .moc3 文件');
    }
    const modelInfo=model3?MW.Rules.call('rig.live2d.inspectModel3',{model3}):null;
    if(!mocFile){
      mocFile=selectSource(files,moc3File,baseDir+modelInfo.moc,'MOC3');
    }
    const texList=modelInfo?.textures?.length
      ?modelInfo.textures.map(rel=>selectSource(files,imageFile,baseDir+rel,'贴图',true,modelInfo.textures.length===1))
      :files.filter(imageFile);
    if(!texList.length)fail('缺少 Live2D 贴图（PNG/WebP/JPEG）');

    // Collect optional motions / expressions / physics / pose / cdi3
    const motions=[],expressions=[];
    const tryPick=(test,rel)=>{if(!rel)return null;try{return selectSource(files,test,baseDir+rel,'资源');}catch{return null;}};
    const seenM=new Set();
    if(modelInfo?.motions?.length){
      for(const item of modelInfo.motions){
        const f=tryPick(motion3File,item.file);
        if(f&&!seenM.has(pathOf(f))){seenM.add(pathOf(f));motions.push({group:item.group,name:item.name,file:f,data:await readJsonFile(f)});}
      }
    }else{
      for(const f of files.filter(motion3File)){
        if(!seenM.has(pathOf(f))){seenM.add(pathOf(f));motions.push({group:'',name:keyOf(f.name).replace(/\.motion3\.json$/i,''),file:f,data:await readJsonFile(f)});}
      }
    }
    const seenE=new Set();
    if(modelInfo?.expressions?.length){
      for(const item of modelInfo.expressions){
        const f=tryPick(exp3File,item.file);
        if(f&&!seenE.has(pathOf(f))){seenE.add(pathOf(f));expressions.push({name:item.name,file:f,data:await readJsonFile(f)});}
      }
    }else{
      for(const f of files.filter(exp3File)){
        if(!seenE.has(pathOf(f))){seenE.add(pathOf(f));expressions.push({name:keyOf(f.name).replace(/\.exp3\.json$/i,''),file:f,data:await readJsonFile(f)});}
      }
    }
    const physFile=tryPick(f=>/\.physics3\.json$/i.test(f.name),modelInfo?.physics)||files.find(f=>/\.physics3\.json$/i.test(f.name))||null;
    const poseFile=tryPick(f=>/\.pose3\.json$/i.test(f.name),modelInfo?.pose)||files.find(f=>/\.pose3\.json$/i.test(f.name))||null;
    const cdiFile=tryPick(f=>/\.cdi3\.json$/i.test(f.name),modelInfo?.displayInfo)||files.find(f=>/\.cdi3\.json$/i.test(f.name))||null;
    const physics=physFile?await readJsonFile(physFile):null;
    const pose=poseFile?await readJsonFile(poseFile):null;
    const cdi=cdiFile?await readJsonFile(cdiFile):null;

    const rawParts=[mocFile,...(model3FileObj?[model3FileObj]:[]),...texList,...motions.map(m=>m.file),...expressions.map(e=>e.file),...(physFile?[physFile]:[]),...(poseFile?[poseFile]:[]),...(cdiFile?[cdiFile]:[])];
    if(rawParts.reduce((s,f)=>s+f.size,0)>limit)fail('每套 Live2D 立绘最多 64 MB');
    const parts=rawParts.map(f=>new File([f],pathOf(f)));

    const mocBuf=await mocFile.arrayBuffer();
    const mocMeta=MW.Rules.call('rig.live2d.inspectMoc3',{
      headerB64:MW.SpineLegacy.bytesToBase64(new Uint8Array(mocBuf,0,Math.min(64,mocBuf.byteLength))),
      byteLength:mocBuf.byteLength,
    });
    const moc=Core.Moc.fromArrayBuffer(mocBuf);
    if(!moc)fail('MOC3 解析失败，请确认文件完整且为标准 Cubism 3/4/5 格式');
    const version=mocMeta.version||MOC_LABELS[Core.Version.csmGetMocVersion(mocBuf,new Uint8Array(mocBuf))]||'Cubism MOC3';
    const rig=Core.Model.fromMoc(moc);
    if(!rig){moc._release();fail('无法初始化 Live2D 模型实例');}

    const textures=[];let pixels=0;
    const release=()=>{
      for(const t of textures)gl.deleteTexture(t);
      textures.length=0;
      rig.release();moc._release();
    };
    try{
      for(const tf of texList){
        const img=await createImageBitmap(tf,{premultiplyAlpha:'none'});
        pixels+=img.width*img.height;
        if(pixels>32*1024*1024||Math.max(img.width,img.height)>gl.getParameter(gl.MAX_TEXTURE_SIZE)){img.close();fail('Live2D 贴图尺寸超过当前设备上限');}
        textures.push(createTexture(gl,img));
        img.close();
      }
      const paramMap=new Map(),partMap=new Map(),paramNames=new Map();
      for(let i=0;i<rig.parameters.count;i++)paramMap.set(rig.parameters.ids[i],i);
      for(let i=0;i<rig.parts.count;i++)partMap.set(rig.parts.ids[i],i);
      for(const p of cdi?.Parameters||[])if(p.Id&&p.Name)paramNames.set(p.Id,p.Name);

      const blinkIds=[];
      for(const id of modelInfo?.eyeBlinkIds||[]){
        const idx=paramMap.get(id);if(idx!=null)blinkIds.push(idx);
      }
      if(!blinkIds.length){
        for(const id of ['ParamEyeLOpen','ParamEyeROpen']){const idx=paramMap.get(id);if(idx!=null)blinkIds.push(idx);}
      }
      const ci=rig.canvasinfo;
      const ppu=ci.PixelsPerUnit||100;
      const cw=ci.CanvasWidth/ppu,ch=ci.CanvasHeight/ppu;
      const scale=Math.min(1600/Math.max(1,ci.CanvasWidth),1080/Math.max(1,ci.CanvasHeight));
      const w=Math.min(1600,Math.max(1,Math.ceil(ci.CanvasWidth*scale)));
      const h=Math.min(1080,Math.max(1,Math.ceil(ci.CanvasHeight*scale)));
      const view={cx:0,cy:0,spanX:cw*1.06,spanY:ch*1.06,w,h};
      const hash=await crypto.subtle.digest('SHA-256',mocBuf);
      const id=Array.from(new Uint8Array(hash,0,6),n=>n.toString(16).padStart(2,'0')).join('');
      const stem=keyOf((model3FileObj||mocFile).name).replace(/\.(model3\.json|moc3)$/i,'');
      const initial={motion:motions[0]?.name||'',expression:'',loop:true,speed:1,pma:pmaMode,params:{}};
      return {moc,rig,textures,parts,motions,expressions,physics,pose,cdi,paramMap,partMap,paramNames,blinkIds,version,view,id,stem,pixels,pmaMode,initial,release,sim:null};
    }catch(e){release();throw e;}
  }

  function sample(model,opts,seconds){
    const {rig,paramMap}=model,P=rig.parameters,PT=rig.parts;
    const speed=Math.max(0.1,Math.min(4,Number(opts.speed)||1));
    const time=Math.max(0,seconds)*speed;
    for(let i=0;i<P.count;i++)P.values[i]=P.defaultValues[i];
    for(let i=0;i<PT.count;i++)PT.opacities[i]=1;
    const mot=opts.motion?model.motions.find(m=>m.name===opts.motion):null;
    if(mot)applyMotion(model,mot.data,time,opts.loop!==false);
    else applyBlink(model,time,false);
    const exp=opts.expression?model.expressions.find(e=>e.name===opts.expression):null;
    if(exp)applyExpression(model,exp.data);
    for(const [id,val] of Object.entries(opts.params||{})){
      const idx=paramMap.get(id);
      if(idx!=null&&Number.isFinite(+val))P.values[idx]=Math.max(P.minimumValues[idx],Math.min(P.maximumValues[idx],+val));
    }
    if(model.physics){
      const key=JSON.stringify([opts.motion,opts.expression,!!opts.loop,opts.params||{}]);
      if(!model.sim||model.sim.key!==key){
        model.sim={key,step:0,state:createPhysicsState(model.physics),points:new Map()};
        model.sim.points.set(0,clonePhys(model.sim.state));
      }
      const target=Math.floor(time*60+1e-7);
      if(target<model.sim.step||target>model.sim.step+120){
        let best=0;for(const k of model.sim.points.keys())if(k<=target&&k>best)best=k;
        model.sim.state=clonePhys(model.sim.points.get(best));model.sim.step=best;
      }
      while(model.sim.step<target){
        stepPhysics(model,model.sim.state,1/60);
        model.sim.step++;
        if(model.sim.step%120===0){
          model.sim.points.set(model.sim.step,clonePhys(model.sim.state));
          if(model.sim.points.size>61)model.sim.points.delete([...model.sim.points.keys()].find(k=>k!==0));
        }
      }
      stepPhysics(model,model.sim.state,0);
    }
    applyPose(model);
    rig.update();
  }

  function paint(model,opts,seconds){
    const g=renderer(),{gl,canvas}=g,{view:v}=model;
    if(gl.isContextLost())fail('Live2D 图形设备暂时不可用');
    sample(model,opts,seconds);
    if(canvas.width!==v.w||canvas.height!==v.h){canvas.width=v.w;canvas.height=v.h;}
    ensureMaskSize(g,v.w,v.h);
    const mvp=orthoMvp(v);
    const D=model.rig.drawables,orders=model.rig.getRenderOrders();
    const orderIdx=Array.from({length:D.count},(_,i)=>i).sort((a,b)=>orders[a]-orders[b]);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,v.w,v.h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    for(const i of orderIdx){
      if(!(D.dynamicFlags[i]&1)||D.opacities[i]<=0.001||!D.indices[i].length)continue;
      const texIdx=D.textureIndices[i],tex=model.textures[texIdx];if(!tex)continue;
      const masks=D.masks[i],hasMask=masks&&masks.length>0;
      if(hasMask){
        gl.bindFramebuffer(gl.FRAMEBUFFER,g.maskFbo);
        gl.viewport(0,0,v.w,v.h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(g.progMask);gl.uniformMatrix4fv(g.locK.uMvp,false,mvp);
        gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        gl.activeTexture(gl.TEXTURE0);gl.uniform1i(g.locK.uTex,0);
        for(const mi of masks){
          if(mi<0||mi>=D.count||!D.indices[mi].length)continue;
          const mtex=model.textures[D.textureIndices[mi]];if(!mtex)continue;
          gl.bindTexture(gl.TEXTURE_2D,mtex);drawMesh(g,D,mi,g.locK);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        gl.viewport(0,0,v.w,v.h);
      }
      gl.useProgram(g.progMain);
      gl.uniformMatrix4fv(g.locM.uMvp,false,mvp);
      gl.uniform2f(g.locM.uRes,v.w,v.h);
      gl.uniform1f(g.locM.uOpacity,D.opacities[i]);
      gl.uniform1f(g.locM.uHasMask,hasMask?1:0);
      gl.uniform1f(g.locM.uInvertMask,(D.constantFlags[i]&8)?1:0);
      gl.uniform1f(g.locM.uPma,model.pmaMode==='pma'?1:0);
      const o=i*4;
      gl.uniform4f(g.locM.uMul,D.multiplyColors[o],D.multiplyColors[o+1],D.multiplyColors[o+2],D.multiplyColors[o+3]);
      gl.uniform4f(g.locM.uScr,D.screenColors[o],D.screenColors[o+1],D.screenColors[o+2],D.screenColors[o+3]);
      const cf=D.constantFlags[i];
      if(cf&1)gl.blendFunc(gl.ONE,gl.ONE); // Additive
      else if(cf&2)gl.blendFunc(gl.DST_COLOR,gl.ONE_MINUS_SRC_ALPHA); // Multiplicative
      else gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA); // Normal (premultiplied)
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(g.locM.uTex,0);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,g.maskTex);gl.uniform1i(g.locM.uMask,1);
      drawMesh(g,D,i,g.locM);
    }
    return canvas;
  }

  /* ---------- Per-actor clock & cache (identical contract to MW.Spine) ---------- */
  let timeline=null,actors=null;
  function clock(tl,actor,path,t){
    const fps=tl?.fps||30;
    if(timeline!==tl||!actors){
      timeline=tl;actors=new Map();
      for(const seg of tl?.segments||[])for(const sp of seg.scene?.sprites||[]){
        if(!is(sp.portrait))continue;
        const name=sp.name||sp.slot,at=seg.stmtStart??seg.start;
        if(!actors.has(name))actors.set(name,at);
      }
    }
    const first=actors.get(actor)||0;
    return {seconds:Math.max(0,t-first)/fps};
  }
  const cache=new Map();
  async function load(path){
    const url=MW.assetURL(path);if(!url?.startsWith('/api/asset?'))fail('仅支持工程内或本机的 Live2D 素材');
    const res=await fetch(url);if(!res.ok)fail('Live2D 立绘无法读取，请重新定位素材');
    const {files,options,view}=await unpack(await res.blob());
    const pmaMode=options.pma==='pma'||options.pma==='straight'?options.pma:'auto';
    const model=await read(files,{pma:pmaMode});
    if(view&&['cx','cy','spanX','spanY','w','h'].every(k=>Number.isFinite(view[k]))&&view.w>0&&view.h>0)model.view={...view};
    sample(model,options,0);
    return {model,options:{...options,pma:pmaMode}};
  }
  function entry(path){
    const key=MW.assetURL(path);let rec=cache.get(key);
    if(rec){cache.delete(key);cache.set(key,rec);return rec;}
    rec={};cache.set(key,rec);
    rec.loading=load(path).then(({model,options})=>{
      if(cache.get(key)!==rec){model.release();return;}
      rec.model=model;rec.options=options;
      if(cache.size>16){
        for(const [k,r] of cache){if(k===key||r.loading)continue;r.model?.release();cache.delete(k);if(cache.size<=16)break;}
      }
    }).catch(e=>{rec.loadError=Error('Live2D 立绘加载失败 · '+e.message);if(cache.get(key)===rec)MW.toast?.(rec.loadError.message,'warn');}).finally(()=>{
      rec.loading=null;if(cache.get(key)===rec)MW.emit('asset-loaded',key);
    });
    return rec;
  }
  function frame(path,t,actor,requireAsset,fps){
    if(!is(path))return null;
    const r=entry(path);requireAsset?.(r,!!r.loading);if(!r.model)return null;
    const {seconds}=fps?{seconds:t/fps}:clock(MW.S.tl,actor,path,t);
    if(gpu?.gl.isContextLost()){
      if(document.getElementById('mwMovie'))fail('Live2D 图形设备已断开，请恢复后重新出片');
      return null;
    }
    return paint(r.model,r.options,seconds);
  }
  MW.on('project',()=>{for(const r of cache.values())r.model?.release();cache.clear();actors=timeline=null;});
  MW.Live2D={is,marker,ensureCore,inspect,read,sample,paint,pack,unpack,load,entry,frame,clock,pathOf};
})(window.MW);
