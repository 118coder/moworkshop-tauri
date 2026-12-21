/* ============================================================================
 * 拖拽打开工程：把 .emprojects（摸工坊）或 .rgpj（回声工坊）拖进窗口时，
 * 自动读文件字节交给本机服务识别，弹出确认后再打开；素材拖拽仍走原有逻辑。
 * ========================================================================== */
(function () {
  'use strict';
  const PROJECT_RE = /\.(emprojects|rgpj)$/i;
  let overlay = null;
  let busy = false;
  let hideTimer = null;

  function isProjectName(name) {
    return PROJECT_RE.test(String(name || '').trim());
  }

  function kindLabel(kind) {
    return kind === 'rgpj' ? '回声工坊工程' : '摸工坊工程';
  }

  function projectFilesFromDT(dt) {
    const out = [];
    if (!dt) return out;
    try {
      for (const f of Array.from(dt.files || [])) {
        if (f && isProjectName(f.name)) out.push(f);
      }
    } catch (e) {}
    if (out.length) return out;
    try {
      for (const it of Array.from(dt.items || [])) {
        if (!it || it.kind !== 'file') continue;
        const f = typeof it.getAsFile === 'function' ? it.getAsFile() : null;
        if (f && isProjectName(f.name)) out.push(f);
      }
    } catch (e) {}
    return out;
  }

  function hasFileDrag(dt) {
    if (!dt) return false;
    try {
      const types = Array.from(dt.types || []);
      if (types.includes('Files')) return true;
    } catch (e) {}
    return !!(dt.files && dt.files.length) || !!(dt.items && dt.items.length);
  }

  function ensureOverlay() {
    if (overlay && overlay.isConnected) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'mwDropOpenOverlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:99999', 'display:none',
      'align-items:center', 'justify-content:center', 'pointer-events:none',
      'background:color-mix(in srgb, var(--bg-app, #111) 58%, transparent)',
    ].join(';');
    const box = document.createElement('div');
    box.style.cssText = [
      'min-width:320px', 'max-width:78vw', 'padding:28px 36px',
      'border:2px dashed var(--accent, #127fae)', 'border-radius:14px',
      'background:var(--bg-surface, #fff)', 'color:var(--fg-1, #1f2329)',
      'text-align:center', 'box-shadow:0 14px 44px rgba(0,0,0,.28)',
      'font-family:inherit',
    ].join(';');
    const title = document.createElement('div');
    title.id = 'mwDropOpenTitle';
    title.style.cssText = 'font-size:18px;font-weight:700;line-height:1.4;';
    const sub = document.createElement('div');
    sub.id = 'mwDropOpenSub';
    sub.style.cssText = 'margin-top:8px;font-size:13px;line-height:1.6;color:var(--fg-2, #4a5058);word-break:break-all;';
    box.appendChild(title);
    box.appendChild(sub);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    return overlay;
  }

  function showOverlay(title, sub) {
    if (!document.body) return;
    const o = ensureOverlay();
    o.querySelector('#mwDropOpenTitle').textContent = title || '松开打开工程';
    o.querySelector('#mwDropOpenSub').textContent = sub || '支持 摸工坊 .emprojects 与 回声工坊 .rgpj，自动识别格式';
    o.style.display = 'flex';
    o.setAttribute('aria-hidden', 'false');
  }

  function hideOverlay() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    if (!overlay) return;
    overlay.style.display = 'none';
    overlay.setAttribute('aria-hidden', 'true');
  }

  function readFileBase64(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        const i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      fr.onerror = () => reject(new Error('读取拖入的文件失败'));
      fr.readAsDataURL(file);
    });
  }

  async function handleFiles(files) {
    if (busy) return;
    const list = Array.from(files || []);
    const projects = list.filter((f) => f && isProjectName(f.name));
    if (!projects.length) return;
    busy = true;
    const file = projects[0];
    try {
      showOverlay('正在识别工程…', file.name);
      const b64 = await readFileBase64(file);
      let info;
      try {
        info = await MW.api.projectOpenBytes(file.name, b64, null, true);
      } catch (e) {
        hideOverlay();
        MW.toast('无法打开工程：' + (e && e.message ? e.message : e), 'err');
        return;
      }
      hideOverlay();
      const kindName = kindLabel(info.kind);
      const eps = info.episodes || [];
      const title = info.title || file.name;
      const dirty = !!(MW.hasUnsavedDocChanges && MW.hasUnsavedDocChanges()) || !!MW.Composer?.unsaved;
      const more = projects.length > 1 ? `（一次拖入 ${projects.length} 个工程，先处理「${file.name}」）` : '';
      const msg = `识别到${kindName}「${title}」${eps.length > 1 ? `，共 ${eps.length} 集` : ''}${more}。`
        + (dirty ? '当前工程有未保存改动，打开后会丢弃这些改动。' : '')
        + '要现在打开吗？';
      const ok = await MW.native.confirm(msg, '拖拽打开工程');
      if (!ok) {
        MW.toast('已取消打开');
        return;
      }
      showOverlay('正在打开工程…', title);
      let r;
      try {
        r = await MW.replaceProject(
          () => MW.api.projectOpenBytes(file.name, b64, null, false),
          { source: false }
        );
      } catch (e) {
        hideOverlay();
        MW.toast('打开失败：' + (e && e.message ? e.message : e), 'err');
        return;
      }
      hideOverlay();
      if (!r) return;
      const openedTitle = (r.doc && r.doc.meta && r.doc.meta.name) || title;
      MW.Home?.remember?.({ name: r.name || openedTitle, title: openedTitle, episode: r.episode || '' });
      const pt = r.portability;
      const healed = pt && pt.autoRelinked > 0
        ? `（已自动找回 ${pt.autoRelinked} 个素材${pt.relinkedByFingerprint > 0 ? `，其中 ${pt.relinkedByFingerprint} 个按内容指纹识别` : ''}）`
        : (pt && pt.missing > 0 ? `（仍有 ${pt.missing} 个素材待定位）` : '');
      MW.toast(`已打开${kindName}「${openedTitle}」${healed}`, pt && pt.missing > 0 ? 'warn' : 'ok');
    } catch (e) {
      hideOverlay();
      MW.toast('打开失败：' + (e && e.message ? e.message : e), 'err');
    } finally {
      busy = false;
    }
  }

  function onDragOver(e) {
    if (!e.dataTransfer || !hasFileDrag(e.dataTransfer)) return;
    const files = projectFilesFromDT(e.dataTransfer);
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
    showOverlay('松开打开工程', `识别到 ${files[0].name} · 支持 摸工坊 .emprojects 与 回声工坊 .rgpj`);
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(hideOverlay, 400);
  }

  function onDrop(e) {
    if (!e.dataTransfer) return;
    const files = projectFilesFromDT(e.dataTransfer);
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    hideOverlay();
    handleFiles(files);
  }

  function onDragLeave(e) {
    if (!e.relatedTarget) hideOverlay();
  }

  function init() {
    if (window.__mwDropOpenBound) return;
    window.__mwDropOpenBound = true;
    window.addEventListener('dragenter', onDragOver, true);
    window.addEventListener('dragover', onDragOver, true);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('dragleave', onDragLeave, true);
    window.addEventListener('dragend', hideOverlay, true);
  }

  MW.DropOpen = {
    init,
    isProjectName,
    handleFiles,
    showOverlay,
    hideOverlay,
    get busy() { return busy; },
  };

  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
