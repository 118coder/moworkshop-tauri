/* 演出台：独立草稿 → 存模板 / 插入或更新单个剧本实例。操作历史不与剧本混用。 */
(function(MW){
  'use strict';
  const E=MW.SceneEngine, {esc,clamp,S,icon}=MW, A=MW.Stage.compositeTools;
  const root=document.getElementById('composer'), $=s=>root.querySelector(s);
  const Scrub=MW.Features?.Composer?.ScrubNumber;
  const AePanels=MW.Features?.Composer?.AePanels;
  const StageHub=MW.Features?.Composer?.StageHub;
  const RackHall=MW.Features?.Composer?.RackHall;
  let tplTab='all', tplSysGroup='all', tplQuery='';
  const compTabs=MW.Features?.Composer?.createCompTabs?MW.Features.Composer.createCompTabs({esc,icon}):null;
  const aeTools=MW.Features?.Composer?.createAeToolstrip?MW.Features.Composer.createAeToolstrip({esc,icon,onTool(){aeTools.syncViewport(root);},onOverlay(){aeTools.syncViewport(root);},onAction(cmd){run(cmd);}}):null;
  const aeGraph=MW.Features?.Composer?.createAeGraphEditor?MW.Features.Composer.createAeGraphEditor({esc,E,PT:MW.Features?.Scene?.PropTracks,getDefs:()=>defs,getLocalEffects:id=>localEffects(id),getWorkArea:d=>aeOps?.getWorkArea(d),remember,onSeek(t){seek(t,false);},onRefresh(){renderGraph();},onChange(){render();}}):null;
  const aeOps=MW.Features?.Composer?.createAeTimelineOps?MW.Features.Composer.createAeTimelineOps({E,PT:MW.Features?.Scene?.PropTracks,clamp,esc}):null;
  let aeFxPanel=null, aeMenu=null;
  const tplPreview=MW.Features?.Composer?.createTemplatePreview?MW.Features.Composer.createTemplatePreview({esc,icon,E,sources,isSlot:l=>MW.Containers.isSlot(l),Scrub,onApply(customDoc,meta){
    stop();replace(customDoc,meta&&meta.mode==='open'&&!meta.builtIn?(meta.id||''):'');
    page='edit';group='效果预设';inspTab='fx';render();
    MW.toast(`已载入模板「${meta?.name||customDoc.name}」`,'ok',2200);
  },onLayerCommit(updated){
    if(!doc||!updated)return;
    const idx=doc.layers.findIndex(x=>x.id===updated.id);
    if(idx<0)return;
    stop();remember();doc.layers[idx]=updated;selected=updated.id;render();
    MW.toast(`已替换「${updated.name}」素材与位置参数`,'ok',1800);
  }}):null;
  const layerGroups=MW.Features?.Composer?.createLayerGroups?MW.Features.Composer.createLayerGroups({esc,icon,E}):null;
  const fxConsole=MW.Features?.Composer?.createFxConsole?MW.Features.Composer.createFxConsole({
    esc,icon,getCatalog:()=>cat,getMotionPresets:()=>AePanels?.motionPresets||[],getUserPresets:()=>aeFxPanel?.userPresets()||[],
    getTarget:()=>{const cur=current();if(cur&&cur.type!=='效果'&&cur.type!=='音效')return cur;if(cur?.type==='效果'&&cur.target)return doc?.layers.find(x=>x.id===cur.target)||null;return doc?onStage().find(x=>!['效果','音效'].includes(x.type)&&!x.lock)||null:null;},
    onApply(entry){
      if(!doc||!entry)return;
      if(entry.kind==='adjustLayer')return run('adjustLayer');
      if(entry.kind==='memoryStack')return run('memoryStack');
      if(entry.kind==='motion')return run('motionPreset:'+entry.id.replace(/^motion\./,''));
      if(entry.kind==='mine')return run('mine:'+entry.idx);
      if(entry.kind==='userPreset')return run('userPreset:'+entry.presetId);
      if(entry.kind==='color'){
        const cur=current();
        const owner=(cur&&cur.type!=='效果'&&cur.type!=='音效')?cur:(cur?.type==='效果'&&cur.target?doc.layers.find(x=>x.id===cur.target):null)||onStage().find(x=>!['效果','音效'].includes(x.type)&&!x.lock);
        if(!owner||owner.lock)throw Error('请先选中一个未锁定的角色/背景/视频图层');
        selected=owner.id;selectedIds=new Set([owner.id]);
        return run('adjust:'+entry.id);
      }
      return run('fx:'+entry.id);
    },
  }):null;
  aeFxPanel=MW.Features?.Composer?.createAeEffectsPanel?MW.Features.Composer.createAeEffectsPanel({
    esc,icon,getCatalog:()=>cat,getMotionPresets:()=>AePanels?.motionPresets||[],
    initials:s=>fxConsole?.initials?fxConsole.initials(s):String(s||'').toLowerCase(),
  }):null;
  aeMenu=MW.Features?.Composer?.createAeMenubar?MW.Features.Composer.createAeMenubar({
    esc,getDoc:()=>doc,getCatalog:()=>cat,
    getUserPresets:()=>aeFxPanel?.userPresets()||[],
    getMotionPresets:()=>AePanels?.motionPresets||[],
    onApplyUserPreset:id=>run('userPreset:'+id),
    onCmd:c=>run(c),
    getState:()=>{
      const cur=current(),owner=cur?.type==='效果'?(doc?.layers.find(x=>x.id===cur.target)||cur):cur;
      const tNow=doc?now():0;
      return {
        page,layer:cur,canUndo:!!undoStack.length,canRedo:!!redoStack.length,
        canSplit:!!(cur&&!cur.lock&&cur.type!=='组合'&&tNow>cur.a&&tNow<cur.b-1),
        hasCopiedKey:!!copiedKey,hasCopiedFx:!!copiedFx,
        fxCount:owner?localEffects(owner.id).length:0,
        workArea:aeOps?.getWorkArea(doc),
        overlays:aeTools?.overlays()||{},
        ghost:false,timeFmt,previewRes,playSpeed,showShy,
        tlFiltered:!!(tlFilter.trim()||tlCat!=='all'),
        selectedTemplate,linked:!!instance,
      };
    },
    onApplyCompSettings(cfg){
      if(!doc||!cfg)return;
      stop();remember();
      doc.name=cfg.name||doc.name;
      doc.avoid=cfg.avoid;
      if(cfg.workArea)aeOps?.setWorkArea(doc,cfg.workArea.in,cfg.workArea.out);
      else aeOps?.setWorkArea(doc,null,null);
      if(cfg.frames&&cfg.frames!==doc.n){render();motion.resize(cfg.frames);return;}
      render();MW.toast('已更新合成设置','ok',1500);
    },
  }):null;
  let binDragActive=false, fxDragMeta=null, dragGhostEl=null, lastClipTap={id:0,t:0,x:0,y:0}, compScope=0, selectedIds=new Set();
  function syncSelIds(){if(selected&&!selectedIds.has(selected)){selectedIds.clear();selectedIds.add(selected);}for(const id of [...selectedIds])if(!doc?.layers.some(x=>x.id===id))selectedIds.delete(id);}
  function pickedIds(fallbackId){syncSelIds();if(fallbackId&&!selectedIds.has(fallbackId))return [fallbackId];return selectedIds.size?[...selectedIds]:(fallbackId?[fallbackId]:(selected?[selected]:[]));}
  function visibleDisplayOrder(){const shown=onStage(),byId=new Map(shown.map(x=>[x.id,x]));const isFoldedFx=l=>!showFxRows&&l.type==='效果'&&l.target>0&&String(l.fx||'').startsWith('color.');const parentOf=l=>(byId.get(l?.target)??l)?.parent||0;const rows=shown.filter(l=>parentOf(l)===compScope&&!isFoldedFx(l)).slice().reverse();return layerGroups?layerGroups.arrangeRows(rows,doc).filter(r=>r.kind==='layer').map(r=>r.layer.id):rows.map(r=>r.id);}
  let tplHoverRaf=0, tplHoverCard=null, tplRepaintTimer=0;
  const tplDocCache=new Map();
  function removeDragGhost(){if(dragGhostEl){dragGhostEl.remove();dragGhostEl=null;}}
  function makeDragGhost(badge,name,isGlobal){
    removeDragGhost();
    const el=document.createElement('div');
    el.className='cm-drag-ghost'+(isGlobal?' is-global':'');
    el.innerHTML=`<em>${esc(badge||'fx')}</em><span>${esc(name||'效果')}</span>`;
    document.body.appendChild(el);
    dragGhostEl=el;
    return el;
  }
  function clearDropHints(){
    root.classList.remove('cm-fx-dragging');
    root.querySelectorAll('.cm-drop-hover,.cm-drop-above,.cm-drop-below,.cm-drop-middle,.cm-fx-drop-target,.cm-fx-drop-blocked,.cm-has-fx-target').forEach(x=>{
      x.classList.remove('cm-drop-hover','cm-drop-above','cm-drop-below','cm-drop-middle','cm-fx-drop-target','cm-fx-drop-blocked','cm-has-fx-target');
      x.style.removeProperty('--drop-x');
    });
    root.querySelectorAll('.cm-fx-drop-pill').forEach(el=>el.remove());
  }
  function setDropPill(host,text,kind='ok'){
    if(!host)return;
    const pill=document.createElement('span');
    pill.className='cm-fx-drop-pill is-'+kind;
    pill.textContent=text;
    host.appendChild(pill);
  }
  function stopTplHover(){
    if(tplHoverRaf){cancelAnimationFrame(tplHoverRaf);tplHoverRaf=0;}
    if(tplHoverCard){
      const cv=tplHoverCard.querySelector('canvas[data-tpl-idx]');
      const bar=tplHoverCard.querySelector('.cm-tpl-play-bar i');
      if(bar)bar.style.width='0%';
      if(cv)paintSingleTplCanvas(cv,0.45);
      tplHoverCard=null;
    }
  }
  function getTplDoc(item){
    if(!item||!item.line)return null;
    const key=(item.id||item.name||'')+'|'+item.line.length+'|'+item.line.slice(0,32);
    if(tplDocCache.has(key))return tplDocCache.get(key);
    let d=null;
    try{d=E.decode(item.line);}catch{d=null;}
    if(tplDocCache.size>64)tplDocCache.clear();
    tplDocCache.set(key,d);
    return d;
  }
  let tplFullCv=null, tplFullCtx=null;
  function paintSingleTplCanvas(cv,norm=0.45){
    const idx=+cv.dataset.tplIdx,item=templates[idx];
    const d=getTplDoc(item);
    const g=cv.getContext('2d');if(!g)return;
    const cw=cv.width,ch=cv.height;
    g.save();g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,cw,ch);
    if(!d){g.restore();return;}
    const f=clamp(Math.round(Math.max(0,d.n-1)*norm),0,Math.max(0,d.n-1));
    try{
      if(!tplFullCv){
        tplFullCv=document.createElement('canvas');
        tplFullCv.width=1920;tplFullCv.height=1080;
        tplFullCtx=tplFullCv.getContext('2d');
      }
      if(tplFullCtx){
        E.render(tplFullCtx,d,f,false,'tpl-thumb');
        g.drawImage(tplFullCv,0,0,1920,1080,0,0,cw,ch);
      }
    }catch(_){}
    g.restore();
  }
  function paintTemplateCards(host){
    if(!host)return;
    host.querySelectorAll('canvas[data-tpl-idx]').forEach(cv=>paintSingleTplCanvas(cv,0.45));
    clearTimeout(tplRepaintTimer);
    tplRepaintTimer=setTimeout(()=>{
      if(active&&page==='templates'&&host.isConnected){
        host.querySelectorAll('canvas[data-tpl-idx]').forEach(cv=>{
          if(tplHoverCard&&tplHoverCard.contains(cv))return;
          paintSingleTplCanvas(cv,0.45);
        });
      }
    },420);
  }
  function startTplHover(card){
    if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
    stopTplHover();
    const cv=card.querySelector('canvas[data-tpl-idx]');
    if(!cv)return;
    const item=templates[+cv.dataset.tplIdx],d=getTplDoc(item);
    if(!d||d.n<2)return;
    tplHoverCard=card;
    const bar=card.querySelector('.cm-tpl-play-bar i');
    const durMs=Math.max(800,Math.min(6000,(d.n/(d.fps||30))*1000));
    const t0=performance.now();
    let lastDraw=0;
    const tick=now=>{
      if(tplHoverCard!==card||!active||page!=='templates'||!cv.isConnected){stopTplHover();return;}
      if(now-lastDraw>=40){
        lastDraw=now;
        const p=((now-t0)%durMs)/durMs;
        paintSingleTplCanvas(cv,p);
        if(bar)bar.style.width=(p*100).toFixed(1)+'%';
      }
      tplHoverRaf=requestAnimationFrame(tick);
    };
    tplHoverRaf=requestAnimationFrame(tick);
  }
  function insertAtPlacement(type,placement,opt={}){
    const targetId=placement?.targetId||0,zone=placement?.zone||'below',at=placement?.frame!=null?E.frame(placement.frame,doc.n):now();
    stop();remember();
    let made;
    if(type==='调整图层'){
      if(doc.layers.length>=256)throw Error('单个模板最多 256 层');
      made=make(doc,'效果','',0,doc.n,'adjust.layer','调整图层');
      made.fx='adjust.layer';made.target=0;made.p={};made.keys=[E.numKey(0)];
    }else if(type==='纯色图层'){
      if(doc.layers.length>=256)throw Error('单个模板最多 256 层');
      made=make(doc,'场景','#ffffff',0,doc.n,'',nextSolidName());
      made.extra={...(made.extra||{}),isSolid:true};made.keys=[E.numKey(0,960,540,100,0,100)];
      doc.layers.splice(doc.layers.indexOf(made),1);doc.layers.push(made);
    }else if(type==='空对象'){
      if(doc.layers.length>=256)throw Error('单个模板最多 256 层');
      made=make(doc,'组合','',0,doc.n,'',nextNullName());
      made.extra={...(made.extra||{}),nullObject:true};made.keys=[E.numKey(0,960,540,100,0,100)];
    }else{
      const dur=type==='视频'?Math.round(.7*doc.fps):0,b=dur?Math.min(doc.n,at+dur):doc.n;
      const src=opt.src||(type==='视频'?builtInVideo:type==='场景'?'bg:street':type==='文字'?'在这里写文字':'');
      made=make(doc,type,src,at,b,type==='文字'?'text.title':'',opt.name||'');
      made.off=false;made.extra=made.extra||{};made.extra.isContainer=true;
    }
    if(targetId){
      const ti=doc.layers.findIndex(x=>x.id===targetId);
      const mi=doc.layers.indexOf(made);
      if(ti>=0&&mi>=0){
        doc.layers.splice(mi,1);
        const nt=doc.layers.findIndex(x=>x.id===targetId);
        // 时间轴显示倒序：'above' 插到目标之后（更高渲染层），'below' 插到目标之前（更低渲染层）
        const ins=zone==='above'?nt+1:nt;
        doc.layers.splice(clamp(ins,0,doc.layers.length),0,made);
      }
    }
    selected=made.id;selectedIds=new Set([made.id]);if(zone==='middle'&&!['调整图层','纯色图层','空对象'].includes(type))head=at;
    render();
    const posTxt=zone==='above'?'上方':zone==='middle'?'中间':'下方';
    MW.toast(`已插入「${made.name}」到时间轴${targetId?posTxt:''}（双击片段可选素材）`,'ok',2000);
  }
  let showFxRows=false, binFilter='', mediaBin=null;
  let timeFmt='sec', previewRes=1, playSpeed=1, showShy=true, tlFilter='', tlCat='all', copiedFx=null, selectedPropKeys=new Set();
  try{timeFmt=localStorage.getItem('mw.ae.timeFmt')||'sec';previewRes=Number(localStorage.getItem('mw.ae.previewRes'))||1;playSpeed=Number(localStorage.getItem('mw.ae.playSpeed'))||1;}catch{}
  if(!['sec','tc','frame'].includes(timeFmt))timeFmt='sec';
  if(![1,0.5,0.25].includes(previewRes))previewRes=1;
  if(![0.25,0.5,1,2].includes(playSpeed))playSpeed=1;
  let previewBuf=null, previewBufCtx=null;
  function fmtTime(f){return aeOps?aeOps.formatTime(f,doc?.fps||30,timeFmt):`${((f||0)/(doc?.fps||30)).toFixed(2)}s`;}
  function applyFxEntryToLayer(rawId,targetLayer){
    const id=String(rawId||'');if(!id||!doc)return;
    const isColor=!!MW.Cine?.adjustments?.has(id)||id.startsWith('color.');
    if(targetLayer&&!targetLayer.lock&&!['效果','音效'].includes(targetLayer.type)){
      selected=targetLayer.id;selectedIds=new Set([targetLayer.id]);
      if(isColor)return run('adjust:'+id);
    }
    return run('fx:'+id);
  }
  function applyUserPreset(presetId,targetLayer){
    const preset=aeFxPanel?.getPreset(presetId);if(!preset||!doc)return;
    const target=(targetLayer&&!targetLayer.lock?targetLayer:null)||current();
    if(!target||target.lock)throw Error('请先选中一个未锁定的目标图层');
    stop();remember();
    if(preset.hasAnim&&Array.isArray(preset.keys)&&preset.keys.length){
      target.keys=structuredClone(preset.keys).map(k=>({...k,t:clamp(Math.round(k.t),target.a,Math.max(target.a,target.b-1)),kid:E.newId('key')}));
    }
    if(preset.hasAnim&&preset.animTracks){
      target.extra=target.extra||{};target.extra.animTracks=structuredClone(preset.animTracks);
    }
    for(const fxRaw of preset.effects||[]){
      if(doc.layers.length>=256)break;
      const fx=make(doc,'效果','',target.a,target.b,fxRaw.fx,fxRaw.name);
      fx.target=target.id;fx.p=structuredClone(fxRaw.p||{});fx.hidden=!!fxRaw.hidden;
      fx.keys=Array.isArray(fxRaw.keys)&&fxRaw.keys.length?structuredClone(fxRaw.keys):[E.numKey(target.a)];
      if(fxRaw.extra)fx.extra=structuredClone(fxRaw.extra);
    }
    selected=target.id;selectedIds=new Set([target.id]);inspTab='fx';
    render();MW.toast(`已应用动画预设「${preset.name}」`,'ok',1800);
  }
  function exportCurrentFramePng(){
    if(!doc)return;
    const cv=document.createElement('canvas');cv.width=1920;cv.height=1080;
    E.render(cv.getContext('2d'),doc,head,false);
    cv.toBlob(blob=>{
      if(!blob)return MW.toast('导出 PNG 失败','warn');
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);
      a.download=`${(doc.name||'frame').replace(/[\\/:*?"<>|]/g,'_')}_f${now()}.png`;
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
      MW.toast(`已导出第 ${now()} 帧 PNG`,'ok',1500);
    },'image/png');
  }
  function nextSolidName(){let i=1;while(doc.layers.some(l=>l.name===`纯色图层 ${i}`))i++;return `纯色图层 ${i}`;}
  function nextNullName(){let i=1;while(doc.layers.some(l=>l.name===`空对象 ${i}`))i++;return `空对象 ${i}`;}
  function openTemplatePreview(item,mode='reuse'){
    if(!item||!tplPreview){if(item){stop();replace(fromTemplate(item),mode==='open'&&!item.builtIn?(item.id||''):'');render();}return;}
    stop();tplPreview.open(fromTemplate(item),{id:item.id||'',name:item.name||'未命名模板',builtIn:!!item.builtIn,mode});
  }
  function renderToolstrip(){const bar=$('#cmToolStrip');if(!bar||!aeTools||!doc)return;bar.innerHTML=aeTools.html({name:doc.name,res:'1920×1080',fps:doc.fps,dur:displayTime(doc.n)+'s',layers:onStage().length});aeTools.syncViewport(root);}
  function renderGraph(){const pane=$('#cmGraphPane'),btnG=$('#cmGraphBtn');if(btnG)btnG.classList.toggle('on',!!aeGraph?.isOpen());if(pane&&aeGraph){aeGraph.render(pane,doc,current(),now());$('#cmTracks')?.classList.toggle('cm-graph-dim',aeGraph.isOpen());}}
  const ico={组合:'boxes',场景:'image',角色:'user',常驻立绘:'pin',视频:'film',音效:'audio-lines',文字:'text',效果:'sparkle'};
  const isSolidLayer=l=>l?.type==='场景'&&/^#[0-9a-f]{6}$/i.test(String(l.src||''));
  // 翻转收口为「预设效果」：不再散落在图层按钮上，统一作为独立效果图层（type='效果'）挂到时间轴。
  const transformDefs=new Map([
    ['transform.flipX',{id:'transform.flipX',group:'transform',tag:'transform',kind:'flip',name:'水平翻转',doc:'作为独立效果图层水平镜像绘制顺序位于本层下方的全部画面；可单独启停、排序与裁剪时间区间。',timing:'persist',macroParams:[],params:[]}],
    ['transform.flipY',{id:'transform.flipY',group:'transform',tag:'transform',kind:'flip',name:'垂直翻转',doc:'作为独立效果图层垂直镜像绘制顺序位于本层下方的全部画面；可单独启停、排序与裁剪时间区间。',timing:'persist',macroParams:[],params:[]}],
  ]);
  const btn=(act,label,id='',cls='',tip='')=>{const plain=String(label==null?'':label).replace(/<[^>]*>/g,'').trim();const t=tip||plain;return `<button type="button" data-cm="${act}" class="${cls}" title="${esc(t)}" aria-label="${esc(plain||tip)}">${id?icon(id):''}${label}</button>`;};
  const opt=(v,label,cur)=>`<option value="${esc(v)}" ${String(v)===String(cur)?'selected':''}>${esc(label)}</option>`;
  const opts=(list,cur)=>list.map(v=>Array.isArray(v)?opt(v[0],v[1],cur):opt(v,v,cur)).join('');
  let page='hub';const onStage=()=>doc.layers.filter(l=>MW.Containers.enabled(l,doc));
  const fxFolded=new Set(),fxExpanded=new Set(),libClosed=new Set();
  mediaBin=MW.Features?.Composer?.createMediaBin?MW.Features.Composer.createMediaBin({esc,icon,sources,closedSet:libClosed}):null;
  const view={zoom:1,x:0,y:0};
  let scrubActive=false,skipNextRemember=false,spaceDown=false,spaceUsed=false,suppressChange=false;
  let doc, selected, head=0, active=false, playing=false, loop=true, origin=0, zoom=1, drag=null, busy=false;
  let once=false;
  let group='效果预设', inspTab='fx', section='全部', filter='', cat, templates=[],videos=[], instance=null, selectedTemplate='', quickNext=false;
  let boxes=[], undoStack=[], redoStack=[], dirty=false, generation=0, savedState='', copiedKey;
  const defs=new Map(), fps=()=>Math.max(1,S.tl?.fps||30), current=()=>doc?.layers.find(l=>l.id===selected);
  const displayTime=t=>(t/doc.fps).toFixed(2),timePos=t=>100*t/Math.max(1,doc.n-1);
  const EASE_ORDER=['平滑','加速','减速','匀速','保持','急停','弹跳'];
  const EASE_LABELS={平滑:'缓入缓出（Easy Ease）',加速:'缓入（Ease In）',减速:'缓出（Ease Out）',匀速:'线性（Linear）',保持:'保持（Hold）',急停:'急停（Snap）',弹跳:'弹跳（Bounce）'};
  const EASE_KEYS={平滑:'F9',加速:'Shift+F9',减速:'Ctrl+Shift+F9'};
  function easeMenuItems(key){
    const names=[...EASE_ORDER,...Object.keys(E.curves).filter(name=>!EASE_ORDER.includes(name))].filter(name=>name in E.curves);
    const cur=key.e||'平滑';
    return names.map(name=>({
      label:(cur===name?'✓ ':'')+(EASE_LABELS[name]||name),
      icon:'sparkle',
      kbd:EASE_KEYS[name]||'',
      action:()=>{if(key.e===name)return;remember();key.e=name;render();MW.toast('已切换缓动：'+(EASE_LABELS[name]||name),'ok',1200);}
    }));
  }
  const now=()=>E.frame(head,doc.n), here=l=>clamp(now(),l.a,l.b-1), hasKey=l=>l.keys.some(k=>k.t===now());
  const mark=()=>{dirty=true;};
  const PT=MW.Features?.Scene?.PropTracks;
  const expanded=new Set(), transformClosed=new Set();
  let propTools=null;
  function propsTools(){
    return propTools||(propTools=MW.Features.Composer.createTimelineProps({esc,E,PT,defs,localEffects,timePos,displayTime,selected:()=>selected}));
  }
  function ownerToken(arg){const cut=String(arg).indexOf(':');if(cut<0)return {};return {owner:doc?.layers.find(l=>l.id===+arg.slice(0,cut)),token:arg.slice(cut+1)};}
  function clipTracks(l,a,b){
    if(!PT||!l)return;
    const drops=[];
    PT.eachTrack(l,(track,prop,param)=>{const kept=track.keys.filter(k=>k.t>=a&&k.t<b);if(kept.length)track.keys=kept;else drops.push([prop,param]);});
    for(const [prop,param] of drops)PT.remove(l,prop,param);
  }
  const error=e=>MW.toast(e.message||String(e),'warn');
  const nameOf=line=>MW.ShowSyntax?.composeInfo(line)?.name||'';
  const nextId=d=>Math.max(0,...d.layers.map(l=>l.id),...(d.lineups||[]).flatMap(x=>x.ids))+1;
  const builtInVideo='@builtin/impact.webm';
  function sources(type){
    const items=[],add=(src,name)=>{if(src&&!items.some(([k])=>k===src))items.push([src,name]);};
    const m=S.summary||{};
    if(type==='音效'){
      for(const name of ['重击','铃音','掠过','脚步'])add('tone:'+name,name+' · 内置');
      for(const key of m.mediaByType?.Audio||[])add(key,key);
    }else if(type==='场景'){
      for(const key of m.mediaByType?.Background||[])add(key,key);
      for(const p of [['bg:street','雪夜街道'],['bg:hall','宅邸大厅'],['bg:study','书房'],['bg:window','窗前'],['black','纯黑'],['white','纯白']])add(...p);
    }else if(type==='视频'){
      add(builtInVideo,'冲击光环 · 内置');for(const v of videos)add(v.path,v.name);
    }else{
      for(const c of m.characters||[]){
        const v=c.portraits?.[c.subtype]||c.portraits?.default||m.mediaAssets?.[c.animation];
        if(v&&v!=='NA')add(v,`${c.name} · ${c.subtype==='default'?'默认':c.subtype}`);
      }
      for(const key of m.mediaByType?.Animation||[])add(key,key);
      for(const p of [['bai-normal','小白 · 默认'],['bai-angry','小白 · 生气'],['hei-normal','小黑 · 默认'],['hei-cold','小黑 · 冷淡']])add(...p);
    }
    // 已上传过的图片可以直接用于同一模板内的其他容器，无需反复选文件。
    if(['角色','场景','常驻立绘'].includes(type))for(const l of doc?.layers||[]){
      if(['角色','场景','常驻立绘'].includes(l.type)&&l.src.startsWith('@texture/'))add(l.src,`已导入 · ${l.name}`);
    }
    return items;
  }
  function make(d,type,src='',a=0,b=d.n,fx='',name=''){
    if(d.layers.length>=256)throw Error('单个模板最多 256 层');
    let i=1;while(d.layers.some(l=>l.name===`${type}容器 ${i}`))i++;
    const p={},def=defs.get(fx);
    if(def)for(const f of [...def.macroParams,...def.params])if(!['target','dur','frames','text','src'].includes(f.key))p[f.key]=String(f.default??'');
    if(fx==='camera.pan')p.x='120';
    if(type==='视频')Object.assign(p,{in:'0',volume:'0',loop:'0',rate:'1',key:'none',keycolor:'#00b140',tolerance:'35',softness:'12',spill:'40',edge:'0',feather:'0'});
    if(type==='音效'){if(!src)src='tone:重击';Object.assign(p,{volume:'75',rate:'1',in:'0',loop:'0'});if(src.startsWith('tone:'))b=Math.min(b,a+Math.ceil(.7*d.fps));}
    const l={id:nextId(d),uid:E.newId('layer'),name:name||(type==='效果'&&def?.name)||`${type}容器 ${i}`,type,src,a,b,fx,p,hidden:false,lock:false,flip:false,blend:'正常',target:0,keys:[E.numKey(a)]};
    if(type==='角色'||type==='常驻立绘'){
      const count=d.layers.filter(x=>x.type==='角色'||x.type==='常驻立绘').length;
      l.keys[0].x=[500,1420,960,320,1600][count%5];l.keys[0].y=580;
      if(!src)l.src=count%2?'hei-normal':'bai-normal';
    }
    if(type==='文字'){l.keys[0].x=+p.x||960;l.keys[0].y=+p.y||540;delete p.x;delete p.y;}
    if(type==='视频'&&src===builtInVideo)l.blend='滤色';
    if(type==='场景')d.layers.splice(d.layers.findLastIndex(l=>l.type==='场景')+1,0,l);else d.layers.push(l);
    return l;
  }
  function fresh(battle=false){
    const d={schemaVersion:2,docId:E.newId('doc'),name:battle?'战斗模板：对碰':'未命名演出',n:150,fps:30,layers:[]};
    make(d,'场景','bg:street');
    if(battle){
      d.avoid=false;
      const a=make(d,'角色','bai-angry'),b=make(d,'角色','hei-cold');
      const move=[[0,375,590,95,0],[15,315,580,93,-5],[32,850,552,108,7],[36,845,550,106,6],[51,455,577,98,-5],[66,410,582,96,-4],[80,860,530,112,9],[85,830,540,108,5],[103,380,570,94,-6],[126,520,580,100,0],[149,520,580,100,0]];
      for(const [l,side] of [[a,1],[b,-1]])l.keys=move.map(([t,x,y,s,r])=>E.numKey(t,side===1?x:1920-x,y,s,side*r,100,[15,66].includes(t)?'加速':'减速'));
      for(const t of [32,80]){
        make(d,'视频',builtInVideo,t,t+21,'',`碰撞视频 ${t===32?1:2}`);
        const shake=make(d,'效果','',t,t+12,'fx.shake',`碰撞震屏 ${t===32?1:2}`);shake.p.strength='18';
      }
    }
    if(battle)d.markers=[{t:32,name:'第一次碰撞'},{t:80,name:'第二次碰撞'},{t:112,name:'落地'}];else motion.fresh(d);
    d.fps=fps();return E.retime(d,5*d.fps);
  }
  // 已插入的演出是剧本实例；尚未应用的模板只写本机草稿，不抢占用户选中的台词。
  const working = new WeakMap(),drafts=new WeakMap();
  // History snapshots of one project share a workspace, never a title or a filesystem path.
  const workspaceKey=()=>{const state=MW.EditWorkspace.ensure();return state.history[state.active+'Key']??={};};
  function keepDraft(){if(!doc||!S.doc||S.ui.previewDoc||MW.Atelier?.practicing)return;drafts.set(workspaceKey(),{...snapshot(),undoStack,redoStack,page});
    if(!S.ui.previewDoc&&!MW.Atelier?.practicing)MW.EditWorkspace?.saveDraft({rgl:E.encode(doc),head,selected,selectedTemplate,savedState,link:instance?{line:instance.line,raw:instance.raw,baseline:instance.baseline}:null});
  }
  MW.on('edit-source-before',()=>{if(active)exit();doc=instance=null;undoStack=[];redoStack=[];});
  let writing=false, pendingWrite=null;
  const projection = () => E.project(doc);
  function cacheLinked(){if(instance?.ref && doc)working.set(instance.ref,snapshot());}
  function connect(line,raw){
    return {ref:MW.lineRef(line),line,raw,baseline:E.encode(projection()),warning:''};
  }
  function paintLink(){
    if(!active||!instance)return;
    const b=$('[data-cm="update"]'),status=$('.cm-state'),changed=E.encode(projection())!==instance.baseline;
    if(b){b.textContent=instance.warning?'查看保留的草稿':changed?'应用修改到剧本':'定位原剧本';b.title=instance.warning||'仅在点击时写入原行，原行已修改时保留双方内容';}
    if(status){status.textContent=instance.warning?'原行已变化':changed?'独立修改待应用':'已应用';status.dataset.state=changed||instance.warning?'dirty':'saved';}
  }
  function pauseLink(reason){
    if(!instance)return;
    if(instance.warning!==reason)MW.toast(reason,'warn',4200);
    instance.warning=reason;paintLink();
  }
  function follow(){
    if(!instance)return;
    const line=MW.locateRef(instance.ref);
    if(!line)return pauseLink('原行已删除、无法确认或已切换工程，已保留草稿。需要时可插入副本。');
    instance.line=line;
    const raw=MW.getLine(line);
    if(raw===instance.raw){instance.warning='';return;}
    return pauseLink('原剧本已有修改，当前演出草稿已保留。可插入副本，不会覆盖原行。');
  }
  function flushLinked(explicit=false){
    if(!explicit||!doc||!instance||writing||S.ui.previewDoc)return;
    try{
      const value=checkedLine(projection());
      if(value===instance.baseline){paintLink();return;}
      const line=MW.locateRef(instance.ref), before=instance.raw;
      if(!line||MW.getLine(line)!==before)return pauseLink('原行已变更，已保留草稿，不会覆盖其他内容。可保存模板或插入副本。');
      const raw=before.slice(0,before.indexOf('<compose>'))+value+(before.endsWith('\r')?'\r':'');
      const bound=instance;
      writing=true;
      const p=MW.mutateScript(rows=>{rows[line-1]=raw;return rows;},`调整演出：${doc.name}`,{select:line,relocate:n=>n});
      if(MW.getLine(line)!==raw)throw Error('剧本行写入失败，请保存模板后再试');
      Object.assign(bound,{line,raw,baseline:value,warning:''});
      pendingWrite=p;
      p.catch(error).finally(()=>{if(pendingWrite===p)pendingWrite=null;});
      paintLink();
    }catch(e){pauseLink(e.message);}finally{writing=false;}
  }
  function openLinked(line){
    const raw=MW.getLine(line), ref=MW.lineRef(line,false);
    if(instance&&instance.ref===ref){follow();if(!instance.warning){render();return;}}
    const old=ref&&working.get(ref), loaded=adapted(raw);
    replace(old?structuredClone(old.doc):loaded,old?.selectedTemplate||'');
    if(old){
      ({instance,selected,head,savedState}=old);follow();
    }else instance=connect(line,raw);
    render();
  }
  function leaveFrame(){
    if(!instance||instance.warning||MW.locateRef(instance.ref)!==instance.line)return;
    const at=MW.stmtOfLine(instance.line);
    if(!at || MW.getLine(instance.line)!==instance.raw)return;
    S.selection.line=instance.line;S.time=at.start+now();MW.emit('selection');MW.emit('tick');
  }
  MW.on('doc',()=>{
    if(writing || !active || !doc || !instance || S.ui.previewDoc)return;
    follow();render();
  });
  function snapshot(){return {doc:structuredClone(doc),selected,head,instance,selectedTemplate,savedState};}
  function remember(){
    if(scrubActive||skipNextRemember){skipNextRemember=false;return;}
    undoStack.push(snapshot());if(undoStack.length>65)undoStack.shift();redoStack=[];
    const changed=doc,bound=instance;
    queueMicrotask(()=>{if(changed===doc)keepDraft();});
    if(bound)queueMicrotask(()=>{if(changed===doc&&bound===instance&&!drag&&!motion.moving)flushLinked();});
  }
  function history(back=true){
    const from=back?undoStack:redoStack,to=back?redoStack:undoStack;
    if(!from.length)return;
    stop();to.push(snapshot());({doc,selected,head,instance,selectedTemplate,savedState}=from.pop());
    if(instance)follow();keepDraft();
    if(back){
      const next=to.at(-1),prior=doc.layers.find(l=>JSON.stringify(l)!==JSON.stringify(next.doc.layers.find(z=>z.id===l.id))),changed=next.doc.layers.find(l=>l.id===prior?.id);
      const a=prior?.keys.find(k=>!changed?.keys.some(q=>q.t===k.t)),b=changed?.keys.find(k=>!prior.keys.some(q=>q.t===k.t));
      const what=prior&&changed?(a&&b?`${prior.name}从第 ${a.t} 帧移到第 ${b.t} 帧`:`调整「${prior.name}」`):`更改容器或切换模板「${next.doc.name}」`;
      MW.Atelier.toastUndo(instance?'演出草稿':'演出草稿',what,()=>{if(active&&redoStack.at(-1)===next)history(false);else MW.toast('重做记录已更新');});
    }
    render();
  }
  function replace(d,id='',linked=null){
    stop();if(doc){cacheLinked();remember();}compTabs?.reset();doc=d;compScope=0;selected=(d.layers.find(l=>l.type==='角色')||d.layers.at(-1))?.id;selectedIds=new Set(selected?[selected]:[]);
    expanded.clear();transformClosed.clear();rack.reset();selectedTemplate=id;instance=linked;head=0;zoom=1;group='效果预设';inspTab='fx';savedState=E.encode(doc);render();
  }
  function add(type,fx='',p=null){
    if(fx==='cine.eyelid'&&!onStage().some(l=>l.type==='场景'))throw Error('请先勾选一个场景容器');
    stop();remember();const prev=current(),a=now(),def=defs.get(fx);
    const dur=type==='视频'?Math.round(.7*doc.fps):def?.seconds?Math.max(1,Math.round(def.seconds*doc.fps)):def?.defaultDur;
    const b=dur>0?Math.min(doc.n,a+dur):doc.n;
    const src=type==='视频'?builtInVideo:type==='场景'?'bg:hall':type==='文字'?def?.sample||'在这里写文字':'';
    const l=make(doc,type,src,a,b,fx|| (type==='文字'?'text.title':''),def?.sample?def.name:'');
    if(p){for(const key of Object.keys(l.p))if(p[key]!=null)l.p[key]=String(p[key]);if(type==='文字'&&p.text)l.src=p.text;}
    if(type==='效果'){
      if(def?.tag==='color'){
        l.target=prev?.fx==='adjust.layer'?prev.id:(prev?.type==='效果'?prev.target:prev&&prev.type!=='音效'?prev.id:0);
      }else if(fx==='cine.eyelid'){
        l.target=onStage().find(x=>x.type==='场景').id;l.keys[0].v={open:0};if(b>a+1)E.setKey(l,{...l.keys[0],t:b-1,v:{open:1}});
      }else if(fx.startsWith('act.')||['camera.focus','fx.mask'].includes(fx)){
        l.target=(prev&&!prev.off&&['角色','常驻立绘'].includes(prev.type)?prev:onStage().find(x=>['角色','常驻立绘'].includes(x.type)))?.id||0;
        if(!l.target){doc.layers.splice(doc.layers.indexOf(l),1);undoStack.pop();throw Error('先到容器设置勾选一个角色或常驻立绘');}
      }else if(fx==='fx.bgblur')l.target=onStage().find(l=>l.type==='场景')?.id||0;
      if(def?.tag==='particle'&&l.p.layer==='back')backLayer(l);
    }
    selected=l.id;render();$(`[data-row="${l.id}"]`)?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function backLayer(l){doc.layers.splice(doc.layers.indexOf(l),1);doc.layers.splice(doc.layers.findLastIndex(x=>x.type==='场景')+1,0,l);}
  function stop(){playing=false;mark();}
  function seek(t,full=true){stop();head=E.frame(t,doc.n);if(full)inspector();sync();}
  function play(single=false){
    once=single;
    if(playing){seek(head);return;}
    const wa=aeOps?.getWorkArea(doc);
    if(wa&&(head<wa.in||head>=wa.out-1))head=wa.in;
    else if(head>=doc.n-1)head=0;
    MW.Sound.unlock();playing=true;origin=performance.now()-(head-(wa?wa.in:0))*1000/(doc.fps*playSpeed);sync();
  }
  function select(l,at){
    if(!l)return;stop();selected=l.id;selectedIds=new Set([l.id]);
    if(doc&&(l.parent||0)!==compScope&&MW.Containers.enabled(l,doc))compScope=l.parent||0;
    head=at==null?here(l):clamp(Math.round(at),l.a,l.b-1);inspector();timeline();sync();MW.Atelier.drawer();
    $(`[data-row="${l.id}"]`)?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function keyframe(l,values={},at=here(l)){
    if(PT){
      const base={};
      for(const [key,value] of Object.entries(values)){
        if(PT.has(l,key,null))PT.setKey(l,key,null,at,value,undefined,E.newId);
        else base[key]=value;
      }
      values=base;
      if(!Object.keys(values).length&&Object.keys(base).length===0&&arguments[1]&&Object.keys(arguments[1]).length)return E.pose(l,at);
    }
    const k=(E.basePose?E.basePose(l,at):E.pose(l,at));
    if(!l.keys.some(x=>x.t===at)&&l.keys.length>=4096)throw Error('最多 4096 个关键帧');Object.assign(k,values);E.setKey(l,k);head=at;return k;
  }
  function setTrackValue(owner,tr,number){
    if(!owner||owner.lock||!tr)return;
    if(tr.kind==='prop'){
      if(PT.has(owner,tr.prop,null))PT.setKey(owner,tr.prop,null,here(owner),number,undefined,E.newId);
      else if(propsTools().isAnimated({kind:'prop',owner,prop:tr.prop}))keyframe(owner,{[tr.prop]:number});
      else {for(const k of owner.keys)k[tr.prop]=number;if(!owner.keys.length)E.setKey(owner,E.numKey(now()));}
    }else{
      const desc={kind:'param',owner,paramKey:tr.paramKey};
      if(PT.has(owner,null,tr.paramKey))PT.setKey(owner,null,tr.paramKey,here(owner),number,undefined,E.newId);
      else if(propsTools().isAnimated(desc)){const k=keyframe(owner);(k.v??={})[tr.paramKey]=number;}
      else {for(const k of owner.keys)if(k.v){delete k.v[tr.paramKey];if(!Object.keys(k.v).length)delete k.v;}owner.p=owner.p||{};owner.p[tr.paramKey]=String(number);}
    }
  }
  function setFxParamValue(f,key,value,numeric){
    if(!f||f.lock)return;
    if(numeric){
      if(PT&&PT.has(f,null,key))PT.setKey(f,null,key,here(f),value,undefined,E.newId);
      else if(E.pose(f,here(f)).v?.[key]!=null){const k=keyframe(f);k.v[key]=value;}
      else f.p[key]=String(value);
    }else f.p[key]=String(value);
  }
  function applyScrubPreview(el,val){
    if(!doc||el.closest('#cmRack'))return;
    const l=current();
    if(el.hasAttribute('data-track-input')){
      const owner=doc.layers.find(x=>x.id===+el.dataset.owner),tr=propsTools().parseToken(el.dataset.token);
      if(!owner||owner.lock||!tr)return;
      stop();setTrackValue(owner,tr,val);sync();return;
    }
    if(el.hasAttribute('data-fx-param')){
      const [fid,key]=String(el.dataset.fxParam).split(':');const f=doc.layers.find(x=>x.id===+fid);
      if(!f||f.lock)return;stop();setFxParamValue(f,key,val,true);sync();return;
    }
    if(!l||l.lock)return;
    if(el.hasAttribute('data-pose')&&el.dataset.pose!=='e'){stop();keyframe(l,{[el.dataset.pose]:val});sync();return;}
    if(el.hasAttribute('data-param')){stop();setFxParamValue(l,el.dataset.param,val,true);sync();return;}
  }
  let scrubBound=false;
  function bindScrub(){
    if(scrubBound||!Scrub)return;scrubBound=true;
    Scrub.bind(root,{
      begin(){remember();scrubActive=true;},
      preview(el,v){applyScrubPreview(el,v);},
      end(){scrubActive=false;skipNextRemember=true;},
      done(){scrubActive=false;skipNextRemember=false;}
    });
  }
  function moveLayer(l,delta){
    delta=clamp(delta,-l.a,doc.n-l.b);l.a+=delta;l.b+=delta;l.keys.forEach(k=>k.t+=delta);(l.flipKeys||[]).forEach(k=>k.t+=delta);if(PT)PT.shift(l,delta);
  }
  function trim(l,a,b){
    a=clamp(Math.round(a),0,doc.n-1);b=clamp(Math.round(b),a+1,doc.n);
    const x=E.pose(l,a),y=E.pose(l,b-1),before=l.keys.some(k=>k.t<a),after=l.keys.some(k=>k.t>=b);
    E.trimFlipKeys(l,a,b);
    l.keys=l.keys.filter(k=>k.t>=a&&k.t<b);if(before)E.setKey(l,x);if(after)E.setKey(l,y);
    clipTracks(l,a,b);
    if(['视频','音效'].includes(l.type))l.p.in=String(Math.max(0,(+l.p.in||0)+(a-l.a)*(+l.p.rate||1)/doc.fps));
    l.a=a;l.b=b;
  }
  function applyView(){
    const stage=$('#cmStage');if(stage)stage.style.transform=`translate(${view.x}px,${view.y}px) scale(${view.zoom})`;
    const tag=$('#cmViewZoom');if(tag)tag.textContent=Math.round(view.zoom*100)+'%';
  }
  function drawMotionPath(l){
    const svg=$('#cmMotionPath');if(!svg)return;
    if(!l||l.lock||l.type==='音效'||l.type==='场景'){svg.innerHTML='';return;}
    const times=new Set();
    if(Array.isArray(l.keys))for(const k of l.keys)times.add(k.t);
    if(PT&&PT.eachTrack)PT.eachTrack(l,(track,prop)=>{if((prop==='x'||prop==='y')&&track?.keys)for(const k of track.keys)times.add(k.t);});
    if(times.size<2){svg.innerHTML='';return;}
    const sorted=[...times].sort((a,b)=>a-b);
    const pts=sorted.map(t=>{const k=E.pose(l,t);return [+(+k.x).toFixed(1),+(+k.y).toFixed(1)];});
    const d=pts.map((p,i)=>(i?'L':'M')+p[0]+' '+p[1]).join(' ');
    svg.innerHTML=`<path d="${d}"/><circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="5"/><circle cx="${pts[pts.length-1][0]}" cy="${pts[pts.length-1][1]}" r="5"/>`;
  }
  function draw(){
    if(!active||page==='rack'||page==='templates'||!doc||!$('#cmCanvas'))return;
    applyView();
    const cv=$('#cmCanvas'),ctx=cv.getContext('2d');
    let result;
    if(previewRes<1){
      if(!previewBuf){previewBuf=document.createElement('canvas');previewBuf.width=1920;previewBuf.height=1080;previewBufCtx=previewBuf.getContext('2d');}
      const tw=Math.max(320,Math.round(1920*previewRes)),th=Math.max(180,Math.round(1080*previewRes));
      if(cv.width!==tw||cv.height!==th){cv.width=tw;cv.height=th;}
      result=E.render(previewBufCtx,doc,head,playing);
      motion.annotation(previewBufCtx,result,playing);
      ctx.clearRect(0,0,tw,th);ctx.imageSmoothingEnabled=true;ctx.drawImage(previewBuf,0,0,tw,th);
    }else{
      if(cv.width!==1920||cv.height!==1080){cv.width=1920;cv.height=1080;}
      result=E.render(ctx,doc,head,playing);
      motion.annotation(ctx,result,playing);
    }
    A.releaseVideos();const owner=current()?.target?doc.layers.find(l=>l.id===current().target):current();
    boxes=result.boxes.filter(b=>(doc.layers.find(l=>l.id===b.id)?.parent||0)===(owner?.parent||0));
    const box=boxes.find(b=>b.id===selected),frame=$('#cmSelection'),l=current();
    frame.hidden=playing||!box||l.lock||l.type==='场景';
    if(!frame.hidden){
      Object.assign(frame.style,{left:box.x/19.2+'%',top:box.y/10.8+'%',width:box.w/19.2+'%',height:box.h/10.8+'%',transform:`translate(-50%,-50%) rotate(${box.rot}rad)`});
      const ancEl=$('#cmAnchor');
      if(ancEl){
        const k=E.pose(l,head),sc=Math.max(0.01,(k.s||100)/100),ax=box.anchor?.x||0,ay=box.anchor?.y||0;
        const px=box.w>0?50+(ax*sc*(l.flip?-1:1)/box.w)*100:50;
        const py=box.h>0?50+(ay*sc*(l.flipY?-1:1)/box.h)*100:50;
        ancEl.style.left=px+'%';ancEl.style.top=py+'%';
      }
    }
    drawMotionPath(l);
    dirty=false;
  }
  function tick(time,external){
    if(!active||page==='rack'||page==='templates'||!doc||!$('#cmCanvas'))return;
    if(playing){
      const wa=aeOps?.getWorkArea(doc),lo=wa?wa.in:0,hi=wa?wa.out:doc.n,span=Math.max(1,hi-lo);
      const elapsed=Math.max(0,(time-origin)*doc.fps*playSpeed/1000);
      if(elapsed>=span&&(!loop||once)){once=false;seek(hi-1);}
      else{head=lo+Math.floor(elapsed%span);sync();}
    }
    if(dirty||external)draw();
  }
  function sync(){
    if(!active||page==='rack'||page==='templates'||!$('#cmClock'))return;
    const clockEl=$('#cmClock');const clockHTML=`<b class="cm-clock-cur">${esc(fmtTime(head))}</b><span class="cm-clock-total">/ ${esc(fmtTime(doc.n))}</span>`;
    if(clockEl&&clockEl.innerHTML!==clockHTML)clockEl.innerHTML=clockHTML;
    const speedSel=$('#cmPlaySpeed');if(speedSel&&speedSel.value!==String(playSpeed))speedSel.value=String(playSpeed);
    const resSel=$('#cmPreviewRes');if(resSel&&resSel.value!==String(previewRes))resSel.value=String(previewRes);
    const tfBtn=$('#cmTimeFmtBtn');if(tfBtn)tfBtn.textContent=timeFmt==='tc'?'时间码':timeFmt==='frame'?'帧号':'秒';
    $('#cmFrame').value=now();$('#cmFrame').max=doc.n-1;if($('#cmPlay').dataset.play!==String(playing)){$('#cmPlay').dataset.play=playing;$('#cmPlay').innerHTML=icon(playing?'pause':'play');}$('#cmPlay').title=playing?'暂停':'播放 · 空格';
    $('#cmPlay').setAttribute('aria-label',playing?'暂停':'播放');
    const needleLeft=`calc(var(--cm-label) + 10px + (100% - var(--cm-label) - 20px) * ${timePos(head)/100})`;
    const needleEl=$('#cmNeedle');if(needleEl)needleEl.style.left=needleLeft;
    const scrubGrip=$('#cmScrubGrip');if(scrubGrip)scrubGrip.style.left=needleLeft;
    const scrubTip=$('#cmScrubTip');if(scrubTip)scrubTip.textContent=`${displayTime(head)}s · 第 ${now()} 帧`;
    aeGraph?.syncNeedle($('#cmGraphPane'),doc,now());
    const l=current();if(l){
      const k=E.pose(l,head);
      for(const el of root.querySelectorAll('[data-pose]'))if(document.activeElement!==el)el.value=el.dataset.pose==='e'?k.e:Math.round(k[el.dataset.pose]*100)/100;
      for(const el of root.querySelectorAll('[data-param]'))if(k.v?.[el.dataset.param]!=null&&document.activeElement!==el)el.value=+k.v[el.dataset.param].toFixed(3);
      for(const el of root.querySelectorAll('[data-fx-param]')){
        if(document.activeElement===el)continue;
        const [fid,key]=String(el.dataset.fxParam).split(':');const f=doc.layers.find(x=>x.id===+fid);if(!f)continue;
        if(el.hasAttribute('data-scrub')){el.value=Math.round(AePanels.effectValue(f,key,head,E)*1000)/1000;const sl=el.closest('.cm-fx-numwrap')?.querySelector('input[data-fx-slider]');if(sl&&document.activeElement!==sl)sl.value=el.value;}
        else if(el.tagName==='SELECT')el.value=f.p?.[key]??'';
        else el.value=f.p?.[key]??'';
      }
      for(const el of root.querySelectorAll('[data-fx-anim]')){
        const [fid,key]=String(el.dataset.fxAnim).split(':');const f=doc.layers.find(x=>x.id===+fid);
        const on=!!(f&&AePanels.hasParamAnim(f,key,PT));el.classList.toggle('on',on);el.setAttribute('aria-pressed',String(on));
      }
      for(const el of root.querySelectorAll('[data-track-input]')){
        if(document.activeElement===el)continue;
        const owner=doc.layers.find(x=>x.id===+el.dataset.owner),tr=propsTools().parseToken(el.dataset.token);
        if(!owner||!tr)continue;
        const desc=tr.kind==='prop'?{kind:'prop',owner,prop:tr.prop}:{kind:'param',owner,paramKey:tr.paramKey};
        el.value=Math.round(propsTools().valueOf(desc,head)*100)/100;
        const row=el.closest('.cm-prop-row'),sw=row?.querySelector('.cm-stopwatch');
        const times=propsTools().keyTimes(desc),at=now();
        if(sw){const on=propsTools().isAnimated(desc);sw.classList.toggle('on',on);sw.classList.toggle('at',times.some(t=>t===at));sw.setAttribute('aria-pressed',String(on));}
        const prevBtn=row?.querySelector('.cm-prop-prev'),nextBtn=row?.querySelector('.cm-prop-next');
        if(prevBtn)prevBtn.disabled=!!owner.lock||![...times].some(t=>t<at);
        if(nextBtn)nextBtn.disabled=!!owner.lock||!times.some(t=>t>at);
        const keyBtn=row?.querySelector('.cm-prop-key');
        if(keyBtn){const hereKey=times.some(t=>t===at);keyBtn.classList.toggle('at',hereKey);keyBtn.setAttribute('aria-pressed',String(hereKey));keyBtn.title=hereKey?'移除当前帧关键帧（不动数值）':'在当前帧添加关键帧（不动数值也能打第 2 个点）';const useEl=keyBtn.querySelector('use');if(useEl)useEl.setAttribute('href',hereKey?'#i-keyframe':'#i-keyframe-hollow');}
      }
      const count=$('#cmKeyCount');if(count)count.textContent=l.keys.length+' 个';
      $('#cmKeyBtn')?.classList.toggle('on',hasKey(l));
      const flip=E.flipState(l,head);
      for(const [cmd,on] of [['flip',flip.x],['flipY',flip.y]]){const button=$(`[data-cm="${cmd}"]`);if(button){button.classList.toggle('on',on);button.setAttribute('aria-pressed',String(on));}}
      const removeFlip=$('[data-cm="delFlip"]');if(removeFlip)removeFlip.disabled=!l.flipKeys?.some(k=>k.t===now());
      root.querySelectorAll('[data-flip-key]').forEach(el=>el.classList.toggle('at',+el.dataset.flipKey===now()&&+el.dataset.id===selected));
      root.querySelectorAll('[data-key]').forEach(el=>el.classList.toggle('at',+el.dataset.key===now()&&+el.dataset.id===selected));
    }
    root.querySelectorAll('.sw-beat-label,.sw-beat').forEach(el=>el.classList.toggle('at',+el.dataset.beatFrame===now()));
    mark();
  }
  function sourceVersion(line){
    let hash=2166136261;for(let i=0;i<line.length;i++)hash=Math.imul(hash^line.charCodeAt(i),16777619);
    return (hash>>>0).toString(16).padStart(8,'0');
  }
  function fromTemplate(item){
    const d=adapted(item.line);d.extra.模板来源={编号:item.id,名称:item.name,版本:sourceVersion(item.line)};return d;
  }
  function originLabel(){
    const src=doc.extra?.模板来源;if(!src?.编号)return '';
    const current=templates.find(t=>t.id===src.编号),status=!current?'原模板不在本机':sourceVersion(current.line)===src.版本?'独立快照':'原模板已更新，当前实例保留原状';
    return `<p title="${esc(String(src.编号))}">来源 ${esc(String(src.名称))} · ${esc(String(src.版本))} · ${status}</p>`;
  }
  function renderMenuBar(){const mb=$('#cmMenuBar');if(!mb||!aeMenu)return;mb.innerHTML=aeMenu.html();aeMenu.bind(mb);}
  function toolbar(){
    const tab=page==='hub'?'演出台首页':page==='templates'?'模板总览':page==='rack'||group==='图层'?'编辑容器':group==='效果预设'?'演出编辑':group;
    const nav= S.mode==='stage'
      ? [['演出台首页','page:hub'],['编辑容器','page:rack'],['模板总览','page:templates'],['演出编辑','tab:效果预设']].map(([label,act])=>btn(act,label,'',tab===label?'on':'')).join('')
      : btn('page:script','返回剧本','book-open-text')+btn('page:hub','演出台首页','sparkle',page==='hub'?'on':'')+btn('page:rack','编辑容器','boxes',page==='rack'?'on':'')+btn('page:edit','编辑演出','film',page==='edit'?'on':'');
    $('#cmHead').innerHTML=`<div class="cm-mode">${nav}</div>
      <input id="cmTitle" maxlength="72" aria-label="模板名称" value="${esc(doc.name)}" title="修改模板名称"><span class="cm-state" data-state="${savedState===E.encode(doc)?(selectedTemplate?'saved':instance?'linked':'draft'):'dirty'}" title="${savedState===E.encode(doc)?(instance?'当前演出独立编辑，点击应用后才更新原剧本':'草稿已保存或未修改'):'当前草稿有未保存修改'}">${savedState===E.encode(doc)?(selectedTemplate?'已保存':instance?'剧本实例':'草稿'):'有修改'}</span>
      <label class="cm-duration">${icon('clock')}<input id="cmDuration" type="number" step="0.1" min="0.1" max="600" value="${displayTime(doc.n)}" title="调整时长，可选择整体缩放、延长末尾或固定碰撞点">秒</label>
      <span class="grow"></span>${btn('new','新建','plus')}${btn('save',selectedTemplate?'更新模板':'保存模板','save','','保存全部容器、候场素材和动作')}${selectedTemplate?btn('saveAs','另存为'):''}
      ${btn('recipes','组合模板','sparkle')}${btn('dialogue','多人互动','duet')} ${instance?btn('update',`应用修改到剧本`,'check','primary'):''}${btn('apply',instance?'插入副本':'应用到剧本','send',instance?'':'primary',`只插入上场内容，放在第 ${S.selection.line||1} 行之后。候场内容请另存模板`)} `;
    MW.$('#undoBtn').disabled=!undoStack.length;MW.$('#redoBtn').disabled=!redoStack.length;paintLink();
    renderMenuBar();renderTabs();renderToolstrip();
  }
  const typeHints={场景:'背景与布景',角色:'替换人物',常驻立绘:'独立图片',视频:'叠加短片',文字:'标题和字幕',效果:'预设库'};
  function slotThumb(l){
    if(isSolidLayer(l))return `<span class="cm-slot-thumb cm-slot-solid" style="background:${esc(l.src)}" title="纯色 ${esc(l.src)}"></span>`;
    const src=MW.S.summary?.mediaAssets?.[l.src]||l.src||'';
    const safe=src&&!/^(?:https?:|data:|blob:|\/\/)/i.test(src)&&!/^(?:bg:|black$|white$|void$)/.test(src);
    if(safe){const url=MW.assetURL(String(src).replace(/^char:/,''));if(url)return `<span class="cm-slot-thumb"><img src="${esc(url)}" alt="" loading="lazy" onerror="this.style.display='none'"></span>`;}
    return `<span class="cm-slot-thumb">${icon(ico[l.type]||'box')}</span>`;
  }
  function charOfSlot(l){
    const m=MW.S.summary||{},src=String(l.src||'').replace(/^char:/,'');
    for(const c of m.characters||[]){
      const paths=[c.portrait,c.portraits?.default,...Object.values(c.portraits||{}),m.mediaAssets?.[c.animation]].filter(Boolean).map(String);
      if(paths.some(p=>p===l.src||p===src||p.replace(/^char:/,'')===src))return c.name;
    }
    const named=(m.characters||[]).find(c=>l.name&&l.name.startsWith(c.name));
    if(named)return named.name;
    return (l.name||'角色').replace(/\s*容器.*$/,'')||'角色';
  }
  function slotTreeHTML(slots){
    const branches=[];
    const roleMap=new Map();
    for(const l of slots){
      if(['角色','常驻立绘'].includes(l.type)){
        const name=charOfSlot(l);
        if(!roleMap.has(name))roleMap.set(name,[]);
        roleMap.get(name).push(l);
      }
    }
    if(roleMap.size){
      const kids=[...roleMap.entries()].map(([name,items])=>{
        const key='char:'+name,open=!libClosed.has(key);
        const rows=items.map(l=>`<button type="button" class="cm-slot cm-slot-child ${l.id===selected?'on':''}" data-cm="slot:${l.id}" draggable="true" data-slot-drag="${l.id}" title="${esc(l.name)} · 可拖到画布或时间轴">${slotThumb(l)}<span>${esc(l.name)}<small>${esc(l.type==='常驻立绘'?'常驻立绘':'角色立绘')}${l.off?' · 候场':''}</small></span></button>`).join('');
        return `<div class="cm-tree-branch"><button type="button" class="cm-tree-head" data-cm="libBranch:${esc(key)}" aria-expanded="${open}"><span class="cm-tree-arrow">${open?'▾':'▸'}</span>${items[0]?slotThumb(items[0]):icon('user')}<b>${esc(name)}</b><small>${items.length}</small></button><div class="cm-tree-kids"${open?'':' hidden'}>${rows}</div></div>`;
      }).join('');
      const key='roles',open=!libClosed.has(key);
      branches.push(`<div class="cm-tree-group"><button type="button" class="cm-tree-head cm-tree-root" data-cm="libBranch:${key}" aria-expanded="${open}"><span class="cm-tree-arrow">${open?'▾':'▸'}</span><b>角色总立绘</b><small>${roleMap.size} 人</small></button><div class="cm-tree-kids"${open?'':' hidden'}>${kids}</div></div>`);
    }
    const others=slots.filter(l=>!['角色','常驻立绘'].includes(l.type));
    for(const type of ['场景','文字','视频','音效']){
      const items=others.filter(l=>l.type===type);if(!items.length)continue;
      const key='type:'+type,open=!libClosed.has(key);
      const rows=items.map(l=>`<button type="button" class="cm-slot cm-slot-child ${l.id===selected?'on':''}" data-cm="slot:${l.id}" draggable="true" data-slot-drag="${l.id}" title="${esc(l.name)} · 可拖到画布或时间轴">${slotThumb(l)}<span>${esc(l.name)}<small>${esc(l.type)}${l.off?' · 候场':''}</small></span></button>`).join('');
      branches.push(`<div class="cm-tree-group"><button type="button" class="cm-tree-head cm-tree-root" data-cm="libBranch:${esc(key)}" aria-expanded="${open}"><span class="cm-tree-arrow">${open?'▾':'▸'}</span><b>${esc(type)}</b><small>${items.length}</small></button><div class="cm-tree-kids"${open?'':' hidden'}>${rows}</div></div>`);
    }
    return branches.join('');
  }
  function library(){
    const left=$('#cmLibrary'), scroll=left.querySelector('.cm-list')?.scrollTop||0;
    const tabs=[['效果预设','效果和预设'],['素材','素材箱'],['容器','容器']];
    const activeTab=group==='图层'?'容器':group;
    const menu=`<div class="cm-tabs">${tabs.map(([k,label])=>btn('libTab:'+k,label,'',activeTab===k?'on':'')).join('')}</div>`;
    if(activeTab==='素材'){
      const binHTML=mediaBin?(mediaBin.assetsHTML?mediaBin.assetsHTML(binFilter,{doc}):mediaBin.html(binFilter,{doc})):'';
      left.innerHTML=menu+`<div class="cm-list cm-bin-only">${motion.coaching()}${binHTML}</div>`;
    }else if(activeTab==='容器'){
      const slots=onStage().filter(MW.Containers.isSlot);
      const ctrHTML=mediaBin?(mediaBin.containersHTML?mediaBin.containersHTML(binFilter):mediaBin.html(binFilter,{doc})):'';
      left.innerHTML=menu+`<div class="cm-list">${ctrHTML}<div class="cm-intro"><b>${icon('boxes')}上场容器 · ${slots.length}</b>${S.mode==='stage'?'':btn('page:rack','管理','sliders-horizontal')}</div>
        <div class="cm-slot-tree">${slotTreeHTML(slots)||'<p>还没有上场的容器，可在上方新建或到容器设置挑选。</p>'}</div>
        ${S.mode==='stage'?'':btn('page:rack','添加或勾选容器','plus','cm-wide')}${slots.some(l=>l.type==='角色'||l.type==='常驻立绘')?btn('recast','换角与对齐','user','cm-wide'):''}
        ${instance?btn('detach','转为独立草稿','copy','cm-wide','停止与这行联动，后续调整不会改动剧本'):''}
        <h3>从示例开始</h3><button class="cm-battle" data-cm="battle"><span>战斗模板：对碰</span><small>双角色 · 两次碰撞 · 视频特效</small>${icon('chevron-right')}</button>
        <p class="cm-guide" title="拖动容器到时间轴上/中/下方；双击片段选素材">拖动到时间轴；双击片段改素材</p></div>`;
    }else if(aeFxPanel){
      left.innerHTML=menu+aeFxPanel.toolbarHTML(filter,section)+`<div class="cm-list cm-fxp-tree" id="cmEffects"></div>`;
      effectList();
    }else{
      left.innerHTML=menu+`<div class="cm-filter"><input id="cmSearch" placeholder="搜索名称或指令…" aria-label="搜索效果" value="${esc(filter)}"><select id="cmGroup" aria-label="分类">${opts(['全部',...cat.groups.filter(g=>!['video','flow'].includes(g.id)).map(g=>[g.id,g.name]),'变换预设','我的预设'],section)}</select></div>${btn('quick','单句效果与指令','wand','cm-wide')}<div class="cm-list" id="cmEffects"></div>`;effectList();
    }
    const listEl=$('.cm-list');if(listEl)listEl.scrollTop=scroll;
  }
  function effectList(){
    const host=$('#cmEffects');if(!host)return;
    if(aeFxPanel){
      host.innerHTML=aeFxPanel.html(filter,section);
      MW.Cine.swatches(host);
      return;
    }
    const groups=cat.groups.filter(g=>!['video','flow'].includes(g.id)&&(section==='全部'||section===g.id));
    const motionHTML=AePanels?`<h3>动作预设 <small>${AePanels.motionPresets.length}</small></h3><div class="cm-presets cm-motion-presets">${AePanels.motionPresets.map(p=>`<button type="button" data-cm="motionPreset:${p.id}" title="${esc(p.desc)} · 应用到当前选中图层"><svg aria-hidden="true"><use href="#i-${esc(p.icon)}"/></svg><span>${esc(p.name)}</span></button>`).join('')}</div>`:'';
    const flipWords='水平翻转 垂直翻转 翻转 镜像 flip flipx flipy'.toLowerCase();
    const flipHit=!filter.trim()||flipWords.includes(filter.trim().toLowerCase())||'水平翻转'.includes(filter.trim())||'垂直翻转'.includes(filter.trim());
    const flipHTML=(section==='全部'||section==='变换预设')&&flipHit?`<h3>变换预设 <small>2</small></h3><div class="cm-presets cm-flip-presets"><button type="button" data-cm="fx:transform.flipX" data-preset-drag="transform.flipX" draggable="true" title="新增独立特效图层：水平镜像下方全部画面，可单独启停/排序/裁剪区间">水平翻转</button><button type="button" data-cm="fx:transform.flipY" data-preset-drag="transform.flipY" draggable="true" title="新增独立特效图层：垂直镜像下方全部画面，可单独启停/排序/裁剪区间">垂直翻转</button></div>`:'';
    const hit=e=>`${e.name} ${e.id} ${e.doc} ${e.sample||''} ${e.tag==='cine'?'光影卷':''}`.toLowerCase().includes(filter.trim().toLowerCase());
    const list=groups.filter(g=>section==='全部'||section===g.id).map(g=>{
      const choices=cat.effects.filter(e=>e.group===g.id&&!['reset','clear','stop'].includes(e.kind)&&hit(e));
      if(g.id.startsWith('cine')&&choices.length)return `<h3>${g.name} <small>${choices.length}</small></h3><div class="cm-presets sw-cine">${choices.map(e=>`<button type="button" data-cm="fx:${e.id}" title="${esc(e.doc)}"><canvas width="256" height="144" data-cine="${e.id}" aria-hidden="true"></canvas><span>${esc(e.name)}</span></button>`).join('')}</div>`;
      return choices.length?`<h3>${esc(g.name)} <small>${choices.length}</small></h3><div class="cm-presets">${choices.map(e=>`<button type="button" data-cm="fx:${esc(e.id)}" data-preset-drag="${esc(e.id)}" draggable="true" title="${esc(MW.CommandZh.help(e.doc))}">${esc(e.name)}</button>`).join('')}</div>`:'';
    });
    if(['我的预设','全部'].includes(section)){
      const presetRows=cat.items.map((e,i)=>({e,i})).filter(({e})=>e.kind==='preset'&&hit(e)&&defs.has(e.effectId));
      const builtin=presetRows.filter(({e})=>e.builtIn).map(({e,i})=>btn('mine:'+i,esc(e.name))).join('');
      const mine=presetRows.filter(({e})=>!e.builtIn).map(({e,i})=>btn('mine:'+i,esc(e.name))).join('');
      const pheads=[builtin?`<h3>内置预设</h3><div class="cm-presets">${builtin}</div>`:'',mine?`<h3>我的预设</h3><div class="cm-presets">${mine}</div>`:''].join('');
      if(pheads)list.unshift(pheads);
    }
    const top=(section!=='我的预设'?flipHTML:'')+(section==='全部'&&!filter.trim()?motionHTML:'');
    $('#cmEffects').innerHTML=top+(list.join('')||(top?'':'<p>没有找到匹配的预设。</p>'));MW.Cine.swatches($('#cmEffects'));
  }
  // 列表直接引用图层。排序只交换同一目标的局部处理项，不动其他角色。
  function localEffects(target){
    return doc.layers.filter(f=>f.type==='效果' && f.target===target && !f.off && !f.fx.startsWith('act.') && !['camera.focus','fx.mask'].includes(f.fx));
  }
  const ADJ_NEUTRAL={hue:0,saturation:100,exposure:0,contrast:100,blur:0,glow:0};
  function isEmptyAdjustLayer(l){
    if(!l||l.type!=='效果'||l.fx!=='adjust.layer')return false;
    const p=l.p||{};
    for(const [k,def] of Object.entries(ADJ_NEUTRAL)){
      if(p[k]!=null&&p[k]!==''&&Math.abs((+p[k])-def)>0.001)return false;
    }
    for(const kf of (l.keys||[]))if(kf?.v&&Object.keys(kf.v).length)return false;
    if(PT&&PT.hasAny&&PT.hasAny(l))return false;
    return true;
  }
  function fxStackOf(l){
    const isAdj=l.type==='效果'&&l.fx==='adjust.layer';
    const owner=isAdj?l:(l.type==='效果'?(doc.layers.find(x=>x.id===l.target)||l):l);
    if(!owner||owner.type==='音效')return {isAdj,owner,stack:[]};
    const stack=localEffects(owner.id).filter(f=>f!==l);
    if(l.type==='效果'&&!isEmptyAdjustLayer(l))stack.unshift(l);
    return {isAdj,owner,stack};
  }
  function adjustmentStack(l){
    const {isAdj,owner,stack}=fxStackOf(l);
    if(!owner||owner.type==='音效')return `<p class="cm-fx-empty">音效图层无画面特效</p><div class="cm-fx-empty-cta">${btn('inspTab:props','前往「图层属性」调整音量/倍速','sliders-horizontal')}</div>`;
    const ebtn=(act,label,id='',cls='',tip='',dis=false)=>{const html=btn(act,label,id,cls,tip);return dis?html.replace('<button type="button"','<button type="button" disabled'):html;};
    const cards=stack.map(f=>{
      const primary=f===l;
      const open=primary?!fxFolded.has(f.id):fxExpanded.has(f.id);
      return AePanels?AePanels.effectCardHTML(f,{defs,E,PT,head:now(),open,primary,selected:primary,esc,icon,btn:ebtn}):'';
    }).join('');
    const quickMenu=Array.from(MW.Cine.adjustments.values(),d=>`<button type="button" role="menuitem" data-cm="adjust:${esc(d.id)}" title="${esc(d.doc)}">＋ ${esc(d.name)}</button>`).join('');
    const compName=doc.name||'主合成';
    return `<section class="cm-stack cm-fx-only">
      <div class="cm-fx-headbar">
        <span class="cm-fx-crumb" title="${esc(compName)} · ${esc(owner.name)}">${esc(compName)} · <b>${esc(owner.name)}</b></span>
        <button type="button" class="cm-fx-iconbtn" data-cm="addFxMenu" title="添加效果" aria-label="添加效果">${icon('plus')}</button>
        <details class="cm-fx-menu">
          <summary class="cm-fx-iconbtn" title="特效控件菜单（调整图层 / 预设 / 快捷调色 / 重置）" aria-label="特效控件菜单">≡</summary>
          <div class="cm-fx-menu-pop" role="menu">
            ${isAdj?'':`<button type="button" role="menuitem" data-cm="adjustLayer">◐ 添加调整图层</button>`}
            <button type="button" role="menuitem" data-cm="saveAnimPreset">${icon('save')}存为动画预设</button>
            ${stack.length?`<button type="button" role="menuitem" data-cm="resetAllFx:${owner.id}">重置全部特效</button>`:''}
            <hr>
            ${quickMenu}
            <button type="button" role="menuitem" data-cm="memoryStack">＋ 回忆色调（调整图层）</button>
          </div>
        </details>
      </div>
      <div class="cm-fx-cards" data-owner="${owner.id}">${cards||(isAdj?'<p class="cm-fx-empty">调整图层暂无效果 · 从右侧「效果和预设」添加或点&nbsp;+</p>':'<p class="cm-fx-empty">暂无特效 · 从右侧拖入或点&nbsp;+</p>')}</div>
    </section>`;
  }
  function slotBindings(l){
    const scene=l.type==='场景';if(!scene&&!['角色','常驻立绘'].includes(l.type))return [];
    const choices=[['','固定素材'],scene?['background','当前背景']:['speaker','当前说话人']];
    if(!scene)choices.push(['current_diff','当前差分（随情绪切换）']);
    choices.push(['current_persistent','当前常驻对象（立绘/气泡）']);
    if(!scene)for(const c of S.summary?.characters||[]){
      const key=JSON.stringify([c.name,c.subtype||'default']);
      choices.push([key,`${c.name} · ${c.subtype||'默认'}`]);
      for(const [expression,source] of Object.entries(c.portraits||{})){
        if(source&&expression!=='default'&&expression!==c.subtype)choices.push([JSON.stringify([c.name,c.subtype||'default',expression]),`${c.name} · ${c.subtype||'默认'} · ${expression}`]);
      }
    }
    return choices;
  }
  function boundSource(l,kind){
    const line=S.selection.line,st=MW.stmtOfLine(line),seg=st&&MW.segAt(st.start);
    const dialog=seg?.dialogue||S.tl?.segments.findLast(s=>s.line<=line&&s.dialogue)?.dialogue;
    const sp=dialog?.speakers?.[0];
    if(kind==='background')return seg?.scene.background?.key;
    if(kind==='speaker')return sp?.portrait;
    if(kind==='current_diff'){
      if(!sp)return;
      const c=S.summary?.characters?.find(c=>c.name===sp.name&&(c.subtype||'default')===(sp.subtype||'default'));
      return [sp.portrait,c?.portraits?.[sp.subtype],c?.portraits?.default,c?.portraits?.[c?.subtype]].find(v=>v&&v!=='NA');
    }
    if(kind==='current_persistent'){
      const sceneSeg=seg||S.tl?.segments.findLast(s=>s.line<=line);
      const sprites=(sceneSeg?.scene?.sprites||[]).filter(x=>(x.alpha??100)>0);
      const bubbles=(sceneSeg?.scene?.bubbles||[]).filter(x=>x.persistent);
      const img=sprites.filter(x=>x.persistent).at(-1)?.portrait||bubbles.at(-1)?.image||bubbles.at(-1)?.media||sprites.at(-1)?.portrait;
      return img&&img!=='NA'?img:undefined;
    }
    let binding;try{binding=JSON.parse(kind);}catch{return;}
    if(!Array.isArray(binding)||![2,3].includes(binding.length))return;
    const [name,subtype,expression]=binding,c=S.summary?.characters?.find(c=>c.name===name&&(c.subtype||'default')===subtype);
    if(expression!=null)return c?.portraits&&Object.hasOwn(c.portraits,expression)?c.portraits[expression]:undefined;
    return c?.portraits?.[c.subtype]||S.summary?.mediaAssets?.[c?.animation]||c?.portraits?.default;
  }
  const regionKindList=[['fixed','固定时长'],['stretch','可伸缩'],['loop','循环'],['wait','等待'],['enter','入场'],['stay','停留'],['exit','退场']];
  function templatePanels(l){
    const props=[['x','水平 X'],['y','垂直 Y'],['s','缩放 %'],['r','旋转 °'],['o','不透明 %']];
    const controls=Array.isArray(doc.controls)?doc.controls:[];
    const regions=Array.isArray(doc.regions)?doc.regions:[];
    const layerName=id=>doc.layers.find(x=>x.id===id)?.name||'未知图层';
    const propName=p=>props.find(x=>x[0]===p)?.[1]||p;
    const ctlRows=controls.map(c=>{
      const targets=(c.targets||[]);
      const options=doc.layers.filter(x=>!['音效'].includes(x.type)).flatMap(x=>props.map(([p,n])=>[x.id+'|'+p,`${x.name} · ${n}`]));
      return `<div class="cm-ctl-row" data-ctl-row="${esc(c.id)}">
        <div class="cm-line"><b>${esc(c.name)}</b><span class="grow"></span>${btn('ctlDrop:'+c.id,'删除','trash')}</div>
        <div class="cm-pair"><label>控制名称<input data-ctl-name="${esc(c.id)}" value="${esc(c.name)}" maxlength="40"></label><label>当前值<input data-control="${esc(c.id)}" type="number" min="${c.min??-9999}" max="${c.max??9999}" step="${c.step??1}" value="${Math.round((c.value??0)*100)/100}"></label></div>
        <div class="cm-ctl-targets">${targets.map((t,i)=>`<button type="button" class="cm-chip" data-cm="ctlDropTarget:${esc(c.id)}:${i}" title="点击移除这个联动属性">${esc(layerName(t.layer))} · ${esc(propName(t.prop))} ✕</button>`).join('')||'<small>还没有联动属性</small>'}</div>
        <div class="cm-line"><select data-ctl-target="${esc(c.id)}">${opts(options,'')}</select>${btn('ctlAddTarget:'+c.id,'+ 联动属性','plus')}</div>
      </div>`;
    }).join('');
    const rgnRows=regions.map(r=>`<div class="cm-rgn-row" data-rgn-row="${esc(r.id)}">
      <div class="cm-line"><b>${esc(r.name||r.kind)}</b><small>${esc(regionKindList.find(k=>k[0]===r.kind)?.[1]||r.kind)}</small><span class="grow"></span>${btn('rgnDrop:'+r.id,'删除','trash')}</div>
      <div class="cm-pair"><label>起帧<input data-rgn-start="${esc(r.id)}" type="number" min="0" max="${doc.n-1}" value="${r.start}"></label><label>止帧<input data-rgn-end="${esc(r.id)}" type="number" min="1" max="${doc.n}" value="${r.end}"></label></div>
    </div>`).join('');
    return `<details class="cm-fold-sec cm-template-panels"${controls.length||regions.length?' open':''}><summary>模板外部控制与区域 <small>${controls.length} 项控制 · ${regions.length} 段区域</small></summary><h3>模板外部控制 <small>${controls.length} 项</small></h3>
      ${ctlRows||'<p>把常用参数做成外部控制；套用时只改这里，不必打开图层。</p>'}
      <div class="cm-line">${btn('ctlAdd','新建外部控制','plus')}</div>
      <h3>固定 / 伸缩 / 循环区域 <small>${regions.length} 段</small></h3>
      ${rgnRows||'<p>标记入场、停留、等待或循环段；套用到不同时长时按区域伸缩。</p>'}
      <div class="cm-line"><select id="cmRgnKind">${opts(regionKindList,'stretch')}</select>${btn('rgnAdd','在播放头添加区域','plus')}</div>
    </details>`;
  }
  function inspector(){
    const box=$('#cmControls'),l=current(),prevBody=box.querySelector('.cm-insp-body'),top=prevBody?prevBody.scrollTop:(box.scrollTop||0);
    if(!l){box.innerHTML=`<div class="cm-tabs"><button type="button" class="on">特效控件</button></div><div class="cm-insp-body"><p class="cm-fx-empty">先在时间轴选择图层。</p></div>`;return;}
    box.dataset.id=l.id;
    const {stack:fxStack}=fxStackOf(l);
    const tabs=`<div class="cm-tabs" role="tablist" aria-label="属性面板切换">
      <button type="button" role="tab" aria-selected="${inspTab==='fx'}" data-cm="inspTab:fx" class="${inspTab==='fx'?'on':''}">特效控件${fxStack.length?` <small class="cm-tab-cnt">${fxStack.length}</small>`:''}</button>
      <button type="button" role="tab" aria-selected="${inspTab==='props'}" data-cm="inspTab:props" class="${inspTab==='props'?'on':''}">图层属性</button>
    </div>`;
    if(inspTab==='fx'){
      box.innerHTML=tabs+`<div class="cm-insp-body is-fx">${l.lock?`<div class="cm-line cm-fx-lock">图层已锁定 ${btn('lock:'+l.id,'解锁','unlock')}</div>`:''}${fxMissingNotice(l)}${adjustmentStack(l)}</div>`;
      const nb=box.querySelector('.cm-insp-body');if(nb)nb.scrollTop=top;return;
    }
    const def=defs.get(l.fx),fx=l.type==='效果',video=l.type==='视频',isAdjust=l.fx==='adjust.layer',isSolid=isSolidLayer(l),isNull=!!(l.type==='组合'&&l.extra?.nullObject),isTransform=String(l.fx||'').startsWith('transform.');
    const owner=isAdjust?l:(fx?(doc.layers.find(x=>x.id===l.target)||l):l);
    const choices=sources(l.type);if(!choices.some(([v])=>v===l.src))choices.unshift([l.src,String(l.src||'').replace(/\\/g,'/').split('/').pop()||'未选择']);
    let source='';
    if(l.type==='音效'){
      box.innerHTML=tabs+`<div class="cm-insp-body"><div class="cm-insp-title"><b>${icon('audio-lines')}音效属性</b><span class="grow"></span>${btn('park','候场','','','移回容器设置，不丢关键帧')}${btn('copy','', 'copy','','复制图层')}</div><fieldset ${l.lock?'disabled':''}><label>名称<input data-l="name" value="${esc(l.name)}" maxlength="54"></label><label>声音<select data-l="src" id="cmSource">${opts(choices,l.src)}</select></label><label>音量 %<input type="number" min="0" max="100" data-param="volume" value="${esc(l.p.volume)}"></label><label>播放倍速<input type="number" min="0.25" max="4" step="0.05" data-param="rate" value="${esc(l.p.rate)}"></label><p>拖动时间轴色块设置落点，拖两端裁剪区间。打开声音后播放试听。</p></fieldset>${templatePanels(l)}</div>`;
      const nb=box.querySelector('.cm-insp-body');if(nb)nb.scrollTop=top;return;
    }
    if(fx){
      if(isAdjust)source='<p class="cm-adjust-note">调整图层：统一处理绘制顺序位于它下方的全部图层。把它排到要影响的图层上方，在「特效控件」中修改参数即可。</p>';
      else if(isTransform)source='<p class="cm-adjust-note">预设变换效果：作为独立效果图层镜像绘制顺序位于本层下方的全部画面；在时间轴调整它的片段区间即可控制生效范围。</p>';
      else{
        const acts=l.fx.startsWith('act.');const targets=onStage().filter(x=>(l.fx!=='cine.eyelid'||x.type==='场景')&&!['效果','音效'].includes(x.type)&&(!acts||['角色','常驻立绘'].includes(x.type))).map(x=>[x.id,x.name]);
        if(!acts&&l.fx!=='cine.eyelid')targets.unshift([0,'下方所有图层（独立特效）']);
        source=`<label>作用对象<select data-l="target">${opts(targets,l.target)}</select></label>`;
        if(l.fx==='cine.lut')source+=btn('lutImport','导入色表 · CUBE / PNG','upload');
      }
    }else if(l.type==='组合'){
      source=isNull?'<p class="cm-adjust-note">空对象（Null Object）：只作为父级变换控制点，不直接绘制画面；把其他图层的「父级」设为它即可联动位置/旋转/缩放。</p>'
        :`<div class="cm-line">${btn('inside:'+l.id,'进入组合')}${btn('ungroup','解散组合')}</div><p>子层保留各自的动画，组合整体使用下方变换。解散时移除组合自身的动画。</p>`;
    }else if(l.type==='文字')source=`<label>文字<input data-l="src" value="${esc(l.src)}" placeholder="使用 ^ 换行"></label>${def?.sample?`<p>${esc(def.doc)} 用 ^ 换行。</p>`:''}`;
    else if(isSolid)source=`<label>纯色颜色<input type="color" data-solid-color value="${esc(l.src)}"></label><p class="cm-adjust-note">纯色图层：整屏填充当前颜色，可像普通图层一样裁剪区间、加关键帧、设父级或混合模式。</p>`;
    else source=`<label>素材<select data-l="src" id="cmSource">${opts(choices,l.src)}</select></label><div class="cm-line">${btn('upload',video?'替换视频':'替换图片','upload')}</div>${video?`<div class="cm-line">${btn('fitVideo','匹配视频时长','clock')}${btn('fill','铺到结尾')}</div>`:''}`;
    const bindings=slotBindings(l);
    if(bindings.length&&!isSolid)source+=`<label title="插入时按当前台词取背景、说话人、差分或常驻对象，保存到当前实例；手动换图改为固定素材">素材槽 ${l.id} · 绑定<select data-slot-bind>${opts(bindings,l.extra?.素材绑定||'')}</select></label>`;
    const fields=video?[{key:'in',name:'素材入点（秒）',min:0,max:6000,step:.01},{key:'loop',name:'循环',options:[{label:'不循环',value:'0'},{label:'循环',value:'1'}]},{key:'key',name:'超级键',options:[{label:'不抠像',value:'none'},{label:'绿幕',value:'green'},{label:'蓝幕',value:'blue'},{label:'自定义颜色',value:'custom'}]},{key:'keycolor',name:'抠像颜色',type:'color'},{key:'tolerance',name:'抠像容差',min:0,max:100,step:1},{key:'softness',name:'抠像柔边',min:0,max:100,step:1},{key:'spill',name:'溢色抑制',min:0,max:100,step:1},{key:'edge',name:'边缘收缩',min:-100,max:100,step:1},{key:'feather',name:'边缘羽化',min:0,max:100,step:1}]:[];
    const alignStrip=['角色','常驻立绘','视频','文字','组合'].includes(owner?.type)&&!isAdjust
      ? `<div class="cm-align-strip" role="toolbar" aria-label="画布对齐">
          <span class="cm-align-lbl">对齐</span>
          <button type="button" data-cm="align:left" title="左对齐画布">左</button>
          <button type="button" data-cm="align:cx" title="水平居中">中</button>
          <button type="button" data-cm="align:right" title="右对齐画布">右</button>
          <button type="button" data-cm="align:top" title="顶对齐画布">顶</button>
          <button type="button" data-cm="align:cy" title="垂直居中">纵</button>
          <button type="button" data-cm="align:bottom" title="底对齐画布">底</button>
          <button type="button" data-cm="align:fit" title="适配画布大小 (Ctrl+Alt+F)">适配</button>
        </div>` : '';
    box.innerHTML=tabs+`<div class="cm-insp-body"><div class="cm-insp-title"><b>${icon(ico[l.type]||'box')}${fx?'特效图层':'图层信息'}</b><span class="grow"></span>${!fx&&l.type!=='组合'?btn('park','候场','','','移回容器设置，不丢关键帧'):''}${btn('copy','', 'copy','','复制图层')}${fx?btn('remove','','trash','','移除效果'):''}</div>
      ${l.lock?`<div class="cm-line">图层已锁定 ${btn('lock:'+l.id,'解锁','unlock')}</div>`:''}
      ${alignStrip}
      ${fxMissingNotice(l)}
      <fieldset ${l.lock?'disabled':''}><label>${fx?'效果':'图层'}名称<input data-l="name" value="${esc(l.name)}" maxlength="54"></label>${source}
      ${originLabel()}
      ${fx||isNull?'':`<div class="cm-line">${btn('wrap','新建外层组合')}${l.parent?btn('select:'+l.parent,'返回上层'):''}</div>`}
      ${fields.length?`<h3>${esc(def?.name||'视频')} · 参数</h3>${fields.map(p=>`<label>${esc(p.name)}${p.options?`<select data-param="${p.key}">${opts(p.options.map(o=>[o.value,o.label]),l.p[p.key])}</select>`:p.type==='color'||p.type==='text'?`<input data-param="${p.key}" type="${p.type}" value="${esc(l.p[p.key])}">`:`<input data-param="${p.key}" type="text" inputmode="decimal" data-scrub data-step="${p.step||1}" min="${p.min??''}" max="${p.max??''}" value="${esc(l.p[p.key])}">`}</label>`).join('')}`:''}
      </fieldset>${templatePanels(l)}</div>`;
    const nb=box.querySelector('.cm-insp-body');if(nb)nb.scrollTop=top;
  }
  function fxMissingNotice(l){
    const fx=l.type==='效果',isAdjust=l.fx==='adjust.layer',isTransform=String(l.fx||'').startsWith('transform.'),def=defs.get(l.fx);
    return fx&&!def&&!isAdjust&&!isTransform?`<p role="status">缺失效果 ${esc(l.fx)}，保留原数据，请检查版本。</p>`:'';
  }
  function mount(){
    if($('#cmCanvas'))return;
    root.innerHTML=`<header id="cmHead"></header><nav id="cmMenuBar" aria-label="演出台菜单栏"></nav><div id="cmTabsBar" role="tablist" aria-label="合成标签"></div><div id="cmToolStrip"></div><section id="cmRack"></section><aside id="cmLibrary"></aside>
      <div class="cm-preview"><div id="cmViewport"><div id="cmStage"><canvas width="1920" height="1080" id="cmCanvas"></canvas><div id="cmSafeArea" aria-hidden="true"><i class="cm-safe-out"></i><i class="cm-safe-in"></i></div><svg id="cmMotionPath" aria-hidden="true" viewBox="0 0 1920 1080" preserveAspectRatio="none"></svg><div id="cmSelection" hidden><i data-handle="nw" class="cm-h cm-h-nw" title="缩放"></i><i data-handle="n" class="cm-h cm-h-n" title="缩放"></i><i data-handle="ne" class="cm-h cm-h-ne" title="缩放"></i><i data-handle="e" class="cm-h cm-h-e" title="缩放"></i><i data-handle="se" class="cm-h cm-h-se" title="缩放"></i><i data-handle="s" class="cm-h cm-h-s" title="缩放"></i><i data-handle="sw" class="cm-h cm-h-sw" title="缩放"></i><i data-handle="w" class="cm-h cm-h-w" title="缩放"></i><i data-handle="rotate" class="cm-h cm-h-rotate" title="拖动旋转"></i><b id="cmAnchor" title="中心锚点（Y 工具可拖动）"></b></div><button id="cmWarn" hidden></button><div id="swEmpty" hidden><span></span><button class="primary"></button></div></div></div>
      <div class="cm-line cm-player">
        <div class="cm-pl-group cm-pl-time">
          <button type="button" id="cmTimeFmtBtn" data-cm="cycleTimeFmt" title="切换时间显示格式：秒 / 时间码 / 帧号">秒</button>
          <output id="cmClock"></output>
        </div>
        <i class="cm-pl-sep" aria-hidden="true"></i>
        <div class="cm-pl-group cm-pl-transport">
          ${btn('seekFirst','|‹','','','第一帧 · Home')}${btn('prev','','prev','','上一帧 · ←')}<button id="cmPlay" data-cm="play" class="primary"></button>${btn('next','','next','','下一帧 · →')}${btn('seekLast','›|','','','最后一帧 · End')}${btn('loop','','loop','on','循环播放')}
        </div>
        <i class="cm-pl-sep" aria-hidden="true"></i>
        <div class="cm-pl-group cm-pl-view">
          <select id="cmPlaySpeed" aria-label="播放倍速" title="播放倍速"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select>
          <select id="cmPreviewRes" aria-label="预览分辨率" title="预览分辨率"><option value="1" selected>完整</option><option value="0.5">1/2</option><option value="0.25">1/4</option></select>
          <button id="cmViewZoom" data-cm="resetView" title="重置画布视图（滚轮缩放 · 空格拖拽平移）">100%</button>
          <select id="cmViewZoomPreset" aria-label="画布缩放预设" title="画布缩放预设"><option value="">视图</option><option value="1">适应</option><option value="0.5">50%</option><option value="1">100%</option><option value="2">200%</option></select>
          ${btn('snapPng','','camera','','导出当前帧为 PNG')}
        </div>
        <i class="cm-pl-sep" aria-hidden="true"></i>
        <div class="cm-pl-group cm-pl-frame">第<input id="cmFrame" type="number" min="0" aria-label="当前帧">帧</div>
      </div></div>
      <aside id="cmControls"></aside><section class="cm-bottom"><div id="cmResize" title="上下拖动调整时间轴高度"></div><div class="cm-line cm-tools"><b>图层时间轴</b>${btn('undo','','undo','','撤销 Ctrl+Z')}${btn('redo','','redo','','重做 Ctrl+Y')}<i></i>${btn('up','','arrow-up','','上移图层')}${btn('down','','arrow-down','','下移图层')}${btn('copy','','copy','','复制图层')}${btn('remove','','trash','','删除图层')}<i></i><button type="button" id="cmGraphBtn" data-cm="graphToggle" title="切换速度/值曲线图形编辑器 (Shift+F3)">∿ 图形编辑器</button>${btn('beat','添加标记','pin','','在当前帧添加标记 · M / 双击时间尺')}${btn('marquee','框选','','','框选片段与关键帧 · Shift 加拖动')}${btn('avoid','角色避让','','','开启后按起始左右顺序自动分开角色和常驻立绘；对碰或交叉走位时可改为自由叠放')}${btn('ghost','淡影','','','显示角色前后两个关键姿势')}<button id="swCarry" hidden></button><span class="grow"></span>
      <input id="cmTlFilter" type="search" placeholder="筛选图层…" aria-label="筛选时间轴图层" value="">
      <div class="cm-tl-pills" role="group" aria-label="图层快捷过滤">
        <button type="button" data-cm="tlCat:all" class="on" title="显示全部图层">全部</button>
        <button type="button" data-cm="tlCat:anim" title="只看有动画关键帧的图层">动画</button>
        <button type="button" data-cm="tlCat:fx" title="只看效果或挂载效果的图层">效果</button>
        <button type="button" data-cm="tlCat:av" title="只看视频和音效图层">音视</button>
        <button type="button" id="cmShyToggle" data-cm="toggleShyView" title="显示或隐藏标记为 Shy（次要）的图层">Shy</button>
      </div>
      ${btn('out','','zoom-out','','缩小时间轴')}<input id="cmZoomSlider" type="range" min="0" max="6" step="0.05" value="0" aria-label="时间轴缩放滑条"><span id="cmZoom"></span>${btn('in','','zoom-in','','放大时间轴')}</div>
      <div id="cmTracks" class="cm-scroll"></div><div id="cmGraphPane" hidden></div></section>`;
  }
  function layerHasAnim(l){
    if((l.keys?.length||0)>1)return true;
    if(PT&&PT.hasAny(l))return true;
    return localEffects(l.id).some(f=>(f.keys?.length||0)>1||PT?.hasAny(f));
  }
  function timeline(){
    const sc=$('#cmTracks'),x=sc.scrollLeft,y=sc.scrollTop;
    const ae=document.activeElement;
    if(ae&&sc.contains(ae)&&typeof ae.blur==='function'){const prev=suppressChange;suppressChange=true;try{ae.blur();}finally{suppressChange=prev;}}
    const shown=onStage(),byId=new Map(shown.map(x=>[x.id,x]));
    const isFoldedFx=l=>!showFxRows&&l.type==='效果'&&l.target>0&&String(l.fx||'').startsWith('color.');
    const parentOf=l=>(byId.get(l?.target)??l)?.parent||0;
    if(compScope&&!byId.has(compScope))compScope=0;
    syncSelIds();
    const qLow=tlFilter.trim().toLowerCase();
    const matchFilter=l=>{
      if(!showShy&&l.extra?.shy)return false;
      if(qLow&&!`${l.name} ${l.type} ${l.fx||''}`.toLowerCase().includes(qLow))return false;
      if(tlCat==='anim')return layerHasAnim(l);
      if(tlCat==='fx')return l.type==='效果'||localEffects(l.id).length>0;
      if(tlCat==='av')return l.type==='视频'||l.type==='音效';
      if(tlCat==='shy')return !!l.extra?.shy;
      return true;
    };
    const scope=compScope,rows=shown.filter(l=>parentOf(l)===scope&&!isFoldedFx(l)&&matchFilter(l));
    const path=[];for(let g=byId.get(scope);g&&path.length<6;g=byId.get(g.parent))path.unshift(btn('openPrecomp:'+g.id,esc(g.name),'','','所在折叠模板'));
    const scopeBar=path.length?`<button type="button" class="cm-scope-up" data-cm="scopeUp" title="返回上一层">‹ 上层</button>${path.join(' › ')}`:'';

    // AE 式时间刻度：按当前缩放与时间格式选「整秒级」主刻度，再细分为较矮的次刻度；
    // 标签只贴主刻度（保证最小间距），不再每条竖线都长满整列。
    const trackW=Math.max(320,(sc.clientWidth-280)*zoom);
    const pxPerSec=trackW/Math.max(0.001,doc.n/doc.fps),pxPerFrame=pxPerSec/Math.max(1,doc.fps);
    const niceSec=[0.02,0.05,0.1,0.2,0.25,0.5,1,2,5,10,15,30,60,120,300,600];
    const majorSec=niceSec.find(x=>x*pxPerSec>=72)||1200;
    let step=Math.max(1,Math.round(majorSec*doc.fps));
    if(doc.n/step>420)step=Math.ceil(doc.n/420);
    let minorStep=0;
    for(const parts of [5,4,2]){
      const mf=Math.max(1,Math.round(step/parts));
      if(mf>=1&&mf<step&&mf*pxPerFrame>=7){minorStep=mf;break;}
    }
    if(minorStep&&doc.n/minorStep>2600)minorStep=Math.ceil(doc.n/2600);
    let tickMarks='',tickLabels='';
    if(minorStep>0){
      for(let f=minorStep;f<doc.n;f+=minorStep){
        if(f%step===0)continue;
        tickMarks+=`<i class="cm-minor-tick" style="left:${timePos(f)}%"></i>`;
      }
    }
    for(let f=0;f<doc.n;f+=step){
      const p=timePos(f);
      tickMarks+=`<i class="cm-major-tick" style="left:${p}%"></i>`;
      tickLabels+=`<span class="cm-tick-label" style="left:${p}%">${esc(fmtTime(f))}</span>`;
    }
    const ticks=tickMarks+tickLabels;
    const wa=aeOps?.getWorkArea(doc);
    const waBar=wa
      ? `<div id="cmWorkArea" style="left:${100*wa.in/doc.n}%;width:${Math.max(.5,100*(wa.out-wa.in)/doc.n)}%" title="工作区：${fmtTime(wa.in)} – ${fmtTime(wa.out)}（拖动边缘调整，B/N 设置起止）"><i data-wa="in"></i><i data-wa="out"></i></div>`
      : `<div id="cmWorkArea" class="is-full" style="left:0%;width:100%" title="工作区（B/N 设置起止，用于循环预览与裁剪）"><i data-wa="in"></i><i data-wa="out"></i></div>`;
    const regions=Array.isArray(doc.regions)?doc.regions:[];
    const rgnHTML=regions.length?`<div class="cm-row cm-region-row"><div class="cm-label">区域</div><div class="cm-region-track">${regions.map(r=>`<span class="cm-region-band ${esc(r.kind||'')}" style="left:${100*r.start/doc.n}%;width:${Math.max(.5,100*(r.end-r.start)/doc.n)}%" title="${esc(r.name||r.kind)} · ${displayTime(r.start)}–${displayTime(r.end)} 秒">${esc(r.name||r.kind)}</span>`).join('')}</div></div>`:'';
    const headNow=now();
    const needleLeft=`calc(var(--cm-label) + 10px + (100% - var(--cm-label) - 20px) * ${timePos(head)/100})`;
    const displayList=layerGroups?layerGroups.arrangeRows(rows.slice().reverse(),doc):rows.slice().reverse().map((l,i)=>({kind:'layer',layer:l,displayIdx:i+1,inFolderId:null,folderLast:false}));
    const selTip=selectedIds.size>1?` · 已选 ${selectedIds.size}`:'';
    const rulerLabel=scopeBar||`<span class="cm-matrix-head" title="${rows.length} 个图层${selTip} · ${doc.fps} 帧/秒"><span class="cm-mh-gap"></span><span class="cm-mh-ic">显</span><span class="cm-mh-ic">独</span><span class="cm-mh-ic">锁</span><span class="cm-mh-idx">#</span><span class="cm-mh-gap"></span><span class="cm-mh-name">源名称 (${rows.length})${selTip}</span><span class="cm-mh-switches"><span>静</span><span>模式</span><span>父级</span></span></span>`;
    sc.innerHTML=`<div class="cm-sheet" style="width:${zoom*100}%"><div class="cm-row cm-ruler"><div class="cm-label">${rulerLabel}</div><div class="cm-track"><div class="cm-ruler-wa">${waBar}</div><div class="cm-ruler-ticks">${ticks}</div></div><button type="button" id="cmScrubGrip" title="拖动播放头；也可在时间尺或时间轴空白处按住拖动" aria-label="拖动播放头" style="left:${needleLeft}"></button></div>${rgnHTML}
    ${displayList.map(item=>{
      if(item.kind==='folder'){
        const f=item,tagCls=f.color?` data-label-color="${esc(f.color)}"`:'';
        return `<div class="cm-row cm-folder-row${f.open?' open':''}" data-folder="${esc(f.id)}"${tagCls}>
        <div class="cm-label cm-layer-label">
          <button type="button" class="cm-expand" data-cm="toggleFolder:${esc(f.id)}" title="${f.open?'收起':'展开'}文件夹「${esc(f.name)}」" aria-expanded="${f.open}">${icon(f.open?'chevron-down':'chevron-right')}</button>
          ${btn('folderFlag:'+f.id+':hidden:'+(f.allHidden?0:1),'',f.allHidden?'eye-off':'eye','cm-ic',f.allHidden?'全部显示':'全部隐藏')}${btn('folderFlag:'+f.id+':solo:'+(f.anySolo?0:1),'','circle-check','cm-ic cm-solo'+(f.anySolo?' on':''),f.anySolo?'取消独奏':'全部独奏')}${btn('folderFlag:'+f.id+':lock:'+(f.allLocked?0:1),'',f.allLocked?'lock':'unlock','cm-ic',f.allLocked?'全部解锁':'全部锁定')}
          <i class="cm-layer-idx" aria-hidden="true"></i>
          <i class="cm-color-tag" data-type="文件夹"${tagCls} aria-hidden="true"></i>
          <button type="button" class="cm-layer-name cm-folder-name" data-cm="toggleFolder:${esc(f.id)}" data-folder-name="${esc(f.id)}" title="${esc(f.name)} · 纯折叠收纳（不影响渲染顺序）· 右键可解散或转模板折叠">${icon('folder')}<span>${esc(f.name)}</span><em class="cm-row-fld-chip">${f.count} 层</em></button>
          <span class="cm-row-switches cm-folder-hint"><small>文件夹</small></span>
        </div>
        <div class="cm-track cm-folder-track"><div class="cm-folder-bar" style="left:${100*f.a/doc.n}%;width:${Math.max(.5,100*(f.b-f.a)/doc.n)}%" title="${esc(f.name)} · ${f.count} 层"></div></div></div>`;
      }
      const l=item.layer,idx=item.displayIdx,open=expanded.has(l.id);
      const props=open?propsTools().rowsHTML(l,headNow,{transformOpen:!transformClosed.has(l.id)}):'';
      const isAdj=l.type==='效果'&&l.fx==='adjust.layer';
      const isCtr=!!(l.extra&&l.extra.isContainer);
      const isPre=l.type==='组合';
      const isNull=isPre&&!!l.extra?.nullObject;
      const isSolid=isSolidLayer(l);
      const isShy=!!l.extra?.shy;
      const childN=isPre?doc.layers.filter(z=>z.parent===l.id).length:0;
      const childFxN=localEffects(l.id).filter(f=>String(f.fx||'').startsWith('color.')).length;
      const badges=(isNull?'<em class="cm-row-pre-chip" title="空对象：只作父级变换控制点，不直接绘制画面">空对象</em>':'')+(isPre&&!isNull?`<em class="cm-row-pre-chip" title="AE 式预合成，双击片段或右键「打开折叠模板」进入编辑">预合成 ${childN}</em>`:'')+(isSolid?'<em class="cm-row-ctr-chip" title="纯色图层：选它可在右侧改颜色">纯色</em>':'')+(isCtr?'<em class="cm-row-ctr-chip" title="已定义为可替换容器">容器</em>':'')+(childFxN?`<em class="cm-row-fx-chip${showFxRows?' on':''}" title="已挂载 ${childFxN} 项调色特效控件；点击展开/收起 fx 子层，选中图层后在右侧「特效控件」编辑">fx ${childFxN}</em>`:'');
      const parentOpts=[[0,'无'],...onStage().filter(g=>g.type==='组合'&&g.id!==l.id&&!g.lock).map(g=>[g.id,g.name])];
      const isMulti=selectedIds.has(l.id)&&selectedIds.size>1;
      const lblColor=l.extra?.colorTag?` data-label-color="${esc(l.extra.colorTag)}"`:'';
      const fldCls=item.inFolderId?` cm-in-folder${item.folderLast?' cm-folder-last':''}`:'';
      const clipPct=100*(l.b-l.a)/doc.n;
      const clipName=clipPct>6?`<span class="cm-clip-name">${esc(l.name)}</span>`:'';
      return `<div class="cm-row cm-layer-row ${l.id===selected?'selected':''}${isMulti?' multi-sel':''} ${l.hidden?'muted':''}${open?' expanded':''}${isShy?' is-shy':''}${fldCls}" data-row="${l.id}">
      <div class="cm-label cm-layer-label">
        <button type="button" class="cm-expand" data-cm="expand:${l.id}" title="${open?'收起':'展开'}「${esc(l.name)}」的可动画属性" aria-label="${open?'收起':'展开'}「${esc(l.name)}」的可动画属性" aria-expanded="${open}">${icon(open?'chevron-down':'chevron-right')}</button>
        ${btn('eye:'+l.id,'',l.hidden?'eye-off':'eye','cm-ic',l.hidden?'显示':'隐藏')}${btn('solo:'+l.id,'','circle-check','cm-ic cm-solo'+(l.extra?.solo?' on':''),l.extra?.solo?'取消独奏':'独奏')}${btn('lock:'+l.id,'',l.lock?'lock':'unlock','cm-ic',l.lock?'解锁':'锁定')}
        <i class="cm-layer-idx" draggable="true" data-layer-drag="${l.id}" title="上下拖动调整图层顺序">${idx}</i>
        <button type="button" class="cm-color-tag" data-type="${esc(l.type)}" data-color-tag="${l.id}"${lblColor} title="点击修改标签颜色（${esc(l.type)}）" aria-label="修改 ${esc(l.name)} 标签颜色"></button>
        <button type="button" class="cm-layer-name" draggable="true" data-layer-drag="${l.id}" data-cm="select:${l.id}" data-layer-name="${l.id}" title="${esc(l.name)} · 双击重命名 · 拖动排序 · 右键更多">${icon(isNull?'crosshair':(ico[l.type]||'box'))}<span>${esc(l.name)}</span>${badges}</button>
        <span class="cm-row-switches">
          <button type="button" class="cm-ic cm-shy-ic${isShy?' on':''}" data-cm="toggleShy:${l.id}" title="${isShy?'取消 Shy 标记':'标记为 Shy（配合工具栏 Shy 按钮隐藏次要层）'}" aria-label="Shy 开关" aria-pressed="${isShy}">●</button>
          <select data-row-blend="${l.id}" title="混合模式" aria-label="混合模式"${l.lock?' disabled':''}>${opts(Object.keys(E.blends),l.blend)}</select>
          <select data-row-parent="${l.id}" title="父子级绑定" aria-label="父级绑定"${l.lock?' disabled':''}>${opts(parentOpts,l.parent||0)}</select>
        </span>
      </div>
      <div class="cm-track" data-id="${l.id}"><div class="cm-clip" data-type="${l.type}"${lblColor} style="left:${100*l.a/doc.n}%;width:${clipPct}%" title="${esc(l.name)} · ${fmtTime(l.a)} 至 ${fmtTime(l.b)}">${clipName}<i data-trim="a"></i><i data-trim="b"></i></div>
      ${l.keys.map(k=>`<button class="cm-dot${k.e&&k.e!=='匀速'?' ease':''}" data-id="${l.id}" data-key="${k.t}" data-ease="${esc(k.e||'平滑')}" style="left:${timePos(k.t)}%" title="${fmtTime(k.t)} · 第 ${k.t} 帧 · ${k.e}"></button>`).join('')}${(l.flipKeys||[]).map(k=>`<button class="cm-flip-dot" data-id="${l.id}" data-flip-key="${k.t}" style="left:${timePos(k.t)}%" aria-label="第 ${k.t} 帧翻转关键帧" title="第 ${k.t} 帧 · 水平${k.x===null?'沿用':k.x?'开':'关'} · 垂直${k.y===null?'沿用':k.y?'开':'关'}"></button>`).join('')}</div></div>${props}`;
    }).join('')}
      <div id="cmNeedle" style="left:${needleLeft}"><output id="cmScrubTip" aria-hidden="true"></output></div></div>`;
    for(const key of selectedPropKeys){
      const [oid,tok,tk]=key.split('|');
      const d=sc.querySelector(`.cm-prop-dot[data-owner="${oid}"][data-token="${tok}"][data-prop-key="${tk}"]`);
      if(d)d.classList.add('picked');
    }
    motion.beats();sc.scrollLeft=x;sc.scrollTop=y;
    const zEl=$('#cmZoom');if(zEl)zEl.textContent=zoom+'×';
    const zs=$('#cmZoomSlider');if(zs&&document.activeElement!==zs)zs.value=String(Math.log2(clamp(zoom,1,64)));
    root.querySelectorAll('[data-cm^="tlCat:"]').forEach(b=>b.classList.toggle('on',b.dataset.cm==='tlCat:'+tlCat));
    const shyBtn=$('#cmShyToggle');if(shyBtn){shyBtn.classList.toggle('on',!showShy);shyBtn.title=showShy?'当前显示 Shy 图层；点击隐藏':'当前已隐藏 Shy 图层；点击显示';}
    renderGraph();
    for(const [act,count] of [['undo',undoStack.length],['redo',redoStack.length]]){const el=$(`[data-cm="${act}"]`);if(el)el.disabled=!count;}
  }
  function renderTabs(){
    const bar=$('#cmTabsBar');if(!bar||!compTabs)return;
    if(doc)compTabs.syncDoc(doc,selected);
    if(page==='edit'&&doc&&compTabs.active()==='home')compTabs.openMain(doc.name||'主演出');
    bar.innerHTML=compTabs.html();
  }
  function openCompTab(layer){
    if(!active||!doc||!layer||!compTabs)return;
    if(page==='edit')compTabs.saveHead(compTabs.active(),head);
    compTabs.openLayer(layer);page='edit';group='效果预设';inspTab='fx';selected=layer.id;head=clamp(compTabs.headOf(compTabs.active(),here(layer)),0,doc.n-1);
    render();
  }
  function activateComp(id){
    if(!compTabs||!doc)return;
    if(!id||id==='home'){compTabs.activate('home');page='hub';render();return;}
    const tab=compTabs.tabs().find(t=>t.id===id);
    if(!tab){compTabs.activate('home');page='hub';render();return;}
    compTabs.activate(id);page='edit';group='图层';
    if(tab.layerId!=null){const l=doc.layers.find(x=>x.id===tab.layerId);if(l){selected=l.id;head=clamp(compTabs.headOf(id,here(l)),0,doc.n-1);}}
    else head=clamp(compTabs.headOf(id,head),0,doc.n-1);
    render();
  }
  function switchComp(id){
    if(!compTabs||!doc)return;
    if(page==='edit')compTabs.saveHead(compTabs.active(),head);
    activateComp(id);
  }
  function hubStats(){
    const allSlots=(doc?.layers||[]).filter(MW.Containers.isSlot);
    const mine=templates.filter(x=>!x.builtIn).length;
    const builtin=templates.filter(x=>x.builtIn).length;
    const sys=(MW.SystemPanels?.list?.()||[]).length;
    const used=MW.lines().filter(s=>s.trim().startsWith('<compose>:')).length;
    return {containers:allSlots.length,onStage:allSlots.filter(l=>!l.off).length,mine,sys,builtin,used};
  }
  function renderHubPage(){
    const host=$('#cmRack');if(!host||!StageHub)return;
    const dirty=savedState!==E.encode(doc);
    const stateLabel=dirty?'有修改':selectedTemplate?'已保存':instance?'剧本实例':'草稿';
    const onStageN=doc?doc.layers.filter(l=>MW.Containers.enabled(l,doc)).length:0;
    StageHub.renderHub(host,{
      esc,icon,doc,
      stats:hubStats(),
      resume:doc?{
        name:doc.name||'未命名演出',
        dirty,
        stateLabel,
        summary:`${displayTime(doc.n)} 秒 · ${onStageN} 个图层 · 停在第 ${head} 帧`,
      }:null,
    });
  }
  function createFreshComp(kind,opt={}){
    stop();
    let d;
    if(kind==='impact'){
      d=fresh(false);
      d.name=opt.name||'全屏震屏 / 闪烁';
      const sh=make(d,'效果','',0,Math.min(d.n,Math.max(12,Math.round(d.fps*0.5))),'fx.shake','震屏');
      sh.p.strength='22';
      const fl=make(d,'效果','',0,Math.min(d.n,Math.max(6,Math.round(d.fps*0.25))),'fx.flash','白闪');
      fl.p.alpha='0.6';
    }else if(kind==='duet'){
      d=fresh(false);
      d.name=opt.name||'双人立绘互动';
      d.avoid=false;
      const a=make(d,'角色','bai-normal'),b=make(d,'角色','hei-normal');
      a.keys=[E.numKey(0,520,580,95,0,100),E.numKey(Math.min(d.n-1,Math.round(d.fps*0.4)),580,570,100,0,100)];
      b.keys=[E.numKey(0,1400,580,95,0,100)];
    }else{
      d=fresh(false);
      if(opt.name)d.name=opt.name;
      if(Number.isFinite(opt.seconds)&&opt.seconds>0)d=E.retime(d,Math.max(1,Math.round(opt.seconds*d.fps)));
    }
    replace(d);
    page='edit';group='效果预设';inspTab='fx';
    compTabs?.openMain(doc.name||'主演出');
    render();
    MW.toast(`已创建「${doc.name}」，可直接从左侧拖入容器与素材`,'ok',2000);
  }
  function renderTemplatesPage(){
    const host=$('#cmRack');if(!host)return;
    const rows=templates.map((item,i)=>({item,i}));
    const mineAll=rows.filter(x=>!x.item.builtIn);
    const builtinAll=rows.filter(x=>x.item.builtIn);
    const sysAll=MW.SystemPanels?.list?.()||[];
    const scriptAll=MW.lines().map((s,i)=>({s,i})).filter(x=>x.s.trim().startsWith('<compose>:'));
    const q=tplQuery.trim().toLowerCase();
    const sysGroupName=g=>MW.SystemPanels?.groupOf?.(g)?.name||RackHall?.groupLabel?.(g)||g||'规则模板';
    const sysGroupOrder=[];
    const sysCounts=new Map();
    for(const p of sysAll){
      const g=p.group||'other';
      if(!sysCounts.has(g)){sysGroupOrder.push(g);sysCounts.set(g,0);}
      sysCounts.set(g,sysCounts.get(g)+1);
    }
    const matchText=(...parts)=>!q||parts.some(v=>String(v||'').toLowerCase().includes(q));
    const mine=mineAll.filter(({item})=>matchText(item.name,item.doc,item.desc));
    const builtin=builtinAll.filter(({item})=>matchText(item.name,item.doc,item.desc));
    const sysFiltered=sysAll.filter(p=>{
      if(tplTab==='sys'&&tplSysGroup!=='all'&&(p.group||'other')!==tplSysGroup)return false;
      return matchText(p.name,p.doc,sysGroupName(p.group),p.id);
    });
    const scriptLines=scriptAll.filter(({s,i})=>matchText(nameOf(s),s,`第 ${i+1} 行`));
    const totalAll=mineAll.length+builtinAll.length+sysAll.length+scriptAll.length;
    const show=k=>tplTab==='all'||tplTab===k;
    const cardMetaOf=item=>{
      const d=getTplDoc(item);
      if(!d)return {layers:0,dur:''};
      const layers=d.layers.filter(MW.Containers.isSlot).length;
      const sec=Math.max(0.1,d.n/(d.fps||30));
      return {layers,dur:(sec>=10?sec.toFixed(0):sec.toFixed(1))+'s'};
    };
    const card=({item,i})=>{
      const meta=cardMetaOf(item);
      const desc=MW.Containers.cleanTplDoc?MW.Containers.cleanTplDoc(item):String(item.doc||item.desc||'预设动作与图层编排').slice(0,36);
      const metaText=[meta.layers?meta.layers+' 层':'',meta.dur].filter(Boolean).join(' · ');
      const actions=item.builtIn
        ? `${btn('open:'+i,'预览','eye','is-primary-ghost','预览并替换容器')}${btn('reuse:'+i,'复制','copy','','复制为我的演出')}${btn('cast:'+i,'换角','user','','换角套用')}`
        : `${btn('open:'+i,'预览','eye','is-primary-ghost','预览并替换容器')}${btn('reuse:'+i,'套用','copy','','套用副本')}${btn('cast:'+i,'换角','user','','换角套用')}${btn('delete:'+i,'','trash','danger is-icon','删除模板')}`;
      return `<article class="cm-tpl-card${item.builtIn?' is-builtin':''}" data-tpl-card="${esc(item.id||i)}">
        <button type="button" class="cm-tpl-card-main" data-cm="open:${i}" title="${esc(item.name+' · '+desc)}">
          <div class="cm-tpl-cover" aria-hidden="true">
            <canvas class="cm-tpl-cv" width="384" height="216" data-tpl-idx="${i}"></canvas>
            ${metaText?`<span class="cm-tpl-cv-meta">${esc(metaText)}</span>`:''}
            <span class="cm-tpl-play-bar"><i></i></span>
          </div>
          <span class="cm-tpl-meta"><b>${esc(item.name)}</b><small>${esc(desc)}</small></span>
        </button>
        <div class="cm-tpl-card-actions">${actions}</div>
      </article>`;
    };
    const groupedSysHTML=()=>{
      if(!sysFiltered.length||!RackHall)return '';
      if(tplTab==='sys'&&tplSysGroup!=='all'){
        return `<div class="cr-tpl-grid" data-cards="tpl">${sysFiltered.map(p=>RackHall.templateCardHTML(p,{esc,active:false})).join('')}</div>`;
      }
      const buckets=new Map();
      for(const p of sysFiltered){
        const g=p.group||'other';
        if(!buckets.has(g))buckets.set(g,[]);
        buckets.get(g).push(p);
      }
      return sysGroupOrder.filter(g=>buckets.has(g)).map(g=>{
        const list=buckets.get(g);
        return `<div class="cm-tpl-subsec">
          <div class="cm-tpl-subhead"><span>${esc(sysGroupName(g))}</span><em>${list.length}</em></div>
          <div class="cr-tpl-grid" data-cards="tpl">${list.map(p=>RackHall.templateCardHTML(p,{esc,active:false})).join('')}</div>
        </div>`;
      }).join('');
    };
    const navItem=(k,label,ic,count,active)=>`<button type="button" role="tab" aria-selected="${active}" class="cm-tpl-nav-item${active?' active':''}" data-cm="tplTab:${k}"><span class="cm-tpl-nav-lbl">${icon(ic)}<span>${esc(label)}</span></span><em class="cm-tpl-count">${count}</em></button>`;
    const subNavHTML=sysGroupOrder.map(g=>{
      const on=tplTab==='sys'&&tplSysGroup===g;
      return `<button type="button" class="cm-tpl-subnav-item${on?' active':''}" data-cm="tplSys:${esc(g)}"><span>${esc(sysGroupName(g))}</span><em class="cm-tpl-count">${sysCounts.get(g)}</em></button>`;
    }).join('');
    const headTitle=tplTab==='mine'?'我的模板'
      :tplTab==='builtin'?'内置示例'
      :tplTab==='used'?'当前剧本已用'
      :tplTab==='sys'?(tplSysGroup==='all'?'系统规则模板':`系统规则 · ${sysGroupName(tplSysGroup)}`)
      :'全部模板';
    const shownCount=(show('mine')?mine.length:0)+(show('builtin')?builtin.length:0)+(show('sys')?sysFiltered.length:0)+(show('used')?scriptLines.length:0);
    const mineSection=show('mine')?(()=>{
      if(mine.length){
        return `<section class="cm-tpl-sec"><header class="cr-sec-head"><b>${icon('sparkle')}我的模板</b><small>${mine.length} 个</small></header><div class="cm-tpl-grid">${mine.map((r,idx)=>card(r,idx)).join('')}</div></section>`;
      }
      if(q)return '';
      if(tplTab==='all'){
        return `<div class="cm-tpl-empty-strip" role="status">
          <span class="cm-tpl-strip-ico">${icon('sparkle')}</span>
          <div class="cm-tpl-strip-copy"><b>还没有自存模板</b><small>在时间轴调好动作后保存到这里，方便跨剧本一键套用与换角。</small></div>
          <div class="cm-tpl-strip-acts">${btn('save','保存当前','save','')}${btn('newCompPreset','新建演出','plus','primary')}</div>
        </div>`;
      }
      return `<section class="cm-tpl-sec"><div class="cm-tpl-empty-card" role="status"><span class="cm-tpl-empty-ico">${icon('layers')}</span><b>还没有我的模板</b><p>在时间轴或编辑容器里调整好动作后，点击「保存当前为模板」就会出现在这里。</p><div class="cm-tpl-empty-acts">${btn('save','保存当前为模板','save','')}${btn('newCompPreset','新建演出项目','plus','primary')}</div></div></section>`;
    })():'';
    const builtinSection=show('builtin')&&(!q||builtin.length)?`<section class="cm-tpl-sec"><header class="cr-sec-head"><b>${icon('film')}内置示例</b><small>${builtin.length} 个 · 开箱即用，点击预览替换容器</small></header>${builtin.length?`<div class="cm-tpl-grid">${builtin.map((r,idx)=>card(r,idx)).join('')}</div>`:'<p class="cm-tpl-note">暂无内置示例模板。</p>'}</section>`:'';
    const sysSingle=tplTab==='sys'&&tplSysGroup!=='all';
    const sysSection=show('sys')&&(!q||sysFiltered.length)?`<section class="cm-tpl-sec">${sysSingle?'':`<header class="cr-sec-head"><b>${icon('sliders-horizontal')}系统规则模板</b><small>${sysFiltered.length} 个 · 悬停预览微动画</small></header>`}${sysFiltered.length?groupedSysHTML():'<p class="cm-tpl-note">当前没有可用的系统规则模板。</p>'}</section>`:'';
    const usedSection=show('used')&&((tplTab==='used')||scriptLines.length>0)&&(!q||scriptLines.length)?`<section class="cm-tpl-sec"><header class="cr-sec-head"><b>${icon('book-open-text')}当前剧本已用演出</b><small>${scriptLines.length} 条</small></header>${scriptLines.length?`<div class="cm-tpl-scripts">${scriptLines.map(({s,i})=>`<button type="button" class="cm-tpl-script" data-cm="edit:${i+1}"><span class="cm-tpl-script-no">第 ${i+1} 行</span><b>${esc(nameOf(s)||'未命名演出')}</b><span class="cm-tpl-script-go">编辑${icon('chevron-right')}</span></button>`).join('')}</div>`:`<div class="cm-tpl-empty-card is-slim" role="status"><span class="cm-tpl-empty-ico">${icon('book-open-text')}</span><b>当前剧本还没有插入演出</b><p>在时间轴编排完成后点击右上角「应用到剧本」，这里就会列出每一条已用演出。</p></div>`}</section>`:'';
    const noHits=q&&shownCount===0?`<div class="cm-tpl-empty-card" role="status"><span class="cm-tpl-empty-ico">${icon('search')}</span><b>没有找到「${esc(tplQuery)}」相关模板</b><p>试试更换关键词，或清空搜索查看全部分类。</p><div class="cm-tpl-empty-acts">${btn('tplClearSearch','清空搜索','close','primary')}</div></div>`:'';
    const headHint=q?`筛选中 · “${esc(tplQuery)}”`:'点卡片先预览与替换容器，不抢占时间轴';
    host.innerHTML=`<div class="cm-tpl-page">
      <aside class="cm-tpl-rail" aria-label="模板分类与操作">
        <div class="cm-tpl-search">
          ${icon('search')}
          <input id="cmTplSearch" type="text" autocomplete="off" value="${esc(tplQuery)}" placeholder="搜索模板名称或说明…" aria-label="搜索模板">
          ${q?`<button type="button" class="cm-tpl-search-clr" data-cm="tplClearSearch" title="清空搜索" aria-label="清空搜索">${icon('close')}</button>`:''}
        </div>
        <nav class="cm-tpl-nav" role="tablist" aria-label="模板分类">
          ${navItem('all','全部模板','grid',totalAll,tplTab==='all')}
          ${navItem('mine','我的模板','sparkle',mineAll.length,tplTab==='mine')}
          ${navItem('builtin','内置示例','film',builtinAll.length,tplTab==='builtin')}
          ${navItem('sys','系统规则','sliders-horizontal',sysAll.length,tplTab==='sys'&&tplSysGroup==='all')}
          ${subNavHTML?`<div class="cm-tpl-subnav" role="group" aria-label="系统规则子类">${subNavHTML}</div>`:''}
          ${navItem('used','当前剧本已用','book-open-text',scriptAll.length,tplTab==='used')}
        </nav>
        <div class="cm-tpl-rail-foot">
          ${btn('newCompPreset','新建演出项目','plus','cm-tpl-foot-primary')}
          ${btn('save','保存当前为模板','save','cm-tpl-foot-btn')}
          <div class="cm-tpl-foot-row">
            ${btn('import','导入','import','cm-tpl-foot-btn','导入模板文件')}
            ${btn('download','导出','download','cm-tpl-foot-btn','导出当前模板')}
          </div>
        </div>
      </aside>
      <section class="cm-tpl-main" aria-label="${esc(headTitle)}">
        <header class="cm-tpl-head">
          <div class="cm-tpl-head-title"><h2>${esc(headTitle)}</h2><span class="cm-tpl-head-badge">${shownCount} 项</span></div>
          <div class="cm-tpl-head-side"><small>${headHint}</small>${q?btn('tplClearSearch','清空搜索','close','cm-tpl-mini'):''}</div>
        </header>
        <div class="cm-tpl-body">
          ${noHits||`${mineSection}${builtinSection}${sysSection}${usedSection}`}
        </div>
      </section>
    </div>`;
    stopTplHover();
    paintTemplateCards(host);
    host.querySelectorAll('.cm-tpl-card').forEach(cardEl=>{
      cardEl.addEventListener('pointerenter',()=>startTplHover(cardEl));
      cardEl.addEventListener('pointerleave',()=>{if(tplHoverCard===cardEl)stopTplHover();});
    });
  }
  function render(){
    if(!active||!doc||!cat)return;
    mount();root.querySelectorAll("#swGuide").forEach(el=>el.remove());document.body.dataset.cmPage=page;toolbar();
    MW.Atelier.locator();MW.Atelier.drawer();
    if(page==='hub'){renderHubPage();return;}
    if(page==='rack'){rack.refresh();return;}
    if(page==='templates'){renderTemplatesPage();return;}
    if(!onStage().includes(current()))selected=onStage().find(l=>l.type==='角色')?.id??onStage().at(-1)?.id;
    const guard=$('[data-cm=avoid]'),on=doc.avoid!==false;
    guard.setAttribute('aria-pressed',String(on));guard.classList.toggle('on',on);
    guard.textContent=on?'角色避让':'自由叠放';guard.setAttribute('aria-label',guard.textContent);
    library();inspector();timeline();sync();
  }
  function openPage(next){
    stop();A.releaseVideos();
    if(next==='script'){exit();MW.setMode('avg');return;}
    if(next==='hub'){
      if(page==='edit')compTabs?.saveHead(compTabs.active(),head);
      compTabs?.activate('home');page='hub';render();return;
    }
    if(next==='rack'){
      if(page==='edit')compTabs?.saveHead(compTabs.active(),head);
      compTabs?.activate('home');page='rack';render();return;
    }
    if(next==='templates'){
      if(page==='edit')compTabs?.saveHead(compTabs.active(),head);
      compTabs?.activate('home');page='templates';render();return;
    }
    if(next==='edit'){
      group='效果预设';inspTab='fx';
      if(!compTabs||compTabs.active()==='home'){
        compTabs?.openMain(doc?.name||'主演出');
      }
    }
    page=next;render();
  }
  // 容器设置空态模板：直接在当前草稿里补容器，随后由容器设置刷新卡片并记一次撤销。
  function template(kind){
    if(kind==='battle'){replace(fresh(true));return -1;}
    const d=doc;if(!d)return 0;
    const isSlot=l=>MW.Containers.isSlot(l);
    const before=d.layers.length;
    remember();
    try{
      const firstBg=()=>sources('场景')[0]?.[0]||'bg:street';
      const addBg=()=>{if(!d.layers.some(l=>isSlot(l)&&l.type==='场景'))make(d,'场景',firstBg());};
      if(kind==='dialog'){
        addBg();
        if(!d.layers.some(l=>l.type==='角色'&&isSlot(l)))make(d,'角色','bai-normal');
        if(!d.layers.some(l=>l.type==='文字'&&isSlot(l)))make(d,'文字','第一句台词',0,d.n,'text.title','台词');
      }else if(kind==='standing'){
        addBg();
        if(!d.layers.some(l=>l.type==='常驻立绘'&&isSlot(l))){const l=make(d,'常驻立绘','bai-normal',0,d.n,'','常驻立绘');l.off=false;}
      }else if(kind==='fromScript'){
        const m=MW.S.summary||{};
        addBg();
        const chars=(m.characters||[]).slice(0,3);let added=0;
        for(const c of chars){
          const anim=c.portraits?.[c.subtype]||c.portraits?.default||m.mediaAssets?.[c.animation];
          if(!anim||anim==='NA')continue;
          if(d.layers.some(l=>l.type==='角色'&&isSlot(l)&&l.src===anim))continue;
          const l=make(d,'角色',anim,0,d.n,'',(c.name||'角色')+'容器');l.name=(c.name||'角色')+'容器';l.off=false;added++;
        }
        if(!added&&!d.layers.some(l=>l.type==='角色'&&isSlot(l)))make(d,'角色','bai-normal');
        const aud=(m.mediaByType?.Audio||[])[0];
        if(aud&&!d.layers.some(l=>l.type==='音效'&&isSlot(l)&&l.src===aud))make(d,'音效',aud,0,d.n,'','剧本音效');
      }else{
        undoStack.pop();return 0;
      }
      const added=d.layers.length-before;
      if(!added){undoStack.pop();return 0;}
      return added;
    }catch(e){undoStack.pop();throw e;}
  }
  const rack=MW.Containers.create({root,icon,ico,btn,opts,sources,doc:()=>doc,select,upload,open:openPage,
    templates:()=>templates,
    useTemplate(item){if(!item)return;openTemplatePreview(item,'reuse');},
    newFromContainer(l){
      if(!l)return;
      stop();
      const d=fresh(false);
      d.name=`${l.name||'新演出'}`;
      const copy=JSON.parse(JSON.stringify(l));
      copy.id=E.nextId?E.nextId(d):((d.layers.reduce((m,x)=>Math.max(m,x.id||0),0))+1);
      copy.off=false;copy.target=0;copy.parent=0;
      d.layers.push(copy);
      replace(d);selected=copy.id;page='edit';group='效果预设';inspTab='fx';
      compTabs?.openMain(doc.name||'主演出');render();
      MW.toast(`已基于「${l.name}」新建演出`,'ok',1800);
    },
    decorate:()=>cast.decorateCards(),onPanel:()=>{cast.panel();motion.rackGuide();},used:l=>motion.used(l),
    template,
    seek:(at)=>{if(doc)seek(clamp(Math.round(at),0,doc.n-1),false);},
    change(fn){
      remember();fn();
      // 输入框失焦时不要重建整条工具栏，否则紧接着的保存/切页点击会丢失。
      const st=$('.cm-state');
      if(st){st.textContent='有修改';st.dataset.state='dirty';}
      MW.$('#undoBtn').disabled=false;MW.$('#redoBtn').disabled=true;
    },
    add(type){
      remember();const src=type==='视频'?builtInVideo:type==='场景'?'bg:hall':type==='文字'?'在这里写文字':'';
      const l=make(doc,type,src,0,type==='视频'?Math.min(doc.n,Math.max(1,Math.round(.7*doc.fps))):doc.n,type==='文字'?'text.title':'');
      l.off=true;toolbar();return l;
    },
    clone(l){remember();const c=E.duplicate(doc,l,true);toolbar();return c;},
    remove(l){if(l.lock)throw Error('请先在时间轴解锁');remember();doc.layers=doc.layers.filter(x=>x!==l&&x.target!==l.id);toolbar();}
  });
  const cast=MW.Casting.create({root,doc:()=>doc,remember,make,replace,sources,render,stop,head:now,rack});
  const motion=MW.MotionTools.create({root,doc:()=>doc,head:now,current,onStage,seek,stop,play,run,render,mark,remember,cast,flush:flushLinked,
    timeline(){timeline();sync();},setHead(t){head=t;},acceptRemote(link,raw){
      if(instance!==link)return;
      // 先保留可撤回的独立副本，用户明确选择后才用剧本重建联动。
      const local=snapshot();local.instance=null;
      link.baseline=E.encode(projection());link.raw='';follow();undoStack.push(local);render();
    }});
  root.addEventListener('dblclick',e=>{
    const card=e.target.closest('#cmRack .cr-card');
    if(card&&doc){const l=doc.layers.find(x=>x.id===+card.dataset.container);if(l){openCompTab(l);return;}}
    const row=e.target.closest('[data-row]');
    if(row&&doc&&!e.target.closest('[data-layer-name],[data-cm="expand:"],select,button')){
      const rl=doc.layers.find(x=>x.id===+row.dataset.row);
      if(rl&&rl.type==='组合')return run('inside:'+rl.id);
      if(rl&&['角色','常驻立绘','场景','视频','文字'].includes(rl.type)&&tplPreview){
        e.preventDefault();stop();tplPreview.openLayerPicker(doc,rl.id,now());return;
      }
    }
    const ruler=e.target.closest('.cm-ruler .cm-track');if(ruler&&!e.target.closest('.sw-beat-label'))motion.marker(atTime(e.clientX,ruler.getBoundingClientRect()));});
  function point(e,rect){return MW.Coordinates.fromClient(rect,e.clientX,e.clientY,1920,1080)||[0,0];}
  function atTime(x,rect){return E.frame((x-rect.left)/rect.width*(doc.n-1),doc.n);}
  root.addEventListener('pointerdown',e=>{
    if(busy||!doc)return;
    if(((e.button===1||(e.button===0&&(spaceDown||aeTools?.tool()==='hand')&&page==='edit')))&&e.target.closest('#cmViewport')){
      e.preventDefault();stop();if(spaceDown)spaceUsed=true;try{document.activeElement?.blur?.();}catch(_){}document.body.classList.add('cm-panning');
      drag={mode:'pan',x:e.clientX,y:e.clientY,ox:view.x,oy:view.y,id:e.pointerId,moved:true};return;
    }
    if(e.button===0&&aeTools?.tool()==='zoom'&&page==='edit'&&e.target.closest('#cmViewport')){
      e.preventDefault();view.zoom=clamp(view.zoom*(e.altKey?1/1.25:1.25),0.5,4);applyView();return;
    }
    if(e.button!==0)return;
    if(e.target.hasAttribute('data-fx-slider')){remember();return;}
    if(motion.beginGroup(e))return;
    if(e.target.id==='cmResize'){drag={mode:'resize',y:e.clientY,h:$('.cm-bottom').offsetHeight,id:e.pointerId};e.preventDefault();return;}
    const handle=e.target.dataset.handle;
    let track=e.target.closest('.cm-track');
    const canvas=handle?$('#cmCanvas'):e.target.closest('#cmCanvas');
    // 播放头/时间尺拖拽：播放头手柄、时间尺、属性空轨与时间轴空白区都可按住拖动；不抢按钮/输入框/左侧图层列。
    if(!track&&!canvas){
      const grip=e.target.closest('#cmScrubGrip');
      const scroller=$('#cmTracks');
      let blank=false;
      if(grip)blank=true;
      else if(scroller&&scroller.contains(e.target)&&!e.target.closest('.cm-label,button,input,select,textarea,.sw-beat-label,.cm-layer-name,.cm-clip,.cm-dot,.cm-prop-dot,.cm-flip-dot')){
        const sr=scroller.getBoundingClientRect();
        blank=!(e.clientX>=sr.left+scroller.clientWidth||e.clientY>=sr.top+scroller.clientHeight);
      }
      if(blank)track=$('.cm-ruler .cm-track');
    }
    if(!track&&!canvas)return;
    e.preventDefault();document.activeElement?.blur();
    if(e.target.closest('#cmScrubGrip')){try{document.activeElement?.blur?.();}catch(_){}}
    // 刚勾选上场、切帧或改姿势时，下一次动画帧可能还没到。命中测试不能用旧图层的边界。
    if(canvas && dirty)draw();
    const rect=(track||$('#cmCanvas')).getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    stop();
    let mode,l,k;
    if(handle){l=current();mode=handle;}else if(canvas){
      const [x,y]=point(e,rect),hits=boxes.slice().reverse().filter(b=>{
        const dx=x-b.x,dy=y-b.y,c=Math.cos(b.rot),s=Math.sin(b.rot);
        return Math.abs(dx*c+dy*s)<=b.w/2&&Math.abs(dy*c-dx*s)<=b.h/2&&!doc.layers.find(l=>l.id===b.id)?.lock;
      });
      const hit=hits.find(b=>b.id===selected&&current()?.type!=='场景')||hits.find(b=>!['场景','视频'].includes(doc.layers.find(l=>l.id===b.id)?.type))||hits[0];
      if(!hit)return;l=doc.layers.find(l=>l.id===hit.id);if(!l)return;
      const curTool=aeTools?.tool();
      mode=curTool==='rotate'?'rotate':curTool==='anchor'?'anchor':'pose';
    }else if(e.target.closest('#cmWorkArea')){
      const waEl=e.target.closest('#cmWorkArea');
      const waHandle=e.target.dataset.wa;
      const waRect=($('.cm-ruler .cm-track')||waEl.parentElement).getBoundingClientRect();
      const curWa=aeOps?.getWorkArea(doc)||{in:0,out:doc.n};
      drag={mode:waHandle==='in'?'wa-in':waHandle==='out'?'wa-out':'wa-move',rect:waRect,x:e.clientX,y:e.clientY,wa0:{...curWa},moved:false,id:e.pointerId};
      document.body.classList.add('cm-scrubbing');
      return;
    }else if(e.target.closest('.cm-prop-dot[data-prop-key]')){
      const pd=e.target.closest('.cm-prop-dot[data-prop-key]');
      const owner=doc.layers.find(x=>x.id===+pd.dataset.owner);
      const parsed=propsTools().parseToken(pd.dataset.token);
      if(!owner||owner.lock||!parsed)return;
      l=owner;selected=owner.id;
      const pk=+pd.dataset.propKey,pkey=`${owner.id}|${pd.dataset.token}|${pk}`;
      if(e.shiftKey){if(selectedPropKeys.has(pkey))selectedPropKeys.delete(pkey);else selectedPropKeys.add(pkey);timeline();return;}
      if(!selectedPropKeys.has(pkey)){selectedPropKeys=new Set([pkey]);}
      k=pk;mode='propdot';
      drag={mode,rect,start:now(),x:e.clientX,y:e.clientY,l,k,pdOwner:owner.id,pdToken:pd.dataset.token,pdParsed:parsed,base:structuredClone(owner),time:pk,moved:false,id:e.pointerId};
      document.body.classList.add('cm-scrubbing');
      seek(clamp(pk,l.a,l.b-1),false);timeline();sync();return;
    }else{
      l=doc.layers.find(l=>l.id===+track.dataset.id);
      const dot=e.target.closest('[data-key],[data-flip-key]');k=dot?+(dot.dataset.key??dot.dataset.flipKey):null;
      mode=dot?(dot.dataset.flipKey!==undefined?'flipdot':'dot'):e.target.dataset.trim||(e.target.closest('.cm-clip')?'move':'seek');
      if(l?.lock)mode='seek';
    }
    if(l)selected=l.id;
    const time=canvas?now():k??atTime(e.clientX,rect);
    const start=now();
    if(!canvas&&l&&(mode==='move'||mode==='seek')&&['角色','常驻立绘','场景','视频','文字','组合'].includes(l.type)){
      const ts=performance.now();
      if(lastClipTap.id===l.id&&ts-lastClipTap.t<420&&Math.hypot(e.clientX-lastClipTap.x,e.clientY-lastClipTap.y)<10){
        lastClipTap={id:0,t:0,x:0,y:0};drag=null;stop();
        if(l.type==='组合')run('openPrecomp:'+l.id);
        else if(tplPreview)tplPreview.openLayerPicker(doc,l.id,now());
        return;
      }
      lastClipTap={id:l.id,t:ts,x:e.clientX,y:e.clientY};
    }
    drag={mode,rect,start,stageStart:canvas&&point(e,rect),box:canvas&&boxes.find(b=>b.id===l?.id),x:e.clientX,y:e.clientY,l,k,base:l&&structuredClone(l),time,moved:false,id:e.pointerId};
    if(mode==='seek')document.body.classList.add('cm-scrubbing');
    seek(l&&mode!=='seek'?clamp(time,l.a,l.b-1):time);if(mode!=='seek'||l)timeline();sync();motion.fine(drag);
  });
  window.addEventListener('pointermove',e=>{
    const d=drag;if(!d||d.id!==e.pointerId||!active)return;
    if(d.mode==='pan'){view.x=d.ox+e.clientX-d.x;view.y=d.oy+e.clientY-d.y;applyView();return;}
    if(d.mode==='resize'){root.style.setProperty('--cm-height',clamp(d.h+d.y-e.clientY,148,Math.max(150,root.clientHeight-270))+'px');return;}
    const {mode,l,base,rect}=d,dx=e.clientX-d.x,dy=e.clientY-d.y,t=atTime(e.clientX,rect);
    if(mode==='seek'){seek(t,false);return;}
    if(!d.moved){if(Math.abs(dx)+Math.abs(dy)<3)return;remember();d.moved=true;}
    const delta=motion.delta(d,e,dx);
    if(mode==='wa-in'||mode==='wa-out'||mode==='wa-move'){
      const dt=Math.round(dx*doc.n/Math.max(1,rect.width));
      const {in:a0,out:b0}=d.wa0;
      if(mode==='wa-in')aeOps?.setWorkArea(doc,clamp(a0+dt,0,b0-1),b0);
      else if(mode==='wa-out')aeOps?.setWorkArea(doc,a0,clamp(b0+dt,a0+1,doc.n));
      else {const len=b0-a0,na=clamp(a0+dt,0,doc.n-len);aeOps?.setWorkArea(doc,na,na+len);}
      timeline();sync();return;
    }
    if(mode==='propdot'&&PT){
      Object.assign(l,structuredClone(base));
      const prop=d.pdParsed.kind==='prop'?d.pdParsed.prop:null;
      const pk=d.pdParsed.kind==='param'?d.pdParsed.paramKey:null;
      const dt=Math.round(dx*doc.n/Math.max(1,rect.width));
      const snapDt=(!e.altKey&&motion?.snap)?motion.snap(dt,[d.k],rect,false):dt;
      const entry=PT.entryOf(l,prop,pk);
      if(entry){
        const to=clamp(d.k+snapDt,l.a,l.b-1);
        const key=entry.keys.find(x=>x.t===d.k);
        if(key&&!entry.keys.some(x=>x!==key&&x.t===to)){
          key.t=to;entry.keys.sort((a,b)=>a.t-b.t);
          selectedPropKeys=new Set([`${l.id}|${d.pdToken}|${to}`]);
          head=to;
        }
      }
      timeline();sync();return;
    }
    if(mode==='anchor'){
      const p=E.pose(base,d.time),sc=Math.max(0.01,(p.s||100)/100),rad=p.r*Math.PI/180;
      const vx=dx*1920/rect.width,vy=dy*1080/rect.height;
      const lx=(vx*Math.cos(rad)+vy*Math.sin(rad))/(sc*(l.flip?-1:1));
      const ly=(-vx*Math.sin(rad)+vy*Math.cos(rad))/(sc*(l.flipY?-1:1));
      const a0=base.extra?.anchor||{x:0,y:0};
      l.extra={...(l.extra||{}),anchor:{x:Math.round((a0.x||0)+lx),y:Math.round((a0.y||0)+ly)}};
      keyframe(l,{x:Math.round(p.x+vx),y:Math.round(p.y+vy)},d.time);
      sync();dirty=true;return;
    }
    if(['scale','rotate','nw','n','ne','e','se','s','sw','w'].includes(mode)){
      const p=d.box||E.pose(base,d.time),[x,y]=point(e,$('#cmCanvas').getBoundingClientRect()),[x0,y0]=d.stageStart;
      const key=E.pose(base,d.time);
      const ratio=Math.hypot(x-p.x,y-p.y)/Math.max(1,Math.hypot(x0-p.x,y0-p.y));
      const angle=Math.atan2(y-p.y,x-p.x)-Math.atan2(y0-p.y,x0-p.x);
      keyframe(l,mode==='rotate'?{r:clamp(Math.round(key.r+Math.atan2(Math.sin(angle),Math.cos(angle))*180/Math.PI),-3600,3600)}:{s:clamp(Math.round(key.s*ratio),1,1000)},d.time);
    }else if(mode==='pose'){
      const p=E.pose(base,d.time),m=d.box?.parentMatrix?.inverse(),v={x:dx*1920/rect.width,y:dy*1080/rect.height,w:0},move=m?m.transformPoint(v):v;
      if(Number.isFinite(move.x)&&Number.isFinite(move.y))keyframe(l,{x:clamp(Math.round(p.x+move.x),-9999,9999),y:clamp(Math.round(p.y+move.y),-9999,9999)},d.time);
    }else{
      Object.assign(l,structuredClone(base));
      if(mode==='move'){moveLayer(l,delta);head=clamp(d.time+l.a-base.a,l.a,l.b-1);}
      else if(mode==='dot'){
        const key=l.keys.find(k=>k.t===d.k),to=clamp(d.k+delta,l.a,l.b-1);
        if(!l.keys.some(k=>k.t===to))key.t=to;l.keys.sort((a,b)=>a.t-b.t);head=key.t;
      }else if(mode==='flipdot'){
        const key=l.flipKeys.find(k=>k.t===d.k),to=clamp(d.k+delta,l.a,l.b-1);
        if(!l.flipKeys.some(k=>k.t===to))key.t=to;l.flipKeys.sort((a,b)=>a.t-b.t);head=key.t;
      }else if(mode==='a'){trim(l,Math.min(l.a+delta,l.b-1),l.b);head=l.a;}
      else{trim(l,l.a,l.b+delta);head=l.b-1;}
    }
    timeline();sync();
  });
  function endDrag(){if(drag){const d=drag;motion.clearFine();drag=null;document.body.classList.remove('cm-panning','cm-scrubbing');if(d.moved)flushLinked();
    if(d.mode==='pan'){return;}
    if(d.mode==='wa-in'||d.mode==='wa-out'||d.mode==='wa-move'){if(d.moved)render();return;}
    if(d.mode==='propdot'){if(d.moved){window.__mwSkipPropDotClick=true;setTimeout(()=>{window.__mwSkipPropDotClick=false;},60);render();}return;}
    if(d.mode==='seek'){motion.scrubbed(d.start,now());inspector();sync();return;}
    render();if(d.moved&&d.mode==='pose')motion.learn(2,d.l);
  }}
  for(const event of ['pointerup','pointercancel','blur'])window.addEventListener(event,endDrag);
  function adapted(line){
    const d=E.decode(line),n=d.n*fps()/d.fps;
    for(const l of d.layers)if(MW.Containers.isSlot(l)&&l.name.startsWith(l.type+'模板 ')&&/^\d+$/.test(l.name.slice(l.type.length+3)))l.name=l.name.replace('模板 ','容器 ');
    d.fps=fps();return E.retime(d,n);
  }
  function checkedLine(source=doc){const text=E.encode(source);if(new TextEncoder().encode(text).length>2000000)throw Error('模板超过 2 MB，请拆成两段');E.decode(text);return text;}
  async function save(copy){
    const originalExtra={...doc.extra};delete originalExtra.实例编号;delete originalExtra.模板来源;
    const line=checkedLine({...doc,extra:originalExtra}),d=doc;
    const r=await MW.api.perfSave({kind:'template',name:d.name,line,id:copy?undefined:selectedTemplate||undefined});
    templates=r.items.filter(i=>i.kind==='template');if(doc!==d)return;
      selectedTemplate=r.id;savedState=E.encode(doc);render();MW.toast(`已保存模板「${doc.name}」`,'ok');
  }
  async function apply(update){
    if(!update&&!onStage().length)throw Error('请先勾选要上场的容器或添加效果');
    if(!update){
      const original=templates.find(t=>t.id===selectedTemplate);
      const extra={...doc.extra,实例编号:crypto.randomUUID()};
      if(original)extra.模板来源={编号:original.id,名称:original.name,版本:sourceVersion(original.line)};
      const resolved=[];
      for(const l of onStage())if(l.extra?.素材绑定){
        const src=boundSource(l,l.extra.素材绑定);
        if(!src||src==='NA')throw Error(`「${l.name}」找不到绑定的素材，请指定角色或改用固定素材`);
        resolved.push([l,src]);
      }
      checkedLine({...projection(),extra});cacheLinked();doc.extra=extra;
      for(const [l,src] of resolved)l.src=src;
    }
    const raw=checkedLine(projection()),lines=MW.lines();let idx=clamp(S.selection.line||1,0,lines.length);
    if(update){
      flushLinked(true);
      if(instance&&(instance.warning||!MW.locateRef(instance.ref)))return motion.conflict(instance);
      if(!instance)throw Error('原行不可用，已保护草稿。');
      leaveFrame();MW.toast('演出已应用到第 '+instance.line+' 行','ok');return;
    }else{
      while(idx>0&&/^(?:#e\b|<at>)/.test(lines[idx-1].trim()))idx--;
    }
    const owner=S.doc, template=doc;
    const p=MW.mutateScript(a=>{a.splice(idx,0,raw);return a;},'插入演出模板',{select:idx+1,relocate:n=>n>idx?n+1:n});
    instance=connect(idx+1,raw);render();
    await p;
    if(owner!==S.doc||template!==doc)return;
    MW.selectLine(idx+1,{seek:true});MW.toast(`已插入第 ${idx+1} 行，后续调整保留在演出台，点击应用后更新剧本`,'ok');
  }
  function choose(accept,read){
    const input=document.createElement('input');input.type='file';input.accept=accept;
    input.onchange=()=>{const f=input.files[0];if(f)read(f).catch(error);};input.click();
  }
  function upload(l){
    const video=l.type==='视频';
    choose(video?'video/mp4,video/webm,.mov':'image/png,image/jpeg,image/webp',async file=>{
      const path=await MW.Casting.store(file,video);
      if(!doc.layers.includes(l)||l.lock)return;
      stop();remember();if(l.extra)delete l.extra.素材绑定;l.src=path;l.sourceName=file.name;l.dy=0;if(video){videos=(await MW.api.perfVideos()).videos||[];}
      render();MW.toast('素材已替换，关键帧保持不变','ok');
    });
  }
  async function action(a){
    // 只按第一个冒号切分：后面的参数里允许再带冒号（如 sysSpeaker:编号:座位）。
    const cut=a.indexOf(':'),cmd=cut<0?a:a.slice(0,cut),arg=cut<0?'':a.slice(cut+1),i=+arg,l=doc.layers.find(x=>x.id===i)||current();
    if(cmd==='expand'){
      if(!doc)return;const id=+arg;if(expanded.has(id))expanded.delete(id);else expanded.add(id);timeline();return;
    }
    if(cmd==='toggleTransform'&&doc){
      const id=+arg;if(transformClosed.has(id))transformClosed.delete(id);else transformClosed.add(id);timeline();sync();return;
    }
    if(cmd==='propPrev'||cmd==='propNext'){
      const cut2=arg.indexOf(':'),owner=doc.layers.find(x=>x.id===+arg.slice(0,cut2)),token=arg.slice(cut2+1);
      const parsed=propsTools().parseToken(token);if(!owner||!parsed)return;
      const desc=parsed.kind==='prop'?{kind:'prop',owner,prop:parsed.prop}:{kind:'param',owner,paramKey:parsed.paramKey};
      const times=propsTools().keyTimes(desc),at=now();
      const target=cmd==='propPrev'?[...times].reverse().find(t=>t<at):times.find(t=>t>at);
      if(target==null){MW.toast(cmd==='propPrev'?'已到该属性最前关键帧':'已到该属性最后关键帧','ok',1100);return;}
      seek(target,true);return;
    }
    if(cmd==='stopwatch'&&doc&&PT){
      const {owner,token}=ownerToken(arg),parsed=propsTools().parseToken(token);
      if(!owner||owner.lock||!parsed)return;
      const desc=parsed.kind==='prop'?{kind:'prop',owner,prop:parsed.prop}:{kind:'param',owner,paramKey:parsed.paramKey};
      const label=parsed.kind==='prop'?({x:'位置 X',y:'位置 Y',s:'缩放',r:'旋转',o:'不透明度'}[parsed.prop]||parsed.prop):parsed.paramKey;
      const animated=propsTools().isAnimated(desc);
      stop();remember();
      if(animated)propsTools().freeze(desc,now());else propsTools().seed(desc,now());
      render();
      MW.toast(animated?`已关闭「${label}」关键帧动画（保留当前值）`:`已开启「${label}」关键帧动画：移动播放头改数值会自动打第 2 个点；也可点 ◆ 直接在当前帧打点`,'ok',animated?1500:2800);return;
    }
    if(cmd==='propKey'&&doc&&PT){
      const {owner,token}=ownerToken(arg),parsed=propsTools().parseToken(token);
      if(!owner||owner.lock||!parsed)return;
      const desc=parsed.kind==='prop'?{kind:'prop',owner,prop:parsed.prop}:{kind:'param',owner,paramKey:parsed.paramKey};
      const label=parsed.kind==='prop'?({x:'位置 X',y:'位置 Y',s:'缩放',r:'旋转',o:'不透明度'}[parsed.prop]||parsed.prop):parsed.paramKey;
      const at=now(),before=propsTools().keyTimes(desc),had=before.includes(at),value=propsTools().valueOf(desc,at);
      stop();remember();
      // 未开动画时先 seed 建首点；旧联合关键帧则借 seed 迁移成逐属性轨道。
      propsTools().seed(desc,at);
      const prop=parsed.kind==='prop'?parsed.prop:null,pk=parsed.kind==='param'?parsed.paramKey:null;
      const track=PT.entryOf(owner,prop,pk);
      if(had){
        if(track&&track.keys.length>1)track.keys=track.keys.filter(k=>k.t!==at);
        if(!track||!track.keys.length||track.keys.length===1&&had&&!track.keys.some(k=>k.t!==at))propsTools().freeze(desc,at);
      }else{
        PT.setKey(owner,prop,pk,at,value,undefined,E.newId);
      }
      const after=propsTools().keyTimes(desc);
      render();
      const msg=had?(!after.length?`已移除「${label}」最后一个关键帧，动画关闭`:`已移除第 ${at} 帧关键帧（还剩 ${after.length} 个）`):`已在第 ${at} 帧为「${label}」打关键帧（共 ${after.length} 个）`;
      MW.toast(msg,'ok',1800);return;
    }
    if(cmd==='aeTool'&&aeTools){aeTools.setTool(arg);return;}
    if(cmd==='aeOv'&&aeTools){aeTools.toggleOverlay(arg);return;}
    if(cmd==='compSettings'&&aeMenu){aeMenu.openCompSettings();return;}
    if(cmd==='openFxConsole'&&fxConsole){fxConsole.open();return;}
    if(cmd==='addFxMenu'&&aeMenu){
      const btnEl=root.querySelector('[data-cm="addFxMenu"]');
      const r=btnEl?btnEl.getBoundingClientRect():{left:window.innerWidth-300,bottom:180};
      MW.showContext(r.left,r.bottom+4,aeMenu.buildEffectMenu(id=>applyFxEntryToLayer(id,current())));return;
    }
    if(cmd==='cycleTimeFmt'){
      const order=['sec','tc','frame'];timeFmt=order[(order.indexOf(timeFmt)+1)%order.length];
      try{localStorage.setItem('mw.ae.timeFmt',timeFmt);}catch{}timeline();sync();return;
    }
    if(cmd==='setTimeFmt'&&['sec','tc','frame'].includes(arg)){
      timeFmt=arg;try{localStorage.setItem('mw.ae.timeFmt',timeFmt);}catch{}timeline();sync();return;
    }
    if(cmd==='setRes'){
      const v=Number(arg);if([1,0.5,0.25].includes(v)){previewRes=v;try{localStorage.setItem('mw.ae.previewRes',String(v));}catch{}dirty=true;sync();draw();MW.toast(`预览分辨率：${v===1?'完整':v===0.5?'1/2':'1/4'}`,'ok',1100);}return;
    }
    if(cmd==='setSpeed'){
      const v=Number(arg);if([0.25,0.5,1,2].includes(v)){playSpeed=v;try{localStorage.setItem('mw.ae.playSpeed',String(v));}catch{}sync();MW.toast(`播放倍速：${v}×`,'ok',1100);}return;
    }
    if(cmd==='snapPng'){exportCurrentFramePng();return;}
    if(cmd==='seekFirst'){seek(0);return;}
    if(cmd==='seekLast'){seek(doc.n-1);return;}
    if(cmd==='tlCat'){tlCat=arg||'all';timeline();sync();return;}
    if(cmd==='clearTlFilter'){tlFilter='';tlCat='all';const fi=$('#cmTlFilter');if(fi)fi.value='';timeline();sync();return;}
    if(cmd==='toggleShyView'){showShy=!showShy;timeline();sync();return;}
    if(cmd==='toggleShy'&&doc){
      const t=doc.layers.find(x=>x.id===+arg)||current();if(!t)return;
      stop();remember();t.extra=t.extra||{};if(t.extra.shy)delete t.extra.shy;else t.extra.shy=true;timeline();sync();return;
    }
    if(cmd==='selectAllLayers'&&doc){
      const all=visibleDisplayOrder();selectedIds=new Set(all);if(all.length&&!all.includes(selected))selected=all[0];timeline();inspector();sync();return;
    }
    if(cmd==='workStart'&&aeOps&&doc){
      stop();remember();const wa=aeOps.getWorkArea(doc);aeOps.setWorkArea(doc,now(),Math.max(now()+1,wa?wa.out:doc.n));render();MW.toast(`工作区起点：第 ${now()} 帧`,'ok',1200);return;
    }
    if(cmd==='workEnd'&&aeOps&&doc){
      stop();remember();const wa=aeOps.getWorkArea(doc);const out=clamp(now()+1,1,doc.n);aeOps.setWorkArea(doc,Math.min(out-1,wa?wa.in:0),out);render();MW.toast(`工作区终点：第 ${now()} 帧`,'ok',1200);return;
    }
    if(cmd==='clearWork'&&aeOps&&doc){stop();remember();aeOps.setWorkArea(doc,null,null);render();MW.toast('已清除工作区','ok',1100);return;}
    if(cmd==='trimCompWork'&&aeOps&&doc){
      const wa=aeOps.getWorkArea(doc);if(!wa)return;
      stop();remember();const shift=wa.in,len=Math.max(1,wa.out-wa.in);
      for(const ly of doc.layers){
        ly.a=clamp(ly.a-shift,0,len-1);ly.b=clamp(ly.b-shift,ly.a+1,len);
        if(Array.isArray(ly.keys))ly.keys=ly.keys.map(k=>({...k,t:clamp(k.t-shift,ly.a,ly.b-1)}));
        if(Array.isArray(ly.flipKeys))ly.flipKeys=ly.flipKeys.map(k=>({...k,t:clamp(k.t-shift,ly.a,ly.b-1)}));
        if(PT?.shift)PT.shift(ly,-shift);
      }
      if(Array.isArray(doc.markers))doc.markers=doc.markers.filter(m=>m.t>=wa.in&&m.t<wa.out).map(m=>({...m,t:m.t-shift}));
      doc.n=len;aeOps.setWorkArea(doc,null,null);head=clamp(head-shift,0,len-1);
      render();MW.toast(`已裁剪合成到工作区（${len} 帧）`,'ok',1800);return;
    }
    if(cmd==='revealAnimated'&&doc){
      let n=0;for(const ly of onStage()){if(layerHasAnim(ly)){expanded.add(ly.id);transformClosed.delete(ly.id);n++;}else expanded.delete(ly.id);}
      timeline();sync();MW.toast(n?`已展开 ${n} 个已动画图层`:'当前没有含动画关键帧的图层','ok',1400);return;
    }
    if(cmd==='revealEffects'&&doc){
      let n=0;for(const ly of onStage()){if(ly.type==='效果'||localEffects(ly.id).length){expanded.add(ly.id);n++;}}
      if(n)showFxRows=true;timeline();sync();MW.toast(n?`已展开 ${n} 个含效果图层`:'当前没有挂载效果的图层','ok',1400);return;
    }
    if(cmd==='binAsset'&&mediaBin&&doc){
      const parsed=mediaBin.parsePayload(arg);if(!parsed)return;
      insertAtPlacement(parsed.type,{targetId:selected||0,zone:'above',frame:now()},{src:parsed.src,name:parsed.name});return;
    }
    if(cmd==='userPreset'&&doc){applyUserPreset(arg,current());return;}
    if(cmd==='saveAnimPreset'&&aeFxPanel&&doc){
      const cur=current(),owner=cur?.type==='效果'?(doc.layers.find(x=>x.id===cur.target)||cur):cur;
      if(!owner)throw Error('请先选中一个图层');
      const fxList=owner.type==='效果'?[owner,...localEffects(owner.id).filter(f=>f!==owner)]:localEffects(owner.id);
      const name=await MW.native.prompt('动画预设名称（保存当前图层变换动画与局部效果堆栈）',`${owner.name} 预设`,'另存为动画预设');
      if(name==null)return;
      const saved=aeFxPanel.saveUserPreset(name,owner,fxList,layerHasAnim(owner));
      if(saved){group='效果预设';library();MW.toast(`已保存动画预设「${saved.name}」`,'ok',1800);}return;
    }
    if(cmd==='copyFx'&&doc){
      const cur=doc.layers.find(x=>x.id===+arg)||current();
      const owner=cur?.type==='效果'?(doc.layers.find(x=>x.id===cur.target)||cur):cur;
      if(!owner)return;
      const list=cur?.type==='效果'?[cur]:localEffects(owner.id);
      if(!list.length)return;
      copiedFx=list.map(f=>({fx:f.fx,name:f.name,p:structuredClone(f.p||{}),keys:structuredClone(f.keys||[]),extra:structuredClone(f.extra||{}),hidden:!!f.hidden}));
      MW.toast(`已复制 ${copiedFx.length} 个特效`,'ok',1300);return;
    }
    if(cmd==='pasteFx'&&doc){
      if(!copiedFx||!copiedFx.length)return;
      const cur=doc.layers.find(x=>x.id===+arg)||current();
      const target=cur?.type==='效果'?(doc.layers.find(x=>x.id===cur.target)||cur):cur;
      if(!target||target.lock)throw Error('请先选中一个未锁定的图层');
      stop();remember();
      for(const fRaw of copiedFx){
        if(doc.layers.length>=256)break;
        const f=make(doc,'效果','',target.a,target.b,fRaw.fx,fRaw.name);
        f.target=target.id;f.p=structuredClone(fRaw.p||{});f.hidden=!!fRaw.hidden;
        f.keys=Array.isArray(fRaw.keys)&&fRaw.keys.length?structuredClone(fRaw.keys):[E.numKey(target.a)];
        if(fRaw.extra)f.extra=structuredClone(fRaw.extra);
      }
      render();MW.toast(`已粘贴 ${copiedFx.length} 个特效到「${target.name}」`,'ok',1400);return;
    }
    if(cmd==='resetAllFx'&&doc){
      const ownerId=+arg||current()?.id;
      const stack=localEffects(ownerId);const owner=doc.layers.find(x=>x.id===ownerId);
      const all=owner?.type==='效果'?[owner,...stack.filter(f=>f!==owner)]:stack;
      if(!all.length)return;
      stop();remember();
      for(const f of all){
        if(f.lock)continue;const def=defs.get(f.fx);
        const fields=f.fx==='adjust.layer'?(E.adjustFields||[]):def?[...def.macroParams,...def.params]:[];
        for(const p of fields){
          if(!Object.hasOwn(f.p,p.key))continue;
          f.p[p.key]=String(p.default??p.def??'');
          if(PT)PT.remove(f,null,p.key);
          for(const k of f.keys||[])if(k.v){delete k.v[p.key];if(!Object.keys(k.v).length)delete k.v;}
        }
      }
      render();MW.toast('已重置全部效果参数','ok',1300);return;
    }
    if(cmd==='align'&&aeOps&&doc){
      const target=current();if(!target||target.lock||['效果','音效','场景'].includes(target.type))return;
      const box=boxes.find(b=>b.id===target.id),pose=E.pose(target,here(target));
      const patch=aeOps.alignPatch(arg,box,pose);if(!patch)return;
      stop();remember();keyframe(target,patch);render();return;
    }
    if(cmd==='fitComp'&&aeOps&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock||['效果','音效','场景'].includes(target.type))return;
      const box=boxes.find(b=>b.id===target.id),pose=E.pose(target,here(target));
      const patch=aeOps.alignPatch('fit',box,pose);if(!patch)return;
      stop();remember();keyframe(target,patch);render();MW.toast(`已适配「${target.name}」到画布`,'ok',1300);return;
    }
    if(cmd==='resetAnchor'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      stop();remember();if(target.extra)delete target.extra.anchor;render();MW.toast('已重置锚点到中心','ok',1200);return;
    }
    if(cmd==='rotateBy'&&doc){
      const target=current();if(!target||target.lock)return;
      const deg=Number(arg)||0,pose=E.pose(target,here(target));
      stop();remember();keyframe(target,{r:clamp(Math.round((pose.r||0)+deg),-3600,3600)});render();return;
    }
    if(cmd==='alignOutToPlayhead'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      const dur=target.b-target.a,t=clamp(now()+1-dur,0,doc.n-dur);
      if(t!==target.a){stop();remember();moveLayer(target,t-target.a);render();}return;
    }
    if(cmd==='timeStretch'&&aeOps&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      aeOps.openStretchDialog(doc,target,now(),(pct,anchor)=>{
        stop();remember();aeOps.stretchLayer(doc,target,pct,anchor);render();
        MW.toast(`已按 ${pct}% 伸缩「${target.name}」`,'ok',1500);
      });return;
    }
    if(cmd==='reverseKeys'&&aeOps&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      stop();remember();const n=aeOps.reverseKeys(target);render();MW.toast(n?'已反向关键帧':'当前图层没有可反向的关键帧','ok',1400);return;
    }
    if(cmd==='freezeFrame'&&aeOps&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      stop();remember();aeOps.freezeFrame(target,here(target));render();MW.toast(`已定格「${target.name}」在第 ${here(target)} 帧`,'ok',1500);return;
    }
    if(cmd==='batchEase'&&aeOps&&doc){
      const target=current();if(!target||target.lock)return;
      stop();remember();const n=aeOps.batchEase(target,arg||'平滑');render();MW.toast(`已将 ${n} 个关键帧设为「${EASE_LABELS[arg]||arg}」`,'ok',1400);return;
    }
    if(cmd==='clearKeys'&&aeOps&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      stop();remember();aeOps.clearKeys(target,here(target));render();MW.toast(`已清除「${target.name}」多余关键帧（保留当前帧）`,'ok',1500);return;
    }
    if(cmd==='toggleFxRows'){showFxRows=!showFxRows;timeline();sync();return;}
    if(cmd==='binContainer'&&doc){insertAtPlacement(arg,{targetId:selected||0,zone:'above',frame:now()});return;}
    if(cmd==='pickLayerAsset'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();
      if(target&&['角色','常驻立绘','场景','视频','文字'].includes(target.type)&&tplPreview){stop();tplPreview.openLayerPicker(doc,target.id,now());}
      return;
    }
    if(cmd==='precompose'&&layerGroups&&doc){
      const ids=pickedIds(+arg||selected);if(!ids.length)return;
      const defName=layerGroups.precompNameDefault(doc);
      const name=await MW.native.prompt('将所选图层作为独立预合成（AE 式模板折叠，保留各自变换与嵌套渲染）',defName,'模板折叠（预合成）');
      if(name==null||!doc)return;
      const res=layerGroups.precompose(doc,ids,name,make,E.validateGroups);
      stop();remember();doc.layers=res.next.layers;selected=res.group.id;selectedIds=new Set([res.group.id]);
      render();MW.toast(`已模板折叠 ${res.count} 层为「${res.group.name}」（双击片段可进入编辑）`,'ok',2200);return;
    }
    if(cmd==='unprecompose'&&layerGroups&&doc){
      const target=doc.layers.find(x=>x.id===+arg&&x.type==='组合')||current();
      if(!target||target.type!=='组合')return;
      if(!await MW.native.confirm(`解开「${target.name}」后保留内部成员并放回上一层（可撤销）。`,'解开模板折叠'))return;
      stop();remember();const res=layerGroups.unprecompose(doc,target.id);
      if(compScope===target.id)compScope=target.parent||0;
      selected=res?.firstId||doc.layers[0]?.id;selectedIds=new Set(selected?[selected]:[]);
      render();MW.toast(`已解开模板折叠「${res?.compName||''}」`,'ok',1800);return;
    }
    if(cmd==='openPrecomp'&&doc){
      const target=doc.layers.find(x=>x.id===+arg&&x.type==='组合');if(!target)return;
      compScope=target.id;const first=onStage().find(x=>x.parent===target.id);
      selected=first?.id||target.id;selectedIds=new Set([selected]);timeline();inspector();sync();
      MW.toast(`已进入折叠模板「${target.name}」（点击「‹ 上层」返回）`,'ok',1800);return;
    }
    if(cmd==='scopeUp'&&doc){
      const curComp=doc.layers.find(x=>x.id===compScope);compScope=curComp?.parent||0;
      selected=curComp?.id||onStage().at(-1)?.id;selectedIds=new Set(selected?[selected]:[]);
      timeline();inspector();sync();return;
    }
    if(cmd==='wrapFolder'&&layerGroups&&doc){
      const ids=pickedIds(+arg||selected);if(!ids.length)return;
      const defName=layerGroups.folderNameDefault(doc);
      const name=await MW.native.prompt('纯折叠收纳，不会改变任何渲染顺序、坐标或混合模式',defName,'整合成文件夹');
      if(name==null||!doc)return;
      stop();remember();const res=layerGroups.wrapFolder(doc,ids,name);
      render();if(res)MW.toast(`已将 ${res.count} 层整合进文件夹「${res.name}」`,'ok',1800);return;
    }
    if(cmd==='unwrapFolder'&&layerGroups&&doc){
      stop();remember();const n=layerGroups.unwrapFolder(doc,arg);
      render();MW.toast(`已解散文件夹（保留 ${n} 个图层）`,'ok',1500);return;
    }
    if(cmd==='removeFromFolder'&&layerGroups&&doc){
      const ids=pickedIds(+arg||selected);stop();remember();layerGroups.removeFromFolder(doc,ids);
      render();MW.toast('已移出文件夹','ok',1400);return;
    }
    if(cmd==='renameFolder'&&layerGroups&&doc){
      const cur=doc.layers.find(x=>x.extra?.folder?.id===arg)?.extra?.folder?.name||'图层文件夹';
      const name=await MW.native.prompt('文件夹名称',cur,'重命名文件夹');
      if(name==null||!doc)return;stop();remember();layerGroups.renameFolder(doc,arg,name);render();return;
    }
    if(cmd==='toggleFolder'&&layerGroups&&doc){layerGroups.toggle(doc,arg);timeline();return;}
    if(cmd==='expandFolders'&&layerGroups&&doc){layerGroups.setAllOpen(doc,true);timeline();return;}
    if(cmd==='collapseFolders'&&layerGroups&&doc){layerGroups.setAllOpen(doc,false);timeline();return;}
    if(cmd==='folderFlag'&&layerGroups&&doc){
      const [fid,flag,val]=arg.split(':');stop();remember();layerGroups.setFolderFlag(doc,fid,flag,val==='1');render();return;
    }
    if(cmd==='folderToPrecomp'&&layerGroups&&doc){
      const members=doc.layers.filter(x=>x.extra?.folder?.id===arg);if(!members.length)return;
      const fName=members[0].extra.folder.name;
      const res=layerGroups.precompose(doc,members.map(x=>x.id),fName,make,E.validateGroups);
      stop();remember();doc.layers=res.next.layers;selected=res.group.id;selectedIds=new Set([res.group.id]);
      render();MW.toast(`已将文件夹「${fName}」转为模板折叠`,'ok',2000);return;
    }
    if(cmd==='splitLayer'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();const t=now();
      if(!target||target.lock||target.type==='组合'||t<=target.a||t>=target.b-1)throw Error('请把播放头移到片段内部再拆分');
      stop();remember();const clone=E.duplicate(doc,target);
      clone.a=t;clone.b=target.b;clone.keys=target.keys.filter(k=>k.t>=t);
      if(!clone.keys.some(k=>k.t===t))clone.keys.unshift({...E.pose(target,t),t,kid:E.newId('key')});
      target.b=t;target.keys=target.keys.filter(k=>k.t<t);
      if(!target.keys.length)target.keys=[{...E.pose(target,target.a),t:target.a,kid:E.newId('key')}];
      selected=clone.id;selectedIds=new Set([clone.id]);render();MW.toast(`已在第 ${t} 帧拆分「${target.name}」`,'ok',1600);return;
    }
    if(cmd==='resetTransform'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      stop();remember();
      if(PT)for(const prop of ['x','y','s','r','o'])PT.remove(target,prop,null);
      target.keys=[E.numKey(here(target),960,540,100,0,100,'平滑')];target.flip=false;target.flipY=false;
      render();MW.toast(`已重置「${target.name}」变换`,'ok',1400);return;
    }
    if(cmd==='fitCenter'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      stop();remember();keyframe(target,{x:960,y:540,s:100,r:0});render();MW.toast(`已居中「${target.name}」`,'ok',1400);return;
    }
    if(cmd==='moveTop'||cmd==='moveBottom'){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      const peers=onStage().filter(x=>(x.parent||0)===(target.parent||0));if(peers.length<2)return;
      stop();remember();doc.layers.splice(doc.layers.indexOf(target),1);
      const anchor=cmd==='moveTop'?peers.at(-1):peers[0];const ai=doc.layers.indexOf(anchor);
      doc.layers.splice(cmd==='moveTop'?ai+1:ai,0,target);render();return;
    }
    if(cmd==='selectSameType'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target)return;
      const same=onStage().filter(x=>(x.parent||0)===compScope&&x.type===target.type).map(x=>x.id);
      selectedIds=new Set(same);selected=target.id;timeline();MW.toast(`已选中 ${same.length} 个「${target.type}」图层`,'ok',1400);return;
    }
    if(cmd==='setColorTag'&&doc){
      const [idStr,tag]=arg.split(':'),ids=pickedIds(+idStr);
      stop();remember();for(const id of ids){const t=doc.layers.find(x=>x.id===id);if(!t)continue;t.extra??={};if(tag)t.extra.colorTag=tag;else delete t.extra.colorTag;}
      render();return;
    }
    if(cmd==='renameLayer'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||target.lock)return;
      const name=await MW.native.prompt('图层名称',target.name,'重命名图层');
      if(name==null||!doc||!doc.layers.includes(target))return;
      const v=String(name).trim().slice(0,54);if(v&&v!==target.name){stop();remember();target.name=v;render();}return;
    }
    if(cmd==='removeSelected'&&doc){
      const ids=pickedIds(+arg||selected);if(ids.length<=1){return action('remove:'+(ids[0]||selected));}
      stop();remember();let parked=0,removed=0;
      for(const id of ids){const idx=doc.layers.findIndex(x=>x.id===id);if(idx<0)continue;const t=doc.layers[idx];if(t.lock||t.type==='组合')continue;if(MW.Containers.isSlot(t)){t.off=true;parked++;}else{doc.layers.splice(idx,1);removed++;}}
      selectedIds.clear();selected=onStage().at(-1)?.id;if(selected)selectedIds.add(selected);
      render();MW.toast(`已处理 ${parked+removed} 层（候场 ${parked} / 移除 ${removed}）`,'ok',1800);return;
    }
    if(cmd==='binAdd'&&mediaBin&&doc){
      const parsed=mediaBin.parsePayload(arg);if(!parsed)return;
      insertAtPlacement(parsed.type,{targetId:selected||0,zone:'above',frame:now()});return;
    }
    if(cmd==='defineContainer'&&doc){
      const target=doc.layers.find(x=>x.id===+arg)||current();if(!target||['效果','组合'].includes(target.type))return;
      stop();remember();target.extra??={};
      if(target.extra.isContainer){delete target.extra.isContainer;MW.toast(`已取消「${target.name}」的容器定义`,'ok',1500);}
      else{target.extra.isContainer=true;MW.toast(`已将「${target.name}」定义为可替换容器`,'ok',1800);}
      render();return;
    }
    if(cmd==='graphToggle'&&aeGraph){aeGraph.toggle();renderGraph();return;}
    if(cmd==='graphClose'&&aeGraph){aeGraph.toggle(false);renderGraph();return;}
    if(cmd==='addMarkerAt'&&doc){const frame=arg===''?now():Number(arg);motion.marker(clamp(Math.round(Number.isFinite(frame)?frame:now()),0,doc.n-1));return;}
    if((cmd==='easyEase'||cmd==='easeIn'||cmd==='easeOut')&&doc){
      const cur=current();if(!cur||cur.lock)return;
      const ease=cmd==='easeIn'?'加速':cmd==='easeOut'?'减速':'平滑';
      const at=here(cur),hits=[];
      for(const k of cur.keys||[])if(k.t===at)hits.push(k);
      if(PT&&PT.eachTrack)PT.eachTrack(cur,track=>{for(const k of track.keys||[])if(k.t===at&&k.e!=null)hits.push(k);});
      if(!hits.length){const near=(cur.keys||[]).filter(k=>k.t<=at).at(-1)||cur.keys?.[0];if(near)hits.push(near);}
      if(!hits.length)return;
      stop();remember();for(const k of hits)k.e=ease;render();
      MW.toast(`第 ${hits[0].t} 帧已应用「${EASE_LABELS[ease]||ease}」`,'ok',1300);return;
    }
    if(cmd==='inspTab'){inspTab=arg==='props'?'props':'fx';inspector();return;}
    if(cmd==='libTab'){group=arg==='图层'?'容器':arg;page='edit';render();$('.cm-list')?.scrollTo?.(0,0);return;}
    if(cmd==='libBranch'){if(libClosed.has(arg))libClosed.delete(arg);else libClosed.add(arg);library();return;}
    if(cmd==='fxFold'&&doc){
      const fid=+arg,f=doc.layers.find(x=>x.id===fid);if(!f)return;
      if(f===current()){if(fxFolded.has(fid))fxFolded.delete(fid);else fxFolded.add(fid);}
      else {if(fxExpanded.has(fid))fxExpanded.delete(fid);else fxExpanded.add(fid);}
      inspector();return;
    }
    if(cmd==='fxAnim'&&doc){
      const keyCut=arg.lastIndexOf(':');const fid=+arg.slice(0,keyCut),key=arg.slice(keyCut+1);
      const f=doc.layers.find(x=>x.id===fid);if(!f||f.lock)return;
      stop();remember();selected=f.id;
      const desc={kind:'param',owner:f,paramKey:key};
      if(PT&&PT.has(f,null,key))propsTools().freeze(desc,here(f));
      else if(PT)propsTools().seed(desc,here(f));
      else {const k=E.pose(f,here(f));if(k.v?.[key]!=null){f.p[key]=String(+k.v[key].toFixed(3));for(const kk of f.keys){if(kk.v){delete kk.v[key];if(!Object.keys(kk.v).length)delete kk.v;}}}else{for(const kk of f.keys)(kk.v??={})[key]=Number(f.p[key])||0;keyframe(f);}}
      render();return;
    }
    if(cmd==='solo'&&doc){
      const l=doc.layers.find(x=>x.id===+arg);if(!l)return;stop();remember();l.extra??={};if(l.extra.solo)delete l.extra.solo;else l.extra.solo=true;render();return;
    }
    if(cmd==='openComp'){const l=doc?.layers.find(x=>x.id===+arg);if(l)openCompTab(l);return;}
    if(cmd==='tabComp'){switchComp(arg);return;}
    if(cmd==='closeComp'){
      if(!compTabs)return;
      if(page==='edit')compTabs.saveHead(compTabs.active(),head);
      const next=compTabs.close(arg);
      activateComp(next);return;
    }
    if(cmd==='motionPreset'&&doc){
      const cur=current();if(!cur||cur.lock)return;
      const preset=AePanels?.motionPresets.find(p=>p.id===arg);if(!preset)return;
      const at=clamp(head,cur.a,cur.b-1),base=E.pose(cur,at),keys=AePanels.motionKeys(arg,doc.fps,base);
      if(!keys.length)return;
      stop();remember();
      for(const row of keys){const t=clamp(at+row.dt,cur.a,cur.b-1);const k=keyframe(cur,row.values,t);if(row.e&&k)k.e=row.e;}
      render();MW.toast('已写入「'+preset.name+'」关键帧，可在时间轴继续微调','ok',2000);return;
    }
    if(motion.command(cmd))return;
    if(cmd.startsWith('rack')||cmd.startsWith('sys'))return rack.command(cmd,arg);
    switch(cmd){
      case 'ctlAdd':{
        if(!Array.isArray(doc.controls))doc.controls=[];
        if(doc.controls.length>=64)throw Error('最多 64 个外部控制');
        stop();remember();
        const base=l&&!['音效'].includes(l.type)?l:current();
        const k=base?E.pose(base,here(base)):{x:0};
        doc.controls.push({id:E.newId('ctl'),name:'外部参数 '+(doc.controls.length+1),value:Math.round((k.x??0)*100)/100,min:-9999,max:9999,step:1,targets:base?[{layer:base.id,prop:'x',scale:1,offset:0}]:[]});
        render();return;
      }
      case 'ctlDrop':{stop();remember();doc.controls=(doc.controls||[]).filter(c=>c.id!==arg);render();return;}
      case 'ctlDropTarget':{
        const cut2=arg.indexOf(':'),cid=cut2<0?arg:arg.slice(0,cut2),idx=+arg.slice(cut2+1);
        const ctl=(doc.controls||[]).find(c=>c.id===cid);if(!ctl||!Array.isArray(ctl.targets)||!ctl.targets[idx])return;
        stop();remember();ctl.targets.splice(idx,1);render();return;
      }
      case 'ctlAddTarget':{
        const ctl=(doc.controls||[]).find(c=>c.id===arg);if(!ctl)return;
        const sel=root.querySelector('[data-ctl-target="'+arg+'"]');if(!sel||!sel.value)return;
        const pipe=sel.value.indexOf('|'),layer=+sel.value.slice(0,pipe),prop=sel.value.slice(pipe+1);
        if(!doc.layers.some(x=>x.id===layer)||!['x','y','s','r','o'].includes(prop))return;
        if((ctl.targets||[]).some(t=>t.layer===layer&&t.prop===prop)){MW.toast('这个属性已经联动','ok',1500);return;}
        if((ctl.targets||[]).length>=12)throw Error('单个外部控制最多联动 12 个属性');
        stop();remember();ctl.targets=[...(ctl.targets||[]),{layer,prop,scale:1,offset:0}];render();return;
      }
      case 'rgnAdd':{
        if(!Array.isArray(doc.regions))doc.regions=[];
        if(doc.regions.length>=64)throw Error('最多 64 个区域');
        const kind=root.querySelector('#cmRgnKind')?.value||'stretch';
        const label=regionKindList.find(x=>x[0]===kind)?.[1]||'区域';
        let start=clamp(now(),0,Math.max(0,doc.n-1));
        if(start>=doc.n-1)start=Math.max(0,doc.n-Math.round(doc.fps*2));
        const dur=Math.max(1,Math.min(Math.round(doc.fps*2),doc.n-start));
        stop();remember();doc.regions.push({id:E.newId('rgn'),name:label+' '+(doc.regions.length+1),kind,start,end:start+dur});
        doc.regions.sort((a,b)=>(a.start||0)-(b.start||0));render();return;
      }
      case 'rgnDrop':{stop();remember();doc.regions=(doc.regions||[]).filter(r=>r.id!==arg);render();return;}
      case 'page':return openPage(arg);
      case 'quick':return quick();
      case 'detach':cacheLinked();remember();instance=null;selectedTemplate='';render();MW.toast('现在是独立草稿，原剧本不再跟随修改');return;
      case 'new':return replace(fresh());
      case 'battle':return replace(fresh(true));
      case 'recipes':return MW.ShowHub.open('templates');
      case 'dialogue':return MW.ShowHub.open('dialogue');
      case 'newCompPreset':return StageHub?.openNewCompModal?.({esc,fps:fps(),defaultName:'未命名演出',onCreate:(cfg)=>createFreshComp('blank',cfg)});
      case 'hubQuick':return createFreshComp(arg||'blank');
      case 'tplTab':tplTab=arg||'all';tplSysGroup='all';renderTemplatesPage();return;
      case 'tplSys':tplTab='sys';tplSysGroup=arg||'all';renderTemplatesPage();return;
      case 'tplClearSearch':tplQuery='';renderTemplatesPage();$('#cmTplSearch')?.focus();return;
      case 'avoid':{
        stop();remember();doc.avoid=doc.avoid===false;render();
        MW.toast(doc.avoid?'角色自动避让，不改原始关键帧':'自由叠放：允许对碰、遮挡和交叉走位');return;
      }
      case 'tab':if(arg==='我的模板')return openPage('templates');group=arg==='图层'?'容器':arg;if(group==='效果预设')inspTab='fx';page='edit';render();$('.cm-list').scrollTop=0;return;
      case 'add':if(arg==='效果')return action('tab:效果预设');return add(arg);
      case 'fx':case 'mine':{
        const item=cmd==='mine'?cat.items[i]:null,id=item?.effectId||arg;
        return add(defs.get(id)?.tag==='title'||defs.get(id)?.sample?'文字':'效果',id,item?.params);
      }
      case 'edit':return edit(i);
      case 'slot':case 'select':select(l);if(cmd==='slot')$('#cmSource')?.focus();return;
      case 'recast':return cast.wizard();
      case 'cast':return cast.wizard(fromTemplate(templates[i]),true);
      case 'open':case 'reuse':{const item=templates[i];return openTemplatePreview(item,cmd);}
      case 'delete':{
        const item=templates[i];if(item.builtIn)return MW.toast('内置模板不能删除', 'warn', 1800);if(!await MW.native.confirm(`删除模板「${item.name}」？已插入剧本的演出不受影响。`))return;
        const r=await MW.api.perfDelete(item.id);templates=r.items.filter(x=>x.kind==='template');if(selectedTemplate===item.id)selectedTemplate='';render();return;
      }
      case 'save':case 'saveAs':return MW.Atelier.practicing?MW.Atelier.finish():save(cmd==='saveAs');
      case 'apply':case 'update':return apply(cmd==='update');
      case 'import':return choose('.rgl,.txt',async f=>replace(adapted(MW.CommandZh.read((await f.text()).trim()))));
      case 'download':{
        const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([checkedLine()],{type:'text/plain;charset=utf-8'}));link.download=doc.name.replace(/[\\/:*?"<>|]/g,'_')+'.rgl';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);return;
      }
      case 'play':return play();case 'loop':loop=!loop;$('[data-cm="loop"]').classList.toggle('on',loop);return;
      case 'resetView':view.zoom=1;view.x=0;view.y=0;applyView();return;
      case 'prev':case 'next':{const was=now();seek(head+(cmd==='next'?1:-1));motion.scrubbed(was,now());return;}
      case 'undo':case 'redo':return history(cmd==='undo');
      case 'in':case 'out':zoom=clamp(zoom*(cmd==='in'?2:.5),1,64);timeline();sync();return;
    }
    if(cmd==='prevKey'||cmd==='nextKey'){
      const at=now(),collect=layers=>{
        const times=new Set();
        for(const layer of layers||[]){
          for(const k of layer.keys||[])times.add(k.t);
          if(PT&&PT.eachTrack)PT.eachTrack(layer,track=>{(track.keys||[]).forEach(k=>times.add(k.t));});
        }
        return [...times].sort((a,b)=>a-b);
      };
      let sorted=collect(l?[l]:onStage());if(!sorted.length)sorted=collect(onStage());
      if(!sorted.length){MW.toast('当前没有关键帧','ok',1100);return;}
      const target=cmd==='prevKey'?[...sorted].reverse().find(t=>t<at):sorted.find(t=>t>at);
      if(target==null){MW.toast(cmd==='prevKey'?'已到最前关键帧':'已到最后关键帧','ok',1000);return;}
      return seek(target);
    }
    if(cmd==='prevMarker'||cmd==='nextMarker'){
      const list=(doc.markers||[]).slice().sort((a,b)=>a.t-b.t);
      if(!list.length){MW.toast('还没有标记：双击时间尺、按 M 或右键时间轴添加','ok',1600);return;}
      const at=now(),m=cmd==='prevMarker'?[...list].reverse().find(x=>x.t<at):list.find(x=>x.t>at);
      if(!m){MW.toast(cmd==='prevMarker'?'已到第一个标记':'已到最后一个标记','ok',1000);return;}
      seek(m.t);MW.toast(`标记 · ${m.name}（第 ${m.t} 帧）`,'ok',1100);return;
    }
    if(cmd==='step'){
      const delta=Math.round(+arg)||0;if(!delta||!doc)return;
      const was=now();seek(clamp(head+delta,0,doc.n-1));motion.scrubbed(was,now());return;
    }
    if(!l)return;
    if(cmd==='copyKey'){copiedKey=E.pose(l,here(l));timeline();sync();return;}
    if(cmd==='seekLayerStart'){return seek(l.a);}
    if(cmd==='seekLayerEnd'){return seek(l.b-1);}
    if(l.lock&&!['lock','eye','copy'].includes(cmd))throw Error('请先解锁图层');
    if(cmd==='moveToPlayhead'){
      const dur=l.b-l.a,t=clamp(now(),0,doc.n-dur);
      if(t!==l.a){stop();remember();moveLayer(l,t-l.a);}render();return;
    }
    if(cmd==='lutImport'&&l.fx==='cine.lut')return choose('.cube,.png',async file=>{
      const data=await MW.FilmColor.read(file);if(!doc.layers.includes(l)||l.lock)return;
      const next=structuredClone(doc);const params=next.layers.find(x=>x.id===l.id).p;params.lutdata=data;params.look='自定义';checkedLine(next);
      stop();remember();l.p=params;render();MW.toast('色表已随本层保存');
    });
    if(cmd==='wrap'){
      const next=structuredClone(doc),child=next.layers.find(x=>x.id===l.id),g=make(next,'组合');
      g.parent=child.parent||0;child.parent=g.id;next.layers.pop();next.layers.splice(next.layers.indexOf(child),0,g);
      E.validateGroups(next.layers);stop();remember();doc.layers=next.layers;selected=g.id;render();return;
    }
    if(cmd==='inside'){
      const first=onStage().find(x=>x.parent===l.id);
      if(!first)throw Error('请在其他图层的所属组合中加入成员');select(first);return;
    }
    if(cmd==='ungroup'&&l.type==='组合'){
      const children=doc.layers.filter(x=>x.parent===l.id);
      if(children.some(x=>x.lock)||doc.layers.some(x=>x.target===l.id&&x.lock))throw Error('请先解锁组合成员和关联效果');
      if(!await MW.native.confirm('解散后保留成员，移除组合自身的变换、关键帧和关联效果。可以撤销。','解散组合'))return;
      stop();remember();for(const c of children)c.parent=l.parent||0;
      doc.layers=doc.layers.filter(x=>x!==l&&x.target!==l.id);selected=children[0]?.id;render();return;
    }
    if(cmd==='memoryStack'){
      if(doc.layers.length>=256)throw Error('单个模板最多 256 层');
      stop();remember();
      const adj=make(doc,'效果','',0,doc.n,'adjust.layer','调整图层 · 回忆色调');
      adj.fx='adjust.layer';adj.target=0;
      adj.p={hue:'0',saturation:'55',exposure:'0.3',contrast:'100',blur:'0',glow:'12'};
      adj.keys=[E.numKey(0)];selected=adj.id;inspTab='fx';render();
      MW.toast('已创建单个「调整图层 · 回忆色调」，不再拆成多个色相/饱和度图层','ok',2200);return;
    }
    if(cmd==='adjust'){
      const owner=(l.type==='效果'&&l.fx!=='adjust.layer')?doc.layers.find(x=>x.id===l.target):l;
      if(!owner||owner.lock||!MW.Cine.adjustments.has(arg)||doc.layers.length>=256)throw Error('请检查目标锁定状态和图层数量');
      stop();remember();const f=make(doc,'效果','',owner.a,owner.b,arg);
      f.target=owner.id;selected=f.id;inspTab='fx';head=here(f);render();return;
    }
    if(['earlier','later','resetFx','dropFx'].includes(cmd)){
      if(l.type!=='效果')return;
      const stack=localEffects(l.target),index=stack.indexOf(l);
      const neighbor=stack[index+(cmd==='earlier'?-1:1)];
      if((cmd==='earlier'||cmd==='later')&&(!neighbor||neighbor.lock||index<0))return;
      if(cmd==='resetFx'&&!defs.has(l.fx))return;
      stop();remember();
      if(cmd==='dropFx'){
        doc.layers.splice(doc.layers.indexOf(l),1);if(selected===l.id)selected=l.target;
      }else if(cmd==='resetFx'){
        const def=defs.get(l.fx);
        for(const p of [...def.macroParams,...def.params]){
          if(!Object.hasOwn(l.p,p.key))continue;
          l.p[p.key]=String(p.default??'');
          for(const k of l.keys)if(k.v){delete k.v[p.key];if(!Object.keys(k.v).length)delete k.v;}
        }
      }else{
        const i=doc.layers.indexOf(l),j=doc.layers.indexOf(neighbor);
        [doc.layers[i],doc.layers[j]]=[neighbor,l];
      }
      render();return;
    }
    if(l.type==='组合'&&['park','remove'].includes(cmd))throw Error('请使用解散组合，或关闭组合可见性');
    if(cmd==='upload')return upload(l);
    if(cmd==='fitVideo'){
      if(!l.src.startsWith('@video/')&&l.src!==builtInVideo)throw Error('请先选择视频');
      const rec=A.getVideo(l.src,'合成预览-'+l.id);
      if(!rec.ready||!Number.isFinite(rec.el.duration))throw Error('视频还没读好，请稍后重试');
      stop();remember();const frames=Math.max(1,Math.round((rec.el.duration-Number(l.p.in||0))*doc.fps/(+l.p.rate||1)));
      trim(l,l.a,l.a+frames);head=here(l);render();if(l.a+frames>doc.n)MW.toast('已铺到场景末尾。如需完整播放，请加长场景。');return;
    }
    if(cmd==='fadeIn'&&here(l)>=l.b-1)throw Error('当前容器只剩一帧，请先延长片段或提前播放头');
    if(cmd==='delKey'&&(!hasKey(l)||l.keys.length<2))throw Error('只能删除当前帧上的关键帧，至少保留一个');
    if(cmd==='copy'&&doc.layers.length>=256)throw Error('图层已满');
    stop();remember();
    switch(cmd){
      case 'adjustLayer':{
        if(doc.layers.length>=256)throw Error('单个模板最多 256 层');
        stop();remember();
        const adj=make(doc,'效果','',0,doc.n,'adjust.layer','调整图层');
        adj.fx='adjust.layer';adj.target=0;adj.name='调整图层';
        adj.p={};
        adj.keys=[E.numKey(0)];
        selected=adj.id;inspTab='fx';render();
        MW.toast('已添加空白调整图层：从右侧「效果和预设」拖入或点 + 添加效果','ok',2200);return;
      }
      case 'solidLayer':{
        if(doc.layers.length>=256)throw Error('单个模板最多 256 层');
        stop();remember();
        const solid=make(doc,'场景','#ffffff',0,doc.n,'',nextSolidName());
        solid.extra={...(solid.extra||{}),isSolid:true};
        solid.keys=[E.numKey(0,960,540,100,0,100)];
        // 纯色图层默认放到最上层，方便当遮罩/压场底色；可在时间轴自由拖动排序。
        doc.layers.splice(doc.layers.indexOf(solid),1);doc.layers.push(solid);
        selected=solid.id;inspTab='props';render();
        MW.toast('已创建纯色图层，可在左侧「图层属性」修改颜色','ok',2200);return;
      }
      case 'nullObject':{
        if(doc.layers.length>=256)throw Error('单个模板最多 256 层');
        stop();remember();
        const nul=make(doc,'组合','',0,doc.n,'',nextNullName());
        nul.extra={...(nul.extra||{}),nullObject:true};
        nul.keys=[E.numKey(0,960,540,100,0,100)];
        selected=nul.id;inspTab='props';render();
        MW.toast('已创建空对象：把其他图层的父级设成它即可联动','ok',2200);return;
      }
      case 'animate':{
        if(PT&&PT.has(l,null,arg)){propsTools().freeze({kind:'param',owner:l,paramKey:arg},here(l));break;}
        const k=E.pose(l,here(l));
        if(k.v?.[arg]!=null){
          l.p[arg]=String(+k.v[arg].toFixed(3));
          for(const f of l.keys){if(f.v){delete f.v[arg];if(!Object.keys(f.v).length)delete f.v;}}
        }else{
          for(const f of l.keys)(f.v??={})[arg]=Number(l.p[arg])||0;
          keyframe(l);
        }
        break;
      }
      case 'eye':l.hidden=!l.hidden;break;
      case 'lock':l.lock=!l.lock;break;
      case 'markIn':trim(l,Math.min(now(),l.b-1),l.b);break;
      case 'markOut':trim(l,l.a,Math.max(l.a+1,now()+1));break;
      case 'key':keyframe(l);break;
      case 'delKey':l.keys=l.keys.filter(k=>k.t!==now());break;
      case 'pasteKey':if(copiedKey){const {v,...values}=copiedKey,k=keyframe(l,{...values,t:here(l)});if(k.v&&v)for(const key of Object.keys(k.v))if(v[key]!=null)k.v[key]=v[key];}break;
      case 'fadeIn':{
        const start=here(l),end=Math.min(l.b-1,start+Math.max(1,Math.round(doc.fps*.3)));
        const first=E.pose(l,start),last=E.pose(l,end),middle=l.keys.filter(k=>k.t>start&&k.t<end);
        if(l.keys.length+Number(!l.keys.some(k=>k.t===start))+Number(!l.keys.some(k=>k.t===end))>4096)throw Error('最多 4096 个关键帧');
        for(const k of middle)k.o*=((k.t-start)/(end-start));
        E.setKey(l,{...first,t:start,o:0,e:'匀速'});E.setKey(l,{...last,t:end});head=start;break;
      }
      case 'flip':case 'flipY':{
        const state=E.flipState(l,here(l));if(cmd==='flip')state.x=!state.x;else state.y=!state.y;
        E.setFlipKey(l,here(l),cmd==='flip'?state.x:null,cmd==='flipY'?state.y:null);break;
      }
      case 'delFlip':l.flipKeys=(l.flipKeys||[]).filter(k=>k.t!==here(l));break;
      case 'fill':trim(l,l.a,doc.n);break;
      case 'up':case 'down':{
        const shown=onStage().filter(x=>(x.parent||0)===(l.parent||0)),adjacent=shown[shown.indexOf(l)+(cmd==='up'?1:-1)];
        if(adjacent){const j=doc.layers.indexOf(l),k=doc.layers.indexOf(adjacent);[doc.layers[k],doc.layers[j]]=[l,adjacent];}
        break;
      }
      case 'copy':selected=E.duplicate(doc,l).id;break;
      case 'park':l.off=true;break;
      case 'remove':{
        const j=doc.layers.indexOf(l);if(MW.Containers.isSlot(l)){l.off=true;MW.toast('已移回容器设置，关键帧已保留');break;}doc.layers.splice(j,1);
        selected=doc.layers[Math.max(0,j-1)]?.id;break;
      }
    }
    render();
  }
  function run(a){
    if(!doc)return;
    const isAsyncModal=/^(?:save|saveAs|apply|update|import|delete|precompose|unprecompose|wrapFolder|renameFolder|renameLayer|upload|lutImport|ungroup)\b/.test(String(a||''));
    if(isAsyncModal&&busy)return;
    if(isAsyncModal)busy=true;
    try{
      const res=action(a);
      return Promise.resolve(res).catch(error).finally(()=>{if(isAsyncModal)busy=false;});
    }catch(err){if(isAsyncModal)busy=false;error(err);}
  }
  root.addEventListener('contextmenu',e=>{
    if(!active||!doc||e.target.closest('input,textarea,select,[contenteditable="true"]'))return;
    if(e.defaultPrevented)return;
    e.preventDefault();
    if(page!=='edit')return;
    e.stopPropagation();
    if(!e.target.closest('#cmStage,#cmTracks,#cmControls,#cmEffects')&&!(e.target.closest('#cmGraphPane')&&e.target.closest('[data-g-kf]')))return;
    const upBtn=e.target.closest('[data-fxp-kind="userPreset"]');
    if(upBtn&&aeFxPanel){
      const pid=upBtn.dataset.fxpId,preset=aeFxPanel.getPreset(pid);
      if(preset){
        MW.showContext(e.clientX,e.clientY,[
          {label:`应用预设「${preset.name}」`,icon:'sparkle',action:()=>run('userPreset:'+pid)},
          {label:'重命名预设…',icon:'text',action:async()=>{const nm=await MW.native.prompt('预设名称',preset.name,'重命名动画预设');if(nm!=null&&aeFxPanel.renameUserPreset(pid,nm)){effectList();MW.toast('已重命名预设','ok',1200);}}},
          {label:'导出全部预设 JSON',icon:'download',action:()=>aeFxPanel.exportPresets()},
          {sep:true},
          {label:'删除预设',icon:'trash',danger:true,action:()=>{if(aeFxPanel.deleteUserPreset(pid)){effectList();MW.toast('已删除预设','ok',1200);}}},
        ]);return;
      }
    }
    const fxCardEl=e.target.closest('#cmControls .cm-fx-card[data-fx-card]');
    if(fxCardEl){
      const fid=+fxCardEl.dataset.fxCard,fxLayer=doc.layers.find(x=>x.id===fid);
      if(fxLayer){
        MW.showContext(e.clientX,e.clientY,[
          {label:fxLayer.hidden?'启用此效果':'停用此效果',icon:'eye',action:()=>run('eye:'+fid)},
          {label:'复制效果',icon:'copy',action:()=>run('copyFx:'+fid)},
          {label:'粘贴效果',icon:'sparkle',disabled:!copiedFx,action:()=>run('pasteFx:'+fid)},
          {sep:true},
          {label:'提前处理（上移）',icon:'arrow-up',disabled:!!fxLayer.lock,action:()=>run('earlier:'+fid)},
          {label:'推后处理（下移）',icon:'arrow-down',disabled:!!fxLayer.lock,action:()=>run('later:'+fid)},
          {sep:true},
          {label:'重置效果参数',icon:'refresh',disabled:!!fxLayer.lock,action:()=>run('resetFx:'+fid)},
          {label:'另存为动画预设…',icon:'save',action:()=>run('saveAnimPreset:'+fid)},
          {sep:true},
          {label:'删除此效果',icon:'trash',danger:true,disabled:!!fxLayer.lock,action:()=>run('dropFx:'+fid)},
        ]);return;
      }
    }
    const pd=e.target.closest('[data-prop-key]');
    if(pd&&PT&&propTools){
      const owner=doc.layers.find(x=>x.id===+pd.dataset.owner);
      const parsed=propTools.parseToken(pd.dataset.token);
      const entry=owner&&parsed?PT.entryOf(owner,parsed.kind==='prop'?parsed.prop:null,parsed.kind==='param'?parsed.paramKey:null):null;
      const key=entry&&entry.keys.find(x=>x.t===+pd.dataset.propKey);
      if(owner&&key){
        if(selected!==owner.id){selected=owner.id;inspector();timeline();}
        const acts=[
          {label:`跳转到第 ${key.t} 帧`,icon:'clock',action:()=>{seek(clamp(+key.t,0,doc.n-1),false);sync();}},
          {sep:true},
          ...easeMenuItems(key),
          {sep:true},
          {label:'删除该关键帧',icon:'trash',danger:true,action:()=>{remember();const i=entry.keys.indexOf(key);if(i>=0)entry.keys.splice(i,1);if(!entry.keys.length)PT.remove(owner,parsed.kind==='prop'?parsed.prop:null,parsed.kind==='param'?parsed.paramKey:null);render();}},
        ];
        MW.showContext(e.clientX,e.clientY,acts);
        return;
      }
    }
    const td=e.target.closest('.cm-dot');
    if(td&&doc){
      const owner=doc.layers.find(x=>x.id===+td.dataset.id);
      const key=owner&&Array.isArray(owner.keys)?owner.keys.find(x=>x.t===+td.dataset.key):null;
      if(owner&&key){
        if(selected!==owner.id){selected=owner.id;inspector();timeline();}
        const acts=[
          {label:`跳转到第 ${key.t} 帧`,icon:'clock',action:()=>{seek(clamp(+key.t,0,doc.n-1),false);sync();}},
          {sep:true},
          ...easeMenuItems(key),
          {sep:true},
          {label:'删除该关键帧',icon:'trash',danger:true,action:()=>{remember();const i=owner.keys.indexOf(key);if(i>=0)owner.keys.splice(i,1);render();}},
        ];
        MW.showContext(e.clientX,e.clientY,acts);
        return;
      }
    }
    const gk=e.target.closest('[data-g-kf]');
    if(gk&&doc){
      const owner=current(),key=owner&&Array.isArray(owner.keys)?owner.keys.find(x=>x.t===+gk.dataset.gKf):null;
      if(owner&&key){
        const acts=[
          {label:`跳转到第 ${key.t} 帧`,icon:'clock',action:()=>{seek(clamp(+key.t,0,doc.n-1),false);sync();}},
          {sep:true},
          ...easeMenuItems(key),
          {sep:true},
          {label:'删除该关键帧',icon:'trash',danger:true,action:()=>{remember();const i=owner.keys.indexOf(key);if(i>=0)owner.keys.splice(i,1);render();}},
        ];
        MW.showContext(e.clientX,e.clientY,acts);
        return;
      }
    }
    const fRow=e.target.closest('[data-folder]');
    if(fRow&&layerGroups){
      const fid=fRow.dataset.folder,members=doc.layers.filter(x=>x.extra?.folder?.id===fid);
      const folder={id:fid,name:members[0]?.extra?.folder?.name||'文件夹',open:layerGroups.isOpen(fid),allHidden:members.every(m=>!!m.hidden),allLocked:members.every(m=>!!m.lock)};
      MW.showContext(e.clientX,e.clientY,layerGroups.buildFolderMenu({folder,onCmd:(c,a)=>run(a!=null?c+':'+a:c)}));
      return;
    }
    const rowEl=e.target.closest('[data-row]');
    const inRow=e.target.closest('.cm-layer-row,.cm-prop-row,.cm-prop-group-row,.cm-folder-row,.cm-region-row');
    if(e.target.closest('#cmTracks')&&!rowEl&&!inRow){
      // 时间轴空白区 / 时间尺右键：仿 AE 基础图层创建（调整图层 / 纯色图层 / 空对象）。
      if(layerGroups){
        const items=layerGroups.buildTimelineMenu({
          x:e.clientX,y:e.clientY,doc,now:now(),
          markerCount:(doc.markers||[]).length,
          fxCount:doc.layers.filter(x=>x.type==='效果'&&x.target>0&&String(x.fx||'').startsWith('color.')).length,
          showFxRows,
          onCmd:(c,a)=>run(a!=null?c+':'+a:c),onUndo:()=>history(),onRedo:()=>history(false),
          canUndo:!!undoStack.length,canRedo:!!redoStack.length,
        });
        MW.showContext(e.clientX,e.clientY,items);
      }else{
        MW.showContext(e.clientX,e.clientY,[
          {label:'新建调整图层（Adjustment Layer）',icon:'sparkle',action:()=>run('adjustLayer')},
          {label:'新建纯色图层（Solid Layer）',icon:'image',action:()=>run('solidLayer')},
          {label:'新建空对象（Null Object）',icon:'crosshair',action:()=>run('nullObject')},
          {sep:true},
          {label:'撤销',icon:'undo',disabled:!undoStack.length,action:()=>history()},
          {label:'重做',icon:'redo',disabled:!redoStack.length,action:()=>history(false)},
        ]);
      }
      return;
    }
    const row=rowEl,l=row?doc.layers.find(x=>x.id===+row.dataset.row):current();
    if(l&&!selectedIds.has(l.id)){selectedIds=new Set([l.id]);select(l);}
    else if(l){selected=l.id;inspector();timeline();}
    if(layerGroups){
      const ids=l?pickedIds(l.id):[];
      const tNow=now();
      const canSplit=!!(l&&!l.lock&&l.type!=='组合'&&tNow>l.a&&tNow<l.b-1);
      const items=layerGroups.buildContextMenu({
        x:e.clientX,y:e.clientY,doc,layer:l,selectedIds:ids,now:tNow,canSplit,
        hasCopiedKey:!!copiedKey,hasCopiedFx:!!copiedFx,canUndo:!!undoStack.length,canRedo:!!redoStack.length,
        fxCount:l?localEffects(l.id).length:0,showFxRows,
        buildEffectMenu:aeMenu?()=>aeMenu.buildEffectMenu(id=>applyFxEntryToLayer(id,l)):null,
        onCmd:(c,a)=>run(a!=null?c+':'+a:c),onUndo:()=>history(),onRedo:()=>history(false),
      });
      MW.showContext(e.clientX,e.clientY,items);
      return;
    }
    const action=cmd=>()=>{if(!l||doc.layers.includes(l))return run(l?cmd+':'+l.id:cmd);};
    const actions=l?[
      ...(['角色','常驻立绘','场景','视频','文字'].includes(l.type)?[{label:'选择图片 / 素材…',icon:'image',action:action('pickLayerAsset')}]:[]),
      ...(!['效果','组合'].includes(l.type)?[{label:l.extra?.isContainer?'取消容器定义':'定义为容器（模板可替换）',icon:'boxes',action:action('defineContainer')},{sep:true}]:[]),
      {label:'记录关键帧',icon:'pin',disabled:!!l.lock,action:action('key')},
      {label:'复制图层',icon:'copy',action:action('copy')},
      {label:l.lock?'解锁图层':'锁定图层',icon:'lock',action:action('lock')},
      {label:l.hidden?'显示图层':'隐藏图层',icon:'eye',action:action('eye')},
      {label:'移到候场',icon:'layers',disabled:!!l.lock,action:action('park')},{sep:true}
    ]:[];
    actions.push(...['场景','角色','常驻立绘','视频','文字','音效'].map(type=>({label:'添加'+type+'容器',icon:'plus',action:()=>run('add:'+type)})));
    actions.push({label:'打开演出编辑',icon:'sparkle',action:()=>run('tab:效果预设')},{sep:true},
      {label:'撤销',icon:'undo',disabled:!undoStack.length,action:()=>history()},
      {label:'重做',icon:'redo',disabled:!redoStack.length,action:()=>history(false)});
    MW.showContext(e.clientX,e.clientY,actions);
  });
  root.addEventListener('dragstart',e=>{
    if(!active||page!=='edit'||!doc)return;
    const slot=e.target.closest('[data-slot-drag]');
    if(slot){try{e.dataTransfer.setData('text/plain','mw-slot:'+slot.dataset.slotDrag);e.dataTransfer.effectAllowed='copyMove';}catch(_){}return;}
    const binAsset=e.target.closest('[data-bin-asset]');
    if(binAsset){binDragActive=true;try{e.dataTransfer.setData('text/plain','mw-bin-asset:'+binAsset.dataset.binAsset);e.dataTransfer.effectAllowed='copy';}catch(_){}return;}
    const bin=e.target.closest('[data-bin-drag]');
    if(bin){binDragActive=true;try{e.dataTransfer.setData('text/plain','mw-bin:'+bin.dataset.binDrag);e.dataTransfer.effectAllowed='copy';}catch(_){}return;}
    const fxpDrag=e.target.closest('[data-fxp-drag]');
    if(fxpDrag){
      const raw=fxpDrag.dataset.fxpDrag||'';
      const name=(fxpDrag.querySelector('.cm-fxp-name')?.textContent||fxpDrag.textContent||'效果').trim();
      const badge=(fxpDrag.querySelector('.cm-fxp-badge')?.textContent||'fx').trim();
      const isGlobal=raw.startsWith('mw-adjust:')||raw.startsWith('mw-memory:')||raw==='mw-preset:transform.flipX'||raw==='mw-preset:transform.flipY';
      fxDragMeta={raw,name,badge,isGlobal};
      root.classList.add('cm-fx-dragging');
      try{
        e.dataTransfer.setData('text/plain',raw);
        e.dataTransfer.effectAllowed='copy';
        if(e.dataTransfer.setDragImage)e.dataTransfer.setDragImage(makeDragGhost(badge,name,isGlobal),18,15);
      }catch(_){}
      return;
    }
    const layerDrag=e.target.closest('[data-layer-drag]');
    if(layerDrag){try{e.dataTransfer.setData('text/plain','mw-layer-reorder:'+layerDrag.dataset.layerDrag);e.dataTransfer.effectAllowed='move';}catch(_){}return;}
    const preset=e.target.closest('[data-preset-drag]');
    if(preset){
      const id=preset.dataset.presetDrag||'';
      const raw='mw-preset:'+id;
      const name=(preset.textContent||'效果').trim();
      const isGlobal=id==='transform.flipX'||id==='transform.flipY';
      fxDragMeta={raw,name,badge:'fx',isGlobal};
      root.classList.add('cm-fx-dragging');
      try{
        e.dataTransfer.setData('text/plain',raw);
        e.dataTransfer.effectAllowed='copy';
        if(e.dataTransfer.setDragImage)e.dataTransfer.setDragImage(makeDragGhost('fx',name,isGlobal),18,15);
      }catch(_){}
      return;
    }
    const fxDrag=e.target.closest('[data-fx-drag]');
    if(fxDrag){
      const card=fxDrag.closest('.cm-fx-card[data-fx-card]');
      if(card){
        try{
          e.dataTransfer.setData('text/plain','mw-fxcard:'+fxDrag.dataset.fxDrag);
          e.dataTransfer.effectAllowed='move';
          if(e.dataTransfer.setDragImage)e.dataTransfer.setDragImage(card,Math.min(48,Math.max(12,card.offsetWidth/2)),14);
        }catch(_){}
      }
      return;
    }
    if(e.target.closest('#cmControls .cm-fx-body,#cmControls .cm-fx-card :is(input,select,textarea,.cm-fx-param)')){e.preventDefault();return;}
    const card=e.target.matches&&e.target.matches('.cm-fx-card[data-fx-card]')?e.target:null;
    if(card){try{e.dataTransfer.setData('text/plain','mw-fxcard:'+card.dataset.fxCard);e.dataTransfer.effectAllowed='move';}catch(_){}}
  });
  function dropTarget(e){
    if(!active||page!=='edit'||!doc)return null;
    const z=e.target.closest(fxDragMeta?'#cmStage,#cmTracks,.cm-bottom,#cmControls':'#cmStage,#cmTracks,.cm-bottom,#cmControls .cm-fx-card');
    return z;
  }
  root.addEventListener('dragover',e=>{
    const z=dropTarget(e);if(!z)return;
    const t=(e.dataTransfer&&e.dataTransfer.types)||[];
    if(![...t].includes('text/plain')&&![...t].some(x=>x==='Text'))return;
    e.preventDefault();
    clearDropHints();
    if(fxDragMeta){
      root.classList.add('cm-fx-dragging');
      if(z.closest('#cmTracks,.cm-bottom')){
        const tracks=$('#cmTracks');
        const row=e.target.closest('.cm-layer-row');
        if(row){
          const ly=doc.layers.find(x=>x.id===+row.dataset.row);
          if(fxDragMeta.isGlobal){
            const rr=row.getBoundingClientRect(),above=(e.clientY-rr.top)<rr.height/2;
            row.classList.add(above?'cm-drop-above':'cm-drop-below');
            setDropPill(row.querySelector('.cm-track')||row,`插入到${above?'上方':'下方'} · ${fxDragMeta.name}`,'global');
          }else if(ly?.lock){
            try{e.dataTransfer.dropEffect='none';}catch(_){}
            row.classList.add('cm-fx-drop-blocked');
            setDropPill(row.querySelector('.cm-track')||row,`「${ly.name}」已锁定 · 无法挂载`,'blocked');
          }else if(ly){
            try{e.dataTransfer.dropEffect='copy';}catch(_){}
            if(tracks)tracks.classList.add('cm-has-fx-target');
            row.classList.add('cm-fx-drop-target');
            setDropPill(row.querySelector('.cm-track')||row,`松开挂载到「${ly.name}」 · ${fxDragMeta.name}`,'ok');
          }
        }else if(tracks){
          tracks.classList.add('cm-drop-hover');
          const cur=current();
          setDropPill(tracks,fxDragMeta.isGlobal?`松开新建全局层 · ${fxDragMeta.name}`:(cur?`松开应用到「${cur.name}」 · ${fxDragMeta.name}`:`松开添加 · ${fxDragMeta.name}`),fxDragMeta.isGlobal?'global':'ok');
        }
        return;
      }
      if(z.closest('#cmControls')){
        const cardsHost=z.querySelector('.cm-fx-cards')||z;
        const ownerId=+cardsHost.dataset?.owner||0;
        const owner=doc.layers.find(x=>x.id===ownerId)||current();
        cardsHost.classList.add('cm-drop-hover');
        setDropPill(cardsHost,owner?`松开添加到「${owner.name}」 · ${fxDragMeta.name}`:`松开添加 · ${fxDragMeta.name}`,fxDragMeta.isGlobal?'global':'ok');
        return;
      }
      if(z.id==='cmStage'){
        const cur=current();
        z.classList.add('cm-drop-hover');
        setDropPill(z,fxDragMeta.isGlobal?`松开新建全局层 · ${fxDragMeta.name}`:(cur?`松开应用到「${cur.name}」 · ${fxDragMeta.name}`:`松开添加 · ${fxDragMeta.name}`),fxDragMeta.isGlobal?'global':'ok');
        return;
      }
    }
    try{e.dataTransfer.dropEffect='copy';}catch(_){}
    if(binDragActive&&mediaBin&&z.closest('#cmTracks,.cm-bottom')){
      const row=e.target.closest('.cm-layer-row');
      const tr=row?.querySelector('.cm-track')||e.target.closest('.cm-track');
      const info=mediaBin.dropPlacement(row,e.clientY,tr,e.clientX,doc.n);
      if(row){
        row.classList.add('cm-drop-'+info.zone);
        if(info.zone==='middle'&&tr){row.style.setProperty('--drop-x',(info.frame/Math.max(1,doc.n-1)*100).toFixed(2)+'%');}
      }else z.classList.add('cm-drop-hover');
      return;
    }
    z.classList.add('cm-drop-hover');
  });
  root.addEventListener('dragleave',e=>{const z=e.target.closest('#cmStage,#cmTracks,.cm-bottom,#cmControls,#cmControls .cm-fx-card');if(z&&!z.contains(e.relatedTarget)){z.classList.remove('cm-drop-hover');if(!e.relatedTarget?.closest?.('#cmTracks,.cm-bottom,#cmStage,#cmControls'))clearDropHints();}});
  root.addEventListener('dragend',()=>{binDragActive=false;fxDragMeta=null;removeDragGhost();clearDropHints();});
  root.addEventListener('drop',e=>{
    const z=dropTarget(e);if(!z)return;
    let raw='';try{raw=e.dataTransfer.getData('text/plain')||'';}catch(_){}
    const row=e.target.closest('.cm-layer-row');
    const tr=row?.querySelector('.cm-track')||e.target.closest('.cm-track');
    const wasBin=binDragActive;binDragActive=false;fxDragMeta=null;removeDragGhost();clearDropHints();
    if(raw.startsWith('mw-slot:')){
      e.preventDefault();const id=+raw.slice(8),l=doc.layers.find(x=>x.id===id);
      if(l){select(l);if(z.closest('#cmTracks'))seek(here(l)+0,false);MW.toast('已选中素材槽：'+l.name,'ok',1300);}
      return;
    }
    if(raw.startsWith('mw-layer-reorder:')){
      e.preventDefault();const fromId=+raw.slice(17),toRow=row?+row.dataset.row:0;
      if(!toRow||toRow===fromId)return;
      const from=doc.layers.find(x=>x.id===fromId),to=doc.layers.find(x=>x.id===toRow);
      if(!from||!to||from.lock)return;
      const rr=row.getBoundingClientRect(),above=(e.clientY-rr.top)<rr.height/2;
      stop();remember();
      doc.layers.splice(doc.layers.indexOf(from),1);
      const nt=doc.layers.indexOf(to);
      // 时间轴显示倒序：拖到上方=更高的渲染索引 (nt+1)
      doc.layers.splice(clamp(above?nt+1:nt,0,doc.layers.length),0,from);
      selected=from.id;render();MW.toast('已调整图层顺序','ok',1100);return;
    }
    if(raw.startsWith('mw-bin-asset:')&&mediaBin){
      e.preventDefault();const parsed=mediaBin.parsePayload(raw.slice(13));if(!parsed)return;
      const placement=(wasBin||z.closest('#cmTracks,.cm-bottom'))?mediaBin.dropPlacement(row,e.clientY,tr,e.clientX,doc.n):{targetId:selected||0,zone:'above',frame:now()};
      insertAtPlacement(parsed.type,placement,{src:parsed.src,name:parsed.name});return;
    }
    if(raw.startsWith('mw-bin:')&&mediaBin){
      e.preventDefault();
      const parsed=mediaBin.parsePayload(raw.slice(7));
      if(!parsed)return;
      const placement=(wasBin||z.closest('#cmTracks,.cm-bottom'))
        ?mediaBin.dropPlacement(row,e.clientY,tr,e.clientX,doc.n)
        :{targetId:selected||0,zone:'above',frame:now()};
      insertAtPlacement(parsed.type,placement);return;
    }
    const ctrlOwnerId=z.closest('#cmControls')?.querySelector('.cm-fx-cards[data-owner]')?.dataset?.owner;
    const hoverLayer=row?doc.layers.find(x=>x.id===+row.dataset.row):(ctrlOwnerId?doc.layers.find(x=>x.id===+ctrlOwnerId):null);
    if(raw.startsWith('mw-adjust:')){e.preventDefault();return run('adjustLayer');}
    if(raw.startsWith('mw-memory:')){e.preventDefault();return run('memoryStack');}
    if(raw.startsWith('mw-motion:')){e.preventDefault();if(hoverLayer&&!hoverLayer.lock){selected=hoverLayer.id;selectedIds=new Set([hoverLayer.id]);}return run('motionPreset:'+raw.slice(10));}
    if(raw.startsWith('mw-mine:')){e.preventDefault();if(hoverLayer&&!hoverLayer.lock){selected=hoverLayer.id;selectedIds=new Set([hoverLayer.id]);}return run('mine:'+raw.slice(8));}
    if(raw.startsWith('mw-user-preset:')){e.preventDefault();return applyUserPreset(raw.slice(15),hoverLayer);}
    if(raw.startsWith('mw-preset:')){
      e.preventDefault();const id=raw.slice(10);if(id)applyFxEntryToLayer(id,hoverLayer);return;
    }
    if(raw.startsWith('mw-fxcard:')){
      e.preventDefault();const id=+raw.slice(10),from=doc.layers.find(x=>x.id===id),card=e.target.closest('.cm-fx-card[data-fx-card]');
      if(!from||!card||+card.dataset.fxCard===id)return;
      const to=doc.layers.find(x=>x.id===+card.dataset.fxCard);if(!to||to.target!==from.target)return;
      const fi=doc.layers.indexOf(from),ti=doc.layers.indexOf(to);if(fi<0||ti<0)return;
      remember();doc.layers.splice(fi,1);const ni=doc.layers.indexOf(to);doc.layers.splice(ti>fi?ni+1:ni,0,from);render();MW.toast('已调整特效堆栈顺序','ok',1200);return;
    }
  });
  root.addEventListener('click',e=>{
    const openMenu=root.querySelector('.cm-fxp-menu[open]');
    if(openMenu&&(!openMenu.contains(e.target)||e.target.closest('.cm-fxp-menu-pop button')))openMenu.open=false;
    const openFxMenu=root.querySelector('.cm-fx-menu[open]');
    if(openFxMenu&&(!openFxMenu.contains(e.target)||e.target.closest('.cm-fx-menu-pop button')))openFxMenu.open=false;
    const fxpToggle=e.target.closest('[data-fxp-toggle]');
    if(fxpToggle&&aeFxPanel){aeFxPanel.toggleSection(fxpToggle.dataset.fxpToggle);effectList();return;}
    const fxpClear=e.target.closest('[data-fxp-clear]');
    if(fxpClear){filter='';const inp=$('#cmSearch');if(inp){inp.value='';inp.focus();}library();return;}
    const fxpExp=e.target.closest('[data-fxp-expand]');
    if(fxpExp&&aeFxPanel){aeFxPanel.setAllOpen(fxpExp.dataset.fxpExpand==='1');effectList();return;}
    const fxpIo=e.target.closest('[data-fxp-io]');
    if(fxpIo&&aeFxPanel){
      if(fxpIo.dataset.fxpIo==='export'){aeFxPanel.exportPresets();MW.toast('已导出动画预设 JSON','ok',1400);}
      else choose('.json',async f=>{
        try{const n=aeFxPanel.importPresetsFromText(await f.text());effectList();MW.toast(`已导入 ${n} 个动画预设`,'ok',1600);}
        catch(err){MW.toast('导入预设失败：'+(err&&err.message?err.message:err),'err',3600);}
      });
      return;
    }
    const colorTagBtn=e.target.closest('[data-color-tag]');
    if(colorTagBtn&&doc&&aeMenu){
      e.preventDefault();e.stopPropagation();
      const lid=+colorTagBtn.dataset.colorTag,ly=doc.layers.find(x=>x.id===lid);if(!ly)return;
      const r=colorTagBtn.getBoundingClientRect();
      MW.showContext(r.right+4,r.top,aeMenu.LABEL_SWATCHES.map(([k,label])=>({label,swatch:k,checked:(ly.extra?.colorTag||'')===k,action:()=>run(`setColorTag:${lid}:${k}`)})));
      return;
    }
    const fxChip=e.target.closest('.cm-row-fx-chip');
    if(fxChip&&doc){e.preventDefault();e.stopPropagation();run('toggleFxRows');return;}
    const nameHit=e.detail===2?e.target.closest('[data-layer-name]'):null;
    if(nameHit&&doc){
      const l=doc.layers.find(x=>x.id===+nameHit.dataset.layerName);
      if(l&&!l.lock){Promise.resolve(MW.native.prompt('图层名称',l.name,'重命名图层')).then(name=>{if(name==null||!doc||!doc.layers.includes(l))return;const v=String(name).trim().slice(0,54);if(v&&v!==l.name){stop();remember();l.name=v;render();}}).catch(()=>{});}
      return;
    }
    const selHit=e.target.closest('[data-cm^="select:"]');
    if(selHit&&doc&&(e.ctrlKey||e.metaKey||e.shiftKey)){
      e.preventDefault();e.stopPropagation();
      const id=+selHit.dataset.cm.slice(7);
      if(e.ctrlKey||e.metaKey){
        syncSelIds();if(selectedIds.has(id)&&selectedIds.size>1)selectedIds.delete(id);else selectedIds.add(id);selected=id;
      }else if(e.shiftKey){
        const order=visibleDisplayOrder(),a=order.indexOf(selected),b=order.indexOf(id);
        if(a>=0&&b>=0){const lo=Math.min(a,b),hi=Math.max(a,b);selectedIds=new Set(order.slice(lo,hi+1));selected=id;}
        else{selectedIds=new Set([id]);selected=id;}
      }
      inspector();timeline();sync();return;
    }
    const dot=e.target.closest('[data-prop-key]');
    if(dot&&doc){
      if(window.__mwSkipPropDotClick)return;
      if(e.shiftKey)return;
      const owner=doc.layers.find(x=>x.id===+dot.dataset.owner);seek(clamp(+dot.dataset.propKey,0,doc.n-1),false);if(owner&&selected!==owner.id){selected=owner.id;inspector();}timeline();sync();return;
    }
    const b=e.target.closest('[data-cm]');
    if(b&&!b.disabled){if(b.dataset.cm.startsWith('select:'))selectedIds=new Set([+b.dataset.cm.slice(7)]);run(b.dataset.cm);}
  });
  bindScrub();
  root.addEventListener('wheel',e=>{
    if(!active||page==='rack'||!doc||!e.target.closest('#cmViewport'))return;
    e.preventDefault();
    const factor=e.deltaY<0?1.12:1/1.12;
    view.zoom=clamp(view.zoom*factor,0.5,4);
    applyView();
  },{passive:false});
  window.addEventListener('keyup',e=>{
    if(e.key===' '&&spaceDown){
      e.preventDefault();
      spaceDown=false;document.body.classList.remove('cm-space');
      const ae=document.activeElement,typing=!!ae&&(ae.isContentEditable||['input','textarea','select'].includes((ae.tagName||'').toLowerCase()));
      if(!spaceUsed&&active&&page==='edit'&&!typing){play();}
      spaceUsed=false;
    }
  });
  window.addEventListener('blur',()=>{spaceDown=false;spaceUsed=false;document.body.classList.remove('cm-space','cm-panning');});
  root.addEventListener('input',e=>{
    if(e.target.id==='cmSearch'){filter=e.target.value;const clr=$('[data-fxp-clear]');if(clr)clr.hidden=!filter;effectList();return;}
    if(e.target.id==='cmTplSearch'){tplQuery=e.target.value;const pos=e.target.selectionStart;renderTemplatesPage();const el=$('#cmTplSearch');if(el){el.focus();try{el.setSelectionRange(pos,pos);}catch{}}return;}
    if(e.target.id==='cmBinSearch'){binFilter=e.target.value;const pos=e.target.selectionStart;library();const el=$('#cmBinSearch');if(el){el.focus();try{el.setSelectionRange(pos,pos);}catch{}}return;}
    if(e.target.id==='cmTlFilter'){tlFilter=e.target.value;const pos=e.target.selectionStart;timeline();sync();const el=$('#cmTlFilter');if(el){el.focus();try{el.setSelectionRange(pos,pos);}catch{}}return;}
    if(e.target.id==='cmZoomSlider'&&doc){zoom=clamp(Math.round(Math.pow(2,+e.target.value)),1,64);timeline();sync();return;}
    if(e.target.hasAttribute('data-fx-slider')&&doc){
      const tok=e.target.dataset.fxSlider,cut=tok.indexOf(':');
      const fid=+tok.slice(0,cut),key=tok.slice(cut+1),f=doc.layers.find(x=>x.id===fid);
      if(!f||f.lock)return;
      const v=+e.target.value;if(!Number.isFinite(v))return;
      stop();setFxParamValue(f,key,v,true);
      const wrap=e.target.closest('.cm-fx-numwrap'),num=wrap?.querySelector('input[data-scrub]');
      if(num)num.value=Math.round(v*1000)/1000;
      sync();
    }
  });
  root.addEventListener('change',e=>{
    if(e.target.closest('#cmRack'))return;
    if(suppressChange)return;
    const el=e.target,d=el.dataset,l=current(),val=el.value;
    const number=Scrub?Scrub.parseNumber(val,el,0):clamp(+val,el.min===''?-Infinity:+el.min,el.max===''?Infinity:+el.max);
    if(el.hasAttribute('data-control')&&doc){
      const ctl=(doc.controls||[]).find(c=>c.id===el.dataset.control);if(!ctl)return;
      stop();remember();ctl.value=number;
      for(const t of ctl.targets||[]){
        const tl=doc.layers.find(x=>x.id===t.layer);if(!tl||tl.lock||!['x','y','s','r','o'].includes(t.prop))continue;
        const raw=number*(t.scale??1)+(t.offset??0);
        const lim=t.prop==='s'?[0,1000]:t.prop==='o'?[0,100]:t.prop==='r'?[-3600,3600]:[-9999,9999];
        keyframe(tl,{[t.prop]:clamp(Math.round(raw*100)/100,lim[0],lim[1])});
      }
      render();return;
    }
    if(el.hasAttribute('data-ctl-name')&&doc){
      const ctl=(doc.controls||[]).find(c=>c.id===el.dataset.ctlName);if(!ctl)return;
      stop();remember();ctl.name=String(val||'').trim().slice(0,40)||ctl.name;render();return;
    }
    if((el.hasAttribute('data-rgn-start')||el.hasAttribute('data-rgn-end'))&&doc){
      const id=el.dataset.rgnStart||el.dataset.rgnEnd,r=(doc.regions||[]).find(x=>x.id===id);if(!r)return;
      stop();remember();
      if(el.hasAttribute('data-rgn-start'))r.start=clamp(Math.round(+val||0),0,Math.max(0,doc.n-1));
      else r.end=clamp(Math.round(+val||1),1,doc.n);
      if(r.end<=r.start)r.end=Math.min(doc.n,r.start+1);
      if(r.start>=r.end)r.start=Math.max(0,r.end-1);
      render();return;
    }
    if(el.hasAttribute('data-slot-bind')&&l&&!l.lock){
      const src=val&&boundSource(l,val);
      if(val&&(!src||src==='NA'))MW.toast('当前缺少绑定素材，套用前请选择对应角色或台词。','warn');
      stop();remember();l.extra??={};if(val)l.extra.素材绑定=val;else delete l.extra.素材绑定;
      if(src&&src!=='NA')l.src=src;render();return;
    }
    if(el.hasAttribute('data-parent-group')&&l&&!l.lock){
      try{E.validateGroups(doc.layers.map(x=>x===l?{...x,parent:+val}:x));stop();remember();l.parent=+val;render();}
      catch(err){el.value=l.parent||0;error(err);}return;
    }
    if(el.hasAttribute('data-row-blend')&&doc){
      const rl=doc.layers.find(x=>x.id===+el.dataset.rowBlend);if(!rl||rl.lock)return;
      stop();remember();rl.blend=val;render();return;
    }
    if(el.hasAttribute('data-row-parent')&&doc){
      const rl=doc.layers.find(x=>x.id===+el.dataset.rowParent);if(!rl||rl.lock)return;
      try{E.validateGroups(doc.layers.map(x=>x===rl?{...x,parent:+val}:x));stop();remember();rl.parent=+val;render();}
      catch(err){el.value=rl.parent||0;error(err);}return;
    }
    if(el.hasAttribute('data-solid-color')&&l&&!l.lock&&doc){
      const color=String(el.value||'').toLowerCase();
      if(!/^#[0-9a-f]{6}$/.test(color))return;
      stop();remember();l.src=color;render();return;
    }
    if(el.id==='cmQuickAeFx'){const fxId=val;el.value='';if(fxId)run('fx:'+fxId);return;}
    if(el.id==='cmPlaySpeed'){return run('setSpeed:'+val);}
    if(el.id==='cmPreviewRes'){return run('setRes:'+val);}
    if(el.id==='cmViewZoomPreset'){if(val){view.zoom=Number(val)||1;view.x=0;view.y=0;applyView();}el.value='';return;}
    if(el.id==='cmGroup'){section=val;effectList();return;}
    if(el.id==='cmFrame'){const was=now();seek(+val,false);motion.scrubbed(was,now());return;}
    if(el.hasAttribute('data-track-input')&&doc){
      const owner=doc.layers.find(x=>x.id===+el.dataset.owner),tr=propsTools().parseToken(el.dataset.token);
      if(!owner||owner.lock||!tr)return;
      stop();remember();setTrackValue(owner,tr,number);
      const st=$('.cm-state');if(st){st.textContent='有修改';st.dataset.state='dirty';}MW.$('#undoBtn').disabled=false;MW.$('#redoBtn').disabled=true;
      timeline();sync();return;
    }
    if(el.hasAttribute('data-fx-param')&&doc){
      const [fid,key]=String(el.dataset.fxParam).split(':');const f=doc.layers.find(x=>x.id===+fid);
      if(!f||f.lock)return;
      stop();remember();const numeric=el.hasAttribute('data-scrub')||el.type==='number';
      setFxParamValue(f,key,numeric?number:val,numeric);
      if(numeric)el.value=number;
      const st=$('.cm-state');if(st){st.textContent='有修改';st.dataset.state='dirty';}MW.$('#undoBtn').disabled=false;MW.$('#redoBtn').disabled=true;
      sync();return;
    }
    if(val===''&&(el.type==='number'||el.hasAttribute('data-scrub'))){sync();return;}
    if(el.id==='cmTitle'){remember();doc.name=val.trim().replace(/[|\r\n]/g,'·')||'未命名演出';el.value=doc.name;}
    else if(el.id==='cmDuration'){
      el.value=displayTime(doc.n);return motion.resize(Math.max(1,Math.round(number*doc.fps)));
    }else{
      if(!l||l.lock)return;stop();remember();
      if(d.l){if(d.l==='src'){if(l.extra)delete l.extra.素材绑定;l.dy=0;l.sourceName='';}l[d.l]=d.l==='target'?+val:val;if(d.l==='src'||d.l==='name')library();if(d.l==='target'||d.l==='name'||d.l==='src')inspector();}
      else if(d.time){const t=Math.round(+val*doc.fps);trim(l,d.time==='a'?Math.min(l.b-1,t):l.a,d.time==='b'?t:l.b);head=here(l);el.value=displayTime(l[d.time]);}
      else if(d.pose){keyframe(l,{[d.pose]:d.pose==='e'?val:number});if(el.hasAttribute('data-scrub')||el.type==='number')el.value=number;}
      else if(d.param&&PT.has(l,null,d.param)){PT.setKey(l,null,d.param,here(l),number,undefined,E.newId);el.value=number;}
      else if(d.param&&E.pose(l,here(l)).v?.[d.param]!=null){keyframe(l).v[d.param]=number;el.value=number;}
      else if(d.param){const numeric=el.hasAttribute('data-scrub')||el.type==='number';l.p[d.param]=numeric?String(number):val;el.value=l.p[d.param];if(d.param==='layer'){if(val==='back')backLayer(l);else{doc.layers.splice(doc.layers.indexOf(l),1);doc.layers.push(l);}}}
    }
    const st=$('.cm-state');if(st){st.textContent='有修改';st.dataset.state='dirty';}MW.$('#undoBtn').disabled=false;MW.$('#redoBtn').disabled=true;if(page==='edit'){timeline();sync();}
  });
  let ready;
  function enter(){
    if(quickNext){quickNext=false;return;}
    if(active)return ready;
    if(!doc&&MW.EditWorkspace.state()&&drafts.has(workspaceKey()))resume(drafts.get(workspaceKey()));
    if(!doc&&MW.EditWorkspace?.draft)try{const d=MW.EditWorkspace.draft;doc=adapted(d.rgl);head=E.frame(d.head||0,doc.n);selected=d.selected;selectedTemplate=d.selectedTemplate||'';savedState=d.savedState||'';
      if(d.link){instance=connect(d.link.line,d.link.raw);instance.baseline=d.link.baseline;}
    }catch(e){error(e);}
    // 普通点击/切换进入演出台固定落在 AE 式启动台（继续编辑横条 + 三张主入口卡）；
    // 只有显式「进入演出台编辑」（editTimeline / 舞台内双击容器等）才直接打开时间轴。
    page='hub';compTabs?.activate('home');
    const request=++generation;active=true;document.body.dataset.cmPage=page;MW.Perf?.exit?.();MW.pause();MW.Dialogs.closeTour?.();document.body.dataset.composer='1';
    ready=(async()=>{
      const [catalog,v]=await Promise.all([MW.api.perfCatalog(),MW.api.perfVideos().catch(()=>({}))]);
      if(request!==generation||!active)return;
      cat=MW.Cine.extend(catalog);defs.clear();for(const f of cat.effects)defs.set(f.id,f);for(const [id,def] of transformDefs)defs.set(id,def);
      // 效果目录里「一直生效」的项会自动成为容器设置里的系统容器面板。
      MW.SystemPanels?.setCatalog(cat);
      templates=cat.items.filter(i=>i.kind==='template');videos=v.videos||[];
      const at=S.selection.line, here=MW.getLine(at);
      if(instance)follow();
      if(!doc&&/^\s*<compose>:/.test(here)){
        try{openLinked(at);}catch(e){error(e);}
      }
      if(!doc){if(S.mode==='stage')page='hub';replace(fresh());}else{
        if(doc.fps!==fps()){head=E.frame(head*fps()/doc.fps,Math.round(doc.n*fps()/doc.fps));doc=adapted(E.encode(doc));}
        render();
      }
    })().catch(e=>{if(request===generation){exit();error(e);MW.Perf?.enter?.();}});return ready;
  }
  function exit(){
    if(active&&doc){
      if(root.contains(document.activeElement))document.activeElement.blur();
      cacheLinked();keepDraft();
    }
    ++generation;active=false;fxConsole?.close();MW.Cine.stop();motion.cancel();drag=null;document.body.classList.remove('cm-scrubbing','cm-panning');stop();page='hub';delete document.body.dataset.cmPage;delete document.body.dataset.composer;A.releaseVideos();MW.Stage.invalidate();}
  async function quick(){
    if(S.mode!=='stage'){quickNext=true;await MW.setMode('stage');quickNext=false;}
    if(S.mode!=='stage')return;exit();await MW.Perf.enter();
  }
  async function edit(line,atFrame){
    const owner=S.doc,raw=MW.getLine(line);if(!['stage','avg'].includes(S.mode))await MW.setMode('stage');
    if(!['stage','avg'].includes(S.mode))return;
    // 从剧本/舞台入口点「演出台」先落在容器首页（#cmRack），不再直接跳进时间轴；要继续编辑时间轴由用户双击容器卡片或点「编辑时间轴」进入。
    if(active&&page==='edit')compTabs?.saveHead(compTabs.active(),head);
    await enter();if(active&&owner===S.doc)try{
      if(MW.getLine(line)===raw){
        openLinked(line);
        page='edit';group='效果预设';inspTab='fx';
        if(compTabs&&compTabs.active()==='home')compTabs.openMain(doc?.name||'主演出');
        if(Number.isFinite(atFrame))seek(atFrame);
        MW.selectLine(line,{seek:false});
        render();
      }
    }catch(e){error(e);}
  }
  /** 仅由「进入演出台编辑」右键入口调用：直接打开时间轴编辑页（不落在首页）。 */
  async function editTimeline(line,atFrame){
    const target=Math.max(1,Math.round(Number(line)||S.selection.line||1));
    const owner=S.doc,raw=MW.getLine(target)||'',isCompose=raw.trim().startsWith('<compose>:');
    if(S.mode!=='stage'){MW.setMode('stage');await Promise.resolve();}
    if(S.mode!=='stage')return;
    await enter();
    if(!active||owner!==S.doc)return;
    if(MW.getLine(target)!==raw)return;
    if(page==='edit')compTabs?.saveHead(compTabs.active(),head);
    try{
      if(isCompose){
        openLinked(target);
        if(!active)return;
      }else if(!doc){
        // 这一行还没有 <compose> 演出模板：开一份独立草稿，直接落到时间轴编辑页。
        replace(fresh());
        if(!active)return;
      }
      page='edit';group='效果预设';inspTab='fx';
      if(compTabs&&compTabs.active()==='home')compTabs.openMain((instance&&isCompose)?(doc?.name||'主演出'):'主演出');
      if(Number.isFinite(atFrame))head=clamp(Math.round(atFrame),0,(doc?.n||1)-1);
      MW.selectLine(target,{seek:false});
      render();
    }catch(e){error(e);}
  }
  function key(e,typing){
    const k=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
    if(mod&&k==='s'){e.preventDefault();document.activeElement?.blur();if(MW.Atelier.practicing)MW.Atelier.finish();else run('save');return true;}
    if(page==='edit'&&mod&&(e.code==='Space'||e.key===' ')&&fxConsole){e.preventDefault();e.stopPropagation();fxConsole.toggle();return true;}
    if(typing){
      if(page==='rack'&&e.key==='Escape'&&e.target.id==='crSearch'){
        e.preventDefault();e.target.blur();rack.clearFilters();return true;
      }
      if(page==='edit'&&e.key==='Escape'&&e.target.id==='cmSearch'){
        e.preventDefault();if(e.target.value){filter='';e.target.value='';library();}else e.target.blur();return true;
      }
      if(e.key==='Enter'&&e.target.matches('#composer input')){e.preventDefault();e.target.blur();}
      return true;
    }
    if(k==='escape'){
      const openPop=root.querySelector('.cm-fx-menu[open], .cm-fxp-menu[open]');
      if(openPop){e.preventDefault();openPop.open=false;return true;}
      if(page==='rack'){
        const hasFilter=!!(rack.hasFilter?.());
        if(hasFilter){e.preventDefault();rack.clearFilters();MW.toast('已清除全部筛选','ok',1200);return true;}
      }
      motion.cancel();if(page==='rack')openPage('edit');return true;
    }
    if(mod&&k==='k'&&doc&&aeMenu){e.preventDefault();aeMenu.openCompSettings();return true;}
    if(page==='edit'&&mod&&e.shiftKey&&k==='d'&&doc){e.preventDefault();run('splitLayer');return true;}
    if(page==='edit'&&mod&&e.altKey&&k==='f'&&doc){e.preventDefault();run('fitComp');return true;}
    if(page==='edit'&&mod&&e.altKey&&k==='home'&&doc){e.preventDefault();run('resetAnchor');return true;}
    if(page==='edit'&&mod&&!e.shiftKey&&!e.altKey&&k==='a'&&doc){e.preventDefault();run('selectAllLayers');return true;}
    if(page==='edit'&&e.key==='F9'){e.preventDefault();run(e.shiftKey&&(e.ctrlKey||e.metaKey)?'easeOut':e.shiftKey?'easeIn':'easyEase');return true;}
    if(page==='edit'&&e.shiftKey&&e.key==='F3'){e.preventDefault();run('graphToggle');return true;}
    if(page==='edit'&&aeTools?.handleKey(e)){e.preventDefault();return true;}
    if(page==='edit'&&e.altKey&&['[',']'].includes(e.key)&&doc){e.preventDefault();run(e.key==='['?'markIn':'markOut');return true;}
    if(page==='edit'&&e.altKey&&['arrowleft','arrowright'].includes(k)){e.preventDefault();run(k==='arrowleft'?'nudgeLeft':'nudgeRight');return true;}
    if(page==='edit'&&e.key===' '&&!mod&&!e.altKey){e.preventDefault();spaceDown=true;spaceUsed=false;document.body.classList.add('cm-space');return true;}
    if(page==='edit'&&mod&&e.shiftKey&&k==='m'&&doc){e.preventDefault();run('prevMarker');return true;}
    if(page==='edit'&&!mod&&!e.altKey&&doc){
      const l=current();
      if(k==='delete'&&selectedPropKeys.size&&PT){
        e.preventDefault();stop();remember();
        for(const pkey of [...selectedPropKeys]){
          const [oid,tok,tk]=pkey.split('|'),owner=doc.layers.find(x=>x.id===+oid),parsed=propsTools().parseToken(tok);
          if(!owner||owner.lock||!parsed)continue;
          const prop=parsed.kind==='prop'?parsed.prop:null,pk=parsed.kind==='param'?parsed.paramKey:null;
          const tr=PT.entryOf(owner,prop,pk);
          if(tr){tr.keys=tr.keys.filter(x=>x.t!==+tk);if(!tr.keys.length)PT.remove(owner,prop,pk);}
        }
        selectedPropKeys.clear();render();MW.toast('已删除选中的属性关键帧','ok',1300);return true;
      }
      if(k==='u'){e.preventDefault();run('revealAnimated');return true;}
      if(k==='e'){e.preventDefault();run('revealEffects');return true;}
      if(k==='b'){e.preventDefault();run('workStart');return true;}
      if(k==='n'){e.preventDefault();run('workEnd');return true;}
      if(e.key==='['){e.preventDefault();run('moveToPlayhead');return true;}
      if(e.key===']'){e.preventDefault();run('alignOutToPlayhead');return true;}
      if(k==='pageup'||k==='pagedown'){e.preventDefault();const delta=(e.shiftKey?10:1)*(k==='pagedown'?1:-1);seek(clamp(head+delta,0,doc.n-1));return true;}
      if(k==='home'){e.preventDefault();seek(0);return true;}
      if(k==='end'){e.preventDefault();seek(doc.n-1);return true;}
      if(k==='j'&&!e.shiftKey&&(l||onStage().length)){e.preventDefault();run('prevKey');return true;}
      if((k==='k'||(k==='j'&&e.shiftKey))&&(l||onStage().length)){e.preventDefault();run('nextKey');return true;}
      if(k==='m'&&!e.shiftKey){e.preventDefault();run('beat');return true;}
      if(k==='m'&&e.shiftKey){e.preventDefault();run('nextMarker');return true;}
      if(['p','s','r','t'].includes(k)&&l&&doc){
        e.preventDefault();
        if(!expanded.has(l.id)||transformClosed.has(l.id)){expanded.add(l.id);transformClosed.delete(l.id);timeline();}
        const token={p:'p:x',s:'p:s',r:'p:r',t:'p:o'}[k];
        const row=root.querySelector(`.cm-prop-row[data-prop-row="${l.id}:${token}"]`);
        if(row){row.scrollIntoView({block:'nearest'});row.classList.add('cm-prop-focus');setTimeout(()=>row.classList.remove('cm-prop-focus'),900);}
        return true;
      }
    }
    if(page==='rack'&&!mod){
      if(k==='/'){e.preventDefault();root.querySelector('#crSearch')?.focus();root.querySelector('#crSearch')?.select?.();return true;}
      if(['arrowleft','arrowright','arrowup','arrowdown','home','end'].includes(k)){e.preventDefault();rack.navKey(k);return true;}
      if(k===' '||k==='enter'||k==='delete'){e.preventDefault();rack.keyAction(k);return true;}
    }
    if(page==='rack'&&!mod&&k==='a'){e.preventDefault();run('rackAdd:角色');return true;}
    if(page==='rack'&&!mod&&['1','2','3','4'].includes(k))return false;
    if(page==='rack'&&!(mod&&['z','y'].includes(k)))return true;
    const cmd=e.altKey&&['arrowup','arrowdown'].includes(k)?(k==='arrowup'?'up':'down'):mod?({z:e.shiftKey?'redo':'undo',y:'redo',c:'copyKey',v:'pasteKey',d:'copy'})[k]:({' ':'play',arrowleft:'prev',arrowright:'next',delete:'remove',i:'markIn',o:'markOut'})[k];
    if(!cmd)return !['1','2','3','4'].includes(k)&&!(mod&&k==='k');
    e.preventDefault();run(cmd);return true;
  }
  function suspend(){
    keepDraft();
    const p={doc,selected,head,instance,selectedTemplate,savedState,undoStack,redoStack,page};
    cast.reset();doc=instance=null;undoStack=[];redoStack=[];selectedTemplate=savedState='';page='edit';rack.reset();return p;
  }
  function resume(p){({doc,selected,head,instance,selectedTemplate,savedState,undoStack,redoStack,page}=p);rack.reset();}
  async function openTemplate(item) {
    if (!item) return;
    if (!active) await enter();
    if (!active) return;
    return replace(fromTemplate(item), !item.builtIn ? (item.id || '') : '');
  }
  async function openPresetContainer(info) {
    const build = MW.Features && MW.Features.Perf && MW.Features.Perf.buildPresetContainer;
    if (!build || !info) return;
    const raw = build(Object.assign({ fps: (MW.S.tl && MW.S.tl.fps) || 30 }, info));
    if (!active) await enter();
    if (!active) return;
    return replace(raw, '');
  }
  MW.Composer={stop,persistDraft:keepDraft,stackRecipe(recipe,after=false,preview){
    if(!doc||!recipe)throw Error('请先打开演出台和模板');
    const at=after?Math.max(0,...doc.layers.filter(l=>!l.off).map(l=>l.b)):now();
    const draft=MW.ShowRecipes.stack(doc,recipe,{at,preview,selected:current()?.id});checkedLine(draft);
    stop();remember();doc=draft;selected=doc.layers.at(-1)?.id;head=E.frame(at,doc.n);page='edit';document.body.dataset.cmPage=page;keepDraft();render();
  },reflow(){if(active&&doc&&page==='edit'&&$('#cmTracks')){timeline();sync();}},suspend,resume,run,get layer(){return current();},get onStage(){return doc?projection():null;},get active(){return active;},get linkedLine(){return instance&&!instance.warning?MW.locateRef(instance.ref):0;},get pending(){return pendingWrite;},get doc(){return doc;},get head(){return head;},get unsaved(){return !!doc&&E.encode(doc)!==savedState&&E.encode(doc)!==instance?.raw;},get canUndo(){return !!undoStack.length;},get canRedo(){return !!redoStack.length;},enter,exit,quick,edit,editTimeline,openTemplate,openPresetContainer,key,tick,undo:()=>history(),redo:()=>history(false),search(q){if(!cat)return;group='效果预设';section='全部';filter=q;page='edit';render();}};
})(window.MW);

