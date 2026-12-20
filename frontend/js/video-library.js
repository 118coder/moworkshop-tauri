/* 两种工作区共用视频库。导入只存素材，选择“插入”才改剧本。 */
(function(MW){
  'use strict';
  const html=`<section class="video-library">
    <div><button class="btn small primary" data-upload>导入视频</button>
    <button class="btn small" data-refresh>刷新</button>
    <input hidden multiple type="file" accept=".mp4,.m4v,.webm,.mov,.mkv"></div>
    <p role="status"></p><div class="video-files"></div></section>`;
  const ASSET_DRAG_MIME='application/x-mw-asset';
  let files=null, loading=null;
  // 普通模式视频页与专业素材箱共用；缓存只存本机列表，不写工程。
  async function load(force=false){
    if(!force&&files)return files;
    if(loading&&!force)return loading;
    loading=(async()=>{try{const {videos=[]}=await MW.api.perfVideos();files=videos;return files;}finally{loading=null;}})();
    return loading;
  }
  const videos=()=>files||[];
  function assetDragLabel(pick){
    if(MW.LibraryDrop&&typeof MW.LibraryDrop.assetLabel==='function'){
      const label=MW.LibraryDrop.assetLabel(pick);if(label)return label;
    }
    return '视频：'+(pick.name||pick.path||'');
  }
  function writeAssetDrag(e,pick){
    const dt=e&&e.dataTransfer;if(!dt)return false;
    try{dt.setData(ASSET_DRAG_MIME,JSON.stringify(pick));}catch(_){}
    try{dt.setData('text/plain',assetDragLabel(pick));}catch(_){}
    try{dt.effectAllowed='copy';}catch(_){}
    if(MW.S&&MW.S.ui)MW.S.ui.dragAsset=pick;
    return true;
  }
  async function upload(file){
    const reply=await fetch('/api/perf/upload-video?name='+encodeURIComponent(file.name),{
      method:'POST',headers:{'X-MW-Video':'1'},body:file
    });
    const r=await reply.json();
    if(!reply.ok||!r.ok)throw Error(r.error?.message||'视频复制失败');
    MW.emit('video-upload');
    return r.path;
  }
  function mount(parent){
    const root=parent.querySelector('.video-library'), $=s=>root.querySelector(s);
    const list=$('.video-files'), status=$('p'), input=$('input'), add=$('[data-upload]');
    let request=0,dragPick=null;
    async function refresh(){
      const id=++request;
      try{
        const {videos=[]}=await MW.api.perfVideos();
        if(id!==request || !root.isConnected)return;
        const pick=MW.libPick&&MW.libPick();
        const picked=path=>pick&&pick.kind==='video'&&(pick.path===path||pick.name===videos.find(v=>v.path===path)?.name);
        status.textContent=videos.length?`${videos.length} 个视频 · 点选后可在时间轴片段右键「从素材箱中替换」，点「插入」添加新片段`:'还没有视频，导入后可重复使用。';
        list.innerHTML=videos.map(v=>`<button draggable="true" class="${picked(v.path)?'selected':''}" title="${MW.esc(v.path)}"><span>${MW.esc(v.name)}</span><b>插入</b></button>`).join('');
        list.ondragstart=e=>{
          const row=e.target.closest('button');if(!row)return;
          const v=videos[Array.from(list.children).indexOf(row)];if(!v)return;
          const asset={kind:'video',name:v.name,path:v.path};
          if(!writeAssetDrag(e,asset))return;
          dragPick=asset;row.classList.add('is-dragging');
        };
        list.ondragend=e=>{
          const row=e.target.closest('button');if(row)row.classList.remove('is-dragging');
          const asset=dragPick;dragPick=null;if(!asset)return;
          setTimeout(()=>{if(MW.S&&MW.S.ui&&MW.S.ui.dragAsset===asset)MW.S.ui.dragAsset=null;},80);
        };
        list.onclick=e=>{
          const row=e.target.closest('button');if(!row)return;
          const v=videos[Array.from(list.children).indexOf(row)];if(!v)return;
          if(e.target.closest('b')) return MW.Timeline.openAddVideo('video.bg',v.path);
          MW.S.ui.libPick={kind:'video',name:v.name,path:v.path};
          [...list.children].forEach(x=>x.classList.toggle('selected',x===row));
          status.textContent=`已选中视频「${v.name}」· 右键时间轴片段可替换，双击或点「插入」添加新片段`;
          MW.emit('lib-pick',MW.S.ui.libPick);
        };
        list.ondblclick=e=>{
          const row=e.target.closest('button');if(!row||e.target.closest('b'))return;
          const v=videos[Array.from(list.children).indexOf(row)];if(v)MW.Timeline.openAddVideo('video.bg',v.path);
        };
        list.oncontextmenu=e=>{
          const row=e.target.closest('button');if(!row||!MW.showContext)return;
          const v=videos[Array.from(list.children).indexOf(row)];if(!v)return;
          e.preventDefault();
          const copyPath=()=>{
            const done=()=>MW.toast&&MW.toast('已复制视频路径','ok',1200);
            if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(v.path).then(done).catch(()=>{});
            else done();
          };
          MW.showContext(e.clientX,e.clientY,[
            {label:'插入为背景视频',icon:'film',action:()=>MW.Timeline.openAddVideo('video.bg',v.path)},
            {label:'插入为整屏视频',icon:'play',action:()=>MW.Timeline.openAddVideo('video.play',v.path)},
            {label:'插入为画中画',icon:'copy',action:()=>MW.Timeline.openAddVideo('video.insert',v.path)},
            {sep:true},
            {label:'复制路径',icon:'copy',action:copyPath},
            {label:'删除视频',icon:'trash',danger:true,action:async()=>{
              if(!await MW.native.confirm(`删除视频「${v.name}」？\n会从磁盘删除这个视频文件，剧本里引用它的行不会自动改写。`,'删除视频'))return;
              try{await remove(v.path);MW.toast&&MW.toast(`已删除视频「${v.name}」`,'ok',1800);}
              catch(err){MW.toast&&MW.toast('删除视频失败：'+(err&&err.message?err.message:err),'err',3600);}
            }},
          ]);
        };
      }catch(e){if(id===request)status.textContent='读取失败：'+e.message;}
    }
    root.refreshVideos=refresh;
    $('[data-refresh]').onclick=refresh;
    add.onclick=()=>input.click();
    input.onchange=async()=>{
      add.disabled=true;
      const files=Array.from(input.files);let done=0;
      for(const file of files){
        add.textContent=`导入 ${done+1}/${files.length}`;
        try{await upload(file);done++;}catch(e){MW.toast(file.name+'：'+e.message,'err');break;}
      }
      input.value='';add.disabled=false;add.textContent='导入视频';
      if(done)MW.toast(`已加入 ${done} 个视频`);
    };
    refresh();
  }
  async function remove(path){
    await MW.api.videoDelete(path);
    if(files)files=files.filter(v=>v.path!==path);
    if(MW.S&&MW.S.ui&&MW.S.ui.libPick&&MW.S.ui.libPick.path===path)MW.S.ui.libPick=null;
    document.querySelectorAll('.video-library').forEach(el=>el.refreshVideos?.());
  }
  function refreshAll(){files=null;document.querySelectorAll('.video-library').forEach(el=>el.refreshVideos?.());}
  function setSuperkey(path, superkey){
    const list=files||[];
    const hit=list.find(v=>v.path===path);
    if(hit)hit.superkey={...superkey};
    if(MW.S&&Array.isArray(MW.S.ui?.normalVideos)){
      const item=MW.S.ui.normalVideos.find(v=>v.path===path);if(item)item.superkey={...superkey};
    }
  }
  MW.on('video-upload',refreshAll);MW.on('project',refreshAll);
  MW.VideoLibrary={html,upload,mount,load,videos,refresh:()=>load(true),writeAssetDrag,setSuperkey,remove};
})(window.MW);
