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
  let mirrorRAF = 0;
  let loopA = 0, loopB = 0;       // 循环播放的那一段
  let gesture = false;            // 一次拖动只记一条撤销
  let miniDrag = null;            // 本句时间轴：正在拖动的演出片段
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

  function castNames() {
    const out = [];
    String((S.doc && S.doc.chars) || '').split('\n').forEach((row, i) => {
      if (!i || !row.trim()) return;
      const n = row.split('\t')[0].trim();
      if (n && n !== 'KP' && !out.includes(n)) out.push(n);
    });
    return out;
  }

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
    relink(P.trial);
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
    relink(kept);
    P.trial = kept.concat(entries);
    P.edit = null;
    P.sel = P.trial.findIndex((t, i) => i >= kept.length && t.id && !t.restore);
    await afterScriptChange();
    return entries.filter((e) => !e.restore);
  }

  /* ---------------- 结尾还原：复位行跟演出一起插、一起撤、一起改时间 ---------------- */
  const ATTACHED_PREFIX = /^\s*(?:<at>:|#e\b|#\s*mw-(?:pos|track|dialog|fragment)\b)/i;
  function isAnchorText(t) {
    const p = MW.parseLine(t);
    return p.type === 'dialog' || (p.type === 'place' && p.what === 'background');
  }
  /** 归这一句的行：演出指令；空行 / 注释 / 下一句台词 / 下一句的定时前缀都不算 */
  function isAttachedLine(raw) {
    const t = String(raw || '').trim();
    return !!t && !t.startsWith('#') && !ATTACHED_PREFIX.test(t) && !isAnchorText(t) && !/^(?:<background>|<animation>|<bubble>)/i.test(t);
  }
  /** 把「这一句结束时」的复位行放到这一句末尾；返回新插入行的下标（0 起） */
  function insertRestoreLines(a, fromIdx, anchorIdx, texts) {
    let end = Math.max(0, fromIdx, anchorIdx);
    while (end + 1 < a.length && isAttachedLine(a[end + 1])) end++;
    a.splice(end + 1, 0, ...texts);
    return texts.map((_, k) => end + 1 + k);
  }
  /** 演出前的画面状态：这一帧之前最后一个画面段里的镜头 / 滤镜 / 色调 */
  function stateBefore(frame) {
    const seg = frame >= 0 && MW.segAt ? MW.segAt(frame) : null;
    const sc = (seg && seg.scene) || {};
    return { camera: sc.camera || {}, lens: sc.lens || {}, grade: sc.grade || '', vignette: sc.vignette || 0, dim: sc.dim || 0 };
  }
  function stateBeforeLine(line) {
    const s = MW.stmtOfLine(line);
    return s ? stateBefore(s.start - 1) : {};
  }
  /** 这条演出现在实际长多少帧：剧本里这一行还是记下的原文时信编译结果，否则信用试用条目记的 */
  function framesOf(c) {
    const st = c && MW.stmtOfLine(c.line);
    return st && MW.getLine(c.line) === c.text ? st.frames : (c ? c.frames : 0) || 0;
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
    const plan = Restore.plan({ id: c.id, frames: framesOf(c) }, c.text, MW.getLine(c.line - 1), c.prev || {});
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
    const plan = Restore.plan({ id: c.id, frames: framesOf(c) }, c.text, MW.getLine(c.line - 1), c.prev && Object.keys(c.prev).length ? c.prev : stateBeforeLine(c.line));
    if (!plan) { MW.toast('这条演出结束时会自己恢复，不需要结尾还原', 'warn', 2200); return false; }
    const prev = c.prev && Object.keys(c.prev).length ? c.prev : stateBeforeLine(c.line);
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
  function restoreHint(id) {
    const [tag, kind] = String(id).split('.');
    if (tag === 'camera') return (kind === 'handheld' || kind === 'pulse') ? '这一句结束时停掉这个镜头晃动。' : '演出结束时镜头回到加这条演出之前的位置。';
    if (tag === 'particle') return '这一句结束时停掉粒子（当时在下的粒子会一起停）。';
    if (tag === 'curtain') return '幕布合上之后接着打开。';
    if (tag === 'video') return '这一句结束时停掉背景视频。';
    const def = byId.get(id);
    return def && def.group === 'mood' ? '这一句结束时撤掉这套氛围。' : '这一句结束时关掉这个滤镜。';
  }

  /** 试用行是哪一行：优先信自己记的行号，对不上就按原文在附近找 */
  function relink(list) {
    for (const t of list) {
      if (MW.getLine(t.line) === t.text) continue;
      let hit = 0;
      for (let d = 1; d <= 8 && !hit; d++) {
        if (MW.getLine(t.line + d) === t.text) hit = t.line + d;
        else if (MW.getLine(t.line - d) === t.text) hit = t.line - d;
      }
      t.line = hit;
    }
    for (let i = list.length - 1; i >= 0; i--) if (!list[i].line) list.splice(i, 1);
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
    relink(rest);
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

  function fieldHTML(p, value) {
    const on = `data-pf-k="${esc(p.key)}"`;
    const fid = `pf-${p.key}`;
    const label = `<label class="pf-label" for="${fid}">${esc(p.name)}</label>`;
    const hint = p.doc ? `<small class="pf-hint">${esc(p.doc)}</small>` : '';
    if (p.type === 'enum' || p.type === 'target') {
      const opts = p.type === 'target' ? [{ value: '', label: '当前说话的人' }].concat(castNames().map((n) => ({ value: n, label: n }))) : (p.options || []);
      return `<div class="pf-field pf-col">${label}<select class="select" id="${fid}" ${on} aria-label="${esc(p.name)}">${opts.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${hint}</div>`;
    }
    if (p.type === 'color') {
      return `<div class="pf-field pf-col">${label}<div class="pf-color"><input type="color" ${on} value="${esc(value)}" aria-label="${esc(p.name)}"><input type="text" class="input" id="${fid}" ${on} value="${esc(value)}" spellcheck="false" maxlength="24"></div>${hint}</div>`;
    }
    if (p.key==='tex') return `<div class="pf-field pf-col">${label}<input type="text" class="input" id="${fid}" ${on} value="${esc(value)}" placeholder="留空使用内置图形"><input type="file" id="pfPng" accept="image/png,.png" aria-label="导入 PNG 粒子贴图">${hint}</div>`;
    if (p.type === 'text') {
      return `<div class="pf-field pf-col">${label}<input type="text" class="input" id="${fid}" ${on} value="${esc(value)}" spellcheck="false"${p.key === 'src' ? ' list="pfVideoList"' : ''}>${hint}</div>`;
    }
    return `<div class="pf-field pf-col"><div class="pf-row">${label}<input type="number" class="pf-num" id="${fid}" ${on} value="${esc(value)}" min="${p.min}" max="${p.max}" step="${p.step}" aria-label="${esc(p.name)}"></div>
      <input type="range" ${on} value="${esc(value)}" min="${p.min}" max="${p.max}" step="${p.step}" aria-label="${esc(p.name)}">${hint}</div>`;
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

  function renderParams() {
    if (!paramEl) return;
    const c = cur(), def = curDef();
    if (!c) {
      paramEl.innerHTML = `<div class="pf-head"><b>参数</b></div><div class="pf-body">
        <div class="pf-empty">从左边挑一个效果，它会插到锚点那句台词旁边并开始循环播放。<br>再点其它的会替换；打开「叠加」可以几条一起用。</div></div>`;
      return;
    }
    const fields = def ? (P.simple ? def.macroParams : def.macroParams.concat(def.params)) : [];
    const used = new Set();
    const rows = fields.filter((p) => !used.has(p.key) && used.add(p.key)).map((p) => fieldHTML(p, c.params[p.key] != null ? c.params[p.key] : p.default)).join('');
    const mine = P.trial.includes(c);
    const placeHTML = mine ? `<div class="pf-sec"><div class="pf-sec-title">放在哪</div>
        <div class="seg seg-mini pf-seg" role="group" aria-label="插入位置">${[['auto', '自动'], ['before', '这句之前'], ['after', '这句之后']].map(([k, n]) => `<button data-pf-place="${k}" class="${P.place === k ? 'active' : ''}" aria-pressed="${P.place === k}">${n}</button>`).join('')}</div>
        <small class="pf-hint">${c.advance ? '这一条要占剧情时间：后面的指令会等它播完。' : '这一条不占剧情时间：叠在台词上，后面的照常进行。'}</small></div>` : '';
    // 结尾还原：只给结束后会在画面上留下东西的演出（镜头 / 滤镜 / 粒子 / 合上的幕布 / 背景视频）；闪白、跳动这类自己会退场的不显示
    const canRestore = mine && !c.restore && !!c.id && !!Restore.supports(c.id);
    const restoreOn = !!(c.restores && c.restores.length);
    const restoreHTML = `<div class="pf-sec pf-restore"><div class="pf-sec-title">时间轴与演完之后</div>
        <div class="toggle-row"><div class="tr-text"><div class="t">并行叠加（不推挤时间轴）</div><div class="d">插入时自动加 &lt;at&gt; 并行时间，不推后后面的台词与配音</div></div><div class="toggle ${P.overlay ? 'on' : ''}" role="switch" tabindex="0" aria-checked="${P.overlay}" aria-label="并行叠加不推挤时间轴" data-pf-overlay></div></div>
        ${canRestore ? `<div class="toggle-row"><div class="tr-text"><div class="t">结尾还原</div><div class="d">${esc(restoreHint(c.id))}</div></div><div class="toggle ${restoreOn ? 'on' : ''}" role="switch" tabindex="0" aria-checked="${restoreOn}" aria-label="结尾还原" data-pf-restore></div></div>` : ''}</div>`;
    paramEl.innerHTML = `<div class="pf-head"><b>参数</b><span class="sp"></span><span class="badge soft">${P.edit ? `改第 ${c.line} 行` : `试用中 · 第 ${c.line} 行`}</span></div>
      <div class="pf-body">
        <div class="pf-doc"><b>${esc(c.name || (def ? def.name : '演出指令'))}</b>${def && def.doc ? `<span>${esc(MW.CommandZh.help(def.doc))}</span>` : ''}</div>
        ${def ? `<div class="seg seg-mini pf-seg" role="group" aria-label="参数多少"><button data-pf-simple="1" class="${P.simple ? 'active' : ''}" aria-pressed="${P.simple}">简单</button><button data-pf-simple="0" class="${P.simple ? '' : 'active'}" aria-pressed="${!P.simple}">详细</button></div>` : ''}
        ${rows || (def ? '<div class="pf-empty">这条指令没有可调的参数。</div>' : '<div class="pf-empty">这不是效果目录里的指令，只能改原文。</div>')}
        ${placeHTML}
        ${restoreHTML}
        <div class="pf-sec"><div class="pf-sec-title">${(MW.CommandLanguages?.LANGS?.[MW.CommandZh.language?.()]?.short)||(MW.CommandZh.enabled?'中文指令':'指令原文')}</div>
          <input type="text" class="input pf-raw" id="pfRaw" value="${esc(MW.CommandZh.show(c.text))}" spellcheck="false" aria-label="编辑演出指令"><div class="pf-note" id="pfNote" hidden></div></div>
        <datalist id="pfVideoList">${(P.videos || []).map((v) => `<option value="${esc(v.path)}">${esc(v.name)}${v.mb != null ? ` · ${v.mb} MB` : ''}</option>`).join('')}</datalist>
        <div class="pf-actions">
          ${mine ? `<button class="btn small" data-pf-act="trial-keep" title="留在这段剧本里，接着试别的">保留这些</button>
          <button class="btn small ghost" data-pf-act="trial-undo" title="去掉最后加的一条">撤销上一条</button>
          <button class="btn small ghost" data-pf-act="trial-clear" title="把这次试的全部去掉">清空试用</button>` : `<button class="btn small" data-pf-act="edit-done">改好了</button><button class="btn small ghost" data-pf-act="edit-del">删掉这行</button>`}
          <button class="btn small ghost" data-pf-act="save-preset" ${def ? '' : 'disabled'}>存为预设</button>
          <button class="btn small ghost" data-pf-act="to-container" ${def ? '' : 'disabled'} title="把当前效果包装为带滑块和封闭作用域的可调演出容器">转为可调容器</button>
          <button class="btn small ghost" data-pf-act="save-command" ${P.trial.length ? '' : 'disabled'}>存为指令</button>
          <button class="btn small ghost" data-pf-act="copy-lines">复制指令</button>
        </div>
        ${P.trial.length ? `<div class="pf-trialbar pf-side">${trialItemsHTML()}</div>` : ''}
      </div>`;
    paramEl.querySelectorAll('input[type="range"]').forEach(paint);
  }

  function updateRaw() {
    const c = cur(); if (!c) return;
    const raw = $('#pfRaw', paramEl);
    if (raw && document.activeElement !== raw) raw.value = MW.CommandZh.show(c.text);
  }
  function showNote(msg) { const n = $('#pfNote', paramEl); if (n) { n.hidden = false; n.textContent = msg; } }
  function hideNote() { const n = $('#pfNote', paramEl); if (n) n.hidden = true; }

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

  function onParam(e, live) {
    const el = e.target, k = el.dataset.pfK;
    if (!k || !cur()) return;
    const kind = el.type;
    if (kind === 'range' || kind === 'color') {
      if (live) { beginGesture(); setParam(k, el.value, true); }
      else setParam(k, el.value, gesture).then(endGesture);
      syncTwin(k, el.value);
      return;
    }
    if (kind === 'text' || kind === 'number') {
      if (live) { beginGesture(); setParam(k, el.value, true); }
      else if (gesture) trackEdit(Promise.resolve(pending).then(endGesture));
      else setParam(k, el.value, false);
      syncTwin(k, el.value);
      return;
    }
    setParam(k, el.value, false).then(() => { syncTwin(k, el.value); renderTrialStrip(); });
  }
  function syncTwin(k, v) {
    paramEl.querySelectorAll(`[data-pf-k="${k}"]`).forEach((x) => {
      const typing = x === document.activeElement && (x.type === 'text' || x.type === 'number');
      if (typing) return;
      if (x.value !== v) x.value = v;
      if (x.type === 'range') paint(x);
    });
  }
  async function onRaw() {
    const c = cur(); if (!c) return;
    const text = MW.CommandZh.read($('#pfRaw', paramEl).value.trim());
    if (!text || text === MW.getLine(c.line)) return;
    const r = await MW.api.perfParse([text]);
    if (!active || cur()!==c || MW.getLine(c.line)!==c.text) return;
    const it = r.items && r.items[0];
    if (!it || !it.id) { showNote('这一行内核不认，剧本没有改。可以照上面的参数改。'); return; }
    hideNote();
    c.text = text; c.id = it.id; c.name = it.name || c.name; c.params = it.params || {}; c.advance = !!it.advance; c.frames = it.frames || 0; c.advance0 = c.advance;
    const fixes = restoreFixes(c);
    await MW.mutateScript((a) => {
      if (a[c.line - 1] != null) a[c.line - 1] = text;
      fixes.forEach((f) => { if (a[f.r.line - 1] === f.r.text) { a[f.r.line - 1] = f.text; f.r.text = f.text; } });
      return a;
    }, '修改演出指令');
    // 手改成了会自己退场的效果、不再需要结尾还原：把原来带的复位行撤掉
    const still = Restore.plan({ id: c.id, frames: framesOf(c) }, c.text, MW.getLine(c.line - 1), c.prev || {});
    if (c.restores && c.restores.length && !still) await removeLines(c.restores.map((r) => r.line), '演出台：取消结尾还原', true);
    computeLoop(); await loadNear(); renderParams();
  }

  /* ---------------- 左栏：效果库 ---------------- */
  function presetParamHint(item) {
    const p = (item && item.params) || {};
    const parts = [];
    if (p.amount != null && p.amount !== '') parts.push(`强度${p.amount}`);
    if (p.strength != null && p.strength !== '') parts.push(`幅${p.strength}`);
    if (p.dir) parts.push(String(p.dir));
    if (p.size != null && p.size !== '') parts.push(`${p.size}px`);
    if (p.y != null && p.y !== '') parts.push(`y=${p.y}`);
    const d = p.dur ?? p.frames;
    if (d != null && d !== '' && Number(d) > 0) parts.push(`${d}帧`);
    return parts.join(' · ');
  }
  function templateRows() {
    return (CAT.templates || []).map((t) => ({ kind: 'template', id: t.id, name: t.name, doc: t.doc || '多层演出容器模板', builtIn: !!t.builtIn, group: 'preset' }));
  }
  function presetRows() {
    return CAT.items.filter((i) => i.kind !== 'command').map((i) => ({ kind: 'preset', id: i.id, name: i.name, doc: presetParamHint(i) || i.doc || (byId.get(i.effectId) || {}).name || '', builtIn: !!i.builtIn, group: (byId.get(i.effectId) || {}).group || '' }));
  }
  // 每个效果栏目后面带上基于这一类效果的预设：内置的排前面（带「内置」标），自己存的跟在后面
  function presetsOf(group) {
    return presetRows().filter((p) => p.group === group).sort((a, b) => Number(b.builtIn) - Number(a.builtIn));
  }
  function rows() {
    const q = P.q.trim().toLowerCase();
    const hit = (o) => !q || `${o.id} ${o.tag||''} ${o.name} ${o.doc || ''} ${o.category || ''}`.toLowerCase().includes(q);
    const cmds = () => CAT.commands.map((c) => ({ kind: 'cmd', id: c.id, name: c.name, doc: c.doc, category: c.category, n: c.lines.length }))
      .concat(CAT.items.filter((i) => i.kind === 'command').map((i) => ({ kind: 'command', id: i.id, name: i.name, doc: (i.lines || []).map(MW.CommandZh.show).join('  '), n: (i.lines || []).length })));
    // 预设行按所属效果归栏目（presetsOf 在左栏计数和列表里共用）
    const presets = () => presetRows().concat(templateRows());
    const fxs = (list) => list.map((e) => ({ kind: 'fx', id: e.id, name: e.name, doc: e.doc, group: e.group, frames: e.frames, advance: e.advance, timing: e.timing }));
    if (q) return fxs(CAT.effects.filter(hit)).concat(cmds().filter(hit)).concat(presetRows().filter(hit)).concat(templateRows().filter(hit));
    if (P.group === 'cmd') return cmds();
    if (P.group === 'preset') return presets();
    return fxs(CAT.effects.filter((e) => e.group === P.group)).concat(presetsOf(P.group));
  }
  function listHTML() {
    const list = rows();
    if (!list.length) return '<div class="pf-empty">没有匹配的内容。</div>';
    const picked = new Set(P.trial.filter((t) => t.id).map((t) => t.id));
    return list.map((r) => {
      const meta = r.kind === 'template' ? '模板'
        : r.kind !== 'fx' ? (r.n ? `${r.n} 行` : (r.builtIn ? '内置预设' : '预设'))
        : r.timing === 'instant' ? '即时'
          : r.advance ? '占时'
            : r.timing === 'persist' ? '常驻' : '叠加';
      return `<button class="pf-item${picked.has(r.id) ? ' on' : ''}" data-pf-pick="${r.kind}:${esc(r.id)}" title="${esc(MW.CommandZh.help(r.doc || ''))}">
        ${svgIn(GICON[r.group] || GICON[r.kind] || 'sparkle').replace('<svg>', '<svg class="ico">')}
        <span class="txt"><b>${esc(r.name)}</b><small>${esc(MW.CommandZh.help(r.doc || ''))}</small></span><span class="meta">${meta}</span></button>`;
    }).join('');
  }
  function savedItems() {
    if (!CAT) return { presets: [], cmds: [] };
    return {
      presets: CAT.items.filter((i) => i.kind !== 'command'),
      cmds: CAT.items.filter((i) => i.kind === 'command'),
    };
  }
  function savedListHTML(tab) {
    const q = P.q.trim().toLowerCase();
    const items = (tab === 'commands' ? savedItems().cmds : savedItems().presets)
      .filter((i) => !q || `${i.name} ${i.doc || ''} ${i.line || ''} ${(i.lines || []).join(' ')}`.toLowerCase().includes(q));
    if (!items.length) return `<div class="pf-empty">${q ? '没有匹配的内容。' : tab === 'commands'
      ? '在参数面板里点「存为指令」，常用的多行组合就会出现在这里。'
      : '在参数面板里点「存为预设」，调好的效果就会出现在这里。'}</div>`;
    return items.map((i) => {
      const kind = i.kind === 'command' ? 'command' : 'preset';
      const ph = kind === 'command' ? '' : presetParamHint(i);
      const sub = kind === 'command' ? `${(i.lines || []).length} 行指令`
        : [(i.builtIn ? '内置' : ''), ((byId.get(i.effectId) || {}).name || '预设'), ph].filter(Boolean).join(' · ');
      const manage = i.builtIn ? '' : `<button class="icon-btn" data-pf-share="${esc(i.id)}" data-tip="分享码" aria-label="分享码">${svgIn('command')}</button>
      <button class="icon-btn" data-pf-del="${esc(i.id)}" data-tip="删除" aria-label="删除">${svgIn('trash')}</button>`;
      return `<div class="pf-saved${i.builtIn ? ' builtin' : ''}" data-builtin="${i.builtIn ? '1' : '0'}">
        <div class="pf-saved-main" title="${esc(MW.CommandZh.showScript(kind === 'command' ? (i.lines || []).join('\n') : i.line || ''))}"><b>${esc(i.name)}</b><small>${esc(sub)}</small></div>
        <div class="pf-saved-ops"><button class="btn small ghost" data-pf-use="${esc(i.id)}">用</button>${kind !== 'command' ? `<button class="btn small ghost" data-pf-tune="${esc(i.id)}" title="调参数后再存">调</button>` : ''}${manage}</div></div>`;
    }).join('');
  }
  function libTabsHTML() {
    const s = savedItems();
    const tab = (id, name, n) => `<button class="pf-ltab${P.libTab === id ? ' active' : ''}" role="tab" aria-selected="${P.libTab === id}" data-pf-libtab="${id}">${name}<span class="n">${n}</span></button>`;
    return `<div class="pf-head pf-lib-tabs" role="tablist" aria-label="演出台栏目">
      <button class="pf-ltab pf-ltab-compose" data-pf-act="compose">模板制作</button>
      ${tab('effects', '单句效果', CAT.effects.length)}
      ${tab('presets', '预设库', s.presets.length)}
      ${tab('commands', '我的指令', s.cmds.length)}
    </div>`;
  }
  function listForCurrentTab() {
    if (!CAT) return '';
    if (P.libTab === 'presets' || P.libTab === 'commands') return savedListHTML(P.libTab);
    return listHTML();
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
    libEl.innerHTML = `${libTabsHTML()}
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
  function trialItemsHTML() {
    return P.trial.map((t, i) => t.restore
      ? `<span class="pf-chip-main pf-trial is-restore" title="结尾还原 · 第 ${t.line} 行 · ${esc(MW.CommandZh.show(t.text))}">${esc(t.name || '↺ 结尾还原')}</span>`
      : `<button class="pf-chip-main pf-trial${i === P.sel && !P.edit ? ' active' : ''}${t.id ? '' : ' plain'}" data-pf-sel="${i}" title="第 ${t.line} 行 · ${esc(MW.CommandZh.show(t.text))}">${esc(t.name || '指令')}</button>`).join('')
      + `<span class="pf-hint">在第 ${P.anchor || '—'} 行旁边${P.trial.filter((t) => !t.restore).length > 1 ? ' · 点名字改哪一条' : ''}</span>`;
  }
  function renderView() {
    if (!viewEl) return;
    const a = MW.getLine(P.anchor);
    viewEl.innerHTML = `<div class="pf-head pf-view-head">
        <span class="pf-anchor">${svgIn('pin')}<span>锚点</span><b>第 ${P.anchor || '—'} 行</b><span class="pf-anchor-text">${a ? esc(lineLabel(a)) : '剧本里还没有台词'}</span></span>
        <button class="icon-btn" data-pf-act="anchor-prev" data-tip="上一句 [" aria-label="锚点移到上一句"><svg><use href="#i-chevron-left"/></svg></button>
        <button class="icon-btn" data-pf-act="anchor-next" data-tip="下一句 ]" aria-label="锚点移到下一句"><svg><use href="#i-chevron-right"/></svg></button>
        <span class="sp"></span>
        <div class="seg seg-mini pf-seg" role="group" aria-label="画面来源"><button data-pf-demo="0" class="${P.demo ? '' : 'active'}" aria-pressed="${!P.demo}">我的画面</button><button data-pf-demo="1" class="${P.demo ? 'active' : ''}" aria-pressed="${P.demo}">示例画面</button></div>
      </div>
      <div class="pf-stage"><canvas id="pfMirror" width="1280" height="720" aria-label="舞台预览，点击可播放或暂停"></canvas></div>
      <div class="pf-trialbar pf-main">${P.trial.length ? trialItemsHTML() : NO_TRIAL}</div>
      <div class="pf-transport">
        <button class="play-btn" id="pfPlay" aria-label="播放或暂停"></button>
        <button class="icon-btn" data-pf-act="replay" data-tip="从头再播 R" aria-label="从头再播"><svg><use href="#i-refresh"/></svg></button>
        <button class="icon-btn" id="pfLoop" data-tip="循环播放这一段" aria-label="循环播放这一段" aria-pressed="${P.loop}"><svg><use href="#i-loop"/></svg></button>
        <button class="icon-btn" data-pf-act="stack" data-tip="叠加：再选效果时保留现在这条" aria-label="叠加模式" aria-pressed="${P.stack}"><svg><use href="#i-plus"/></svg></button>
        <input type="range" class="pf-scrub" id="pfScrub" min="0" max="1000" value="0" aria-label="拖动查看画面">
        <span class="pf-time" id="pfTime">${fmtTime(S.time, (S.tl && S.tl.fps) || 30)}</span>
      </div>`;
    const scrub = $('#pfScrub', viewEl);
    scrub.addEventListener('input', () => {
      if (loopB > loopA) { MW.pause(); MW.seekFrame(loopA + (loopB - loopA) * scrub.value / 1000, { select: false }); }
      paint(scrub);
    });
    $('#pfMirror', viewEl).addEventListener('click', () => { if (S.playing) MW.pause(); else MW.play(); });
    $('#pfPlay', viewEl).onclick = () => { if (S.playing) MW.pause(); else { if (P.loop && loopB > loopA && (S.time < loopA || S.time >= loopB - 1)) MW.seekFrame(loopA, { select: false }); MW.play(); } };
    paint(scrub);
    updatePlayBtn();
    startMirror();
  }
  function updatePlayBtn() {
    if (!viewEl) return;
    const b = $('#pfPlay', viewEl);
    if (b) b.innerHTML = svgIn(S.playing ? 'pause' : 'play');
    ['#pfLoop', '[data-pf-act="stack"]'].forEach((sel) => { const x = $(sel, viewEl); if (x) {
      const pressed = sel === '#pfLoop' ? P.loop : P.stack;
      x.classList.toggle('active', pressed); x.setAttribute('aria-pressed', String(pressed));
    } });
  }
  function startMirror() {
    const paintFrame = () => {
      const src = $('#stageCanvas'), dst = $('#pfMirror');
      if (src && dst) { try { dst.getContext('2d').drawImage(src, 0, 0, dst.width, dst.height); } catch (e) {} }
    };
    paintFrame();
    if (mirrorRAF) return;
    const tick = () => {
      if (!active || !document.body.contains(viewEl)) { mirrorRAF = 0; return; }
      paintFrame();
      mirrorRAF = requestAnimationFrame(tick);
    };
    mirrorRAF = requestAnimationFrame(tick);
  }

  /* ---------------- 下栏：本句时间轴与轨道预览 ---------------- */
  function miniAtBefore(arr, line) {
    let prev = line - 2;
    while (prev >= 0 && /^\s*(?:#|$)/.test(arr[prev])) prev--;
    const t = arr[prev]?.trim() || '';
    return t.startsWith('<at>:') ? { idx: prev, body: t.slice(5) } : null;
  }
  function miniAtTokens(body) {
    const S = MW.ShowSyntax;
    return S ? S.splitTop(body || '', ',，').map((t) => t.trim()).filter(Boolean) : String(body || '').split(',').map((t) => t.trim()).filter(Boolean);
  }
  function miniAtSetTime(tokens, offset, dur) {
    const S = MW.ShowSyntax, out = [];
    let hit = false;
    for (const tok of tokens) {
      const eq = S?.splitEq(tok);
      const key = eq ? eq[0].trim() : '';
      if (key === 'time' || key === '时间') { out.push(`time=(${offset},${offset + dur})`); hit = true; }
      else if (key === 'duration' || key === '时长') { out.push(`time=(${offset},${offset + dur})`); hit = true; }
      else if (key === 'hold' || key === '持续帧数') { /* 旧键丢弃，统一 time=(开始,结束) */ }
      else out.push(tok);
    }
    if (!hit) out.unshift(`time=(${offset},${offset + dur})`);
    return out;
  }
  function miniClipName(c) {
    return c.name || (c.id && (byId.get(c.id) || {}).name) || '演出';
  }
  function miniClips() {
    if (!S.doc || !S.tl) return [];
    const out = [];
    P.trial.forEach((t, i) => {
      if (!t.id || t.restore) return;     // 结尾还原行不在这里拖：它跟着自己的演出走
      const st = MW.stmtOfLine(t.line);
      if (st) out.push({ kind: 'trial', idx: i, entry: t, st, name: miniClipName(t), active: !P.edit && i === P.sel });
    });
    if (P.edit) {
      const st = MW.stmtOfLine(P.edit.line);
      if (st) out.push({ kind: 'edit', idx: -1, entry: P.edit, st, name: miniClipName(P.edit), active: true });
    }
    return out;
  }
  function updateMiniPlayhead() {
    if (!miniEl || !miniEl._range) return;
    const ph = miniEl.querySelector('.pf-mini-playhead');
    if (!ph) return;
    const { A, minRel, span } = miniEl._range;
    const rel = (S.time || 0) - A;
    if (rel < minRel || rel > minRel + span) { ph.hidden = true; return; }
    ph.hidden = false;
    ph.style.left = clamp(((rel - minRel) / span) * 100, 0, 100) + '%';
  }
  function renderMiniTimeline() {
    if (!miniEl) return;
    if (!active || !S.doc || !S.tl) { miniEl.innerHTML = ''; miniEl._range = null; return; }
    const fps = S.tl.fps || 30;
    const anchor = MW.stmtOfLine(P.anchor);
    if (!anchor) {
      miniEl.innerHTML = `<div class="pf-head pf-mini-head"><b>本句时间轴</b><span class="pf-mini-meta">还没有可用的锚点台词</span></div><div class="pf-mini-empty pf-mini-empty-block">先在剧本里选中一句台词。</div>`;
      miniEl._range = null;
      return;
    }
    if (!(anchor.frames > 0)) {
      miniEl.innerHTML = `<div class="pf-head pf-mini-head"><b>本句时间轴</b><span class="pf-mini-meta">第 ${P.anchor} 行没有时长</span></div><div class="pf-mini-empty pf-mini-empty-block">这一句不占时间，先在专业时间轴里给它时长，就能在这里拖动演出条。</div>`;
      miniEl._range = null;
      return;
    }
    const A = anchor.start, D = anchor.frames;
    const clips = miniClips();
    let minRel = 0, maxRel = D;
    for (const c of clips) {
      c.rel = c.st.start - A;
      c.dur = Math.max(1, c.st.frames || c.entry.frames || 1);
      minRel = Math.min(minRel, c.rel);
      maxRel = Math.max(maxRel, c.rel + c.dur);
    }
    const span = Math.max(1, maxRel - minRel);
    const pct = (f) => clamp(((f - minRel) / span) * 100, 0, 100);
    const ticks = [0, 1, 2, 3, 4].map((i) => `<span>${esc(fmtTime(Math.max(0, A + minRel + (span * i) / 4), fps))}</span>`).join('');
    const rows = [];
    const placed = clips.slice().sort((a, b) => a.rel - b.rel).map((c) => {
      let r = rows.findIndex((end) => end <= c.rel);
      if (r < 0) { r = rows.length; rows.push(0); }
      rows[r] = c.rel + c.dur;
      c.row = r;
      return c;
    });
    const fxHeight = Math.max(30, rows.length * 30);
    const clipHTML = (c) => {
      const rr = Math.round(c.rel);
      return `<button type="button" class="pf-mini-clip fx${c.active ? ' active' : ''}" data-pf-mt-kind="${c.kind}" data-pf-mt-idx="${c.idx}" style="left:${pct(c.rel)}%;width:${Math.max(2, (c.dur / span) * 100)}%;top:${c.row * 30}px" title="${esc(c.name)} · 第 ${c.entry.line} 行 · 相对本句 ${rr >= 0 ? '+' : ''}${rr} 帧 · 拖动调整开始时间"><span>${esc(c.name)}</span><small>${rr >= 0 ? '+' : ''}${rr}f</small></button>`;
    };
    const empty = `<span class="pf-mini-empty">还没有演出片段：从左边挑一个效果，它会出现在这里，可左右拖动调整出现时间。</span>`;
    const lineText = MW.getLine(P.anchor) || '';
    miniEl.innerHTML = `<div class="pf-head pf-mini-head"><b>本句时间轴</b><span class="pf-mini-meta">第 ${P.anchor} 行 · ${D} 帧 · ${(D / fps).toFixed(2)} 秒</span><span class="sp"></span><span class="pf-hint">拖动演出条调整开始时间</span></div>
      <div class="pf-mini-body">
        <div class="pf-mini-row pf-mini-ruler-row"><span class="pf-mini-gutter"></span><div class="pf-mini-ticks">${ticks}</div></div>
        <div class="pf-mini-row"><span class="pf-mini-gutter">台词</span><div class="pf-mini-track" data-pf-mt-lane="main"><div class="pf-mini-clip dialog" style="left:${pct(0)}%;width:${Math.max(2, (D / span) * 100)}%" title="${esc(lineText)}">${esc(lineLabel(lineText))}</div></div></div>
        <div class="pf-mini-row pf-mini-row-fx"><span class="pf-mini-gutter">演出</span><div class="pf-mini-track" data-pf-mt-lane="fx" style="min-height:${fxHeight}px">${placed.length ? placed.map(clipHTML).join('') : empty}<div class="pf-mini-playhead" hidden></div></div></div>
      </div>`;
    miniEl._range = { A, minRel, span, fps };
    updateMiniPlayhead();
  }
  async function moveMiniEffect(kind, entry, rel) {
    const anchor = MW.stmtOfLine(P.anchor);
    if (!anchor || !entry) return;
    const st = MW.stmtOfLine(entry.line);
    if (!st) return;
    const offset = clamp(Math.round(rel), 0, Math.max(0, (anchor.frames || 1) - 1));
    const target = anchor.start + offset;
    if (!Number.isFinite(target) || target === st.start) { renderMiniTimeline(); return; }
    const stmts = (S.tl && S.tl.stmts) || [];
    const block = st.block == null ? null : ((S.tl.blocks || [])[st.block] || null);
    let anchorStart = block ? block.start : 0;
    if (!block) for (let n = entry.line - 1; n >= 1; n--) {
      const s = stmts[n - 1];
      if (s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
    }
    const atOffset = Math.max(0, target - anchorStart);
    const dur = Math.max(0, st.frames || entry.frames || 0);
    const all = MW.lines();
    const at = miniAtBefore(all, entry.line);
    const tokens = at ? miniAtTokens(at.body) : [];
    const nextAt = miniAtSetTime(tokens, atOffset, dur);
    const delta = at ? 0 : 1;
    const atIdx = at ? at.idx : entry.line - 1;
    const line = entry.line;
    try {
      await MW.mutateScript((arr) => {
        const text = '<at>:' + nextAt.join(',');
        if (at) arr[atIdx] = text; else arr.splice(atIdx, 0, text);
      }, '调整演出开始时间', { select: line + delta, relocate: (n) => (delta && n >= line ? n + 1 : n) });
    } catch (e) {
      MW.toast('调整演出时间失败：' + (e && e.message || e), 'warn');
      renderMiniTimeline();
      return;
    }
    entry.line = line + delta;
    if (kind === 'edit' && P.edit === entry) P.edit.line = entry.line;
    if (delta) { if (P.anchor >= line) P.anchor += 1; for (const t of P.trial) if (t !== entry && t.line >= line) t.line += 1; }
    computeLoop();
    MW.seekFrame(target, { select: false });
    if (!active) return;
    if (kind === 'trial') await retimeRestores(entry, '调整结尾还原时刻');
    renderTrialStrip();
    renderMiniTimeline();
  }
  function bindMiniTimeline() {
    if (!miniEl) return;
    miniEl.addEventListener('pointerdown', (e) => {
      if (!active || e.button !== 0) return;
      const clipEl = e.target.closest('.pf-mini-clip.fx');
      if (clipEl) {
        const kind = clipEl.dataset.pfMtKind, idx = Number(clipEl.dataset.pfMtIdx);
        const entry = kind === 'trial' ? P.trial[idx] : P.edit;
        const anchor = MW.stmtOfLine(P.anchor), st = entry && MW.stmtOfLine(entry.line);
        const track = clipEl.closest('.pf-mini-track'), r = miniEl._range;
        if (!entry || !anchor || !st || !track || !r) return;
        e.preventDefault();
        if (MW.S.playing) MW.pause();
        const rect = track.getBoundingClientRect();
        miniDrag = { kind, idx, entry, clip: clipEl, startX: e.clientX, origRel: st.start - anchor.start, span: r.span, minRel: r.minRel, laneW: Math.max(1, rect.width), lastRel: st.start - anchor.start, moved: false };
        try { clipEl.setPointerCapture(e.pointerId); } catch (err) {}
        clipEl.classList.add('dragging');
        return;
      }
      const lane = e.target.closest('.pf-mini-track');
      if (lane && miniEl._range) {
        const r = miniEl._range, rect = lane.getBoundingClientRect();
        if (!rect.width) return;
        const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        MW.pause();
        MW.seekFrame(Math.round(r.A + r.minRel + frac * r.span), { select: false });
      }
    });
    miniEl.addEventListener('pointermove', (e) => {
      if (!miniDrag) return;
      const d = miniDrag, dx = e.clientX - d.startX;
      if (Math.abs(dx) > 2) d.moved = true;
      if (!d.moved) return;
      const anchor = MW.stmtOfLine(P.anchor);
      const maxRel = Math.max(0, (anchor ? anchor.frames || 1 : 1) - 1);
      const rel = clamp(Math.round(d.origRel + (dx / d.laneW) * d.span), 0, maxRel);
      d.lastRel = rel;
      d.clip.style.left = clamp(((rel - d.minRel) / d.span) * 100, 0, 100) + '%';
      const sm = d.clip.querySelector('small');
      if (sm) sm.textContent = `+${rel}f`;
      d.clip.title = `${miniClipName(d.entry)} · 第 ${d.entry.line} 行 · 相对本句 +${rel} 帧 · 松开应用`;
    });
    const finish = async (e, cancel) => {
      if (!miniDrag) return;
      const d = miniDrag;
      miniDrag = null;
      try { if (d.clip.hasPointerCapture && d.clip.hasPointerCapture(e.pointerId)) d.clip.releasePointerCapture(e.pointerId); } catch (err) {}
      d.clip.classList.remove('dragging');
      if (cancel || !d.moved) {
        if (!cancel) {
          if (d.kind === 'trial') { P.sel = d.idx; P.edit = null; }
          else if (P.edit) P.edit = d.entry;
          renderParams();
          renderTrialStrip();
        } else renderMiniTimeline();
        return;
      }
      if (d.kind === 'trial') { P.sel = d.idx; P.edit = null; }
      else if (P.edit) P.edit = d.entry;
      if (Math.round(d.lastRel) === Math.round(d.origRel)) { renderParams(); renderTrialStrip(); return; }
      await moveMiniEffect(d.kind, d.entry, d.lastRel);
    };
    miniEl.addEventListener('pointerup', (e) => { void finish(e, false); });
    miniEl.addEventListener('pointercancel', (e) => { void finish(e, true); });
  }

  async function saveItem(kind) {
    const c = cur();
    if (kind === 'preset') {
      if (!c || !c.id) return MW.toast('先挑一个效果、调好参数', 'warn');
      const name = await askText('存为预设', '给它起个名字', `${c.name} · 我的`);
      if (!name) return;
      await putItem({ kind: 'preset', name, effectId: c.id, params: c.params, line: c.text });
    } else {
      const ordered = P.trial.slice().sort((x, y) => x.line - y.line);
      if (!ordered.length) return MW.toast('没有可保存的试用效果', 'warn');
      const names = [...new Set(ordered.filter((t) => !t.restore).map((t) => t.name).filter(Boolean))];
      const name = await askText('存为指令', '给它起个名字', names.join(' + ').slice(0, 18) || '我的指令');
      if (!name) return;
      // 结尾还原行也是指令的一部分，按剧本里的顺序一起存
      await putItem({ kind: 'command', name, lines: ordered.map((t) => t.text) });
    }
  }
  async function putItem(item) {
    try {
      const r = await MW.api.perfSave(item);
      CAT.items = (r.items || CAT.items).filter(i=>i.kind!=='template');
      renderLib(); renderQuickbar();
      MW.toast(`已存为${item.kind === 'command' ? '指令' : '预设'}「${item.name}」`, 'ok');
    } catch (e) { MW.toast('保存失败：' + e.message, 'err'); }
  }

  /* ---------------- 分享码：一段文字，存着一到多条预设 / 指令 ---------------- */
  const CODE_PREFIX = 'MOWORKSHOP-PERF1.';
  function encodeItems(items) {
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify({ v: 1, items }))));
    return CODE_PREFIX + b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decodeItems(code) {
    const t = String(code || '').trim();
    if (!t.startsWith(CODE_PREFIX)) throw new Error('这不是摸工坊的分享码');
    let b64 = t.slice(CODE_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const data = JSON.parse(decodeURIComponent(escape(atob(b64))));
    const items = (data && data.items) || [];
    if (!Array.isArray(items) || !items.length) throw new Error('分享码里没有内容');
    return items.filter((i) => i && i.name && (i.kind === 'command' ? Array.isArray(i.lines) && i.lines.length : i.effectId && byId.get(i.effectId)))
      .map((i) => (i.kind === 'command' ? { kind: 'command', name: String(i.name), lines: i.lines.map(String) }
        : { kind: 'preset', name: String(i.name), effectId: i.effectId, params: i.params || {}, line: i.line }));
  }
  function copyText(text) {
    const done = () => MW.toast('已复制', 'ok', 1200);
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text; ta.className = 'pf-offscreen';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { MW.toast('复制失败，请手动选中复制', 'warn'); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }
  function askText(title, sub, value) {
    return new Promise((resolve) => {
      let answer = null;
      MW.Dialogs.open({ title, sub, body: `<input type="text" class="input pf-ask" id="pfAsk" value="${esc(value || '')}" maxlength="40" aria-label="${esc(sub)}">`,
        footer: '<div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="pfAskOk">确定</button></div>',
        mount(box) {
          const input = $('#pfAsk', box);
          const ok = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } answer = v; MW.Dialogs.close(); };
          $('#pfAskOk', box).onclick = ok;
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
          setTimeout(() => { input.focus(); input.select(); }, 80);
        },
        onClose() { resolve(answer); },
      });
    });
  }
  function showCode(title, sub, code, note) {
    MW.Dialogs.open({ title, sub, size: 'wide', body: `<p class="tiny">${esc(note)}</p><textarea class="textarea pf-code" id="pfCode" readonly rows="7" aria-label="分享码">${esc(code)}</textarea>`,
      footer: '<div class="right"><button class="btn ghost" data-close="1">关闭</button><button class="btn primary" id="pfCopy">复制</button></div>',
      mount(box) {
        const ta = $('#pfCode', box);
        $('#pfCopy', box).onclick = () => copyText(code);
        setTimeout(() => { ta.focus(); ta.select(); }, 80);
      },
    });
  }
  function importDialog() {
    MW.Dialogs.open({ title: '导入分享码', sub: '把别人给的分享码粘进来，预设和指令会加到你的列表里',
      body: '<textarea class="textarea pf-code" id="pfPaste" rows="7" placeholder="MOWORKSHOP-PERF1.…"></textarea><div class="pf-note" id="pfPasteNote" hidden></div>',
      footer: '<div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="pfPasteOk">导入</button></div>',
      mount(box) {
        const ta = $('#pfPaste', box);
        $('#pfPasteOk', box).onclick = async () => {
          const note = $('#pfPasteNote', box);
          try {
            const items = decodeItems(ta.value);
            for (const it of items) await MW.api.perfSave(it);
            MW.Dialogs.close();
            await refreshItems(); renderLib();
            MW.toast(`已导入 ${items.length} 条`, 'ok');
          } catch (e) { note.hidden = false; note.textContent = e.message; }
        };
        setTimeout(() => ta.focus(), 80);
      },
    });
  }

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
    // 新手引导是模态的：挡在效果库上什么也点不了，进演出台先收起
    try { if (MW.Dialogs && MW.Dialogs.closeTour && document.getElementById('tourRoot') && document.getElementById('tourRoot').innerHTML) MW.Dialogs.closeTour(); } catch (e) {}
    build();
    try { await ensureCatalog(); } catch (e) { MW.toast('读不到效果目录：' + e.message, 'err'); return; }
    if (!active || S.mode !== 'stage') return;
    if (!GROUPS.includes(P.group)) P.group = 'cmd';
    MW.api.perfVideos().then((r) => { P.videos = r.videos || []; }).catch(() => {});
    relink(P.trial);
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
    if (!active) return;
    active = false;
    // 离开即保留，返回时不能误删其它模式已经采用的演出。
    P.trial = []; P.edit = null; P.sel = -1;
    gesture = false;
    if (mirrorRAF) { cancelAnimationFrame(mirrorRAF); mirrorRAF = 0; }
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
      relink(P.trial);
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
  /** 专业模式快捷演出条：内置指令 + 我的预设 / 指令，数据都来自内核 */
  async function renderQuickbar() {
    const bar = $('#libEffects');
    if (!bar) return;
    let cat = CAT;
    if (!cat) { try { cat = await ensureCatalog(); } catch (e) { return; } }
    const box=bar;
    const one=(c,kind)=>`<button data-pf-quick="${kind}:${esc(c.id)}" title="${esc(c.doc||c.name)}">${esc(c.name)}</button>`;
    box.innerHTML='<button class="btn small" data-open-fx>浏览全部效果与指令</button>';
    let dlg=document.getElementById('proEffects');
    if(!dlg){
      dlg=document.createElement('dialog');dlg.id='proEffects';dlg.setAttribute('aria-labelledby','proFxTitle');document.body.append(dlg);
      dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close();});
      dlg.addEventListener('keydown',e=>e.stopPropagation());
    }
    async function insert(b){
      const [kind,id]=b.dataset.pfQuick.split(/:(.+)/);
      if(dlg.open)dlg.close();
      try{if(await pick(kind,id,quickInsert))MW.toast(`已插入「${b.textContent}」· Ctrl+Z 可撤销`,'ok',1800);}
      catch(e){MW.toast(e.message,'warn');}
    }
    box.onclick=async e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.dataset.pfQuick)return insert(b);
      const groups=[['常用组合','cmd',cat.commands],['我的预设与指令','mine',cat.items],...cat.groups.map(g=>[g.name,'fx',cat.effects.filter(c=>c.group===g.id)])];
      dlg.innerHTML=`<section><header><b id="proFxTitle">插入演出</b><span>选中后加到当前台词旁 · 可撤销</span><button aria-label="关闭">关闭</button></header>
        <input type="search" placeholder="搜索效果、用途或自己的预设，例如：雪、镜头、回忆" aria-label="搜索效果"><main></main></section>`;
      const field=dlg.querySelector('input'),list=dlg.querySelector('main');
      field.oninput=()=>{
        const q=field.value.trim().toLowerCase();
        list.innerHTML=groups.map(([label,kind,items])=>{
          const hits=items.filter(c=>[label,c.name,c.doc,c.id].join(' ').toLowerCase().includes(q));
          return hits.length?`<h3>${esc(label)} · ${hits.length}</h3><div>${hits.map(c=>one(c,kind)).join('')}</div>`:'';
        }).join('')||'<p>没有匹配的效果，换个词试试。</p>';list.scrollTop=0;
      };
      field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();list.querySelector('button')?.click();}};
      dlg.querySelector('header button').onclick=()=>dlg.close();
      list.onclick=e=>{const b=e.target.closest('button');if(b)insert(b);};
      field.oninput();dlg.showModal();field.focus();
    };
  }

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
