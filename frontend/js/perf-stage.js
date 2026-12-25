/* 摸工坊 · 演出台（第四模式）
 * ------------------------------------------------------------
 * 挑效果 → 立刻插进剧本并在舞台上循环播放那一段 → 拖滑块实时改 → 存成自己的预设或指令。
 *
 * 分工：效果有哪些、分几类、参数怎么叫、一行指令怎么写、占不占剧情时间——全部问内核（/api/perf/*）；
 * 这里只负责把目录画出来、把用户的调整送回内核、把生成的指令行写进剧本。
 * 剧本是唯一事实来源：演出指令是真实的剧本行，所以别的模式里立刻能看到，不用另外同步。
 */
(function () {
  'use strict';
  const MW = window.MW;
  if (!MW) return;
  const { $, $$, esc, clamp, debounce, fmtTime } = MW;
  const S = MW.S;

  const GROUPS = ['cmd', 'preset', 'lens', 'flash', 'mood', 'camera', 'particle', 'curtain', 'transition', 'act', 'text', 'video', 'flow'];
  const pref = (k, d) => { try { const v = localStorage.getItem('mw.pf.' + k); return v == null ? d : v; } catch (e) { return d; } };
  const savePref = (k, v) => { try { localStorage.setItem('mw.pf.' + k, String(v)); } catch (e) {} };
  const onOff = (k, d) => pref(k, d ? '1' : '0') === '1';

  const P = (S.perf = S.perf || {
    group: 'cmd', libTab: 'effects', q: '', simple: true, stack: false, place: 'auto', loop: true, demo: false, restore: false,
    trial: [],            // 试用中的剧本行：[{ line, text, id, name, params, advance, frames, advance0, restore?, restoreOf?, restores? }]
    edit: null,           // 正在修改的剧本里已有的一行演出
    anchor: 0,            // 锚点：效果插在这句台词旁边
    sel: -1,              // 参数面板正在编辑试用里的第几条
    videos: null,
  });
  if (GROUPS.includes(pref('group', 'cmd'))) P.group = pref('group', 'cmd');
  if (['effects', 'presets', 'commands'].includes(pref('libTab', 'effects'))) P.libTab = pref('libTab', 'effects');
  P.simple = onOff('simple', true);
  P.stack = onOff('stack', false);
  P.place = ['auto', 'before', 'after'].includes(pref('place', 'auto')) ? pref('place', 'auto') : 'auto';
  P.loop = onOff('loop', true);
  P.restore = onOff('restore', false);
  P.overlay = onOff('overlay', false);

  let CAT = null;                 // 内核给的目录：{ groups, effects, commands, items }
  const byId = new Map();
  /** 结尾还原：按效果目录判断要补哪些复位行、补在哪（纯逻辑在 features/perf/restore-at-end.js） */
  const Restore = MW.Features.Perf.createRestore({ find: (id) => byId.get(id) || null });
  let libEl, viewEl, paramEl, miniEl;
  let built = false, active = false;
  let loopA = 0, loopB = 0;       // 循环播放的那一段
  let gesture = false;            // 一次拖动只记一条撤销
  let near = [];                  // 锚点附近剧本里已有的演出（供内部参考，不在右栏展示）
  let sampleDoc = null, savedReal = null;
  let seq = 0;

  const GNAME = { cmd: '组合指令', preset: '预设库' };
  const GICON = { cmd: 'command', preset: 'pin', lens: 'wand', flash: 'sparkle', mood: 'image', camera: 'camera', particle: 'weather',
    curtain: 'layers', transition: 'refresh', act: 'user', text: 'text', video: 'film', flow: 'clock' };
  // 示例画面：剧本还是空的（或想看中性画面）时，拿示例工程当舞台
  const DEMO = [
    '<background>:bg_study',
    '[柳在宽.default]:书房里没有开灯，只有桌上一盏绿罩台灯。',
    '[崔允.冷淡]:先进去吧，外面太冷了。',
    '<background>:bg_street',
    '[柳在宽.default]:今晚的雨，下得没完没了。',
  ];
  const NO_TRIAL = '<span class="pf-hint">选好效果后会在这里循环播放；拖下面的滑块可以逐帧看。</span>';

  /* ---------------- 小工具 ---------------- */
  const paint = (el) => { const p = Number(el.max) > Number(el.min) ? (el.value - el.min) / (el.max - el.min) * 100 : 0; el.style.setProperty('--fill', p + '%'); };
  const isAnchorLine = (n) => {
    const p = MW.parseLine(MW.getLine(n));
    return p.type === 'dialog' || (p.type === 'place' && p.what === 'background');
  };
  const lineLabel = (text) => {
    const p = MW.parseLine(text);
    if (p.type === 'dialog') { const s = MW.plain(p.text || ''); return s.length > 24 ? s.slice(0, 24) + '…' : s || '（空白台词）'; }
    return p.type === 'place' ? `场景 · ${p.target || ''}` : '指令';
  };
  const svgIn = (ico) => `<svg><use href="#i-${ico}"/></svg>`;
  /** 内置组合指令里的占位名换成工程里已定义的第一个背景 / 背景音乐，避免插入后变成 W_MEDIA_404。 */
  function fillCommandPlaceholders(texts) {
    const media = (S.summary && S.summary.mediaByType) || {};
    const bg = (media.Background || [])[0] || 'black';
    const bgm = (media.BGM || [])[0] || 'stop';
    return texts.map((text) => String(text).replace(/背景名/g, bg).replace(/音乐名/g, bgm));
  }

  /* ---------------- 拆分出的功能模块（features/perf/*） ---------------- */
  const Trial = MW.Features.Perf.createTrialHelpers({ byId, stateBefore: (frame) => stateBefore(frame) });
  const Lib = MW.Features.Perf.createLibraryView({ P, byId, esc, svgIn, GICON, getCat: () => CAT, rows: () => rows() });
  const View = MW.Features.Perf.createPreviewView({
    S, P, esc, svgIn, fmtTime, paint, lineLabel, NO_TRIAL,
    getEl: () => viewEl, isActive: () => active, getRange: () => ({ a: loopA, b: loopB }),
  });
  const Mini = MW.Features.Perf.createMiniTimeline({
    S, P, byId, clamp, esc, fmtTime, lineLabel,
    getEl: () => miniEl, isActive: () => active,
    computeLoop: () => computeLoop(), retimeRestores: (entry, label) => retimeRestores(entry, label),
    renderTrialStrip: () => renderTrialStrip(), renderParams: () => renderParams(),
  });
  const Store = MW.Features.Perf.createPresetStore({
    P, byId, esc, getCat: () => CAT, cur: () => cur(),
    refreshItems: () => refreshItems(), renderLib: () => renderLib(), renderQuickbar: () => renderQuickbar(),
  });
  const Panel = MW.Features.Perf.createParamPanel({
    S, P, Restore, esc, paint,
    getEl: () => paramEl, isActive: () => active, cur: () => cur(), curDef: () => curDef(),
    restoreToggleHTML: (c, canRestore, restoreOn) => restoreToggleHTML(c, canRestore, restoreOn),
    trialItemsHTML: () => trialItemsHTML(), beginGesture: () => beginGesture(), endGesture: () => endGesture(),
    trackEdit: (job) => trackEdit(job), setParam: (k, v, live) => setParam(k, v, live),
    gesture: () => gesture, pending: () => pending, renderTrialStrip: () => renderTrialStrip(),
    restoreFixes: (c) => restoreFixes(c), framesOf: (c) => Trial.framesOf(c),
    removeLines: (lines, label, keepRest) => removeLines(lines, label, keepRest),
    computeLoop: () => computeLoop(), loadNear: () => loadNear(),
  });
  const Quickbar = MW.Features.Perf.createQuickbar({
    esc, getCat: () => CAT, ensureCatalog: () => ensureCatalog(),
    pick: (kind, id, insert) => pick(kind, id, insert), quickInsert: (lines, label) => quickInsert(lines, label),
  });
  async function ensureCatalog() {
    if (CAT) return CAT;
    const r = await MW.api.perfCatalog();
    MW.CommandZh.install(r);
    const allItems = r.items || [];
    CAT = { groups: r.groups || [], effects: r.effects || [], commands: r.commands || [], items: allItems.filter(i=>i.kind!=='template'), templates: allItems.filter(i=>i.kind==='template') };
    byId.clear();
    CAT.effects.forEach((e) => byId.set(e.id, e));
    return CAT;
  }
  async function refreshItems() {
    if (!CAT) return;
    try {
      const allItems = (await MW.api.perfCatalog()).items || [];
      CAT.items = allItems.filter(i=>i.kind!=='template');
      CAT.templates = allItems.filter(i=>i.kind==='template');
    } catch (e) {}
  }

  /* ---------------- 锚点：效果插在哪句台词旁边 ---------------- */
  function computeAnchor() {
    const lines = MW.lines();
    const cur = (S.selection && S.selection.line) | 0;
    if (cur && cur <= lines.length && isAnchorLine(cur)) return cur;
    for (let n = Math.min(cur, lines.length); n >= 1; n--) if (isAnchorLine(n)) return n;
    for (let n = cur + 1; n <= lines.length; n++) if (isAnchorLine(n)) return n;
    return 0;
  }
  function stepAnchor(dir) {
    const total = MW.lines().length;
    for (let n = (P.anchor || 0) + dir; n >= 1 && n <= total; n += dir) {
      if (isAnchorLine(n)) { P.anchor = n; onAnchorMove(); return; }
    }
  }
  function onAnchorMove() {
    P.trial = []; P.edit = null; P.sel = -1;
    computeLoop();
    MW.pause();
    const st = MW.stmtOfLine(P.anchor);
    if(active){ MW.seekFrame(st ? st.start : 0, { select: false }); S.selection.line = P.anchor; }
    renderView(); renderParams(); renderMiniTimeline();
    loadNear().then(() => { if (!cur()) renderParams(); });
  }

  /* ---------------- 试用：把指令行写进剧本 ---------------- */
  /** 自动位置：要让后面等的（闪白、幕布、镜头）放在这句台词之后；一直生效的（雨、滤镜）放在之前，这句台词就有 */
  function autoIndex(arr, anchor, infos) {
    if (P.place === 'before') return clamp(anchor - 1, 0, arr.length);
    if (P.place === 'after') return clamp(anchor, 0, arr.length);
    const first = infos.find((x) => x && x.id);
    // 转场要用在下一次换背景之前
    if (first && byId.get(first.id) && byId.get(first.id).tag === 'transition') {
      for (let n = Math.max(1, anchor); n <= arr.length; n++) if (/^\s*<background>/i.test(arr[n - 1])) return n - 1;
    }
    return infos.some((x) => x && x.advance) ? clamp(anchor, 0, arr.length) : clamp(anchor - 1, 0, arr.length);
  }

  /** 把几行演出指令写进剧本（默认替换掉上一次试用；打开了「叠加」就接着往后加；打开了「结尾还原」就给会留下画面的演出补复位行） */
  async function applyLines(texts, label) {
    if (!S.doc || !CAT) return null;
    Trial.relink(P.trial);
    const original=S.doc.rgl;
    const r = await MW.api.perfParse(texts);
    if (!active || S.doc.rgl!==original) return null;
    const infos = r.items || [];
    const stack = P.stack && P.trial.length > 0;
    const olds = stack ? [] : P.trial.map((t) => t.line).filter((n) => n >= 1).sort((a, b) => b - a);
    const kept = stack ? P.trial.slice() : [];
    const anchorText = MW.getLine(P.anchor);
    const expectAnchor = P.anchor - olds.filter((n) => n <= P.anchor).length;
    let first = 0;
    // 结尾还原：演出前的画面状态决定复位行怎么写（镜头之前推过就写回推近值，滤镜之前开着就写回强度）
    const st = MW.stmtOfLine(P.anchor);
    const placedAfter = P.place === 'after' || (P.place === 'auto' && infos.some((x) => x && x.advance));
    const prev = st ? stateBefore(placedAfter ? st.end - 1 : st.start - 1) : {};
    // 并行叠加模式：为占时单行效果自动前置 <at>:time=(0,frames)，让它落在并行覆盖轨上，不推挤后续对白与音频
    const finalTexts = P.overlay ? texts.map((text, i) => {
      const inf = infos[i];
      if (!inf || !inf.advance || /^\s*<at>/i.test(text) || /^<fx:trans\./i.test(text)) return text;
      const dur = Math.max(1, Number(inf.frames) || 24);
      return `<at>:time=(0,${dur})${text}`;
    }) : texts;
    const rows = [], tail = [];
    let tailAt = [];
    try {
      await MW.mutateScript((a) => {
        olds.forEach((n) => { if (n >= 1 && n <= a.length) a.splice(n - 1, 1); });
        const anchor = Math.max(0, expectAnchor);
        let idx;
        if (stack) {
          // 叠加：接在上一条试用后面；但如果这次的效果要占时间，而上一条在台词前面，就放到台词后面
          const last = kept[kept.length - 1].line - olds.filter((n) => n < kept[kept.length - 1].line).length;
          idx = clamp(infos.some((x) => x && x.advance) && !P.overlay && last < anchor ? anchor : last, 0, a.length);
        } else idx = autoIndex(a, anchor, P.overlay ? infos.map((x) => (x ? Object.assign({}, x, { advance: false }) : x)) : infos);
        first = idx + 1;
        // 紧跟演出的复位行（end）和放到这一句末尾的复位行（persist）
        const endRows = [], tailRows = [];
        if (P.restore) {
          const before = a[idx - 1] || '';
          finalTexts.forEach((text, i) => {
            const plan = Restore.plan(infos[i], text, before, prev);
            if (!plan) return;
            for (const line of plan.lines) (plan.when === 'end' ? endRows : tailRows).push({ text: line, effect: i, restore: true, plan });
          });
        }
        rows.length = 0; tail.length = 0;
        finalTexts.forEach((text, i) => {
          rows.push({ text, info: infos[i], effect: i, restore: false, prev });
          rows.push(...endRows.filter((x) => x.effect === i));
        });
        a.splice(idx, 0, ...rows.map((x) => x.text));
        if (tailRows.length) {
          // 这一句末尾：台词行（或放在它后面的演出行）之后，到下一句 / 它的定时前缀之前
          const anchorIdx = Math.max(0, anchor - 1 + (idx < anchor ? rows.length : 0));
          tail.push(...tailRows);
          tailAt = insertRestoreLines(a, Math.max(anchorIdx, idx), anchorIdx, tailRows.map((x) => x.text)).map((k) => k + 1);
        }
        S.selection.line = first;
      }, label || (stack ? '演出台：叠加效果' : '演出台：加效果'), { select: null });
    } catch (e) { MW.toast('写入失败：' + e.message, 'err'); return null; }
    if(!active)return null;
    // 锚点 / 留下的试用：行号可能变了，按原文对回去
    if (MW.getLine(P.anchor) !== anchorText) {
      let hit = 0;
      for (let d = 1; d <= texts.length + 2 && !hit; d++) {
        if (MW.getLine(expectAnchor + d) === anchorText) hit = expectAnchor + d;
        else if (MW.getLine(expectAnchor - d) === anchorText) hit = expectAnchor - d;
      }
      P.anchor = hit || computeAnchor();
    }
    const entries = rows.map((x, k) => trialEntry(first + k, x)).concat(tail.map((x, k) => trialEntry(tailAt[k], x)));
    entries.sort((x, y) => x.line - y.line);
    for (const e of entries) if (e.restore) {
      const owner = entries.find((x) => !x.restore && x.effect === e.effect);
      if (owner) { e.restoreOf = owner; (owner.restores || (owner.restores = [])).push(e); }
    }
    Trial.relink(kept);
    P.trial = kept.concat(entries);
    P.edit = null;
    P.sel = P.trial.findIndex((t, i) => i >= kept.length && t.id && !t.restore);
    await afterScriptChange();
    return entries.filter((e) => !e.restore);
  }

  /* ---------------- 结尾还原：复位行跟演出一起插、一起撤、一起改时间 ---------------- */
  /** 把「这一句结束时」的复位行放到这一句末尾；返回新插入行的下标（0 起） */
  function insertRestoreLines(a, fromIdx, anchorIdx, texts) {
    let end = Math.max(0, fromIdx, anchorIdx);
    while (end + 1 < a.length && Trial.isAttachedLine(a[end + 1])) end++;
    a.splice(end + 1, 0, ...texts);
    return texts.map((_, k) => end + 1 + k);
  }
  /** 演出前的画面状态：这一帧之前最后一个画面段里的镜头 / 滤镜 / 色调 */
  function stateBefore(frame) {
    const seg = frame >= 0 && MW.segAt ? MW.segAt(frame) : null;
    const sc = (seg && seg.scene) || {};
    return { camera: sc.camera || {}, lens: sc.lens || {}, grade: sc.grade || '', vignette: sc.vignette || 0, dim: sc.dim || 0 };
  }
  function trialEntry(line, x) {
    if (x.restore) {
      const id = Restore.idOf(x.text), def = id ? byId.get(id) : null;
      return { line, text: x.text, id: def ? id : null, name: def ? `↺ ${def.name}` : '↺ 结尾还原', params: {}, advance: false, frames: 0, advance0: false, restore: true, effect: x.effect, plan: x.plan };
    }
    const it = x.info || {};
    return { line, text: x.text, id: it.id || null, name: it.name || '', params: it.params || {}, advance: !!it.advance, frames: it.frames || 0, advance0: !!it.advance, effect: x.effect, prev: x.prev || {} };
  }
  /** 演出的时长 / 定时变了之后，紧跟它的复位行该改成什么；没变化返回空数组 */
  function restoreFixes(c) {
    if (!c || c.restore || !c.restores) return [];
    const rs = c.restores.filter((r) => r.restore && r.plan && r.plan.when === 'end' && MW.getLine(r.line) === r.text);
    const plan = Restore.plan({ id: c.id, frames: Trial.framesOf(c) }, c.text, MW.getLine(c.line - 1), c.prev || {});
    if (!plan || plan.lines.length !== rs.length) return [];
    return rs.map((r, i) => ({ r, text: plan.lines[i] })).filter((f) => f.text !== f.r.text);
  }
  /** 复位行的时刻跟着演出走（在剧本里拖动演出条、改定时之后调用） */
  async function retimeRestores(c, label) {
    const fixes = restoreFixes(c);
    if (!fixes.length) return;
    try {
      await MW.mutateScript((a) => { fixes.forEach((f) => { if (a[f.r.line - 1] === f.r.text) { a[f.r.line - 1] = f.text; f.r.text = f.text; } }); }, label || '调整结尾还原时刻', { select: null });
    } catch (e) { MW.toast('结尾还原没有跟着改：' + e.message, 'err'); }
  }
  /** 给正在试用的这一条开 / 关结尾还原；开着的也作为之后新加演出的默认 */
  async function setRestore(c, on) {
    if (!c || c.restore || !c.id) return false;
    if (!on) {
      if (c.restores && c.restores.length) await removeLines(c.restores.map((r) => r.line), '演出台：取消结尾还原', true);
      return true;
    }
    const plan = Restore.plan({ id: c.id, frames: Trial.framesOf(c) }, c.text, MW.getLine(c.line - 1), c.prev && Object.keys(c.prev).length ? c.prev : Trial.stateBeforeLine(c.line));
    if (!plan) { MW.toast('这条演出结束时会自己恢复，不需要结尾还原', 'warn', 2200); return false; }
    const prev = c.prev && Object.keys(c.prev).length ? c.prev : Trial.stateBeforeLine(c.line);
    let at = [];
    try {
      await MW.mutateScript((a) => {
        if (a[c.line - 1] !== c.text) return a;
        const anchorIdx = Math.max(0, (P.anchor || 1) - 1);
        at = plan.when === 'end'
          ? (a.splice(c.line, 0, ...plan.lines), plan.lines.map((_, k) => c.line + k))
          : insertRestoreLines(a, c.line - 1, anchorIdx, plan.lines);
        S.selection.line = c.line;
      }, '演出台：结尾还原', { select: c.line });
    } catch (e) { MW.toast('写入失败：' + e.message, 'err'); return false; }
    const entries = at.map((k) => trialEntry(k + 1, { text: MW.getLine(k + 1), restore: true, plan }));
    c.prev = prev;
    (c.restores || (c.restores = [])).push(...entries);
    entries.forEach((e) => { e.restoreOf = c; });
    P.trial.push(...entries);
    P.trial.sort((x, y) => x.line - y.line);
    if (P.sel >= 0) P.sel = P.trial.indexOf(c);
    computeLoop(); await loadNear();
    return true;
  }
  async function removeLines(victim, label, keepRest) {
    // 撤掉一条演出时，它的结尾还原行一起走
    const hit = new Set(victim);
    const extra = P.trial.filter((t) => t.restore && t.restoreOf && hit.has(t.restoreOf.line)).map((t) => t.line);
    victim = [...new Set(victim.concat(extra))].filter((n) => n >= 1).sort((a, b) => a - b);
    const rest = P.trial.filter((t) => !victim.includes(t.line));
    for (const t of rest) if (t.restores) t.restores = t.restores.filter((r) => !victim.includes(r.line));
    if (victim.length) {
      const anchorText = MW.getLine(P.anchor);
      await MW.mutateScript((a) => {
        victim.slice().sort((x, y) => y - x).forEach((n) => { if (n <= a.length) a.splice(n - 1, 1); });   // 从后往前删，行号才不会串
        S.selection.line = Math.max(1, P.anchor - victim.filter((n) => n < P.anchor).length);
      }, label);
      if (MW.getLine(P.anchor) !== anchorText) { const at = MW.lines().indexOf(anchorText); if (at >= 0) P.anchor = at + 1; else P.anchor = computeAnchor(); }
    }
    Trial.relink(rest);
    P.trial = keepRest ? rest : [];
    if (P.edit && victim.includes(P.edit.line)) P.edit = null;
    if (!P.trial.some((t, i) => i === P.sel && !t.restore)) P.sel = P.trial.findIndex((t) => t.id && !t.restore);
    await afterScriptChange();
  }
  /** 试用里最后一条演出（跳过它带的结尾还原行）：「撤销上一条」撤的就是它 */
  function lastEffect() {
    for (let i = P.trial.length - 1; i >= 0; i--) if (P.trial[i] && !P.trial[i].restore) return P.trial[i];
    return null;
  }

  async function afterScriptChange() {
    S.selection.line = P.anchor || S.selection.line;
    computeLoop();
    await loadNear();
    if(!active)return;
    renderAll();
    playFromStart();
  }

  /** 循环播放的范围：锚点这句台词前后，加上试用效果自己的时长 */
  function computeLoop() {
    const fps = (S.tl && S.tl.fps) || 30;
    const total = (S.tl && S.tl.totalFrames) || 0;
    if (!total) { loopA = loopB = 0; return; }
    const st = MW.stmtOfLine(P.anchor);
    let start = st ? st.start : 0;
    let end = st ? st.end : start;
    for (const t of P.trial) {
      const s = MW.stmtOfLine(t.line);
      if (!s) continue;
      if (s.end > end) end = s.end;
      if (s.start < start) start = s.start;
    }
    const holds = P.trial.some((t) => t.advance);
    end += holds ? Math.round(fps * 0.7) : Math.round(fps * 2.5);     // 不占时的效果要往后多看一会儿
    start = Math.max(0, start - Math.round(fps * 0.5));               // 往前留一点，看得见是从哪句开始的
    if (end - start < fps * 2) end = start + fps * 2;
    loopA = clamp(start, 0, Math.max(0, total - 2));
    loopB = clamp(Math.max(end, loopA + 2), loopA + 2, total);
  }
  function playFromStart() {
    computeLoop();
    MW.seekFrame(loopA, { select: false });
    MW.play();
  }

  /* ---------------- 参数面板 ---------------- */
  function cur() { return P.edit || (P.sel >= 0 ? P.trial[P.sel] : null); }
  function curDef() { const c = cur(); return c && c.id ? byId.get(c.id) : null; }

  function beginGesture() { if (!gesture) { gesture = true; MW.mark('调整演出'); } }
  async function endGesture() {
    if (!gesture) return;
    gesture = false;
    const c = cur();
    if (!c) return;
    if (P.trial.includes(c) && P.place === 'auto' && c.advance !== c.advance0) await ensurePlacement(c);
    await loadNear();
    renderTrialStrip();
  }
  /** 参数改到「要不要占时间」变了：这行该待的位置也变了（台词前 ↔ 台词后），挪一下；紧跟它的结尾还原行跟着走 */
  async function ensurePlacement(c) {
    if (MW.getLine(c.line) !== c.text) return;
    const after = c.line > P.anchor;
    if (after === c.advance) { c.advance0 = c.advance; return; }
    const text = c.text, line = c.line;
    const followers = (c.restores || []).filter((r) => r.restore && r.line > line && r.plan && r.plan.when === 'end')
      .sort((x, y) => x.line - y.line).map((r) => ({ r, text: r.text }));
    await MW.mutateScript((a) => {
      if (a[line - 1] !== text) return a;
      // 复位行紧挨在演出后面才一起搬；中间隔着别的东西就只搬演出这一行
      const together = followers.every((f, k) => a[line + k] === f.text) ? 1 + followers.length : 1;
      const moved = a.splice(line - 1, together);
      const anchor = P.anchor > line ? P.anchor - together : P.anchor;
      a.splice(clamp(c.advance ? anchor : anchor - 1, 0, a.length), 0, ...moved);
    }, '调整演出位置');
    const at = MW.lines().indexOf(text);
    if (at >= 0) {
      c.line = at + 1;
      followers.forEach((f, k) => { if (MW.getLine(at + 2 + k) === f.text) f.r.line = at + 2 + k; });
    }
    c.advance0 = c.advance;
    computeLoop();
  }

  /** 改一个参数：让内核重新写这一行，再写回剧本。
   *  live = 正在拖动：直接改这一行再编译，不记撤销（一次拖动只在开始时记一条） */
  // 合并快速输入的不同参数。切换工作区和保存预设时等最后一次生成完成。
  let pending = null;
  function trackEdit(job) {
    pending = job;
    const clear = () => { if (pending === job) pending = null; };
    job.then(clear, clear);
    return job;
  }
  function setParam(key,value,live) { return trackEdit(writeParam(key,value,live)); }
  async function writeParam(key, value, live) {
    const c = cur();
    if (!c || !c.id) return false;
    if (MW.getLine(c.line) !== c.text) { MW.toast('这一行已经被改动过，请重新选一次', 'warn'); return false; }
    const my = ++seq;
    const doc = S.doc;
    c.draft = { ...c.draft, [key]: String(value) };
    let r;
    try { r = await MW.api.perfRender(c.id, { ...c.params, ...c.draft }); }
    catch (e) { if(my===seq){delete c.draft;showNote(e.message);}return false; }
    if (my===seq) delete c.draft;
    if (doc!==S.doc) return false;
    if (my !== seq || cur() !== c || MW.getLine(c.line)!==c.text) return false;
    hideNote();
    c.params = r.parsed.params; c.text = r.line; c.advance = !!r.parsed.advance; c.frames = r.parsed.frames || 0;
    if (live) {
      const arr = MW.lines();
      if (arr[c.line - 1] == null) return false;
      arr[c.line - 1] = c.text; S.doc.rgl = arr.join('\n'); S.ui.dirty = true;
      MW.scheduleCompile(40);
    } else {
      const fixes = restoreFixes(c);
      await MW.mutateScript((a) => {
        if (a[c.line - 1] != null) a[c.line - 1] = c.text;
        // 结尾还原的时刻跟着新的结束时间走
        fixes.forEach((f) => { if (a[f.r.line - 1] === f.r.text) { a[f.r.line - 1] = f.text; f.r.text = f.text; } });
        return a;
      }, '调整演出');
      computeLoop(); loadNear();
    }
    updateRaw();
    return true;
  }

  function startEdit(line) {
    const text = MW.getLine(line), doc = S.doc;
    if (!text) return;
    return MW.api.perfParse([text]).then((r) => {
      if (!active || S.doc!==doc || MW.getLine(line)!==text) return;
      const it = r.items && r.items[0];
      if (!it || !it.id) return MW.toast('这一行不是效果目录里的指令', 'warn');
      P.edit = { line, text, id: it.id, name: it.name || '', params: it.params || {}, advance: !!it.advance, frames: it.frames || 0 };
      gesture = false;
      renderParams(); renderTrialStrip();
    }).catch((e) => MW.toast(e.message, 'err'));
  }

  function renderParams() { Panel.render(); }
  function restoreToggleHTML(c, canRestore, restoreOn) {
    return canRestore ? `<div class="toggle-row"><div class="tr-text"><div class="t">结尾还原</div><div class="d">${esc(Trial.restoreHint(c.id))}</div></div><div class="toggle ${restoreOn ? 'on' : ''}" role="switch" tabindex="0" aria-checked="${restoreOn}" aria-label="结尾还原" data-pf-restore></div></div>` : '';
  }
  function updateRaw() { Panel.updateRaw(); }
  function showNote(msg) { Panel.showNote(msg); }
  function hideNote() { Panel.hideNote(); }

  async function loadNear() {
    if (!S.doc) { near = []; return; }
    const total = MW.lines().length;
    const to = clamp(P.anchor || 0, 0, total);
    const slice = MW.lines().slice(Math.max(0, to - 40), to);
    if (!slice.length) { near = []; return; }
    try {
      const r = await MW.api.perfParse(slice);
      near = (r.items || []).map((it, i) => (it && it.id ? { line: to - slice.length + i + 1, name: it.name, id: it.id, text: slice[i] } : null)).filter(Boolean);
    } catch (e) { near = []; }
  }

  /* ---------------- 参数事件 ---------------- */

  function onParam(e, live) { return Panel.onParam(e, live); }
  function onRaw() { return Panel.onRaw(); }

  /* ---------------- 左栏：效果库 ---------------- */
  // 每个效果栏目后面带上基于这一类效果的预设：内置的排前面（带「内置」标），自己存的跟在后面
  function presetsOf(group) {
    return Lib.presetRows().filter((p) => p.group === group).sort((a, b) => Number(b.builtIn) - Number(a.builtIn));
  }
  function rows() {
    const q = P.q.trim().toLowerCase();
    const hit = (o) => !q || `${o.id} ${o.tag||''} ${o.name} ${o.doc || ''} ${o.category || ''}`.toLowerCase().includes(q);
    const cmds = () => CAT.commands.map((c) => ({ kind: 'cmd', id: c.id, name: c.name, doc: c.doc, category: c.category, n: c.lines.length }))
      .concat(CAT.items.filter((i) => i.kind === 'command').map((i) => ({ kind: 'command', id: i.id, name: i.name, doc: (i.lines || []).map(MW.CommandZh.show).join('  '), n: (i.lines || []).length })));
    // 预设行按所属效果归栏目（presetsOf 在左栏计数和列表里共用）
    const presets = () => Lib.presetRows().concat(Lib.templateRows());
    const fxs = (list) => list.map((e) => ({ kind: 'fx', id: e.id, name: e.name, doc: e.doc, group: e.group, frames: e.frames, advance: e.advance, timing: e.timing }));
    if (q) return fxs(CAT.effects.filter(hit)).concat(cmds().filter(hit)).concat(Lib.presetRows().filter(hit)).concat(Lib.templateRows().filter(hit));
    if (P.group === 'cmd') return cmds();
    if (P.group === 'preset') return presets();
    return fxs(CAT.effects.filter((e) => e.group === P.group)).concat(presetsOf(P.group));
  }
  function listForCurrentTab() {
    if (!CAT) return '';
    if (P.libTab === 'presets' || P.libTab === 'commands') return Lib.savedListHTML(P.libTab);
    return Lib.listHTML();
  }
  function renderLib() {
    if (!libEl || !CAT) return;
    const count = (g) => (g === 'cmd' ? CAT.commands.length + CAT.items.filter((i) => i.kind === 'command').length
      : g === 'preset' ? CAT.items.filter((i) => i.kind !== 'command').length + (CAT.templates || []).length : CAT.effects.filter((e) => e.group === g).length + presetsOf(g).length);
    const groups = [{ id: 'cmd', name: GNAME.cmd, doc: '几行搭配好的现成写法' }, { id: 'preset', name: GNAME.preset, doc: '内置与自存的效果预设' }].concat(CAT.groups);
    const savedTab = P.libTab === 'presets' || P.libTab === 'commands';
    const placeholder = P.libTab === 'commands' ? '搜我的指令…' : P.libTab === 'presets' ? '搜内置或我的预设…' : '搜效果、指令…';
    const middle = savedTab
      ? `<div class="pf-saved-actions"><button class="btn small ghost" data-pf-act="import">${svgIn('import')}导入分享码</button><button class="btn small ghost" data-pf-act="export-all" ${CAT.items.some((i) => !i.builtIn) ? '' : 'disabled'}>${svgIn('external')}导出全部</button></div>`
      : `<div class="pf-groups" role="tablist" aria-label="效果分类">${groups.map((g) => `<button class="pf-group${P.group === g.id && !P.q.trim() ? ' active' : ''}" role="tab" aria-selected="${P.group === g.id && !P.q.trim()}" data-pf-group="${g.id}" title="${esc(g.doc || '')}">
        ${svgIn(GICON[g.id] || 'wand')}<span>${esc(g.name)}</span><span class="n">${count(g.id)}</span></button>`).join('')}</div>`;
    libEl.innerHTML = `${Lib.libTabsHTML()}
      <div class="pf-search">${svgIn('search')}<input type="text" class="input" id="pfSearch" placeholder="${placeholder}" value="${esc(P.q)}" aria-label="搜索"></div>
      ${middle}
      <div class="pf-list${savedTab ? ' pf-saved-list' : ''}">${listForCurrentTab()}</div>`;
    const input = $('#pfSearch', libEl);
    if (input) input.addEventListener('input', debounce(() => {
      P.q = input.value;
      const list = $('.pf-list', libEl);
      if (list) list.innerHTML = listForCurrentTab();
      if (P.libTab === 'effects') libEl.querySelectorAll('.pf-group').forEach((b) => { const on = b.dataset.pfGroup === P.group && !P.q.trim(); b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    }, 90));
  }
  async function pick(kind, id, insert=applyLines) {
    if (!CAT || !S.doc) return;
    const render = async (def, params) => { try { return (await MW.api.perfRender(def.id, params)).line; } catch (e) { MW.toast(e.message, 'warn'); return null; } };
    let lines = null, name = '';
    if (kind === 'template') {
      const tpl = (CAT.templates || []).find((t) => t.id === id);
      if (tpl && MW.Composer?.openTemplate) return MW.Composer.openTemplate(tpl);
      return;
    }
    if (kind === 'fx') {
      const def = byId.get(id);
      if (!def) return;
      const params = {};
      def.macroParams.concat(def.params).forEach((p) => { if (p.default != null && p.default !== '') params[p.key] = p.default; });
      if (def.tag === 'title') { params.text = def.id === 'text.float' ? '在这里写文字' : '第一章 · 标题'; }
      if (def.tag === 'video' && id!=='video.stop') return MW.Timeline.openAddVideo(id);
      if (def.tag === 'at') params.at = 0;
      const line = await render(def, params);
      if (line) { lines = [line]; name = def.name; }
    } else {
      const item = kind === 'cmd' ? CAT.commands.find((c) => c.id === id) : CAT.items.find((c) => c.id === id);
      if (!item) return;
      name = item.name;
      if (item.effectId) {
        const def = byId.get(item.effectId);
        if (!def) return MW.toast('这个预设对应的效果已经不在目录里了', 'warn');
        const line = await render(def, item.params || {});
        if (line) lines = [line];
      } else lines = fillCommandPlaceholders(item.lines || []);
    }
    if (lines && lines.length) return insert(lines, `演出台：${name}`);
  }

  /* ---------------- 中栏：预览 ---------------- */
  function trialItemsHTML() { return View.trialItemsHTML(); }
  function renderView() { View.renderView(); }
  function updatePlayBtn() { View.updatePlayBtn(); }

  /* ---------------- 下栏：本句时间轴与轨道预览 ---------------- */
  function bindMiniTimeline() { Mini.bind(); }
  function updateMiniPlayhead() { Mini.updatePlayhead(); }
  function renderMiniTimeline() { Mini.render(); }

  /* ---------------- 保存 / 分享码 / 导入 ---------------- */
  function saveItem(kind) { return Store.saveItem(kind); }
  function importDialog() { return Store.importDialog(); }
  function encodeItems(items) { return Store.encodeItems(items); }
  function showCode(title, sub, code, note) { return Store.showCode(title, sub, code, note); }
  function copyText(text) { return Store.copyText(text); }

  /* ---------------- 示例画面：临时把示例工程换上来当舞台 ---------------- */
  async function setDemo(on) {
    if (on) {
      if (savedReal) return;
      if (!sampleDoc) { try { sampleDoc = (await MW.api.sample()).doc; } catch (e) { return MW.toast('拿不到示例工程：' + e.message, 'err'); } }
      if(!active || S.mode!=='stage')return;
      savedReal = { doc: S.doc, time: S.time, sel: S.selection.line, undo: S.undo, redo: S.redo, dirty: S.ui.dirty };
      // 示例里做的改动都是一次性的：撤销栈清空，免得在示例里按撤销把真工程的内容翻出来
      S.doc = { ...MW.clone(sampleDoc), rgl: DEMO.join('\n') };
      S.undo = []; S.redo = []; S.ui.previewDoc = true; S.ui.dirty = false;
      P.trial = []; P.edit = null; P.sel = -1; P.anchor = 2;
    } else {
      const r = savedReal;
      if (!r) return;
      savedReal = null;
      P.trial = []; P.edit = null; P.sel = -1;
      S.doc = r.doc; S.time = r.time; S.selection.line = r.sel; S.undo = r.undo; S.redo = r.redo; S.ui.dirty = r.dirty; S.ui.previewDoc = false;
      P.anchor = computeAnchor();
    }
    P.demo = on; savePref('demo', on ? '1' : '0');
    await MW.compileNow();
    computeLoop();
    const st = MW.stmtOfLine(P.anchor);
    if (on && active && savedReal) { MW.seekFrame(st ? st.start : 0, { select: false }); S.selection.line = P.anchor; }
    await loadNear();
    if (active) renderAll();
    MW.emit('history');
  }

  /* ---------------- 进出模式 ---------------- */
  async function enter() {
    active = true;
    document.body.dataset.perfQuick = '1';
    // 新手引导是模态的：挡在效果库上什么也点不了，进演出台先收起
    try { if (MW.Dialogs && MW.Dialogs.closeTour && document.getElementById('tourRoot') && document.getElementById('tourRoot').innerHTML) MW.Dialogs.closeTour(); } catch (e) {}
    build();
    try { await ensureCatalog(); } catch (e) { MW.toast('读不到效果目录：' + e.message, 'err'); return; }
    if (!active || S.mode !== 'stage') return;
    if (!GROUPS.includes(P.group)) P.group = 'cmd';
    MW.api.perfVideos().then((r) => { P.videos = r.videos || []; }).catch(() => {});
    Trial.relink(P.trial);
    if (!P.trial.some((t, i) => i === P.sel)) P.sel = P.trial.findIndex((t) => t.id);
    if (savedReal) await setDemo(true);
    else {
      P.anchor = computeAnchor();
      if (!P.anchor) P.anchor=1; P.demo=false;
    }
    computeLoop();
    await loadNear();
    renderAll();
  }
  function exit() {
    delete document.body.dataset.perfQuick;
    if (!active) return;
    active = false;
    // 离开即保留，返回时不能误删其它模式已经采用的演出。
    P.trial = []; P.edit = null; P.sel = -1;
    gesture = false;
    View.stop();
    if (savedReal) setDemo(false);
  }
  function build() {
    if (built) return;
    const root = $('#perfStudio');
    if (!root) return;
    built = true;
    libEl = $('#perfLib'); viewEl = $('#perfView'); paramEl = $('#perfParams'); miniEl = $('#perfMini');
    root.addEventListener('click', onClick);
    bindMiniTimeline();
    paramEl.addEventListener('input', (e) => onParam(e, true));
    paramEl.addEventListener('change', async e=>{
      if(e.target.id==='pfRaw')return trackEdit(onRaw());
      if(e.target.id!=='pfPng')return onParam(e,false);
      const file=e.target.files[0], item=cur();if(!file)return;
      try {
        if(!/\.png$/i.test(file.name) || file.size>4194304)throw Error('请选择 4 MB 以内的 PNG 图片');
        const img=await createImageBitmap(file);const size=Math.max(img.width,img.height);img.close();
        if(size>4096)throw Error('请使用长边不超过 4096 像素的贴图');
        const r=await fetch('/api/perf/upload-texture?name='+encodeURIComponent(file.name),{method:'POST',headers:{'X-MW-Video':'1'},body:file});
        const data=await r.json();if(!data.ok)throw Error(data.error?.message||'导入失败');
        if(active && cur()===item){await setParam('tex',data.path,false);renderParams();}
      } catch(err) {MW.toast(err.message,'warn')}
    });
    paramEl.addEventListener('focusout', (e) => { if (['text', 'number'].includes(e.target.type) && e.target.dataset.pfK) endGesture(); });
    paramEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'pfRaw') { e.preventDefault(); trackEdit(onRaw()); }
      // 开关用键盘也能切：空格 / 回车落在开关上时归开关，不触发播放
      if ((e.key === ' ' || e.key === 'Enter') && e.target.closest('[data-pf-overlay]')) { e.preventDefault(); e.stopPropagation(); P.overlay = !P.overlay; savePref('overlay', P.overlay ? '1' : '0'); renderParams(); }
      if ((e.key === ' ' || e.key === 'Enter') && e.target.closest('[data-pf-restore]')) { e.preventDefault(); e.stopPropagation(); toggleRestore(); }
    });
    MW.on('command-language', renderAll);
    MW.on('tick', onTick);
    MW.on('playing', () => { if (active) updatePlayBtn(); });
    MW.on('compiled', () => {
      if (!active) return;
      Trial.relink(P.trial);
      computeLoop();
      renderMiniTimeline();
      loadNear().then(() => { if (active) { renderTrialStrip(); if (!cur()) renderParams(); } });
    });
  }
  function renderTrialStrip() {
    if (!active) return;
    const main = $('.pf-trialbar.pf-main', viewEl);
    if (main) main.innerHTML = P.trial.length ? trialItemsHTML() : NO_TRIAL;
    const side = $('.pf-trialbar.pf-side', paramEl);
    if (side) { if (P.trial.length) side.innerHTML = trialItemsHTML(); else side.remove(); }
    paramEl.querySelectorAll('[data-pf-sel]').forEach((b) => { const on = Number(b.dataset.pfSel) === P.sel && !P.edit; if (b.classList.contains('active') !== on) b.classList.toggle('active', on); });
    renderMiniTimeline();
  }
  function renderAll() { if (active) { renderLib(); renderView(); renderParams(); renderMiniTimeline(); } }

  function onTick() {
    if (!active) return;
    // 循环：播到这一段末尾就回到开头
    if (S.playing && P.loop && loopB > loopA + 2 && S.time >= loopB) { MW.seekFrame(loopA, { select: false }); return; }
    const t = $('#pfTime', viewEl), scrub = $('#pfScrub', viewEl);
    if (t) t.textContent = fmtTime(S.time, (S.tl && S.tl.fps) || 30);
    if (scrub && loopB > loopA && document.activeElement !== scrub) { scrub.value = clamp((S.time - loopA) / (loopB - loopA) * 1000, 0, 1000); paint(scrub); }
    updateMiniPlayhead();
  }

  async function onClick(e) {
    if (pending) await pending;
    if (!active) return;
    const pickBtn = e.target.closest('[data-pf-pick]');
    if (pickBtn) { const [kind, id] = pickBtn.dataset.pfPick.split(/:(.+)/); await pick(kind, id); return; }
    const lt = e.target.closest('[data-pf-libtab]');
    if (lt) { P.libTab = ['effects', 'presets', 'commands'].includes(lt.dataset.pfLibtab) ? lt.dataset.pfLibtab : 'effects'; P.q = ''; savePref('libTab', P.libTab); renderLib(); return; }
    const g = e.target.closest('[data-pf-group]');
    if (g) { P.libTab = 'effects'; P.group = g.dataset.pfGroup; P.q = ''; savePref('libTab', P.libTab); savePref('group', P.group); renderLib(); return; }
    const sel = e.target.closest('[data-pf-sel]');
    if (sel) {
      P.sel = Number(sel.dataset.pfSel); P.edit = null; gesture = false;
      renderParams(); renderTrialStrip();
      const st = MW.stmtOfLine((cur() || {}).line);
      if (st) { MW.pause(); MW.seekFrame(Math.max(st.start - 6, 0), { select: false }); }
      return;
    }
    const nearBtn = e.target.closest('[data-pf-near]');
    if (nearBtn) { startEdit(Number(nearBtn.dataset.pfNear)); return; }
    const del = e.target.closest('[data-pf-near-del]');
    if (del) { await removeLines([Number(del.dataset.pfNearDel)], '删除演出', true); return; }
    const item = (sel2) => CAT && CAT.items.find((i) => i.id === sel2);
    const tune = e.target.closest('[data-pf-tune]');
    if (tune) { const it = item(tune.dataset.pfTune); if (it) { P.stack = false; savePref('stack', false); await pick('preset', it.id); } return; }
    const use = e.target.closest('[data-pf-use]');
    if (use) { const it = item(use.dataset.pfUse); if (it) await pick(it.kind === 'command' ? 'command' : 'preset', it.id); return; }
    const share = e.target.closest('[data-pf-share]');
    if (share) {
      const it = item(share.dataset.pfShare);
      if (it) showCode('分享码', `「${it.name}」· 发给别人，对方点「导入分享码」就能用`, encodeItems([it]), '这是一段普通的文字，只包含这条预设或指令的内容。');
      return;
    }
    const rm = e.target.closest('[data-pf-del]');
    if (rm) {
      const it = item(rm.dataset.pfDel);
      if (it && it.builtIn) { MW.toast('内置预设不能删除', 'warn', 1800); return; }
      if (it && await MW.native.confirm(`删除「${it.name}」？`)) {
        try { const r = await MW.api.perfDelete(it.id); CAT.items = (r.items || []).filter(i=>i.kind!=='template'); renderLib(); } catch (err) { MW.toast('删除失败：' + err.message, 'err'); }
      }
      return;
    }
    const ovl = e.target.closest('[data-pf-overlay]');
    if (ovl) { P.overlay = !P.overlay; savePref('overlay', P.overlay ? '1' : '0'); renderParams(); return; }
    const rst = e.target.closest('[data-pf-restore]');
    if (rst) { await toggleRestore(); return; }
    const place = e.target.closest('[data-pf-place]');
    if (place) { P.place = place.dataset.pfPlace; savePref('place', P.place); renderParams(); return; }
    const simple = e.target.closest('[data-pf-simple]');
    if (simple) { P.simple = simple.dataset.pfSimple === '1'; savePref('simple', P.simple ? '1' : '0'); renderParams(); return; }
    const demo = e.target.closest('[data-pf-demo]');
    if (demo) { await setDemo(demo.dataset.pfDemo === '1'); return; }
    const act = e.target.closest('[data-pf-act]');
    if (!act) return;
    switch (act.dataset.pfAct) {
      case 'anchor-prev': stepAnchor(-1); break;
      case 'anchor-next': stepAnchor(1); break;
      case 'replay': playFromStart(); break;
      case 'stack': P.stack = !P.stack; savePref('stack', P.stack ? '1' : '0'); updatePlayBtn(); if (cur()) renderParams(); break;
      case 'trial-undo': { const last = lastEffect(); await removeLines(last ? [last.line] : [], '演出台：撤销上一条', true); break; }
      case 'trial-clear': await removeLines(P.trial.map((t) => t.line), '演出台：清空试用', false); break;
      case 'trial-keep': { const n = P.trial.length; P.trial = []; P.sel = -1; computeLoop(); await loadNear(); renderAll(); MW.toast(`已保留 ${n} 条演出指令`, 'ok'); break; }
      case 'edit-done': P.edit = null; renderParams(); renderTrialStrip(); break;
      case 'edit-del': { const line = P.edit && P.edit.line; if (line) { P.edit = null; await removeLines([line], '删除演出', true); } break; }
      case 'compose': MW.Composer.enter();break;
      case 'save-preset': await saveItem('preset'); break;
      case 'to-container': {
        const c = cur();
        const def = c && c.id ? byId.get(c.id) : null;
        if (def && MW.Composer?.openPresetContainer) {
          await MW.Composer.openPresetContainer({ id: def.id, name: c.name || def.name, def, params: c.params || {} });
        }
        break;
      }
      case 'save-command': await saveItem('command'); break;
      case 'copy-lines': { const c = cur(); if (c) copyText(MW.CommandZh.showScript(P.trial.includes(c) ? P.trial.slice().sort((x, y) => x.line - y.line).map((t) => t.text).join('\n') : c.text)); break; }
      case 'import': importDialog(); break;
      case 'export-all': {
        const shareItems = CAT.items.filter((i) => !i.builtIn);
        if (shareItems.length) showCode('我的分享码', `一共 ${shareItems.length} 条预设和指令`, encodeItems(shareItems), '发给别人，对方点「导入分享码」就能全部拿到。');
        break;
      }
    }
  }

  /** 参数面板里的「结尾还原」开关：管正在试用的这一条，同时作为之后新加演出的默认 */
  async function toggleRestore() {
    const c = cur();
    if (!c || c.restore || !c.id) return;
    const on = !(c.restores && c.restores.length);
    if (!(await setRestore(c, on))) { if (active) renderParams(); return; }
    P.restore = on; savePref('restore', on ? '1' : '0');
    if (!active) return;
    renderParams(); renderTrialStrip();
    if (on) playFromStart();
  }

  /** 演出台里的快捷键：返回 true 表示已经处理 */
  function handleKey(e) {
    if (!active) return false;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const last = lastEffect();
      if (!last) return false;
      e.preventDefault(); removeLines([last.line], '演出台：撤销上一条', true);
      return true;
    }
    if (e.key === '[') { e.preventDefault(); stepAnchor(-1); return true; }
    if (e.key === ']') { e.preventDefault(); stepAnchor(1); return true; }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); playFromStart(); return true; }
    return false;
  }

  /* ---------------- 给别的模式用：快捷演出条、「加效果」按钮 ---------------- */
  /** 把几行演出指令插到选中台词旁边（按「占不占时间」自动决定前后），选中的那一行保持不变 */
  async function quickInsert(lines, label) {
    if (!lines || !lines.length || !S.doc) return false;
    lines = fillCommandPlaceholders(lines);
    const keep = (S.selection && S.selection.line) || 0;
    let infos = [];
    try { infos = (await MW.api.perfParse(lines)).items || []; } catch (e) {}
    const before = MW.lines().length;
    await MW.mutateScript((a) => {
      // 选中行不是台词（比如正停在一行演出上）：从它往回找最近的一句
      let anchor = clamp(keep, 0, a.length);
      while (anchor > 0 && !isAnchorLine(anchor)) anchor--;
      if (!anchor) anchor = a.length;
      const first = infos.find((x) => x && x.id);
      let idx;
      if (first && byId.get(first.id) && byId.get(first.id).tag === 'transition') {
        idx = clamp(anchor, 0, a.length);
        for (let n = Math.max(1, anchor); n <= a.length; n++) if (/^\s*<background>/i.test(a[n - 1])) { idx = n - 1; break; }
      } else idx = infos.some((x) => x && x.advance) ? clamp(anchor, 0, a.length) : clamp(anchor - 1, 0, a.length);
      a.splice(idx, 0, ...lines);
      S.selection.line = keep > idx ? keep + lines.length : keep || idx + 1;
    }, label || '快捷演出', { select: null });
    return MW.lines().length > before;
  }
  function renderQuickbar() { return Quickbar.renderQuickbar(); }

  MW.Perf = {
    enter, exit, handleKey,
    get pending() { return pending; },
    applyLines, quickInsert, renderQuickbar, ensureCatalog,
    search(q) { if(MW.Composer?.active) return MW.Composer.search(q); P.q=q; if (active && CAT) renderLib(); },
    get catalog() { return CAT; },
    /** 从别的模式进来（「加效果」按钮等）：把锚点放在这一句台词上 */
    openAt(line) {
      if (MW.getLine(line)?.trim().startsWith('<compose>:')) return MW.Composer.edit(line);
      if (savedReal) setDemo(false);
      if (line && isAnchorLine(line)) { P.anchor = line; S.selection.line = line; const st = MW.stmtOfLine(line); if (st) S.time = st.start; }
      if(active && CAT)onAnchorMove(); else MW.Composer.quick();
    },
    /** 打开演出台并直接修改剧本里的某一行演出 */
    async editLine(line) {
      if (MW.getLine(line)?.trim().startsWith('<compose>:')) return MW.Composer.edit(line);
      if (savedReal) await setDemo(false);
      P.demo = false; savePref('demo', '0');
      if (!active) await MW.Composer.quick();
      await ensureCatalog();
      if (!active || S.mode!=='stage') return;
      S.selection.line=line;P.anchor = Math.max(1, line); P.trial = []; P.sel = -1;
      computeLoop();
      await loadNear();
      if (active) renderAll();
      if (active) return startEdit(line);
    },
  };
})();
