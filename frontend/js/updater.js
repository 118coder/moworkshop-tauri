/* 摸工坊 · 检查更新（非模态浮窗）
 * 只在 Tauri 桌面宿主启用；浏览器预览静默跳过。
 * 依赖宿主命令：update_check / update_install / update_quit / update_state。
 */
(() => {
  'use strict';
  const MW = (window.MW = window.MW || {});
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const isTauri = () => !!(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke)
    || !!window.__TAURI_INVOKE__;
  const invoke = (cmd, args) => {
    if (window.__TAURI_INVOKE__) return window.__TAURI_INVOKE__(cmd, args || {});
    if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke)
      return window.__TAURI__.core.invoke(cmd, args || {});
    return Promise.reject(new Error('非桌面环境'));
  };

  let root = null;
  let busy = false;
  function host() {
    if (!root) {
      root = document.createElement('div');
      root.id = 'updateRoot';
      root.className = 'update-root';
      document.body.appendChild(root);
    }
    return root;
  }

  function close() { if (root) { root.replaceChildren(); } }

  function fmtSize(n) {
    if (!n || n <= 0) return '';
    return n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
  }

  /** 弹非模态小浮窗：发现新版本，用户可下载或稍后。 */
  function show(info) {
    const el = host();
    const size = info.assetSize ? ` · ${fmtSize(info.assetSize)}` : '';
    el.innerHTML = `<div class="update-card" role="status">
      <div class="uc-ico"><svg><use href="#i-sparkle"/></svg></div>
      <div class="uc-body">
        <div class="uc-t">发现新版本 ${esc(info.latest)}</div>
        <div class="uc-d">当前 ${esc(info.current)} → ${esc(info.latest)}${size}${info.notes ? ' · ' + esc(info.notes.slice(0, 40)) : ''}</div>
      </div>
      <div class="uc-act">
        <button class="btn small ghost" data-act="later">稍后</button>
        <button class="btn small primary" data-act="install" ${info.available ? '' : 'disabled'}>${info.available ? '下载并更新' : '暂无对应安装包'}</button>
      </div>
    </div>`;
    el.querySelector('[data-act="later"]').onclick = () => {
      try { localStorage.setItem('mw.update.skipped', info.latest); } catch (_) {}
      close();
    };
    el.querySelector('[data-act="install"]').onclick = () => doInstall(info);
  }

  async function doInstall(info) {
    if (busy) return;
    busy = true;
    const el = host();
    el.innerHTML = `<div class="update-card busy" role="status">
      <div class="uc-ico"><svg><use href="#i-sparkle"/></svg></div>
      <div class="uc-body">
        <div class="uc-t">正在下载 ${esc(info.latest)}…</div>
        <div class="uc-d">下载并校验完成后，程序会自动重启并替换为新版本</div>
      </div>
    </div>`;
    try {
      const msg = await invoke('update_install');
      el.querySelector('.uc-d').textContent = (msg || '准备完成') + '，即将重启…';
      setTimeout(async () => {
        try { await invoke('update_quit'); } catch (_) { /* 退出由宿主处理 */ }
      }, 900);
    } catch (e) {
      busy = false;
      el.innerHTML = `<div class="update-card err" role="alert">
        <div class="uc-ico"><svg><use href="#i-terminal"/></svg></div>
        <div class="uc-body"><div class="uc-t">更新失败</div><div class="uc-d">${esc(e && e.message ? e.message : e)}</div></div>
        <div class="uc-act"><button class="btn small ghost" data-act="close">关闭</button></div>
      </div>`;
      el.querySelector('[data-act="close"]').onclick = close;
    }
  }

  /**
   * 检查更新。manual=true 时无论是否跳过都弹窗并反馈结果；静默检查会尊重"稍后"。
   */
  async function check(opts = {}) {
    const manual = !!opts.manual;
    if (!isTauri()) {
      if (manual && MW.toast) MW.toast('检查更新只在桌面版可用', 'warn');
      return null;
    }
    let info;
    try {
      info = await invoke('update_check');
    } catch (e) {
      if (manual && MW.toast) MW.toast('检查更新失败：' + (e && e.message ? e.message : e), 'err');
      return null;
    }
    if (!info || !info.has_update) {
      if (manual && MW.toast) {
        MW.toast(info && info.error ? '检查更新：' + info.error : '已是最新版本');
      }
      return info;
    }
    if (!manual) {
      let skipped = '';
      try { skipped = localStorage.getItem('mw.update.skipped') || ''; } catch (_) {}
      if (skipped === info.latest) return info; // 用户点过"稍后"，本次不再打扰
    }
    show(info);
    return info;
  }

  MW.Updater = { check, close, isTauri };
})();
