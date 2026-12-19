/* 容器素材操作：只在确认时提交一次。换角只调整图片在容器内的偏移，不改轨道。 */
(function(MW){
  'use strict';
  const {esc,SceneEngine:E,Dialogs:D,Atelier:H,clamp}=MW,A=MW.Stage.compositeTools;
  const portrait=l=>['角色','常驻立绘'].includes(l.type),visual=l=>portrait(l)||l.type==='场景';
  const media=s=>MW.S.summary?.mediaAssets?.[s]||s;
  const fileName=s=>String(s||'').split(/[\\/]/).pop();
  const safe=s=>typeof s==='string'&&!/^(?:https?:|data:|blob:|\/\/)/i.test(s);
  const srcURL=s=>safe(media(s))?MW.assetURL(media(s).replace(/^char:/,'').replace(/^(liu|cui)$/,'$1-normal')):'';
  const texAccept='image/png,image/jpeg,image/webp',vidAccept='video/mp4,video/webm,.mov,.mkv';
  function choose(multiple,accept,handler,folder=false){
    const el=document.createElement('input');el.type='file';el.accept=accept;el.multiple=multiple;if(folder)el.webkitdirectory=true;
    el.onchange=()=>{if(el.files.length)Promise.resolve(handler([...el.files])).catch(err=>MW.toast(err.message,'warn'));};el.click();
  }
  async function store(file,video=false){
    let body=file,name=file.name;
    if(!video){
      const img=await createImageBitmap(file),scale=Math.min(1,3072/Math.max(img.width,img.height));
      const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);img.close();name=name.replace(/\.[^.]*$/,'')+'.png';
      body=await new Promise(r=>c.toBlob(r));if(!body||body.size>4*1024*1024)throw Error('图片转为 PNG 后超过 4 MB，请缩小后再试');
    }
    const r=await fetch('/api/perf/upload-'+(video?'video':'texture')+'?name='+encodeURIComponent(name),{method:'POST',headers:{'X-MW-Video':'1'},body});
    const data=await r.json();if(!r.ok||!data.path)throw Error(data.error?.message||'素材导入失败');
    return data.path;
  }
  const opts=(rows,v)=>rows.map(([key,text])=>`<option value="${esc(key)}" ${String(v)===String(key)?'selected':''}>${esc(text)}</option>`).join('');
  const member=(d,id)=>d.layers.find(l=>l.id===Number(id));
  const ping=(msg)=>MW.toast(msg,'warn');
  // 从透明像素估计上下边界；眼睛线为可手动修正的参考线，不假定图内一定有脸。
  const metrics=new Map();
  function measure(key){
    if(!safe(media(key)))return null;
    if(metrics.has(key))return metrics.get(key);
    const rec=A.getImage(media(key).replace(/^char:/,''));if(!rec?.ready)return null;
    const im=rec.img,fit=Math.min(1600/im.naturalWidth,1000/im.naturalHeight),w=im.naturalWidth*fit,h=im.naturalHeight*fit;
    const c=document.createElement('canvas');c.width=112;c.height=240;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,0,0,112,240);
    const bytes=ctx.getImageData(0,0,112,240).data;let top=240,bottom=0;
    for(let i=3;i<bytes.length;i+=4)if(bytes[i]>36){const y=Math.floor(i/448);top=Math.min(top,y);bottom=Math.max(bottom,y);}
    if(top>=bottom){top=0;bottom=239;}
    const result={im,w,h,foot:((bottom+1)/240-.5)*h,eye:((top+(bottom-top)*.17)/240-.5)*h};metrics.set(key,result);if(metrics.size>80)metrics.delete(metrics.keys().next().value);return result;
  }
  function create({root,doc,remember,make,replace,sources,render,stop,head,rack}){
    const $=s=>root.querySelector(s),slots=()=>doc().layers.filter(MW.Containers.isSlot);let staged=[],queueFor,seq=0,assigning=false;
    const commit=(apply)=>{stop();remember();apply();render();};
    function versions(l){
      if(!portrait(l))return [];
      const all=sources(l.type),name=all.find(([key])=>key===l.src)?.[1]?.split(' · ')[0];
      const variants=all.filter(([,label])=>label.includes(' · ')&&label.split(' · ')[0]===name&&name!=='已导入');
      const rows=new Map(variants);for(const item of l.variants||[])rows.set(item.src,item.name);if(!rows.has(l.src))rows.set(l.src,fileName(l.src));return [...rows];
    }
    function decorateCards(){
      for(const card of root.querySelectorAll('.cr-card')){
        const l=member(doc(),card.dataset.container);if(!l)continue;
        if(visual(l)&&safe(media(l.src))&&card.querySelector('img'))A.getImage(media(l.src).replace(/^char:/,''));
        const versionsList=versions(l);if(versionsList.length>1){
          const bar=document.createElement('div');bar.className='sw-variants';bar.setAttribute('aria-label','悬停试表情，点击采用');
          for(const [key,name] of versionsList){
            const b=document.createElement('button');b.type='button';b.title=name;b.textContent=name.split(' · ').at(-1).slice(0,12);b.className=key===l.src?'on':'';b.disabled=l.lock;
            const image=card.querySelector('img');if(image&&!image.hidden){const initial=image.src;const preview=()=>{const path=srcURL(key);if(path)image.src=path;},back=()=>{image.src=initial;image.hidden=false;image.closest('.cr-art')?.removeAttribute('data-missing');};b.onpointerenter=b.onfocus=preview;b.onpointerleave=b.onblur=b.onpointercancel=back;}
            b.onclick=()=>{if(l.src!==key)commit(()=>{if(l.extra)delete l.extra.素材绑定;l.src=key;l.sourceName='';});};bar.append(b);
          }
          card.append(bar);
        }
      }
      const pane=$('#crDetails'),l=member(doc(),$('.cr-card.selected')?.dataset.container);
      if(l&&portrait(l)&&!l.lock&&pane){
        const box=document.createElement('div');box.className='sw-cast-actions';box.innerHTML='<button data-act="faces">添加差分</button><button data-act="align">换图对齐</button>';
        pane.querySelector('[data-cm="rackUpload"]')?.after(box);
        box.firstChild.onclick=()=>choose(true,texAccept,async files=>{
          if(files.length+(l.variants?.length||0)>62)return ping('一个角色最多 62 个自定义差分');
          const added=[];for(const f of files)added.push({src:await store(f),name:f.name.replace(/\.[^.]*$/,'')});
          if(!doc().layers.includes(l)||l.lock)return;
          commit(()=>{l.variants??=[{src:l.src,name:'原图'}];l.variants.push(...added);});
        });box.lastChild.onclick=()=>wizard(doc(),false,l.id);
      }
      queueBar();
    }
    function wizard(input=doc(),useCopy=false,initial=0){
      const owner=doc(),base=structuredClone(input),copy=structuredClone(input),rows=copy.layers.filter(l=>MW.Containers.isSlot(l)&&!['文字','音效'].includes(l.type)&&!l.lock);
      if(!rows.length)return ping('没有可以替换的图片或视频');
      const order=l=>portrait(l)?0:l.type==='视频'?1:2;rows.sort((a,b)=>order(a)-order(b));
      let at=Math.max(0,rows.findIndex(l=>l.id===initial)),t=clamp(initial?head():rows.find(l=>l.type==='视频')?.a||head(),0,copy.n-1),timer,disposed=false,pending=0;
      const purpose=(l,i)=>l.type==='视频'?(copy.name.includes('对碰')?'碰撞视频':'视频片段'):portrait(l)?(copy.name.includes('对碰')&&i<2?(i===0?'左侧进攻者':'右侧防守者'):(E.pose(l,0).x<720?'左侧':E.pose(l,0).x>1200?'右侧':'中央')+l.type):'场景背景';
      const pic=l=>portrait(l)?`<img src="${esc(srcURL(l.src))}" alt="原图">`:`<span>${esc(fileName(l.src))}</span>`;
      stop();D.open({title:useCopy?'换角套用 · '+copy.name:'换角与对齐',size:'wide',sub:'先选载体，再对齐参考线。所有调整只在右侧预演，确认后一次生效。',body:`<div class="sw-cast"><div class="sw-split"><figure><canvas id="swBefore" width="1920" height="1080"></canvas><figcaption>原演出</figcaption></figure><figure><canvas id="swAfter" width="1920" height="1080"></canvas><figcaption>换角预演</figcaption></figure></div>
        <label class="sw-slide">同帧对照<input type="range" min="0" max="${copy.n-1}" value="${t}" id="swCompare"><output></output></label>
        <div class="sw-cast-list"><header><b>原素材</b><b>用途</b><b>换成</b></header>${rows.map((l,i)=>`<div data-role="${i}"><button data-focus-cast="${i}">${pic(l)}</button><button data-focus-cast="${i}">${esc(purpose(l,i))}<small>${esc(l.name)} · ${l.keys.length} 帧动作</small></button><section><select data-swap="${i}" aria-label="${esc(l.name)}的新素材">${opts([[l.src,'保持原素材'],...sources(l.type).filter(x=>x[0]!==l.src)],l.src)}</select><button class="btn small" data-sfile="${i}">本地</button></section></div>`).join('')}</div>
        <div id="swAlign"></div></div>`,footer:`<button class="btn ghost" data-close>取消</button><div class="right"><button class="btn" id="swNextSlot">下一个容器</button><button class="btn primary" id="swAccept">确认${useCopy?'套用副本':'换角'}</button></div>`,onClose(){disposed=true;clearTimeout(timer);A.releaseVideos();MW.Stage.invalidate();},mount(box){
        const q=s=>box.querySelector(s),list=q('.sw-cast-list');
        function redraw(){
          if(disposed||!q('#swCompare'))return;clearTimeout(timer);
          for(const [canvas,d,tag] of [['#swBefore',base,'替换前'],['#swAfter',copy,'替换后']])E.render(q(canvas).getContext('2d'),d,t,false,tag);
          q('output').textContent=`${t} 帧 · ${(t/copy.fps).toFixed(2)} 秒`;
          const l=rows[at],old=member(base,l.id),c=q('#swOverlap');
          if(c){
            const g=c.getContext('2d');g.clearRect(0,0,c.width,c.height);const a=measure(old.src),b=measure(l.src);
            g.save();g.translate(300,280);g.scale(.46,.46);
            for(const [m,o] of [[a,old],[b,l]])if(m){g.globalAlpha=.53;g.drawImage(m.im,-m.w/2,-m.h/2+(o.dy||0),m.w,m.h);}
            g.globalAlpha=1;g.lineWidth=3;g.setLineDash([13,8]);if(a)for(const [h,color] of [[a.eye,'#7759e3'],[a.foot,'#00a791']]){g.beginPath();g.strokeStyle=color;g.moveTo(-640,h+(old.dy||0));g.lineTo(640,h+(old.dy||0));g.stroke();}g.restore();
          }
        }
        const paints=()=>{let left=5;const paint=()=>{if(disposed)return;redraw();if(left-->0)timer=setTimeout(paint,165);};paint();};
        function show(i,scroll=false){
          at=i;const l=rows[at];for(const item of list.querySelectorAll('[data-role]'))item.classList.toggle('active',+item.dataset.role===at);
          if(scroll)list.querySelector('.active')?.scrollIntoView({block:'nearest'});
          if(t<l.a||t>=l.b){t=l.a;q('#swCompare').value=t;}
          const align=q('#swAlign');align.hidden=!portrait(l);
          align.innerHTML=portrait(l)?`<canvas id="swOverlap" width="600" height="560"></canvas><div><b>${esc(l.name)} · 原图叠对</b><p>绿线为脚底，紫线为估算的眼睛位置。可手动微调。</p><div><button class="btn small" data-align="foot">脚底对齐</button> <button class="btn small" data-align="eye">眼线对齐</button> <button class="btn small" data-align="reset">还原</button></div><label>图内垂直偏移 <input type="number" min="-2000" max="2000" value="${l.dy||0}" id="swOffset"> 像素</label></div>`:'';
          if(portrait(l)){
            q('#swOffset').oninput=e=>{l.dy=clamp(Math.round(+e.target.value),-2000,2000);redraw();};
            align.querySelectorAll('[data-align]').forEach(b=>b.onclick=()=>{
              const old=member(base,l.id),a=measure(old.src),next=measure(l.src),key=b.dataset.align;
              if(key!=='reset'&&(!a||!next))return ping('请等待两张图片载入后再对齐');
              l.dy=key==='reset'?(old.dy||0):clamp(Math.round((old.dy||0)+a[key]-next[key]),-2000,2000);q('#swOffset').value=l.dy;redraw();
            });
          }
          paints();
        }
        q('#swCompare').oninput=e=>{t=+e.target.value;paints();};q('#swNextSlot').onclick=()=>show((at+1)%rows.length,true);
        list.querySelectorAll('[data-focus-cast]').forEach(b=>b.onclick=()=>show(+b.dataset.focusCast));
        list.querySelectorAll('[data-swap]').forEach(el=>el.onchange=()=>{const i=+el.dataset.swap;rows[i].src=el.value;rows[i].sourceName='';show(i);});
        list.querySelectorAll('[data-sfile]').forEach(b=>b.onclick=()=>{const i=+b.dataset.sfile,l=rows[i],v=l.type==='视频';choose(false,v?vidAccept:texAccept,async([f])=>{
          pending++;b.disabled=true;try{const key=await store(f,v);if(disposed)return;const select=q(`[data-swap="${i}"]`);select.add(new Option(f.name,key));select.value=key;l.src=key;l.sourceName=f.name;show(i);}finally{pending--;b.disabled=false;}
        });});
        q('#swAccept').onclick=()=>{if(pending)return ping('请等素材读完');if(doc()!==owner)return ping('模板已变化，请重新打开');D.close();if(useCopy){for(const l of rows)if(l.extra&&l.src!==member(base,l.id).src)delete l.extra.素材绑定;replace(copy);rack.reset();}else commit(()=>{for(const l of rows){const target=member(owner,l.id);if(target.src!==l.src&&target.extra)delete target.extra.素材绑定;Object.assign(target,{src:l.src,dy:l.dy,sourceName:l.sourceName});}});MW.toast('已换角，动作和关键帧保持原样');};
        show(at,true);
      }});
    }
    function queueBar(){
      const box=$('#swQueue');if(!box)return;
      if(queueFor!==doc()){for(const item of staged)URL.revokeObjectURL(item.url);staged=[];queueFor=doc();}
      box.hidden=!staged.length;if(!staged.length){box.replaceChildren();return;}
      const candidates=slots().filter(l=>visual(l)&&!l.lock);
      box.innerHTML=`<strong>暂存 ${staged.length}</strong><div>${staged.map(it=>`<label draggable="true" data-tile="${it.id}" title="${esc(it.file.name)} · 拖到目标容器上，或在这里选择"><img src="${esc(it.url)}" alt="${esc(it.file.name)}"><select aria-label="导入位置">${opts([['','新建候场角色'],...candidates.map(l=>[l.id,`替换 ${l.name} · 保留 ${l.keys.length} 帧动作`])],it.target||'')}</select><button title="移除图片">×</button></label>`).join('')}</div><button class="primary" id="swCommit">确认导入</button><button id="swClear">清空</button>`;
      box.querySelectorAll('[data-tile]').forEach(el=>{const item=staged.find(x=>x.id===+el.dataset.tile);
        el.ondragstart=e=>{e.dataTransfer.setData('application/mw-tile',String(item.id));e.dataTransfer.effectAllowed='move';};el.querySelector('select').onchange=e=>{item.target=+e.target.value;};
        el.querySelector('button').onclick=()=>{staged.splice(staged.indexOf(item),1);URL.revokeObjectURL(item.url);queueBar();};
      });
      $('#swClear').onclick=()=>{staged.forEach(x=>URL.revokeObjectURL(x.url));staged=[];queueBar();};$('#swCommit').onclick=()=>submitQueue().catch(e=>ping(e.message));
    }
    function enqueue(files,id=0){
      if(assigning)return;if(queueFor!==doc())queueBar();
      const images=[...files].filter(f=>/\.(png|jpe?g|webp)$/i.test(f.name));if(!images.length)return ping('需要 PNG、JPG 或 WebP 图片');
      if(staged.length+images.length>128)return ping('每批最多 128 张图片');
      images.forEach((file,i)=>staged.push({id:++seq,file,url:URL.createObjectURL(file),target:i?0:id}));queueBar();
    }
    async function submitQueue(){
      if(assigning||!staged.length)return;const d=doc(),plan=staged.map(it=>({...it})),ids=plan.filter(x=>x.target).map(x=>x.target);
      if(new Set(ids).size!==ids.length)return ping('同一容器只能替换一次，请为每张图片选择不同位置');
      if(d.layers.length+plan.length-ids.length>256)return ping('导入后超过 256 层，请分批或减少新建数量');
      if(ids.some(id=>!member(d,id)||member(d,id).lock||!visual(member(d,id))))return ping('目标容器被移除或锁定，请重新选择');
      assigning=true;const box=$('#swQueue');box.inert=true;
      try{
        const fingerprint=E.encode(d);
        for(const [i,it] of plan.entries()){if(d!==doc()||!$('#swCommit'))throw Error('已离开容器设置，未写入模板');$('#swCommit').textContent=`${i+1} / ${plan.length}`;it.path??=await store(it.file);}
        if(d!==doc()||E.encode(d)!==fingerprint)throw Error('模板已变动，请再次确认导入');
        commit(()=>{for(const item of plan){const l=item.target?member(d,item.target):make(d,'角色',item.path);if(l.extra)delete l.extra.素材绑定;l.src=item.path;l.dy=0;l.sourceName=item.file.name;if(!item.target){l.off=true;l.name=item.file.name.replace(/\.[^.]+$/,'').slice(0,54);}URL.revokeObjectURL(item.url);}staged=[];});
        MW.toast(`已导入 ${plan.length} 张图片，可一次撤销全部`);
      }finally{assigning=false;box.inert=false;queueBar();}
    }
    function lineups(){
      const d=doc(),all=slots();if(!all.length)return ping('先添加容器再保存阵容');
      const list=d.lineups||[],active=all.filter(l=>!l.off);
      D.open({title:'常用阵容',sub:'只记住哪些容器上场，图片和动作仍用现在的。',size:'narrow',body:`<div class="sw-team"><label>阵容名称<input class="input" id="swTeamName" maxlength="36" placeholder="例如：客厅三人组"></label><button class="btn" id="swTeamSave">保存当前 ${active.length} 个</button></div><div id="swTeams">${list.map((v,i)=>`<button class="btn" data-team="${i}">${esc(v.name)} · ${v.ids.length}</button>`).join('')||'<p>还没有阵容。</p>'}</div><div id="swTeamDiff"></div>`,footer:'<button class="btn ghost" data-close>取消</button><div class="right"><button id="swTeamDelete" class="btn" hidden>删除阵容</button><button id="swTeamUse" class="btn primary" disabled>确认切换</button></div>',mount(box){
        const q=s=>box.querySelector(s);let picked;
        q('#swTeamSave').onclick=()=>{const name=q('#swTeamName').value.trim();if(!name||list.some(x=>x.name===name))return ping('请填写不同的阵容名字');if(list.length>=60)return ping('每个模板最多 60 个阵容');D.close();commit(()=>{(d.lineups??=[]).push({name,ids:active.map(l=>l.id)});});MW.toast('已记住上场名单，请保存模板以便复用');};
        box.querySelectorAll('[data-team]').forEach(b=>b.onclick=()=>{
          picked=list[+b.dataset.team];const add=all.filter(l=>l.off&&picked.ids.includes(l.id)),hide=active.filter(l=>!picked.ids.includes(l.id));
          const labels=ls=>esc(ls.map(l=>l.name).join('、')||'无');q('#swTeamDiff').innerHTML=`<b>${esc(picked.name)}</b><p>上场：${labels(add)}</p><p>收起：${labels(hide)}</p><p>已移除：${picked.ids.filter(id=>!member(d,id)).length} 个</p>`;q('#swTeamUse').disabled=false;q('#swTeamDelete').hidden=false;
        });
        q('#swTeamUse').onclick=()=>{D.close();commit(()=>all.forEach(l=>l.off=!picked.ids.includes(l.id)));};q('#swTeamDelete').onclick=()=>{D.close();commit(()=>list.splice(list.indexOf(picked),1));};
      }});
    }
    const missing=()=>slots().filter(l=>visual(l)&&l.src&&!l.lock&&safe(media(l.src))&&!/^(bg:|white$|black$)/.test(media(l.src))&&A.getImage(media(l.src).replace(/^char:/,''))?.error);
    function relink(){
      const old=doc(),bad=missing();if(!bad.length)return ping('暂未检测到缺图，请先检查是否锁定或仍在加载');
      let selections=new Map();D.open({title:'重新定位图片',size:'wide',sub:'可选择原来存放图片的文件夹。相同文件名仅作为候选，不会自动替换。',body:'<button class="btn" id="swFolder">选择文件夹比对</button><div id="swLocateList"></div>',footer:'<button class="btn ghost" data-close>取消</button><div class="right"><button class="btn primary" id="swRelink">确认关联</button></div>',mount(box){
        const draw=files=>{
          const area=box.querySelector('#swLocateList');area.replaceChildren();
          for(const l of bad){const file=l.sourceName||fileName(l.src).replace(/-[a-f0-9]{12,}(?=\.png)/i,''),candidates=files.filter(f=>f.name.toLowerCase()===file.toLowerCase());
            const row=document.createElement('label');row.innerHTML=`<span>${esc(l.name)} · ${esc(file)}</span><select aria-label="重新关联候选"><option value="">暂不关联</option>${opts(candidates.map((f,i)=>[i,f.webkitRelativePath||f.name]),-1)}</select><button class="btn small">另选图片</button>`;
            const sel=row.querySelector('select');sel.onchange=()=>{if(sel.value==='')selections.delete(l.id);else selections.set(l.id,candidates[+sel.value]);};
            row.querySelector('button').onclick=()=>choose(false,texAccept,([f])=>{candidates.push(f);sel.add(new Option(f.name,String(candidates.length-1)));sel.value=candidates.length-1;sel.onchange();});area.append(row);
          }
        };draw([]);box.querySelector('#swFolder').onclick=()=>choose(true,texAccept,files=>{selections.clear();draw(files);},true);
        box.querySelector('#swRelink').onclick=async e=>{if(!selections.size)return ping('先为缺图选一个候选');const b=e.target;b.disabled=true;try{
          const pairs=[];for(const [id,file] of selections)pairs.push([id,file.name,await store(file)]);if(old!==doc()||!b.isConnected)return;
          D.close();commit(()=>{for(const [id,name,path] of pairs){const l=member(old,id);if(l.extra)delete l.extra.素材绑定;l.src=path;l.sourceName=name;}});
        }catch(err){ping(err.message);}finally{b.disabled=false;}};
      }});
    }
    function panel(){
      const batch=$('.cr-batch');if(!batch)return;
      batch.querySelector('[data-action]')?.remove();const tools=document.createElement('div');tools.className='sw-team';tools.dataset.action='batch';
      tools.innerHTML='<button id="swAddFiles">批量导图</button><button id="swLineup">阵容</button><button id="swRecast">换角</button><button id="swMissing" title="检查并重新关联缺图">补图</button>';
      batch.querySelector('.grow')?.after(tools);$('#swLineup').onclick=lineups;$('#swAddFiles').onclick=()=>choose(true,texAccept,enqueue);$('#swRecast').onclick=()=>wizard();$('#swMissing').onclick=relink;
      const grid=$('#crGrid');grid.ondragover=e=>{
        if(!e.dataTransfer.types.some(s=>['Files','application/mw-tile'].includes(s)))return;
        e.preventDefault();const l=member(doc(),e.target.closest('[data-container]')?.dataset.container);
        const note=$('.cr-footer span');if(note)note.textContent=l?(visual(l)&&!l.lock?`替换「${l.name}」 · 保留 ${l.keys.length} 帧动作`:'请拖到未锁定的图片容器或空白处'):'放开后添加到暂存带，确认时新建候场容器';
      };
      const reset=()=>{const n=$('.cr-footer span');if(n)n.textContent='勾选上场，取消勾选可保留动作';};grid.ondragleave=e=>{if(!grid.contains(e.relatedTarget))reset();};
      grid.ondrop=e=>{e.preventDefault();reset();const l=member(doc(),e.target.closest('[data-container]')?.dataset.container);if(l&&(!visual(l)||l.lock))return ping('该容器不能替换图片');const tile=staged.find(x=>x.id===+e.dataTransfer.getData('application/mw-tile'));if(tile){tile.target=l?.id||0;queueBar();}else enqueue(e.dataTransfer.files,l?.id||0);};
    }
    return {decorateCards,panel,wizard,enqueue,relink,lineups,store,missing,reset(){for(const it of staged)URL.revokeObjectURL(it.url);staged=[];queueFor=null;}};
  }
  MW.Casting={create,store,measure};
})(window.MW);
