/* 动作编辑器的非破坏性工具。候选时间、曲线和冲突比较都在副本里，确认只记一次历史。 */
(function(MW){
  'use strict';
  const {clamp,esc,SceneEngine:E,Dialogs:D,Atelier:H}=MW,A=MW.Stage.compositeTools;
  const person=l=>['角色','常驻立绘'].includes(l?.type), find=(d,id)=>d.layers.find(l=>l.id===id);
  const hint=msg=>MW.toast(msg,'warn'),sec=(n,d)=>+(n/d.fps).toFixed(2)+' 秒';
  const steps=['勾选角色','移动播放头','拖一下角色'];
  const descriptions={平滑:'轻起轻落，适合人物入场',匀速:'一直同速，适合横移',加速:'先慢后快，适合冲刺',减速:'先快后慢，适合刹车',急停:'快速到位，适合撞击',弹跳:'触底后弹起，适合落地',保持:'定住，到下一帧瞬间切换'};
  function create({root,doc,head,current,onStage,seek,stop,play,run,render,timeline,mark,remember,setHead,cast,flush,acceptRemote}){
    const $=s=>root.querySelector(s);
    let tutor=null,ghost=H.pref('ghost',true),fineTimer,fineBar,selection=null,marquee=false,gesture=null;
    function fresh(d){
      if(!H.pref('learned',false))tutor={d,done:0,hidden:false};
    }
    function coaching(){
      if(!tutor||tutor.d!==doc()||tutor.done===3)return '';
      const done=tutor.done;
      return `<div id="swGuide" class="${tutor.hidden?'closed':''}"><button data-guide="toggle" aria-label="${tutor.hidden?'展开':'收起'}操作提示">${tutor.hidden?'新手练习 '+done+'/3':'第一段动作 · '+done+'/3'} <span>${tutor.hidden?'＋':'−'}</span></button>${tutor.hidden?'':steps.map((s,i)=>`<button class="${i<done?'done':i===done?'current':''}" data-guide="${i}"><i>${i<done?'✓':i+1}</i>${s}</button>`).join('')}</div>`;
    }
    function paintGuide(){const el=$('#swGuide');if(el)el.outerHTML=coaching();}
    function rackGuide(){const aside=$('.cr-side');if(aside)aside.querySelector('.cr-totals')?.insertAdjacentHTML('afterend',coaching());}
    root.addEventListener('click',e=>{
      const b=e.target.closest('[data-guide]');if(!b||!tutor)return;
      const k=b.dataset.guide;
      if(k==='toggle'){tutor.hidden=!tutor.hidden;paintGuide();return;}
      if(k==='0'){
        if(document.body.dataset.cmPage!=='rack')run('page:rack');
        else {const target=doc().layers.find(l=>person(l)&&l.off);if(!target)run('rackAdd:角色');else $(`[data-use="${target.id}"]`)?.focus({preventScroll:true});}
      }else if(document.body.dataset.cmPage==='rack')run('page:edit');
      else if(k==='1'){$('#cmFrame').focus({preventScroll:true});$('#cmFrame').select();}
      else hint('按住画面上的角色，拖到想要的位置');
    });
    function learn(step,l){
      if(!tutor||tutor.d!==doc()||step!==tutor.done||step!==1&&!person(l))return;
      tutor.done++;paintGuide();
      if(tutor.done===3){H.save('learned',true);MW.toast('完成！从头播放刚才的动作。');seek(0);play(true);}
    }
    const used=l=>learn(0,l),scrubbed=(a,b)=>{if(a!==b)learn(1);};
    function annotation(g,result,playing){
      const d=doc(),t=head(),l=current(),frame=$('#cmWarn'),shown=onStage().filter(x=>MW.Containers.isSlot(x)&&x.type!=='音效');
      const at=shown.filter(x=>x.a<=t&&t<x.b),visible=at.filter(x=>!x.hidden);
      const empty=$('#swEmpty');empty.hidden=true;frame.hidden=true;
      if(playing)return;
      const problem=(why,action,fn)=>{empty.hidden=false;empty.querySelector('span').textContent=why;const b=empty.querySelector('button');b.textContent=action;b.onclick=fn;};
      if(!shown.length&&!onStage().some(x=>x.type==='效果'&&!x.hidden))problem('还没有上场容器','去勾选容器',()=>run('page:rack'));
      else if(shown.length&&!at.length){const start=Math.min(...(shown.some(x=>!x.hidden)?shown.filter(x=>!x.hidden):shown).map(x=>x.a));problem('这一帧没有片段','跳到 '+sec(start,d),()=>seek(start));}
      else if(at.length&&!visible.length)problem('这一帧的图层都已隐藏','显示「'+at[0].name+'」',()=>run('eye:'+at[0].id));
      else if(result.missing.length){
        const failed=visible.filter(x=>result.missing.includes(x.name));
        for(const b of result.boxes){
          const m=failed.find(x=>x.id===b.id);if(!m)continue;
          g.save();g.translate(b.x,b.y);g.rotate(b.rot);g.strokeStyle='#ffd07b';g.fillStyle='#ffd07b';g.lineWidth=5;g.setLineDash([16,12]);g.strokeRect(-b.w/2+3,-b.h/2+3,b.w-6,b.h-6);g.font='bold 30px sans-serif';g.textAlign='center';
          g.fillText(m.sourceName||m.src.split(/[\\/]/).at(-1)||m.name,0,0,Math.max(40,b.w-40));g.restore();
        }
        frame.hidden=false;frame.textContent='找不到 '+result.missing.slice(0,2).join('、')+' · 重新定位';
        frame.onclick=()=>{if(cast.missing().length)cast.relink();else if(failed.length)run('slot:'+failed[0].id).then(()=>run('upload'));};
      }
      if(!ghost||!person(l)||!visible.includes(l)||l.keys.length<2)return;
      const src=MW.S.summary?.mediaAssets?.[l.src]||l.src;if(!src||/^(?:https?:|data:|blob:|\/\/)/i.test(src))return;
      const rec=A.getImage(src.replace(/^char:/,''));if(!rec?.ready)return;
      const im=rec.img,fit=Math.min(1600/im.naturalWidth,1000/im.naturalHeight),w=im.naturalWidth*fit,h=im.naturalHeight*fit;
      const p=E.pose(l,t),prev=l.keys.findLast(k=>k.t<t),next=l.keys.find(k=>k.t>t);
      for(const [key,color,before] of [[prev,'#7de6ff',true],[next,'#ffce79',false]]){
        if(!key||Math.hypot(key.x-p.x,key.y-p.y)<4&&Math.abs(key.s-p.s)<1&&Math.abs(key.r-p.r)<2)continue;
        g.save();g.globalAlpha=.21;g.translate(key.x,key.y);g.rotate(key.r*Math.PI/180);g.scale((l.flip?-1:1)*key.s/100,key.s/100);g.drawImage(im,-w/2,-h/2+(l.dy||0),w,h);g.restore();
        const [a,b]=before?[key,p]:[p,key],angle=Math.atan2(b.y-a.y,b.x-a.x);
        g.save();g.strokeStyle=color;g.lineWidth=4;g.setLineDash([13,10]);g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();g.setLineDash([]);g.translate(b.x,b.y);g.rotate(angle);g.beginPath();g.moveTo(-16,-9);g.lineTo(0,0);g.lineTo(-16,9);g.stroke();g.restore();
      }
    }
    function marker(t=head()){
      const d=doc(),old=d.markers?.find(m=>m.t===t),start=clamp(Math.round(Number.isFinite(+t)?+t:head()),0,d.n-1);stop();
      if(!old&&d.markers?.length>=300)return hint('每个模板最多 300 个剧情标记');
      D.open({title:old?'编辑剧情标记':'添加剧情标记',size:'narrow',sub:`第 ${start} 帧 · ${sec(start,d)}。可改名称与帧号；移动片段会吸附到标记，按住 Alt 临时取消。`,body:`<label class="field">剧情名称<input class="input" id="swBeatName" value="${esc(old?.name||'')}" placeholder="第一次碰撞、落地……" maxlength="36"></label><label class="field">所在帧<input class="input" id="swBeatFrame" type="number" min="0" max="${d.n-1}" step="1" value="${start}"></label>`,footer:`<button class="btn ghost" data-close>取消</button><div class="right">${old?'<button class="btn" id="swBeatRemove">删除标记</button>':''}<button class="btn primary" id="swBeatSave">确定</button></div>`,mount(box){
        const input=box.querySelector('#swBeatName'),frameInput=box.querySelector('#swBeatFrame');
        const save=()=>{
          const name=input.value.trim();if(!name)return hint('给这一刻起个名字');
          const frame=clamp(Math.round(+frameInput.value),0,d.n-1);if(!Number.isFinite(frame))return hint('请输入有效的帧号');
          if(doc()!==d)return D.close();
          if(old&&frame!==old.t&&d.markers.some(m=>m!==old&&m.t===frame))return hint('第 '+frame+' 帧已有标记');
          remember();if(old){old.name=name;old.t=frame;}else (d.markers??=[]).push({name,t:frame});
          d.markers.sort((a,b)=>a.t-b.t);D.close();render();MW.toast(old?'已更新标记「'+name+'」':'已添加标记「'+name+'」','ok',1200);
        };
        const onKey=e=>{if(!e.isComposing&&e.key==='Enter'){e.preventDefault();save();}};
        box.querySelector('#swBeatSave').onclick=save;input.onkeydown=onKey;frameInput.onkeydown=onKey;
        if(old)box.querySelector('#swBeatRemove').onclick=()=>{if(doc()===d){remember();d.markers.splice(d.markers.indexOf(old),1);render();}D.close();};
      }});
    }
    function beats(){
      const sheet=$('.cm-sheet'),ruler=$('.cm-ruler .cm-track'),d=doc();if(!sheet||!ruler)return;
      ruler.title='双击时间尺或按 M 添加标记 · Shift+M 下一标记 · Ctrl+Shift+M 上一标记 · 拖动片段时按 Alt 可取消吸附';
      for(const m of d.markers||[]){
        const fraction=m.t/Math.max(1,d.n-1),line=document.createElement('i'),b=document.createElement('button');line.className='sw-beat'+(m.t===head()?' at':'');line.dataset.beatFrame=String(m.t);
        line.style.left=`calc(var(--cm-label) + 10px + (100% - var(--cm-label) - 20px) * ${fraction})`;sheet.appendChild(line);
        b.className='sw-beat-label'+(m.t===head()?' at':'');b.textContent=m.name;b.dataset.beatFrame=String(m.t);b.title=m.name+' · 第 '+m.t+' 帧，点击跳转，双击编辑，右键更多';b.style.left=fraction*100+'%';if(fraction>.78)b.style.transform='translateX(-100%)';ruler.append(b);
        b.onpointerdown=e=>e.stopPropagation();b.onclick=()=>seek(m.t);
        b.ondblclick=e=>{e.preventDefault();e.stopPropagation();marker(m.t);};
        b.oncontextmenu=e=>{
          e.preventDefault();e.stopPropagation();
          const cur=doc(),live=cur.markers?.find(x=>x.t===m.t&&x.name===m.name);if(!live)return;
          MW.showContext(e.clientX,e.clientY,[
            {label:'跳转到标记',icon:'pin',action:()=>seek(live.t)},
            {label:'编辑标记…',icon:'text',action:()=>marker(live.t)},
            {sep:true},
            {label:'删除标记',icon:'trash',danger:true,action:()=>{if(doc()!==cur||!cur.markers?.includes(live))return;remember();cur.markers.splice(cur.markers.indexOf(live),1);render();MW.toast('已删除标记「'+live.name+'」','ok',1200);}},
          ]);
        };
      }
      const el=$('[data-cm="ghost"]');el.classList.toggle('on',ghost);el.setAttribute('aria-pressed',String(ghost));
      paintGroup();
    }
    // 菱形和片段共用像素阈值，缩放到一帧级时不会跨多个刻度吸附。
    function snap(delta,points,rect,alt){
      if(alt||!doc().markers?.length)return delta;
      let near=9*doc().n/rect.width,result=delta;
      for(const p of points)for(const m of doc().markers){const correction=m.t-p-delta;if(Math.abs(correction)<near){near=Math.abs(correction);result=delta+correction;}}
      return result;
    }
    function fine(d){
      clearFine();if(d.mode!=='dot')return;
      fineTimer=setTimeout(()=>{
        if(d.moved||!root.offsetWidth)return;
        const fps=doc().fps,a=clamp(d.k-Math.round(fps/2),0,doc().n-1),b=clamp(d.k+Math.round(fps/2),0,doc().n-1);
        d.fine=Math.max(6,Math.min(32,600/Math.max(1,b-a)));
        fineBar=document.createElement('div');fineBar.id='swLoupe';const w=(b-a)*d.fine+36;
        Object.assign(fineBar.style,{width:w+'px',left:clamp(d.x-(d.k-a)*d.fine-18,12,innerWidth-w-12)+'px',top:Math.max(12,d.y-90)+'px'});
        for(let i=a;i<=b;i++)fineBar.insertAdjacentHTML('beforeend',`<i style="left:${(i-a)*d.fine+18}px" class="${i===d.k?'pick':''}">${i===a||i===b||i===d.k?i:''}${d.l.keys.some(k=>k.t===i)?'<b>◆</b>':''}</i>`);
        fineBar.insertAdjacentHTML('beforeend','<span>逐帧微调 · 拖动后松开</span>');document.body.appendChild(fineBar);
      },460);
    }
    function clearFine(){clearTimeout(fineTimer);fineBar?.remove();fineBar=null;}
    function delta(d,e,dx){
      if(d.fine){const dt=Math.round(dx/d.fine);if(fineBar)fineBar.querySelector('span').textContent=`微调至第 ${clamp(d.k+dt,d.l.a,d.l.b-1)} 帧 · 松开收起`;return dt;}
      const dt=Math.round(dx*doc().n/d.rect.width),l=d.base;
      if(!l||!['move','a','b','dot'].includes(d.mode))return dt;
      return snap(dt,d.mode==='dot'?[d.k]:d.mode==='move'?[l.a,l.b]:[l[d.mode]],d.rect,e.altKey);
    }
    // 框选的是角色姿势和短片/效果的片段。拖动共用同一个偏移；碰到邻帧或边界时整组停住。
    function paintGroup(){
      const button=$('#swCarry'),start=$('[data-cm="marquee"]');if(!button||!start)return;
      if(selection&&(selection.d!==doc()||selection.items.some(it=>!onStage().includes(it.l)||it.l.lock||it.keys.some(k=>!it.l.keys.includes(k)))))selection=null;
      start.classList.toggle('on',marquee);$('#cmTracks').classList.toggle('sw-pick',marquee);button.hidden=!selection;
      for(const el of root.querySelectorAll('.sw-inset'))el.classList.remove('sw-inset');
      if(!selection)return;
      let a=Infinity,b=-Infinity,count=0;
      for(const {l,keys,whole} of selection.items){
        const track=$(`.cm-track[data-id="${l.id}"]`);if(!track)continue;
        if(whole){track.querySelector('.cm-clip').classList.add('sw-inset');a=Math.min(a,l.a);b=Math.max(b,l.b);count++;}
        else for(const k of keys){track.querySelector(`[data-key="${k.t}"]`)?.classList.add('sw-inset');a=Math.min(a,k.t);b=Math.max(b,k.t);count++;}
      }
      button.textContent=`移动 ${count} 项 · ${sec(a,doc())} – ${sec(b,doc())}`;button.title='左右拖动或按方向键平移，Esc 取消选择';
    }
    function collect(r){
      const items=[];
      const hit=el=>{const b=el.getBoundingClientRect();return r.right>=b.left&&r.left<=b.right&&r.bottom>=b.top&&r.top<=b.bottom;};
      for(const l of onStage()){
        if(l.lock)continue;
        const track=$(`.cm-track[data-id="${l.id}"]`);if(!track)continue;
        const whole=['效果','音效','视频'].includes(l.type)&&hit(track.querySelector('.cm-clip'));
        const keys=whole?l.keys:[...track.querySelectorAll('.cm-dot')].filter(hit).map(b=>l.keys.find(k=>k.t===+b.dataset.key)).filter(Boolean);
        if(whole||keys.length)items.push({l,keys,whole});
      }
      selection=items.length?{d:doc(),items}:null;marquee=false;paintGroup();
      if(!selection)hint('框住菱形、视频、音效或效果片段再试');
    }
    function range(){
      let low=-Infinity,high=Infinity;const points=[],updates=[];
      for(const {l,keys,whole} of selection.items){
        if(whole){const a=l.a,b=l.b;low=Math.max(low,-a);high=Math.min(high,doc().n-b);points.push(a);updates.push(dt=>{l.a=a+dt;l.b=b+dt;});for(const k of l.flipKeys||[]){const t=k.t;updates.push(dt=>k.t=t+dt);}}
        for(const k of keys){
          const base=k.t;
          if(!whole){
            points.push(base);
            const other=l.keys.filter(x=>!keys.includes(x));
            low=Math.max(low,Math.max(l.a,(other.findLast(x=>x.t<base)?.t??-1)+1)-base);
            high=Math.min(high,Math.min(l.b-1,(other.find(x=>x.t>base)?.t??l.b)-1)-base);
          }
          updates.push(dt=>k.t=base+dt);
        }
      }
      return {points,shift(dt){dt=clamp(dt,low,high);for(const move of updates)move(dt);return dt;}};
    }
    function clearGroup(){selection=null;marquee=false;paintGroup();}
    function beginGroup(e){
      const handle=e.target.closest('#swCarry'),track=e.target.closest('.cm-track[data-id]');
      if(!handle&&!track)return false;
      if(!handle&&(marquee||e.shiftKey)){
        e.preventDefault();stop();const box=document.createElement('div');box.id='swBox';document.body.appendChild(box);
        gesture={d:doc(),id:e.pointerId,x:e.clientX,y:e.clientY,box};return true;
      }
      if(selection&&(handle||e.target.closest('.sw-inset'))){
        e.preventDefault();stop();gesture={d:doc(),x:e.clientX,id:e.pointerId,rect:$('.cm-ruler .cm-track').getBoundingClientRect(),...range()};return true;
      }
      if(selection)clearGroup();return false;
    }
    window.addEventListener('pointermove',e=>{
      const a=gesture;if(!a||a.id!==e.pointerId||a.d!==doc())return;
      if(a.box){Object.assign(a.box.style,{left:Math.min(a.x,e.clientX)+'px',top:Math.min(a.y,e.clientY)+'px',width:Math.abs(a.x-e.clientX)+'px',height:Math.abs(a.y-e.clientY)+'px'});return;}
      const dt=snap(Math.round((e.clientX-a.x)*doc().n/a.rect.width),a.points,a.rect,e.altKey);
      if(!dt&&!a.moved)return;
      if(!a.moved){a.moved=true;remember();}
      const v=a.shift(dt);a.offset=v;setHead(E.frame(Math.min(...a.points)+v,doc().n));timeline();
    });
    function endGroup(e){
      const a=gesture;if(!a||e?.pointerId!=null&&a.id!==e.pointerId)return;
      gesture=null;const cancel=e?.type!=='pointerup'||a.d!==doc();
      if(a.box){const r=a.box.getBoundingClientRect();a.box.remove();if(!cancel)collect(r);return;}
      if(a.moved){if(cancel)a.shift(0);flush();render();}
    }
    for(const ev of ['pointerup','pointercancel','blur'])window.addEventListener(ev,endGroup);
    function nudge(dir){
      if(selection){stop();remember();const v=range().shift(dir);if(!v)hint('已到片段或相邻关键帧边界');render();return;}
      const l=current(),k=l?.keys.find(k=>k.t===head());if(!k||l.lock)return hint('把播放头停在未锁定的关键帧上');
      const t=k.t+dir;if(t<l.a||t>=l.b||l.keys.some(x=>x.t===t))return hint('已到边界或相邻位置有关键帧');
      stop();remember();k.t=t;setHead(t);render();
    }
    function curve(){
      const l=current(),owner=doc();if(!l||l.lock||l.keys.length<2)return hint('先给同一图层记录两个关键姿势');
      stop();const i=clamp(l.keys.findLastIndex(k=>k.t<=head()),0,l.keys.length-2),first=l.keys[i],next=l.keys[i+1],preview=structuredClone(owner),key=find(preview,l.id).keys[i];
      let raf=0,disposed=false;
      const shape=key=>{const f=x=>key==='保持'?+(x===1):A.ease(E.curves[key],x);return Array.from({length:61},(_,i)=>`${4+1.8*i},${39-32*f(i/60)}`).join(' ');};
      D.open({title:'动作曲线',size:'wide',sub:`${esc(l.name)} · 第 ${first.t} → ${next.t} 帧。点选预演，不会改动原动作。`,body:`<div class="sw-curves"><canvas width="1920" height="1080" id="swCurveFilm"></canvas><div>${Object.entries(descriptions).map(([name,desc])=>`<button data-curve="${name}"><svg viewBox="0 0 116 46"><polyline points="${shape(name)}"/><circle cx="4" cy="39" r="3.5"/></svg><span><b>${name}</b><small>${desc}</small></span></button>`).join('')}</div></div>`,footer:'<button data-close class="btn ghost">取消</button><div class="right"><button class="btn" id="swReplayCurve">重播预演</button><button id="swCurveSave" class="btn primary">采用曲线</button></div>',onClose(){disposed=true;cancelAnimationFrame(raf);A.releaseVideos();mark();},mount(box){
        const canvas=box.querySelector('canvas'),ctx=canvas.getContext('2d'),all=[...box.querySelectorAll('[data-curve]')];
        function previewIt(name,autoplay=true){
          key.e=name;cancelAnimationFrame(raf);for(const b of all)b.classList.toggle('on',b.dataset.curve===name);
          const start=performance.now(),ms=clamp(1000*(next.t-first.t)/owner.fps,660,3000);
          function animate(time){
            if(disposed||!canvas.isConnected)return;
            const u=clamp((time-start)/ms,0,1),p=autoplay?u:.5;
            for(const b of all){const line=b.querySelector('polyline').points,pt=line.getItem(Math.round(p*60)),dot=b.querySelector('circle');dot.setAttribute('cx',pt.x);dot.setAttribute('cy',pt.y);}
            E.render(ctx,preview,first.t+(next.t-first.t)*p,false,'曲线');if(autoplay&&u<1)raf=requestAnimationFrame(animate);
          }
          raf=requestAnimationFrame(animate);
        }
        for(const b of all)b.onclick=()=>previewIt(b.dataset.curve);
        box.querySelector('#swReplayCurve').onclick=()=>previewIt(key.e);
        box.querySelector('#swCurveSave').onclick=()=>{if(doc()!==owner||!l.keys.includes(first))return hint('动作已变化，请重新打开');D.close();if(first.e!==key.e){remember();first.e=key.e;}seek(first.t);render();};
        previewIt(first.e,!matchMedia('(prefers-reduced-motion: reduce)').matches);
      }});
    }
    // 保持碰撞点：锚点之前不变，只缩放剩余时间。裁末尾的方案明确列出整段删除数。
    function resize(n){
      stop();const d=doc(),old=d.n;if(n===old)return;
      const beats=d.markers?.length?d.markers:d.layers.filter(l=>l.type==='视频').map(l=>({t:l.a,name:l.name}));
      if(!beats.length)beats.push({t:head()||Math.floor(old/2),name:head()?'当前播放头':'原来的一半'});
      let at=beats[0].t,until=beats.find(m=>m.t>at)?.t??old,kind='scale';
      function plan(key){
        const out=structuredClone(d);let map=frame=>frame,cut=0,drop=0;
        if(key==='scale'){map=t=>E.frame(t*(n-1)/Math.max(1,old-1),n);E.retime(out,n);}
        if(key==='tail'){
          out.n=n;cut=Math.max(0,old-n);
          const removed=new Set(out.layers.filter(l=>l.a>=n).map(l=>l.id));
          for(let pass=0;pass<out.layers.length;pass++){
            const before=removed.size;for(const l of out.layers)if(removed.has(l.parent)||removed.has(l.target))removed.add(l.id);
            if(removed.size===before)break;
          }
          out.layers=out.layers.filter(l=>!removed.has(l.id));drop=d.layers.length-out.layers.length;
          for(const l of out.layers){
            if(l.b>n){const end=E.pose(l,n-1);l.keys=l.keys.filter(k=>k.t<n);E.setKey(l,end);E.trimFlipKeys(l,l.a,n);l.b=n;}
            if(n>old&&l.b===old&&!['效果','音效','视频'].includes(l.type))l.b=n;
          }
          if(out.markers)out.markers=out.markers.filter(m=>m.t<n);
        }
        if(['stretch','wait','loop'].includes(key)){
          try{map=E.retimeRegion(out,n,at,until,key);}catch(e){return {map:t=>t,reason:e.message,cut:0};}
        }
        if(key==='pin'){
          map=t=>t<=at?t:E.frame(at+(t-at)*(n-1-at)/Math.max(1,old-1-at),n);out.n=n;
          for(const l of out.layers){l.a=map(l.a);l.b=l.b===old?n:Math.min(n,Math.max(l.a+1,map(l.b)));const was=l.keys;l.keys=[];for(const k of was)E.setKey(l,{...k,t:clamp(map(k.t),l.a,l.b-1)});const flips=l.flipKeys||[];l.flipKeys=[];for(const k of flips)E.setFlipKey(l,clamp(map(k.t),l.a,l.b-1),k.x,k.y);}
          for(const m of out.markers||[])m.t=map(m.t);
        }
        if(MW.Features?.Scene?.PropTracks){
          const PT=MW.Features.Scene.PropTracks;
          const tm=key==='tail'?(t=>t<n?t:null):map;
          for(const l of out.layers)PT.retime(l,t=>{const v=tm(t);return v==null?null:clamp(v,0,n-1);});
        }
        const count=out=>out.layers.reduce((v,l)=>v+l.keys.length+(l.flipKeys?.length||0),0),lost=Math.max(0,count(d)-count(out));
        return {out,map,cut,drop,lost};
      }
      const labels=[['scale',n>=old?'动作整体放慢':'动作整体加快','动作、标记和片段一起缩放'],['tail',n>=old?'只延长结尾':'只裁掉结尾','前面的时间不变，静态图层延续'],['pin','保持碰撞点不动','仅缩放标记之后的动作'],['stretch','只伸缩中段','入场和退场保持原速'],['wait','在起点等待','停在起点，再继续原动作'],['loop','循环中段','按完整区间重复动作，保留独立关键帧']];
      D.open({title:`场景从 ${sec(old,d)} 改为 ${sec(n,d)}`,size:'wide',sub:'轨道长度与动作跟随所选方案，视频和音效的素材播放速度不变。',body:`<div class="sw-resize"></div><label class="sw-slide">要固定的时刻<select class="input" id="swAnchor">${beats.map(m=>`<option value="${m.t}">${esc(m.name)} · ${sec(m.t,d)}</option>`).join('')}</select></label><label class="sw-slide">中段终点<select class="input" id="swUntil">${[...beats,{t:old,name:'场景结束'}].map(m=>`<option value="${m.t}" ${m.t===until?'selected':''}>${esc(m.name)} · ${sec(m.t,d)}</option>`).join('')}</select></label><p id="swTimeNote"></p>`,footer:'<button class="btn ghost" data-close>取消</button><div class="right"><button id="swTimeSave" class="btn primary">确认改时长</button></div>',mount(box){
        const area=box.querySelector('.sw-resize');let plans;
        function paint(){
          if(kind==='pin'&&at>=n-1)kind='scale';plans=new Map(labels.map(([k])=>[k,plan(k)]));
          if(plans.get(kind).reason)kind='scale';
          area.innerHTML=labels.map(([key,title,desc])=>{
            const reason=plans.get(key).reason,disabled=reason||key==='pin'&&at>=n-1,{map,cut,drop,lost}=plans.get(key),t=[0,.16,.3,.5,.76,1].map(p=>map(Math.round((old-1)*p)));
            return `<button data-resize="${key}" class="${key===kind?'on':''}" ${disabled?'disabled':''}><b>${title}</b><small>${reason?esc(reason):disabled?'新时长小于固定点，请另选标记':desc}</small><span>${t.filter(x=>x<n).map(x=>`<i style="left:${100*x/Math.max(1,n-1)}%"></i>`).join('')}<em style="left:${100*clamp(map(at)/Math.max(1,n-1),0,1)}%"></em></span><small>截掉 ${sec(cut,d)}${drop?' · 移除 '+drop+' 层':''}${lost?' · 少 '+lost+' 帧动作':''}</small></button>`;
          }).join('');
          const p=plans.get(kind);box.querySelector('#swTimeNote').textContent=`${beats.find(x=>x.t===at).name}：${sec(at,d)} → ${p.map(at)>=n?'不在新片段内':sec(p.map(at),d)}。`+(p.lost||p.drop?'会减少关键帧或图层，可撤销。':'保留全部图层及关键帧。');
        }
        paint();area.onclick=e=>{const b=e.target.closest('[data-resize]');if(b&&!b.disabled){kind=b.dataset.resize;paint();}};
        box.querySelector('#swUntil').onchange=e=>{until=+e.target.value;paint();};
        box.querySelector('#swAnchor').onchange=e=>{at=+e.target.value;paint();};
        box.querySelector('#swTimeSave').onclick=()=>{if(d!==doc())return D.close();const p=plans.get(kind),t=p.map(head());D.close();remember();Object.assign(d,p.out);setHead(E.frame(t,n));render();};
      }});
    }
    function conflict(link){
      const line=MW.locateRef(link.ref),raw=line&&MW.getLine(line),local=E.project(doc());let remote;
      try{remote=raw&&E.decode(raw);}catch{}
      const info=(d,other)=>{
        if(!d)return `<p>${line?'原行已经改为：'+esc(String(raw).slice(0,150)):'原行已移除或不在当前工程中。'}</p>`;
        const changes=[];
        if(d.name!==other?.name||d.n!==other?.n)changes.push(`<li>${esc(d.name)} · ${sec(d.n,d)}</li>`);
        const ids=new Set([...d.layers,...(other?.layers||[])].map(l=>l.id));
        for(const id of ids){const a=find(d,id),b=other&&find(other,id);
          if(!a){changes.push(`<li>${esc(b.name)} · 无此图层</li>`);continue;}
          const dif=[];
          if(a.src!==b?.src||a.dy!==b?.dy)dif.push(esc(a.sourceName||a.src.split(/[\\/]/).pop()||'素材')+(a.dy?' · 偏移 '+a.dy:''));
          if(a.a!==b?.a||a.b!==b?.b)dif.push(sec(a.a,d)+' – '+sec(a.b,d));
          const changed=a.keys.filter(k=>JSON.stringify(k)!==JSON.stringify(b?.keys.find(f=>f.t===k.t)));
          if(changed.length)dif.push('动作：'+changed.slice(0,16).map(k=>`${k.t} 帧 (${+k.x.toFixed(1)}, ${+k.y.toFixed(1)})`).join('、')+(changed.length>16?'…':''));
          if(JSON.stringify(a.p)!==JSON.stringify(b?.p)||a.fx!==b?.fx)dif.push('效果或参数不同');
          if(a.name!==b?.name||a.hidden!==b?.hidden||a.flip!==b?.flip||a.blend!==b?.blend)dif.push('名称或显示方式不同');
          if(dif.length)changes.push(`<li><b>${esc(a.name)}</b><small>${dif.join(' · ')}</small></li>`);
        }
        if(JSON.stringify(d.markers)!==JSON.stringify(other?.markers))changes.push('<li>标记：'+esc((d.markers||[]).map(m=>`${m.name} ${m.t} 帧`).join('、')||'无')+'</li>');
        return `<ul>${changes.join('')||'<li>此侧无新增或变化的内容</li>'}</ul>`;
      };
      D.open({title:'同步已暂停 · 核对变化',size:'wide',sub:'只列出差异。右边的草稿不会主动替换左边的剧本。',body:`<div class="sw-diff"><section><h3>剧本现状 ${line?'· 第 '+line+' 行':''}</h3>${info(remote,local)}</section><section><h3>演出台草稿</h3>${info(local,remote)}</section></div>`,footer:`<button class="btn ghost" data-close>保留草稿</button><div class="right">${remote?'<button class="btn" id="swTakeScript">使用剧本版本</button>':''}<button class="btn primary" id="swSideCopy">另插副本</button></div>`,mount(box){
        box.querySelector('#swSideCopy').onclick=()=>{D.close();run('apply');};
        if(remote)box.querySelector('#swTakeScript').onclick=()=>{if(MW.locateRef(link.ref)!==line||MW.getLine(line)!==raw)return hint('剧本又有修改，请重新比较');D.close();acceptRemote(link,raw);};
      }});
    }
    function command(cmd){
      switch(cmd){
        case 'ghost':ghost=!ghost;H.save('ghost',ghost);beatsToggle();mark();break;
        case 'beat':marker();break;
        case 'curve':curve();break;
        case 'marquee':if(selection||marquee)clearGroup();else{marquee=true;paintGroup();MW.toast('横跨轨道框选姿势、音效和短片，再拖动高亮手柄');}break;
        case 'nudgeLeft':case 'nudgeRight':nudge(cmd==='nudgeLeft'?-1:1);break;
        default:return false;
      }
      return true;
    }
    function beatsToggle(){const b=$('[data-cm="ghost"]');b.classList.toggle('on',ghost);b.setAttribute('aria-pressed',String(ghost));}
    function cancel(){clearFine();endGroup();clearGroup();}
    return {fresh,used,coaching,rackGuide,learn,scrubbed,annotation,marker,beats,beginGroup,fine,clearFine,delta,resize,conflict,command,cancel,get moving(){return !!gesture?.moved;}};
  }
  MW.MotionTools={create};
})(window.MW);
