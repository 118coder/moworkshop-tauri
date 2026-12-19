/* 晴窗 · 拼桌。只调整现有面板盒子，不搬走编辑器、画布、媒体和监听器。
 * 保存格式：二叉分栏树 + 可重叠的浮动页组。只记面板标识和比例，不含工程内容。 */
(function (MW) {
  'use strict';
  const {S,Atelier:H,clamp,esc}=MW, $=s=>document.querySelector(s), body=document.body;
  const button=$('#swWork'), svg=H.svg, copy=x=>structuredClone(x), px=x=>Math.round(x)+'px';
  const G=(...tabs)=>({tabs,active:tabs[0]}), X=(r,a,b)=>({dir:'x',r,a,b}), Y=(r,a,b)=>({dir:'y',r,a,b});
  const gap=8, bar=30, margin=6;
  // 监看默认带播放栏，也可把播放栏拆成独立面板。
  const configs={
    pro:{name:'剧本对照',root:'#workspace',parts:{media:['素材库','#library',180],screen:['监看','#stageArea',336],settings:['属性','#inspector',216],lines:['剧本','#scriptDock',228],time:['时间轴','#timelineWrap',320],player:['播放栏','#transport',290]},
      presets:[['剧本对照',()=>Y(.69,X(.20,G('media','settings'),X(.36,G('lines'),G('screen'))),G('time'))],['四栏',()=>Y(.68,X(.16,G('media'),X(.31,G('lines'),X(.72,G('screen'),G('settings')))),G('time'))],['精剪',()=>X(.76,Y(.43,G('screen'),G('time')),G('settings','media','lines'))]]},
    avg:{name:'AVG 剧本',root:'#avgStudio',parts:{tree:['章节','#avgTree',145],cards:['卡片','#avgBlocks',300],monitor:['画面','#avgPreview',242],inspect:['检查器','#avgInspector',236]},
      presets:[['均衡',()=>X(.16,G('tree'),X(.56,G('cards'),Y(.53,G('monitor'),G('inspect'))))],['写对白',()=>X(.21,G('tree','inspect'),X(.6,G('cards'),G('monitor')))],['对画面',()=>X(.31,G('cards','tree'),X(.68,G('monitor'),G('inspect')))]]},
    edit:{name:'演出修改',root:'#composer',parts:{layers:['容器和预设','#cmLibrary',207],canvas:['演出画面','.cm-preview',315],control:['特效控件','#cmControls',240],keys:['图层时间轴','.cm-bottom',325]},
      presets:[['均衡',()=>Y(.65,X(.19,G('layers'),X(.72,G('canvas'),G('control'))),G('keys'))],['大画面',()=>Y(.7,X(.76,G('canvas'),G('control','layers')),G('keys'))],['关键帧',()=>X(.76,Y(.5,G('canvas'),G('keys')),G('control','layers'))]]},
    rack:{name:'容器设置',root:'#cmRack',parts:{types:['分类','.cr-side',182],cards:['容器库','.cr-main',330],details:['容器属性','#crDetails',235]},
      presets:[['均衡',()=>X(.19,G('types'),X(.7,G('cards'),G('details')))],['大图库',()=>X(.76,G('cards'),G('details','types'))],['左手调整',()=>X(.27,Y(.35,G('types'),G('details')),G('cards'))]]},
    normal:{name:'普通 · 素材',root:'#echoNormal',parts:{files:['工程','.en-left',203],main:['素材和角色','.en-center | .en-actions',294],props:['预览和属性','.en-right',262]},
      presets:[['均衡',()=>X(.2,G('files'),X(.57,G('main'),G('props')))],['多看素材',()=>X(.68,G('main'),G('files','props'))],['大预览',()=>X(.39,G('main','files'),G('props'))]]},
    text:{name:'普通 · 剧本',root:'#echoNormal',parts:{files:['工程','.en-left',202],text:['剧本','.en-center',360]},
      presets:[['均衡',()=>X(.24,G('files'),G('text'))],['右侧目录',()=>X(.75,G('text'),G('files'))],['专注书写',()=>G('text','files')]]}
  };
  function context(){
    if(MW.Composer?.active)return body.dataset.cmPage==='rack'?'rack':'edit';
    if(S.mode==='pro')return ['stage','script'].includes(body.dataset.focus)?'':'pro';
    if(S.mode==='avg')return body.dataset.avgView==='script'?'avg':'';
    if(S.mode==='normal')return $('#echoNormal .en-center.full')?'text':'normal';
    return '';
  }
  const editingTime=()=>body.dataset.focus==='timeline';
  const identifier=k=>'layout.v2.'+k+(k==='pro'&&editingTime()?'.timeline':'')+'.'+screen.availWidth+'x'+screen.availHeight;
  const preset=(cfg,i=0)=>({dock:cfg.presets[i][1](),floating:[],locked:false});
  const defaultTree=cfg=>cfg===configs.pro?preset(cfg,editingTime()?2:0):null;
  function valid(value,cfg){
    const remaining=new Set(Object.keys(cfg.parts));
    function good(n,depth=0){
      if(!n||depth>8)return false;
      if(Array.isArray(n.tabs))return n.tabs.includes(n.active)&&n.tabs.every(k=>remaining.delete(k));
      return (n.dir==='x'||n.dir==='y')&&Number.isFinite(n.r)&&n.r>0&&n.r<1&&good(n.a,depth+1)&&good(n.b,depth+1);
    }
    if(!good(value?.dock)||!Array.isArray(value.floating)||!value.floating.every(f=>Array.isArray(f?.tabs)&&good(f)&&['x','y','w','h'].every(k=>Number.isFinite(f[k]))))return false;
    // 旧布局没有独立播放栏，缺省跟随监看。隐藏状态与布局一起保存。
    if(cfg===configs.pro&&remaining.has('player'))remaining.delete('player');
    const hidden=value.hidden??[];
    return Array.isArray(hidden)&&hidden.every(k=>remaining.delete(k))&&!remaining.size;
  }
  const first=n=>n.tabs?n:first(n.a);
  const find=(n,k)=>n.tabs?(n.tabs.includes(k)?n:null):find(n.a,k)||find(n.b,k);
  function mutate(n,target,fn){
    if(n===target)return fn(n);
    if(n.tabs)return n;
    n.a=mutate(n.a,target,fn);n.b=mutate(n.b,target,fn);return n.a&&n.b?n:n.a||n.b;
  }
  let view=null,tree=null,profile='',menu=null,full=null,gesture=null,chrome=null,hint=null,pending=0;
  let panes=[],cuts=[],targets=[],bounds=null,undo=[],redo=[];
  const previous=new Map();
  /* ---------------- 拖拽视觉：浮签 / 落点标签 / 尺寸提示 ---------------- */
  let ghost=null,sizeTag=null,measureTag=null,dropHead=null,moveRAF=0,moveEvent=null,barEls=[],rimEls=[],cutEls=[];
  const ACT_ICON={
    center:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.6" width="11" height="4.6" rx="1.4" fill="currentColor" opacity=".55"/><rect x="2.5" y="8.8" width="11" height="4.6" rx="1.4" fill="currentColor"/></svg>',
    left:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="3.1" y="4.1" width="4.1" height="7.8" rx="1" fill="currentColor"/></svg>',
    right:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="8.8" y="4.1" width="4.1" height="7.8" rx="1" fill="currentColor"/></svg>',
    top:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="3.1" y="4.1" width="9.8" height="4.1" rx="1" fill="currentColor"/></svg>',
    bottom:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="3.1" y="7.8" width="9.8" height="4.1" rx="1" fill="currentColor"/></svg>',
    float:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.6" y="4.2" width="8.6" height="8.2" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="5.8" y="2.2" width="8.6" height="7.6" rx="1.6" fill="currentColor"/></svg>',
    reorder:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3v10M12.5 3v10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2.2 2.2"/></svg>'
  };
  function pillPlace(el,x,y){
    if(!el)return;
    const w=el.offsetWidth||64,h=el.offsetHeight||22;
    const bx=clamp(x,bounds.x+2,bounds.x+bounds.w-w-2),by=clamp(y,bounds.y+2,bounds.y+bounds.h-h-2);
    el.style.transform=`translate3d(${Math.round(bx)}px,${Math.round(by)}px,0)`;
  }
  function style(el,props){
    if(!el)return;if(!previous.has(el))previous.set(el,{});
    const original=previous.get(el);
    for(const [k,v] of Object.entries(props)){if(!(k in original))original[k]=el.style[k];if(el.style[k]!==String(v))el.style[k]=v;}
  }
  function unpaint(){
    for(const [el,props] of previous)Object.assign(el.style,props);
    previous.clear();chrome?.remove();chrome=null;hint=null;targets=[];panes=[];cuts=[];full=null;
    if(moveRAF){cancelAnimationFrame(moveRAF);moveRAF=0;}moveEvent=null;
    ghost=null;sizeTag=null;measureTag=null;dropHead=null;barEls=[];rimEls=[];cutEls=[];
    delete body.dataset.workbench;delete body.dataset.wbDrag;H.drawer();
  }
  const panelNodes=(root,cfg)=>Object.entries(cfg.parts).map(([id,[,q]])=>({id,els:q.split(' | ').map(s=>root.querySelector(s))}));
  function area(){
    const root=view.root,t=view.key==='pro'?36:view.key==='edit'?($('#cmHead')?.offsetHeight||44)+6:0;
    return {x:margin,y:margin+t,w:root.clientWidth-margin*2,h:root.clientHeight-margin*2-t};
  }
  function minimum(n,axis){
    if(n.tabs)return axis==='x'?Math.max(...n.tabs.map(k=>view.cfg.parts[k][2])):bar+(n.tabs.some(k=>['screen','canvas','monitor'].includes(k))?170:n.tabs.every(k=>k==='player')?46:113);
    const a=minimum(n.a,axis),b=minimum(n.b,axis);
    return n.dir===axis?a+b+gap:Math.max(a,b);
  }
  function range(n,r){
    const x=n.dir==='x',space=Math.max(1,(x?r.w:r.h)-gap),a=minimum(n.a,n.dir),b=minimum(n.b,n.dir),scale=Math.min(1,space/(a+b));
    // 狭窄窗口也给两侧留出可拖动余量，不把分隔线锁死在等比最小值。
    const factor=scale<1?.78*scale:Math.min(1,space*.86/(a+b));
    const lo=Math.ceil(Math.min(a*factor,space*.83)),hi=Math.max(lo,Math.floor(space-Math.min(b*factor,space*.83)));
    return {space,lo,hi,pos:clamp(Math.round(space*n.r),lo,hi)};
  }
  function layout(n,r){
    if(n.tabs){panes.push({n,r,z:2});return;}
    const {space,lo,hi,pos}=range(n,r),x=n.dir==='x',k=x?'w':'h';
    cuts.push({n,space,lo,hi,pos,box:{...r,[n.dir]:r[n.dir]+pos,[k]:gap}});
    layout(n.a,{...r,[k]:pos});layout(n.b,{...r,[n.dir]:r[n.dir]+pos+gap,[k]:space-pos});
  }
  function constrain(r,n){
    const a=bounds,w=Math.min(a.w,Math.max(r.w,minimum(n,'x'))),h=Math.min(a.h,Math.max(r.h,minimum(n,'y')));
    return {x:clamp(r.x,a.x,a.x+a.w-w),y:clamp(r.y,a.y,a.y+a.h-h),w,h};
  }
  function absolute(f){const a=bounds;return constrain({x:a.x+f.x*a.w,y:a.y+f.y*a.h,w:f.w*a.w,h:f.h*a.h},f);}
  function relative(r){const a=bounds;return {x:(r.x-a.x)/a.w,y:(r.y-a.y)/a.h,w:r.w/a.w,h:r.h/a.h};}
  function place(el,r,z){
    style(el,{position:'absolute',gridArea:'auto',inset:'auto',left:px(r.x),top:px(r.y),width:px(r.w),height:px(Math.max(0,r.h)),minWidth:'0px',minHeight:'0px',maxWidth:'none',maxHeight:'none',margin:'0px',alignSelf:'auto',zIndex:String(z),boxSizing:'border-box'});
  }
  function setPane(k,r,z,floating){
    const els=targets.find(e=>e.id===k).els,offset=bar;
    let box={...r,y:r.y+offset,h:r.h-offset};
    if(k==='screen'&&!groupOf('player')){
      const player=$('#transport'),h=box.w<588?74:44;
      place(els[0],{...box,h:box.h-h},z);place(player,{...box,y:box.y+box.h-h,h},z);
      style(player,{display:'flex',visibility:'visible'});
    }else if(k==='main'){
      place(els[0],{...box,h:box.h-42},z);place(els[1],{...box,y:box.y+box.h-42,h:42},z);
    }else place(els[0],box,z);
    for(const el of els)style(el,{display:previous.get(el).display||'',visibility:'visible',borderRadius:'0px 0px 8px 8px',boxShadow:floating?'var(--shadow-2)':'var(--shadow-1)'});
  }
  const rectCSS=r=>`left:${px(r.x)};top:${px(r.y)};width:${px(Math.max(0,r.w))};height:${px(Math.max(0,r.h))}`;
  function stageLayout(){
    bounds=area();if(bounds.w<50||bounds.h<60)return false;
    panes=[];cuts=[];
    if(full)panes.push({n:full,r:bounds,z:3});
    else{
      layout(tree.dock,bounds);
      tree.floating.forEach((n,i)=>panes.push({n,r:absolute(n),z:12+i*3,floating:true}));
    }
    return true;
  }
  function draw(){
    if(!view||!tree||!chrome?.isConnected)return;
    if(!stageLayout())return;
    const active=new Set(panes.map(p=>p.n.active));
    if(view.key==='pro')place($('#proQuick'),{x:margin,y:0,w:bounds.w,h:36},6);
    for(const p of targets)if(!active.has(p.id))for(const el of p.els)style(el,{display:'none'});
    const movable=!full&&!tree.locked;
    const bars=panes.map(({n,r,z,floating},i)=>{
      setPane(n.active,r,z,floating);
      const tabs=n.tabs.map(k=>`<button type="button" role="tab" aria-selected="${k===n.active}" data-wb-tab="${k}" title="${esc(view.cfg.parts[k][0])}${movable?' · 拖动分栏，双击'+(floating?'归位':'浮动'):''}">${view.cfg.parts[k][0]}</button>`).join('');
      return `<div class="wb-head ${floating?'floating':''}" data-wb-bar="${i}" style="${rectCSS({...r,h:bar})};z-index:${z+1}"><span class="wb-grip" title="${floating?'拖动浮窗':'拖动当前面板'}"></span><div role="tablist">${tabs}</div>
        ${movable&&(floating||tree.dock!==n||n.tabs.length>1)?`<button data-wb-float="${i}" aria-label="${floating?'放回工作区':'浮动当前面板'}" title="${floating?'放回工作区':'浮动当前面板'}">${svg(floating?'pin':'copy')}</button>`:''}
        <button data-wb-full="${i}" aria-label="${full?'还原':'放大'}" title="${full?'还原 · Esc':'临时放大'}">${svg(full?'close':'fullscreen')}</button></div>`+
        (floating?`<div class="wb-frame" data-wb-rim="${i}" style="${rectCSS(r)};z-index:${z+1}">${tree.locked?'':['n','w','s','e','nw','ne','sw','se'].map(edge=>`<i data-wb-edge="${edge}"></i>`).join('')}</div>`:'');
    });
    const handles=movable?cuts.map(({n,box,space,pos,lo,hi},i)=>`<div data-wb-cut="${i}" class="wb-divider ${n.dir}" role="separator" tabindex="0" aria-orientation="${n.dir==='x'?'vertical':'horizontal'}" aria-label="${n.dir==='x'?'左右':'上下'}调整分栏" aria-valuenow="${pos}" aria-valuemin="${lo}" aria-valuemax="${hi}" title="拖动或用方向键调整。双击平分" style="${rectCSS(box)}"></div>`):[];
    const focus=document.activeElement,selector=focus?.dataset?.wbTab?`[data-wb-tab="${focus.dataset.wbTab}"]`:focus?.dataset?.wbCut!=null?`[data-wb-cut="${focus.dataset.wbCut}"]`:'';
    chrome.innerHTML=bars.join('')+handles.join('')+'<div class="wb-hint" hidden></div>';hint=chrome.lastElementChild;
    ghost=null;sizeTag=null;measureTag=null;dropHead=null;
    barEls=panes.map((_,i)=>chrome.querySelector(`[data-wb-bar="${i}"]`));
    rimEls=panes.map((_,i)=>chrome.querySelector(`[data-wb-rim="${i}"]`));
    cutEls=cuts.map((_,i)=>chrome.querySelector(`[data-wb-cut="${i}"]`));
    if(selector&&focus!==body)chrome.querySelector(selector)?.focus({preventScroll:true});
    for(const tab of chrome.querySelectorAll('[aria-selected=true]')){
      const row=tab.parentElement;row.scrollLeft=clamp(tab.offsetLeft-row.offsetLeft-4,0,Math.max(0,row.scrollWidth-row.clientWidth));
    }
  }
  // 拖动分隔线或浮动窗时只更新几何样式，不重建标题、标签和按钮，避免每帧重排整块 DOM。
  function updateGeometry(){
    if(!view||!tree||!chrome?.isConnected)return;
    if(!stageLayout())return;
    for(let i=0;i<panes.length;i++){
      const p=panes[i];
      setPane(p.n.active,p.r,p.z,p.floating);
      const head=barEls[i];
      if(head)style(head,{left:px(p.r.x),top:px(p.r.y),width:px(Math.max(0,p.r.w)),height:px(bar),zIndex:String(p.z+1)});
      const rim=rimEls[i];
      if(rim)style(rim,{left:px(p.r.x),top:px(p.r.y),width:px(Math.max(0,p.r.w)),height:px(Math.max(0,p.r.h))});
    }
    for(let j=0;j<cuts.length;j++){
      const c=cuts[j],el=cutEls[j];if(!el)continue;
      el.setAttribute('aria-valuenow',String(c.pos));
      style(el,{left:px(c.box.x),top:px(c.box.y),width:px(Math.max(0,c.box.w)),height:px(Math.max(0,c.box.h))});
    }
  }
  function changed(){
    if(!view)return;
    if(view.key==='pro'){MW.Stage?.resize();MW.Timeline?.layoutChanged();}
    if(view.key==='edit')MW.Composer?.reflow?.();
  }
  function mount(){
    if(!tree||!view)return;
    const {root,cfg}=view;targets=panelNodes(root,cfg);if(targets.some(p=>p.els.some(el=>!el)))return;
    body.dataset.workbench=view.key;H.drawer();
    if(getComputedStyle(root).position==='static')style(root,{position:'relative'});
    if(view.key==='pro'){
      if(body.dataset.focusInsp==='1')MW.setInspFold(false);
      if($('#scriptDock').classList.contains('collapsed'))MW.setDockCollapsed(false);
    }
    chrome=document.createElement('div');chrome.className='wb-chrome';chrome.style.display='contents';root.appendChild(chrome);draw();changed();
  }
  function refresh(force=false){
    const key=context(),cfg=configs[key],root=cfg&&$(cfg.root),id=cfg?identifier(key):'';
    const same=profile===id&&view?.root===root;
    if(same&&!force&&(!tree||chrome?.isConnected&&targets.every(p=>p.els.every(el=>el.isConnected))))return;
    if(!same){closeMenu();undo=[];redo=[];}
    if(gesture)cancel();unpaint();view=root?{key,cfg,root}:null;profile=id;
    if(!same){const saved=cfg&&H.pref(profile,null);tree=cfg&&valid(saved,cfg)?saved:defaultTree(cfg);}
    button.setAttribute('aria-pressed',String(!!tree));
    if(tree)mount();else MW.Stage?.resize();
  }
  function request(){if(!pending)pending=requestAnimationFrame(()=>{pending=0;refresh();});}
  function save(){if(profile)H.save(profile,tree);}
  function commit(before){
    if(!valid(tree,view.cfg)){tree=before;draw();MW.toast('无法在这里停靠，已还原布局。','warn');return;}
    if(JSON.stringify(tree)!==JSON.stringify(before)){undo.push(before);if(undo.length>24)undo.shift();redo=[];}
    full=null;save();draw();changed();
  }
  function apply(next,record=true){
    if(!view||next&&!valid(next,view.cfg))return;
    if(record){undo.push(copy(tree));redo=[];}
    unpaint();tree=copy(next);save();button.setAttribute('aria-pressed',String(!!tree));
    if(tree)mount();else MW.scheduleLayout();
  }
  function history(back){const src=back?undo:redo;if(!src.length)return;(back?redo:undo).push(copy(tree));apply(src.pop(),false);}
  const groupOf=k=>tree.floating.find(f=>f.tabs.includes(k))||find(tree.dock,k);
  function togglePanel(k){
    if(!tree||tree.locked||!Object.hasOwn(view.cfg.parts,k))return;
    const before=copy(tree),group=groupOf(k);
    if(group){
      if(group===tree.dock&&group.tabs.length===1)return MW.toast('请保留一个停靠面板','warn');
      remove(k);
      if(k!=='player')(tree.hidden??=[]).push(k);
    }else if(k==='player'){
      const dest=G(k),r=constrain({x:bounds.x+bounds.w*.2,y:bounds.y+bounds.h*.65,w:Math.min(740,bounds.w*.75),h:108},dest);
      tree.floating.push({...dest,...relative(r)});
    }else{
      tree.hidden=(tree.hidden||[]).filter(id=>id!==k);
      tree.dock=k==='time'?Y(.68,tree.dock,G(k)):k==='screen'?X(.42,tree.dock,G(k)):X(.27,G(k),tree.dock);
    }
    commit(before);
  }
  function remove(k){
    const f=tree.floating.find(f=>f.tabs.includes(k)),src=f||find(tree.dock,k);if(!src)return;
    const i=src.tabs.indexOf(k);src.tabs.splice(i,1);
    if(src.tabs.length){if(src.active===k)src.active=src.tabs[Math.min(i,src.tabs.length-1)];return;}
    if(f)tree.floating.splice(tree.floating.indexOf(f),1);
    else tree.dock=mutate(tree.dock,src,()=>null);
  }
  function dock(k,target,side){
    if(!target||target.tabs.length===1&&target.tabs.includes(k))return;
    remove(k);
    if(side==='center'){
      target.tabs.push(k);target.active=k;
      if(!tree.dock){tree.dock=G(...target.tabs);tree.dock.active=k;tree.floating.splice(tree.floating.indexOf(target),1);}return;
    }
    tree.dock=mutate(tree.dock,target,n=>{
      const before=['left','top'].includes(side),split=['left','right'].includes(side)?X:Y;
      return before?split(.4,G(k),n):split(.6,n,G(k));
    });
  }
  function detach(p,k,x,y){
    if(p.n===tree.dock&&p.n.tabs.length===1)return MW.toast('请保留一个停靠面板','warn');
    const home=p.n.tabs.find(id=>id!==k),w=clamp(p.r.w,300,bounds.w*.58),h=clamp(p.r.h,230,bounds.h*.7);
    const dest=G(k),r=constrain({w,h,x:x==null?bounds.x+(bounds.w-w)/2:x-w*.36,y:y==null?bounds.y+(bounds.h-h)/2:y-14},dest);
    remove(k);tree.floating.push({...dest,...relative(r),home:home??null});
  }
  function pop(p,k){
    if(!p||tree.locked||full)return;
    const before=copy(tree);
    if(p.floating){const target=find(tree.dock,p.n.home)||first(tree.dock);dock(k,target,'center');}
    else detach(p,k);
    commit(before);
  }
  function point(e){const r=view.root.getBoundingClientRect();return {x:e.clientX-r.left-view.root.clientLeft,y:e.clientY-r.top-view.root.clientTop};}
  const inside=(p,r)=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h;
  function dropSite(e,g){
    const pt=point(e),over=[...panes].reverse().find(p=>inside(pt,p.r)&&p!==g.source);
    if(e.altKey||(!over&&!inside(pt,g.source.r))){
      const w=clamp(g.source.r.w,300,bounds.w*.58),h=clamp(g.source.r.h,230,bounds.h*.7);
      const r=constrain({x:pt.x-w*.36,y:pt.y-14,w,h},G(g.key));
      return {float:true,pt,r,label:'在这里浮动',kind:'float'};
    }
    const target=over||g.source,{n,r}=target,a=(pt.x-r.x)/r.w,b=(pt.y-r.y)/r.h;
    const edges=[['left',a],['right',1-a],['top',b],['bottom',1-b]].sort((s,t)=>s[1]-t[1]);
    const side=target.floating||edges[0][1]>.25||b*r.h<bar?'center':edges[0][0];
    const tabEl=e.target.closest?.('[data-wb-tab]'),overTab=tabEl?.dataset.wbTab;
    if(target===g.source){
      if(!overTab||overTab===g.key||!n.tabs.includes(overTab))return null;
      const rr=view.root.getBoundingClientRect(),tr=tabEl.getBoundingClientRect();
      const list=n.tabs.filter(k=>k!==g.key),oi=list.indexOf(overTab),before=e.clientX<tr.left+tr.width/2;
      const cx=before?tr.left-rr.left-view.root.clientLeft-2:tr.right-rr.left-view.root.clientLeft+1;
      return {reorder:before?oi:oi+1,r:{x:cx,y:r.y+4,w:3,h:bar-8},label:'调整标签顺序',kind:'reorder'};
    }
    const snap={...r},labels={center:'合并为标签页',left:'在左边分栏',right:'在右边分栏',top:'在上方分栏',bottom:'在下方分栏'};
    if(side!=='center'){
      const horizontal=side==='left'||side==='right',s=horizontal?'w':'h';
      if(side==='right'||side==='bottom')snap[horizontal?'x':'y']+=r[s]*.6;
      snap[s]*=.4;
    }
    return {target:n,r:snap,side,label:labels[side],kind:side};
  }
  function onDown(e){
    if(menu&&!menu.contains(e.target)&&!button.contains(e.target))closeMenu();
    if(!tree||!view||e.button!==0||gesture||full)return;
    const d=e.target.closest('[data-wb-cut],[data-wb-edge],[data-wb-bar]');
    if(!d||!chrome?.contains(d)||e.target.closest('[data-wb-float],[data-wb-full]')||tree.locked)return;
    const cut=cuts[d.dataset.wbCut],edge=d.dataset.wbEdge,source=panes[d.dataset.wbBar??d.parentElement.dataset.wbRim];
    const tab=e.target.closest('[data-wb-tab]')?.dataset.wbTab;
    const kind=cut?'cut':edge?'resize':source.floating&&!tab?'move':'tab';
    gesture={id:e.pointerId,kind,cut,source,edge,key:tab||source?.n.active,x:e.clientX,y:e.clientY,started:false,before:copy(tree)};
    e.stopPropagation();if(kind!=='tab')e.preventDefault();
  }
  function resizeCursor(edge){
    const v=String(edge||'');
    if(v==='nw'||v==='se')return 'nwse';
    if(v==='ne'||v==='sw')return 'nesw';
    return v.includes('e')||v.includes('w')?'ew':'ns';
  }
  function updateSizeTag(e){
    if(!sizeTag||!gesture?.source)return;
    const p=panes.find(x=>x.n===gesture.source.n)||gesture.source,pt=point(e);
    sizeTag.textContent=`${Math.round(p.r.w)} × ${Math.round(p.r.h)}`;
    pillPlace(sizeTag,pt.x+14,pt.y+18);
  }
  function updateMeasure(e,c){
    if(!measureTag)return;
    const pt=point(e),pct=Math.round(c.pos/Math.max(1,c.space)*100);
    measureTag.textContent=(c.n.dir==='x'?'左 ':'上 ')+pct+'% · '+c.pos+'px';
    pillPlace(measureTag,pt.x+14,pt.y+18);
  }
  function updateGhost(e,g,dest){
    if(!ghost)return;
    const pt=point(e),gw=ghost.offsetWidth||150,gh=ghost.offsetHeight||28;
    const gx=clamp(pt.x+14,bounds.x,Math.max(bounds.x,bounds.x+bounds.w-gw)),gy=clamp(pt.y+18,bounds.y,Math.max(bounds.y,bounds.y+bounds.h-gh));
    ghost.style.transform=`translate3d(${Math.round(gx)}px,${Math.round(gy)}px,0)`;
    // 同组重排时插入光标和标签已经指明落点，浮签让位，避免遮住标签与光标。
    ghost.style.display=dest&&dest.kind==='reorder'?'none':'';
    const sig=dest?dest.kind+'|'+dest.label:'';
    if(g.actSig===sig)return;
    g.actSig=sig;
    const act=ghost.querySelector('.wb-ghost-act');if(!act)return;
    if(dest){act.innerHTML=ACT_ICON[dest.kind]||'';ghost.classList.add('has-dest');}
    else{act.textContent='';ghost.classList.remove('has-dest');}
  }
  function setHint(dest,e,g){
    const prev=dropHead;let nextHead=null;
    if(dest&&dest.target){const i=panes.findIndex(p=>p.n===dest.target);if(i>=0)nextHead=barEls[i]||null;}
    if(prev&&prev!==nextHead)prev.classList.remove('is-drop');
    if(nextHead&&nextHead!==prev)nextHead.classList.add('is-drop');
    dropHead=nextHead;
    updateGhost(e,g,dest);
    if(!hint)return;
    if(!dest){hint.hidden=true;return;}
    const flip=dest.kind==='reorder'&&dest.r.x>bounds.x+bounds.w-170;
    hint.className='wb-hint'+(dest.kind==='reorder'?' reorder':'')+(dest.float?' float':'')+(flip?' flip':'');
    if(hint.dataset.sig!==dest.label){
      hint.dataset.sig=dest.label;
      hint.innerHTML=`<span class="wb-hint-tag">${ACT_ICON[dest.kind]||''}<span>${esc(dest.label)}</span></span>`;
    }
    hint.style.width=px(Math.max(0,dest.r.w));
    hint.style.height=px(Math.max(0,dest.r.h));
    hint.style.transform=`translate3d(${Math.round(dest.r.x)}px,${Math.round(dest.r.y)}px,0)`;
    hint.hidden=false;
  }
  function startDragVisual(g,e){
    if(g.kind==='tab'){
      body.dataset.wbDrag='tab';
      const head=barEls[panes.indexOf(g.source)];
      if(head){head.classList.add('is-dragging');head.querySelector(`[data-wb-tab="${g.key}"]`)?.classList.add('is-dragged');}
      ghost=document.createElement('div');ghost.className='wb-ghost';
      const name=view.cfg.parts[g.key]?.[0]||'面板';
      ghost.innerHTML=`<span class="wb-ghost-main"><span class="wb-grip"></span><b>${esc(name)}</b></span><span class="wb-ghost-act"></span>`;
      chrome.appendChild(ghost);g.actSig='__';updateGhost(e,g,null);
      return;
    }
    if(g.kind==='cut'){
      body.dataset.wbDrag=g.cut.n.dir==='x'?'cut-x':'cut-y';
      cutEls[cuts.indexOf(g.cut)]?.classList.add('is-active');
      measureTag=document.createElement('div');measureTag.className='wb-measure';chrome.appendChild(measureTag);
      updateMeasure(e,{n:g.cut.n,pos:g.cut.pos,space:g.cut.space});
      return;
    }
    body.dataset.wbDrag=g.kind==='move'?'move':resizeCursor(g.edge);
    rimEls[panes.indexOf(g.source)]?.classList.add('is-active');
    sizeTag=document.createElement('div');sizeTag.className='wb-size';chrome.appendChild(sizeTag);
    updateSizeTag(e);
  }
  function applyMove(e){
    const g=gesture;if(!g)return;
    const dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(g.kind==='cut'){
      const c=g.cut,next=clamp(c.pos+(c.n.dir==='x'?dx:dy),c.lo,c.hi);
      c.n.r=next/c.space;
      updateGeometry();MW.scheduleLayout();updateMeasure(e,{n:c.n,pos:next,space:c.space});return;
    }
    const {n,r}=g.source;
    if(g.kind==='tab'){
      const dest=dropSite(e,g);setHint(dest,e,g);return;
    }
    const next={...r},edge=g.edge||'';
    if(g.kind==='move'){next.x+=dx;next.y+=dy;}
    else {
      const right=r.x+r.w,bottom=r.y+r.h;
      if(edge.includes('e'))next.w=Math.min(bounds.x+bounds.w-r.x,r.w+dx);
      if(edge.includes('s'))next.h=Math.min(bounds.y+bounds.h-r.y,r.h+dy);
      if(edge.includes('w')){next.x=clamp(r.x+dx,bounds.x,right-minimum(n,'x'));next.w=right-next.x;}
      if(edge.includes('n')){next.y=clamp(r.y+dy,bounds.y,bottom-minimum(n,'y'));next.h=bottom-next.y;}
    }
    Object.assign(n,relative(constrain(next,n)));updateGeometry();MW.scheduleLayout();updateSizeTag(e);
  }
  function onMove(e){
    const g=gesture;if(!g||e.pointerId!==g.id)return;
    const dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(!g.started){if(Math.abs(dx)+Math.abs(dy)<4)return;g.started=true;startDragVisual(g,e);}
    e.preventDefault();e.stopPropagation();
    moveEvent=e;
    if(!moveRAF)moveRAF=requestAnimationFrame(()=>{moveRAF=0;const ev=moveEvent;moveEvent=null;if(gesture&&ev)applyMove(ev);});
  }
  function flushMove(){
    if(moveRAF){cancelAnimationFrame(moveRAF);moveRAF=0;}
    if(moveEvent){const ev=moveEvent;moveEvent=null;if(gesture)applyMove(ev);}
  }
  function endDragVisual(){
    delete body.dataset.wbDrag;
    if(dropHead){dropHead.classList.remove('is-drop');dropHead=null;}
    if(ghost){ghost.remove();ghost=null;}
    if(sizeTag){sizeTag.remove();sizeTag=null;}
    if(measureTag){measureTag.remove();measureTag=null;}
    chrome?.querySelectorAll('.is-dragging,.is-dragged,.is-active').forEach(el=>el.classList.remove('is-dragging','is-dragged','is-active'));
    if(hint){hint.hidden=true;hint.className='wb-hint';hint.removeAttribute('data-sig');hint.style.width='';hint.style.height='';hint.style.transform='';}
  }
  function cancel(){
    if(!gesture)return;
    if(moveRAF){cancelAnimationFrame(moveRAF);moveRAF=0;}moveEvent=null;
    tree=gesture.before;gesture=null;endDragVisual();draw();changed();
  }
  let suppressClick=0;
  function onUp(e){
    const g=gesture;if(!g||e.pointerId!==g.id)return;
    if(g.started)flushMove();
    gesture=null;endDragVisual();
    if(!g.started)return;
    e.preventDefault();e.stopPropagation();suppressClick=performance.now()+130;
    if(g.kind==='tab'){
      const dest=dropSite(e,g);
      if(dest?.reorder!=null){
        const n=g.source.n;
        n.tabs.splice(n.tabs.indexOf(g.key),1);n.tabs.splice(dest.reorder,0,g.key);n.active=g.key;
      }else if(dest?.float)detach(g.source,g.key,dest.pt.x,dest.pt.y);
      else if(dest)dock(g.key,dest.target,dest.side);
    }
    commit(g.before);
  }
  function showTab(p,k){
    if(!p||!p.n.tabs.includes(k))return;
    const f=tree.floating,i=f.indexOf(p.n),raise=i>=0&&i!==f.length-1;
    if(p.n.active===k&&!raise)return;
    if(raise)f.push(...f.splice(i,1));p.n.active=k;save();draw();changed();
  }
  function reveal(k){
    if(view?.key!=='pro'||!tree)return;
    if(full){full=null;draw();changed();}
    const panel=panes.find(p=>p.n.tabs.includes(k));
    if(panel)showTab(panel,k);
    else if(tree.locked)MW.toast('请先解锁布局，再打开隐藏的面板。','warn');
    else togglePanel(k);
  }
  function maximize(p){if(!p)return;full=full?null:p.n;draw();changed();}
  document.addEventListener('click',e=>{
    if(!tree||!chrome?.contains(e.target))return;
    e.stopPropagation();if(performance.now()<suppressClick)return;
    const bar=e.target.closest('[data-wb-bar]');if(!bar)return;const p=panes[+bar.dataset.wbBar];
    if(e.target.closest('[data-wb-full]'))return maximize(p);
    if(e.target.closest('[data-wb-float]'))return pop(p,p.n.active);
    const k=e.target.closest('[data-wb-tab]')?.dataset.wbTab;showTab(p,k||p.n.active);
  },true);
  document.addEventListener('dblclick',e=>{
    if(!tree||!chrome?.contains(e.target)||tree.locked||full)return;
    e.stopPropagation();const el=e.target.closest('[data-wb-bar],[data-wb-cut]');if(!el)return;
    const c=cuts[el.dataset.wbCut];if(c){const before=copy(tree);c.n.r=.5;commit(before);return;}
    const p=panes[+el.dataset.wbBar];if(p&&!e.target.closest('[data-wb-full],[data-wb-float]'))pop(p,p.n.active);
  },true);
  document.addEventListener('keydown',e=>{
    if($('#modalRoot.open')||e.isComposing)return;
    if(e.key==='Escape'&&(menu||gesture||full)){
      e.preventDefault();e.stopImmediatePropagation();if(menu)closeMenu(true);else if(gesture)cancel();else{full=null;draw();changed();}return;
    }
    if(menu?.contains(e.target))return;
    if(!tree||!chrome?.contains(e.target))return;
    if(e.key==='Tab')return;
    e.stopPropagation();const c=cuts[e.target.dataset.wbCut];
    if(c&&/^Arrow/.test(e.key)){
      e.preventDefault();const before=copy(tree),step=e.shiftKey?36:10;
      c.n.r=clamp(c.pos+(/Right|Down/.test(e.key)?step:-step),c.lo,c.hi)/c.space;commit(before);
    }else if(e.target.dataset.wbTab&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();const p=panes[+e.target.closest('[data-wb-bar]').dataset.wbBar],list=p.n.tabs,k=list[(list.indexOf(p.n.active)+(e.key==='ArrowLeft'?-1:1)+list.length)%list.length];
      showTab(p,k);chrome.querySelector(`[data-wb-tab="${k}"]`)?.focus({preventScroll:true});
    }
  },true);
  window.addEventListener('pointerdown',onDown,true);window.addEventListener('pointermove',onMove,true);window.addEventListener('pointerup',onUp,true);
  window.addEventListener('pointercancel',cancel,true);window.addEventListener('blur',cancel);

  function preview(n){
    if(n.tabs)return '<i></i>';
    const dir=n.dir==='x'?'columns':'rows';return `<span style="grid-template-${dir}:${n.r}fr ${1-n.r}fr">${preview(n.a)}${preview(n.b)}</span>`;
  }
  function closeMenu(focus=false){menu?.remove();menu=null;button.setAttribute('aria-expanded','false');if(focus)button.focus({preventScroll:true});}
  function openMenu(){
    refresh();if(!view){MW.toast('请先退出专注预览或单句编辑，再调整面板。');return;}
    const {cfg,key}=view,bankKey='layouts.v2.'+key,old=H.pref(bankKey,[]);
    const bank=Array.isArray(old)?old.filter(i=>typeof i?.name==='string'&&valid(i.value,cfg)).slice(0,12):[];
    closeMenu();menu=document.createElement('section');menu.id='wbMenu';menu.role='dialog';menu.setAttribute('aria-label','工作区布局');document.body.append(menu);menu.addEventListener('keydown',e=>e.stopPropagation());
    button.setAttribute('aria-expanded','true');const r=button.getBoundingClientRect();
    menu.style.top=px(r.bottom+9);menu.style.right=px(Math.max(8,innerWidth-r.right-35));
    function paint(){
      menu.innerHTML=`<header><b>${key==='pro'&&editingTime()?'时间轴模式':cfg.name} · 布局</b><button data-wb-do="undo" title="撤回布局更改" aria-label="撤回布局更改" ${undo.length?'':'disabled'}>${svg('undo')}</button><button data-wb-do="redo" title="重做布局更改" aria-label="重做布局更改" ${redo.length?'':'disabled'}>${svg('redo')}</button><button data-wb-do="close" aria-label="关闭">${svg('close')}</button></header>
        <div class="wb-options">${cfg.presets.map(([name,build],i)=>`<button data-wb-preset="${i}"><span class="wb-schematic">${preview(build())}</span>${name}</button>`).join('')}</div>
        ${key==='pro'?`<div class="wb-parts">${Object.entries(cfg.parts).map(([k,[label]])=>`<label><input type="checkbox" data-wb-part="${k}" ${groupOf(k)?'checked':''} ${tree.locked?'disabled':''}>${k==='player'?'独立播放栏':label}</label>`).join('')}</div>`:'<p>拖标题到边缘分栏，拖到中间合并。双击标签浮动，按住 Alt 拖到空处。分隔线可以拉宽或拉高。</p>'}
        <div class="wb-controls"><button class="btn ${tree?'':'primary'}" data-wb-do="enable" id="wbEnable">${tree?svg(tree.locked?'unlock':'lock')+(tree.locked?'解锁布局':'锁定布局'):'启用自由布局'}</button>
        <button class="btn ghost" data-wb-do="reset" ${tree?'':'disabled'}>${key==='normal'||key==='text'?'恢复回声布局':'恢复默认布局'}</button></div>
        ${tree?`<form><input class="input" maxlength="24" aria-label="个人布局名称" placeholder="布局名称，例如：晚上剪片" required><button type="submit" class="btn primary">另存</button></form>`:''}
        <div class="wb-list">${bank.map(({name},i)=>`<div><button data-wb-pick="${i}">${svg('panels-top-left')}${esc(name)}</button><button data-wb-remove="${i}" title="删除个人布局" aria-label="删除布局 ${esc(name)}">${svg('trash')}</button></div>`).join('')}</div>
        <small role="status">${tree?'调整会自动记在这台电脑上。':'启用前不会改变原有面板的位置。'}${key==='normal'||key==='text'?'普通模式的素材页和剧本页分开记。':''}</small>`;
      const form=menu.querySelector('form');if(form)form.onsubmit=e=>{
        e.preventDefault();const name=form.querySelector('input').value.trim(),status=menu.querySelector('small');
        if(!name||bank.some(x=>x.name===name)){status.textContent='请换一个不重复的名字。';return;}
        if(bank.length>=12){status.textContent='此页已保存 12 套布局，请先移除一套。';return;}
        bank.unshift({name,value:copy(tree)});H.save(bankKey,bank);paint();menu.querySelector('small').textContent='已保存「'+name+'」。';
      };
    }
    menu.onchange=e=>{if(e.target.dataset.wbPart){togglePanel(e.target.dataset.wbPart);paint();}};
    menu.onclick=e=>{
      const b=e.target.closest('button');if(!b||b.disabled)return;const d=b.dataset;
      if(d.wbPreset!=null){apply(preset(cfg,+d.wbPreset));return closeMenu();}
      if(d.wbPick!=null){apply(bank[+d.wbPick].value);return closeMenu();}
      if(d.wbRemove!=null){if(!b.dataset.sure){b.textContent='确认删除';b.dataset.sure='1';return;}bank.splice(+d.wbRemove,1);H.save(bankKey,bank);return paint();}
      switch(d.wbDo){
        case 'enable':if(!tree)apply(preset(cfg));else{const next=copy(tree);next.locked=!tree.locked;apply(next);}return closeMenu();
        case 'reset':apply(defaultTree(cfg));return closeMenu();
        case 'undo':case 'redo':history(d.wbDo==='undo');paint();break;
        case 'close':closeMenu(true);break;
      }
    };
    paint();menu.querySelector('[data-wb-preset]')?.focus({preventScroll:true});
  }
  button.onclick=()=>menu?closeMenu():openMenu();
  const watch=new MutationObserver(request);watch.observe(body,{attributes:true,attributeFilter:['data-composer','data-mode','data-cm-page','data-avg-view','data-focus']});
  const size=new ResizeObserver(()=>{if(view&&tree&&!gesture){draw();changed();}});
  for(const sel of ['#echoNormal','#workspace','#avgStudio','#composer']){const root=$(sel);watch.observe(root,{childList:true});size.observe(root);}
  // 选择容器会重新生成属性区，不能保留已经不在文档里的节点引用。
  const rackWatch=new MutationObserver(()=>{if(view?.key==='rack'&&tree)request();});
  new MutationObserver(()=>{const rack=$('#cmRack');if(rack){rackWatch.disconnect();rackWatch.observe(rack,{childList:true});}}).observe($('#composer'),{childList:true});
  window.addEventListener('resize',()=>{closeMenu();cancel();request();});
  MW.on('mode',request);MW.on('compiled',request);request();
  MW.Workbench={open:openMenu,refresh:request,sync:()=>refresh(),reveal,get enabled(){return !!tree;},get key(){return view?.key;},get snapshot(){return copy(tree);}};
})(window.MW);
