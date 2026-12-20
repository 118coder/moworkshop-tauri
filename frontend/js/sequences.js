/* 总剪辑台。编辑序列头，保留内部逐行剧本。预览只读，确认才进入一次撤销。 */
(function(MW){
  'use strict';
  const prefix='# mw-sequence:',header=/^\s*#\s*mw-sequence:(.*)$/;
  const globalKinds={music:'全局音乐',video:'全局视频',subtitle:'全局字幕',marker:'剧情标记'};
  function globalEditor(line=0){
    const {S,esc}=MW,owner=S.doc,original=owner.rgl;
    const old=line?JSON.parse(MW.getLine(line).replace(/^\s*#\s*mw-global:/,'')):{};
    const field=(key,label,value,min=0,max=21600000)=>`<div class="field"><label>${label}<input class="input" type="number" required min="${min}" max="${max}" name="${key}" value="${Number(old[key]??value)}"></label></div>`;
    MW.Dialogs.open({title:line?'修改作品轨道':'添加作品轨道',sub:'时间使用整部作品的帧数。修改剧本内部长度不会移动作品轨道。',body:`<form id="gwForm">
      <div class="field"><label>内容类型<select class="input" name="kind">${Object.entries(globalKinds).map(([k,v])=>`<option value="${k}" ${old.kind===k?'selected':''}>${v}</option>`).join('')}</select></label></div>
      <div class="field"><label>素材路径、字幕正文或标记名<input name="value" class="input" required maxlength="8192" value="${esc(String(old.value||''))}"></label></div>
      <div class="field-row">${field('start','起始帧',Math.round(S.time))}${field('frames','长度（帧）',S.tl.fps*3,1)}</div>
      <div id="gwSound"><div class="field-row">${field('trim','素材裁入帧',0)}${field('volume','音量 %',80,0,100)}</div>
      <div class="field-row">${field('fadeIn','声音淡入（帧）',0)}${field('fadeOut','声音淡出（帧）',0)}</div>
      <p>声音或视频请用工程内的素材路径。音乐不足时循环播放，视频结束时保持最后一帧。</p></div></form><p id="gwError" role="alert"></p>`,
      footer:`<button class="btn" data-close>取消</button>${line?'<button class="btn" id="gwRemove">移除片段</button>':''}<button class="btn primary" id="gwSave">确认应用</button>`,mount(box){
        const form=box.querySelector('form'),fields=form.elements,err=box.querySelector('#gwError');
        function refresh(){box.querySelector('#gwSound').hidden=!['music','video'].includes(fields.kind.value);}
        fields.kind.onchange=refresh;refresh();form.onsubmit=e=>e.preventDefault();
        async function submit(remove){
          if(!remove&&!form.reportValidity())return;
          const entry={...old,id:old.id||crypto.randomUUID(),kind:fields.kind.value,value:fields.namedItem('value').value.trim()};
          for(const k of ['start','frames','volume','fadeIn','fadeOut','trim'])entry[k]=Number(fields[k].value);
          if(['marker','subtitle'].includes(entry.kind))entry.fadeIn=entry.fadeOut=entry.trim=0;
          if(entry.kind==='marker')entry.frames=1;
          const rows=original.split('\n');rows.splice(line?line-1:rows.length,line?1:0,...(remove?[]:['# mw-global:'+JSON.stringify(entry)]));
          const relocate=i=>remove?(i===line?0:i>line?i-1:i):i;
          try{
            const response=await MW.api.exportDoc({...owner,rgl:rows.join('\n')},'json');
            if(response.diagnostics?.errors?.length)throw Error(response.diagnostics.errors[0].message);
            if(owner!==S.doc||owner.rgl!==original)throw Error('原稿已变更，请重新打开');
            MW.Dialogs.close();await MW.mutateScript(()=>rows,remove?'移除作品片段':'编辑作品片段',{relocate});MW.Timeline.enterSequence(0);
          }catch(e){err.textContent=e.message;}
        }
        box.querySelector('#gwSave').onclick=()=>submit(false);
        if(line)box.querySelector('#gwRemove').onclick=()=>submit(true);
      }});
  }
  function open(index){
    const {S,esc}=MW,owner=S.doc,original=owner.rgl,lines=original.split('\n'),clips=S.tl.sequences||[];
    const at=S.selection.line||1,found=clips.find(c=>at>=c.firstLine&&at<=c.lastLine);
    const selected=typeof index==='number'?index:found?.firstLine||0;
    const old=selected?JSON.parse(lines[selected-1].match(header)[1]):null;
    const spec=old||{id:crypto.randomUUID(),name:'剧本 '+(clips.length+1),mode:'natural',fps:S.tl.fps,track:0};
    const field=(title,id,value='',type='text',attrs='')=>`<div class="field"><label for="sq${id}">${title}</label><input id="sq${id}" class="input" type="${type}" value="${esc(String(value??''))}" ${attrs}></div>`;
    const modes={natural:'自然速度',fit:'整体适配',markers:'标记对齐'};
    const list=clips.map(c=>`<div class="field-row"><button class="btn small" data-seq="${c.firstLine}">${esc(c.name)}</button><span>轨道 ${c.track} · ${c.start}–${c.start+c.frames} 帧 · ${modes[c.mode]}</span><button class="btn small" data-enter="${c.firstLine}">进入细调</button></div>`).join('');
    MW.Dialogs.open({title:'总剪辑台',size:'wide',sub:'起点留空自动接在前一段之后。指定起点和不同轨道可并行播放。每条序列延续到下一条序列开始前。',
      body:`<div class="field-row"><button class="btn small" id="sqGlobal">添加音乐、视频、字幕或标记</button></div>
      ${S.tl.cues.filter(c=>c.id.startsWith('global.')).map(c=>`<button class="btn small" data-global-line="${c.line}">${globalKinds[c.kind]} · ${c.start} 帧 · ${esc((c.params.text||c.params.src||'').slice(-36))}</button>`).join('')}${list}<div class="field-row"><button class="btn small" data-seq="0">从所选行切出新序列</button><button class="btn small" id="sqAppend">追加一份剧本</button></div>
      <form id="sqForm"><div class="field-row">${field('序列名称','Name',spec.name,'text','required maxlength="80"')}${field('从第几行开始','Line',selected||at,'number',`min="1" max="${lines.length}" required ${old?'disabled':''}`)}${field('轨道','Track',spec.track,'number','min="0" max="64" required')}</div>
      <div class="field-row">${field('作品起点（帧）','Start',spec.start,'number','min="0" placeholder="顺序接入"')}${field('原帧率','Fps',spec.fps||S.tl.fps,'number','min="1" max="240" required')}
      <div class="field"><label for="sqMode">同步方式</label><select class="input" id="sqMode">${Object.entries(modes).map(([id,name])=>`<option value="${id}" ${spec.mode===id?'selected':''}>${name}</option>`).join('')}</select></div>${field('目标长度（帧）','Frames',spec.frames,'number','min="1"')}</div>
      <div class="field" id="sqMarkField"><label for="sqMarkers">每行一个标记，依次填名称、原片段帧、目标片段帧</label><textarea class="input" id="sqMarkers" rows="3" placeholder="登场,20,30&#10;转身,40,80">${esc((spec.markers||[]).map(x=>x.join(',')).join('\n'))}</textarea></div>
      <div class="field" id="sqTextField" hidden><label for="sqText">粘贴剧本正文，沿用当前工程的角色和素材</label><textarea class="input" rows="6" id="sqText"></textarea></div></form>
      <div id="sqConflicts" role="alert" class="form-note sq-conflicts" hidden></div>
      <div id="sqResult" role="status" class="form-note">确认前会检查标记顺序、速度和原声时长。</div>`,
      footer:`<button class="btn" data-close>取消</button>${old?'<button class="btn" id="sqUnwrap">仅移除序列头</button>':''}<button class="btn" id="sqPreview">预览排程</button><button class="btn primary" id="sqApply" disabled>确认应用</button>`,
      mount(box){
        box.querySelector('#sqGlobal').onclick=()=>globalEditor();
        for(const b of box.querySelectorAll('[data-global-line]'))b.onclick=()=>globalEditor(+b.dataset.globalLine);
        const q=id=>box.querySelector('#sq'+id),value=id=>q(id).value.trim(),num=id=>value(id)===''?null:Number(value(id));
        let preview=null,serial=0,append=false;
        function showConflicts(errs=[]){
          const box=q('Conflicts');if(!box)return;
          box.hidden=!errs.length;
          box.innerHTML=errs.length?`<strong>冲突清单（${errs.length}）</strong><ul>${errs.map(e=>`<li>${esc(e)}</li>`).join('')}</ul>`:'';
        }
        function invalidate(){serial++;preview=null;q('Apply').disabled=true;q('Result').textContent='修改后请重新预览。';q('Frames').disabled=value('Mode')==='natural';q('Frames').required=!q('Frames').disabled;q('MarkField').hidden=value('Mode')!=='markers';showConflicts([]);}
        q('Form').oninput=invalidate;q('Form').onsubmit=e=>e.preventDefault();invalidate();
        for(const b of box.querySelectorAll('[data-seq]'))b.onclick=()=>open(+b.dataset.seq);
        for(const b of box.querySelectorAll('[data-enter]'))b.onclick=()=>{MW.Dialogs.close();MW.Timeline.enterSequence(+b.dataset.enter);};
        q('Append').onclick=()=>{append=true;if(q('Unwrap'))q('Unwrap').disabled=true;q('TextField').hidden=false;q('Text').required=true;q('Line').disabled=true;q('Line').value=lines.length+1;q('Name').value='剧本 '+(clips.length+1);invalidate();q('Text').focus();};
        async function check(remove=false){
          if(!remove&&!q('Form').reportValidity())return;
          invalidate();const n=serial;const row=append?lines.length+1:num('Line'),next=lines.slice(),editing=!!old&&!append;
          try{
            if((remove||editing)&&(!old||row!==selected||!header.test(next[row-1]||'')))throw Error('原序列头已变化，请重开总剪辑台。');
            if(remove){next.splice(selected-1,1);}
            else{
              const mode=value('Mode'),conflicts=[];
              const markers=[];
              if(mode==='markers'){
                const rows=value('Markers').split('\n').map(x=>x.trim()).filter(Boolean);
                if(!rows.length)conflicts.push('标记对齐至少需要一个中间标记。');
                const seen=new Set();let lastX=0,lastY=0;
                rows.forEach((raw,i)=>{
                  const a=raw.split(/[,，]/).map(x=>x.trim());
                  if(a.length!==3||!a[0]||!a.slice(1).every(s=>/^\d+$/.test(s))){conflicts.push(`标记第 ${i+1} 行格式错误：「${raw}」应为 名称,原片段帧,目标片段帧`);return;}
                  const [name,xs,ys]=a,x=+xs,y=+ys;
                  if(seen.has(name))conflicts.push(`标记「${name}」重复，标记名称须唯一。`);
                  seen.add(name);
                  if(x<=lastX)conflicts.push(`标记「${name}」原片段帧 ${x} 未递增（须大于前一个标记 ${lastX}）。`);
                  if(y<=lastY)conflicts.push(`标记「${name}」目标片段帧 ${y} 未递增（须大于前一个标记 ${lastY}）。`);
                  lastX=x;lastY=y;markers.push([name,x,y]);
                });
                const target=num('Frames');
                if(target!=null)for(const [name,,y] of markers)if(y>=target)conflicts.push(`标记「${name}」目标帧 ${y} 超出目标长度 ${target}（须小于目标长度）。`);
              }
              const fpsValue=num('Fps');
              if(fpsValue!=null&&(fpsValue<1||fpsValue>240))conflicts.push('原帧率须在 1 到 240 之间。');
              if(mode!=='natural'){const target=num('Frames');if(target==null||target<1)conflicts.push('请填写大于 0 的目标长度（帧）。');}
              const trackValue=num('Track');
              if(trackValue!=null&&(trackValue<0||trackValue>64))conflicts.push('轨道须在 0 到 64 之间。');
              if(conflicts.length){showConflicts(conflicts);q('Result').textContent=`发现 ${conflicts.length} 处冲突，修正后再预览。`;return;}
              const head=prefix+JSON.stringify({...(append?{}:spec),id:append?crypto.randomUUID():spec.id,name:value('Name'),mode,start:num('Start'),track:trackValue,fps:fpsValue,frames:mode==='natural'?null:num('Frames'),markers});
              if(!editing&&header.test(next[row-1]||''))throw Error('这一行已有序列，请从上方列表选择它。');
              next.splice(row-1,editing?1:0,head);
              if(append){const body=MW.CommandZh.readScript(q('Text').value);if(body.split('\n').some(l=>header.test(l))||body.startsWith('# [摸工坊行演出'))throw Error('请粘贴单条序列的正文，含行设置的文件请先用导入功能打开。');next.push(body);}
            }
            const relocate=i=>remove?(i===selected?0:i>selected?i-1:i):editing||i<row?i:i+1;
            const doc=structuredClone(owner);doc.rgl=next.join('\n');doc.overrides.lines=Object.fromEntries(Object.entries(doc.overrides.lines||{}).map(([i,v])=>[relocate(+i),v]).filter(([i])=>i));
            const r=await MW.api.exportDoc(doc,'json');if(n!==serial)return;
            const errors=r.diagnostics?.errors||[];if(errors.length){
              const list=errors.map(e=>`第 ${e.line||'?'} 行 ${e.message}`);
              showConflicts(list);throw Error(`发现 ${list.length} 处冲突，请查看冲突清单。`);
            }
            const tl=JSON.parse(r.content).timeline,rows=tl.sequences||[];
            const summary=rows.map(c=>`${c.name} · ${c.sourceFrames} → ${c.frames} 帧，作品 ${c.start}–${c.start+c.frames} 帧`).join(' / ');
            q('Result').textContent=[remove?'仅移除序列设置，保留正文。':'',summary,`合计 ${tl.totalFrames} 帧`,...(r.diagnostics?.warnings||[]).filter(w=>w.code==='W_SEQUENCE_AUDIO').map(w=>w.message)].filter(Boolean).join('　');
            showConflicts([]);preview={next,relocate,row};q('Apply').disabled=false;
          }catch(e){if(n===serial)q('Result').textContent=e.message;}
        }
        if(q('Unwrap'))q('Unwrap').onclick=()=>check(true);
        q('Preview').onclick=()=>check();q('Apply').onclick=async()=>{
          if(!preview)return;if(owner!==S.doc||original!==owner.rgl)return MW.toast('原稿已变化，请重新打开总剪辑台','warn');
          const {next,relocate,row}=preview;MW.Dialogs.close();await MW.mutateScript(()=>next,'调整剧本序列',{select:row,relocate});MW.Timeline.enterSequence(0);
        };
      }});
  }
  MW.Sequences={open,globalEditor,globalKinds};
})(window.MW);
