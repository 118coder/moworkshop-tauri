/* 摸工坊 · AVG 剧本工作台（第四模式）
 * 数据全部来自 MW.S.doc / MW.S.tl.segments / MW.S.episodes；
 * 每一张卡片卡都绑定一条真实剧本行，选中时复用 MW.selectLine() 的舞台预览与声音。
 */
(function () {
  'use strict';
  const MW = window.MW;
  if (!MW) return;
  const { $, $$, esc, clamp, debounce, fmtTime } = MW;
  const S = MW.S;

  /* ---------------- 常量 ---------------- */
  const EMPTY = {
    chapter: '还没有剧本。在剧本里写一行 #s 剧本名，或先导入一本剧本。',
    fragment: '这个剧本还没有片段。场景切换（<background>）会自动分出新的片段。',
    block: '没有可编辑的卡片。写一句台词，或点「插入卡片」。',
    unselected: '未选中卡片 · 点一张卡片开始编辑，检查结果与舞台预览会同步过来。',
    preview: '预览未就绪：先选中一个有画面的卡片，右侧会复用舞台画面。',
    perf: '还没有演出轨道。给镜头 / 特效写一行指令，演出轨就会出现。',
    search: '没有匹配的剧本、片段或卡片。换个关键词试试。',
    reference: '引用来源：本卡片没有引用素材。插入 <background> / 语音后这里会显示出处。',
    resource: '持续资源：本段没有持续播放的 BGM 或效果音。',
    console: '调试控制台还没有日志。进入调试后，选一句台词即可看到变量与资源快照。',
  };
  const VIEWS = [
    { id: 'card', name: '卡片' }, { id: 'text', name: '源码' }, { id: 'json', name: 'JSON' },
  ];
  /** 菜单里默认用的角色名：取角色表里第一个非 KP 的 */
  function firstCast() {
    const t = String((window.MW.S.doc && window.MW.S.doc.chars) || '');
    for (const row of t.split(/\r?\n/).slice(1)) {
      const n = row.split(/\t/)[0].trim();
      if (n && n !== 'KP') return n;
    }
    return '角色名';
  }
  const KIND_LABEL = MW.ScriptCard.KIND_LABEL;

  /* ---------------- 状态 ---------------- */
  function freshState() {
    let view = 'card', layout = 'advanced';
    try {
      const v = localStorage.getItem('mw.avgView'); if (VIEWS.some((x) => x.id === v)) view = v;
      const l = localStorage.getItem('mw.avgLayout'); if (l === 'basic' || l === 'advanced') layout = l;
    } catch (e) {}
    return {
      chapterId: '', fragmentId: '', openTabs: [], activeTabId: '', selected: [], anchor: 0,
      view, layout, debug: false, perfFullscreen: false,
      preview: { frame: 0, blockId: '', playing: false, inherit: true, zoom: 1 },
      restoredFragment: false,
    };
  }
  if (!S.avg) S.avg = freshState();
  const A = S.avg;
  MW.on('project',()=>{
    // 切工程时旧的检查器/正文输入框会被换掉：先失焦，避免 isTypingInAvg 把新工程渲染挡住。
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('#avgStudio') && ae.blur) ae.blur();
    paintedBlocks=[];cancelAnimationFrame(renderRAF);renderRAF=0;searchText='';continuous=null;
    cardView=null;revealBlock=false;clipboard=[];clipboardProps=null;disabledChapters.clear();Object.assign(A,freshState());
  });

  let root, treeEl, blocksEl, previewEl, inspectorEl;
  let chapters = [], fragments = [], blocks = [];
  let explicitChapters = false;
  let disabledChapters = new Set();
  let treeCollapsed = false;
  let searchText = '';
  let insertMenu = null, clipboard = [], clipboardProps = null;
  let lastSelectWasSelected = null;
  let continuous = null;
  let renderRAF = 0, paintedBlocks=[];
  let built = false, cardView=null, revealBlock=false;
  let followLineNo = 0, pendingFollow = 0, previewRange = null, avgProgressLine = 0;
  // 「定位剧本位置」在 AVG 源码视图里高亮的整句；剧本一改就作废
  let locateMark = null, locateDoc = null;
  function locateHit(line) {
    if (!locateMark) return false;
    if (locateDoc !== (S.doc && S.doc.rgl)) { locateMark = null; return false; }
    return line >= locateMark.from && line <= locateMark.to;
  }
  // 只滚动目标所在的窗格。浏览器 scrollIntoView 还会带动外层工作区。
  function revealIn(box,row,horizontal=false){
    if(!row||!box)return;
    const a=box.getBoundingClientRect(),b=row.getBoundingClientRect();
    if(horizontal)box.scrollLeft+=b.left<a.left?b.left-a.left:Math.max(0,b.right-a.right);
    else if(b.bottom<=a.top||b.top>=a.bottom)box.scrollTop+=b.top-a.top-Math.max(0,(a.height-b.height)*.35);
    else if(b.height<=a.height)box.scrollTop+=b.top<a.top?b.top-a.top:Math.max(0,b.bottom-a.bottom);
  }
  try {
    disabledChapters = new Set(JSON.parse(localStorage.getItem('mw.avgDisabled') || '[]'));
    treeCollapsed = localStorage.getItem('mw.avgTreeCollapsed') === '1';
  } catch (e) {}

  /* ---------------- 模型：真实剧本 → 剧本 / 片段 / 卡片 ---------------- */
  function buildModel() {
    const rgl = ((S.doc && S.doc.rgl) || '').split('\n');
    const times = (S.tl && S.tl.stmts) || [];
    const segs = rgl.map((raw, i) => ({ ...times[i], raw, line:i+1, kind:MW.parseLine(raw).type })).filter(s=>!/^\s*[<〈]AVG分段[>〉](?:[:：].*)?\s*$/i.test(s.raw)&&!/^\s*#\s*(?:机位:|mw-(?:pos:|track:|dialog:|fragment\b))/i.test(s.raw));
    const ep = (MW.currentEpisode && MW.currentEpisode()) || (S.source && S.source.episode) || (S.localBundle && S.localBundle.episode) || (S.doc && S.doc.meta && S.doc.meta.name) || '当前工程';

    // 剧本：优先剧本里的 #s 行，其次 timeline.chapters，最后退化成单个剧本（用 episodes 命名）
    chapters = [];
    explicitChapters = false;
    rgl.forEach((line, i) => {
      const p = MW.parseLine(line);
      if (p.type === 'comment' && p.chapter) {
        const id = 'ch-' + (i + 1);
        explicitChapters = true;
        chapters.push({ id, line: i + 1, start: i + 1, end: rgl.length, title: p.title || `剧本 ${chapters.length + 1}`, episode: ep, disabled: disabledChapters.has(id) });
      }
    });
    if (chapters.length && chapters[0].start>1) chapters[0].start=1;
    if (chapters.length) chapters.forEach((c, i) => { if (i < chapters.length - 1) c.end = chapters[i + 1].line - 1; });
    else {
      const tcs = (S.tl && S.tl.chapters) || [];
      if (tcs.length) chapters = tcs.map((c, i) => ({ id: 'ch-' + (i + 1), line: c.line || 1, start: i ? c.line || 1 : 1, end: tcs[i+1] ? tcs[i+1].line-1 : rgl.length, title: c.title || `剧本 ${i + 1}`, episode: ep, disabled: false }));
      else chapters = [{ id: 'ch-current', line: 1, start: 1, end: rgl.length, title: ep, episode: ep, disabled: false }];
    }

    // #s 保留为上级剧本。每次切背景都新起一段，不按字数或行数切分。
    // 拖入转场后会在两句之间重铺当前背景（<fx:trans.*> + 同景 <background>）；
    // 同景重铺不是新场景，留在当前片段里，避免把后面的卡片切走、让刚插入的转场看起来跑到段尾。
    // 连续分段标记和紧随其后的背景合并，手动标题优先；开头的注释随首段。
    fragments = [];
    for (const ch of chapters) {
      let start=ch.start, title='', count=0, content=false, manual=false, lastBg='';
      const push=end=>{
        count++;
        fragments.push({id:`fr-${ch.id}-${start}`,chapterId:ch.id,
          title:title || (count===1?'开场':`片段 ${count}`),start,end});
      };
      for(let n=ch.start;n<=ch.end;n++){
        const raw=(rgl[n-1]||'').trim();
        if(!raw)continue;
        const line=/^[〈<＜《]/.test(raw)?MW.CommandZh.read(raw):raw;
        const marker=line.match(/^#\s*mw-fragment(?:\s+(.*))?$/i);
        const scene=/^<background>(?:<[^>]*>)?:/i.test(line);
        const sceneTarget=scene?String(MW.parseLine(line).target||'').trim().toLowerCase():'';
        const sameScene=!!scene && content && !!sceneTarget && sceneTarget===lastBg;
        if(marker || (scene && !sameScene)){
          if(content){push(n-1);start=n;title='';manual=false;content=false;lastBg='';}
          if(marker){manual=true;title=marker[1]||title;continue;}
          if(!manual || !title)title=String(MW.AvgTools.sceneTitle(MW.parseLine(line).target)||'场景').slice(0,24);
          lastBg=sceneTarget;
        } else if(sameScene){
          lastBg=sceneTarget;
          content=true;
        }
        if(!scene && !line.startsWith('#'))content=true;
      }
      if(content || !count)push(ch.end);
      else fragments.at(-1).end=ch.end;
    }
    // 重新分段后清理失效的标签页，避免仍在查看一段不存在的旧片段。
    const entries=new Map([...chapters,...fragments].map(f=>[f.id,f]));
    A.openTabs=A.openTabs.filter(tab=>entries.has(tab.id));
    for(const tab of A.openTabs)tab.title=entries.get(tab.id).title;
    if(!entries.has(A.activeTabId))A.activeTabId='';
    if(!entries.has(A.fragmentId))A.fragmentId='';

    // 卡片：一条真实 segment = 一张卡，种类 / 标题 / 角色统一走 MW.ScriptCard
    blocks = segs.map((seg) => {
      const raw = String(seg.raw || '');
      const p = MW.parseLine(raw);
      const m = MW.ScriptCard.model({ line: seg.line, raw, parsed: p, seg, ov: MW.getOv(seg.line), label: seg.label || '' });
      const ch = chapters.find((c) => seg.line >= c.start && seg.line <= c.end) || chapters[0];
      const fr = fragments.find((f) => f.chapterId === (ch && ch.id) && seg.line >= f.start && seg.line <= f.end);
      return {
        id: 'blk-' + seg.line, line: seg.line,
        kind: m.kind, kindLabel: m.kindLabel, title: m.title,
        speaker: m.speaker, speakerLabel: m.speakerLabel, speakers: m.speakers, names: m.names,
        text: m.text, arg: m.arg, icon: m.icon, raw,
        start: seg.start || 0, frames: seg.frames || 0, note: seg.note || '',
        chapterId: ch ? ch.id : '', fragmentId: fr ? fr.id : '', parsed: p, model: m,
      };
    });
  }

  function chapterOf(id) { return chapters.find((c) => c.id === id) || null; }
  function fragmentOf(id) { return fragments.find((f) => f.id === id) || null; }
  function blockOf(id) { return blocks.find((b) => b.id === id) || null; }
  function blockByLine(line) { return blocks.find((b) => b.line === line) || null; }
  function blockSearchText(b) {
    const names = Array.isArray(b.names) ? b.names : [];
    return [b.title, b.speakerLabel || '', b.speaker || '', ...names, ...names.map((n) => MW.AvgTools.initials(n)),
      MW.CommandZh.chinese(b.raw), b.raw, fragmentOf(b.fragmentId)?.title || '', chapterOf(b.chapterId)?.title || ''].join(' ');
  }
  function visibleBlocks() {
    const tab = A.openTabs.find((t) => t.id === A.activeTabId);
    let list = blocks;
    if(searchText) return blocks.filter(b=>blockSearchText(b).toLowerCase().includes(searchText.toLowerCase()));
    if (tab && tab.kind === 'fragment') list = list.filter((b) => b.fragmentId === tab.id);
    else if (tab && tab.kind === 'chapter') list = list.filter((b) => b.chapterId === tab.id);
    else if (A.fragmentId) list = list.filter((b) => b.fragmentId === A.fragmentId);
    return list.filter((b) => !(chapterOf(b.chapterId) || {}).disabled);
  }

  /* ---------------- 渲染入口 ---------------- */
  function render() {
    if (!root) return;
    root.style.display = S.mode === 'avg' ? '' : 'none';
    document.body.dataset.avgView = A.perfFullscreen ? 'perf' : A.debug ? 'debug' : 'script';
    document.body.dataset.avgLayout = A.layout;
    if (S.mode !== 'avg') return;
    // 合帧期间用户可能已经点进正文，不能再拆掉正在输入的控件。
    const typing=isTypingInAvg();
    if (A.debug) renderDebugPanes(); else if(!typing){ renderTree(); renderTabs(); }
    if(!typing)renderInspector();
    renderPreviewChrome(); updatePreviewTime();
    updateDebugChrome();
  }
  const renderSoon = () => { if (renderRAF) return; renderRAF = requestAnimationFrame(() => { renderRAF = 0; render(); }); };

  function isTypingInAvg() {
    const el = document.activeElement;
    return !!(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) && el.closest && el.closest('#avgStudio'));
  }

  /* ---------------- 试播（右侧预览，只播当前选择的本段） ---------------- */
  function blockInActiveTab(b) { return playback.blockInActiveTab(b); }
  function activeSegmentRange() { return playback.activeSegmentRange(); }
  /** 多选卡片的连续播放范围：从第一张选中卡到最后一帧选中卡；用于“仅播放所选”。 */
  function selectedSegmentRange() { return playback.selectedSegmentRange(); }
  /** 有选中卡片时，试播从选中的第一张卡开始，仍播到当前本段结尾。 */
  function selectionStartRange(base) { return playback.selectionStartRange(base); }
  function previewIsOn() { return playback.previewIsOn(); }
  function syncPreviewPlayBtn() {
    const btn = blocksEl?.querySelector('#avgPreviewPlay');
    const barBtn = previewEl?.querySelector('#avgPreviewBarPlay');
    const playing = previewIsOn();
    if (btn) {
      btn.innerHTML = `${MW.Atelier.svg(playing ? 'pause' : 'play')}${playing ? '暂停试播' : '试播'}`;
      btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
      btn.title = playing ? '暂停右侧画面试播（当前本段）' : '在右侧画面试播当前本段';
    }
    if (barBtn) {
      barBtn.innerHTML = MW.Atelier.svg(playing ? 'pause' : 'play');
      barBtn.setAttribute('aria-pressed', playing ? 'true' : 'false');
      barBtn.setAttribute('aria-label', playing ? '暂停试播' : '试播当前本段');
      barBtn.title = playing ? '暂停试播' : '试播当前本段';
    }
    const st = previewEl?.querySelector('#avgSyncStatus');
    if (st && !A.debug) st.textContent = playing ? '试播中' : '预览就绪';
  }
  function startPreviewPlayback(rangeOverride = null) {
    if (A.debug) setDebug(false);
    if (A.perfFullscreen) setPerf(false);
    const base = rangeOverride || activeSegmentRange();
    const range = rangeOverride ? base : selectionStartRange(base);
    if (!range) return MW.toast('当前本段没有可播放的画面', 'warn');
    previewRange = range;
    A.preview.playing = true;
    S.time = clamp(range.from, 0, Math.max(0, (S.tl?.totalFrames || 1) - 1));
    MW.Stage?.invalidate?.();
    MW.Stage?.draw?.(S.time);
    MW.play();
    syncPreviewPlayBtn();
    paintAvgFollow();
  }
  function playSelected() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    const range = selectedSegmentRange();
    if (!range) return MW.toast('选中的卡片没有可播放的画面', 'warn');
    startPreviewPlayback(range);
  }
  function togglePreviewPlayback() { return playback.togglePreviewPlayback(); }

  /* ---------------- 剧本跟随播放（AVG 卡片） ---------------- */
  function followEnabled() { return MW.FollowPlay?.on !== false; }
  function avgFollowReady() {
    // 正在按钮/输入框里（例如从卡片正文或检查器点开播放）也照常跟随，不因为焦点位置停住。
    return S.mode==='avg' && followEnabled() && MW.S.playing && !A.debug && !A.perfFullscreen &&
      !searchText && (A.view==='card'||A.view==='text');
  }
  function followBtnHTML() {
    const on = followEnabled();
    return `<button id="avgFollowBtn" class="follow-play" data-follow-play aria-pressed="${on}" title="${on ? '剧本卡片跟着播放位置自动滚动；点一下可关闭，方便自由滚动修改' : '已关闭剧本跟随播放；点一下重新开启，播放时卡片会跟着推进'}">剧本跟随播放</button>`;
  }
  function syncAvgFollowBtn() {
    const btn = blocksEl && blocksEl.querySelector('#avgFollowBtn'); if (!btn) return;
    const on = followEnabled();
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('active', on);
    btn.title = on
      ? '剧本卡片跟着播放位置自动滚动；点一下可关闭，方便自由滚动修改'
      : '已关闭剧本跟随播放；点一下重新开启，播放时卡片会跟着推进';
  }
  function paintAvgFollow() {
    const line = MW.S.playing && followEnabled() && S.mode==='avg' && !A.debug && !A.perfFullscreen ? followLineNo : 0;
    $$('[data-blk]', blocksEl).forEach(el => el.classList.toggle('follow-current', !!line && Number(el.dataset.line) === line));
  }
  function scrollFollowAvg(list, row) {
    if (!list || !row || !list.clientHeight) return;
    const a = list.getBoundingClientRect(), b = row.getBoundingClientRect();
    const target = list.scrollTop + (b.top - a.top) - Math.max(0, (a.height - b.height) * 0.32);
    list.scrollTop = Math.max(0, Math.min(list.scrollHeight - list.clientHeight, target));
  }
  /** AVG 卡片视图与源码视图当前播放行底部的细进度条（播放时始终显示进度，自动滚动与聚焦高亮仍由跟随开关控制）。 */
  function paintAvgProgress() {
    const list = blocksEl && $('.avg-block-list', blocksEl);
    if (!list) return;
    let seg = null;
    if ((A.view === 'card' || A.view === 'text') && S.playing && !A.debug && !A.perfFullscreen) {
      const t = Number(S.time) || 0;
      const hit = MW.segAt ? MW.segAt(t) : null;
      seg = hit && hit.frames > 0 && t >= hit.start && t < hit.start + hit.frames ? hit : null;
    }
    const line = seg ? seg.line : 0;
    if (line !== avgProgressLine) avgProgressLine = line;
    const rowSel = A.view === 'text' ? '.avg-blk-text' : '.avg-blk';
    const activeRow = line ? list.querySelector(`${rowSel}[data-line="${line}"]`) : null;
    const bar = activeRow && activeRow.querySelector('.blk-progress');
    for (const el of list.querySelectorAll('.blk-progress')) el.hidden = el !== bar;
    for (const el of list.querySelectorAll('.playing-now')) el.classList.remove('playing-now');
    if (activeRow) activeRow.classList.add('playing-now');
    if (bar && seg) {
      const pct = clamp((Number(S.time) - seg.start) / Math.max(1, seg.frames), 0, 1) * 100;
      const fill = bar.firstElementChild;
      if (fill) fill.style.width = pct.toFixed(2) + '%';
    }
  }
  function followPlayback(line) {
    line = Number(line) || 0;
    if (!line || !avgFollowReady()) return;
    followLineNo = line;
    const b = blockByLine(line);
    // 只跟随当前选择的本段：不自动切换页签，播放到别的片段时不抢视图。
    if (!b || !blockInActiveTab(b) || (chapterOf(b.chapterId) || {}).disabled) { paintAvgFollow(); return; }
    const list = $('.avg-block-list', blocksEl);
    const row = list && list.querySelector(`[data-blk="${b.id}"]`);
    if (!row) { paintAvgFollow(); return; }
    pendingFollow = 0;
    scrollFollowAvg(list, row);
    paintAvgFollow();
  }

  function renderTabs() {
    const old=$('.avg-block-list',blocksEl), strip=$('.avg-tabs',blocksEl);
    const key=JSON.stringify([A.activeTabId,searchText]), same=cardView===key;
    const y=old?.scrollTop||0,x=old?.scrollLeft||0,left=strip?.scrollLeft||0;
    // 用视口顶端的真实卡片作锚点，兼容变高的卡片、切视图与上方插入指令。
    const rect=old?.getBoundingClientRect();
    let anchor=null,offset=null,target;
    if(same&&rect?.height&&y>0){
      // 弹窗和卡片间距都可能挡住命中测试。用二分找首张可见卡片。
      const rows=old.children;let lo=0,hi=rows.length;
      while(lo<hi){const mid=(lo+hi)>>>1;if(rows[mid].getBoundingClientRect().bottom<=rect.top+4)lo=mid+1;else hi=mid;}
      anchor=rows[lo];
      if(anchor?.dataset.blk){
        const index=paintedBlocks.findIndex(b=>b.id===anchor.dataset.blk);
        target=blocks[MW.rowAnchor(paintedBlocks,blocks,index)]?.id;
        offset=anchor.getBoundingClientRect().top-rect.top;
      }
    }
    const tabs = A.openTabs.length ? A.openTabs.map((t) => `<div class="avg-tab ${A.activeTabId === t.id ? 'active' : ''}" data-tab="${esc(t.id)}" role="tab" aria-selected="${A.activeTabId === t.id}" tabindex="0">
        <span data-open="${esc(t.id)}">${esc(t.title)}</span><button class="avg-tab-x" data-close="${esc(t.id)}" aria-label="关闭页签">×</button></div>`).join('')
      : (MW.UIState ? MW.UIState.emptyHTML({ className: 'avg-empty', icon: 'book-open-text', title: '点左侧剧本 / 片段打开页签' }) : `<div class="avg-empty" style="padding:6px">点左侧剧本 / 片段打开页签</div>`);
    blocksEl.innerHTML = `<div class="avg-toolbar">
        <div class="avg-viewseg" role="group" aria-label="卡片视图">${VIEWS.slice(0,2).map((v) => `<button data-view="${v.id}" class="${A.view === v.id ? 'active' : ''}" aria-pressed="${A.view === v.id}">${v.name}</button>`).join('')}</div>
        ${followBtnHTML()}
        <span class="sp"></span>
        ${continuous ? '<button data-avg-act="cont-exit">结束连写</button>' : '<button id="swCompose" title="选择人物，一次写多句">写对白</button>'}
        <button data-avg-act="insert" data-avg-write="1" title="Tab · 插入卡片">＋ 插入</button>
        <button id="avgPreviewPlay" data-avg-act="preview" aria-pressed="false" title="在右侧画面试播当前本段">${MW.Atelier.svg('play')}试播</button>
        <details id="swMore"><summary aria-label="更多视图与快捷键">${MW.Atelier.svg('more')}</summary><div>
          <div class="avg-more-note">线性视频剧本（非游戏引擎）</div>
          ${VIEWS.slice(2).map(v=>`<button data-view="${v.id}" aria-pressed="${A.view===v.id}">${v.name} 预览</button>`).join('')}
          <button data-avg-act="layout" title="Alt+L 切换布局">${A.layout === 'advanced' ? '切到基础布局' : '切到高级布局'}</button>
          <button data-sw-dialog title="为这个工程设计对白样式">${MW.Atelier.svg('bubble')}对话框设计</button>
          <button data-avg-act="help">快捷键</button></div></details>
      </div>
      <div class="avg-tabs" role="tablist" aria-label="打开的剧本">${tabs}${['card','text'].includes(A.view)?MW.AvgTools.strip():''}</div>
      <div class="avg-block-list" role="listbox" aria-label="卡片列表" tabindex="0">${blocksHTML()}</div>`;
    MW.AvgTools.cards();
    const list=$('.avg-block-list',blocksEl), tabsBox=$('.avg-tabs',blocksEl);
    tabsBox.scrollLeft=left;
    if(!same)revealIn(tabsBox,$('.avg-tab.active',tabsBox),true);
    if(same){
      list.scrollLeft=x;list.scrollTop=y;
      const row=target&&list.querySelector(`[data-blk="${target}"]`);
      if(row)list.scrollTop+=row.getBoundingClientRect().top-list.getBoundingClientRect().top-offset;
    }
    if(revealBlock||(!same&&!searchText))revealIn(list,$('[data-blk].selected',list));
    if(pendingFollow&&avgFollowReady()){
      const fr=list.querySelector(`[data-blk="${pendingFollow}"]`);
      if(fr)scrollFollowAvg(list,fr);
    }
    pendingFollow=0;
    if(avgFollowReady()&&followLineNo){
      const b=blockByLine(followLineNo), fr=b&&list.querySelector(`[data-blk="${b.id}"]`);
      if(fr)scrollFollowAvg(list,fr);
    }
    paintedBlocks=blocks;cardView=key;revealBlock=false;
    syncAvgFollowBtn();
    syncPreviewPlayBtn();
    paintAvgFollow();
    paintAvgProgress();
  }

  /* ---------------- 中栏：卡片四视图 ---------------- */
  function blocksHTML() {
    const list = visibleBlocks();
    if (!list.length) return MW.UIState ? MW.UIState.emptyHTML({ className: 'avg-empty', icon: 'gallery-horizontal-end', title: searchText ? EMPTY.search : EMPTY.block, hint: searchText ? '清空搜索或换个关键词。' : '双击左侧片段或点「新建片段」。', actions: searchText ? [{ html: '<button type="button" class="btn sm" data-avg-act="search-clear">清空搜索</button>' }] : [] }) : `<div class="avg-empty">${searchText ? esc(EMPTY.search) : esc(EMPTY.block)}</div>`;
    if (A.view === 'renpy') return renpyHTML(list);
    if (A.view === 'json') return jsonHTML(list);
    return list.map((b, i) => {
      const sel = A.selected.includes(b.id);
      // 连续对话相邻卡：与上一张同为对白且说话人 / 完整角色名都相同 → 标记 cont-next（CSS 收窄间距+隐藏重复标签）
      const prev = i > 0 ? list[i - 1] : null;
      const contNext = A.view === 'card' && prev && prev.kind === b.kind
        && b.kind === 'dialog' && prev.speaker && prev.speaker === b.speaker && prev.title === b.title ? 'cont-next' : '';
      if (A.view === 'text') {
        // 源码视图就是对应剧本的 RGL 原文：左侧行号仅双击跳转台词（避免单击误触）并锁定滚动与色块高亮。
        return `<div class="avg-blk-text ${sel ? 'selected' : ''}${locateHit(b.line) ? ' locate' : ''}" data-blk="${esc(b.id)}" data-line="${b.line}" tabindex="0" role="option" aria-selected="${sel}">
          <span class="bt-ln" data-avg-ln="${b.line}" title="双击跳到第 ${b.line} 行台词">${b.line}</span>
          <span class="bt-kind">${esc(KIND_LABEL[b.kind] || b.kind)}</span>
          <input class="bt-input bt-raw" data-avg-raw="${b.line}" value="${esc(MW.CommandZh.show(b.raw))}" aria-label="第 ${b.line} 行剧本源码" title="第 ${b.line} 行剧本源码：回车或失焦写回剧本" spellcheck="false" ${A.debug ? 'readonly' : ''}>
          <div class="blk-progress" hidden><i></i></div>
        </div>`;
      }
      const header = MW.ScriptCard.headerHTML(b.model || b, {
        time: fmtTime(b.start, S.tl ? S.tl.fps : 30),
      });
      // 小图标 / 正文富文本 / 内联编辑全部走共享 ScriptCard，与专业模式保持一致。
      const lead = MW.ScriptCard.leadHTML(b.model || b);
      const rich = b.kind === 'dialog' || b.kind === 'narration'
        ? MW.ScriptCard.bodyHTML(b.model || b, { cls: 'blk-text blk-rich', title: MW.CommandZh.show(b.raw), editable: !A.debug })
        : '';
      return `<article class="avg-blk mw-card kind-${esc(b.kind)} ${sel ? 'selected' : ''} ${contNext} ${lead ? 'has-lead' : ''}" data-blk="${esc(b.id)}" data-line="${b.line}" tabindex="0" role="option" aria-selected="${sel}">
        ${A.debug ? '' : `<div class="avg-card-actions" role="group" aria-label="卡片操作">
          <button type="button" class="icon-btn" data-avg-card-act="up" data-line="${b.line}" title="上移" aria-label="上移"><svg><use href="#i-arrow-up"/></svg></button>
          <button type="button" class="icon-btn" data-avg-card-act="down" data-line="${b.line}" title="下移" aria-label="下移"><svg><use href="#i-arrow-down"/></svg></button>
          <button type="button" class="icon-btn" data-avg-card-act="more" data-line="${b.line}" title="更多" aria-label="更多"><svg><use href="#i-more"/></svg></button>
        </div>`}
        ${lead}
        ${header}
        <div class="bd">
          ${rich || (!b.raw.trim()
              ? `<input class="blk-blank" data-blank="${b.line}" placeholder="空白旁白 · 输入后生成台词" aria-label="空白卡片旁白" ${A.debug ? 'readonly' : ''}>`
              : b.kind === 'raw'
                ? `<textarea rows="1" class="blk-text blk-raw-edit" data-edit-raw="${b.line}" aria-label="第 ${b.line} 行原文" ${A.debug ? 'readonly' : ''} title="${esc(b.raw)}">${esc(b.raw)}</textarea>`
              : b.parsed?.cmd==='compose'?MW.AvgTools.story(b):`<div class="blk-raw">${esc(MW.CommandZh.show(b.raw))}</div>`)}
          ${MW.AvgTools.meter(b)}
        </div>
        ${b.frames > 0 ? `<div class="ft"><span class="avg-badge">${(b.kind === 'perf' || b.kind === 'fx') && b.frames <= 1 ? '即时' : `${Math.round(b.frames / (S.tl ? S.tl.fps : 30) * 100) / 100}s`}</span>${b.start === A.preview.frame ? ' <span class="avg-badge">播放头</span>' : ''}</div>` : ''}
        <div class="blk-progress" hidden><i></i></div>
      </article>`;
    }).join('');
  }
  /* ---------------- 右栏：检查器 ---------------- */
  function renderInspector() {
    const sel = A.selected.map(blockOf).filter(Boolean);
    if (!sel.length) {
      inspectorEl.innerHTML = `<div class="avg-head"><b>检查器</b></div>${MW.UIState ? MW.UIState.emptyHTML({ className: 'avg-empty', icon: 'mouse-pointer', title: EMPTY.unselected, text: EMPTY.reference }) : `<div class="avg-empty">${esc(EMPTY.unselected)}</div><div class="avg-empty">${esc(EMPTY.reference)}</div>`}`;
      return;
    }
    const one = sel[0];
    const batch = sel.length > 1
      ? `<div class="avg-batch"><span>批量编辑 ${sel.length} 个同类卡片 · 改一项写全部</span><button data-avg-act="play-selected" ${A.debug ? 'disabled title="调试快照中：只读"' : ''} title="只播放所选卡片的首尾范围">预览播放所选 ${sel.length} 张</button></div>`
      : '';
    const field = (label, key, value, opts = {}) => `<div class="avg-field"><label>${esc(label)}</label>
      ${opts.multi ? `<textarea data-prop="${key}" rows="3" ${A.debug ? 'readonly' : ''}>${esc(value)}</textarea>`
        : `<input data-prop="${key}" value="${esc(value)}" ${A.debug ? 'readonly' : ''}>`}</div>`;
    let form = '';
    if (one.parsed?.cmd==='compose') {
      form=`<div class="avg-insp-ops"><b>${esc(one.text)}</b><span>${one.frames} 帧 · ${esc(MW.SceneEngine.describe(one.raw))}</span></div>`;
    } else if (one.kind === 'dialog' || one.kind === 'narration') {
      const who = MW.ScriptCard.speakerField(one.parsed) || one.speakerLabel || one.speaker || '';
      form = field('角色', 'speaker', who) + field('正文', 'text', (one.parsed && one.parsed.text) || '', { multi: true }) + field('登场方式', 'method', MW.CommandZh.method(one.parsed?.method || '')) + field('演出', 'effect', MW.CommandZh.method(one.parsed?.effect || ''));
      if(!A.debug)form+=`<div class="avg-insp-ops"><button data-avg-act="magic">音效魔术与节奏音</button></div>`;
      if (!A.debug && sel.length === 1 && one.kind === 'dialog' && MW.CharStage) form += `<div class="avg-insp-ops"><button data-avg-act="expression">角色表情</button></div>${MW.CharStage.posSectionHTML(one.line)}`;
      if (!A.debug && sel.length === 1 && one.kind === 'dialog') {
        const fadeFrames=Number(MW.getOv(one.line)?.fade?.frames)||0;
        form += `<div class="avg-insp-ops"><label>本句立绘淡入（帧）<input type="number" min="0" max="600" step="1" value="${fadeFrames}" data-avg-fade ${A.debug?'disabled':''}></label><span>仅当前句说话角色</span></div>`;
      }
    } else if (one.kind === 'scene') {
      form = field('目标', 'target', one.text) + field('方式', 'method', MW.CommandZh.method(one.parsed?.method || ''));
    } else {
      form = field('指令', 'raw', MW.CommandZh.show(one.raw), { multi: true });
    }
    inspectorEl.innerHTML = `<div class="avg-head"><b>检查器</b><span class="sp"></span><span class="avg-badge">${sel.length} 选中</span></div>
      ${batch}${form}
      <div class="avg-insp-ops">
        <button data-avg-act="copy-prop" data-avg-write="1" ${A.debug ? 'disabled title="调试快照中：只读"' : ''}>复制属性</button>
        <button data-avg-act="paste-prop" data-avg-write="1" ${!clipboardProps || A.debug ? 'disabled title="' + (A.debug ? '调试快照中：只读' : '先复制属性') + '"' : ''}>粘贴属性</button>
        <button data-avg-act="duplicate" data-avg-write="1" ${A.debug ? 'disabled title="调试快照中：只读"' : ''}>创建副本</button>
      </div>
      ${one.kind==='perf' && (one.parsed?.type==='fx' || /^<(?:perf|at|compose):/i.test(one.raw.trim())) && !A.debug ? '<button data-avg-act="edit-fx" class="btn">在演出台调整参数</button>' : ''}`;
    if(sel.length===1) MW.AvgTools.inspect(one);
  }

  let e_shift = false;
  document.addEventListener('keydown', (e) => { e_shift = e.shiftKey; }, true);
  document.addEventListener('keyup', (e) => { e_shift = e.shiftKey; }, true);

  /* ---------------- 卡片编辑：增删改 / 复制粘贴 / 批量 ---------------- */
  function startTextEditAvg(el, b) {
    if (!el || A.debug || !b) return;
    const raw = MW.getLine(b.line);
    const parts = MW.dialogParts(raw);
    if (!parts) return;
    MW.ScriptCard.inlineEdit(el, {
      line: b.line, raw, text: parts.text, label: '改台词',
      commit: (v) => MW.setLineText(b.line, v, { label: '改台词' }),
      done: () => {
        buildModel();
        A.selected = A.selected.filter((id) => blockOf(id));
        if (!A.selected.length) { const n = blockByLine(b.line); A.selected = n ? [n.id] : []; }
        A.anchor = A.preview.blockId = A.selected[0] || '';
        render();
      },
    });
  }
  const rebuildSoon = debounce(() => { buildModel(); if (!isTypingInAvg()) render(); }, 180);
  /* ---------------- 插入菜单 / 右键菜单 ---------------- */
  function insertGap(afterLine, text, label) {
    closeMenus();
    return MW.insertLine(afterLine, text, label).then(() => {
      MW.AVG.enter();
      MW.selectLine(afterLine + 1, { seek: false });
    });
  }
  function gapContextInfo(x, y) {
    const list = blocksEl.querySelector('.avg-block-list');
    if (!list) return null;
    const cards = [...list.querySelectorAll('[data-blk]')];
    if (!cards.length) {
      const last = blocks.length ? blocks[blocks.length - 1].line : 0;
      return { list, afterLine: last };
    }
    let before = null, after = null;
    for (const el of cards) {
      const r = el.getBoundingClientRect();
      if (y < r.top) { before = el; break; }
      if (y <= r.bottom) {
        if (y < r.top + r.height / 2) before = el; else after = el;
        break;
      }
      after = el;
    }
    const below = before && blockByLine(Number(before.dataset.line));
    const above = after && blockByLine(Number(after.dataset.line));
    const afterLine = below ? below.line - 1 : (above ? above.line : (blocks.length ? blocks[blocks.length - 1].line : 0));
    return { list, before: below || null, after: above || null, afterLine };
  }
  function openGapMenu(x, y, afterLine) {
    const rows = MW.lines();
    let speaker = '';
    for (let i = Math.min(afterLine, rows.length) - 1; i >= 0; i--) {
      const p = MW.parseLine(rows[i]);
      if (p.speakers?.[0]?.name) { speaker = p.speakers[0].name; break; }
    }
    if (!speaker) for (let i = Math.max(0, afterLine); i < rows.length; i++) {
      const p = MW.parseLine(rows[i]);
      if (p.speakers?.[0]?.name) { speaker = p.speakers[0].name; break; }
    }
    if (!speaker) speaker = firstCast();
    const bg = (S.summary?.mediaByType?.Background || [])[0] || 'black';
    const items = [
      { label: '在此处插入台词', icon: 'bubble', action: () => insertGap(afterLine, `[${speaker}]:新台词`, '插入台词') },
      { label: '插入背景切换', icon: 'image', action: () => insertGap(afterLine, `<background>:${bg}`, '插入背景') },
      { label: '插入演出/指令…', icon: 'wand', action: () => openInsertMenu(x, y, { afterLine }) },
    ];
    MW.showContext(x, y, items);
  }
  function doInsert(ci, ri) {
    const item=insertMenu?.cols[ci]?.items[ri];
    if (!item) return;
    const gapAt = insertMenu && Number.isInteger(insertMenu.at) ? insertMenu.at : null;
    const anchor = gapAt != null
      ? (blockByLine(gapAt) || blockByLine(gapAt + 1) || blockOf(A.anchor || A.preview.blockId))
      : (blockByLine(S.selection.line) || blockOf(A.anchor || A.preview.blockId));
    // 无锚点（未按行选中、刚进 AVG 等）时插到开头，绝不回退到末行——
    // 否则「在开头加指令」会被插到剧本末尾并跳过去。
    const anchorLine = gapAt != null ? gapAt : anchor ? anchor.line : 0;
    if (item.act==='exp' || item.act==='pos') {
      closeMenus();if (!anchor?.parsed.speakers?.length) return MW.toast('先点一句对白','warn');
      if(item.act==='exp')MW.CharStage.openCharStudio(anchor.parsed.speakers[0].name);
      else {const pos=$('.pos-cell',inspectorEl);pos?.scrollIntoView({block:'center'});pos?.focus();}return;
    }
    if(item.act==='pip'){closeMenus();MW.Timeline.openAddVideo('video.insert');return;}
    if(['背景视频','整屏视频'].includes(item.name)){closeMenus();MW.Timeline.openAddVideo(item.name==='背景视频'?'video.bg':'video.play');return;}
    if (item.act === 'stage') {
      closeMenus();
      if (anchor) MW.selectLine(anchor.line, { seek: false });
      if (MW.Perf && MW.Perf.openAt) MW.Perf.openAt(anchorLine);
      return;
    }
    if(item.hub){closeMenus();return MW.ShowHub.open(item.hub,anchorLine);}
    if (item.continuous) {
      const speaker = anchor?.parsed?.speakers?.[0]?.name || firstCast();
      continuous = { speaker };
      MW.toast(`进入连续对话：${speaker} · 换行沿用角色，空行 Enter 退出`);
      closeMenus(); return;
    }
    const media=S.summary?.mediaByType||{};
    const speaker = anchor?.parsed?.speakers?.[0];
    const bound = MW.charInfo(speaker?.name || firstCast(), speaker?.subtype)?.animation;
    const animation = media.Animation?.includes(bound) ? bound : media.Animation?.[0];
    if (item.needsAnimation && !animation) { closeMenus(); return MW.toast('请先在素材库添加立绘', 'warn'); }
    let text = (item.needsAnimation ? item.text(animation) : item.text()).replace('host=主角','host='+(speaker?.name||firstCast())).replace('背景名',media.Background?.[0] || 'black').replace('音乐名',media.BGM?.[0] || 'stop');
    if(item.name==='演出段·开始') text+='\n<perf>:end';
    closeMenus(); MW.insertLine(anchorLine, text, '插入指令').then(()=>{MW.AVG.enter();MW.selectLine(anchorLine+1)});
  }
  function blockMenu(x, y) {
    const lines = A.selected.map(blockOf).filter(Boolean).map((b) => b.line).sort((a, b) => a - b);
    const start = lines[0], end = lines.at(-1);
    const block = S.tl?.blocks.find((b) => b.firstLine <= start && b.lastLine >= end);
    const overlap = S.tl?.blocks.some((b) => b.firstLine <= end && b.lastLine >= start);
    const toggleGroup = () => {
      if (A.debug || !start) return;
      MW.mutateScript((a) => {
        if (block) { a.splice(block.lastLine - 1, 1); a.splice(block.firstLine - 1, 1); }
        else { a.splice(end, 0, '<perf>:end'); a.splice(start - 1, 0, `<perf>:start,name=演出${start}`); }
      }, block ? '解散演出段' : '包成演出段', { select: block ? block.firstLine : start + 1 }).then(() => MW.AVG.enter());
    };
    // 与专业模式共用同一套卡片右键条目，模式差异通过回调/扩展项注入。
    const items = MW.ScriptCard.menuItems({
      lines,
      line: start,
      previewPlay: () => playSelected(),
      previewFrame: (n) => MW.Stage?.showLinePreview?.(n, { x: x + 12, y: y + 8, pinned: true, playVoice: true }),
      locate: (n) => MW.locateScriptLine?.(n),
      insertLine: (n) => MW.insertLine(n, `[${firstCast()}]:新台词`, '插入台词'),
      insertBg: (n) => MW.insertLine(n, `<background>:${(S.summary?.mediaByType?.Background || [])[0] || 'black'}`, '插入背景'),
      fx: (n) => (MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(n) : MW.Dialogs.openFxPalette(n)),
      stageEdit: (n) => MW.Composer?.editTimeline?.(n),
      middle: [
        { label: block ? '解散演出段（保留内容）' : `第 ${start}–${end} 行包成演出段`, icon: 'layers', disabled: !block && overlap, action: toggleGroup },
      ],
      duplicate: () => duplicateSelected(),
      duplicateKbd: 'Ctrl+D',
      move: (dir) => moveBlock(dir),
      moveKbd: true,
      copyProps: () => copyProps(),
      pasteProps: () => pasteProps(),
      pasteDisabled: !clipboardProps,
      shortcuts: () => showHelp(),
      remove: () => deleteSelected(),
    });
    MW.showContext(x, y, items);
  }
  /** 「定位剧本位置」：切到 AVG 自己的源码视图，打开这一句所在的页签，滚过去并把整句高亮 */
  function locateSource(line) {
    const target = Math.max(1, Number(line) || 0);
    if (!S.doc || target > MW.lines().length) return false;
    buildModel();
    const mark = MW.ScriptCard.sentenceRange(target);
    const row = blocks.find((b) => b.line >= mark.from && b.line <= mark.to) || blockByLine(target);
    if (row) {
      if (!searchText) followLine(row);
      A.selected = [row.id]; A.anchor = A.preview.blockId = row.id;
    }
    locateMark = mark; locateDoc = S.doc.rgl;
    // 切到「源码」视图看高亮；这是一次性的导航，不改用户保存的视图偏好
    A.view = 'text';
    MW.selectLine(row ? row.line : target, { seek: true });
    render();
    const list = $('.avg-block-list', blocksEl);
    const el = list && list.querySelector('.avg-blk-text.locate');
    if (list && el) revealIn(list, el);
    return true;
  }
  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    treeEl.addEventListener('click', (e) => {
      const act = e.target.closest('[data-avg-act]');
      if(act?.dataset.avgAct==='new-fr') return newFragment(A.chapterId || chapters[0]?.id);
      if (act && act.dataset.avgAct === 'debug-stop') { setDebug(false); return; }
      const fold = e.target.closest('[data-avg-act="tree-fold"]');
      if (fold) { treeCollapsed = !treeCollapsed; try { localStorage.setItem('mw.avgTreeCollapsed', treeCollapsed ? '1' : '0'); } catch (err) {} renderTree(); return; }
      if (e.target.closest('[data-avg-act="help"]')) { showHelp(); return; }
      if (e.target.closest('[data-avg-act="search-clear"]')) { searchText = ''; renderTabs();renderTree(); return; }
      if (e.target.closest('[data-avg-act="insert"]')) { const r = treeEl.getBoundingClientRect(); openInsertMenu(r.left + 12, r.top + 90); return; }
      if (e.target.closest('[data-avg-act="new-chapter"]')) {
        const at = (S.doc.rgl || '').split('\n').length;
        MW.insertLine(at, '#s 新剧本', '新建剧本').then(() => { buildModel();const ch=chapters.at(-1);openTab('chapter',ch.id,ch.title); MW.toast('已新建剧本，可在检查器里改名', 'ok', 1600); });
        return;
      }
      if (e.target.closest('[data-avg-act="stage"]')) {
        const line = (A.selected[0] && blockOf(A.selected[0]) || {}).line || S.selection.line;
        if (MW.Perf && MW.Perf.openAt) MW.Perf.openAt(line); else MW.toast('演出台还没装好', 'warn');
        return;
      }
      const x = e.target.closest('[data-close]');
      if (x) { closeTab(x.dataset.close); return; }
      const fr = e.target.closest('[data-fr]');
      if (fr) { searchText=''; openTab('fragment', fr.dataset.fr, fragmentOf(fr.dataset.fr).title); return; }
      const sc = e.target.closest('[data-script]');
      if (sc) {
        const name = sc.dataset.script;
        const epName = (MW.currentEpisode && MW.currentEpisode()) || (S.source && S.source.episode) || (S.localBundle && S.localBundle.episode) || (S.doc && S.doc.meta && S.doc.meta.name) || '当前剧本';
        if (name === epName) {
          if (e.target.closest('.avg-caret')) {
            treeCollapsed = !treeCollapsed;
            try { localStorage.setItem('mw.avgTreeCollapsed', treeCollapsed ? '1' : '0'); } catch (_) {}
            renderTree();
            return;
          }
          if (treeCollapsed) {
            treeCollapsed = false;
            try { localStorage.setItem('mw.avgTreeCollapsed', '0'); } catch (_) {}
          }
          const ch = chapters[0];
          if (ch) openTab('chapter', ch.id, ch.title);
          else renderTree();
        } else if (window.MWEcho && window.MWEcho.openScript) {
          treeCollapsed = false;
          try { localStorage.setItem('mw.avgTreeCollapsed', '0'); } catch (_) {}
          S.ui.pendingScriptReveal = name;
          Promise.resolve(window.MWEcho.openScript(name)).then(() => { if (MW.AVG && MW.AVG.enter) MW.AVG.enter(); });
        } else {
          MW.toast('请在普通模式里切换到该剧本', 'warn');
        }
        return;
      }
      const ch = e.target.closest('[data-ch]');
      if (ch) {
        if (e.shiftKey || e.ctrlKey || e.metaKey) { ch.classList.toggle('selected'); return; }
        openTab('chapter', ch.dataset.ch, ch.querySelector('b') ? ch.querySelector('b').textContent : ch.textContent.trim());
      }
    });
    treeEl.addEventListener('contextmenu', (e) => {
      const el = e.target.closest('[data-ch],[data-fr]'); if (!el) return;
      e.preventDefault(); treeMenu(e.clientX, e.clientY, el.dataset.fr || el.dataset.ch);
    });
    treeEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const fr = e.target.closest('[data-fr]'); const ch = e.target.closest('[data-ch]'); const sc = e.target.closest('[data-script]');
      if (fr) openTab('fragment', fr.dataset.fr, fr.textContent.trim());
      else if (sc) sc.click();
      else if (ch) openTab('chapter', ch.dataset.ch, ch.textContent.trim());
    });

    blocksEl.addEventListener('wheel',()=>{revealBlock=false;},{passive:true});
    blocksEl.addEventListener('pointerdown', (e) => {
      const blk = e.target.closest('[data-blk]'); if (!blk) return;
      const id = blk.dataset.blk, now = Date.now();
      // 双击的第二次按下沿用第一次按下前的选中态：双击未选中卡=进入编辑，双击已选中卡=取消选中。
      if (lastSelectWasSelected && lastSelectWasSelected.id === id && now - lastSelectWasSelected.at < 450) {
        lastSelectWasSelected.at = now;
      } else {
        lastSelectWasSelected = { id, selected: A.selected.includes(id), at: now };
      }
    });
    blocksEl.addEventListener('click', (e) => {
      if(e.target.id==='avgDebugMirror')return MW.togglePlay();
      if(e.target.closest('#avgFollowBtn'))return MW.FollowPlay?.toggle();
      const cardAct = e.target.closest('[data-avg-card-act]');
      if (cardAct) {
        e.preventDefault(); e.stopPropagation();
        if (A.debug) return;
        const blk = cardAct.closest('[data-blk]');
        const b = blk && blockByLine(Number(blk.dataset.line));
        if (!b) return;
        if (!A.selected.includes(b.id)) {
          A.selected = [b.id]; A.anchor = A.preview.blockId = b.id;
          if (!searchText) followLine(b);
          MW.selectLine(b.line, { seek: false });
          renderSoon();
        }
        const kind = cardAct.dataset.avgCardAct;
        if (kind === 'up') moveBlock(-1);
        else if (kind === 'down') moveBlock(1);
        else { const r = cardAct.getBoundingClientRect(); blockMenu(r.left, r.bottom || r.top); }
        return;
      }
      const act = e.target.closest('[data-avg-act]');
      if (act) {
        const k = act.dataset.avgAct;
        if (k === 'insert') { const r = act.getBoundingClientRect(); openInsertMenu(r.left, r.bottom + 4); }
        else if (k === 'preview') togglePreviewPlayback();
        else if (k === 'debug') setDebug(!A.debug);
        else if (k === 'debug-stop') setDebug(false);
        else if (k === 'layout') setLayout(A.layout === 'advanced' ? 'basic' : 'advanced');
        else if (k === 'help') showHelp();
        else if (k === 'perf') setPerf(true);
        else if (k === 'perf-exit') setPerf(false);
        else if (k === 'duplicate') duplicateSelected();
        else if (k === 'copy-prop') copyProps();
        else if (k === 'paste-prop') pasteProps();
        else if (k === 'play-selected') playSelected();
        else if (k === 'cont-exit') { continuous = null; MW.toast('已退出连续对话'); renderSoon(); }
        else if (k === 'search-clear') { searchText = ''; renderTabs(); renderTree(); }
        return;
      }
      const view = e.target.closest('[data-view]');
      if (view) { setView(view.dataset.view); return; }
      const tab = e.target.closest('[data-open]');
      if (tab) { const t = A.openTabs.find((x) => x.id === tab.dataset.open); if (t) openTab(t.kind, t.id, t.title); return; }
      const close=e.target.closest('[data-close]'); if(close){closeTab(close.dataset.close);return;}
      const blk = e.target.closest('[data-blk]');
      if (e.target.closest('.bt-ln')) return;
      if (blk && !e.target.matches('input,textarea,button,summary,pre')) selectBlock(blk.dataset.blk, { add: e.ctrlKey || e.metaKey, range: e.shiftKey });
    });
    blocksEl.addEventListener('focusin',e=>{
      const line=Number(e.target.dataset.edit||e.target.dataset.editRaw||e.target.dataset.avgRaw);if(!line)return;
      const b=blockByLine(line);if(!b)return;
      A.selected=[b.id];A.anchor=A.preview.blockId=b.id;
      if(S.selection.line!==line)MW.selectLine(line);
      $$('[data-blk]',blocksEl).forEach(el=>el.classList.toggle('selected',el.dataset.blk===b.id));renderInspector();
    });
    blocksEl.addEventListener('focusout',e=>{if(e.target.dataset.edit||e.target.dataset.editRaw||e.target.dataset.avgRaw) rebuildSoon()});
    function editDialogue(e) {
      if (e.isComposing) return;
      const rawEl = e.target.closest('[data-edit-raw]');
      if (rawEl) {
        if (A.debug) return;
        const line = Number(rawEl.dataset.editRaw);
        const b = blockByLine(line); if (!b) return;
        if (rawEl.value !== MW.getLine(line)) {
          MW.replaceLine(line, rawEl.value, '编辑原文');
          rebuildSoon();
        }
        return;
      }
      const el = e.target.closest('[data-edit]'); if (!el) return;
      const b = blockByLine(Number(el.dataset.edit)); if (!b) return;
      if(/[\r\n]/.test(el.value)){const at=el.selectionStart;el.value=el.value.replace(/\r?\n/g,'^');el.setSelectionRange(at,at);}
      if(MW.dialogParts(MW.getLine(b.line))?.text!==el.value)writeText(b.line, el.value);
      MW.AvgTools.refreshMeter(b.line,el.value);
    }
    blocksEl.addEventListener('input', editDialogue);
    blocksEl.addEventListener('compositionend', editDialogue);
    // 空白卡片：输入后离开 / 回车才写成一句旁白，避免每敲一个字就重渲染掉焦点
    blocksEl.addEventListener('change', (e) => {
      const srcEl = e.target.closest('[data-avg-raw]');
      if (srcEl) {
        if (A.debug) return;
        const line = Number(srcEl.dataset.avgRaw);
        const next = MW.CommandZh.read(srcEl.value);
        if (next !== MW.getLine(line)) {
          MW.replaceLine(line, next, '编辑源码');
          rebuildSoon();
        }
        return;
      }
      const el = e.target.closest('[data-blank]');
      if (el && el.value.trim()) writeRaw(Number(el.dataset.blank), `[旁白]:${el.value.trim()}`);
    });
    blocksEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode===229) return;
      if (e.key === 'Enter' && (e.target.matches('[data-blank]') || e.target.matches('[data-edit-raw]') || e.target.matches('[data-avg-raw]'))) { e.preventDefault(); e.target.blur(); }
    });
    blocksEl.addEventListener('dblclick', (e) => {
      const lnHit = e.target.closest('.bt-ln');
      if (lnHit) {
        e.preventDefault();
        e.stopPropagation();
        const lineNo = Number(lnHit.dataset.avgLn || lnHit.textContent?.trim());
        const b = blockByLine(lineNo);
        if (!b) return;
        const list = $('.avg-block-list', blocksEl);
        const prevTop = list?.scrollTop || 0, prevLeft = list?.scrollLeft || 0;
        locateMark = { from: b.line, to: b.line };
        locateDoc = S.doc && S.doc.rgl;
        A.selected = [b.id]; A.anchor = A.preview.blockId = b.id;
        MW.selectLine(b.line, { seek: true });
        $$('.avg-blk-text', blocksEl).forEach((el) => {
          const isSel = el.dataset.blk === b.id;
          el.classList.toggle('selected', isSel);
          el.setAttribute('aria-selected', String(isSel));
          el.classList.toggle('locate', locateHit(Number(el.dataset.line)));
        });
        renderInspector();
        if (list) {
          if (list.scrollTop !== prevTop) list.scrollTop = prevTop;
          if (list.scrollLeft !== prevLeft) list.scrollLeft = prevLeft;
        }
        return;
      }
      if(e.target.closest('input,textarea,button,summary,details'))return;
      const blk = e.target.closest('[data-blk]'); if (!blk) return;
      const b = blockOf(blk.dataset.blk); if (!b) return;
      // 已选中的卡片再次双击（未双击进入编辑）：取消选中。
      const wasSelected = !!lastSelectWasSelected && lastSelectWasSelected.id === b.id
        && lastSelectWasSelected.selected && Date.now() - lastSelectWasSelected.at < 900;
      if (wasSelected) {
        A.selected = A.selected.filter((x) => x !== b.id);
        if (A.anchor === b.id) A.anchor = A.selected[0] || '';
        if (A.preview.blockId === b.id) A.preview.blockId = A.selected[0] || '';
        lastSelectWasSelected = null;
        renderSoon();
        return;
      }
      const txt = e.target.closest('.mw-card-text');
      if (txt && (b.kind === 'dialog' || b.kind === 'narration')) { startTextEditAvg(txt, b); return; }
      if (b.parsed?.cmd === 'compose') MW.Composer.edit(b.line);
      else if (b.kind === 'perf') setPerf(true);
    });
    blocksEl.addEventListener('contextmenu', (e) => {
      const blk = e.target.closest('[data-blk]');
      if (blk) {
        e.preventDefault();
        if (!A.selected.includes(blk.dataset.blk)) selectBlock(blk.dataset.blk, { noSeek: true });
        blockMenu(e.clientX, e.clientY);
        return;
      }
      // 卡片之间的间隔/留白：像专业模式那样直接插入台词或演出。
      if (!e.target.closest('.avg-block-list') || !['card', 'text'].includes(A.view)) return;
      const gap = gapContextInfo(e.clientX, e.clientY);
      if (!gap) return;
      e.preventDefault();
      openGapMenu(e.clientX, e.clientY, gap.afterLine);
    });

    inspectorEl.addEventListener('click', (e) => {
      const b = blockOf(A.selected[0]);
      const posReset = e.target.closest('[data-pos-reset]');
      if (posReset && b && !A.debug) { MW.CharStage.PosState.clear(b.line).then(()=>{ if(S.mode==='avg') MW.AVG.enter(true); }); return; }
      const pos = e.target.closest('[data-pos-dist]');
      if (pos && b && !A.debug) { MW.CharStage.PosState.setBoth(b.line, pos.dataset.posDist, pos.dataset.posKey).then(()=>{ if(S.mode==='avg') MW.AVG.enter(true); }); return; }
      const act = e.target.closest('[data-avg-act]');
      if (!act) return;
      const k = act.dataset.avgAct;
      if (k === 'play-selected') return playSelected();
      if(k==='magic'&&b&&!A.debug){
        const rows=A.selected.map(blockOf).filter(Boolean).map(item=>item.line);
        return MW.SoundStudio.open(Math.min(...rows),Math.max(...rows),null,new Set(rows));
      }
      if(k==='edit-fx' && b && !A.debug)return MW.Perf.editLine(b.line);
      if (k === 'expression' && b && !A.debug) { MW.selectLine(b.line, { seek: false }); MW.CharStage.openCharStudio(b.parsed.speakers[0]?.name); }
      else if (k === 'debug-stop') setDebug(false);
      else if (k === 'duplicate') duplicateSelected();
      else if (k === 'copy-prop') copyProps();
      else if (k === 'paste-prop') pasteProps();
    });
    inspectorEl.addEventListener('change', (e) => {
      const tune=e.target.closest('[data-pos-tune]');
      if(tune){const b=blockOf(A.selected[0]);if(b&&!A.debug){try{tune.blur();}catch(_){}if(MW.CharStage.applyStationInput(b.line,tune.dataset.posTune,tune.value)&&S.mode==='avg')MW.AVG.enter(true);}return;}
      const fade=e.target.closest('[data-avg-fade]');
      if(fade){
        const b=blockOf(A.selected[0]);
        if(b&&!A.debug){
          const raw=Number(fade.value);
          const clamped=Number.isFinite(raw)?Math.max(0,Math.min(600,Math.round(raw))):0;
          if(!Number.isFinite(raw)||raw!==clamped){MW.toast?.('淡入帧数已限制为 0–600 帧','warn',1800);}
          fade.value=String(clamped);
          MW.setLineFade(b.line,clamped);
        }
        return;
      }
      const el = e.target.closest('[data-prop]'); if (!el) return;
      applyProp(el.dataset.prop, el.value);
    });
    previewEl.addEventListener('click', (e) => {
      if(e.target.matches('canvas'))return MW.togglePlay();
      const act = e.target.closest('[data-avg-act]');
      if (!act) return;
      if (act.dataset.avgAct === 'perf') setPerf(true);
      if (act.dataset.avgAct === 'perf-exit') setPerf(false);
    });

    events.bindHead();
    MW.on('playhead-line', seg => {
      if (S.mode !== 'avg' || !seg) return;
      if (A.preview.playing) paintPreviewCaption(seg.line);
      followPlayback(seg.line);
    });
    events.bindTail();
  }

  /* ---------------- 特性模块装配（features/avg-studio） ---------------- */
  const F = (MW.Features && MW.Features.AvgStudio) || {};
  const insertUI = F.createInsertMenu({
    MW, S, A, $, $$, esc, clamp, firstCast,
    getRoot: () => root, getMenu: () => insertMenu, setMenu: (m) => { insertMenu = m; },
    onInsert: (ci, ri) => doInsert(ci, ri), onKey: (e) => handleKey(e),
  });
  const openInsertMenu = insertUI.openInsertMenu;
  const drawInsertMenu = insertUI.drawInsertMenu;
  const closeMenus = insertUI.closeMenus;
  const help = F.createHelp({ MW, S, esc });
  const appendShortcuts = help.appendShortcuts;
  const showHelp = help.showHelp;
  const previewView = F.createPreviewView({
    MW, S, A, $, esc, fmtTime, clamp, EMPTY, blockOf, blockByLine, previewIsOn,
    getRange: () => previewRange || activeSegmentRange(),
    togglePreviewPlayback: () => togglePreviewPlayback(),
    paintAvgProgress: () => paintAvgProgress(),
    getPreviewEl: () => previewEl, getRoot: () => root,
  });
  const paintPreviewCaption = previewView.paintPreviewCaption;
  const renderPreviewChrome = previewView.renderPreviewChrome;
  const startMirror = previewView.startMirror;
  const updatePreviewTime = previewView.updatePreviewTime;
  const setTlView = previewView.setTlView;
  const playback = F.createPlayback({ MW, S, A, blockOf, fragmentOf, chapterOf, startPreviewPlayback });
  const nav = F.createNavigation({
    MW, A, blockOf, fragmentOf, visibleBlocks, getSearchText: () => searchText,
    renderSoon, updatePreviewTime: previewView.updatePreviewTime,
  });
  const openTab = nav.openTab;
  const closeTab = nav.closeTab;
  const followLine = nav.followLine;
  const selectBlock = nav.selectBlock;
  const blockOps = F.createBlockOps({
    MW, S, A, $, esc, clamp, blockOf, blockByLine, visibleBlocks, selectBlock, revealIn,
    render, renderSoon, buildModel, rebuildSoon, getBlocksEl: () => blocksEl,
    getClipboard: () => clipboard, setClipboard: (v) => { clipboard = v; },
    getClipboardProps: () => clipboardProps, setClipboardProps: (v) => { clipboardProps = v; },
  });
  const { writeText, writeRaw, applyProp, deleteSelected, duplicateSelected, moveBlock, copyBlocks, pasteBlocks, navBlock, copyProps, pasteProps } = blockOps;
  const actions = F.createActions({
    MW, A, VIEWS, blockOf, chapterOf, fragmentOf, firstCast,
    getFragments: () => fragments, getDisabledChapters: () => disabledChapters,
    openTab: nav.openTab, render, renderSoon,
  });
  const { treeMenu, toggleChapter, newFragment, newFolder, cycleView, setView, setLayout } = actions;
  const treeView = F.createTreeView({
    MW, S, A, $, esc, EMPTY, blockSearchText, revealIn, renderTabs,
    getTreeEl: () => treeEl, getBlocks: () => blocks, getChapters: () => chapters, getFragments: () => fragments,
    isExplicitChapters: () => explicitChapters, getSearchText: () => searchText, setSearchText: (v) => { searchText = v; },
    getTreeCollapsed: () => treeCollapsed, setTreeCollapsed: (v) => { treeCollapsed = v; },
  });
  const renderTree = treeView.renderTree;
  const debugView = F.createDebugView({
    MW, S, A, $, esc, fmtTime, EMPTY, blockOf, chapterOf, fragmentOf,
    getTreeEl: () => treeEl, getBlocksEl: () => blocksEl, getRoot: () => root,
    getAvgLogs: () => debugActions.getAvgLogs(), startMirror: previewView.startMirror,
  });
  const renderDebugPanes = debugView.renderDebugPanes;
  const updateDebugChrome = debugView.updateDebugChrome;
  const debugActions = F.createDebugActions({
    MW, S, A, $, render, updateDebugChrome: debugView.updateDebugChrome,
    clearPreviewRange: () => { previewRange = null; },
  });
  const setDebug = debugActions.setDebug;
  const setPerf = debugActions.setPerf;
  const keyboard = F.createKeyboard({
    MW, S, A, $, blockOf, blockByLine, closeTab: nav.closeTab, duplicateSelected: blockOps.duplicateSelected,
    copyBlocks: blockOps.copyBlocks, pasteBlocks: blockOps.pasteBlocks, cycleView: actions.cycleView,
    setLayout: actions.setLayout, moveBlock: blockOps.moveBlock, openInsertMenu: insertUI.openInsertMenu,
    navBlock: blockOps.navBlock, deleteSelected: blockOps.deleteSelected,
    setDebug: debugActions.setDebug, setPerf: debugActions.setPerf,
    closeMenus: insertUI.closeMenus, drawInsertMenu: insertUI.drawInsertMenu, doInsert,
    renderSoon, getBlocks: () => blocks, getBlocksEl: () => blocksEl, getMenu: () => insertMenu,
    getContinuous: () => continuous, setContinuous: (v) => { continuous = v; },
  });
  const handleEsc = keyboard.handleEsc;
  const handleKey = keyboard.handleKey;
  const codeViews = F.createCodeViews({ esc });
  const renpyHTML = codeViews.renpyHTML;
  const jsonHTML = codeViews.jsonHTML;
  const events = F.createEvents({
    MW, S, A, blockByLine, visibleBlocks, buildModel, renderSoon, isTypingInAvg, appendShortcuts, updateDebugChrome,
    followLine: nav.followLine, updatePreviewTime: previewView.updatePreviewTime, paintAvgProgress,
    paintMirror: previewView.paintMirror, syncAvgFollowBtn, syncPreviewPlayBtn, avgFollowReady,
    followPlayback, paintAvgFollow, activeSegmentRange, followEnabled, clamp,
    getSearchText: () => searchText, setSearchText: (v) => { searchText = v; },
    setRevealBlock: (v) => { revealBlock = v; },
    getPreviewRange: () => previewRange, setPreviewRange: (v) => { previewRange = v; },
  });

  /* ---------------- init / public ---------------- */
  function init() {
    root = $('#avgStudio'); if (!root) return;
    treeEl = $('#avgTree'); blocksEl = $('#avgBlocks'); previewEl = $('#avgPreview');
    inspectorEl = $('#avgInspector');
    if (!treeEl || !blocksEl || !previewEl || !inspectorEl) return;
    appendShortcuts();
    buildModel();
    // 恢复上次片段
    try {
      const last = localStorage.getItem('mw.avgFragment');
      if (last && fragmentOf(last)) { A.fragmentId = last; A.chapterId = fragmentOf(last).chapterId; A.restoredFragment = true; }
    } catch (e) {}
    if (A.fragmentId) {
      const tab = { kind: 'fragment', id: A.fragmentId, title: (fragmentOf(A.fragmentId) || {}).title || '片段' };
      A.openTabs.push(tab); A.activeTabId = tab.id;
    }
    bind();
    render();
    built = true;
  }

  MW.AVG = {
    init,
    enter: (preserve=false) => {
      if (!built) init();
      buildModel();
      if(preserve){revealBlock=false;render();startMirror();return;}
      searchText='';
      const shared = blockByLine(S.selection.line);
      if (shared) {
        revealBlock=A.preview.blockId!==shared.id;
        A.selected = [shared.id]; A.anchor = shared.id; A.preview.blockId = shared.id;
        followLine(shared);
      }
      // 首次进入：自动打开第一个片段，并停在一句真正有画面的台词上（复用 boot 的选句偏好）
      if (!A.fragmentId && fragments.length) {
        const withScene = fragments.find((f) => blocks.some((b) => b.fragmentId === f.id && (MW.segmentOfLine(b.line) || {}).scene && (MW.segmentOfLine(b.line).scene.background)));
        const f = withScene || fragments[0];
        A.fragmentId = f.id; A.chapterId = f.chapterId;
        A.openTabs.push({ kind: 'fragment', id: f.id, title: f.title });
        A.activeTabId = f.id;
      }
      if (!A.selected.length && !A.preview.blockId) {
        const list = blocks.filter((b) => b.fragmentId === A.fragmentId || !A.fragmentId);
        const first = list.find((b) => { const s = MW.segmentOfLine(b.line); return s && s.frames > 0 && s.kind === 'dialog' && s.scene && s.scene.background; })
          || list.find((b) => { const s = MW.segmentOfLine(b.line); return s && s.scene && s.scene.background; })
          || list.find((b) => b.frames > 0);
        if (first) { A.selected = [first.id]; A.anchor = first.id; A.preview.blockId = first.id; MW.selectLine(first.line); }
      }
      render(); startMirror();
    },
    exit: () => { closeMenus(); A.perfFullscreen=false; A.debug=false;document.body.dataset.avgView='script';root.style.display='none'; },
    selectRange(start,end,chosen){
      buildModel();const first=blockByLine(start);if(!first)return;
      A.selected=blocks.filter(b=>chosen?chosen.has(b.line):b.line>=start&&b.line<=end).map(b=>b.id);
      A.anchor=A.preview.blockId=first.id;followLine(first);renderSoon();
    },
    setDebug, setPerf, setLayout, setView, cycleView, handleKey, handleEsc, locateSource,
    openInsertMenu: (x, y) => { if (S.mode === 'avg' && built) openInsertMenu(x, y); },
    setTlView,
    layoutChanged: () => { if (S.mode === 'avg' && built) { renderSoon(); } },
    get restoredFragment() { return !!A.restoredFragment; },
    get state() { return A; },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
