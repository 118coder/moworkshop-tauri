"""Compare the old and new portable builds on one Windows worker with synthetic inputs.

No private scripts/assets. Timed sections never include assertions, hashing or test setup.
A stage event means the canvas has been updated, not that a physical display scanned out.
"""
import argparse
import json
import os
import platform
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = '443c1b3e0e0610b3b0eb8e38095b7d2dbc12a16d'

HELPERS = r'''async () => {
  try { MW.Dialogs.close(); } catch {}
  await MW.replaceProject(() => MW.api.sample());
  await MW.setMode('pro');
  const { S, Stage } = MW, sample = structuredClone(S.doc);
  const check = (ok, why) => { if (!ok) throw Error(why); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const raf = () => new Promise(r => requestAnimationFrame(r));
  async function settle() {
    await document.fonts.ready;
    for (let i=0; i<90; i++) { await raf(); if (!S.ui.compileBusy && !Stage.dirty) break; }
    check(!S.ui.compileError, S.ui.compileError);
  }
  const stats = data => {
    const d = [...data].sort((a,b) => a-b), n = d.length, pick = p => +d[Math.ceil(p*n)-1].toFixed(4);
    return { n, p50:pick(.5), p95:pick(.95), max:pick(1), over16:d.filter(x=>x>1000/60).length,
      over33:d.filter(x=>x>1000/30).length, over50:d.filter(x=>x>50).length };
  };
  const bytes = new TextEncoder();
  const hash = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    x => x.toString(16).padStart(2,'0')).join('');
  const canonical = data => JSON.stringify(data, (_,v) => v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)) : v);
  const fingerprint = data => hash(bytes.encode(canonical(data)));
  function same(a,b,path='') {
    if (a===b) return;
    if (!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b))
      throw Error(`${path}: ${String(a).slice(0,120)} != ${String(b).slice(0,120)}`);
    const ak = Object.keys(a), bk = Object.keys(b);
    check(ak.length===bk.length, path+' different fields: '+[...ak.filter(k=>!(k in b)),...bk.filter(k=>!(k in a))]);
    for (const k of ak) same(a[k],b[k],path+'.'+k);
  }
  const current = () => ({timeline:S.tl,summary:S.summary,diagnostics:S.diags});
  async function verify(label) {
    check(!S.ui.compileError && !S.ui.compileBusy, label+' pending/error '+S.ui.compileError);
    const {timeline,summary,diagnostics} = await MW.api.compile(S.doc);
    same(current(),{timeline,summary,diagnostics},label);
  }
  function script(n,roles=10) {
    const doc=structuredClone(sample), lines=Array.from({length:n}, (_,i) =>
      '[柳在宽]:脚步停在第'+String(i+1).padStart(4,'0')+'级台阶，灯光微亮甲');
    doc.rgl=lines.join('\n'); doc.overrides.lines={};
    for (let i=10; i<roles; i++) doc.chars+=`配角${i}\tdefault\tNA\tbubble_caption\tNA\t210\t0\t配角${i}\tNA\n`;
    return doc;
  }
  function mixed(n,roles) {
    const doc=script(n,roles), lines=[];
    let line;
    doc.rgl.split('\n').forEach((v,i)=>{
      if(i%50===0)lines.push('#s 第'+(i/50+1)+'章','<background>:'+(i%100?'bg_street':'bg_hall'));
      if(i===Math.floor(n/2))line=lines.length+1;
      lines.push(v+'<w2w=4>');
      if(i%10===0)lines.push('<wait>:15','# 过场提示');
      if(i%50===49)lines.push('#e');
    });
    doc.rgl=lines.join('\n');
    return {doc,line};
  }
  async function load(doc,line=1) {
    document.activeElement?.blur();
    await MW.replaceProject(async()=>({doc}));
    S.sound=false; S.ui.inspTab='content'; S.view.quality='preview';
    S.view.subtitles=S.view.grid=S.view.safe=false;
    MW.selectLine(line); await settle();
    await Promise.all(['liu-normal','cui-normal'].map(k=>Stage.compositeTools.getImage(k).img.decode()));
    check(S.tl?.segments?.length, 'empty project');
    await settle();
  }
  const cv=document.querySelector('#stageCanvas'), read=document.createElement('canvas');
  const g=read.getContext('2d',{willReadFrequently:true});
  function pixels() {
    if (read.width!==cv.width || read.height!==cv.height) { read.width=cv.width; read.height=cv.height; }
    g.drawImage(cv,0,0); return g.getImageData(0,0,cv.width,cv.height).data;
  }
  async function focusControl(selector, tab='content') {
    MW.Workbench.reveal('settings');
    S.ui.inspTab=tab; MW.emit('insp-tab'); await settle();
    const el=document.querySelector('#inspBody '+selector);
    const context=()=>JSON.stringify({tab,selector,mode:S.mode,layout:MW.Workbench.key,
      inspector:document.querySelector('#inspector').getBoundingClientRect().width,
      active:document.activeElement.tagName+'#'+document.activeElement.id});
    check(el?.getClientRects().length,'missing or hidden inspector '+context());
    el.scrollIntoView({block:'center'});el.focus();
    check(document.activeElement===el,'unable to focus '+context());
    return el;
  }
  await settle();
  window.Q={S,Stage,check,wait,raf,settle,script,mixed,load,focusControl,stats,hash,bytes,fingerprint,same,verify,current,cv,pixels};
  return {rules:MW.Rules.call('catalog').revision, batch:!!MW.Rules.batchSamples,avatar:true};
}'''

