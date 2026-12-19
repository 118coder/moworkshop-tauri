/* 首页只记录入口；清除历史不会删除项目、源工程或媒体。 */
(function(MW){
  'use strict';
  const {S,$,esc}=MW, key='mw.recentProjects.v1';
  const home=$('#projectHome');
  let recent=null;
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(saved))recent=saved.filter(r=>r && (r.name||r.path));
  }catch{}
  function store(rows){
    recent=rows.slice(0,15);
    try{localStorage.setItem(key,JSON.stringify(recent));}catch{MW.toast('最近项目仅在本次启动有效','warn');}
  }
  function remember(item){
    const same=r=>item.path?r.path===item.path && r.episode===item.episode:!r.path && r.name===item.name;
    store([item,...(recent||[]).filter(r=>!same(r))]);
  }
  function draw(){
    $('#clearRecent').disabled=!recent.length;
    $('#recentList').innerHTML=recent.map((r,i)=>`<button data-recent="${i}"><strong>${esc(r.title||r.name||r.file)}</strong><span>${esc(r.path||'本地项目')}${r.episode?' · '+esc(r.episode):''}</span></button>`).join('') || '<p>暂无最近项目。打开或新建项目后，会显示在这里。</p>';
  }
  async function show(){
    document.body.dataset.home='1';document.title='摸工坊 · 最近项目';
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
    S.undo=[];S.redo=[];S.episodes=[];S.selection.line=0;S.time=0;
    Object.assign(S.ui,{dirty:false,compileBusy:false,lastSaved:0,saveError:null});
    if(location.search==='?mode=normal')history.replaceState(null,'',location.pathname);
    await show();
  }
  $('#homeOpen').onclick=()=>MW.Dialogs.openProject();
  $('#homeNew').onclick=()=>MW.Dialogs.openNewProject('normal');
  $('#homeSmart').onclick=()=>MW.Dialogs.openSmart();
  $('#clearRecent').onclick=()=>{store([]);draw();};
  $('#recentList').onclick=async e=>{
    const b=e.target.closest('[data-recent]');if(!b)return;
    const r=recent[b.dataset.recent];
    if(!r.path)return MW.loadProject(r.name);
    if(!r.episode)return MW.Dialogs.openRgpj(r.path);
    try{await MW.replaceProject(()=>MW.api.rgpjOpen(r.path,r.episode),{source:true});}
    catch(err){MW.toast('无法打开：'+err.message,'err');}
  };
  // 首页没有可操作的时间轴，阻止快捷键穿透；弹窗仍使用其原有键盘处理。
  window.addEventListener('keydown',e=>{
    if(homeActive()&&!$('#modalRoot.open')&&!e.target.closest('#nativeDialogRoot'))e.stopPropagation();
  },true);
  MW.Home={remember,show,enter,close,get active(){return homeActive();},
    shouldStart:r=>!r.source && ![...new URLSearchParams(location.search).keys()].some(k=>!['desktop','tauri','skin','theme','noReloc'].includes(k))};
})(window.MW);
