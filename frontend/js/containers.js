/* 容器设置：操作的是当前模板的素材槽，同一 ID 在上场/候场之间移动，绝不复制关键帧。
 * 另有一类「系统容器」：不走时间轴、不进模板数据，是可调节的系统设置面板，对应剧本里的一行系统指令。
 * 面板定义与换算在 domain/system-panels.js，互动面板的示意预览在 features/stage/interactive-preview.js。 */
(function(MW){
  'use strict';
  const assets=['场景','角色','常驻立绘','视频','文字','音效'];
  const isSlot=l=>assets.includes(l.type);
  const isSys=l=>l?.type==='系统';
  const SYS='系统';
  // 系统容器的编号从 900001 起，不与图层编号（最多 256 层）冲突。
  const SYS_ID=900000;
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
    const $=s=>root.querySelector(s),{esc,clamp}=MW;
    const SP=()=>MW.SystemPanels;
    let group='全部',q='',state='全部',focus,gridScroll=0;
    let systems=[],picking=null,live=null,previewSpeaker=0,bindGen=0,lineGen=0,seq=0;
    const slots=()=>doc().layers.filter(isSlot);
    const all=()=>slots().concat(systems);
    const active=()=>slots().filter(l=>!l.off);
    const find=id=>systems.find(s=>String(s.id)===String(id));
    const label=l=>{
      if(isSys(l))return SP().describe(l.panel,l.p);
      return l.type==='文字'?l.src:sources(l.type).find(x=>x[0]===l.src)?.[1]||l.src.split(/[\\/]/).pop()||'未选择';
    };
    const matching=()=>{
      const needle=q.trim().toLowerCase();
      return all().filter(l=>{
        if(isSys(l))return ['全部',SYS].includes(group)&&state==='全部'&&(!needle||[SYS,l.name,label(l)].join(' ').toLowerCase().includes(needle));
        return (group==='全部'||l.type===group)&&(state==='全部'||(state==='已上场')!==!!l.off)&&[l.type,l.name,label(l)].join(' ').toLowerCase().includes(needle);
      });
    };
    function preview(l){
      if(isSys(l))return icon(SP().groupOf(l.panel.group).icon);
      const src=MW.S.summary?.mediaAssets?.[l.src]||l.src;
      if(l.type==='文字')return `<strong>${esc(l.src.slice(0,40))}</strong>`;
      if(l.type==='音效')return `${icon('audio-lines')}<small>${esc(label(l))}</small>`;
      if(l.type==='视频')return `${icon('film')}<small>${((l.b-l.a)/doc().fps).toFixed(2)} 秒</small>`;
      if(l.type==='场景'&&(/^(bg:|black$|white$|void$)/.test(src)))return `<canvas data-backdrop="${esc(src)}" width="384" height="216"></canvas>`;
      return src&&!/^(?:https?:|data:|blob:|\/\/)/i.test(src)?`<img loading="lazy" alt="${esc(label(l))}" src="${esc(MW.assetURL(src.replace(/^char:/,'')))}">`:icon(ico[l.type]);
    }
    function thumbs(){
      for(const c of root.querySelectorAll('#cmRack canvas[data-backdrop]')){
        const ctx=c.getContext('2d');ctx.scale(.2,.2);const A=MW.Stage.compositeTools;A.paintBg(ctx,c.dataset.backdrop,0,A.look(),null);
      }
      for(const img of root.querySelectorAll('#cmRack img'))img.onerror=()=>{img.hidden=true;img.closest('.cr-art')?.setAttribute('data-missing','缺图 · 重新定位');};
    }
    /* ---------- 系统容器：右侧的设置面板 ---------- */
    const charOptions=()=>(MW.S.summary?.characters||[]).map(c=>[c.name,c.name]).filter((o,i,a)=>a.findIndex(x=>x[0]===o[0])===i);
    function sysField(l,p){
      const v=l.p[p.key],title=` title="${esc(p.doc||'')}"`;
      let input='';
      if(p.type==='enum')input=`<select data-sys="${p.key}">${opts(p.options,v)}</select>`;
      else if(p.type==='characters')input=`<select data-sys="${p.key}">${opts([['','（自动：第一个开口的角色）'],...charOptions()],v)}</select>`;
      else if(p.type==='color')input=`<input type="color" data-sys="${p.key}" value="${esc(v)}">`;
      else if(p.type==='text')input=`<input data-sys="${p.key}" value="${esc(v)}">`;
      else input=`<input type="number" data-sys="${p.key}" min="${p.min??''}" max="${p.max??''}" step="${p.step??1}" value="${esc(v)}">`;
      const wide=p.type==='characters'||(p.doc||'').length>16?' wide':'';
      return `<label class="${wide}"${title}><span>${esc(p.name)}</span>${input}</label>`;
    }
    function sysDetails(l){
      const spec=l.panel.preview,seats=spec?(spec.host?2:spec.seats):0;
      return `<div class="cr-prophead"><b>系统设置</b><span class="grow"></span>${btn('rackCopy','','copy','','复制这个容器')}${btn('rackDelete','','trash','','移除容器')}</div>
        ${spec?`<div class="cr-sys-preview"><canvas width="640" height="360" data-sys-canvas aria-label="互动座位示意预览"></canvas>
          <div class="cr-sys-speaker" role="group" aria-label="预览里让谁说话">${Array.from({length:seats},(_,i)=>`<button type="button" data-cm="sysSpeaker:${l.id}:${i}" aria-pressed="${i===previewSpeaker}" title="看${spec.host?(i===0?'主角':'来客'):'座位 '+(i+1)}说话时的样子">${i+1}</button>`).join('')}</div></div>`:''}
        <section class="cr-sys-section cr-sys-basic">
          <label class="cr-sys-name"><span>名称</span><input id="crName" value="${esc(l.name)}" maxlength="54"></label>
          <p class="cr-sys-doc">${esc(l.panel.doc)}</p>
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
          <div class="cr-sys-section-head"><h4>将写入的指令</h4><span class="cr-sys-state" data-sys-state></span></div>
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
    // 参数改动后原地刷新：状态、指令预览、还原按钮和示意预览，不重建整块面板（输入框不丢焦点）。
    function updateSys(l){
      if(!SP()||!l)return;
      const changed=SP().changedKeys(l.panel,l.p),extra=String(l.extra||'').trim(),box=$('#crDetails'),st=box?.querySelector('[data-sys-state]');
      if(!st)return;
      st.textContent=(changed.length?`已调整 ${changed.length} 项：${changed.map(k=>l.panel.params.find(p=>p.key===k)?.name||k).join('、')}`:'系统默认值')+(extra?'（另含自定义附加）':'');
      st.classList.toggle('adjusted',changed.length>0||!!extra);
      box.querySelector('.cr-sys-reset')?.toggleAttribute('disabled',!changed.length);
      const card=$(`[data-container="${l.id}"]`);
      if(card)card.querySelector('button>small').textContent=label(l);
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
      refresh();
    }
    // 选中的剧本行本身是系统指令时，自动把它带进面板，可以就地调整后写回。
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
          systems.push(made);focus=made.id;
        }
      }
      if(gen===bindGen&&before!==systems.length&&$('#crGrid'))cards();
    }
    function picker(){
      const box=$('#crGrid');if(!box||!SP())return;
      const panels=SP().list(),groups=[...new Set(panels.map(p=>p.group))];
      box.innerHTML=`<div class="cr-picker"><h3><b>添加系统容器</b><small>选一个系统设置面板</small>${btn('sysBack','返回','chevron-left')}</h3>
        ${groups.map(g=>{const meta=SP().groupOf(g);return `<section><b>${icon(meta.icon)}${esc(meta.name)}</b>${meta.doc?`<p>${esc(meta.doc)}</p>`:''}
          <div class="cr-picker-list">${panels.filter(p=>p.group===g).map(p=>btn('sysPick:'+p.id,esc(p.name),'plus','cr-add',p.doc)).join('')}</div></section>`;}).join('')}</div>`;
      decorate();
    }
    function details(l){
      if(!l)return `<div class="cr-empty">${icon('box')}<b>还没有选中容器</b><span>从左边添加，或点选中间的素材卡。</span></div>`;
      if(isSys(l))return sysDetails(l);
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
      if(picking){picker();return;}
      const list=matching(),box=$('#crGrid');if(!box)return;
      const cur=list.find(l=>l.id===focus)||list[0];focus=cur?.id;
      box.innerHTML=list.map(l=>{
        const picked=focus===l.id;
        if(isSys(l))return `<article class="cr-card ${picked?'selected':''}" data-container="${l.id}"><button data-cm="rackPick:${l.id}" aria-pressed="${picked}" title="${esc(l.name)}"><div class="cr-art" data-kind="系统">${preview(l)}<span>${l.auto?'来自剧本':'系统'}</span></div><strong>${esc(l.name)}</strong><small>${esc(label(l))}</small></button></article>`;
        return `<article class="cr-card ${picked?'selected':''}" data-container="${l.id}"><button data-cm="rackPick:${l.id}" aria-pressed="${picked}" title="${esc(l.name)}"><div class="cr-art" data-kind="${l.type}" data-builtin="${l.src==='@builtin/impact.webm'}">${preview(l)}<span>${l.type}</span></div><strong>${esc(l.name)}</strong><small>${esc(label(l))}</small></button><label class="cr-flag" title="${l.off?'加入演出':'移出本次演出，保留动作'}"><input type="checkbox" data-use="${l.id}" aria-label="${esc(l.name)} 上场" ${l.off?'':'checked'}></label></article>`;
      }).join('')||`<div class="cr-empty">${icon('boxes')}<b>${all().length?'没有符合条件的容器':'从一个容器开始'}</b><span>${all().length?'可以切回全部，或清空搜索。':'先在左侧选一种类型，再为它指定图片或视频；互动、声音这类持续生效的设置选「系统容器」。'}</span>${all().length?btn('rackClear','清除筛选'):btn('rackAdd:角色','添加角色容器','plus')}</div>`;
      live?.stop();live=null;
      $('#crDetails').innerHTML=details(cur);$('#crCount').textContent=`当前 ${list.length} 个`;
      for(const el of root.querySelectorAll('#crDetails #crSource,#crDetails [data-cm="rackUpload"]'))el.disabled=!!cur?.lock;
      if(cur&&isSys(cur)){
        previewSpeaker=0;updateSys(cur);
        const cv=$('#crDetails [data-sys-canvas]');
        if(cv&&cur.panel.preview&&MW.InteractivePreview){live=MW.InteractivePreview.create(cv,cur.panel.preview);live.set(cur.p);live.start();}
      }
      box.scrollTop=gridScroll;thumbs();decorate();
    }
    function refresh(){
      const panel=$('#cmRack');if(!panel)return;
      const list=slots(),n=active().length,ns=systems.length,sp=SP();
      const sideScroll=$('.cr-side')?.scrollTop||0,detailsScroll=$('#crDetails')?.scrollTop||0;
      const types=['全部',...assets,...(sp?[SYS]:[])];
      panel.innerHTML=`<aside class="cr-side"><h2>${icon('boxes')}容器设置</h2><div class="cr-totals"><b>${n}</b> 已上场 <span> / ${list.length} 个容器</span></div>
        ${ns?`<div class="cr-totals cr-totals-sys"><b>${ns}</b> 系统容器 <span> / 不占时间轴</span></div>`:''}<h3>按类型浏览</h3>
        ${types.map(k=>{const sys=k===SYS;return `<button data-cm="rackGroup:${k}" class="${group===k?'on':''}">${icon(sys?'sliders-horizontal':ico[k]||'grid')}${k==='全部'?'全部容器':k+'容器'}<span class="grow"></span><small>${sys?ns:list.filter(l=>l.type===k).length}</small></button>`;}).join('')}
        <h3>添加容器</h3>${assets.map(k=>btn('rackAdd:'+k,k+'容器','plus','cr-add')).join('')}${sp?btn('rackAdd:'+SYS,SYS+'容器','sliders-horizontal','cr-add','互动、声音、画面滤镜这类持续生效的系统设置'):''}
        <p>容器跟着模板保存，不会自动出现在其他剧本里。</p>${sp?`<p>系统容器是可调节的系统设置面板，写入的是剧本里的一行指令。</p>`:''}</aside>
        <main class="cr-main"><div class="cr-filter"><label>${icon('search')}<input id="crSearch" value="${esc(q)}" placeholder="搜索容器名、角色或素材" aria-label="搜索容器"></label><div>${['全部','已上场','候场'].map(k=>btn('rackState:'+k,k,'',state===k?'on':'')).join('')}</div></div>
        <div class="cr-batch"><b id="crCount"></b><span class="grow"></span>${btn('rackAll','勾选筛选结果','list-checks')}${btn('rackNone','取消勾选')}</div><div id="swQueue" hidden></div><div id="crGrid"></div>
        <div class="cr-footer"><span>${icon('check')}只显示勾选的容器，未勾选的保留在这里</span><span class="grow"></span>${btn('rackGo',`编辑时间轴 · ${n}`,'chevron-right','primary')}</div></main>
        <aside id="crDetails"></aside>`;cards();onPanel();
      $('.cr-side').scrollTop=sideScroll;$('#crDetails').scrollTop=detailsScroll;
      syncBinding();
    }
    function reset(id){focus=id;q='';group=state='全部';gridScroll=0;picking=null;}
    async function command(cmd,arg){
      const l=all().find(l=>l.id===focus);
      gridScroll=$('#crGrid')?.scrollTop||0;
      switch(cmd){
        case 'rackPick':focus=+arg;return cards();
        case 'rackGroup':group=arg;gridScroll=0;picking=null;break;
        case 'rackState':state=arg;gridScroll=0;break;
        case 'rackClear':reset();break;
        case 'rackAdd':if(arg===SYS){picking='all';break;}{const made=add(arg);reset(made.id);break;}
        case 'rackAll':case 'rackNone':{
          const members=matching().filter(l=>!isSys(l));if(!members.length)return;change(()=>members.forEach(l=>l.off=cmd==='rackNone'));if(cmd==='rackAll')members.forEach(used);break;
        }
        case 'rackToggle':if(l&&!isSys(l)&&!l.lock){change(()=>{l.off=!l.off;});if(!l.off)used(l);}break;
        case 'rackUpload':if(l&&!isSys(l)&&!l.lock)upload(l);return;
        case 'rackCopy':
          if(isSys(l)){const copy={...l,p:{...l.p},id:SYS_ID+(++seq),name:l.name+' 副本',line:0,raw:'',auto:false};systems.push(copy);reset(copy.id);break;}
          if(l)reset(clone(l).id);break;
        case 'rackDelete':
          if(isSys(l)){if(await MW.native.confirm(`移除系统设置「${l.name}」？已写入剧本的那一行不会受影响。`, '移除系统容器')){systems=systems.filter(x=>x!==l);focus=undefined;}break;}
          if(l&&await MW.native.confirm(`从模板中删除「${l.name}」、它的关键帧和关联效果？只想暂时不用，请取消勾选。`, '删除模板'))remove(l);break;
        case 'rackEdit':if(l&&!l.off&&!isSys(l)){open('edit');select(l);}return;
        case 'rackGo':open('edit');return;
        /* ---- 系统容器 ---- */
        case 'sysBack':picking=null;break;
        case 'sysPick':{
          const panel=SP().get(arg);if(!panel)break;
          const made={id:SYS_ID+(++seq),type:SYS,panel,name:panel.name,p:SP().defaultsOf(panel),extra:'',line:0,raw:'',auto:false};
          systems.push(made);reset(made.id);MW.toast(`已添加「${panel.name}」，调整后点「写入剧本」`);break;
        }
        case 'sysReset':{const s=find(arg);if(s){s.p=SP().defaultsOf(s.panel,s.p);MW.toast('已恢复系统预设值');}break;}
        case 'sysWrite':return write(find(arg));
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
      refresh();
      if(['rackCopy','rackAdd','sysPick'].includes(cmd))$(`[data-container="${focus}"]`)?.scrollIntoView({block:'nearest'});
    }
    root.addEventListener('contextmenu',e=>{
      if(!e.target.closest('#cmRack')||e.target.closest('input,textarea,select,[contenteditable="true"]'))return;
      e.preventDefault();e.stopPropagation();
      const card=e.target.closest('[data-container]'),item=card&&all().find(l=>l.id===+card.dataset.container);
      if(item){focus=item.id;cards();}
      const call=(cmd,arg)=>()=>{if(item&&!all().some(l=>l.id===item.id))return;focus=item?.id;Promise.resolve(command(cmd,arg)).catch(err=>MW.toast(err.message,'warn'));};
      const own=item&&isSys(item)?[
        {label:'写入剧本…',icon:'send',action:call('sysWrite:'+item.id)},
        {label:'复制容器',icon:'copy',action:call('rackCopy')},
        {label:'移除容器…',icon:'trash',danger:true,action:call('rackDelete')},{sep:true}
      ]:item?[
        {label:'编辑时间轴',icon:'chevron-right',disabled:!!item.off,action:call('rackEdit')},
        {label:item.off?'上场':'移到候场',icon:'check',disabled:!!item.lock,action:call('rackToggle')},
        {label:'复制容器',icon:'copy',action:call('rackCopy')},
        {label:'替换素材…',icon:'upload',disabled:!!item.lock,action:call('rackUpload')},
        {label:'删除容器…',icon:'trash',danger:true,disabled:!!item.lock,action:call('rackDelete')},{sep:true}
      ]:[];
      own.push(...assets.map(type=>({label:'添加'+type+'容器',icon:'plus',action:call('rackAdd',type)})));
      if(MW.SystemPanels)own.push({label:'添加'+SYS+'容器',icon:'sliders-horizontal',action:call('rackAdd',SYS)});
      own.push({sep:true},{label:'撤销',icon:'undo',disabled:!MW.Composer.canUndo,action:()=>MW.Composer.undo()},
        {label:'重做',icon:'redo',disabled:!MW.Composer.canRedo,action:()=>MW.Composer.redo()});
      MW.showContext(e.clientX,e.clientY,own);
    });
    root.addEventListener('input',e=>{if(e.target.id==='crSearch'){q=e.target.value;gridScroll=0;picking=null;cards();}});
    root.addEventListener('change',e=>{
      const el=e.target;if(!el.closest('#cmRack'))return;
      const l=all().find(x=>x.id===(el.dataset.use?+el.dataset.use:focus));if(!l)return;
      gridScroll=$('#crGrid')?.scrollTop||0;focus=l.id;
      if(el.hasAttribute('data-sys-extra')&&isSys(l)){l.extra=el.value.trim();updateSys(l);return;}
      if(el.dataset.sys){
        // 改一个参数：数值按范围收拢；带联动（换变声带预设值、每几句变了首次跟着收）的一起处理。
        const param=l.panel.params.find(p=>p.key===el.dataset.sys);
        const value=param?.type==='number'?String(clamp(+el.value||0,param.min??-Infinity,param.max??Infinity)):el.value;
        const prev={...l.p};
        l.p[el.dataset.sys]=value;
        const casc=l.panel.cascade?.(l.p,el.dataset.sys,prev);
        if(casc)for(const [k,v] of Object.entries(casc)){l.p[k]=String(v);const field=$(`#crDetails [data-sys="${k}"]`);if(field)field.value=String(v);}
        updateSys(l);return;
      }
      if(el.dataset.use){change(()=>{l.off=!el.checked;});if(el.checked)used(l);}
      else if(el.id==='crName'&&!l.lock){
        const name=el.value.trim()||l.type+'容器';el.value=name;
        if(l.name!==name)change(()=>{l.name=name;});
        // 不替换焦点旁边的按钮，避免输入后直接点勾选时丢掉这一次点击。
        const card=$(`[data-container="${l.id}"]`);
        if(card){card.querySelector('button>strong').textContent=name;card.querySelector('button').title=name;card.querySelector('input')?.setAttribute('aria-label',name+' 上场');}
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
    // 取色器拖动时只更新数据与预览，不重建面板。
    root.addEventListener('input',e=>{const el=e.target;if(el.dataset?.sys&&el.type==='color'){const l=find(focus);if(l){l.p[el.dataset.sys]=el.value;updateSys(l);}}});
    return {refresh,command,reset};
  }
  MW.Containers={create,isSlot,isSys,enabled};
})(window.MW);