# Browser round trip: stringify, loopback HTTP, server, read body, JSON decode. Response
# bytes, reported server time and full-vs-delta are independent of the UI measurements.
WIRE = r'''async ({n,roles,delta,count=23})=>{
  const {script,check,stats,bytes,fingerprint}=Q, doc=script(n,roles), lines=doc.rgl.split('\n');
  const pos=Math.floor(n/2), client=crypto.randomUUID(), ms=[], server=[], sizes=[], kinds={};
  let base=0, full;
  for (let i=-3; i<count; ++i) {
    lines[pos]=lines[pos].slice(0,-1)+(i%2?'乙':'甲'); doc.rgl=lines.join('\n');
    const start=performance.now();
    const response=await fetch('/api/compile',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({doc,...MW.Preferences.rules(),preview:delta?{client,base}:undefined})});
    const raw=await response.text(), r=JSON.parse(raw), dt=performance.now()-start;
    check(response.ok && r.ok && (r.timeline || r.patch), 'compile failure');
    if(i===-3)full=await fingerprint({timeline:r.timeline,summary:r.summary,diagnostics:r.diagnostics});
    base=r.revision||0;
    if (i<0) continue;
    const kind=r.patch?.kind||'full'; kinds[kind]=(kinds[kind]||0)+1;
    ms.push(dt); sizes.push(bytes.encode(raw).length); server.push(r.elapsedMs);
  }
  if(delta)check(kinds.text===count,'expected one changed dialogue per edit: '+JSON.stringify(kinds));
  return {n,roles,full,kinds,ms:stats(ms),serverMs:stats(server),bytes:stats(sizes)};
}'''

