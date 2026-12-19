/* 容器设置：操作的是当前模板的素材槽，同一 ID 在上场/候场之间移动，绝不复制关键帧。 */
(function(MW){
  'use strict';
  const assets=['场景','角色','常驻立绘','视频','文字','音效'];
  const isSlot=l=>assets.includes(l.type);
  function enabled(l,d){
    let current=l;
    for(let i=0;i<=7&&current;i++){
      if(current.off)return false;
      const id=current.target||current.parent;if(!id)return true;
      current=d.layers.find(x=>x.id===id);
    }
    return false;
  }
  function create({root,icon,ico,btn,opts,sources,doc,select,add,change,upload,open,remove,clone,decorate,onPanel,used}){
    const $=s=>root.querySelector(s),{esc}=MW;
    let group='全部',q='',state='全部',focus,gridScroll=0;
    const all=()=>doc().layers.filter(isSlot),active=()=>all().filter(l=>!l.off);
    const label=l=>l.type==='文字'?l.src:sources(l.type).find(x=>x[0]===l.src)?.[1]||l.src.split(/[\\/]/).pop()||'未选择';
    const matching=()=>all().filter(l=>(group==='全部'||l.type===group)&&(state==='全部'||(state==='已上场')!==!!l.off)&&[l.type,l.name,label(l)].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
    function preview(l){
      const src=MW.S.summary?.mediaAssets?.[l.src]||l.src;
      if(l.type==='文字')return `<strong>${esc(l.src.slice(0,40))}</strong>`;
      if(l.type==='音效')return `${icon('audio-lines')}<small>${esc(label(l))}</small>`;
      if(l.type==='视频')return `${icon('film')}<small>${(l.b/doc().fps-l.a/doc().fps).toFixed(2)} 秒</small>`;
      if(l.type==='场景'&&(/^(bg:|black$|white$|void$)/.test(src)))return `<canvas data-backdrop="${esc(src)}" width="384" height="216"></canvas>`;
      return src&&!/^(?:https?:|data:|blob:|\/\/)/i.test(src)?`<img loading="lazy" alt="${esc(label(l))}" src="${esc(MW.assetURL(src.replace(/^char:/,'')))}">`:icon(ico[l.type]);
    }
    function thumbs(){
      for(const c of root.querySelectorAll('#cmRack canvas[data-backdrop]')){
        const ctx=c.getContext('2d');ctx.scale(.2,.2);const A=MW.Stage.compositeTools;A.paintBg(ctx,c.dataset.backdrop,0,A.look(),null);
      }
      for(const img of root.querySelectorAll('#cmRack img'))img.onerror=()=>{img.hidden=true;img.closest('.cr-art')?.setAttribute('data-missing','缺图 · 重新定位');};
    }
    function details(l){
      if(!l)return `<div class="cr-empty">${icon('box')}<b>还没有选中容器</b><span>从左边添加，或点选中间的素材卡。</span></div>`;
      const choices=sources(l.type);if(!choices.some(a=>a[0]===l.src))choices.unshift([l.src,label(l)]);
      return `<div class="cr-prophead"><b>容器属性</b><span class="grow"></span>${btn('rackCopy','','copy','','复制这个容器')}${btn('rackDelete','','trash','','移除容器')}</div>
        <div class="cr-art large" data-kind="${l.type}" data-builtin="${l.src==='@builtin/impact.webm'}">${preview(l)}</div>
        <label>容器名称<input id="crName" value="${esc(l.name)}" maxlength="54" ${l.lock?'disabled':''}></label>
        <label>${l.type==='文字'?'文字内容':'素材载体'}${l.type==='文字'?`<input id="crSource" value="${esc(l.src)}">`:`<select id="crSource">${opts(choices,l.src)}</select>`}</label>
        ${['文字','音效'].includes(l.type)?'':btn('rackUpload',l.type==='视频'?'从电脑选择视频':'从电脑选择图片','upload','cr-load')}
        <label class="cr-check"><input type="checkbox" data-use="${l.id}" ${l.off?'':'checked'}>加入演出</label>
        <p>${l.lock?'容器已锁定，可在时间轴解锁。':`已保留 ${l.keys.length} 个关键帧。取消勾选只让它候场，不删除动作。`}</p>
        ${l.off?'':btn('rackEdit','调整这个容器','sliders-horizontal','primary')}`;
    }
    function cards(){
      const list=matching(),box=$('#crGrid');if(!box)return;
      const cur=list.find(l=>l.id===focus)||list[0];focus=cur?.id;
      box.innerHTML=list.map(l=>`<article class="cr-card ${focus===l.id?'selected':''}" data-container="${l.id}"><button data-cm="rackPick:${l.id}" aria-pressed="${focus===l.id}" title="${esc(l.name)}"><div class="cr-art" data-kind="${l.type}" data-builtin="${l.src==='@builtin/impact.webm'}">${preview(l)}<span>${l.type}</span></div><strong>${esc(l.name)}</strong><small>${esc(label(l))}</small></button><label class="cr-flag" title="${l.off?'加入演出':'移出本次演出，保留动作'}"><input type="checkbox" data-use="${l.id}" aria-label="${esc(l.name)} 上场" ${l.off?'':'checked'}></label></article>`).join('')||`<div class="cr-empty">${icon('boxes')}<b>${all().length?'没有符合条件的容器':'从一个容器开始'}</b><span>${all().length?'可以切回全部，或清空搜索。':'先在左侧选一种类型，再为它指定图片或视频。'}</span>${all().length?btn('rackClear','清除筛选'):btn('rackAdd:角色','添加角色容器','plus')}</div>`;
      $('#crDetails').innerHTML=details(cur);$('#crCount').textContent=`当前 ${list.length} 个`;
      for(const el of root.querySelectorAll('#crDetails #crSource,#crDetails [data-cm="rackUpload"]'))el.disabled=!!cur?.lock;
      box.scrollTop=gridScroll;thumbs();decorate();
    }
    function refresh(){
      const panel=$('#cmRack');if(!panel)return;
      const list=all(),n=active().length;
      const sideScroll=$('.cr-side')?.scrollTop||0,detailsScroll=$('#crDetails')?.scrollTop||0;
      panel.innerHTML=`<aside class="cr-side"><h2>${icon('boxes')}容器设置</h2><div class="cr-totals"><b>${n}</b> 已上场 <span> / ${list.length} 个容器</span></div><h3>按类型浏览</h3>
        ${['全部',...assets].map(k=>`<button data-cm="rackGroup:${k}" class="${group===k?'on':''}">${icon(ico[k]||'grid')}${k==='全部'?'全部容器':k+'容器'}<span class="grow"></span><small>${list.filter(l=>k==='全部'||l.type===k).length}</small></button>`).join('')}
        <h3>添加容器</h3>${assets.map(k=>btn('rackAdd:'+k,k+'容器','plus','cr-add')).join('')}<p>容器跟着模板保存，不会自动出现在其他剧本里。</p></aside>
        <main class="cr-main"><div class="cr-filter"><label>${icon('search')}<input id="crSearch" value="${esc(q)}" placeholder="搜索容器名、角色或素材" aria-label="搜索容器"></label><div>${['全部','已上场','候场'].map(k=>btn('rackState:'+k,k,'',state===k?'on':'')).join('')}</div></div>
        <div class="cr-batch"><b id="crCount"></b><span class="grow"></span>${btn('rackAll','勾选筛选结果','list-checks')}${btn('rackNone','取消勾选')}</div><div id="swQueue" hidden></div><div id="crGrid"></div>
        <div class="cr-footer"><span>${icon('check')}只显示勾选的容器，未勾选的保留在这里</span><span class="grow"></span>${btn('rackGo',`编辑时间轴 · ${n}`,'chevron-right','primary')}</div></main>
        <aside id="crDetails"></aside>`;cards();onPanel();
      $('.cr-side').scrollTop=sideScroll;$('#crDetails').scrollTop=detailsScroll;
    }
    function reset(id){focus=id;q='';group=state='全部';gridScroll=0;}
    async function command(cmd,arg){
      const l=all().find(l=>l.id===focus);
      gridScroll=$('#crGrid')?.scrollTop||0;
      switch(cmd){
        case 'rackPick':focus=+arg;return cards();
        case 'rackGroup':group=arg;gridScroll=0;break;
        case 'rackState':state=arg;gridScroll=0;break;
        case 'rackClear':reset();break;
        case 'rackAdd':{const made=add(arg);reset(made.id);break;}
        case 'rackAll':case 'rackNone':{
          const members=matching();if(!members.length)return;change(()=>members.forEach(l=>l.off=cmd==='rackNone'));if(cmd==='rackAll')members.forEach(used);break;
        }
        case 'rackToggle':if(l&&!l.lock){change(()=>{l.off=!l.off;});if(!l.off)used(l);}break;
        case 'rackUpload':if(l&&!l.lock)upload(l);return;
        case 'rackCopy':if(l)reset(clone(l).id);break;
        case 'rackDelete':if(l&&await MW.native.confirm(`从模板中删除「${l.name}」、它的关键帧和关联效果？只想暂时不用，请取消勾选。`, '删除模板'))remove(l);break;
        case 'rackEdit':if(l&&!l.off){open('edit');select(l);}return;
        case 'rackGo':open('edit');return;
      }
      refresh();
      if(['rackCopy','rackAdd'].includes(cmd))$(`[data-container="${focus}"]`)?.scrollIntoView({block:'nearest'});
    }
    root.addEventListener('contextmenu',e=>{
      if(!e.target.closest('#cmRack')||e.target.closest('input,textarea,select,[contenteditable="true"]'))return;
      e.preventDefault();e.stopPropagation();
      const card=e.target.closest('[data-container]'),item=card&&all().find(l=>l.id===+card.dataset.container);
      if(item){focus=item.id;cards();}
      const call=(cmd,arg)=>()=>{if(item&&!all().some(l=>l.id===item.id))return;focus=item?.id;Promise.resolve(command(cmd,arg)).catch(err=>MW.toast(err.message,'warn'));};
      const actions=item?[
        {label:'编辑时间轴',icon:'chevron-right',disabled:!!item.off,action:call('rackEdit')},
        {label:item.off?'上场':'移到候场',icon:'check',disabled:!!item.lock,action:call('rackToggle')},
        {label:'复制容器',icon:'copy',action:call('rackCopy')},
        {label:'替换素材…',icon:'upload',disabled:!!item.lock,action:call('rackUpload')},
        {label:'删除容器…',icon:'trash',danger:true,disabled:!!item.lock,action:call('rackDelete')},{sep:true}
      ]:[];
      actions.push(...assets.map(type=>({label:'添加'+type+'容器',icon:'plus',action:call('rackAdd',type)})));
      actions.push({sep:true},{label:'撤销',icon:'undo',disabled:!MW.Composer.canUndo,action:()=>MW.Composer.undo()},
        {label:'重做',icon:'redo',disabled:!MW.Composer.canRedo,action:()=>MW.Composer.redo()});
      MW.showContext(e.clientX,e.clientY,actions);
    });
    root.addEventListener('input',e=>{if(e.target.id==='crSearch'){q=e.target.value;gridScroll=0;cards();}});
    root.addEventListener('change',e=>{
      const el=e.target;if(!el.closest('#cmRack'))return;
      const l=all().find(x=>x.id===(el.dataset.use?+el.dataset.use:focus));if(!l)return;
      gridScroll=$('#crGrid')?.scrollTop||0;focus=l.id;
      if(el.dataset.use){change(()=>{l.off=!el.checked;});if(el.checked)used(l);}
      else if(el.id==='crName'&&!l.lock){
        const name=el.value.trim()||l.type+'容器';el.value=name;
        if(l.name!==name)change(()=>{l.name=name;});
        // 不替换焦点旁边的按钮，避免输入后直接点勾选时丢掉这一次点击。
        const card=$(`[data-container="${l.id}"]`);
        if(card){card.querySelector('button>strong').textContent=name;card.querySelector('button').title=name;card.querySelector('input').setAttribute('aria-label',name+' 上场');}
        return;
      }
      else if(el.id==='crSource'&&!l.lock){
        change(()=>{if(l.extra)delete l.extra.素材绑定;l.src=el.value;l.sourceName='';l.dy=0;});
        if(l.type==='文字'){
          for(const part of root.querySelectorAll(`[data-container="${l.id}"] .cr-art strong,#crDetails .cr-art strong`))part.textContent=l.src.slice(0,40);
          $(`[data-container="${l.id}"] button>small`).textContent=l.src;return;
        }
      }
      else return;
      refresh();
    });
    return {refresh,command,reset};
  }
  MW.Containers={create,isSlot,enabled};
})(window.MW);
