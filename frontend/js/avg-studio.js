/* 摸工坊 · AVG 剧本工作台（第四模式）
 * 数据全部来自 MW.S.doc / MW.S.tl.segments / MW.S.episodes；
 * 每一张 Block 卡都绑定一条真实剧本行，选中时复用 MW.selectLine() 的舞台预览与声音。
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
    fragment: '这一章还没有 Fragment。场景切换（<background>）会自动分出新的 Fragment。',
    block: '没有可编辑的 Block。写一句台词，或点「插入 Block」。',
    unselected: '未选中 Block · 点一张卡片开始编辑，检查结果与舞台预览会同步过来。',
    preview: '预览未就绪：先选中一个有画面的 Block，右侧会复用舞台画面。',
    perf: '还没有演出轨道。给镜头 / 特效写一行指令，演出轨就会出现。',
    search: '没有匹配的章节、Fragment 或 Block。换个关键词试试。',
    reference: '引用来源：本 Block 没有引用素材。插入 <background> / 语音后这里会显示出处。',
    resource: '持续资源：本段没有持续播放的 BGM 或效果音。',
    console: '调试控制台还没有日志。进入调试后，选一句台词即可看到变量与资源快照。',
    timeline: '时间轴是空的。写入第一句台词后，这里会长出六轨演出带。',
  };
  const VIEWS = [
    { id: 'card', name: '卡片' }, { id: 'text', name: '纯文本' }, { id: 'renpy', name: "Ren'Py" }, { id: 'json', name: 'JSON' },
  ];
  // 按 AVG Engine 官方《Block 总览》的 7 大分类重建。
  // 每项 name 与官方 Block 名称一致；text 用摸工坊内核真实支持的 RGL 语法承载，
  // hint 说明官方语义；内核暂不能表达的项以等价注释 + 可运行降级语法落地，不造死控件。
// AVG 的 Block 插入菜单（按 AVG Engine 官方 7 大分类）。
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
      { name: '显示立绘', hint: '让角色登场 / 换差分', text: () => `<animation>:${firstCast()}_default` },
      { name: '移动立绘', hint: '坐标如 (120,80)，也可以写位置名', text: () => `<move:${firstCast()}>:(120,80)` },
      { name: '角色下场', hint: '只把这一角色移除', text: () => `<clear>:${firstCast()}` },
    ] },
    { key: 'stage', name: '场景镜头', items: [
      { name: '换场景', hint: '切背景', text: () => '<background>:背景名' },
      { name: '带转场换场景', hint: '24 帧叠化过去', text: () => '<background><cross=24>:背景名' },
      { name: '特写道具', hint: '把道具放到舞台上', text: () => '<prop>:道具名' },
      { name: '移除背景', hint: '回到黑场', text: () => '<clear>:background' },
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
      { name: '下雨', hint: '一直下，直到 <particle>:stop', text: () => '<particle>:rain_m' },
      { name: '关掉全部滤镜', hint: '镜头和幕布不动', text: () => '<fx>:clear' },
      { name: '去演出台挑…', hint: '116 种效果，能调参数、存预设', act: 'stage' },
    ] },
    { key: 'av', name: '声音视频', items: [
      { name: 'BGM', hint: '开始播放背景音乐', text: () => '<BGM>:音乐名' },
      { name: '停 BGM', hint: '停掉当前背景音乐', text: () => '<clear>:BGM' },
      { name: '调整音量', hint: '0–100', text: () => '<set:volume>:70' },
      { name: '背景视频', hint: '铺满背景，剧情继续', text: () => '<video>:bg,video/clip.mp4' },
      { name: '整屏视频', hint: '剧情暂停 150 帧', text: () => '<video>:video/clip.mp4,dur=150' },
      { name: '停止视频', hint: '收起视频', text: () => '<video>:stop' },
    ] },
    { key: 'logic', name: '逻辑流程', items: [
      { name: '分支选项', hint: '选项用竖线隔开', text: () => '<table:分支>:选项A|选项B' },
      { name: '记一个标记', hint: '好感度、开关都行', text: () => '<set:flag_01>:1' },
      { name: '等待', hint: '等 30 帧（1 秒）', text: () => '<wait>:30' },
      { name: '掷骰', hint: '(名字,成功线,奖励,惩罚)', text: () => '<dice>:(侦查,100,45,17)' },
      { name: '血量', hint: '(角色,当前,上限,变化)', text: () => `<hitpoint>:(${firstCast()},100,45,17)` },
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

  let root, treeEl, blocksEl, previewEl, inspectorEl, timelineEl;
  let chapters = [], fragments = [], blocks = [];
  let disabledChapters = new Set();
  let treeCollapsed = false;
  let searchText = '';
  let menu = null, insertMenu = null, clipboard = [], clipboardProps = null;
  let continuous = null;
  let debugSnapshot = null, perfSnapshot = null;
  let mirrorRAF = 0, syncTimer = null, renderRAF = 0;
  let avgLogs = [];
  let built = false;
  let shortcutsAdded = false;

  /** 让全局「?」快捷键表也能查到 AVG 新增键位 */
  function appendShortcuts() {
    if (shortcutsAdded || !S.catalog) return;
    if (!Array.isArray(S.catalog.shortcuts)) S.catalog.shortcuts = [];
    [
      ['3', 'AVG 模式 · 章节 → Fragment → Block'], ['4', '演出台 · 挑效果、调参数、存预设'],
      ['F5', 'AVG 进入 / 退出调试（官方）'], ['Shift+F5', 'AVG 模拟游玩（官方）'],
      ['Ctrl+F / Ctrl+P', 'AVG 顶部搜索（官方）'],
      ['Alt+V', 'AVG 循环四视图'], ['Alt+L', 'AVG 切换高级/基础布局'],
      ['Tab', 'AVG 七类 Block 插入菜单（官方分类）'], ['Ctrl+A', 'AVG 全选当前 Fragment 的 Block（官方）'],
      ['Ctrl+D', 'AVG 创建 Block 副本'],
      ['Ctrl+C/X/V', 'AVG 复制 / 剪切 / 粘贴 Block'], ['Ctrl+W', 'AVG 关闭当前页签'],
      ['Ctrl+Enter', 'AVG 调试运行 / 停止'], ['Alt+↑/↓', 'AVG 移动 Block / 换轨'],
      ['[ / ]', '演出台：锚点移到上一句 / 下一句'], ['R', '演出台：从头再播这一段'],
      ['Delete', '演出台：撤销上一条试用效果'],
    ].forEach((row) => S.catalog.shortcuts.push(row));
    shortcutsAdded = true;
  }

  try {
    disabledChapters = new Set(JSON.parse(localStorage.getItem('mw.avgDisabled') || '[]'));
    treeCollapsed = localStorage.getItem('mw.avgTreeCollapsed') === '1';
  } catch (e) {}

  /* ---------------- 模型：真实剧本 → 章节 / Fragment / Block ---------------- */
  function buildModel() {
    const rgl = ((S.doc && S.doc.rgl) || '').split('\n');
    const segs = (S.tl && S.tl.segments) || [];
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
    if (chapters.length) chapters.forEach((c, i) => { if (i < chapters.length - 1) c.end = chapters[i + 1].line - 1; });
    else {
      const tcs = (S.tl && S.tl.chapters) || [];
      if (tcs.length) chapters = tcs.map((c, i) => ({ id: 'ch-' + (i + 1), line: c.line || 1, start: c.line || 1, end: rgl.length, title: c.title || `章节 ${i + 1}`, episode: ep, disabled: false }));
      else chapters = [{ id: 'ch-current', line: 1, start: 1, end: rgl.length, title: ep, episode: ep, disabled: false }];
    }

    // Fragment：按 <background> 场景切换切分；没有场景就每 12 行一段
    fragments = [];
    chapters.forEach((ch) => {
      let fStart = ch.start, fTitle = '开场', idx = 1;
      const push = (end, title) => {
        if (end >= fStart) fragments.push({ id: `fr-${ch.id}-${fStart}`, chapterId: ch.id, title: title || `Fragment ${idx}`, start: fStart, end });
      };
      let since = 0;
      for (let n = ch.start; n <= ch.end; n++) {
        const raw = (rgl[n - 1] || '').trim();
        since++;
        if (/^<(background|bubble)>/i.test(raw) && n > fStart) {
          push(n - 1, fTitle); fStart = n; since = 0; idx++;
          const p = MW.parseLine(raw);
          fTitle = String(p.target || '场景').slice(0, 16);
        } else if (since >= 12 && n > fStart) {
          push(n - 1, fTitle); fStart = n; since = 0; idx++; fTitle = `Fragment ${idx}`;
        }
      }
      push(ch.end, fTitle);
    });

    // Block：一条真实 segment = 一张卡，类型由原始语法决定
    blocks = segs.map((seg) => {
      const raw = String(seg.raw || '');
      const p = MW.parseLine(raw);
      let kind = 'extend', title = seg.label || '片段', speaker = '', text = '';
      if (seg.kind === 'dialog' && p.type === 'dialog') {
        speaker = (p.speakers || []).map((x) => x.name).join('、');
        kind = /旁白|narrator/i.test(speaker) ? 'narration' : 'dialog';
        title = speaker || '对白'; text = MW.plain(p.text || '');
      } else if (/^<(background|bubble)>/i.test(raw)) {
        kind = 'scene'; title = p.what === 'background' ? '场景' : '气泡'; text = p.target || '';
      } else if (/^<(fx|camera|weather|animation)>/i.test(raw)) {
        kind = 'perf'; title = ({ fx: '特效', camera: '镜头', weather: '天气', animation: '动画' })[p.kind || (raw.match(/^<(\w+)/) || [])[1]] || '演出'; text = p.body || '';
      } else if (/^<(set|dice|hitpoint|table|move|title|prop)>/i.test(raw)) {
        kind = 'logic'; title = p.cmd || (raw.match(/^<(\w+)/) || [])[1] || '逻辑'; text = p.body || '';
      } else if (seg.kind === 'comment' || p.type === 'comment') {
        kind = 'note'; title = '备注'; text = p.text || '';
      } else if (seg.kind === 'extension') {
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
    if (tab && tab.kind === 'fragment') list = list.filter((b) => b.fragmentId === tab.id);
    else if (tab && tab.kind === 'chapter') list = list.filter((b) => b.chapterId === tab.id);
    else if (A.fragmentId) list = list.filter((b) => b.fragmentId === A.fragmentId);
    list = list.filter((b) => !(chapterOf(b.chapterId) || {}).disabled);
    if (searchText) {
      const q = searchText.toLowerCase();
      list = list.filter((b) => (b.title + b.text + b.raw).toLowerCase().includes(q));
    }
    return list;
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
    updateDebugChrome();
    if (renderRAF) cancelAnimationFrame(renderRAF);
    renderRAF = requestAnimationFrame(() => { renderRAF = 0; tickTimeline(); });
  }
  const renderSoon = () => { if (renderRAF) return; renderRAF = requestAnimationFrame(() => { renderRAF = 0; render(); }); };

  function isTypingInAvg() {
    const el = document.activeElement;
    return !!(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) && el.closest && el.closest('#avgStudio'));
  }

  /* ---------------- 左栏：章节树 ---------------- */
  function renderTree() {
    const q = searchText.toLowerCase();
    const data = chapters.filter((c) => !q || c.title.toLowerCase().includes(q) || fragments.some((f) => f.chapterId === c.id && f.title.toLowerCase().includes(q)));
    const rows = data.map((ch) => {
      const frs = fragments.filter((f) => f.chapterId === ch.id && (!q || f.title.toLowerCase().includes(q) || ch.title.toLowerCase().includes(q)));
      const expanded = !treeCollapsed || (q && frs.length);
      const selChapter = A.activeTabId === ch.id;
      return `<div class="avg-item avg-ch ${ch.disabled ? 'disabled' : ''} ${selChapter ? 'selected' : ''}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}" aria-selected="${selChapter ? 'true' : 'false'}" data-ch="${esc(ch.id)}" tabindex="0" title="${esc(ch.episode)}">
        <span class="avg-caret">${expanded ? '▾' : '▸'}</span><b>${esc(ch.title)}</b><span class="sub">${frs.length} fr</span>
      </div>` + (expanded ? frs.map((f) => `<div class="avg-item avg-fr ${A.activeTabId === f.id ? 'selected' : ''}" role="treeitem" data-fr="${esc(f.id)}" data-ch="${esc(ch.id)}" tabindex="0" aria-selected="${A.activeTabId === f.id ? 'true' : 'false'}" title="第 ${f.start}–${f.end} 行">
        <span class="avg-caret">·</span>${esc(f.title)}<span class="sub">${blocks.filter((b) => b.fragmentId === f.id).length} blk</span></div>`).join('') : '');
    }).join('');
    treeEl.innerHTML = `<div class="avg-head">
        <b>章节 / Fragment</b><span class="sp"></span>
        <button data-avg-act="new-chapter" title="在剧本末尾加一节 #s 新章节">+ 章节</button>
        <button data-avg-act="stage" title="打开演出台，给选中的 Block 挑演出">演出台</button>
        <button data-avg-act="tree-fold" title="${treeCollapsed ? '展开全部' : '收起全部'}" aria-label="${treeCollapsed ? '展开全部' : '收起全部'}">${treeCollapsed ? '▸' : '▾'}</button>
        <button data-avg-act="help" title="快捷键">?</button>
      </div>
      <div class="avg-search"><svg><use href="#i-search"/></svg><input id="avgSearch" class="avg-input" placeholder="搜章节 / Block…" value="${esc(searchText)}" aria-label="搜索章节或 Block">${searchText ? '<button class="avg-search-x" data-avg-act="search-clear" aria-label="清空搜索">×</button>' : ''}</div>
      <div class="avg-tree" role="tree" aria-multiselectable="true" aria-label="章节与 Fragment">${rows || `<div class="avg-empty">${q ? esc(EMPTY.search) : esc(EMPTY.chapter)}</div>`}</div>
      <div class="avg-foot"><button data-avg-act="insert">插入 Block</button><button data-avg-act="help">快捷键 ?</button><span class="sp"></span><span class="avg-badge">${chapters.length} 章 · ${fragments.length} 段</span></div>`;
    const input = $('#avgSearch', treeEl);
    if (input) input.addEventListener('input', (e) => {
      searchText = e.target.value;
      renderTree();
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
    if (frag) {
      A.preview.blockId = (blocks.find((b) => b.fragmentId === id && b.frames > 0) || {}).id || A.preview.blockId;
      try { localStorage.setItem('mw.avgFragment', id); } catch (e) {}
    }
    renderSoon();
    scheduleStageSync();
  }
  function closeTab(id) {
    const i = A.openTabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    A.openTabs.splice(i, 1);
    if (A.activeTabId === id) A.activeTabId = A.openTabs.length ? A.openTabs[Math.max(0, i - 1)].id : '';
    renderSoon();
  }

  function renderTabs() {
    const tabs = A.openTabs.length ? A.openTabs.map((t) => `<div class="avg-tab ${A.activeTabId === t.id ? 'active' : ''}" data-tab="${esc(t.id)}" role="tab" aria-selected="${A.activeTabId === t.id}" tabindex="0">
        <span data-open="${esc(t.id)}">${esc(t.title)}</span><button class="avg-tab-x" data-close="${esc(t.id)}" aria-label="关闭页签">×</button></div>`).join('')
      : `<div class="avg-empty" style="padding:6px">点左侧章节 / Fragment 打开页签</div>`;
    blocksEl.innerHTML = `<div class="avg-toolbar">
        <span class="avg-badge" id="avgModeLabel">${A.debug ? '调试' : '剧本'}</span>
        <div class="avg-viewseg" role="group" aria-label="Block 视图">${VIEWS.map((v) => `<button data-view="${v.id}" class="${A.view === v.id ? 'active' : ''}" aria-pressed="${A.view === v.id}">${v.name}</button>`).join('')}</div>
        <span class="sp"></span>
        <button data-avg-act="insert" data-avg-write="1" title="${A.debug ? '调试快照中：只读' : 'Tab / 按钮插入 Block'}">插入 Block</button>
        <button data-avg-act="debug" title="Ctrl+Enter 调试运行">${A.debug ? '停止' : '调试运行'}</button>
        <button data-avg-act="layout" title="Alt+L 切换布局">${A.layout === 'advanced' ? '高级布局' : '基础布局'}</button>
        ${continuous ? `<button data-avg-act="cont-exit">退出连续对话</button>` : ''}
        <button data-avg-act="help" title="快捷键清单">快捷键</button>
      </div>
      <div class="avg-tabs" role="tablist" aria-label="打开的章节">${tabs}</div>
      <div class="avg-block-list" role="listbox" aria-label="Block 列表" tabindex="0">${blocksHTML()}</div>`;
  }

  /* ---------------- 中栏：Block 四视图 ---------------- */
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
            : `<code>${esc(b.raw)}</code>`}</div>`;
      }
      return `<article class="avg-blk kind-${esc(b.kind)} ${sel ? 'selected' : ''} ${contNext}" data-blk="${esc(b.id)}" data-line="${b.line}" tabindex="0" role="option" aria-selected="${sel}">
        <div class="hd"><span class="kind">${esc(KIND_LABEL[b.kind] || b.kind)}</span><b>${esc(b.title)}</b>
          <span class="sp"></span><span>${esc(fmtTime(b.start, S.tl ? S.tl.fps : 30))}</span><span>#${b.line}</span></div>
        <div class="bd">
          ${b.kind === 'dialog' || b.kind === 'narration'
            ? `<input class="blk-text" data-edit="${b.line}" value="${esc(b.text)}" aria-label="第 ${b.line} 行正文" ${A.debug ? 'readonly' : ''} title="${esc(b.raw)}">`
            : !b.raw.trim()
              ? `<input class="blk-blank" data-blank="${b.line}" placeholder="空白旁白 · 输入后生成台词" aria-label="空白 Block 旁白" ${A.debug ? 'readonly' : ''}>`
              : `<div class="blk-raw">${esc(b.raw)}</div>`}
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
    const batch = sel.length > 1 ? `<div class="avg-batch">批量编辑 ${sel.length} 个同类 Block · 改一项写全部</div>` : '';
    const field = (label, key, value, opts = {}) => `<div class="avg-field"><label>${esc(label)}</label>
      ${opts.multi ? `<textarea data-prop="${key}" rows="3" ${A.debug ? 'readonly' : ''}>${esc(value)}</textarea>`
        : `<input data-prop="${key}" value="${esc(value)}" ${A.debug ? 'readonly' : ''}>`}</div>`;
    let form = '';
    if (one.kind === 'dialog' || one.kind === 'narration') {
      form = field('角色', 'speaker', one.speaker) + field('正文', 'text', one.text, { multi: true }) + field('方法 / 差分', 'method', (one.parsed && one.parsed.method) || '') + field('演出', 'effect', (one.parsed && one.parsed.effect) || '');
    } else if (one.kind === 'scene') {
      form = field('目标', 'target', one.text) + field('方式', 'method', (one.parsed && one.parsed.method) || '');
    } else {
      form = field('指令', 'raw', one.raw, { multi: true });
    }
    inspectorEl.innerHTML = `<div class="avg-head"><b>检查器</b><span class="sp"></span><span class="avg-badge">${sel.length} 选中</span></div>
      ${batch}${form}
      <div class="avg-insp-ops">
        <button data-avg-act="copy-prop" data-avg-write="1" ${A.debug ? 'disabled title="调试快照中：只读"' : ''}>复制属性</button>
        <button data-avg-act="paste-prop" data-avg-write="1" ${!clipboardProps || A.debug ? 'disabled title="' + (A.debug ? '调试快照中：只读' : '先复制属性') + '"' : ''}>粘贴属性</button>
        <button data-avg-act="duplicate" data-avg-write="1" ${A.debug ? 'disabled title="调试快照中：只读"' : ''}>创建副本</button>
      </div>
      <div class="avg-empty">${esc(EMPTY.reference)}</div>`;
  }

  /* ---------------- 预览：复用舞台 canvas ---------------- */
  function renderPreviewChrome() {
    const b = blockOf(A.preview.blockId) || blockByLine(S.selection.line);
    previewEl.innerHTML = `<div class="avg-head"><b>预览</b><span class="sp"></span><span id="avgSyncStatus">${A.debug ? '调试快照' : '预览就绪'}</span></div>
      <div class="avg-preview-stage"><canvas id="avgMirror" width="960" height="540" class="avg-prev-canvas" aria-label="舞台画面镜像"></canvas></div>
      <div class="avg-prev-sub"><b>${b ? esc(b.title) : '未选中'}</b><p>${b ? esc(b.text || b.raw) : esc(EMPTY.preview)}</p>
      <span class="avg-badge">${esc(fmtTime(S.time, S.tl ? S.tl.fps : 30))}</span>
      <button data-avg-act="perf" title="演出全屏">演出全屏</button></div>`;
    startMirror();
  }
  function startMirror() {
    const paint = () => {
      const src = $('#stageCanvas');
      if (src && src.width && src.height) {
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
    { id: 'dialog', name: '台词' }, { id: 'voice', name: '语音' }, { id: 'bgm', name: 'BGM' },
    { id: 'sfx', name: '音效' }, { id: 'perf', name: '演出' }, { id: 'camera', name: '镜头' },
  ];
  function laneSegs(lane) {
    const segs = (S.tl && S.tl.segments) || [];
    if (lane === 'dialog') return segs.filter((s) => s.kind === 'dialog' && s.frames > 0).map((s) => ({ seg: s, label: (s.dialogue && s.dialogue.speakers[0] && s.dialogue.speakers[0].name) || '台词' }));
    if (lane === 'voice') return segs.filter((s) => /\{[^}]*voice[^}]*\}/i.test(s.raw || '') && s.frames > 0).map((s) => ({ seg: s, label: '语音' }));
    if (lane === 'bgm') {
      const out = []; let start = null, name = '';
      segs.forEach((s) => { const m = (s.raw || '').match(/<BGM>:(.+)/i); const k = m ? m[1].trim() : '';
        if (k !== name) { if (name && start != null) out.push({ seg: start, label: name, endSeg: s }); name = k; start = k ? s : null; }
      });
      if (name && start != null) out.push({ seg: start, label: name, endSeg: segs[segs.length - 1] });
      return out;
    }
    if (lane === 'sfx') return segs.filter((s) => (s.scene && s.scene.sfx || []).length).map((s) => ({ seg: s, label: s.scene.sfx.map((n) => String(n).split('/').pop()).join('、') }));
    if (lane === 'perf') return segs.filter((s) => /^<(fx|camera|weather|animation|prop|title)>/i.test(s.raw || '')).map((s) => ({ seg: s, label: (s.raw.match(/^<(\w+)/) || [])[1] || '演出' }));
    if (lane === 'camera') return segs.filter((s) => (s.scene && s.scene.camera) && ['push', 'panX', 'panY', 'shake', 'focus'].some((k) => Math.abs(Number(s.scene.camera[k] || 0)) > 0.01)).map((s) => ({ seg: s, label: '镜头动画' }));
    return [];
  }
  function renderTimeline() {
    const fps = S.tl ? S.tl.fps : 30;
    const zoom = MW.Timeline ? MW.Timeline.zoom : 64;
    const ppf = zoom / fps;
    const width = Math.max(800, Math.round((S.tl ? S.tl.totalFrames : 0) * ppf + 160));
    // 与主时间轴同尺度：标尺 34 / 轨道 28 / clip top 基准 34
    const laneH = 28;
    const rulerH = 34;
    const gutter = `<div class="avg-tl-ruler-sp" style="height:${rulerH}px"></div>` + TL_LANES.map((l) => `<div style="height:${laneH}px" title="${esc(l.name)}">${esc(l.name)}</div>`).join('');
    const ruler = (() => {
      let out = '';
      const step = (() => { const c = [1, 2, 5, 10, 15, 30, 60, 120]; return c.find((s) => s * zoom >= 54) || 120; })();
      const totalSec = (S.tl ? S.tl.totalFrames : 0) / fps;
      for (let sec = 0; sec <= totalSec + step; sec += step) out += `<div class="avg-tick" style="left:${Math.round(sec * zoom)}px">${esc(sec + 's')}</div>`;
      return out;
    })();
    const lanes = TL_LANES.map((l, i) => {
      const clips = laneSegs(l.id).map((x) => {
        const s = x.seg;
        const endFrame = x.endSeg ? x.endSeg.end : Math.max(s.end || s.start, s.start + 1);
        const x0 = Math.round((s.start) * ppf);
        const w = Math.max(5, Math.round((endFrame - s.start) * ppf));
        const active = A.selected.some((id) => (blockOf(id) || {}).line === s.line);
        return `<div class="avg-clip ${active ? 'selected' : ''}" role="button" tabindex="0" data-line="${s.line}" data-lane="${l.id}" aria-label="${esc(l.name)} · 第 ${s.line} 行 · ${esc(x.label)}" title="${esc(x.label)}" style="left:${x0}px;width:${w}px;top:${rulerH + i * laneH}px">${esc(x.label)}</div>`;
      }).join('');
      return `<div class="avg-lane" style="height:${laneH}px;top:${rulerH + i * laneH}px">${clips}</div>`;
    }).join('');
    const noData = !(S.tl && S.tl.segments && S.tl.segments.length);
    // 官方《演出段》三种视图：自由轨道 / 提词本 / 台本轨道（同一份段落数据）
    const TVIEWS = [['free', '自由轨道'], ['cue', '提词本'], ['script', '台本轨道']];
    const viewTabs = TVIEWS.map(([id, name]) => `<button data-avg-tlview="${id}" class="${A.tlView === id ? 'active' : ''}" title="官方演出视图：${name}">${name}</button>`).join('');
    let bodyHTML;
    if (A.tlView === 'cue') {
      // 提词本：按剧本顺序每条一行，左读台词右对时间，标尺下方显示同时在动的对象数
      const rows = (S.tl ? S.tl.segments : []).filter((s) => s.frames > 0).slice(0, 60).map((s) => {
        const t = fmtTime(s.start, fps);
        // 对白用正文，其它指令用可读的短描述，避免把底层代码/变量名暴露给作者
        const text = s.kind === 'dialog'
          ? MW.plain(((s.dialogue && s.dialogue.text) || '')).slice(0, 42)
          : (s.kind === 'comment' ? '注释' : (s.label && /^[\u4e00-\u9fa5A-Za-z0-9 ·]+$/.test(s.label) ? s.label : (s.kind || '指令'))).slice(0, 20);
        const active = A.selected.some((id) => (blockOf(id) || {}).line === s.line);
        const density = laneSegs('perf').filter((x) => x.seg.start <= s.start && (x.seg.end || x.seg.start) >= s.start).length;
        const kindLabel = { dialog: '对白', comment: '注释', scene: '场景', music: '音乐' }[s.kind] || '演出';
        return `<div class="avg-cue-row ${active ? 'selected' : ''}" data-line="${s.line}"><span class="cue-t">${esc(t)}</span><span class="cue-kind">${esc(kindLabel)}</span><span class="cue-text">${esc(text)}</span><span class="cue-density" title="同时在动的对象">${density ? '●'.repeat(Math.min(density, 5)) : '—'}</span></div>`;
      }).join('');
      bodyHTML = `<div class="avg-tl-cue">${rows || `<div class="avg-empty">${esc(EMPTY.timeline)}</div>`}</div>`;
    } else if (A.tlView === 'script') {
      // 台本轨道：按出场说话人分轨，轨道由指令类型决定（官方：不能手动换轨）
      const speakers = {};
      (S.tl ? S.tl.segments : []).filter((s) => s.kind === 'dialog' && s.frames > 0).forEach((s) => {
        const name = (s.dialogue && s.dialogue.speakers[0] && s.dialogue.speakers[0].name) || '旁白';
        (speakers[name] = speakers[name] || []).push(s);
      });
      bodyHTML = `<div class="avg-tl-script">${Object.keys(speakers).map((name) => `<div class="avg-script-lane"><div class="avg-script-head">${esc(name)}<span class="avg-badge">${speakers[name].length}</span></div><div class="avg-script-clips">${speakers[name].map((s) => {
        const x0 = Math.round((s.start) * ppf);
        const w = Math.max(5, Math.round(Math.max(s.end - s.start, 1) * ppf));
        const active = A.selected.some((id) => (blockOf(id) || {}).line === s.line);
        return `<div class="avg-clip ${active ? 'selected' : ''}" role="button" tabindex="0" data-line="${s.line}" style="left:${x0}px;width:${w}px" title="${esc(MW.plain((s.dialogue && s.dialogue.text) || '').slice(0, 40))}">${esc(MW.plain((s.dialogue && s.dialogue.text) || '').slice(0, 12))}</div>`;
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
        <span id="avgTlHint">点击标尺定位 · Ctrl+滚轮锚点缩放 · 拖动 clip 改开始时间</span>
        ${A.perfFullscreen ? `<button data-avg-act="perf-exit">返回剧本</button>` : ''}</div>
      <div class="avg-tl-main">${bodyHTML}</div>
      ${noData ? `<div class="avg-empty">${esc(EMPTY.timeline)}</div>` : ''}`;
    if (A.tlView === 'free') bindTimeline();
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
    if (ph && S.tl) ph.style.left = Math.round(S.time * (MW.Timeline ? MW.Timeline.zoom : 64) / S.tl.fps) + 'px';
    const sub = $('.avg-prev-sub', previewEl);
    if (sub) { const badge = sub.querySelector('.avg-badge'); if (badge) badge.textContent = fmtTime(S.time, S.tl ? S.tl.fps : 30); }
  }
  function bindTimeline() {
    const scroll = $('#avgTlScroll', timelineEl), content = $('#avgTlContent', timelineEl), ruler = $('#avgTlRuler', timelineEl);
    if (!scroll || !content) return;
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
          scroll.scrollLeft = Math.max(0, anchor * ppf - (e.clientX - rect.left));
        }
        anchor = null; renderSoon(); return;
      }
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); scroll.scrollLeft += e.deltaY * (e.shiftKey ? 3 : 1); }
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
        if (b) selectBlock(b.id, { noSeek: true });
        MW.selectLine(line, { seek: true });
        clip.setPointerCapture(e.pointerId);
        const startX = e.clientX; let moved = false;
        const move = (ev) => { if (Math.abs(ev.clientX - startX) > 3) { moved = true; clip.style.transform = `translateX(${ev.clientX - startX}px)`; } };
        const up = () => {
          clip.releasePointerCapture(e.pointerId);
          clip.removeEventListener('pointermove', move); clip.removeEventListener('pointerup', up);
          if (moved) {
            const ppf = (MW.Timeline ? MW.Timeline.zoom : 64) / (S.tl ? S.tl.fps : 30);
            const delta = Math.round((clip.getBoundingClientRect().left - (content.getBoundingClientRect().left + Number(clip.style.left.replace('px', '')))) / Math.max(0.0001, ppf));
            if (delta) { MW.setOv(line, { offset: (MW.getOv(line).offset || 0) + delta }, { label: '移动演出 clip' }); MW.toast(`clip 起始改为 ${delta >= 0 ? '+' : ''}${delta} 帧 · Ctrl+Z 撤销`); }
            renderSoon();
          }
        };
        clip.addEventListener('pointermove', move); clip.addEventListener('pointerup', up);
      });
      clip.addEventListener('dblclick', () => { if (clip.dataset.lane === 'camera') setPerf(true); });
    });
  }

  /* ---------------- 选择 / 联动 ---------------- */
  function selectBlock(id, opts = {}) {
    const b = blockOf(id); if (!b) return;
    if (opts.add && e_shift) {
      if (A.selected.includes(id)) A.selected = A.selected.filter((x) => x !== id); else A.selected.push(id);
    } else if (opts.range && A.anchor) {
      const list = visibleBlocks().map((x) => x.id);
      const a = list.indexOf(A.anchor), z = list.indexOf(id);
      if (a >= 0 && z >= 0) A.selected = list.slice(Math.min(a, z), Math.max(a, z) + 1);
      else A.selected = [id];
    } else A.selected = [id];
    A.anchor = id; A.preview.blockId = id;
    renderSoon();
    if (!opts.noSeek) scheduleStageSync();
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

  /* ---------------- Block 编辑：增删改 / 复制粘贴 / 批量 ---------------- */
  function writeText(line, text) {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    MW.setLineText(line, text);
    rebuildSoon();
  }
  function writeRaw(line, raw) {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    MW.replaceLine(line, raw, 'AVG 改 Block');
    rebuildSoon();
  }
  const rebuildSoon = debounce(() => { buildModel(); render(); }, 180);
  function applyProp(prop, value) {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    const sel = A.selected.map(blockOf).filter(Boolean);
    sel.forEach((b) => {
      if (prop === 'text') {
        if (b.kind === 'dialog' || b.kind === 'narration') writeText(b.line, value);
        else writeRaw(b.line, value);
      } else if (prop === 'speaker') {
        writeRaw(b.line, b.raw.replace(/^\[[^\]]+\]/, '[' + value + ']'));
      } else if (prop === 'target' || prop === 'method' || prop === 'effect') {
        const p = MW.parseLine(b.raw);
        let raw = b.raw;
        if (prop === 'method' && p.type === 'dialog') raw = raw.replace(/^(?:\[[^\]]+\])<[^>]*>:/, `[${p.speakers.map((x) => x.name).join(',')}]<${value}>:`);
        else if (prop === 'effect' && p.type === 'dialog') raw = raw.replace(/<[^>]+>(\s*)$/, value ? `<${value}>$1` : '$1');
        else raw = raw.replace(/(^<[^>]+>:)([\s\S]*)$/, `$1${value}`);
        writeRaw(b.line, raw);
      } else writeRaw(b.line, value);
    });
    MW.toast(sel.length > 1 ? `已把「${prop}」写入 ${sel.length} 个 Block` : '参数已写入剧本');
  }
  function deleteSelected() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    const lines = A.selected.map(blockOf).filter(Boolean).map((b) => b.line).sort((a, b) => b - a);
    if (!lines.length) return;
    const commit = () => {
      const before = lines.map((l) => MW.getLine(l));
      lines.forEach((l) => MW.deleteLine(l, '删除 Block'));
      A.selected = []; A.anchor = 0;
      buildModel(); render();
      toastUndo(`已删除 ${lines.length} 个 Block`, () => { lines.slice().reverse().forEach((l, i) => MW.insertLineBefore(l, before[i], '撤销删除')); buildModel(); render(); });
    };
    if (lines.length > 5) {
      MW.Dialogs.open({ title: '批量删除', eyebrow: 'AVG Studio', size: 'narrow',
        body: `<p>将删除 ${lines.length} 个 Block（第 ${lines.slice(-5).join('、')}… 等）。此操作可 Ctrl+Z 撤销。</p>`,
        footer: `<button class="btn ghost" data-close="1">取消</button><button class="btn danger" id="avgDelOk">删除 ${lines.length} 个</button>`,
        mount: (box) => { const b = box.querySelector('#avgDelOk'); if (b) b.onclick = () => { MW.closeModal(); commit(); }; } });
    } else commit();
  }
  function duplicateSelected() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    const b = blockOf(A.selected[0] || A.preview.blockId); if (!b) return;
    MW.duplicateLine(b.line);
    A.selected = []; buildModel(); render(); MW.toast('已创建 Block 副本');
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
    MW.toast(`${cut ? '已剪切' : '已复制'} ${clipboard.length} 个 Block`);
  }
  function pasteBlocks() {
    if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
    if (!clipboard.length) return;
    const anchor = blockOf(A.anchor || A.preview.blockId);
    let at = anchor ? anchor.line : Math.max(1, (S.doc.rgl || '').split('\n').length - 1);
    clipboard.forEach((c) => { MW.insertLine(at++, c.raw, '粘贴 Block'); });
    buildModel(); render(); MW.toast(`已粘贴 ${clipboard.length} 个 Block 到锚点后`);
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
    // 过滤后必须保留原始行号，否则 doInsert 会按过滤索引取错 Block
    const cols = INSERT_COLS.map((col, ci) => `<div><h5>${esc(col.name)}</h5>${col.items.map((it, ri) => ({ it, ri })).filter(({ it }) => !m.q || it.name.includes(m.q)).map(({ it, ri }) =>
      `<button data-col="${ci}" data-row="${ri}" title="${esc(it.hint || '')}" class="${m.col === ci && m.row === ri ? 'focus' : ''}">${esc(it.name)}</button>`).join('')}</div>`).join('');
    const wrap = document.createElement('div');
    wrap.id = 'avgInsertMenu'; wrap.className = 'avg-insert';
    wrap.style.cssText = `left:${m.x}px;top:${m.y}px;position:fixed`;
    wrap.innerHTML = `<input class="avg-input" id="avgInsertSearch" placeholder="搜索插入项…" value="${esc(m.q)}" style="grid-column:1/-1">
      ${cols}<div class="avg-insert-hint">← → 跨列 · ↑ ↓ 选项 · Enter 插入 · Esc 关闭</div>`;
    root.appendChild(wrap);
    const inp = $('#avgInsertSearch', wrap);
    inp.focus();
    inp.oninput = (e) => { m.q = e.target.value; m.row = 0; drawInsertMenu(); };
    wrap.querySelectorAll('button[data-col]').forEach((b) => {
      b.onclick = () => doInsert(Number(b.dataset.col), Number(b.dataset.row));
    });
  }
  function doInsert(ci, ri) {
    const item = INSERT_COLS[ci] && INSERT_COLS[ci].items[ri];
    if (!item) return;
    const anchor = blockOf(A.anchor || A.preview.blockId);
    const anchorLine = anchor ? anchor.line : (S.doc.rgl || '').split('\n').length - 1;
    if (item.act === 'stage') {
      closeMenus();
      if (anchor) MW.selectLine(anchor.line, { seek: false });
      if (MW.Perf && MW.Perf.openAt) MW.Perf.openAt(anchorLine);
      return;
    }
    if (item.continuous) {
      const speaker = firstCast();
      continuous = { speaker };
      MW.toast(`进入连续对话：${speaker} · 换行沿用角色，空行 Enter 退出`);
      closeMenus(); return;
    }
    MW.insertLine(anchorLine, item.text(), '插入 Block');
    closeMenus(); buildModel(); render();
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
    showMenu(x, y, [
      { label: n > 1 ? `已选 ${n} 个 · 批量删除` : '删除 Block', run: deleteSelected },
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
    A.selected.map(blockOf).filter(Boolean).forEach((b) => MW.setOv(b.line, clipboardProps.values, { label: '粘贴 Block 属性' }));
    MW.toast(`已把 ${clipboardProps.changed.length || 0} 项改动粘贴到 ${A.selected.length} 个 Block`);
  }
  function treeMenu(x, y, id) {
    const ch = chapterOf(id); const fr = fragmentOf(id);
    showMenu(x, y, [
      { label: ch ? (ch.disabled ? '启用此章' : '禁用此章') : '禁用所属章', run: () => toggleChapter(ch ? ch.id : fr.chapterId) },
      { label: '新建 Fragment', run: () => newFragment(ch ? ch.id : fr.chapterId) },
      { label: '用所选新建目录', run: newFolder },
      { sep: true },
      { label: '在 Block 区打开', run: () => openTab(fr ? 'fragment' : 'chapter', id, (fr || ch).title) },
    ]);
  }
  function toggleChapter(id) {
    const ch = chapterOf(id); if (!ch) return;
    ch.disabled = !ch.disabled;
    if (ch.disabled) disabledChapters.add(id); else disabledChapters.delete(id);
    try { localStorage.setItem('mw.avgDisabled', JSON.stringify([...disabledChapters])); } catch (e) {}
    MW.toast(`${ch.title} 已${ch.disabled ? '禁用（Block 区隐藏）' : '启用'}`);
    renderSoon();
  }
  function newFragment(chapterId) {
    const ch = chapterOf(chapterId); if (!ch) return;
    const id = `fr-${ch.id}-custom-${Date.now()}`;
    fragments.push({ id, chapterId: ch.id, title: '新建 Fragment', start: ch.end, end: ch.end });
    openTab('fragment', id, '新建 Fragment');
    MW.toast('已新建 Fragment（指向本章末尾，写入台词后即可编辑）');
  }
  function newFolder() {
    const id = `ch-custom-${Date.now()}`;
    chapters.push({ id, line: (S.doc.rgl || '').split('\n').length, start: 1, end: 1, title: '新建目录', episode: (S.source || {}).episode || '', disabled: false });
    try { localStorage.setItem('mw.avgDisabled', JSON.stringify([...disabledChapters])); } catch (e) {}
    openTab('chapter', id, '新建目录');
    MW.toast('已用所选建立目录');
  }

  /* ---------------- 视图 / 布局 / 调试 / 演出全屏 ---------------- */
  function cycleView(dir = 1) {
    const i = VIEWS.findIndex((v) => v.id === A.view);
    A.view = VIEWS[(i + dir + VIEWS.length) % VIEWS.length].id;
    try { localStorage.setItem('mw.avgView', A.view); } catch (e) {}
    MW.toast(`Block 视图：${VIEWS.find((v) => v.id === A.view).name} · 选中与预览保持不变`);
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
      debugSnapshot = { view: A.view, layout: A.layout, selected: A.selected.slice(), tab: A.activeTabId, blockId: A.preview.blockId, label: ($('#avgModeLabel') || {}).textContent };
      A.debug = true; A.perfFullscreen = false;
      avgLogs = [`[debug] 进入快照 · ${Date.now()}`, `[debug] 段落 ${A.chapterId || '-'} / ${A.fragmentId || '-'}`];
      MW.toast('调试运行：剧本已快照隔离，写操作禁用，Esc 停止');
    } else {
      A.debug = false;
      if (debugSnapshot) {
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
      ['4', '进入 AVG 模式'],
      ['F5 / Shift+F5', '调试运行 / 模拟游玩（官方）'],
      ['Ctrl/⌘+F / P', '顶部搜索（官方）'],
      ['Alt+V', '循环四视图'], ['Alt+L', '切换布局'],
      ['Tab', '七类 Block 插入菜单（官方分类）'],
      ['Ctrl/⌘+A', '全选当前 Fragment 的 Block（官方）'],
      ['Ctrl/⌘+D', '创建副本'], ['Ctrl/⌘+C/X/V', '复制 / 剪切 / 粘贴'],
      ['Ctrl/⌘+W', '关闭当前页签'], ['Ctrl/⌘+Enter', '调试运行 / 停止'],
      ['Alt+↑ / ↓', '移动 Block'], ['↑ / ↓', '上一个 / 下一个 Block'],
      ['Delete / Backspace', '删除选中 Block'], ['Esc', '菜单 → 弹层 → 调试 → 焦点 → 清除选中'],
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
    if (insertMenu) {
      // 顶部搜索框可以自由输入；只有导航键 / Enter / Esc 交给菜单
      const inSearch = e.target && e.target.id === 'avgInsertSearch';
      if (inSearch && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(e.key)) return false;
      if (e.key === 'ArrowLeft') { e.preventDefault(); insertMenu.col = Math.max(0, insertMenu.col - 1); insertMenu.row = 0; drawInsertMenu(); return true; }
      if (e.key === 'ArrowRight') { e.preventDefault(); insertMenu.col = Math.min(INSERT_COLS.length - 1, insertMenu.col + 1); insertMenu.row = 0; drawInsertMenu(); return true; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const n = INSERT_COLS[insertMenu.col].items.length;
        insertMenu.row = (insertMenu.row + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; drawInsertMenu(); return true;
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
    // Ctrl+F / Ctrl+P：聚焦章节树搜索（官方"顶部搜索"在 Story 编辑器内查找 Block/资源）
    if (mod && (k === 'f' || k === 'p')) {
      e.preventDefault();
      const inp = $('#avgSearch'); if (inp) inp.focus();
      return true;
    }
    if (mod && k === 'enter') { e.preventDefault(); setDebug(!A.debug); return true; }
    if (mod && k === 'w') { e.preventDefault(); if (A.activeTabId) closeTab(A.activeTabId); return true; }
    if (mod && k === 'a') { // Ctrl+A：全选当前 Fragment 的 Block（官方演出段/编辑器全选）
      e.preventDefault();
      A.selected = blocks.filter((b) => !A.fragmentId || b.fragmentId === A.fragmentId).map((b) => b.id);
      if (A.selected.length) MW.toast(`已选 ${A.selected.length} 个 Block`, 'ok', 1200);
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
    if (continuous && e.key === 'Enter' && inBlocks) {
      e.preventDefault();
      if (e.target && e.target.matches('input') && !String(e.target.value || '').trim()) {
        continuous = null; MW.toast('已退出连续对话（空行 Enter）'); renderSoon(); return true;
      }
      const raw = `[${continuous.speaker}]:`;
      const anchor = blockOf(A.anchor || A.preview.blockId);
      MW.insertLine(anchor ? anchor.line : (S.doc.rgl || '').split('\n').length - 1, raw, '连续对话');
      buildModel(); render(); return true;
    }
    return false;
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    treeEl.addEventListener('click', (e) => {
      const act = e.target.closest('[data-avg-act]');
      if (act && act.dataset.avgAct === 'debug-stop') { setDebug(false); return; }
      const fold = e.target.closest('[data-avg-act="tree-fold"]');
      if (fold) { treeCollapsed = !treeCollapsed; try { localStorage.setItem('mw.avgTreeCollapsed', treeCollapsed ? '1' : '0'); } catch (err) {} renderTree(); return; }
      if (e.target.closest('[data-avg-act="help"]')) { showHelp(); return; }
      if (e.target.closest('[data-avg-act="search-clear"]')) { searchText = ''; renderTree(); return; }
      if (e.target.closest('[data-avg-act="insert"]')) { const r = treeEl.getBoundingClientRect(); openInsertMenu(r.left + 12, r.top + 90); return; }
      if (e.target.closest('[data-avg-act="new-chapter"]')) {
        const at = (S.doc.rgl || '').split('\n').length;
        MW.insertLine(at - 1, '#s 新章节', '新建章节').then(() => { buildModel(); render(); MW.toast('新章节已加到剧本末尾', 'ok', 1600); });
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
      if (fr) { openTab('fragment', fr.dataset.fr, fr.textContent.trim()); return; }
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
      const blk = e.target.closest('[data-blk]');
      if (blk && !e.target.matches('input')) selectBlock(blk.dataset.blk, { add: e.ctrlKey || e.metaKey, range: e.shiftKey });
    });
    blocksEl.addEventListener('input', (e) => {
      const el = e.target.closest('[data-edit]'); if (!el) return;
      const b = blockByLine(Number(el.dataset.edit)); if (!b) return;
      writeText(b.line, el.value);
    });
    // 空白 Block：输入后离开 / 回车才写成一句旁白，避免每敲一个字就重渲染掉焦点
    blocksEl.addEventListener('change', (e) => {
      const el = e.target.closest('[data-blank]');
      if (el && el.value.trim()) writeRaw(Number(el.dataset.blank), `[旁白]:${el.value.trim()}`);
    });
    blocksEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('[data-blank]')) { e.preventDefault(); e.target.blur(); }
    });
    blocksEl.addEventListener('dblclick', (e) => {
      const blk = e.target.closest('[data-blk]'); if (!blk) return;
      const b = blockOf(blk.dataset.blk); if (b && b.kind === 'perf') setPerf(true);
    });
    blocksEl.addEventListener('contextmenu', (e) => {
      const blk = e.target.closest('[data-blk]'); if (!blk) return;
      e.preventDefault();
      if (!A.selected.includes(blk.dataset.blk)) selectBlock(blk.dataset.blk, { noSeek: true });
      blockMenu(e.clientX, e.clientY);
    });

    inspectorEl.addEventListener('click', (e) => {
      const act = e.target.closest('[data-avg-act]');
      if (!act) return;
      const k = act.dataset.avgAct;
      if (k === 'debug-stop') setDebug(false);
      else if (k === 'duplicate') duplicateSelected();
      else if (k === 'copy-prop') copyProps();
      else if (k === 'paste-prop') pasteProps();
    });
    inspectorEl.addEventListener('change', (e) => {
      const el = e.target.closest('[data-prop]'); if (!el) return;
      applyProp(el.dataset.prop, el.value);
    });
    previewEl.addEventListener('click', (e) => {
      const act = e.target.closest('[data-avg-act]');
      if (!act) return;
      if (act.dataset.avgAct === 'perf') setPerf(true);
      if (act.dataset.avgAct === 'perf-exit') setPerf(false);
    });
    // 演出段三视图切换（官方：自由轨道 / 提词本 / 台本轨道）
    timelineEl.addEventListener('click', (e) => {
      const vt = e.target.closest('[data-avg-tlview]');
      if (vt) { setTlView(vt.dataset.avgTlview); return; }
      const row = e.target.closest('.avg-cue-row');
      if (row && row.dataset.line) { selectBlock('blk-' + row.dataset.line, { noSeek: false }); return; }
      const clip = e.target.closest('.avg-clip');
      if (clip && clip.dataset.line && !clip.dataset.lane) { selectBlock('blk-' + clip.dataset.line, { noSeek: false }); }
    });

    MW.on('compiled', () => { appendShortcuts(); if (!isTypingInAvg()) { buildModel(); renderSoon(); } setTimeout(() => updateDebugChrome(), 0); });
    MW.on('doc', () => { if (S.mode === 'avg' && !isTypingInAvg()) { buildModel(); renderSoon(); } });
    MW.on('selection', () => {
      if (S.mode !== 'avg' || isTypingInAvg()) return;
      const b = blockByLine(S.selection.line);
      if (b && !A.selected.includes(b.id)) { A.selected = [b.id]; A.preview.blockId = b.id; renderSoon(); }
    });
    MW.on('tick', () => { if (S.mode === 'avg') { A.preview.frame = S.time; tickTimeline(); } });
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
    // 恢复上次 Fragment
    try {
      const last = localStorage.getItem('mw.avgFragment');
      if (last && fragmentOf(last)) { A.fragmentId = last; A.chapterId = fragmentOf(last).chapterId; A.restoredFragment = true; }
    } catch (e) {}
    if (A.fragmentId) {
      const tab = { kind: 'fragment', id: A.fragmentId, title: (fragmentOf(A.fragmentId) || {}).title || 'Fragment' };
      A.openTabs.push(tab); A.activeTabId = tab.id;
    }
    bind();
    render();
    built = true;
  }

  MW.AVG = {
    init,
    enter: () => {
      if (!built) { init(); return; }
      buildModel();
      // 首次进入：自动打开第一个 Fragment，并停在一句真正有画面的台词上（复用 boot 的选句偏好）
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
    exit: () => { closeMenus(); A.perfFullscreen = false; A.debug = false; render(); },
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
