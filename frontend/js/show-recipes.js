/* Reusable effect stacks. Layer/target/parent IDs are remapped as a single transaction. */
(function(MW){
  'use strict';
  const recipes=[
    {id:'shock',name:'突然震惊',group:'情绪',hint:'急推、闪白和短震屏',seconds:1.2,parts:[['camera.quick',0,.28,{amount:'1.3'}],['fx.flash',0,.3,{amount:'.55',color:'#fff8ea'}],['fx.shake',.08,.7,{strength:'12'}]]},
    {id:'hit',name:'受到重击',group:'动作',hint:'角色受击、冲击波与震屏',seconds:1.5,parts:[['act.hit',0,.7,{}],['fx.shake',.12,.65,{strength:'18'}],['fx.shockwave',.12,1,{strength:'.7'}]]},
    {id:'reveal',name:'重要发现',group:'镜头',hint:'缓慢推近，让注意力集中',seconds:2.5,parts:[['camera.push',0,2.5,{amount:'1.15'}],['fx.bloom',.5,2.5,{amount:'.25'}]]},
    {id:'warm',name:'温暖回忆',group:'氛围',hint:'暖色调、柔光与缓慢横移',seconds:4,parts:[['fx.grade',0,4,{grade:'warm'}],['fx.bloom',0,4,{amount:'.35'}],['camera.drift',0,4,{dx:'55'}]]},
    {id:'cold',name:'紧张对峙',group:'氛围',hint:'冷色画面与轻微手持',seconds:4,parts:[['fx.grade',0,4,{grade:'cold'}],['camera.handheld',0,4,{strength:'2'}]]},
    {id:'celebrate',name:'开心回应',group:'动作',hint:'角色轻跳和柔光，适合对话回应',seconds:1.6,parts:[['act.jump',0,.8,{}],['fx.bloom',.1,1.3,{amount:'.3'}]]}
  ];
  function library(items){
    return items.filter(i=>i.kind==='template'&&i.line).map((item,i)=>({
      id:'library-'+i,name:item.name,group:item.builtIn?'内置模板':'我的模板',
      hint:item.builtIn?'套用已有演出':'复用保存的演出',item
    }));
  }
  function addLayers(doc,addition,at){
    const E=MW.SceneEngine;
    let next=Math.max(0,...doc.layers.map(l=>l.id),...(doc.lineups||[]).flatMap(x=>x.ids));
    const idMap=new Map(addition.layers.map(l=>[l.id,++next]));
    for(const layer of structuredClone(addition.layers)){
      layer.id=idMap.get(layer.id);layer.uid=E.newId('layer');
      for(const prop of ['parent','target'])if(layer[prop]){
        if(!idMap.has(layer[prop]))throw Error('模板缺少目标图层，请先在演出台检查');
        layer[prop]=idMap.get(layer[prop]);
      }
      layer.a+=at;layer.b+=at;
      for(const k of layer.keys){k.t+=at;k.kid=E.newId('key');}
      for(const k of layer.flipKeys||[])k.t+=at;
      doc.layers.push(layer);
    }
    if(addition.markers?.length)doc.markers=[...(doc.markers||[]),...addition.markers.map(m=>({...m,t:m.t+at}))];
    E.validateGroups(doc.layers);return E.decode(E.encode(doc));
  }
  function stack(input,recipe,{at=0,selected=0,preview}={}){
    const E=MW.SceneEngine,d=structuredClone(input),fps=d.fps||30;
    const addition=recipe.item?(preview||build(recipe,fps)):null;
    at=Math.max(0,Math.round(at));const n=addition?.n||Math.max(1,Math.round(recipe.seconds*fps));
    if(at+n>144000)throw Error('演出总长度超过 144000 帧，请拆分演出');
    if(d.layers.length+(addition?.layers.length??recipe.parts.length)>256)throw Error('组合后超过 256 个图层，请拆分演出');
    const previousEnd=d.n;d.n=Math.max(d.n,at+n);
    // Hold only the visible scene that already reached the cut. Never stretch old keys or effects.
    for(const l of d.layers)if(!l.off&&!l.lock&&!l.hidden&&l.b===previousEnd&&['场景','角色','常驻立绘'].includes(l.type))l.b=d.n;
    if(addition)return addLayers(d,addition,at);
    let id=Math.max(0,...d.layers.map(l=>l.id),...(d.lineups||[]).flatMap(x=>x.ids))+1;
    const layer=(type,name,a,b,fx='',p={})=>({id:id++,uid:E.newId('layer'),name,type,src:'',a,b,fx,p,target:0,parent:0,hidden:false,lock:false,flip:false,blend:'正常',keys:[E.numKey(a)]});
    const visible=l=>['角色','常驻立绘'].includes(l.type)&&!l.off&&!l.hidden&&l.a<=at&&l.b>at;
    let actor=d.layers.find(l=>l.id===selected&&visible(l))||d.layers.find(visible);
    if(recipe.parts.some(p=>p[0].startsWith('act.'))&&!actor){actor=layer('角色','表演角色',at,at+n);actor.src=preview?.layers.find(l=>l.type==='角色')?.src||'liu-normal';actor.keys[0].y=580;d.layers.push(actor);}
    if(d.layers.length+recipe.parts.length>256)throw Error('图层过多，请拆分演出');
    const recipeId=E.newId('stack');
    for(const [fx,a,b,values] of recipe.parts){
      const start=at+Math.round(a*fps),end=Math.max(start+1,at+Math.round(b*fps));
      const def=MW.ShowSyntax?.find(fx);if(!def)throw Error('效果目录缺少 '+fx+'，请升级完整软件包');
      const p={};for(const field of [...(def.macroParams||[]),...(def.params||[])])if(!['target','dur','frames'].includes(field.key))p[field.key]=String(field.default??'');
      Object.assign(p,values);const l=layer('效果',def.name,start,end,fx,p);
      if(fx.startsWith('act.'))l.target=actor.id;
      // Global effects stay at the top level. A shared recipe ID keeps each stack identifiable.
      l.extra={组合模板:recipeId,组合名称:recipe.name};d.layers.push(l);
    }
    return E.decode(E.encode(d));
  }
  function build(recipe,fps=30,line=MW.S.selection.line,portrait){
    const E=MW.SceneEngine,S=MW.S,stmt=MW.stmtOfLine(line),seg=MW.segAt(stmt?.start??S.time);
    const source=seg?.scene?.background?.key||'bg:street';
    const speaker=portrait||seg?.dialogue?.speakers?.[0]?.portrait||seg?.scene?.sprites?.find(s=>!s.persistent)?.portrait||'liu-normal';
    if(recipe.item){
      const d=E.decode(recipe.item.line),n=d.n*fps/d.fps;d.fps=fps;E.retime(d,n);
      const out=E.project(d);if(!out.layers.length)throw Error('模板没有上场图层，请先在演出台勾选');
      out.docId=E.newId('doc');out.extra={...out.extra,实例编号:E.newId('instance')};
      for(const l of out.layers){
        if(l.extra?.素材绑定==='background'&&seg?.scene?.background?.key)l.src=source;
        if(l.extra?.素材绑定==='speaker'&&(portrait||seg?.dialogue?.speakers?.[0]?.portrait))l.src=speaker;
      }
      return out;
    }
    const n=Math.max(1,Math.round(recipe.seconds*fps));
    const d={schemaVersion:2,docId:E.newId('doc'),name:recipe.name,n,fps,layers:[
      {id:1,uid:E.newId('layer'),name:'演出背景',type:'场景',src:source,a:0,b:n,fx:'',p:{},target:0,keys:[E.numKey(0)],extra:{素材绑定:'background'}},
      {id:2,uid:E.newId('layer'),name:'表演角色',type:'角色',src:speaker,a:0,b:n,fx:'',p:{},target:0,keys:[E.numKey(0,960,580)],extra:{素材绑定:'speaker'}}
    ],avoid:false};
    return stack(d,recipe,{selected:2});
  }
  MW.ShowRecipes={list:recipes,library,find:id=>recipes.find(r=>r.id===id),stack,build};
})(window.MW);
