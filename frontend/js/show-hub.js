/* One visual entry for reusable performances and multi-character dialogue setup. */
(function(MW){
  'use strict';
  const {esc,S}=MW;
  let opening=false;
  function characters(){return [...new Set((S.summary?.characters||[]).map(c=>c.name).filter(n=>n&&n!=='KP'))];}
  function dialogueLines({names,speakers,lines=[],seats=4,layout='arc',weaken='dim',seconds=.35,host='',mode='turn'}){
    names=[...new Set(names)].filter(n=>typeof n==='string'&&n.trim());
    if(!names.length||names.length>10)throw Error('请选择 1–10 位参与角色');
    const known=new Set(characters());if(names.some(n=>!known.has(n)||/[\[\]\r\n,，]/.test(n)))throw Error('参与角色已变化，请重新选择');
    const count=Math.max(2,Math.min(10,Math.round(Number(seats)||names.length)));
    const kind=mode==='host'?'host':count===2?'turn':'turn'+count;
    const fps=S.tl?.fps||30,dur=Math.max(0,Math.min(120,Math.round((Number(seconds)||0)*fps)));
    const parameters=[`layout=${['linear','arc','two_row','court'].includes(layout)?layout:'arc'}`,`weaken=${['dim','opacity','blur','exit','none'].includes(weaken)?weaken:'dim'}`,`dur=${dur}`];
    if(mode==='host'){if(!names.includes(host))throw Error('请选择参与角色中的常驻主角');parameters.push('host='+host);}
    const order=speakers??names;if(!order.length)throw Error('请至少添加一句发言');
    if(order.some(n=>!names.includes(n)))throw Error('发言顺序包含未参与的角色');
    if(order.length>80)throw Error('单次最多插入 80 句，后续可继续添加');
    const rows=['<interactive:settings>:double',`<interactive:${kind}:settings>:${parameters.join(',')}`];
    // Silent participants join the first dialogue. Only its first speaker owns the bubble/audio.
    order.forEach((name,i)=>{
      const rest=i?[]:names.filter(n=>n!==name);
      if(mode==='host')rest.sort((a,b)=>Number(b===host)-Number(a===host));
      const text=String(lines[i]||'').trim()||name+'的台词';
      if(/[\r\n]/.test(text))throw Error('每句台词请写在一行内');
      rows.push(`[${[name,...rest.slice(0,mode==='host'?1:count-1)].join(',')}]:${text}`);
    });
    rows.push(`<interactive:${kind}>:off`);return rows;
  }
  async function open(tab='templates',anchorLine=S.selection.line,returnFocus){
    if(opening||!S.doc||S.ui.previewDoc)return;opening=true;
    const owner=S.doc,source=MW.EditWorkspace.active,line=Math.min(MW.lines().length,Math.max(0,anchorLine||0)),ref=line?MW.lineRef(line):null;
    let closed=false,raf=0,iv=null,preview=null,epoch=0,busy=false,selected=MW.ShowRecipes.list[0],order=[],names=[],lines=[],cast=[],lastFrame=-1;
    const anchor=()=>{if(S.doc!==owner||MW.EditWorkspace.active!==source)throw Error('工程或编辑来源已切换，请重新打开');const at=ref?MW.locateRef(ref):0;if(ref&&!at)throw Error('原位置已删除，请重新选择插入位置');return at;};
    const insert=async rows=>{const at=anchor();await MW.insertLine(at,rows.join('\n'),'插入演出组合');};
    let catalog;try{catalog=await MW.api.perfCatalog();S.perfCatalog??=catalog;}catch(e){opening=false;return MW.toast(e.message,'warn');}
    if(S.doc!==owner){opening=false;return;}
    const recipes=[...MW.ShowRecipes.list,...MW.ShowRecipes.library(catalog.items||[])];
    const chars=characters();names=chars.slice(0,Math.min(4,chars.length));order=[...names];
    const portrait=name=>{const c=S.summary?.characters.find(c=>c.name===name);return c?.portraits?.[c.subtype]||c?.portraits?.default||S.summary?.mediaAssets?.[c?.animation]||'';};
    try{MW.Dialogs.open({title:'演出与互动',size:'xwide show-hub',sub:'选模板、换角色、调节奏。组合在同一个片段内完成。',
      body:`<div class="sh-tabs" role="tablist" aria-label="演出工具"><button type="button" role="tab" data-sh-tab="templates">组合模板</button><button type="button" role="tab" data-sh-tab="dialogue">多人互动</button></div>
      <section id="sh-templates" class="sh-content"><div class="sh-choices"><label>找一个演出<input id="sh-search" class="input" type="search" placeholder="情绪、镜头、受击、回忆"></label><select class="select" id="sh-library" aria-label="模板来源"><option value="">全部模板</option><option>组合推荐</option><option>内置模板</option><option>我的模板</option></select><label>表演角色<select id="sh-actor" class="select"><option value="">跟随当前画面</option>${chars.filter(portrait).map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select></label><div id="sh-recipes"></div></div>
      <div class="sh-detail"><canvas id="sh-preview" width="1920" height="1080" aria-label="组合模板动态预览"></canvas><h3 id="sh-name"></h3><p id="sh-hint"></p><div id="sh-parts" class="sh-parts"></div><p class="sh-note">插入会带上预览中的背景和角色。双击片段进入演出台，可叠加效果并另存为自己的模板。</p></div></section>
      <section id="sh-dialogue" class="sh-content" hidden><div class="sh-choices"><fieldset><legend>参与角色 · 最多 10 人</legend><div id="sh-cast">${chars.map(n=>`<label class="sh-person"><input type="checkbox" value="${esc(n)}" ${names.includes(n)?'checked':''}>${esc(n)}</label>`).join('')||'<p>请先在角色表添加角色。</p>'}</div></fieldset>
      <div class="sh-field-row"><label>同时在场<select id="sh-seats" class="select">${Array.from({length:9},(_,i)=>i+2).map(n=>`<option value="${n}" ${n===Math.max(2,names.length)?'selected':''}>${n} 人</option>`).join('')}</select></label><label>对话方式<select id="sh-mode" class="select"><option value="turn">轮流发言</option><option value="host">主角常驻</option></select></label></div>
      <label id="sh-host-field" hidden>常驻主角<select id="sh-host" class="select"></select></label>
      <label>站位阵型<select id="sh-layout" class="select"><option value="arc">弧形站位 · 3–5 人</option><option value="linear">左右排开</option><option value="two_row">前后双排 · 6–8 人</option><option value="court">三阶错落 · 9–10 人</option></select></label>
      <div class="sh-field-row"><label>未发言时<select id="sh-weaken" class="select"><option value="dim">柔和变暗</option><option value="opacity">半透明</option><option value="blur">景深模糊</option><option value="exit">暂时退场</option><option value="none">保持原样</option></select></label><label>交接时间 / 秒<input id="sh-duration" class="input" type="number" min="0" max="4" step=".05" value=".35"></label></div>
      <h3>发言顺序与台词</h3><div id="sh-add-speaker" class="sh-parts"></div><div id="sh-order" class="sh-order"></div></div><div class="sh-detail"><canvas id="sh-dialogue-preview" width="1920" height="1080" aria-label="多人站位与发言切换预览"></canvas><p class="sh-note">点名字试演。超出席位的角色会在发言时登场，主角常驻模式保留两个席位。末句后关闭互动。</p><div id="sh-speakers" class="sh-parts"></div></div></section>`,
      footer:'<span id="sh-status" role="status"></span><div class="sh-footer"><button type="button" class="btn ghost" data-close>取消</button><button type="button" id="sh-stack" class="btn">叠加到播放头</button><button type="button" id="sh-after" class="btn">接在演出末尾</button><button type="button" id="sh-insert" class="btn primary">插入当前内容</button></div>',
      beforeClose:()=>!busy,onClose(){closed=true;opening=false;cancelAnimationFrame(raf);iv?.stop();if(returnFocus&&S.doc===owner&&MW.EditWorkspace.active===source)queueMicrotask(returnFocus);},
      mount(box){
        const el=id=>box.querySelector('#sh-'+id),status=t=>el('status').textContent=t;
        const values=()=>({names,speakers:order,lines,seats:+el('seats').value,mode:el('mode').value,host:el('host').value,layout:el('layout').value,weaken:el('weaken').value,seconds:+el('duration').value});
        function previewDialogue(focus=order[0]){
          const settings=values(),host=settings.mode==='host',count=host?2:settings.seats;
          el('seats').disabled=host;el('host-field').hidden=!host;
          const pool=[...new Set([...(host?[settings.host]:[]),focus,...order,...names])].filter(n=>names.includes(n));
          cast=pool.slice(0,count);iv?.stop();
          iv=MW.InteractivePreview.create(el('dialogue-preview'),{seats:count,host,labels:cast,portraits:cast.map(portrait),order:order.map(n=>cast.indexOf(n)).filter(i=>i>=0)});
          iv.set({...settings,dur:Math.round(settings.seconds*(S.tl?.fps||30))});
          if(cast.includes(focus))iv.jump(cast.indexOf(focus));if(tab==='dialogue')iv.start();
        }
        function castFields(){
          for(let i=order.length-1;i>=0;i--)if(!names.includes(order[i])){order.splice(i,1);lines.splice(i,1);}
          const prev=el('host').value;el('host').replaceChildren(...names.map(n=>new Option(n,n)));if(names.includes(prev))el('host').value=prev;
          el('speakers').innerHTML=names.map((n,i)=>`<button type="button" class="btn small" data-sh-speak="${i}">${esc(n)}</button>`).join('');
          el('add-speaker').innerHTML=names.map((n,i)=>`<button type="button" class="btn small" data-sh-add="${i}">＋ ${esc(n)}</button>`).join('');orderFields();
        }
        function orderFields(){
          el('order').innerHTML=order.map((n,i)=>`<div><span>${i+1}. ${esc(n)}</span><input class="input" data-sh-line="${i}" aria-label="第 ${i+1} 句台词" placeholder="${esc(n)}的台词" value="${esc(lines[i]||'')}"><button type="button" class="btn small ghost" data-sh-up="${i}" ${i===0?'disabled':''} aria-label="将第 ${i+1} 句上移">↑</button><button type="button" class="btn small ghost" data-sh-remove="${i}" aria-label="移除第 ${i+1} 句">×</button></div>`).join('')||'<p class="sh-note">点上面的角色名，添加第一句。</p>';
          previewDialogue();
        }
        el('order').oninput=e=>{if(e.target.dataset.shLine!=null)lines[+e.target.dataset.shLine]=e.target.value;};
        function chooseRecipe(id){
          selected=recipes.find(r=>r.id===id);preview=null;lastFrame=-1;
          el('recipes').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.recipe===id)));
          el('preview').getContext('2d').clearRect(0,0,1920,1080);
          el('name').textContent=selected?.name||'没有匹配的模板';el('parts').replaceChildren();el('hint').textContent='';
          if(!selected)return;
          try{
            preview=MW.ShowRecipes.build(selected,S.tl?.fps||30,line,portrait(el('actor').value));epoch=performance.now();
            el('hint').textContent=selected.hint+' · '+Number((preview.n/preview.fps).toFixed(2))+' 秒';
            const labels=selected.parts?.map(([fx])=>MW.ShowSyntax.find(fx)?.name||fx)||preview.layers.map(l=>l.name);
            el('parts').replaceChildren(...labels.slice(0,12).map(label=>{const b=document.createElement('span');b.textContent=label;return b;}));
          }catch(e){el('hint').textContent=e.message;}
        }
        function recipeList(){
          const q=el('search').value.trim().toLowerCase(),group=el('library').value;
          const visible=recipes.filter(r=>(!group||group===(r.item?r.group:'组合推荐'))&&[r.name,r.hint,r.group].join(' ').toLowerCase().includes(q));
          el('recipes').innerHTML=visible.map(r=>`<button type="button" data-recipe="${r.id}" aria-pressed="${r===selected}"><b>${esc(r.name)}</b><span>${esc(r.hint)}</span><small>${esc(r.group)}${r.seconds?' · '+r.seconds+' 秒':''}</small></button>`).join('')||'<p>换个关键词或模板来源试试。</p>';
          if(!visible.includes(selected))chooseRecipe(visible[0]?.id);
        }
        function setTab(t){tab=t;box.querySelectorAll('[data-sh-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.shTab===t)));el('templates').hidden=t!=='templates';el('dialogue').hidden=t!=='dialogue';for(const id of ['stack','after'])el(id).hidden=t!=='templates'||!MW.Composer.active;iv?.stop();if(t==='dialogue')iv?.start();el('insert').textContent=t==='templates'?'插入演出片段':'插入对话段';status(`将在${source==='timeline'?'自由编排':'剧本'}第 ${line} 行之后插入`);}
        box.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||busy)return;
          if(b.dataset.shTab)setTab(b.dataset.shTab);
          if(b.dataset.recipe)chooseRecipe(b.dataset.recipe);
          if(b.dataset.shSpeak!=null){const name=names[+b.dataset.shSpeak];if(cast.includes(name))iv?.jump(cast.indexOf(name));else previewDialogue(name);}
          if(b.dataset.shAdd!=null){if(order.length>=80)return status('单次最多 80 句');order.push(names[+b.dataset.shAdd]);orderFields();}
          if(b.dataset.shRemove!=null){order.splice(+b.dataset.shRemove,1);lines.splice(+b.dataset.shRemove,1);orderFields();}
          if(b.dataset.shUp!=null){const i=+b.dataset.shUp;[order[i-1],order[i]]=[order[i],order[i-1]];[lines[i-1],lines[i]]=[lines[i],lines[i-1]];orderFields();}
        });
        el('cast').onchange=e=>{const checked=[...el('cast').querySelectorAll(':checked')];if(checked.length>10){e.target.checked=false;return status('最多选 10 位角色');}names=checked.map(c=>c.value);if(e.target.checked&&order.length<80)order.push(e.target.value);castFields();};
        for(const id of ['seats','layout','weaken','duration','mode','host'])el(id).onchange=()=>{el('host-field').hidden=el('mode').value!=='host';previewDialogue();};
        el('library').onchange=recipeList;el('actor').onchange=()=>chooseRecipe(selected?.id);el('search').oninput=recipeList;
        async function apply(kind){if(busy)return;busy=true;box.querySelectorAll('.sh-footer button').forEach(b=>b.disabled=true);
          try{anchor();if(tab==='templates'&&!preview)throw Error('请先选择可用的模板');if(kind==='stack'||kind==='after'){MW.Composer.stackRecipe(selected,kind==='after',preview);}
            else if(tab==='dialogue')await insert(dialogueLines(values()));
            else await insert([MW.SceneEngine.encode({...preview,extra:{...preview.extra,实例编号:MW.SceneEngine.newId('instance')}})]);
            busy=false;MW.Dialogs.close(true);MW.toast('已添加，可撤销','ok');
          }catch(e){status(e.message);busy=false;box.querySelectorAll('.sh-footer button').forEach(b=>b.disabled=false);}}
        el('insert').onclick=()=>apply('insert');el('stack').onclick=()=>apply('stack');el('after').onclick=()=>apply('after');
        recipeList();chooseRecipe(selected.id);castFields();setTab(tab);
        let lastDraw=-100;function tick(time){if(closed)return;if(time-lastDraw>=32&&tab==='templates'&&preview&&!document.hidden){try{const t=Math.floor((time-epoch)*(preview.fps||30)/1000)%preview.n;if(t!==lastFrame){lastDraw=time;lastFrame=t;MW.SceneEngine.render(el('preview').getContext('2d'),preview,t,false,'模板预览');}}catch(e){status(e.message);}}raf=requestAnimationFrame(tick);}raf=requestAnimationFrame(tick);
      }
    });}catch(e){closed=true;opening=false;cancelAnimationFrame(raf);iv?.stop();throw e;}
  }
  document.addEventListener('click',e=>{const b=e.target.closest('[data-show-hub]');if(b)open(b.dataset.showHub).catch(e=>MW.toast(e.message,'warn'));});
  MW.ShowHub={open,dialogueLines};
})(window.MW);
