/* 摸工坊 · 浏览器外壳拦截与彻底「去浏览器化」
 *
 * 目标：在 Tauri 无边框窗口与桌面 WebView2 里消除所有网页/浏览器特征：
 *   · F5 / Ctrl+R / Ctrl+Shift+R 刷新（会丢未保存工程）
 *   · F12 / Ctrl+Shift+I|J|C 开发者工具、Ctrl+U 查看源码
 *   · Ctrl+P 打印、Ctrl+0|+|−|滚轮缩放、F11 浏览器全屏
 *   · F3 / Shift+F3 查找、F7 光标浏览、Ctrl+H/J/D/W/T/N 浏览器页签与历史快捷键
 *   · 鼠标侧键 / Browser* 硬件导航键、非输入区 Backspace 后退导航
 *   · 非拖拽元素的图片/图标/链接拖拽残影、鼠标中键自动滚动圆圈
 *   · 文件拖入非投放区触发导航、外部链接跳转离开应用
 *
 * 关键约束：绝不能误伤应用自己的快捷键（业务在 document 阶段 preventDefault），
 * 也不拦截 Ctrl+S / Ctrl+F 的业务判定（test_native_chrome.mjs 约定）。
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  const q = new URLSearchParams(location.search);
  const isTauri = !!(window.__TAURI_INVOKE__ || window.__TAURI__?.core?.invoke || q.has('tauri'));
  const devMode = q.has('dev');
  const strict = q.get('native') === '1';
  const allowDevTools = devMode || (!isTauri && !strict);
  const enabled = !(q.get('native') === '0');

  const state = { blocked: 0, last: [] };
  function note(label, e) {
    state.blocked++;
    state.last.push({
      label, key: e?.key || '', code: e?.code || '',
      ctrl: !!e?.ctrlKey, shift: !!e?.shiftKey, alt: !!e?.altKey, meta: !!e?.metaKey,
    });
    if (state.last.length > 20) state.last.shift();
  }

  function isEditableTarget(t) {
    if (!t || typeof t.closest !== 'function') return false;
    return !!t.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
  }

  /** 返回被拦的外壳动作名；空串表示放行。业务已 preventDefault 的直接放行。 */
  function chromeKey(e) {
    if (e.defaultPrevented) return '';
    const k = String(e.key || '').toLowerCase();
    const code = e.code || '';
    const mod = !!(e.ctrlKey || e.metaKey);

    // 刷新 / 后退前进 / 硬件浏览器键：任何模式都拦
    if (code === 'F5' || (mod && k === 'r')) return '刷新';
    if (e.altKey && (code === 'ArrowLeft' || code === 'ArrowRight')) return '后退前进';
    if (/^Browser(Back|Forward|Refresh|Stop|Home|Search|Favorites)$/i.test(code || e.key || '')) return '浏览器导航键';
    if (code === 'F11') return '浏览器全屏';
    if (code === 'F7') return '光标浏览';
    if (code === 'F3' || (mod && k === 'g')) return '浏览器查找';
    if (e.key === 'Backspace' && !mod && !e.altKey && e.target && !isEditableTarget(e.target)) return '后退导航';

    // 开发者工具 / 查看源码：浏览器调试模式放行，桌面严格拦截
    if (!allowDevTools) {
      if (code === 'F12') return '开发者工具';
      if (mod && e.shiftKey && (k === 'i' || k === 'j' || k === 'c')) return '开发者工具';
      if (mod && k === 'u') return '查看源码';
    }

    // 浏览器窗口 / 历史 / 下载 / 收藏夹快捷键（WebView2 输入区内同样会触发浏览器面板）
    if (mod && !e.altKey && (k === 'w' || k === 't' || k === 'n' || k === 'h' || k === 'j' || k === 'd')) {
      return '浏览器窗口快捷';
    }
    if (mod && e.shiftKey && (k === 'b' || k === 'delete' || k === 'del')) return '浏览器快捷';

    // 打印 / 缩放：浏览器级动作，会让界面错位，任何模式都拦
    if (mod && k === 'p') return '打印';
    if (mod && (k === '0' || k === '=' || k === '-' || k === '+' || k === '_')) return '浏览器缩放';
    return '';
  }

  function hasFiles(e) {
    const dt = e.dataTransfer;
    if (!dt || !dt.types) return false;
    const t = dt.types;
    if (typeof t.includes === 'function') return t.includes('Files');
    if (typeof t.contains === 'function') return t.contains('Files');
    return false;
  }

  function closeTransientPopups() {
    if (typeof document === 'undefined') return;
    try {
      const rp = document.getElementById('rglPopup');
      if (rp && !rp.hidden) rp.hidden = true;
      const rc = document.getElementById('rglCtxMenu');
      if (rc && !rc.hidden) rc.hidden = true;
      const qj = document.getElementById('tlQuickJumpPop');
      if (qj && !qj.hidden) qj.hidden = true;
      const qjBtn = document.getElementById('tlQuickJumpBtn');
      if (qjBtn) qjBtn.setAttribute('aria-expanded', 'false');
      const cp = document.getElementById('tlClipPop');
      if (cp && !cp.hidden) cp.hidden = true;
      window.MW?.Stage?.hideLinePreview?.();
    } catch (_) {}
  }

  if (enabled) {
    // window 冒泡：document 上的业务 handler 已先跑完，defaultPrevented 可信
    window.addEventListener('keydown', (e) => {
      const label = chromeKey(e);
      if (!label) return;
      e.preventDefault();
      note(label, e);
    }, false);

    // 阻止非画布/非时间轴区域的 Ctrl+滚轮 与触控板捏合缩放页面
    window.addEventListener('wheel', (e) => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      note('滚轮缩放', e);
    }, { passive: false, capture: false });

    // 阻止非显式 draggable 元素的图片/图标/链接产生浏览器拖拽残影
    window.addEventListener('dragstart', (e) => {
      if (e.defaultPrevented) return;
      const t = e.target;
      if (!t || typeof t.closest !== 'function') return;
      if (t.closest('[draggable="true"]')) return;
      if (t.closest('img, svg, a')) {
        e.preventDefault();
        note('拖拽残影', e);
      }
    }, false);

    // 阻止鼠标中键触发 Chromium 四向自动滚动圆圈
    window.addEventListener('mousedown', (e) => {
      if (e.defaultPrevented || e.button !== 1) return;
      const t = e.target;
      if (t && typeof t.closest === 'function' && t.closest('[data-allow-midscroll], input, textarea')) return;
      e.preventDefault();
      note('中键滚动', e);
    }, false);

    // 阻止无意点击外链导航离开客户端壳
    window.addEventListener('click', (e) => {
      if (e.defaultPrevented || !e.target || typeof e.target.closest !== 'function') return;
      const a = e.target.closest('a[href]');
      if (!a) return;
      const href = String(a.getAttribute('href') || '').trim();
      if (/^https?:\/\//i.test(href) && a.target !== '_blank') {
        e.preventDefault();
        note('外链导航', e);
      }
    }, false);

    // 窗口失焦时自动收起编辑器浮层菜单
    window.addEventListener('blur', () => {
      closeTransientPopups();
    }, false);

    // 文件拖到应用投放区时，业务 handler 会 preventDefault 收下文件；
    // 到这里还没被拦的，说明落在非投放区——挡掉浏览器「打开文件」的默认行为。
    ['dragover', 'drop'].forEach((type) => {
      window.addEventListener(type, (e) => {
        if (e.defaultPrevented || !hasFiles(e)) return;
        e.preventDefault();
        if (type === 'dragover' && e.dataTransfer) {
          try { e.dataTransfer.dropEffect = 'none'; } catch (_) {}
        }
        note('文件拖入导航', e);
      }, false);
    });
  }

  const api = {
    enabled,
    isTauri,
    allowDevTools,
    closeTransientPopups,
    get blocked() { return state.blocked; },
    get last() { return state.last.slice(); },
    /** 自测探针：只走判定，不改 DOM、不派发事件 */
    probe(key, opts) {
      const o = opts || {};
      return chromeKey({
        key, code: o.code || '',
        ctrlKey: !!o.ctrl, shiftKey: !!o.shift, altKey: !!o.alt, metaKey: !!o.meta,
        defaultPrevented: !!o.prevented,
        target: o.target || null,
      });
    },
  };
  MW.NativeChrome = api;
  if (typeof window.__mwNativeChrome !== 'undefined') window.__mwNativeChrome = api;
})();
