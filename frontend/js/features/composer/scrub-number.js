/* Layer: feature (composer)
 * Responsibility: AE 风格可拖拽数值输入（Scrubbable Number）：左右拖动按步长增减（Shift 10× / Alt·Ctrl 0.1×），
 *                 松开时统一提交；单击保持原输入框编辑；支持简单四则算式 + - * / () 回车求值。
 * Depends on: window.MW
 * Exposes: MW.Features.Composer.ScrubNumber = { bind, evalExpr, parseNumber, format }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const EXPR = /^[\d+\-*/().\s]+$/;
  function evalExpr(raw, fallback) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return fallback;
    if (Number.isFinite(Number(s))) return Number(s);
    if (!EXPR.test(s)) return fallback;
    let i = 0;
    const ws = () => { while (/\s/.test(s[i] || '')) i++; };
    let failed = false;
    function expr() {
      let v = term(); ws();
      while (!failed && (s[i] === '+' || s[i] === '-')) {
        const op = s[i++]; const r = term();
        v = op === '+' ? v + r : v - r; ws();
      }
      return v;
    }
    function term() {
      let v = factor(); ws();
      while (!failed && (s[i] === '*' || s[i] === '/')) {
        const op = s[i++]; const r = factor();
        if (op === '/' && r === 0) { failed = true; return NaN; }
        v = op === '*' ? v * r : v / r; ws();
      }
      return v;
    }
    function factor() {
      ws();
      if (s[i] === '+') { i++; return factor(); }
      if (s[i] === '-') { i++; return -factor(); }
      if (s[i] === '(') { i++; const v = expr(); ws(); if (s[i] === ')') i++; return v; }
      const start = i;
      while (/[\d.]/.test(s[i] || '')) i++;
      if (i === start) { failed = true; return NaN; }
      const n = Number(s.slice(start, i));
      if (!Number.isFinite(n)) { failed = true; return NaN; }
      return n;
    }
    try {
      const v = expr(); ws();
      if (failed || i !== s.length || !Number.isFinite(v)) return fallback;
      return v;
    } catch (e) { return fallback; }
  }

  function num(v, fb) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fb;
  }
  function attrNum(el, name) {
    const raw = el.getAttribute && el.getAttribute(name);
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  function decimalsOf(step) {
    const s = String(step);
    const dot = s.indexOf('.');
    return dot < 0 ? 0 : Math.min(4, s.length - dot - 1);
  }
  function clamp(n, lo, hi) {
    if (lo != null && n < lo) n = lo;
    if (hi != null && n > hi) n = hi;
    return n;
  }
  function format(n, el) {
    const step = num(el && el.dataset && el.dataset.step, 1);
    const digits = Math.max(0, Math.min(4, num(el && el.dataset && el.dataset.precision, decimalsOf(step))));
    const p = Math.pow(10, digits);
    const v = Math.round(n * p) / p;
    return String(Object.is(v, -0) ? 0 : v);
  }
  function parseNumber(raw, el, fallback = 0) {
    const fb = Number.isFinite(Number(fallback)) ? Number(fallback) : 0;
    const n = evalExpr(raw, NaN);
    const v = Number.isFinite(n) ? n : fb;
    return clamp(v, attrNum(el, 'min'), attrNum(el, 'max'));
  }
  function fire(el, type, detail) {
    try { el.dispatchEvent(new CustomEvent(type, { bubbles: true, detail })); } catch (e) {}
  }
  function stepOf(el) {
    return Math.abs(num(el.dataset && el.dataset.step, num(el.getAttribute('step'), 1))) || 1;
  }

  function bind(root, opts = {}) {
    if (!root || root.__mwScrubBound) return;
    root.__mwScrubBound = true;
    let active = null;
    let suppressClick = null;

    root.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.defaultPrevented) return;
      const el = e.target.closest && e.target.closest('input[data-scrub]');
      if (!el || el.disabled || el.readOnly) return;
      if (el.closest('#cmRack') && document.body.dataset.cmPage !== 'rack') return;
      const raw = el.value;
      const base = evalExpr(raw, NaN);
      active = {
        id: e.pointerId, el, x: e.clientX, y: e.clientY,
        base: Number.isFinite(base) ? base : num(el.dataset.scrubBase, 0),
        step: stepOf(el), moved: false, last: Number.isFinite(base) ? base : 0,
      };
    });

    window.addEventListener('pointermove', (e) => {
      const a = active;
      if (!a || a.id !== e.pointerId) return;
      const dx = e.clientX - a.x, dy = e.clientY - a.y;
      if (!a.moved) {
        if (Math.abs(dy) > 8 && Math.abs(dx) < 4) { active = null; return; }
        if (Math.abs(dx) < 4) return;
        a.moved = true;
        try { a.el.blur(); } catch (err) {}
        document.body.classList.add('cm-scrubbing');
        a.el.classList.add('is-scrubbing');
        if (opts.begin) opts.begin(a.el, a.base);
        fire(a.el, 'scrubstart', { value: a.base });
      }
      e.preventDefault();
      const mult = e.shiftKey ? 10 : (e.altKey || e.ctrlKey || e.metaKey ? 0.1 : 1);
      const raw = a.base + (dx / 2) * a.step * mult;
      const v = clamp(raw, attrNum(a.el, 'min'), attrNum(a.el, 'max'));
      a.last = v;
      a.el.value = format(v, a.el);
      if (opts.preview) opts.preview(a.el, v);
      fire(a.el, 'scrubpreview', { value: v });
    }, { passive: false });

    const finish = (e, cancelled) => {
      const a = active;
      if (!a || (e && a.id !== e.pointerId)) return;
      active = null;
      document.body.classList.remove('cm-scrubbing');
      a.el.classList.remove('is-scrubbing');
      if (!a.moved) return;
      suppressClick = a.el;
      setTimeout(() => { if (suppressClick === a.el) suppressClick = null; }, 0);
      const v = clamp(a.last, attrNum(a.el, 'min'), attrNum(a.el, 'max'));
      a.el.value = format(v, a.el);
      if (opts.end) opts.end(a.el, v);
      fire(a.el, 'scrubend', { value: v });
      if (!cancelled) {
        try { a.el.dispatchEvent(new Event('change', { bubbles: true })); } catch (err) {}
      }
      if (opts.done) opts.done(a.el, v);
      fire(a.el, 'scrubdone', { value: v });
    };
    window.addEventListener('pointerup', (e) => finish(e, false));
    window.addEventListener('pointercancel', (e) => finish(e, true));

    root.addEventListener('click', (e) => {
      if (suppressClick && e.target === suppressClick) {
        suppressClick = null;
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    // 输入框回车：支持算式求值并立即提交；拦截随后失焦产生的重复 change。
    root.addEventListener('keydown', (e) => {
      const el = e.target.closest && e.target.closest('input[data-scrub]');
      if (!el || e.key !== 'Enter' || e.isComposing) return;
      const n = evalExpr(el.value, NaN);
      if (!Number.isFinite(n)) return;
      e.preventDefault();
      e.stopPropagation();
      const v = clamp(n, attrNum(el, 'min'), attrNum(el, 'max'));
      el.value = format(v, el);
      try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (err) {}
      el._mwScrubSkipNativeChange = true;
      try { el.blur(); } catch (err) {}
    });
    root.addEventListener('input', (e) => {
      const el = e.target;
      if (el && el._mwScrubSkipNativeChange) el._mwScrubSkipNativeChange = false;
    }, true);
    root.addEventListener('change', (e) => {
      const el = e.target;
      if (!el || !el.matches || !el.matches('input[data-scrub]')) return;
      if (el._mwScrubSkipNativeChange) {
        el._mwScrubSkipNativeChange = false;
        e.stopImmediatePropagation();
        return;
      }
      if (!Number.isFinite(Number(el.value))) {
        const v = evalExpr(el.value, NaN);
        if (Number.isFinite(v)) el.value = format(clamp(v, attrNum(el, 'min'), attrNum(el, 'max')), el);
      }
    }, true);
  }

  MW.Features.Composer.ScrubNumber = Object.freeze({ bind, evalExpr, parseNumber, format });
})();
