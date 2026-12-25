/* Layer: feature (composer)
 * Responsibility: 演出台 AE 风格「效果与预设」可搜索折叠分类树 + 用户动画预设（.ffx 思维：保存当前图层的
 *                 变换动画与局部特效堆栈，支持复用、重命名、导出/导入 JSON 与删除）。
 * Depends on: 注入的 esc / icon / getCatalog / getMotionPresets / fxConsole / onApply / onMenu
 * Exposes: MW.Features.Composer.createAeEffectsPanel(ctx) ->
 *          { html, bind, userPresets, saveUserPreset, deleteUserPreset, renameUserPreset, applyUserPreset, exportPresets, importPresets }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const STORE_KEY = 'mw.ae.userPresets.v1';
  const CLOSED_KEY = 'mw.ae.fxPanelClosed.v1';

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const val = JSON.parse(raw);
      return val != null ? val : fallback;
    } catch { return fallback; }
  }

  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  function createAeEffectsPanel(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const icon = ctx.icon || (() => '');
    const getCat = ctx.getCatalog || (() => null);
    const getMotionPresets = ctx.getMotionPresets || (() => []);
    const getInitials = ctx.initials || ((s) => String(s || '').toLowerCase());
    const closed = new Set(loadJson(CLOSED_KEY, []));
    let userList = loadJson(STORE_KEY, []);
    if (!Array.isArray(userList)) userList = [];

    function persistClosed() { saveJson(CLOSED_KEY, [...closed]); }
    function persistPresets() { saveJson(STORE_KEY, userList); }

    function matchQuery(item, qLow) {
      if (!qLow) return true;
      const hay = `${item.name || ''} ${item.id || ''} ${item.doc || ''} ${item.group || ''} ${item.alias || ''}`.toLowerCase();
      if (hay.includes(qLow)) return true;
      const ini = String(getInitials(item.name || '')).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (ini && ini.includes(qLow.replace(/\s+/g, ''))) return true;
      return false;
    }

    function sections(query) {
      const cat = getCat();
      const q = String(query || '').trim().toLowerCase();
      const out = [];

      const push = (id, title, badge, items, opts = {}) => {
        const hit = items.filter((it) => matchQuery({ ...it, group: title }, q));
        if (!hit.length && !opts.keepEmpty) return;
        out.push({ id, title, badge, items: hit, ...opts });
      };

      // 1. 用户保存的动画预设
      push('user', '我的动画预设', '★', userList.map((p) => ({
        kind: 'userPreset',
        id: p.id,
        name: p.name,
        doc: `${p.effects?.length || 0} 个效果 · ${p.hasAnim ? '含动画' : '静态'}`,
        drag: 'mw-user-preset:' + p.id,
        cmd: 'userPreset:' + p.id,
        badge: '★',
        badgeCls: 'is-mine',
      })), { keepEmpty: !q });

      // 2. 调整图层与常用变换预设
      push('common', '常用与变换预设', '◐', [
        { kind: 'adjustLayer', id: 'adjust.layer', name: '调整图层', alias: 'tztc adjustment', doc: '单层统一色相/饱和/曝光/对比/模糊/发光', drag: 'mw-adjust:layer', cmd: 'adjustLayer', badge: '◐', badgeCls: 'is-adj', global: true },
        { kind: 'memoryStack', id: 'memory.stack', name: '调整图层 · 回忆色调', alias: 'hysd memory retro', doc: '暖光低饱和发光预设', drag: 'mw-memory:stack', cmd: 'memoryStack', badge: '◐', badgeCls: 'is-adj', global: true },
        { kind: 'fx', id: 'transform.flipX', name: '水平翻转', alias: 'spfz flipx flip 镜像', doc: '独立效果图层：水平镜像下方画面', drag: 'mw-preset:transform.flipX', cmd: 'fx:transform.flipX', badge: '⇋', badgeCls: 'is-fx', global: true },
        { kind: 'fx', id: 'transform.flipY', name: '垂直翻转', alias: 'czfz flipy flip 镜像', doc: '独立效果图层：垂直镜像下方画面', drag: 'mw-preset:transform.flipY', cmd: 'fx:transform.flipY', badge: '⇵', badgeCls: 'is-fx', global: true },
      ]);

      // 3. 动作预设
      const motions = getMotionPresets();
      if (motions.length) {
        push('motion', '动作预设', '◆', motions.map((p) => ({
          kind: 'motion',
          id: p.id,
          name: p.name,
          doc: p.desc || '',
          drag: 'mw-motion:' + p.id,
          cmd: 'motionPreset:' + p.id,
          badge: '◆',
          badgeCls: 'is-motion',
        })));
      }

      // 4. 动态效果目录分组（AE 常用特效优先）
      if (cat && Array.isArray(cat.groups)) {
        const groups = cat.groups.filter((g) => g && !['video', 'flow'].includes(g.id));
        for (const g of groups) {
          const choices = (cat.effects || []).filter((e) => e && e.group === g.id && !['reset', 'clear', 'stop'].includes(e.kind));
          const isCine = g.id.startsWith('cine') && g.id !== 'cineAe';
          push('grp:' + g.id, g.name, isCine ? '✦' : 'fx', choices.map((e) => ({
            kind: 'fx',
            id: e.id,
            name: e.name,
            doc: MW.CommandZh?.help ? MW.CommandZh.help(e.doc || '') : (e.doc || ''),
            drag: 'mw-preset:' + e.id,
            cmd: 'fx:' + e.id,
            badge: e.tag === 'title' || e.sample ? 'T' : 'fx',
            badgeCls: String(e.id || '').startsWith('color.') ? 'is-color' : (e.tag === 'title' || e.sample ? 'is-text' : 'is-fx'),
            cineId: (g.id.startsWith('cine') && !g.id.endsWith('Ae')) ? e.id : '',
          })), { isCine });
        }

        // 5. 内置预设
        const builtin = (cat.items || [])
          .map((e, i) => ({ e, i }))
          .filter(({ e }) => e && e.kind === 'preset' && e.builtIn);
        if (builtin.length) {
          push('builtin', '内置预设', '★', builtin.map(({ e, i }) => ({
            kind: 'mine',
            id: e.effectId || ('preset-' + i),
            name: e.name,
            doc: '内置预设 · 点击或拖入时间轴',
            drag: 'mw-mine:' + i,
            cmd: 'mine:' + i,
            badge: '★',
            badgeCls: 'is-mine',
          })));
        }
        const mineItems = (cat.items || [])
          .map((e, i) => ({ e, i }))
          .filter(({ e }) => e && e.kind === 'preset' && !e.builtIn);
        if (mineItems.length) {
          push('mineCat', '单句预设库', '★', mineItems.map(({ e, i }) => ({
            kind: 'mine',
            id: e.effectId || ('mine-' + i),
            name: e.name,
            doc: '用户保存单句预设',
            drag: 'mw-mine:' + i,
            cmd: 'mine:' + i,
            badge: '★',
            badgeCls: 'is-mine',
          })));
        }
      }
      return out;
    }

    function html(query, sectionFilter) {
      const q = String(query || '').trim();
      const secList = sections(q).filter((s) => !sectionFilter || sectionFilter === '全部' || s.id === 'grp:' + sectionFilter || (sectionFilter === '变换预设' && s.id === 'common') || (sectionFilter === '我的预设' && (s.id === 'user' || s.id === 'mineCat' || s.id === 'builtin')));
      if (!secList.length) return '<p class="cm-fxp-empty">没有匹配的效果或预设；试试输入首字母（如 gs 高斯 / sx 色相 / hg 辉光 / zp 震屏）。</p>';

      return secList.map((s) => {
        const isOpen = !!q || !closed.has(s.id);
        const body = s.items.length
          ? (s.isCine
            ? `<div class="cm-presets sw-cine cm-fxp-swatches">${s.items.map((it) => `<button type="button" data-cm="${esc(it.cmd)}" data-fxp-kind="${esc(it.kind)}" data-fxp-id="${esc(it.id)}" data-preset-drag="${esc(it.id)}" draggable="true" title="${esc(it.doc)}"><canvas width="256" height="144" data-cine="${esc(it.cineId)}" aria-hidden="true"></canvas><span>${esc(it.name)}</span></button>`).join('')}</div>`
            : `<div class="cm-fxp-rows">${s.items.map((it) => `<button type="button" class="cm-fxp-row" data-cm="${esc(it.cmd)}" data-fxp-kind="${esc(it.kind)}" data-fxp-id="${esc(it.id)}" data-fxp-drag="${esc(it.drag)}" draggable="true" title="${esc(it.name)}${it.doc ? ' · ' + esc(it.doc) : ''}（点击应用，或拖到目标图层）"><em class="cm-fxp-badge ${esc(it.badgeCls || '')}" aria-hidden="true">${esc(it.badge || 'fx')}</em><span class="cm-fxp-name">${esc(it.name)}</span><span class="cm-fxp-sub">${esc(it.global ? '图层' : '')}</span></button>`).join('')}</div>`)
          : `<div class="cm-fxp-user-empty"><span>暂无自存动画预设</span><button type="button" class="mini" data-cm="saveAnimPreset">+ 保存当前层</button></div>`;
        return `<div class="cm-fxp-sec${isOpen ? ' open' : ''}" data-fxp-sec="${esc(s.id)}">
          <button type="button" class="cm-fxp-head" data-fxp-toggle="${esc(s.id)}" aria-expanded="${isOpen}">
            <span class="cm-fxp-arrow">${isOpen ? '▾' : '▸'}</span>
            <b>${esc(s.title)}</b>
            <small>${s.items.length}</small>
          </button>
          <div class="cm-fxp-body"${isOpen ? '' : ' hidden'}>${body}</div>
        </div>`;
      }).join('');
    }

    function toolbarHTML(query, sectionFilter) {
      const cat = getCat();
      const grps = (cat?.groups || []).filter((g) => g && !['video', 'flow'].includes(g.id));
      const opts = [['全部', '全部分类'], ...grps.map((g) => [g.id, g.name]), ['变换预设', '变换预设'], ['我的预设', '我的预设']]
        .map(([v, label]) => `<option value="${esc(v)}"${String(v) === String(sectionFilter) ? ' selected' : ''}>${esc(label)}</option>`).join('');
      return `<div class="cm-fxp-bar">
        <div class="cm-fxp-headbar">
          <b class="cm-fxp-title">效果和预设</b>
          <select id="cmGroup" aria-label="效果分类" title="筛选效果分类">${opts}</select>
          <details class="cm-fxp-menu">
            <summary class="cm-fxp-mini" title="效果和预设面板菜单" aria-label="效果和预设面板菜单">≡</summary>
            <div class="cm-fxp-menu-pop" role="menu">
              <button type="button" role="menuitem" data-fxp-expand="1" title="展开全部分类" aria-label="展开全部分类">展开全部分类</button>
              <button type="button" role="menuitem" data-fxp-expand="0" title="收起全部分类" aria-label="收起全部分类">收起全部分类</button>
              <hr>
              <button type="button" role="menuitem" data-cm="saveAnimPreset" title="把选中图层的效果堆栈和动画另存为可复用预设">${icon('save')}存为动画预设</button>
              <button type="button" role="menuitem" data-fxp-io="import" title="导入动画预设 JSON">导入预设 JSON…</button>
              <button type="button" role="menuitem" data-fxp-io="export" title="导出全部动画预设 JSON">导出预设 JSON…</button>
              <hr>
              <button type="button" role="menuitem" data-cm="quick" title="切换到单句效果与指令">单句效果与指令</button>
            </div>
          </details>
        </div>
        <div class="cm-fxp-search-wrap">
          ${icon('search')}
          <input id="cmSearch" placeholder="搜索效果 / 首字母 (gs/sx/hg)…" aria-label="搜索效果与预设" value="${esc(query || '')}">
          <button type="button" class="cm-fxp-clear" data-fxp-clear title="清空搜索" aria-label="清空搜索"${query ? '' : ' hidden'}>×</button>
        </div>
      </div>`;
    }

    function saveUserPreset(name, layer, effects, includeAnim) {
      const clean = String(name || '').trim().slice(0, 48);
      if (!clean || !layer) return null;
      const fxList = (effects || []).map((f) => ({
        name: f.name,
        fx: f.fx,
        p: structuredClone(f.p || {}),
        keys: structuredClone(f.keys || []),
        extra: structuredClone(f.extra || {}),
        hidden: !!f.hidden,
      }));
      const preset = {
        id: 'up-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        name: clean,
        effects: fxList,
        hasAnim: !!includeAnim,
        keys: includeAnim ? structuredClone(layer.keys || []) : null,
        animTracks: includeAnim && layer.extra?.animTracks ? structuredClone(layer.extra.animTracks) : null,
        createdAt: Date.now(),
      };
      userList.unshift(preset);
      persistPresets();
      return preset;
    }

    function deleteUserPreset(id) {
      const i = userList.findIndex((p) => p.id === id);
      if (i < 0) return false;
      userList.splice(i, 1);
      persistPresets();
      return true;
    }

    function renameUserPreset(id, name) {
      const p = userList.find((x) => x.id === id);
      const clean = String(name || '').trim().slice(0, 48);
      if (!p || !clean) return false;
      p.name = clean;
      persistPresets();
      return true;
    }

    function getPreset(id) { return userList.find((p) => p.id === id) || null; }

    function exportPresets() {
      const blob = new Blob([JSON.stringify({ format: 'mw-ae-presets', version: 1, items: userList }, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'moworkshop-ae-presets.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2500);
    }

    function importPresetsFromText(text) {
      const rawText = String(text || '').trim();
      if (!rawText) throw Error('预设文件内容为空');
      if (rawText.length > 2 * 1024 * 1024) throw Error('预设文件过大（上限 2 MB）');
      let parsed;
      try { parsed = JSON.parse(rawText); }
      catch { throw Error('无法解析预设 JSON，请检查文件是否损坏'); }
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : null);
      if (!arr) throw Error('无效的预设文件格式（需包含 items 数组）');
      if (arr.length > 200) throw Error('单次导入预设不能超过 200 个');
      let added = 0;
      for (const raw of arr) {
        if (!raw || typeof raw !== 'object' || !String(raw.name || '').trim()) continue;
        const id = raw.id && !userList.some((x) => x.id === raw.id) ? String(raw.id).slice(0, 80) : 'up-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
        userList.push({
          id,
          name: String(raw.name).trim().slice(0, 48),
          effects: Array.isArray(raw.effects) ? raw.effects.filter((x) => x && typeof x === 'object').slice(0, 40) : [],
          hasAnim: !!raw.hasAnim,
          keys: Array.isArray(raw.keys) ? raw.keys.slice(0, 2000) : null,
          animTracks: raw.animTracks && typeof raw.animTracks === 'object' ? raw.animTracks : null,
          createdAt: Number(raw.createdAt) || Date.now(),
        });
        added++;
      }
      if (!added) throw Error('未在文件中找到有效的动画预设条目');
      persistPresets();
      return added;
    }

    function setAllOpen(open) {
      if (open) closed.clear();
      else {
        for (const s of sections('')) closed.add(s.id);
      }
      persistClosed();
    }

    function toggleSection(id) {
      if (closed.has(id)) closed.delete(id);
      else closed.add(id);
      persistClosed();
    }

    return {
      toolbarHTML,
      html,
      toggleSection,
      setAllOpen,
      userPresets: () => userList.slice(),
      getPreset,
      saveUserPreset,
      deleteUserPreset,
      renameUserPreset,
      exportPresets,
      importPresetsFromText,
    };
  }

  MW.Features.Composer.createAeEffectsPanel = createAeEffectsPanel;
})();
