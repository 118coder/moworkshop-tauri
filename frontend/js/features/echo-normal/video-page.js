/* Layer: feature (echo-normal)
 * Responsibility: Video media page: library list/search/cards, preview canvas, property panel (playback prefs + Ultra Key), super-key draft/paint/apply, video rename/delete, footer actions, DOM binding and video-tab keyboard handling.
 * Depends on: injected { MW, S, TYPE_META, esc, icon, cardKindTag, toolbarHTML, group, row, copyText, mediaPreviewActive, stopAllPlayback, render, activeTab, getRoot } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createVideoPage(ctx) -> { refreshVideoList, videoList, selectedVideo, videoURL, videoBody, videoFooterHTML, videoRightHTML, bindVideo, handleVideoKey, deleteVideo }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createVideoPage(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const S = ctx.S || {};
    const TYPE_META = ctx.TYPE_META || {};
    const esc = typeof ctx.esc === 'function' ? ctx.esc : (s) => String(s == null ? '' : s);
    const icon = typeof ctx.icon === 'function' ? ctx.icon : () => '';
    const cardKindTag = (...args) => (typeof ctx.cardKindTag === 'function' ? ctx.cardKindTag(...args) : '');
    const toolbarHTML = (...args) => (typeof ctx.toolbarHTML === 'function' ? ctx.toolbarHTML(...args) : '');
    const group = (...args) => (typeof ctx.group === 'function' ? ctx.group(...args) : '');
    const row = (...args) => (typeof ctx.row === 'function' ? ctx.row(...args) : '');
    const copyText = (...args) => { if (typeof ctx.copyText === 'function') return ctx.copyText(...args); };
    const mediaPreviewActive = (...args) => (typeof ctx.mediaPreviewActive === 'function' ? ctx.mediaPreviewActive(...args) : false);
    const stopAllPlayback = (...args) => { if (typeof ctx.stopAllPlayback === 'function') return ctx.stopAllPlayback(...args); };
    const render = (...args) => { if (typeof ctx.render === 'function') return ctx.render(...args); };
    const activeTab = (...args) => (typeof ctx.activeTab === 'function' ? ctx.activeTab(...args) : null);
    const rootEl = () => (typeof ctx.getRoot === 'function' ? ctx.getRoot() : null);
  /* ---------------- 视频素材页（与其它媒体页共用三栏结构） ---------------- */
  function refreshVideoList(force=false){
    if(S.videoPending && !force) return S.videoPending;
    S.videoPending = MW.VideoLibrary.load(force).then(list => {
      S.videos = list || []; S.videoDoc = MW.S.doc; S.videoPending = null;
      const fresh = new Set(S.videos.map((v) => v.path));
      for (const k of Object.keys(S.videoKeyDraft)) if (!fresh.has(k)) delete S.videoKeyDraft[k];
      if (activeTab()?.type === 'Video' && rootEl()) render();
    }).catch(e => {
      S.videoPending = null;
      if (activeTab()?.type === 'Video') MW.toast('读取视频失败：' + e.message, 'warn');
    });
    return S.videoPending;
  }
  function videoURL(v){
    const p = String(v?.path || '').trim();
    if (!p) return '';
    const url = MW.assetURL ? MW.assetURL(p) : '';
    return url || ('/api/asset?path=' + encodeURIComponent(p.replace(/\\/g, '/')));
  }
  const VIDEO_KEY_DEFAULTS = { key: 'none', keycolor: '#00b140', tolerance: 35, softness: 12, spill: 40, edge: 0, feather: 0 };
  function videoKeyParams(v) {
    const sk = (v && v.superkey) || {};
    const key = ['none', 'green', 'blue', 'custom'].includes(sk.key) ? sk.key : 'none';
    const color = /^#[0-9a-f]{6}$/i.test(String(sk.keycolor || '')) ? String(sk.keycolor).toLowerCase() : VIDEO_KEY_DEFAULTS.keycolor;
    const int = (raw, d) => { const n = Number(raw); return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : d; };
    const signed = (raw, d) => { const n = Number(raw); return Number.isFinite(n) ? Math.max(-100, Math.min(100, Math.round(n))) : d; };
    const loop = ['none', 'loop', 'pingpong'].includes(sk.loop) ? sk.loop : (sk.loop === true || sk.loop === '1' ? 'loop' : sk.loop === '2' ? 'pingpong' : 'none');
    return { key, keycolor: color, tolerance: int(sk.tolerance, 35), softness: int(sk.softness, 12), spill: int(sk.spill, 40), edge: signed(sk.edge, 0), feather: int(sk.feather, 0), mute: !!sk.mute, loop };
  }
  function videoKeyDraftOf(v) {
    if (!v) return null;
    if (!S.videoKeyDraft[v.path]) S.videoKeyDraft[v.path] = videoKeyParams(v);
    return S.videoKeyDraft[v.path];
  }
  const VIDEO_BG_MODES = [['white', '纯白底'], ['black', '纯黑底'], ['checker', '棋盘透明格']];
  function videoBgMode() {
    return ['white', 'black', 'checker'].includes(S.videoBg) ? S.videoBg : 'checker';
  }
  function setVideoPreviewBg(mode) {
    if (!['white', 'black', 'checker'].includes(mode)) return;
    S.videoBg = mode;
    try { localStorage.setItem('mw.video.previewBg', mode); } catch (e) {}
    const r = rootEl();
    const wrap = r && r.querySelector('.en-video-keyview');
    if (wrap) wrap.dataset.videoBg = mode;
    if (r) r.querySelectorAll('button[data-video-bg]').forEach((b) => {
      const on = b.dataset.videoBg === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function normVideoRef(p) { return String(p == null ? '' : p).trim().replace(/\\/g, '/').toLowerCase(); }
  function sameVideoRef(a, b) { return normVideoRef(a) === normVideoRef(b); }
  /** 把剧本里引用该视频的 <fx:video.*> 行改成新的参数；返回新行，未命中返回原行。 */
  function patchVideoLine(raw, matchSrc, patch) {
    const Sx = MW.ShowSyntax;
    const a = Sx?.parseInternalLine?.(raw);
    if (!a || !String(a.action || '').startsWith('video.') || a.action === 'video.stop') return raw;
    const tokens = Sx.splitTop(a.body || '', ',，').map((t) => t.trim()).filter(Boolean);
    if (!tokens.length) return raw;
    const srcTok = tokens.find((tok) => { const eq = Sx.splitEq(tok); return eq && eq[0].trim() === 'src'; });
    if (!srcTok) return raw;
    const srcEq = Sx.splitEq(srcTok);
    if (!matchSrc(Sx.decodeVal(srcEq[1]))) return raw;
    const out = [], seen = new Set();
    for (const tok of tokens) {
      const eq = Sx.splitEq(tok), k = eq ? eq[0].trim() : '';
      if (k && Object.hasOwn(patch, k)) { out.push(k + '=' + Sx.quoteVal(patch[k])); seen.add(k); continue; }
      out.push(tok);
    }
    for (const k of Object.keys(patch)) if (!seen.has(k)) out.push(k + '=' + Sx.quoteVal(patch[k]));
    return Sx.internalLine(a.def, a.target, out.join(','));
  }
  async function patchVideoScripts(matchSrc, patch, label) {
    const arr = MW.lines();
    let count = 0;
    for (let i = 0; i < arr.length; i++) {
      const next = patchVideoLine(arr[i], matchSrc, patch);
      if (next !== arr[i]) { arr[i] = next; count++; }
    }
    if (count) await MW.mutateScript((lines) => { for (let i = 0; i < arr.length; i++) lines[i] = arr[i]; return lines; }, label);
    return count;
  }
  async function renameVideo(oldPath, rawName) {
    const v = (S.videos || []).find((x) => x.path === oldPath);
    if (!v) return;
    let name = String(rawName == null ? '' : rawName).trim();
    if (!name) return MW.toast('视频名称不能为空', 'warn');
    const oldName = v.name;
    if (!/\.[A-Za-z0-9]{2,5}$/.test(name)) {
      const ext = (oldName.match(/\.[^.]+$/) || ['.mp4'])[0];
      name += ext;
    }
    if (name === oldName) return MW.toast('名称没有变化', 'ok', 1200);
    // 改名文件前先校验剧本引用：无法确认属于该视频的引用行存在时，不改文件也不改剧本。
    const pre = MW.renameVideoScriptPlan ? MW.renameVideoScriptPlan(MW.S.doc?.rgl || '', oldPath, oldPath + '.__rename__') : { ok: true };
    if (!pre.ok) { MW.toast(pre.error || '剧本引用校验失败，未做任何修改', 'err', 4200); return; }
    let r;
    try { r = await MW.api.videoRename(oldPath, name); }
    catch (e) { MW.toast('视频改名失败：' + (e && e.message ? e.message : e), 'err', 3600); return; }
    if (r.unchanged) { MW.toast('名称没有变化', 'ok', 1200); return; }
    const newPath = r.path || oldPath;
    const plan = MW.renameVideoScriptPlan ? MW.renameVideoScriptPlan(MW.S.doc?.rgl || '', oldPath, newPath) : null;
    let count = 0;
    if (plan && !plan.ok) {
      MW.toast(plan.error || '剧本引用校验失败，剧本未做修改', 'err', 4200);
    } else if (plan && plan.changed.length) {
      await MW.mutateScript((lines) => {
        for (const ln of plan.changed) if (ln >= 1 && ln <= lines.length) lines[ln - 1] = plan.lines[ln - 1];
        return lines;
      }, '重命名视频并同步引用');
      count = plan.changed.length;
    }
    const draft = S.videoKeyDraft[oldPath];
    if (draft) { S.videoKeyDraft[newPath] = draft; delete S.videoKeyDraft[oldPath]; }
    S.videoSel = newPath;
    S.videoDoc = null;
    await refreshVideoList(true);
    render();
    MW.toast(`已重命名为「${r.name}」` + (count ? `，并同步 ${count} 处剧本引用` : ''), 'ok', 2600);
  }
  async function deleteVideo(path) {
    const v = (S.videos || []).find((x) => x.path === path) || selectedVideo();
    if (!v) return;
    if (!await MW.native.confirm(`删除视频「${v.name}」？\n会从磁盘删除这个视频文件，剧本里引用它的行不会自动改写。`, '删除视频')) return;
    try {
      if (MW.VideoLibrary?.remove) await MW.VideoLibrary.remove(v.path);
      else await MW.api.videoDelete(v.path);
    } catch (e) { MW.toast('删除视频失败：' + (e && e.message ? e.message : e), 'err', 3600); return; }
    if (S.videoSel === v.path) S.videoSel = '';
    delete S.videoKeyDraft[v.path];
    S.videoDoc = null;
    await refreshVideoList(true);
    render();
    MW.toast(`已删除视频「${v.name}」`, 'ok', 1800);
  }
  async function applyVideoSuperkey() {
    const v = selectedVideo();
    if (!v) return MW.toast('请先选中一个视频', 'warn');
    const d = videoKeyDraftOf(v);
    const sk = {
      key: d.key, keycolor: d.keycolor,
      tolerance: Math.round(Number(d.tolerance) || 0),
      softness: Math.round(Number(d.softness) || 0),
      spill: Math.round(Number(d.spill) || 0),
      edge: Math.max(-100, Math.min(100, Math.round(Number(d.edge) || 0))),
      feather: Math.max(0, Math.min(100, Math.round(Number(d.feather) || 0))),
      mute: !!d.mute, loop: d.loop || 'none',
    };
    let saved = sk;
    try {
      const r = await MW.api.videoKeySet(v.path, sk);
      if (r && r.superkey) saved = { ...sk, ...r.superkey };
    } catch (e) { MW.toast('保存超级键失败：' + (e && e.message ? e.message : e), 'err', 3600); return; }
    v.superkey = { ...saved };
    v.mute = !!saved.mute; v.loop = saved.loop || 'none';
    S.videoKeyDraft[v.path] = videoKeyParams(v);
    MW.VideoLibrary?.setSuperkey?.(v.path, v.superkey);
    const patch = {
      key: saved.key,
      keycolor: saved.keycolor,
      tolerance: String(saved.tolerance),
      softness: String(saved.softness),
      spill: String(saved.spill),
      edge: String(saved.edge ?? 0),
      feather: String(saved.feather ?? 0),
    };
    const count = await patchVideoScripts((src) => sameVideoRef(src, v.path), patch, '应用视频超级键');
    const label = saved.key === 'none' ? '已关闭超级键' : `超级键已应用 · ${{ green: '绿幕', blue: '蓝幕', custom: '自定义' }[saved.key] || saved.key}`;
    MW.toast(label + (count ? `，同步 ${count} 处引用` : ''), 'ok', 2400);
    render();
  }
  /** 保存视频素材的静音/循环设置，并同步到剧本里已引用的视频行。 */
  async function saveVideoAssetPrefs(v, label) {
    const d = videoKeyDraftOf(v);
    const sk = {
      key: d.key, keycolor: d.keycolor,
      tolerance: Math.round(Number(d.tolerance) || 0),
      softness: Math.round(Number(d.softness) || 0),
      spill: Math.round(Number(d.spill) || 0),
      edge: Math.max(-100, Math.min(100, Math.round(Number(d.edge) || 0))),
      feather: Math.max(0, Math.min(100, Math.round(Number(d.feather) || 0))),
      mute: !!d.mute, loop: d.loop || 'none',
    };
    let saved = sk;
    try {
      const r = await MW.api.videoKeySet(v.path, sk);
      if (r && r.superkey) saved = { ...sk, ...r.superkey };
    } catch (e) { MW.toast('保存视频设置失败：' + (e && e.message ? e.message : e), 'err', 3600); return null; }
    v.superkey = { ...saved }; v.mute = !!saved.mute; v.loop = saved.loop || 'none';
    S.videoKeyDraft[v.path] = videoKeyParams(v);
    MW.VideoLibrary?.setSuperkey?.(v.path, v.superkey);
    const patch = {
      mute: saved.mute ? '1' : '0',
      loop: saved.loop === 'pingpong' ? '2' : saved.loop === 'loop' ? '1' : '0',
    };
    if (saved.mute) patch.volume = '0';
    const count = await patchVideoScripts((src) => sameVideoRef(src, v.path), patch, label || '保存视频播放设置');
    const modeLabel = { none: '不循环', loop: '从头循环', pingpong: '倒退循环' }[saved.loop] || '不循环';
    MW.toast((saved.mute ? '已静音' : '保留声音') + ' · ' + modeLabel + (count ? `，同步 ${count} 处引用` : ''), 'ok', 2400);
    render();
    return { saved, count };
  }
  let videoKeyPreview = null;
  let videoKeyPicking = false;
  function videoKeyPaint() {
    const st = videoKeyPreview;
    if (!st) return;
    const { video, canvas, v } = st;
    if (!video.isConnected) { cancelAnimationFrame(st.raf); videoKeyPreview = null; return; }
    const d = videoKeyDraftOf(v);
    const keyed = !!(d && d.key && d.key !== 'none');
    const wrap = video.closest('.en-video-keyview');
    if (wrap) wrap.classList.toggle('is-keyed', keyed);
    canvas.hidden = !keyed;
    const btn = wrap && wrap.querySelector('[data-video-keyplay]');
    if (btn) { btn.hidden = !keyed; btn.innerHTML = icon(video.paused || video.ended ? 'play' : 'pause'); }
    if (!keyed) return;
    const vw = video.videoWidth || 0, vh = video.videoHeight || 0;
    if (!vw || !vh) return;
    if (canvas.width !== vw) canvas.width = vw;
    if (canvas.height !== vh) canvas.height = vh;
    const rec = video.__mwKeyRec || (video.__mwKeyRec = { el: video });
    let out = video;
    try {
      if (MW.Stage?.compositeTools?.keyedVideo) out = MW.Stage.compositeTools.keyedVideo(rec, video, {
        key: d.key, keycolor: d.keycolor, tolerance: d.tolerance, softness: d.softness, spill: d.spill, edge: d.edge, feather: d.feather,
      });
    } catch (e) { out = video; }
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    try { g.drawImage(out, 0, 0, canvas.width, canvas.height); } catch (e) {}
  }
  function videoKeyLoop() {
    const st = videoKeyPreview;
    if (!st) return;
    if (!st.video.isConnected) { videoKeyPreview = null; return; }
    videoKeyPaint();
    if (!st.video.paused && !st.video.ended) st.raf = requestAnimationFrame(videoKeyLoop);
    else st.raf = 0;
  }
  function setupVideoKeyPreview() {
    if (videoKeyPreview) cancelAnimationFrame(videoKeyPreview.raf);
    videoKeyPreview = null;
    const r = rootEl();
    const wrap = r && r.querySelector('.en-video-keyview');
    const v = selectedVideo();
    if (!wrap || !v) return;
    const video = wrap.querySelector('video.en-video-preview');
    const canvas = wrap.querySelector('canvas.en-video-keyed');
    if (!video || !canvas) return;
    wrap.dataset.videoBg = videoBgMode();
    videoKeyPicking = false;
    wrap.classList.remove('is-picking');
    videoKeyPreview = { video, canvas, v, raf: 0 };
    wrap.addEventListener('click', (e) => {
      if (!videoKeyPicking) return;
      e.preventDefault(); e.stopPropagation();
      const st = videoKeyPreview;
      if (!st) return;
      const el = (st.canvas && !st.canvas.hidden) ? st.canvas : st.video;
      const rect = el.getBoundingClientRect();
      const vw = st.video.videoWidth || 0, vh = st.video.videoHeight || 0;
      if (!rect.width || !rect.height || !vw || !vh) return;
      // 画面按 object-fit: contain 等比缩放；换算成视频内部归一化坐标再取 5x5 平均色。
      const ar = vw / vh, rr = rect.width / rect.height;
      let dw, dh;
      if (rr > ar) { dh = rect.height; dw = dh * ar; } else { dw = rect.width; dh = dw / ar; }
      const u = (e.clientX - rect.left - (rect.width - dw) / 2) / dw;
      const vv = (e.clientY - rect.top - (rect.height - dh) / 2) / dh;
      if (u < -.02 || u > 1.02 || vv < -.02 || vv > 1.02) return;
      const hex = MW.Stage?.compositeTools?.sampleKeyColor?.(st.video, Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, vv)));
      if (!hex) return MW.toast('这一帧还没有画面，先播放或等画面加载后再取色', 'warn', 2200);
      const cur = selectedVideo(); if (!cur) return;
      const d = videoKeyDraftOf(cur);
      d.key = 'custom'; d.keycolor = hex;
      videoKeyPicking = false;
      wrap.classList.remove('is-picking');
      refreshVideoKeyControls();
      MW.toast('已吸取抠像颜色 ' + hex.toUpperCase(), 'ok', 1800);
    }, true);
    const kick = () => {
      const st = videoKeyPreview;
      if (!st || st.video !== video) return;
      cancelAnimationFrame(st.raf); st.raf = 0;
      videoKeyPaint();
      if (!video.paused && !video.ended) st.raf = requestAnimationFrame(videoKeyLoop);
    };
    for (const ev of ['loadedmetadata', 'loadeddata', 'seeked', 'play', 'pause', 'timeupdate', 'progress', 'error']) video.addEventListener(ev, kick);
    const toggle = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (video.paused || video.ended) video.play().catch(() => {});
      else video.pause();
    };
    canvas.addEventListener('click', toggle);
    const btn = wrap.querySelector('[data-video-keyplay]');
    if (btn) btn.addEventListener('click', toggle);
    kick();
  }
  function refreshVideoKeyControls() {
    const v = selectedVideo();
    if (!v) return;
    const root = rootEl();
    const d = videoKeyDraftOf(v);
    const select = root.querySelector('[data-video-key="key"]');
    if (select) select.value = d.key;
    const color = root.querySelector('[data-video-key="keycolor"]');
    if (color) { color.value = d.keycolor; color.disabled = d.key !== 'custom'; }
    for (const k of ['tolerance', 'softness', 'spill', 'edge', 'feather']) {
      const el = root.querySelector(`[data-video-key="${k}"]`);
      if (el) el.value = String(d[k]);
      const out = root.querySelector(`[data-video-key-val="${k}"]`);
      if (out) out.textContent = String(d[k]);
    }
    const badge = root.querySelector('[data-video-key-badge]');
    if (badge) badge.textContent = d.key === 'none' ? '未启用' : '已启用';
    const pick = root.querySelector('[data-video-key-pick]');
    if (pick) { pick.classList.toggle('on', videoKeyPicking); pick.textContent = videoKeyPicking ? '点击画面…' : '画面取色'; }
    videoKeyPaint();
  }
  function videoList(){
    let list = S.videos || [];
    const q = (S.q || '').trim();
    if (q) {
      const low = q.toLowerCase();
      list = list.filter(v => String(v.name).toLowerCase().includes(low) || String(v.path || '').toLowerCase().includes(low));
    }
    return list;
  }
  function selectedVideo(){ return videoList().find(v => v.path === S.videoSel) || null; }
  function videoCardHTML(v, i){
    const sel = S.videoSel === v.path ? 'sel' : '';
    const url = videoURL(v);
    return `<button class="en-card en-video-card ${sel}" data-video-card="${esc(v.path)}" draggable="true" title="${esc(v.path)}">
      <div class="head en-card-head"><span class="en-card-kind" style="--kind:${(TYPE_META.Video || {}).color || '#d4529c'}"></span><span class="en-card-title">${esc(v.name)}</span>${cardKindTag('Video', '')}${v.mb ? `<span class="en-video-meta">${esc(String(v.mb))} MB</span>` : ''}${v.mute ? '<span class="en-video-meta">静音</span>' : ''}${v.loop === 'pingpong' ? '<span class="en-video-meta">倒退循环</span>' : v.loop === 'loop' ? '<span class="en-video-meta">从头循环</span>' : ''}</div>
      <div class="body"><video muted preload="metadata" playsinline src="${esc(url)}#t=0.1" tabindex="-1"></video><span class="en-video-play">${icon('play')}</span></div>
    </button>`;
  }
  function videoBody(t){
    const list = videoList(), total = (S.videos || []).length;
    return `${toolbarHTML(t, list.length, '搜索视频名…')}
      <div class="en-grid-wrap">
        <div class="en-grid">
          ${list.length ? list.map(videoCardHTML).join('') : (MW.UIState ? MW.UIState.emptyHTML({ icon: 'film', title: total ? '没有匹配的视频' : '还没有视频', text: total ? '换个关键词或清空筛选。' : '点下方「导入视频」添加，或把视频文件拖进来。', className: 'en-empty' }) : `<div class="en-empty">${total ? '没有匹配的视频' : '还没有视频，点下方「导入视频」添加'}</div>`)}
        </div>
      </div>`;
  }
  function videoPropsHTML(t, v){
    if (!v) return group('基本信息', [row('类型', "'Video'"), row('提示', '从中间选一个视频')]);
    const d = videoKeyDraftOf(v);
    const keyOpts = [['none', '不抠像'], ['green', '绿幕'], ['blue', '蓝幕'], ['custom', '自定义颜色']];
    const rangeRow = (label, key, lo = 0, hi = 100) => `<div class="en-row"><label>${esc(label)}</label>
      <input class="en-range" type="range" min="${lo}" max="${hi}" step="1" data-video-key="${key}" value="${esc(String(d[key]))}">
      <span class="val mono" data-video-key-val="${key}">${esc(String(d[key]))}</span></div>`;
    return group('基本信息', [
      row('类型', "'Video'"),
      `<div class="en-row en-video-rename-row"><label>名称</label>
        <input class="en-input en-video-name" id="enVideoName" value="${esc(v.name)}" maxlength="120" aria-label="视频名称" title="修改后点「应用」；不写扩展名会自动沿用原扩展名">
        <button class="mini primary" data-video-rename title="保存名称，并同步剧本里对这个视频的引用">应用</button></div>`,
      row('路径', v.path),
      row('大小', v.mb ? `${v.mb} MB` : '—'),
      row('提示', '双击卡片预览播放，再双击停止；插入用右键或下方「插入视频」'),
      `<div class="en-row en-video-bg-row"><label>预览背景</label><span class="en-video-bgseg" role="group" aria-label="视频预览底色">${VIDEO_BG_MODES.map(([val, label]) => `<button type="button" class="mini${videoBgMode() === val ? ' on' : ''}" data-video-bg="${val}" aria-pressed="${videoBgMode() === val ? 'true' : 'false'}" title="切换透明底预览底色">${label}</button>`).join('')}</span></div>`,
    ]) + group('播放设置', [
      `<div class="en-row"><label>静音</label><label class="en-video-mute"><input type="checkbox" data-video-asset="mute" ${d.mute ? 'checked' : ''}> 拖入时间轴后始终静音</label></div>`,
      `<div class="en-row"><label>循环</label><select class="en-select" data-video-asset="loop">${[['none', '不循环'], ['loop', '从头循环'], ['pingpong', '倒退循环']].map(([val, label]) => `<option value="${val}" ${d.loop === val ? 'selected' : ''}>${label}</option>`).join('')}</select></div>`,
      '<div class="form-note">设置会写进这个视频素材：拖入时间轴或插入时自动带上；不循环=播一遍，倒退循环=播到末尾倒放再正放往复，从头循环=播完从头重播。选择循环后可把片段往右无限拉长。</div>',
    ]) + group('超级键 · Ultra Key', [
      `<div class="en-row"><label>快捷预设</label><span class="en-video-key-actions" role="group" aria-label="抠像快捷预设"><button type="button" class="mini" data-video-key-preset="none">不抠像</button><button type="button" class="mini" data-video-key-preset="green">绿幕</button><button type="button" class="mini" data-video-key-preset="blue">蓝幕</button><button type="button" class="mini" data-video-key-preset="black">黑底去色</button></span></div>`,
      `<div class="en-row"><label>状态</label><span class="en-video-key-badge" data-video-key-badge>${d.key === 'none' ? '未启用' : '已启用'}</span></div>`,
      `<div class="en-row"><label>抠像方式</label><select class="en-select" data-video-key="key">${keyOpts.map(([v0, t0]) => `<option value="${v0}" ${d.key === v0 ? 'selected' : ''}>${t0}</option>`).join('')}</select></div>`,
      `<div class="en-row"><label>抠像颜色</label><span class="en-video-keycolor-row"><input class="en-input en-video-keycolor" type="color" data-video-key="keycolor" value="${esc(d.keycolor)}" ${d.key === 'custom' ? '' : 'disabled'}><button type="button" class="mini" data-video-key-pick title="在预览画面上点一下，吸取要抠除的背景色">画面取色</button><button type="button" class="mini" data-video-key-auto title="自动取画面四边的背景主色">自动取色</button></span></div>`,
      rangeRow('容差', 'tolerance'),
      rangeRow('柔边', 'softness'),
      rangeRow('边缘收缩', 'edge', -100, 100),
      rangeRow('边缘羽化', 'feather'),
      rangeRow('溢色抑制', 'spill'),
      `<div class="en-row"><label>操作</label><span class="en-video-key-actions"><button class="mini primary" data-video-key-apply>应用超级键</button><button class="mini" data-video-key-clear>关闭超级键</button></span></div>`,
      '<div class="form-note">色度抠像：容差控制幕布色范围，柔边控制边缘过渡；边缘收缩正值去绿边、负值保留发丝；溢色抑制中和边缘残绿。应用后会写进视频素材并同步到剧本引用；只影响预览与出片，不改原视频文件。</div>',
    ]);
  }
  function videoRightHTML(t){
    const v = selectedVideo();
    const d = v ? videoKeyDraftOf(v) : null;
    const keyed = !!(d && d.key && d.key !== 'none');
    return `<aside class="en-right">
      <div class="en-canvas en-video-canvas" id="enCanvas">
        <div class="cv-viewport en-video-keyview${keyed ? ' is-keyed' : ''}" data-video-bg="${videoBgMode()}">
          ${v ? `<video class="en-video-preview" controls preload="metadata" playsinline src="${esc(videoURL(v))}"></video>
            <canvas class="en-video-keyed" data-video-keyed ${keyed ? '' : 'hidden'}></canvas>
            <button type="button" class="en-video-keyplay" data-video-keyplay ${keyed ? '' : 'hidden'} title="播放/暂停抠像预览">${icon('play')}</button>` : `<div class="cv-empty">选一个视频后在此预览</div>`}
        </div>
        <div class="cv-hint">${v ? esc(v.name) + (keyed ? ' · 超级键预览（点击画面播放/暂停）' : '') : '视频预览'}</div>
      </div>
      <div class="en-props" id="enProps">${videoPropsHTML(t, v)}</div>
    </aside>`;
  }

  function bindVideo() {
    const root = rootEl();
    if (!root) return;
    // 视频页：卡片选择/双击预览/拖到时间轴；双击只预览，不自动插入。
    root.querySelectorAll('[data-video-card]').forEach((el) => {
      const path = el.dataset.videoCard;
      const v = (S.videos || []).find((x) => x.path === path) || { name: path, path };
      el.onclick = () => { if (S.videoSel === path) return; S.videoSel = path; render(); };
      // 双击视频卡片在右侧预览播放；再双击停止当前所有播放，不自动插入时间轴/剧本。
      el.ondblclick = () => {
        if (mediaPreviewActive()) { stopAllPlayback(); MW.toast('已停止所有播放', 'ok', 1400); return; }
        S.videoSel = path; render();
        root.querySelector('.en-video-preview')?.play?.().catch?.(() => {});
      };
      el.ondragstart = (e) => {
        if (!MW.VideoLibrary.writeAssetDrag(e, { kind: 'video', name: v.name, path: v.path })) return;
        el.classList.add('is-dragging');
      };
      el.ondragend = () => { el.classList.remove('is-dragging'); if (MW.S.ui?.dragAsset?.path === v.path) MW.S.ui.dragAsset = null; };
      el.oncontextmenu = (e) => {
        e.preventDefault();
        S.videoSel = path; render();
        MW.showContext(e.clientX, e.clientY, [
          { label: '插入为背景视频', icon: 'film', action: () => MW.Timeline?.openAddVideo?.('video.bg', v.path) },
          { label: '插入为整屏视频', icon: 'play', action: () => MW.Timeline?.openAddVideo?.('video.play', v.path) },
          { label: '插入为画中画', icon: 'copy', action: () => MW.Timeline?.openAddVideo?.('video.insert', v.path) },
          { sep: true },
          { label: '复制路径', icon: 'copy', action: () => copyText(v.path) },
          { label: '重命名', icon: 'pencil-line', kbd: 'F2', action: () => { const inp = root.querySelector('#enVideoName'); if (inp) { inp.focus(); inp.select(); } } },
          { label: '删除视频', icon: 'trash', kbd: 'Delete', danger: true, action: () => deleteVideo(path) },
        ]);
      };
    });
    const videoUpload = root.querySelector('[data-video-upload]');
    const videoFile = root.querySelector('[data-video-file]');
    if (videoUpload && videoFile) {
      videoUpload.onclick = () => videoFile.click();
      videoFile.onchange = async () => {
        const files = Array.from(videoFile.files || []);
        if (!files.length) return;
        videoUpload.disabled = true;
        let done = 0, failed = [];
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          videoUpload.textContent = `导入 ${i + 1}/${files.length}`;
          try { await MW.VideoLibrary.upload(file); done++; }
          catch (e) { failed.push(`${file.name}：${e.message}`); }
        }
        videoFile.value = '';
        videoUpload.disabled = false;
        if (done) MW.toast(`已加入 ${done} 个视频` + (failed.length ? `，${failed.length} 个失败` : ''), failed.length ? 'warn' : 'ok');
        if (failed.length) MW.toast(failed.slice(0, 2).join('；') + (failed.length > 2 ? '…' : ''), 'err', 4200);
        await refreshVideoList(true);
      };
    }
    const videoRefresh = root.querySelector('[data-video-refresh]');
    if (videoRefresh) videoRefresh.onclick = () => { refreshVideoList(true).then(() => MW.toast('视频列表已刷新', 'ok', 1200)); };
    const videoInsert = root.querySelector('[data-video-insert]');
    const videoSelected = selectedVideo();
    if (videoInsert && videoSelected) videoInsert.onclick = () => MW.Timeline?.openAddVideo?.('video.bg', videoSelected.path);
    const videoCopy = root.querySelector('[data-video-copy]');
    if (videoCopy && videoSelected) videoCopy.onclick = () => copyText(videoSelected.path);
    const videoNameInput = root.querySelector('#enVideoName');
    const videoRenameBtn = root.querySelector('[data-video-rename]');
    if (videoNameInput && videoRenameBtn && videoSelected) {
      const submitRename = () => { if (videoRenameBtn.dataset.busy) return; videoRenameBtn.dataset.busy = '1'; renameVideo(videoSelected.path, videoNameInput.value).finally(() => { delete videoRenameBtn.dataset.busy; }); };
      videoRenameBtn.onclick = submitRename;
      videoNameInput.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') { e.preventDefault(); submitRename(); }
        else if (e.key === 'Escape') { videoNameInput.value = videoSelected.name; videoNameInput.blur(); }
      });
    }
    root.querySelectorAll('[data-video-key-preset]').forEach((btn) => {
      btn.onclick = () => {
        const v = selectedVideo(); if (!v) return;
        const d = videoKeyDraftOf(v);
        const mode = btn.dataset.videoKeyPreset;
        if (mode === 'none') { d.key = 'none'; }
        else if (mode === 'green') { Object.assign(d, { key: 'green', keycolor: '#00b140', tolerance: 42, softness: 16, spill: 35, edge: 8, feather: 12 }); }
        else if (mode === 'blue') { Object.assign(d, { key: 'blue', keycolor: '#0047bb', tolerance: 42, softness: 16, spill: 30, edge: 8, feather: 12 }); }
        else if (mode === 'black') { Object.assign(d, { key: 'custom', keycolor: '#000000', tolerance: 24, softness: 18, spill: 0, edge: 0, feather: 10 }); }
        refreshVideoKeyControls();
        MW.toast(mode === 'none' ? '已设为不抠像，点「应用超级键」生效' : `已套用「${btn.textContent}」预设，可微调滑块后点「应用超级键」`, 'ok', 1800);
      };
    });
    root.querySelectorAll('[data-video-key]').forEach((el) => {
      const update = () => {
        const v = selectedVideo(); if (!v) return;
        const d = videoKeyDraftOf(v), k = el.dataset.videoKey;
        if (k === 'key') d.key = el.value;
        else if (k === 'keycolor') d.keycolor = el.value;
        else if (k === 'edge') d[k] = Math.max(-100, Math.min(100, Math.round(Number(el.value) || 0)));
        else d[k] = Math.max(0, Math.min(100, Math.round(Number(el.value) || 0)));
        refreshVideoKeyControls();
      };
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });
    root.querySelectorAll('[data-video-asset]').forEach((el) => {
      el.onchange = () => {
        const v = selectedVideo(); if (!v) return;
        const d = videoKeyDraftOf(v), k = el.dataset.videoAsset;
        if (k === 'mute') d.mute = !!el.checked;
        else if (k === 'loop') d.loop = ['none', 'loop', 'pingpong'].includes(el.value) ? el.value : 'none';
        saveVideoAssetPrefs(v, '保存视频播放设置');
      };
    });
    const videoKeyApply = root.querySelector('[data-video-key-apply]');
    if (videoKeyApply) videoKeyApply.onclick = () => {
      if (videoKeyApply.dataset.busy) return;
      videoKeyApply.dataset.busy = '1';
      applyVideoSuperkey().finally(() => { delete videoKeyApply.dataset.busy; });
    };
    const videoKeyClear = root.querySelector('[data-video-key-clear]');
    if (videoKeyClear) videoKeyClear.onclick = () => {
      const v = selectedVideo(); if (!v) return;
      const d = videoKeyDraftOf(v);
      d.key = 'none';
      refreshVideoKeyControls();
      if (videoKeyClear.dataset.busy) return;
      videoKeyClear.dataset.busy = '1';
      applyVideoSuperkey().finally(() => { delete videoKeyClear.dataset.busy; });
    };
    const videoKeyAuto = root.querySelector('[data-video-key-auto]');
    if (videoKeyAuto) videoKeyAuto.onclick = () => {
      const st = videoKeyPreview, v = selectedVideo();
      if (!st || !v) return;
      const hex = MW.Stage?.compositeTools?.sampleKeyBorder?.(st.video);
      if (!hex) return MW.toast('这一帧还没有画面，先播放或等画面加载后再取色', 'warn', 2200);
      const d = videoKeyDraftOf(v);
      d.key = 'custom'; d.keycolor = hex;
      videoKeyPicking = false;
      root.querySelector('.en-video-keyview')?.classList.remove('is-picking');
      refreshVideoKeyControls();
      MW.toast('已取画面边缘背景色 ' + hex.toUpperCase(), 'ok', 1800);
    };
    const videoKeyPick = root.querySelector('[data-video-key-pick]');
    if (videoKeyPick) videoKeyPick.onclick = () => {
      if (!videoKeyPreview) return;
      videoKeyPicking = !videoKeyPicking;
      const wrap = root.querySelector('.en-video-keyview');
      if (wrap) wrap.classList.toggle('is-picking', videoKeyPicking);
      videoKeyPick.classList.toggle('on', videoKeyPicking);
      videoKeyPick.textContent = videoKeyPicking ? '点击画面…' : '画面取色';
      if (videoKeyPicking) MW.toast('在左侧视频画面上点一下，吸取要抠除的背景颜色', 'info', 2600);
    };
    root.querySelectorAll('button[data-video-bg]').forEach((btn) => {
      btn.onclick = () => setVideoPreviewBg(btn.dataset.videoBg);
    });
    setupVideoKeyPreview();
  }
  function videoFooterHTML() {
    const v = selectedVideo();
    return `<footer class="en-actions en-newbar">
        <input type="file" hidden multiple accept=".mp4,.m4v,.webm,.mov,.mkv" data-video-file>
        <button class="variant primary" data-video-upload title="选择本机视频导入，进度在页面内提示">${icon('film')}导入视频</button>
        <button class="variant" data-video-refresh title="重新读取工程目录里的视频">${icon('refresh')}刷新</button>
        <span class="sp"></span>
        ${v ? `<button class="variant" data-video-insert title="把选中视频插入当前时间轴">${icon('plus')}插入视频</button>
        <button class="variant" data-video-copy title="复制视频路径">${icon('copy')}复制路径</button>` : ''}
        <span class="status">${v ? '已选：' + esc(v.name) : '未选视频'}</span>
      </footer>`;
  }
  function handleVideoKey(e, t0) {
    if (!t0 || t0.type !== 'Video') return false;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return true;
    const root = rootEl();
    if (e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey && S.videoSel) {
      const inp = root.querySelector('#enVideoName');
      if (inp) { e.preventDefault(); inp.focus(); inp.select(); }
      return true;
    }
    if (e.key === 'Delete' && !e.ctrlKey && !e.altKey && !e.metaKey && S.videoSel) {
      e.preventDefault();
      void deleteVideo(S.videoSel);
      return true;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const list = videoList();
      if (!list.length) return true;
      const idx = Math.max(0, list.findIndex((v) => v.path === S.videoSel));
      const nx = Math.max(0, Math.min(list.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)));
      S.videoSel = list[nx].path;
      render();
      root.querySelector(`.en-card[data-video-path="${CSS.escape(S.videoSel)}"]`)?.scrollIntoView({ block: 'nearest' });
      e.preventDefault();
    }
    return true;
  }
    return { refreshVideoList, videoList, selectedVideo, videoURL, videoBody, videoFooterHTML, videoRightHTML, bindVideo, handleVideoKey, deleteVideo };
  }

  MW.Features.EchoNormal.createVideoPage = createVideoPage;
})();
