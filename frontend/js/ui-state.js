/* 统一空态 / 加载态 / 错误态 / 进度 / 表单校验组件。
 * 所有工作区共用，样式只用主题 token；调用方只负责给动作按钮绑定事件。 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name) => `<svg aria-hidden="true"><use href="#i-${esc(name)}"/></svg>`;
  const actionHTML = (actions) => {
    const list = (actions || []).filter(Boolean);
    return list.length ? `<div class="ui-state-actions">${list.map((a) => a && a.html ? a.html : '').join('')}</div>` : '';
  };
  function emptyHTML(opt) {
    const o = opt || {};
    return `<div class="ui-state ui-empty${o.className?' '+esc(o.className):''}" role="status">
      <span class="ui-state-icon">${icon(o.icon || 'boxes')}</span>
      <b class="ui-state-title">${esc(o.title || '这里还是空的')}</b>
      ${o.text ? `<p class="ui-state-text">${esc(o.text)}</p>` : ''}
      ${o.hint ? `<p class="ui-state-hint">${esc(o.hint)}</p>` : ''}
      ${actionHTML(o.actions)}
    </div>`;
  }
  function loadingHTML(opt) {
    const o = typeof opt === 'string' ? { text: opt } : (opt || {});
    return `<div class="ui-state ui-loading${o.className?' '+esc(o.className):''}" role="status" aria-live="polite">
      <span class="ui-spinner" aria-hidden="true"></span>
      <b class="ui-state-title">${esc(o.title || o.text || '正在加载…')}</b>
      ${o.hint ? `<p class="ui-state-hint">${esc(o.hint)}</p>` : ''}
      ${actionHTML(o.actions)}
    </div>`;
  }
  function errorHTML(opt) {
    const o = opt || {};
    return `<div class="ui-state ui-error${o.className?' '+esc(o.className):''}" role="alert">
      <span class="ui-state-icon">${icon('warning')}</span>
      <b class="ui-state-title">${esc(o.title || '加载失败')}</b>
      ${o.message ? `<p class="ui-state-text">${esc(o.message)}</p>` : ''}
      ${o.hint ? `<p class="ui-state-hint">${esc(o.hint)}</p>` : ''}
      ${actionHTML(o.actions)}
    </div>`;
  }
  function skeletonHTML(count, opt) {
    const o = opt || {};
    const n = Math.max(1, Math.min(24, Number(count) || 4));
    return `<div class="ui-state ui-skeleton-wrap" role="status" aria-label="${esc(o.label || '正在加载')}">
      ${Array.from({ length: n }, () => `<span class="ui-skeleton" aria-hidden="true"></span>`).join('')}
    </div>`;
  }
  function progressHTML(opt) {
    const o = opt || {};
    const pct = Number.isFinite(Number(o.value)) ? Math.max(0, Math.min(100, Number(o.value))) : null;
    return `<div class="ui-progress" role="group" aria-label="${esc(o.label || '处理进度')}">
      <div class="ui-progress-head"><span class="ui-progress-label">${esc(o.label || '正在处理…')}</span><span class="ui-progress-pct">${pct == null ? '' : Math.round(pct) + '%'}</span></div>
      <div class="ui-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" ${pct == null ? '' : `aria-valuenow="${Math.round(pct)}"`}><i style="width:${pct == null ? '35%' : pct + '%'}" class="${pct == null ? 'indeterminate' : ''}"></i></div>
      ${o.cancel ? `<button type="button" class="btn small ghost" data-ui-cancel>${esc(o.cancelLabel || '取消')}</button>` : ''}
    </div>`;
  }
  function setProgress(el, opt) {
    if (!el) return;
    const o = opt || {};
    const pct = Number.isFinite(Number(o.value)) ? Math.max(0, Math.min(100, Number(o.value))) : null;
    const label = el.querySelector('.ui-progress-label');
    const out = el.querySelector('.ui-progress-pct');
    const bar = el.querySelector('.ui-progress-track');
    const fill = bar && bar.querySelector('i');
    if (label && o.label != null) label.textContent = o.label;
    if (out) out.textContent = pct == null ? '' : Math.round(pct) + '%';
    if (bar) { if (pct == null) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow', String(Math.round(pct))); }
    if (fill) { fill.style.width = pct == null ? '35%' : pct + '%'; fill.classList.toggle('indeterminate', pct == null); }
  }
  function errorToast(prefix, err, hint) {
    const msg = String((err && err.message) || err || '未知错误');
    const text = `${prefix || '操作失败'}：${msg}${hint ? '。' + hint : ''}`;
    if (MW.toast) MW.toast(text, 'err', 5200);
    return text;
  }
  /** 表单字段校验：返回 {ok,message}，并更新 aria-invalid 与相邻错误提示。 */
  function validate(input, opt) {
    const o = opt || {};
    if (!input) return { ok: false, message: '找不到输入框' };
    const raw = String(input.value == null ? '' : input.value).trim();
    const name = o.label || input.getAttribute('aria-label') || input.name || '输入';
    let message = '';
    if (o.required && raw === '') message = `${name}不能为空`;
    else if (raw !== '' || o.number) {
      const n = Number(raw);
      if (o.number || input.type === 'number') {
        if (!Number.isFinite(n)) message = `${name}必须是数字`;
        else {
          const min = o.min != null ? o.min : (input.min !== '' ? Number(input.min) : null);
          const max = o.max != null ? o.max : (input.max !== '' ? Number(input.max) : null);
          if (min != null && Number.isFinite(min) && n < min) message = `${name}不能小于 ${min}${o.unit || ''}`;
          else if (max != null && Number.isFinite(max) && n > max) message = `${name}不能大于 ${max}${o.unit || ''}`;
          else if (o.step && Math.abs((n - (min || 0)) / o.step - Math.round((n - (min || 0)) / o.step)) > 1e-6) message = `${name}要按 ${o.step} 步进`;
        }
      }
    }
    const ok = !message;
    input.setAttribute('aria-invalid', ok ? 'false' : 'true');
    input.classList.toggle('ui-invalid', !ok);
    if (o.show !== false) {
      const host = o.errorHost || input.closest('label,.cr-sys-field,.ui-field') || input.parentElement;
      if (host) {
        let tip = host.querySelector('.ui-field-error');
        if (!ok) {
          if (!tip) { tip = document.createElement('span'); tip.className = 'ui-field-error'; tip.setAttribute('role', 'alert'); host.appendChild(tip); }
          tip.textContent = message;
        } else if (tip) tip.remove();
      }
    }
    return { ok, message, value: raw, number: Number(raw) };
  }
  function clearValidation(input) {
    if (!input) return;
    input.removeAttribute('aria-invalid'); input.classList.remove('ui-invalid');
    input.closest('label,.cr-sys-field,.ui-field')?.querySelector('.ui-field-error')?.remove();
  }
  MW.UIState = { emptyHTML, loadingHTML, errorHTML, skeletonHTML, progressHTML, setProgress, errorToast, validate, clearValidation };
})();