INPUT = r'''async ({kind,n,roles,withScenes=false,count=21})=>{
  const {S,script,load,stats,check,verify,settle,raf}=Q;
  const {line,doc}=withScenes?Q.mixed(n,roles):{line:Math.floor(n/2)+1,doc:script(n,roles)};
  if(kind==='alpha')doc.overrides.lines[line]={alpha:100};
  if(kind==='camera')doc.overrides.lines[line]={camera:{push:1}};
  await load(doc,line);
  const selector=kind==='alpha'?'[data-live][data-bind="alpha"]'
    :kind==='camera'?'[data-cam="push"]':'textarea[data-role="dlgtext"]';
  const el=await Q.focusControl(selector,kind==='camera'?'fx':'content');
  const original=el.value, ms=[], commit=[], nextTick=[], variants={};
  for(let i=-3;i<count;++i){
    const before=S.tl, next=kind==='alpha'?String(50+Math.abs(i)%23)
      :kind==='camera'?(1.1+Math.abs(i)%20/100).toFixed(2)
      :kind==='length'?(i%2?original+'。':original):original.slice(0,-1)+(i%2?'乙':'甲');
    let started,compiledAt;
    const promise=new Promise((resolve,reject)=>{
      const offC=MW.on('compiled', change=>{
        if(S.tl===before)return; compiledAt=performance.now();
        if(i>=0){const k=change?.kind||'full';variants[k]=(variants[k]||0)+1;}
      });
      const off=MW.on('stage-drawn',()=>{
        if(!compiledAt || S.tl===before || S.ui.compileBusy)return;
        const seg=MW.segAt(S.time);
        if (seg?.line!==line || (kind==='alpha'?seg.scene.sprites[0]?.alpha!==+next
            :kind==='camera'?seg.scene.camera.push!==+next:seg.dialogue?.text!==next))return;
        const now=performance.now(); clearTimeout(timer); off(); offC(); resolve(now);
      });
      const timer=setTimeout(()=>{off();offC();const seg=MW.segAt(S.time);
        reject(Error(`${kind} stage timeout: ${S.ui.compileError} line=${seg?.line} actual=${seg?.dialogue?.text}/${seg?.scene?.sprites?.[0]?.alpha}/${seg?.scene?.camera?.push} expected=${next}`));},9000);
    });
    el.value=next; started=performance.now(); el.dispatchEvent(new Event('input',{bubbles:true}));
    const end=await promise; await raf(); const following=performance.now();
    check(el.isConnected && document.activeElement===el,kind+' input lost focus: '+document.activeElement.tagName+'#'+document.activeElement.id+' connected='+el.isConnected);
    if(i>=0){ms.push(end-started);commit.push(compiledAt-started);nextTick.push(following-started);}
  }
  await verify(kind);el.blur();await settle();
  if(withScenes&&MW.Rules.batchSamples)check(variants.text===count,'mixed scene edits recompiled '+JSON.stringify(variants));
  return {line,lines:S.tl.stmts.length,variants,ms:stats(ms),compiledMs:stats(commit),nextRafMs:stats(nextTick)};
}'''

SAMPLE = r'''async ([layers,keys])=>{
  const {stats,fingerprint,check}=Q, E=MW.SceneEngine;
  const payload={版本:2,帧率:30,
    图层:Array.from({length:layers},(_,id)=>({编号:id+1,类型:'文字',入点:0,出点:600,
      关键帧:Array.from({length:keys},(_,k)=>[Math.floor(k*599/(keys-1)),100+k+id,450+id,90+k%6,k%4,70+k%30,k%4===0?'匀速':'平滑'])}))};
  const json=JSON.stringify(payload), oldCompose='<compose>:采样测试|600|'+json;
  let line; try{E.decode(oldCompose);line=oldCompose;}catch{line='<compose>:name=采样测试,time=(0,600),data='+json;}
  const doc=E.decode(line);
  doc.avoid=false;
  for(const l of doc.layers)l.flipKeys=[{t:3,x:true},{t:43,y:true},{t:78,x:false},{t:90,y:false}];
  const run=t=>E.framePlan(doc,t).shown.map(l=>{const p=E.pose(l,t),{kid,...rest}=p;return [rest,l.flip,l.flipY];});
  const samples=[0,.01,3,6,40,43,60.1,77.9,78,88,90,101,320,555,599].map(run);
  check(samples.every(x=>x.length===layers),'layer count');
  const ms=[]; let sink=0;
  for(let i=-5;i<31;++i){
    const started=performance.now();
    for(let j=0;j<5;j++)sink+=run(((i+5)*15+j*2.75)%599)[0][0].x;
    if(i>=0)ms.push((performance.now()-started)/5);
  }
  check(sink>0,'no samples');
  return {layers,keys,poses:layers*samples.length,digest:await fingerprint(samples),ms:stats(ms)};
}'''

