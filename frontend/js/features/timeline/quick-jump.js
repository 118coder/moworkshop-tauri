/* Layer: feature (timeline)
 * Responsibility: Below-fold track hint pill + searchable track Quick-Jump popover using AbortController lifecycle scope.
 * Exposes: MW.Features.Timeline.createQuickJump(deps) -> { updateFoldHint, open, close, jumpToLane, flashLane, dispose }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createQuickJump(deps) {
    const {
      $, esc, clamp,
      getScrollEl, getLanesEl, getGutterEl,
      buildHierarchy, nodeExpanded, expandedNodes,
      readLayerMode, writeLayerMode, isAuxLayerKey,
      TrackState, countItemsForLane, render,
      onAddCustomTrack,
    } = deps;

    let foldHintEl = null;
    let quickJumpEl = null;
    let scope = null;
    let prevFocus = null;

    function ensureFoldHint() {
      const wrap = $('#timelineWrap');
      if (!wrap) return null;
      if (!foldHintEl || !foldHintEl.isConnected) {
        foldHintEl = document.createElement('button');
        foldHintEl.type = 'button';
        foldHintEl.id = 'tlFoldHint';
        foldHintEl.className = 'tl-fold-hint';
        foldHintEl.hidden = true;
        foldHintEl.title = '查看并快速跳转到屏幕下方或折叠中的轨道（Alt+G）';
        foldHintEl.onclick = () => open('');
        wrap.appendChild(foldHintEl);
      }
      return foldHintEl;
    }

    function updateFoldHint() {
      const qjBtn = $('#tlQuickJumpBtn');
      const hint = ensureFoldHint();
      const scrollEl = getScrollEl();
      const lanesEl = getLanesEl();
      if (!scrollEl || !lanesEl) {
        if (hint) hint.hidden = true;
        return;
      }
      const viewBottom = scrollEl.scrollTop + scrollEl.clientHeight;
      let below = 0;
      lanesEl.querySelectorAll('.tl-lane:not([hidden])').forEach((ln) => {
        if (ln.offsetTop >= viewBottom - 8) below++;
      });
      const hiddenByFold = lanesEl.querySelectorAll('.tl-lane[hidden]').length;
      if (qjBtn) {
        qjBtn.classList.toggle('has-hidden', below > 0 || hiddenByFold > 0);
        qjBtn.textContent = below > 0 ? `定位轨道 · ↓${below}` : (hiddenByFold > 0 ? `定位轨道 · +${hiddenByFold}` : '定位轨道');
      }
      if (hint) {
        if (below > 0) {
          hint.textContent = `↓ 下方还有 ${below} 条轨道 · 快速定位`;
          hint.hidden = false;
        } else {
          hint.hidden = true;
        }
      }
    }

    function flashLane(laneId) {
      const lanesEl = getLanesEl();
      const gutterEl = getGutterEl();
      const scrollEl = getScrollEl();
      if (!lanesEl || !gutterEl || !scrollEl) return;
      const laneEl = lanesEl.querySelector(`.tl-lane[data-lane="${CSS.escape(laneId)}"]`);
      const labelEl = laneId === 'main'
        ? gutterEl.querySelector('.lane-label[data-group="root"]')
        : gutterEl.querySelector(`.lane-label[data-lane-id="${CSS.escape(laneId)}"]`);
      if (laneEl) {
        scrollEl.scrollTop = Math.max(0, laneEl.offsetTop - Math.max(0, (scrollEl.clientHeight - laneEl.offsetHeight) / 2));
        gutterEl.scrollTop = scrollEl.scrollTop;
        laneEl.classList.remove('tl-lane-flash');
        void laneEl.offsetWidth;
        laneEl.classList.add('tl-lane-flash');
        setTimeout(() => laneEl.classList.remove('tl-lane-flash'), 900);
      }
      if (labelEl) {
        labelEl.classList.remove('tl-lane-flash');
        void labelEl.offsetWidth;
        labelEl.classList.add('tl-lane-flash');
        setTimeout(() => labelEl.classList.remove('tl-lane-flash'), 900);
      }
      updateFoldHint();
    }

    function jumpToLane(targetId) {
      const id = String(targetId || '').trim();
      if (!id) return false;
      const tree = buildHierarchy();
      const allTracks = MW.S.ui.timelineMode === 'pro';
      let foundParent = null;
      let foundGroup = false;
      const search = (node, parentKey) => {
        if (!node) return false;
        if (node.id === id) {
          if (node.kind === 'group') foundGroup = true;
          foundParent = parentKey;
          return true;
        }
        if (node.children) {
          const myKey = node.kind === 'root' ? 'root' : (node.kind === 'group' ? node.group : parentKey);
          for (const c of node.children) {
            if (search(c, myKey)) {
              if (!foundGroup && myKey) expandedNodes.set(myKey, true);
              return true;
            }
          }
        }
        return false;
      };
      search(tree.root, null);
      if (foundGroup) expandedNodes.set(id.replace(/^group:/, ''), true);
      if (id.startsWith('layer:')) {
        const lm = readLayerMode();
        if (lm.mode === 'hide' && isAuxLayerKey(id.slice(6))) writeLayerMode('all', '');
        if (lm.mode === 'focus' && lm.focus !== id.slice(6)) writeLayerMode('all', '');
      }
      const filterEl = $('#tlFilter');
      if (filterEl && filterEl.value && !allTracks) filterEl.value = '';
      if (!allTracks && foundParent && foundParent !== 'root') expandedNodes.set('root', true);
      render();
      requestAnimationFrame(() => {
        const lanesEl = getLanesEl();
        const dest = foundGroup
          ? (lanesEl?.querySelector(`[data-group="${CSS.escape(id.replace(/^group:/, ''))}"]`)?.dataset.lane || 'main')
          : id;
        flashLane(dest);
      });
      return true;
    }

    function close(restoreFocus = false) {
      if (quickJumpEl) quickJumpEl.hidden = true;
      const btn = $('#tlQuickJumpBtn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
      if (restoreFocus && prevFocus && prevFocus !== document.body && document.contains(prevFocus) && prevFocus.getClientRects?.().length) {
        try { prevFocus.focus({ preventScroll: true }); } catch (_) {}
      }
      prevFocus = null;
    }

    function renderList(qRaw) {
      if (!quickJumpEl) return;
      const q = String(qRaw || '').trim().toLowerCase();
      const tree = buildHierarchy();
      const allTracks = MW.S.ui.timelineMode === 'pro';
      const ts = TrackState.read();
      const items = [];
      const walk = (node, groupKey, isSub) => {
        if (!node) return;
        if (node.kind === 'root' || node.kind === 'group') {
          const exp = nodeExpanded(node, allTracks);
          items.push({
            id: node.id,
            name: node.name,
            group: node.group || groupKey || 'root',
            isSub: false,
            expanded: exp,
            isGroup: node.kind === 'group',
            count: node.kind === 'root' ? countItemsForLane('main') : (node.children || []).length,
          });
          for (const c of node.children || []) walk(c, node.group || groupKey, true);
        } else {
          const isTrk = node.id.startsWith('trk:');
          const st = isTrk ? (ts[Number(node.id.slice(4))] || {}) : {};
          items.push({
            id: node.id,
            name: node.name,
            group: st.custom ? 'custom' : (groupKey || 'root'),
            isSub,
            count: countItemsForLane(node.id),
            mute: !!st.mute,
            lock: !!st.lock,
          });
        }
      };
      for (const o of tree.outer) walk(o, 'root', false);
      walk(tree.root, 'root', false);
      const filtered = q ? items.filter((it) => it.name.toLowerCase().includes(q) || it.id.toLowerCase().includes(q)) : items;
      const listEl = quickJumpEl.querySelector('.tl-qj-list');
      if (!filtered.length) {
        listEl.innerHTML = '<div class="tl-qj-empty">没有匹配的轨道</div>';
        return;
      }
      listEl.innerHTML = filtered.map((it, idx) => {
        const tags = [];
        if (it.isGroup && !it.expanded) tags.push('<span class="tl-qj-tag accent">折叠</span>');
        if (it.mute) tags.push('<span class="tl-qj-tag">停用</span>');
        if (it.lock) tags.push('<span class="tl-qj-tag warn">锁定</span>');
        const cntLabel = it.isGroup ? `${it.count} 轨` : (it.count ? `${it.count}` : '');
        if (cntLabel) tags.push(`<span class="tl-qj-tag">${cntLabel}</span>`);
        return `<button type="button" id="tlQjOpt_${idx}" class="tl-qj-item${it.isSub ? ' is-sub' : ''}${idx === 0 ? ' is-cur' : ''}" data-qj-id="${esc(it.id)}" data-qj-group="${esc(it.group)}" role="option" aria-selected="${idx === 0}"><i class="tl-qj-dot"></i><span class="tl-qj-name">${esc(it.name)}</span>${tags.join('')}</button>`;
      }).join('');
      const inpEl = quickJumpEl.querySelector('input');
      if (inpEl) inpEl.setAttribute('aria-activedescendant', filtered.length ? 'tlQjOpt_0' : '');
      listEl.querySelectorAll('[data-qj-id]').forEach((b) => {
        b.onclick = () => {
          const id = b.dataset.qjId;
          close();
          jumpToLane(id);
        };
      });
    }

    function open(query = '') {
      if (MW.S.mode !== 'pro') return false;
      if (!quickJumpEl || !quickJumpEl.contains(document.activeElement)) prevFocus = document.activeElement;
      if (!quickJumpEl) {
        quickJumpEl = document.createElement('div');
        quickJumpEl.id = 'tlQuickJumpPop';
        quickJumpEl.className = 'tl-qj-pop';
        quickJumpEl.setAttribute('role', 'dialog');
        quickJumpEl.setAttribute('aria-label', '快速定位轨道');
        quickJumpEl.hidden = true;
        quickJumpEl.innerHTML = `<div class="tl-qj-head"><input type="text" placeholder="输入轨道名 / 图层 / 轨号…" autocomplete="off" aria-label="筛选轨道"><button type="button" class="tl-cp-close" data-qj-close aria-label="关闭">×</button></div>
          <div class="tl-qj-list" role="listbox"></div>
          <div class="tl-qj-foot">
            <button type="button" data-qj-act="expandAll">展开全部</button>
            <button type="button" data-qj-act="collapseAll">收起分组</button>
            <button type="button" data-qj-act="addCustom">+ 自定义轨</button>
          </div>`;
        document.body.appendChild(quickJumpEl);
        scope = MW.Lifecycle?.createScope ? MW.Lifecycle.createScope() : null;
        const inp = quickJumpEl.querySelector('input');
        quickJumpEl.querySelector('[data-qj-close]').onclick = () => close(true);
        quickJumpEl.querySelectorAll('[data-qj-act]').forEach((b) => {
          b.onclick = () => {
            const act = b.dataset.qjAct;
            if (act === 'expandAll') {
              MW.S.ui.timelineMode = 'pro';
              expandedNodes.set('root', true);
              for (const g of ['special', 'normal-sprite', 'bubble', 'persistent-sprite', 'sfx', 'music']) expandedNodes.set(g, true);
              render();
              renderList(inp.value);
            } else if (act === 'collapseAll') {
              MW.S.ui.timelineMode = 'normal';
              expandedNodes.set('root', false);
              for (const g of ['special', 'normal-sprite', 'bubble', 'persistent-sprite', 'sfx', 'music']) expandedNodes.set(g, false);
              render();
              close();
            } else if (act === 'addCustom') {
              close();
              onAddCustomTrack?.();
            }
          };
        });
        inp.oninput = () => renderList(inp.value);
        inp.onkeydown = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
          if (e.isComposing || e.keyCode === 229) return;
          const items = [...quickJumpEl.querySelectorAll('.tl-qj-item')];
          if (!items.length) return;
          const curIdx = items.findIndex((x) => x.classList.contains('is-cur'));
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = e.key === 'ArrowDown' ? (curIdx + 1) % items.length : (curIdx <= 0 ? items.length - 1 : curIdx - 1);
            items.forEach((x, i) => {
              const on = i === next;
              x.classList.toggle('is-cur', on);
              x.setAttribute('aria-selected', String(on));
            });
            inp.setAttribute('aria-activedescendant', items[next].id || '');
            items[next].scrollIntoView({ block: 'nearest' });
          } else if (e.key === 'Enter') {
            e.preventDefault();
            (items[Math.max(0, curIdx)] || items[0]).click();
          }
        };
        const onOutside = (e) => {
          if (!quickJumpEl || quickJumpEl.hidden) return;
          if (quickJumpEl.contains(e.target) || e.target.closest?.('#tlQuickJumpBtn, #tlFoldHint')) return;
          close();
        };
        if (scope) scope.on(document, 'pointerdown', onOutside, true);
        else document.addEventListener('pointerdown', onOutside, true);
      }
      const btn = $('#tlQuickJumpBtn');
      const anchor = btn || $('#timelineWrap');
      const r = anchor.getBoundingClientRect();
      quickJumpEl.hidden = false;
      const popH = Math.min(420, window.innerHeight - 24);
      const left = clamp(r.left, 8, window.innerWidth - 318);
      const top = r.top > popH + 16 ? r.top - popH - 6 : clamp(r.bottom + 6, 8, window.innerHeight - popH - 8);
      quickJumpEl.style.left = left + 'px';
      quickJumpEl.style.top = top + 'px';
      if (btn) btn.setAttribute('aria-expanded', 'true');
      const inp = quickJumpEl.querySelector('input');
      inp.value = String(query || '');
      renderList(inp.value);
      requestAnimationFrame(() => { inp.focus(); inp.select(); });
      return true;
    }

    function dispose() {
      if (scope) { scope.dispose(); scope = null; }
      if (quickJumpEl) { quickJumpEl.remove(); quickJumpEl = null; }
      if (foldHintEl) { foldHintEl.remove(); foldHintEl = null; }
    }

    return { updateFoldHint, open, close, jumpToLane, flashLane, dispose };
  }

  MW.Features.Timeline.createQuickJump = createQuickJump;
})();
