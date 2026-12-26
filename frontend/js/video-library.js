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
  // 只保留用户主动导入的视频（@video/）或当前剧本/媒体库已明确引用的视频，避免把工程目录里的成片/零散视频全扫进来挤爆列表。
  function filterUserVideos(list){
    const arr=Array.isArray(list)?list:[];
    const doc=MW.S&&MW.S.doc;
    const refs=((doc&&doc.rgl)||'')+'\n'+((doc&&doc.media)||'');
    const refsLow=refs.toLowerCase();
    return arr.filter(v=>{
      const p=String(v&&v.path||'').trim();
      if(!p)return false;
      if(p.startsWith('@video/'))return true;
      return refsLow.includes(p.toLowerCase())||refsLow.includes(p.replace(/\\/g,'/').toLowerCase());
    });
  }
  // 普通模式视频页与专业素材箱共用；缓存只存本机列表，不写工程。
  async function load(force=false){
    if(!force&&files)return files;
    if(loading&&!force)return loading;
    loading=(async()=>{try{const {videos=[]}=await MW.api.perfVideos();files=filterUserVideos(videos);return files;}finally{loading=null;}})();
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
        const {videos:rawVideos=[]}=await MW.api.perfVideos();
        const videos=filterUserVideos(rawVideos);
        if(id!==request || !root.isConnected)return;
        const pick=MW.libPick&&MW.libPick();
        const picked=path=>pick&&pick.kind==='video'&&(pick.path===path||pick.name===videos.find(v=>v.path===path)?.name);
        status.textContent=videos.length?`${videos.length} 个视频 · 点选后可在时间轴片段右键「从素材箱中替换」，点「插入」添加新片段`:'还没有主动导入的视频；点「导入视频」添加素材（不会自动扫入工程目录下的其他视频）。';
        const loopOf=v=>['loop','pingpong'].includes(v.loop)?v.loop:(v.superkey&&v.superkey.loop)||'none';
        list.innerHTML=videos.map(v=>`<div class="video-file-row${picked(v.path)?' selected':''}" data-video-row="${MW.esc(v.path)}">
          <button draggable="true" class="video-file-main${picked(v.path)?' selected':''}" title="${MW.esc(v.path)}"><span>${MW.esc(v.name)}</span><b>插入</b></button>
          <label class="video-file-mute" title="拖入时间轴后始终静音"><input type="checkbox" data-video-mute ${(v.mute||(v.superkey&&v.superkey.mute))?'checked':''}> 静音</label>
          <select class="select video-file-loop" data-video-loop title="循环方式">
            <option value="none" ${loopOf(v)==='none'?'selected':''}>不循环</option>
            <option value="loop" ${loopOf(v)==='loop'?'selected':''}>从头循环</option>
            <option value="pingpong" ${loopOf(v)==='pingpong'?'selected':''}>倒退循环</option>
          </select>
        </div>`).join('');
        const savePref=async(row,el)=>{
          const path=row.dataset.videoRow,v=videos.find(x=>x.path===path);if(!v)return;
          const muteEl=row.querySelector('[data-video-mute]');
          const loopEl=row.querySelector('[data-video-loop]');
          const prevMute=!!(v.mute||(v.superkey&&v.superkey.mute));
          const prevLoop=loopOf(v);
          const mute=!!muteEl?.checked;
          const loop=loopEl?.value||'none';
          const prev=v.superkey||{};
          const superkey={key:prev.key||'none',keycolor:prev.keycolor||'#00b140',tolerance:prev.tolerance??35,softness:prev.softness??12,spill:prev.spill??40,edge:prev.edge??0,feather:prev.feather??0,mute,loop};
          try{
            const r=await MW.api.videoKeySet(path,superkey);
            v.superkey=r?.superkey||superkey;v.mute=!!v.superkey.mute;v.loop=v.superkey.loop||'none';
            if(MW.S&&Array.isArray(MW.S.ui?.normalVideos)){const item=MW.S.ui.normalVideos.find(x=>x.path===path);if(item){item.superkey={...v.superkey};item.mute=v.mute;item.loop=v.loop;}}
            MW.emit&&MW.emit('video-prefs',{path});
          }catch(err){
            if(muteEl)muteEl.checked=prevMute;
            if(loopEl)loopEl.value=prevLoop;
            MW.toast&&MW.toast('保存视频设置失败：'+(err&&err.message?err.message:err),'err',3600);
          }
        };
        list.querySelectorAll('[data-video-row]').forEach(row=>{
          row.querySelector('[data-video-mute]')?.addEventListener('change',e=>{e.stopPropagation();savePref(row,e.target);});
          row.querySelector('[data-video-loop]')?.addEventListener('change',e=>{e.stopPropagation();savePref(row,e.target);});
        });
        const rowOf=el=>{const row=el.target.closest('[data-video-row]');return row?videos.find(x=>x.path===row.dataset.videoRow):null;};
        list.ondragstart=e=>{
          const row=e.target.closest('.video-file-main');if(!row)return;
          const v=rowOf(e);if(!v)return;
          const asset={kind:'video',name:v.name,path:v.path};
          if(!writeAssetDrag(e,asset))return;
          dragPick=asset;row.classList.add('is-dragging');
        };
        list.ondragend=e=>{
          const row=e.target.closest('.video-file-main');if(row)row.classList.remove('is-dragging');
          const asset=dragPick;dragPick=null;if(!asset)return;
          setTimeout(()=>{if(MW.S&&MW.S.ui&&MW.S.ui.dragAsset===asset)MW.S.ui.dragAsset=null;},80);
        };
        list.onclick=e=>{
          if(e.target.closest('[data-video-mute],[data-video-loop]'))return;
          const row=e.target.closest('.video-file-main');if(!row)return;
          const v=rowOf(e);if(!v)return;
          if(e.target.closest('b')) return MW.Timeline.openAddVideo('video.bg',v.path);
          MW.S.ui.libPick={kind:'video',name:v.name,path:v.path};
          [...list.querySelectorAll('[data-video-row]')].forEach(x=>{const on=x===row.parentElement;x.classList.toggle('selected',on);x.querySelector('.video-file-main')?.classList.toggle('selected',on);});
          status.textContent=`已选中视频「${v.name}」· 右键时间轴片段可替换，双击或点「插入」添加新片段`;
          MW.emit('lib-pick',MW.S.ui.libPick);
        };
        list.ondblclick=e=>{
          const row=e.target.closest('.video-file-main');if(!row||e.target.closest('b'))return;
          const v=rowOf(e);if(v)MW.Timeline.openAddVideo('video.bg',v.path);
        };
        list.oncontextmenu=e=>{
          const row=e.target.closest('[data-video-row]');if(!row||!MW.showContext)return;
          const v=rowOf(e);if(!v)return;
          e.preventDefault();
          const copyPath=()=>{
            const ok=()=>MW.toast&&MW.toast('已复制视频路径','ok',1200);
            const fail=()=>MW.toast&&MW.toast('复制失败，请手动复制','warn',2200);
            if(MW.Dialogs?.copyText) MW.Dialogs.copyText(v.path).then(ok).catch(fail);
            else if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(v.path).then(ok).catch(fail);
            else fail();
          };
          MW.showContext(e.clientX,e.clientY,[
            {label:'插入为背景视频',icon:'film',action:()=>MW.Timeline.openAddVideo('video.bg',v.path)},
            {label:'插入为整屏视频',icon:'play',action:()=>MW.Timeline.openAddVideo('video.play',v.path)},
            {label:'插入为画中画',icon:'copy',action:()=>MW.Timeline.openAddVideo('video.insert',v.path)},
            {sep:true},
            {label:'复制路径',icon:'copy',action:copyPath},
            {label:'重命名',icon:'pencil-line',action:async()=>{
              const typed=await MW.native.prompt(`给视频「${v.name}」换个名字\n剧本里引用它的地方会一起改。`,v.name,'重命名视频');
              if(typed==null)return;let name=String(typed).trim();if(!name)return;
              if(!/\.[A-Za-z0-9]{2,5}$/.test(name))name+=(v.name.match(/\.[^.]+$/)||['.mp4'])[0];
              // 先校验：只同步 <fx:video.*> 的 src= 恰好指向该视频的行；校验失败不改文件也不改剧本。
              const curDoc=MW.S&&MW.S.doc,before=curDoc&&curDoc.rgl||'';
              const pre=MW.renameVideoScriptPlan?MW.renameVideoScriptPlan(before,v.path,String(v.path)+'.__rename__'):{ok:true};
              if(!pre.ok){MW.toast&&MW.toast(pre.error||'剧本引用校验失败，未做任何修改','err',4200);return;}
              try{
                const r=await MW.api.videoRename(v.path,name);
                if(r&&!r.unchanged){
                  const newPath=r.path||v.path;
                  const plan=MW.renameVideoScriptPlan?MW.renameVideoScriptPlan(before,v.path,newPath):null;
                  let count=0;
                  if(plan&&!plan.ok){MW.toast&&MW.toast(plan.error||'剧本引用校验失败，剧本未做修改','err',4200);}
                  else if(plan&&plan.changed.length&&MW.mutateScript){
                    await MW.mutateScript((lines)=>{
                      for(const ln of plan.changed)if(ln>=1&&ln<=lines.length)lines[ln-1]=plan.lines[ln-1];
                      return lines;
                    },'重命名视频并同步引用');
                    count=plan.changed.length;
                  }
                  MW.toast&&MW.toast(`已重命名为「${r.name}」`+(count?`，并同步 ${count} 处剧本引用`:''),'ok',2200);
                }
              }catch(err){MW.toast&&MW.toast('视频改名失败：'+(err&&err.message?err.message:err),'err',3600);}
              refreshAll();
            }},
            {label:'删除视频',icon:'trash',danger:true,action:async()=>{
              if(!await MW.native.confirm(`删除视频「${v.name}」？\n会从磁盘删除这个视频文件，剧本里引用它的行不会自动改写。`,'删除视频'))return;
              try{await remove(v.path);MW.toast&&MW.toast(`已删除视频「${v.name}」`,'ok',1800);}
              catch(err){MW.toast&&MW.toast('删除视频失败：'+(err&&err.message?err.message:err),'err',3600);}
            }},
          ]);
        };
      }catch(e){
        if(id===request){
          status.innerHTML=`读取失败：${MW.esc(e.message)} <button type="button" class="btn small ghost" data-video-retry>重试</button>`;
          status.querySelector('[data-video-retry]')?.addEventListener('click',refresh);
        }
      }
    }
    root.refreshVideos=refresh;
    $('[data-refresh]').onclick=refresh;
    add.onclick=()=>input.click();
    input.onchange=async()=>{
      add.disabled=true;
      const files=Array.from(input.files);let done=0,failed=[];
      for(let i=0;i<files.length;i++){
        const file=files[i];
        add.textContent=`导入 ${i+1}/${files.length}`;
        try{await upload(file);done++;}catch(e){failed.push(`${file.name}：${e.message}`);}
      }
      input.value='';add.disabled=false;add.textContent='导入视频';
      if(done)MW.toast(`已加入 ${done} 个视频`+(failed.length?`，${failed.length} 个失败`:''),failed.length?'warn':'ok',failed.length?3600:2200);
      if(failed.length)MW.toast(failed.slice(0,2).join('；')+(failed.length>2?'…':''),'err',4200);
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
    if(hit){hit.superkey={...superkey};hit.mute=!!superkey.mute;hit.loop=superkey.loop||'none';}
    if(MW.S&&Array.isArray(MW.S.ui?.normalVideos)){
      const item=MW.S.ui.normalVideos.find(v=>v.path===path);if(item){item.superkey={...superkey};item.mute=!!superkey.mute;item.loop=superkey.loop||'none';}
    }
  }
  MW.on('video-upload',refreshAll);MW.on('project',refreshAll);
  MW.VideoLibrary={html,upload,mount,load,videos,refresh:()=>load(true),writeAssetDrag,setSuperkey,remove};
})(window.MW);
