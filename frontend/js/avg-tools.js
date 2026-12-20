/* AVG 的写作辅助与单帧校样。所有写操作走同一个剧本事务；试排、排查和预览只画到临时画布。 */
(function(MW){
  'use strict';
  const {S,clamp,esc,Dialogs:D,Atelier:H}=MW,$=s=>document.querySelector(s),fps=()=>S.tl?.fps||30;
  const hint=msg=>MW.toast(msg,'warn'),isDialog=p=>p?.type==='dialog',onAvg=()=>S.mode==='avg'&&!MW.Composer?.active&&!MW.AVG.state.debug;
  const bgNames={'bg:street':'雪夜街道','bg:hall':'宅邸大厅','bg:study':'书房','bg:window':'窗前','bg:void':'空场景',white:'白场',black:'黑场'};
  const sceneTitle=k=>bgNames[S.summary?.mediaAssets?.[k]||k]||bgNames[String(k||'').replace(/^bg_/,'bg:')]||k;
  // 使用浏览器自带的中文拼音排序分区，不向网络发送角色名。
  const initialsCache=new Map(),compare=new Intl.Collator('zh-CN-u-co-pinyin',{sensitivity:'base'}).compare;
  const starts=[...'阿八擦搭蛾发噶哈击喀垃妈拿哦啪七然撒塌挖昔压匝'],latin='abcdefghjklmnopqrstwxyz';
  function initials(name){
    if(initialsCache.has(name))return initialsCache.get(name);
    const value=[...String(name)].map(ch=>{if(!/\p{Script=Han}/u.test(ch))return ch.toLowerCase();let i=0;for(let n=1;n<starts.length;n++){if(compare(ch,starts[n])<0)break;i=n;}return latin[i];}).join('');
    initialsCache.set(name,value);return value;
  }
  const people=()=>[...new Set((S.summary?.characters||[]).map(c=>c.name).filter(Boolean))];
  const label=(who,sub)=>who+(!sub||sub==='default'?'':'.'+sub);
  const writeSafe=()=>onAvg()&&!S.ui.previewDoc;
  function compose(){
    if(!writeSafe())return;
    const line=S.selection.line||1,source=S.doc,owner=source.rgl,raw=MW.getLine(line),p=MW.parseLine(raw),recent=[...new Set(MW.lines().slice(0,line).reverse().map(s=>MW.parseLine(s).speakers?.[0]?.name).filter(Boolean))];
    const cast=[...new Set([...recent,...people()])];if(!cast.length)cast.push('旁白');let chosen=cast[0],variant=p.speakers?.[0]?.subtype||'default';
    D.open({title:'写对白',size:'wide',sub:`第 ${line} 行${/^\s*#e\b/.test(raw)?'前':'后'}插入。每行一句，可以一次贴入多行。`,body:`<div class="sw-compose"><nav><input class="input" id="swWhoSearch" placeholder="姓名 / 拼音首字母" aria-label="查找人物"><div id="swPeople"></div></nav><section><div><b id="swWriter"></b><select id="swWriterFace" aria-label="表情"></select></div><textarea id="swLines" placeholder="输入对白，回车换句…" rows="6" aria-label="批量对白"></textarea><small>Ctrl + Enter 写入 · 可到右侧单独调整表情、站位与显隐</small></section></div>`,footer:'<button data-close class="btn ghost">取消</button><div class="right"><button class="btn primary" id="swWrite">插入对白</button></div>',mount(box){
      const q=s=>box.querySelector(s),text=q('#swLines'),field=q('#swWhoSearch'),faces=q('#swWriterFace');
      const draw=()=>{
        const query=field.value.trim().toLowerCase();q('#swPeople').innerHTML=cast.map((n,i)=>n.toLowerCase().includes(query)||initials(n).includes(query)?`<button data-author="${i}" class="${n===chosen?'on':''}">${esc(n)}<small>${esc(initials(n))}</small></button>`:'').join('')||'没有匹配角色';
        q('#swWriter').textContent=chosen;const list=MW.variantsOf(chosen);if(!list.includes(variant))variant=list[0]||'default';faces.innerHTML=(list.length?list:['default']).map(x=>`<option value="${esc(x)}" ${variant===x?'selected':''}>${esc(x==='default'?'默认':x)}</option>`).join('');
        q('#swPeople').querySelectorAll('button').forEach(b=>b.onclick=()=>{chosen=cast[+b.dataset.author];variant='default';draw();text.focus();});
      };
      draw();field.oninput=draw;faces.onchange=()=>{variant=faces.value;};field.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'){e.preventDefault();q('#swPeople button')?.click();}};
      q('#swWrite').onclick=async()=>{if(!writeSafe()||S.doc!==source||owner!==S.doc.rgl)return hint('剧本已变动，请先核对插入位置');
        const arr=text.value.split(/\r?\n/).filter(x=>x.trim()).map(x=>`[${label(chosen,variant)}]:${x}`);if(!arr.length)return hint('先写一句对白');
        let at=line;while(at>0&&/^\s*(?:#e\b|#\s*mw-(?:pos|dialog|track):|<at>:)/.test(MW.getLine(at)))at--;
        D.close();await MW.insertLineBefore(at+1,arr.join('\n'),'添加 '+arr.length+' 句对白');MW.AVG.enter();MW.selectLine(at+1);
      };
      text.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();q('#swWrite').click();}};
    }});
  }
  function toggleActor(line){
    const raw=MW.getLine(line),p=MW.parseLine(raw);if(!isDialog(p)||!p.speakers.length)return;
    const s=p.speakers[0],hidden=s.alpha===0;
    const next=raw.replace(/^(\s*\[)([^,\]]+)/,(_,prefix)=>prefix+s.name+(hidden?'':'(0)')+(s.subtype!=='default'?'.'+s.subtype:''));
    return MW.replaceLine(line,next,hidden?'显示本句立绘':'仅隐藏本句立绘');
  }
  // 读取声轨中声明的秒数；若没有星标，仅为选中的对白按需读本地音频头。
  const spoken=new Map();
  function measureVoice(p){const key=p.sounds?.[0]?.split(';')[0]?.trim().replace(/^['"]|['"]$/g,''),path=S.summary?.mediaAssets?.[key]||key;return {key,path};}
  function stress(line,text,raw=MW.getLine(line)){
    const seg=MW.segmentOfLine(line),p=MW.parseLine(raw),speed=Math.max(1,+MW.getOv(line)?.textSpeed||seg?.dialogue?.speed||220),count=Array.from(MW.plain(text).replace(/[\s^]/g,'')).length;
    const {path}=measureVoice(p),voice=Math.max(0,...(p.sounds||[]).map(x=>Number(x.match(/;\s*\*([.\d]+)/)?.[1])||0))||spoken.get(path)||0;
    const read=Math.max(.3,count*60/speed),display=(MW.stmtOfLine(line)?.frames??seg?.frames??0)/fps(),gap=Math.abs(read-voice),warn=voice>0?gap>Math.max(.8,Math.min(read,voice)*.25):read>display+.55;
    const msg=voice>0?`配音 ${voice.toFixed(1)} 秒`:`约 ${read.toFixed(1)} 秒读完`;
    return {count,voice,read,speed,display,warn,msg,path};
  }
  function meter(b){
    if(!isDialog(b.parsed))return '';
    const s=stress(b.line,b.text,b.raw);return `<button type="button" class="sw-meter ${s.warn?'warn':''}" data-pressure="${b.line}" title="按每分钟 ${s.speed} 字估算 · 点击试排">${esc(s.msg)}</button>`;
  }
  function refreshMeter(line,text){const b=$(`[data-pressure="${line}"]`);if(!b)return;const state=stress(line,text);b.classList.toggle('warn',state.warn);b.textContent=state.msg;}
  function voice(line){
    const raw=MW.getLine(line),p=MW.parseLine(raw);if(!isDialog(p)||!p.sounds?.length)return;
    const {path}=measureVoice(p);if(!path||spoken.has(path)||!(/\.(?:mp3|wav|m4a|ogg|flac|aac|opus|wma|aiff|aif|m4b)$/i.test(path))||/^(?:https?:|data:|blob:|\/\/)/i.test(path))return;
    const el=new Audio();el.preload='metadata';spoken.set(path,0);el.onloadedmetadata=()=>{if(Number.isFinite(el.duration)){spoken.set(path,el.duration);if(MW.getLine(line)===raw)refreshMeter(line,p.text);}el.removeAttribute('src');};el.src=MW.assetURL(path);
  }
  function pressure(line){
    const raw=MW.getLine(line),owner=S.doc,d=MW.dialogParts(raw);if(!d)return;if(MW.TrackState.isLocked(MW.stmtOfLine(line)?.track||0))return hint('本句所在轨道已锁定');
    const s=stress(line,d.text,raw),duration=Math.max(Math.round(s.display*fps()),Math.ceil((Math.max(s.voice,s.read)+.5)*fps())),txt=Array.from(d.text);
    const canSplit=txt.length>=2&&!/\[(?:\/?(?:b|i|fg|bg|fs|u|x|a))\b/.test(d.text);
    const between=txt.slice(0,-1).flatMap((v,i)=>/[，。？！；：…,.!?]/.test(v)?[i+1]:[]);
    let cut=between.sort((a,b)=>Math.abs(a-txt.length/2)-Math.abs(b-txt.length/2))[0]||Math.ceil(txt.length/2);
    D.open({title:'台词试排 · 第 '+line+' 行',sub:`按每分钟 ${s.speed} 字估算。${esc(s.msg)}。确认前不改原稿。`,body:`<div id="swTempo"><section><b>延长显示</b><p>${s.display.toFixed(2)} 秒 → ${(duration/fps()).toFixed(2)} 秒</p><div class="sw-time-compare"><i style="width:${Math.min(100,s.display*fps()/duration*100)}%"></i><i></i></div></section><section><b>拆成两句</b><div id="swTwo"></div>${canSplit?`<input aria-label="断句位置" type="range" min="1" max="${txt.length-1}" value="${cut}">`:'<p>单字或带格式的台词请手动选择断句位置。</p>'}<p>${s.voice||MW.parseLine(raw).sounds.length?'整段配音保留在第一句，不截断、不重复。建议先把录音拆成两段。':'沿用同一说话人和表情。'}</p></section></div>`,footer:`<button class="btn ghost" data-close>只看预览</button><div class="right"><button class="btn" id="swSplit" ${canSplit?'':'disabled'}>拆成两句</button><button class="btn primary" id="swExtend" ${duration<=Math.round(s.display*fps())?'disabled':''}>延长显示</button></div>`,mount(box){
      const halves=()=>[txt.slice(0,cut).join(''),txt.slice(cut).join('')],draw=()=>{box.querySelector('#swTwo').innerHTML=halves().map(x=>`<p>${esc(x)}</p>`).join('');};draw();
      const range=box.querySelector('input');if(range)range.oninput=()=>{cut=+range.value;draw();};
      const valid=()=>writeSafe()&&S.doc===owner&&MW.getLine(line)===raw;
      box.querySelector('#swExtend').onclick=async()=>{if(!valid())return hint('原句已变化');D.close();await MW.Timeline.trimLine(line,duration);MW.AVG.enter();};
      box.querySelector('#swSplit').onclick=async()=>{if(!valid()||!canSplit)return;const [first,second]=halves(),style=d.suffix.replace(/\{[^}]*\}/g,'');if(!first.trim()||!second.trim())return hint('请让两句都有内容');
        D.close();await MW.mutateScript(a=>{a.splice(line-1,1,d.prefix+first+d.suffix,d.prefix+second+style);},'对白拆成两句',{select:line,relocate:n=>n>line?n+1:n});MW.AVG.enter();};
    }});
  }
  function continuity(b){
    if(!isDialog(b.parsed))return '';
    const cur=MW.PosState.get(b.line),name=b.parsed.speakers[0]?.name;if(!cur.pos||!name)return '';
    const rows=MW.lines();let prev;
    for(let i=b.line-2;i>=0;i--){const p=MW.parseLine(rows[i]);if(p.what==='background'||p.chapter||p.cmd==='compose')break;if(isDialog(p)){if(p.speakers?.[0]?.name===name)prev=i+1;break;}}
    if(!prev)return '';
    const old=MW.PosState.get(prev),left=x=>['left','cleft'].includes(x),right=x=>['right','cright'].includes(x);
    if(!(left(cur.pos)&&right(old.pos)||right(cur.pos)&&left(old.pos)))return '';
    if(MW.getLine(cur.line).includes(`allow=${old.pos}:${cur.pos}`))return '';
    return `<section class="sw-jump" data-from-line="${prev}" data-to-line="${b.line}"><b>${esc(name)} 从${left(old.pos)?'左侧跳到右侧':'右侧跳到左侧'}</b><div>${[prev,b.line].map(n=>`<figure><canvas width="288" height="162" data-jump-frame="${n}"></canvas><figcaption>第 ${n} 行</figcaption></figure>`).join('')}</div><button data-keep-place>沿用上一句</button><button data-intended>有意换位</button></section>`;
  }
  function inspect(one){
    if(!one||!writeSafe())return;
    const pane=$('#avgInspector');if(!pane)return;voice(one.line);
    if(isDialog(one.parsed)){
      const controls=pane.querySelector('.avg-insp-ops')||pane,person=one.parsed.speakers?.[0];
      controls.insertAdjacentHTML('afterbegin',`<button data-rig-line="${one.line}">${esc(MW.Rig.label(MW.Rig.get(one.line)))}</button><button data-swap-who="${one.line}">${one.kind==='narration'?'旁白转角色':'换角色'}</button>${one.kind==='dialog'?`<button data-hide-who="${one.line}">${person?.alpha===0?'恢复本句立绘':'本句隐藏立绘'}</button>`:''}<button data-pressure-open="${one.line}">台词试排</button>`);
      pane.querySelector('.avg-head')?.insertAdjacentHTML('afterend',continuity(one));
      for(const c of pane.querySelectorAll('[data-jump-frame]')){const seg=MW.segmentOfLine(+c.dataset.jumpFrame);if(seg)c.getContext('2d').drawImage(MW.Stage.renderThumb(seg,288,162),0,0);}
    }
    if(one.parsed?.what==='background'){
      const m=one.parsed.method?.match(/^([\w_]+)(?:=(\d+))?/),cur=m?.[1]||'cross',src=one.parsed.target;
      const opt=(k,label,v)=>`<option value="${esc(k)}" ${k===v?'selected':''}>${esc(label)}</option>`;
      const names=[...new Set([src,...(S.summary?.mediaByType?.Background||[])])];
      pane.querySelector('.avg-head')?.insertAdjacentHTML('afterend',`<div class="sw-scene" data-scene="${one.line}"><label>布景<select id="swBack">${names.map(k=>opt(k,sceneTitle(k),src)).join('')}</select></label><label>过渡<select id="swCross">${[['cross','叠化'],['replace','直接切换'],['black','黑场']].map(([k,text])=>opt(k,text,cur)).join('')}</select></label><label>秒<input type="number" step="0.1" min="0" max="60" value="${+((+(m?.[2]||24))/fps()).toFixed(2)}" id="swSceneSec"></label><button class="btn" id="swSceneSet">采用</button></div>`);
    }
  }
  // 卡片只为滚动到视野中的演出生成三帧；整个列表复用一块合成画布。
  let observer,thumbFilm,revision=0;
  function story(b){return `<div class="sw-story" data-story="${b.line}"><b>${esc(b.text)}</b><div>${['开始','峰值','结束'].map(s=>`<figure><canvas width="240" height="135"></canvas><figcaption>${s}</figcaption></figure>`).join('')}</div><details><summary>查看中文参数</summary></details></div>`;}
  function cards(){
    const token=++revision;observer?.disconnect();const scenes=document.querySelectorAll('#avgBlocks [data-story]');if(!scenes.length)return;
    observer=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;const el=entry.target;observer.unobserve(el);
      try{
        const raw=MW.getLine(+el.dataset.story),d=MW.SceneEngine.decode(raw),video=d.layers.find(l=>l.type==='视频'&&!l.hidden&&!l.off),fx=d.layers.find(l=>l.type==='效果'&&!l.hidden&&!l.off);
        const peak=video?video.a+Math.floor((video.b-video.a)*.25):d.markers?.[0]?.t??(fx?Math.floor((fx.a+fx.b)/2):Math.floor(d.n/2));
        const times=[0,Math.min(d.n-1,peak),d.n-1],texts=['开始','峰值','结束'];
        el.querySelector('details').ontoggle=e=>{const wrap=e.target;if(wrap.open&&!wrap.querySelector('pre')){const pre=document.createElement('pre');pre.textContent=MW.CommandZh.chinese(raw);wrap.append(pre);}};
        let pass=0;function draw(){
          if(token!==revision||!el.isConnected||!onAvg())return;
          if(!thumbFilm){thumbFilm=document.createElement('canvas');thumbFilm.width=1920;thumbFilm.height=1080;}
          const g=thumbFilm.getContext('2d');el.querySelectorAll('canvas').forEach((c,i)=>{
            MW.SceneEngine.render(g,d,times[i],false,'分镜'+i);const dest=c.getContext('2d');dest.clearRect(0,0,c.width,c.height);dest.drawImage(thumbFilm,0,0,c.width,c.height);
            c.nextElementSibling.textContent=texts[i]+' '+(times[i]/d.fps).toFixed(2)+' 秒';
          });if(++pass<4)setTimeout(draw,pass*180);
        }
        requestAnimationFrame(draw);
      }catch{el.textContent='演出参数不完整，请在源码中检查第 '+el.dataset.story+' 行';}
    }},{root:$('#avgBlocks .avg-block-list'),rootMargin:'90px'});scenes.forEach(c=>observer.observe(c));
  }
  // 常驻效果可以与台词同帧开始，甚至没有自己的 segment；按编译后的排程重放写入关系。
  // 用最终有效值过滤已关掉的效果，短时事件由真正的绘制管线提供。
  const moods={memory:'bloom blur vignette mono',dream:'bloom blur vignette',tense:'speed vignette dim',horror:'film vignette dim scan',retro:'film bars scan vignette',cyber:'ca scan bloom'};
  const lenses=new Set('film ca bloom blur mono invert pixel speed godray bgblur scan mask bars vignette dim grade'.split(' '));
  function influences(t=S.time){
    const current=MW.segAt(t);if(!current)return [];
    const rows=MW.lines(),active=new Map(),sc=current.scene||{},lines=new Set(MW.Stage.liveCues(current,t).map(x=>x.c.line));
    const tracks=MW.TrackState.read(),steps=(S.tl.stmts||[]).filter(st=>st.start<=t&&!st.muted&&!tracks[st.track]?.mute).sort((a,b)=>a.start-b.start||a.line-b.line);
    const add=(k,n)=>active.set(k,n);let transition=0;
    const actionOf=raw=>{
      const t=String(raw||'').trim(); if(!t.startsWith('<fx:'))return null;
      const close=t.indexOf('>:'); if(close<0)return null;
      const head=t.slice(4,close), eq=head.indexOf('=');
      return {id:(eq<0?head:head.slice(0,eq)).trim(), body:t.slice(close+2)};
    };
    for(const st of steps){
      const n=st.line,raw=rows[n-1]?.trim()||'';if(!raw.startsWith('<'))continue;
      const act=actionOf(raw);
      if(act){
        const id=act.id;
        if(id==='fx.clear'){for(const k of [...lenses,'weather'])active.delete(k);}
        else if(id.startsWith('fx.')){const kind=id.slice(3);
          if(Object.hasOwn(moods,kind)){for(const k of ('grade '+moods[kind]).split(' '))add(k,n);}
          else if(lenses.has(kind))add(kind,n);
          else if(st.start+st.frames>t&&st.frames>1)lines.add(n);
        }
        else if(id.startsWith('trans.'))transition=n;
        else if(id==='weather.clear')active.delete('weather');
        else if(id.startsWith('weather.'))add('weather',n);
        else if(id==='prop.clear')active.delete('prop');
        else if(id.startsWith('prop.'))add('prop',n);
        else if(id.startsWith('camera.')){const kind=id.slice(7);
          if(kind==='reset'){for(const k of [...active.keys()])if(k.startsWith('camera.'))active.delete(k);}
          else if(kind!=='shake')add('camera.'+kind,n);
        } else if(id.startsWith('curtain.')){if(id!=='curtain.open')add('curtain',n);}
        else if(id.startsWith('text.'))add('title',n);
        else if(id.startsWith('video.')){if(st.start+st.frames>t)lines.add(n);}
        else if(id.startsWith('act.')){if(st.start+st.frames>t)lines.add(n);}
        continue;
      }
      if(raw.startsWith('<compose>:')){if(st.start+st.frames>t)lines.add(n);continue;}
      if(raw.startsWith('<background>')){
        add('background',n);active.delete('transition');
        if(transition&&st.start+st.frames>t)add('transition',transition);transition=0;
      } else if(raw.startsWith('<animation>'))add('animation',n);
      else if(raw.startsWith('<bubble>'))add('bubble',n);
    }
    for(const [k,n] of active){
      const value=sc.lens?.[k]??sc[k];
      if(lenses.has(k)&&(!value||value==='none'))continue;
      if((k==='title'&&!sc.title)||(k==='background'&&!sc.background)||(k==='bubble'&&!sc.bubbles?.length)||(k==='animation'&&!sc.sprites?.length)||(k==='prop'&&!sc.props?.length))continue;
      if(k==='weather'&&(!sc.weather||!Object.values(sc.weather).some(x=>+x>0)))continue;
      lines.add(n);
    }
    const rig=MW.Rig.atFrame(current,t);if(rig?.shot)lines.add(rig.source);
    return [...lines].filter(n=>n>0&&(n===rig?.source||rows[n-1]?.trim().startsWith('<'))).sort((a,b)=>b-a);
  }
  function trace(){
    MW.pause();const doc=S.doc,tl=S.tl,t=S.time,seg=MW.segAt(t);if(!seg)return hint('请先定位到有画面的台词');
    const lines=influences(t),rows=MW.lines();let version=0,timer;
    const row=n=>{const s=rows[n-1].trim(),read=s.startsWith('#')?MW.Rig.label(MW.Rig.atFrame(seg,t)):MW.CommandZh.chinese(s);return `<label><input type="checkbox" data-skip="${n}"><span>${esc(read.slice(0,108))}</span><button class="btn small" data-trace-line="${n}">第 ${n} 行 ↗</button></label>`;};
    D.open({title:'画面反查',size:'wide',sub:'勾选一条指令，临时跳过它，对照同一句画面。不会动剧本和撤销记录。',body:`<div class="sw-split"><figure><canvas id="swTraceBase" width="1920" height="1080"></canvas><figcaption>当前画面</figcaption></figure><figure><canvas id="swTraceTest" width="1920" height="1080"></canvas><figcaption>临时跳过</figcaption></figure></div><div id="swTraceList">${lines.map(row).join('')||'<p>当前没有正在影响画面的独立效果。</p>'}</div>`,footer:'<span id="swTraceStatus">原稿未变</span><div class="right"><button class="btn" id="swTraceAll">全部恢复</button><button class="btn primary" data-close>回到剧本</button></div>',onClose(){version++;clearTimeout(timer);MW.Stage.invalidate();},mount(box){
      const q=s=>box.querySelector(s),base=q('#swTraceBase'),result=q('#swTraceTest'),status=q('#swTraceStatus');
      MW.Stage.proof(base,doc,tl,t);
      async function compare(){
        const seq=++version,skip=[...box.querySelectorAll('[data-skip]:checked')].map(b=>+b.dataset.skip);clearTimeout(timer);
        if(!skip.length){result.getContext('2d').drawImage(base,0,0);status.textContent='原稿未变';return;}
        status.textContent='正在重排对照画面…';
        try{
          const bypass=new Set(skip);for(const n of skip){let k=n-2;while(k>=0&&/^\s*(?:#|$)/.test(rows[k]))k--;if(/^\s*<at>:/.test(rows[k]))bypass.add(k+1);}
          const copy={...doc,rgl:rows.map((raw,i)=>bypass.has(i+1)?'# 临时旁路':raw).join('\n')};
          // 使用只读导出编译副本，不使服务端下次打开时加载预览稿。
          const response=await MW.api.exportDoc(copy,'json',false);if(seq!==version||!result.isConnected)return;
          const model=JSON.parse(response.content).timeline,match=model.stmts?.[seg.line-1],at=match?.frames?match.start+clamp(t-(seg.stmtStart??seg.start),0,match.frames-1):clamp(t,0,Math.max(0,model.totalFrames-1));
          const draw=()=>{if(seq===version&&result.isConnected)MW.Stage.proof(result,copy,model,at);};draw();timer=setTimeout(draw,400);status.textContent='仅预览跳过 '+skip.length+' 条 · 原稿未变';
        }catch(err){if(seq===version)status.textContent=err.message;}
      }
      q('#swTraceList').onchange=compare;q('#swTraceAll').onclick=()=>{box.querySelectorAll('[data-skip]').forEach(c=>c.checked=false);compare();};
      box.querySelectorAll('[data-trace-line]').forEach(b=>b.onclick=()=>H.locate(+b.dataset.traceLine));compare();
    }});
  }
  let config=H.pref('avg.drop',{});if(!config||typeof config!=='object')config={};
  const duration=()=>clamp(+config.seconds||.8,.05,300/fps()),transitions={dissolve:'叠化',fadeblack:'黑场',fadewhite:'白场',wipe:'划像',push:'推移',slide:'滑动',zoom:'缩放',blinds:'百叶窗',checker:'棋盘',iris:'圆形',clock:'时钟',blocks:'随机方块',noise:'溶解颗粒',bands:'条纹',rings:'波纹',glitch:'故障',flicker:'闪烁',shake:'抖动',pixel:'马赛克',ripple:'水波',blur:'模糊',ca:'色差'};
  const transition=()=>Object.hasOwn(transitions,config.transition)?config.transition:'fadeblack';
  const video=()=>typeof config.path==='string'&&/^@video\/[\p{L}\p{N}_. -]+$/u.test(config.path)?config.path:'@builtin/impact.webm';
  const seconds=()=>video().startsWith('@builtin/')?.7:clamp(+config.videoSeconds||1,.05,7200);
  const frame=n=>Math.max(1,Math.round(n*fps()));
  const labelDrop=k=>k==='transition'?`${transitions[transition()]}转场 · ${duration()} 秒`:k==='video'?`短片 · ${seconds()} 秒`:'本地视频 · 放开后读取时长';
  const strip=()=>`<div id="swStrip"><button draggable="true" data-bridge="transition" title="${labelDrop('transition')} · 拖到卡片间，或点击设置">${H.svg('layers')}转场</button><button draggable="true" data-bridge="video" title="${labelDrop('video')} · 拖到卡片间，或点击换视频">${H.svg('film')}短片</button><button data-avg-extra="bars" title="从此处加上或去掉电影黑边">遮幅</button></div>`;
  async function clipLength(file){
    const el=document.createElement('video'),url=URL.createObjectURL(file);
    try{const v=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('读取视频超时')),8000);el.onloadedmetadata=()=>{clearTimeout(timer);resolve(el.duration);};el.onerror=()=>{clearTimeout(timer);reject(Error('当前系统无法解码，试试在专业模式中转为 MP4'));};el.preload='metadata';el.src=url;});return Number.isFinite(v)&&v>0?+v.toFixed(3):1;}finally{el.removeAttribute('src');el.load();URL.revokeObjectURL(url);}
  }
  function configure(kind){
    const trans=kind==='transition',line=S.selection.line||1,source=S.doc,text=source.rgl;
    D.open({title:trans?'转场设置':'选择插入短片',size:'narrow',sub:'确定后可直接插到当前行后，也可以回到剧本把按钮拖到两句之间。',body:`<div class="sw-drop-setup">${trans?`<label>过渡方式<select class="input" id="swTransition">${Object.entries(transitions).map(([k,v])=>`<option value="${k}" ${transition()===k?'selected':''}>${v}</option>`).join('')}</select></label>`:`<label>短片<select class="input" id="swShort"><option value="@builtin/impact.webm">内置 · 冲击光环</option></select></label><label>选择文件<input id="swShortFile" type="file" accept="video/webm,video/mp4,.mov"></label>`}<label>时长（秒）<input class="input" id="swDropLen" type="number" min="0.05" step="0.05" max="${trans?300/fps():7200}" value="${trans?duration():seconds()}"></label></div>`,footer:'<button class="btn ghost" data-close>取消</button><div class="right"><button class="btn" id="swRememberDrop">仅设置</button><button id="swInsertDrop" class="btn primary">插到当前行后</button></div>',mount(box){
      const q=s=>box.querySelector(s),len=q('#swDropLen'),file=q('#swShortFile'),select=q('#swShort');let reading=false;
      if(!trans){MW.api.perfVideos().then(r=>{if(!select.isConnected)return;for(const v of r.videos||[])select.add(new Option(v.name,v.path));select.value=video();if(!select.value)select.selectedIndex=0;}).catch(()=>{});
        select.onchange=()=>{file.value='';if(select.selectedIndex===0)len.value=.7;};
        file.onchange=async()=>{if(file.files[0]){reading=true;try{len.value=await clipLength(file.files[0]);}catch(e){hint(e.message);file.value='';}finally{reading=false;}}};
      }
      async function accept(insert){if(S.doc!==source||source.rgl!==text)return hint('剧本变化，请重新选择位置');if(reading)return hint('短片正在读取');reading=true;try{
        if(trans){config.transition=q('#swTransition').value;config.seconds=clamp(+len.value,.05,300/fps());}
        else{const f=file.files[0];config.path=f?await MW.Casting.store(f,true):select.value;config.videoSeconds=clamp(+len.value,.05,7200);}
        if(!len.isConnected||!box.closest('.open')||!writeSafe())return;H.save('avg.drop',config);D.close();
        if(insert)await insertDrop(kind,line+1);else{MW.AVG.enter();MW.toast('拖动「'+(trans?'转场':'短片')+'」到台词间即可插入');}
      }catch(e){hint(e.message);}finally{reading=false;}}
      q('#swRememberDrop').onclick=()=>accept(false);q('#swInsertDrop').onclick=()=>accept(true);
    }});
  }
  // 拖动和键盘插入共用同一落点；排程和下一句是一对，不能被拆散。
  function targetAt(at,kind){
    const rows=MW.lines();at=clamp(at,1,rows.length+1);
    while(at>1&&/^\s*(?:#e\b|#\s*mw-(?:pos|track|dialog):|<at>:)/i.test(rows[at-2]))at--;
    const msg=!writeSafe()?'当前为只读预览，请先退出预览':!['card','text'].includes(MW.AVG.state.view)?'请先切到卡片或源码视图':
      MW.TrackState.isLocked(MW.stmtOfLine(at)?.track??0)?'此处轨道已锁定，请先解锁':'';
    if(msg||kind!=='transition')return {at,msg};
    // 内核的转场作用于下一张背景；两句台词之间要在此刻重铺当前布景，而不是悄悄改掉下一章的转场。
    const next=rows.slice(at-1).find(r=>!/^\s*(?:$|#(?!s\b|e\b)|<at>:)/i.test(r));
    if(/^\s*<background>/i.test(next||''))return {at,msg};
    const current=rows.slice(0,at-1).findLast(s=>/^\s*<background>/i.test(s));
    const bg=current&&MW.parseLine(current).target;
    return {at,bg,msg:!bg||bg==='NA'?'此处还没有布景，请拖到背景卡之前，或先加一张背景':''};
  }
  async function insertDrop(kind,where){
    const {at,msg,bg}=targetAt(where,kind);if(msg)return hint(msg);
    const code=kind==='transition'?`<fx:trans.${transition()}>:time=(0,${frame(duration())})`+(bg?'\n<background>:'+bg:''):`<fx:video.play>:time=(0,${frame(seconds())}),src=${MW.ShowSyntax?.quoteVal(video()) ?? video()}`;
    await MW.insertLineBefore(at,code,'插入'+labelDrop(kind));
    if(onAvg()){MW.selectLine(at);MW.AVG.enter();}
  }
  async function importMovie(file,at){
    if(!file||!(/\.(?:mp4|m4v|webm|mov)$/i.test(file.name)))return hint('这里可以放入一个 MP4、WebM 或 MOV 视频');
    const doc=S.doc,raw=doc.rgl,len=await clipLength(file);if(!writeSafe()||S.doc!==doc||raw!==doc.rgl)return hint('剧本发生了变化，请重新选择位置');
    D.open({title:'插入视频',sub:'确定后将视频复制到工程素材区。',size:'narrow',body:`<p>${esc(file.name)} · ${len} 秒</p><p>插到第 ${at} 行之前，整屏播放后继续剧情。</p>`,footer:'<button class="btn ghost" data-close>取消</button><div class="right"><button class="btn primary" id="swPlaceFile">确认插入</button></div>',mount(box){
      const b=box.querySelector('#swPlaceFile');b.onclick=async()=>{b.disabled=true;try{
        if(!writeSafe()||S.doc!==doc||raw!==doc.rgl)return hint('剧本已变化，请重新放置');
        const path=await MW.Casting.store(file,true);
        if(!b.isConnected||!b.closest('.open')||!writeSafe()||S.doc!==doc||raw!==doc.rgl)return;
        config.path=path;config.videoSeconds=len;H.save('avg.drop',config);D.close();await insertDrop('video',at);
      }catch(e){hint(e.message);}finally{b.disabled=false;}};
    }});
  }
  const root=$('#avgStudio'),mime='application/mw-bridge';
  let drag=null,gap=null;
  function reset(all=true){gap?.remove();gap=null;if(all)drag=null;}
  root.addEventListener('dragstart',e=>{
    const b=e.target.closest('[data-bridge]');if(!b||!writeSafe())return;
    drag={kind:b.dataset.bridge,doc:S.doc,text:S.doc.rgl};e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData(mime,drag.kind);
  });
  function destination(e){
    if(!e.target.closest('#avgBlocks .avg-block-list'))return null;
    const kind=drag?.kind||([...e.dataTransfer.types].includes('Files')?'file':null);if(!kind)return null;
    if(e.target.closest('.sw-gap'))return {...targetAt(+gap.dataset.at,kind),kind};
    const block=e.target.closest('[data-blk]');if(!block)return null;
    const r=block.getBoundingClientRect(),after=e.clientY>=r.top+r.height/2;
    const t=targetAt(+block.dataset.line+Number(after),kind);
    if(drag&&(S.doc!==drag.doc||S.doc.rgl!==drag.text))t.msg='剧本已变动，请重新拖动';
    return {...t,kind,block,after};
  }
  root.addEventListener('dragover',e=>{
    const t=destination(e);if(!t){reset(false);return;}e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect=t.msg?'none':'copy';
    if(!t.block||gap?.dataset.at===String(t.at))return;
    reset(false);gap=document.createElement('div');gap.className='sw-gap'+(t.msg?' blocked':'');gap.dataset.at=t.at;
    gap.textContent=t.msg||`${labelDrop(t.kind)} · 第 ${t.at} 行${t.bg?' · 沿用'+sceneTitle(t.bg):''}`;
    const before=$(`#avgBlocks [data-blk][data-line="${t.at}"]`);
    if(before)before.before(gap);else t.block.insertAdjacentElement(t.after?'afterend':'beforebegin',gap);
  });
  root.addEventListener('dragleave',e=>{if(!root.contains(e.relatedTarget))reset(false);});
  root.addEventListener('drop',e=>{
    const t=destination(e);reset();if(!t)return;e.preventDefault();e.stopPropagation();if(t.msg)return hint(t.msg);
    if(t.kind==='file'&&e.dataTransfer.files.length!==1)return hint('请一次放入一个视频');
    const task=t.kind==='file'?importMovie(e.dataTransfer.files[0],t.at):insertDrop(t.kind,t.at);task.catch(err=>hint(err.message));
  });
  window.addEventListener('dragend',()=>reset());window.addEventListener('blur',()=>reset());MW.on('mode',()=>reset());
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){reset();const b=$('#swMore');if(b?.open){e.stopImmediatePropagation();b.open=false;b.querySelector('summary').focus();}}},true);
  document.addEventListener('pointerdown',e=>{const menu=$('#swMore');if(menu?.open&&!menu.contains(e.target))menu.open=false;});
  root.addEventListener('click',async e=>{
    const el=e.target.closest('#swCompose,#swTrace,#avgMirror,[data-bridge],[data-avg-extra],[data-pressure],[data-pressure-open],[data-hide-who],[data-swap-who],[data-keep-place],[data-intended],#swSceneSet,.sw-story details');
    if(!el||!onAvg())return;
    e.stopPropagation();if(el.matches('details'))return;
    if(el.id==='swTrace'||el.id==='avgMirror')return trace();
    if(!writeSafe())return hint('只读预览中，请先返回剧本');
    const d=el.dataset;
    if(el.id==='swCompose')return compose();
    if(d.pressure||d.pressureOpen)return pressure(+(d.pressure||d.pressureOpen));
    if(d.bridge)return configure(d.bridge);
    if(d.swapWho){MW.selectLine(+d.swapWho,{seek:false});return MW.CharStage.openCharStudio();}
    try{
      if(d.hideWho)await toggleActor(+d.hideWho);
      else if(el.closest('.sw-jump')){
        const {fromLine,toLine}=el.closest('.sw-jump').dataset,old=MW.PosState.get(+fromLine),cur=MW.PosState.get(+toLine);
        if(!cur.line||!old.pos||!cur.pos)return;
        if('keepPlace' in d)await MW.PosState.setBoth(+toLine,old.dist||null,old.pos);
        else await MW.mutateScript(rows=>{rows[cur.line-1]=rows[cur.line-1].replace(/\s+allow=[\w:]+/g,'')+` allow=${old.pos}:${cur.pos}`;},'标记有意换位',{select:+toLine});
      }else if(el.id==='swSceneSet'){
        const line=+el.closest('[data-scene]').dataset.scene,method=$('#swCross').value,n=method==='replace'?1:frame(clamp(+$('#swSceneSec').value,0,60));
        await MW.replaceLine(line,`<background><${method}=${n}>:${$('#swBack').value}`,'更换布景与过渡');
      }else if(d.avgExtra==='bars'){
        const {at,msg}=targetAt(S.selection.line||1,'bars');if(msg)return hint(msg);
        const on=MW.segmentOfLine(at)?.scene?.lens?.bars>0;
        await MW.insertLineBefore(at,`<fx:fx.bars>:size=(${on?0:100},${on?0:100})`,on?'去掉遮幅':'加上电影遮幅');
      }
      if(onAvg())MW.AVG.enter();
    }catch(err){hint(err.message);}
  },true);
  MW.AvgTools={initials,compose,meter,stress,refreshMeter,inspect,story,cards,sceneTitle,influences,trace,strip,insertDrop};
})(window.MW);

