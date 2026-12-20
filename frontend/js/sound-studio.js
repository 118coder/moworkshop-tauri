/* 非破坏性段落声音编辑。只写用户改动的那一类指令，保留另一类的句序。 */
((MW)=>{
  'use strict';
  const {esc,S,SoundMagic:M}=MW;
  const names=Object.keys(M.presets);
  const slider=(id,label,min,max,unit='')=>`<label class="sm-slider">${label}<input type="range" id="sm-${id}" min="${min}" max="${max}"><output for="sm-${id}" data-unit="${unit}"></output></label>`;
  const options=items=>items.map(([value,label])=>`<option value="${esc(value)}">${esc(label)}</option>`).join('');
  function insertion(lines,line){
    const i=line-1;
    return i&&/^\s*<at>:/i.test(lines[i-1])?i-1:i;
  }
  function open(from=S.selection.line,to=from,editor,picked,opts={}){
    if(!S.doc||S.ui.previewDoc||MW.Atelier?.practicing||(S.avg?.debug&&S.mode==='avg'))return MW.toast('请先回到可编辑的剧本','warn');
    const doc=S.doc,text=doc.rgl,lines=text.split('\n');
    const dialogue=[];
    for(let i=0;i<lines.length;i++)if(/^\s*\[/.test(lines[i])&&MW.parseLine(lines[i]).type==='dialog')dialogue.push(i+1);
    const span=dialogue.filter(n=>n>=from&&n<=to),chosen=picked?span.filter(n=>picked.has(n)):span;
    const sparse=chosen.length!==span.length,selected=chosen.length;
    const line=chosen[0]??(!picked&&to===from?dialogue.find(n=>n>=from):null);
    if(!line)return MW.toast('请先选中一段有对白的剧本','warn');
    const idx=dialogue.indexOf(line),available=dialogue.length-idx;
    const at=insertion(lines,line),defs=M.definitions(text);
    const active=M.rules().get(line)||{};
    let fx=active.fx||M.parse('# 音效魔术:原声');
    let beat=active.beat||M.parse('# 节奏音:关闭');
    let presetFx=false,presetBeat=false;
    if(opts && opts.beatName && M.beatAssetName(opts.beatName)){
      const base=beat.name==='关闭'?{every:3,first:3,gap:102,tone:0,volume:62,mode:'替换'}:beat;
      const first=Math.max(1,Math.min(base.first||3,Math.max(1,available)));
      const preset=M.parse(`# 节奏音:${M.quote(opts.beatName)} 每几轮播放一次节奏音=${base.every||3} 从第几句开始=${first} 间距=${base.gap??102} 音高=${base.tone??0} 音量=${base.volume??62} 模式=${base.mode==='空白'?'替换':base.mode}`);
      if(preset){beat=preset;presetBeat=true;}
    }
    if(opts && opts.fxName){
      const preset=M.parse('# 音效魔术:'+opts.fxName);
      if(preset){fx=preset;presetFx=true;}
    }
    const count=selected>1?selected:1;
    const cards=[...defs.keys(),...M.combos.keys()].map(name=>{
      const [f,b]=M.resolve('音效魔术',name,defs);
      return `<button type="button" data-sm-combo="${esc(name)}" aria-pressed="false">${esc(name)}<small>${esc([f.name,b?.name].filter(Boolean).join(' · '))}</small></button>`;
    }).join('');
    const assets=S.summary?.mediaByType?.Audio||[];
    const choices=M.beats.map(n=>[n,n]);
    for(const n of assets)if(!choices.some(([v])=>v===n))choices.push([n,'素材 · '+n]);
    if(!choices.some(([n])=>n===beat.name))choices.push([beat.name,beat.name.startsWith('音效/')?'素材 · '+beat.name.slice(3):beat.name+'（未绑定）']);
    const sentence=MW.parseLine(lines[line-1]);
    const sample=MW.plain(sentence.text).slice(0,76),speaker=sentence.speakers[0]?.name||'旁白';
    if(S.playing)MW.pause();
    MW.Sound.stopAudition();MW.Sound.cancelSpeak();
    let closed=false,timer,live=false;
    MW.Dialogs.open({title:'音效魔术',size:'wide',sub:`第 ${line} 行起 · ${esc(speaker)}　${esc(sample)}`,
      body:`<div class="sm-studio">
        <div class="sm-scope"><b>应用范围</b><select class="select" id="sm-range" aria-label="应用范围">
          <option value="one">仅这一句</option><option value="count">连续数句</option><option value="all">从这里往后</option></select>
          <label id="sm-count-wrap"><input id="sm-count" class="input" type="number" min="1" max="99999" value="${count||Math.min(available,6)}"> 句</label>
          <span id="sm-summary"></span></div>
        <section id="sm-combos"><h3>组合预设 <button class="btn small" id="sm-third">静两句，响一句</button></h3>
          <div class="sm-presets sm-bundles">${cards}</div>
        </section>
        <section id="sm-fx"><h3>对白变声 <button class="btn small ghost" id="sm-reset">恢复预设</button></h3>
          <div class="sm-presets sm-voices" role="group" aria-label="变声预设">${names.map(n=>`<button type="button" data-sm-name="${n}" title="${M.presets[n][3]}" aria-pressed="false">${n}</button>`).join('')}</div>
        </section>
        <details id="sm-tune" ${opts?.beatName?'open':''}><summary>调音与节奏 <span id="sm-current"></span></summary>
        <div class="sm-columns">
          <section id="sm-voice"><h3>变声参数</h3>
            ${slider('mix','强度',0,100,'%')}${slider('pitch','音高',-12,12,' 半音')}${slider('echo','回声',0,90,'%')}
          </section>
          <section id="sm-beat"><h3>节奏音</h3>
            <label class="sm-field">声音<select id="sm-name" class="select">${options(choices)}</select></label>
            <label class="sm-field">遇到原录音时<select id="sm-mode" class="select">${options([['空白','空白：保留原录音，只给没录音的句子补节奏'],['替换','替换：只播节奏音，原录音静音'],['叠加','叠加：保留原录音，再叠加节奏音']])}</select></label>
            <div class="sm-repeat"><label title="每隔几句有效对白响一次（1=每句都响）">每 <input id="sm-every" type="number" class="input" min="1" max="999"> 句响一次</label>
              <label title="一个周期里从第几句先响，不能大于「每」">从第 <input id="sm-first" type="number" class="input" min="1" max="999"> 句起先响</label></div>
            <div class="sm-pulses" id="sm-pulses" role="img"></div>
            ${slider('gap','字间距',45,380,' ms')}${slider('tone','音高',-12,12,' 半音')}${slider('volume','音量',0,100,'%')}
          </section>
        </div></details>
        <details id="sm-custom"><summary>自定义预设与剧本指令</summary>
          <label class="sm-save">存为组合<input id="sm-alias" class="input" maxlength="24" placeholder="可选，例如 夜巡" autocomplete="off"></label>
          <pre id="sm-code"></pre>
        </details>
        <p class="sm-note" id="sm-note" role="status"></p>
      </div>`,
      footer:`<button class="btn" id="sm-play"><svg><use href="#i-play"/></svg>试听音色</button><button class="btn ghost" id="sm-stop">停止</button>
        <div class="right"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="sm-apply">写入剧本</button></div>`,
      onClose(){closed=true;clearTimeout(timer);MW.Sound.stopAudition();},
      mount(box){
        const el=id=>box.querySelector('#sm-'+id),val=id=>el(id).value;
        let editFx=presetFx,editBeat=presetBeat,editRange=false,combo='';
        if(sparse){
          el('range').replaceChildren(new Option('仅所选卡片','count'));
          el('range').disabled=el('count').disabled=true;
        }
        function setCount(n){
          el('range').value=sparse?'count':n===1?'one':n?'count':'all';
          if(n)el('count').value=n;
        }
        setCount(count);
        if(presetBeat&&!sparse)setCount(0);
        function setFx(r){
          fx=r;
          for(const b of box.querySelectorAll('[data-sm-name]'))b.setAttribute('aria-pressed',String(b.dataset.smName===fx.name));
          for(const id of ['mix','pitch','echo']){el(id).value=fx[id];el(id).disabled=fx.name==='原声';}
        }
        setFx(fx);
        function setBeat(r){
          beat=r;
          if(![...el('name').options].some(o=>o.value===r.name))el('name').add(new Option(r.name+'（未绑定）',r.name));
          for(const id of ['name','mode','every','first','tone','gap','volume'])el(id).value=r[id];
        }
        setBeat(beat);
        const alias=()=>val('alias').trim();
        function commands(i=0){
          const name=alias()||combo,one=sparse||fx.count===1;
          const items=[];
          if(alias())items.push({definition:M.definition(name,fx,beat)});
          const paired=!!alias()||combo&&editBeat;
          if(editFx||name)items.push({kind:'音效魔术',value:name||M.short(fx)});
          if(paired)items.push({kind:'节奏音',omit:true});
          if((editBeat&&!paired)||(paired&&sparse&&i&&beat.every>1)){
            const first=1+((beat.first-1-i)%beat.every+beat.every)%beat.every;
            items.push({kind:'节奏音',value:M.short({...beat,first})});
          }
          const edits=items.filter(v=>v.kind),out=items.filter(v=>v.definition).map(v=>v.definition);
          const row=lines[(sparse?chosen[i]:line)-1];
          if(one&&edits.length)out.push(M.writeInline(row,edits,defs));
          else for(const e of edits)if(!e.omit)out.push(`<全局:${e.kind}=${e.value}${fx.count?' 句数='+fx.count:''}>`);
          return {one,edits,out};
        }
        const current=()=>MW.segmentOfLine(line);
        const recording=()=>{const seg=current();return seg?.dialogue&&MW.Sound.originalTracks(seg).find(c=>c.voice);};
        function refresh(){
          const n=val('range')==='one'?1:val('range')==='count'?+val('count'):0;
          el('count-wrap').hidden=val('range')!=='count';
          el('summary').textContent=sparse?'按剧本顺序计数，跳过未选对白':`本集最多覆盖 ${Math.min(available,n||available)} 句对白`;
          fx=M.parse(`# 音效魔术:${fx.name} 强度=${val('mix')} 音高=${val('pitch')} 回声=${val('echo')} 句数=${n}`);
          beat=M.parse(`# 节奏音:${M.quote(val('name'))} 每几轮播放一次节奏音=${val('every')} 从第几句开始=${val('first')} 音高=${val('tone')} 间距=${val('gap')} 音量=${val('volume')} 模式=${val('mode')} 句数=${n}`);
          const off=beat.name==='关闭',asset=!!M.beatAssetName(beat.name);
          for(const id of ['mode','first','every','tone','gap','volume'])el(id).disabled=off||asset&&id==='gap';
          el('first').max=beat.every;
          for(const o of box.querySelectorAll('.sm-slider output'))o.textContent=o.previousElementSibling.value+o.dataset.unit;
          const inherited=!editBeat&&active.beat;
          const pattern=Array.from({length:12},(_,i)=>{
            if(i>=available)return false;
            if(inherited){
              const r=M.rules().get(sparse?chosen[i]:dialogue[idx+i]);
              return r?.beat&&r.beat.name!=='关闭'&&r.beat.volume&&M.hit(r.beat,r.ordinal);
            }
            return !off&&!!beat.volume&&(!n||i<n)&&M.hit(beat,i+1);
          });
          el('pulses').innerHTML=pattern.map((yes,i)=>`<span class="${yes?'hit':''}">${i+1}</span>`).join('');
          el('pulses').setAttribute('aria-label',off?'节奏已关闭':'前十二句的节奏位置 '+pattern.flatMap((on,i)=>on?[i+1]:[]).join('、'));
          el('current').textContent=[fx.name,off?'':beat.name,off||beat.every===1?'':`每 ${beat.every} 句`].filter(Boolean).join(' · ');
          const selectedCombo=combo||(!editFx&&!editBeat&&active.fx?.preset);
          for(const b of box.querySelectorAll('[data-sm-combo]'))b.setAttribute('aria-pressed',String(selectedCombo===b.dataset.smCombo));
          const {edits,out}=commands();
          el('code').textContent=(sparse&&edits.length?`逐句写入 ${selected} 张卡片，首句指令如下\n`:'')+(out.join('\n')||'选好声音后，这里会显示将写入的指令。');
          const nameError=alias()&&(defs.has(alias())?'此名称已经在剧本中使用。请换个名字，或直接编辑原定义。':!M.validName(alias())?'请用汉字、字母、数字、短横线或下划线命名，避开内置名称。':'');
          const invalid=(!el('count-wrap').hidden&&(!val('count')||!el('count').validity.valid))||!off&&['first','every'].some(id=>!val(id)||!el(id).validity.valid);
          const missed=(editBeat||alias())&&!off&&beat.first>Math.min(available,n||available);
          el('apply').disabled=!edits.length||invalid||!!missed||!!nameError;
          const note=invalid?'请检查句数。第一次响的位置应在一个周期之内。':missed?'范围太短，节奏音一次也不会响。请增加句数或提前首响。':
            off&&!recording()?'这句没有录音，试听用森林语示范。变声适用于对白录音和节奏音；系统朗读请先生成并绑定 WAV 录音。':
            asset?'素材在命中的句首播放一次，最长到本句结束。':off?'变声只作用于对白录音，保留原文件和背景音乐。':
            `${inherited?'沿用剧本节奏，当前是第 '+active.ordinal+' 句。':'从第 '+beat.first+' 句开始，每 '+beat.every+' 句一轮播放一次节奏音（「从第几句开始」=每轮第几句开始响，「每几轮播放一次节奏音」=几句一轮）。'}只数对白，跳过注释和指令。${beat.mode==='空白'?'空白模式：有录音的句子保留原声，只给无声句补节奏。':beat.mode==='替换'?'替换模式：只播节奏音，原录音静音。':'叠加模式：保留原录音并叠加节奏音。'}`;
          el('note').textContent=nameError||note;
        }
        async function listen(){
          if(closed)return;
          live=true;clearTimeout(timer);
          const voice=recording();
          const demo=beat.name==='关闭'&&!voice;
          const test=demo?M.parse('# 节奏音:森林语'):beat;
          const seg=current()?.dialogue?current():{dialogue:sentence};
          const clips=M.arrange(seg,voice?[voice]:[],{fx,beat:test,ordinal:test.first});
          if(!clips.length){MW.Sound.stopAudition();el('note').textContent='当前音量为零。';return;}
          try{await MW.Sound.auditionVoice(clips,Math.max(1.2,(MW.stmtOfLine(line)?.frames||90)/(S.tl?.fps||30)));}
          catch(e){if(!closed)el('note').textContent=e.message;}
        }
        function change(){
          refresh();if(live){clearTimeout(timer);timer=setTimeout(listen,130);}}
        el('combos').onclick=e=>{
          const name=e.target.closest('[data-sm-combo]')?.dataset.smCombo;if(!name)return;
          const [f,b]=M.resolve('音效魔术',name,defs);combo=name;
          setFx(f);editFx=true;editBeat=!!b;
          setBeat(b||active.beat||M.parse('# 节奏音:关闭'));
          if(!sparse&&!editRange&&selected<=1)setCount(b&&b.first>1?0:1);
          change();listen();
        };
        el('fx').onclick=e=>{
          const name=e.target.closest('[data-sm-name]')?.dataset.smName||(e.target===el('reset')&&fx.name);
          if(!name)return;
          if(name==='原声'&&(combo||active.beat?.preset)){
            setBeat(M.parse('# 节奏音:关闭'));editBeat=true;
          }
          combo='';setFx(M.parse('# 音效魔术:'+name));editFx=true;change();
        };
        el('third').onclick=()=>{
          combo='';if(val('name')==='关闭')el('name').value='哒哒哒';
          el('mode').value='替换';el('every').value=el('first').value=3;
          if(!sparse&&selected<=1&&!editRange&&val('range')==='one')el('range').value='all';
          editRange=true;
          editBeat=true;change();
        };
        box.querySelector('.sm-studio').oninput=e=>{
          const t=e.target;
          if(t===el('alias')){refresh();return;}
          if(el('voice').contains(t)){combo='';editFx=true;}
          else if(el('beat').contains(t)){
            combo='';
            if(t===el('every')&&+t.value>0&&+val('first')>+t.value)el('first').value=t.value;
            editBeat=true;
          }else{
            editRange=true;
            if(!editBeat&&!editFx){editBeat=!!active.beat;editFx=!!active.fx;}
          }
          change();
        };
        el('play').onclick=listen;
        el('stop').onclick=()=>{live=false;clearTimeout(timer);MW.Sound.stopAudition();};
        el('apply').onclick=async()=>{
          if(S.doc!==doc||doc.rgl!==text||S.ui.previewDoc||MW.Atelier?.practicing||(S.mode==='avg'&&S.avg?.debug))return MW.toast('剧本已变动，请重新选段','warn');
          const rows=[],moved=new Map(),replacements=new Map();
          const {one,edits,out}=commands();
          const add=one?out.slice(0,-1):out;
          if(one){
            for(const [i,n] of (sparse?chosen:[line]).entries())replacements.set(n,commands(i).out.at(-1));
          }else{
            // 本句原有的同类标签优先级更高，切换范围时一并更新起点。后面的手动例外保留。
            replacements.set(line,M.writeInline(lines[line-1],edits.map(e=>({...e,omit:true})),defs));
            // 只复用最近的同范围指令。组合与定义保持原顺序。
            const used=new Set();
            for(let i=at-1;i>=0;i--){
              const prior=M.directives(lines[i],defs);if(!prior.length)break;
              const kind=prior[0].kind,blocked=used.has(kind);
              for(const r of prior)used.add(r.kind);
              if(blocked||prior.length!==1||prior[0].count!==fx.count||combo)continue;
              const j=add.findIndex(row=>row.startsWith(`<全局:${kind}=`));
              if(j<0)continue;
              if(alias())continue;
              replacements.set(i+1,add.splice(j,1)[0]);
            }
          }
          for(let i=0;i<lines.length;i++){
            if(i===at)rows.push(...add);
            rows.push(replacements.get(i+1)??lines[i]);moved.set(i+1,rows.length);
          }
          const target=moved.get(line);
          MW.Dialogs.close();
          if(editor)editor(rows.join('\n'),moved);
          else{
            await MW.mutateScript(()=>rows,'音效魔术',{select:target,relocate:n=>moved.get(n)});
            if(S.doc!==doc||S.selection.line!==target)return;
            if(S.mode==='avg')MW.AVG.selectRange(target,moved.get(Math.max(line,to)),picked&&new Set(chosen.map(n=>moved.get(n))));
            MW.selectLine(target,{seek:false,reveal:false});
          }
          MW.toast('声音设置已写入剧本，撤销可还原');
        };
        refresh();el('play').focus({preventScroll:true});
      }
    });
  }
  MW.SoundStudio={open};
})(window.MW);
