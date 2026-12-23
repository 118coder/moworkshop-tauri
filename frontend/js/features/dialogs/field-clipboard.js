/* Layer: feature (dialogs · field-clipboard)
 * Responsibility: 原生右键菜单的字段剪贴板辅助：识别文本类输入框、读取选区、复制/剪切/粘贴（含 contenteditable 与降级）。
 * Depends on: window.MW（toast）。
 * Exposes: MW.Features.Dialogs.createFieldClipboard(ctx) -> { fieldTarget, fieldSelected, copyToClipboard, cutFieldText, pasteFieldText }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Dialogs = MW.Features.Dialogs || {};

  function createFieldClipboard(ctx) {
    const MW = ctx.MW;

    const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number', 'date', 'datetime-local', 'month', 'week', 'time']);
    function fieldTarget(t) {
      if (!t || !t.closest) return null;
      const ta = t.closest('textarea');
      if (ta && !ta.disabled) return ta;
      const inp = t.closest('input');
      if (inp && !inp.disabled) {
        const type = String(inp.getAttribute('type') || 'text').toLowerCase();
        if (TEXT_INPUT_TYPES.has(type)) return inp;
      }
      const ce = t.closest('[contenteditable="true"]');
      return ce || null;
    }
    function fieldSelected(el) {
      if (el.isContentEditable) return String(window.getSelection ? window.getSelection() : '');
      const v = String(el.value || '');
      if (el.selectionStart == null || el.selectionEnd == null) return v; // number/date 等不支持选区：整值处理
      return v.slice(el.selectionStart, el.selectionEnd);
    }
    async function copyToClipboard(text, el) {
      if (!text) return false;
      try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* 回退 execCommand */ }
      try {
        if (el && !el.isContentEditable && el.setSelectionRange) {
          const a = el.selectionStart, b = el.selectionEnd;
          try {
            el.focus();
            el.setSelectionRange(0, String(el.value || '').length);
            const ok = document.execCommand('copy');
            if (a != null && b != null) el.setSelectionRange(a, b);
            return ok;
          } catch (rangeErr) { /* number/date 等不支持 setSelectionRange */ }
        }
        return document.execCommand('copy');
      } catch (e) { return false; }
    }
    async function cutFieldText(el) {
      const sel = fieldSelected(el);
      if (!sel) return;
      const ok = await copyToClipboard(sel, el);
      if (!ok) return MW.toast && MW.toast('复制失败，无法剪切', 'warn');
      if (el.isContentEditable) { try { document.execCommand('delete'); } catch (e) {} el.dispatchEvent(new Event('input', { bubbles: true })); return; }
      if (el.selectionStart == null || el.selectionEnd == null) {
        el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); return;
      }
      const s = el.selectionStart;
      const e = el.selectionEnd;
      el.setRangeText('', s, e, 'start');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    async function pasteFieldText(el) {
      let text = '';
      try { if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText(); } catch (e) { /* 回退 */ }
      if (!text) {
        el.focus();
        try { if (document.execCommand('paste')) { el.dispatchEvent(new Event('input', { bubbles: true })); return; } } catch (e) {}
        if (MW.toast) MW.toast('无法读取剪贴板，请直接在输入框按 Ctrl+V', 'warn');
        return;
      }
      if (el.isContentEditable) {
        el.focus();
        const sel = window.getSelection && window.getSelection();
        if (sel && sel.rangeCount) {
          const r = sel.getRangeAt(0); r.deleteContents();
          const node = document.createTextNode(text); r.insertNode(node); r.setStartAfter(node); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
        }
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        return;
      }
      if (el.selectionStart == null || el.selectionEnd == null) {
        el.value = String(el.value || '') + text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.focus();
        return;
      }
      const s = el.selectionStart;
      const e = el.selectionEnd;
      el.setRangeText(text, s, e, 'end');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.focus();
    }

    return { fieldTarget, fieldSelected, copyToClipboard, cutFieldText, pasteFieldText };
  }

  MW.Features.Dialogs.createFieldClipboard = createFieldClipboard;
})();
