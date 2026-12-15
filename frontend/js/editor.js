/* 摸工坊 · 剧本坞：段落视图 + 源码视图 */
(function () {
  'use strict';
  const MW = window.MW;
  const { $, $$, esc, clamp } = MW;

  let editing = null;
  let codeBaseline = null;
  let codeTouched = false;

  const ICO = {
    background: 'image', animation: 'user', bubble: 'bubble', music: 'music',
    set: 'settings', move: 'arrow-up', table: 'note', wait: 'clock', dice: 'dice',
    hitpoint: 'heart', clear: 'eraser', comment: 'note', raw: 'text',
    fx: 'wand', camera: 'camera', weather: 'weather', prop: 'wand', title: 'text',
  };

  function init() {
    new ResizeObserver(() => {
      if(page && MW.S.mode==='pro' && !editing && page.list.clientWidth){page.lo=page.hi=-1;drawPage();}
    }).observe($('#scriptList'));
    $('#scriptList').addEventListener('scroll',()=>{
      if(!scrollRAF)scrollRAF=requestAnimationFrame(()=>{scrollRAF=0;drawPage();});
    },{passive:true});
    $('#scriptList').addEventListener('click', onListClick);
    $('#scriptList').addEventListener('dblclick', onListDblClick);
    $('#scriptList').addEventListener('contextmenu', onListContext);
    $('#scriptSearch').addEventListener('input', (e) => { MW.S.ui.search = e.target.value; render({ soft: false }); });
    $('#filterToggle').addEventListener('click', () => {
      MW.S.ui.filterIssues = !MW.S.ui.filterIssues;
      $('#filterToggle').classList.toggle('active', MW.S.ui.filterIssues);
      render({ soft: false });
    });
    $('#addLineBtn').addEventListener('click', openInsertMenu);
    $('#addFxBtn').addEventListener('click', () => MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(MW.S.selection.line) : MW.Dialogs.openFxPalette(MW.S.selection.line));
    $('#findBtn').addEventListener('click', () => {
      const w = $('#scriptSearchWrap');
      w.hidden = !w.hidden;
      if (!w.hidden) $('#scriptSearch').focus();
    });
    $$('.dock-tab').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.dock)));
    $('#codeInput').addEventListener('input', onCodeInput);
    $('#codeInput').addEventListener('compositionend', onCodeInput);
    $('#codeInput').addEventListener('scroll', syncCodeScroll);
    $('#codeInput').addEventListener('focus', () => { codeBaseline = MW.historyDoc(); codeTouched = false; });
    $('#codeInput').addEventListener('blur', commitCodeBaseline);
    $('#codeInput').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const ta = $('#codeInput');
      const rect = ta.getBoundingClientRect();
      const cs = getComputedStyle(ta);
      const padTop = parseFloat(cs.paddingTop) || 12;
      const lh = parseFloat(cs.lineHeight) || 20;
      const total = ta.value.split('\n').length;
      const line = clamp(Math.floor((e.clientY - rect.top + ta.scrollTop - padTop) / lh) + 1, 1, total);
      MW.selectLine(line, { seek: true });
      MW.Stage.showLinePreview?.(line, { x: e.clientX + 12, y: e.clientY + 12, pinned: true });
    });
    for(const ev of ['compiled','doc'])MW.on(ev,()=>render({soft:false}));
    MW.on('selection', () => {
      if (!editing && MW.S.mode==='pro') {
        drawPage(MW.S.selection.line);markSelected();
        const el = $(`#scriptList .srow[data-line="${MW.S.selection.line}"]`);
        if (el) {
          const r = el.getBoundingClientRect(), lr = $('#scriptList').getBoundingClientRect();
          if (r.top < lr.top + 4 || r.bottom > lr.bottom - 4) el.scrollIntoView({ block: 'nearest' });
        }
      }
    });
    MW.on('command-language', () => {
      if (MW.S.ui.dock==='code' && MW.S.doc) MW.CommandZh.switchInput($('#codeInput'), MW.S.doc.rgl);
      render({soft:false});
    });
    MW.on('mode', () => render({soft:false,jump:MW.S.selection.line}));
    render({ soft: false });
  }

  function setMode(mode) {
    MW.S.ui.dock = mode;
    $$('.dock-tab').forEach((b) => b.classList.toggle('active', b.dataset.dock === mode));
    $('#scriptView').hidden = mode !== 'script';
    $('#codeView').hidden = mode !== 'code';
    if (mode === 'code') renderCode();
    else render({ soft: false });
    MW.Stage.resize();
  }

  /* ---------------- 段落视图 ---------------- */
  // 提词板上只挂可视行附近的卡片。保留完整行号和筛选结果，快速滚动、跨模式跳行都能定位原文。
  let page, scrollRAF=0;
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
  function drawPage(jumpLine=0) {
    if (!page || editing || MW.S.mode!=='pro' || MW.S.ui.dock==='code') return;
    const {list,rows,sums}=page, n=rows.length;
    const jump=jumpLine ? rows.findIndex(row=>row.line===jumpLine) : -1;
    if (jump>=page.lo && jump<page.hi) return;
    const top=list.scrollTop, height=list.clientHeight, bottom=top+height;
    const pinEnd=jump<0 && top>0 && bottom>=list.scrollHeight-2;
    const current=jump>=0 ? jump : rowAt(sums,top);
    const visibleEnd=rowAt(sums,bottom);
    if (jump<0 && page.lo>=0 && (current>=page.lo+5||!page.lo) && (visibleEnd<page.hi-5||page.hi===n)) return;
    const chunk=Math.max(16,Math.ceil(height/26));
    const lo=n>100?clamp(current-chunk,0,Math.max(0,n-3*chunk)):0, hi=n>100?Math.min(n,lo+3*chunk):n;
    page.lo=lo; page.hi=hi;
    const center=rows.slice(lo,hi).map(row=>row.html).join('');
    if (!n) { list.innerHTML='<div class="empty"><strong>没有匹配的行</strong>换个关键词，或关掉「只看问题」</div>'; return; }
    if (center!==page.html) {
      const pad='<div data-pad aria-hidden="true"></div>';
      list.innerHTML=pad+center+pad;
      page.html=center;
    }
    const cards=list.querySelectorAll('.srow');
    cards.forEach((el,i)=>{const h=el.getBoundingClientRect().height;if(h>0)rows[lo+i].height=h;});
    page.sums=offsets(rows);
    list.firstElementChild.style.height=page.sums[lo]+'px';
    list.lastElementChild.style.height=(page.sums[n]-page.sums[hi])+'px';
    if (jump>=0) {
      if (page.sums[jump]<top||page.sums[jump+1]>bottom) list.scrollTop=Math.max(0,page.sums[jump]-height*.35);
    } else if (pinEnd) list.scrollTop=list.scrollHeight;
    else list.scrollTop=page.sums[current]+(top-sums[current]);
    markSelected();
  }
  function render(opts = {}) {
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
      const parsed = MW.parseLine(raw);
      const diag = MW.diagFor(line);
      if (!diagSoft(diag) && onlyIssues) return;
      if (q) {
        const hay = (raw + ' ' + MW.CommandZh.chinese(raw) + ' ' + (parsed.text || '') + ' ' + (parsed.title || '')).toLowerCase();
        if (!hay.includes(q)) return;
      }
      const height=parsed.type==='dialog'?64:parsed.type==='blank'?28:parsed.chapter?42:36;
      rows.push({line,height,html:rowHTML(line,raw,parsed,diag)});
    });
    const same=page&&page.list===list&&page.q===q&&page.onlyIssues===onlyIssues&&page.doc===MW.S.doc;
    if(same)rows.forEach((row,i)=>{const old=page.rows[i];if(old?.html===row.html)row.height=old.height;});
    page={list,rows,q,onlyIssues,doc:MW.S.doc,sums:offsets(rows),lo:-1,hi:-1,html:same?page.html:null};
    if(!same)list.scrollTop=0;
    drawPage(opts.jump||(!same&&!q&&!onlyIssues?MW.S.selection.line:0));
    const c = $('#scriptCount');
    if (c) {
      const st = MW.S.summary ? MW.S.summary.stats : null;
      c.textContent = st ? `${st.lines} 行 · ${st.dialogueCount} 句台词 · ${MW.fmtTime(st.totalFrames, MW.S.tl ? MW.S.tl.fps : 30)}` : `${rawLines.length} 行`;
    }
    markSelected();

  }

  function diagSoft(d) { return !!(d.errors.length || d.warnings.length); }

  function rowHTML(line, raw, parsed, diag) {
    const ov = MW.getOv(line);
    const seg = MW.stmtOfLine(line) || MW.segmentOfLine(line);
    const hasErr = diag.errors.length > 0, hasWarn = diag.warnings.length > 0;
    const cls = ['srow', parsed.type === 'dialog' ? 'dialog-row' : '', hasErr ? 'has-error' : hasWarn ? 'has-warn' : '', ov.hidden ? 'dimmed' : ''].filter(Boolean).join(' ');
    const diagHTML = [...diag.errors.map((e) => diagRow(e, line, parsed, true)), ...diag.warnings.map((e) => diagRow(e, line, parsed, false))].join('');
    if (parsed.type === 'blank') {
      return `<div class="${cls} blank" data-line="${line}"><div class="srow-gutter">${line}</div><div class="srow-rail"></div><div></div><div></div><div></div></div>`;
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
    if (parsed.type === 'comment') {
      return `<div class="${cls} cmd" data-line="${line}">
        <div class="srow-gutter">${line}</div>
        <div class="srow-rail"></div>
        <div class="cmd-icon"><svg><use href="#i-note"/></svg></div>
        <div class="srow-main"><div class="cmd-line"><span class="cmd-arg">${esc(parsed.text)}</span></div>${diagHTML}</div>
        <div class="srow-actions">${rowActions(line)}</div>
      </div>`;
    }
    if (parsed.type === 'dialog') return dialogRow(line, raw, parsed, diag, ov, seg, cls, diagHTML);
    return commandRow(line, raw, parsed, diag, ov, cls, diagHTML, seg);
  }

  function rowActions(line) {
    return `<button class="icon-btn" data-act="up" data-line="${line}" title="上移"><svg><use href="#i-arrow-up"/></svg></button>
      <button class="icon-btn" data-act="down" data-line="${line}" title="下移"><svg><use href="#i-arrow-down"/></svg></button>
      <button class="icon-btn" data-act="more" data-line="${line}" title="更多"><svg><use href="#i-more"/></svg></button>`;
  }

  function dialogRow(line, raw, p, diag, ov, seg, cls, diagHTML) {
    const first = p.speakers[0] || { name: '旁白', subtype: 'default' };
    const ch = MW.charInfo(first.name, first.subtype);
    const portrait = ch && ch.portraitPath;
    const color = ch ? ch.color : 'var(--kind-narration)';
    const time = seg ? `${MW.fmtTime(seg.start, MW.S.tl.fps)} · ${(seg.frames / (MW.S.tl.fps || 30)).toFixed(1)}s` : '';
    const tags = [];
    if (p.method) tags.push(`<span class="tag">${esc(MW.CommandZh.method(p.method))}</span>`);
    if (p.effect) tags.push(`<span class="tag">${esc(MW.CommandZh.method(p.effect))}</span>`);
    if (p.sounds.length) tags.push(`<span class="tag">🔊 ${esc(p.sounds.length)}</span>`);
    if (ov.duration) tags.push(`<span class="tag">时长 ${(ov.duration / (MW.S.tl.fps || 30)).toFixed(1)}s</span>`);
    if (ov.hidden) tags.push(`<span class="tag">已隐藏</span>`);
    const others = p.speakers.slice(1).map((s) => esc(s.name)).join('、');
    const avatar = portrait
      ? `<div class="av"><img src="${esc(portrait)}" alt="" loading="lazy" decoding="async"></div>`
      : `<div class="av"><span class="ph">${esc(first.name.slice(0, 1))}</span></div>`;
    return `<div class="${cls}" data-line="${line}" style="--rail:${color}">
      <div class="srow-gutter">${line}</div>
      <div class="srow-rail"></div>
      <div class="srow-avatar">${avatar}</div>
      <div class="srow-main">
        <div class="srow-top">
          <span class="speaker" style="--sp:${color}">${esc(first.name)}<span class="sub">${first.subtype && first.subtype !== 'default' ? esc(first.subtype) : ''}</span></span>
          ${others ? `<span class="sub">+ ${others}</span>` : ''}
          <span class="meta">${tags.join('')}<span>${time}</span></span>
        </div>
        <div class="srow-text" data-edit="${line}">${MW.richHTML(p.text).replace(/\^/g, '<br>')}</div>
        ${diagHTML}
      </div>
      <div class="srow-actions">${rowActions(line)}</div>
    </div>`;
  }

  function commandRow(line, raw, p, diag, ov, cls, diagHTML, seg) {
    let name = '', arg = '', icon = ICO[p.type] || 'settings';
    if (p.type === 'place') {
      name = p.what === 'background' ? '切换背景' : p.what === 'animation' ? '放置立绘' : '放置气泡';
      arg = p.target; icon = ICO[p.what];
    } else if (p.type === 'command') {
      const map = { set: '设置', move: '移动', table: '表格', BGM: '音乐', bgm: '音乐', clear: '清除', wait: '等待' };
      name = map[p.cmd] || MW.CommandZh.tag(p.cmd);
      const body = p.cmd==='compose'?p.body.split('|',1)[0]:MW.CommandZh.body(p.cmd,p.body,p.target);
      arg = p.target ? `${MW.CommandZh.target(p.cmd,p.target)} = ${body}` : body;
      icon = ICO[p.cmd] || 'settings';
    } else if (p.type === 'fx') {
      const map = { fx: '特效', camera: '镜头', weather: '天气', prop: '道具', title: '标题' };
      name = map[p.kind] || p.kind; arg = MW.CommandZh.body(p.kind,p.body); icon = ICO[p.kind] || 'wand';
    } else if (p.type === 'dice') { name = '骰子检定'; arg = p.body.replace(/[()]/g, ' ').trim(); icon = 'dice'; }
    else if (p.type === 'hitpoint') { name = '血量变化'; arg = p.body; icon = 'heart'; }
    else if (p.type === 'raw') { name = '未识别'; arg = p.text; icon = 'warning'; }
    const time = seg ? MW.fmtTime(seg.start, MW.S.tl.fps) : '';
    return `<div class="${cls} cmd" data-line="${line}">
      <div class="srow-gutter">${line}</div>
      <div class="srow-rail"></div>
      <div class="cmd-icon"><svg><use href="#i-${icon}"/></svg></div>
      <div class="srow-main">
        <div class="cmd-line">
          <span class="cmd-name">${esc(name)}</span>
          <span class="cmd-arg">${esc(arg)}</span>
          ${p.method ? `<span class="tag">${esc(MW.CommandZh.method(p.method))}</span>` : ''}
          ${ov.hidden ? '<span class="tag">已隐藏</span>' : ''}
          <span class="meta cmd-time">${time}</span>
        </div>
        ${diagHTML}
      </div>
      <div class="srow-actions">${rowActions(line)}</div>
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
    const ta = document.createElement('textarea');
    ta.className = 'inline-edit textarea';
    ta.value = parts.text;
    ta.style.cssText = 'width:100%;min-height:52px;resize:vertical;';
    ta.title = 'Enter 保存，Esc 取消，Shift+Enter 换行（写入 ^）';
    el.replaceWith(ta);
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    const done = (save) => {
      if (!editing) return;
      const v = ta.value.replace(/\n/g, '^');
      editing = null; if(page)page.html=null;
      if (save && v !== parts.text) {
        MW.setLineText(line, v, { label: '改台词' });
        if (MW.markSimpleDone) MW.markSimpleDone('line');
      }
      render({ soft: false });
    };
    ta.addEventListener('keydown', (e) => {
      if(e.isComposing||e.keyCode===229)return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); done(false); }
      else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); ta.setRangeText('\n',ta.selectionStart,ta.selectionEnd,'end'); }
    });
    ta.addEventListener('blur', () => done(true));
    ta.addEventListener('click', (e) => e.stopPropagation());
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

  function openRowMenu(anchor, line) {
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
    const idx = line || MW.S.selection.line || 0;
    MW.showContext(r.left, r.bottom || r.top, [
      { label: '预览当帧画面', icon: 'eye', action: () => MW.Stage.showLinePreview?.(idx, { x: r.left + 14, y: (r.bottom || r.top) + 6, pinned: true }) },
      { sep: true },
      { label: '在下方插入台词', icon: 'bubble', action: () => MW.insertLine(idx, '[崔允.冷淡]:新台词', '插入台词') },
      { label: '插入背景切换', icon: 'image', action: () => MW.insertLine(idx, '<background>:bg_study', '插入背景') },
      { label: '给这行加效果', icon: 'wand', action: () => (MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(idx) : MW.Dialogs.openFxPalette(idx)) },
      { sep: true },
      { label: '复制这行', icon: 'copy', action: () => MW.duplicateLine(idx) },
      { label: '上移', icon: 'arrow-up', action: () => MW.moveLine(idx, -1) },
      { label: '下移', icon: 'arrow-down', action: () => MW.moveLine(idx, 1) },
      { sep: true },
      { label: '删除这行', icon: 'trash', danger: true, action: () => MW.deleteLine(idx) },
    ]);
  }

  function openInsertMenu() {
    const line = MW.S.selection.line || 0;
    const at = line || MW.S.doc.rgl.split('\n').length;
    MW.showContext(window.innerWidth / 2 - 110, 180, [
      { label: '台词', icon: 'bubble', action: () => MW.insertLine(at, '[崔允.冷淡]:新台词', '插入台词') },
      { label: '旁白', icon: 'text', action: () => MW.insertLine(at, '[旁白]:新旁白', '插入旁白') },
      { label: '背景切换', icon: 'image', action: () => MW.insertLine(at, '<background>:bg_study', '插入背景') },
      { label: '天气', icon: 'weather', action: () => MW.insertLine(at, '<weather>:rain=heavy', '插入天气') },
      { label: '镜头', icon: 'camera', action: () => MW.insertLine(at, '<camera>:push=1.12', '插入镜头') },
      { label: '效果', icon: 'wand', action: () => MW.insertLine(at, '<fx>:vignette=0.45', '插入效果') },
      { label: '等待', icon: 'clock', action: () => MW.insertLine(at, '<wait>:30', '插入等待') },
      { label: '骰子', icon: 'dice', action: () => MW.insertLine(at, '<dice>:(侦查,100,45,17)', '插入骰子') },
      { label: '血量', icon: 'heart', action: () => MW.insertLine(at, '<hitpoint>:(角色,12,11,7)', '插入血量') },
      { label: '新章节', icon: 'book', action: () => MW.insertLine(at, '#s 新章节\n<title>:新章节|90', '插入章节') },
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
    if (document.activeElement !== ta) MW.CommandZh.load(ta,MW.S.doc.rgl);
    paintCode();
    syncCodeScroll();
  }

  function onCodeInput(e) {
    if (e.isComposing) { paintCode(); return; }
    if (!MW.S.doc) return;
    if (!codeTouched) { codeTouched = true; }
    MW.commitSource($('#codeInput'));
    MW.S.ui.dirty = true;
    paintCode();
    MW.scheduleCompile(260);
  }

  function commitCodeBaseline() {
    if (!codeTouched || codeBaseline == null) { codeBaseline = null; return; }
    const old = codeBaseline;
    if (old.rgl !== MW.S.doc.rgl) {
      MW.S.undo.push({ doc: old, time: MW.S.time, sel: MW.S.selection.line, label: '编辑源码', at: Date.now() });
      MW.S.redo.length = 0;
      MW.emit('history');
      MW.toast('源码已更新（撤销可回退）');
    }
    codeBaseline = null;
    codeTouched = false;
  }

  function paintCode() {
    const ta = $('#codeInput');
    if (!ta) return;
    const lines = ta.value.split('\n');
    const dmap = new Map();
    (MW.S.diags.errors || []).forEach((e) => { if (e.line) { const a = dmap.get(e.line) || { e: 0, w: 0 }; a.e++; dmap.set(e.line, a); } });
    (MW.S.diags.warnings || []).forEach((e) => { if (e.line) { const a = dmap.get(e.line) || { e: 0, w: 0 }; a.w++; dmap.set(e.line, a); } });
    let html = '', gutter = '';
    lines.forEach((line, i) => {
      const n = i + 1;
      const d = dmap.get(n);
      const cls = d && d.e ? 'errline' : d && d.w ? 'warnline' : '';
      html += `<span class="${cls}">${tokenize(line)}</span>\n`;
      gutter += `<div class="ln ${d && d.e ? 'err' : d && d.w ? 'warn' : ''}">${n}</div>`;
    });
    $('#codeHighlight').innerHTML = html;
    $('#codeGutter').innerHTML = gutter;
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
  }

  function markSelected() {
    const line = MW.S.selection.line;
    $$('#scriptList .srow').forEach((el) => el.classList.toggle('selected', Number(el.dataset.line) === line));
  }

  MW.Editor = {
    init, render, setMode,
    scrollToLine: (line) => {
      drawPage(line);
      const el = $(`#scriptList .srow[data-line="${line}"]`);
      if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
    get mode() { return MW.S.ui.dock; },
  };
})();