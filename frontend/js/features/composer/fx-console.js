/* Layer: feature (composer)
 * Responsibility: 演出台时间轴 AE Video Copilot FX Console 式快捷特效面板（Ctrl+Space 呼出）：
 *                 - 支持中文名、英文 ID、分类名与中文拼音首字母搜索（如 sx→色相、bhd→饱和度、bg→曝光、tztc→调整图层、zp→震屏）。
 *                 - 动态读取 cat.effects / MW.Cine.adjustments / AePanels.motionPresets / 我的预设，零写死效果列表。
 *                 - 最近使用记录存 localStorage.mw.fxConsole.recent；Enter 立即添加并关闭，Shift+Enter 连续叠加不关闭。
 * Depends on: 注入的 esc / icon / getCatalog / getMotionPresets / getTarget / onApply
 * Exposes: MW.Features.Composer.createFxConsole(ctx) -> { open, close, toggle, isOpen, match, initials }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const RECENT_KEY = 'mw.fxConsole.recent';
  const MAX_RECENT = 8;
  const MAX_SHOW = 24;

  // 多音字与常用剪辑缩写补充（避免 Collator 分区因多音字导致搜不到常用词）
  const DISPLAY_INI = {
    'adjust.layer': 'tztc',
    'memory.stack': 'tztchysd',
    'color.exposure': 'bg',
    'transform.flipX': 'spfz',
    'transform.flipY': 'czfz',
  };
  const EXTRA_ALIASES = {
    'transform.flipX': ['spfz', 'flipx', 'flip', 'hflip', '水平翻转', '镜像', '翻转'],
    'transform.flipY': ['czfz', 'flipy', 'vflip', '垂直翻转', '镜像', '翻转'],
    'adjust.layer': ['tztc', 'tz', 'dtc', 'adj', 'adjustment', 'adjust'],
    'memory.stack': ['hysd', 'hy', 'memory', 'retro', '回忆', '复古'],
    'color.hue': ['sx', 'hue', 'sexiang', '色相'],
    'color.saturation': ['bhd', 'bh', 'sat', 'saturation', '饱和'],
    'color.exposure': ['bg', 'pg', 'exp', 'exposure', 'liangdu', 'ld', '曝光', '亮度'],
    'color.blur': ['mh', 'gs', 'blur', 'mohu', 'gauss', '高斯', '模糊'],
    'color.glow': ['fg', 'wg', 'glow', 'faguang', '发光', '辉光'],
    'fx.shake': ['zp', 'zd', 'shake', 'zhenping', '抖动', '震屏'],
    'fx.mono': ['hb', 'hd', 'mono', 'bw', '黑白', '灰度'],
    'fx.flash': ['sg', 'sb', 'flash', '闪光', '闪白'],
    'fx.vignette': ['aj', 'yj', 'vignette', '暗角'],
    'fx.glitch': ['gz', 'glitch', '故障'],
    'fx.zoomblur': ['jjmh', 'zbmh', 'zoomblur', '径向模糊'],
    'cine.gblur': ['gsmh', 'gblur', 'gaussian', 'blur', '高斯模糊', '模糊'],
    'cine.dropshadow': ['ty', 'yy', 'dropshadow', 'shadow', '投影', '阴影'],
    'cine.aeglow': ['hg', 'fg', 'glow', 'aeglow', '辉光', '发光'],
    'cine.chroma': ['rgb', 'sc', 'chroma', 'chromatic', '色差', '色散'],
    'cine.vignette': ['aj', 'yj', 'vignette', 'ccvignette', '暗角'],
    'cine.levels': ['sj', 'levels', '色阶'],
    'cine.tint': ['ssd', 'tint', '双色调', '着色'],
    'cine.mosaic': ['msk', 'mosaic', '马赛克', '像素化'],
    'cine.linearwipe': ['xxcc', 'linearwipe', 'wipe', '线性擦除', '擦除'],
    'cine.radialwipe': ['jxcc', 'radialwipe', '扇形擦除', '径向擦除'],
    'cine.turbulence': ['tlzh', 'turbulence', 'displace', '湍流置换', '扭曲'],
    'cine.ramp': ['jbdj', 'ramp', 'gradient', '渐变叠加', '渐变'],
  };

  const localInitialsCache = new Map();
  let localCollator = null;
  const starts = [...'阿八擦搭蛾发噶哈击喀垃妈拿哦啪七然撒塌挖昔压匝'];
  const latin = 'abcdefghjklmnopqrstwxyz';

  function initials(text) {
    const raw = String(text || '');
    if (MW.AvgTools?.initials) return MW.AvgTools.initials(raw);
    if (localInitialsCache.has(raw)) return localInitialsCache.get(raw);
    if (!localCollator) localCollator = new Intl.Collator('zh-CN-u-co-pinyin', { sensitivity: 'base' });
    const out = [...raw].map((ch) => {
      if (!/\p{Script=Han}/u.test(ch)) return ch.toLowerCase();
      let i = 0;
      for (let n = 1; n < starts.length; n++) {
        if (localCollator.compare(ch, starts[n]) < 0) break;
        i = n;
      }
      return latin[i];
    }).join('');
    localInitialsCache.set(raw, out);
    return out;
  }

  function compactIni(text) {
    return initials(text).replace(/[^a-z0-9]/g, '');
  }

  function loadRecent() {
    try {
      const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
    } catch (_) { return []; }
  }

  function saveRecent(key) {
    try {
      const list = [key, ...loadRecent().filter((x) => x !== key)].slice(0, MAX_RECENT);
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function isSubsequence(q, target) {
    let qi = 0;
    for (let i = 0; i < target.length && qi < q.length; i++) {
      if (target[i] === q[qi]) qi++;
    }
    return qi === q.length;
  }

  function scoreEntry(entry, rawQ) {
    const q = rawQ.trim().toLowerCase();
    if (!q) return 1;
    const qc = q.replace(/\s+/g, '');
    const nameL = entry.nameL;
    const idL = entry.idL;
    const ini = entry.ini;
    const aliases = entry.aliases;

    if (nameL === q || ini === qc || aliases.includes(qc)) return 1000;
    if (ini.startsWith(qc)) return 900 - Math.min(200, ini.length - qc.length);
    if (aliases.some((a) => a.startsWith(qc))) return 860;
    if (nameL.startsWith(q)) return 820;
    if (nameL.includes(q)) return 700 - nameL.indexOf(q);
    if (ini.includes(qc)) return 640 - ini.indexOf(qc);
    if (aliases.some((a) => a.includes(qc))) return 600;
    if (idL.includes(qc)) return 520;
    if (entry.groupL.includes(q) || entry.groupIni.includes(qc)) return 360;
    if (qc.length >= 2 && isSubsequence(qc, ini)) return 300 - ini.length;
    if (entry.docL.includes(q)) return 180;
    return 0;
  }

  function buildEntries(cat, motionPresets, userPresets) {
    const entries = [];
    const groupNames = new Map();
    for (const g of cat?.groups || []) groupNames.set(g.id, g.name || g.id);

    const push = (e) => {
      const nameL = String(e.name || '').toLowerCase();
      const idL = String(e.id || '').toLowerCase();
      const groupL = String(e.groupName || '').toLowerCase();
      const docL = String(e.doc || '').toLowerCase();
      const ini = DISPLAY_INI[e.id] || compactIni(e.name);
      const groupIni = compactIni(e.groupName || '');
      const extra = EXTRA_ALIASES[e.id] || [];
      const aliases = [...new Set([...extra.map((x) => x.toLowerCase()), idL.split('.').pop() || ''])].filter(Boolean);
      entries.push({ ...e, nameL, idL, groupL, docL, ini, groupIni, aliases });
    };

    push({
      key: 'adjust:layer',
      kind: 'adjustLayer',
      id: 'adjust.layer',
      name: '调整图层',
      groupName: '常用合成',
      doc: '单层集中调节色相/饱和度/曝光/对比度/模糊/发光，作用于下方全部图层',
      badge: '◐',
      badgeCls: 'adj',
      global: true,
    });
    push({
      key: 'preset:memoryStack',
      kind: 'memoryStack',
      id: 'memory.stack',
      name: '调整图层 · 回忆色调',
      groupName: '常用合成',
      doc: '创建低饱和暖光发光调整图层（不拆分成多个色相/饱和度层）',
      badge: '◐',
      badgeCls: 'adj',
      global: true,
    });
    push({
      key: 'flip:flipX',
      kind: 'fx',
      id: 'transform.flipX',
      name: '水平翻转',
      groupName: '变换预设',
      doc: '新增独立特效图层：水平镜像下方全部画面，可单独启停、排序与裁剪时间区间',
      badge: '⇋',
      badgeCls: 'fx',
      global: true,
    });
    push({
      key: 'flip:flipY',
      kind: 'fx',
      id: 'transform.flipY',
      name: '垂直翻转',
      groupName: '变换预设',
      doc: '新增独立特效图层：垂直镜像下方全部画面，可单独启停、排序与裁剪时间区间',
      badge: '⇵',
      badgeCls: 'fx',
      global: true,
    });

    const seenFx = new Set();
    for (const fx of cat?.effects || []) {
      if (!fx || !fx.id || seenFx.has(fx.id)) continue;
      seenFx.add(fx.id);
      const isColor = !!MW.Cine?.adjustments?.has(fx.id) || String(fx.id).startsWith('color.');
      const isTitle = fx.tag === 'title' || !!fx.sample;
      push({
        key: (isColor ? 'color:' : 'fx:') + fx.id,
        kind: isColor ? 'color' : 'fx',
        id: fx.id,
        name: fx.name || fx.id,
        groupName: groupNames.get(fx.group) || (isColor ? '调色与光效' : isTitle ? '文字演出' : '演出效果'),
        doc: fx.doc || '',
        badge: isTitle ? 'T' : 'fx',
        badgeCls: isColor ? 'color' : isTitle ? 'text' : 'fx',
        global: !isColor && !String(fx.id).startsWith('act.'),
      });
    }

    for (const mp of motionPresets || []) {
      push({
        key: 'motion:' + mp.id,
        kind: 'motion',
        id: 'motion.' + mp.id,
        name: mp.name,
        groupName: '动作预设',
        doc: mp.desc || '',
        badge: '◆',
        badgeCls: 'motion',
        global: false,
      });
    }

    const items = cat?.items || [];
    items.forEach((it, idx) => {
      if (!it || it.kind === 'template') return;
      push({
        key: 'mine:' + (it.id || idx),
        kind: 'mine',
        idx,
        id: it.effectId || ('mine.' + idx),
        name: it.name || it.effectId || '预设',
        groupName: '我的预设',
        doc: it.builtIn ? '内置预设' : '用户保存预设',
        badge: '★',
        badgeCls: 'mine',
        global: true,
      });
    });

    for (const up of userPresets || []) {
      if (!up || !up.id) continue;
      push({
        key: 'userPreset:' + up.id,
        kind: 'userPreset',
        presetId: up.id,
        id: 'user.' + up.id,
        name: up.name || '动画预设',
        groupName: '我的动画预设',
        doc: `${up.effects?.length || 0} 个效果 · ${up.hasAnim ? '含动画' : '静态'}`,
        badge: '★',
        badgeCls: 'mine',
        global: false,
      });
    }

    return entries;
  }

  function createFxConsole(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const getCatalog = ctx.getCatalog || (() => null);
    const getMotionPresets = ctx.getMotionPresets || (() => []);
    const getTarget = ctx.getTarget || (() => null);
    const onApply = ctx.onApply || (() => {});

    const getUserPresets = ctx.getUserPresets || (() => []);
    let overlay = null;
    let query = '';
    let activeIdx = 0;
    let entries = [];
    let visible = [];
    let prevFocus = null;

    function filtered() {
      const q = query.trim();
      const recent = loadRecent();
      const recentRank = new Map(recent.map((k, i) => [k, recent.length - i]));
      if (!q) {
        const picked = [];
        const used = new Set();
        for (const k of recent) {
          const hit = entries.find((e) => e.key === k);
          if (hit && !used.has(hit.key)) { picked.push({ entry: hit, recent: true }); used.add(hit.key); }
        }
        const defaults = ['adjust:layer', 'color:color.hue', 'color:color.saturation', 'color:color.exposure', 'color:color.blur', 'color:color.glow', 'preset:memoryStack', 'flip:flipX', 'flip:flipY', 'fx:fx.shake', 'fx:cine.sill', 'fx:cine.rain', 'fx:cine.dust', 'fx:cine.plume'];
        for (const k of defaults) {
          const hit = entries.find((e) => e.key === k);
          if (hit && !used.has(hit.key)) { picked.push({ entry: hit, recent: false }); used.add(hit.key); }
        }
        for (const e of entries) {
          if (picked.length >= MAX_SHOW) break;
          if (!used.has(e.key)) { picked.push({ entry: e, recent: false }); used.add(e.key); }
        }
        return picked.slice(0, MAX_SHOW);
      }
      return entries
        .map((e) => ({ entry: e, s: scoreEntry(e, q), r: recentRank.get(e.key) || 0, recent: recentRank.has(e.key) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || b.r - a.r || a.entry.name.length - b.entry.name.length)
        .slice(0, MAX_SHOW);
    }

    function renderList() {
      if (!overlay) return;
      visible = filtered();
      if (activeIdx >= visible.length) activeIdx = Math.max(0, visible.length - 1);
      const listEl = overlay.querySelector('.cm-fxc-list');
      const countEl = overlay.querySelector('.cm-fxc-count');
      const target = getTarget();
      const targetName = target ? target.name : '未选中图层';
      if (countEl) {
        countEl.textContent = query.trim()
          ? `匹配 ${visible.length} 项`
          : (visible.some((x) => x.recent) ? '最近使用 · 常用推荐' : '常用推荐');
      }
      if (!visible.length) {
        listEl.innerHTML = `<div class="cm-fxc-empty">未找到「${esc(query)}」对应的特效，试试输入首字母（如 sx、bhd、bg、zp、tztc）</div>`;
        return;
      }
      const qLow = query.trim().toLowerCase().replace(/\s+/g, '');
      listEl.innerHTML = visible.map((row, idx) => {
        const e = row.entry;
        const hitIni = qLow && e.ini.includes(qLow);
        const dest = e.global ? '新建图层' : `→ ${targetName}`;
        return `<button type="button" class="cm-fxc-item${idx === activeIdx ? ' on' : ''}" data-fxc-idx="${idx}" role="option" aria-selected="${idx === activeIdx}">
          <em class="cm-fxc-badge is-${esc(e.badgeCls)}" aria-hidden="true">${esc(e.badge)}</em>
          <span class="cm-fxc-main">
            <b>${esc(e.name)}${row.recent ? '<small class="cm-fxc-rec">最近</small>' : ''}</b>
            <small class="cm-fxc-doc">${esc(e.groupName)}${e.doc ? ' · ' + esc(e.doc) : ''}</small>
          </span>
          <span class="cm-fxc-ini${hitIni ? ' hit' : ''}">${esc(e.ini)}</span>
          <span class="cm-fxc-dest">${esc(dest)}</span>
        </button>`;
      }).join('');
      const onEl = listEl.querySelector('.cm-fxc-item.on');
      if (onEl) onEl.scrollIntoView({ block: 'nearest' });
    }

    function applyIndex(idx, keepOpen = false) {
      const row = visible[idx];
      if (!row) return;
      saveRecent(row.entry.key);
      if (!keepOpen) close();
      try {
        onApply(row.entry);
      } catch (err) {
        MW.toast?.(err?.message || String(err), 'warn');
      }
      if (keepOpen) renderList();
    }

    function close() {
      if (!overlay) return;
      overlay.remove();
      overlay = null;
      window.removeEventListener('keydown', onWinKey, true);
      if (prevFocus && typeof prevFocus.focus === 'function') {
        try { prevFocus.focus({ preventScroll: true }); } catch (_) {}
      }
      prevFocus = null;
    }

    function onWinKey(e) {
      if (!overlay) return;
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.code === 'Space' || e.key === ' ')) {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (!visible.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % visible.length;
        renderList();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeIdx = (activeIdx - 1 + visible.length) % visible.length;
        renderList();
      } else if (e.key === 'Home') {
        e.preventDefault();
        activeIdx = 0;
        renderList();
      } else if (e.key === 'End') {
        e.preventDefault();
        activeIdx = visible.length - 1;
        renderList();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        applyIndex(activeIdx, !!e.shiftKey);
      }
    }

    function open() {
      const cat = getCatalog();
      if (!cat) {
        MW.toast?.('效果目录尚未加载完成', 'warn');
        return;
      }
      if (overlay) {
        const inp = overlay.querySelector('.cm-fxc-input');
        if (inp) { inp.focus(); inp.select(); }
        return;
      }
      prevFocus = document.activeElement;
      entries = buildEntries(cat, getMotionPresets(), getUserPresets());
      query = '';
      activeIdx = 0;

      overlay = document.createElement('div');
      overlay.id = 'cmFxConsole';
      overlay.className = 'cm-fxc-backdrop';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', 'FX 控制台');
      overlay.innerHTML = `<div class="cm-fxc-box">
        <div class="cm-fxc-top">
          <em class="cm-fxc-logo" aria-hidden="true">fx</em>
          <input type="text" class="cm-fxc-input" autocomplete="off" spellcheck="false" placeholder="搜索特效或首字母（sx 色相 / bhd 饱和度 / bg 曝光 / tztc 调整图层）" aria-label="搜索特效">
          <span class="cm-fxc-kbd">Ctrl+Space</span>
        </div>
        <div class="cm-fxc-meta"><span class="cm-fxc-count"></span><span class="grow"></span><span>↑↓ 选择 · Enter 添加 · Shift+Enter 连续添加 · Esc 关闭</span></div>
        <div class="cm-fxc-list" role="listbox"></div>
      </div>`;
      document.body.appendChild(overlay);
      window.addEventListener('keydown', onWinKey, true);

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) { close(); return; }
        const btn = e.target.closest('[data-fxc-idx]');
        if (btn) applyIndex(+btn.dataset.fxcIdx, !!e.shiftKey);
      });
      overlay.addEventListener('pointermove', (e) => {
        const btn = e.target.closest('[data-fxc-idx]');
        if (!btn) return;
        const idx = +btn.dataset.fxcIdx;
        if (idx !== activeIdx && overlay) {
          activeIdx = idx;
          overlay.querySelectorAll('.cm-fxc-item').forEach((el, i) => {
            const on = i === activeIdx;
            el.classList.toggle('on', on);
            el.setAttribute('aria-selected', String(on));
          });
        }
      });
      const input = overlay.querySelector('.cm-fxc-input');
      input.addEventListener('input', () => {
        query = input.value;
        activeIdx = 0;
        renderList();
      });

      renderList();
      requestAnimationFrame(() => input.focus());
    }

    function toggle() {
      if (overlay) close();
      else open();
    }

    return {
      open,
      close,
      toggle,
      isOpen: () => !!overlay,
      initials,
      match: (q, cat) => buildEntries(cat || getCatalog(), getMotionPresets(), getUserPresets()).filter((e) => scoreEntry(e, q) > 0),
    };
  }

  MW.Features.Composer.createFxConsole = createFxConsole;
})();