# All measured frames use the real stage path (ordinary quality or full). Reading
# raw pixels is confined to the comparison; playback timings are CPU submission cost.
STAGE = r'''async scenario=>{
  const {S,script,load,Stage,hash,stats,cv,pixels,check,settle}=Q, doc=script(1);
  if(scenario==='static')doc.rgl='[柳在宽]:灯还亮着，保持静止的同一幅画面。';
  if(scenario==='reveal')doc.rgl='[柳在宽]:窗外的雨声忽然停了。<w2w=4>';
  if(scenario==='motion'){doc.rgl='<background>:bg_street\n[柳在宽,崔允]:[b]雨幕中的两个人[/b]';doc.overrides.lines[2]={fx:[{kind:'rain',amount:.35}]};}
  if(scenario==='transition')doc.rgl='<background>:bg_hall\n[KP]:出发\n<background><cross=30>:bg_study\n[柳在宽]:到达';
  const line=scenario==='motion'?2:scenario==='transition'?3:1;
  await load(doc,line);const seg=MW.segmentOfLine(line);check(seg?.frames>0,'missing '+scenario+' segment');
  if(scenario==='motion')check(seg.scene.weather.rain>0&&seg.scene.sprites.length===2,'weather or actors missing');
  if(scenario==='transition')check(seg.transition.frames>0,'transition missing');
  const frames=[], ms=[];const oldStats=Stage.previewStats;
  // Synchronous loops keep the real-time clock from moving the test playhead between samples.
  for(const quality of ['preview','full']){
    S.view.quality=quality; S.view.subtitles=scenario==='motion'; Stage.invalidate(); await settle();
    S.playing=true;
    try{
      for(const offset of [0,.5,1,3.75,4,5.5,9,15,23]){
        const t=seg.start+Math.min(offset,seg.frames-1);S.time=t;
        const ok=Stage.draw(t,true);check(ok!==false,scenario+' waiting for assets');
        check(cv.width===(quality==='full'?1920:960)&&cv.height===cv.width*9/16,'resolution changed');
        frames.push({t,quality,w:cv.width,h:cv.height,pixels:pixels()});
      }
    }finally{S.playing=false;}
  }
  const digests=[];
  for(const f of frames){const {pixels,...meta}=f;digests.push({...meta,sha256:await hash(pixels)});}
  if(scenario!=='static')check(new Set(digests.filter(x=>x.quality==='preview').map(x=>x.sha256)).size>1,scenario+' unexpectedly frozen');
  S.view.quality='preview';Stage.invalidate(); await settle(); S.playing=true;
  const start=Stage.previewStats;
  try{
    for(let i=0;i<99;i++){
      const t=seg.start+(i*.5)%Math.min(65,seg.frames); S.time=t;
      const a=performance.now();Stage.draw(t,true);const b=performance.now();
      if(i>=8)ms.push(b-a);
    }
  }finally{S.playing=false;Stage.invalidate();}
  const end=Stage.previewStats;
  const reused=start?end.reused-start.reused:0,painted=start?end.painted-start.painted:99;
  if(oldStats && scenario==='static')check(reused>=95,'static fast path not exercised: '+JSON.stringify({reused,fx:seg.scene.bubbles[0]?.effect,am:seg.amTransition,bb:seg.bbTransition,bg:seg.scene.background,cues:seg.cues}));
  if(scenario==='motion'||scenario==='transition')check(reused===0,scenario+' animation wrongly skipped');
  return {digests,painted,reused,reusedBackgrounds:start?end.reusedBackgrounds-start.reusedBackgrounds:0,submitMs:stats(ms)};
}'''

CLOCK = r'''async motion=>{
  const {S,script,load,stats,check,raf}=Q, doc=script(1);
  if(motion){doc.rgl='<background>:bg_street\n'+doc.rgl;doc.overrides.lines[2]={fx:[{kind:'rain',amount:.35}]};}
  const line=motion?2:1;doc.overrides.lines[line]={...(doc.overrides.lines[line]||{}),duration:900};await load(doc,line);
  const gaps=[], first=S.time;let last;
  MW.play();
  try {
    for(let i=0;i<100;i++){
      const now=await raf();if(i>=10)gaps.push(now-last);last=now;
    }
  }finally{MW.pause();}
  check(S.time>first,'clock stopped');
  return {hz:+(gaps.length*1000/gaps.reduce((a,b)=>a+b)).toFixed(2),rafMs:stats(gaps)};
}'''

