/* Live2D Cubism (.moc3 / .model3.json) facade powered by MIT-licensed PurismCore (Core-v5).
 * Delegates packing, motion/physics math, and WebGL rendering to `js/features/live2d/*.js`,
 * and format validation/metadata parsing to Rust kernel ops (`rig.live2d.*`).
 */
((MW)=>{
  'use strict';
  const enc=new TextEncoder(),dec=new TextDecoder(),limit=64*1024*1024;
  const keyOf=s=>String(s||'').replace(/\\/g,'/').split('/').pop().toLowerCase();
  const is=path=>!!path&&/mwl2d_[a-f0-9]{12}_\d+_.*\.png$/i.test(path);
  const marker=path=>keyOf(path).match(/mwl2d_([a-f0-9]{12})_(\d+)_/);
  const fail=msg=>{throw Error(msg);};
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
  const MOC_LABELS=['Unknown','Cubism 3.0','Cubism 3.3','Cubism 4.0','Cubism 4.2','Cubism 5.0','Cubism 5.3'];

  const motion=MW.Features.Live2D.createMotion();
  const gfx=MW.Features.Live2D.createRenderer({MW,fail,sample});
  const io=MW.Features.Live2D.createPack({enc,dec,limit,fail,paint:gfx.paint});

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
  async function readJsonFile(file){
    const text=(await file.text()).replace(/^\uFEFF/,'');
    return JSON.parse(text);
  }

  async function read(files,choice={}){
    if(!Array.isArray(files)||!files.length)fail('请选择 .model3.json 或 .moc3 及配套贴图');
    const Core=await ensureCore();
    const g=gfx.renderer(),{gl}=g;
    const pmaMode=choice.pma==='pma'||choice.pma==='straight'?choice.pma:'auto';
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
    if(!mocFile)mocFile=selectSource(files,moc3File,baseDir+modelInfo.moc,'MOC3');
    const texList=modelInfo?.textures?.length
      ?modelInfo.textures.map(rel=>selectSource(files,imageFile,baseDir+rel,'贴图',true,modelInfo.textures.length===1))
      :files.filter(imageFile);
    if(!texList.length)fail('缺少 Live2D 贴图（PNG/WebP/JPEG）');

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
    const release=()=>{for(const t of textures)gl.deleteTexture(t);textures.length=0;rig.release();moc._release();};
    try{
      for(const tf of texList){
        const img=await createImageBitmap(tf,{premultiplyAlpha:'none'});
        pixels+=img.width*img.height;
        if(pixels>32*1024*1024||Math.max(img.width,img.height)>gl.getParameter(gl.MAX_TEXTURE_SIZE)){img.close();fail('Live2D 贴图尺寸超过当前设备上限');}
        textures.push(gfx.createTexture(gl,img));img.close();
      }
      const paramMap=new Map(),partMap=new Map(),paramNames=new Map();
      for(let i=0;i<rig.parameters.count;i++)paramMap.set(rig.parameters.ids[i],i);
      for(let i=0;i<rig.parts.count;i++)partMap.set(rig.parts.ids[i],i);
      for(const p of cdi?.Parameters||[])if(p.Id&&p.Name)paramNames.set(p.Id,p.Name);

      const blinkIds=[];
      for(const id of modelInfo?.eyeBlinkIds||[]){const idx=paramMap.get(id);if(idx!=null)blinkIds.push(idx);}
      if(!blinkIds.length){
        for(const id of ['ParamEyeLOpen','ParamEyeROpen']){const idx=paramMap.get(id);if(idx!=null)blinkIds.push(idx);}
      }
      const ci=rig.canvasinfo,ppu=ci.PixelsPerUnit||100;
      const cw=ci.CanvasWidth/ppu,ch=ci.CanvasHeight/ppu;
      const scale=Math.min(1600/Math.max(1,ci.CanvasWidth),1080/Math.max(1,ci.CanvasHeight));
      const view={cx:0,cy:0,spanX:cw*1.06,spanY:ch*1.06,w:Math.min(1600,Math.max(1,Math.ceil(ci.CanvasWidth*scale))),h:Math.min(1080,Math.max(1,Math.ceil(ci.CanvasHeight*scale)))};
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
    if(mot)motion.applyMotion(model,mot.data,time,opts.loop!==false);
    else motion.applyBlink(model,time,false);
    const exp=opts.expression?model.expressions.find(e=>e.name===opts.expression):null;
    if(exp)motion.applyExpression(model,exp.data);
    for(const [id,val] of Object.entries(opts.params||{})){
      const idx=paramMap.get(id);
      if(idx!=null&&Number.isFinite(+val))P.values[idx]=Math.max(P.minimumValues[idx],Math.min(P.maximumValues[idx],+val));
    }
    if(model.physics){
      const key=JSON.stringify([opts.motion,opts.expression,!!opts.loop,opts.params||{}]);
      if(!model.sim||model.sim.key!==key){
        model.sim={key,step:0,state:motion.createPhysicsState(model.physics),points:new Map()};
        model.sim.points.set(0,motion.clonePhys(model.sim.state));
      }
      const target=Math.floor(time*60+1e-7);
      if(target<model.sim.step||target>model.sim.step+120){
        let best=0;for(const k of model.sim.points.keys())if(k<=target&&k>best)best=k;
        model.sim.state=motion.clonePhys(model.sim.points.get(best));model.sim.step=best;
      }
      while(model.sim.step<target){
        motion.stepPhysics(model,model.sim.state,1/60);model.sim.step++;
        if(model.sim.step%120===0){
          model.sim.points.set(model.sim.step,motion.clonePhys(model.sim.state));
          if(model.sim.points.size>61)model.sim.points.delete([...model.sim.points.keys()].find(k=>k!==0));
        }
      }
      motion.stepPhysics(model,model.sim.state,0);
    }
    motion.applyPose(model);
    rig.update();
  }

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
    return {seconds:Math.max(0,t-(actors.get(actor)||0))/fps};
  }
  const cache=new Map();
  async function load(path){
    const url=MW.assetURL(path);if(!url?.startsWith('/api/asset?'))fail('仅支持工程内或本机的 Live2D 素材');
    const res=await fetch(url);if(!res.ok)fail('Live2D 立绘无法读取，请重新定位素材');
    const {files,options,view}=await io.unpack(await res.blob());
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
    if(gfx.isLost()){
      if(document.getElementById('mwMovie'))fail('Live2D 图形设备已断开，请恢复后重新出片');
      return null;
    }
    return gfx.paint(r.model,r.options,seconds);
  }
  MW.on('project',()=>{for(const r of cache.values())r.model?.release();cache.clear();actors=timeline=null;});
  MW.Live2D={is,marker,ensureCore,inspect,read,sample,paint:gfx.paint,pack:io.pack,unpack:io.unpack,load,entry,frame,clock,pathOf};
})(window.MW);
