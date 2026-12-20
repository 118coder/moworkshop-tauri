/* 首选项只读写下面列出的本机键。不把用户选择的文件交给后端，也不枚举本机其它设置。 */
(() => {
  'use strict';
  const {esc}=MW;
  const bool={true:'开启',false:'关闭'};
  // echo: 原始平面键。map: 回声值 → 本地值。范围用小数存储，界面用百分数。
  const fields={
    theme:{echo:'System.theme',label:'明暗',def:'auto',map:{rplgenlight:'light',rplgendark:'dark'},opts:{auto:'跟随系统',dark:'深色',light:'浅色'}},
    scriptSize:{echo:'System.editer_fontsize',label:'剧本字号',def:'auto',font:true},
    scriptPalette:{echo:'System.editer_colorschemes',label:'剧本配色',def:'skin',opts:{skin:'跟随皮肤',monokai:'Monokai 深色','ayu-dark':'Ayu 深色','ayu-light':'Ayu 浅色',dracula:'Dracula',mariana:'Mariana'}},
    logSize:{echo:'System.terminal_fontsize',label:'日志字号',def:'auto',font:true},
    mediaMenu:{echo:'Edit.tab_media_listmod',label:'素材补全',def:'plain',map:{basic:'plain',color_group:'group',color_label:'label'},opts:{plain:'直接列表',label:'显示颜色标注',group:'按颜色标签分组'}},
    diceMode:{echo:'BIA.dice_mode',label:'检定规则',def:'COC',opts:{COC:'小于等于目标成功 · COC',DND:'大于等于目标成功 · DND',ruleless:'只显示出目'}},
    diceThreshold:{echo:'BIA.dice_threshold',label:'两端显著区间',def:.05,range:[0,50]},
    biaSize:{echo:'BIA.font_size',label:'数字字号 / 画面高度',def:.0521,range:[3,7]},
    heartGap:{echo:'BIA.heart_distance',label:'心形间距 / 画面宽度',def:.026,range:[.85,3.1]},
    progress:{echo:'Preview.progress_bar_style',label:'舞台进度条',def:'color',opts:{color:'主题色',black:'黑白',hide:'隐藏'}},
    showFps:{echo:'Preview.framerate_counter',label:'舞台帧率',def:true,opts:bool},
    auto_periods:{echo:'Edit.auto_periods',label:'普通模式自动补句号',def:false,opts:bool},
    movieCrf:{echo:'Export.crf',label:'视频质量（越低越清晰）',def:24,integer:true},
    movieSrt:{echo:'Export.export_srt',label:'随视频生成同名字幕',def:false,opts:bool},
    maskedSymbols:{echo:'Edit.masked_symbol',label:'朗读跳过的字符',def:''},
    lang:{echo:'System.lang',label:'界面语言',def:'zh',opts:{zh:'简体中文',en:'English'}},
    performanceMode:{echo:'System.performance_mode',label:'轻量性能模式',def:false,opts:bool},
    gpuMode:{echo:'System.gpu_mode',label:'GPU 加速模式（全程开启）',def:true,opts:bool},
    workshopPath:{echo:'System.workshop_path',label:'创意工坊扩展目录',def:'',pathLike:true},
    biaFont:{echo:'BIA.font',label:'检定 / 血条数字字体',def:''},
    heartPic:{echo:'BIA.heart_pic',label:'自定义血条心形图',def:'',pathLike:true},
    heartShape:{echo:'BIA.heart_shape',label:'心形图形',def:'solid',opts:{solid:'实心心形 ♥',outline:'轮廓心形 ♡'}},
    importMode:{echo:'Edit.import_mode',label:'媒体导入方式',def:'add',opts:{add:'新增（不覆盖同名）',replace:'覆盖同名'}},
    autoConvert:{echo:'Edit.auto_convert',label:'非 WAV 音频自动转换',def:'ask',opts:{ask:'每次询问',yes:'自动转为 WAV',no:'保持原格式'}},
    renameBroadcast:{echo:'Edit.rename_boardcast',label:'更名同步广播引用',def:'ask',opts:{ask:'每次询问',yes:'自动同步更新',no:'仅改当前定义'}},
    asteriskImport:{echo:'Edit.asterisk_import',label:'星标文件导入自动计时',def:true,opts:bool},
    hwaccels:{echo:'Export.hwaccels',label:'GPU 高速渲染（硬件编码，自动选择可用显卡）',def:false,opts:bool},
    alphaexp:{echo:'Export.alpha_export',echoAliases:['Export.alphaexp'],label:'MP4 同时导出透明蒙版轨 (.alpha.mp4)',def:false,opts:bool},
    forceSplitClip:{echo:'Export.force_split_clip',label:'Premiere XML 在所有断句切分片段',def:false,opts:bool}
  };
  const keys=Object.keys(fields),controls=keys.slice(5), fonts={auto:'跟随皮肤'};
  for(let n=10;n<=24;n++)fonts[n]=n+' 像素';
  for(const f of Object.values(fields))if(f.font)f.opts=fonts;
  const reading=Object.fromEntries(keys.slice(1,5).map(k=>[k,[fields[k].label,fields[k].opts]]));
  function valid(f,v){
    if(typeof v!==typeof f.def)return false;
    if(f.integer)return Number.isInteger(v)&&v>=0&&v<=51;
    if(f.range)return Number.isFinite(v)&&v>=f.range[0]/100&&v<=f.range[1]/100;
    if(f.opts)return Object.hasOwn(f.opts,v);
    const maxLen=f.pathLike?512:128;
    return Array.from(v).length<=maxLen&&!/[\x00-\x1f\x7f]/.test(v);
  }
  const encode=v=>typeof v==='boolean'?v?'1':'0':String(v);
  const snapshot=()=>Object.fromEntries(keys.map(k=>[k,localStorage.getItem('mw.'+k)]));
  const same=(a,b)=>keys.every(k=>a[k]===b[k]);
  function decode(raw){
    return Object.fromEntries(keys.map(k=>{
      const f=fields[k],s=raw[k];let v=s;
      if((f.range||f.integer)&&s!==null&&s!=='')v=Number(s);
      if(f.opts===bool)v=s==='1'?true:s==='0'?false:null;
      return [k,valid(f,v)?v:f.def];
    }));
  }
  let current=decode({});try{current=decode(snapshot());}catch{}
  function inspect(obj){
    if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('需要 JSON 对象');
    const result={},skip={private:0,unknown:0,bad:0}, own=obj.format==='mw-preferences/1';
    const data=own?obj.settings:obj;
    if(!data||typeof data!=='object'||Array.isArray(data))throw Error('设置格式不正确');
    for(const key of Object.keys(data)){
      if(/^(Aliyun|Azure|Tencent|TTSKey)\./i.test(key)){skip.private++;continue;}
      const k=keys.find(k=>own?k===key:fields[k].echo===key||(fields[k].echoAliases||[]).includes(key));
      if(!k){skip.unknown++;continue;}
      const f=fields[k];let value=data[key];
      if(!own){
        if(f.map)value=typeof value==='string'&&Object.hasOwn(f.map,value)?f.map[value]:undefined;
        if(f.font)value=Number.isInteger(value)?String(value):undefined;
      }
      if(!valid(f,value)){skip.bad++;continue;}
      result[k]=value;
    }
    return {result,skip};
  }
  const display=(f,v)=>f.integer?String(v):f.opts?f.opts[v]:f.range?Number((v*100).toFixed(4))+'%':v||'不跳过';
  function gpuNote(){
    if(!MW.GPU)return 'GPU 加速模式默认全程开启：界面、画布、滚动与拖动统一由显卡合成。';
    MW.GPU.probe();
    if(MW.GPU.software)return 'GPU 加速模式（默认全程开启）：当前环境未检测到可用显卡，会自动回退到软件渲染；不影响工程与导出。';
    return 'GPU 加速模式（默认全程开启）：当前渲染器 '+esc(MW.GPU.renderer||'硬件加速')+'，界面、画布、滚动与拖动全程由显卡合成。';
  }
  function control(k){
    const f=fields[k],id=`data-replay="${k}"`;
    const ph=k==='workshopPath'?'外部 .rgint 模板目录（可选）':k==='heartPic'?'@/ 或本地 PNG 路径（留空用默认心形）':k==='biaFont'?'如 Source Han Sans CN / Microsoft YaHei UI':'例如：～★（逐字忽略）';
    const pickBtn=k==='workshopPath'?`<button type="button" class="btn small" data-pick-pref="workshopPath" data-pick-kind="dir">浏览目录…</button>`:
      k==='heartPic'?`<button type="button" class="btn small" data-pick-pref="heartPic" data-pick-kind="open">选图片…</button>`:'';
    const html=f.integer?`<input class="input" ${id} type="number" min="0" max="51" step="1">`:f.opts?`<select ${id} class="select">${Object.entries(f.opts).map(([v,label])=>`<option value="${v}">${label}</option>`).join('')}</select>`:
      f.range?`<span><input class="input" ${id} type="number" min="${f.range[0]}" max="${f.range[1]}" step="any"> %</span>`:
      `<span style="display:flex;gap:6px;align-items:center"><input class="input" ${id} placeholder="${ph}" autocomplete="off">${pickBtn}</span>`;
    return `<label class="pref-line"><span>${f.label}</span>${html}</label>`;
  }
  function pane(){return `<div class="settings-pane" data-pane="replay">
    <section class="pref-box"><b>从回声工坊迁移</b>
      <p>选取 preference.json 或摸工坊偏好文件。只在本机读取，可逐项确认。不会导入云端密钥。</p>
      <div class="pref-ops"><input hidden id="prefFile" type="file" accept="application/json,.json"><button class="btn primary" id="prefOpen">选择文件</button><button class="btn" id="prefExport">导出本机偏好</button><button class="btn" id="prefReset">恢复默认…</button><button disabled class="btn" id="prefUndo">撤销</button></div>
      <div role="status" id="prefStatus"></div><div id="prefChanges"></div>
    </section>
    <h3>检定与血量 (BIA)</h3>${['diceMode','diceThreshold','biaSize','heartGap','biaFont','heartPic','heartShape'].map(control).join('')}
    <p class="form-note">剧本写几就出几。默认两端各 5%，百面骰的 1–5 和 96–100 标为大成功或大失败。支持自定义字体、实心/空心或贴图血条。</p>
    <h3>预览、语言与工坊</h3>${['lang','performanceMode','gpuMode','workshopPath','progress','showFps'].map(control).join('')}
    <p class="form-note" data-gpu-note>${gpuNote()}</p>
    <h3>编辑、导入与媒体处理</h3>${['auto_periods','importMode','autoConvert','renameBroadcast','asteriskImport','maskedSymbols'].map(control).join('')}
    <h3>离线出片与 PR XML</h3>${['movieCrf','movieSrt','hwaccels','alphaexp','forceSplitClip'].map(control).join('')}
    <p class="form-note">跳过的字符只影响朗读与新配音，不删字幕。进度条和帧率不录入成片。</p>
  </div>`;}
  function mount(box,applyReading,download){
    const $=q=>box.querySelector(q),status=$('#prefStatus'),changes=$('#prefChanges'),file=$('#prefFile'),undo=$('#prefUndo');
    let before=null,after=null,loadId=0;
    const message=t=>status.textContent=t;
    function sync(){
      const previous=current;current=decode(snapshot());applyReading();
      for(const el of box.querySelectorAll('[data-reading]'))el.value=current[el.dataset.reading];
      // 预览链接中的 ?theme= 是本次查看的临时覆盖。打开设置时不能拿本机保存值
      // 把它改回去，否则暗色设置会在弹窗挂载的一瞬间闪回亮色。
      const urlTheme=new URLSearchParams(location.search).has('theme');
      if(!urlTheme&&MW.Skin?.preference()!==current.theme)MW.Skin?.setTheme(current.theme);
      box.querySelectorAll('#setTheme button').forEach(b=>b.classList.toggle('active',b.dataset.v===current.theme));
      for(const k of controls){const input=$(`[data-replay="${k}"]`);input.value=fields[k].range?Number((current[k]*100).toFixed(6)):current[k];}
      $('[data-replay="diceThreshold"]').disabled=current.diceMode==='ruleless';
      if(previous.diceMode!==current.diceMode||previous.diceThreshold!==current.diceThreshold)MW.compileNow();
      document.documentElement.lang=current.lang==='en'?'en':'zh-CN';
      document.body?.setAttribute('data-perf',current.performanceMode?'1':'0');
      MW.GPU?.apply?.();
      MW.Stage.invalidate();MW.emit('tick');
    }
    function commit(next,base,revert=false){
      ++loadId;changes.replaceChildren();
      if(!same(snapshot(),base)){message('设置已在别处更改。请重新预览。');sync();return;}
      const changed=keys.filter(k=>base[k]!==next[k]);
      if(!changed.length){message('设置没有变化。');return;}
      function put(k,v){if(v===null)localStorage.removeItem('mw.'+k);else localStorage.setItem('mw.'+k,v);}
      const written=[];
      try{
        for(const k of changed){put(k,next[k]);written.push(k);}
        if(!same(snapshot(),next))throw Error();
      }catch{
        for(const k of written.reverse())try{put(k,base[k]);}catch{}
        message(same(snapshot(),base)?'本机保存失败，已保留原设置。':'本机存储不可用，请检查设置。');sync();return;
      }
      before=base;after=next;undo.disabled=revert;sync();
      message(revert?'已恢复上一步设置。':`已应用 ${changed.length} 项，仅影响这台电脑。`);
    }
    function preview({result,skip},base){
      const old=decode(base),diff=Object.keys(result).filter(k=>result[k]!==old[k]);
      message(`可更改 ${diff.length} 项 · 相同 ${Object.keys(result).length-diff.length} · 跳过授权 ${skip.private} / 不支持 ${skip.unknown} / 无效 ${skip.bad}`);
      changes.replaceChildren();if(!diff.length)return;
      changes.innerHTML=diff.map(k=>`<label><input type="checkbox" checked value="${k}"><span>${fields[k].label}</span><span>${esc(display(fields[k],old[k]))} → ${esc(display(fields[k],result[k]))}</span></label>`).join('')+
        '<div class="pref-ops"><button class="btn primary" id="prefApply">应用所选</button><button class="btn" id="prefCancel">取消</button></div>';
      $('#prefCancel').onclick=()=>{changes.replaceChildren();message('未更改设置。');};
      changes.onchange=()=>{$('#prefApply').disabled=!changes.querySelector('input:checked');};
      $('#prefApply').onclick=()=>{const next={...base};for(const el of changes.querySelectorAll('input:checked'))next[el.value]=encode(result[el.value]);commit(next,base);};
    }
    for(const k of controls){const el=$(`[data-replay="${k}"]`),f=fields[k];el.onchange=()=>{
      const v=f.integer?el.valueAsNumber:f.range?el.valueAsNumber/100:f.opts===bool?el.value==='true':f.pathLike&&MW.cleanPath?MW.cleanPath(el.value):el.value;
      if(f.pathLike&&typeof v==='string'&&el.value!==v)el.value=v;
      if(!valid(f,v)){message(f.integer?'请输入 0 到 51 的整数。':f.range?`请输入 ${f.range[0]} 到 ${f.range[1]} 之间的百分数。`:'字符长度超限或含不支持的控制符。');sync();return;}
      const base=snapshot();commit({...base,[k]:encode(v)},base);
    };}
    box.querySelectorAll('[data-pick-pref]').forEach(btn=>btn.onclick=async()=>{
      const k=btn.dataset.pickPref,kind=btn.dataset.pickKind||'dir';
      try{
        if(kind==='dir'){
          const r=await MW.api.dialogPick({kind,title:fields[k].label,initialDir:current[k]||''});
          if(!r.cancelled&&r.path){const base=snapshot();commit({...base,[k]:encode(r.path)},base);}
        }else{
          const filter='图像文件 (*.png;*.jpg;*.webp;*.gif)|*.png;*.jpg;*.jpeg;*.webp;*.gif|所有文件 (*.*)|*.*';
          const paths=await MW.native.pickFiles('image',false,{title:fields[k].label,initialDir:current[k]||'',filter});
          if(paths&&paths[0]){const base=snapshot();commit({...base,[k]:encode(paths[0])},base);}
        }
      }catch(e){MW.toast('未能调用系统选择器：'+(e&&e.message?e.message:e),'warn');}
    });
    $('#prefOpen').onclick=()=>file.click();
    file.onchange=async()=>{
      const picked=file.files[0];file.value='';if(!picked)return;
      const id=++loadId,base=snapshot();changes.replaceChildren();
      if(picked.size>256*1024)return message('文件超过 256 KB，请选择偏好文件。');
      try{const text=await picked.text();if(id===loadId&&box.isConnected)preview(inspect(JSON.parse(text.replace(/^\uFEFF/,''))),base);}
      catch{if(id===loadId)message('无法读取，请确认文件是 UTF-8 的 JSON 设置对象。');}
    };
    $('#prefReset').onclick=()=>{++loadId;preview(inspect({format:'mw-preferences/1',settings:decode({})}),snapshot());};
    undo.onclick=()=>commit(before,after,true);
    $('#prefExport').onclick=()=>download('摸工坊-偏好.json',JSON.stringify({format:'mw-preferences/1',settings:decode(snapshot())},null,2),'application/json');
    sync();
  }
  function ttsKeys(){
    try{return JSON.parse(localStorage.getItem('mw.ttsKeys')||'{}')||{};}catch{return {};}
  }
  function saveTtsKeys(obj){
    try{localStorage.setItem('mw.ttsKeys',JSON.stringify(obj||{}));}catch{}
  }
  MW.Preferences={pane,mount,reading,inspect,ttsKeys,saveTtsKeys,get current(){return current;},rules:()=>({diceMode:current.diceMode,diceThreshold:current.diceThreshold})};
})();
