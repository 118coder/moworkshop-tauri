/* Every runtime stays local and isolated. Add version adapters here, not in consumers. */
((MW)=>{
  'use strict';
  const engines=new Map([['3.7',window.spine],['3.8',window.spine]]),pending=new Map();
  const nativeSupported=Object.freeze(['3.7','3.8','4.0','4.1','4.2','4.3']);
  const legacySupported=Object.freeze(['2.1','3.0','3.1','3.2','3.3','3.4','3.5','3.6']);
  const supported=Object.freeze([...legacySupported,...nativeSupported]);
  const legacy=()=>MW.SpineLegacy;
  function minor(version){return String(version||'').trim().match(/^\d+\.\d+(?=\.|$)/)?.[0]||'';}
  function register(key,api){
    if(!nativeSupported.includes(key)||!api?.Skeleton||!api?.SkeletonBinary)throw Error('Spine 运行库不完整 '+key);
    engines.set(key,api);
  }
  function resolve(version){
    const key=minor(version);
    if(!supported.includes(key))return Promise.reject(Error(`识别到 Spine ${version||'未知版本'}。当前支持 ${supported.join(' / ')}。请在对应版本的 Spine Editor 重新导出，或将动画烘焙为 PNG 序列后用普通立绘导入。不要只改文件里的版本号。`));
    if(legacySupported.includes(key))return Promise.resolve(engines.get('3.8'));
    if(engines.has(key))return Promise.resolve(engines.get(key));
    if(!pending.has(key))pending.set(key,new Promise((yes,no)=>{
      const script=document.createElement('script');script.src=`js/vendor/spine-webgl-${key}.js`;
      script.onload=()=>{script.remove();engines.has(key)?yes(engines.get(key)):no(Error('Spine 运行库未注册 '+key));};
      script.onerror=()=>{script.remove();pending.delete(key);no(Error(`Spine ${key} 的本地运行库缺失，请使用完整软件包`));};
      document.head.append(script);
    }));
    return pending.get(key);
  }
  // Binary 2.x/3.x starts with a length-prefixed hash. 4.x starts with 8 hash bytes.
  // Inspect only the actual header. Texture names or arbitrary data are never version evidence.
  function detect(bytes,json){
    if(json){
      const raw=json.skeleton?.spine;
      const v=legacy()?.normalizeVersion(raw)||(typeof raw==='string'&&/^\d+\.\d+(?:\.\d+)?(?:[-+\w.]*)?$/.test(raw.trim())?raw.trim():'')||legacy()?.inferJsonVersion(json);
      if(!v)throw Error('JSON 中缺少有效的 skeleton.spine 版本，请使用 Spine 导出数据');
      return v;
    }
    const readString=at=>{
      let n=0,shift=0,next;
      do{if(at>=bytes.length||shift>28)return null;next=bytes[at++];n|=(next&127)<<shift;shift+=7;}while(next&128);
      if(n===0)return {value:null,at};
      if(n<0||n>1024||at+n-1>bytes.length)return null;
      return {value:new TextDecoder().decode(bytes.subarray(at,at+n-1)),at:at+n-1};
    };
    const oldHash=readString(0),oldVersion=oldHash&&readString(oldHash.at),newVersion=readString(8);
    const verRe=/^\d+\.\d+(?:\.\d+)?(?:[-+\w.]*)?$/;
    for(const v of [newVersion?.value,oldVersion?.value]){
      if(verRe.test(v||''))return legacy()?.normalizeVersion(v)||v;
    }
    throw Error('无法从文件头识别 Spine 骨骼版本。文件可能未完整导出或采用了私有格式，请从原工程重新导出标准 JSON / SKEL');
  }
  function adapter(S,version){
    const key=minor(version),modern=+key>=4,pose43=key==='4.3',runtimeKey=legacySupported.includes(key)?'3.8':key;
    return {S,key:runtimeKey,sourceKey:key,modern,pose43,
      setup(rig){pose43?rig.setupPose():rig.setToSetupPose();},
      world(rig,physics='reset'){rig.updateWorldTransform(S.Physics?.[physics]);},
      apply(a,rig,time,loop,alpha=1){
        if(!a)return;
        if(pose43)a.apply(rig,-1,time,loop,null,alpha,S.MixFrom.current,false,false,false);
        else a.apply(rig,-1,time,loop,null,alpha,S.MixBlend.replace,S.MixDirection.mixIn);
      },
      timeline(tl,rig,time,alpha){
        if(pose43)tl.apply(rig,-1,time,null,alpha,S.MixFrom.current,false,false,false);
        else tl.apply(rig,-1,time,null,alpha,S.MixBlend.replace,S.MixDirection.mixIn);
      },
      properties(tl){return tl.getPropertyIds?.()||[tl.getPropertyId()];},
      draw(scene,rig){pose43?scene.drawSkeleton(rig):scene.drawSkeleton(rig,true);},
      atlas(text,textures){
        if(!modern)return new S.TextureAtlas(text,name=>textures.get(name));
        const atlas=new S.TextureAtlas(text);
        for(const p of atlas.pages){const texture=textures.get(p.name);if(!texture)throw Error('缺少图集页 '+p.name);p.setTexture(texture);}
        return atlas;
      },
      texture(context,image){return new (S.webgl?.GLTexture||S.GLTexture)(context,image);},
      renderer(canvas,gl){return new (S.webgl?.SceneRenderer||S.SceneRenderer)(canvas,gl,true);},
      bonePose(bone){return pose43?bone.appliedPose:bone;},
      attachmentKey(entry){return pose43?entry.placeholder:entry.name;},
      slotAttachment(slot){return pose43?slot.pose.attachment:slot.attachment;},
      physics(rig){return rig.physicsConstraints||rig.physics||[];}
    };
  }
  window.MWSpineRuntimes={supported,nativeSupported,legacySupported,register,resolve,detect,adapter};
  MW.SpineRuntimes=window.MWSpineRuntimes;
})(window.MW);
