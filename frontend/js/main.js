/* 摸工坊 · 启动与外壳交互 */
(function () {
  'use strict';
  const MW = window.MW;
  const { $, $$, clamp, esc, fmtTime } = MW;

  let lastLine = -1;
  let errors = [];
  window.addEventListener('error', (e) => { errors.push(e.message || String(e.error)); });
  window.addEventListener('unhandledrejection', (e) => { errors.push(String(e.reason && e.reason.message || e.reason)); });

  /* ---------------- 布局调度 / DOM 顺序 / 焦点（Phase2 共用基础设施） ---------------- */
  const MODES = ['normal', 'pro', 'avg', 'stage'];
  const CENTER_IDS = ['stageArea', 'proQuick', 'scriptDock', 'transport', 'timelineWrap'];
  const CENTER_PRO = ['proQuick', 'stageArea', 'transport', 'scriptDock', 'timelineWrap'];
  // pro 下 .script-toolbar 被 CSS 隐藏，会把绝对定位的搜索浮层一起吞掉；
  // 这两个节点要临时 reparent 到 .dock-head > .dock-tools（#findBtn 本来就在那里，不动）
  const DOCK_TOOL_IDS = ['scriptSearchWrap', 'filterToggle'];
  const FOCUS_CLASS = { stage: 'focus-stage', script: 'focus-script', timeline: 'focus-timeline' };
  let centerOrder = null;
  let dockToolsSnapshot = null;
  let layoutRAF = 0;
  let lastProjectName = '';
  let dockExpandedH = Number(localStorage.getItem('mw.dockH') || 144);
  let dockCollapsed = false;

  /** rAF 合并所有布局变更：resize → timeline → AVG 预览镜像，避免一次操作触发多次重排 */
  function scheduleLayout() {
    if (layoutRAF) return;
    layoutRAF = requestAnimationFrame(() => {
      layoutRAF = 0;
      try { if (MW.Stage && MW.Stage.resize) MW.Stage.resize(); } catch (e) {}
      try { if (MW.S.mode==='pro') MW.Timeline?.layoutChanged(); } catch (e) {}
      try { if (MW.AVG && MW.AVG.layoutChanged) MW.AVG.layoutChanged(); } catch (e) {}
    });
  }
  MW.scheduleLayout = scheduleLayout;

  function focusEl(el) {
    if (!el || typeof el.focus !== 'function') return;
    try {
      if (typeof el.tabIndex === 'number' && el.tabIndex < 0) el.tabIndex = -1;
      el.focus({ preventScroll: true });
    } catch (e) { try { el.focus(); } catch (_) {} }
  }
  MW.focusEl = focusEl;

  /**
   * 保护 Tab 焦点序：共 7 个节点做 reparent（不是只用 CSS grid-row 骗视觉）
   *  1) .center 的 5 个直接子节点：pro 序 proQuick→stageArea→transport→scriptDock→timelineWrap
   *  2) #scriptSearchWrap / #filterToggle：pro 下移入 .dock-head > .dock-tools，避免被隐藏的
   *     .script-toolbar 吞掉搜索浮层；退出时按 nextSibling 精确还原
   * id/class/监听器都不变（editor.js 按 id 绑定），只在 DOM 树上搬家。
   */
  function reorderCenter(mode) {
    const center = $('.center');
    if (!center) return;
    const active = document.activeElement;
    const els = CENTER_IDS.map((id) => document.getElementById(id)).filter(Boolean);
    if (!centerOrder) centerOrder = els.slice();
    const order = mode === 'pro' ? CENTER_PRO : CENTER_IDS;
    order.forEach((id) => { const el = document.getElementById(id); if (el && el.parentElement === center) center.appendChild(el); });

    if (mode === 'pro') {
      if (!dockToolsSnapshot) {
        dockToolsSnapshot = DOCK_TOOL_IDS.map((id) => {
          const el = document.getElementById(id);
          return el && el.parentElement ? { el, parent: el.parentElement, nextSibling: el.nextSibling } : null;
        }).filter(Boolean);
      }
      const tools = $('.dock-head .dock-tools');
      if (tools) dockToolsSnapshot.forEach(({ el }) => { if (el.parentElement !== tools) tools.appendChild(el); });
    } else if (dockToolsSnapshot) {
      // 逆序插回，两个节点原本同父时相对顺序才不会颠倒
      dockToolsSnapshot.slice().reverse().forEach(({ el, parent, nextSibling }) => {
        if (!parent || !document.contains(parent)) return;
        if (nextSibling && nextSibling.parentElement === parent) parent.insertBefore(el, nextSibling);
        else parent.appendChild(el);
      });
      dockToolsSnapshot = null;
    }

    if (active && active !== document.body && document.contains(active)) {
      focusEl(active);
      if (document.activeElement !== active) focusEl($('#stageShell'));
    }
  }

  function applyFocus(kind) {
    const body = document.body;
    body.dataset.focus = kind || '';
    if (kind !== 'script') body.classList.remove('tl-peek');
    Object.keys(FOCUS_CLASS).forEach((k) => body.classList.toggle(FOCUS_CLASS[k], k === kind));
    if (kind) {
      const target = kind === 'stage' ? $('#stageShell') : kind === 'script' ? $('.dock-head') : $('.tl-head');
      focusEl(target);
    }
    updateProToolbar();
    scheduleLayout();
  }
  MW.applyFocus = applyFocus;
  function clearFocus() { if (document.body.dataset.focus) { applyFocus(''); return true; } return false; }
  MW.clearFocus = clearFocus;

  function toggleFocusMode(kind, viaAlt) {
    const cur = document.body.dataset.focus || '';
    const next = kind && cur !== kind ? kind : '';
    applyFocus(next);
    const names = { stage: '舞台', script: '剧本', timeline: '时间轴' };
    MW.toast(next
      ? (viaAlt ? `已聚焦${names[next]}：同键再按或 Alt+0 退出` : '专注预览：按 F 或 Esc 退出')
      : (viaAlt ? '已退出专注，回到常规布局' : '已退出专注预览'), 'ok', 1500);
  }
  MW.toggleFocusMode = toggleFocusMode;

  function setInspFold(collapsed) {
    if(collapsed&&document.body.dataset.workbench==='pro')return MW.toast('自由布局中，可把「属性」拖到另一面板中央收为标签页。');
    const cur = document.body.dataset.focusInsp === '1';
    if (!!collapsed === cur) return;
    const insp = $('#inspector');
    if (collapsed && insp) {
      try { localStorage.setItem('mw.inspW', String(Math.round(insp.getBoundingClientRect().width))); } catch (e) {}
    } else if (!collapsed && insp) {
      const w = Number(localStorage.getItem('mw.inspW') || 0);
      if (w >= 120 && w <= 640) insp.style.width = w + 'px';
    }
    document.body.dataset.focusInsp = collapsed ? '1' : '';
    MW.S.ui.focusInsp = !!collapsed;
    const btn = $('#inspFold');
    if (btn) {
      btn.setAttribute('aria-pressed', collapsed ? 'true' : 'false');
      btn.dataset.tip = collapsed ? '展开检查器 Alt+I' : '折叠检查器 Alt+I';
    }
    try { localStorage.setItem('mw.inspCollapsed', collapsed ? '1' : '0'); } catch (e) {}
    updateProToolbar();
    MW.toast(collapsed ? '检查器已折叠 · Alt+I 展开' : '检查器已展开', 'ok', 1400);
    scheduleLayout();
  }
  MW.setInspFold = setInspFold;

  function setDockCollapsed(collapsed, viaKey) {
    if(collapsed&&document.body.dataset.workbench==='pro')return MW.toast('自由布局中，可把「剧本」拖到另一面板中央收为标签页。');
    const dock = $('#scriptDock');
    if (!dock) return;
    dockCollapsed = !!collapsed;
    dock.classList.toggle('collapsed', dockCollapsed);
    const bodyEl = dock.querySelector('.dock-body');
    if (bodyEl) bodyEl.style.display = dockCollapsed ? 'none' : '';
    dock.style.height = dockCollapsed ? '34px' : '';
    MW.S.ui.dockH = dockCollapsed ? 34 : dockExpandedH;
    if (dockCollapsed && document.body.dataset.focus === 'script') applyFocus('');
    updateProToolbar();
    if (viaKey) MW.toast(dockCollapsed ? '剧本坞已收起 · Alt+D 展开' : '剧本坞已展开', 'ok', 1400);
    scheduleLayout();
  }
  MW.setDockCollapsed = setDockCollapsed;

  /** pro 快捷演出条里补一组「可见等价物」：所有 Alt 组合都能点按钮完成（a11y 要求） */
  function buildProToolbar() {
    const bar = $('#proQuick');
    if (!bar || bar.dataset.built === '1') return;
    bar.addEventListener('wheel', e => { if (e.deltaY) { e.preventDefault(); bar.scrollLeft += e.deltaY; } }, {passive:false});
    bar.dataset.built = '1';
    const defs = [
      ['stage', '聚焦舞台 Alt+1', 'fullscreen'],
      ['script', '聚焦剧本 Alt+2', 'code'],
      ['timeline', '聚焦时间轴 Alt+3', 'film'],
      ['exit', '退出专注 Alt+0', 'close'],
      ['insp', '折叠检查器 Alt+I', 'layers'],
      ['dock', '收起剧本坞 Alt+D', 'chevron-down'],
    ];
    bar.innerHTML = defs.map(([k, tip, ico]) =>
      `<button class="btn small ghost pro-tool" data-pro="${k}" data-tip="${esc(tip)}" title="${esc(tip)}" aria-label="${esc(tip.split(' ')[0])}"><svg aria-hidden="true"><use href="#i-${ico}"/></svg><span aria-hidden="true">${esc(tip.split(' ')[0])}</span></button>`).join('');
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pro]');
      if (!b) return;
      const k = b.dataset.pro;
      if (k === 'exit') toggleFocusMode('', true);
      else if (k === 'insp') setInspFold(document.body.dataset.focusInsp !== '1');
      else if (k === 'dock') setDockCollapsed(!dockCollapsed, true);
      else toggleFocusMode(k, true);
    });
    updateProToolbar();
  }
  function updateProToolbar() {
    const bar = $('#proQuick');
    if (!bar) return;
    const f = document.body.dataset.focus || '';
    bar.querySelectorAll('[data-pro]').forEach((b) => {
      const k = b.dataset.pro;
      b.classList.toggle('active', k === f || (k === 'insp' && document.body.dataset.focusInsp === '1') || (k === 'dock' && dockCollapsed));
    });
  }

  /** Ctrl/⌘+滚轮锚点缩放：捕获阶段记下指针下的帧，冒泡阶段在 timeline 缩放后把该帧拉回指针处 */
  function bindTimelineAnchor() {
    const el = $('#tlScroll');
    if (!el) return;
    let anchorFrame = null;
    el.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || !MW.S.tl || !MW.Timeline) return;
      const rect = el.getBoundingClientRect();
      const ppf = MW.Timeline.zoom / (MW.S.tl.fps || 30);
      anchorFrame = (e.clientX - rect.left + el.scrollLeft) / Math.max(0.0001, ppf);
    }, { capture: true, passive: true });
    el.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey) || anchorFrame == null || !MW.S.tl || !MW.Timeline) return;
      const frame = anchorFrame; anchorFrame = null;
      const rect = el.getBoundingClientRect();
      const ppf = MW.Timeline.zoom / (MW.S.tl.fps || 30);
      el.scrollLeft = Math.max(0, frame * ppf - (e.clientX - rect.left));
    }, { passive: true });
  }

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
      MW.CommandZh.bind($('#commandLanguage'));
      const [r, dictionary] = await Promise.all([MW.api.bootstrap(), MW.api.perfCatalog().catch(()=>null)]);
      if (dictionary) MW.CommandZh.install(dictionary);
      else MW.toast('演出目录加载失败，部分指令暂时显示原文', 'warn');
      MW.S.doc = r.doc;
      MW.S.catalog = r.catalog;
      MW.S.summary = r.summary;
      MW.S.diags = r.diagnostics || { errors: [], warnings: [] };
      MW.S.projects = r.projects || [];
      MW.S.server = r.server;
      MW.S.source = r.source || null;
      MW.S.mediaSource = r.source?.path || null;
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
      if (isDesktop && r.source && MW.S.episodes.length > 1 && !['line','frame','time','shot','selftest'].some(k=>q0.has(k))) MW.Dialogs.openEpisodes();
      else if (r.source) MW.toast(`已载入回声工坊工程 · ${r.source.episode}`, 'ok', 3200);
      else MW.toast('摸工坊已就绪 · 示例工程', 'ok', 2200);
      if (!r.source && !localStorage.getItem('mw.tourDone') && !/[?&](?:shot|freeze|audit|selftest)(?:=|&|$)/.test(location.search)) {
        setTimeout(() => { if (!localStorage.getItem('mw.tourDone') && document.activeElement === document.body && !$('#modalRoot.open')) MW.Atelier.start(); }, 650);
      }
    } catch (e) {
      fatal(e);
    }
    if (new URLSearchParams(location.search).get('selftest') === '1') setTimeout(selftest, 1800);
    // 桌面版启动后静默检查更新：发现新版本弹非模态小浮窗（可稍后），失败静默。
    if (isDesktop && window.MW.Updater && !/[?&](?:shot|freeze|audit|selftest)(?:=|&|$)/.test(location.search)) {
      setTimeout(() => { MW.Updater.check({ manual: false }).catch(() => {}); }, 4000);
    }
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
    const v = MW.S.volume;
    const vol = $('#volSlider'); if (vol) { vol.value = Math.round(v * 100); paintRange(vol); }
    // 恢复检查器折叠 / 剧本坞上次高度（不改时间轴 188px，由 CSS 固定）
    const inspCollapsed = localStorage.getItem('mw.inspCollapsed') === '1';
    document.body.dataset.focusInsp = inspCollapsed ? '1' : '';
    MW.S.ui.focusInsp = inspCollapsed;
    const inspFold = $('#inspFold');
    if (inspFold) {
      inspFold.setAttribute('aria-pressed', inspCollapsed ? 'true' : 'false');
      inspFold.dataset.tip = inspCollapsed ? '展开检查器 Alt+I' : '折叠检查器 Alt+I';
    }
    dockExpandedH = Math.max(112, Math.min(260, Number(localStorage.getItem('mw.dockH') || 144)));
    if (dockExpandedH !== 144) { const d = $('#scriptDock'); if (d) d.style.height = dockExpandedH + 'px'; }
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
    $('#undoBtn').onclick = () => MW.Composer?.active ? MW.Composer.undo() : MW.undo();
    $('#redoBtn').onclick = () => MW.Composer?.active ? MW.Composer.redo() : MW.redo();
    $('#aiBtn').onclick = () => MW.Dialogs.openAI();
    $('#mcpBtn').onclick = () => MW.Dialogs.openMCP();
    $('#settingsBtn').onclick = () => MW.Dialogs.openSettings();
    $('#exportBtn').onclick = () => MW.Dialogs.openExport();
    $('#importBtn').onclick = () => MW.Dialogs.openImport();
    $('#workshopBtn').onclick = () => MW.Dialogs.openWorkshop();
    bindWindowControls();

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
      MW.Stage.draw?.(MW.S.time);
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
    // 波纹编辑没有实现：如实降级成禁用态，而不是点了没反应的假按钮
    const rippleBtn = $('#rippleBtn');
    if (rippleBtn) {
      rippleBtn.disabled = true;
      rippleBtn.classList.remove('active');
      rippleBtn.title = '波纹编辑 · 规划中';
      rippleBtn.dataset.tip = '波纹编辑 · 规划中';
    }
    $('#snapBtn').classList.toggle('active', MW.S.ui.snap);

    // 编译失败时点「编译失败」直接进问题清单（只绑一次）
    const compileStateEl = $('#compileState');
    if (compileStateEl) compileStateEl.addEventListener('click', () => {
      if (MW.S.ui.compileError || (MW.S.diags.errors || []).length) {
        try { MW.Dialogs.openProblems(); } catch (e) {}
      }
    });

    // 剧本坞拖高：112–260px，松手写回 mw.dockH；focus-script 下禁用；时间轴高度由 CSS 固定不受影响
    const res = $('#dockResizer'), dock = $('#scriptDock');
    res.addEventListener('pointerdown', (e) => {
      if (dockCollapsed || document.body.dataset.focus === 'script') return;
      e.preventDefault();
      const startY = e.clientY, startH = dock.getBoundingClientRect().height;
      res.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const h = clamp(startH + (startY - ev.clientY), 112, 260);
        dock.style.height = h + 'px';
        MW.S.ui.dockH = h;
        scheduleLayout();
      };
      const up = () => {
        res.releasePointerCapture(e.pointerId);
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
        dockExpandedH = Math.round(dock.getBoundingClientRect().height);
        try { localStorage.setItem('mw.dockH', String(dockExpandedH)); } catch (err) {}
        scheduleLayout();
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });
    $('#dockToggle').addEventListener('click', () => setDockCollapsed(!dockCollapsed));
    const inspFoldBtn = $('#inspFold');
    if (inspFoldBtn) inspFoldBtn.addEventListener('click', () => setInspFold(document.body.dataset.focusInsp !== '1'));

    // focus-script 下时间轴收成 34px 头部；点击头部临时展开（tl-peek），再点收起。
    // 只在剧本焦点态生效，其它状态点击 .tl-head 不拦截。
    const tlHead = $('.tl-head');
    if (tlHead) tlHead.addEventListener('click', () => {
      if (document.body.dataset.focus !== 'script') return;
      document.body.classList.toggle('tl-peek');
      scheduleLayout();
    });

    buildProToolbar();
    bindTimelineAnchor();

    // 切工程 / 开模态自动清除焦点态
    MW.on('doc', () => {
      const name = (MW.S.doc && MW.S.doc.meta && MW.S.doc.meta.name) || '';
      if (lastProjectName && name && name !== lastProjectName) clearFocus();
      lastProjectName = name;
      if (document.body.dataset.focusInsp === '1') document.body.dataset.inspHint = '1';
    });
    const origLoad = MW.loadProject;
    MW.loadProject = async (...args) => { clearFocus(); return origLoad.apply(MW, args); };
    const modalRoot = $('#modalRoot');
    if (modalRoot && window.MutationObserver) {
      new MutationObserver(() => { if (modalRoot.classList.contains('open')) clearFocus(); })
        .observe(modalRoot, { attributes: true, attributeFilter: ['class', 'aria-hidden'] });
    }
    window.addEventListener('resize', () => { scheduleLayout(); });

    // 快捷键
    document.addEventListener('keydown', onKey);
    // 开关是用 div 画的：补上键盘可达性（见 a11yToggles）。业务 JS 随时重绘，所以盯着 DOM 变化
    new MutationObserver(a11yToggles).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    a11yToggles();
    // 播放事件
    MW.on('playing', () => { if(MW.S.playing)lastLine=-1;updateTransport(); MW.Sound.setPlaying(MW.S.playing); });
    MW.on('compiled', () => { updateChrome(); MW.autosave(); });
    MW.on('selection', () => {
      updateChrome();
      // 检查器收起态的提示圆点：有选中行时亮起（与 CSS data-insp-sel=1 样式位联动）
      document.body.dataset.inspSel = MW.S.selection && MW.S.selection.line ? '1' : '';
    });
    MW.on('history', () => updateChrome());
    MW.on('save-state', () => updateChrome());
    MW.on('meta', () => { $('#projectName').textContent = MW.S.doc.meta.name; document.title = (new URLSearchParams(location.search).get('desktop') === '1' ? 'MoWorkshop · ' : '') + MW.S.doc.meta.name + ' · 摸工坊'; });
    window.addEventListener('beforeunload', (e) => { if (MW.S.ui.dirty || MW.Composer?.unsaved) { e.preventDefault(); e.returnValue = ''; } });
  }

  /** 无边框桌面窗口（Tauri 2）控制：最小化、最大化/还原、关闭、顶栏拖拽与四边调整尺寸 */
  function bindWindowControls() {
    const getWin = () => window.__TAURI__?.window?.getCurrentWindow?.();
    const isTauri = !!getWin() || new URLSearchParams(location.search).has('tauri');
    const wrap = $('#winControls');
    if (!isTauri || !wrap) return;
    document.body.dataset.frameless = '1';
    wrap.hidden = false;

    const minBtn = $('#winMinBtn');
    const maxBtn = $('#winMaxBtn');
    const closeBtn = $('#winCloseBtn');
    let maximized = false;

    const syncMax = async () => {
      const w = getWin();
      if (!w || !maxBtn) return;
      try {
        maximized = !!(await w.isMaximized());
        const use = maxBtn.querySelector('use');
        if (use) use.setAttribute('href', maximized ? '#i-win-restore' : '#i-win-max');
        maxBtn.dataset.tip = maximized ? '向下还原' : '最大化';
        maxBtn.setAttribute('aria-label', maximized ? '向下还原' : '最大化');
      } catch (e) {}
    };

    if (minBtn) minBtn.onclick = () => { try { getWin()?.minimize(); } catch (e) {} };
    if (maxBtn) maxBtn.onclick = async () => {
      const w = getWin();
      if (!w) return;
      try { await w.toggleMaximize(); } catch (e) {}
      await syncMax();
    };
    if (closeBtn) closeBtn.onclick = () => { try { getWin()?.close(); } catch (e) {} };

    // 顶栏空白区域由 Tauri data-tauri-drag-region="deep" 负责拖拽与双击最大化；
    // 四边 5px 热区负责无边框缩放（未最大化时启用）
    const hitEdge = (e) => {
      if (maximized || !getWin()?.startResizeDragging) return '';
      const edge = 5, x = e.clientX, y = e.clientY, W = window.innerWidth, H = window.innerHeight;
      const n = y <= edge, s = y >= H - edge, w = x <= edge, r = x >= W - edge;
      if (n && w) return 'NorthWest';
      if (n && r) return 'NorthEast';
      if (s && w) return 'SouthWest';
      if (s && r) return 'SouthEast';
      if (n) return 'North';
      if (s) return 'South';
      if (w) return 'West';
      if (r) return 'East';
      return '';
    };
    const cursorMap = {
      North: 'n-resize', South: 's-resize', West: 'w-resize', East: 'e-resize',
      NorthWest: 'nw-resize', NorthEast: 'ne-resize', SouthWest: 'sw-resize', SouthEast: 'se-resize',
    };
    let activeCursor = '';
    window.addEventListener('mousemove', (e) => {
      const next = cursorMap[hitEdge(e)] || '';
      if (next !== activeCursor) {
        activeCursor = next;
        document.documentElement.style.cursor = next;
      }
    }, true);
    window.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const dir = hitEdge(e);
      if (!dir) return;
      e.preventDefault();
      e.stopPropagation();
      try { getWin()?.startResizeDragging(dir); } catch (err) {}
    }, true);

    const w = getWin();
    if (w?.onResized) { try { w.onResized(() => { syncMax(); }); } catch (e) {} }
    window.addEventListener('resize', () => { syncMax(); });
    setTimeout(syncMax, 80);
  }

  /* 开关的键盘可达性：.toggle 是 div，Tab 键原本停不上去。
     出现一个开关就让它可聚焦、声明成 switch；空格 / 回车等于点击（并拦住全局快捷键，免得同时触发播放）；
     开 / 关的状态同步给读屏软件。同一轮 DOM 改动只整理一次（用微任务，不等下一帧——窗口在后台时下一帧可能很久才来）。 */
  let a11yQueued = false;
  function a11yToggles() {
    if (a11yQueued) return;
    a11yQueued = true;
    queueMicrotask(() => {
      a11yQueued = false;
      document.querySelectorAll('.toggle:not([data-a11y])').forEach((t) => {
        t.dataset.a11y = '1';
        t.tabIndex = 0;
        t.setAttribute('role', 'switch');
        // 读屏软件要报得出「这是哪个开关」：名字取同一行里的标题（.setting-line / .toggle-row 里的 .t）
        const row = t.closest('.setting-line, .toggle-row');
        const label = row && row.querySelector('.t');
        if (label && !t.hasAttribute('aria-label') && !t.hasAttribute('aria-labelledby')) t.setAttribute('aria-label', label.textContent.trim());
        t.addEventListener('keydown', (e) => {
          if (e.key !== ' ' && e.key !== 'Enter') return;
          e.preventDefault();
          e.stopPropagation();
          t.click();
        });
      });
      document.querySelectorAll('.toggle[data-a11y]').forEach((t) => t.setAttribute('aria-checked', t.classList.contains('on') ? 'true' : 'false'));
    });
  }

  function onKey(e) {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = ['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;
    const k = String(e.key).toLowerCase();
    if(e.defaultPrevented || e.isComposing || e.keyCode===229 || e.target.closest?.('#modalRoot,#cmdkRoot'))return;
    if (MW.Composer?.active && MW.Composer.key(e,typing)) return;
    if (MW.S.mode==='avg' && MW.AVG.state.debug && (['Delete','Backspace'].includes(e.key) || mod && ['z','y','x','v'].includes(k))) {e.preventDefault();return;}
    if (MW.S.mode==='avg' && e.target.closest?.('#avgBlocks') && (e.key==='Tab' && !e.shiftKey || e.key==='Enter' && !mod && typing) && MW.AVG.handleKey(e))return;
    // 输入态放行浏览器原生撤销/重做/查找：在 textarea 里按 Ctrl+Z 不该撤销整篇文档
    if (typing && mod && ['z', 'y', 'f'].includes(k)) return;
    // AVG 的 Ctrl+Enter 调试允许从输入框直接进入（其余组合在下面统一拦）
    if (mod && k === 'enter' && MW.S.mode === 'avg' && MW.AVG && MW.AVG.handleKey(e)) return;
    if (mod && k === 'k') { e.preventDefault(); if (MW.GlobalSearch) MW.GlobalSearch.open(); else MW.Dialogs.openCmdk(); return; }
    if (mod && k === 's') { e.preventDefault(); MW.saveProject(); return; }
    if (mod && k === 'e') {
      // 普通模式媒体页的 Ctrl+E 是官方的“固定预览”，交给 echo-normal 处理
      const mediaPage = MW.S.mode === 'normal' && window.MWEcho && MWEcho.state.active && MWEcho.state.active.indexOf('media-') === 0;
      if (mediaPage) return;
      e.preventDefault(); MW.Dialogs.openExport(); return;
    }
    // AVG 模式的 Ctrl+F / Ctrl+P 是它的顶部搜索（官方规范），交给 AVG，不落普通剧本搜索
    if (mod && (k === 'f' || k === 'p') && MW.S.mode === 'avg' && MW.AVG && MW.AVG.handleKey(e)) return;
    if (mod && k==='f' && MW.S.mode!=='pro') { e.preventDefault();MW.GlobalSearch.open();return; }
    if (mod && k === 'f') { e.preventDefault(); $('#scriptSearchWrap').hidden = false; $('#scriptSearch').focus(); return; }
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) MW.redo(); else MW.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); MW.redo(); return; }
    // 焦点是「用键盘走到」的按钮 / 开关时，空格和回车归控件自己（否则按一下会同时触发播放）。
    // 鼠标点过的按钮不会匹配 :focus-visible，所以「点一下界面再按空格播放」的老习惯不受影响。
    if ((e.key === ' ' || e.key === 'Enter') && e.target.matches && e.target.matches(':focus-visible') &&
        e.target.closest('button, a, [role="switch"], [role="button"], [role="tab"], [role="menuitem"], [role="option"]')) return;
    // 输入态：方向键 / Space / Tab / Delete / 数字 / Alt 全部还给浏览器，只有 Esc 先失焦一次
    if (typing && mod && !['s', 'e', 'k', 'enter'].includes(k)) return;
    if (typing) { if (e.key === 'Escape' && !mod) { e.target.blur(); } return; }

    // 演出台的快捷键（Delete = 撤销上一条试用、[ ] 换锚点、R 重播）
    if (MW.S.mode === 'stage' && MW.Perf && MW.Perf.handleKey(e)) return;

    // AVG 模式优先处理自己的快捷键（返回 true 表示已消费）
    if (MW.S.mode === 'avg' && MW.AVG && MW.AVG.handleKey(e)) return;

    // 专业模式焦点：Alt+0/1/2/3 同键再按退出
    if (e.altKey && ['0', '1', '2', '3'].includes(e.key) && MW.S.mode === 'pro') {
      e.preventDefault();
      const map = { '1': 'stage', '2': 'script', '3': 'timeline' };
      toggleFocusMode(e.key === '0' ? '' : map[e.key], true);
      return;
    }
    if (e.altKey && k === 'i' && MW.S.mode === 'pro') { e.preventDefault(); setInspFold(document.body.dataset.focusInsp !== '1'); return; }
    if (e.altKey && k === 'd') { e.preventDefault(); setDockCollapsed(!dockCollapsed, true); return; }

    const fps = MW.S.tl ? MW.S.tl.fps : 30;
    if (e.key === ' ') { e.preventDefault(); MW.togglePlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); MW.pause(); MW.seekFrame(MW.S.time - (e.altKey ? fps * 5 : e.shiftKey ? fps : 1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); MW.pause(); MW.seekFrame(MW.S.time + (e.altKey ? fps * 5 : e.shiftKey ? fps : 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); MW.gotoSeg(-1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); MW.gotoSeg(1); }
    else if (e.key === 'Home') { e.preventDefault(); MW.seekFrame(0); }
    else if (e.key === 'End') { e.preventDefault(); MW.seekFrame(MW.S.tl ? MW.S.tl.totalFrames - 1 : 0); }
    else if (e.key === 'f' || e.key === 'F') toggleFocusMode('stage', false);
    else if (e.key === 'g' || e.key === 'G') toggleView('grid');
    else if (e.key === '?') { e.preventDefault(); MW.Dialogs.openShortcuts(); }
    else if (e.key === '1') MW.setMode('normal');
    else if (e.key === '2') MW.setMode('pro');
    else if (e.key === '3') MW.setMode('avg');
    else if (e.key === '4') MW.setMode('stage');
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      // 素材库 / 时间轴 / 舞台 / 弹窗里的 Delete 有自己的语义，别当成「删剧本行」
      if (e.target && e.target.closest && e.target.closest('#libBody,#tlScroll,#stageShell,#modalRoot')) return;
      if (MW.S.selection.line) { e.preventDefault(); MW.deleteLine(MW.S.selection.line); }
    }
    else if (e.key === 'Escape') {
      if (document.body.classList.contains('focus-stage')) toggleFocusMode('stage', false);
    }
  }

  /* ---------------- 循环 ---------------- */
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.08, (now - last) / 1000);
    last = now;
    const S = MW.S;
    if (S.playing && S.tl && S.tl.totalFrames > 0) {
      const before=S.time, preview=S.mode==='avg' && (MW.AVG?.state.debug || MW.AVG?.state.perfFullscreen);
      const section=preview && S.tl.blocks?.find(b=>!b.background && before>=b.start && before<b.end);
      S.time += dt * S.tl.fps * (section?.mustWatch?Math.min(1,S.speed):S.speed);
      if(section?.waitClick && S.time>=section.end){S.time=section.end;MW.pause();MW.toast('演出结束 · 点击预览或按空格继续');}
      const total = S.tl.totalFrames;
      if (S.time >= total) {
        if (S.loop) { S.time = 0; MW.Sound.restart(); }
        else { S.time = Math.max(0, total - 1); S.playing = false; MW.emit('playing'); }
      }
      MW.emit('tick');
    }
    if (S.tl) {
      const seg = MW.segAt(S.time);
      if (S.playing) MW.Sound.onSegment(seg);
      if (seg && seg.line !== lastLine) {
        lastLine = seg.line;
        if (S.playing) MW.emit('playhead-line', seg);
      }
    }
    if (MW.Composer?.active) { MW.Composer.tick(now,MW.Stage.dirty); MW.Stage.clearDirty(); }
    else if (S.playing || MW.Stage.dirty) { MW.Stage.draw(S.time); MW.Stage.clearDirty(); }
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
    // 编译失败时把原因挂到状态胶囊上，点了直接进问题清单
    if (S.ui.compileError) {
      cs.title = String(S.ui.compileError) + ' · 点击查看问题清单';
      cs.classList.add('clickable');
      cs.setAttribute('data-tauri-drag-region', 'false');
    } else {
      cs.removeAttribute('title');
      cs.classList.remove('clickable');
      cs.removeAttribute('data-tauri-drag-region');
    }
    const chip = $('#projectChip');
    if (chip) chip.classList.toggle('dirty', !!S.ui.dirty);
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
    if (save) save.style.color = S.ui.saveError ? 'var(--danger)' : S.ui.dirty ? 'var(--warn)' : 'var(--fg-3)';
    $('#undoBtn').disabled = MW.Composer?.active ? !MW.Composer.canUndo : !S.undo.length;
    $('#redoBtn').disabled = MW.Composer?.active ? !MW.Composer.canRedo : !S.redo.length;
    const status = $('#stStatus');
    const avgStatus = S.mode === 'avg' ? (document.body.dataset.avgStatus || '') : '';
    if (status) status.textContent = avgStatus || (S.ui.compileBusy ? '编译中' : errs ? `${errs} 个错误` : '就绪');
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
    // 缩放/视图切换只走统一调度，不碰剧本滚动位置
    scheduleLayout();
    if (k === 'subtitles') MW.toast(MW.S.view.subtitles ? '字幕已烧录到画面底部' : '字幕已关闭', 'ok', 1500);
  }

  function toggleFocus() { toggleFocusMode('stage', false); }

  function paintRange(el) {
    const p = (el.value - el.min) / (el.max - el.min) * 100;
    el.style.setProperty('--fill', p + '%');
  }

  /* ---------------- 模式 ---------------- */
  /** 专业模式需要一句真正有画面的台词，否则检查器退化成「工程」、时间轴没有选中片段 */
  function autoSelectFirstSeg() {
    if (MW.S.selection && MW.S.selection.line) return;
    const segs = (MW.S.tl && MW.S.tl.segments) || [];
    // 优先落在「有背景 + 有台词」的一句上；没有就退到第一句台词，再退到第一段有长度的片段
    const pick =
      segs.find((s) => (s.frames || 0) > 0 && s.kind === 'dialog' && s.scene && s.scene.background) ||
      segs.find((s) => (s.frames || 0) > 0 && s.kind === 'dialog') ||
      segs.find((s) => (s.frames || 0) > 0);
    if (pick) { try { MW.selectLine(pick.line, { seek: true }); } catch (e) {} }
  }

  /** 地址栏只带 mode 参数时把当前模式写回，刷新/分享还能停在同一档 */
  function syncModeURL(mode) {
    try {
      const q = new URLSearchParams(location.search);
      const rest = [...q.keys()].filter((k) => k !== 'mode');
      if (rest.length || !history.replaceState) return;
      history.replaceState(null, '', '?mode=' + mode);
    } catch (e) {}
  }

  let switchRequest = 0;
  MW.setMode = (mode) => {
    if (!MODES.includes(mode)) return;
    const prev = MW.S.mode;
    const request = ++switchRequest;
    if (prev==='stage' && MW.Perf?.pending) {
      return MW.Perf.pending.then(() => { if (request===switchRequest) return MW.setMode(mode); });
    }
    if(prev==='avg'&&MW.Composer?.active)MW.Composer.exit();
    if (prev === 'avg' && mode !== 'avg' && MW.AVG) MW.AVG.exit();
    if (prev === 'stage' && mode !== 'stage') { MW.Composer.exit(); MW.Perf.exit(); }
    // 切模式清除所有焦点态；暂停播放但保留 time 与选中行
    clearFocus();
    MW.pause();
    MW.S.mode = mode;
    localStorage.setItem('mw.mode', mode);
    document.body.dataset.mode = mode;
    $$('#modeSwitch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    const ws = $('#workspace');
    ws.classList.toggle('no-library', false);
    if (mode === 'pro' || mode === 'avg') MW.S.ui.timelineMode = 'pro';
    $$('#tlModeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.tl === MW.S.ui.timelineMode));
    // 真重排 DOM（Tab 焦点序与视觉序一致）
    reorderCenter(mode);
    MW.emit('mode');
    if (mode === 'pro') autoSelectFirstSeg();
    if (mode === 'avg' && MW.AVG) MW.AVG.enter();
    if (mode === 'stage') MW.Composer.enter();
    scheduleLayout();
    // 只在用户没调过缩放时给专业模式一个默认值，切模式不再覆盖用户的选择
    if (mode === 'pro' && !localStorage.getItem('mw.tlZoom')) MW.Timeline.setZoom(74);
    // 切模式后回到选中的那一行，别丢上下文（AVG 自己管选中，不滚剧本）
    if (mode === 'pro' && MW.Editor && MW.S.selection && MW.S.selection.line) {
      try { MW.Editor.scrollToLine(MW.S.selection.line); } catch (e) {}
    }
    syncModeURL(mode);

  };
  MW.toggleView = toggleView;

  /* ---------------- URL 状态（截图/验收用） ---------------- */
  function applyURL() {
    const q = new URLSearchParams(location.search);
    const shot = q.get('shot');
    const desiredMode = q.get('mode') || (MODES.includes(shot) ? shot : null);
    if (desiredMode && MODES.includes(desiredMode)) MW.S.mode = desiredMode;
    if (MODES.includes(MW.S.mode)) {
      document.body.dataset.mode = MW.S.mode;
      $$('#modeSwitch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === MW.S.mode));
      if (MW.S.mode === 'pro' || MW.S.mode === 'avg') { MW.S.ui.timelineMode = 'pro'; $$('#tlModeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.tl === 'pro')); }
      if (MW.S.mode === 'pro') reorderCenter('pro');
      if (MW.S.mode === 'avg') reorderCenter('avg');
      if (MW.S.mode === 'stage') MW.Composer.enter();
      MW.emit('mode'); MW.Timeline.render();
      // ?shot=pro / ?mode=pro / ?shot=avg 走的是这条路径（不经过 setMode），这里也要补齐
      if (MW.S.mode === 'pro') autoSelectFirstSeg();
      if (MW.S.mode === 'avg' && MW.AVG) MW.AVG.enter();
    }
    if (MW.S.mode === 'avg' && MW.AVG) {
      const layout = q.get('avglayout');
      if (layout === 'basic' || layout === 'advanced') MW.AVG.setLayout(layout);
      if (q.get('avgview') === 'debug') MW.AVG.setDebug(true);
    }
    if (q.get('line')) { const l = Number(q.get('line')); if (l) MW.selectLine(l, { seek: true }); }
    if (q.get('frame')) MW.seekFrame(Number(q.get('frame')));
    if (q.get('time')) MW.seekFrame(Number(q.get('time')) * (MW.S.tl ? MW.S.tl.fps : 30));
    if (q.get('grid') === '1') toggleView('grid');
    if (q.get('safe') === '1') toggleView('safe');
    if (q.get('subtitles') === '1') toggleView('subtitles');
    if (q.get('focus') === '1') toggleFocus();
    if (q.get('dock')) MW.Editor.setMode(q.get('dock'));
    // AVG 调试参数：?avgmenu=1 自动打开 Block 插入菜单（按官方 7 大分类）
    if (q.get('avgmenu') === '1' && MW.AVG && MW.AVG.openInsertMenu) {
      setTimeout(() => MW.AVG.openInsertMenu(300, 160), 700);
    }
    // AVG 演出视图：?avgtlview=free|cue|script（官方三视图）
    if (q.get('avgtlview') && MW.AVG && MW.AVG.setTlView) {
      const tv = q.get('avgtlview');
      setTimeout(() => MW.AVG.setTlView(tv), 600);
    }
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
        else if (shot === 'appearance-settings') MW.Dialogs.openSettings('appearance');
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
    setTimeout(() => { scheduleLayout(); }, 200);
  }

  /* ---------------- 自检 ---------------- */
  async function selftest() {
    // 以下四个检查针对专业面板，不用其他模式下的隐藏副本代替。
    if(MW.S.mode!=='pro')await MW.setMode('pro');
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
    let painted = false, nz = 0;
    try {
      const g = c.getContext('2d');
      const d = g.getImageData(0, 0, 40, 40).data;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 8 || d[i + 1] > 8 || d[i + 2] > 8) nz++;
      painted = nz > 0;
    } catch (e) {}
    add('stage painted', painted, `非黑像素 ${nz} · 第 ${Math.round(MW.S.time)} 帧`);
    // 控件存在
    ['#playBtn', '#aiBtn', '#mcpBtn', '#exportBtn', '#problemsBtn', '#modeSwitch'].forEach((s) => add('ui ' + s, !!$(s)));
    // 快速交互：切模式/选句/开关视图
    try {
      MW.setMode('pro'); add('mode pro', document.body.dataset.mode === 'pro');
      MW.selectLine(6, { seek: true }); add('select line', MW.S.selection.line === 6);
      toggleView('grid'); add('grid toggle', MW.S.view.grid === true); toggleView('grid');
      MW.setMode('normal');
    } catch (e) { add('interaction', false, e.message); }
    // 服务端 Rust 接口：更名广播 + 三件套导出（前端只负责调用，实现在内核里）
    try {
      const list = await MW.api.media();
      const one = (list.media || []).find((m) => m.type && m.type !== 'comment' && m.type !== 'blank');
      const from = one ? one.name : '__selftest_a__';
      const to = from + '__ST';
      const r = await MW.api.rename(MW.S.doc, 'media', from, to, { mediaType: one ? one.type : '' });
      add('api rename', !!(r && r.counts && typeof r.media === 'string' && r.media.indexOf(to) >= 0),
        r ? `${from}→${to} counts=${JSON.stringify(r.counts)}` : 'no response');
    } catch (e) { add('api rename', false, e.message); }
    try {
      const [m, ch] = await Promise.all([
        MW.api.exportDoc(MW.S.doc, 'media'),
        MW.api.exportDoc(MW.S.doc, 'chars'),
      ]);
      add('api export 三件套', !!(m.content && ch.content), `${m.bytes}B / ${ch.bytes}B`);
    } catch (e) { add('api export 三件套', false, e.message); }
    try {
      const r = await MW.api.exportDoc(MW.S.doc, 'rgpj');
      add('api rgpj 导出', !!(r.content && r.content.indexOf('"logfile"') > 0 && r.content.indexOf('"config"') > 0),
        (r.bytes / 1024).toFixed(0) + ' KB');
    } catch (e) { add('api rgpj 导出', false, e.message); }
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
