/* 摸工坊 · 回声工坊交互完整复刻：RGL 可编辑剧本区 + TAE 文本联想引擎
 * 依据官方 GUI_Snippets.py、GUI_CodeView.py、RGLRightClick 逐条移植。
 * 设计原则：菜单和编辑区支持中文显示，提交时还原官方 RGL 语法。
 */
(function () {
  'use strict';
  const root = typeof MW === 'undefined' ? null : MW;
  if (!root) return;

  const esc = root.esc;

  /* ============ 编辑器功能模块：高亮 / 补全上下文 / 补全候选（features/editor/，须在 rgl-editor.js 之前加载） ============ */
  const editorFeatures = root.Features && root.Features.Editor;
  if (!editorFeatures || !editorFeatures.createRglHighlight || !editorFeatures.createRglContext || !editorFeatures.createRglCompletion) {
    console.error('rgl-editor: 缺少 features/editor 模块（rgl-highlight.js / rgl-context.js / rgl-completion.js），请在 rgl-editor.js 之前引入');
    return;
  }
  const { highlightLine } = editorFeatures.createRglHighlight({ MW: root, esc });
  const { contextOf } = editorFeatures.createRglContext({ MW: root });
  const { SNIPPETS: S, charRows, charNames, subTypes, customCols, mediaDefs, mediaNames, menuItems } =
    editorFeatures.createRglCompletion({ MW: root });

  /* ============ Tab 补全统一说明字典（已抽离至 js/domain/command-docs.js） ============ */
  const COMMAND_DOCS = (MW.CommandDocs && MW.CommandDocs.COMMAND_DOCS) || {};
  const docForItem = (ctx, it) => (MW.CommandDocs && MW.CommandDocs.docForItem ? MW.CommandDocs.docForItem(ctx, it) : null);

  /* ============ 编辑器主类 ============ */
  let editor = null;

  // 从上到下：编辑、播放与配音、输出、批量操作。图标、朗读名称与按键说明只维护一份。
  const railGroups = [
    [['save','save','保存工程','Ctrl+S'], ['undo','undo','撤销','Ctrl+Z'], ['redo','redo','重做','Ctrl+Y'],
      ['find','search','查找与替换','Ctrl+F']],
    [['templates','sparkle','演出组合模板'],['dialogue','duet','多人互动编排'],['preview','play','在专业模式播放预览'], ['magic','sliders-horizontal','音效魔术与节奏音']],
    [['exportpr','cut-list','导出 PR 工程（XML）'], ['exportvideo','film','导出视频']],
    [['asteriskAdd','star-add','添加语音合成星标'], ['asteriskDel','star-remove','移除语音合成星标'],
      ['intelImport','import','智能导入剧本']],
  ];
  function railHTML() {
    return railGroups.map(group=>group.map(([action,icon,label,key])=>`
      <button type="button" data-ract="${action}" aria-label="${label}" tabindex="${action==='save'?0:-1}"
        ${key?`aria-keyshortcuts="${key.replace('Ctrl','Control')}"`:''}>
        <svg aria-hidden="true" focusable="false"><use href="#i-${icon}"/></svg>
      </button>`).join('')).join('<span class="rgl-rail-sep" aria-hidden="true"></span>');
  }

  function mount(host, opts) {
    if (!host) return null;
    opts = opts || {};
    const popup = document.querySelector('#rglPopup') || document.createElement('div');
    popup.className='rgl-popup'; popup.id='rglPopup'; popup.hidden=true;
    document.body.appendChild(popup);
    host.innerHTML = `
      <div class="rgl-editor" id="rglEditor">
        <div class="rgl-gutter" id="rglGutter"></div>
        <div class="rgl-area">
          <pre class="rgl-highlight" id="rglHighlight" aria-hidden="true"></pre>
          <textarea class="rgl-input" id="rglInput" aria-label="剧本正文" spellcheck="false" autocomplete="off" wrap="off"></textarea>
        </div>
        <div class="rgl-rail" role="toolbar" aria-label="剧本工具" aria-orientation="vertical">${railHTML()}</div>
        <div class="rgl-tool-hint" aria-hidden="true" hidden><span></span><kbd></kbd></div>
      </div>
      <div class="rgl-findbar" id="rglFindBar" role="search" aria-label="查找与替换" hidden>
        <div class="rgl-findbar-row">
          <label class="rgl-find-label" for="rglFindQ">查找：</label>
          <input id="rglFindQ" aria-label="查找" placeholder="">
          <label class="rgl-find-regex" title="正则表达式"><input type="checkbox" id="rglRegex"><span>正则</span></label>
          <button type="button" data-ract="findNext">查找</button>
          <button type="button" class="rgl-find-close" data-ract="findClose" aria-label="关闭查找" title="关闭查找"><svg><use href="#i-close"/></svg></button>
        </div>
        <div class="rgl-findbar-row">
          <label class="rgl-find-label" for="rglFindR">替换：</label>
          <input id="rglFindR" aria-label="替换为" placeholder="">
          <button type="button" data-ract="replace">替换</button>
          <button type="button" data-ract="replaceAll">全部替换</button>
          <span class="rgl-find-sp" aria-hidden="true"></span>
        </div>
        <span id="rglFindInfo" class="rgl-findinfo" aria-live="polite"></span>
      </div>`;

    const input=host.querySelector('#rglInput'), hl=host.querySelector('#rglHighlight');
    const gutter=host.querySelector('#rglGutter'), findbar=host.querySelector('#rglFindBar');
    const rail=host.querySelector('.rgl-rail'), hint=host.querySelector('.rgl-tool-hint');
    const tools=Array.from(rail.querySelectorAll('button'));
    const readOnly=!!opts.readOnly;
    input.readOnly=rail.hidden=readOnly;

    let searchQ = '', searchRe = false, hits = [], hitCur = -1, activeLine = 0;
    let hist = [], hpos = -1, histTimer = null;
    const events = new AbortController();
    const owner=root.S.doc, episode=root.S.source?.episode;
    const alive = () => !events.signal.aborted && input.isConnected &&
      (readOnly || (root.S.doc===owner && root.S.source?.episode===episode));
    function position() {
      return {start:input.selectionStart, end:input.selectionEnd, dir:input.selectionDirection,
        top:input.scrollTop, left:input.scrollLeft};
    }
    const undoTool=rail.querySelector('[data-ract="undo"]'), redoTool=rail.querySelector('[data-ract="redo"]');
    function historyTools(pending=false) {
      undoTool.setAttribute('aria-disabled',String(!pending && hpos<=0));
      redoTool.setAttribute('aria-disabled',String(pending || hpos>=hist.length-1));
    }
    function pushHistory() {
      clearTimeout(histTimer); histTimer=null;
      const state={value:input.value, ...position()};
      if (hist[hpos]?.value===state.value) { Object.assign(hist[hpos],state); historyTools(); return; }
      hist.length=hpos+1;
      hist.push(state);
      if (hist.length>200) hist.shift();
      hpos=hist.length-1; historyTools();
    }
    function scheduleHistory() {
      if (readOnly) return;
      clearTimeout(histTimer);
      histTimer=setTimeout(pushHistory,450); historyTools(true);
    }
    function snapshot() { if (!readOnly) pushHistory(); }
    function resetHistory() { hist=[]; hpos=-1; pushHistory(); }
    function restore(state, focus=true) {
      if (focus) input.focus({preventScroll:true});
      input.setSelectionRange(state.start,state.end,state.dir);
      input.scrollTop=state.top; input.scrollLeft=state.left;
      syncScroll();
    }
    // 浏览器重写 value 会先定位到文末。普通操作只改目标区间；历史与批量操作共用位置恢复。
    function replaceRange(from, to, text, state, focus=true, relocation) {
      if (readOnly || !alive()) return;
      closePopup(); snapshot();
      input.setRangeText(text,from,to,'preserve');
      input.setSelectionRange(state.start,state.end,state.dir);
      commit(relocation?.forward); refresh(); restore(state,focus); updateActiveLine();
      if (focus && state.start===state.end) revealCaret();
      pushHistory();
      if(relocation)hist[hpos].relocation=relocation;
    }
    function replaceSelection(text) {
      text=text.replace(/\r\n?/g,'\n');
      const st=position(), end=st.start+text.length;
      replaceRange(st.start,st.end,text,{...st,start:end,end});
    }
    function replaceRows(value) {
      if (value===input.value) return;
      replaceRange(0,input.value.length,value,root.CommandZh.mapSelection(input.value,value,position()));
    }
    function applyHistory(dir) {
      if (readOnly) return;
      closePopup(); snapshot();
      const state=hist[hpos+dir];
      if (!state) return;
      const relocate=dir<0?hist[hpos].relocation?.back:state.relocation?.forward;
      hpos+=dir; historyTools();
      input.value=state.value;
      input.setSelectionRange(state.start,state.end,state.dir);
      commit(relocate); refresh(); restore(state); updateActiveLine();
    }

    // 查找、跳转、替换都消费同一份匹配。区间有序，绘制时逐行前进，不逐行遍历所有命中。
    let searchValue, searchPattern, invalidSearch=false;
    function lineRanges() {
      const pattern=(searchRe?'r':'s')+searchQ, val=input.value;
      if (pattern===searchPattern && val===searchValue) return hits;
      searchValue=val; searchPattern=pattern; invalidSearch=false; hits=[]; hitCur=-1;
      if (!searchQ) return hits;
      if (searchRe) {
        let re;
        try { re=new RegExp(searchQ,'g'); } catch { invalidSearch=true; return hits; }
        for (const m of val.matchAll(re)) {
          if (!m[0]) continue;
          hits.push({start:m.index,end:m.index+m[0].length,captures:m.slice(1)});
        }
      } else {
        let i=0;
        while ((i=val.indexOf(searchQ,i))!==-1) {
          hits.push({start:i,end:i+searchQ.length}); i+=searchQ.length;
        }
      }
      if (hits.length) hitCur=0;
      return hits;
    }
    function renderLine(line, start, ranges, first) {
      if (!ranges || !ranges.length) return highlightLine(line);
      // 把命中区间切成片段，命中段包 mark；未命中段照常着色
      let out = '', pos = 0;
      const end = start + line.length;
      for (let idx=first; idx<ranges.length && ranges[idx].start<end; idx++) {
        const r=ranges[idx];
        const a = Math.max(r.start, start) - start;
        const b = Math.min(r.end, end) - start;
        if (a > pos) out += highlightLine(line.slice(pos, a));
        out += `<mark class="rgl-hit${r === hits[hitCur] ? ' cur' : ''}">${esc(line.slice(a, b))}</mark>`;
        pos = b;
      }
      if (pos < line.length) out += highlightLine(line.slice(pos));
      return out || '&nbsp;';
    }
    // 刷新高亮时顺带记录行首。光标、弹层、试听和跳转共用，不再反复切分光标前的全文。
    const starts=[];
    function lineNumber(pos) {
      let lo=0, hi=starts.length;
      while (lo<hi) {
        const mid=(lo+hi)>>>1;
        if (starts[mid]<=pos) lo=mid+1; else hi=mid;
      }
      return Math.max(1,lo);
    }
    let painted=[],paintedSearch=false,paintedErrors=new Set(),paintedActive=-1;
    function refresh() {
      const lines=input.value.split('\n'),ranges=lineRanges(),errors=new Set(currentErrors||[]);
      const searching=!!ranges.length;
      // 不让短词或正则把几十万处匹配同时展开成 DOM；仍可查找和替换所有命中。
      const paintedRanges=ranges.length>2000 ? ranges.slice(Math.max(0,hitCur-1000),Math.max(0,hitCur-1000)+2000) : ranges;
      const same=painted.length===lines.length&&hl.childElementCount===lines.length&&gutter.childElementCount===lines.length;
      let h='',g='',off=0,first=0;
      starts.length=lines.length;
      for(let i=0;i<lines.length;i++){
        starts[i]=off;
        const n=i+1,line=lines[i],err=errors.has(n);
        if(!same||painted[i]!==line||searching||paintedSearch){
          while (first<paintedRanges.length && paintedRanges[first].end<=off) first++;
          const html=renderLine(line,off,paintedRanges,first);
          if(same)hl.children[i].innerHTML=html;
          else h+='<span>'+html+'</span>\n';
        }
        if(!same||paintedErrors.has(n)!==err||((n===activeLine)!==(n===paintedActive))){
          const cls=`ln${n===activeLine?' active':''}${err?' err':''}`,title=err?'这一行有语法错误':'右键预览该行';
          if(same){gutter.children[i].className=cls;gutter.children[i].title=title;}
          else g+=`<div class="${cls}" data-line="${n}" title="${title}">${n}</div>`;
        }
        off+=line.length+1;
      }
      if(!same){hl.innerHTML=h;gutter.innerHTML=g;}
      painted=lines;paintedSearch=searching;paintedErrors=errors;paintedActive=activeLine;
      syncScroll();updateInfo();
    }
    function updateInfo() {
      const info = findbar.querySelector('#rglFindInfo');
      if (info) info.textContent = invalidSearch ? '正则无效' : searchQ ? (hits.length ? `${hitCur + 1}/${hits.length}` : '0/0') : '';
    }
    const area=input.parentElement;
    function syncScroll() {
      hl.scrollTop=input.scrollTop; hl.scrollLeft=input.scrollLeft; gutter.scrollTop=input.scrollTop;
      area.style.setProperty('--rgl-scroll',input.scrollTop+'px');
      area.style.setProperty('--rgl-row',String(activeLine-1));
    }
    let lastEdit=0;
    function commit(relocation) {
      if (readOnly || !root.S.doc || !alive()) return;
      if (root.S.doc.rgl === root.CommandZh.source(input)) return;
      if (Date.now()-lastEdit>900 || root.S.undo.at(-1)?.label!=='普通模式编辑') root.mark('普通模式编辑');
      lastEdit=Date.now(); root.commitSource(input,relocation);
      root.S.ui.dirty = true;
      root.scheduleCompile && root.scheduleCompile();
    }
    function load() {
      closePopup();
      if (!root.S.doc && opts.value == null) return;
      root.CommandZh.load(input, opts.value != null ? String(opts.value) : String(root.S.doc.rgl || ''));

      input.setSelectionRange(0,0); input.scrollTop=input.scrollLeft=0;
      resetHistory();
      activeLine = 1;
      refresh();
      if (opts.onLoaded) opts.onLoaded(input.value);
    }
    function setActive(n) {
      n = Math.max(0, Number(n) || 0);
      if (n===activeLine) {
        if (!readOnly && root.S.selection?.line!==n) opts.onLine?.(n);
        return;
      }
      activeLine = n;
      area.style.setProperty('--rgl-row',String(n-1));
      if (opts.onLine) opts.onLine(n);
      gutter.children[paintedActive-1]?.classList.remove('active');
      gutter.children[n-1]?.classList.add('active');paintedActive=n;
    }
    function updateActiveLine() {
      setActive(lineNumber(input.selectionStart));
    }
    function rowStart(text,pos) { return pos ? text.lastIndexOf('\n',pos-1)+1 : 0; }
    function rowEnd(text,pos) { const end=text.indexOf('\n',pos); return end<0 ? text.length : end; }
    function insert(snippet, cpos, forceLine) {
      if (readOnly || !alive()) return;
      const st=position(), text=input.value, from=rowStart(text,st.start), to=rowEnd(text,st.end);
      const prefix=forceLine?'':text.slice(from,st.start), suffix=forceLine?'':text.slice(st.end,to);
      const row=prefix+snippet+suffix, view=root.CommandZh.show(root.CommandZh.read(row));
      // 有些模板的落点故意跨过右侧已有的括号，但不能跨到下一行。
      const pos=prefix.length+(forceLine ? snippet.length : (cpos??snippet.length));
      const caret=from+root.CommandZh.locate(row,view,Math.min(row.length,pos));
      replaceRange(from,to,view,{...st,start:caret,end:caret});
    }
    let choices=[], choice=-1, choiceDocs=[];
    function updatePopupDoc() {
      const box = popup.querySelector('#rglPopupDoc');
      if (!box) return;
      const doc = choiceDocs[choice];
      // 说明区始终保留固定高度：没有说明时也留空占位，切换指令时弹窗边界不抖动。
      box.hidden = false;
      box.scrollTop = 0;
      if (!doc || !doc.desc) { box.innerHTML = '<div class="rgl-doc-desc" aria-hidden="true"></div>'; return; }
      const exHtml = doc.ex ? `<code class="rgl-doc-ex">${esc(doc.ex)}</code>` : '';
      const nextHtml = doc.next ? `<span class="rgl-doc-next">${esc(doc.next)}</span>` : '';
      box.innerHTML = `<div class="rgl-doc-desc">${esc(doc.desc)}</div>${(exHtml || nextHtml) ? `<div class="rgl-doc-meta">${exHtml}${nextHtml}</div>` : ''}`;
    }
    function choose(index,scroll=true) {
      choices[choice]?.setAttribute('aria-selected','false');
      choice=index;
      const button=choices[choice];
      if (!button) return;
      button.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',button.id);
      if (scroll) button.scrollIntoView({block:'nearest',inline:'nearest'});
      updatePopupDoc();
    }
    function popupKey(e) {
      if (popup.hidden) return false;
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !['ArrowDown','ArrowUp','Enter','Tab','Escape','Home','End'].includes(e.key)) {
        closePopup(); return false;
      }
      e.preventDefault(); e.stopPropagation();
      if (e.key==='Escape') closePopup();
      else if (e.key==='Enter' || e.key==='Tab') choices[choice]?.click();
      else if (e.key==='Home' || e.key==='End') choose(e.key==='Home'?0:choices.length-1);
      else choose((choice+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length);
      return true;
    }
    function openPopup(ctx) {
      let items = menuItems(ctx).filter(Boolean);
      const mode=document.documentElement.dataset.mediaMenu;
      if(['group','label'].includes(mode)&&['background','animation','bubble','audio','audio|tx_met','bgm','chatwindow'].includes(ctx.type)){
        const colors=new Map(mediaDefs().map(m=>[m.name,m.color])),groups=new Map(),other=[];
        for(const it of items){
          if(!colors.has(it.label)||it.act||it.force){other.push(it);continue;}
          const color=colors.get(it.label);
          if(!groups.has(color))groups.set(color,[]);
          groups.get(color).push(it);
        }
        const labels={Lavender:'薰衣草紫',Violet:'紫罗兰',Rose:'玫瑰红',Mango:'芒果黄',Caribbean:'海蓝',Tan:'棕黄',Forest:'森林绿',Orange:'橙色',Yellow:'黄色',Green:'绿色',Blue:'蓝色',Purple:'紫色',Magenta:'品红',Red:'红色'};
        const base=[...other];
        for(const [k,list] of groups)base.push({label:(Object.hasOwn(labels,k)?labels[k]:k)+' · '+list.length+' 项 ›',group:list});
        if(mode==='label'){
          items=items.map(it=>{
            if(!colors.has(it.label)||it.act||it.force)return it;
            const k=colors.get(it.label);
            return {...it,label:it.label+' · '+(Object.hasOwn(labels,k)?labels[k]:k)};
          });
        }else items=base;
      }
      function paint(options) {
        const docsByIdx = [];
        const rowsHtml = options.map((it,i)=>{
          if (it.header) return `<div class="rgl-head">${esc(it.header)}</div>`;
          if (it.seponly) return '<div class="rgl-sep"></div>';
          const info = docForItem(ctx, it);
          if (!it.disabled) docsByIdx.push(info);
          const tip = info?.desc ? ` title="${esc(info.desc)}"` : '';
          return `<button type="button" role="option" tabindex="-1" id="rglChoice${i}" data-i="${i}" aria-selected="false"${tip} ${it.disabled?'disabled':''}>${esc(it.label)}</button>${it.sep?'<div class="rgl-sep"></div>':''}`;
        }).join('');
        popup.innerHTML = `<div class="rgl-list">${rowsHtml}</div><div class="rgl-doc" id="rglPopupDoc" aria-live="polite" hidden></div>`;
        choices=Array.from(popup.querySelectorAll('.rgl-list button:enabled')); choice=-1;
        choiceDocs=docsByIdx;
        if (!choices.length) { closePopup(); return; }
        input.focus({preventScroll:true});
        popup.hidden=false;
        const listEl = popup.querySelector('.rgl-list');
        if (listEl) listEl.scrollTop = 0;
        choose(0);
        placePopup();
        popup.onclick=ev=>{
          const button=ev.target.closest('button:enabled');
          if (!button || popup.hidden) return;
          const it=options[+button.dataset.i];
          if (it.group) return paint([{label:'‹ 全部标签',back:options},...it.group]);
          if (it.back) return paint(it.back);
          if (it.act) { runAct(it.act); return; }
          insert(it.snippet,it.cpos,it.force);
          closePopup();
        };
      }
      paint(items);
    }
    function closePopup() {
      popup.hidden=true; popup.onclick=null; choices=[]; choice=-1;
      input.removeAttribute('aria-activedescendant');
    }
    popup.setAttribute('role','listbox'); popup.setAttribute('aria-label','剧本补全');
    input.setAttribute('aria-controls',popup.id);
    popup.onmousedown=e=>{ if (e.target.closest('button')) e.preventDefault(); };
    popup.addEventListener('pointermove',e=>{
      if (!e.movementX && !e.movementY) return;
      const i=choices.indexOf(e.target.closest('button'));
      if (i>=0 && i!==choice) choose(i,false);
    },{signal:events.signal});
    document.addEventListener('pointerdown',e=>{
      if (!popup.contains(e.target)) closePopup();
      if (!ctxMenu.contains(e.target)) ctxMenu.hidden=true;
    },{signal:events.signal});
    window.addEventListener('resize',closePopup,{signal:events.signal});
    function openShow(tab){
      if(!alive()||readOnly)return;
      const line=lineNumber(input.selectionStart),view=position();input.blur();
      root.ShowHub.open(tab,line,()=>{if(alive()){restore(view,true);updateActiveLine();}}).catch(e=>root.toast(e.message,'warn'));
    }
    async function runAct(act) {
      closePopup();
      if(act==='showTemplates'||act==='showDialogue'){openShow(act==='showTemplates'?'templates':'dialogue');return;}
      if (act === 'customAb') {
        const v = await MW.native.prompt('自定义切换效果名（插入 <名字=>）', '', '自定义效果');
        if (v) insert('<' + v + '=>', v.length + 2);
      } else if (act === 'customExit') {
        const raw = await MW.native.prompt('自定义互动退场（方法或 方法=帧数，例如 fade=12）', '', '自定义互动退场');
        const v = String(raw || '').trim().replace(/^[<〈]|[>〉]$/g, '');
        if (v) insert('<' + v + '=>', v.length + 2);
      } else if (act === 'importSE' || act === 'importBGM') {
        const v = await MW.native.prompt(act === 'importBGM' ? '背景音乐文件完整路径' : '音效文件完整路径（插入 {路径}）', '', '音效路径');
        if (v) insert(act === 'importBGM' ? v : '{' + v + '}', act === 'importBGM' ? v.length : v.length + 2);
      } else if (act === 'colorPicker') {
        const inp = document.createElement('input'); inp.type = 'color'; inp.value = '#ffffff';
        inp.style.cssText = 'position:fixed;left:-100px;top:0';
        document.body.appendChild(inp);
        inp.addEventListener('input', () => {
          const hex = '#' + inp.value.replace('#', '').toUpperCase();
          insert(hex, hex.length + 1);
          inp.remove();
        });
        inp.click();
        setTimeout(() => inp.remove(), 15000);
      }
    }
    function tryTab() {
      if (readOnly || !alive()) return false;
      const {start,end}=position(), text=input.value;
      const up=text.slice(rowStart(text,start),start), row=up+text.slice(end,rowEnd(text,end));
      const source=root.CommandZh.read(row), pos=root.CommandZh.locate(row,source,up.length);
      const ctx=contextOf(source.slice(0,pos),source.slice(pos));
      if (ctx) openPopup(ctx); else closePopup();
      return !popup.hidden;
    }
    // wrap=off：只量当前行的前缀，不把几千行正文塞进会折行的镜像节点。
    function caretRect(pos=input.selectionStart) {
      const cs=getComputedStyle(input), base=input.getBoundingClientRect(), text=input.value;
      const span=document.createElement('span');
      span.style.cssText='position:fixed;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none';
      span.style.font=cs.font; span.style.letterSpacing=cs.letterSpacing; span.style.tabSize=cs.tabSize;
      span.textContent=text.slice(rowStart(text,pos),pos);
      input.parentElement.appendChild(span);
      const width=span.getBoundingClientRect().width;
      span.remove();
      const line=lineNumber(pos)-1, height=parseFloat(cs.lineHeight)||20;
      return {x:base.left+parseFloat(cs.paddingLeft)+width-input.scrollLeft,
        y:base.top+parseFloat(cs.paddingTop)+line*height-input.scrollTop,height};
    }
    function revealCaret(pos) {
      const r=input.getBoundingClientRect(), {x,y,height}=caretRect(pos);
      const right=r.left+input.clientWidth-3, bottom=r.top+input.clientHeight;
      if (y<r.top) input.scrollTop+=y-r.top;
      else if (y+height>bottom) input.scrollTop+=y+height-bottom;
      if (x<r.left) input.scrollLeft+=x-r.left-10;
      else if (x>right) input.scrollLeft+=x-right+10;
      syncScroll();
    }
    function placePopup() {
      const {x,y,height}=caretRect(), gap=5, pad=8;
      const bounds=input.getBoundingClientRect();
      const above=y-gap-Math.max(bounds.top,pad), below=Math.min(bounds.bottom,innerHeight-pad)-y-height-gap;
      popup.style.maxHeight='';
      const wanted=popup.offsetHeight;
      const down=below>=wanted || below>=above;
      const avail=Math.max(88,down?below:above);
      if(wanted>avail)popup.style.maxHeight=Math.min(390,avail)+'px';
      popup.style.left=Math.max(pad,Math.min(x,bounds.right-popup.offsetWidth,innerWidth-popup.offsetWidth-pad))+'px';
      const top=down?y+height+gap:y-gap-popup.offsetHeight;
      popup.style.top=Math.max(pad,Math.min(top,innerHeight-popup.offsetHeight-pad))+'px';
    }
    function selectLine(n) {
      const idx=Math.max(0,Math.min(starts.length-1,n-1)), pos=starts[idx];
      input.focus({preventScroll:true}); input.setSelectionRange(pos,pos+painted[idx].length);
      revealCaret(pos); setActive(idx+1);
    }
    function moveLine(dir) {
      if (readOnly) return;
      const text=input.value, st=position(), first=rowStart(text,st.start);
      const last=rowEnd(text,Math.max(st.start,st.end-1));
      if (dir<0 ? !first : last===text.length) return;
      const a=dir<0?rowStart(text,first-1):last+1, b=dir<0?first-1:rowEnd(text,a);
      const block=text.slice(first,last), other=text.slice(a,b), delta=dir*(other.length+1);
      const moved=dir<0 ? block+'\n'+other : other+'\n'+block;
      replaceRange(Math.min(a,first),Math.max(last,b),moved,{...st,start:st.start+delta,end:st.end+delta});
    }
    const SAY_RE = /^(\[[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\ \.\,\(\)]+\]([<〈][^>〉]+[>〉])?:)([^\\"])+$/;
    function splitLine() {
      if (readOnly) return false;
      const s = input.selectionStart;
      const lineStart = rowStart(input.value,s);
      const lineEndRaw = input.value.indexOf('\n', s);
      const lineEnd = lineEndRaw < 0 ? input.value.length : lineEndRaw;
      const line = input.value.slice(lineStart, lineEnd);
      const m = line.match(SAY_RE);
      if (!m) return false;
      if (s!==input.selectionEnd) return false;
      const auto = (() => { try { return localStorage.getItem('mw.auto_periods') === '1'; } catch { return false; } })();
      const prev=auto && s>lineStart ? input.value[s-1] : '';
      const from=s-Number(/[,，;；]/.test(prev));
      const ins=(from<s || /[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(prev)?'。':'')+'\n'+m[1];
      const end=from+ins.length;
      replaceRange(from,s,ins,{...position(),start:end,end});
      return true;
    }
    function syncSearch() {
      searchQ=findbar.querySelector('#rglFindQ').value;
      searchRe=findbar.querySelector('#rglRegex').checked;
      lineRanges();
    }
    function nextHit(back) {
      return back ? hits.findLast(r=>r.start<input.selectionStart) || hits.at(-1)
        : hits.find(r=>r.start>=input.selectionEnd) || hits[0];
    }
    function doFind(back) {
      syncSearch();
      const hit=nextHit(back);
      if (!hit) { refresh(); if (searchQ) root.toast?.(invalidSearch?'正则表达式无效':'没有找到匹配'); return; }
      input.setSelectionRange(hit.start,hit.end);
      hitCur=hits.indexOf(hit);
      updateActiveLine(); refresh(); revealCaret(hit.start);
    }
    function replaceOne(all) {
      if (readOnly) return;
      syncSearch();
      if (!hits.length) { if (searchQ) root.toast?.(invalidSearch?'正则表达式无效':'没有找到匹配'); return; }
      const replacement=findbar.querySelector('#rglFindR').value.replace(/\\n/g,'\n').replace(/\\t/g,'\t');
      const st=position(), text=input.value;
      const selection=hits.find(h=>h.start===st.start && h.end===st.end);
      const matches=all ? hits : [selection || nextHit(false)];
      const start=matches[0].start, end=matches.at(-1).end;
      let last=start, caret=st.start, out='';
      for (const hit of matches) {
        const rep=searchRe ? replacement.replace(/\$(\d+)/g,(_,n)=>hit.captures[n-1]??'') : replacement;
        out+=text.slice(last,hit.start)+rep;
        if (hit.end<=st.start) caret+=rep.length-(hit.end-hit.start);
        else if (hit.start<st.start) caret=start+out.length;
        last=hit.end;
      }
      if (!all) caret=start+out.length;
      replaceRange(start,end,out,{...st,start:caret,end:caret},false);
      if (all) root.toast?.(`已替换 ${matches.length} 处`); else revealCaret(caret);
    }
    function openFind() {
      closePopup(); hideHint();
      const sel = input.value.slice(input.selectionStart, input.selectionEnd);
      if (sel && sel.indexOf('\n') < 0) findbar.querySelector('#rglFindQ').value = sel;
      findbar.hidden = false;
      const q = findbar.querySelector('#rglFindQ');
      syncSearch(); refresh(); q.focus(); q.select();
    }
    function closeFind() { findbar.hidden=true; searchQ=''; refresh(); input.focus({preventScroll:true}); revealCaret(); }

    // 官方 RGLRightClick：12 项菜单
    let ctxMenu = document.querySelector('#rglCtxMenu');
    if (!ctxMenu) {
      ctxMenu = document.createElement('div');
      ctxMenu.className = 'rgl-popup rgl-ctx'; ctxMenu.id = 'rglCtxMenu'; ctxMenu.hidden = true;
      document.body.appendChild(ctxMenu);
    }
    const CTX_ITEMS = [
      ['复制', 'Ctrl+C', () => { input.focus(); document.execCommand('copy'); }],
      ['粘贴', 'Ctrl+V', async () => { try { const t = await navigator.clipboard.readText(); if (t && alive()) replaceSelection(t); } catch (err) { root.toast && root.toast('浏览器不允许直接读取剪贴板，请按 Ctrl+V', 'warn'); } }],
      ['剪切', 'Ctrl+X', () => { input.focus(); document.execCommand('cut'); }],
      ['全选', 'Ctrl+A', () => { input.focus(); input.select(); }], ['—'],
      ['撤回', 'Ctrl+Z', () => applyHistory(-1)], ['重做', 'Ctrl+Y', () => applyHistory(1)], ['—'],
      ['上移', 'Alt+↑', () => moveLine(-1)], ['下移', 'Alt+↓', () => moveLine(1)],
      ['拆分', 'Alt+回车', () => splitLine()], ['—'],
      ['保存', 'Ctrl+S', () => root.saveProject && root.saveProject()],
      ['刷新', 'Ctrl+R', () => { load(); root.toast && root.toast('已从项目重新载入剧本'); }],
      ['查找替换', 'Ctrl+F', () => openFind()],
    ];
    function lineAtMouseEvent(e) {
      if (!e || typeof e.clientY !== 'number') return activeLine || 1;
      const rect = input.getBoundingClientRect();
      const cs = getComputedStyle(hl);
      const padTop = parseFloat(cs.paddingTop) || 8;
      const lh = parseFloat(cs.lineHeight) || 20;
      const relY = e.clientY - rect.top + input.scrollTop - padTop;
      return Math.max(1, Math.min(starts.length, Math.floor(relY / lh) + 1));
    }
    let ctxLine = 0, ctxRedrawRAF = 0;
    function drawCtxPreview() {
      if (ctxMenu.hidden || !ctxLine || !root.Stage?.resolveLineFrame) return;
      const cv = ctxMenu.querySelector('canvas.lp-canvas');
      if (!cv) return;
      const info = root.Stage.resolveLineFrame(ctxLine);
      root.Stage.renderFrame(cv, info.frame);
    }
    function openCtx(e) {
      e.preventDefault();
      closePopup();
      ctxLine = lineAtMouseEvent(e);
      if (input.selectionStart === input.selectionEnd) {
        setActive(ctxLine);
      }
      const info = root.Stage?.resolveLineFrame ? root.Stage.resolveLineFrame(ctxLine) : { seg: null, frame: 0, exact: false };
      const fps = root.S?.tl?.fps || 30;
      const timeMeta = info.seg
        ? `${info.exact ? '' : `延续第 ${info.seg.line} 行 · `}句首帧 ${Math.round(info.start ?? info.frame)} · 整句预览帧 ${Math.round(info.frame)} · ${root.fmtTime ? root.fmtTime(info.frame, fps) : ''}`
        : '暂无画面段';
      ctxMenu.innerHTML = `
        <div class="rgl-ctx-preview" role="button" tabindex="0" title="点击固定预览第 ${ctxLine} 行的整句画面（定位时从句首开始）">
          <canvas class="lp-canvas" width="288" height="162"></canvas>
          <div class="rgl-ctx-meta"><b>第 ${ctxLine} 行整句画面</b><span>${esc(timeMeta)}</span></div>
        </div>
        <button data-ci="previewFrame">预览 / 定位到舞台<span>Alt+P</span></button>
        <div class="rgl-sep"></div>
        ${CTX_ITEMS.map((it) => it[0] === '—'
          ? '<div class="rgl-sep"></div>'
          : `<button data-ci="${CTX_ITEMS.indexOf(it)}">${esc(it[0])}<span>${esc(it[1])}</span></button>`).join('')}`;
      if (readOnly) for (const b of ctxMenu.querySelectorAll('button[data-ci]')) {
        const item=CTX_ITEMS[+b.dataset.ci];
        if (item && !['复制','全选','查找替换'].includes(item[0])) b.disabled=true;
      }
      ctxMenu.onkeydown=ev=>{
        const buttons=Array.from(ctxMenu.querySelectorAll('button:enabled'));
        const i=buttons.indexOf(ev.target);
        if (ev.key==='Escape') { ctxMenu.hidden=true; input.focus({preventScroll:true}); }
        else if (ev.key==='ArrowDown' || ev.key==='ArrowUp') {
          const next=ev.key==='ArrowDown' ? i+1 : (i<=0 ? buttons.length-1 : i-1);
          buttons[next%buttons.length].focus();
        } else if (ev.key==='Enter' || ev.key===' ') {
          ev.stopPropagation();
          if (i>=0) return;
          ev.target.click();
        } else return;
        ev.preventDefault(); ev.stopPropagation();
      };
      ctxMenu.hidden = false;
      drawCtxPreview();
      const mr = ctxMenu.getBoundingClientRect();
      ctxMenu.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - mr.width - 8)) + 'px';
      ctxMenu.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - mr.height - 8)) + 'px';
      const triggerPreview = (ev) => {
        ev.preventDefault();
        const line = ctxLine || activeLine || 1;
        ctxMenu.hidden = true;
        showLinePreview(e, line, { pinned: true, playVoice: true });
      };
      ctxMenu.querySelector('.rgl-ctx-preview').onclick = triggerPreview;
      ctxMenu.querySelector('button[data-ci="previewFrame"]').onclick = triggerPreview;
      ctxMenu.querySelectorAll('button[data-ci]').forEach((b) => {
        if (b.dataset.ci === 'previewFrame') return;
        b.onclick = (ev) => { ev.preventDefault(); const fn = CTX_ITEMS[+b.dataset.ci][2]; if (fn) fn(); ctxMenu.hidden = true; };
      });
    }

    /* 行号/剧本右键当帧画面预览（复用 MW.Stage.showLinePreview） */
    let previewLineNo = 0;
    let previewPinned = false;
    function clearPreviewGutter() {
      previewPinned = false;
      previewLineNo = 0;
      gutter.querySelectorAll('.ln').forEach((g) => g.classList.remove('preview'));
    }
    function showLinePreview(e, n, opts = {}) {
      previewLineNo = n;
      previewPinned = opts.pinned !== false;
      gutter.querySelectorAll('.ln').forEach((g) => g.classList.toggle('preview', +g.dataset.line === n));
      if (root.Stage?.showLinePreview) {
        root.Stage.showLinePreview(n, {
          x: (e?.clientX ?? 220) + 14,
          y: (e?.clientY ?? 120) + 12,
          pinned: previewPinned,
          playVoice: !!opts.playVoice,
          onClose: clearPreviewGutter,
        });
      }
    }
    function hideLinePreview(force) {
      if (previewPinned && !force) return;
      root.Stage?.hideLinePreview?.();
      clearPreviewGutter();
    }

    input.addEventListener('beforeinput',e=>{
      closePopup();
      if (e.inputType==='historyUndo' || e.inputType==='historyRedo') {
        e.preventDefault(); applyHistory(e.inputType==='historyUndo'?-1:1);
      } else if (!histTimer && !e.isComposing) snapshot();
    });
    input.addEventListener('compositionstart',()=>{ closePopup(); snapshot(); });
    input.addEventListener('input',e=>{ if (!e.isComposing) { scheduleHistory(); commit(); } refresh(); updateActiveLine(); });
    input.addEventListener('compositionend',()=>{ scheduleHistory(); commit(); refresh(); updateActiveLine(); });
    input.addEventListener('scroll',()=>{ syncScroll(); if (!popup.hidden) placePopup(); });
    input.addEventListener('blur',closePopup);
    input.addEventListener('keyup',updateActiveLine);
    input.addEventListener('click',()=>{ updateActiveLine(); closePopup(); ctxMenu.hidden=true; });
    input.addEventListener('contextmenu',openCtx);
    function handleKey(e) {
      if (e.defaultPrevented || e.isComposing || e.keyCode===229) return false;
      const mod=e.ctrlKey || e.metaKey, k=String(e.key).toLowerCase();
      if (popupKey(e)) return true;
      if (e.key==='Escape' && !findbar.hidden && ctxMenu.hidden) { closeFind(); e.preventDefault(); e.stopPropagation(); return true; }
      if (!ctxMenu.hidden) { ctxMenu.hidden=true; if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); return true; } }
      if (!mod && !e.altKey && !e.shiftKey && (e.key==='Tab' || e.key==='Decimal' || (e.key==='.' && e.location===3))) {
        if (!tryTab()) return false;
      } else if (mod && k==='f') openFind();
      else if (mod && k==='g') {
        const total=starts.length;
        root.native.prompt(`跳转到第几行（1 ~ ${total}）：`,String(activeLine||1),'跳转行').then(ans=>{
          const target=Math.min(total,parseInt(ans,10));
          if (alive() && target>0) { editor.setLine(target); selectLine(target); }
        });
      } else if (readOnly) return false;
      else if (mod && (k==='z' || k==='y')) applyHistory(k==='z' && !e.shiftKey ? -1 : 1);
      else if (e.altKey && k==='f10') rail.querySelector('[tabindex="0"]').focus();
      else if (e.altKey && (k==='arrowup' || k==='arrowdown')) moveLine(k==='arrowup'?-1:1);
      else if (e.altKey && k==='enter') { if (!splitLine()) return false; }
      else if (mod && k==='s') root.saveProject?.();
      else if (mod && k==='r') { const st=position(); load(); restore(st); updateActiveLine(); root.toast?.('已从项目重新载入剧本'); }
      else if (e.altKey && k==='p') {
        const r=caretRect();
        showLinePreview({clientX:r.x,clientY:r.y+r.height},activeLine||1,{pinned:true});
      } else return false;
      e.preventDefault(); e.stopPropagation(); return true;
    }
    input.addEventListener('keydown',handleKey);
    // 提示放在滚动栏之外，小窗口滚到最后一项时也不裁字。
    function showHint(button) {
      const rect=button.getBoundingClientRect(), parent=hint.parentElement.getBoundingClientRect();
      hint.firstElementChild.textContent=button.getAttribute('aria-label');
      const key=button.getAttribute('aria-keyshortcuts');
      hint.lastElementChild.hidden=!key;
      hint.lastElementChild.textContent=key?.replace('Control','Ctrl')||'';
      hint.hidden=false;
      hint.style.top=Math.max(3,Math.min(parent.height-hint.offsetHeight-4,rect.top-parent.top+(rect.height-hint.offsetHeight)/2))+'px';
    }
    function hideHint() { hint.hidden=true; }
    rail.addEventListener('pointerover',e=>{
      const b=e.target.closest('button');
      if (b && e.pointerType!=='touch') showHint(b); else hideHint();
    });
    rail.addEventListener('pointerleave',hideHint);
    rail.addEventListener('focusout',hideHint);
    rail.addEventListener('scroll',()=>{
      if (rail.contains(document.activeElement) && document.activeElement.matches(':focus-visible')) showHint(document.activeElement);
      else hideHint();
    });
    rail.addEventListener('focusin',e=>{
      for (const b of tools) b.tabIndex=b===e.target?0:-1;
      showHint(e.target);
    });
    rail.addEventListener('mousedown',e=>{ if (e.target.closest('button')) e.preventDefault(); });
    rail.addEventListener('keydown',e=>{
      const i=tools.indexOf(e.target), key=e.key;
      if (i<0 || e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && ['z','y','f','s'].includes(key.toLowerCase())) { handleKey(e); return; }
      if (key==='Enter' || key===' ') { e.stopPropagation(); return; }
      if (key==='Escape') input.focus({preventScroll:true});
      else if (key==='Home' || key==='End') tools[key==='Home'?0:tools.length-1].focus();
      else if (key==='ArrowDown' || key==='ArrowUp') tools[(i+tools.length+(key==='ArrowDown'?1:-1))%tools.length].focus();
      else return;
      e.preventDefault(); e.stopPropagation();
    });
    function openSoundStudio(currentOnly=false){
      const st=position(),first=lineNumber(st.start),last=currentOnly?first:lineNumber(Math.max(st.start,st.end-1));
      root.SoundStudio.open(first,last,(raw,map)=>{
        if(!alive())return;
        const view=root.CommandZh.showScript(raw),rows=view.split('\n');
        const offset=pos=>{
          const i=lineNumber(pos)-1,j=map.get(i+1)-1;
          let col=pos-starts[i];
          const old=root.SoundMagic.split(input.value.slice(starts[i],rowEnd(input.value,pos))),next=root.SoundMagic.split(rows[j]);
          if(old&&next&&col>=old.prefix.length)col+=next.prefix.length-old.prefix.length;
          return (j?rows.slice(0,j).join('\n').length+1:0)+Math.min(col,rows[j]?.length||0);
        };
        const moved={...st,start:offset(st.start),end:offset(st.end)};
        moved.top+=(map.get(first)-first)*(parseFloat(getComputedStyle(input).lineHeight)||20);
        const back=new Map([...map].map(([old,next])=>[next,old]));
        replaceRange(0,input.value.length,view,moved,true,{forward:n=>map.get(n),back:n=>back.get(n)});
      });
    }
    rail.addEventListener('click',e=>{
      const b=e.target.closest('button[data-ract]');
      if (!b || readOnly || b.getAttribute('aria-disabled')==='true') return;
      hideHint(); closePopup();
      const a=b.dataset.ract;
      if(a==='templates'||a==='dialogue')openShow(a);
      else if (a==='find') openFind();
      else if (a === 'save') root.saveProject && root.saveProject();
      else if (a === 'undo') applyHistory(-1);
      else if (a === 'redo') applyHistory(1);
      else if (a === 'preview') {
        // 普通模式没有独立播放窗；借用专业模式的舞台播放
        root.setMode('pro');
        if (root.S.mode==='pro' && !root.S.playing) root.play();
      }
      else if(a==='magic')openSoundStudio();
      else if (a === 'exportpr') root.Dialogs.openExport('xml');
      else if (a === 'exportvideo') root.Dialogs.openExport('video');
      else if (a === 'asteriskAdd') addAsterisk();
      else if (a === 'asteriskDel') delAsterisk();
      else if (a === 'intelImport') { if (root.Dialogs && root.Dialogs.openImport) root.Dialogs.openImport(); }
    });
    gutter.addEventListener('click', (e) => {
      const ln = e.target.closest('.ln'); if (ln) selectLine(+ln.dataset.line);
    });
    gutter.addEventListener('dblclick', (e) => {
      const ln = e.target.closest('.ln'); if (!ln) return;
      showLinePreview(e, +ln.dataset.line, { pinned: true });
    });
    gutter.addEventListener('contextmenu', (e) => {
      const ln = e.target.closest('.ln'); if (!ln) return;
      e.preventDefault(); e.stopPropagation(); showLinePreview(e, +ln.dataset.line, { pinned: true, playVoice: true });
    });
    gutter.addEventListener('mousemove', (e) => {
      if (previewPinned) return;
      const ln = e.target.closest('.ln');
      if (!ln || +ln.dataset.line !== previewLineNo) hideLinePreview(false);
    });
    gutter.addEventListener('mouseleave', () => hideLinePreview(false));

    // 查找条：Enter 下一处、Shift+Enter 上一处。批量替换必须明确点击，不让快捷键误改全文。
    // 查找栏与编辑器同生共灭；不在 body 上保留已经切走的集。
    findbar.onclick = (ev) => {
      const b = ev.target.closest('[data-ract]');
      if (!b) return;
      const a = b.dataset.ract;
      if (a === 'findNext') doFind(false);
      else if (a === 'replace') replaceOne(false);
      else if (a === 'replaceAll') replaceOne(true);
      else if (a === 'findClose') closeFind();
    };
    const listen={signal:events.signal};
    findbar.addEventListener('keydown',ev=>{
      if (ev.isComposing || ev.keyCode===229) return;
      if (ev.key==='Escape') closeFind();
      else if (ev.key==='Enter' && ev.target.matches('#rglFindQ,#rglFindR')) doFind(ev.shiftKey);
      else return;
      ev.preventDefault(); ev.stopPropagation();
    },listen);
    findbar.addEventListener('input',()=>{ if (!findbar.hidden) { syncSearch(); refresh(); } },listen);
    for (const el of findbar.querySelectorAll('#rglFindR,[data-ract="replace"],[data-ract="replaceAll"]')) el.disabled=readOnly;

    // 官方星标：只给角色表 Voice != NA 的对话行加 {*}
    function addAsterisk() {
      snapshot();
      const lines = input.value.split('\n');
      let add = 0, miss = 0;
      const rows = charRows();
      const next = lines.map((line) => {
        const m = line.match(/^\[([^\]]+)\](?:[<〈][^>〉]+[>〉])*\\?[:：](.*)$/);
        if (!m) return line;
        if (/\{[^}]*\*[^}]*\}/.test(line)) return line;
        const first = m[1].split(',')[0].trim();
        const parts = first.split('.');
        const name = parts[0], sub = parts[1] || 'default';
        const row = rows.find((r) => r.Name === name && r.Subtype === sub) || rows.find((r) => r.Name === name);
        if (!row) { miss++; return line; }
        if (String(row.Voice || 'NA') === 'NA') return line;
        add++;
        return line + '{*}';
      });
      replaceRows(next.join('\n'));
      root.toast && root.toast(add ? `添加语音合成标记 ${add} 个${miss ? `；${miss} 行角色未定义` : ''}` : '没有可添加标记的角色', add ? 'ok' : 'warn');
    }
    function delAsterisk() {
      snapshot();
      let n = 0;
      const value = input.value.replace(/\{\*\}/g, () => { n++; return ''; }).replace(/\{\*;[^}]*\}/g, () => { n++; return ''; });
      replaceRows(value);
      root.toast && root.toast(n ? `移除星标 ${n} 个` : '没有找到星标', n ? 'ok' : 'warn');
    }

    let currentErrors = [];
    editor = {
      el: host, input, refresh, load, selectLine, tryTab, insert,
      getValue: () => input.value,
      focus: () => input.focus(),
      setDiagnostics: (errors) => {
        currentErrors = (errors || []).map((e) => Number(e.line)).filter((n) => n > 0);
        refresh();
      },
      setLine: (n) => {
        activeLine=Math.max(1,Math.min(starts.length,Math.trunc(Number(n))||1));
        refresh();
        const lh=parseFloat(getComputedStyle(input).lineHeight)||20, pos=starts[activeLine-1];
        input.setSelectionRange(pos,pos); input.scrollLeft=0;
        input.scrollTop=Math.max(0,(activeLine-5)*lh); syncScroll();
        const gl = gutter.querySelector(`.ln[data-line="${activeLine}"]`);
        if (gl) { gl.classList.add('flash'); setTimeout(() => gl.classList.remove('flash'), 650); }
      },
      getLine: () => activeLine,
      handleKey,
      keepView: () => {
        const state=position(), focused=document.activeElement;
        closePopup(); ctxMenu.hidden=true; hideHint();
        return () => {
          restore(state,focused===input);
          if (focused!==input && host.contains(focused)) focused.focus({preventScroll:true});
        };
      },
      destroy: () => {
        events.abort(); languageOff(); unsubscribe?.(); assetOff?.(); modeOff?.(); clearTimeout(histTimer);
        cancelAnimationFrame(ctxRedrawRAF); hideLinePreview(true);
        if (editor?.input===input) {
          closePopup(); popup.onmousedown=null; findbar.onclick=null;
          findbar.hidden=ctxMenu.hidden=true; ctxMenu.onkeydown=null; ctxMenu.replaceChildren(); editor=null;
        }
        host.replaceChildren();
      },
    };
    const languageOff = root.on('command-language', () => {
      if (!alive()) return;
      closePopup();
      snapshot();
      root.CommandZh.switchInput(input,readOnly?String(opts.value):root.S.doc.rgl);
      hist=hist.map(state=>{
        const value=root.CommandZh.showScript(root.CommandZh.readScript(state.value));
        return {...root.CommandZh.mapSelection(state.value,value,state),value};
      });
      refresh(); syncScroll();
    });
    const assetOff = root.on('asset-loaded', () => {
      if (!ctxMenu.hidden && !ctxRedrawRAF) {
        ctxRedrawRAF = requestAnimationFrame(() => { ctxRedrawRAF = 0; drawCtxPreview(); });
      }
    });
    const modeOff=root.on('mode',()=>{
      if (root.S.mode!=='normal') { closePopup(); hideHint(); ctxMenu.hidden=findbar.hidden=true; searchQ=''; }
    });
    const unsubscribe=root.on('doc',change=>{
      if(change?.workspace&&alive()&&!readOnly){hist=[];hpos=-1;clearTimeout(histTimer);load();return;}
      if (alive() && host.offsetParent && !readOnly && document.activeElement!==input && root.CommandZh.source(input)!==root.S.doc?.rgl) load();
    });
    load();
    return editor;
  }

  root.RGLEditor = {
    mount,
    highlightLine,
    contextOf,
    menuItems,
    charNames,
    subTypes,
    customCols,
    mediaNames,
    getInstance: () => editor,
    SNIPPETS: S,
    COMMAND_DOCS,
    docForItem,
    debugMenu: (type) => {
      const ed = editor; if (!ed) return false;
      const items = menuItems({ type });
      if (!items.length) return false;
      const popup = document.querySelector('#rglPopup');
      if (!popup) return false;
      popup.innerHTML = items.map((it, i) => it.header ? `<div class="rgl-head">${esc(it.header)}</div>`
        : it.seponly ? '<div class="rgl-sep"></div>'
          : `<button data-i="${i}">${esc(it.label)}</button>${it.sep ? '<div class="rgl-sep"></div>' : ''}`).join('');
      popup.hidden = false;
      popup.style.left = '260px'; popup.style.top = '180px';
      return true;
    },
  };
})();