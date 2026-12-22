/* Layer: feature (timeline)
 * Responsibility: Premiere Pro-style customizable vertical tool rail on the left edge of the Pro Mode timeline.
 * Right-click (or bottom customize button) lets users toggle visible tools, persisted in localStorage.
 * Exposes: MW.Features.Timeline.createToolRail(deps) -> { init, sync, getTool, setTool, dispose }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  const STORAGE_KEY = 'mw.tlToolRail';
  const DEFAULT_TOOLS = ['select', 'razor', 'cut-playhead', 'cut-all', 'snap', 'marker', 'quick-jump', 'fit'];

  function createToolRail(deps) {
    const {
      $, esc, icon,
      onToolChange,
      onSplitPlayhead,
      onSplitAll,
      onToggleSnap,
      isSnapOn,
      onAddMarker,
      onQuickJump,
      onFit,
      onFocusSeg,
      onAddVideo,
      onAddTrack,
      onOpenSequence,
      onDuplicate,
      onDelete,
      onPerfEdit,
      onUndo,
      onRedo,
      onTogglePlay,
      isPlaying,
      onExport,
    } = deps;

    const TOOLS = [
      { id: 'select',       label: '选择工具（V）',         short: '选择',     icon: 'mouse-pointer', mode: true,  kbd: 'V' },
      { id: 'razor',        label: '剃刀裁切工具（C）',     short: '剃刀',     icon: 'scissors',      mode: true,  kbd: 'C' },
      { id: 'cut-playhead', label: '在播放头裁切（Ctrl+K）', short: '切当前',   icon: 'cut-list',      action: () => onSplitPlayhead?.(), kbd: 'Ctrl+K' },
      { id: 'cut-all',      label: '多轨全切（Ctrl+Shift+K）', short: '全轨切', icon: 'list-checks',   action: () => onSplitAll?.(),      kbd: 'Ctrl+Shift+K' },
      { id: 'snap',         label: '吸附开关（S）',         short: '吸附',     icon: 'magnet',        toggle: () => !!isSnapOn?.(), action: () => onToggleSnap?.(), kbd: 'S' },
      { id: 'marker',       label: '在播放头打标记（M）',   short: '打标',     icon: 'pin',           action: () => onAddMarker?.(),     kbd: 'M' },
      { id: 'quick-jump',   label: '定位轨道（Alt+G）',     short: '定位',     icon: 'search',        action: () => onQuickJump?.(),     kbd: 'Alt+G' },
      { id: 'fit',          label: '适应全片（\\）',        short: '适应',     icon: 'maximize',      action: () => onFit?.(),           kbd: '\\' },
      { id: 'focus-seg',    label: '选段放大',              short: '选段',     icon: 'zoom-in',       action: () => onFocusSeg?.() },
      { id: 'add-video',    label: '插入视频',              short: '加视频',   icon: 'film',          action: () => onAddVideo?.() },
      { id: 'add-track',    label: '添加自定义轨道',        short: '加轨道',   icon: 'layers',        action: () => onAddTrack?.() },
      { id: 'sequence',     label: '总剪辑台',              short: '剪辑台',   icon: 'panels-left-bottom', action: () => onOpenSequence?.() },
      { id: 'perf',         label: '在演出台编辑当前行',    short: '演出台',   icon: 'wand',          action: () => onPerfEdit?.() },
      { id: 'duplicate',    label: '复制选中句',            short: '复制',     icon: 'copy',          action: () => onDuplicate?.() },
      { id: 'delete',       label: '删除选中片段（Delete）', short: '删除',    icon: 'trash',         action: () => onDelete?.(),        kbd: 'Delete' },
      { id: 'undo',         label: '撤销（Ctrl+Z）',        short: '撤销',     icon: 'undo',          action: () => onUndo?.(),          kbd: 'Ctrl+Z' },
      { id: 'redo',         label: '重做（Ctrl+Shift+Z）',  short: '重做',     icon: 'redo',          action: () => onRedo?.(),          kbd: 'Ctrl+Shift+Z' },
      { id: 'play',         label: '播放 / 暂停（Space）',  short: '播放',     icon: 'play',          toggle: () => !!isPlaying?.(), action: () => onTogglePlay?.(), kbd: 'Space' },
      { id: 'export',       label: '导出工程 / 视频',       short: '导出',     icon: 'export',        action: () => onExport?.() },
    ];
    const TOOL_MAP = new Map(TOOLS.map((t) => [t.id, t]));
    const FALLBACK_ICON = { maximize: 'fullscreen' };

    let railEl = null;
    let activeTool = 'select';
    let visibleIds = loadVisible();
    let scope = null;
    let unsubs = [];

    function loadVisible() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (Array.isArray(raw)) {
          const clean = [...new Set(raw.filter((id) => TOOL_MAP.has(id)))];
          if (clean.length) return clean;
        }
      } catch (_) {}
      return [...DEFAULT_TOOLS];
    }

    function saveVisible(next) {
      const clean = [...new Set(next.filter((id) => TOOL_MAP.has(id)))];
      visibleIds = clean.length ? clean : ['select'];
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(visibleIds)); } catch (_) {}
      render();
    }

    function iconName(id) {
      return FALLBACK_ICON[id] || id;
    }

    function setTool(next) {
      const tool = next === 'razor' ? 'razor' : 'select';
      if (activeTool === tool) return tool;
      activeTool = tool;
      const wrap = $('#timelineWrap');
      if (wrap) wrap.dataset.tlTool = activeTool;
      sync();
      onToolChange?.(activeTool);
      return activeTool;
    }

    function sync() {
      if (!railEl) return;
      const wrap = $('#timelineWrap');
      if (wrap) wrap.dataset.tlTool = activeTool;
      railEl.querySelectorAll('[data-tl-rail-id]').forEach((btn) => {
        const def = TOOL_MAP.get(btn.dataset.tlRailId);
        if (!def) return;
        const on = def.mode ? activeTool === def.id : (def.toggle ? !!def.toggle() : false);
        btn.classList.toggle('active', on);
        if (def.mode || def.toggle) btn.setAttribute('aria-pressed', String(on));
        if (def.id === 'play') {
          const use = btn.querySelector('use');
          const nextHref = isPlaying?.() ? '#i-pause' : '#i-play';
          if (use && use.getAttribute('href') !== nextHref) use.setAttribute('href', nextHref);
        }
      });
    }

    function openCustomizeMenu(x, y) {
      if (!MW.showContext) return;
      const items = TOOLS.map((t) => {
        const on = visibleIds.includes(t.id);
        return {
          label: `${on ? '✓ ' : '　 '}${t.short} · ${t.label.replace(/（[^）]*）$/, '')}`,
          icon: iconName(t.icon),
          kbd: t.kbd || '',
          action: () => {
            if (on) {
              if (visibleIds.length <= 1) return MW.toast?.('至少保留一个工具按钮', 'warn', 1600);
              saveVisible(visibleIds.filter((id) => id !== t.id));
              if (activeTool === t.id) setTool('select');
            } else {
              // 保持目录定义顺序，避免界面图标乱跳。
              const want = new Set([...visibleIds, t.id]);
              saveVisible(TOOLS.map((x) => x.id).filter((id) => want.has(id)));
            }
          },
        };
      });
      items.push(
        { sep: true },
        { label: '恢复默认工具栏', icon: 'refresh', action: () => saveVisible([...DEFAULT_TOOLS]) },
        { label: '显示全部工具', icon: 'plus', action: () => saveVisible(TOOLS.map((t) => t.id)) },
      );
      MW.showContext(x, y, items);
    }

    function render() {
      if (!railEl) return;
      const btns = visibleIds.map((id) => {
        const t = TOOL_MAP.get(id);
        if (!t) return '';
        const pressedAttr = (t.mode || t.toggle) ? ' aria-pressed="false"' : '';
        return `<button type="button" class="tl-rail-btn${t.id === 'razor' ? ' is-razor' : ''}" data-tl-rail-id="${esc(t.id)}" title="${esc(t.label)}" aria-label="${esc(t.label)}"${pressedAttr}>${icon(iconName(t.icon))}</button>`;
      }).join('');
      railEl.innerHTML = `${btns}<span class="tl-rail-spacer" aria-hidden="true"></span><button type="button" class="tl-rail-btn tl-rail-more" data-tl-rail-more="1" title="自定义工具栏（也可右键工具栏）" aria-label="自定义时间轴工具栏">${icon('more')}</button>`;
      sync();
    }

    function bind() {
      if (scope) scope.abort();
      scope = new AbortController();
      const sig = { signal: scope.signal };
      railEl.addEventListener('click', (e) => {
        const more = e.target.closest('[data-tl-rail-more]');
        if (more) {
          const r = more.getBoundingClientRect();
          openCustomizeMenu(r.right + 4, Math.max(8, r.top - 120));
          return;
        }
        const btn = e.target.closest('[data-tl-rail-id]');
        if (!btn) return;
        const def = TOOL_MAP.get(btn.dataset.tlRailId);
        if (!def) return;
        if (def.mode) {
          const next = (def.id === 'razor' && activeTool === 'razor') ? 'select' : def.id;
          setTool(next);
          if (MW.toast) {
            MW.toast(next === 'razor' ? '剃刀工具已开启：点击片段即可在该位置裁切（V / Esc 返回选择）' : '已切换为选择工具', 'ok', 1600);
          }
        } else if (def.action) {
          def.action();
          sync();
        }
      }, sig);

      railEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openCustomizeMenu(e.clientX, e.clientY);
      }, sig);

      railEl.addEventListener('keydown', (e) => {
        const btns = [...railEl.querySelectorAll('.tl-rail-btn')];
        const idx = btns.indexOf(document.activeElement);
        if (idx < 0) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          btns[(idx + 1) % btns.length]?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          btns[(idx - 1 + btns.length) % btns.length]?.focus();
        }
      }, sig);

      unsubs.forEach((fn) => { try { fn(); } catch (_) {} });
      unsubs = [];
      if (MW.on) {
        for (const ev of ['playing', 'view', 'snap']) {
          const off = MW.on(ev, sync);
          if (typeof off === 'function') unsubs.push(off);
        }
      }
    }

    function init() {
      railEl = $('#tlToolRail');
      if (!railEl) return;
      render();
      bind();
    }

    function dispose() {
      unsubs.forEach((fn) => { try { fn(); } catch (_) {} });
      unsubs = [];
      if (scope) { scope.abort(); scope = null; }
    }

    return {
      init,
      sync,
      render,
      getTool: () => activeTool,
      setTool,
      openCustomizeMenu,
      tools: () => TOOLS.map((t) => ({ id: t.id, short: t.short, visible: visibleIds.includes(t.id) })),
      dispose,
    };
  }

  MW.Features.Timeline.createToolRail = createToolRail;
})();
