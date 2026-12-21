/* Layer: domain
 * Responsibility: Unified command & keybinding registry + AbortController lifecycle scope helper.
 * Exposes: MW.Commands = { register, registerBulk, list, lookup, findByKey, dispatch, conflicts, formatKey, clear },
 *          MW.Lifecycle = { createScope }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});

  /* ---------------- AbortController 生命周期工具 ---------------- */
  function createScope(parentSignal) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const fallbacks = [];
    if (parentSignal && ctrl) {
      if (parentSignal.aborted) ctrl.abort(parentSignal.reason);
      else parentSignal.addEventListener('abort', () => ctrl.abort(parentSignal.reason), { once: true });
    }
    return {
      get signal() { return ctrl ? ctrl.signal : undefined; },
      get aborted() { return ctrl ? ctrl.signal.aborted : false; },
      on(target, type, fn, opts) {
        if (!target || typeof target.addEventListener !== 'function') return () => {};
        const o = typeof opts === 'boolean' ? { capture: opts } : (opts ? { ...opts } : {});
        if (ctrl) o.signal = ctrl.signal;
        target.addEventListener(type, fn, o);
        if (!ctrl) fallbacks.push(() => target.removeEventListener(type, fn, o));
        return () => target.removeEventListener(type, fn, o);
      },
      dispose() {
        if (ctrl && !ctrl.signal.aborted) ctrl.abort();
        while (fallbacks.length) {
          try { fallbacks.pop()(); } catch (_) {}
        }
      },
    };
  }

  /* ---------------- 统一命令与快捷键注册表 ---------------- */
  const registry = new Map();

  function normKeySpec(raw) {
    if (!raw) return '';
    const parts = String(raw).trim().split('+').map((s) => s.trim()).filter(Boolean);
    const mods = new Set();
    let key = '';
    for (const p of parts) {
      const low = p.toLowerCase();
      if (low === 'ctrl' || low === 'cmd' || low === 'mod' || low === 'control' || low === 'meta') mods.add('mod');
      else if (low === 'shift') mods.add('shift');
      else if (low === 'alt' || low === 'option') mods.add('alt');
      else key = low === 'space' ? ' ' : (low === 'esc' ? 'escape' : low);
    }
    const ordered = [];
    if (mods.has('mod')) ordered.push('mod');
    if (mods.has('alt')) ordered.push('alt');
    if (mods.has('shift')) ordered.push('shift');
    if (key) ordered.push(key);
    return ordered.join('+');
  }

  function eventToSpec(e) {
    const ordered = [];
    if (e.ctrlKey || e.metaKey) ordered.push('mod');
    if (e.altKey) ordered.push('alt');
    if (e.shiftKey) ordered.push('shift');
    const rawKey = String(e.key || '').toLowerCase();
    const key = rawKey === ' ' ? ' ' : (rawKey === 'esc' ? 'escape' : rawKey);
    if (key && !['control', 'meta', 'alt', 'shift'].includes(key)) ordered.push(key);
    return ordered.join('+');
  }

  function formatKey(raw) {
    if (!raw) return '';
    return String(raw).split('+').map((p) => {
      const s = p.trim();
      const low = s.toLowerCase();
      if (low === 'mod' || low === 'ctrl' || low === 'control') return 'Ctrl';
      if (low === 'shift') return 'Shift';
      if (low === 'alt') return 'Alt';
      if (low === 'escape' || low === 'esc') return 'Esc';
      if (low === 'space' || s === ' ') return 'Space';
      if (low === 'delete') return 'Delete';
      return s.length === 1 ? s.toUpperCase() : s;
    }).join('+');
  }

  function register(def) {
    if (!def || !def.id) return false;
    const keys = Array.isArray(def.keys) ? def.keys.filter(Boolean) : (def.keys ? [def.keys] : []);
    const item = {
      id: String(def.id),
      title: String(def.title || def.id),
      desc: String(def.desc || ''),
      category: String(def.category || '通用'),
      scope: String(def.scope || 'global'),
      keys,
      normKeys: keys.map(normKeySpec).filter(Boolean),
      when: typeof def.when === 'function' ? def.when : null,
      run: typeof def.run === 'function' ? def.run : null,
    };
    registry.set(item.id, item);
    return true;
  }

  function registerBulk(defs) {
    let n = 0;
    for (const d of defs || []) if (register(d)) n++;
    return n;
  }

  function lookup(id) {
    return registry.get(String(id || '')) || null;
  }

  function list(filter) {
    const out = [...registry.values()];
    if (!filter) return out;
    const scope = filter.scope ? String(filter.scope) : '';
    const category = filter.category ? String(filter.category) : '';
    const q = filter.q ? String(filter.q).trim().toLowerCase() : '';
    return out.filter((it) => {
      if (scope && it.scope !== scope) return false;
      if (category && it.category !== category) return false;
      if (q && !`${it.id} ${it.title} ${it.desc} ${it.keys.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function conflicts() {
    const byKey = new Map();
    const out = [];
    for (const item of registry.values()) {
      for (const nk of item.normKeys) {
        const listForKey = byKey.get(nk) || [];
        for (const other of listForKey) {
          if (other.scope === item.scope || other.scope === 'global' || item.scope === 'global') {
            out.push({ key: formatKey(nk), a: other.id, b: item.id, scopes: [other.scope, item.scope] });
          }
        }
        listForKey.push(item);
        byKey.set(nk, listForKey);
      }
    }
    return out;
  }

  function findByKey(e, scope = 'global') {
    const spec = eventToSpec(e);
    if (!spec) return null;
    for (const item of registry.values()) {
      if (!item.run) continue;
      if (item.scope !== scope && item.scope !== 'global') continue;
      if (!item.normKeys.includes(spec)) continue;
      if (item.when && !item.when(e)) continue;
      return item;
    }
    return null;
  }

  function dispatch(e, scope = 'global') {
    const item = findByKey(e, scope);
    if (!item) return false;
    e.preventDefault();
    e.stopPropagation();
    item.run(e);
    return true;
  }

  function clear() {
    registry.clear();
  }

  MW.Lifecycle = { createScope };
  MW.Commands = { register, registerBulk, list, lookup, findByKey, dispatch, conflicts, formatKey, normKeySpec, clear };
})();
