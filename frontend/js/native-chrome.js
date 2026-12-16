/* 摸工坊 · 浏览器外壳拦截（原生版体验的最小成本实现）
 *
 * 目标：在 Tauri 无边框窗口里挡掉「浏览器外壳级」原生行为——
 *   · F5 / Ctrl+R / Ctrl+Shift+R 刷新（会丢未保存工程）
 *   · F12 / Ctrl+Shift+I|J|C 开发者工具、Ctrl+U 查看源码
 *   · Ctrl+P 打印、Ctrl+0|+|− 浏览器缩放、F11 浏览器全屏
 *   · 把文件拖进窗口导致浏览器把它当文档打开、导航离开应用
 *
 * 已由别处负责、不在本模块范围（避免重复拦截）：
 *   · 原生右键菜单       → dialogs.js installNativeContextMenu()
 *   · confirm/prompt/alert → core.js MW.native
 *   · 文件选择框         → core.js MW.native.pickFiles（Tauri 原生对话框）
 *   · 新窗口 / 站外导航   → src-tauri main.rs on_new_window(Deny) / on_navigation(host 白名单)
 *
 * 关键约束：绝不能误伤应用自己的快捷键。AVG 的 F5 调试、Ctrl+P 搜索、
 * 专业模式 Alt+方向键 nudge 等，业务都在 document 冒泡阶段 preventDefault；
 * 本模块挂在 window 冒泡阶段（晚于 document），只在 e.defaultPrevented 为
 * false 时才动手，天然给业务让路。
 *
 * 「浏览器为可选」：桌面版严格拦截；浏览器调试版默认放行开发者工具，
 * 便于开发。需要浏览器里也严格时加 ?native=1；需要桌面临时调试时加 ?dev=1。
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
      label, key: e.key, code: e.code || '',
      ctrl: !!e.ctrlKey, shift: !!e.shiftKey, alt: !!e.altKey, meta: !!e.metaKey,
    });
    if (state.last.length > 20) state.last.shift();
  }

  /** 返回被拦的外壳动作名；空串表示放行。业务已 preventDefault 的直接放行。 */
  function chromeKey(e) {
    if (e.defaultPrevented) return '';
    const k = String(e.key || '').toLowerCase();
    const code = e.code || '';
    const mod = !!(e.ctrlKey || e.metaKey);

    // 刷新 / 后退前进：工程状态会丢，任何模式都拦
    if (code === 'F5' || (mod && k === 'r')) return '刷新';
    if (e.altKey && (code === 'ArrowLeft' || code === 'ArrowRight')) return '后退前进';
    if (code === 'F11') return '浏览器全屏';

    // 开发者工具 / 查看源码：浏览器调试模式放行，桌面严格拦截
    if (!allowDevTools) {
      if (code === 'F12') return '开发者工具';
      if (mod && e.shiftKey && (k === 'i' || k === 'j' || k === 'c')) return '开发者工具';
      if (mod && k === 'u') return '查看源码';
    }

    // 打印 / 缩放：浏览器级动作，会让界面错位，任何模式都拦
    if (mod && k === 'p') return '打印';
    if (mod && (k === '0' || k === '=' || k === '-' || k === '+' || k === '_')) return '浏览器缩放';
    return '';
  }

  if (enabled) {
    // window 冒泡：document 上的业务 handler 已先跑完，defaultPrevented 可信
    window.addEventListener('keydown', (e) => {
      const label = chromeKey(e);
      if (!label) return;
      e.preventDefault();
      note(label, e);
    }, false);

    function hasFiles(e) {
      const dt = e.dataTransfer;
      if (!dt || !dt.types) return false;
      const t = dt.types;
      if (typeof t.includes === 'function') return t.includes('Files');
      if (typeof t.contains === 'function') return t.contains('Files');
      return false;
    }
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
    get blocked() { return state.blocked; },
    get last() { return state.last.slice(); },
    /** 自测探针：只走判定，不改 DOM、不派发事件 */
    probe(key, opts) {
      const o = opts || {};
      return chromeKey({
        key, code: o.code || '',
        ctrlKey: !!o.ctrl, shiftKey: !!o.shift, altKey: !!o.alt, metaKey: !!o.meta,
        defaultPrevented: !!o.prevented,
      });
    },
  };
  MW.NativeChrome = api;
  if (typeof window.__mwNativeChrome !== 'undefined') window.__mwNativeChrome = api;
})();
