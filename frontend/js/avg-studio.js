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
    { id: 'card', name: '卡片' }, { id: 'text', name: '源码' }, { id: 'renpy', name: "Ren'Py" }, { id: 'json', name: 'JSON' },
  ];
  // 按 AVG Engine 官方《卡片总览》的 7 大分类重建。
  // 每项 name 与官方卡片名称一致；text 用摸工坊内核真实支持的 RGL 语法承载，
  // hint 说明官方语义；内核暂不能表达的项以等价注释 + 可运行降级语法落地，不造死控件。
// AVG 的卡片插入菜单（按 AVG Engine 官方 7 大分类）。
  // 每一项都必须是内核真能演的写法：名字对了、写出来跑不动最坑，所以这里每一条都过过编译。
  // 演出效果（116 种）不在这里铺开，放演出台里挑；这里只留最常用的几条。
  const INSERT_COLS = [
    { key: 'text', name: '文本对白', items: [
      { name: '对白', hint: '角色台词；{音效} 写在句尾', text: (s) => `[${firstCast()}]:${s || '在这里写台词'}` },
      { name: '旁白', hint: '无角色的叙述（KP）', text: (s) => `[KP]:${s || '在这里写旁白'}` },
      { name: '连续对话', hint: '换行沿用同一角色，空行回车退出', text: () => '', continuous: true },
      { name: '注释', hint: '仅作者可见，不参与演出', text: () => '# 新注释' },
      { name: '剧本标记', hint: 'AVG 的剧本从这里开始', text: () => '#s 新剧本' },
    ] },
    { key: 'char', name: '角色立绘', items: [
      { name: '显示立绘', hint: '让角色登场 / 换差分', text: (media) => `<animation>:${media}`, needsAnimation: true },
      { name: '移动立绘', hint: '坐标如 (120,80)，也可以写位置名', text: (media) => `<move:${media}>:(960,960)`, needsAnimation: true },
      { name: '常驻下场', hint: '只移除常驻立绘，不影响当句角色', text: () => '<animation>:NA'  },
    ] },
    { key: 'stage', name: '场景镜头', items: [
      { name:'地点 · 显示或替换',hint:'跨对白、背景保留，直到关闭',text:()=>'<bubble>:地点气泡("","新地点")' },
      { name:'关闭常驻气泡',hint:'不影响角色对白',text:()=>'<bubble>:NA' },
      { name: '换场景', hint: '切背景', text: () => '<background>:背景名' },
      { name: '带转场换场景', hint: '24 帧叠化过去', text: () => '<background><cross=24>:背景名' },
      { name: '特写道具', hint: '把道具放到舞台上', text: () => '<fx:prop.show>:name=道具名' },
      { name: '移除背景', hint: '回到黑场', text: () => '<background>:black' },
      { name: '镜头推近', hint: '30 帧慢慢推上去', text: () => '<fx:camera.push>:time=(0,30),amount=(1.2,1.2)' },
      { name: '复位镜头', hint: '回到默认构图', text: () => '<fx:camera.reset>:time=(0,20)' },
      { name: '幕布·合上', hint: '黑场换景的第一步', text: () => '<fx:curtain.close>:time=(0,24),mode=full' },
      { name: '幕布·打开', hint: '和合上成对', text: () => '<fx:curtain.open>:time=(0,24),mode=full' },
    ] },
    { key: 'perf', name: '演出编排', items: [
      { name: '演出段·开始', hint: '段内指令按时刻并行；loop=1 是后台循环', text: () => '<perf>:start,name=新演出' },
      { name: '演出段·结束', hint: '和开始成对', text: () => '<perf>:end' },
      { name: '停止后台演出', hint: '停掉 loop=1 的段', text: () => '<perf>:stop,name=新演出' },
      { name: '闪白', hint: '回忆切入、雷光', text: () => '<fx:fx.flash>:time=(0,24)' },
      { name: '震屏', hint: '冲击、重击', text: () => '<fx:fx.shake>:time=(0,24),strength=(16,16)' },
      { name: '下雨', hint: '持续下雨，用「清除天气」结束', text: () => '<fx:weather.rain>:amount=(0.35,0.35)' },
      { name: '关掉全部滤镜', hint: '镜头和幕布不动', text: () => '<fx:fx.clear>:' },
      { name: '去演出台挑…', hint: '121 种效果，能调参数、存预设', act: 'stage' },
    ] },
    { key: 'av', name: '声音视频', items: [
      { name: 'BGM', hint: '开始播放背景音乐', text: () => '<BGM>:音乐名' },
      { name: '停 BGM', hint: '停掉当前背景音乐', text: () => '<BGM>:stop' },
      { name: '画中画', hint: '选本地视频，在右上角叠加小窗', act: 'pip' },
      { name: '背景视频', hint: '铺满背景，剧情继续', text: () => '<fx:video.bg>:time=(0,0),src=video/clip.mp4' },
      { name: '整屏视频', hint: '剧情暂停 150 帧', text: () => '<fx:video.play>:time=(0,150),src=video/clip.mp4' },
      { name: '停止视频', hint: '收起视频', text: () => '<fx:video.stop>:' },
    ] },
    { key: 'logic', name: '逻辑流程', items: [
      { name: '调整语速', hint: '每分钟字数', text: () => '<set:speech_speed>:220' },
      { name: '片段定时', hint: '让下一条在第 15 帧开始', text: () => '<at>:time=(15,15)' },
      { name: '等待', hint: '等 30 帧（1 秒）', text: () => '<wait>:30' },
      { name: '掷骰', hint: '名称、面数、目标、出目', text: () => '<dice>:(侦查,100,45,17)' },
      { name: '血量', hint: '角色、上限、起点、终点', text: () => `<hitpoint>:(${firstCast()},100,45,17)` },
    ] },
    { key: 'ui', name: '界面平台', items: [
      { name: '标题卡', hint: '剧本标题演出', text: () => '<fx:text.title>:time=(0,90),text=第一幕 · 抵达' },
      { name: '眨眼', hint: '闭眼再睁开', text: () => '<fx:curtain.blink>:time=(0,8)' },
      { name: '转场·圆形', hint: '下一张背景从圆撑开', text: () => '<fx:trans.iris>:time=(0,30)' },
    ] },
    { key: 'interactive', name: '互动对话', items: [
      { name:'多人互动编排…', hint:'选参与者、排发言、预览站位', hub:'dialogue' },
      { name:'演出组合模板…', hint:'快速插入镜头与特效组合', hub:'templates' },
      { name: '双人互动', hint: '左右交替进场退场', text: () => '<interactive:turn:settings>:weaken=dim,back=45,down=30' },
      { name: '主角模式', hint: '主角常驻、配角交替', text: () => '<interactive:host:settings>:host=主角,major=left,weaken=blur' },
      { name: '镜像翻转', hint: '翻转左或右侧立绘', text: () => '<interactive:mirror>:side=left,flip=1' },
      { name: '中途切立绘', hint: '同句内切换差分或表情', text: () => '[角色]:这句话开头，\\S[惊讶]到这里中途切换立绘。' },
      { name: '退出互动清场', hint: '立绘滑出并恢复普通模式', text: () => '<interactive:clear>:' },
    ] },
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
  let debugSnapshot = null, perfSnapshot = null;
  let mirrorRAF = 0, renderRAF = 0, paintedBlocks=[];
  let avgLogs = [];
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
  let shortcutsAdded = false;

  /** 让全局「?」快捷键表也能查到 AVG 新增键位 */
  function appendShortcuts() {
    if (shortcutsAdded || !S.catalog) return;
    if (!Array.isArray(S.catalog.shortcuts)) S.catalog.shortcuts = [];
    [
      ['3', 'AVG 模式 · 剧本 → 片段 → 卡片'], ['4', '演出台 · 挑效果、调参数、存预设'],
      ['F5', 'AVG 进入 / 退出调试'], ['Shift+F5', 'AVG 模拟游玩'],
      ['Ctrl+F / Ctrl+P', 'AVG 顶部搜索'],
      ['Alt+V', 'AVG 循环四视图'], ['Alt+L', 'AVG 切换高级/基础布局'],
      ['Tab', 'AVG 七类卡片插入菜单'], ['Ctrl+A', 'AVG 全选当前片段的卡片'],
      ['Ctrl+D', 'AVG 创建卡片副本'],
      ['Ctrl+C/X/V', 'AVG 复制 / 剪切 / 粘贴卡片'], ['Ctrl+W', 'AVG 关闭当前页签'],
      ['Ctrl+Enter', 'AVG 调试运行 / 停止'], ['Alt+↑/↓', 'AVG 移动卡片 / 换轨'],
      ['[ / ]', '演出台：锚点移到上一句 / 下一句'], ['R', '演出台：从头再播这一段'],
      ['Delete', '演出台：撤销上一条试用效果'],
    ].forEach((row) => S.catalog.shortcuts.push(row));
    shortcutsAdded = true;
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
    const ep = (S.source && S.source.episode) || (S.doc && S.doc.meta && S.doc.meta.name) || '当前工程';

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
  function activeBlockTab() {
    const tab = A.openTabs.find((t) => t.id === A.activeTabId);
    if (tab) return tab;
    if (A.fragmentId) return { kind: 'fragment', id: A.fragmentId };
    if (A.chapterId) return { kind: 'chapter', id: A.chapterId };
    return null;
  }
  function blockInActiveTab(b) {
    if (!b) return false;
    const tab = activeBlockTab();
    if (tab?.kind === 'fragment') return b.fragmentId === tab.id;
    if (tab?.kind === 'chapter') return b.chapterId === tab.id;
    return !A.fragmentId || b.fragmentId === A.fragmentId;
  }
  function activeSegmentRange() {
    let fromLine = 1, toLine = Math.max(1, (S.doc?.rgl || '').split('\n').length);
    const tab = activeBlockTab();
    if (tab?.kind === 'fragment') {
      const f = fragmentOf(tab.id);
      if (f) { fromLine = f.start; toLine = f.end; }
    } else if (tab?.kind === 'chapter') {
      const ch = chapterOf(tab.id);
      if (ch) { fromLine = ch.start; toLine = ch.end; }
    }
    const segs = (S.tl?.segments || []).filter((s) => s.frames > 0 && s.line >= fromLine && s.line <= toLine);
    if (!segs.length) return null;
    return { from: Math.min(...segs.map((s) => s.start)), to: Math.max(...segs.map((s) => s.end)), fromLine, toLine };
  }
  /** 多选卡片的连续播放范围：从第一张选中卡到最后一帧选中卡；用于“仅播放所选”。 */
  function selectedSegmentRange() {
    const sel = A.selected.map(blockOf).filter(Boolean);
    if (!sel.length) return null;
    const lines = sel.map((b) => b.line).sort((a, b) => a - b);
    const fromLine = lines[0], toLine = lines[lines.length - 1];
    const segs = (S.tl?.segments || []).filter((s) => s.frames > 0 && s.line >= fromLine && s.line <= toLine);
    if (!segs.length) return null;
    return { from: Math.min(...segs.map((s) => s.start)), to: Math.max(...segs.map((s) => s.end)), fromLine, toLine };
  }
  /** 有选中卡片时，试播从选中的第一张卡开始，仍播到当前本段结尾。 */
  function selectionStartRange(base) {
    if (!base) return null;
    const sel = A.selected.map(blockOf).filter(Boolean);
    if (!sel.length) return base;
    const line = Math.min(...sel.map((b) => b.line));
    if (line < base.fromLine || line > base.toLine) return base;
    const segs = (S.tl?.segments || []).filter((s) => s.frames > 0 && s.line >= line && s.line <= base.toLine);
    if (!segs.length) return base;
    return { ...base, from: Math.min(...segs.map((s) => s.start)) };
  }
  function previewIsOn() { return !!(S.mode === 'avg' && S.playing && A.preview.playing && !A.debug && !A.perfFullscreen); }
  function previewLineText(b) {
    if (!b) return '';
    return b.parsed?.cmd === 'compose' ? b.text : b.raw.trimStart().startsWith('<') ? MW.CommandZh.show(b.raw) : b.text || b.raw;
  }
  function paintPreviewCaption(line) {
    if (!previewEl) return;
    const b = blockByLine(line); if (!b) return;
    const title = previewEl.querySelector('.avg-prev-sub b'), text = previewEl.querySelector('.avg-prev-sub p');
    if (title) title.textContent = b.title || '';
    if (text) text.textContent = previewLineText(b);
  }
  function syncPreviewPlayBtn() {
    const btn = blocksEl?.querySelector('#avgPreviewPlay');
    const playing = previewIsOn();
    if (btn) {
      btn.innerHTML = `${MW.Atelier.svg(playing ? 'pause' : 'play')}${playing ? '暂停试播' : '试播'}`;
      btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
      btn.title = playing ? '暂停右侧画面试播（当前本段）' : '在右侧画面试播当前本段';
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
  function togglePreviewPlayback() {
    if (S.playing && previewIsOn()) { MW.pause(); return; }
    if (S.playing && S.mode === 'avg' && !A.debug && !A.perfFullscreen) { MW.pause(); return; }
    startPreviewPlayback();
  }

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
  /** AVG 源码视图当前播放行底部的细进度条（播放/定位时同步，只改 DOM 不改数据）。 */
  function paintAvgProgress() {
    const list = blocksEl && $('.avg-block-list', blocksEl);
    if (!list) return;
    let seg = null;
    if (A.view === 'text' && S.playing && followEnabled() && !A.debug && !A.perfFullscreen) {
      const t = Number(S.time) || 0;
      const hit = MW.segAt ? MW.segAt(t) : null;
      seg = hit && hit.frames > 0 && t >= hit.start && t < hit.start + hit.frames ? hit : null;
    }
    const line = seg ? seg.line : 0;
    if (line !== avgProgressLine) avgProgressLine = line;
    let bar = null;
    if (line) {
      const row = list.querySelector(`.avg-blk-text[data-line="${line}"]`);
      bar = row && row.querySelector('.blk-progress');
    }
    for (const el of list.querySelectorAll('.blk-progress')) el.hidden = el !== bar;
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

  /* ---------------- 左栏：剧本树 ---------------- */
  function renderTree() {
    const q = searchText.toLowerCase(), lastY=treeEl.querySelector('.avg-tree')?.scrollTop||0;
    const hits=new Set(),counts=new Map();
    for (const b of blocks){
      counts.set(b.fragmentId,(counts.get(b.fragmentId)||0)+1);
      if(q && blockSearchText(b).toLowerCase().includes(q))hits.add(b.fragmentId);
    }
    const epName = (S.source && S.source.episode) || (S.doc && S.doc.meta && S.doc.meta.name) || '当前剧本';
    const episodeList = [...new Set([...(S.episodes || []), epName])].filter(Boolean);
    const reveal = S.ui && S.ui.pendingScriptReveal;
    if (reveal) treeCollapsed = false;
    const fragRow = (f, ch) => `<div class="avg-item avg-fr ${A.activeTabId === f.id ? 'selected' : ''}" role="treeitem" data-fr="${esc(f.id)}" data-ch="${esc(ch.id)}" tabindex="0" aria-selected="${A.activeTabId === f.id ? 'true' : 'false'}" title="${esc(f.title)} · 第 ${f.start}–${f.end} 行">
        <span class="avg-caret">·</span><span class="avg-fr-title" title="${esc(f.title)}">${esc(f.title)}</span><span class="sub">${counts.get(f.id)||0} 条</span></div>`;
    let rows = '';
    if (!explicitChapters && episodeList.length > 1) {
      // 多剧本工程：顶层列出全部剧本；当前剧本展开显示片段，其它剧本点击切换。
      const list = episodeList.filter(name => !q || name === epName || name.toLowerCase().includes(q));
      rows = list.map(name => {
        const current = name === epName;
        const ch = chapters[0] || { id: 'ch-current', title: epName, episode: epName };
        const frs = current ? fragments.filter(f => !q || hits.has(f.id) || f.title.toLowerCase().includes(q) || name.toLowerCase().includes(q)) : [];
        const expanded = current && (!treeCollapsed || (q && frs.length));
        const selected = current && (A.activeTabId === ch.id || frs.some(f => f.id === A.activeTabId));
        return `<div class="avg-item avg-ch ${selected ? 'selected' : ''}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}" aria-selected="${selected ? 'true' : 'false'}" data-script="${esc(name)}" tabindex="0" title="${esc(name)}${current ? '' : ' · 点击切换剧本'}">
          <span class="avg-caret">${expanded ? '▾' : '▸'}</span><b>${esc(name)}</b><span class="sub">${current ? frs.length + ' 段' : '切换'}</span>
        </div>` + (expanded ? frs.map(f => fragRow(f, ch)).join('') : '');
      }).join('');
    } else {
      const data = chapters.filter((c) => !q || c.title.toLowerCase().includes(q) || c.episode.toLowerCase().includes(q) || fragments.some((f) => f.chapterId === c.id && (hits.has(f.id)||f.title.toLowerCase().includes(q))));
      rows = data.map((ch) => {
        const frs = fragments.filter((f) => f.chapterId === ch.id && (!q || hits.has(f.id) || f.title.toLowerCase().includes(q) || ch.title.toLowerCase().includes(q)));
        const expanded = !treeCollapsed || (q && frs.length);
        const selChapter = A.activeTabId === ch.id;
        return `<div class="avg-item avg-ch ${ch.disabled ? 'disabled' : ''} ${selChapter ? 'selected' : ''}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}" aria-selected="${selChapter ? 'true' : 'false'}" data-ch="${esc(ch.id)}" tabindex="0" title="${esc(ch.title || ch.episode)}${ch.episode && ch.episode !== ch.title ? ' · ' + esc(ch.episode) : ''}">
        <span class="avg-caret">${expanded ? '▾' : '▸'}</span><b>${esc(ch.title)}</b><span class="sub">${frs.length} 段</span>
      </div>` + (expanded ? frs.map(f => fragRow(f, ch)).join('') : '');
      }).join('');
    }
    treeEl.innerHTML = `<div class="avg-head">
        <b>剧本</b><span class="sp"></span>
        <button data-avg-act="new-chapter" title="在剧本末尾加一个新的 #s 剧本">+ 剧本</button>
        <button data-avg-act="tree-fold" title="${treeCollapsed ? '展开全部' : '收起全部'}" aria-label="${treeCollapsed ? '展开全部' : '收起全部'}">${treeCollapsed ? '▸' : '▾'}</button>
      </div>
      <div class="avg-search"><svg><use href="#i-search"/></svg><input id="avgSearch" class="avg-input" placeholder="搜剧本、场景或台词…" value="${esc(searchText)}" aria-label="搜索剧本或片段">${searchText ? '<button class="avg-search-x" data-avg-act="search-clear" aria-label="清空搜索">×</button>' : ''}</div>
      <div class="avg-tree" role="tree" aria-multiselectable="true" aria-label="剧本与片段">${rows || (MW.UIState ? MW.UIState.emptyHTML({ className: 'avg-empty', icon: 'list-tree', title: q ? EMPTY.search : EMPTY.chapter, hint: q ? '清空搜索或换个关键词。' : '新建一个片段开始编排。' }) : `<div class="avg-empty">${q ? esc(EMPTY.search) : esc(EMPTY.chapter)}</div>`)}</div>
      <button class="avg-new-fr btn" data-avg-act="new-fr">＋ 新建片段</button>
      <div class="avg-foot"><span class="avg-badge">${explicitChapters || episodeList.length <= 1 ? chapters.length : episodeList.length} 部剧本 · ${fragments.length} 段</span></div>`;
    const list=treeEl.querySelector('.avg-tree');
    list.scrollTop=lastY;
    if (reveal) {
      const target = [...list.querySelectorAll('[data-script]')].find(el => el.dataset.script === reveal)
        || [...list.querySelectorAll('[data-ch]')].find(el => el.title === reveal || (el.querySelector('b') || {}).textContent === reveal);
      if (target) { revealIn(list,target); target.classList.add('selected'); }
      if (S.ui) S.ui.pendingScriptReveal = '';
    }
    const input = $('#avgSearch', treeEl);
    if (input) input.addEventListener('input', (e) => {
      if (e.isComposing) return;
      const {value,selectionStart,selectionEnd,selectionDirection,scrollLeft}=e.target;
      searchText = value;
      renderTabs(); renderTree();
      const again = $('#avgSearch', treeEl);
      if (again) { again.focus({preventScroll:true}); again.setSelectionRange(selectionStart,selectionEnd,selectionDirection); again.scrollLeft=scrollLeft; }
    });
  }

  function openTab(kind, id, title) {
    if (!A.openTabs.some((t) => t.id === id)) A.openTabs.push({ kind, id, title });
    A.activeTabId = id;
    if (kind === 'chapter') { A.chapterId = id; A.fragmentId = ''; }
    else { A.fragmentId = id; A.chapterId = (fragmentOf(id) || {}).chapterId || A.chapterId; }
    const frag = fragmentOf(id);
    const list=visibleBlocks();
    const first=list.find(b=>b.frames>0) || list[0];
    if(first){A.anchor=A.preview.blockId=first.id; A.selected=[first.id]; MW.selectLine(first.line);}
    if (frag) {
      try { localStorage.setItem('mw.avgFragment', id); } catch (e) {}
    }
    renderSoon();
  }
  function closeTab(id) {
    const i = A.openTabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    A.openTabs.splice(i, 1);
    if (A.activeTabId === id) {
      const next=A.openTabs[Math.max(0,i-1)];
      if(next) return openTab(next.kind,next.id,next.title);
      A.activeTabId='';A.fragmentId='';
    }
    renderSoon();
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
    if (!list.length) return MW.UIState ? MW.UIState.emptyHTML({ className: 'avg-empty', icon: 'gallery-horizontal-end', title: searchText ? EMPTY.search : EMPTY.block, hint: searchText ? '清空搜索或换个关键词。' : '双击左侧片段或点「新建片段」。' }) : `<div class="avg-empty">${searchText ? esc(EMPTY.search) : esc(EMPTY.block)}</div>`;
    if (A.view === 'renpy') return renpyHTML(list);
    if (A.view === 'json') return jsonHTML(list);
    return list.map((b, i) => {
      const sel = A.selected.includes(b.id);
      // 连续对话相邻卡：与上一张同为对白且说话人 / 完整角色名都相同 → 标记 cont-next（CSS 收窄间距+隐藏重复标签）
      const prev = i > 0 ? list[i - 1] : null;
      const contNext = A.view === 'card' && prev && prev.kind === b.kind
        && b.kind === 'dialog' && prev.speaker && prev.speaker === b.speaker && prev.title === b.title ? 'cont-next' : '';
      if (A.view === 'text') {
        // 源码视图就是对应剧本的 RGL 原文：每行都能直接改，写回同一行真实剧本。
        return `<div class="avg-blk-text ${sel ? 'selected' : ''}${locateHit(b.line) ? ' locate' : ''}" data-blk="${esc(b.id)}" data-line="${b.line}" tabindex="0" role="option" aria-selected="${sel}">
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
        ${b.frames > 0 ? `<div class="ft"><span class="avg-badge">${Math.round(b.frames / (S.tl ? S.tl.fps : 30) * 100) / 100}s</span>${b.start === A.preview.frame ? ' <span class="avg-badge">播放头</span>' : ''}</div>` : ''}
      </article>`;
    }).join('');
  }
  function renpyHTML(list) {
    const lines = list.map((b) => {
      if (b.kind === 'dialog') return `<span class="rk-key">    </span><span class="rk-str">"${esc(b.speaker)}"</span> <span class="rk-str">"${esc(b.text)}"</span>`;
      if (b.kind === 'narration') return `<span class="rk-key">    narration </span><span class="rk-str">"${esc(b.text)}"</span>`;
      if (b.kind === 'scene') return `<span class="rk-key">    scene </span><span class="rk-var">${esc(b.text || b.raw)}</span>`;
      return `<span class="rk-com">    # ${esc(b.raw)}</span>`;
    });
    return `<div class="avg-code-note">Ren'Py 预览 · 只读，修改请回卡片 / 源码视图</div><pre class="avg-code"><span class="rk-key">label</span> avg_scene_01:\n${lines.join('\n')}\n    <span class="rk-key">return</span></pre>`;
  }
  function jsonHTML(list) {
    const data = list.map((b) => ({ line: b.line, kind: b.kind, title: b.title, text: b.text, start: b.start, frames: b.frames, raw: b.raw }));
    const raw = esc(JSON.stringify(data, null, 2));
    const colored = raw.replace(/&quot;([^&]+?)&quot;(\s*:)/g, '<span class="rk-key">"$1"$2</span>').replace(/&quot;([^&]*?)&quot;/g, '<span class="rk-str">"$1"</span>').replace(/\b(\d+)\b/g, '<span class="rk-num">$1</span>');
    return `<div class="avg-code-note">JSON 预览 · 只读，来自 MW.S.tl.segments 实时映射</div><pre class="avg-code">${colored}</pre>`;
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

  /* ---------------- 预览：复用舞台 canvas ---------------- */
  function renderPreviewChrome() {
    const b = blockOf(A.preview.blockId) || blockByLine(S.selection.line);
    previewEl.innerHTML = `<div class="avg-head"><b>预览</b><span class="sp"></span>${A.debug?'':'<button id="swTrace" title="临时跳过一条指令，对照同帧画面">画面反查</button>'}<span id="avgSyncStatus">${A.debug ? '调试快照' : previewIsOn() ? '试播中' : '预览就绪'}</span></div>
      <div class="avg-preview-stage"><canvas id="avgMirror" width="960" height="540" class="avg-prev-canvas" title="点击查看影响画面的指令" aria-label="舞台画面镜像"></canvas></div>
      <div class="avg-prev-sub"><b>${b ? esc(b.title) : '未选中'}</b><p>${b ? esc(b.parsed?.cmd==='compose' ? b.text : b.raw.trimStart().startsWith('<') ? MW.CommandZh.show(b.raw) : b.text || b.raw) : esc(EMPTY.preview)}</p>
      <span class="avg-badge">${esc(fmtTime(S.time, S.tl ? S.tl.fps : 30))}</span>
      <button data-avg-act="${A.perfFullscreen?'perf-exit':'perf'}" title="${A.perfFullscreen?'返回剧本':'演出全屏'}">${A.perfFullscreen?'返回剧本':'全屏'}</button></div>`;
    startMirror();
  }
  function paintMirror() {
    if (!previewEl || S.mode !== 'avg' || !document.body.contains(previewEl)) return false;
    const src = $('#stageCanvas');
    if (!MW.Composer?.active && src && src.width && src.height) {
      root.querySelectorAll('#avgMirror,#avgDebugMirror').forEach((dst) => {
        try { dst.getContext('2d').drawImage(src, 0, 0, dst.width, dst.height); } catch (e) {}
      });
      return true;
    }
    return false;
  }
  function startMirror() {
    if (mirrorRAF) { cancelAnimationFrame(mirrorRAF); mirrorRAF = 0; }
    // 按需同步当前帧与后续 stage-drawn 事件，静止时零轮询拷贝开销
    paintMirror();
  }
  /** 演出时间轴面板已移除；预览时间徽标仍需随播放 / 选帧更新 */
  function updatePreviewTime() {
    if (!previewEl) return;
    const badge = previewEl.querySelector('.avg-prev-sub .avg-badge');
    if (badge) badge.textContent = fmtTime(S.time, S.tl ? S.tl.fps : 30);
  }
  /** 兼容旧链接 ?avgtlview=；演出时间轴已移除，保留无害入口 */
  function setTlView() {
    return false;
  }

  /* ---------------- 选择 / 联动 ---------------- */
  function followLine(b){
    if(!b||A.debug||A.perfFullscreen)return;
    const tab=A.openTabs.find(t=>t.id===A.activeTabId);
    if(tab&&(tab.kind==='chapter'?tab.id===b.chapterId:tab.id===b.fragmentId))return;
    const f=fragmentOf(b.fragmentId);if(!f)return;
    A.fragmentId=f.id;A.chapterId=f.chapterId;A.activeTabId=f.id;
    if(!A.openTabs.some(t=>t.id===f.id))A.openTabs.push({kind:'fragment',id:f.id,title:f.title});
  }
  function selectBlock(id, opts = {}) {
    const b = blockOf(id); if (!b) return;
    if (opts.add) {
      if (A.selected.includes(id)) A.selected = A.selected.filter((x) => x !== id); else A.selected.push(id);
    } else if (opts.range && A.anchor) {
      const list = visibleBlocks().map((x) => x.id);
      const a = list.indexOf(A.anchor), z = list.indexOf(id);
      if (a >= 0 && z >= 0) A.selected = list.slice(Math.min(a, z), Math.max(a, z) + 1);
      else A.selected = [id];
    } else A.selected = [id];
    if(opts.add&&!A.selected.includes(id)){
      const keep=blockOf(A.selected.at(-1));
      A.anchor=A.preview.blockId=keep?.id||'';
      if(keep)MW.selectLine(keep.line,{seek:false});
      renderSoon();return;
    }
    A.anchor = id; A.preview.blockId = id;
    if(!searchText)followLine(b);
    MW.selectLine(b.line, { seek: !opts.noSeek });
    renderSoon();
    if (!opts.noSeek) updatePreviewTime();
  }
  let e_shift = false;
  document.addEventListener('keydown', (e) => { e_shift = e.shiftKey; }, true);
  document.addEventListener('keyup', (e) => { e_shift = e.shiftKey; }, true);

  /* ---------------- 卡片编辑：增删改 / 复制粘贴 / 批量 ---------------- */
  function writeText(line, text) {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    MW.setLineText(line, text);
    rebuildSoon();
  }
  function writeRaw(line, raw) {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    MW.replaceLine(line, raw, 'AVG 改卡片');
    rebuildSoon();
  }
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
  function applyProp(prop,value) {
    if(A.debug) return;
    const sel=A.selected.map(blockOf).filter(Boolean);
    value=value.replace(/\r?\n/g,prop==='text'?'^':'');
    if (prop==='method'||prop==='effect') value=MW.CommandZh.readMethod(value);
    if (prop==='raw') value=MW.CommandZh.read(value);
    MW.mutateScript(a=>{
      for(const b of sel) {
        const raw=a[b.line-1], d=MW.dialogParts(raw);
        let next=raw;
        if(prop==='speaker' && value.trim()) {
          const who = MW.ScriptCard.normalizeSpeakers(value);
          if (who) next = raw.replace(/^(\s*)\[[^\]]+\]/, (_, lead) => `${lead}[${who}]`);
        }
        else if(prop==='text' && d) next=d.prefix+value+d.suffix;
        else if(prop==='method'&&d){
          const head=MW.SoundMagic.split(raw);
          next=head.head+head.audio.map(a=>a.tag).join('')+(value?`<${value}>`:'')+head.colon+head.suffix;
        }
        else if(prop==='method') next=raw.replace(/^(\[[^\]]+\]|<(?:background|bubble|animation)>)(?:<[^>]+>)?:/,(_,prefix)=>prefix+(value?`<${value}>`:'')+':');
        else if(prop==='effect' && d) next=d.prefix+d.text+(value?`<${value}>`:'')+d.suffix.replace(/^(?:<[^>]+>)+/,'');
        else if(prop==='target' && b.kind==='scene') next=raw.slice(0,raw.indexOf(':')+1)+value;
        else if(prop==='raw' && b.kind===sel[0].kind) next=value;
        a[b.line-1]=next;
      }
    },'修改卡片属性',{relocate:n=>n});rebuildSoon();
  }
  function deleteSelected() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    const lines = A.selected.map(blockOf).filter(Boolean).map((b) => b.line).sort((a, b) => b - a);
    if (!lines.length) return;
    const commit = () => {
      const removed=new Set(lines), positions=[0];
      let next=0;
      for(let n=1,length=S.doc.rgl.split('\n').length;n<=length;n++) positions[n]=removed.has(n)?0:++next;
      MW.mutateScript(a=>{lines.forEach(l=>a.splice(l-1,1))},'删除选中卡片',{select:Math.min(...lines),relocate:n=>positions[n]});
      A.selected = []; A.anchor = 0;
      buildModel(); render();
      MW.toast(`已删除 ${lines.length} 张卡片 · Ctrl+Z 可撤销`);
    };
    if (lines.length > 5) {
      MW.Dialogs.open({ title: '批量删除', eyebrow: 'AVG Studio', size: 'narrow',
        body: `<p>将删除 ${lines.length} 张卡片（第 ${lines.slice(-5).join('、')}… 等）。此操作可 Ctrl+Z 撤销。</p>`,
        footer: `<button class="btn ghost" data-close="1">取消</button><button class="btn danger" id="avgDelOk">删除 ${lines.length} 个</button>`,
        mount: (box) => { const b = box.querySelector('#avgDelOk'); if (b) b.onclick = () => { MW.Dialogs.close(); commit(); }; } });
    } else commit();
  }
  function duplicateSelected() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    const b = blockOf(A.selected[0] || A.preview.blockId); if (!b) return;
    MW.duplicateLine(b.line);
    A.selected = []; buildModel(); render(); MW.toast('已创建卡片副本');
  }
  function moveBlock(dir) {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    const b = blockOf(A.selected[0] || A.preview.blockId); if (!b) return;
    MW.moveLine(b.line, dir);
    A.anchor = 'blk-' + (b.line + dir); A.selected = [A.anchor];
    buildModel(); render();
  }
  function copyBlocks(cut) {
    clipboard = A.selected.map(blockOf).filter(Boolean).sort((a,b)=>a.line-b.line).map((b) => ({ raw: b.raw, line: b.line, overrides: MW.clone(MW.getOv(b.line)) }));
    if (!clipboard.length) return;
    if (cut) deleteSelected();
    MW.toast(`${cut ? '已剪切' : '已复制'} ${clipboard.length} 张卡片`);
  }
  function pasteBlocks() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    if (!clipboard.length) return;
    const anchor = blockByLine(S.selection.line) || blockOf(A.anchor || A.preview.blockId);
    let at = anchor ? anchor.line : Math.max(1, (S.doc.rgl || '').split('\n').length - 1);
    MW.mutateScript(a=>{a.splice(at,0,...clipboard.map(c=>MW.copyScriptLine(c.raw)))},'粘贴卡片',{select:at+1,relocate:n=>n>at?n+clipboard.length:n,afterApply:()=>clipboard.forEach((c,i)=>MW.cloneLineOverrideTo(at+i+1,c.overrides))});
    buildModel(); render(); MW.toast(`已粘贴 ${clipboard.length} 张卡片到锚点后`);
  }
  function navBlock(dir) {
    const list = visibleBlocks();
    if (!list.length) return;
    const cur = A.selected[0] || A.preview.blockId;
    let i = list.findIndex((b) => b.id === cur);
    i = clamp((i < 0 ? 0 : i) + dir, 0, list.length - 1);
    selectBlock(list[i].id);
    const safeId = (window.CSS && CSS.escape) ? CSS.escape(list[i].id) : list[i].id.replace(/["\\]/g, '');
    const el = blocksEl.querySelector(`[data-blk="${safeId}"]`);
    revealIn($('.avg-block-list',blocksEl),el);
  }
  function toastUndo(msg, undo) {
    const root = $('#toastRoot'); if (!root) return MW.toast(msg);
    const el = document.createElement('div');
    el.className = 'toast'; el.setAttribute('role', 'status');
    el.innerHTML = `<svg><use href="#i-check"/></svg><span>${esc(msg)}</span><button class="btn small ghost" style="margin-left:auto">撤销</button>`;
    root.appendChild(el);
    el.querySelector('button').onclick = () => { try { undo(); } catch (e) {} el.remove(); };
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 240); }, 4200);
  }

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
  function openInsertMenu(x, y, opts = {}) {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    closeMenus();
    const at = opts && Number.isInteger(opts.afterLine) ? opts.afterLine : null;
    insertMenu = { x: clamp(x || 260, 8, Math.max(8, window.innerWidth - 900)), y: clamp(y || 180, 8, Math.max(8, window.innerHeight - 340)), col: 0, row: 0, q: '', at };
    drawInsertMenu();
  }
  function drawInsertMenu() {
    if (!insertMenu || !root) return;
    const old = $('#avgInsertMenu', root); if (old) old.remove();
    const m = insertMenu;
    const keys=['db pb lxdh zs zjbj','xslh ydlh jsxc','hcj dzchcj txdj ycbj jttj fwjt mbhs mbdk','ycdks ycdjs tzhtyc sb zp xy gdqblj qyctt','bgm tbgm hzh bjsp zpsp tzsp','tzys pdds dd tz xl','btk zy zcyx','srhd zjms jxfz ztqlh tchd'];
    const recent=[...new Set(MW.lines().slice(0,S.selection.line).reverse().map(s=>MW.parseLine(s).speakers?.[0]?.name).filter(Boolean))].slice(0,5);
    const people=m.q.trim()?[...new Set([...recent,...MW.uniqueCharNames()])]:recent;
    const extra=[{name:'表情',code:'bq',act:'exp'},{name:'站位',code:'zw',act:'pos'},...people.map(name=>({name,code:MW.AvgTools.initials(name),text:()=>`[${name}]:新对白`}))];
    m.cols=INSERT_COLS.concat({name:m.q.trim()?'角色':'最近角色',items:extra});
    const q=m.q.trim().toLowerCase();
    const filtered=m.cols.map((col,ci)=>col.items.map((it,ri)=>({it,ri,ci})).filter(({it,ri})=>!q || `${it.name} ${it.code || keys[ci]?.split(' ')[ri]} ${it.hint||''}`.toLowerCase().includes(q)));
    m.matches=filtered.flat(); const cur=m.matches.find(a=>a.ci===m.col && a.ri===m.row) || m.matches[0];
    m.col=cur?.ci??-1; m.row=cur?.ri??-1;
    const cols=filtered.map((col,i)=>col.length?`<div><h5>${esc(m.cols[i].name)}</h5>${col.map(({it,ci,ri})=>`<button data-col="${ci}" data-row="${ri}" title="${esc(it.hint||'')}" class="${m.col===ci&&m.row===ri?'focus':''}">${esc(it.name)}</button>`).join('')}</div>`:'').join('');
    const wrap=document.createElement('div');wrap.id='avgInsertMenu';wrap.className='avg-insert';
    wrap.style.cssText=`position:fixed;left:${m.x}px;top:${m.y}px`;
    wrap.innerHTML=`<input id="avgInsertSearch" class="avg-input" aria-label="搜索指令" placeholder="搜名称或拼音首字母，例如：jt、bq、zw" style="grid-column:1/-1">${cols||'没有匹配的指令'}<div class="avg-insert-hint">方向键选择 · Enter 插入 · Esc 关闭</div>`;
    root.appendChild(wrap);wrap.style.left=Math.max(6,Math.min(m.x,innerWidth-wrap.offsetWidth-8))+'px';wrap.style.top=Math.max(6,Math.min(m.y,innerHeight-wrap.offsetHeight-8))+'px';
    const inp=$('#avgInsertSearch',wrap);inp.value=m.q;inp.focus();
    inp.oninput=e=>{if(e.isComposing)return;m.q=inp.value;m.row=-1;drawInsertMenu()};
    inp.onkeydown=e=>{if(!e.isComposing && ['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Enter','Escape'].includes(e.key)){e.stopPropagation();handleKey(e)}};
    $$('button[data-col]',wrap).forEach(b=>b.onclick=()=>doInsert(+b.dataset.col,+b.dataset.row));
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
  function closeMenus() {
    insertMenu = null;
    const m = $('#avgInsertMenu'); if (m) m.remove();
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
  function copyProps() {
    const b = blockOf(A.selected[0] || A.preview.blockId); if (!b) return;
    const ov = MW.getOv(b.line);
    const keys = Object.keys(ov).filter((k) => k !== 'line');
    clipboardProps = { changed: keys, values: Object.assign({}, ov), kind: b.kind };
    MW.toast(`已复制属性${keys.length ? `（${keys.join('、')}）` : '（无改动项）'}`);
  }
  function pasteProps() {
    if (!clipboardProps) return;
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    A.selected.map(blockOf).filter(Boolean).forEach((b) => MW.setOv(b.line, clipboardProps.values, { label: '粘贴卡片属性' }));
    MW.toast(`已把 ${clipboardProps.changed.length || 0} 项改动粘贴到 ${A.selected.length} 张卡片`);
  }
  function treeMenu(x, y, id) {
    const ch = chapterOf(id); const fr = fragmentOf(id);
    MW.showContext(x, y, [
      { label: ch ? (ch.disabled ? '启用此剧本' : '禁用此剧本') : '禁用所属剧本', icon: 'eye', action: () => toggleChapter(ch ? ch.id : fr.chapterId) },
      { label: '新建片段', icon: 'plus', action: () => newFragment(ch ? ch.id : fr.chapterId) },
      { label: '用所选新建目录', icon: 'folder', action: newFolder },
      { sep: true },
      { label: '在卡片区打开', icon: 'note', action: () => openTab(fr ? 'fragment' : 'chapter', id, (fr || ch).title) },
    ]);
  }
  function toggleChapter(id) {
    const ch = chapterOf(id); if (!ch) return;
    ch.disabled = !ch.disabled;
    if (ch.disabled) disabledChapters.add(id); else disabledChapters.delete(id);
    try { localStorage.setItem('mw.avgDisabled', JSON.stringify([...disabledChapters])); } catch (e) {}
    MW.toast(`${ch.title} 已${ch.disabled ? '禁用（卡片区隐藏）' : '启用'}`);
    renderSoon();
  }
  async function newFragment(chapterId) {
    const ch=chapterOf(chapterId);if(!ch) return;
    const title='片段 '+(fragments.filter(f=>f.chapterId===ch.id).length+1);
    let at=ch.end;const a=MW.lines();while(at>ch.start && /^(?:\s*$|#e\b|#\s*(?:机位|mw-(?:pos|track)):)/.test(a[at-1])) at--;
    await MW.mutateScript(arr=>{arr.splice(at,0,'# mw-fragment '+title,`[${firstCast()}]:新对白`);},'新建片段',{select:at+2});
    MW.AVG.enter();MW.selectLine(at+2);
  }
  function newFolder() {
    const line=Math.min(...A.selected.map(blockOf).filter(Boolean).map(b=>b.line));
    if(!Number.isFinite(line))return MW.toast('先选中一条内容','warn');
    MW.insertLineBefore(line,'#s 新剧本','从所选位置新建剧本').then(()=>MW.AVG.enter());
  }

  function cycleView(dir = 1) {
    const i = VIEWS.findIndex((v) => v.id === A.view);
    A.view = VIEWS[(i + dir + VIEWS.length) % VIEWS.length].id;
    try { localStorage.setItem('mw.avgView', A.view); } catch (e) {}
    MW.toast(`卡片视图：${VIEWS.find((v) => v.id === A.view).name} · 选中与预览保持不变`);
    renderSoon();
  }
  function setView(id) {
    if (!VIEWS.some((v) => v.id === id)) return;
    A.view = id;
    try { localStorage.setItem('mw.avgView', id); } catch (e) {}
    renderSoon();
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
  function setLayout(layout) {
    if (layout !== 'basic' && layout !== 'advanced') return;
    if (layout === A.layout) return;
    const snap = { selected: A.selected.slice(), blockId: A.preview.blockId, view: A.view, tab: A.activeTabId };
    A.layout = layout;
    document.body.dataset.avgLayout = layout;
    try { localStorage.setItem('mw.avgLayout', layout); } catch (e) {}
    render();
    A.selected = snap.selected.filter((id) => blockOf(id));
    A.preview.blockId = snap.blockId && blockOf(snap.blockId) ? snap.blockId : A.preview.blockId;
    A.view = snap.view; A.activeTabId = snap.tab;
    renderSoon();
    MW.toast(`已切到${layout === 'advanced' ? '高级' : '基础'}布局：选择与预览保持不变`);
  }
  function setDebug(on) {
    if (!!on === !!A.debug) return;
    if (on) {
      debugSnapshot = { line:S.selection.line,time:S.time,view: A.view, layout: A.layout, selected: A.selected.slice(), tab: A.activeTabId, blockId: A.preview.blockId, label: ($('#avgModeLabel') || {}).textContent };
      A.preview.playing = false; previewRange = null;
      A.debug = true; A.perfFullscreen = false; MW.play();
      avgLogs = [`[debug] 进入快照 · ${Date.now()}`, `[debug] 段落 ${A.chapterId || '-'} / ${A.fragmentId || '-'}`];
      MW.toast('调试运行：剧本已快照隔离，写操作禁用，Esc 停止');
    } else {
      MW.pause(); A.debug = false;
      if (debugSnapshot) {
        S.selection.line=debugSnapshot.line;MW.seekFrame(debugSnapshot.time,{select:false});
        A.view = debugSnapshot.view; A.layout = debugSnapshot.layout; A.selected = debugSnapshot.selected;
        A.activeTabId = debugSnapshot.tab; A.preview.blockId = debugSnapshot.blockId;
        try { localStorage.setItem('mw.avgLayout', A.layout); } catch (e) {}
      }
      debugSnapshot = null;
      MW.toast('已停止调试，回到进入前的视图与选中');
    }
    render();
    // boot 的 updateChrome 会把状态栏写回「就绪」，下一拍再补一次调试态文案
    setTimeout(() => updateDebugChrome(), 0);
  }
  function setPerf(on) {
    if (!!on === !!A.perfFullscreen) return;
    if (on) {
      perfSnapshot = { selected: A.selected.slice(), blockId: A.preview.blockId, view: A.view };
      A.perfFullscreen = true; A.debug = false;
      MW.toast('演出全屏：Esc 或「返回剧本」退出');
    } else {
      A.perfFullscreen = false;
      if (perfSnapshot) { A.selected = perfSnapshot.selected; A.preview.blockId = perfSnapshot.blockId; }
      perfSnapshot = null;
    }
    render();
  }
  /** 调试态：左栏 = 控制台，中栏 = 大预览，右栏保留检查器，底轴不变 */
  /** 调试控制台：把配置值压成一行摘要，避免整段 JSON 淹没面板 */
  function briefVal(v) {
    if (v == null) return '—';
    if (Array.isArray(v)) return `数组 [${v.length}]`;
    if (typeof v === 'object') {
      const n = Object.keys(v).length;
      const sample = Object.keys(v).slice(0, 3).map((k) => `${k}=${briefVal(v[k])}`).join(', ');
      return `对象 {${n}}${n ? ' · ' + sample : ''}`;
    }
    const s = String(v);
    return s.length > 40 ? s.slice(0, 38) + '…' : s;
  }
  function renderDebugPanes() {
    const assets = (S.tl && S.tl.assets) || [];
    // assets 是路径字符串数组（Vec<String>），按扩展名归类统计，避免逐条 dump 淹没面板
    const byExt = {};
    assets.forEach((p) => {
      const ext = (String(p).split('.').pop() || '其他').toLowerCase().slice(0, 5);
      byExt[ext] = (byExt[ext] || 0) + 1;
    });
    const assetLines = Object.keys(byExt).slice(0, 10).map((ext) => `${ext} × ${byExt[ext]}`);
    const cfg = (S.doc && S.doc.config) || {};
    const varLines = Object.keys(cfg).slice(0, 14).map((k) => `${k} = ${briefVal(cfg[k])}`);
    treeEl.innerHTML = `<div class="avg-head"><b>调试控制台</b><span class="sp"></span><button data-avg-act="debug-stop">停止</button></div>
      <div class="avg-debug-console">
        <h5>变量 <span class="dbg-count">${Object.keys(cfg).length}</span></h5><pre>${varLines.length ? esc(varLines.join('\n')) : '（无自定义变量）'}</pre>
        <h5>资源 <span class="dbg-count">${assets.length}</span></h5><pre>${assetLines.length ? esc(assetLines.join('\n')) : esc(EMPTY.resource)}</pre>
        <h5>日志 <span class="dbg-count">${avgLogs.length}</span></h5><pre>${avgLogs.length ? esc(avgLogs.slice(-12).join('\n')) : esc(EMPTY.console)}</pre>
      </div>`;
    blocksEl.innerHTML = `<div class="avg-head"><b>调试运行 · 大预览</b><span class="sp"></span>
        <button data-avg-act="debug-stop">停止 Esc</button></div>
      <div class="avg-debug-stage"><canvas id="avgDebugMirror" width="1280" height="720" aria-label="调试大预览"></canvas></div>
      <div class="avg-prev-sub">${esc((blockOf(A.preview.blockId) || {}).text || '调试快照：写操作已禁用')}</div>`;
    startMirror();
  }
  function updateDebugChrome() {
    const debugText = A.debug
      ? `调试中 · ${(chapterOf(A.chapterId) || {}).title || '全部剧本'} / ${(fragmentOf(A.fragmentId) || {}).title || '全片'} · ${fmtTime(S.tl ? S.tl.totalFrames : 0, S.tl ? S.tl.fps : 30)}`
      : '';
    // 写在 body 上，main.js 的 updateChrome 后续覆盖时也能读回（避免异步顺序导致文案丢失）
    document.body.dataset.avgStatus = debugText;
    const st = $('#stStatus');
    if (st && debugText) st.textContent = debugText;
    root.querySelectorAll('[data-avg-write]').forEach((b) => {
      b.disabled = A.debug; b.title = A.debug ? '调试快照中：只读' : (b.dataset.tip || '');
    });
  }

  /* ---------------- 帮助 / Esc 栈 ---------------- */
  function showHelp() {
    const rows = [
      ['3', '进入 AVG 模式'],
      ['F5 / Shift+F5', '调试运行 / 模拟游玩'],
      ['Ctrl/⌘+F / P', '顶部搜索'],
      ['Alt+V', '循环四视图'], ['Alt+L', '切换布局'],
      ['Tab', '七类卡片插入菜单'],
      ['Ctrl/⌘+A', '全选当前片段的卡片'],
      ['Ctrl/⌘+D', '创建副本'], ['Ctrl/⌘+C/X/V', '复制 / 剪切 / 粘贴'],
      ['Ctrl/⌘+W', '关闭当前页签'], ['Ctrl/⌘+Enter', '调试运行 / 停止'],
      ['Alt+↑ / ↓', '移动卡片'], ['↑ / ↓', '上一个 / 下一张卡片'],
      ['Delete / Backspace', '删除选中卡片'], ['Esc', '菜单 → 弹层 → 调试 → 焦点 → 清除选中'],
    ];
    MW.Dialogs.open({ title: 'AVG 快捷键', eyebrow: 'AVG Studio', size: 'narrow',
      body: `<div class="kv-table"><table>${rows.map(([k, d]) => `<tr><td><span class="kbd">${esc(k)}</span></td><td>${esc(d)}</td></tr>`).join('')}</table></div>` });
  }
  function handleEsc() {
    if (insertMenu) { closeMenus(); return true; }
    const modal = $('#modalRoot');
    if (modal && modal.classList.contains('open')) return false; // dialogs.js 自己处理
    if (A.debug) { setDebug(false); return true; }
    if (A.perfFullscreen) { setPerf(false); return true; }
    if (continuous) { continuous = null; MW.toast('已退出连续对话'); return true; }
    if (document.body.dataset.focus) { MW.clearFocus(); return true; }
    if (A.selected.length) { A.selected = []; renderSoon(); return true; }
    return false;
  }

  /* ---------------- 键盘：返回 true 表示已消费 ---------------- */
  function handleKey(e) {
    const mod = e.ctrlKey || e.metaKey;
    const k = String(e.key).toLowerCase();
    if(A.debug && !['F5','Escape'].includes(e.key) && !(mod && k==='enter')) return false;
    if (insertMenu) {
      // 顶部搜索框可以自由输入；只有导航键 / Enter / Esc 交给菜单
      const inSearch = e.target && e.target.id === 'avgInsertSearch';
      if (inSearch && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(e.key)) return false;
      if (e.key.startsWith('Arrow')) {
        e.preventDefault();const m=insertMenu, all=m.matches;if(!all.length) return true;
        const dir=['ArrowLeft','ArrowUp'].includes(e.key)?-1:1;
        const index=all.findIndex(a=>a.ci===m.col&&a.ri===m.row);
        let i=(index+dir+all.length)%all.length;
        if(['ArrowLeft','ArrowRight'].includes(e.key))while(i!==index && all[i].ci===m.col)i=(i+dir+all.length)%all.length;
        m.col=all[i].ci;m.row=all[i].ri;drawInsertMenu();return true;
      }
      if (e.key === 'Enter') { e.preventDefault(); doInsert(insertMenu.col, insertMenu.row); return true; }
      if (e.key === 'Escape') { e.preventDefault(); closeMenus(); return true; }
      return true; // 菜单打开时吞掉所有其它键
    }
    if (e.key === 'Escape') return handleEsc();
    // —— 官方《快捷键速查》：运行与调试 ——
    if (e.key === 'F5') {
      e.preventDefault();
      if (e.shiftKey) { // Shift+F5 模拟游玩：以调试态呈现，标注模拟
        setDebug(true); MW.toast('模拟游玩：按玩家视角预览，不显示调试面板', 'ok', 1800);
      } else setDebug(!A.debug); // F5 进入/退出调试
      return true;
    }
    // Ctrl+F / Ctrl+P：聚焦剧本树搜索（官方"顶部搜索"在 Story 编辑器内查找卡片/资源）
    if (mod && (k === 'f' || k === 'p')) {
      e.preventDefault();
      const inp = $('#avgSearch'); if (inp) inp.focus();
      return true;
    }
    if (mod && k === 'enter') { e.preventDefault(); setDebug(!A.debug); return true; }
    if (mod && k === 'w') { e.preventDefault(); if (A.activeTabId) closeTab(A.activeTabId); return true; }
    if (mod && k === 'a') { // Ctrl+A：全选当前片段的卡片（官方演出段/编辑器全选）
      e.preventDefault();
      A.selected = blocks.filter((b) => !A.fragmentId || b.fragmentId === A.fragmentId).map((b) => b.id);
      if (A.selected.length) MW.toast(`已选 ${A.selected.length} 张卡片`, 'ok', 1200);
      renderSoon(); return true;
    }
    if (mod && k === 'd') { e.preventDefault(); duplicateSelected(); return true; }
    if (mod && k === 'c') { copyBlocks(false); return true; }
    if (mod && k === 'x') { copyBlocks(true); return true; }
    if (mod && k === 'v') { pasteBlocks(); return true; }
    if (e.altKey && k === 'v') { e.preventDefault(); cycleView(1); return true; }
    if (e.altKey && k === 'l') { e.preventDefault(); setLayout(A.layout === 'advanced' ? 'basic' : 'advanced'); return true; }
    if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); moveBlock(-1); return true; }
    if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); moveBlock(1); return true; }
    const inBlocks = !!(e.target && e.target.closest && e.target.closest('#avgBlocks'));
    if (e.key === 'Tab' && inBlocks) { e.preventDefault(); const r = blocksEl.getBoundingClientRect(); openInsertMenu(r.left + 24, r.top + 90); return true; }
    if (inBlocks && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); navBlock(e.key === 'ArrowDown' ? 1 : -1); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!inBlocks && !A.selected.length) return false;
      e.preventDefault(); deleteSelected(); return true;
    }
    if (continuous && e.key === 'Enter' && !e.shiftKey && inBlocks) {
      e.preventDefault();
      if (e.target && e.target.matches('input,textarea') && !String(e.target.value || '').trim()) {
        continuous = null; MW.toast('已退出连续对话（空行 Enter）'); renderSoon(); return true;
      }
      const raw = `[${continuous.speaker}]:`;
      const anchor = blockByLine(S.selection.line) || blockOf(A.anchor || A.preview.blockId);
      MW.insertLine(anchor?.line||S.selection.line,raw,'连续对话').then(()=>{MW.AVG.enter();requestAnimationFrame(()=>blocksEl.querySelector(`[data-edit="${S.selection.line}"]`)?.focus())});
      return true;
    }
    return false;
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
        const epName = (S.source && S.source.episode) || (S.doc && S.doc.meta && S.doc.meta.name) || '当前剧本';
        if (name === epName) {
          const ch = chapters[0];
          if (ch) openTab('chapter', ch.id, ch.title);
        } else if (window.MWEcho && window.MWEcho.openScript) {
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
        return;
      }
      const view = e.target.closest('[data-view]');
      if (view) { setView(view.dataset.view); return; }
      const tab = e.target.closest('[data-open]');
      if (tab) { const t = A.openTabs.find((x) => x.id === tab.dataset.open); if (t) openTab(t.kind, t.id, t.title); return; }
      const close=e.target.closest('[data-close]'); if(close){closeTab(close.dataset.close);return;}
      const blk = e.target.closest('[data-blk]');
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
      const pos = e.target.closest('[data-pos-dist]');
      const b = blockOf(A.selected[0]);
      if (pos && b && !A.debug) { MW.CharStage.PosState.setBoth(b.line, pos.dataset.posDist, pos.dataset.posKey); return; }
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
      const fade=e.target.closest('[data-avg-fade]');
      if(fade){const b=blockOf(A.selected[0]);if(b&&!A.debug)MW.setLineFade(b.line,Number(fade.value));return;}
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

    MW.on('compiled', () => { appendShortcuts(); if (S.mode==='avg'&&!isTypingInAvg()) { buildModel(); renderSoon();setTimeout(() => updateDebugChrome(), 0); } });
    MW.on('doc', change => {
      if(S.mode!=='avg'||isTypingInAvg())return;
      buildModel();
      if(change?.history){
        const b=blockByLine(S.selection.line);
        A.selected=change.avgSelection?.slice()??(b?[b.id]:[]);
        A.anchor=A.preview.blockId=b?.id||A.selected[0]||'';revealBlock=false;
        if(!searchText)followLine(b);
      }
      renderSoon();
    });
    MW.on('selection', event => {
      if (S.mode !== 'avg' || isTypingInAvg()) return;
      const b = blockByLine(S.selection.line);
      if(b&&!A.selected.includes(b.id)){
        if(searchText&&!visibleBlocks().some(x=>x.id===b.id))searchText='';
        if(!searchText)followLine(b);
        revealBlock=event?.reveal!==false;
        A.selected=[b.id]; A.anchor=A.preview.blockId=b.id;renderSoon();
      }
    });
    MW.on('tick', () => {
      if (S.mode !== 'avg') return;
      A.preview.frame = S.time; updatePreviewTime();
      paintAvgProgress();
      // 试播只播当前选择的本段：到本段末尾自动停在该段最后一帧。
      if (S.playing && A.preview.playing && previewRange && !A.debug && !A.perfFullscreen && S.time >= previewRange.to) {
        S.time = clamp(Math.max(previewRange.from, previewRange.to - 1), 0, Math.max(0, (S.tl?.totalFrames || 1) - 1));
        MW.pause();
        MW.Stage?.invalidate?.();
        MW.Stage?.draw?.(S.time);
        updatePreviewTime();
      }
    });
    MW.on('stage-drawn', () => { if (S.mode === 'avg') paintMirror(); });
    MW.on('command-language', () => { if (S.mode==='avg') { buildModel(); renderSoon(); } });
    MW.on('script-selected', (info) => {
      const ep = info && info.episode;
      if (!ep && !(S.mode === 'normal')) return;
      if (S.ui) S.ui.pendingScriptReveal = ep || ((S.source && S.source.episode) || '');
      if (S.mode === 'avg') renderSoon();
    });
    MW.on('playhead-line', seg => {
      if (S.mode !== 'avg' || !seg) return;
      if (A.preview.playing) paintPreviewCaption(seg.line);
      followPlayback(seg.line);
    });
    MW.on('playing', () => {
      syncAvgFollowBtn(); syncPreviewPlayBtn(); paintAvgProgress();
      if (S.mode === 'avg' && S.playing && !A.debug && !A.perfFullscreen) {
        if (!A.preview.playing) {
          A.preview.playing = true;
          previewRange = activeSegmentRange();
          if (previewRange && (S.time < previewRange.from || S.time >= previewRange.to)) {
            S.time = clamp(previewRange.from, 0, Math.max(0, (S.tl?.totalFrames || 1) - 1));
            MW.Stage?.invalidate?.();
          }
        }
        if (avgFollowReady()) {
          const line = MW.FollowPlay?.line() || 0;
          if (line) followPlayback(line);
        } else paintAvgFollow();
      } else {
        A.preview.playing = false; previewRange = null;
        paintAvgFollow();
      }
    });
    MW.on('follow-play', () => {
      syncAvgFollowBtn(); paintAvgProgress();
      if (S.mode !== 'avg') return;
      if (avgFollowReady()) {
        const line = MW.FollowPlay?.line() || 0;
        if (line) followPlayback(line);
      } else paintAvgFollow();
    });
    MW.on('mode', () => {
      renderSoon(); syncAvgFollowBtn(); syncPreviewPlayBtn();
      if (S.mode !== 'avg') { A.preview.playing = false; previewRange = null; return; }
      if (S.playing && !A.debug && !A.perfFullscreen && !A.preview.playing) {
        A.preview.playing = true;
        previewRange = activeSegmentRange();
      }
      if (MW.S.playing && followEnabled() && !A.debug && !A.perfFullscreen && !searchText && (A.view==='card'||A.view==='text')) {
        const line = MW.FollowPlay?.line() || 0;
        if (line) followPlayback(line);
      } else paintAvgFollow();
    });
  }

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
