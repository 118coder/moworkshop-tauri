/* 摸工坊 · 弹窗：导入 / 导出 / 问题 / 历史 / 设置 / AI / MCP / 工程 / 引导 */
(function () {
  'use strict';
  const MW = window.MW;
  const { $, $$, esc, clamp, fmtTime } = MW;
  let modal = { root: null, box: null, resolve: null };
  let aiHistory = [];
  let mcpState = { tools: [], selected: null, response: '' };
  let recording = false, exportingMovie = false;
  let activeRec = null;        // 录制器句柄，供「取消录制」调用
  let recordCancelled = false;

  /* ---------------- 基础 ---------------- */
  function init() {
    modal.root = $('#modalRoot');
    modal.box = $('#modalBox');
    modal.root.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal.root.classList.contains('open')) close();
    });
    // 键盘：弹窗开着时 Tab 只在弹窗里绕圈，不会跑到弹窗后面被遮住的界面上
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || !modal.root.classList.contains('open')) return;
      const list = focusables();
      if (!list.length) { e.preventDefault(); return; }
      const i = list.indexOf(document.activeElement);
      if (i === -1) { e.preventDefault(); (e.shiftKey ? list[list.length - 1] : list[0]).focus(); }
      else if (e.shiftKey && i === 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0].focus(); }
    });
    window.addEventListener('resize', () => { if (MW.Stage) MW.Stage.resize(); });
    installNativeContextMenu();
  }

  /** 弹窗里现在能聚焦的控件（隐藏的分页、禁用的、没有 tabindex 的不算） */
  function focusables() {
    return Array.from(modal.box.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      .filter((el) => !el.disabled && !el.closest('[hidden]') && el.getClientRects().length);
  }

  /** 官方未保存守卫：打开/切换/新建/删工程前先确认丢弃改动 */
  async function confirmDiscard() { return await MW.confirmReplace(); }

  function open(opts) {
    if(exportingMovie)return MW.toast('请等出片结束，或先停止出片','warn');
    MW.NativeChrome?.closeTransientPopups?.();
    MW.Stage?.hideLinePreview?.();
    const ctxRoot = $('#ctxRoot'); if (ctxRoot) ctxRoot.innerHTML = '';
    const { title, sub, eyebrow, size = '', body = '', footer = '', mount, onClose, beforeClose } = opts;
    // 记住弹窗打开前焦点在哪，关掉后回去；弹窗套弹窗时别把「弹窗里的东西」记成去处
    if (!modal.root.contains(document.activeElement)) modal.prevFocus = document.activeElement;
    // 以另一个弹窗替换时，同样释放原弹窗的预览、计时器和监听。
    if (modal.onClose) { const release = modal.onClose; modal.onClose = null; release(); }
    modal.box.className = 'modal ' + size;
    modal.box.innerHTML = `
      <div class="modal-head">
        <div class="mh-body">${eyebrow ? `<div class="eyebrow">${esc(eyebrow)}</div>` : ''}
          <div class="modal-title" id="modalTitle">${esc(title || '')}</div>
          ${sub ? `<div class="modal-sub">${sub}</div>` : ''}
        </div>
        <button class="modal-close" data-close="1" aria-label="关闭"><svg><use href="#i-close"/></svg></button>
      </div>
      <div class="modal-body ${opts.noPad ? 'no-pad' : ''}">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}`;
    modal.onClose = onClose || null;
    modal.beforeClose = beforeClose || null;
    modal.root.classList.add('open');
    modal.root.setAttribute('aria-hidden', 'false');
    if (mount) mount(modal.box);
    MW.hydrateWildcardImgs?.(modal.box);
    const first = modal.box.querySelector('input, textarea, button.primary');
    if (first) setTimeout(() => {
      // 弹出动画期间可能已点进其他栏，或打开了下一张表单；不能再抢走输入焦点。
      if (modal.root.classList.contains('open') && modal.box.contains(first)
          && !modal.box.contains(document.activeElement)) first.focus();
    }, 60);
    return modal.box;
  }

  let closingModal = false;
  function close(force = false) {
    if (!modal.root.classList.contains('open') || closingModal) return;
    if (exportingMovie) return MW.toast('出片中，可用「停止出片」取消','warn');
    if (recording) return MW.toast('正在录制，完成后再关闭', 'warn');
    if (!force && modal.beforeClose) {
      closingModal = true;
      Promise.resolve(modal.beforeClose()).then((ok) => {
        closingModal = false;
        if (ok !== false) close(true);
      }).catch(() => { closingModal = false; });
      return;
    }
    modal.beforeClose = null;
    modal.root.classList.remove('open');
    modal.root.setAttribute('aria-hidden', 'true');
    // 焦点回到打开弹窗之前的位置（键盘用户关掉弹窗后不会「不知道自己在哪」）
    const back = modal.prevFocus;
    modal.prevFocus = null;
    if (back && back !== document.body && document.contains(back) && back.getClientRects().length) back.focus({ preventScroll: true });
    if (modal.onClose) { try { modal.onClose(); } catch (e) {} }
    modal.onClose = null;
  }
  MW.closeModal = close;

  function browserDownload(filename, content, mime = 'text/plain;charset=utf-8') {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function blobToBase64(blob) {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function exportFilterFor(filename) {
    const lower = String(filename || '').toLowerCase();
    if (lower.endsWith('.xml')) return 'Premiere Pro XML (*.xml)|*.xml|所有文件 (*.*)|*.*';
    if (lower.endsWith('.srt')) return '字幕 SRT (*.srt)|*.srt|所有文件 (*.*)|*.*';
    if (lower.endsWith('.rgpj')) return '回声工坊工程 (*.rgpj)|*.rgpj|所有文件 (*.*)|*.*';
    if (lower.endsWith('.json')) return 'JSON 文件 (*.json)|*.json|所有文件 (*.*)|*.*';
    if (lower.endsWith('.mp4')) return 'MP4 视频 (*.mp4)|*.mp4|所有文件 (*.*)|*.*';
    if (lower.endsWith('.webm')) return 'WebM 视频 (*.webm)|*.webm|所有文件 (*.*)|*.*';
    if (lower.endsWith('.log')) return '日志文件 (*.log)|*.log|所有文件 (*.*)|*.*';
    return '所有文件 (*.*)|*.*';
  }

  function defaultExportDir() {
    const src = String(MW.S.source?.path || '').trim();
    if (src) { const i = Math.max(src.lastIndexOf('\\'), src.lastIndexOf('/')); if (i > 0) return src.slice(0, i); }
    const bundle = String(MW.S.localBundle?.path || '').trim();
    if (bundle) {
      const clean = bundle.replace(/[\\/]+$/, '');
      if (/\.(?:emprojects|rgpj|json)$/i.test(clean)) {
        const i = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
        if (i > 0) return clean.slice(0, i);
      }
      return clean;
    }
    return String(MW.S.server?.projectsDir || '').replace(/[\\/]+$/, '');
  }

  function exportStampNow() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  // 本地绝对路径 → xmeml `<pathurl>`（与 Rust pr_pathurl 一致：盘符冒号 %3a，其余非保留字符 %XX）。
  function encodePrPath(text) {
    let out = '';
    for (const b of new TextEncoder().encode(String(text || ''))) {
      const c = String.fromCharCode(b);
      if (/[A-Za-z0-9\-_.~\/]/.test(c)) out += c;
      else out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
    }
    return out;
  }
  function prFileUrl(absPath) {
    const norm = String(absPath || '').replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    if (/^[A-Za-z]:\//.test(norm)) return 'file://localhost/' + norm[0] + '%3a' + encodePrPath(norm.slice(2));
    if (norm.startsWith('/')) return 'file://localhost' + encodePrPath(norm);
    return 'file://localhost/' + encodePrPath(norm);
  }

  // PR 文字轨 PNG：每个气泡文字片段按后端给的 bubble 状态画透明底文字图；失败时退回同尺寸空白 PNG。
  async function renderTextAssetPngs(assets) {
    const out = [];
    if (!Array.isArray(assets) || !assets.length) return out;
    try { await document.fonts?.ready; } catch (e) {}
    for (const a of assets) {
      const w = Math.max(1, Math.round(Number(a.width) || 1));
      const h = Math.max(1, Math.round(Number(a.height) || 1));
      let dataUrl = '';
      try { dataUrl = MW.Stage?.renderBubbleTextPng?.(a.bubble || {}, w, h) || ''; } catch (e) { dataUrl = ''; }
      if (!dataUrl) {
        try {
          const c = document.createElement('canvas'); c.width = Math.min(4096, w); c.height = Math.min(4096, h);
          dataUrl = c.toDataURL('image/png');
        } catch (e) { dataUrl = ''; }
      }
      const comma = dataUrl.indexOf(',');
      if (comma < 0) continue;
      out.push({ ...a, dataBase64: dataUrl.slice(comma + 1) });
    }
    return out;
  }

  /**
   * 统一导出落盘入口：
   * - 桌面版（Tauri WebView2 会拦截 blob: 导航并丢弃 <a download>）弹出原生另存为框并经 /api/export/save 原子写入；
   * - 浏览器 / 无头测试环境仍使用 <a download>。
   * opts.textAssets：PR XML 文字轨 PNG 素材清单，落盘到 XML 同目录 `<stem>_text/auto_TX_N.png` 并替换 XML 占位 pathurl。
   */
  async function saveExportFiles(files, opts = {}) {
    const list = (Array.isArray(files) ? files : [files]).filter(Boolean);
    if (!list.length) return { cancelled: false, paths: [] };
    const isDesktop = !!(MW.native?.isNative?.() && MW.api?.exportSave);
    if (!isDesktop) {
      for (const f of list) browserDownload(f.filename, f.content, f.mime);
      return { cancelled: false, paths: list.map((f) => f.filename), browser: true };
    }
    const initialDir = opts.initialDir || defaultExportDir();
    let basePath = '';
    const first = list[0];
    const picked = await MW.native.pickSaveFile({
      title: opts.title || '保存导出文件',
      filter: exportFilterFor(first.filename),
      initialDir,
      defaultName: first.filename,
    });
    if (picked === null) return { cancelled: true, paths: [] };
    if (picked) basePath = picked;
    // PR 工程 XML：先把气泡文字画成 PNG，改写 XML 的 pathurl 占位，随后连同 XML 一起落盘。
    const textFiles = [];
    if (basePath && Array.isArray(opts.textAssets) && opts.textAssets.length && String(list[0].content ?? '').includes('mw-text://')) {
      const sep = basePath.includes('\\') ? '\\' : '/';
      const cut = Math.max(basePath.lastIndexOf('\\'), basePath.lastIndexOf('/'));
      const dir = cut >= 0 ? basePath.slice(0, cut) : initialDir;
      const pickedName = cut >= 0 ? basePath.slice(cut + 1) : String(list[0].filename || 'export.xml');
      const stem = pickedName.replace(/\.xml$/i, '') || pickedName;
      const textDir = (dir ? dir + sep : '') + stem + '_text';
      const rendered = await renderTextAssetPngs(opts.textAssets);
      let content = String(list[0].content ?? '');
      for (const a of rendered) {
        const abs = textDir + sep + a.file;
        textFiles.push({ path: abs, dataBase64: a.dataBase64 });
        content = content.split(a.token).join(prFileUrl(abs));
      }
      if (rendered.length) list[0] = { ...list[0], content };
    }
    const saved = [];
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      const payload = f.content instanceof Blob
        ? { dataBase64: await blobToBase64(f.content) }
        : { content: String(f.content == null ? '' : f.content) };
      if (basePath) {
        if (i === 0) {
          payload.path = basePath;
        } else {
          const sep = Math.max(basePath.lastIndexOf('\\'), basePath.lastIndexOf('/'));
          const dir = sep >= 0 ? basePath.slice(0, sep) : initialDir;
          const fileName = sep >= 0 ? basePath.slice(sep + 1) : first.filename;
          const firstExtDot = String(first.filename || '').lastIndexOf('.');
          const firstExt = firstExtDot >= 0 ? String(first.filename).slice(firstExtDot).toLowerCase() : '';
          const dot = fileName.lastIndexOf('.');
          const hasMatchingExt = firstExt && dot > 0 && fileName.slice(dot).toLowerCase() === firstExt;
          const stem = hasMatchingExt ? fileName.slice(0, dot) : fileName;
          const extDot = String(f.filename || '').lastIndexOf('.');
          const ext = extDot >= 0 ? f.filename.slice(extDot) : '';
          payload.path = (dir ? dir + (basePath.includes('\\') ? '\\' : '/') : '') + stem + ext;
        }
      } else {
        payload.filename = f.filename;
        if (initialDir) payload.outDir = initialDir;
      }
      const r = await MW.api.exportSave(payload);
      saved.push(r.path);
    }
    const textPaths = [];
    for (const item of textFiles) {
      const r = await MW.api.exportSave({ path: item.path, dataBase64: item.dataBase64 });
      textPaths.push(r.path);
    }
    return { cancelled: false, paths: saved, textPaths };
  }

  function download(filename, content, mime = 'text/plain;charset=utf-8') {
    if (MW.native?.isNative?.() && MW.api?.exportSave) {
      saveExportFiles([{ filename, content, mime }]).then((r) => {
        if (!r.cancelled && r.paths?.length) MW.toast('已保存：' + r.paths[0], 'ok', 3200);
      }).catch((e) => {
        MW.toast('保存失败：' + (e?.message || e), 'err', 4200);
      });
      return;
    }
    browserDownload(filename, content, mime);
  }

  /** 复制文本到剪贴板；优先 Clipboard API，失败时退回隐藏 textarea + execCommand。 */
  async function copyText(text) {
    const value = String(text == null ? '' : text);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch { return false; }
  }

  /** 导出/演出完成回调：四步引导已移除，保留空壳以兼容调用点 */
  function exportDone() {}
  function fxDone() {}

  async function applyRgl(newRgl, label = '应用修改') {
    if (!MW.S.doc || newRgl == null || newRgl === MW.S.doc.rgl) return false;
    MW.mark(label);
    MW.applyScript(newRgl);
    MW.emit('doc');
    await MW.compileNow();
    return true;
  }
  MW.applyRgl = applyRgl;

  /* ---------------- 打开工程（摸工坊 .emprojects / 回声工坊 .rgpj 统一入口） ---------------- */
  function openRgpj(initial) {
    const fileName = (s) => (MW.cleanPath ? MW.cleanPath(s) : String(s || '').trim().replace(/^["“](.*)["”]$/, '$1').trim());
    const picked = typeof initial === 'string' ? fileName(initial) : '';
    const cur = MW.S.source || {};
    const def = fileName(picked || cur.path || MW.Atelier?.pref('lastRgpj','') || '');
    const episodes = picked?[]:MW.S.episodes || [];
    open({
      title: '打开工程文件', eyebrow: '摸工坊 · .emprojects / 回声工坊 · .rgpj', size: 'wide',
      sub: '两种工程都支持，按文件内容自动识别。读取剧本、媒体、角色表与立绘路径；只读原文件。',
      body: `
        <div class="field"><label>工程文件路径（.emprojects / .rgpj）</label>
          <div style="display:flex;gap:8px;align-items:center">
            <input class="input mono" id="rgpjPath" value="${esc(def)}" placeholder="D:/.../工程.emprojects 或 工程.rgpj" spellcheck="false" style="flex:1">
            <button type="button" class="btn small" id="rgpjBrowse">浏览…</button>
          </div></div>
        <div class="form-note">点「浏览…」选择摸工坊工程（.emprojects）或回声工坊工程（.rgpj），也可以直接拖文件进窗口；粘贴路径后按回车查看剧集。</div>
        <div class="section-label">剧集<span class="line"></span></div>
        <div class="pill-row" id="rgpjEps">${episodes.length ? episodes.map((e) => `<button class="pill ${cur.episode === e ? 'active' : ''}" data-ep="${esc(e)}">${esc(e)}</button>`).join('') : '<span class="dim">输入路径后点「读取剧集」</span>'}</div>
        <div class="error-banner dlg-error-inline" id="rgpjErr" hidden></div>
        <div class="section-label">会发生什么<span class="line"></span></div>
        <div class="kv-table"><table>
          <tr><td>识别</td><td>摸工坊工程 .emprojects 与回声工坊工程 .rgpj 都可以直接打开，不再看后缀猜格式</td></tr>
          <tr><td>剧本</td><td>按集读取，保留注释、演出方法、音效与语音时间</td></tr>
          <tr><td>媒体</td><td>保留原参数（位置、缩放、字体、颜色），背景与立绘仍用原文件</td></tr>
          <tr><td>角色</td><td>角色表差分、显示名、语速等列全部保留</td></tr>
          <tr><td>保存</td><td>摸工坊工程打开后保存到 projects 目录下的 .emprojects；回声工坊工程保留原文件，只有确认「写回」才会改原 .rgpj。</td></tr>
        </table></div>`,
      footer: `<button class="btn small ghost" data-close="1">取消</button>
        <div class="right"><button class="btn ghost" id="rgpjList">读取剧集</button>
        <button class="btn primary" id="rgpjOpen">打开工程</button></div>`,
      mount(box) {
        const pathEl = box.querySelector('#rgpjPath');
        const err = box.querySelector('#rgpjErr');
        let seq=0;
        const pathValue=()=>{const path=fileName(pathEl.value);pathEl.value=path;return path;};
        pathEl.oninput=()=>{seq++;err.hidden=true;box.querySelector('#rgpjEps').textContent='读取剧集后可指定打开哪一集';};
        const kindText = (kind) => kind === 'rgpj' ? '回声工坊工程' : '摸工坊工程';
        pathEl.onpaste=()=>{setTimeout(()=>{const cleaned=fileName(pathEl.value);if(cleaned!==pathEl.value)pathEl.value=cleaned;},0);};
        pathEl.onblur=()=>{const cleaned=fileName(pathEl.value);if(cleaned!==pathEl.value)pathEl.value=cleaned;};
        pathEl.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();box.querySelector('#rgpjList').click();}};
        const list = async (ep) => {
          const path=pathValue();if(!path){pathEl.focus();return MW.toast('请先填写工程文件路径（.emprojects 或 .rgpj）','warn');}
          if (!await confirmDiscard()) return;
          err.hidden = true;
          try {
            const r = await MW.replaceProject(()=>MW.api.rgpjOpen(path,ep||null),{source:true});
            if(!r)return;
            if(r.kind === 'rgpj') MW.Atelier?.save('lastRgpj',r.sourcePath||path);
            else MW.Home?.remember({name:r.name||r.doc.meta.name,title:r.doc.meta.name||r.name,episode:r.episode||''});
            close();
            const pt = r.portability;
            const healed = pt && pt.autoRelinked > 0
              ? `（已自动找回 ${pt.autoRelinked} 个素材${pt.relinkedByFingerprint > 0 ? `，其中 ${pt.relinkedByFingerprint} 个按内容指纹识别` : ''}）`
              : (pt && pt.missing > 0 ? `（仍有 ${pt.missing} 个素材待定位）` : '');
            MW.toast(`已打开${kindText(r.kind)}「${r.doc.meta.name}」${healed}`, pt && pt.missing > 0 ? 'warn' : 'ok');
          } catch (e) {
            err.hidden = false;
            err.innerHTML = `<svg><use href="#i-warning"/></svg><span>${esc(e.message)}</span>`;
          }
        };
        box.querySelector('#rgpjList').onclick = async () => {
          err.hidden = true;
          try {
            const path=pathValue();if(!path){pathEl.focus();return MW.toast('请先填写工程文件路径（.emprojects 或 .rgpj）','warn');}
            const n=++seq;const r=await MW.api.rgpjOpen(path,null,true);
            if(n!==seq||!pathEl.isConnected||fileName(pathEl.value)!==path)return;
            const found = r.episodes || [];
            box.querySelector('#rgpjEps').innerHTML = found.map((e) => `<button class="pill ${r.episode === e ? 'active' : ''}" data-ep="${esc(e)}">${esc(e)}</button>`).join('');
            bindEps();
            MW.toast(`找到 ${found.length} 集 · ${kindText(r.kind)}`);
          } catch (e) { err.hidden = false; err.innerHTML = `<svg><use href="#i-warning"/></svg><span>${esc(e.message)}</span>`; }
        };
        box.querySelector('#rgpjBrowse')?.addEventListener('click', async () => {
          try {
            const paths = await MW.native.pickFiles('any', false, { title: '选择工程文件（.emprojects / .rgpj）', initialDir: pathValue(), filter: '工程文件 (*.emprojects;*.rgpj)|*.emprojects;*.rgpj|摸工坊工程 (*.emprojects)|*.emprojects|回声工坊工程 (*.rgpj)|*.rgpj|所有文件 (*.*)|*.*' });
            if (paths && paths[0]) { pathEl.value = fileName(paths[0]); box.querySelector('#rgpjList').click(); }
          } catch (e) { MW.toast('未能调用系统选择器：' + (e && e.message ? e.message : e), 'warn'); }
        });
        box.querySelector('#rgpjOpen').onclick = () => list(null);
        function bindEps() {
          box.querySelectorAll('#rgpjEps [data-ep]').forEach((b) => b.onclick = () => list(b.dataset.ep));
        }
        bindEps();
        if(picked)box.querySelector('#rgpjList').click();
      },
    });
  }

  function openEpisodes() {
    const eps = MW.S.episodes || [];
    if (!eps.length) return openRgpj();
    open({
      title: '选择剧集', size: 'narrow', eyebrow: `${MW.S.source?.kind === 'rgpj' ? '回声工坊工程' : '摸工坊工程'} · 共 ${eps.length} 集`,
      body: `<div class="episode-list">${eps.map((e,i) => {
        const current = ((MW.currentEpisode && MW.currentEpisode()) || MW.S.source?.episode || '') === e;
        return `<button type="button" data-ep="${esc(e)}" aria-current="${current}">
          <span>${String(i+1).padStart(2,'0')}</span><strong>${esc(e)}</strong><span>${current?'当前':'打开 →'}</span></button>`;
      }).join('')}</div>`,
      mount(box) {
        box.querySelector('[data-ep][aria-current="true"]')?.focus({preventScroll:true});
        box.querySelectorAll('[data-ep]').forEach((row) => row.onclick = async () => {
          try {
            const ep=row.dataset.ep, cur=(MW.currentEpisode && MW.currentEpisode()) || MW.S.source?.episode || '';
            if(ep===cur){close();if(MW.S.mode==='normal')window.MWEcho.openScript();return;}
            close();
            await window.MWEcho.openEpisode(ep);
          } catch (e) { MW.toast(e.message, 'err'); }
        });
      },
    });
  }

  /* ---------------- 导入 ---------------- */
  function openImport() {
    open({
      title: '导入素材与剧本', eyebrow: 'Import', size: 'wide',
      sub: '回声工坊三件套、聊天日志，或直接打开摸工坊 / 回声工坊工程。',
      body: `<div class="import-source">
        <button class="choice-card active" data-src="echo"><div class="ci"><svg><use href="#i-import"/></svg></div><div class="cn">回声工坊三件套</div><div class="cd">剧本 .rgl + 媒体定义 + 角色表</div></button>
        <button class="choice-card" data-src="log"><div class="ci"><svg><use href="#i-note"/></svg></div><div class="cn">聊天日志</div><div class="cd">QQ / 海豹骰 → 台词</div></button>
        <button class="choice-card" data-src="rgpj"><div class="ci"><svg><use href="#i-folder"/></svg></div><div class="cn">.emprojects / .rgpj 工程</div><div class="cd">两种工程自动识别打开</div></button>
      </div>
      <div class="import-pane active" data-pane="echo">
        <div class="form-grid">
          <div class="field"><label>剧本 .rgl</label><textarea class="textarea mono" id="impRgl" placeholder="粘贴中文指令或原始剧本，也可拖文件进来" style="min-height:110px"></textarea></div>
          <div class="field"><label>媒体定义 .txt</label><textarea class="textarea mono" id="impMedia" placeholder="粘贴媒体定义（可留空）" style="min-height:110px"></textarea></div>
          <div class="field"><label>角色表 .tsv <button class="btn tiny ghost" id="impXlsxBtn" style="float:right" title="从 Excel .xlsx 读取角色表">导入 xlsx</button></label><textarea class="textarea mono" id="impChars" placeholder="粘贴角色表，或点右上「导入 xlsx」（可留空）" style="min-height:110px"></textarea><input type="file" id="impXlsxFile" accept=".xlsx" hidden></div>
          <div class="field"><label>应用方式</label><div class="merge-opt"><button class="chip active" data-merge="replace">替换当前</button><button class="chip" data-merge="append">合并</button></div>
            <div class="form-note">合并时媒体与角色按名字去重，剧本追加到末尾。</div></div>
        </div>
        <div class="dropzone" id="impDrop"><svg><use href="#i-upload"/></svg>把 .rgl / .txt / .tsv / .xlsx 拖到这里，自动分栏</div>
        <div class="preview-box"><div class="ph"><span>解析预览</span><span id="impStat">等待输入</span></div><pre id="impPre">粘贴或拖入文件后，这里会显示行数、角色数与问题。</pre></div>
        <div class="modal-foot dlg-foot-flush"><button class="btn ghost" id="impCheck">先检查</button><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="impApply">应用</button></div></div>
      </div>
      <div class="import-pane" data-pane="log">
        <div class="field"><label>聊天记录</label><textarea class="textarea mono" id="logText" placeholder="把 QQ 导出、QQ 频道、复制文本或海豹骰日志粘进来" style="min-height:160px"></textarea></div>
        <div class="field" style="margin-top:8px"><label>格式</label><select class="select" id="logFmt">${MW.Dialogs.storyFormats}</select></div>
        <div class="preview-box"><div class="ph"><span>转成台词</span><span id="logStat">等待输入</span></div><pre id="logPre">识别后显示发言人数与转换结果。</pre></div>
        <div class="modal-foot dlg-foot-flush"><button class="btn ghost" id="logCheck">识别</button><button class="btn" id="logSmart">分集建新工程</button><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="logApply">应用</button></div></div>
      </div>
      <div class="import-pane dlg-import-pane-center" data-pane="rgpj">
        <div class="ci dlg-import-icon"><svg><use href="#i-folder"/></svg></div>
        <div class="dlg-import-desc">直接读取完整工程，保留媒体、角色、剧集</div>
        <button class="btn primary" id="impOpenRgpj" style="margin-top:14px">打开工程文件</button>
      </div>`,
      mount(box) {
        let src = 'echo', merge = 'replace';
        box.querySelectorAll('.import-source [data-src]').forEach((b) => b.onclick = () => {
          src = b.dataset.src;
          box.querySelectorAll('.import-source .choice-card').forEach((x) => x.classList.toggle('active', x === b));
          box.querySelectorAll('.import-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === src));
          if (src === 'rgpj') setTimeout(() => { close(); openRgpj(); }, 10);
        });
        box.querySelectorAll('[data-merge]').forEach((b) => b.onclick = () => {
          merge = b.dataset.merge;
          box.querySelectorAll('[data-merge]').forEach((x) => x.classList.toggle('active', x === b));
        });
        box.querySelector('#impOpenRgpj').onclick = () => { close(); openRgpj(); };
        const fileTo = (f) => {
          const ext = f.name.split('.').pop().toLowerCase();
          if (ext === 'xlsx') return loadXlsx(f);
          const r = new FileReader();
          r.onload = () => {
            if (ext === 'rgl') box.querySelector('#impRgl').value = r.result;
            else if (ext === 'tsv' || ext === 'csv') box.querySelector('#impChars').value = r.result;
            else box.querySelector('#impMedia').value = r.result;
            check();
          };
          r.readAsText(f, 'utf-8');
        };
        // xlsx 角色表：读成 base64 交给服务端解析成九列 TSV
        const xlsxFile = box.querySelector('#impXlsxFile');
        box.querySelector('#impXlsxBtn').onclick = () => xlsxFile.click();
        xlsxFile.onchange = () => loadXlsx(xlsxFile.files?.[0]);
        async function loadXlsx(f) {
          if (!f) return;
          box.querySelector('#impStat').textContent = '正在读取 xlsx…';
          try {
            const buf = await f.arrayBuffer();
            let bin = ''; const u8 = new Uint8Array(buf);
            for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
            const b64 = btoa(bin);
            const r = await MW.api.importXlsx(b64);
            box.querySelector('#impChars').value = r.chars || '';
            box.querySelector('#impStat').textContent = `${r.charRows} 角色（来自 ${f.name}）`;
            box.querySelector('#impPre').textContent = `角色：${(r.charNames || []).join('、') || '无'}\n\n${(r.chars || '').split('\n').slice(0, 8).join('\n')}`;
            MW.toast(`已读入 ${r.charRows} 个角色`, 'ok');
          } catch (e) {
            box.querySelector('#impStat').textContent = 'xlsx 读取失败';
            box.querySelector('#impPre').textContent = e.message || String(e);
          }
          xlsxFile.value = '';
        }
        const drop = box.querySelector('#impDrop');
        drop.onclick = () => {
          const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
          inp.accept = '.rgl,.txt,.tsv,.csv,.xlsx';
          inp.onchange = () => [...inp.files].forEach(fileTo);
          inp.click();
        };
        drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('drag'); };
        drop.ondragleave = () => drop.classList.remove('drag');
        drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('drag'); [...e.dataTransfer.files].forEach(fileTo); };

        async function check() {
          const rgl = MW.CommandZh.readScript(box.querySelector('#impRgl').value), media = box.querySelector('#impMedia').value, chars = box.querySelector('#impChars').value;
          if (!rgl.trim() && !media.trim() && !chars.trim()) return;
          box.querySelector('#impStat').textContent = '检查中…';
          try {
            const r = await MW.api.importEcho({ rgl, media, chars });
            box.querySelector('#impStat').textContent = `${r.scriptLines} 行 · ${r.charRows} 角色 · ${(r.errors || []).length} 错误${r.restored ? ` · 自动还原 ${r.restored} 行扩展` : ''}`;
            box.querySelector('#impPre').textContent = [
              r.restored ? `摸工坊扩展：${r.restored} 行「# [摸工坊扩展] …」会自动还原成演出指令` : '',
              `媒体：${r.mediaCount} 个（${(r.mediaTypes || []).join('、') || '无'}）`,
              `角色：${(r.charNames || []).join('、') || '无'}`,
              `剧本：${r.scriptLines} 行`,
              ...(r.errors || []).slice(0, 6).map((e) => `错误 第${e.line || '?'}行 ${e.message}`),
              ...(r.warnings || []).slice(0, 6).map((e) => `提醒 第${e.line || '?'}行 ${e.message}`),
            ].join('\n');
          } catch (e) { box.querySelector('#impPre').textContent = e.message; }
        }
        box.querySelector('#impCheck').onclick = check;
        box.querySelector('#impApply').onclick = async () => {
          const rgl = MW.CommandZh.readScript(box.querySelector('#impRgl').value);
          if (!rgl.trim()) return MW.toast('至少要有剧本', 'warn');
          const media = box.querySelector('#impMedia').value, chars = box.querySelector('#impChars').value;
          // 回声工坊剧本里被标成「# [摸工坊扩展] …」的行先还原成真正的演出指令，再写进工程
          let useRgl = rgl, restored = 0, settings=null;
          try {
            const rr = await MW.api.importEcho({ rgl, media: '', chars: '' });
            if (rr && typeof rr.rgl === 'string') useRgl = rr.rgl;
            restored = Number(rr && rr.restored) || 0;settings=rr?.lineSettings;
          } catch (e) { return MW.toast(e.message,'warn',6000); }
          MW.mark('导入剧本');
          if (merge === 'replace') {
            MW.S.doc.rgl = useRgl;
            MW.S.doc.overrides.lines = settings?.lines||{};
            MW.S.doc.overrides.lineConflicts = settings?.lineConflicts||[];
            MW.S.selection.line=1; MW.S.time=0;
            if (media.trim()) MW.S.doc.media = media;
            if (chars.trim()) MW.S.doc.chars = chars;
          } else {
            const old = MW.S.doc.rgl.trimEnd();
            const offset=old ? old.split('\n').length : 0;
            useRgl=useRgl.replace(/^(\s*#\s*(?:mw-pos|机位):)(\d+)/gm,(_,prefix,n)=>prefix+(Number(n)+offset));
            MW.S.doc.rgl = old ? old + '\n' + useRgl : useRgl;
            for(const [n,ov] of Object.entries(settings?.lines||{}))MW.cloneLineOverrideTo(offset+Number(n),ov);
            for(const c of settings?.lineConflicts||[]){
              const id=crypto.randomUUID();
              (MW.S.doc.overrides.lineConflicts??=[]).push({...c,id,sourceLine:offset+c.sourceLine,overrideData:{...c.overrideData,id}});
            }
            if (media.trim()) MW.S.doc.media = mergeText(MW.S.doc.media, media, /^([^\s=]+)\s*=/);
            if (chars.trim()) MW.S.doc.chars = mergeText(MW.S.doc.chars, chars, null);
          }
          MW.S.ui.dirty = true;
          close();
          await MW.compileNow();
          MW.emit('doc');
          MW.toast(restored ? `已导入 · 自动还原了 ${restored} 行摸工坊扩展指令` : '已导入', 'ok', restored ? 3000 : 2600);
        };
        const logInput=box.querySelector('#logText'),fmt=box.querySelector('#logFmt');
        let logDoc=null,seq=0;
        logInput.oninput=fmt.onchange=()=>{seq++;logDoc=null;box.querySelector('#logStat').textContent='等待识别';box.querySelector('#logPre').textContent='内容已改变，请重新识别';};
        box.querySelector('#logSmart').onclick=()=>MW.Dialogs.openSmart(logInput.value,fmt.value);
        box.querySelector('#logCheck').onclick = async () => {
          const token=++seq;logDoc=null;
          const text = box.querySelector('#logText').value;
          if (!text.trim()) return;
          try {
            const r = await MW.api.importLog(text, fmt.value);
            if(token!==seq||!logInput.isConnected)return;
            box.querySelector('#logStat').textContent = `${r.lines} 条 · ${r.speakers.length} 人`;
            box.querySelector('#logPre').textContent = `${(r.warnings||[]).join('\n')}\n说话人：${r.speakers.join('、')}\n\n${r.rgl.slice(0, 600)}${r.rgl.length > 600 ? '\n…' : ''}`;
            logDoc = r;
          } catch (e) { if(token===seq&&logInput.isConnected)box.querySelector('#logPre').textContent = e.message; }
        };
        box.querySelector('#logApply').onclick = async () => {
          if (!logDoc) return MW.toast('先点「识别」', 'warn');
          const r = logDoc;
          MW.mark('导入聊天日志');
          MW.S.doc.rgl = r.rgl;
          if (r.chars) MW.S.doc.chars = r.chars;
          MW.S.ui.dirty = true;
          close();
          await MW.compileNow();
          MW.emit('doc');
          MW.toast(`已导入 ${r.lines} 条发言`);
        };
      },
    });
  }

  function mergeText(base, add, keyRe) {
    if (!keyRe) return base.trimEnd() + '\n' + add;
    const seen = new Set();
    base.split('\n').forEach((l) => { const m = l.match(keyRe); if (m) seen.add(m[1]); });
    const extra = add.split('\n').filter((l) => { const m = l.match(keyRe); return m && !seen.has(m[1]) && !l.trim().startsWith('#'); });
    return base.trimEnd() + '\n' + extra.join('\n');
  }

  /* ---------------- 导出 ---------------- */
  function mountMovie(box){
    const $=s=>box.querySelector(s),panel=$('#moviePanel'),prefs=MW.Preferences.current;
    const total=MW.S.tl?.totalFrames||0,fps=MW.S.tl?.fps||30,head=Math.max(0,Math.min(total-1,Math.floor(MW.S.time||0)));
    panel.innerHTML=`<div class="movie-line"><strong>出片设置</strong>
      <select class="select" id="movieFormat" aria-label="出片方式"><option value="mp4">MP4 · H.264 成片</option><option value="matte">MP4 · 原视频 + 黑白蒙版（按图层合成）</option><option value="audio">音频 · 独立混音轨 (MP3/WAV)</option><option value="png">PNG · 单帧</option><option value="quickMP4">MP4 · 快速录制 10 秒</option><option value="quickWebm">WebM · 快速录制 10 秒</option></select>
      <output id="movieLength"></output></div>
      <fieldset id="movieControls"><div class="movie-line">
        <button class="btn small" data-span="all">整集</button><button class="btn small" data-span="clip">当前段</button><button class="btn small" data-span="head">从播放头开始</button>
        <span id="movieRangeNote">从第 0 帧计，结束帧不包含在内</span></div>
        <div class="movie-line" id="movieEpisodesRow">
          <strong>导出剧本（可多选）</strong>
          <span class="tiny" id="movieEpSummary"></span>
          <button type="button" class="btn tiny ghost" id="movieEpAll">全选</button>
          <button type="button" class="btn tiny ghost" id="movieEpNone">清空</button>
        </div>
        <div class="movie-layer-box" id="movieEpisodesBox">
          <div class="movie-slot-list" id="movieEpList"></div>
          <span class="movie-layer-note" id="movieEpNote">每个勾选的剧本单独建一个子文件夹；文件夹和导出文件名为「项目名-剧本名-时间」。</span>
        </div>
        <div class="movie-fields">
          <label>起始帧<input class="input" id="movieIn" type="number" min="0" max="${Math.max(0, total - 1)}" value="0"></label>
          <label data-film>结束帧<input class="input" id="movieOut" type="number" min="1" max="${total}" value="${total}"></label>
          <label data-video>输出宽度<select class="select" id="movieWidth"><option value="">跟随工程</option>${[640,960,1280,1920,2560,3840].map(w=>`<option value="${w}">${w} 像素</option>`).join('')}</select></label>
          <label data-film data-video>质量 · 越低越清晰<input class="input" type="number" id="movieCrf" min="0" max="51" value="${prefs.movieCrf}"></label>
          <label id="movieAudioFmtWrap" hidden>音频格式<select class="select" id="movieAudioFmt"><option value="mp3">MP3 (256kbps)</option><option value="wav">WAV (PCM 16-bit)</option></select></label>
        </div>
        <output id="movieTimes"></output>
        <div class="movie-outrow movie-line" id="movieOutRow">
          <label for="movieOutDir">导出路径</label>
          <input class="input mono" id="movieOutDir" type="text" spellcheck="false" autocomplete="off" placeholder="默认：工程项目本目录">
          <button class="btn small" type="button" id="movieOutBrowse">浏览…</button>
          <button class="btn small ghost" type="button" id="movieOutReset">恢复默认</button>
        </div>
        <div class="movie-outnote" id="movieOutNote"></div>
        <div data-film data-video class="movie-line"><label><input type="checkbox" id="movieAudio" checked> 混入配音、音效与音乐</label><label><input type="checkbox" id="movieSrt" ${prefs.movieSrt?'checked':''}> 同时导出字幕 SRT</label></div>
        <div class="movie-line" id="movieRendererRow">
          <label>渲染算法<select class="select" id="movieRenderer" aria-label="渲染算法"><option value="echo">回声工坊原生算法</option><option value="voukoder">Voukoder 渲染（专业编码）</option></select></label>
          <label data-vk hidden>编码<select class="select" id="movieVkCodec"><option value="h264">H.264（GPU 优先 / x264）</option><option value="hevc">H.265 / HEVC（GPU 优先 / x265）</option></select></label>
          <label data-vk hidden>质量预设<select class="select" id="movieVkPreset"></select></label>
        </div>
        <div class="movie-line" id="movieGpuRow"><label><input type="checkbox" id="movieHw" ${prefs.hwaccels?'checked':''}> GPU 高速渲染（硬件编码，黑白蒙版/Alpha 也优先 GPU）</label><label data-mp4only><input type="checkbox" id="movieAlphaExp" ${prefs.alphaexp?'checked':''}> 同时导出 Alpha 蒙版 (.alpha.mp4)</label></div>
        <div class="movie-outnote" id="movieGpuStatus" hidden></div>
        <div data-transparent class="movie-layer-box" hidden>
          <b>蒙版 / 透明导出图层（MP4 黑白蒙版）</b>
          <label><input type="checkbox" data-movie-layer="bg"> 背景</label>
          <label><input type="checkbox" data-movie-layer="am" checked> 动态立绘 (Am1–Am10)</label>
          <label><input type="checkbox" data-movie-layer="ams" checked> 常驻立绘 (AmS1–AmS8)</label>
          <label><input type="checkbox" data-movie-layer="bb" checked> 对话气泡 (Bb)</label>
          <label><input type="checkbox" data-movie-layer="bbs" checked> 常驻气泡 (BbS1–BbS8)</label>
          <label><input type="checkbox" data-movie-layer="subtitle" checked> 字幕</label>
          <label><input type="checkbox" data-movie-layer="fx" checked> 演出/特效</label>
          <details class="movie-slot-details" id="movieSlotDetails" hidden>
            <summary>逐槽位选择（可选）</summary>
            <div class="movie-slot-list" id="movieSlotList"></div>
          </details>
          <span class="movie-layer-note">导出两个视频：原视频（完整画面）＋ 黑白蒙版（选中图层白色剪影、其余黑色；H.264 小体积）。勾选 GPU 高速渲染后，原视频与黑白蒙版都会优先走显卡硬件编码。背景默认不勾选，避免整块蒙版遮住画面。</span>
        </div>
      </fieldset>`;
    const epList=$('#movieEpList');
    const curEp=String((MW.currentEpisode&&MW.currentEpisode())||'');
    const allEps=[...new Set((MW.S.episodes||[]).map(x=>String(x||'').trim()).filter(Boolean))];
    const epChoices=allEps.length?allEps:[curEp||'当前剧本'];
    const defaultEp=allEps.length?(allEps.includes(curEp)?curEp:allEps[0]):epChoices[0];
    function selectedEpisodes(){
      if(!epList)return [curEp||'当前剧本'];
      return [...epList.querySelectorAll('[data-movie-episode]')].filter(x=>x.checked).map(x=>x.dataset.movieEpisode);
    }
    let movieReady=false;
    if(epList){
      epList.innerHTML=epChoices.map(ep=>{
        const on=ep===defaultEp;
        const isCur=ep===curEp||(allEps.length<=1&&!curEp);
        return `<label class="movie-slot-item"><input type="checkbox" data-movie-episode="${esc(ep)}" value="${esc(ep)}" ${on?'checked':''}> ${esc(ep)}${isCur?' <span class="tiny">(当前)</span>':''}</label>`;
      }).join('');
      const refreshEpSummary=()=>{
        const all=[...epList.querySelectorAll('[data-movie-episode]')];
        const sel=all.filter(x=>x.checked).length;
        const sum=$('#movieEpSummary');if(sum)sum.textContent=`已选 ${sel} / ${all.length} 个剧本`;
        const allBtn=$('#movieEpAll'),noneBtn=$('#movieEpNone');
        if(allBtn)allBtn.disabled=sel===all.length;
        if(noneBtn)noneBtn.disabled=sel===0;
        if(movieReady)update();
      };
      epList.addEventListener('change',refreshEpSummary);
      $('#movieEpAll').onclick=()=>{epList.querySelectorAll('[data-movie-episode]').forEach(x=>x.checked=true);refreshEpSummary();};
      $('#movieEpNone').onclick=()=>{epList.querySelectorAll('[data-movie-episode]').forEach(x=>x.checked=false);refreshEpSummary();};
      refreshEpSummary();
    }
    const exportStamp=()=>{
      const d=new Date(),p=n=>String(n).padStart(2,'0');
      return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    };
    const select=$('#movieFormat'),start=$('#movieIn'),end=$('#movieOut'),width=$('#movieWidth'),crf=$('#movieCrf');
    const rendererSel=$('#movieRenderer'),vkCodecSel=$('#movieVkCodec'),vkPresetSel=$('#movieVkPreset');
    const gpuStatus=$('#movieGpuStatus');
    let gpuInfo=null,gpuProbeStarted=false;
    function refreshGpuStatus(){
      if(!gpuStatus)return;
      const m=mode(),still=m==='png',au=m==='audio',on=!!$('#movieHw')?.checked;
      if(still||au||!on){gpuStatus.hidden=true;return;}
      gpuStatus.hidden=false;
      if(!gpuInfo){
        gpuStatus.textContent='正在检测本机 GPU 硬件编码器（NVENC → QSV → AMF → MediaFoundation）…';
        if(!gpuProbeStarted){
          gpuProbeStarted=true;
          MW.api.ffmpeg?.(true).then(r=>{
            if(!gpuStatus.isConnected)return;
            gpuInfo=r?.gpu||{};
            refreshGpuStatus();
          }).catch(()=>{
            if(!gpuStatus.isConnected)return;
            gpuInfo={error:true};
            refreshGpuStatus();
          });
        }
        return;
      }
      if(gpuInfo.error){gpuStatus.textContent='无法预检硬件编码器，导出时将自动探测并回退软编码。';return;}
      const h264=gpuInfo.h264||'',hevc=gpuInfo.hevc||'';
      const dual=gpuInfo.dualH264?'（原视频 + 黑白蒙版/Alpha 双路 GPU）':'（双路会话受限时蒙版自动回退 libx264）';
      if(h264||hevc){
        const parts=[];
        if(h264)parts.push(`H.264 → ${h264}`);
        if(hevc)parts.push(`HEVC → ${hevc}`);
        gpuStatus.textContent=`已就绪 GPU 编码：${parts.join(' · ')} ${dual}`;
      }else{
        const note=gpuInfo.h264Note||gpuInfo.hevcNote||'未检测到可用硬件编码器';
        gpuStatus.textContent=`未检测到可用 GPU 编码器（导出时将自动回退软编码）：${note}`;
      }
    }
    const VK_PRESETS={
      h264:[['general','通用（slow）'],['fast','快速（faster）'],['high','高压缩（veryslow）']],
      hevc:[['general8','通用 8bit（推荐）'],['general10','通用 10bit（体积更小）'],['anime10','动漫 / 低帧率 10bit'],['high8','电影级高压缩 8bit（极慢）'],['high10','电影级高压缩 10bit（极慢）'],['fast','快速']],
    };
    function syncVkPresets(force){
      const codec=vkCodecSel?.value||'h264';
      if(!vkPresetSel||(!force&&vkPresetSel.dataset.codec===codec))return;
      const prev=vkPresetSel.value,list=VK_PRESETS[codec]||VK_PRESETS.h264;
      vkPresetSel.innerHTML=list.map(([v,l])=>`<option value="${v}">${l}</option>`).join('');
      vkPresetSel.dataset.codec=codec;
      if(list.some(([v])=>v===prev))vkPresetSel.value=prev;
    }
    if(vkCodecSel)vkCodecSel.addEventListener('change',()=>{syncVkPresets(true);update();});
    if(rendererSel)rendererSel.addEventListener('change',update);
    const outDirInput=$('#movieOutDir');
    const projectDir=()=>{
      const src=String(MW.S.source?.path||'').trim();
      if(src){const i=Math.max(src.lastIndexOf('\\'),src.lastIndexOf('/'));if(i>0)return src.slice(0,i);}
      const bundle=String(MW.S.localBundle?.path||'').trim();
      if(bundle){
        const clean=bundle.replace(/[\\/]+$/,'');
        // .emprojects / 旧 project.json 是单文件工程，导出默认目录取其所在文件夹。
        if(/\.(?:emprojects|rgpj|json)$/i.test(clean)){const i=Math.max(clean.lastIndexOf('\\'),clean.lastIndexOf('/'));if(i>0)return clean.slice(0,i);}
        return clean;
      }
      return String(MW.S.server?.projectsDir||'').replace(/[\\/]+$/,'');
    };
    const refreshOutNote=()=>{
      const def=projectDir();
      const note=$('#movieOutNote');
      if(outDirInput)outDirInput.placeholder=def?`默认：${def}`:'默认：工程项目本目录';
      if(note)note.textContent=outDirInput&&outDirInput.value.trim()
        ? `导出到：${outDirInput.value.trim()}（每个剧本各自新建「项目名-剧本名-时间」子文件夹）`
        : (def?`留空则导出到工程项目本目录：${def}（每个剧本各自新建「项目名-剧本名-时间」子文件夹）`:'留空则导出到工程项目本目录（每个剧本各自新建「项目名-剧本名-时间」子文件夹）');
    };
    const pickOutDir=async()=>{
      const initialDir=String(outDirInput.value.trim()||projectDir()||'').trim();
      try{
        // 导出面板本身是模态弹窗，不能再叠内置资源管理器（会替换掉当前弹窗），这里走系统文件夹选择框。
        const picked=await MW.native.pickDirectory({title:'选择导出文件夹',initialDir});
        const dir=Array.isArray(picked)?picked[0]:(typeof picked==='string'?picked:'');
        if(dir){outDirInput.value=dir;refreshOutNote();}
      }catch(e){MW.toast((e&&e.message)||'无法选择导出文件夹','warn');}
    };
    if(outDirInput){
      outDirInput.addEventListener('input',refreshOutNote);
      $('#movieOutBrowse').onclick=pickOutDir;
      $('#movieOutReset').onclick=()=>{outDirInput.value='';refreshOutNote();outDirInput.focus();};
      refreshOutNote();
    }
    function buildSlotLayers(){
      const list=$('#movieSlotList'),details=$('#movieSlotDetails');
      if(!list||!details)return;
      const used=new Set();
      for(const seg of (MW.S.tl?.segments||[])){
        for(const sp of (seg.scene?.sprites||[])){
          if((sp.alpha??100)<=0)continue;
          let k=MW.EchoOrder?.spriteLayer?.(sp)||String(sp.layer||'').trim();
          if(k==='AmS')k='AmS1';
          if(/^Am(?:[1-9]|10|S[1-8])$/.test(k))used.add(k);
        }
        for(const b of (seg.scene?.bubbles||[])){
          let k=MW.EchoOrder?.bubbleLayer?.(b)||String(b.layer||'').trim();
          if(k==='BbS')k='BbS1';
          if(/^BbS[1-8]$/.test(k))used.add(k);
        }
      }
      if(!used.size){details.hidden=true;return;}
      const order=MW.EchoOrder?.effective?.(MW.S.doc)||[];
      const rank=k=>{const i=order.indexOf(k);return i<0?999:i;};
      const slots=[...used].sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b));
      list.innerHTML=slots.map(k=>{
        const g=k.startsWith('AmS')?'ams':k.startsWith('BbS')?'bbs':'am';
        return `<label class="movie-slot-item"><input type="checkbox" data-movie-layer="${esc(k.toLowerCase())}" data-movie-slot="${g}" checked> ${esc(k)}</label>`;
      }).join('');
      details.hidden=false;
    }
    buildSlotLayers();
    let id='',stopping=false;
    const mode=()=>select.value.startsWith('quick')?'quick':select.value;
    movieReady=true;
    function update(){
      const m=mode(),still=m==='png',quick=m==='quick',au=m==='audio',mp4=m==='mp4',matte=m==='matte';
      const multiEp=!still&&!quick&&selectedEpisodes().length>1;
      $('#movieControls').hidden=quick;
      panel.querySelectorAll('[data-film]').forEach(el=>el.hidden=still);
      panel.querySelectorAll('[data-video]').forEach(el=>el.hidden=au);
      panel.querySelectorAll('[data-mp4only]').forEach(el=>el.hidden=!mp4);
      $('#movieAudioFmtWrap').hidden=!au;
      const transparent=matte||(m==='mp4'&&$('#movieAlphaExp')?.checked);
      panel.querySelectorAll('[data-transparent]').forEach(el=>el.hidden=!transparent);
      const gpuRow=$('#movieGpuRow');
      if(gpuRow)gpuRow.hidden=still||au;
      const rendererRow=$('#movieRendererRow');
      if(rendererRow){
        rendererRow.hidden=still||au;
        const vk=!still&&!au&&rendererSel&&rendererSel.value==='voukoder';
        panel.querySelectorAll('[data-vk]').forEach(el=>el.hidden=!vk);
        if(vk)syncVkPresets();
      }
      refreshGpuStatus();
      panel.querySelectorAll('[data-movie-slot]').forEach(el=>{
        const parent=panel.querySelector(`[data-movie-layer="${el.dataset.movieSlot}"]`);
        el.disabled=!!(parent&&!parent.checked);
      });
      start.disabled=multiEp;
      end.disabled=multiEp;
      panel.querySelectorAll('[data-span]').forEach(el=>{el.disabled=multiEp;});
      panel.querySelectorAll('[data-span]:not([data-span="head"])').forEach(el=>el.hidden=still);
      $('[data-span="head"]').textContent=still?'取播放头画面':'从播放头开始';
      $('#movieRangeNote').textContent=still?'输入帧号可改取其他画面':multiEp?'多选剧本时按每集各自整集长度导出（避免帧区间越界或截断）':'从第 0 帧计，结束帧不包含在内';
      const a=start.valueAsNumber,b=end.valueAsNumber,n=b-a,seg=MW.segAt(head);
      const valid=multiEp||(start.value&&start.checkValidity()&&(still||end.value&&end.checkValidity()&&n>0));
      $('#movieTimes').textContent=multiEp?`出片范围　每个剧本各自从第 0 帧导出整集`:!valid?'请填写有效的帧号':still?`时间点　${MW.fmtTime(a,fps)}`:`出片范围　${MW.fmtTime(a,fps)}  →  ${MW.fmtTime(b,fps)}`;
      const span=(!valid||multiEp)?'':still?(a===head?'head':''):a===0&&b===total?'all':a===head&&b===total?'head':a===(seg?.stmtStart??seg?.start)&&b===(seg?.stmtEnd||seg?.end)?'clip':'';
      panel.querySelectorAll('[data-span]').forEach(el=>el.setAttribute('aria-pressed',String(span===el.dataset.span)));
      $('#movieLength').textContent=quick?'从片头实时录制':still?'单张图片':multiEp?`批量导出 ${selectedEpisodes().length} 个剧本`:au?'仅混录音频轨':matte?'原视频 + MP4 黑白蒙版 · 按图层合成':n>0?`${n} 帧 · ${(n/fps).toFixed(2)} 秒 · ${fps} fps`:'请检查帧范围';
    }
    panel.oninput=update;
    const alphaExpEl=$('#movieAlphaExp'); if(alphaExpEl) alphaExpEl.addEventListener('change',update);
    select.onchange=()=>{
      if(mode()==='png')start.value=head;
      else{
        const curA=Number(start.value),curB=Number(end.value);
        if(!Number.isFinite(curA)||curA<0||curA>=total||!Number.isFinite(curB)||curB<=curA||curB>total){start.value=0;end.value=total;}
      }
      update();
    };
    panel.querySelectorAll('[data-span]').forEach(el=>el.onclick=()=>{
      const seg=MW.segAt(head),key=el.dataset.span;
      start.value=key==='all'?0:key==='head'?head:(seg?.stmtStart??seg?.start??head);
      end.value=key==='clip'?(seg?.stmtEnd||seg?.end||total):total;update();
    });
    function stop(){stopping=true;$('#expCancel').disabled=true;$('#expStep').textContent='正在停止…';}
    async function run(set,log,cancel){
      const controls=[...box.querySelectorAll('.export-card,[data-take],#moviePanel input,#moviePanel button,#moviePanel select')];
      try{
        const m=mode(),png=m==='png',au=m==='audio';
        const episodes=selectedEpisodes();
        if(!episodes.length)throw Error('请至少勾选一个要导出的剧本');
        const multiEp=!png&&episodes.length>1;
        for(const input of png?[start]:multiEp?(au?[]:[crf]):au?[start,end]:[start,end,crf])if(!input.value||!input.checkValidity()){input.focus();throw Error('请检查'+input.parentNode.textContent+'的范围和整数格式');}
        const opts={format:m,start:multiEp?0:start.valueAsNumber};
        const outDirRaw=String(outDirInput?.value||'').trim();
        if(outDirRaw){
          if(!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(outDirRaw)){outDirInput.focus();throw Error('导出路径要填完整绝对路径，例如 D:\\导出；留空则导出到项目目录');}
          opts.outDir=outDirRaw;
        }
        if(!au&&width.value)opts.width=+width.value;
        if(au)Object.assign(opts,{...(multiEp?{}:{end:end.valueAsNumber}),audio:true,audioFormat:$('#movieAudioFmt').value});
        else if(!png)Object.assign(opts,{
          ...(multiEp?{}:{end:end.valueAsNumber}),crf:crf.valueAsNumber,audio:$('#movieAudio').checked,srt:$('#movieSrt').checked,
          hwaccels:$('#movieHw').checked,alphaexp:m==='mp4'&&$('#movieAlphaExp').checked,
        });
        if(!png&&!au){
          if(rendererSel&&rendererSel.value==='voukoder'){
            opts.renderer='voukoder';
            opts.vkCodec=vkCodecSel?.value||'h264';
            opts.vkPreset=vkPresetSel?.value||'';
          }
          const transparent=m==='matte'||(m==='mp4'&&$('#movieAlphaExp').checked);
          if(transparent){
            opts.layers={};
            panel.querySelectorAll('[data-movie-layer]').forEach(el=>{opts.layers[el.dataset.movieLayer]=el.checked;});
          }
        }
        exportingMovie=true;stopping=false;controls.forEach(el=>el.disabled=true);
        set(0,'正在准备…');cancel.scrollIntoView({block:'nearest'});
        const projectName=String(MW.S.doc?.meta?.name||'未命名工程').trim()||'未命名工程';
        const total=episodes.length;
        try{MW.Log?.info?.('export',`开始导出视频（${total} 个剧本）`,{format:m,project:projectName,outDir:String(opts.outDir||''),srt:!!opts.srt,matte:m==='matte',alphaexp:!!opts.alphaexp,layers:opts.layers||null});}catch(e){}
        const resultPaths=[],failures=[];
        let succeeded=0,sawWarnings=0,lastJob=null,cancelled=false;
        const loadDoc=async(ep)=>{
          const current=String((MW.currentEpisode&&MW.currentEpisode())||'');
          const isSingle=!MW.S.episodes?.length;
          if(isSingle||ep===current||ep==='当前剧本')return {doc:MW.S.doc,label:ep};
          const lb=MW.S.localBundle;
          if(lb?.name&&(!lb.episodes?.length||lb.episodes.includes(ep))){
            try{
              const r=await MW.api.load(lb.name,ep,true);
              return {doc:r.doc,label:r.episode||ep};
            }catch(bundleErr){
              if(!MW.S.source?.path)throw bundleErr;
            }
          }
          if(MW.S.source?.path){
            const r=await MW.api.rgpjOpen(MW.S.source.path,ep,false,true);
            return {doc:r.doc,label:r.episode||ep};
          }
          throw Error('当前工程无法读取剧本「'+ep+'」');
        };
        const showCopy=()=>{
          const copy=$('#copyMovie');copy.hidden=false;
          copy.onclick=()=>copyText(resultPaths.join('\n')).then(()=>MW.toast('路径已复制')).catch(()=>MW.toast('请在上方选中路径复制','warn'));
        };
        for(let i=0;i<total;i++){
          const ep=episodes[i];
          if(stopping){cancelled=true;break;}
          const prefix=total>1?`[${i+1}/${total}] ${ep} · `:'';
          try{
            set(Math.min(99,Math.round((i/total)*100)),prefix+'读取剧本…');
            const {doc,label}=await loadDoc(ep);
            if(stopping){cancelled=true;break;}
            const stamp=exportStamp();
            const currentEp=String((MW.currentEpisode&&MW.currentEpisode())||'');
            const jobOpts={...opts,projectName,episodeName:label,stamp};
            // 单集导出若选的不是当前集（或 PNG 超出目标集总帧数），按目标集整集/首帧兜底。
            if(!multiEp&&label!==currentEp&&label!=='当前剧本'){
              if(png)jobOpts.start=0;
              else{jobOpts.start=0;delete jobOpts.end;}
            }
            try{MW.Log?.info?.('export',`出片开始：${label}`,{format:m,project:projectName,episode:label,stamp});}catch(e){}
            let job=await MW.api.movieDoc('start',doc,jobOpts);
            id=job.id;
            let failuresCount=0,seenLogs=0;
            const flushLogs=(j)=>{
              const list=Array.isArray(j.logs)?j.logs:[];
              while(seenLogs<list.length){const line=list[seenLogs++];logTask(line);log.append(ansi(line),document.createTextNode('\n'));}
            };
            flushLogs(job);
            while(!job.terminal){
              const frac=job.done/Math.max(1,job.frames);
              set(Math.min(99,Math.round(((i+frac)/total)*100)),prefix+(stopping?'正在停止…':`${job.phase} · ${job.done} / ${job.frames} 帧`));
              await new Promise(r=>setTimeout(r,450));
              try{job=await MW.api.movie(stopping?'cancel':'status',id);failuresCount=0;flushLogs(job);}
              catch(e){if(++failuresCount>=3)throw Error(`查询中断，任务可能仍在继续。请检查 ${job.directory}。${e.message}`);}
            }
            flushLogs(job);
            if(job.phase==='已取消'||stopping){cancelled=true;break;}
            if(!job.generated)throw Error(job.message||'未生成文件');
            const paths=[job.colorPath,job.alphaPath,job.path,job.subtitle].filter(Boolean);
            resultPaths.push(...paths);
            if(Array.isArray(job.warnings)&&job.warnings.length)sawWarnings++;
            succeeded++;lastJob=job;
            if(i+1<total)set(Math.round(((i+1)/total)*100),`${prefix}完成 · ${job.width} × ${job.height} · ${job.frames} 帧`);
            else set(99,`${prefix}完成 · ${job.width} × ${job.height} · ${job.frames} 帧`);
            try{MW.Log?.info?.('export',`出片完成：${label}`,{paths,warnings:Array.isArray(job.warnings)?job.warnings.length:0});}catch(e){}
            logTask(`[${label}] 完成：${paths.join(' · ')}`);
          }catch(e){
            failures.push(`${ep}：${e&&e.message?e.message:e}`);
            try{MW.Log?.error?.('export',`出片失败：${ep}`,{error:e&&e.message?e.message:String(e)});}catch(_){}
            logTask(`[${ep}] 失败：${e&&e.message?e.message:e}`);
          }finally{id='';}
        }
        if(cancelled){
          try{MW.Log?.info?.('export','已停止导出',{completed:succeeded,total});}catch(e){}
          if(resultPaths.length){set(100,`已停止 · 已完成 ${succeeded} 个剧本`,resultPaths.join('\n'));showCopy();}
          else set(0,'已停止','未生成文件');
          return;
        }
        if(!resultPaths.length)throw Error(failures.join('\n')||'未生成文件');
        showCopy();
        if(failures.length){
          set(100,`部分完成 · 成功 ${succeeded} / ${total} 个剧本`,resultPaths.join('\n')+'\n\n失败：\n'+failures.join('\n'));
          exportDone();
          MW.toast(`批量导出完成，但有 ${failures.length} 个剧本失败`,'warn',4200);
        }else if(total>1){
          set(100,`完成 · ${total} 个剧本 · 共 ${resultPaths.length} 个文件`,resultPaths.join('\n'));
          exportDone();
          MW.toast(sawWarnings?`已批量导出 ${total} 个剧本，请检查声音提醒`:`已批量导出 ${total} 个剧本，共 ${resultPaths.length} 个文件`,'ok',3600);
        }else{
          const step=lastJob?`完成 · ${lastJob.width} × ${lastJob.height} · ${lastJob.frames} 帧`:'完成';
          set(100,step,resultPaths.join('\n'));
          exportDone();
          MW.toast(sawWarnings?'已出片，请检查声音提醒':(lastJob&&lastJob.colorPath?'已导出原视频和黑白蒙版':'已保存到导出子文件夹'),sawWarnings?'warn':'ok');
        }
      }catch(e){
        try{MW.Log?.error?.('export','导出无法完成',{error:e&&e.message?e.message:String(e)});}catch(_){}
        set(0,'无法完成出片',e.message);log.scrollIntoView({block:'nearest'});
      }
      finally{id='';exportingMovie=false;controls.forEach(el=>el.disabled=false);}
    }
    return {mode,run,stop,selected:selectedEpisodes,quickMP4:()=>select.value==='quickMP4',show(){update();panel.scrollIntoView({block:'nearest'});}};
  }

  function openExport(initialFormat='video') {
    const formats = [
      { id: 'video', name: '视频', desc: '整集、选段、当前画面或 10 秒预览', ext: 'mp4 / png / webm', icon: 'film' },
      { id: 'xml', name: 'PR 工程 XML', desc: 'Premiere Pro / FCP7 多轨工程，可勾选只导出背景、立绘、气泡、音频等轨道', ext: '.xml', icon: 'film' },
      { id: 'rgpj', name: '回声工坊工程', desc: '写回原 .rgpj（先备份）；无原文件时导出新工程', ext: '.rgpj', icon: 'save' },
      { id: 'json', name: '摸工坊工程', desc: '完整工程 + 时间轴，便于归档', ext: '.mow.json', icon: 'save' },
      { id: 'pack', name: '工程打包（含素材）', desc: '工程 + 全部用到的素材，按类型归类成 zip', ext: '.zip', icon: 'folder' },
    ];
    open({
      title: '导出', eyebrow: 'Export', size: 'wide',
      sub: '选择交付格式。视频可以只出当前画面、一个镜头，或整集。',
      body: `${MW.Atelier.matrix()}<div class="export-grid">${formats.map((f, i) => `<button class="export-card ${i === 0 ? 'active' : ''}" data-fmt="${f.id}">
        <div class="en"><svg><use href="#i-${f.icon}"/></svg>${f.name}</div><div class="ed">${f.desc}</div><div class="eb">${f.ext}</div></button>`).join('')}</div>
        <section id="moviePanel" hidden></section><section id="expXmlOpts" hidden style="margin-top:8px">
          <div class="exp-track-head"><b>导出轨道</b><span class="exp-track-acts"><button type="button" class="btn small ghost" data-exp-track-act="all">全选</button><button type="button" class="btn small ghost" data-exp-track-act="none">清空</button></span></div>
          <div class="exp-track-grid" role="group" aria-label="Premiere XML 导出轨道">
            <label><input type="checkbox" data-exp-track="bg" checked>背景轨 <code>BG</code></label>
            <label><input type="checkbox" data-exp-track="am" checked>动态立绘 <code>Am</code></label>
            <label><input type="checkbox" data-exp-track="ams" checked>常驻立绘 <code>AmS</code></label>
            <label><input type="checkbox" data-exp-track="bb" checked>气泡底图 <code>Bb</code></label>
            <label><input type="checkbox" data-exp-track="bb_tx" checked>气泡文字 <code>Bb_text</code></label>
            <label><input type="checkbox" data-exp-track="bgm" checked>BGM 音乐</label>
            <label><input type="checkbox" data-exp-track="se" checked>音效 <code>SE</code></label>
            <label><input type="checkbox" data-exp-track="voice" checked>配音 <code>Voice</code></label>
          </div>
          <div class="form-note">只导出勾选的轨道；不勾选的轨道不会出现在 XML 里。</div>
          <label class="exp-track-force"><input type="checkbox" id="expForceSplit" ${MW.Preferences?.current?.forceSplitClip?'checked':''}> 强制在所有断句小节处切分 XML 图层 (force_split_clip)</label>
          <label class="exp-track-force"><input type="checkbox" id="expXmlSrt"> 同时导出字幕 SRT（同名字幕文件）</label>
        </section><div id="expOptions" style="margin-top:12px">
          <div class="form-grid">
            <div class="field"><label>分辨率</label>
              <div class="val mono">${(MW.S.doc.config && MW.S.doc.config.width) || 1920} × ${(MW.S.doc.config && MW.S.doc.config.height) || 1080}（跟随工程）</div></div>
            <div class="field"><label>帧率</label>
              <div class="val mono">${(MW.S.tl ? MW.S.tl.fps : (MW.S.doc.config && MW.S.doc.config.frameRate) || 30)} fps（跟随工程）</div></div>
          </div>
          <div class="form-note">跟随工程设置，可在设置里改；导出内容由 Rust 内核按当前时间轴生成。</div>
        </div>
        <div class="export-note"><svg><use href="#i-help"/></svg><span id="expNote">离线出片使用本机 Edge / Chrome，程序已内置 FFmpeg 并默认用它编码 MP4。混入已绑定的素材，不会自动朗读。</span></div>
        <div class="progress-wrap" id="expProgress" hidden>
          <div class="progress-top"><span id="expStep">准备中</span><span class="pct" id="expPct">0%</span></div>
          <div class="progress-bar"><i id="expBar"></i></div>
          <div class="progress-log" id="expLog" role="status"></div><button hidden type="button" class="btn small" id="copyMovie">复制文件路径</button>
          <div style="margin-top:8px" id="expCancelWrap" hidden><button class="btn small ghost" id="expCancel">取消录制</button></div>
        </div>`,
      footer: `<span class="tiny" id="expSummary">${MW.S.summary ? MW.S.summary.stats.dialogueCount + ' 句 · ' + MW.fmtTime(MW.S.summary.stats.totalFrames, MW.S.tl ? MW.S.tl.fps : 30) : ''}</span>
        <div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="expRun"><svg><use href="#i-export"/></svg>开始导出</button></div>`,
      mount(box) {
        MW.Atelier.bindMatrix(box);let fmt = 'video';
        const compat = false, movie=mountMovie(box);
        box.querySelectorAll('[data-fmt]').forEach((b) => b.onclick = () => {
          fmt = b.dataset.fmt;
          box.querySelector('#expXmlOpts').hidden=fmt!=='xml';
          box.querySelector('#expOptions').hidden=fmt==='video';
          box.querySelector('#moviePanel').hidden=fmt!=='video';
          box.querySelector('#expProgress').hidden=true;
          if(fmt==='video')movie.show();else if(initialFormat==='video')box.querySelector('.modal-body').scrollTop=0;
          box.querySelectorAll('[data-fmt]').forEach((x) => x.classList.toggle('active', x === b));
          box.querySelector('#expNote').textContent = fmt==='xml'?'生成 Premiere Pro / FCP7 多轨 XML (xmeml v4)，含 BG/Am/Bb/Text/BGM/SE/Voice 轨与关键帧；可在上方勾选只导出需要的轨道，并选择是否同时导出字幕 SRT。':fmt === 'video'
            ? '离线出片使用本机 Edge / Chrome，程序已内置 FFmpeg 并默认用它编码 MP4。混入已绑定的素材，不会自动朗读；字幕可在下方勾选另存 SRT。'
            : '导出由 Rust 内核生成，和界面看到的时间轴完全同源。';
        });
        [...box.querySelectorAll('.export-card')].find(el=>el.dataset.fmt===initialFormat)?.click();
        box.querySelectorAll('[data-exp-track-act]').forEach((btn) => btn.onclick = () => {
          const on = btn.dataset.expTrackAct === 'all';
          box.querySelectorAll('[data-exp-track]').forEach((el) => { el.checked = on; });
        });
        const cancelWrap = box.querySelector('#expCancelWrap');
        const cancelBtn = box.querySelector('#expCancel');
        if (cancelBtn) cancelBtn.onclick = () => {
          if(exportingMovie){movie.stop();return;}
          recordCancelled = true;
          recording = false;
          try { if (activeRec && activeRec.state !== 'inactive') activeRec.stop(); } catch (e) {}
        };
        box.querySelector('#expRun').onclick = async () => {
          const btn = box.querySelector('#expRun');
          if (!btn || btn.disabled) return;   // 防连点：一次导出只跑一遍
          const selectedTracks = fmt === 'xml'
            ? [...box.querySelectorAll('[data-exp-track]')].filter((el) => el.checked).map((el) => el.dataset.expTrack)
            : [];
          if (fmt === 'xml' && !selectedTracks.length) return MW.toast('至少要勾选一条要导出的轨道', 'warn', 2200);
          btn.disabled = true;
          box.querySelector('#copyMovie').hidden=true;
          const prog = box.querySelector('#expProgress');
          prog.hidden = false;
          const bar = box.querySelector('#expBar'), pct = box.querySelector('#expPct'), step = box.querySelector('#expStep'), log = box.querySelector('#expLog');
          const set = (p, s, line) => { if(line||p===100)logTask(line||s);bar.style.width = p + '%'; pct.textContent = Math.round(p) + '%'; if (s) step.textContent = s; if (line) log.textContent += line + '\n'; };
          try {
            MW.Log?.info?.('export',`开始导出：${fmt}`,{format:fmt,mode:fmt==='video'?movie.mode():''});
            if (fmt === 'video') {
              const mode=movie.mode();
              log.textContent='';
              cancelWrap.hidden=false;cancelBtn.disabled=false;
              cancelBtn.textContent=mode==='quick'?'取消录制':'停止出片';
              if(mode==='quick')await recordWebm(10,set,box,movie.quickMP4());
              else await movie.run(set,log,cancelBtn);
              return;
            }
            if (fmt === 'rgpj') {
              if(MW.S.source?.path&&!await MW.native.confirm(`写回原工程的「${MW.S.source.episode}」和共用素材表？\n${MW.S.source.path}\n写入前会备份。只想分享工程文件请改选「摸工坊工程」。`)){prog.hidden=true;return;}
              set(30, '整理工程结构');
              try {
                const r = await MW.api.rgpjSave(MW.S.doc, (MW.S.source && MW.S.source.episode) || '');
                if(MW.S.source?.episode===r.episode)MW.S.source.draft=false;
                if (MW.S.ui) MW.S.ui.dirty = false;
                MW.emit('save-state');
                set(100, '写回完成');
                step.textContent = '已写回原 .rgpj';
                log.textContent += '文件：' + r.path + '\n备份：' + r.backup + '\n';
                exportDone();
                const parts = String(r.backup).split(/[\\/]/);
                MW.toast('已写回 .rgpj（备份：' + parts[parts.length - 1] + '）', 'ok', 3200);
              } catch (e) {
                const code = e && e.payload && e.payload.error && e.payload.error.code;
                if (code === 'E_NO_RGPJ') {
                  const r = await MW.api.exportDoc(MW.S.doc, 'rgpj');
                  const saved = await saveExportFiles([r], { title: '保存回声工坊工程' });
                  if (saved.cancelled) { set(0, '已取消保存'); return; }
                  set(100, '已导出新工程', saved.paths.join('\n'));
                  if (!saved.browser && saved.paths.length) {
                    const cp = box.querySelector('#copyMovie'); cp.hidden = false;
                    cp.onclick = () => copyText(saved.paths.join('\n')).then(() => MW.toast('路径已复制'));
                  }
                  exportDone();
                  MW.toast('当前工程没有原 .rgpj，已导出为 ' + (saved.paths[0] || r.filename), 'ok', 3000);
                } else {
                  set(100, '失败');
                  log.textContent = e.message;
                  MW.toast(e.message, 'err', 4200);
                }
              }
              return;
            }
            if (fmt === 'pack') {
              set(8, '收集素材', '正在把工程与素材归类打包…');
              try {
                const r = await MW.api.projectPack(MW.S.doc);
                set(88, '打包完成', `${r.files} 个素材 · ${(r.bytes / 1024 / 1024).toFixed(1)} MB`);
                if (r.downloadUrl && !location.search.includes('desktop=1')) {
                  const a = document.createElement('a');
                  a.href = r.downloadUrl; a.download = r.name;
                  document.body.appendChild(a); a.click(); a.remove();
                }
                set(100, '完成', '已保存：' + r.path + (r.skipped && r.skipped.length ? `（${r.skipped.length} 个素材缺失已跳过）` : ''));
                const cp = box.querySelector('#copyMovie');
                if (cp && r.path) {
                  cp.hidden = false;
                  cp.onclick = () => copyText(r.path).then(() => MW.toast('路径已复制')).catch(() => MW.toast('请在上方选中路径复制', 'warn'));
                }
                exportDone();
                const report=r.rehearsal;
                step.textContent=report?.passed?'离线彩排通过 · 可交给别人':'已打包 · 暂不建议交付';
                log.textContent+='\n'+(report?.passed?`只使用包内 ${report.entries} 份文件重新打开，核对 ${report.references} 项依赖，已移除临时副本。`:[...(report?.missing||[]),...(report?.errors||[])].join('\n'));
                MW.toast(step.textContent,report?.passed?'ok':'warn',4000);
              } catch (e) {
                set(100, '打包失败', e.message);
                MW.toast('打包失败：' + e.message, 'err');
              }
              return;
            }
            set(12, '编译工程', '正在核对时间轴…');
            try {
              const format = fmt;
              const forceSplit = !!(format === 'xml' && box.querySelector('#expForceSplit')?.checked);
              const xmlExtra = format === 'xml'
                ? {
                    projectName: String(MW.S.doc?.meta?.name || '').trim(),
                    episodeName: String((MW.currentEpisode && MW.currentEpisode()) || MW.S.source?.episode || MW.S.localBundle?.episode || '').trim(),
                    stamp: exportStampNow(),
                  }
                : undefined;
              const r = await MW.api.exportDoc(MW.S.doc, format, compat, forceSplit, format === 'xml' ? selectedTracks : undefined, xmlExtra);
              const outputs = [r];
              if (fmt === 'xml' && box.querySelector('#expXmlSrt')?.checked) {
                set(60, '生成字幕', '正在生成同名字幕 SRT…');
                outputs.push(await MW.api.exportDoc(MW.S.doc, 'srt', compat, false));
              }
              set(70, '生成文件', outputs.map(x=>`${x.filename} · ${(x.bytes / 1024).toFixed(1)} KB`).join(String.fromCharCode(10)));
              const saved = await saveExportFiles(outputs, {
                title: fmt === 'xml' ? '保存 Premiere Pro XML 工程' : '保存导出文件',
                textAssets: fmt === 'xml' ? (r.textAssets || []) : undefined,
              });
              if (saved.cancelled) { set(0, '已取消保存'); return; }
              if (!saved.browser && saved.paths.length) {
                log.textContent += '已保存：\n' + saved.paths.join('\n') + '\n';
                if (saved.textPaths && saved.textPaths.length) log.textContent += `文字轨图片：${saved.textPaths.length} 张（${saved.textPaths[0].replace(/[\\/][^\\/]+$/, '')}）\n`;
                const cp = box.querySelector('#copyMovie'); cp.hidden = false;
                cp.onclick = () => copyText(saved.paths.join('\n')).then(() => MW.toast('路径已复制'));
              }
              set(100, '完成');
              exportDone();
              MW.toast(outputs.length > 1 ? `导出完成（XML + 字幕 SRT，共 ${outputs.length} 个文件）` : '导出完成', 'ok', 3000);
            } catch (e) { MW.Log?.error?.('export','导出失败',{format:fmt,error:e&&e.message?e.message:String(e)}); set(100, '失败'); log.textContent = e.message; MW.toast(e.message, 'err'); }
          } finally {
            if (cancelWrap) cancelWrap.hidden = true;
            btn.disabled = false;
          }
        };
      },
    });


  }

  async function recordWebm(seconds, set, box, toMp4 = false) {
    const canvas = $('#stageCanvas');
    if (!canvas.captureStream || !window.MediaRecorder) return MW.toast('这个浏览器不支持录制', 'err');
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
    // 画面轨 + 声音轨（BGM/语音/音效经 Web Audio 混合）
    MW.Stage?.setFullRes?.(true);
    MW.Stage?.draw?.(MW.S.time);
    const stream = canvas.captureStream(30);
    try {
      const audio = window.MW && MW.Sound && MW.Sound.audioStream && MW.Sound.audioStream();
      if (audio) audio.getAudioTracks().forEach((t) => stream.addTrack(t));
    } catch (e) { /* 音频不可用时仍录画面 */ }
    const chunks = [];
    const rec = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: 8000000,
      audioBitsPerSecond: 128000,
    });
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise((res) => rec.onstop = res);
    recording = true;
    activeRec = rec;
    recordCancelled = false;
    MW.Sound.unlock();MW.Sound.restart();
    rec.start(200);
    MW.S.time = 0; MW.S.playing = true; MW.emit('playing');
    set(5, '录制画面…', '从 00:00 开始录 10 秒，含真实背景、立绘与声音');
    const t0 = performance.now();
    await new Promise((res) => {
      const tick = () => {
        if (recordCancelled) { res(); return; }
        const p = Math.min(1, (performance.now() - t0) / (seconds * 1000));
        set(5 + p * 88, '录制画面…');
        if (p < 1) requestAnimationFrame(tick); else res();
      };
      requestAnimationFrame(tick);
    });
    MW.S.playing = false; MW.emit('playing');
    MW.Sound.setPlaying(false);
    try { if (rec.state !== 'inactive') rec.stop(); } catch (e) {}
    await done;
    recording = false;
    activeRec = null;
    MW.Stage?.setFullRes?.(false);
    if (recordCancelled) {
      recordCancelled = false;
      set(0, '已取消录制');
      MW.toast('已取消录制，工程未改动', 'warn');
      return;
    }
    const blob = new Blob(chunks, { type: mime || 'video/webm' });

    if (toMp4) {
      // 请求后端用 ffmpeg 转成真正 H.264 MP4（带音轨）
      try {
        set(94, '编码 MP4…', `录制完成 ${(blob.size / 1024 / 1024).toFixed(1)} MB，正在用 ffmpeg 转码`);
        const buf = await blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
        }
        const b64 = btoa(bin);
        const r = await MW.api.convertMP4(b64);
        const bin2 = atob(r.mp4);
        const out = new Uint8Array(bin2.length);
        for (let i = 0; i < bin2.length; i++) out[i] = bin2.charCodeAt(i);
        const mp4Blob = new Blob([out], { type: 'video/mp4' });
        const name = `摸工坊-预览-${seconds}s.mp4`;
        const saved = await saveExportFiles([{ filename: name, content: mp4Blob, mime: 'video/mp4' }], { title: '保存预览 MP4' });
        exportDone();
        set(100, saved.cancelled ? '已取消保存' : '完成', saved.cancelled ? '' : `MP4 已生成 · ${(out.length / 1024 / 1024).toFixed(1)} MB（H.264 + AAC）${saved.paths?.[0] ? '\n' + saved.paths[0] : ''}`);
        if (!saved.cancelled) MW.toast('MP4 已导出（含声音）');
      } catch (e) {
        set(100, '转码失败，已保留 WebM', e.message);
        await saveExportFiles([{ filename: `moworkshop-preview-${seconds}s.webm`, content: blob, mime: 'video/webm' }], { title: '保存预览 WebM' }).catch(() => {});
        exportDone();
        MW.toast('MP4 转码失败，已导出 WebM：' + e.message, 'err');
      }
      return;
    }

    const saved = await saveExportFiles([{ filename: `moworkshop-preview-${seconds}s.webm`, content: blob, mime: 'video/webm' }], { title: '保存预览 WebM' });
    exportDone();
    set(100, saved.cancelled ? '已取消保存' : '录制完成', saved.cancelled ? '' : `文件 ${(blob.size / 1024 / 1024).toFixed(1)} MB，已保存${saved.paths?.[0] ? '\n' + saved.paths[0] : ''}`);
    if (!saved.cancelled) MW.toast('10 秒预览已录制');
  }

  /* ---------------- 问题 ---------------- */
  const taskLog=[];
  function logTask(message){
    const raw=String(message).slice(0,4000);
    taskLog.push(raw);if(taskLog.length>300)taskLog.shift();
    try{ const plain=raw.replace(/\x1b\[[\d;]*m/g,''); MW.Log?.info?.('task',plain); }catch(e){}
    const el=document.querySelector('#taskOutput');if(el){el.append(ansi(raw),document.createTextNode('\n'));el.scrollTop=el.scrollHeight;}
  }
  function ansi(line){
    const frag=document.createDocumentFragment();let color='',bold=false;
    const map={31:'danger',32:'ok',33:'warn',34:'accent-ink',35:'kind-narration',36:'info',37:'fg-1'};
    for(const part of String(line).split(/(\x1b\[[\d;]*m)/)){
      if(part.startsWith('\x1b[')){for(const n of part.slice(2,-1).split(';').map(Number)){
        if(n===0||n===39)color='';if(n===0||n===22)bold=false;if(n===1)bold=true;
        if(map[n])color=map[n];}continue;}
      const span=document.createElement('span');span.textContent=part;if(color)span.style.color=`var(--${color})`;if(bold)span.style.fontWeight='700';frag.append(span);
    }return frag;
  }
  MW.on('project',()=>{taskLog.length=0;});
  MW.on('compiled',()=>{
    const d=MW.S.diags||{};logTask(`编译 · ${MW.S.tl?.totalFrames||0} 帧 · ${d.errors?.length||0} 错误 / ${d.warnings?.length||0} 提醒`);
    for(const issue of [...(d.errors||[]),...(d.warnings||[])])logTask(`\x1b[${issue.code?.startsWith('E')?31:33}m${issue.code} · ${issue.line||'-'} 行\x1b[0m ${issue.message}`);
  });
  function openConsole(){
    let closed=false, refreshTimer=0, refreshing=false, serverText='', showServer=true, boxRef=null;
    const plainLocal=()=>MW.Log?MW.Log.snapshotText():taskLog.map(x=>String(x).replace(/\x1b\[[\d;]*m/g,'')).join('\n');
    const buildCombined=()=>{
      const parts=[];
      const local=plainLocal();
      if(local)parts.push(local);
      if(showServer&&serverText)parts.push('===== 本地服务日志 =====\n'+serverText);
      return parts.join('\n\n');
    };
    const render=()=>{if(!boxRef)return;const pre=boxRef.querySelector('#taskOutput');if(!pre)return;pre.textContent=buildCombined();pre.scrollTop=pre.scrollHeight;};
    const refresh=async(manual=false)=>{
      if(!MW.Log||refreshing)return;refreshing=true;
      try{
        const r=await MW.Log.readServer(1200);
        if(closed)return;
        if(r&&r.ok){
          serverText=r.text||'';showServer=true;
          const fileHint=boxRef?.querySelector('#logFile');if(fileHint)fileHint.textContent='本地日志文件：'+(r.file||'');
        }else if(manual){MW.toast?.('读取本地服务日志失败：'+(r?.error||''),'warn');}
      }finally{refreshing=false;if(!closed)render();}
    };
    open({
      title:'运行日志',size:'wide',
      sub:'实时记录界面操作、预览播放、编译、导出、接口和异常；「导出日志」会把前端与服务端日志打包保存，方便排查 BUG。',
      body:`<div class="row gap-6" style="flex-wrap:wrap;margin-bottom:8px">
        <button class="btn small primary" type="button" id="logExport">导出日志</button>
        <button class="btn small ghost" type="button" id="logCopy" title="复制当前运行日志窗口里的全部内容">复制日志</button>
        <button class="btn small ghost" type="button" id="logRefresh">刷新</button>
        <button class="btn small ghost" type="button" id="logClear">清空本窗口</button>
        <button class="btn small ghost" type="button" id="logStop">停止播放或录制</button>
        <span class="tiny" id="logHint" style="margin-left:auto"></span>
      </div><pre class="mcp-res" id="taskOutput"></pre>`,
      footer:'<span class="tiny" id="logFile">日志文件保存在 projects/.moworkshop/logs/；导出日志会同时下载一份文本</span><div class="right"><button class="btn primary" data-close="1">关闭</button></div>',
      onClose(){closed=true;if(refreshTimer)clearInterval(refreshTimer);refreshTimer=0;},
      mount(box){
        boxRef=box;render();
        const hint=box.querySelector('#logHint');
        const exportBtn=box.querySelector('#logExport');
        exportBtn.onclick=async()=>{
          if(exportBtn.disabled)return;exportBtn.disabled=true;
          try{
            const r=await MW.Log?.exportLogs?.();
            if(closed)return;
            if(r&&r.path){hint.textContent='已保存：'+r.path;MW.toast?.('日志已导出：'+r.path,'ok',3600);}
            else {hint.textContent='已下载本窗口日志'+(r&&r.filename?'：'+r.filename:'');MW.toast?.(r&&r.ok?'日志已导出':'已下载本窗口日志',r&&r.ok?'ok':'warn',3200);}
            await refresh(true);
          }catch(e){MW.toast?.('导出日志失败：'+(e&&e.message?e.message:e),'err');}
          finally{exportBtn.disabled=false;}
        };
        const copyBtn=box.querySelector('#logCopy');
        copyBtn.onclick=async()=>{
          if(copyBtn.disabled)return;copyBtn.disabled=true;
          try{
            await refresh(false);
            const text=buildCombined()||'（暂无日志）';
            const ok=await copyText(text);
            if(ok){
              if(hint)hint.textContent='已复制当前窗口日志';
              MW.toast?.('日志已复制','ok',1800);
            }else{
              const pre=box.querySelector('#taskOutput');
              if(pre){try{const range=document.createRange();range.selectNodeContents(pre);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);}catch{}}
              MW.toast?.('复制失败，已选中日志，请按 Ctrl+C','warn',3200);
            }
          }finally{copyBtn.disabled=false;}
        };
        box.querySelector('#logRefresh').onclick=()=>{showServer=true;refresh(true);};
        box.querySelector('#logClear').onclick=()=>{
          MW.Log?.clearLocal?.();taskLog.length=0;serverText='';showServer=false;
          if(hint)hint.textContent='本窗口记录已清空（服务端日志文件保留）';
          render();
        };
        const stop=box.querySelector('#logStop');stop.disabled=!recording&&!MW.S.playing;
        stop.onclick=()=>{
          if(recording){recordCancelled=true;recording=false;if(activeRec?.state==='recording')activeRec.stop();}
          MW.pause();logTask('已手动停止播放/录制');stop.disabled=true;render();
        };
        refresh(false);
        refreshTimer=setInterval(()=>{if(!closed&&!refreshing)refresh(false);},1800);
      },
    });
  }

  function openProblems() {
    const d = MW.S.diags;
    const items = [
      ...(d.errors || []).map((e) => ({ ...e, sev: 'e' })),
      ...(d.warnings || []).map((e) => ({ ...e, sev: 'w' })),
    ].sort((a, b) => (a.line || 0) - (b.line || 0));
    open({
      title: '问题清单', eyebrow: 'Diagnostics', size: 'wide',
      sub: items.length ? '错误会让导出失败；提醒只影响观感或资源完整性。' : '当前没有发现问题。',
      body: `<div class="problem-summary">
        <div class="box err"><div class="k">错误</div><div class="v">${d.errors.length}</div></div>
        <div class="box warn"><div class="k">提醒</div><div class="v">${d.warnings.length}</div></div>
        <div class="box"><div class="k">编译耗时</div><div class="v">${Math.round(MW.S.ui.compileMs)}<small>ms</small></div></div>
      </div>
      <div class="problem-list">${items.map((e, i) => `<div class="problem-item" data-line="${e.line || 0}">
        <div class="pl">第 <b>${e.line || '?'}</b> 行</div>
        <div class="pm"><span class="problem-sev ${e.sev}"></span>${esc(e.message)} <span class="code">${esc(e.code)}</span>
          ${e.hint ? `<div class="ph">${esc(e.hint)}</div>` : ''}</div>
        <div class="pa"><button class="btn small ghost" data-jump="${e.line || 0}">跳到</button>
          ${e.sev === 'e' ? `<button class="btn small ghost danger" data-del="${e.line || 0}">删掉</button>` : ''}</div>
      </div>`).join('') || '<div class="empty"><strong>干净</strong>没有错误，也没有资源缺失。</div>'}</div>`,
      footer: `<span class="tiny">修完会自动重新编译</span><div class="right"><button class="btn ghost" id="probConsole">运行日志</button><button class="btn ghost" id="probRecompile">重新编译</button><button class="btn primary" data-close="1">知道了</button></div>`,
      mount(box) {
        box.querySelectorAll('[data-jump]').forEach((b) => b.onclick = () => {
          const line = Number(b.dataset.jump);
          close(); MW.selectLine(line, { seek: true }); MW.Editor.scrollToLine(line);
        });
        box.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { const line = Number(b.dataset.del); if (line) { MW.deleteLine(line); setTimeout(openProblems, 350); } });
        box.querySelector('#probConsole').onclick=openConsole;
        box.querySelector('#probRecompile').onclick = () => { MW.compileNow(); close(); };
      },
    });
  }

  /* ---------------- 历史 ---------------- */
  function openHistory() {
    const list = [...MW.S.undo].reverse();
    open({
      title: '历史记录', eyebrow: 'History', size: 'narrow',
      body: `<div class="history-list">
        <div class="history-item current"><div class="hi"><svg><use href="#i-check"/></svg></div><span class="hn">当前状态</span><span class="ht">${new Date().toLocaleTimeString()}</span></div>
        ${list.map((h, i) => `<div class="history-item" data-i="${MW.S.undo.length - 1 - i}"><div class="hi"><svg><use href="#i-clock"/></svg></div>
          <span class="hn">${esc(h.label)}</span><span class="ht">${new Date(h.at).toLocaleTimeString()}</span></div>`).join('') || '<div class="empty">还没有编辑记录</div>'}
      </div>`,
      mount(box) {
        box.querySelectorAll('[data-i]').forEach((row) => row.onclick = async () => {
          const idx = Number(row.dataset.i);
          const snap = MW.S.undo[idx];
          if (!snap) return;
          const nextDoc = structuredClone(snap.doc);
          MW.mark('跳回历史前');
          MW.S.doc = nextDoc;
          MW.S.selection.line = snap.sel || 0;
          MW.S.time = snap.time || 0;
          MW.S.ui.dirty = true;
          close();
          await MW.compileNow(); MW.emit('doc'); MW.emit('save-state'); MW.autosave();
          MW.toast('已回到：' + snap.label + '（可 Ctrl+Z 撤销）');
        });
      },
    });
  }

  /* ---------------- 设置 ---------------- */
  /* 「外观」页的皮肤卡片：缩略图是按登记表里每套皮肤的代表色现画的（不另外准备图片）。
     --p-* 这四个变量是数据（各皮肤的配色），样式在 components/dialogs.css 的 .skin-preview 里。 */
  function skinCardsHTML() {
    const skins = (window.MW.Skin && MW.Skin.list()) || [];
    const cur = window.MW.Skin ? MW.Skin.current() : null;
    return skins.map((s) => {
      const p = s.preview || {};
      const on = s.id === cur;
      return `<button class="skin-card${on ? ' active' : ''}" data-skin="${esc(s.id)}" aria-pressed="${on}">
        <span class="skin-preview" style="--p-app:${esc(p.app || '#888888')};--p-surface:${esc(p.surface || '#cccccc')};--p-accent:${esc(p.accent || '#666666')};--p-ink:${esc(p.ink || '#222222')}">
          <i class="sp-top"></i><i class="sp-side"></i><i class="sp-card"></i><i class="sp-btn"></i><i class="sp-line"></i><i class="sp-line short"></i>
        </span>
        <span class="skin-name">${esc(s.name)}</span>
        <span class="skin-desc">${esc(s.desc || '')}</span>
      </button>`;
    }).join('');
  }

  const readingOptions=MW.Preferences.reading;
  function applyReading(){
    const root=document.documentElement;
    for(const [key,[,options]] of Object.entries(readingOptions)){
      const val=localStorage.getItem('mw.'+key);
      if(!Object.hasOwn(options,val)){delete root.dataset[key];root.style.removeProperty('--'+key);continue;}
      root.dataset[key]=val;
      if(key.endsWith('Size')){if(val==='auto')root.style.removeProperty('--'+key);else root.style.setProperty('--'+key,val+'px');}
    }
  }
  applyReading();
  function openSettings(focusPane) {
    const themePref = window.MW.Skin ? MW.Skin.preference() : 'auto';
    const aiCfg = window.MWAIRemote ? MWAIRemote.get() : { baseUrl: 'https://api.openai.com/v1', apiFormat: 'chat', model: 'gpt-4o-mini', apiKey: '', enabled: true, models: [] };
    const aiFormats = (window.MWAIRemote && MWAIRemote.formats) || [{ id: 'chat', label: 'Chat Completions (/chat/completions)' }];
    const fmtAiCtx = (n) => n >= 1000000 ? (Math.round(n / 100000) / 10) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'K' : String(n);
    const aiModelOpts = (aiCfg.models || []).map((m) => `<option value="${esc(m.id)}">${esc(m.id)}${m.name ? ' · ' + esc(m.name) : ''}${m.context ? ' · ' + fmtAiCtx(m.context) : ''}${m.vision ? ' · 视觉' : ''}</option>`).join('');
    let unsubSkin = null;     // 订阅「皮肤被别处切换」的通知，弹窗关掉时取消
    let flushAiSave = null;
    open({
      title: '设置', eyebrow: 'Preferences', size: 'wide', noPad: true,
      onClose() { if (flushAiSave) { flushAiSave(); flushAiSave = null; } if (unsubSkin) { unsubSkin(); unsubSkin = null; } },
      body: `<div style="display:flex;min-height:420px">
        <div class="settings-nav" role="tablist" aria-orientation="vertical" aria-label="设置分类">
          <button class="active" role="tab" aria-selected="true" data-pane="general"><svg><use href="#i-settings"/></svg>通用</button>
          <button role="tab" aria-selected="false" data-pane="appearance"><svg><use href="#i-eye"/></svg>外观</button>
          <button role="tab" aria-selected="false" data-pane="play"><svg><use href="#i-play"/></svg>播放</button>
          <button role="tab" aria-selected="false" data-pane="replay"><svg><use href="#i-sparkle"/></svg>回声偏好</button>
          <button role="tab" aria-selected="false" data-pane="ai"><svg><use href="#i-sparkle"/></svg>AI 接口</button>
          <button role="tab" aria-selected="false" data-pane="engine"><svg><use href="#i-terminal"/></svg>内核</button>
          <button role="tab" aria-selected="false" data-pane="about"><svg><use href="#i-help"/></svg>关于</button>
        </div>
        <div class="settings-panes">
          <div class="settings-pane active" data-pane="general">
            <div class="setting-line"><div class="sl"><div class="t">自动保存</div><div class="d">改动后 1.6 秒写入 projects 目录</div></div><div class="sc"><div class="toggle ${localStorage.getItem('mw.autosave') !== 'off' ? 'on' : ''}" data-set="autosave"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">工程名</div><div class="d">${MW.S.doc ? '同时用于导出文件名' : '打开工程后可修改'}</div></div><div class="sc"><input class="input" id="setName" value="${esc(MW.S.doc?.meta?.name || '')}" ${MW.S.doc ? '' : 'disabled placeholder="未打开工程"'}></div></div>
            ${Object.entries(readingOptions).map(([key,[label,options]])=>`<label class="setting-line"><span class="sl"><span class="t">${label}</span></span><span class="sc"><select class="select" data-reading="${key}">${Object.entries(options).sort(([a],[b])=>Number(b==='auto')-Number(a==='auto')).map(([v,t])=>`<option value="${v}" ${document.documentElement.dataset[key]===v?'selected':''}>${t}</option>`).join('')}</select></span></label>`).join('')}
            <div class="setting-actions"><button class="btn small ghost" id="readingReset" type="button">恢复阅读设置</button></div>
            <div class="setting-line"><div class="sl"><div class="t">界面语言</div><div class="d">当前只有简体中文</div></div><div class="sc"><select class="select"><option>简体中文</option></select></div></div>
            <div class="setting-line"><div class="sl"><div class="t">指令显示语言</div><div class="d">剧本编辑器、卡片和提示中的指令映射；工程与导出始终保存内核原生语法</div></div><div class="sc"><select class="select" id="setCommandLang">${(MW.CommandZh?.languages?.() || []).map((x) => `<option value="${esc(x.id)}" ${x.selected ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div></div>
          </div>
          ${MW.Preferences.pane()}
          <div class="settings-pane" data-pane="appearance">
            <div class="setting-line"><div class="sl"><div class="t">明暗</div><div class="d">「跟随系统」会随 Windows 的浅色 / 深色模式自动切换</div></div>
              <div class="sc"><div class="seg" id="setTheme">
                <button data-v="light"${themePref === 'light' ? ' class="active"' : ''}>亮色</button>
                <button data-v="dark"${themePref === 'dark' ? ' class="active"' : ''}>暗色</button>
                <button data-v="auto"${themePref === 'auto' ? ' class="active"' : ''}>跟随系统</button>
              </div></div></div>
            <div class="skin-grid">${skinCardsHTML()}</div>
            <div class="setting-actions"><button class="btn small" type="button" data-open-preview="1">打开 UI 样式预览与导出</button></div>
            <div class="form-note">换皮肤只改界面外观，不动工程和剧本，选择会自动记住。想做一套自己的皮肤，见 tools/ui_skin/换肤手册.md。</div>
          </div>
          <div class="settings-pane" data-pane="play">
            <div class="setting-line"><div class="sl"><div class="t">默认音量</div><div class="d">BGM、语音与音效的总音量</div></div><div class="sc"><input type="range" id="setVol" min="0" max="1" step="0.05" value="${MW.S.volume}"></div></div>
            <div class="setting-line"><div class="sl"><div class="t">对白语音朗读（TTS）</div><div class="d">${MW.Sound.scriptSkipsSpeech() ? '本集不自动朗读，音乐、音效和已有配音照常播放。此开关只影响其他未限制的剧集。' : '有配音就播放原声，无配音时可使用系统语音。若某集只看文字，可在剧本第一行写 # [本集不自动朗读]。'}</div></div><div class="sc"><div class="toggle ${MW.S.tts ? 'on' : ''}" data-set="tts"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">循环播放</div><div class="d">到片尾后从头再来</div></div><div class="sc"><div class="toggle ${MW.S.loop ? 'on' : ''}" data-set="loop"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">字幕烧录</div><div class="d">默认把台词烧进画面底部</div></div><div class="sc"><div class="toggle ${MW.S.view.subtitles ? 'on' : ''}" data-set="subtitles"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">时间轴吸附</div><div class="d">剪辑时对齐片头、片尾与其他片段</div></div><div class="sc"><div class="toggle ${MW.S.ui.snap ? 'on' : ''}" data-set="snap"></div></div></div>
          </div>
          <div class="settings-pane" data-pane="ai">
            <div class="ai-cfg-card">
              <div class="ai-cfg-head">
                <span class="ai-cfg-cube"><svg><use href="#i-box"/></svg></span>
                <div class="ai-cfg-title"><b>自定义接口</b><span id="aiCfgSub">${esc((window.MWAIRemote ? MWAIRemote.formatLabel(aiCfg.apiFormat) : 'Chat Completions (/chat/completions)') + (aiCfg.enabled ? ' · 已启用' : ' · 已停用'))}</span></div>
                <div class="toggle ${aiCfg.enabled ? 'on' : ''}" id="aiEnabled" role="switch" tabindex="0" aria-checked="${aiCfg.enabled}" aria-label="启用在线 AI"></div>
              </div>
              <div class="ai-cfg-field">
                <label for="aiBase">Base URL</label>
                <input class="input" id="aiBase" spellcheck="false" autocomplete="off" placeholder="https://api.openai.com/v1" value="${esc(aiCfg.baseUrl)}">
              </div>
              <div class="ai-cfg-field">
                <label for="aiFormat">API 格式</label>
                <select class="select" id="aiFormat">${aiFormats.map((f) => `<option value="${esc(f.id)}" ${f.id === aiCfg.apiFormat ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>
              </div>
              <div class="ai-cfg-field">
                <label for="aiKey">API Key</label>
                <div class="ai-key-wrap">
                  <input class="input" id="aiKey" type="password" spellcheck="false" autocomplete="off" placeholder="sk-..." value="${esc(aiCfg.apiKey)}">
                  <button type="button" class="ai-key-eye" id="aiKeyEye" aria-label="显示 API Key" title="显示 / 隐藏 API Key"><svg><use href="#i-eye"/></svg></button>
                </div>
              </div>
              <div class="ai-cfg-field">
                <label for="aiModel">模型</label>
                <div class="ai-cfg-row">
                  <input class="input" id="aiModel" list="aiModelList" spellcheck="false" autocomplete="off" placeholder="例如 deepseek-v4.1-flash-1214" value="${esc(aiCfg.model)}">
                  <button class="btn small" id="aiDetect" type="button">识别模型</button>
                </div>
                <datalist id="aiModelList">${aiModelOpts}</datalist>
                <div class="ai-cfg-models" id="aiModelsBox" ${(aiCfg.models && aiCfg.models.length) ? '' : 'hidden'}>
                  <select class="select" id="aiModelPick"><option value="">从已识别的 ${(aiCfg.models || []).length} 个模型中选择…</option>${aiModelOpts}</select>
                  <span class="form-note" id="aiModelsOut">已记住上次识别的模型</span>
                </div>
              </div>
              <div class="ai-cfg-foot">
                <button class="btn small primary" id="aiTest" type="button">测试连接</button>
                <button class="btn small ghost" id="aiPresetBailian" type="button" title="填入阿里云百炼兼容地址与 deepseek-v4.1-flash-1214，需自行粘贴 API Key">填入阿里云百炼</button>
                <span class="form-note" id="aiTestOut" role="status"></span>
              </div>
              <div class="form-note">配置只保存在本机浏览器存储；API Key 只随请求经本机服务发送到你填写的接口，不经过摸工坊服务器，也不写入工程或日志。AI 支持直接插入、替换润色与删除行，应用前会展示改动 Diff 且随时可 Ctrl+Z 撤销；未配置、停用或调用失败时自动使用离线规则。</div>
            </div>
          </div>
          <div class="settings-pane" data-pane="engine">
            <div class="kv-table"><table>
              <tr><td>内核</td><td>Rust ${MW.S.server ? 'v' + MW.S.server.version : ''} · 本地 HTTP</td></tr>
              <tr><td>接口</td><td class="mono">${location.origin || 'http://127.0.0.1:8787'} /api</td></tr>
              <tr><td>工程目录</td><td class="mono">${esc((MW.S.server && MW.S.server.projectsDir) || 'E:/网页小工具/摸工坊/projects')}</td></tr>
              <tr><td>当前来源</td><td>${MW.S.source ? '回声工坊 .rgpj · ' + esc(MW.S.source.episode) : '内置示例'}</td></tr>
              <tr><td>编译器</td><td class="mono">moworkshop ${MW.S.server ? MW.S.server.version : '0.3'}</td></tr>
            </table></div>
            <div class="section-label">MCP 接入<span class="line"></span></div>
            <div class="preview-box"><pre>{
  "mcpServers": {
    "moworkshop": {
      "command": "moworkshop",
      "args": ["mcp", "--url", "${location.origin || 'http://127.0.0.1:8787'}"]
    }
  }
}</pre></div>
            <div class="form-note">外部工具编辑的是工程快照，不会自动改动当前窗口。保留修改请保存为副本，再打开核对。</div>
          </div>
          <div class="settings-pane" data-pane="about">
            <div class="welcome-hero" style="padding:6px 0 0"><div class="mark"><svg><use href="#i-logo"/></svg></div>
              <h2>摸工坊</h2><p>跑团 Replay 工作台 · ${esc(MW.PRODUCT_VERSION)}<br>Rust 内核 · 四种工作模式 · 兼容回声工坊 .rgl / .rgpj</p></div>
            <div class="setting-actions" style="justify-content:center;margin-top:12px"><button class="btn small" type="button" data-open-preview="1">UI 样式预览与导出模式</button>
              <button class="btn small" type="button" id="aboutLogs">运行日志与导出日志</button>
              <button class="btn small primary" type="button" id="aboutCheckUpdate">检查更新</button></div>
            <div class="form-note" id="aboutUpdateState" style="text-align:center;margin-top:8px">当前版本 ${esc(MW.PRODUCT_VERSION)}</div>
            <div class="form-note" style="text-align:center;margin-top:14px">剧本是唯一事实来源；界面只做覆盖层。<br>仅确认写回 .rgpj 时更新原文件，并先备份。</div>
          </div>
        </div>
      </div>`,
      footer: `<span class="tiny">改动即时生效</span><div class="right"><button class="btn primary" data-close="1">完成</button></div>`,
      mount(box) {
        MW.Preferences.mount(box,applyReading,download);
        const cmdLang = box.querySelector('#setCommandLang');
        if (cmdLang) cmdLang.onchange = () => { MW.CommandZh?.setLanguage?.(cmdLang.value); };
        const reading=box.querySelectorAll('[data-reading]');
        reading.forEach(el=>el.onchange=()=>{MW.pref(el.dataset.reading,el.value);applyReading();});
        box.querySelector('#readingReset').onclick=()=>{reading.forEach(el=>{el.selectedIndex=0;localStorage.removeItem('mw.'+el.dataset.reading);});applyReading();};
        const navBtns = Array.from(box.querySelectorAll('.settings-nav button'));
        const activateNav = (b) => {
          box.querySelector('.settings-panes').scrollTop = 0;
          navBtns.forEach((x) => {
            const on = x === b;
            x.classList.toggle('active', on);
            x.setAttribute('aria-selected', String(on));
          });
          box.querySelectorAll('.settings-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === b.dataset.pane));
        };
        navBtns.forEach((b, idx) => {
          b.onclick = () => activateNav(b);
          b.onkeydown = (e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); const n = navBtns[(idx + 1) % navBtns.length]; n.focus(); activateNav(n); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); const n = navBtns[(idx - 1 + navBtns.length) % navBtns.length]; n.focus(); activateNav(n); }
          };
        });
        box.querySelectorAll('[data-set]').forEach((t) => t.onclick = () => {
          const k = t.dataset.set;
          if (k === 'autosave') { const off = localStorage.getItem('mw.autosave') === 'off'; MW.pref('autosave', off ? 'on' : 'off'); t.classList.toggle('on', off); }
          else if (k === 'loop') {
            MW.S.loop = !MW.S.loop; MW.pref('loop', MW.S.loop ? '1' : '0'); t.classList.toggle('on', MW.S.loop);
            const lb = $('#loopBtn'); if (lb) { lb.classList.toggle('active', MW.S.loop); lb.setAttribute('aria-pressed', String(MW.S.loop)); }
          }
          else if (k === 'tts') { MW.S.tts = !MW.S.tts; MW.pref('tts', MW.S.tts ? '1' : '0'); t.classList.toggle('on', MW.S.tts); if (!MW.S.tts && MW.StageSound) MW.StageSound.cancelSpeak(); MW.toast(MW.S.tts ? (MW.Sound.scriptSkipsSpeech() ? '已开启全局朗读，本集仍不自动朗读' : '已开启对白朗读') : '已关闭对白朗读'); }
          else if (k === 'subtitles') {
            MW.S.view.subtitles = !MW.S.view.subtitles; t.classList.toggle('on', MW.S.view.subtitles); MW.emit('view');
            const sb = $('#subtitleBtn'); if (sb) { sb.classList.toggle('active', MW.S.view.subtitles); sb.setAttribute('aria-pressed', String(MW.S.view.subtitles)); }
          }
          else if (k === 'snap') {
            MW.S.ui.snap = !MW.S.ui.snap; MW.pref('snap', MW.S.ui.snap ? 'on' : 'off'); t.classList.toggle('on', MW.S.ui.snap);
            const sn = $('#snapBtn'); if (sn) { sn.classList.toggle('active', MW.S.ui.snap); sn.setAttribute('aria-pressed', String(MW.S.ui.snap)); }
            MW.emit('snap');
            MW.Timeline?.toolRail?.sync?.();
          }
        });
        box.querySelectorAll('[data-open-preview]').forEach((btn) => {
          btn.onclick = () => {
            if (MW.native?.isNative?.()) {
              return MW.toast('桌面端暂不支持打开独立预览新窗口，请在浏览器模式查看 UI 样式预览', 'warn', 3600);
            }
            const st = window.MW.Skin ? MW.Skin.state() : { skin: 'echo', theme: 'light' };
            const u = `${location.pathname}?gallery=1&skin=${encodeURIComponent(st.skin)}&theme=${encodeURIComponent(st.theme)}`;
            window.open(u, '_blank', 'noopener');
          };
        });
        // 关于页：手动检查更新（走 MW.Updater，与启动静默检查同一入口）
        const cu = box.querySelector('#aboutCheckUpdate');
        if (cu) cu.onclick = () => { if (window.MW.Updater) MW.Updater.check({ manual: true }); };
        const al = box.querySelector('#aboutLogs');
        if (al) al.onclick = () => openConsole();
        box.querySelector('#setVol').oninput = (e) => {
          MW.S.volume = Number(e.target.value);
          MW.Sound.setVolume(MW.S.volume);
          MW.pref('volume', MW.S.volume);
          const vs = $('#volSlider');
          if (vs) { vs.value = String(MW.S.volume); vs.dispatchEvent(new Event('input', { bubbles: false })); }
        };
        box.querySelector('#setName').onchange = (e) => {
          MW.S.doc.meta.name = e.target.value || '未命名工程';
          MW.S.ui.dirty = true;
          $('#projectName').textContent = MW.S.doc.meta.name;
          $('#projectName').title = MW.S.doc.meta.name;
          MW.emit('doc');
          MW.autosave();
        };
        // 外观：明暗 / 皮肤（都只走 MW.Skin，业务这边不关心皮肤细节）
        if (window.MW.Skin) {
          const themeSeg = box.querySelector('#setTheme');
          const cards = Array.from(box.querySelectorAll('.skin-card'));
          const syncCards = () => cards.forEach((c) => {
            const on = c.dataset.skin === MW.Skin.current();
            c.classList.toggle('active', on);
            c.setAttribute('aria-pressed', String(on));
          });
          themeSeg.querySelectorAll('button').forEach((b) => { b.onclick = () => {
            MW.Skin.setTheme(b.dataset.v);
            themeSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
          }; });
          cards.forEach((c) => { c.onclick = async () => {
            c.classList.add('is-loading');
            try { await MW.Skin.use(c.dataset.skin); } finally { c.classList.remove('is-loading'); }
            syncCards();
          }; });
          unsubSkin = MW.Skin.onChange(syncCards);
        }
        // AI 接口设置
        const aiSave = () => {
          if (!window.MWAIRemote) return null;
          const toggle = box.querySelector('#aiEnabled');
          const cfg = MWAIRemote.save({
            baseUrl: box.querySelector('#aiBase').value.trim(),
            apiFormat: box.querySelector('#aiFormat').value,
            model: box.querySelector('#aiModel').value.trim(),
            apiKey: box.querySelector('#aiKey').value.trim(),
            enabled: !!(toggle && toggle.classList.contains('on')),
          });
          const sub = box.querySelector('#aiCfgSub');
          if (sub) sub.textContent = MWAIRemote.formatLabel(cfg.apiFormat) + (cfg.enabled ? ' · 已启用' : ' · 已停用');
          return cfg;
        };
        const aiEnabled = box.querySelector('#aiEnabled');
        const aiPresetBailian = box.querySelector('#aiPresetBailian');
        if (aiPresetBailian) aiPresetBailian.onclick = () => {
          box.querySelector('#aiBase').value = 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1';
          box.querySelector('#aiFormat').value = 'chat';
          box.querySelector('#aiModel').value = 'deepseek-v4.1-flash-1214';
          if (aiEnabled && !aiEnabled.classList.contains('on')) {
            aiEnabled.classList.add('on');
            aiEnabled.setAttribute('aria-checked', 'true');
          }
          aiSave();
          box.querySelector('#aiKey')?.focus();
          const out = box.querySelector('#aiTestOut');
          if (out) out.textContent = '已填入阿里云百炼参数，请粘贴 API Key 后点「测试连接」。';
        };
        const aiToggle = () => {
          if (!aiEnabled) return;
          const on = !aiEnabled.classList.contains('on');
          aiEnabled.classList.toggle('on', on);
          aiEnabled.setAttribute('aria-checked', String(on));
          aiSave();
        };
        if (aiEnabled) {
          aiEnabled.onclick = aiToggle;
          aiEnabled.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); aiToggle(); } };
        }
        let aiSaveTimer = null;
        flushAiSave = () => { if (aiSaveTimer) { clearTimeout(aiSaveTimer); aiSaveTimer = null; } aiSave(); };
        ['#aiBase', '#aiModel', '#aiKey', '#aiFormat'].forEach((sel) => {
          const el = box.querySelector(sel);
          if (!el) return;
          el.onchange = aiSave;
          el.addEventListener('input', () => {
            clearTimeout(aiSaveTimer);
            aiSaveTimer = setTimeout(aiSave, 300);
          });
        });
        const aiKey = box.querySelector('#aiKey');
        const aiKeyEye = box.querySelector('#aiKeyEye');
        if (aiKey && aiKeyEye) aiKeyEye.onclick = () => {
          const show = aiKey.type === 'password';
          aiKey.type = show ? 'text' : 'password';
          aiKeyEye.setAttribute('aria-pressed', String(show));
          aiKeyEye.setAttribute('aria-label', show ? '隐藏 API Key' : '显示 API Key');
          const use = aiKeyEye.querySelector('use');
          if (use) use.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
        };
        const aiRenderModels = (list, msg) => {
          const opts = (list || []).map((m) => `<option value="${esc(m.id)}">${esc(m.id)}${m.name ? ' · ' + esc(m.name) : ''}${m.context ? ' · ' + fmtAiCtx(m.context) : ''}${m.vision ? ' · 视觉' : ''}</option>`).join('');
          const dl = box.querySelector('#aiModelList');
          const pick = box.querySelector('#aiModelPick');
          const wrap = box.querySelector('#aiModelsBox');
          const out = box.querySelector('#aiModelsOut');
          if (dl) dl.innerHTML = opts;
          if (pick) pick.innerHTML = '<option value="">从已识别的 ' + (list || []).length + ' 个模型中选择…</option>' + opts;
          if (wrap) wrap.hidden = !(list && list.length);
          if (out && msg) out.textContent = msg;
        };
        const aiPick = box.querySelector('#aiModelPick');
        if (aiPick) aiPick.onchange = () => {
          if (!aiPick.value) return;
          const modelInput = box.querySelector('#aiModel');
          if (modelInput) modelInput.value = aiPick.value;
          aiSave();
        };
        const aiDetect = box.querySelector('#aiDetect');
        if (aiDetect) aiDetect.onclick = async () => {
          aiSave();
          const out = box.querySelector('#aiTestOut');
          aiDetect.disabled = true;
          const old = aiDetect.textContent;
          aiDetect.textContent = '识别中…';
          if (out) out.textContent = '正在读取接口的模型列表…';
          try {
            const list = await MWAIRemote.fetchModels();
            aiRenderModels(list, '已识别 ' + list.length + ' 个模型，选择后会填入上方');
            if (out) out.textContent = '识别到 ' + list.length + ' 个可用模型';
            MW.toast('识别到 ' + list.length + ' 个可用模型', 'ok', 1600);
          } catch (e) {
            if (out) out.textContent = '识别失败：' + e.message.slice(0, 160);
            MW.toast('模型识别失败', 'err');
          } finally {
            aiDetect.disabled = false;
            aiDetect.textContent = old;
          }
        };
        const aiTest = box.querySelector('#aiTest');
        if (aiTest) aiTest.onclick = async () => {
          const cfg = aiSave();
          const out = box.querySelector('#aiTestOut');
          if (cfg && cfg.enabled === false) { out.textContent = '在线 AI 已停用，当前使用离线规则'; return; }
          if (!MWAIRemote.enabled()) { out.textContent = '请先填好 Base URL、模型与 API Key'; return; }
          out.textContent = '测试中…';
          aiTest.disabled = true;
          try {
            const reply = await MWAIRemote.test();
            out.textContent = '连接成功：' + String(reply).slice(0, 40);
            MW.toast('AI 接口可用', 'ok', 1600);
          } catch (e) {
            out.textContent = '失败：' + e.message.slice(0, 160);
            MW.toast('AI 接口测试失败', 'err');
          } finally {
            aiTest.disabled = false;
          }
        };
        if (focusPane) {
          const nav = box.querySelector(`.settings-nav button[data-pane="${focusPane}"]`);
          if (nav) nav.click();
        }
      },
    });
  }

  /* ---------------- 角色立绘 ---------------- */
  function openPortrait(name, subtype) {
    name = name || (MW.S.selection.line ? (MW.parseLine(MW.getLine(MW.S.selection.line)).speakers || [])[0]?.name : '');
    if (!name) return MW.toast('先选一个角色', 'warn');
    const rows = ((MW.S.summary && MW.S.summary.characters) || []).filter((c) => c.name === name);
    const cur = MW.S.doc.portraits[name] || {};
    open({
      title: `给「${name}」绑立绘`, eyebrow: 'Portrait', size: 'wide',
      sub: '选一张图作为这个差分的立绘；真实工程默认已经按角色表绑好。',
      body: `<div class="portrait-grid">${rows.map((r) => {
        const key = (r.portraits || {})[r.subtype] || '';
        const selected = cur[r.subtype] === key || (r.subtype === (subtype || 'default') && key);
        return `<div class="portrait-cell ${selected ? 'selected' : ''}" data-sub="${esc(r.subtype)}" data-key="${esc(key)}">
          ${key && !MW.isBuiltinMedia?.(key) ? MW.imgAttrs(key, '') : '<div class="dlg-portrait-empty">无图</div>'}
          <div class="pn">${esc(r.subtype === 'default' ? '默认' : r.subtype)}</div></div>`;
      }).join('') || '<div class="empty">这个角色没有差分</div>'}</div>`,
      footer: `<span class="tiny">选中的图会写入当前工程的立绘映射，不动原工程文件</span><div class="right"><button class="btn ghost" data-close="1">取消</button></div>`,
      mount(box) {
        box.querySelectorAll('[data-sub]').forEach((cell) => cell.onclick = async () => {
          const sub = cell.dataset.sub;
          const key = cell.dataset.key;
          if (key) {
            MW.mark('绑立绘');
            if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
            MW.S.doc.portraits[name][sub] = key;
            MW.S.ui.dirty = true;
            await MW.compileNow();
            MW.toast(`「${name} · ${sub}」已绑图`);
            box.querySelectorAll('[data-sub]').forEach((x) => x.classList.remove('selected'));
            cell.classList.add('selected');
          } else {
            const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
            inp.onchange = async () => {
              const f = inp.files[0]; if (!f) return;
              try {
                const res = await fetch('/api/media/upload?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'X-MW-Video': '1' }, body: f });
                const r = await res.json();
                if (!res.ok || !r.ok || !r.path) throw Error(r.error?.message || '上传立绘失败');
                MW.mark('绑立绘');
                if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
                MW.S.doc.portraits[name][sub] = r.path;
                MW.S.ui.dirty = true;
                await MW.compileNow(); MW.emit('doc'); MW.emit('save-state'); MW.autosave();
                MW.toast(`「${name} · ${sub}」已绑定并入库`);
                cell.classList.add('selected');
                cell.innerHTML = `<img src="${esc(MW.assetURL(r.path))}" alt=""><div class="pn">${esc(sub)}</div>`;
              } catch (e) {
                MW.toast('绑定立绘失败：' + (e.message || e), 'err', 3600);
              }
            };
            inp.click();
          }
        });
      },
    });
  }

  /* ---------------- 媒体 / 角色表 ---------------- */
  function openMedia() {
    const initial = String(MW.S.doc.media || '');
    let saved = false, taRef = null;
    const doSave = async () => {
      if (!taRef) return;
      saved = true;
      MW.mark('改媒体定义');
      MW.S.doc.media = taRef.value;
      MW.S.ui.dirty = true;
      close(true);
      await MW.compileNow();
      MW.toast('媒体定义已更新');
    };
    open({
      title: '媒体定义', eyebrow: 'MediaDef', size: 'wide',
      sub: '回声工坊的 MediaDef 格式。改完点保存（或 Ctrl+S）会重新编译。',
      body: `<textarea class="textarea mono dlg-doc-textarea" id="mediaText" spellcheck="false">${esc(initial)}</textarea>`,
      footer: `<span class="tiny">${(MW.S.summary && Object.keys(MW.S.summary.mediaAssets || {}).length) || 0} 个资源</span><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="mediaSave">保存并编译</button></div>`,
      beforeClose: () => (!saved && taRef && taRef.value !== initial)
        ? MW.native.confirm('媒体定义有未保存修改，确定放弃并关闭吗？', '放弃修改')
        : true,
      mount(box) {
        taRef = box.querySelector('#mediaText');
        box.querySelector('#mediaSave').onclick = doSave;
        taRef.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); doSave(); }
        });
      },
    });
  }

  function openChars() {
    const initial = String(MW.S.doc.chars || '');
    let saved = false, taRef = null;
    const doSave = async () => {
      if (!taRef) return;
      saved = true;
      MW.mark('改角色表');
      MW.S.doc.chars = taRef.value;
      MW.S.ui.dirty = true;
      close(true);
      await MW.compileNow();
      MW.toast('角色表已更新');
    };
    open({
      title: '角色表', eyebrow: 'CharTable', size: 'wide',
      sub: 'Tab 分隔。列可自定义；Animation / Bubble 填媒体名（Ctrl+S 直接保存）。',
      body: `<textarea class="textarea mono dlg-doc-textarea" id="charsText" spellcheck="false">${esc(initial)}</textarea>`,
      footer: `<span class="tiny">SpeechRate 为 0 时使用全局语速</span><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="charsSave">保存并编译</button></div>`,
      beforeClose: () => (!saved && taRef && taRef.value !== initial)
        ? MW.native.confirm('角色表有未保存修改，确定放弃并关闭吗？', '放弃修改')
        : true,
      mount(box) {
        taRef = box.querySelector('#charsText');
        box.querySelector('#charsSave').onclick = doSave;
        taRef.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); doSave(); }
        });
      },
    });
  }

  /* ---------------- 效果库 ---------------- */
  function openFxPalette(line) {
    line = line || MW.S.selection.line;
    if (!line) return MW.toast('先选中一句台词', 'warn');
    const ov = MW.getOv(line);
    const fxs = ov.fx || [];
    const items = [
      ['cameraPush', '镜头推近', '缓慢压向人物，适合情绪收紧', 'camera'],
      ['shake', '震屏', '一次性冲击，雷击/撞击', 'camera'],
      ['rain', '雨', '密度可调，前景后景两层', 'weather'],
      ['snow', '雪', '慢速飘落，带横向风', 'weather'],
      ['fog', '雾', '远景发灰，空间变深', 'weather'],
      ['dust', '浮尘', '灯下的细小颗粒', 'weather'],
      ['vignette', '暗角', '把视线收到中心', 'wand'],
      ['flash', '闪白', '切镜/雷击的瞬间', 'wand'],
      ['glitch', '故障', '电子干扰，适合转场', 'wand'],
      ['gradeCold', '冷调', '压低饱和，偏青蓝', 'wand'],
      ['gradeWarm', '暖调', '偏琥珀，回忆感', 'wand'],
      ['gradeNoir', '黑白', '高对比黑白', 'wand'],
    ];
    open({
      title: '给这一句加演出', eyebrow: 'Performance', size: 'wide',
      sub: `第 ${line} 行 · 效果会叠加到这一句上，随时可撤销`,
      body: `<div class="export-grid" style="grid-template-columns:repeat(4,1fr)">${items.map(([id, n, d, ic]) => `<button class="choice-card" data-fx="${id}" style="padding:10px">
        <div class="ci"><svg><use href="#i-${ic}"/></svg></div><div class="cn">${n}</div><div class="cd">${d}</div></button>`).join('')}</div>
        <div class="section-label">本句已叠加<span class="line"></span></div>
        <div class="fx-stack" id="fxList">${fxs.map((f, i) => `<div class="fx-item"><span class="fx-ico"><svg><use href="#i-wand"/></svg></span><span class="fx-name">${esc(MW.CommandZh.effect('fx',f.kind))}</span><span class="fx-amt">${f.amount}</span><button class="icon-btn" data-del-fx="${i}"><svg><use href="#i-close"/></svg></button></div>`).join('') || '<div class="dim dlg-dim">本句还没有叠加效果</div>'}</div>`,
      footer: `<span class="tiny">效果写入覆盖层，不改剧本原文</span><div class="right"><button class="btn ghost" data-close="1">完成</button></div>`,
      mount(box) {
        const add = (kind, amount) => {
          const list = [...(MW.getOv(line).fx || [])];
          list.push({ kind, amount });
          MW.setOv(line, { fx: list }, { label: '加效果' });
          fxDone();
          close(); openFxPalette(line);
          MW.toast('已叠加');
        };
        box.querySelectorAll('[data-fx]').forEach((b) => b.onclick = () => {
          const id = b.dataset.fx;
          if (id === 'cameraPush') {
            const cam = { ...(MW.getOv(line).camera || {}), push: 1.15 };
            MW.setOv(line, { camera: cam }, { label: '镜头推近' }); fxDone(); close(); return MW.toast('镜头推近已应用');
          }
          if (id.startsWith('grade')) {
            const g = { gradeCold: 'cold', gradeWarm: 'warm', gradeNoir: 'noir' }[id];
            const cam = { ...(MW.getOv(line).camera || {}), grade: g };
            MW.setOv(line, { camera: cam }, { label: '调色' }); fxDone(); close(); return MW.toast('调色已应用');
          }
          const amount = id === 'shake' ? 10 : id === 'flash' ? 0.65 : id === 'rain' ? 0.9 : 0.5;
          add(id, amount);
        });
        box.querySelectorAll('[data-del-fx]').forEach((b) => b.onclick = () => {
          const list = [...(MW.getOv(line).fx || [])];
          list.splice(Number(b.dataset.delFx), 1);
          MW.setOv(line, { fx: list }, { label: '删效果' });
          close(); openFxPalette(line);
        });
      },
    });
  }

  /* ---------------- AI ---------------- */
  if (MW.on) MW.on('project', () => { aiHistory = []; });
  function openAI() {
    if (!aiHistory.length) aiHistory = [{ role: 'bot', text: '我是摸工坊的助手。可以直接帮你润色台词、续写剧情、加天气/镜头/眨眼、补音效、修复报错或检查问题。\n\n所有改动会先给你看 Diff 补丁，点「应用」才写入（随时 Ctrl+Z 撤销）。也可点右上角「MCP 工具」接入外部 AI。' }];
    open({
      title: 'AI 助手', eyebrow: 'AI & MCP', size: 'wide', noPad: true,
      body: `<div class="ai-wrap">
        <div class="ai-top"><div class="ai-orb"><svg><use href="#i-sparkle"/></svg></div><div><div class="who">摸工坊 · 编剧助理</div><div class="st">${window.MWAIRemote && MWAIRemote.enabled() ? '在线模型 · ' + esc(MWAIRemote.get().model) : '离线规则模式 · 通过 /api/assistant'}</div></div>
          <button class="btn small ghost" data-ai-clear style="margin-left:auto" title="清空当前对话记录">清空</button>
          <button class="btn small ghost" data-ai-mcp title="打开 MCP 工具台，供外部 AI 或本地调试调用">MCP 工具</button>
          <button class="btn small ghost" data-ai-setup>接口</button>
          <span class="badge soft">可撤销</span></div>
        <div class="ai-chat" id="aiChat">${renderAIMessages()}</div>
        <div class="ai-sugg">${['润色选中句', '续写 3 句对白', '这里加暴雨', '镜头推近', '修复当前报错', '检查有没有问题'].map((s) => `<button data-ask="${s}">${s}</button>`).join('')}</div>
        <div class="ai-input"><input class="input" id="aiInput" placeholder="直接说你想写什么、改哪句或加什么演出…" autocomplete="off"><button class="send" id="aiSend" aria-label="发送"><svg><use href="#i-send"/></svg></button></div>
      </div>`,
      mount(box) {
        const chat = box.querySelector('#aiChat');
        const sendBtn = box.querySelector('#aiSend');
        const inputEl = box.querySelector('#aiInput');
        const suggBtns = Array.from(box.querySelectorAll('[data-ask]'));
        let sending = false;
        const setBusy = (on) => {
          sending = on;
          if (sendBtn) sendBtn.disabled = on;
          suggBtns.forEach((b) => { b.disabled = on; });
        };
        const scroll = () => { chat.scrollTop = chat.scrollHeight; };
        scroll();
        // 事件委托处理 [data-apply]，避免出错或重绘后应用按钮失效
        chat.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-apply]');
          if (!b) return;
          const m = aiHistory[Number(b.dataset.apply)];
          if (!m || !m.patch) return;
          if (m.patch.docRef && (m.patch.docRef !== MW.S.doc || m.patch.baseRgl !== MW.S.doc?.rgl)) {
            const ok = await MW.native.confirm('当前剧本自该补丁生成后已发生变化，仍要用此补丁覆盖吗？', '补丁已过期');
            if (!ok) return;
          }
          close();
          await applyRgl(m.patch.rgl, 'AI 修改');
          MW.toast('AI 的修改已应用');
        });
        const send = async (text) => {
          if (sending) return;
          text = (text || inputEl.value).trim();
          if (!text) return;
          const docRef = MW.S.doc;
          const baseRgl = docRef?.rgl;
          inputEl.value = '';
          setBusy(true);
          aiHistory.push({ role: 'user', text });
          chat.innerHTML = renderAIMessages();
          chat.insertAdjacentHTML('beforeend', `<div class="msg bot" id="aiTyping"><div class="avatar">AI</div><div class="bubble"><span class="typing"><i></i><i></i><i></i></span></div></div>`);
          scroll();
          try {
            let r;
            if (window.MWAIRemote && MWAIRemote.enabled()) {
              try {
                const rr = await MWAIRemote.chat(text, docRef, MW.S.selection.line);
                const newRgl = MWAIRemote.applyEditsToRgl(baseRgl, rr.edits, MW.S.selection.line);
                const diffText = MWAIRemote.formatEditsDiff ? MWAIRemote.formatEditsDiff(baseRgl, rr.edits, MW.S.selection.line) : '';
                r = {
                  reply: rr.reply,
                  patch: (rr.edits && rr.edits.length) ? { rgl: newRgl, diff: diffText, editCount: rr.edits.length, docRef, baseRgl } : null,
                  actions: ['在线模型 ' + rr.model, (rr.edits && rr.edits.length) ? `${rr.edits.length} 处改动` : '无改动'],
                };
              } catch (eRemote) {
                const reason = String((eRemote && eRemote.message) || eRemote || '未知错误');
                r = await MW.api.assistant(text, docRef, MW.S.selection.line);
                r.reply = `（在线模型失败：${reason}，以下为本地规则回复）\n\n` + (r.reply || '');
                r.actions = (r.actions || []).concat(['在线模型失败：' + reason]);
                if (r.patch) { r.patch.docRef = docRef; r.patch.baseRgl = baseRgl; }
              }
            } else {
              r = await MW.api.assistant(text, docRef, MW.S.selection.line);
              if (r.patch) { r.patch.docRef = docRef; r.patch.baseRgl = baseRgl; }
            }
            if (MW.S.doc !== docRef) return;
            aiHistory.push({ role: 'bot', text: r.reply, patch: r.patch, actions: r.actions });
            chat.innerHTML = renderAIMessages();
            scroll();
          } catch (e) {
            aiHistory.push({ role: 'bot', text: '失败了：' + e.message });
            chat.innerHTML = renderAIMessages(); scroll();
          } finally {
            setBusy(false);
          }
        };
        sendBtn.onclick = () => send();
        inputEl.addEventListener('keydown', (e) => { if (!e.isComposing && e.keyCode !== 229 && e.key === 'Enter') send(); });
        suggBtns.forEach((b) => b.onclick = () => send(b.dataset.ask));
        const clrBtn = box.querySelector('[data-ai-clear]');
        if (clrBtn) clrBtn.onclick = () => {
          aiHistory = [{ role: 'bot', text: '已清空对话。你可以继续让我润色、续写、加演出或检查问题。' }];
          chat.innerHTML = renderAIMessages();
        };
        const mcpBtn = box.querySelector('[data-ai-mcp]');
        if (mcpBtn) mcpBtn.onclick = () => { close(); openMCP(); };
        const setup = box.querySelector('[data-ai-setup]');
        if (setup) setup.onclick = () => { close(); openSettings('ai'); };
      },
    });
  }
  function renderAIMessages() {
    return aiHistory.map((m, i) => m.role === 'user'
      ? `<div class="msg user"><div class="avatar">你</div><div><div class="bubble">${esc(m.text)}</div></div></div>`
      : `<div class="msg bot"><div class="avatar">AI</div><div><div class="bubble">${esc(m.text)}</div>
          ${m.patch ? `<div class="patch-card"><div class="pc-head"><svg><use href="#i-code"/></svg>${m.patch.editCount ? `${m.patch.editCount} 处改动` : `将写入 ${m.patch.rgl.split('\n').length} 行剧本`}</div>
            <pre>${esc(m.patch.diff || MW.CommandZh.showScript(m.patch.rgl.split('\n').slice(0, 8).join('\n')))}${!m.patch.diff && m.patch.rgl.split('\n').length > 8 ? '\n…' : ''}</pre>
            <div class="pc-actions"><button class="btn small ghost" data-apply="${i}">应用</button></div></div>` : ''}
          ${m.actions && m.actions.length ? `<div class="meta">${m.actions.map((a) => esc(a)).join(' · ')}</div>` : ''}</div></div>`).join('');
  }

  /* ---------------- MCP ---------------- */
  function openMCP() {
    open({
      title: 'MCP 工具台', eyebrow: 'Model Context Protocol', size: 'xwide', noPad: true,
      body: `<div class="mcp-wrap">
        <div class="mcp-top"><div class="mcp-url"><span class="proto">MCP</span><code>${location.origin || 'http://127.0.0.1:8787'}/api/mcp</code><button class="icon-btn" id="mcpCopy" title="复制配置"><svg><use href="#i-copy"/></svg></button></div>
          <button class="btn small ghost" id="mcpInit">initialize</button><button class="btn small ghost" id="mcpList">tools/list</button></div>
        <div class="mcp-body">
          <div class="mcp-tools" id="mcpTools"><div class="empty">正在读取工具…</div></div>
          <div class="mcp-console">
            <div class="mcp-req"><textarea class="textarea mono" id="mcpReq" spellcheck="false">{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/list"
}</textarea>
              <div class="row gap-6" style="margin-top:6px"><button class="btn small primary" id="mcpRun">发送请求</button><span class="tiny">操作编译快照，不改桌面稿件。保存副本、生成配音会写入文件。</span></div></div>
            <pre class="mcp-res" id="mcpRes">// 响应会显示在这里</pre>
          </div>
        </div>
        <div class="mcp-config"><span>stdio 桥</span><code>moworkshop mcp --url ${location.origin || 'http://127.0.0.1:8787'}</code></div>
      </div>`,
      mount(box) {
        const toolsEl = box.querySelector('#mcpTools'), resEl = box.querySelector('#mcpRes'), reqEl = box.querySelector('#mcpReq');
        const run = async (payload) => {
          resEl.textContent = '请求中…';
          try {
            const r = await MW.api.mcp(payload,60000);
            resEl.textContent = JSON.stringify(r, null, 2);
            return r;
          } catch (e) { resEl.textContent = '错误：' + e.message; }
        };
        const loadTools = async () => {
          const r = await run({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
          const tools = (r && r.result && r.result.tools) || [];
          mcpState.tools = tools;
          toolsEl.innerHTML = tools.map((t, i) => `<div class="mcp-tool ${i === 0 ? 'active' : ''}" data-tool="${esc(t.name)}">
            <div class="tn"><span class="dot"></span>${esc(t.name)}</div><div class="td">${esc(t.description || '')}</div></div>`).join('') || '<div class="empty">没有工具</div>';
          toolsEl.querySelectorAll('[data-tool]').forEach((el) => el.onclick = () => {
            toolsEl.querySelectorAll('.mcp-tool').forEach((x) => x.classList.toggle('active', x === el));
            const t = tools.find((x) => x.name === el.dataset.tool);
            const props = (t && t.inputSchema && t.inputSchema.properties) || {};
            const reqKeys = Array.isArray(t?.inputSchema?.required) ? t.inputSchema.required : [];
            const args = {};
            for (const k of reqKeys) { const p = props[k] || {}; args[k] = p.examples?.[0] ?? p.enum?.[0] ?? (p.type === 'integer' ? p.minimum ?? 1 : p.type === 'object' ? (k === 'doc' ? { rgl: '' } : {}) : ''); }
            resEl.textContent = JSON.stringify(t, null, 2);
            reqEl.value = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: t.name, arguments: args } }, null, 2);
          });
        };
        loadTools();
        box.querySelector('#mcpInit').onclick = () => { reqEl.value = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null, 2); run(JSON.parse(reqEl.value)); };
        box.querySelector('#mcpList').onclick = () => { reqEl.value = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, null, 2); loadTools(); };
        box.querySelector('#mcpRun').onclick = () => {
          try { run(JSON.parse(reqEl.value)); } catch (e) { resEl.textContent = 'JSON 不合法：' + e.message; }
        };
        box.querySelector('#mcpCopy').onclick = () => {
          const cfg = JSON.stringify({ mcpServers: { moworkshop: { command: 'moworkshop', args: ['mcp', '--url', location.origin || 'http://127.0.0.1:8787'] } } }, null, 2);
          copyText(cfg).then(() => MW.toast('MCP 配置已复制')).catch(() => MW.toast('复制失败，请手动复制', 'warn'));
        };
      },
    });
  }

  /* ---------------- 工程管理 ---------------- */
  /** 官方“新建空白项目”（GUI_NewProject）：名称/画布/帧率/图层，建空工程并立即保存 */
  function openNewProject(purpose) {
    if(!purpose)return MW.Atelier.start();
    const zorder = ['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'AmS', 'Bb', 'BbS'];
    open({
      title: '新建空白工程', eyebrow: 'New Project', size: '',
      sub: '名称、画布、帧率、图层；不复制示例内容。',
      body: `<div class="form-grid">
        <div class="field"><label>工程名</label><input class="input" id="npName" value="未命名工程"></div>
        <div class="field"><label>作者</label><input class="input" id="npAuthor" value=""></div>
        <div class="field" style="grid-column:1/-1"><label>封面路径（可选）</label><input class="input" id="npCover" placeholder="填写本机图片路径，留空则不设封面"></div>
        <div class="field"><label>画布宽</label><input class="input" id="npW" type="number" value="1920"></div>
        <div class="field"><label>画布高</label><input class="input" id="npH" type="number" value="1080"></div>
        <div class="field"><label>帧率</label><input class="input" id="npFps" type="number" value="30"></div>
        <div class="field"><label>图层顺序</label><input class="input mono" id="npZ" value="${zorder.join(',')}"></div>
      </div>
      <div class="form-note">画布宽高必须是正偶数，帧率 1–120；图层支持 Am1–Am10（同屏角色）、AmS1–AmS8（常驻立绘）、BbS1–BbS8（常驻气泡）；不会覆盖已有的同名工程。</div>`,
      footer: `<button class="btn small ghost" data-close="1">取消</button>
        <div class="right"><button class="btn primary" id="npOk">创建并打开</button></div>`,
      mount(box) {
        box.querySelector('#npOk').onclick = async () => {
          const name = box.querySelector('#npName').value.trim() || '未命名工程';
          const w = Math.round(Number(box.querySelector('#npW').value));
          const h = Math.round(Number(box.querySelector('#npH').value));
          const fps = Math.round(Number(box.querySelector('#npFps').value));
          if (!(w > 0 && w % 2 === 0 && h > 0 && h % 2 === 0)) return MW.toast('画布宽高必须是正偶数', 'warn');
          if (!(fps >= 1 && fps <= 120)) return MW.toast('帧率范围 1-120', 'warn');
          if (!await confirmDiscard()) return;
          const doc = {
            meta: { name, author: box.querySelector('#npAuthor').value.trim(), cover: box.querySelector('#npCover').value.trim(), describe: '新建空白工程', licence: '', look: 'ink' },
            config: { width: w, height: h, frameRate: fps, zorder: box.querySelector('#npZ').value.split(',').map((s) => s.trim()).filter(Boolean) },
            media: '',
            chars: 'Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate',
            portraits: {},
            rgl: '# ' + name,
            overrides: { lines: {} },
          };
          try {
            const known=await MW.api.projects(), key=name.replace(/[^\p{L}\p{N}_·.\-]/gu,'-').replace(/^-+|-+$/g,'').slice(0,64).toLowerCase();
            if(!key||/^\.+$/.test(key))return MW.toast('请换一个工程名','warn');
            if(known.projects.some(p=>p.name.toLowerCase()===key))return MW.toast('已有同名工程，请换个名字，避免覆盖原稿','warn');
          }catch(e){return MW.toast('核对本地工程失败：'+e.message,'err');}
          if(purpose==='avg'){doc.rgl='#s 开场\n[KP]:第一句话';doc.chars+='\nKP\tdefault\tNA\tNA\tNA\t220\t0';}
          if(!await MW.replaceProject(()=>({doc}),{dirty:true,focus:purpose}))return;
          close();
          try { await MW.saveProject(true); } catch (e) {MW.toast('已打开，但尚未存盘：'+e.message,'warn');}
          await MW.Atelier.focusPurpose(purpose);
          MW.toast('已创建「' + name + '」');
        };
      },
    });
  }

  async function openProject() {
    if(MW.Atelier.practicing)return MW.Atelier.finish();
    let projects = [],books=[];
    try { const r = await MW.api.projects(); projects = r.projects || []; books=r.rgpj||[]; } catch (e) { MW.toast(e.message,'warn'); }
    open({
      title: MW.Home.active?'打开项目':'工程', eyebrow: 'Project', size: 'wide',
      sub: '保存为本地 projects 目录下的 .emprojects 单文件；打开不会写回 .rgpj；仅导出回声工程并确认时写回。',
      body: `<div class="form-grid">
        <div class="field"><label>工程名</label><input class="input" id="projName" value="${esc(MW.S.doc?.meta.name||'')}"></div>
        <div class="field"><label>操作</label><div class="row gap-6"><button class="btn small ghost" id="projSave">保存</button><button class="btn small ghost" id="projSaveAs">另存为</button><button class="btn small ghost" id="projNew">新建工程</button><button class="btn small ghost" id="projSample">练习稿</button></div></div>
      </div>
      ${books.length?`<div class="section-label">多集工程 · ${books.length}<span class="line"></span></div>
      <div class="project-list smart-books">${books.map(p=>`<button class="btn ghost" data-book="${esc(p.path)}"><span>${esc(p.file)}</span>选择剧集</button>`).join('')}</div>`:''}
      <div class="section-label">本地工程<span class="line"></span></div>
      <div class="project-list">${projects.map((p) => `<div class="project-row" data-name="${esc(p.name)}">
        <div class="pr-cover"></div><div><div class="pr-name">${esc(p.title)}</div><div class="pr-meta">${esc(p.file || p.name)}${p.format === 'legacy' ? ' · 旧版文件夹' : ''} · ${p.updated ? new Date(p.updated * 1000).toLocaleDateString() : ''}</div></div>
        <button class="btn small ghost pr-open">打开</button><button class="icon-btn" data-del="${esc(p.name)}"><svg><use href="#i-trash"/></svg></button></div>`).join('') || '<div class="empty">还没有保存过工程</div>'}</div>`,
      footer: `<button class="btn small ghost" id="projOpenRgpj"><svg><use href="#i-folder"/></svg>打开工程文件</button>${((MW.currentEpisode && MW.currentEpisode()) || MW.S.source?.episode)?'<button class="btn small" id="projEpisodes">切换剧集 · '+esc((MW.currentEpisode && MW.currentEpisode()) || MW.S.source.episode)+'</button>':''}<div class="right"><button class="btn ghost" data-close="1">关闭</button></div>`,
      mount(box) {
        if(MW.Home.active)box.querySelector('#projName').closest('.form-grid').remove();
        box.querySelectorAll('[data-book]').forEach(b=>b.onclick=()=>openRgpj(b.dataset.book));
        const saveAs=async(value,copy=false)=>{
          const name=value?.trim();if(!name)return;
          const key=name.replace(/[^\p{L}\p{N}_·.\-]/gu,'-').replace(/^-+|-+$/g,'').slice(0,64);
          const old=MW.S.doc.meta.name;
          if(!key||/^\.+$/.test(key))return MW.toast('请换一个工程名','warn');
          if((copy||name!==old)&&projects.some(p=>p.name.toLowerCase()===key.toLowerCase())&&!await MW.native.confirm('本机已有同名工程「'+key+'」。确定要覆盖该副本吗？'))return;
          try{
            MW.S.doc.meta.name=name;
            const result=await MW.saveProject(false,(copy||old!==name)?name:'');if(!result){MW.S.doc.meta.name=old;return;}
            if(copy||old!==name){
              if(MW.S.source)MW.S.source=null;
              if(result){
                const eps=result.episodes||MW.S.episodes||[];
                MW.S.episodes=eps;
                if(result.bundle||result.episodes)MW.S.localBundle={name:result.name||name,path:result.path||'',episode:result.episode||'',episodes:eps};
              }
              MW.emit('doc');
            }close();
          }catch{MW.S.doc.meta.name=old;}
        };
        if(!MW.Home.active){
        box.querySelector('#projSave').onclick=()=>saveAs(box.querySelector('#projName').value);
        box.querySelector('#projSaveAs').onclick=async()=>saveAs(await MW.native.prompt('另存为工程名',MW.S.doc.meta.name+' 副本','另存为工程'),true);
        box.querySelector('#projNew').onclick = () => { close(); openNewProject(); };
        box.querySelector('#projSample').onclick = async () => {
          return MW.Atelier.practiceStart();
        };
        }
        box.querySelectorAll('[data-name]').forEach((row) => row.onclick = async () => {
          close(); await MW.loadProject(row.dataset.name);
        });
        box.querySelectorAll('[data-del]').forEach((btn) => btn.onclick = async (e) => {
          e.stopPropagation();
          if(!await MW.native.confirm('确认删除本机工程「'+btn.dataset.del+'」？这不会删除原 .rgpj，但本地工程无法撤销。'))return;
          try{await MW.api.deleteProject(btn.dataset.del);close();openProject();MW.toast('已删除');}catch(err){MW.toast('未能删除：'+err.message,'err');}
        });
        box.querySelector('#projEpisodes')?.addEventListener('click',()=>{close();openEpisodes();});
        box.querySelector('#projOpenRgpj').onclick = () => { close(); openRgpj(); };
      },
    });
  }

  /* ---------------- 右键菜单 / 命令面板 / 引导 ---------------- */
  function showContext(x, y, items) {
    const root = $('#ctxRoot');
    if (!root) return;
    const list = (items || []).filter(Boolean);
    if (!list.length) return;
    root.innerHTML = `<div class="ctx-menu" role="menu" style="left:0;top:0;visibility:hidden">
      ${list.map((it, i) => it.sep ? '<div class="ctx-sep" role="separator"></div>' : `<button type="button" role="menuitem" class="ctx-item ${it.danger ? 'danger' : ''}" data-i="${i}"${it.act ? ` data-act="${esc(it.act)}"` : ''} ${it.disabled?'disabled':''}><svg aria-hidden="true"><use href="#i-${it.icon || 'chevron-right'}"/></svg>${esc(it.label)}${it.kbd ? `<span class="k">${esc(it.kbd)}</span>` : ''}</button>`).join('')}
    </div>`;
    const menu = root.querySelector('.ctx-menu');
    const buttons = Array.from(menu.querySelectorAll('button.ctx-item:enabled'));
    let activeIdx = -1;
    const setActiveBtn = (idx) => {
      if (!buttons.length) return;
      activeIdx = ((idx % buttons.length) + buttons.length) % buttons.length;
      buttons[activeIdx].focus({ preventScroll: true });
    };
    const place = () => {
      const w = menu.offsetWidth, h = menu.offsetHeight;
      const vw = window.innerWidth, vh = window.innerHeight;
      const left = Math.max(8, Math.min(x, vw - w - 8));
      const top = Math.max(8, Math.min(y, vh - h - 8));
      menu.style.left = left + 'px';
      menu.style.top = top + 'px';
    };
    menu.style.visibility = 'visible';
    place();
    requestAnimationFrame(place);
    let ctxClosed = false;
    const closeCtx = () => {
      if (ctxClosed) return;
      ctxClosed = true;
      root.innerHTML = '';
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', closeCtx);
      window.removeEventListener('resize', closeCtx);
    };
    const onDown = (ev) => { if (!menu.contains(ev.target)) closeCtx(); };
    const onKey = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeCtx(); return; }
      if (!buttons.length) return;
      if (ev.key === 'ArrowDown') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(activeIdx < 0 ? 0 : activeIdx + 1); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(activeIdx < 0 ? buttons.length - 1 : activeIdx - 1); }
      else if (ev.key === 'Home') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(0); }
      else if (ev.key === 'End') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(buttons.length - 1); }
      else if (ev.key === 'Tab') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(ev.shiftKey ? activeIdx - 1 : activeIdx + 1); }
    };
    menu.addEventListener('pointermove', (ev) => {
      const b = ev.target.closest('button.ctx-item:enabled');
      if (!b) return;
      const idx = buttons.indexOf(b);
      if (idx >= 0 && idx !== activeIdx) activeIdx = idx;
    });
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => {
      if (ctxClosed) return;
      document.addEventListener('pointerdown', onDown, true);
      window.addEventListener('blur', closeCtx);
      window.addEventListener('resize', closeCtx);
    }, 0);
    menu.querySelectorAll('[data-i]').forEach((b) => b.onclick = (e) => {
      e.stopPropagation(); closeCtx();
      const it = list[Number(b.dataset.i)];
      if (it && it.action) it.action();
    });
  }
  MW.showContext = showContext;

  /* 原生级右键菜单：全应用禁用浏览器右键；已自定义菜单会先 preventDefault，不受影响 */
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
  function installNativeContextMenu() {
    if (window.__mwNativeCtx) return;
    window.__mwNativeCtx = true;
    document.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      const x = e.clientX, y = e.clientY;
      const el = fieldTarget(e.target);
      if (el) {
        const editable = el.isContentEditable || (!el.readOnly && !el.disabled);
        const hasSel = !!fieldSelected(el);
        const items = [];
        if (editable && hasSel) items.push({ label: '剪切', kbd: 'Ctrl+X', icon: 'eraser', action: () => cutFieldText(el) });
        if (hasSel) items.push({ label: '复制', kbd: 'Ctrl+C', icon: 'copy', action: async () => { if (!(await copyToClipboard(fieldSelected(el), el))) MW.toast && MW.toast('复制失败', 'warn'); } });
        if (editable) items.push({ label: '粘贴', kbd: 'Ctrl+V', icon: 'plus', action: () => pasteFieldText(el) });
        if (items.length) items.push({ sep: true });
        items.push({ label: '全选', kbd: 'Ctrl+A', icon: 'list-checks', action: () => {
          if (el.isContentEditable) { el.focus(); try { document.execCommand('selectAll'); } catch (er) {} }
          else { el.focus(); try { el.select(); } catch (er) {} }
        } });
        showContext(x, y, items);
        return;
      }
      const pageSel = String(window.getSelection ? window.getSelection() : '');
      const items = [];
      if (pageSel.trim()) {
        items.push({ label: '复制', kbd: 'Ctrl+C', icon: 'copy', action: async () => { if (!(await copyToClipboard(pageSel, null))) MW.toast && MW.toast('复制失败', 'warn'); } });
        items.push({ sep: true });
      }
      const hasDoc = !!(MW.S && MW.S.doc);
      if (hasDoc) {
        const playing = !!MW.S.playing;
        items.push({ label: playing ? '暂停' : '播放', kbd: 'Space', icon: playing ? 'pause' : 'play', action: () => MW.togglePlay && MW.togglePlay() });
        if (MW.S.mode === 'pro' || MW.S.mode === 'avg') {
          items.push({ label: '上一句', kbd: '↑', icon: 'prev', action: () => MW.gotoSeg && MW.gotoSeg(-1) });
          items.push({ label: '下一句', kbd: '↓', icon: 'next', action: () => MW.gotoSeg && MW.gotoSeg(1) });
        }
        items.push({ sep: true });
        items.push({ label: '保存工程', kbd: 'Ctrl+S', icon: 'save', action: () => MW.saveProject && MW.saveProject() });
        items.push({ label: '导出…', kbd: 'Ctrl+E', icon: 'export', action: () => MW.Dialogs && MW.Dialogs.openExport && MW.Dialogs.openExport() });
        items.push({ sep: true });
        items.push({ label: '重绘当前画面', icon: 'refresh', action: () => { if (MW.Stage) { MW.Stage.invalidate && MW.Stage.invalidate(); MW.Stage.draw && MW.S && MW.Stage.draw(MW.S.time); } } });
      }
      items.push({ label: '命令 / 全局搜索', kbd: 'Ctrl+Shift+P', icon: 'search', action: () => (MW.GlobalSearch ? MW.GlobalSearch.open() : openCmdk()) });
      items.push({ label: '运行日志…', kbd: 'Ctrl+Shift+L', icon: 'terminal', action: () => openConsole() });
      items.push({ label: '快捷键…', kbd: 'F1', icon: 'help', action: () => openShortcuts() });
      items.push({ label: '设置…', icon: 'settings', action: () => MW.Dialogs && MW.Dialogs.openSettings && MW.Dialogs.openSettings() });
      showContext(x, y, items);
    }, false);
  }
  MW.installNativeContextMenu = installNativeContextMenu;

  function openCmdk() {
    const actions = [
      { n: '播放 / 暂停', g: '播放', i: 'play', run: () => MW.togglePlay() },
      { n: '导出', g: '文件', i: 'export', run: openExport },
      { n: '保存工程', g: '文件', i: 'save', run: () => MW.saveProject() },
      { n: '找回素材 · 重定位脱机文件', g: '文件', i: 'folder', run: async () => { await MW.setMode('normal'); if(MW.S.mode==='normal')await window.MWEcho.locateMedia(); } },
      { n: '打开工程文件（摸工坊 / 回声工坊）', g: '文件', i: 'folder', run: openRgpj },
      { n: '从稿件新建工程 · 智能分集', g: '文件', i: 'import', run: ()=>MW.Dialogs.openSmart() },
      { n: '导入剧本文本', g: '文件', i: 'import', run: openImport },
      { n: '问题清单', g: '编辑', i: 'warning', run: openProblems },
      { n: '历史记录', g: '编辑', i: 'clock', run: openHistory },
      { n: '给选中句加效果', g: '演出', i: 'wand', run: () => (MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(MW.S.selection.line) : openFxPalette(MW.S.selection.line)) },
      { n: '切换普通模式', g: '视图', i: 'bubble', run: () => MW.setMode('normal') },
      { n: '切换专业模式', g: '视图', i: 'layers', run: () => MW.setMode('pro') },
      { n: '切换 AVG 模式', g: '视图', i: 'code', run: () => MW.setMode('avg') },
      { n: '切换演出台', g: '视图', i: 'wand', run: () => MW.setMode('stage') },
      { n: '设置', g: '应用', i: 'settings', run: openSettings },
      { n: '运行日志 / 导出日志', g: '帮助', i: 'help', run: openConsole },
      { n: '快捷键', g: '帮助', i: 'help', run: openShortcuts },
    ];
    try {
      const seen = new Set(actions.map((a) => a.n));
      for (const c of MW.Commands?.list?.() || []) {
        if (!c.run || seen.has(c.title)) continue;
        const kbd = (c.keys || []).map((k) => MW.Commands.formatKey(k)).join(' / ');
        actions.push({ n: c.title, g: c.category, i: 'command', kbd, run: c.run });
        seen.add(c.title);
      }
    } catch (_) {}
    const root = $('#cmdkRoot');
    const prevFocus = document.activeElement;
    root.innerHTML = `<div class="cmdk" data-modal-overlay="1"><div class="cmdk-box">
      <div class="cmdk-input"><svg><use href="#i-search"/></svg><input placeholder="输入命令，或直接搜索动作…" id="cmdkInput" aria-label="命令面板"></div>
      <div class="cmdk-list" id="cmdkList" role="listbox"></div>
      <div class="cmdk-foot"><span><span class="kbd">↑↓</span> 选择</span><span><span class="kbd">Enter</span> 执行</span><span><span class="kbd">Esc</span> 关闭</span></div>
    </div></div>`;
    const input = root.querySelector('#cmdkInput'), list = root.querySelector('#cmdkList');
    let sel = 0, filtered = actions;
    const draw = () => {
      list.innerHTML = filtered.map((a, i) => `<div class="cmdk-item ${i === sel ? 'active' : ''}" role="option" aria-selected="${i === sel}" data-i="${i}"><svg><use href="#i-${a.i}"/></svg>${esc(a.n)}<span class="grp">${a.g}</span>${a.kbd ? `<span class="kbd">${esc(a.kbd)}</span>` : ''}</div>`).join('') || '<div class="empty">没有匹配</div>';
      list.querySelectorAll('[data-i]').forEach((el) => el.onclick = () => { execute(Number(el.dataset.i)); });
      list.querySelector('.cmdk-item.active')?.scrollIntoView({ block: 'nearest' });
    };
    const execute = (i) => { const a = filtered[i]; cleanup(); if (a) a.run(); };
    const cleanup = () => {
      root.innerHTML = '';
      document.removeEventListener('keydown', key);
      if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) && prevFocus.getClientRects?.().length) {
        try { prevFocus.focus({ preventScroll: true }); } catch (_) {}
      }
    };
    const key = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      // 命令面板是个「只有输入框」的浮层：Tab 留在输入框里，不跑到被它盖住的界面上
      if (e.key === 'Tab') { e.preventDefault(); }
      else if (e.key === 'Escape') { e.preventDefault(); cleanup(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(filtered.length - 1, sel + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); execute(sel); }
    };
    root.querySelector('.cmdk')?.addEventListener('mousedown', (e) => { if (e.target.classList.contains('cmdk')) cleanup(); });
    input.oninput = () => { const q = input.value.toLowerCase(); filtered = actions.filter((a) => (a.n + a.g).toLowerCase().includes(q)); sel = 0; draw(); };
    document.addEventListener('keydown', key);
    input.focus(); draw();
  }

  function openShortcuts() {
    const list = (MW.S.catalog && MW.S.catalog.shortcuts) || [];
    const rows = [];
    const seen = new Set();
    const addRow = (k, d) => { const key = String(k) + '|' + String(d); if (!k || seen.has(key)) return; seen.add(key); rows.push([k, d]); };
    for (const [k, d] of list) addRow(k, d);
    addRow('Ctrl+Shift+P', '全局搜索 / 命令面板（可搜容器设置、AVG、时间轴命令）');
    addRow('/（容器设置）', '聚焦搜索框；Esc 清空全部筛选');
    addRow('↑↓←→ / Home / End（容器设置）', '移动选中卡片；Space 上场/候场；Enter 编辑；Delete 删除');
    addRow('Ctrl/Shift+点击（容器设置）', '多选容器，批量上场/候场、替换、锁定、复制、删除');
    addRow('拖动（容器设置）', '拖素材到卡片替换；拖卡片左侧手柄调整图层顺序；拖快捷素材芯片跨容器替换');
    try {
      for (const c of MW.Commands?.list?.() || []) {
        if (!c.run || !c.keys?.length) continue;
        addRow(c.keys.map((k) => MW.Commands.formatKey(k)).join(' / '), c.title + (c.category ? ' · ' + c.category : ''));
      }
    } catch (_) {}
    open({
      title: '快捷键', eyebrow: 'Shortcuts', size: 'narrow',
      body: `<div class="kv-table"><table>${rows.map(([k, d]) => `<tr><td><span class="kbd">${esc(k)}</span></td><td>${esc(d)}</td></tr>`).join('')}
        <tr><td><span class="kbd">Ctrl+Shift+P</span></td><td>全局搜索 / 命令面板</td></tr>
        <tr><td><span class="kbd">Ctrl+K</span></td><td>时间轴：在播放头添加编辑点（裁切片段）</td></tr>
        <tr><td><span class="kbd">Ctrl+Shift+K</span></td><td>时间轴：裁切播放头穿过的所有轨道片段</td></tr>
        <tr><td><span class="kbd">Alt+拖拽</span></td><td>时间轴：复制片段并移动到目标位置（原片段保留）</td></tr>
        <tr><td><span class="kbd">Ctrl+C / X / V</span></td><td>时间轴：复制 / 剪切选中片段，Ctrl+V 粘贴到播放头</td></tr>
        <tr><td><span class="kbd">M / Shift+M / Ctrl+Shift+M</span></td><td>时间轴：在播放头打标记 / 跳到下一标记 / 上一标记（双击标尺也能打标）</td></tr>
        <tr><td><span class="kbd">S</span></td><td>时间轴：开关吸附（拖动时按住 Ctrl 临时取消吸附）</td></tr>
        <tr><td><span class="kbd">+ / - / \</span></td><td>时间轴：放大 / 缩小 / 适应全片</td></tr>
        <tr><td><span class="kbd">Ctrl+S</span></td><td>保存工程</td></tr>
        <tr><td><span class="kbd">Ctrl+E</span></td><td>导出</td></tr>
        <tr><td><span class="kbd">Ctrl+Z</span></td><td>撤销（在输入框里是浏览器原生撤销）</td></tr>
        <tr><td><span class="kbd">Ctrl+Shift+Z</span></td><td>重做</td></tr>
        <tr><td><span class="kbd">←→ / Shift+←→</span></td><td>前后 1 帧 / 5 帧；Alt+←→ 前后 5 秒</td></tr>
        <tr><td><span class="kbd">1 / 2 / 3 / 4</span></td><td>普通 / 专业 / AVG / 演出台</td></tr>
        <tr><td><span class="kbd">?</span></td><td>按住查看当前可用的快捷键，Esc 返回</td></tr></table></div>`,
    });
  }

  function openTour() {
    const steps = [
      { sel: '#projectChip', t: '欢迎来到摸工坊', b: '这里是跑团 Replay 工作台：剧本、舞台、时间轴在同一个窗口，改一句立刻看到画面。', pos: 'bottom' },
      { sel: '#modeSwitch', t: '四档模式', b: '普通模式写台词、看舞台；专业模式开放全轨道和细参数；AVG 模式按章节 / 片段 / 卡片 编排；演出台挑演出效果、调参数、存成自己的预设。按 1/2/3/4 切换。', pos: 'bottom' },
      { sel: '#libTabs', t: '素材与风格', b: '角色、背景、BGM 都来自工程本身；风格包只改变气质，不改剧本。', pos: 'right' },
      { sel: '#scriptList', t: '台词卡', b: '双击任意一句修改文字，点行选中后舞台/时间轴/检查器同步。问题行会直接标出来，并给一键修复。', pos: 'top' },
      { sel: '#inspTabs', t: '检查器', b: '内容、演出、声音、更多。所有调整写在覆盖层里，原文保持干净，随时可重置。', pos: 'left' },
      { sel: '#aiBtn', t: 'AI 与 MCP', b: '用一句话改戏；也能把同一套能力交给外部 AI（MCP 工具台可直接试跑）。', pos: 'bottom' },
      { sel: '#exportBtn', t: '该出片了', b: '导出整集 MP4、选段或单帧，也可只带走剧本、字幕或工程。', pos: 'bottom' },
    ];
    let i = 0;
    const root = $('#tourRoot');
    const draw = () => {
      const s = steps[i];
      const el = document.querySelector(s.sel);
      if (!el?.getClientRects().length) { i++; if (i < steps.length) draw(); else cleanup(); return; }
      const r = el.getBoundingClientRect();
      const pad = 6;
      root.innerHTML = `<div class="tour-scrim"><div class="tour-hole" style="left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px"></div>
        <div class="tour-tip" style="left:${Math.max(16, Math.min(window.innerWidth - 296, r.left + r.width / 2 - 140))}px;top:${s.pos === 'bottom' ? Math.min(window.innerHeight - 200, r.bottom + 14) : Math.max(16, r.top - 190)}px">
          <div class="step">${i + 1} / ${steps.length}</div><div class="tt">${s.t}</div><div class="tb">${s.b}</div>
          <div class="tf"><div class="dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
            <button class="btn small ghost" data-tour="skip">跳过</button>
            <button class="btn small primary" data-tour="next">${i === steps.length - 1 ? '开始' : '下一步'}</button></div></div></div>`;
      root.querySelector('[data-tour="skip"]').onclick = cleanup;
      root.querySelector('[data-tour="next"]').onclick = () => { i++; if (i < steps.length) draw(); else cleanup(); };
    };
    const cleanup = () => { root.innerHTML = ''; MW.pref('tourDone', '1'); };
    draw();
  }

  function openAbout() {
    open({
      title: '关于摸工坊', eyebrow: 'About', size: 'narrow',
      body: `<div class="welcome-hero"><div class="mark"><svg><use href="#i-logo"/></svg></div><h2>摸工坊</h2>
        <p>跑团 Replay 工作台 · ${esc(MW.PRODUCT_VERSION)}<br>Rust 内核 + 独立前端 · 兼容回声工坊</p></div>
        <div class="form-note" style="text-align:center;margin-top:12px">剧本是唯一事实来源；界面只做覆盖层。<br>仅确认写回 .rgpj 时更新原文件，并先备份。</div>`,
    });
  }

  /* ---------------- 创意工坊：预设模板包 ---------------- */
  async function openWorkshop() {
    let data;
    try { data = await MW.api.workshopList(); }
    catch (e) { return MW.toast('打不开创意工坊：' + e.message, 'warn'); }
    const list = data.templates || [];
    const card = (t) => {
      const m = t.meta || {}, id = t.id || '';
      const cover = m.cover ? `<img src="${esc(m.cover)}" alt="" onerror="this.style.display='none'">` : `<div class="ws-cover-ph"><svg><use href="#i-wand"/></svg></div>`;
      return `<div class="ws-card" data-id="${esc(id)}">
        <div class="ws-cover">${cover}</div>
        <div class="ws-body"><div class="ws-name">${esc(m.name || '未命名')}${t.builtin ? '<span class="ws-tag">内建</span>' : ''}</div>
        <div class="ws-desc">${esc(m.describe || '没有描述')}</div>
        <div class="ws-meta">${esc(m.author || '佚名')}${m.licence ? ' · ' + esc(m.licence) : ''}</div>
        <div class="ws-actions"><button class="btn small primary" data-ws="apply" data-id="${esc(id)}">套用</button>
        ${t.builtin ? '' : `<button class="btn small ghost" data-ws="del" data-id="${esc(id)}">删除</button>`}</div></div>
      </div>`;
    };
    open({
      title: '创意工坊', eyebrow: 'Workshop', size: 'wide',
      sub: '预设模板包：一键套用现成的剧本骨架，或把当前工程发布成模板。仿回声工坊的工坊模板机制。',
      body: `<div class="ws-bar"><div class="ws-bar-title">现成模板 <span class="pf-count">${list.length}</span></div>
          <button class="btn small" id="wsPublish">发布当前工程为模板</button></div>
        <div class="ws-grid">${list.map(card).join('') || '<div class="pf-empty">还没有模板</div>'}</div>
        <div class="ws-publish" id="wsPublishPane" hidden>
          <div class="form-grid">
            <div class="field"><label>模板名</label><input class="input" id="wsName" placeholder="给模板起个名字"></div>
            <div class="field"><label>作者</label><input class="input" id="wsAuthor" placeholder="你的名字"></div>
            <div class="field"><label>描述</label><input class="input" id="wsDesc" placeholder="这个模板是做什么的"></div>
          </div>
          <div class="modal-foot dlg-foot-flush"><button class="btn ghost" id="wsCancel">取消</button><button class="btn primary" id="wsDoPublish">发布</button></div>
        </div>`,
      mount(box) {
        const pubPane = box.querySelector('#wsPublishPane');
        box.querySelector('#wsPublish').onclick = () => { pubPane.hidden = false; box.querySelector('#wsName').focus(); };
        box.querySelector('#wsCancel').onclick = () => { pubPane.hidden = true; };
        box.querySelector('#wsDoPublish').onclick = async () => {
          const name = box.querySelector('#wsName').value.trim();
          if (!name) return MW.toast('请填模板名', 'warn');
          const meta = { name, author: box.querySelector('#wsAuthor').value.trim(), describe: box.querySelector('#wsDesc').value.trim(), cover: '', licence: '自由使用' };
          try {
            const r = await MW.api.workshopPublish(name, MW.S.doc, meta);
            MW.toast(`已发布模板「${r.name}」`, 'ok');
            close(); openWorkshop();
          } catch (e) { MW.toast('发布失败：' + e.message, 'warn'); }
        };
        box.querySelectorAll('[data-ws]').forEach((b) => b.onclick = async (e) => {
          e.stopPropagation();
          const id = b.dataset.id;
          if (!await MW.native.confirm(`确定${b.dataset.ws === 'apply' ? '套用这个模板（会替换当前剧本/媒体/角色表）' : '删除这个模板'}？`, '工作区模板')) return;
          try {
            if (b.dataset.ws === 'del') {
              await MW.api.workshopDelete(id);
              MW.toast('模板已删除', 'ok'); close(); openWorkshop();
            } else {
              if(!await confirmDiscard()||!await MW.replaceProject(()=>MW.api.workshopApply(id),{dirty:true}))return;
              close();
              MW.toast('已套用模板', 'ok');
            }
          } catch (er) { MW.toast('操作失败：' + er.message, 'warn'); }
        });
      },
    });
  }

  /* ---------------- 超级键（Ultra Key）弹窗：视频抠像 + 循环播放 ---------------- */
  function openSuperKey(line) {
    const n = Number(line);
    const cue = ((MW.S.tl && MW.S.tl.cues) || []).find(c => c.kind === 'video' && c.line === n);
    if (!cue) return MW.toast('请先选中一个视频片段', 'warn');
    if (MW.TrackState && MW.TrackState.isLocked(cue.track)) return MW.toast('轨道已锁定，解锁后再设置超级键', 'warn');
    const p = cue.params || {}, key = p.key || 'none';
    const src = String(p.src || '').split(/[\\/]/).pop();
    open({
      title: '超级键 · 视频抠像与循环', eyebrow: 'Ultra Key', size: 'narrow',
      sub: esc(src || '选中视频'),
      body: `<div class="form-grid">
        <div class="field"><label>抠像方式</label><select class="select" id="skKey">
          ${[['none','不抠像'],['green','绿幕（纯绿背景）'],['blue','蓝幕（纯蓝背景）'],['custom','自定义颜色']].map(([v,t])=>`<option value="${v}" ${key===v?'selected':''}>${t}</option>`).join('')}
        </select></div>
        <div class="field"><label>抠像颜色</label><input class="input" type="color" id="skColor" value="${esc(/^#[0-9a-f]{6}$/i.test(p.keycolor||'')?p.keycolor:'#00b140')}"></div>
      </div>
      <div class="form-grid">
        <div class="field"><label>容差：<span id="skTolVal">${Number(p.tolerance??35)}</span></label><input type="range" id="skTol" min="0" max="100" step="1" value="${Number(p.tolerance??35)}"></div>
        <div class="field"><label>柔边：<span id="skSoftVal">${Number(p.softness??12)}</span></label><input type="range" id="skSoft" min="0" max="100" step="1" value="${Number(p.softness??12)}"></div>
        <div class="field"><label>溢色抑制：<span id="skSpillVal">${Number(p.spill??40)}</span></label><input type="range" id="skSpill" min="0" max="100" step="1" value="${Number(p.spill??40)}"></div>
        <div class="field"><label>边缘收缩：<span id="skEdgeVal">${Number(p.edge??0)}</span></label><input type="range" id="skEdge" min="-100" max="100" step="1" value="${Number(p.edge??0)}"><div class="form-note">正值收边去绿边，负值扩边保留发丝</div></div>
        <div class="field"><label>边缘羽化：<span id="skFeatherVal">${Number(p.feather??0)}</span></label><input type="range" id="skFeather" min="0" max="100" step="1" value="${Number(p.feather??0)}"></div>
      </div>
      <div class="form-grid" style="margin-top:4px">
        <div class="field"><label for="skLoopMode">循环方式</label><select class="select" id="skLoopMode">
          ${[['0','不循环（播一遍）'],['1','从头循环'],['2','倒退循环（播完倒放再正放）']].map(([v,t])=>`<option value="${v}" ${(p.loop==='2'?'2':p.loop==='1'?'1':'0')===v?'selected':''}>${t}</option>`).join('')}
        </select></div>
        <div class="field"><label>静音</label><div class="toggle-row"><div class="t">始终静音</div><div class="toggle ${p.mute==='1'?'on':''}" id="skMute" role="switch" aria-checked="${p.mute==='1'}"></div></div></div>
      </div>
      <div class="toggle-row" style="margin-top:4px"><div><div class="t">循环播放</div><div class="d">片段时长没走完时，视频自动从头或倒退继续播放；选循环后可在时间轴上无限拉长</div></div><div class="toggle ${p.loop==='1'||p.loop==='2'?'on':''}" id="skLoop" role="switch" aria-checked="${p.loop==='1'||p.loop==='2'}"></div></div>
      <p class="form-note">超级键按色度抠像，只影响绘制结果，不改原视频文件；容差越大抠除色相范围越宽，柔边控制边缘过渡，溢色抑制中和边缘残绿。普通模式视频页还可直接在画面上取色。</p>`,
      footer: '<button class="btn ghost" data-close="1">取消</button><div class="right"><button class="btn primary" id="skApply">应用超级键</button></div>',
      mount(box) {
        let loop = p.loop === '1' || p.loop === '2';
        let loopMode = p.loop === '2' ? '2' : p.loop === '1' ? '1' : '0';
        let mute = p.mute === '1';
        const $ = s => box.querySelector(s);
        const syncLoopUi = () => {
          const on = loopMode !== '0';
          $('#skLoop').classList.toggle('on', on);
          $('#skLoop').setAttribute('aria-checked', String(on));
          $('#skLoopMode').value = loopMode;
          $('#skLoopMode').disabled = !on;
        };
        syncLoopUi();
        $('#skLoopMode').onchange = () => { loopMode = $('#skLoopMode').value; loop = loopMode !== '0'; syncLoopUi(); };
        $('#skMute').onclick = () => { mute = !mute; $('#skMute').classList.toggle('on', mute); $('#skMute').setAttribute('aria-checked', String(mute)); };
        const syncColor = () => { $('#skColor').disabled = $('#skKey').value !== 'custom'; };
        syncColor();
        $('#skKey').onchange = syncColor;
        for (const [id, out] of [['skTol','skTolVal'],['skSoft','skSoftVal'],['skSpill','skSpillVal'],['skEdge','skEdgeVal'],['skFeather','skFeatherVal']]) {
          $(`#${id}`).oninput = () => { $(`#${out}`).textContent = $(`#${id}`).value; };
        }
        $('#skLoop').onclick = () => {
          loop = !loop;
          if (loop) loopMode = loopMode === '0' ? '1' : loopMode; else loopMode = '0';
          syncLoopUi();
        };
        $('#skApply').onclick = async () => {
          if (!MW.setVideoParams) return MW.toast('检查器尚未就绪', 'warn');
          const patch = {
            key: $('#skKey').value,
            keycolor: $('#skColor').value,
            tolerance: String(Math.round(+$('#skTol').value)),
            softness: String(Math.round(+$('#skSoft').value)),
            spill: String(Math.round(+$('#skSpill').value)),
            edge: String(Math.round(+$('#skEdge').value)),
            feather: String(Math.round(+$('#skFeather').value)),
            loop: loop ? (loopMode === '2' ? '2' : '1') : '0',
            mute: mute ? '1' : '0',
          };
          if (mute) patch.volume = '0';
          close();
          MW.setVideoParams(n, patch);
          const loopLabel = patch.loop === '2' ? '倒退循环' : patch.loop === '1' ? '从头循环' : '';
          MW.toast(patch.key === 'none' ? '已关闭超级键' + (loopLabel ? ' · ' + loopLabel : '') : '超级键已应用 · ' + ({green:'绿幕',blue:'蓝幕',custom:'自定义'}[patch.key] || patch.key), 'ok');
        };
      },
    });
  }

  MW.Dialogs = {
    init, open, close, openNewProject, openRgpj, openEpisodes, openImport, openExport, openProblems, openHistory,
    openSettings, openPortrait, openMedia, openChars, openFxPalette, openAI, openMCP, openProject,
    openConsole, openCmdk, openShortcuts, openTour, openAbout, openWorkshop, openSuperKey, download, copyText,
    /** 收起新手引导（别的模式要抢用屏幕时用；收过一次就不再自动弹） */
    closeTour: () => { const r = $('#tourRoot'); if (r && r.innerHTML) { r.innerHTML = ''; MW.pref('tourDone', '1'); } },
  };
})();