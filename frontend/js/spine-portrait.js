/* One Spine pose sampler for the media inspector, dialogue stage, composer and offline movie.
 * A normal PNG cover carries a private mwSp chunk. Project copy, backup, relinking and
 * legacy readers can keep using a single Animation(filepath=...) without absolute sidecars. */
((MW,S)=>{
  'use strict';
  const enc=new TextEncoder(),dec=new TextDecoder(),limit=64*1024*1024;
  const keyOf=s=>String(s||'').replace(/\\/g,'/').split('/').pop().toLowerCase();
  const marker=path=>keyOf(path).match(/mwspine_([a-f0-9]{12})_(\d+)_/);
  const is=path=>!!path&&/mwspine_[a-f0-9]{12}_\d+_.*\.png$/i.test(path);
  const fail=msg=>{throw Error(msg);};
  const four=n=>{const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n);return b;};
  const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i;});
  function crc(bytes){let n=-1;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return four(~n);}
  async function pack(model,options){
    const cover=paint(model,options,0);
    const png=await new Promise(r=>cover.toBlob(r,'image/png'));
    if(!png)fail('无法生成透明封面');
    const meta=enc.encode(JSON.stringify({version:2,options,view:model.view,parts:model.parts.map(p=>[p.name,p.size])}));
    if(meta.length>65536)fail('文件名或动作名过长，请缩短后重新导入');
    const chunk=new Uint8Array(await new Blob(['mwSp',four(meta.length),meta,...model.parts]).arrayBuffer());
    return new Blob([png.slice(0,-12),four(chunk.length-4),chunk,crc(chunk),png.slice(-12)],{type:'image/png'});
  }
  async function unpack(blob){
    if(blob.size>limit+16*1024*1024)fail('立绘文件过大');
    const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer);
    for(let i=8;i+12<=bytes.length;){
      const n=view.getUint32(i),end=i+n+8;
      if(end+4>bytes.length)break;
      if(view.getUint32(i+4)===0x6d775370){
        if(!crc(bytes.subarray(i+4,end)).every((v,k)=>v===bytes[end+k]))fail('立绘数据校验失败');
        let at=i+12;const len=view.getUint32(i+8);
        if(len>65536||at+len>end)break;
        const info=JSON.parse(dec.decode(bytes.subarray(at,at+len)));at+=len;
        if(![1,2].includes(info.version)||!Array.isArray(info.parts)||info.parts.length>66)break;
        const files=info.parts.map(([name,size])=>{
          if(typeof name!=='string'||!Number.isSafeInteger(size)||size<=0||at+size>end)fail('立绘中的素材不完整');
          const part=blob.slice(at,at+size);at+=size;return new File([part],name);
        });
        if(at!==end||!info.options)break;
        return {files,options:info.options,view:info.version===2?info.view:null};
      }
      i=end+4;
    }
    fail('找不到骨骼数据，请重新导入原始 Spine 文件');
  }
  const runtimes=MW.SpineRuntimes;
  let gpu;
  const scenes=new Map();
  function renderer(adapter){
    if(!gpu){
      const canvas=document.createElement('canvas'),gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:true,preserveDrawingBuffer:true});
      if(!gl)fail('当前环境无法启动 WebGL，请启用图形加速后重试');
      gl.disable(gl.DITHER);
      canvas.addEventListener('webglcontextlost',event=>event.preventDefault());
      canvas.addEventListener('webglcontextrestored',()=>{gl.disable(gl.DITHER);MW.Stage?.invalidate();});
      gpu={canvas,gl};
    }
    if(!scenes.has(adapter.key))scenes.set(adapter.key,adapter.renderer(gpu.canvas,gpu.gl));
    return {...gpu,scene:scenes.get(adapter.key)};
  }
  const normalPath=value=>{
    const parts=[];for(const p of String(value).replace(/\\/g,'/').split('/')){
      if(!p||p==='.')continue;if(p==='..')parts.pop();else parts.push(p);
    }return parts.join('/');
  };
  const pathOf=f=>normalPath(f.webkitRelativePath||f.name);
  const directory=path=>path.slice(0,path.lastIndexOf('/')+1);
  const atlasFile=f=>/\.atlas(?:\.txt)?$/i.test(f.name);
  const plainTxtFile=f=>/\.txt$/i.test(f.name)&&!/\.atlas\.txt$/i.test(f.name)&&!/\.skel\.txt$/i.test(f.name)&&!/\.json\.txt$/i.test(f.name);
  const imageFile=f=>/\.(png|jpe?g|webp)$/i.test(f.name);
  const imgStem=s=>keyOf(s).replace(/\.(png|jpe?g|webp)$/i,'');
  const skeletonFile=f=>/\.(?:skel(?:\.(?:bytes|txt))?|json(?:\.txt)?|bytes)$/i.test(f.name);
  const sourceStem=name=>name.replace(/\.(atlas(?:\.txt)?|skel(?:\.(bytes|txt))?|json(?:\.txt)?|bytes|txt)$/i,'');
  const fileStem=f=>sourceStem(keyOf(f.name));
  async function findAtlases(files){
    const direct=files.filter(atlasFile);
    if(direct.length)return direct;
    const legacy=MW.SpineLegacy,hits=[];
    if(legacy?.looksLikeAtlasText){
      for(const f of files.filter(plainTxtFile)){
        if(f.size>2*1024*1024)continue;
        try{if(legacy.looksLikeAtlasText(await f.text()))hits.push(f);}catch{}
      }
    }
    return hits;
  }
  async function header(file){
    if(file.size>16*1024*1024)fail('骨骼文件超过 16 MB');
    const buf=await file.arrayBuffer();
    const bytes=new Uint8Array(buf);
    // A binary hash may start with a literal opening brace.
    try{return {buf,json:null,version:runtimes.detect(bytes)};}
    catch(error){
      const text=dec.decode(buf).replace(/^\uFEFF/,'').trimStart();
      if(!text.startsWith('{'))throw error;
      const json=JSON.parse(text);return {buf,json,version:runtimes.detect(bytes,json)};
    }
  }
  async function inspect(files){
    const candidates=[],errors=[];
    for(const file of files.filter(skeletonFile)){
      try{const h=await header(file);candidates.push({name:pathOf(file),version:h.version,format:h.json?'JSON':'SKEL'});}
      catch(e){errors.push({name:pathOf(file),message:e.message});}
    }
    const atlases=(await findAtlases(files)).map(pathOf);
    return {candidates,errors,atlases};
  }
  function matchingAtlas(skeleton,atlases){
    const stem=sourceStem(skeleton).toLowerCase();
    const same=atlases.filter(p=>sourceStem(p).toLowerCase()===stem);
    if(same.length===1)return same[0];
    const near=atlases.filter(p=>directory(p)===directory(skeleton));
    return near.length===1?near[0]:atlases.length===1?atlases[0]:'';
  }
  function selectSource(files,test,wanted,kind,allowFuzzy=false,singleFallback=false){
    wanted=normalPath(wanted);
    const all=files.filter(test),exact=all.filter(f=>pathOf(f)===wanted);
    if(exact.length===1)return exact[0];
    const lower=all.filter(f=>pathOf(f).toLowerCase()===wanted.toLowerCase());
    if(lower.length===1)return lower[0];
    const basename=all.filter(f=>keyOf(f.name)===keyOf(wanted));
    if(basename.length===1)return basename[0];
    if(allowFuzzy&&!basename.length){
      const ws=imgStem(wanted),sameStem=all.filter(f=>imgStem(f.name)===ws);
      if(sameStem.length===1)return sameStem[0];
      if(singleFallback&&all.length===1)return all[0];
    }
    if(!basename.length&&all.length===1&&kind==='图集')return all[0];
    fail(basename.length||exact.length>1?`${kind}重名，请选择文件夹以保留子目录，或单独选择同一套文件`:`缺少${kind} ${wanted}`);
  }
  // A blank line ends a page. Region names may contain spaces, Unicode, folders and parentheses.
  function atlasPages(text){
    const pages=[];let page=null;
    for(const raw of text.replace(/^\uFEFF/,'').replace(/\r\r\n/g,'\n').split(/\r?\n/)){
      const line=raw.trim();if(!line){page=null;continue;}
      if(!page){if(line.includes(':'))continue;page={name:line.replace(/\\/g,'/'),pma:false};pages.push(page);}
      else if(/^pma\s*:/i.test(line))page.pma=/true/i.test(line);
    }
    if(!pages.length||pages.length>64)fail('请选择含 1–64 张贴图的图集');
    if(new Set(pages.map(p=>p.name)).size!==pages.length)fail('图集页重名');
    return pages;
  }
  async function read(files,choice={}){
    if(!Array.isArray(files)||!files.length)fail('请选择骨骼、图集和全部贴图');
    let sk;
    if(choice.skeleton)sk=selectSource(files,skeletonFile,choice.skeleton,'骨骼');
    else{
      const found=await inspect(files),list=found.candidates;
      if(!list.length)fail(found.errors[0]?.message||'还缺 .skel 或 .json 骨骼文件。编辑器 .spine 工程需要先导出。');
      const groups=new Set(list.map(x=>sourceStem(x.name)));
      if(groups.size>1)fail('发现多套骨骼，请先选择要导入的资源');
      const target=list.find(x=>x.format==='SKEL')||list[0];sk=files.find(f=>pathOf(f)===target.name);
    }
    if(!sk)fail('选中的骨骼文件已丢失，请重新选择');
    const atlasList=await findAtlases(files);
    const atlasPath=choice.atlas||matchingAtlas(pathOf(sk),atlasList.map(pathOf));
    if(!atlasPath)fail(atlasList.length?'找到多份图集，请选择与骨骼配套的图集':'缺少图集 .atlas / .atlas.txt');
    const atlas=selectSource(files,f=>atlasList.includes(f),atlasPath,'图集');
    if(atlas.size>2*1024*1024)fail('图集文件超过 2 MB');
    const text=(await atlas.text()).replace(/^\uFEFF/,'').replace(/\r\r\n/g,'\n'),pages=atlasPages(text);
    const singlePage=pages.length===1;
    const sourceParts=[sk,atlas,...pages.map(({name})=>{
      if(!/\.(png|jpe?g|webp)$/i.test(name))fail('仅支持 PNG、JPEG 或 WebP 贴图');
      return selectSource(files,imageFile,directory(pathOf(atlas))+name,'贴图',true,singlePage);
    })];
    if(sourceParts.reduce((v,p)=>v+p.size,0)>limit)fail('每套立绘最多 64 MB');
    const pmaMode=choice.pma==='pma'||choice.pma==='straight'?choice.pma:'auto';
    const parts=sourceParts.map(f=>new File([f],pathOf(f))),{buf,json:rawJson,version}=await header(sk);
    const S=await runtimes.resolve(version),adapter=runtimes.adapter(S,version);
    const legacy=MW.SpineLegacy;
    let json=rawJson,converted=false,legacyNote='';
    if(!adapter.modern&&legacy){
      if(json){
        const res=legacy.normalizeJson(json,version);
        json=res.json;converted=res.converted;legacyNote=res.note;
      }else if(legacy.isLegacyMinor(legacy.minorOf(version))){
        const res=legacy.readBinary(new Uint8Array(buf),version);
        json=res.json;converted=res.converted;legacyNote=res.note;
      }
    }else if(json&&json.skins&&!Array.isArray(json.skins)){
      json={...json,skins:Object.entries(json.skins).map(([name,attachments])=>({name,attachments}))};
    }
    const {scene,gl}=renderer(adapter),textures=new Map();let pixels=0;
    const release=()=>{for(const t of textures.values()){t.dispose();t.getImage().close();}textures.clear();};
    try{
      for(const [i,page] of pages.entries()){
        const isPma=pmaMode==='pma'?true:pmaMode==='straight'?false:page.pma;
        const image=await createImageBitmap(parts[i+2],{premultiplyAlpha:isPma?'none':'premultiply'});
        pixels+=image.width*image.height;
        if(pixels>32*1024*1024||Math.max(image.width,image.height)>gl.getParameter(gl.MAX_TEXTURE_SIZE)){image.close();fail('图集尺寸超过当前设备上限');}
        textures.set(page.name,adapter.texture(scene.context,image));
      }
      const atlasText=(!adapter.modern&&legacy?.normalizeAtlasFor3x)?legacy.normalizeAtlasFor3x(text):text.trim();
      const atlasData=adapter.atlas(atlasText,textures),loader=new S.AtlasAttachmentLoader(atlasData);
      let data;
      try{data=json?new S.SkeletonJson(loader).readSkeletonData(json):new S.SkeletonBinary(loader).readSkeletonData(new Uint8Array(buf));}
      catch(e){fail(`Spine ${version} 解析失败。请确认骨骼、图集、贴图来自同一次标准导出。${e.message}`);}
      if(!data.bones.length||data.bones.length>10000||data.slots.length>10000)fail('骨骼或图层数量无效');
      if(!data.skins.length)fail('骨骼没有可用皮肤');
      const rig=new S.Skeleton(data),size=new S.Vector2(),origin=new S.Vector2();
      const idle=Math.max(0,data.animations.findIndex(a=>/(^|[/ _-])(idle|stand|default)(?:[_ -]?0?1)?$/i.test(a.name)));
      const firstSkin=data.skins.find(s=>s.getAttachments().length)||data.skins[0];
      const initial={skin:firstSkin.name,action:data.animations[idle]?.name||'',loop:true,speed:1,pma:pmaMode};
      const model={data,rig,parts,release,initial,version,adapter,pixels,stem:fileStem(sk),converted,legacyNote,pmaMode,atlasPma:pages.some(p=>p.pma)};
      const legacyIdle=data.animations.find(a=>/^(idle|stand|default)(?:[_ -]?0?1)?$/i.test(a.name))||data.animations[0];
      pose(model,{...initial,skin:data.skins[0].name,action:legacyIdle?.name||''},0);rig.getBounds(origin,size,[]);
      const oldScale=Math.min(1600/size.x,1080/size.y);
      if(size.x>0&&size.y>0)model.legacyView={x:origin.x+size.x/2,y:origin.y+size.y/2,w:Math.ceil(size.x*oldScale),h:Math.ceil(size.y*oldScale),zoom:1.04/oldScale};
      // Use all skins and a few representative poses to avoid clipping named costume parts.
      const baseSkins=data.skins.map(x=>x.name),fitOpts={...initial,skins:baseSkins};
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const action of ['',...data.animations.slice(0,64).map(x=>x.name)]){
        const d=action?data.findAnimation(action)?.duration||0:0;
        for(const time of [0,d*.33,d*.67,d*.999]){
          pose(model,{...fitOpts,action},time);
          rig.getBounds(origin,size,[]);
          if(size.x>0&&size.y>0&&Number.isFinite(origin.x+origin.y+size.x+size.y)){
            minX=Math.min(minX,origin.x);minY=Math.min(minY,origin.y);maxX=Math.max(maxX,origin.x+size.x);maxY=Math.max(maxY,origin.y+size.y);
          }
        }
      }
      // A layer-only export can have neither setup attachments nor animation timelines.
      if(!(maxX>minX&&maxY>minY)){
        const entries=skinFor(model,fitOpts).getAttachments(),picks=new Map();
        for(const e of entries){
          const slot=data.slots[e.slotIndex];
          if(slot&&!picks.has(slot.name)&&(e.attachment instanceof S.RegionAttachment||e.attachment instanceof S.MeshAttachment))picks.set(slot.name,adapter.attachmentKey(e));
        }
        initial.skins=baseSkins;initial.attachments=Object.fromEntries(picks);
        pose(model,initial,0);rig.getBounds(origin,size,[]);
        if(!(size.x>0&&size.y>0&&Number.isFinite(origin.x+origin.y+size.x+size.y)))fail('当前皮肤和动作中没有可显示的图层，请核对图集导出');
        minX=origin.x;minY=origin.y;maxX=minX+size.x;maxY=minY+size.y;
      }
      const scale=Math.min(1600/(maxX-minX),1080/(maxY-minY));
      model.view={x:(minX+maxX)/2,y:(minY+maxY)/2,w:Math.min(1600,Math.max(1,Math.ceil((maxX-minX)*scale))),h:Math.min(1080,Math.max(1,Math.ceil((maxY-minY)*scale))),zoom:1.04/scale};
      const hash=await crypto.subtle.digest('SHA-256',buf);
      model.id=Array.from(new Uint8Array(hash,0,6),n=>n.toString(16).padStart(2,'0')).join('');
      return model;
    }catch(e){release();throw e;}
  }
  function skinFor(model,opts){
    const {data,adapter:{S}}=model,names=opts.skins?.length?opts.skins:[opts.skin||data.skins[0].name];
    const key=JSON.stringify(names);
    if(model.skinKey!==key){
      const skins=names.map(n=>data.findSkin(n)||fail('找不到皮肤 '+n));
      const skin=skins.length===1?skins[0]:new S.Skin('mw-combined');
      if(skins.length>1)for(const s of skins)skin.addSkin(s);
      model.skinKey=key;model.selectedSkin=skin;
    }
    return model.selectedSkin;
  }
  function layers(model,opts){
    const skin=skinFor(model,opts),fallback=model.data.defaultSkin;
    const entries=[...(fallback?.getAttachments()||[]),...skin.getAttachments()];
    const bySlot=model.data.slots.map(()=>new Set());
    for(const e of entries)bySlot[e.slotIndex]?.add(model.adapter.attachmentKey(e));
    return model.data.slots.map((slot,i)=>({name:slot.name,attachments:[...bySlot[i]]}));
  }
  function pose(model,opts,time,blend,physics='reset'){
    const {rig,data,adapter:a}=model;
    rig.setSkin(skinFor(model,opts));a.setup(rig);
    const action=opts.action?data.findAnimation(opts.action):null;
    if(opts.action&&!action)fail('找不到动作 '+opts.action);
    const prev=blend&&data.animations[blend.index];
    const mixing=prev&&prev!==action;
    if(mixing){
      const keys=new Set(action?.timelines.flatMap(t=>a.properties(t))||[]);
      const last=opts.loop&&prev.duration?time%prev.duration:Math.min(time,prev.duration);
      for(const tl of prev.timelines){
        const same=a.properties(tl).some(k=>keys.has(k));
        a.timeline(tl,rig,last,same?1:1-blend.alpha);
      }
    }
    if(!mixing||blend.alpha>0)a.apply(action,rig,opts.loop?time:Math.min(time,action?.duration||0),!!opts.loop,mixing?blend.alpha:1);
    // Apply user overrides after animation attachment timelines. Missing choices fail visibly.
    for(const [name,value] of Object.entries(opts.attachments||{})){
      if(!rig.findSlot(name))fail('找不到图层 '+name);
      if(value!==null&&typeof value!=='string')fail('图层差分设置无效');
      rig.setAttachment(name,value);
    }
    a.world(rig,physics);
  }
  function physicsSnapshot(adapter,rig){
    return adapter.physics(rig).map(c=>Object.fromEntries(Object.entries(c).flatMap(([key,value])=>{
      if(typeof value==='number'||typeof value==='boolean')return [[key,value]];
      if(value&&typeof value.x==='number'&&typeof value.y==='number'&&Object.keys(value).length===2)return [[key,{x:value.x,y:value.y}]];
      return [];
    })));
  }
  function restorePhysics(adapter,rig,snapshot){
    adapter.physics(rig).forEach((c,i)=>{
      for(const [key,v] of Object.entries(snapshot[i])){
        if(typeof v==='object')Object.assign(c[key],v);else c[key]=v;
      }
    });
  }
  function sample(model,opts,seconds,blend){
    const time=Math.max(0,seconds)*Math.max(.1,Math.min(4,Number(opts.speed)||1)),a=model.adapter;
    if(!a.physics(model.rig).length){pose(model,opts,time,blend);return;}
    // Physics is history-dependent. Fixed steps and bounded checkpoints make seeking
    // deterministic without resetting spring motion at every dialogue or rendered frame.
    model.simulations ||=new Map();
    const key=JSON.stringify([opts.skin,opts.skins,opts.action,!!opts.loop,opts.attachments]);
    let state=model.simulations.get(key);
    if(!state){
      const rig=new a.S.Skeleton(model.data);model.rig=rig;rig.time=0;pose(model,opts,0,null,'reset');
      state={rig,step:0,points:new Map([[0,physicsSnapshot(a,rig)]])};model.simulations.set(key,state);
      if(model.simulations.size>4)model.simulations.delete(model.simulations.keys().next().value);
    }
    model.rig=state.rig;
    const target=Math.floor(time*60+1e-7);
    if(target<state.step||target>state.step+120){
      let best=0;for(const k of state.points.keys())if(k<=target&&k>best)best=k;
      if(target<state.step||best>state.step){
        restorePhysics(a,state.rig,state.points.get(best));state.step=best;state.rig.time=best/60;
        pose(model,opts,best/60,null,'pose');
      }
    }
    while(state.step<target){
      state.step++;state.rig.time=state.step/60;pose(model,opts,state.rig.time,null,'update');
      if(state.step%120===0){
        state.points.set(state.step,physicsSnapshot(a,state.rig));
        if(state.points.size>121)state.points.delete([...state.points.keys()].find(k=>k!==0));
      }
    }
    state.rig.time=target/60;
    pose(model,opts,time,blend,'pose');
  }
  function paint(model,opts,seconds,blend){
    const {canvas,scene,gl}=renderer(model.adapter),{view:v}=model;
    if(gl.isContextLost())fail('图形设备暂时不可用');
    sample(model,opts,seconds,blend);
    if(canvas.width!==v.w||canvas.height!==v.h){canvas.width=v.w;canvas.height=v.h;}
    gl.viewport(0,0,v.w,v.h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    scene.camera.setViewport(v.w,v.h);scene.camera.position.x=v.x;scene.camera.position.y=v.y;scene.camera.zoom=v.zoom;
    scene.begin();try{model.adapter.draw(scene,model.rig);}finally{scene.end();}
    return canvas;
  }
  // One clock per character, independent of dialogue and media names. Preserve it across
  // gaps and cutaways. Use the project frame, never the number of requestAnimationFrames.
  let timeline,actors;
  function clock(tl,actor,path,t){
    const fps=tl?.fps||30;
    if(timeline!==tl||!actors){
      timeline=tl;actors=new Map();
      for(const seg of tl?.segments||[])for(const sp of seg.scene?.sprites||[]){
        if(!is(sp.portrait))continue;
        const name=sp.name||sp.slot,prev=actors.get(name),at=seg.stmtStart??seg.start;
        if(!prev)actors.set(name,{first:at,changes:[{at,path:sp.portrait}]});
        else if(prev.changes.at(-1).path!==sp.portrait)prev.changes.push({at,path:sp.portrait});
      }
    }
    const track=actors.get(actor),seconds=Math.max(0,t-(track?.first||0))/fps;
    if(!track)return {seconds};
    const keys=track.changes;let l=0,h=keys.length;
    while(l<h){const mid=(l+h)>>1;if(keys[mid].at<=t)l=mid+1;else h=mid;}
    const now=keys[l-1],prev=keys[l-2];
    if(prev&&now.path===path&&t-now.at<fps*.16){
      const from=marker(prev.path),to=marker(path);
      if(from&&to&&from[1]===to[1]){const u=(t-now.at)/(fps*.16);return {seconds,blend:{index:+from[2],alpha:u*u*(3-2*u)}};}
    }
    return {seconds};
  }
  const cache=new Map();
  // The cover and options differ per action. Share only byte-identical rigs and atlases.
  const rigs=new Map();
  async function acquire(files,pmaMode='auto'){
    const mode=pmaMode==='pma'||pmaMode==='straight'?pmaMode:'auto';
    const header=JSON.stringify([mode,files.map(f=>[f.name,f.size])]);
    const digest=await crypto.subtle.digest('SHA-256',await new Blob([header,...files]).arrayBuffer());
    const key=Array.from(new Uint8Array(digest)).join('.');
    let asset=rigs.get(key);
    if(!asset){asset={promise:read(files,{pma:mode}),refs:0};rigs.set(key,asset);}
    asset.refs++;
    let base;
    try{base=await asset.promise;}catch(e){if(rigs.get(key)===asset)rigs.delete(key);throw e;}
    let released=false;
    return {...base,rig:new base.adapter.S.Skeleton(base.data),skinKey:null,selectedSkin:null,simulations:null,release(){
      if(released)return;released=true;
      if(!--asset.refs){rigs.delete(key);base.release();}
    }};
  }
  async function load(path){
    const url=MW.assetURL(path);if(!url?.startsWith('/api/asset?'))fail('仅支持工程内或本机的 Spine 素材');
    const response=await fetch(url);if(!response.ok)fail('立绘无法读取，请重新定位素材');
    const {files,options,view}=await unpack(await response.blob());
    const pmaMode=options.pma==='pma'||options.pma==='straight'?options.pma:'auto';
    const model=await acquire(files,pmaMode);
    try{
      if(view){
        if(!['x','y','w','h','zoom'].every(k=>Number.isFinite(view[k]))||view.w<1||view.h<1||view.w>1600||view.h>1080||view.zoom<=0)fail('立绘取景数据损坏，请重新导入');
        model.view={...view};
      }else if(model.legacyView)model.view=model.legacyView;
      sample(model,options,0);
    }catch(e){model.release();throw e;}
    return {model,options:{...options,pma:pmaMode}};
  }
  function trimCache(active){
    const counts=new Map();let pixels=0;
    for(const {model:m} of cache.values())if(m){
      if(!counts.has(m.data))pixels+=m.pixels;
      counts.set(m.data,(counts.get(m.data)||0)+1);
    }
    for(const [key,r] of cache){
      if(cache.size<=24&&pixels<=64*1024*1024)break;
      if(key===active||r.loading)continue;
      const m=r.model;
      if(m){const left=counts.get(m.data)-1;counts.set(m.data,left);if(!left)pixels-=m.pixels;m.release();r.model=null;}
      cache.delete(key);
    }
  }
  function entry(path){
    const key=MW.assetURL(path);let rec=cache.get(key);
    if(rec){cache.delete(key);cache.set(key,rec);return rec;}
    rec={};cache.set(key,rec);
    rec.loading=load(path).then(({model,options})=>{
      if(cache.get(key)!==rec){model.release();return;}
      rec.model=model;rec.options=options;
      trimCache(key);
    }).catch(e=>{rec.loadError=Error('Spine 立绘加载失败 · '+e.message);if(cache.get(key)===rec)MW.toast?.(rec.loadError.message,'warn');}).finally(()=>{
      rec.loading=null;if(cache.get(key)===rec)MW.emit('asset-loaded',key);
    });
    return rec;
  }
  function frame(path,t,actor,requireAsset,fps){
    if(!is(path))return null;
    const r=entry(path);requireAsset?.(r,!!r.loading);if(!r.model)return null;
    const {seconds,blend}=fps?{seconds:t/fps}:clock(MW.S.tl,actor,path,t);
    if(gpu?.gl.isContextLost()){
      if(document.getElementById('mwMovie'))fail('Spine 图形设备已断开，请恢复后重新出片');
      return null;
    }
    return paint(r.model,r.options,seconds,blend);
  }
  MW.on('project',()=>{for(const r of cache.values())r.model?.release();cache.clear();actors=timeline=null;});
  MW.Spine={is,read,inspect,pathOf,paint,entry,frame,clock,pack,unpack,load,sample,layers,sourceStem,matchingAtlas};
})(window.MW,window.spine);
