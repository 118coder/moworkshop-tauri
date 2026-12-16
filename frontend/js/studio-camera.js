/* AVG 二维机位：相机跟随台词而不是页面。保存为回声可忽略的注释，校样不改剧本。 */
(function (MW) {
  'use strict';
  const {S, esc, clamp, Dialogs:D, Atelier:H} = MW;
  const auto='当前说话人', full='全景', same='跟随拍摄对象', back='背景';
  const moves=['直切','缓缓移动','柔和跟随'], holds=['只拍这一句','直到下一机位'];
  const limits={景别:[.9,4,.1],构图:[-40,40,1],留白:[-30,35,1],推进:[0,100,1],虚化:[0,16,1],秒数:[0,5,.05]};
  const defaults={拍摄:auto,焦点:same,景别:1.6,构图:14,留白:7,推进:35,虚化:4,运镜:moves[1],秒数:.6,保持:holds[0]};
  const presets={
    固定全景:{拍摄:full,景别:1,构图:0,留白:0,推进:0,虚化:0,运镜:'直切'},
    轻推中景:{},跟拍近景:{景别:2.4,构图:10,留白:6,推进:60,虚化:6,运镜:'柔和跟随',秒数:.5},
    越肩特写:{景别:3.1,构图:23,留白:2,推进:22,虚化:10,运镜:'直切'},
    穿过前景:{景别:2.8,构图:0,留白:5,推进:100,虚化:12,秒数:1.45}
  };
  function normalize(value) {
    const x={...defaults,切入帧:Number.isSafeInteger(value?.切入帧)?clamp(value.切入帧,0,1e7):0};
    for(const [key,[lo,hi]] of Object.entries(limits))if(Number.isFinite(value?.[key]))x[key]=clamp(value[key],lo,hi);
    for(const key of ['拍摄','焦点'])if(typeof value?.[key]==='string'&&value[key].length<=160)x[key]=value[key];
    if(moves.includes(value?.运镜))x.运镜=value.运镜;
    if(holds.includes(value?.保持))x.保持=value.保持;
    return x;
  }
  const tag=/^\s*#\s*机位:(\d+)\s+(复位|\{.*\})\s*$/;
  let previous, indexed=new Map(), before=new Map(), draft=null;
  function index() {
    const raw=S.doc?.rgl||'';if(previous===raw)return indexed;
    previous=raw;indexed=new Map();before=new Map();if(!raw.includes('机位:'))return indexed;
    const rows=raw.split('\n'), marks=new Map();
    rows.forEach((row,i)=>{
      if(row.length>2048)return;const m=row.match(tag);if(!m)return;
      try{
        const obj=m[2]==='复位'?null:JSON.parse(m[2]);
        if(obj&&typeof obj.拍摄!=='string')return;
        marks.set(+m[1],{line:+m[1],source:i+1,shot:obj?normalize(obj):null});
      }catch{} // 保留作者写错的注释，不解释成代码
    });
    let held=null;
    rows.forEach((row,i)=>{
      if(/^\s*<camera>:\s*(?:reset|clear)\b/i.test(row))held=null;
      if(!/^\s*\[/.test(row))return;
      if(held)before.set(i+1,held);
      const own=marks.get(i+1);
      if(own){indexed.set(i+1,own);if(!own.shot||own.shot.保持===holds[1])held=own.shot?own:null;}
      else if(held)indexed.set(i+1,held);
    });
    return indexed;
  }
  const get=line=>index().get(line);
  const subject=(s,seg)=>s.拍摄===auto?seg.dialogue?.speakers?.[0]?.name:s.拍摄.slice(3);
  const active=seg=>seg?.dialogue&&(draft?.line===seg.line?draft:get(seg.line));
  function offset(entry,seg){
    if(entry?.line!==seg.line)return 0;
    return Math.min(entry.shot?.切入帧||0,Math.max(0,(seg.stmtEnd??seg.end)-(seg.stmtStart??seg.start)-1));
  }
  function atFrame(seg,t){
    if(!seg?.dialogue)return;
    const entry=active(seg);
    return t<(seg.stmtStart??seg.start)+offset(entry,seg)?before.get(seg.line):entry;
  }
  const label=entry=>!entry?'机位':!entry.shot?'机位 · 复位':`机位 · ${entry.shot.拍摄.replace(/^角色：/,'')} ${entry.shot.景别}×`;
  // 对两种立绘坐标分别求画面锚点。计算依赖当前帧，不借用上次播放状态，倒拖可重复。
  function aim(s,seg,live,arranged) {
    const wide=s.拍摄===full,name=subject(s,seg),sp=!wide&&(arranged||MW.FrameLayout.animate(seg.scene,null,seg.dialogue?.speakers?.[0]?.name,live)).find(p=>p.name===name&&p.alpha>0);
    const focus=s.焦点===same?(sp?sp.name:null):s.焦点===back?back:s.焦点.slice(3);
    if(!sp&&!wide)return null;
    let z=s.景别,tx=0,ty=0;
    if(sp){
      const natural=sp.fit==='natural',rec=natural&&sp.portrait?MW.Stage.compositeTools.getImage(sp.portrait):null;
      const w=(rec?.img?.naturalWidth||700)*(sp.scale||1),h=(natural?(rec?.img?.naturalHeight||1300):1000)*(sp.scale||1);
      const x=sp.moving.x+sp.moving.w/2,top=sp.moving.y;
      z=clamp(1080*s.景别/h,.35,6);
      tx=960+Math.sign(x-960)*19.2*s.构图-x*z;ty=10.8*s.留白-top*z;
    }else{z=Math.max(1,z);tx=960*(1-z)+s.构图*19.2;ty=540*(1-z)+s.留白*10.8;}
    return {z,tx,ty,focus,blur:s.虚化,depth:s.推进/100};
  }
  const identity={z:1,tx:0,ty:0,blur:0,depth:0,focus:null};
  function frame(seg,t,live,arranged) {
    const entry=atFrame(seg,t),s=entry?.shot;if(!s)return null;
    const next=aim(s,seg,live,arranged);if(!next)return null;
    const cut=offset(entry,seg),start=(seg.stmtStart??seg.start)+cut,dt=Math.max(0,t-start),fps=S.tl.fps||30;
    const duration=Math.min(Math.max(0,(seg.stmtEnd??seg.end)-start-1),Math.round(s.秒数*fps));
    const last=duration&&start>0&&MW.segAt(start-1);
    const prevShot=last&&(cut?before.get(seg.line):get(last.line))?.shot;
    const from=prevShot&&aim(prevShot,last,MW.Stage.liveCues(last,start-1))||identity;
    const u=s.运镜===moves[0]||!duration?1:clamp(dt/duration,0,1);
    const mix=s.运镜===moves[2]?1-(1-u)**3:u*u*(3-2*u);
    const lerp=k=>from[k]+(next[k]-from[k])*mix;
    const z=lerp('z'),tx=lerp('tx'),ty=lerp('ty'),depth=lerp('depth');
    const factor=1-.65*depth,bz=Math.max(1,1+(z-1)*factor);
    const focus=next.focus,blur=lerp('blur');
    return {z,tx,ty,bz,bx:clamp(tx*factor,1920*(1-bz),0),by:clamp(ty*factor,1080*(1-bz),0),
      bgBlur:focus===back?0:blur,soften:n=>focus&&focus!==n?blur*(focus===back?1:.78):0};
  }
  function edit(line) {
    if(S.mode!=='avg'||MW.AVG.state.debug||S.ui.previewDoc)return;
    MW.pause();const doc=S.doc,tl=S.tl,raw=doc.rgl,seg=MW.segmentOfLine(line),stmt=MW.stmtOfLine(line);
    if(MW.TrackState.isLocked(stmt?.track))return MW.toast('这条轨道已锁定，解锁后再调整机位','warn');
    if(!seg?.dialogue||!stmt?.frames||S.ui.compileBusy)return MW.toast('请先选中一条已编译的对白','warn');
    const entry=get(line),own=entry?.line===line?entry:null, actors=[...new Set(seg.scene.sprites.filter(a=>a.alpha>0).map(a=>'角色：'+a.name))];
    const options=(k,values)=>`<label>${k}<select class="select" data-rig="${k}">${values.map(x=>`<option>${esc(x)}</option>`).join('')}</select></label>`;
    let s=normalize(entry?.shot),raf=0,playing=false,startAt=0,redraw=0;
    if(!actors.length&&!entry?.shot)s=normalize(presets.固定全景);
    const saved=H.pref('rig.library',[]),slots=Array.isArray(saved)?saved.filter(x=>typeof x?.name==='string'&&x.shot).slice(0,32):[];
    const fps=tl.fps||30,end=stmt.frames-1;let at=end;
    s.切入帧=own?Math.min(s.切入帧,end):0;
    const template=`<div class="rig-grid"><div class="rig-watch"><canvas id="rigMonitor" width="1920" height="1080" aria-label="机位预览"></canvas>
      <div class="rig-transport"><button class="btn" id="rigReplay">重播镜头</button><input type="range" min="0" max="${end}" value="${end}" step="1" id="rigTime" aria-label="本句进度"><output id="rigClock"></output></div>
      <div class="rig-cut"><button class="btn small" id="rigCut">从这里切入</button><button class="btn small" id="rigFirst">回到句首切入</button><output id="rigOffset"></output></div>
      <div id="rigNote" role="status"></div><div class="rig-presets">${Object.keys(presets).map(n=>`<button class="btn small" data-rig-preset="${n}">${n}</button>`).join('')}</div>
      <div class="rig-library"><div class="rig-storage"><select class="select" id="rigSaved" aria-label="我的机位"></select><button class="btn small" id="rigDrop">移除</button></div>
      <div class="rig-storage"><input class="input" id="rigName" aria-label="机位名称" placeholder="给这组参数起名" maxlength="32"><button class="btn small" id="rigSave">保存机位</button></div></div></div>
      <div class="rig-controls">${options('拍摄',[auto,full,...actors])}${options('焦点',[same,back,...actors])}${options('运镜',moves)}${options('保持',holds)}
      ${Object.entries(limits).map(([k,[a,b,step]])=>`<label>${k}<input type="range" data-rig="${k}" min="${a}" max="${b}" step="${step}"><output></output></label>`).join('')}
      <small>构图为正时给视线留出空间。推进越大，背景移动越慢。虚化调到 0 即关闭景深。只拍一句后回到此前的设置。</small></div></div>`;
    D.open({title:`机位 · ${seg.dialogue.speakers?.[0]?.name||'旁白'}　/　第 ${line} 行`,size:'wide rig-dialog',body:template,
      footer:`<button class="btn ghost" id="rigReset">从这句复位</button>${own?'<button class="btn ghost" id="rigRemove">移除本句设置</button>':''}<div class="right"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="rigCommit">应用到剧本</button></div>`,
      onClose(){cancelAnimationFrame(raf);clearTimeout(redraw);MW.Stage.invalidate();},mount(box){
        const q=x=>box.querySelector(x),monitor=q('#rigMonitor'),bar=q('#rigTime'),btn=q('#rigReplay');
        const fields=[...box.querySelectorAll('[data-rig]')];
        function paint(){
          if(!monitor.isConnected)return;
          q('#rigOffset').textContent=s.切入帧?`切入点 ${(s.切入帧/fps).toFixed(2)} 秒`:'句首切入';
          q('#rigFirst').disabled=!s.切入帧;
          q('#rigCut').disabled=at===end||at===s.切入帧;
          draft={line,shot:s};
          try{MW.Stage.proof(monitor,doc,tl,stmt.start+at);}finally{draft=null;}
          bar.value=at;q('#rigClock').textContent=(at/fps).toFixed(2)+' / '+(end/fps).toFixed(2)+' 秒';
          const unavailable=s.拍摄!==full&&!actors.includes('角色：'+subject(s,seg));
          q('#rigNote').textContent=at<s.切入帧?'尚未到切入点 · 拖动进度条或点重播看切镜':unavailable?'拍摄对象不在场，本句保留原构图。':s.焦点.startsWith('角色：')&&!actors.includes(s.焦点)?'对焦对象不在场，请更换焦点。':`预览不写入剧本 · ${s.保持}`;
        }
        function stop(){cancelAnimationFrame(raf);playing=false;btn.textContent='重播镜头';}
        function replay(){
          stop();playing=true;btn.textContent='暂停';startAt=performance.now();
          const step=()=>{if(!playing||!monitor.isConnected)return;at=clamp(Math.floor((performance.now()-startAt)*fps/1000),0,end);paint();if(at===end)stop();else raf=requestAnimationFrame(step);};step();
        }
        function fill(){for(const f of fields){const k=f.dataset.rig;f.value=s[k];if(f.tagName==='SELECT'&&!f.value){f.add(new Option(s[k],s[k]));f.value=s[k];}if(limits[k])f.nextElementSibling.textContent=s[k]+({景别:'×',秒数:'s',虚化:'px'}[k]||'%');}}
        function savedMenu(){q('#rigSaved').innerHTML='<option value="">我的机位 · 选择套用</option>'+slots.map((p,i)=>`<option value="${i}">${esc(p.name)}</option>`).join('');q('#rigDrop').disabled=true;}
        function save(){H.save('rig.library',slots);savedMenu();}
        q('#rigSave').onclick=async()=>{
          const name=q('#rigName').value.trim();if(!name)return q('#rigName').focus();
          const i=slots.findIndex(x=>x.name===name);if(i<0&&slots.length>=32)return MW.toast('最多保存 32 个机位，请先移除一个','warn');
          if(i>=0&&!await MW.native.confirm('覆盖已有机位「'+name+'」？','覆盖机位'))return;
          slots.splice(i<0?slots.length:i,i<0?0:1,{name,shot:{...s}});save();q('#rigName').value='';MW.toast('已保存机位，未修改剧本');
        };
        q('#rigSaved').onchange=e=>{const id=e.target.value;q('#rigDrop').disabled=!id;if(!id)return;s=normalize({...slots[+id].shot,切入帧:s.切入帧});fill();replay();};
        q('#rigDrop').onclick=async()=>{const id=q('#rigSaved').value;if(id&&await MW.native.confirm('仅移除本机预设，已应用的剧本不变。继续吗？','移除机位')){slots.splice(+id,1);save();}};
        fields.forEach(f=>f.oninput=()=>{stop();const k=f.dataset.rig;s[k]=limits[k]?Number(f.value):f.value;fill();if(at<=s.切入帧)at=end;paint();});
        box.querySelectorAll('[data-rig-preset]').forEach(b=>b.onclick=()=>{const p=presets[b.dataset.rigPreset];s=normalize({...p,拍摄:p.拍摄||(s.拍摄===full?auto:s.拍摄),保持:s.保持,切入帧:s.切入帧});fill();replay();});
        q('#rigCut').onclick=()=>{stop();s.切入帧=at;paint();};
        q('#rigFirst').onclick=()=>{stop();s.切入帧=0;paint();};
        btn.onclick=()=>playing?stop():replay();bar.oninput=()=>{stop();at=+bar.value;paint();};
        async function commit(mode){
          if(S.doc!==doc||doc.rgl!==raw||MW.AVG.state.debug)return MW.toast('原稿已改变，关闭后重新选择要修改的句子','warn');
          const text=mode==='remove'?'':`# 机位:${line} ${mode==='reset'?'复位':JSON.stringify(normalize(s))}`;
          D.close();await MW.mutateScript(rows=>{
            if(own){if(!text&&own.source===rows.length)rows.pop();else rows[own.source-1]=text;}
            else if(text)rows.push(text);
          },`第 ${line} 行 · 调整机位`,{select:line});MW.selectLine(line);
          if(mode==='apply'&&S.doc===doc){
            const settle=s.运镜==='直切'?0:Math.round(s.秒数*fps);
            MW.seekFrame(stmt.start+Math.min(end,s.切入帧+settle));
          }
        }
        q('#rigCommit').onclick=()=>commit('apply');q('#rigReset').onclick=()=>commit('reset');if(own)q('#rigRemove').onclick=()=>commit('remove');
        savedMenu();fill();paint();redraw=setTimeout(()=>{if(!playing)paint();},380);
      }});
  }
  document.addEventListener('click',e=>{const b=e.target.closest('[data-rig-line]');if(b)edit(+b.dataset.rigLine);});
  MW.Rig={edit,frame,get,label,atFrame};
})(window.MW);
