/* 演出台：独立草稿 → 存模板 / 插入或更新单个剧本实例。操作历史不与剧本混用。 */
(function(MW){
  'use strict';
  const E=MW.SceneEngine, {esc,clamp,S}=MW, A=MW.Stage.compositeTools;
  const root=document.getElementById('composer'), $=s=>root.querySelector(s);
  const icon=id=>`<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const ico={场景:'image',角色:'user',常驻立绘:'pin',视频:'film',音效:'audio-lines',文字:'text',效果:'sparkle'};
  const btn=(act,label,id='',cls='',tip='')=>`<button type="button" data-cm="${act}" class="${cls}" title="${esc(tip||label)}" aria-label="${esc(label||tip)}">${id?icon(id):''}${label}</button>`;
  const opt=(v,label,cur)=>`<option value="${esc(v)}" ${String(v)===String(cur)?'selected':''}>${esc(label)}</option>`;
  const opts=(list,cur)=>list.map(v=>Array.isArray(v)?opt(v[0],v[1],cur):opt(v,v,cur)).join('');
  let page='edit';const onStage=()=>doc.layers.filter(l=>MW.Containers.enabled(l,doc));
  let doc, selected, head=0, active=false, playing=false, loop=true, origin=0, zoom=1, drag=null, busy=false;
  let once=false;
  let group='图层', section='全部', filter='', cat, templates=[],videos=[], instance=null, selectedTemplate='', quickNext=false;
  let boxes=[], undoStack=[], redoStack=[], dirty=false, generation=0, savedState='', copiedKey;
  const defs=new Map(), fps=()=>Math.max(1,S.tl?.fps||30), current=()=>doc?.layers.find(l=>l.id===selected);
  const displayTime=t=>(t/doc.fps).toFixed(2),timePos=t=>100*t/Math.max(1,doc.n-1);
  const now=()=>E.frame(head,doc.n), here=l=>clamp(now(),l.a,l.b-1), hasKey=l=>l.keys.some(k=>k.t===now());
  const mark=()=>{dirty=true;};
  const error=e=>MW.toast(e.message||String(e),'warn');
  const nameOf=line=>line.trim().split('|',1)[0].replace(/^<compose>:/,'');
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
      for(const p of [['liu-normal','柳在宽 · 默认'],['liu-angry','柳在宽 · 生气'],['cui-normal','崔允 · 默认'],['cui-cold','崔允 · 冷淡']])add(...p);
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
    if(type==='视频')Object.assign(p,{in:'0',volume:'0',loop:'0',rate:'1'});
    if(type==='音效'){if(!src)src='tone:重击';Object.assign(p,{volume:'75',rate:'1',in:'0',loop:'0'});if(src.startsWith('tone:'))b=Math.min(b,a+Math.ceil(.7*d.fps));}
    const l={id:nextId(d),name:name||(type==='效果'&&def?.name)||`${type}容器 ${i}`,type,src,a,b,fx,p,hidden:false,lock:false,flip:false,blend:'正常',target:0,keys:[E.numKey(a)]};
    if(type==='角色'||type==='常驻立绘'){
      const count=d.layers.filter(x=>x.type==='角色'||x.type==='常驻立绘').length;
      l.keys[0].x=[500,1420,960,320,1600][count%5];l.keys[0].y=580;
      if(!src)l.src=count%2?'cui-normal':'liu-normal';
    }
    if(type==='文字'){l.keys[0].x=+p.x||960;l.keys[0].y=+p.y||540;delete p.x;delete p.y;}
    if(type==='视频'&&src===builtInVideo)l.blend='滤色';
    if(type==='场景')d.layers.splice(d.layers.findLastIndex(l=>l.type==='场景')+1,0,l);else d.layers.push(l);
    return l;
  }
  function fresh(battle=false){
    const d={name:battle?'战斗模板：对碰':'未命名演出',n:150,fps:30,layers:[]};
    make(d,'场景','bg:street');
    if(battle){
      d.avoid=false;
      const a=make(d,'角色','liu-angry'),b=make(d,'角色','cui-cold');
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
  const working = new WeakMap();
  let writing=false, pendingWrite=null;
  const projection = () => E.project(doc);
  function cacheLinked(){if(instance?.ref && doc)working.set(instance.ref,snapshot());}
  function connect(line,raw){
    return {ref:MW.lineRef(line),line,raw,baseline:E.encode(projection()),warning:''};
  }
  function paintLink(){
    if(!active || !instance)return;
    const b=$('[data-cm="update"]'),status=$('.cm-state');
    if(b){
      const text=instance.warning?'比较差异':`联动第 ${instance.line} 行`;
      b.title=instance.warning||'已自动写入这行。点击定位到对应画面，或在左侧转为独立草稿。';
      b.setAttribute('aria-label',text);b.innerHTML=icon(instance.warning?'warning':'check')+text;
      b.classList.toggle('cm-conflict',!!instance.warning);
    }
    if(status)status.textContent=instance.warning?'保留草稿':onStage().length<doc.layers.length&&savedState!==E.encode(doc)?'候场待保存':'已同步';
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
    if(E.encode(projection())!==instance.baseline)return pauseLink('剧本和演出都改过，已停止回写。请先保存模板或插入副本。');
    try{
      // 另一模式可能移过行、重命名或改过动作。只替换上场数据，候场项随原模板保留。
      const next=adapted(raw), prior=structuredClone(doc), used=new Set(next.layers.map(l=>l.id));
      E.retime(prior,next.n);
      const remap=new Map(), waiting=prior.layers.filter(l=>!MW.Containers.enabled(l,prior));
      let last=Math.max(0,...used,...waiting.map(l=>l.id));
      for(const l of waiting){
        if(!used.has(l.id)) continue;
        const live=next.layers.find(x=>x.id===l.id);
        // 项目撤销候场操作时，恢复出的同一容器不能再多出一个候场副本。
        if(live&&live.type===l.type&&live.name===l.name&&live.src===l.src)continue;
        remap.set(l.id,++last);
      }
      for(const l of waiting){
        if(used.has(l.id)&&!remap.has(l.id))continue;
        l.id=remap.get(l.id)??l.id;l.target=remap.get(l.target)??l.target;
        next.layers.push(l);
      }
      next.lineups=prior.lineups?.map(x=>({...x,ids:x.ids.map(id=>remap.get(id)??id)}));
      for(const l of next.layers){
        const old=prior.layers.find(x=>x.id===l.id&&x.type===l.type&&!remap.has(x.id));
        if(old?.variants)l.variants=old.variants;
      }
      checkedLine(next);
      const wasClean=E.encode(doc)===savedState;
      head=E.frame(head*next.n/doc.n,next.n);doc=next;
      instance.raw=raw;instance.baseline=E.encode(projection());instance.warning='';
      if(wasClean&&!selectedTemplate)savedState=E.encode(doc);
      // 另一模式改了上场动作后，本地的旧撤销不能再把旧版整段覆盖回去。
      undoStack=[];redoStack=[];rack.reset();
    }catch{pauseLink('原剧本行已改成其他内容或暂时无法读取，保留本地演出，不覆盖原行。');}
  }
  function flushLinked(){
    if(!doc || !instance || writing || S.ui.previewDoc)return;
    try{
      const value=checkedLine(projection());
      if(value===instance.baseline){paintLink();return;}
      const line=MW.locateRef(instance.ref), before=instance.raw;
      if(!line||MW.getLine(line)!==before)return pauseLink('原行已变更，已暂停自动同步，不会覆盖其他内容。可保存模板或插入副本。');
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
    undoStack.push(snapshot());if(undoStack.length>65)undoStack.shift();redoStack=[];
    const changed=doc,bound=instance;
    if(bound)queueMicrotask(()=>{if(changed===doc&&bound===instance&&!drag&&!motion.moving)flushLinked();});
  }
  function history(back=true){
    const from=back?undoStack:redoStack,to=back?redoStack:undoStack;
    if(!from.length)return;
    stop();const old=instance;to.push(snapshot());({doc,selected,head,instance,selectedTemplate,savedState}=from.pop());
    if(old&&instance===old)flushLinked();else if(instance)follow();
    if(back){
      const next=to.at(-1),prior=doc.layers.find(l=>JSON.stringify(l)!==JSON.stringify(next.doc.layers.find(z=>z.id===l.id))),changed=next.doc.layers.find(l=>l.id===prior?.id);
      const a=prior?.keys.find(k=>!changed?.keys.some(q=>q.t===k.t)),b=changed?.keys.find(k=>!prior.keys.some(q=>q.t===k.t));
      const what=prior&&changed?(a&&b?`${prior.name}从第 ${a.t} 帧移到第 ${b.t} 帧`:`调整「${prior.name}」`):`更改容器或切换模板「${next.doc.name}」`;
      MW.Atelier.toastUndo(instance?'联动演出':'演出草稿',what,()=>{if(active&&redoStack.at(-1)===next)history(false);else MW.toast('重做记录已更新');});
    }
    render();
  }
  function replace(d,id='',linked=null){
    stop();if(doc){cacheLinked();remember();}doc=d;selected=(d.layers.find(l=>l.type==='角色')||d.layers.at(-1))?.id;
    rack.reset();selectedTemplate=id;instance=linked;head=0;zoom=1;group='图层';savedState=E.encode(doc);render();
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
      if(fx==='cine.eyelid'){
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
    if(head>=doc.n-1)head=0;
    MW.Sound.unlock();playing=true;origin=performance.now()-head*1000/doc.fps;sync();
  }
  function select(l,at){
    if(!l)return;stop();selected=l.id;
    head=at==null?here(l):clamp(Math.round(at),l.a,l.b-1);inspector();timeline();sync();MW.Atelier.drawer();
    $(`[data-row="${l.id}"]`)?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function keyframe(l,values={},at=here(l)){
    const k=E.pose(l,at);if(!l.keys.some(x=>x.t===at)&&l.keys.length>=4096)throw Error('最多 4096 个关键帧');Object.assign(k,values);E.setKey(l,k);head=at;return k;
  }
  function moveLayer(l,delta){
    delta=clamp(delta,-l.a,doc.n-l.b);l.a+=delta;l.b+=delta;l.keys.forEach(k=>k.t+=delta);
  }
  function trim(l,a,b){
    a=clamp(Math.round(a),0,doc.n-1);b=clamp(Math.round(b),a+1,doc.n);
    const x=E.pose(l,a),y=E.pose(l,b-1),before=l.keys.some(k=>k.t<a),after=l.keys.some(k=>k.t>=b);
    l.keys=l.keys.filter(k=>k.t>=a&&k.t<b);if(before)E.setKey(l,x);if(after)E.setKey(l,y);
    if(['视频','音效'].includes(l.type))l.p.in=String(Math.max(0,(+l.p.in||0)+(a-l.a)*(+l.p.rate||1)/doc.fps));
    l.a=a;l.b=b;
  }
  function draw(){
    if(!active||page==='rack'||!doc||!$('#cmCanvas'))return;
    const result=E.render($('#cmCanvas').getContext('2d'),doc,head,playing);A.releaseVideos();boxes=result.boxes;
    const box=boxes.find(b=>b.id===selected),frame=$('#cmSelection'),l=current();
    frame.hidden=playing||!box||l.lock||l.type==='场景';
    if(!frame.hidden)Object.assign(frame.style,{left:box.x/19.2+'%',top:box.y/10.8+'%',width:box.w/19.2+'%',height:box.h/10.8+'%',transform:`translate(-50%,-50%) rotate(${box.rot}rad)`});
    motion.annotation($('#cmCanvas').getContext('2d'),result,playing);
    dirty=false;
  }
  function tick(time,external){
    if(!active||page==='rack'||!doc||!$('#cmCanvas'))return;
    if(playing){const next=Math.max(0,(time-origin)*doc.fps/1000);
      if(next>=doc.n&&(!loop||once)){once=false;seek(doc.n-1);}else{head=Math.floor(next%doc.n);sync();}}
    if(dirty||external)draw();
  }
  function sync(){
    if(!active||page==='rack'||!$('#cmClock'))return;
    $('#cmClock').textContent=`${displayTime(head)} / ${displayTime(doc.n)} 秒`;
    $('#cmFrame').value=now();$('#cmFrame').max=doc.n-1;if($('#cmPlay').dataset.play!==String(playing)){$('#cmPlay').dataset.play=playing;$('#cmPlay').innerHTML=icon(playing?'pause':'play');}$('#cmPlay').title=playing?'暂停':'播放 · 空格';
    $('#cmPlay').setAttribute('aria-label',playing?'暂停':'播放');
    $('#cmNeedle').style.left=`calc(var(--cm-label) + 10px + (100% - var(--cm-label) - 20px) * ${timePos(head)/100})`;
    const l=current();if(l){
      const k=E.pose(l,head);
      for(const el of root.querySelectorAll('[data-pose]'))if(document.activeElement!==el)el.value=el.dataset.pose==='e'?k.e:Math.round(k[el.dataset.pose]*100)/100;
      for(const el of root.querySelectorAll('[data-param]'))if(k.v?.[el.dataset.param]!=null&&document.activeElement!==el)el.value=+k.v[el.dataset.param].toFixed(3);
      const count=$('#cmKeyCount');if(count)count.textContent=l.keys.length+' 个';
      $('#cmKeyBtn')?.classList.toggle('on',hasKey(l));
      root.querySelectorAll('[data-key]').forEach(el=>el.classList.toggle('at',+el.dataset.key===now()&&+el.dataset.id===selected));
    }
    mark();
  }
  function toolbar(){
    $('#cmHead').innerHTML=`<div class="cm-mode">${btn('page:script','剧本编辑','book-open-text')}${btn('page:rack','容器设置','boxes',page==='rack'?'on':'')}${btn('page:edit','演出修改界面','film',page==='edit'?'on':'')}${btn('quick','单句效果','','cm-quick','单句编辑、组合指令与预设')}</div>
      <input id="cmTitle" maxlength="72" aria-label="模板名称" value="${esc(doc.name)}" title="修改模板名称"><span class="cm-state">${savedState===E.encode(doc)?(selectedTemplate?'已保存':instance?'剧本实例':'草稿'):'有修改'}</span>
      <label class="cm-duration">${icon('clock')}<input id="cmDuration" type="number" step="0.1" min="0.1" max="600" value="${displayTime(doc.n)}" title="调整时长，可选择整体缩放、延长末尾或固定碰撞点">秒</label>
      <span class="grow"></span>${btn('new','新建','plus')}${btn('save',selectedTemplate?'更新模板':'保存模板','save','','保存全部容器、候场素材和动作')}${selectedTemplate?btn('saveAs','另存为'):''}
      ${instance?btn('update',`更新第 ${instance.line} 行`,'check','primary'):''}${btn('apply',instance?'插入副本':'应用到剧本','send',instance?'':'primary',`只插入上场内容，放在第 ${S.selection.line||1} 行之后。候场内容请另存模板`)} `;
    MW.$('#undoBtn').disabled=!undoStack.length;MW.$('#redoBtn').disabled=!redoStack.length;paintLink();
  }
  const typeHints={场景:'背景与布景',角色:'替换人物',常驻立绘:'独立图片',视频:'叠加短片',文字:'标题和字幕',效果:'预设库'};
  function library(){
    const left=$('#cmLibrary'), scroll=left.querySelector('.cm-list')?.scrollTop||0;
    const tabs=['图层','效果预设','我的模板'];
    const menu=`<div class="cm-tabs">${tabs.map(k=>btn('tab:'+k,k==='图层'?'容器':k,'',group===k?'on':'')).join('')}</div>`;
    if(group==='图层'){
      const slots=onStage().filter(MW.Containers.isSlot);
      left.innerHTML=menu+`<div class="cm-list">${motion.coaching()}<div class="cm-intro"><b>${icon('boxes')}上场容器 · ${slots.length}</b>${btn('page:rack','管理','sliders-horizontal')}</div>
        ${slots.map(l=>`<button class="cm-slot ${l.id===selected?'on':''}" data-cm="slot:${l.id}">${icon(ico[l.type])}<span>${esc(l.name)}<small>${esc(sources(l.type).find(([v])=>v===l.src)?.[1]||l.src.split(/[\\/]/).pop()||'未选择')}</small></span>${icon('chevron-right')}</button>`).join('')||'<p>还没有上场的容器，先到容器设置挑选素材。</p>'}
        ${btn('page:rack','添加或勾选容器','plus','cm-wide')}${slots.some(l=>l.type==='角色'||l.type==='常驻立绘')?btn('recast','换角与对齐','user','cm-wide'):''}${btn('tab:效果预设','添加效果预设','sparkle','cm-wide')}${btn('add:音效','插入音效','audio-lines','cm-wide')}
        ${instance?btn('detach','转为独立草稿','copy','cm-wide','停止与这行联动，后续调整不会改动剧本'):''}
        <h3>从示例开始</h3><button class="cm-battle" data-cm="battle"><span>战斗模板：对碰</span><small>双角色 · 两次碰撞 · 视频特效</small>${icon('chevron-right')}</button>
        <p class="cm-guide">移动播放头，再拖动立绘，自动记录关键帧。圆点旋转，方块缩放。</p></div>`;
    }else if(group==='我的模板'){
      left.innerHTML=menu+`<div class="cm-list"><h3>已保存 · ${templates.length}</h3>${templates.map((item,i)=>`<div class="cm-saved"><b>${esc(item.name)}</b><div>${btn('open:'+i,'打开')}${btn('reuse:'+i,'套用副本')}${btn('cast:'+i,'换角套用','','on')}${btn('delete:'+i,'','trash','','删除模板')}</div></div>`).join('')||'<p>保存后会出现在这里。使用「套用副本」换素材，不会改动原模板。</p>'}
        <h3>导入和导出</h3>${btn('download','导出当前模板','download')}${btn('import','导入模板','import')}<p>模板文件包含动作与素材引用，不包含外部图片和视频文件。</p>
        <h3>剧本中的模板</h3>${MW.lines().map((s,i)=>s.trim().startsWith('<compose>:')?`<button class="cm-slot" data-cm="edit:${i+1}">第 ${i+1} 行 · ${esc(nameOf(s))}</button>`:'').join('')||'<p>点「应用到剧本」后，可从这里重新打开。</p>'}</div>`;
    }else{
      left.innerHTML=menu+`<div class="cm-filter"><input id="cmSearch" placeholder="搜索名称或指令…" aria-label="搜索效果" value="${esc(filter)}"><select id="cmGroup" aria-label="分类">${opts(['全部',...cat.groups.filter(g=>!['video','flow'].includes(g.id)).map(g=>[g.id,g.name]),'我的预设'],section)}</select></div><div class="cm-list" id="cmEffects"></div>`;effectList();
    }
    $('.cm-list').scrollTop=scroll;
  }
  function effectList(){
    const groups=cat.groups.filter(g=>!['video','flow'].includes(g.id));
    const hit=e=>`${e.name} ${e.id} ${e.doc} ${e.sample||''} ${e.tag==='cine'?'光影卷':''}`.toLowerCase().includes(filter.trim().toLowerCase());
    const list=groups.filter(g=>section==='全部'||section===g.id).map(g=>{
      const choices=cat.effects.filter(e=>e.group===g.id&&!['reset','clear','stop'].includes(e.kind)&&hit(e));
      if(g.id.startsWith('cine')&&choices.length)return `<h3>${g.name} <small>${choices.length}</small></h3><div class="cm-presets sw-cine">${choices.map(e=>`<button type="button" data-cm="fx:${e.id}" title="${esc(e.doc)}"><canvas width="256" height="144" data-cine="${e.id}" aria-hidden="true"></canvas><span>${esc(e.name)}</span></button>`).join('')}</div>`;
      return choices.length?`<h3>${esc(g.name)} <small>${choices.length}</small></h3><div class="cm-presets">${choices.map(e=>btn('fx:'+e.id,e.name,'','',MW.CommandZh.help(e.doc))).join('')}</div>`:'';
    });
    if(['我的预设','全部'].includes(section)){
      const mine=cat.items.map((e,i)=>e.kind==='preset'&&hit(e)&&defs.has(e.effectId)?btn('mine:'+i,esc(e.name)):'').join('');
      if(mine)list.unshift(`<h3>我的预设</h3><div class="cm-presets">${mine}</div>`);
    }
    $('#cmEffects').innerHTML=list.join('')||'<p>没有找到匹配的预设。</p>';MW.Cine.swatches($('#cmEffects'));
  }
  function inspector(){
    const box=$('#cmControls'),l=current(),same=+box.dataset.id===selected,top=same?box.scrollTop:0;
    if(!l){box.innerHTML='<h3>特效控件</h3><p>先在「容器设置」勾选要上场的素材，再拖动画面来定位。</p>';return;}
    box.dataset.id=l.id;
    const k=E.pose(l,here(l)),def=defs.get(l.fx),fx=l.type==='效果',video=l.type==='视频';
    const num=(label,key,min,max,step=1)=>`<label>${label}<input data-pose="${key}" type="number" min="${min}" max="${max}" step="${step}" value="${Math.round(k[key]*100)/100}"></label>`;
    const choices=sources(l.type);if(!choices.some(([v])=>v===l.src))choices.unshift([l.src,l.src.split(/[\\/]/).pop()||'未选择']);
    let source='';
    if(l.type==='音效'){
      box.innerHTML=`<div class="cm-insp-title"><b>${icon('audio-lines')} 音效控件</b><span class="grow"></span>${btn('park','候场')}</div><fieldset ${l.lock?'disabled':''}><label>名称<input data-l="name" value="${esc(l.name)}" maxlength="54"></label><label>声音<select data-l="src" id="cmSource">${opts(choices,l.src)}</select></label><label>音量 %<input type="number" min="0" max="100" data-param="volume" value="${esc(l.p.volume)}"></label><label>播放倍速<input type="number" min="0.25" max="4" step="0.05" data-param="rate" value="${esc(l.p.rate)}"></label><p>拖动色块设置落点，拖两端裁剪。打开声音后播放试听。</p></fieldset>`;return;
    }
    if(fx){
      const acts=l.fx.startsWith('act.');const targets=onStage().filter(x=>(l.fx!=='cine.eyelid'||x.type==='场景')&&!['效果','音效'].includes(x.type)&&(!acts||['角色','常驻立绘'].includes(x.type))).map(x=>[x.id,x.name]);
      if(!acts&&l.fx!=='cine.eyelid')targets.unshift([0,'下方所有图层']);
      source=`<label>作用对象<select data-l="target">${opts(targets,l.target)}</select></label>`;
      if(l.fx==='cine.lut')source+=btn('lutImport','导入色表 · CUBE / PNG','upload');
    }else if(l.type==='文字')source=`<label>文字<input data-l="src" value="${esc(l.src)}" placeholder="使用 ^ 换行"></label>${def?.sample?`<p>${esc(def.doc)} 用 ^ 换行。</p>`:''}`;
    else source=`<label>素材<select data-l="src" id="cmSource">${opts(choices,l.src)}</select></label><div class="cm-line">${btn('upload',video?'替换视频':'替换图片','upload')}${btn('flip','水平翻转','',l.flip?'on':'')}</div>${video?`<div class="cm-line">${btn('fitVideo','匹配视频时长','clock')}${btn('fill','铺到结尾')}</div>`:''}`;
    const fields=video?[{key:'volume',name:'音量',min:0,max:100,step:1},{key:'rate',name:'播放速度',min:.25,max:4,step:.05},{key:'in',name:'素材入点（秒）',min:0,max:6000,step:.01},{key:'loop',name:'循环',options:[{label:'不循环',value:'0'},{label:'循环',value:'1'}]}]:def?[...def.macroParams,...def.params].filter(p=>!['target','text','dur','frames','x','y','src'].includes(p.key)||def.tag==='camera'&&['x','y'].includes(p.key)):[];
    box.innerHTML=`<div class="cm-insp-title"><b>${icon(ico[l.type])}特效控件</b><span class="grow"></span>${!fx?btn('park','候场','','','移回容器设置，不丢关键帧'):''}${btn('copy','', 'copy','','复制图层')}${fx?btn('remove','','trash','','移除效果'):''}</div>
      ${l.lock?`<div class="cm-line">图层已锁定 ${btn('lock:'+l.id,'解锁','unlock')}</div>`:''}
      <fieldset ${l.lock?'disabled':''}><label>${fx?'效果':'容器'}名称<input data-l="name" value="${esc(l.name)}" maxlength="54"></label>${source}
      ${fx?'':`<label>混合模式<select data-l="blend">${opts(Object.keys(E.blends),l.blend)}</select></label>`}
      <div class="cm-pair"><label>入点 秒<input type="number" data-time="a" min="0" step="0.01" value="${displayTime(l.a)}"></label><label>出点 秒<input type="number" data-time="b" min="0" step="0.01" value="${displayTime(l.b)}"></label></div>
      <h3>${fx?'特效':'变换'}关键帧 <small id="cmKeyCount">${l.keys.length} 个</small></h3><div class="cm-keybar">${btn('prevKey','','prev','','上一个关键帧')}<button id="cmKeyBtn" data-cm="key" class="${hasKey(l)?'on':''}">◆ 记录关键帧</button>${btn('nextKey','','next','','下一个关键帧')}${btn('delKey','','trash','','删除当前关键帧')}</div>
      <div class="cm-pair">${!fx||/^(cine\.|particle\.|fx\.(shockwave|slash|impact|rays|mask))/.test(l.fx)?num('水平','x',-9999,9999)+num('垂直','y',-9999,9999)+num('缩放 %','s',0,1000)+num('旋转 °','r',-3600,3600):''}${num(fx?'效果 %':'不透明 %','o',0,100)}<label>到下一帧<select data-pose="e">${opts(Object.keys(E.curves),k.e)}</select></label></div>
      ${l.keys.length>1?btn('curve','曲线预演 →','','sw-curve','对比七种缓动，确认后才应用'):''}
      <p>移动播放头，再拖动画面或改数值，会自动记录当前位置。</p>
      ${fields.length?`<h3>${esc(def?.name||'视频')} · 参数</h3>${fields.map(p=>`<label>${!p.options&&!['color','text'].includes(p.type)&&(!video||p.key==='volume')?btn('animate:'+p.key,k.v?.[p.key]!=null?'◆':'◇','',k.v?.[p.key]!=null?'on':'',k.v?.[p.key]!=null?'关闭参数动画，保留当前值':'开启参数动画，移动播放头后改值自动打点'):''}${esc(p.name)}${p.options?`<select data-param="${p.key}">${opts(p.options.map(o=>[o.value,o.label]),l.p[p.key])}</select>`:`<input data-param="${p.key}" type="${p.type==='color'?'color':p.type==='text'?'text':'number'}" min="${p.min}" max="${p.max}" step="${p.step||1}" value="${esc(l.p[p.key])}">`}</label>`).join('')}`:''}
      </fieldset>`;box.scrollTop=top;
  }
  function mount(){
    if($('#cmCanvas'))return;
    root.innerHTML=`<header id="cmHead"></header><section id="cmRack"></section><aside id="cmLibrary"></aside>
      <div class="cm-preview"><div id="cmViewport"><div id="cmStage"><canvas width="1920" height="1080" id="cmCanvas"></canvas><div id="cmSelection" hidden><i data-handle="scale" title="拖动缩放"></i><i data-handle="rotate" title="拖动旋转"></i></div><button id="cmWarn" hidden></button><div id="swEmpty" hidden><span></span><button class="primary"></button></div></div></div>
      <div class="cm-line cm-player"><output id="cmClock"></output><span class="grow"></span>${btn('prev','','prev','','上一帧 · ←')}<button id="cmPlay" data-cm="play" class="primary"></button>${btn('next','','next','','下一帧 · →')}${btn('loop','','loop','on','循环播放')}<span class="grow"></span>第<input id="cmFrame" type="number" min="0" aria-label="当前帧">帧</div></div>
      <aside id="cmControls"></aside><section class="cm-bottom"><div id="cmResize" title="上下拖动调整时间轴高度"></div><div class="cm-line cm-tools"><b>图层时间轴</b>${btn('undo','','undo','','撤销 Ctrl+Z')}${btn('redo','','redo','','重做 Ctrl+Y')}<i></i>${btn('up','','arrow-up','','上移图层')}${btn('down','','arrow-down','','下移图层')}${btn('copy','','copy','','复制图层')}${btn('remove','','trash','','删除图层')}<i></i>${btn('markIn','入点','','','设入点 · I')}${btn('markOut','出点','','','设出点 · O')}${btn('key','◆ 打点','','','记录关键帧 · K')}${btn('copyKey','复制帧')}${btn('pasteKey','粘贴帧')}<i></i>${btn('beat','标记','pin','','标记当前时刻 · 双击时间尺')}${btn('marquee','框选','','','框选片段与关键帧 · Shift 加拖动')}${btn('avoid','角色避让','','','开启后按起始左右顺序自动分开角色和常驻立绘；对碰或交叉走位时可改为自由叠放')}${btn('ghost','淡影','','','显示角色前后两个关键姿势')}<button id="swCarry" hidden></button><span class="grow"></span><small>双击时间尺做标记 · 长按菱形微调</small>${btn('out','','zoom-out','','缩小时间轴')}<span id="cmZoom"></span>${btn('in','','zoom-in','','放大时间轴')}</div>
      <div id="cmTracks" class="cm-scroll"></div></section>`;
  }
  function timeline(){
    const sc=$('#cmTracks'),x=sc.scrollLeft,y=sc.scrollTop;
    const width=Math.max(320,(sc.clientWidth-208)*zoom),unit=doc.n/doc.fps*72/width;
    const step=([.05,.1,.2,.5,1,2,5,10,20,30,60,120,300].find(x=>x>=unit)||600)*doc.fps;
    let ticks='';for(let i=0;i*step<doc.n;i++)ticks+=`<span style="left:${timePos(i*step)}%">${+(i*step/doc.fps).toFixed(2)}s</span>`;
    sc.innerHTML=`<div class="cm-sheet" style="width:${zoom*100}%"><div class="cm-row cm-ruler"><div class="cm-label">${onStage().length} 个图层 · ${doc.fps} 帧/秒</div><div class="cm-track">${ticks}</div></div>
    ${onStage().reverse().map(l=>`<div class="cm-row ${l.id===selected?'selected':''} ${l.hidden?'muted':''}" data-row="${l.id}">
      <div class="cm-label">${btn('eye:'+l.id,'',l.hidden?'eye-off':'eye','',l.hidden?'显示':'隐藏')}${btn('lock:'+l.id,'',l.lock?'lock':'unlock','',l.lock?'解锁':'锁定')}<button data-cm="select:${l.id}" title="${esc(l.name)}">${icon(ico[l.type])}<span>${esc(l.name)}</span></button></div>
      <div class="cm-track" data-id="${l.id}"><div class="cm-clip" data-type="${l.type}" style="left:${100*l.a/doc.n}%;width:${100*(l.b-l.a)/doc.n}%" title="${esc(l.name)} · ${displayTime(l.a)} 至 ${displayTime(l.b)} 秒"><i data-trim="a"></i><i data-trim="b"></i></div>
      ${l.keys.map(k=>`<button class="cm-dot" data-id="${l.id}" data-key="${k.t}" style="left:${timePos(k.t)}%" title="${displayTime(k.t)} 秒 · 第 ${k.t} 帧 · ${k.e}"></button>`).join('')}</div></div>`).join('')}
      <div id="cmNeedle"></div></div>`;
    motion.beats();sc.scrollLeft=x;sc.scrollTop=y;$('#cmZoom').textContent=zoom+'×';
    for(const [act,count] of [['undo',undoStack.length],['redo',redoStack.length],['pasteKey',copiedKey]])$(`[data-cm="${act}"]`).disabled=!count;
  }
  function render(){
    if(!active||!doc||!cat)return;
    mount();root.querySelectorAll("#swGuide").forEach(el=>el.remove());document.body.dataset.cmPage=page;toolbar();
    MW.Atelier.locator();MW.Atelier.drawer();
    if(page==='rack'){rack.refresh();return;}
    if(!onStage().includes(current()))selected=onStage().find(l=>l.type==='角色')?.id??onStage().at(-1)?.id;
    const guard=$('[data-cm=avoid]'),on=doc.avoid!==false;
    guard.setAttribute('aria-pressed',String(on));guard.classList.toggle('on',on);
    guard.textContent=on?'角色避让':'自由叠放';guard.setAttribute('aria-label',guard.textContent);
    library();inspector();timeline();sync();
  }
  function openPage(next){
    stop();A.releaseVideos();
    if(next==='script'){exit();MW.setMode('avg');return;}
    page=next;render();
  }
  const rack=MW.Containers.create({root,icon,ico,btn,opts,sources,doc:()=>doc,select,upload,open:openPage,
    decorate:()=>cast.decorateCards(),onPanel:()=>{cast.panel();motion.rackGuide();},used:l=>motion.used(l),
    change(fn){
      remember();fn();
      // 输入框失焦时不要重建整条工具栏，否则紧接着的保存/切页点击会丢失。
      $('.cm-state').textContent='有修改';MW.$('#undoBtn').disabled=false;MW.$('#redoBtn').disabled=true;
    },
    add(type){
      remember();const src=type==='视频'?builtInVideo:type==='场景'?'bg:hall':type==='文字'?'在这里写文字':'';
      const l=make(doc,type,src,0,type==='视频'?Math.min(doc.n,Math.max(1,Math.round(.7*doc.fps))):doc.n,type==='文字'?'text.title':'');
      l.off=true;toolbar();return l;
    },
    clone(l){if(doc.layers.length>=256)throw Error('单模板最多 256 层');remember();const c=structuredClone(l);c.name+=' 副本';c.id=nextId(doc);c.lock=false;c.off=true;doc.layers.push(c);toolbar();return c;},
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
  root.addEventListener('dblclick',e=>{const ruler=e.target.closest('.cm-ruler .cm-track');if(ruler&&!e.target.closest('.sw-beat-label'))motion.marker(atTime(e.clientX,ruler.getBoundingClientRect()));});
  document.getElementById('avgWorkNav').addEventListener('click',async e=>{
    const next=e.target.closest('[data-studio-page]')?.dataset.studioPage;if(!next||next==='script')return;
    if(MW.AVG.state.debug)return MW.toast('请先停止调试','warn');
    page=next;await enter();
  });
  function point(e,rect){return [(e.clientX-rect.left)*1920/rect.width,(e.clientY-rect.top)*1080/rect.height];}
  function atTime(x,rect){return E.frame((x-rect.left)/rect.width*(doc.n-1),doc.n);}
  root.addEventListener('pointerdown',e=>{
    if(e.button!==0||busy||!doc)return;
    if(motion.beginGroup(e))return;
    if(e.target.id==='cmResize'){drag={mode:'resize',y:e.clientY,h:$('.cm-bottom').offsetHeight,id:e.pointerId};e.preventDefault();return;}
    const handle=e.target.dataset.handle,track=e.target.closest('.cm-track'),canvas=handle?$('#cmCanvas'):e.target.closest('#cmCanvas');if(!track&&!canvas)return;
    e.preventDefault();document.activeElement?.blur();
    // 刚勾选上场、切帧或改姿势时，下一次动画帧可能还没到。命中测试不能用旧图层的边界。
    if(canvas && dirty)draw();
    const rect=(track||canvas).getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    stop();
    let mode,l,k;
    if(handle){l=current();mode=handle;}else if(canvas){
      const [x,y]=point(e,rect),hits=boxes.slice().reverse().filter(b=>{
        const dx=x-b.x,dy=y-b.y,c=Math.cos(b.rot),s=Math.sin(b.rot);
        return Math.abs(dx*c+dy*s)<=b.w/2&&Math.abs(dy*c-dx*s)<=b.h/2&&!doc.layers.find(l=>l.id===b.id)?.lock;
      });
      const hit=hits.find(b=>b.id===selected&&current()?.type!=='场景')||hits.find(b=>!['场景','视频'].includes(doc.layers.find(l=>l.id===b.id)?.type))||hits[0];
      if(!hit)return;l=doc.layers.find(l=>l.id===hit.id);if(!l)return;mode='pose';
    }else{
      l=doc.layers.find(l=>l.id===+track.dataset.id);
      const dot=e.target.closest('[data-key]');k=dot?+dot.dataset.key:null;
      mode=dot?'dot':e.target.dataset.trim||(e.target.closest('.cm-clip')?'move':'seek');
      if(l?.lock)mode='seek';
    }
    if(l)selected=l.id;
    const time=canvas?now():k??atTime(e.clientX,rect);
    const start=now();
    drag={mode,rect,start,box:handle&&boxes.find(b=>b.id===l?.id),x:e.clientX,y:e.clientY,l,k,base:l&&structuredClone(l),time,moved:false,id:e.pointerId};
    seek(l&&mode!=='seek'?clamp(time,l.a,l.b-1):time);if(mode!=='seek'||l)timeline();sync();motion.fine(drag);
  });
  window.addEventListener('pointermove',e=>{
    const d=drag;if(!d||d.id!==e.pointerId||!active)return;
    if(d.mode==='resize'){root.style.setProperty('--cm-height',clamp(d.h+d.y-e.clientY,148,Math.max(150,root.clientHeight-270))+'px');return;}
    const {mode,l,base,rect}=d,dx=e.clientX-d.x,dy=e.clientY-d.y,t=atTime(e.clientX,rect);
    if(mode==='seek'){seek(t,false);return;}
    if(!d.moved){if(Math.abs(dx)+Math.abs(dy)<3)return;remember();d.moved=true;}
    const delta=motion.delta(d,e,dx);
    if(mode==='scale'||mode==='rotate'){
      const p=d.box||E.pose(base,d.time),[x,y]=point(e,rect),[x0,y0]=point({clientX:d.x,clientY:d.y},rect);
      const key=E.pose(base,d.time);
      const ratio=Math.hypot(x-p.x,y-p.y)/Math.max(1,Math.hypot(x0-p.x,y0-p.y));
      const angle=Math.atan2(y-p.y,x-p.x)-Math.atan2(y0-p.y,x0-p.x);
      keyframe(l,mode==='scale'?{s:clamp(Math.round(key.s*ratio),1,1000)}:{r:clamp(Math.round(key.r+Math.atan2(Math.sin(angle),Math.cos(angle))*180/Math.PI),-3600,3600)},d.time);
    }else if(mode==='pose'){
      const p=E.pose(base,d.time);keyframe(l,{x:clamp(Math.round(p.x+dx*1920/rect.width),-9999,9999),y:clamp(Math.round(p.y+dy*1080/rect.height),-9999,9999)},d.time);
    }else{
      Object.assign(l,structuredClone(base));
      if(mode==='move'){moveLayer(l,delta);head=clamp(d.time+l.a-base.a,l.a,l.b-1);}
      else if(mode==='dot'){
        const key=l.keys.find(k=>k.t===d.k),to=clamp(d.k+delta,l.a,l.b-1);
        if(!l.keys.some(k=>k.t===to))key.t=to;l.keys.sort((a,b)=>a.t-b.t);head=key.t;
      }else if(mode==='a'){trim(l,Math.min(l.a+delta,l.b-1),l.b);head=l.a;}
      else{trim(l,l.a,l.b+delta);head=l.b-1;}
    }
    timeline();sync();
  });
  function endDrag(){if(drag){const d=drag;motion.clearFine();drag=null;if(d.moved)flushLinked();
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
    const line=checkedLine(),d=doc;
    const r=await MW.api.perfSave({kind:'template',name:d.name,line,id:copy?undefined:selectedTemplate||undefined});
    templates=r.items.filter(i=>i.kind==='template');if(doc!==d)return;
    selectedTemplate=r.id;savedState=line;group='我的模板';render();MW.toast(`已保存模板「${doc.name}」`,'ok');
  }
  async function apply(update){
    if(!update&&!onStage().length)throw Error('请先勾选要上场的容器或添加效果');
    const raw=checkedLine(projection()),lines=MW.lines();let idx=clamp(S.selection.line||1,0,lines.length);
    if(update){
      flushLinked();
      if(instance&&(instance.warning||!MW.locateRef(instance.ref)))return motion.conflict(instance);
      if(!instance)throw Error('原行不可用，已保护草稿。');
      leaveFrame();MW.toast('演出已自动同步到第 '+instance.line+' 行','ok');return;
    }else{
      while(idx>0&&/^(?:#e\b|<at>)/.test(lines[idx-1].trim()))idx--;
    }
    const owner=S.doc, template=doc;cacheLinked();
    const p=MW.mutateScript(a=>{a.splice(idx,0,raw);return a;},'插入演出模板',{select:idx+1,relocate:n=>n>idx?n+1:n});
    instance=connect(idx+1,raw);render();
    await p;
    if(owner!==S.doc||template!==doc)return;
    MW.selectLine(idx+1,{seek:true});MW.toast(`已插入第 ${idx+1} 行，后续调整自动联动`,'ok');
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
      stop();remember();l.src=path;l.sourceName=file.name;l.dy=0;if(video){videos=(await MW.api.perfVideos()).videos||[];}
      render();MW.toast('素材已替换，关键帧保持不变','ok');
    });
  }
  async function action(a){
    const [cmd,arg]=a.split(':'),i=+arg,l=doc.layers.find(x=>x.id===i)||current();
    if(motion.command(cmd))return;
    if(cmd.startsWith('rack'))return rack.command(cmd,arg);
    switch(cmd){
      case 'page':return openPage(arg);
      case 'quick':return quick();
      case 'detach':flushLinked();cacheLinked();remember();instance=null;selectedTemplate='';render();MW.toast('现在是独立草稿，原剧本不再跟随修改');return;
      case 'new':return replace(fresh());
      case 'battle':return replace(fresh(true));
      case 'avoid':{
        stop();remember();doc.avoid=doc.avoid===false;render();
        MW.toast(doc.avoid?'角色自动避让，不改原始关键帧':'自由叠放：允许对碰、遮挡和交叉走位');return;
      }
      case 'tab':group=arg;library();$('.cm-list').scrollTop=0;return;
      case 'add':if(arg==='效果')return action('tab:效果预设');return add(arg);
      case 'fx':case 'mine':{
        const item=cmd==='mine'?cat.items[i]:null,id=item?.effectId||arg;
        return add(defs.get(id)?.tag==='title'||defs.get(id)?.sample?'文字':'效果',id,item?.params);
      }
      case 'edit':return edit(i);
      case 'slot':case 'select':select(l);if(cmd==='slot')$('#cmSource')?.focus();return;
      case 'recast':return cast.wizard();
      case 'cast':return cast.wizard(adapted(templates[i].line),true);
      case 'open':case 'reuse':return replace(adapted(templates[i].line),cmd==='open'?templates[i].id:'');
      case 'delete':{
        const item=templates[i];if(!confirm(`删除模板「${item.name}」？已插入剧本的演出不受影响。`))return;
        const r=await MW.api.perfDelete(item.id);templates=r.items.filter(x=>x.kind==='template');if(selectedTemplate===item.id)selectedTemplate='';render();return;
      }
      case 'save':case 'saveAs':return MW.Atelier.practicing?MW.Atelier.finish():save(cmd==='saveAs');
      case 'apply':case 'update':return apply(cmd==='update');
      case 'import':return choose('.rgl,.txt',async f=>replace(adapted(MW.CommandZh.read((await f.text()).trim()))));
      case 'download':{
        const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([checkedLine()],{type:'text/plain;charset=utf-8'}));link.download=doc.name.replace(/[\\/:*?"<>|]/g,'_')+'.rgl';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);return;
      }
      case 'play':return play();case 'loop':loop=!loop;$('[data-cm="loop"]').classList.toggle('on',loop);return;
      case 'prev':case 'next':{const was=now();seek(head+(cmd==='next'?1:-1));motion.scrubbed(was,now());return;}
      case 'undo':case 'redo':return history(cmd==='undo');
      case 'in':case 'out':zoom=clamp(zoom*(cmd==='in'?2:.5),1,64);timeline();sync();return;
    }
    if(!l)return;
    if(cmd==='prevKey'||cmd==='nextKey')return seek(cmd==='prevKey'?(l.keys.findLast(k=>k.t<head)||l.keys[0]).t:(l.keys.find(k=>k.t>head)||l.keys.at(-1)).t);
    if(cmd==='copyKey'){copiedKey=E.pose(l,here(l));timeline();sync();return;}
    if(l.lock&&!['lock','eye','copy'].includes(cmd))throw Error('请先解锁图层');
    if(cmd==='lutImport'&&l.fx==='cine.lut')return choose('.cube,.png',async file=>{
      const data=await MW.FilmColor.read(file);if(!doc.layers.includes(l)||l.lock)return;
      const next=structuredClone(doc);const params=next.layers.find(x=>x.id===l.id).p;params.lutdata=data;params.look='自定义';checkedLine(next);
      stop();remember();l.p=params;render();MW.toast('色表已随本层保存');
    });
    if(cmd==='upload')return upload(l);
    if(cmd==='fitVideo'){
      if(!l.src.startsWith('@video/')&&l.src!==builtInVideo)throw Error('请先选择视频');
      const rec=A.getVideo(l.src,'合成预览-'+l.id);
      if(!rec.ready||!Number.isFinite(rec.el.duration))throw Error('视频还没读好，请稍后重试');
      stop();remember();const frames=Math.max(1,Math.round((rec.el.duration-Number(l.p.in||0))*doc.fps/(+l.p.rate||1)));
      trim(l,l.a,l.a+frames);head=here(l);render();if(l.a+frames>doc.n)MW.toast('已铺到场景末尾。如需完整播放，请加长场景。');return;
    }
    if(cmd==='delKey'&&(!hasKey(l)||l.keys.length<2))throw Error('只能删除当前帧上的关键帧，至少保留一个');
    if(cmd==='copy'&&doc.layers.length>=256)throw Error('图层已满');
    stop();remember();
    switch(cmd){
      case 'animate':{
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
      case 'flip':l.flip=!l.flip;break;
      case 'fill':trim(l,l.a,doc.n);break;
      case 'up':case 'down':{
        const shown=onStage(),adjacent=shown[shown.indexOf(l)+(cmd==='up'?1:-1)];
        if(adjacent){const j=doc.layers.indexOf(l),k=doc.layers.indexOf(adjacent);[doc.layers[k],doc.layers[j]]=[l,adjacent];}
        break;
      }
      case 'copy':{const copy=structuredClone(l);copy.id=nextId(doc);copy.name+=' 副本';copy.lock=false;doc.layers.splice(doc.layers.indexOf(l)+1,0,copy);selected=copy.id;break;}
      case 'park':l.off=true;break;
      case 'remove':{
        const j=doc.layers.indexOf(l);if(MW.Containers.isSlot(l)){l.off=true;MW.toast('已移回容器设置，关键帧已保留');break;}doc.layers.splice(j,1);
        selected=doc.layers[Math.max(0,j-1)]?.id;break;
      }
    }
    render();
  }
  function run(a){if(!doc||busy)return;busy=true;return action(a).catch(error).finally(()=>{busy=false;});}
  root.addEventListener('click',e=>{const b=e.target.closest('[data-cm]');if(b&&!b.disabled)run(b.dataset.cm);});
  root.addEventListener('input',e=>{if(e.target.id==='cmSearch'){filter=e.target.value;effectList();}});
  root.addEventListener('change',e=>{
    if(e.target.closest('#cmRack'))return;
    const el=e.target,d=el.dataset,l=current(),val=el.value,number=clamp(+val,el.min===''?-Infinity:+el.min,el.max===''?Infinity:+el.max);
    if(el.id==='cmGroup'){section=val;effectList();return;}
    if(el.id==='cmFrame'){const was=now();seek(+val);motion.scrubbed(was,now());return;}
    if(val===''&&el.type==='number'){sync();return;}
    if(el.id==='cmTitle'){remember();doc.name=val.trim().replace(/[|\r\n]/g,'·')||'未命名演出';el.value=doc.name;}
    else if(el.id==='cmDuration'){
      el.value=displayTime(doc.n);return motion.resize(Math.max(1,Math.round(number*doc.fps)));
    }else{
      if(!l||l.lock)return;stop();remember();
      if(d.l){if(d.l==='src'){l.dy=0;l.sourceName='';}l[d.l]=d.l==='target'?+val:val;if(d.l==='src'||d.l==='name')library();}
      else if(d.time){const t=Math.round(+val*doc.fps);trim(l,d.time==='a'?Math.min(l.b-1,t):l.a,d.time==='b'?t:l.b);head=here(l);el.value=displayTime(l[d.time]);}
      else if(d.pose){keyframe(l,{[d.pose]:d.pose==='e'?val:number});if(el.type==='number')el.value=number;}
      else if(d.param&&E.pose(l,here(l)).v?.[d.param]!=null){keyframe(l).v[d.param]=number;el.value=number;}
      else if(d.param){l.p[d.param]=el.type==='number'?String(number):val;el.value=l.p[d.param];if(d.param==='layer'){if(val==='back')backLayer(l);else{doc.layers.splice(doc.layers.indexOf(l),1);doc.layers.push(l);}}}
    }
    $('.cm-state').textContent='有修改';MW.$('#undoBtn').disabled=false;MW.$('#redoBtn').disabled=true;if(page==='edit'){timeline();sync();}
  });
  let ready;
  function enter(){
    if(quickNext){quickNext=false;return;}
    if(active)return ready;
    const request=++generation;active=true;document.body.dataset.cmPage=page;MW.Perf.exit();MW.pause();MW.Dialogs.closeTour?.();document.body.dataset.composer='1';
    ready=(async()=>{
      const [catalog,v]=await Promise.all([MW.api.perfCatalog(),MW.api.perfVideos().catch(()=>({}))]);
      if(request!==generation||!active)return;
      cat=MW.Cine.extend(catalog);defs.clear();for(const f of cat.effects)defs.set(f.id,f);
      templates=cat.items.filter(i=>i.kind==='template');videos=v.videos||[];
      const at=S.selection.line, here=MW.getLine(at);
      if(instance)follow();
      if(/^\s*<compose>:/.test(here)&&(!doc||(instance&&!instance.warning&&instance.line!==at)||(!instance&&!selectedTemplate&&doc.name==='未命名演出'&&E.encode(doc)===savedState))){
        try{openLinked(at);}catch(e){error(e);}
      }
      if(!doc)replace(fresh());else{
        if(doc.fps!==fps()){head=E.frame(head*fps()/doc.fps,Math.round(doc.n*fps()/doc.fps));doc=adapted(E.encode(doc));}
        if(instance&&!instance.warning&&at===instance.line){const t=MW.stmtOfLine(at);if(t&&S.time>=t.start&&S.time<t.start+doc.n)head=E.frame(S.time-t.start,doc.n);}
        render();
      }
    })().catch(e=>{if(request===generation){exit();error(e);MW.Perf.enter();}});return ready;
  }
  function exit(){
    if(active&&doc){
      if(root.contains(document.activeElement))document.activeElement.blur();
      flushLinked();leaveFrame();
    }
    ++generation;active=false;MW.Cine.stop();motion.cancel();drag=null;stop();page='edit';delete document.body.dataset.cmPage;delete document.body.dataset.composer;A.releaseVideos();MW.Stage.invalidate();}
  async function quick(){
    if(S.mode!=='stage'){quickNext=true;await MW.setMode('stage');quickNext=false;}
    if(S.mode!=='stage')return;exit();await MW.Perf.enter();
  }
  async function edit(line,atFrame){
    const owner=S.doc,raw=MW.getLine(line);if(!['stage','avg'].includes(S.mode))await MW.setMode('stage');
    if(!['stage','avg'].includes(S.mode))return;page='edit';await enter();if(active&&owner===S.doc)try{
      if(MW.getLine(line)===raw){
        openLinked(line);
        if(Number.isFinite(atFrame))seek(atFrame);
        MW.selectLine(line,{seek:false});
      }
    }catch(e){error(e);}
  }
  function key(e,typing){
    const k=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
    if(mod&&k==='s'){e.preventDefault();document.activeElement?.blur();if(MW.Atelier.practicing)MW.Atelier.finish();else run('save');return true;}
    if(typing){if(e.key==='Enter'&&e.target.matches('#composer input')){e.preventDefault();e.target.blur();}return true;}
    if(k==='escape'){motion.cancel();if(page==='rack')openPage('edit');return true;}
    if(page==='edit'&&e.altKey&&['arrowleft','arrowright'].includes(k)){e.preventDefault();run(k==='arrowleft'?'nudgeLeft':'nudgeRight');return true;}
    if(page==='rack'&&!mod&&k==='a'){e.preventDefault();run('rackAdd:角色');return true;}
    if(page==='rack'&&!mod&&['1','2','3','4'].includes(k))return false;
    if(page==='rack'&&!(mod&&['z','y'].includes(k))){if(k==='escape')openPage('edit');return true;}
    const cmd=e.altKey&&['arrowup','arrowdown'].includes(k)?(k==='arrowup'?'up':'down'):mod?({z:e.shiftKey?'redo':'undo',y:'redo',c:'copyKey',v:'pasteKey',d:'copy'})[k]:({' ':'play',arrowleft:'prev',arrowright:'next',delete:'remove',k:'key',i:'markIn',o:'markOut'})[k];
    if(!cmd)return !['1','2','3','4'].includes(k)&&!(mod&&k==='k');
    e.preventDefault();run(cmd);return true;
  }
  function suspend(){
    const p={doc,selected,head,instance,selectedTemplate,savedState,undoStack,redoStack,page};
    cast.reset();doc=instance=null;undoStack=[];redoStack=[];selectedTemplate=savedState='';page='edit';rack.reset();return p;
  }
  function resume(p){({doc,selected,head,instance,selectedTemplate,savedState,undoStack,redoStack,page}=p);rack.reset();}
  MW.Composer={stop,reflow(){if(active&&doc&&page==='edit'&&$('#cmTracks')){timeline();sync();}},suspend,resume,run,get layer(){return current();},get onStage(){return doc?projection():null;},get active(){return active;},get linkedLine(){return instance&&!instance.warning?MW.locateRef(instance.ref):0;},get pending(){return pendingWrite;},get doc(){return doc;},get head(){return head;},get unsaved(){return !!doc&&E.encode(doc)!==savedState&&E.encode(doc)!==instance?.raw;},get canUndo(){return !!undoStack.length;},get canRedo(){return !!redoStack.length;},enter,exit,quick,edit,key,tick,undo:()=>history(),redo:()=>history(false),search(q){if(!cat)return;group='效果预设';section='全部';filter=q;library();}};
})(window.MW);

