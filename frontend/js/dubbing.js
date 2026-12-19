/* 配音台：支持本机 System / Beats 节奏音 / Azure / 阿里云 / 腾讯云 BYOK，用户确认后一次回填。 */
(() => {
  const { esc, S } = MW;
  async function call(key, args = {}) {
    const r = await MW.api.mcp({jsonrpc:'2.0', id:1, method:'tools/call',
      params:{name:'moworkshop_'+key, arguments:args}}, 60000);
    if (!r.result?.structuredContent) throw Error(r.error?.message || r.result?._meta?.message || '服务未返回配音结果');
    return r.result.structuredContent;
  }
  function open(openEditorMagic) {
    const original = S.doc, current = S.selection.line;
    const demo = () => S.ui.previewDoc || MW.Atelier?.practicing;
    if (!original || demo()) return MW.toast('请先切回自己的工程再配音','warn');
    const {maskedSymbols}=MW.Preferences.current;
    const doc = {rgl:original.rgl, chars:original.chars, media:original.media, config:original.config};
    const wire=MW.SoundMagic.compatible(doc),sourceRows=doc.rgl.split('\n');
    const stale = () => demo() || S.doc !== original || original.rgl !== doc.rgl || original.chars !== doc.chars;
    let closed=false, busy=false, stop=false, audio;
    const skipped=new Set(), rows=[], takes=new Map(), failures=new Map();
    const keys0=MW.Preferences.ttsKeys?.()||{};
    MW.Dialogs.open({title:'配音台',sub:'支持本机离线语音、Beats 节奏音与自备密钥（BYOK）云端语音。关闭或撤销不会删除已生成的 WAV。',size:'wide',
      body:`<div class="dub-controls">
        <label>选句<select class="select" id="dubRange"><option value="marked">仅星标</option><option value="one">当前行 · ${current}</option><option value="all">全部对白</option></select></label>
        <label>角色<select class="select" id="dubCast"><option value="">全部角色</option></select></label>
        <label>引擎<select class="select" id="dubEngine"><option value="">全部</option><option value="System">Windows 本机</option><option value="Beats">Beats 节奏音（零密钥）</option><option value="Azure">Azure Speech (BYOK)</option><option value="Aliyun">阿里云 NLS (BYOK)</option><option value="Tencent">腾讯云 TTS (BYOK)</option></select></label>
        <label>声音<select class="select" id="dubVoice"><option value="">沿用角色设置</option><option value="auto">按语言自动选 (System)</option></select></label>
      </div>
      <div class="dub-controls" style="margin-top:6px">
        <label>音量偏移(dB)<input class="input" id="dubBal" type="number" min="-40" max="40" step="0.5" placeholder="自动查表" style="width:92px"></label>
        <label style="display:inline-flex;align-items:center;gap:4px"><input type="checkbox" id="dubTrim" checked> 裁去首尾静音</label>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          <button type="button" class="btn small" id="dubMagic" disabled>本句音效魔术与节奏音</button>
          <button type="button" class="btn small" id="dubKeyBtn">云端 BYOK 密钥配置…</button>
        </div>
      </div>
      <div id="dubKeyPane" hidden class="pref-box" style="margin:8px 0">
        <p class="form-note">密钥仅存本机浏览器 localStorage（mw.ttsKeys），绝不写入工程或偏好导出。</p>
        <div class="form-grid">
          <div class="field"><label>Azure Key / Region</label><div style="display:flex;gap:6px"><input class="input" id="keyAzKey" type="password" placeholder="Subscription Key" value="${esc(keys0.azure?.key||'')}"><input class="input" id="keyAzReg" placeholder="eastasia" value="${esc(keys0.azure?.region||'eastasia')}" style="width:110px"></div></div>
          <div class="field"><label>阿里云 AppKey / AKID / Secret</label><div style="display:flex;gap:6px"><input class="input" id="keyAliApp" placeholder="AppKey" value="${esc(keys0.aliyun?.appkey||'')}"><input class="input" id="keyAliId" placeholder="AKID" value="${esc(keys0.aliyun?.akid||'')}"><input class="input" id="keyAliSec" type="password" placeholder="Secret" value="${esc(keys0.aliyun?.aksecret||'')}"></div></div>
          <div class="field"><label>腾讯云 SecretId / SecretKey / Region</label><div style="display:flex;gap:6px"><input class="input" id="keyTctId" placeholder="SecretId" value="${esc(keys0.tencent?.secretId||'')}"><input class="input" id="keyTctSec" type="password" placeholder="SecretKey" value="${esc(keys0.tencent?.secretKey||'')}"><input class="input" id="keyTctReg" placeholder="ap-guangzhou" value="${esc(keys0.tencent?.region||'ap-guangzhou')}" style="width:120px"></div></div>
        </div>
      </div>
      <p id="dubInfo" role="status">正在检查对白与音源目录…</p><div id="dubList"></div><p id="dubPath" class="form-note"></p>`,
      footer:`<button class="btn" id="dubStop" disabled>本句后停止</button><div class="right"><button class="btn" id="dubRun" disabled>生成录音</button><button class="btn primary" id="dubApply" disabled>回填到剧本</button></div>`,
      onClose(){ closed=stop=true; audio?.pause(); },
      async mount(box) {
        const $=q=>box.querySelector('#dub'+q), info=$('Info'), list=$('List'), path=$('Path'),
          range=$('Range'), cast=$('Cast'), engine=$('Engine'), voice=$('Voice'), bal=$('Bal'), trim=$('Trim'),
          magic=$('Magic'), run=$('Run'), apply=$('Apply'), cancel=$('Stop'), keyBtn=$('KeyBtn'), keyPane=$('KeyPane');
        const readKeys=()=>{
          const k={
            azure:{key:box.querySelector('#keyAzKey').value.trim(),region:box.querySelector('#keyAzReg').value.trim()||'eastasia'},
            aliyun:{appkey:box.querySelector('#keyAliApp').value.trim(),akid:box.querySelector('#keyAliId').value.trim(),aksecret:box.querySelector('#keyAliSec').value.trim()},
            tencent:{secretId:box.querySelector('#keyTctId').value.trim(),secretKey:box.querySelector('#keyTctSec').value.trim(),region:box.querySelector('#keyTctReg').value.trim()||'ap-guangzhou'},
          };
          MW.Preferences.saveTtsKeys?.(k);
          return k;
        };
        keyBtn.onclick=()=>{keyPane.hidden=!keyPane.hidden;};
        keyPane.onchange=readKeys;
        let catalog, quiet=false;
        const fillVoices=()=>{
          const prev=voice.value, eng=engine.value;
          voice.innerHTML='<option value="">沿用角色设置</option><option value="auto">按语言自动选 (System)</option>';
          if(!catalog)return;
          if(!eng||eng==='System'){
            for(const v of catalog.voices||[])voice.add(new Option(`[System] ${v.language} · ${v.name}`,`System::${v.name}`));
          }
          if(!eng||eng==='Beats'){
            for(const b of catalog.beats||[])voice.add(new Option(`[Beats] ${b}`,b));
            for(const a of (MW.S.doc?.media||'').split('\n')){
              const m=/^\s*([^\s=#]+)\s*=\s*Audio\b/.exec(a);
              if(m)voice.add(new Option(`[Beats音效] SE-${m[1]}`,`Beats::SE-${m[1]}`));
            }
          }
          for(const c of catalog.cloudCatalog||[]){
            if(c.service==='Beats')continue;
            if(eng&&c.service!==eng)continue;
            voice.add(new Option(`[${c.service}] ${c.description||c.voice}`,c.spec));
          }
          if([...voice.options].some(o=>o.value===prev))voice.value=prev;
        };
        try {
          catalog=await call('voices');
          if(closed)return;
          fillVoices();
          let line=1;
          do {
            const p=await call('voice_plan',{doc:wire,maskedSymbols,line,limit:1000});
            if(closed)return;
            rows.push(...p.items); quiet=p.quiet; line=p.nextLine;
          } while(line);
        } catch(e) { if(!closed)info.textContent=e.message; return; }
        for(const name of new Set(rows.map(r=>r.speaker)))cast.add(new Option(name,name));
        if(!rows.some(r=>r.marked&&!r.reason))range.value='one';
        if(!rows.some(r=>r.line===current)&&range.value==='one')range.value='marked';
        const currentDialogue=rows.some(r=>r.line===current);
        magic.onclick=()=>{
          if(busy||takes.size||!currentDialogue)return;
          if(stale()){info.textContent='工程已变化，请重新打开配音台。';return;}
          if(typeof openEditorMagic==='function')openEditorMagic();
          else MW.SoundStudio.open(current);
        };
        const filtered=()=>rows.filter(r=>(!cast.value||r.speaker===cast.value)&&
          (range.value==='all'||(range.value==='one'?r.line===current:r.marked)));
        const pending=r=>!r.reason&&!takes.has(r.line)&&!skipped.has(r.line);
        function status(r) {
          const t=takes.get(r.line);
          return t?`<button class="btn" data-listen="${r.line}" title="${esc(t.voice)}">试听 ${t.seconds} 秒</button>`:esc(r.reason||failures.get(r.line)||(voice.value==='auto'?'按语言选声':voice.value)||(r.configuredVoice==='NA'?'':r.configuredVoice)||'自动选声');
        }
        function render(message='') {
          const shown=filtered(), n=shown.filter(pending).length;
          const warning=quiet?'本集不自动朗读，已禁止生成配音。':(!catalog.available&&(!engine.value||engine.value==='System'))?catalog.reason:'';
          info.textContent=warning||message||`共 ${shown.length} 句 · 可生成 ${n} 句 · 已跳过 ${shown.filter(r=>r.reason||skipped.has(r.line)).length} 句`;
          list.innerHTML=shown.map(r=>`<div class="dub-row"><input type="checkbox" data-pick="${r.line}" aria-label="选中第 ${r.line} 行" ${quiet||busy||r.reason||takes.has(r.line)?'disabled':''} ${r.reason||skipped.has(r.line)?'':'checked'}><span>${r.line}</span><strong>${esc(r.speaker)}</strong><span>${esc(r.text)}</span><span data-state="${r.line}">${status(r)}</span></div>`).join('')||'没有符合条件的对白，请换一个选句范围或角色。';
          for(const el of [range,cast,engine,voice,bal,trim])el.disabled=busy;
          apply.classList.toggle('primary',takes.size>0);run.classList.toggle('primary',!takes.size);
          magic.disabled=busy||takes.size>0||!currentDialogue;
          magic.title=busy||takes.size?'请先完成并回填录音':!currentDialogue?'请在剧本里选中一句对白':`从第 ${current} 行打开音效面板，直接写入剧本指令，不生成 WAV`;
          cancel.disabled=!busy;run.disabled=!!warning||busy||!n;apply.disabled=busy||!takes.size;
          run.textContent=`生成 ${n} 句`;apply.textContent=`回填全部 ${takes.size} 句`;
        }
        engine.onchange=()=>{fillVoices();render();};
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
          const queue=filtered().filter(pending), chosen=voice.value, ttsKeys=readKeys();
          const bVal=bal.value.trim()===''?undefined:Number(bal.value);
          stop=false;busy=true;render();let done=0,failed=0;
          for(const r of queue){
            if(stop||closed||stale())break;
            info.textContent=`生成中 ${done+failed+1} / ${queue.length} · 第 ${r.line} 行`;
            try {
              const args={doc:wire,maskedSymbols,line:r.line,generate:true,voice:chosen||undefined,trimSilence:trim.checked,ttsKeys};
              if(Number.isFinite(bVal))args.balanceDb=bVal;
              const t=await call('synthesize',args);
              if(closed)return;
              const header=MW.SoundMagic.split(sourceRows[r.line-1]),take=MW.SoundMagic.split(t.replacement);
              if(wire!==doc&&header&&take)t.replacement=header.prefix+take.suffix;
              takes.set(r.line,t);failures.delete(r.line);done++;path.textContent=t.path;
            } catch(e) { failures.set(r.line,e.message);failed++; }
            if(closed)return;
            list.querySelector(`[data-state="${r.line}"]`).innerHTML=status(r);
          }
          busy=false;
          if(!closed)render(stale()?'工程已变化，请重新打开配音台。':`${stop?'已停止 · ':''}新增 ${done} 句${failed?` · 失败 ${failed} 句，可重试或配置密钥`:''} · 剧本尚未修改`);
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
