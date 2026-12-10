/* 摸工坊 · 启动与外壳交互 */
(function () {
  'use strict';
  const MW = window.MW;
  const { $, $$, clamp, esc, fmtTime } = MW;

  let lastLine = -1;
  let errors = [];
  window.addEventListener('error', (e) => { errors.push(e.message || String(e.error)); });
  window.addEventListener('unhandledrejection', (e) => { errors.push(String(e.reason && e.reason.message || e.reason)); });

  async function boot() {
    setupShell();
    // 浏览器/WebView2 禁止无手势自动播放音频：首次任意点击/按键时解锁 AudioContext。
    // 这样默认开声后，用户第一次交互即可听到 BGM / 语音 / 音效。
    const unlockAudio = () => {
      if (MW.Sound) { MW.Sound.unlock(); MW.Sound.setVolume(MW.S.volume); }
      window.removeEventListener('pointerdown', unlockAudio, true);
      window.removeEventListener('keydown', unlockAudio, true);
    };
    window.addEventListener('pointerdown', unlockAudio, true);
    window.addEventListener('keydown', unlockAudio, true);
    MW.Stage.init();
    MW.Editor.init();
    MW.Timeline.init();
    MW.Panels.init();
    MW.Dialogs.init();
    bindAll();
    requestAnimationFrame(loop);
    try {
      const r = await MW.api.bootstrap();
      MW.S.doc = r.doc;
      MW.S.catalog = r.catalog;
      MW.S.summary = r.summary;
      MW.S.diags = r.diagnostics || { errors: [], warnings: [] };
      MW.S.projects = r.projects || [];
      MW.S.server = r.server;
      MW.S.source = r.source || null;
      MW.S.episodes = r.episodes || [];
      MW.S.ready = true;
      const isDesktop = new URLSearchParams(location.search).get('desktop') === '1';
      document.title = `${isDesktop ? 'MoWorkshop · ' : ''}${r.doc.meta.name} · 摸工坊`;
      await MW.compileNow();
      MW.Stage.prepare();
      applyURL();
      // 没指定位置时，自动停在第一句有画面的台词上，避免打开是一片黑场
      const q0 = new URLSearchParams(location.search);
      if (!q0.has('line') && !q0.has('frame') && !q0.has('time') && !q0.has('shot')) {
        const segs = MW.S.tl?.segments || [];
        const firstSeg =
          segs.find((s) => s.scene?.background && (s.scene?.bubbles || []).length) ||
          segs.find((s) => s.scene?.background) ||
          segs.find((s) => (s.scene?.bubbles || []).length);
        if (firstSeg) MW.selectLine(firstSeg.line, { seek: true });
      }
      MW.emit('doc');
      updateChrome();
      if (r.source) MW.toast(`已载入回声工坊工程 · ${r.source.episode}`, 'ok', 3200);
      else MW.toast('摸工坊已就绪 · 示例工程', 'ok', 2200);
      if (!localStorage.getItem('mw.tourDone') && !new URLSearchParams(location.search).has('shot')) {
        setTimeout(() => MW.Dialogs.openTour(), 1200);
      }
    } catch (e) {
      fatal(e);
    }
    if (new URLSearchParams(location.search).get('selftest') === '1') setTimeout(selftest, 1800);
  }

  function fatal(e) {
    const b = document.createElement('div');
    b.className = 'error-banner';
    b.style.cssText = 'position:fixed;inset:auto 50% 40px auto;transform:translateX(50%);max-width:640px;z-index:500;padding:14px 16px;line-height:1.7';
    b.innerHTML = `<svg><use href="#i-warning"/></svg><div><b>没有连上摸工坊内核。</b><br>${esc(e.message || e)}<br>
      <span class="dim">先启动：<code>moworkshop-server.exe --port 8787</code>，再刷新；或双击启动脚本。</span><br>
      <button class="btn small ghost" style="margin-top:8px" onclick="location.reload()">重试</button></div>`;
    document.body.appendChild(b);
  }

  /* ---------------- 外壳 ---------------- */
  function setupShell() {
    document.body.dataset.mode = MW.S.mode;
    if (MW.S.mode === 'simple') {
      $('#workspace').classList.add('no-inspector');
    }
    const v = MW.S.volume;
    const vol = $('#volSlider'); if (vol) { vol.value = Math.round(v * 100); paintRange(vol); }
    updateSound();
    updateChrome();
  }

  function bindAll() {
    // 模式
    $$('#modeSwitch button').forEach((b) => b.onclick = () => MW.setMode(b.dataset.mode));
    // 顶栏
    $('#projectChip').onclick = () => MW.Dialogs.openProject();
    $('#problemsBtn').onclick = () => MW.Dialogs.openProblems();
    $('#historyBtn').onclick = () => MW.Dialogs.openHistory();
    $('#undoBtn').onclick = () => MW.undo();
    $('#redoBtn').onclick = () => MW.redo();
    $('#aiBtn').onclick = () => MW.Dialogs.openAI();
    $('#mcpBtn').onclick = () => MW.Dialogs.openMCP();
    $('#settingsBtn').onclick = () => MW.Dialogs.openSettings();
    $('#exportBtn').onclick = () => MW.Dialogs.openExport();
    $('#importBtn').onclick = () => MW.Dialogs.openImport();

    // 舞台工具
    $('#gridBtn').onclick = () => toggleView('grid');
    $('#safeBtn').onclick = () => toggleView('safe');
    $('#subtitleBtn').onclick = () => toggleView('subtitles');
    $('#fullscreenBtn').onclick = () => toggleFocus();
    $('#fitChip').onclick = () => { MW.setStageZoom(1); };
    $$('[data-hud]').forEach((b) => b.onclick = () => {
      const k = b.dataset.hud;
      if (k === 'zoomIn') MW.setStageZoom((MW.S.view.zoom || 1) * 1.1);
      else if (k === 'zoomOut') MW.setStageZoom((MW.S.view.zoom || 1) / 1.1);
      else if (k === 'grid') toggleView('grid');
      else if (k === 'safe') toggleView('safe');
      else if (k === 'full') toggleFocus();
    });

    // 走带
    $('#playBtn').onclick = () => MW.togglePlay();
    $('#prevBtn').onclick = () => MW.gotoSeg(-1);
    $('#nextBtn').onclick = () => MW.gotoSeg(1);
    $('#loopBtn').onclick = () => { MW.S.loop = !MW.S.loop; MW.pref('loop', MW.S.loop ? '1' : '0'); updateTransport(); };
    $('#speedChip').onclick = () => {
      const speeds = [0.5, 1, 1.5, 2];
      const i = speeds.indexOf(MW.S.speed);
      MW.S.speed = speeds[(i + 1) % speeds.length];
      updateTransport();
    };
    $$('#qualitySeg button').forEach((b) => b.onclick = () => {
      $$('#qualitySeg button').forEach((x) => x.classList.toggle('active', x === b));
      MW.S.view.quality = b.dataset.q;
      MW.Stage.invalidate();
    });
    $('#soundBtn').onclick = () => {
      MW.S.sound = !MW.S.sound;
      localStorage.setItem('mw.sound', MW.S.sound ? '1' : '0');
      if (MW.S.sound) { MW.Sound.unlock(); MW.Sound.setVolume(MW.S.volume); MW.Sound.restart(); }
      else MW.Sound.setPlaying(false);
      updateSound();
      MW.toast(MW.S.sound ? '声音已打开（真实 BGM / 语音 / 音效）' : '声音已静音', 'ok', 1600);
    };
    $('#volSlider').oninput = (e) => {
      MW.S.volume = Number(e.target.value) / 100;
      MW.Sound.setVolume(MW.S.volume);
      MW.pref('volume', MW.S.volume);
      paintRange(e.target);
    };
    $('#shotBtn').onclick = () => MW.Stage.screenshot();

    // 时间轴模式与吸附
    $$('#tlModeSeg button').forEach((b) => b.onclick = () => {
      MW.S.ui.timelineMode = b.dataset.tl;
      $$('#tlModeSeg button').forEach((x) => x.classList.toggle('active', x === b));
      MW.Timeline.render();
    });
    $('#snapBtn').onclick = () => {
      MW.S.ui.snap = !MW.S.ui.snap;
      $('#snapBtn').classList.toggle('active', MW.S.ui.snap);
      MW.pref('snap', MW.S.ui.snap ? 'on' : 'off');
    };
    $('#rippleBtn').onclick = () => { MW.S.ui.ripple = !MW.S.ui.ripple; $('#rippleBtn').classList.toggle('active', MW.S.ui.ripple); MW.toast(MW.S.ui.ripple ? '波纹编辑：改时长后片段自动后移' : '波纹编辑已关闭', 'ok', 1400); };
    $('#snapBtn').classList.toggle('active', MW.S.ui.snap);

    // 剧本坞拖高
    const res = $('#dockResizer'), dock = $('#scriptDock');
    res.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const startY = e.clientY, startH = dock.getBoundingClientRect().height;
      res.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const h = clamp(startH + (startY - ev.clientY), 96, Math.min(window.innerHeight * .52, 520));
        dock.style.height = h + 'px';
        MW.S.ui.dockH = h;
        MW.Stage.resize();
      };
      const up = () => { res.releasePointerCapture(e.pointerId); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); MW.Stage.resize(); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });

    // 快捷键
    document.addEventListener('keydown', onKey);
    // 播放事件
    MW.on('playing', () => { updateTransport(); MW.Sound.setPlaying(MW.S.playing); });
    MW.on('compiled', () => { updateChrome(); MW.autosave(); });
    MW.on('selection', () => { updateChrome(); });
    MW.on('history', () => updateChrome());
    MW.on('save-state', () => updateChrome());
    MW.on('meta', () => { $('#projectName').textContent = MW.S.doc.meta.name; document.title = MW.S.doc.meta.name + ' · 摸工坊'; });
    window.addEventListener('beforeunload', (e) => { if (MW.S.ui.dirty) { e.preventDefault(); e.returnValue = ''; } });
  }

  function onKey(e) {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = ['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); MW.Dialogs.openCmdk(); return; }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); MW.saveProject(); return; }
    if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); MW.Dialogs.openExport(); return; }
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#scriptSearchWrap').hidden = false; $('#scriptSearch').focus(); return; }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) MW.redo(); else MW.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); MW.redo(); return; }
    if (typing) return;
    if (e.key === ' ') { e.preventDefault(); MW.togglePlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); MW.pause(); MW.seekFrame(MW.S.time + (e.shiftKey ? -(MW.S.tl ? MW.S.tl.fps : 30) : -1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); MW.pause(); MW.seekFrame(MW.S.time + (e.shiftKey ? (MW.S.tl ? MW.S.tl.fps : 30) : 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); MW.gotoSeg(-1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); MW.gotoSeg(1); }
    else if (e.key === 'Home') { e.preventDefault(); MW.seekFrame(0); }
    else if (e.key === 'End') { e.preventDefault(); MW.seekFrame(MW.S.tl ? MW.S.tl.totalFrames - 1 : 0); }
    else if (e.key === 'f' || e.key === 'F') toggleFocus();
    else if (e.key === 'g' || e.key === 'G') toggleView('grid');
    else if (e.key === '?') { e.preventDefault(); MW.Dialogs.openShortcuts(); }
    else if (e.key === '1') MW.setMode('simple');
    else if (e.key === '2') MW.setMode('normal');
    else if (e.key === '3') MW.setMode('pro');
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (MW.S.selection.line) { e.preventDefault(); MW.deleteLine(MW.S.selection.line); }
    }
    else if (e.key === 'Escape') {
      if (document.body.classList.contains('focus-stage')) toggleFocus();
    }
  }

  /* ---------------- 循环 ---------------- */
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.08, (now - last) / 1000);
    last = now;
    const S = MW.S;
    if (S.playing && S.tl && S.tl.totalFrames > 0) {
      S.time += dt * S.tl.fps * S.speed;
      const total = S.tl.totalFrames;
      if (S.time >= total) {
        if (S.loop) { S.time = 0; MW.Sound.restart(); }
        else { S.time = Math.max(0, total - 1); S.playing = false; MW.emit('playing'); }
      }
      MW.emit('tick');
    }
    if (S.tl) {
      const seg = MW.segAt(S.time);
      if (seg && seg.line !== lastLine) {
        lastLine = seg.line;
        MW.Sound.onSegment(seg);
        if (S.playing) MW.emit('playhead-line', seg);
      }
    }
    if (S.playing || MW.Stage.dirty) { MW.Stage.draw(S.time); MW.Stage.clearDirty(); }
    requestAnimationFrame(loop);
  }

  /* ---------------- 外壳状态 ---------------- */
  function updateChrome() {
    const S = MW.S;
    if (!S.doc) return;
    const st = S.summary ? S.summary.stats : null;
    const errs = (S.diags.errors || []).length;
    const warns = (S.diags.warnings || []).length;
    const total = errs + warns;
    const badge = $('#problemsBtn');
    badge.classList.toggle('clean', total === 0);
    badge.querySelector('.count').textContent = total > 99 ? '99+' : total;
    const cs = $('#compileState');
    cs.classList.toggle('busy', !!S.ui.compileBusy);
    cs.classList.toggle('error', !!S.ui.compileError || errs > 0);
    cs.querySelector('.txt').textContent = S.ui.compileBusy ? '编译中…' : S.ui.compileError ? '编译失败' : `编译 ${Math.max(1, Math.round(S.ui.compileMs))}ms`;
    $('#projectName').textContent = S.doc.meta.name;
    const fmt = $('#projectChip .fmt'); if (fmt) fmt.textContent = S.source ? '.rgpj' : '.rgl';
    const stProject = $('#stProject');
    if (stProject && st) stProject.textContent = `${st.lines} 行 · ${st.dialogueCount} 句 · ${fmtTime(st.totalFrames, S.tl ? S.tl.fps : 30)}`;
    const sel = S.selection.line;
    const stSel = $('#stSel');
    if (stSel) stSel.textContent = sel ? `第 ${sel} 行 · ${MW.S.parsedKind ? MW.S.parsedKind : ''}` : '未选中';
    const stApi = $('#stApi'); if (stApi) stApi.textContent = `Rust 内核 ${S.server ? S.server.version : ''} · ${Math.round(S.ui.compileMs)}ms`;
    const save = $('#stSave');
    if (save) save.textContent = S.ui.saving ? '保存中…' : S.ui.saveError ? '保存失败' : S.ui.dirty ? '未保存' : S.ui.lastSaved ? '已保存 ' + new Date(S.ui.lastSaved).toLocaleTimeString().slice(0, 5) : '已保存';
    if (save) save.style.color = S.ui.saveError ? 'var(--danger)' : S.ui.dirty ? 'var(--warn)' : 'var(--text-3)';
    $('#undoBtn').disabled = !S.undo.length;
    $('#redoBtn').disabled = !S.redo.length;
    const status = $('#stStatus');
    if (status) status.textContent = S.ui.compileBusy ? '编译中' : errs ? `${errs} 个错误` : '就绪';
    updateTransport();
  }

  function updateTransport() {
    const S = MW.S;
    const btn = $('#playBtn');
    if (btn) btn.innerHTML = `<svg><use href="#i-${S.playing ? 'pause' : 'play'}"/></svg>`;
    const loop = $('#loopBtn'); if (loop) loop.classList.toggle('active', S.loop);
    const sp = $('#speedChip'); if (sp) sp.textContent = S.speed.toFixed(1) + '×';
    const tot = $('#timeTotal');
    if (tot) tot.textContent = fmtTime(S.tl ? S.tl.totalFrames : 0, S.tl ? S.tl.fps : 30);
    const cur = $('#timeCur'); if (cur) cur.textContent = fmtTime(S.time, S.tl ? S.tl.fps : 30);
    const ft = $('#frameTag'); if (ft) ft.textContent = '帧 ' + Math.round(S.time);
  }

  function updateSound() {
    const b = $('#soundBtn');
    if (!b) return;
    b.innerHTML = `<svg><use href="#i-${MW.S.sound ? 'volume' : 'mute'}"/></svg>`;
    b.classList.toggle('active', MW.S.sound);
    b.dataset.tip = MW.S.sound ? '静音' : '打开声音';
  }

  function toggleView(k) {
    MW.S.view[k] = !MW.S.view[k];
    const map = { grid: ['#gridBtn', '[data-hud="grid"]'], safe: ['#safeBtn', '[data-hud="safe"]'], subtitles: ['#subtitleBtn'] };
    (map[k] || []).forEach((sel) => { const el = $(sel); if (el) el.classList.toggle('active', MW.S.view[k]); });
    MW.emit('view');
    if (k === 'subtitles') MW.toast(MW.S.view.subtitles ? '字幕已烧录到画面底部' : '字幕已关闭', 'ok', 1500);
  }

  function toggleFocus() {
    document.body.classList.toggle('focus-stage');
    MW.Stage.resize();
    MW.toast(document.body.classList.contains('focus-stage') ? '专注预览：按 F 或 Esc 退出' : '已退出专注预览', 'ok', 1500);
  }

  function paintRange(el) {
    const p = (el.value - el.min) / (el.max - el.min) * 100;
    el.style.setProperty('--fill', p + '%');
  }

  /* ---------------- 模式 ---------------- */
  MW.setMode = (mode) => {
    if (!['simple', 'normal', 'pro'].includes(mode)) return;
    MW.S.mode = mode;
    localStorage.setItem('mw.mode', mode);
    document.body.dataset.mode = mode;
    $$('#modeSwitch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    const ws = $('#workspace');
    ws.classList.toggle('no-inspector', mode === 'simple');
    ws.classList.toggle('no-library', false);
    if (mode === 'simple') { MW.S.ui.libTab = 'cast'; MW.S.ui.timelineMode = 'normal'; }
    if (mode === 'pro') MW.S.ui.timelineMode = 'pro';
    $$('#tlModeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.tl === MW.S.ui.timelineMode));
    MW.emit('mode');
    MW.Stage.resize();
    MW.Timeline.render();
    MW.Panels.renderLibrary();
    MW.Panels.renderInspector();
    MW.Timeline.setZoom(mode === 'pro' ? 74 : MW.Timeline.zoom);
    MW.toast(mode === 'simple' ? '简易模式：四步，先出片再精致' : mode === 'pro' ? '专业模式：全轨道 + 细参数' : '普通模式：写台词、看舞台', 'ok', 1600);
  };
  MW.toggleView = toggleView;

  /* ---------------- URL 状态（截图/验收用） ---------------- */
  function applyURL() {
    const q = new URLSearchParams(location.search);
    const shot = q.get('shot');
    const desiredMode = q.get('mode') || (['simple', 'normal', 'pro'].includes(shot) ? shot : null);
    if (desiredMode) MW.S.mode = desiredMode;
    if (['simple', 'normal', 'pro'].includes(MW.S.mode)) {
      document.body.dataset.mode = MW.S.mode;
      $$('#modeSwitch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === MW.S.mode));
      $('#workspace').classList.toggle('no-inspector', MW.S.mode === 'simple');
      if (MW.S.mode === 'pro') { MW.S.ui.timelineMode = 'pro'; $$('#tlModeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.tl === 'pro')); }
      MW.emit('mode'); MW.Timeline.render();
    }
    if (q.get('line')) { const l = Number(q.get('line')); if (l) MW.selectLine(l, { seek: true }); }
    if (q.get('frame')) MW.seekFrame(Number(q.get('frame')));
    if (q.get('time')) MW.seekFrame(Number(q.get('time')) * (MW.S.tl ? MW.S.tl.fps : 30));
    if (q.get('grid') === '1') toggleView('grid');
    if (q.get('safe') === '1') toggleView('safe');
    if (q.get('subtitles') === '1') toggleView('subtitles');
    if (q.get('focus') === '1') toggleFocus();
    if (q.get('dock')) MW.Editor.setMode(q.get('dock'));
    if (shot) {
      setTimeout(() => {
        if (shot === 'import') MW.Dialogs.openImport();
        else if (shot === 'export') MW.Dialogs.openExport();
        else if (shot === 'problems') MW.Dialogs.openProblems();
        else if (shot === 'mcp') MW.Dialogs.openMCP();
        else if (shot === 'ai') MW.Dialogs.openAI();
        else if (shot === 'rgpj') MW.Dialogs.openRgpj();
        else if (shot === 'settings') MW.Dialogs.openSettings();
        else if (shot === 'ai-settings') MW.Dialogs.openSettings('ai');
        else if (shot === 'project') MW.Dialogs.openProject();
        else if (shot === 'portrait') {
          const sp = MW.S.selection.line ? (MW.parseLine(MW.getLine(MW.S.selection.line)).speakers || [])[0] : null;
          MW.Dialogs.openPortrait(sp && sp.name, sp && sp.subtype);
        } else if (shot === 'tour') MW.Dialogs.openTour();
        else if (shot === 'fx') MW.Dialogs.openFxPalette(MW.S.selection.line || 5);
        else if (shot === 'history') MW.Dialogs.openHistory();
        MW.Stage.draw(MW.S.time);
      }, 500);
    }
    setTimeout(() => { MW.Stage.resize(); MW.Timeline.render(); }, 200);
  }

  /* ---------------- 自检 ---------------- */
  async function selftest() {
    const out = [];
    const add = (name, ok, note) => out.push({ name, ok: !!ok, note: note || '' });
    add('bootstrap', !!MW.S.doc, MW.S.doc && MW.S.doc.meta.name);
    add('timeline', MW.S.tl && MW.S.tl.segments.length > 0, MW.S.tl && `${MW.S.tl.segments.length} segments / ${MW.S.tl.totalFrames}f`);
    add('editor', $$('#scriptList .srow').length > 0, $$('#scriptList .srow').length + ' rows');
    add('timeline clips', $$('#tlLanes .clip').length > 0, $$('#tlLanes .clip').length + ' clips');
    add('inspector', !!$('#inspBody').innerHTML.trim());
    add('library', $$('#libBody .cast-card, #libBody .asset-card').length > 0);
    // 画布确实画了东西
    const c = $('#stageCanvas');
    let painted = false;
    try {
      const g = c.getContext('2d');
      const d = g.getImageData(0, 0, 40, 40).data;
      painted = d.some((v, i) => i % 4 !== 3 && v > 8);
    } catch (e) {}
    add('stage painted', painted);
    // 控件存在
    ['#playBtn', '#aiBtn', '#mcpBtn', '#exportBtn', '#problemsBtn', '#modeSwitch'].forEach((s) => add('ui ' + s, !!$(s)));
    // 快速交互：切模式/选句/开关视图
    try {
      MW.setMode('pro'); add('mode pro', document.body.dataset.mode === 'pro');
      MW.selectLine(6, { seek: true }); add('select line', MW.S.selection.line === 6);
      toggleView('grid'); add('grid toggle', MW.S.view.grid === true); toggleView('grid');
      MW.setMode('normal');
    } catch (e) { add('interaction', false, e.message); }
    add('no js errors', errors.length === 0, errors.slice(0, 2).join(' | '));
    const failed = out.filter((x) => !x.ok);
    const el = document.createElement('div');
    el.id = 'selftest';
    el.style.cssText = 'position:fixed;left:-9999px;top:0';
    el.textContent = out.map((x) => `${x.ok ? 'PASS' : 'FAIL'} ${x.name} ${x.note}`).join('\n');
    document.body.appendChild(el);
    document.title = (failed.length ? 'SELFTEST FAIL ' : 'SELFTEST OK ') + out.filter((x) => x.ok).length + '/' + out.length;
    console.log('[selftest]', out);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();