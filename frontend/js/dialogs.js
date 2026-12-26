/* 摸工坊 · 弹窗：导入 / 导出 / 问题 / 历史 / 设置 / AI / MCP / 工程 / 引导 */
(function () {
  'use strict';
  const MW = window.MW;
  const { $, $$, esc, clamp, fmtTime } = MW;
  let modal = { root: null, box: null, resolve: null };
  /** 录制/出片运行态：弹窗框架与 features/dialogs 模块共享（由工厂注入）。 */
  const state = { recording: false, exportingMovie: false, activeRec: null, recordCancelled: false };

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
    if(state.exportingMovie)return MW.toast('请等出片结束，或先停止出片','warn');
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
    if (state.exportingMovie) return MW.toast('出片中，可用「停止出片」取消','warn');
    if (state.recording) return MW.toast('正在录制，完成后再关闭', 'warn');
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
            if (paths && paths[0] && pathEl.isConnected) { pathEl.value = fileName(paths[0]); box.querySelector('#rgpjList')?.click(); }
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



  /* ---------------- 导出 ---------------- */
  function mountMovie(box){
    const $=s=>box.querySelector(s),panel=$('#moviePanel'),prefs=MW.Preferences.current;
    const total=MW.S.tl?.totalFrames||0,fps=MW.S.tl?.fps||30,head=Math.max(0,Math.min(total-1,Math.floor(MW.S.time||0)));
    panel.innerHTML=`<div class="movie-line"><strong>出片设置</strong>
      <select class="select" id="movieFormat" aria-label="出片方式"><option value="mp4">MP4 · H.264 成片</option><option value="matte">MP4 · 原视频 + 黑白蒙版（按图层合成）</option><option value="audio">音频 · 独立混音轨 (MP3/WAV)</option><option value="png">PNG · 单帧</option><option value="quickMP4">MP4 · 快速录制 10 秒</option><option value="quickWebm">WebM · 快速录制 10 秒</option></select>
      <output id="movieLength"></output></div>
      <fieldset id="movieControls">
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
        <div class="movie-line" id="movieAudioFmtRow" hidden>
          <label id="movieAudioFmtWrap">音频格式<select class="select" id="movieAudioFmt"><option value="mp3">MP3 (256kbps)</option><option value="wav">WAV (PCM 16-bit)</option></select></label>
        </div>
        <output id="movieTimes"></output>
        <output id="movieEstimate" class="movie-estimate"></output>
        <div class="movie-outrow movie-line" id="movieOutRow">
          <label for="movieOutDir">导出路径</label>
          <input class="input mono" id="movieOutDir" type="text" spellcheck="false" autocomplete="off" placeholder="默认：工程项目本目录">
          <button class="btn small" type="button" id="movieOutBrowse">浏览…</button>
          <button class="btn small ghost" type="button" id="movieOutReset">恢复默认</button>
        </div>
        <div class="movie-outnote" id="movieOutNote"></div>
        <div class="movie-line" id="movieRendererRow">
          <label>导出档位<select class="select" id="movieRenderer" aria-label="导出档位"><option value="echo">极速 H.264（推荐 · 自动 GPU）</option><option value="voukoder">高级编码（H.265 / 无损管道）</option></select></label>
          <label data-film data-video class="movie-crf-inline">质量（越低越清晰）<input class="input" type="number" id="movieCrf" min="0" max="51" value="${prefs.movieCrf}" aria-label="质量（越低越清晰）"></label>
          <label data-vk hidden>编码<select class="select" id="movieVkCodec"><option value="h264">H.264（高速直封装）</option><option value="hevc">H.265 / HEVC（省体积）</option></select></label>
          <label data-vk hidden>预设<select class="select" id="movieVkPreset"></select></label>
        </div>
        <div class="movie-line" id="movieGpuRow">
          <label><input type="checkbox" id="movieHw" ${prefs.hwaccels?'checked':''}> GPU 高速渲染（自动匹配新老显卡硬件加速）</label>
          <label data-mp4only><input type="checkbox" id="movieAlphaExp" ${prefs.alphaexp?'checked':''}> 同时导出 Alpha 蒙版 (.alpha.mp4)</label>
          <label data-film data-video><input type="checkbox" id="movieSrt" ${prefs.movieSrt?'checked':''}> 同时导出字幕 SRT</label>
        </div>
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
    const select=$('#movieFormat'),crf=$('#movieCrf');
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
      const dual=gpuInfo.dualH264?'双路蒙版 GPU':'单路 GPU（受限回退多线程 x264）';
      const leg=gpuInfo.h264Legacy?'（兼容模式）':'';
      const vkMode=rendererSel?.value==='voukoder';
      const vkC=vkCodecSel?.value||'h264';
      const vkP=vkPresetSel?.value||'general';
      const pipeNote=vkMode&&vkC==='h264'&&vkP==='high'
        ?'当前为无损 PNG 管道（慢）'
        :vkMode&&vkC==='hevc'
          ?'已用高质 JPEG q=0.96 喂 GPU，跳过慢速 PNG'
          :'已启用 WebCodecs H.264 直封装（跳过慢速 PNG）';
      if(h264||hevc){
        const parts=[];
        if(h264)parts.push(`H.264→${h264}${leg}`);
        if(hevc)parts.push(`HEVC→${hevc}`);
        gpuStatus.textContent=`✓ 已就绪：${parts.join(' · ')}（${dual}）· ${pipeNote}${!hevc?' · HEVC 将回退 CPU libx265（较慢）':''}`;
      }else{
        const note=gpuInfo.h264Note||gpuInfo.hevcNote||'未检测到可用硬件编码器';
        gpuStatus.textContent=`未检测到专用 GPU 编码器，将使用多线程 CPU / WebCodecs 高速编码（HEVC 软编较慢）：${note}`;
      }
    }
    const VK_PRESETS={
      h264:[['general','通用 · 高速（推荐）'],['fast','快速 · 高速'],['high','高压缩 · 无损 PNG（慢）']],
      hevc:[['general8','通用 8bit（推荐 · GPU）'],['general10','通用 10bit（体积更小）'],['anime10','动漫 10bit'],['high8','电影级高压缩 8bit（慢）'],['high10','电影级高压缩 10bit（慢）'],['fast','快速']],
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
    if(vkPresetSel)vkPresetSel.addEventListener('change',update);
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
      $('#movieAudioFmtRow').hidden=!au;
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
      const projW=MW.S.doc?.config?.width||MW.S.tl?.width||'';
      const projH=MW.S.doc?.config?.height||MW.S.tl?.height||'';
      const sizeNote=projW&&projH?` · ${projW}×${projH}`:'';
      $('#movieTimes').textContent=multiEp
        ? `默认导出全部勾选剧本的完整成片${sizeNote} · 自动混入配音/音效/音乐`
        : still
          ? `当前播放头画面　${MW.fmtTime(head,fps)}${sizeNote}`
          : au
            ? `完整音频轨　${MW.fmtTime(0,fps)}  →  ${MW.fmtTime(total,fps)}`
            : `完整成片　${MW.fmtTime(0,fps)}  →  ${MW.fmtTime(total,fps)}${sizeNote} · 自动混入配音/音效/音乐`;
      const estEl=$('#movieEstimate');
      if(estEl){
        const fmtSize=(bytes)=>{
          if(!Number.isFinite(bytes)||bytes<=0)return '—';
          if(bytes>=1024*1024*1024)return (bytes/(1024*1024*1024)).toFixed(2)+' GB';
          if(bytes>=1024*1024)return (bytes/(1024*1024)>=100?Math.round(bytes/(1024*1024)):(bytes/(1024*1024)).toFixed(1))+' MB';
          return Math.max(1,Math.round(bytes/1024))+' KB';
        };
        const durSec=Math.max(0,total/Math.max(1,fps));
        const durStr=MW.fmtTime(total,fps);
        const epCount=selectedEpisodes().length;
        if(still){
          estEl.textContent=`预计输出：单帧 PNG${sizeNote} · 约 0.8–3.5 MB（随画面细节浮动）`;
        }else if(total<=0){
          estEl.textContent='预计时长：00:00.00 · 预计大小：—';
        }else if(au){
          const fmt=$('#movieAudioFmt')?.value||'mp3';
          const bytes=fmt==='wav'?durSec*48000*4:durSec*256000/8;
          estEl.textContent=multiEp
            ? `当前集预计时长：${durStr} · 单集约 ${fmtSize(bytes)}（已选 ${epCount} 个剧本，总大小按各集时长叠加）`
            : `预计时长：${durStr} · 预计大小：约 ${fmtSize(bytes)}（${fmt==='wav'?'WAV 无损 48kHz':'MP3 256kbps'}）`;
        }else{
          const refSec=quick?Math.min(10,durSec):durSec;
          const refDur=quick?MW.fmtTime(Math.round(refSec*fps),fps):durStr;
          const w=Number(projW)||1920,h=Number(projH)||1080;
          const pxScale=Math.max(0.25,(w*h)/(1920*1080));
          const fpsScale=Math.pow(Math.max(15,fps)/30,0.7);
          const crfVal=Number.isFinite(crf?.valueAsNumber)?crf.valueAsNumber:24;
          const crfScale=Math.min(8,Math.max(0.18,Math.pow(2,(23-crfVal)/6)));
          const vkMode=!quick&&rendererSel?.value==='voukoder';
          const vkC=vkCodecSel?.value||'h264',vkP=vkPresetSel?.value||'general';
          let codecMul=1;
          if(m==='quickWebm')codecMul=0.85;
          else if(vkMode&&vkC==='hevc')codecMul=(vkP==='high8'||vkP==='high10')?0.52:0.62;
          else if(vkMode&&vkC==='h264'&&vkP==='high')codecMul=0.85;
          const extraMatte=(matte||(mp4&&$('#movieAlphaExp')?.checked));
          // 基于常见跑团/视觉小说视频码率区间（1080p30 CRF23 约 1.0–2.6 Mbps，静帧多则偏低、动效多则偏高）
          const audioMbps=0.192;
          const baseLowMbps=1.0*pxScale*fpsScale*crfScale;
          const baseHighMbps=2.6*pxScale*fpsScale*crfScale;
          const lowMbps=baseLowMbps*codecMul+(extraMatte?baseLowMbps*0.25:0)+audioMbps;
          const highMbps=baseHighMbps*codecMul+(extraMatte?baseHighMbps*0.50:0)+audioMbps;
          const lowBytes=refSec*lowMbps*125000,highBytes=refSec*highMbps*125000;
          const extraNote=extraMatte?'（含蒙版视频）':'';
          estEl.textContent=multiEp
            ? `当前集预计时长：${refDur} · 单集参考大小：约 ${fmtSize(lowBytes)}–${fmtSize(highBytes)}${extraNote}（已选 ${epCount} 个剧本，总大小按各集时长叠加）`
            : `预计时长：${refDur} · 预计大小：约 ${fmtSize(lowBytes)}–${fmtSize(highBytes)}${extraNote}（随画面动静浮动，仅供参考）`;
        }
      }
      $('#movieLength').textContent=quick?'从片头实时录制':still?'单张图片':multiEp?`批量导出 ${selectedEpisodes().length} 个剧本`:au?'仅混录音频轨':matte?'原视频 + MP4 黑白蒙版 · 按图层合成':total>0?`${total} 帧 · ${(total/fps).toFixed(2)} 秒 · ${fps} fps`:'当前工程为空';
    }
    panel.oninput=update;
    const alphaExpEl=$('#movieAlphaExp'); if(alphaExpEl) alphaExpEl.addEventListener('change',update);
    select.onchange=()=>update();
    function stop(){stopping=true;$('#expCancel').disabled=true;$('#expStep').textContent='正在停止…';}
    async function run(set,log,cancel){
      const controls=[...box.querySelectorAll('.export-card,[data-take],#moviePanel input,#moviePanel button,#moviePanel select')];
      try{
        const m=mode(),png=m==='png',au=m==='audio';
        const episodes=selectedEpisodes();
        if(!episodes.length)throw Error('请至少勾选一个要导出的剧本');
        const multiEp=!png&&episodes.length>1;
        if(!png&&!au&&(!crf.value||!crf.checkValidity())){crf.focus();throw Error('请检查'+crf.parentNode.textContent+'的范围和整数格式');}
        const opts={format:m,start:png?head:0};
        const outDirRaw=String(outDirInput?.value||'').trim();
        if(outDirRaw){
          if(!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(outDirRaw)){outDirInput.focus();throw Error('导出路径要填完整绝对路径，例如 D:\\导出；留空则导出到项目目录');}
          opts.outDir=outDirRaw;
        }
        if(au)Object.assign(opts,{...(multiEp?{}:{end:total}),audio:true,audioFormat:$('#movieAudioFmt').value});
        else if(!png)Object.assign(opts,{
          ...(multiEp?{}:{end:total}),crf:crf.valueAsNumber,audio:true,srt:!!$('#movieSrt')?.checked,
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
        state.exportingMovie=true;stopping=false;controls.forEach(el=>el.disabled=true);
        set(0,'正在准备…');cancel.scrollIntoView({block:'nearest'});
        const projectName=String(MW.S.doc?.meta?.name||'未命名工程').trim()||'未命名工程';
        const epCount=episodes.length;
        try{MW.Log?.info?.('export',`开始导出视频（${epCount} 个剧本）`,{format:m,project:projectName,outDir:String(opts.outDir||''),srt:!!opts.srt,matte:m==='matte',alphaexp:!!opts.alphaexp,layers:opts.layers||null});}catch(e){}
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
        for(let i=0;i<epCount;i++){
          const ep=episodes[i];
          if(stopping){cancelled=true;break;}
          const prefix=epCount>1?`[${i+1}/${epCount}] ${ep} · `:'';
          try{
            set(Math.min(99,Math.round((i/epCount)*100)),prefix+'读取剧本…');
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
              set(Math.min(99,Math.round(((i+frac)/epCount)*100)),prefix+(stopping?'正在停止…':`${job.phase} · ${job.done} / ${job.frames} 帧`));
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
            if(i+1<epCount)set(Math.round(((i+1)/epCount)*100),`${prefix}完成 · ${job.width} × ${job.height} · ${job.frames} 帧`);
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
          try{MW.Log?.info?.('export','已停止导出',{completed:succeeded,total:epCount});}catch(e){}
          if(resultPaths.length){set(100,`已停止 · 已完成 ${succeeded} 个剧本`,resultPaths.join('\n'));showCopy();}
          else set(0,'已停止','未生成文件');
          return;
        }
        if(!resultPaths.length)throw Error(failures.join('\n')||'未生成文件');
        showCopy();
        if(failures.length){
          set(100,`部分完成 · 成功 ${succeeded} / ${epCount} 个剧本`,resultPaths.join('\n')+'\n\n失败：\n'+failures.join('\n'));
          exportDone();
          MW.toast(`批量导出完成，但有 ${failures.length} 个剧本失败`,'warn',4200);
        }else if(epCount>1){
          set(100,`完成 · ${epCount} 个剧本 · 共 ${resultPaths.length} 个文件`,resultPaths.join('\n'));
          exportDone();
          MW.toast(sawWarnings?`已批量导出 ${epCount} 个剧本，请检查声音提醒`:`已批量导出 ${epCount} 个剧本，共 ${resultPaths.length} 个文件`,'ok',3600);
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
      finally{id='';state.exportingMovie=false;controls.forEach(el=>el.disabled=false);}
    }
    return {mode,run,stop,selected:selectedEpisodes,quickMP4:()=>select.value==='quickMP4',show(scroll=true){update();if(scroll)panel.scrollIntoView({block:'nearest'});}};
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
      body: `${MW.Atelier.matrix()}<div class="exp-presets" role="group" aria-label="快捷导出场景">
        <span class="exp-presets-label">快捷场景</span>
        <button type="button" class="exp-preset active" data-exp-preset="bilibili"><b>发 B 站 / 常规成片</b><small>MP4 · H.264 + 音轨 + 字幕</small></button>
        <button type="button" class="exp-preset" data-exp-preset="pr"><b>进 PR 精剪</b><small>多轨 XML + 同名 SRT</small></button>
        <button type="button" class="exp-preset" data-exp-preset="share"><b>打包分享</b><small>工程 + 全部素材 ZIP</small></button>
      </div><div class="export-grid">${formats.map((f, i) => `<button class="export-card ${i === 0 ? 'active' : ''}" data-fmt="${f.id}">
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
        MW.Atelier.bindMatrix(box);let fmt = 'video', mounting = true;
        const compat = false, movie=mountMovie(box);
        box.querySelectorAll('[data-fmt]').forEach((b) => b.onclick = () => {
          fmt = b.dataset.fmt;
          box.querySelector('#expXmlOpts').hidden=fmt!=='xml';
          box.querySelector('#expOptions').hidden=fmt==='video';
          box.querySelector('#moviePanel').hidden=fmt!=='video';
          box.querySelector('#expProgress').hidden=true;
          if(fmt==='video')movie.show(!mounting);else if(initialFormat==='video')box.querySelector('.modal-body').scrollTop=0;
          box.querySelectorAll('[data-fmt]').forEach((x) => x.classList.toggle('active', x === b));
          box.querySelector('#expNote').textContent = fmt==='xml'?'生成 Premiere Pro / FCP7 多轨 XML (xmeml v4)，含 BG/Am/Bb/Text/BGM/SE/Voice 轨与关键帧；可在上方勾选只导出需要的轨道，并选择是否同时导出字幕 SRT。':fmt === 'video'
            ? '离线出片使用本机 Edge / Chrome，程序已内置 FFmpeg 并默认用它编码 MP4。混入已绑定的素材，不会自动朗读；字幕可在下方勾选另存 SRT。'
            : '导出由 Rust 内核生成，和界面看到的时间轴完全同源。';
        });
        [...box.querySelectorAll('.export-card')].find(el=>el.dataset.fmt===initialFormat)?.click();
        mounting = false;
        const mb = box.querySelector('.modal-body'); if (mb) mb.scrollTop = 0;
        const presetBtns = [...box.querySelectorAll('[data-exp-preset]')];
        const syncPresetActive = (p) => presetBtns.forEach((el) => el.classList.toggle('active', el.dataset.expPreset === p));
        syncPresetActive(initialFormat === 'xml' ? 'pr' : initialFormat === 'pack' ? 'share' : initialFormat === 'video' ? 'bilibili' : '');
        presetBtns.forEach((btn) => btn.onclick = () => {
          const p = btn.dataset.expPreset;
          syncPresetActive(p);
          const pickCard = (id) => [...box.querySelectorAll('.export-card')].find((el) => el.dataset.fmt === id)?.click();
          if (p === 'bilibili') {
            pickCard('video');
            const fmtSel = box.querySelector('#movieFormat'); if (fmtSel) { fmtSel.value = 'mp4'; fmtSel.dispatchEvent(new Event('change')); }
            const srt = box.querySelector('#movieSrt'); if (srt) srt.checked = true;
            MW.toast('已切换为「发 B 站」预设：MP4 + 音轨 + SRT', 'ok', 1600);
          } else if (p === 'pr') {
            pickCard('xml');
            const srt = box.querySelector('#expXmlSrt'); if (srt) srt.checked = true;
            MW.toast('已切换为「进 PR 精剪」预设：多轨 XML + SRT', 'ok', 1600);
          } else if (p === 'share') {
            pickCard('pack');
            MW.toast('已切换为「打包分享」预设：含素材 ZIP 离线彩排', 'ok', 1600);
          }
        });
        box.querySelectorAll('[data-fmt]').forEach((b) => b.addEventListener('click', () => {
          syncPresetActive(b.dataset.fmt === 'xml' ? 'pr' : b.dataset.fmt === 'pack' ? 'share' : b.dataset.fmt === 'video' ? 'bilibili' : '');
        }));
        box.querySelectorAll('[data-exp-track-act]').forEach((btn) => btn.onclick = () => {
          const on = btn.dataset.expTrackAct === 'all';
          box.querySelectorAll('[data-exp-track]').forEach((el) => { el.checked = on; });
        });
        const cancelWrap = box.querySelector('#expCancelWrap');
        const cancelBtn = box.querySelector('#expCancel');
        if (cancelBtn) cancelBtn.onclick = () => {
          if(state.exportingMovie){movie.stop();return;}
          state.recordCancelled = true;
          state.recording = false;
          try { if (state.activeRec && state.activeRec.state !== 'inactive') state.activeRec.stop(); } catch (e) {}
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
        const stop=box.querySelector('#logStop');stop.disabled=!state.recording&&!MW.S.playing;
        stop.onclick=()=>{
          if(state.recording){state.recordCancelled=true;state.recording=false;if(state.activeRec?.state==='recording')state.activeRec.stop();}
          MW.pause();logTask('已手动停止播放/录制');stop.disabled=true;render();
        };
        refresh(false);
        refreshTimer=setInterval(()=>{if(!closed&&!refreshing)refresh(false);},1800);
      },
    });
  }


  /* ---------------- 设置 ---------------- */
  function openSettings(focusPane) {
    const themePref = window.MW.Skin ? MW.Skin.preference() : 'auto';
    const aiCfg = window.MWAIRemote ? MWAIRemote.get() : { baseUrl: 'https://api.openai.com/v1', apiFormat: 'chat', model: 'gpt-4o-mini', apiKey: '', enabled: true, models: [] };
    const aiFormats = (window.MWAIRemote && MWAIRemote.formats) || [{ id: 'chat', label: 'Chat Completions (/chat/completions)' }];
    const fmtAiCtx = (n) => n >= 1000000 ? (Math.round(n / 100000) / 10) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'K' : String(n);
    const aiModelOpts = (aiCfg.models || []).map((m) => `<option value="${esc(m.id)}">${esc(m.id)}${m.name ? ' · ' + esc(m.name) : ''}${m.context ? ' · ' + fmtAiCtx(m.context) : ''}${m.vision ? ' · 视觉' : ''}</option>`).join('');
    let cleanupSettings = null;
    open({
      title: '设置', eyebrow: 'Preferences', size: 'wide', noPad: true,
      onClose() { if (cleanupSettings) { const done = cleanupSettings; cleanupSettings = null; done(); } },
      body: `<div style="display:flex;min-height:420px">
        <div class="settings-nav" role="tablist" aria-orientation="vertical" aria-label="设置分类">
          <div class="settings-group" aria-hidden="true">常用</div>
          <button class="active" role="tab" aria-selected="true" data-pane="general"><svg><use href="#i-settings"/></svg>通用</button>
          <button role="tab" aria-selected="false" data-pane="appearance"><svg><use href="#i-eye"/></svg>外观</button>
          <button role="tab" aria-selected="false" data-pane="play"><svg><use href="#i-play"/></svg>播放</button>
          <div class="settings-group" aria-hidden="true">进阶</div>
          <button role="tab" aria-selected="false" data-pane="replay"><svg><use href="#i-sparkle"/></svg>回声偏好</button>
          <button role="tab" aria-selected="false" data-pane="ai"><svg><use href="#i-sparkle"/></svg>AI 接口</button>
          <button role="tab" aria-selected="false" data-pane="engine"><svg><use href="#i-terminal"/></svg>内核</button>
          <button role="tab" aria-selected="false" data-pane="about"><svg><use href="#i-help"/></svg>关于</button>
        </div>
        <div class="settings-panes">
          <div class="settings-pane active" data-pane="general">
            <div class="setting-line"><div class="sl"><div class="t">自动保存</div><div class="d">改动后 1.6 秒写入 projects 目录</div></div><div class="sc"><div class="toggle ${localStorage.getItem('mw.autosave') !== 'off' ? 'on' : ''}" data-set="autosave"></div></div></div>
            <div class="setting-line"><div class="sl"><div class="t">工程名</div><div class="d">${MW.S.doc ? '同时用于导出文件名' : '打开工程后可修改'}</div></div><div class="sc"><input class="input" id="setName" value="${esc(MW.S.doc?.meta?.name || '')}" ${MW.S.doc ? '' : 'disabled placeholder="未打开工程"'}></div></div>
            ${Object.entries(settings.readingOptions).map(([key,[label,options]])=>`<label class="setting-line"><span class="sl"><span class="t">${label}</span></span><span class="sc"><select class="select" data-reading="${key}">${Object.entries(options).sort(([a],[b])=>Number(b==='auto')-Number(a==='auto')).map(([v,t])=>`<option value="${v}" ${document.documentElement.dataset[key]===v?'selected':''}>${t}</option>`).join('')}</select></span></label>`).join('')}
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
            <div class="skin-grid">${settings.skinCardsHTML()}</div>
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
              <tr><td>编译器</td><td class="mono">moworkshop ${MW.S.server ? MW.S.server.version : esc(MW.PRODUCT_VERSION)}</td></tr>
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
            <div class="welcome-hero" style="padding:6px 0 0"><div class="mark"><img class="brand-icon" src="assets/moworkshop-echo-m.png" alt="摸工坊" draggable="false"></div>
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
        MW.Preferences.mount(box,settings.applyReading,download);
        const cmdLang = box.querySelector('#setCommandLang');
        if (cmdLang) cmdLang.onchange = () => { MW.CommandZh?.setLanguage?.(cmdLang.value); };
        cleanupSettings = settings.bindSettings(box, focusPane, fmtAiCtx);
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
    let ctxClosed = false;
    const openMenus = [];
    let hoverTimer = null;

    const itemHTML = (it, i) => {
      if (it.sep) return '<div class="ctx-sep" role="separator"></div>';
      const hasSub = Array.isArray(it.children) && it.children.length > 0;
      const swatch = it.swatch !== undefined
        ? `<i class="ctx-swatch${it.swatch ? ' is-' + esc(it.swatch) : ' is-default'}" aria-hidden="true"></i>`
        : (it.checked ? `<svg class="ctx-check" aria-hidden="true"><use href="#i-check"/></svg>` : `<svg aria-hidden="true"><use href="#i-${it.icon || 'chevron-right'}"/></svg>`);
      const tail = hasSub
        ? (String(it.label || '').includes('▸') ? '' : `<svg class="ctx-arrow" aria-hidden="true"><use href="#i-chevron-right"/></svg>`)
        : (it.kbd ? `<span class="k">${esc(it.kbd)}</span>` : '');
      return `<button type="button" role="menuitem" class="ctx-item${it.danger ? ' danger' : ''}${hasSub ? ' has-sub' : ''}${it.checked ? ' is-checked' : ''}" data-i="${i}"${it.act ? ` data-act="${esc(it.act)}"` : ''}${hasSub ? ' aria-haspopup="menu" aria-expanded="false"' : ''}${it.disabled ? ' disabled' : ''}>${swatch}<span class="ctx-label">${esc(it.label)}</span>${tail}</button>`;
    };

    const closeFrom = (level) => {
      while (openMenus.length > level) {
        const entry = openMenus.pop();
        if (entry.trigger) {
          entry.trigger.setAttribute('aria-expanded', 'false');
          entry.trigger.classList.remove('sub-open');
        }
        entry.el.remove();
      }
    };

    const closeCtx = () => {
      if (ctxClosed) return;
      ctxClosed = true;
      clearTimeout(hoverTimer);
      root.innerHTML = '';
      openMenus.length = 0;
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', closeCtx);
      window.removeEventListener('resize', closeCtx);
    };

    const buildMenu = (subList, level, anchorX, anchorY, anchorRect, triggerBtn) => {
      const cleanList = (subList || []).filter(Boolean);
      if (!cleanList.length) return null;
      const tpl = document.createElement('template');
      tpl.innerHTML = '<div class="ctx-menu" role="menu"></div>';
      const menu = tpl.content.firstElementChild;
      if (level > 0) menu.classList.add('ctx-submenu');
      menu.dataset.ctxLevel = String(level);
      menu.style.left = '0px';
      menu.style.top = '0px';
      menu.style.visibility = 'hidden';
      menu.innerHTML = cleanList.map(itemHTML).join('');
      root.appendChild(menu);
      const buttons = Array.from(menu.querySelectorAll('button.ctx-item:enabled'));
      const entry = { el: menu, list: cleanList, buttons, activeIdx: -1, trigger: triggerBtn || null };
      openMenus.push(entry);
      if (triggerBtn) {
        triggerBtn.setAttribute('aria-expanded', 'true');
        triggerBtn.classList.add('sub-open');
      }

      const place = () => {
        const w = menu.offsetWidth, h = menu.offsetHeight;
        const vw = window.innerWidth, vh = window.innerHeight;
        let left, top;
        if (level === 0) {
          left = Math.max(8, Math.min(anchorX, vw - w - 8));
          top = Math.max(8, Math.min(anchorY, vh - h - 8));
        } else {
          left = anchorRect.right - 2;
          if (left + w > vw - 8) left = Math.max(8, anchorRect.left - w + 2);
          top = Math.max(8, Math.min(anchorRect.top - 4, vh - h - 8));
        }
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
      };
      menu.style.visibility = 'visible';
      place();
      requestAnimationFrame(place);

      const openChild = (btn, focusFirst) => {
        const idx = Number(btn.dataset.i);
        const it = cleanList[idx];
        if (!it || !Array.isArray(it.children) || !it.children.length || it.disabled) return;
        const existing = openMenus[level + 1];
        if (existing && existing.trigger === btn) {
          if (focusFirst && existing.buttons.length) {
            existing.activeIdx = 0;
            existing.buttons[0].focus({ preventScroll: true });
          }
          return;
        }
        closeFrom(level + 1);
        const child = buildMenu(it.children, level + 1, 0, 0, btn.getBoundingClientRect(), btn);
        if (child && focusFirst && child.buttons.length) {
          child.activeIdx = 0;
          child.buttons[0].focus({ preventScroll: true });
        }
      };

      menu.addEventListener('pointerover', (ev) => {
        const b = ev.target.closest('button.ctx-item');
        if (!b || !menu.contains(b)) return;
        const bIdx = entry.buttons.indexOf(b);
        if (bIdx >= 0) entry.activeIdx = bIdx;
        clearTimeout(hoverTimer);
        const it = cleanList[Number(b.dataset.i)];
        if (it && Array.isArray(it.children) && it.children.length && !it.disabled) {
          hoverTimer = setTimeout(() => { if (!ctxClosed && menu.isConnected) openChild(b, false); }, 70);
        } else if (openMenus.length > level + 1) {
          hoverTimer = setTimeout(() => { if (!ctxClosed && menu.isConnected) closeFrom(level + 1); }, 110);
        }
      });

      menu.querySelectorAll('[data-i]').forEach((b) => {
        b.onclick = (ev) => {
          const it = cleanList[Number(b.dataset.i)];
          if (!it || it.disabled) { ev.stopPropagation(); return; }
          if (Array.isArray(it.children) && it.children.length) {
            ev.stopPropagation();
            clearTimeout(hoverTimer);
            openChild(b, false);
            return;
          }
          ev.stopPropagation(); closeCtx();
          if (it.action) it.action();
        };
      });

      return entry;
    };

    root.innerHTML = '';
    buildMenu(list, 0, x, y, null, null);

    const onDown = (ev) => { if (!root.contains(ev.target)) closeCtx(); };
    const setActiveBtn = (entry, idx) => {
      if (!entry || !entry.buttons.length) return;
      entry.activeIdx = ((idx % entry.buttons.length) + entry.buttons.length) % entry.buttons.length;
      entry.buttons[entry.activeIdx].focus({ preventScroll: true });
    };
    const onKey = (ev) => {
      const top = openMenus[openMenus.length - 1];
      if (!top) return;
      if (ev.key === 'Escape') {
        ev.preventDefault(); ev.stopPropagation();
        if (openMenus.length > 1) {
          const trigger = top.trigger;
          closeFrom(openMenus.length - 1);
          trigger?.focus?.({ preventScroll: true });
        } else closeCtx();
        return;
      }
      if (!top.buttons.length) return;
      if (ev.key === 'ArrowDown') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(top, top.activeIdx < 0 ? 0 : top.activeIdx + 1); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(top, top.activeIdx < 0 ? top.buttons.length - 1 : top.activeIdx - 1); }
      else if (ev.key === 'Home') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(top, 0); }
      else if (ev.key === 'End') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(top, top.buttons.length - 1); }
      else if (ev.key === 'Tab') { ev.preventDefault(); ev.stopPropagation(); setActiveBtn(top, ev.shiftKey ? top.activeIdx - 1 : top.activeIdx + 1); }
      else if (ev.key === 'ArrowRight') {
        const curBtn = top.buttons[top.activeIdx];
        const it = curBtn && top.list[Number(curBtn.dataset.i)];
        if (it && Array.isArray(it.children) && it.children.length) {
          ev.preventDefault(); ev.stopPropagation(); curBtn.click();
          const sub = openMenus[openMenus.length - 1];
          if (sub && sub !== top && sub.buttons.length) setActiveBtn(sub, 0);
        }
      } else if (ev.key === 'ArrowLeft' && openMenus.length > 1) {
        ev.preventDefault(); ev.stopPropagation();
        const trigger = top.trigger;
        closeFrom(openMenus.length - 1);
        trigger?.focus?.({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => {
      if (ctxClosed) return;
      document.addEventListener('pointerdown', onDown, true);
      window.addEventListener('blur', closeCtx);
      window.addEventListener('resize', closeCtx);
    }, 0);
  }
  MW.showContext = showContext;

  /* 原生级右键菜单：全应用禁用浏览器右键；已自定义菜单会先 preventDefault，不受影响 */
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



  /* ---------------- 功能模块装配（features/dialogs/*.js 需在 dialogs.js 之前加载） ---------------- */
  const dialogFeatures = (MW.Features && MW.Features.Dialogs) || {};
  const exportIO = dialogFeatures.createExportIO({ MW, state, exportDone });
  const fieldClip = dialogFeatures.createFieldClipboard({ MW });
  const settings = dialogFeatures.createSettings({ MW, openConsole });
  const aiMcp = dialogFeatures.createAIMcp({ MW, open, close, applyRgl, openSettings, copyText });
  const documents = dialogFeatures.createDocuments({ MW, open, close });
  const projectExtra = dialogFeatures.createProjectExtra({ MW, open, close, confirmDiscard, openRgpj });
  const historyProblems = dialogFeatures.createHistoryProblems({ MW, open, close, openConsole });
  const importDialog = dialogFeatures.createImport({ MW, open, close, openRgpj });
  const { saveExportFiles, exportStampNow, download, recordWebm } = exportIO;
  const { fieldTarget, fieldSelected, copyToClipboard, cutFieldText, pasteFieldText } = fieldClip;
  const openEpisodes = projectExtra.openEpisodes;
  const openNewProject = projectExtra.openNewProject;
  const openTour = projectExtra.openTour;
  const openAbout = projectExtra.openAbout;
  const openWorkshop = projectExtra.openWorkshop;
  const openSuperKey = projectExtra.openSuperKey;
  const openProblems = historyProblems.openProblems;
  const openHistory = historyProblems.openHistory;
  const openImport = importDialog.openImport;
  const openPortrait = documents.openPortrait;
  const openMedia = documents.openMedia;
  const openChars = documents.openChars;
  const openFxPalette = documents.openFxPalette;
  const openAI = aiMcp.openAI;
  const openMCP = aiMcp.openMCP;
  settings.applyReading();

  MW.Dialogs = {
    init, open, close, openNewProject, openRgpj, openEpisodes, openImport, openExport, openProblems, openHistory,
    openSettings, openPortrait, openMedia, openChars, openFxPalette, openAI, openMCP, openProject,
    openConsole, openCmdk, openShortcuts, openTour, openAbout, openWorkshop, openSuperKey, download, copyText,
    /** 收起新手引导（别的模式要抢用屏幕时用；收过一次就不再自动弹） */
    closeTour: () => { const r = $('#tourRoot'); if (r && r.innerHTML) { r.innerHTML = ''; MW.pref('tourDone', '1'); } },
  };
})();
