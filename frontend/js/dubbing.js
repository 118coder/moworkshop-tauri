/* 配音台：快照只读生成，用户确认后一次回填。 */
(() => {
  const { esc, S } = MW;
  async function call(key, args = {}) {
    const r = await MW.api.mcp({jsonrpc:'2.0', id:1, method:'tools/call',
      params:{name:'moworkshop_'+key, arguments:args}}, 60000);
    if (!r.result?.structuredContent) throw Error(r.error?.message || r.result?._meta?.message || '服务未返回配音结果');
    return r.result.structuredContent;
  }
  function open() {
    const original = S.doc, current = S.selection.line;
    const demo = () => S.ui.previewDoc || MW.Atelier?.practicing;
    if (!original || demo()) return MW.toast('请先切回自己的工程再配音','warn');
    const {maskedSymbols}=MW.Preferences.current;
    const doc = {rgl:original.rgl, chars:original.chars};
    const stale = () => demo() || S.doc !== original || original.rgl !== doc.rgl || original.chars !== doc.chars;
    let closed=false, busy=false, stop=false, audio;
    const skipped=new Set(), rows=[], takes=new Map(), failures=new Map();
    MW.Dialogs.open({title:'配音台',sub:'本机合成 · 先生成 WAV，试听满意后再回填。关闭或撤销不会删除已生成的文件。',size:'wide',
      body:`<div class="dub-controls">
        <label>选句<select class="select" id="dubRange"><option value="marked">仅星标</option><option value="one">当前行 · ${current}</option><option value="all">全部对白</option></select></label>
        <label>角色<select class="select" id="dubCast"><option value="">全部角色</option></select></label>
        <label>声音<select class="select" id="dubVoice"><option value="">沿用角色设置</option><option value="auto">按语言自动选</option></select></label>
      </div><p id="dubInfo" role="status">正在检查对白与本机声音…</p><div id="dubList"></div><p id="dubPath" class="form-note"></p>`,
      footer:`<button class="btn" id="dubStop" disabled>本句后停止</button><div class="right"><button class="btn" id="dubRun" disabled>生成录音</button><button class="btn primary" id="dubApply" disabled>回填到剧本</button></div>`,
      onClose(){ closed=stop=true; audio?.pause(); },
      async mount(box) {
        const $=q=>box.querySelector('#dub'+q), info=$('Info'), list=$('List'), path=$('Path'),
          range=$('Range'), cast=$('Cast'), voice=$('Voice'), run=$('Run'), apply=$('Apply'), cancel=$('Stop');
        let catalog, quiet=false;
        try {
          catalog=await call('voices');
          if(closed)return;
          for(const v of catalog.voices) voice.add(new Option(v.language+' · '+v.name,v.name));
          let line=1;
          do {
            const p=await call('voice_plan',{doc,maskedSymbols,line,limit:1000});
            if(closed)return;
            rows.push(...p.items); quiet=p.quiet; line=p.nextLine;
          } while(line);
        } catch(e) { if(!closed)info.textContent=e.message; return; }
        for(const name of new Set(rows.map(r=>r.speaker)))cast.add(new Option(name,name));
        if(!rows.some(r=>r.marked&&!r.reason))range.value='one';
        if(!rows.some(r=>r.line===current)&&range.value==='one')range.value='marked';
        const filtered=()=>rows.filter(r=>(!cast.value||r.speaker===cast.value)&&
          (range.value==='all'||(range.value==='one'?r.line===current:r.marked)));
        const pending=r=>!r.reason&&!takes.has(r.line)&&!skipped.has(r.line);
        function status(r) {
          const t=takes.get(r.line);
          return t?`<button class="btn" data-listen="${r.line}" title="${esc(t.voice)}">试听 ${t.seconds} 秒</button>`:esc(r.reason||failures.get(r.line)||(voice.value==='auto'?'按语言选声':voice.value)||(r.configuredVoice==='NA'?'':r.configuredVoice)||'自动选声');
        }
        function render(message='') {
          const shown=filtered(), n=shown.filter(pending).length;
          const warning=quiet?'本集不自动朗读，已禁止生成配音。':!catalog.available?catalog.reason:'';
          info.textContent=warning||message||`共 ${shown.length} 句 · 可生成 ${n} 句 · 已跳过 ${shown.filter(r=>r.reason||skipped.has(r.line)).length} 句`;
          list.innerHTML=shown.map(r=>`<div class="dub-row"><input type="checkbox" data-pick="${r.line}" aria-label="选中第 ${r.line} 行" ${quiet||busy||r.reason||takes.has(r.line)?'disabled':''} ${r.reason||skipped.has(r.line)?'':'checked'}><span>${r.line}</span><strong>${esc(r.speaker)}</strong><span>${esc(r.text)}</span><span data-state="${r.line}">${status(r)}</span></div>`).join('')||'没有符合条件的对白，请换一个选句范围或角色。';
          for(const el of [range,cast,voice])el.disabled=busy;
          apply.classList.toggle('primary',takes.size>0);run.classList.toggle('primary',!takes.size);
          cancel.disabled=!busy;run.disabled=!!warning||busy||!n;apply.disabled=busy||!takes.size;
          run.textContent=`生成 ${n} 句`;apply.textContent=`回填全部 ${takes.size} 句`;
        }
        for(const el of [range,cast,voice])el.onchange=()=>render();
        list.onchange=e=>{
          const line=Number(e.target.dataset.pick);if(!line)return;
          if(e.target.checked)skipped.delete(line);else skipped.add(line);
          render();list.querySelector(`[data-pick="${line}"]`)?.focus({preventScroll:true});
        };
        list.onclick=async e=>{
          const t=takes.get(Number(e.target.closest('[data-listen]')?.dataset.listen));if(!t)return;
          audio?.pause();audio=new Audio(MW.assetURL(t.path));path.textContent=t.voice+' · '+t.path;
          try {await audio.play();} catch {if(!closed)info.textContent='试听失败，请检查文件是否还在。';}
        };
        cancel.onclick=()=>{stop=true;cancel.disabled=true;info.textContent='当前句完成后停止…';};
        run.onclick=async()=>{
          const queue=filtered().filter(pending), chosen=voice.value;
          stop=false;busy=true;render();let done=0,failed=0;
          for(const r of queue){
            if(stop||closed||stale())break;
            info.textContent=`生成中 ${done+failed+1} / ${queue.length} · 第 ${r.line} 行`;
            try {
              const t=await call('synthesize',{doc,maskedSymbols,line:r.line,generate:true,voice:chosen||undefined});
              if(closed)return;
              takes.set(r.line,t);failures.delete(r.line);done++;path.textContent=t.path;
            } catch(e) { failures.set(r.line,e.message);failed++; }
            if(closed)return;
            list.querySelector(`[data-state="${r.line}"]`).innerHTML=status(r);
          }
          busy=false;
          if(!closed)render(stale()?'工程已变化，请重新打开配音台。':`${stop?'已停止 · ':''}新增 ${done} 句${failed?` · 失败 ${failed} 句，可换声音重试`:''} · 剧本尚未修改`);
        };
        apply.onclick=async()=>{
          if(stale()){info.textContent='工程已变化，未回填。请重新打开配音台。';return;}
          MW.Dialogs.close();
          await MW.mutateScript(lines=>{for(const [line,t] of takes) lines[line-1]=t.replacement; return lines;},'配音回填');
          MW.toast(`已回填 ${takes.size} 句，可一次撤销`,'ok');
        };
        render();
      }
    });
  }
  MW.Dubbing={open};
})();
