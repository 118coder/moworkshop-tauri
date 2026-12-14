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

  /* ---------------- 兜底骨架：放在所有 <link> 之前，CSS 线的 avg-studio.css 会覆盖 ---------------- */
  function injectFallback() {
    if (document.getElementById('avgFallback')) return;
    const st = document.createElement('style');
    st.id = 'avgFallback';
    st.textContent = `
    @layer avgFallback {
    #avgStudio{position:fixed;inset:92px 0 26px 0;z-index:60;display:none;grid-template-columns:230px minmax(360px,1fr) 320px 250px;grid-template-rows:1fr 188px;gap:1px;background:rgba(0,0,0,.35);font-size:12px;color:#e8e8e8}
    body[data-mode="avg"] #avgStudio{display:grid}
    #avgStudio>*{background:#15171b;min-width:0;min-height:0;overflow:auto}
    #avgTree{grid-column:1;grid-row:1}#avgBlocks{grid-column:2;grid-row:1;display:flex;flex-direction:column}
    #avgPreview{grid-column:3;grid-row:1}#avgInspector{grid-column:4;grid-row:1}
    #avgTimeline{grid-column:1/-1;grid-row:2;overflow:hidden}
    .avg-head{display:flex;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid rgba(255,255,255,.08);flex-wrap:wrap}
    .avg-head .sp{flex:1}.avg-head button,.avg-toolbar button,.avg-tabs button{background:#252a31;color:#cfd4dc;border:1px solid #343b45;border-radius:6px;padding:4px 8px;font-size:11px;cursor:pointer}
    .avg-head button.active,.avg-tabs button.active{background:#2f6fed;color:#fff;border-color:#2f6fed}
    .avg-head input{background:#0e1013;color:#dfe3e8;border:1px solid #343b45;border-radius:6px;padding:4px 8px;font-size:11px;min-width:0}
    body[data-focus="stage"] #scriptDock,body[data-focus="stage"] #timelineWrap,
    body[data-focus="script"] #stageArea,body[data-focus="script"] #timelineWrap,
    body[data-focus="timeline"] #stageArea,body[data-focus="timeline"] #scriptDock{display:none}
    body[data-focus-insp="1"] #inspector{width:0;overflow:hidden}
    .script-dock.collapsed .dock-body{display:none}
    .avg-debug-stage{flex:1;display:grid;place-items:center;background:#000;min-height:0}
    .avg-debug-stage canvas{max-width:100%;max-height:100%}
    .avg-debug-console pre{font:11px/1.5 "JetBrains Mono",Consolas,monospace;white-space:pre-wrap;word-break:break-all;background:#0e1013;padding:8px;border-radius:6px;max-height:160px;overflow:auto}
    .avg-item{padding:6px 9px;cursor:pointer;border-left:2px solid transparent}
    .avg-item:hover{background:rgba(255,255,255,.05)}.avg-item.selected{background:rgba(47,111,237,.16);border-left-color:#4d8bff}
    .avg-item.disabled{opacity:.45;text-decoration:line-through}.avg-item .sub{opacity:.55;font-size:10px;margin-left:6px}
    .avg-tabs{display:flex;gap:4px;padding:6px 8px;overflow-x:auto;border-bottom:1px solid rgba(255,255,255,.08)}
    .avg-list{flex:1;overflow:auto;padding:8px;display:flex;flex-direction:column;gap:6px}
    .avg-blk{border:1px solid #323840;border-radius:8px;padding:8px 10px;background:#1b1e23;cursor:pointer}
    .avg-blk:hover{border-color:#4b5563}.avg-blk.selected{border-color:#4d8bff;box-shadow:0 0 0 1px rgba(77,139,255,.35) inset}
    .avg-blk .hd{display:flex;gap:8px;font-size:10px;opacity:.75;margin-bottom:5px}
    .avg-blk .hd .kind{border-radius:4px;padding:0 5px;background:#2c3440}.avg-blk input,.avg-blk textarea{width:100%;background:#0e1013;border:1px solid #343b45;color:#e6e8eb;border-radius:5px;padding:4px 6px;font-size:12px}
    .avg-empty{padding:22px 14px;text-align:center;opacity:.5;font-size:11px;line-height:1.7}
    .avg-code{font:11px/1.6 "JetBrains Mono",Consolas,monospace;white-space:pre-wrap;padding:10px;color:#cfd6df}
    .avg-prev-canvas{width:100%;display:block;background:#000}.avg-prev-sub{padding:8px 10px;line-height:1.7}
    .avg-field{display:flex;flex-direction:column;gap:4px;margin:8px 10px}.avg-field label{font-size:10px;opacity:.6}
    .avg-field input,.avg-field textarea,.avg-field select{background:#0e1013;border:1px solid #343b45;color:#e6e8eb;border-radius:5px;padding:5px 7px;font-size:12px}
    .avg-tl-head{display:flex;gap:8px;align-items:center;padding:5px 10px;border-bottom:1px solid rgba(255,255,255,.08)}
    .avg-tl-body{display:flex;height:calc(100% - 30px)}.avg-tl-gutter{width:78px;flex:none;border-right:1px solid rgba(255,255,255,.08)}
    .avg-tl-gutter div{padding:0 8px;border-bottom:1px solid rgba(255,255,255,.05);font-size:10px;opacity:.7;display:flex;align-items:center}
    .avg-tl-scroll{flex:1;overflow:auto;position:relative}.avg-tl-content{position:relative;height:100%}
    .avg-clip{position:absolute;height:16px;border-radius:3px;background:#35508a;color:#fff;font-size:9px;overflow:hidden;white-space:nowrap;padding:1px 4px;cursor:grab}
    .avg-playhead{position:absolute;top:0;bottom:0;width:1px;background:#ff6b6b;pointer-events:none}
    .avg-menu{position:fixed;z-index:200;background:#20242b;border:1px solid #3b424d;border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.5);padding:4px;min-width:190px}
    .avg-menu button{display:block;width:100%;text-align:left;background:none;border:0;color:#dfe3e8;padding:6px 9px;font-size:11px;border-radius:5px;cursor:pointer}
    .avg-menu button:hover{background:#2f6fed}.avg-insert{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px;padding:10px;position:absolute;z-index:120;background:#1a1e24;border:1px solid #39414c;border-radius:8px;box-shadow:0 12px 40px rgba(0,0,0,.6);max-width:calc(100vw - 80px);max-height:70vh;overflow-y:auto}
    .avg-insert h5{margin:0 0 6px;font-size:11px;color:#7fa8ff}.avg-insert button{display:block;width:100%;text-align:left;background:#242a32;border:1px solid #343b45;color:#d6dbe2;border-radius:5px;padding:5px 7px;font-size:11px;margin-bottom:4px;cursor:pointer}
    .avg-insert button.focus{background:#2f6fed;color:#fff}.avg-badge{font-size:10px;border-radius:999px;padding:1px 6px;background:#2c3440}
    }
    `;
    document.head.insertBefore(st, document.head.firstChild);
  }
  injectFallback();

  /* ---------------- 常量 ---------------- */
  const EMPTY = {
    chapter: '还没有章节。在剧本里写一行 #s 章节名，或先导入一本剧本。',
    fragment: '这一章还没有片段。场景切换（<background>）会自动分出新的片段。',
    block: '没有可编辑的卡片。写一句台词，或点「插入卡片」。',
    unselected: '未选中卡片 · 点一张卡片开始编辑，检查结果与舞台预览会同步过来。',
    preview: '预览未就绪：先选中一个有画面的卡片，右侧会复用舞台画面。',
    perf: '还没有演出轨道。给镜头 / 特效写一行指令，演出轨就会出现。',
    search: '没有匹配的章节、片段或卡片。换个关键词试试。',
    reference: '引用来源：本卡片没有引用素材。插入 <background> / 语音后这里会显示出处。',
    resource: '持续资源：本段没有持续播放的 BGM 或效果音。',
    console: '调试控制台还没有日志。进入调试后，选一句台词即可看到变量与资源快照。',
    timeline: '时间轴是空的。写入第一句台词后，这里会长出六轨演出带。',
  };
  const VIEWS = [
    { id: 'card', name: '卡片' }, { id: 'text', name: '纯文本' }, { id: 'renpy', name: "Ren'Py" }, { id: 'json', name: 'JSON' },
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
      { name: '章节标记', hint: 'AVG 的章节从这里开始', text: () => '#s 新章节' },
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
      { name: '特写道具', hint: '把道具放到舞台上', text: () => '<prop>:道具名' },
      { name: '移除背景', hint: '回到黑场', text: () => '<background>:black' },
      { name: '镜头推近', hint: '30 帧慢慢推上去', text: () => '<camera>:push,amount=1.2,dur=30' },
      { name: '复位镜头', hint: '回到默认构图', text: () => '<camera>:reset' },
      { name: '幕布·合上', hint: '黑场换景的第一步', text: () => '<curtain>:close,mode=full' },
      { name: '幕布·打开', hint: '和合上成对', text: () => '<curtain>:open,mode=full' },
    ] },
    { key: 'perf', name: '演出编排', items: [
      { name: '演出段·开始', hint: '段内指令按时刻并行；loop=1 是后台循环', text: () => '<perf>:start,name=新演出' },
      { name: '演出段·结束', hint: '和开始成对', text: () => '<perf>:end' },
      { name: '停止后台演出', hint: '停掉 loop=1 的段', text: () => '<perf>:stop,name=新演出' },
      { name: '闪白', hint: '回忆切入、雷光', text: () => '<fx>:flash' },
      { name: '震屏', hint: '冲击、重击', text: () => '<fx>:shake,strength=16,dur=24' },
      { name: '下雨', hint: '持续下雨，用「停止粒子」结束', text: () => '<particle>:rain_m' },
      { name: '关掉全部滤镜', hint: '镜头和幕布不动', text: () => '<fx>:clear' },
      { name: '去演出台挑…', hint: '116 种效果，能调参数、存预设', act: 'stage' },
    ] },
    { key: 'av', name: '声音视频', items: [
      { name: 'BGM', hint: '开始播放背景音乐', text: () => '<BGM>:音乐名' },
      { name: '停 BGM', hint: '停掉当前背景音乐', text: () => '<BGM>:stop' },
      { name: '画中画', hint: '选本地视频，在右上角叠加小窗', act: 'pip' },
      { name: '背景视频', hint: '铺满背景，剧情继续', text: () => '<video>:bg,video/clip.mp4' },
      { name: '整屏视频', hint: '剧情暂停 150 帧', text: () => '<video>:video/clip.mp4,dur=150' },
      { name: '停止视频', hint: '收起视频', text: () => '<video>:stop' },
    ] },
    { key: 'logic', name: '逻辑流程', items: [
      { name: '调整语速', hint: '每分钟字数', text: () => '<set:speech_speed>:220' },
      { name: '片段定时', hint: '让下一条在第 15 帧开始', text: () => '<at>:15' },
      { name: '等待', hint: '等 30 帧（1 秒）', text: () => '<wait>:30' },
      { name: '掷骰', hint: '名称、面数、目标、出目', text: () => '<dice>:(侦查,100,45,17)' },
      { name: '血量', hint: '角色、上限、起点、终点', text: () => `<hitpoint>:(${firstCast()},100,45,17)` },
    ] },
    { key: 'ui', name: '界面平台', items: [
      { name: '标题卡', hint: '章节标题演出', text: () => '<title>:第一章 · 抵达' },
      { name: '眨眼', hint: '闭眼再睁开', text: () => '<curtain>:blink' },
      { name: '转场·圆形', hint: '下一张背景从圆撑开', text: () => '<transition>:iris,frames=30' },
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
  const KIND_LABEL = { dialog: '对白', narration: '旁白', scene: '场景', perf: '演出', logic: '逻辑', note: '备注', extend: '扩展', raw: '原文' };

  /* ---------------- 状态 ---------------- */
  function freshState() {
    let view = 'card', layout = 'advanced', tlView = 'free';
    try {
      const v = localStorage.getItem('mw.avgView'); if (VIEWS.some((x) => x.id === v)) view = v;
      const l = localStorage.getItem('mw.avgLayout'); if (l === 'basic' || l === 'advanced') layout = l;
      const t = localStorage.getItem('mw.avgTlView'); if (['free', 'cue', 'script'].includes(t)) tlView = t;
    } catch (e) {}
    return {
      chapterId: '', fragmentId: '', openTabs: [], activeTabId: '', selected: [], anchor: 0,
      view, layout, tlView, debug: false, perfFullscreen: false,
      preview: { frame: 0, blockId: '', playing: false, inherit: true, zoom: 1 },
      restoredFragment: false,
    };
  }
  if (!S.avg) S.avg = freshState();
  const A = S.avg;
  MW.on('project',()=>{
    clearTimeout(syncTimer);cancelAnimationFrame(renderRAF);cancelAnimationFrame(timelineRAF);renderRAF=timelineRAF=0;searchText='';continuous=null;
    clipboard=[];clipboardProps=null;timelineMemo=null;wheelLeft=null;disabledChapters.clear();Object.assign(A,freshState());
  });

  let root, treeEl, blocksEl, previewEl, inspectorEl, timelineEl;
  let chapters = [], fragments = [], blocks = [];
  let disabledChapters = new Set();
  let treeCollapsed = false;
  let searchText = '';
  let menu = null, insertMenu = null, clipboard = [], clipboardProps = null;
  let continuous = null;
  let debugSnapshot = null, perfSnapshot = null;
  let mirrorRAF = 0, syncTimer = null, renderRAF = 0, timelineRAF = 0;
  let avgLogs = [];
  let built = false;
  let shortcutsAdded = false;

  /** 让全局「?」快捷键表也能查到 AVG 新增键位 */
  function appendShortcuts() {
    if (shortcutsAdded || !S.catalog) return;
    if (!Array.isArray(S.catalog.shortcuts)) S.catalog.shortcuts = [];
    [
      ['3', 'AVG 模式 · 章节 → 片段 → 卡片'], ['4', '演出台 · 挑效果、调参数、存预设'],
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

  /* ---------------- 模型：真实剧本 → 章节 / 片段 / 卡片 ---------------- */
  function buildModel() {
    const rgl = ((S.doc && S.doc.rgl) || '').split('\n');
    const times = (S.tl && S.tl.stmts) || [];
    const segs = rgl.map((raw, i) => ({ ...times[i], raw, line:i+1, kind:MW.parseLine(raw).type })).filter(s=>!/^\s*#\s*(?:机位:|mw-(?:pos:|track:|dialog:|fragment\b))/i.test(s.raw));
    const ep = (S.source && S.source.episode) || (S.doc && S.doc.meta && S.doc.meta.name) || '当前工程';

    // 章节：优先剧本里的 #s 行，其次 timeline.chapters，最后退化成单章（用 episodes 命名）
    chapters = [];
    rgl.forEach((line, i) => {
      const p = MW.parseLine(line);
      if (p.type === 'comment' && p.chapter) {
        const id = 'ch-' + (i + 1);
        chapters.push({ id, line: i + 1, start: i + 1, end: rgl.length, title: p.title || `章节 ${chapters.length + 1}`, episode: ep, disabled: disabledChapters.has(id) });
      }
    });
    if (chapters.length && chapters[0].start>1) chapters[0].start=1;
    if (chapters.length) chapters.forEach((c, i) => { if (i < chapters.length - 1) c.end = chapters[i + 1].line - 1; });
    else {
      const tcs = (S.tl && S.tl.chapters) || [];
      if (tcs.length) chapters = tcs.map((c, i) => ({ id: 'ch-' + (i + 1), line: c.line || 1, start: c.line || 1, end: rgl.length, title: c.title || `章节 ${i + 1}`, episode: ep, disabled: false }));
      else chapters = [{ id: 'ch-current', line: 1, start: 1, end: rgl.length, title: ep, episode: ep, disabled: false }];
    }

    // 片段：按 <background> 场景切换切分；没有场景就每 12 行一段
    fragments = [];
    chapters.forEach((ch) => {
      let fStart = ch.start, fTitle = '开场', idx = 1;
      const push = (end, title) => {
        if (end >= fStart) fragments.push({ id: `fr-${ch.id}-${fStart}`, chapterId: ch.id, title: title || `片段 ${idx}`, start: fStart, end });
      };
      let since = 0;
      for (let n = ch.start; n <= ch.end; n++) {
        const raw = (rgl[n - 1] || '').trim();
        if (/^#\s*(?:机位:|mw-(?:pos:|track:|dialog:))/i.test(raw)) continue;
        since++;
        const marker=raw.match(/^#\s*mw-fragment\s+(.+)/);
        if (marker) { push(n-1,fTitle); fStart=n; since=0;idx++;fTitle=marker[1]; }
        else if (/^<background>/i.test(raw) && n > fStart) {
          push(n - 1, fTitle); fStart = n; since = 0; idx++;
          const p = MW.parseLine(raw);
          fTitle = String(MW.AvgTools.sceneTitle(p.target) || '场景').slice(0, 16);
        } else if (since >= 12 && n > fStart) {
          push(n - 1, fTitle); fStart = n; since = 0; idx++; fTitle = `片段 ${idx}`;
        }
      }
      push(ch.end, fTitle);
    });

    // 卡片：一条真实 segment = 一张卡，类型由原始语法决定
    blocks = segs.map((seg) => {
      const raw = String(seg.raw || '');
      const p = MW.parseLine(raw);
      let kind = 'extend', title = seg.label || '片段', speaker = '', text = '';
      if (p.type === 'dialog') {
        // 回声把陪衬立绘也写在方括号里，实际念这一句的是第一位。
        speaker = p.speakers?.[0]?.name||'';
        kind = /^(?:旁白|narrator|KP)$/i.test(speaker) ? 'narration' : 'dialog';
        title = speaker || '对白'; text = p.text || '';
      } else if (/^<(background|bubble)>/i.test(raw)) {
        kind = 'scene'; title = p.what === 'background' ? '场景' : '气泡'; text = p.target || '';
      } else if (p.cmd==='compose') {
        kind='perf'; title='演出模板'; text=p.body.split('|',1)[0];
      } else if (p.cmd?.toLowerCase()==='bgm') {
        kind='perf'; title='背景音乐'; text=p.body;
      } else if (/^<(fx|camera|weather|animation|act|title|curtain|transition|particle|video|perf|at)>/i.test(raw)) {
        kind = 'perf'; title = ({ fx: '特效', camera: '镜头', weather: '天气', animation: '动画', act:'立绘动作', title:'标题', curtain:'幕布', transition:'转场', particle:'粒子', video:'视频', perf:'演出段', at:'排程' })[p.kind || (raw.match(/^<(\w+)/) || [])[1]] || '演出'; text = p.body || '';
      } else if (/^<(set|dice|hitpoint|table|move|title|prop|clear|wait)(?:>|:)/i.test(raw)) {
        kind = 'logic'; title = MW.CommandZh.tag(p.cmd || (raw.match(/^<(\w+)/) || [])[1] || '逻辑'); text = p.body || '';
      } else if (seg.kind === 'comment' || p.type === 'comment') {
        kind = 'note'; title = '备注'; text = p.text || '';
      } else if (p.type === 'command' && /^(at|perf|particle|transition|curtain|video)$/i.test(p.cmd)) {
        kind = 'perf'; title = '演出'; text = raw;
      } else if (!raw.trim()) {
        kind = 'note'; title = '空行'; text = '';
      }
      const ch = chapters.find((c) => seg.line >= c.start && seg.line <= c.end) || chapters[0];
      const fr = fragments.find((f) => f.chapterId === (ch && ch.id) && seg.line >= f.start && seg.line <= f.end);
      return {
        id: 'blk-' + seg.line, line: seg.line, kind, title, speaker, text, raw,
        start: seg.start || 0, frames: seg.frames || 0, note: seg.note || '',
        chapterId: ch ? ch.id : '', fragmentId: fr ? fr.id : '', parsed: p,
      };
    });
  }

  function chapterOf(id) { return chapters.find((c) => c.id === id) || null; }
  function fragmentOf(id) { return fragments.find((f) => f.id === id) || null; }
  function blockOf(id) { return blocks.find((b) => b.id === id) || null; }
  function blockByLine(line) { return blocks.find((b) => b.line === line) || null; }
  function visibleBlocks() {
    const tab = A.openTabs.find((t) => t.id === A.activeTabId);
    let list = blocks;
    if(searchText) return blocks.filter(b=>(b.title+MW.CommandZh.chinese(b.raw)+b.raw+MW.AvgTools.initials(b.speaker)+fragmentOf(b.fragmentId)?.title+chapterOf(b.chapterId)?.title).toLowerCase().includes(searchText.toLowerCase()));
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
    if (A.debug) renderDebugPanes(); else { renderTree(); renderTabs(); }
    renderInspector(); renderTimeline(); renderPreviewChrome();
    if(!A.debug && !A.perfFullscreen) $('.avg-blk.selected',blocksEl)?.scrollIntoView({block:'nearest'});
    updateDebugChrome();
    if (timelineRAF) cancelAnimationFrame(timelineRAF);
    timelineRAF = requestAnimationFrame(() => { timelineRAF = 0; tickTimeline(); });
  }
  const renderSoon = () => { if (renderRAF) return; renderRAF = requestAnimationFrame(() => { renderRAF = 0; render(); }); };

  function isTypingInAvg() {
    const el = document.activeElement;
    return !!(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) && el.closest && el.closest('#avgStudio'));
  }

  /* ---------------- 左栏：章节树 ---------------- */
  function renderTree() {
    const q = searchText.toLowerCase(), lastY=treeEl.querySelector('.avg-tree')?.scrollTop||0;
    const hits=new Set(),counts=new Map();
    for (const b of blocks){
      counts.set(b.fragmentId,(counts.get(b.fragmentId)||0)+1);
      if(q && (b.title+MW.CommandZh.chinese(b.raw)+b.raw+MW.AvgTools.initials(b.speaker)).toLowerCase().includes(q))hits.add(b.fragmentId);
    }
    const data = chapters.filter((c) => !q || c.title.toLowerCase().includes(q) || fragments.some((f) => f.chapterId === c.id && (hits.has(f.id)||f.title.toLowerCase().includes(q))));
    const rows = data.map((ch) => {
      const frs = fragments.filter((f) => f.chapterId === ch.id && (!q || hits.has(f.id) || f.title.toLowerCase().includes(q) || ch.title.toLowerCase().includes(q)));
      const expanded = !treeCollapsed || (q && frs.length);
      const selChapter = A.activeTabId === ch.id;
      return `<div class="avg-item avg-ch ${ch.disabled ? 'disabled' : ''} ${selChapter ? 'selected' : ''}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}" aria-selected="${selChapter ? 'true' : 'false'}" data-ch="${esc(ch.id)}" tabindex="0" title="${esc(ch.episode)}">
        <span class="avg-caret">${expanded ? '▾' : '▸'}</span><b>${esc(ch.title)}</b><span class="sub">${frs.length} 段</span>
      </div>` + (expanded ? frs.map((f) => `<div class="avg-item avg-fr ${A.activeTabId === f.id ? 'selected' : ''}" role="treeitem" data-fr="${esc(f.id)}" data-ch="${esc(ch.id)}" tabindex="0" aria-selected="${A.activeTabId === f.id ? 'true' : 'false'}" title="第 ${f.start}–${f.end} 行">
        <span class="avg-caret">·</span>${esc(f.title)}<span class="sub">${counts.get(f.id)||0} 条</span></div>`).join('') : '');
    }).join('');
    treeEl.innerHTML = `<div class="avg-head">
        <b>章节</b><span class="sp"></span>
        <button data-avg-act="new-chapter" title="在剧本末尾加一节 #s 新章节">+ 章节</button>
        <button data-avg-act="tree-fold" title="${treeCollapsed ? '展开全部' : '收起全部'}" aria-label="${treeCollapsed ? '展开全部' : '收起全部'}">${treeCollapsed ? '▸' : '▾'}</button>
      </div>
      <div class="avg-search"><svg><use href="#i-search"/></svg><input id="avgSearch" class="avg-input" placeholder="搜章节、场景或台词…" value="${esc(searchText)}" aria-label="搜索章节或片段">${searchText ? '<button class="avg-search-x" data-avg-act="search-clear" aria-label="清空搜索">×</button>' : ''}</div>
      <div class="avg-tree" role="tree" aria-multiselectable="true" aria-label="章节与片段">${rows || `<div class="avg-empty">${q ? esc(EMPTY.search) : esc(EMPTY.chapter)}</div>`}</div>
      <button class="avg-new-fr btn" data-avg-act="new-fr">＋ 新建片段</button>
      <div class="avg-foot"><span class="avg-badge">${chapters.length} 章 · ${fragments.length} 段</span></div>`;
    const list=treeEl.querySelector('.avg-tree');
    list.scrollTop=lastY;
    const active=list.querySelector('.selected');
    if(active&&!searchText)active.scrollIntoView({block:'nearest'});
    const input = $('#avgSearch', treeEl);
    if (input) input.addEventListener('input', (e) => {
      if (e.isComposing) return;
      searchText = e.target.value;
      renderTabs(); renderTree();
      const again = $('#avgSearch', treeEl);
      if (again) { again.focus(); try { again.setSelectionRange(again.value.length, again.value.length); } catch (err) {} }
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
    scheduleStageSync();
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
    const tabs = A.openTabs.length ? A.openTabs.map((t) => `<div class="avg-tab ${A.activeTabId === t.id ? 'active' : ''}" data-tab="${esc(t.id)}" role="tab" aria-selected="${A.activeTabId === t.id}" tabindex="0">
        <span data-open="${esc(t.id)}">${esc(t.title)}</span><button class="avg-tab-x" data-close="${esc(t.id)}" aria-label="关闭页签">×</button></div>`).join('')
      : `<div class="avg-empty" style="padding:6px">点左侧章节 / 片段打开页签</div>`;
    blocksEl.innerHTML = `<div class="avg-toolbar">
        <div class="avg-viewseg" role="group" aria-label="卡片视图">${VIEWS.slice(0,2).map((v) => `<button data-view="${v.id}" class="${A.view === v.id ? 'active' : ''}" aria-pressed="${A.view === v.id}">${v.name}</button>`).join('')}</div>
        <span class="sp"></span>
        ${continuous ? '<button data-avg-act="cont-exit">结束连写</button>' : '<button id="swCompose" title="选择人物，一次写多句">写对白</button>'}
        <button data-avg-act="insert" data-avg-write="1" title="Tab · 插入卡片">＋ 插入</button>
        <button data-avg-act="debug" title="Ctrl+Enter 从这里试播">${MW.Atelier.svg('play')}试播</button>
        <details id="swMore"><summary aria-label="更多视图与快捷键">${MW.Atelier.svg('more')}</summary><div>
          ${VIEWS.slice(2).map(v=>`<button data-view="${v.id}" aria-pressed="${A.view===v.id}">${v.name} 预览</button>`).join('')}
          <button data-avg-act="layout" title="Alt+L 切换布局">${A.layout === 'advanced' ? '切到基础布局' : '切到高级布局'}</button>
          <button data-avg-act="help">快捷键</button></div></details>
      </div>
      <div class="avg-tabs" role="tablist" aria-label="打开的章节">${tabs}${['card','text'].includes(A.view)?MW.AvgTools.strip():''}</div>
      <div class="avg-block-list" role="listbox" aria-label="卡片列表" tabindex="0">${blocksHTML()}</div>`;
    MW.AvgTools.cards();
    blocksEl.querySelector('.avg-tab.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }

  /* ---------------- 中栏：卡片四视图 ---------------- */
  function blocksHTML() {
    const list = visibleBlocks();
    if (!list.length) return `<div class="avg-empty">${searchText ? esc(EMPTY.search) : esc(EMPTY.block)}</div>`;
    if (A.view === 'renpy') return renpyHTML(list);
    if (A.view === 'json') return jsonHTML(list);
    return list.map((b, i) => {
      const sel = A.selected.includes(b.id);
      // 连续对话相邻卡：与上一张同为对白且说话人相同 → 标记 cont-next（CSS 收窄间距+隐藏重复标签）
      const prev = i > 0 ? list[i - 1] : null;
      const contNext = A.view === 'card' && prev && prev.kind === b.kind
        && b.kind === 'dialog' && prev.speaker && prev.speaker === b.speaker ? 'cont-next' : '';
      if (A.view === 'text') {
        return `<div class="avg-blk-text ${sel ? 'selected' : ''}" data-blk="${esc(b.id)}" data-line="${b.line}" tabindex="0" role="option" aria-selected="${sel}">
          <span class="bt-kind">${esc(KIND_LABEL[b.kind] || b.kind)}</span>
          ${b.kind === 'dialog' || b.kind === 'narration'
            ? `<input class="bt-input" data-edit="${b.line}" value="${esc(b.text)}" aria-label="第 ${b.line} 行正文" ${A.debug ? 'readonly' : ''}>`
            : `<code>${esc(b.parsed?.cmd==='compose'?'演出模板 · '+b.text:MW.CommandZh.show(b.raw))}</code>`}</div>`;
      }
      return `<article class="avg-blk kind-${esc(b.kind)} ${sel ? 'selected' : ''} ${contNext}" data-blk="${esc(b.id)}" data-line="${b.line}" tabindex="0" role="option" aria-selected="${sel}">
        <div class="hd"><span class="kind">${esc(KIND_LABEL[b.kind] || b.kind)}</span><b>${esc(b.title)}</b>
          <span class="sp"></span><span>${esc(fmtTime(b.start, S.tl ? S.tl.fps : 30))}</span><span>#${b.line}</span></div>
        <div class="bd">
          ${b.kind === 'dialog' || b.kind === 'narration'
            ? `<textarea rows="1" class="blk-text" data-edit="${b.line}" aria-label="第 ${b.line} 行正文" ${A.debug ? 'readonly' : ''} title="${esc(MW.CommandZh.show(b.raw))}">${esc(b.text)}</textarea>`
            : !b.raw.trim()
              ? `<input class="blk-blank" data-blank="${b.line}" placeholder="空白旁白 · 输入后生成台词" aria-label="空白卡片旁白" ${A.debug ? 'readonly' : ''}>`
              : b.parsed?.cmd==='compose'?MW.AvgTools.story(b):`<div class="blk-raw">${esc(MW.CommandZh.show(b.raw))}</div>`}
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
    return `<div class="avg-code-note">Ren'Py 预览 · 只读，修改请回卡片 / 纯文本视图</div><pre class="avg-code"><span class="rk-key">label</span> avg_scene_01:\n${lines.join('\n')}\n    <span class="rk-key">return</span></pre>`;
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
      inspectorEl.innerHTML = `<div class="avg-head"><b>检查器</b></div><div class="avg-empty">${esc(EMPTY.unselected)}</div>
        <div class="avg-empty">${esc(EMPTY.reference)}</div>`;
      return;
    }
    const one = sel[0];
    const batch = sel.length > 1 ? `<div class="avg-batch">批量编辑 ${sel.length} 个同类卡片 · 改一项写全部</div>` : '';
    const field = (label, key, value, opts = {}) => `<div class="avg-field"><label>${esc(label)}</label>
      ${opts.multi ? `<textarea data-prop="${key}" rows="3" ${A.debug ? 'readonly' : ''}>${esc(value)}</textarea>`
        : `<input data-prop="${key}" value="${esc(value)}" ${A.debug ? 'readonly' : ''}>`}</div>`;
    let form = '';
    if (one.parsed?.cmd==='compose') {
      form=`<div class="avg-insp-ops"><b>${esc(one.text)}</b><span>${one.frames} 帧</span></div>`;
    } else if (one.kind === 'dialog' || one.kind === 'narration') {
      form = field('角色', 'speaker', one.raw.match(/^\s*\[([^\]]+)/)?.[1] || one.speaker) + field('正文', 'text', (one.parsed && one.parsed.text) || '', { multi: true }) + field('登场方式', 'method', MW.CommandZh.method(one.parsed?.method || '')) + field('演出', 'effect', MW.CommandZh.method(one.parsed?.effect || ''));
      if (!A.debug && sel.length === 1 && one.kind === 'dialog' && MW.CharStage) form += `<div class="avg-insp-ops"><button data-avg-act="expression">角色表情</button></div>${MW.CharStage.posSectionHTML(one.line)}`;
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
      ${one.kind==='perf' && /^<(fx|camera|act|title|curtain|transition|particle|video|perf|at|compose)>/i.test(one.raw) && !A.debug ? '<button data-avg-act="edit-fx" class="btn">在演出台调整参数</button>' : ''}`;
    if(sel.length===1) MW.AvgTools.inspect(one);
  }

  /* ---------------- 预览：复用舞台 canvas ---------------- */
  function renderPreviewChrome() {
    const b = blockOf(A.preview.blockId) || blockByLine(S.selection.line);
    previewEl.innerHTML = `<div class="avg-head"><b>预览</b><span class="sp"></span>${A.debug?'':'<button id="swTrace" title="临时跳过一条指令，对照同帧画面">画面反查</button>'}<span id="avgSyncStatus">${A.debug ? '调试快照' : '预览就绪'}</span></div>
      <div class="avg-preview-stage"><canvas id="avgMirror" width="960" height="540" class="avg-prev-canvas" title="点击查看影响画面的指令" aria-label="舞台画面镜像"></canvas></div>
      <div class="avg-prev-sub"><b>${b ? esc(b.title) : '未选中'}</b><p>${b ? esc(b.parsed?.cmd==='compose' ? b.text : b.raw.trimStart().startsWith('<') ? MW.CommandZh.show(b.raw) : b.text || b.raw) : esc(EMPTY.preview)}</p>
      <span class="avg-badge">${esc(fmtTime(S.time, S.tl ? S.tl.fps : 30))}</span>
      <button data-avg-act="${A.perfFullscreen?'perf-exit':'perf'}" title="${A.perfFullscreen?'返回剧本':'演出全屏'}">${A.perfFullscreen?'返回剧本':'全屏'}</button></div>`;
    startMirror();
  }
  function startMirror() {
    const paint = () => {
      const src = $('#stageCanvas');
      if (!MW.Composer?.active && src && src.width && src.height) {
        root.querySelectorAll('#avgMirror,#avgDebugMirror').forEach((dst) => {
          try { dst.getContext('2d').drawImage(src, 0, 0, dst.width, dst.height); } catch (e) {}
        });
        return true;
      }
      return false;
    };
    // 同步首帧：进入 AVG / 调试态立即有画面，避免慢机器或 headless 截图下的一帧黑屏
    paint();
    if (mirrorRAF) return;
    const tick = () => {
      if (S.mode !== 'avg' || !document.body.contains(previewEl)) { mirrorRAF = 0; return; }
      paint();
      mirrorRAF = requestAnimationFrame(tick);
    };
    mirrorRAF = requestAnimationFrame(tick);
  }

  /* ---------------- 演出时间轴：六轨 ---------------- */
  const TL_LANES = [
    { id: 'dialog', name: '台词' }, { id: 'voice', name: '语音' }, { id: 'bgm', name: '配乐' },
    { id: 'sfx', name: '音效' }, { id: 'perf', name: '演出' }, { id: 'camera', name: '镜头' },
  ];
  // 以剧本行计时；并行演出会把渲染用的 segments 切成多段，不能把它们当成多句台词。
  function laneSegs(lane) {
    const timed=(b,label)=>({seg:{...b,end:b.start+b.frames},label});
    const voice=v=>/\*|voice|配音/i.test(v);
    if(lane==='bgm'){
      const out=[];let prev;
      for(const b of blocks){if(!/^\s*<BGM>:/i.test(b.raw))continue;
        if(prev)prev.seg.end=b.start;
        const name=b.parsed.body.trim();prev=name&&!/^(stop|NA|none)$/i.test(name)?timed(b,name):null;
        if(prev){prev.seg.end=S.tl?.totalFrames||b.start;out.push(prev);}
      }
      return out;
    }
    return blocks.flatMap(b=>{
      const p=b.parsed;
      if(p.type==='dialog'&&b.frames>0){
        if(lane==='dialog')return [timed(b,b.speaker||'台词')];
        if(lane==='camera'){
          const rig=MW.Rig.get(b.line);
          if(rig){
            const offset=rig.line===b.line?Math.min(b.frames-1,rig.shot?.切入帧||0):0;
            return [timed({...b,start:b.start+offset,frames:b.frames-offset},MW.Rig.label(rig))];
          }
        }
        if(lane==='voice'||lane==='sfx'){
          const refs=(p.sounds||[]).filter(v=>v.trim()&&voice(v)===(lane==='voice'));
          if(refs.length)return [timed(b,lane==='voice'?'语音 · '+b.speaker:refs.map(v=>v.split(';')[0].split(/[\\/]/).pop()).join('、'))];
        }
      }
      if(lane==='camera'&&p.kind==='camera')return [timed(b,'镜头')];
      if(lane==='perf'&&/^\s*<(?:fx|weather|animation|prop|title|video|particle|curtain|transition|act|perf|at|compose)>/i.test(b.raw))return [timed(b,p.cmd==='compose'?b.text:b.title)];
      return [];
    });
  }
  let timelineMemo, wheelLeft=null, refreshRuler;
  function renderTimeline() {
    const oldScroll=$('#avgTlScroll',timelineEl);
    const left=oldScroll?.scrollLeft||0, top=oldScroll?.scrollTop||0;
    const fps = S.tl ? S.tl.fps : 30;
    const zoom = MW.Timeline ? MW.Timeline.zoom : 64;
    const ppf = zoom / fps;
    // 选句和改变布局不重建轨道；横向滚动只替换标尺上能见的数字。
    if(timelineMemo?.tl===S.tl && timelineMemo?.raw===S.doc?.rgl && timelineMemo?.zoom===zoom &&
        timelineMemo?.view===A.tlView && timelineMemo?.zh===MW.CommandZh.enabled && timelineEl.firstElementChild){
      const active=new Set(A.selected.map(id=>blockOf(id)?.line));
      for(const el of timelineEl.querySelectorAll('.avg-clip,.avg-cue-row'))el.classList.toggle('selected',active.has(+el.dataset.line));
      if(oldScroll){const px=S.time*ppf;if(px<left||px>left+oldScroll.clientWidth-10)oldScroll.scrollLeft=Math.max(0,px-oldScroll.clientWidth*.35);refreshRuler?.();}
      tickTimeline();return;
    }
    timelineMemo={tl:S.tl,raw:S.doc?.rgl,zoom,view:A.tlView,zh:MW.CommandZh.enabled};
    const width = Math.max(800, Math.round((S.tl ? S.tl.totalFrames : 0) * ppf + 160));
    // 与主时间轴同尺度：标尺 34 / 轨道 28 / clip top 基准 34
    const laneH = 28;
    const rulerH = 34;
    const gutter = `<div class="avg-tl-ruler-sp" style="height:${rulerH}px"></div>` + TL_LANES.map((l) => `<div style="height:${laneH}px" title="${esc(l.name)}">${esc(l.name)}</div>`).join('');
    const ruler='';
    const lanes = A.tlView!=='free'?'':TL_LANES.map((l, i) => {
      const clips = laneSegs(l.id).map((x) => {
        const s = x.seg;
        const endFrame = x.endSeg ? x.endSeg.end : Math.max(s.end || s.start, s.start + 1);
        const x0 = Math.round((s.start) * ppf);
        const w = Math.max(5, Math.round((endFrame - s.start) * ppf));
        const active = A.selected.some((id) => (blockOf(id) || {}).line === s.line);
        return `<div class="avg-clip ${active ? 'selected' : ''}" role="button" tabindex="0" data-line="${s.line}" data-lane="${l.id}" aria-label="${esc(l.name)} · 第 ${s.line} 行 · ${esc(x.label)}" title="${esc(x.label)}" style="left:${x0}px;width:${w}px;top:${rulerH + i * laneH + 1}px">${esc(x.label)}</div>`;
      }).join('');
      return `<div class="avg-lane" style="height:${laneH}px">${clips}</div>`;
    }).join('');
    const noData = !(S.tl && S.tl.segments && S.tl.segments.length);
    // 官方《演出段》三种视图：自由轨道 / 提词本 / 台本轨道（同一份段落数据）
    const TVIEWS = [['free', '自由轨道'], ['cue', '提词本'], ['script', '台本轨道']];
    const viewTabs = TVIEWS.map(([id, name]) => `<button data-avg-tlview="${id}" class="${A.tlView === id ? 'active' : ''}" title="官方演出视图：${name}">${name}</button>`).join('');
    let bodyHTML;
    if (A.tlView === 'cue') {
      // 提词本：按剧本顺序每条一行，左读台词右对时间，标尺下方显示同时在动的对象数
      const cues=laneSegs('perf');
      const rows = blocks.filter(s=>s.frames>0).map((s) => {
        const t = fmtTime(s.start, fps);
        const text = s.parsed.type==='dialog' ? MW.plain(s.text).slice(0,42) : MW.CommandZh.show(s.raw).slice(0,42);
        const active = A.selected.some((id) => (blockOf(id) || {}).line === s.line);
        const density = cues.filter(x=>x.seg.start<=s.start && Math.max(x.seg.start+1,x.seg.end)>s.start).length;
        const kindLabel = { dialog:'对白', narration:'旁白', note:'注释', scene:'场景', logic:'指令' }[s.kind] || '演出';
        return `<div class="avg-cue-row ${active ? 'selected' : ''}" data-line="${s.line}"><span class="cue-t">${esc(t)}</span><span class="cue-kind">${esc(kindLabel)}</span><span class="cue-text">${esc(text)}</span><span class="cue-density" title="同时在动的对象">${density ? '●'.repeat(Math.min(density, 5)) : '—'}</span></div>`;
      }).join('');
      bodyHTML = `<div class="avg-tl-cue">${rows || `<div class="avg-empty">${esc(EMPTY.timeline)}</div>`}</div>`;
    } else if (A.tlView === 'script') {
      // 台本轨道：按出场说话人分轨，轨道由指令类型决定（官方：不能手动换轨）
      const speakers = Object.create(null);
      for(const {seg,label} of laneSegs('dialog'))(speakers[label]??=[]).push(seg);
      bodyHTML = `<div class="avg-tl-script">${Object.keys(speakers).map((name) => `<div class="avg-script-lane"><div class="avg-script-head">${esc(name)}<span class="avg-badge">${speakers[name].length}</span></div><div class="avg-script-clips">${speakers[name].map((s) => {
        const x0 = Math.round((s.start) * ppf);
        const w = Math.max(5, Math.round(Math.max(s.end - s.start, 1) * ppf));
        const active = A.selected.some((id) => (blockOf(id) || {}).line === s.line);
        return `<div class="avg-clip ${active ? 'selected' : ''}" role="button" tabindex="0" data-line="${s.line}" style="left:${x0}px;width:${w}px" title="${esc(MW.plain(s.text || '').slice(0, 40))}">${esc(MW.plain(s.text || '').slice(0, 12))}</div>`;
      }).join('')}</div></div>`).join('') || `<div class="avg-empty">${esc(EMPTY.timeline)}</div>`}</div>`;
    } else {
      bodyHTML = `<div class="avg-tl-body"><div class="avg-tl-gutter">${gutter}</div>
        <div class="avg-tl-scroll" id="avgTlScroll"><div class="avg-tl-content" id="avgTlContent" style="width:${width}px;height:${rulerH + TL_LANES.length * laneH}px">
          <div class="avg-tl-ruler" id="avgTlRuler" style="height:${rulerH}px">${ruler}</div>${lanes}
          <div class="avg-playhead" id="avgPlayhead" style="left:0"></div>
        </div></div></div>`;
    }
    timelineEl.innerHTML = `<div class="avg-tl-head"><b>演出时间轴</b><span class="avg-badge">${A.tlView === 'free' ? '六轨' : A.tlView === 'cue' ? '提词本' : '台本轨道'}</span>
        <span class="avg-tlviews">${viewTabs}</span><span class="sp"></span>
        <span id="avgTlHint">点击标尺定位 · Ctrl+滚轮锚点缩放 · 拖动片段改开始时间</span>
        </div>
      <div class="avg-tl-main">${bodyHTML}</div>
      ${noData ? `<div class="avg-empty">${esc(EMPTY.timeline)}</div>` : ''}`;
    if (A.tlView === 'free') {
      bindTimeline(); const scroll=$('#avgTlScroll',timelineEl);const x=S.time*ppf;
      scroll.scrollTop=top;scroll.scrollLeft=wheelLeft??((x<left||x>left+scroll.clientWidth-12)?Math.max(0,x-scroll.clientWidth*.35):left);
      wheelLeft=null;refreshRuler?.();
    }
  }
  /** 官方演出段三种视图切换：状态持久化，切换保留选中与预览状态 */
  function setTlView(v) {
    if (!['free', 'cue', 'script'].includes(v) || v === A.tlView) return;
    A.tlView = v;
    try { localStorage.setItem('mw.avgTlView', v); } catch (e) {}
    const names = { free: '自由轨道', cue: '提词本', script: '台本轨道' };
    MW.toast(`演出视图：${names[v]}（选中与预览保持不变）`, 'ok', 1400);
    renderTimeline();
  }
  function tickTimeline() {
    const ph = $('#avgPlayhead', timelineEl);
    if(ph&&S.tl){
      const px=Math.round(S.time*MW.Timeline.zoom/S.tl.fps);ph.style.left=px+'px';
      if(S.playing){const view=$('#avgTlScroll',timelineEl);if(view&&(px<view.scrollLeft||px>view.scrollLeft+view.clientWidth-30))view.scrollLeft=Math.max(0,px-view.clientWidth*.2);}
    }
    const sub = $('.avg-prev-sub', previewEl);
    if (sub) { const badge = sub.querySelector('.avg-badge'); if (badge) badge.textContent = fmtTime(S.time, S.tl ? S.tl.fps : 30); }
  }
  function bindTimeline() {
    const scroll = $('#avgTlScroll', timelineEl), content = $('#avgTlContent', timelineEl), ruler = $('#avgTlRuler', timelineEl);
    if (!scroll || !content) return;
    const unit=MW.Timeline.zoom,step=[1,2,5,10,15,30,60,120,300,600].find(s=>s*unit>=54)||600;
    const draw=MW.Timeline.rulerWindow(scroll,ruler,(S.tl?.totalFrames||0)/(S.tl?.fps||30),step,unit,
      sec=>`<div class="avg-tick" style="left:${Math.round(sec*unit)}px">${sec}s</div>`);
    refreshRuler=draw;
    const gutter=$('.avg-tl-gutter',timelineEl);scroll.addEventListener('scroll',()=>{gutter.scrollTop=scroll.scrollTop;draw();},{passive:true});
    let anchor = null;
    scroll.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !S.tl) return;
      const rect = scroll.getBoundingClientRect();
      const ppf = (MW.Timeline ? MW.Timeline.zoom : 64) / S.tl.fps;
      anchor = (e.clientX - rect.left + scroll.scrollLeft) / Math.max(0.0001, ppf);
    }, { capture: true, passive: true });
    scroll.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (!S.tl) return;
        if (MW.Timeline) MW.Timeline.setZoom((MW.Timeline.zoom || 64) * (e.deltaY > 0 ? 0.92 : 1.08));
        if (anchor != null) {
          const rect = scroll.getBoundingClientRect();
          const ppf = MW.Timeline.zoom / S.tl.fps;
          wheelLeft = Math.max(0, anchor * ppf - (e.clientX - rect.left));
        }
        anchor = null; renderTimeline();tickTimeline(); return;
      }
      if ((e.shiftKey || scroll.scrollHeight<=scroll.clientHeight) && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); scroll.scrollLeft += e.deltaY * (e.shiftKey ? 3 : 1); }
    }, { passive: false });
    if (ruler) ruler.addEventListener('pointerdown', (e) => {
      const rect = content.getBoundingClientRect();
      const ppf = (MW.Timeline ? MW.Timeline.zoom : 64) / (S.tl ? S.tl.fps : 30);
      const frame = clamp(Math.round((e.clientX - rect.left) / Math.max(0.0001, ppf)), 0, Math.max(0, (S.tl ? S.tl.totalFrames : 0) - 1));
      MW.pause(); MW.seekFrame(frame); tickTimeline();
    });
    timelineEl.querySelectorAll('.avg-clip').forEach((clip) => {
      clip.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const line = Number(clip.dataset.line);
        const b = blockByLine(line);
        if (A.debug || MW.TrackState.isLocked(MW.stmtOfLine(line)?.track)) return;
        MW.pause();
        // 机位附在台词上。点开调整切入点，不把对应的整句对白意外拖走。
        if(clip.dataset.lane==='camera'&&MW.Rig.get(line)){
          MW.selectLine(line);MW.Rig.edit(line);return;
        }
        clip.setPointerCapture(e.pointerId);
        const startX = e.clientX; let moved = false;
        const move = (ev) => { if (Math.abs(ev.clientX - startX) > 3) { moved = true; clip.style.transform = `translateX(${ev.clientX - startX}px)`; } };
        const up = (ev) => {
          clip.releasePointerCapture(e.pointerId);
          clip.removeEventListener('pointermove', move); clip.removeEventListener('pointerup', up);
          if (moved) {
            const ppf = (MW.Timeline ? MW.Timeline.zoom : 64) / (S.tl ? S.tl.fps : 30);
            const delta = Math.round((ev.clientX-startX) / Math.max(0.0001, ppf));
            clip.style.transform='';
            if (delta) MW.Timeline.moveLineStart(line,delta).then(()=>MW.AVG.enter());
          } else if(b){MW.selectLine(line);MW.AVG.enter();}
        };
        clip.addEventListener('pointermove', move); clip.addEventListener('pointerup', up);
        clip.onpointercancel=()=>{clip.removeEventListener('pointermove',move);clip.removeEventListener('pointerup',up);clip.style.transform='';};
      });
      clip.addEventListener('dblclick', () => { if (clip.dataset.lane === 'camera'&&!MW.Rig.get(+clip.dataset.line)) setPerf(true); });
    });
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
    A.anchor = id; A.preview.blockId = id;
    if(!searchText)followLine(b);
    MW.selectLine(b.line, { seek: !opts.noSeek });
    renderSoon();
    if (!opts.noSeek) tickTimeline();
  }
  let e_shift = false;
  document.addEventListener('keydown', (e) => { e_shift = e.shiftKey; }, true);
  document.addEventListener('keyup', (e) => { e_shift = e.shiftKey; }, true);

  const scheduleStageSync = debounce(() => {
    if (S.mode !== 'avg') return;
    const b = blockOf(A.preview.blockId) || blockByLine(S.selection.line);
    if (!b) return;
    const st = $('#avgSyncStatus'); if (st) st.textContent = '预览同步中…';
    try { MW.selectLine(b.line, { seek: true }); } catch (e) {}
    if (S.currentView) A.preview.view = S.currentView;
    setTimeout(() => { const s = $('#avgSyncStatus'); if (s) s.textContent = A.debug ? '调试快照' : '预览就绪'; }, 160);
    renderPreviewChrome(); tickTimeline();
  }, 120);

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
        if(prop==='speaker' && d && value.trim()) next=raw.replace(/^\[[^\]]+\]/,()=>`[${value.replaceAll('、',',')}]`);
        else if(prop==='text' && d) next=d.prefix+value+d.suffix;
        else if(prop==='method') next=raw.replace(/^(\[[^\]]+\]|<(?:background|bubble|animation)>)(?:<[^>]+>)?:/,(_,prefix)=>prefix+(value?`<${value}>`:'')+':');
        else if(prop==='effect' && d) next=d.prefix+d.text+(value?`<${value}>`:'')+d.suffix.replace(/^(?:<[^>]+>)+/,'');
        else if(prop==='target' && b.kind==='scene') next=raw.slice(0,raw.indexOf(':')+1)+value;
        else if(prop==='raw' && b.kind===sel[0].kind) next=value;
        a[b.line-1]=next;
      }
    },'修改卡片属性');rebuildSoon();
  }
  function deleteSelected() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    const lines = A.selected.map(blockOf).filter(Boolean).map((b) => b.line).sort((a, b) => b - a);
    if (!lines.length) return;
    const commit = () => {
      MW.mutateScript(a=>{lines.forEach(l=>a.splice(l-1,1))},'删除选中卡片',{select:Math.min(...lines)});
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
    clipboard = A.selected.map(blockOf).filter(Boolean).map((b) => ({ raw: b.raw, line: b.line }));
    if (!clipboard.length) return;
    if (cut) deleteSelected();
    MW.toast(`${cut ? '已剪切' : '已复制'} ${clipboard.length} 张卡片`);
  }
  function pasteBlocks() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    if (!clipboard.length) return;
    const anchor = blockByLine(S.selection.line) || blockOf(A.anchor || A.preview.blockId);
    let at = anchor ? anchor.line : Math.max(1, (S.doc.rgl || '').split('\n').length - 1);
    MW.mutateScript(a=>{a.splice(at,0,...clipboard.map(c=>c.raw))},'粘贴卡片',{select:at+1});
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
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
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
  function openInsertMenu(x, y) {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    closeMenus();
    insertMenu = { x: clamp(x || 260, 8, Math.max(8, window.innerWidth - 900)), y: clamp(y || 180, 8, Math.max(8, window.innerHeight - 340)), col: 0, row: 0, q: '' };
    drawInsertMenu();
  }
  function drawInsertMenu() {
    if (!insertMenu || !root) return;
    const old = $('#avgInsertMenu', root); if (old) old.remove();
    const m = insertMenu;
    const keys=['db pb lxdh zs zjbj','xslh ydlh jsxc','hcj dzchcj txdj ycbj jttj fwjt mbhs mbdk','ycdks ycdjs tzhtyc sb zp xy gdqblj qyctt','bgm tbgm hzh bjsp zpsp tzsp','tzys pdds dd tz xl','btk zy zcyx'];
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
    const anchor = blockByLine(S.selection.line) || blockOf(A.anchor || A.preview.blockId);
    const anchorLine = anchor ? anchor.line : (S.doc.rgl || '').split('\n').length - 1;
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
    let text = (item.needsAnimation ? item.text(animation) : item.text()).replace('背景名',media.Background?.[0] || 'black').replace('音乐名',media.BGM?.[0] || 'stop');
    if(item.name==='演出段·开始') text+='\n<perf>:end';
    closeMenus(); MW.insertLine(anchorLine, text, '插入指令').then(()=>{MW.AVG.enter();MW.selectLine(anchorLine+1)});
  }
  function closeMenus() {
    menu = null; insertMenu = null;
    const m = $('#avgInsertMenu'); if (m) m.remove();
    const c = $('#avgMenu'); if (c) c.remove();
  }
  function showMenu(x, y, items) {
    closeMenus();
    menu = { items, x, y };
    const wrap = document.createElement('div');
    wrap.id = 'avgMenu'; wrap.className = 'avg-menu';
    wrap.style.cssText = `left:${clamp(x, 4, window.innerWidth - 210)}px;top:${clamp(y, 4, window.innerHeight - items.length * 28 - 16)}px`;
    wrap.innerHTML = items.filter(Boolean).map((it, i) => it.sep ? '<hr>' : `<button data-i="${i}" ${it.disabled ? 'disabled' : ''}>${esc(it.label)}</button>`).join('');
    root.appendChild(wrap);
    wrap.querySelectorAll('button[data-i]').forEach((b) => b.onclick = () => { const it = items[Number(b.dataset.i)]; closeMenus(); if (it && it.run) it.run(); });
    setTimeout(() => document.addEventListener('click', closeMenus, { once: true }), 10);
  }
  function blockMenu(x, y) {
    const n = A.selected.length;
    const lines=A.selected.map(blockOf).filter(Boolean).map(b=>b.line).sort((a,b)=>a-b);
    const start=lines[0],end=lines.at(-1);
    const block=S.tl?.blocks.find(b=>b.firstLine<=start && b.lastLine>=end);
    const overlap=S.tl?.blocks.some(b=>b.firstLine<=end && b.lastLine>=start);
    const toggleGroup=()=>{
      if(A.debug || !start)return;
      MW.mutateScript(a=>{
        if(block){a.splice(block.lastLine-1,1);a.splice(block.firstLine-1,1);}
        else {a.splice(end,0,'<perf>:end');a.splice(start-1,0,`<perf>:start,name=演出${start}`);}
      },block?'解散演出段':'包成演出段',{select:block?block.firstLine:start+1}).then(()=>MW.AVG.enter());
    };
    showMenu(x, y, [
      {label:block?'解散演出段（保留内容）':`第 ${start}–${end} 行包成演出段`,disabled:!block && overlap,run:toggleGroup},
      { label: n > 1 ? `已选 ${n} 个 · 批量删除` : '删除卡片', run: deleteSelected },
      { label: '创建副本 Ctrl+D', run: duplicateSelected },
      { sep: true },
      { label: '上移 Alt+↑', run: () => moveBlock(-1) },
      { label: '下移 Alt+↓', run: () => moveBlock(1) },
      { sep: true },
      { label: '复制属性', run: copyProps },
      { label: '粘贴属性', disabled: !clipboardProps, run: pasteProps },
      { sep: true },
      { label: '快捷键清单', run: showHelp },
    ]);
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
    showMenu(x, y, [
      { label: ch ? (ch.disabled ? '启用此章' : '禁用此章') : '禁用所属章', run: () => toggleChapter(ch ? ch.id : fr.chapterId) },
      { label: '新建片段', run: () => newFragment(ch ? ch.id : fr.chapterId) },
      { label: '用所选新建目录', run: newFolder },
      { sep: true },
      { label: '在卡片区打开', run: () => openTab(fr ? 'fragment' : 'chapter', id, (fr || ch).title) },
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
    MW.insertLineBefore(line,'#s 新章节','从所选位置新建章节').then(()=>MW.AVG.enter());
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
      ? `调试中 · ${(chapterOf(A.chapterId) || {}).title || '全章'} / ${(fragmentOf(A.fragmentId) || {}).title || '全片'} · ${fmtTime(S.tl ? S.tl.totalFrames : 0, S.tl ? S.tl.fps : 30)}`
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
    if (insertMenu || menu) { closeMenus(); return true; }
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
    if (menu && e.key === 'Escape') { closeMenus(); return true; }
    if (e.key === 'Escape') return handleEsc();
    // —— 官方《快捷键速查》：运行与调试 ——
    if (e.key === 'F5') {
      e.preventDefault();
      if (e.shiftKey) { // Shift+F5 模拟游玩：以调试态呈现，标注模拟
        setDebug(true); MW.toast('模拟游玩：按玩家视角预览，不显示调试面板', 'ok', 1800);
      } else setDebug(!A.debug); // F5 进入/退出调试
      return true;
    }
    // Ctrl+F / Ctrl+P：聚焦章节树搜索（官方"顶部搜索"在 Story 编辑器内查找卡片/资源）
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
        MW.insertLine(at, '#s 新章节', '新建章节').then(() => { buildModel();const ch=chapters.at(-1);openTab('chapter',ch.id,ch.title); MW.toast('已新建章节，可在检查器里改名', 'ok', 1600); });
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
      const fr = e.target.closest('[data-fr]'); const ch = e.target.closest('[data-ch]');
      if (fr) openTab('fragment', fr.dataset.fr, fr.textContent.trim());
      else if (ch) openTab('chapter', ch.dataset.ch, ch.textContent.trim());
    });

    blocksEl.addEventListener('click', (e) => {
      if(e.target.id==='avgDebugMirror')return MW.togglePlay();
      const act = e.target.closest('[data-avg-act]');
      if (act) {
        const k = act.dataset.avgAct;
        if (k === 'insert') { const r = act.getBoundingClientRect(); openInsertMenu(r.left, r.bottom + 4); }
        else if (k === 'debug') setDebug(!A.debug);
        else if (k === 'debug-stop') setDebug(false);
        else if (k === 'layout') setLayout(A.layout === 'advanced' ? 'basic' : 'advanced');
        else if (k === 'help') showHelp();
        else if (k === 'perf') setPerf(true);
        else if (k === 'perf-exit') setPerf(false);
        else if (k === 'duplicate') duplicateSelected();
        else if (k === 'copy-prop') copyProps();
        else if (k === 'paste-prop') pasteProps();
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
      const line=Number(e.target.dataset.edit);if(!line)return;
      const b=blockByLine(line);if(!b)return;
      A.selected=[b.id];A.anchor=A.preview.blockId=b.id;
      if(S.selection.line!==line)MW.selectLine(line);
      $$('[data-blk]',blocksEl).forEach(el=>el.classList.toggle('selected',el.dataset.blk===b.id));renderInspector();
    });
    blocksEl.addEventListener('focusout',e=>{if(e.target.dataset.edit) rebuildSoon()});
    function editDialogue(e) {
      if (e.isComposing) return;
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
      const el = e.target.closest('[data-blank]');
      if (el && el.value.trim()) writeRaw(Number(el.dataset.blank), `[旁白]:${el.value.trim()}`);
    });
    blocksEl.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode===229) return;
      if (e.key === 'Enter' && e.target.matches('[data-blank]')) { e.preventDefault(); e.target.blur(); }
    });
    blocksEl.addEventListener('dblclick', (e) => {
      if(e.target.closest('input,textarea,button,summary,details'))return;
      const blk = e.target.closest('[data-blk]'); if (!blk) return;
      const b=blockOf(blk.dataset.blk);if(b?.parsed?.cmd==='compose')MW.Composer.edit(b.line);else if(b?.kind==='perf')setPerf(true);
    });
    blocksEl.addEventListener('contextmenu', (e) => {
      const blk = e.target.closest('[data-blk]'); if (!blk) return;
      e.preventDefault();
      if (!A.selected.includes(blk.dataset.blk)) selectBlock(blk.dataset.blk, { noSeek: true });
      blockMenu(e.clientX, e.clientY);
    });

    inspectorEl.addEventListener('click', (e) => {
      const pos = e.target.closest('[data-pos-dist]');
      const b = blockOf(A.selected[0]);
      if (pos && b && !A.debug) { MW.CharStage.PosState.setBoth(b.line, pos.dataset.posDist, pos.dataset.posKey); return; }
      const act = e.target.closest('[data-avg-act]');
      if (!act) return;
      const k = act.dataset.avgAct;
      if(k==='edit-fx' && b && !A.debug)return MW.Perf.editLine(b.line);
      if (k === 'expression' && b && !A.debug) { MW.selectLine(b.line, { seek: false }); MW.CharStage.openCharStudio(b.parsed.speakers[0]?.name); }
      else if (k === 'debug-stop') setDebug(false);
      else if (k === 'duplicate') duplicateSelected();
      else if (k === 'copy-prop') copyProps();
      else if (k === 'paste-prop') pasteProps();
    });
    inspectorEl.addEventListener('change', (e) => {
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
    // 演出段三视图切换（官方：自由轨道 / 提词本 / 台本轨道）
    timelineEl.addEventListener('click', (e) => {
      if(e.target.closest('[data-avg-act="perf-exit"]'))return setPerf(false);
      const vt = e.target.closest('[data-avg-tlview]');
      if (vt) { setTlView(vt.dataset.avgTlview); return; }
      const row = e.target.closest('.avg-cue-row');
      if (row && row.dataset.line) { selectBlock('blk-' + row.dataset.line, { noSeek: false }); return; }
      const clip = e.target.closest('.avg-clip');
      if (clip && clip.dataset.line && !clip.dataset.lane) { selectBlock('blk-' + clip.dataset.line, { noSeek: false }); }
    });

    MW.on('compiled', () => { appendShortcuts(); if (S.mode==='avg'&&!isTypingInAvg()) { buildModel(); renderSoon();setTimeout(() => updateDebugChrome(), 0); } });
    MW.on('doc', () => { if (S.mode === 'avg' && !isTypingInAvg()) { buildModel(); renderSoon(); } });
    MW.on('selection', () => {
      if (S.mode !== 'avg' || isTypingInAvg()) return;
      const b = blockByLine(S.selection.line);
      if(b&&!A.selected.includes(b.id)){
        if(searchText&&!visibleBlocks().some(x=>x.id===b.id))searchText='';
        if(!searchText)followLine(b);
        A.selected=[b.id]; A.anchor=A.preview.blockId=b.id;renderSoon();
      }
    });
    MW.on('tick', () => { if (S.mode === 'avg') { A.preview.frame = S.time; tickTimeline(); } });
    MW.on('command-language', () => { if (S.mode==='avg') { buildModel(); renderSoon(); } });
    MW.on('mode', () => renderSoon());
    document.addEventListener('keydown', (e) => { if (S.mode === 'avg' && e.altKey && String(e.key).toLowerCase() === 'v') {} });
  }

  /* ---------------- init / public ---------------- */
  function init() {
    root = $('#avgStudio'); if (!root) return;
    treeEl = $('#avgTree'); blocksEl = $('#avgBlocks'); previewEl = $('#avgPreview');
    inspectorEl = $('#avgInspector'); timelineEl = $('#avgTimeline');
    if (!treeEl || !blocksEl || !previewEl || !inspectorEl || !timelineEl) return;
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
    enter: () => {
      if (!built) init();
      buildModel();
      searchText='';
      const shared = blockByLine(S.selection.line);
      if (shared) {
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
        if (first) { A.selected = [first.id]; A.anchor = first.id; A.preview.blockId = first.id; scheduleStageSync(); }
      }
      render(); startMirror();
    },
    exit: () => { closeMenus(); A.perfFullscreen=false; A.debug=false;document.body.dataset.avgView='script';root.style.display='none'; },
    setDebug, setPerf, setLayout, setView, cycleView, handleKey, handleEsc,
    openInsertMenu: (x, y) => { if (S.mode === 'avg' && built) openInsertMenu(x, y); },
    setTlView,
    layoutChanged: () => { if (S.mode === 'avg' && built) { renderSoon(); } },
    get restoredFragment() { return !!A.restoredFragment; },
    get state() { return A; },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
