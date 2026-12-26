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
      const head = $('.dock-head');
      const tools = $('.dock-head .dock-tools');
      dockToolsSnapshot.forEach(({ el }) => {
        const dest = el.id === 'scriptSearchWrap' ? head : tools;
        if (dest && el.parentElement !== dest) dest.appendChild(el);
      });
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

  let returnFocus='';
  function applyFocus(kind) {
    if(kind==='stage' && !MW.S.ui.cleanPreview)returnFocus=document.body.dataset.focus||'';
    MW.S.ui.cleanPreview=kind==='stage' && MW.S.mode==='pro';
    $('#leavePreview').hidden=!MW.S.ui.cleanPreview;
    if(kind==='timeline'){setInspFold(false);}
    MW.Stage.invalidate();
    const body = document.body;
    body.dataset.focus = kind || '';
    if (kind !== 'script') body.classList.remove('tl-peek');
    Object.keys(FOCUS_CLASS).forEach((k) => body.classList.toggle(FOCUS_CLASS[k], k === kind));
    MW.Workbench?.sync();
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
    const next = kind && cur !== kind ? kind : (kind==='stage' ? returnFocus : '');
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
    const want = !!collapsed;
    // 已经是目标状态时不要重写高度/display；自由布局下会触发布局刷新并把剧本列表滚回顶部。
    if (dockCollapsed === want && dock.classList.contains('collapsed') === want) {
      if (viaKey) MW.toast(want ? '剧本坞已收起 · Alt+D 展开' : '剧本坞已展开', 'ok', 1400);
      return;
    }
    dockCollapsed = want;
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

  function buildProToolbar() {
    const bar=$('#proQuick');
    bar.innerHTML=[['script','剧本对照'],['timeline','时间轴模式'],['stage','完全预览']]
      .map(([key,label])=>`<button class="btn small" data-pro="${key}">${label}</button>`).join('');
    bar.onclick=e=>{
      const key=e.target.closest('[data-pro]')?.dataset.pro;
      if(!key)return;
      if(key==='script'){
        clearFocus();if(document.body.dataset.workbench!=='pro')setDockCollapsed(false);
        if(MW.S.selection.line)MW.Editor.scrollToLine(MW.S.selection.line);
      }else applyFocus(key);
    };
    $('#leavePreview').onclick=()=>toggleFocusMode('stage',false);
    updateProToolbar();
  }
  function updateProToolbar(){
    const view=document.body.dataset.focus || 'script';
    $$('#proQuick [data-pro]').forEach(b=>{
      const selected=b.dataset.pro===view;
      b.classList.toggle('primary',selected);b.setAttribute('aria-pressed',String(selected));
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

  function showWasmMismatchBanner(info) {
    if (!info || document.getElementById('wasmMismatchBanner')) return;
    const bar = document.createElement('div');
    bar.id = 'wasmMismatchBanner';
    bar.className = 'mw-diag-banner';
    bar.setAttribute('role', 'alert');
    const txt = document.createElement('span');
    txt.textContent = info.message || '规则内核修订号不一致，建议重建规则包。';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '知道了';
    close.onclick = () => bar.remove();
    bar.append(txt, close);
    document.body.appendChild(bar);
    MW.Log?.warn?.('rules', info.message || 'wasm mismatch', info);
  }

  function canTogglePlayKey(e) {
    if (MW.S.mode !== 'pro') return false;
    if ((e.key === ' ' || e.key === 'Enter') && e.target?.matches?.(':focus-visible') &&
        e.target.closest?.('button, a, [role="switch"], [role="button"], [role="tab"], [role="menuitem"], [role="option"]')) return false;
    return true;
  }
  function notTypingKey(e) {
    const el = e?.target || document.activeElement;
    const tag = (el?.tagName || '').toLowerCase();
    return !(['input', 'textarea', 'select'].includes(tag) || el?.isContentEditable);
  }
  async function goRackCommand() {
    if (!MW.Composer) return;
    if (MW.S.mode !== 'stage') MW.setMode('stage');
    await MW.Composer.enter?.();
    await MW.Composer.run?.('page:rack');
  }
  async function goAvgCommand() {
    if (MW.S.mode !== 'avg') MW.setMode('avg');
    await new Promise((r) => setTimeout(r, 0));
  }
  function registerCoreCommands() {
    if (!MW.Commands?.registerBulk) return;
    MW.Commands.registerBulk([
      { id: 'app.console', title: '打开运行日志', desc: '查看前端事件与本地服务诊断日志', category: '诊断', scope: 'global', keys: ['Ctrl+Shift+L'], run: () => MW.Dialogs?.openConsole?.() },
      { id: 'app.shortcuts', title: '查看快捷键总表', desc: '列出全部全局与工作区快捷键', category: '帮助', scope: 'global', keys: ['F1'], run: () => MW.Dialogs?.openShortcuts?.() },
      { id: 'app.cmdk', title: '命令 / 全局搜索', desc: '搜索台词、资源，或执行注册表里的命令', category: '导航', scope: 'global', keys: ['Ctrl+Shift+P'], run: () => MW.GlobalSearch?.open?.() },
      { id: 'app.save', title: '保存工程', desc: '保存当前剧本和工程设置', category: '工程', scope: 'global', keys: ['Ctrl+S'], run: () => MW.saveProject?.() },
      { id: 'app.export', title: '导出工程 / 视频', desc: '打开导出弹窗（含快捷场景预设）', category: '工程', scope: 'global', keys: ['Ctrl+E'], when: () => !(MW.S.mode === 'normal' && window.MWEcho?.state?.active?.startsWith('media-')), run: () => MW.Dialogs?.openExport?.() },
      { id: 'app.undo', title: '撤销', desc: '撤销上一步工程修改', category: '编辑', scope: 'global', keys: ['Ctrl+Z'], when: notTypingKey, run: () => MW.undo?.() },
      { id: 'app.redo', title: '重做', desc: '重做上一步已撤销修改', category: '编辑', scope: 'global', keys: ['Ctrl+Y'], when: notTypingKey, run: () => MW.redo?.() },
      { id: 'mode.normal', title: '切到普通模式（回声兼容）', desc: '打开 .rgpj 与管理媒体/角色/剧本', category: '模式', scope: 'global', keys: ['1'], when: notTypingKey, run: () => MW.setMode?.('normal') },
      { id: 'mode.pro', title: '切到专业模式（剪辑与出片）', desc: '多轨时间轴、精细参数与导出', category: '模式', scope: 'global', keys: ['2'], when: notTypingKey, run: () => MW.setMode?.('pro') },
      { id: 'mode.avg', title: '切到 AVG 模式（写视频剧本）', desc: '线性卡片/源码编写对话', category: '模式', scope: 'global', keys: ['3'], when: notTypingKey, run: () => MW.setMode?.('avg') },
      { id: 'mode.stage', title: '切到演出台（容器与 AE 合成）', desc: '容器首页、关键帧时间轴与我的模板', category: '模式', scope: 'global', keys: ['4'], when: notTypingKey, run: () => MW.setMode?.('stage') },
      { id: 'app.togglePlay', title: '播放 / 暂停', desc: '播放或暂停当前演出/预览（普通模式不触发；聚焦按钮时归按钮）', category: '播放', scope: 'global', keys: ['Space'], when: canTogglePlayKey, run: () => MW.togglePlay?.() },
      { id: 'stage.rack.open', title: '演出台：打开容器设置', desc: '管理上场/候场容器、系统容器和素材', category: '演出台', scope: 'global', keys: [], run: goRackCommand },
      { id: 'stage.rack.density', title: '容器设置：切换大图/紧凑密度', desc: '在大图网格和紧凑列表之间切换', category: '演出台', scope: 'global', keys: [], run: async () => { await goRackCommand(); await MW.Composer.run?.('rackDensity'); } },
      { id: 'stage.rack.side', title: '容器设置：收起/展开分类栏', desc: '窄窗口下变成抽屉式分类栏', category: '演出台', scope: 'global', keys: [], run: async () => { await goRackCommand(); await MW.Composer.run?.('rackSideToggle'); } },
      { id: 'stage.rack.addCharacter', title: '容器设置：添加角色容器', desc: '新建一个候场角色容器', category: '演出台', scope: 'global', keys: [], run: async () => { await goRackCommand(); await MW.Composer.run?.('rackAdd:角色'); } },
      { id: 'stage.rack.addSystem', title: '容器设置：添加系统容器', desc: '互动、声音、画面滤镜等系统设置面板', category: '演出台', scope: 'global', keys: [], run: async () => { await goRackCommand(); await MW.Composer.run?.('rackAdd:系统'); } },
      { id: 'stage.rack.clearFilters', title: '容器设置：清除全部筛选', desc: '清空搜索、类型/状态/更多筛选', category: '演出台', scope: 'global', keys: [], run: async () => { await goRackCommand(); await MW.Composer.run?.('rackClear'); } },
      { id: 'stage.edit', title: '演出台：编辑演出时间轴', desc: '进入当前演出的舞台与时间轴', category: '演出台', scope: 'global', keys: [], run: async () => { await goRackCommand(); await MW.Composer.run?.('page:edit'); } },
      { id: 'stage.saveTemplate', title: '演出台：保存模板', desc: '保存当前草稿为演出模板', category: '演出台', scope: 'global', keys: [], run: async () => { await goRackCommand(); await MW.Composer.run?.('save'); } },
      { id: 'avg.search', title: 'AVG：聚焦左侧搜索', desc: '搜索剧本、片段或台词', category: 'AVG 模式', scope: 'global', keys: [], run: async () => { await goAvgCommand(); document.querySelector('#avgSearch')?.focus(); } },
      { id: 'avg.debug', title: 'AVG：切换调试/编辑状态', desc: '调试态下只读并显示定位信息', category: 'AVG 模式', scope: 'global', keys: [], run: async () => { await goAvgCommand(); if (MW.AVG?.setDebug) MW.AVG.setDebug(!MW.AVG.state?.debug); } },
      { id: 'avg.dialogDesign', title: 'AVG：打开对话框设计', desc: '调整对白框、字号和演出样式', category: 'AVG 模式', scope: 'global', keys: [], run: () => MW.DialogDesign?.edit?.() },
      { id: 'timeline.quickJump', title: '快速定位轨道', desc: '搜索并跳转至任意折叠或视口下方轨道', category: '时间轴', scope: 'pro', keys: ['Alt+G'] },
      { id: 'timeline.split', title: '在播放头裁切片段', category: '时间轴', scope: 'pro', keys: ['Ctrl+K'] },
      { id: 'timeline.splitAll', title: '多轨全切', category: '时间轴', scope: 'pro', keys: ['Ctrl+Shift+K'] },
      { id: 'timeline.marker.add', title: '在播放头打标记', category: '时间轴', scope: 'pro', keys: ['M'] },
      { id: 'timeline.marker.next', title: '下一个标记', category: '时间轴', scope: 'pro', keys: ['Shift+M'] },
      { id: 'timeline.marker.prev', title: '上一个标记', category: '时间轴', scope: 'pro', keys: ['Ctrl+Shift+M'] },
      { id: 'normal.rename', title: '重命名选中媒体/差分', category: '普通模式', scope: 'normal', keys: ['F2'] },
    ]);
  }

  async function boot() {
    try { await MW.Rules.init(undefined, { allowMismatch: true }); }
    catch(e){const panel=document.createElement('div');panel.className='mw-boot-fail';panel.textContent='规则内核加载失败，工程尚未打开。'+e.message;const retry=document.createElement('button');retry.textContent='重新加载';retry.onclick=()=>location.reload();panel.appendChild(retry);document.body.replaceChildren(panel);console.error(e);return;}
    if (MW.Rules.mismatch) showWasmMismatchBanner(MW.Rules.mismatch);
    registerCoreCommands();

    const isDesktop = new URLSearchParams(location.search).get('desktop') === '1';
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
    startPreviewLoop();
    try {
      MW.CommandZh.bind($('#commandLanguage'));
      const [r, dictionary] = await Promise.all([MW.api.bootstrap(), MW.api.perfCatalog().catch(()=>null)]);
      if (dictionary) { MW.CommandZh.install(dictionary); MW.S.perfCatalog = dictionary; }
      else { MW.S.perfCatalog = null; MW.toast('演出目录加载失败，部分指令暂时显示原文', 'warn'); }
      MW.S.server=r.server;
      MW.S.catalog=r.catalog;
      MW.S.projects=r.projects||[];
      if(MW.Home.shouldStart(r)){
        await MW.Home.show();
        if(isDesktop)setTimeout(()=>MW.Updater?.check({manual:false}).catch(()=>{}),4000);
        return;
      }
      MW.S.doc = r.doc;
      MW.markSaved?.(MW.S.doc);
      MW.EchoOrder?.ensure?.(MW.S.doc);
      MW.S.summary = r.summary;
      MW.S.diags = r.diagnostics || { errors: [], warnings: [] };
      MW.S.source = r.source || null;
      MW.S.mediaSource = r.source?.path || null;
      MW.S.episodes = r.episodes || [];
      MW.S.localBundle = null;
      MW.S.ready = true;
      MW.Home.enter();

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
        setTimeout(() => { if (MW.S.doc===r.doc && !MW.S.ui.dirty && !localStorage.getItem('mw.tourDone') && document.activeElement === document.body && !$('#modalRoot.open')) MW.Atelier.start(); }, 650);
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
    const inspCollapsed = false;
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

  /* 鼠标中键（滚轮键）只用来拖动平移，不让系统/内核把它当成「自动滚动」或整页拉到最底。
     捕获阶段拦下默认行为；auxclick 也拦住，避免中键松开时触发浏览器默认动作。 */
  function bindMiddleButtonGuard() {
    window.addEventListener('mousedown', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
    }, true);
    window.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  }

  function bindAll() {
    bindMiddleButtonGuard();
    // 模式
    $$('#modeSwitch button').forEach((b) => b.onclick = () => MW.setMode(b.dataset.mode));
    // 顶栏
    $('#projectChip').onclick = () => MW.Dialogs.openProject();
    $('#problemsBtn').onclick = () => MW.Dialogs.openProblems();
    $('#historyBtn').onclick = () => MW.Dialogs.openHistory();
    $('#undoBtn').onclick = () => MW.Composer?.active ? MW.Composer.undo() : MW.undo();
    $('#redoBtn').onclick = () => MW.Composer?.active ? MW.Composer.redo() : MW.redo();
    $('#aiBtn').onclick = () => MW.Dialogs.openAI();
    $('#mcpBtn').onclick = () => MW.Dialogs.openAI();
    $('#settingsBtn').onclick = () => MW.Dialogs.openSettings();
    $('#exportBtn').onclick = () => MW.Dialogs.openExport();
    $('#importBtn').onclick = () => MW.S.ui.libTab==='video' ? $('#libBody [data-upload]')?.click() : MW.Dialogs.openImport();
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
    $('#prevBtn').onclick = (e) => {
      if (e.shiftKey) { MW.pause(); MW.seekFrame(MW.S.time - 1); }
      else MW.gotoSeg(-1);
    };
    $('#nextBtn').onclick = (e) => {
      if (e.shiftKey) { MW.pause(); MW.seekFrame(MW.S.time + 1); }
      else MW.gotoSeg(1);
    };
    const promptTimeJump = async () => {
      const fps = MW.S.tl ? MW.S.tl.fps : 30;
      const typed = await MW.native.prompt('输入目标时间（如 01:23.5）或帧号（如 150f 或 150）', fmtTime(MW.S.time, fps), '跳转时间点');
      if (typed == null) return;
      const raw = String(typed).trim();
      if (!raw) return;
      let target = null;
      if (/^\d+(?:\.\d+)?f$/i.test(raw)) target = Number(raw.slice(0, -1));
      else if (/^\d+$/.test(raw)) target = Number(raw);
      else {
        const parts = raw.split(':').map(Number);
        if (parts.every((x) => Number.isFinite(x) && x >= 0)) {
          if (parts.length === 2) target = (parts[0] * 60 + parts[1]) * fps;
          else if (parts.length === 3) target = (parts[0] * 3600 + parts[1] * 60 + parts[2]) * fps;
        }
      }
      if (target == null || !Number.isFinite(target)) return MW.toast('无法识别时间格式，示例：01:23.5 或 150f', 'warn');
      MW.pause();
      MW.seekFrame(Math.max(0, Math.round(target)));
    };
    for (const sel of ['#timeCur', '#frameTag']) {
      const el = $(sel);
      if (!el) continue;
      el.onclick = promptTimeJump;
      el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); promptTimeJump(); } };
    }
    $('#loopBtn').onclick = () => { MW.S.loop = !MW.S.loop; MW.pref('loop', MW.S.loop ? '1' : '0'); updateTransport(); };
    const speeds = [0.5, 1, 1.5, 2, 2.5, 3];
    $('#speedChip').title = '播放速度：0.5× → 1× → 1.5× → 2× → 2.5× → 3×（Shift+点击倒切，右键直选）';
    $('#speedChip').onclick = (e) => {
      const i = speeds.indexOf(MW.S.speed);
      const step = e.shiftKey ? -1 : 1;
      MW.S.speed = speeds[(i + step + speeds.length) % speeds.length];
      updateTransport();
    };
    $('#speedChip').oncontextmenu = (e) => {
      e.preventDefault(); e.stopPropagation();
      MW.showContext?.(e.clientX, e.clientY, [
        ...speeds.map((sp) => ({
          label: `${Math.abs(MW.S.speed - sp) < 1e-4 ? '✓ ' : '　 '}${sp.toFixed(1)}×`,
          icon: sp === 1 ? 'refresh' : 'play',
          action: () => { MW.S.speed = sp; updateTransport(); },
        })),
        { sep: true },
        { label: '重置为 1.0×', icon: 'refresh', action: () => { MW.S.speed = 1; updateTransport(); } },
      ]);
    };
    $$('#qualitySeg button').forEach((b) => b.onclick = () => {
      $$('#qualitySeg button').forEach((x) => {
        const on = x === b;
        x.classList.toggle('active', on);
        x.setAttribute('aria-pressed', String(on));
      });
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
      const pct = Math.round(MW.S.volume * 100) + '%';
      e.target.title = '音量 ' + pct;
      e.target.setAttribute('aria-valuetext', pct);
      if (MW.S.volume > 0 && !MW.S.sound) {
        MW.S.sound = true;
        localStorage.setItem('mw.sound', '1');
        MW.Sound.unlock();
        MW.Sound.restart();
      }
      updateSound();
      paintRange(e.target);
    };
    $('#shotBtn').onclick = () => MW.Stage.screenshot();

    // 时间轴模式与吸附
    $$('#tlModeSeg button').forEach((b) => b.onclick = () => {
      MW.S.ui.timelineMode = b.dataset.tl;
      $$('#tlModeSeg button').forEach((x) => {
        const on = x === b;
        x.classList.toggle('active', on);
        x.setAttribute('aria-pressed', String(on));
      });
      MW.Timeline.render();
    });
    $('#snapBtn').onclick = () => {
      MW.S.ui.snap = !MW.S.ui.snap;
      const sb = $('#snapBtn');
      sb.classList.toggle('active', MW.S.ui.snap);
      sb.setAttribute('aria-pressed', String(MW.S.ui.snap));
      MW.pref('snap', MW.S.ui.snap ? 'on' : 'off');
      MW.emit('snap');
      MW.Timeline?.toolRail?.sync?.();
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
    new MutationObserver(records=>{
      // 播放头、时间码和帧率每帧变化，不为文本节点或普通 class 重新扫描全站。
      for(const m of records){
        if(m.type==='attributes'){
          if(m.target.classList.contains('toggle')){a11yToggles();return;}
        }else for(const el of m.addedNodes){
          if(el.nodeType===1&&(el.classList.contains('toggle')||el.querySelector('.toggle'))){a11yToggles();return;}
        }
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    a11yToggles();
    // 播放事件
    MW.on('playing', () => { if(MW.S.playing)lastLine=-1;updateTransport(); MW.Sound.setPlaying(MW.S.playing); });
    MW.on('compiled', () => { updateChrome(); MW.autosave(); });
    MW.on('compile-state', () => { if(MW.S.ui.compileError)updateChrome(); });
    MW.on('preview-ready', () => {
      const {S,Stage}=MW;
      // 暂停编辑不必再等一个屏幕刷新周期。每个周期最多提前提交一次，连发仍由主循环合帧。
      if(editPresented||document.hidden||S.playing||S.ui.compileBusy||!Stage.dirty||MW.Composer?.active
          ||(S.mode!=='pro'&&S.mode!=='avg'))return;
      editPresented=true;Stage.clearDirty();Stage.draw(S.time);
    });
    MW.on('selection', () => {
      updateChrome();
      // 检查器收起态的提示圆点：有选中行时亮起（与 CSS data-insp-sel=1 样式位联动）
      document.body.dataset.inspSel = MW.S.selection && MW.S.selection.line ? '1' : '';
    });
    MW.on('history', () => updateChrome());
    MW.on('save-state', () => updateChrome());
    MW.on('meta', () => { const pn = $('#projectName'); if (pn) { pn.textContent = MW.S.doc.meta.name; pn.title = MW.S.doc.meta.name; } document.title = (new URLSearchParams(location.search).get('desktop') === '1' ? 'MoWorkshop · ' : '') + MW.S.doc.meta.name + ' · 摸工坊'; });
    let allowUnload = false;
    window.addEventListener('beforeunload', (e) => {
      if (allowUnload) return;
      const dirty = MW.hasUnsavedDocChanges ? MW.hasUnsavedDocChanges() : !!(MW.S.ui.dirty || MW.Composer?.unsaved);
      if (dirty) { e.preventDefault(); e.returnValue = ''; }
    });
    window.__mwAllowUnload = (v) => { allowUnload = !!v; };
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
        document.body.dataset.maximized = maximized ? '1' : '0';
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
    if (closeBtn) closeBtn.onclick = async () => {
      if (MW.confirmReplace && !await MW.confirmReplace()) return;
      window.__mwAllowUnload?.(true);
      try { getWin()?.close(); } catch (e) { window.__mwAllowUnload?.(false); }
    };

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
    if(MW.Home.active)return;
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = ['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;
    const k = String(e.key).toLowerCase();
    if(e.defaultPrevented || e.isComposing || e.keyCode===229 || e.target.closest?.('#modalRoot,#cmdkRoot,#nativeDialogRoot,#ctxRoot,#mwRelink,[data-modal-overlay]'))return;
    // 若任意浮层正处于打开态，也拦截后台全局快捷键，避免误删/误触发
    if(document.querySelector('#nativeDialogRoot .native-dialog, #ctxRoot .ctx-menu, #mwRelink[open], [data-modal-overlay]'))return;
    if (MW.Composer?.active && MW.Composer.key(e,typing)) return;
    if (MW.S.mode==='avg' && MW.AVG.state.debug && (['Delete','Backspace'].includes(e.key) || mod && ['z','y','x','v'].includes(k))) {e.preventDefault();return;}
    if (MW.S.mode==='avg' && e.target.closest?.('#avgBlocks') && (e.key==='Tab' && !e.shiftKey || e.key==='Enter' && !mod && typing) && MW.AVG.handleKey(e))return;
    // 输入态放行浏览器原生撤销/重做/查找：在 textarea 里按 Ctrl+Z 不该撤销整篇文档
    if (typing && mod && ['z', 'y', 'f'].includes(k)) return;
    // AVG 的 Ctrl+Enter 调试允许从输入框直接进入（其余组合在下面统一拦）
    if (mod && k === 'enter' && MW.S.mode === 'avg' && MW.AVG && MW.AVG.handleKey(e)) return;
    // 对标 Premiere：专业模式 Ctrl+K 是时间轴「添加编辑点」（由 timeline.js 捕获处理）；
    // 全局搜索/命令面板改到 Ctrl+Shift+P，非专业模式仍保留 Ctrl+K 兼容。
    if (mod && e.shiftKey && !e.altKey && k === 'p') { e.preventDefault(); if (MW.GlobalSearch) MW.GlobalSearch.open(); else MW.Dialogs.openCmdk(); return; }
    if (MW.Commands?.dispatch?.(e, 'global')) return;
    if (mod && k === 'k' && MW.S.mode !== 'pro') { e.preventDefault(); if (MW.GlobalSearch) MW.GlobalSearch.open(); else MW.Dialogs.openCmdk(); return; }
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
    if (e.altKey && k === 'd' && MW.S.mode === 'pro') { e.preventDefault(); setDockCollapsed(!dockCollapsed, true); return; }

    const normal = MW.S.mode === 'normal';
    const fps = MW.S.tl ? MW.S.tl.fps : 30;
    // 普通模式没有可见走带和舞台：Space/方向键等不能悄悄驱动被隐藏的时间轴或删掉剧本行。
    if (e.key === ' ') { if (normal) return; e.preventDefault(); MW.togglePlay(); }
    else if (e.key === 'ArrowLeft') { if (normal) return; e.preventDefault(); MW.pause(); MW.seekFrame(MW.S.time - (e.altKey ? fps * 5 : e.shiftKey ? 5 : 1)); }
    else if (e.key === 'ArrowRight') { if (normal) return; e.preventDefault(); MW.pause(); MW.seekFrame(MW.S.time + (e.altKey ? fps * 5 : e.shiftKey ? 5 : 1)); }
    else if (e.key === 'ArrowUp') { if (normal) return; e.preventDefault(); MW.gotoSeg(-1); }
    else if (e.key === 'ArrowDown') { if (normal) return; e.preventDefault(); MW.gotoSeg(1); }
    else if (e.key === 'Home') { if (normal) return; e.preventDefault(); MW.seekFrame(0); }
    else if (e.key === 'End') { if (normal) return; e.preventDefault(); MW.seekFrame(MW.S.tl ? MW.S.tl.totalFrames - 1 : 0); }
    else if (e.key === 'f' || e.key === 'F') { if (MW.S.mode === 'pro') toggleFocusMode('stage', false); }
    else if (e.key === 'g' || e.key === 'G') { if (MW.S.mode === 'pro') toggleView('grid'); }
    else if (e.key === '?') { e.preventDefault(); MW.Dialogs.openShortcuts(); }
    else if (e.key === '1') MW.setMode('normal');
    else if (e.key === '2') MW.setMode('pro');
    else if (e.key === '3') MW.setMode('avg');
    else if (e.key === '4') MW.setMode('stage');
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (normal) return;
      // 素材库 / 时间轴 / 舞台 / 弹窗里的 Delete 有自己的语义，别当成「删剧本行」
      if (e.target && e.target.closest && e.target.closest('#libBody,#tlScroll,#stageShell,#modalRoot')) return;
      if (MW.S.selection.line) {
        const st = MW.stmtOfLine?.(MW.S.selection.line);
        if (st && MW.Timeline?.TrackState?.isLocked?.(st.track)) {
          e.preventDefault();
          return MW.toast(`轨道 ${st.track} 已锁定，解锁后再删除`, 'warn', 1800);
        }
        e.preventDefault(); MW.deleteLine(MW.S.selection.line);
      }
    }
    else if (mod && !e.altKey && !typing && MW.S.mode !== 'normal' && (e.key === '0' || e.key === '=' || e.key === '+' || e.key === '-')) {
      e.preventDefault();
      if (e.key === '0') MW.setStageZoom(1);
      else if (e.key === '-') MW.setStageZoom((MW.S.view.zoom || 1) / 1.12);
      else MW.setStageZoom((MW.S.view.zoom || 1) * 1.12);
    }
    else if (e.key === 'Escape') {
      if (document.body.classList.contains('focus-stage')) toggleFocusMode('stage', false);
    }
  }

  /* ---------------- 循环 ---------------- */
  let last = performance.now(), editPresented=false;
  let loopScheduled = false, loopFailures = 0, lastLoopErrorAt = 0, lastDrawWarnAt = 0;
  function schedulePreviewLoop() {
    if (loopScheduled) return;
    loopScheduled = true;
    requestAnimationFrame(loop);
  }
  function startPreviewLoop() {
    loopScheduled = false;
    schedulePreviewLoop();
  }
  function loop(now) {
    loopScheduled = false;
    const frameStart = performance.now();
    MW.__loopBeatAt = frameStart;
    editPresented = false;
    const dt = Math.min(0.08, Math.max(0, (now - last) / 1000));
    last = now;
    const S = MW.S;
    if (!S.doc) { schedulePreviewLoop(); return; }
    try {
      if (S.playing && S.tl && S.tl.totalFrames > 0) {
        const before = S.time;
        const preview = S.mode === 'avg' && (MW.AVG?.state.debug || MW.AVG?.state.perfFullscreen);
        const section = preview && S.tl.blocks?.find(b => !b.background && before >= b.start && before < b.end);
        S.time += dt * S.tl.fps * (section?.mustWatch ? Math.min(1, S.speed) : S.speed);
        if (section?.waitClick && S.time >= section.end) { S.time = section.end; MW.pause(); MW.toast('演出结束 · 点击预览或按空格继续'); }
        const total = S.tl.totalFrames;
        if (S.time >= total) {
          if (S.loop) { S.time = 0; MW.Sound.restart(); }
          else { S.time = Math.max(0, total - 1); S.playing = false; MW.emit('playing'); }
        }
        MW.emit('tick');
      }
      if (S.tl) {
        const seg = MW.segAt(S.time);
        if (S.playing && MW.Sound) {
          try { MW.Sound.onSegment(seg); }
          catch (e) {
            const ms = performance.now();
            if (ms - lastLoopErrorAt > 1200) {
              lastLoopErrorAt = ms;
              MW.Log?.warn('play', '声音同步异常（已继续画面播放）', {
                message: e?.message || String(e),
                mode: S.mode,
                time: Math.round(Number(S.time) || 0),
              });
            }
          }
        }
        if (seg && seg.line !== lastLine) {
          lastLine = seg.line;
          if (S.playing) MW.emit('playhead-line', seg);
        }
      }
      if (MW.Composer?.active) { MW.Composer.tick(now, MW.Stage.dirty); MW.Stage.clearDirty(); }
      else if (S.playing || MW.Stage.dirty) {
        const drawStart = performance.now();
        MW.Stage.clearDirty();
        MW.Stage.draw(S.time, S.playing);
        const drawMs = performance.now() - drawStart;
        if (drawMs > 800 && performance.now() - lastDrawWarnAt > 3000) {
          lastDrawWarnAt = performance.now();
          MW.Log?.warn('play', '预览单帧绘制耗时过长', {
            ms: Math.round(drawMs),
            mode: S.mode,
            time: Math.round(Number(S.time) || 0),
            playing: !!S.playing,
          });
        }
      }
      loopFailures = 0;
    } catch (e) {
      loopFailures++;
      const ms = performance.now();
      if (ms - lastLoopErrorAt > 800 || loopFailures <= 2) {
        lastLoopErrorAt = ms;
        MW.Log?.error('play', '预览主循环异常（已保护继续运行）', {
          message: e?.message || String(e),
          stack: String(e?.stack || '').slice(0, 2500),
          mode: S.mode,
          time: Math.round(Number(S.time) || 0),
          playing: !!S.playing,
          failures: loopFailures,
        });
      }
      if (S.playing && loopFailures >= 3) {
        S.playing = false;
        try { MW.emit('playing'); } catch (_) {}
        try { MW.toast('预览播放异常，已自动暂停。可在设置 → 关于 → 运行日志与导出日志里排查。', 'err', 4800); } catch (_) {}
        MW.Log?.error('play', '连续 3 次播放异常，已自动暂停', { mode: S.mode, time: Math.round(Number(S.time) || 0) });
        loopFailures = 0;
      }
    } finally {
      schedulePreviewLoop();
    }
  }
  MW.__kickPreviewLoop = () => {
    loopScheduled = false;
    schedulePreviewLoop();
  };
  MW.__resetPreviewClock = () => { last = performance.now(); };

  // 看门狗：主循环异常丢失或播放时间停滞时记录日志并尝试恢复，避免预览像“卡死”一样没反应。
  let lastPlayingTime = null, stalledPlayback = 0, lastStallWarn = 0;
  setInterval(() => {
    if (document.hidden || !MW.S || !MW.S.doc) {
      lastPlayingTime = null;
      stalledPlayback = 0;
      return;
    }
    const nowMs = performance.now();
    if (nowMs - (MW.__loopBeatAt || 0) > 1500) {
      MW.Log?.warn('play', '预览主循环超过 1.5 秒无响应，尝试恢复', {
        mode: MW.S.mode,
        playing: !!MW.S.playing,
        time: Math.round(Number(MW.S.time) || 0),
      });
      try { MW.__kickPreviewLoop(); } catch (e) {
        MW.Log?.error('play', '恢复预览主循环失败', { message: e?.message || String(e) });
      }
      MW.__loopBeatAt = nowMs;
      last = nowMs;
    }
    if (MW.S.playing && MW.S.tl && MW.S.tl.totalFrames > 0) {
      const t = Number(MW.S.time) || 0;
      if (lastPlayingTime !== null && Math.abs(t - lastPlayingTime) < 0.01) {
        stalledPlayback++;
        if (stalledPlayback >= 2) {
          if (nowMs - lastStallWarn > 4000) {
            lastStallWarn = nowMs;
            MW.Log?.error('play', '预览播放时间超过 2 秒没有推进', {
              mode: MW.S.mode,
              time: Math.round(t),
              speed: MW.S.speed,
              fps: MW.S.tl.fps,
            });
          }
          try { MW.__resetPreviewClock(); MW.__kickPreviewLoop(); } catch (_) {}
          if (stalledPlayback >= 4) {
            MW.Log?.error('play', '预览播放疑似卡死，已自动暂停', { mode: MW.S.mode, time: Math.round(t) });
            try { MW.pause(); MW.toast('预览播放卡住了，已自动暂停。可在设置 → 关于 → 运行日志与导出日志里查看。', 'err', 5200); } catch (_) {}
            stalledPlayback = 0;
            lastPlayingTime = null;
          }
        }
      } else {
        stalledPlayback = 0;
        lastPlayingTime = t;
      }
    } else {
      stalledPlayback = 0;
      lastPlayingTime = null;
    }
  }, 1000);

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
    $('#projectName').title = S.doc.meta.name;
    const stProject = $('#stProject');
    if (stProject && st) stProject.textContent = `${st.lines} 行 · ${st.dialogueCount} 句 · ${fmtTime(st.totalFrames, S.tl ? S.tl.fps : 30)}`;
    const sel = S.selection.line;
    const stSel = $('#stSel');
    if (stSel) stSel.textContent = sel ? `第 ${sel} 行 · ${MW.S.parsedKind ? MW.S.parsedKind : ''}` : '未选中';
    const stApi = $('#stApi'); if (stApi) stApi.textContent = `Rust 内核 ${S.server ? S.server.version : ''} · ${Math.round(S.ui.compileMs)}ms`;
    const save = $('#stSave');
    if (save) {
      save.textContent = S.ui.saving ? '保存中…' : S.ui.saveError ? '保存失败（点击重试）' : S.ui.dirty ? '未保存' : S.ui.lastSaved ? '已保存 ' + new Date(S.ui.lastSaved).toLocaleTimeString().slice(0, 5) : '已保存';
      save.style.color = S.ui.saveError ? 'var(--danger)' : S.ui.dirty ? 'var(--warn)' : 'var(--fg-3)';
      save.title = S.ui.saveError ? String(S.ui.saveError) + ' · 点击重试保存' : S.ui.dirty ? '有未保存修改 · 点击立即保存（Ctrl+S）' : '工程已保存';
      save.style.cursor = (S.ui.saveError || S.ui.dirty) ? 'pointer' : 'default';
      if (!save._boundRetry) {
        save._boundRetry = true;
        save.onclick = () => { if (MW.S.ui.saveError || MW.S.ui.dirty) MW.saveProject(); };
      }
    }
    const stHint = $('#stHint');
    if (stHint) {
      stHint.textContent = S.mode === 'pro'
        ? 'Space 播放 · Ctrl+Shift+P 搜索 · Ctrl+K 裁切 · V/C 工具 · ? 快捷键'
        : S.mode === 'normal'
          ? 'Ctrl+K 命令 · Ctrl+S 保存 · ? 快捷键'
          : S.mode === 'avg'
            ? 'Space 播放 · Ctrl+F 搜索 · Ctrl+Enter 调试 · ? 快捷键'
            : 'Space 播放 · [ ] 换锚点 · R 重播 · ? 快捷键';
    }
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
    const loop = $('#loopBtn');
    if (loop) { loop.classList.toggle('active', S.loop); loop.setAttribute('aria-pressed', String(!!S.loop)); }
    const sp = $('#speedChip'); if (sp) sp.textContent = S.speed.toFixed(1) + '×';
    const tot = $('#timeTotal');
    if (tot) tot.textContent = fmtTime(S.tl ? S.tl.totalFrames : 0, S.tl ? S.tl.fps : 30);
    const cur = $('#timeCur'); if (cur) cur.textContent = fmtTime(S.time, S.tl ? S.tl.fps : 30);
    const ft = $('#frameTag'); if (ft) ft.textContent = '帧 ' + Math.round(S.time);
  }

  function updateSound() {
    const b = $('#soundBtn');
    if (!b) return;
    const audible = !!MW.S.sound && (Number(MW.S.volume) || 0) > 0;
    b.innerHTML = `<svg><use href="#i-${audible ? 'volume' : 'mute'}"/></svg>`;
    b.classList.toggle('active', audible);
    b.setAttribute('aria-pressed', String(audible));
    b.dataset.tip = audible ? `静音（当前 ${Math.round((MW.S.volume || 0) * 100)}%）` : '打开声音';
  }

  function toggleView(k) {
    MW.S.view[k] = !MW.S.view[k];
    const map = { grid: ['#gridBtn', '[data-hud="grid"]'], safe: ['#safeBtn', '[data-hud="safe"]'], subtitles: ['#subtitleBtn'] };
    (map[k] || []).forEach((sel) => {
      const el = $(sel);
      if (el) { el.classList.toggle('active', MW.S.view[k]); el.setAttribute('aria-pressed', String(!!MW.S.view[k])); }
    });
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

  // 窗格换父节点或隐藏时浏览器可能清零滚动量。只在返回同一选中行时恢复一次。
  const panePositions=new Map();
  MW.on('project',()=>panePositions.clear());
  function rememberPanes(mode){
    const selectors=mode==='pro'?['#scriptList','#codeInput','#tlScroll','#libBody','#inspBody']:
      mode==='avg'?['.avg-block-list','.avg-tree','.avg-tabs','#avgInspector']:[];
    if(!selectors.length)return;
    const offsets=selectors.flatMap(selector=>{
      const el=$(selector);return el?.clientHeight?[[selector,el.scrollLeft,el.scrollTop]]:[];
    });
    if(offsets.length)panePositions.set(mode,{line:MW.S.selection.line,offsets});
  }
  function restorePanes(mode){
    const saved=panePositions.get(mode);panePositions.delete(mode);
    if(!saved||saved.line!==MW.S.selection.line)return;
    for(const [selector,x,y] of saved.offsets){
      const el=$(selector);if(el){el.scrollLeft=x;el.scrollTop=y;}
    }
  }
  let switchRequest = 0;
  // 每个编辑页面（普通 / 专业 / AVG）记住自己的位置：切走时记下停在哪一行、哪一帧，切回来回到那里，而不是跟着别的模式改过的选中行。
  // 例：专业模式停在第 100 句 → 去普通模式改第 1 句 → 切回专业模式仍在第 100 句（普通模式再切回来也仍在第 1 句）。
  // 演出台不记：它始终跟着进来时选中的那一句（「加效果」就是给当前这句加）。
  // 换了工程 / 剧集就作废；上次那一行已经被删掉时不动，沿用当前选中行。
  const modeMemory = new Map();
  const MEMORY_MODES = ['normal', 'pro', 'avg'];
  MW.on('project', () => modeMemory.clear());
  const projectKey = () => `${(MW.S.source && MW.S.source.path) || ''}|${(MW.S.source && MW.S.source.episode) || (MW.S.doc && MW.S.doc.meta && MW.S.doc.meta.name) || ''}`;
  function rememberModePosition(mode) {
    if (!MEMORY_MODES.includes(mode) || !MW.S.doc) return;
    const line = Number(MW.S.selection.line) || 0;
    // 行锚跟着剧本增删迁移：在别的模式里删了几行，回来还落在原来那一句上
    modeMemory.set(mode, { line, time: Number(MW.S.time) || 0, project: projectKey(), ref: line && MW.lineRef ? MW.lineRef(line) : null });
  }
  /** 回到这个模式上次停的位置（只改状态，不在这里发事件：随后统一的 mode 事件会让各模式按新位置重画）；返回是否回去了 */
  function restoreModePosition(mode) {
    const mem = modeMemory.get(mode);
    if (!mem || mem.project !== projectKey() || !(mem.line > 0)) return false;
    // 记着行锚的按行锚找：找不到 = 那一句已经被删（或换了剧本），就不回，沿用当前选中行
    const line = mem.ref && MW.locateRef ? MW.locateRef(mem.ref) : mem.line;
    if (!(line > 0) || MW.getLine(line) == null) return false;
    MW.S.selection.line = line;
    if (MW.S.tl) MW.seekFrame(mem.time, { select: false });
    return true;
  }
  MW.ModeMemory = { remember: rememberModePosition, restore: restoreModePosition, get: (mode) => modeMemory.get(mode) || null, clear: () => modeMemory.clear() };
  MW.setMode = (mode) => {
    if (!MODES.includes(mode)) return;
    const prev = MW.S.mode;
    const request = ++switchRequest;
    if (prev==='stage' && MW.Perf?.pending) {
      return MW.Perf.pending.then(() => { if (request===switchRequest) return MW.setMode(mode); });
    }
    rememberPanes(prev);
    if (prev !== mode && MEMORY_MODES.includes(prev)) rememberModePosition(prev);
    if(prev==='avg'&&MW.Composer?.active)MW.Composer.exit();
    if (prev === 'avg' && mode !== 'avg' && MW.AVG) MW.AVG.exit();
    if (prev === 'stage' && mode !== 'stage') { MW.Composer.exit(); MW.Perf.exit(); }
    // 切模式清除所有焦点态；暂停播放。位置按模式记忆：回得到就回到这个模式上次停的那一行、那一帧
    // 切模式时收起悬着的行预览：它是某一行在某个模式里的临时浮窗，跟着模式走不会串到别的界面
    try { MW.Stage?.hideLinePreview?.(); } catch (e) {}
    clearFocus();
    MW.pause();
    MW.S.mode = mode;
    if (prev !== mode && MEMORY_MODES.includes(mode)) restoreModePosition(mode);
    localStorage.setItem('mw.mode', mode);
    document.body.dataset.mode = mode;
    $$('#modeSwitch button').forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    const ws = $('#workspace');
    ws.classList.toggle('no-library', false);
    // 专业模式时间轴默认显示层级普通轨道（点击父轨展开）；选「全轨道」时才展开全部。
    MW.S.ui.timelineMode ??= 'normal';
    $$('#tlModeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.tl === MW.S.ui.timelineMode));
    // 真重排 DOM（Tab 焦点序与视觉序一致）
    reorderCenter(mode);
    MW.emit('mode');
    if (mode === 'pro') {if(document.body.dataset.focusInsp==='1')setInspFold(false);autoSelectFirstSeg();}
    if (mode === 'avg' && MW.AVG){
      const saved=panePositions.get(mode);
      MW.AVG.enter(saved?.line===MW.S.selection.line);
    }
    if (mode === 'stage') MW.Composer.enter();
    scheduleLayout();
    // 只在用户没调过缩放时给专业模式一个默认值，切模式不再覆盖用户的选择
    if (mode === 'pro' && !localStorage.getItem('mw.tlZoom')) MW.Timeline.setZoom(74);
    MW.Workbench?.sync();
    restorePanes(mode);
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
      $$('#modeSwitch button').forEach((b) => {
        const on = b.dataset.mode === MW.S.mode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
      if (MW.S.mode === 'pro' || MW.S.mode === 'avg') { MW.S.ui.timelineMode = 'normal'; $$('#tlModeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.tl === 'normal')); }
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
    // 画布确实画了东西：云构建首次加载图片较慢，给解码/绘制留一点重试窗口，避免误报。
    const c = $('#stageCanvas');
    let painted = false, nz = 0;
    const samplePainted = () => {
      try {
        MW.Stage.draw(MW.S.time);
        const g = c.getContext('2d');
        const d = g.getImageData(0, 0, 40, 40).data;
        nz = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 8 || d[i + 1] > 8 || d[i + 2] > 8) nz++;
        painted = nz > 0;
      } catch (e) {}
      return painted;
    };
    samplePainted();
    for (let i = 0; !painted && i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      samplePainted();
    }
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
