/* 晴窗 · 拼桌。只调整现有面板盒子，不搬走编辑器、画布、媒体和监听器。
 * 保存格式：二叉分栏树 + 可重叠的浮动页组。只记面板标识和比例，不含工程内容。 */
(function (MW) {
  'use strict';
  const {S,Atelier:H,clamp,esc}=MW, $=s=>document.querySelector(s), body=document.body;
  const button=$('#swWork'), svg=H.svg, copy=x=>structuredClone(x), px=x=>Math.round(x)+'px';
  const G=(...tabs)=>({tabs,active:tabs[0]}), X=(r,a,b)=>({dir:'x',r,a,b}), Y=(r,a,b)=>({dir:'y',r,a,b});
  const gap=8, bar=30, margin=6;
  // 两个零件只有组合起来才有完整意义的面板（如监看和播放键）作为一组移动。
  const configs={
    pro:{name:'专业模式',root:'#workspace',parts:{media:['素材库','#library',211],screen:['监看','#proQuick | #stageArea | #transport',344],settings:['属性','#inspector',236],lines:['剧本','#scriptDock',210],time:['时间轴','#timelineWrap',340]},
      presets:[['均衡',()=>Y(.65,X(.22,G('media'),X(.72,G('screen'),G('settings'))),X(.25,G('lines'),G('time')))],['大画面',()=>Y(.71,X(.76,G('screen'),G('settings','media','lines')),G('time'))],['精剪',()=>X(.23,G('media','settings','lines'),Y(.52,G('screen'),G('time')))]]},
    avg:{name:'AVG 剧本',root:'#avgStudio',parts:{tree:['章节','#avgTree',145],cards:['卡片','#avgBlocks',300],monitor:['画面','#avgPreview',242],inspect:['检查器','#avgInspector',236],lanes:['时间轴','#avgTimeline',284]},
      presets:[['均衡',()=>X(.16,G('tree'),X(.56,Y(.69,G('cards'),G('lanes')),Y(.53,G('monitor'),G('inspect'))))],['写对白',()=>X(.21,G('tree','inspect'),X(.6,G('cards'),G('monitor','lanes')))],['对画面',()=>Y(.69,X(.31,G('cards','tree'),G('monitor')),X(.68,G('lanes'),G('inspect')))]]},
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
    if(S.mode==='pro')return body.dataset.focus?'':'pro';
    if(S.mode==='avg')return body.dataset.avgView==='script'?'avg':'';
    if(S.mode==='normal')return $('#echoNormal .en-center.full')?'text':'normal';
    return '';
  }
  const identifier=k=>'layout.v2.'+k+'.'+screen.availWidth+'x'+screen.availHeight;
  const preset=(cfg,i=0)=>({dock:cfg.presets[i][1](),floating:[],locked:false});
  function valid(value,cfg){
    const remaining=new Set(Object.keys(cfg.parts));
    function good(n,depth=0){
      if(!n||depth>8)return false;
      if(Array.isArray(n.tabs))return n.tabs.includes(n.active)&&n.tabs.every(k=>remaining.delete(k));
      return (n.dir==='x'||n.dir==='y')&&Number.isFinite(n.r)&&n.r>0&&n.r<1&&good(n.a,depth+1)&&good(n.b,depth+1);
    }
    return good(value?.dock)&&Array.isArray(value.floating)&&value.floating.every(f=>Array.isArray(f?.tabs)&&good(f)&&['x','y','w','h'].every(k=>Number.isFinite(f[k])))&&!remaining.size;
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
  function style(el,props){
    if(!el)return;if(!previous.has(el))previous.set(el,{});
    const original=previous.get(el);
    for(const [k,v] of Object.entries(props)){if(!(k in original))original[k]=el.style[k];if(el.style[k]!==String(v))el.style[k]=v;}
  }
  function unpaint(){
    for(const [el,props] of previous)Object.assign(el.style,props);
    previous.clear();chrome?.remove();chrome=null;hint=null;targets=[];panes=[];cuts=[];full=null;
    delete body.dataset.workbench;H.drawer();
  }
  const panelNodes=(root,cfg)=>Object.entries(cfg.parts).map(([id,[,q]])=>({id,els:q.split(' | ').map(s=>root.querySelector(s))}));
  function area(){
    const root=view.root,t=view.key==='edit'?($('#cmHead')?.offsetHeight||44)+6:0;
    return {x:margin,y:margin+t,w:root.clientWidth-margin*2,h:root.clientHeight-margin*2-t};
  }
  function minimum(n,axis){
    if(n.tabs)return axis==='x'?Math.max(...n.tabs.map(k=>view.cfg.parts[k][2])):bar+(n.tabs.some(k=>['screen','canvas','monitor'].includes(k))?162:113);
    const a=minimum(n.a,axis),b=minimum(n.b,axis);
    return n.dir===axis?a+b+gap:Math.max(a,b);
  }
  function range(n,r){
    const x=n.dir==='x',space=Math.max(1,(x?r.w:r.h)-gap),a=minimum(n.a,n.dir),b=minimum(n.b,n.dir),scale=Math.min(1,space/(a+b));
    const lo=Math.ceil(Math.min(a*scale,space*.83)),hi=Math.max(lo,Math.floor(space-Math.min(b*scale,space*.83)));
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
    if(k==='screen'){
      place(els[0],{...box,h:36},z);place(els[1],{...box,y:box.y+36,h:box.h-78},z);place(els[2],{...box,y:box.y+box.h-42,h:42},z);
    }else if(k==='main'){
      place(els[0],{...box,h:box.h-42},z);place(els[1],{...box,y:box.y+box.h-42,h:42},z);
    }else place(els[0],box,z);
    for(const el of els)style(el,{display:previous.get(el).display||'',visibility:'visible',borderRadius:'0px 0px 8px 8px',boxShadow:floating?'var(--shadow-2)':'var(--shadow-1)'});
  }
  const rectCSS=r=>`left:${px(r.x)};top:${px(r.y)};width:${px(Math.max(0,r.w))};height:${px(Math.max(0,r.h))}`;
  function draw(){
    if(!view||!tree||!chrome?.isConnected)return;
    bounds=area();if(bounds.w<50||bounds.h<60)return;
    panes=[];cuts=[];
    if(full)panes.push({n:full,r:bounds,z:3});
    else{
      layout(tree.dock,bounds);
      tree.floating.forEach((n,i)=>panes.push({n,r:absolute(n),z:12+i*3,floating:true}));
    }
    const active=new Set(panes.map(p=>p.n.active));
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
    if(selector&&focus!==body)chrome.querySelector(selector)?.focus({preventScroll:true});
    for(const tab of chrome.querySelectorAll('[aria-selected=true]')){
      const row=tab.parentElement;row.scrollLeft=clamp(tab.offsetLeft-row.offsetLeft-4,0,Math.max(0,row.scrollWidth-row.clientWidth));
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
    if(!same){const saved=cfg&&H.pref(profile,null);tree=cfg&&valid(saved,cfg)?saved:null;}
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
    remove(k);tree.floating.push({...dest,...relative(r),home});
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
      const r=constrain({x:pt.x-120,y:pt.y-15,w:Math.min(g.source.r.w,440),h:Math.min(g.source.r.h,380)},G(g.key));
      return {float:true,pt,r,label:'在这里浮动'};
    }
    const target=over||g.source,{n,r}=target,a=(pt.x-r.x)/r.w,b=(pt.y-r.y)/r.h;
    const edges=[['left',a],['right',1-a],['top',b],['bottom',1-b]].sort((s,t)=>s[1]-t[1]);
    const side=target.floating||edges[0][1]>.25||b*r.h<bar?'center':edges[0][0];
    if(target===g.source&&(n.tabs.length===1||side==='center'))return null;
    const snap={...r},labels={center:'合并为标签页',left:'在左边分栏',right:'在右边分栏',top:'在上方分栏',bottom:'在下方分栏'};
    if(side!=='center'){
      const horizontal=side==='left'||side==='right',s=horizontal?'w':'h';
      if(side==='right'||side==='bottom')snap[horizontal?'x':'y']+=r[s]*.6;
      snap[s]*=.4;
    }
    return {target:n,r:snap,side,label:labels[side]};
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
  function onMove(e){
    const g=gesture;if(!g||e.pointerId!==g.id)return;
    const dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(!g.started){if(Math.abs(dx)+Math.abs(dy)<4)return;g.started=true;body.dataset.wbDrag=g.kind;}
    e.preventDefault();e.stopPropagation();
    if(g.kind==='cut'){
      const c=g.cut;c.n.r=clamp(c.pos+(c.n.dir==='x'?dx:dy),c.lo,c.hi)/c.space;draw();return;
    }
    const {n,r}=g.source;
    if(g.kind==='tab'){
      const dest=dropSite(e,g);hint.hidden=!dest;
      if(dest){hint.style.cssText=rectCSS(dest.r);hint.textContent=dest.label;}
      return;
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
    Object.assign(n,relative(constrain(next,n)));draw();
  }
  function cancel(){
    if(!gesture)return;tree=gesture.before;gesture=null;delete body.dataset.wbDrag;if(hint)hint.hidden=true;draw();changed();
  }
  let suppressClick=0;
  function onUp(e){
    const g=gesture;if(!g||e.pointerId!==g.id)return;gesture=null;delete body.dataset.wbDrag;
    if(!g.started)return;
    e.preventDefault();e.stopPropagation();suppressClick=performance.now()+130;
    if(g.kind==='tab'){
      const dest=dropSite(e,g);
      if(dest?.float)detach(g.source,g.key,dest.pt.x,dest.pt.y);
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
      menu.innerHTML=`<header><b>${cfg.name} · 布局</b><button data-wb-do="undo" title="撤回布局更改" aria-label="撤回布局更改" ${undo.length?'':'disabled'}>${svg('undo')}</button><button data-wb-do="redo" title="重做布局更改" aria-label="重做布局更改" ${redo.length?'':'disabled'}>${svg('redo')}</button><button data-wb-do="close" aria-label="关闭">${svg('close')}</button></header>
        <div class="wb-options">${cfg.presets.map(([name,build],i)=>`<button data-wb-preset="${i}"><span class="wb-schematic">${preview(build())}</span>${name}</button>`).join('')}</div>
        <p>拖标题到边缘分栏，拖到中间合并。双击标签浮动，按住 Alt 拖到空处。分隔线可以拉宽或拉高。</p>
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
    menu.onclick=e=>{
      const b=e.target.closest('button');if(!b||b.disabled)return;const d=b.dataset;
      if(d.wbPreset!=null){apply(preset(cfg,+d.wbPreset));return closeMenu();}
      if(d.wbPick!=null){apply(bank[+d.wbPick].value);return closeMenu();}
      if(d.wbRemove!=null){if(!b.dataset.sure){b.textContent='确认删除';b.dataset.sure='1';return;}bank.splice(+d.wbRemove,1);H.save(bankKey,bank);return paint();}
      switch(d.wbDo){
        case 'enable':if(!tree)apply(preset(cfg));else{const next=copy(tree);next.locked=!tree.locked;apply(next);}return closeMenu();
        case 'reset':apply(null);return closeMenu();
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
  MW.Workbench={open:openMenu,refresh:request,get enabled(){return !!tree;},get key(){return view?.key;},get snapshot(){return copy(tree);}};
})(window.MW);
