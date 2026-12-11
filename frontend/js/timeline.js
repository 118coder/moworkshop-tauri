/* 摸工坊 · 时间轴 */
(function () {
  'use strict';
  const MW = window.MW;
  const { clamp, esc, fmtTime } = MW;

  let zoom = Number(localStorage.getItem('mw.tlZoom') || 64);
  let rulerEl, lanesEl, gutterEl, contentEl, playheadEl, scrollEl;
  let dragging = null;
  let selectedClip = null;

  const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;

  function lanes() {
    const pro = MW.S.ui.timelineMode === 'pro' && MW.S.mode !== 'simple';
    if (!pro) return [
      { id: 'chapter', name: '章节', icon: 'book', h: 26 },
      { id: 'dialog', name: '台词', icon: 'bubble', h: 34 },
      { id: 'audio', name: '声音', icon: 'music', h: 30 },
    ];
    const chars = [];
    (MW.S.tl ? MW.S.tl.segments : []).forEach((s) => (s.scene.sprites || []).forEach((sp) => { if (!chars.includes(sp.name)) chars.push(sp.name); }));
    return [
      { id: 'chapter', name: '章节', icon: 'book', h: 22 },
      { id: 'dialog', name: '台词', icon: 'bubble', h: 26 },
      { id: 'bg', name: '背景', icon: 'image', h: 22 },
      ...chars.slice(0, 3).map((c) => ({ id: 'sp:' + c, name: c, icon: 'user', h: 22 })),
      { id: 'prop', name: '道具', icon: 'wand', h: 20 },
      { id: 'music', name: '音乐', icon: 'music', h: 22 },
      { id: 'sfx', name: '音效', icon: 'volume', h: 20 },
      { id: 'fx', name: '镜头特效', icon: 'camera', h: 20 },
      { id: 'title', name: '标题', icon: 'text', h: 18 },
    ];
  }

  function init() {
    rulerEl = MW.$('#tlRuler');
    lanesEl = MW.$('#tlLanes');
    gutterEl = MW.$('#tlGutter');
    contentEl = MW.$('#tlContent');
    playheadEl = MW.$('#playhead');
    scrollEl = MW.$('#tlScroll');
    bind();
    MW.on('compiled', render);
    MW.on('selection', () => { markSelected(); scrollToTime(true); });
    MW.on('tick', tick);
    MW.on('doc', render);
    MW.on('mode', render);
    MW.on('view', render);
    render();
  }

  function totalFrames() { return MW.S.tl ? MW.S.tl.totalFrames : 0; }
  function pxPerFrame() { return zoom / (MW.S.tl ? MW.S.tl.fps : 30); }
  function frameToX(f) { return f * pxPerFrame(); }
  function xToFrame(x) { return Math.round(x / pxPerFrame()); }
  function contentWidth() { return Math.max(scrollEl.clientWidth, frameToX(totalFrames()) + 160); }

  /* ---------------- 吸附 ---------------- */
  // 候选：播放头 + 每个片段的起止帧；阈值按 6px 折算成帧，所以缩放越小吸附范围越大
  function snapFrames(f) {
    if (!MW.S.ui.snap) return f;
    const ppf = pxPerFrame();
    if (!ppf) return f;
    const thr = 6 / ppf;
    const cands = [MW.S.time];
    ((MW.S.tl && MW.S.tl.segments) || []).forEach((s) => {
      if ((s.frames || 0) <= 0) return;
      cands.push(s.start, s.end);
    });
    let best = null, bestD = Infinity;
    cands.forEach((c) => {
      const d = Math.abs(c - f);
      if (d < thr && d < bestD) { bestD = d; best = c; }
    });
    if (best == null) { hideSnapLine(); return f; }
    showSnapLine(best);
    return Math.round(best);
  }

  function showSnapLine(frame) {
    if (!contentEl) return;
    let el = contentEl.querySelector('.snap-line');
    if (!el) {
      el = document.createElement('div');
      el.className = 'snap-line';
      // 位置/颜色/层级全部交给 timeline.css 的 .snap-line；这里只保定位方式，left 由下面按帧写
      el.style.cssText = 'position:absolute';
      contentEl.appendChild(el);
    }
    el.style.left = frameToX(frame) + 'px';
  }

  function hideSnapLine() {
    if (!contentEl) return;
    const el = contentEl.querySelector('.snap-line');
    if (el) el.remove();
  }

  function chooseStep() {
    const fps = MW.S.tl ? MW.S.tl.fps : 30;
    const candidates = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 180, 300, 600, 1200];
    return candidates.find((s) => s * zoom >= 54) || 120;
  }

  function render() {
    if (!rulerEl) return;
    const tl = MW.S.tl;
    const w = contentWidth();
    contentEl.style.width = w + 'px';
    const layerDefs = lanes();
    // gutter
    gutterEl.innerHTML = '<div class="ruler-spacer"></div>' + layerDefs.map((l) =>
      `<div class="lane-label" style="height:${l.h}px;flex-basis:${l.h}px">${icon(l.icon)}<span>${esc(l.name)}</span></div>`).join('');

    if (!tl || !tl.segments.length) {
      rulerEl.innerHTML = '';
      lanesEl.innerHTML = '<div class="tl-empty">写第一句台词后，这里会长出可拖的时间轴</div>';
      playheadEl.style.left = '0px';
      return;
    }
    // ruler
    const step = chooseStep();
    const fps = tl.fps;
    let ticks = '';
    const totalSec = tl.totalFrames / fps;
    for (let s = 0; s <= totalSec + step; s += step) {
      const major = Math.abs(s % (step * 4)) < 0.001;
      const x = s * zoom;
      ticks += `<div class="tick ${major ? 'major' : ''}" style="left:${x}px">${major ? `<span>${fmtTick(s)}</span>` : ''}</div>`;
    }
    const chapters = (tl.chapters && tl.chapters.length) ? tl.chapters : [{ title: (MW.S.source && MW.S.source.episode) || '全片', start: 0, end: tl.totalFrames, line: 0 }];
    chapters.forEach((c) => {
      const x = frameToX(c.start), ww = Math.max(30, frameToX(c.end - c.start));
      ticks += `<div class="chapter-span" style="left:${x}px;width:${ww}px">${esc(c.title)}</div>`;
    });
    rulerEl.innerHTML = ticks;

    // lanes
    const segs = tl.segments;
    const html = layerDefs.map((lane) => {
      const clips = clipsFor(lane.id, segs);
      const fill = clips || '<div class="lane-empty">本集没有该类片段</div>';
      return `<div class="tl-lane" style="height:${lane.h}px" data-lane="${esc(lane.id)}">${fill}</div>`;
    }).join('');
    lanesEl.innerHTML = html;
    markSelected();
    tick();
    // 轨道名在 .tl-gutter、轨道条在 .tl-scroll，两个兄弟节点：纵向滚动必须同步，否则名与条错行
    if (!scrollEl._syncBound) {
      scrollEl._syncBound = true;
      scrollEl.addEventListener('scroll', () => { if (gutterEl) gutterEl.scrollTop = scrollEl.scrollTop; }, { passive: true });
    }
  }

  function fmtTick(s) {
    if (zoom < 40) return s >= 60 ? Math.floor(s / 60) + 'm' : Math.round(s) + 's';
    if (s < 60) return Math.round(s) + 's';
    return Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
  }

  function clipHTML(seg, opts = {}) {
    const x = frameToX(seg.start);
    const w = Math.max(5, frameToX(Math.max(1, seg.frames)));
    const cls = ['clip', opts.cls || ''].filter(Boolean).join(' ');
    const colorVar = opts.color ? `--speaker-color:${opts.color};` : '';
    const label = opts.label || seg.label;
    const detach = MW.getOv(seg.line).offset ? '<span class="detach-mark"></span>' : '';
    // 缩略图太多会拖慢渲染；句数多的时候只画色块（原来这里引用了外层不存在的 segs，放大到 >80 会 ReferenceError）
    const thumb = opts.thumb && w > 64 && zoom > 80 && (((MW.S.tl && MW.S.tl.segments) || []).length < 220);
    return `<div class="${cls}" data-line="${seg.line}" style="left:${x}px;width:${w}px;${colorVar}" title="${esc(label)} · ${esc(fmtTime(seg.start, MW.S.tl.fps))}">
      ${thumb ? `<canvas width="160" height="90"></canvas>` : ''}
      <span class="cl-label">${esc(label)}</span>${detach}
      ${opts.trim !== false ? '<span class="trim" data-trim="1"></span>' : ''}
    </div>`;
  }

  function clipsFor(lane, segs) {
    const tl = MW.S.tl;
    const byIndex = (i) => tl.segments[i];
    const fps = tl.fps;
    if (lane === 'chapter') {
      const chapters = (tl.chapters && tl.chapters.length) ? tl.chapters : [{ title: (MW.S.source && MW.S.source.episode) || '全片', start: 0, end: tl.totalFrames, line: 0 }];
      return chapters.map((c) =>
        `<div class="clip title" data-line="${c.line || 0}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(c.end - c.start))}px" title="${esc(c.title)}">
          <span class="cl-label">${esc(c.title)}</span></div>`).join('');
    }
    if (lane === 'dialog') {
      return segs.filter((s) => s.kind === 'dialog' && s.frames > 0).map((s) => {
        const speaker = s.dialogue && s.dialogue.speakers[0];
        return clipHTML(s, { cls: 'dialog' + (zoom > 54 ? ' thumbnail' : ''), color: speaker ? speaker.color : '', thumb: true });
      }).join('');
    }
    if (lane === 'audio') {
      let out = '';
      let musicStart = null, musicName = null;
      segs.forEach((s, i) => {
        if (s.scene.music !== musicName) {
          if (musicName && musicStart != null) out += `<div class="clip music" data-line="${byIndex(musicStart).line}" style="left:${frameToX(byIndex(musicStart).start)}px;width:${Math.max(8, frameToX(s.start - byIndex(musicStart).start))}px"><span class="cl-label">♪ ${esc(musicName)}</span></div>`;
          musicName = s.scene.music; musicStart = s.scene.music ? i : null;
        }
        (s.scene.sfx || []).forEach((n, k) => {
          out += `<div class="clip sfx" data-line="${s.line}" style="left:${frameToX(s.start) + k * 3}px;width:${Math.max(6, zoom * .28)}px" title="音效 ${esc(n)}"><span class="cl-label">${esc(n)}</span></div>`;
        });
      });
      const last = segs[segs.length - 1];
      if (musicName && musicStart != null) out += `<div class="clip music" data-line="${byIndex(musicStart).line}" style="left:${frameToX(byIndex(musicStart).start)}px;width:${Math.max(8, frameToX(last.end - byIndex(musicStart).start))}px"><span class="cl-label">♪ ${esc(musicName)}</span></div>`;
      return out;
    }
    if (lane === 'bg') {
      let out = '';
      let start = null, key = null;
      segs.forEach((s, i) => {
        const k = s.scene.background ? s.scene.background.key : '(空)';
        if (k !== key) {
          if (key) out += `<div class="clip bg" data-line="${byIndex(start).line}" style="left:${frameToX(byIndex(start).start)}px;width:${Math.max(8, frameToX(s.start - byIndex(start).start))}px" title="${esc(key)}"><span class="cl-label">${esc(key)}</span></div>`;
          key = k; start = i;
        }
      });
      if (key) out += `<div class="clip bg" data-line="${byIndex(start).line}" style="left:${frameToX(byIndex(start).start)}px;width:${Math.max(8, frameToX(tl.totalFrames - byIndex(start).start))}px"><span class="cl-label">${esc(key)}</span></div>`;
      return out;
    }
    if (lane.startsWith('sp:')) {
      const name = lane.slice(3);
      let out = '';
      let start = null;
      segs.forEach((s) => {
        const present = (s.scene.sprites || []).some((x) => x.name === name);
        if (present && start == null) start = s;
        if (!present && start) { out += clipHTML(start, { cls: 'fx', trim: false, label: start.name + ' · ' + name }); start = null; }
      });
      if (start) out += clipHTML(start, { cls: 'fx', trim: false, label: name });
      return out;
    }
    if (lane === 'prop') return segs.filter((s) => (s.scene.props || []).length).map((s) => clipHTML(s, { cls: 'title', trim: false, label: s.scene.props.map((p) => p.name).join('、') })).join('');
    if (lane === 'music') return clipsFor('audio', segs).replace(/class="clip sfx"/g, 'class="clip music"');
    if (lane === 'sfx') {
      return segs.filter((s) => (s.scene.sfx || []).length).map((s) => clipHTML(s, { cls: 'sfx', trim: false, label: s.scene.sfx.map((n) => String(n).split('/').pop()).join('、') })).join('');
    }
    if (lane === 'fx') {
      return segs.filter((s) => s.kind === 'extension' && ['fx', 'camera', 'weather'].includes((s.raw.match(/^<(\w+)>/) || [])[1])).map((s) => clipHTML(s, { cls: 'fx', trim: false })).join('');
    }
    if (lane === 'title') return segs.filter((s) => s.scene.title).map((s) => clipHTML(s, { cls: 'title', trim: false })).join('');
    return '';
  }

  function markSelected() {
    const line = MW.S.selection.line;
    MW.$$('.clip', lanesEl).forEach((el) => el.classList.toggle('selected', Number(el.dataset.line) === line));
  }

  function tick() {
    if (!playheadEl) return;
    const x = frameToX(MW.S.time);
    playheadEl.style.left = x + 'px';
    const cur = MW.$('#timeCur'); if (cur) cur.textContent = fmtTime(MW.S.time, MW.S.tl ? MW.S.tl.fps : 30);
    const tot = MW.$('#timeTotal'); if (tot) tot.textContent = fmtTime(totalFrames(), MW.S.tl ? MW.S.tl.fps : 30);
    const ft = MW.$('#frameTag'); if (ft) ft.textContent = '帧 ' + Math.round(MW.S.time);
    if (MW.S.playing) scrollToTime(false);
  }

  function scrollToTime(center) {
    if (!scrollEl) return;
    const x = frameToX(MW.S.time);
    const viewW = scrollEl.clientWidth;
    if (!viewW) return;
    if (center) {
      if (x < scrollEl.scrollLeft + 40 || x > scrollEl.scrollLeft + viewW - 40) scrollEl.scrollLeft = Math.max(0, x - viewW * .35);
    } else {
      if (x > scrollEl.scrollLeft + viewW - 80) scrollEl.scrollLeft = x - viewW * .2;
      if (x < scrollEl.scrollLeft) scrollEl.scrollLeft = Math.max(0, x - 40);
    }
  }

  /* ---------------- 交互 ---------------- */
  function bind() {
    // 标尺：点击/拖动定位
    rulerEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.chapter-span')) return;
      const x = e.clientX - rulerEl.getBoundingClientRect().left + scrollEl.scrollLeft;
      // ruler 是 sticky，left 已在 content 内；改用 content 坐标
      const cx = e.clientX - contentEl.getBoundingClientRect().left;
      const frame = clamp(xToFrame(cx), 0, Math.max(0, totalFrames() - 1));
      MW.pause();
      MW.seekFrame(frame);
      dragging = { kind: 'seek' };
      rulerEl.setPointerCapture(e.pointerId);
    });
    rulerEl.addEventListener('pointermove', (e) => {
      if (!dragging || dragging.kind !== 'seek') return;
      const cx = e.clientX - contentEl.getBoundingClientRect().left;
      MW.seekFrame(xToFrame(cx));
    });
    rulerEl.addEventListener('pointerup', () => { dragging = null; });

    // 点击 clip / 右侧把手裁剪 / 专业模式拖动
    lanesEl.addEventListener('pointerdown', (e) => {
      const clip = e.target.closest('.clip');
      if (!clip) return;
      const line = Number(clip.dataset.line);
      if (!line) return;
      e.preventDefault();
      if (MW.S.playing) MW.pause();
      MW.selectLine(line, { seek: true });
      const trim = e.target.closest('.trim');
      const rect = clip.getBoundingClientRect();
      dragging = {
        kind: trim ? 'trim' : 'clip', line, clip, startX: e.clientX,
        startLeft: rect.left, startW: rect.width, moved: false,
        offset: MW.getOv(line).offset || 0,
      };
      clip.setPointerCapture(e.pointerId);
    });
    lanesEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - dragging.startX;
      if (Math.abs(dx) > 3) dragging.moved = true;
      if (!dragging.moved) return;
      if (dragging.kind === 'trim') {
        const w = Math.max(8, dragging.startW + dx);
        dragging.clip.style.width = w + 'px';
        const frames = Math.max(2, Math.round(xToFrame(w)));
        showTip(dragging.clip, fmtDurationFrames(frames));
        dragging.frames = frames;
      } else if (dragging.kind === 'clip' && MW.S.ui.timelineMode === 'pro') {
        dragging.clip.style.transform = `translateX(${dx}px)`;
        const frames = snapFrames(Math.round(xToFrame(dx)));
        showTip(dragging.clip, (frames >= 0 ? '+' : '') + frames + 'f · 脱离轨道');
        dragging.offsetNew = frames;
      }
    });
    lanesEl.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      const d = dragging; dragging = null;
      hideTip();
      hideSnapLine();
      if (!d.moved) return;
      if (d.kind === 'trim') {
        const frames = d.frames || Math.round(xToFrame(d.clip.style.width));
        MW.setOv(d.line, { duration: clamp(Math.round(frames), 2, 60 * 60 * 30) }, { label: '改时长' });
        MW.toast(`本句时长改为 ${(frames / (MW.S.tl.fps || 30)).toFixed(2)} 秒`);
      } else if (d.kind === 'clip' && d.offsetNew != null) {
        MW.setOv(d.line, { offset: d.offsetNew || undefined }, { label: '移动片段' });
        MW.toast(d.offsetNew ? `片段已脱离轨道 ${d.offsetNew} 帧` : '片段已回到轨道');
        render();
      }
    });
    lanesEl.addEventListener('pointercancel', () => { dragging = null; hideTip(); hideSnapLine(); });
    lanesEl.addEventListener('contextmenu', (e) => {
      const clip = e.target.closest('.clip');
      if (!clip) return;
      e.preventDefault();
      const line = Number(clip.dataset.line);
      MW.selectLine(line, { seek: true });
      const x = e.clientX, y = e.clientY;
      MW.showContext(x, y, [
        { label: '在检查器里细调', icon: 'settings', action: () => { MW.S.ui.inspTab = 'content'; MW.emit('insp-tab'); } },
        { label: MW.getOv(line).offset ? '回到轨道' : '脱离轨道', icon: 'pin', action: () => MW.setOv(line, { offset: MW.getOv(line).offset ? undefined : 12 }, { label: '脱离/吸附' }) },
        { label: '复制这一句', icon: 'copy', action: () => MW.duplicateLine(line) },
        { sep: true },
        { label: '删除这一句', icon: 'trash', danger: true, action: () => MW.deleteLine(line) },
      ]);
    });

    // 缩放
    MW.$('#tlZoom').value = zoom;
    MW.$('#tlZoomVal').textContent = zoom;
    MW.$('#tlZoom').addEventListener('input', (e) => setZoom(Number(e.target.value)));
    MW.$('#tlZoomIn').onclick = () => setZoom(zoom * 1.25);
    MW.$('#tlZoomOut').onclick = () => setZoom(zoom / 1.25);
    MW.$('#tlFit').onclick = fit;
    scrollEl.addEventListener('wheel', (e) => {
      // Ctrl / ⌘ + 滚轮 = 缩放；普通滚轮 = 横移（Shift 加速 3×）
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom * (e.deltaY > 0 ? .92 : 1.08)); return; }
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        scrollEl.scrollLeft += e.deltaY * (e.shiftKey ? 3 : 1);
      }
    }, { passive: false });
    scrollEl.addEventListener('scroll', () => { if (dragging && dragging.kind === 'seek') {} });
    window.addEventListener('resize', () => { if (!MW.S.playing) render(); });
  }

  function showTip(el, text) {
    hideTip();
    const t = document.createElement('div');
    t.className = 'tl-tip'; t.textContent = text;
    t.style.cssText = 'position:fixed;z-index:120;background:#2a2418;color:#F2D296;border:1px solid rgba(228,180,95,.35);font:10px "JetBrains Mono",monospace;padding:3px 6px;border-radius:4px;pointer-events:none;';
    document.body.appendChild(t);
    const r = el.getBoundingClientRect();
    t.style.left = r.left + 'px'; t.style.top = (r.top - 22) + 'px';
    window.__tlTip = t;
  }
  function hideTip() {
    if (window.__tlTip) { window.__tlTip.remove(); window.__tlTip = null; }
    // 拖拽中 showTip 会先调 hideTip，这时不能把吸附线一起收掉
    if (!dragging) hideSnapLine();
  }
  function fmtDurationFrames(f) { return (f / (MW.S.tl ? MW.S.tl.fps : 30)).toFixed(2) + 's / ' + Math.round(f) + 'f'; }
  function setZoom(z) {
    zoom = clamp(Number(z) || 1, 0.2, 220);
    localStorage.setItem('mw.tlZoom', zoom);
    MW.$('#tlZoom').value = zoom;
    MW.$('#tlZoomVal').textContent = zoom < 10 ? zoom.toFixed(1) : Math.round(zoom);
    render();
    // 缩放后播放头多半已经跑出视野，把视野拉回来
    scrollToTime(true);
  }
  function fit() {
    if (!scrollEl || !MW.S.tl || !MW.S.tl.totalFrames) return;
    const sec = MW.S.tl.totalFrames / MW.S.tl.fps;
    setZoom((scrollEl.clientWidth - 90) / Math.max(1, sec));
  }

  MW.Timeline = {
    init, render, tick, setZoom, fit,
    get zoom() { return zoom; },
  };
})();