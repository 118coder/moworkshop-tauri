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

  /* ---------------- 轨道状态：小眼睛（停用）/ 锁 ----------------
   * 状态写进剧本注释行，跟回声扩展注释走同一套：# mw-track:2 mute=1 lock=0
   * 这样所有模式看到的是同一份真实剧本，切换/导出/导入都同步。
   * mute = 编辑期停用（片段变淡、不响应拖动）；lock = 不能选中/拖动/改。
   * 注：真正"游戏里也不播放"需要内核静音轨支持，当前版本先看编辑期语义。 */
  const TRACK_MARK = /^\s*#\s*mw-track:(\d+)(.*)$/i;
  const TrackState = (MW.TrackState = {
    read() {
      const map = {};
      (MW.lines() || []).forEach((raw, i) => {
        const m = String(raw).match(TRACK_MARK);
        if (!m) return;
        const n = Number(m[1]), body = m[2] || '';
        const mute = /\bmute=1\b/.test(body), lock = /\block=1\b/.test(body);
        map[n] = { mute, lock, line: i + 1 };
      });
      return map;
    },
    get(n) { return this.read()[n] || { mute: false, lock: false, line: 0 }; },
    /** 设置某轨道的 mute/lock，保留该轨道已有状态；一条撤销。 */
    set(n, key, val) {
      const state = this.read();
      const cur = state[n] || { mute: false, lock: false, line: 0 };
      cur[key] = !!val;
      const text = `# mw-track:${n} mute=${cur.mute ? 1 : 0} lock=${cur.lock ? 1 : 0}`;
      return MW.mutateScript((a) => {
        if (cur.line && cur.line <= a.length) a[cur.line - 1] = text;
        else a.push(text);
        return a;
      }, `${val ? '开启' : '关闭'}轨道 ${n} ${key === 'mute' ? '停用' : '锁定'}`);
    },
    isLocked(n) { return this.get(n).lock; },
    isMuted(n) { return this.get(n).mute; },
  });

  function lanes() {
    const pro = MW.S.ui.timelineMode === 'pro';
    if (!pro) return [
      { id: 'chapter', name: '章节', icon: 'book', h: 26 },
      { id: 'dialog', name: '台词', icon: 'bubble', h: 34 },
      { id: 'audio', name: '声音', icon: 'music', h: 30 },
    ];
    // 专业模式：轨道就是内核排出来的轨道——主线 + 0..N 条并行轨；空轨留着，把片段拖上去就长出新轨
    const tl = MW.S.tl;
    const maxTrack = (tl && tl.maxTrack) || 0;
    const list = [
      { id: 'chapter', name: '章节', icon: 'book', h: 18 },
      { id: 'main', name: '主线', icon: 'bubble', h: 26 },
    ];
    for (let t = 1; t <= Math.max(maxTrack + 1, 3); t++) list.push({ id: 'trk:' + t, name: '轨道 ' + t, icon: 'layers', h: 20, track: t });
    list.push({ id: 'event', name: '演出事件', icon: 'sparkle', h: 20 });
    list.push({ id: 'video', name: '视频', icon: 'film', h: 20 });
    return list;
  }

  /** 一行剧本的短标签（时间轴片段上用） */
  function lineLabel(line, max = 18) {
    const p = MW.parseLine(MW.getLine(line));
    if (p.type === 'dialog') { const s = MW.plain(p.text || '') || '（空白台词）'; return s.length > max ? s.slice(0, max) + '…' : s; }
    if (p.type === 'place') return (p.what === 'background' ? '背景 · ' : '') + String(p.target || '').slice(0, max);
    const raw = MW.getLine(line).trim();
    return raw.length > max ? raw.slice(0, max) + '…' : raw || '空行';
  }
  /** 演出事件的短标签：粒子 · rain_m / 镜头 · push / … */
  function cueLabel(c) {
    const P = c.params || {};
    const names = { particle: '粒子', camera: '镜头', act: '立绘', fx: '特效', curtain: '幕布', video: '视频', title: '文字' };
    const base = P.preset || P.mode || (c.kind === 'video' ? String(P.src || '').split(/[\\/]/).pop() : '') || String(c.id || '').split('.').pop();
    return (names[c.kind] || c.kind) + ' · ' + base;
  }

  /** 片段的横向位置/宽度（frame → px），复用同一个计算 */
  function placeClip(el, start, frames) {
    el.style.left = frameToX(start) + 'px';
    el.style.width = Math.max(8, frameToX(Math.max(1, frames))) + 'px';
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
    const ts = TrackState.read();
    // gutter：并行轨道（trk:N）带小眼睛（停用）和锁；主线/章节等固定轨不带
    gutterEl.innerHTML = '<div class="ruler-spacer"></div>' + layerDefs.map((l) => {
      const isTrk = l.id.startsWith('trk:');
      const n = isTrk ? Number(l.id.slice(4)) : 0;
      const st = ts[n] || { mute: false, lock: false };
      const ctl = isTrk ? `<span class="trk-ctl">
        <button class="trk-eye ${st.mute ? 'off' : ''}" data-trk="${n}" data-act="mute" title="${st.mute ? '轨道已停用：点此恢复' : '停用这条轨道（片段变淡、不参与拖动）'}" aria-label="轨道 ${n} 停用开关" aria-pressed="${st.mute}">${icon(st.mute ? 'eye-off' : 'eye')}</button>
        <button class="trk-lock ${st.lock ? 'on' : ''}" data-trk="${n}" data-act="lock" title="${st.lock ? '轨道已锁定：点此解锁' : '锁定这条轨道（不能选中、拖动、修改）'}" aria-label="轨道 ${n} 锁定开关" aria-pressed="${st.lock}">${icon(st.lock ? 'lock' : 'unlock')}</button>
      </span>` : '';
      return `<div class="lane-label ${st.mute ? 'trk-muted' : ''} ${st.lock ? 'trk-locked' : ''}" style="height:${l.h}px;flex-basis:${l.h}px">${icon(l.icon)}<span>${esc(l.name)}</span>${ctl}</div>`;
    }).join('');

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
    // ---- 专业模式：按内核的轨道出片段 ----
    if (lane === 'main') {
      return (tl.stmts || []).filter((s) => s.track === 0 && s.frames > 0).map((s) => {
        const kind = (byIndex(s.slice) || {}).kind || 'dialog';
        const seg = byIndex(s.slice);
        const sp = seg && seg.dialogue && seg.dialogue.speakers[0];
        const cls = kind === 'dialog' ? 'dialog' : kind === 'scene' || kind === 'place' ? 'bg' : 'title';
        return `<div class="clip ${cls}" data-line="${s.line}" style="left:${frameToX(s.start)}px;width:${Math.max(6, frameToX(Math.max(1, s.frames)))}px;${sp && sp.color ? `--speaker-color:${sp.color};` : ''}" title="${esc(lineLabel(s.line, 40))} · ${esc(fmtTime(s.start, fps))}">
          <span class="cl-label">${esc(lineLabel(s.line))}</span></div>`;
      }).join('');
    }
    if (lane.startsWith('trk:')) {
      const t = Number(lane.slice(4));
      const st = TrackState.get(t);
      const cls = `clip fx movable${st.mute ? ' trk-muted' : ''}${st.lock ? ' trk-locked' : ''}`;
      return (tl.stmts || []).filter((s) => s.track === t).map((s) => `<div class="${cls}" data-line="${s.line}" data-track="${s.track}" style="left:${frameToX(s.start)}px;width:${Math.max(8, frameToX(Math.max(1, s.frames || 2)))}px" title="${esc(lineLabel(s.line, 40))} · 轨道 ${s.track}${st.mute ? ' · 已停用' : ''}${st.lock ? ' · 已锁定' : ''}${s.frames ? ' · ' + esc(fmtTime(s.start, fps)) : ''}">
        <span class="cl-label">${esc(lineLabel(s.line))}</span>${st.lock ? '' : '<span class="trim" data-trim="1"></span>'}</div>`).join('');
    }
    if (lane === 'event') {
      return (tl.cues || []).filter((c) => c.kind !== 'video').map((c, i) => {
        const frames = c.frames || (c.end > c.start ? c.end - c.start : 12);
        return `<div class="clip fx" data-line="${c.line}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(6, frameToX(frames))}px" title="${esc(cueLabel(c))} · ${esc(fmtTime(c.start, fps))}">
          <span class="cl-label">${esc(cueLabel(c))}</span></div>`;
      }).join('');
    }
    if (lane === 'video') {
      return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => c.kind === 'video').map(({ c, i }) => {
        const frames = c.frames || (c.end > c.start ? c.end - c.start : 30);
        return `<div class="clip music" data-line="${c.line}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(frames))}px" title="${esc(cueLabel(c))}">
          <span class="cl-label">${esc(cueLabel(c))}</span><span class="trim" data-trim="1"></span></div>`;
      }).join('');
    }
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

    // 轨道头：小眼睛（停用）/ 锁
    if (gutterEl) gutterEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.trk-eye, .trk-lock');
      if (!btn) return;
      e.preventDefault(); e.stopPropagation();
      const n = Number(btn.dataset.trk), act = btn.dataset.act;
      if (!n) return;
      const cur = TrackState.get(n);
      TrackState.set(n, act, !cur[act]);
      MW.toast(`轨道 ${n} 已${!cur[act] ? (act === 'mute' ? '停用' : '锁定') : (act === 'mute' ? '恢复' : '解锁')}`, 'ok', 1400);
    });

    // 点击 clip / 右侧把手裁剪 / 专业模式拖动
    lanesEl.addEventListener('pointerdown', (e) => {
      const clip = e.target.closest('.clip');
      if (!clip) return;
      const line = Number(clip.dataset.line);
      if (!line) return;
      e.preventDefault();
      if (MW.S.playing) MW.pause();
      const clipTrack = clip.dataset.track != null ? Number(clip.dataset.track) : null;
      const locked = clipTrack != null && TrackState.isLocked(clipTrack);
      MW.selectLine(line, { seek: true });
      if (locked) {
        MW.toast(`轨道 ${clipTrack} 已锁定，先点轨道头的锁解开`, 'warn', 1600);
        return;
      }
      const trim = e.target.closest('.trim');
      const rect = clip.getBoundingClientRect();
      const cue = clip.dataset.cue != null ? (MW.S.tl.cues || [])[Number(clip.dataset.cue)] : null;
      dragging = {
        kind: trim ? 'trim' : 'clip', line, clip, startX: e.clientX, startY: e.clientY,
        startLeft: rect.left, startW: rect.width, moved: false,
        track: clip.dataset.track != null && MW.S.ui.timelineMode === 'pro' ? Number(clip.dataset.track) : null,
        cue, trackNew: null, vertical: false, frameNew: null,
      };
      clip.setPointerCapture(e.pointerId);
      if (cue) MW.seekFrame(cue.start);
    });
    lanesEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - dragging.startX, dy = e.clientY - dragging.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragging.moved = true;
      if (!dragging.moved) return;
      if (dragging.kind === 'trim') {
        const w = Math.max(8, dragging.startW + dx);
        dragging.clip.style.width = w + 'px';
        const frames = Math.max(2, Math.round(xToFrame(w)));
        showTip(dragging.clip, fmtDurationFrames(frames));
        dragging.frames = frames;
        return;
      }
      if (dragging.kind !== 'clip' || MW.S.ui.timelineMode !== 'pro' || dragging.cue) return;
      // 上下拖：换轨道（拖到空轨上就是新建一条轨道）
      if (dragging.track != null && Math.abs(dy) > Math.abs(dx) + 4) {
        dragging.vertical = true;
        const over = document.elementFromPoint(e.clientX, e.clientY);
        const laneEl = over && over.closest('.tl-lane');
        const id = laneEl && laneEl.dataset.lane;
        dragging.trackNew = id === 'main' ? 0 : (id && id.startsWith('trk:') ? Number(id.slice(4)) : null);
        dragging.clip.style.transform = `translateY(${dy}px)`;
        showTip(dragging.clip, dragging.trackNew == null ? '拖到某条轨道上' : dragging.trackNew === 0 ? '自动排轨' : '放到轨道 ' + dragging.trackNew);
        return;
      }
      // 左右拖：改开始时间（写一行 <at>，内核照着排）
      dragging.vertical = false;
      dragging.clip.style.transform = `translateX(${dx}px)`;
      const delta = snapFrames(Math.round(xToFrame(dx)));
      showTip(dragging.clip, (delta >= 0 ? '+' : '') + delta + 'f');
      dragging.frameNew = delta;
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
        return;
      }
      if (d.vertical && d.trackNew != null && d.trackNew !== d.track) { setLineTrack(d.line, d.trackNew); return; }
      if (!d.vertical && d.frameNew) { moveLineStart(d.line, d.frameNew); return; }
      render();
    });
    lanesEl.addEventListener('pointercancel', () => { dragging = null; hideTip(); hideSnapLine(); });
    lanesEl.addEventListener('contextmenu', (e) => {
      const clip = e.target.closest('.clip');
      if (!clip) return;
      e.preventDefault();
      const line = Number(clip.dataset.line);
      MW.selectLine(line, { seek: true });
      const x = e.clientX, y = e.clientY;
      const track = clip.dataset.track != null ? Number(clip.dataset.track) : null;
      const locked = track != null && TrackState.isLocked(track);
      if (locked) {
        MW.showContext(x, y, [
          { label: `轨道 ${track} 已锁定`, icon: 'lock', action: () => {} },
          { label: '解开这轨的锁', icon: 'unlock', action: () => TrackState.set(track, 'lock', false) },
        ]);
        return;
      }
      MW.showContext(x, y, [
        { label: '在检查器里细调', icon: 'settings', action: () => { MW.S.ui.inspTab = 'content'; MW.emit('insp-tab'); } },
        track != null && track > 0 ? { label: '自动排轨（不指定轨道）', icon: 'arrow-up', action: () => setLineTrack(line, 0) } : null,
        track != null ? { label: '换到下一条轨道', icon: 'arrow-down', action: () => setLineTrack(line, (track || 0) + 1) } : null,
        { label: '在演出台里改', icon: 'wand', action: () => MW.Perf && MW.Perf.editLine && MW.Perf.editLine(line) },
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
    const vidBtn = MW.$('#tlAddVideo');
    if (vidBtn) vidBtn.onclick = openAddVideo;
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

  /* ---------------- 轨道 / 开始时间：都写回剧本 ---------------- */
  /** 把一行演出指令换到某条轨道（0 = 主线）。空轨拖上去就等于新建一条轨道。 */
  async function setLineTrack(line, track) {
    const raw = MW.getLine(line);
    const r = await MW.api.perfParse([raw]).catch(() => null);
    const it = r && r.items && r.items[0];
    if (!it || !it.id) return MW.toast('这一行不是演出指令，换不了轨道', 'warn');
    const params = { ...it.params };
    if (track > 0) params.track = String(track); else delete params.track;
    let text;
    try { text = (await MW.api.perfRender(it.id, params)).line; } catch (e) { return MW.toast(e.message, 'warn'); }
    if (track <= 0) await stripAtTrack(line);
    await MW.replaceLine(line, text, track > 0 ? '换到轨道 ' + track : '自动排轨');
    MW.toast(track > 0 ? `已放到轨道 ${track}` : '已改回自动排轨（并行演出不占主线）', 'ok', 1800);
  }
  /** 前面那行 <at> 上的 track= 去掉（否则内核还是按那条轨道排） */
  async function stripAtTrack(line) {
    for (let n = line - 1; n >= 1; n--) {
      const raw = MW.getLine(n).trim();
      if (!raw || raw.startsWith('#')) continue;
      const m = raw.match(/^<at>:(.*)$/i);
      if (!m) return;
      const parts = m[1].split(',').map((s) => s.trim()).filter((s) => s && !/^track=/i.test(s));
      if (parts.join(',') === m[1].split(',').map((s) => s.trim()).filter(Boolean).join(',')) return;
      if (!parts.length) await MW.deleteLine(n, '去掉轨道指令');
      else await MW.replaceLine(n, '<at>:' + parts.join(','), '去掉轨道指令');
      return;
    }
  }

  /** 把一行往后/往前挪 delta 帧：在它前面维护一行 <at>（内核按「上一句的起点 + N」排时间） */
  async function moveLineStart(line, delta) {
    const st = MW.stmtOfLine(line);
    if (!st) return;
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
    let anchorStart = 0;
    for (let n = line - 1; n >= 1; n--) {
      const s = stmts[n - 1];
      if (s && s.advances && s.frames > 0) { anchorStart = s.start; break; }
    }
    const want = Math.max(anchorStart, Math.round(st.start + delta));
    const offset = want - anchorStart;
    let atLine = 0, atBody = '';
    for (let n = line - 1; n >= 1; n--) {
      const raw = MW.getLine(n).trim();
      if (!raw || raw.startsWith('#')) continue;
      const m = raw.match(/^<at>:(.*)$/i);
      if (m) { atLine = n; atBody = m[1]; }
      break;
    }
    const keep = atBody.split(',').map((s) => s.trim()).filter((s) => s && !/^\d+$/.test(s) && !/^at=/i.test(s));
    if (offset <= 0 && !keep.length) {
      if (atLine) await MW.deleteLine(atLine, '回到原位'); else render();
      return;
    }
    const text = '<at>:' + (offset > 0 ? [String(offset)].concat(keep).join(',') : keep.join(','));
    if (atLine) await MW.replaceLine(atLine, text, '移动片段');
    else await MW.insertLineBefore(line, text, '移动片段');
    MW.toast(offset > 0 ? `片段挪到 +${offset} 帧（${(offset / fps).toFixed(2)} 秒）` : '片段回到原位', 'ok', 1800);
  }

  /* ---------------- 加视频 ---------------- */
  function openAddVideo() {
    if (!MW.S.doc) return;
    if (!MW.Perf) return MW.toast('演出台还没装好', 'warn');
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const modes = [['video.bg', '背景视频', '铺满背景，剧情照常继续'], ['video.play', '整屏播放', '占满画面，剧情停下来'], ['video.insert', '画中画', '角落里放一小块，剧情照常']];
    const scaleOpts = [['0.3', '小'], ['0.5', '中'], ['0.75', '大']];
    MW.Dialogs.open({
      title: '加视频', eyebrow: 'Video', sub: '插到当前播放的位置；视频文件放在工程目录里就能直接选，也可以填 @/ 开头的相对路径',
      body: `<div class="form-grid">
        <div class="field"><label>怎么放</label><div class="seg seg-mini" id="vdMode" role="group" aria-label="视频方式">${modes.map(([id, n], i) => `<button data-vmode="${id}" class="${i === 0 ? 'active' : ''}" aria-pressed="${i === 0}">${n}</button>`).join('')}</div></div>
        <div class="field"><label>视频文件</label><input type="text" class="input" id="vdSrc" placeholder="@/video/clip.mp4" list="vdList"><datalist id="vdList"></datalist></div>
        <div class="field"><label>时长（秒）</label><div class="row"><input type="number" class="input" id="vdSec" value="5" min="0.1" max="600" step="0.1"><button class="btn small ghost" id="vdProbe" title="用 ffprobe 量一下视频多长">量一下</button></div></div>
        <div class="field" id="vdScaleWrap" hidden><label>画中画大小</label><div class="seg seg-mini" id="vdScale" role="group" aria-label="画中画大小">${scaleOpts.map(([v, n], i) => `<button data-vscale="${v}" class="${i === 1 ? 'active' : ''}" aria-pressed="${i === 1}">${n}</button>`).join('')}</div></div>
        <div class="field"><label>声音</label><div class="row"><input type="range" id="vdVol" min="0" max="100" step="5" value="0"><span class="val mono" id="vdVolVal">静音</span></div></div>
      </div>
      <div class="form-note" id="vdNote">背景视频不占剧情时间；整屏视频会占时间（剧情停下等它播完）；画中画也不占。</div>
      <div class="toggle-row" style="margin-top:6px"><div><div class="t">循环播放</div><div class="d">播完从头再来（背景视频常用）</div></div><div class="toggle on" id="vdLoop" role="switch" aria-checked="true"></div></div>`,
      footer: '<div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="vdOk">插入视频</button></div>',
      mount(box) {
        let mode = 'video.bg', loop = true, scale = '0.5';
        const $ = (s) => box.querySelector(s);
        const sec = $('#vdSec'), vol = $('#vdVol'), volVal = $('#vdVolVal');
        const paintVol = () => { volVal.textContent = Number(vol.value) ? vol.value : '静音'; const p = Number(vol.value) + '%'; vol.style.setProperty('--fill', p); };
        paintVol();
        vol.oninput = paintVol;
        box.querySelectorAll('[data-vmode]').forEach((b) => b.onclick = () => {
          mode = b.dataset.vmode;
          box.querySelectorAll('[data-vmode]').forEach((x) => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on); });
          $('#vdScaleWrap').hidden = mode !== 'video.insert';
          $('#vdNote').textContent = mode === 'video.play'
            ? '整屏视频会占时间：剧情停下来，等它播完（时长就是上面填的秒数）。'
            : mode === 'video.bg' ? '背景视频不占剧情时间，剧情照常往下走；可以循环。' : '画中画不占剧情时间，放在画面角落，剧情照常。';
        });
        box.querySelectorAll('[data-vscale]').forEach((b) => b.onclick = () => {
          scale = b.dataset.vscale;
          box.querySelectorAll('[data-vscale]').forEach((x) => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on); });
        });
        $('#vdLoop').onclick = () => {
          loop = !loop;
          $('#vdLoop').classList.toggle('on', loop);
          $('#vdLoop').setAttribute('aria-checked', String(loop));
        };
        // 工程目录里的视频列出来当候选
        MW.api.perfVideos().then((r) => {
          const list = r.videos || [];
          $('#vdList').innerHTML = list.map((v) => `<option value="${esc(v.path)}">${esc(v.name)}${v.mb != null ? ' · ' + v.mb + ' MB' : ''}</option>`).join('');
          if (list.length && !$('#vdSrc').value) $('#vdSrc').value = list[0].path;
          if (!list.length) $('#vdNote').textContent = '工程目录里没找到视频文件：把 mp4 放进工程目录，或直接填完整路径。';
        }).catch(() => {});
        $('#vdProbe').onclick = async () => {
          const src = $('#vdSrc').value.trim();
          if (!src) return MW.toast('先选视频', 'warn');
          try {
            const r = await MW.api.perfProbe(src, fps);
            if (r.seconds) { sec.value = String(Math.round(r.seconds * 10) / 10); MW.toast(`视频长 ${r.seconds.toFixed(1)} 秒`, 'ok'); }
            else MW.toast(r.available ? '量不出时长，按填的秒数来' : '没有 ffprobe，按填的秒数来', 'warn', 2600);
          } catch (e) { MW.toast(e.message, 'err'); }
        };
        $('#vdOk').onclick = async () => {
          const src = $('#vdSrc').value.trim();
          if (!src) return MW.toast('先选视频文件', 'warn');
          const dur = Math.max(1, Math.round(Number(sec.value) * fps));
          const params = { src, dur: mode === 'video.bg' ? String(dur) : String(dur), loop: loop ? '1' : '0', volume: String(Math.round(Number(vol.value))) };
          if (mode === 'video.insert') { params.scale = scale; params.x = '1500'; params.y = '300'; }
          if (mode === 'video.bg') params.dur = String(dur);
          let line, name;
          try {
            const r = await MW.api.perfRender(mode, params);
            line = r.line; name = (MW.Perf.catalog && (MW.Perf.catalog.effects.find((e) => e.id === mode) || {}).name) || '视频';
          } catch (e) { return MW.toast(e.message, 'warn'); }
          MW.Dialogs.close();
          const ok = await MW.Perf.quickInsert([line], '加视频');
          MW.toast(ok ? `已插入${name} · Ctrl+Z 可撤销` : '没有插入', ok ? 'ok' : 'warn', 2400);
        };
      },
    });
  }

  MW.Timeline = {
    init, render, tick, setZoom, fit, openAddVideo,
    get zoom() { return zoom; },
  };
})();