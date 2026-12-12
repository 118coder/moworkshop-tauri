/* 摸工坊 · 弹窗：导入 / 导出 / 问题 / 历史 / 设置 / AI / MCP / 工程 / 引导 */
(function () {
  'use strict';
  const MW = window.MW;
  const { $, $$, esc, clamp, fmtTime } = MW;
  let modal = { root: null, box: null, resolve: null };
  let aiHistory = [];
  let mcpState = { tools: [], selected: null, response: '' };
  let recording = false;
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
  }

  /** 弹窗里现在能聚焦的控件（隐藏的分页、禁用的、没有 tabindex 的不算） */
  function focusables() {
    return Array.from(modal.box.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      .filter((el) => !el.disabled && !el.closest('[hidden]') && el.getClientRects().length);
  }

  /** 官方未保存守卫：打开/切换/新建/删工程前先确认丢弃改动 */
  function confirmDiscard() {
    if (!MW.S.ui || !MW.S.ui.dirty) return true;
    return window.confirm('当前工程还有未保存的改动。\n继续操作会丢失这些改动；取消后可以先保存。\n\n确定继续？');
  }

  function open(opts) {
    const { title, sub, eyebrow, size = '', body = '', footer = '', mount, onClose } = opts;
    // 记住弹窗打开前焦点在哪，关掉后回去；弹窗套弹窗时别把「弹窗里的东西」记成去处
    if (!modal.root.contains(document.activeElement)) modal.prevFocus = document.activeElement;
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
    modal.root.classList.add('open');
    modal.root.setAttribute('aria-hidden', 'false');
    if (mount) mount(modal.box);
    const first = modal.box.querySelector('input, textarea, button.primary');
    if (first) setTimeout(() => first.focus(), 60);
    return modal.box;
  }

  function close() {
    if (!modal.root.classList.contains('open')) return;
    if (recording) return MW.toast('正在录制，完成后再关闭', 'warn');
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

  function download(filename, content, mime = 'text/plain;charset=utf-8') {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  /** 导出/演出完成回调：四步引导已移除，保留空壳以兼容调用点 */
  function exportDone() {}
  function fxDone() {}

  async function applyRgl(newRgl, label = '应用修改') {
    if (!MW.S.doc || newRgl == null || newRgl === MW.S.doc.rgl) return false;
    MW.mark(label);
    const old = MW.S.doc.rgl;
    MW.S.doc.rgl = newRgl;
    MW.S.ui.dirty = true;
    if (old.split('\n').length !== newRgl.split('\n').length) {
      try {
        const r = await MW.api.remap(old, newRgl, MW.S.doc.overrides);
        if (r.overrides) MW.S.doc.overrides = r.overrides;
      } catch (e) {}
    }
    await MW.compileNow();
    return true;
  }
  MW.applyRgl = applyRgl;

  /* ---------------- 打开回声工程 ---------------- */
  function openRgpj() {
    const cur = MW.S.source || {};
    const def = cur.path || 'D:/跑团/无限开拓地带/工程/无限开拓地带 .rgpj';
    const episodes = MW.S.episodes || [];
    open({
      title: '打开回声工坊工程', eyebrow: '兼容 · .rgpj', size: 'wide',
      sub: '直接读取原工程的剧本、媒体定义、角色表与立绘路径；不改动原文件。',
      body: `
        <div class="field"><label>工程文件路径（.rgpj）</label>
          <input class="input mono" id="rgpjPath" value="${esc(def)}" placeholder="D:/.../工程.rgpj" spellcheck="false"></div>
        <div class="form-note">路径由本地服务读取；首次打开时会把工程目录加入只读素材白名单，用于舞台显示图片与播放语音。</div>
        <div class="section-label">剧集<span class="line"></span></div>
        <div class="pill-row" id="rgpjEps">${episodes.length ? episodes.map((e) => `<button class="pill ${cur.episode === e ? 'active' : ''}" data-ep="${esc(e)}">${esc(e)}</button>`).join('') : '<span class="dim">输入路径后点「读取剧集」</span>'}</div>
        <div class="error-banner dlg-error-inline" id="rgpjErr" hidden></div>
        <div class="section-label">会发生什么<span class="line"></span></div>
        <div class="kv-table"><table>
          <tr><td>剧本</td><td>按集转换，保留注释、演出方法、音效与语音时间</td></tr>
          <tr><td>媒体</td><td>保留原参数（位置、缩放、字体、颜色），背景与立绘仍用原文件</td></tr>
          <tr><td>角色</td><td>角色表差分、显示名、语速等列全部保留</td></tr>
          <tr><td>限制</td><td>先支持「读入 + 改稿 + 导出 rgl/srt」，不直接回写 .rgpj</td></tr>
        </table></div>`,
      footer: `<button class="btn small ghost" data-close="1">取消</button>
        <div class="right"><button class="btn ghost" id="rgpjList">读取剧集</button>
        <button class="btn primary" id="rgpjOpen">打开工程</button></div>`,
      mount(box) {
        const pathEl = box.querySelector('#rgpjPath');
        const err = box.querySelector('#rgpjErr');
        const list = async (ep) => {
          if (!confirmDiscard()) return;
          err.hidden = true;
          try {
            const r = await MW.api.rgpjOpen(pathEl.value.trim(), ep || null);
            MW.S.doc = r.doc;
            MW.S.summary = r.summary;
            MW.S.diags = r.diagnostics || { errors: [], warnings: [] };
            MW.S.episodes = r.episodes || [];
            MW.S.source = { kind: 'rgpj', path: r.sourcePath, episode: r.episode, episodes: r.episodes };
            MW.S.selection.line = 0;
            MW.S.time = 0;
            MW.S.undo.length = 0; MW.S.redo.length = 0;
            MW.Stage.prepare();
            await MW.compileNow();
            MW.emit('doc'); MW.emit('mode');
            close();
            MW.toast(`已打开「${r.doc.meta.name}」`);
          } catch (e) {
            err.hidden = false;
            err.innerHTML = `<svg><use href="#i-warning"/></svg><span>${esc(e.message)}</span>`;
          }
        };
        box.querySelector('#rgpjList').onclick = async () => {
          err.hidden = true;
          try {
            const r = await MW.api.rgpjOpen(pathEl.value.trim(), null);
            MW.S.episodes = r.episodes || [];
            box.querySelector('#rgpjEps').innerHTML = MW.S.episodes.map((e) => `<button class="pill ${r.episode === e ? 'active' : ''}" data-ep="${esc(e)}">${esc(e)}</button>`).join('');
            bindEps();
            MW.toast(`找到 ${MW.S.episodes.length} 集`);
          } catch (e) { err.hidden = false; err.innerHTML = `<svg><use href="#i-warning"/></svg><span>${esc(e.message)}</span>`; }
        };
        box.querySelector('#rgpjOpen').onclick = () => list(null);
        function bindEps() {
          box.querySelectorAll('#rgpjEps [data-ep]').forEach((b) => b.onclick = () => list(b.dataset.ep));
        }
        bindEps();
      },
    });
  }

  function openEpisodes() {
    const eps = MW.S.episodes || [];
    if (!eps.length) return openRgpj();
    open({
      title: '切换剧集', size: 'narrow', eyebrow: '回声工坊工程',
      body: `<div class="project-list">${eps.map((e) => `<div class="project-row" data-ep="${esc(e)}">
        <div class="pr-cover"></div><div><div class="pr-name">${esc(e)} ${MW.S.source && MW.S.source.episode === e ? '<span class="badge soft">当前</span>' : ''}</div>
        <div class="pr-meta">同一工程 · 切换后重新编译</div></div><button class="btn small ghost pr-open">打开</button></div>`).join('')}</div>`,
      mount(box) {
        box.querySelectorAll('[data-ep]').forEach((row) => row.onclick = async () => {
          try {
            const r = await MW.api.rgpjOpen(MW.S.source.path, row.dataset.ep);
            MW.S.doc = r.doc; MW.S.summary = r.summary; MW.S.diags = r.diagnostics || MW.S.diags;
            MW.S.source.episode = r.episode; MW.S.episodes = r.episodes;
            MW.S.selection.line = 0; MW.S.time = 0;
            await MW.compileNow(); MW.emit('doc');
            close(); MW.toast(`已切到 ${r.episode}`);
          } catch (e) { MW.toast(e.message, 'err'); }
        });
      },
    });
  }

  /* ---------------- 导入 ---------------- */
  function openImport() {
    open({
      title: '导入素材与剧本', eyebrow: 'Import', size: 'wide',
      sub: '回声工坊三件套、聊天日志，或直接打开 .rgpj 工程。',
      body: `<div class="import-source">
        <button class="choice-card active" data-src="echo"><div class="ci"><svg><use href="#i-import"/></svg></div><div class="cn">回声工坊三件套</div><div class="cd">剧本 .rgl + 媒体定义 + 角色表</div></button>
        <button class="choice-card" data-src="log"><div class="ci"><svg><use href="#i-note"/></svg></div><div class="cn">聊天日志</div><div class="cd">QQ / 海豹骰 → 台词</div></button>
        <button class="choice-card" data-src="rgpj"><div class="ci"><svg><use href="#i-folder"/></svg></div><div class="cn">.rgpj 工程</div><div class="cd">直接打开完整工程</div></button>
      </div>
      <div class="import-pane active" data-pane="echo">
        <div class="form-grid">
          <div class="field"><label>剧本 .rgl</label><textarea class="textarea mono" id="impRgl" placeholder="粘贴剧本，或拖文件进来" style="min-height:110px"></textarea></div>
          <div class="field"><label>媒体定义 .txt</label><textarea class="textarea mono" id="impMedia" placeholder="粘贴媒体定义（可留空）" style="min-height:110px"></textarea></div>
          <div class="field"><label>角色表 .tsv <button class="btn tiny ghost" id="impXlsxBtn" style="float:right" title="从 Excel .xlsx 读取角色表">导入 xlsx</button></label><textarea class="textarea mono" id="impChars" placeholder="粘贴角色表，或点右上「导入 xlsx」（可留空）" style="min-height:110px"></textarea><input type="file" id="impXlsxFile" accept=".xlsx" hidden></div>
          <div class="field"><label>应用方式</label><div class="merge-opt"><button class="chip active" data-merge="replace">替换当前</button><button class="chip" data-merge="append">合并</button></div>
            <div class="form-note">合并时媒体与角色按名字去重，剧本追加到末尾。</div></div>
        </div>
        <div class="dropzone" id="impDrop"><svg><use href="#i-upload"/></svg>把 .rgl / .txt / .tsv 拖到这里，自动分栏（.xlsx 请用角色表旁的按钮）</div>
        <div class="preview-box"><div class="ph"><span>解析预览</span><span id="impStat">等待输入</span></div><pre id="impPre">粘贴或拖入文件后，这里会显示行数、角色数与问题。</pre></div>
        <div class="modal-foot dlg-foot-flush"><button class="btn ghost" id="impCheck">先检查</button><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="impApply">应用</button></div></div>
      </div>
      <div class="import-pane" data-pane="log">
        <div class="field"><label>聊天记录</label><textarea class="textarea mono" id="logText" placeholder="把 QQ 导出、QQ 频道、复制文本或海豹骰日志粘进来" style="min-height:160px"></textarea></div>
        <div class="field" style="margin-top:8px"><label>格式</label><select class="select" id="logFmt"><option value="auto">自动识别</option><option value="qqexport">QQ 导出</option><option value="qqchannel">QQ 频道</option><option value="qqcopy">QQ 复制</option><option value="sealdice">海豹骰</option><option value="plain">纯文本</option></select></div>
        <div class="preview-box"><div class="ph"><span>转成台词</span><span id="logStat">等待输入</span></div><pre id="logPre">识别后显示发言人数与转换结果。</pre></div>
        <div class="modal-foot dlg-foot-flush"><button class="btn ghost" id="logCheck">识别</button><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="logApply">应用</button></div></div>
      </div>
      <div class="import-pane dlg-import-pane-center" data-pane="rgpj">
        <div class="ci dlg-import-icon"><svg><use href="#i-folder"/></svg></div>
        <div class="dlg-import-desc">直接读取完整工程，保留媒体、角色、剧集</div>
        <button class="btn primary" id="impOpenRgpj" style="margin-top:14px">打开 .rgpj 工程</button>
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
          const r = new FileReader();
          r.onload = () => {
            const ext = f.name.split('.').pop().toLowerCase();
            if (ext === 'rgl') box.querySelector('#impRgl').value = r.result;
            else if (ext === 'tsv' || ext === 'csv') box.querySelector('#impChars').value = r.result;
            else if (ext === 'xlsx') { MW.toast('请用角色表旁的「导入 xlsx」按钮读取 Excel', 'warn'); return; }
            else box.querySelector('#impMedia').value = r.result;
            check();
          };
          r.readAsText(f, 'utf-8');
        };
        // xlsx 角色表：读成 base64 交给服务端解析成九列 TSV
        const xlsxFile = box.querySelector('#impXlsxFile');
        box.querySelector('#impXlsxBtn').onclick = () => xlsxFile.click();
        xlsxFile.onchange = async () => {
          const f = xlsxFile.files && xlsxFile.files[0];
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
        };
        const drop = box.querySelector('#impDrop');
        drop.onclick = () => {
          const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
          inp.accept = '.rgl,.txt,.tsv,.csv';
          inp.onchange = () => [...inp.files].forEach(fileTo);
          inp.click();
        };
        drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('drag'); };
        drop.ondragleave = () => drop.classList.remove('drag');
        drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('drag'); [...e.dataTransfer.files].forEach(fileTo); };

        async function check() {
          const rgl = box.querySelector('#impRgl').value, media = box.querySelector('#impMedia').value, chars = box.querySelector('#impChars').value;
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
          const rgl = box.querySelector('#impRgl').value;
          if (!rgl.trim()) return MW.toast('至少要有剧本', 'warn');
          const media = box.querySelector('#impMedia').value, chars = box.querySelector('#impChars').value;
          // 回声工坊剧本里被标成「# [摸工坊扩展] …」的行先还原成真正的演出指令，再写进工程
          let useRgl = rgl, restored = 0;
          try {
            const rr = await MW.api.importEcho({ rgl, media: '', chars: '' });
            if (rr && typeof rr.rgl === 'string') useRgl = rr.rgl;
            restored = Number(rr && rr.restored) || 0;
          } catch (e) { /* 还原失败就按原文导入，诊断会指出来 */ }
          MW.mark('导入剧本');
          if (merge === 'replace') {
            MW.S.doc.rgl = useRgl;
            if (media.trim()) MW.S.doc.media = media;
            if (chars.trim()) MW.S.doc.chars = chars;
          } else {
            const old = MW.S.doc.rgl.trimEnd();
            MW.S.doc.rgl = old + '\n' + useRgl;
            if (media.trim()) MW.S.doc.media = mergeText(MW.S.doc.media, media, /^([^\s=]+)\s*=/);
            if (chars.trim()) MW.S.doc.chars = mergeText(MW.S.doc.chars, chars, null);
          }
          MW.S.ui.dirty = true;
          close();
          await MW.compileNow();
          MW.emit('doc');
          MW.toast(restored ? `已导入 · 自动还原了 ${restored} 行摸工坊扩展指令` : '已导入', 'ok', restored ? 3000 : 2600);
        };
        box.querySelector('#logCheck').onclick = async () => {
          const text = box.querySelector('#logText').value;
          if (!text.trim()) return;
          try {
            const r = await MW.api.importLog(text, box.querySelector('#logFmt').value);
            box.querySelector('#logStat').textContent = `${r.lines} 条 · ${r.speakers.length} 人`;
            box.querySelector('#logPre').textContent = `说话人：${r.speakers.join('、')}\n\n${r.rgl.slice(0, 600)}${r.rgl.length > 600 ? '\n…' : ''}`;
            box.dataset.logDoc = JSON.stringify(r);
          } catch (e) { box.querySelector('#logPre').textContent = e.message; }
        };
        box.querySelector('#logApply').onclick = async () => {
          if (!box.dataset.logDoc) return MW.toast('先点「识别」', 'warn');
          const r = JSON.parse(box.dataset.logDoc);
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
  function openExport() {
    const formats = [
      { id: 'rgl', name: '剧本（普通）', desc: '保留全部摸工坊扩展指令，留给自己和以后的编辑用', ext: '.rgl', icon: 'code' },
      { id: 'rgl-echo', name: '剧本（回声工坊）', desc: '回声工坊不认的语法标成注释；拿回摸工坊重新导入会自动还原', ext: '.rgl', icon: 'code' },
      { id: 'video', name: '视频', desc: 'ffmpeg 出真正 MP4（H.264 + AAC，含声音），或 WebM / 渲染清单', ext: 'mp4 / webm', icon: 'film' },
      { id: 'srt', name: '字幕 SRT', desc: '按句时间码，可再压进视频', ext: '.srt', icon: 'subtitles' },
      { id: 'rgpj', name: '回声工坊工程', desc: '写回原 .rgpj（先备份）；无原文件时导出新工程', ext: '.rgpj', icon: 'save' },
      { id: 'json', name: '摸工坊工程', desc: '完整工程 + 时间轴，便于归档', ext: '.mow.json', icon: 'save' },
      { id: 'manifest', name: '渲染清单', desc: '给 ffmpeg / 自研渲染器的 JSON', ext: '.manifest.json', icon: 'layers' },
      { id: 'csv', name: '台词表 CSV', desc: '给剪辑与配音用的对白表', ext: '.csv', icon: 'note' },
      { id: 'pack', name: '工程打包（含素材）', desc: '工程 + 全部用到的素材，按类型归类成 zip', ext: '.zip', icon: 'folder' },
    ];
    open({
      title: '导出', eyebrow: 'Export', size: 'wide',
      sub: '分辨率、帧率跟随工程；视频导出用浏览器录制 10 秒画面+声音，再由内置 ffmpeg 转成真正 MP4。完整长片请用渲染清单。',
      body: `<div class="export-grid">${formats.map((f, i) => `<button class="export-card ${i === 0 ? 'active' : ''}" data-fmt="${f.id}">
        <div class="en"><svg><use href="#i-${f.icon}"/></svg>${f.name}</div><div class="ed">${f.desc}</div><div class="eb">${f.ext}</div></button>`).join('')}</div>
        <div id="expOptions" style="margin-top:12px">
          <div class="form-grid">
            <div class="field"><label>分辨率</label>
              <div class="val mono">${(MW.S.doc.config && MW.S.doc.config.width) || 1920} × ${(MW.S.doc.config && MW.S.doc.config.height) || 1080}（跟随工程）</div></div>
            <div class="field"><label>帧率</label>
              <div class="val mono">${(MW.S.tl ? MW.S.tl.fps : (MW.S.doc.config && MW.S.doc.config.frameRate) || 30)} fps（跟随工程）</div></div>
          </div>
          <div class="form-note">跟随工程设置，可在设置里改</div>
          <div class="form-note">两种剧本格式：普通剧本保留全部扩展指令；回声工坊剧本把对方不认的语法标成注释，拿回来导入会自动还原。</div>
        </div>
        <div class="export-note"><svg><use href="#i-help"/></svg><span id="expNote">视频：选「导出 MP4」会用 ffmpeg 转成 H.264 + AAC 真 MP4（含声音）；长片请走渲染清单。</span></div>
        <div class="progress-wrap" id="expProgress" hidden>
          <div class="progress-top"><span id="expStep">准备中</span><span class="pct" id="expPct">0%</span></div>
          <div class="progress-bar"><i id="expBar"></i></div>
          <div class="progress-log" id="expLog"></div>
          <div style="margin-top:8px" id="expCancelWrap" hidden><button class="btn small ghost" id="expCancel">取消录制</button></div>
        </div>`,
      footer: `<span class="tiny" id="expSummary">${MW.S.summary ? MW.S.summary.stats.dialogueCount + ' 句 · ' + MW.fmtTime(MW.S.summary.stats.totalFrames, MW.S.tl ? MW.S.tl.fps : 30) : ''}</span>
        <div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="expRun"><svg><use href="#i-export"/></svg>开始导出</button></div>`,
      mount(box) {
        let fmt = 'rgl';
        const compat = false;
        box.querySelectorAll('[data-fmt]').forEach((b) => b.onclick = () => {
          fmt = b.dataset.fmt;
          box.querySelectorAll('[data-fmt]').forEach((x) => x.classList.toggle('active', x === b));
          box.querySelector('#expNote').textContent = fmt === 'video'
            ? '视频：选「导出 MP4」会用 ffmpeg 转成 H.264 + AAC 真 MP4（含声音）；长片请走渲染清单。'
            : fmt === 'rgl' ? '普通剧本：原样保留全部摸工坊扩展指令，重新导入就是现在这个样子。'
              : fmt === 'rgl-echo' ? '回声工坊剧本：对方不认的语法会写成「# [摸工坊扩展] 原行」，拿回摸工坊导入会自动还原。'
                : '文本导出由 Rust 内核生成，和界面看到的时间轴完全同源。';
        });
        const cancelWrap = box.querySelector('#expCancelWrap');
        const cancelBtn = box.querySelector('#expCancel');
        if (cancelBtn) cancelBtn.onclick = () => {
          recordCancelled = true;
          recording = false;
          try { if (activeRec && activeRec.state !== 'inactive') activeRec.stop(); } catch (e) {}
        };
        box.querySelector('#expRun').onclick = async () => {
          const btn = box.querySelector('#expRun');
          if (!btn || btn.disabled) return;   // 防连点：一次导出只跑一遍
          btn.disabled = true;
          const prog = box.querySelector('#expProgress');
          prog.hidden = false;
          const bar = box.querySelector('#expBar'), pct = box.querySelector('#expPct'), step = box.querySelector('#expStep'), log = box.querySelector('#expLog');
          const set = (p, s, line) => { bar.style.width = p + '%'; pct.textContent = Math.round(p) + '%'; if (s) step.textContent = s; if (line) log.textContent += line + '\n'; };
          try {
            if (fmt === 'video') {
              const choice = await askVideoMode();
              if (!choice) { set(0, '已取消'); prog.hidden = true; return; }
              if (cancelWrap) cancelWrap.hidden = false;
              if (choice === 'manifest') {
                set(20, '生成渲染清单');
                try {
                  const r = await MW.api.exportDoc(MW.S.doc, 'manifest', compat);
                  set(100, '完成');
                  download(r.filename, r.content, r.mime);
                  exportDone();
                  MW.toast('渲染清单已下载');
                } catch (e) { set(100, '失败'); log.textContent = e.message; }
              } else if (choice === 'mp4') {
                await recordWebm(10, set, box, true);
              } else if (choice === 'record') {
                await recordWebm(10, set, box, false);
              }
              return;
            }
            if (fmt === 'rgpj') {
              set(30, '整理工程结构');
              try {
                const r = await MW.api.rgpjSave(MW.S.doc, (MW.S.source && MW.S.source.episode) || '');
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
                  download(r.filename, r.content, r.mime);
                  set(100, '已导出新工程');
                  exportDone();
                  MW.toast('当前工程没有原 .rgpj，已导出为 ' + r.filename, 'ok', 3000);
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
                if (r.downloadUrl) {
                  const a = document.createElement('a');
                  a.href = r.downloadUrl; a.download = r.name;
                  document.body.appendChild(a); a.click(); a.remove();
                }
                set(100, '完成', '已保存：' + r.path + (r.skipped && r.skipped.length ? `（${r.skipped.length} 个素材缺失已跳过）` : ''));
                exportDone();
                MW.toast(`工程已打包：${r.files} 个素材`, 'ok', 2600);
              } catch (e) {
                set(100, '打包失败', e.message);
                MW.toast('打包失败：' + e.message, 'err');
              }
              return;
            }
            set(12, '编译工程', '正在核对时间轴…');
            try {
              const format = fmt === 'rgl-echo' ? 'rgl-echo' : fmt;
              const r = await MW.api.exportDoc(MW.S.doc, format, compat);
              set(70, '生成文件', `${r.filename} · ${(r.bytes / 1024).toFixed(1)} KB`);
              download(r.filename, r.content, r.mime);
              set(100, '完成');
              exportDone();
              const extra = fmt === 'rgl-echo' && r.commented ? ` · ${r.commented} 行扩展语法已标成注释，重新导入会自动还原` : '';
              MW.toast('导出完成' + extra, 'ok', 3000);
            } catch (e) { set(100, '失败'); log.textContent = e.message; MW.toast(e.message, 'err'); }
          } finally {
            if (cancelWrap) cancelWrap.hidden = true;
            btn.disabled = false;
          }
        };
      },
    });

    // 视频导出方式：独立浮层提问，不覆盖导出弹窗本身（进度还要在原弹窗里显示）
    // 关闭/Esc/点遮罩都 resolve(null)，调用方拿到 null 就中止，绝不悬挂
    function askVideoMode() {
      return new Promise((resolve) => {
        const wrap = document.createElement('div');
        wrap.className = 'modal-root open';
        wrap.setAttribute('aria-hidden', 'false');
        wrap.style.zIndex = '260';
        wrap.innerHTML = `
          <div class="modal-scrim" data-vclose="1"></div>
          <div class="modal narrow" role="dialog" aria-modal="true" aria-label="视频导出方式">
            <div class="modal-head">
              <div class="mh-body"><div class="eyebrow">Video</div><div class="modal-title">视频导出方式</div></div>
              <button class="modal-close" data-vclose="1" aria-label="取消"><svg><use href="#i-close"/></svg></button>
            </div>
            <div class="modal-body">
              <div class="choice-grid" style="grid-template-columns:1fr">
                <button class="choice-card active" data-v="mp4"><div class="ci"><svg><use href="#i-film"/></svg></div><div class="cn">导出 MP4（推荐）</div><div class="cd">录 10 秒 → ffmpeg 转 H.264 + AAC，真正 MP4，含 BGM / 语音 / 音效</div></button>
                <button class="choice-card" data-v="record"><div class="ci"><svg><use href="#i-film"/></svg></div><div class="cn">录 10 秒 WebM</div><div class="cd">浏览器原始录制，速度快，便于快速预览</div></button>
                <button class="choice-card" data-v="manifest"><div class="ci"><svg><use href="#i-layers"/></svg></div><div class="cn">渲染清单</div><div class="cd">JSON + ffmpeg 命令，给外部渲染器用</div></button>
              </div>
            </div>
            <div class="modal-foot"><span class="tiny">选一种方式；取消不会动工程</span>
              <div class="right"><button class="btn ghost" data-vclose="1">取消</button></div></div>
          </div>`;
        let settled = false;
        const finish = (v) => {
          if (settled) return;
          settled = true;
          document.removeEventListener('keydown', onEsc, true);
          wrap.remove();
          resolve(v);
        };
        const onEsc = (e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        };
        wrap.addEventListener('click', (e) => {
          if (!(e.target instanceof Element)) return;
          const pick = e.target.closest('[data-v]');
          if (pick) { e.preventDefault(); finish(pick.dataset.v); return; }
          if (e.target.closest('[data-vclose]')) finish(null);
        });
        document.addEventListener('keydown', onEsc, true);
        document.body.appendChild(wrap);
      });
    }
  }

  async function recordWebm(seconds, set, box, toMp4 = false) {
    const canvas = $('#stageCanvas');
    if (!canvas.captureStream || !window.MediaRecorder) return MW.toast('这个浏览器不支持录制', 'err');
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
    // 画面轨 + 声音轨（BGM/语音/音效经 Web Audio 混合）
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
    MW.S.time = 0; MW.S.playing = true; MW.emit('playing');
    MW.Sound.unlock();
    MW.Sound.setPlaying(true);
    MW.Sound.restart();
    rec.start(200);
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
        download(name, mp4Blob);
        exportDone();
        set(100, '完成', `MP4 已生成 · ${(out.length / 1024 / 1024).toFixed(1)} MB（H.264 + AAC）`);
        MW.toast('MP4 已导出（含声音）');
      } catch (e) {
        set(100, '转码失败，已保留 WebM', e.message);
        download(`moworkshop-preview-${seconds}s.webm`, blob);
        exportDone();
        MW.toast('MP4 转码失败，已下载 WebM：' + e.message, 'err');
      }
      return;
    }

    download(`moworkshop-preview-${seconds}s.webm`, blob);
    exportDone();
    set(100, '录制完成', `文件 ${(blob.size / 1024 / 1024).toFixed(1)} MB，已下载`);
    MW.toast('10 秒预览已录制');
  }

  /* ---------------- 问题 ---------------- */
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
      footer: `<span class="tiny">修完会自动重新编译</span><div class="right"><button class="btn ghost" id="probRecompile">重新编译</button><button class="btn primary" data-close="1">知道了</button></div>`,
      mount(box) {
        box.querySelectorAll('[data-jump]').forEach((b) => b.onclick = () => {
          const line = Number(b.dataset.jump);
          close(); MW.selectLine(line, { seek: true }); MW.Editor.scrollToLine(line);
        });
        box.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { const line = Number(b.dataset.del); if (line) { MW.deleteLine(line); setTimeout(openProblems, 350); } });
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
          MW.S.undo.length = idx;
          MW.S.doc = snap.doc;
          MW.S.selection.line = snap.sel || 0;
          MW.S.time = snap.time || 0;
          MW.S.redo.length = 0;
          close();
          await MW.compileNow(); MW.emit('doc');
          MW.toast('已回到：' + snap.label);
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

  function openSettings(focusPane) {
    const themePref = window.MW.Skin ? MW.Skin.preference() : 'auto';
    let unsubSkin = null;     // 订阅「皮肤被别处切换」的通知，弹窗关掉时取消
    open({
      title: '设置', eyebrow: 'Preferences', size: 'wide', noPad: true,
      onClose() { if (unsubSkin) { unsubSkin(); unsubSkin = null; } },
      body: `<div style="display:flex;min-height:420px">
        <div class="settings-nav">
          <button class="active" data-pane="general"><svg><use href="#i-settings"/></svg>通用</button>
          <button data-pane="appearance"><svg><use href="#i-eye"/></svg>外观</button>
          <button data-pane="play"><svg><use href="#i-play"/></svg>播放</button>
          <button data-pane="ai"><svg><use href="#i-sparkle"/></svg>AI 接口</button>
          <button data-pane="engine"><svg><use href="#i-terminal"/></svg>内核</button>
          <button data-pane="about"><svg><use href="#i-help"/></svg>关于</button>
        </div>
        <div class="settings-panes">
          <div class="settings-pane active" data-pane="general">
            <div class="setting-line"><div class="sl"><div class="t">自动保存</div><div class="d">改动后 1.6 秒写入 projects 目录</div></div><div class="sc"><div class="toggle ${localStorage.getItem('mw.autosave') !== 'off' ? 'on' : ''}" data-set="autosave"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">工程名</div><div class="d">同时用于导出文件名</div></div><div class="sc"><input class="input" id="setName" value="${esc(MW.S.doc.meta.name)}"></div></div>
            <div class="setting-line"><div class="sl"><div class="t">界面语言</div><div class="d">当前只有简体中文</div></div><div class="sc"><select class="select"><option>简体中文</option></select></div></div>
          </div>
          <div class="settings-pane" data-pane="appearance">
            <div class="setting-line"><div class="sl"><div class="t">明暗</div><div class="d">「跟随系统」会随 Windows 的浅色 / 深色模式自动切换</div></div>
              <div class="sc"><div class="seg" id="setTheme">
                <button data-v="light"${themePref === 'light' ? ' class="active"' : ''}>亮色</button>
                <button data-v="dark"${themePref === 'dark' ? ' class="active"' : ''}>暗色</button>
                <button data-v="auto"${themePref === 'auto' ? ' class="active"' : ''}>跟随系统</button>
              </div></div></div>
            <div class="skin-grid">${skinCardsHTML()}</div>
            <div class="form-note">换皮肤只改界面外观，不动工程和剧本，选择会自动记住。想做一套自己的皮肤，见 tools/ui_skin/换肤手册.md。</div>
          </div>
          <div class="settings-pane" data-pane="play">
            <div class="setting-line"><div class="sl"><div class="t">默认音量</div><div class="d">BGM、语音与音效的总音量</div></div><div class="sc"><input type="range" id="setVol" min="0" max="1" step="0.05" value="${MW.S.volume}"></div></div>
            <div class="setting-line"><div class="sl"><div class="t">对白语音朗读（TTS）</div><div class="d">播放台词时用系统语音读出；有配音素材时优先用配音。需浏览器支持中文语音</div></div><div class="sc"><div class="toggle ${MW.S.tts ? 'on' : ''}" data-set="tts"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">循环播放</div><div class="d">到片尾后从头再来</div></div><div class="sc"><div class="toggle ${MW.S.loop ? 'on' : ''}" data-set="loop"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">字幕烧录</div><div class="d">默认把台词烧进画面底部</div></div><div class="sc"><div class="toggle ${MW.S.view.subtitles ? 'on' : ''}" data-set="subtitles"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">时间轴吸附</div><div class="d">剪辑时对齐片头、片尾与其他片段</div></div><div class="sc"><div class="toggle ${MW.S.ui.snap ? 'on' : ''}" data-set="snap"></div></div></div>
          </div>
          <div class="settings-pane" data-pane="ai">
            <div class="setting-line"><div class="sl"><div class="t">接口地址（Base URL）</div><div class="d">OpenAI 兼容端点，例如 https://api.openai.com/v1 或自建代理</div></div>
              <div class="sc"><input class="input" id="aiBase" style="width:260px" placeholder="https://api.openai.com/v1" value="${esc((window.MWAIRemote && MWAIRemote.get().baseUrl) || 'https://api.openai.com/v1')}"></div></div>
            <div class="setting-line"><div class="sl"><div class="t">模型</div><div class="d">例如 gpt-4o-mini / deepseek-chat / qwen-plus</div></div>
              <div class="sc"><input class="input" id="aiModel" style="width:200px" value="${esc((window.MWAIRemote && MWAIRemote.get().model) || 'gpt-4o-mini')}"></div></div>
            <div class="setting-line"><div class="sl"><div class="t">API Key</div><div class="d">只保存在本机浏览器存储，不会上传到摸工坊服务器</div></div>
              <div class="sc"><input class="input" id="aiKey" type="password" style="width:260px" placeholder="sk-..." value="${esc((window.MWAIRemote && MWAIRemote.get().apiKey) || '')}"></div></div>
            <div class="setting-line"><div class="sl"><div class="t">验证</div><div class="d">保存后可用「测试连接」确认接口可用</div></div>
              <div class="sc" style="display:flex;gap:8px;align-items:center"><button class="btn small ghost" id="aiTest">测试连接</button><span class="form-note" id="aiTestOut"></span></div></div>
            <div class="form-note" style="margin-top:10px">AI 只会返回「插入哪一行、插什么」，由你点「应用」才写入剧本；不满意可 Ctrl+Z 撤销。未配置或调用失败时自动使用离线规则。</div>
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
            <div class="form-note">AI 助手通过同一套工具改剧本；所有改动都会走编译与撤销。</div>
          </div>
          <div class="settings-pane" data-pane="about">
            <div class="welcome-hero" style="padding:6px 0 0"><div class="mark"><svg><use href="#i-logo"/></svg></div>
              <h2>摸工坊</h2><p>跑团 Replay 工作台 · 0.3.0<br>Rust 内核 · 三档模式 · 兼容回声工坊 .rgl / .rgpj</p></div>
            <div class="form-note" style="text-align:center;margin-top:14px">剧本是唯一事实来源；界面只做覆盖层。<br>你的原工程永远不会被改写。</div>
          </div>
        </div>
      </div>`,
      footer: `<span class="tiny">改动即时生效</span><div class="right"><button class="btn primary" data-close="1">完成</button></div>`,
      mount(box) {
        box.querySelectorAll('.settings-nav button').forEach((b) => b.onclick = () => {
          box.querySelectorAll('.settings-nav button').forEach((x) => x.classList.toggle('active', x === b));
          box.querySelectorAll('.settings-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === b.dataset.pane));
        });
        box.querySelectorAll('[data-set]').forEach((t) => t.onclick = () => {
          const k = t.dataset.set;
          if (k === 'autosave') { const off = localStorage.getItem('mw.autosave') === 'off'; MW.pref('autosave', off ? 'on' : 'off'); t.classList.toggle('on', off); }
          else if (k === 'loop') { MW.S.loop = !MW.S.loop; MW.pref('loop', MW.S.loop ? '1' : '0'); t.classList.toggle('on', MW.S.loop); }
          else if (k === 'tts') { MW.S.tts = !MW.S.tts; MW.pref('tts', MW.S.tts ? '1' : '0'); t.classList.toggle('on', MW.S.tts); if (!MW.S.tts && MW.StageSound) MW.StageSound.cancelSpeak(); MW.toast(MW.S.tts ? '已开启对白朗读' : '已关闭对白朗读'); }
          else if (k === 'subtitles') { MW.S.view.subtitles = !MW.S.view.subtitles; t.classList.toggle('on', MW.S.view.subtitles); MW.emit('view'); }
          else if (k === 'snap') { MW.S.ui.snap = !MW.S.ui.snap; MW.pref('snap', MW.S.ui.snap ? 'on' : 'off'); t.classList.toggle('on', MW.S.ui.snap); }
        });
        box.querySelector('#setVol').oninput = (e) => {
          MW.S.volume = Number(e.target.value);
          MW.Sound.setVolume(MW.S.volume);
          MW.pref('volume', MW.S.volume);
        };
        box.querySelector('#setName').onchange = (e) => {
          MW.S.doc.meta.name = e.target.value || '未命名工程';
          MW.S.ui.dirty = true;
          $('#projectName').textContent = MW.S.doc.meta.name;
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
          if (!window.MWAIRemote) return;
          const cfg = {
            baseUrl: box.querySelector('#aiBase').value.trim(),
            model: box.querySelector('#aiModel').value.trim(),
            apiKey: box.querySelector('#aiKey').value.trim(),
          };
          MWAIRemote.save(cfg);
          return cfg;
        };
        ['#aiBase', '#aiModel', '#aiKey'].forEach((sel) => {
          const el = box.querySelector(sel);
          if (el) el.onchange = aiSave;
        });
        const aiTest = box.querySelector('#aiTest');
        if (aiTest) aiTest.onclick = async () => {
          aiSave();
          const out = box.querySelector('#aiTestOut');
          if (!MWAIRemote.enabled()) { out.textContent = '请先填好地址、模型与 Key'; return; }
          out.textContent = '测试中…';
          try {
            const reply = await MWAIRemote.test();
            out.textContent = '连接成功：' + String(reply).slice(0, 40);
            MW.toast('AI 接口可用', 'ok', 1600);
          } catch (e) {
            out.textContent = '失败：' + e.message.slice(0, 120);
            MW.toast('AI 接口测试失败', 'err');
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
          ${key ? `<img src="${esc(MW.assetURL(key))}" alt="">` : '<div class="dlg-portrait-empty">无图</div>'}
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
            inp.onchange = () => {
              const f = inp.files[0]; if (!f) return;
              const url = URL.createObjectURL(f);
              if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
              MW.S.doc.portraits[name][sub] = url;
              MW.S.ui.dirty = true;
              MW.compileNow();
              MW.toast('已用本地图片（仅本次会话）');
              cell.classList.add('selected');
              cell.innerHTML = `<img src="${url}" alt=""><div class="pn">${esc(sub)}</div>`;
            };
            inp.click();
          }
        });
      },
    });
  }

  /* ---------------- 媒体 / 角色表 ---------------- */
  function openMedia() {
    open({
      title: '媒体定义', eyebrow: 'MediaDef', size: 'wide',
      sub: '回声工坊的 MediaDef 格式。改完点保存会重新编译。',
      body: `<textarea class="textarea mono dlg-doc-textarea" id="mediaText" spellcheck="false">${esc(MW.S.doc.media)}</textarea>`,
      footer: `<span class="tiny">${(MW.S.summary && Object.keys(MW.S.summary.mediaAssets || {}).length) || 0} 个资源</span><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="mediaSave">保存并编译</button></div>`,
      mount(box) { box.querySelector('#mediaSave').onclick = async () => { MW.mark('改媒体定义'); MW.S.doc.media = box.querySelector('#mediaText').value; MW.S.ui.dirty = true; close(); await MW.compileNow(); MW.toast('媒体定义已更新'); }; },
    });
  }

  function openChars() {
    open({
      title: '角色表', eyebrow: 'CharTable', size: 'wide',
      sub: 'Tab 分隔。列可自定义；Animation / Bubble 填媒体名。',
      body: `<textarea class="textarea mono dlg-doc-textarea" id="charsText" spellcheck="false">${esc(MW.S.doc.chars)}</textarea>`,
      footer: `<span class="tiny">SpeechRate 为 0 时使用全局语速</span><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="charsSave">保存并编译</button></div>`,
      mount(box) { box.querySelector('#charsSave').onclick = async () => { MW.mark('改角色表'); MW.S.doc.chars = box.querySelector('#charsText').value; MW.S.ui.dirty = true; close(); await MW.compileNow(); MW.toast('角色表已更新'); }; },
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
        <div class="fx-stack" id="fxList">${fxs.map((f, i) => `<div class="fx-item"><span class="fx-ico"><svg><use href="#i-wand"/></svg></span><span class="fx-name">${esc(f.kind)}</span><span class="fx-amt">${f.amount}</span><button class="icon-btn" data-del-fx="${i}"><svg><use href="#i-close"/></svg></button></div>`).join('') || '<div class="dim dlg-dim">本句还没有叠加效果</div>'}</div>`,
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
  function openAI() {
    if (!aiHistory.length) aiHistory = [{ role: 'bot', text: '我是摸工坊的助手。可以帮你加天气、推镜头、震屏、改语速、插旁白、开新章节或检查问题。\n\n所有改动会先给你看补丁，点「应用」才写入。' }];
    open({
      title: 'AI 助手', eyebrow: 'Assistant', size: 'wide', noPad: true,
      body: `<div class="ai-wrap">
        <div class="ai-top"><div class="ai-orb"><svg><use href="#i-sparkle"/></svg></div><div><div class="who">摸工坊 · 编剧助理</div><div class="st">${window.MWAIRemote && MWAIRemote.enabled() ? '在线模型 · ' + esc(MWAIRemote.get().model) : '离线规则模式 · 通过 /api/assistant'}</div></div>
          <button class="btn small ghost" data-ai-setup style="margin-left:auto">接口</button>
          <span class="badge soft">可撤销</span></div>
        <div class="ai-chat" id="aiChat">${renderAIMessages()}</div>
        <div class="ai-sugg">${['这里加暴雨', '镜头推近', '把语速改慢', '检查有没有问题', '开一个新章节'].map((s) => `<button data-ask="${s}">${s}</button>`).join('')}</div>
        <div class="ai-input"><input class="input" id="aiInput" placeholder="用一句话说你想怎么改…" autocomplete="off"><button class="send" id="aiSend"><svg><use href="#i-send"/></svg></button></div>
      </div>`,
      mount(box) {
        const chat = box.querySelector('#aiChat');
        const scroll = () => { chat.scrollTop = chat.scrollHeight; };
        scroll();
        const send = async (text) => {
          text = (text || box.querySelector('#aiInput').value).trim();
          if (!text) return;
          box.querySelector('#aiInput').value = '';
          aiHistory.push({ role: 'user', text });
          chat.innerHTML = renderAIMessages();
          chat.insertAdjacentHTML('beforeend', `<div class="msg bot" id="aiTyping"><div class="avatar">AI</div><div class="bubble"><span class="typing"><i></i><i></i><i></i></span></div></div>`);
          scroll();
          try {
            let r;
            if (window.MWAIRemote && MWAIRemote.enabled()) {
              try {
                const rr = await MWAIRemote.chat(text, MW.S.doc, MW.S.selection.line);
                const newRgl = MWAIRemote.applyEditsToRgl(MW.S.doc.rgl, rr.edits, MW.S.selection.line);
                r = {
                  reply: rr.reply,
                  patch: (rr.edits && rr.edits.length) ? { rgl: newRgl } : null,
                  actions: ['在线模型 ' + rr.model, (rr.edits && rr.edits.length) ? `插入 ${rr.edits.length} 处改动` : '无改动'],
                };
              } catch (eRemote) {
                r = await MW.api.assistant(text, MW.S.doc, MW.S.selection.line);
                r.actions = (r.actions || []).concat(['在线模型失败，已回退本地规则']);
              }
            } else {
              r = await MW.api.assistant(text, MW.S.doc, MW.S.selection.line);
            }
            aiHistory.push({ role: 'bot', text: r.reply, patch: r.patch, actions: r.actions });
            chat.innerHTML = renderAIMessages();
            scroll();
            chat.querySelectorAll('[data-apply]').forEach((b) => b.onclick = async () => {
              const idx = Number(b.dataset.apply);
              const m = aiHistory[idx];
              if (!m || !m.patch) return;
              close();
              await applyRgl(m.patch.rgl, 'AI 修改');
              MW.toast('AI 的修改已应用');
            });
          } catch (e) {
            aiHistory.push({ role: 'bot', text: '失败了：' + e.message });
            chat.innerHTML = renderAIMessages(); scroll();
          }
        };
        box.querySelector('#aiSend').onclick = () => send();
        box.querySelector('#aiInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
        box.querySelectorAll('[data-ask]').forEach((b) => b.onclick = () => send(b.dataset.ask));
        const setup = box.querySelector('[data-ai-setup]');
        if (setup) setup.onclick = () => { close(); openSettings('ai'); };
        chat.querySelectorAll('[data-apply]').forEach((b) => b.onclick = async () => {
          const m = aiHistory[Number(b.dataset.apply)];
          if (m && m.patch) { close(); await applyRgl(m.patch.rgl, 'AI 修改'); MW.toast('已应用'); }
        });
      },
    });
  }
  function renderAIMessages() {
    return aiHistory.map((m, i) => m.role === 'user'
      ? `<div class="msg user"><div class="avatar">你</div><div><div class="bubble">${esc(m.text)}</div></div></div>`
      : `<div class="msg bot"><div class="avatar">AI</div><div><div class="bubble">${esc(m.text)}</div>
          ${m.patch ? `<div class="patch-card"><div class="pc-head"><svg><use href="#i-code"/></svg>将写入 ${m.patch.rgl.split('\n').length} 行剧本</div>
            <pre>${esc(m.patch.rgl.split('\n').slice(0, 8).join('\n'))}${m.patch.rgl.split('\n').length > 8 ? '\n…' : ''}</pre>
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
              <div class="row gap-6" style="margin-top:6px"><button class="btn small primary" id="mcpRun">发送请求</button><span class="tiny">同一个端点也供外部 AI 使用</span></div></div>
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
            const r = await MW.api.mcp(payload);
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
            const args = {};
            Object.keys(props).forEach((k) => { args[k] = props[k].type === 'integer' ? 1 : props[k].type === 'boolean' ? false : props[k].type === 'number' ? 1 : ''; });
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
          navigator.clipboard.writeText(cfg).then(() => MW.toast('MCP 配置已复制')).catch(() => {});
        };
      },
    });
  }

  /* ---------------- 工程管理 ---------------- */
  /** 官方“新建空白项目”（GUI_NewProject）：名称/画布/帧率/图层，建空工程并立即保存 */
  function openNewProject() {
    const zorder = ['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'AmS', 'Bb', 'BbS'];
    open({
      title: '新建空白工程', eyebrow: 'New Project', size: '',
      sub: '名称、画布、帧率、图层；不复制示例内容。',
      body: `<div class="form-grid">
        <div class="field"><label>工程名</label><input class="input" id="npName" value="未命名工程"></div>
        <div class="field"><label>作者</label><input class="input" id="npAuthor" value=""></div>
        <div class="field"><label>画布宽</label><input class="input" id="npW" type="number" value="1920"></div>
        <div class="field"><label>画布高</label><input class="input" id="npH" type="number" value="1080"></div>
        <div class="field"><label>帧率</label><input class="input" id="npFps" type="number" value="30"></div>
        <div class="field"><label>图层顺序</label><input class="input mono" id="npZ" value="${zorder.join(',')}"></div>
      </div>
      <div class="form-note">画布宽高必须是正偶数，帧率 1–120；同名工程会被覆盖前先确认。</div>`,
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
          if (MW.S.ui.dirty && !confirmDiscard()) return;
          const doc = {
            meta: { name, author: box.querySelector('#npAuthor').value.trim(), cover: '', describe: '新建空白工程', licence: '', look: 'ink' },
            config: { width: w, height: h, frameRate: fps, zorder: box.querySelector('#npZ').value.split(',').map((s) => s.trim()).filter(Boolean) },
            media: '',
            chars: 'Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate',
            portraits: {},
            rgl: '# ' + name,
            overrides: { lines: {} },
          };
          MW.S.doc = doc; MW.S.selection.line = 0; MW.S.time = 0;
          MW.S.ui.dirty = true;
          close();
          try { await MW.saveProject(true); } catch (e) {}
          await MW.compileNow();
          MW.emit('doc'); MW.emit('mode');
          MW.toast('已创建「' + name + '」');
        };
      },
    });
  }

  async function openProject() {
    let projects = [];
    try { const r = await MW.api.projects(); projects = r.projects || []; } catch (e) {}
    open({
      title: '工程', eyebrow: 'Project', size: 'wide',
      sub: '保存到本地 projects 目录；回声工坊工程以只读方式打开。',
      body: `<div class="form-grid">
        <div class="field"><label>工程名</label><input class="input" id="projName" value="${esc(MW.S.doc.meta.name)}"></div>
        <div class="field"><label>操作</label><div class="row gap-6"><button class="btn small ghost" id="projSave">保存</button><button class="btn small ghost" id="projSaveAs">另存为</button><button class="btn small ghost" id="projNew">新建空白</button><button class="btn small ghost" id="projSample">新建示例</button></div></div>
      </div>
      <div class="section-label">本地工程<span class="line"></span></div>
      <div class="project-list">${projects.map((p) => `<div class="project-row" data-name="${esc(p.name)}">
        <div class="pr-cover"></div><div><div class="pr-name">${esc(p.title)}</div><div class="pr-meta">${esc(p.name)} · ${p.updated ? new Date(p.updated * 1000).toLocaleDateString() : ''}</div></div>
        <button class="btn small ghost pr-open">打开</button><button class="icon-btn" data-del="${esc(p.name)}"><svg><use href="#i-trash"/></svg></button></div>`).join('') || '<div class="empty">还没有保存过工程</div>'}</div>`,
      footer: `<button class="btn small ghost" id="projOpenRgpj"><svg><use href="#i-folder"/></svg>打开 .rgpj</button><div class="right"><button class="btn ghost" data-close="1">关闭</button></div>`,
      mount(box) {
        box.querySelector('#projSave').onclick = async () => { MW.S.doc.meta.name = box.querySelector('#projName').value || MW.S.doc.meta.name; await MW.saveProject(); close(); };
        box.querySelector('#projSaveAs').onclick = async () => {
          const name = prompt('另存为工程名', MW.S.doc.meta.name + ' 副本'); if (!name) return;
          const old = MW.S.doc.meta.name; MW.S.doc.meta.name = name;
          await MW.saveProject(); MW.toast('已另存为 ' + name); MW.RenameSafe = true;
        };
        box.querySelector('#projNew').onclick = () => { close(); openNewProject(); };
        box.querySelector('#projSample').onclick = async () => {
          if (!confirmDiscard()) return;
          MW.mark('新建示例');
          const r = await fetch('/api/sample').then((x) => x.json());
          MW.S.doc = r.doc; MW.S.selection.line = 0; MW.S.time = 0;
          close(); await MW.compileNow(); MW.emit('doc'); MW.toast('已新建示例工程');
        };
        box.querySelectorAll('[data-name]').forEach((row) => row.onclick = async () => {
          if (!confirmDiscard()) return;
          close(); await MW.loadProject(row.dataset.name);
        });
        box.querySelectorAll('[data-del]').forEach((btn) => btn.onclick = async (e) => {
          e.stopPropagation();
          try { await fetch('/api/project/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: btn.dataset.del }) }); close(); openProject(); MW.toast('已删除'); } catch (err) {}
        });
        box.querySelector('#projOpenRgpj').onclick = () => { close(); openRgpj(); };
      },
    });
  }

  /* ---------------- 右键菜单 / 命令面板 / 引导 ---------------- */
  function showContext(x, y, items) {
    const root = $('#ctxRoot');
    root.innerHTML = `<div class="ctx-menu" style="left:${Math.min(x, window.innerWidth - 220)}px;top:${Math.min(y, window.innerHeight - items.length * 30 - 20)}px">
      ${items.map((it, i) => it.sep ? '<div class="ctx-sep"></div>' : `<button class="ctx-item ${it.danger ? 'danger' : ''}" data-i="${i}"><svg><use href="#i-${it.icon || 'chevron-right'}"/></svg>${esc(it.label)}${it.kbd ? `<span class="k">${esc(it.kbd)}</span>` : ''}</button>`).join('')}
    </div>`;
    const closeCtx = () => { root.innerHTML = ''; document.removeEventListener('click', closeCtx); };
    setTimeout(() => document.addEventListener('click', closeCtx), 10);
    root.querySelectorAll('[data-i]').forEach((b) => b.onclick = (e) => {
      e.stopPropagation(); closeCtx();
      const it = items[Number(b.dataset.i)];
      if (it && it.action) it.action();
    });
  }
  MW.showContext = showContext;

  function openCmdk() {
    const actions = [
      { n: '播放 / 暂停', g: '播放', i: 'play', run: () => MW.togglePlay() },
      { n: '导出', g: '文件', i: 'export', run: openExport },
      { n: '保存工程', g: '文件', i: 'save', run: () => MW.saveProject() },
      { n: '打开回声工坊工程', g: '文件', i: 'folder', run: openRgpj },
      { n: '导入剧本文本', g: '文件', i: 'import', run: openImport },
      { n: '问题清单', g: '编辑', i: 'warning', run: openProblems },
      { n: '历史记录', g: '编辑', i: 'clock', run: openHistory },
      { n: '给选中句加效果', g: '演出', i: 'wand', run: () => (MW.Perf && MW.Perf.openAt ? MW.Perf.openAt(MW.S.selection.line) : openFxPalette(MW.S.selection.line)) },
      { n: '切换普通模式', g: '视图', i: 'bubble', run: () => MW.setMode('normal') },
      { n: '切换专业模式', g: '视图', i: 'layers', run: () => MW.setMode('pro') },
      { n: '切换 AVG 模式', g: '视图', i: 'code', run: () => MW.setMode('avg') },
      { n: '设置', g: '应用', i: 'settings', run: openSettings },
      { n: '快捷键', g: '帮助', i: 'help', run: openShortcuts },
    ];
    const root = $('#cmdkRoot');
    root.innerHTML = `<div class="cmdk"><div class="cmdk-box">
      <div class="cmdk-input"><svg><use href="#i-search"/></svg><input placeholder="输入命令，或直接搜索动作…" id="cmdkInput"></div>
      <div class="cmdk-list" id="cmdkList"></div>
      <div class="cmdk-foot"><span><span class="kbd">↑↓</span> 选择</span><span><span class="kbd">Enter</span> 执行</span><span><span class="kbd">Esc</span> 关闭</span></div>
    </div></div>`;
    const input = root.querySelector('#cmdkInput'), list = root.querySelector('#cmdkList');
    let sel = 0, filtered = actions;
    const draw = () => {
      list.innerHTML = filtered.map((a, i) => `<div class="cmdk-item ${i === sel ? 'active' : ''}" data-i="${i}"><svg><use href="#i-${a.i}"/></svg>${esc(a.n)}<span class="grp">${a.g}</span></div>`).join('') || '<div class="empty">没有匹配</div>';
      list.querySelectorAll('[data-i]').forEach((el) => el.onclick = () => { execute(Number(el.dataset.i)); });
    };
    const execute = (i) => { const a = filtered[i]; cleanup(); if (a) a.run(); };
    const cleanup = () => { root.innerHTML = ''; document.removeEventListener('keydown', key); };
    const key = (e) => {
      // 命令面板是个「只有输入框」的浮层：Tab 留在输入框里，不跑到被它盖住的界面上
      if (e.key === 'Tab') { e.preventDefault(); }
      else if (e.key === 'Escape') { e.preventDefault(); cleanup(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(filtered.length - 1, sel + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); execute(sel); }
    };
    input.oninput = () => { const q = input.value.toLowerCase(); filtered = actions.filter((a) => (a.n + a.g).toLowerCase().includes(q)); sel = 0; draw(); };
    document.addEventListener('keydown', key);
    input.focus(); draw();
  }

  function openShortcuts() {
    const list = (MW.S.catalog && MW.S.catalog.shortcuts) || [];
    open({
      title: '快捷键', eyebrow: 'Shortcuts', size: 'narrow',
      body: `<div class="kv-table"><table>${list.map(([k, d]) => `<tr><td><span class="kbd">${esc(k)}</span></td><td>${esc(d)}</td></tr>`).join('')}
        <tr><td><span class="kbd">Ctrl+K</span></td><td>命令面板</td></tr>
        <tr><td><span class="kbd">Ctrl+S</span></td><td>保存工程</td></tr>
        <tr><td><span class="kbd">Ctrl+E</span></td><td>导出</td></tr>
        <tr><td><span class="kbd">Ctrl+Z</span></td><td>撤销（在输入框里是浏览器原生撤销）</td></tr>
        <tr><td><span class="kbd">Ctrl+Shift+Z</span></td><td>重做</td></tr>
        <tr><td><span class="kbd">Alt+←→</span></td><td>前后 5 秒（Shift+←→ 前后 1 秒）</td></tr>
        <tr><td><span class="kbd">1 / 2 / 3</span></td><td>普通 / 专业 / AVG</td></tr>
        <tr><td><span class="kbd">?</span></td><td>打开这份列表</td></tr></table></div>`,
    });
  }

  function openTour() {
    const steps = [
      { sel: '.brand', t: '欢迎来到摸工坊', b: '这里是跑团 Replay 工作台：剧本、舞台、时间轴在同一个窗口，改一句立刻看到画面。', pos: 'bottom' },
      { sel: '#modeSwitch', t: '四档模式', b: '普通模式写台词、看舞台；专业模式开放全轨道和细参数；AVG 模式按章节 / Fragment / Block 编排；演出台挑演出效果、调参数、存成自己的预设。按 1/2/3/4 切换。', pos: 'bottom' },
      { sel: '#libTabs', t: '素材与风格', b: '角色、背景、BGM 都来自工程本身；风格包只改变气质，不改剧本。', pos: 'right' },
      { sel: '#scriptList', t: '台词卡', b: '双击任意一句修改文字，点行选中后舞台/时间轴/检查器同步。问题行会直接标出来，并给一键修复。', pos: 'top' },
      { sel: '#inspTabs', t: '检查器', b: '内容、演出、声音、更多。所有调整写在覆盖层里，原文保持干净，随时可重置。', pos: 'left' },
      { sel: '#aiBtn', t: 'AI 与 MCP', b: '用一句话改戏；也能把同一套能力交给外部 AI（MCP 工具台可直接试跑）。', pos: 'bottom' },
      { sel: '#exportBtn', t: '该出片了', b: '字幕、剧本、工程、渲染清单都能导出；演示版还能直接录一段 WebM 看效果。', pos: 'bottom' },
    ];
    let i = 0;
    const root = $('#tourRoot');
    const draw = () => {
      const s = steps[i];
      const el = document.querySelector(s.sel);
      if (!el) { i++; if (i < steps.length) draw(); else cleanup(); return; }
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
        <p>跑团 Replay 工作台 · 0.3.0<br>Rust 内核 + 独立前端 · 兼容回声工坊</p></div>
        <div class="form-note" style="text-align:center;margin-top:12px">剧本是唯一事实来源；界面只做覆盖层。<br>你的原工程永远不会被改写。</div>`,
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
          if (!confirm(`确定${b.dataset.ws === 'apply' ? '套用这个模板（会替换当前剧本/媒体/角色表）' : '删除这个模板'}？`)) return;
          try {
            if (b.dataset.ws === 'del') {
              await MW.api.workshopDelete(id);
              MW.toast('模板已删除', 'ok'); close(); openWorkshop();
            } else {
              const r = await MW.api.workshopApply(id);
              MW.mark('套用模板');
              MW.S.doc = r.doc; MW.S.ui.dirty = true;
              close(); await MW.compileNow(); MW.emit('doc');
              MW.toast('已套用模板', 'ok');
            }
          } catch (er) { MW.toast('操作失败：' + er.message, 'warn'); }
        });
      },
    });
  }

  MW.Dialogs = {
    init, open, close, openRgpj, openEpisodes, openImport, openExport, openProblems, openHistory,
    openSettings, openPortrait, openMedia, openChars, openFxPalette, openAI, openMCP, openProject,
    openCmdk, openShortcuts, openTour, openAbout, openWorkshop, download,
    /** 收起新手引导（别的模式要抢用屏幕时用；收过一次就不再自动弹） */
    closeTour: () => { const r = $('#tourRoot'); if (r && r.innerHTML) { r.innerHTML = ''; MW.pref('tourDone', '1'); } },
  };
})();