INTEGRITY = r'''async () => {
  const {S,script,load,check,verify,settle,wait,same}=Q;
  await load(script(16),1);
  const cases=[];
  async function test(name,change){
    change(S.doc); await MW.compileNow(); await verify(name); cases.push(name);
  }
  for(const [i,v] of ['初始','甲乙','甲加长一整句','[b]甲乙[/b]','[b]乙甲[/b]','一','多^行', '台词<all=0>','注释'].entries()){
    await test('dialog-'+i,d=>{const a=d.rgl.split('\n');a[3]='[柳在宽]:'+v;d.rgl=a.join('\n');});
  }
  await test('same',()=>{});
  await test('alpha',d=>d.overrides.lines[4]={alpha:49});
  await test('camera',d=>d.overrides.lines[4].camera={push:1.23,shake:2,panX:9,panY:-6});
  await test('fx',d=>d.overrides.lines[4].fx=[{kind:'rain',amount:.45},{kind:'dim',amount:.5},{kind:'flash',amount:.65},{kind:'grade',color:'cold'}]);
  await test('later-look',d=>d.overrides.lines[8]={camera:{push:1.12},fx:[{kind:'glitch',amount:.7}]});
  await test('remove-look',d=>delete d.overrides.lines[4].camera);
  await test('remove-later',d=>delete d.overrides.lines[8]);
  await test('restore-fx',d=>delete d.overrides.lines[4].fx);
  await test('invisible',d=>d.overrides.lines[4].alpha=0);
  await test('default-alpha',d=>delete d.overrides.lines[4].alpha);
  await test('hidden',d=>d.overrides.lines[4].hidden=true);
  await test('duration',d=>d.overrides.lines[4]={duration:27});
  await test('clear',d=>d.overrides.lines={});
  for(const [i,rgl] of [
    '[KP]:停留\n<wait>:18\n[KP]:下一句', '[KP]:改变\n<wait>:18\n[KP]:下一句',
    '[KP]:出发\n<at>:time=(5,5)\n<fx:fx.shockwave>:time=(0,10)\n[KP]:抵达',
    '[KP]:返回\n<at>:time=(5,5)\n<fx:fx.shockwave>:time=(0,10)\n[KP]:抵达',
    '[柳在宽]:登场\n<table:柳在宽.Animation>:NA\n[柳在宽]:离场',
    '[柳在宽]:登场\n<table:柳在宽.Animation>:NA\n[柳在宽]:归来',
    '[未登记]:测试\n<坏指令>:错误','[KP]:恢复\n[柳在宽]:测试',
    '[KP]:换行\r\n[柳在宽]:测试\r\n','[KP]:空行\r\n[柳在宽]:测试\r\n',
    '[KP]:一\n[KP]:一\n[KP]:一','[KP]:一\n[KP]:二\n[KP]:一',
    '[KP]:声音{音效_门;3}\n[柳在宽]:离开', '[KP]:响动{音效_门;3}\n[柳在宽]:离开',
    '[KP]:重复\n[KP]:一\n[KP]:二','[KP]:重复','', '[柳在宽,崔允]:短句\n[KP]:下一行',
    '[柳在宽,崔允]:换字\n[KP]:下一行'].entries())await test('timeline-'+i,d=>{d.rgl=rgl;});
  await test('rate',d=>d.config.frameRate=24);
  await test('char-table',d=>d.chars=d.chars.replace('205','135'));
  await test('media',d=>d.media=d.media.replace('820,318','920,318'));
  await test('chat',d=>{
    d.media+=`\n主文本 = Text(fontsize=30,line_limit=20)
头文本 = Text(fontsize=20,line_limit=20)
甲泡 = Bubble(filepath='empty',Main_Text='$主文本',Header_Text='$头文本',pos=(0,0),mt_pos=(10,10),ht_pos=(10,10),ht_target='显示名')
乙泡 = Bubble(filepath='empty',Main_Text='$主文本',Header_Text='$头文本',pos=(0,0),mt_pos=(10,10),ht_pos=(10,10),ht_target='显示名')
左窗 = ChatWindow(filepath='empty',sub_key=['甲','乙'],sub_Bubble=['$甲泡','$乙泡'],sub_Anime=[None,None],sub_align=['left','right'],pos=(80,40),sub_pos=(20,80),sub_end=(420,520),am_left=0,am_right=420,sub_distance=12)\n`;
    d.rgl='<bubble>:左窗("甲#主持","第一句")\n<bubble>:左窗("乙#乙角色","第二句")\n<wait>:18';
  });
  check(S.tl.chatWindows.some(w=>w.messages.length===2),'chat history missing');
  await test('chat-edit',d=>d.rgl=d.rgl.replace('第一句','改内容'));
  check(S.tl.chatWindows.some(w=>w.messages[0]?.bubble.text==='改内容'),'stale chat');
  await test('chat-clear',d=>d.rgl+='\n<clear>:左窗\n<wait>:8');
  const scene=Q.mixed(60,10);await load(scene.doc,scene.line);
  const view=()=>({
    cards:[...document.querySelectorAll('#scriptList .srow')].map(e=>[e.dataset.line,e.querySelector('.srow-text')?.textContent,e.querySelector('.mw-card-time')?.textContent]),
    count:document.querySelector('#scriptCount').textContent,
    clips:[...document.querySelectorAll('#tlLanes .clip')].map(e=>[e.closest('[data-lane]')?.dataset.lane,e.dataset.line,e.title,e.textContent.trim(),e.style.left,e.style.width]),
    labels:[...document.querySelectorAll('#tlGutter .lane-label')].map(el=>el.textContent),
    chapters:[...document.querySelectorAll('#tlRuler .chapter-span')].map(e=>[e.textContent,e.style.left,e.style.width])});
  for(const [i,change] of [
      d=>d.rgl=d.rgl.replace('0031级','0031级多走了一段'),
      d=>d.rgl=d.rgl.replace('多走了一段','少'),
      d=>d.rgl=d.rgl.replace('少台阶','回台阶'),
      d=>d.overrides.lines[scene.line]={camera:{push:1.18},fx:[{kind:'rain',amount:.7}]},
      d=>d.rgl=d.rgl.replace('0031级','0031级再走半步'),
      d=>d.overrides.lines[scene.line].fx[0].amount=0,
      d=>d.rgl=d.rgl.replace('再走半步',''),
      d=>d.overrides.lines[scene.line+3]={alpha:73},
      d=>d.overrides.lines[scene.line+3].alpha=0,
      d=>delete d.overrides.lines[scene.line+3],
    ].entries()){
    await test('mixed-view-'+i,change);await settle();const delta=view();
    MW.Timeline.render();MW.Editor.render();await settle();same(delta,view(),'ui-'+i);
  }
  await load(script(6),1);
  const initial=S.doc.rgl, el=await Q.focusControl('[data-role="dlgtext"]');
  el.value='未确认';el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));await wait(35);
  check(S.doc.rgl===initial,'IME intermediate committed');
  el.value='已确认';el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
  await settle();check(S.tl.segments[0].dialogue.text==='已确认','IME final missing');el.blur();await settle();
  MW.undo();await settle();check(S.doc.rgl===initial,'text undo');await verify('undo');
  MW.redo();await settle();await verify('redo');
  await load(script(6),1);
  const slider=await Q.focusControl('[data-live][data-bind="alpha"]'), before=S.undo.length;
  for(const x of [90,75,48,25]){slider.value=x;slider.dispatchEvent(new Event('input',{bubbles:true}));}
  slider.dispatchEvent(new Event('change',{bubbles:true}));slider.blur();await settle();
  check(S.undo.length===before+1 && MW.getOv(1).alpha===25 && S.tl.segments[0].scene.sprites[0].alpha===25,'range transaction');
  MW.undo();await settle();check(MW.getOv(1).alpha==null,'range undo failed');await verify('range-undo');
  const client=crypto.randomUUID();const a=await MW.api.compile(S.doc,{client,base:0});
  const b=await MW.api.compile(S.doc,{client,base:a.revision+1234});
  const c=await MW.api.compile(S.doc,{client:crypto.randomUUID(),base:b.revision});
  check(a.revision && b.timeline && !b.patch && c.timeline && !c.patch,'bad base did not resync');
  await test('client-resync',d=>d.rgl=d.rgl.replace('微亮甲','微亮乙'));
  const compile=MW.api.compile, published=[];let calls=0,active=0,peak=0,ready;
  const dispatched=new Promise(r=>ready=r);
  MW.api.compile=async(...a)=>{calls++;peak=Math.max(peak,++active);
    try{const pending=compile(...a);if(calls===1){ready();await wait(100);}return await pending;}finally{active--;}};
  const off=MW.on('compiled',()=>published.push(S.tl.segments[0].dialogue.text));
  const edit=x=>{S.doc.rgl='[柳在宽]:编辑'+x+'\n[KP]:下一句';return MW.compileNow();};
  try{
    const jobs=[edit('起始')];await dispatched;
    for(let i=0;i<50;i++)jobs.push(edit(i));await Promise.all(jobs);
  }finally{off();MW.api.compile=compile;}
  check(peak===1 && calls===2 && published.join()==='编辑49','stale results '+JSON.stringify({peak,calls,published}));
  await verify('rapid');
  // A late response from a project being closed must never replace the next project's frame.
  let entered;const enteredP=new Promise(r=>entered=r);
  MW.api.compile=async(...args)=>{const sent=compile(...args);entered();await wait(65);return sent;};
  try{const pending=edit('旧工程');await enteredP;await load(script(8),1);await pending;}
  finally{MW.api.compile=compile;}
  check(S.tl.segments.length===8 && !S.doc.rgl.includes('旧工程'),'project race');await verify('project-switch');
  return {cases,ime:true,undo:true,rangeUndo:true,resync:true,projectSwitch:true,burst:{edits:51,peak,calls,published}};
}'''

