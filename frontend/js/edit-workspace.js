/* Two editable sources, one compiler. The inactive source travels with project metadata.
 * No generated track names or effect slots are used as source identities. */
(function(MW){
  'use strict';
  const bindings=new WeakMap(),marker='\n[mw-edit-workspace-v1]\n',maxBytes=12*1024*1024;
  const clone=x=>structuredClone(x),valid=x=>x&&typeof x.rgl==='string'&&x.overrides&&typeof x.overrides==='object'&&!Array.isArray(x.overrides);
  const cleanDescribe=doc=>String(doc.meta?.describe||'');
  function state(doc=MW.S.doc){return doc&&bindings.get(doc);}
  function ensure(doc=MW.S.doc){
    let s=state(doc);if(!s&&doc){if(String(doc.meta?.describe||'').includes(marker))throw Error('独立编排数据需要先修复，请保留备份');s={active:'script',sources:{script:{rgl:doc.rgl,overrides:clone(doc.overrides||{})}},history:{}};bindings.set(doc,s);}return s;
  }
  function capture(doc,s){
    const old=s.sources[s.active]||{};
    s.sources[s.active]={...old,rgl:doc.rgl,overrides:clone(doc.overrides||{}),time:MW.S.doc===doc?MW.S.time:old.time||0,line:MW.S.doc===doc?MW.S.selection.line:old.line||0};
  }
  function encode(doc){
    if(doc===MW.S.doc)MW.Composer?.persistDraft?.();
    const s=state(doc);
    if(!s)return doc;
    if(s===state())capture(MW.S.doc,s);
    const sources=clone(s.sources);sources[s.active]={...sources[s.active],rgl:doc.rgl,overrides:clone(doc.overrides||{})};
    const payload=JSON.stringify({version:1,active:s.active,sources});
    if(new TextEncoder().encode(payload).length>maxBytes)throw Error('剧本与自由编排合计超过 12 MB，请拆分剧集后保存');
    return {...doc,meta:{...doc.meta,describe:cleanDescribe(doc)+marker+payload}};
  }
  function restore(doc){
    if(!doc||bindings.has(doc))return doc;
    const text=String(doc.meta?.describe||''),at=text.lastIndexOf(marker);
    if(at<0)return doc;
    try{
      const raw=text.slice(at+marker.length);if(new TextEncoder().encode(raw).length>maxBytes)throw Error();
      const data=JSON.parse(raw);
      if(data.version!==1||!['script','timeline'].includes(data.active)||!valid(data.sources?.script)||!valid(data.sources[data.active])||(data.sources?.timeline&&!valid(data.sources.timeline)))throw Error();
      const s={active:data.active,sources:data.sources,history:{}};
      // The outer document is authoritative for the source that was saved.
      s.sources[s.active]={...s.sources[s.active],rgl:doc.rgl,overrides:clone(doc.overrides||{})};
      doc.meta={...doc.meta,describe:text.slice(0,at)};bindings.set(doc,s);
    }catch{MW.toast?.('独立编排数据暂时无法读取，已保留原始数据，请另存备份','warn');}
    return doc;
  }
  let changing=false;
  async function switchTo(target){
    const {S}=MW,owner=S.doc;if(!owner||changing||!['script','timeline'].includes(target))return;
    if(S.ui.previewDoc||MW.Atelier?.practicing)return MW.toast('请先退出示例或练习','warn');
    changing=true;render();
    try{
      document.activeElement?.blur();MW.pause();
      if(MW.Perf?.pending)await MW.Perf.pending;
      if(MW.Composer?.pending)await MW.Composer.pending;
      if(S.doc!==owner)return;
      if((state(owner)?.active||'script')===target)return;
      const s=ensure(owner);
      MW.emit('edit-source-before');
      capture(owner,s);s.history[s.active]={undo:S.undo,redo:S.redo,refs:MW.takeLineRefs(owner)};
      if(!s.sources[target]){
        const {rgl,overrides,time,line}=s.sources[s.active];s.sources[target]={rgl,overrides:clone(overrides),time,line};
      }
      const next=s.sources[target];s.active=target;MW.restoreLineRefs(owner,s.history[target]?.refs);
      owner.rgl=next.rgl;owner.overrides=clone(next.overrides);
      S.undo=s.history[target]?.undo||[];S.redo=s.history[target]?.redo||[];
      S.time=Math.max(0,Number(next.time)||0);S.selection.line=Math.max(0,Number(next.line)||0);
      S.ui.dirty=true;S.ui.libPick=null;S.ui.selectedClip=null;
      MW.emit('edit-source');MW.emit('doc',{workspace:true,willCompile:true});MW.emit('history');MW.emit('save-state');
      await MW.compileNow();if(S.doc!==owner)return;MW.Stage?.invalidate();if(S.mode==='stage')await MW.Composer?.enter();
    }finally{changing=false;render();}
  }
  function signature(doc){const s=state(doc);if(!s)return '';return JSON.stringify([s.active,s.sources[s.active]?.draft,s.sources[s.active==='script'?'timeline':'script']]);}
  function render(){
    const bar=document.getElementById('editSourceBar');if(!bar)return;
    const s=state(),source=s?.active||'script';bar.dataset.source=source;
    const back=document.getElementById('backToScript');if(back){back.hidden=source!=='timeline';back.disabled=changing;}
    bar.querySelectorAll('[data-edit-source]').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.editSource===source));b.disabled=changing;});
    const text=bar.querySelector('[data-source-note]');if(text)text.textContent=source==='timeline'?'自由编排独立保存 · 修改不会覆盖原剧本':s?.sources.timeline?'正在编辑剧本 · 自由编排已保留':'建立自由编排后，剧本与时间轴可分别修改';
    const label=document.getElementById('tlSourceLabel');if(label)label.textContent=source==='timeline'?'自由编排':'剧本时间轴';
  }
  MW.EditWorkspace={ensure,restorePosition(doc){const s=state(doc),row=s?.sources[s.active];if(!row)return;
    MW.S.time=Math.max(0,Number(row.time)||0);MW.S.selection.line=Math.min(doc.rgl.split('\n').length,Math.max(0,Math.trunc(row.line)||0));},
    saveDraft(draft){const s=ensure();if(!s)return;const row=s.sources[s.active];if(JSON.stringify(row.draft)!==JSON.stringify(draft)){row.draft=clone(draft);MW.S.ui.dirty=true;}},get draft(){const s=state();return s?.sources[s.active]?.draft;},pack:encode,restore,switchTo,state,signature,get active(){return state()?.active||'script';},
    bindCopy(copy,from){const s=state(from);if(s)bindings.set(copy,s);},
    transport(path,body){
      if(!body?.doc)return body;
      if((path==='/api/export'&&body.format==='rgpj')||path==='/api/media/relink'||/\/api\/(?:project\/(?:save|pack)|rgpj\/save|export\/save)/.test(path))return {...body,doc:encode(body.doc)};
      return body;
    }};
  document.addEventListener('click',e=>{const b=e.target.closest('[data-edit-source]');if(b)switchTo(b.dataset.editSource).catch(e=>MW.toast(e.message,'warn'));});
  MW.on('project',()=>{restore(MW.S.doc);MW.EditWorkspace.restorePosition(MW.S.doc);});
  for(const event of ['project','doc','edit-source'])MW.on(event,render);
})(window.MW);
