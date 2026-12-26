/* 智能建项：输入与当前工程隔离；生成不切稿，打开时再询问。 */
(function (MW) {
  'use strict';
  const D = MW.Dialogs;
  const formats = {auto:'自动识别',dialogue:'姓名：对白',plain:'逐行旁白',qqexport:'QQ 导出',qqcopy:'QQ 复制',qqchannel:'QQ 频道',sealdice:'海豹骰',fvtt:'FVTT 日志',rendered:'尖括号发言',rgloid:'RGL 仅取对白'};
  const options = Object.entries(formats).map(([k,v])=>`<option value="${k}">${v}</option>`).join('');
  const friendly = {bai:'左侧立绘',hei:'右侧立绘',NA:'无立绘',bubble_left:'左气泡',bubble_right:'右气泡',bubble_caption:'字幕'};
  D.openSmart = (seed='',format='auto') => {
    if (MW.Atelier?.practicing || MW.S.ui.previewDoc) return MW.toast('请先退出练习或示例预览','warn');
    D.open({title:'从稿件新建工程',size:'xwide smart-dialog',sub:'先看分集和角色分配。生成独立工程后，再选择要打开的那一集。',
      body:`<div class="smart-grid">
      <fieldset id="smartForm">
        <label class="field">工程名<input class="input" id="smartName" maxlength="80" placeholder="例如：末班渡船"></label>
        <div class="smart-half"><label class="field">稿件格式<select class="select" id="smartFormat">${options}</select></label>
        <label class="field">每集发言数 · 0 不分集<input id="smartSize" class="input" type="number" min="0" max="50000" value="200"></label></div>
        <div class="smart-row"><label for="smartText">正文</label><button class="btn small ghost" id="smartExample">试用示例</button><button class="btn small" id="smartPick">读取 UTF-8 文件</button>
        <input hidden type="file" id="smartFile" accept=".txt,.log,.rgl,.md,text/plain"></div>
        <textarea class="textarea" id="smartText" spellcheck="false" placeholder="粘贴对白、旁白或聊天记录，也可以拖入文本文件。&#10;&#10;阿澄：渡船还会回来吗？&#10;小满：你听，雾里有铃声。"></textarea>
        <label class="field">画面模板<select class="select" id="smartStyle"><option value="study">灯下书房 · 双人轮换</option><option value="street">雪夜街道 · 双人轮换</option><option value="caption">暗场字幕 · 不放立绘</option><option value="rgint">本机回声模板 · main.rgint</option></select></label>
        <div id="smartExternal" hidden><label class="field">选择可信模板<input id="smartTemplate" type="file" accept=".rgint,.json"></label>
        <label class="field">模板所在目录 · 用来链接图片<input id="smartDir" class="input" placeholder="粘贴 main.rgint 所在目录的完整路径"></label>
        <label><input id="smartSample" type="checkbox"> 附上模板自带的示例剧本</label></div>
        <details><summary>封面与原稿备份</summary><label class="field">封面路径（选填）<input class="input" id="smartCover"></label>
        <label><input type="checkbox" id="smartKeep"> 工程内保留原稿（可能包含账号，请勿公开）</label></details>
      </fieldset>
      <section class="smart-proof"><strong id="smartStat" aria-live="polite">分集预览</strong>
        <div id="smartEmpty"><b>写好第一句，就能试排</b><p>对白用“姓名：内容”，无署名的行当旁白。上一句太长，可以缩进下一行继续写。</p><p>按发言数分集，连续的多行消息算一条。导入 RGL 时只提取对白，要保留演出请改用三件套导入。</p></div>
        <div id="smartPreview" hidden><label class="field">选集查看首尾台词<select id="smartEpisode" class="select"></select></label>
          <div id="smartEnds"></div><b>角色与画面</b><div id="smartPeople"></div><div id="smartWarnings"></div><div id="smartTarget"></div></div>
      </section></div>`,
      footer:`<span id="smartNote" role="status">预览不写文件</span><div class="right"><button class="btn ghost" data-close="1">关闭</button><button class="btn" id="smartCheck">预览分集</button><button class="btn primary" id="smartSave" disabled>生成新工程</button></div>`,mount});
    function mount(box) {
      const el=k=>box.querySelector('#smart'+k), form=el('Form'), note=el('Note'), check=el('Check'), save=el('Save');
      let result=null,rev=0,busy=false;
      const current=n=>n===rev && form.isConnected && box.parentNode.classList.contains('open');
      const say=(s,warn=false)=>{note.textContent=s;note.classList.toggle('problem',warn);};
      const invalidate=()=>{
        rev++;result=null;save.disabled=true;el('Preview').hidden=true;el('Empty').hidden=false;
        el('Stat').textContent='分集预览';el('External').hidden=el('Style').value!=='rgint';say('预览不写文件');
      };
      el('Text').value=seed;el('Format').value=format;
      for(const event of ['input','change'])form.addEventListener(event,e=>{if(e.target!==el('File'))invalidate();});
      el('Example').onclick=async()=>{
        if(el('Text').value.trim()&&!await MW.native.confirm('替换输入框里的文字？不会改动当前工程。','替换文字'))return;
        invalidate();el('Name').value||='末班渡船';el('Format').value='auto';el('Size').value=3;
        el('Text').value='渡口的钟停了整整一年。\n阿澄：渡船还会回来吗？\n小满：你听，雾里有铃声。\n阿澄：可我没看见船。\n小满：往水里看。\n水下亮起了一排窗户。';
      };
      const read=async(file,limit)=>{
        if(!file||file.size>limit)throw Error(limit===524288?'请选择不超过 512 KiB 的模板':'请选择不超过 4 MiB 的文本文件');
        const bytes=await file.arrayBuffer();
        try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw Error('文件不是 UTF-8，请先另存为 UTF-8 文本');}
      };
      const load=async file=>{
        if(!file||busy||form.disabled)return;
        if(el('Text').value.trim()&&!await MW.native.confirm('用文件替换输入框里的文字？','替换文字'))return;
        invalidate();const n=rev;
        try{const s=await read(file,4194304);if(!current(n))return;
          el('Text').value=s;el('Name').value||=file.name.replace(/\.[^.]+$/,'').slice(0,80);say('已读取 '+file.name);
        }catch(e){if(current(n))say(e.message,true);}
      };
      el('Pick').onclick=()=>el('File').click();el('File').onchange=e=>{const file=e.target.files[0];e.target.value='';load(file);};
      el('Text').ondragover=e=>e.preventDefault();el('Text').ondrop=e=>{e.preventDefault();load(e.dataTransfer.files[0]);};
      const ends=()=>{const ep=result.episodes[el('Episode').selectedIndex];el('Ends').textContent=ep.first+(ep.start===ep.end?'':'\n'+ep.last);};
      el('Episode').onchange=ends;
      function show(data){
        result=data;el('Preview').hidden=false;el('Empty').hidden=true;
        el('Stat').textContent=`${formats[data.format]} · ${data.lines} 条 · ${data.speakers.length} 人 · ${data.episodes.length} 集`;
        const i=Math.max(0,el('Episode').selectedIndex);
        el('Episode').replaceChildren(...data.episodes.map(e=>new Option(`${e.name}　发言 ${e.start} – ${e.end}`,e.name)));
        el('Episode').selectedIndex=data.generated?i:0;ends();
        el('People').innerHTML=data.speakers.map(p=>`<div><b>${MW.esc(p.name)}</b><span>${MW.esc(friendly[p.animation]||p.animation)} · ${MW.esc(friendly[p.bubble]||p.bubble)}</span><span>${p.count} 条</span></div>`).join('');
        el('Warnings').textContent=data.warnings.join('\n');el('Target').textContent=(data.generated?'已保存：':'将保存到：')+data.target;
        if(data.generated){save.textContent='打开所选集';check.hidden=true;say('已生成，原稿未切换');}
        else if(data.exists)say('已有同名工程，请修改工程名',true);else say('核对无误后生成');
      }
      async function run(generate){
        if(busy)return;
        const n=rev,opening=result?.generated;
        if(opening&&!await MW.confirmReplace())return;
        busy=true;check.disabled=save.disabled=true;form.disabled=true;
        try{
          if(opening){
            const path=result.path,ep=el('Episode').value;
            const r=await MW.replaceProject(()=>MW.api.rgpjOpen(path,ep),{source:true});
            if(r){MW.Atelier?.save('lastRgpj',r.sourcePath||path);if(current(n))D.close();MW.toast(`已打开 ${ep}`,'ok');}return;
          }
          if(MW.Atelier?.practicing||MW.S.ui.previewDoc)throw Error('请先退出练习或示例预览');
          const args={name:el('Name').value.trim(),text:el('Text').value,format:el('Format').value,template:el('Style').value,perEpisode:el('Size').valueAsNumber,cover:el('Cover').value.trim(),keepSource:el('Keep').checked};
          if(!args.name||!args.text.trim())throw Error('请填写工程名和正文');
          if(!Number.isInteger(args.perEpisode)||args.perEpisode<0||args.perEpisode>50000)throw Error('每集发言数请填 0 到 50000 的整数');
          if(args.template==='rgint'){args.rgint=await read(el('Template').files[0],524288);args.assetDir=el('Dir').value;args.includeExample=el('Sample').checked;}
          if(!current(n))return;
          if(generate){args.generate=true;args.planId=result.planId;}
          say(generate?'正在生成新工程…':'正在逐集检查…');
          const r=await MW.api.mcp({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'moworkshop_smart_project',arguments:args}},120000);
          if(r.error||r.result?.isError)throw Error(r.error?.message||r.result?._meta?.message||'建项失败');
          const data=r.result.structuredContent;
          if(current(n))show(data);else if(data.generated)MW.toast('工程已保存：'+data.path,'ok',8000);
        }catch(e){if(current(n)){say(e.message,true);if(!opening)result=null;}}
        finally{busy=false;if(form.isConnected){form.disabled=!!result?.generated;check.disabled=false;save.disabled=!result||result.exists;}}
      }
      check.onclick=()=>run(false);save.onclick=()=>run(true);
    }
  };
  D.storyFormats=options;
})(window.MW);
