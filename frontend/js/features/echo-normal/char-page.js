/* Layer: feature (echo-normal)
 * Responsibility: Character page model and diff-card interactions: char groups/rows lookup, portrait/animation resolution, diff multi-select/copy/paste/delete/sort/context menu, char body/card rendering, character/diff rename and voice chooser dialog.
 * Depends on: injected { MW, S, esc, icon, charTableLines, charTableHead, commitChars, ensureCharHead, setCharCell, deleteCharOrDiff, copyText, diffSyntax, doApplyDiff, act, render, activeTab, displayImage, spriteCompositeHTML, getRoot } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createCharPage(ctx) -> { charGroups, diffsOf, setCharMedia, portraitOf, animMediaOf, charsRows, charField, animNameOf, scrollCharToActive, pickedDiffs, diffId, syncDiffSelection, clearDiffPicks, pickDiff, batchCharacters, selectedDiffList, diffRowOf, copyDiffRows, pasteDiffRows, pasteDiffAttrs, deleteDiffs, sortDiffs, openDiffMenu, charBody, diffCardHTML, bindDiffCards, validCharName, renameChar, renameDiff, openVoiceChooser }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createCharPage(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const S = ctx.S || {};
    const esc = typeof ctx.esc === 'function' ? ctx.esc : (s) => String(s == null ? '' : s);
    const icon = typeof ctx.icon === 'function' ? ctx.icon : () => '';
    const charTableLines = (...args) => { if (typeof ctx.charTableLines === 'function') return ctx.charTableLines(...args); return []; };
    const charTableHead = (...args) => (typeof ctx.charTableHead === 'function' ? ctx.charTableHead(...args) : []);
    const commitChars = (...args) => { if (typeof ctx.commitChars === 'function') return ctx.commitChars(...args); };
    const ensureCharHead = (...args) => (typeof ctx.ensureCharHead === 'function' ? ctx.ensureCharHead(...args) : []);
    const setCharCell = (...args) => { if (typeof ctx.setCharCell === 'function') return ctx.setCharCell(...args); };
    const deleteCharOrDiff = (...args) => (typeof ctx.deleteCharOrDiff === 'function' ? ctx.deleteCharOrDiff(...args) : false);
    const copyText = (...args) => { if (typeof ctx.copyText === 'function') return ctx.copyText(...args); };
    const diffSyntax = (...args) => (typeof ctx.diffSyntax === 'function' ? ctx.diffSyntax(...args) : '');
    const doApplyDiff = (...args) => { if (typeof ctx.doApplyDiff === 'function') return ctx.doApplyDiff(...args); };
    const act = (...args) => { if (typeof ctx.act === 'function') return ctx.act(...args); };
    const render = (...args) => { if (typeof ctx.render === 'function') return ctx.render(...args); };
    const activeTab = (...args) => (typeof ctx.activeTab === 'function' ? ctx.activeTab(...args) : null);
    const displayImage = (...args) => (typeof ctx.displayImage === 'function' ? ctx.displayImage(...args) : '');
    const spriteCompositeHTML = (...args) => (typeof ctx.spriteCompositeHTML === 'function' ? ctx.spriteCompositeHTML(...args) : '');
    const rootEl = () => (typeof ctx.getRoot === 'function' ? ctx.getRoot() : null);
  function charGroups(unfiltered = false) {
    // 官方来源：CharTable（chars TSV），portraits 只作兼容补充
    const map = new Map();
    const push = (name, diff, color) => {
      let g = map.get(name);
      if (!g) { g = { name, color: color || 'var(--fg-disabled)', diffs: [] }; map.set(name, g); }
      if (diff && g.diffs.indexOf(diff) < 0) g.diffs.push(diff);
      if (color) g.color = color;
    };
    charsRows().forEach((r) => { if (r.Name) push(r.Name, r.Subtype || 'default'); });
    const list = (MW.S.summary && MW.S.summary.characters) || [];
    list.forEach((c) => { if (c.name) push(c.name, c.subtype || 'default', c.color); });
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    Object.keys(p).forEach((name) => { push(name, null); Object.keys(p[name] || {}).forEach((d) => push(name, d)); });
    let out = Array.from(map.values());
    const q = (S.charQ || '').trim().toLowerCase();
    if (!unfiltered && q) out = out.filter((g) => g.name.toLowerCase().includes(q));
    return out;
  }
  function diffsOf(name) {
    const rows = charsRows().filter((r) => r.Name === name).map((r) => r.Subtype || 'default');
    if (rows.length) return rows;
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    return Object.keys(p[name] || {});
  }

  /* ===== CharTable 写回由 features/echo-normal/char-ops.js 提供 ===== */
  /** 官方改 Animation/Bubble 列后，把立绘路径同步到 portraits（舞台渲染用） */
  function setCharMedia(name, subtype, key, mediaName) {
    setCharCell(name, subtype, key, mediaName || 'NA');
    if (key === 'Animation') {
      const m = S.media.find((x) => x.name === mediaName);
      if (m && m.args.filepath) {
        if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
        MW.S.doc.portraits[name][subtype || 'default'] = m.args.filepath;
      }
    }
  }
  function portraitOf(name, diff) {
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    const m = p[name] || {};
    return m[diff] || m.default || m[Object.keys(m)[0]] || '';
  }
  function animMediaOf(name, diff) {
    const n = animNameOf(name, diff);
    if (n) { const m = S.media.find((x) => x.name === n); if (m) return m; }
    const p = portraitOf(name, diff);
    if (p) {
      const m = S.media.find((x) => x.type === 'Animation' && String(x.args.filepath || '') === p);
      if (m) return m;
    }
    const cands = [name + '_' + diff, name + '_' + (diff || 'default'), name];
    for (const c of cands) {
      const m = S.media.find((x) => x.name === c && x.type === 'Animation');
      if (m) return m;
    }
    return null;
  }
  /** 角色表：Name Subtype Animation Bubble PitchRate SpeechRate Voice 显示名 */
  function charsRows() {
    const text = (MW.S.doc && MW.S.doc.chars) || '';
    const all = String(text).split('\n').map((l) => l.split('\t'));
    if (!all.length) return [];
    const head = all.shift().map((h) => h.trim());
    return all.filter((r) => r.length > 2).map((r) => {
      const o = {};
      head.forEach((h, i) => { o[h] = (r[i] == null ? '' : String(r[i])).trim(); });
      return o;
    });
  }
  function charField(name, subtype, key) {
    const hit = charsRows().find((r) => r.Name === name && (r.Subtype || 'default') === (subtype || 'default'));
    return hit ? hit[key] : '';
  }
  function animNameOf(name, diff) {
    const rows = charsRows();
    const pick = (r) => (r && r.Animation && r.Animation !== 'NA' ? r.Animation : '');
    const hit = rows.find((r) => r.Name === name && r.Subtype === diff);
    if (pick(hit)) return pick(hit);
    const def = rows.find((r) => r.Name === name && (!r.Subtype || r.Subtype === 'default'));
    if (pick(def)) return pick(def);
    const any = rows.find((r) => r.Name === name);
    return pick(any);
  }
  function scrollCharToActive() {
    const root = rootEl();
    const box = root.querySelector('#enChars');
    if (!box) return;
    const grp = root.querySelector('.en-cgroup.active');
    if (!grp) return;
    const r1 = grp.getBoundingClientRect();
    const r2 = box.getBoundingClientRect();
    if (r1.top < r2.top) box.scrollTop -= (r2.top - r1.top) + 6;
    else if (r1.bottom > r2.bottom) box.scrollTop += (r1.bottom - r2.bottom) + 6;
  }
  let pickedDiffs = new Set(), diffAnchor = '', pickDoc = null, pickTable = '';
  let diffClip = null, diffAttr = null;
  const diffId = (name,diff) => JSON.stringify([name,diff]);
  function syncDiffSelection() {
    if(pickDoc===MW.S.doc && pickTable===MW.S.doc?.chars)return;
    pickedDiffs.clear(); diffAnchor=''; pickDoc=MW.S.doc; pickTable=pickDoc?.chars;
  }
  function pickDiff(name,index,e) {
    syncDiffSelection();
    const list=diffsOf(name), diff=list[index]||'default', key=diffId(name,diff);
    const add=e.ctrlKey||e.metaKey, start=list.findIndex(d=>diffId(name,d)===diffAnchor);
    if(!add)pickedDiffs.clear();
    if(e.shiftKey && start>=0){
      for(let n=Math.min(start,index);n<=Math.max(start,index);n++)pickedDiffs.add(diffId(name,list[n]));
    }else{
      if(add && pickedDiffs.has(key))pickedDiffs.delete(key);else pickedDiffs.add(key);
      diffAnchor=key;
    }
    S.selDiff={name,diff}; S.sel=animMediaOf(name,diff); render();
    rootEl().querySelector(`[data-diffcard="${index}"]`)?.focus({preventScroll:true});
  }
  function batchCharacters(name) {
    syncDiffSelection();
    MW.DiffBatch.open(name,pickedDiffs,S.media,()=>{pickedDiffs.clear();diffAnchor='';render();});
  }
  function selectedDiffList(name) {
    syncDiffSelection();
    const list = diffsOf(name);
    const picked = list.filter((d) => pickedDiffs.has(diffId(name, d)));
    if (picked.length) return picked;
    const cur = S.selDiff && S.selDiff.name === name ? S.selDiff.diff : (list[0] || 'default');
    return cur ? [cur] : [];
  }
  function diffRowOf(name, diff) {
    return charsRows().find((x) => x.Name === name && (x.Subtype || 'default') === diff) || null;
  }
  function copyDiffRows(name) {
    const list = selectedDiffList(name);
    if (!list.length) return;
    const head = charTableHead();
    const rows = list.map((d) => {
      const r = diffRowOf(name, d) || {};
      const cells = {};
      head.forEach((h) => { cells[h] = r[h] == null ? '' : r[h]; });
      return { diff: d, cells, portrait: portraitOf(name, d) || '' };
    });
    diffClip = { name, rows };
    diffAttr = {};
    head.forEach((h) => { if (h !== 'Name' && h !== 'Subtype') diffAttr[h] = rows[0].cells[h] == null ? '' : rows[0].cells[h]; });
    MW.toast(`已复制 ${rows.length} 个角色差分`, 'ok', 1500);
  }
  function pasteDiffRows(name, anchorDiff, ahead = false) {
    if (!diffClip || !diffClip.rows || !diffClip.rows.length) return MW.toast('没有可粘贴的角色差分', 'warn');
    const lines = charTableLines();
    const head = ensureCharHead(lines);
    const ni = Math.max(0, head.indexOf('Name')), si = Math.max(0, head.indexOf('Subtype'));
    const used = new Set(diffsOf(name));
    const copies = diffClip.rows.map((row) => {
      const base = String(row.diff || '新差分');
      let sub = base;
      while (used.has(sub)) sub = `${sub}_cp`;
      used.add(sub);
      const cells = head.map((h) => {
        if (h === 'Name') return name;
        if (h === 'Subtype') return sub;
        const v = row.cells && row.cells[h];
        if (v != null && v !== '') return String(v);
        return h === 'Animation' || h === 'Bubble' || h === 'Voice' ? 'NA' : (h === 'SpeechRate' || h === 'PitchRate' ? '0' : 'init');
      });
      return { sub, row: cells.join('\t'), portrait: row.portrait || '' };
    });
    let at = lines.length;
    if (anchorDiff) {
      const idx = lines.findIndex((l, i) => {
        if (i === 0) return false;
        const c = l.split('\t');
        return (c[ni] || '') === name && (c[si] || 'default') === anchorDiff;
      });
      if (idx >= 0) at = ahead ? idx : idx + 1;
    }
    if (MW.mark) MW.mark('粘贴角色差分');
    lines.splice(at, 0, ...copies.map((c) => c.row));
    commitChars(lines);
    copies.forEach((c) => {
      if (!c.portrait) return;
      if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
      MW.S.doc.portraits[name][c.sub] = c.portrait;
    });
    syncDiffSelection(); pickedDiffs.clear(); diffAnchor = '';
    const first = copies[0];
    S.selDiff = { name, diff: first.sub };
    S.sel = animMediaOf(name, first.sub);
    render();
    MW.toast(`已粘贴 ${copies.length} 个角色差分${ahead ? '（上方）' : ''}`, 'ok', 1500);
  }
  function pasteDiffAttrs(name, targets) {
    if (!diffAttr) return MW.toast('没有可粘贴的属性（先复制一个角色差分）', 'warn');
    const list = (targets && targets.length ? targets : selectedDiffList(name));
    if (!list.length) return;
    const lines = charTableLines();
    const head = ensureCharHead(lines);
    const ni = Math.max(0, head.indexOf('Name')), si = Math.max(0, head.indexOf('Subtype'));
    let changed = 0;
    for (const d of list) {
      const idx = lines.findIndex((l, i) => {
        if (i === 0) return false;
        const c = l.split('\t');
        return (c[ni] || '') === name && (c[si] || 'default') === d;
      });
      if (idx < 0) continue;
      const cells = lines[idx].split('\t');
      while (cells.length < head.length) cells.push('');
      head.forEach((h, ci) => {
        if (h === 'Name' || h === 'Subtype') return;
        if (Object.prototype.hasOwnProperty.call(diffAttr, h)) cells[ci] = diffAttr[h];
      });
      lines[idx] = cells.join('\t');
      changed++;
    }
    if (!changed) return;
    if (MW.mark) MW.mark('粘贴差分属性');
    commitChars(lines);
    render();
    MW.toast(`已粘贴属性到 ${changed} 个角色差分`, 'ok', 1500);
  }
  async function deleteDiffs(name, targets) {
    let diffs = (targets && targets.length ? targets : selectedDiffList(name)).slice();
    if (diffs.includes('default')) {
      MW.toast('无法删除default差分！', 'warn');
      diffs = diffs.filter((d) => d !== 'default');
    }
    if (!diffs.length) return;
    const leftCount = diffsOf(name).length - diffs.length;
    const msg = diffs.length === 1 ? `删除角色差分「${name}.${diffs[0]}」？` : `删除 ${diffs.length} 个角色差分（${diffs.join('、')}）？`;
    if (!await MW.native.confirm(msg + (leftCount <= 0 ? '\n这是该角色最后一个差分，删除后角色会一起消失。' : ''), '删除角色差分')) return;
    let ok = 0;
    for (const d of diffs) if (deleteCharOrDiff(name, d, false)) ok++;
    if (!ok) return;
    syncDiffSelection(); pickedDiffs.clear(); diffAnchor = '';
    const left = diffsOf(name);
    S.selDiff = left.length ? { name, diff: left[0] } : null;
    S.sel = left.length ? animMediaOf(name, left[0]) : null;
    render();
    MW.toast(`已删除 ${ok} 个角色差分`, 'ok', 1600);
  }
  function sortDiffs(name, by) {
    const rows = charsRows().filter((r) => r.Name === name);
    if (rows.length < 2) return;
    const fieldOf = (r) => {
      if (by === 'Animation' || by === 'Bubble' || by === 'Voice') return String(r[by] || '');
      return String(r.Subtype || '');
    };
    const sorted = rows.slice().sort((a, b) => fieldOf(a).localeCompare(fieldOf(b), 'zh-Hans-CN'));
    const lines = charTableLines();
    const head = lines[0].split('\t').map((h) => h.trim());
    const ni = Math.max(0, head.indexOf('Name'));
    const si = Math.max(0, head.indexOf('Subtype'));
    const positions = [];
    const bySub = new Map();
    lines.slice(1).forEach((l, i) => {
      const c = l.split('\t');
      if ((c[ni] || '') === name) {
        positions.push(i + 1);
        bySub.set(c[si] || 'default', l);
      }
    });
    const ordered = sorted.map((r) => bySub.get(r.Subtype || 'default')).filter(Boolean);
    if (ordered.length !== positions.length) return;
    positions.forEach((pos, k) => { lines[pos] = ordered[k]; });
    if (MW.mark) MW.mark('角色差分排序');
    commitChars(lines);
    render();
    const label = { name: '名称', Animation: '立绘', Bubble: '气泡', Voice: '语音' }[by] || '名称';
    MW.toast(`已按${label}排序`, 'ok', 1500);
  }
  function openDiffMenu(e, name, diff) {
    syncDiffSelection();
    const key = diffId(name, diff);
    if (!pickedDiffs.has(key)) {
      pickedDiffs.clear();
      pickedDiffs.add(key);
      diffAnchor = key;
    }
    S.selDiff = { name, diff };
    S.sel = animMediaOf(name, diff);
    render();
    const targets = selectedDiffList(name);
    const x = e.clientX, y = e.clientY;
    // 应用统一右键菜单（showContext），条目对齐回声工坊并保留本应用原有功能。
    const sortMenu = (sx, sy) => MW.showContext(sx, sy, [
      { label: '按名称', icon: 'filter', action: () => sortDiffs(name, 'name') },
      { label: '按立绘', icon: 'filter', action: () => sortDiffs(name, 'Animation') },
      { label: '按气泡', icon: 'filter', action: () => sortDiffs(name, 'Bubble') },
      { label: '按语音', icon: 'filter', action: () => sortDiffs(name, 'Voice') },
    ]);
    const menu = [
      { label: '插入该差分', icon: 'plus', action: () => doApplyDiff() },
      { label: '复制语法', icon: 'code', action: () => copyText(diffSyntax()) },
      { sep: true },
      { label: '全选', icon: 'list-checks', kbd: 'Ctrl+A', action: () => { syncDiffSelection(); for (const d of diffsOf(name)) pickedDiffs.add(diffId(name, d)); render(); } },
      { label: '删除', icon: 'trash', danger: true, kbd: 'Del', action: () => { void deleteDiffs(name, targets); } },
      { sep: true },
      { label: '复制', icon: 'copy', kbd: 'Ctrl+C', action: () => copyDiffRows(name) },
      { label: '粘贴', icon: 'note', kbd: 'Ctrl+V', disabled: !diffClip, action: () => pasteDiffRows(name, diff, false) },
      { label: '粘贴（上方）', icon: 'arrow-up', disabled: !diffClip, action: () => pasteDiffRows(name, diff, true) },
      { label: '粘贴属性', icon: 'copy', kbd: 'Alt+V', disabled: !diffAttr, action: () => pasteDiffAttrs(name, targets) },
      { sep: true },
      { label: '保存', icon: 'save', kbd: 'Ctrl+S', action: () => MW.saveProject() },
      { sep: true },
      { label: '排序', icon: 'filter', action: () => sortMenu(Math.min(x + 160, window.innerWidth - 230), y) },
      { sep: true },
      { label: '新增角色差分', icon: 'user', action: () => act('newDiff') },
      { label: '删除角色', icon: 'trash', danger: true, action: () => act('delChar') },
    ];
    MW.showContext(x, y, menu);
  }
  function charBody(t) {
    const diffs = diffsOf(t.name);
    const list = diffs.length ? diffs : ['default'];
    return `<div class="en-toolbar">
      <span class="en-crumb">角色 <b>${esc(t.name)}</b> · ${list.length} 个差分</span>
      <button class="en-swap" data-act="batchDiff">批量 / 排序</button>
      <button class="en-swap" data-act="allDiffs">跨角色总表${pickedDiffs.size?` · ${pickedDiffs.size}`:''}</button>
      <button class="en-swap" data-act="charPortrait" title="在专业模式里配置差分立绘">立绘映射</button>
    </div>
      <div class="en-grid-wrap">
        <div class="en-grid en-grid-diffs">
          ${list.map((d, i) => diffCardHTML(t.name, d, i)).join('')}
        </div>
      </div>`;
  }
  function diffCardHTML(name, diff, i) {
    const am = animMediaOf(name, diff);
    const rawSource = am?.args?.filepath || portraitOf(name, diff) || '';
    const p = displayImage(rawSource, { name, diff });
    const composite = spriteCompositeHTML(am, rawSource, 'loading="lazy" onerror="this.style.display=\'none\'"', { name, diff });
    const selected=pickedDiffs.has(diffId(name,diff));
    const sel = selected || (!pickedDiffs.size && S.selDiff?.name===name && S.selDiff.diff===diff) ? 'sel' : '';
    // 对齐回声工坊角色表：绿色标题条 + 立绘/气泡/语音信息行，左侧保留差分缩略图
    const anim = charField(name, diff, 'Animation') || 'NA';
    const bubble = charField(name, diff, 'Bubble') || 'NA';
    const voice = charField(name, diff, 'Voice') || 'NA';
    const rate = charField(name, diff, 'SpeechRate') || '0';
    const voiceShown = voice === 'NA' ? 'NA' : `${voice}|${rate}`;
    return `<button class="en-card en-diff-card ${sel}" data-diffcard="${i}" aria-pressed="${selected}" title="${esc(name)}.${esc(diff)} · Ctrl 加选 · Shift 连选 · Ctrl+A 全选本角色 · 右键打开功能菜单">${selected?'<span class="diff-tick">✓</span>':''}
      <div class="en-diff-thumb">${composite || (p ? MW.imgAttrs(p, '', 'loading="lazy" onerror="this.style.display=\'none\'"') : `<div class="ph">${icon('user')}</div>`)}</div>
      <div class="en-diff-main">
        <div class="head en-card-head en-diff-head"><span class="en-card-title">${esc(name)}.${esc(diff)}</span></div>
        <div class="en-diff-info">
          <div class="en-diff-row"><span class="en-diff-k">立绘：</span><span class="en-diff-v" title="${esc(anim)}">${esc(anim)}</span></div>
          <div class="en-diff-row"><span class="en-diff-k">气泡：</span><span class="en-diff-v" title="${esc(bubble)}">${esc(bubble)}</span></div>
          <div class="en-diff-row"><span class="en-diff-k">语音：</span><span class="en-diff-v" title="${esc(voiceShown)}">${esc(voiceShown)}</span></div>
        </div>
      </div>
    </button>`;
  }
  /** 官方语音选择器（对齐回声工坊 GUI_VoiceChooser）：Voice = Engine::speaker[:style:degree:roleplay] */
  function openVoiceChooser(name, subtype) {
    const cur = charField(name, subtype, 'Voice') || 'NA';
    const parts = cur === 'NA' ? ['Aliyun', ''] : (cur.indexOf('::') >= 0 ? cur.split('::') : ['Aliyun', cur]);
    const engine = ['Aliyun', 'Azure', 'Tencent', 'Beats', 'System'].includes(parts[0]) ? parts[0] : 'Aliyun';
    const rest = (parts[1] || '').split(':');
    let speaker = engine === 'System' ? cur.slice('System::'.length) : rest[0] || '';
    const style = rest[1] || 'general';
    const degree = rest[2] || '1.0';
    const roleplay = rest[3] || 'Default';
    const rate = parseInt(charField(name, subtype, 'SpeechRate'), 10) || 0;
    const pitch = parseInt(charField(name, subtype, 'PitchRate'), 10) || 0;
    const LIB = window.MW?.voiceLib || {};
    const SERVICES = [
      ['Aliyun', '阿里云'], ['Azure', '微软Azure'], ['Tencent', '腾讯云'],
      ['Beats', '节奏音'], ['System', '系统'],
    ];
    const voicesOf = (svc) => {
      const list = (LIB[svc] || []).slice();
      // 与 Echo 一致：中文优先，其次 multi，再其它；同组内保持原始顺序
      list.sort((a, b) => {
        const rank = (l) => l === 'zh' ? 1 : l === 'multi' ? 2 : 3;
        return rank(a.lang) - rank(b.lang);
      });
      return list;
    };
    const host = document.createElement('div');
    host.className = 'en-dlg en-vc-host';
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    // 系统声音（本机 speechSynthesis）
    const synth = window.speechSynthesis;
    const sysVoices = () => (synth?.getVoices?.() || []).map(v => ({ service:'System', voice:v.name, desc:v.name, lang:v.lang, styles:'', roles:'' }));
    const optsHTML = (list, chosen) => list.length
      ? list.map(v => `<option value="${esc(v.voice)}" ${v.voice === chosen ? 'selected' : ''}>${esc(v.desc)}</option>`).join('')
      : '<option value="">（暂无可用音源）</option>';
    const tabHTML = SERVICES.map(([svc, label]) => {
      const list = svc === 'System' ? sysVoices() : voicesOf(svc);
      const chosen = list.some(v => v.voice === speaker) ? speaker : (list[0]?.voice || '');
      const chosenVoice = list.find(v => v.voice === chosen) || {};
      const noRate = svc === 'Beats' || svc === 'System';   // 节奏音/系统禁用语速语调
      const noPitch = svc === 'System' || svc === 'Beats' || svc === 'Tencent';
      const rateVal = noRate ? 0 : rate, pitchVal = noPitch ? 0 : pitch;
      const styleList = [...new Set(['general', ...String(chosenVoice.styles || '').split(',').filter(Boolean)])];
      const roleList = [...new Set(['Default', ...String(chosenVoice.roles || '').split(',').filter(Boolean)])];
      const rawStyle = chosen === speaker ? style : 'general';
      const rawRole = chosen === speaker ? roleplay : 'Default';
      const azure = svc === 'Azure' ? `
        <div class="en-vc-row en-vc-split-row">
          <label class="en-vc-label">风格：</label>
          <select class="select en-vc-ctrl en-vc-style" data-vc-style>${styleList.map(x => `<option value="${esc(x)}" ${x === rawStyle ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
          <label class="en-vc-label en-vc-inline-label">强度：</label>
          <input class="input en-vc-num" type="number" step="0.1" min="0.1" max="2" data-vc-degree value="${esc(degree)}">
        </div>
        <div class="en-vc-row">
          <label class="en-vc-label">扮演：</label>
          <select class="select en-vc-ctrl" data-vc-role>${roleList.map(x => `<option value="${esc(x)}" ${x === rawRole ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
          <span class="en-vc-key" data-vc-role-key></span>
        </div>` : '';
      return `<div class="en-vc-tab" data-vc-tab="${svc}" ${svc === engine ? '' : 'hidden'}>
        <div class="en-vc-row en-vc-voice-row">
          <label class="en-vc-label">音源名：</label>
          <select class="select en-vc-ctrl" data-vc-voice>${optsHTML(list, chosen)}</select>
          <span class="en-vc-key" data-vc-key>${esc(chosen)}</span>
        </div>
        ${azure}
        <div class="en-vc-row">
          <label class="en-vc-label">语速：</label>
          <input class="en-vc-range" type="range" min="-500" max="500" step="10" value="${rateVal}" data-vc-rate ${noRate?'disabled':''}>
          <input class="input en-vc-num" type="number" min="-500" max="500" step="10" value="${rateVal}" data-vc-rate-num ${noRate?'disabled':''}>
        </div>
        <div class="en-vc-row">
          <label class="en-vc-label">语调：</label>
          <input class="en-vc-range" type="range" min="-500" max="500" step="10" value="${pitchVal}" data-vc-pitch ${noPitch?'disabled':''}>
          <input class="input en-vc-num" type="number" min="-500" max="500" step="10" value="${pitchVal}" data-vc-pitch-num ${noPitch?'disabled':''}>
        </div>
      </div>`;
    }).join('');
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg en-vc-dlg" role="dialog" aria-modal="true" aria-label="选择音源">
        <div class="en-vc-head">
          <div class="en-vc-title"><b>选择音源</b><span class="en-vc-sub">${esc(name)} · ${esc(subtype)}</span></div>
          <button type="button" class="en-vc-close" data-close="1" aria-label="关闭">×</button>
        </div>
        <div class="en-vc-body">
          <div class="en-vc-tabs" role="tablist" aria-label="音源服务">${SERVICES.map(([svc, label]) => `<button type="button" role="tab" data-vc-svc="${svc}" aria-selected="${svc === engine ? 'true' : 'false'}" class="${svc === engine ? 'on' : ''}">${label}</button>`).join('')}</div>
          <div class="en-vc-panel">${tabHTML}</div>
          <fieldset class="en-vc-preview"><legend>测试文本</legend><textarea class="input" data-vc-sample rows="5" placeholder="在这里输入你想要合成的文本！">在这里输入你想要合成的文本！</textarea></fieldset>
          <div class="en-vc-notice" data-vc-notice role="status"></div>
        </div>
        <div class="en-vc-foot"><button type="button" data-vc-ok class="primary">确定</button><button type="button" data-vc-play>试听</button><button type="button" data-vc-save>保存</button><button type="button" data-vc-copy>复制</button></div>
      </div>`;
    document.body.appendChild(host);
    const notice = host.querySelector('[data-vc-notice]');
    let played = false, svc = engine;
    const tab = (s) => host.querySelector(`[data-vc-tab="${s}"]`);
    const sel = (s) => tab(s)?.querySelector('[data-vc-voice]');
    const key = (s) => tab(s)?.querySelector('[data-vc-key]');
    const fillAzure = (voiceId, preferStyle, preferRole) => {
      const t = tab('Azure'); if (!t) return;
      const v = voicesOf('Azure').find(x => x.voice === voiceId);
      const st = t.querySelector('[data-vc-style]'), ro = t.querySelector('[data-vc-role]');
      if (!st || !ro) return;
      const styleList = [...new Set(['general', ...String(v?.styles || '').split(',').filter(Boolean)])];
      const roleList = [...new Set(['Default', ...String(v?.roles || '').split(',').filter(Boolean)])];
      const curStyle = styleList.includes(preferStyle) ? preferStyle : (styleList.includes(st.value) ? st.value : 'general');
      const curRole = roleList.includes(preferRole) ? preferRole : (roleList.includes(ro.value) ? ro.value : 'Default');
      st.innerHTML = styleList.map(x => `<option value="${esc(x)}" ${x === curStyle ? 'selected' : ''}>${esc(x)}</option>`).join('');
      ro.innerHTML = roleList.map(x => `<option value="${esc(x)}" ${x === curRole ? 'selected' : ''}>${esc(x)}</option>`).join('');
    };
    const clickSvc = (s) => {
      svc = s;
      host.querySelectorAll('[data-vc-svc]').forEach(b => { const on = b.dataset.vcSvc === s; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
      host.querySelectorAll('[data-vc-tab]').forEach(p => { p.hidden = p.dataset.vcTab !== s; });
      const cur = sel(s)?.value || '';
      if (key(s)) key(s).textContent = cur;
      notice.textContent = s === 'System' ? '系统音源：试听使用本机语音，不连接外部配音服务。'
        : s === 'Beats' ? '节奏音：使用内置节奏音或音效名；语速、语调固定。'
        : '当前引擎保存音源与参数；试听使用本机系统语音，不连接外部配音服务。';
    };
    host.querySelectorAll('[data-vc-svc]').forEach(b => b.onclick = () => clickSvc(b.dataset.vcSvc));
    // 音源下拉 → 显示 key + 刷新 Azure 风格/扮演
    host.querySelectorAll('[data-vc-voice]').forEach(s => s.onchange = () => {
      const s0 = s.closest('[data-vc-tab]').dataset.vcTab;
      if (key(s0)) key(s0).textContent = s.value;
      if (s0 === 'Azure') {
        const dg = tab('Azure')?.querySelector('[data-vc-degree]');
        if (dg) dg.value = '1.0';
        fillAzure(s.value, 'general', 'Default');
      }
    });
    // 滑块 ↔ 数字框同步
    [['rate','rate-num'], ['pitch','pitch-num']].forEach(([a, b]) => {
      host.querySelectorAll(`[data-vc-${a}]`).forEach(r => r.oninput = () => {
        const t = r.closest('[data-vc-tab]');
        const n = t.querySelector(`[data-vc-${b}]`); if (n) n.value = r.value;
      });
      host.querySelectorAll(`[data-vc-${b}]`).forEach(n => n.onchange = () => {
        const t = n.closest('[data-vc-tab]');
        const r = t.querySelector(`[data-vc-${a}]`); if (r) r.value = n.value;
      });
    });
    const build = () => {
      const v = sel(svc)?.value?.trim() || '';
      if (!v) return '';
      const rr = parseInt(tab(svc)?.querySelector('[data-vc-rate-num]')?.value, 10) || 0;
      const pp = parseInt(tab(svc)?.querySelector('[data-vc-pitch-num]')?.value, 10) || 0;
      // 写入角色表的 SpeechRate/PitchRate
      setCharCell(name, subtype, 'SpeechRate', String(rr));
      setCharCell(name, subtype, 'PitchRate', String(pp));
      if (svc === 'Azure') {
        const st = tab('Azure').querySelector('[data-vc-style]').value || 'general';
        const dg = tab('Azure').querySelector('[data-vc-degree]').value || '1.0';
        const rp = tab('Azure').querySelector('[data-vc-role]').value || 'Default';
        return `Azure::${v}:${st}:${dg}:${rp}`;
      }
      return `${svc}::${v}`;
    };
    const refreshSystem = () => {
      const s = tab('System'); if (!s) return;
      const list = sysVoices(), box = s.querySelector('[data-vc-voice]'); if (!list.length) return;
      const prev = box.value;
      const pick = list.some(v => v.voice === prev) ? prev : (list.some(v => v.voice === speaker) ? speaker : list[0].voice);
      box.innerHTML = optsHTML(list, pick);
      box.value = pick;
      if (key('System')) key('System').textContent = pick;
    };
    const onKey = (e) => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => {
      synth?.removeEventListener?.('voiceschanged', refreshSystem);
      document.removeEventListener('keydown', onKey, true);
      if (played) MW.Sound?.cancelSpeak?.();
      host.remove();
    };
    document.addEventListener('keydown', onKey, true);
    host.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
    synth?.addEventListener?.('voiceschanged', refreshSystem);
    clickSvc(engine);
    setTimeout(() => { if (host.isConnected) (sel(engine) || host.querySelector('[data-vc-ok]'))?.focus({ preventScroll: true }); }, 0);
    host.querySelector('[data-vc-ok]').onclick = () => {
      const v = build(); if (!v) return MW.toast('音源不能为空', 'warn');
      setCharCell(name, subtype, 'Voice', v); close(); render(); MW.toast('语音已写入角色表', 'ok', 1500);
    };
    host.querySelector('[data-vc-copy]').onclick = () => {
      const v = build() || cur;
      copyText([v, tab(svc)?.querySelector('[data-vc-rate-num]')?.value || 0, tab(svc)?.querySelector('[data-vc-pitch-num]')?.value || 0].join('\t'));
    };
    host.querySelector('[data-vc-play]').onclick = () => {
      const text = host.querySelector('[data-vc-sample]').value.trim();
      if (!text) return notice.textContent = '请先填写试听内容。';
      if (!MW.S.sound || !MW.S.volume) return notice.textContent = '请先打开声音并调高音量。';
      if (MW.S.playing) MW.pause();
      const local = svc === 'System', voice = local ? sel('System')?.value : '';
      played = !!MW.Sound.speak(text, name, parseInt(tab(svc)?.querySelector('[data-vc-rate-num]')?.value, 10) || 0, 0, local ? voice : '', true);
      notice.textContent = played ? '试听已提交 · ' + (local && voice ? voice : '系统默认语音') + '，不会写入剧本。' : '系统语音不可用，请检查本机语音设置。';
    };
    host.querySelector('[data-vc-save]').onclick = () => {
      const text = host.querySelector('[data-vc-sample]').value.trim();
      if (!text) return notice.textContent = '请先填写试听内容。';
      notice.textContent = '保存功能：请点「复制」取得音源参数，再粘贴到外部配音工具生成录音文件。';
    };
  }
  function validCharName(s) {
    return /^[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af .\-]*$/.test(String(s || '').trim());
  }
  async function renameChar(name) {
    const v = await MW.native.prompt('新的角色名（会同步更新台词与角色表引用）', name, '重命名角色');
    if (!v || v === name) return;
    if (!validCharName(v)) return MW.toast('名字只能用文字/数字/空格/下划线/连字符/点', 'warn');
    const lines = charTableLines();
    const head = lines[0].split('\t').map((h) => h.trim());
    const ni = head.indexOf('Name');
    lines.forEach((l, i) => {
      if (i === 0) return;
      const c = l.split('\t');
      if (c[ni] === name) { c[ni] = v; lines[i] = c.join('\t'); }
    });
    const doc = MW.S.doc;
    let nextRgl;
    try {
      const r = await MW.api.rename(doc, 'character', name, v);
      nextRgl = r.rgl;
    } catch (e) {
      return MW.toast('重命名角色失败（未做任何修改）：' + (e && e.message ? e.message : e), 'err', 3800);
    }
    if (MW.mark) MW.mark('重命名角色');
    commitChars(lines);
    doc.rgl = nextRgl;
    // portraits
    const p = doc.portraits || {};
    if (p[name]) { p[v] = p[name]; delete p[name]; }
    // 页签
    const tab = S.tabs.find((x) => x.id === 'char-' + name);
    if (tab) { tab.id = 'char-' + v; tab.name = v; S.active = tab.id; }
    if (S.selDiff && S.selDiff.name === name) S.selDiff.name = v;
    MW.S.ui.dirty = true;
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    render();
    MW.toast('角色已重命名，台词引用已同步', 'ok', 1800);
  }
  async function renameDiff(name, old) {
    if (old === 'default') return MW.toast('default 是初始立绘，不能重命名', 'warn');
    const v = await MW.native.prompt('新的差分名（会同步更新台词）', old, '重命名差分');
    if (!v || v === old) return;
    if (String(v).trim().toLowerCase() === 'default') return MW.toast('default 是初始立绘名，不能占用', 'warn');
    if (!validCharName(v)) return MW.toast('差分名只能用文字/数字/空格/下划线/连字符/点', 'warn');
    if (diffsOf(name).indexOf(v) >= 0) return MW.toast('这个差分名已存在', 'warn');
    const lines = charTableLines();
    const head = lines[0].split('\t').map((h) => h.trim());
    const ni = Math.max(0, head.indexOf('Name'));
    const si = head.indexOf('Subtype');
    lines.forEach((l, i) => {
      if (i === 0) return;
      const c = l.split('\t');
      if (c[ni] === name && (c[si] || 'default') === old) { c[si] = v; lines[i] = c.join('\t'); }
    });
    const doc = MW.S.doc;
    let nextRgl;
    try {
      const r = await MW.api.rename(doc, 'subtype', old, v, { charName: name });
      nextRgl = r.rgl;
    } catch (e) {
      return MW.toast('重命名差分失败（未做任何修改）：' + (e && e.message ? e.message : e), 'err', 3800);
    }
    if (MW.mark) MW.mark('重命名差分');
    commitChars(lines);
    doc.rgl = nextRgl;
    const p = doc.portraits || {};
    if (p[name] && p[name][old] != null) { p[name][v] = p[name][old]; delete p[name][old]; }
    if (S.selDiff && S.selDiff.name === name && S.selDiff.diff === old) S.selDiff.diff = v;
    MW.S.ui.dirty = true;
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    render();
    MW.toast('差分已重命名，台词引用已同步', 'ok', 1800);
  }

  function clearDiffPicks() {
    pickedDiffs.clear();
    diffAnchor = '';
  }
  function bindDiffCards(root) {
    root.querySelectorAll('[data-diffcard]').forEach((b) => {
      const i = Number(b.dataset.diffcard);
      b.onclick = e => pickDiff(activeTab().name,i,e);
      b.ondblclick = () => doApplyDiff();
      b.oncontextmenu = (e) => {
        e.preventDefault(); e.stopPropagation();
        const t = activeTab();
        if (!t || t.kind !== 'char') return;
        openDiffMenu(e, t.name, diffsOf(t.name)[i] || 'default');
      };
    });
  }
    return {
      charGroups, diffsOf, setCharMedia, portraitOf, animMediaOf, charsRows, charField, animNameOf, scrollCharToActive,
      pickedDiffs, diffId, syncDiffSelection, clearDiffPicks, pickDiff, batchCharacters, selectedDiffList, diffRowOf,
      copyDiffRows, pasteDiffRows, pasteDiffAttrs, deleteDiffs, sortDiffs, openDiffMenu, charBody, diffCardHTML,
      bindDiffCards, validCharName, renameChar, renameDiff, openVoiceChooser,
    };
  }

  MW.Features.EchoNormal.createCharPage = createCharPage;
})();
