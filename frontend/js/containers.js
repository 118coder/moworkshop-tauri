/* 容器设置：操作当前模板的素材槽（同一 ID 在上场/候场之间移动，不复制关键帧），
 * 以及不占时间轴、写入剧本一行指令的「系统容器」。
 * 本轮增强：真实舞台预览拖动/滚轮缩放、多选批量（单撤销点）、增量卡片 DOM + 懒缩略图、
 * 筛选排序/最近收藏、快捷属性、系统容器独立统计、拖拽替换/排序、空态模板、素材缺失联动。 */
(function(MW){
  'use strict';
  const assets=['场景','角色','常驻立绘','视频','文字','音效'];
  const isSlot=l=>assets.includes(l.type);
  const isSys=l=>l?.type==='系统';
  const SYS='系统';
  // 系统容器编号从 900001 起，不与图层编号（最多 256 层）冲突。
  const SYS_ID=900000;
  const PREF_KEY='mw.rack.ui.v2';
  const ASSET_MIME='application/x-mw-asset';
  const ORDER={场景:0,角色:1,常驻立绘:2,视频:3,文字:4,音效:5,系统:6};
  function enabled(l,d){
    let current=l;
    for(let i=0;i<=7&&current;i++){
      if(current.off)return false;
      const id=current.target||current.parent;if(!id)return true;
      current=d.layers.find(x=>x.id===id);
    }
    return false;
  }
  function create(args){
    const {root,icon,ico,btn,opts,sources,doc,select,add,change,upload,open,remove,clone,decorate,onPanel,used}=args;
    const templates=args.templates,useTemplate=args.useTemplate,newFromContainer=args.newFromContainer;
    const $=s=>root.querySelector(s),{esc,clamp}=MW,E=MW.SceneEngine;
    let tplCacheKey='',tplCacheDocs=[];
    function templateRefCount(l){
      if(!l||isSys(l))return 0;
      const list=(typeof templates==='function'?templates():[])||[];
      const key=list.map(t=>`${t.id||t.name}:${String(t.line||'').length}`).join('|');
      if(key!==tplCacheKey){
        tplCacheKey=key;
        tplCacheDocs=list.map(t=>{try{return E.decode(t.line).layers.filter(x=>x&&!isSys(x));}catch{return [];}});
      }
      const nm=String(l.name||'').trim(),sr=String(l.src||'').trim();
      let n=0;
      for(const ls of tplCacheDocs){
        if(ls.some(x=>x.type===l.type&&((sr&&x.src===sr)||(nm&&x.name===nm))))n++;
      }
      return n;
    }
    const Scrub=MW.Features?.Composer?.ScrubNumber, RackHall=MW.Features?.Composer?.RackHall;
    const SP=()=>MW.SystemPanels, UI=()=>MW.UIState;
    const solidColor=l=>l?.type==='场景'&&/^#[0-9a-f]{6}$/i.test(String(l.src||''));
    let sysStudio=null;
    function studio(){
      if(sysStudio)return sysStudio;
      const make=MW.Features?.Composer?.createSystemStudio;
      if(!make)return null;
      sysStudio=make({
        esc,icon,clamp,SP:()=>MW.SystemPanels,E:MW.SceneEngine,Scrub:MW.Features?.Composer?.ScrubNumber,
        beginEdit(){change(()=>{});},
        change(fn){change(fn);countsUI();},
        markDirty(){markDirtyUI();},
        write:async(l)=>{await write(l);countsUI();cards();},
        onClose(){countsUI();cards();},
        toast:(m,k,t)=>MW.toast(m,k,t),
      });
      return sysStudio;
    }
    function openStudio(l){if(!l)return;const s=studio();if(s)s.open(l);}
    const defaultWidths=()=>({side:236,detail:360});
    const prefs=loadPrefs();
    let group=prefs.group||'全部', q=prefs.q||'', state=prefs.state||'全部', extra=prefs.extra||'全部', sort=prefs.sort||'default';
    let focus, gridScroll=0, sysScrub=null, tplRenderKey='';
    let systems=[],picking=null,live=null,previewSpeaker=0,bindGen=0,lineGen=0,seq=0;
    let density=prefs.density==='compact'?'compact':'comfortable';
    let sideCollapsed=prefs.sideCollapsed===true;
    let toolsOpen=false;
    let widths={...defaultWidths(),...(prefs.widths||{})};
    widths.side=clamp(numberOr(widths.side,236),170,360);widths.detail=clamp(numberOr(widths.detail,328),250,460);
    let favorites=new Set((Array.isArray(prefs.favorites)?prefs.favorites:[]).map(String));
    let recent=(Array.isArray(prefs.recent)?prefs.recent:[]).map(String).slice(0,16);
    let selected=new Set();
    let missing=new Set();
    let gridItems=[],cardEls=new Map(),gridBox=null,thumbIo=null,previewRaf=0,dragCtx=null,resizeDrag=null,pdrag=null;
    let detailsSeq=0;

    function numberOr(v,d){const n=Number(v);return Number.isFinite(n)?n:d;}
    function loadPrefs(){try{const raw=localStorage.getItem(PREF_KEY);return raw?JSON.parse(raw)||{}:{};}catch{return {};}}
    function savePrefs(){
      try{
        localStorage.setItem(PREF_KEY,JSON.stringify({density,sideCollapsed,sort,widths,favorites:[...favorites],recent,group,q,state,extra}));
      }catch{}
    }
    const slots=()=>doc().layers.filter(isSlot);
    const all=()=>slots().concat(systems);
    const active=()=>slots().filter(l=>!l.off);
    const find=id=>systems.find(s=>String(s.id)===String(id));
    const byId=id=>all().find(l=>String(l.id)===String(id));
    function label(l){
      if(isSys(l))return SP()?.describe(l.panel,l.p)||l.name;
      if(solidColor(l))return `纯色 ${l.src}`;
      if(l.type==='文字')return l.src||'';
      return sources(l.type).find(x=>x[0]===l.src)?.[1]||String(l.src||'').split(/[\\/]/).pop()||'未选择';
    }
    function refCount(l){if(!l||isSys(l))return 0;return slots().filter(x=>x!==l&&x.type===l.type&&x.src===l.src).length;}
    function isMissing(l){
      if(!l||isSys(l)||solidColor(l)||l.type==='文字'||l.type==='音效')return false;
      if(missing.has(l.id))return true;
      const src=String(l.src||'');if(!src)return false;
      return !sources(l.type).some(x=>x[0]===src);
    }
    function addMissing(id){missing.add(+id);}
    function clearMissing(id){missing.delete(+id);}
    function touchRecent(l){
      if(!l)return;
      const key=String(l.id);recent=[key,...recent.filter(x=>x!==key)].slice(0,16);
      savePrefs();
    }
    function toggleFavorite(l){
      if(!l)return false;
      const key=String(l.id);
      if(favorites.has(key)){favorites.delete(key);return false;}
      favorites.add(key);return true;
    }
    function stats(){
      const ns=systems.length, sp=SP();
      let adjusted=0,bound=0;
      for(const s of systems){
        const ch=sp?.changedKeys?.(s.panel,s.p)?.length||0;
        if(ch||String(s.extra||'').trim())adjusted++;
        if(s.line)bound++;
      }
      return {slots:slots().length,active:active().length,systems:ns,adjusted,bound};
    }
    function matching(){
      const needle=q.trim().toLowerCase();
      const recentRank=new Map(recent.map((id,i)=>[Number(id),i]));
      const list=all().filter(l=>{
        if(isSys(l)){
          if(!['全部',SYS].includes(group))return false;
          if(state==='候场')return false;
          if(extra==='缺失素材'||extra==='已锁定'||extra==='有特效')return false;
          if(extra==='最近使用'&&!recentRank.has(l.id))return false;
          if(extra==='已收藏'&&!favorites.has(String(l.id)))return false;
          if(state==='已上场'&&l.off)return false;
        }else{
          if(group!=='全部'&&l.type!==group)return false;
          if(state!=='全部'&&((state==='已上场')===!!l.off))return false;
          if(extra==='缺失素材'&&!isMissing(l))return false;
          if(extra==='已锁定'&&!l.lock)return false;
          if(extra==='有特效'&&!doc().layers.some(x=>x.type==='效果'&&x.target===l.id&&!x.hidden))return false;
          if(extra==='系统容器')return false;
          if(extra==='最近使用'&&!recentRank.has(l.id))return false;
          if(extra==='已收藏'&&!favorites.has(String(l.id)))return false;
        }
        if(!needle)return true;
        const texts=isSys(l)?[
          SYS,l.name,label(l),l.panel?.id||'',l.panel?.group||'',l.panel?.doc||'',
          l.panel?.params?.map(p=>p.name).join(' ')||'',l.extra||'',JSON.stringify(l.p||{}),l.line?`第${l.line}行 绑定`:''
        ]:[
          l.type,l.name,label(l),l.src||'',l.parent?(doc().layers.find(x=>x.id===l.parent)?.name||''):'',
          l.p?.key||'',l.off?'候场':'上场',l.lock?'已锁定':'',isMissing(l)?'缺失素材':''
        ];
        return texts.join(' ').toLowerCase().includes(needle);
      });
      if(sort==='name')list.sort((a,b)=>String(a.name).localeCompare(String(b.name),'zh-CN'));
      else if(sort==='type')list.sort((a,b)=>(ORDER[isSys(a)?SYS:a.type]??9)-(ORDER[isSys(b)?SYS:b.type]??9));
      else if(sort==='recent')list.sort((a,b)=>(recentRank.get(Number(a.id))??9999)-(recentRank.get(Number(b.id))??9999));
      else if(sort==='fav')list.sort((a,b)=>(Number(favorites.has(String(b.id)))-Number(favorites.has(String(a.id))))||0);
      return list;
    }
    function previewHTML(l,eager=false){
      if(isSys(l))return icon(SP()?.groupOf(l.panel.group)?.icon||'sliders-horizontal');
      const src=MW.S.summary?.mediaAssets?.[l.src]||l.src;
      if(l.type==='文字')return `<strong>${esc(String(l.src||'').slice(0,40)||'空文字')}</strong>`;
      if(l.type==='音效')return `${icon('audio-lines')}<small>${esc(label(l))}</small>`;
      if(l.type==='视频')return `${icon('film')}<small>${((l.b-l.a)/doc().fps).toFixed(2)} 秒</small>`;
      if(solidColor(l))return `<i class="cr-solid-swatch" style="background:${esc(l.src)}"></i>`;
      if(l.type==='场景'&&(/^(bg:|black$|white$|void$)/.test(String(src||''))))return `<canvas data-backdrop="${esc(src)}" width="384" height="216"></canvas>`;
      const safe=src&&!/^(?:https?:|data:|blob:|\/\/)/i.test(src);
      if(!safe)return icon(ico[l.type]);
      const url=MW.assetURL(String(src).replace(/^char:/,''));
      if(eager)return `<img alt="${esc(label(l))}" src="${esc(url)}" data-thumb-missing>`;
      return `<img alt="${esc(label(l))}" data-src="${esc(url)}" data-thumb-missing>`;
    }
    /* ---------- 懒加载缩略图 ---------- */
    function thumbObserver(box){
      if(!('IntersectionObserver' in window))return null;
      if(!thumbIo||gridBox!==box){
        thumbIo?.disconnect();gridBox=box;
        thumbIo=new IntersectionObserver(entries=>{
          for(const en of entries)if(en.isIntersecting){paintThumb(en.target);thumbIo?.unobserve(en.target);}
        },{root:box,rootMargin:'180px 0px'});
      }
      return thumbIo;
    }
    function paintThumb(el){
      if(!el||el.dataset.thumbPainted)return;
      el.dataset.thumbPainted='1';
      const canvas=el.querySelector?.('canvas[data-backdrop]')||null;
      if(canvas){
        try{
          const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);
          const A=MW.Stage.compositeTools;ctx.save();ctx.scale(canvas.width/1920,canvas.height/1080);
          A.paintBg(ctx,canvas.dataset.backdrop,0,A.look?.(),null);ctx.restore();
        }catch{}
      }
      const img=el.querySelector?.('img[data-src]')||(el.matches?.('img[data-src]')?el:null);
      if(img&&img.dataset.src&&!img.getAttribute('src')){img.src=img.dataset.src;delete img.dataset.src;}
    }
    function observeArt(art){
      if(!art)return;
      const io=thumbObserver(art.closest('#crGrid'));
      if(io)io.observe(art);else paintThumb(art);
    }
    function forgetThumbIo(){thumbIo?.disconnect();thumbIo=null;gridBox=null;}
    /* ---------- 卡片增量渲染 ---------- */
    function cardChips(l){
      const chips=[],sp=SP();
      if(isSys(l)){
        const changed=sp?.changedKeys?.(l.panel,l.p)?.length||0,ex=String(l.extra||'').trim();
        chips.push(`<span class="cr-chip ${l.auto?'info':'sys'}">${l.auto?'来自剧本':'系统'}</span>`);
        if(changed||ex)chips.push(`<span class="cr-chip warn">${changed?`已调 ${changed} 项`:'含附加'}</span>`);
        if(l.line)chips.push(`<span class="cr-chip ok">第 ${l.line} 行</span>`);
        return chips.join('');
      }
      // 上场/候场主徽标已在左上角显示；底部芯片保持轻量化排版，保留关键状态与关键帧计数。
      chips.push(`<span class="cr-chip cr-chip-state ${l.off?'muted':'ok'}">${l.off?'候场':'上场'}</span>`);
      if(l.lock)chips.push('<span class="cr-chip warn">已锁定</span>');
      if(l.hidden)chips.push('<span class="cr-chip muted">已隐藏</span>');
      if(isMissing(l))chips.push('<span class="cr-chip danger">素材缺失</span>');
      const kc=l.keys?.length||0;
      if(kc>0)chips.push(`<span class="cr-chip cr-chip-quiet">关键帧 ${kc}</span>`);
      const fx=doc().layers.filter(x=>x.type==='效果'&&x.target===l.id&&!x.hidden).length;
      if(fx)chips.push(`<span class="cr-chip">效果 ${fx}</span>`);
      if(l.parent){const p=doc().layers.find(x=>x.id===l.parent);if(p)chips.push(`<span class="cr-chip">组：${esc(p.name)}</span>`);}
      const tref=templateRefCount(l);
      if(tref>0)chips.push(`<span class="cr-chip ref" title="被 ${tref} 个模板引用，修改或删除前请留意">被 ${tref} 个模板引用</span>`);
      if(favorites.has(String(l.id)))chips.push('<span class="cr-chip fav">已收藏</span>');
      return chips.join('');
    }
    function artKey(l){return isSys(l)?`sys|${l.panel?.id||''}|${l.auto?'auto':'user'}`:`${l.type}|${l.src||''}|${label(l)}|${l.a}|${l.b}`;}
    function cardInnerHTML(l){
      const sys=isSys(l),id=l.id,n=esc(l.name);
      const art=`<div class="cr-art" data-kind="${sys?'系统':esc(l.type)}" data-builtin="${l.src==='@builtin/impact.webm'}" data-art-key="${esc(artKey(l))}">${previewHTML(l,false)}<span class="cr-kind">${sys?(l.auto?'来自剧本':'系统'):esc(l.type)}</span></div>`;
      const fav=favorites.has(String(l.id));
      const status=sys?'已启用':(l.off?'候场':'已上场');
      return `<button type="button" class="cr-card-main" data-cm="rackPick:${id}" aria-pressed="false" title="${n}">
          ${art}
          <span class="cr-status ${sys||!l.off?'on':'off'}" data-cr-status title="${sys?'系统容器持续生效':(l.off?'候场：勾选后加入演出':'已上场')}"><i></i>${status}</span>
          <strong class="cr-name">${n}</strong>
          <small class="cr-sub">${esc(label(l))}</small>
          <span class="cr-chips">${cardChips(l)}</span>
        </button>
        <div class="cr-tools">
          <button type="button" class="cr-fav" data-cm="rackFav:${id}" aria-pressed="${fav}" aria-label="${fav?'取消收藏':'收藏'} ${n}" title="收藏/置顶">${icon(fav?'star-remove':'star-add')}</button>
          ${sys?'':`<span class="cr-drag" draggable="true" data-cr-drag="${id}" role="button" tabindex="-1" aria-label="拖动 ${n} 调整顺序" title="拖动调整图层顺序">${icon('drag')}</span>`}
        </div>
        ${sys?'':`<label class="cr-flag" title="${l.off?'勾选加入演出':'取消勾选只候场，保留关键帧'}"><input type="checkbox" data-use="${id}" aria-label="${n} 上场" ${l.off?'':'checked'}></label>`}
        <button type="button" class="cr-relink" data-cm="rackRelink:${id}" title="重新定位这个容器的素材" aria-label="重新定位 ${n} 的缺失素材">${icon('folder-search')}重定位</button>`;
    }
    function syncCard(card,l){
      if(!card||!l)return;
      const sys=isSys(l),id=l.id,on=!l.off,miss=isMissing(l),fav=favorites.has(String(id));
      card.className=`cr-card${focus===id?' selected':''}${selected.has(id)?' multi':''}${sys?' is-sys':''}${(!sys&&l.off)?' off':''}${l.lock?' locked':''}${l.hidden?' hidden':''}${miss?' missing':''}${fav?' fav':''}`;
      card.dataset.kind=sys?'sys':l.type;
      if(!sys)card.dataset.on=on?'1':'0';else delete card.dataset.on;
      if(miss)card.dataset.missing='1';else delete card.dataset.missing;
      const main=card.querySelector('.cr-card-main');
      if(main){
        main.setAttribute('aria-pressed',String(focus===id||selected.has(id)));
        main.tabIndex=focus===id?0:-1;
        main.title=l.name;
        const chosen=focus===id||selected.size>1&&selected.has(id);
        main.setAttribute('aria-label',`${l.name}，${sys?'系统容器':l.type}，${sys?(label(l)):(on?'已上场':'候场')}${selected.has(id)?'，已选择':''}`);
        if(chosen&&focus!==id)main.setAttribute('aria-pressed','true');
      }
      const name=card.querySelector('.cr-name');if(name)name.textContent=l.name;
      const sub=card.querySelector('.cr-sub');if(sub)sub.textContent=label(l);
      const stat=card.querySelector('[data-cr-status]');
      if(stat){const on=sys||!l.off;stat.className=`cr-status ${on?'on':'off'}`;stat.innerHTML=`<i></i>${sys?'已启用':(on?'已上场':'候场')}`;}
      const chips=card.querySelector('.cr-chips');if(chips)chips.innerHTML=cardChips(l);
      const cb=card.querySelector('input[data-use]');
      if(cb){cb.checked=on;cb.setAttribute('aria-label',l.name+' 上场');}
      const fb=card.querySelector('.cr-fav');
      if(fb){fb.setAttribute('aria-pressed',String(fav));fb.setAttribute('aria-label',(fav?'取消收藏':'收藏')+' '+l.name);fb.title=fav?'取消收藏':'收藏/置顶';fb.innerHTML=icon(fav?'star-remove':'star-add');}
      const rel=card.querySelector('.cr-relink');if(rel)rel.hidden=!miss;
      const art=card.querySelector('.cr-art');
      if(art){
        const key=artKey(l);
        if(art.dataset.artKey!==key){
          art.dataset.artKey=key;art.dataset.thumbWatched='';art.dataset.thumbPainted='';
          art.innerHTML=previewHTML(l,false)+`<span class="cr-kind">${sys?(l.auto?'来自剧本':'系统'):esc(l.type)}</span>`;
          observeArt(art);
        }
      }
    }
    function emptyBlock(){
      const total=all().length,hasFilter=q||group!=='全部'||state!=='全部'||extra!=='全部';
      if(total||hasFilter){
        return `<div class="ui-state ui-empty cr-empty" role="status">
          <span class="ui-state-icon">${icon('search')}</span>
          <b class="ui-state-title">没有符合条件的容器</b>
          <p class="ui-state-text">当前筛选下没有结果。可以清空搜索和筛选，回到全部容器。</p>
          <div class="ui-state-actions">${btn('rackClear','清除全部筛选','refresh','primary')}</div>
        </div>`;
      }
      return `<div class="ui-state ui-empty cr-empty" role="status">
        <span class="ui-state-icon">${icon('boxes')}</span>
        <b class="ui-state-title">三步开始搭第一段演出</b>
        <p class="ui-state-text">① 选类型 → ② 选素材 → ③ 勾选「加入演出」。系统容器用于互动、声音、画面滤镜这类持续生效的设置，不占时间轴，也不随模板保存。</p>
        <ol class="cr-steps"><li>选一种容器类型，或在左侧点「添加」</li><li>指定图片/视频/文字，或挑选模板自动建好</li><li>勾选上场；到演出台精调位置和动作</li></ol>
        <div class="ui-state-actions">
          ${btn('rackAdd:角色','添加角色容器','plus','primary')}
          ${btn('rackTpl:dialog','对白场景模板','sparkle')}
          ${btn('rackTpl:fromScript','从当前剧本生成','wand')}
          ${btn('rackTpl:standing','常驻立绘模板','pin')}
          ${btn('rackTpl:battle','战斗模板','film')}
        </div>
        <p class="ui-state-hint">模板会直接创建容器并保留可撤销记录。</p>
      </div>`;
    }
    function cards(){
      const box=$('#crGrid');if(!box)return;
      if(picking){picker();return;}
      const list=matching();gridItems=list;
      let cur=list.find(l=>l.id===focus)||list[0];
      if(cur&&focus!==cur.id)focus=cur.id;
      if(!cur)focus=undefined;
      // 清理已经被删除的选中项
      const alive=new Set(all().map(l=>String(l.id)));
      for(const id of [...selected])if(!alive.has(String(id)))selected.delete(id);
      if(!selected.size&&cur)selected.add(cur.id);
      const activeEl=document.activeElement;
      const activeNode=activeEl&&activeEl.nodeType===1&&box.contains(activeEl)?activeEl:null;
      const activeCard=activeNode?activeNode.closest('[data-container]')?.dataset.container:null;
      const activeRole=activeNode?(activeNode.classList.contains('cr-card-main')?'rackPick':activeNode.dataset?.cm?activeNode.dataset.cm.split(':')[0]:''):'';
      const ids=new Set(list.map(l=>String(l.id)));
      for(const [id,el] of [...cardEls])if(!ids.has(id)){el.remove();cardEls.delete(id);}
      // 编辑容器保持纯净，只管理当前项目的容器（系统规则模板与内置示例统一放在「模板总览」）。
      const showTpl=false;
      const builtinHTML='';
      const hasTemplates=false;
      const forceTemplates=false;
      if(!list.length&&!forceTemplates){
        forgetThumbIo();box.dataset.mode='empty';
        if(!box.querySelector('.ui-empty'))box.innerHTML=emptyBlock();
        else if(box.dataset.emptyKey!==`${all().length}|${group}|${state}|${extra}|${q}`){box.innerHTML=emptyBlock();}
        box.dataset.emptyKey=`${all().length}|${group}|${state}|${extra}|${q}`;
        cardEls.clear();
      }else{
        delete box.dataset.emptyKey;
        if(box.dataset.mode==='empty'||box.querySelector('.ui-empty,.cr-empty')||!box.querySelector('.cr-cards')){tplRenderKey='';box.innerHTML=`<section class="cr-sec cr-sec-entity" data-sec="entity"><header class="cr-sec-head"><b>实体容器</b><small data-sec-note="entity"></small></header><div class="cr-cards" data-cards="entity" role="list"></div></section><section class="cr-sec cr-sec-sys" data-sec="sys"><header class="cr-sec-head"><b>系统容器</b><small data-sec-note="sys"></small></header><div class="cr-cards" data-cards="sys" role="list"></div><div class="cr-builtin" data-sec="builtin"></div></section><section class="cr-sec cr-sec-tpl" data-sec="tpl"><header class="cr-sec-head"><b>系统交互模板</b><small>悬停预览 · 点击添加或定位系统容器</small></header><div class="cr-tpl-grid" data-cards="tpl"></div></section>`;}
        box.dataset.mode='grid';
        const entBox=box.querySelector('[data-cards="entity"]'),sysBox=box.querySelector('[data-cards="sys"]');
        const entList=list.filter(l=>!isSys(l)),sysList=list.filter(isSys);
        const secEnt=box.querySelector('[data-sec="entity"]'),secSys=box.querySelector('[data-sec="sys"]'),secBuiltin=box.querySelector('[data-sec="builtin"]'),secTpl=box.querySelector('[data-sec="tpl"]');
        if(secEnt){secEnt.hidden=!entList.length;const note=secEnt.querySelector('[data-sec-note]');if(note)note.textContent=`${entList.length} 个 · 勾选上场，双击进入独立时间轴`;}
        if(secSys){
          const showSys=!!sysList.length||!!builtinHTML;
          secSys.hidden=!showSys;
          const note=secSys.querySelector('[data-sec-note]');
          if(note)note.textContent=sysList.length?`${sysList.length} 个 · 不占时间轴，写入剧本指令`:'0 个 · 系统自带演出模板在下方，不占时间轴';
        }
        const place=(l,parent)=>{const key=String(l.id);let el=cardEls.get(key);if(!el){el=document.createElement('article');el.dataset.container=key;el.setAttribute('role','listitem');el.innerHTML=cardInnerHTML(l);cardEls.set(key,el);const art=el.querySelector('.cr-art');observeArt(art);}el.querySelector('.sw-variants')?.remove();syncCard(el,l);if(parent)parent.appendChild(el);};
        for(const l of entList)place(l,entBox);
        for(const l of sysList)place(l,sysBox);
        if(secBuiltin){
          secBuiltin.hidden=!builtinHTML;
          if(builtinHTML){if(!secBuiltin.querySelector('.cr-template-card'))secBuiltin.innerHTML=builtinHTML;}
          else if(secBuiltin.innerHTML)secBuiltin.innerHTML='';
        }
        if(secTpl){
          secTpl.hidden=!showTpl;
          const tplBox=secTpl.querySelector('[data-cards="tpl"]');
          if(!showTpl){tplRenderKey='';if(tplBox&&tplBox.innerHTML)tplBox.innerHTML='';}
          else if(SP()&&RackHall){
            const panels=SP().list(),activeIds=new Set(systems.map(s=>s.panel?.id).filter(Boolean));
            const key=panels.map(p=>p.id).join('|')+'#'+[...activeIds].sort().join(',');
            if(tplBox&&tplRenderKey!==key){tplRenderKey=key;tplBox.innerHTML=panels.map(p=>RackHall.templateCardHTML(p,{esc,active:activeIds.has(p.id)})).join('');}
          }
        }
      }
      // 恢复卡片焦点（保持节点引用，不重建卡片）
      if(activeCard&&cardEls.has(String(activeCard))){
        const target=cardEls.get(String(activeCard));
        if(activeRole==='rackPick'||!activeRole)target.querySelector('.cr-card-main')?.focus({preventScroll:true});
        else target.querySelector('.cr-card-main')?.focus({preventScroll:true});
      }
      renderDetails(cur);
      decorate?.();
      chromeUI();
      // 在所有会改变卡片高度的装饰（差分条等）完成后再恢复滚动位置，避免滚动锚定跳动。
      if(gridScroll!=null&&Math.abs(box.scrollTop-gridScroll)>0.5){box.scrollTop=gridScroll;}
      if(gridScroll!=null)requestAnimationFrame(()=>{if(box.isConnected&&Math.abs(box.scrollTop-gridScroll)>0.5)box.scrollTop=gridScroll;});
      schedulePreview();
    }
    /* ---------- 右侧属性面板 ---------- */
    function sourcePalette(l){
      if(isSys(l)||['文字','音效'].includes(l.type))return '';
      const choices=sources(l.type);
      if(!choices.length)return '';
      const cur=l.src;
      return `<div class="cr-source-palette" aria-label="素材库快捷替换，可拖到其他容器卡片上">
        <div class="cr-source-head"><span>快捷素材</span><small>点击替换 · 可拖到卡片</small></div>
        <div class="cr-source-chips">${choices.slice(0,24).map(([src,name])=>`<button type="button" class="cr-src-chip ${src===cur?'on':''}" draggable="true" data-cr-src="${esc(src)}" data-cr-type="${esc(l.type)}" title="${esc(name||src)} · 拖动到其他容器卡片可替换">${esc(String(name||src).split(' · ')[0].slice(0,18))}</button>`).join('')}</div>
        ${choices.length>24?`<p class="cr-source-more">还有 ${choices.length-24} 个素材，可在上面的载体下拉框里选择。</p>`:''}
      </div>`;
    }
    function quickDetails(l,frame){
      const p=E.pose(l,frame),vid=l.type==='视频',audio=l.type==='音效';
      const lock=l.lock?'disabled':'';
      return `<section class="cr-props cr-quick">
        <div class="cr-sec-head"><h4>快捷属性 <small>第 ${frame} 帧</small></h4><small>改动会记录为关键帧</small></div>
        <div class="cr-quick-grid">
          <label class="cr-quick-field"><span>位置 X <small>px</small></span><input type="number" data-cr-quick="x" value="${Math.round(p.x)}" min="-9999" max="9999" step="1" ${lock}></label>
          <label class="cr-quick-field"><span>位置 Y <small>px</small></span><input type="number" data-cr-quick="y" value="${Math.round(p.y)}" min="-9999" max="9999" step="1" ${lock}></label>
          <label class="cr-quick-field"><span>缩放 <small>%</small></span><input type="number" data-cr-quick="s" value="${Math.round(p.s)}" min="5" max="500" step="1" ${lock}></label>
          <label class="cr-quick-field"><span>旋转 <small>°</small></span><input type="number" data-cr-quick="r" value="${Math.round(p.r*10)/10}" min="-3600" max="3600" step="1" ${lock}></label>
          <label class="cr-quick-field"><span>不透明度 <small>%</small></span><input type="number" data-cr-quick="o" value="${Math.round(p.o)}" min="0" max="100" step="1" ${lock}></label>
          ${vid?`<label class="cr-quick-field"><span>音量 <small>%</small></span><input type="number" data-cr-quick="param:volume" value="${esc(l.p?.volume??0)}" min="0" max="100" step="1" ${lock}></label>
            <label class="cr-quick-field"><span>倍速</span><input type="number" data-cr-quick="param:rate" value="${esc(l.p?.rate??1)}" min="0.25" max="4" step="0.05" ${lock}></label>
            <label class="cr-quick-field"><span>循环</span><select data-cr-quick="param:loop" ${lock}>${opts([['0','不循环'],['1','循环']],l.p?.loop??'0')}</select></label>`:''}
          ${audio?`<label class="cr-quick-field"><span>音量 <small>%</small></span><input type="number" data-cr-quick="param:volume" value="${esc(l.p?.volume??75)}" min="0" max="100" step="1" ${lock}></label>
            <label class="cr-quick-field"><span>倍速</span><input type="number" data-cr-quick="param:rate" value="${esc(l.p?.rate??1)}" min="0.25" max="4" step="0.05" ${lock}></label>
            <label class="cr-quick-field"><span>循环</span><select data-cr-quick="param:loop" ${lock}>${opts([['0','不循环'],['1','循环']],l.p?.loop??'0')}</select></label>`:''}
        </div>
        <div class="cr-layer-ops">
          <button type="button" data-cm="rackLayerUp" title="上移一层" ${lock}>${icon('arrow-up')}上移一层</button>
          <button type="button" data-cm="rackLayerDown" title="下移一层" ${lock}>${icon('arrow-down')}下移一层</button>
          <button type="button" data-cm="rackLocateFrame" title="把播放头移到容器起点">${icon('crosshair')}定位帧</button>
        </div>
      </section>`;
    }
    function details(l){
      if(!l)return `<div class="ui-state ui-empty cr-detail-empty" role="status"><span class="ui-state-icon">${icon('mouse-pointer')}</span><b class="ui-state-title">还没有选中容器</b><p class="ui-state-text">从左边添加，或点选中间任意素材卡查看属性。</p></div>`;
      if(isSys(l))return sysDetails(l);
      const choices=sources(l.type);if(!choices.some(a=>a[0]===l.src))choices.unshift([l.src,label(l)]);
      const frame=previewFrame(l),type=l.type,ref=refCount(l),miss=isMissing(l);
      return `<div class="cr-prophead"><b>容器属性</b><span class="cr-card-state" data-cr-detail-state>${l.off?'候场':'上场'} · ${type}</span><span class="grow"></span>${btn('rackDuplicate','','copy','','复制这个容器')}${btn('rackDelete','','trash','','移除容器')}</div>
        ${miss?`<div class="cr-missing-alert" role="alert">${icon('warning')}<span>素材缺失：舞台和导出里不会显示这个容器。请从电脑选择文件重新定位。</span><button type="button" class="mini" data-cm="rackRelink:${l.id}">${icon('folder-search')}重新定位</button></div>`:''}
        <div class="cr-stage-preview">
          <div class="cr-preview-head"><span>舞台即时预览</span><span class="cr-preview-meta" data-cr-preview-meta>第 ${frame} 帧${l.off?' · 候场临时显示':''}</span></div>
          <div class="cr-preview-wrap"><canvas id="crPreviewCanvas" width="1920" height="1080" aria-label="当前容器在舞台上的预览，拖动调整位置，滚轮缩放"></canvas><span class="cr-preview-hint">${l.lock?'容器已锁定，先在时间轴解锁':'拖动移动 · 滚轮缩放'}</span></div>
          <div class="cr-preview-bar"><span>${l.lock?'已锁定':'拖动调整位置 · 90% 安全区'}</span><span class="grow"></span><button type="button" class="mini" data-cm="rackLocateFrame" title="把播放头移到容器当前帧">${icon('crosshair')}同步帧</button></div>
        </div>
        <label>容器名称<input id="crName" value="${esc(l.name)}" maxlength="54" ${l.lock?'disabled':''} autocomplete="off"></label>
        <label>${type==='文字'?'文字内容':'素材载体'}${type==='文字'?`<input id="crSource" value="${esc(l.src)}" ${l.lock?'disabled':''}>`:`<select id="crSource" ${l.lock?'disabled':''}>${opts(choices,l.src)}</select>`}</label>
        ${['文字','音效'].includes(type)?'':btn('rackUpload',type==='视频'?'从电脑选择视频':'从电脑选择图片','upload','cr-load')}
        ${sourcePalette(l)}
        ${['文字','音效'].includes(type)?'':`<p class="cr-refcount" data-cr-ref>${ref?`当前素材还被另外 <b>${ref}</b> 个容器引用；替换时可选择只换当前或全部一起换`:'仅当前容器使用此素材；替换时可选择是否同步其他引用'}</p>`}
        <label class="cr-check"><input type="checkbox" data-use="${l.id}" ${l.off?'':'checked'}>加入演出</label>
        ${quickDetails(l,frame)}
        <p class="cr-keynote">${l.lock?'容器已锁定，可在时间轴解锁。':`已保留 ${l.keys?.length||0} 个关键帧；取消勾选只候场，不删除动作。`}${templateRefCount(l)?` · 被 ${templateRefCount(l)} 个模板引用`:''}</p>
        <div class="cr-detail-actions">${btn('rackNewFrom:'+l.id,'以此新建演出','plus','primary')}${l.off?'':btn('rackEdit','到演出台精调','sliders-horizontal')}</div>`;
    }
    function previewFrame(l){
      if(!l||isSys(l))return 0;
      const d=doc(),h=clamp(Math.round(Number(MW.Composer?.head)||0),0,Math.max(0,d.n-1));
      return (h>=l.a&&h<l.b)?h:clamp(l.a,0,Math.max(0,d.n-1));
    }
    /* ---------- 系统容器详情 ---------- */
    const charOptions=()=>(MW.S.summary?.characters||[]).map(c=>[c.name,c.name]).filter((o,i,a)=>a.findIndex(x=>x[0]===o[0])===i);
    function sysField(l,p){
      const v=l.p[p.key],title=` title="${esc(p.doc||'')}"`;
      let input='';
      if(p.type==='enum')input=`<select data-sys="${p.key}">${opts(p.options,v)}</select>`;
      else if(p.type==='characters')input=`<select data-sys="${p.key}">${opts([['','（自动：第一个开口的角色）'],...charOptions()],v)}</select>`;
      else if(p.type==='color')input=`<input type="color" data-sys="${p.key}" value="${esc(v)}">`;
      else if(p.type==='text')input=`<input data-sys="${p.key}" value="${esc(v)}">`;
      else input=`<input type="text" inputmode="decimal" data-scrub data-sys="${p.key}" data-step="${p.step??1}" data-precision="${String(p.step??1).includes('.')?String(p.step).split('.')[1].length:0}" min="${p.min??''}" max="${p.max??''}" step="${p.step??1}" value="${esc(v)}">`;
      const wide=p.type==='characters'||(p.doc||'').length>16?' wide':'';
      return `<label class="cr-sys-field${wide}"${title}><span>${esc(p.name)}${p.unit?` <small>${esc(p.unit)}</small>`:''}</span>${input}</label>`;
    }
    function sysMeta(l){
      const sp=SP(),changed=sp?.changedKeys?.(l.panel,l.p)||[],ex=String(l.extra||'').trim();
      const bits=[`<span class="cr-chip ${changed.length||ex?'warn':''}">${changed.length?`已调整 ${changed.length} 项`:'系统默认值'}${ex?'＋附加参数':''}</span>`];
      bits.push(`<span class="cr-chip ${l.line?'ok':'muted'}">${l.line?`绑定第 ${l.line} 行`:'尚未写入剧本'}</span>`);
      bits.push(`<span class="cr-chip">不占时间轴</span>`);
      return `<div class="cr-sys-meta">${bits.join('')}</div>`;
    }
    function sysDetails(l){
      const spec=l.panel.preview,seats=spec?(spec.host?2:spec.seats):0;
      return `<div class="cr-prophead"><b>系统容器属性</b><span class="grow"></span>${btn('rackCopy','','copy','','复制这个容器')}${btn('rackDelete','','trash','','移除容器')}</div>
        ${sysMeta(l)}
        <div class="cr-detail-actions">${btn('sysStudio:'+l.id,'独立编辑与实时预览','external','primary','在独立界面调整参数，并实时查看预览效果')}</div>
        ${spec?`<div class="cr-sys-preview"><canvas width="640" height="360" data-sys-canvas aria-label="互动座位示意预览"></canvas>
          <div class="cr-sys-speaker" role="group" aria-label="预览里让谁说话">${Array.from({length:seats},(_,i)=>`<button type="button" data-cm="sysSpeaker:${l.id}:${i}" aria-pressed="${i===previewSpeaker}" title="看${spec.host?(i===0?'主角':'来客'):'座位 '+(i+1)}说话时的样子">${i+1}</button>`).join('')}</div></div>`:''}
        <section class="cr-sys-section cr-sys-basic">
          <div class="cr-sys-section-head"><h4>基本信息</h4><small>${esc(l.panel.name||'')}</small><span class="cr-tpl-help" role="img" aria-label="${esc(l.panel.doc||'')}" title="${esc(l.panel.doc||'')}">?</span></div>
          <label class="cr-sys-name"><span>名称</span><input id="crName" value="${esc(l.name)}" maxlength="54"></label>
        </section>
        <section class="cr-sys-section">
          <div class="cr-sys-section-head"><h4>参数</h4><small>${l.panel.params.length} 项</small></div>
          <fieldset class="cr-sys-params">${l.panel.params.map(p=>sysField(l,p)).join('')}</fieldset>
        </section>
        ${l.panel.extra?`<section class="cr-sys-section cr-sys-extra">
          <div class="cr-sys-section-head"><h4>自定义附加指令</h4><small>可选</small></div>
          <label class="wide"><span>附加参数</span><input data-sys-extra value="${esc(l.extra||'')}" placeholder="例如 key=值，多个用逗号分隔" title="原样跟在系统指令后面；和系统自带参数同名时以系统参数为准"></label>
          <p class="cr-sys-hint">系统参数优先，同名的附加项会被忽略；「还原默认」不会清掉这里。</p>
        </section>`:''}
        <section class="cr-sys-section cr-sys-output">
          <div class="cr-sys-section-head"><h4>将写入的指令</h4><span class="cr-sys-state" data-sys-state></span><button type="button" class="mini" data-cm="sysCopyLine:${l.id}" title="复制将写入的指令">${icon('copy')}复制</button></div>
          <code class="cr-sys-line" data-sys-line></code>
          <p class="cr-sys-note">${l.line?`绑定第 ${l.line} 行，写入会原地替换这一行。`:'写入位置：剧本当前选中行之后。'}系统容器不占时间轴，也不随模板保存。</p>
        </section>
        <div class="cr-sys-ops">
          <button type="button" class="cr-sys-reset" data-cm="sysReset:${l.id}" title="把全部参数恢复成系统预设值">${icon('refresh')}还原默认</button>
          ${btn('sysWrite:'+l.id,l.line?`写回第 ${l.line} 行`:'写入剧本','send','primary',l.line?'原地替换剧本里的这一行':'在剧本当前选中行之后写入这一行系统指令')}
        </div>
        ${l.panel.effectId?`<p class="cr-sys-more">${btn('sysPerf:'+l.id,'到演出面板里对着舞台细调','','wand','','这一条效果在演出面板里有试看和更多参数')}</p>`:''}
        ${l.panel.group==='sound'?`<p class="cr-sys-more">${btn('sysSound:'+l.id,'打开音效魔术面板','','audio-lines','','按角色、按单句设置变声与节奏音')}</p>`:''}`;
    }
    // 参数改动后原地刷新状态、指令预览、还原按钮和示意预览，不重建整块面板（输入框不丢焦点）。
    function updateSys(l){
      if(!SP()||!l)return;
      const changed=SP().changedKeys(l.panel,l.p),ex=String(l.extra||'').trim(),box=$('#crDetails'),st=box?.querySelector('[data-sys-state]');
      if(!st)return;
      st.textContent=(changed.length?`已调整 ${changed.length} 项：${changed.map(k=>l.panel.params.find(p=>p.key===k)?.name||k).join('、')}`:'系统默认值')+(ex?'（另含自定义附加）':'');
      st.classList.toggle('adjusted',changed.length>0||!!ex);
      box.querySelector('.cr-sys-reset')?.toggleAttribute('disabled',!changed.length);
      const card=$(`[data-container="${l.id}"]`);
      if(card)syncCard(card,l);
      countsUI();
      const gen=++lineGen,code=box.querySelector('[data-sys-line]');
      Promise.resolve().then(()=>l.panel.lineOf(l.p,l.extra||'')).then(line=>{if(gen===lineGen&&code?.isConnected)code.textContent=MW.CommandZh.show(line);}).catch(()=>{});
      live?.set(l.p);
    }
    async function write(l){
      if(!l)return;
      const line=await l.panel.lineOf(l.p,l.extra||''),lines=MW.lines?MW.lines():MW.S.doc.rgl.split('\n');
      if(l.line&&MW.getLine(l.line)===l.raw){
        await MW.mutateScript(a=>{a[l.line-1]=line;return a;},`更新系统设置：${l.name}`,{select:l.line});
        l.raw=line;MW.toast(`已更新第 ${l.line} 行`,'ok');
      }else{
        let at=clamp(MW.S.selection.line||lines.length,0,lines.length);
        while(at>0&&/^(?:#e\b|<at>)/.test(lines[at-1].trim()))at--;
        await MW.mutateScript(a=>{a.splice(at,0,line);return a;},`写入系统设置：${l.name}`,{select:at+1,relocate:n=>n>at?n+1:n});
        for(const s of systems)if(s!==l&&s.line>at)s.line++;
        Object.assign(l,{line:at+1,raw:line,auto:false});
        MW.toast(`已写入第 ${at+1} 行：${l.name}`,'ok');
      }
      cards();
    }
    // 选中的剧本行本身是系统指令时，自动带进面板，可以就地调整后写回。
    async function syncBinding(){
      const gen=++bindGen,line=MW.S?.selection?.line||0;
      const before=systems.length;
      systems=systems.filter(s=>!s.auto||s.line===line);
      const raw=line&&MW.getLine?String(MW.getLine(line)||''):'';
      if(/^\s*<[^\s<#]/.test(raw)&&SP()){
        const hit=await SP().match(raw).catch(()=>null);
        if(gen!==bindGen)return;
        if(hit&&!systems.some(s=>s.panel.id===hit.panel.id&&s.line===line)){
          const made={id:SYS_ID+(++seq),type:SYS,panel:hit.panel,name:hit.panel.name,p:hit.values,extra:hit.extra||'',line,raw:hit.raw,auto:true};
          systems.push(made);focus=made.id;selected.add(made.id);
        }
      }
      if(gen===bindGen&&before!==systems.length&&$('#crGrid')){countsUI();cards();}
    }
    function picker(){
      const box=$('#crGrid');if(!box||!SP())return;
      forgetThumbIo();gridItems=[];cardEls.clear();box.dataset.mode='picker';
      const panels=SP().list(),groups=[...new Set(panels.map(p=>p.group))];
      box.innerHTML=`<div class="cr-picker"><h3><b>添加系统容器</b><small>选一个系统设置面板 · 不占时间轴</small>${btn('sysBack','返回','chevron-left')}</h3>
        ${groups.map(g=>{const meta=SP().groupOf(g);return `<section><b>${icon(meta.icon)}${esc(meta.name)}</b>${meta.doc?`<p>${esc(meta.doc)}</p>`:''}
          <div class="cr-picker-list">${panels.filter(p=>p.group===g).map(p=>btn('sysPick:'+p.id,esc(p.name),'plus','cr-add',p.doc)).join('')}</div></section>`;}).join('')}</div>`;
      $('#crDetails').innerHTML=details(null);
      decorate?.();chromeUI();
    }
    /* ---------- 舞台预览与直接拖拽 ---------- */
    function previewDoc(l,frame){
      const d=doc(),copy=structuredClone(d);
      const ids=new Set();
      let cur=copy.layers.find(x=>x.id===l.id);
      for(let i=0;i<=7&&cur;i++){
        ids.add(cur.id);cur.off=false;cur.hidden=false;
        const pid=cur.parent||cur.target;cur=pid?copy.layers.find(x=>x.id===pid):null;
      }
      return copy;
    }
    function paintStagePreview(){
      previewRaf=0;
      const cv=$('#crPreviewCanvas');if(!cv||!cv.isConnected)return;
      if(document.body.dataset.cmPage!=='rack')return;
      const l=byId(focus);if(!l||isSys(l))return;
      const frame=previewFrame(l),ctx=cv.getContext('2d');
      ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cv.width,cv.height);
      try{
        const res=E.render(ctx,previewDoc(l,frame),frame,false,'容器预览');
        ctx.setTransform(1,0,0,1,0,0);
        const accent=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||'#3b82f6';
        // 90% 安全区
        ctx.save();ctx.globalAlpha=.38;ctx.strokeStyle=accent;ctx.lineWidth=3;ctx.setLineDash([16,14]);ctx.strokeRect(192,108,1536,864);ctx.restore();
        const box=res.boxes.find(b=>b.id===l.id);
        if(box){
          ctx.save();ctx.translate(box.x,box.y);if(box.rot)ctx.rotate(box.rot);
          ctx.globalAlpha=.14;ctx.fillStyle=accent;ctx.fillRect(-box.w/2,-box.h/2,box.w,box.h);
          ctx.globalAlpha=1;ctx.strokeStyle=accent;ctx.lineWidth=6;ctx.setLineDash([]);ctx.strokeRect(-box.w/2,-box.h/2,box.w,box.h);
          const hs=16;ctx.fillStyle=accent;for(const [hx,hy] of [[-box.w/2,-box.h/2],[box.w/2,-box.h/2],[box.w/2,box.h/2],[-box.w/2,box.h/2]]){ctx.fillRect(hx-hs/2,hy-hs/2,hs,hs);}
          ctx.restore();
        }
        cv.dataset.rendered='1';cv.dataset.error='';
      }catch(err){
        cv.dataset.error=String(err?.message||err||'预览失败');
      }
    }
    function schedulePreview(){
      if(previewRaf)return;
      previewRaf=requestAnimationFrame(paintStagePreview);
    }
    function ensureKey(l,frame){
      const at=clamp(Math.round(frame),0,Math.max(0,doc().n-1));
      let k=l.keys?.find(k=>k.t===at);
      if(!k){k=E.pose(l,at);k.t=at;if((l.keys?.length||0)>=4096)throw Error('最多 4096 个关键帧');E.setKey(l,k);}
      return l.keys.find(k=>k.t===at)||k;
    }
    function findKey(l,frame){return l.keys?.find(k=>k.t===clamp(Math.round(frame),0,doc().n-1));}
    function updateQuickInputs(l,frame){
      if(!l)return;
      const p=E.pose(l,frame);
      for(const el of root.querySelectorAll('#crDetails [data-cr-quick]')){
        const key=el.dataset.crQuick;if(document.activeElement===el)continue;
        if(key==='x')el.value=Math.round(p.x);else if(key==='y')el.value=Math.round(p.y);else if(key==='s')el.value=Math.round(p.s);else if(key==='r')el.value=Math.round(p.r*10)/10;else if(key==='o')el.value=Math.round(p.o);
      }
      const meta=$('#crDetails [data-cr-preview-meta]');if(meta)meta.textContent=`第 ${previewFrame(l)} 帧${l.off?' · 候场临时显示':''}`;
    }
    function markDirtyUI(){
      const st=$('.cm-state');if(st)st.textContent='有修改';
      const u=MW.$?.('#undoBtn');if(u)u.disabled=false;
    }
    function bindPreview(l){
      const cv=$('#crPreviewCanvas');if(!cv||!l||isSys(l))return;
      pdrag=null;
      cv.addEventListener('pointerdown',e=>{
        if(e.button!==0||l.lock)return;
        const lyr=byId(focus);if(!lyr||isSys(lyr)||lyr.lock)return;
        e.preventDefault();document.activeElement?.blur?.();
        const frame=previewFrame(lyr),pose=E.pose(lyr,frame),rect=cv.getBoundingClientRect();
        pdrag={cv,id:e.pointerId,layerId:lyr.id,frame,startX:e.clientX,startY:e.clientY,x0:pose.x,y0:pose.y,moved:false,rect};
        try{cv.setPointerCapture(e.pointerId);}catch{}
        cv.classList.add('dragging');
      });
      cv.addEventListener('pointermove',e=>{
        const d=pdrag;if(!d||d.id!==e.pointerId||!d.cv.isConnected)return;
        const lyr=byId(d.layerId);if(!lyr||lyr.lock)return;
        const dx=e.clientX-d.startX,dy=e.clientY-d.startY;
        if(!d.moved&&Math.abs(dx)+Math.abs(dy)<2)return;
        const sx=1920/Math.max(1,d.rect.width),sy=1080/Math.max(1,d.rect.height);
        const nx=clamp(Math.round(d.x0+dx*sx),-9999,9999),ny=clamp(Math.round(d.y0+dy*sy),-9999,9999);
        if(!d.moved){
          d.moved=true;
          try{change(()=>{const k=ensureKey(lyr,d.frame);k.x=nx;k.y=ny;});}catch(err){MW.toast(err.message,'warn');return;}
        }else{
          const k=ensureKey(lyr,d.frame);k.x=nx;k.y=ny;markDirtyUI();
        }
        updateQuickInputs(lyr,d.frame);schedulePreview();
      });
      const end=e=>{
        const d=pdrag;if(!d||(e&&e.pointerId!=null&&d.id!==e.pointerId))return;
        pdrag=null;try{d.cv.releasePointerCapture(d.id);}catch{}d.cv.classList.remove('dragging');
        if(d.moved){cards();MW.toast('已更新位置，可撤销','ok',1600);}
      };
      cv.addEventListener('pointerup',end);cv.addEventListener('pointercancel',end);
      cv.addEventListener('wheel',e=>{
        const lyr=byId(focus);if(!lyr||isSys(lyr)||lyr.lock)return;
        e.preventDefault();const dir=e.deltaY<0?1:-1,frame=previewFrame(lyr);
        try{change(()=>{const k=ensureKey(lyr,frame);k.s=clamp(Math.round((+k.s||100)+dir*5),5,500);});}catch(err){MW.toast(err.message,'warn');return;}
        if(l.dataset){/* keep details */}updateQuickInputs(lyr,frame);schedulePreview();MW.toast(`缩放 ${Math.round(E.pose(lyr,frame).s)}%`,'ok',900);
      },{passive:false});
      cv.addEventListener('dblclick',()=>{const lyr=byId(focus);if(lyr&&!lyr.lock){const frame=previewFrame(lyr);change(()=>{const k=ensureKey(lyr,frame);k.x=960;k.y=540;});updateQuickInputs(lyr,frame);schedulePreview();cards();}});
    }
    function renderDetails(l){
      const det=$('#crDetails');if(!det)return;
      const seq=++detailsSeq,detTop=det.scrollTop||0;
      live?.stop();live=null;pdrag=null;
      det.innerHTML=details(l);
      det.dataset.id=l?String(l.id):'';
      for(const el of det.querySelectorAll('#crSource,[data-cm="rackUpload"]'))if(el)el.disabled=!!l?.lock;
      if(l&&isSys(l)){
        previewSpeaker=0;updateSys(l);
        const cv=det.querySelector('[data-sys-canvas]');
        if(cv&&l.panel.preview&&MW.InteractivePreview){live=MW.InteractivePreview.create(cv,l.panel.preview);live.set(l.p);live.start();}
      }else if(l){
        bindPreview(l);schedulePreview();
        const img=det.querySelector('.cr-art img');
        if(img)img.addEventListener('error',()=>{addMissing(l.id);syncCard($(`[data-container="${l.id}"]`),l);const alert=det.querySelector('.cr-missing-alert');if(alert)alert.hidden=false;});
      }
      if(seq!==detailsSeq)return;
      if(Math.abs(det.scrollTop-detTop)>0.5)det.scrollTop=detTop;
    }
    /* ---------- 主区域统计/批量条 ---------- */
    function countsUI(){
      const panel=$('#cmRack');if(!panel)return;
      const s=stats(),sp=SP();
      const main=panel.querySelector('[data-cr-total-main]');
      if(main)main.innerHTML=`<b>${s.active}</b> 已上场 <span> / ${s.slots} 个舞台容器</span>`;
      const sys=panel.querySelector('[data-cr-total-sys]');
      if(sys){
        sys.hidden=!sp;
        sys.innerHTML=`<b>${s.systems}</b> 系统容器 <span> / 已调整 ${s.adjusted} · 绑定 ${s.bound} 行 · 不占时间轴</span>`;
      }
      for(const el of panel.querySelectorAll('[data-cr-gcount]')){
        const k=el.dataset.crGcount;
        el.textContent=k===SYS?s.systems:k==='全部'?s.slots+s.systems:slots().filter(l=>l.type===k).length;
      }
      const go=panel.querySelector('#crGoCount');if(go){go.textContent=s.active;const goBtn=go.closest('button');if(goBtn){const lbl=`编辑时间轴 · ${s.active}`;goBtn.title=lbl;goBtn.setAttribute('aria-label',lbl);}}
    }
    function selectedLayers(){return [...selected].map(byId).filter(Boolean);}
    function chromeUI(){
      const panel=$('#cmRack');if(!panel)return;
      const list=gridItems,stage=slots();
      const cnt=panel.querySelector('#crCount');if(cnt)cnt.textContent=`当前 ${list.length} 个 / 共 ${all().length} 个`;
      const sel=selectedLayers();
      const selCount=panel.querySelector('#crSelCount');
      if(selCount)selCount.textContent=sel.length>1?`已选 ${sel.length} 项`:(sel.length?'已选 1 项 · Ctrl/Shift 可多选':'Ctrl/Shift 可多选批量操作');
      const batch=panel.querySelector('.cr-batch');
      const expandBatch=toolsOpen||sel.length>1;
      if(batch)batch.classList.toggle('is-compact',!expandBatch);
      const tbtn=panel.querySelector('[data-cm="rackToolsToggle"]');
      if(tbtn){
        tbtn.setAttribute('aria-expanded',String(expandBatch));
        tbtn.classList.toggle('on',expandBatch);
        tbtn.textContent=expandBatch?'收起工具':'批量 / 工具';
      }
      const st=sel.filter(l=>!isSys(l));
      const setDis=(cmd,cond)=>{const b=panel.querySelector(`[data-cm="${cmd}"]`);if(b)b.disabled=!cond;};
      setDis('rackBatchOn',st.length>0);setDis('rackBatchOff',st.some(l=>!l.off));
      setDis('rackBatchReplace',st.some(l=>['场景','角色','常驻立绘','视频'].includes(l.type)&&!l.lock));
      setDis('rackBatchLock',st.some(l=>!l.lock));setDis('rackBatchUnlock',st.some(l=>l.lock));
      setDis('rackBatchCopy',sel.length>0);setDis('rackBatchDelete',sel.length>0);
      setDis('rackBatchFav',sel.length>0);setDis('rackBatchRelink',st.some(isMissing));
      const miss=stage.filter(isMissing);
      const banner=panel.querySelector('#crMissingBanner');
      if(banner){
        banner.hidden=!miss.length;
        if(miss.length){
          banner.innerHTML=`${icon('warning')}<span>发现 <b>${miss.length}</b> 个容器素材缺失（可能被改名、移动或删除）。</span><span class="grow"></span><button type="button" class="mini" data-cm="rackExtra:missing">只看缺失</button><button type="button" class="mini" data-cm="rackBatchRelink">${icon('folder-search')}重新定位缺失</button>`;
        }
      }
      // 筛选控件同步
      for(const b of panel.querySelectorAll('[data-cm^="rackState:"]'))b.classList.toggle('on',b.dataset.cm.split(':')[1]===state);
      for(const b of panel.querySelectorAll('[data-cm^="rackGroup:"]'))b.classList.toggle('on',b.dataset.cm.split(':')[1]===group);
      const exSel=panel.querySelector('#crExtraFilter');if(exSel&&exSel.value!==extra)exSel.value=extra;
      const sortSel=panel.querySelector('#crSort');if(sortSel&&sortSel.value!==sort)sortSel.value=sort;
      const search=panel.querySelector('#crSearch');if(search&&search.value!==q)search.value=q;
      const dens=panel.querySelector('[data-cm="rackDensity"]');
      if(dens){dens.setAttribute('aria-pressed',String(density==='compact'));dens.textContent=density==='compact'?'紧凑列表':'大图网格';dens.title=density==='compact'?'切换为大图网格':'切换为紧凑列表';}
      const sideBtn=panel.querySelector('[data-cm="rackSideToggle"]');if(sideBtn)sideBtn.title=sideCollapsed?'展开分类栏':'收起分类栏';
      const footer=panel.querySelector('.cr-footer span');if(footer)footer.innerHTML=`${icon('check')}勾选=加入演出；取消勾选只候场，保留关键帧`;
    }
    function templatesHTML(){
      const tpls=(typeof templates==='function'?templates():templates)||[];
      const builtin=tpls.filter(t=>t&&t.builtIn).slice(0,12);
      if(!builtin.length)return '';
      return `<header class="cr-sec-head cr-templates-head"><b>${icon('sparkle')}系统内置演出模板</b><small>${builtin.length} 个 · 一键填充容器与动作</small></header>
        <div class="cr-template-list">${builtin.map(t=>`<button type="button" class="cr-template-card" data-cm="rackTplOpen:${esc(t.id)}" title="${esc(t.name)}"><b>${esc(t.name)}</b><small>${esc(cleanTplDoc(t))}</small></button>`).join('')}</div>`;
    }
    function refresh(){
      const panel=$('#cmRack');if(!panel)return;
      const activeEl=document.activeElement;
      let cap=null;
      if(activeEl&&panel.contains(activeEl)){
        if(activeEl.id)cap={id:activeEl.id,start:activeEl.selectionStart,end:activeEl.selectionEnd};
        else{
          const card=activeEl.closest('[data-container]');
          if(card)cap={card:card.dataset.container,role:activeEl.classList.contains('cr-card-main')?'rackPick':activeEl.dataset?.cm?.split(':')[0]||''};
        }
      }
      const sideScroll=$('.cr-side')?.scrollTop||0,detailsScroll=$('#crDetails')?.scrollTop||0,gridNow=$('#crGrid')?.scrollTop||0;
      gridScroll=gridNow;
      live?.stop();live=null;forgetThumbIo();cardEls.clear();tplRenderKey='';
      const list=slots(),n=active().length,ns=systems.length,sp=SP(),s=stats();
      const types=['全部',...assets,...(sp?[SYS]:[])];
      const recentList=recent.map(id=>byId(id)).filter(Boolean).slice(0,6);
      const favList=all().filter(l=>favorites.has(String(l.id))).slice(0,10);
      const extras=[[ '全部','全部状态'],['缺失素材','缺失素材'],['已锁定','已锁定'],['有特效','有特效'],['系统容器','系统容器'],['最近使用','最近使用'],['已收藏','已收藏']];
      const sorts=[['default','默认顺序'],['name','按名称'],['type','按类型'],['recent','最近使用'],['fav','收藏优先']];
      panel.dataset.density=density;
      panel.classList.toggle('side-collapsed',sideCollapsed);
      panel.style.setProperty('--cr-side-w',widths.side+'px');
      panel.style.setProperty('--cr-detail-w',widths.detail+'px');
      panel.innerHTML=`<aside class="cr-side" aria-label="容器分类">
          <div class="cr-side-head"><h2>${icon('boxes')}容器设置</h2><button type="button" class="mini cr-side-close" data-cm="rackSideToggle" title="收起分类栏" aria-label="收起分类栏">${icon('chevron-left')}</button></div>
          <div class="cr-totals-bar">
            <div class="cr-totals" data-cr-total-main><b>${n}</b> 已上场 <span> / ${list.length} 个舞台容器</span></div>
            <div class="cr-totals cr-totals-sys" data-cr-total-sys ${sp?'':'hidden'}><b>${ns}</b> 系统容器 <span> / 已调整 ${s.adjusted} · 绑定 ${s.bound} 行 · 不占时间轴</span></div>
          </div>
          <h3>按类型浏览</h3>
          <div class="cr-type-nav">${types.map(k=>{const sys=k===SYS;return `<button type="button" data-cm="rackGroup:${k}" class="${group===k?'on':''}">${icon(sys?'sliders-horizontal':ico[k]||'grid')}${k==='全部'?'全部容器':k+'容器'}<span class="grow"></span><small data-cr-gcount="${k}">${sys?ns:k==='全部'?all().length:list.filter(l=>l.type===k).length}</small></button>`;}).join('')}</div>
          ${favList.length?`<h3>${icon('star-add')}收藏容器 <small>${favorites.size}</small></h3><div class="cr-side-list">${favList.map(l=>`<button type="button" data-cm="rackReveal:${l.id}" title="${esc(l.name)}">${icon(isSys(l)?'sliders-horizontal':ico[l.type]||'box')}<span>${esc(l.name)}</span>${isSys(l)?'':`<i class="cr-dot ${l.off?'off':''}" title="${l.off?'候场':'上场'}"></i>`}</button>`).join('')}</div>`:''}
          ${recentList.length?`<h3>${icon('clock')}最近使用</h3><div class="cr-side-list">${recentList.map(l=>`<button type="button" data-cm="rackReveal:${l.id}" title="${esc(l.name)}">${icon(isSys(l)?'sliders-horizontal':ico[l.type]||'box')}<span>${esc(l.name)}</span></button>`).join('')}</div>`:''}
          <h3>快速添加</h3><div class="cr-add-grid">${assets.map(k=>btn('rackAdd:'+k,k+'容器','plus','cr-add')).join('')}${sp?btn('rackAdd:'+SYS,SYS+'容器','sliders-horizontal','cr-add','互动、声音、画面滤镜这类持续生效的系统设置'):''}</div>
          <p class="cr-side-note">舞台容器随模板保存；系统容器写入剧本指令，不占时间轴。</p>
        </aside>
        <main class="cr-main">
          <div class="cr-filter">
            <label class="cr-search">${icon('search')}<input id="crSearch" value="${esc(q)}" placeholder="搜索容器名、类型、角色、素材路径或系统指令…" aria-label="搜索容器"><kbd>/</kbd></label>
            <div class="cr-filter-row">
              <div class="cr-seg" role="group" aria-label="上场状态">${['全部','已上场','候场'].map(k=>btn('rackState:'+k,k,'',state===k?'on':'')).join('')}</div>
              <label class="cr-mini-filter"><span>筛选</span><select id="crExtraFilter" aria-label="更多筛选">${opts(extras,extra)}</select></label>
              <label class="cr-mini-filter"><span>排序</span><select id="crSort" aria-label="容器排序">${opts(sorts,sort)}</select></label>
              <span class="grow"></span>
              <button type="button" class="mini cr-tools-toggle" data-cm="rackToolsToggle" aria-expanded="false" title="展开/收起批量操作与导图/阵容/换角/补图工具">批量 / 工具</button>
              <button type="button" class="mini cr-side-toggle" data-cm="rackSideToggle" title="${sideCollapsed?'展开分类栏':'收起分类栏'}">${icon('panel-left-open')}<span>分类栏</span></button>
              <button type="button" class="mini cr-density-btn" data-cm="rackDensity" aria-pressed="${density==='compact'}">${density==='compact'?'紧凑列表':'大图网格'}</button>
            </div>
          </div>
          <div class="cr-batch is-compact" role="toolbar" aria-label="容器批量操作">
            <b id="crCount" role="status" aria-live="polite"></b>
            <span id="crSelCount" class="cr-selcount" aria-live="polite"></span>
            <span class="grow"></span>
            <button type="button" class="cr-batch-act" data-cm="rackAll">${icon('list-checks')}勾选筛选结果</button>
            <button type="button" class="cr-batch-act" data-cm="rackNone">取消勾选</button>
            <button type="button" class="cr-batch-act" data-cm="rackBatchOn">${icon('check')}上场所选</button>
            <button type="button" class="cr-batch-act" data-cm="rackBatchOff">${icon('eye-off')}候场所选</button>
            <button type="button" class="cr-batch-act" data-cm="rackBatchLock">${icon('lock')}锁定</button>
            <button type="button" class="cr-batch-act" data-cm="rackBatchUnlock">${icon('unlock')}解锁</button>
            <button type="button" class="cr-batch-act" data-cm="rackBatchReplace">${icon('upload')}替换素材</button>
            <button type="button" class="cr-batch-act" data-cm="rackBatchCopy">${icon('copy')}复制</button>
            <button type="button" class="cr-batch-act" data-cm="rackBatchDelete">${icon('trash')}删除</button>
            <button type="button" class="cr-batch-act" data-cm="rackBatchFav">${icon('star-add')}收藏</button>
            <button type="button" class="cr-batch-act" data-cm="rackNoneSelect">取消选择</button>
          </div>
          <div class="cr-missing-banner" id="crMissingBanner" hidden></div>
          <div id="swQueue" hidden></div>
          <div id="crGrid" role="list" aria-multiselectable="true" aria-label="容器列表"></div>
          <div class="cr-footer"><span>${icon('check')}勾选=加入演出；取消勾选只候场，保留关键帧</span><span class="grow"></span>${btn('rackGo',`编辑时间轴 · <b id="crGoCount">${n}</b>`,'chevron-right','primary')}</div>
        </main>
        <aside id="crDetails" aria-label="容器属性"></aside>
        <button type="button" class="cr-resizer cr-res-side" data-cr-resize="side" aria-label="拖动调整分类栏宽度" title="拖动调整分类栏宽度"></button>
        <button type="button" class="cr-resizer cr-res-detail" data-cr-resize="detail" aria-label="拖动调整属性栏宽度" title="拖动调整属性栏宽度"></button>`;
      cards();onPanel?.();countsUI();
      if(cap?.id){const el=panel.querySelector('#'+CSS.escape(cap.id));if(el){el.focus();if(cap.start!=null&&typeof el.setSelectionRange==='function'){try{el.setSelectionRange(cap.start,cap.end);}catch{}}}}
      else if(cap?.card){const card=cardEls.get(String(cap.card));if(card){if(cap.role==='rackPick')card.querySelector('.cr-card-main')?.focus({preventScroll:true});else card.querySelector(`[data-cm^="${cap.role}:"]`)?.focus({preventScroll:true});}}
      const side=$('.cr-side');if(side)side.scrollTop=sideScroll;
      const det=$('#crDetails');if(det)det.scrollTop=detailsScroll;
      syncBinding();
    }
    function reset(id,keepGroup=false){
      const keepScroll=$('#crGrid')?.scrollTop??gridScroll??0;
      focus=id;q='';if(!keepGroup)group='全部';state='全部';extra='全部';gridScroll=keepScroll;picking=null;selected=new Set();if(id!=null)selected.add(id);
      missing.clear();dragCtx=null;pdrag=null;savePrefs();
    }
    /* ---------- 系统容器复制/写回操作 ---------- */
    async function copyLine(l){
      if(!l||!isSys(l))return;
      try{
        const line=await l.panel.lineOf(l.p,l.extra||''),text=MW.CommandZh.show(line);
        if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);
        else throw Error('当前环境不支持剪贴板');
        MW.toast('已复制指令，可粘贴到剧本行','ok',1800);
      }catch(err){MW.toast('复制失败：'+(err?.message||err),'warn',3000);}
    }
    /* ---------- 替换素材（共享引用询问） ---------- */
    async function applySource(l,src,opt={}){
      if(!l||isSys(l)||l.lock||l.type==='文字')return false;
      src=String(src||'');if(!src||src===l.src)return false;
      if(!sources(l.type).some(x=>x[0]===src)&&!src.startsWith('@texture/')&&!src.startsWith('@video/')){
        // 仍允许文档里已有的来源（例如刚上传但尚未刷新 source 列表）
      }
      const same=slots().filter(x=>x!==l&&x.type===l.type&&x.src===l.src);
      let allRefs=false;
      if(same.length&&opt.ask!==false){
        allRefs=await MW.native.confirm(`素材「${label(l)}」还被另外 ${same.length} 个同类型容器引用。\n确定：一起替换全部 ${same.length+1} 个容器；取消：只替换当前这个。`,'替换素材');
      }
      change(()=>{
        for(const x of (allRefs?[l,...same]:[l])){
          if(x.extra)delete x.extra.素材绑定;
          x.src=src;x.sourceName='';x.dy=0;clearMissing(x.id);
        }
      });
      if(l.type==='文字'){/* not used */}
      touchRecent(l);used?.(l);
      MW.toast(allRefs?`已把 ${same.length+1} 个容器替换为同一素材（可撤销）`:'已替换当前容器素材（可撤销）','ok',2200);
      countsUI();cards();
      return true;
    }
    async function replaceWithFiles(targets,files){
      const list=[...files];if(!list.length||!targets.length)return;
      const imgs=/\.(png|jpe?g|webp|bmp|gif)$/i,vids=/\.(mp4|webm|mov|mkv)$/i;
      const pairs=[];const skipped=[];
      let fi=0;
      for(const l of targets){
        if(isSys(l)||!l||l.lock||!['场景','角色','常驻立绘','视频'].includes(l.type)){continue;}
        const wantVideo=l.type==='视频';
        let found=-1;
        for(let i=fi;i<list.length;i++){const f=list[i];if(wantVideo?vids.test(f.name):imgs.test(f.name)){found=i;break;}}
        if(found<0){skipped.push(l.name);continue;}
        const file=list[found];list.splice(found,1);fi=0;pairs.push({l,file});
      }
      if(!pairs.length){MW.toast('没有可用的匹配文件（图片容器需要图片，视频容器需要视频）','warn',3000);return;}
      const host=$('#crMissingBanner');let cancelled=false,bar=null;
      if(host&&UI()){
        host.hidden=false;const wrap=document.createElement('div');wrap.className='cr-progress';
        wrap.innerHTML=UI().progressHTML({label:'正在读取素材 0 / '+pairs.length,value:0,cancel:true});
        bar=wrap.querySelector('.ui-progress');host.appendChild(wrap);
        wrap.querySelector('[data-ui-cancel]')?.addEventListener('click',()=>{cancelled=true;});
        host.querySelector('[data-cm="rackBatchRelink"]')?.setAttribute('disabled','');
      }
      const done=[];
      try{
        for(const [i,p] of pairs.entries()){
          if(cancelled)break;
          if(UI()&&bar)UI().setProgress(bar,{label:`正在读取素材 ${i+1} / ${pairs.length}：${p.file.name}`,value:Math.round(i/Math.max(1,pairs.length)*100)});
          try{
            const path=await MW.Casting.store(p.file,p.l.type==='视频');
            if(doc().layers.includes(p.l))done.push({l:p.l,path,file:p.file});
          }catch(err){MW.toast(`「${p.l.name}」读取失败：${err.message}`, 'warn', 3600);}
        }
        if(done.length){
          change(()=>{for(const x of done){if(x.l.extra)delete x.l.extra.素材绑定;x.l.src=x.path;x.l.sourceName=x.file.name;x.l.dy=0;clearMissing(x.l.id);}});
          used?.(done[0].l);
          MW.toast(cancelled?`已替换 ${done.length} 个，剩余已取消`:`已替换 ${done.length} 个容器素材（可撤销）`,'ok',2400);
          countsUI();cards();
        }
      }finally{
        if(UI()&&bar)UI().setProgress(bar,{label:cancelled?'已取消':'完成',value:100});
        bar?.closest('.cr-progress')?.remove();
        if(host)host.querySelector('[data-cm="rackBatchRelink"]')?.removeAttribute('disabled');
      }
      if(skipped.length)MW.toast(`有 ${skipped.length} 个容器没有匹配到文件：${skipped.slice(0,3).join('、')}`, 'warn', 3200);
    }
    /* ---------- 拖拽排序与素材箱拖入 ---------- */
    function reorderLayer(dragId,targetId){
      const a=byId(dragId),b=byId(targetId);if(!a||!b||a===b||isSys(a)||isSys(b))return;
      const d=doc(),ai=d.layers.indexOf(a),bi=d.layers.indexOf(b);if(ai<0||bi<0)return;
      change(()=>{
        d.layers.splice(ai,1);
        const ni=d.layers.indexOf(b);
        d.layers.splice(bi>ai?ni+1:ni,0,a);
      });
      countsUI();cards();MW.toast('已调整图层顺序（可撤销）','ok',1800);
    }
    function assetPickFromDrop(e){
      try{
        const raw=e.dataTransfer?.getData(ASSET_MIME);if(raw)return JSON.parse(raw);
      }catch{}
      return MW.S?.ui?.dragAsset||null;
    }
    function pickSrcForLayer(l,pick){
      if(!l||isSys(l)||!pick)return '';
      if(pick.kind==='video'&&l.type==='视频')return pick.path||pick.name||'';
      if(pick.kind==='bg'&&l.type==='场景')return pick.name||'';
      if(pick.kind==='sfx'&&l.type==='音效')return pick.name||'';
      if(pick.kind==='cast'&&['角色','常驻立绘'].includes(l.type)){
        const info=MW.charInfo?.(pick.name,pick.subtype);
        const src=pick.animation||info?.animation;
        return src&&src!=='NA'?src:'';
      }
      return '';
    }
    function onAssetDragOver(e){
      if(dragCtx?.kind==='card'||dragCtx?.kind==='source'||e.dataTransfer?.types?.includes(ASSET_MIME)||MW.S?.ui?.dragAsset){
        if(!e.target.closest?.('#crGrid'))return;
        e.preventDefault();
        try{e.dataTransfer.dropEffect=dragCtx?.kind==='card'?'move':'copy';}catch{}
        const card=e.target.closest('[data-container]');
        for(const el of root.querySelectorAll('#crGrid .cr-card.drop-target'))if(el!==card)el.classList.remove('drop-target');
        if(card)card.classList.add('drop-target');
      }
    }
    function clearDrop(){
      dragCtx=null;
      for(const el of root.querySelectorAll('#crGrid .cr-card.drop-target,#crGrid .cr-card.dragging'))el.classList.remove('drop-target','dragging');
    }
    async function onAssetDrop(e){
      if(!e.target.closest?.('#crGrid'))return;
      const card=e.target.closest('[data-container]');
      const target=card?byId(card.dataset.container):null;
      const ctx=dragCtx;
      clearDrop();
      if(ctx?.kind==='card'){
        if(!target||target.id===ctx.id)return;
        reorderLayer(ctx.id,target.id);return;
      }
      if(ctx?.kind==='source'){
        if(!target||target.type!==ctx.type){MW.toast('类型不匹配：只能拖到同类型容器卡片上','warn',2400);return;}
        await applySource(target,ctx.src);return;
      }
      const pick=assetPickFromDrop(e);
      if(!pick)return;
      if(!target){MW.toast('请把素材拖到具体容器卡片上','warn',2200);return;}
      if(target.lock){MW.toast('容器已锁定，先在时间轴解锁','warn',2200);return;}
      const src=pickSrcForLayer(target,pick);
      if(!src){MW.toast(`类型不匹配：「${pick.kind||'素材'}」不能替换 ${target.type} 容器`,'warn',2600);return;}
      await applySource(target,src);
    }
    /* ---------- 键盘/焦点工具 ---------- */
    function focusSearch(){const el=$('#crSearch');if(el){el.focus();el.select?.();}}
    function clearFilters(){
      q='';group=state='全部';extra='全部';gridScroll=0;picking=null;selected=new Set();
      if(focus&&byId(focus))selected.add(focus);
      savePrefs();countsUI();cards();
    }
    function navKey(key){
      if(picking){if(key==='escape'){picking=null;cards();}return;}
      const list=gridItems;if(!list.length)return;
      let idx=list.findIndex(l=>l.id===focus);if(idx<0)idx=0;
      if(key==='home')idx=0;
      else if(key==='end')idx=list.length-1;
      else if(key==='arrowleft'||key==='arrowright')idx=clamp(idx+(key==='arrowright'?1:-1),0,list.length-1);
      else if(key==='arrowup'||key==='arrowdown'){
        const box=$('#crGrid'),grid=box?.querySelector('.cr-cards');let cols=1;
        if(grid&&getComputedStyle(grid).display.includes('grid')){
          const colsRaw=getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean);
          cols=Math.max(1,colsRaw.length);
        }
        idx=clamp(idx+(key==='arrowdown'?cols:-cols),0,list.length-1);
      }
      const l=list[idx];if(!l)return;
      focus=l.id;selected=new Set([l.id]);touchRecent(l);
      countsUI();cards();
      const card=cardEls.get(String(l.id));
      if(card)card.querySelector('.cr-card-main')?.focus({preventScroll:true});
      card?.scrollIntoView({block:'nearest'});
    }
    function keyAction(k){
      const l=byId(focus);
      if(k===' '){if(l&&!isSys(l)&&!l.lock){change(()=>{l.off=!l.off;});if(!l.off)used?.(l);countsUI();cards();}return true;}
      if(k==='enter'){
        if(l&&isSys(l))command('sysWrite',l.id).catch(err=>MW.toast(err.message,'warn'));
        else if(l&&!l.off){open('edit',l.id);select(l);}
        else if(l){open('edit',l.id);select(l);}
        return true;
      }
      if(k==='delete'){command('rackBatchDelete').catch(err=>MW.toast(err.message,'warn'));return true;}
      return false;
    }
    /* ---------- 命令处理 ---------- */
    async function command(cmd,arg){
      const l=all().find(l=>l.id===focus);
      gridScroll=$('#crGrid')?.scrollTop||0;
      switch(cmd){
        case 'rackPick':focus=+arg;selected=new Set([focus]);{const p=byId(arg);if(p)touchRecent(p);}return cards();
        case 'rackGroup':group=arg;gridScroll=0;picking=null;selected=new Set();savePrefs();cards();syncBinding();return;
        case 'rackState':state=arg;gridScroll=0;selected=new Set();savePrefs();cards();syncBinding();return;
        case 'rackExtra':extra=arg;gridScroll=0;picking=null;selected=new Set();savePrefs();cards();syncBinding();return;
        case 'rackSort':sort=arg;savePrefs();cards();return;
        case 'rackClear':clearFilters();return;
        case 'rackReveal':{
          const id=+arg;if(!byId(id))return;
          q='';group='全部';state='全部';extra='全部';focus=id;selected=new Set([id]);gridScroll=0;picking=null;touchRecent(byId(id));savePrefs();cards();
          cardEls.get(String(id))?.scrollIntoView({block:'nearest'});return;
        }
        case 'rackFav':{
          const id=+arg,f=byId(id);if(!f)return;
          const on=toggleFavorite(f);savePrefs();MW.toast(on?`已收藏「${f.name}」`:`已取消收藏「${f.name}」`,'ok',1500);
          if(extra==='已收藏'&&!on){countsUI();cards();}else{countsUI();cards();}return;
        }
        case 'rackDensity':density=density==='compact'?'comfortable':'compact';savePrefs();panelDensity();return;
        case 'rackToolsToggle':toolsOpen=!toolsOpen;chromeUI();return;
        case 'rackSideToggle':{
          const panel=$('#cmRack');if(!panel)return;
          if(window.matchMedia?.('(max-width: 1100px)').matches){
            panel.classList.toggle('side-open');
          }else{
            sideCollapsed=!sideCollapsed;panel.classList.toggle('side-collapsed',sideCollapsed);savePrefs();
          }
          chromeUI();return;
        }
        case 'rackNoneSelect':selected=new Set();cards();return;
        case 'rackAdd':{
          if(arg===SYS){picking='all';cards();return;}
          const made=add(arg);reset(made.id);countsUI();cards();return;
        }
        case 'rackTplOpen':{
          const tpl=((typeof templates==='function'?templates():templates)||[]).find(t=>t.id===arg);
          if(tpl&&typeof useTemplate==='function')useTemplate(tpl);
          return;
        }
        case 'rackTpl':{
          if(!args?.template)return;
          const n=args.template(arg);
          if(n<0)return;
          if(n){markDirtyUI();reset(undefined);const made=slots().at(-1);if(made){focus=made.id;selected=new Set([focus]);}countsUI();cards();MW.toast(`已添加模板容器（${n} 个），可撤销`,'ok',2200);}
          else MW.toast('模板需要的内容已经存在，没有重复添加','ok',1800);
          return;
        }
        case 'rackAll':case 'rackNone':{
          const members=matching().filter(l=>!isSys(l));if(!members.length)return;
          change(()=>members.forEach(l=>l.off=cmd==='rackNone'));
          if(cmd==='rackAll')members.forEach(used);
          MW.toast(cmd==='rackAll'?`已上场 ${members.length} 个容器（可撤销）`:`已移回候场 ${members.length} 个容器，动作保留（可撤销）`,'ok',2000);
          countsUI();cards();return;
        }
        case 'rackToggle':if(l&&!isSys(l)&&!l.lock){change(()=>{l.off=!l.off;});if(!l.off)used?.(l);countsUI();cards();}return;
        case 'rackUpload':if(l&&!isSys(l)&&!l.lock)upload(l);return;
        case 'rackRelink':if(l&&!isSys(l)&&!l.lock){addMissing(l.id);upload(l);}return;
        case 'rackDuplicate':{
          if(!l)return;
          if(isSys(l)){const copy={...l,p:{...l.p},id:SYS_ID+(++seq),name:l.name+' 副本',line:0,raw:'',auto:false};systems.push(copy);focus=copy.id;selected=new Set([copy.id]);countsUI();cards();return;}
          const c=clone(l);reset(c.id);countsUI();cards();return;
        }
        case 'rackCopy':return command('rackDuplicate',arg);
        case 'rackDelete':{
          if(!l)return;
          if(isSys(l)){
            if(!await MW.native.confirm(`移除系统设置「${l.name}」？已写入剧本的那一行不会受影响。`,'移除系统容器'))return;
            systems=systems.filter(x=>x!==l);
          }else{
            if(l.lock){MW.toast('容器已锁定，请先解锁再删除','warn',2400);return;}
            if(!await MW.native.confirm(`从模板中删除「${l.name}」、它的关键帧和关联效果？只想暂时不用，请取消勾选。`,'删除模板'))return;
            remove(l);
          }
          selected.delete(l.id);focus=undefined;
          const left=matching();if(left.length){focus=left[0].id;selected.add(focus);}
          MW.toast('已删除容器','ok',2000);countsUI();cards();return;
        }
        case 'rackEdit':if(l&&!isSys(l)){if(l.off){MW.toast('这个容器正在候场，先勾选上场再精调','warn',2200);return;}open('edit',l.id);select(l);}return;
        case 'rackNewFrom':{const t=doc().layers.find(x=>x.id===+arg)||l;if(t&&!isSys(t)&&typeof newFromContainer==='function')newFromContainer(t);return;}
        case 'rackGo':{const go=active().includes(byId(focus))?byId(focus):(active().find(x=>x.type==='角色')||active().at(-1));open('edit',go?.id);return;}
        case 'rackLocateFrame':{
          if(l&&!isSys(l)){const at=previewFrame(l);if(typeof args?.seek==='function')args.seek(at);MW.toast(`已把播放头移到第 ${at} 帧`,'ok',1400);}
          return;
        }
        case 'rackLayerUp':case 'rackLayerDown':{
          if(!l||isSys(l)||l.lock)return;
          const d=doc(),i=d.layers.indexOf(l),j=clamp(i+(cmd==='rackLayerUp'?-1:1),0,d.layers.length-1);
          if(i===j)return;change(()=>{d.layers.splice(i,1);d.layers.splice(j,0,l);});cards();MW.toast('已调整层级（可撤销）','ok',1400);return;
        }
        /* ---- 多选批量（单撤销点） ---- */
        case 'rackBatchOn':case 'rackBatchOff':{
          const sel=selectedLayers().filter(l=>!isSys(l));if(!sel.length)return;
          const toOff=cmd==='rackBatchOff';
          change(()=>sel.forEach(l=>l.off=toOff));
          if(!toOff)sel.forEach(l=>used?.(l));
          MW.toast(toOff?`已把 ${sel.length} 个容器移回候场，关键帧保留`:`已让 ${sel.length} 个容器上场`,'ok',2000);
          countsUI();cards();return;
        }
        case 'rackBatchLock':case 'rackBatchUnlock':{
          const sel=selectedLayers().filter(l=>!isSys(l));if(!sel.length)return;
          const lock=cmd==='rackBatchLock';
          const list=sel.filter(l=>!!l.lock!==lock);if(!list.length)return;
          change(()=>list.forEach(l=>{l.lock=lock;}));
          MW.toast(lock?`已锁定 ${list.length} 个容器`:`已解锁 ${list.length} 个容器`,'ok',1800);
          countsUI();cards();return;
        }
        case 'rackBatchCopy':{
          const sel=selectedLayers();if(!sel.length)return;
          const created=[];
          change(()=>{
            const originals=sel.filter(l=>!isSys(l));
            for(const x of originals)created.push(E.duplicate(doc(),x,!!x.off));
          });
          if(created.length){focus=created.at(-1).id;selected=new Set(created.map(c=>c.id));}
          MW.toast(created.length?`已复制 ${created.length} 个容器（可撤销）`:'系统容器不能复制，请用单个复制','ok',2000);
          countsUI();cards();return;
        }
        case 'rackBatchDelete':{
          const sel=selectedLayers();if(!sel.length)return;
          const stageSel=sel.filter(l=>!isSys(l)),sysSel=sel.filter(isSys);
          const locked=stageSel.filter(l=>l.lock);if(locked.length){MW.toast(`「${locked[0].name}」已锁定，请先解锁再删除`,'warn',2600);return;}
          const msg=`删除选中的 ${sel.length} 个容器？${stageSel.length?`舞台容器的关键帧和关联效果会一起移除；`:''}${sysSel.length?`${sysSel.length} 个系统容器只是移出面板，不影响已写入剧本的行；`:''}只想暂时不用可以取消勾选。`;
          if(!await MW.native.confirm(msg,'删除容器'))return;
          if(stageSel.length){
            change(()=>{
              const d=doc(),ids=new Set(stageSel.map(l=>l.id));
              d.layers=d.layers.filter(x=>!ids.has(x.id)&&!ids.has(x.target));
            });
          }
          if(sysSel.length)systems=systems.filter(s=>!sysSel.includes(s));
          for(const x of sel)selected.delete(x.id);
          focus=undefined;const left=matching();if(left.length){focus=left[0].id;selected.add(focus);}
          MW.toast(`已删除 ${sel.length} 个容器${stageSel.length?'（可撤销）':''}`,'ok',2200);
          countsUI();cards();return;
        }
        case 'rackBatchReplace':case 'rackBatchRelink':{
          const sel=selectedLayers().filter(l=>!isSys(l)&&!l.lock&&['场景','角色','常驻立绘','视频'].includes(l.type));
          if(!sel.length){MW.toast('先选择未锁定的图片/视频容器','warn',2200);return;}
          const input=document.createElement('input');input.type='file';input.multiple=true;
          const video=sel.every(l=>l.type==='视频');
          input.accept=video?'video/mp4,video/webm,.mov,.mkv':'image/png,image/jpeg,image/webp';
          input.onchange=()=>replaceWithFiles(sel,[...input.files]).catch(err=>MW.toast(err.message,'warn'));
          input.click();return;
        }
        case 'rackBatchFav':{
          const sel=selectedLayers();if(!sel.length)return;
          const allFav=sel.every(l=>favorites.has(String(l.id)));
          for(const x of sel){const key=String(x.id);if(allFav)favorites.delete(key);else favorites.add(key);}
          savePrefs();MW.toast(allFav?`已取消收藏 ${sel.length} 个`:`已收藏 ${sel.length} 个`,'ok',1600);countsUI();cards();return;
        }
        /* ---- 系统容器 ---- */
        case 'sysTemplate':{
          const panel=SP()?.get(arg);if(!panel)return;
          let made=systems.find(s=>s.panel?.id===panel.id);
          if(!made){made={id:SYS_ID+(++seq),type:SYS,panel,name:panel.name,p:SP().defaultsOf(panel),extra:'',line:0,raw:'',auto:false};systems.push(made);MW.toast(`已添加「${panel.name}」，调整后点「写入剧本」`,'ok',2200);}
          reset(made.id,true);countsUI();cards();
          openStudio(made);
          return;
        }
        case 'sysStudio':{
          const s=find(arg)||systems.find(x=>x.id===focus);if(s)openStudio(s);return;
        }
        case 'sysStudioClose':{
          if(sysStudio)sysStudio.close();return;
        }
        case 'sysBack':picking=null;cards();return;
        case 'sysPick':{
          const panel=SP()?.get(arg);if(!panel)return;
          const made={id:SYS_ID+(++seq),type:SYS,panel,name:panel.name,p:SP().defaultsOf(panel),extra:'',line:0,raw:'',auto:false};
          systems.push(made);reset(made.id,true);countsUI();cards();MW.toast(`已添加「${panel.name}」，调整后点「写入剧本」`,'ok',2200);return;
        }
        case 'sysReset':{
          const s=find(arg);
          if(s){
            s.p=SP().defaultsOf(s.panel,s.p);
            for(const p of s.panel.params){
              const field=$(`#crDetails [data-sys="${p.key}"]`);
              if(field&&s.p[p.key]!=null)field.value=String(s.p[p.key]);
            }
            updateSys(s);MW.toast('已恢复系统预设值','ok',1600);
          }
          return;
        }
        case 'sysWrite':return write(find(arg));
        case 'sysCopyLine':return copyLine(find(arg));
        case 'sysSpeaker':{
          const [id,seat]=String(arg).split(':');
          if(live&&isSys(l)&&String(l.id)===id&&+seat>=0){
            previewSpeaker=+seat;live.jump(previewSpeaker);
            for(const b of root.querySelectorAll('#crDetails [data-cm^="sysSpeaker:"]'))b.setAttribute('aria-pressed',String(+b.dataset.cm.split(':')[2]===previewSpeaker));
          }
          return;
        }
        case 'sysPerf':{const s=find(arg);if(s?.line)MW.Perf.editLine(s.line);return;}
        case 'sysSound':MW.SoundStudio.open();return;
      }
    }
    function panelDensity(){
      const panel=$('#cmRack');if(!panel)return;
      panel.dataset.density=density;
      const dens=panel.querySelector('[data-cm="rackDensity"]');
      if(dens){dens.setAttribute('aria-pressed',String(density==='compact'));dens.textContent=density==='compact'?'紧凑列表':'大图网格';}
    }
    /* ---------- 事件委托 ---------- */
    root.addEventListener('contextmenu',e=>{
      if(!e.target.closest('#cmRack')||e.target.closest('input,textarea,select,[contenteditable="true"]'))return;
      e.preventDefault();e.stopPropagation();
      const card=e.target.closest('[data-container]'),item=card&&all().find(l=>l.id===+card.dataset.container);
      if(item){focus=item.id;selected=new Set([item.id]);cards();}
      const call=(cmd,arg)=>()=>{if(item&&!all().some(l=>l.id===item.id))return;focus=item?.id;Promise.resolve(command(cmd,arg)).catch(err=>MW.toast(err.message,'warn'));};
      const own=item&&isSys(item)?[
        {label:'写入剧本…',icon:'send',action:call('sysWrite:'+item.id)},
        {label:'复制容器',icon:'copy',action:call('rackCopy')},
        {label:favorites.has(String(item.id))?'取消收藏':'收藏容器',icon:'star-add',action:call('rackFav:'+item.id)},
        {label:'移除容器…',icon:'trash',danger:true,action:call('rackDelete')},{sep:true}
      ]:item?[
        {label:'编辑时间轴',icon:'chevron-right',disabled:!!item.off,action:call('rackEdit')},
        {label:item.off?'上场':'移到候场',icon:'check',disabled:!!item.lock,action:call('rackToggle')},
        {label:'复制容器',icon:'copy',action:call('rackDuplicate')},
        {label:'替换素材…',icon:'upload',disabled:!!item.lock,action:call('rackUpload')},
        {label:favorites.has(String(item.id))?'取消收藏':'收藏容器',icon:'star-add',action:call('rackFav:'+item.id)},
        {label:'删除容器…',icon:'trash',danger:true,disabled:!!item.lock,action:call('rackDelete')},{sep:true}
      ]:[];
      own.push(...assets.map(type=>({label:'添加'+type+'容器',icon:'plus',action:call('rackAdd',type)})));
      if(MW.SystemPanels)own.push({label:'添加'+SYS+'容器',icon:'sliders-horizontal',action:call('rackAdd',SYS)});
      own.push({sep:true},{label:'撤销',icon:'undo',disabled:!MW.Composer.canUndo,action:()=>MW.Composer.undo()},
        {label:'重做',icon:'redo',disabled:!MW.Composer.canRedo,action:()=>MW.Composer.redo()});
      MW.showContext(e.clientX,e.clientY,own);
    });
    root.addEventListener('click',e=>{
      if(document.body.dataset.cmPage!=='rack')return;
      if(!e.target.closest('#cmRack'))return;
      // 卡片 Ctrl/Meta/Shift 多选（先于 composer 的委托）
      const main=e.target.closest('.cr-card-main');
      if(main&&(e.ctrlKey||e.metaKey||e.shiftKey)){
        e.preventDefault();e.stopImmediatePropagation();
        const card=main.closest('[data-container]'),id=+card.dataset.container;if(!byId(id))return;
        if(e.shiftKey){
          const list=gridItems,ai=list.findIndex(l=>l.id===focus),bi=list.findIndex(l=>l.id===id);
          if(ai>=0&&bi>=0){for(let i=Math.min(ai,bi);i<=Math.max(ai,bi);i++)selected.add(list[i].id);}
          else selected.add(id);
          focus=id;
        }else{
          if(selected.has(id)&&selected.size>1)selected.delete(id);
          else{selected.add(id);focus=id;}
          if(focus===id&&selected.has(id)){/* keep */}else if(!selected.size)focus=id;
        }
        cards();return;
      }
      // 快捷素材芯片：点击替换
      const chip=e.target.closest('.cr-src-chip');
      if(chip){
        e.preventDefault();e.stopPropagation();
        const l=byId(focus);if(l)applySource(l,chip.dataset.crSrc).catch(err=>MW.toast(err.message,'warn'));
        return;
      }
    },true);
    root.addEventListener('scrubstart',e=>{
      if(document.body.dataset.cmPage!=='rack')return;
      const el=e.target,tag=(el.tagName||'').toLowerCase();
      if(!el.closest||!el.closest('#cmRack')||tag!=='input')return;
      const field=el.dataset?.sys;if(!field)return;
      const l=find(focus),param=l?.panel?.params?.find(p=>p.key===field);
      if(!l||param?.type!=='number'||sysScrub)return;
      sysScrub=el;change(()=>{});gridScroll=$('#crGrid')?.scrollTop||0;
    });
    root.addEventListener('scrubpreview',e=>{
      if(document.body.dataset.cmPage!=='rack')return;
      const el=e.target;if(!el.dataset?.sys)return;
      const l=find(focus);if(!l||!isSys(l))return;
      const field=el.dataset.sys,param=l.panel.params.find(p=>p.key===field);if(param?.type!=='number')return;
      const value=String(clamp(+e.detail?.value||0,param.min??-Infinity,param.max??Infinity));
      l.p[field]=value;if(el.value!==value&&document.activeElement!==el)el.value=value;
      try{const prev={...l.p};const casc=l.panel.cascade?.(l.p,field,prev);if(casc)for(const [k,v] of Object.entries(casc)){l.p[k]=String(v);const f=$(`#crDetails [data-sys="${k}"]`);if(f)f.value=String(v);}}catch(_){}
      updateSys(l);markDirtyUI();
    });
    root.addEventListener('scrubdone',()=>{if(sysScrub)sysScrub=null;});
    // 用户滚动容器网格时持续记住视口位置；点击其它容器/切换选中不得把网格强制拉回顶部。
    root.addEventListener('scroll',e=>{if(e.target?.id==='crGrid'&&document.body.dataset.cmPage==='rack')gridScroll=e.target.scrollTop;},true);
    root.addEventListener('input',e=>{
      const el=e.target;
      if(document.body.dataset.cmPage!=='rack')return;
      if(el.id==='crSearch'){q=el.value;gridScroll=0;picking=null;selected=new Set();savePrefs();cards();return;}
      if(el.dataset?.sys&&el.type==='color'){const l=find(focus);if(l){l.p[el.dataset.sys]=el.value;updateSys(l);}}
    });
    root.addEventListener('change',async e=>{
      const el=e.target;if(!el.closest('#cmRack'))return;
      if(el.id==='crExtraFilter'){extra=el.value;picking=null;selected=new Set();gridScroll=0;savePrefs();cards();return;}
      if(el.id==='crSort'){sort=el.value;savePrefs();cards();return;}
      const l=all().find(x=>x.id===(el.dataset.use?+el.dataset.use:(el.dataset.crQuick?focus:focus)));if(!l)return;
      gridScroll=$('#crGrid')?.scrollTop||0;
      if(el.dataset.use){focus=l.id;if(selected.size>1)selected.add(l.id);change(()=>{l.off=!el.checked;});if(el.checked)used?.(l);countsUI();cards();return;}
      if(el.hasAttribute('data-sys-extra')&&isSys(l)){
        l.extra=el.value.trim();updateSys(l);return;
      }
      if(el.dataset.sys){
        const param=l.panel.params.find(p=>p.key===el.dataset.sys);
        if(param?.type==='number'){
          const parsed=Scrub?Scrub.parseNumber(el.value,el,Number(l.p[el.dataset.sys])||0):el.value;
          el.value=String(parsed);
          if(UI()){
            const res=UI().validate(el,{label:param.name||'参数',number:true,min:param.min??null,max:param.max??null,unit:param.unit||''});
            if(!res.ok){MW.toast(res.message,'warn',2600);el.value=String(l.p[el.dataset.sys]??'');return;}
          }
        }
        const value=param?.type==='number'?String(clamp(+el.value||0,param.min??-Infinity,param.max??Infinity)):el.value;
        const prev={...l.p};l.p[el.dataset.sys]=value;
        const casc=l.panel.cascade?.(l.p,el.dataset.sys,prev);
        if(casc)for(const [k,v] of Object.entries(casc)){l.p[k]=String(v);const field=$(`#crDetails [data-sys="${k}"]`);if(field)field.value=String(v);}
        updateSys(l);return;
      }
      if(el.id==='crName'&&!l.lock){
        const name=el.value.trim()||l.type+'容器';el.value=name;
        if(l.name!==name)change(()=>{l.name=name;});
        const card=$(`[data-container="${l.id}"]`);if(card)syncCard(card,l);
        return;
      }
      if(el.id==='crSource'&&!l.lock){
        if(l.type==='文字'){
          const src=el.value;if(src===l.src)return;
          change(()=>{if(l.extra)delete l.extra.素材绑定;l.src=src;l.sourceName='';l.dy=0;});
          countsUI();cards();return;
        }
        await applySource(l,el.value);return;
      }
      // 快捷属性（x/y/s/r/o 或 param:*）
      if(String(el.dataset.crQuick||'').startsWith('param:')&&!l.lock){
        const key=el.dataset.crQuick.slice(6),def={volume:l.type==='音效'?75:0,rate:1};
        const min=key==='volume'?0:key==='rate'?0.25:null,max=key==='volume'?100:key==='rate'?4:null;
        if(key==='loop'){change(()=>{l.p[key]=el.value;});return;}
        if(UI()){
          const res=UI().validate(el,{label:key==='volume'?'音量':'倍速',number:true,min,max});
          if(!res.ok){MW.toast(res.message,'warn',2400);el.value=String(l.p[key]??def[key]);return;}
        }
        const v=key==='volume'?clamp(Math.round(+el.value||0),min,max):clamp(+el.value||def[key],min,max);
        change(()=>{l.p[key]=String(v);});el.value=v;cards();return;
      }
      if(el.dataset.crQuick&&!l.lock){
        const key=el.dataset.crQuick,frame=previewFrame(l),pose=E.pose(l,frame);
        const spec={x:['位置 X',-9999,9999,1],y:['位置 Y',-9999,9999,1],s:['缩放',5,500,1],r:['旋转',-3600,3600,0.1],o:['不透明度',0,100,1]}[key];
        if(!spec)return;
        if(UI()){
          const res=UI().validate(el,{label:spec[0],number:true,min:spec[1],max:spec[2]});
          if(!res.ok){MW.toast(res.message,'warn',2400);el.value=key==='r'?Math.round(pose.r*10)/10:Math.round(pose[key]);return;}
        }
        let v=clamp(Number(el.value),spec[1],spec[2]);
        if(key!=='r')v=Math.round(v);
        change(()=>{const k=ensureKey(l,frame);k[key]=v;});
        el.value=v;updateQuickInputs(l,frame);schedulePreview();cards();return;
      }
    });
    /* ---------- 点击/下载素材、拖拽、缩放栏宽、指针 ---------- */
    root.addEventListener('dragstart',e=>{
      if(document.body.dataset.cmPage!=='rack'||!e.target.closest('#cmRack'))return;
      const drag=e.target.closest('.cr-drag');
      if(drag){
        const id=+drag.dataset.crDrag;if(!byId(id))return;
        dragCtx={kind:'card',id};e.stopPropagation();
        try{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain','');}catch{}
        drag.closest('.cr-card')?.classList.add('dragging');return;
      }
      const chip=e.target.closest('.cr-src-chip');
      if(chip){
        dragCtx={kind:'source',src:chip.dataset.crSrc,type:chip.dataset.crType};e.stopPropagation();
        try{e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('text/plain',chip.textContent||'');}catch{}
      }
    });
    root.addEventListener('dragend',e=>{
      if(e.target.closest?.('.cr-drag,.cr-src-chip'))clearDrop();
    });
    // 捕获阶段处理素材箱/卡片/芯片拖放，避免 Casting 的网格 drop 把素材箱当文件处理
    root.addEventListener('dragover',e=>{
      if(document.body.dataset.cmPage!=='rack')return;
      const types=[...(e.dataTransfer?.types||[])];
      if(types.includes('Files')||types.includes('application/mw-tile'))return;
      if(!types.includes(ASSET_MIME)&&!dragCtx&&!MW.S?.ui?.dragAsset)return;
      if(!e.target.closest?.('#crGrid'))return;
      onAssetDragOver(e);
      e.stopPropagation();
    },true);
    root.addEventListener('drop',e=>{
      if(document.body.dataset.cmPage!=='rack')return;
      const types=[...(e.dataTransfer?.types||[])];
      if(types.includes('Files')||types.includes('application/mw-tile'))return;
      if(!types.includes(ASSET_MIME)&&!dragCtx&&!MW.S?.ui?.dragAsset)return;
      if(!e.target.closest?.('#crGrid'))return;
      e.preventDefault();e.stopPropagation();
      onAssetDrop(e).catch(err=>MW.toast(err.message,'warn'));
    },true);
    root.addEventListener('dragleave',e=>{
      if(document.body.dataset.cmPage!=='rack'||!e.target.closest?.('#crGrid'))return;
      if(!e.relatedTarget||!root.contains(e.relatedTarget))clearDrop();
    });
    root.addEventListener('pointerdown',e=>{
      if(document.body.dataset.cmPage!=='rack')return;
      const handle=e.target.closest?.('[data-cr-resize]');if(!handle)return;
      const panel=$('#cmRack');if(!panel)return;
      e.preventDefault();
      resizeDrag={kind:handle.dataset.crResize,id:e.pointerId,x:e.clientX,side0:widths.side,detail0:widths.detail};
      try{handle.setPointerCapture(e.pointerId);}catch{}
    });
    window.addEventListener('pointermove',e=>{
      if(!resizeDrag||resizeDrag.id!==e.pointerId)return;
      const dx=e.clientX-resizeDrag.x,panel=$('#cmRack');if(!panel)return;
      if(resizeDrag.kind==='side')widths.side=clamp(resizeDrag.side0+dx,170,360);
      else widths.detail=clamp(resizeDrag.detail0-dx,250,460);
      panel.style.setProperty('--cr-side-w',widths.side+'px');
      panel.style.setProperty('--cr-detail-w',widths.detail+'px');
    });
    window.addEventListener('pointerup',e=>{
      if(!resizeDrag||resizeDrag.id!==e.pointerId)return;
      resizeDrag=null;savePrefs();
    });
    // 图片加载失败：标记缺失并提示重定位
    root.addEventListener('error',e=>{
      const img=e.target?.closest?.('#cmRack img');if(!img)return;
      const card=img.closest('[data-container]'),id=card?-card.dataset.container:-0;
      const l=card&&byId(card.dataset.container);if(!l)return;
      addMissing(l.id);missing.add(l.id);syncCard(card,l);
      const det=$('#crDetails');if(det?.dataset.id===String(l.id)){const alert=det.querySelector('.cr-missing-alert');if(alert)alert.hidden=false;}
    },true);
    if(MW.on)MW.on('selection',()=>{if(document.body.dataset.cmPage==='rack')syncBinding();});
    // 资源载入后重绘预览/缩略图
    if(MW.on)MW.on('asset-loaded',()=>{if(document.body.dataset.cmPage==='rack'){schedulePreview();for(const el of root.querySelectorAll('#crGrid .cr-card')){const l=byId(el.dataset.container);if(l&&isMissing(l)&&!missing.has(l.id))syncCard(el,l);}}});
    return {refresh,command,reset,keyAction,navKey,clearFilters,hasFilter:()=>!!(q.trim()||group!=='全部'||state!=='全部'||extra!=='全部'),get selected(){return [...selected];},get focus(){return focus;}};
  }
  const TPL_FRIENDLY_DOCS={
    '角色聚光登场':'左侧角色聚光入场并停驻画面',
    '切片特写':'斜切画幅特写推镜展示角色',
    '立绘/CG 滑入':'立绘与 CG 缩放平滑滑入',
    '角色退场':'角色渐隐平稳退出画面',
    '角色左右摆头':'角色轻幅左右旋转摆动',
    '立绘右跌':'角色向右倒下坠落动作',
    '立绘入场→横移→退场':'右侧入场横移后平滑退场',
    '立绘受击+惊叹符号':'受击冲击抖动并弹出情绪符号',
    '背景推进 · 镜头平移':'平滑拉近并缓慢平移镜头',
    '背景推进·镜头平移':'平滑拉近并缓慢平移镜头',
    '背景震动（关键帧）':'关键帧驱动的背景短促震动',
    '三行屏幕文字':'三行标题字幕错落淡入展示',
  };
  function cleanTplDoc(t){
    const name=String(t?.name||'').trim();
    if(TPL_FRIENDLY_DOCS[name])return TPL_FRIENDLY_DOCS[name];
    if(name.includes('背景推进'))return '平滑拉近并缓慢平移镜头';
    let s=String(t?.doc||'').trim();
    if(!s)return '多层演出容器模板 · 点击预览与替换';
    s=s.replace(/\s*示例\s*\[.*$/,'').replace(/^[a-z0-9_/]+:\s*/i,'').replace(/^:\s*/,'').replace(/\b(offsetx|offsety|pfrom|pto|sfro|sto|fadetime|type|enter)=[^\s,]+/gi,'').replace(/\b\d+ms[≈~]?[^\s,;]*/gi,'').replace(/\{[^}]*\}|\[[^\]]*\]/g,'').replace(/[,:;\/]+\s*$/g,'').replace(/\s+/g,' ').trim();
    if(!s||/[=+]/.test(s)||s.length<4)return '预设动作与图层编排 · 点击预览与替换';
    return s.slice(0,36);
  }
  MW.Containers={create,isSlot,isSys,enabled,cleanTplDoc};
})(window.MW);
