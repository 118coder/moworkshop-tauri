/* Layer: feature (dialogs · export-io)
 * Responsibility: 导出落盘与 10 秒预览录制底层：浏览器/桌面另存为、PR XML 文字轨 PNG 渲染与路径编码、
 *                 导出文件清单保存、WebM/MP4 预览录制（含取消与转码）。不承载导出面板 HTML。
 * Depends on: window.MW（native / api / S / Sound / Stage / toast）；ctx.state 共享录制状态；ctx.exportDone。
 * Exposes: MW.Features.Dialogs.createExportIO(ctx) -> { saveExportFiles, exportStampNow, download, recordWebm }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Dialogs = MW.Features.Dialogs || {};

  function createExportIO(ctx) {
    const MW = ctx.MW;
    const state = ctx.state || {};
    const exportDone = ctx.exportDone || (() => {});
    const $ = MW.$;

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
      state.recording = true;
      state.activeRec = rec;
      state.recordCancelled = false;
      MW.Sound.unlock();MW.Sound.restart();
      rec.start(200);
      MW.S.time = 0; MW.S.playing = true; MW.emit('playing');
      set(5, '录制画面…', '从 00:00 开始录 10 秒，含真实背景、立绘与声音');
      const t0 = performance.now();
      await new Promise((res) => {
        const tick = () => {
          if (state.recordCancelled) { res(); return; }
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
      state.recording = false;
      state.activeRec = null;
      MW.Stage?.setFullRes?.(false);
      if (state.recordCancelled) {
        state.recordCancelled = false;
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

    return { saveExportFiles, exportStampNow, download, recordWebm };
  }

  MW.Features.Dialogs.createExportIO = createExportIO;
})();
