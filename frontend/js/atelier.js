/* 晴窗 · 各工作区共有的操作。只在明确确认时写入工程；确认前使用独立副本。 */
(function(MW){
  'use strict';
  const {S,esc,Dialogs:D}=MW,$=s=>document.querySelector(s),svg=n=>`<svg aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const pref=(k,d)=>{try{return JSON.parse(localStorage.getItem('mw.'+k))??d;}catch{return d;}};
  const save=(k,v)=>MW.pref(k,JSON.stringify(v));
  const toastUndo=(where,what,redo)=>{
    MW.toast(`${where} · 已撤销：${what}`,'ok',5200);
    const t=$('#toastRoot')?.lastElementChild;if(!t)return;
    const b=document.createElement('button');b.className='btn small';b.textContent='重做';b.onclick=()=>{t.remove();redo();};t.appendChild(b);t.style.pointerEvents='auto';
  };
  const purposes=[['avg','duet','写一段对话','从第一句旁白开始'],['stage','kite','把立绘动起来','从五秒场景开始'],['pro','reel','剪一段现有视频','打开视频与多轨时间轴']];
  function start(){
    if(practice)return finish();
    D.closeTour();MW.pref('tourDone','1');D.open({title:'想从哪里开始？',size:'wide sw-start',body:`<div class="sw-goals">${purposes.map(([k,p,t,s])=>`<button data-purpose="${k}"><span>${svg(p)}</span><b>${t}</b><small>${s}</small></button>`).join('')}</div><div class="sw-warmup" style="margin-bottom:10px"><div><b>已有对白稿或聊天记录？</b><p>自动分集、识别角色，先看预览再保存。</p></div><button class="btn primary" id="swSmart">从稿件新建</button></div><div class="sw-warmup"><div><b>先试一遍，不动原稿</b><p>在临时副本里做好一次对碰，满意再另存。</p></div><button class="btn" id="swPractice">打开练习稿</button></div>`,footer:`<button class="btn" id="swExisting">${svg('folder')}打开已有工程</button><button class="btn ghost" id="swOpenEcho">打开 .rgpj</button><div class="right"><button class="btn ghost" id="swBlank">沿用当前模式新建</button><button data-close class="btn ghost">跳过</button></div>`,mount(box){
      box.querySelector('#swExisting').onclick=D.openProject;box.querySelector('#swOpenEcho').onclick=D.openRgpj;
      box.querySelector('#swSmart').onclick=()=>D.openSmart();
      box.querySelector('#swPractice').onclick=()=>practiceStart().catch(e=>MW.toast(e.message,'err'));
      box.querySelector('#swBlank').onclick=()=>D.openNewProject('keep');
      box.querySelectorAll('[data-purpose]').forEach(b=>b.onclick=()=>D.openNewProject(b.dataset.purpose));
    }});
  }
  async function focusPurpose(mode){
    if(mode==='keep')return MW.setMode(S.mode);
    if(mode==='avg'){S.avg.view='card';MW.selectLine(2);}
    await MW.setMode(mode);
    if(mode==='stage'){
      await MW.Composer.enter();await MW.Composer.run('page:rack');
      $('#cmRack [data-cm="rackAdd:角色"]')?.focus();
    }else if(mode==='pro'){
      MW.Timeline.openAddVideo('video.play');setTimeout(()=>$('#modalBox input:not([type=hidden])')?.focus(),110);
    }else {
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(S.mode!=='avg')return;
        const t=$('#avgBlocks [data-edit="2"],#avgBlocks [data-blank="2"]');t?.focus();t?.select?.();
      }));
    }
  }
  let practice, switching=false;
  async function practiceStart(){
    if(practice||switching)return;switching=true;
    try{
      const r=await MW.api.sample();if(!r.doc)throw Error('示例未读到，请重试');
      D.close();MW.pause();const mode=S.mode, inEdit=MW.Composer.active,page=document.body.dataset.cmPage;
      if(MW.Perf.pending)await MW.Perf.pending;MW.Perf.exit();
      if(inEdit)MW.Composer.exit();if(MW.Composer.pending)await MW.Composer.pending;
      const norm=window.MWEcho?.state;
      practice={doc:S.doc,source:S.source,episodes:S.episodes,selection:{...S.selection},time:S.time,mode,inEdit,page,wasHome:!!MW.Home?.active,
        ui:{dirty:S.ui.dirty,saveError:S.ui.saveError,lastSaved:S.ui.lastSaved},undo:S.undo,redo:S.redo,workspace:MW.Composer.suspend(),
        avg:structuredClone(S.avg),normal:norm&&{tabs:norm.tabs,active:norm.active,sel:norm.sel,page:norm.page,selDiff:norm.selDiff,lineSel:norm.lineSel}};
      S.doc=structuredClone(r.doc);S.doc.meta.name='第一场戏 · 练习稿';S.source=null;S.episodes=[];S.ui.dirty=false;S.undo=[];S.redo=[];S.time=0;S.selection.line=2;
      if(MW.Home?.active)MW.Home.enter();
      MW.emit('project',{});MW.emit('history');MW.emit('save-state');
      document.body.dataset.practice='1';$('#swExercise').hidden=false;
      await MW.compileNow();MW.emit('doc');await MW.setMode('stage');await MW.Composer.enter();await MW.Composer.run('battle');
    }finally{switching=false;}
  }
  function finish(){
    if(!practice||switching)return;
    D.open({title:'结束练习？',sub:'原工程和原来的撤销记录会一起恢复。另存时会把尚未应用的上场动作写进练习副本。',size:'narrow',body:'<label class="field">另存为<input id="swPracticeName" class="input" value="我的第一场戏"></label>',footer:'<button class="btn ghost" id="swDiscard">不保存，回到原稿</button><div class="right"><button class="btn primary" id="swKeep">另存练习稿</button></div>',mount(box){
      const leave=async keep=>{
        if(!practice||switching)return;switching=true;
        try{
          if(MW.Perf.pending)await MW.Perf.pending;MW.Perf.exit();
          if(MW.Composer.pending)await MW.Composer.pending;
          if(keep){
            const name=box.querySelector('input').value.trim();if(!name||!/^[\p{L}\p{N}_·-]{1,54}$/u.test(name))throw Error('请用汉字、字母、数字、中点、短横线或下划线命名');
            const list=await MW.api.projects();if(list.projects.some(p=>p.name.toLowerCase()===name.toLowerCase()))throw Error('已有同名工程，请另选一个名字');
            const copy=structuredClone(S.doc);copy.meta.name=name;const c=MW.Composer;
            if(!c.linkedLine && c.onStage?.layers.length){
              const rows=copy.rgl.split('\n'),end=rows.findLastIndex(x=>/^\s*#e\s*$/i.test(x));
              rows.splice(end<0?rows.length:end,0,MW.SceneEngine.encode(c.onStage));copy.rgl=rows.join('\n');
            }
            await MW.api.save(name,copy);
          }
          D.close();MW.pause();if(MW.Composer.active)MW.Composer.exit();const p=practice;practice=null;
          MW.Composer.suspend();Object.assign(S,{doc:p.doc,source:p.source,episodes:p.episodes,time:p.time,undo:p.undo,redo:p.redo});
          Object.assign(S.selection,p.selection);Object.assign(S.ui,p.ui);MW.Composer.resume(p.workspace);
          delete document.body.dataset.practice;$('#swExercise').hidden=true;MW.emit('project',{});
          Object.assign(S.avg,p.avg);if(p.normal)Object.assign(window.MWEcho.state,p.normal);
          if(p.wasHome&&MW.Home?.show){await MW.Home.show();}
          else{
            await MW.compileNow();MW.emit('doc');await MW.setMode(p.mode);
            if(p.inEdit){await MW.Composer.enter();if(p.page==='rack')await MW.Composer.run('page:rack');}
          }
          MW.emit('history');MW.emit('save-state');MW.toast(keep?'练习稿已另存，已回到原工程':'已回到原工程');
        }catch(e){MW.toast(e.message,'warn');}finally{switching=false;}
      };
      box.querySelector('#swDiscard').onclick=()=>leave(false);box.querySelector('#swKeep').onclick=()=>leave(true);
    }});
  }
  const isDraft=()=>MW.Composer?.active&&!MW.Composer.linkedLine;
  function locator(){
    const b=$('#swOrigin');if(!S.doc||!b)return;
    const num=MW.Composer?.linkedLine&&MW.Composer.active?MW.Composer.linkedLine:S.selection.line;
    const list=MW.lines();let chapter='开场';for(let i=0;i<num;i++){const m=list[i]?.match(/^\s*#s\s*(.+)$/i);if(m)chapter=m[1];}
    const raw=MW.getLine(num);const text=raw.includes('<compose>:')?'演出 · '+((MW.ShowSyntax?.composeInfo(raw)?.name)||''):MW.CommandZh.show(raw.replace(/^\[[^\]]+\](?:<[^>]*>)?[:：]/,'')).slice(0,34);
    b.textContent=isDraft()?'独立草稿 · 尚未写入此行':`${chapter.slice(0,19)} · ${num?`第 ${num} 行`:'未选中'}${text?' · '+text:''}`;
    b.title=(isDraft()?'独立草稿，尚未写入此行。':'')+'点此回到来源：'+(num||1)+' · '+text;b.onclick=()=>locate(num);
  }
  async function locate(line){
    D.close();if(MW.Composer?.active)MW.Composer.exit();
    const rows=MW.lines();let n=MW.clamp(line||1,1,rows.length);
    while(n>1&&/^\s*#\s*mw-(?:pos:|track:|dialog:|fragment\b)/i.test(rows[n-1]))n--;
    MW.selectLine(n);S.avg.view='card';await MW.setMode('avg');
    requestAnimationFrame(()=>{const el=$(`#avgBlocks [data-line="${n}"]`);el?.scrollIntoView({block:'center'});el?.focus({preventScroll:true});});
  }
  function matrix(){
    const c=MW.Composer,d=c?.doc,slots=d?.layers.filter(l=>MW.Containers.isSlot(l))||[],wait=slots.filter(l=>l.off), live=slots.filter(l=>!l.off),hasAudio=d?.layers.some(l=>l.type==='音效'&&!l.off)||/"类型":"音效"|(?:Audio|BGM)\s*\(/.test(S.doc.media+'\n'+S.doc.rgl)||/\{[^}]*\*[^}]*\}/.test(S.doc.rgl);
    const rows=[['上场角色与动作',d?`${live.length} 个容器`:'按模板保存','仅已应用','仅已应用'],['候场容器与动作',`${wait.length} 个容器`,'不含','不含'],['图片和视频','只存引用','只存引用','复制素材'],['配音和音乐',d?.layers.some(l=>l.type==='音效')?'音效引用':'不含','只存引用',hasAudio?'按引用打包':'暂无音轨'],['对白、角色表与参数','不含','只存剧本','完整工程']];
    return `<details class="sw-matrix"><summary>这次带走什么？${d&&!c.linkedLine?'　·　独立草稿还未应用':''}</summary><table><thead><tr><th>保存内容</th><th>模板</th><th>剧本</th><th>工程包</th></tr></thead><tbody>${rows.map(([name,...cols],i)=>`<tr><th>${name}</th>${cols.map((x,j)=>`<td><button data-take="${i===1?'template':i===0&&isDraft()?'apply':i===0&&j===0?'template':i===4&&j===1?'rgl':'pack'}">${x}</button></td>`).join('')}</tr>`).join('')}</tbody></table><p>点表格选择合适的保存方式。候场内容请另存模板，导出前先应用要分享的演出。</p></details>`;
  }
  function bindMatrix(box){box.querySelectorAll('[data-take]').forEach(b=>b.onclick=async()=>{
    const what=b.dataset.take;
    if(['rgl','pack'].includes(what)){
      const targetFmt=what==='rgl'?'rgpj':what;
      const btn=box.querySelector(`[data-fmt="${targetFmt}"]`)||box.querySelector(`[data-fmt="${what}"]`);
      if(btn)return btn.click();
      return;
    }
    D.close();
    if(!MW.Composer.active){await MW.setMode('stage');await MW.Composer.enter();}
    const t=$(`[data-cm="${what==='template'?'save':'apply'}"]`);t?.scrollIntoView({block:'nearest'});t?.focus();MW.toast(what==='template'?'确认名称后点「保存模板」':'核对落点后点「应用到剧本」');
  });}
  async function compat(box){
    const panel=box.querySelector('#swCompat');panel.hidden=false;panel.textContent='逐行校对回声语法…';
    try{
      const snapshot=S.doc.rgl,r=await MW.api.exportDoc(S.doc,'rgl-echo',false);if(!panel.isConnected||snapshot!==S.doc.rgl)return;
      const original=snapshot.split('\n'),rows=r.content.split('\n').slice(1);let chapter;const chapters=[];
      const group=name=>{chapter={name,yes:[],no:[]};chapters.push(chapter);};group('开场');
      rows.forEach((s,i)=>{const m=s.match(/^\s*#s\s*(.+)/);if(m)group(m[1]);const ext=s.startsWith('# [摸工坊扩展] ')||/^\s*#\s*mw-(?:dialog|pos|track|style|continuity)\b/i.test(s);if(!ext&&(!s.trim()||s.trimStart().startsWith('#')))return;chapter[ext?'no':'yes'].push(i);});
      const row=i=>`<button data-jump="${i+1}" title="查看第 ${i+1} 行"><b>${i+1}</b> ${esc(MW.CommandZh.show(original[i]||'').slice(0,64))}</button>`;
      panel.innerHTML=`<b>回声兼容预览</b><p>直接识别的指令仍需对应素材。注释只负责保留效果，回声中不播放；删掉标记注释就不能还原。</p>`+chapters.filter(c=>c.yes.length+c.no.length).map(c=>`<details><summary>${esc(c.name)}　·　直接识别 ${c.yes.length}　·　仅注释 ${c.no.length}</summary><div><section><b>可直接识别</b>${c.yes.map(row).join('')}</section><section><b>只保留为注释</b>${c.no.map(row).join('')}</section></div></details>`).join('');
      panel.onclick=e=>{const b=e.target.closest('[data-jump]');if(b)locate(+b.dataset.jump);};
    }catch(e){panel.textContent='兼容预览失败：'+e.message;}
  }
  // 术语提示只使用本地 SVG。焦点与悬停共享；系统减少动画时呈现起止两格。
  let helpTimer,owner;
  const helpTexts={curve:['缓动','控制两帧间的快慢；平滑时起步、刹车都轻。'],blend:['滤色','黑色变透明，亮部叠到画面。适合火花和闪光。'],key:['关键帧','记住现在的位置。挪到下一帧再拖动，自动补出中间动作。']};
  const dismiss=()=>{clearTimeout(helpTimer);$('#swTerm')?.remove();owner=null;};
  function explain(e){
    const el=e.target.closest?.('[data-term],[data-pose="e"],[data-l="blend"],#cmKeyBtn');if(!el||el===owner)return;dismiss();owner=el;
    helpTimer=setTimeout(()=>{
      if(!el.isConnected)return;const key=el.dataset.term||(el.id==='cmKeyBtn'?'key':el.dataset.l?'blend':'curve'),[term,info]=helpTexts[key];
      const a=document.createElement('aside');a.id='swTerm';a.setAttribute('role','tooltip');a.innerHTML=`<b>${term}</b><div class="sw-demo ${key}"><i></i><i></i></div><p>${info}</p>`;
      document.body.appendChild(a);const r=el.getBoundingClientRect();Object.assign(a.style,{left:MW.clamp(r.left,8,innerWidth-a.offsetWidth-8)+'px',top:(r.top>a.offsetHeight+10?r.top-a.offsetHeight-7:r.bottom+7)+'px'});
    },e.type==='focusin'?220:680);
  }
  for(const type of ['pointerover','focusin'])document.addEventListener(type,explain);
  for(const type of ['pointerout','focusout'])document.addEventListener(type,e=>{if(owner?.contains(e.target)&&!owner.contains(e.relatedTarget))dismiss();});
  let focusBefore,shown=false;
  function helpOff(){if(!shown)return;shown=false;$('#swKeys')?.remove();if(focusBefore?.isConnected)focusBefore.focus({preventScroll:true});}
  function helpOn(){
    focusBefore=document.activeElement;shown=true;
    const map={'#undoBtn':'Ctrl Z','#redoBtn':'Ctrl Y','#exportBtn':'Ctrl E','#playBtn':'空格','#cmPlay':'空格','[data-cm="up"]':'Alt ↑','[data-cm="down"]':'Alt ↓','[data-cm="prev"]':'←','[data-cm="next"]':'→','[data-cm="marquee"]':'Shift 拖','[data-cm="save"]':'Ctrl S','[data-cm="rackAdd:角色"]':'A','#libTabs [data-tab=video]':'Alt V','[data-cm="copy"]':'Ctrl D'};
    for(let i=1;i<=4;i++)map[`#modeSwitch button:nth-child(${i})`]=String(i);
    const hints=document.createElement('div');hints.id='swKeys';document.body.append(hints);
    for(const [q,k] of Object.entries(map)){
      if(MW.Composer.active&&q==='#exportBtn')continue;
      const a=[...document.querySelectorAll(q)].find(b=>b.getClientRects().length&&!b.matches(':disabled'));if(!a)continue;
      const r=a.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      if(!a.contains(document.elementFromPoint(x,y)))continue;
      const tip=document.createElement('kbd');tip.textContent=k;tip.style.left=x+'px';tip.style.top=(r.top>30?r.top-16:r.bottom)+'px';hints.appendChild(tip);
    }
  }
  document.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){dismiss();if(shown){helpOff();e.preventDefault();e.stopImmediatePropagation();return;}}
    if(e.target?.matches?.('textarea,select,input,[contenteditable=true]')||$('#modalRoot.open')||$('#wbMenu'))return;
    if(e.key==='?'){e.preventDefault();e.stopImmediatePropagation();if(!shown)helpOn();}
    if(S.mode==='pro'&&e.altKey&&e.code==='KeyV'){e.preventDefault();MW.Timeline.openAddVideo();}
  },true);
  document.addEventListener('keyup',e=>{if(e.key==='?'||e.code==='Slash')helpOff();},true);window.addEventListener('blur',helpOff);
  document.addEventListener('focusin',e=>{if(e.target?.matches?.('button:focus-visible,input:focus-visible,select:focus-visible,[tabindex="0"]:focus-visible'))e.target.scrollIntoView({block:'nearest',inline:'nearest'});});
  // 屏幕档位切换时分别记忆两种工作区的属性抽屉。
  const layoutKey=()=>`drawer.${MW.Composer?.active?'scene':'pro'}.${Math.round(innerWidth/100)}x${Math.round(innerHeight/100)}`;
  function drawer(){
    const cm=MW.Composer?.active&&document.body.dataset.cmPage==='edit',pro=S.mode==='pro';
    const small=!document.body.dataset.workbench&&!document.body.dataset.focus&&(cm||pro)&&(innerWidth<1280||innerHeight<720);const handle=$('#swDrawer');handle.hidden=!small;
    if(!small){delete document.body.dataset.drawer;return;}
    const open=pref(layoutKey(),false);document.body.dataset.drawer=open?'open':'closed';handle.setAttribute('aria-expanded',String(open));
    const label=cm?MW.Composer.layer?.name:(MW.segmentOfLine(S.selection.line)?.dialogue?.speaker||`第 ${S.selection.line||1} 行`);
    handle.textContent=(open?'收起 › ':'‹ ')+(cm?'预设/素材':('属性 · '+(label||'未选择')));
  }
  $('#swDrawer').onclick=()=>{save(layoutKey(),document.body.dataset.drawer!=='open');drawer();MW.Stage.resize();};
  window.addEventListener('resize',drawer);
  $('#swExercise').onclick=finish;$('#swOrigin').onclick=()=>locate(S.selection.line);
  $('#swNew').onclick=start;
  $('#swSave').onclick=()=>{if(practice)return finish();if(MW.Composer?.active)return MW.Composer.run('save');MW.saveProject();};
  for(const e of ['mode','doc','selection','compiled'])MW.on(e,()=>{locator();drawer();});
  MW.Atelier={start,focusPurpose,practiceStart,finish,get practicing(){return !!practice;},matrix,bindMatrix,compat,toastUndo,drawer,locator,locate,pref,save,svg};
})(window.MW);
