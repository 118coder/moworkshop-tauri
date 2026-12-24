/* Spine media editor. Selection stays local until the complete batch is prepared. */
((MW)=>{
  'use strict';
  const api=MW.Spine,{esc}=MW;
  const translations=new Map(Object.entries({IDLE:'待机',LAUGH:'大笑',DESPAIR:'绝望',HATE:'厌恶',NOANI:'静止',PRIDE:'得意',SERIOUS:'严肃',SURPRISE:'惊讶',TOUCH:'触碰',HAPPY:'开心',SAD:'难过',ANGRY:'生气',SMILE:'微笑',TALK:'说话',BLINK:'眨眼'}));
  const label=name=>translations.get(name.toUpperCase())||name||'初始姿态';
  const clean=s=>s.replace(/[^\p{L}\p{N}_]+/gu,'_').replace(/^_+|_+$/g,'').slice(0,52);
  function open({editing,characters,commit}){
    const doc=MW.S.doc;
    if(!doc||MW.S.ui.previewDoc||MW.Atelier?.practicing)return MW.toast('请先回到可编辑的工程','warn');
    let model,closed=false,busy=false,token=0,raf,elapsed=0,playing=true,previous=0,options,sourceFiles=[],activeFiles=[],activeChoice=null,loading=false;
    const picked=new Set();
    MW.Dialogs.open({title:editing?'切换 Spine 差分':'导入 Spine 立绘',size:'xwide sp-window',
      sub:editing?`正在编辑 ${esc(editing.name)} · 保存会同步使用这张立绘的角色`:'选择一套骨骼、图集和贴图，预览后加入立绘库。',
      body:`<section id="sp-source" class="sp-source">
        <svg aria-hidden="true"><use href="#i-layers"/></svg><strong>把同一套 Spine 文件拖到这里</strong>
        <span>自动匹配 Spine 2.1 / 3.x / 4.0–4.3 · .skel 或 .json ＋ .atlas/.txt ＋ 全部贴图</span>
        <div><button type="button" class="btn primary" id="sp-pick">选择文件夹</button><button type="button" class="btn" id="sp-pick-files">多选文件</button></div>
        <section id="sp-source-choice" hidden>
          <label for="sp-source-set">骨骼文件</label><select id="sp-source-set" class="select"></select>
          <label for="sp-atlas-set">配套图集</label><select id="sp-atlas-set" class="select"></select>
          <button type="button" id="sp-source-use" class="btn primary">打开所选资源</button>
        </section>
        </section>
        <input type="file" hidden multiple webkitdirectory id="sp-folder"><input type="file" hidden multiple id="sp-files" accept=".skel,.bytes,.json,.atlas,.txt,.png,.webp,.jpg,.jpeg">
        <section id="sp-editor" hidden>
          <div class="sp-screen"><div class="sp-stage"><canvas id="sp-preview" aria-label="Spine 动作预览"></canvas>
            <span id="sp-caption"></span><button class="btn small" id="sp-zoom" aria-pressed="false">看表情</button></div>
            <div class="sp-controls"><button class="btn small" id="sp-play">暂停</button><input type="range" id="sp-seek" min="0" max="1000" value="0" aria-label="预览进度"><output id="sp-time"></output></div>
          </div>
          <div class="sp-fields"><div class="sp-row"><strong id="sp-meta"></strong><button class="btn small ghost" id="sp-reselect">重新选择</button></div>
            <label>立绘名称<input id="sp-name" class="input" maxlength="48" placeholder="例如 周" ${editing?'readonly':''}></label>
            <div class="sp-row"><label>皮肤<select id="sp-skin" class="select"></select></label>
            <label>播放速度<select id="sp-speed" class="select">${[.5,.75,1,1.25,1.5,2].map(n=>`<option value="${n}">${n} ×</option>`).join('')}</select></label>
            <label title="3.x 图集无 pma 标记；边缘发黑时切为预乘，边缘发亮时切为直通">Alpha<select id="sp-pma" class="select"><option value="auto">自动</option><option value="pma">预乘</option><option value="straight">直通</option></select></label></div>
            <div class="sp-row"><strong>动作差分</strong>${editing?'':'<label class="sp-check"><input id="sp-batch" type="checkbox">一次导入多个</label>'}</div>
            <div id="sp-list" role="group" aria-label="动作差分"></div>
            ${editing?'':`<label>同步添加到角色<select class="select" id="sp-actor"><option value="">只加入立绘库</option>${characters.map(n=>`<option value="${esc(n)}">${esc(n)} · 新增差分</option>`).join('')}</select></label>`}
            <details id="sp-advanced" class="sp-advanced"><summary>皮肤组合与命名图层 <span id="sp-layer-count"></span></summary>
              <p class="sp-note">动作、皮肤与附件名称原样保留。图层默认跟随动画，只有手动指定时才固定。</p>
              <fieldset id="sp-skin-mix"><legend>叠加皮肤（后选的同名部件覆盖前面的）</legend><div id="sp-skins"></div></fieldset>
              <label>搜索图层或附件<input id="sp-layer-search" class="input" type="search" placeholder="例如 眼睛、face (02)、嘴型"></label>
              <div class="sp-row"><button type="button" class="btn small" id="sp-layer-reset">全部跟随动画</button><span class="sp-note">手动指定会覆盖动作中的换图</span></div>
              <div id="sp-layers" role="group" aria-label="命名图层与附件"></div>
            </details>
            <div class="sp-note" id="sp-note"></div>
          </div>
        </section>`,
      footer:`<span id="sp-status" role="status"></span><div class="right"><button class="btn ghost" data-close>取消</button><button id="sp-save" class="btn primary" disabled>${editing?'保存差分':'加入立绘库'}</button></div>`,
      beforeClose:()=>!busy,onClose(){closed=true;token++;cancelAnimationFrame(raf);model?.release();},
      mount(box){
        const el=id=>box.querySelector('#sp-'+id),status=(s,err=false)=>{el('status').textContent=s;el('status').classList.toggle('sp-error',err);};
        const canvas=el('preview'),ctx=canvas.getContext('2d');
        const duration=()=>options.action?model.data.findAnimation(options.action)?.duration||1:1;
        const batch=()=>!!el('batch')?.checked;
        const selected=()=>batch()?[...picked]:[options.action];
        function refresh(){
          if(!model)return;
          const title=el('name').value.trim(),names=selected(),nameOK=editing||/^[\p{L}_][\p{L}\p{N}_]{0,47}$/u.test(title);
          for(const b of el('list').children){
            b.setAttribute('aria-pressed',String(names.includes(b.dataset.action)));
            b.classList.toggle('sp-current',b.dataset.action===options.action);
          }
          el('caption').textContent=label(options.action);
          el('save').disabled=busy||loading||!nameOK||!names.length;
          el('save').textContent=editing?'保存差分':`导入 ${names.length} 个立绘`;
          el('note').textContent=el('actor')?.value?`将为${el('actor').value}新增差分，保留已有设置。剧本中用 [${el('actor').value}.${label(names[0]||'')}] 切换。`:'同一角色连续说话或切换表情时，循环动作会接着播放。';
          status(!nameOK?'名称请以汉字、字母或下划线开头，只使用文字、数字和下划线。':!names.length?'请至少选一个动作。':`${model.parts.length-2} 张贴图 · ${model.data.skins.length} 套皮肤 · ${model.data.animations.length} 个动作 · ${model.data.slots.length} 个图层${model.legacyNote?' · '+model.legacyNote:''}`,!nameOK||!names.length);
        }
        function layerFields(){
          const q=el('layer-search').value.trim().toLowerCase(),all=api.layers(model,options);
          const rows=all.map((layer,index)=>({...layer,index})).filter(l=>!q||l.name.toLowerCase().includes(q)||l.attachments.some(a=>a.toLowerCase().includes(q)));
          el('layer-count').textContent=`${all.length} 层`;
          el('layers').replaceChildren(...rows.map(l=>{
            const label=document.createElement('label'),name=document.createElement('span'),select=document.createElement('select');
            name.textContent=l.name;name.title=l.name;select.className='select';select.setAttribute('aria-label',l.name+' 的附件');select.dataset.slot=l.index;
            select.add(new Option('跟随动画','auto'));select.add(new Option('隐藏图层','hide'));
            l.attachments.forEach((n,i)=>select.add(new Option(n,'a'+i)));
            if(Object.hasOwn(options.attachments||{},l.name)){
              const value=options.attachments[l.name],index=l.attachments.indexOf(value);
              if(value!==null&&index<0){const missing=new Option('当前皮肤中缺少 '+value,'missing');missing.disabled=true;select.add(missing);select.value='missing';}
              else select.value=value===null?'hide':'a'+index;
            }
            select.onchange=()=>{
              const map=new Map(Object.entries(options.attachments||{}));
              if(select.value==='auto')map.delete(l.name);
              else map.set(l.name,select.value==='hide'?null:l.attachments[+select.value.slice(1)]);
              options.attachments=Object.fromEntries(map);safeDraw();
            };
            label.append(name,select);return label;
          }));
        }
        function skinFields(){
          el('skins').replaceChildren(...model.data.skins.filter(s=>s.name!==options.skin).map(s=>{
            const label=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span');
            input.type='checkbox';input.value=s.name;input.checked=!!options.skins?.includes(s.name);text.textContent=s.name;
            input.onchange=()=>{
              const names=(options.skins||[options.skin]).filter(x=>x!==s.name);
              if(input.checked)names.push(s.name);
              options.skins=names;layerFields();safeDraw();
            };
            label.append(input,text);return label;
          }));
          el('skin-mix').hidden=model.data.skins.length<2;layerFields();
        }
        function safeDraw(updateFields=true){
          if(!model||closed||loading||el('editor').hidden)return false;
          try{draw();if(updateFields)refresh();return true;}catch(e){el('save').disabled=true;status(e.message,true);return false;}
        }
        function draw(){
          const img=api.paint(model,{...options,speed:1},elapsed);
          if(canvas.width!==img.width||canvas.height!==img.height){canvas.width=img.width;canvas.height=img.height;}
          ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0);
          const d=duration(),t=elapsed%d;el('seek').value=Math.round(t/d*1000);el('time').value=`${t.toFixed(1)} / ${d.toFixed(1)} s`;
        }
        function loop(t){
          if(closed||!model)return;
          if(playing&&!busy&&!loading&&t-previous>=1000/30){
            elapsed+=previous?(t-previous)/1000*options.speed:0;previous=t;
            if(!safeDraw(false)){playing=false;el('play').textContent='播放';}
          }
          raf=requestAnimationFrame(loop);
        }
        function show(data,config){
          model?.release();model=data;options=structuredClone(config||model.initial);elapsed=previous=0;playing=true;
          el('play').textContent='暂停';el('source').hidden=true;el('editor').hidden=false;
          el('meta').textContent=`Spine ${model.version}${model.converted?' (兼容)':''} · ${model.data.bones.length} 根骨骼`;
          el('name').value=editing?.name||clean(model.stem).replace(/^(?=\d)/,'_').slice(0,48)||'新立绘';
          el('skin').replaceChildren(...model.data.skins.map(m=>new Option(m.name==='default'?'默认皮肤':m.name,m.name)));
          el('skin').value=options.skin;el('skin').disabled=model.data.skins.length===1;el('speed').value=options.speed;
          el('pma').value=options.pma||'auto';
          picked.clear();picked.add(options.action);if(el('batch'))el('batch').checked=false;
          const list=model.data.animations.length?[...model.data.animations]:[{name:'',duration:0}];
          list.sort((a,b)=>Number(b.name===model.initial.action)-Number(a.name===model.initial.action));
          el('list').innerHTML=list.map(a=>`<button type="button" data-action="${esc(a.name)}" title="${esc(a.name)} · ${a.duration.toFixed(2)} 秒"><b>${esc(label(a.name))}</b><small>${esc(a.name||'SETUP')}</small></button>`).join('');
          el('layer-search').value='';sourceFiles=[];cancelAnimationFrame(raf);skinFields();safeDraw();raf=requestAnimationFrame(loop);
        }
        async function choose(files,choice){
          if(busy||loading||closed)return;
          const seq=++token;loading=true;status('正在识别版本、骨骼、图集和贴图…');el('save').disabled=true;
          try{
            if(files&&!choice){
              sourceFiles=files;el('source-choice').hidden=true;
              const scan=await api.inspect(files);
              if(closed||seq!==token)return;
              if(!scan.candidates.length)throw Error(scan.errors[0]?.message||'还缺 .skel 或 .json 骨骼文件。编辑器 .spine 工程需要先导出。');
              if(scan.candidates.length>1||scan.atlases.length>1){
                const sk=el('source-set'),atlas=el('atlas-set'),use=el('source-use');
                el('source').hidden=false;el('editor').hidden=true;el('source-choice').hidden=false;
                sk.replaceChildren(...scan.candidates.map(c=>new Option(`${c.name} · Spine ${c.version} · ${c.format}`,c.name)));
                atlas.replaceChildren(new Option('请选择与骨骼配套的图集',''),...scan.atlases.map(n=>new Option(n,n)));
                atlas.onchange=()=>{use.disabled=!atlas.value;};
                sk.onchange=()=>{atlas.value=api.matchingAtlas(sk.value,scan.atlases);atlas.onchange();};
                sk.onchange();status(scan.atlases.length?`找到 ${scan.candidates.length} 份骨骼和 ${scan.atlases.length} 份图集，请确认配对`:'缺少 .atlas 或 .atlas.txt 图集',!scan.atlases.length);return;
              }
              choice={skeleton:scan.candidates[0].name};
            }
            const {model:m,options:o}=files?{model:await api.read(files,choice)}:await api.load(editing.args.filepath);
            if(closed||seq!==token){m.release();return;}loading=false;
            activeFiles=files||m.parts.slice();
            activeChoice=choice?{...choice}:{skeleton:m.parts[0].name,atlas:m.parts[1].name};
            show(m,o);
          }catch(e){if(!closed&&seq===token){status(e.message,true);el('save').disabled=true;}}
          finally{loading=false;}
        }
        el('source-use').onclick=()=>choose(sourceFiles,{skeleton:el('source-set').value,atlas:el('atlas-set').value});
        el('layer-search').oninput=()=>{if(model)layerFields();};
        el('layer-reset').onclick=()=>{options.attachments={};layerFields();safeDraw();};
        el('pick').onclick=()=>el('folder').click();el('pick-files').onclick=()=>el('files').click();
        el('reselect').onclick=()=>{el('editor').hidden=true;el('source').hidden=false;el('save').disabled=true;cancelAnimationFrame(raf);el('source-choice').hidden=true;status('请选择同一套文件');};
        for(const id of ['files','folder'])el(id).onchange=e=>{const files=[...e.target.files];e.target.value='';if(files.length)choose(files);};
        const drop=el('source');for(const type of ['dragover','dragleave','drop'])drop.addEventListener(type,e=>{
          e.preventDefault();e.stopPropagation();drop.classList.toggle('sp-over',type==='dragover');if(type==='drop')choose([...e.dataTransfer.files]);
        });
        el('list').onclick=e=>{
          const btn=e.target.closest('[data-action]');if(!btn||busy)return;
          const action=btn.dataset.action;options.action=action;
          if(batch()){if(picked.has(action))picked.delete(action);else picked.add(action);}
          safeDraw();
        };
        if(!editing){el('batch').onchange=()=>{picked.clear();picked.add(options.action);safeDraw();};el('actor').onchange=safeDraw;}
        el('skin').onchange=()=>{options.skin=el('skin').value;options.skins=[options.skin];skinFields();safeDraw();};el('name').oninput=()=>safeDraw();
        el('speed').onchange=()=>{options.speed=+el('speed').value;previous=0;};
        el('pma').onchange=async()=>{
          if(!model||busy||loading||closed)return;
          const nextPma=el('pma').value,prevOpts=structuredClone(options),seq=++token;
          loading=true;status('正在切换 Alpha 预乘模式…');el('save').disabled=true;
          try{
            const m=await api.read(activeFiles,{...(activeChoice||{}),pma:nextPma});
            if(closed||seq!==token){m.release();return;}
            model?.release();model=m;options={...prevOpts,pma:nextPma};
            previous=0;loading=false;safeDraw();
          }catch(e){if(!closed&&seq===token){el('pma').value=prevOpts.pma||'auto';status(e.message,true);el('save').disabled=false;}}
          finally{loading=false;}
        };
        el('zoom').onclick=()=>{const flag=canvas.classList.toggle('sp-zoom');el('zoom').setAttribute('aria-pressed',String(flag));el('zoom').textContent=flag?'看全身':'看表情';};
        el('play').onclick=()=>{playing=!playing;previous=0;el('play').textContent=playing?'暂停':'播放';};
        el('seek').oninput=()=>{playing=false;el('play').textContent='播放';elapsed=duration()*Math.min(.99999,+el('seek').value/1000);safeDraw();};
        el('save').onclick=async()=>{
          if(closed||busy||loading||!model||el('editor').hidden||doc!==MW.S.doc||MW.S.ui.previewDoc)return;
          if(!safeDraw())return;
          const actions=selected(),name=editing?.name||el('name').value.trim(),actor=el('actor')?.value;
          const before=doc.media,chars=doc.chars,rows=[];busy=true;el('save').disabled=true;el('editor').inert=true;
          try{
            for(const [i,action] of actions.entries()){
              status(`正在保存 ${i+1} / ${actions.length}`);
              const index=Math.max(0,model.data.animations.findIndex(a=>a.name===action));
              const filename=`mwspine_${model.id}_${index}_${crypto.randomUUID().slice(0,8)}.png`;
              const blob=await api.pack(model,{...options,action});
              if(closed||doc!==MW.S.doc)throw Error('已切换工程');
              const res=await fetch('/api/media/upload?name='+encodeURIComponent(filename),{method:'POST',headers:{'X-MW-Video':'1'},body:blob});
              const body=await res.json();if(!res.ok||!body.path)throw Error(body.error?.message||'保存失败');
              const diff=clean(label(action))||'差分';
              rows.push({name:actions.length>1?name+'_'+diff:name,diff,path:body.path,view:model.view});
            }
            if(closed||doc!==MW.S.doc||doc.media!==before||doc.chars!==chars)throw Error('工程已改变，请重新选择');
            const actual=commit(rows,actor,editing);busy=false;MW.Dialogs.close(true);MW.toast(actual,'ok',3600);
          }catch(e){busy=false;el('editor').inert=false;el('save').disabled=false;status(e.message,true);}
        };
        if(editing)choose(null);
      }
    });
  }
  function preview(canvas,path){
    const started=performance.now();let last=0;
    function draw(now){
      if(!canvas.isConnected)return;
      if(now-last>33&&canvas.offsetWidth&&MW.S.mode==='normal'&&!document.querySelector('.modal-root.open .sp-window')&&!document.hidden){
        const rec=api.entry(path);
        if(rec.loadError)return;
        if(!rec.model){requestAnimationFrame(draw);return;}
        let img;
        try{img=api.paint(rec.model,rec.options,(now-started)/1000);}catch(e){MW.toast(e.message,'warn');return;}
        if(canvas.width!==img.width||canvas.height!==img.height){canvas.width=img.width;canvas.height=img.height;}
        const ctx=canvas.getContext('2d');ctx.clearRect(0,0,img.width,img.height);ctx.drawImage(img,0,0);last=now;
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }
  MW.SpineStudio={open,preview};
})(window.MW);
