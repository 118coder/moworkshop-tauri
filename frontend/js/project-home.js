/* 首页只记录入口；清除历史不会删除项目、源工程或媒体。
 * 最近项目按「工程」归并：同一个 .rgpj 不管开过哪些集都只占一行（记住上次打开的集用于续开），
 * 它在本地的存档副本（标题·集名·哈希）并入该项目；纯本地工程的各集存档也归并成一行。 */
(function(MW){
  'use strict';
  const {S,$,esc}=MW, key='mw.recentProjects.v1';
  const home=$('#projectHome');
  const syncHomeVersion=()=>{const v=$('#homeVersion');if(v&&MW.PRODUCT_VERSION)v.textContent='v'+MW.PRODUCT_VERSION;};
  syncHomeVersion();
  let recent=null;
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(saved))recent=saved.filter(r=>r && (r.name||r.path));
  }catch{}
  const normPath=p=>String(p||'').replace(/\\/g,'/').toLowerCase();
  const baseName=p=>String(p||'').replace(/\\/g,'/').split('/').pop()||String(p||'');
  // 与 core.js localSlot 同一算法：标题·集名·哈希（FNV-1a，对「规范化路径 + 换行 + 集名」）。
  function slotName(title,path,episode){
    if(!episode)return title;
    const id=normPath(path)+'\n'+episode;
    let tag=2166136261;
    for(let i=0;i<id.length;i++)tag=Math.imul(tag^id.charCodeAt(i),16777619);
    const base=Array.from(String(title||'').trim()).slice(0,29).join('')||'回声工程';
    return base+'·'+Array.from(episode).slice(0,24).join('')+'·'+(tag>>>0).toString(36);
  }
  // 「标题·集名·哈希」形式的本地存档名拆开；普通本地工程名返回 null。
  function slotParts(name){
    const parts=String(name||'').split('·');
    if(parts.length<3)return null;
    const tag=parts[parts.length-1], episode=parts[parts.length-2];
    if(!/^[0-9a-z]{3,8}$/.test(tag)||!episode)return null;
    return {base:parts.slice(0,-2).join('·'),episode};
  }
  // 把原始记录归并成「一个工程一行」，按最近使用顺序。旧数据里有重复的路径/剧集/本地副本也能收拢。
  function rows(){
    const raw=recent||[], projects=[], byPath=new Map(), locals=[], byLocal=new Map();
    raw.forEach((r,i)=>{
      if(!r.path)return;
      const k=normPath(r.path);
      if(byPath.has(k))return;
      const g={kind:'rgpj',key:'rgpj:'+k,title:r.title||baseName(r.path),path:r.path,episode:r.episode||'',at:r.at||0,order:i};
      byPath.set(k,g); projects.push(g);
    });
    raw.forEach((r,i)=>{
      if(r.path)return;
      const name=r.name||r.title||'';
      const slot=slotParts(name);
      if(slot){
        // 本地副本：对得上某个 .rgpj 工程就并进去；对不上就按「标题」归并同一个工程的各集存档。
        const owner=projects.find(g=>slotName(g.title,g.path,slot.episode)===name);
        if(owner){owner.order=Math.min(owner.order,i);if((r.at||0)>(owner.at||0)){owner.at=r.at||0;owner.episode=slot.episode;}return;}
        if(byLocal.has('base:'+slot.base)){const g=byLocal.get('base:'+slot.base);g.order=Math.min(g.order,i);if((r.at||0)>(g.at||0)){g.at=r.at||0;g.name=name;}return;}
        const g={kind:'local',key:'localbase:'+slot.base,title:slot.base,name,at:r.at||0,order:i};
        byLocal.set('base:'+slot.base,g); locals.push(g); return;
      }
      if(byLocal.has('name:'+name))return;
      const g={kind:'local',key:'local:'+name,title:r.title||name,name,at:r.at||0,order:i};
      byLocal.set('name:'+name,g); locals.push(g);
    });
    return [...projects,...locals].sort((a,b)=>a.order-b.order);
  }
  function store(list){
    recent=list.slice(0,15);
    try{localStorage.setItem(key,JSON.stringify(recent));}catch{MW.toast('最近项目仅在本次启动有效','warn');}
  }
  function remember(item){
    if(!item||!(item.name||item.path))return;
    const list=recent||[], it={...item,at:Date.now()};
    if(it.path){
      // .rgpj 工程：同一路径只留一条，剧集记作「上次打开的集」。
      const k=normPath(it.path);
      store([it,...list.filter(r=>!r.path||normPath(r.path)!==k)]);
      return;
    }
    const slot=slotParts(it.name);
    if(slot){
      // 本地副本：已有来源工程条目就更新它的「上次剧集」并提到最前，不另起一行。
      const owner=list.find(r=>r.path && slotName(r.title||baseName(r.path),r.path,slot.episode)===it.name);
      if(owner){store([{...owner,episode:slot.episode,at:it.at},...list.filter(r=>r!==owner)]);return;}
      const sameBase=r=>!r.path && slotParts(r.name)?.base===slot.base;
      store([{...it,title:slot.base},...list.filter(r=>!sameBase(r)&&r.name!==it.name)]);
      return;
    }
    store([it,...list.filter(r=>r.path||r.name!==it.name)]);
  }
  function draw(){
    const list=rows();
    $('#clearRecent').disabled=!list.length;
    $('#recentList').innerHTML=list.map((r,i)=>`<button data-recent="${i}"><strong>${esc(r.title)}</strong><span>${esc(r.kind==='rgpj'?r.path:'本地项目')}</span></button>`).join('') || '<p>暂无最近项目。打开或新建项目后，会显示在这里。</p>';
  }
  async function show(){
    document.body.dataset.home='1';document.title='摸工坊 · 最近项目';
    syncHomeVersion();
    S.mode='normal';document.body.dataset.mode='normal';S.ready=true;
    home.inert=false;
    try{
      const {projects=[],rgpj=[]}=await MW.api.projects();
      if(!homeActive())return;
      const valid=projects.filter(p=>p.updated).sort((a,b)=>b.updated-a.updated);
      // 初次使用从已有项目建立历史，之后尊重清除历史的选择。
      store(recent===null?[...valid,...rgpj]:recent.filter(r=>r.path||valid.some(p=>p.name===r.name)));
    }catch(e){recent??=[];MW.toast('读取项目列表失败：'+e.message,'warn');}
    draw();
  }
  const homeActive=()=>document.body.dataset.home==='1';
  function enter(){
    home.inert=true;
    delete document.body.dataset.home;
    document.title=(S.doc.meta.name||'未命名工程')+' · 摸工坊';
    if(S.source?.path)remember({path:S.source.path,episode:S.source.episode,title:S.doc.meta.name});
  }
  async function close(){
    if(S.ui.saving)return MW.toast('工程正在保存，请保存完成后再关闭','warn');
    if(MW.Composer?.pending)await MW.Composer.pending;
    const owner=S.doc;
    if(!await MW.confirmReplace() || owner!==S.doc || S.ui.saving)return;
    MW.pause();MW.Composer?.suspend();MW._normEditor?.destroy();MW._normEditor=null;
    clearTimeout(MW._normRenderTimer);$('#echoNormal').replaceChildren();
    S._seq++;S.doc=S.tl=S.summary=S.mediaSource=S.source=null;
    S.undo=[];S.redo=[];S.episodes=[];S.localBundle=null;S.selection.line=0;S.time=0;
    Object.assign(S.ui,{dirty:false,compileBusy:false,lastSaved:0,saveError:null});
    if(location.search==='?mode=normal')history.replaceState(null,'',location.pathname);
    await show();
  }
  $('#homeOpen').onclick=()=>MW.Dialogs.openProject();
  $('#homeNew').onclick=()=>MW.Dialogs.openNewProject('normal');
  $('#homeSmart').onclick=()=>MW.Dialogs.openSmart();
  const homeDemo=$('#homeDemo');
  if(homeDemo)homeDemo.onclick=()=>MW.Atelier?.practiceStart?.().catch(e=>MW.toast('打开示范工程失败：'+e.message,'err'));
  $('#clearRecent').onclick=()=>{store([]);draw();};
  $('#recentList').onclick=async e=>{
    const b=e.target.closest('[data-recent]');if(!b)return;
    const r=rows()[b.dataset.recent];if(!r)return;
    if(r.kind==='local')return MW.loadProject(r.name);
    // 工程级入口：记住上次打开的集就续开那一集；没有记录时按原来的方式打开工程。
    if(!r.episode)return MW.Dialogs.openRgpj(r.path);
    try{await MW.replaceProject(()=>MW.api.rgpjOpen(r.path,r.episode),{source:true});}
    catch(err){MW.toast('无法打开：'+err.message,'err');}
  };
  // 首页没有可操作的时间轴，阻止快捷键穿透；弹窗仍使用其原有键盘处理。
  window.addEventListener('keydown',e=>{
    if(homeActive()&&!$('#modalRoot.open')&&!e.target.closest('#nativeDialogRoot'))e.stopPropagation();
  },true);
  MW.Home={remember,show,enter,close,rows,slotName,slotParts,get active(){return homeActive();},
    shouldStart:r=>!r.source && ![...new URLSearchParams(location.search).keys()].some(k=>!['desktop','tauri','skin','theme','noReloc'].includes(k))};
})(window.MW);
