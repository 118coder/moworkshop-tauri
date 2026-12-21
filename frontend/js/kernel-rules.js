/* Browser adapter for the exact Rust rules used by the native service. */
(function(MW){
  'use strict';
  let wasm,pending,batchSamples=false,mismatch=null,loadedRevision='';const easingIndex=new Map();
  const formulas=new Map(),alphaModes=new Map(),cuts=new Map();
  const encoder=new TextEncoder(),decoder=new TextDecoder();
  const types=[],curves={},blends={};
  function call(op,args={}){
    if(!wasm)throw Error('Rust 规则内核尚未就绪，请重新打开程序');
    const bytes=encoder.encode(JSON.stringify({...args,op}));
    if(bytes.length>8000000)throw Error('规则请求过大');
    const ptr=wasm.rules_alloc(bytes.length);let out=0,len=0;
    try{
      new Uint8Array(wasm.memory.buffer,ptr,bytes.length).set(bytes);
      const packed=wasm.rules_call(ptr,bytes.length);out=Number(packed&0xffffffffn);len=Number(packed>>32n);
      const result=JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer,out,len)));
      if(!result.ok)throw Error(result.error||'内核规则执行失败');
      return result.value;
    }finally{if(out)wasm.rules_free(out,len);wasm.rules_free(ptr,bytes.length);}
  }
  function init(bytes,options={}){
    if(wasm)return Promise.resolve();if(pending)return pending;
    pending=(async()=>{
      const source=bytes||await fetch('assets/moworkshop-rules.wasm',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('无法加载 Rust 规则内核');return r.arrayBuffer();});
      const result=await WebAssembly.instantiate(source,{});wasm=result.instance.exports;
      const catalog=call('catalog');if(catalog.abi!==1||!Array.isArray(catalog.easings)||!['rules_ease','rules_echo_ease','rules_echo_sample','rules_echo_alpha'].every(k=>typeof wasm[k]==='function')){wasm=null;throw Error('Rust 规则内核版本不匹配');}
      loadedRevision=String(catalog.revision||'');
      mismatch=null;
      if(options.revision&&options.revision!==catalog.revision){
        if(!options.allowMismatch)throw Error('离线出片规则包与本地服务不一致');
        mismatch={expected:String(options.revision),actual:loadedRevision,message:`离线出片规则包 (${loadedRevision}) 与本地服务 (${options.revision}) 不一致`};
      }
      if(!bytes&&!options.revision){
        const response=await fetch('/api/rules',{method:'POST',headers:{'Content-Type':'application/json',...options.headers},body:JSON.stringify({op:'catalog'})});
        const native=await response.json();
        if(!response.ok||native.value?.revision!==catalog.revision){
          const expected=String(native.value?.revision||'unknown');
          if(!options.allowMismatch)throw Error('本地服务与浏览器规则包不一致，请使用同一交付版本');
          mismatch={expected,actual:loadedRevision,message:`浏览器规则包 (${loadedRevision}) 与本地服务 (${expected}) 版本不一致，请运行 py -3 -B tools/build_rules.py 重建`};
        }
      }
      batchSamples=catalog.batchSamples===true;
      for(const [names,index] of [[catalog.easings,easingIndex],[catalog.echoFormulas,formulas],[catalog.alphaModes,alphaModes],[catalog.cuts,cuts]]){
        index.clear();names.forEach((name,i)=>index.set(name,i));
      }
      types.splice(0,types.length,...catalog.types);Object.assign(curves,catalog.curves);Object.assign(blends,catalog.blends);
    })().catch(e=>{pending=null;wasm=null;throw e;});return pending;
  }
  // Preserve layer identity so selections and editor references survive a transaction.
  function apply(doc,value){const old=new Map((doc.layers||[]).map(l=>[l.id,l]));value.layers=value.layers.map(l=>{const target=old.get(l.id);return target?Object.assign(target,l):l;});return Object.assign(doc,value);}
  // 新时间轴已有模式与切入方向；仅旧时间轴需要拆 method。
  function echoAlpha(tr,frame,total){
    if(!tr?.frames)return 1;
    const mode=tr.alphaMode||String(tr.method||'').toLowerCase().split('_').find(k=>alphaModes.has(k));
    return wasm.rules_echo_alpha(alphaModes.get(mode)??0,cuts.get(tr.cut)??0,formulas.get(tr.formula)??0,
      Math.max(1,total),Math.max(0,tr.frames),Math.max(0,frame));
  }
  function echoSample(name,begin,end,dur,frame){
    return wasm.rules_echo_sample(formulas.get(name)??0,begin,end,Math.max(0,dur),Math.max(0,frame));
  }
  function echoEase(name,p){return wasm.rules_echo_ease(formulas.get(name)??0,p);}
  MW.Rules=Object.freeze({init,call,apply,types,curves,blends,echoAlpha,echoSample,echoEase,ease:(name,p)=>{if(!wasm)throw Error("规则内核尚未就绪");return wasm.rules_ease(easingIndex.get(name)??3,p);},get batchSamples(){return batchSamples;},get ready(){return !!wasm;},get revision(){return loadedRevision;},get mismatch(){return mismatch;}});
})(window.MW);
