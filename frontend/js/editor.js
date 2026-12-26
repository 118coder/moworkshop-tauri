/* 摸工坊 · 剧本坞：段落视图 + 源码视图 */
(function () {
  'use strict';
  const MW = window.MW;
  const { $, $$, esc, clamp } = MW;

  let editing = null;
  let codeBaseline = null;
  let codeTouched = false;
  let followLineNo = 0;
  let codeFollowLine = 0;
  let progressLine = 0, progressBar = null;
  // 本句声音条目（名称 + 时长）与「定位剧本位置」的高亮范围都在这里维护
  const SoundChips = MW.Features.Editor.createSoundChips(MW);
  MW.SoundChips = SoundChips;

  const ICO = {
    background: 'image', animation: 'user', bubble: 'bubble', music: 'music',
    set: 'settings', move: 'arrow-up', table: 'note', wait: 'clock', dice: 'dice',
    hitpoint: 'heart', clear: 'eraser', comment: 'note', raw: 'text',
    fx: 'wand', camera: 'camera', weather: 'weather', prop: 'wand', title: 'text',
  };

  function init() {
    new ResizeObserver(() => {
      const list = $('#scriptList');
      if (!page || MW.S.mode !== 'pro' || editing || !list.clientWidth) return;
      // 切回专业模式时列表会先按旧布局排一遍、再被压成最终高度，中间浏览器可能把滚动清零；
      // 这里记着「回来要落在哪一句」，尺寸稳定后重新落位，不跳回第一行
      const jump = pendingReveal; pendingReveal = 0;
      page.lo = page.hi = -1;
      drawPage(jump);
    }).observe($('#scriptList'));
    $('#scriptList').addEventListener('scroll',()=>{
      if($('#scriptList').scrollTop > 0) pendingReveal = 0;
      if(!scrollRAF)scrollRAF=requestAnimationFrame(()=>{scrollRAF=0;drawPage();});
    },{passive:true});
    $('#scriptList').addEventListener('click', onListClick);
    $('#scriptList').addEventListener('dblclick', onListDblClick);
    $('#scriptList').addEventListener('contextmenu', onListContext);
    $('#scriptList').addEventListener('keydown', (e) => {
      if (editing || e.isComposing || e.keyCode === 229) return;
      const cur = e.target.closest?.('.srow');
      if (!cur) return;
      const rows = Array.from($('#scriptList').querySelectorAll('.srow'));
      const idx = rows.indexOf(cur);
      if (idx < 0) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = rows[clamp(idx + (e.key === 'ArrowDown' ? 1 : -1), 0, rows.length - 1)];
        if (next) { next.setAttribute('tabindex', '0'); next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); MW.selectLine(Number(next.dataset.line), { seek: true }); }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        cur.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }
    });
    $('#lineConflictBanner').addEventListener('click', onLineConflictAction);
    const searchEl = $('#scriptSearch');
    let codeFindIdx = -1, codeFindQuery = '';
    const jumpCodeMatch = (dir = 1) => {
      const ta = $('#codeInput');
      const q = (searchEl.value || '').trim().toLowerCase();
      if (!ta || !q) return;
      const hay = ta.value.toLowerCase();
      const hits = [];
      let pos = 0;
      while ((pos = hay.indexOf(q, pos)) >= 0) { hits.push(pos); pos += Math.max(1, q.length); }
      if (!hits.length) { codeFindIdx = -1; MW.toast(`源码中未找到「${searchEl.value.trim()}」`, 'warn', 1500); return; }
      if (q !== codeFindQuery) { codeFindQuery = q; codeFindIdx = dir > 0 ? 0 : hits.length - 1; }
      else codeFindIdx = (codeFindIdx + dir + hits.length) % hits.length;
      const at = hits[codeFindIdx];
      ta.setSelectionRange(at, at + q.length);
      const lineNo = ta.value.slice(0, at).split('\n').length;
      revealCode({ from: lineNo, to: lineNo });
      searchEl.title = `匹配 ${codeFindIdx + 1} / ${hits.length}（Enter 下一处 · Shift+Enter 上一处 · Esc 关闭）`;
    };
    searchEl.addEventListener('input', (e) => {
      if (e.isComposing) return;
      MW.S.ui.search = e.target.value;
      codeFindQuery = ''; codeFindIdx = -1;
      if (MW.S.ui.dock === 'code') {
        if (e.target.value.trim()) jumpCodeMatch(1);
        else searchEl.title = '';
      } else {
        render({ soft: false });
      }
    });
    searchEl.addEventListener('compositionend', (e) => {
      MW.S.ui.search = e.target.value;
      if (MW.S.ui.dock !== 'code') render({ soft: false });
      else if (e.target.value.trim()) jumpCodeMatch(1);
    });
    searchEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        searchEl.value = ''; MW.S.ui.search = ''; codeFindQuery = ''; codeFindIdx = -1;
        $('#scriptSearchWrap').hidden = true;
        const fb = $('#findBtn'); if (fb) { fb.classList.remove('active'); fb.setAttribute('aria-pressed', 'false'); }
        render({ soft: false });
      } else if (e.key === 'Enter' && MW.S.ui.dock === 'code') {
        e.preventDefault();
        jumpCodeMatch(e.shiftKey ? -1 : 1);
      }
    });
    $('#filterToggle').addEventListener('click', () => {
      MW.S.ui.filterIssues = !MW.S.ui.filterIssues;
      const ft = $('#filterToggle');
      ft.classList.toggle('active', MW.S.ui.filterIssues);
      ft.setAttribute('aria-pressed', String(!!MW.S.ui.filterIssues));
      render({ soft: false });
    });
    $('#addLineBtn').addEventListener('click', openInsertMenu);
    $('#addFxBtn').addEventListener('click', () => MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(MW.S.selection.line) : MW.Dialogs.openFxPalette(MW.S.selection.line));
    const closeSearch = () => {
      searchEl.value = ''; MW.S.ui.search = ''; codeFindQuery = ''; codeFindIdx = -1;
      searchEl.title = '';
      $('#scriptSearchWrap').hidden = true;
      const fb = $('#findBtn'); if (fb) { fb.classList.remove('active'); fb.setAttribute('aria-pressed', 'false'); }
      render({ soft: false });
    };
    $('#scriptSearchClear')?.addEventListener('click', closeSearch);
    $('#findBtn').addEventListener('click', () => {
      const w = $('#scriptSearchWrap');
      w.hidden = !w.hidden;
      const fb = $('#findBtn');
      if (fb) { fb.classList.toggle('active', !w.hidden); fb.setAttribute('aria-pressed', String(!w.hidden)); }
      if (!w.hidden) { searchEl.focus(); searchEl.select(); }
    });
    $('#scriptFollowBtn')?.addEventListener('click', () => MW.FollowPlay?.toggle());
    $$('.dock-tab').forEach((b) => b.addEventListener('click', () => { commitCodeBaseline(); setMode(b.dataset.dock); }));
    const codeTa = $('#codeInput');
    codeTa.addEventListener('input', onCodeInput);
    codeTa.addEventListener('compositionend', onCodeInput);
    codeTa.addEventListener('scroll', syncCodeScroll);
    codeTa.addEventListener('focus', () => { codeBaseline = { doc: MW.S.doc, snap: MW.historyDoc() }; codeTouched = false; });
    codeTa.addEventListener('blur', commitCodeBaseline);
    codeTa.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = codeTa.selectionStart, end = codeTa.selectionEnd;
        const val = codeTa.value;
        if (e.shiftKey) {
          const ls = val.lastIndexOf('\n', s - 1) + 1;
          if (val.slice(ls, ls + 2) === '  ') { codeTa.setRangeText('', ls, ls + 2, 'end'); onCodeInput({ isComposing: false }); }
        } else {
          codeTa.setRangeText('  ', s, end, 'end');
          onCodeInput({ isComposing: false });
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        const s = codeTa.selectionStart, end = codeTa.selectionEnd, val = codeTa.value;
        const ls = val.lastIndexOf('\n', s - 1) + 1;
        let le = val.indexOf('\n', end); if (le < 0) le = val.length;
        const block = val.slice(ls, le).split('\n');
        const allComment = block.every((ln) => /^\s*#/.test(ln));
        const next = block.map((ln) => allComment ? ln.replace(/^(\s*)#\s?/, '$1') : '# ' + ln).join('\n');
        codeTa.setRangeText(next, ls, le, 'select');
        onCodeInput({ isComposing: false });
      }
    });
    const codeGutter = $('#codeGutter');
    if (codeGutter) {
      // 仅双击行号跳转到对应台词，避免单击误触；跳转时锁定当前滚动位置并保留整行高亮色块。
      codeGutter.addEventListener('dblclick', (e) => {
        const numEl = e.target.closest?.('.ln');
        const n = Number(numEl?.dataset.line || numEl?.textContent?.trim());
        if (!Number.isInteger(n) || n < 1) return;
        e.preventDefault();
        const prevTop = codeTa.scrollTop, prevLeft = codeTa.scrollLeft;
        locateMark = { from: n, to: n };
        MW.selectLine(n, { seek: true });
        paintCode();
        if (codeTa.scrollTop !== prevTop) codeTa.scrollTop = prevTop;
        if (codeTa.scrollLeft !== prevLeft) codeTa.scrollLeft = prevLeft;
        syncCodeScroll();
      });
    }
    codeTa.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const rect = codeTa.getBoundingClientRect();
      const cs = getComputedStyle(codeTa);
      const padTop = parseFloat(cs.paddingTop) || 8;
      const lh = parseFloat(cs.lineHeight) || 21;
      const total = codeTa.value.split('\n').length;
      const line = clamp(Math.floor((e.clientY - rect.top + codeTa.scrollTop - padTop) / lh) + 1, 1, total);
      MW.selectLine(line, { seek: true });
      MW.showContext?.(e.clientX, e.clientY, [
        { label: `预览第 ${line} 行画面`, icon: 'eye', action: () => MW.Stage.showLinePreview?.(line, { x: e.clientX + 12, y: e.clientY + 12, pinned: true, playVoice: true }) },
        { sep: true },
        { label: '剪切', icon: 'cut-list', kbd: 'Ctrl+X', action: () => { try { document.execCommand('cut'); } catch (_) {} } },
        { label: '复制', icon: 'copy', kbd: 'Ctrl+C', action: () => { try { document.execCommand('copy'); } catch (_) {} } },
        { label: '粘贴', icon: 'copy', kbd: 'Ctrl+V', action: async () => { try { const t = await navigator.clipboard.readText(); codeTa.setRangeText(t, codeTa.selectionStart, codeTa.selectionEnd, 'end'); onCodeInput({ isComposing: false }); } catch (_) { MW.toast('请按 Ctrl+V 粘贴', 'warn', 1500); } } },
        { label: '全选', icon: 'list-checks', kbd: 'Ctrl+A', action: () => { codeTa.focus(); codeTa.select(); } },
      ]);
    });
    for(const ev of ['compiled','doc','line-conflicts'])MW.on(ev,change=>{
      if(change?.willCompile||change?.kind==='appearance')return;
      if(change?.kind==='text'&&MW.S.mode==='pro'&&!editing){
        if(MW.S.ui.dock==='code'&&document.activeElement===$('#codeInput'))return;
        if(MW.S.ui.dock==='script'&&updateDialogueCard(change))return;
      }
      render({soft:false});
    });
    MW.on('project',()=>{page=null;SoundChips.forget();locateMark=null;codeBaseline=null;codeTouched=false;editing=false;});
    MW.on('selection',event=>{
      if(editing||MW.S.mode!=='pro'||MW.S.ui.dock!=='script')return;
      if(event?.reveal && MW.S.selection.line)revealLine(MW.S.selection.line);
      markSelected();
    });
    MW.on('command-language', () => {
      commitCodeBaseline();
      if (MW.S.ui.dock==='code' && MW.S.doc) MW.CommandZh.switchInput($('#codeInput'), MW.S.doc.rgl);
      render({soft:false});
    });
    MW.on('mode', () => {
      if (MW.S.mode==='pro' && MW.S.ui.dock==='script' && MW.S.selection.line) {
        pendingReveal = MW.S.selection.line;
        setTimeout(() => { if (pendingReveal) { pendingReveal = 0; if (MW.S.mode==='pro' && MW.S.ui.dock==='script' && page) { page.lo=page.hi=-1; drawPage(MW.S.selection.line); } } }, 500);
      }
      render({soft:false,jump:page?.selected!==MW.S.selection.line?MW.S.selection.line:0});
      syncFollowBtn();
      if (MW.S.mode==='pro' && MW.S.playing && MW.S.ui.dock==='script') followToLine(MW.FollowPlay?.line());
      else paintFollow();
      paintCodeFollow(true);
    });
    MW.on('playhead-line', seg => {
      if (!seg || MW.S.mode!=='pro') return;
      if (MW.S.ui.dock==='script') followToLine(seg.line);
      else if (MW.S.ui.dock==='code') paintCodeFollow(true);
    });
    MW.on('playing', () => {
      syncFollowBtn();
      if (MW.S.playing && MW.S.mode==='pro' && MW.S.ui.dock==='script') followToLine(MW.FollowPlay?.line());
      else paintFollow();
      paintProgress();
      paintCodeFollow(true);
    });
    MW.on('tick', () => { paintProgress(); paintCodeFollow(); });
    MW.on('follow-play', () => {
      syncFollowBtn();
      if (MW.S.playing && MW.S.mode==='pro' && MW.S.ui.dock==='script' && MW.FollowPlay?.on) followToLine(MW.FollowPlay.line());
      else paintFollow();
      paintCodeFollow(true);
    });
    syncFollowBtn();
    render({ soft: false });
  }

  function setMode(mode) {
    const list = $('#scriptList');
    // 切走卡片视图前记下滚动位置：display:none 会把它清零，切回来时接着看
    if (MW.S.ui.dock === 'script' && mode !== 'script' && list) savedScroll = list.scrollTop;
    MW.S.ui.dock = mode;
    $$('.dock-tab').forEach((b) => b.classList.toggle('active', b.dataset.dock === mode));
    $('#scriptView').hidden = mode !== 'script';
    $('#codeView').hidden = mode !== 'code';
    if (mode === 'code') renderCode();
    else {
      if (mode === 'script') locateMark = null;
      render({ soft: false, restoreScroll: mode === 'script' ? savedScroll : null });
      if (MW.S.mode==='pro' && MW.S.playing && MW.FollowPlay?.on) followToLine(MW.FollowPlay.line());
      else paintFollow();
      paintCodeFollow(mode === 'code');
    }
    syncFollowBtn();
    MW.Stage.resize();
  }
  let savedScroll = null;

  /* ---------------- 段落视图 ---------------- */
  // 提词板上只挂可视行附近的卡片。保留完整行号和筛选结果，快速滚动、跨模式跳行都能定位原文。
  let page, scrollRAF=0, pendingReveal=0;
  // 未上屏的卡片按种类估算，已经浏览的用真实高度。二分找行，不能用同一行高去除滚动量。
  function offsets(rows) {
    const sums = new Float64Array(rows.length + 1);
    for (let i = 0; i < rows.length; i++) sums[i + 1] = sums[i] + rows[i].height;
    return sums;
  }
  function rowAt(sums, y) {
    let lo=0, hi=sums.length-1;
    while (lo < hi) {
      const mid=(lo+hi)>>>1;
      if (sums[mid+1] <= y) lo=mid+1; else hi=mid;
    }
    return Math.min(lo, Math.max(0, sums.length - 2));
  }
  // 列表只为即将上屏的卡片运行富文本解析。滚动进来时读取最新时间、诊断和覆盖层。
  function cardHTML(row){
    return row.html??=rowHTML(row.line,row.raw,MW.parseLine(row.raw),MW.diagFor(row.line));
  }
  // 行数、演员和诊断不变时，不销毁附近的卡片、头像或滚动锚点。
  // 时长改变只平移后文时间标签；屏幕外的模板等再次滚到时再生成。
  function updateDialogueCard(change){
    if(!page||page.doc!==MW.S.doc||page.q||page.onlyIssues||page.lo<0)return false;
    const {rows,list,lo,hi}=page,line=change.segments[0].line,index=rows.findIndex(r=>r.line===line),row=rows[index];
    if(index<0||row?.line!==line)return false;
    row.raw=MW.getLine(line);row.html=null;
    if(change.shift){
      for(let i=index+1;i<rows.length;i++)rows[i].html=null;
      const fps=MW.S.tl.fps;
      if(index<hi)for(const label of list.querySelectorAll('.mw-card-time')){
        const n=Number(label.closest('.srow').dataset.line);
        if(n<=line)continue;
        const s=MW.S.tl.segments[n-1];
        if(s?.line!==n)return false;
        const time=MW.fmtTime(s.start,fps)+(s.frames?' · '+(s.frames/fps).toFixed(1)+'s':'');
        if(label.textContent!==time)label.textContent=time;
      }
      updateCount((MW.S.doc?.rgl||'').split(String.fromCharCode(10)).length);
    }
    page.html=null;
    if(index<lo||index>=hi)return true;
    const el=list.querySelector(`.srow[data-line="${line}"]`);
    if(!el)return false;
    el.outerHTML=cardHTML(row);
    const card=list.querySelector(`.srow[data-line="${line}"]`);
    if(!card)return false;
    SoundChips.hydrate(card);
    card.classList.toggle('selected',line===MW.S.selection.line);
    card.classList.toggle('follow-current', MW.S.playing && (MW.FollowPlay?.on!==false) && followLineNo===line);
    if (line === progressLine) { progressLine = 0; progressBar = null; }
    paintProgress();
    const height=card.getBoundingClientRect().height+(parseFloat(getComputedStyle(card).marginBottom)||0);
    if(height>0&&height!==row.height){
      const delta=height-row.height;row.height=height;
      for(let i=index+1;i<page.sums.length;i++)page.sums[i]+=delta;
    }
    return true;
  }
  /** 播放/定位时给当前正在播放的剧本卡片底部画进度条（仅当前句，不改动任何数据）。 */
  function paintProgress() {
    if (MW.S.mode !== 'pro' || MW.S.ui.dock === 'code' || editing) return;
    const list = $('#scriptList');
    if (!list || !MW.S.tl) return;
    const t = Number(MW.S.time) || 0;
    const hit = MW.segAt ? MW.segAt(t) : null;
    const seg = hit && hit.frames > 0 && t >= hit.start && t < hit.start + hit.frames ? hit : null;
    const line = seg ? seg.line : 0;
    if (line !== progressLine) {
      if (progressBar) {
        progressBar.hidden = true;
        const old = progressBar.closest('.srow');
        if (old) old.classList.remove('is-progress');
      }
      progressLine = line;
      progressBar = null;
      if (line) {
        const row = list.querySelector(`.srow[data-line="${line}"]`);
        const bar = row && row.querySelector('.srow-progress');
        if (bar) {
          progressBar = bar;
          bar.hidden = false;
          row.classList.add('is-progress');
        }
      }
    }
    if (progressBar && seg) {
      const pct = clamp((t - seg.start) / Math.max(1, seg.frames), 0, 1) * 100;
      const fill = progressBar.firstElementChild;
      if (fill) fill.style.width = pct.toFixed(2) + '%';
    }
  }
  // 虚拟列表外壳：顶部占位、当前实际卡片、底部占位。换页时只替换中间卡片，
  // 占位高度保持到测量完成后再更新，避免列表总高度在滚动中瞬间塌缩导致滚动条跳底。
  function listShell(list) {
    let top = null, host = null, bottom = null;
    for (const el of list.children) {
      if (el.hasAttribute?.('data-rows')) host = el;
      else if (el.dataset?.pad === 'top') top = el;
      else if (el.dataset?.pad === 'bottom') bottom = el;
    }
    if (!top || !host || !bottom) {
      list.innerHTML = '<div data-pad="top" aria-hidden="true"></div><div data-rows></div><div data-pad="bottom" aria-hidden="true"></div>';
      top = list.children[0]; host = list.children[1]; bottom = list.children[2];
    }
    return { top, host, bottom };
  }
  function drawPage(jumpLine=0,anchorTop) {
    if (!page || editing || MW.S.mode!=='pro' || MW.S.ui.dock==='code') return;
    const {list,rows,sums}=page, n=rows.length;
    const jump=jumpLine ? rows.findIndex(row=>row.line===jumpLine) : -1;
    if (jump>=page.lo && jump<page.hi) return;
    const top=anchorTop??list.scrollTop, height=list.clientHeight, bottom=top+height;
    const current=jump>=0 ? jump : rowAt(sums,top);
    const visibleEnd=rowAt(sums,bottom);
    if (jump<0 && page.lo>=0 && (current>=page.lo+5||!page.lo) && (visibleEnd<page.hi-5||page.hi===n)) return;
    const chunk=Math.max(16,Math.ceil(height/26));
    const lo=n>100?clamp(current-chunk,0,Math.max(0,n-3*chunk)):0, hi=n>100?Math.min(n,lo+3*chunk):n;
    page.lo=lo; page.hi=hi;
    if (!n) {
      page.html = null;
      list.innerHTML = '<div class="empty"><strong>没有匹配的行</strong>换个关键词，或关掉「只看问题」 <button type="button" class="btn small ghost" data-act="clear-filter">清除筛选</button></div>';
      const clr = list.querySelector('[data-act="clear-filter"]');
      if (clr) clr.onclick = () => {
        MW.S.ui.search = ''; MW.S.ui.filterIssues = false;
        const s = $('#scriptSearch'); if (s) s.value = '';
        const f = $('#filterToggle'); if (f) { f.classList.remove('active'); f.setAttribute('aria-pressed', 'false'); }
        render({ soft: false });
      };
      return;
    }
    const center=rows.slice(lo,hi).map(cardHTML).join('');
    const shell=listShell(list);
    if (center!==page.html) {
      shell.host.innerHTML=center;
      page.html=center;
      SoundChips.hydrate(shell.host);
    }
    const cards=Array.from(shell.host.children);
    cards.forEach((el,i)=>{
      const cs=getComputedStyle(el);
      const h=el.getBoundingClientRect().height+(parseFloat(cs.marginBottom)||0);
      if(h>0)rows[lo+i].height=h;
    });
    page.sums=offsets(rows);
    shell.top.style.height=page.sums[lo]+'px';
    shell.bottom.style.height=(page.sums[n]-page.sums[hi])+'px';
    let target=top;
    if (jump>=0) {
      if (page.sums[jump]<top||page.sums[jump+1]>bottom) target=Math.max(0,page.sums[jump]-height*.35);
    } else {
      // 保持视口顶部原本看到的那一行和行内偏移不变；不主动吸到底部。
      target=Math.max(0,page.sums[current]+(top-sums[current]));
    }
    if (Math.abs(list.scrollTop-target)>0.5) list.scrollTop=target;
    markSelected();
    progressLine = 0; progressBar = null;
    paintProgress();
  }
  function updateLineConflictBanner() {
    const banner=$('#lineConflictBanner');if(!banner)return;
    const conflicts=MW.lineIdentityConflicts?.()||[];
    banner.hidden=!conflicts.length;
    if(!conflicts.length){banner.innerHTML='';return;}
    const lines=String(MW.S.doc?.rgl||'').split('\n');
    banner.innerHTML=`<div class="line-conflict-head"><strong>对白身份需要确认（${conflicts.length}）</strong><span>重复文本发生增删，无法判断原覆盖属性应跟随哪一句；请选择绑定目标，或撤销文本编辑。</span></div>`+
      conflicts.map(c=>{
        const candidates=[];
        lines.forEach((raw,i)=>{if(raw===c.raw&&MW.parseLine(raw).type==='dialog')candidates.push(i+1);});
        const ov=c.overrideData||{},detail=[ov.fade?.frames?`立绘淡入 ${ov.fade.frames} 帧`:null,ov.duration?`时长 ${ov.duration} 帧`:null,ov.fx?.length?`${ov.fx.length} 个效果`:null,ov.note?'有备注':null].filter(Boolean).join(' · ')||'行覆盖属性';
        return `<div class="line-conflict-row" data-conflict="${esc(c.id)}"><div class="line-conflict-info"><b>原第 ${Number(c.sourceLine)} 行 · ${esc(detail)}</b><code>${esc(c.raw)}</code></div><select class="select" data-conflict-target aria-label="选择对白绑定目标">${candidates.map(n=>{const prev=(lines[n-2]||'').trim().slice(0,16);return `<option value="${n}">第 ${n} 行${prev?`（前文：${esc(prev)}）`:'（相同对白）'}</option>`;}).join('')}</select><button class="btn small ghost" data-conflict-action="jump" data-id="${esc(c.id)}" ${candidates.length?'':'disabled'}>定位</button><button class="btn small" data-conflict-action="bind" data-id="${esc(c.id)}" ${candidates.length?'':'disabled'}>恢复</button><button class="btn small ghost" data-conflict-action="discard" data-id="${esc(c.id)}">丢弃</button></div>`;
      }).join('');
  }
  async function onLineConflictAction(e){
    const button=e.target.closest('[data-conflict-action]');if(!button)return;
    const id=button.dataset.id;
    const row=button.closest('[data-conflict]'),line=Number(row?.querySelector('[data-conflict-target]')?.value);
    if(button.dataset.conflictAction==='jump'){
      if(line){MW.selectLine(line,{seek:true});revealLine(line);}
    }else if(button.dataset.conflictAction==='bind'){
      if(line)MW.resolveLineIdentityConflict(id,line);
    }else if(button.dataset.conflictAction==='discard'){
      if(!await MW.native.confirm('确定丢弃这条冲突对白上的覆盖属性（淡入/时长/效果/备注）吗？','丢弃覆盖属性'))return;
      MW.discardLineIdentityConflict(id);
    }
  }

  function render(opts = {}) {
    updateLineConflictBanner();
    if(MW.S.mode!=='pro'||editing)return;
    if (MW.S.ui.dock === 'code') { renderCode(); return; }
    const list = $('#scriptList');
    if (!list || !MW.S.doc) return;
    if(opts.soft&&page?.doc===MW.S.doc){markSelected();return;}
    const rawLines = MW.S.doc.rgl.split('\n');
    const q = (MW.S.ui.search || '').trim().toLowerCase();
    const onlyIssues = MW.S.ui.filterIssues;
    const rows = [];
    rawLines.forEach((raw, i) => {
      const line = i + 1;
      if (onlyIssues&&!diagSoft(MW.diagFor(line))) return;
      if (q) {
        const parsed=MW.parseLine(raw);
        const hay = (raw + ' ' + MW.CommandZh.chinese(raw) + ' ' + (parsed.text || '') + ' ' + (parsed.title || '')).toLowerCase();
        if (!hay.includes(q)) return;
      }
      // 卡片视图不展示普通空行：连续空行原本会叠成一大块没有内容的空隙。
      // 带诊断、备注、隐藏/时长覆盖的空行仍保留，避免丢失信息。
      if (!q && !onlyIssues && !raw.trim()) {
        const d=MW.diagFor(line), ov=MW.getOv(line);
        if (!(d.errors.length||d.warnings.length||ov.note||ov.hidden||ov.duration||(ov.fx&&ov.fx.length))) return;
      }
      const height=/^\s*\[/.test(raw)?96:!raw.trim()?16:/^\s*#s(?:\s|$)/.test(raw)?42:62;
      rows.push({line,height,raw,html:null});
    });
    const same=page&&page.list===list&&page.q===q&&page.onlyIssues===onlyIssues;
    let anchorTop;
    if(same){
      const top=list.scrollTop,old=page.rows,i=rowAt(page.sums,top);
      const j=top>0&&!opts.jump?MW.rowAnchor(old,rows,i):-1;
      rows.forEach((row,k)=>{const prev=old[k+(j<0?0:i-j)];if(prev?.raw===row.raw)row.height=prev.height;});
      if(j>=0)anchorTop=top-page.sums[i]+offsets(rows)[j];
    }
    page={list,rows,q,onlyIssues,selected:MW.S.selection.line,doc:MW.S.doc,sums:offsets(rows),lo:-1,hi:-1,html:same?page.html:null};
    if(!same)list.scrollTop=0;
    drawPage(opts.jump||(!same&&!q&&!onlyIssues?MW.S.selection.line:0),anchorTop);
    if (opts.restoreScroll != null && list && opts.restoreScroll > 0) {
      const max = Math.max(0, list.scrollHeight - list.clientHeight);
      if (opts.restoreScroll <= max) list.scrollTop = opts.restoreScroll;
      else drawPage(rows.length);
    }
    updateCount(rawLines.length);
    markSelected();
  }
  function updateCount(count){
    const c = $('#scriptCount');
    if (c) {
      const st = MW.S.summary ? MW.S.summary.stats : null;
      c.textContent = st ? `${st.lines} 行 · ${st.dialogueCount} 句台词 · ${MW.fmtTime(st.totalFrames, MW.S.tl ? MW.S.tl.fps : 30)}` : `${count} 行`;
    }
  }

  function diagSoft(d) { return !!(d.errors.length || d.warnings.length); }

  function rowHTML(line, raw, parsed, diag) {
    const ov = MW.getOv(line);
    const seg = MW.stmtOfLine(line) || MW.segmentOfLine(line);
    const hasErr = diag.errors.length > 0, hasWarn = diag.warnings.length > 0;
    const stateCls = [hasErr ? 'has-error' : hasWarn ? 'has-warn' : '', ov.hidden ? 'dimmed' : ''].filter(Boolean).join(' ');
    const diagHTML = [...diag.errors.map((e) => diagRow(e, line, parsed, true)), ...diag.warnings.map((e) => diagRow(e, line, parsed, false))].join('');
    if (parsed.type === 'blank') {
      const cls = ['srow', 'blank', stateCls].filter(Boolean).join(' ');
      return `<div class="${cls}" data-line="${line}"><div class="srow-gutter">${line}</div><div class="srow-rail"></div><div></div><div></div><div></div></div>`;
    }
    if (parsed.type === 'comment' && parsed.chapter) {
      const chIdx = MW.S.tl && MW.S.tl.chapters ? MW.S.tl.chapters.findIndex((c) => c.line === line) : -1;
      return `<div class="srow chapter" data-line="${line}">
        <div class="srow-gutter">${line}</div>
        <div class="chapter-line">
          <span class="ch-idx">${chIdx >= 0 ? 'SCENE ' + String(chIdx + 1).padStart(2, '0') : 'SCENE'}</span>
          <span class="ch-title">${esc(parsed.title || '章节')}</span>
          <span class="ch-rule"></span>
        </div>
        <div class="srow-actions">${rowActions(line)}</div>
      </div>`;
    }
    const m = MW.ScriptCard.model({ line, raw, parsed, seg, ov });
    const cls = ['srow', 'mw-card', `kind-${m.kind}`, parsed.type === 'dialog' ? 'dialog-row' : 'cmd', stateCls].filter(Boolean).join(' ');
    if (parsed.type === 'comment') return commentRow(line, raw, parsed, diag, ov, seg, cls, diagHTML, m);
    if (parsed.type === 'dialog') return dialogRow(line, raw, parsed, diag, ov, seg, cls, diagHTML, m);
    return commandRow(line, raw, parsed, diag, ov, cls, diagHTML, m);
  }

  function rowActions(line) {
    return `<button class="icon-btn" data-act="up" data-line="${line}" title="上移"><svg><use href="#i-arrow-up"/></svg></button>
      <button class="icon-btn" data-act="down" data-line="${line}" title="下移"><svg><use href="#i-arrow-down"/></svg></button>
      <button class="icon-btn" data-act="more" data-line="${line}" title="更多"><svg><use href="#i-more"/></svg></button>`;
  }

  function dialogRow(line, raw, p, diag, ov, seg, cls, diagHTML, m) {
    m = m || MW.ScriptCard.model({ line, raw, parsed: p, seg, ov });
    const first = m.first || { name: '旁白', subtype: 'default' };
    const ch = MW.charInfo(first.name, first.subtype);
    const portrait = ch && ch.portraitPath;
    const fps = m.fps || 30;
    const time = seg && m.start != null ? `${MW.fmtTime(m.start, fps)} · ${((m.frames || 0) / fps).toFixed(1)}s` : '';
    const tags = [];
    if (p.method) tags.push(`<span class="tag">${esc(MW.CommandZh.method(p.method))}</span>`);
    if (p.effect) tags.push(`<span class="tag">${esc(MW.CommandZh.method(p.effect))}</span>`);
    // 音效不再只报个数：卡片头下面单独一行列出名称和时长（最多 3 条，其余折成 +N）
    const sounds = SoundChips.chipHTML(line);
    if (ov.duration) tags.push(`<span class="tag">时长 ${(ov.duration / fps).toFixed(1)}s</span>`);
    if (ov.hidden) tags.push(`<span class="tag">已隐藏</span>`);
    if (Number(ov.fade?.frames) > 0) tags.push(`<span class="tag" title="仅本句说话角色淡入">立绘淡入 ${Math.round(Number(ov.fade.frames))}帧</span>`);
    const avatar = portrait
      ? `<div class="av"><img src="${esc(portrait)}" alt="" loading="lazy" decoding="async"></div>`
      : `<div class="av"><span class="ph">${esc((m.speaker || '旁').slice(0, 1))}</span></div>`;
    const header = MW.ScriptCard.headerHTML(m, {
      headClass: 'srow-top',
      sub: first.subtype && first.subtype !== 'default' ? first.subtype : '',
      tags,
      time,
    });
    return `<div class="${cls}" data-line="${line}">
      <div class="srow-gutter">${line}</div>
      <div class="srow-rail"></div>
      <div class="srow-avatar">${avatar}</div>
      <div class="srow-main">
        ${header}
        ${sounds}
        ${MW.ScriptCard.bodyHTML(m, { cls: 'srow-text' })}
        ${diagHTML}
      </div>
      <div class="srow-actions">${rowActions(line)}</div>
      <div class="srow-progress" hidden><i></i></div>
    </div>`;
  }

  function commentRow(line, raw, p, diag, ov, seg, cls, diagHTML, m) {
    m = m || MW.ScriptCard.model({ line, raw, parsed: p, seg, ov });
    const time = m.start != null && m.frames > 0 ? `${MW.fmtTime(m.start, m.fps)} · ${(m.frames / m.fps).toFixed(1)}s` : '';
    const header = MW.ScriptCard.headerHTML(m, {
      headClass: 'cmd-line',
      titleClass: 'cmd-name',
      arg: m.arg,
      time,
    });
    return `<div class="${cls}" data-line="${line}">
      <div class="srow-gutter">${line}</div>
      <div class="srow-rail"></div>
      ${MW.ScriptCard.leadHTML(m)}
      <div class="srow-main">
        ${header}
        ${diagHTML}
      </div>
      <div class="srow-actions">${rowActions(line)}</div>
      <div class="srow-progress" hidden><i></i></div>
    </div>`;
  }

  function commandRow(line, raw, p, diag, ov, cls, diagHTML, m) {
    m = m || MW.ScriptCard.model({ line, raw, parsed: p, ov });
    const fps = m.fps || 30;
    const tags = [];
    if (p.method) tags.push(`<span class="tag">${esc(MW.CommandZh.method(p.method))}</span>`);
    if (ov.hidden) tags.push('<span class="tag">已隐藏</span>');
    if (ov.duration) tags.push(`<span class="tag" title="手动时长">时长 ${(ov.duration / fps).toFixed(1)}s</span>`);
    const time = m.start != null ? `${MW.fmtTime(m.start, fps)}${m.frames > 0 ? ` · ${(m.frames / fps).toFixed(1)}s` : ''}` : '';
    const header = MW.ScriptCard.headerHTML(m, {
      headClass: 'cmd-line',
      titleClass: 'cmd-name',
      arg: m.arg,
      tags,
      time,
    });
    return `<div class="${cls}" data-line="${line}">
      <div class="srow-gutter">${line}</div>
      <div class="srow-rail"></div>
      ${MW.ScriptCard.leadHTML(m)}
      <div class="srow-main">
        ${header}
        ${diagHTML}
      </div>
      <div class="srow-actions">${rowActions(line)}</div>
      <div class="srow-progress" hidden><i></i></div>
    </div>`;
  }

  function diagRow(e, line, parsed, isErr) {
    const fixes = fixesFor(e, line, parsed);
    return `<div class="diag-row ${isErr ? '' : 'warn'}">
      <svg style="width:12px;height:12px;flex:0 0 auto;margin-top:2px"><use href="#i-warning"/></svg>
      <span class="diag-msg">${esc(e.message)}${e.hint ? `<span class="dim"> · ${esc(e.hint)}</span>` : ''}</span>
      <span class="dcode">${esc(e.code)}</span>
      ${fixes.length ? `<span class="fix-btns">${fixes.map((f) => `<button class="${f.primary ? 'primary' : ''}" data-fix="${f.id}" data-line="${line}">${esc(f.label)}</button>`).join('')}</span>` : ''}
    </div>`;
  }

  function fixesFor(e, line, parsed) {
    const out = [];
    const names = MW.uniqueCharNames();
    if (e.code === 'W_CHAR_SUBTYPE') {
      const sp = (parsed.speakers || []).find((s) => s.subtype && s.subtype !== 'default');
      const variants = sp ? MW.variantsOf(sp.name) : [];
      variants.filter((v) => v !== sp.subtype && v !== 'default').slice(0, 2).forEach((v, i) => {
        out.push({ id: `sub:${v}`, label: `改成「${v}」`, primary: i === 0 });
      });
      if (sp) out.push({ id: 'sub-default', label: '用默认差分' });
    } else if (e.code === 'E_CHAR_404') {
      names.slice(0, 2).forEach((n, i) => out.push({ id: `char:${n}`, label: `改成「${n}」`, primary: i === 0 }));
      out.push({ id: 'delete', label: '删掉这行' });
    } else if (e.code === 'W_PORTRAIT_404') {
      const sp = (parsed.speakers || [])[0];
      if (sp) out.push({ id: 'portrait', label: '绑立绘', primary: true });
    } else if (e.code === 'W_MEDIA_404') {
      out.push({ id: 'delete', label: '删掉这行', primary: true });
      out.push({ id: 'media', label: '看媒体表' });
    } else if (e.code === 'W_BUBBLE_404') {
      out.push({ id: 'media', label: '看媒体表', primary: true });
    } else if (e.code && e.code.startsWith('E_')) {
      out.push({ id: 'delete', label: '删掉这行' });
    }
    return out;
  }

  function startTextEdit(el) {
    if (editing) return;
    const line = Number(el.closest('.srow').dataset.line);
    const raw = MW.getLine(line);
    const parts = MW.dialogParts(raw);
    if (!parts) return;
    editing = { line, el };
    MW.ScriptCard.inlineEdit(el, {
      line, raw, text: parts.text, label: '改台词',
      commit: (v) => {
        MW.setLineText(line, v, { label: '改台词' });
        if (MW.markSimpleDone) MW.markSimpleDone('line');
      },
      done: () => {
        editing = null;
        if (page) page.html = null;
        render({ soft: false });
      },
    });
  }

  /* ---------------- 列表交互 ---------------- */
  function onListClick(e) {
    const fix = e.target.closest('[data-fix]');
    if (fix) {
      e.stopPropagation();
      applyFix(Number(fix.dataset.line), fix.dataset.fix);
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      const line = Number(act.dataset.line);
      if (act.dataset.act === 'up') MW.moveLine(line, -1);
      else if (act.dataset.act === 'down') MW.moveLine(line, 1);
      else if (act.dataset.act === 'more') openRowMenu(act, line);
      return;
    }
    const row = e.target.closest('.srow');
    if (!row) return;
    const line = Number(row.dataset.line);
    if (!line) return;
    MW.selectLine(line, { seek: true });
    if (MW.S.ui.dock === 'code') return;
    render({ soft: true });
  }

  function onListDblClick(e) {
    if(e.target.closest('.inline-edit'))return;
    const text=e.target.closest('.srow-text');if(text){startTextEdit(text);return;}
    const row = e.target.closest('.srow');
    if (!row) return;
    const line = Number(row.dataset.line);
    if (!line) return;
    MW.selectLine(line, { seek: true });
    MW.Dialogs.openInspector(line);
  }

  function onListContext(e) {
    const row = e.target.closest('.srow');
    if (!row) return;
    e.preventDefault();
    const line = Number(row.dataset.line);
    MW.selectLine(line, { seek: true });
    openRowMenu({ getBoundingClientRect: () => ({ left: e.clientX, bottom: e.clientY }) }, line);
  }

  function defaultSpeaker() {
    return (MW.uniqueCharNames?.()?.[0]) || '旁白';
  }
  function defaultBg() {
    return (MW.S.summary?.mediaByType?.Background?.[0]) || 'black';
  }
  function openRowMenu(anchor, line) {
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
    const idx = line || MW.S.selection.line || 0;
    const items = MW.ScriptCard.menuItems({
      line: idx,
      previewFrame: (n) => MW.Stage.showLinePreview?.(n, { x: r.left + 14, y: (r.bottom || r.top) + 6, pinned: true, playVoice: true }),
      locate: (n) => MW.locateScriptLine(n),
      insertLine: (n) => MW.insertLine(n + 1, `[${defaultSpeaker()}]:新台词`, '插入台词'),
      insertBg: (n) => MW.insertLine(n + 1, `<background>:${defaultBg()}`, '插入背景'),
      fx: (n) => (MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(n) : MW.Dialogs.openFxPalette(n)),
      stageEdit: (n) => MW.Composer?.editTimeline?.(n),
      duplicate: () => MW.duplicateLine(idx),
      move: (dir) => MW.moveLine(idx, dir),
      remove: () => MW.deleteLine(idx),
    });
    MW.showContext(r.left, r.bottom || r.top, items);
  }

  function openInsertMenu() {
    const line = MW.S.selection.line || 0;
    const at = line || MW.S.doc.rgl.split('\n').length;
    const br = $('#addLineBtn')?.getBoundingClientRect();
    const x = br ? br.left : window.innerWidth / 2 - 110;
    const y = br ? br.bottom + 4 : 180;
    MW.showContext(x, y, [
      { label: '台词', icon: 'bubble', action: () => MW.insertLine(at, `[${defaultSpeaker()}]:新台词`, '插入台词') },
      { label: '旁白', icon: 'text', action: () => MW.insertLine(at, '[旁白]:新旁白', '插入旁白') },
      { label: 'AVG 分段', icon: 'book', action: () => MW.insertLine(at, '# mw-fragment', '插入 AVG 分段') },
      { label: '背景切换', icon: 'image', action: () => MW.insertLine(at, `<background>:${defaultBg()}`, '插入背景') },
      { label: '天气', icon: 'weather', action: () => MW.insertLine(at, '<fx:weather.rain>:amount=(1,1)', '插入天气') },
      { label: '镜头', icon: 'camera', action: () => MW.insertLine(at, '<fx:camera.push>:time=(0,30),amount=(1.12,1.12)', '插入镜头') },
      { label: '效果', icon: 'wand', action: () => MW.insertLine(at, '<fx:fx.vignette>:amount=(0.45,0.45)', '插入效果') },
      { label: '等待', icon: 'clock', action: () => MW.insertLine(at, '<wait>:30', '插入等待') },
      { label: '骰子', icon: 'dice', action: () => MW.insertLine(at, '<dice>:(侦查,100,45,17)', '插入骰子') },
      { label: '血量', icon: 'heart', action: () => MW.insertLine(at, '<hitpoint>:(角色,12,11,7)', '插入血量') },
      { label: '新章节', icon: 'book', action: () => MW.insertLine(at, '#s 新章节\n<fx:text.title>:time=(0,90),text=新章节', '插入章节') },
    ]);
  }

  function applyFix(line, fix) {
    const raw = MW.getLine(line);
    const p = MW.parseLine(raw);
    if (fix === 'delete') { MW.deleteLine(line); return; }
    if (fix === 'media') { MW.Dialogs.openMedia(); return; }
    if (fix === 'portrait') {
      const sp = (p.speakers || [])[0];
      if (sp) MW.Dialogs.portrait(sp.name, sp.subtype);
      return;
    }
    if (fix === 'sub-default') {
      const sp = (p.speakers || [])[0];
      if (sp) MW.fixRemoveSubtype(line, sp.name);
      return;
    }
    if (fix.startsWith('sub:')) {
      const v = fix.slice(4);
      const sp = (p.speakers || [])[0];
      if (sp) MW.fixSubtype(line, sp.name, v);
      return;
    }
    if (fix.startsWith('char:')) {
      MW.fixChar(line, fix.slice(5));
    }
  }

  /* ---------------- 源码视图 ---------------- */
  function renderCode() {
    const ta = $('#codeInput');
    if (!ta || !MW.S.doc) return;
    if (document.activeElement !== ta) MW.CommandZh.switchInput(ta,MW.S.doc.rgl);
    paintCode();
    syncCodeScroll();
    paintCodeFollow();
  }

  function onCodeInput(e) {
    if (e.isComposing) { paintCode(); return; }
    if (!MW.S.doc) return;
    if (!codeTouched) { codeTouched = true; }
    // 一动源码行号就可能变，定位高亮不再可信
    if (locateMark) { locateMark = null; if (typeof paintLocateBand === 'function') paintLocateBand(); }
    MW.commitSource($('#codeInput'));
    MW.S.ui.dirty = true;
    paintCode();
    MW.scheduleCompile();
  }

  function commitCodeBaseline() {
    if (!codeTouched || !codeBaseline) { codeBaseline = null; codeTouched = false; return; }
    const base = codeBaseline.doc ? codeBaseline : { doc: MW.S.doc, snap: codeBaseline };
    codeBaseline = null;
    codeTouched = false;
    if (!MW.S.doc || base.doc !== MW.S.doc || !base.snap) return;
    if (base.snap.rgl !== MW.S.doc.rgl) {
      MW.S.undo.push({ doc: base.snap, time: MW.S.time, sel: MW.S.selection.line, label: '编辑源码', at: Date.now() });
      MW.S.redo.length = 0;
      MW.emit('history');
      MW.toast('源码已更新（撤销可回退）');
    }
  }

  let paintedCode=[];
  function paintCode() {
    const ta = $('#codeInput');
    if (!ta) return;
    const lines = ta.value.split('\n');
    const dmap = new Map();
    (MW.S.diags.errors || []).forEach((e) => { if (e.line) { const a = dmap.get(e.line) || { e: 0, w: 0 }; a.e++; dmap.set(e.line, a); } });
    (MW.S.diags.warnings || []).forEach((e) => { if (e.line) { const a = dmap.get(e.line) || { e: 0, w: 0 }; a.w++; dmap.set(e.line, a); } });
    const hl=$('#codeHighlight'),gutter=$('#codeGutter');
    const same=hl.childElementCount===lines.length&&gutter.childElementCount===lines.length&&paintedCode.length===lines.length;
    const mark=locateMark;
    const followLine = codeFollowActive() ? codeFollowLine : 0;
    let h='',g='';
    lines.forEach((line,i)=>{
      const n=i+1,d=dmap.get(n),base=d?.e?'err':d?.w?'warn':'';
      const hit=!!mark&&n>=mark.from&&n<=mark.to;
      const playing=!!followLine&&n===followLine;
      const cls=(base+(hit?' locate':'')+(playing?' follow':'')).trim();
      const old=paintedCode[i];
      if(same&&old?.line===line&&old.cls===cls)return;
      const name=[base?base+'line':'',hit?'locate':'',playing?'follow':''].filter(Boolean).join(' ');
      if(same){
        const el=hl.children[i];
        if(old?.line!==line)el.innerHTML=tokenize(line);
        el.className=name;gutter.children[i].className=('ln '+cls).trim();
      }else{
        h+=`<span class="${name}">${tokenize(line)}</span>\n`;
        g+=`<div class="ln ${cls}" data-line="${n}" title="双击跳到第 ${n} 行台词">${n}</div>`;
      }
      paintedCode[i]={line,cls};
    });
    paintedCode.length=lines.length;
    if(!same){hl.innerHTML=h;gutter.innerHTML=g;}
  }

  function tokenize(line) {
    const re = /(\{[^}]*\}|<[^<>]*>|〈[^〈〉]*〉|\[[^\]]*\]|\\(?:S|D|Z|W|NW)\[[^\]]*\]|\\WS|#.*$)/g;
    let out = '', last = 0, m;
    while ((m = re.exec(line))) {
      out += esc(line.slice(last, m.index));
      const t = m[0];
      const cls = t.startsWith('#') ? 'c' : (t.startsWith('<') || t.startsWith('〈')) ? 'cmd' : t.startsWith('{') ? 's' : 'k';
      out += `<span class="${cls}">${esc(t)}</span>`;
      last = re.lastIndex;
    }
    out += esc(line.slice(last));
    return out || ' ';
  }

  function syncCodeScroll() {
    const ta = $('#codeInput');
    if (!ta) return;
    $('#codeHighlight').scrollTop = ta.scrollTop;
    $('#codeHighlight').scrollLeft = ta.scrollLeft;
    $('#codeGutter').scrollTop = ta.scrollTop;
    paintLocateBand();
    paintCodeFollowBand();
  }

  /** 源码里「定位剧本位置」的整句底色：一整条横贯的色带，跟着源码一起滚动 */
  function paintLocateBand() {
    const band = $('#codeLocateBand'), hl = $('#codeHighlight');
    if (!band || !hl) return;
    const mark = locateMark;
    if (!mark || MW.S.ui.dock !== 'code') { band.hidden = true; return; }
    const style = getComputedStyle(hl);
    const lh = parseFloat(style.lineHeight) || 21;
    const padTop = parseFloat(style.paddingTop) || 0;
    band.hidden = false;
    band.style.height = `${Math.max(1, mark.to - mark.from + 1) * lh}px`;
    band.style.transform = `translateY(${padTop + (mark.from - 1) * lh - hl.scrollTop}px)`;
  }

  /* ---------------- 源码视图跟随播放（专业模式） ----------------
   * 播放时当前正在读的剧本行跟着播放头高亮、自动滚动到视口约三分之一处，
   * 并在行底画进度条；顶部【剧本跟随播放】关掉即停止跟随，方便自由修改别的行。 */
  function codeFollowActive() {
    return !!(MW.S.mode === 'pro' && MW.S.ui.dock === 'code' && MW.S.playing && followEnabled() && !MW.S.ui.previewDoc);
  }
  function playingSeg() {
    if (!MW.S.tl || !MW.segAt) return null;
    const t = Number(MW.S.time) || 0;
    const seg = MW.segAt(t);
    return seg && seg.frames > 0 && t >= seg.start && t < seg.start + seg.frames ? seg : null;
  }
  function paintCodeFollow(forceScroll = false) {
    const ta = $('#codeInput');
    if (!ta) return;
    if (!codeFollowActive()) {
      if (codeFollowLine) { codeFollowLine = 0; paintCode(); }
      paintCodeFollowBand();
      return;
    }
    const seg = playingSeg();
    const line = seg ? seg.line : 0;
    const changed = line !== codeFollowLine;
    if (changed) {
      codeFollowLine = line;
      paintCode();
    }
    if (line && (changed || forceScroll)) revealCodeFollow(line);
    else syncCodeScroll();
    const pct = line && seg ? clamp((Number(MW.S.time) - seg.start) / Math.max(1, seg.frames), 0, 1) * 100 : 0;
    paintCodeFollowBand(pct);
  }
  function revealCodeFollow(line) {
    const ta = $('#codeInput');
    if (!ta || !line) return;
    const style = getComputedStyle(ta);
    const lh = parseFloat(style.lineHeight) || 21;
    const padTop = parseFloat(style.paddingTop) || 0;
    const top = padTop + (line - 1) * lh, bottom = top + lh;
    const view = ta.clientHeight, cur = ta.scrollTop;
    if (view > 0 && (top < cur + view * 0.08 || bottom > cur + view * 0.78)) {
      ta.scrollTop = clamp(top - view * 0.35, 0, Math.max(0, ta.scrollHeight - view));
    }
    syncCodeScroll();
  }
  function paintCodeFollowBand(pct) {
    const band = $('#codeFollowBand'), hl = $('#codeHighlight'), ta = $('#codeInput');
    if (!band || !hl || !ta) return;
    if (!codeFollowActive() || !codeFollowLine) { band.hidden = true; return; }
    const lines = ta.value.split('\n').length;
    if (codeFollowLine > lines) { band.hidden = true; return; }
    const style = getComputedStyle(hl);
    const lh = parseFloat(style.lineHeight) || 21;
    const padTop = parseFloat(style.paddingTop) || 0;
    band.hidden = false;
    band.style.height = lh + 'px';
    band.style.transform = `translateY(${padTop + (codeFollowLine - 1) * lh - hl.scrollTop}px)`;
    const fill = band.firstElementChild;
    if (fill && pct != null) fill.style.width = clamp(pct, 0, 100).toFixed(2) + '%';
  }

  function markSelected() {
    if(page)page.selected=MW.S.selection.line;
    const line = MW.S.selection.line;
    $$('#scriptList .srow').forEach((el) => el.classList.toggle('selected', Number(el.dataset.line) === line));
    paintFollow();
  }

  /* ---------------- 剧本跟随播放（专业模式） ---------------- */
  function followEnabled() { return MW.FollowPlay?.on !== false; }
  function syncFollowBtn() {
    const btn = $('#scriptFollowBtn'); if (!btn) return;
    const on = followEnabled();
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('active', on);
    btn.title = on
      ? '剧本卡片跟着播放位置自动滚动；点一下可关闭，方便自由滚动修改'
      : '已关闭剧本跟随播放；点一下重新开启，播放时卡片会跟着推进';
  }
  function paintFollow() {
    const line = MW.S.playing && followEnabled() ? followLineNo : 0;
    $$('#scriptList .srow').forEach(el => el.classList.toggle('follow-current', !!line && Number(el.dataset.line) === line));
  }
  // 播放推进时把当前台词卡稳定托在视口约三分之一处，像提词器一样逐句滚动；编辑中/筛选不到就跳过。
  function followToLine(line) {
    line = Number(line) || 0;
    if (!line || !page || editing || !followEnabled() || !MW.S.playing || MW.S.mode !== 'pro' || MW.S.ui.dock !== 'script') return;
    if (!page.rows.some(r => r.line === line)) return;
    followLineNo = line;
    drawPage(line);
    const list = $('#scriptList');
    if (!list || !list.clientHeight) { paintFollow(); return; }
    const row = list.querySelector(`.srow[data-line="${line}"]`);
    if (row) {
      const r = row.getBoundingClientRect(), v = list.getBoundingClientRect();
      const target = list.scrollTop + (r.top - v.top) - Math.max(0, (v.height - r.height) * 0.32);
      list.scrollTop = clamp(target, 0, Math.max(0, list.scrollHeight - list.clientHeight));
    }
    paintFollow();
  }

  /** 统一定位剧本行：AVG 切到 AVG 自己的源码视图；专业模式切到源码页签；两种模式都把整句高亮。
   *  普通模式打开剧本；其它模式先回专业模式再定位。 */
  async function locateScriptLine(line) {
    const target = Number(line) || (MW.S.selection && MW.S.selection.line) || 0;
    if (!target || !MW.S.doc) return false;
    const mode = MW.S.mode;
    if (mode === 'normal') {
      try { if (window.MWEcho && typeof window.MWEcho.openScript === 'function') await window.MWEcho.openScript(); } catch (e) {}
      MW.selectLine(target, { seek: true });
      const ed = MW._normEditor;
      if (ed && typeof ed.revealLine === 'function') { try { ed.revealLine(target); } catch (e) {} }
      else if (ed && typeof ed.setLine === 'function') { try { ed.setLine(target); ed.input?.focus?.({ preventScroll: true }); } catch (e) {} }
      return true;
    }
    if (mode === 'avg' && MW.AVG && typeof MW.AVG.locateSource === 'function') return MW.AVG.locateSource(target);
    if (mode !== 'pro') {
      try { await MW.setMode('pro'); } catch (e) {}
    }
    if (MW.S.mode !== 'pro') return false;
    try { if (typeof MW.clearFocus === 'function') MW.clearFocus(); } catch (e) {}
    if (MW.Workbench && MW.Workbench.key === 'pro' && typeof MW.Workbench.reveal === 'function') {
      try { MW.Workbench.reveal('lines'); } catch (e) {}
    }
    // 只在真正收起时展开；自由布局下重复调用会重排面板并把列表滚动位置清零。
    const dockEl = document.getElementById('scriptDock');
    if (dockEl && dockEl.classList.contains('collapsed')) {
      try { if (typeof MW.setDockCollapsed === 'function') MW.setDockCollapsed(false); } catch (e) {}
    }
    if (MW.S.ui && (MW.S.ui.search || MW.S.ui.filterIssues)) {
      MW.S.ui.search = '';
      MW.S.ui.filterIssues = false;
      const search = $('#scriptSearch'); if (search) search.value = '';
      const filter = $('#filterToggle'); if (filter) filter.classList.remove('active');
    }
    MW.selectLine(target, { seek: true });
    // 直接落到源码：整句（这一行 + 归它的演出行）高亮，看得见它在剧本里的位置
    locateMark = MW.ScriptCard.sentenceRange(target);
    if (MW.S.ui.dock !== 'code') setMode('code');
    else paintCode();
    revealCode(locateMark);
    return true;
  }
  MW.locateScriptLine = locateScriptLine;

  /** 「定位剧本位置」要高亮的整句范围（源码视图）；改源码或切回卡片视图就清掉 */
  let locateMark = null;
  /** 把源码滚到能看见这一句：已经在视野里就不动，不打断用户自己的滚动 */
  function revealCode(mark) {
    const ta = $('#codeInput');
    if (!ta || !mark) return;
    const from = Number(Array.isArray(mark) ? mark[0] : mark.from) || 0;
    const to = Number(Array.isArray(mark) ? mark[1] : mark.to) || from;
    if (!from) return;
    const style = getComputedStyle(ta);
    const lh = parseFloat(style.lineHeight) || 21;
    const padTop = parseFloat(style.paddingTop) || 0;
    const top = padTop + (from - 1) * lh, bottom = padTop + to * lh;
    const view = ta.clientHeight, cur = ta.scrollTop;
    if (top >= cur && bottom <= cur + view) { syncCodeScroll(); return; }
    ta.scrollTop = clamp(top - view * 0.35, 0, Math.max(0, ta.scrollHeight - view));
    syncCodeScroll();
  }
  MW.EditorLocate = { reveal: revealCode,
    get range() { return locateMark; },
    /** 给源码视图换了一篇剧本后重新套用高亮（行号可能变了） */
    refresh() { if (locateMark) { paintCode(); revealCode(locateMark); } } };

  function revealLine(line){
    drawPage(line);
    const list=$('#scriptList'),row=list.querySelector(`.srow[data-line="${line}"]`);
    if(!row||!list.clientHeight)return;
    const r=row.getBoundingClientRect(),v=list.getBoundingClientRect();
    if(r.top<v.top)list.scrollTop+=r.top-v.top;
    else if(r.bottom>v.bottom)list.scrollTop+=Math.min(r.top-v.top,r.bottom-v.bottom);
  }
  MW.Editor = {
    init, render, setMode,
    locateLine: locateScriptLine,
    scrollToLine: revealLine,
    get mode() { return MW.S.ui.dock; },
  };
})();