PENDING = r'''async () => {
  const {S,Stage,script,load,check,wait,pixels,hash,verify,settle}=Q;
  await load(script(3),1);
  const start=await hash(pixels()), stats=Stage.previewStats;
  const proto=HTMLImageElement.prototype, desc=Object.getOwnPropertyDescriptor(proto,'src');
  const blocked=[]; let published=0;
  const img=document.createElement('canvas'); img.width=1920;img.height=1080;
  const g=img.getContext('2d');g.fillStyle='#36753B';g.fillRect(0,0,img.width,img.height);
  const replacement=img.toDataURL();
  Object.defineProperty(proto,'src',{...desc,set(v){
    if(String(v).includes('qa-deferred.png'))blocked.push(this);
    else desc.set.call(this,v);
  }});
  let off;
  try {
    S.doc.media+="\n延迟图 = Background(filepath='qa-deferred.png',pos=(0,0))\n";
    S.doc.rgl='<background>:延迟图\n[柳在宽]:第一版';await MW.compileNow();MW.selectLine(2);
    off=MW.on('stage-drawn',()=>published++);
    check(Stage.draw(S.time)===false,'incomplete frame published');
    S.doc.rgl=S.doc.rgl.replace('第一版','最终版');await MW.compileNow();await wait(110);
    check(blocked.length && !published && await hash(pixels())===start,'visible stage changed before image was available');
  }finally{
    off?.();Object.defineProperty(proto,'src',desc);for(const el of blocked)desc.set.call(el,replacement);
  }
  for(let i=0;i<120&&Stage.previewStats.painted===stats.painted;i++)await wait(20);
  await settle();const end=await hash(pixels()), held=Stage.previewStats.held-stats.held;
  const p=pixels();check(held>0 && start!==end && p[0]===54 && p[1]===117 && p[2]===59 && S.tl.segments.at(-1).dialogue.text==='最终版','latest complete picture not shown');
  await verify('delayed asset');
  return {held,partialPublishes:published,previous:start,final:end,latest:true};
}'''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--old', required=True)
    ap.add_argument('--new', required=True)
    ap.add_argument('--out', type=Path, required=True)
    args = ap.parse_args()
    report = dict(baseline=BASE, commit=os.environ.get('GITHUB_SHA'), os=platform.platform(), results={})
    args.out.mkdir(parents=True, exist_ok=True)
    failures = []

    def save():
        (args.out / 'preview.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), 'utf-8')

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='msedge', headless=True)
        report['edge'] = browser.version
        for version, url in [('old', args.old), ('new', args.new)]:
            is_new = version == 'new'
            page = browser.new_page(viewport=dict(width=1440, height=900), device_scale_factor=1)
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)[:450]))
            page.on('console', lambda m: errors.append(m.text[:450]) if m.type == 'error' and m.text.startswith('[event]') else None)
            page.add_init_script("localStorage.setItem('mw.tourDone','1');localStorage.setItem('mw.autosave','off');localStorage.setItem('mw.sound','0')")
            page.goto(url+'?mode=pro', wait_until='networkidle')
            page.wait_for_selector('#coordsBtn')
            row = report['results'][version] = {}
            row['setup'] = page.evaluate(HELPERS)
            assert row['setup']['batch'] == is_new, row['setup']

            def measure(label, fn, data=None):
                try:
                    res = page.evaluate(fn, data)
                    row[label] = res
                    info = {k: v for k, v in res.items() if k not in ['digests', 'cases']}
                    print(version, label, json.dumps(info, ensure_ascii=False), flush=True)
                except Exception as exc:
                    failures.append(f'{version}/{label}: {str(exc)[:1300]}')
                    print('::error::'+failures[-1], flush=True)
                save()

            for n, roles in [(300, 110), (1000, 310)]:
                measure(f'wire{n}', WIRE, dict(n=n, roles=roles, delta=is_new))
                if is_new:
                    measure(f'full{n}', WIRE, dict(n=n, roles=roles, delta=False))
            for layers, keys in [(10, 2), (16, 16), (24, 60), (32, 120)]:
                measure(f'wasm{layers}x{keys}', SAMPLE, [layers, keys])
            for scenario in ['static', 'reveal', 'motion', 'transition']:
                measure(scenario, STAGE, scenario)
            for motion in [False, True]:
                measure('clockMotion' if motion else 'clockStatic', CLOCK, motion)
            for kind in ['text', 'length', 'alpha', 'camera']:
                measure(kind, INPUT, dict(kind=kind, n=300, roles=110))
            measure('mixedLength', INPUT, dict(kind='length', n=300, roles=110, withScenes=True))
            measure('length1000', INPUT, dict(kind='length', n=1000, roles=310))
            if is_new:
                measure('integrity', INTEGRITY)
                measure('pending', PENDING)
            if errors:
                failures.append(f'{version} page errors: {errors[:5]}')
            page.close()
        browser.close()
    old, new = report['results'].values()
    pairs = 0
    for name, before in old.items():
        after = new.get(name, {})
        for field in ['full', 'digest', 'digests']:
            if field not in before:
                continue
            if before[field] != after.get(field):
                failures.append(f'{name}: non-identical {field}')
            elif field == 'digests':
                pairs += len(before[field])
        if 'ms' in before and 'ms' in after and after['ms']['p50']:
            print(name, 'median speedup', round(before['ms']['p50']/after['ms']['p50'], 2), flush=True)
    report.update(identicalPixelPairs=pairs, failures=failures)
    save()
    assert pairs == 72 and not failures, failures
    print(f'PASS: {pairs} RGBA-identical frames; live edits, full builds and WASM agree', flush=True)


if __name__ == '__main__':
    main()
